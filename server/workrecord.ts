// D139 (a), (d): the record of one task's stages, which the playbook's bin/record writes into `<common git folder>/pipeline/`,
// read and put into words for the Work page. The record is a file in somebody's project: a line that is not what the writer
// writes is skipped and counted, a kind of step that is not known here is counted too, and nothing is taken for passed or
// running that the record and the living processes do not show. Texts stay as the file has them: server/work.ts hides them.
import { pidSpace, stillRuns } from "./os";
import { plainText } from "./paths";

export type Station = "outcome" | "design" | "mockup" | "backend" | "frontend" | "docs" | "checks" | "review" | "use" | "looks" | "words" | "systems" | "release";
export type Result = "pass" | "fail" | "stopped";
/** One run of a stage. Times in ms; `start` null = its first line is gone; `sign`: the last line about it. */
export interface Run { run: string; step: number | null; station: Station; role: string; sid: string | null; script: boolean; first: number; start: number | null; sign: number; end: number | null; result: Result | null; why: string; silent: number }
/** `cut`: older lines were removed; `bad`: lines that could not be read; `strange`: runs of a kind not known here; `runs`:
 *  the newest RUNS_MAX, `old`: those before; `heads`: the last commit noted of each branch a helper handed work back on, and when, none
 *  unless one was noted when the last build ended or after it; `due`: the stations the last change needs, in the order of the work, null = not recorded; `next`: when a line of the future can count. */
export interface Rec { title: string; runs: Run[]; old: Run[]; heads: { head: string; at: number }[]; due: Station[] | null; bad: number; strange: number; cut: boolean; next: number }
/** A Claude Code session that lives, and when its process began. */
export interface Alive { sid: string; startedAt: number | null }
/** The file of a run that has not ended: its time is the last sign. `space`: the process namespace `pid` counts in, null = not
 *  noted; `left`: the run has ended so, and its end could not be written into the record yet. */
export interface Live { at: number; agent: boolean; pid: number | null; born: string; space?: string | null; left?: Left | null }
export interface Left { at: number; result: Result | null; why: string }

const RUN = /^[0-9a-f]{12}$/;
export const RECORD_MAX = 528 * 1024; // the writer shortens a file once it is over 512 KB: one line more can be there for a moment
export const RUNS_MAX = 500, OPEN_MAX = 50; // of one task: runs that a look goes through, and how many of these without an end
export const LINES_MAX = 20_000;
const LINE_MAX = 16 * 1024, MIN = 60e3, QUIET = 15 * MIN, SKEW = 10 * MIN, FIRST_CALL = 5 * MIN, BEGIN = Date.UTC(2020, 0, 1);
const ROLES = new Map<string, Station>([["product", "outcome"], ["architect", "design"], ["designer", "mockup"], ["backend", "backend"], ["frontend", "frontend"], ["docs", "docs"], ["reviewer", "review"], ["qa", "use"], ["ux", "looks"], ["release", "release"]]);
/** The stages bin/stages names, each at its station: it asks about work that is built. */
const DUE = new Map<string, Station>([["architect", "design"], ["docs", "docs"], ["gate", "checks"], ["reviewer", "review"], ["qa", "use"], ["ux", "looks"], ["product", "words"], ["release", "release"]]);
const SCRIPTS = new Map<string, Station>([["gate", "checks"], ["hosted", "systems"]]);
export const FIXES = new Set<Station>(["backend", "frontend", "docs"]), ASKS = new Set<Station>(["checks", "review", "use", "looks", "words", "systems"]);

export const COLOUR = /\x1b\[[0-9;]{0,20}m/g; // as maskShown takes them out: after plainText their rest would stand inside a key
/** A text at the length the page takes. What looks like a key is looked for before: half a key is not recognised. */
export const cut = (s: string, max = 300) => (s.length > max ? `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : s);
/** A heading without the word "Task:" before it. */
export const bareTitle = (h: string) => h.replace(/^task\s*[:—–-]\s*/i, "").trim();
/** The heading a task file is named by, as the file has it: its first one that says something, outside of a code block; "" = none. */
export function headingOf(file: string): string {
  let fence = false;
  for (const l of file.replace(/^\ufeff/, "").split(/\r\n|\n|\r/)) { if (/^\s{0,3}(```|~~~)/.test(l)) { fence = !fence; continue; } const h = fence ? null : /^#{1,6}\s+(.*)$/s.exec(l); if (h && bareTitle(h[1])) return h[1].trim(); }
  return "";
}
/** The whole title of a task file, one line of plain text with nothing hidden or cut. */
export const titleOf = (file: string) => bareTitle(plainText(headingOf(file).replace(COLOUR, "")));

