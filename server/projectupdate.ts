// D124 Rules files kept current: the one place in APAD that talks to the playbook's `bin/update-project` (its host
// contract is that tool's header). APAD checks every listed project (`--check --json`, kept by a change key so a scan
// that finds nothing changed starts no process), makes the safe changes by itself (`--apply --safe`) when automatic
// updating is on, and wraps each apply: a backup folder under the personal backups, in git one path-limited commit of
// exactly the files the tool changed on the current branch, a record of the last update for its Undo. It never
// switches a branch, makes no worktree, starts no helper session. What only the user can settle is left for the one
// dialog (`apply` with `take`). Both systems: argv arrays, never a shell; Python is found by `pythonArgv`.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { pythonArgv, replaceFile, WIN } from "./os";
import { inside, samePath } from "./paths";
import { NO_HOOKS, repoGuard } from "./gitsafe";

export type State = "up-to-date" | "can-update" | "needs-you" | "waiting" | "updating" | "error" | "not-set-up" | "other-playbook";
export interface Item {
  id: string; path: string; kind: string; action: "add" | "replace" | "remove" | "keep" | "choice" | "same"; level: number; reason: string;
  safe: boolean; for_you: boolean; dirty: boolean; line: number | null; new: string | null; yours: string | null; loses: string | null;
  removed: string | null; suggested: string[];
}
export interface Plan { state: "up-to-date" | "can-update" | "needs-you" | "error"; plan_hash?: string; consequence?: string | null; git?: boolean; error?: string; items?: Item[]; noPython?: boolean }
export interface FileChange { path: string; action: "add" | "update"; reason: string; existed: boolean; before: string | null; after: string | null;
  /** how many of the plan's items were written to it, and how many of those are choices the user took (absent: an older record) */
  changes?: number; taken?: number }
export interface LastUpdate {
  at: string; how: "automatic" | "chosen"; backup: string; files: FileChange[]; commit: string | null; note: string | null; planHash: string;
  /** the branch that commit was made on (null: none, or not on a branch; absent: an older record) */
  branch?: string | null;
  undone?: { at: string; restored: string[]; left: string[]; commit: string | null; note: string | null };
}
interface ProjRec { last?: LastUpdate; kept?: Record<string, string>; hold?: string; pendingUndo?: string }
export interface Entry {
  name: string; path: string; state: State;
  /** one plain sentence: why it waits, what went wrong, what needs the user (null: nothing to say) */
  sentence: string | null;
  /** the most important effect of not updating (the tool's words; null when only wording differs or nothing is due) */
  consequence: string | null;
  counts: { change: number; choice: number; kept: number; waiting: number };
  hash: string | null; checkedAt: string; playbook: string | null; last: LastUpdate | null;
  /** the user undid the last update: APAD does not make it again by itself while the plan is the same */
  held: boolean;
}
type Proj = { name: string; path: string };

/** Tool processes started (the cache test counts them). */
export const stats = { spawns: 0 };
const CHANGE = new Set(["add", "replace", "remove"]);
/** A change APAD may make by itself: safe, and something to write (a "same" item is safe too, with nothing to do). */
const isChange = (i: Item) => i.safe && CHANGE.has(i.action);
const GIT_OPS: [string, string][] = [["MERGE_HEAD", "A merge"], ["rebase-merge", "A rebase"], ["rebase-apply", "A rebase"], ["CHERRY_PICK_HEAD", "A cherry-pick"], ["REVERT_HEAD", "A revert"]];
/** a wait needs nothing from the user (D124 (j)): said so, with no instruction */
const AGAIN = "Nothing to do here: APAD tries again by itself.";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const real = (p: string) => { try { return realpathSync(p); } catch { return null; } };
const readB = (p: string) => { try { return readFileSync(p); } catch { return null; } };
const slugOf = (dir: string) => `${basename(dir).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 40) || "project"}-${sha(dir).slice(0, 8)}`;
const stampNow = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const listNames = (a: string[]) => (a.length <= 3 ? a.join(", ") : `${a.slice(0, 3).join(", ")} and ${a.length - 3} more`);
const opWait = (op: string, name: string) => `${op} is in progress in ${name}; APAD updates this project by itself once it is finished or cancelled. Nothing to do here.`;
const UNSEEN = /update of this project's rules files is running|stopped part-way|in the middle of a turn|no name and e-mail/;
const NO_ANSWER = "the playbook's tool gave no answer";
const LOCK_WAIT = `Another update of this project's rules files is running, or one was stopped a moment ago. ${AGAIN}`;

