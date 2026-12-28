// D68 Second update source: GitHub Releases of the APAD repository (C12). Feeds the update core's step 1 only: the
// latest release's package is downloaded, checked against its published checksum, unpacked into a temp folder and
// handed to update-core stage() — verify, leak check, swap, rollback and Undo are the same code as "Update from a
// folder…". Same code on Linux and Windows: no tar/unzip/PowerShell, the package is Bun's own gzip.
//  Package (`apad-<tag>.apadpkg`): gzip of  "APADPKG1\n" + uint32 BE header length + header JSON + every file's bytes
//    in header order. Header = { format: "apad-package", v: 1, manifest (the program-manifest.json format: version,
//    commit, committed, repo, files{sha256,size,exec}), entries [{path, size, exec, type: "file"}] }. Only regular
//    files: a link or any other type, a path with `..`, a drive, a backslash, a colon, a reserved Windows name, a
//    place that is never program (PERSONAL, runtime, the playbook, state, .git), a duplicate, or a size over the
//    limits → the whole package is refused before anything is written.
//  Checksum: a second asset `SHA256SUMS` ("<sha256>  <package name>" lines, as sha256sum writes them).
//  Repository: `repo` ("owner/name") in the install's manifest, recorded from the program's own `origin` when the
//    copy or the release was made — no owner is written into the program.
//  Sign-in: the GitHub token of the settings (APAD menu → Sign-in & secrets), else `gh auth token` when the GitHub
//    CLI is signed in, else none (a public release still works). The token goes only into an Authorization header to
//    the API origin; a redirect to another host (the asset's storage) gets no token. Never in argv, logs or answers.
// Test switch (test runs only, APAD_TEST=1): APAD_TEST_GITHUB_API=<url> replaces https://api.github.com (a local stand-in).
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { programFiles, APAD_DIR, MANIFEST_NAME } from "./layout";
import { inside, reservedOnWindows } from "./paths";
import { WIN } from "./os";
import { limit, testSwitch } from "./testswitch";
import { FORBIDDEN, stage, type Staged } from "./update-core";
import { numbered, shown, TAG, VERSION_RE, versionOrder } from "./report-schema";
import { flow, waiting, type Flow } from "./recorder";

export const PKG_EXT = ".apadpkg", SUMS = "SHA256SUMS";
const MAGIC = Buffer.from("APADPKG1\n");
const MB = 1024 * 1024;
export interface Limits { download: number; unpacked: number; files: number }
/** The program is a few MB: these leave room to grow and refuse anything absurd (a bomb, a wrong file). */
export const LIMITS: Limits = { download: 64 * MB, unpacked: 256 * MB, files: 5000 };
export const apiBase = () => (testSwitch("APAD_TEST_GITHUB_API") || "https://api.github.com").replace(/\/+$/, "");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const readJson = (f: string) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

export interface FileEntry { sha256: string; size: number; exec: boolean }
export interface Manifest { version: string; commit: string; committed?: string; repo?: string; files: Record<string, FileEntry> }
export interface PkgFile { path: string; data: Uint8Array; exec: boolean }

// ---------------- the package ----------------
/** Build a package; the manifest's file list is computed from the files themselves. */
export function pack(files: PkgFile[], meta: Omit<Manifest, "files">): { pkg: Uint8Array; manifest: Manifest } {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest: Manifest = { ...meta, files: {} };
  for (const f of sorted) manifest.files[f.path] = { sha256: sha(f.data), size: f.data.length, exec: f.exec };
  const header = Buffer.from(JSON.stringify({ format: "apad-package", v: 1, manifest, entries: sorted.map((f) => ({ path: f.path, size: f.data.length, exec: f.exec, type: "file" })) }));
  const len = Buffer.alloc(4); len.writeUInt32BE(header.length);
  return { pkg: gzipSync(Buffer.concat([MAGIC, len, header, ...sorted.map((f) => Buffer.from(f.data))]), { level: 9 }), manifest };
}

/** Why `p` cannot be a path inside a package, or null. Checked the same on both systems (a package must unpack on either). */
export function entryProblem(p: unknown): string | null {
  if (typeof p !== "string" || !p || p.length > 400) return "an empty or overlong name";
  if (/[\x00-\x1f\x7f\\:]/.test(p)) return `${JSON.stringify(p)} (a backslash, colon or control character)`;
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) return `${JSON.stringify(p)} (an absolute path)`;
  const segs = p.split("/");
  if (segs.some((s) => !s || s === "." || s === "..")) return `${JSON.stringify(p)} (it leads out of the folder)`;
  if (segs.some((s) => reservedOnWindows(s) || /[. ]$/.test(s))) return `${JSON.stringify(p)} (a name Windows cannot keep)`;
  if (FORBIDDEN.test(p)) return `${JSON.stringify(p)} (never part of the program)`;
  return null;
}

