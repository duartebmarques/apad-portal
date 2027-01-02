// D124 Rules files kept current: the one place in APAD that talks to the playbook's `bin/update-project` (its host
// contract is that tool's header). APAD checks every listed project (`--check --json`, kept by a change key so a scan
// that finds nothing changed starts no process), makes the safe changes by itself (`--apply --safe`) when automatic
// updating is on, and wraps each apply: a backup folder under the personal backups, in git one path-limited commit of
// exactly the files the tool changed on the current branch, a record of the last update for its Undo. It never
// switches a branch, makes no worktree, starts no helper session. What only the user can settle is left for the one
// dialog (`apply` with `take`). Both systems: argv arrays, never a shell; Python is found by `pythonArgv`.
// Each update and each Undo is written down (`pending`) before its first change and struck out after its commit: what a
// killed server or tool left is recognised by bytes from the backup's update.json and finished or put back (`settle`),
// the same steps an uninterrupted run takes.
// One rule for every step: what a step read before it waited (an await, another process) is read again, or claimed under
// the records' lock, at the point where it acts. `may` (the switch, the project still listed), `claim`/`own` (the
// pending record), commitPaths' `still` (the bytes it commits) and its look at the index and HEAD are those points.
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { gitEnv as baseEnv } from "./integrate";
import { bornMark, ENDED, pythonArgv, writeAtomic, run as runProgram, stillRuns, WIN } from "./os";
import { inside, samePath } from "./paths";
import { guardSeen, HOOK_FILE, rulesOf } from "./guardstate";
import { hooksOff, hooksOffWhy } from "./hooksoff";
import { guardEnv, inFolder, literalPaths, NO_HOOKS, ofAnother, parseZ, REFUSE, refusal, repoGuardBasis, sameBasis } from "./gitsafe";
import { GIT_FIX, RULES_FIX, type RulesWrong } from "./say";
import { halfDone, halfWay, opProblem, type Problem } from "./problem";
import { limit, testSwitch } from "./testswitch";
import { flow, type Flow, type How } from "./recorder";

export type State = "up-to-date" | "can-update" | "needs-you" | "waiting" | "updating" | "error" | "not-set-up" | "other-playbook";
export interface Item {
  id: string; path: string; kind: string; action: "add" | "replace" | "remove" | "keep" | "choice" | "same"; level: number; reason: string;
  safe: boolean; for_you: boolean; dirty: boolean; line: number | null; new: string | null; yours: string | null; loses: string | null;
  removed: string | null; suggested: string[];
  /** sha256 of the file the plan read */ have?: string | null;
  /** a choice on a line whose playbook folder is gone: that folder, as the line names it (keeping the line keeps it) */
  stalePath?: string | null;
}
export interface Plan { state: "up-to-date" | "can-update" | "needs-you" | "error"; plan_hash?: string; consequence?: string | null; git?: boolean; instruction_file?: string; error?: string; items?: Item[]; noPython?: boolean }
export interface FileChange { path: string; action: "add" | "update"; reason: string; existed: boolean; before: string | null; after: string | null;
  /** how many of the plan's items were written to it, and how many of those are choices the user took (absent: an older record) */
  changes?: number; taken?: number }
export interface LastUpdate {
  at: string; how: "automatic" | "chosen"; backup: string; files: FileChange[]; commit: string | null; note: string | null; planHash: string;
  /** the branch that commit was made on (null: none, or not on a branch; absent: an older record) */
  branch?: string | null;
  /** it wrote this computer's path of the playbook into files a repository with a server copy commits: said so */
  pathNote?: string | null;
  undone?: { at: string; restored: string[]; left: string[]; commit: string | null; note: string | null };
  /** files an Undo put back that could not put back all of them: Undo stays offered for the rest */
  back?: string[];
}
/** An update or an Undo under way, written before its first change and removed once it is committed and recorded. */
interface Pending {
  kind: "update" | "undo"; backup: string; at: string; pid: number; /** the mark of that process (os.ts bornMark) */ born?: string; how: "automatic" | "chosen"; take: string[]; planHash: string;
  /** the instruction file, its bytes' sha256 in the plan, and what keepOwnLines made of the tool's text (sha256) */
  instr: string | null; have: string | null; fixed?: string;
  /** the plan's items that write something or name a line */ items: Item[];
  /** Undo: the files that were still as the update wrote them when it began */ pre?: string[];
  /** when another process (`pid`) took over ending it */ since?: string;
}
/** What an Undo took back: the playbook's template history then, and the changes (D124 (g)). */
interface Hold { version: string; keys: string[] }
interface ProjRec { last?: LastUpdate; kept?: Record<string, string>; hold?: Hold; pending?: Pending;
  /** how often an update of this plan stopped part-way */ stops?: { hash: string; n: number } }
/** Why a project waits or failed, for the page (never parsed from the sentence). Waiting: unsaved (a file it would write
 *  has changes of the user's: `unsaved`), git (a merge, rebase, cherry-pick or revert), turn, lock, identity, stopped (a
 *  run cut off part-way), history (APAD's own commit has to wait). Error: python, gone, unreadable (the instruction
 *  file), git-read, playbook, link, tool (the check gave no answer); update (an update failed). */
export type Cause = "unsaved" | "git" | "turn" | "lock" | "identity" | "stopped" | "history" | "python" | "gone" | "unreadable" | "git-read" | "playbook" | "link" | "tool" | "update";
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
  cause: Cause | null;
  /** cause unsaved: the files whose changes the user can save with Save my change (`save`), paths in the project */
  unsaved: string[];
  /** a problem a press solves: its kind (server/fixes.ts) */
  fix?: string;
  /** and what the page says of it */ problem?: Problem;
  /** cause unreadable: what is wrong with which file */
  wrong?: RulesWrong;
}
type Proj = { name: string; path: string };
/** D146 (i): has a project the checks of risky steps (the playbook's guard)? on · old = they run from a copy of the rules that APAD leaves alone · not-set-up ·
 *  off · python = nothing here can run them. `why`: one plain sentence, null where it is on. `press`: what helps, null = no press does. */
export interface Guard { state: "on" | "old" | "unknown" | "not-set-up" | "off" | "python"; why: string | null; press: "set-up" | "switch-on" | "python" | null }

/** Tool processes started (the cache test counts them). */
export const stats = { spawns: 0 };
const CHANGE = new Set(["add", "replace", "remove"]);
/** A change APAD may make by itself: safe, and something to write (a "same" item is safe too, with nothing to do). */
const isChange = (i: Item) => i.safe && CHANGE.has(i.action);
const GIT_OPS: [string, string][] = [["MERGE_HEAD", "A merge"], ["rebase-merge", "A rebase"], ["rebase-apply", "A rebase"], ["CHERRY_PICK_HEAD", "A cherry-pick"], ["REVERT_HEAD", "A revert"]];
/** a session is in the middle of a turn, said to someone who pressed a button (an update, an Undo) */
const turnHand = (name: string) => `A session in ${name} is in the middle of a turn. Try again when it has finished.`;
/** a wait that ends without the user: said so */
const AGAIN = "Nothing to do here: APAD tries again by itself.";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const real = (p: string) => { try { return realpathSync(p); } catch { return null; } };
const readB = (p: string) => { try { return readFileSync(p); } catch { return null; } };
const slugOf = (dir: string) => `${basename(dir).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 40) || "project"}-${sha(dir).slice(0, 8)}`;
const stampNow = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const listNames = (a: string[]) => (a.length <= 3 ? a.join(", ") : `${a.slice(0, 3).join(", ")} and ${a.length - 3} more`);
/** Whether the update follows by itself once a wait ends: not with automatic updating off, not after the user's Undo. */
type By = "auto" | "off" | "held";
const follow = (by: By, when: string) => (by === "auto" ? `APAD updates this project by itself once ${when}.` : by === "held" ? `You undid this update, so APAD leaves it to you: press Update rules once ${when}.` : `Automatic updating is off: press Update rules once ${when}.`);
const opWait = (op: string, name: string, by: By) => `${halfDone(op)} in ${name}. ${follow(by, "that is finished or taken back")}`;
/** waits the change key cannot see ending: checked again on a timer */
const UNSEEN = new Set<Cause | null>(["lock", "turn", "identity", "stopped", "history"]);
const NO_ANSWER = "the tool that updates the rules gave no answer";
const UNREAD = "APAD starts no git there: ";
const LOCK_WAIT = `Another update of this project's rules files is running, or one was stopped a moment ago. ${AGAIN}`;
const LOCK_HAND = "Another update of this project's rules files is running, or one was stopped a moment ago. Try again in a minute.";
const STOPPED = (name: string) => `An update of ${name}'s rules files was stopped part-way.`;
const SAFE_TEXT = "Nothing you wrote is affected.";
/** Why a write failed, from the tool's or the system's message: the cause and what to do (D124 (d)). */
function failWhy(raw: string, file = "its files"): string {
  if (/copy in the backup is missing or changed/.test(raw)) return `its copy in the restore point is missing or was changed, so APAD leaves ${file} as it is.`;
  if (/ENOSPC|EDQUOT|no space left|disk full|not enough space|quota exceeded/i.test(raw)) return "the disk is full. Free some space, then press Check again.";
  if (/EACCES|EPERM|EROFS|permission denied|access is denied|not permitted|read-only file system/i.test(raw)) return `APAD is not allowed to write ${file}. Give your user the right to change the project's folder, then press Check again.`;
  if (/EBUSY|being used by another process|sharing violation/i.test(raw)) return `another program has ${file} open. Close it there, then press Check again.`;
  if (/bytes changed since|became a link/.test(raw)) return `${file} changed while APAD was writing. Press Check again.`;
  if (/timed out/.test(raw)) return "it took longer than two minutes, which a slow or unplugged disk can cause. Press Check again.";
  return "the tool that updates the rules stopped with an error (the details are in APAD's log). Press Check again; updating APAD brings a newer tool.";
}

const UNUSABLE = (file: string) => `APAD cannot read the settings file ${file} of this project, so it does not change it. Put it right, then press Switch on.`;
/** What a plan would do to switch the checks of risky steps on. */
const hookItem = (plan: Plan) => plan.items?.find((i) => i.kind === "hook" && isChange(i));
/** The hook settings or their folder are a link: never written through (the tool's own rule). */
function linkedHook(dir: string): string | null {
  for (const f of [".claude", HOOK_FILE]) try { if (lstatSync(join(dir, ...f.split("/"))).isSymbolicLink()) return `${f} in this project is a link, and APAD does not write through a link. Put a file of its own there, then press Switch on.`; } catch {}
  return null;
}
const NO_RIGHT = /EACCES|EPERM|permission denied|access is denied|not permitted/i;
/** Those of `files` that the user's rights keep APAD from writing, tried as the tool writes them: a new file beside each (it is gone again at once), on
 *  Windows the file itself too, as nothing is put in the place of one that is read-only. A full disk or a drive that cannot be written is not among them. */
export function notWritable(dir: string, files: string[]): string[] {
  const no = (f: () => void) => { try { f(); return false; } catch (e) { return /^(EACCES|EPERM)$/.test((e as any)?.code ?? ""); } }, seen = new Map<string, boolean>();
  return [...new Set(files)].filter((rel) => {
    const file = join(dir, ...rel.split("/")); let at = dirname(file);
    while (at !== dir && at !== dirname(at)) { try { lstatSync(at); break; } catch (e) { if ((e as any)?.code !== "ENOENT") break; at = dirname(at); } } // the first folder that is there
    if (!seen.has(at)) seen.set(at, no(() => { const probe = join(at, `.apad-${randomBytes(6).toString("hex")}.tmp`); closeSync(openSync(probe, "wx")); rmSync(probe, { force: true }); }));
    return seen.get(at)! || (WIN && no(() => { try { closeSync(openSync(file, "r+")); } catch (e) { if ((e as any)?.code !== "ENOENT") throw e; } }));
  });
}

/** The same words where Undo, not Check again, tries again. */
const undoWhy = (raw: string, file?: string) => failWhy(raw, file).replace(/Press Check again/g, "Press Undo").replace(/press Check again/g, "press Undo again");
/** The files the tool names as failed, with its reason. */
const toolErrors = (out: string) => [...out.matchAll(/^error\s+(.+?): (.*)$/gm)].map((m) => ({ path: m[1], why: m[2].trim() }));

// ---------------- the playbook a project points at ----------------
const DEFAULTS = "Playbook (defaults):";
const isPb = (p: string) => { try { return statSync(join(p, "CORE.md")).isFile() && statSync(join(p, "patterns")).isDirectory(); } catch { return false; } };
const pathIn = (line: string) => line.slice(DEFAULTS.length).split(" — ")[0].trim().replace(/^`+|`+$/g, "").trim();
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
      if (s.startsWith(DEFAULTS)) return { file: f, value: pathIn(s) };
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
const run = (argv: string[], o: { env: Record<string, string>; timeout?: number; input?: string }) => runProgram(argv, { cwd: tmpdir(), ...o, timeout: o.timeout ?? limit(60_000) });
/** The environment of every git call here and of the tool (its own `git status`): English, no prompt, no optional
 *  locks, and no program the project's git settings name for fsmonitor or hooks. */
