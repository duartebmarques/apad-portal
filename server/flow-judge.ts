// D123 (p) What the looks at the recorder's memory (recorder.ts, every 5 s by flow-watch.ts) say: is APAD in an endless loop,
// does a flow repeat without anything coming of it, does a wait never end, is it busy with nothing to do? It knows no clock
// and asks nothing: only the looks it is given count, so a test gives it made-up ones. A slow, loaded or sleeping computer
// must give nothing: a look that comes late counts for no share of the processor, and a gap between two looks counts as at
// most one look of waiting (while the whole process stood still, nothing waited).
import { FLOWS } from "./flows";
import { flowNames, type Memory, type Step } from "./recorder";
import type { Seen } from "./report-schema";

export const LOOK_MS = 5000;
export interface Look extends Memory { /** ms, by a clock that goes on while the computer sleeps */ at: number; /** ms of processor time the whole process has used */ cpu: number; /** GB */ memory: number }
/** `found`: new; `more`: the same, longer by now; `over`: the server goes on by itself. `stands`: the main thread stands still,
 *  so nobody but the watcher can write it down. */
export interface Finding { what: "found" | "more" | "over"; kind: "stall" | "repeat" | "wait"; stands: boolean; seen: Seen; /** the program waited for */ child?: { name: string; pid: number } }