// ---------------- the playbook a project points at ----------------
const DEFAULTS = "Playbook (defaults):";
const isPb = (p: string) => { try { return statSync(join(p, "CORE.md")).isFile() && statSync(join(p, "patterns")).isDirectory(); } catch { return false; } };
/** The value of the first `Playbook (defaults):` line outside fenced code blocks of CLAUDE.md, else AGENTS.md (null: none). */
export function pointerOf(dir: string): { file: string; value: string } | null {
  for (const f of ["CLAUDE.md", "AGENTS.md"]) {
    let text: string; try { text = readFileSync(join(dir, f), "utf8"); } catch { continue; }
    let fence = "";
    for (const raw of text.split("\n")) {
      const l = raw.replace(/\r$/, ""), m = l.match(/^ {0,3}(```|~~~)/);
      if (m) { fence = !fence ? m[1] : m[1] === fence ? "" : fence; continue; }
      if (fence) continue;
      const s = l.startsWith("- ") ? l.slice(2) : l;
      if (s.startsWith(DEFAULTS)) return { file: f, value: s.slice(DEFAULTS.length).split(" — ")[0].trim().replace(/^`+|`+$/g, "").trim() };
    }
  }
  return null;
}
const expand = (p: string, dir: string) => { const h = process.env.HOME || process.env.USERPROFILE || homedir(); const x = p === "~" ? h : /^~[\\/]/.test(p) ? join(h, p.slice(2)) : p; return isAbsolute(x) ? x : resolve(dir, x); };
/** An APAD folder's own playbook (the folder beside it holds the APAD program): software the user installed. */
const apadsPlaybook = (p: string) => existsSync(join(dirname(p), "server", "main.ts")) && existsSync(join(dirname(p), "PROGRAM.files"));
export type PbChoice = { pb: string; kind: "this" | "other-apad" } | { pb: null; kind: "untrusted" | "too-old"; at: string };
/** The playbook whose `bin/update-project` updates `dir`: the one its pointer names when that is this APAD's playbook or
 *  another APAD folder's (outside the project); a stale or missing pointer → this APAD's (the tool corrects the path).
 *  The code of any other playbook is never run: a project's own text names it. */
export function playbookFor(dir: string, apadPb: string): PbChoice {
  const ptr = pointerOf(dir);
  if (!ptr || !ptr.value) return { pb: apadPb, kind: "this" };
  const at = expand(ptr.value, dir);
  if (!isPb(at)) return { pb: apadPb, kind: "this" };
  const ra = real(at) ?? at, rp = real(apadPb) ?? apadPb, rd = real(dir) ?? dir;
  if (samePath(ra, rp)) return { pb: apadPb, kind: "this" };
  if (samePath(ra, rd) || inside(ra, rd) || !apadsPlaybook(ra)) return { pb: null, kind: "untrusted", at: ra };
  if (!existsSync(join(ra, "bin", "update-project"))) return { pb: null, kind: "too-old", at: ra };
  return { pb: ra, kind: "other-apad" };
}

/** Cheap: could this folder have been set up with the playbook at all? (No: no process is started for it.) */
export const maybeSetUp = (dir: string) => ["CLAUDE.md", "AGENTS.md", "agent"].some((f) => existsSync(join(dir, f)));
const RETIRED = ["Session start: read `agent/STATUS.md`, `agent/README.md`, `agent/TOOLS.md`, open `agent/tasks/*.md`.", "Reusable lessons (rules, workflows, tools another project could use) go to the playbook."];
/** Without Python: the evidence the tool's own rule names (a pointer line, a retired stamp line, a stamped state file). */
export function setUpHint(dir: string): boolean {
  if (pointerOf(dir) || existsSync(join(dir, "agent", "STATUS.md"))) return true;
  for (const f of ["CLAUDE.md", "AGENTS.md"]) { try { if (readFileSync(join(dir, f), "utf8").split("\n").some((l) => RETIRED.includes(l.replace(/\r$/, "").replace(/^- /, "")))) return true; } catch {} }
  return false;
}

// ---------------- processes ----------------
async function run(argv: string[], o: { env: Record<string, string>; timeout?: number }) {
  try {
    const p = Bun.spawn(argv, { cwd: tmpdir(), stdin: "ignore", stdout: "pipe", stderr: "pipe", env: o.env, windowsHide: true } as any);
    const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} }, o.timeout ?? 60_000);
    const [out, err] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]);
    clearTimeout(t);
    return { code: p.exitCode ?? -9, out, err }; // no exit code: killed (the timeout, or from outside)
  } catch (e) { return { code: 127, out: "", err: (e as Error).message }; }
}
/** The environment of every git call here and of the tool (its own `git status`): English, no prompt, no optional
 *  locks, and no program the project's git settings name for fsmonitor or hooks. */
function gitEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$|^GIT_(DIR|WORK_TREE|INDEX_FILE)$/i.test(k)) env[k] = v;
  delete env.LANGUAGE;
  return { ...env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: NO_HOOKS, ...extra };
}
async function git(dir: string, args: string[], extra: Record<string, string> = {}) { return run(["git", ...(await repoGuard(dir)), "-C", dir, ...args], { env: gitEnv(extra), timeout: 30_000 }); }
const noPython = () => `Checking a project's rules files needs Python 3, which is not installed on this computer${WIN || process.platform === "linux" ? " (APAD menu → Health → Install Python)" : " (install it with your system's own installer)"}.`;
async function tool(pb: string, args: string[], timeout = 60_000) {
  const py = process.env.APAD_TEST_NO_PYTHON ? null : pythonArgv();
  if (!py) return { code: -1, out: "", err: "", noPython: true };
  stats.spawns++;
  return { ...(await run([...py, join(pb, "bin", "update-project"), ...args], { env: gitEnv({ PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" }), timeout })), noPython: false };
}
/** The tool's verdict line (for a detail), never shown as the only reason. */
const verdictOf = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("update-project:")).pop() ?? "";

// ---------------- git facts the server reads itself ----------------
function gitDir(dir: string): string | null {
  let d = dir;
  for (let i = 0; i < 64; i++) {
    const g = join(d, ".git");
    try {
      if (statSync(g).isDirectory()) return g;
      const m = readFileSync(g, "utf8").match(/^gitdir:\s*(.+?)\s*$/m); if (m) return resolve(d, m[1]);
    } catch {}
    const up = dirname(d); if (up === d) return null; d = up;
  }
  return null;
}
export function gitOperation(dir: string): string | null { const g = gitDir(dir); return g ? GIT_OPS.find(([f]) => existsSync(join(g, f)))?.[1] ?? null : null; }
async function hasIdentity(dir: string) {
  const e = process.env;
  const email = (await git(dir, ["config", "--get", "user.email"])).out.trim() || (e.GIT_AUTHOR_EMAIL && e.GIT_COMMITTER_EMAIL);
  const name = (await git(dir, ["config", "--get", "user.name"])).out.trim() || (e.GIT_AUTHOR_NAME && e.GIT_COMMITTER_NAME);
  return !!email && !!name;
}
const NO_ID = "Git has no name and e-mail on this computer yet, so APAD cannot record the update in the project's history. Set them once in Health (Set name and e-mail…).";

/** One commit on the current branch (HEAD) of exactly `paths` (relative to `dir`, `/`-separated), built from HEAD in a
 *  throwaway index so nothing else staged or changed is swept in (also in other parts of the repository when `dir`
 *  lies inside a bigger one); no hook runs; paths git ignores are left out. Every git call runs from the repository's
 *  top with paths relative to it, and every step's exit code is checked: the real index is updated for those paths
 *  before HEAD moves (a held index.lock is waited for, bounded), HEAD moves only when that worked, and the result
 *  counts only when HEAD, the index and the working tree agree for every path; otherwise both are put back and the
 *  reason is the note. */
async function commitPaths(dir: string, paths: string[], msg: string, scratch: string): Promise<{ commit: string | null; note: string | null }> {
  const NOT = "Not recorded in the project's history: ";
  const top = (await git(dir, ["rev-parse", "--show-toplevel"])).out.trim(), prefix = (await git(dir, ["rev-parse", "--show-prefix"])).out.trim();
  if (!top) return { commit: null, note: `${NOT}git could not find its repository.` };
  const G = (args: string[], extra: Record<string, string> = {}) => git(top, args, extra);
  const take: string[] = [];
  for (const p of paths) { const c = await G(["check-ignore", "-q", "--", prefix + p]); if (c.code === 1) take.push(prefix + p); else if (c.code !== 0) return { commit: null, note: `${NOT}git could not tell whether ${p} is ignored.` }; }
  if (!take.length) return { commit: null, note: null };
  const st = await G(["diff", "--cached", "--name-only", "-z", "--", ...take]);
  if (st.code !== 0) return { commit: null, note: `${NOT}git could not read its staged changes.` };
  const staged = st.out.split("\0").filter(Boolean);
  if (staged.length) return { commit: null, note: `${NOT}${listNames(staged)} ${staged.length === 1 ? "has" : "have"} staged changes.` };
  const head = (await G(["rev-parse", "-q", "--verify", "HEAD^{commit}"])).out.trim();
  // the throwaway index lives in APAD's own state folder; one a stopped run left there is removed after 10 minutes
  mkdirSync(scratch, { recursive: true, mode: 0o700 });
  try { for (const n of readdirSync(scratch)) { const f = join(scratch, n); if (/^rules-.*\.idx(\.lock)?$/.test(n) && Date.now() - statSync(f).mtimeMs > 600_000) rmSync(f, { force: true }); } } catch {}
  const idx = join(scratch, `rules-${process.pid}-${randomBytes(4).toString("hex")}.idx`), env = { GIT_INDEX_FILE: idx };
  type E = { path: string; mode: string; blob: string | null };
  const entryOf = async (rev: string, path: string): Promise<E> => { const m = (await G(["ls-tree", rev, "--", path])).out.match(/^(\d+) blob ([0-9a-f]+)\t/); return { path, mode: m?.[1] ?? "", blob: m?.[2] ?? null }; };
  const upd = (e: E) => (e.blob ? ["update-index", "--add", "--cacheinfo", `${e.mode},${e.blob},${e.path}`] : ["update-index", "--force-remove", "--", e.path]);
  /** the real index, waiting (bounded) while another git process holds its lock */
  const realIndex = async (es: E[]) => { for (const e of es) { let r = await G(upd(e)); for (let i = 0; r.code !== 0 && /index\.lock/.test(r.err) && i < 25; i++) { await Bun.sleep(200); r = await G(upd(e)); } if (r.code !== 0) return false; } return true; };
  try {
    if ((await G(head ? ["read-tree", head] : ["read-tree", "--empty"], env)).code !== 0) return { commit: null, note: `${NOT}git could not read its current commit.` };
    const entries: E[] = [];
    for (const p of take) {
      const abs = join(top, ...p.split("/"));
      if (!existsSync(abs)) { entries.push({ path: p, mode: "", blob: null }); continue; }
      const ls = await G(["ls-files", "-s", "--", p]);
      const mode = ls.out.split(/\s/)[0] || (!WIN && statSync(abs).mode & 0o111 ? "100755" : "100644");
      const h = await G(["hash-object", "-w", "--", p]), blob = h.out.trim();
      if (h.code !== 0 || !/^[0-9a-f]{40,64}$/.test(blob)) return { commit: null, note: `${NOT}git could not read ${p}.` };
      entries.push({ path: p, mode, blob });
    }
    for (const e of entries) if ((await G(upd(e), env)).code !== 0) return { commit: null, note: `${NOT}git could not prepare ${e.path}.` };
    const wt = await G(["write-tree"], env), tree = wt.out.trim();
    if (wt.code !== 0 || !tree) return { commit: null, note: `${NOT}git could not write the commit's files.` };
    const ct = await G(["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", msg]);
    const commit = ct.out.trim();
    if (ct.code !== 0 || !commit) return { commit: null, note: /identity|tell me who you are|user\.(name|email)/i.test(ct.err) ? NO_ID : `${NOT}git refused the commit.` };
    // the real index first: if it cannot follow, HEAD is not moved (a plain commit would otherwise revert the update)
    const before = await Promise.all(entries.map((e) => (head ? entryOf(head, e.path) : Promise.resolve({ path: e.path, mode: "", blob: null } as E))));
    if (!(await realIndex(entries))) { await realIndex(before); return { commit: null, note: `${NOT}its git index is in use by another git program; APAD tries again with the next update.` }; }
    if ((await G(["update-ref", "-m", "apad: rules files update", "HEAD", commit, ...(head ? [head] : [""])])).code !== 0) {
      await realIndex(before); return { commit: null, note: `${NOT}its branch moved while APAD wrote the commit.` };
    }
    // HEAD, index and working tree agree for every path, or the step is put back
    const idxOf = async (p: string) => (await G(["ls-files", "-s", "--", p])).out.match(/^\d+ ([0-9a-f]+) /)?.[1] ?? null;
    let agree = true;
    for (const e of entries) { const h = (await entryOf("HEAD", e.path)).blob; if (h !== e.blob || (await idxOf(e.path)) !== e.blob) { agree = false; break; } }
    if (!agree) {
      await G(head ? ["update-ref", "-m", "apad: rules files update put back", "HEAD", head, commit] : ["update-ref", "-d", "HEAD", commit]); await realIndex(before);
      return { commit: null, note: `${NOT}git's index did not take the update; nothing was recorded.` };
    }
    if (head) { // D108's backup ref: the commit before, kept (the 20 newest)
      await G(["update-ref", `refs/apad/rules-backup/${stampNow()}-${randomBytes(3).toString("hex")}`, head]);
      const refs = (await G(["for-each-ref", "--format=%(refname)", "refs/apad/rules-backup/"])).out.split("\n").filter(Boolean).sort();
      for (const r of refs.slice(0, Math.max(0, refs.length - 20))) await G(["update-ref", "-d", r]);
    }
    return { commit, note: null };
  } finally { rmSync(idx, { force: true }); rmSync(`${idx}.lock`, { force: true }); }
}

// ---------------- the change key (D107's idea): a check runs again only when what it reads changed ----------------
const EXTRA = ["CLAUDE.md", "AGENTS.md", ".claude/settings.local.json", "agent/.update-backup", "agent/.update-backup/update.lock"];
function changeKey(pb: string, dir: string): string {
  const m = (p: string) => { try { const s = statSync(p); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; } };
  const files = (d: string): string[] => { try { return (readdirSync(d, { recursive: true }) as string[]).map((f) => String(f).split(sep).join("/")).sort(); } catch { return []; } };
  const tpl = join(pb, "templates", "project"), rels = [...new Set([...files(tpl), ...EXTRA])];
  const g = gitDir(dir);
  const gk = g ? [m(join(g, "index")), m(join(g, "HEAD")), ...GIT_OPS.map(([f]) => (existsSync(join(g, f)) ? "1" : "0"))].join(",") : "nogit";
  const ptr = pointerOf(dir);
  return [pb, m(join(pb, "bin", "update-project")), m(join(pb, "templates", "history.txt")), ptr ? `${ptr.value}:${isPb(expand(ptr.value, dir))}` : "-", gk,
    ...rels.map((r) => `${r}${m(join(tpl, ...r.split("/")))}${m(join(dir, ...r.split("/")))}`)].join("|");
}

// ---------------- the records (state folder: project-updates.json) ----------------
type Records = { format: 1; projects: Record<string, ProjRec> };
function loadRecs(file: string): Records { try { const j = JSON.parse(readFileSync(file, "utf8")); if (j?.format === 1 && j.projects && typeof j.projects === "object") return j; } catch {} return { format: 1, projects: {} }; }
function saveRecs(file: string, r: Records) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const t = `${file}.${process.pid}-${randomBytes(3).toString("hex")}.tmp`; writeFileSync(t, JSON.stringify(r, null, 1), { mode: 0o600 }); replaceFile(t, file);
}

export interface Opts {
  /** the state folder (the records) */ state: string;
  /** the personal backups folder for project updates (one folder per project and time) */ backups: string;
  /** this APAD's playbook */ pb: () => string;
  /** a session of that project in the middle of a turn: its name (null: none, or not known) */ busy?: (dir: string) => string | null;
  onChange?: (e: Entry) => void;
  /** a waiting project is checked again after this long (default 35 s: past the lock's 30 s; 0 = never) */ retryMs?: number;
}
type Cached = { key: string; plan: Plan; pb: string; at: string };
type ApplyResult = { files: FileChange[] } | { waiting: string } | { error: string } | { changed: true };

export class ProjectUpdates {
  private cache = new Map<string, Cached>();
  private entries = new Map<string, Entry>();
  private queue = new Map<string, Promise<unknown>>();
  constructor(private o: Opts) {}
  private get recFile() { return join(this.o.state, "project-updates.json"); }
  private get scratch() { return join(this.o.state, "project-updates.tmp"); }
  record(dir: string): ProjRec { return loadRecs(this.recFile).projects[dir] ?? {}; }
  private setRec(dir: string, f: (r: ProjRec) => void) { const all = loadRecs(this.recFile); const r = all.projects[dir] ?? {}; f(r); all.projects[dir] = r; saveRecs(this.recFile, all); }
  /** One operation at a time per project; two projects run side by side. */
  private serial<T>(dir: string, f: () => Promise<T>): Promise<T> {
    const next = (this.queue.get(dir) ?? Promise.resolve()).then(f, f);
    this.queue.set(dir, next.catch(() => {}));
    return next;
  }
  /** Every project that is set up (what the page lists). */
  list(): Entry[] { return [...this.entries.values()].filter((e) => e.state !== "not-set-up").sort((a, b) => a.name.localeCompare(b.name)); }
  entry(dir: string): Entry | null { return this.entries.get(dir) ?? null; }
  /** A project no longer listed is forgotten (its record stays for its Undo). */
  forget(keep: Set<string>) { for (const k of [...this.entries.keys()]) if (!keep.has(k)) { this.entries.delete(k); this.cache.delete(k); } }
  private publish(e: Entry): Entry { const old = this.entries.get(e.path); this.entries.set(e.path, e); if (JSON.stringify(old) !== JSON.stringify(e)) this.o.onChange?.(e); return e; }

  /** The plan of `dir` (a new check when `force`, or when what it reads changed). */
  private async plan(dir: string, pb: string, force: boolean): Promise<Plan> {
    const key = changeKey(pb, dir), c = this.cache.get(dir);
    if (!force && c && c.key === key && c.pb === pb) return c.plan;
    const r = await tool(pb, [dir, "--check", "--json"]);
    if (r.noPython) { this.cache.delete(dir); return { state: "error", error: noPython(), noPython: true }; }
    let j: any = null; try { j = JSON.parse(r.out); } catch {}
    if (!j || j.tool !== "update-project" || typeof j.state !== "string") {
      this.cache.delete(dir);
      console.error(`rules update: no answer for ${dir}: ${verdictOf(r.out) || r.err.trim().split("\n").pop() || `exit ${r.code}`}`);
      return { state: "error", error: NO_ANSWER };
    }
    // a precondition can end without anything the key reads changing (the lock goes stale after 30 s): never kept
    if (!(j.items ?? []).some((i: Item) => i.kind === "precondition")) this.cache.set(dir, { key, plan: j, pb, at: new Date().toISOString() });
    else this.cache.delete(dir);
    return j;
  }

  /** Check one project (a lookup when nothing it reads changed), and when automatic updating is on (`auto`) make its
   *  safe changes. `force` = Check now: a new check whatever the key says. */
  refresh(p: Proj, o: { force?: boolean; auto: boolean }): Promise<Entry> {
    return this.serial(p.path, () => this.refreshNow(p, o)).then((e) => { if (e.state === "waiting" && UNSEEN.test(e.sentence ?? "")) this.again(p, o.auto); return e; });
  }
  /** waits the change key cannot see ending (a lock, a turn, git's identity): these are checked again on a timer;
   *  the others (uncommitted files, a merge) change what the key reads when they end */
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** "APAD tries again by itself": one new check of a waiting project after `retryMs`, whoever else checks it meanwhile. */
  private again(p: Proj, auto: boolean) {
    const ms = this.o.retryMs ?? 35_000;
    if (!ms || this.timers.has(p.path)) return;
    const t = setTimeout(() => { this.timers.delete(p.path); if (this.entries.get(p.path)?.state === "waiting") void this.refresh(p, { force: true, auto }).catch(() => {}); }, ms);
    (t as any).unref?.(); this.timers.set(p.path, t);
  }
  private async refreshNow(p: Proj, o: { force?: boolean; auto: boolean }): Promise<Entry> {
    const base: Entry = { name: p.name, path: p.path, state: "not-set-up", sentence: null, consequence: null, hash: null, checkedAt: new Date().toISOString(), playbook: null,
      last: this.record(p.path).last ?? null, held: false, counts: { change: 0, choice: 0, kept: 0, waiting: 0 } };
    if (!existsSync(p.path)) return this.publish({ ...base, state: "error", sentence: `APAD could not check ${p.name}'s rules files: its folder is gone (moved or deleted).` });
    if (!maybeSetUp(p.path)) return this.publish(base);
    const ch = playbookFor(p.path, this.o.pb());
    if (!ch.pb) return this.publish({ ...base, state: "other-playbook", playbook: ch.at, sentence: ch.kind === "too-old"
      ? `This project uses the playbook of another APAD folder (${ch.at}), which is too old to update projects: update that APAD, or switch this project to this APAD's playbook (Playbook page).`
      : `This project uses the playbook at ${ch.at}, whose tools APAD does not run: to have its rules files updated, switch it to this APAD's playbook (Playbook page).` });
    const pending = await this.finishUndo(p.path, ch.pb);
    if (pending) return this.publish({ ...base, state: "waiting", sentence: pending, playbook: ch.pb });
    let plan = await this.plan(p.path, ch.pb, !!o.force);
    let entry = this.judge(p, ch.pb, plan);
    if (o.auto && entry.counts.change && !entry.held && entry.state !== "waiting") {
      const why = await this.cannotWrite(p.path, plan);
      if (why) return this.publish({ ...entry, state: "waiting", sentence: why });
      this.publish({ ...entry, state: "updating", sentence: null });
      const a = await this.applyNow(p.path, ch.pb, plan, { safe: true, how: "automatic" });
      if ("waiting" in a) return this.publish({ ...entry, state: "waiting", sentence: a.waiting });
      if ("error" in a) return this.publish({ ...entry, state: "error", sentence: a.error });
      plan = await this.plan(p.path, ch.pb, true);
      entry = this.judge(p, ch.pb, plan);
    }
    return this.publish(entry);
  }

  /** A run stopped part-way: its backup is undone (the tool judges each file by its bytes). Null when done; else why it
   *  waits (the stopped run's lock stays for up to 30 s). */
  private async finishUndo(dir: string, pb: string): Promise<string | null> {
    const b = this.record(dir).pendingUndo; if (!b) return null;
    const u = await tool(pb, [dir, "--undo", b], 120_000);
    if (!u.noPython && (u.code === 0 || u.code === 1)) { this.setRec(dir, (r) => { delete r.pendingUndo; }); return null; }
    return `An update of this project's rules files stopped part-way; APAD puts its files back by itself in a moment. Nothing to do here.`;
  }

  /** What stops APAD from writing now (one sentence), or null. */
  private async cannotWrite(dir: string, plan: Plan): Promise<string | null> {
    const s = this.o.busy?.(dir);
    if (s) return `A session in ${basename(dir)} (${s}) is in the middle of a turn; APAD updates this project by itself once it has finished. Nothing to do here.`;
    if (plan.git && !(await hasIdentity(dir))) return `${NO_ID} APAD tries again by itself once they are set.`;
    return null;
  }

  /** The tool's plan → what the page shows. */
  private judge(p: Proj, pb: string, plan: Plan): Entry {
    const rec = this.record(p.path);
    const e: Entry = { name: p.name, path: p.path, state: "up-to-date", sentence: null, consequence: plan.consequence ?? null, hash: plan.plan_hash ?? null,
      checkedAt: this.cache.get(p.path)?.at ?? new Date().toISOString(), playbook: pb, last: rec.last ?? null, held: false, counts: { change: 0, choice: 0, kept: 0, waiting: 0 } };
    if (plan.state === "error") {
      if (/not set up with the playbook/.test(plan.error ?? "")) return { ...e, state: "not-set-up" };
      const err = plan.error ?? "";
      // the cause in plain words (D124 (j)): a folder or file gone, files APAD may not read, else what the tool said
      const file = err.match(/(\S+) is not (?:a readable text file|UTF-8 text)/)?.[1];
      const why = file ? (/UTF-8/.test(err) ? `its ${file} is not saved as plain text (UTF-8)` : `APAD cannot read its ${file} (no permission, or not a file)`)
        : /^git status fails/.test(err) ? "git could not read the project's state" : /is missing next to this tool/.test(err) ? "a file of the playbook itself is missing"
        : err === NO_ANSWER ? err : "the check stopped with an error (the details are in APAD's log)";
      if (!file && !plan.noPython) console.error(`rules update: check of ${p.path}: ${err}`);
      return { ...e, state: "error", sentence: plan.noPython ? plan.error! : `APAD could not check ${p.name}'s rules files: ${why}.` };
    }
    const items = plan.items ?? [];
    const pre = items.filter((i) => i.kind === "precondition");
    const waitFiles = [...new Set(items.filter((i) => i.dirty && (CHANGE.has(i.action) || i.action === "choice")).map((i) => i.path))];
    const choices = items.filter((i) => i.action === "choice" && !i.dirty);
    const open = choices.filter((i) => rec.kept?.[i.id] !== sha(i.yours ?? ""));
    const forYou = items.filter((i) => i.action === "keep" && i.for_you && i.kind !== "precondition");
    const n = open.length + forYou.length;
    e.counts = { change: items.filter(isChange).length, choice: n, kept: items.filter((i) => i.action === "keep" && !i.for_you).length + choices.length - open.length, waiting: waitFiles.length };
    e.held = !!rec.hold && rec.hold === plan.plan_hash && e.counts.change > 0;
    if (pre.length) {
      const op = gitOperation(p.path);
      e.state = "waiting";
      e.sentence = op ? opWait(op, p.name) : pre.some((i) => i.id === "precondition#lock") ? LOCK_WAIT
        : `APAD cannot update this project's rules files now: ${pre[0].reason.replace(/: nothing is safe to do until it is gone$/, "")}. ${AGAIN}`;
      return e;
    }
    if (waitFiles.length) {
      e.state = "waiting";
      e.sentence = `${listNames(waitFiles)} in ${p.name} ${waitFiles.length === 1 ? "has" : "have"} changes that are not saved to the project's history yet. APAD updates this project by itself once they are. Nothing to do here.`;
      return e;
    }
    if (n) { e.state = "needs-you"; e.sentence = n === 1 ? "One line or file you changed needs your choice." : `${n} lines or files you changed need your choice.`; }
    else if (e.counts.change) e.state = "can-update";
    if (e.held && e.state === "can-update") e.sentence = "Not redone after your Undo: APAD does not make this update again by itself; Update rules does it now.";
    if (e.state === "up-to-date") e.consequence = null;
    return e;
  }

  /** The plan grouped for the one dialog: will change / kept as you wrote it / needs your choice. */
  async view(p: Proj): Promise<{ entry: Entry; groups: Record<"change" | "kept" | "choice", (Item & { kept: boolean })[]> }> {
    const entry = this.entries.get(p.path) ?? await this.refresh(p, { auto: false });
    const ch = playbookFor(p.path, this.o.pb());
    if (!ch.pb) return { entry, groups: { change: [], kept: [], choice: [] } };
    const plan = await this.serial(p.path, () => this.plan(p.path, ch.pb!, false));
    const rec = this.record(p.path);
    const items = (plan.items ?? []).filter((i) => i.action !== "same" && i.kind !== "precondition").map((i) => ({ id: i.id, path: i.path, kind: i.kind, action: i.action, level: i.level,
      reason: i.reason, safe: i.safe, for_you: i.for_you, dirty: i.dirty, line: i.line, new: i.new, yours: i.yours, loses: i.loses, removed: i.removed, suggested: i.suggested ?? [],
      kept: i.action === "choice" && rec.kept?.[i.id] === sha(i.yours ?? "") }));
    return { entry, groups: {
      change: items.filter((i) => CHANGE.has(i.action)),
      kept: items.filter((i) => (i.action === "keep" && !i.for_you) || (i.action === "choice" && i.kept)),
      choice: items.filter((i) => (i.action === "choice" && !i.kept) || (i.action === "keep" && i.for_you)),
    } };
  }

  /** The user's Update in the dialog: the plan they saw (`hash`) and the choices they took (`take`); each other choice
   *  is kept as they wrote it and not asked again while that line stays the same. */
  apply(p: Proj, hash: string, take: string[]): Promise<{ ok: true; entry: Entry } | { changed: true; entry: Entry } | { error: string; status: number }> {
    return this.serial(p.path, async () => {
      const ch = playbookFor(p.path, this.o.pb());
      if (!ch.pb) return { error: "APAD does not update this project's rules files: it uses another playbook.", status: 409 };
      const plan = await this.plan(p.path, ch.pb, true);
      const j = this.judge(p, ch.pb, plan);
      if (plan.state === "error") return { error: j.sentence ?? "APAD could not check this project.", status: 409 };
      if (plan.plan_hash !== hash) return { changed: true as const, entry: this.publish(j) };
      const items = plan.items ?? [], choices = items.filter((i) => i.action === "choice" && !i.dirty);
      const bad = take.filter((t) => !choices.some((c) => c.id === t));
      if (bad.length) return { error: `Not a choice of this update: ${bad.join(", ")}.`, status: 400 };
      if (j.state === "waiting") return { error: j.sentence!, status: 409 };
      const writes = items.some(isChange) || take.length > 0;
      const why = writes ? await this.cannotWrite(p.path, plan) : null;
      if (why) return { error: why.replace(/ (Nothing to do here: )?APAD tries again by itself( once they are set)?\.$/, "").replace(/ Nothing to do here\.$/, ""), status: 409 };
      if (writes) {
        const a = await this.applyNow(p.path, ch.pb, plan, { safe: false, how: "chosen", hash, take });
        if ("changed" in a) return { changed: true as const, entry: this.publish(this.judge(p, ch.pb, await this.plan(p.path, ch.pb, true))) };
        if ("waiting" in a) return { error: a.waiting.replace(` ${AGAIN}`, " Try again in a minute.").replace(/ Nothing to do here\.$/, " Try again then."), status: 409 };
        if ("error" in a) return { error: a.error, status: 500 };
      }
      this.setRec(p.path, (r) => { const k = { ...(r.kept ?? {}) }; for (const c of choices) { if (take.includes(c.id)) delete k[c.id]; else k[c.id] = sha(c.yours ?? ""); } r.kept = k; delete r.hold; });
      return { ok: true as const, entry: this.publish(this.judge(p, ch.pb, await this.plan(p.path, ch.pb, true))) };
    });
  }

  /** The tool's apply with a new backup folder, then (git) one commit of exactly what it wrote, then the record. */
  private async applyNow(dir: string, pb: string, plan: Plan, o: { safe: boolean; how: "automatic" | "chosen"; hash?: string; take?: string[] }): Promise<ApplyResult> {
    const root = join(this.o.backups, slugOf(dir)), at = new Date().toISOString();
    let bdir = join(root, stampNow());
    for (let n = 2; existsSync(bdir); n++) bdir = join(root, `${stampNow()}-${n}`);
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const r = await tool(pb, [dir, "--apply", ...(o.safe ? ["--safe"] : []), ...(o.hash ? ["--plan-hash", o.hash] : []), ...(o.take ?? []).flatMap((t) => ["--take", t]), "--backup", bdir], 120_000);
    if (r.noPython) return { error: noPython() };
    const line = verdictOf(r.out);
    const drop = () => { rmSync(bdir, { recursive: true, force: true }); rmSync(`${bdir}.after`, { recursive: true, force: true }); };
    if (r.code === 3) { drop(); if (/plan changed/.test(line)) return { changed: true }; const op = gitOperation(dir); return { waiting: op ? opWait(op, basename(dir)) : LOCK_WAIT }; }
    let man: { files: { path: string; existed: boolean; before: string | null; after: string | null; written: boolean }[] } | null = null;
    try { man = JSON.parse(readFileSync(join(bdir, "update.json"), "utf8")); } catch {}
    // judged by bytes, as the tool's own undo does: a run stopped between a write and the manifest's save leaves a
    // file changed but listed as not written, and the backup then holds the only copy of its old bytes
    const nowSha = (rel: string) => { const b = readB(join(dir, ...rel.split("/"))); return b ? sha(b) : null; };
    const written = (man?.files ?? []).filter((f) => f.written || nowSha(f.path) !== f.before);
    const stopped = r.code !== 0 && r.code !== 1; // killed, timed out, or the tool's own fault
    if (stopped && written.length) { // put back from that backup now, or as soon as the stopped run's lock is free
      this.setRec(dir, (rec) => { rec.pendingUndo = bdir; });
      const w = await this.finishUndo(dir, pb);
      return w ? { waiting: w } : { error: `An update of this project's rules files stopped part-way; APAD put the files back as they were.` };
    }
    if (!written.length) { drop(); if (stopped) console.error(`rules update: ${dir}: ${line || r.err.trim().split("\n").pop() || `exit ${r.code}`}`); return stopped ? { error: "APAD could not update this project's rules files; nothing was changed." } : { files: [] }; }
    // the bytes it wrote, kept beside the backup for the "what changed" view (the project may change them later)
    for (const f of written) { const src = join(dir, ...f.path.split("/")); if (existsSync(src)) { const d = join(`${bdir}.after`, ...f.path.split("/")); try { mkdirSync(dirname(d), { recursive: true }); copyFileSync(src, d); } catch {} } }
    const files: FileChange[] = written.map((f) => { // what was done to it: the items written, not those with nothing to do
      const taken = (i: Item) => (o.take ?? []).includes(i.id), its = (plan.items ?? []).filter((i) => i.path === f.path && ((CHANGE.has(i.action) && !i.dirty && (i.safe || !o.safe)) || taken(i)));
      return { path: f.path, action: f.existed ? "update" : "add", existed: f.existed, before: f.before, after: f.after,
        reason: its.map((i) => (taken(i) ? "you chose the new text of a line" : i.reason)).join("; "), changes: its.length, taken: its.filter(taken).length };
    });
    let commit: string | null = null, note: string | null = null, branch: string | null = null;
    if (gitDir(dir) !== null) {
      const c = await commitPaths(dir, written.map((f) => f.path), `chore: update the playbook rules files\n\nUpdated by APAD (${o.how === "automatic" ? "automatic update" : "the user's choice"}) with the playbook's bin/update-project; only these files: ${written.map((f) => f.path).join(", ")}`, this.scratch);
      commit = c.commit; note = c.note; if (commit) branch = (await git(dir, ["symbolic-ref", "--short", "-q", "HEAD"])).out.trim() || null;
    }
    this.setRec(dir, (rec) => { rec.last = { at, how: o.how, backup: bdir, files, commit, note, branch, planHash: plan.plan_hash ?? "" }; delete rec.hold; });
    this.prune(root, bdir);
    return { files };
  }
  /** The five newest backups of a project stay, with their copies of what was written. */
  private prune(root: string, newest: string) {
    let names: string[] = []; try { names = readdirSync(root).filter((n) => /^\d{8}T\d{6}Z(-\d+)?$/.test(n)).sort(); } catch {}
    for (const n of names.slice(0, Math.max(0, names.length - 5))) { const d = join(root, n); if (samePath(d, newest)) continue; rmSync(d, { recursive: true, force: true }); rmSync(`${d}.after`, { recursive: true, force: true }); }
  }

  /** Undo the newest update of `dir`: the tool puts back each file still as the update wrote it (a file changed since
   *  stays and is named); in git one new commit records that (no history is rewritten). APAD then does not make the
   *  same update again by itself. */
  undo(p: Proj): Promise<{ ok: true; restored: string[]; left: string[]; entry: Entry } | { error: string; status: number }> {
    return this.serial(p.path, async () => {
      const last = this.record(p.path).last;
      if (!last || last.undone) return { error: "There is no update of this project's rules files to undo.", status: 409 };
      if (!existsSync(join(last.backup, "update.json"))) return { error: "The backup of that update is gone, so it cannot be undone.", status: 409 };
      const ch = playbookFor(p.path, this.o.pb()), pb = ch.pb ?? this.o.pb(), isGit = gitDir(p.path) !== null;
      if (isGit) {
        const op = gitOperation(p.path); if (op) return { error: `${op} is in progress in this project; finish or cancel it first, then undo.`, status: 409 };
        const staged = (await git(p.path, ["diff", "--cached", "--name-only", "-z", "--relative", "--", ...last.files.map((f) => f.path)])).out.split("\0").filter(Boolean);
        if (staged.length) return { error: `${listNames(staged)} ${staged.length === 1 ? "has" : "have"} staged changes; commit or unstage them first, then undo.`, status: 409 };
        if (!(await hasIdentity(p.path))) return { error: NO_ID, status: 409 };
      }
      const now = (f: FileChange) => { const b = readB(join(p.path, ...f.path.split("/"))); return b ? sha(b) : null; };
      const pre = new Map(last.files.map((f) => [f.path, now(f)]));
      const r = await tool(pb, [p.path, "--undo", last.backup], 120_000);
      if (r.noPython) return { error: noPython(), status: 409 };
      if (r.code === 3) return { error: "Another update of this project's rules files is running, or one was stopped a moment ago. Try again in a minute.", status: 409 };
      if (r.code === 2) { console.error(`rules update: undo in ${p.path}: ${verdictOf(r.out) || r.err.trim().split("\n").pop()}`); return { error: "APAD could not undo that update; nothing was put back.", status: 500 }; }
      const restored = last.files.filter((f) => pre.get(f.path) !== now(f) && now(f) === f.before).map((f) => f.path);
      const left = last.files.filter((f) => now(f) !== f.before).map((f) => f.path);
      let commit: string | null = null, note: string | null = null;
      if (isGit && restored.length) ({ commit, note } = await commitPaths(p.path, restored, `chore: put back the rules files from before an update\n\nAPAD's Undo of the update of ${last.at}; only these files: ${restored.join(", ")}`, this.scratch));
      const plan = ch.pb ? await this.plan(p.path, ch.pb, true) : null;
      this.setRec(p.path, (rec) => { if (rec.last) rec.last.undone = { at: new Date().toISOString(), restored, left, commit, note }; if (plan?.plan_hash) rec.hold = plan.plan_hash; });
      const entry = this.publish(ch.pb && plan ? this.judge(p, ch.pb, plan) : { ...(this.entries.get(p.path) ?? this.judge(p, pb, { state: "up-to-date" })), last: this.record(p.path).last ?? null });
      return { ok: true as const, restored, left, entry };
    });
  }

  /** Before and after of one file of the newest update (text up to 200 KB; null = not text or too large). */
  fileChange(dir: string, path: string): { path: string; reason: string; before: string | null; after: string | null; changedSince: boolean } | null {
    const last = this.record(dir).last, f = last?.files.find((x) => x.path === path);
    if (!last || !f) return null;
    const text = (b: Buffer | null) => (b && b.length <= 200_000 && !b.includes(0) ? b.toString("utf8") : null);
    const cur = readB(join(dir, ...path.split("/")));
    return { path, reason: f.reason, before: f.existed ? text(readB(join(last.backup, ...path.split("/")))) : "", after: text(readB(join(`${last.backup}.after`, ...path.split("/")))),
      changedSince: (cur ? sha(cur) : null) !== f.after };
  }

  /** A folder handed to the integration that is set up already: a new check, then its safe changes now, on its current branch. */
  updateNow(p: Proj): Promise<Entry> { return this.refresh(p, { force: true, auto: true }); }
  /** Is `dir` set up with the playbook (so first adoption is not for it)? The tool's answer; without Python its rule's evidence. */
  async setUp(dir: string): Promise<boolean> {
    if (!maybeSetUp(dir)) return false;
    const ch = playbookFor(dir, this.o.pb());
    if (!ch.pb) return true; // it names a playbook of its own
    const plan = await this.serial(dir, () => this.plan(dir, ch.pb!, false));
    if (plan.noPython) return setUpHint(dir);
    return !(plan.state === "error" && /not set up with the playbook/.test(plan.error ?? ""));
  }
}