/** Lets other work of the server in between, whenever `most` ms went by. */
export function breath(most = 3): () => Promise<void> | void {
  let t = performance.now(); return () => { if (performance.now() - t > most) return new Promise<void>((go) => setImmediate(() => { t = performance.now(); go(); })); };
}
const time = (v: unknown): number | null => { if (typeof v !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v)) return null; const t = Date.parse(v); return t >= BEGIN && new Date(t).toISOString().slice(0, 19) === v.slice(0, 19) ? t : null; };
const text = (v: unknown) => (typeof v === "string" ? v : "");
const resultOf = (v: unknown): Result | null => (v === "pass" || v === "fail" || v === "stopped" ? v : null);
/** What a live file holds beside its time; what is not as the writer writes it counts as not there. */
export function parseLive(j: any): Omit<Live, "at"> {
  const l = j?.left, at = typeof l?.at === "number" ? Math.floor(l.at * 1000) : 0;
  return { agent: typeof j?.agent === "string", pid: Number.isInteger(j?.pid) && j.pid > 0 && j.pid < 2 ** 31 ? j.pid : null, born: text(j?.born), space: typeof j?.space === "string" ? j.space : null,
    left: at >= BEGIN && at < 2 ** 33 * 1000 ? { at, result: resultOf(l.result), why: text(l.why) } : null };
}

const lineOf = (l: string): any => { if (l.length <= LINE_MAX && l[0] === "{" && l.endsWith("}")) try { return JSON.parse(l); } catch {} return null; };
/** The records of one task that several devices, or several clones, wrote, as one: by time, each file's own order kept, and in the same second one
 *  file's lines together (a `place` counts only right before its `end`). A line that stands in several files comes once: a clone
 *  that was moved writes a new copy beside its old one. The order the files are given in changes nothing. `runs`: those each file
 *  names. A single file stays as it is. */
export async function joinRecords(files: string[], now: number, pause = breath()): Promise<{ text: string; runs: Set<string>[] }> {
  const runs = files.map(() => new Set<string>()), rows: { l: string; t: number }[][] = [];
  for (const [i, f] of files.entries()) {
    const mine: { l: string; t: number }[] = []; let t = 0; rows.push(mine);
    for (const raw of f.split("\n", LINES_MAX)) {
      const wait = pause(); if (wait) await wait; const l = raw.trim(); if (!l) continue;
      const e = lineOf(l), at = e?.e === "cut" ? null : time(e?.t); if (at !== null && at <= now + SKEW) t = Math.max(t, at); // `cut` stands before what is older than it; a line without a time stays behind the one before
      if (RUN.test(text(e?.run))) runs[i].add(e.run); mine.push({ l, t });
    }
  }
  if (files.length < 2) return { text: files[0] ?? "", runs };
  const at = rows.map(() => 0), out: string[] = [], seen = new Set<string>(); let last = new Set<number>(); // `last`: the files the line before came from
  for (;;) {
    const wait = pause(); if (wait) await wait; let best = -1;
    for (let i = 0; i < rows.length; i++) {
      while (at[i] < rows[i].length && seen.has(rows[i][at[i]].l)) at[i]++;
      const r = rows[i][at[i]], b = rows[best]?.[at[best]]; if (!r) continue;
      if (!b || r.t < b.t || (r.t === b.t && (last.has(i) !== last.has(best) ? last.has(i) : r.l < b.l))) best = i;
    }
    if (best < 0) break; const { l } = rows[best][at[best]]; last = new Set(rows.flatMap((r, i) => (r[at[i]]?.l === l ? [i] : []))); seen.add(l); out.push(l);
  }
  if (out.length > LINES_MAX) out.splice(0, out.length - LINES_MAX + 1, JSON.stringify({ v: 1, t: new Date(BEGIN).toISOString().slice(0, 19) + "Z", e: "cut" }));
  return { text: out.join("\n"), runs };
}

