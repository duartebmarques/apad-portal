// D123 Problem reports, the local half: the one owner of fault records and of the fault journal. Nothing here sends
// anything; sending is server/reports.ts (S6), the report format server/report-schema.ts.
//  record    one JSON object per fault (`<time>-<pid>.json` in a fault folder, or handed in by the server itself):
//            {"v":1,"source","kind","errorClass","errno","message","frames":["<file>:<function>",…],"where","time"} plus,
//            for an agent's report, "component" and "defect"; "inApad" (the error's path is one of APAD's own program files),
//            "input" (G1: it came from the request's own input), "evidence" (G5: the first exit named an APAD option).
//            `where` is kept only for an agent's report, mapped to APAD's or the playbook's file or a rule id when it is
//            added (a record whose `where` cannot be mapped is refused); never as given.
//            parseRecord() checks it once where it enters; a malformed one or one over 8 KB is dropped and counted.
//  journal   <state>/faults/journal.json (0600, written whole by tmp + rename): one entry per signature with its last
//            occurrences (time + the session or server run it came from), the attribution and why, the storm breaker.
//  attribute who a fault belongs to (SPEC D123 table): apad or playbook (the only ones a report may go to), claude-code,
//            environment, misuse (a tool used wrongly) or uncertain; anything not plainly APAD's stays local.
//  vocabulary reportVocab(): a release's shipped server/report-vocab.txt, or a development checkout's own, made on
//            demand and cached by HEAD commit in <state>/faults/report-vocab.txt; none = no report is built.
//  threshold a fault counts as repeated (ready to send) at 3 occurrences in at least 2 sessions or server runs within
//            7 days; a crash at 2; an agent's report once 2 distinct sessions made it.
// Same code on Linux and Windows (paths of either form are read; the rename retries on Windows: os.ts replaceFile).
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { APAD_DIR, checkWrite, covered, kind as folderKind, programList, where as whereOf } from "./layout";
import { bornMark, dirKey, readSmallFile, sameProcess, writeAtomic } from "./os";
import { framesOf } from "./fault-frames";
export { framesOf };
import { readAsk, type Ask } from "./report-ask";
import { DEFECTS, ERRNOS, errorClassOf, loadVocab, mapFrame, parseVocab, headSources, isSeen, mapWhere, ownFrame, placesAt, relTo, seenOf, signature, template, usable, VOCAB_FILE, vocabText, type Places, type Seen, type Vocab } from "./report-schema";

export const RECORD_MAX = 8192;
export const WINDOW_MS = 7 * 86400_000;
export const STORM_MAX = 10, STORM_WINDOW_MS = 3600_000, STORM_PAUSE_MS = 24 * 3600_000;
const MAX_ENTRIES = 500, MAX_OCC = 100;

export const SOURCES = ["server", "hook", "client", "playbook", "agent"] as const;
/** Report kinds (SPEC D123 section 7), one the user asks for (D123 m: it names only a part of APAD and what went wrong there), what the recorder saw without an error (D123 p), plus the local-only ones: a session that ended on its own (G6) and a playbook
 *  tool's usage error (G12). */
export const KINDS = ["exception", "crash", "hook", "session-start", "client", "tool-crash", "update", "agent-report", "user-report", "stall", "repeat", "wait", "session-end", "tool-usage"] as const;
/** errno values that mean this computer, not APAD (EACCES/EPERM only outside the APAD folder); HTTP401/HTTP403 = a
 *  sign-in GitHub refused. */
export const ENV_ERRNOS = [...ERRNOS, "HTTP401", "HTTP403"] as const;
const CRASH_KINDS = new Set(["crash", "hook", "tool-crash", "stall"]);
/** The reports part's own files: a fault there is never reported (SPEC D123 section 11.3). */
export const OWN_FILES = ["server/faults.ts", "server/report-schema.ts", "server/reports.ts", "server/reports-api.ts"];

export type Source = typeof SOURCES[number];
export type Kind = typeof KINDS[number];
export interface FaultRecord {
  v: 1; source: Source; kind: Kind; errorClass: string; errno: string; message: string; frames: string[]; where: string; time: number;
  component?: "apad" | "playbook" | "host"; defect?: typeof DEFECTS[number]; inApad?: boolean; input?: boolean; evidence?: boolean;
  /** a report without an error only: names of server/flows.ts and numbers, checked where the journal takes it (report-schema.ts seenOf) */
  seen?: Seen;
}

