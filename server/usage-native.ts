// D71 Native usage: Claude Code reports the plan's usage itself, with no model request and no cost:
// `claude -p /usage --output-format json` → `.result` is text such as (Claude Code 2.1.346 and later)
//   Current session: 10% used · 1h 45m of 5h · resets Jan 5, 3pm (America/New_York)
//   Current week (all models): 50% used · day 2 of 7 · resets Jan 8, 9am (America/New_York)
//   Current week (Fable): 100% used · resets Jan 8, 9:30am (America/New_York)
// and before 2.1.346 without the middle part (time into the window):
//   Current session: 10% used · resets Jan 5, 3pm (America/New_York)
//   Current week (all models): 50% used · resets Jan 8, 9am (America/New_York)
// Middle-part rule: at most one part between "used" and "resets", 1-40 characters of letters, digits, spaces, ":"
// and "." (no "%", no separator, no bracket, not the word "resets"), and only when a reset follows. It is kept, word for
// word, only when it reads as a time or day "of" the window (INTO); any other text is read past.
// The percentage and the reset are read exactly as before; any other line stays a refusal.
// It is APAD's primary source of plan limits. Parsed defensively: an unknown shape → "unavailable", never a guess.
import { mkdirSync } from "node:fs";
import { checkWrite } from "./layout";
import type { Config } from "./config";
import { runClaude } from "./claude";
import { childEnv } from "./sessions";
import type { ModelWindow, Window } from "./usage";
import { flow, owns, type Flow } from "./recorder";

export interface NativeUsage { fiveHour: Window | null; sevenDay: Window | null; models: ModelWindow[] }

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const H = 3600e3, SPAN: Record<string, number> = { session: 5 * H, week: 7 * 24 * H };

/** The offset (ms) of time zone `tz` at instant `t` (UTC + offset = wall clock). Throws on an unknown zone. */
function offsetAt(t: number, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
    .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}
/** Wall-clock time in `tz` → epoch ms (DST-correct: the offset is taken at the result, twice). */
export function zonedTime(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const wall = Date.UTC(y, mo, d, h, mi);
  let t = wall - offsetAt(wall, tz);
  t = wall - offsetAt(t, tz);
  return t;
}
/** Today's date in `tz` at instant `now`. */
function dateIn(now: number, tz: string) {
  const w = now + offsetAt(now, tz), d = new Date(w);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate() };
}

/** "Jan 5, 3:30pm (America/New_York)" | "3:30pm (America/New_York)" | "Jan 5 (America/New_York)" → epoch ms; null = not understood. */
export function parseReset(s: string, now: number): number | null {
  const m = s.trim().match(/^(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?,?\s*)?(?:(\d{1,2})(?::(\d{2}))?\s*([ap]m))?\s*\(([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*|UTC)\)$/i);
  if (!m) return null;
  const [, mon, day, year, hh, mm, ap, tz] = m;
  if (!mon && !hh) return null;
  try {
    const today = dateIn(now, tz);
    let h = 0, mi = 0;
    if (hh) { h = +hh; mi = mm ? +mm : 0; if (h < 1 || h > 12 || mi > 59) return null; h = (h % 12) + (ap.toLowerCase() === "pm" ? 12 : 0); }
    if (mon) {
      const mo = MONTHS.indexOf(mon.toLowerCase()), d = +day;
      if (mo < 0 || d < 1 || d > 31) return null;
      // no year given: the year that puts the date nearest to now (a window is at most a week long)
      const years = year ? [+year] : [today.y - 1, today.y, today.y + 1];
      const ts = years.map((y) => zonedTime(y, mo, d, h, mi, tz));
      return ts.reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a));
    }
    // time only: today in that zone, or tomorrow when that is already more than an hour ago
    let t = zonedTime(today.y, today.mo, today.d, h, mi, tz);
    if (t < now - H) t = zonedTime(today.y, today.mo, today.d + 1, h, mi, tz);
    return t;
  } catch { return null; } // unknown time zone
}

/** D74b Claude Code's answer when the sign-in it runs with has no plan view: the cost summary of API billing
 *  ("Estimated cost: $0.0000 …"). A portable sign-in token (`claude setup-token`) always gets it. */
const COST_VIEW = /^\s*(Estimated|Total) cost:/im;
export const NO_PLAN = "this sign-in shows cost, not plan limits";
/** D74b neither the token nor the config folder's own sign-in can see plan limits: not an error to retry (state "noplan"). */
export const NO_PLAN_TOKEN = "this sign-in doesn't report plan usage (a portable sign-in token, and Claude Code on this computer is not signed in)";

