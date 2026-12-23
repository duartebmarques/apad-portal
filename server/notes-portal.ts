// D101 (g) Private notes in the portal: on or off, the projects the user stopped, the one state object the page draws, and
// the rounds that sync by themselves. The work with git and GitHub is server/notes.ts's, done in a process of its own
// (server/notes-job.ts); this file decides what may be done.
// Turning private notes on is the yes for every project, now and later, and for the one repository kept with it (`repo` in
// `portal.json`, in the personal folder's notes/): signed in to another GitHub account, nothing is sent. The round sets
// each project's notes folder up. A project the user stopped is kept here (a "no", by the project's id) and in its notes
// folder (its own git config, so a stop in one APAD folder also stops the others of this computer); only the user's "Sync
// again" takes that mark away. Each project is looked at again right before its turn; a stop ends the work on it at once.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { hasEnded, killTree, replaceFile } from "./os";
import { NOTES_REPO } from "./github";
import type { Facts, Left, LeftKind, Outcome, Trouble } from "./notes";
import { lookAt } from "./notes";
import type { Folder, Job, Main, Setting } from "./notes-job";
import { clashWords, deviceId, freeName, nameIssue, suggestName, thisSystem, type Device } from "./notes-devices";
import { limit, testSwitch } from "./testswitch";

export const EVERY = [0, 5, 15, 60];
/** "no" = stopped. A "yes" (given per project by earlier versions, or by "Sync again") is needed for nothing here; an
 *  earlier version asks where it is missing. */
interface Answer { answer: "yes" | "no"; at: string; repo: string; addresses: string[] }
/** The last sync of a project's folder. */
interface Last { id: string; state: Outcome["state"]; unsent: boolean; sent: string | null; received: string | null; held: string[]; back: number; why: string }
export interface Store { v: 1; on: boolean; every: number; name: string; account: string | null; repo: string | null; last: string | null; projects: Record<string, Answer>; results: Record<string, Last> }
const NONE = (id: string): Last => ({ id, state: "waiting", unsent: false, sent: null, received: null, held: [], back: 0, why: "" });
/** The kept results with every field there: an earlier version wrote fewer, or others: a choice between two versions
 *  that was still open is dropped, and the next round keeps both. */
const results = (r: any): Record<string, Last> => Object.fromEntries(Object.entries(r && typeof r === "object" ? r : {}).flatMap(([path, l]: [string, any]) => {
  if (typeof l?.id !== "string") return [];
  const { choose, choices, undo, open, ...kept } = l, x: Last = { ...NONE(l.id), ...kept, ...(l.state === "choose" ? { state: "waiting", unsent: true } : {}) }; if (!Array.isArray(x.held)) x.held = [];
  return [[path, x]];
}));
const EMPTY = (): Store => ({ v: 1, on: false, every: 15, name: "", account: null, repo: null, last: null, projects: {}, results: {} });
export type ProjectState = { project: string; name: string; id: string; group: "in" | "out"; state: "synced" | "waiting" | "out" | "cannot"; text: string; notes: number; bytes: number;
  sent: string | null; received: string | null; left: LeftGroup[]; others: string[] };
export interface NotesState { available: boolean; on: boolean; signin: "settings" | "cli" | "none"; account: string | null; repo: { name: string; url: string } | null; every: number; me: { id: string; name: string; system: string }; suggest: string;
  devices: { id: string; name: string; system: string; seen: string; me: boolean }[]; running: boolean; last: string | null; trouble: Trouble | null; projects: ProjectState[] }

const ownerOf = (repo: string) => repo.split("/")[0];
const sameRepo = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** The files of a project that are not sent, one entry per reason: a project can have hundreds. `fix` = notes the user can
 *  put right; a repository or a link is no note, and what the notes' own list leaves out is the user's choice. `names` = the first three (of a secret with its line, never the value). */