interface Place { head: string; at: number; built: boolean }
/** A record file of the task `name`, taken apart; null = it is no record at all. `also`: other names whose lines count as its own. */
export async function parseRecord(file: string, name: string, now: number, pause = breath(), also: string[] = []): Promise<Rec | null> {
  const r: Rec = { title: "", runs: [], old: [], heads: [], due: null, bad: 0, strange: 0, cut: false, next: Infinity }, lines = file.split("\n", LINES_MAX + 1); if (lines.length > LINES_MAX) return null;
  const runs = new Map<string, Run | null>(), places = new Map<string, Place>(); let place: Place | null = null, built = false;
  for (const raw of lines) {
    const wait = pause(); if (wait) await wait; const l = raw.trim(); if (!l) continue;
    const e = lineOf(l);
    const t = time(e?.t), from = time(e?.from), to = time(e?.to), ahead = Math.max(t ?? 0, to ?? 0) - now - SKEW, bad = () => { r.bad++; };
    if (e?.v !== 1 || t === null || (e.task !== undefined && e.task !== name && !also.includes(e.task as string))) { bad(); continue; }
    if (ahead > 0) { r.next = Math.min(r.next, now + ahead); bad(); continue; } // a clock was wrong, or the line is
    const before = place; place = null;
    if (e.e === "title") { if (typeof e.title === "string") r.title = e.title; else bad(); }
    else if (e.e === "cut") r.cut = true;
    else if (e.e === "due") { if (Array.isArray(e.stages)) r.due = [...new Set((e.stages as unknown[]).flatMap((s) => DUE.get(text(s)) ?? []))]; else bad(); }
    else if (e.e === "place") {
      if (typeof e.branch !== "string" || !/^[0-9a-f]{40,64}$/.test(text(e.head))) { bad(); continue; }
      places.set(e.branch, place = { head: e.head, at: t, built: places.get(e.branch)?.built ?? false });
    } else if (e.e === "start" || e.e === "end" || e.e === "gap") {
      if (!RUN.test(text(e.run)) || typeof e.stage !== "string" || (e.e === "gap" && (from === null || to === null || to < from))) { bad(); continue; }
      let run = runs.get(e.run);
      if (run === undefined) {
        const role = text(e.role) || e.stage, scripts = role === "scripts", at = scripts ? SCRIPTS.get(e.stage) : ROLES.get(role), station = at === "outcome" && (built || r.cut) ? "words" : at;
        run = station ? { run: e.run, step: Number.isInteger(e.step) && e.step > 0 && e.step < 1e4 ? e.step : null, station, role, sid: text(e.sid) || null, script: scripts, first: t, start: null, sign: t, end: null, result: null, why: "", silent: 0 } : null;
        runs.set(e.run, run); if (run) { r.runs.push(run); built ||= run.station === "backend" || run.station === "frontend"; } else r.strange++;
      }
      if (!run) continue;
      if (e.e === "start") run.start ??= t;
      else if (e.e === "gap") run.silent += to! - from!;
      else { run.end = t; run.result = resultOf(e.result); run.why = text(e.why); if (before && FIXES.has(run.station)) before.built = true; } // a hand-back notes where the work is, right before its end
      run.sign = Math.max(run.sign, t);
    } else bad();
  }
  const last = r.runs.findLast((x) => FIXES.has(x.station)), over = last?.end == null ? Infinity : Math.max(...r.runs.map((x) => (FIXES.has(x.station) ? x.end ?? 0 : 0))), at = [...places.values()].filter((p) => p.built || p.at >= over);
  if (at.some((p) => p.at >= over)) r.heads = at.map((p) => ({ head: p.head, at: p.at })); // a commit noted before the last build says nothing of it
  r.old = r.runs.splice(0, Math.max(0, r.runs.length - RUNS_MAX)); return r;
}

/** One time the task was at a station. `quiet`: it runs, without a sign for 15 minutes; `ended`: when it ended or was last heard of; null = not known. */
export interface Visit { r: Run; at: number; result: Result | "running" | null; minutes: number | null; waited: number | null; ended: number | null; quiet: boolean; /** it runs: its last sign */ sign: number | null; /** a step of another device, and one without an end of another clone here: which, in words */ on?: string }
/** A run of another device: which device, and the last sign its copy names, null = it does not say that the run is open. `stopped`: that device
 *  found that nobody works on it any more. `here`: another clone on this computer. */