const INTO = /^(?:day \d{1,2}|\d{1,3} ?[dhm](?: ?\d{1,2} ?[hm]){0,2}) of \d{1,3} ?(?:[dhm]|days?|hours?)?$/i;

export type Parsed = { ok: true; usage: NativeUsage } | { ok: false; why: string };

/** The `/usage` text → windows. Every line that names a window must be fully understood, and the reset must fall
 *  inside the window's length from now; otherwise the whole answer is "unavailable" (a changed format must never
 *  turn into wrong numbers). */
export function parseUsageText(text: unknown, now = Date.now()): Parsed {
  if (typeof text !== "string" || !text.trim()) return { ok: false, why: "empty answer" };
  const u: NativeUsage = { fiveHour: null, sevenDay: null, models: [] };
  let seen = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = line.match(/^Current (session|week)(?:\s*\(([^)]*)\))?\s*:\s*(.*)$/i);
    if (!head) continue;
    seen++;
    const kind = head[1].toLowerCase(), scope = (head[2] ?? "").trim(), rest = head[3];
    const m = rest.match(/^(\d{1,3}(?:\.\d+)?)\s*%\s*used(?:(?:\s*[·•|,-]\s*([A-Za-z0-9][A-Za-z0-9 :.]{0,39}?))?\s*[·•|,-]\s*resets\s+(.+))?$/i);
    if (!m || (m[2] && /\bresets\b/i.test(m[2]))) return { ok: false, why: `unknown line "${line.slice(0, 80)}"` };
    const pct = +m[1];
    if (!(pct >= 0 && pct <= 100)) return { ok: false, why: `implausible percentage in "${line.slice(0, 80)}"` };
    let resetsAt: number | null = null;
    if (m[3]) {
      resetsAt = parseReset(m[3], now);
      if (resetsAt === null) return { ok: false, why: `unknown reset time "${m[3].slice(0, 60)}"` };
      if (resetsAt > now + SPAN[kind] + 15 * 60e3 || resetsAt < now - H) return { ok: false, why: `reset time outside the ${kind} window: "${m[3].slice(0, 60)}"` };
    }
    const w: Window = { pct, resetsAt };
    if (m[2] && INTO.test(m[2])) w.into = { text: m[2], at: now };
    if (kind === "session") { if (scope) return { ok: false, why: `unknown line "${line.slice(0, 80)}"` }; u.fiveHour = w; }
    else if (!scope || /^all models$/i.test(scope)) u.sevenDay = w;
    else {
      const name = scope.replace(/\s+only$/i, "").trim();
      if (!/^[\w .+-]{1,40}$/.test(name)) return { ok: false, why: `unknown model name "${scope.slice(0, 40)}"` };
      u.models.push({ name, ...w });
    }
  }
  if (!seen) return { ok: false, why: COST_VIEW.test(text) ? NO_PLAN : "no usage lines in the answer" };
  if (!u.fiveHour && !u.sevenDay) return { ok: false, why: "neither the session nor the week was reported" };
  return { ok: true, usage: u };
}

export interface NativeState { state: "idle" | "running" | "ok" | "unavailable" | "failed" | "off" | "noplan"; at: number | null; tried: number | null; why: string | null; next: number | null }

/** One `/usage` run at a time, a timeout, a growing pause after a failure. */
export class NativeRunner {
  st: NativeState = { state: "idle", at: null, tried: null, why: null, next: null };
  private fails = 0;
  private blindToken = ""; // D74b this portable token answered with the cost summary once: ask without it from then on
  private noPersistFlag = true; // --no-session-persistence (Claude Code too old for it → once without)
  private lastLogged = "";
  constructor(private cfgOf: () => Config, private dir: string, private onResult: (u: NativeUsage, at: number) => void, private onChange: () => void,
    private log: (line: string) => void = (l) => console.log(l), private timeoutMs = 30000, private clickGapMs = 10000) {}

  /** Due for a background run: never with an API key; else when the last good answer is older than `maxAge`
   *  and the pause after a failure is over. */
  due(maxAge = 5 * 60e3, now = Date.now()): boolean {
    if (this.st.state === "running" || this.cfgOf().apiKey) return false;
    if (this.st.next && now < this.st.next) return false;
    return !this.st.at || now - this.st.at > maxAge;
  }

