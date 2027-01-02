// Sessions: one PTY (Bun.spawn({terminal})) per session, raw bytes fanned out to WS viewers,
// with a scrollback ring replayed on (re)attach. Sessions outlive their viewers.
// M2: metadata persisted in PERSONAL/state/sessions.json, final screens in PERSONAL/state/screens/<id>.bin, so ended
// and interrupted (server restart / ./apad stop) sessions stay viewable and resumable.
import { TASKS } from "./tasks";
import { playbookDir } from "./playbook";
import type { ServerWebSocket } from "bun";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { constants as osConstants, homedir, hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { workDir, killTreeAsync, writeAtomic, ResizeSpare, startable, WIN } from "./os";
import { fromError, logFault, noteFault, plainFault } from "./faults";
import { limit, testSwitch } from "./testswitch";
import { apadPython } from "./python";
import type { Config } from "./config";
import { APAD_DIR, splitCommand } from "./config";
import { checkWrite, ensureWork, isApadFolder } from "./layout";
import { OPENING, openingOf, refusedOf, REFUSES, type Away } from "./away";
import { OWN_TASK, type Others } from "./say";
import { inside, key, permPath, plainText, real, samePath } from "./paths";

export const HELPER_OPENING = "Hi! Please help me set up APAD (the setup helper flow).";
// The helper never sees the raw config (it may hold secrets): it reads a redacted view and changes non-secret
// values through `./apad config set` (which refuses secret keys). Reading/editing the file itself is denied.
// D60: the helper works in PERSONAL/work (its `./apad` is a shim there) and reads the example through `config example`
export const HELPER_TOOLS = ["Bash(./apad config example)", "Bash(./apad config show)", "Bash(./apad config set *)",
  "Bash(./apad check-config)", "Bash(./apad doctor)"];
// D60: the settings live in PERSONAL/ (an old folder: in the APAD folder itself until they move) — both denied
export const HELPER_DENY = ["Read(./APAD.config.md)", "Edit(./APAD.config.md)", "Read(./PERSONAL/**)", "Edit(./PERSONAL/**)", "Bash(./apad config * --config*)", "Bash(cat *)", "Bash(grep *)", "Bash(head *)", "Bash(tail *)", "Bash(less *)", "Bash(more *)",
  // QG-06 defence in depth (not airtight): the obvious ways to print the environment
  "Bash(env)", "Bash(env *)", "Bash(printenv)", "Bash(printenv *)", "Bash(set)", "Bash(export)", "Bash(export -p)", "Bash(declare *)", "Bash(echo *)", "Bash(printf *)", "Bash(sed *)", "Bash(awk *)",
  "Read(/proc/**)", "Read(//proc/**)"];
/** R15: what the integration helper may never do — push, change remotes or git settings, reach the network, print
 *  the environment (defence in depth, like the setup helper's list). Project code is not pre-approved either: every
 *  other command asks the user in the session. */
export const INTEGRATE_DENY = ["Bash(git push)", "Bash(git push *)", "Bash(git remote *)", "Bash(git config *)", "Bash(git -c *)", "Bash(git -C *)", "Bash(git --git-dir*)", "Bash(git --work-tree*)", "Bash(git diff --no-index*)", "Bash(git submodule *)",
  "Bash(git reset --hard*)", "Bash(git clean *)", "Bash(git filter-branch *)", "Bash(git filter-repo *)", "Bash(gh *)", "Bash(curl *)", "Bash(wget *)", "WebFetch", "WebSearch",
  "Bash(env)", "Bash(env *)", "Bash(printenv)", "Bash(printenv *)", "Bash(set)", "Bash(export)", "Bash(export -p)", "Bash(declare *)", "Read(/proc/**)", "Read(//proc/**)"];
/** QJ-02/03: exact commands only, never a pattern — any free argument of git reads or writes files anywhere
 *  (`diff --no-index <file>`, `--output=<file>`, `commit -F <file>`, `--pathspec-from-file=<file>`), and the helper
 *  may meet instructions planted in a project. Everything else, also each commit, is asked of the user. */
const INTEGRATE_GIT = ["git status", "git status --short", "git status --porcelain", "git diff", "git diff --stat", "git diff --cached", "git diff --cached --stat", "git diff --staged", "git diff --staged --stat",
  "git log --oneline", "git log --oneline -5", "git log --oneline -10", "git log --oneline -20", "git log -1", "git log -1 --stat", "git log -5", "git show --stat", "git show --stat HEAD",
  "git branch", "git branch --show-current", "git branch -a", "git stash list", "git add -A"];
/** R15: pre-approved for the integration helper — reading the playbook, git's read commands, commits on the branch,
 *  and the playbook's own stamper and adoption check (native and forward-slash spellings of its path). */
export function integrateTools(pb: string, dir = "."): string[] {
  const forms = [...new Set([pb, pb.replace(/\\/g, "/")])], where = [...new Set([".", dir, dir.replace(/\\/g, "/")])]; // the project: `.` or its full path
  const check = ["", " --list", " --new", " --new --list"];
  return [`Read(${permPath(pb)}/**)`, ...INTEGRATE_GIT.map((c) => `Bash(${c})`),
    ...forms.flatMap((f) => [...["python3", "python", "py -3"].flatMap((py) => where.flatMap((w) => check.map((a) => `Bash(${py} ${f}/bin/adoption-check ${w}${a})`))), ...where.map((w) => `Bash(bash ${f}/bin/new-project ${w} --adopt)`)])];
}
/** D60: the rules that keep a Claude session out of the owner's personal files — of this APAD folder and of
 *  every other APAD folder it can reach (`<dir>` in Claude Code's rule form): PERSONAL/, and an old folder's root
 *  `state/` and `APAD.config.md*`. Passed twice: as `--disallowedTools` (the guard) and as `permissions.deny` in the
 *  injected `--settings` (a second net). */
export function personalDeny(dirs: string[]): string[] {
  const out: string[] = [];
  for (const d of dirs) { const p = permPath(d); out.push(`Read(${p}/PERSONAL/**)`, `Edit(${p}/PERSONAL/**)`,`Read(${p}/state/**)`, `Edit(${p}/state/**)`, `Read(${p}/APAD.config.md*)`, `Edit(${p}/APAD.config.md*)`); }
  return [...new Set(out)];
}
/** The one text when the guard cannot be passed to Claude Code. */
const ASKS_REFUSED = "This session was not started: the Claude command in your settings lets Claude Code work without asking, and this session has to ask before each step. Take --dangerously-skip-permissions out of the command (APAD menu → Settings), then press again.";
export const DENY_REFUSED = "This session was not started: this Claude Code cannot take the rule that keeps your PERSONAL folder out of its reach. APAD menu → Check APAD shows what to do.";
/** The owner's own `--append-system-prompt[-file] <value>` (or `=value`) options in the extra options, taken out to be
 *  merged with APAD's into one (Claude Code's Remote Control refuses two append options); `args` = as given. */
export interface OwnAppend { kind: "text" | "file"; value: string; args: string[] }
export function takeAppend(extra: string[]): { rest: string[]; own: OwnAppend[] } {
  const rest: string[] = [], own: OwnAppend[] = [];
  for (let i = 0; i < extra.length; i++) {
    const m = extra[i].match(/^--append-system-prompt(-file)?(?:=([\s\S]*))?$/);
    if (!m || (m[2] === undefined && i + 1 >= extra.length)) { rest.push(extra[i]); continue; } // no value: as given (Claude Code says why)
    const kind = m[1] ? "file" : "text";
    if (m[2] !== undefined) own.push({ kind, value: m[2], args: [extra[i]] });
    else { own.push({ kind, value: extra[i + 1], args: [extra[i], extra[i + 1]] }); i++; }
  }
  return { rest, own };
}
/** The owner's own `--disallowedTools` / `--disallowed-tools` values in the extra options, taken out to be merged into APAD's list. */
function takeDisallowed(extra: string[]): { rest: string[]; own: string[] } {
  const rest: string[] = [], own: string[] = [];
  for (let i = 0; i < extra.length; i++) {
    const [k, ...v] = extra[i].split("=");
    if (!DISALLOWED.test(k)) { rest.push(extra[i]); continue; }
    if (v.length) { own.push(v.join("=")); continue; }
    while (i + 1 < extra.length && !extra[i + 1].startsWith("-")) own.push(extra[++i]);
  }
  return { rest, own };
}
import { maskedRules, type Masked } from "./masked";
import { DISALLOWED, optionsOnly, SESSION_FLAGS, type Words } from "./options";
import { isEarlierSession, titleIn, TITLE_TAIL, transcriptPath } from "./projects";
import { shownTitle } from "./hide";
import { direct } from "./hookcommand";
import { artifactHookCommand, claudeDir, cutoffHookCommand, doneHookCommand, GUARD_MATCHER, statusLineSettings, TOOL_MATCHER, turnHookCommand, limitReset, notesStartCommand, reportGuardCommand, type UsageStore } from "./usage";
import { HOOK_S, START_EVENTS } from "./notes-start";
import { act, flow, waiting, type Flow } from "./recorder";
import { askInstructions } from "./report-ask";
import type { NotesAt } from "./notes-portal";
import { cut, endOf, HOOKS_MS, limitOf, mayBeLimit, noSummaries, TURN_EVENTS, turnText, type Limit, type Turn } from "./turnmark";

export interface ViewerData { kind: "term" | "events"; sessionId: string; nudgePending: boolean; /** what this connection is to the recorder (D123 p) */ flow?: Flow; /** events: the project whose work the page shows */ work?: string }
type Viewer = ServerWebSocket<ViewerData>;

const MAX_VIEWER_BUFFER = 8 * 1024 * 1024; // drop a viewer that stops reading
const CLAMP = (n: unknown, lo: number, hi: number, d: number) =>
  typeof n === "number" && Number.isFinite(n) && n >= 1 ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
// sane terminal size range (QA-07): nonsense (missing, <1, NaN) = default/unchanged, extremes clamped
export const COLS = [10, 500] as const, ROWS = [4, 300] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Variables that identify a *parent* Claude Code session; a child must not inherit them
// (APAD may itself be started from inside a claude session).
const PARENT_SESSION_VAR = /^(CLAUDECODE|CLAUDE_PID|AI_AGENT|CLAUDE_EFFORT|CLAUDE_CODE_(ENTRYPOINT|EXECPATH|SSE_PORT|CHILD_SESSION|SESSION_\w+|MESSAGING_\w+|BRIDGE_\w+))$/;

/** D69: which running sessions make "Stop APAD?" ask first — conversations (they can be resumed), not APAD's own
 *  tasks (Claude HUD install on a folder's first start, installs, updates: not resumable, re-run when needed). */
export function asksBeforeStop(m: { mode: string }): boolean { return m.mode !== "task"; }

export function childEnv(cfg: Config, cwd?: string): Record<string, string> {
  const env: Record<string, string> = {};
  // Windows: variable names are case-insensitive (Path / PATH) — every rule below matches them that way
  const norm = (k: string) => (WIN ? k.toUpperCase() : k);
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !PARENT_SESSION_VAR.test(norm(k))) env[k] = v;
  }
  const del = (name: string) => { for (const k of Object.keys(env)) if (norm(k) === name) delete env[k]; };
  del("OLDPWD"); // the launcher's, meaningless in the project (QA-10)
  if (cwd) env.PWD = cwd;
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  // Credentials come from the settings (PERSONAL/APAD.config.md) only: an inherited API key / auth token / OAuth token in the server's
  // own environment never reaches a session (it would silently change who pays, or whose plan is used).
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"]) del(k);
  del("PLAYBOOK_REVIEW_SIGNIN_TOKEN");
  if (cfg.apiKey) env.ANTHROPIC_API_KEY = cfg.apiKey;
  else if (cfg.oauthToken) env.CLAUDE_CODE_OAUTH_TOKEN = cfg.oauthToken; // portable subscription sign-in
  if (cfg.configDir) { del("CLAUDE_CONFIG_DIR"); env.CLAUDE_CONFIG_DIR = cfg.configDir; }
  { // E2E-11: Claude Code's official installer puts it in <home>/.local/bin, often not on PATH (Windows always says so):
    // appended (the user's own order wins), looked up now — an install made while APAD runs is reached at once
    const pk = Object.keys(env).find((k) => norm(k) === "PATH") ?? (WIN ? "Path" : "PATH"), sep = WIN ? ";" : ":";
    const ub = join(env.USERPROFILE || env.HOME || homedir(), ".local", "bin"), parts = (env[pk] ?? "").split(sep);
    const same = (p: string) => WIN ? p.toLowerCase().replace(/\\$/, "") === ub.toLowerCase() : p.replace(/\/$/, "") === ub;
    if (existsSync(ub) && !parts.some(same)) env[pk] = [...parts.filter(Boolean), ub].join(sep);
    // E2E-22 / D105: the Python APAD installed for the user (both systems) — sessions run the playbook's tools with it;
    // appended, so a system Python on the user's own PATH wins
    const ap = apadPython(), pd = ap ? dirname(ap) : "";
    const sameDir = (p: string) => WIN ? p.toLowerCase().replace(/\\$/, "") === pd.toLowerCase() : p.replace(/\/$/, "") === pd;
    if (pd && !(env[pk] ?? "").split(sep).some(sameDir)) env[pk] = env[pk] ? `${env[pk]}${sep}${pd}` : pd;
  }
  if (WIN) { // the status-line wrapper is started as plain `bun` (see usage.ts): APAD's Bun goes LAST on PATH
    const pk = Object.keys(env).find((k) => norm(k) === "PATH") ?? "Path";
    const dir = dirname(process.execPath), parts = (env[pk] ?? "").split(";");
    if (!parts.some((p) => p.toLowerCase().replace(/\\$/, "") === dir.toLowerCase())) env[pk] = [...parts.filter(Boolean), dir].join(";");
  }
  return env;
}