/** A wait is reported when it lasted longer than this, and `far-over` past ten times its limit (both in seconds). */
export const overAfter = (limit: number): number => 2 * limit + 30, farAfter = (limit: number): number => 10 * limit;
const LOOP_LOOKS = 6, BLOCKED_LOOKS = 24, BUSY_LOOKS = 60, MEMORY_LOOKS = 6, WINDOW_MS = 600_000, HOUR_MS = 3600_000, SLEPT_MS = 60_000, BUCKETS = [120_000, 600_000, 3600_000];
/** The last steps, the oldest first, each with how often it came in a row. */
export function inRow(last: readonly Step[], now?: Step | null): NonNullable<Seen["steps"]> {
  const out: NonNullable<Seen["steps"]> = [];
  for (const s of last) { const p = out[out.length - 1]; if (p && p.flow === s.flow && p.step === s.step) p.times++; else out.push({ ...s, times: 1 }); }
  const p = out[out.length - 1]; if (now && !(p?.flow === now.flow && p.step === now.step)) out.push({ ...now, times: 1 });
  return out.slice(-12);
}
const usual = (last: readonly Step[]): string | undefined => { const n = new Map<string, number>(); for (const s of last) n.set(s.flow, (n.get(s.flow) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0]; };
const since = (a: number, b: number) => (b - a) >>> 0; // the counters start again after 2^32

export class Judge {
  private prev: Look | null = null; private sleptAt = -Infinity;
  /** the main thread has not come round since the look before: looks that came on time, their time and processor time */
  private still: { looks: number; ms: number; cpu: number; lasted: number; standing: boolean } | null = null;
  /** what was found while it stands still */ private open: Finding | null = null;
  private ages = new Map<number, { ms: number; told: boolean }>();
  private window: { at: number; begun: number[]; good: number[]; /** not the user's own act */ alone: boolean }[] = []; private told = new Map<string, number>();
  private busy = { looks: 0, cpu: 0, ms: 0 }; private acted = false; private reason = false; private big = 0;

  look(l: Look): Finding[] {
    const p = this.prev, out: Finding[] = []; this.prev = l; if (!p) { this.window = [{ at: l.at, begun: l.begun, good: l.good, alone: false }]; return out; }
    const gap = l.at - p.at, onTime = gap > 0 && gap <= LOOK_MS * 1.5, awake = Math.max(0, Math.min(gap, LOOK_MS)), cpu = l.cpu - p.cpu, turned = l.turns !== p.turns;
    if (gap > SLEPT_MS) this.sleptAt = l.at;
    const seen = (o: Seen, now: Step | null = null): Seen => ({ ...o, steps: inRow(l.last, now), open: [...new Set(l.open.map((x) => x.flow))].filter((x) => x !== o.flow).slice(0, 4), memory: l.memory, slept: l.at - this.sleptAt < HOUR_MS });
    this.stands(l, p, { onTime, awake, cpu, gap, turned }, seen, out);
    this.waits(l, p, { awake, cpu, gap, turned }, seen, out);
    this.repeats(l, p, seen, out);
    this.idle(l, p, { onTime, cpu, gap, turned }, seen, out);
    return out;
  }
  private once(key: string, at: number): boolean { const t = this.told.get(key); if (t !== undefined && at - t < HOUR_MS) return false; this.told.set(key, at); return true; }

  /** The event loop does not turn. */
  private stands(l: Look, p: Look, g: { onTime: boolean; awake: number; cpu: number; gap: number; turned: boolean }, seen: (o: Seen, now?: Step | null) => Seen, out: Finding[]) {
    if (g.turned) { if (this.open) out.push({ ...this.open, what: "over", seen: { ...this.open.seen, ended: "by-itself" } }); this.open = this.still = null; return; }
    const s = (this.still ??= { looks: 0, ms: 0, cpu: 0, lasted: 0, standing: false }), before = s.lasted;
    s.lasted += g.awake; if (l.waits.some((w) => w.still)) s.standing = true; if (g.onTime) { s.looks++; s.ms += g.gap; s.cpu += g.cpu; }
    if (this.open) { if (BUCKETS.some((b) => before < b && s.lasted >= b)) { this.open = { ...this.open, what: "more", seen: { ...this.open.seen, lasted: s.lasted } }; out.push(this.open); } return; }
    const share = s.ms ? (s.cpu / s.ms) * 100 : 0; let o: Seen | null = null, now: Step | null = null;
    if (g.onTime && s.looks >= LOOP_LOOKS && share >= 50) {
      if (l.moves !== p.moves) o = { sign: "loop-over-steps", flow: usual(l.last) }; else { now = l.now; o = { sign: "loop-in-step", flow: now?.flow }; }
    } else if (g.onTime && s.looks >= BLOCKED_LOOKS && share < 10 && !s.standing) o = { sign: "blocked" };
    if (o) out.push((this.open = { what: "found", kind: "stall", stands: true, seen: seen({ ...o, processor: share, lasted: s.lasted }, now) }));
  }
  /** A wait outlived its limit twice and half a minute more: its own limit did not work. */
  private waits(l: Look, p: Look, g: { awake: number; cpu: number; gap: number; turned: boolean }, seen: (o: Seen, now?: Step | null) => Seen, out: Finding[]) {
    const had = new Set(p.waits.map((w) => w.id));
    for (const w of l.waits) {
      const a = this.ages.get(w.id) ?? { ms: 0, told: false }; this.ages.set(w.id, a); if (had.has(w.id) && (g.turned || w.still)) a.ms += g.awake; // (while the main thread stands still for something else, nobody can end it: its program may be long over)
      if (a.told || !w.limit || a.ms <= overAfter(w.limit) * 1000) continue;
      a.told = true; const stands = w.still && !g.turned; if (stands && this.open) continue; // one record for one standstill
      const f: Finding = { what: "found", kind: "wait", stands, seen: seen({ sign: "waiting", ...(w.flow ? { flow: w.flow } : {}), wait: { name: w.wait, state: a.ms > farAfter(w.limit) * 1000 ? "far-over" : "over" }, lasted: a.ms, processor: g.gap > 0 ? (g.cpu / g.gap) * 100 : undefined }, l.open.find((x) => x.flow === w.flow) ?? null /* the step it waits at, however much came after it */), ...(w.child ? { child: { name: w.child, pid: w.pid } } : {}) };
      if (stands) this.open = f; out.push(f);
    }
    const here = new Set(l.waits.map((w) => w.id)); for (const k of this.ages.keys()) if (!here.has(k)) this.ages.delete(k);
  }
  /** A flow began more often in ten minutes than its line of the table allows, nothing came of any of them, and it was not the user. */
  private repeats(l: Look, p: Look, seen: (o: Seen) => Seen, out: Finding[]) {
    const acted = l.user !== p.user, w = this.window; w.push({ at: l.at, begun: l.begun, good: l.good, alone: !acted && !this.acted }); this.acted = acted;
    while (w.length > 1 && l.at - w[0].at > WINDOW_MS) w.shift();
    flowNames.forEach((flow, i) => {
      const most = FLOWS.flows.get(flow)!.most; if (!most || since(w[0].begun[i], l.begun[i]) <= most || l.good[i] !== w[0].good[i]) return;
      let n = 0; for (let k = 1; k < w.length; k++) if (w[k].alone) n += since(w[k - 1].begun[i], w[k].begun[i]);
      if (n > most && this.once(`repeat ${flow}`, l.at)) out.push({ what: "found", kind: "repeat", stands: false, seen: seen({ sign: "repeat", flow, lasted: l.at - w[0].at }) });
    });
  }
  /** Busy for minutes with nothing asked, shown or done; and too much memory. */
  private idle(l: Look, p: Look, g: { onTime: boolean; cpu: number; gap: number; turned: boolean }, seen: (o: Seen) => Seen, out: Finding[]) {
    if (g.onTime) this.big = l.memory > 3 ? this.big + 1 : 0;
    if (this.big >= MEMORY_LOOKS && this.once("memory", l.at)) out.push({ what: "found", kind: "stall", stands: false, seen: seen({ sign: "memory" }) });
    const b = this.busy, reason = l.acts !== p.acts || l.good.some((x, i) => x !== p.good[i]), after = this.reason; this.reason = reason;
    if (!g.turned || (g.onTime && g.cpu < 0.8 * g.gap)) { this.busy = { looks: 0, cpu: 0, ms: 0 }; return; }
    if (!g.onTime) return;
    if (reason || after) { b.looks = Math.max(0, b.looks - 1); return; } // what was asked for may take a look longer
    b.looks++; b.cpu += g.cpu; b.ms += g.gap; if (b.looks < BUSY_LOOKS) return;
    this.busy = { looks: 0, cpu: 0, ms: 0 };
    if (this.once("busy", l.at)) out.push({ what: "found", kind: "stall", stands: false, seen: seen({ sign: "busy", processor: (b.cpu / b.ms) * 100, lasted: b.ms }) });
  }
}
