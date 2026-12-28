// Artifact copies: whatever Claude publishes as a claude.ai artifact (publish_version, publish_files, edit_version) or
// exports from a Claude Doc as Markdown in a session APAD started is committed to branch `artifacts` of the user's
// private repository (the notes repository, server/notes.ts ensureRepo: found or created private on first need, on any
// install), and the session is told the links. This module owns the request format, the layout, the repository side
// and the view keys.
//  hand-off  server/artifacthook.ts (a PostToolUse hook) writes <usage dir>/<id>.artifacts/<name>.req.json; the server
//            polls those folders and answers in <name>.ack.json (recorded here, not yet sent) and <name>.ans.json.
//  layout    artifacts/<title-slug>--<id8>/ (index.html, or each `as` path) and docs/<title-slug>--<id8>/doc.md;
//            index.json at the branch's root lists every copy (id → folder, title, kind, claude.ai link, versions).
//  clone     a bare repository in the personal folder's notes/artifacts; commits are built from objects (no working
//            tree): recorded here first, then fetch, the unsent commits replayed on GitHub's tip (the newest publish
//            wins a clash; index.json merged), push. Pushed commits are never rewritten, never a force push; the
//            repository is checked to be private before every push.
//  switch    D138: without the user's yes (`on`) a copy is recorded here and GitHub is asked nothing; the yes sends what waited,
//            and only to the account it was given for (`may`), which also holds for a copy that is fetched for a view.
//  view      `/v/<key>/<path>` in the portal (server/main.ts): a key (HMAC under a secret made at each start) names one
//            folder of one commit for one hour; served read-only with a CSP sandbox (opaque origin, no portal access).
//  checks    publish_files paths: full local paths (no UNC), regular files with one name (no link, no hard link), outside
//            every APAD folder and the Claude login folder, opened once and judged by that descriptor; served names
//            without `..`, absolute parts, backslashes, git's own names (.git…, GIT~1), names Windows cannot hold,
//            case-only twins or a file and a folder of one name; the guard's secret rules on text; 32 MiB a file, 64 MiB
//            a publish. Every git step's exit code is checked: a failed one means no copy, said.
// Same code on Linux and Windows (git with core.autocrlf=false and core.longpaths=true; names split on `/` only).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, constants as FS, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { runGit, runGitNet, type GitCtx } from "./notegit";
import { ensureRepo, remoteUrl } from "./notes";
import { LOGIN, NOTES_REPO, signIn, stillPrivate, whoami } from "./github";
import { inside, key, nameProblem, plainText, real } from "./paths";
import { writeAtomic } from "./os";
import { testSwitch } from "./testswitch";
import { fromError, noteFault, plainFault } from "./faults";
import { TOOL_MATCHER } from "./usage";
import { localValues, Scanner } from "../tools/leak-check";
import type { Auth } from "./release";
import type { May } from "./safety";
import { flow, type Flow, type How } from "./recorder";

export const BRANCH = "artifacts";
export const MAX_FILE = 32 * 1024 * 1024, MAX_PUBLISH = 64 * 1024 * 1024;
/** A hand-off request older than this is dropped uncopied (a server that was down that long; the files may have changed). */
export const REQ_MAX_MS = 15 * 60_000;
/** The commit word of a portal link that means the copy's newest version (a link that survives the send's replay). */
export const LATEST = "latest";
const PLACE = "APAD menu → Sign-in & secrets";
const ID_RE = /^[0-9a-f][0-9a-f-]{7,63}$/i;
export const FOLDER_RE = /^(artifacts|docs)\/[a-z0-9-]{1,50}--[0-9a-f]{8,32}$/;
export const COMMIT_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

// ---------------- the hook's input ----------------
export type Kind = "version" | "files" | "edit" | "doc";
export interface Pub {
  kind: Kind; id: string; title: string; url: string | null; versions: number | null;
  content?: string; files?: { as: string; path: string }[]; remove?: string[]; replace?: boolean;
  edits?: { old_text: string; new_text: string }[]; doc?: Buffer;
}
/** The first text block's JSON object (a Docs answer goes on after it with plain text; the JSON ends at a blank line). */
function answerJson(resp: unknown): any {
  const blocks = Array.isArray(resp) ? resp : Array.isArray((resp as any)?.content) ? (resp as any).content : null;
  const t = blocks?.find((b: any) => b?.type === "text" && typeof b.text === "string")?.text ?? (typeof resp === "string" ? resp : null);
  if (typeof t !== "string") return null;
  for (const s of [t, t.split(/\r?\n\r?\n/)[0]]) { try { const j = JSON.parse(s); if (j && typeof j === "object" && !Array.isArray(j)) return j; } catch {} }
  return null;
}
const claudeUrl = (u: unknown) => (typeof u === "string" && /^https:\/\/claude\.ai\/[A-Za-z0-9/_-]{1,200}$/.test(u) ? u : null);
/** A PostToolUse hook input → what was published, or null when it is not a successful artifact publish (an error
 *  answer, another tool, a shape this version does not know): nothing is copied then. */
export function readHook(h: any): Pub | null {
  const tool = String(h?.tool_name ?? ""), inp = h?.tool_input ?? {};
  if (!new RegExp(TOOL_MATCHER).test(tool)) return null;
  const j = answerJson(h?.tool_response);
  if (!j) return null;
  const name = tool.replace(/^.*__/, "");
  if (name === "export") {
    const id = String(j?.frame?.slug ?? ""), b64 = j?.data?.bytes_b64;
    if (!ID_RE.test(id) || typeof b64 !== "string" || j?.data?.format !== "markdown") return null;
    const title = String(j?.data?.name ?? "").replace(/\.md$/i, "") || "doc";
    return { kind: "doc", id, title, url: claudeUrl(j?.frame?.url), versions: Number.isInteger(j?.rev) ? j.rev : null, doc: Buffer.from(b64, "base64") };
  }
  const id = String(j?.slug ?? "");
  if (!ID_RE.test(id)) return null;
  const versions = Array.isArray(j?.history) ? j.history.length : Number.isInteger(j?.seq) ? j.seq : null;
  const base = { id, title: String(j?.title ?? inp?.title ?? "") || "artifact", url: claudeUrl(j?.url), versions };
  if (name === "publish_version" && typeof inp?.content === "string") return { kind: "version", ...base, content: inp.content };
  if (name === "edit_version" && Array.isArray(inp?.edits)) return { kind: "edit", ...base, edits: inp.edits };
  if (name === "publish_files" && Array.isArray(inp?.files))
    return { kind: "files", ...base, files: inp.files, remove: Array.isArray(inp?.remove) ? inp.remove : [], replace: inp?.mode === "replace" };
  return null;
}