/** Check the whole package, then (only then) write its files and its manifest into `dest` (new or empty). */
export function unpack(gz: Uint8Array, dest: string, lim: Limits = LIMITS): { ok: true; manifest: Manifest } | { ok: false; error: string } {
  const no = (why: string) => ({ ok: false as const, error: `The update package was refused: ${why}. Nothing was changed.` });
  if (gz.length > lim.download) return no("it is larger than APAD accepts");
  let raw: Buffer;
  try { raw = gunzipSync(gz, { maxOutputLength: lim.unpacked + MB }); }
  catch (e) { return no((e as any)?.code === "ERR_BUFFER_TOO_LARGE" ? "unpacked it is larger than APAD accepts" : "it is not an APAD package (it cannot be unpacked)"); }
  if (raw.length < MAGIC.length + 4 || !raw.subarray(0, MAGIC.length).equals(MAGIC)) return no("it is not an APAD package");
  const hl = raw.readUInt32BE(MAGIC.length), at = MAGIC.length + 4;
  if (hl > raw.length - at) return no("it is incomplete");
  let h: any; try { h = JSON.parse(raw.subarray(at, at + hl).toString("utf8")); } catch { return no("its list of files cannot be read"); }
  if (h?.format !== "apad-package" || h.v !== 1 || !Array.isArray(h.entries) || !h.manifest?.files || typeof h.manifest.files !== "object") return no("it is not a package this APAD can read");
  if (h.entries.length > lim.files) return no("it holds more files than APAD accepts");
  const m = h.manifest as Manifest, seen = new Set<string>(), files: { path: string; data: Buffer; exec: boolean }[] = [];
  let off = at + hl, total = 0;
  for (const e of h.entries) {
    if (e?.type !== "file") return no(`${JSON.stringify(e?.path ?? "?")} is a link or another kind of entry, not a plain file`);
    const bad = entryProblem(e.path); if (bad) return no(`it names ${bad}`);
    const k = e.path.toLowerCase(); if (seen.has(k)) return no(`it names ${e.path} twice`); seen.add(k);
    if (!Number.isSafeInteger(e.size) || e.size < 0) return no(`the size of ${e.path} is not a number`);
    total += e.size; if (total > lim.unpacked) return no("unpacked it is larger than APAD accepts");
    if (off + e.size > raw.length) return no("it is incomplete");
    const data = raw.subarray(off, off + e.size); off += e.size;
    const want = m.files[e.path];
    if (!want || want.sha256 !== sha(data) || want.size !== e.size) return no(`${e.path} does not match the package's own list`);
    files.push({ path: e.path, data, exec: !!e.exec });
  }
  if (off !== raw.length) return no("it carries bytes no file accounts for");
  if (Object.keys(m.files).length !== files.length) return no("its list names files it does not carry");
  // a file where another entry needs a folder (a and a/b) could not be written on either system
  for (const f of files) { const segs = f.path.toLowerCase().split("/"); for (let i = 1; i < segs.length; i++) if (seen.has(segs.slice(0, i).join("/"))) return no(`${f.path} needs a folder where the package has a file`); }
  if (existsSync(dest) && readdirSync(dest).length) return no("its temporary folder is not empty");
  try {
    mkdirSync(dest, { recursive: true, mode: 0o700 });
    const root = resolve(dest);
    for (const f of files) {
      const p = join(root, ...f.path.split("/"));
      if (!inside(resolve(p), root)) return no(`${f.path} would land outside its folder`);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.data);
      if (!WIN) chmodSync(p, f.exec ? 0o755 : 0o644); // modes are recorded for Linux; Windows has none to set
    }
    writeFileSync(join(root, MANIFEST_NAME), JSON.stringify(m, null, 1) + "\n");
  } catch (e) { return no(`it could not be unpacked (${(e as Error).message.split("\n")[0]})`); }
  return { ok: true, manifest: m };
}

// ---------------- sign-in ----------------
export interface Auth { token: string; from: "settings" | "gh" }
/** The settings' GitHub token, else the GitHub CLI's when it is signed in and may be used (`guardCli`; `gh` argv replaceable for
 *  tests), else null. */
export function auth(settingsToken: string, gh?: string[] | null): Auth | null {
  if (settingsToken) return { token: settingsToken, from: "settings" };
  const a = cliAuth(gh); return a && guard && !guard(a) ? null : a;
}
let guard: ((a: Auth) => boolean) | null = null;
/** Asked for every use of the CLI's sign-in in this process: whose it is was compared (server/ghaccount.ts). */
export const guardCli = (g: typeof guard) => { guard = g; };
/** The GitHub CLI's sign-in as it is, whoever's: only to find out whose. */
export function cliAuth(gh: string[] | null = Bun.which("gh") ? [Bun.which("gh")!] : null): Auth | null {
  if (!gh) return null;
  const k = gh.join("\0"), hit = ghCache.get(k); if (hit && Date.now() - hit.at < 10 * 60e3) return hit.auth; // QK-02: the lookup blocks; once per 10 min
  const put = (x: Auth | null) => { ghCache.set(k, { at: Date.now(), auth: x }); return x; };
  try {
    const r = Bun.spawnSync([...gh, "auth", "token"], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: limit(8000), env: { ...process.env, GH_PROMPT_DISABLED: "1" }, windowsHide: true } as any);
    const t = r.stdout.toString().trim();
    return put(r.exitCode === 0 && /^[A-Za-z0-9_]{20,255}$/.test(t) ? { token: t, from: "gh" } : null);
  } catch { return put(null); }
}
/** The GitHub CLI was signed in or out just now: ask it again. */
export const forgetSignIn = () => ghCache.clear();
/** What GitHub said about a sign-in, for whoever keeps it (server/ghaccount.ts): refused with 401, or whose it is. */
export const heard = { refused: (_: Auth) => {}, login: (_: Auth, _login: string) => {} };
const ghCache = new Map<string, { at: number; auth: Auth | null }>();

