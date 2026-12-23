// D101 (g) Private notes in the portal: the user's answers, the one state object the page draws, and the rounds that
// sync by themselves. The work with git and GitHub is server/notes.ts's, done in a process of its own
// (server/notes-job.ts); this file decides what may be done.
// Sending a project's notes needs two things to agree: the yes kept here (`portal.json` in the personal folder's notes/,
// by the project's id, naming the repository it was given for) and the notes folder itself, set up by that yes and not
// stopped since (its own git config, so a no given in one APAD folder also stops the others of this computer). Each
// project is asked about again right before its turn; a no ends the work on that project at once.
// A note changed on both sides waits for the user's choice, kept here with the ids of the two versions that were shown;
// it is written down before anything is done with it, so an ended round goes on with it (server/notes-choose.ts).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { hasEnded, killTree, replaceFile } from "./os";
import { NOTES_REPO } from "./github";
import type { Facts, Left, Outcome, Trouble } from "./notes";
import { lookAt } from "./notes";
import { canKeep, leaves, sameVersions, type Author, type Chosen, type Keep, type Side, type Versions } from "./notes-choose";
import type { Folder, Job, Main, Setting } from "./notes-job";
import { clashWords, deviceId, deviceOf, nameIssue, shownName, suggestName, thisSystem, type Device } from "./notes-devices";
import { plainText } from "./paths";
import { limit, testSwitch } from "./testswitch";

export const EVERY = [0, 5, 15, 60];
interface Answer { answer: "yes" | "no"; at: string; /** the repository named in the question */ repo: string; addresses: string[] }
/** The last sync of a project's folder. */
interface Last { id: string; state: Outcome["state"]; unsent: boolean; sent: string | null; received: string | null; choose: string[]; held: string[]; back: number; why: string;
  /** choices made and not yet in the notes */ choices: Chosen[]; /** the last choice, while it can be taken back */ undo: Chosen | null; /** a choice taken back; `next` = the new one, not finished */ open: (Chosen & { next?: { keep: Keep; as: string } }) | null }
export interface Store { v: 1; on: boolean; every: number; name: string; account: string | null; repo: string | null; last: string | null; projects: Record<string, Answer>; results: Record<string, Last> }
const NONE = (id: string): Last => ({ id, state: "waiting", unsent: false, sent: null, received: null, choose: [], held: [], back: 0, why: "", choices: [], undo: null, open: null });
/** The kept results with every field there: an earlier version wrote fewer. */
const results = (r: any): Record<string, Last> => Object.fromEntries(Object.entries(r && typeof r === "object" ? r : {}).flatMap(([path, l]: [string, any]) => {
  if (typeof l?.id !== "string") return [];
  const x = { ...NONE(l.id), ...l }; for (const k of ["choose", "held", "choices"] as const) if (!Array.isArray(x[k])) x[k] = [];
  return [[path, x]];
}));
const EMPTY = (): Store => ({ v: 1, on: false, every: 15, name: "", account: null, repo: null, last: null, projects: {}, results: {} });
export type ProjectState = { project: string; name: string; id: string; group: "needs" | "in" | "out"; state: "ask" | "moved" | "choose" | "synced" | "waiting" | "out" | "cannot"; text: string; notes: number; bytes: number;
  sent: string | null; received: string | null; left: { note: string; why: string }[]; choose: { note: string }[]; undo: null | { note: string; text: string }; others: string[] };
export interface NotesState { available: boolean; on: boolean; signin: "settings" | "cli" | "none"; account: string | null; repo: { name: string; url: string } | null; every: number; me: { id: string; name: string; system: string }; suggest: string;
  devices: { id: string; name: string; system: string; seen: string; me: boolean }[]; running: boolean; last: string | null; trouble: Trouble | null; projects: ProjectState[] }

const sameRepo = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** A file that is left out, in the user's words (never the secret itself). */
export function leftWords(l: Left): string {
  switch (l.kind) {
    case "secret": return `line ${l.line} looks like a password or key. Remove it and the note is sent.`;
    case "big": return "larger than 1 MB.";
    case "link": return "a link to another file.";
    case "repository": return "a folder that is a git repository of its own.";
    case "name": return "its name does not work on Windows. Rename it and it is sent.";
    case "case": return "another note's name differs only in capital letters. Rename one of them.";
    default: return "it could not be read.";
  }
}
export function troubleWords(t: Trouble, o: { repo: string; machine: string }): Trouble {
  const text = { offline: "GitHub cannot be reached.", public: `Syncing is stopped: your notes repository ${o.repo} is public now.`, right: `This GitHub sign-in may not write to ${o.repo}.`,
    signin: /^no GitHub sign-in/i.test(t.text) ? `APAD has no GitHub sign-in on ${o.machine}.` : "GitHub did not accept the sign-in.", gone: `The repository ${o.repo} was renamed or deleted.`, taken: `${o.repo} holds something else than your notes.`,
    git: t.text === "missing" ? `There is no git on ${o.machine}.` : t.text === "old" ? `The git on ${o.machine} is too old for private notes.` : `Git could not do its work on ${o.machine}: ${t.text}` }[t.kind];
  return { kind: t.kind, text };
}