/** One record as it enters (a file's text or the server's own object): null = malformed (the caller counts it). */
export function parseRecord(input: string | unknown): FaultRecord | null {
  let j: any = input;
  if (typeof input === "string") { if (input.length > RECORD_MAX) return null; try { j = JSON.parse(input); } catch { return null; } }
  else { try { if (JSON.stringify(input).length > RECORD_MAX) return null; } catch { return null; } }
  if (!j || typeof j !== "object" || Array.isArray(j) || j.v !== 1) return null;
  const s = (x: unknown, max: number) => (typeof x === "string" && x.length <= max ? x : null);
  const source = SOURCES.find((x) => x === j.source), kind = KINDS.find((x) => x === j.kind);
  const errorClass = s(j.errorClass ?? "", 100), errno = s(j.errno ?? "", 40), message = s(j.message ?? "", 2000), where = s(j.where ?? "", 300);
  if (!source || !kind || errorClass === null || errno === null || message === null || where === null) return null;
  if (!Array.isArray(j.frames ?? []) || (j.frames ?? []).length > 32 || (j.frames ?? []).some((f: unknown) => s(f, 600) === null)) return null;
  if (typeof j.time !== "number" || !Number.isFinite(j.time) || j.time <= 0) return null;
  for (const k of ["inApad", "input", "evidence"]) if (j[k] !== undefined && typeof j[k] !== "boolean") return null;
  const r: FaultRecord = { v: 1, source, kind, errorClass, errno, message, frames: [...(j.frames ?? [])], where, time: j.time };
  for (const k of ["inApad", "input", "evidence"] as const) if (j[k] !== undefined) r[k] = j[k];
  if (kind === "agent-report") {
    if (source !== "agent" || !["apad", "playbook", "host"].includes(j.component) || !DEFECTS.includes(j.defect) || !where) return null;
    r.component = j.component; r.defect = j.defect;
  } else if (j.component !== undefined || j.defect !== undefined) return null;
  if (isSeen(kind)) { // made by the server alone: from the user's own choice, or by its recorder
    const x = j.seen; if (source !== "server" || !x || typeof x !== "object" || (kind === "user-report" && (s(x.part, 40) === null || s(x.what, 40) === null || (x.flow !== undefined && s(x.flow, 40) === null)))) return null;
    r.seen = kind === "user-report" ? { part: x.part, what: x.what, ...(x.flow !== undefined ? { flow: x.flow } : {}) } : x;
  } else if (j.seen !== undefined) return null;
  return r;
}

/** A frame string back into file and function (the function is after the last colon: a Windows path has one too). */
export function splitFrame(f: string): { file: string; fn: string } {
  const i = f.lastIndexOf(":");
  return i <= 0 ? { file: f, fn: "" } : { file: f.slice(0, i), fn: f.slice(i + 1) };
}

/** A record of an error the server caught itself. */
export function fromError(e: unknown, kind: Kind, o: { source?: Source; message?: string; time?: number; input?: boolean } = {}): FaultRecord {
  const err = e as any, cls = err?.constructor?.name && err instanceof Error ? (err.name !== "Error" ? err.name : err.constructor.name) : "Unknown";
  const errno = typeof err?.code === "string" ? err.code.slice(0, 40) : "";
  const r: FaultRecord = { v: 1, source: o.source ?? "server", kind, errorClass: String(cls).slice(0, 100), errno, message: String(o.message ?? err?.message ?? err ?? "").split("\n")[0].slice(0, 2000),
    frames: framesOf(err?.stack ?? ""), where: "", time: o.time ?? Date.now() };
  if (typeof err?.path === "string") r.inApad = inProgram(err.path);
  if (o.input) r.input = true;
  return r;
}
let programEntries: ReturnType<typeof programList> | null = null;
/** Is `path` one of APAD's own program files (inside the APAD folder and covered by PROGRAM.files' program entries,
 *  so never the personal folder, the runtime or the playbook)? */
export function inProgram(path: string, apadDir = APAD_DIR): boolean {
  const rel = relTo(path, apadDir); if (rel === null) return false;
  programEntries ??= programList(apadDir).filter((e) => e.tag === "program");
  return !!covered(rel, programEntries);
}
/** Error codes that, on one of APAD's own program files, are APAD's (its file missing, already there, held or not
 *  writable), not this computer's. */
const PROGRAM_ERRNOS = ["EACCES", "EPERM", "ENOENT", "EEXIST", "EBUSY"];
/** G1: does this error come from the request's own input (a folder the user chose, a body that is not JSON) rather
 *  than from APAD? A path outside the APAD folder, or a JSON parse error. */
