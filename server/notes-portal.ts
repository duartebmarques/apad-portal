// D101 (g) Private notes in the portal: on or off, the projects the user stopped, the one state object the page draws, and
// the rounds that sync by themselves. The work with git and GitHub is server/notes.ts's, done in a process of its own
// (server/notes-job.ts); this file decides what may be done.
// Turning private notes on is the yes for every project, now and later, and for the one repository kept with it (`repo` in
// `portal.json`, in the personal folder's notes/): signed in to another GitHub account, nothing is sent. The round sets
// each project's notes folder up. The one yes of D138 can come before a sign-in to GitHub: it is kept (`want`), and private
// notes go on once a sign-in is there. Before anything is sent the guard of server/safety.ts is asked (`may`: is the account signed
// in the one the yes was for?), and the engine compares it once more with the very sign-in it uses (`owner`); in safe mode nothing goes. `declined`: the user said No, or switched them off. A project the user stopped is kept here (a "no", by the project's id) and in its notes
// folder (its own git config, so a stop in one APAD folder also stops the others of this computer); only the user's "Sync
// again" takes that mark away. Each project is looked at again right before its turn; a stop ends the work on it at once.
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { hasEnded, killTree, writeAtomic } from "./os";
import { NOTES_REPO, signIn } from "./github";
import type { Facts, Left, LeftKind, Outcome, OutOfSync, Stopped, Trouble } from "./notes";
import { keepOut, lookAt, outOfSync, RECORD_WAIT, recordHeld } from "./notes";
import { bringMemory, leftBehind, linesHeld, namesOnly, sameFolder, settle, wouldBring } from "./memory";
import { where } from "./layout";
import { knownSecrets } from "./config";
import { redact } from "./redact";
import { localValues, Scanner } from "../tools/leak-check";
import { CURRENT, markOf, Quick, STEP, WAITS, type Ended } from "./notes-quick";
import { NOTHING, type Said, type Why } from "./notes-start";
import { itself, mainOf, type Lives } from "./place";
import { NOTES_FIX, NOTES_FOLDER, NOTES_OUT, type FixKind, type FolderFacts, type NotesWrong } from "./say";
import { real, samePath } from "./paths";
import { flow, waiting, type Flow, type How } from "./recorder";
import { breath } from "./workrecord";
import type { Folder, Job, Main, Setting } from "./notes-job";
import { clashWords, deviceId, freeName, nameIssue, readDevices, shownName, suggestName, thisSystem, type Device } from "./notes-devices";
import { SAFE_WHY, type May } from "./safety";
import type { Problem } from "./problem";
import { limit, testSwitch } from "./testswitch";

export const EVERY = [0, 5, 15, 60];
/** "no" = stopped. A "yes" (given per project by earlier versions, or by "Sync again") is needed for nothing here; an
 *  earlier version asks where it is missing. */
interface Answer { answer: "yes" | "no"; at: string; repo: string; addresses: string[] }
/** The last sync of a project's folder. */
interface Last { id: string; state: Outcome["state"]; unsent: boolean; sent: string | null; received: string | null; held: string[]; /** those of them that the other device deleted */ heldGone?: string[]; back: number; why: string; /** when it was last the same here and on GitHub */ same?: string; /** since when something of it waits to be sent */ since?: string }
export interface Store { v: 1; on: boolean; want: boolean; declined: boolean; /** the user was told that the record of stages goes with the notes: none is copied before */ recordTold: boolean; /** ms: told by a line on the page, the first copy goes then at the earliest; 0 = at once */ recordFrom: number; /** Claude's memory goes with the notes: "" = the user was not told yet, "told" = a page showed the line, "ok" = it was answered, "out" = left out */ memory: "" | "told" | "ok" | "out"; /** ms: told by the line, it goes then at the earliest; 0 = at once */ memoryFrom: number; every: number; name: string; account: string | null; repo: string | null; last: string | null; projects: Record<string, Answer>; results: Record<string, Last>; /** the stopped projects this APAD folder told the other devices of, on that repository; null = none yet */ offSaid: { repo: string; off: string[] } | null }
const LOST_MAX = 3;
const NONE = (id: string): Last => ({ id, state: "waiting", unsent: false, sent: null, received: null, held: [], back: 0, why: "" });
/** The kept results with every field there: an earlier version wrote fewer, or others: a choice between two versions
 *  that was still open is dropped, and the next round keeps both. */
const results = (r: any): Record<string, Last> => Object.fromEntries(Object.entries(r && typeof r === "object" ? r : {}).flatMap(([path, l]: [string, any]) => {
  if (typeof l?.id !== "string") return [];
  const { choose, choices, undo, open, ...kept } = l, x: Last = { ...NONE(l.id), ...kept, ...(l.state === "choose" ? { state: "waiting", unsent: true } : {}) }; if (!Array.isArray(x.held)) x.held = [];
  return [[path, x]];
}));
const EMPTY = (): Store => ({ v: 1, on: false, want: false, declined: false, recordTold: false, recordFrom: 0, memory: "", memoryFrom: 0, every: 15, name: "", account: null, repo: null, last: null, projects: {}, results: {}, offSaid: null });
export type ProjectState = { project: string; name: string; id: string; group: "in" | "out"; state: "synced" | "waiting" | "out" | "cannot"; text: string; notes: number; /** the record of its tasks goes with them */ record?: true; bytes: number;
  sent: string | null; received: string | null; left: LeftGroup[]; others: string[];
  /** nothing of it syncs, though it should: why, in whole sentences, and git's or the system's own message where there is one; `text` is then the short word for it */ stuck?: { why: string; message?: string };
  /** something keeps notes from being sent that a new session can put right (server/fixes.ts): the task that session is told by; in a row that `cannot` sync, for its folder */ fix?: string; /** what the page says of that folder */ problem?: Problem;
  /** files or links are left out by choice, and a press opens a session that asks which of them shall sync: its kind */ choose?: string;
  /** since when something recorded here waits to be on GitHub; not there: nothing does, or for less than a minute (WAITS) */ waits?: string;
  /** when what is here of other devices was last the same as on GitHub; not there: it is so now (within CURRENT), or never was yet */ asOf?: string;
  /** each other device that sent something of it (id), and when it recorded the last of that; the newest first */ news?: { id: string; at: string }[];
  /** the other devices (ids) on which its user stopped it: nothing more comes from there. A device with an older APAD does not say so */ stoppedOn?: string[] };
/** For the Work page: how old what it shows of other devices is, and which of them are stopped, by name. `asOf`, `at`, `stopped`: as in a project's state (asOf, news, stoppedOn). */
export interface From { asOf?: string; /** its user stopped it on this computer */ stopped?: true; devices: { name: string; at: string | null; stopped?: true }[] }
export interface NotesState { available: boolean; on: boolean; /** the yes is there, a sign-in to GitHub (or GitHub) is not */ want: boolean; /** what keeps that yes from going through, in words */ why: string | null; /** and its kind, where it is a trouble */ cause: Trouble["kind"] | null; /** when APAD tries that yes again by itself */ next: string | null; signin: "settings" | "cli" | "none"; account: string | null; repo: { name: string; url: string } | null; every: number; me: { id: string; name: string; system: string }; suggest: string;
  devices: { id: string; name: string; system: string; seen: string; me: boolean }[]; running: boolean; last: string | null; /** Claude's memory goes with the notes; false = the user left it out */ memory: boolean; trouble: Trouble | null; projects: ProjectState[] }

const ownerOf = (repo: string) => repo.split("/")[0];
const sameRepo = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** The files of a project that are not sent, one entry per reason: a project can have hundreds. `fix` = notes a session can
 *  put right; a repository or a link is no note, and what the notes' own list leaves out is the user's choice. `names` = the first three (of a secret with its line, never the value). */
export interface LeftGroup { kind: LeftKind | "memory"; count: number; fix: boolean; text: string; names: string[] }
const LEFT: [LeftKind, one: string, several: string][] = [ // in the order shown; each says what happened and that nothing is lost, and of what the user left out how to have it back: the rest has a button (`fix`). @ = KEPT, or what another device did
  ["secret", "1 file looks like it holds a password or key, so it is not sent; it stays on this computer.", "# files look like they hold a password or key, so they are not sent; they stay on this computer."],
  ["name", "1 file has a name that does not work on Windows, so it is not sent; it stays on this computer.", "# files have names that do not work on Windows, so they are not sent; they stay on this computer."],
  ["case", "1 file's name differs from another's only in capital letters, so it is not sent; it stays on this computer.", "# files have names that differ from others only in capital letters, so they are not sent; they stay on this computer."],
  ["big", "1 file is too large to send (over 1 MB), so it is not sent; it stays on this computer.", "# files are too large to send (over 1 MB), so they are not sent; they stay on this computer."],
  ["unreadable", "1 file could not be read, so it is not sent; it stays on this computer. APAD tries again at every sync.", "# files could not be read, so they are not sent; they stay on this computer. APAD tries again at every sync."],
  ["listed", "1 file is left out because this project's notes are set to: it, or its folder, is on the list of files these notes leave out. What you change or delete there is not sent.@", "# files are left out because this project's notes are set to: they, or their folders, are on the list of files these notes leave out. What you change or delete there is not sent.@"],
  ["memory-out", "1 file of project memory is not sent: you chose to leave it out. Nothing is lost: what was added, changed or deleted here stays on this computer, and what is on GitHub already stays there.", "# files of project memory are not sent: you chose to leave it out. Nothing is lost: what was added, changed or deleted here stays on this computer, and what is on GitHub already stays there."],
  ["repository", "1 folder is a project of its own, so it is not part of these notes and is not sent. It stays on this computer; there is nothing to do.", "# folders are projects of their own, so they are not part of these notes and are not sent. They stay on this computer; there is nothing to do."],
  ["link", "1 link (a pointer to a file or folder somewhere else) is not part of the notes: nothing behind it is read or sent.@ It can sync once the real file or folder is in its place.", "# links (pointers to files or folders somewhere else) are not part of the notes: nothing behind them is read or sent.@ They can sync once the real files or folders are in their place."],
];
/** Files of Claude's own memory that were not copied into the notes (server/memory.ts). */
const memoryGroup = ({ held: names, doubt }: ReturnType<typeof leftBehind>): LeftGroup[] => [...(names.length ? [{ kind: "memory" as const, count: names.length, fix: true, names: names.slice(0, 3),
  text: `${names.length === 1 ? "1 file of project memory looks like it holds" : `${names.length} files of project memory look like they hold`} a password or key, so ${names.length === 1 ? "that was" : "those were"} not copied into these notes. Nothing is lost: ${names.length === 1 ? "it stays" : "they stay"} in Claude Code's own folder on this computer.` }] : []),
  ...(doubt ? [{ kind: "memory" as const, count: 1, fix: true, names: [], text: "What sessions remembered about this project before was not copied into these notes: Claude Code's folder for it may also hold what belongs to another project, and APAD could not make sure. Nothing is lost: it stays in that folder on this computer." }] : [])];