/** A title as shown and stored: C0/C1 control characters and bidi controls dropped, whitespace runs one space, trimmed,
 *  at most TITLE_MAX characters (code points; a longer one ends in …). Applied when a copy is recorded and again when
 *  index.json is read, since that file may come from another computer. */
export const TITLE_MAX = 200;
export function cleanTitle(t: unknown): string {
  const s = plainText(t);
  const cp = [...s];
  return cp.length <= TITLE_MAX ? s : cp.slice(0, TITLE_MAX - 1).join("").trimEnd() + "\u2026";
}
/** `<title-slug>`: lower-case ASCII letters, digits and `-`, at most 50, else `artifact`. */
export function titleSlug(t: string): string {
  const s = t.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "");
  return s || "artifact";
}
/** A served name (`as`, `remove`, a view path): `/`-separated, relative, each part a name Windows can hold. null = fine. */
export function servedNameProblem(as: unknown): string | null {
  if (typeof as !== "string" || !as) return "an empty name";
  if (as.includes("\\")) return "a backslash in the name";
  if (as.startsWith("/") || /^[A-Za-z]:/.test(as)) return "an absolute name";
  for (const part of as.split("/")) {
    if (part === "" || part === "." || part === "..") return "an empty, . or .. part in the name";
    const p = nameProblem(part); if (p) return `a name Windows cannot hold (${p})`;
    // git's own names, also as Windows (8.3 short name) and macOS (ignored characters) spell them
    const bare = part.replace(/[\u200b-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, "").toLowerCase();
    if (bare.startsWith(".git") || /^git~\d+$/.test(bare)) return "a name kept for git's own use (.git…)";
  }
  return null;
}
/** A file and a folder of one name among the files of a copy (`a` and `a/b`). null = fine. */
export function fileFolderClash(names: Iterable<string>): string | null {
  const all = new Set(names);
  for (const n of all) { const parts = n.split("/"); for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join("/"); if (all.has(d)) return `${d} is both a file and the folder of ${n}`; } }
  return null;
}

/** One publish_files file, read through one descriptor: the path must name a regular file with a single name (no link,
 *  no hard link) outside the denied folders; what is judged (type, size, link count, identity) is the open file itself,
 *  so a swap between the checks and the read is seen. Same steps on Linux and Windows (O_NOFOLLOW where it exists). */
export function readOne(path: string, deny: string[]): { bytes: Buffer } | { why: string } {
  let ls; try { ls = lstatSync(path); } catch { return { why: "could not be read" }; }
  if (ls.isSymbolicLink()) return { why: "is a link" };
  if (!ls.isFile()) return { why: "is not a regular file" };
  const r = real(path);
  if (!r) return { why: "could not be read" };
  if (deny.some((d) => key(r) === key(d) || inside(r, d))) return { why: "lies in an APAD folder or the Claude login folder" };
  let fd = -1;
  try {
    try { fd = openSync(r, FS.O_RDONLY | (FS.O_NOFOLLOW ?? 0)); } catch { return { why: "could not be read" }; }
    const st = fstatSync(fd);
    if (!st.isFile()) return { why: "is not a regular file" };
    if (st.nlink > 1) return { why: "has more than one name (a hard link), so APAD cannot tell which folder it belongs to" };
    if (st.ino && ls.ino && (st.ino !== ls.ino || st.dev !== ls.dev)) return { why: "changed while APAD was reading it" };
    if (st.size > MAX_FILE) return { why: `is over 32 MB (${(st.size / 1048576).toFixed(1)} MB)` };
    const chunks: Buffer[] = []; let total = 0;
    for (;;) {
      const b = Buffer.alloc(Math.min(1 << 20, MAX_FILE + 1 - total) || 1), n = readSync(fd, b, 0, b.length, null);
      if (n <= 0) break;
      chunks.push(b.subarray(0, n)); total += n;
      if (total > MAX_FILE) return { why: `is over 32 MB` };
    }
    const again = real(path);
    if (!again || key(again) !== key(r)) return { why: "changed while APAD was reading it" };
    return { bytes: Buffer.concat(chunks) };
  } catch { return { why: "could not be read" }; }
  finally { if (fd >= 0) try { closeSync(fd); } catch {} }
}
class GitFailed extends Error {}

// ---------------- the repository ----------------
export interface Ctx extends GitCtx {
  apad: string;                      // the APAD folder (its secrets are searched for by value)
  store: string;                     // the personal folder's notes/ (clones: main/, artifacts/)
  on: () => boolean;                 // may copies be sent? (the setting artifact_copies)
  safe?: boolean;                    // safe mode: the answers could not be read
  may: () => Promise<May>;           // the guard (server/safety.ts): to which account may be sent now
  token: () => string;               // the settings' GitHub token (APAD menu → Sign-in & secrets), "" = none
  gh?: string[] | null;              // the GitHub CLI (tests: none or a stand-in); undefined = the real one
  deny: () => string[];              // folders a publish_files path may not lie in
  origin: () => string;              // the portal's address as the user reaches it
  tell?: (session: string, text: string) => void; // said to the session with its next prompt or tool call: its publish hook is long gone
}
interface Entry { folder: string; title: string; kind: "artifact" | "doc"; url: string | null; versions: number | null; updated: string }
type Index = Record<string, Entry>;
/** `detail`: git's own reason when a send failed (for the server log and the tests; never in the session's text). */
export interface Result { ok: boolean; text: string; commit?: string; folder?: string; sent?: boolean; detail?: string }
type Sent = { sent: true; full: string; owner: string; name: string } | { sent: false; why: string; /** the switch is off */ off?: true; owner?: string; name?: string; detail?: string };

const ENV = { GIT_AUTHOR_NAME: "APAD", GIT_AUTHOR_EMAIL: "apad-artifacts@invalid", GIT_COMMITTER_NAME: "APAD", GIT_COMMITTER_EMAIL: "apad-artifacts@invalid" };
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
const offline = () => !!process.env.APAD_NO_FETCH && !testSwitch("APAD_TEST_GITHUB_API");