function gitEnv(extra: Record<string, string> = {}): Record<string, string> {
  return { ...baseEnv(), GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: NO_HOOKS, ...extra };
}
/** The overrides for what a folder's own git settings name (R10-11). Reading them starts git programs of its own, so one
 *  answer serves the calls of one operation, each time only while every settings file it was read from still holds the
 *  same bytes (a new or changed one is read again at once); a refusal is never kept. `all`: for a program that may start
 *  git in a repository inside the folder (a submodule), whose settings are then read too, each time. */
const guards = new Map<string, Promise<{ args: string[]; all: () => Promise<string[]>; same: () => boolean }>>();
async function guardOf(dir: string, all = false): Promise<string[]> {
  const had = guards.get(dir);
  if (had) { const g = await had; if (!g.args.includes(REFUSE) && g.same()) return all ? g.all() : g.args; }
  if (guards.get(dir) !== had) return guardOf(dir, all); // another call asks already
  const ask = repoGuardBasis(dir).then(({ args, all, basis }) => ({ args, all, same: () => sameBasis(basis) })); guards.set(dir, ask);
  return all ? (await ask).all() : (await ask).args;
}
/** Only commands that stay out of the repositories inside the folder (gitsafe.inFolder refuses any other). */
async function git(dir: string, args: string[], extra: Record<string, string> = {}, input?: string) { return run(inFolder("git", await guardOf(dir), dir, args), { env: gitEnv({ ...literalPaths(args), ...extra }), timeout: limit(30_000), input }); }
/** Paths for git's standard input (`-z --stdin`), and its answer of that form. */
const zIn = (paths: string[]) => paths.map((p) => `${p}\0`).join(""), zOut = (out: string) => out.split("\0").filter(Boolean);
const noPython = () => `Checking a project's rules files needs Python 3, which is not installed on this computer${WIN || process.platform === "linux" ? " (APAD menu → Check APAD → Install Python)" : " (install it with your system's own installer)"}.`;
/** The playbook's tool on `dir`. It runs git there itself (`git status`), so it gets the overrides for every program the
 *  folder's own settings name too (R10-11); where those cannot all be read it is not started. */