export interface LeftGroup { kind: LeftKind; count: number; fix: boolean; text: string; names: string[] }
const LEFT: [LeftKind, one: string, several: string][] = [ // in the order shown
  ["secret", "1 file looks like it holds a password or key. Take the password or key out of the note and it is sent.", "# files look like they hold a password or key. Take the password or key out of the note and it is sent."],
  ["name", "1 file has a name that does not work on Windows. Rename it and it is sent.", "# files have names that do not work on Windows. Rename them and they are sent."],
  ["case", "1 file's name differs from another's only in capital letters. Rename one of them.", "# files have names that differ from others only in capital letters. Rename them."],
  ["big", "1 file is larger than 1 MB.", "# files are larger than 1 MB."],
  ["unreadable", "1 file could not be read.", "# files could not be read."],
  ["listed", "1 file is in a folder that this project's notes leave out (.gitignore), so changes to it are not sent. The version sent before stays on GitHub.", "# files are in folders that this project's notes leave out (.gitignore), so changes to them are not sent. The versions sent before stay on GitHub."],
  ["repository", "1 folder is a project of its own and is not part of the notes.", "# folders are projects of their own and are not part of the notes."],
  ["link", "1 link to another place is not part of the notes. Notes sent before under its name stay on GitHub.", "# links to other places are not part of the notes. Notes sent before under their names stay on GitHub."],
];
/** Said once per reason: names this machine leaves out that another device changed. */
const elsewhere = (of: Left[]) => (!of.length ? "" : of.length === 1 ? ` Another device changed "${of[0].path}". That change is on GitHub and is not taken over here.` : ` Another device changed "${of[0].path}" and ${of.length - 1} more. Those changes are on GitHub and are not taken over here.`);
export const leftGroups = (left: Left[]): LeftGroup[] => LEFT.flatMap(([kind, one, several]) => {
  const of = left.filter((l) => l.kind === kind); if (!of.length) return [];
  return [{ kind, count: of.length, fix: !["listed", "repository", "link"].includes(kind), text: (of.length === 1 ? one : several.replace("#", String(of.length))) + elsewhere(of.filter((l) => l.elsewhere)), names: of.slice(0, 3).map((l) => l.path.replace(/\/$/, "") + (kind === "secret" && l.line ? `, line ${l.line}` : "")) }];
});
export function troubleWords(t: Trouble, o: { repo: string; machine: string }): Trouble {
  const text = { account: `APAD is signed in to GitHub as ${t.text}, but private notes are on for ${ownerOf(o.repo)}, so nothing is sent or received.`,
    offline: "GitHub cannot be reached.", public: `Syncing is stopped for now: your notes repository ${o.repo} is public now.`, right: `This GitHub sign-in is not allowed to save to ${o.repo}.`,
    signin: /^no GitHub sign-in/i.test(t.text) ? `APAD has no GitHub sign-in on ${o.machine}.` : "GitHub did not accept the sign-in.", gone: `The repository ${o.repo} was renamed or deleted.`, taken: `${o.repo} holds something else than your notes.`,
    git: t.text === "missing" ? `A program that private notes need is missing on ${o.machine}.` : t.text === "old" ? `A program that private notes need is too old on ${o.machine}.` : `Syncing did not work on ${o.machine} (${t.text}).` }[t.kind];
  return { kind: t.kind, text, ...(t.kind === "account" ? { account: t.text } : {}) };
}

export interface Listed { path: string; name: string }
/** What is known of a project, and whether the user stopped it → how it stands. null = nothing to show. `yes` = its notes
 *  sync, `id` = the id they have in the repository. */
export function judge(p: Listed, f: Facts | undefined, s: Pick<Store, "projects">, m: Pick<Main, "projects" | "others">): { state: "synced" | "out" | "cannot"; id: string; yes: boolean; text: string } | null {
  if (!f) return null;
  // the id: the folder's own, also after its address changed; else that of the project registered with this address (it had another one once); else the address's
  const reg = f.address && !f.attached ? Object.keys(m.projects).filter((x) => m.projects[x].includes(f.address)).sort()[0] : "", id = f.attached || (f.id && m.projects[f.id] ? f.id : reg) || f.id;
  if (!f.has && !f.attached && !(id && id in m.others)) return null;
  const out = (state: "out" | "cannot", text = "") => ({ state, id, yes: false, text });
  if (f.link) return out("cannot", "only on this machine: its notes folder is not an ordinary folder");
  if (f.foreign) return out("cannot", "not sent: its notes folder already belongs to something else, which APAD leaves alone");
  if (f.tracked) return out("cannot", "not sent: these notes are part of the project itself and go where it goes");
  if (f.taken) return out("cannot", "not sent: these notes would become part of the project itself");
  if (!f.address) return out("cannot", "only on this machine: the project has no online repository");
  if (f.off || s.projects[id]?.answer === "no") return out("out");
  return { state: "synced", id, yes: true, text: "" };
}