export interface Away { on: string; sign: number | null; stopped?: boolean; here?: boolean }
/** Does the run of this live file go on, on this very computer? "stopped" = nobody works on it any more; "never" = it made no call, perhaps it was refused; null = it
 *  cannot be known. `at`: when it began. The page here, and what the other devices are told of it (server/place.ts), both ask this. */
export function lives(l: Omit<Live, "left">, r: { sid: string | null; script: boolean; at: number }, alive: Alive[], sure: boolean, now: number, space = pidSpace()): "running" | "stopped" | "never" | null {
  if (r.script) return !l.pid || (typeof l.space === "string" && l.space !== space) ? null : !stillRuns(l.pid, l.born || undefined) ? "stopped" : l.born ? "running" : null; // without its mark the number can be any program's
  if (!l.agent && now - r.at > FIRST_CALL) return "never"; const of = alive.filter((a) => a.sid === r.sid);
  return of.some((a) => a.startedAt !== null && a.startedAt <= r.at + 1000) ? "running" : r.sid && (sure || of.length) ? "stopped" : null;
}
const ends = new WeakMap<Left, { of: Run; run: Run }>();
/** A run with the end that only its live file knows; the same object each time, because its reason is looked through once. */
function endedAs(r: Run, l: Left): Run { let k = ends.get(l); if (k?.of !== r) ends.set(l, k = { of: r, run: { ...r, end: l.at, sign: Math.max(r.sign, l.at), result: l.result, why: l.why } }); return k!.run; }
/** What a record says at `now`. `alive`: the sessions that live; `sure`: every session of this computer is in it. `away`: the runs of other
 *  devices; that one of these is not found here says nothing: it has stopped where its device says so, else it runs while its last sign is fresh and is not known after that. */
export function look(runs: Run[], live: (run: string) => Live | null, alive_: Alive[], sure: boolean, now: number, away: (run: string) => Away | null = () => null): Visit[] {
  const of = new Map(runs.flatMap((r) => { const a = away(r.run); return a ? [[r, a] as const] : []; })), far = new Map([...of].filter(([r]) => r.end === null)), on = (r: Run) => { const a = of.get(r); return a && (r.end === null || !a.here) ? { on: a.on } : {}; };
  let last: Visit | null = null; const asked = new Set(runs.filter((r) => r.end === null && !far.has(r)).slice(-OPEN_MAX)); // of older ones without an end nothing is known
  const here = pidSpace();
  return runs.map((noted) => {
    const l = asked.has(noted) ? live(noted.run) : null, r = l?.left && l.left.at <= now + SKEW ? endedAs(noted, l.left) : noted;
    let result: Visit["result"] = r.result, ended = r.end, sign: number | null = r.end;
    if (r.end === null) {
      const f = far.get(noted), said = f && f.sign !== null && f.sign <= now + SKEW ? Math.min(f.sign, now) : null, heard = f ? Math.max(r.sign, said ?? 0) : l ? Math.max(r.sign, l.at <= now + SKEW ? Math.min(l.at, now) : 0) : null, at = r.start ?? r.first;
      const is = f ? (f.stopped ? "stopped" : said !== null && now - heard! <= QUIET ? "running" : null) : !asked.has(noted) ? null : l ? lives(l, { sid: r.sid, script: r.script, at }, alive_, sure, now, here) : "stopped";
      result = is === "never" ? null : is; sign = is === "never" ? null : heard; ended = result === "running" ? null : sign;
    }
    const at = r.start ?? r.first, worked = r.start === null || sign === null || sign < r.start || (r.end === null && result === null) ? null : Math.max(0, sign - r.start - r.silent);
    const v: Visit = { r, at, result, ended, quiet: result === "running" && sign !== null && now - sign > QUIET, sign: result === "running" ? sign : null, minutes: worked === null ? null : round(worked), ...on(noted), waited: !last ? null : last.result === "running" ? 0 : last.ended === null ? null : round(Math.max(0, at - last.ended)) };
    return (last = v);
  });
}
const round = (ms: number) => Math.round(ms / MIN * 10) / 10;