export function fromInput(e: unknown): boolean {
  const err = e as any;
  return (typeof err?.path === "string" && !relTo(err.path, APAD_DIR)) || (err?.name === "SyntaxError" && /JSON/i.test(String(err?.message ?? "")));
}
const logged = new Map<string, number>();
/** Log a fault on stderr, at most once a minute for the same fault (a handler failing on every message stays one line). */
export function logFault(label: string, rec: FaultRecord, now = Date.now()): void {
  const key = [label, rec.kind, rec.errorClass, rec.frames[0] ?? "", rec.message.slice(0, 80)].join("|");
  if (now - (logged.get(key) ?? -Infinity) < 60_000) return;
  if (logged.size > 200) logged.clear();
  logged.set(key, now);
  console.error(`${label}:`, rec.message.split("\n")[0].slice(0, 300));
}

/** The places frames are mapped against: this APAD folder and its playbook (report-schema owns the mapping). */
export const places = (apadDir = APAD_DIR, playbookDir = process.env.APAD_PLAYBOOK_DIR || join(APAD_DIR, "agentic-pipeline-playbook")): Places => placesAt(apadDir, playbookDir);
/** The cache of a development checkout's vocabulary, in the state folder: first line `# commit <HEAD>`, plus
 *  ` without the playbook` when it was made without the playbook's half. */
export const vocabCache = (state: string) => join(state, "faults", "report-vocab.txt");
/** The report vocabulary this APAD folder uses (SPEC D123 b); null = none here, and then no report is built.
 *  A development checkout makes it on demand from its program and the playbook at the commit it points at, cached by
 *  HEAD commit in the state folder (a cache of another commit is made again; uncommitted edits are not looked at); a
 *  checkout without its playbook gets APAD's half only (fewer words pass, never more). Any
 *  other folder reads the server/report-vocab.txt its release carries (generated by ./apad release, never tracked). */
