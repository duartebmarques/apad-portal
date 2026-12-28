// D123 (p) The flight recorder: what APAD is doing, as numbers in 4 KB of memory that a second thread reads (flow-watch.ts):
// the last steps, the flows that are open, the waits that are open, and how often each flow began. Names of server/flows.ts
// only, each kept as its place in the table, so nothing of a person's can get in. A mark costs some nanoseconds and never
// fails: where there is no room left, it is left out. It only writes; server/flow-judge.ts judges, server/stalls.ts keeps.
import { held } from "./atomic";
import { FLOWS } from "./flows";
import { inTestRun } from "./testswitch";

export type How = "done" | "same" | "failed";
export interface Flow {
  /** the next step of it begins */ step(name: string): void;
  /** long honest work moved on (a part downloaded, a file copied) */ progress(): void;
  /** `done`: something came of it; `same`: nothing had changed */ end(how?: How): void;
}
const NAMES = [...FLOWS.flows.keys()], STEPS = NAMES.map((n) => FLOWS.flows.get(n)!.steps), WAITS = [...FLOWS.waits.keys()];
export const CHILD_NAMES = ["git", "github-cli", "claude", "python", "shell", "bun", "other"] as const;
export type ChildName = (typeof CHILD_NAMES)[number];

// The memory, in numbers of 4 bytes: 16 single ones; the last steps in a ring; the open flows {id, flow + 1, step};
// the open waits {id, wait + 1, flow + 1, limit in s, child + 1, its process, the program stands still}; each flow {begun, came to something}
const TURNS = 0, MOVES = 1, ACTS = 2, USER = 3, NOW = 4, STEPPED = 5, IDS = 6;
const LAST = 128, OPEN = 64, OPEN_N = 3, WAIT = 64, WAIT_N = 7, LAST_AT = 16, OPEN_AT = LAST_AT + LAST, WAIT_AT = OPEN_AT + OPEN * OPEN_N, COUNT_AT = WAIT_AT + WAIT * WAIT_N;
export const BYTES = 4096, ROOM = BYTES / 4 - COUNT_AT - 2 * NAMES.length;
export const memory = new SharedArrayBuffer(BYTES), m = new Int32Array(memory);
if (ROOM < 0) throw new Error("recorder: the table of flows has outgrown its memory");

const id = () => (m[IDS] = (m[IDS] % 0x7ffffffe) + 1);
/** A free place, or -1. */
const room = (at: number, n: number, of: number) => { for (let i = 0; i < of; i++) if (!m[at + i * n]) return at + i * n; return -1; };
let clearing = false;
/** From here on the main thread works at this step, until it next waits for anything: a loop without end in between is this step's. */
function here(code: number): void {
  m[NOW] = code + 1; if (clearing) return;
  clearing = true; setImmediate(() => { clearing = false; m[NOW] = 0; });
}
const NONE: Flow = { step() {}, progress() {}, end() {} };
function unknown(what: string, name: string): void { if (inTestRun()) throw new Error(`recorder: the ${what} ${name} is not in the table of server/flows.ts`); }

class Open implements Flow {
  private at = -1; private mine: number; private over = false; code: number;
  private kept: number[] | null;
  constructor(readonly flow: number, private quiet = false, counted = true, tick = false) {
    this.kept = tick ? [] : null;
    this.code = flow * 8; if (counted) m[COUNT_AT + flow * 2]++; this.mine = id();
    if (!quiet) this.at = room(OPEN_AT, OPEN_N, OPEN); if (this.at >= 0) { m[this.at + 1] = flow + 1; m[this.at + 2] = 0; m[this.at] = this.mine; }
    this.mark();
  }
  private mark(): void { here(this.code); if (this.quiet) return; m[MOVES]++; if (!this.kept) this.last(this.code); else if (this.kept.length < 8) this.kept.push(this.code); }
  private last(code: number): void { m[LAST_AT + (m[STEPPED]++ & (LAST - 1))] = code; }
  step(name: string): void {
    const s = STEPS[this.flow].indexOf(name); if (s < 0) return unknown("step", `${NAMES[this.flow]}:${name}`); if (this.over) return;
    this.code = this.flow * 8 + s; if (this.at >= 0) m[this.at + 2] = s; this.mark();
  }
  progress(): void { if (!this.over) { m[COUNT_AT + this.flow * 2 + 1]++; m[MOVES]++; } }
  end(how: How = "done"): void { if (this.over) return; if (how === "done") this.progress(); this.over = true; if (this.kept && how !== "same") for (const c of this.kept) this.last(c); if (this.at >= 0) m[this.at] = 0; }
  /** a wait of it is over: what follows at once is this step's again */
  back(): void { if (!this.over) here(this.code); }
}
/** A flow begins, at its first step. `quiet`: one that goes on for as long as a page or a session is there, or comes with every
 *  piece of text: where it is at work is known, but it fills neither the last steps nor the open flows. `tick`: one that comes round every
 *  second or so: its steps join the last ones only when something came of it, or it failed. */
