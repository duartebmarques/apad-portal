// The tests' one wait. It ends when the thing awaited is there; time only ends a real hang. So a slow or loaded computer
// makes a check slower, never red: the limit is at least HANG_MS whatever the caller expects, and time in which this very
// process was blocked (another phase's synchronous call, a starved machine) does not count.
// A wait for something that must NOT happen says so: `never(f, ms)` looks for `ms` and is true when it stayed away.
import { readFileSync } from "node:fs";
import { alive as running, bornMark, sameProcess } from "../server/os";
export const HANG_MS = Number(process.env.APAD_TEST_HANG_MS) || 90_000;
/** For a program or an answer a test waits for as a whole: only a hang takes this long. */
export const CAP_MS = 4 * HANG_MS;
type Cond = () => unknown;

// The time this process itself was running: a longer gap between two ticks is a stall and counts as one tick.
let awakeMs = 0, tick = performance.now();
const beat = () => { const n = performance.now(); awakeMs += Math.min(n - tick, 300); tick = n; };
(setInterval(beat, 100) as any).unref?.();

async function look(f: Cond, limit: number, step: number): Promise<boolean> {
  beat(); const a0 = awakeMs, t0 = performance.now();
  for (;;) {
    if (await f()) return true;
    beat();
    // ten times the limit by the clock ends it too: a condition that itself blocks this process never counts as running
    if (awakeMs - a0 >= limit || performance.now() - t0 >= 10 * limit) { await Bun.sleep(150); return !!(await f()); } // what came while this process was blocked is read first
    await Bun.sleep(step);
  }
}
/** true once `f` holds; false only after a hang. `expected` = the caller's usual time, a floor for the limit, never a deadline. */
export async function until(f: Cond, expected = 0, step = 50, what = ""): Promise<boolean> {
  // an answer that did not come (a connection refused while the server is stalled) is "not yet"; the last one is named at the end
  let last = ""; const t = performance.now(), ok = await look(async () => { try { return await f(); } catch (e) { last = String((e as Error)?.message ?? e).split("\n")[0]; return false; } }, Math.max(expected, HANG_MS), step);
  if (!ok) console.log(`wait: gave up after ${Math.round(performance.now() - t)} ms: ${(what || String(f)).replace(/\s+/g, " ").slice(0, 200)}${last && ` (its last error: ${last.slice(0, 160)})`}`);
  return ok;
}
/** What another program writes for a test, once it is whole. A file is there, and empty, from the moment it is opened: its being there says
 *  nothing about its text. `take` makes of the text what the caller wants, and throws while that is not all there (JSON.parse). null = a hang. */
export async function written<T = string>(file: string, take: (text: string) => T = (t) => t as T): Promise<T | null> {
  let got: T | null = null; await until(() => { const t = readFileSync(file, "utf8"); if (!t) return false; got = take(t); return true; }, 0, 50, `${file} is written`); return got;
}
/** true when `f` stayed false for `ms` of this process's own running time */
export const never = async (f: Cond, ms: number, step = 50): Promise<boolean> => !(await look(f, ms, step));

/** The processes a test started or awaits the end of, each with its mark: a number alone may be another program's soon
 *  after (Windows gives it out again after about a hundred starts), another test's above all. */
const marks = new Map<number, string>();
/** Does it run? A number an OwnPids holds: that very process, for good. So a number read just now (a pid file) is no
 *  question for it: an ended process may have had that number before. `add` it first, or ask `alive` of server/os.ts. */
export const alive = (pid: number): boolean => marks.has(pid) ? sameProcess(pid, marks.get(pid)!) : running(pid);
export class OwnPids {
  private own = new Set<number>();
  /** while it runs: right after its start, or when it is known to wait */
  add(pid: number | undefined): void { if (!pid) return; this.own.add(pid); if (marks.has(pid) && alive(pid)) return; const m = bornMark(pid); if (m || !running(pid)) marks.set(pid, m); else marks.delete(pid); } // runs, no mark to be had: by its number
  running(): number[] { return [...this.own].filter(alive); }
  /** `group`: its process group too (Linux) */
  end(signal: NodeJS.Signals = "SIGKILL", group = false): void { for (const p of this.running()) for (const x of group ? [-p, p] : [p]) try { process.kill(x, signal); } catch {} }
}

/** Test tools (name → source) that decide by a wait of their own: `file:line`. By a process number alone (waitExit), a counted loop that gives up
 *  before a hang would, or a race whose sleep gives the verdict. Clean-up that tries again, or waits before it ends a program, decides nothing. */
export function ownWaits(files: Record<string, string>): string[] {
  const out: string[] = [], num = (s: string) => Number(s.replace(/_/g, ""));
  for (const [name, src] of Object.entries(files)) for (const [i, l] of src.split("\n").entries()) {
    const loop = [...l.matchAll(/for \(let \w+ = 0; \w+ < (\d+)\b([^)]*)\)(.{0,400}?)Bun\.sleep\((\d+)\)/g)].some((m) => num(m[1]) >= 10 && num(m[1]) * num(m[4]) < 90_000 && /&& !|\bbreak\b|\breturn\b/.test(m[2] + m[3]) && !/rmSync|restoreRuntime/.test(m[3]));
    if (/\bwaitExit\(/.test(l) || loop || [...l.matchAll(/Promise\.race\(.{0,300}?Bun\.sleep\(([\d_]+)\)\.then\(/g)].some((m) => num(m[1]) < 90_000)) out.push(`${name}:${i + 1}`);
  }
  return out;
}
/** Test tools (name → source) that wait until a file is there and then read it, in that line or the next three: `file:line`. `written` waits for
 *  the text. A wait that looks at the text itself is none, nor one for a file whose text nobody reads there. */
export function readsAtOnce(files: Record<string, string>): string[] {
  const out: string[] = [], reads = (s: string, p: string) => ["readFileSync(", "read("].some((f) => s.includes(f + p));
  for (const [name, src] of Object.entries(files)) { const L = src.split("\n");
    for (const [i, l] of L.entries()) for (const m of l.matchAll(/\buntil\(/g)) {
      let end = m.index! + m[0].length, open = 1; for (; end < l.length && open; end++) open += l[end] === "(" ? 1 : l[end] === ")" ? -1 : 0;
      const cond = l.slice(m.index, end), after = [l.slice(end), ...L.slice(i + 1, i + 4)].join("\n");
      if ([...cond.matchAll(/(?<!!)\bexistsSync\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))+)\)/g)].some(([, p]) => !reads(cond, p) && reads(after.split(`rmSync(${p}`)[0], p))) { out.push(`${name}:${i + 1}`); break; }
    }
  }
  return out;
}