export function reportVocab(apadDir = APAD_DIR, state = whereOf(apadDir).state, sources = () => headSources(apadDir, (rel) => !!covered(rel, programList(apadDir).filter((e) => e.tag === "program")))): Vocab | null {
  if (folderKind(apadDir) !== "dev") {
    const f = join(apadDir, "server", "report-vocab.txt");
    try { const v = f === VOCAB_FILE ? loadVocab() : loadVocab(f); return usable(v) ? v : null; } catch { return null; }
  }
  const r = Bun.spawnSync(["git", "-C", apadDir, "rev-parse", "HEAD"], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
  const head = r.exitCode === 0 ? r.stdout.toString().trim() : "";
  if (!/^[0-9a-f]{40}$/.test(head)) return null;
  const cache = vocabCache(state), src = sources(), first = `# commit ${head}${src.playbook ? "" : " without the playbook"}\n`;
  try { const t = readFileSync(cache, "utf8").replace(/\r\n/g, "\n"); if (t.startsWith(first)) { const v = parseVocab(t); if (usable(v)) return v; } } catch {}
  const text = first + vocabText(src);
  try {
    mkdirSync(join(state, "faults"), { recursive: true, mode: 0o700 });
    checkWrite(cache, "report vocabulary cache", apadDir); writeAtomic(cache, text);
  } catch (e) { console.error("faults: the report vocabulary could not be cached:", (e as Error).message.split("\n")[0]); }
  return parseVocab(text);
}

export type Who = "apad" | "playbook" | "claude-code" | "environment" | "misuse" | "uncertain";
interface Facts { source: Source; kind: Kind; errno: string; errorClass?: string; inApad?: boolean; input?: boolean; evidence?: boolean; noVocab?: boolean; topFrame: string; component: "apad" | "playbook" | "host"; sessions: number; seen?: Seen }
/** SPEC D123 section 5, in its order; `why` is shown on the fault's row. */
export function attribute(f: Facts): { who: Who; why: string } {
  if (f.kind === "agent-report") {
    if (f.component === "host") return { who: "claude-code", why: "an agent named the program that runs it, not APAD" };
    return f.sessions >= 2 ? { who: f.component, why: `an agent reported it in ${f.sessions} sessions` } : { who: "uncertain", why: "an agent reported it in one session so far" };
  }
  if (f.kind === "user-report") return { who: f.component === "playbook" ? "playbook" : "apad", why: "you asked for this report" };
  if (isSeen(f.kind)) {
    const { sign = "", ended, lasted = 0 } = f.seen ?? {};
    if (sign === "busy" && f.topFrame === "-") return { who: "uncertain", why: "APAD was busy for minutes without a reason it knows, and none of its own functions was seen at work" };
    if (["blocked", "memory", "frozen"].includes(sign)) return { who: "uncertain", why: sign === "memory" ? "APAD used very much memory; it cannot tell what for" : "APAD stood still; it cannot tell whether this computer did, or a drive that gave no answer" };
    if (sign.startsWith("loop-") && ended === "by-itself" && lasted < 120_000) return { who: "uncertain", why: "APAD gave no answer for a while and went on by itself: on a slow computer honest work can do that" };
    return { who: "apad", why: sign === "repeat" ? "APAD did the same again and again and nothing came of it" : sign === "waiting" ? "APAD waited far longer than it ever should" : sign === "busy" ? "APAD was busy for minutes with nothing to do" : "APAD was in a loop and gave no answer" };
  }
  if (f.kind === "session-end") return { who: "claude-code", why: "Claude Code ended on its own (not closed by you or by APAD)" };
  if (f.noVocab) return { who: "uncertain", why: "kept while this APAD had no report vocabulary, so it cannot be told apart" };
  if (f.input) return { who: "environment", why: "it came from what was asked (a folder or value chosen), not from APAD" };
  const ownFile = f.inApad === true && PROGRAM_ERRNOS.includes(f.errno);
  if (ENV_ERRNOS.includes(f.errno as any) && !ownFile)
    return { who: "environment", why: f.errno.startsWith("HTTP") ? "GitHub refused the sign-in" : `this computer answered ${f.errno}` };
  if (f.errorClass === "TimeoutError") return { who: "environment", why: "something this computer asked did not answer in time" };
  if (f.errno && !ownFile) return { who: "uncertain", why: "an error code APAD does not know" };
  if (f.kind === "tool-usage") return { who: "misuse", why: "a playbook tool was called the wrong way" };
  if (f.kind === "tool-crash") return { who: "playbook", why: "a playbook tool crashed" };
  if (f.kind === "session-start") return f.evidence ? { who: "apad", why: "Claude Code named one of APAD's options when it stopped at once, and runs without them" }
    : { who: "uncertain", why: "Claude Code runs without APAD's options, but its first stop named none of them" };
  if (f.kind === "update") return { who: "apad", why: "an update was put back because of APAD itself" };
  const top = splitFrame(f.topFrame).file;
  if (OWN_FILES.includes(top)) return { who: "uncertain", why: "a fault of the problem reports part itself is never reported" };
  if (top.startsWith("web/vendor/")) return { who: "uncertain", why: "it came from a library APAD ships, not from APAD's own code" };
  if (top.startsWith("bin/")) return { who: "playbook", why: "it came from a playbook tool" };
  if (f.topFrame !== "-" && f.topFrame !== "<other>") return { who: "apad", why: "it came from APAD's own program" };
  if (f.kind === "hook") return { who: "uncertain", why: "a hand-off did not finish in time (a busy computer?)" };
  return { who: "uncertain", why: "APAD cannot tell where it came from" };
}

/** An agent's `where` for its component (the playbook checks only its shape): apad or host → a file of APAD's own
 *  program (its code files); playbook → a rule id the playbook has, or a file of the playbook folder. Else null. */
export function whereFor(component: "apad" | "playbook" | "host", where: string, v: Vocab, pl: Places): string | null {
  const w = mapWhere(where, v, pl); if (w === null) return null;
  const own = new Set(v.sections.get("files") ?? []), pb = new Set(v.sections.get("playbook-places") ?? []);
  if (component === "playbook") return v.rules.has(w) || pb.has(w) ? w : null;
  return own.has(w) ? w : null;
}
// The journal keeps only the allow-listed fields (server/report-schema.ts), so its signature is the report's.
const componentOf = (r: FaultRecord): "apad" | "playbook" | "host" => r.component ?? (r.source === "playbook" ? "playbook" : "apad");

interface Occ { t: number; run: string }
export interface JournalEntry {
  sig: string; source: Source; kind: Kind; component: "apad" | "playbook" | "host"; errorClass: string; errno: string; inApad?: boolean; input?: boolean; evidence?: boolean;
  /** kept while there was no vocabulary: never ready to send; dropped once a vocabulary is here */
  noVocab?: boolean;
  topFrame: string; frames: string[]; message: string; where: string; defect: string; seen?: Seen;
  occ: Occ[]; count: number; firstSeen: number; lastSeen: number;
}
interface JournalFile { v: 1; entries: Record<string, JournalEntry>; bad: number; storm: { firsts: number[]; pausedUntil: number }; marks: string[] }
export type RowState = "waiting" | "ready" | "held" | "claude-code" | "environment" | "misuse";
export const STATE_TEXT: Record<RowState, string> = {
  waiting: "waiting for a repeat", ready: "ready to send", held: "held: not sure it is APAD's", "claude-code": "not APAD's: Claude Code",
  environment: "not APAD's: this computer", misuse: "not APAD's: a playbook tool used the wrong way",
};
export interface Row {
  sig: string; component: string; kind: Kind; errorClass: string; topFrame: string; message: string; where: string; defect: string; seen?: Seen;
  count: number; sessions: number; firstSeen: number; lastSeen: number; who: Who; why: string; state: RowState; stateText: string; /** state waiting: what for */ awaits?: string;
}

const open = new Set<FaultJournal>();
process.on("exit", () => { for (const j of open) try { j.flush(); } catch {} });
/** The journal of one state folder. Only the server writes it (one process). A new signature is saved at once; a
 *  repeat is counted in memory and saved at most every SAVE_MS, and on exit (flush). */
export const SAVE_MS = 3000;
export class FaultJournal {
  readonly dir: string; readonly file: string;
  private j: JournalFile;
  private vocab?: Vocab;
  /** `v` absent: this APAD folder's vocabulary (reportVocab), looked up at the first fault, not at start. */
  constructor(private state: string, private pl: Places = places(), v?: Vocab) {
    this.vocab = v;
    this.dir = join(state, "faults"); this.file = join(this.dir, "journal.json");
    this.j = this.read();
    open.add(this);
  }
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private pruned = false;
  /** Save soon (coalesced), not now. */
  private later() {
    this.dirty = true;
    if (!this.timer) { this.timer = setTimeout(() => { this.timer = null; this.flush(); }, SAVE_MS); (this.timer as any).unref?.(); }
  }
  /** Write what is pending now. */
  flush() { if (this.timer) { clearTimeout(this.timer); this.timer = null; } if (this.dirty) this.trySave(); }
  private saveLogged = 0;
  /** Save; a journal that cannot be written (a full disk, no access) keeps its counts in memory and is tried again at
   *  the next save. Logged at most once a minute and never recorded as a fault (that would write the journal again). */
  private trySave(now = Date.now()): boolean {
    try { this.save(); return true; } catch (e) {
      this.dirty = true;
      if (now - this.saveLogged >= 60_000) { this.saveLogged = now; console.error("faults: the fault journal could not be saved; it is kept in memory and saved again later:", String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)); }
      return false;
    }
  }
  private read(): JournalFile {
    const empty: JournalFile = { v: 1, entries: {}, bad: 0, storm: { firsts: [], pausedUntil: 0 }, marks: [] };
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch { return empty; }
    if (!j || j.v !== 1 || typeof j.entries !== "object" || !j.entries) return empty;
    return { v: 1, entries: j.entries, bad: Number(j.bad) || 0, storm: { firsts: Array.isArray(j.storm?.firsts) ? j.storm.firsts : [], pausedUntil: Number(j.storm?.pausedUntil) || 0 }, marks: Array.isArray(j.marks) ? j.marks : [] };
  }
  private save() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeAtomic(this.file, JSON.stringify(this.j) + "\n");
    this.dirty = false;
  }
  get bad() { return this.j.bad; }
  /** The vocabulary faults are kept with; none here (a copy without one) keeps them without words or frames, said once. */
  private get v(): Vocab {
    if (!this.vocab) {
      const v = reportVocab(APAD_DIR, this.state);
      if (!v) console.error("faults: there is no report vocabulary here; faults are kept without words or frames and no report is built");
      this.vocab = v ?? parseVocab("");
    }
    return this.vocab;
  }
  /** A malformed record was dropped (counted, never reported). */
  dropped(n = 1) { this.j.bad += n; this.later(); }
  /** Once per key (an update journal already recorded, …): true the first time. */
  once(key: string): boolean {
    if (this.j.marks.includes(key)) return false;
    this.j.marks = [...this.j.marks, key].slice(-50); this.trySave(); return true;
  }
  /** Sending is paused until this time (storm breaker), or 0. */
  pausedUntil(now = Date.now()) { return this.j.storm.pausedUntil > now ? this.j.storm.pausedUntil : 0; }

  /** One occurrence from session or server run `run`; returns the entry's signature, or "" when the record is refused
   *  (an agent's report whose `where` is not APAD's or the playbook's file nor a rule id the playbook has: counted as
   *  dropped). The journal keeps only allow-listed values: frames, message and `where` mapped, an unknown errno as "other". */
  add(rec: FaultRecord, run: string, now = Date.now()): string {
    const noVocab = !usable(this.v);
    if (!noVocab && !this.pruned) { // faults kept without a vocabulary cannot be told apart once there is one (their words were dropped): they go
      this.pruned = true;
      for (const k of Object.keys(this.j.entries)) if (this.j.entries[k].noVocab) delete this.j.entries[k];
    }
    let where = "";
    if (rec.kind === "agent-report") { const w = noVocab ? null : whereFor(rec.component!, rec.where, this.v, this.pl); if (w === null) { this.dropped(); return ""; } where = w; }
    const errno = !rec.errno ? "" : ENV_ERRNOS.includes(rec.errno as any) ? rec.errno : "other";
    const frames = rec.frames.slice(0, 8).map((f) => mapFrame(f, this.v, this.pl));
    const got = isSeen(rec.kind) ? (noVocab ? null : seenOf(rec.kind, rec.seen ?? {}, this.v, frames)) : undefined; if (got === null) { this.dropped(); return ""; }
    const asked = rec.kind === "user-report", topFrame = rec.kind === "agent-report" ? "-" : got ? ownFrame(frames) : frames[0] ?? "-";
    const errorClass = rec.kind === "agent-report" ? "" : errorClassOf(rec.errorClass, errno === "other" ? "" : errno, this.v);
    const component = got?.component ?? componentOf(rec), message = rec.kind === "agent-report" ? "" : template(rec.message, this.v);
    const sig = got ? got.sig : rec.kind === "agent-report" ? signature([component, "agent-report", rec.defect!, where]) : signature([component, rec.kind, errorClass, topFrame, message]);
    let e = this.j.entries[sig], fresh = false;
    if (!e) {
      e = this.j.entries[sig] = { sig, source: rec.source, kind: rec.kind, component, errorClass, errno, ...(rec.inApad !== undefined ? { inApad: rec.inApad } : {}),
        ...(rec.input ? { input: true } : {}), ...(rec.evidence ? { evidence: true } : {}), ...(noVocab ? { noVocab: true } : {}),
        topFrame, frames, message, where, defect: rec.defect ?? "", ...(got ? { seen: got.seen } : {}), occ: [], count: 0, firstSeen: now, lastSeen: now };
      fresh = true;
      const who = this.judge(e, now).who;
      if ((who === "apad" || who === "playbook") && !asked) { // storm breaker: many new reportable faults in an hour pause sending for a day
        const st = this.j.storm; st.firsts = [...st.firsts.filter((t) => now - t < STORM_WINDOW_MS), now];
        if (st.firsts.length > STORM_MAX) st.pausedUntil = now + STORM_PAUSE_MS;
      }
    }
    if (got && !fresh && (got.seen.lasted ?? 0) >= (e.seen?.lasted ?? 0)) { e.seen = got.seen; e.frames = frames; } // the case that says the most
    e.occ = [...e.occ, { t: now, run }].slice(-MAX_OCC); e.count++; e.lastSeen = Math.max(e.lastSeen, now);
    const keys = Object.keys(this.j.entries);
    if (keys.length > MAX_ENTRIES) for (const k of keys.sort((a, b) => this.j.entries[a].lastSeen - this.j.entries[b].lastSeen).slice(0, keys.length - MAX_ENTRIES)) delete this.j.entries[k];
    if (fresh) this.trySave(); else this.later(); // a repeat is coalesced
    return sig;
  }
  private recent(e: JournalEntry, now: number) { const occ = e.occ.filter((o) => now - o.t <= WINDOW_MS); return { occ: occ.length, runs: new Set(occ.map((o) => o.run)).size }; }
  private judge(e: JournalEntry, now: number) {
    return attribute({ source: e.source, kind: e.kind, errno: e.errno, errorClass: e.errorClass, inApad: e.inApad, input: e.input, evidence: e.evidence, noVocab: e.noVocab, topFrame: e.topFrame, component: e.component, sessions: this.recent(e, now).runs, seen: e.seen });
  }
  /** Repeated enough to be sent (SPEC D123 section 6). */
  repeated(e: JournalEntry, now = Date.now()): boolean {
    if (e.kind === "user-report") return false; // it goes because the user asked, never by itself (reports.ts ask)
    const r = this.recent(e, now);
    if (e.kind === "agent-report") return r.runs >= 2;
    if (CRASH_KINDS.has(e.kind)) return r.occ >= 2;
    return r.occ >= 3 && r.runs >= 2;
  }
  /** What a problem that is not reported yet waits for, in a person's words. */
  private awaits(e: JournalEntry, now: number): string {
    const r = this.recent(e, now);
    if (e.kind === "agent-report") return "waits until another session finds it too";
    if (CRASH_KINDS.has(e.kind) || r.occ < 3) return "waits until it happens again";
    return e.source === "server" || e.source === "client" ? "waits until it also happens after a restart" : "waits until it happens in another session too";
  }
  entry(sig: string): JournalEntry | null { return this.j.entries[sig] ?? null; }
  rows(now = Date.now()): Row[] {
    return Object.values(this.j.entries).sort((a, b) => b.lastSeen - a.lastSeen).map((e) => {
      const { who, why } = this.judge(e, now);
      const state: RowState = who === "apad" || who === "playbook" ? (this.repeated(e, now) ? "ready" : "waiting") : who === "uncertain" ? "held" : who;
      return { sig: e.sig, component: e.component, kind: e.kind, errorClass: e.errorClass, topFrame: e.topFrame, message: e.message, where: e.where, defect: e.defect, ...(e.seen ? { seen: e.seen } : {}),
        count: e.count, sessions: new Set(e.occ.map((o) => o.run)).size, firstSeen: e.firstSeen, lastSeen: e.lastSeen, who, why, state, stateText: STATE_TEXT[state], ...(state === "waiting" && e.kind !== "user-report" ? { awaits: this.awaits(e, now) } : {}) };
    });
  }
}