export class Artifacts {
  readonly dir: string;
  private repo: { owner: string; name: string; token: string } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private c: Ctx) { this.dir = join(c.store, "artifacts"); }

  private g(args: string[], o: { input?: string | Buffer; env?: Record<string, string> } = {}) { return runGit(this.c, this.dir, args, o); }
  private local() {
    if (existsSync(join(this.dir, "HEAD"))) return;
    mkdirSync(this.dir, { recursive: true });
    this.g(["init", "-q", "--bare"]);
    this.g(["symbolic-ref", "HEAD", `refs/heads/${BRANCH}`]);
    for (const [k, v] of [["core.autocrlf", "false"], ["core.longpaths", "true"], ["gc.auto", "0"]]) this.g(["config", k, v]);
  }
  private ready() { return existsSync(join(this.dir, "HEAD")); }
  tip(): string { return this.ready() ? this.g(["rev-parse", "--verify", "--quiet", `refs/heads/${BRANCH}`]).out.trim() : ""; }
  private remoteTip(): string { return this.ready() ? this.g(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${BRANCH}`]).out.trim() : ""; }
  private blob(commit: string, path: string): Uint8Array | null {
    if (!commit || !this.ready()) return null;
    const r = this.g(["cat-file", "blob", `${commit}:${path}`]);
    return r.code === 0 ? r.raw ?? new Uint8Array() : null;
  }
  private has(commit: string, path: string): boolean { return this.ready() && this.g(["cat-file", "-e", `${commit}:${path}`]).code === 0; }
  private index(commit: string): Index {
    const b = this.blob(commit, "index.json"); if (!b) return {};
    try { const j = JSON.parse(Buffer.from(b).toString("utf8")); return j && typeof j.artifacts === "object" ? j.artifacts : {}; } catch { return {}; }
  }
  /** The files of one folder in a commit, relative to it. */
  private files(commit: string, folder: string): string[] {
    if (!commit) return [];
    return this.g(["ls-tree", "-r", "-z", "--name-only", commit, "--", `${folder}/`]).out.split("\0").filter(Boolean).map((p) => p.slice(folder.length + 1));
  }
  /** A blob written here; a failed git step throws GitFailed (the caller refuses the copy). */
  private hashBlob(b: Buffer | Uint8Array): string {
    const r = this.g(["hash-object", "-w", "--stdin"], { input: Buffer.from(b) }), sha = r.out.trim();
    if (r.code !== 0 || !COMMIT_RE.test(sha)) throw new GitFailed("hash-object");
    return sha;
  }
  /** A commit on `parent` with `put` (path → blob id) and `drop` applied (a private index file, no working tree). */
  private commit(parent: string, put: Record<string, string>, drop: string[], message: string): string {
    const idx = join(this.dir, `apad-index-${process.pid}-${randomBytes(4).toString("hex")}`), env = { GIT_INDEX_FILE: idx };
    const ok = (r: { code: number }) => r.code === 0;
    try {
      if (!ok(this.g(parent ? ["read-tree", parent] : ["read-tree", "--empty"], { env }))) return "";
      if (drop.length && !ok(this.g(["update-index", "--force-remove", "-z", "--stdin"], { input: drop.join("\0") + "\0", env }))) return "";
      const lines = Object.entries(put).map(([p, sha]) => `100644 ${sha}\t${p}`);
      if (lines.length && !ok(this.g(["update-index", "--add", "-z", "--index-info"], { input: lines.join("\0") + "\0", env }))) return "";
      const w = this.g(["write-tree"], { env }), tree = w.out.trim();
      if (!ok(w) || !COMMIT_RE.test(tree)) return "";
      const c = this.g(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message], { env: { ...ENV } }), C = c.out.trim();
      return ok(c) && COMMIT_RE.test(C) ? C : "";
    } finally { rmSync(idx, { force: true }); }
  }
  private indexBlob(ix: Index): string { return this.hashBlob(Buffer.from(JSON.stringify({ apad_artifacts: 1, artifacts: ix }, null, 1) + "\n")); }

  /** The files a publish writes, checked (CQ7: refused with the reason, never changed). */
  private gather(p: Pub, tip: string, folder: string): { put: Map<string, Buffer>; drop: string[] } | { why: string } {
    const put = new Map<string, Buffer>(), drop: string[] = [];
    if (p.kind === "version") put.set("index.html", Buffer.from(p.content!, "utf8"));
    else if (p.kind === "doc") put.set("doc.md", p.doc!);
    else if (p.kind === "edit") {
      const old = this.blob(tip, `${folder}/index.html`);
      if (!old) return { why: "APAD has no earlier copy of this artifact to apply the edit to (it was published before copies were kept, or from elsewhere)" };
      let text = Buffer.from(old).toString("utf8");
      for (const [i, e] of p.edits!.entries()) {
        if (typeof e?.old_text !== "string" || typeof e?.new_text !== "string" || !e.old_text) return { why: `edit ${i + 1} is not an old text and a new text` };
        const at = text.indexOf(e.old_text);
        if (at < 0 || text.indexOf(e.old_text, at + 1) >= 0) return { why: `the old text of edit ${i + 1} is ${at < 0 ? "not" : "more than once"} in APAD's copy, so the copy no longer matches the page on claude.ai` };
        text = text.slice(0, at) + e.new_text + text.slice(at + e.old_text.length);
      }
      put.set("index.html", Buffer.from(text, "utf8"));
    } else {
      const deny = this.c.deny().map((d) => real(d) ?? d), seen = new Map<string, string>(), have = this.files(tip, folder);
      for (const f of p.files!) {
        const as = f?.as, path = f?.path;
        const bad = servedNameProblem(as); if (bad) return { why: `the file name ${JSON.stringify(String(as ?? "")).slice(0, 80)} has ${bad}` };
        const low = as.toLowerCase();
        if (seen.has(low)) return { why: `${as} and ${seen.get(low)} differ only by case (Windows keeps one of them)` };
        seen.set(low, as);
        const twin = have.find((x) => x !== as && x.toLowerCase() === low);
        if (twin && !p.replace) return { why: `${as} differs from the copy's ${twin} only by case (Windows keeps one of them)` };
        if (typeof path === "string" && /^[\\/]{2}/.test(path)) return { why: `the file for ${as} is on a network share (a path starting with two slashes), not on this computer` };
        if (typeof path !== "string" || !isAbsolute(path)) return { why: `the file for ${as} is not given by a full path` };
        const got = readOne(path, deny);
        if ("why" in got) return { why: `the file for ${as} ${got.why}` };
        put.set(as, got.bytes);
      }
      for (const r of p.remove ?? []) { const bad = servedNameProblem(r); if (bad) return { why: `a name to remove has ${bad}` }; if (!put.has(r)) drop.push(r); }
      if (p.replace) for (const x of have) if (!put.has(x)) drop.push(x);
      const clash = fileFolderClash([...have.filter((x) => !drop.includes(x)), ...put.keys()]);
      if (clash) return { why: clash };
    }
    let total = 0;
    for (const [n, b] of put) { if (b.length > MAX_FILE) return { why: `${n} is over 32 MB (${(b.length / 1048576).toFixed(1)} MB)` }; total += b.length; }
    if (total > MAX_PUBLISH) return { why: `this publish is over 64 MB (${(total / 1048576).toFixed(1)} MB)` };
    const sc = new Scanner(this.c.apad, localValues(this.c.apad), []); // the guard's secret rules and this folder's secrets by value (as the notes sync)
    for (const [n, b] of put) {
      if (b.subarray(0, 8000).includes(0)) continue; // a picture or a font: not text
      const before = sc.findings.length;
      b.toString("utf8").split(/\r?\n/).forEach((l, i) => sc.line(l, i + 1, n));
      if (sc.findings.length > before) { const f = sc.findings[before]; return { why: `${n} looks like it holds a secret (line ${f.line}, rule ${f.rule})` }; }
    }
    return { put, drop };
  }

  /** Commit a publish here (nothing sent yet). */
  record(p: Pub): Result {
    this.local();
    const tip = this.tip(), ix = this.index(tip), w = what(p);
    let folder = ix[p.id]?.folder;
    if (!folder) {
      const top = p.kind === "doc" ? "docs" : "artifacts", s = titleSlug(p.title), hex = p.id.replace(/-/g, "").toLowerCase();
      const taken = (f: string) => Object.entries(ix).some(([id, e]) => id !== p.id && e.folder === f);
      folder = `${top}/${s}--${hex.slice(0, 8)}`;
      if (taken(folder)) folder = `${top}/${s}--${hex.slice(0, 32)}`;
    }
    if (!FOLDER_RE.test(folder) || ix[p.id] && (ix[p.id].kind === "doc") !== (p.kind === "doc")) return { ok: false, text: `APAD made no copy of this ${w}: the earlier copy of this id is not one APAD can add to.` };
    const g = this.gather(p, tip, folder);
    if ("why" in g) return { ok: false, text: `APAD made no copy of this ${w}: ${g.why}.` };
    const failed = { ok: false, text: `APAD made no copy of this ${w}: its copy could not be recorded on this computer (the local repository refused it).` };
    const put: Record<string, string> = {};
    ix[p.id] = { folder, title: cleanTitle(p.title) || (p.kind === "doc" ? "doc" : "artifact"), kind: w, url: p.url ?? ix[p.id]?.url ?? null, versions: p.versions ?? ix[p.id]?.versions ?? null, updated: new Date().toISOString() };
    try {
      for (const [n, b] of g.put) put[`${folder}/${n}`] = this.hashBlob(b);
      put["index.json"] = this.indexBlob(ix);
    } catch (e) { if (e instanceof GitFailed) { noteFault(fromError(e, "exception")); return failed; } throw e; } // D123 G11: a local git step of APAD's failed
    const v = ix[p.id].versions, msg = `${w}: ${folder.replace(/^.*\/|--[0-9a-f]+$/g, "")}${v ? ` v${v}` : ""}`;
    const C = this.commit(tip, put, g.drop.map((d) => `${folder}/${d}`), msg);
    if (!C || this.g(["update-ref", `refs/heads/${BRANCH}`, C, ...(tip ? [tip] : [])]).code !== 0) return failed;
    this.waits = true; return { ok: true, text: "", commit: C, folder };
  }

  /** Replay one unsent commit on `onto`: its own files win, index.json entries merged. */
  private replay(c: string, onto: string): string {
    const parent = this.g(["rev-parse", "--verify", "--quiet", `${c}^`]).out.trim();
    const d = this.g(["diff-tree", "-r", "-z", "--no-renames", "--no-commit-id", ...(parent ? [parent, c] : ["--root", c])]).out.split("\0").filter(Boolean);
    const put: Record<string, string> = {}, drop: string[] = [];
    for (let i = 0; i + 1 < d.length; i += 2) {
      const m = d[i].match(/^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) ([A-Z])/); if (!m) return "";
      if (d[i + 1] === "index.json") continue;
      if (m[2] === "D") drop.push(d[i + 1]); else put[d[i + 1]] = m[1];
    }
    const mine = this.index(c), was = parent ? this.index(parent) : {}, ix = this.index(onto);
    for (const [id, e] of Object.entries(mine)) if (JSON.stringify(was[id]) !== JSON.stringify(e)) ix[id] = e;
    try { put["index.json"] = this.indexBlob(ix); } catch (e) { if (e instanceof GitFailed) { noteFault(fromError(e, "exception")); return ""; } throw e; }
    return this.commit(onto, put, drop, this.g(["log", "-1", "--format=%B", c]).out.trim());
  }

  /** Send what is recorded here: sign-in → the repository (found or created, private) → fetch → unsent commits
   *  replayed on GitHub's tip → push. Never a force push; pushed commits are never rewritten. */
  async send(): Promise<Sent> {
    const s = await this.sending(); if (s.sent) this.waits = false; this.failed = s.sent || s.off ? null : { text: s.why, offline: /could not be reached|did not answer in time/.test(s.why) }; return s;
  }
  /** Why the last send did not work; null = it did, or none was tried. */
  failed: { text: string; offline: boolean } | null = null;
  /** Is a copy here that GitHub does not have yet? Kept, so that asking costs nothing. */
  get waiting(): boolean { return this.waits ??= this.unsent(); }
  private waits: boolean | null = null;
  private async sending(): Promise<Sent> {
    if (!this.c.on()) return { ...OFF };
    const known = this.repo ? { owner: this.repo.owner, name: this.repo.name } : {};
    if (offline()) return { sent: false, why: "Talking to GitHub is switched off on this computer (a test run), so no copy was sent to GitHub. It is kept on this computer.", ...known };
    const a: Auth | null = signIn(this.c.token(), this.c.gh);
    if (!a) return { sent: false, why: `No copy was sent to GitHub: APAD has no GitHub sign-in. Add a GitHub token in the APAD portal (${PLACE}); copies kept on this computer are sent with the next one.` };
    const m = await this.c.may(); if (m.login === undefined) return held(m.why); const login = m.login;
    /** right before the next step: still on, and the account of the yes is still the one signed in */
    const still = async () => this.c.on() && same((await this.c.may()).login, login);
    if (!this.repo || this.repo.token !== a.token || !same(this.repo.owner, login)) {
      this.repo = null;
      const e = await ensureRepo({ apad: this.c.apad, store: this.c.store, gh: this.c.gh, git: this.c.git, owner: login, still }, { token: a.token, device: "APAD" });
      if (!e.ok && e.kind !== "clone") {
        if (e.kind === "ended") return this.changed();
        if (e.kind === "account") return held(`APAD is signed in to GitHub as ${e.why} now`);
        if (e.kind === "refused") return { sent: false, why: /is public/.test(e.why) ? publicText() : `No copy was sent to GitHub: a repository named ${NOTES_REPO} already exists on your GitHub account and holds other content, so APAD left it untouched. Rename that repository on GitHub (its Settings page) so APAD can make its own private one.` };
        return { sent: false, why: signInText(e.why, e.status) };
      }
      this.repo = { owner: e.repo.owner, name: e.repo.name, token: a.token };
    }
    const { owner, name } = this.repo, full = `${owner}/${name}`, at = { owner, name };
    const pv = await stillPrivate(a, owner, name);
    if (!pv.ok) { this.repo = null; return { sent: false, why: signInText(pv.why, pv.status), ...at }; }
    if (!pv.private) return { sent: false, why: publicText(), ...at };
    const url = remoteUrl(owner, name);
    if (!await still()) return this.changed();
    this.setOrigin(url);
    for (let round = 0; round < 2; round++) {
      const ls = await runGitNet(this.c, this.dir, ["ls-remote", "--heads", "origin", BRANCH], { token: a.token });
      if (ls.code !== 0) return { sent: false, why: netText(ls.err + ls.why), detail: `git ls-remote: ${ls.why}`, ...at };
      if (ls.out.trim()) {
        const fe = await runGitNet(this.c, this.dir, ["fetch", "-q", "origin", `+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}`], { token: a.token });
        if (fe.code !== 0) return { sent: false, why: netText(fe.err + fe.why), detail: `git fetch: ${fe.why}`, ...at };
      }
      const R = ls.out.trim() ? this.remoteTip() : "", L = this.tip();
      const anc = (x: string, y: string) => this.g(["merge-base", "--is-ancestor", x, y]).code === 0;
      let N = L;
      if (R && L && R !== L && !anc(R, L)) {
        if (anc(L, R)) N = R;
        else {
          N = R;
          for (const c of this.g(["rev-list", "--reverse", L, "--not", R]).out.split(/\s+/).filter(Boolean)) {
            N = this.replay(c, N);
            if (!N) return { sent: false, why: "No copy was sent to GitHub: the copies here could not be combined with those on GitHub. They are kept on this computer.", ...at };
          }
        }
      } else if (R && !L) N = R;
      if (N !== L) this.g(["update-ref", `refs/heads/${BRANCH}`, N, ...(L ? [L] : [])]);
      if (!N || N === R) return { sent: true, full, ...at };
      if (!await still()) return this.changed();
      const pu = await runGitNet(this.c, this.dir, ["push", "-q", "origin", `${N}:refs/heads/${BRANCH}`], { token: a.token });
      if (pu.code === 0) { this.g(["update-ref", `refs/remotes/origin/${BRANCH}`, N]); return { sent: true, full, ...at }; }
      if (!/rejected|non-fast-forward|fetch first/i.test(pu.err + pu.why)) return { sent: false, why: netText(pu.err + pu.why), detail: `git push: ${pu.why}`, ...at };
    }
    return { sent: false, why: "No copy was sent to GitHub yet: another computer was sending at the same time. The copy is kept on this computer and sent with the next one.", ...at };
  }
  /** Switched off, or another account's sign-in, while it was at work. */
  private changed(): Sent { return this.c.on() ? held("The sign-in to GitHub has changed") : { ...OFF }; }
  /** Copies recorded here and not yet on GitHub. */
  unsent(): boolean { const L = this.tip(); return !!L && L !== this.remoteTip(); }
  /** Whose the repository is that this computer's copies went to; "" = none was sent, or not known. */
  sentTo(): string { return this.sentBefore() ? this.knownRepo()?.owner ?? "" : ""; }
  /** Did this computer send copies before? Then its branch and the one seen on GitHub are one line; a branch that was only
   *  fetched for a view shares nothing with copies that never left. */
  sentBefore(): boolean {
    const L = this.tip(), R = this.remoteTip(), within = (x: string, y: string) => this.g(["merge-base", "--is-ancestor", x, y]).code === 0;
    return !!L && !!R && (within(R, L) || within(L, R));
  }

  /** Run `f` in this queue: for others that work in the clone of `main` (the private notes, D101). */
  exclusive<T>(f: () => Promise<T>): Promise<T> { return this.serial(f); }
  private serial<T>(run: () => Promise<T>): Promise<T> { const j = this.queue.then(run, run); this.queue = j.catch(() => {}); return j; }
  /** One publish, start to end; `ack` gets the interim text once it is recorded here. Jobs run one at a time. */
  copy(p: Pub, ack?: (text: string) => void, copyFlow?: Flow): Promise<Result> {
    return this.serial(async (): Promise<Result> => {
      copyFlow?.step("record");
      let r = this.record(p);
      if (!r.ok && p.kind === "edit" && this.c.on() && !offline()) { await this.send(); r = this.record(p); } // the version edited may have come from another computer
      if (!r.ok) return r;
      const folder = r.folder!, entry = this.entry(r.commit!, folder);
      // the interim link names the copy's newest version, not this commit: sending may replay it as another commit
      if (!this.c.on()) return { ok: true, sent: false, commit: r.commit, folder, text: `APAD kept a copy of this ${what(p)} on this computer only: ${this.c.safe ? "APAD runs in safe mode, because its settings have errors, and sends nothing to GitHub until they are put right (APAD menu → Settings)" : "sending copies to GitHub is off (APAD menu → Keep my work safe)"}. Rendered copy in the APAD portal: ${this.portalLink(r.commit!, folder)} (opens in APAD on this computer).` };
      ack?.(`APAD is still sending the copy of this ${what(p)} to your private GitHub repository${this.repo ? ` (it will be at ${treeLink(this.repo, folder)})` : ""}. Rendered copy in the APAD portal: ${this.portalLink(LATEST, folder)}`);
      copyFlow?.step("send"); const s = await this.send();
      const commit = this.tip(), portal = this.portalLink(commit, folder);
      if (s.sent) return { ok: true, sent: true, commit, folder, text:
        `APAD kept a copy of this ${what(p)} in your private GitHub repository ${s.full}: ${blobLink(s, commit, folder, entry)} (shows as code; only you and the people you add to the repository can open it). ` +
        `Rendered copy in the APAD portal: ${portal} (opens in APAD on this computer, and in any APAD signed in to the same GitHub account).` };
      return { ok: true, sent: false, commit, folder, detail: s.detail, text: `${s.why}${s.owner && s.name ? ` Once sent it is at ${treeLink({ owner: s.owner, name: s.name }, folder)}.` : ""} Rendered copy in the APAD portal: ${portal} (opens in APAD on this computer).` };
    }).catch((e) => ({ ok: false, text: `APAD made no copy of this ${what(p)}: ${String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)}.` }));
  }
  /** Send what was recorded and could not be sent, or waited for the yes. */
  retry(): Promise<unknown> { return this.serial(async () => { const retryFlow = flow("artifact-retry"); let how: How = "failed"; try { if (this.c.on() && this.unsent()) { retryFlow.step("send"); how = (await this.send()).sent ? "done" : "failed"; } else how = "same"; } finally { retryFlow.end(how); } }).catch(() => {}); }

  /** The file a link opens: index.html, else doc.md, else the first file. */
  entry(commit: string, folder: string): string {
    const fs = this.files(commit, folder);
    return fs.includes("index.html") ? "index.html" : fs.includes("doc.md") ? "doc.md" : fs.sort()[0] ?? "index.html";
  }
  /** `<origin>/#artifact=<commit>:<folder>`; the commit `latest` = the copy's newest version (resolved by latest()). */
  portalLink(commit: string, folder: string) { return `${this.c.origin()}/#artifact=${commit}:${folder}`; }

  /** `origin` names the repository whose branch refs/remotes/origin/artifacts holds: on a change of repository (another
   *  account) the old repository's tip is dropped with it, so a tip is never paired with the wrong repository. */
  private setOrigin(url: string) {
    const u = this.g(["remote", "get-url", "origin"]);
    if (u.code === 0 && u.out.trim() === url) return;
    this.g(u.code === 0 ? ["remote", "set-url", "origin", url] : ["remote", "add", "origin", url]);
    this.g(["update-ref", "-d", `refs/remotes/origin/${BRANCH}`]);
  }
  private sendable: { token: string; at: number; ok: boolean } | null = null;
  /** Can copies be sent (a GitHub sign-in: the settings' token, else the GitHub CLI's)? Asked at most once a minute. */
  canSend(): boolean {
    if (offline()) return false;
    const t = this.c.token();
    if (!this.sendable || this.sendable.token !== t || Date.now() - this.sendable.at > 60_000) this.sendable = { token: t, at: Date.now(), ok: !!signIn(t, this.c.gh) };
    return this.sendable.ok;
  }
  /** The repository the copies go to: the one of this server's last send, else the one this clone last sent to (its
   *  `origin`, kept across restarts), else null (never sent from this computer). */
  private knownRepo(): { owner: string; name: string } | null {
    if (this.repo) return this.repo;
    if (!this.ready()) return null;
    const u = this.g(["remote", "get-url", "origin"]); if (u.code !== 0) return null;
    const m = new RegExp(`(?:^|[\\\\/:])(${LOGIN})[\\\\/]([A-Za-z0-9._-]{1,100}?)(?:\\.git)?[\\\\/]?$`).exec(u.out.trim());
    return m ? { owner: m[1], name: m[2] } : null;
  }
  /** Each copy's folder → its tree in a commit (two git calls, whatever the number of copies). */
  private folderTrees(commit: string): Map<string, string> {
    const m = new Map<string, string>(); if (!commit) return m;
    for (const top of ["artifacts", "docs"]) {
      const r = this.g(["ls-tree", commit, `${top}/`]); if (r.code !== 0) continue;
      for (const l of r.out.split("\n")) { const x = /^\d+ tree ([0-9a-f]+)\t(.+)$/.exec(l); if (x) m.set(x[2], x[1]); }
    }
    return m;
  }
  /** Each copy's folder → the newest commit in `commit`'s history that changed it (one git call, whatever the number
   *  of copies). The folder part of a path is plain ASCII (titleSlug), so a quoted path still yields its folder. */
  private lastChanged(commit: string): Map<string, string> {
    const m = new Map<string, string>(); if (!commit) return m;
    const r = this.g(["-c", "core.quotePath=false", "log", "--format=@%H", "--name-only", "--no-renames", commit, "--", "artifacts", "docs"]);
    if (r.code !== 0) return m;
    let at = "";
    for (const l of r.out.split("\n")) {
      if (l.startsWith("@")) { at = l.slice(1); continue; }
      const f = /^"?((?:artifacts|docs)\/[^/"\\]+)\//.exec(l)?.[1];
      if (f && at && !m.has(f)) m.set(f, at);
    }
    return m;
  }
  /** The list for the portal, newest first (the copies on this computer). Per copy: `sent` = its newest version is on
   *  GitHub (the folder is the same in GitHub's tip as here); `github` = its file in GitHub's version, pinned to the
   *  newest commit of GitHub's branch that changed its folder (checked: that commit's tree holds the folder as GitHub's
   *  tip does, else GitHub's tip), null when GitHub has no version of it (kept on this computer only). */
  list(): { id: string; title: string; kind: string; folder: string; versions: number | null; updated: string; url: string | null; commit: string; entry: string; github: string | null; sent: boolean; /** the copy is still here or on GitHub */ kept: boolean }[] {
    const tip = this.tip(); if (!tip) return [];
    const there = this.remoteTip(), repo = there ? this.knownRepo() : null, here = this.folderTrees(tip), up = there === tip ? here : this.folderTrees(there);
    const changed = repo ? this.lastChanged(there) : new Map<string, string>();
    // the commit a GitHub link names: the one that last changed the folder, when its tree holds GitHub's version of it
    const pin = (folder: string) => { const c = changed.get(folder); return c && this.g(["rev-parse", "--verify", "--quiet", `${c}:${folder}`]).out.trim() === up.get(folder) ? c : there; };
    // index.json may come from another computer: each field is checked again (a bad one is left out, never trusted)
    return Object.entries(this.index(tip)).filter(([id, e]) => ID_RE.test(id) && e && typeof e === "object" && typeof e.folder === "string" && FOLDER_RE.test(e.folder)).map(([id, e]) => {
      const entry = this.entry(tip, e.folder), onGh = !!repo && up.has(e.folder);
      return { id, title: cleanTitle(e.title), kind: e.kind === "doc" ? "doc" : "artifact", folder: e.folder,
        versions: Number.isInteger(e.versions) && (e.versions as number) >= 0 ? e.versions : null, updated: typeof e.updated === "string" && !isNaN(Date.parse(e.updated)) ? e.updated : "",
        url: claudeUrl(e.url), commit: tip, entry, github: onGh ? blobLink(repo!, pin(e.folder), e.folder, this.entry(there, e.folder)) : null, sent: onGh && up.get(e.folder) === here.get(e.folder), kept: here.has(e.folder) || up.has(e.folder) };
    }).sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
  }
  /** Is this folder of this commit here? A commit this computer lacks (another computer's copy): one fetch of the
   *  branch with the sign-in, nothing sent. */
  async ensure(commit: string, folder: string): Promise<boolean> {
    if (!COMMIT_RE.test(commit) || !FOLDER_RE.test(folder)) return false;
    this.local();
    if (this.has(commit, folder)) return true;
    await this.fetchOnce();
    return this.has(commit, folder);
  }
  /** The commit that holds a folder's newest version: this computer's tip, else (one fetch) GitHub's. "" = none. */
  async latest(folder: string): Promise<string> {
    if (!FOLDER_RE.test(folder)) return "";
    this.local();
    const here = this.tip(); if (here && this.has(here, folder)) return here;
    await this.fetchOnce();
    const there = this.remoteTip(); return there && this.has(there, folder) ? there : "";
  }
  /** One fetch of the branch with the sign-in, in the queue, only from a repository that is still private (as send()). */
  private fetchOnce(): Promise<unknown> {
    if (offline()) return Promise.resolve();
    return this.serial(async () => {
      const a = signIn(this.c.token(), this.c.gh); if (!a) return;
      const m = await this.c.may(); if (m.login === undefined) return; // only from the account the user said yes to
      const known = !!this.repo && this.repo.token === a.token && same(this.repo.owner, m.login);
      const me = known ? this.repo! : await whoami(a).then((w) => (w.ok && same(w.login, m.login) ? { owner: w.login, name: NOTES_REPO } : null));
      if (!me) return;
      const pv = await stillPrivate(a, me.owner, me.name);
      if (!pv.ok || !pv.private) return; // public or unknown: nothing is read from it
      this.setOrigin(remoteUrl(me.owner, me.name)); // the remote branch and the repository it came from stay one pair (list() reads both)
      // a repository found only by name for a view is not judged (ensureRepo refuses one with other content): forgotten, so
      // the next send judges it again; list() then reads the repository from `origin`, the one the branch came from
      if (!known) this.repo = null;
      await runGitNet(this.c, this.dir, ["fetch", "-q", "origin", `+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}`], { token: a.token });
    }).catch(() => {});
  }
  /** A file of a copy (path relative to its folder, `/` only), or null. */
  read(commit: string, folder: string, path: string): Uint8Array | null {
    if (!COMMIT_RE.test(commit) || !FOLDER_RE.test(folder) || servedNameProblem(path)) return null;
    return this.blob(commit, `${folder}/${path}`);
  }

  // ---------------- the hand-off folders ----------------
  private busy = new Set<string>();
  /** Dealt with, but Windows would not delete the file (another program had it open): a later look deletes it and does nothing else. */
  private done = new Set<string>();
  /** Delete a hand-off file that is dealt with; false = another program holds it, a later look tries again. */
  private gone(f: string): boolean { try { rmSync(f, { force: true }); this.done.delete(f); return true; } catch { this.done.add(f); return false; } }
  /** The same for a request; `<name>.done` beside it says so to the next server too. */
  private end(req: string) { if (!this.gone(req)) try { writeAtomic(markOf(req), ""); } catch {} }
  /** One look at `<usage dir>/*.artifacts/`: new requests start in the order they were made (their names begin with the
   *  hook's time; one queue across sessions); a request older than REQ_MAX_MS is dropped uncopied (the files it names may
   *  have changed since), and the session is told; one that cannot be opened now (on Windows another program may hold it) stays for a later look, and
   *  the later ones of its session wait behind it, so that the newest page stays the newest; answers nobody took and half-written `.tmp` files of a killed hook or server go after 2 minutes. */
  poll(usageDir: string, now = Date.now()) {
    let dirs: string[] = []; try { dirs = readdirSync(usageDir).filter((n) => n.endsWith(".artifacts")); } catch { return; }
    const reqs: { f: string; at: number }[] = [];
    const age = (f: string) => { try { return now - statSync(f).mtimeMs; } catch { return -1; } };
    for (const d of dirs) {
      const dir = join(usageDir, d);
      let names: string[] = []; try { names = readdirSync(dir); } catch { continue; }
      for (const n of names) {
        const f = join(dir, n);
        if (/\.(ans|ack)\.json$|\.tmp$/.test(n)) {
          if (age(f) <= 120_000) continue;
          // D123 G4: an answer begun (.ack) whose copy is still at work after 2 minutes: the hand-off stalled
          if (n.endsWith(".ack.json") && !this.done.has(f) && this.busy.has(join(dir, n.replace(/\.ack\.json$/, ".req.json")))) noteFault(plainFault("hook", "an artifact copy was still at work 2 minutes after it began"), d.replace(/\.artifacts$/, ""));
          this.gone(f); continue;
        }
        if (n.endsWith(".done") && !names.includes(n.replace(/\.done$/, ".req.json"))) { this.gone(f); continue; }
        if (!n.endsWith(".req.json") || this.busy.has(f)) continue;
        if (this.done.has(f) || names.includes(markOf(n))) { this.gone(f); continue; }
        const t = /^(\d{12,16})-/.exec(n), at = t ? Number(t[1]) : now - age(f);
        if (now - at > REQ_MAX_MS || age(f) > REQ_MAX_MS) { // D123 G4
          const id = d.replace(/\.artifacts$/, "");
          noteFault(plainFault("hook", "an artifact request waited over 15 minutes and was dropped"), id);
          try { this.c.tell?.(id, DROPPED(at)); } catch {}
          this.end(f); continue;
        }
        reqs.push({ f, at });
      }
    }
    const held = new Set<string>();
    for (const { f } of reqs.sort((a, b) => a.at - b.at || (a.f < b.f ? -1 : 1))) {
      if (held.has(dirname(f))) continue;
      let raw = ""; try { raw = readFileSync(f, "utf8"); } catch { held.add(dirname(f)); continue; }
      this.busy.add(f);
      void this.answer(f, raw).finally(() => this.busy.delete(f));
    }
  }
  private async answer(req: string, raw: string) { const copyFlow = flow("artifact-copy"); try { await this.answered(req, raw, copyFlow); } finally { copyFlow.end(); } }
  private async answered(req: string, raw: string, copyFlow: Flow) {
    const base = req.slice(0, -".req.json".length);
    const put = (ext: string, text: string) => { try { writeAtomic(`${base}.${ext}.json`, JSON.stringify({ text })); } catch {} };
    // the hook writes a request whole or not at all, and only for a publish: one that cannot be understood is damaged, and is said
    let h: any = null; try { h = JSON.parse(raw); } catch {}
    const p = readHook(h);
    if (!p) noteFault(plainFault("hook", "an artifact request could not be understood"), basename(dirname(req)).replace(/\.artifacts$/, ""));
    const r: Result = p ? await this.copy(p, (t) => put("ack", t), copyFlow) : { ok: false, text: DAMAGED }; copyFlow.step("answer");
    if (r.detail) console.error(`artifacts: a copy was not sent to GitHub (${r.detail})`); // git's words: the log only, never the session
    put("ans", r.text);
    this.end(req);
  }
}