export function flow(name: string, o: { quiet?: boolean; counted?: boolean; tick?: boolean } = {}): Flow { const f = NAMES.indexOf(name); if (f < 0) { unknown("flow", name); return NONE; } return new Open(f, o.quiet, o.counted, o.tick); }
/** A timer that is a flow: `fn` says how it ended (nothing said: `same`). Its errors stay what they are. A test that makes a timer
 *  faster than the table allows makes no repeating flow of it. */
export function every(name: string, ms: number, fn: (f: Flow) => How | void | Promise<How | void>): ReturnType<typeof setInterval> {
  const most = FLOWS.flows.get(name)?.most ?? 0, counted = !inTestRun() || !most || ms * most >= 600_000;
  return setInterval(() => {
    const f = flow(name, { counted, tick: true }); let r: How | void | Promise<How | void>;
    try { r = fn(f); } catch (e) { f.end("failed"); throw e; }
    if (r instanceof Promise) return void r.then((x) => f.end(x || "same"), (e) => { f.end("failed"); throw e; });
    f.end(r || "same");
  }, ms);
}
const owners = new WeakMap<object, Flow>();
/** Programs started with this environment are waited for by `f`: for a flow whose programs others start (git by gitsafe.ts). */
export function owns<T extends object>(f: Flow, env: T): T { owners.set(env, f); return env; }
export interface WaitOptions { /** whose wait it is, where that is known */ flow?: Flow; /** or its programs' environment (owns) */ env?: object; /** ms: longer than the table's, where the caller allows more */ limit?: number; child?: ChildName; pid?: number; /** the main thread stands still for it */ still?: boolean }
/** A wait begins; the answer is to be called at its end. */
export function waiting(name: string, o: WaitOptions = {}): () => void {
  const w = WAITS.indexOf(name), its = o.flow ?? (o.env && owners.get(o.env)), of = its instanceof Open ? its : null; if (w < 0) { unknown("wait", name); return () => {}; }
  const at = room(WAIT_AT, WAIT_N, WAIT), mine = id(), usual = FLOWS.waits.get(name)!.limit, given = Math.ceil((o.limit ?? 0) / 1000);
  if (at >= 0) {
    m[at + 1] = w + 1; m[at + 2] = of ? of.flow + 1 : 0; m[at + 3] = usual && Math.min(Math.max(usual, given > 0 ? given : 0), 1e6);
    m[at + 4] = o.child ? CHILD_NAMES.indexOf(o.child) + 1 : 0; m[at + 5] = o.pid ?? 0; m[at + 6] = o.still ? 1 : 0; m[at] = mine;
  }
  return () => { if (at >= 0 && m[at] === mine) m[at] = 0; of?.back(); };
}
/** The wait for a program, by its name alone; no other word of its command line is looked at. */
export function program(argv: readonly string[], o: WaitOptions = {}): () => void {
  const n = String(argv[0] ?? "").split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
  if (n === "git") return waiting("git", { ...o, child: "git" });
  if (n === "gh") return waiting("github-cli", { ...o, child: "github-cli" });
  if (n === "claude") return waiting("claude", { ...o, child: "claude" });
  if (/^(python[\d.]*|py)$/.test(n)) return waiting("python", { ...o, child: "python" });
  return waiting("other-program", { ...o, child: /^(sh|bash|cmd|powershell|pwsh)$/.test(n) ? "shell" : n === "bun" ? "bun" : "other" });
}
/** Something happened that keeps a server busy for good reason: a request, a terminal's output. `user`: it was the user's own act. */
export function act(user = false): void { m[ACTS]++; if (user) m[USER]++; }
/** The event loop turned. */
export function turn(): void { m[TURNS] = (m[TURNS] + 1) | 0; }