/** The server run's mark (`faults/run.json`): a start that finds the last run neither stopped cleanly nor recorded as a
 *  crash records "ended unexpectedly" (power cut, killed, the computer stopped). */
export class RunMark {
  readonly file: string; readonly run: string;
  constructor(state: string, pid = process.pid, now = Date.now()) { this.file = join(state, "faults", "run.json"); this.run = `run-${pid}-${now}`; }
  /** (which program of which folder it is, for a launcher that gets no answer: marked) */
  private readonly me = { mark: bornMark(process.pid), dir: dirKey(APAD_DIR) };
  private write(o: object) {
    mkdirSync(join(this.file, ".."), { recursive: true, mode: 0o700 });
    writeAtomic(this.file, JSON.stringify({ ...o, ...this.me }) + "\n");
  }
  /** At start: the previous run if it ended unexpectedly (its run id), then this run is marked as running. */
  start(): string | null {
    let prev: any = null; try { prev = JSON.parse(readFileSync(this.file, "utf8")); } catch {}
    try { this.write({ run: this.run, clean: false, crashed: false }); } catch (e) { console.error("faults: the run mark could not be written:", String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)); }
    return prev && typeof prev.run === "string" && prev.run !== this.run && prev.clean === false && prev.crashed === false && prev.closing !== true ? prev.run : null;
  }
  clean() { try { this.write({ run: this.run, clean: true, crashed: false }); } catch {} }
  /** It stops and its sessions have ended: cut off from here on it did not crash, but until it has ended it is still this folder's server (`marked`). */
  closing() { try { this.write({ run: this.run, clean: false, crashed: false, closing: true }); } catch {} }
  crashed() { try { this.write({ run: this.run, clean: false, crashed: true }); } catch {} }
  /** A restart that fell back to this server: running again. */
  running() { try { this.write({ run: this.run, clean: false, crashed: false }); } catch {} }
}