const markOf = (req: string) => req.replace(/\.req\.json$/, ".done");
const DROPPED = (at: number) => `APAD made no copy of the artifact published at ${new Date(at).toTimeString().slice(0, 5)}: it could not read what the session handed over for 15 minutes. Publish it again, and a copy is made.`;
const DAMAGED = "APAD made no copy of this artifact: what the session handed over arrived damaged. Publish it again, and a copy is made.";
const what = (p: Pub): "artifact" | "doc" => (p.kind === "doc" ? "doc" : "artifact");
const blobLink = (r: { owner: string; name: string }, commit: string, folder: string, entry: string) => `https://github.com/${r.owner}/${r.name}/blob/${commit}/${enc(folder)}/${enc(entry)}`;
const treeLink = (r: { owner: string; name: string }, folder: string) => `https://github.com/${r.owner}/${r.name}/tree/${BRANCH}/${enc(folder)}`;
const OFF = { sent: false as const, off: true as const, why: "No copy was sent to GitHub: that is switched off (APAD menu → Keep my work safe). It is kept on this computer." };
const same = (a = "", b = "") => !!a && a.toLowerCase() === b.toLowerCase();
/** The guard said no: why, for the session. */
const held = (why: string): Sent => ({ sent: false, why: `No copy was sent to GitHub: ${why.replace(/\.$/, "")}. It is kept on this computer.` });
const publicText = () => `Your ${NOTES_REPO} repository on GitHub is public, so APAD sent nothing. Make it private again on GitHub (the repository's Settings page).`;
function signInText(why: string, status?: number): string {
  if (status === 401) return `No copy was sent to GitHub: GitHub did not accept APAD's GitHub sign-in. Check the GitHub token in the APAD portal (${PLACE}), or choose Use the sign-in instead there; copies kept on this computer are sent with the next one.`;
  if (status === 403) return `No copy was sent to GitHub: GitHub refused APAD's GitHub sign-in. The GitHub token in the APAD portal (${PLACE}) needs "Administration: write" once to create the private repository, and "Contents: write" on it; copies kept on this computer are sent with the next one.`;
  return `No copy was sent to GitHub yet: ${/reach|answer in time/i.test(why) ? why.replace(/\.$/, "") : "GitHub did not answer as expected"}. The copy is kept on this computer and sent with the next one.`;
}
/** git's words → one plain sentence (git's own text never goes to the session). */
function netText(s: string): string {
  if (/\b401\b|Authentication failed|could not read (Username|Password)|Invalid username or password/i.test(s)) return signInText("", 401);
  if (/\b403\b|Permission to .* denied|denied to /i.test(s)) return signInText("", 403);
  return "No copy was sent to GitHub yet: GitHub could not be reached. The copy is kept on this computer and sent with the next one.";
}

// ---------------- view keys (the rendered copy in the portal) ----------------
/** `/v/<key>/…`: read-only, one folder of one commit, one hour; the secret lives in memory only (a restart ends every key). */
export class ViewKeys {
  private secret = randomBytes(32);
  constructor(private ttlMs = 3600_000) {}
  private mac(body: string) { return createHmac("sha256", this.secret).update(body).digest(); }
  make(commit: string, folder: string, now = Date.now()): string {
    const body = `${commit}\n${folder}\n${now + this.ttlMs}`;
    return `${Buffer.from(body).toString("base64url")}.${this.mac(body).toString("base64url")}`;
  }
  check(k: string, now = Date.now()): { commit: string; folder: string } | null {
    const m = /^([A-Za-z0-9_-]{1,400})\.([A-Za-z0-9_-]{43})$/.exec(k); if (!m) return null;
    const body = Buffer.from(m[1], "base64url").toString("utf8"), want = this.mac(body), got = Buffer.from(m[2], "base64url");
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const [commit, folder, exp] = body.split("\n");
    if (!COMMIT_RE.test(commit ?? "") || !FOLDER_RE.test(folder ?? "") || !(Number(exp) > now)) return null;
    return { commit, folder };
  }
}
