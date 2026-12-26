// bun tools/release-test.ts [-v] — D68 the second update source (GitHub Releases, C12), both systems, headless, no
// network: GitHub is a local stand-in (tools/github-standin.ts via APAD_TEST_GITHUB_API). An install made by Make a
// copy… is checked and staged through server/release.ts; the swap, rollback and Undo of a staged release are the
// update core's own (tools/update-test.ts runs them end to end through the portal). Cases: the package format
// round trip and every refusal (`..`, absolute, drive, backslash, PERSONAL, a link, a duplicate, a list mismatch,
// oversized, a gzip bomb, too many files); available / up to date / older / no repository known; 401, 403, rate
// limit, 429, 404 with and without a token, offline → plain reasons, nothing staged; a wrong hash, no checksum, an
// oversized asset, a package with a `..` entry → refused, nothing staged; the token only in the Authorization header
// to the API (never to the storage host, in argv, answers or files); `gh auth token` as the fallback sign-in; the
// release tool's refusals, its dry run (package = the install set, leak check clean) and a stand-in `gh` (PATH
// shim recording its argv). Prints one line per check; exit 1 on any failure. Leaves no process or temp folder.
import "./help";
import { checker, testGit } from "./suite";
import { CAP_MS } from "./wait";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { gzipSync, inflateRawSync } from "node:zlib";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { recordGreen } from "./commit-gate";
import { githubStandIn } from "./github-standin";
import { testPort } from "./test-port";
import { quietNetSelf } from "../server/os";
import * as S from "../server/report-schema";
const { headSources, vocabText } = S;
import { FIXTURE_PLAYBOOK } from "./report-fixture";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; // a test run: the test switches (server/testswitch.ts) are honoured here and in the servers it starts

const WIN = process.platform === "win32";
const APAD_DIR = resolve(import.meta.dir, "..");
const results: boolean[] = [];
const check = checker("release", results);
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
/** D119 test-side zip reader (independent of tools/zip.ts): the central directory's entries, inflated. */
function unzipEntries(z: Uint8Array): { name: string; data: Uint8Array; unix: boolean; exec: boolean }[] {
  const b = Buffer.from(z); let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) return [];
  const n = b.readUInt16LE(e + 10); let at = b.readUInt32LE(e + 16); const out = [];
  for (let k = 0; k < n; k++) {
    if (b.readUInt32LE(at) !== 0x02014b50) return [];
    const made = b.readUInt16LE(at + 4) >> 8, method = b.readUInt16LE(at + 10), csize = b.readUInt32LE(at + 20), nl = b.readUInt16LE(at + 28), xl = b.readUInt16LE(at + 30), cl = b.readUInt16LE(at + 32);
    const attr = b.readUInt32LE(at + 38) >>> 16, lo = b.readUInt32LE(at + 42), name = b.subarray(at + 46, at + 46 + nl).toString("utf8");
    const ds = lo + 30 + b.readUInt16LE(lo + 26) + b.readUInt16LE(lo + 28), raw = b.subarray(ds, ds + csize);
    out.push({ name, data: new Uint8Array(method === 8 ? inflateRawSync(raw) : raw), unix: made === 3, exec: (attr & 0o111) !== 0 });
    at += 46 + nl + xl + cl;
  }
  return out;
}

const gh = githubStandIn();
process.env.APAD_TEST_GITHUB_API = gh.url;
const R = await import("../server/release");
const { makeCopy } = await import("../server/copy");
const { covered, programFiles, programList } = await import("../server/layout");
const core = await import("../server/update-core");
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-release-test-")));
{ const own = join(base, "tmp"); mkdirSync(own); for (const k of ["TMPDIR", "TEMP", "TMP"]) process.env[k] = own; } // what is left behind is looked for below: other tests use the shared one
const TOKEN = `fake-release-token-${randomBytes(12).toString("hex")}`;
const A = join(base, "daily APAD"), UPD = join(A, "PERSONAL", "update"), STAGING = join(UPD, "staging");
const answers: unknown[] = []; // every result a caller (the portal) would see: the token must be in none
const keep = <T>(x: T) => { answers.push(x); return x; };
const o = { token: TOKEN, gh: null };

/** a package written by hand: header + data, gzip — to build what pack() never would */
function rawPkg(entries: any[], datas: Uint8Array[], manifestFiles?: Record<string, any>) {
  const mf: Record<string, any> = manifestFiles ?? {};
  if (!manifestFiles) entries.forEach((e, i) => { mf[e.path] = { sha256: createHash("sha256").update(datas[i] ?? new Uint8Array()).digest("hex"), size: e.size, exec: false }; });
  const h = Buffer.from(JSON.stringify({ format: "apad-package", v: 1, manifest: { version: "x", commit: "x", files: mf }, entries }));
  const len = Buffer.alloc(4); len.writeUInt32BE(h.length);
  return gzipSync(Buffer.concat([Buffer.from("APADPKG1\n"), len, h, ...datas.map((d) => Buffer.from(d))]));
}
const one = (path: string, type = "file") => rawPkg([{ path, size: 3, exec: false, type }], [Buffer.from("abc")]);
const empty = (d: string) => !existsSync(d) || readdirSync(d).length === 0;
let gShim: string | null = null, hostedStop: (() => void) | null = null;