const markIn = (state: string): { j: any; pid: number } => { try { const j = JSON.parse(readFileSync(join(state, "faults", "run.json"), "utf8")); return { j, pid: Number(/^run-(\d+)-/.exec(String(j?.run))?.[1] ?? 0) }; } catch { return { j: null, pid: 0 }; } };
/** The number of the server that marked this state folder, run from the APAD folder `dir`, while its program lives; else 0. By its
 *  number and start and the folder's key, so a copied folder's mark, or a number that is another program's by now, does not count.
 *  A server of before this mark is not known by it. */
export function marked(state: string, dir: string): number {
  const { j, pid } = markIn(state); return pid && j.clean === false && typeof j.mark === "string" && sameProcess(pid, j.mark) && j.dir === dirKey(dir) ? pid : 0;
}
/** The user had the server `pid` ended, which did not do it by itself: that is no unexpected end. */
export function endedByUser(state: string, pid: number): void {
  const m = markIn(state); if (m.pid === pid && m.j.clean === false) try { writeAtomic(join(state, "faults", "run.json"), JSON.stringify({ ...m.j, clean: true }) + "\n"); } catch {}
}

// The capture points (SPEC D123 G1-G11) hand their records here; the server installs the sink that keeps them. In a
// program without one (the CLI, a test of one module) nothing is kept.
let sink: ((rec: FaultRecord, run?: string) => void) | null = null;
export function setFaultSink(fn: typeof sink) { sink = fn; }
/** Record one fault; never throws (a fault while recording a fault is only logged). `run` = the session it came from. */
export function noteFault(rec: FaultRecord | null, run?: string): void {
  if (!rec || !sink) return;
  try { sink(rec, run); } catch (e) { console.error("faults: a fault could not be recorded:", String((e as Error)?.message ?? e).split("\n")[0]); }
}
/** A fault APAD noticed without an error object (a hand-off that never finished, a session's end, …). */
export const plainFault = (kind: Kind, message: string, errorClass = "Unknown", o: { errno?: string; frames?: string[]; time?: number } = {}): FaultRecord =>
  ({ v: 1, source: "server", kind, errorClass, errno: o.errno ?? "", message, frames: o.frames ?? [], where: "", time: o.time ?? Date.now() });
