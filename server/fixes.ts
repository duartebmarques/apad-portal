// "Fix it": the one way in which a press solves a problem that APAD names. A table holds the kinds; a press looks at the facts anew,
// words them for a session and starts it, or shows the one that is at it already. The page sends only the kind and the folder, never the
// words. A state that names a problem carries `fix`: the id of its kind, which is also what its session is told by (`workTask`). The
// problem is gone when the module that found it finds nothing more, never because a session says so.
import { BOARD_FIX, CHECKS_FIX, checksName, checksNote, fixBoard, fixChecks, fixFolder, fixGit, fixHistory, fixLook, fixNotes, fixNotesOut, fixRulesFile, fixTest, fixTwo, GIT_FIX, HISTORY_FIX, LOOK_FIX, lookNote, NOTES_FIX, NOTES_FOLDER, NOTES_OUT, RULES_FIX, SETTINGS_FIX, STAMP_FIX, TEST_FIX, TWO_FIX, fixSettings, fixStamp, type BoardFacts, type ChecksFacts, type FolderFacts, type GitFacts, type HistoryFacts, type LookFacts, type NotesOutFacts, type Others, type RulesFacts, type SettingsFacts, type StampFacts, type TestFacts, type TwoFacts } from "./say";
import type { NotesPortal } from "./notes-portal";
import type { Given, Meta, Session, SessionManager } from "./sessions";
import type { Masked } from "./masked";
import { samePath } from "./paths";
import { stepName } from "./problem";
import { flow, type Flow } from "./recorder";

export interface Place { path: string; name: string }
export interface Kind<F = any> {
  /** `apad:…`: no file can have it as its name on every system, so no task of a project is called so */
  id: string;
  /** the session's name: the title of its problem's block, in short */
  label: string | ((f: F) => string);
  /** what the page says above its new session, in place of its own words for all kinds */
  note?(f: F): string;
  /** where the session works; null = no such folder in the user's list */
  place(at: string | null): Place | null;
  /** the facts of this moment; null = nothing to solve. Refuses with an error that has a `status` */
  look(p: Place): Promise<F | null>;
  /** the first message (server/say.ts, at most SAY_MAX); `o`: the other sessions APAD knows of in this folder */
  say(f: F, o: Others): string;
  /** Claude Code itself asks before each step, whatever the user's mode is: for what rewrites or could show what cannot be had back. The words say why, for the page to show before the press */
  asks?: string;
  /** in no project: its session runs in APAD's work folder, as a special one of its own (mode `fix`), with these options of Claude Code */
  options?: string[];
  /** no session can solve it: APAD does it by itself and tells what; null = a session can, "" = nothing left */
  own?(f: F): Promise<string | null>;
  /** right before its session starts, nothing awaited: what the session needs beside the facts, which may get more */
  prepare?(p: Place, f: F): { facts: F; given: Given };
  /** the session starts once more, with the message it had: what `prepare` made is there again. Refuses with an error */
  again?(p: Place, g: Given): void;
  /** a session is over, or could not start: what `prepare` made for it goes, unless one of `left`, those still running there, needs it */
  over?(p: Place, g: Given, left: Given[]): void;
  /** a session was started with these facts */
  told?(p: Place, f: F): void;
  /** its session ended a turn (`turn`) or itself: look anew and give the page the state */
  after?(p: Place, turn: boolean): void;
}
/** Where a kind gets its facts, and who looks anew after its session. */
interface Source<F> { look: (path: string) => Promise<F | null>; after: (path: string) => void }
export interface Parts { notes: Pick<NotesPortal, "home" | "problems" | "mending" | "solved" | "leftOut" | "folder" | "lookAgain">; /** a project of the user's list */ project: (at: string) => Place | null; git: Source<GitFacts>; test: Source<TestFacts>; history: Source<Omit<HistoryFacts, "place">> & { place: (path: string, was?: string) => string; over: (path: string) => void }; board: Source<BoardFacts>; two: Source<TwoFacts>; rules: Source<RulesFacts>; checks: Source<ChecksFacts>; /** how the checks stand, where a person wants it looked at */ look: Source<LookFacts>; stamp: Source<StampFacts>; claude: { work: () => string; look: () => Promise<SettingsFacts | null>; own: () => Promise<string | null>; after: () => void; twin: (file: string) => Masked & { state: string }; again: (m: Masked) => void; untwin: (m: Masked) => void } }
/** Without it a session runs in the mode the user has, which can be one that asks nothing. */
const ASKS = ["--permission-mode", "default"];
type NotesFacts = NonNullable<Awaited<ReturnType<NotesPortal["problems"]>>>;
const OFTEN = "Claude Code will ask you often in that session, before each step,";
/** The short titles of what `apad:git`, the notes and the rules files can stand for, as their blocks name it. */
const gitName = (f: GitFacts) => `Fix: ${f.unread ? "history cannot be read" : f.op ? stepName(f.op) : f.conflicts.length ? "two versions not put together" : (f.ahead && f.behind) || f.theirs ? "changed here and elsewhere" : f.behind ? "newer version cannot come in" : f.loose ? "an earlier state is shown" : f.held.length ? "rules update not undone" : "project history"}`;
const notesName = (f: NotesFacts) => (f.wrong.failed || f.wrong.held.length ? "Fix: notes do not sync" : "Fix: files not sent");
const rulesName = (f: RulesFacts) => ({ encoding: "Fix: rules file cannot be read", read: "Fix: rules file cannot be read", folder: "Fix: rules file is missing", big: "Fix: rules file is too large", write: "Fix: rules files cannot be changed" })[f.what];
/** A problem of a project. Nothing left: whoever still shows it looks anew too. */
const ofProject = <F>(d: Parts, id: string, label: Kind<F>["label"], of: Source<F>, say: Kind<F>["say"], more: Partial<Kind<F>> = {}): Kind<F> => ({ id, label, say, ...more, place: (at) => (at === null ? null : d.project(at)),
  look: async (p) => { const f = await of.look(p.path); if (!f) of.after(p.path); return f; }, after: (p) => of.after(p.path) });
