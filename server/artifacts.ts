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
//  view      `/v/<key>/<path>` in the portal (server/main.ts): a key (HMAC under a secret made at each start) names one
//            folder of one commit for one hour; served read-only with a CSP sandbox (opaque origin, no portal access).
//  checks    publish_files paths: regular files outside every APAD folder and the Claude login folder; served names
//            without `..`, absolute parts, backslashes, names Windows cannot hold or case-only twins; the guard's
//            secret rules on text; 32 MiB a file, 64 MiB a publish.
// Same code on Linux and Windows (git with core.autocrlf=false and core.longpaths=true; names split on `/` only).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { runGit, runGitNet, type GitCtx } from "./notegit";
import { ensureRepo, remoteUrl } from "./notes";
import { NOTES_REPO, signIn, stillPrivate, whoami } from "./github";
import { inside, key, nameProblem, real } from "./paths";
import { testSwitch } from "./testswitch";
import { TOOL_MATCHER } from "./usage";
import { localValues, Scanner } from "../tools/leak-check";
import type { Auth } from "./release";

export const BRANCH = "artifacts";
export const MAX_FILE = 32 * 1024 * 1024, MAX_PUBLISH = 64 * 1024 * 1024;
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
  }
  return null;
}

// ---------------- the repository ----------------
export interface Ctx extends GitCtx {
  apad: string;                      // the APAD folder (its secrets are searched for by value)
  store: string;                     // the personal folder's notes/ (clones: main/, artifacts/)
  token: () => string;               // the settings' GitHub token (APAD menu → Sign-in & secrets), "" = none
  gh?: string[] | null;              // the GitHub CLI (tests: none or a stand-in); undefined = the real one
  deny: () => string[];              // folders a publish_files path may not lie in
  origin: () => string;              // the portal's address as the user reaches it
}
interface Entry { folder: string; title: string; kind: "artifact" | "doc"; url: string | null; versions: number | null; updated: string }
type Index = Record<string, Entry>;
export interface Result { ok: boolean; text: string; commit?: string; folder?: string; sent?: boolean }
type Sent = { sent: true; full: string; owner: string; name: string } | { sent: false; why: string; owner?: string; name?: string };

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
  private hashBlob(b: Buffer | Uint8Array): string { return this.g(["hash-object", "-w", "--stdin"], { input: Buffer.from(b) }).out.trim(); }
  /** A commit on `parent` with `put` (path → blob id) and `drop` applied (a private index file, no working tree). */
  private commit(parent: string, put: Record<string, string>, drop: string[], message: string): string {
    const idx = join(this.dir, `apad-index-${process.pid}-${randomBytes(4).toString("hex")}`), env = { GIT_INDEX_FILE: idx };
    try {
      this.g(parent ? ["read-tree", parent] : ["read-tree", "--empty"], { env });
      if (drop.length) this.g(["update-index", "--force-remove", "-z", "--stdin"], { input: drop.join("\0") + "\0", env });
      const lines = Object.entries(put).map(([p, sha]) => `100644 ${sha}\t${p}`);
      if (lines.length) this.g(["update-index", "--add", "-z", "--index-info"], { input: lines.join("\0") + "\0", env });
      const tree = this.g(["write-tree"], { env }).out.trim();
      if (!tree) return "";
      return this.g(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message], { env: { ...ENV } }).out.trim();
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
        if (typeof path !== "string" || !isAbsolute(path)) return { why: `the file for ${as} is not given by a full path` };
        let st; try { st = lstatSync(path); } catch { return { why: `the file for ${as} could not be read` }; }
        if (st.isSymbolicLink()) return { why: `the file for ${as} is a link` };
        if (!st.isFile()) return { why: `the file for ${as} is not a regular file` };
        const r = real(path) ?? path;
        if (deny.some((d) => key(r) === key(d) || inside(r, d))) return { why: `the file for ${as} lies in an APAD folder or the Claude login folder` };
        if (st.size > MAX_FILE) return { why: `${as} is over 32 MB (${(st.size / 1048576).toFixed(1)} MB)` };
        try { put.set(as, readFileSync(path)); } catch { return { why: `the file for ${as} could not be read` }; }
      }
      for (const r of p.remove ?? []) { const bad = servedNameProblem(r); if (bad) return { why: `a name to remove has ${bad}` }; if (!put.has(r)) drop.push(r); }
      if (p.replace) for (const x of have) if (!put.has(x)) drop.push(x);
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
    const put: Record<string, string> = {};
    for (const [n, b] of g.put) put[`${folder}/${n}`] = this.hashBlob(b);
    ix[p.id] = { folder, title: p.title.slice(0, 200), kind: w, url: p.url ?? ix[p.id]?.url ?? null, versions: p.versions ?? ix[p.id]?.versions ?? null, updated: new Date().toISOString() };
    put["index.json"] = this.indexBlob(ix);
    const v = ix[p.id].versions, msg = `${w}: ${folder.replace(/^.*\/|--[0-9a-f]+$/g, "")}${v ? ` v${v}` : ""}`;
    const C = this.commit(tip, put, g.drop.map((d) => `${folder}/${d}`), msg);
    if (!C || this.g(["update-ref", `refs/heads/${BRANCH}`, C, ...(tip ? [tip] : [])]).code !== 0) return { ok: false, text: `APAD made no copy of this ${w}: git could not record it on this computer.` };
    return { ok: true, text: "", commit: C, folder };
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
    put["index.json"] = this.indexBlob(ix);
    return this.commit(onto, put, drop, this.g(["log", "-1", "--format=%B", c]).out.trim());
  }

  /** Send what is recorded here: sign-in → the repository (found or created, private) → fetch → unsent commits
   *  replayed on GitHub's tip → push. Never a force push; pushed commits are never rewritten. */
  async send(): Promise<Sent> {
    const known = this.repo ? { owner: this.repo.owner, name: this.repo.name } : {};
    if (offline()) return { sent: false, why: "Talking to GitHub is switched off on this computer (a test run), so no copy was sent to GitHub. It is kept on this computer.", ...known };
    const a: Auth | null = signIn(this.c.token(), this.c.gh);
    if (!a) return { sent: false, why: `No copy was sent to GitHub: APAD has no GitHub sign-in. Add a GitHub token in the APAD portal (${PLACE}); copies kept on this computer are sent with the next one.` };
    if (!this.repo || this.repo.token !== a.token) {
      this.repo = null;
      const e = await ensureRepo({ apad: this.c.apad, store: this.c.store, gh: this.c.gh, git: this.c.git }, { token: a.token, device: "APAD" });
      if (!e.ok && e.kind !== "clone") {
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
    if (this.g(["remote", "get-url", "origin"]).code === 0) this.g(["remote", "set-url", "origin", url]); else this.g(["remote", "add", "origin", url]);
    for (let round = 0; round < 2; round++) {
      const ls = await runGitNet(this.c, this.dir, ["ls-remote", "--heads", "origin", BRANCH], { token: a.token });
      if (ls.code !== 0) return { sent: false, why: netText(ls.err + ls.why), ...at };
      if (ls.out.trim()) {
        const fe = await runGitNet(this.c, this.dir, ["fetch", "-q", "origin", `+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}`], { token: a.token });
        if (fe.code !== 0) return { sent: false, why: netText(fe.err + fe.why), ...at };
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
      const pu = await runGitNet(this.c, this.dir, ["push", "-q", "origin", `${N}:refs/heads/${BRANCH}`], { token: a.token });
      if (pu.code === 0) { this.g(["update-ref", `refs/remotes/origin/${BRANCH}`, N]); return { sent: true, full, ...at }; }
      if (!/rejected|non-fast-forward|fetch first/i.test(pu.err + pu.why)) return { sent: false, why: netText(pu.err + pu.why), ...at };
    }
    return { sent: false, why: "No copy was sent to GitHub yet: another computer was sending at the same time. The copy is kept on this computer and sent with the next one.", ...at };
  }
  /** Copies recorded here and not yet on GitHub. */
  unsent(): boolean { const L = this.tip(); return !!L && L !== this.remoteTip(); }

  private serial<T>(run: () => Promise<T>): Promise<T> { const j = this.queue.then(run, run); this.queue = j.catch(() => {}); return j; }
  /** One publish, start to end; `ack` gets the interim text once it is recorded here. Jobs run one at a time. */
  copy(p: Pub, ack?: (text: string) => void): Promise<Result> {
    return this.serial(async (): Promise<Result> => {
      let r = this.record(p);
      if (!r.ok && p.kind === "edit" && !offline()) { await this.send(); r = this.record(p); } // the version edited may have come from another computer
      if (!r.ok) return r;
      const folder = r.folder!, entry = this.entry(r.commit!, folder);
      ack?.(`APAD is still sending the copy of this ${what(p)} to your private GitHub repository${this.repo ? ` (it will be at ${treeLink(this.repo, folder)})` : ""}. Rendered copy in the APAD portal: ${this.portalLink(r.commit!, folder)}`);
      const s = await this.send();
      const commit = this.tip(), portal = this.portalLink(commit, folder);
      if (s.sent) return { ok: true, sent: true, commit, folder, text:
        `APAD kept a copy of this ${what(p)} in your private GitHub repository ${s.full}: ${blobLink(s, commit, folder, entry)} (shows as code; only you and the people you add to the repository can open it). ` +
        `Rendered copy in the APAD portal: ${portal} (opens in APAD on this computer, and in any APAD signed in to the same GitHub account).` };
      return { ok: true, sent: false, commit, folder, text: `${s.why}${s.owner && s.name ? ` Once sent it is at ${treeLink({ owner: s.owner, name: s.name }, folder)}.` : ""} Rendered copy in the APAD portal: ${portal} (opens in APAD on this computer).` };
    }).catch((e) => ({ ok: false, text: `APAD made no copy of this ${what(p)}: ${String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)}.` }));
  }
  /** Send what an earlier run recorded and could not send (server start). */
  retry(): Promise<unknown> { return this.serial(async () => { if (this.unsent()) await this.send(); }).catch(() => {}); }

  /** The file a link opens: index.html, else doc.md, else the first file. */
  entry(commit: string, folder: string): string {
    const fs = this.files(commit, folder);
    return fs.includes("index.html") ? "index.html" : fs.includes("doc.md") ? "doc.md" : fs.sort()[0] ?? "index.html";
  }
  portalLink(commit: string, folder: string) { return `${this.c.origin()}/#artifact=${commit}:${folder}`; }

  /** The list for the portal, newest first (the copies on this computer). */
  list(): { id: string; title: string; kind: string; folder: string; versions: number | null; updated: string; url: string | null; commit: string; entry: string; github: string | null }[] {
    const tip = this.tip(); if (!tip) return [];
    const sent = tip === this.remoteTip(), repo = this.repo;
    return Object.entries(this.index(tip)).filter(([, e]) => e && FOLDER_RE.test(String(e.folder))).map(([id, e]) => {
      const entry = this.entry(tip, e.folder);
      return { id, title: String(e.title), kind: e.kind, folder: e.folder, versions: e.versions ?? null, updated: String(e.updated), url: e.url ?? null, commit: tip, entry,
        github: repo ? (sent ? blobLink(repo, tip, e.folder, entry) : treeLink(repo, e.folder)) : null };
    }).sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
  }
  /** Is this folder of this commit here? A commit this computer lacks (another computer's copy): one fetch of the
   *  branch with the sign-in, nothing sent. */
  async ensure(commit: string, folder: string): Promise<boolean> {
    if (!COMMIT_RE.test(commit) || !FOLDER_RE.test(folder)) return false;
    this.local();
    if (this.has(commit, folder)) return true;
    if (offline()) return false;
    const a = signIn(this.c.token(), this.c.gh); if (!a) return false;
    const me = this.repo ?? await whoami(a).then((w) => (w.ok ? { owner: w.login, name: NOTES_REPO } : null));
    if (!me) return false;
    await runGitNet(this.c, this.dir, ["fetch", "-q", remoteUrl(me.owner, me.name), `+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}`], { token: a.token });
    return this.has(commit, folder);
  }
  /** A file of a copy (path relative to its folder, `/` only), or null. */
  read(commit: string, folder: string, path: string): Uint8Array | null {
    if (!COMMIT_RE.test(commit) || !FOLDER_RE.test(folder) || servedNameProblem(path)) return null;
    return this.blob(commit, `${folder}/${path}`);
  }

  // ---------------- the hand-off folders ----------------
  private busy = new Set<string>();
  /** One look at `<usage dir>/*.artifacts/`: new requests start (one queue), answers nobody took go after 2 minutes. */
  poll(usageDir: string) {
    let dirs: string[] = []; try { dirs = readdirSync(usageDir).filter((n) => n.endsWith(".artifacts")); } catch { return; }
    const now = Date.now();
    for (const d of dirs) {
      const dir = join(usageDir, d);
      let names: string[] = []; try { names = readdirSync(dir); } catch { continue; }
      for (const n of names) {
        const f = join(dir, n);
        if (/\.(ans|ack)\.json$/.test(n)) { try { if (now - statSync(f).mtimeMs > 120_000) rmSync(f, { force: true }); } catch {} continue; }
        if (!n.endsWith(".req.json") || this.busy.has(f)) continue;
        this.busy.add(f);
        void this.answer(f).finally(() => this.busy.delete(f));
      }
    }
  }
  private async answer(req: string) {
    const base = req.slice(0, -".req.json".length);
    const put = (ext: string, text: string) => { const t = `${base}.${ext}.json.tmp`; try { writeFileSync(t, JSON.stringify({ text }), { mode: 0o600 }); renameSync(t, `${base}.${ext}.json`); } catch { rmSync(t, { force: true }); } };
    let h: any = null; try { h = JSON.parse(readFileSync(req, "utf8")); } catch {}
    const p = readHook(h);
    const r: Result = p ? await this.copy(p, (t) => put("ack", t)) : { ok: false, text: "" };
    put("ans", r.text);
    rmSync(req, { force: true });
  }
}

const what = (p: Pub): "artifact" | "doc" => (p.kind === "doc" ? "doc" : "artifact");
const blobLink = (r: { owner: string; name: string }, commit: string, folder: string, entry: string) => `https://github.com/${r.owner}/${r.name}/blob/${commit}/${enc(folder)}/${enc(entry)}`;
const treeLink = (r: { owner: string; name: string }, folder: string) => `https://github.com/${r.owner}/${r.name}/tree/${BRANCH}/${enc(folder)}`;
const publicText = () => `Your ${NOTES_REPO} repository on GitHub is public, so APAD sent nothing. Make it private again on GitHub (the repository's Settings page).`;
function signInText(why: string, status?: number): string {
  if (status === 401) return `No copy was sent to GitHub: GitHub did not accept APAD's GitHub sign-in. Check the GitHub token in the APAD portal (${PLACE}); copies kept on this computer are sent with the next one.`;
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