try {
  // ---- the package format ----
  const files = [{ path: "server/main.ts", data: Buffer.from("console.log(1)\n"), exec: false }, { path: "apad", data: Buffer.from("#!/bin/sh\n"), exec: true }, { path: "web/a b/ü.txt", data: Buffer.from("x"), exec: false }];
  const p1 = R.pack(files, { version: "v", commit: "c", committed: "2026-01-01T00:00:00Z", repo: "o/r" }), d1 = join(base, "u1");
  const u1 = R.unpack(p1.pkg, d1);
  check("package: what pack() writes unpacks to the same files, its manifest beside them (exec bit kept on Linux)", u1.ok && files.every((f) => read(join(d1, ...f.path.split("/"))) === f.data.toString()) && JSON.parse(read(join(d1, "program-manifest.json"))).repo === "o/r" && (WIN || (statSync(join(d1, "apad")).mode & 0o111) !== 0), JSON.stringify(u1));
  const bad: [string, Uint8Array][] = [
    ["a path with ..", one("web/../../evil.txt")], ["an absolute path", one("/etc/evil")], ["a drive path", one("C:/evil")], ["a backslash", one("web\\evil")],
    ["a PERSONAL entry", one("PERSONAL/APAD.config.md")], ["the playbook", one("agentic-pipeline-playbook/x")], ["a link entry", one("web/link", "symlink")],
    ["a reserved Windows name", one("web/NUL.txt")], ["a duplicate", rawPkg([{ path: "a", size: 1, type: "file" }, { path: "A", size: 1, type: "file" }], [Buffer.from("1"), Buffer.from("2")])],
    ["a file that does not match the list", rawPkg([{ path: "a", size: 1, type: "file" }], [Buffer.from("1")], { a: { sha256: "0".repeat(64), size: 1 } })],
    ["bytes no file accounts for", rawPkg([{ path: "a", size: 1, type: "file" }], [Buffer.from("1"), Buffer.from("extra")])],
    ["not a package", gzipSync(Buffer.from("hello"))], ["not gzip", Buffer.from("plain bytes")],
  ];
  const refusedAll = bad.map(([n, pkg], i) => { const d = join(base, `bad${i}`), r = R.unpack(pkg, d); return { n, ok: !r.ok && empty(d), e: (r as any).error }; });
  check("package: refused, nothing written — " + bad.map(([n]) => n).join(", "), refusedAll.every((x) => x.ok), JSON.stringify(refusedAll.filter((x) => !x.ok)));
  const bomb = gzipSync(Buffer.concat([Buffer.from("APADPKG1\n"), Buffer.alloc(4), Buffer.alloc(50 * 1024 * 1024)]));
  const lim = { download: 1024 * 1024, unpacked: 2 * 1024 * 1024, files: 2 };
  const b1 = R.unpack(bomb, join(base, "bomb"), lim), b2 = R.unpack(p1.pkg, join(base, "many"), lim), b3 = R.unpack(Buffer.alloc(lim.download + 1), join(base, "big"), lim);
  check("package: a gzip bomb, too many files and an oversized package are refused before anything is written", !b1.ok && /larger than APAD accepts/.test(b1.error) && !b2.ok && /more files/.test(b2.error) && !b3.ok && /larger/.test(b3.error) && empty(join(base, "bomb")) && empty(join(base, "many")), JSON.stringify([b1, b2, b3]));

  // ---- an install, its newer version as a release ----
  const made = makeCopy(A, {}); if (!made.ok) throw new Error(`install copy: ${made.error}`);
  const mfA = join(A, "program-manifest.json"), mA = JSON.parse(read(mfA));
  Object.assign(mA, { version: "2026-01-01 1111111", commit: "1111111".padEnd(40, "0"), committed: "2026-01-01T10:00:00Z", repo: "test-owner/APAD" });
  writeFileSync(mfA, JSON.stringify(mA, null, 1) + "\n");
  const Nw = join(base, "newer"); if (!makeCopy(Nw, {}).ok) throw new Error("newer copy");
  const MARK = "<!-- release-test: from GitHub -->";
  writeFileSync(join(Nw, "web", "index.html"), read(join(Nw, "web", "index.html")) + MARK + "\n");
  const pkgOf = (commit: string, committed: string, dir = Nw) => R.pack(R.folderFiles(dir, programFiles(dir, "install")), { version: `${committed.slice(0, 10)} ${commit.slice(0, 7)}`, commit, committed, repo: "test-owner/APAD" }).pkg;
  const NEW = "2222222".padEnd(40, "0"), TAG = R.tagFor("2026-02-01T00:00:00Z", NEW), pkg = pkgOf(NEW, "2026-02-01T00:00:00Z");
  const sums = (p: Uint8Array, name = `apad-${TAG}.apadpkg`) => Buffer.from(`${createHash("sha256").update(p).digest("hex")}  ${name}\n`);
  const pub = (p = pkg, s: Uint8Array | null = sums(pkg), tag = TAG, size?: number, chunked = false) => gh.publish(tag, "Line one of the notes.\nLine two <b>stays text</b>.", [{ name: `apad-${tag}.apadpkg`, data: p, size, chunked }, ...(s ? [{ name: "SHA256SUMS", data: s }] : [])]);
  pub();

  // ---- check ----
  const c1 = keep(await R.check(A, o));
  check("check: a newer release → \"Version … is available.\" with its notes as plain text", c1.state === "available" && c1.text === "Version 2026-02-01 2222222 is available." && c1.notes === "Line one of the notes.\nLine two <b>stays text</b>.", JSON.stringify(c1));
  gh.publish("v2026.01.01-1111111", "", []);
  const c2 = keep(await R.check(A, o));
  check("check: the release is this version → up to date, nothing offered", c2.state === "current" && /up to date \(version 2026-01-01 1111111\)/.test(c2.text), JSON.stringify(c2));
  { // D90: pre-releases — only for an install whose settings ask for them; then the one published last wins, drafts never
    const preTag = "v2026.02.05-5555555", draftTag = "v2026.02.09-6666666", po = { ...o, pre: true };
    gh.publish(preTag, "pre notes", [], { prerelease: true, also: true, published: "2026-02-05T10:00:00Z" });
    gh.publish(draftTag, "", [], { draft: true, also: true, published: "2026-02-09T10:00:00Z" });
    const off = keep(await R.check(A, o)), on = keep(await R.check(A, po));
    check("pre-release: not offered by default (the regular release stays the answer); with the setting on it is, and says it was not checked on Windows; a draft never", off.state === "current" && on.state === "available" && on.tag === preTag && on.pre === true && on.text === "Version 2026-02-05 5555555 is available." + R.PRE_NOTE && on.notes === "pre notes", JSON.stringify([off, on]));
    gh.publish("v2026.02.07-7777777", "", [], { also: true, published: "2026-02-07T10:00:00Z" });
    const reg = keep(await R.check(A, po)), regOff = keep(await R.check(A, o));
    check("pre-release: a regular release published after it takes its place, with and without the setting, and carries no pre-release words", reg.tag === "v2026.02.07-7777777" && !reg.pre && !/pre-release/.test(reg.text) && regOff.tag === reg.tag, JSON.stringify([reg, regOff]));
    gh.publish(preTag, "", [], { prerelease: true });
    const only = keep(await R.check(A, o)), onlyOn = keep(await R.check(A, po));
    check("pre-release: when it is the only release, an install without the setting is told there is none; with it, offered", only.state === "error" && /no release/.test(only.text) && onlyOn.state === "available" && onlyOn.pre === true, JSON.stringify([only, onlyOn]));
    const fd = join(A, "PERSONAL", "update", "release-check.json"); rmSync(fd, { force: true });
    const d1 = await R.checkKept(A, po), d2 = await R.checkKept(A, po), d3 = await R.checkKept(A, o); rmSync(fd, { force: true });
    check("pre-release: the once-a-day answer is not reused after the setting changed", d1.state === "available" && d2.cached === true && !d3.cached && d3.state === "error", JSON.stringify([d1, d2, d3]));
  }
  gh.publish("v2025.12.01-3333333", "", []);
  const c3 = keep(await R.check(A, o)), d3 = keep(await R.download(A, o));
  check("check: a release older than this APAD → said so, Download refused", c3.state === "older" && !d3.ok && /nothing to download/.test(d3.error!) && !existsSync(STAGING), JSON.stringify([c3, d3]));
  { // D136 version numbers: by the numbers between two of them; with a date version on one side by commit time and publication
    const at = (version: string, committed: string, commit = "a1b2c3d".padEnd(40, "0")) => ({ version, commit, committed, repo: "o/r" }), re = (version: string, published = "2026-05-02T00:00:00Z") => ({ ...R.parseTag(`v${version}`), published });
    const v = [R.compare(at("1.2.0", "2026-05-01T00:00:00Z"), re("1.10.0")), R.compare(at("1.10.0", "2026-01-01T00:00:00Z"), re("1.2.0")), R.compare(at("1.2.0", "2026-05-01T00:00:00Z"), re("1.2.0")), R.compare(at("1.3.0-pre.2", "2026-05-01T00:00:00Z"), re("1.3.0")), R.compare(at("1.3.0", "2026-05-01T00:00:00Z"), re("1.3.0-pre.2")),
      R.compare(at("2026-05-01 a1b2c3d", "2026-05-01T00:00:00Z"), re("1.0.0")), R.compare(at("2026-05-03 a1b2c3d", "2026-05-03T00:00:00Z"), re("1.0.0")), R.compare(at("2026-05-01 a1b2c3d", "2026-05-01T00:00:00Z"), { ...re("1.0.0"), sha7: "a1b2c3d" }),
      R.compare(at("1.1.0", "2026-05-01T00:00:00Z"), { ...re("1.1.0"), sha7: "d4e5f60" }), R.compare(at("1.1.0", "2026-05-03T00:00:00Z"), { ...re("1.1.0"), sha7: "d4e5f60" })];
    check("version numbers (D136): 1.10.0 is newer than 1.2.0, a pre-release older than its release; against a date version the time decides; the same commit under its old form is up to date; one number on two commits (a withdrawn build): the time decides", v.join() === "available,older,current,available,older,available,older,current,available,older", v.join());
    // the order of GitHub's Releases page: the day of the release's commit, newest first, then the version, highest first
    const page = (xs: [string, string][]) => [...xs].sort((a, b) => (a[1] !== b[1] ? (a[1] < b[1] ? 1 : -1) : -(S.versionOrder(a[0], b[0]) ?? (a[0] < b[0] ? -1 : 1)))).map((x) => x[0]);
    const made: [string, string][] = [["v2026.12.23-b4fc102", "2026-12-23"], ["v2026.12.23-62bf8d0", "2026-12-23"], ["v1.0.0", "2026-12-24"], ["v1.1.0-pre.1", "2026-12-24"], ["v1.1.0-pre.2", "2026-12-24"], ["v1.1.0", "2026-12-24"], ["v1.1.1", "2026-12-25"], ["v1.9.0", "2026-12-26"], ["v1.10.0", "2026-12-26"], ["v2.0.0", "2026-12-26"]];
    const mixed = page([...made].sort((a, b) => (a[0] < b[0] ? 1 : -1)));
    check("a made-up list of old and new tags stands on the Releases page in the order the releases were made, those of one day too", mixed.join(" ") === "v2.0.0 v1.10.0 v1.9.0 v1.1.1 v1.1.0 v1.1.0-pre.2 v1.1.0-pre.1 v1.0.0 v2026.12.23-b4fc102 v2026.12.23-62bf8d0", mixed.join(" "));
    const N = await import("./release-notes"), old = ["v2026.12.23-62bf8d0"], add = "S.\n\n### Added\n- x", fix = "S.\n\n### Fixed\n- x";
    const n = [N.nextVersion(old, fix), N.nextVersion(old, add, { pre: true }), N.nextVersion([...old, "v1.0.0-pre.1"], add), N.nextVersion([...old, "v1.0.0", "v1.0.1"], fix), N.nextVersion(["v1.9.4"], add), N.nextVersion(["v1.9.4"], add, { major: true }), N.nextVersion(["v1.2.0"], add, { pre: true }), N.nextVersion(["v1.2.0", "v1.3.0-pre.9", "v1.3.0-pre.10"], "", { pre: true }), N.nextVersion(["v1.2.0", "v1.3.0-pre.1"], fix)];
    check("the next number (D136): the first is 1.0.0; Added → minor, else patch, --major → major; pre-releases count up and their release is never numbered below them", n.join() === "1.0.0,1.0.0-pre.1,1.0.0,1.0.2,1.10.0,2.0.0,1.3.0-pre.1,1.3.0-pre.11,1.3.0", n.join());
    const bad = ["v1.0", "v01.0.0", "v1.0.0-pre.0", "v1.0.0-beta", "v2026.12.23", "1.0.0", "v1.0.0 "].filter((t) => S.VERSION_RE.test(t));
    check("a tag of another form is no release tag", !bad.length && ["v1.0.0", "v1.2.3-pre.4", "v2026.12.23-62bf8d0"].every((t) => S.VERSION_RE.test(t)), bad.join());
  }
  const noRepo = join(base, "no-repo"); mkdirSync(noRepo); writeFileSync(join(noRepo, "program-manifest.json"), JSON.stringify({ version: "x", files: {} }));
  const c4 = keep(await R.check(noRepo, o));
  check("check: an install that does not know its repository → the plain way (Update from a folder… once)", c4.state === "error" && c4.text === R.NO_REPO && !/\.\/apad|terminal/.test(c4.text));
  { // the same day: the tag carries only the date, so a commit made after the release was published is newer and must
    // not be offered that release
    const i = (c: string) => ({ version: "2026-03-10 a1b2c3d", commit: "a1b2c3d".padEnd(40, "0"), committed: c, repo: "o/r" });
    const r = { sha7: "d4e5f60", date: "2026-03-10", published: "2026-03-10T12:00:00Z" };
    const v = [R.compare(i("2026-03-10T12:30:00Z"), r), R.compare(i("2026-03-10T11:00:00Z"), r), R.compare(i(""), r), R.compare(i("2026-03-10T23:00:00Z"), { ...r, published: undefined })];
    check("versions of the same day: newer than the release → nothing offered; older → offered; nothing to compare → offered (download still refuses an older package)", JSON.stringify(v) === '["older","available","available","available"]', JSON.stringify(v));
  }
  { // an APAD updated from a development folder by a version older than D68 (program list without repo): the folder it
    // was updated from names it — the promise "Update from a folder… once" holds
    const src = join(base, "dev-checkout"); mkdirSync(src); Bun.spawnSync(["git", "init", "-q", src]); Bun.spawnSync(["git", "-C", src, "remote", "add", "origin", "https://github.com/test-owner/APAD.git"]);
    const old = join(base, "old-daily"); mkdirSync(join(old, "PERSONAL", "update"), { recursive: true }); writeFileSync(join(old, "program-manifest.json"), JSON.stringify({ version: "2026-01-01 1111111", commit: "1111111", files: {} }));
    const before = R.installed(old).repo; writeFileSync(join(old, "PERSONAL", "update", "source.txt"), src + "\n");
    const after = R.installed(old).repo; rmSync(src, { recursive: true, force: true }); const gone = R.installed(old).repo;
    check("an APAD whose program list names no repository takes it from the development folder it was updated from (its origin); none known → still the plain way", before === "" && after === "test-owner/APAD" && gone === "", JSON.stringify({ before, after, gone }));
  }
  pub();

  // ---- GitHub says no ----
  const reasons: Record<string, RegExp> = { "401": /did not accept your GitHub token.*Sign-in & secrets/, "403": /refused access to the releases of test-owner\/APAD/, rate: /limiting how often APAD may ask right now\. Try again after \d\d:\d\d\./, "429": /limiting how often/, "500": /HTTP 500/ };
  const got: Record<string, string> = {};
  for (const m of Object.keys(reasons) as any[]) { gh.setMode(m); got[m] = keep(await R.download(A, o)).error ?? ""; }
  gh.setMode("none"); got["404 with a token"] = keep(await R.download(A, o)).error ?? "";
  got["404 without a token"] = keep(await R.download(A, { gh: null })).error ?? "";
  gh.setMode("ok");
  const offlineUrl = `http://127.0.0.1:${testPort()}`; // claimed, never listened on: no server of a phase beside this one can be handed it
  process.env.APAD_TEST_GITHUB_API = offlineUrl; got.offline = keep(await R.download(A, o)).error ?? ""; process.env.APAD_TEST_GITHUB_API = gh.url;
  const plainOk = Object.entries(reasons).every(([k, re]) => re.test(got[k])) && /no release of test-owner\/APAD that your GitHub token can open/.test(got["404 with a token"])
    && /GitHub shows no release of .* without a sign-in: none is published yet, or the repository is private\..*enter a GitHub token.*APAD menu → Sign-in & secrets/.test(got["404 without a token"]) && /could not reach GitHub/.test(got.offline)
    && Object.values(got).every((t) => !/\n|\.\/apad|gh auth|terminal|Error:|\bat \S+:\d+/.test(t));
  check("GitHub says no — 401, 403, rate limit, 429, 500, 404 with and without a token, offline → one plain line each, nothing staged", plainOk && !existsSync(STAGING), JSON.stringify(got));

  // ---- the download is checked ----
  pub(pkg, Buffer.from(`${"0".repeat(64)}  apad-${TAG}.apadpkg\n`));
  const w1 = keep(await R.download(A, o));
  check("download: a package that does not match its published checksum is refused, nothing staged", !w1.ok && /does not match its published checksum/.test(w1.error!) && !existsSync(STAGING), JSON.stringify(w1));
  pub(pkg, null); const w2 = keep(await R.download(A, o));
  pub(pkg, sums(pkg, "apad-some-other.apadpkg")); const w2b = keep(await R.download(A, o));
  check("download: no checksum asset, or a SHA256SUMS without a line for the package → refused, nothing staged", !w2.ok && /no APAD package with its checksum/.test(w2.error!) && !w2b.ok && /publishes no checksum for its package/.test(w2b.error!) && !existsSync(STAGING), JSON.stringify([w2, w2b]));
  pub(pkg, sums(pkg), TAG, 10 ** 9); const w3 = keep(await R.download(A, o));
  const small = { ...o, limits: { ...R.LIMITS, download: 4096 } };
  pub(pkg, sums(pkg), TAG, 100); const w4 = keep(await R.download(A, small));
  pub(pkg, sums(pkg), TAG, 100, true); const w4b = keep(await R.download(A, small));
  check("download: a size above the limit — claimed by the release, by the download's length, or only met while reading → refused, nothing staged", [w3, w4, w4b].every((w) => !w.ok && /larger than APAD accepts, so it was not downloaded/.test(w.error!)) && !existsSync(STAGING), JSON.stringify([w3, w4, w4b]));
  const evil = rawPkg([{ path: "../outside.txt", size: 3, type: "file" }], [Buffer.from("abc")]);
  pub(evil, sums(evil)); const w5 = keep(await R.download(A, o));
  check("download: a release whose package leads out of its folder is refused, nothing staged or written outside", !w5.ok && /leads out of the folder/.test(w5.error!) && !existsSync(STAGING) && !readdirSync(tmpdir()).some((n) => n === "outside.txt"), JSON.stringify(w5));
  const old = pkgOf("4444444".padEnd(40, "0"), "2025-06-01T00:00:00Z"); gh.publish("v2026.03.01-4444444", "", [{ name: "apad-v2026.03.01-4444444.apadpkg", data: old }, { name: "SHA256SUMS", data: sums(old, "apad-v2026.03.01-4444444.apadpkg") }]);
  const w6 = keep(await R.download(A, o));
  check("download: a package whose commit is older than this APAD (its tag says newer) is refused", !w6.ok && /older than this APAD/.test(w6.error!) && !existsSync(STAGING), JSON.stringify(w6));
  // more refusals: another repository, no date, files outside the install set, wrong name or size, no network in a test run
  const fl = R.folderFiles(Nw, programFiles(Nw, "install")), meta = { version: `2026-02-01 ${NEW.slice(0, 7)}`, commit: NEW, committed: "2026-02-01T00:00:00Z", repo: "test-owner/APAD" };
  const cases: [string, Uint8Array, RegExp][] = [
    ["another repository", R.pack(fl, { ...meta, repo: "evil/other" }).pkg, /names another repository/],
    ["no date", R.pack(fl, { ...meta, committed: "not a date" }).pkg, /does not say when it was made/],
    ["a file outside the install set", R.pack([...fl, { path: "agent/evil.md", data: Buffer.from("x"), exec: false } as any], meta).pkg, /not part of an installed APAD \(agent\/evil\.md/],
  ];
  const qk: any[] = [];
  for (const [n, p, re] of cases) { pub(p, sums(p)); const w = keep(await R.download(A, o)); qk.push([n, !w.ok && re.test(w.error!) && !existsSync(STAGING), w.error]); }
  check("download: a package naming another repository, one without a date, one with files outside the install set → refused, nothing staged (QK-03/04)", qk.every((x) => x[1]), JSON.stringify(qk));
  gh.publish(TAG, "", [{ name: "other-name.apadpkg", data: pkg }, { name: "SHA256SUMS", data: sums(pkg, "other-name.apadpkg") }]); const w7 = keep(await R.download(A, o));
  pub(pkg, sums(pkg), TAG, pkg.length - 7); const w8 = keep(await R.download(A, o));
  pub(pkg, Buffer.alloc(70 * 1024, 65)); const w9 = keep(await R.download(A, o));
  check("download: a package named unlike the release, one of another size than stated → refused; an oversized checksum file is named as such (QK-05/06)",
    !w7.ok && /does not look like an APAD release/.test(w7.error!) && !w8.ok && /not the size the release states/.test(w8.error!) && !w9.ok && /checksum file is larger/.test(w9.error!) && !existsSync(STAGING), JSON.stringify([w7, w8, w9]));
  { const prev = process.env.APAD_TEST_GITHUB_API; delete process.env.APAD_TEST_GITHUB_API; process.env.APAD_NO_FETCH = "1"; gh.seen.length = 0;
    const w10 = keep(await R.download(A, o)), c10 = keep(await R.check(A, o)); delete process.env.APAD_NO_FETCH; process.env.APAD_TEST_GITHUB_API = prev;
    check("a test run (APAD_NO_FETCH, no stand-in) never contacts GitHub — neither Check nor Download (QK-01)", !w10.ok && /switched off \(test run\)/.test(w10.error!) && c10.state === "error" && /switched off/.test(c10.text) && gh.seen.length === 0, JSON.stringify([w10, c10])); }
  pub();

  // ---- the good one: staged by the update core ----
  pub(); gh.seen.length = 0;
  const tmpBefore = new Set(readdirSync(tmpdir()));
  const ok1 = keep(await R.download(A, o)), st = core.status(A);
  check("download → hash checked → unpacked → staged by the update core (verify + leak check), labelled as the release", ok1.ok && st.staged?.version === "2026-02-01 2222222" && st.staged?.source === `GitHub release ${TAG}` && read(join(STAGING, "web", "index.html")).includes(MARK) && core.verify(A) === null, JSON.stringify([ok1, st]));
  check("download: the temp folder is gone; the release is not remembered as a folder to update from", !readdirSync(tmpdir()).some((n) => !tmpBefore.has(n) && n.startsWith("apad-release-")) && !existsSync(join(UPD, "source.txt")));
  const apiReq = gh.seen.filter((s) => s.host === "api"), objReq = gh.seen.filter((s) => s.host === "objects");
  check("token: only in the Authorization header, and only to the API (the storage host behind the redirect gets none)", apiReq.length >= 3 && apiReq.every((s) => s.auth === `Bearer ${TOKEN}`) && objReq.length === 2 && objReq.every((s) => s.auth === null), JSON.stringify(gh.seen));
  const inFiles: string[] = []; const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (readFileSync(p).includes(TOKEN)) inFiles.push(p); } }; walk(base);
  check("token: in no answer and no file", !JSON.stringify(answers).includes(TOKEN) && inFiles.length === 0, inFiles.join(", "));
  const ck = keep(await R.checkKept(A, o)), n0 = gh.seen.length, ck2 = await R.checkKept(A, o);
  check("the portal opening reuses an answer of this run for an hour (the second answer is the kept one, GitHub is not asked)", ck.state === "available" && (ck2 as any).cached === true && gh.seen.length === n0 && !read(join(UPD, "release-check.json")).includes(TOKEN));
  { // D118: a new release is offered on the next start, not the next day
    const kf = join(UPD, "release-check.json"), ck3 = await R.checkKept(A, o, Date.now() + 1000), n1 = gh.seen.length;
    const k = JSON.parse(read(kf)); k.at = new Date(Date.now() - R.KEEP_MS - 1000).toISOString(); writeFileSync(kf, JSON.stringify(k));
    const ck4 = await R.checkKept(A, o);
    check("the portal opening asks afresh after APAD started again, and once the kept answer is an hour old (D118)", !(ck3 as any).cached && n1 > n0 && !(ck4 as any).cached && gh.seen.length > n1, JSON.stringify([ck3, ck4]));
    const when = Date.parse(JSON.parse(read(kf)).at), was = process.env.APAD_TEST_GITHUB_API; process.env.APAD_TEST_GITHUB_API = `http://127.0.0.1:${testPort()}`; const no1 = await R.checkKept(A, o, Infinity), no2 = await R.checkKept(A, o); process.env.APAD_TEST_GITHUB_API = was;
    check("without an answer it is said when the last one came, as often as asked, and that answer is not used as today's", [no1, no2].every((x) => x.state === "error" && x.text === R.OFFLINE && x.lastAt === when && !x.cached) && !(await R.checkKept(A, o) as any).cached, JSON.stringify([when, no1, no2]));
  }

  { // D102: a repository that moved (server/moved.json of the install's own program): asked at the new place
    const mv = (name: string, map: unknown, repo = "test-owner/apad-old") => { const d = join(base, name); mkdirSync(join(d, "server"), { recursive: true }); writeFileSync(join(d, "program-manifest.json"), JSON.stringify({ version: "x", commit: "1", repo, files: {} })); if (map !== undefined) writeFileSync(join(d, "server", "moved.json"), typeof map === "string" ? map : JSON.stringify(map)); return d; };
    const r = {
      moved: R.installed(mv("mv1", { "test-owner/apad-old": "test-owner/APAD" }, "Test-Owner/APAD-old")).repo,
      hops: R.installed(mv("mv2", { "test-owner/apad-old": "a/b", "a/b": "c/d", "c/d": "e/f", "e/f": "g/h" })).repo,
      loop: R.installed(mv("mv3", { "test-owner/apad-old": "a/b", "a/b": "test-owner/apad-old" })).repo,
      bad: R.installed(mv("mv4", { "test-owner/apad-old": "not a repository" })).repo,
      unreadable: R.installed(mv("mv5", "{not json")).repo, none: R.installed(mv("mv6", undefined)).repo, other: R.installed(mv("mv7", { "x/y": "z/w" })).repo,
    };
    check("moved repository (D102): the manifest's old name is followed to the new one (any case, at most 3 hops); a loop, a bad value, an unreadable or missing file, or no entry → the manifest's name",
      r.moved === "test-owner/APAD" && r.hops === "e/f" && r.loop === "test-owner/apad-old" && r.bad === "test-owner/apad-old" && r.unreadable === "test-owner/apad-old" && r.none === "test-owner/apad-old" && r.other === "test-owner/apad-old", JSON.stringify(r));
    // an install on the old name: asks the new one, takes a package naming the new one (any case), refuses one naming a third
    const B = join(base, "moved APAD"); if (!makeCopy(B, {}).ok) throw new Error("moved copy");
    const mfB = join(B, "program-manifest.json"), mB = JSON.parse(read(mfB)); Object.assign(mB, { version: "2026-01-01 1111111", commit: "1111111".padEnd(40, "0"), committed: "2026-01-01T10:00:00Z", repo: "test-owner/apad-old" }); writeFileSync(mfB, JSON.stringify(mB, null, 1) + "\n");
    writeFileSync(join(B, "server", "moved.json"), JSON.stringify({ "test-owner/apad-old": "test-owner/apad" }));
    const third = R.pack(R.folderFiles(Nw, programFiles(Nw, "install")), { version: `2026-02-01 ${NEW.slice(0, 7)}`, commit: NEW, committed: "2026-02-01T00:00:00Z", repo: "test-owner/third" }).pkg;
    pub(third, sums(third)); const m1 = keep(await R.download(B, o));
    pub(); gh.seen.length = 0; const m2 = keep(await R.download(B, o)), stB = core.status(B);
    check("moved repository (D102): an install that names the old repository asks the new one; a package naming the new one is staged, one naming a third is refused",
      !m1.ok && /names another repository \(test-owner\/third\)/.test(m1.error!) && m2.ok && stB.staged?.version === "2026-02-01 2222222" && gh.seen.some((x) => x.path === "/repos/test-owner/apad/releases/latest") && !gh.seen.some((x) => /apad-old/.test(x.path)), JSON.stringify([m1, m2.error, gh.seen.map((x) => x.path)]));
  }

  // ---- gh auth token: the fallback sign-in ----
  const fakeGh = join(base, "fake-gh.ts"), ghRec = join(base, "fake-gh.json"), GH_TOKEN_FAKE = `${"gh" + "o_"}fake${"x".repeat(30)}`;
  writeFileSync(fakeGh, `require("node:fs").writeFileSync(${JSON.stringify(ghRec)}, JSON.stringify(process.argv.slice(2))); console.log(${JSON.stringify(GH_TOKEN_FAKE)});`);
  const au = R.auth("", [process.execPath, fakeGh]); gh.seen.length = 0;
  const c5 = keep(await R.check(A, { gh: [process.execPath, fakeGh] }));
  check("sign-in: no token in the settings → the GitHub CLI's (`gh auth token`), sent the same way; settings win when set", au?.from === "gh" && au.token === GH_TOKEN_FAKE && JSON.parse(read(ghRec)).join(" ") === "auth token" && c5.state === "available" && gh.seen.every((s) => s.host !== "api" || s.auth === `Bearer ${GH_TOKEN_FAKE}`) && R.auth("mine", [process.execPath, fakeGh])?.from === "settings" && R.auth("", null) === null, JSON.stringify([au?.from, c5.state]));

  // ---- the release tool: a development checkout of its own (a copy of these program files, committed, "pushed") ----
  const T = join(base, "dev"), O = join(base, "remote", "test-owner", "APAD.git"), hooks = join(base, "no-hooks"); mkdirSync(hooks);
  const env: Record<string, string> = { ...process.env as any, APAD_RELEASE_USAGE_CHECK: "off", APAD_RELEASE_SCREENS_CHECK: "off", APAD_NO_FETCH: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "APAD_TEST_GITHUB_API"]) delete env[k];
  const g = (cwd: string, ...a: string[]) => testGit(["-c", `core.hooksPath=${hooks}`, "-c", "init.defaultBranch=main", ...a], { cwd, env });
  for (const f of programFiles(APAD_DIR, "dev")) { const d = join(T, ...f.split("/")); mkdirSync(join(d, ".."), { recursive: true }); writeFileSync(d, readFileSync(join(APAD_DIR, ...f.split("/")))); if (!WIN && (statSync(join(APAD_DIR, ...f.split("/"))).mode & 0o111)) chmodSync(d, 0o755); }
  // stand-ins for the two checks of the real Claude Code: each says that it ran, and fails when told to
  for (const f of ["real-usage-check", "real-claude-test"]) writeFileSync(join(T, "tools", `${f}.ts`), `console.log("stand-in ${f} ran"); process.exit(process.env.STAND_IN_FAILS === "${f}" ? 1 : 0);\n`);
  // its own newest section is the unreleased one: right after a release this checkout has none
  writeFileSync(join(T, "CHANGELOG.md"), read(join(T, "CHANGELOG.md")).replace(/^## APAD .*$/m, "## APAD next"));
  { // D123: its playbook (the stand-in of tools/report-fixture.ts, a repository of its own) is what the report vocabulary is made from
    const P = join(T, "agentic-pipeline-playbook");
    for (const [f, t] of Object.entries(FIXTURE_PLAYBOOK)) { const d = join(P, ...f.split("/")); mkdirSync(join(d, ".."), { recursive: true }); writeFileSync(d, t); }
    // D122: its bin/notes-check answers as the real one does, by words of the text and STAND_IN_JUDGE, and keeps what it was asked
    writeFileSync(join(P, "bin", "notes-check"), `import json, os, sys
text, args = sys.stdin.buffer.read().decode("utf-8"), sys.argv[1:]
open(${JSON.stringify(join(base, "notes-asked.json"))}, "w").write(json.dumps(args))
if "NOANSWER" in text: sys.exit("planted")
found = [{"line": i, "rule": "x", "seen": "a planted fault", "instead": "write it plainly"} for i, l in enumerate(text.splitlines(), 1) if "PLANTED" in l]
if "--judged" in args and os.environ.get("STAND_IN_JUDGE") == "none": found.append({"line": 1, "rule": "judge", "seen": "no judge was started on these notes", "instead": "start one"})
print(json.dumps({"ok": not found, "findings": found, "allowed": [{"line": 7, "rule": "length", "reason": "a planted reason"}] if "notes-check: allow" in text else []}))
sys.exit(1 if found else 0)
`);
    g(P, "init", "-q"); g(P, "add", "-A"); g(P, "commit", "-qm", "playbook");
  }
  g(T, "init", "-q"); g(T, "-c", "advice.addEmbeddedRepo=false", "add", "-A"); g(T, "commit", "-qm", "test release");
  const PATHK = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH"; // Windows: `Path`
  const shimDir = join(base, "shim"), ghArgv = join(base, "gh-argv.json"); mkdirSync(shimDir);
  writeFileSync(join(base, "gh-rec.ts"), `require("node:fs").writeFileSync(${JSON.stringify(ghArgv)}, JSON.stringify(process.argv.slice(2)));`);
  if (WIN) { const c = Bun.spawnSync([process.execPath, "build", "--compile", join(base, "gh-rec.ts"), "--outfile", join(shimDir, "gh.exe")], { stdout: "pipe", stderr: "pipe" }); if (c.exitCode !== 0) throw new Error("could not build the stand-in gh"); }
  else { gShim = join(shimDir, "gh"); writeFileSync(gShim, `#!/bin/sh\nexec "${process.execPath}" "${join(base, "gh-rec.ts")}" "$@"\n`); chmodSync(gShim, 0o755); }
  env[PATHK] = shimDir + delimiter + (env[PATHK] ?? "");
  const rel = (...a: string[]) => { const r = Bun.spawnSync([process.execPath, join(T, "tools", "release.ts"), ...a], { cwd: T, env, stdout: "pipe", stderr: "pipe", timeout: CAP_MS }); const out = r.stdout.toString().trim().split("\n").pop() ?? ""; let j: any = {}; try { j = JSON.parse(out); } catch {} return { code: r.exitCode, j, err: r.stderr.toString() }; };
  const n1 = rel("--dry-run", "--out", join(base, "n1"));
  mkdirSync(dirname(O), { recursive: true }); g(base, "init", "-q", "--bare", O); g(T, "remote", "add", "origin", O); g(T, "push", "-q", "origin", "HEAD:refs/heads/main"); g(T, "fetch", "-q", "origin");
  g(T, "remote", "set-url", "origin", "https://github.com/test-owner/APAD.git");
  const n2 = rel("--dry-run", "--out", join(base, "n2"));
  const treeAt = (d: string) => g(d, "rev-parse", "HEAD^{tree}").out.split("\n")[0];
  { // the selftest ran in another checkout of the repository: first on another tree, then on this very one
    const wt = join(base, "green-wt"); g(T, "worktree", "add", "-q", "--detach", wt); writeFileSync(join(wt, "README.md"), "other\n"); g(wt, "commit", "-qam", "other"); recordGreen(wt, treeAt(wt));
    const other = rel("--dry-run", "--out", join(base, "n2b")); recordGreen(wt, treeAt(T)); const same = rel("--dry-run", "--out", join(base, "n2c"));
    check("release tool: a selftest passed in another worktree counts for exactly the tree it ran on", treeAt(wt) !== treeAt(T) && other.code === 1 && /green record/.test(other.j.error) && same.code === 0, JSON.stringify([other.j, same.j, same.err]));
    g(T, "worktree", "remove", "--force", wt); }
  writeFileSync(join(T, "README.md"), read(join(T, "README.md")) + "not committed\n");
  const n3 = rel("--dry-run", "--out", join(base, "n3")); g(T, "checkout", "--", "README.md");
  check("release tool: refuses a HEAD not on origin, one without the green record, and a tree that is not clean", n1.code === 1 && /not on origin/.test(n1.j.error) && n2.code === 1 && /green record/.test(n2.j.error) && n3.code === 1 && /not clean/.test(n3.j.error), JSON.stringify([n1.j, n2.j, n3.j]));
  const out = join(base, "release-out"), dr = rel("--dry-run", "--out", out), head = g(T, "rev-parse", "HEAD").out.split("\n")[0];
  { const U = "APAD_RELEASE_USAGE_CHECK", C = "APAD_RELEASE_SCREENS_CHECK", go = (o: Record<string, string>, name: string) => { const was = { ...env }; delete env[U]; delete env[C]; Object.assign(env, o); const r = rel("--dry-run", "--out", join(base, name)); for (const k of [U, C, "STAND_IN_FAILS"]) delete env[k]; Object.assign(env, was); return r; };
    const ran = (e: string) => ["real-usage-check", "real-claude-test"].map((f) => e.includes(`stand-in ${f} ran`)).join(), skip = (e: string) => [U, C].map((k) => new RegExp(`^release: skipped: the .+ \\(${k}=off\\)$`, "m").test(e)).join();
    const all = go({}, "chk-1"), noUsage = go({ [U]: "off" }, "chk-2"), noScreens = go({ [C]: "off" }, "chk-3"), bad = go({ [U]: "off", STAND_IN_FAILS: "real-claude-test" }, "chk-4");
    check("release tool: the two checks of the real Claude Code have a switch each, and each one skipped is named; a failed one stops the release, naming its own switch",
      all.code === 0 && ran(all.err) === "true,true" && skip(all.err) === "false,false" && noUsage.code === 0 && ran(noUsage.err) === "false,true" && skip(noUsage.err) === "true,false" && noScreens.code === 0 && ran(noScreens.err) === "true,false" && skip(noScreens.err) === "false,true"
        && ran(dr.err) === "false,false" && skip(dr.err) === "true,true" && bad.code === 1 && /first-run screens failed \(APAD_RELEASE_SCREENS_CHECK=off skips it/.test(bad.j.error ?? ""), JSON.stringify([all, noUsage, noScreens, bad, dr])); }
  const u2 = dr.code === 0 ? R.unpack(new Uint8Array(readFileSync(dr.j.package)), join(base, "dry-unpacked")) : { ok: false, error: dr.err };
  const set = u2.ok ? Object.keys(u2.manifest.files).sort() : [], want = [...programFiles(T, "install"), "server/report-vocab.txt"].sort();
  const lc = Bun.spawnSync([process.execPath, join(APAD_DIR, "tools", "leak-check.ts"), "--tree", join(base, "dry-unpacked")], { stdout: "pipe", stderr: "pipe" });
  const sumLine = read(join(out, "SHA256SUMS")).trim().split("\n")[0];
  check("release tool --dry-run: a package of exactly the install set (no agent/, PERSONAL/, runtime/, playbook), leak check clean, its SHA256SUMS line, nothing published",
    dr.code === 0 && dr.j.dryRun === true && JSON.stringify(set) === JSON.stringify(want) && !set.some((f) => /^(agent|PERSONAL|runtime|agentic-pipeline-playbook|\.git)(\/|$)|^CLAUDE\.md$/.test(f)) && lc.exitCode === 0
      && u2.ok && u2.manifest.repo === "test-owner/APAD" && u2.manifest.commit === head && sumLine === `${dr.j.sha256}  apad-${dr.j.tag}.apadpkg` && !existsSync(ghArgv), JSON.stringify({ dr: dr.j, err: dr.err.slice(-300), extra: set.filter((f) => !want.includes(f)), missing: want.filter((f) => !set.includes(f)) }));
  { // D123: the report vocabulary is generated into the package (never tracked), listed in its manifest; without the playbook the release is refused
    const vocab = (() => { try { return read(join(base, "dry-unpacked", "server", "report-vocab.txt")); } catch { return ""; } })();
    const fresh = vocabText(headSources(T, (rel) => !!covered(rel, programList(T).filter((e) => e.tag === "program")))), tracked = g(T, "ls-files", "--", "server/report-vocab.txt").out;
    const mf = u2.ok ? u2.manifest.files["server/report-vocab.txt"] : undefined;
    const P = join(T, "agentic-pipeline-playbook"), aside = join(base, "playbook-aside");
    renameSync(P, aside); mkdirSync(P); // as a checkout without its submodule: an empty folder, the tree still clean
    const np = rel("--dry-run", "--prerelease", "--out", join(base, "release-out-nopb")); // a regular one stops at its notes already
    rmdirSync(P); renameSync(aside, P);
    check("release tool (D123): the package carries server/report-vocab.txt, generated from HEAD's files and the playbook at its pointer (same bytes as a fresh generation), in its manifest with its sha256, never tracked; without the playbook the release is refused, nothing written",
      !!vocab && vocab === fresh && /\[rules\]\nCO1\nTE4\nTE9\n/.test(vocab) && mf?.sha256 === createHash("sha256").update(vocab).digest("hex") && !tracked
        && np.code === 1 && /playbook .*is not here/.test(np.j.error ?? "") && !existsSync(join(base, "release-out-nopb", "SHA256SUMS")),
      JSON.stringify({ vocab: vocab.length, same: vocab === fresh, mf, tracked, np: np.j }));
  }
  { // an unknown argument (--help, a typo) refuses before anything runs, nothing published or written
    const hOut = join(base, "release-out-help"), h1 = rel("--help", "--out", hOut), h2 = rel("--dry-run", "--notes");
    check("release tool: an unknown argument (--help) or an option without its value is refused before anything runs; nothing published or written", h1.code === 1 && /unknown argument "--help"/.test(h1.j.error ?? "") && h2.code === 1 && /--notes needs a value/.test(h2.j.error ?? "") && !existsSync(hOut) && !existsSync(ghArgv), JSON.stringify([h1.j, h2.j]));
  }
  { // D119: the zip for people = the checked folder with its manifest under APAD/, read back by a reader of its own
    const zr = dr.code === 0 ? unzipEntries(new Uint8Array(readFileSync(dr.j.zip))) : [];
    const dir = join(base, "dry-unpacked"), names = zr.map((e) => e.name).sort();
    const wantNames = [...set, "program-manifest.json"].map((f) => `APAD/${f}`).sort();
    const same = zr.every((e) => { const f = e.name.slice(5); try { return Buffer.from(readFileSync(join(dir, ...f.split("/")))).equals(Buffer.from(e.data)); } catch { return false; } });
    const modes = zr.every((e) => { const f = e.name.slice(5); const want = f === "program-manifest.json" ? false : u2.ok && u2.manifest.files[f]?.exec === true; return e.unix && e.exec === want; });
    const lines = read(join(out, "SHA256SUMS")).trim().split("\n"), zh = dr.code === 0 ? createHash("sha256").update(readFileSync(dr.j.zip)).digest("hex") : "";
    const top = join(base, "zip-unpacked"); for (const e of zr) { const p = join(top, ...e.name.split("/")); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, e.data); }
    const inst = zr.length ? R.installed(join(top, "APAD")) : null;
    const again = rel("--dry-run", "--out", join(base, "release-out-zip2"));
    check("release tool (D119): APAD-<tag>.zip holds the package's files and its manifest under APAD/ (same bytes, exec bits for Linux), its own SHA256SUMS line; a folder unpacked from it names the release repository and version; the same commit gives the same zip",
      dr.code === 0 && dr.j.zip.endsWith(`APAD-${dr.j.tag}.zip`) && JSON.stringify(names) === JSON.stringify(wantNames) && same && modes && lines.length === 2 && lines[1] === `${zh}  APAD-${dr.j.tag}.zip` && dr.j.zipSha256 === zh
        && inst?.repo === "test-owner/APAD" && inst?.commit === head && inst?.version === dr.j.version && again.code === 0 && again.j.zipSha256 === zh,
      JSON.stringify({ zip: dr.j?.zip, n: names.length, want: wantNames.length, same, modes, lines, inst, again: again.j?.zipSha256 }));
  }
  { // D103: the hosted checks are asked before publishing; an answer that is not a green HEAD refuses the release
    const prev = env.APAD_TEST_GITHUB_API; env.APAD_TEST_GITHUB_API = "http://127.0.0.1:9"; env.GH_TOKEN = "fake-token"; // nothing listens: GitHub cannot be asked (a token: the stand-in gh records publishing only)
    const wr = rel("--out", join(base, "release-out-wf")); if (prev === undefined) delete env.APAD_TEST_GITHUB_API; else env.APAD_TEST_GITHUB_API = prev; delete env.GH_TOKEN;
    check("release tool (D103): when the hosted checks of HEAD cannot be confirmed green, nothing is published and the reason is named", wr.code === 1 && /hosted checks are not ready/.test(wr.j.error ?? "") && !existsSync(ghArgv), JSON.stringify(wr.j));
  }
  const notes = join(base, "notes.txt"); writeFileSync(notes, "What is new in short.\n\n### After updating\n- Nothing to do.\n");
  // a real release asks GitHub: the stand-in, with green hosted runs of HEAD before it; `onList` = once the tags were read for the number
  let onList: (() => void) | null = null, lists = 0;
  const hosted = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const u = new URL(req.url), p = u.pathname, j = (x: unknown) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
    if (/^\/repos\/(?!test-owner\/)[^/]+\/[^/]+\/releases\/latest$/.test(p)) return j({ tag_name: "v0" });
    if (p.endsWith("/actions/workflows")) return j({ workflows: readdirSync(join(T, ".github", "workflows")).map((f, i) => ({ id: i + 1, path: `.github/workflows/${f}` })) });
    if (/\/workflows\/\d+\/runs$/.test(p)) return j({ workflow_runs: [{ id: 1, head_sha: g(T, "rev-parse", "HEAD").out.split("\n")[0], status: "completed", conclusion: "success", html_url: "x" }] });
    if (/\/runs\/\d+\/jobs$/.test(p)) return j({ jobs: [] });
    if (p.endsWith("/releases") && ++lists === 1) onList?.();
    return fetch(gh.url + p + u.search, { headers: req.headers });
  } });
  hostedStop = () => hosted.stop(true);
  const real = async (...a: string[]) => { rmSync(ghArgv, { force: true }); lists = 0;
    const p = Bun.spawn([process.execPath, join(T, "tools", "release.ts"), ...a], { cwd: T, env: { ...env, APAD_TEST: "1", APAD_TEST_GITHUB_API: `http://127.0.0.1:${hosted.port}`, APAD_TEST_GITHUB_BASE: join(base, "remote"), GH_TOKEN: "fake-token-for-the-stand-in" }, stdout: "pipe", stderr: "pipe" });
    const [o1, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); const code = await p.exited; let j: any = {}; try { j = JSON.parse(o1.trim().split("\n").pop() ?? ""); } catch {} return { code, j, err: e, argv: JSON.parse(read(ghArgv) || "null") }; };
  gh.setMode("ok"); gh.publish("v2026.01.01-1111111", "", []);
  const off = rel("--notes", notes, "--out", join(base, "release-out-off"));
  check("release tool (D136): a real release that may not ask GitHub (APAD_NO_FETCH) is refused, nothing published", off.code === 1 && /version number is not certain/.test(off.j.error ?? "") && !existsSync(ghArgv), JSON.stringify(off.j));
  const pr = await real("--notes", notes, "--out", join(base, "release-out-2")), argv = pr.argv ?? [];
  const tag = pr.j.tag, ver = pr.j.version;
  { // D90
    const pd = rel("--dry-run", "--prerelease", "--out", join(base, "release-out-3"));
    check("release tool --prerelease: gh gets --prerelease and a title that says so; without the option neither", pd.code === 0 && pd.j.prerelease === true && pd.j.gh.includes("--prerelease") && pd.j.gh[pd.j.gh.indexOf("--title") + 1] === `APAD ${pd.j.version} (pre-release)` && pr.j.prerelease === false && !pr.j.gh.includes("--prerelease"), JSON.stringify([pd.j, pd.err.slice(-200)]));
  }
  check("release tool: the stand-in gh gets `release create <tag> <package> <zip> SHA256SUMS --repo <origin> --target <HEAD> --title … --notes-file …`",
    pr.code === 0 && tag === "v1.0.0" && JSON.stringify(argv) === JSON.stringify(["release", "create", tag, pr.j.package, pr.j.zip, pr.j.sums, "--repo", "test-owner/APAD", "--target", head, "--title", `APAD ${ver}`, "--notes-file", pr.j.notes, "--latest"]) && read(pr.j.notes).startsWith("What is new in short.") && pr.j.package.endsWith(`apad-${tag}.apadpkg`), JSON.stringify({ argv, j: pr.j, err: pr.err.slice(-300) }));
  { // D136: a number once used is never used again
    g(O, "tag", "v1.4.0", "main"); // only on origin: a withdrawn release keeps its tag
    const a1 = await real("--dry-run", "--notes", notes, "--out", join(base, "used-1")); gh.publish("v1.6.0", "", [], { draft: true, also: true });
    const a2 = await real("--dry-run", "--notes", notes, "--out", join(base, "used-2"));
    onList = () => g(O, "tag", "v1.6.1", "main"); const a3 = await real("--notes", notes, "--out", join(base, "used-3")); onList = null; g(O, "tag", "-d", "v1.4.0"); g(O, "tag", "-d", "v1.6.1");
    renameSync(O, `${O}.away`); const a4 = await real("--notes", notes, "--out", join(base, "used-4")); renameSync(`${O}.away`, O);
    gh.fail("GET", /\/repos\/test-owner\/APAD\/releases$/, 500, {}, 9); const a5 = await real("--notes", notes, "--out", join(base, "used-5")); gh.clearFails(); gh.publish("v2026.01.01-1111111", "", []);
    check("release tool (D136): the number counts on from a tag only origin has and from a draft; a tag made while it packaged, tags of origin or releases that cannot be read → refused, nothing published",
      a1.j.tag === "v1.4.1" && a2.j.tag === "v1.6.1" && a3.code === 1 && /the tag v1\.6\.1 was made meanwhile/.test(a3.j.error) && !a3.argv && a4.code === 1 && /tags of origin could not be read/.test(a4.j.error) && !a4.argv && a5.code === 1 && /not certain/.test(a5.j.error) && !a5.argv, JSON.stringify([a1.j.tag, a1.j.error, a2.j.tag, a2.j.error, a3.j.error, a4.j.error, a5.j.error]));
  }
  { // D102: a release from a repository that moved is refused without --bridge
    const key = Object.keys(JSON.parse(read(join(T, "server", "moved.json")) || "{}"))[0];
    if (key) {
      g(T, "remote", "set-url", "origin", `https://github.com/${key}.git`);
      const b1 = rel("--dry-run", "--out", join(base, "bridge-1")), b2 = rel("--dry-run", "--bridge", "--out", join(base, "bridge-2"));
      g(T, "remote", "set-url", "origin", "https://github.com/test-owner/APAD.git");
      check("release tool (D102): a repository that moved (server/moved.json) → refused, naming where it moved; with --bridge it is made", b1.code === 1 && /moved\.json sends the installs/.test(b1.j.error) && b2.code === 0 && b2.j.dryRun === true, JSON.stringify([b1.j, b2.j, b2.err.slice(-300)]));
    } else check("release tool (D102): server/moved.json names a moved repository", false, "no entry");
  }
  { // D122 notes for users: the newest CHANGELOG.md section, judged; the download hint for the Releases page only
    const N = await import("./release-notes");
    const nf = read(dr.j.notes ?? ""), sec = N.newestSection(read(join(T, "CHANGELOG.md")));
    check("release tool (D122) --dry-run: prints the notes it would publish (the newest CHANGELOG.md section, then the download hint below the page-only marker), says that What is new hides the hint, and gives them to gh as --notes-file",
      dr.code === 0 && !!sec && dr.j.notesFrom === `CHANGELOG.md line ${sec.line}` && nf === N.compose({ tag: dr.j.tag, notes: sec.body, made: nf.match(/^Version 1\.0\.0, made \d{4}-\d{2}-\d{2} from commit [0-9a-f]{7}\.$/m)?.[0] ?? "-" }) && nf.indexOf(sec.body) < nf.indexOf(R.PAGE_ONLY) && nf.includes(`APAD-${dr.j.tag}.zip`)
        && dr.err.includes("the notes it would publish") && dr.err.includes(`What is new in the portal hides the line ${R.PAGE_ONLY} and everything below it`) && dr.err.includes(sec.body.split("\n")[0]) && dr.j.gh.includes("--notes-file") && dr.j.gh[dr.j.gh.indexOf("--notes-file") + 1] === dr.j.notes,
      JSON.stringify({ j: dr.j, err: dr.err.slice(-600) }));
    const bad: [string, string, RegExp][] = [
      ["Fixes things.\n### Fixed\n- Run `./apad update` once.\n### After updating\n- Nothing to do.\n", "line 3", /run a command/],
      ["Fixes things.\n### Fixed\n- The crash of abc1234f is gone.\n### After updating\n- Nothing to do.\n", "line 3", /commit hash/],
      ["Fixes things.\n\n### Fixed\n- **Fixed x:** a PLANTED line.\n", "line 4", /a planted fault\. Instead: write it plainly/],
      ["Fixes things.\n\n### Fixed\n- NOANSWER\n", "", /bin\/notes-check gave no answer \(exit 1\): planted/],
      ["Fixes things.\n\n### Fixed\n- As D122 says.\n", "line 4", /internal id/],
      [`Fixes things.\n### Fixed\n- ${"A fix. ".repeat(600)}\n### After updating\n- Nothing to do.\n`, "line 1", /characters long; What is new shows the first 4000/],
    ];
    const got = bad.map(([text, line, why], i) => { const f = join(base, `bad-notes-${i}.md`), o2 = join(base, `bad-out-${i}`); writeFileSync(f, text); const r = rel("--dry-run", "--notes", f, "--out", o2);
      return { ok: r.code === 1 && (!line || (r.j.error ?? "").includes(`${f} ${line}:`)) && why.test(r.j.error ?? "") && !existsSync(o2), e: r.j.error }; });
    check("release tool (D122): notes that tell the user to run a command, hold a commit hash or an id of the spec, or are longer than What is new shows, and notes in which the playbook's bin/notes-check finds something or that it cannot judge, are refused, naming the file and the line; nothing written", got.every((x) => x.ok), JSON.stringify(got));
    { const one = (l: string) => N.notesProblems(l, "f.md", 1), long = (n: number) => N.notesProblems("a".repeat(n), "f.md");
      const hp = ["Works on M1 and M2 Macs.", "Press D1 or R2 to choose."].map(one), dp = ["As D122 says.", "R10 holds.", "QJ-12 is fixed."].map(one), over = long(R.NOTES_MAX + 1);
      check("release notes (D122): the spec's own ids are refused, short forms (M1, D1, R2) pass; notes as long as What is new shows pass, one character more is refused", hp.every((x) => !x.length) && dp.every((x) => x.length === 1) && !long(R.NOTES_MAX).length && over.length === 1 && over[0].includes(`${R.NOTES_MAX + 1} characters`), JSON.stringify({ hp, dp, over })); }
    { // who judges: exactly this section, passed by somebody else; without the tool a regular release is refused
      const asked = () => JSON.parse(read(join(base, "notes-asked.json")) || "[]").join(" "), tool = join(T, "agentic-pipeline-playbook", "bin", "notes-check");
      const o = (n: string) => ["--dry-run", "--out", join(base, `judge-${n}`)], a1 = rel(...o("1")), how = asked();
      env.STAND_IN_JUDGE = "none"; const a2 = rel(...o("2")); delete env.STAND_IN_JUDGE;
      renameSync(tool, join(base, "notes-check.away")); g(join(T, "agentic-pipeline-playbook"), "update-index", "--assume-unchanged", "bin/notes-check"); const a3 = rel(...o("3")), a4 = rel("--prerelease", ...o("4")), said: string[] = [], c = N.changelogProblems(read(join(T, "CHANGELOG.md")), (l) => said.push(l)); renameSync(join(base, "notes-check.away"), tool); g(join(T, "agentic-pipeline-playbook"), "update-index", "--no-assume-unchanged", "bin/notes-check");
      check("release tool (D122): bin/notes-check is asked for the changelog at HEAD with --judged; notes nobody else has passed are refused, saying what to do; without that tool a regular release is refused and a pre-release goes on and says so",
        a1.code === 0 && / --judged$/.test(how) && how.includes("- --as CHANGELOG.md --project ") && a2.code === 1 && /no judge was started on these notes\. Instead: start one/.test(a2.j.error ?? "") && !existsSync(join(base, "judge-2"))
          && a3.code === 1 && /no regular release goes out with unchecked notes: the playbook here has no bin\/notes-check/.test(a3.j.error ?? "") && a4.code === 0 && /the notes were not checked: /.test(a4.err), JSON.stringify([a1.j.error, how, a2.j.error, a3.j.error, a4.j.error, a4.err.slice(-300), c, said])); }
    { const real = join(APAD_DIR, "agentic-pipeline-playbook", "bin", "notes-check"), first = read(join(APAD_DIR, "server", "fixtures", "notes", "1.4.0-first.md"));
      const good = "# Changelog\n\n## APAD next\nA new look. The menu moved.\n\n### After updating\nReload other open APAD pages once.\n\n### Added\n- **Start page:** it shows what needs you or where you were last.\n\n### Changed\n- **Menu moved:** it is now at the bottom of the side panel.\n\n### Fixed\n- **Fixed Undo:** it could take back a newer update than the one you were shown.\n- **Also:** smaller fixes.\n";
      if (!existsSync(real)) console.log("ok   release: SKIP: the playbook this checkout points at has no bin/notes-check yet, so its judgement of real notes is not tested");
      else {
        const said: string[] = [], f = N.changelogProblems(first), w = N.changelogProblems(good.replace("a newer update", "a newer submodule's update")), none = N.notesCheck(good, { as: "CHANGELOG.md", section: "## APAD 9.9.9 (2026-01-01)" }), ok = N.changelogProblems(good.replace("- **Fixed Undo", "<!-- notes-check: allow shape: planted for this very test -->\n- Fixed. **Undo"), (l) => said.push(l)), j = N.notesCheck(good, { as: "CHANGELOG.md", judged: true });
        check("release notes (D122), by the playbook's own check: the first notes of 1.4.0 are refused, good ones pass; a word of the team's work, a missing section and notes nobody else passed are named; an exception is printed; a released section is not judged again",
          f.length > 10 && f.some((x) => /^CHANGELOG\.md line \d+: the entry does not begin with a bold summary/.test(x)) && !N.changelogProblems(good).length && w.length === 1 && /line 16: "submodule" is a word of the team/.test(w[0]) && none.problems.length === 1 && !ok.length && said.length === 1 && /planted for this very test/.test(said[0])
            && j.problems.length === 1 && /no judge was started/.test(j.problems[0]) && !N.changelogProblems(first.replace("## APAD next", "## APAD 1.4.0 (2026-01-01)")).length, JSON.stringify([f.length, f.slice(0, 2), N.changelogProblems(good), w, none, ok, said, j])); } }
    // a checkout whose changelog has no section: a regular release refused, a pre-release keeps its one line
    const cl0 = read(join(T, "CHANGELOG.md"));
    const push = (msg: string) => { g(T, "add", "-A"); g(T, "commit", "-qm", msg); g(T, "push", "-q", O, "HEAD:refs/heads/main"); g(T, "fetch", "-q", O, "+refs/heads/main:refs/remotes/origin/main"); recordGreen(T, treeAt(T)); };
    writeFileSync(join(T, "CHANGELOG.md"), cl0.slice(0, cl0.indexOf("\n## ") + 1)); push("no section");
    const m1 = rel("--dry-run", "--out", join(base, "notes-m1")), m2 = rel("--dry-run", "--prerelease", "--out", join(base, "notes-m2")), m2n = read(m2.j.notes ?? "");
    check("release tool (D122): a regular release whose CHANGELOG.md has no section is refused, saying notes are needed and where; nothing written. A pre-release is made with its one line and the hint",
      m1.code === 1 && /notes for users are needed/.test(m1.j.error ?? "") && /CHANGELOG\.md/.test(m1.j.error ?? "") && !existsSync(join(base, "notes-m1"))
        && m2.code === 0 && m2n.startsWith(`APAD ${m2.j.version} — pre-release: checked on Linux only, not yet on Windows\n\n${R.PAGE_ONLY}`), JSON.stringify([m1.j, m2.j, m2n.slice(0, 200)]));
    // the newest section is the one the last regular release had (GitHub's "latest", the stand-in): refused until a new one is written
    writeFileSync(join(T, "CHANGELOG.md"), cl0.replace(/^## APAD next$/m, "## APAD 7.1.0 (2026-01-31)")); push("just released");
    const j1 = rel("--dry-run", "--out", join(base, "notes-j1")), j2 = rel("--dry-run", "--prerelease", "--out", join(base, "notes-j2")), j2n = read(j2.j.notes ?? "");
    check("release tool (D122, D136): right after a release, with no section for the next one yet, a regular release is refused in one sentence that says so and what to write; a pre-release has its one line, not the released notes again",
      j1.code === 1 && /^notes for users are needed: the newest section of CHANGELOG\.md \(line \d+\) is that of 7\.1\.0, which is released\. Write a section at the top of CHANGELOG\.md: "## APAD next"/.test(j1.j.error ?? "") && !j1.j.error.includes("\n") && !existsSync(join(base, "notes-j1"))
        && j2.code === 0 && j2n.startsWith(`APAD ${j2.j.version} — pre-release: checked on Linux only, not yet on Windows\n\n${R.PAGE_ONLY}`), JSON.stringify([j1.j, j2.j, j2n.slice(0, 200)]));
    writeFileSync(join(T, "CHANGELOG.md"), cl0); push("section back");
    const oldTag = "v2026.01.01-aaaaaaa"; g(T, "tag", oldTag); gh.setMode("ok"); gh.publish(oldTag, "old notes", []);
    const prevE = { api: env.APAD_TEST_GITHUB_API, tok: env.GH_TOKEN }; env.APAD_TEST_GITHUB_API = gh.url; env.GH_TOKEN = "fake-token-for-the-stand-in";
    const relA = async (...a: string[]) => { const p = Bun.spawn([process.execPath, join(T, "tools", "release.ts"), ...a], { cwd: T, env, stdout: "pipe", stderr: "pipe" }); // the stand-in answers from this process: never block it
      const [o1, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); const code = await p.exited; let j: any = {}; try { j = JSON.parse(o1.trim().split("\n").pop() ?? ""); } catch {} return { code, j, err: e }; };
    const e1 = await relA("--dry-run", "--out", join(base, "notes-e1")), e2 = await relA("--dry-run", "--prerelease", "--out", join(base, "notes-e2")), e2n = read(e2.j.notes ?? "");
    writeFileSync(join(T, "CHANGELOG.md"), cl0.replace(/\n## APAD next/, "\n## APAD 1.0.0 (2026-01-31)")); push("date only");
    const e1d = await relA("--dry-run", "--out", join(base, "notes-e1d"));
    writeFileSync(join(T, "CHANGELOG.md"), cl0); push("heading back");
    const prevApi = env.APAD_TEST_GITHUB_API; env.APAD_TEST_GITHUB_API = "http://127.0.0.1:9"; // GitHub cannot be asked
    const e4 = await relA("--dry-run", "--out", join(base, "notes-e4")), e5 = await relA("--dry-run", "--prerelease", "--out", join(base, "notes-e5")), e5n = read(e5.j.notes ?? ""); env.APAD_TEST_GITHUB_API = prevApi;
    gh.setMode("none"); const e6 = await relA("--dry-run", "--out", join(base, "notes-e6")); gh.setMode("ok");
    check("release tool (D122): a section whose only change is its heading's date is not new; when GitHub cannot be asked, or shows no regular release, the output says the notes were not compared (a pre-release then keeps its one line when a release tag here has the section)",
      e1d.code === 1 && (e1d.j.error ?? "").includes(`already published with ${oldTag}`) && e4.code === 0 && /could not be compared/.test(e4.err) && e5.code === 0 && e5n.startsWith(`APAD ${e5.j.version} — pre-release: checked on Linux only, not yet on Windows\n\n${R.PAGE_ONLY}`)
        && e6.code === 0 && /shows no regular release/.test(e6.err), JSON.stringify([e1d.j.error, e4.err.slice(0, 300), e5n.slice(0, 120), e6.err.slice(0, 300)]));
    writeFileSync(join(T, "CHANGELOG.md"), cl0.replace("\n## ", "\n## APAD next\nA newer version with one fix.\n\n### Fixed\n- A window no longer flickers.\n\n### After updating\n- Nothing to do.\n\n## ")); push("new section");
    const e3 = await relA("--dry-run", "--out", join(base, "notes-e3")), e3n = read(e3.j.notes ?? "");
    env.APAD_TEST_GITHUB_API = "http://127.0.0.1:9"; const e7 = await relA("--dry-run", "--prerelease", "--out", join(base, "notes-e7")), e7n = read(e7.j.notes ?? "");
    check("release tool (D122): a pre-release that cannot ask GitHub still takes a section no release tag here has, under its first line, and says so",
      e7.code === 0 && /could not be compared/.test(e7.err) && /the pre-release takes it/.test(e7.err) && e7.j.notesFrom === "CHANGELOG.md line 4" && e7n.startsWith(`APAD ${e7.j.version} — pre-release: checked on Linux only, not yet on Windows\n\nA newer version with one fix.`), JSON.stringify([e7.j.error, e7n.slice(0, 200), e7.err.slice(0, 500)]));
    for (const [k, v] of [["APAD_TEST_GITHUB_API", prevE.api], ["GH_TOKEN", prevE.tok]] as const) if (v === undefined) delete env[k]; else env[k] = v;
    check("release tool (D122): a section byte-equal to the newest one at the last regular release's tag is refused for a regular release (naming the tag) and left out of a pre-release; a new section at the top is taken",
      e1.code === 1 && (e1.j.error ?? "").includes(`already published with ${oldTag}`) && e2.code === 0 && !e2n.includes(sec?.body.split("\n")[0] ?? "-")
        && e3.code === 0 && e3.j.notesFrom === "CHANGELOG.md line 4" && e3n.startsWith("A newer version with one fix."), JSON.stringify([e1.j, e2.j.error, e2n.slice(0, 200), e3.j.error, e3.err.slice(-300)]));
    { // D136: published from the changelog → its section gets the number; a new section that still holds a line of it is refused
      const cl1 = read(join(T, "CHANGELOG.md")), day = g(T, "log", "-1", "--format=%cI").out.slice(0, 10); gh.setMode("ok"); gh.publish(oldTag, "", []);
      const p1 = await real("--out", join(base, "sec-1")), after = read(join(T, "CHANGELOG.md"));
      g(T, "tag", "v1.0.0"); gh.publish("v1.0.0", "", []);
      writeFileSync(join(T, "CHANGELOG.md"), cl1.replace("### Fixed\n", "### Fixed\n- A new fix.\n")); push("a new line in the old section");
      const p2 = await real("--dry-run", "--out", join(base, "sec-2"));
      { // published notes corrected: the section at HEAD goes on that version's page, what stands below the marker stays
        const below = `${R.PAGE_ONLY}\nThe hint.\n\nVersion 1.0.0, made.\nFixes reports: x`, edit = (...a: string[]) => real("--edit-notes", ...a), text = after.replace("### Fixed\n", "### Fixed\n<!-- notes-check: allow length: a planted reason -->\n- **Fixed y:** it blinked.\n");
        writeFileSync(join(T, "CHANGELOG.md"), text); const u = await edit("v1.0.0"); push("the notes of 1.0.0 corrected");
        gh.publish("v1.0.0", `Old.\n\n${below}`, []);
        const d = await edit("v1.0.0", "--dry-run"), want = `${N.published(N.newestSection(text)!.body)}\n\n${below}`, gone = await edit("v7.7.7"), bad = await edit("v1.0.0-pre.1"), more = await edit("v1.0.0", "--prerelease");
        env.STAND_IN_JUDGE = "none"; const nj = await edit("v1.0.0"); delete env.STAND_IN_JUDGE;
        const x = await edit("v1.0.0"), how = JSON.parse(read(join(base, "notes-asked.json")) || "[]").join(" ");
        gh.publish("v1.0.0", want, []); const same = await edit("v1.0.0"); gh.publish("v1.0.0", "Old, no marker.", []); const nm = await edit("v1.0.0");
        check("release tool --edit-notes (D122): the section CHANGELOG.md holds for that version at HEAD, judged like that of a release, goes on its page above what stands below the page-only marker, without the reason of an exception; the dry run and equal notes change nothing",
          d.code === 0 && !d.argv && d.err.includes(want.replace(/^/gm, "  | ")) && !want.includes("planted reason") && want.includes("it blinked") && x.code === 0 && JSON.stringify(x.argv?.slice(0, 6)) === JSON.stringify(["release", "edit", "v1.0.0", "--repo", "test-owner/APAD", "--notes-file"]) && how.includes(`--section ## APAD 1.0.0 (${day}) --judged`) && same.code === 0 && same.j.changed === false && !same.argv, JSON.stringify([d.j, d.err.slice(-900), x.j, x.argv, x.err.slice(-300), how, same.j]));
        check("release tool --edit-notes (D122): a changelog that is not committed, a version without a section, a pre-release, another option, notes nobody else has passed and a page without the marker are each refused, nothing published",
          [[u, /not committed/], [gone, /has no section of 7\.7\.7/], [bad, /no tag of a regular release/], [more, /takes a tag and --dry-run/], [nj, /no judge was started/], [nm, /cannot be told/]].every(([q, why]: any) => q.code === 1 && why.test(q.j.error ?? "") && !q.argv), JSON.stringify([u, gone, bad, more, nj, nm].map((q) => [q.code, q.j.error, q.argv])));
        gh.publish("v1.0.0", "", []);
      }
      writeFileSync(join(T, "CHANGELOG.md"), after.replace("\n## ", "\n## APAD next\nOne more fix.\n\n### Fixed\n- A new fix.\n\n### After updating\n- Nothing to do.\n\n## ")); push("a section of its own");
      const p3 = await real("--dry-run", "--out", join(base, "sec-3"));
      check("release tool (D136): a published section is named with its number and day in the checkout, nothing else changed; a section that repeats a line of the last release is refused, naming the line; a new one above it is taken",
        p1.code === 0 && after === cl1.replace("## APAD next", `## APAD 1.0.0 (${day})`) && p2.code === 1 && /repeats what v1\.0\.0 already told/.test(p2.j.error) && p2.j.error.includes("- A window no longer flickers.") && !p2.j.error.includes("A new fix") && p3.code === 0 && p3.j.tag === "v1.0.1", JSON.stringify([p1.j.error, p1.err.slice(-300), after.slice(0, 200), p2.j.error, p3.j.tag, p3.j.error]));
      g(T, "tag", "-d", "v1.0.0"); writeFileSync(join(T, "CHANGELOG.md"), cl1); push("as before");
    }
    { // D136: a development folder's copy has the number at exactly the release's commit, else the date form (the published tag also makes the tool count on)
      const { manifest } = await import("../server/copy"), ver = () => manifest(T, T, []).version, a0 = ver();
      g(T, "tag", "v1.4.0"); const a1 = ver(), pd = rel("--dry-run", "--out", join(base, "num-1")), log = read(join(T, "CHANGELOG.md"));
      writeFileSync(join(T, "CHANGELOG.md"), log + "\nx\n"); const a2 = ver(); writeFileSync(join(T, "CHANGELOG.md"), log); g(T, "tag", "-d", "v1.4.0");
      check("a copy of a development folder is version 1.4.0 at exactly the commit v1.4.0, and the date form before and with changes; the next release counts on from the tag", /^\d{4}-\d{2}-\d{2} [0-9a-f]{7}$/.test(a0) && a1 === "v1.4.0" && a2 === a0 && pd.j.tag === "v1.4.1", JSON.stringify([a0, a1, a2, pd.j.tag, pd.j.error]));
    }
    // What is new (server/release.ts plain): the hint and the marker never shown; an old release without notes says so
    const body = N.compose({ tag: "v2026.03.03-bbbbbbb", notes: "Summary sentence.\n\n### Fixed\n- **A fix** in `Share APAD`.\n\n### After updating\n- Nothing to do." });
    const rp = "test-owner/APAD";
    { // every front-page heading the page-only hint names (*…* on the front page) exists in README.md
      const named = N.hintHeadings(), missing = N.missingHeadings(read(join(APAD_DIR, "README.md")));
      check("the download hint names only headings the front page has", named.length > 0 && !missing.length, `named ${JSON.stringify(named)}; not in README ${JSON.stringify(missing)}`);
    }
    { // (h) the same file in the installed program: what the Update page shows of it
      const W = await import("../server/news"), D = join(base, "news"), log = join(D, "CHANGELOG.md"); mkdirSync(D);
      check("What is new (D122 g): the program's own CHANGELOG.md is read (its form is the document check's), and a mark that the page cannot draw, or an empty version, is a problem of that check", W.news(APAD_DIR).sections.length > 0
        && N.shownProblems("## APAD next\nOne.\n\n## APAD 1.0.0 (2026-01-02)\n- **open\n\n## APAD 0.9.0 (2026-01-01)\n").length === 2 && !N.shownProblems("## APAD next\nOne **b** `**`.\n").length, JSON.stringify(N.shownProblems("## APAD next\nOne.\n\n## APAD 1.0.0 (2026-01-02)\n- **open\n\n## APAD 0.9.0 (2026-01-01)\n")));
      const text = "# Changelog\nhead\n\n## APAD next\nOne\nsentence.\n\n### Added\n- **Bold *and* more** and *slanted* and `x`.\n  goes on\n- See [the page](javascript:alert(1)) 2 * 3 * 4\n\n1. first\n2. second\n\n## APAD 1.0.0 (2026-01-02)\nOld <img src=x onerror=alert(1)>.\n";
      const want = [{ version: "1.1.0", date: "", blocks: [{ kind: "p", lines: [[["One sentence."]]] }, { kind: "h", lines: [[["Added"]]] }, { kind: "ul", lines: [[["Bold and more", "b"], [" and "], ["slanted", "i"], [" and "], ["x", "c"], [". goes on"]], [["See the page 2 * 3 * 4"]]] }, { kind: "ol", lines: [[["first"]], [["second"]]] }] },
        { version: "1.0.0", date: "2026-01-02", blocks: [{ kind: "p", lines: [[["Old <img src=x onerror=alert(1)>."]]] }] }];
      check("What is new (D122 g): \"APAD next\" is the running version; headings, lists, bold, italics and code come as pieces, a link as its words, HTML as text; Windows line ends read the same", [text, text.replace(/\n/g, "\r\n")].every((t) => JSON.stringify(W.sections(t, "1.1.0").map(({ version, date, blocks }) => ({ version, date, blocks }))) === JSON.stringify(want)) && W.sections(text, null)[0].version === null, JSON.stringify(W.sections(text, "1.1.0")));
      const J2 = (x: { date: string }[]) => x.map((s) => s.date).join();
      const list = (n: number) => Array.from({ length: n }, (_, i) => `- Entry ${i + 1}. More of it.`).join("\n"), parts = (x: import("../server/news").Block[]) => x.map((b) => (b.kind === "h" ? b.lines[0][0][0] : b.lines.length)).join(), lead = W.shownOf(`First.\n\n### After updating\n${list(2)}\n\n### Added\n${list(3)}\n\n### Fixed\n${list(4)}\n`), idle = W.shownOf(`First.\n\n### After updating\nNothing to do.\n\n### Added\n${list(1)}\n`), g = W.shownOf(`First. All of it.\n\n### Added\n${list(3)}\n\n### Fixed\n${list(4)}\n\n### After updating\n${list(7)}\n`), six = W.shownOf(`First.\n\n### Added\n${list(6)}\n\n### After updating\nNothing to do.\n`), even = W.shownOf(`First.\n\n### Added\n${list(5)}\n\n### Fixed\n${list(2)}\n`);
      check("What is new (D122 g): at a glance a version of more than six entries shows its first five, whole, and says how many there are; the others follow in the file's order, so that they stand below; what is to do after updating is always shown, \"Nothing to do.\" never; six stand whole", parts(g.brief) === "1,Added,3,Fixed,2" && parts(g.rest) === "2" && parts(g.after) === "After updating,7" && g.all === 7 && JSON.stringify([...g.brief, ...g.rest].flatMap((b) => b.lines)) === JSON.stringify(g.blocks.slice(0, 5).flatMap((b) => b.lines)) && parts(six.brief) === "1,Added,6" && !six.rest.length && !six.after.length && six.all === 0 && parts(even.brief) === "1,Added,5" && parts(even.rest) === "Fixed,2", JSON.stringify([g, six, even].map((x) => [parts(x.brief), parts(x.rest), parts(x.after), x.all])));
      check("What is new (D122 g): After updating reads the same first, where it stands now, as last, where earlier versions have it; a comment in the file is not shown", parts(lead.brief) === "1,Added,3,Fixed,2" && parts(lead.rest) === "2" && parts(lead.after) === "After updating,2" && lead.all === 7 && parts(idle.brief) === "1,Added,1" && !idle.after.length
        && JSON.stringify(W.sections("## APAD next\nA.\n\n### Fixed\n<!-- notes-check: allow length: x -->\n- **B:** c.\n", null)[0].blocks) === JSON.stringify(W.sections("## APAD next\nA.\n\n### Fixed\n- **B:** c.\n", null)[0].blocks), JSON.stringify([lead, idle].map((x) => [parts(x.brief), parts(x.rest), parts(x.after), x.all])));
      const both = (first: boolean) => { const a = "### After updating\nReload.\n- Same step.\n\n", f = "### Fixed\n- Same.\n\n"; return `S.\n\n${first ? a + f : f + a}`; };
      check("release notes (D136): what repeats the last release is found with After updating first and last, and its own lines never count", [[true, true], [true, false], [false, true]].every(([x, y]) => JSON.stringify(N.repeated(both(x), both(y))) === '["- Same."]'), JSON.stringify(N.repeated(both(true), both(false))));
      check("What is new (D122 g): stars that mark nothing stay: file names with a star in one line, a star before a space", ["Takes *.md and *.ts files", "2 * 3 and 4 *5"].every((t) => JSON.stringify(W.bits(t)) === JSON.stringify([[t]])) && JSON.stringify(W.bits("a *b c* d")) === JSON.stringify([["a "], ["b c", "i"], [" d"]]), JSON.stringify([W.bits("Takes *.md and *.ts files"), W.bits("2 * 3 and 4 *5")]));
      check("What is new (D122 g): the version that runs has the day it was made while the file names none, another the day in its heading", J2(W.sections("## APAD next\nA.\n\n## APAD 1.0.0 (2026-01-02)\nB.\n", "1.1.0", "2026-01-05")) === "2026-01-05,2026-01-02" && J2(W.sections("## APAD 1.1.0 (2026-01-04)\nA.\n", "1.1.0", "2026-01-05")) === "2026-01-04");
      check("What is new (D122 g): a release's notes keep their marks for the page: its title and what is below the page's own part are left out", R.marked(`# APAD 1.2.3\n\nOne.\n\n### Added\n- **B.** c\n\n${R.PAGE_ONLY}\nhint`) === "One.\n\n### Added\n- **B.** c" && R.marked("") === "" && R.plain("### Added\n- **B.** `c`") === "Added\n- B. c", JSON.stringify(R.marked("# APAD 1.2.3\n\nOne.")));
      const got: unknown[] = [], ask = () => { const n = W.news(D); got.push([n.sections.length, n.releases]); return n; };
      writeFileSync(join(D, "program-manifest.json"), JSON.stringify({ version: "v1.1.0", committed: "2026-01-05T10:00:00Z", repo: rp, files: {} }));
      const link = `https://github.com/${rp}/releases`, none = ask(); mkdirSync(log); const folder = ask(); rmSync(log, { recursive: true });
      writeFileSync(log, "no section here\n"); const odd = ask(); writeFileSync(log, `## APAD next\n${"x".repeat(W.NEWS_LIMITS.file)}\n`); const huge = ask();
      writeFileSync(log, `## a\n${"**[`*".repeat(60)}\n`.repeat(4000).slice(0, W.NEWS_LIMITS.file)); const many = ask(); writeFileSync(log, text); const good = ask();
      check("What is new (D122 g): a missing file, a folder in its place, a file without sections and one over the size limit give the Releases page only; of thousands of sections the newest are kept", [none, folder, odd, huge].every((n) => !n.sections.length && n.releases === link) && many.sections.length === W.NEWS_LIMITS.sections && good.sections[0].version === "1.1.0" && good.sections[0].date === "2026-01-05" && good.releases === link, JSON.stringify(got));
      check("What is new (D122 g): CHANGELOG.md is part of what a copy, an install and a release's package carry", (await import("../server/layout")).programFiles(APAD_DIR, "install").includes("CHANGELOG.md"));
    }
    const p1 = R.plain(body, rp), p2 = R.plain("APAD 2026-04-04 1234abc", rp), p3 = R.plain("APAD 2026-04-05 5678def — pre-release: checked on Linux only, not yet on Windows", rp);
    gh.publish("v2026.03.03-bbbbbbb", body.replace(/\n/g, "\r\n"), []); const c9 = keep(await R.check(A, o));
    check("What is new (D122): the notes without the download hint or marker, headings and emphasis as plain words; a release whose notes only name it says it has no notes and points to its Releases page",
      p1 === "Summary sentence.\n\nFixed\n- A fix in Share APAD.\n\nAfter updating\n- Nothing to do." && c9.notes === p1
        && p2 === `This release has no notes on what changed. Its Releases page on GitHub: https://github.com/${rp}/releases` && p3 === p2 && R.plain("APAD 1.0.0", rp) === p2 && R.plain("APAD 1.1.0-pre.2 — pre-release: checked on Linux only, not yet on Windows", rp) === p2, JSON.stringify([p1, p2, p3, c9.notes]));
  }
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  gh.stop(); hostedStop?.();
  for (let i = 0; i < 10; i++) { try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(300); } }
}
const badN = results.filter((x) => !x).length;
console.log(`release-test: ${results.length - badN}/${results.length} ok`);
process.exit(badN ? 1 : 0);
