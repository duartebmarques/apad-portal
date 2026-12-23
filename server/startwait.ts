// D130: how long a start of the server is waited for. A wait ends on its event: the server answers (its `url` file is
// there) or its process has ended. Time only ends a hang (`startGuard`, the limit the update's swap uses too), and a
// start that takes long is never taken for one that failed.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bornMark, procIsServerIn, sameProcess } from "./os";
import { limit, testSwitch } from "./testswitch";

export const startGuard = (): number => Number(testSwitch("APAD_TEST_START_GUARD_MS")) || limit(120_000);
/** After this long the user is told that APAD is starting. */
export const NOTICE_MS = 4000;
/** up = it answers; ended = its process is gone; slow = the guard ran out and the process still runs */
export type Started = "up" | "ended" | "slow";
export interface StartWait { up: () => boolean; runs: () => boolean; tick?: () => void; notice?: () => void; guard?: number; now?: () => number; sleep?: (ms: number) => Promise<unknown> }
export async function awaitStart(o: StartWait): Promise<Started> {
  const now = o.now ?? (() => performance.now()), sleep = o.sleep ?? Bun.sleep, guard = o.guard ?? startGuard();
  for (let waited = 0, told = false; ;) {
    if (o.up()) return "up";
    if (!o.runs()) return o.up() ? "up" : "ended"; // it may have come up between the two looks
    if (waited >= guard) return "slow";
    if (!told && waited >= NOTICE_MS) { told = true; o.notice?.(); }
    o.tick?.();
    const t = now(); await sleep(100); waited += Math.min(now() - t, 1000); // a computer that slept meanwhile did not wait
  }
}

// A start under way is written down in the launcher's own folder (file `starting`: the process and its mark), so a
// double-click that finds no server yet waits for that one and never starts a second. During a restart it names the old
// server: that one runs until the new one answers, or answers again itself. Whoever sees the start end takes it away: the
// launcher or the old server that waits, and the new server itself once it serves or ends (nobody may be waiting any more).
export const startFile = (launch: string) => join(launch, "starting");
export function noteStart(launch: string, pid: number): void { try { mkdirSync(launch, { recursive: true, mode: 0o700 }); writeFileSync(startFile(launch), `${pid} ${bornMark(pid)}\n`, { mode: 0o600 }); } catch {} }
/** `pid`: only when it names that process. */
export function endStart(launch: string, pid = 0): void { try { if (!pid || Number(readFileSync(startFile(launch), "utf8").split(" ")[0]) === pid) rmSync(startFile(launch), { force: true }); } catch {} }
/** The start under way in the APAD folder `dir`, or null. */
export function startUnderWay(launch: string, dir: string): { pid: number; mark: string } | null {
  let t = ""; try { t = readFileSync(startFile(launch), "utf8").trim(); } catch { return null; }
  const [p, mark = ""] = t.split(" "), pid = Number(p);
  return pid && sameProcess(pid, mark) && procIsServerIn(pid, dir) !== false ? { pid, mark } : null;
}