export interface Listed { path: string; name: string }
/** What is known of a project, and what the user said → how it stands. null = nothing to show. `yes` = its notes may be
 *  sent (sync), `as` = the id its notes have in the repository, `address` = the address to keep with a yes. */
export function judge(p: Listed, f: Facts | undefined, s: Pick<Store, "repo" | "projects">, m: Pick<Main, "projects" | "others">): { state: ProjectState["state"]; id: string; as: string; yes: boolean; text: string } | null {
  if (!f) return null;
  // the id: the folder's own; else that of the project registered with this address (it had another one once); else the address's
  const reg = f.address && !f.attached ? Object.keys(m.projects).filter((id) => m.projects[id].includes(f.address)).sort()[0] : "", as = f.attached || (f.id && m.projects[f.id] ? f.id : reg) || f.id;
  const there = !!as && as in m.others, a = as ? s.projects[as] : undefined, out = (state: ProjectState["state"], text = "", id = as) => ({ state, id, as, yes: false, text });
  if (!f.has && !f.attached && !there) return null;
  if (f.foreign) return out("cannot", "its folder agent/private is already a git repository of something else");
  if (f.tracked) return out("cannot", "these notes are part of the project itself");
  if (!f.address) return out("cannot", "has no address on GitHub or another git site, so APAD cannot recognise it on your other devices");
  // the folder belongs to another address than the project has now: the id names both, so it changes with every further one
  const moved = !!f.attached && f.id !== f.attached && !(m.projects[f.attached] ?? []).includes(f.address) && !(a?.addresses ?? []).includes(f.address), id = moved ? `${f.attached}>${f.id}` : as;
  if (f.off || a?.answer === "no") return out("out", "", id);
  if (moved) return out("moved", `${p.name} now has the address ${f.address}. Are these still the same notes?`, id);
  if (!f.attached || !a || !sameRepo(a.repo, s.repo) || !sameRepo(f.repo, s.repo)) return out("ask", "waiting for your answer");
  return { state: "synced", id: as, as, yes: true, text: "" };
}

export interface Clock { on: boolean; every: number; running: boolean; /** ms; 0 = not since the start */ ended: number; started: number; sessionEnded: number; trouble: Trouble["kind"] | null }
/** Is it time for a round by itself? */
export function due(c: Clock, now: number): boolean {
  if (!c.on || !c.every || c.running) return false;
  if (!c.ended) return now - c.started >= 5000;
  if (c.trouble === "public" || c.trouble === "gone" || c.trouble === "taken") return false; // until the user says "Check again"
  if (c.trouble === "signin" || c.trouble === "right") return now - c.ended >= 3600_000;
  return now - c.ended >= c.every * 60_000 || (c.sessionEnded > 0 && now - c.sessionEnded >= 60_000);
}

/** The worker process: one job at a time, each answered with one line. */
class Worker {
  private p: any = null; private buf = ""; private rd: any; private dead = false;
  constructor(private setting: () => Setting) {}
  async ask(j: Job): Promise<any> {
    if (this.dead) return { ended: true };
    if (!this.p) {
      this.p = Bun.spawn([process.execPath, join(import.meta.dir, "notes-job.ts")], { stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env }, windowsHide: true } as any); this.rd = this.p.stdout.getReader();
      this.p.stdin.write(JSON.stringify(this.setting()) + "\n");
    }
    const dec = new TextDecoder("utf-8", { fatal: false });
    try {
      this.p.stdin.write(JSON.stringify(j) + "\n"); this.p.stdin.flush();
      const parts: Uint8Array[] = []; // a line may come in pieces, cut inside a character
      for (;;) { const r = await this.rd.read(); if (r.done) return { ended: true }; parts.push(r.value); if (r.value.includes(10)) return JSON.parse(dec.decode(Buffer.concat(parts))); }
    } catch { return { ended: true }; }
  }
  /** Nothing more to do: it ends by itself. */
  close() { this.dead = true; try { this.p?.stdin.end(); } catch {} }
  /** End it now, with every git it started. */
  async kill() { this.dead = true; if (!this.p) return; if (!hasEnded(this.p)) { try { killTree(this.p.pid, true); } catch {} try { this.p.kill("SIGKILL"); } catch {} } await this.p.exited; }
}

export interface PortalOpts {
  apad: string; /** the personal folder's notes/ */ store: string; token: () => string; gh?: string[] | null; git?: string[];
  projects: () => Listed[]; resolve: (p: unknown) => { path: string; name: string } | null; deviceName: () => string;
  /** the queue of everything that works in the clone of `main` (Artifacts.exclusive) */ exclusive: <T>(f: () => Promise<T>) => Promise<T>;
  push: (s: NotesState) => void; available?: boolean;
}
type Reply = { status: number; body: unknown };
const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });

export class NotesPortal {
  readonly available: boolean;
  private s: Store; private facts: Record<string, Facts> = {}; private main: Main = { devices: [], projects: {}, others: {} };
  private signin: NotesState["signin"] = "none"; private host = ""; private seenAccount: string | null = null; private seenRepo: string | null = null;
  private trouble: Trouble | null = null; private clock = { started: Date.now(), ended: 0, sessionEnded: 0 }; private tokenThen = "";
  private lookedAt = 0; private looking: Promise<void> | null = null; private round_: Promise<void> | null = null; private again = false;
  private worker: Worker | null = null; private works = new Map<Worker, string>(); private stopping = false; private over = false; /** noes per project folder */ private noes = new Map<string, number>(); private sentState = ""; private timers: any[] = [];
  constructor(private o: PortalOpts) { this.available = o.available ?? true; this.s = this.load(); this.tokenThen = o.token(); }

  // ---------------- what is kept ----------------
  private get file() { return join(this.o.store, "portal.json"); }
  private load(): Store {
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch { return EMPTY(); } // nothing kept, or not readable: off, no answer
    if (j?.v !== 1 || !j.projects || typeof j.projects !== "object") return EMPTY();
    return { ...EMPTY(), ...j, results: results(j.results), every: EVERY.includes(j.every) ? j.every : 15, on: j.on === true };
  }
  private save() { mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 }); const t = `${this.file}.${process.pid}-${randomBytes(3).toString("hex")}.tmp`; writeFileSync(t, JSON.stringify(this.s, null, 1) + "\n", { mode: 0o600 }); replaceFile(t, this.file); }

  // ---------------- the state ----------------
  private get machine() { const n = this.me()?.name || this.s.name || this.suggest(); return n ? `this machine (${n})` : "this machine"; }
  private me = (): Device | undefined => this.main.devices.find((d) => d.id === deviceId());
  private suggest() { return suggestName([this.me()?.name, this.s.name, this.o.deviceName(), ...Object.values(this.facts).map((f) => f.here), this.host]); }
  private judged(p: Listed) { return judge(p, this.facts[p.path], this.s, this.main); }
  state(): NotesState {
    const id = deviceId(), repo = this.s.repo ?? this.seenRepo, me = this.me(), list: ProjectState[] = [];
    if (this.available) for (const p of this.o.projects()) {
      const j = this.judged(p); if (!j) continue;
      const f = this.facts[p.path], r = this.s.results[p.path]?.id === j.as ? this.s.results[p.path] : undefined;
      let { state, text } = j;
      if (j.yes && r) {
        const asks = this.asks(r);
        if (asks.length) { state = "choose"; text = r.state === "choose" && asks.some((n) => r.choose.includes(n)) ? "The project's other notes wait until you choose." : "You took your choice back. The note stays as it is until you choose again."; }
        else if (r.state === "choose") { state = "waiting"; text = "your choice is kept; the next sync goes on with it"; }
        else if (r.held.length) { state = "waiting"; text = `${r.held.map((n) => `"${n}"`).join(", ")} also changed on another device. The other version waits, because the one here is not sent.`; }
        else if (r.state === "held") { state = "waiting"; text = "a note changed while it synced; the next sync goes on"; }
        else if (r.state === "busy") { state = "waiting"; text = "another APAD works in this folder right now"; }
        else if (r.why) { state = "waiting"; text = r.why; }
        else if (r.state === "stopped") { state = "waiting"; text = "the last sync did nothing in its notes folder; the next one tries again"; }
        else if (r.unsent) { state = "waiting"; text = "waiting to be sent"; }
        else if (r.back) text = `All notes were gone from the folder. ${r.back} came back from the last sync; nothing was deleted on your other devices.`;
      }
      list.push({ project: p.path, name: p.name, id: j.id, group: state === "ask" || state === "moved" || state === "choose" ? "needs" : state === "out" || state === "cannot" ? "out" : "in", state, text, notes: f.notes, bytes: f.bytes,
        sent: r?.sent ?? null, received: r?.received ?? null, left: f.left.map((l) => ({ note: l.path, why: leftWords(l) })), choose: state === "choose" ? this.asks(r!).map((note) => ({ note })) : [], undo: j.yes && r?.undo ? { note: r.undo.note, text: this.undoWords(r.undo, r.choices.some((c) => c.note === r.undo!.note)) } : null, others: (this.main.others[j.as] ?? []).filter((d) => d !== id) });
    }
    return { available: this.available, on: this.available && this.s.on, signin: this.signin, account: this.s.account ?? this.seenAccount, repo: repo ? { name: repo, url: `https://github.com/${repo}` } : null, every: this.s.every, me: { id, name: me?.name ?? (this.s.on ? this.s.name : ""), system: thisSystem() }, suggest: this.suggest(),
      devices: this.available ? this.main.devices.map((d) => ({ id: d.id, name: d.name, system: d.system, seen: d.seen, me: d.id === id })) : [], running: !!this.round_, last: this.s.last,
      trouble: this.trouble && this.s.on ? troubleWords(this.trouble, { repo: repo ?? NOTES_REPO, machine: this.machine }) : null, projects: list };
  }
  /** The notes of a project the user has to choose between: changed on both sides, or a choice taken back. */
  private asks = (r: Last) => [...new Set([...(r.open && !r.open.next ? [r.open.note] : []), ...(r.state === "choose" ? r.choose.filter((n) => !r.choices.some((c) => c.note === n)) : [])])];
  /** A version's device as shown; "" = not known. */
  private shown(a: Author): string { const d = deviceOf(this.main.devices, a); return d ? shownName(this.main.devices, d) : plainText(a.name); }
  private undoWords(c: Chosen, waits: boolean): string {
    const what = c.keep === "both" ? "Kept both, as two notes." : !(c.keep === "here" ? c.here : c.other) ? "Deleted the note." : !c.here || !c.other ? "Kept the note." : `Kept the version of ${c.keep === "here" ? this.machine : this.shown(c.from) || "the other device"}.`;
    return `${what} ${waits ? "It counts once you have chosen for the project's other notes too." : "Your other devices get this at their next sync."}`;
  }
  private changed() { if (!this.available) return; const s = this.state(), t = JSON.stringify(s); if (t !== this.sentState) { this.sentState = t; this.o.push(s); } }

  /** Is a session in this folder told where to keep notes? Only while on, and not where `agent/private` is something else:
   *  notes the project's own git keeps, or a repository of the user's. */
  told(path: string): boolean { // looked at now: the last look may be old, or none was made since the start
    if (!this.available || !this.s.on) return false;
    try { const f = lookAt({ apad: this.o.apad, store: this.o.store, project: path, git: this.o.git }, join(this.o.store, "look.git"), undefined, true); return !f.tracked && !f.foreign; } catch { return false; }
  }

  // ---------------- the work ----------------
  private setting = (): Setting => ({ apad: this.o.apad, store: this.o.store, token: this.o.token(), ...(this.o.gh !== undefined ? { gh: this.o.gh } : {}), ...(this.o.git ? { git: this.o.git } : {}) });
  /** One job in a worker of its own. */
  private async once(j: Job): Promise<any> {
    if (this.over) return { ended: true };
    const w = new Worker(this.setting); this.works.set(w, ["sync", "settle", "versions", "again", "attach"].includes(j.do) ? (j as { path: string }).path : ""); try { return await w.ask(j); } finally { w.close(); this.works.delete(w); }
  }
  /** End what is at work in a project's notes folder (`path`; none = in any), now, with its git: the round's worker or one of its own. */
  private async endWork(path?: string) { await Promise.all([...this.works].filter(([, p]) => (path === undefined ? p : p === path)).map(([w]) => w.kill())); }
  /** Asked again right before each piece of work, since a call may have waited for its turn: null = go on. */
  private refused(p: Listed, as: string): Reply | null {
    if (!this.s.on) return no(409, "Private notes are off.");
    if (this.stopping) return no(502, "APAD is stopping. Try again once it runs.");
    const j = this.judged(p); return j?.yes && j.as === as ? null : no(409, "This project does not sync now.");
  }
  private take(r: any) { if (r?.main) this.main = r.main; }
  /** Read the projects' folders again (`only`: this one). GitHub is asked only who is signed in, and only while off. */
  private look(only?: Listed): Promise<void> {
    const go = async () => {
      const list = only ? [only] : this.o.projects(), asked: Record<string, Partial<Last>> = {};
      const r = await this.once({ do: "look", projects: list.map((p) => ({ path: p.path, prev: this.facts[p.path], left: this.left(asked[p.path] = { ...this.s.results[p.path] }) })), who: !only && !this.s.on && !this.s.repo });
      if (!r.facts) return;
      this.take(r); this.signin = r.signin; this.host = r.host; if (r.account) { this.seenAccount = r.account; this.seenRepo = r.repo; }
      this.facts = only ? { ...this.facts, ...r.facts } : r.facts; if (!only) this.lookedAt = Date.now();
      let gone = false; // a note that changed since the choice: nothing to take back or to choose again
      for (const [path, which] of Object.entries((r.gone ?? {}) as Record<string, string[]>)) for (const k of which as ("undo" | "open")[]) { const l = this.s.results[path]; if (l?.[k] && l[k] === asked[path]?.[k] && !l.open?.next) { l[k] = null; gone = true; } }
      if (gone) this.save();
    };
    const j = (this.looking ?? Promise.resolve()).then(go, go).finally(() => { if (this.looking === j) this.looking = null; }); this.looking = j; return j;
  }
  /** What a project's last choices left in its folder, to see whether it is still so. */
  private left(l: Partial<Last>): Record<string, Record<string, string>> {
    const out: Record<string, Record<string, string>> = {};
    if (l.undo && !l.choices?.some((c) => c.note === l.undo!.note)) out.undo = leaves(l.undo, l.undo.keep, l.undo.as);
    if (l.open && !l.open.next) out.open = leaves(l.open, l.open.keep, l.open.as);
    return out;
  }
  private turns = new Map<string, Promise<unknown>>();
  /** One thing at a time in a project's notes folder: a round's turn, or a choice. */
  private inTurn<T>(path: string, f: () => Promise<T>): Promise<T> { const p = (this.turns.get(path) ?? Promise.resolve()).then(f); this.turns.set(path, p.catch(() => {})); return p; }
  private folder(path: string, as: string): Folder { const a = this.s.projects[as]; return { path, id: as, repo: a.repo, addresses: [...a.addresses, ...(this.main.projects[as] ?? [])] }; }
  /** One round: every project with a yes, one after the other. One at a time; asked for again meanwhile = once more after it. */
  round(): Promise<void> {
    if (!this.s.on || this.stopping) return Promise.resolve();
    if (this.round_) { this.again = true; return this.round_; }
    const go = async () => { do { this.again = false; await this.oneRound(); } while (this.again && this.s.on && !this.stopping); };
    this.clock.sessionEnded = 0; this.tokenThen = this.o.token();
    this.round_ = go().catch((e) => { console.error(`apad: private notes: ${(e as Error).message}`); }).finally(() => { this.round_ = null; this.clock.ended = Date.now(); this.changed(); });
    this.changed(); return this.round_;
  }
  private async oneRound() {
    await this.look(); if (!this.s.on || this.stopping) return;
    const fresh = () => { const n = new Worker(this.setting); this.works.set(n, ""); return (this.worker = n); };
    let w = fresh(); const live = () => this.s.on && !this.stopping;
    try {
      const yes = () => this.o.projects().flatMap((p) => { const j = this.judged(p); return j?.yes ? [{ p, as: j.as }] : []; });
      const open = await this.o.exclusive(() => w.ask({ do: "open", name: this.s.name, was: this.heres(), projects: yes().map(({ as }) => ({ id: as, addresses: this.s.projects[as].addresses })) }));
      if (!live() || open.ended || open.failed) { if (open.failed) this.trouble = { kind: "git", text: open.failed }; return; }
      this.take(open); let local = false;
      if (!open.ok) { this.trouble = open.trouble; if (open.trouble.kind !== "offline") return; local = true; } // offline: still recorded here
      else { this.trouble = null; if (!sameRepo(open.repo, this.s.repo)) { this.s.repo = open.repo; this.s.account = open.repo.split("/")[0]; this.save(); } } // another account: every yes named the other repository, so each project asks again
      for (const { p, as } of yes()) {
        if (!live()) return;
        const r = await this.inTurn(p.path, async () => {
          if (!live() || !this.judged(p)?.yes) return null; // answered since
          this.works.set(w, p.path); const l = this.last(p.path, as);
          try {
            if (l.open?.next) { const x = await w.ask({ do: "again", was: l.open, ...l.open.next, ...this.folder(p.path, as) }); if (x.ended) return x; this.again_(l, x); } // a choice that was cut off
            const x = await w.ask({ do: "sync", local, choices: l.choices, ...this.folder(p.path, as) });
            if (!x.ended && !x.failed && !x.moved && !x.stopped) this.took(p.path, as, x);
            return x;
          } finally { this.works.set(w, ""); }
        });
        if (!r) continue;
        if (r.ended) { if (!live()) return; this.works.delete(w); w = fresh(); continue; } // a no ended it: on with the others
        if (r.failed || r.moved || r.stopped) { if (r.failed) this.result(p.path, as, { why: `Git could not do its work: ${r.failed}` }); continue; } // moved, stopped by another APAD: the look below says so
        const t = (r as Outcome).trouble;
        this.changed();
        if (t && t.kind !== "git") { this.trouble = t; if (t.kind !== "offline") return; local = true; }
      }
      if (!local) { this.s.last = new Date().toISOString(); this.save(); }
    } finally { w.close(); this.works.delete(w); if (this.worker === w) this.worker = null; if (!this.stopping) await this.look(); }
  }
  private heres = () => [...new Set(Object.values(this.facts).filter((f) => f.attached).map((f) => f.here).filter(Boolean))];
  private last(path: string, id: string): Last {
    const was = this.s.results[path]; return was?.id === id ? was : (this.s.results[path] = NONE(id));
  }
  private result(path: string, id: string, r: Partial<Last>) { Object.assign(this.last(path, id), { state: "waiting", unsent: false, choose: [], held: [], back: 0, why: "", ...r }); this.save(); }
  /** What the engine did in a project's folder. */
  private took(path: string, id: string, o: Outcome) {
    const l = this.last(path, id), now = new Date().toISOString(), t = o.trouble, other = (c: Chosen) => o.choose.some((x) => x.note === c.note && !sameVersions(x, c));
    const still = !o.compared && l.state === "choose" && o.state !== "held"; // not looked at this time (GitHub not reached, busy): the notes to choose between stay
    const more: Partial<Last> = o.compared ? { choices: l.choices.filter((c) => o.choose.some((x) => sameVersions(x, c))), ...(l.undo && other(l.undo) ? { undo: null } : {}), ...(l.open && o.choose.some((x) => x.note === l.open!.note) ? { open: null } : {}) } : {};
    this.result(path, id, { state: still ? "choose" : o.state, unsent: o.unsent, choose: still ? l.choose : o.choose.map((c) => c.note), held: o.held, back: o.back, why: t?.kind === "git" ? `Git could not do its work: ${t.text}` : "", ...(o.sent ? { sent: now } : {}), ...(o.received ? { received: now } : {}), ...more });
  }
  /** A new choice after an undo was written, or not: true = it stands. */
  private again_(l: Last, x: any): boolean {
    const { next, ...was } = l.open!; if (!next || (!x.ok && !x.changed)) return false;
    l.undo = x.ok ? { ...was, ...next } : null; l.open = null; this.save(); return !!x.ok;
  }

  // ---------------- the page's calls ----------------
  /** The state for the page: read anew when it is older than 10 s, then sent to every open page. `nav`: only for the
   *  menu's line, so that opening the menu asks GitHub nothing and reads no project while private notes are off. */
  async get(nav = false): Promise<NotesState> {
    if (!this.available || (nav && !this.s.on)) return this.state();
    if (!this.lookedAt) await this.look(); else if (Date.now() - this.lookedAt > 10_000 && !this.looking) void this.look().then(() => this.changed());
    return this.state();
  }
  private ok(): Reply { this.changed(); return { status: 200, body: this.state() }; }
  private failed(r: any): Reply {
    if (r.clash) return no(409, clashWords(r.clash), { sameAs: r.clash.id });
    return no(502, r.trouble ? troubleWords(r.trouble, { repo: this.s.repo ?? this.seenRepo ?? `your ${NOTES_REPO}`, machine: this.machine }).text : r.why ?? "APAD could not finish this. Try again in a moment.");
  }
  async call(route: string, b: any): Promise<Reply> {
    if (!this.available) return no(404, "not found");
    if (!b || typeof b !== "object") return no(400, "APAD could not read this request.");
    if (!this.lookedAt) await this.look();
    if (route === "on") return typeof b.on !== "boolean" ? no(400, "Say whether private notes are on or off.") : b.on ? this.turnOn(b) : this.turnOff();
    if (!["device", "every", "project", "sync", "choose", "undo"].includes(route)) return no(404, "not found");
    if (!this.s.on) return no(409, "Private notes are off.");
    if (route === "device") return this.device(b);
    if (route === "every") { if (!EVERY.includes(b.minutes)) return no(400, "Choose never, 5 minutes, 15 minutes or 1 hour."); this.s.every = b.minutes; this.save(); return this.ok(); }
    if (route === "project") return this.answer(b);
    if (route === "choose") return this.choose(b);
    if (route === "undo") return this.undo(b);
    await Promise.race([this.round(), Bun.sleep(limit(20_000))]); return this.ok(); // a longer one goes on; its end is sent to the page
  }
  private named(b: any): string | Reply { return typeof b.name !== "string" ? no(400, "Give this machine a name.") : nameIssue(b.name) ? no(400, nameIssue(b.name)!) : b.name.trim(); }
  private async turnOn(b: any): Promise<Reply> {
    const name = this.named(b); if (typeof name !== "string") return name;
    const r = await this.o.exclusive(() => this.once({ do: "name", name, sameAs: typeof b.sameAs === "string" ? b.sameAs : undefined, was: this.heres(), create: true })); this.take(r);
    if (!r.ok) return this.failed(r);
    Object.assign(this.s, { on: true, name, repo: r.repo, account: r.repo.split("/")[0] }); this.trouble = null; this.save();
    void this.round(); return this.ok();
  }
  private async turnOff(): Promise<Reply> { this.s.on = false; this.save(); await this.endRound(); return this.ok(); }
  /** End the round at work and every choice, now. Every step of the engine leaves files or commits, so the next one goes on from there. */
  private async endRound() { const r = this.round_, w = this.worker; await Promise.all([w?.kill(), this.endWork()]); await r; }
  private async device(b: any): Promise<Reply> {
    if (typeof b.remove === "string") {
      if (!this.main.devices.some((d) => d.id === b.remove && d.id !== deviceId())) return no(400, "This device is not in the list any more.");
      const r = await this.o.exclusive(() => this.once({ do: "remove", id: b.remove })); this.take(r); return r.ok ? this.ok() : this.failed(r);
    }
    const name = this.named(b); if (typeof name !== "string") return name;
    const r = await this.o.exclusive(() => this.once({ do: "name", name, was: this.heres(), create: false })); this.take(r);
    if (!r.ok) return this.failed(r);
    this.s.name = name; this.save(); return this.ok();
  }
  /** Yes or no to one project. What was shown (its id, the repository) must still be so: else 409, and it is shown again. */
  private async answer(b: any): Promise<Reply> {
    const p = this.o.resolve(b.project); if (!p) return no(403, "This folder is not one of the projects in your projects folders (APAD menu → Settings).");
    if (typeof b.sync !== "boolean") return no(400, "Say whether this project syncs.");
    const before = this.judged(p);
    if (!b.sync && before && b.id === before.id) { this.noes.set(p.path, (this.noes.get(p.path) ?? 0) + 1); if (before.yes) this.keep(before.as, "no"); await this.endWork(p.path); } // first of all nothing more is sent, and nothing works in its folder
    const noes = this.noes.get(p.path), since = () => (!this.s.on ? no(409, "Private notes are off.") : this.noes.get(p.path) !== noes ? no(409, "This project was left out meanwhile.") : null);
    await this.look(p); const j = this.judged(p), f = this.facts[p.path];
    if (!j) return no(409, "This project has no private notes any more.");
    if (j.state === "cannot") return no(409, `${p.name} cannot sync: ${j.text}.`);
    if (b.id !== j.id || !sameRepo(b.repo, this.s.repo)) { this.changed(); return no(409, "This project changed since the page showed it. Read it once more."); }
    if (!b.sync) {
      this.keep(j.as, "no"); const r = f.attached ? await this.once({ do: "stop", path: p.path }) : { ok: true }; await this.look(p);
      return r.ok ? this.ok() : no(502, `${p.name} is left out here, but its folder could not be marked, so another APAD on ${this.machine} may still sync it. Try again.`);
    }
    { const x = since(); if (x) return x; }
    if (!j.yes) {
      const r = await this.once({ do: "attach", path: p.path, id: j.as, repo: this.s.repo! });
      const x = since(); if (x) { await this.look(p); this.changed(); return x; } // a no meanwhile stands
      if (!r.ok) { await this.look(p); this.changed(); return no(r.why ? 409 : 502, r.why ?? "APAD could not finish this. Try again in a moment."); }
      this.keep(j.as, "yes", f.address); await this.look(p);
    }
    void this.round(); return this.ok();
  }
  // ---------------- choosing between two versions ----------------
  /** A project that syncs, by its folder; else the refusal. */
  private syncing(project: unknown): { p: Listed; as: string } | Reply {
    const p = this.o.resolve(project); if (!p) return no(403, "This folder is not one of the projects in your projects folders (APAD menu → Settings).");
    const j = this.judged(p); return j?.yes ? { p, as: j.as } : no(409, "This project does not sync now.");
  }
  /** Both versions of a note as they are now (in the project's turn); a note that is not to be chosen is refused. */
  private async both(p: Listed, as: string, note: unknown): Promise<{ v: Versions; l: Last } | Reply> {
    const x = this.refused(p, as); if (x) return x;
    const l = this.last(p.path, as), over = no(409, "This note does not need a choice any more."); if (typeof note !== "string" || !this.asks(l).includes(note)) return over;
    const { next: _, ...again } = l.open?.note === note ? l.open : ({} as any), r = await this.once({ do: "versions", note, ...(again.note ? { again } : {}), ...this.folder(p.path, as) });
    if (r.ended || r.failed) return this.refused(p, as) ?? no(502, "APAD could not read the two versions. Try again in a moment.");
    if (r.moved || r.stopped) { await this.look(p); this.changed(); return no(409, "This project changed since the page showed it. Read it once more."); }
    if (r.state === "busy") return no(409, "Another APAD works in this project's notes folder right now. Try again in a moment.");
    if (!again.note && r.compared) { this.took(p.path, as, r); this.changed(); }
    if (r.versions) return { v: r.versions, l };
    if (r.compared) { void this.round(); return over; }
    return no(502, r.trouble ? troubleWords(r.trouble, { repo: this.s.repo ?? NOTES_REPO, machine: this.machine }).text : "APAD could not read the two versions. Try again in a moment.");
  }
  /** GET versions: `only` = both must be kept (a file against a folder); `again` = a choice taken back. */
  async versions(project: unknown, note: unknown): Promise<Reply> {
    if (!this.available) return no(404, "not found");
    if (!this.lookedAt) await this.look();
    if (!this.s.on) return no(409, "Private notes are off.");
    const at = this.syncing(project); if ("status" in at) return at;
    return this.inTurn(at.p.path, async () => {
      const r = await this.both(at.p, at.as, note); if ("status" in r) return r;
      const { v, l } = r, side = (s: Side, device: string) => ({ version: s.version, device, time: s.time, text: s.text, deleted: s.deleted, bytes: s.bytes });
      return { status: 200, body: { here: side(v.here, this.me()?.name || this.s.name), other: side(v.other, this.shown(v.from) || "another device"), ...(v.as ? { bothAs: v.as } : {}), ...(v.choice.folder ? { only: "both" } : {}), ...(l.open?.note === v.choice.note ? { again: true } : {}) } };
    });
  }
  /** Keep one version, the other or both. The ids are those the page showed: a note that changed since is shown again. */
  private async choose(b: any): Promise<Reply> {
    const id = (x: unknown): x is string => typeof x === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})?$/.test(x);
    if (!["here", "other", "both"].includes(b.keep) || !id(b.here) || !id(b.other)) return no(400, "APAD could not read this choice.");
    const at = this.syncing(b.project); if ("status" in at) return at; const { p, as } = at, keep = b.keep as Keep;
    return this.inTurn(p.path, async () => {
      const r = await this.both(p, as, b.note); if ("status" in r) return r;
      const { v, l } = r, x = v.choice; if (!sameVersions(x, { note: x.note, here: b.here, other: b.other })) return no(409, "This note changed again. Look at both versions once more.");
      if (!canKeep(x, keep)) return no(400, x.folder ? "Here only both can be kept." : "One of the versions is a deletion, so there are not two notes to keep.");
      const off = this.refused(p, as); if (off) return off;
      const ended = no(502, "Your choice is kept, but APAD could not finish it now. The next sync goes on with it.");
      if (l.open?.note === x.note) {
        l.open.next = { keep, as: v.as }; this.save();
        const d = await this.once({ do: "again", was: l.open, keep, as: v.as, ...this.folder(p.path, as) });
        if (!this.again_(l, d)) { this.changed(); return d.changed ? no(409, "This note changed again. Look at both versions once more.") : ended; }
      } else {
        const c: Chosen = { ...x, keep, as: v.as, time: v.here.time, from: v.from };
        l.choices = [...l.choices.filter((k) => k.note !== x.note), c]; l.undo = x.folder ? null : c; this.save(); // first of all it is written down
        if (!l.choose.some((n) => !l.choices.some((k) => k.note === n))) { const d = await this.once({ do: "settle", choices: l.choices, ...this.folder(p.path, as) }); if (d.ended || d.failed) { this.changed(); return ended; } if (!d.moved && !d.stopped) this.took(p.path, as, d); }
      }
      await this.look(p); void this.round(); return this.ok();
    });
  }
  /** Take the last choice back: the note stays as it is until a new choice. */
  private async undo(b: any): Promise<Reply> {
    const at = this.syncing(b.project); if ("status" in at) return at; const { p, as } = at;
    return this.inTurn(p.path, async () => {
      const off = this.refused(p, as); if (off) return off;
      const l = this.last(p.path, as), c = l.undo; if (!c) return no(409, "There is no choice to take back any more.");
      if (l.choices.some((k) => k.note === c.note)) { l.choices = l.choices.filter((k) => k.note !== c.note); l.undo = null; this.save(); return this.ok(); } // not in the notes yet
      await this.look(p); if (!l.undo) { this.changed(); return no(409, "The note changed since, so this choice cannot be taken back. Both versions stay in the history."); }
      l.open = c; l.undo = null; this.save(); return this.ok();
    });
  }
  private keep(id: string, answer: Answer["answer"], address = "") {
    const was = this.s.projects[id]; this.s.projects[id] = { answer, at: new Date().toISOString(), repo: this.s.repo!, addresses: [...new Set([...(was?.addresses ?? []), address].filter(Boolean))] }; this.save();
  }

  // ---------------- by itself ----------------
  start() {
    if (!this.available) return;
    const every = Number(testSwitch("APAD_TEST_NOTES_TICK_MS")) || 30_000, first = setTimeout(() => this.tick(), 5100), t = setInterval(() => this.tick(), every); first.unref?.(); t.unref?.(); this.timers = [first, t];
  }
  sessionEnded() { this.clock.sessionEnded ||= Date.now(); }
  private tick() {
    if (this.o.token() !== this.tokenThen && this.trouble) { this.tokenThen = this.o.token(); if (this.trouble.kind === "signin" || this.trouble.kind === "right") { if (this.s.every) void this.round(); return; } } // another sign-in: no waiting
    if (due({ on: this.s.on, every: this.s.every, running: !!this.round_, trouble: this.trouble?.kind ?? null, ...this.clock }, Date.now())) void this.round();
  }
  /** The server stops: no further project is begun; the one at work may finish, `end()` ends it. */
  async stop() { this.stopping = true; for (const t of this.timers) clearTimeout(t); await Promise.all([this.round_, ...this.turns.values()]); }
  async end() { this.over = true; await Promise.all([...this.works.keys()].map((w) => w.kill())); }
  resume() { this.stopping = this.over = false; this.start(); }
}
