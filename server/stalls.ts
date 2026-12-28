// D123 (p) The recorder's keeper in the server: it starts the watcher (flow-watch.ts), turns what that finds into a fault record,
// and takes over what an earlier run left in <state>/faults/stalls/: a server that stood still wrote it, or the launcher, when a
// user had it restart a server that gave no answer. Every record holds names of the table and numbers only: whatever else stands
// in such a file is not taken over (the journal checks each name, server/faults.ts). Nothing here can end the server: a watcher
// that does not start or fails is one line in the log.
import { lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./atomic";
import type { FaultRecord } from "./faults";
import type { Finding } from "./flow-judge";
import { stateOf, type WatchSays, type WatchStart } from "./flow-watch";
import { FLOWS } from "./flows";
import { programs, readSmallFile } from "./os";
import { memory, turn } from "./recorder";
import { SEEN_KINDS, type Seen } from "./report-schema";

export const stallsDir = (state: string) => join(state, "faults", "stalls");
const NAME = /^\d{1,16}-(\d{1,10})\.json$/, FILES_MAX = 20;
type SeenKind = Finding["kind"];
export const seenFault = (kind: SeenKind, seen: Seen, frames: string[] = [], time = Date.now()): FaultRecord => ({ v: 1, source: "server", kind, errorClass: "", errno: "", message: "", frames, where: "", time, seen });

const names = (dir: string): string[] => { try { return readdirSync(dir).filter((n) => NAME.test(n)).sort(); } catch { return []; } };
/** Is there a file of the process `pid`? Then the watcher of that server saw the standstill itself. */
export const stallOf = (state: string, pid: number): boolean => names(stallsDir(state)).some((n) => Number(NAME.exec(n)![1]) === pid);
/** The launcher: the user had the server `pid` restarted, which gave no answer and wrote nothing down. */
export function noteFrozen(state: string, pid: number): void {
  try { mkdirSync(stallsDir(state), { recursive: true, mode: 0o700 }); writeAtomic(join(stallsDir(state), `${Date.now()}-${pid}.json`), JSON.stringify({ v: 1, kind: "stall", seen: { sign: "frozen" } })); } catch {}
}
/** What earlier runs left, each file once. It was not over when it was written: the server was started again since. */
export function takeStalls(state: string): { rec: FaultRecord; pid: number }[] {
  const dir = stallsDir(state), out: { rec: FaultRecord; pid: number }[] = [];
  for (const n of names(dir).slice(-FILES_MAX)) {
    const f = join(dir, n), r = readSmallFile(f, 8192); let j: any; if ("text" in r) try { j = JSON.parse(r.text); } catch {}
    if (j?.v === 1 && j.kind !== "user-report" && SEEN_KINDS.includes(j.kind) && j.seen && typeof j.seen === "object") out.push({ rec: seenFault(j.kind, { ...j.seen, ended: j.seen.ended ?? "restarted" }), pid: Number(NAME.exec(n)![1]) });
  }
  try { rmSync(dir, { recursive: true, force: true }); } catch {} // (also what a write that was cut off left)
  return out;
}

const PROFILE_MS = 1000;
/** The functions the main thread is in while it is busy, the innermost first: of the stack seen most often in a second. Only
 *  names and files; the journal keeps of them what is APAD's own. */
export async function busyFrames(ms = PROFILE_MS): Promise<string[]> {
  try {
    const { profile } = await import("bun:jsc"), p: any = await (profile as any)(() => Bun.sleep(ms), 1000), seen = new Map<string, { n: number; frames: string[] }>();
    for (const t of p?.stackTraces?.traces ?? []) {
      const frames = (t.frames ?? []).filter((f: any) => typeof f?.sourceURL === "string" && f.sourceURL).map((f: any) => `${f.sourceURL}:${typeof f.name === "string" && f.name ? f.name : "<anonymous>"}`).slice(0, 8);
      if (!frames.length || frames.some((x: string) => /[\\/]stalls\.ts:/.test(x))) continue; // (this very look)
      const k = frames.join("\n"), x = seen.get(k); if (x) x.n++; else seen.set(k, { n: 1, frames });
    }
    return [...seen.values()].sort((a, b) => b.n - a.n)[0]?.frames ?? [];
  } catch { return []; }
}

export interface Watched { /** for its tests: the watcher fails now */ fail(): void; stop(): void }
/** Starts the watcher. `note`: a fault record of what it found. Off under a debugger, which stops the main thread for as long as somebody reads. */
export function watch(o: { state: string; note: (r: FaultRecord) => void; every: number; share?: string; frames?: () => Promise<string[]> }): Watched | null {
  if (process.execArgv.some((a) => a.startsWith("--inspect")) || process.env.BUN_INSPECT) return null;
  let beat: ReturnType<typeof setInterval> | undefined, w: Worker | undefined, over = false;
  const end = (why = "") => { if (over) return; over = true; clearInterval(beat); try { w?.terminate(); } catch {} if (why) console.error(`apad: the watcher for problem reports has ended, APAD goes on without it: ${why.split("\n")[0].slice(0, 200)}`); };
  try {
    mkdirSync(stallsDir(o.state), { recursive: true, mode: 0o700 });
    w = new Worker(new URL("./flow-watch.ts", import.meta.url).href, { smol: true } as any); (w as any).unref?.();
    w.addEventListener("error", (e: any) => { e.preventDefault?.(); end(String(e?.message ?? "no reason given")); });
    w.addEventListener("close", () => end("no reason given"));
    w.onmessage = (ev: MessageEvent<WatchSays>) => void take(ev.data).catch((e) => console.error("faults: what the watcher found could not be kept:", String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)));
    w.postMessage({ memory, dir: stallsDir(o.state), every: o.every, ...(o.share !== undefined ? { share: o.share } : {}) } satisfies WatchStart);
  } catch (e) { end((e as Error).message); return null; }
  beat = setInterval(turn, Math.max(20, o.every / 5)); (beat as any).unref?.();
  const take = async (m: WatchSays) => {
    if ("failed" in m) return end(m.failed);
    if (m.found.stands && m.found.what !== "over") return; // the main thread stood still then; its end comes next
    o.note(seenFault(m.found.kind, m.found.seen, m.found.seen.sign === "busy" ? await (o.frames ?? busyFrames)() : []));
    if (m.file) try { rmSync(join(stallsDir(o.state), m.file), { force: true }); } catch {}
  };
  return { fail: () => w!.postMessage("fail"), stop: () => end() };
}