async function tool(pb: string, dir: string, args: string[], timeout = limit(60_000), program = "update-project") {
  const py = process.env.APAD_TEST_NO_PYTHON ? null : pythonArgv();
  if (!py) return { code: -1, out: "", err: "", noPython: true };
  const over = await guardOf(dir, true), guard = guardEnv(over), no = guard ? "" : await ofAnother(dir) ? "git status fails: dubious ownership" : `${UNREAD}${refusal(over)}`;
  if (!guard) return { code: 2, out: JSON.stringify({ tool: "update-project", state: "error", error: no }), err: no, noPython: false };
  stats.spawns++;
  return { ...(await run([...py, join(pb, "bin", program), ...(program === "update-project" ? [dir, ...args] : [...args, dir])], { env: gitEnv({ ...guard, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" }), timeout })), noPython: false };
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
  const e = process.env, set = new Map(parseZ((await git(dir, ["config", "-z", "--get-regexp", "^user\\.(name|email)$"])).out).map((s) => [s.key.toLowerCase(), s.value.trim()])); // the last one counts, as for git
  return !!(set.get("user.email") || (e.GIT_AUTHOR_EMAIL && e.GIT_COMMITTER_EMAIL)) && !!(set.get("user.name") || (e.GIT_AUTHOR_NAME && e.GIT_COMMITTER_NAME));
}
const NO_ID = "Git has no name and e-mail on this computer yet, so APAD cannot record the update in the project's history. Set them once in Check APAD (Set name and e-mail…).";

/** One commit on the current branch (HEAD) of exactly `paths` (relative to `dir`, `/`-separated), built from HEAD in a
 *  throwaway index (git itself reads each file: its mode, its line-end settings) so nothing else staged or changed is swept in (also in other parts of the repository when `dir`
 *  lies inside a bigger one); no hook runs; paths git ignores are left out. Every git call runs from the repository's
 *  top with paths relative to it, and every step's exit code is checked: the real index is updated for those paths
 *  before HEAD moves (a held index.lock is waited for, bounded), HEAD moves only when that worked, and the result
 *  counts only when the index took every path; otherwise both are put back and the reason is the note. Other git
 *  programs run beside it: a path's index entry is written only while it is the one judged, and put back only while it
 *  is APAD's and HEAD does not hold it by now (a plain commit of the user's in between took it in: the old entry would
 *  be a staged revert). `still`: the file holds the bytes to commit (else the user changed it: nothing is committed).
 *  A staged version of a path other than the one being committed refuses it, except with `over` (the user's own Save
 *  my change: the file as it is on disk, as `git commit <file>` takes it). `same`: HEAD holds these files already. */
async function commitPaths(dir: string, paths: string[], msg: string, scratch: string, over = false, still: (path: string) => boolean = () => true): Promise<{ commit: string | null; note: string | null; same?: boolean }> {
  const NOT = over ? "Your change was not saved: " : "Not recorded in the project's history: ";
  const at = (await git(dir, ["rev-parse", "--show-toplevel", "--show-prefix"])).out.split(/\r?\n/), top = at[0];
  if (!top || at.length !== 3) return { commit: null, note: `${NOT}git could not find its repository.` }; // two lines: a folder name with a line break in it is not taken apart
  const prefix = at[1], from = samePath(top, dir) ? dir : top; // the same folder: its overrides are read already
  const G = (args: string[], extra: Record<string, string> = {}, input?: string) => git(from, args, extra, input);
  const rel = new Map(paths.map((p) => [prefix + p, p])), ign = await G(["check-ignore", "-z", "--stdin"], {}, zIn([...rel.keys()]));
  if (ign.code !== 0 && ign.code !== 1) return { commit: null, note: `${NOT}git could not tell whether ${listNames(paths)} ${paths.length === 1 ? "is" : "are"} ignored.` };
  const ignored = new Set(zOut(ign.out)), take = [...rel.keys()].filter((p) => !ignored.has(p));
  if (!take.length) return { commit: null, note: null };
  const head = (await G(["rev-parse", "-q", "--verify", "HEAD^{commit}"])).out.trim();
  // the throwaway index lives in APAD's own state folder; one a stopped run left there is removed after 10 minutes
  mkdirSync(scratch, { recursive: true, mode: 0o700 });
  try { for (const n of readdirSync(scratch)) { const f = join(scratch, n); if (/^rules-.*\.idx(\.lock)?$/.test(n) && Date.now() - statSync(f).mtimeMs > 600_000) rmSync(f, { force: true }); } } catch {}
  const idx = join(scratch, `rules-${process.pid}-${randomBytes(4).toString("hex")}.idx`), env = { GIT_INDEX_FILE: idx };
  type E = { path: string; mode: string; blob: string | null };
  const none = (path: string): E => ({ path, mode: "", blob: null });
  const pick = (ps: string[], r: Ran, re: RegExp): E[] | null => { if (r.code !== 0) return null; const m = new Map(zOut(r.out).map((l) => l.match(re)).filter((x) => !!x).map((x) => [x[3], { path: x[3], mode: x[1], blob: x[2] }])); return ps.map((p) => m.get(p) ?? none(p)); };
  /** the entries of `ps` in a commit, and in an index (the real one, or the throwaway one): one git call for all; null = git did not answer */
  const entriesOf = async (rev: string, ps: string[]) => pick(ps, await G(["ls-tree", "-z", rev, "--", ...ps]), /^(\d+) blob ([0-9a-f]+)\t([^]*)$/);
  const entriesIn = async (ps: string[], e: Record<string, string> = {}) => pick(ps, await G(["ls-files", "-s", "-z", "--", ...ps], e), /^(\d+) ([0-9a-f]+) 0\t([^]*)$/);
  /** one call that writes them all or, when it fails, none (git replaces the index in one step) */
  const upd = (es: E[]) => { const gone = es.filter((e) => !e.blob).map((e) => e.path); return ["update-index", "--add", ...es.filter((e) => e.blob).flatMap((e) => ["--cacheinfo", `${e.mode},${e.blob},${e.path}`]), ...(gone.length ? ["--force-remove", "--", ...gone] : [])]; };
  /** the real index, waiting (bounded) while another git process holds its lock */
  const realIndex = async (es: E[]) => { let r = await G(upd(es)); for (let i = 0; r.code !== 0 && /index\.lock/.test(r.err) && i < 25; i++) { await Bun.sleep(200); r = await G(upd(es)); } return r.code === 0; };
  const BUSY = `${NOT}its git index is in use by another git program.`, UNTOLD = `${NOT}git did not say what the project's history holds.`;
  try {
    if ((await G(head ? ["read-tree", head] : ["read-tree", "--empty"], env)).code !== 0) return { commit: null, note: `${NOT}git could not read its current commit.` };
    const ui = await G(["update-index", "--add", "--remove", "-z", "--stdin"], env, zIn(take));
    if (ui.code !== 0) return { commit: null, note: `${NOT}git could not read ${rel.get(take.find((p) => ui.err.split(/\r?\n/).some((l) => l.endsWith(` ${p}`))) ?? "") ?? listNames(take.map((p) => rel.get(p)!))}.` };
    const entries = await entriesIn(take, env); if (!entries) return { commit: null, note: UNTOLD };
    for (const p of take) if (!still(rel.get(p)!)) return { commit: null, note: `${NOT}${rel.get(p)} changed while APAD was saving it.` }; // what git read may be the user's
    const [before, was] = await Promise.all([entriesIn(take), head ? entriesOf(head, take) : take.map(none)]);
    if (!before || !was) return { commit: null, note: UNTOLD };
    const stagedNote = (staged: string[]) => `${NOT}${listNames(staged)} ${staged.length === 1 ? "has" : "have"} staged changes.`;
    if (!over) {
      const staged = take.filter((_, i) => before[i].blob !== entries[i].blob && before[i].blob !== was[i].blob);
      if (staged.length) return { commit: null, note: stagedNote(staged) };
    }
    /** the real index takes the entries, only while each is still the one judged above: looked at right before the write */
    const enter = async (): Promise<string | null> => {
      if (!over) { const now = await entriesIn(take); if (!now) return UNTOLD; const i = now.findIndex((e, k) => e.blob !== before[k].blob); if (i >= 0) return stagedNote([take[i]]); }
      return (await realIndex(entries)) ? null : BUSY;
    };
    /** and gives them back: only those that are still APAD's and that HEAD does not hold; what was not staged is not staged after it */
    const putBack = async (which = entries.map((_, i) => i)): Promise<void> => {
      const mine = which.filter((i) => before[i].blob !== entries[i].blob); if (!mine.length) return;
      const now = await entriesIn(mine.map((i) => take[i])), ours = mine.filter((i, k) => now?.[k].blob === entries[i].blob); if (!now || !ours.length) return;
      const h = await entriesOf("HEAD", ours.map((i) => take[i])) ?? (head ? null : ours.map((i) => none(take[i]))); if (!h) return;
      const back = ours.map((i, k) => ({ i, h: h[k] })).filter((x) => x.h.blob !== entries[x.i].blob); if (!back.length) return;
      if (!(await realIndex(back.map((x) => (before[x.i].blob === was[x.i].blob ? x.h : before[x.i])))) && which.length > 1) for (const x of back) await putBack([x.i]); // one that git refuses does not keep the others
    };
    const inHead = async () => !!(await entriesOf("HEAD", take))?.every((e, i) => e.blob === entries[i].blob);
    const wt = await G(["write-tree"], env), tree = wt.out.trim();
    if (wt.code !== 0 || !tree) return { commit: null, note: `${NOT}git could not write the commit's files.` };
    if (head && tree === (await G(["rev-parse", `${head}^{tree}`])).out.trim()) return (await realIndex(entries)) ? { commit: null, note: null, same: true } : { commit: null, note: BUSY };
    const ct = await G(["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", msg]);
    const commit = ct.out.trim();
    if (ct.code !== 0 || !commit) return { commit: null, note: /identity|tell me who you are|user\.(name|email)/i.test(ct.err) ? NO_ID : `${NOT}git refused the commit.` };
    const op = gitOperation(top); if (op) return { commit: null, note: `${NOT}${op.replace(/^A /, "a ")} is in progress there.` }; // begun since the update
    // the real index first: if it cannot follow, HEAD is not moved (a plain commit would otherwise revert the update)
    const no = await enter(); if (no) { await putBack(); return { commit: null, note: no }; }
    if ((await G(["update-ref", "-m", "apad: rules files update", "HEAD", commit, ...(head ? [head] : [""])])).code !== 0) {
      if (await inHead()) return { commit: null, note: null, same: true }; // a commit made meanwhile took these files in
      await putBack(); return { commit: null, note: `${NOT}its branch moved while APAD wrote the commit.` };
    }
    // an index that went back to the old entry would revert the commit: HEAD goes back too, unless it moved on from it
    const then = await entriesIn(take);
    if (then?.some((e, i) => before[i].blob !== entries[i].blob && e.blob === before[i].blob) && (await G(head ? ["update-ref", "-m", "apad: rules files update put back", "HEAD", head, commit] : ["update-ref", "-d", "HEAD", commit])).code === 0) {
      await putBack(); return { commit: null, note: `${NOT}git's index did not take the update; nothing was recorded.` };
    }
    if (head && !over) { // D108's backup ref: the commit before, kept (the 20 newest)
      await G(["update-ref", `refs/apad/rules-backup/${stampNow()}-${randomBytes(3).toString("hex")}`, head]);
      const refs = (await G(["for-each-ref", "--format=%(refname)", "refs/apad/rules-backup/"])).out.split("\n").filter(Boolean).sort();
      const old = refs.slice(0, Math.max(0, refs.length - 20)); if (old.length) await G(["update-ref", "--stdin"], {}, old.map((r) => `delete ${r}\n`).join(""));
    }
    return { commit, note: null };
  } finally { rmSync(idx, { force: true }); rmSync(`${idx}.lock`, { force: true }); if (from !== dir) guards.delete(from); }
}

/** A commit that can work later by itself: kept as pending and tried again. */
const LATER = /in use by another git program|its branch moved|staged changes|name and e-mail|is in progress there|changed while APAD was saving|git did not say/;

// ---------------- the user's own bytes ----------------
/** A file's lines as [content, line end], byte for byte (latin1 carries every byte); split as the tool splits them. */
const linesOf = (b: Buffer): [string, string][] => (b.toString("latin1").match(/[^\n]*\n|[^\n]+$/g) ?? []).map((l) => { const e = l.match(/\r?\n$|\r$/)?.[0] ?? ""; return [l.slice(0, l.length - e.length), e]; });
/** The instruction file as the tool wrote it (`after`), with every line of the user's as it was in `before`: its own
 *  line end (the tool gives a file one kind), and a line the user keeps in a choice unchanged, a path inside it too. The
 *  plan's items name each line the playbook's block replaces; all others are the user's. Null when the two texts do not
 *  fit together that way (then the tool's text is not kept). */
export function keepOwnLines(before: Buffer, after: Buffer, items: Item[], take: string[]): Buffer | null {
  const B = linesOf(before), A = linesOf(after), def = B[0]?.[1] === "\r\n" ? "\r\n" : "\n";
  const marked = new Set(items.filter((i) => i.line !== null && i.action !== "keep").map((i) => i.line! - 1));
  const own = B.map((l, i) => [l, i] as const).filter(([, i]) => !marked.has(i)).map(([l]) => l);
  const first = Math.min(B.length, ...marked), above = marked.size ? first : own.length, below = own.length - above;
  if (A.length < own.length) return null;
  const block = A.slice(above, A.length - below), its = items.filter((i) => i.kind === "block-line" && i.action !== "remove" && i.action !== "keep");
  if (block.length !== its.length || [...A.slice(0, above), ...A.slice(A.length - below)].some((l, i) => l[0] !== own[i][0])) return null;
  const out = [...own.slice(0, above), ...block.map((l, k): [string, string] => {
    const it = its[k], was = it.line === null ? null : B[it.line - 1];
    return [was && it.action === "choice" && !take.includes(it.id) ? was[0] : l[0], was?.[1] || def];
  }), ...own.slice(above)];
  const ends = /\n$/.test(B[B.length - 1]?.[1] ?? "\n");
  return Buffer.from(out.map(([c, e], i) => c + (i < out.length - 1 || ends ? (e.endsWith("\n") ? e : e === "\r" ? "\r\n" : def) : out[i] === B[B.length - 1] ? e : "")).join(""), "latin1");
}
/** A hook settings file that differs from its copy only by the routing hook as the tool adds it: the last entry of
 *  `PreToolUse`, of `SubagentStop` (the end of a helper) and of `Stop` (the end of a turn), each only where the copy has
 *  none; an older playbook adds the first alone, or the first two. The tool knows these bytes only after writing them, so a run stopped right then left no hash of them. */
const HOOK_EVENTS = ["PreToolUse", "SubagentStop", "Stop"];
export function hookAdded(now: Buffer | null, was: Buffer | null): boolean {
  try {
    const read = (x: Buffer) => JSON.parse(x.toString("utf8").replace(/^\ufeff/, "")), c = read(now!), b = was ? read(was) : {}, commands = new Set<string>(); let added = 0, skipped = false;
    const gate = (h: any) => String(h?.command ?? "").includes("route-gate"), gateIn = (list: any) => (list ?? []).flatMap((e: any) => e?.hooks ?? []).find(gate);
    b.hooks ??= {};
    for (const [i, event] of HOOK_EVENTS.entries()) {
      const had = gateIn(b.hooks[event]); if (had) { commands.add(had.command); continue; }
      if (i && !gateIn(c.hooks[event])) { skipped = true; continue; }
      if (skipped) return false; // the tool never leaves one out before one it adds
      const e = c.hooks[event].pop(); if (e?.matcher !== "*" || e.hooks.length !== 1 || !gate(e.hooks[0])) return false;
      if (/[;&|<>`]|\$\(/.test(e.hooks[0].command)) return false; commands.add(e.hooks[0].command); b.hooks[event] ??= []; added++;
    }
    const plain = [...commands].filter((x) => !/[;&|<>`]|\$\(/.test(x)); // beside a line with work of the user's own the tool writes a fresh command: only the plain ones are alike
    return added > 0 && plain.length === 1 && JSON.stringify(c) === JSON.stringify(b);
  } catch { return false; }
}
/** Write `data` over `file` in one step, its mode kept. */
function writeOver(file: string, data: Buffer) {
  writeAtomic(file, data, statSync(file).mode & 0o7777);
}
type Manifest = { files: { path: string; existed: boolean; before: string | null; after: string | null; written: boolean }[] };
const manifestOf = (bdir: string): Manifest | null => { try { const m = JSON.parse(readFileSync(join(bdir, "update.json"), "utf8")); return Array.isArray(m?.files) ? m : null; } catch { return null; } };
const saveManifest = (bdir: string, m: Manifest) => writeAtomic(join(bdir, "update.json"), JSON.stringify(m, null, 1) + "\n");
/** The file that holds the lock's line: the owner's file in the lock's folder, or the lock itself where an older playbook took it; null when nobody holds it. */
export function lockFile(dir: string): string | null {
  const lk = join(dir, "agent", ".update-backup", "update.lock");
  try { const own = readdirSync(lk).find((n) => /^\d+-\d+-[0-9a-f]{16}$/.test(n)); return own ? join(lk, own) : null; } catch { return existsSync(lk) ? lk : null; }
}
/** The tool's lock in the project, by its own rule: held while its process runs, and for 30 s after it was taken. */
function lockHeld(dir: string): boolean {
  const f = lockFile(dir); let t: string; try { if (!f) return false; t = readFileSync(f, "utf8"); } catch { return false; }
  const start = Number(t.match(/start=(\d+)/)?.[1]) || 0;
  return Date.now() / 1000 - start <= 30 || stillRuns(Number(t.match(/pid=(\d+)/)?.[1]) || 0, t.match(/ born=(\S+)/)?.[1]);
}

// ---------------- the tool's words, made the page's ----------------
/** An item's reason without the tool's own commands and file names (D124 (d)): what the portal may show. */
function plainReason(i: Item): string {
  if (i.action === "choice") return i.kind === "import" ? `Claude Code reads ${i.path} and not AGENTS.md, which holds the lines of APAD's rules, so its sessions here load no rules; the new text adds the line \`${i.new}\` to ${i.path}, which loads AGENTS.md there`
    : i.stalePath ? `You changed this line, and the folder it names (${i.stalePath}) holds no rules any more; the new text names the right folder`
    : / starts with a list dash/.test(i.reason) ? "Your line holds the whole current line and more, but starts with a list dash, which hides it from the checks; the new text removes the dash and keeps your words"
    : "You changed this line; APAD has a newer text for it";
  if (i.kind === "retired-line" || i.action === "remove") return i.reason;
  return i.reason.replace(/ \(uncommitted changes in this file: commit them, then run again\)/, " (it has a change that is not saved to the project's history yet)").replace(/: --take .*?(?=;|$)/g, "")
    .replace(/,? then run again/g, ", then press Check again").replace(/\(run again\)/g, "").replace(/ and adoption-check A4 fails,/, ",").replace(/so bin\/route-gate does not change it/, "so APAD does not change it").replace(/ \(bin\/(?:route-gate|record|strays)\)/g, "");
}

// ---------------- the change key (D107's idea): a check runs again only when what it reads changed ----------------
const EXTRA = ["CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md", "CLAUDE.local.md", ".gitignore", ".claude/settings.local.json", "agent/.update-backup", "agent/.update-backup/update.lock"];
function changeKey(pb: string, dir: string): string {
  const m = (p: string) => { try { const s = statSync(p); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; } };
  const files = (d: string): string[] => { try { return (readdirSync(d, { recursive: true }) as string[]).map((f) => String(f).split(sep).join("/")).sort(); } catch { return []; } };
  const tpl = join(pb, "templates", "project"), rels = [...new Set([...files(tpl), ...EXTRA])];
  const g = gitDir(dir);
  const gk = g ? [m(join(g, "index")), m(join(g, "HEAD")), m(join(g, "logs", "HEAD")), ...GIT_OPS.map(([f]) => (existsSync(join(g, f)) ? "1" : "0"))].join(",") : "nogit";
  const ptr = pointerOf(dir);
  return [pb, m(join(pb, "bin", "update-project")), m(join(pb, "templates", "history.txt")), ptr ? `${ptr.value}:${isPb(expand(ptr.value, dir))}` : "-", gk,
    ...rels.map((r) => `${r}${m(join(tpl, ...r.split("/")))}${m(join(dir, ...r.split("/")))}`)].join("|");
}

/** The playbook's template history (its bytes change when a template does). */
const historyOf = (pb: string) => { const b = readB(join(pb, "templates", "history.txt")); return b ? sha(b) : ""; };
/** The changes of a plan whatever the files look like otherwise (no line number, date or git state): what an Undo holds. */
const changeKeys = (plan: Plan) => (plan.items ?? []).filter((i) => CHANGE.has(i.action)).map((i) => [i.path, i.kind, i.action, i.removed ?? (i.kind === "block-line" ? i.id : ""), i.new ?? ""].join("\0"));
/** Why a check failed: the cause in plain words, and what to do where no press solves it (D124 (d)). `hand`: what to do where there is no such button, as the project is not listed yet. */
function checkWhy(p: Proj, err: string): { cause: Cause; why: string; wrong?: RulesWrong; hand?: string } {
  const file = err.match(/(\S+) is not (?:a readable text file|UTF-8 text)/)?.[1], again = "then press Check again.";
  if (file) {
    let s: ReturnType<typeof statSync> | null = null; try { s = statSync(join(p.path, ...file.split("/"))); } catch {}
    const is = (what: RulesWrong["what"], why: string, hand: string) => ({ cause: "unreadable" as const, why, hand, wrong: { what, files: [file] } });
    return /UTF-8/.test(err) ? is("encoding", `its ${file} is saved in an older format, with characters that APAD cannot read.`, `Save it again with the encoding UTF-8, ${again}`)
      : s?.isDirectory() ? is("folder", `its ${file} is a folder, not a file.`, `Rename or remove that folder, ${again}`) : s && s.size > 2_000_000 ? is("big", `its ${file} is larger than 2 MB.`, `Move most of its text into other files, ${again}`)
      : is("read", `APAD is not allowed to read its ${file}.`, `Give your user the right to read that file, ${again}`);
  }
  if (err.startsWith(UNREAD)) return { cause: "git-read", why: `${err}.` };
  if (/git status fails/.test(err)) return { cause: "git-read", why: /dubious ownership/.test(err) ? `its folder belongs to another user of this computer, so git does not read it.` : "git could not read the project's state." };
  if (/is missing next to this tool/.test(err)) return { cause: "playbook", why: `a file of APAD's rules is missing. Update APAD, ${again}` };
  if (err === NO_ANSWER) return { cause: "tool", why: `${NO_ANSWER}; the computer may be very busy. Press Check again.` };
  return { cause: "tool", why: "the tool that updates the rules stopped with an error (the details are in APAD's log). Press Check again; updating APAD brings a newer tool." };
}

/** Test switch: this process ends here as if killed (the steps an update can be cut off between). */
const cutAt = (point: string) => { if (testSwitch("APAD_TEST_RULES_CUT") === point) process.kill(process.pid, "SIGKILL"); };

// ---------------- the records (state folder: project-updates.json) ----------------
type Records = { format: 1; projects: Record<string, ProjRec> };
/** Missing or not APAD's JSON: empty. A file that is there and cannot be read is an error: what it holds is never written over. */
function loadRecs(file: string): Records {
  for (let i = 0; ; i++) {
    let text: string;
    try { text = readFileSync(file, "utf8"); }
    catch (e) { if ((e as any)?.code === "ENOENT") break; if (!WIN || i >= 20) throw e; Bun.sleepSync(25); continue; } // Windows: being replaced right now
    try { const j = JSON.parse(text); if (j?.format === 1 && j.projects && typeof j.projects === "object") return j; } catch {}
    break;
  }
  return { format: 1, projects: {} };
}
/** Read, change and write the records as one step: a project being added runs in a process of its own beside the server.
 *  The lock is held for that step only (milliseconds); one older than 10 s was left by a killed process. */
function changeRecs(file: string, f: (r: Records) => void) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const lock = `${file}.lock`, mine = `${process.pid}-${randomBytes(4).toString("hex")}`, t0 = Date.now();
  for (;;) {
    try { writeFileSync(lock, mine, { flag: "wx", mode: 0o600 }); break; }
    catch (e) {
      const c = (e as any)?.code; if (c !== "EEXIST" && !(WIN && /^(EPERM|EACCES|EBUSY)$/.test(c))) { if (c !== "ENOENT") try { if (readFileSync(lock, "utf8") === "") rmSync(lock, { force: true }); } catch {} throw e; }
      if (Date.now() - t0 > 20_000) throw Object.assign(new Error(`EBUSY: ${lock} stays held`), { code: "EBUSY" });
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) { const old = `${lock}.${mine}`; renameSync(lock, old); rmSync(old, { force: true }); continue; } } catch {}
      Bun.sleepSync(10);
    }
  }
  try { const all = loadRecs(file); f(all); writeAtomic(file, JSON.stringify(all, null, 1)); }
  finally { try { if (readFileSync(lock, "utf8") === mine) rmSync(lock, { force: true }); } catch {} }
}

export interface Opts {
  /** the state folder (the records) */ state: string;
  /** the personal backups folder for project updates (one folder per project and time) */ backups: string;
  /** this APAD's playbook */ pb: () => string;
  /** Claude Code's own folder, for its settings */ claude?: () => string;
  /** a session of that project in the middle of a turn: its name (null: none, or not known) */ busy?: (dir: string) => string | null;
  /** automatic updating is on: asked each time APAD is about to write by itself, and for what a wait's sentence promises (default yes) */ auto?: () => boolean;
  /** the project is still one APAD lists (default yes): one that is not is neither shown nor written */ listed?: (dir: string) => boolean;
  onChange?: (e: Entry) => void;
  /** the checks of risky steps of this project were switched on apart from an update */ onGuard?: (dir: string) => void;
  /** a waiting project is checked again after this long (default 35 s: past the lock's 30 s; 0 = never) */ retryMs?: number;
}
type Cached = { key: string; plan: Plan; pb: string; at: string };
type ApplyResult = { files: FileChange[]; failed: string | null } | { waiting: string; hand: string; cause: Cause } | { error: string } | { changed: true };
type Settled = { state: "none" } | { state: "back"; misfit: boolean } | { state: "wait"; cause: Cause; sentence: string; hand: string } | { state: "failed"; sentence: string }
  | { state: "done"; files: FileChange[] } | { state: "undone"; restored: string[]; left: string[] };
type Ran = { code: number; out: string; err: string };

export class ProjectUpdates {
  private cache = new Map<string, Cached>();
  private entries = new Map<string, Entry>();
  private queue = new Map<string, Promise<unknown>>();
  /** projects this process is updating right now */ private running = new Set<string>();
  constructor(private o: Opts) {}
  private get recFile() { return join(this.o.state, "project-updates.json"); }
  private get scratch() { return join(this.o.state, "project-updates.tmp"); }
  record(dir: string): ProjRec { try { return loadRecs(this.recFile).projects[dir] ?? {}; } catch { return {}; } }
  private setRec(dir: string, f: (r: ProjRec) => void) { changeRecs(this.recFile, (all) => { f(all.projects[dir] ??= {}); }); }
  /** Write down an update or an Undo about to begin; false when one is under way already, or `ok` says no (judged under the lock). */
  private claim(dir: string, q: Pending, ok: (r: ProjRec) => boolean = () => true): boolean { let got = false; this.setRec(dir, (r) => { if (!r.pending && ok(r)) { r.pending = { ...q, born: bornMark(process.pid) }; got = true; } }); return got; }
  /** May APAD write in `dir` by itself right now? */
  private may(dir: string) { return this.auto() && this.still(dir); }
  private still(dir: string) { return this.o.listed?.(dir) ?? true; }
  /** One operation at a time per project; two projects run side by side. */
  private serial<T>(dir: string, f: () => Promise<T>): Promise<T> {
    const g = () => { guards.delete(dir); return f().finally(() => guards.delete(dir)); }, next = (this.queue.get(dir) ?? Promise.resolve()).then(g, g); // git's settings there are read anew by each operation: every git call goes through here
    this.queue.set(dir, next.catch(() => {}));
    return next;
  }
  /** Every project that is set up (what the page lists). */
  list(): Entry[] { return [...this.entries.values()].filter((e) => e.state !== "not-set-up").sort((a, b) => a.name.localeCompare(b.name)); }
  entry(dir: string): Entry | null { return this.entries.get(dir) ?? null; }
  /** A project no longer listed is forgotten, its next try too (its record stays for its Undo, and for the end of an
   *  update cut off part-way once it is listed again). */
  forget(keep: Set<string>) { for (const k of new Set([...this.entries.keys(), ...this.cache.keys(), ...this.timers.keys()])) if (!keep.has(k)) this.drop(k); }
  private drop(k: string) { this.entries.delete(k); this.cache.delete(k); this.failed.delete(k); this.guardFailed.delete(k); this.itself.delete(k); clearTimeout(this.timers.get(k)); this.timers.delete(k); }
  private publish(entry: Entry): Entry { const e = this.told(entry.state === "error" && entry.cause === "update" && this.denied.has(entry.path) ? { ...entry, fix: RULES_FIX } : entry); if (!this.still(e.path)) { this.drop(e.path); return e; } const old = this.entries.get(e.path); this.entries.set(e.path, e); if (JSON.stringify(old) !== JSON.stringify(e)) this.o.onChange?.(e); return e; }

  /** What the page's block says of a problem that a press solves. */
  private told(e: Entry): Entry {
    const { problem: _, ...rest } = e, said = (e.sentence ?? "").replace(/^APAD could not (?:check|update) .*?'s rules files(?:, and nothing was changed)?: /s, "").replace(/^./, (c) => c.toUpperCase()), file = e.wrong?.files[0];
    if (!e.fix) return rest;
    if (e.cause === "git") return { ...rest, problem: opProblem(gitOperation(e.path) ?? "a step", (e.sentence ?? "").replace(/^.*?\. /s, "")) };
    if (e.cause === "git-read") return { ...rest, problem: { title: "APAD cannot read this project's history", text: /belongs to another user/.test(said) ? "The project's folder belongs to another user of this computer." : "Until it can, its rules files are not checked and nothing newer comes in.", left: "it still cannot be read", detail: said } };
    if (file) return { ...rest, problem: { ...{ encoding: { title: `APAD cannot read the rules file ${file}`, text: "It is saved in an older format, with characters that APAD does not understand.", detail: `${file} is not saved as UTF-8.` }, folder: { title: `The rules file ${file} is missing`, text: "A folder with that name stands in its place." },
      big: { title: `The rules file ${file} is too large`, text: "It is larger than 2 MB, and APAD reads none that large." }, read: { title: `APAD cannot read the rules file ${file}`, text: "Your user of this computer has no right to read it." } }[e.wrong!.what as "encoding" | "folder" | "big" | "read"], left: "the rules file still cannot be read" } };
    return { ...rest, problem: { title: "APAD may not change this project's rules files", text: "Your user of this computer has no right to change them, so they were not updated.", left: "they still cannot be changed", detail: said } };
  }

  /** Files that the last update or Undo of a project could not write for want of rights. */
  private denied = new Map<string, string[]>();
  private noRight(dir: string, raw: string, files: string[]) { const l = NO_RIGHT.test(raw) ? notWritable(dir, files) : []; if (l.length) this.denied.set(dir, l); }
  private rightsFix(dir: string): { fix?: string } { return this.denied.has(dir) ? { fix: RULES_FIX } : {}; }
  /** Those of them that are not writable now either. */
  stillDenied(dir: string): string[] { const l = notWritable(dir, this.denied.get(dir) ?? []); if (!l.length) this.denied.delete(dir); return l; }

  /** The plan of `dir` (a new check when `force`, or when what it reads changed). */
  private async plan(dir: string, pb: string, force: boolean): Promise<Plan> {
    const key = changeKey(pb, dir), c = this.cache.get(dir);
    if (!force && c && c.key === key && c.pb === pb) return c.plan;
    const r = await tool(pb, dir, ["--check", "--json"]);
    if (r.noPython) { this.cache.delete(dir); return { state: "error", error: noPython(), noPython: true }; }
    let j: any = null; try { j = JSON.parse(r.out); } catch {}
    if (!j || j.tool !== "update-project" || typeof j.state !== "string") {
      this.cache.delete(dir);
      console.error(`rules update: no answer for ${dir}: ${verdictOf(r.out) || r.err.trim().split("\n").pop() || `exit ${r.code}`}`);
      return { state: "error", error: NO_ANSWER };
    }
    this.ownWords(dir, j);
    // a precondition can end without anything the key reads changing (the lock goes stale after 30 s): never kept
    if (!(j.items ?? []).some((i: Item) => i.kind === "precondition")) this.cache.set(dir, { key, plan: j, pb, at: new Date().toISOString() });
    else this.cache.delete(dir);
    return j;
  }

  /** The tool's items in the page's words (D124 (d), (f)): no command of the tool in a reason; a choice shows the user's
   *  line as it stands in the file (the tool shows it with a gone playbook folder corrected, which Keep mine does not
   *  do), and a gone folder is part of what keeping the line loses. */
  private ownWords(dir: string, j: Plan) {
    const f = j.instruction_file, data = f ? readB(join(dir, ...f.split("/"))) : null, L = data ? linesOf(data) : [];
    for (const i of j.items ?? []) {
      if (i.action === "choice" && i.path === f && i.line !== null && data && sha(data) === i.have) {
        const raw = Buffer.from(L[i.line - 1]?.[0] ?? "", "latin1").toString("utf8"), at = raw.replace(/^- /, "");
        if (raw) i.yours = raw;
        const p = at.startsWith(DEFAULTS) ? pathIn(at) : "";
        if (p && !isPb(expand(p, dir))) { i.stalePath = p; i.loses = `the rules: your line names the folder ${p}, which holds no rules any more, so sessions here cannot load them`; }
      }
      i.reason = plainReason(i);
    }
  }

  /** Check one project (a lookup when nothing it reads changed), and when automatic updating is on (`auto`) make its
   *  safe changes, if the switch is still on when it comes to that. `force` = Check again: a new check whatever the key
   *  says. A project taken off the list while this waited its turn is left alone. */
  refresh(p: Proj, o: { force?: boolean; auto: boolean }): Promise<Entry> {
    return this.serial(p.path, async () => (this.still(p.path) ? this.later(p, await this.refreshNow(p, o).catch((e) => this.threw(p, e))) : this.publish(this.blank(p))));
  }
  /** A fault of the system itself (the disk full, no right to write APAD's own folder): the project's state, never a
   *  state left at "updating". */
  private threw(p: Proj, e: unknown): Entry {
    console.error(`rules update: ${p.path}: ${(e as Error)?.stack ?? e}`);
    return this.publish({ ...(this.entries.get(p.path) ?? this.blank(p)), state: "error", cause: "update", unsaved: [], sentence: `APAD could not update ${p.name}'s rules files: ${failWhy(String((e as any)?.code ?? "") + " " + String((e as Error)?.message ?? e), "a file it needs")}` });
  }
  private blank(p: Proj): Entry {
    return { name: p.name, path: p.path, state: "not-set-up", sentence: null, consequence: null, hash: null, checkedAt: new Date().toISOString(), playbook: null,
      last: this.record(p.path).last ?? null, held: false, cause: null, unsaved: [], counts: { change: 0, choice: 0, kept: 0, waiting: 0 } };
  }
  private auto() { return this.o.auto?.() ?? true; }
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** "APAD tries again by itself": one new check after `retryMs` of a project whose wait the change key cannot see
   *  ending, or whose commit is still to be made; the other waits (a file not saved, a merge) change what the key reads. Whether
   *  it may write is asked when it fires, never kept from when it was set. */
  private later(p: Proj, e: Entry): Entry {
    const ms = this.o.retryMs ?? 35_000, due = () => { const x = this.entries.get(p.path); return (x?.state === "waiting" && UNSEEN.has(x.cause)) || !!this.record(p.path).pending; };
    if (!ms || this.timers.has(p.path) || !this.still(p.path) || !due()) return e;
    const t = setTimeout(() => { this.timers.delete(p.path); if (due()) void this.refresh(p, { auto: this.auto() }).catch(() => {}); }, ms);
    (t as any).unref?.(); this.timers.set(p.path, t);
    return e;
  }
  /** Updates that failed and are not tried again by themselves while the plan is the same (Check again tries again). */
  private failed = new Map<string, { hash: string; sentence: string }>();
  private async refreshNow(p: Proj, o: { force?: boolean; auto: boolean }): Promise<Entry> {
    const base = this.blank(p);
    if (!existsSync(p.path)) return this.publish({ ...base, state: "error", cause: "gone", sentence: `APAD could not check ${p.name}'s rules files: its folder is gone (moved or deleted). Put it back, or take it out of your project folders, then press Check again.` });
    if (this.record(p.path).pending) { // a run cut off part-way, or a commit still to be made: first of all
      const c = playbookFor(p.path, this.o.pb()), s = await this.settle(p.path, c.pb ?? this.o.pb());
      if (s.state === "wait") return this.publish({ ...base, state: "waiting", cause: s.cause, sentence: s.sentence, playbook: c.pb });
      if (s.state === "failed") return this.publish({ ...base, state: "error", cause: "update", sentence: s.sentence, playbook: c.pb });
      const rec = this.record(p.path); base.last = rec.last ?? null;
      if (s.state === "back" && (rec.stops?.n ?? 0) > 1) this.failed.set(p.path, { hash: rec.stops!.hash, sentence: `APAD could not update ${p.name}'s rules files: the update was stopped part-way ${rec.stops!.n} times, so APAD put the files back as they were and does not try again by itself. Press Check again; updating APAD brings a newer tool.` });
    }
    this.itself.delete(p.path); if (!maybeSetUp(p.path)) return this.publish(base);
    const ch = playbookFor(p.path, this.o.pb());
    if (!ch.pb) return this.publish({ ...base, state: "other-playbook", playbook: ch.at, sentence: ch.kind === "too-old"
      ? `This project uses the rules of another APAD folder (${ch.at}), which is too old to update projects: update that APAD, or switch this project to this APAD's rules (APAD menu → Rules).`
      : `This project uses the rules at ${ch.at}, whose tools APAD does not run: to have its rules files updated, switch it to this APAD's rules (APAD menu → Rules).` });
    let plan = await this.plan(p.path, ch.pb, !!o.force);
    if (o.force) this.failed.delete(p.path);
    let entry = this.judge(p, ch.pb, plan);
    this.itself.set(p.path, await this.byItself(p.path, ch.pb, plan, entry));
    // twice at most: a plan that changed while it was made is made anew once, then at the next check
    for (let n = 0; n < 2 && o.auto && this.may(p.path) && entry.counts.change && !entry.held && this.failed.get(p.path)?.hash !== plan.plan_hash && (entry.state === "can-update" || entry.state === "needs-you"); n++) {
      const why = await this.cannotWrite(p, plan);
      if (why) return this.publish({ ...entry, state: "waiting", cause: why.cause, sentence: `${why.say} ${why.auto}` });
      this.publish({ ...entry, state: "updating", sentence: null });
      const a = await this.applyNow(p.path, ch.pb, plan, { safe: true, how: "automatic" });
      if ("waiting" in a) return this.publish({ ...entry, state: "waiting", cause: a.cause, sentence: a.waiting });
      if ("error" in a) return this.publish(this.fail(p, plan, entry, a.error));
      plan = await this.plan(p.path, ch.pb, true);
      entry = this.judge(p, ch.pb, plan);
      if ("files" in a && a.failed && entry.counts.change) return this.publish(this.fail(p, plan, entry, a.failed));
      if (!("changed" in a)) break;
    }
    // files the user has not saved hold the update back, not the checks of risky steps: they are this computer's own file, outside the project's history
    if (entry.state === "waiting" && entry.cause === "unsaved" && o.auto && this.may(p.path) && !this.o.busy?.(p.path)) {
      const hook = hookItem(plan), again = this.guardFailed.get(p.path);
      if (hook && (o.force || again?.have !== hook.have) && await this.byItself(p.path, ch.pb, plan, entry)) {
        const why = await this.hookOn(p, ch.pb); if (why) this.guardFailed.set(p.path, { have: hook.have, why });
        else { plan = await this.plan(p.path, ch.pb, true); entry = this.judge(p, ch.pb, plan); this.o.onGuard?.(p.path); }
      }
    }
    this.itself.set(p.path, await this.byItself(p.path, ch.pb, plan, entry));
    return this.publish(entry);
  }

  // ---- D146 (i): the checks of risky steps of a project ----
  /** Why they could not be switched on, and the settings file as it was then: not tried again by itself while that is the same. */
  private guardFailed = new Map<string, { have: string | null; why: string }>();
  /** Would a look of APAD's own switch them on, as the last one found the project? Not there: it has not looked yet. */
  private itself = new Map<string, boolean>();
  private async byItself(dir: string, pb: string, plan: Plan, e: Entry): Promise<boolean> {
    const hook = hookItem(plan); if (!hook || linkedHook(dir)) return false;
    if (e.state === "waiting" && e.cause === "unsaved") return !hook.dirty && !this.holds(dir, pb, plan, hook) && !(await this.tracked(dir));
    return (e.state === "can-update" || e.state === "needs-you") && !e.held && this.failed.get(dir)?.hash !== plan.plan_hash;
  }
  /** The user undid the update that brought them. */
  private holds(dir: string, pb: string, plan: Plan, hook: Item): boolean { const h = this.record(dir).hold; return typeof h === "object" && h.version === historyOf(pb) && changeKeys({ ...plan, items: [hook] }).every((k) => h.keys.includes(k)); }
  /** Its settings file is part of the project's history here, or git does not say: a change of it is the update's, which makes a commit. */
  private async tracked(dir: string): Promise<boolean> { if (gitDir(dir) === null) return false; const r = await git(dir, ["ls-files", "-z", "--", HOOK_FILE]); return r.code !== 0 || r.out !== ""; }
  /** The playbook's own switch: it keeps every other entry of the file and lets git ignore it. Null = they are on. */
  private async hookOn(p: Proj, pb: string): Promise<string | null> {
    const r = await tool(pb, p.path, ["--install"], limit(60_000), "route-gate"); if (r.noPython) return noPython();
    const seen = guardSeen(p.path); if (r.code === 0 && seen.is === "on") { this.guardFailed.delete(p.path); return null; }
    const raw = `${r.out}\n${r.err}`; console.error(`checks of risky steps: ${p.path}: exit ${r.code}: ${r.err.trim().split("\n").pop() ?? ""}`);
    return r.code !== 0 && /not usable|is not a JSON object/.test(raw) ? UNUSABLE(HOOK_FILE) : `The checks of risky steps could not be switched on: ${NO_RIGHT.test(raw) ? `APAD is not allowed to write ${HOOK_FILE} in this project.` : "the tool for it stopped with an error (the details are in APAD's log)."}`;
  }
  /** The list asks for every project, often: whether there is a Python is looked up once a minute. */
  private python = { at: -Infinity, is: false };
  private pythonHere(): boolean { const t = performance.now(); if (t - this.python.at > 60_000) this.python = { is: !!pythonArgv(), at: t }; return this.python.is; }
  /** What the page says of them, from what is known already; no process starts. `own`: an APAD folder or a playbook, whose rules APAD leaves alone. */
  guard(p: Proj, own = false): Guard {
    const g = this.guardThere(p, own), h = hooksOff(this.o.claude?.() ?? null, p.path); if (!h) return g;
    if (h.is === "unsure") return g.state === "on" ? { state: "unknown", why: hooksOffWhy(h), press: null } : g.why === UNUSABLE(relative(p.path, h.file).replaceAll("\\", "/")) ? g /* it names this very file itself */ : { ...g, why: `${g.why} ${hooksOffWhy(h)}` };
    return ["on", "old", "unknown"].includes(g.state) ? { state: "old", why: hooksOffWhy(h), press: null } : { ...g, why: `${g.why} ${hooksOffWhy(h)}` };
  }
  /** The same where hooks run: is its own there, and does it work? */
  private guardThere(p: Proj, own: boolean): Guard {
    const seen = guardSeen(p.path), e = this.entries.get(p.path), set = e ? e.state !== "not-set-up" : setUpHint(p.path), off = (why: string, press: Guard["press"] = "switch-on"): Guard => ({ state: "off", why, press }), there = seen.at ? ` (${rulesOf(seen.at)})` : "";
    if (process.env.APAD_TEST_NO_PYTHON || !this.pythonHere()) return { state: "python", why: "The checks of risky steps need Python 3, which is not installed on this computer.", press: "python" };
    if (seen.is === "on") return { state: "on", why: null, press: null };
    if (seen.is === "old") return { state: "old", why: `The checks of risky steps run from an older copy of the rules${there}, which does not know that you can be away. APAD leaves it alone.`, press: null };
    if (seen.is === "gone") return { state: "old", why: `The checks of risky steps of this project point to a copy of the rules that is not there${there}, so they do nothing.`, press: null };
    if (seen.is === "unsure") return { state: "unknown", why: `The settings (${seen.file}) name the program of these checks in a way that APAD cannot follow. Claude Code may still find it.`, press: null };
    if (own) return off("This is an APAD folder or a playbook: it keeps its own rules, and APAD leaves them alone.", null);
    if (!set) return { state: "not-set-up", why: "This project is not set up, so its sessions have no checks of risky steps.", press: "set-up" };
    if (seen.is === "unreadable") return off(UNUSABLE(seen.file!));
    if (!playbookFor(p.path, this.o.pb()).pb) return off(e?.sentence ?? "This project uses rules of its own, which APAD leaves alone.", null);
    const link = linkedHook(p.path); if (link) return off(link);
    const failed = this.guardFailed.get(p.path), will = this.itself.get(p.path); if (failed) return off(failed.why);
    if (!this.auto()) return off("Automatic updating of the rules is off, so APAD does not switch them on by itself.");
    if (e?.held) return off("You undid the update that brings them, so APAD does not switch them on by itself.");
    if (will && this.o.busy?.(p.path)) return off("A session of this project is in the middle of its work. APAD switches them on by itself once it has finished.");
    if (e && (e.state === "error" || (e.state === "waiting" && e.cause !== "unsaved"))) return off(e.sentence ?? "The last check of this project's rules failed.");
    if (!will) return off(will === false ? "APAD does not switch them on by itself here. Press Switch on." : "APAD has not looked at this project's rules yet. Press Switch on to have them now.");
    return off("APAD switches them on by itself at its next look, within a minute or two.");
  }
  /** The press: they are switched on now, also with automatic updating off, beside unsaved files and after an Undo. */
  switchOn(p: Proj): Promise<{ ok: true; guard: Guard } | { error: string; status: number; guard: Guard }> {
    return this.serial(p.path, async () => {
      const g = this.guard(p), ch = playbookFor(p.path, this.o.pb()), no = (error: string, status = 409) => ({ error, status, guard: this.guard(p) });
      if (g.state === "on") return { ok: true as const, guard: g };
      if (!this.still(p.path)) return no("This project is not in the list any more.");
      if (!ch.pb || g.press !== "switch-on") return no(g.why ?? "The checks of risky steps cannot be switched on here.");
      const link = linkedHook(p.path); if (link) return no(link);
      const why = await this.hookOn(p, ch.pb); if (why) return no(why, /not allowed|stopped with an error/.test(why) ? 500 : 409);
      this.o.onGuard?.(p.path); return { ok: true as const, guard: this.guard(p) };
    });
  }
  private fail(p: Proj, plan: Plan, e: Entry, sentence: string): Entry {
    this.failed.set(p.path, { hash: plan.plan_hash ?? "", sentence });
    return { ...e, state: "error", cause: "update", sentence };
  }

  /** The one place that ends an update or an Undo: right after the tool (`ran`), or later for one that was cut off (the
   *  server or the tool killed, the computer off) or whose commit had to wait. Every file is judged by its bytes against
   *  the backup's update.json: as before, as APAD wrote it, or neither — then the user changed it since, and it is never
   *  written. All written → the user's own bytes are put right, one commit, the record. Only some → the rest goes back
   *  (but nothing that was committed meanwhile) and the update starts anew. */
  private async settle(dir: string, pb: string, ran?: Ran): Promise<Settled> {
    const q = this.record(dir).pending, name = basename(dir); if (!q) return { state: "none" };
    /** the record as long as it is this run's (another process may have taken it over) */
    const own = (f: (r: ProjRec) => void) => this.setRec(dir, (r) => { if (r.pending?.backup === q.backup && r.pending.kind === q.kind && r.pending.pid === process.pid) f(r); });
    const clear = () => own((r) => { delete r.pending; });
    const stop = (cause: Cause, when: string | null): Settled => ({ state: "wait", cause, sentence: `${STOPPED(name)} APAD finishes it or puts its files back by itself ${when ? `once ${when}` : "in a moment"}. ${SAFE_TEXT}`, hand: `${STOPPED(name)} APAD finishes it or puts its files back by itself ${when ? `once ${when}` : "in a moment"}; try again after that.` });
    let man = manifestOf(q.backup);
    if (!ran) {
      const age = Date.now() - Date.parse(q.since ?? q.at);
      if (q.pid !== process.pid && age < 180_000 && stillRuns(q.pid, q.born)) return { state: "wait", cause: "lock", sentence: LOCK_WAIT, hand: LOCK_HAND };
      if (lockHeld(dir) || (q.pid !== process.pid && !man && age < 10_000)) return stop("stopped", null); // its tool may still run, or be starting
      const op = gitOperation(dir); if (op) return stop("stopped", `the ${op.replace(/^A /, "")} in progress there is finished or cancelled`);
      if (this.o.busy?.(dir)) return stop("stopped", "the session there has finished its turn");
      if (q.pid !== process.pid) { // taken over by one process only
        let got = false; this.setRec(dir, (r) => { const x = r.pending; if (x?.backup === q.backup && x.kind === q.kind && x.pid === q.pid) { x.pid = process.pid; x.born = bornMark(process.pid); x.since = new Date().toISOString(); got = true; } });
        if (!got) return { state: "wait", cause: "lock", sentence: LOCK_WAIT, hand: LOCK_HAND };
      }
    }
    const drop = () => { if (this.record(dir).last?.backup === q.backup) return; rmSync(q.backup, { recursive: true, force: true }); rmSync(`${q.backup}.after`, { recursive: true, force: true }); };
    if (!man) { clear(); if (q.kind === "update") drop(); return { state: "none" }; } // cut off before the first change
    const at = (rel: string) => join(dir, ...rel.split("/")), saved = (rel: string) => readB(join(q.backup, ...rel.split("/")));
    const now = (rel: string) => { const b = readB(at(rel)); return b ? sha(b) : null; };
    const isGit = gitDir(dir) !== null;
    /** `rels` whose bytes the current commit holds */
    const inHead = async (rels: string[]) => { if (!isGit || !rels.length) return new Set<string>();
      const has = new Set(zOut((await git(dir, ["ls-tree", "-z", "--name-only", "HEAD", "--", ...rels])).out)), d = await git(dir, ["diff", "--name-only", "-z", "--ignore-submodules=dirty", "--no-renames", "--relative", "HEAD", "--", ...rels]), other = new Set(zOut(d.out));
      return new Set(d.code === 0 ? rels.filter((f) => has.has(f) && !other.has(f)) : []); };
    /** the commit of a run that was cut off after it and before its record */
    const found = async (msg: string) => { const want = msg.split("\n")[0]; for (const l of (await git(dir, ["log", "-20", "--format=%H %ct %s"])).out.split("\n")) { const m = l.match(/^(\S+) (\d+) (.*)$/); if (m && m[3] === want && Number(m[2]) >= Math.floor(Date.parse(q.at) / 1000)) return m[1]; } return null; };
    const record = async (paths: string[], msg: string, still: (f: string) => boolean) => {
      if (!isGit || !paths.length) return { commit: null as string | null, note: null as string | null };
      const c = await commitPaths(dir, paths, msg, this.scratch, false, still);
      cutAt("committed");
      return { commit: c.same ? await found(msg) : c.commit, note: c.note };
    };
    /** done and recorded; kept as pending only while its commit can still work by itself later */
    const end = (note: string | null, f: (r: ProjRec) => void) => own((r) => { f(r); if (!note || !LATER.test(note)) delete r.pending; });

    if (q.kind === "undo") {
      const u = await tool(pb, dir, ["--undo", q.backup], limit(120_000));
      if (u.noPython) return { state: "failed", sentence: noPython() };
      if (u.code === 3) return ran ? (clear(), { state: "wait", cause: "lock", sentence: LOCK_WAIT, hand: LOCK_HAND }) : stop("stopped", null);
      if (u.code !== 0 && u.code !== 1) { const raw = `${u.out}\n${u.err}`; console.error(`rules update: undo in ${dir}: ${verdictOf(u.out) || u.err.trim().split("\n").pop()}`); if (u.code !== ENDED) clear(); this.noRight(dir, raw, q.pre ?? []); return { state: "failed", sentence: `APAD could not undo the update of ${name}'s rules files: ${undoWhy(raw)}` }; }
      cutAt("undone");
      const was = (f: string) => man!.files.find((x) => x.path === f)?.before;
      const restored = (q.pre ?? []).filter((f) => now(f) === was(f)), last = this.record(dir).last, errs = toolErrors(u.out).filter((x) => now(x.path) !== was(x.path));
      const left = (last?.files ?? []).filter((f) => now(f.path) !== f.before).map((f) => f.path);
      const { commit, note } = await record(restored, `chore: put back the rules files from before an update\n\nAPAD's Undo of the update of ${last?.at}; only these files: ${restored.join(", ")}`, (f) => now(f) === was(f));
      const ch = playbookFor(dir, this.o.pb()), plan = ch.pb ? await this.plan(dir, ch.pb, true) : null;
      const back = [...new Set([...(last?.back ?? []), ...restored])], hold = (r: ProjRec) => { if (ch.pb && plan?.items) r.hold = { version: historyOf(ch.pb), keys: changeKeys(plan) }; };
      if (errs.length) { // not undone: what went back is committed and held, and Undo stays offered for the rest
        console.error(`rules update: undo in ${dir}: ${errs.map((x) => `${x.path}: ${x.why}`).join("; ")}`);
        end(note, (r) => { if (restored.length && r.last?.backup === q.backup) { r.last.back = back; hold(r); } });
        this.noRight(dir, errs.map((x) => x.why).join("\n"), errs.map((x) => x.path));
        return { state: "failed", sentence: `APAD could not put back ${listNames(errs.map((x) => x.path))} of ${name}'s rules files${back.length ? " (the others are back as they were)" : "; nothing was changed"}: ${undoWhy(errs[0].why, errs[0].path)}` };
      }
      end(note, (r) => { if (r.last?.backup === q.backup) { r.last.undone = { at: r.last.undone?.at ?? new Date().toISOString(), restored: back, left, commit, note }; delete r.last.back; } hold(r); });
      return { state: "undone", restored: back, left };
    }

    const inst = man.files.find((f) => f.path === q.instr && f.existed);
    for (const f of man.files) if (f.after === null && now(f.path) !== f.before && hookAdded(readB(at(f.path)), f.existed ? saved(f.path) : null)) f.after = now(f.path);
    if (inst && now(inst.path) === q.fixed) inst.after = q.fixed!;
    const of = (f: Manifest["files"][number]) => { const n = now(f.path); return n === f.before ? "before" : n === f.after ? "ours" : "user"; };
    const ours = () => man!.files.filter((f) => of(f) === "ours");
    const cut = ran ? ran.code !== 0 && ran.code !== 1 : true;
    /** only some files written: these go back, so the instruction file is not put right first */
    const part = cut && man.files.some((f) => of(f) === "before" && (f.after === null || f.after !== f.before)); // after null: the hook file, its bytes named only once written
    let misfit = false;
    if (!part && inst && inst.after !== q.fixed && now(inst.path) === inst.after && inst.after !== inst.before) {
      const want = inst.before === q.have && saved(inst.path) ? keepOwnLines(saved(inst.path)!, readB(at(inst.path))!, q.items.filter((i) => i.path === q.instr), q.take) : null;
      if (!want) misfit = true; // the file changed between the plan and the tool's own reading of it: put back, then anew
      else if (sha(want) !== inst.after) {
        own((r) => { r.pending!.fixed = sha(want); });
        if (now(inst.path) === inst.after) writeOver(at(inst.path), want);
        cutAt("own-lines");
        inst.after = sha(want);
      }
    }
    if (misfit || part) {
      const done = await inHead(ours().map((f) => f.path));
      man.files = man.files.filter((f) => !done.has(f.path)); saveManifest(q.backup, man);
      if (ours().length) {
        const u = await tool(pb, dir, ["--undo", q.backup], limit(120_000)), errs = toolErrors(u.out).filter((x) => ours().some((f) => f.path === x.path));
        if (u.noPython || u.code === 3) return stop("stopped", null);
        if ((u.code !== 0 && u.code !== 1) || errs.length) { // APAD's own half-made change: kept as such and tried again while that can work
          console.error(`rules update: put back in ${dir}: ${errs.map((x) => `${x.path}: ${x.why}`).join("; ") || verdictOf(u.out) || u.err.trim().split("\n").pop()}`);
          if (u.code !== ENDED && !(errs.length && errs.every((x) => !/copy in the backup/.test(x.why)))) clear();
          this.noRight(dir, errs.map((x) => x.why).join("\n") || `${u.out}\n${u.err}`, (errs.length ? errs : ours()).map((x) => x.path));
          return { state: "failed", sentence: `${STOPPED(name)} APAD could not put ${errs.length ? listNames(errs.map((x) => x.path)) : "its files"} back: ${failWhy(errs[0]?.why ?? `${u.out}\n${u.err}`, errs[0]?.path)} The files as they were are in ${q.backup}.` };
        }
      }
      own((r) => { delete r.pending; if (!misfit) r.stops = { hash: q.planHash, n: (r.stops?.hash === q.planHash ? r.stops.n : 0) + 1 }; });
      return { state: "back", misfit };
    }
    man.files = man.files.filter((f) => of(f) !== "before"); // a file the tool could not write is not part of this update
    if (!ours().length) { clear(); if (!man.files.length) drop(); return { state: "done", files: [] }; }
    saveManifest(q.backup, man);
    for (const f of ours()) { const d = join(`${q.backup}.after`, ...f.path.split("/")); try { mkdirSync(dirname(d), { recursive: true }); copyFileSync(at(f.path), d); } catch {} } // for "what changed"
    const files: FileChange[] = man.files.map((f) => { // what was done to it: the items written, not those with nothing to do
      const taken = (i: Item) => q.take.includes(i.id), its = q.items.filter((i) => i.path === f.path && ((CHANGE.has(i.action) && !i.dirty) || taken(i)));
      return { path: f.path, action: f.existed ? "update" : "add", existed: f.existed, before: f.before, after: f.after,
        reason: its.map((i) => (taken(i) ? "you chose the new text of a line" : i.reason)).join("; "), changes: its.length, taken: its.filter(taken).length };
    });
    const paths = ours().map((f) => f.path);
    const { commit, note } = await record(paths, `chore: update the playbook rules files\n\nUpdated by APAD (${q.how === "automatic" ? "automatic update" : "the user's choice"}) with the playbook's bin/update-project; only these files: ${paths.join(", ")}`, (f) => { const x = man!.files.find((y) => y.path === f); return !!x && of(x) === "ours"; });
    const branch = commit ? (await git(dir, ["symbolic-ref", "--short", "-q", "HEAD"])).out.trim() || null : null;
    const pathNote = isGit ? await this.pathNote(dir, man.files.filter((f) => { const v = pointerOf(dir)?.value; return !!v && !!readB(at(f.path))?.includes(v) && !(f.existed && saved(f.path)?.includes(v)); }).map((f) => f.path), false) : null;
    end(note, (r) => { r.last = { at: q.at, how: q.how, backup: q.backup, files, commit, note, branch, pathNote, planHash: q.planHash }; delete r.hold; delete r.stops; });
    this.prune(dirname(q.backup), q.backup);
    return { state: "done", files };
  }

  /** Files that (will) name the playbook's folder of this computer in a repository that has a server copy: said in one
   *  sentence (a playbook inside the project is named by a relative path, which holds everywhere). Null: nothing to say. */
  private async pathNote(dir: string, files: string[], will: boolean, value = pointerOf(dir)?.value): Promise<string | null> {
    if (!value || !files.length || !(isAbsolute(value) || value.startsWith("~")) || !(await git(dir, ["config", "--get-regexp", "^remote\\..*\\.url$"])).out.trim()) return null;
    const ign = new Set((await git(dir, ["check-ignore", "--", ...files])).out.split("\n")), f = files.filter((x) => !ign.has(x));
    return f.length ? `${listNames(f)} ${will ? "will name" : f.length === 1 ? "names" : "name"} the folder of APAD's rules on this computer (${value}). This project has a copy on a git server, so others who get it see that path; on their computers it leads nowhere until an APAD there puts in its own.` : null;
  }

  /** What stops APAD from writing now, or null: what it is, what the user can do, what APAD does. */
  private async cannotWrite(p: Proj, plan: Plan): Promise<{ cause: Cause; say: string; auto: string; hand: string } | null> {
    const s = this.o.busy?.(p.path);
    if (s) return { cause: "turn", say: `A session in ${p.name}${s === p.name ? "" : ` (${s})`} is in the middle of a turn.`, auto: `${follow("auto", "it has finished")} Nothing to do here.`, hand: "Try again when it has finished." };
    if (plan.git && !(await hasIdentity(p.path))) return { cause: "identity", say: NO_ID, auto: "APAD tries again by itself once they are set.", hand: "Then try again." };
    return null;
  }

  /** The tool's plan → what the page shows. */
  private judge(p: Proj, pb: string, plan: Plan): Entry {
    const rec = this.record(p.path);
    const e: Entry = { ...this.blank(p), state: "up-to-date", consequence: plan.consequence ?? null, hash: plan.plan_hash ?? null, checkedAt: this.cache.get(p.path)?.at ?? new Date().toISOString(), playbook: pb };
    if (plan.state === "error") {
      if (/not set up with the playbook/.test(plan.error ?? "")) return { ...e, state: "not-set-up" };
      if (plan.noPython) return { ...e, state: "error", cause: "python", sentence: plan.error! };
      const w = checkWhy(p, plan.error ?? "");
      if (w.cause === "tool" || w.cause === "git-read") console.error(`rules update: check of ${p.path}: ${plan.error}`);
      return { ...e, state: "error", cause: w.cause, sentence: `APAD could not check ${p.name}'s rules files: ${w.why}`, ...(w.cause === "git-read" && { fix: GIT_FIX }), ...(w.wrong && { fix: RULES_FIX, wrong: w.wrong }) };
    }
    const items = plan.items ?? [];
    const pre = items.filter((i) => i.kind === "precondition");
    const asked = (i: Item) => i.action === "choice" && rec.kept?.[i.id] !== sha(i.yours ?? ""); // not one the user has kept already
    const dirty = [...new Set(items.filter((i) => i.dirty && (CHANGE.has(i.action) || asked(i))).map((i) => i.path))];
    // APAD's own change whose commit has to wait is never called the user's
    const q = rec.pending, man = q && manifestOf(q.backup), mine = new Set((man?.files ?? []).filter((f) => { const b = readB(join(p.path, ...f.path.split("/"))); return (b ? sha(b) : null) === (q!.kind === "undo" ? f.before : f.after); }).map((f) => f.path));
    const waitFiles = dirty.filter((f) => !mine.has(f));
    const choices = items.filter((i) => i.action === "choice" && !i.dirty);
    const open = choices.filter(asked);
    const forYou = items.filter((i) => i.action === "keep" && i.for_you && i.kind !== "precondition");
    const n = open.length + forYou.length, keys = changeKeys(plan);
    e.counts = { change: items.filter(isChange).length, choice: n, kept: items.filter((i) => i.action === "keep" && !i.for_you).length + choices.length - open.length, waiting: waitFiles.length };
    e.held = typeof rec.hold === "object" && keys.length > 0 && rec.hold.version === historyOf(pb) && keys.every((k) => rec.hold!.keys.includes(k));
    e.unsaved = waitFiles;
    const by: By = e.held ? "held" : this.auto() ? "auto" : "off", wait = (cause: Cause, sentence: string): Entry => ({ ...e, state: "waiting", cause, sentence });
    if (pre.length) {
      const op = gitOperation(p.path);
      if (op) return { ...wait("git", opWait(op, p.name, by)), fix: GIT_FIX };
      if (pre.some((i) => i.id === "precondition#lock")) return wait("lock", LOCK_WAIT);
      return { ...e, state: "error", cause: "link", sentence: `APAD could not check ${p.name}'s rules files: its folder agent/.update-backup is a link, and APAD keeps no backup through a link. Delete that link, then press Check again.` };
    }
    if (waitFiles.length) {
      const one = waitFiles.length === 1, its = one ? "that change is" : "those changes are", due = items.some((i) => CHANGE.has(i.action));
      return wait("unsaved", `${listNames(waitFiles)} in ${p.name} ${one ? "has a change that is" : "have changes that are"} not saved to the project's history yet, so APAD leaves ${one ? "it" : "them"} alone. ${!due ? `A line of APAD's rules that you changed needs your choice once ${its} saved or taken back.` : by === "held" ? "You undid this update, so APAD leaves it to you: save the change first, then press Update rules."
        : by === "off" ? "Automatic updating is off: save the change first, then press Update rules." : `The update follows by itself once ${its} saved or taken back.`}`);
    }
    if (q && (dirty.length || ((e.counts.change || n) && !e.held))) return wait("history", `APAD could not save its own change to ${p.name}'s rules files in the project's history yet${/in use by another git/.test((q.kind === "undo" ? rec.last?.undone?.note : rec.last?.note) ?? "") ? ": another git program is using the project" : ""}. It tries again by itself; nothing you wrote is affected.`);
    if (n) { e.state = "needs-you"; e.sentence = n === 1 ? "One line or file you changed needs your choice." : `${n} lines or files you changed need your choice.`; }
    else if (e.counts.change) e.state = "can-update";
    if (e.held && e.state === "can-update") e.sentence = "Not redone after your Undo: APAD does not make this update again by itself; Update rules does it now.";
    if (e.state === "up-to-date") e.consequence = null;
    const f = this.failed.get(p.path);
    if (f && f.hash === plan.plan_hash && e.state === "can-update") return { ...e, state: "error", cause: "update", sentence: f.sentence };
    return e;
  }

  /** The plan grouped for the one dialog: will change / kept as you wrote it / needs your choice. */
  async view(p: Proj): Promise<{ entry: Entry; groups: Record<"change" | "kept" | "choice", (Item & { kept: boolean })[]>; pathNote: string | null }> {
    let entry = this.entries.get(p.path) ?? await this.refresh(p, { auto: false });
    const ch = playbookFor(p.path, this.o.pb());
    if (!ch.pb) return { entry, groups: { change: [], kept: [], choice: [] }, pathNote: null };
    // the state and the plan of one moment: an update may have ended, or a file changed, while this waited
    const plan = await this.serial(p.path, async () => { const x = await this.plan(p.path, ch.pb!, false); entry = this.entries.get(p.path) ?? entry; if (entry.hash && x.plan_hash && entry.hash !== x.plan_hash) entry = this.publish(this.judge(p, ch.pb!, x)); return x; });
    const rec = this.record(p.path);
    const items = (plan.items ?? []).filter((i) => i.action !== "same" && i.kind !== "precondition").map((i) => ({ id: i.id, path: i.path, kind: i.kind, action: i.action, level: i.level,
      reason: i.reason, safe: i.safe, for_you: i.for_you, dirty: i.dirty, line: i.line, new: i.new, yours: i.yours, loses: i.loses, stalePath: i.stalePath ?? null, removed: i.removed, suggested: i.suggested ?? [],
      kept: i.action === "choice" && rec.kept?.[i.id] === sha(i.yours ?? "") }));
    // files that will name the playbook's folder (its own line; the notes files whose template names it)
    const line = items.find((i) => i.id.endsWith("#playbook-defaults") && CHANGE.has(i.action))?.new, at = line ? pathIn(line) : pointerOf(p.path)?.value ?? (real(ch.pb) ?? ch.pb).split(sep).join("/");
    const names = (i: Item) => (i.new ?? "").includes(at) || (i.kind === "file" && i.action === "add" && !!readB(join(ch.pb!, "templates", "project", ...i.path.split("/")))?.includes("{{PLAYBOOK}}"));
    const will = [...new Set(items.filter((i) => CHANGE.has(i.action) && !i.dirty && names(i) && !readB(join(p.path, ...i.path.split("/")))?.includes(at)).map((i) => i.path))];
    return { entry, pathNote: plan.git ? await this.serial(p.path, () => this.pathNote(p.path, will, true, at)) : null, groups: {
      change: items.filter((i) => CHANGE.has(i.action)),
      kept: items.filter((i) => (i.action === "keep" && !i.for_you) || (i.action === "choice" && i.kept)),
      choice: items.filter((i) => (i.action === "choice" && !i.kept) || (i.action === "keep" && i.for_you)),
    } };
  }

  /** The user's Update in the dialog: the plan they saw (`hash`) and the choices they took (`take`); each other choice
   *  is kept as they wrote it and not asked again while that line stays the same. */
  apply(p: Proj, hash: string, take: string[]): Promise<{ ok: true; entry: Entry } | { changed: true; entry: Entry } | { error: string; status: number; fix?: string }> {
    return this.serial(p.path, async () => {
      const ch = playbookFor(p.path, this.o.pb());
      if (!ch.pb) return { error: "APAD does not update this project's rules files: it uses other rules.", status: 409 };
      const s = await this.settle(p.path, ch.pb);
      if (s.state === "wait") return { error: s.hand, status: 409 };
      if (s.state === "failed") return { error: s.sentence, status: 500 };
      this.failed.delete(p.path);
      const plan = await this.plan(p.path, ch.pb, true);
      const j = this.judge(p, ch.pb, plan);
      if (plan.state === "error") return { error: j.sentence ?? "APAD could not check this project.", status: 409, fix: j.fix };
      if (plan.plan_hash !== hash) return { changed: true as const, entry: this.publish(j) };
      const items = plan.items ?? [], choices = items.filter((i) => i.action === "choice" && !i.dirty);
      const bad = take.filter((t) => !choices.some((c) => c.id === t));
      if (bad.length) return { error: `Not a choice of this update: ${bad.join(", ")}.`, status: 400 };
      if (j.state === "waiting" || j.state === "error") return { error: j.sentence!, status: 409, fix: j.fix };
      const writes = items.some(isChange) || take.length > 0;
      const why = writes ? await this.cannotWrite(p, plan) : null;
      if (why) return { error: `${why.say} ${why.hand}`, status: 409 };
      if (writes) {
        const a = await this.applyNow(p.path, ch.pb, plan, { safe: false, how: "chosen", hash, take });
        if ("changed" in a) return { changed: true as const, entry: this.publish(this.judge(p, ch.pb, await this.plan(p.path, ch.pb, true))) };
        if ("waiting" in a) return { error: a.hand, status: 409, ...(a.cause === "git" && { fix: GIT_FIX }) };
        if ("error" in a) return { error: a.error, status: 500, ...this.rightsFix(p.path) };
        if (a.failed) { const e = this.judge(p, ch.pb, await this.plan(p.path, ch.pb, true)); this.publish(e); return { error: a.failed, status: 500, ...this.rightsFix(p.path) }; }
      }
      this.setRec(p.path, (r) => { const k = { ...(r.kept ?? {}) }; for (const c of choices) { if (take.includes(c.id)) delete k[c.id]; else k[c.id] = sha(c.yours ?? ""); } r.kept = k; delete r.hold; });
      return { ok: true as const, entry: this.publish(this.judge(p, ch.pb, await this.plan(p.path, ch.pb, true))) };
    }).then((r) => { this.later(p, this.entries.get(p.path) ?? this.blank(p)); return r; });
  }

  /** "Save my change" (D124 (k)): one commit on the current branch of exactly `files`, the files the project waits for as
   *  the page showed them, each as it is on disk; everything else staged or changed stays as it is, nothing is pushed.
   *  Then the waiting update follows at once (with automatic updating on, and not after an Undo). */
  save(p: Proj, files: string[]): Promise<{ ok: true; saved: { files: string[]; branch: string }; entry: Entry } | { changed: true; entry: Entry } | { error: string; status: number; cause?: "identity"; fix?: string }> {
    return this.serial(p.path, async () => {
      const no = (why: string, fix?: string): { error: string; status: number; fix?: string } => ({ error: `Your change was not saved: ${why}`, status: 409, ...(fix && { fix }) });
      const ch = playbookFor(p.path, this.o.pb()); if (!ch.pb) return no("APAD does not update this project's rules files, so there is nothing it waits for.");
      const s = await this.settle(p.path, ch.pb); if (s.state === "wait") return no(s.hand.replace(/^An/, "an")); if (s.state === "failed") return { error: s.sentence, status: 500 };
      const op = gitOperation(p.path); if (op) return no(`${p.name} is ${halfWay(op)}. Finish that, then save.`, GIT_FIX);
      const j = this.judge(p, ch.pb, await this.plan(p.path, ch.pb, true));
      if (j.state === "waiting" && j.cause === "lock") return no("another update of this project's rules files is running. Try again in a minute.");
      if (!j.unsaved.length || [...j.unsaved].sort().join("\n") !== [...new Set(files)].sort().join("\n")) return { changed: true as const, entry: this.publish(j) };
      const names = listNames(j.unsaved), top = ["--", ...j.unsaved];
      const branch = (await git(p.path, ["symbolic-ref", "--short", "-q", "HEAD"])).out.trim();
      if (!branch) return no(`${p.name} is showing an earlier state of the project. A change saved now would not become part of the newest one.`, GIT_FIX);
      if ((await git(p.path, ["ls-files", "-u", ...top])).out.trim()) return no(`${names} still ${j.unsaved.length === 1 ? "holds" : "hold"} two versions of the same lines, from putting two versions together.`, GIT_FIX);
      if (this.o.busy?.(p.path)) return no(`a session in ${p.name} is in the middle of a turn and may still be changing files. Try again when it has finished.`);
      if (!(await hasIdentity(p.path))) return { ...no("git has no name and e-mail on this computer yet. Set them once in Check APAD (Set name and e-mail…), then save your change."), cause: "identity" as const };
      const c = await commitPaths(p.path, j.unsaved, `chore: save changes to ${names}\n\nSaved from APAD at the user's request (Save my change); only: ${j.unsaved.join(", ")}`, this.scratch, true);
      if (!c.commit && !c.same) return { error: (c.note ?? "Your change was not saved: git made no commit.").replace(/git program\.$/, "git program. Try again in a moment."), status: 409 };
      return { ok: true as const, saved: { files: j.unsaved, branch: (await git(p.path, ["symbolic-ref", "--short", "-q", "HEAD"])).out.trim() || branch }, entry: await this.refreshNow(p, { force: true, auto: this.auto() }).catch((e) => this.threw(p, e)) };
    }).then((r) => { this.later(p, this.entries.get(p.path) ?? this.blank(p)); return r; });
  }

  /** The tool's apply with a new backup folder; written down first, ended by `settle`. */
  private applyNow(...a: Parameters<ProjectUpdates["applyIt"]>): Promise<ApplyResult> { this.running.add(a[0]); return this.applyIt(...a).finally(() => this.running.delete(a[0])); }
  private async applyIt(...a: Parameters<ProjectUpdates["applied"]>): Promise<ApplyResult> { const updateFlow = flow("rules-update"); a[4] = updateFlow; let how: How = "failed"; try { const r = await this.applied(...a); how = "files" in r ? "done" : "error" in r ? "failed" : "same"; return r; } finally { updateFlow.end(how); } }
  private async applied(dir: string, pb: string, plan: Plan, o: { safe: boolean; how: "automatic" | "chosen"; hash?: string; take?: string[] }, updateFlow?: Flow): Promise<ApplyResult> {
    const root = join(this.o.backups, slugOf(dir)), name = basename(dir), take = o.take ?? [];
    let bdir = join(root, stampNow());
    for (let n = 2; existsSync(bdir); n++) bdir = join(root, `${stampNow()}-${n}`);
    mkdirSync(root, { recursive: true, mode: 0o700 });
    this.denied.delete(dir); const instr = plan.instruction_file ?? null, its = plan.items ?? [];
    // the last look before the first change: checking took a while (no await between here and the claim)
    if (o.how === "automatic" && !this.may(dir)) return { changed: true };
    if (this.o.busy?.(dir)) return { waiting: `A session in ${name} is in the middle of a turn. ${follow("auto", "it has finished")} Nothing to do here.`, hand: turnHand(name), cause: "turn" };
    if (!this.claim(dir, { kind: "update", backup: bdir, at: new Date().toISOString(), pid: process.pid, how: o.how, take, planHash: plan.plan_hash ?? "", instr, have: its.find((i) => i.path === instr && i.have)?.have ?? null,
      items: its.filter((i) => (CHANGE.has(i.action) && (i.safe || !o.safe)) || take.includes(i.id) || (i.path === instr && i.kind !== "precondition")) })) return { waiting: LOCK_WAIT, hand: LOCK_HAND, cause: "history" }; // another update, or its commit still to be made
    updateFlow?.step("apply"); const r = await tool(pb, dir, ["--apply", ...(o.safe ? ["--safe"] : []), ...(o.hash ? ["--plan-hash", o.hash] : []), ...take.flatMap((t) => ["--take", t]), "--backup", bdir], 120_000);
    if (r.noPython || r.code === 3) {
      this.setRec(dir, (x) => { delete x.pending; }); rmSync(bdir, { recursive: true, force: true });
      if (r.noPython) return { error: noPython() };
      if (/plan changed/.test(verdictOf(r.out))) return { changed: true };
      const op = gitOperation(dir); return op ? { waiting: opWait(op, name, "auto"), hand: `${name} is ${halfWay(op)}. Finish that first.`, cause: "git" } : { waiting: LOCK_WAIT, hand: LOCK_HAND, cause: "lock" };
    }
    cutAt("written");
    const raw = `${r.out}\n${r.err}`, stopped = r.code !== 0 && r.code !== 1;
    if (stopped) console.error(`rules update: ${dir}: ${verdictOf(r.out) || r.err.trim().split("\n").pop() || `exit ${r.code}`}`);
    updateFlow?.step("settle"); const s = await this.settle(dir, pb, r);
    if (s.state === "wait") return { waiting: s.sentence, hand: s.hand, cause: s.cause };
    if (s.state === "failed") return { error: s.sentence };
    if (stopped) this.noRight(dir, raw, its.filter((i) => CHANGE.has(i.action)).map((i) => i.path));
    if (s.state === "back") return s.misfit ? { changed: true } : { error: `${STOPPED(name)} APAD put the files back as they were. The cause: ${failWhy(raw)}` };
    if (stopped && !(s.state === "done" && s.files.length)) return { error: `APAD could not update ${name}'s rules files, and nothing was changed: ${failWhy(raw)}` };
    const bad = toolErrors(r.out).filter((x) => !/bytes changed since/.test(x.why));
    if (bad.length) this.noRight(dir, bad.map((x) => x.why).join("\n"), bad.map((x) => x.path));
    return { files: s.state === "done" ? s.files : [], failed: bad.length ? `APAD could not update ${listNames(bad.map((x) => x.path))} in ${name}: ${failWhy(bad[0].why, bad[0].path)}` : null };
  }
  /** The five newest backups of a project stay, with their copies of what was written. */
  private prune(root: string, newest: string) {
    let names: string[] = []; try { names = readdirSync(root).filter((n) => /^\d{8}T\d{6}Z(-\d+)?$/.test(n)).sort(); } catch {}
    for (const n of names.slice(0, Math.max(0, names.length - 5))) { const d = join(root, n); if (samePath(d, newest)) continue; rmSync(d, { recursive: true, force: true }); rmSync(`${d}.after`, { recursive: true, force: true }); }
  }

  /** Undo the newest update of `dir`: the tool puts back each file still as the update wrote it (a file changed since
   *  stays and is named); in git one new commit records that (no history is rewritten). APAD then does not make the
   *  same update again by itself. `at`: the time of the update the person was shown; another one is never undone in its
   *  place, and while one runs the answer is no at once (it would only wait for it, to undo that one). */
  async undo(p: Proj, at?: string): Promise<{ ok: true; restored: string[]; left: string[]; entry: Entry } | { error: string; status: number; fix?: string }> {
    if (at !== undefined && this.running.has(p.path)) return { error: `${p.name}'s rules files are being updated right now, so nothing was put back.`, status: 409 };
    return this.serial(p.path, async () => {
      const ch = playbookFor(p.path, this.o.pb()), pb = ch.pb ?? this.o.pb(), isGit = gitDir(p.path) !== null;
      const was = await this.settle(p.path, pb);
      if (was.state === "wait") return { error: was.hand, status: 409 };
      if (was.state === "failed") return { error: was.sentence, status: 500, ...this.rightsFix(p.path) };
      const last = this.record(p.path).last;
      if (!last || last.undone) return { error: "There is no update of this project's rules files to undo.", status: 409 };
      if (at !== undefined && last.at !== at) return { error: `${p.name}'s rules files were updated again since this was shown, so nothing was put back.`, status: 409 };
      const man = manifestOf(last.backup);
      if (!man) return { error: "The backup of that update is gone, so it cannot be undone.", status: 409 };
      if (isGit) {
        const op = gitOperation(p.path); if (op) return { error: `This project is ${halfWay(op)}. Finish that, then undo.`, status: 409, fix: GIT_FIX };
        const staged = await this.staged(p.path, last);
        if (staged.length) return { error: `${listNames(staged)} ${staged.length === 1 ? "has a change that was" : "have changes that were"} picked for saving and not saved yet, and the undo would mix ${staged.length === 1 ? "it" : "them"} with its own.`, status: 409, fix: GIT_FIX };
        if (!(await hasIdentity(p.path))) return { error: NO_ID, status: 409 };
      }
      const now = (rel: string) => { const b = readB(join(p.path, ...rel.split("/"))); return b ? sha(b) : null; };
      if (this.o.busy?.(p.path)) return { error: turnHand(basename(p.path)), status: 409 }; // as an update: the last look before the first change
      if (!this.claim(p.path, { kind: "undo", backup: last.backup, at: new Date().toISOString(), pid: process.pid, how: last.how, take: [], planHash: last.planHash, instr: null, have: null, items: [],
        pre: man.files.filter((f) => f.after !== f.before && now(f.path) === f.after).map((f) => f.path) }, (r) => r.last?.backup === last.backup && !r.last.undone)) return { error: LOCK_HAND, status: 409 };
      this.denied.delete(p.path); const s = await this.settle(p.path, pb, { code: 0, out: "", err: "" });
      if (s.state === "wait") return { error: s.hand, status: 409 };
      if (s.state === "failed" && ch.pb) this.publish(this.judge(p, ch.pb, await this.plan(p.path, ch.pb, true)));
      if (s.state !== "undone") return { error: s.state === "failed" ? s.sentence : "APAD could not undo that update; nothing was put back. Press Check again, then try again.", status: 500, ...(s.state === "failed" && this.rightsFix(p.path)) };
      const entry = this.publish(ch.pb ? this.judge(p, ch.pb, await this.plan(p.path, ch.pb, false)) : { ...(this.entries.get(p.path) ?? this.blank(p)), last: this.record(p.path).last ?? null });
      return { ok: true as const, restored: s.restored, left: s.left, entry };
    }).then((r) => { this.later(p, this.entries.get(p.path) ?? this.blank(p)); return r; });
  }

  /** The files of an update that have staged changes: its Undo waits for them. */
  private staged = async (dir: string, last: LastUpdate) => (last.files.length ? zOut((await git(dir, ["diff", "--cached", "--name-only", "-z", "--relative", "--", ...last.files.map((f) => f.path)])).out) : []);
  /** The same for the newest update that can be undone. */
  async undoHeld(dir: string): Promise<string[]> { const last = this.record(dir).last; return last && !last.undone && gitDir(dir) ? this.staged(dir, last) : []; }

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
  /** Is `dir` set up with the playbook (so first adoption is not for it)? The tool's answer; without Python its rule's
   *  evidence. `why`: it could not be told (the instruction file cannot be read, git or the tool fails), in words for the
   *  one who adds the project; then neither an update nor a first set-up is started. */
  async setUp(dir: string): Promise<{ setUp: boolean; why?: string }> {
    if (!maybeSetUp(dir)) return { setUp: false };
    const ch = playbookFor(dir, this.o.pb()), p = { name: basename(dir), path: dir };
    if (!ch.pb) return { setUp: true }; // it names a playbook of its own
    const plan = await this.serial(dir, () => this.plan(dir, ch.pb!, true));
    if (plan.noPython) return { setUp: setUpHint(dir) };
    if (plan.state !== "error") return { setUp: true };
    if (/not set up with the playbook/.test(plan.error ?? "")) return { setUp: false };
    console.error(`rules update: is ${dir} set up: ${plan.error}`);
    const w = checkWhy(p, plan.error ?? ""), why = `${w.why}${w.hand ? ` ${w.hand}` : ""}`.replace(/press Check again/g, "add the project again").replace(/Press Check again/g, "Add the project again");
    return { setUp: false, why: `APAD could not tell whether ${p.name} is set up with the playbook: ${why}${/add the project again/i.test(why) ? "" : " Add the project again once that is put right."}` };
  }
}