export interface Clock { on: boolean; every: number; running: boolean; /** ms; 0 = not since the start */ ended: number; started: number; sessionEnded: number; trouble: Trouble["kind"] | null }
/** Is it time for a round by itself? */
export function due(c: Clock, now: number): boolean {
  if (!c.on || !c.every || c.running) return false;
  if (!c.ended) return now - c.started >= 5000;
  if (c.trouble === "public" || c.trouble === "gone" || c.trouble === "taken") return false; // until the user says "Check again"
  if (c.trouble === "signin" || c.trouble === "right" || c.trouble === "account") return now - c.ended >= 3600_000;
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
      for (;;) { const r = await this.rd.read(); if (r.done) { this.dead = true; return { ended: true }; } parts.push(r.value); if (r.value.includes(10)) return JSON.parse(dec.decode(Buffer.concat(parts))); }
    } catch { this.dead = true; return { ended: true }; }
  }
  /** It ended, or was told to. */
  get gone() { return this.dead; }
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
  private worker: Worker | null = null; private works = new Map<Worker, string>(); private stopping = false; private over = false; /** stops per project folder */ private stops = new Map<string, number>(); /** the folders the page's stop or start is at work in */ private answering = new Set<string>(); private sentState = ""; private timers: any[] = [];
  constructor(private o: PortalOpts) { this.available = o.available ?? true; this.s = this.load(); this.tokenThen = o.token(); }

  // ---------------- what is kept ----------------
  private get file() { return join(this.o.store, "portal.json"); }
  private load(): Store {
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch { return EMPTY(); } // nothing kept, or not readable: off, no answer
    if (j?.v !== 1 || !j.projects || typeof j.projects !== "object") return EMPTY();
    const s: Store = { ...EMPTY(), ...j, results: results(j.results), every: EVERY.includes(j.every) ? j.every : 15 };
    // on is for one repository, the one kept. An earlier version moved `repo` along with the GitHub sign-in: when it kept
    // yeses and none names `repo`, nobody turned private notes on for that account, so they are off until the user does
    const yes = Object.values(s.projects).filter((a) => a?.answer === "yes");
    return { ...s, on: j.on === true && !!s.repo && (!yes.length || yes.some((a) => sameRepo(a.repo, s.repo))) };
  }
  private save() { mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 }); const t = `${this.file}.${process.pid}-${randomBytes(3).toString("hex")}.tmp`; writeFileSync(t, JSON.stringify(this.s, null, 1) + "\n", { mode: 0o600 }); replaceFile(t, this.file); }

  // ---------------- the state ----------------
  private get machine() { const n = this.me()?.name || this.s.name || this.suggest(); return n ? `this machine (${n})` : "this machine"; }
  private me = (): Device | undefined => this.main.devices.find((d) => d.id === deviceId());
  /** A name for this machine that no other device has. */
  private suggest() { return freeName(this.main.devices, deviceId(), suggestName([this.me()?.name, this.s.name, this.o.deviceName(), ...Object.values(this.facts).map((f) => f.here), this.host])); }
  private judged(p: Listed) { return judge(p, this.facts[p.path], this.s, this.main); }
  state(): NotesState {
    const id = deviceId(), { account, repo } = this.shown(), me = this.me(), list: ProjectState[] = [];
    if (this.available) for (const p of this.o.projects()) {
      const j = this.judged(p); if (!j) continue;
      const f = this.facts[p.path], r = this.s.results[p.path]?.id === j.id ? this.s.results[p.path] : undefined;
      let text = j.text, state: ProjectState["state"] = j.state;
      if (j.yes) {
        if (!r) { state = "waiting"; text = "waiting to be sent"; }
        else if (r.held.length) { state = "waiting"; text = `${r.held.map((n) => `"${n}"`).join(", ")} also changed on another device. The other version waits, because the one here is not sent.`; }
        else if (r.state === "held") { state = "waiting"; text = "a note changed while it synced; the next sync goes on"; }
        else if (r.state === "busy") { state = "waiting"; text = "another APAD works in this folder right now"; }
        else if (r.why) { state = "waiting"; text = r.why; }
        else if (r.state === "stopped") { state = "waiting"; text = "the last sync did nothing in its notes folder; the next one tries again"; }
        else if (r.unsent || !sameRepo(f.repo, this.s.repo)) { state = "waiting"; text = "waiting to be sent"; }
        else if (r.back) text = `All notes were gone from the folder. ${r.back} came back from the last sync; nothing was deleted on your other devices.`;
      }
      list.push({ project: p.path, name: p.name, id: j.id, group: j.yes ? "in" : "out", state, text, notes: f.notes, bytes: f.bytes,
        sent: r?.sent ?? null, received: r?.received ?? null, left: leftGroups(f.left), others: (this.main.others[j.id] ?? []).filter((d) => d !== id) });
    }
    return { available: this.available, on: this.available && this.s.on, signin: this.signin, account, repo: repo ? { name: repo, url: `https://github.com/${repo}` } : null, every: this.s.every, me: { id, name: me?.name ?? (this.s.on ? this.s.name : ""), system: thisSystem() }, suggest: this.suggest(),
      devices: this.available ? this.main.devices.map((d) => ({ id: d.id, name: d.name, system: d.system, seen: d.seen, me: d.id === id })) : [], running: !!this.round_, last: this.s.last,
      trouble: this.trouble && this.s.on ? troubleWords(this.trouble, { repo: repo ?? NOTES_REPO, machine: this.machine }) : null, projects: list };
  }
  /** The account and repository to show: while on, those private notes were turned on for; while off, those turning on
   *  would use, so the ones of the sign-in as it is now. */
  private shown(): { account: string | null; repo: string | null } {
    if (this.s.on || !this.seenAccount) return { account: this.s.account ?? this.seenAccount, repo: this.s.repo ?? this.seenRepo };
    return { account: this.seenAccount, repo: this.seenRepo ?? (this.s.repo && ownerOf(this.s.repo).toLowerCase() === this.seenAccount.toLowerCase() ? this.s.repo : null) };
  }
  private changed() { if (!this.available) return; const s = this.state(), t = JSON.stringify(s); if (t !== this.sentState) { this.sentState = t; this.o.push(s); } }

  /** Is a session in this folder told where to keep notes? Only while on, and not where `agent/private` is something else
   *  (notes the project's own git keeps, a repository of the user's) or the project's own rules would take it in. */
  told(path: string): boolean { // looked at now: the last look may be old, or none was made since the start
    if (!this.available || !this.s.on) return false;
    try { const f = lookAt({ apad: this.o.apad, store: this.o.store, project: path, git: this.o.git }, join(this.o.store, "look.git"), undefined, true); return !f.tracked && !f.foreign && !f.taken; } catch { return false; }
  }

  // ---------------- the work ----------------
  private setting = (): Setting => ({ apad: this.o.apad, store: this.o.store, token: this.o.token(), ...(this.o.gh !== undefined ? { gh: this.o.gh } : {}), ...(this.o.git ? { git: this.o.git } : {}) });
  /** One job in a worker of its own. */
  private async once(j: Job): Promise<any> {
    if (this.over) return { ended: true };
    const w = new Worker(this.setting); this.works.set(w, j.do === "sync" || j.do === "attach" ? j.path : ""); try { return await w.ask(j); } finally { w.close(); this.works.delete(w); }
  }
  /** End what is at work in a project's notes folder (`path`; none = in any), now, with its git: the round's worker or one of its own. */
  private async endWork(path?: string) { await Promise.all([...this.works].filter(([, p]) => (path === undefined ? p : p === path)).map(([w]) => w.kill())); }
  private take(r: any) { if (r?.main) this.main = r.main; }
  /** Read the projects' folders again (`only`: this one). GitHub is asked only who is signed in, and only while off.
   *  `round`: in the round's worker; with `done`, at its end: only the projects it has no newer answer of. */
  private look(only?: Listed, round?: { w: Worker; done?: Set<string>; main?: boolean }): Promise<void> {
    const go = async () => {
      const done = round?.done, main = !done || !!round?.main, list = only ? [only] : this.o.projects().filter((p) => !done?.has(p.path)); if (done && !main && !list.length) return;
      const j: Job = { do: "look", projects: list.map((p) => ({ path: p.path, prev: this.facts[p.path] })), who: !only && !this.s.on, main, authors: this.main.authors };
      let r = round ? await round.w.ask(j) : await this.once(j); if (r.ended && round && this.s.on) r = await this.once(j); // the round's worker is gone, and no turning off ended it
      if (!r.facts) return;
      this.take(r); this.signin = r.signin; this.host = r.host; if (r.account) { this.seenAccount = r.account; this.seenRepo = r.repo; }
      this.facts = only || done ? { ...this.facts, ...r.facts } : r.facts; if (!only && !done) this.lookedAt = Date.now(); // after a round the page reads anew as long after its start's look
    };
    const j = (this.looking ?? Promise.resolve()).then(go, go).finally(() => { if (this.looking === j) this.looking = null; }); this.looking = j; return j;
  }
  /** One round: every project that is not stopped, one after the other. One at a time; asked for again meanwhile = once more after it. */
  round(): Promise<void> {
    if (!this.s.on || this.stopping) return Promise.resolve();
    if (this.round_) { this.again = true; return this.round_; }
    const go = async () => { do { this.again = false; await this.oneRound(); } while (this.again && this.s.on && !this.stopping); };
    this.clock.sessionEnded = 0; this.tokenThen = this.o.token();
    this.round_ = go().catch((e) => { console.error(`apad: private notes: ${(e as Error).message}`); }).finally(() => { this.round_ = null; this.clock.ended = Date.now(); this.changed(); });
    this.changed(); return this.round_;
  }
  /** All in one worker: its start's look, the turns, and at the end a look at the projects whose turn did not already say how they stand. */
  private async oneRound() {
    const fresh = () => { const n = new Worker(this.setting); this.works.set(n, ""); return (this.worker = n); };
    let w = fresh(), begun = false, main = true; const live = () => this.s.on && !this.stopping, done = new Set<string>();
    /** a job in a project's folder; ended by a stop: a new worker goes on with the others */
    const inFolder = async (path: string, j: Job): Promise<any> => { this.works.set(w, path); let r: any; try { r = await w.ask(j); } finally { this.works.set(w, ""); } if (r.ended && live()) { this.works.delete(w); w = fresh(); } return r; };
    try {
      await this.look(undefined, { w }); if (!live()) return; begun = true;
      if (w.gone) { this.works.delete(w); w = fresh(); }
      // a stop that is kept here only (given before its folder was set up, by an earlier version): marked in the folder
      // too, so that another APAD folder of this computer, or a changed address, does not undo it
      for (const p of this.o.projects()) { const f = this.facts[p.path]; if (this.judged(p)?.state !== "out" || f.off || f.attached || !f.has || this.answering.has(p.path)) continue; await inFolder(p.path, { do: "stop", path: p.path }); if (!live()) return; }
      const yes = () => this.o.projects().flatMap((p) => { const j = this.judged(p); return j?.yes ? [{ p, id: j.id }] : []; });
      const open = await this.o.exclusive(() => w.ask({ do: "open", authors: this.main.authors, name: this.s.name, was: this.heres(), owner: ownerOf(this.s.repo!), projects: yes().map(({ p, id }) => { const f = this.facts[p.path]; return { id, address: f.address, fixed: !!f.attached || id !== f.id }; }) }));
      if (!live() || open.ended || open.failed) { if (open.failed) this.trouble = { kind: "git", text: open.failed }; return; }
      this.take(open); main = !open.main; let local = false;
      if (!open.ok) { this.trouble = open.trouble; if (open.trouble.kind !== "offline") return; local = true; } // offline: still recorded here
      else this.trouble = null;
      for (const { p, id } of yes()) {
        if (!live()) return;
        if (!this.judged(p)?.yes) continue; // stopped since
        const r = await inFolder(p.path, { do: "sync", local, tip: sameRepo(open.repo, this.s.repo) ? open.tips?.[id] : undefined, path: p.path, id, repo: this.s.repo!, address: this.facts[p.path].address });
        if (r.ended) { if (!live()) return; continue; } // a stop ended it: on with the others
        if (r.failed || r.why) { this.result(p.path, id, { why: r.why ?? `the last sync did not work (${r.failed})` }); continue; }
        if (r.moved || r.stopped || r.later) continue; // changed, stopped by another APAD: the look below says so; later = not set up without GitHub
        if (r.facts) { this.facts = { ...this.facts, [p.path]: r.facts }; done.add(p.path); }
        this.took(p.path, id, r); const t = (r as Outcome).trouble;
        this.changed();
        if (t && t.kind !== "git") { this.trouble = t; if (t.kind !== "offline") return; local = true; }
      }
      if (!local) { this.s.last = new Date().toISOString(); this.save(); }
    } finally {
      if (this.worker === w) this.worker = null;
      try { if (begun && !this.stopping) await (this.s.on ? this.look(undefined, { w, done, main }) : this.look()); } finally { w.close(); this.works.delete(w); }
    }
  }
  private heres = () => [...new Set(Object.values(this.facts).filter((f) => f.attached).map((f) => f.here).filter(Boolean))];
  private last(path: string, id: string): Last {
    const was = this.s.results[path]; return was?.id === id ? was : (this.s.results[path] = NONE(id));
  }
  private result(path: string, id: string, r: Partial<Last>) { Object.assign(this.last(path, id), { state: "waiting", unsent: false, held: [], back: 0, why: "", ...r }); this.save(); }
  /** What the engine did in a project's folder. */
  private took(path: string, id: string, o: Outcome) {
    const now = new Date().toISOString(), t = o.trouble;
    this.result(path, id, { state: o.state, unsent: o.unsent, held: o.held, back: o.back, why: t?.kind === "git" ? `the last sync did not work (${t.text})` : "", ...(o.sent ? { sent: now } : {}), ...(o.received ? { received: now } : {}) });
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
    return no(502, r.trouble ? troubleWords(r.trouble, { repo: this.shown().repo ?? `your ${NOTES_REPO}`, machine: this.machine }).text : r.why ?? "APAD could not finish this. Try again in a moment.");
  }
  async call(route: string, b: any): Promise<Reply> {
    if (!this.available) return no(404, "not found");
    if (!b || typeof b !== "object") return no(400, "APAD could not read this request.");
    if (!this.lookedAt) await this.look();
    if (route === "on") return typeof b.on !== "boolean" ? no(400, "Say whether private notes are on or off.") : b.on ? this.turnOn(b) : this.turnOff();
    if (!["device", "every", "project", "sync"].includes(route)) return no(404, "not found");
    if (!this.s.on) return no(409, "Private notes are off.");
    if (route === "device") return this.device(b);
    if (route === "every") { if (!EVERY.includes(b.minutes)) return no(400, "Choose never, 5 minutes, 15 minutes or 1 hour."); this.s.every = b.minutes; this.save(); return this.ok(); }
    if (route === "project") return this.answer(b);
    await Promise.race([this.round(), Bun.sleep(limit(20_000))]); return this.ok(); // a longer one goes on; its end is sent to the page
  }
  private named(b: any): string | Reply { return typeof b.name !== "string" ? no(400, "Give this machine a name.") : nameIssue(b.name) ? no(400, nameIssue(b.name)!) : b.name.trim(); }
  /** `account`: the one the page named ("" = it could name none). Signed in as another one, nothing is made or sent, and
   *  the page shows where the notes would go now. */
  private async turnOn(b: any): Promise<Reply> {
    const name = this.named(b); if (typeof name !== "string") return name;
    const r = await this.o.exclusive(() => this.once({ do: "name", authors: this.main.authors, name, sameAs: typeof b.sameAs === "string" ? b.sameAs : undefined, was: this.heres(), create: true, owner: typeof b.account === "string" ? b.account : undefined })); this.take(r);
    if (!r.ok && r.trouble?.kind === "account") return this.otherAccount(r.trouble.text);
    if (!r.ok) return this.failed(r);
    if (!sameRepo(this.s.repo, r.repo)) this.s.results = {}; // another account: what was sent went to the other one
    for (const [id, a] of Object.entries(this.s.projects)) if (a.answer === "yes" && !sameRepo(a.repo, r.repo)) delete this.s.projects[id]; // a yes for another repository counts no more; what the user stopped stays stopped
    Object.assign(this.s, { on: true, name, repo: r.repo, account: ownerOf(r.repo) }); this.seenAccount = this.s.account; this.seenRepo = r.repo; this.trouble = null; this.save();
    void this.round(); return this.ok();
  }
  private async otherAccount(login: string): Promise<Reply> {
    if (this.s.on && ownerOf(this.s.repo!).toLowerCase() === login.toLowerCase()) { this.trouble = null; void this.round(); } // back with the account private notes are on for
    else if (this.s.on) this.trouble = { kind: "account", text: login };
    else { this.seenAccount = login; this.seenRepo = null; await this.look(); }
    this.changed(); return no(409, `APAD is signed in to GitHub as ${login} now. Read once more where the notes go.`, { account: login });
  }
  private async turnOff(): Promise<Reply> { this.s.on = false; this.save(); await this.endRound(); return this.ok(); }
  /** End the round at work, and a folder that is being set up, now. Every step of the engine leaves files or commits, so the next one goes on from there. */
  private async endRound() { const r = this.round_, w = this.worker; await Promise.all([w?.kill(), this.endWork()]); await r; }
  private async device(b: any): Promise<Reply> {
    if (typeof b.remove === "string") {
      if (!this.main.devices.some((d) => d.id === b.remove && d.id !== deviceId())) return no(400, "This device is not in the list any more.");
      const r = await this.o.exclusive(() => this.once({ do: "remove", authors: this.main.authors, id: b.remove, owner: ownerOf(this.s.repo!) })); this.take(r); return r.ok ? this.ok() : this.failed(r);
    }
    const name = this.named(b); if (typeof name !== "string") return name;
    const r = await this.o.exclusive(() => this.once({ do: "name", authors: this.main.authors, name, was: this.heres(), create: false, owner: ownerOf(this.s.repo!) })); this.take(r);
    if (!r.ok) return this.failed(r);
    this.s.name = name; this.save(); return this.ok();
  }
  /** Stop one project (`sync` false), or start it again. */
  private async answer(b: any): Promise<Reply> {
    const p = this.o.resolve(b.project); if (!p) return no(403, "This folder is not one of the projects in your projects folders (APAD menu → Settings).");
    if (typeof b.sync !== "boolean") return no(400, "Say whether this project syncs.");
    this.answering.add(p.path);
    try { return await (b.sync ? this.startOne(p) : this.stopOne(p)); } finally { this.answering.delete(p.path); }
  }
  private async stopOne(p: Listed): Promise<Reply> {
    this.stops.set(p.path, (this.stops.get(p.path) ?? 0) + 1);
    const before = this.judged(p); if (before && before.state !== "cannot") this.keep(before.id, "no"); await this.endWork(p.path); // first of all nothing more is sent, and nothing works in its folder
    await this.look(p); const j = this.judged(p); if (!j || j.state === "cannot") return this.cannot(p, j);
    this.keep(j.id, "no"); const r = await this.once({ do: "stop", path: p.path }); await this.look(p);
    return r.ok ? this.ok() : no(502, `${p.name} is stopped here, but its folder could not be marked, so another APAD on ${this.machine} may still sync it. Try again.`);
  }
  private async startOne(p: Listed): Promise<Reply> {
    const stops = this.stops.get(p.path), since = () => (!this.s.on ? no(409, "Private notes are off.") : this.stops.get(p.path) !== stops ? no(409, "This project was stopped meanwhile.") : null);
    if (!this.judged(p)?.yes) await this.endWork(p.path); // at most the round marking an earlier stop
    await this.look(p); const j = this.judged(p); if (!j || j.state === "cannot") return this.cannot(p, j);
    { const x = since(); if (x) return x; }
    if (!j.yes) {
      const r = await this.once({ do: "attach", path: p.path, id: j.id, repo: this.s.repo!, start: true });
      const x = since(); if (x) { await this.look(p); this.changed(); return x; } // a stop meanwhile stands
      if (!r.ok) { await this.look(p); this.changed(); return no(r.why ? 409 : 502, r.why ?? "APAD could not finish this. Try again in a moment."); }
      this.keep(j.id, "yes", this.facts[p.path].address); await this.look(p);
    }
    void this.round(); return this.ok();
  }
  private cannot(p: Listed, j: ReturnType<typeof judge>): Reply { this.changed(); return no(409, j ? `${p.name} cannot sync (${j.text}).` : "This project has no private notes any more."); }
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
    if (this.o.token() !== this.tokenThen && this.trouble) { this.tokenThen = this.o.token(); if (["signin", "right", "account"].includes(this.trouble.kind)) { if (this.s.every) void this.round(); return; } } // another sign-in: no waiting
    if (due({ on: this.s.on, every: this.s.every, running: !!this.round_, trouble: this.trouble?.kind ?? null, ...this.clock }, Date.now())) void this.round();
  }
  /** The server stops: no further project is begun; the one at work may finish, `end()` ends it. */
  async stop() { this.stopping = true; for (const t of this.timers) clearTimeout(t); await this.round_; }
  async end() { this.over = true; await Promise.all([...this.works.keys()].map((w) => w.kill())); }
  resume() { this.stopping = this.over = false; this.start(); }
}