// QG-05: tasks whose output carries a secret (setup-token prints the portable sign-in token; claude-login shows
// a sign-in link and code, D60): their screen is never written to disk (no final screen, no periodic
// snapshot) and leaves memory when the session is closed
/** D123 G5: the options APAD adds (and a reduced retry leaves out), as Claude Code would name them in an error. */
const APAD_OPTION = /(^|[^\w-])--(settings|remote-control|session-id|allowedTools|allowed-tools|disallowedTools|disallowed-tools|append-system-prompt(-file)?)(?![\w-])/;
/** D123 G5: a line that reports an error (not a usage listing that merely names the options). */
const ERROR_LINE = /\b(error|unknown|unrecogni[sz]ed|invalid|unexpected|not (?:supported|allowed|recogni[sz]ed))\b/i;
const NUDGE_MS = 1000; // how long a reattach nudge keeps the terminal one column narrower
/** R12: a session that ends within this time of its start (not closed by the user) stopped right away. */
/** An end sooner than this after the start counts as "stopped right away" (ConPTY + a cold start are slower on Windows).
 *  A test names a file with the time instead, so that which end is quick depends on the test and not on the computer. */
const quickMs = () => { const f = testSwitch("APAD_TEST_QUICK_FILE"); if (f) try { return Number(readFileSync(f, "utf8")); } catch {} return WIN ? 8000 : 4000; };
export const SECRET_TASKS = new Set(["setup-token", "claude-login"]);
export type Mode = "new" | "continue" | "resume" | "pick" | "helper" | "playbook" | "sync" | "task" | "apaddir" | "integrate" | "fix";
export type State = "live" | "ended" | "interrupted";
/** D143: what a session of Fix it has beside its message, also when it is started once more */
export interface Given {
  /** a file it may not open, whatever is wrong with it: its settings refuse the file and its copies */ closed?: string;
  /** the masked twin of a settings file (server/masked.ts) */ twin?: Masked;
  /** APAD's folder for the safety copy (server/safecopy.ts) */ safety?: string;
  /** Claude Code asks before each step, also where the user's command says it shall not */ asks?: true;
}
export interface Meta {
  id: string; path: string; name?: string; label: string; argvOverride?: string[]; rawArgv?: string[]; taskId?: string;
  reduced?: boolean; quickExit?: boolean; dropped?: string[];
  /** D123 G5: the session this retry replaces named one of APAD's options in its last output (the evidence that they broke its start) */
  reducedEvidence?: boolean;
  mode: Mode; resumeId: string | null; extra: string[];
  claudeSessionId: string | null; transcriptPath: string | null;
  startedAt: string; endedAt: string | null; exitCode: number | null; state: State;
  exitSignal?: string | null; closedByUser?: boolean; tokenShown?: boolean;
  /** R15 integration helper: the playbook it applies, untrusted = the project's own Claude settings, hooks and MCP
   *  servers are not loaded; opening = the first message (not repeated on resume) */
  integrate?: { pb: string; untrusted: boolean; opening: string };
  /** D95 Remote Control: asked for at the start (with the name it shows), or why not; `link` = Claude Code's own
   *  session on claude.ai once its Remote Control is connected (read from Claude Code's session list) */
  rc?: { on: boolean; name?: string; why?: string; own?: boolean; link?: string | null; machineLogin?: boolean };
  /** R10-01: started again without Remote Control after Claude Code stopped right away with it */
  noRc?: boolean; retryOf?: string;
  /** Windows, a script of somebody's own as the Claude command: the first message could not be given to it */
  unsaid?: boolean;
  /** what a later start of the session left out (server/options.ts), in words for the page; `reached`: a quick exit came after a message had reached Claude */
  leftOut?: string[]; reached?: boolean;
  /** The first message of a new session, from a button of the page (not repeated on resume) */
  say?: string;
  /** D139: the task of the Work page it was opened for, by its id there */
  workTask?: string;
  /** D143: what a session of Fix it has beside its message */
  given?: Given;
  /** D131: the newest result or error the user has seen of it, by its own time (epoch ms) */
  seenAt?: number;
}

const takesValue = (a: string) => a === "--session-id";
export const hasSessionFlag = (extra: string[]) => extra.some((a) => SESSION_FLAGS.has(a.split("=")[0]));
/** Drop conversation-selection flags (for resume of a session launched with e.g. --continue). */
export function stripSessionFlags(extra: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < extra.length; i++) {
    const a = extra[i], k = a.split("=")[0];
    if (!SESSION_FLAGS.has(k)) { out.push(a); continue; }
    if (a.includes("=")) continue;
    if (takesValue(k) || ((k === "-r" || k === "--resume") && UUID.test(extra[i + 1] ?? ""))) i++;
  }
  return out;
}

/** Normalize user-supplied extra args: string → split without any shell; array → strings only.
 *  Never rewritten (QB-02): conversation-selection flags and --settings are refused with the flag named
 *  (APAD's launch options own those; --settings would break usage capture); unterminated quotes refused. */