// ---------------- talking to GitHub ----------------
type Got = { ok: true; status: number; headers: Headers; body: Uint8Array } | { ok: false; error: string };
export const OFFLINE = "APAD could not reach GitHub (no internet connection?). Nothing was changed.";
/** One GET, redirects followed by hand: the token only to the API's own origin, the body read up to `max` bytes. */
async function get(url: string, a: Auth | null, accept: string, max: number, ms: number, what = "The update package"): Promise<Got> {
  // QK-01: a test run (APAD_NO_FETCH) never reaches the real GitHub — only a stand-in named by APAD_TEST_GITHUB_API
  if (process.env.APAD_NO_FETCH && !testSwitch("APAD_TEST_GITHUB_API")) return { ok: false, error: "Checking for updates is switched off (test run). Nothing was changed." };
  const origin = new URL(apiBase()).origin, signal = AbortSignal.timeout(limit(ms)), over = waiting("github-answer", { limit: limit(ms) });
  const big = `${what} is larger than APAD accepts, so it was not downloaded. Nothing was changed.`;
  try {
    for (let hop = 0; hop < 5; hop++) {
      const h: Record<string, string> = { accept, "user-agent": "APAD-update", "x-github-api-version": "2022-11-28" };
      if (a && new URL(url).origin === origin) h.authorization = `Bearer ${a.token}`;
      const r = await fetch(url, { headers: h, redirect: "manual", signal });
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = new URL(r.headers.get("location")!, url).href; await r.body?.cancel(); continue; }
      if (r.status === 401 && a) heard.refused(a);
      const len = Number(r.headers.get("content-length") || 0);
      if (len > max) { await r.body?.cancel(); return { ok: false, error: big }; }
      const parts: Uint8Array[] = []; let n = 0;
      if (r.body) for await (const c of r.body as any as AsyncIterable<Uint8Array>) {
        n += c.length; if (n > max) { try { await (r.body as any).cancel(); } catch {} return { ok: false, error: big }; }
        parts.push(c);
      }
      return { ok: true, status: r.status, headers: r.headers, body: Buffer.concat(parts) };
    }
    return { ok: false, error: "GitHub sent APAD in circles (too many redirects). Try again later. Nothing was changed." };
  } catch (e) {
    if ((e as any)?.name === "TimeoutError") return { ok: false, error: "GitHub did not answer in time. Try again later. Nothing was changed." };
    return { ok: false, error: OFFLINE };
  } finally { over(); }
}
const SETTINGS = "APAD menu → Sign-in & secrets";
/** A plain reason for an answer that is not 200. */
function refused(status: number, headers: Headers, a: Auth | null, repo: string): string {
  if (status === 429 || (status === 403 && headers.get("x-ratelimit-remaining") === "0")) {
    const reset = Number(headers.get("x-ratelimit-reset") || 0) * 1000;
    const at = reset > Date.now() ? ` after ${new Date(reset).toTimeString().slice(0, 5)}` : " later";
    return `GitHub is limiting how often APAD may ask right now. Try again${at}. Nothing was changed.`;
  }
  if (status === 401) return a?.from === "gh" ? `GitHub did not accept the GitHub sign-in found on this computer. Sign in to GitHub again in ${SETTINGS}, then try again.` : `GitHub did not accept your GitHub token (it may have expired). Enter a new one in ${SETTINGS}, then try again.`;
  if (status === 403) return `GitHub refused access to the releases of ${repo} with your GitHub token. Check that the token can read that repository, or choose Use the sign-in instead (${SETTINGS}), then try again.`;
  if (status === 404) return a ? `GitHub has no release of ${repo} that your GitHub token can open: none is published yet, or the token cannot read that repository (${SETTINGS}).`
    : `GitHub shows no release of ${repo} without a sign-in: none is published yet, or the repository is private. If it is private, enter a GitHub token that can read it in ${SETTINGS}, then try again.`;
  return `GitHub answered with an error (HTTP ${status}). Try again later. Nothing was changed.`;
}