  async refresh(force = false): Promise<NativeState> {
    const cfg = this.cfgOf();
    if (cfg.apiKey) { this.st = { ...this.st, state: "off", why: "API-key billing: plan limits do not apply" }; this.onChange(); return this.st; }
    if (this.st.state === "running") return this.st;
    if (!force && !this.due()) return this.st;
    if (force && this.st.tried && Date.now() - this.st.tried < this.clickGapMs) return this.st; // a burst of clicks runs once
    const prev = this.st.state;
    this.st = { ...this.st, state: "running", tried: Date.now() };
    this.onChange();
    const probeFlow = flow("usage-probe"); let res: Parsed | { ok: false; why: string; transport: true };
    try { res = await this.once(cfg, probeFlow); } catch (e) { res = { ok: false, why: (e as Error).message || "failed", transport: true }; }
    const now = Date.now(); probeFlow.step("read"); probeFlow.end(res.ok ? "done" : "failed");
    if (res.ok) {
      this.fails = 0;
      this.st = { state: "ok", at: now, tried: now, why: null, next: null };
      this.onResult(res.usage, now);
    } else {
      this.fails++;
      const unknown = !("transport" in res), why = res.why, noplan = why === NO_PLAN_TOKEN;
      const pause = noplan ? 30 * 60e3 : Math.min(30 * 60e3, 60e3 * 2 ** (this.fails - 1));
      this.st = { state: noplan ? "noplan" : unknown ? "unavailable" : "failed", at: this.st.at, tried: now, why, next: now + pause };
      const line = `apad: usage from Claude Code ${noplan ? "not available with this sign-in" : unknown ? "unavailable" : "failed"}: ${why}`;
      if (line !== this.lastLogged || prev === "ok") { this.lastLogged = line; this.log(line); } // one line per new reason
    }
    this.onChange();
    return this.st;
  }

  private async once(cfg: Config, probeFlow: Flow): Promise<Parsed | { ok: false; why: string; transport: true }> {
    checkWrite(this.dir, "usage-probe"); mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const env = owns(probeFlow, childEnv(cfg, this.dir)); // exactly as sessions are launched: command, config dir, sign-in; never an inherited API key
    for (const k of Object.keys(env)) if (k.toUpperCase() === "ANTHROPIC_API_KEY") delete env[k];
    // D74b a portable sign-in token cannot see plan limits (Claude Code answers with the cost summary): ask again
    // with Claude Code's own sign-in in the same config folder (as D70 reads any session's numbers on this computer)
    const tok = env.CLAUDE_CODE_OAUTH_TOKEN ?? "", token = !!tok;
    if (token && tok !== this.blindToken) {
      const r = await this.ask(cfg, env);
      if (r.ok || r.why !== NO_PLAN) return r;
      this.blindToken = tok;
    }
    if (token) delete env.CLAUDE_CODE_OAUTH_TOKEN;
    const r = await this.ask(cfg, env);
    if (!r.ok && token && r.why === NO_PLAN) return { ok: false, why: NO_PLAN_TOKEN };
    return r;
  }

  private async ask(cfg: Config, env: Record<string, string>): Promise<Parsed | { ok: false; why: string; transport: true }> {
    const fail = (why: string) => ({ ok: false as const, why, transport: true as const });
    const args = ["-p", "/usage", "--output-format", "json", ...(this.noPersistFlag ? ["--no-session-persistence"] : [])];
    let r = await runClaude(cfg, args, env, this.dir, this.timeoutMs);
    if (this.noPersistFlag && r.code !== 0 && /no-session-persistence/i.test(r.err + r.out) && /unknown|unrecognized|invalid/i.test(r.err + r.out)) {
      this.noPersistFlag = false;
      r = await runClaude(cfg, args.slice(0, -1), env, this.dir, this.timeoutMs);
    }
    if (r.spawnError) return fail(`could not start the Claude command (${r.spawnError})`);
    if (r.hung) return fail(`Claude Code did not answer within ${Math.round(this.timeoutMs / 1000)} seconds`);
    let j: any = null;
    try { j = JSON.parse(r.out.trim().split(/\r?\n/).filter(Boolean).pop() ?? ""); } catch {}
    if (!j || typeof j !== "object") return fail(`the answer was not JSON (exit ${r.code}${r.err.trim() ? ": " + r.err.trim().split(/\r?\n/)[0].slice(0, 120) : ""})`);
    if (j.is_error) return fail(`Claude Code answered with an error: ${String(j.result ?? j.subtype ?? "").split(/\r?\n/)[0].slice(0, 120)}`);
    return parseUsageText(j.result);
  }
}