/** A crashed program's error output (the health check's stderr): its error line and stack, or null when it has neither. */
export function fromOutput(text: string, kind: Kind): FaultRecord | null {
  const t = String(text ?? ""), m = t.match(/^\s*([A-Z][A-Za-z]{2,40}(?:Error|Exception)): (.*)$/m);
  const frames = framesOf(t);
  if (!m && !frames.length) return null;
  return plainFault(kind, (m?.[2] ?? "").slice(0, 2000), m?.[1] ?? "Unknown", { frames });
}

/** S8: a session's fault folder (`<usage dir>/<id>.faults`, PLAYBOOK_FAULT_DIR of the session): each record file read
 *  once and deleted; a hook's, a playbook tool's or an agent's record is kept (`keep`), any other source or a malformed
 *  one is dropped and counted (`bad`). Record files are `<ms>-<pid>.json`, written as `.<name>.tmp` and renamed.
 *  The folder must be a real folder directly in the usage folder (a link, or a folder elsewhere, is not read); an entry
 *  is read only when it is a regular file of at most RECORD_MAX bytes (os.ts readSmallFile: no link followed, no FIFO
 *  or device waited on); only an accepted record or a regular file is deleted, anything else is left and counted once.
 *  A request to report a problem (report-ask.ts) lies there too and goes to `asked`: it is no fault.
 *  A file that cannot be deleted yet (Windows: still held) is read again only after it is gone from `seen`. */
