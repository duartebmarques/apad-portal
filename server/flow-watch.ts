// D123 (p) The watcher: a thread of the server that goes on while the main thread is stuck. Every 5 s it reads the recorder's
// memory and the process's own processor time and memory, and lets the judge decide (flow-judge.ts). What it finds goes to the
// main thread as a message (stalls.ts); while that one stands still, it also stands in <state>/faults/stalls/, so that it
// outlives an end of the server. It ends nothing, prints nothing, and holds only names of the table and numbers. If it fails, it
// says so once and stops; the server goes on without it.
import { readFileSync } from "node:fs";
import { writeAtomic } from "./atomic";
import { Judge, LOOK_MS, type Finding } from "./flow-judge";
import { read, type Memory } from "./recorder";

declare const self: Worker;
export interface WatchStart { memory: SharedArrayBuffer; /** the folder of the stall files */ dir: string; /** ms between two looks */ every: number; /** tests: each look counts as one on time, with the share of the processor (%) that stands in this file, whatever else the computer does; without the file no time passes. Waits for real programs are left out then: they take their real time */ share?: string }
export type WatchSays = { found: Finding; file: string } | { failed: string };

/** ms, by a clock that goes on while the computer sleeps (Windows: performance.now does). */
export function now(): number { if (process.platform === "linux") try { const t = parseFloat(readFileSync("/proc/uptime", "utf8")) * 1000; if (t > 0) return t; } catch {} return performance.now(); }
/** ms of processor time the whole process has used, whichever thread asks. */
export const used = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
let times: ((pid: number) => number | null) | undefined;
/** ms of processor time the program `pid` has used; null = it has ended, or cannot be looked at. */
export function cpuOf(pid: number): number | null {
  try {
    if (process.platform === "linux") { const s = readFileSync(`/proc/${pid}/stat`, "utf8"), x = s.slice(s.lastIndexOf(")") + 2).split(" "); return x[0] === "Z" ? null : (Number(x[11]) + Number(x[12])) * 10; }
    if (process.platform !== "win32") return null;
    if (!times) {
      const { dlopen, ptr } = require("bun:ffi") as any;
      const k = dlopen("kernel32.dll", { OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" }, GetProcessTimes: { args: ["u64", "ptr", "ptr", "ptr", "ptr"], returns: "i32" }, CloseHandle: { args: ["u64"], returns: "i32" } }).symbols;
      times = (p) => {
        const h = k.OpenProcess(0x1000, 0, p); if (!h) return null; const t = [0, 1, 2, 3].map(() => new BigUint64Array(1)); // made, ended, in the system, in the program
        try { return k.GetProcessTimes(h, ...t.map((x) => ptr(x))) && !t[1][0] ? Number(t[2][0] + t[3][0]) / 10_000 : null; } finally { k.CloseHandle(h); }
      };
    }
    return times(pid);
  } catch { return null; }
}
/** null: no file. */
const shareIn = (file: string): number | null => { try { return Number(readFileSync(file, "utf8")) || 30; } catch { return null; } };
/** The program that is waited for, looked at twice: it works, it stands still, or it is gone. */
export async function stateOf(pid: number): Promise<"busy" | "idle" | "gone"> {
  const a = cpuOf(pid); if (a === null) return "gone"; await Bun.sleep(1000);
  const b = cpuOf(pid); return b === null ? "gone" : b - a >= 100 ? "busy" : "idle";
}

if (!Bun.isMainThread) {
  const say = (x: WatchSays) => self.postMessage(x);
  self.onmessage = (ev: MessageEvent<WatchStart | "fail">) => {
    if (ev.data === "fail") throw new Error("test fault switch: the watcher ends"); // APAD_TEST_FAULT=watcher
    const { memory, dir, every, share } = ev.data, judge = new Judge(); let file = "", n = 0, told = 0;
    const tell = async (f: Finding) => {
      if (f.child?.pid) f.seen.child = { name: f.child.name, state: await stateOf(f.child.pid) };
      if (f.stands) {
        if (f.what === "found") file = `${Date.now()}-${process.pid}.json`;
        try { writeAtomic(`${dir}/${file}`, JSON.stringify({ v: 1, kind: f.kind, seen: f.seen })); } catch {} // a full disk: the message is left
      }
      say({ found: f, file: f.stands ? file : "" });
    };
    const made = (m: Memory) => { const s = shareIn(share!); if (s !== null) { n++; told += LOOK_MS * s / 100; } return { ...m, waits: m.waits.filter((w) => !w.pid && !(w.still && w.child)), at: n * LOOK_MS, cpu: told }; };
    const t = setInterval(() => {
      try { for (const f of judge.look({ ...(share === undefined ? { ...read(memory), at: now(), cpu: used() } : made(read(memory))), memory: process.memoryUsage.rss() / 2 ** 30 })) void tell(f); }
      catch (e) { clearInterval(t); say({ failed: (e as Error).message }); }
    }, every);
  };
}