export function parseExtra(x: unknown): { args: string[] } | { error: string } {
  if (x === undefined || x === null || x === "") return { args: [] };
  let args: string[];
  if (typeof x === "string") {
    if (x.length > 4000) return { error: "extra arguments too long (max 4000 characters)" };
    let q: string | null = null;
    for (const ch of x) { if (q) { if (ch === q) q = null; } else if (ch === "'" || ch === '"') q = ch; }
    if (q) return { error: `extra arguments: unterminated ${q === '"' ? "double" : "single"} quote` };
    args = splitCommand(x);
  } else if (Array.isArray(x) && x.length <= 100 && x.every((a) => typeof a === "string" && a.length <= 4000)) args = x as string[];
  else return { error: "args must be a string or an array of strings" };
  for (const a of args) {
    const k = a.split("=")[0];
    if (SESSION_FLAGS.has(k)) return { error: `extra arguments: ${k} picks the conversation — use the launch options (new / continue / resume / pick) instead` };
    if (k === "--settings") return { error: "extra arguments: --settings is not allowed (APAD passes its own settings for the usage numbers; put settings in your Claude settings files)" };
  }
  return { args };
}
// control chars + bidi overrides/isolates (QB-12): a label must display as typed
export const cleanLabel = (l: unknown) => (typeof l === "string" ? l.replace(/[\x00-\x1f\x7f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 80) : "");

/** Does this conversation hold a user's entry from `start` on? Its last 256 KB tell: what follows a message is said later still. */
function saidSince(file: string, start: number): boolean {
  let fd = -1;
  try {
    fd = openSync(file, "r"); const size = fstatSync(fd).size, b = Buffer.alloc(Math.min(size, 256 * 1024)); readSync(fd, b, 0, b.length, size - b.length);
    return b.toString("utf8").split("\n").some((l) => { try { const j = JSON.parse(l); return j.type === "user" && Date.parse(j.timestamp) >= start; } catch { return false; } });
  } catch { return false; } finally { if (fd >= 0) closeSync(fd); }
}

export class Session {
  meta: Meta;
  cols: number;
  rows: number;
  private ring: Uint8Array[] = [];
  private ringBytes = 0;
  truncated = false;
  // Last-set state of DEC private modes (bracketed paste, focus events, mouse, alt screen, cursor...).
  // TUIs set these once at start; once the ring drops that prefix, a replay would lose them.
  private modes = new Map<string, string>();
  private modeCarry = "";
  private spare = new ResizeSpare(false); // Windows, a Git Bash program: keeps the first key typed after a resize, and Esc
  readonly viewers = new Set<Viewer>();
  // Exactly one viewer answers terminal queries (DA, DSR, OSC colour…) so the program gets one
  // reply per query (QA-01): the one that last typed or resized — the same one that owns the size.
  private responder: Viewer | null = null;
  snapDirty = false; // output since the last periodic screen snapshot
  proc: Bun.Subprocess | null = null;
  argv: string[] = [];

  /** someone typed into it or dismissed it (then a quick exit is theirs, not a refused option) */
  typed = false;
  /** D131: what it is doing, by its hooks; null = not known (an older Claude Code, a task, nothing asked yet) */
  turn: Turn | null = null;
  /** its last turn ended because the plan's limit is reached, as far as the numbers tell */
  limit: Limit | null = null;
  turns = false; // its hooks tell it
  /** APAD ended it (closed by the user, dismissed, server stop): its end is never a fault (D123 G6; ConPTY reports a kill as exit 1) */
  private killed = false;
  constructor(meta: Meta, private mgr: SessionManager, cols = 120, rows = 32) {
    this.meta = meta; this.cols = cols; this.rows = rows;
  }

  /** What passes its terminal's text on (D123 p) */ private readonly outputFlow = flow("session-output", { quiet: true });
  spawn(argv: string[], cfg: Config) {
    const startFlow = this.mgr.starting(); try { this.begin(argv, cfg, startFlow); startFlow.end(); } finally { startFlow.end("failed"); }
  }
  private begin(argv: string[], cfg: Config, startFlow: Flow) {
    this.argv = argv; this.turns = argv.some((a) => a.includes("turnhook.ts")); // D131
    this.spare = ResizeSpare.for(argv);
    const env = this.envFor(cfg), at = cfg.command.length, drop = (f: string) => { try { rmSync(f, { force: true }); } catch {} };
    let file = ""; // the settings as a file, where the command is a script on Windows: gone again when the start is refused
    const st = this.meta.rawArgv ? startable(argv, env) : startable(argv, env, { words: at, drop, put: (json) => { writeAtomic(file = this.mgr.settingsFile(this.id), json); return file; } });
    if (st.unsaid) this.meta.unsaid = true;
    startFlow.step("program"); try { this.proc = Bun.spawn(st.argv, {
      cwd: workDir(this.meta.path), // Windows: a project folder too long to start a program in gets its short form
      env: this.envFor(cfg),
      terminal: {
        cols: this.cols, rows: this.rows, name: "xterm-256color",
        data: (_t, data) => { act(); try { this.output(data, cfg.scrollbackBytes); } catch (e) { const rec = fromError(e, "exception"); noteFault(rec, this.id); logFault("terminal output handler failed", rec); } }, // D123 G7
      },
      onExit: (_p, code, signal) => this.ended(code ?? (signal ? 128 : -1), signal == null ? null : typeof signal === "number" ? (Object.entries(osConstants.signals).find(([, n]) => n === signal)?.[0] ?? `signal ${signal}`) : String(signal)),
    }); } catch (e) { if (file) drop(file); throw Object.assign(e as Error, this.meta.rawArgv ? {} : { noStart: true }); /* Claude Code itself did not start: only then is installing it the answer (startError in main.ts) */ }
    queueMicrotask(() => { try { this.mgr.onStarted(this); } catch {} }); // D96/D97: what to check when a session starts (never awaited)
    // D123 G5: the retry without APAD's options (offered after a quick exit) runs past the quick-exit time → APAD's options broke the start
    if (this.meta.reduced) setTimeout(() => { if (this.running && !this.killed) { const ev = !!this.meta.reducedEvidence; noteFault({ ...plainFault("session-start", ev ? "Claude Code named an option APAD adds when it stopped right away, and runs without them" : "Claude Code stopped right away with the options APAD adds and runs without them, naming none of them"), evidence: ev }, this.id); } }, quickMs() + 500).unref?.();
  }

  /** QG-06: the helper and the sync session get the portable token only when it is the ONLY sign-in (a machine
   *  login present → they use that, and the token stays out of their environment). */
  private envFor(cfg: Config): Record<string, string> {
    const env: Record<string, string> = { ...childEnv(cfg, this.meta.path), APAD_USAGE_DIR: this.mgr.usageDir };
    // D123 S8: the session's fault folder (hook crashes, playbook tool crashes, an agent's defect report); collected by
    // the server's poll, removed with the session's other usage files; PLAYBOOK_FAULT_PRODUCT=apad lets the playbook's
    // report-defect take `--component apad`
    const faultDir = join(this.mgr.usageDir, `${this.id}.faults`);
    try { mkdirSync(faultDir, { recursive: true, mode: 0o700 }); env.PLAYBOOK_FAULT_DIR = faultDir; env.PLAYBOOK_FAULT_PRODUCT = "apad"; this.mgr.faultDirs.add(this.id); } catch { delete env.PLAYBOOK_FAULT_DIR; delete env.PLAYBOOK_FAULT_PRODUCT; }
    const opening = this.meta.rawArgv ? "" : openingOf(this.argv); if (opening) env[OPENING] = opening; else delete env[OPENING]; // D146: words that APAD says, no person
    if (this.turns) env[REFUSES] = "1"; else delete env[REFUSES];
    if (this.meta.mode === "task") Object.assign(env, TASKS.find((t) => t.id === this.meta.taskId)?.env);
    if (this.meta.mode === "helper") env.APAD_SESSION_KIND = "helper"; // config-cli then refuses --config
    // R15: no GitHub token reaches the integration helper, not even one inherited from the server's environment
    if (this.meta.integrate) for (const k of Object.keys(env)) if (/^(GH|GITHUB)(_ENTERPRISE)?_TOKEN$|^GIT_ASKPASS$|^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/i.test(k)) delete env[k];
    if ((["helper", "sync", "fix"].includes(this.meta.mode) || this.meta.integrate) && cfg.oauthToken && !cfg.apiKey) {
      const dir = cfg.configDir || process.env.CLAUDE_CONFIG_DIR || join(require("node:os").homedir(), ".claude");
      if (existsSync(join(dir, ".credentials.json"))) delete env.CLAUDE_CODE_OAUTH_TOKEN;
    }
    if (this.meta.rc?.on && this.meta.rc.machineLogin) delete env.CLAUDE_CODE_OAUTH_TOKEN; // D113
    // D127: Claude Code hides its token from the processes it starts; the playbook's reviewer gets it under this name.
    // Here and not in childEnv: plugin commands, the usage check and the probes must not carry it, nor a portal task (installers)
    const token = env.CLAUDE_CODE_OAUTH_TOKEN;
    if (token && this.meta.mode !== "task") env.PLAYBOOK_REVIEW_SIGNIN_TOKEN = token;
    return env;
  }

  /** A persisted (not running) session: its final screen comes from disk. */
  loadScreen(bytes: Uint8Array) { if (bytes.byteLength) { this.ring = [bytes]; this.ringBytes = bytes.byteLength; } }

  get id() { return this.meta.id; }
  get name() { return this.meta.name || basename(this.meta.path); }
  get running() { return this.meta.state === "live"; }

  private tokTail = "";
  /** a reattach nudge waiting to put the size back (resize below) */
  private nudgeBack: Timer | null = null;
  /** D124: when the session last printed, and when the user last pressed Enter in it (a turn starts) */
  lastOutAt = 0; lastEnterAt = 0;
  private output(data: Uint8Array, cap: number) {
    const outputFlow = this.outputFlow; outputFlow.step("read"); const copy = data.slice(); // callback buffer may be reused
    this.lastOutAt = Date.now();
    if (this.meta.taskId === "setup-token" && !this.meta.tokenShown) { // E2E-21: only "a token was printed", never the token
      this.tokTail = (this.tokTail + new TextDecoder().decode(copy).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")).slice(-64);
      if (this.tokTail.includes("sk-ant-oat")) { this.meta.tokenShown = true; this.tokTail = ""; }
    }
    // D123 G7: modes first, then the scrollback, then each viewer on its own: a throw anywhere leaves the scrollback and
    // the modes agreeing, and a viewer that missed these bytes is closed so it reattaches with a whole replay
    let failed: unknown = null;
    try { this.trackModes(copy); } catch (e) { failed = e; }
    outputFlow.step("keep"); this.ring.push(copy);
    this.ringBytes += copy.byteLength;
    while (this.ringBytes > cap && this.ring.length > 1) {
      this.ringBytes -= this.ring.shift()!.byteLength;
      this.truncated = true;
    }
    this.snapDirty = true; outputFlow.step("show");
    for (const v of [...this.viewers]) {
      try {
        if (testSwitch("APAD_TEST_FAULT") === "viewer" && this.viewerFaults === 1) { this.viewerFaults = 2; throw new TypeError("test fault switch: sending to a viewer failed"); }
        this.sendTo(v, copy);
      } catch (e) { failed ??= e; try { v.close(1011, "resync"); } catch {} }
    }
    if (failed) throw failed;
  }
  /** The last output as plain text (escape sequences left out), at most `n` bytes of it. */
  tailText(n = 4096): string {
    const parts: Uint8Array[] = []; let got = 0;
    for (let i = this.ring.length - 1; i >= 0 && got < n; i--) { parts.unshift(this.ring[i]); got += this.ring[i].byteLength; }
    return new TextDecoder().decode(Buffer.concat(parts.map((p) => Buffer.from(p))).subarray(-n)).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07]*\x07/g, "");
  }

  private trackModes(data: Uint8Array) {
    const text = this.modeCarry + new TextDecoder().decode(data, { stream: false });
    for (const m of text.matchAll(/\x1b\[\?([0-9;]+)([hl])/g))
      for (const n of m[1].split(";")) if (n) this.modes.set(n, m[2]);
    this.modeCarry = text.slice(-16); // a sequence split across chunks is caught next time
  }

  /** Escape sequences re-establishing the tracked modes; prepended to every replay. */
  private modePreamble(): string {
    let out = "";
    for (const [n, hl] of this.modes) if (n !== "1049" && n !== "47" && n !== "1047") out += `\x1b[?${n}${hl}`;
    return out;
  }

  private sendTo(v: Viewer, data: Uint8Array | string) {
    if (v.getBufferedAmount() > MAX_VIEWER_BUFFER) { v.close(1013, "viewer too slow"); return; }
    v.send(data);
  }

  private ended(code: number, signal: string | null = null) {
    if (this.meta.endedAt) return; const endFlow = flow("session-end");
    this.meta.endedAt = new Date().toISOString();
    this.meta.exitCode = code;
    this.meta.exitSignal = signal;
    this.meta.state = this.mgr.stopping ? "interrupted" : "ended";
    this.turn = this.limit = null; this.mgr.usage.closeTurn(this.id);
    // R12: Claude Code stopped right away (not closed by the user) → the portal explains and offers a reduced retry
    if (!this.mgr.stopping && !this.meta.closedByUser && this.meta.mode !== "task" && Date.now() - Date.parse(this.meta.startedAt) < quickMs()) this.meta.quickExit = true;
    // D123 G6: an end neither the user nor APAD caused, judged by who ended it (never by the exit code alone: ConPTY
    // reports a kill as 1); a quick exit is R12's (above), a task's end its own result. Claude Code's, never sent.
    if (!this.mgr.stopping && !this.meta.closedByUser && !this.killed && !this.meta.quickExit && this.meta.mode !== "task" && (code !== 0 || signal))
      noteFault(plainFault("session-end", signal ? "Claude Code was stopped by a signal" : "Claude Code ended with an error code"), this.id);
    queueMicrotask(() => { endFlow.step("collect"); try { this.mgr.onEnded(this); } catch {} }); // D123 S8: its fault folder collected
    // let the last PTY output drain to viewers before closing it and announcing the exit
    setTimeout(() => { endFlow.step("tidy"); try {
      try { this.proc?.terminal?.close(); } catch {}
      if (this.meta.quickExit) this.meta.reached = this.reached();
      if (!this.mgr.stopping) this.mgr.saveScreen(this); // on shutdown the pre-kill screen was saved
      this.mgr.changed();
      const msg = JSON.stringify({ type: "exit", code, state: this.meta.state });
      for (const v of this.viewers) this.sendTo(v, msg);
      if (this.meta.mode === "task" && SECRET_TASKS.has(this.meta.taskId ?? "")) { this.ring = []; this.ringBytes = 0; } // QG-05: the token leaves memory
      // R10-01: stopped right away with Remote Control asked for → once more without it, by itself (a
      // Claude Code that lists the option may still refuse it); the setting must never keep a session from starting
      if (this.meta.quickExit && !this.typed && code !== 0 && this.meta.rc?.on && !this.meta.rc.own && !this.meta.noRc && !this.meta.reduced) { try { this.mgr.retryWithoutRc(this.id); } catch {} }
    } finally { endFlow.end(); this.outputFlow.end(); } }, 150);
  }

  /** Replay bytes: tracked modes (+ alt screen if the ring lost the switch) + the ring. */
  scrollback(): Uint8Array {
    const alt = this.truncated && this.modes.get("1049") === "h" ? "\x1b[?1049h" : "";
    const pre = new TextEncoder().encode(alt + this.modePreamble());
    const out = new Uint8Array(pre.byteLength + this.ringBytes);
    out.set(pre);
    let o = pre.byteLength;
    for (const c of this.ring) { out.set(c, o); o += c.byteLength; }
    return out;
  }

  private setResponder(v: Viewer | null) {
    if (this.responder === v) return;
    const old = this.responder;
    this.responder = v;
    if (old && this.viewers.has(old)) old.send(JSON.stringify({ type: "role", responder: false }));
    if (v) v.send(JSON.stringify({ type: "role", responder: true }));
  }

  /** D123 test switch APAD_TEST_FAULT=viewer (test runs only): the first attach throws (after the viewer is added),
   *  then the first live send to a viewer throws */
  private viewerFaults = 0;
  attach(v: Viewer) {
    this.viewers.add(v);
    if (testSwitch("APAD_TEST_FAULT") === "viewer" && this.viewerFaults === 0) { this.viewerFaults = 1; throw new TypeError("test fault switch: attaching a viewer failed"); }
    v.data.nudgePending = this.running && this.ringBytes > 0;
    v.send(JSON.stringify({ type: "attached", id: this.id, cols: this.cols, rows: this.rows,
      running: this.running, state: this.meta.state, exitCode: this.meta.exitCode, truncated: this.truncated,
      responder: !this.responder }));
    if (!this.responder) this.responder = v;
    // Modes go *before* the replay: the tail re-applies any it toggles itself, so the end state is right.
    if (this.ringBytes) v.send(this.scrollback()); // one binary frame
    v.send(JSON.stringify({ type: "replayed" })); // client: replies to queries inside the replay are dropped
    if (!this.running) v.send(JSON.stringify({ type: "exit", code: this.meta.exitCode, state: this.meta.state }));
  }

  detach(v: Viewer) {
    this.viewers.delete(v);
    if (this.responder === v) this.setResponder([...this.viewers].at(-1) ?? null);
  }

  /** test switch APAD_TEST_INPUT_TRACE=<file> (test runs only, D128): what came from a page and what was handed to the
   *  terminal, one JSON line each, in order. Typed keys are written nowhere outside a test run. */
  private trace(op: "in" | "in-size" | "write" | "size", data: Uint8Array | string, ret?: unknown) {
    const f = testSwitch("APAD_TEST_INPUT_TRACE"); if (!f) return;
    appendFileSync(f, JSON.stringify({ s: this.id, t: Math.round(performance.timeOrigin + performance.now()), op, d: typeof data === "string" ? data : Buffer.from(data).toString("latin1"), ret }) + "\n");
  }
  private write(data: Uint8Array | string) { const n = this.proc?.terminal?.write(data as any); this.trace("write", data, n); }

  input(v: Viewer | null, data: Uint8Array | string) {
    if (!this.running) return;
    this.trace("in", data);
    if (v) this.setResponder(v);
    this.typed = true;
    if (typeof data === "string" ? data.includes("\r") : data.includes(13)) this.lastEnterAt = Date.now();
    this.write(this.spare.typed(data));
    // D131: an answered permission says nothing until its tool ends, which can take minutes, so the key that answers it does (Esc has its hook).
    // Questions may have several steps: they end with their tool.
    if (this.turn?.s === "ask" && this.turn.what !== "question" && /^[\r1-9]$/.test(typeof data === "string" ? data : Buffer.from(data).toString("latin1"))) { this.turn = { s: "work", at: Date.now(), from: this.turn.from }; this.mgr.told(); }
  }

  /** every size change of the terminal goes through here */
  private setSize(cols: number, rows: number) {
    this.proc?.terminal?.resize(cols, rows); this.trace("size", `${cols}x${rows}`);
    const s = this.spare.resized(); if (s) this.write(s);
  }

  resize(v: Viewer, colsIn: unknown, rowsIn: unknown) {
    if (!this.running) return;
    this.trace("in-size", `${colsIn}x${rowsIn}`);
    const cols = CLAMP(colsIn, COLS[0], COLS[1], this.cols), rows = CLAMP(rowsIn, ROWS[0], ROWS[1], this.rows);
    const nudge = v.data.nudgePending;
    v.data.nudgePending = false;
    this.setResponder(v);
    if (cols !== this.cols || rows !== this.rows) {
      this.cols = cols; this.rows = rows;
      this.setSize(cols, rows); // SIGWINCH -> the TUI redraws
      // every viewer learns the PTY size; one sized differently shows a "fit here" hint (QA-08)
      const msg = JSON.stringify({ type: "size", cols, rows });
      for (const o of this.viewers) this.sendTo(o, msg);
    } else if (nudge && !this.nudgeBack) {
      // Reattach at an unchanged size: force a SIGWINCH pair so the TUI repaints over the replay. The size goes back
      // NUDGE_MS later: a program busy when both signals land reads the same size twice and never redraws. Measured
      // with programs busy 300 ms at a time, 10 pairs each: 80 ms → 3-4 of 10 redrew; "back on the first output" →
      // 10 of 10 for a silent program but 7 of 10 for one with output still arriving; 1 s → 10 of 10 for both.
      this.setSize(Math.max(2, cols - 1), rows);
      this.nudgeBack = setTimeout(() => { this.nudgeBack = null; if (this.running) this.setSize(this.cols, this.rows); }, NUDGE_MS);
    }
  }

  /** Kill the whole process group (the PTY child is a session leader). */
  kill(): Promise<void> {
    if (!this.running || !this.proc) return Promise.resolve();
    this.killed = true;
    const pid = this.proc.pid, over = waiting("session-close", { child: "claude", pid });
    if (WIN) { // no process groups or signals: end the whole tree (claude.exe and what it started)
      void killTreeAsync(pid);
      const hardW = setTimeout(() => { try { this.proc?.terminal?.close(); } catch {} }, 3000); // pre-24H2 ConPTY: close() may be needed
      return this.proc.exited.then(async () => { clearTimeout(hardW); await Bun.sleep(200); }).finally(over);
    }
    const sig = (s: NodeJS.Signals) => { try { process.kill(-pid, s); } catch { try { process.kill(pid, s); } catch {} } };
    sig("SIGHUP"); sig("SIGTERM");
    const hard = setTimeout(() => sig("SIGKILL"), 3000);
    return this.proc.exited.then(async () => { clearTimeout(hard); sig("SIGKILL"); /* stragglers */ await Bun.sleep(200); }).finally(over);
  }

  /** How it ended, in words (QC-13): closed by you / stopped (SIGTERM) / finished / exit N. */
  endReason(): string | null {
    const m = this.meta;
    if (m.state === "live") return null;
    if (m.state === "interrupted") return "interrupted (APAD stopped or restarted)";
    if (m.closedByUser) return "closed by you";
    if (m.exitSignal) return `stopped (${m.exitSignal})`;
    if (m.exitCode === 0) return "finished";
    if (m.exitCode != null && m.exitCode > 128 && m.exitCode < 160) { const sig = Object.entries(osConstants.signals).find(([, n]) => n === m.exitCode! - 128)?.[0]; if (sig) return `stopped (${sig})`; }
    return m.exitCode == null ? "ended" : `exited with code ${m.exitCode}`;
  }

  /** Why a finished session cannot be resumed (QB-09), null when it can or is live. */
  resumeWhy(): string | null {
    if (this.running || this.canResume()) return null;
    if (this.meta.mode === "task") return null; // QE-14: tasks are not conversations
    if (["helper", "sync", "fix"].includes(this.meta.mode)) return "helper sessions are not resumed — start a new one instead";
    if (!this.meta.claudeSessionId) return "This conversation's id was never seen (no status update) — nothing to resume here; the project's page lists its past sessions under History"; // QG-10: same promise as Check APAD
    return "no conversation was recorded (no reply yet) — nothing to resume";
  }

  canResume() {
    if (this.running || !this.meta.claudeSessionId || ["helper", "sync", "fix", "task"].includes(this.meta.mode)) return false; // just open a new one
    if (this.mgr.caps && Object.keys(this.mgr.caps).length && this.mgr.caps.resume === false) return false; // QG-10: this Claude Code has no --resume
    // the stored path first, else where the login folder is NOW (an old folder's state/claude moved into
    // PERSONAL/state/claude keeps its conversations resumable; sessions.json is not rewritten)
    return [this.meta.transcriptPath, transcriptPath(this.mgr.cfg, this.meta.path, this.meta.claudeSessionId)].some((t) => !!t && existsSync(t)); // no transcript = no conversation happened; `--resume` would just fail
  }

  /** D141 (h): is its conversation, once ended, to be continued from the History of a listed project, and nothing
   *  lost by it? Those start as any new one does: not for APAD's own kinds (an integration helper's guards would be gone),
   *  not for one with options of the user's own (they would be gone too), nor where that list does not offer it. */
  returns(listed: () => { path: string }[] = () => this.mgr.listed()): boolean {
    const m = this.meta;
    if (!["new", "continue", "resume", "pick"].includes(m.mode) || m.integrate || m.extra?.length || !m.claudeSessionId) return false;
    if (this.mgr.caps?.resume === false || !existsSync(transcriptPath(this.mgr.cfg, m.path, m.claudeSessionId))) return false;
    const p = listed().find((x) => samePath(x.path, m.path));
    return !!p && isEarlierSession(this.mgr.cfg, p.path, m.claudeSessionId);
  }

  /** D94: this session's transcript, if one exists (the recorded path first, else where Claude Code keeps it). */
  transcriptFile(): string | null {
    if (this.meta.mode === "task" || !this.meta.claudeSessionId) return null;
    return [this.meta.transcriptPath, transcriptPath(this.mgr.cfg, this.meta.path, this.meta.claudeSessionId)].find((t) => !!t && existsSync(t)) ?? null;
  }

  /** Did a message reach Claude in this run? Its prompt hook left a mark; or a new conversation is there at all; or, where
   *  hooks are off, one that was there holds something said since the start (not known which one: any of the project's). */
  reached(): boolean {
    const m = this.meta; if (this.mgr.usage.turn(this.id)) return true;
    const own = this.transcriptFile(); if (m.mode === "new" || !!m.integrate && !m.resumeId) return !!own;
    let files = own ? [own] : [], start = Date.parse(m.startedAt);
    if (!m.claudeSessionId) { const d = dirname(transcriptPath(this.mgr.cfg, m.path, "x")); try { files = readdirSync(d).filter((n) => n.endsWith(".jsonl")).map((n) => join(d, n)); } catch {} }
    return files.some((f) => saidSince(f, start));
  }

  /** What its conversation is called, a key in it hidden; null = nothing yet. */
  title: string | null = null;
  private titleOf = { file: "", mark: "", prompt: true };
  /** Reads that name where the conversation changed since the last look; true = it is another one now. */
  async readTitle(): Promise<boolean> {
    const file = this.transcriptFile(); if (!file) return false;
    let st, tail; try {
      st = await lstat(file); if (!st.isFile() || (this.titleOf.file === file && this.titleOf.mark === `${st.mtimeMs}:${st.size}`)) return false;
      const h = await open(file, "r"); try { const buf = Buffer.alloc(Math.min(st.size, TITLE_TAIL)), { bytesRead } = await h.read(buf, 0, buf.length, st.size - buf.length); tail = buf.toString("utf8", 0, bytesRead); } finally { await h.close(); }
    } catch { return false; }
    const same = this.titleOf.file === file, t = titleIn(tail), was = this.title;
    // a long answer can push the name out of the part that is read: it stays, and no prompt takes its place
    if (t && !(same && t.prompt && !this.titleOf.prompt)) this.title = shownTitle(t.text, (x) => this.mgr.hide(x)); else if (!same) this.title = null;
    this.titleOf = { file, mark: `${st.mtimeMs}:${st.size}`, prompt: same && !this.titleOf.prompt ? false : t?.prompt ?? true };
    return this.title !== was;
  }

  /** Ended by itself with an error: not by the user, not by APAD; a task's end is its own result. */
  failed(): boolean { const m = this.meta; return m.state === "ended" && !m.closedByUser && m.mode !== "task" && (m.exitCode !== 0 || !!m.exitSignal); }
  /** The time of the newest thing of it that a user can have seen: a result, an error, a limit that has reset, its end. */
  newest(): number { return this.running ? Math.max(this.turn?.at ?? 0, this.limit?.reset ?? 0) : Date.parse(this.meta.endedAt ?? "") || 0; }

  /** What the page gets of the state (D131); null = not known. */
  private turnInfo() {
    const t = this.running ? this.turn : null; if (!t) return null;
    return { s: t.s, at: t.at, what: t.what ?? null, since: t.since ?? null, from: t.from ?? null, text: turnText(t, this.limit), choices: t.choices ?? null, cut: !!t.cut, beside: t.beside ?? 0,
      error: t.error ?? null, until: this.limit?.until ?? null, reset: this.limit?.reset ?? null };
  }

  info(listed?: () => { path: string }[]) {
    const m = this.meta;
    return { id: m.id, name: this.name, path: m.path, label: m.label, title: m.label || this.title, workTask: m.workTask ?? null, mode: m.mode, extra: m.extra,
      claudeSessionId: m.claudeSessionId, command: this.argv[0] ?? null, pid: this.proc?.pid ?? null, rc: m.mode === "task" ? null : m.rc ?? null, retryOf: m.retryOf ?? null,
      startedAt: m.startedAt, endedAt: m.endedAt, exitCode: m.exitCode, state: m.state, running: this.running,
      turn: this.turnInfo(), /** this Claude Code tells what the session does: without a `turn` yet, it has only begun; false = it never will */ turns: this.turns, seenAt: m.seenAt ?? null, failed: this.failed(), /** D146: nobody answers the questions of its project */ away: this.mgr.awayIn(m.path), /** what of its questions is refused while that is so; of one that ended: as if it were resumed now */ refused: refusedOf((this.running ? this.turns : this.mgr.turnsKnown) && !this.mgr.hooksOffIn(m.path, !m.integrate?.untrusted), () => this.mgr.checksIn(m.path)),
      canResume: this.canResume(), resumeWhy: this.resumeWhy(), endRemoves: this.returns(listed), quickExit: !!m.quickExit, unsaid: !!m.unsaid, ...(m.unsaid && m.say && m.workTask?.startsWith(OWN_TASK) ? { say: m.say } : {}) /* APAD's own words, without a key (server/fixes.ts): the page shows them to copy */, leftOut: m.leftOut ?? [], reached: !!m.reached, reduced: !!m.reduced, dropped: m.dropped ?? [], endReason: this.endReason(), exitSignal: m.exitSignal ?? null, taskId: m.taskId ?? null, tokenTask: m.taskId === "setup-token" ? (m.tokenShown ? "printed" : this.running ? "waiting" : "unfinished") : null, integrate: m.integrate ? { untrusted: m.integrate.untrusted } : null, hasScreen: this.ringBytes > 0, viewers: this.viewers.size, cols: this.cols, rows: this.rows };
  }
}

export interface LaunchOpts { reduced?: boolean; path: string; name?: string; cols?: unknown; rows?: unknown; mode?: Mode; resumeId?: string | null; extra?: string[]; label?: string; say?: string; workTask?: string; given?: Given; leftOut?: string[] }

const NO_NOTES: NotesAt = { told: false };
export class SessionManager {
  readonly sessions = new Map<string, Session>();
  stopping = false;
  private file: string;
  private screens: string;
  private changeTimer: Timer | null = null;
  onChange: () => void = () => {};
  /** D146: is the person away from the project of this folder? (main.ts looks every second) */
  awayIn: (path: string) => Away | null = () => null;
  /** D146: do Claude Code's settings switch off APAD's hooks in this folder, or can that not be said? `own`: the project's own settings count */
  hooksOffIn: (path: string, own: boolean) => boolean = () => false;
  /** D146: does this folder's project have the checks of risky steps? */
  checksIn: (path: string) => boolean = () => false;
  /** The listed projects; the server knows them. */
  listed: () => { path: string }[] = () => [];

  get usageDir() { return dirname(this.usage.file("x")); }
  /** `work`: the helper's and the tasks' working folder (PERSONAL/work; with --state: beside that folder) */
  constructor(readonly cfg: Config, readonly state: string, readonly usage: UsageStore, readonly work = join(dirname(state), "work")) {
    checkWrite(state, "sessions");
    this.file = join(state, "sessions.json");
    this.screens = join(state, "screens");
    mkdirSync(this.screens, { recursive: true, mode: 0o700 });
    this.load();
    // Periodic snapshot of live screens that changed, so even a server crash leaves a final screen.
    // Idle sessions cost nothing.
    setInterval(() => { for (const s of this.sessions.values()) if (s.running && s.snapDirty) { s.snapDirty = false; this.saveScreen(s); } }, Number(process.env.APAD_SNAPSHOT_MS) || 30_000).unref?.();
  }

  /** Restore persisted sessions; whatever was live when the server went away is now interrupted. */
  private load() {
    let list: Meta[] = [];
    let raw: string | null = null;
    try { raw = readFileSync(this.file, "utf8"); } catch {}
    if (raw !== null) {
      try {
        const j = JSON.parse(raw);
        if (!j || !Array.isArray(j.sessions)) throw new Error("no sessions array");
        list = j.sessions;
      } catch (e) {
        // QB-03: never discard silently — keep the bad file, keep the screens aside, tell the user
        const ts = new Date().toISOString().replace(/[:.]/g, "-");
        const bad = `${this.file}.bad-${ts}`;
        try { renameSync(this.file, bad); } catch {}
        const aside = join(this.screens, `orphaned-${ts}`);
        let moved = 0;
        try { for (const n of readdirSync(this.screens)) if (n.endsWith(".bin")) { mkdirSync(aside, { recursive: true }); renameSync(join(this.screens, n), join(aside, n)); moved++; } } catch {}
        const msg = `The saved session list was unreadable (${(e as Error).message.split("\n")[0]}); it was kept as ${basename(bad)} in the PERSONAL folder${moved ? `, ${moved} saved screen(s) were set aside in ${basename(aside)}` : ""} — the session list starts empty`;
        console.error("APAD: " + msg);
        this.warnings.push(msg);
      }
    }
    for (const m of list) {
      if (!m?.id || !UUID.test(m.id) || typeof m.path !== "string") continue;
      if (m.state === "live") { m.state = "interrupted"; m.endedAt ??= new Date().toISOString(); }
      const s = new Session(m, this);
      try { s.loadScreen(new Uint8Array(readFileSync(join(this.screens, `${m.id}.bin`)))); } catch {}
      this.sessions.set(m.id, s);
      this.usage.poll(m.id);
    }
    this.usage.closeTurns(); // no session outlives the server, so no question does
    // screens without a session entry (dismissed while unwritable, crashes) are removed
    try { for (const n of readdirSync(this.screens)) { const id = n.match(/^([0-9a-f-]{36})\.bin$/)?.[1]; if (id && !this.sessions.has(id)) rmSync(join(this.screens, n), { force: true }); } } catch {}
    this.save();
  }

  /** Persistent problems with session state (QB-03/04), shown in the portal until resolved. */
  warnings: string[] = [];
  saveError: string | null = null;
  private probe: Timer | null = null;
  onStateWarning: () => void = () => {};
  onStarted: (s: Session) => void = () => {};
  /** D123 S8: a session ended (its fault folder is collected one last time) */
  onEnded: (s: Session) => void = () => {};
  /** D123 S8: sessions whose fault folder was made (the server's slow fallback reads only these; none = no work) */
  readonly faultDirs = new Set<string>();
  stateWarnings() { return [...this.warnings, ...(this.saveError ? [this.saveError] : [])]; }
  private setSaveError(e: unknown | null) {
    const msg = e ? `cannot write session state in ${this.state} (${(e as any).code ?? (e as Error).message}) — sessions will not survive a restart` : null;
    if (msg === this.saveError) return;
    this.saveError = msg;
    if (msg) console.error("APAD: " + msg);
    this.onStateWarning();
    // QC-18: while the warning is up, probe every 3 s so it clears soon after the cause is fixed
    if (msg && !this.probe) this.probe = setInterval(() => this.save(), Number(process.env.APAD_STATE_PROBE_MS) || 3000);
    if (!msg && this.probe) { clearInterval(this.probe); this.probe = null; }
  }

  save() {
    try {
      writeAtomic(this.file, JSON.stringify({ version: 1, sessions: [...this.sessions.values()].map((s) => s.meta) }, null, 1));
      this.setSaveError(null);
    } catch (e) { this.setSaveError(e); }
  }

  saveScreen(s: Session) {
    if (s.meta.mode === "task" && SECRET_TASKS.has(s.meta.taskId ?? "")) { try { rmSync(join(this.screens, `${s.id}.bin`), { force: true }); } catch {} return; }
    try { writeFileSync(join(this.screens, `${s.id}.bin`), s.scrollback(), { mode: 0o600 }); } catch (e) { this.setSaveError(e); }
  }

  /** Persist + notify (coalesced). */
  changed() {
    this.save();
    this.told();
  }

  /** Tells the pages; nothing to store. */
  told() { this.changeTimer ??= setTimeout(() => { this.changeTimer = null; this.onChange(); }, 30); }

  /** D131: the installed Claude Code knows every hook event the state needs (set from the probe). */
  turnsKnown = false;
  /** D101 (k): its terminal does not wait for a hook at a session's start (set from the probe). */
  startKnown = false;
  /** D101 (m): it can keep its memory in another folder (set from the probe). */
  memoryKnown = false;
  /** R12: what the installed Claude Code supports (set from the probe); all true until known. */
  caps: Record<string, boolean> = {};
  rejectsFlags = false;
  rejected: string[] = []; // QH-05: options the configured command (a wrapper) rejects
  /** Drop optional APAD flags the installed Claude Code does not support, or all of them in reduced mode;
   *  records what was dropped (shown to the user). */
  private adapt(argv: string[], meta: Meta): string[] {
    const no = (c: string) => meta.reduced || this.rejectsFlags || this.caps[c] === false;
    const out: string[] = [], dropped = new Set<string>();
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === "--settings" && no("settings")) { i++; if (meta.given?.asks && argv.includes("--dangerously-skip-permissions")) throw Object.assign(new Error(ASKS_REFUSED), { status: 409 }); dropped.add("usage capture"); continue; }
      if (a === "--remote-control" && no("remoteControl")) { i++; if (meta.rc) meta.rc = { on: false, why: "it was left out to start Claude Code without APAD's extras" }; continue; }
      if (a === "--session-id" && no("sessionId")) { i++; meta.claudeSessionId = null; dropped.add("chosen conversation id"); continue; }
      if (a === "--disallowedTools" && no("disallowedTools") && this.guarded(meta)) throw Object.assign(new Error(DENY_REFUSED), { status: 409 }); // non-droppable
      if ((a === "--allowedTools" && no("allowedTools")) || (a === "--disallowedTools" && no("disallowedTools"))) {
        while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) i++;
        dropped.add(a === "--allowedTools" ? "pre-approved helper actions" : "helper protections"); continue;
      }
      out.push(a);
    }
    meta.dropped = [...(this.appendDrops.get(meta) ?? []), ...dropped];
    return out;
  }

  /** This APAD folder and every other APAD folder among the projects (and the session's own folder). */
  denyDirs(path?: string): string[] {
    const dirs = [APAD_DIR];
    const add = (d: string) => { if (!dirs.some((x) => key(x) === key(d)) && isApadFolder(d)) dirs.push(d); };
    if (path) add(path);
    for (const r of this.cfg.roots) { let names: string[] = []; try { names = readdirSync(r); } catch {} for (const n of names) add(join(r, n)); }
    return dirs;
  }
  /** Must this session carry the PERSONAL guard (start refused without it)? The helper, sync, playbook and APAD-folder
   *  sessions, and any session whose folder is, contains or lies inside an APAD folder. */
  guarded(meta: Meta): boolean {
    if (["helper", "sync", "playbook", "apaddir", "fix"].includes(meta.mode) || meta.integrate) return true;
    const p = real(meta.path) ?? meta.path;
    return this.denyDirs(meta.path).some((d) => { const r = real(d) ?? d; return key(p) === key(r) || inside(p, r) || inside(r, p); });
  }
  private deny(meta: Meta): string[] { return [...personalDeny(this.denyDirs(meta.path)), ...maskedRules(meta.given?.closed, meta.given?.twin, permPath).deny]; }
  /** A session of Fix it starts once more: what its message names went with the first one (`give`), and goes again when it cannot start (`take`). `give` refuses with an error. */
  give: (m: Meta) => void = () => {}; take: (m: Meta) => void = () => {};
  private onceMore<T>(m: Meta, start: () => T): T { if (!m.given) return start(); try { this.give(m); return start(); } catch (e) { this.take(m); throw e; } }
  private appendDrops = new WeakMap<Meta, string[]>();
  /** APAD's own instructions for every session (used when the file is there; tests point it elsewhere). */
  apadPrompt = join(APAD_DIR, "prompts", "artifact-copy.md");
  /** D123 (n): how the user's wish to report a problem of APAD is handed over; "" where its command cannot be written. */
  askText = askInstructions();
  /** D123 (o): what the guard before a tool has to know (reportend.ts packFacts), set by the server once it listens. */
  guardFacts: () => string = () => "";
  /** D101 (i): where to keep working notes. Told only to a session the user starts in a project, only while private notes
   *  are on (`notesTold`: asked at each start), never to a helper, the playbook's or the APAD folder's session or a task. */
  notesPrompt = join(APAD_DIR, "prompts", "private-notes.md");
  notesTold: (path: string) => NotesAt = () => NO_NOTES;
  private notesOf = new WeakMap<Meta, NotesAt>();
  /** Asked once for each start: it reads the folder. */
  private notesAt(meta: Meta): NotesAt {
    const was = this.notesOf.get(meta); if (was) return was;
    const mine = !meta.integrate && !meta.argvOverride && ["new", "continue", "resume", "pick"].includes(meta.mode), at = mine ? this.notesTold(meta.path) : NO_NOTES; this.notesOf.set(meta, at); return at;
  }
  /** The merged instructions of each session (`<state>/prompts/<id>.md`), removed when the session is dismissed. */
  promptFile(id: string) { return join(this.state, "prompts", `${id}.md`); }
  /** The settings a session got as a file (Windows, a script as the Claude command), removed with it. */
  settingsFile(id: string) { const d = join(this.state, "prompts"); mkdirSync(d, { recursive: true, mode: 0o700 }); return join(d, `${id}.settings.json`); }
  /** Q4: exactly one append option per session, whatever adds instructions — in order the helper's own file (setup,
   *  integration, playbook sync), the user's own `--append-system-prompt[-file]` options, APAD's prompts/artifact-copy.md
   *  and prompts/private-notes.md, then prompts/report-ask.md with its command filled in.
   *  One source → that option (`--append-system-prompt-file <file>`; the user's own option as given); several → their
   *  texts joined by a blank line into the state folder's prompts/<session id>.md (0600), passed as one file option
   *  (never argv text: a .cmd wrapper on Windows mangles new lines and quotes). A user's file that cannot be read →
   *  their options as given, the rest left out (named in `dropped`). The joined file cannot be written → the user's options, else the first file alone. Without the file option → the text option; reduced
   *  mode → only the user's own. `write` false (the launch preview) names the file without writing it. */
  private appendArg(meta: Meta, helper: string | null, own: OwnAppend[], write = true): string[] {
    const told = !helper && this.notesAt(meta).told && !(meta.workTask?.startsWith(OWN_TASK) && !existsSync(join(meta.path, "agent", "private"))); // a session of Fix it begins no notes in a project that has none
    const apad: { file?: string; text?: string; label: string }[] = [...[{ file: this.apadPrompt, label: "artifact copy instructions" }, ...(told ? [{ file: this.notesPrompt, label: "private notes instructions" }] : [])].filter((x) => existsSync(x.file)), ...(this.askText ? [{ text: this.askText, label: "problem report instructions" }] : [])], asGiven = own.flatMap((o) => o.args);
    const lost = () => { this.appendDrops.set(meta, [...(helper ? ["helper instructions"] : []), ...apad.map((x) => x.label)]); return asGiven; };
    this.appendDrops.delete(meta);
    if (meta.reduced) return lost();
    const src: { file?: string; text?: string; own?: boolean; label?: string }[] = [...(helper ? [{ file: helper, label: "helper instructions" }] : []),
      ...own.map((o) => (o.kind === "file" ? { file: o.value, own: true } : { text: o.value, own: true })), ...apad];
    if (!src.length) return [];
    const noFile = this.caps.appendSystemPromptFile === false;
    if (src.length === 1 && !noFile && (src[0].own || src[0].file)) return src[0].own ? asGiven : ["--append-system-prompt-file", src[0].file!];
    const texts: string[] = [], drops: string[] = [];
    for (const x of src) {
      if (x.text !== undefined) { texts.push(x.text); continue; }
      try { texts.push(readFileSync(x.file!, "utf8")); } catch { if (x.own) return lost(); drops.push(x.label!); }
    }
    if (drops.length) this.appendDrops.set(meta, drops);
    if (!texts.length) return [];
    const text = texts.join("\n\n");
    if (noFile) return this.caps.appendSystemPrompt !== false ? ["--append-system-prompt", text] : lost();
    const f = this.promptFile(meta.id);
    if (write) try { mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); writeFileSync(f, text, { mode: 0o600 }); }
    catch { // a full disk, no right to write: the session starts all the same, with what needs no new file
      if (own.length) return lost();
      const one = src.find((x) => x.file); this.appendDrops.set(meta, src.filter((x) => x !== one).map((x) => x.label!)); return one ? ["--append-system-prompt-file", one.file!] : [];
    }
    return ["--append-system-prompt-file", f];
  }
  /** The injected settings: the status-line wrapper (usage numbers) + the PERSONAL guard as permissions.deny. `start`: the session starts now (no preview). */
  private settingsArg(meta: Meta, deny: string[], start = false): string {
    let j: Record<string, unknown> = {}; try { j = JSON.parse(statusLineSettings(this.cfg, meta.path, this.usage.file(meta.id), !meta.integrate?.untrusted)); } catch {}
    // D93: Claude Code's built-in chart plugin ("easel") serves its tool from a web server on a random local port in
    // each session; on systems that ask the user about every newly opened local port, that is one question per
    // session, for a tool a terminal cannot show. Both of its names, since Claude Code's code uses both.
    const plugins = { ...((j.enabledPlugins as Record<string, unknown>) ?? {}), "easel@builtin": false, "cc-plugin-easel@builtin": false };
    // D111: a Stop hook marks each finished turn for the done sound; always there (the setting is read when the mark
    // is seen, so switching it applies to live sessions). Claude Code adds it to the user's own hooks.
    const done = doneHookCommand(this.usage.file(meta.id));
    // Artifact copies: after an artifact publish a PostToolUse hook hands the call to the server (server/artifacts.ts),
    // which commits it to the user's private repository; its answer reaches Claude as additionalContext
    const art = artifactHookCommand(this.usage.file(meta.id));
    // D121: on every tool call and prompt a hook reads the account usage; near a limit Claude is told, once per threshold
    // per window, to record its resume point (its own matcher group: the artifact hook's stays as it is, and Claude Code
    // gives Claude the additionalContext of each hook that ran)
    const cutPost = cutoffHookCommand(this.usage.file(meta.id), "PostToolUse"), facts = this.guardFacts(), cutPrompt = cutoffHookCommand(this.usage.file(meta.id), "UserPromptSubmit", facts);
    const post = [...(art ? [{ matcher: TOOL_MATCHER, hooks: [{ type: "command", command: art, timeout: 30 }] }] : []),
      ...(cutPost ? [{ matcher: "*", hooks: [{ type: "command", command: cutPost, timeout: 10 }] }] : [])];
    const h: Record<string, unknown> = { ...(done ? { Stop: [{ hooks: [{ type: "command", command: done, timeout: 10 }] }] } : {}),
      ...(post.length ? { PostToolUse: post } : {}), ...(cutPrompt ? { UserPromptSubmit: [{ hooks: [{ type: "command", command: cutPrompt, timeout: 10 }] }] } : {}) };
    // D123 (n): before a command runs, the guard of the problem reports looks at it (a failing hook holds nothing up)
    const guard = reportGuardCommand(this.usage.file(meta.id), facts);
    if (guard) h.PreToolUse = [{ matcher: GUARD_MATCHER, hooks: [{ type: "command", command: guard, timeout: 10, ...(this.turnsKnown ? { onFailure: "continue" } : {}) }] }];
    // D131: waiting for an answer, stopped by the user or by an error (events an older Claude Code would warn about are left out)
    if (this.turnsKnown) for (const [ev, matcher] of TURN_EVENTS) { const c = turnHookCommand(this.usage.file(meta.id), ev); if (c) h[ev] = [{ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: c, timeout: 10 }] }]; }
    // D101 (k): the first prompt waits for the project's private notes, for a few seconds at most; in a worktree they lie in the main checkout, which Claude Code would ask about
    const notes = this.notesAt(meta), wait = notes.home && this.startKnown ? notesStartCommand(this.usage.file(meta.id)) : null;
    if (wait) h.SessionStart = [{ matcher: START_EVENTS, hooks: [{ type: "command", command: wait, timeout: HOOK_S }] }];
    if (this.turnsKnown) for (const groups of Object.values(h) as { hooks: { command: string }[] }[][]) for (const g of groups) g.hooks = g.hooks.map((x) => direct(x)); // D123 (o): no shell between, on Windows
    const hooks = Object.keys(h).length ? { hooks: h } : {};
    // D101 (m): Claude's own memory lies in the project's private notes. Only at a real start that takes the settings: what the old folder holds is copied then
    const memory = start && this.memoryKnown && !meta.reduced && !this.rejectsFlags && this.caps.settings !== false ? notes.memory?.() : null;
    const dirs = notes.aside ?? (memory && !inside(memory, real(meta.path) ?? meta.path) ? dirname(memory) : null);
    return JSON.stringify({ ...j, ...hooks, enabledPlugins: plugins, permissions: { allow: [`Read(${permPath(playbookDir())}/**)`, ...maskedRules(undefined, meta.given?.twin, permPath).allow], deny, ...(meta.given?.asks ? { disableBypassPermissionsMode: "disable" } : {}), ...(dirs ? { additionalDirectories: [dirs] } : {}) }, ...(memory ? { autoMemoryDirectory: memory } : {}) }); // the rules the project's CLAUDE.md leads to lie outside the project: read without a question. A denial, the user's own too, ranks above
  }

  /** R12: the probe's sign-in answer (set with caps). */
  signIn: { state: string; method?: string } | null = null;
  /** D113: this computer's own login when a portable token is set (probe) */
  machineSignIn: { state: string; method?: string } | null = null;
  /** D95: does this Claude Code list --remote-control (null = not known yet); refused once in this run → no more tries */
  rcKnown: boolean | null = null;
  rcRefused = false; rcVersion: string | null = null;
  /** D95: Remote Control at the start of every interactive Claude Code session APAD starts (setting remote_control,
   *  default on), named "‹device› · ‹project› · ‹label›"; left out, with the reason, where Claude Code would refuse it
   *  (it then starts without it anyway). */
  rcArg(meta: Meta): string[] {
    const off = (why: string) => { meta.rc = { on: false, why }; return []; };
    const cfg = this.cfg, env = process.env;
    if (meta.extra.some((a) => /^--(remote-control|rc)(=|$)/.test(a))) { meta.rc = { on: true, own: true }; return []; }
    if (!cfg.remoteControl) return off("switched off in Settings");
    // R10-02: only when this Claude Code is known to take it (the probe read its options), never on a guess
    if (meta.noRc || this.rcRefused) return off("this Claude Code stopped right away with it, so the session was started without it");
    if (this.rcKnown === null) return off("APAD was still checking which options this Claude Code takes");
    if (this.rcKnown === false) return off("this Claude Code is too old for it (update Claude Code)");
    if (cfg.apiKey) return off("Claude Code is signed in with an API key here; Remote Control needs this computer's own claude.ai sign-in");
    // D113: the portable token cannot use Remote Control; this computer's own claude.ai login can, so the session uses that one
    const ms = this.machineSignIn, own = !!cfg.oauthToken && ms?.state === "machine" && (!ms.method || ms.method === "claude.ai");
    if (cfg.oauthToken && !own) return off("the portable sign-in token cannot use Remote Control, and this computer has no claude.ai sign-in of its own (sign in once in a session with /login)");
    const si = own ? ms : this.signIn;
    if (si && (si.state === "none" || si.state === "expired")) return off("Claude Code is not signed in on this computer");
    if (si && si.state === "machine" && si.method && si.method !== "claude.ai") return off(`Claude Code is signed in with ${si.method}; Remote Control needs a claude.ai sign-in`);
    const v = ["ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"].find((k) => env[k]);
    if (v) return off(`${v} is set on this computer; Remote Control works only with Anthropic's own service and its feature checks`);
    const name = rcName(cfg.deviceName || hostname(), meta);
    meta.rc = { on: true, name, link: null, ...(own ? { machineLogin: true } : {}) };
    return ["--remote-control", name];
  }
  /** D95: whether a session's Remote Control is connected, from Claude Code's own list of running sessions
   *  (`<login folder>/sessions/<pid>.json`: `sessionId`, `bridgeSessionId`; never the `.key` files). Changed → true. */
  pollRemote(): boolean {
    const want = [...this.sessions.values()].filter((s) => s.running && s.meta.rc?.on && s.meta.claudeSessionId);
    if (!want.length) return false;
    const dir = join(claudeDir(this.cfg), "sessions"), bySid = new Map<string, string | null>();
    let names: string[] = []; try { names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)); } catch {}
    for (const n of names) { try { const j = JSON.parse(readFileSync(join(dir, n), "utf8")); if (typeof j.sessionId === "string") bySid.set(j.sessionId, typeof j.bridgeSessionId === "string" && /^session_[A-Za-z0-9]{8,64}$/.test(j.bridgeSessionId) ? j.bridgeSessionId : null); } catch {} }
    let changed = false;
    for (const s of want) {
      const b = bySid.get(s.meta.claudeSessionId!) ?? null, link = b ? `https://claude.ai/code/${b}` : null;
      if (s.meta.rc!.link !== link) { s.meta.rc!.link = link; changed = true; }
    }
    if (changed) this.changed();
    return changed;
  }

  buildArgv(meta: Meta, write = true): string[] {
    if (meta.rawArgv) return meta.rawArgv; // portal task: a fixed command, not claude
    if (!write) return this.adapt(this.fullArgv(meta, write), meta);
    const startFlow = this.starting(); startFlow.step("settings"); let argv: string[] = [];
    try { argv = this.adapt(this.fullArgv(meta, write), meta); this.begun = startFlow; return argv; } finally { if (!argv.length) startFlow.end("failed"); }
  }
  private begun: Flow | null = null;
  /** The start of a session, from its command line on until its program runs (D123 p): one flow. */
  starting(): Flow { const startFlow = this.begun ?? flow("session-start"); this.begun = null; return startFlow; }
  /** argv = command + injected settings + the user's extra arguments + mode flags + the PERSONAL guard (last:
   *  `--disallowedTools` takes every value up to the next option). Never passes through a shell. */
  private fullArgv(meta: Meta, write = true): string[] {
    const deny = this.deny(meta);
    if (meta.mode === "helper") return this.helperArgv(meta, deny, write);
    if (meta.integrate) return this.integrateArgv(meta, deny, write);
    // the guard goes last: --disallowedTools takes every value up to the next option, so nothing may follow it
    if (meta.argvOverride) { // a helper's own instructions file in the override (playbook sync) joins the one append option
      const ov = [...meta.argvOverride], at = ov.indexOf("--append-system-prompt-file"), helper = at >= 0 ? ov.splice(at, 2)[1] ?? null : null;
      const app = this.appendArg(meta, helper, [], write);
      const body = ov.flatMap((a) => (a === "@SETTINGS" ? ["--settings", this.settingsArg(meta, deny), ...this.rcArg(meta), ...app] : [a]));
      return [...this.cfg.command, ...(ov.includes("@SETTINGS") ? [] : app), ...body, "--disallowedTools", ...deny];
    }
    const mode: string[] = meta.mode === "continue" ? ["--continue"]
      : meta.mode === "resume" ? ["--resume", meta.resumeId!]
      : meta.mode === "pick" ? ["--resume"]
      : meta.claudeSessionId ? ["--session-id", meta.claudeSessionId] : [];
    const { rest: r0, own } = takeDisallowed(meta.extra); // the owner's own list is merged into the guard's
    const { rest, own: ownApp } = takeAppend(r0); // the owner's own instructions are merged into the one append option
    // the append option before the user's own options (a variadic one of theirs would take it as a value)
    // `say` goes first, as the helpers' opening does: nothing variadic can swallow it
    return [...this.cfg.command, ...(meta.say && meta.mode === "new" ? [meta.say] : []), "--settings", this.settingsArg(meta, deny, write), ...this.rcArg(meta), ...this.appendArg(meta, null, ownApp, write),
      ...rest, ...mode, "--disallowedTools", ...own, ...deny];
  }

  /** Setup helper (D7/D23): `claude "<opening>"` in PERSONAL/work with prompts/setup.md appended to the system
   *  prompt; pre-allowed are only APAD's own `config example/show/set`, `check-config` and `doctor`; the settings
   *  file itself is denied.
   *  The opening message goes first: --allowedTools is variadic and would swallow a trailing prompt. */
  helperArgv(meta: Meta, deny = this.deny(meta), write = true): string[] {
    return [...this.cfg.command, HELPER_OPENING,
      "--settings", this.settingsArg(meta, deny), ...this.rcArg(meta),
      "--session-id", meta.claudeSessionId!,
      ...this.appendArg(meta, join(APAD_DIR, "prompts", "setup.md"), [], write),
      "--allowedTools", ...HELPER_TOOLS, "--disallowedTools", ...HELPER_DENY, ...deny];
  }

  /** R15 integration helper: the opening message first (a new conversation only), prompts/integrate.md, the allowed and
   *  denied lists, the PERSONAL guard last; an untrusted project's own settings (hooks, permissions) and MCP servers off. */
  integrateArgv(meta: Meta, deny = this.deny(meta), write = true): string[] {
    const i = meta.integrate!;
    return [...this.cfg.command, ...(meta.resumeId ? [] : [i.opening]),
      "--settings", this.settingsArg(meta, deny), ...this.rcArg(meta),
      ...(meta.resumeId ? ["--resume", meta.resumeId] : ["--session-id", meta.claudeSessionId!]),
      ...this.appendArg(meta, join(APAD_DIR, "prompts", "integrate.md"), [], write),
      ...(i.untrusted ? ["--setting-sources", "user", "--strict-mcp-config"] : []),
      "--allowedTools", ...integrateTools(i.pb, meta.path), "--disallowedTools", ...INTEGRATE_DENY, ...deny];
  }
  /** The integration helper in a listed project: one live per folder (a second call returns it); `resumeId` continues
   *  an earlier one of the same folder with the same instructions and lists. */
  integrate(o: { path: string; name: string; pb: string; untrusted: boolean; opening: string; resumeId?: string | null; label?: string; cols?: unknown; rows?: unknown }): [Session, boolean] {
    const live = [...this.sessions.values()].find((s) => s.meta.integrate && s.running && key(s.meta.path) === key(o.path));
    if (live) return [live, false];
    const meta: Meta = { id: crypto.randomUUID(), path: o.path, name: o.name, label: cleanLabel(o.label), mode: "integrate", resumeId: o.resumeId ?? null, extra: [],
      claudeSessionId: o.resumeId ?? crypto.randomUUID(), transcriptPath: null, startedAt: new Date().toISOString(), endedAt: null, exitCode: null, state: "live",
      integrate: { pb: o.pb, untrusted: o.untrusted, opening: o.opening } };
    const argv = this.buildArgv(meta); // may refuse (409): the guard is not droppable
    const s = new Session(meta, this, CLAMP(o.cols, COLS[0], COLS[1], 120), CLAMP(o.rows, ROWS[0], ROWS[1], 32));
    s.spawn(argv, this.cfg);
    this.sessions.set(meta.id, s);
    this.changed();
    return [s, true];
  }

  /** A portal task (R10): fixed argv in a visible PTY in PERSONAL/work; one live run per task id, the
   *  previous (ended) run of the same task is replaced. */
  task(taskId: string, title: string, argv: string[], cols?: unknown, rows?: unknown): [Session, boolean] {
    const live = [...this.sessions.values()].find((s) => s.meta.mode === "task" && s.meta.taskId === taskId && s.running);
    if (live) return [live, false];
    for (const s of [...this.sessions.values()]) if (s.meta.mode === "task" && s.meta.taskId === taskId) void this.remove(s.id);
    // D60: tasks run in PERSONAL/work — a Claude Code task's own .claude/ lands there, never in the program
    const meta: Meta = { id: crypto.randomUUID(), path: ensureWork(this.work), name: title, label: "", mode: "task", resumeId: null, extra: [], rawArgv: argv, taskId,
      claudeSessionId: null, transcriptPath: null, startedAt: new Date().toISOString(), endedAt: null, exitCode: null, state: "live" };
    const s = new Session(meta, this, CLAMP(cols, COLS[0], COLS[1], 120), CLAMP(rows, ROWS[0], ROWS[1], 32));
    s.spawn(argv, this.cfg);
    this.sessions.set(meta.id, s);
    this.changed();
    return [s, true];
  }

  /** R12: relaunch a session that stopped right away, without APAD's optional flags. */
  retryReduced(id: string, cols?: unknown, rows?: unknown): Session {
    const old = this.sessions.get(id);
    if (!old || old.running) throw Object.assign(new Error("only a session that has ended can be retried"), { status: 409 });
    const m = old.meta;
    // QG-14: one retry only, enforced here (not just in the portal)
    if (m.reduced) throw Object.assign(new Error("this session already is the retry without APAD's extras — the next step is in APAD menu → Check APAD"), { status: 409 });
    const evidence = old.tailText().split(/\r?\n/).some((l) => ERROR_LINE.test(l) && APAD_OPTION.test(l)); // D123 G5: an error line of the first exit named one of APAD's options
    const s = this.onceMore(m, () => {
    if (m.mode === "helper" || m.mode === "playbook" || m.mode === "sync" || m.mode === "fix" || m.mode === "apaddir" || m.integrate) {
      const meta: Meta = { ...m, id: crypto.randomUUID(), reduced: true, quickExit: false, startedAt: new Date().toISOString(), endedAt: null, exitCode: null, exitSignal: null, state: "live", closedByUser: false, claudeSessionId: crypto.randomUUID() };
      const argv = this.buildArgv(meta); // refused (409) before the old entry goes: these always need the PERSONAL guard
      void this.remove(id);
      const s = new Session(meta, this, CLAMP(cols, COLS[0], COLS[1], 120), CLAMP(rows, ROWS[0], ROWS[1], 32));
      s.spawn(argv, this.cfg); this.sessions.set(meta.id, s); this.changed(); return s;
    } else {
      // a first message that never arrived goes again; one that did stays out, and its conversation goes on where there is one
      const o = { path: m.path, name: m.name, cols, rows, label: m.label, workTask: m.workTask, given: m.given, reduced: true };
      const s = this.create(!old.reached() ? { ...o, mode: m.mode, resumeId: m.resumeId, extra: m.extra, say: m.say }
        : { ...o, ...(old.canResume() ? { mode: "resume" as Mode, resumeId: m.claudeSessionId } : { mode: m.mode, resumeId: m.resumeId }), ...this.later(m.extra) });
      void this.remove(id); return s;
    } });
    s.meta.reducedEvidence = evidence;
    return s;
  }

  /** R10-01: the same session again without --remote-control (same mode, label, options); the old entry goes. */
  retryWithoutRc(id: string): Session | null {
    const old = this.sessions.get(id);
    if (!old || old.running) return null;
    const m = old.meta, fresh = m.mode === "new" || m.mode === "helper" || m.mode === "playbook" || m.mode === "sync" || m.mode === "fix" || m.mode === "apaddir" || (m.integrate && !m.resumeId);
    const reached = old.reached();
    if (fresh && reached) return null; // Claude Code took the option and the message: its end has another cause, and Resume continues it
    const meta: Meta = { ...m, ...(reached ? this.later(m.extra) : {}), id: crypto.randomUUID(), noRc: true, retryOf: m.id, rc: undefined, quickExit: false, startedAt: new Date().toISOString(), endedAt: null, exitCode: null, exitSignal: null, state: "live", closedByUser: false,
      claudeSessionId: fresh ? crypto.randomUUID() : m.claudeSessionId, transcriptPath: fresh ? null : m.transcriptPath };
    const s = this.onceMore(meta, () => { const argv = this.buildArgv(meta), s = new Session(meta, this, old.cols, old.rows); void this.remove(id); s.spawn(argv, this.cfg); this.sessions.set(meta.id, s); this.changed(); return s; });
    // it runs without the option → this Claude Code refuses it: later sessions of this run leave it out at once
    setTimeout(() => { if (s.running) this.rcRefused = true; }, (WIN ? 8000 : 4000) + 500);
    return s;
  }

  /** At most one live helper; returns [session, created]. */
  helper(cols?: unknown, rows?: unknown): [Session, boolean] {
    return this.special("helper", ensureWork(this.work), "Settings helper", null, cols, rows); // D60: in PERSONAL/work
  }

  /** Special session kinds (helper / playbook / sync): fixed folder outside normal confinement, at most
   *  one live per kind (a second call returns the live one), old entries of that kind replaced.
   *  `argv` (after the command; "@SETTINGS" = the status-line injection) overrides the default.
   *  `fix`: what it solves (server/fixes.ts, which has looked for a running one): always a new one, its message first in `argv`. */
  special(kind: Mode, path: string, name: string, argv: string[] | null, cols?: unknown, rows?: unknown, fix?: string, given?: Given): [Session, boolean] {
    const same = (s: Session) => s.meta.mode === kind && (!fix || (s.meta.workTask === fix && !s.running)), live = [...this.sessions.values()].find((s) => same(s) && s.running);
    if (live) return [live, false];
    const meta: Meta = { id: crypto.randomUUID(), path, name, label: "", mode: kind, resumeId: null, extra: [],
      claudeSessionId: crypto.randomUUID(), transcriptPath: null, startedAt: new Date().toISOString(), endedAt: null, exitCode: null, state: "live", ...(fix ? { workTask: fix, say: argv![0] } : {}), ...(given ? { given } : {}) };
    if (argv) meta.argvOverride = argv.map((a) => (a === "@SESSION_ID" ? meta.claudeSessionId! : a));
    else if (kind !== "helper") meta.argvOverride = ["@SETTINGS", "--session-id", meta.claudeSessionId!];
    const full = this.buildArgv(meta); // may refuse (409) — before the old entry of this kind goes
    for (const s of [...this.sessions.values()]) if (same(s)) void this.remove(s.id);
    const s = new Session(meta, this, CLAMP(cols, COLS[0], COLS[1], 120), CLAMP(rows, ROWS[0], ROWS[1], 32));
    s.spawn(full, this.cfg);
    this.sessions.set(meta.id, s);
    this.changed();
    return [s, true];
  }

  /** What the installed Claude Code's own help says of each option's words (set from the probe) */
  takes: ReadonlyMap<string, Words> = new Map();
  /** The options for a start after the first one, and what was left out of them (said in the page and in the log, never with a text of the user's). */
  private later(extra: string[]): { extra: string[]; leftOut: string[] } {
    const { keep, left } = optionsOnly(extra, this.takes);
    if (left.length) console.error(`APAD: a session goes on without ${left.join(", ")}`);
    return { extra: keep, leftOut: left };
  }

  /** The exact argv a launch would run (QB-02: shown in the launch dialog before anything runs). */
  preview(o: LaunchOpts): string[] { return this.buildArgv(this.makeMeta(o), false); }

  create(o: LaunchOpts): Session {
    // QG-02/QG-11: a launch mode or option this Claude Code (or wrapper) cannot take gets its own plain reason, before launch
    const known = Object.keys(this.caps).length > 0;
    const no = (msg: string) => Object.assign(new Error(msg), { status: 409 });
    const wrap = (opt: string) => this.rejected.includes(opt) ? `the configured Claude command does not accept ${opt}` : `this Claude Code has no ${opt} option`;
    const fix = (opt: string) => this.rejected.includes(opt) ? "change the command in APAD menu → Settings" : "Check APAD shows how to update Claude Code";
    if (known && o.mode === "continue" && this.caps.continue === false) throw no(`${wrap("--continue")}, so "continue the last conversation" is not available — start a new session (${fix("--continue")})`);
    if (known && o.mode === "pick" && this.caps.resume === false) throw no(`${wrap("--resume")}, so "pick a past conversation" is not available — start a new session (${fix("--resume")})`);
    if (this.rejectsFlags && (o.extra ?? []).some((a) => /^--(settings|session-id|append-system-prompt-file|allowed-?tools|disallowed-?tools)\b/i.test(a)))
      throw no("the configured Claude command rejects options like this one (it is a wrapper that does not pass them on) — change the command in APAD menu → Settings, or leave the option out");
    const meta = this.makeMeta(o);
    const s = new Session(meta, this, CLAMP(o.cols, COLS[0], COLS[1], 120), CLAMP(o.rows, ROWS[0], ROWS[1], 32));
    s.spawn(this.buildArgv(meta), this.cfg);
    this.sessions.set(meta.id, s);
    this.changed();
    void this.readTitles(meta.id); // one that goes on has its name already
    return s;
  }

  /** The names of the conversations, of one session or all, where they changed; the pages are told. */
  async readTitles(id?: string): Promise<void> {
    let any = false; for (const s of id ? [this.sessions.get(id)] : [...this.sessions.values()]) if (s && await s.readTitle()) any = true;
    if (any) this.told();
  }

  /** When APAD's sessions used each folder last, by its key(). The end of one that the server's own end interrupted is only when that was noticed. */
  used(): Map<string, number> {
    const out = new Map<string, number>();
    for (const { meta: m, turn } of this.sessions.values()) { if (m.mode === "task") continue; const k = key(m.path); out.set(k, Math.max(out.get(k) ?? 0, Date.parse(m.startedAt) || 0, turn?.at ?? 0, (m.state === "ended" && Date.parse(m.endedAt ?? "")) || 0)); }
    return out;
  }

  private makeMeta(o: LaunchOpts): Meta {
    const mode: Mode = o.mode ?? "new";
    if (mode === "resume" && !UUID.test(o.resumeId ?? "")) throw new Error("resumeId must be a session UUID");
    const why = (opt: string) => this.rejected.includes(opt) ? `(the configured Claude command does not accept ${opt}) — change the command in APAD menu → Settings` : "(it is too old) — APAD menu → Check APAD can update it";
    if ((mode === "resume" || mode === "pick") && this.caps.resume === false) throw Object.assign(new Error(`This Claude Code cannot resume conversations ${why("--resume")}`), { status: 409 });
    if (mode === "continue" && this.caps.continue === false) throw Object.assign(new Error(`This Claude Code cannot continue conversations ${why("--continue")}`), { status: 409 });
    let extra = o.extra ?? [];
    if (mode !== "new") extra = stripSessionFlags(extra); // only legacy entries (new input is refused upstream)
    return {
      id: crypto.randomUUID(), path: o.path, name: o.name, label: cleanLabel(o.label), mode,
      resumeId: mode === "resume" ? o.resumeId! : null, extra,
      // fresh session: its Claude session id is chosen up front (`--session-id`);
      // otherwise it is learnt from the first status-line capture.
      claudeSessionId: mode === "new" && !hasSessionFlag(extra) ? crypto.randomUUID() : mode === "resume" ? o.resumeId! : null,
      transcriptPath: null,
      startedAt: new Date().toISOString(), endedAt: null, exitCode: null, state: "live", reduced: !!o.reduced, ...(o.say ? { say: o.say } : {}), ...(o.workTask ? { workTask: o.workTask } : {}), ...(o.given ? { given: o.given } : {}), ...(o.leftOut?.length ? { leftOut: o.leftOut } : {}),
    };
  }

  /** Relaunch a non-live session as `claude --resume <its claude session id>`; replaces the old entry. Its options come
   *  along, a first message among them (also in an entry an earlier version saved) does not: the conversation has it. */
  async resume(id: string, cols?: unknown, rows?: unknown): Promise<Session> {
    const old = this.sessions.get(id);
    if (!old) throw Object.assign(new Error("no such session"), { status: 404 });
    if (!old.canResume()) throw Object.assign(new Error("nothing to resume (no conversation recorded)"), { status: 409 });
    if (old.meta.integrate) { // R15: the same instructions, lists and guard as when it started
      const [s] = this.integrate({ path: old.meta.path, name: old.meta.name ?? basename(old.meta.path), ...old.meta.integrate, resumeId: old.meta.claudeSessionId, label: old.meta.label, cols, rows });
      if (s.id !== id) await this.remove(id);
      return s;
    }
    const s = this.onceMore(old.meta, () => this.create({ path: old.meta.path, name: old.meta.name, cols, rows, mode: "resume", resumeId: old.meta.claudeSessionId,
      ...this.later(old.meta.extra), label: old.meta.label, workTask: old.meta.workTask, given: old.meta.given }));
    await this.remove(id);
    return s;
  }

  setLabel(id: string, label: unknown): boolean {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.meta.label = cleanLabel(label);
    this.changed();
    return true;
  }

  /** D124: a Claude Code session of `dir` (or a folder in it) in the middle of a turn, by what the server can tell:
   *  Enter was pressed in it after its last finished turn (D111's Stop-hook mark), or its hooks say that the turn goes on
   *  (D131: also after an end that was held back, whose mark is there too), and it printed within the last
   *  2 minutes. Its name, or null. A turn waiting longer than that on a question counts as not running. */
  turnBusy(dir: string): string | null {
    const now = Date.now();
    for (const s of this.openIn(dir)) {
      let done = 0; try { done = Number(readFileSync(this.usage.doneFile(s.id), "utf8").trim()) || 0; } catch {}
      if ((s.lastEnterAt > done || s.turn?.s === "work" || s.turn?.s === "ask") && now - s.lastOutAt < 120_000) return s.name;
    }
    return null;
  }
  /** The running Claude Code sessions of `dir` or a folder in it. */
  private openIn(dir: string): Session[] {
    const d = real(dir) ?? dir;
    return [...this.sessions.values()].filter((s) => { if (!s.running || s.meta.mode === "task") return false; const p = real(s.meta.path) ?? s.meta.path; return samePath(p, d) || inside(p, d); });
  }
  /** What a session that is about to start in `dir` is told of the others there. */
  others(dir: string): Others { return { open: this.openIn(dir).length, busy: !!this.turnBusy(dir) }; }

  /** D111: the running sessions whose Claude Code finished a turn since the last call, with when. `goesOn`: it is
   *  not finished, helpers work on or one of them asks, teammates left out (D131 g; the hook writes the turn's mark before this one), or a hook held
   *  that end back (j). An end of which that is not known yet comes with a later call. */
  pollDone(): { id: string; at: number; goesOn: boolean }[] {
    const out: { id: string; at: number; goesOn: boolean }[] = [];
    for (const s of this.sessions.values()) {
      const at = s.running ? this.usage.pollDone(s.id, false) : null; if (at === null) continue;
      const t = this.usage.turn(s.id), end = t ? this.endOf(s.id, t) : "ended";
      if (end === "open" || (t?.s === "done" && t.what !== "error" && t.at > at)) continue; // the second: the mark is of a later end, whose own time is about to be written
      this.usage.pollDone(s.id); out.push({ id: s.id, at, goesOn: end === "held" || goesOn(t) });
    }
    return out;
  }
  private ends = new Map<string, { at: number; end: "ended" | "held" }>();
  private summaries = noSummaries();
  /** D131 (j): did that end of a turn hold? What is known once is not read again. */
  private endOf(id: string, t: Turn): "ended" | "held" | "open" {
    const known = this.ends.get(id); if (known?.at === t.at) return known.end;
    const end = endOf(t, Date.now(), limit(HOOKS_MS), this.summaries); if (end !== "open") this.ends.set(id, { at: t.at, end });
    return end;
  }

  /** D131: one text of a session for a page: one line, what looks like a key hidden (set by the server, which knows the saved secrets). */
  hide: (t: string) => string = plainText;
  /** D131: takes over what the sessions' hooks said last; the pages are told only when something in it changed. */
  pollTurns(): boolean {
    let any = false; const now = Date.now(), all = (x?: string[]) => x?.map((v) => this.hide(v));
    for (const s of this.sessions.values()) {
      if (!s.running || !s.turns) continue;
      const told = this.usage.turn(s.id), old = s.turn, fresh = !!told && told.at > (old?.at ?? 0), end = fresh && told.s === "done" ? this.endOf(s.id, told) : "ended";
      const t: Turn | null = end === "held" ? { s: "work", at: told!.at, from: told!.from } : told; // the agent goes on
      if (t && fresh && end !== "open") {
        s.turn = { ...t, text: all(t.text), choices: t.choices?.map((c) => all(c)!) }; s.limit = null;
        const said = ({ at, tool, agent, ...x }: Turn) => JSON.stringify(x); any ||= !old || t.s === "done" || said(s.turn) !== said(old);
      }
      if (!s.turn || !mayBeLimit(s.turn)) continue;
      const was = s.limit; s.limit = limitOf(was, s.turn, limitReset(this.usage.account, this.usage.sessions.get(s.id)?.model ?? null, now, s.turn.plan, s.turn.at), now);
      any ||= was?.until !== s.limit?.until || was?.reset !== s.limit?.reset;
    }
    if (any) this.told(); return any;
  }

  /** D131: the user has seen what this session showed at `at` (one of the times it gave), on whichever page. false = no such session. */
  seen(id: string, at: number): boolean {
    const s = this.sessions.get(id); if (!s) return false;
    if (!(at > 0) || at > s.newest()) throw Object.assign(new Error("at must be the time of a result this session has shown"), { status: 400 });
    if (at > (s.meta.seenAt ?? 0)) { s.meta.seenAt = at; this.changed(); }
    return true;
  }

  /** Learn Claude's session id / transcript from the status-line capture. */
  pollUsage(): boolean {
    let any = false;
    for (const s of this.sessions.values()) {
      if (!s.running || !this.usage.poll(s.id)) continue;
      any = true;
      const u = this.usage.sessions.get(s.id)!;
      if (u.claudeSessionId && (u.claudeSessionId !== s.meta.claudeSessionId || u.transcriptPath !== s.meta.transcriptPath)) {
        s.meta.claudeSessionId = u.claudeSessionId; s.meta.transcriptPath = u.transcriptPath;
        this.changed(); void this.readTitles(s.id);
      }
    }
    return any;
  }

  list() {
    let all: { path: string }[] | null = null; const listed = () => (all ??= this.listed()); // the folders are read once for the whole list
    return [...this.sessions.values()].map((s) => s.info(listed));
  }

  /** Kill a live session; it stays listed as ended (final screen viewable) until dismissed. */
  async kill(id: string): Promise<boolean> {
    const s = this.sessions.get(id);
    if (!s) return false;
    if (s.running) s.meta.closedByUser = true; // QC-13: the page says "closed by you", not a signal exit code
    await s.kill();
    return true;
  }

  /** "End session" in the panel: it leaves the list only where nothing is lost by that (`returns`); else it stays under
   *  Stopped, as it was, with its last screen. null = no such session. */
  async end(id: string): Promise<{ removed: boolean } | null> {
    if (!(await this.kill(id))) return null;
    const removed = !!this.sessions.get(id)?.returns();
    if (removed) await this.remove(id);
    return { removed };
  }

  /** Kill (if running) and forget a session (dismiss). */
  async remove(id: string): Promise<boolean> {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.typed = true; // dismissed: its end is the owner's doing (no retry without Remote Control)
    await s.kill();
    this.sessions.delete(id);
    for (const v of s.viewers) v.close(1000, "session removed");
    rmSync(join(this.screens, `${id}.bin`), { force: true });
    rmSync(this.promptFile(id), { force: true }); rmSync(join(this.state, "prompts", `${id}.settings.json`), { force: true });
    this.faultDirs.delete(id);
    this.usage.forget(id); this.ends.delete(id);
    this.changed();
    return true;
  }

  /** Server shutdown: live sessions end as "interrupted" (resumable), screens saved. */
  async shutdown() {
    this.stopping = true;
    const live = [...this.sessions.values()].filter((s) => s.running);
    // keep what the user last saw: claude clears its UI when it gets SIGHUP
    for (const s of live) this.saveScreen(s);
    await Promise.all(live.map((s) => s.kill()));
    await Bun.sleep(200);
    for (const s of live) if (s.meta.state === "live") { s.meta.state = "interrupted"; s.meta.endedAt = new Date().toISOString(); }
    this.save();
  }
}

const goesOn = (t: Turn | null) => !!t && !t.over && (t.s === "work" || t.s === "ask");

/** D95: the name Remote Control shows for a session: "‹device› · ‹project› · ‹label›" (helpers by their job). */
export function rcName(device: string, meta: Pick<Meta, "mode" | "name" | "path" | "label" | "integrate">): string {
  const clean = (t: string) => t.replace(/\s+/g, " ").replace(/[\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  const what = meta.mode === "helper" ? "APAD settings helper" : meta.mode === "sync" ? "playbook sync" : meta.mode === "playbook" ? "playbook"
    : meta.integrate ? `integrate ${meta.name || basename(meta.path)}` : meta.name || basename(meta.path);
  return [clean(device), clean(what), clean(meta.label || "")].filter(Boolean).join(" · ").slice(0, 80);
}