const SESSION_SOURCES = new Set<Source>(["hook", "playbook", "agent"]);
export function collectFaultDir(dir: string, keep: (rec: FaultRecord) => void, bad: () => void, seen = new Set<string>(), now = Date.now(), asked?: (a: Ask) => void): number {
  try {
    if (!lstatSync(dir).isDirectory()) return 0; // lstat: a link to a folder is not a directory here
    if (realpathSync.native(dir) !== join(realpathSync.native(dirname(dir)), basename(dir))) return 0;
  } catch { return 0; }
  let names: string[]; try { names = readdirSync(dir); } catch { return 0; }
  let n = 0;
  for (const name of names) {
    const f = join(dir, name);
    let st: ReturnType<typeof lstatSync>; try { st = lstatSync(f); } catch { continue; }
    // a writer's temporary file is a dot-file (`.<name>.tmp`, the playbook's contract and the hooks'): never read;
    // a regular one older than a minute (its writer died) is removed. Any other name than `<ms>-<pid>.json` is left alone.
    if (name.startsWith(".")) { if (name.endsWith(".tmp") && st.isFile() && now - st.mtimeMs > 60_000) try { rmSync(f, { force: true }); } catch {} continue; }
    if (!/^\d+-\d+\.json$/.test(name)) continue;
    if (seen.has(f)) { if (st.isFile()) try { rmSync(f, { force: true }); seen.delete(f); } catch {} continue; }
    if (!st.isFile()) { seen.add(f); bad(); continue; } // a link, FIFO, device or folder: left alone, counted once
    const r = readSmallFile(f, RECORD_MAX, st);
    if ("not" in r && (r.not === "gone" || r.not === "changed")) continue; // R6: swapped since the lstat: not read, looked at again next time
    try { rmSync(f, { force: true }); } catch { seen.add(f); }
    const ask = asked && "text" in r ? readAsk(r.text) : null; if (ask) { asked!(ask); continue; }
    const rec = "text" in r ? parseRecord(r.text) : null;
    if (rec && SESSION_SOURCES.has(rec.source)) { keep(rec); n++; } else bad();
  }
  return n;
}
/** S10 (G8): a portal error the page reports (`POST /api/faults`): only frames on the portal's own origin are kept,
 *  each as the APAD program file it serves (`web/…`); a stack with none of them (an extension, another page) gives no
 *  record (null). The message goes the way of every other fault (the journal keeps only its cleaned template). */
export function fromClient(b: { name?: string; message: string; stack?: string }, origin: string, apadDir = APAD_DIR, time = Date.now()): FaultRecord | null {
  const own: string[] = [];
  for (const f of framesOf(b.stack ?? "")) {
    const { file, fn } = splitFrame(f);
    if (!origin || !file.startsWith(origin + "/")) continue;
    let path = ""; try { path = decodeURIComponent(new URL(file).pathname); } catch { continue; }
    if (!/^\/[A-Za-z0-9_./-]+$/.test(path) || path.split("/").some((x) => x === "..")) continue;
    own.push(`${join(apadDir, "web", ...(path === "/" ? ["index.html"] : path.slice(1).split("/")))}:${fn}`);
  }
  if (!own.length) return null;
  const cls = typeof b.name === "string" && /^[A-Za-z]{1,60}$/.test(b.name) ? b.name : "Unknown";
  return { v: 1, source: "client", kind: "client", errorClass: cls, errno: "", message: String(b.message).split("\n")[0].slice(0, 2000), frames: own.slice(0, 32), where: "", time };
}