export interface Asset { name: string; size: number; url: string }
export interface Release { tag: string; version: string; notes: string; sha7: string; date: string; published?: string; pre?: boolean; /** the same with its marks, for the Update page (server/news.ts cuts it into pieces); "" = none */ md: string; pkg: Asset | null; sums: Asset | null; fixes: Fix[]; suppressed: string[] }
/** `v1.2.0` → version "1.2.0"; before D136 `v2026.01.02-abc1234` → "2026-01-02 abc1234" (each the manifest's own form), its date and short commit. */
export function parseTag(tag: string): { version: string; date: string; sha7: string } {
  const m = tag.match(/^v(\d{4})\.(\d{2})\.(\d{2})-([0-9a-f]{7,40})$/);
  return m ? { version: `${m[1]}-${m[2]}-${m[3]} ${m[4]}`, date: `${m[1]}-${m[2]}-${m[3]}`, sha7: m[4] } : { version: shown(tag), date: "", sha7: "" };
}
/** The date form of a commit's release tag, `v<YYYY.MM.DD>-<short sha>`: every release before 1.0.0. */
export const tagFor = (committed: string, commit: string) => `v${committed.slice(0, 10).replace(/-/g, ".")}-${commit.slice(0, 7)}`;
/** The release tag a program manifest stands for: its version number (D136), else the date form. */
export const tagOf = (m: { version?: string | null; committed: string; commit: string }) => (numbered(m.version ?? "") ? `v${shown(m.version!)}` : tagFor(m.committed, m.commit));
/** The line the release tool (tools/release-notes.ts) puts between a release's notes and the download hint, which is
 *  for the Releases page only. */
export const PAGE_ONLY = "<!-- apad:page-only -->";
/** D123 h: the machine lines `./apad release` adds below PAGE_ONLY: the report signatures this release fixes (a
 *  signature whose fix was first published in an earlier release, a pre-release, carries that release: `v1-…@<tag>`;
 *  plain = first in this release), and those its developer closed as not APAD's (or not reproducible) since the last
 *  release. */
const MACHINE_RE = new RegExp(`^(?:Fixes reports:((?: v1-[0-9a-f]{12}(?:@${TAG})?)+)|Suppressed reports:((?: v1-[0-9a-f]{12})+))\\s*$`);
export interface Fix { sig: string; /** the first release that held the fix */ in: string }
/** The signatures of a release's notes' machine lines (exact lines only; anything else in the notes is ignored);
 *  `tag` = the release itself (a fix listed plainly was first released in it). */
