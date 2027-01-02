// Usage capture (M3): every APAD-launched session gets a status-line wrapper (server/statusline.ts)
// injected with `claude --settings`. The wrapper saves Claude Code's status JSON to
// PERSONAL/state/usage/<apad id>.json and runs the user's own status-line command unchanged.
// The server polls those files (cheap stat) and keeps per-session + account-level summaries.
import { startFile } from "./notes-start";
import { askedFile } from "./report-ask";
import { reportMarks } from "./reportend";
import { closeTurn, closeTurns, readTurn, turnFile, type Turn } from "./turnmark";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { APAD_DIR, type Config } from "./config";
import { bunCommand } from "./hookcommand";
export { bunCommand };
import { writeAtomic } from "./os";
import { checkWrite } from "./layout";

export const WRAPPER = join(APAD_DIR, "server", "statusline.ts");

/** Claude's config dir as the child will see it. */
export function claudeDir(cfg: Config): string {
  return cfg.configDir || process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

function readStatusLine(file: string): Record<string, unknown> | null | undefined {
  try {
    const j = JSON.parse(readFileSync(file, "utf8"));
    if (!j || typeof j !== "object" || !("statusLine" in j)) return undefined; // not set here
    const sl = j.statusLine;
    return sl && typeof sl === "object" ? sl : null; // null = explicitly unset
  } catch { return undefined; }
}

/** The status line the session would have without APAD: local > project > user settings
 *  (same precedence as Claude Code; managed settings would override ours anyway). */
export function originalStatusLine(cfg: Config, projectDir: string, projectSettings = true): Record<string, unknown> | null {
  // projectSettings false (QJ-01): a project of someone else — its own settings are switched off for the session
  // (`--setting-sources user`), so its status-line command must not come back in through APAD's wrapper
  for (const f of [...(projectSettings ? [join(projectDir, ".claude", "settings.local.json"), join(projectDir, ".claude", "settings.json")] : []),
    join(claudeDir(cfg), "settings.json")]) {
    const sl = readStatusLine(f);
    if (sl !== undefined) return sl;
  }
  return null;
}

/** The status-line command APAD injects (R11: one wrapper, server/statusline.ts, on both systems).
 *  Linux: sh reads it — full, quoted paths. Windows: Claude Code runs it through Git Bash OR PowerShell, which
 *  agree only on a bare program name followed by single-quoted words: `bun.exe '<C:/…/statusline.ts>' <id> <b64>`
 *  (the user's own Bun, else APAD's, appended to the session's PATH by childEnv). `bun.exe`, never `bun`: Git Bash
 *  takes a file named exactly `bun` first, and a folder used on both systems holds Linux's `runtime/bun` beside
 *  `runtime/bun.exe` ("cannot execute binary file"). The session id and the
 *  original command travel as [A-Za-z0-9_-] only; null = this folder's path cannot be written that way. */
export function wrapperCommand(usageFile: string, origCmd: string): string | null {
  const id = basename(usageFile).replace(/\.json$/, ""), b64 = origCmd ? Buffer.from(origCmd, "utf8").toString("base64url") : "-";
  return bunCommand(WRAPPER, [id, b64]);
}
/** D111: Claude Code's Stop hook (it has finished its turn and waits for the user) → server/donehook.ts marks
 *  <usage dir>/<id>.done; the server sees the mark change and the portal plays the done sound (setting done_sound). */
export const DONE_HOOK = join(APAD_DIR, "server", "donehook.ts");
export function doneHookCommand(usageFile: string): string | null {
  return bunCommand(DONE_HOOK, [basename(usageFile).replace(/\.json$/, "")]);
}

/** Artifact copies: the PostToolUse hook after an artifact publish → server/artifacthook.ts hands the call to the server
 *  through <usage dir>/<id>.artifacts/ and returns the server's answer to Claude. */
/** The hook's matcher (any artifact server's name; Docs only by their export); server/artifacts.ts reads the same tools. */
export const TOOL_MATCHER = "^mcp__(.+__(publish_version|publish_files|edit_version)|claude_ai_Claude_Docs__export)$";
export const ARTIFACT_HOOK = join(APAD_DIR, "server", "artifacthook.ts");
export function artifactHookCommand(usageFile: string): string | null {
  return bunCommand(ARTIFACT_HOOK, [basename(usageFile).replace(/\.json$/, "")]);
}
/** D121 Usage cutoff notes: the PostToolUse (every tool) and UserPromptSubmit hook → server/cutoffhook.ts reads the
 *  account usage and, once per threshold per window, tells Claude to record its resume point before the cutoff. */
export const CUTOFF_HOOK = join(APAD_DIR, "server", "cutoffhook.ts");
export function cutoffHookCommand(usageFile: string, event: "PostToolUse" | "UserPromptSubmit", facts = ""): string | null {
  return bunCommand(CUTOFF_HOOK, [basename(usageFile).replace(/\.json$/, ""), event, ...(facts ? [facts] : [])]);
}

/** D131: the hook that says a session waits for an answer or was stopped → server/turnhook.ts marks <usage dir>/<id>.turn. */
export const TURN_HOOK = join(APAD_DIR, "server", "turnhook.ts");
export function turnHookCommand(usageFile: string, event: string): string | null {
  return bunCommand(TURN_HOOK, [basename(usageFile).replace(/\.json$/, ""), event]);
}

/** D123 (o): the hook before a command or a connected service's tool runs → server/reportguard.ts; `facts`: reportend.ts packFacts. */
/** Each call it takes starts one program, so of the connected services' tools only those that could post, open a page or run
 *  something, by their names; every command, since any may (the settings know no list of the harmless ones). */
export const GUARD_MATCHER = "^(Bash|PowerShell|Monitor|mcp__.*(ssue|omment|raphql|equest|ttp|etch|url|Url|avigate|[Oo]pen|rowse|hell|ash|erminal|xec|ommand|cript).*)$"; // (without the first letter where it may be a capital)
export const REPORT_GUARD = join(APAD_DIR, "server", "reportguard.ts");
export function reportGuardCommand(usageFile: string, facts: string): string | null {
  return bunCommand(REPORT_GUARD, [basename(usageFile).replace(/\.json$/, ""), ...(facts ? [facts] : [])]);
}

/** D101 (k): the hook that lets the first prompt wait for the project's private notes → server/notesstarthook.ts reads
 *  <usage dir>/<id>.notes.json, which the server writes. */
export const NOTES_START_HOOK = join(APAD_DIR, "server", "notesstarthook.ts");
export function notesStartCommand(usageFile: string): string | null {
  return bunCommand(NOTES_START_HOOK, [basename(usageFile).replace(/\.json$/, "")]);
}

/** `--settings` JSON that wraps the original status line (keeps its padding/refresh options). */
export function statusLineSettings(cfg: Config, projectDir: string, usageFile: string, projectSettings = true): string {
  const orig = originalStatusLine(cfg, projectDir, projectSettings);
  const origCmd = orig && orig.type === "command" && typeof orig.command === "string" ? orig.command : "";
  const command = wrapperCommand(usageFile, origCmd);
  if (!command) return JSON.stringify({}); // usage numbers unavailable for this folder; the user's own status line stays
  const sl: Record<string, unknown> = { ...(orig ?? {}), type: "command", command };
  return JSON.stringify({ statusLine: sl });
}

/** resetsAt: epoch ms. into: the time into the window in Claude Code's own words ("1h 45m of 5h") and when it said so;
 *  only `/usage` reports it (D71). */
export interface Window { pct: number; resetsAt: number | null; into?: { text: string; at: number } }
export interface SessionUsage {
  at: number; // capture time (file mtime, epoch ms)
  claudeSessionId: string | null;
  transcriptPath: string | null;
  model: string | null;
  modelId: string | null;
  ctxPct: number | null;
  costUsd: number | null;
}
export interface ModelWindow extends Window { name: string }
/** from: an APAD session id, "native" (D71 `/usage`) or "machine" (D70 HUD heartbeat, the fallback).
 *  models: the per-model weekly windows, only `/usage` reports them; kept (with their own time) when a status line
 *  brings newer 5h/week numbers. */
export interface AccountUsage { at: number; fiveHour: Window | null; sevenDay: Window | null; from: string; models?: ModelWindow[]; modelsAt?: number }

/** D131: when the limit that ended a turn at `at` resets, null = not known. `plan` = the limit Claude Code named (turnmark.ts): that window counts
 *  whatever its number says (it may be older than the refusal), as long as it had begun by then: later numbers are of the window after it. Beside
 *  it, and alone where no limit was named, the windows at 100 %; one of a model for a session with that model only. The latest reset counts. */
export function limitReset(a: AccountUsage | null, model: string | null, now: number, plan?: string, at = now): number | null {
  const H = 3600e3, [named, span] = plan === "session" ? [a?.fiveHour, 5 * H] : plan === "weekly" ? [a?.sevenDay, 168 * H] : [plan ? a?.models?.find((w) => w.name.toLowerCase().includes(plan)) : null, 168 * H];
  const its = named?.resetsAt && named.resetsAt > now && named.resetsAt - span <= at ? named.resetsAt : 0;
  const own = (a?.models ?? []).filter((w) => model?.toLowerCase().includes(w.name.toLowerCase()));
  const ahead = [a?.fiveHour, a?.sevenDay, ...own].map((w) => (w && w.pct >= 100 && w.resetsAt && w.resetsAt > now ? w.resetsAt : 0));
  return Math.max(its, ...ahead) || null;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);
function win(w: any): Window | null {
  const pct = num(w?.used_percentage);
  if (pct === null) return null;
  const r = num(w?.resets_at);
  return { pct, resetsAt: r === null ? null : r * 1000 }; // Claude Code sends epoch seconds
}

export function summarize(j: any, at: number): { session: SessionUsage; account: Omit<AccountUsage, "from"> | null } {
  const session: SessionUsage = {
    at,
    claudeSessionId: str(j?.session_id),
    transcriptPath: str(j?.transcript_path),
    model: str(j?.model?.display_name),
    modelId: str(j?.model?.id),
    ctxPct: num(j?.context_window?.used_percentage),
    costUsd: num(j?.cost?.total_cost_usd),
  };
  const fh = win(j?.rate_limits?.five_hour), sd = win(j?.rate_limits?.seven_day);
  return { session, account: fh || sd ? { at, fiveHour: fh, sevenDay: sd } : null };
}

export class UsageStore {
  readonly dir: string;
  private accountFile: string;
  private mtimes = new Map<string, number>();
  readonly sessions = new Map<string, SessionUsage>();
  account: AccountUsage | null = null;

  constructor(state: string, private billingOf: () => "subscription" | "api") {
    checkWrite(state, "usage");
    this.dir = join(state, "usage");
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.accountFile = join(state, "usage-account.json");
    try { this.account = JSON.parse(readFileSync(this.accountFile, "utf8")); } catch {}
  }

  file(id: string) { return join(this.dir, `${id}.json`); }

  /** Re-read the capture file of a session if it changed. Returns true if anything changed. */
  poll(id: string): boolean {
    const f = this.file(id);
    let m: number;
    try { m = statSync(f).mtimeMs; } catch { return false; }
    if (this.mtimes.get(id) === m) return false;
    this.mtimes.set(id, m);
    let j: any;
    try { j = JSON.parse(readFileSync(f, "utf8")); } catch { return false; } // partial file: next poll
    const { session, account } = summarize(j, Math.round(m));
    this.sessions.set(id, session);
    if (account && (!this.account || account.at >= this.account.at)) this.setAccount({ ...account, from: id });
    return true;
  }

  /** Keeps what only `/usage` reports (the per-model windows, the time into a window that is still the same one: its
   *  reset did not move) across newer status-line numbers; persisted atomically. */
  private setAccount(a: AccountUsage) {
    const prev = this.account;
    if (!a.models && prev?.models) { a.models = prev.models; a.modelsAt = prev.modelsAt; }
    if (a.from !== "native") for (const k of ["fiveHour", "sevenDay"] as const) {
      const w = a[k], p = prev?.[k];
      if (w?.resetsAt && p?.into && p.resetsAt && Math.abs(w.resetsAt - p.resetsAt) < 10 * 60e3) w.into = p.into; // a new window's reset is hours later
    }
    this.account = a;
    try { writeAtomic(this.accountFile, JSON.stringify(this.account)); } catch {}
  }

  /** D71 the primary source: Claude Code's own `/usage` answer. */
  native: Record<string, unknown> | null = null;
  setNative(u: { fiveHour: Window | null; sevenDay: Window | null; models: ModelWindow[] }, at: number) {
    this.setAccount({ at, fiveHour: u.fiveHour, sevenDay: u.sevenDay, models: u.models, modelsAt: at, from: "native" });
  }

  /** D70 Plan limits from any Claude Code session on this computer, not only APAD's: the Claude HUD (R14, the
   *  status line APAD guarantees) keeps the last status JSON it got in <config dir>/plugins/claude-hud/heartbeat.json.
   *  Only its rate_limits are taken, and only when newer than what APAD has. Missing / other shape → nothing.
   *  D71: only a fallback — not read while `/usage` works (`nativeWorks`). */
  private hudMtime = 0;
  pollMachine(claudeConfigDir: string, nativeWorks = false): boolean {
    if (nativeWorks) return false;
    const f = join(claudeConfigDir, "plugins", "claude-hud", "heartbeat.json");
    let m: number;
    try { m = Math.round(statSync(f).mtimeMs); } catch { return false; }
    if (m === this.hudMtime) return false;
    this.hudMtime = m;
    if (this.account && this.account.at >= m) return false;
    let j: any;
    try { j = JSON.parse(readFileSync(f, "utf8")); } catch { return false; }
    const { account } = summarize({ rate_limits: j?.stdin?.rate_limits }, m);
    if (!account) return false;
    this.setAccount({ ...account, from: "machine" });
    return true;
  }

  forget(id: string) {
    this.sessions.delete(id); this.mtimes.delete(id); this.doneSeen.delete(id);
    rmSync(this.file(id), { force: true }); rmSync(this.doneFile(id), { force: true }); rmSync(turnFile(this.dir, id), { force: true });
    rmSync(startFile(this.dir, id), { force: true }); // D101 (k)
    rmSync(join(this.dir, `${id}.artifacts`), { recursive: true, force: true }); // the artifact hand-off folder
    rmSync(join(this.dir, `${id}.cutoff`), { recursive: true, force: true }); // D121: the cutoff notes given
    for (const x of ["hooks", "faults"]) rmSync(join(this.dir, `${id}.${x}`), { recursive: true, force: true }); // D123 S8: the session's fault folder
    for (const f of [askedFile(this.dir, id), ...reportMarks(this.dir, id)]) rmSync(f, { force: true }); // D123 (n), (o): its requests to report a problem of APAD, the guard's marks
  }

  /** D111: the turn-end mark of a session (written by server/donehook.ts). */
  doneFile(id: string) { return join(this.dir, `${id}.done`); }
  private doneSeen = new Map<string, number>();
  private readonly started = Date.now();
  /** The time of a turn end newer than the last one seen (and than this server's start), else null. Reads the few
   *  bytes of the mark on every poll instead of gating on its mtime: on FAT/exFAT (2 s timestamps) two turn ends
   *  within one tick keep the same mtime, and only the hook's own clock time tells them apart. */
  pollDone(id: string, take = true): number | null {
    let at: number;
    try { at = Number(readFileSync(this.doneFile(id), "utf8").trim()); } catch { return null; }
    if (!Number.isFinite(at)) return null; // partial file: next poll
    const last = this.doneSeen.get(id) ?? this.started;
    if (at <= last) return null;
    if (take) this.doneSeen.set(id, at); // not taken: the next look finds it again
    return at;
  }

  /** D131: what the session's hooks said last, its words as they came. */
  turn(id: string): Turn | null { return readTurn(turnFile(this.dir, id)); }
  /** The session ended; or every one did, at a server's start: what it asked is kept no longer. */
  closeTurn(id: string) { closeTurn(turnFile(this.dir, id)); }
  closeTurns() {
    closeTurns(this.dir); const state = dirname(this.dir); // also in the state of another computer that used this folder (main.ts installCheck): it may never start here again
    try { for (const n of readdirSync(state)) if (n.startsWith("foreign-")) closeTurns(join(state, n, "usage")); } catch {}
  }

  snapshot() {
    return { billing: this.billingOf(), now: Date.now(), account: this.account, native: this.native,
      sessions: Object.fromEntries(this.sessions) };
  }
}