const KEPT = " Nothing is lost: notes sent from there before stay on GitHub.";
/** Names in a sentence, quoted: at most three, and how many more. */
const quoted = (names: string[]) => { const l = names.slice(0, 3).map((n) => `"${n.replace(/\/$/, "")}"`), all = names.length > 3 ? [...l, `${names.length - 3} more`] : l; return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`; };
/** Instead of KEPT where another device changed what this machine leaves out. The engine does not say which it was: an addition, a change or a deletion. */
const elsewhere = (of: Left[]) => (of.length ? ` Another device has added, changed or deleted something there (${quoted(of.map((l) => l.path))}). Nothing is lost: that is on GitHub, and what you have here stays as it is.` : KEPT);
/** A sync that failed, as it is kept: an earlier version shows these words as they are. The page gets `failedWhy` and the message alone (`messageOf`). */
const WAS = "The message was: ", failedWords = (message: string) => `The last sync of this project did not work. Nothing is lost, and the next sync tries again. ${WAS}${message}`, messageOf = (why: string) => why.split(WAS).slice(1).join(WAS) || why;
const failedWhy = (alone: boolean) => alone ? "APAD tries again by itself." : "The next sync tries again.";
/** Another device's version of something this machine has and does not send: the engine then moves nothing of the project. */
const heldWords = (names: string[], gone: string[] = []) => { const one = names.length === 1, did = !gone.length ? "changed" : names.every((n) => gone.includes(n)) ? "deleted" : "changed or deleted"; return `Another device ${did} ${quoted(names)}, and your ${one ? "copy here is" : "copies here are"} not sent. Nothing is lost.`; };
/** The kinds that can be put right; the others are left out by choice, or are no notes. */
const FIXED = new Set<LeftKind>(["secret", "name", "case", "big", "unreadable"]);
export const leftGroups = (left: Left[]): LeftGroup[] => LEFT.flatMap(([kind, one, several]) => {
  const of = left.filter((l) => l.kind === kind); if (!of.length) return [];
  return [{ kind, count: of.length, fix: FIXED.has(kind), text: (of.length === 1 ? one : several.replace("#", String(of.length))).replace("@", () => elsewhere(of.filter((l) => l.elsewhere))), names: of.slice(0, 3).map((l) => l.path.replace(/\/$/, "") + (kind === "secret" && l.line ? `, line ${l.line}` : "")) }];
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
  if (!f.has && !f.attached && !(f.record && f.address) && !(id && id in m.others)) return null;
  const out = (state: "out" | "cannot", text = "") => ({ state, id, yes: false, text });
  if (f.link) return out("cannot", "only on this computer: its notes folder is not an ordinary folder; with a real folder in its place, its notes sync");
  if (f.foreign) return out("cannot", "not sent: its notes folder has a history or settings that APAD did not make");
  if (f.tracked) return out("cannot", "not sent: these notes are part of the project itself and go where it goes");
  if (f.taken) return out("cannot", "not sent: these notes would become part of the project itself, as its own ignore rules let them in");
  if (!f.address) return out("cannot", "only on this computer: the project has no online repository; once it has one, its notes sync, and a private copy on GitHub, which the project's settings offer, is one");
  if (f.off || s.projects[id]?.answer === "no") return out("out");
  return { state: "synced", id, yes: true, text: "" };
}

const NO_SYNC = { title: "These notes do not sync", left: "these notes still do not sync" };
/** What the page's block says of such a folder. */
const FOLDER_SAYS: Record<FolderFacts["what"], Problem> = { link: { ...NO_SYNC, text: "Their folder is only a pointer to another place, so they stay on this computer." }, foreign: { ...NO_SYNC, text: "Their folder has a history or settings that APAD did not make, so APAD leaves it alone." }, taken: { ...NO_SYNC, text: "They would become part of the project itself and go wherever it goes, so APAD sends none of them." } };
/** A notes folder that APAD leaves alone and a session can look at with the user, as `judge` has it. */
export const folderWrong = (f: Facts): FolderFacts["what"] | null => (f.link ? "link" : f.foreign ? "foreign" : f.tracked ? null : f.taken ? "taken" : null);

export interface Clock { on: boolean; every: number; running: boolean; /** ms; 0 = not since the start */ ended: number; started: number; sessionEnded: number; trouble: Trouble["kind"] | null }
/** Is it time for a round by itself? */
export function due(c: Clock, now: number): boolean {
  if (!c.on || !c.every || c.running) return false;
  if (!c.ended) return now - c.started >= 5000;
  if (c.trouble === "public" || c.trouble === "gone" || c.trouble === "taken") return false; // until the user says "Check again"
  if (c.trouble === "signin" || c.trouble === "right" || c.trouble === "account") return now - c.ended >= 3600_000;
  return now - c.ended >= c.every * 60_000 || (c.sessionEnded > 0 && now - c.sessionEnded >= 60_000);
}

/** What the end of a project's turn says of when to try again. `lost`: so often another device was faster, one after the other. */
const endedAs = (r: any, lost: number): Ended => (r.state === "synced" ? { same: r.other } : r.ended || r.failed || r.why || r.trouble || lost >= LOST_MAX ? "failed" : r.state === "busy" || (r.state === "held" && !r.held.length) || (r.state === "waiting" && !r.trouble && r.unsent) ? "held" : null);
/** Give a program a text on its input, `end` = and nothing after it. A program that was stopped meanwhile fails the write at once or later, as a
 *  promise: one that nobody catches would end the server. That it has ended shows where its answer is read. */
export function feed(p: { stdin: any } | null, text: string, end = false) {
  const late = (x: unknown) => { if (x instanceof Promise) x.catch(() => {}); };
  try { if (text) late(p?.stdin.write(text)); late(end ? p?.stdin.end() : p?.stdin.flush()); } catch {}
}
/** The worker process: one job at a time, each answered with one line. */
class Worker {
  private p: any = null; private workerFlow?: Flow; private buf = ""; private rd: any; private dead = false;
  constructor(private setting: () => Setting, /** of a round */ private mark?: Flow) {}
  async ask(j: Job): Promise<any> {
    if (this.dead) return { ended: true };
    if (!this.p) {
      this.workerFlow = flow("notes-worker"); this.p = Bun.spawn([process.execPath, join(import.meta.dir, "notes-job.ts")], { stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env }, windowsHide: true } as any); this.rd = this.p.stdout.getReader();
      feed(this.p, JSON.stringify(this.setting()) + "\n");
    }
    const dec = new TextDecoder("utf-8", { fatal: false }), over = waiting("notes-worker", { flow: this.mark, child: "bun", pid: this.p.pid });
    try {
      this.workerFlow?.step("job"); feed(this.p, JSON.stringify(j) + "\n");
      const parts: Uint8Array[] = []; // a line may come in pieces, cut inside a character
      for (;;) { const r = await this.rd.read(); if (r.done) { this.dead = true; return { ended: true }; } parts.push(r.value); if (r.value.includes(10)) return JSON.parse(dec.decode(Buffer.concat(parts))); }
    } catch { this.dead = true; return { ended: true }; } finally { over(); }
  }
  /** It ended, or was told to. */
  get gone() { return this.dead; }
  /** Nothing more to do: it ends by itself. */
  close() { this.dead = true; feed(this.p, "", true); this.ended(); }
  private ended() { this.workerFlow?.step("end"); this.workerFlow?.end(); }
  /** End it now, with every git it started. */
  async kill() { this.dead = true; if (!this.p) return; this.ended(); if (!hasEnded(this.p)) { try { killTree(this.p.pid, true); } catch {} try { this.p.kill("SIGKILL"); } catch {} } await this.p.exited; }
}

/** A session that lives, for the hook at its start: its file, the project its notes are of, when it started (by the computer's clock, and by the portal's), and what was said last. */
interface Begun { file: string; path: string; from: number; since: number; done: boolean; /** a round was begun for it */ tried: boolean; said: string }
export interface PortalOpts {
  apad: string; /** the personal folder's notes/ */ store: string; token: () => string; gh?: string[] | null; git?: string[]; /** where the account the server compared is noted (server/ghaccount.ts) */ state?: string;
  projects: () => Listed[]; resolve: (p: unknown) => { path: string; name: string } | null; deviceName: () => string;
  /** the queue of everything that works in the clone of `main` (Artifacts.exclusive) */ exclusive: <T>(f: () => Promise<T>) => Promise<T>;
  /** the guard of what is sent */ may: () => Promise<May>; /** the page's own yes went through: it was for this account */ yes: (login: string) => void; /** GitHub said whose the sign-in is that a job worked with (`token`: the saved one, "" = the CLI's) */ heard?: (token: string, login: string) => void; /** a round found no sign-in it may use: the plain one may have changed since it was read, so it is read and compared anew */ anew?: () => Promise<void>; /** safe mode */ safe?: boolean; /** the timer looked (tests) */ ticked?: () => void;
  /** what is in use now: a page is open, and the folders of the projects with a session that lives; none = nothing ever is */ use?: () => { page: boolean; paths: string[] }; /** Claude Code's own folder for the memory of a project (its main checkout), for a session in `path`; null = it is not APAD's to lead elsewhere; none = never is */ memory?: (path: string, main: string) => string | null; /** the sessions that live on this computer, for the record's open runs */ lives?: Lives; /** the time (tests) */ now?: () => number;
  push: (s: NotesState) => void; /** the one yes got on, or could not */ told?: () => void; available?: boolean;
}
/** (m) What the next session of a project would copy of its memory, by the files' names. */
export interface MemoryFiles { name: string; /** files that would be copied */ go: string[]; /** and that stay */ stay: string[]; /** the index comes without the lines that look like a password or key */ cut: boolean; /** all stay, as the folder may be another project's too */ doubt: boolean }
/** For a session in a folder. (i, k) `told` = it is told to keep notes; `home` = and they sync, so its start waits for them; `aside` = the notes
 *  folder to open to it, where that lies outside its own folder. (m) `memory`: asked at its very start, the folder for Claude's memory (null = none after all). */
export interface NotesAt { told: boolean; home?: boolean; aside?: string; memory?: () => string | null }
const UNC = /^[\\/]{2}/;
type Reply = { status: number; body: unknown };
const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });

export class NotesPortal {
  readonly available: boolean;
  private s: Store; private facts: Record<string, Facts> = {}; private main: Main = { devices: [], projects: {}, others: {} };
  private signin: NotesState["signin"] = "none"; private host = ""; private seenAccount: string | null = null;
  private trouble: Trouble | null = null; private clock = { started: 0, ended: 0, sessionEnded: 0 }; private tokenThen = "";
  private lookedAt = 0; private looking: Promise<void> | null = null; private round_: Promise<void> | null = null; private again = false;
  private worker: Worker | null = null; private works = new Map<Worker, string>(); private stopping = false; private over = false; /** stops per project folder */ private stops = new Map<string, number>(); /** the folders the page's stop or start is at work in */ private answering = new Set<string>(); private sentState = ""; /** what a session was asked to look through of Claude's older memory, per project folder (server/memory.ts) */ private unsure = new Map<string, Pick<ReturnType<typeof leftBehind>, "unsure" | "kept">>(); private timers: any[] = [];
  constructor(private o: PortalOpts) { this.available = o.available ?? true; this.s = this.load(); this.tokenThen = o.token(); this.clock.started = this.now(); }

  // ---------------- what is kept ----------------
  private get file() { return join(this.o.store, "portal.json"); }
  private load(): Store {
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch { return EMPTY(); } // nothing kept, or not readable: off, no answer
    if (j?.v !== 1 || !j.projects || typeof j.projects !== "object") return EMPTY();
    const s: Store = { ...EMPTY(), ...j, results: results(j.results), every: EVERY.includes(j.every) ? j.every : 15, want: j.want === true, declined: j.declined === true, recordTold: j.recordTold === true, recordFrom: Number(j.recordFrom) || 0, memory: ["told", "ok", "out"].includes(j.memory) ? j.memory : "", memoryFrom: Number(j.memoryFrom) || 0, offSaid: typeof j.offSaid?.repo === "string" && Array.isArray(j.offSaid.off) ? { repo: j.offSaid.repo, off: j.offSaid.off.filter((x: unknown) => typeof x === "string") } : null };
    // on is for one repository, the one kept. An earlier version moved `repo` along with the GitHub sign-in: when it kept
    // yeses and none names `repo`, nobody turned private notes on for that account, so they are off until the user does
    const yes = Object.values(s.projects).filter((a) => a?.answer === "yes");
    return { ...s, on: j.on === true && !!s.repo && (!yes.length || yes.some((a) => sameRepo(a.repo, s.repo))) };
  }
  private save() { mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 }); writeAtomic(this.file, JSON.stringify(this.s, null, 1) + "\n"); }

  // ---------------- the state ----------------
  private get machine() { const n = this.me()?.name || this.s.name || this.suggest(); return n ? `this computer (${n})` : "this computer"; }
  private me = (): Device | undefined => this.main.devices.find((d) => d.id === deviceId());
  /** A device by its id, as the Work page names it; "" = not in the list. */
  called(id: string): string {
    if (id === deviceId()) return "this computer"; const l = this.main.devices.length ? this.main.devices : readDevices(join(this.o.store, "main")), d = l.find((x) => x.id === id) ?? l.find((x) => x.was.includes(id)); return d ? shownName(l, d) : "";
  }
  /** A name for this machine that no other device has. */
  private suggest() { return freeName(this.main.devices, deviceId(), suggestName([this.me()?.name, this.s.name, this.o.deviceName(), ...Object.values(this.facts).map((f) => f.here), this.host])); }
  private judged(p: Listed) { return judge(p, this.facts[p.path], this.s, this.main); }
  state(): NotesState {
    const id = deviceId(), { account, repo } = this.shown(), me = this.me(), list: ProjectState[] = [];
    if (this.available) for (const p of this.o.projects()) {
      const j = this.judged(p); if (!j) continue;
      const f = this.facts[p.path], r = this.s.results[p.path]?.id === j.id ? this.s.results[p.path] : undefined;
      const waits = j.yes ? this.waits(p.path, r) : null, behind = this.remembers && j.yes ? leftBehind(p.path) : null; let text = j.text, state: ProjectState["state"] = j.state, stuck: ProjectState["stuck"];
      if (j.yes) {
        if (!r) { state = "waiting"; text = "waiting to be sent"; }
        else if (r.held.length) { state = "waiting"; text = "not syncing for now"; stuck = { why: heldWords(r.held, r.heldGone) }; }
        else if (r.state === "held") { state = "waiting"; text = "a note changed while it synced, so nothing was overwritten or sent; the next sync tries again"; }
        else if (r.state === "busy") { state = "waiting"; text = "another APAD works in this folder right now; the next sync tries again"; }
        else if (r.why) { state = "waiting"; text = "the last sync did not work"; stuck = { why: failedWhy(this.s.every > 0), message: redact(messageOf(r.why), [this.o.token()]) }; }
        else if (r.state === "stopped") { state = "waiting"; text = "the last sync did nothing in its notes folder; the next one tries again"; }
        else if (r.unsent || !sameRepo(f.repo, this.s.repo)) { state = "waiting"; text = "waiting to be sent"; }
        else if (waits) { state = "waiting"; text = "waiting to be sent"; }
        else if (r.back) text = `All notes were gone from the folder. ${r.back} came back from the last sync; nothing was deleted on your other devices.`;
      }
      list.push({ project: p.path, name: p.name, id: j.id, group: j.yes ? "in" : "out", state, text, notes: f.notes, ...(f.record && { record: true as const }), bytes: f.bytes,
        sent: r?.sent ?? null, received: r?.received ?? null, left: [...leftGroups(f.left), ...(behind ? memoryGroup(behind) : [])], others: (this.main.others[j.id] ?? []).filter((d) => d !== id), ...(stuck ? { stuck } : {}), ...(j.yes ? this.wrong(p, behind) && { fix: NOTES_FIX } : this.s.on && j.state === "cannot" && folderWrong(f) && { fix: NOTES_FOLDER, problem: FOLDER_SAYS[folderWrong(f)!] }), ...(j.yes && this.s.on && this.chosen(f) && { choose: NOTES_OUT }), ...(waits ? { waits } : {}), ...this.heard(p.path, j.id, r) });
    }
    return { available: this.available, on: this.available && this.s.on, want: this.available && this.s.want && !this.s.on, why: this.available && this.s.want && !this.s.on ? this.wantWhy?.text ?? null : null, cause: this.available && this.s.want && !this.s.on ? this.wantWhy?.kind ?? null : null, next: this.available && this.s.want && !this.s.on && this.wantWhy && this.wantNext > Date.now() ? new Date(this.wantNext).toISOString() : null, signin: this.signin, account, repo: repo ? { name: repo, url: `https://github.com/${repo}` } : null, every: this.s.every, me: { id, name: me?.name ?? (this.s.on ? this.s.name : ""), system: thisSystem() }, suggest: this.suggest(),
      devices: this.available ? this.main.devices.map((d) => ({ id: d.id, name: d.name, system: d.system, seen: d.seen, me: d.id === id })) : [], running: this.busy, last: this.s.last, memory: !this.memoryOut(),
      trouble: (this.trouble || this.quick.unheard) && this.s.on ? troubleWords(this.trouble ?? { kind: "offline", text: "" }, { repo: repo ?? NOTES_REPO, machine: this.machine }) : null, projects: list };
  }
  /** What a session can put right in a project's notes: files not sent, a name another device has too, a sync that failed; null = nothing. What was
   *  left out by choice is not in it, nor a failure while the sign-in or GitHub is the trouble. */
  private wrong(p: Listed, m = this.remembers ? leftBehind(p.path) : null): NotesWrong | null {
    const f = this.facts[p.path], j = this.judged(p); if (!f || !j?.yes) return null; const r = this.s.results[p.path]?.id === j.id ? this.s.results[p.path] : undefined, hide = (t: string) => redact(t, [this.o.token()]);
    const files = f.left.filter((l) => FIXED.has(l.kind)).map((l) => ({ kind: l.kind as FixKind, path: hide(l.path), ...(l.line ? { line: l.line } : {}), ...(l.lines ? { lines: l.lines } : {}) })), held = (r?.held ?? []).map(hide), failed = r?.why && !held.length && !this.trouble && !this.quick.unheard ? hide(messageOf(r.why)) : "", memory = m && (m.held.length || m.doubt) ? { folder: m.from, files: m.held.map(hide), doubt: m.doubt } : undefined;
    return files.length || held.length || failed || memory ? { files, held, failed, ...(memory && { memory }) } : null;
  }
  /** The project whose notes are at `path`, as listed; a main checkout counts through its worktree. */
  home(path: string): Listed | null { return this.o.resolve(path); }
  private chosen = (f: Facts | undefined) => !!f?.left.some((l) => l.kind === "listed" || l.kind === "link");
  /** A project's notes folder looked at now. */
  private async anew(p: Listed): Promise<Facts> {
    if (!this.available || !this.s.on) throw Object.assign(new Error("Private notes are off."), { status: 409 }); if (!this.lookedAt) await this.look(); await this.look([p]); this.changed();
    const f = this.facts[p.path]; if (!f) throw Object.assign(new Error("APAD could not read this project's notes folder just now. Try again in a moment."), { status: 409 }); return f;
  }
  /** What a project's notes leave out by choice; null = nothing. */
  async leftOut(p: Listed): Promise<OutOfSync | null> {
    const f = await this.anew(p); if (!this.judged(p)?.yes || !this.chosen(f)) return null;
    const token = this.o.token(), hide = (l: string[]) => l.map((t) => redact(t, [token])), o = outOfSync({ apad: this.o.apad, store: this.o.store, project: p.path, git: this.o.git }, f.left, this.judges(p, "").secret); return { again: hide(o.again), gone: hide(o.gone), stay: hide(o.stay), links: hide(o.links) };
  }
  /** Why APAD leaves a project's notes folder alone; null = it does not, or it is as it shall be. */
  async folder(p: Listed): Promise<FolderFacts | null> { const f = await this.anew(p), what = this.judged(p)?.state === "cannot" ? folderWrong(f) : null; return what && { what }; }
  /** The session of one of these two ended a turn, or itself: the page says how it is now, and the project syncs with the next step. */
  lookAgain(path: string) {
    const p = this.o.resolve(path); if (!p || !this.available || !this.s.on || this.o.safe) return;
    void this.look([p]).then(() => { if (this.judged(p)?.yes) this.quick.soon(p.path, this.now()); this.changed(); }, (e) => console.error(`apad: private notes: ${(e as Error).message}`));
  }
  /** All of that in a project's folder as it is now, with what stayed in Claude's own memory; null = nothing to put right. */
  async problems(p: Listed): Promise<{ wrong: NotesWrong; memory: ReturnType<typeof leftBehind> } | null> {
    if (!this.available || !this.s.on) throw Object.assign(new Error("Private notes are off."), { status: 409 }); if (!this.lookedAt) await this.look();
    await this.look([p]); const memory = this.remembers ? leftBehind(p.path) : null, wrong = this.wrong(p, memory); if (wrong?.memory && memory) wrong.memory.lines = linesHeld(memory.from, memory.held, this.judges(p, memory.from).secret); this.changed(); return wrong && { wrong, memory };
  }
  /** A session is told of these: what stayed in Claude's memory counts as looked through once its turn has ended (`solved`). */
  mending(path: string, { memory: m }: { memory: ReturnType<typeof leftBehind> }) { if (m && (m.doubt || m.held.length)) this.unsure.set(path, m); }
  /** A session that puts a project's notes right ended its turn (`turn`), or itself: the page says what is left, and the project syncs with the next step, also after
   *  failures. What Claude remembered in a folder that may be another project's too counts as looked through after a turn, as the files were when the session was told of them. */
  solved(path: string, turn = false) {
    const own = this.o.resolve(path), p = own && this.judged(own)?.yes ? own : this.homeOf(path); if (!p || !this.available || !this.s.on || this.o.safe) return; // a listed worktree with notes of its own is mended there, not in its main checkout
    const files = this.unsure.get(p.path); if (turn && files) try { this.unsure.set(p.path, { unsure: {}, kept: files.kept }); settle(p.path, files.unsure, files.kept); } /* a version of `kept` may come with a later turn */ catch (e) { console.error(`apad: private notes: ${(e as Error).message}`); }
    this.quick.soon(p.path, this.now()); void this.look([p]).then(() => this.changed(), (e) => console.error(`apad: private notes: ${(e as Error).message}`));
  }
  /** The account and repository to show: while on, those private notes were turned on for; while off, those turning on
   *  would use, so the ones of the sign-in as it is now. */
  private shown(): { account: string | null; repo: string | null } {
    if (this.s.on || !this.seenAccount) return { account: this.s.account ?? this.seenAccount, repo: this.s.repo };
    return { account: this.seenAccount, repo: this.s.repo && ownerOf(this.s.repo).toLowerCase() === this.seenAccount.toLowerCase() ? this.s.repo : null };
  }
  /** Since when something recorded here waits to be sent, once that is over a minute: before, it is on its way. */
  private waits(path: string, r?: Last): string | null {
    const t = Math.min(...[this.quick.waits(path), r?.unsent ? Date.parse(r.since ?? "") || 0 : 0].filter(Boolean)); return this.now() - t > WAITS ? new Date(t).toISOString() : null; // nothing = Infinity
  }
  /** How old what is here of other devices is, and which of them no longer send it. */
  private heard(path: string, id: string, r?: Last): Pick<ProjectState, "asOf" | "news" | "stoppedOn"> {
    const me = deviceId(), t = Math.max(this.sameAt.get(path) ?? 0, Date.parse(r?.same ?? "") || 0), news = Object.entries(this.main.news?.[id] ?? {}).filter(([d]) => d !== me && this.main.devices.some((x) => x.id === d)).map(([d, at]) => ({ id: d, at })).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1)), off = this.main.devices.filter((d) => d.id !== me && d.off?.includes(id)).map((d) => d.id);
    return { ...(t && this.now() - t > CURRENT ? { asOf: new Date(t).toISOString() } : {}), ...(news.length ? { news } : {}), ...(off.length ? { stoppedOn: off } : {}) };
  }
  /** The same for the Work page of a project or a worktree of it; null = nothing of it comes from other devices. */
  from(path: string): From | null {
    if (!this.available || !this.s.on) return null; const main = mainOf(path), p = this.o.projects().find((x) => samePath(x.path, path)) ?? (main ? this.o.projects().find((x) => samePath(x.path, main)) : undefined), j = p && this.judged(p); if (!p || !j || j.state === "cannot") return null;
    const r = this.s.results[p.path], h = this.heard(p.path, j.id, r?.id === j.id ? r : undefined), ids = [...new Set([...(h.news ?? []).map((n) => n.id), ...(h.stoppedOn ?? [])])]; if (!ids.length) return null;
    return { ...(h.asOf ? { asOf: h.asOf } : {}), ...(j.state === "out" ? { stopped: true as const } : {}), devices: ids.map((id) => ({ name: this.called(id), at: h.news?.find((n) => n.id === id)?.at ?? null, ...(h.stoppedOn?.includes(id) ? { stopped: true as const } : {}) })) };
  }
  private changed() { if (!this.available) return; for (const b of this.begins.values()) this.say(b); const s = this.state(), t = JSON.stringify(s); if (t !== this.sentState) { this.sentState = t; this.o.push(s); } }

  /** Is a session in this folder told where to keep notes? Only while on, and not where `agent/private` is something else
   *  (notes the project's own git keeps, a repository of the user's) or the project's own rules would take it in. */
  told(path: string): boolean { return this.at(path).told; }
  /** The same, and (k) whether the session's start waits for its notes: `home`, where they sync; `aside` = the main
   *  checkout's notes folder, for a session in a worktree of it. */
  at(path: string): NotesAt { // looked at now: the last look may be old, or none was made since the start
    const none = { told: false }; if (!this.available || !this.s.on) return none;
    try {
      const look = (project: string) => lookAt({ apad: this.o.apad, store: this.o.store, project, git: this.o.git }, join(this.o.store, "look.git"), undefined, true), ok = (f: Facts) => !f.tracked && !f.foreign && !f.taken;
      const f = look(path); if (!ok(f)) return none; const p = this.homeOf(path); if (!p) return { told: true };
      const main = !samePath(p.path, path), g = main ? look(p.path) : f, j = judge(p, { ...g, has: true }, this.s, this.main), folder = join(p.path, "agent", "private");
      return !ok(g) || g.link || !j || j.state === "out" ? { told: true } : { told: true, ...(j.yes && { home: true }), ...(j.yes && this.remembers && !UNC.test(p.path) && samePath(p.path, mainOf(path) ?? p.path) ? { memory: () => this.bring(path, p, g) } : {}), ...(main && itself(folder) && !UNC.test(folder) ? { aside: folder } : {}) }; // Claude Code takes no network share
    } catch { return none; }
  }
  /** Does Claude's memory go with the notes: answered with OK, or told by the line and its wait over? */
  private get remembers() { return this.s.memory === "ok" || (this.s.memory === "told" && !recordHeld(this.s.memoryFrom)); }
  /** (m) The folder of Claude's memory in the project's notes, for a session in `path` that starts now: what Claude Code's own folder holds is
   *  in it then. null = none for this session. Where the notes folder is not set up yet, the project's git is kept from it first. */
  private bring(path: string, p: Listed, f: Facts): string | null {
    const from = this.remembers ? this.o.memory?.(path, p.path) : null; if (!from) return null; const c = { apad: this.o.apad, store: this.o.store, project: p.path, git: this.o.git };
    if (!f.attached) { try { mkdirSync(join(p.path, "agent", "private"), { recursive: true }); } catch { return null; } if (keepOut(c).why) return null; } // git judges a folder's name as one only where it is
    return bringMemory({ main: p.path, from, name: this.me()?.name || this.s.name || "this computer", ...this.judges(p, from) });
  }
  /** Does the old folder belong to this project alone, and does a text hold a secret by the notes' own check, with the saved ones? */
  private judges(p: Listed, from: string): { ours: () => boolean; secret: (text: string) => boolean } {
    let sc: Scanner | null = null, values: string[] = []; // read only when there is something to copy
    return { ours: () => !this.o.projects().some((x) => !samePath(x.path, p.path) && !samePath(mainOf(x.path) ?? x.path, p.path) && sameFolder(x.path, p.path)) && namesOnly(from, p.path), secret: (t) => {
      if (!sc) { sc = new Scanner(this.o.apad, localValues(this.o.apad), []); values = [...sc.values, ...knownSecrets(where(this.o.apad).state, where(this.o.apad).config), this.o.token()].filter((v) => v.length >= 8); }
      const n = sc.findings.length; t.split(/\r?\n/).forEach((l, i) => sc!.line(l, i + 1, "memory")); return sc.findings.length > n || redact(t, values) !== t; } };
  }
  /** (m) For the line and its list, until it is answered: what would be copied of each project's memory, and what stays here and why. */
  async remembered(): Promise<{ projects: MemoryFiles[] }> {
    if (!this.memoryAsks()) return { projects: [] }; if (!this.lookedAt) await this.look(); const projects: MemoryFiles[] = [], rest = breath();
    for (const p of this.o.projects()) {
      const f = this.facts[p.path], from = f && !UNC.test(p.path) && samePath(p.path, mainOf(p.path) ?? p.path) && judge(p, { ...f, has: true }, this.s, this.main)?.yes ? this.o.memory?.(p.path, p.path) : null; if (!from) continue;
      const w = wouldBring({ main: p.path, from, ...this.judges(p, from) }); if (w.go.length || w.stay.length) projects.push({ name: p.name, ...w }); await rest();
    }
    return { projects };
  }
  /** On, and the user has not answered the line that Claude's memory goes with the notes. After the one about the record. */
  memoryAsks(): boolean { return this.available && !this.o.safe && this.s.on && this.s.recordTold && ["", "told"].includes(this.s.memory); }
  /** The user left Claude's memory out: no card names it among what goes. */
  memoryOut(): boolean { return this.s.memory === "out"; }
  /** The project whose notes count for a session in `path`: that of the main checkout, where it is a listed one. */
  private homeOf(path: string): Listed | undefined { const all = this.o.projects(), main = mainOf(path); return (main ? all.find((x) => samePath(x.path, main)) : undefined) ?? all.find((x) => samePath(x.path, path)); }

  // ---------------- the work ----------------
  private setting = (): Setting => ({ apad: this.o.apad, store: this.o.store, token: this.o.token(), ...(this.o.state ? { state: this.o.state } : {}), ...(this.o.gh !== undefined ? { gh: this.o.gh } : {}), ...(this.o.git ? { git: this.o.git } : {}) });
  /** One job in a worker of its own. */
  private async once(j: Job): Promise<any> {
    if (this.over) return { ended: true };
    const w = new Worker(this.setting); this.works.set(w, j.do === "look" ? "" : "path" in j ? j.path : `:${j.do}`); try { return await w.ask(j); } finally { w.close(); this.works.delete(w); }
  }
  /** End what is at work in a project's notes folder (`path`; none = in any, and what makes or writes the repository), now, with its git: the round's worker or one of its own. */
  private async endWork(path?: string) { await Promise.all([...this.works].filter(([, p]) => (path === undefined ? p : p === path)).map(([w]) => w.kill())); }
  private take(r: any) { if (r?.main) this.main = r.main; }
  /** Read the projects' folders again (`only`: these). GitHub is asked only who is signed in, and only while off.
   *  `round`: in the round's worker; with `done`, at its end: only the projects it has no newer answer of. */
  private look(only?: Listed[], round?: { w: Worker; done?: Set<string>; main?: boolean }): Promise<void> {
    const go = async () => {
      const done = round?.done, main = !done || !!round?.main, list = (only ?? this.o.projects()).filter((p) => !done?.has(p.path)); if (done && !main && !list.length) return;
      const j: Job = { do: "look", projects: list.map((p) => ({ path: p.path, prev: this.facts[p.path] })), who: !only && !this.s.on && !this.o.safe, main, authors: this.main.authors };
      const token = this.o.token(); let r = round ? await round.w.ask(j) : await this.once(j); if (r.ended && round && this.s.on) r = await this.once(j); // the round's worker is gone, and no turning off ended it
      if (!r.facts) return;
      this.take(r); this.signin = r.signin; this.host = r.host; if (r.account) { this.seenAccount = r.account; this.o.heard?.(token, r.account); }
      this.facts = only || done ? { ...this.facts, ...r.facts } : r.facts; if (!only && !done) this.lookedAt = Date.now(); // after a round the page reads anew as long after its start's look
    };
    const j = (this.looking ?? Promise.resolve()).then(go, go).finally(() => { if (this.looking === j) this.looking = null; }); this.looking = j; return j;
  }
  /** One round: every project that is not stopped, one after the other. One at a time; asked for again meanwhile = once more after it.
   *  `only`: a round for these projects alone (none = only this device's entry and what `main` says), which the page is not told of
   *  and which does not count for the interval; one that is at work already stands for it. */
  round(only?: Listed[]): Promise<void> {
    if (!this.s.on || this.stopping || this.o.safe) return Promise.resolve();
    if (this.round_) { if (!only) { this.again = true; this.clock.sessionEnded = 0; if (this.quiet) { this.quiet = false; this.changed(); } } return this.round_; }
    let whole = !only; this.quiet = !!only; this.again = false;
    const more = () => this.again && this.s.on && !this.stopping;
    const go = async () => { if (only) { await this.oneRound(only); if (!more()) return; whole = true; } do { this.again = false; await this.oneRound(); } while (more()); };
    if (whole) this.clock.sessionEnded = 0; this.tokenThen = this.o.token();
    this.round_ = go().catch((e) => { console.error(`apad: private notes: ${(e as Error).message}`); }).finally(() => { this.round_ = null; this.quiet = false; if (whole) this.clock.ended = this.now(); this.changed(); });
    this.changed(); return this.round_;
  }
  /** a round for a few projects is at work, or a question to GitHub */ private quiet = false;
  /** Is a round at work that the page shows? */
  private get busy() { return !!this.round_ && !this.quiet; }
  /** All in one worker: its start's look, the turns, and at the end a look at the projects whose turn did not already say how they stand. */
  private async oneRound(only?: Listed[]) {
    const mark = flow("notes-round"); let how: How = "failed"; // what came of it
    const set = this.setting(), fresh = () => { const n = new Worker(() => set, mark); /* one sign-in for the whole round: the one its start compares */ this.works.set(n, ""); return (this.worker = n); };
    let w = fresh(), begun = false, main = true; const live = () => this.s.on && !this.stopping, done = new Set<string>(), mine = () => (only ? this.o.projects().filter((p) => only.some((x) => x.path === p.path)) : this.o.projects());
    /** a job in a project's folder; ended by a stop: a new worker goes on with the others */
    const inFolder = async (path: string, j: Job): Promise<any> => { this.works.set(w, path); let r: any; try { r = await w.ask(j); } finally { this.works.set(w, ""); } if (r.ended && live()) { this.works.delete(w); w = fresh(); } return r; };
    try {
      await this.look(only, { w }); if (!live()) return; begun = true;
      if (w.gone) { this.works.delete(w); w = fresh(); }
      // a stop that is kept here only (given before its folder was set up, by an earlier version): marked in the folder
      // too, so that another APAD folder of this computer, or a changed address, does not undo it
      for (const p of mine()) { const f = this.facts[p.path]; if (this.judged(p)?.state !== "out" || f.off || f.attached || !f.has || this.answering.has(p.path)) continue; await inFolder(p.path, { do: "stop", path: p.path }); if (!live()) return; }
      /** the guard, before GitHub is asked for anything: another account stops the round. Not known whose the sign-in is: the engine finds out, and says why it cannot */
      const other = async () => { const m = await this.o.may(); return this.another(m) || m.why === SAFE_WHY; };
      if (await other()) return;
      const yes = () => mine().flatMap((p) => { const j = this.judged(p), f = this.facts[p.path], early = f?.record && !f.has && !f.attached && recordHeld(this.s.recordFrom) && !(j && j.id in this.main.others); return j?.yes && !early ? [{ p, id: j.id }] : []; }); // `early`: only a record to send, and its time has not come
      const stopped = this.stopped(), hold = !!only && this.quick.rests("", this.now()); const asks = this.now(); if (only) this.mainAt = asks;
      mark.step("open"); const open = await this.o.exclusive(() => w.ask({ do: "open", stopped, hold, authors: this.main.authors, name: this.s.name, was: this.heres(), owner: ownerOf(this.s.repo!), projects: yes().map(({ p, id }) => { const f = this.facts[p.path]; return { id, address: f.address, fixed: !!f.attached || id !== f.id }; }) }));
      if (!live() || open.ended || open.failed) { if (open.failed) this.trouble = { kind: "git", text: open.failed }; return; }
      this.take(open); if (open.ok) how = open.sent ? "done" : "same"; main = !open.main; let local = false, same = false;
      if (!open.ok) { this.trouble = open.trouble; if (open.trouble.kind === "account") this.o.heard?.(set.token, open.trouble.text); if (open.trouble.kind === "signin") await this.o.anew?.(); if (open.trouble.kind !== "offline") return; this.quick.silent(this.now(), open.trouble.none); local = true; } // offline: still recorded here
      else { this.trouble = null; if (open.tips) { this.readAt = asks; this.quick.answered(); } if (open.sent) { this.quick.worked(""); this.saidOff(stopped); } else if (!hold) this.quick.failed("", this.now()); }
      for (const { p, id } of yes()) {
        if (!live()) return;
        if (!this.judged(p)?.yes) continue; // stopped since
        if (!local && await other()) return; if (!live()) return;
        this.quick.begun(p.path, this.mark(p.path)); let r: any, lost = 0;
        mark.step("sync"); for (; ; lost++) { // another device was faster: at once again in a round for this project, which asks GitHub anew
          r = await inFolder(p.path, { do: "sync", local, tip: !lost && sameRepo(open.repo, this.s.repo) ? open.tips?.[id] : undefined, path: p.path, id, repo: this.s.repo!, address: this.facts[p.path].address, who: this.o.lives?.() });
          if (!only || lost >= LOST_MAX || local || r.state !== "waiting" || r.trouble || !r.unsent) break;
          if (!live() || !this.judged(p)?.yes || await other() || !live()) return;
        }
        // no answer in the middle of a round that GitHub answered: asked once more, it is either this project's own failure (its notes are not taken), and the others go on, or GitHub's silence
        const t = (r.trouble ?? null) as Trouble | null, again = t?.kind === "offline" && !local ? await inFolder(p.path, { do: "tips", repo: this.s.repo!, owner: ownerOf(this.s.repo!) }) : null, lone = !!again && !again.silent;
        this.quick.ended(p.path, local || (t?.kind === "offline" && !lone) ? null : endedAs(r, lost), this.now()); this.askedFor.set(p.path, asks); if (r.state === "synced") { this.sameAt.set(p.path, this.now()); this.agreed.set(p.path, asks); same = true; }
        if (r.ended) { if (!live()) return; continue; } // a stop ended it: on with the others
        if (r.failed || r.why) { this.result(p.path, id, { why: failedWords(r.why ?? r.failed) }); continue; }
        if (r.moved || r.stopped || r.later) continue; // changed, stopped by another APAD: the look below says so; later = not set up without GitHub
        if (r.facts) { this.facts = { ...this.facts, [p.path]: r.facts }; done.add(p.path); }
        this.took(p.path, id, r, lone); if (r.sent || r.received || r.back || r.wrote) how = "done";
        this.changed();
        if (t && t.kind !== "git" && !lone) { this.trouble = t; if (t.kind !== "offline") return; this.quick.silent(this.now(), again?.none); local = true; }
      }
      if (!local && (!only || same)) { this.s.last = new Date().toISOString(); this.save(); }
    } finally {
      if (this.worker === w) this.worker = null; mark.step("settle");
      try { if (begun && !this.stopping) await (this.s.on ? this.look(only, { w, done, main }) : this.look()); } finally { w.close(); this.works.delete(w); mark.end(how); }
    }
  }
  private heres = () => [...new Set(Object.values(this.facts).filter((f) => f.attached).map((f) => f.here).filter(Boolean))];
  private last(path: string, id: string): Last {
    const was = this.s.results[path]; return was?.id === id ? was : (this.s.results[path] = NONE(id));
  }
  private result(path: string, id: string, r: Partial<Last>) { Object.assign(this.last(path, id), { state: "waiting", unsent: false, held: [], back: 0, why: "", ...r }); this.save(); }
  /** What the engine did in a project's folder. `lone`: what failed is this project's own, not GitHub. */
  private took(path: string, id: string, o: Outcome, lone = false) {
    const now = new Date().toISOString(), t = o.trouble, was = this.last(path, id);
    this.result(path, id, { state: o.state, unsent: o.unsent, since: o.unsent ? (was.unsent && was.since) || new Date(this.quick.waits(path) || this.now()).toISOString() : undefined, held: o.held, heldGone: o.heldGone, back: o.back, why: t && (lone || t.kind === "git") ? failedWords(t.text) : "", ...(o.sent ? { sent: now } : {}), ...(o.received ? { received: now } : {}), ...(o.state === "synced" ? { same: new Date(this.now()).toISOString() } : {}) });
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
    return no(502, r.trouble ? troubleWords(r.trouble, { repo: this.shown().repo ?? (this.shown().account ? `${this.shown().account}/${NOTES_REPO}` : NOTES_REPO), machine: this.machine }).text : r.why ?? `${this.whyNot(r)} Try again in a moment.`);
  }
  /** Why a job of the engine did not end well, where it is no trouble it knows: the system's own words, or that its program ended. */
  private whyNot(r: any): string { const t = String(r.why ?? r.failed ?? "").split("\n")[0].trim().slice(0, 200).replace(/\.$/, ""); return r.why ? `${t}.` : t ? `A step on ${this.machine} failed: ${t}.` : `The program that sets private notes up on ${this.machine} ended before it was done.`; }
  async call(route: string, b: any): Promise<Reply> {
    if (!this.available) return no(404, "not found");
    if (!b || typeof b !== "object") return no(400, "APAD could not read this request.");
    if (route === "on" && b.on === false) return this.turnOff(); // at once: nothing is waited for first
    if (this.o.safe && !(route === "project" && b.sync === false)) return no(409, `${SAFE_WHY}. Put your settings right first (APAD menu → Settings).`);
    if (route === "told") { // a page showed what the notes carry: that is enough. `card`: the user said yes to that very text, so nothing waits. `memory`: it named Claude's memory too
      if (!this.s.on && !this.s.want) return no(409, "Private notes are off.");
      const { recordTold, recordFrom, memory, memoryFrom } = this.s, was = { recordTold, recordFrom, memory, memoryFrom }, named = b.card === true && b.memory === true && ["", "told"].includes(memory); // left out stays left out
      if (recordTold && !named) return this.ok();
      if (named) Object.assign(this.s, { memory: "ok", memoryFrom: 0 }); if (!recordTold) Object.assign(this.s, { recordTold: true, recordFrom: b.card === true ? 0 : Date.now() + RECORD_WAIT });
      try { this.save(); } catch (e) { Object.assign(this.s, was); throw e; }
      if (b.card === true) void this.round(); else void this.look().then(() => this.changed()); // a project with only a record is in the list now, to be stopped there
      return this.ok();
    }
    if (route === "memory") { // "told": a page shows the line, which is enough; "ok", "out": its two answers
      if (!["told", "ok", "out"].includes(b.answer)) return no(400, "Say whether project memory goes with your private notes."); if (!this.s.on) return no(409, "Private notes are off.");
      if (b.answer === "told" && this.s.memory) return this.ok(); const { memory, memoryFrom } = this.s; // told, there is time for a no, as with the record
      Object.assign(this.s, { memory: b.answer, memoryFrom: b.answer === "told" ? Date.now() + RECORD_WAIT : 0 }); try { this.save(); } catch (e) { Object.assign(this.s, { memory, memoryFrom }); throw e; }
      return this.ok();
    }
    const turn = this.turn; if (!this.lookedAt) await this.look(); // a turning off during this look counts
    if (route === "on") return typeof b.on !== "boolean" ? no(400, "Say whether private notes are on or off.") : this.turnOn(b, turn);
    if (!["device", "every", "project", "sync"].includes(route)) return no(404, "not found");
    if (!this.s.on) return no(409, "Private notes are off.");
    if (route === "device") return this.device(b);
    if (route === "every") { if (!EVERY.includes(b.minutes)) return no(400, "Choose never, 5 minutes, 15 minutes or 1 hour."); this.s.every = b.minutes; this.save(); return this.ok(); }
    if (route === "project") return this.answer(b);
    if (this.s.recordFrom || this.s.memoryFrom) { this.s.recordFrom = this.s.memoryFrom = 0; this.save(); } // the user asks for it now
    await Promise.race([this.round(), Bun.sleep(limit(20_000))]); return this.ok(); // a longer one goes on; its end is sent to the page
  }
  private named(b: any): string | Reply { return typeof b.name !== "string" ? no(400, "Give this computer a name.") : nameIssue(b.name) ? no(400, nameIssue(b.name)!) : b.name.trim(); }
  /** `account`: the one the page named ("" = it could name none). Signed in as another one, nothing is made or sent, and
   *  the page shows where the notes would go now. Turned off meanwhile: what waits its turn does not begin. */
  private async turnOn(b: any, turn: number): Promise<Reply> {
    const name = this.named(b), still = () => this.turn === turn; if (typeof name !== "string") return name;
    let token = ""; const r = await this.o.exclusive(async () => !still() ? { ended: true } : (token = this.o.token(), this.once({ do: "name", authors: this.main.authors, name, sameAs: typeof b.sameAs === "string" ? b.sameAs : undefined, was: this.heres(), create: true, owner: typeof b.account === "string" ? b.account : "" }))); this.take(r);
    if (!still()) return no(409, "Private notes were switched off meanwhile.");
    if (r.ok || r.trouble?.kind === "account") this.o.heard?.(token, r.ok ? ownerOf(r.repo) : r.trouble.text);
    if (!r.ok && r.trouble?.kind === "account") return this.otherAccount(r.trouble.text);
    if (!r.ok) { const x = this.failed(r); if (!r.clash) this.wantWhy = { text: r.trouble ? (x.body as any).error : this.whyNot(r), offline: r.trouble?.kind === "offline", kind: r.trouble?.kind }; return x; }
    if (!sameRepo(this.s.repo, r.repo)) this.s.results = {}; // another account: what was sent went to the other one
    for (const [id, a] of Object.entries(this.s.projects)) if (a.answer === "yes" && !sameRepo(a.repo, r.repo)) delete this.s.projects[id]; // a yes for another repository counts no more; what the user stopped stays stopped
    this.wantWhy = null; Object.assign(this.s, { on: true, want: false, declined: false, name, repo: r.repo, account: ownerOf(r.repo) }); this.seenAccount = this.s.account; this.trouble = null; this.save(); this.o.yes(ownerOf(r.repo));
    void this.round(); return this.ok();
  }
  private async otherAccount(login: string): Promise<Reply> {
    if (this.s.on && ownerOf(this.s.repo!).toLowerCase() === login.toLowerCase()) { this.trouble = null; void this.round(); } // back with the account private notes are on for
    else if (this.s.on) this.trouble = { kind: "account", text: login };
    else { this.seenAccount = login; await this.look(); }
    this.changed(); return no(409, `APAD is signed in to GitHub as ${login} now. Read once more where the notes go.`, { account: login });
  }
  /** counts the turnings off: a turning on that began before one ends without a trace */ private turn = 0;
  private async turnOff(): Promise<Reply> { this.turn++; this.wantWhy = null; Object.assign(this.s, { on: false, want: false, declined: true }); this.save(); await this.endRound(); return this.ok(); }
  // ---- the one yes (D138, server/safety.ts) ----
  private wantWhy: { text: string; offline: boolean; kind?: Trouble["kind"] } | null = null; private wantNext = 0; private wanting: Promise<void> | null = null; /** a yes, or another sign-in, came while an earlier one was at work: begun anew after it */ private wantMore = false;
  /** The yes: on as soon as a sign-in is there, with a name for this computer that no other device has. On for another account than
   *  the one it names (`account`; "" = none yet): turned on anew for that one. */
  want(account = "") {
    if (!this.available || (this.s.on && (!account || sameRepo(account, ownerOf(this.s.repo!))))) return; const was = { ...this.s };
    if (this.s.on) void this.worker?.kill(); // the round for the other account
    Object.assign(this.s, { on: false, want: true, declined: false }); try { this.save(); } catch (e) { this.s = was; throw e; }
    this.wantNext = 0; if (this.wanting) this.wantMore = true; else this.wantWhy = null; this.changed(); void this.begin();
  }
  /** The account private notes were turned on for; "" = never. */
  holder(): string { return this.s.repo ? ownerOf(this.s.repo) : ""; }
  /** On, or its yes waits, and the user was not told yet that the record of stages goes with the notes. */
  untold(): boolean { return this.available && !this.o.safe && (this.s.on || this.s.want) && !this.s.recordTold; }
  /** "No thanks", where nothing was ever answered. */
  decline() { if (this.asked().answered) return; this.s.declined = true; try { this.save(); } catch (e) { this.s.declined = false; throw e; } }
  /** `earlier`: they were on before. `settled`: on, and no round is at work. */
  asked(): { on: boolean; want: boolean; answered: boolean; earlier: boolean; settled: boolean; problem?: string; cause?: string; offline?: boolean } {
    const { on, want, repo, declined } = this.s, t = on && this.trouble ? { text: troubleWords(this.trouble, { repo: repo ?? NOTES_REPO, machine: this.machine }).text, offline: this.trouble.kind === "offline", kind: this.trouble.kind } : want ? this.wantWhy : null;
    return { on, want: want && !on, answered: on || want || !!repo || declined, earlier: !!repo, settled: on && !this.busy && (this.clock.ended > 0 || !!this.s.last || !this.s.every), ...(t ? { problem: t.text, ...(t.kind ? { cause: t.kind } : {}), offline: t.offline } : {}) };
  }
  private begin(): Promise<void> {
    if (!this.s.want || this.s.on || this.stopping || this.over || this.o.safe || !signIn(this.o.token(), this.o.gh)) return Promise.resolve();
    if (this.wanting) return this.wanting; const turn = this.turn;
    return this.wanting = (async () => {
      this.wantWhy = null; if (!this.lookedAt) await this.look();
      for (let i = 0; i < 5 && this.s.want && !this.s.on && this.turn === turn; i++) {
        const m = await this.o.may(); if (m.login === undefined) { this.wantWhy = { text: `${m.why}.`, offline: /could not be reached|did not answer in time/.test(m.why) }; break; }
        if (!((await this.turnOn({ name: this.suggest() || freeName(this.main.devices, deviceId(), "Computer"), account: m.login }, turn)).body as any)?.sameAs) break;
      } // a name another device has: now the list is known, and the next one is free
    })().catch((e) => { this.wantWhy = { text: this.whyNot({ failed: (e as Error).message }), offline: false }; console.error(`apad: private notes: ${(e as Error).message}`); })
      .finally(() => { this.wanting = null; this.wantNext = Date.now() + ((this.wantWhy as { offline: boolean } | null)?.offline ? 60_000 : 3600_000); this.changed(); this.o.told?.(); if (this.wantMore) { this.wantMore = false; this.wantWhy = null; this.wantNext = 0; void this.begin(); } });
  }
  /** The projects have their private copies now, and with them an address: their notes can go too. */
  copied() { if (this.s.on) void this.round(); }
  /** End the round at work, and a folder that is being set up, now. Every step of the engine leaves files or commits, so the next one goes on from there. */
  private async endRound() { const r = this.round_, w = this.worker; await Promise.all([w?.kill(), this.endWork()]); await r; }
  /** The guard, for a call that writes to the repository of private notes that are on; null = go on, and the engine compares the account once more. */
  private async held(): Promise<Reply | null> { const m = await this.o.may(); return m.login === undefined && m.now ? this.failed({ trouble: { kind: "account", text: m.now } }) : null; }
  private async device(b: any): Promise<Reply> {
    if (typeof b.remove === "string") {
      if (!this.main.devices.some((d) => d.id === b.remove && d.id !== deviceId())) return no(400, "This computer is not in the list any more.");
      { const x = await this.held(); if (x) return x; }
      const r = await this.o.exclusive(() => this.once({ do: "remove", authors: this.main.authors, id: b.remove, owner: ownerOf(this.s.repo!) })); this.take(r); return r.ok ? this.ok() : this.failed(r);
    }
    const name = this.named(b); if (typeof name !== "string") return name;
    { const x = await this.held(); if (x) return x; }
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
    await this.look([p]); const j = this.judged(p); if (!j || j.state === "cannot") return this.cannot(p, j);
    this.keep(j.id, "no"); const r = await this.once({ do: "stop", path: p.path }); await this.look([p]);
    return r.ok ? this.ok() : no(502, `${p.name} is stopped here, but its folder could not be marked, so another APAD on ${this.machine} may still sync it. Try again.`);
  }
  private async startOne(p: Listed): Promise<Reply> {
    const stops = this.stops.get(p.path), since = () => (!this.s.on ? no(409, "Private notes are off.") : this.stops.get(p.path) !== stops ? no(409, "This project was stopped meanwhile.") : null);
    if (!this.judged(p)?.yes) await this.endWork(p.path); // at most the round marking an earlier stop
    await this.look([p]); const j = this.judged(p); if (!j || j.state === "cannot") return this.cannot(p, j);
    { const x = since(); if (x) return x; }
    if (!j.yes) {
      { const x = await this.held() ?? since(); if (x) return x; }
      const r = await this.once({ do: "attach", path: p.path, id: j.id, repo: this.s.repo!, start: true });
      const x = since(); if (x) { await this.look([p]); this.changed(); return x; } // a stop meanwhile stands
      if (!r.ok) { await this.look([p]); this.changed(); return no(r.why ? 409 : 502, r.why ?? "APAD could not finish this. Try again in a moment."); }
      this.keep(j.id, "yes", this.facts[p.path].address); await this.look([p]);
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
    const every = Number(testSwitch("APAD_TEST_NOTES_TICK_MS")) || 30_000, tick = () => { if (!this.o.safe) this.tick(); this.o.ticked?.(); }, first = setTimeout(tick, 5100), t = setInterval(tick, every); first.unref?.(); t.unref?.(); this.timers = [first, t];
    const step = Number(testSwitch("APAD_TEST_NOTES_STEP_MS") ?? STEP); if (step > 0) { const q = setInterval(() => void this.step(), step); q.unref?.(); this.timers.push(q); } // 0 (tests): no quick sync
  }
  // ---- the quick sync (j) ----
  private quick = new Quick(() => this.s.every * 60_000); private stepping = false; /** ms: when a project was last found the same here and on GitHub */ private sameAt = new Map<string, number>(); /** when `main` was last read for its own sake, and the commit that was for */ private mainAt = -Infinity; private mainFor = "";
  private now = () => this.o.now?.() ?? Date.now();
  private mark(path: string) { return markOf(path, this.s.recordTold && !recordHeld(this.s.recordFrom), this.now(), this.o.lives); }
  /** The projects stopped here (`off`), by id: with several copies of one, when none of them syncs; and of these what the other devices were not
   *  told yet by this APAD folder: a stop, a start. Another folder of this computer writes the same entry, so each tells only what the user did
   *  in it, and never puts back what the other wrote. Only projects that `main` names: a name the user kept from GitHub is not written there. */
  private stopped(): Stopped {
    const of = new Map<string, boolean>(); for (const p of this.o.projects()) { const j = this.judged(p); if (j?.id && j.state !== "cannot" && j.id in this.main.projects) of.set(j.id, (of.get(j.id) ?? true) && j.state === "out"); }
    const off = [...of].filter(([, off]) => off).map(([id]) => id).sort(), said = this.offTold(); return { off, stop: off.filter((id) => !said.includes(id)), start: said.filter((id) => of.get(id) === false) };
  }
  private offTold(): string[] { return this.s.offSaid && sameRepo(this.s.offSaid.repo, this.s.repo) ? this.s.offSaid.off : []; }
  /** `main` has it now. */
  private saidOff(o: Stopped) { if (!o.stop.length && !o.start.length) return; this.s.offSaid = { repo: this.s.repo!, off: [...this.offTold().filter((id) => !o.start.includes(id)), ...o.stop].sort() }; this.save(); }
  /** Is another account signed in than the one private notes are on for? Then that is what stops them. */
  private another(m: May): boolean { const now = m.now ?? m.login ?? ""; if (!now || (m.login && sameRepo(m.login, ownerOf(this.s.repo!)))) return false; this.trouble = { kind: "account", text: now }; return true; }
  /** Only between rounds, after the first one, and while nothing stops them that waits for the user. "Never" switches it off too. */
  private get mayStep() { return this.available && this.s.on && this.s.every > 0 && !this.o.safe && !this.stopping && !this.over && !this.round_ && this.clock.ended > 0 && (!this.trouble || this.trouble.kind === "offline"); }
  /** One step: what changed in a project that is in use is synced once it rests, and GitHub is asked which commit each is at. With nothing in use
   *  no file is looked at and no program started. */
  async step(): Promise<void> {
    if (this.stepping || !this.mayStep) return; const use = this.o.use?.(); if (!use || (!use.page && !use.paths.length)) return; this.stepping = true;
    try {
      const list = this.o.projects().flatMap((p) => { if (!use.page && !use.paths.some((x) => samePath(x, p.path))) return []; const j = this.judged(p), f = this.facts[p.path]; return j ? (j.yes ? [{ p, path: p.path, id: j.id }] : []) : f && !f.address ? [] : [{ p, path: p.path, id: f?.id ?? "" }]; });
      const pause = breath(), go = async (only: Listed[]) => { if (!this.mayStep) return false; /* a session's start began a round meanwhile: what changed waits for the next step */ for (const { path } of only) this.quick.begun(path, this.mark(path)); await this.round(only); return this.mayStep; };
      if (this.quick.looks(this.now())) for (const { path } of list) { this.quick.saw(path, this.mark(path), this.now()); await pause(); }
      if (this.quick.asks(this.now())) {
        const m = await this.o.may(), repo = this.s.repo!, asks = this.now(); if (!this.mayStep || this.another(m)) return;
        const r = m.login !== undefined && sameRepo(m.login, ownerOf(repo)) ? await this.once({ do: "tips", repo, owner: ownerOf(repo) }) : null; if (!this.mayStep) return;
        this.quick.heard(list, r?.none ? "none" : r?.tips ?? null, this.now(), !!this.trouble);
        if (r?.tips) {
          for (const { path, id } of list) if (this.quick.same(path, r.tips[id])) { this.sameAt.set(path, this.now()); this.agreed.set(path, asks); }
          if (this.trouble) return void (await this.round()); // GitHub is back: all that waited goes. The round is a try too: it fails, and the next comes later
          if (r.main && r.main !== this.main.tip && r.main !== this.mainFor) { this.mainFor = r.main; if (!list.some((x) => this.quick.due(x.path, this.now())) && !(await go([]))) return; }
        }
      }
      for (const { p } of list) if (this.quick.due(p.path, this.now()) && !(await go([p]))) return;
      const o = this.stopped(); if ((o.stop.length || o.start.length) && this.now() - this.mainAt >= 60_000 && !this.quick.rests("", this.now())) await go([]); // a stop, or its end: the other devices are told
    } catch (e) { console.error(`apad: private notes: ${(e as Error).message}`); } finally { this.stepping = false; this.changed(); }
  }
  /** Another sign-in counts now: looked at again, and what waited for one goes on. */
  signedIn() {
    if (this.s.on) void this.o.may().then((m) => { if (!this.s.on || this.o.safe) return; if (m.now) { this.trouble = { kind: "account", text: m.now }; this.changed(); return; } this.quick.answered(); if (this.trouble && ["signin", "right", "account"].includes(this.trouble.kind)) void this.round(); }); // another account's: said at once
    else if (this.s.want) { this.wantNext = 0; if (this.wanting) this.wantMore = true; void this.begin(); } else void this.look().then(() => this.changed());
  }
  sessionEnded(id = "") { this.clock.sessionEnded ||= this.now(); const s = this.begins.get(id); if (s) { this.begins.delete(id); try { rmSync(s.file, { force: true }); } catch {} } }
  // ---- a session waits for its state (k) ----
  private begins = new Map<string, Begun>(); /** ms: when the round asked GitHub that had this project's last turn */ private askedFor = new Map<string, number>(); /** the same of the last question that found it the same here and there */ private agreed = new Map<string, number>(); /** ms: when the round asked that last read `main` */ private readAt = -Infinity;
  /** A session started: its project is synced now, and its hook is told how that went (server/notes-start.ts). Until the session ends the
   *  file follows what is known, for a /clear. A round at work may have asked GitHub before this start: then one more follows it, for the
   *  projects of all the starts that wait. */
  async starts(id: string, path: string, file: string): Promise<void> {
    const p = this.homeOf(path); if (!p) { try { writeAtomic(file, NOTHING); } catch {} return; } const since = this.now(), s: Begun = { file, path: p.path, from: Date.now(), since, done: false, tried: false, said: "" }; this.begins.set(id, s); this.say(s);
    try {
      let own = false; while (this.maySync && !s.tried && !this.answered(s) && this.begins.get(id) === s) {
        if (this.round_) { await this.round_; continue; }
        const wait = [...this.begins.values()].filter((b) => !b.done && !b.tried && !this.answered(b)); own = true; for (const b of wait) b.tried = true;
        await this.round(this.o.projects().filter((x) => wait.some((b) => b.path === x.path)));
      }
      if (s.tried && !own) await this.round_; // one that another start began for it too
    } catch (e) { console.error(`apad: private notes: ${(e as Error).message}`); }
    s.done = true; if (this.begins.get(id) === s) this.say(s);
  }
  /** What a step may not do, a session's start does not either; but it asks at once after a failure that may be over. */
  private get maySync() { return this.available && this.s.on && this.s.every > 0 && !this.o.safe && !this.stopping && !this.over && (!this.trouble || this.trouble.kind === "offline"); }
  /** Was GitHub asked after this start, and is that over: its project's turn, or `main` read, which says that no device has notes of it? */
  private answered(s: Begun): boolean { return (this.askedFor.get(s.path) ?? -Infinity) >= s.since || (this.readAt >= s.since && this.none(s.path)); }
  private none(path: string): boolean { const p = this.o.projects().find((x) => x.path === path); return !!p && !!this.facts[path] && !this.judged(p); }
  private say(s: Begun) {
    const p = this.o.projects().find((x) => x.path === s.path), f = p && this.facts[p.path], j = p && f ? this.judged(p) : null, was = p && this.s.results[p.path], r = f && was?.id !== j?.id ? undefined : was; // no look yet: what was kept
    if (!s.done && this.answered(s)) s.done = true; // its turn is over, the round may go on with others
    try {
      if (!p || !this.s.on || (j && !j.yes) || (f && !j && this.readAt >= s.since)) { if (s.said !== NOTHING) { writeAtomic(s.file, NOTHING); s.said = NOTHING; } return; } // stopped or off since, or no device has notes of it: nothing is said
      const same = Math.max(this.sameAt.get(p.path) ?? 0, Date.parse(r?.same ?? "") || 0), t = this.trouble?.kind ?? (this.quick.unheard ? "offline" : "");
      const why: Why | "" = this.o.safe ? "safe" : !this.s.every ? "never" : t ? t : !r ? (!s.done ? "late" : f?.has || f?.record ? "unsent" : "failed") : r.held.length ? "held" : r.state === "held" ? "moving" : r.state === "busy" ? "busy" : r.why ? "failed" : r.unsent || this.waits(p.path, r) ? "unsent" : r.state === "synced" && (this.agreed.get(p.path) ?? -Infinity) >= s.since ? "" : s.done ? "failed" : "late"; // "" = the same as on GitHub: only of a question asked after the start
      const said: Said = { v: 1, from: s.from, done: s.done, folder: join(p.path, "agent", "private"), same: Math.floor(same / 60_000) * 60_000, why }, text = JSON.stringify(said);
      if (text !== s.said) { writeAtomic(s.file, text); s.said = text; }
    } catch (e) { console.error(`apad: private notes: ${(e as Error).message}`); }
  }
  private tick() {
    if (this.s.want && !this.s.on) { if (this.o.token() !== this.tokenThen) { this.tokenThen = this.o.token(); this.wantNext = 0; } if (Date.now() >= this.wantNext) void this.begin(); return; }
    if (this.o.token() !== this.tokenThen && this.trouble) { this.tokenThen = this.o.token(); if (["signin", "right", "account"].includes(this.trouble.kind)) { if (this.s.every) void this.round(); return; } } // another sign-in: no waiting
    if (due({ on: this.s.on, every: this.s.every, running: !!this.round_, trouble: this.trouble?.kind ?? null, ...this.clock }, this.now())) void this.round();
  }
  /** The server stops: no further project is begun; the one at work may finish, `end()` ends it. */
  async stop() { this.stopping = true; for (const t of this.timers) clearTimeout(t); await this.round_; }
  async end() { this.over = true; await Promise.all([...this.works.keys()].map((w) => w.kill())); }
  resume() { this.stopping = this.over = false; this.start(); }
}
