// D121 Usage cutoff notes: the decision behind server/cutoffhook.ts, kept free of APAD's other modules (the hook runs
// on every tool call and every prompt, so it loads nothing it does not need). Input: the account usage APAD keeps
// (<state>/usage-account.json, server/usage.ts AccountUsage); output: the note Claude gets as additionalContext, or "".
// Once per threshold per window per session: a marker file `<usage dir>/<id>.cutoff/<window>-<threshold>.<generation>`
// holds the reset time of the window it was given in. The note of a new window (the newest marker's reset time has
// passed, or there is none) is decided only by the exclusive create of the next generation's marker, so of hooks
// running at once exactly one gives it, on a first window and on a re-armed one alike.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const THRESHOLDS = [85, 95] as const;
/** Usage numbers older than this give no note (the account may have moved on since). */
export const STALE_MS = 10 * 60_000;
// key in AccountUsage, marker name, label, length (a window whose reset time is not known is taken to last this long)
const WINDOWS = [["fiveHour", "5h", "5-hour", 5 * 3600_000], ["sevenDay", "7d", "weekly", 7 * 86400_000]] as const;

interface Win { pct: number; resetsAt: number | null }
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
function win(w: any): Win | null {
  const pct = num(w?.pct);
  if (pct === null) return null;
  const r = num(w?.resetsAt);
  return { pct, resetsAt: r !== null && r > 0 ? r : null }; // null = the reset time is not known
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The reset time in this computer's local time: "14:30" on the same day, else "Mon 7 Dec 14:30". */
export function localTime(at: number, now: number): string {
  const d = new Date(at), hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return d.toDateString() === new Date(now).toDateString() ? hm : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${hm}`;
}

/** Claims the marker of one threshold in the current window; true = this call is the first in this window. */
function claim(dir: string, name: string, until: number, now: number): boolean {
  let gen = -1; // the newest window's marker: <name>.<gen>
  try { for (const n of readdirSync(dir)) { const m = /^(.+)\.(\d+)$/.exec(n); if (m && m[1] === name) gen = Math.max(gen, Number(m[2])); } } catch { return false; }
  if (gen >= 0) {
    let t: string;
    try { t = readFileSync(join(dir, `${name}.${gen}`), "utf8"); } catch { return false; } // gone: a newer one was just made
    // the marked window has not reset yet, or its marker is still being written (empty): the note was given in this window
    if (!/^\d+$/.test(t) || now < Number(t)) return false;
  }
  // the one decision: the exclusive create of the next generation's marker; every other hook trying the same one fails
  try { writeFileSync(join(dir, `${name}.${gen + 1}`), String(Math.round(until)), { flag: "wx", mode: 0o600 }); } catch { return false; }
  for (let g = 0; g <= gen; g++) rmSync(join(dir, `${name}.${g}`), { force: true }); // the older windows' markers
  return true;
}

/** The note for this session now, or "" (silent). `account` is the parsed usage-account.json, any shape. */
export function cutoffNote(account: unknown, usageDir: string, id: string, now = Date.now()): string {
  const a = account as any, at = num(a?.at);
  if (at === null || Math.abs(now - at) > STALE_MS) return "";
  const lines: string[] = [];
  for (const [key, short, label, span] of WINDOWS) {
    const w = win(a?.[key]);
    if (!w || (w.resetsAt !== null && w.resetsAt <= now)) continue; // no number, or the window has reset since
    const passed = THRESHOLDS.filter((t) => w.pct >= t);
    if (!passed.length) continue;
    const dir = join(usageDir, `${id}.cutoff`);
    try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch { return ""; }
    // every passed threshold is claimed (a first look at 96 % uses up the 85 % note too); a note when the highest is new
    const fresh = passed.map((t) => claim(dir, `${short}-${t}`, w.resetsAt ?? now + span, now));
    if (!fresh[fresh.length - 1]) continue;
    const reset = w.resetsAt === null ? "its reset time is not known" : `resets ${localTime(w.resetsAt, now)} local time`;
    lines.push(`The account's ${label} usage window is at ${Math.floor(w.pct)} % (${reset}).`);
  }
  if (!lines.length) return "";
  return `APAD: ${lines.join(" ")} Claude Code stops working when it reaches 100 %. Before any other step, write your resume point now `
    + "(in the task file's Log and agent/STATUS.md: what is running, where, and the next command), commit and push, and sync the private notes "
    + "if the project has them; then keep each step small.";
}