export const kinds = (d: Parts): Kind[] => [
  { id: NOTES_FIX, label: notesName, place: (at) => (at === null ? null : d.notes.home(at)), look: (p) => d.notes.problems(p), say: (f) => fixNotes(f.wrong), told: (p, f) => d.notes.mending(p.path, f), after: (p, turn) => d.notes.solved(p.path, turn) } satisfies Kind<NotesFacts>,
  { id: NOTES_OUT, label: "Sync some of the private notes left out", place: (at) => (at === null ? null : d.notes.home(at)), look: (p) => d.notes.leftOut(p), say: fixNotesOut, after: (p) => d.notes.lookAgain(p.path) } satisfies Kind<NotesOutFacts>,
  { id: NOTES_FOLDER, label: "Fix: notes do not sync", place: (at) => (at === null ? null : d.notes.home(at)), look: (p) => d.notes.folder(p), say: fixFolder, after: (p) => d.notes.lookAgain(p.path) } satisfies Kind<FolderFacts>,
  ofProject(d, GIT_FIX, gitName, d.git, fixGit),
  ofProject(d, TEST_FIX, "Fix: the project's test fails", d.test, fixTest),
  ofProject<HistoryFacts>(d, HISTORY_FIX, "Fix: private copy not sent", d.history as Source<HistoryFacts>, fixHistory, { asks: `${OFTEN} because it changes the project's whole history, which cannot be undone without the safety copy.`,
    prepare: (p, f) => { const place = d.history.place(p.path); return { facts: { ...f, place }, given: { safety: place } }; }, again: (p, g) => { if (g.safety) d.history.place(p.path, g.safety); }, over: (p, _g, left) => { if (!left.length) d.history.over(p.path); } }),
  ofProject(d, BOARD_FIX, "Fix: work that cannot be shown", d.board, fixBoard),
  ofProject(d, TWO_FIX, "Fix: changed on two devices", d.two, fixTwo),
  ofProject(d, RULES_FIX, rulesName, d.rules, fixRulesFile),
  ofProject(d, CHECKS_FIX, checksName, d.checks, fixChecks, { note: checksNote }),
  ofProject(d, LOOK_FIX, "Look at the safety checks", d.look, fixLook, { note: lookNote }),
  ofProject(d, STAMP_FIX, "Fix: could not be set up", d.stamp, fixStamp),
  // without the user's own settings Claude Code does not stop at its question about them; and it asks before each step, as their file can hold keys
  { id: SETTINGS_FIX, label: "Fix: Claude Code's settings file", place: (at) => (at === null ? { path: d.claude.work(), name: "Fix: Claude Code's settings file" } : null), look: async () => { const f = await d.claude.look(); if (!f) d.claude.after(); return f; }, say: fixSettings, asks: `${OFTEN} because the settings file can hold passwords and keys.`,
    prepare: (_p, f) => { const given: Given = { closed: f.file }; if (f.what !== "json") return { facts: f, given }; const { state, ...twin } = d.claude.twin(f.file); return { facts: { ...f, twin: { folder: twin.folder, state } }, given: { ...given, twin } }; },
    again: (_p, g) => { if (g.twin) d.claude.again(g.twin); }, over: (_p, g, left) => { if (g.twin && !left.some((x) => x.twin?.id === g.twin!.id)) d.claude.untwin(g.twin); },
    options: ["--setting-sources", "project,local"], own: () => d.claude.own(), after: () => d.claude.after() } satisfies Kind<SettingsFacts>,
];

interface Deps {
  kinds: Kind[]; sessions: Pick<SessionManager, "create" | "special" | "others"> & { sessions: ReadonlyMap<string, Session> }; safe: boolean;
  /** what looks like a key, or is a saved one, taken out of a message */ hide: (t: string) => string;
  /** what goes before a session starts in a project (its rules files, D124) */ ready: (p: Place) => Promise<unknown>;
}
const placeOf = (m: Meta): Place => ({ path: m.path, name: m.name ?? "" });
interface Reply { status: number; body: any }
const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });

export class Fixes {
  private byId: Map<string, Kind>;
  constructor(private d: Deps) { this.byId = new Map(d.kinds.map((k) => [k.id, k])); }
  /** What the session is told of these facts. */
  message(k: Kind, f: unknown, o: Others): string { return this.d.hide(k.say(f, o)); }
  /** The newest session that solves this there. */
  private at(id: string, path: string): Session | undefined {
    return [...this.d.sessions.sessions.values()].filter((s) => s.running && s.meta.workTask === id && samePath(s.meta.path, path)).reduce<Session | undefined>((a, s) => (a && a.meta.startedAt > s.meta.startedAt ? a : s), undefined);
  }
  /** What was made for this session goes, unless another one there needs it. */
  private clear(k: Kind, p: Place, g: Given | undefined) { k.over?.(p, g ?? {}, [...this.d.sessions.sessions.values()].filter((s) => s.running && s.meta.workTask === k.id && samePath(s.meta.path, p.path)).map((s) => s.meta.given ?? {})); }
  /** The session a press shows; `again` = the one the page saw: with its turn over it is done with, and a new one is told of what is left. One that has not reported its first turn yet has only begun, unless its Claude Code reports none. */
  private shown(id: string, path: string, again?: string): Session | undefined {
    const s = this.at(id, path), over = !!s && (s.turn ? s.turn.s !== "work" && s.turn.s !== "ask" : !s.turns); return over && s!.id === again ? undefined : s;
  }
  /** POST /api/fix {kind, project?, again?, cols?, rows?} */
  async press(b: any): Promise<Reply> { const fixFlow = flow("fix"); try { const r = await this.pressed(b, fixFlow); fixFlow.end(r.status < 300 ? "done" : "same"); return r; } finally { fixFlow.end("failed"); } }
  private async pressed(b: any, fixFlow: Flow): Promise<Reply> {
    if (!b || typeof b !== "object") return no(400, "APAD could not read this request.");
    const k = typeof b.kind === "string" ? this.byId.get(b.kind) : undefined; if (!k) return no(400, "kind must name a problem that APAD can solve.");
    for (const x of ["project", "again"]) if (b[x] != null && typeof b[x] !== "string") return no(400, `${x} must be a string`);
    if (this.d.safe) return no(409, "APAD runs in safe mode. Put your settings right first (APAD menu → Settings).");
    const p = k.place(b.project ?? null); if (!p) return k.options ? no(400, "This problem belongs to no project.") : no(403, "This folder is not one of the projects in your projects folders (APAD menu → Settings).");
    const seen = this.shown(k.id, p.path, b.again); if (seen) return { status: 200, body: { session: seen.info(), created: false } };
    const solved = no(409, "This is solved already.", { solved: true }); if (!k.options) await this.d.ready(p); const f = await k.look(p); if (!f) return solved;
    fixFlow.step("solve"); const did = await k.own?.(f) ?? null; if (did !== null) { k.after?.(p, false); return did ? { status: 200, body: { done: did } } : solved; }
    // nothing is awaited from here to the start: two pages that press at once get one session
    const there = this.shown(k.id, p.path, b.again); if (there) return { status: 200, body: { session: there.info(), created: false } };
    fixFlow.step("start"); const extra = k.asks ? ASKS : [], made = k.prepare?.(p, f), told = made?.facts ?? f, given: Given | undefined = made || k.asks ? { ...made?.given, ...(k.asks ? { asks: true } : {}) } : undefined; const label = typeof k.label === "string" ? k.label : k.label(told); let s: Session;
    try { const say = this.message(k, told, this.d.sessions.others(p.path));
      s = k.options ? this.d.sessions.special("fix", p.path, label, [say, "@SETTINGS", "--session-id", "@SESSION_ID", ...k.options, ...extra], b.cols, b.rows, k.id, given)[0] : this.d.sessions.create({ path: p.path, name: p.name, cols: b.cols, rows: b.rows, mode: "new", label, say, extra, workTask: k.id, given });
    } catch (e) { this.clear(k, p, given); throw e; }
    k.told?.(p, told); return { status: 201, body: { session: s.info(), created: true, ...(k.note && { note: k.note(told) }) } };
  }
  /** A session ended a turn (`turn`), or itself. */
  ended(s: Session, turn: boolean) { const k = this.kindOf(s.meta), p = placeOf(s.meta); if (k && !turn) this.clear(k, p, s.meta.given); k?.after?.(p, turn); }
  /** Its session starts once more (SessionManager.give), or could not (take). */
  give(m: Meta) { this.kindOf(m)?.again?.(placeOf(m), m.given ?? {}); }
  take(m: Meta) { const k = this.kindOf(m); if (k) this.clear(k, placeOf(m), m.given); }
  private kindOf(m: Meta) { return this.byId.get(m.workTask ?? ""); }
  /** Which kinds have Claude Code ask before each command, and why: the page says it before the press. */
  asks(): Record<string, string> { return Object.fromEntries(this.d.kinds.flatMap((k) => (k.asks ? [[k.id, k.asks]] : []))); }
}