/** Where the task is: what runs (the last begun, one that gives signs before a silent one), else its last visit. */
export const current = (l: Visit[]): Visit | null => l.findLast((v) => v.result === "running" && !v.quiet) ?? l.findLast((v) => v.result === "running") ?? l.at(-1) ?? null;
/** `tries`: 1 more than the times a question's no brought it back to someone who fixes; `fixing`: the visits of which the last such way is not over, each with the visits that said no. */
export function returns(l: Visit[]): { tries: number; fixing: Map<Visit, Visit[]> } {
  const open = new Map<Station, Visit>(), fixing = new Map<Visit, Visit[]>(); let tries = 1, back: Visit[] | null = null;
  for (const v of l) {
    if (FIXES.has(v.r.station)) { const no = [...open.values()].filter((x) => x.ended! <= v.at); if (no.length) { tries++; back = no; open.clear(); } if (back) fixing.set(v, back); }
    else if (ASKS.has(v.r.station)) { back = null; open.delete(v.r.station); if (v.result === "fail" && v.ended !== null) open.set(v.r.station, v); }
  }
  return { tries, fixing };
}

/** Each station: while it runs, its name after "during", when it is over, who does it. */
const SAY: Record<Station, [string, string, string, string]> = {
  outcome: ["Working out what it should give you", "the work on what it should give you", "What it should give you is written down", "Product"],
  design: ["Being designed", "the design", "Designed", "Architect"],
  mockup: ["Being drawn as a mockup", "the work on the mockup", "The mockup is drawn", "Designer"],
  backend: ["Being built: what is behind the screens", "the work behind its screens", "What is behind the screens is built", "Backend"],
  frontend: ["Being built: the screens", "the work on its screens", "The screens are built", "Frontend"],
  docs: ["Being written down", "the writing", "Written down", "Docs"],
  checks: ["The automatic checks are running", "the automatic checks", "The automatic checks found no problem", "Scripts"],
  review: ["Being reviewed", "the review", "Reviewed, no problem found", "Reviewer"],
  use: ["Being tried out", "the trial", "Tried out, no problem found", "QA"],
  looks: ["Its looks are being checked", "the check of its looks", "Its looks are checked, no problem found", "UX"],
  words: ["Its texts are being checked", "the check of its texts", "Its texts are checked, no problem found", "Product"],
  systems: ["Being checked on every system", "the check on every system", "Checked on every system, no problem found", "Scripts"],
  release: ["Being released", "the release", "Released", "Release"],
};
const capital = (t: string) => t[0].toUpperCase() + t.slice(1);
/** What comes after a visit that said yes: the first station the last change needs and that said nothing good since the last build; null = not known. */
export function nextOf(l: Visit[], due: Station[] | null): Station | null {
  const v = current(l); if (!due || v?.result !== "pass") return null; const since = l.slice(l.findLastIndex((x) => x.r.station === "backend" || x.r.station === "frontend") + 1);
  return due.find((s) => s !== "design" && !since.some((x) => x.r.station === s && x.result === "pass")) ?? null;
}
/** One sentence: where the task is and who has it. `why`: the reason of a no, hidden and cut already; `found`: the visits that said no and are being answered to, none = it is no fix. */
export function sentenceOf(v: Visit, found: Visit[], why: string): string {
  const [doing, during, over, who] = SAY[v.r.station], on = v.on ? ` on ${v.on}` : "";
  if (v.result === "running") {
    if (!found.length) return `${doing} (${who}${on && `,${on}`})${v.quiet ? ", but without a sign for more than 15 minutes" : ""}.`;
    const by = [...new Set(found.map((x) => (x.r.script ? SAY[x.r.station][1] : x.r.station === "review" ? "the Reviewer" : SAY[x.r.station][3])))];
    return `${who}${on} is fixing what ${by.join(" and ")} found${why ? `: ${why.replace(/[\s.]+$/, "")}` : ""}.${v.quiet ? " No sign of it for more than 15 minutes." : ""}`;
  }
  if (v.result === "stopped") return `Stopped during ${during} (${who}${on && `,${on}`}).`;
  if (v.result === "pass") return `${found.length ? "The problem is fixed, to be checked again" : over} (${who}).`;
  if (v.result === null) {
    if (!v.on) return `How ${during} (${who}) ended is not recorded.`;
    const where = v.on === "this computer" ? "in another copy of this project" : `on ${v.on}`, here = v.on === "this computer" || v.on === "another device" ? "This one" : "This device";
    return `${capital(during)} ran ${where}. ${here} has not heard how ${during.endsWith("checks") ? "they" : "it"} ended.`;
  }
  return `${capital(during)} (${who}) ${ASKS.has(v.r.station) ? "found a problem" : "ended with a problem"}${why ? `: ${why.replace(/[\s.]+$/, "")}` : ""}.`;
}