const naps = new Map<string, () => void>();
/** Short naps in a row, with the main thread standing still, are one wait: it ends when the event loop turns again. */
function nap(begin: () => () => void, name: string): void { if (!naps.has(name)) { naps.set(name, begin()); setImmediate(() => { naps.get(name)?.(); naps.delete(name); }); } }
let put = false;
/** The calls that stop the whole server while they last are marked in one place. A static import of them from "bun" would
 *  pass this by: tools/flow-names.ts forbids it. */
export function markStandstills(): void {
  if (put) return; put = true;
  const spawn = Bun.spawnSync as (...a: any[]) => any, sleep = Bun.sleepSync, hold = held.wait;
  (Bun as any).spawnSync = (...a: any[]) => {
    const o = (Array.isArray(a[0]) ? a[1] : a[0]) ?? {}, end = program((Array.isArray(a[0]) ? a[0] : o.cmd) ?? [], { limit: typeof o.timeout === "number" ? o.timeout : 0, still: true });
    try { return spawn.apply(Bun, a); } finally { end(); }
  };
  (Bun as any).sleepSync = (ms: number) => { nap(() => waiting("file-lock", { still: true }), "file-lock"); return sleep(ms); };
  held.wait = (ms: number) => { nap(() => waiting("file-held", { still: true }), "file-held"); hold(ms); };
}

// ---- the other side: what stands there now, as names ----
export interface Step { flow: string; step: string }
export interface Memory {
  turns: number; moves: number; acts: number; user: number; /** where the main thread is at work, if it has not waited since that mark */ now: Step | null; /** the oldest first */ last: Step[];
  open: (Step & { id: number })[]; waits: { id: number; wait: string; flow: string; /** s; 0 = it may last */ limit: number; child: string; pid: number; still: boolean }[];
  /** by flow: how often it began, and how often something came of it */ begun: number[]; good: number[];
}
export const flowNames: readonly string[] = NAMES;
const stepOf = (code: number): Step | null => { const f = code >> 3, s = STEPS[f]?.[code & 7]; return code >= 0 && s ? { flow: NAMES[f], step: s } : null; };
export function read(buf: SharedArrayBuffer): Memory {
  const x = new Int32Array(buf), n = x[STEPPED], last: Step[] = [], open: Memory["open"] = [], waits: Memory["waits"] = [];
  for (let i = n >= 0 && n < LAST ? 0 : n - LAST; i < n; i++) { // (the number starts again after 2^31 steps)
    const s = stepOf(x[LAST_AT + (i & (LAST - 1))]); if (s) last.push(s); }
  // a place that changes hands while it is read is left out: its number is not the same afterwards
  for (let i = 0; i < OPEN; i++) { const a = OPEN_AT + i * OPEN_N, k = Atomics.load(x, a), s = stepOf((x[a + 1] - 1) * 8 + x[a + 2]); if (k && s && Atomics.load(x, a) === k) open.push({ id: k, ...s }); }
  for (let i = 0; i < WAIT; i++) {
    const a = WAIT_AT + i * WAIT_N, k = Atomics.load(x, a), w = { id: k, wait: WAITS[x[a + 1] - 1], flow: NAMES[x[a + 2] - 1] ?? "", limit: x[a + 3], child: CHILD_NAMES[x[a + 4] - 1] ?? "", pid: x[a + 5], still: !!x[a + 6] };
    if (k && w.wait && Atomics.load(x, a) === k) waits.push(w);
  }
  return { turns: Atomics.load(x, TURNS), moves: x[MOVES], acts: x[ACTS], user: x[USER], now: x[NOW] ? stepOf(x[NOW] - 1) : null, last, open, waits, begun: NAMES.map((_, i) => x[COUNT_AT + i * 2]), good: NAMES.map((_, i) => x[COUNT_AT + i * 2 + 1]) };
}