export function reportLines(body: unknown, tag: string): { fixes: Fix[]; suppressed: string[] } {
  const out = { fixes: [] as Fix[], suppressed: [] as string[] };
  for (const l of String(body ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const m = l.match(MACHINE_RE); if (!m) continue;
    if (m[1]) for (const t of m[1].trim().split(" ")) { const [sig, first] = t.split("@"); if (out.fixes.length < 2000 && !out.fixes.some((x) => x.sig === sig)) out.fixes.push({ sig, in: first ?? tag }); }
    else for (const sig of m[2].trim().split(" ")) if (out.suppressed.length < 2000 && !out.suppressed.includes(sig)) out.suppressed.push(sig);
  }
  return out;
}
/** The most characters What is new shows of a release's notes; `./apad release` refuses longer ones. */
export const NOTES_MAX = 4000;
/** What What is new shows of a release's notes (plain text, never HTML): the part above PAGE_ONLY, Markdown headings
 *  and bold as plain words, a first line that only names the release (its title, or the one line an older release
 *  tool wrote) dropped. Nothing left → one sentence that the release has no notes, with its Releases page. */
export function plain(s: unknown, repo = ""): string {
  const out = marked(s).split("\n").map((l) => l.replace(/^\s{0,3}#{1,6}\s+/, "").replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/`([^`\n]+)`/g, "$1")).join("\n").slice(0, NOTES_MAX).trim();
  return out || `This release has no notes on what changed.${repo ? ` Its Releases page on GitHub: https://github.com/${repo}/releases` : ""}`;
}
/** The same notes with Markdown's marks still in them; "" when there are none. */
export function marked(s: unknown): string {
  let t = String(s ?? "").replace(/\r\n?/g, "\n");
  const cut = t.indexOf(PAGE_ONLY); if (cut >= 0) t = t.slice(0, cut);
  const lines = t.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").split("\n").filter((l) => !MACHINE_RE.test(l));
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.length && /^\s{0,3}(?:#{1,6}\s+)?(?:\*\*)?APAD (\d{4}-\d{2}-\d{2} [0-9a-f]{7,40}|\d+\.\d+\.\d+(-pre\.\d+)?)( \(pre-release\))?( — .*)?(?:\*\*)?$/.test(lines[0].trim())) lines.shift();
  return lines.join("\n").slice(0, NOTES_MAX * 2).trim(); // the marks count too; plain() cuts at what is shown
}

/** The release this install updates to. GitHub's "latest" never is a pre-release; an install that takes pre-releases
 *  (D90) asks for the list instead and takes the one published last, pre-release or not (drafts never). */
async function latest(repo: string, a: Auth | null, pre = false): Promise<{ ok: true; release: Release } | { ok: false; error: string }> {
  const g = await get(`${apiBase()}/repos/${repo}/releases${pre ? "?per_page=30" : "/latest"}`, a, "application/vnd.github+json", MB, 9000, "GitHub's answer"); // QK-02: answered well before a request gives up
  if (!g.ok) return g;
  if (g.status !== 200) return { ok: false, error: refused(g.status, g.headers, a, repo) };
  let j: any; try { j = JSON.parse(Buffer.from(g.body).toString("utf8")); } catch { return { ok: false, error: "GitHub's answer could not be read. Try again later. Nothing was changed." }; }
  if (pre) {
    if (!Array.isArray(j)) return { ok: false, error: "GitHub's answer could not be read. Try again later. Nothing was changed." };
    const at = (x: any) => { const t = Date.parse(x?.published_at ?? ""); return Number.isNaN(t) ? 0 : t; };
    const list = j.filter((x: any) => x && x.draft !== true && typeof x.tag_name === "string" && x.tag_name);
    if (!list.length) return { ok: false, error: refused(404, g.headers, a, repo) };
    j = list.reduce((best: any, x: any) => (at(x) > at(best) ? x : best));
  }
  const tag = typeof j?.tag_name === "string" ? j.tag_name : "";
  if (!tag) return { ok: false, error: "GitHub's answer names no release. Try again later. Nothing was changed." };
  const assets: Asset[] = (Array.isArray(j.assets) ? j.assets : []).filter((x: any) => typeof x?.name === "string" && typeof x?.url === "string").map((x: any) => ({ name: x.name, size: Number(x.size) || 0, url: x.url }));
  const pkgs = assets.filter((x) => x.name.endsWith(PKG_EXT));
  const t = parseTag(tag); if (!t.sha7 && /^[0-9a-f]{40}$/.test(String(j.target_commitish))) t.sha7 = j.target_commitish.slice(0, 7); // a version number names no commit: the release does
  return { ok: true, release: { tag, ...t, published: typeof j.published_at === "string" ? j.published_at : undefined, pre: j.prerelease === true, notes: plain(j.body, repo), md: marked(j.body), pkg: pkgs.length === 1 ? pkgs[0] : null, sums: assets.find((x) => x.name === SUMS) ?? null, ...reportLines(j.body, tag) } };
}

/** D123 Q7: the program manifest of the published release `tag` of `repo`, as the update core trusts a release: its
 *  package `apad-<tag>.apadpkg` and `SHA256SUMS`, both GitHub's own assets of that release, the package's bytes equal
 *  to its published checksum and size; the manifest is the one in the package's header. */
export async function releaseManifest(repo: string, tag: string, a: Auth | null, lim: Limits = LIMITS): Promise<{ ok: true; manifest: Manifest } | { ok: false; error: string; limited?: boolean }> {
  const rate = (st: number, h: Headers) => st === 429 || (st === 403 && h.get("x-ratelimit-remaining") === "0"); // GitHub asks to wait
  if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repo) || !VERSION_RE.test(tag)) return { ok: false, error: "not a release of this APAD" };
  const g = await get(`${apiBase()}/repos/${repo}/releases/tags/${tag}`, a, "application/vnd.github+json", MB, 9000, "GitHub's answer");
  if (!g.ok) return g;
  if (g.status !== 200) return { ok: false, error: refused(g.status, g.headers, a, repo), ...(rate(g.status, g.headers) ? { limited: true } : {}) };
  let j: any; try { j = JSON.parse(Buffer.from(g.body).toString("utf8")); } catch { return { ok: false, error: "GitHub's answer could not be read." }; }
  const assets: Asset[] = (Array.isArray(j?.assets) ? j.assets : []).filter((x: any) => typeof x?.name === "string" && typeof x?.url === "string").map((x: any) => ({ name: x.name, size: Number(x.size) || 0, url: x.url }));
  const apiOrigin = new URL(apiBase()).origin, own = (x: Asset) => { try { return new URL(x.url).origin === apiOrigin; } catch { return false; } };
  const pkg = assets.find((x) => x.name === `apad-${tag}${PKG_EXT}`), sums = assets.find((x) => x.name === SUMS);
  if (j?.tag_name !== tag || !pkg || !sums || !own(pkg) || !own(sums) || pkg.size > lim.download) return { ok: false, error: "the release carries no APAD package with its checksum" };
  const fetchAsset = async (x: Asset, max: number) => { const r = await get(x.url, a, "application/octet-stream", max, 180000, "The release's package"); return !r.ok ? r : r.status === 200 ? r : { ok: false as const, error: refused(r.status, r.headers, a, repo), ...(rate(r.status, r.headers) ? { limited: true } : {}) }; };
  const sm = await fetchAsset(sums, 64 * 1024); if (!sm.ok) return sm;
  const want = Buffer.from(sm.body).toString("utf8").split(/\r?\n/).map((l) => l.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i)).find((m) => m && m[2] === pkg.name)?.[1]?.toLowerCase();
  if (!want) return { ok: false, error: "the release publishes no checksum for its package" };
  const p = await fetchAsset(pkg, lim.download); if (!p.ok) return p;
  if ((pkg.size && p.body.length !== pkg.size) || sha(p.body) !== want) return { ok: false, error: "the release's package does not match its published checksum" };
  let raw: Buffer; try { raw = gunzipSync(p.body, { maxOutputLength: lim.unpacked + MB }); } catch { return { ok: false, error: "the release's package cannot be unpacked" }; }
  if (raw.length < MAGIC.length + 4 || !raw.subarray(0, MAGIC.length).equals(MAGIC)) return { ok: false, error: "it is not an APAD package" };
  const hl = raw.readUInt32BE(MAGIC.length), at = MAGIC.length + 4;
  let h: any; try { h = JSON.parse(raw.subarray(at, at + hl).toString("utf8")); } catch { return { ok: false, error: "the package's list of files cannot be read" }; }
  if (h?.format !== "apad-package" || h.v !== 1 || !h.manifest?.files || typeof h.manifest.files !== "object") return { ok: false, error: "it is not a package this APAD can read" };
  return { ok: true, manifest: h.manifest as Manifest };
}

// ---------------- check + download ----------------
/** The release tool (tools/release.ts): the tag of the newest regular release of `repo` (GitHub's "latest"), null
 *  when none is published. */
export async function latestTag(repo: string, a: Auth | null): Promise<{ ok: true; tag: string | null } | { ok: false; error: string }> {
  const g = await get(`${apiBase()}/repos/${repo}/releases/latest`, a, "application/vnd.github+json", MB, 9000, "GitHub's answer");
  if (!g.ok) return g;
  if (g.status === 404) return { ok: true, tag: null };
  if (g.status !== 200) return { ok: false, error: refused(g.status, g.headers, a, repo) };
  try { const t = JSON.parse(Buffer.from(g.body).toString("utf8"))?.tag_name; return typeof t === "string" && t ? { ok: true, tag: t } : { ok: false, error: "GitHub's answer names no release." }; }
  catch { return { ok: false, error: "GitHub's answer could not be read." }; }
}
/** The release tool: the tags of the releases of `repo` (the newest hundred), pre-releases too, and drafts (listed to who may publish). */
export async function allReleaseTags(repo: string, a: Auth | null): Promise<{ ok: true; tags: string[] } | { ok: false; error: string }> {
  const g = await get(`${apiBase()}/repos/${repo}/releases?per_page=100`, a, "application/vnd.github+json", 16 * MB, 30000, "GitHub's answer");
  if (!g.ok) return g;
  if (g.status !== 200) return { ok: false, error: refused(g.status, g.headers, a, repo) };
  try { return { ok: true, tags: JSON.parse(Buffer.from(g.body).toString("utf8")).map((x: any) => String(x?.tag_name)) }; }
  catch { return { ok: false, error: "GitHub's answer could not be read." }; }
}
export interface Installed { version: string | null; commit: string; committed: string; repo: string }
export function installed(dir = APAD_DIR): Installed {
  const m = readJson(join(dir, MANIFEST_NAME)) ?? {};
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const ok = (r: string) => /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(r);
  // an APAD updated from a folder by a version older than D68 has a program list without `repo`: the folder it was
  // updated from (a development checkout) names it (its git origin) — else the update source stays unknown
  let repo = ok(s(m.repo)) ? m.repo : "";
  if (!repo) { try { const src = readFileSync(join(dir, "PERSONAL", "update", "source.txt"), "utf8").trim(); const r = src ? (require("./copy") as typeof import("./copy")).repoOf(src) : ""; if (ok(r)) repo = r; } catch {} }
  return { version: shown(s(m.version)) || null, commit: s(m.commit), committed: s(m.committed), repo: repo ? movedTo(repo, dir) : repo };
}
/** D102: where a repository moved, from the program's own `server/moved.json` (`{"old/name": "new/name"}`, keys lower
 *  case): followed at most 3 hops; a loop, a bad value or a missing or unreadable file → the name as it was. */
export function movedTo(repo: string, dir = APAD_DIR): string {
  let map: any; try { map = JSON.parse(readFileSync(join(dir, "server", "moved.json"), "utf8")); } catch { return repo; }
  if (!map || typeof map !== "object" || Array.isArray(map)) return repo;
  const ok = (r: unknown): r is string => typeof r === "string" && /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(r);
  let cur = repo; const seen = new Set([repo.toLowerCase()]);
  for (let hop = 0; hop < 3; hop++) {
    if (!Object.prototype.hasOwnProperty.call(map, cur.toLowerCase())) break;
    const next = map[cur.toLowerCase()];
    if (!ok(next) || seen.has(next.toLowerCase())) return repo;
    seen.add(next.toLowerCase()); cur = next;
  }
  return cur;
}
/** When this install's version came out: as GitHub said it at the last check, else when it was made; the day alone where nothing says the time. */
export function madeAt(dir = APAD_DIR): string {
  const i = installed(dir), last = readJson(join(dir, "PERSONAL", "update", "release-check.json")), r = last?.commit === i.commit && last?.result?.state === "current" ? last.result.published : "";
  return [r, i.committed].find((t) => typeof t === "string" && /^\d{4}-\d{2}-\d{2}T/.test(t) && !Number.isNaN(Date.parse(t))) ?? dayOf(i);
}
/** The day this install's version was made; "" = not known. */
export const dayOf = (i: Installed) => (i.committed || i.version || "").match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? "";
/** Two version numbers: by the numbers (D136). With a date version on one side, or
 *  one number on two commits (a withdrawn build): by commit time and publication.
 *  current: the release is this version; older: this APAD is newer than the release; else available. */
export function compare(i: Installed, r: Pick<Release, "sha7" | "date" | "published"> & { version?: string }): "current" | "older" | "available" {
  if (numbered(i.version ?? "") && numbered(r.version ?? "")) { const o = versionOrder(r.version!, i.version!)!; if (o || !r.sha7 || !i.commit) return o > 0 ? "available" : o < 0 ? "older" : "current"; }
  if (r.sha7 && i.commit && i.commit.startsWith(r.sha7)) return "current";
  const d = dayOf(i);
  if (r.date && d && r.date !== d) return r.date < d ? "older" : "available";
  // the same day (a tag carries only the date): a commit made after the release was published is newer than it
  const ic = Date.parse(i.committed), rp = Date.parse(r.published ?? "");
  return !Number.isNaN(ic) && !Number.isNaN(rp) && ic > rp ? "older" : "available";
}
/** D90: said wherever a pre-release is offered. */
export const PRE_NOTE = " It is an early version: checked on Linux only, not yet on Windows.";
export const NO_REPO = "This APAD does not know where its updates are published (it was made before APAD could update itself from GitHub). Use Update from a folder… once with a newer APAD; after that, Check for updates works.";
export interface Check { state: "available" | "current" | "older" | "error"; text: string; version?: string; notes?: string; md?: string; /** when it was published, as GitHub says it */ published?: string; /** the package's size in bytes, 0 = not known */ size?: number; tag?: string; pre?: boolean; /** D123 h */ fixes?: Fix[]; suppressed?: string[] }
export interface Opts { token?: string; /** D90: also take pre-releases */ pre?: boolean; gh?: string[] | null; limits?: Limits }
const authOf = (o: Opts) => auth(o.token ?? "", o.gh === undefined ? (Bun.which("gh") ? [Bun.which("gh")!] : null) : o.gh);

/** Ask GitHub for the latest release and compare it with this install (the answer never carries the token). */
export async function check(dir = APAD_DIR, o: Opts = {}): Promise<Check> { const { release: _r, auth: _a, ...c } = await checkFull(dir, o); return c; }
async function checkFull(dir: string, o: Opts): Promise<Check & { release?: Release; auth?: Auth | null }> {
  const i = installed(dir); if (!i.repo) return { state: "error", text: NO_REPO };
  const a = authOf(o), l = await latest(i.repo, a, !!o.pre);
  if (!l.ok) return { state: "error", text: l.error, auth: a };
  const r = l.release, c = compare(i, r);
  const text = c === "current" ? `APAD is up to date (version ${i.version ?? r.version}).`
    : c === "older" ? `This APAD (version ${i.version}) is newer than the latest release (${r.version}).` : `Version ${r.version} is available.${r.pre ? PRE_NOTE : ""}`;
  return { state: c, text, version: r.version, notes: r.notes, md: r.md, published: r.published, size: r.pkg?.size, tag: r.tag, pre: r.pre || undefined, fixes: r.fixes, suppressed: r.suppressed, release: r, auth: a };
}

/** The portal opening (D118): a kept answer is reused only when it was taken after this server started (`since`) and
 *  is less than KEEP_MS old, so each start of APAD asks GitHub afresh and a release published since is offered on the
 *  page at once, not only on the Update page; a failed check is not kept. The last answer is kept in
 *  PERSONAL/update/release-check.json. */
export const KEEP_MS = 3600e3;
/** D123: is this install a pre-release (D90)? Known from the kept check that found this very version (state current,
 *  pre); not known = no. */
export function isPrerelease(dir = APAD_DIR): boolean {
  const last = readJson(join(dir, "PERSONAL", "update", "release-check.json"));
  const i = installed(dir); if (numbered(i.version ?? "")) return i.version!.includes("-pre.");
  return last?.commit === installed(dir).commit && last?.result?.state === "current" && last?.result?.pre === true;
}
export async function checkKept(dir = APAD_DIR, o: Opts = {}, since = 0): Promise<Check & { cached?: boolean; /** when GitHub was asked */ at?: number; /** no answer now: when GitHub answered last */ lastAt?: number }> {
  const f = join(dir, "PERSONAL", "update", "release-check.json"), last = readJson(f), at = last?.at ? Date.parse(last.at) : NaN;
  if (at >= since && Date.now() - at < KEEP_MS && last.result && last.commit === installed(dir).commit && !!last.pre === !!o.pre) return { ...last.result, cached: true, at };
  const c = await check(dir, o), result: Check = { state: c.state, text: c.text, version: c.version, notes: c.notes, md: c.md, published: c.published, size: c.size, tag: c.tag, pre: c.pre, fixes: c.fixes, suppressed: c.suppressed };
  if (c.state === "error") { // no answer is not kept, only when the last one came
    const lastAt = last?.commit === installed(dir).commit && at > 0 ? at : undefined; if (lastAt) { try { writeFileSync(f, JSON.stringify({ at: last.at, commit: last.commit }) + "\n", { mode: 0o600 }); } catch {} } else rmSync(f, { force: true });
    return { ...result, lastAt };
  }
  try { mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), commit: installed(dir).commit, pre: !!o.pre, result }, null, 1) + "\n", { mode: 0o600 }); } catch {}
  return result;
}