interface HookMark { file: string; session: string; flow: string; step: string; pid: number }
/** The marks of these sessions' hooks (hookmark.ts). A session can write there: only small ordinary files of such a name are read. */
function hookMarks(usageDir: string, sessions: Iterable<string>): HookMark[] {
  const out: HookMark[] = [];
  for (const session of sessions) {
    const dir = join(usageDir, `${session}.hooks`); let names: string[]; try { if (!lstatSync(dir).isDirectory()) continue; names = readdirSync(dir).slice(0, 100); } catch { continue; }
    for (const n of names) {
      const m = /^([a-z]+(?:-[a-z]+)*)-(\d{1,10})$/.exec(n), r = m && readSmallFile(join(dir, n), 40); if (r && "text" in r) out.push({ file: join(dir, n), session, flow: m[1], step: r.text, pid: Number(m[2]) });
    }
  }
  return out;
}
const HOOK_LOOKS = 6;
/** Hooks of APAD's that do not end (hookmark.ts). Counted in looks, one each `every` ms, so a computer that slept says nothing. */
export class HookWatch {
  private seen = new Map<string, { looks: number; told: boolean }>();
  constructor(private every = 10_000) {}
  async look(usageDir: string, sessions: Iterable<string>): Promise<{ id: string; seen: Seen }[]> {
    const marks = hookMarks(usageDir, sessions), here = new Set(marks.map((m) => m.file)), out: { id: string; seen: Seen }[] = [];
    for (const f of this.seen.keys()) if (!here.has(f)) this.seen.delete(f);
    for (const m of marks) {
      const a = this.seen.get(m.file) ?? { looks: 0, told: false }, flow = FLOWS.flows.get(m.flow); this.seen.set(m.file, a);
      if (a.told || ++a.looks <= HOOK_LOOKS) continue;
      a.told = true; const state = await stateOf(m.pid), file = flow?.file.split("/").pop() ?? "", its = async () => { try { return (await programs()).some((p) => p.pid === m.pid && p.line.includes(file)); } catch { return false; } };
      if (state === "gone" || !flow?.steps.includes(m.step) || !(await its())) { try { rmSync(m.file, { force: true }); } catch {} continue; } // it was ended, or its number is another program's by now
      out.push({ id: m.session, seen: { sign: state === "busy" ? "loop-in-step" : "blocked", flow: m.flow, steps: [{ flow: m.flow, step: m.step, times: 1 }], child: { name: "bun", state }, lasted: a.looks * this.every, ended: "not-known" } });
    }
    return out;
  }
}