/** "Download ‹version›": the package and its checksum, both bounded; the hash; unpacked into a temp folder; staged. */
export async function download(dir = APAD_DIR, o: Opts = {}): Promise<{ ok: boolean; error?: string; staged?: Staged }> { const updateFlow = flow("update"); try { const r = await downloaded(dir, o, updateFlow); updateFlow.end(r.ok ? "done" : "failed"); return r; } finally { updateFlow.end("failed"); } }
async function downloaded(dir: string, o: Opts, updateFlow: Flow): Promise<{ ok: boolean; error?: string; staged?: Staged }> {
  const lim = o.limits ?? LIMITS;
  const c = await checkFull(dir, o);
  if (c.state === "error") return { ok: false, error: c.text };
  if (c.state !== "available") return { ok: false, error: `${c.text} There is nothing to download.` };
  const r = c.release!, a = c.auth ?? null;
  if (!r.pkg || !r.sums) return { ok: false, error: `The latest release (${r.version}) carries no APAD package with its checksum, so it cannot be used. Nothing was changed.` };
  // QK-05: both assets are GitHub's own (the API's origin; its download redirect is followed without the token), the
  // package carries the release's own name
  const apiOrigin = new URL(apiBase()).origin, own = (x: Asset) => { try { return new URL(x.url).origin === apiOrigin; } catch { return false; } };
  if (!own(r.pkg) || !own(r.sums) || r.pkg.name !== `apad-${r.tag}${PKG_EXT}`) return { ok: false, error: `The latest release (${r.version}) does not look like an APAD release (its package is named or placed differently), so it was not used. Nothing was changed.` };
  if (r.pkg.size > lim.download) return { ok: false, error: "The update package is larger than APAD accepts, so it was not downloaded. Nothing was changed." };
  const fetchAsset = async (x: Asset, max: number, what?: string) => { const g = await get(x.url, a, "application/octet-stream", max, 180000, what); return !g.ok ? g : g.status === 200 ? g : { ok: false as const, error: refused(g.status, g.headers, a, installed(dir).repo) }; };
  updateFlow.step("download"); const s = await fetchAsset(r.sums, 64 * 1024, "The release's checksum file"); if (!s.ok) return { ok: false, error: s.error };
  const want = Buffer.from(s.body).toString("utf8").split(/\r?\n/).map((l) => l.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i)).find((m) => m && m[2] === r.pkg!.name)?.[1]?.toLowerCase();
  if (!want) return { ok: false, error: "The release publishes no checksum for its package, so it was not used. Nothing was changed." };
  const p = await fetchAsset(r.pkg, lim.download); if (!p.ok) return { ok: false, error: p.error };
  if (r.pkg.size && p.body.length !== r.pkg.size) return { ok: false, error: "The downloaded package is not the size the release states (damaged or changed on the way), so it was not used. Nothing was changed." };
  if (sha(p.body) !== want) return { ok: false, error: "The downloaded package does not match its published checksum (damaged or changed on the way), so it was not used. Nothing was changed." };
  const tmp = mkdtempSync(join(tmpdir(), "apad-release-")); updateFlow.step("check");
  try {
    const u = unpack(p.body, join(tmp, "APAD"), lim); if (!u.ok) return u;
    const i = installed(dir), cm = u.manifest.committed ?? "";
    const no = (why: string) => ({ ok: false, error: `The update package was refused: ${why}. Nothing was changed.` });
    // QK-03: a release may not move where this APAD looks for updates, and must say when it was made
    if (String(u.manifest.repo ?? "").toLowerCase() !== i.repo.toLowerCase()) return no(`it names another repository (${String(u.manifest.repo ?? "none").slice(0, 120)}) than this APAD updates from (${i.repo})`);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(cm) || Number.isNaN(Date.parse(cm))) return no("it does not say when it was made");
    // QK-04: exactly the program files of an installed APAD — anything else is refused, not silently dropped
    const want2 = new Set(programFiles(join(tmp, "APAD"), "install")), extra = Object.keys(u.manifest.files).filter((f) => !want2.has(f));
    if (extra.length) return no(`it carries files that are not part of an installed APAD (${extra.slice(0, 3).join(", ")}${extra.length > 3 ? ", …" : ""})`);
    if (numbered(r.version) && shown(String(u.manifest.version)) !== r.version) return no(`it holds version ${String(u.manifest.version).slice(0, 40)}, not ${r.version}`);
    if (!(numbered(i.version ?? "") && numbered(r.version) && i.version !== r.version) && i.committed && cm && Date.parse(cm) < Date.parse(i.committed)) return { ok: false, error: `That release is older than this APAD (version ${i.version}). Nothing was changed.` };
    return await stage(join(tmp, "APAD"), dir, { from: `GitHub release ${r.tag}` });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** Files of a folder for pack() (tests; the release tool builds from git instead). */
export function folderFiles(dir: string, files: string[]): PkgFile[] {
  return files.map((f) => { const p = join(dir, ...f.split("/")); return { path: f, data: readFileSync(p), exec: !WIN && (statSync(p).mode & 0o111) !== 0 }; });
}
