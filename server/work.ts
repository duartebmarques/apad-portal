// D139 (b) to (d): what a project's work is, for the portal's Work page: what waits for the user, what is in progress, what
// is planned and what was finished lately. Read only, from the project's own files (agent/tasks/*.md, agent/ideas/BACKLOG.md, or
// the same in its private notes: `lookUp` in server/place.ts),
// its main branch and the sessions the caller knows. The project may come from anybody: its files are data, read only when
// they are regular files that no link leads out to; every text is one line, bounded, with what looks like a key hidden; the
// page shows it as text, never as HTML. How far each task is comes from the record of its stages (server/workrecord.ts); a task
// without one says "not recorded", never "passed".
import { lstatSync, readdirSync, type Stats } from "node:fs";
import { dirname, join } from "node:path";
import { inFolder, repoGuard } from "./gitsafe";
import { gitEnv } from "./integrate";
import { readSmallFile, run } from "./os";
import { key, plainText, real, samePath } from "./paths";
import { deviceId } from "./notes-devices";
import { SECOND } from "./notes-start";
import { commonDir, copiesOf, findGitDir, itself, lookUp, parseOpen } from "./place";
import { mainBranch } from "./projects";
import { hideName, hider, savedForms, type Mask } from "./hide";
import { BOARD_FIX, TWO_FIX, type TwoFacts } from "./say";
import { limit } from "./testswitch";
import type { TurnState, TurnWhat } from "./turnmark";
import { ASKS, bareTitle, breath, COLOUR, current, cut, FIXES, headingOf, joinRecords, LINES_MAX, look, nextOf, parseLive, parseRecord, RECORD_MAX, returns, sentenceOf, type Alive, type Away, type Live, type Rec, type Station, type Visit } from "./workrecord";
import { flow, type Flow, type How } from "./recorder";

export interface Card {
  kind: "task" | "session" | "idea" | "commit";
  /** a task: its file's name without `.md`; a session: APAD's id, null = not started here; a commit: its id; an idea: null */
  id: string | null;
  title: string;
  /** one sentence: where it is, or what is needed */
  text: string;
  /** what the task is for, what an idea brings */
  more: string | null;
  /** a task: "running" = a step of it runs now, "working" = the session opened to answer it works on that answer, "stopped" = its last step broke off, "progress" = begun, between two steps or not
   *  recorded, "off" = taken off the list; a session: "working", or "open" = it does nothing now, or does not say */
  state: "waiting" | "progress" | "running" | "stopped" | "working" | "open" | "planned" | "done" | "off";
  /** ms: when it was last noted, began (a session's present state) or was finished; null = not known. `day`: only the day is known */
  at: number | null; day: boolean;
  /** `at` is only the time of its file: a task marked done that says no day */ byFile?: true;
  /** a task: the first 12 digits of the SHA-256 of its file, which name it where its file's name must not be said */ sum?: string;
  /** the session one tap opens; of a task that waits, the one opened from this page to answer it */
  session: string | null;
  /** a finished task: Claude Code's id of the session that belongs to it, whose conversation is still there (it may be open now) */ conv?: string;
  /** an idea: its line in ideas/BACKLOG.md, from 1 on; `sum` is then that of this line, without its line break */ line?: number;
  /** an idea: whose wish it is */
  by: "user" | "claude" | null;
  /** how many steps of a task are recorded; null = not recorded */
  steps: number | null;
  /** a task that waits only because smaller ones of it do: the first NEEDS_MAX of these, and how many there are */
  below?: Need[]; belowCount?: number;
  /** a task changed on two devices: its other versions, beside the one that has its name */ versions?: Version[];
}
/** Another version of a task, `x (from Pocket).md` beside `x.md`; both stay until somebody joins them. `id`: its file's name without `.md`. `device`: whose it is, as
 *  its name says. `state`: what its own file says, null = it could not be read. `needs`: what it asks of the user. `differs`: the
 *  two files do not say the same state: `here` that of the one with the task's name, `there` this one's; null where one could not be read. */
export interface Version { id: string; device: string; state: Says | null; needs: string | null; differs: { here: Says | null; there: Says | null } | null }
type Says = Task["own"] | "waiting";
/** A smaller task that waits for the user, with its question and the session opened to answer it. */
export interface Need { id: string; title: string; text: string; session: string | null; sum?: string }
export interface Board {
  /** the page's first line */
  line: string;
  /** nothing at all to show: only `line` */
  empty: boolean;
  /** the project keeps task files or a list of plans, also when nothing in them shows here */ noted: boolean;
  /** what waits for the user: no stage of the work, so each card here is also in its own group below, there too with the state "waiting" */
  waiting: Card[];
  /** the groups, in the order of the work */
  planned: Card[]; progress: Card[]; done: Card[];
  /** what could not be read, a plain line each; `left`: nothing is wrong with it, there is only too much to show */
  notes: { title: string | null; text: string; left?: true; /** a problem a press solves: its kind (server/fixes.ts) */ fix?: string }[];
}
/** One task's path (D139 d). `id` of a smaller part that is a section of its file: `<task>#<number>`. */
export interface Path {
  /** older steps than those in `visits` were there: what these add up to is not all of it */ cut?: true;
  id: string; title: string; text: string; state: Card["state"]; more: string | null; session: string | null; /** as of a card */ sum?: string;
  part: { id: string; title: string } | null; parts: { id: string; title: string; state: Card["state"]; text: string; session: string | null; sum?: string; below?: Need[]; belowCount?: number }[];
  /** the smaller tasks that wait for the user, however deep: the first NEEDS_MAX, and how many there are */ below: Need[]; belowCount: number;
  visits: { at: number; station: Station; role: string; result: Visit["result"]; why: string | null; minutes: number | null; waited: number | null; /** it runs, without a sign for 15 minutes; `sign`: when it gave its last one, `session`: the open one it runs in */ quiet?: true; sign?: number; session?: string | null; /** the other device it ran or runs on; of a step without an end also another copy of the project on this one */ on?: string }[];
  /** null = no step is recorded and nothing waits; "waiting" also between two steps: only `state` says that it waits for the user */
  now: { station: Station | null; state: "running" | "waiting" | "stopped" | "done" | /** its last step has no end that is recorded: it may still be worked on */ "unknown"; since: number | null; /** it runs, without a sign for 15 minutes; `sign`: when it gave its last one */ quiet?: true; sign?: number; /** `since` is only the time of its file */ byFile?: true; /** as of a visit */ on?: string; /** between two steps: what comes then, where that is known */ next?: Station } | null;
  /** the stations its last change needs; null = not recorded */
  due: Station[] | null;
  tries: number; notes: Board["notes"]; /** as of a card */ versions?: Version[];
}
/** Who works in a project: its open sessions, the Claude Code sessions that live on this computer, and whether these are all. */
export interface Who { open: Open[]; alive: Alive[]; sure: boolean; /** the sessions of APAD's list that were opened for a task, newest first: Claude Code's id of each */ by?: { task: string; sid: string }[] }
/** A session of this project that is open now; `id` null = not started in this APAD; `sid`: Claude Code's id of it. */
export interface Open { sid?: string | null; id: string | null; title: string; startedAt: number | null; turn: { s: TurnState; at: number; what?: TurnWhat | null } | null; /** the task of the page it was opened for */ task?: string | null }

const TASKS = "agent/tasks", FILE_MAX = 256 * 1024, TASKS_MAX = 200, NAMES_MAX = 2000, IDEAS_MAX = 200, LATELY = 10, GIT_RETRY = 60e3, WALK = 5000, PARTS_MAX = 100, NEEDS_MAX = 20, DAY = 24 * 3600e3;
const HEAD = 90, UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** The first word with a capital, unless it is a name of its own kind (`iPhone`, `v1.2`, `web/app.js`). */
const sentence = (t: string) => (/^\p{Ll}+(?=[\s,:;]|$)/u.test(t) ? t[0].toUpperCase() + t.slice(1) : t);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** `head`: its title as the file has it, only to compare with another file's; never shown. `own`: what its State says. */
export interface Task { head: string; title: string; goal: string; state: string; own: "done" | "off" | "progress" | "planned"; needs: string; at: number | null; day: boolean; /** its sections `Step <n>:` */ steps: { n: number; title: string }[]; /** the task it is a part of */ part: string }
/** A task file: its title, a few `Key: text` lines, and the newest date in its log; its texts through `hide`. A line can be as
 *  long as the file: a pattern that can fail after a run of blanks or marks sees 300 characters of it at most (its work grows
 *  with the square of them), and one for the whole line ends in `(.*)$` with the flag `s`, which cannot fail. */
export function parseTask(text: string, hide: Mask = (t) => t): Task {
  const head = headingOf(text), t: Task = { head: cut(head), title: bareTitle(hide(head)), goal: "", state: "", own: "planned", needs: "", at: null, day: false, steps: [], part: "" }; let fence = false, log = false;
  for (const l of text.replace(/^\ufeff/, "").split(/\r\n|\n|\r/)) {
    if (/^\s{0,3}(```|~~~)/.test(l)) { fence = !fence; continue; }
    if (fence) continue;
    const h = /^#{1,6}\s+(.*)$/s.exec(l); if (h) { const s = /^step\s+(\d{1,4})\b/i.exec(h[1]); if (s && Number(s[1]) && t.steps.length < PARTS_MAX && !t.steps.some((x) => x.n === Number(s[1]))) t.steps.push({ n: Number(s[1]), title: hide(h[1]).replace(/^step\s+\d+\s*[:.—–-]*\s*/i, "") }); log = /^log\b/i.test(h[1]); continue; }
    const k = /^(?:[-*]\s+)?\*{0,2}(Goal|State|Needs you|Part of|Log)\*{0,2}:\*{0,2}(.*)$/is.exec(l);
    if (k) { const w = k[1].toLowerCase(), v = k[2].trim(); if (w === "log") log = true; else if (w === "goal") t.goal ||= hide(v); else if (w === "state") t.state ||= cut(v.replace(/\s+/g, " ")); else if (w === "part of") t.part ||= cut(v).replace(/^[`"']+|[`"'.]+$/g, "").replace(/^.*[\\/]/, "").replace(/\.md$/i, ""); else t.needs ||= hide(v); continue; }
    const d = log && /^\s*[-*]\s+(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?(?!\d)/.exec(l); if (!d) continue;
    const [y, m, dd, hh, mm] = d.slice(1).map((x) => Number(x ?? 0)), at = new Date(y, m - 1, dd, hh, mm);
    if (at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === dd && hh < 24 && mm < 60 && at.getTime() >= (t.at ?? -Infinity)) { t.at = at.getTime(); t.day = !d[4]; }
  }
  t.own = ownState(t); return t;
}
const DONE = /^(done|finished|completed?|closed)[\s.,;:!()—–-]*((on|in|since|at)?\s*\d{4}-\d\d-\d\d([ T]\d\d:\d\d(:\d\d)?Z?)?[\s.,;:!()—–-]*)?$/i;
/** Where a task's own lines put it: what it needs from the user comes first. */
export const stateOf = (t: Task): Task["own"] | "waiting" => (t.needs && !/^(no|none|nothing|-|—)\.?$/i.test(t.needs) ? "waiting" : t.own);
/** Done is only a State that says nothing else but its date: "done, not merged yet" and "Done: no" are not. */
function ownState(t: Task): Task["own"] {
  const s = t.state.replace(/[*_`]/g, "").trim();
  if (DONE.test(s)) return "done";
  if (/^(withdrawn|dropped|cancell?ed|rejected|abandoned)\b/i.test(s)) return "off";
  return t.at !== null || !/^($|open|planned|todo|to do|new|not started)\W*$/i.test(s) ? "progress" : "planned";
}
/** A plan of one long line: its first words as the title, to the first colon, semicolon, bracket or full stop, and what follows; a line with none of
 *  these early on is cut at a word, and then the rest is the whole line. */
export function headOf(text: string): [string, string] {
  if (text.length <= HEAD) return [text, ""];
  const at = /[:;.](?= )| (?=\()/g; for (let m; (m = at.exec(text)) && m.index <= HEAD; ) if (m.index >= 12) return [text.slice(0, m.index), text.slice(m.index + 1).trim()];
  const s = text.slice(0, HEAD), w = s.lastIndexOf(" "); return [`${(w > 12 ? s.slice(0, w) : s.replace(/[\ud800-\udbff]$/, "")).replace(/[\s,]+$/, "")}…`, text];
}
export interface Idea { text: string; more: string; by: "user" | "claude"; task: string | null; /** its line in the file, from 1 on */ line: number; sum: string }
/** The first 12 digits of the SHA-256, which name a text of the project where its own words must not be said. */
const sumOf = (x: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(x).digest("hex").slice(0, 12);
/** The open lines of a backlog: `- [todo] [asked|idea] <idea> — <what it brings>`. A line without the second mark counts as asked. Each whole line through `hide`, without its mark for a task: the mark is no part of what is said. */
export function parseBacklog(text: string, hide: Mask = (t) => t): Idea[] {
  const out: Idea[] = [];
  for (const [i, l] of text.replace(/^\ufeff/, "").split(/\r\n|\n|\r/).entries()) {
    const m = /^[-*]\s+\[todo\]\s*(?:\[(asked|idea)\]\s*)?(.*)$/is.exec(l); if (!m) continue;
    const TASK = /\(task:([^()]{1,200})\)/i, task = TASK.exec(m[2]), t = hide(m[2].replace(TASK, " ")).trim(), dash = t.lastIndexOf(" — ");
    if (t) out.push({ text: dash > 0 ? t.slice(0, dash) : t, more: dash > 0 ? t.slice(dash + 3) : "", by: m[1]?.toLowerCase() === "idea" ? "claude" : "user", task: task?.[1].trim().replace(/\.md$/i, "") ?? null, line: i + 1, sum: sumOf(l) });
  }
  return out;
}

/** `task` null = its last text could not be read. `seen`: the commits looked through for `removed`, newest first, and when each was made; none after a failure. */
interface Git { commits: { id: string; at: number; title: string }[]; removed: { name: string; at: number; commit: string; task: Task | null }[]; seen: Map<string, number>; failed: boolean }
/** A commit a builder handed back that is not on the main branch itself. `files`: what it changed, null = not known; `on`: the commit
 *  that brought the same there, "" = none; `looked`: the answer of git it was looked for in. */
interface Landed { files: string[] | null; on: string; looked: Git }
/** `sum`: the first 12 digits of the SHA-256 of its bytes; `time`: when it was changed */
type Read<T> = { mark: string; got: T | null; why: string; sum?: string; time?: number };
/** Another device's copies of this project's records (server/place.ts): its folder, the device, and the runs it said were open, and had stopped. */
interface Copy { id: string; at: string; device: string; runs: Map<string, number>; stopped: Map<string, number>; /** the device in words */ on: string; /** another clone on this computer */ here: boolean }
/** The record of a task. `far`: the runs that only copies name, and the ids of these; `why` can stand beside `got`: a copy that could not be read. */
type ReadRec = Read<Rec> & { far?: Map<string, string[]> };
/** What is known of a project, its texts hidden already by the secrets of `values`. */
interface Kept { values: string; saved: string[]; hide: Mask; landed: Map<string, Landed>; files: Map<string, Read<unknown>>; records: Map<string, ReadRec>; /** what the copies say is open */ opens: Map<string, { mark: string; got: ReturnType<typeof parseOpen> }>; /** the runs that have not ended */ live: Map<string, { mark: string; got: Live | null }>; /** time and size of every file looked at last */ marks: Map<string, string>; names: Map<string, string>; git: { sign: string; at: number; answer: Promise<Git> } | null }
const NO_GIT: Git = { commits: [], removed: [], seen: new Map(), failed: false }, HEX = /^[0-9a-f]{40,64}$/;

export class Work {
  private kept = new Map<string, Kept>();
  /** `device`: a device of the private notes by its id, in words, "" = not known. `talk`: is this conversation the project's own and still there? */
  constructor(private secrets: () => string[], private device: (id: string) => string = () => "", private talk: (dir: string, id: string) => boolean = () => false) {}

  /** All that is known of the tasks of a listed project (`dir`: its real path). */
  private async gather(dir: string, who: Who): Promise<Known> {
    const secrets = this.secrets(), values = secrets.join("\0"); let kept = this.kept.get(key(dir));
    if (kept?.values !== values) this.kept.set(key(dir), kept = { values, saved: savedForms(secrets), hide: hider(savedForms(secrets)), landed: new Map(), files: new Map(), records: new Map(), opens: new Map(), live: new Map(), marks: new Map(), names: new Map(), git: null });
    const { hide, saved, names: shownNames } = kept, notes: Board["notes"] = [], live = new Set<string>(), runs = new Set<string>(), pause = breath(), now = Date.now(), tasks: Item[] = [], all = kept;
    // a folder below its checkout has its own agent/ while the state lies in the project; where it lies in the notes, they and the checkout count
    const place = lookUp(dir), away = place?.kind === "absent", noted = place?.kind === "private", home = away || noted ? place!.top : dir, base = noted ? place!.main : dir, state = noted ? "agent/private/work" : "agent";
    const deviceOf = (n: string) => cut(nameOf(SECOND.exec(n)![0].replace(/^ \(from |\)(?: \d+)?$/g, "")), 40); // as the second one's name has it
    const file = <T>(rel: string, parse: (t: string) => T): Read<T> | null => { live.add(rel); return this.file(all, base, rel, parse); };
    const nameOf = (n: string) => { let s = shownNames.get(n); if (s === undefined) shownNames.set(n, s = hideName(n, hide, saved)); return s; };
    const git = await this.git(kept, home); if (git.failed) notes.push({ title: null, text: "The saved changes of this project could not be read just now." });
    const own_ = deviceId(), pipe = recordsOf(home, (at) => { live.add(OPEN + at); return this.open(all, at); }, (id) => ({ on: (id && hide(this.device(id))) || "another device", here: id === own_ })); if (pipe.note) notes.push({ title: null, text: pipe.note }); if (pipe.over) notes.push({ title: null, text: `The steps of ${count(pipe.over, "older copy", "older copies")} of this project are not shown.`, left: true });
    const add = async (name: string, t: Task | null, gone: Item["gone"], at: number | null, from?: Read<unknown>, more: Second[] = [], both = "") => {
      const recorded = [name, ...more.map((v) => v.name)].filter((n) => pipe.names.has(n));
      const title = (rec: Rec | null) => sentence(cut(t?.title ?? "") || (rec ? cut(shown(rec, rec.title, hide)) : "") || cut(nameOf(name).replace(/[-_]+/g, " ").trim())), r = recorded.length ? await this.record(all, pipe, recorded, now, pause) : null, rec = r?.got ?? null;
      const visits = rec ? look(rec.runs, (run) => { runs.add(run); return pipe.live ? liveOf(all, join(pipe.live, run), run) : null; }, who.alive, who.sure, now, r!.far && ((run) => awayOf(run, pipe.copies, r!.far!.get(run)))) : [], heads = rec?.heads ?? [];
      const it: Item = { name, id: nameOf(name), title: title(rec), t, gone, at, rec, broken: r?.why ?? "", visits, added: heads.length > 0 && heads.every((h) => git.seen.has(h.head)), sum: from?.sum, fileAt: from?.time && from.time <= now + 60e3 ? Math.round(from.time) : null, where: null!, now: null!, asks: null, below: [], versions: more.map((v) => v.is), both };
      it.where = whereIs(it, hide, now); tasks.push(it); if (it.broken) notes.push({ title: it.title, text: `The record of its steps ${it.broken}` });
    };

    const { names, seconds, note, over } = away ? NO_TASKS : taskNames(base, `${state}/tasks`, noted); if (note) notes.push({ title: null, text: note });
    if (over) notes.push({ title: null, text: `${count(over, "older task is", "older tasks are")} not shown.`, left: true });
    const known = new Set<string>(), titles = new Set<string>(), bare = (h: string) => plainText(cut(h.trim())).replace(/^task\s*:\s*/i, "");
    for (const name of names) {
      await pause(); known.add(name); const r = file(`${state}/tasks/${name}.md`, (t) => parseTask(t, hide)); if (!r) continue; // gone since the folder was listed
      const here = r.got && stateOf(r.got), more = (seconds.get(name) ?? []).flatMap((n): Second[] => {
        const v = file(`${state}/tasks/${n}.md`, (t) => parseTask(t, hide)); if (!v) return []; const there = v.got && stateOf(v.got);
        return [{ name: n, t: v.got, why: v.why, is: { id: nameOf(n), device: deviceOf(n), state: there, needs: there === "waiting" ? sentence(cut(v.got!.needs)) : null, differs: here === there ? null : { here, there } } }];
      }), t = oneOf(r.got, more), title = sentence(t?.title ?? "") || sentence(cut(nameOf(name).replace(/[-_]+/g, " ").trim())), both = more.length ? changedOnTwo(more.map((v) => (v.t === null ? `The version from ${v.is.device} ${v.why}` : v.is.differs ? `The version from ${v.is.device} ${SAYS[v.is.state!]}${here ? `, the other one ${SAYS[here]}` : ""}.` : ""))) : "";
      if (both) notes.push({ title, text: both, fix: TWO_FIX, ...(more.every((v) => v.t) && { left: true as const }) });
      if (t) titles.add(bare(t.head)); if (!r.got && t) notes.push({ title, text: `One version of this task ${r.why}` });
      if (t) { await add(name, t, "", t.at, r, more, both); continue; }
      notes.push({ title: sentence(cut(nameOf(name).replace(/[-_]+/g, " ").trim())), text: `This task ${r.why}` }); // what is recorded of it still shows
      if ([name, ...more.map((v) => v.name)].some((n) => pipe.names.has(n))) { await add(name, null, "unread", null, undefined, more, both); if (!tasks.at(-1)!.visits.length) tasks.pop(); }
    }
    for (const list of seconds.values()) for (const n of list) known.add(n); // no task of its own
    for (const { name, at, task } of away ? [] : git.removed) if (!known.has(name) && !(noted && there(base, `${state}/tasks/${name}.md`)) && !(task?.head && titles.has(bare(task.head)))) { known.add(name); await add(name, task, "removed", at); } // one that only got another file name is there already
    for (const name of pipe.names) { // its file is only on another branch, or was removed long ago
      await pause(); if (known.has(name)) continue; known.add(name); await add(name, null, "elsewhere", null);
      const it = tasks.at(-1)!; if (!it.visits.length || titles.has(bare(it.rec!.title))) tasks.pop();
    }
    await this.squashed(kept, home, git, tasks.filter((it) => !it.added && it.rec?.heads.length && current(it.visits)?.result === "pass"), (it) => { it.added = true; it.where = whereIs(it, hide, now); });
    standNow(tasks, who.open);
    for (const it of tasks) if (it.now.state === "done") it.conv = [...[...(it.rec?.old ?? []), ...(it.rec?.runs ?? [])].sort((x, y) => y.sign - x.sign).map((r) => r.sid), ...(who.by ?? []).filter((b) => b.task === it.id).map((b) => b.sid)].find((sid) => !!sid && UUID.test(sid) && this.talk(dir, sid)) ?? undefined; // a record can come from anybody
    const ideas = away ? null : file(`${state}/ideas/BACKLOG.md`, (t) => parseBacklog(t, hide)); if (ideas && !ideas.got) notes.push({ title: "The list of plans", text: `It ${ideas.why}` });
    for (const n of noted && ideas ? secondsOf(base, `${state}/ideas`, "BACKLOG") : []) {
      const v = file(`${state}/ideas/${n}.md`, (t) => parseBacklog(t, hide)), had = new Set(ideas!.got?.map((i) => i.text)), only = v?.got?.filter((i) => !had.has(i.text)).length ?? 0; if (!v) continue;
      notes.push({ title: "The list of plans", text: changedOnTwo([!v.got ? `The version from ${deviceOf(n)} ${v.why}` : only ? `${count(only, "plan is", "plans are")} only in the version from ${deviceOf(n)} and not shown here.` : ""]), fix: TWO_FIX, ...(v.got && { left: true as const }) });
    }
    for (const f of [kept.files, kept.marks]) for (const k of f.keys()) if (!live.has(k) && !pipe.names.has(k.slice(RECORD.length))) f.delete(k);
    for (const n of kept.live.keys()) if (!runs.has(n)) kept.live.delete(n);
    for (const n of kept.opens.keys()) if (!live.has(OPEN + dirname(n))) kept.opens.delete(n);
    for (const n of kept.records.keys()) if (!pipe.names.has(n)) kept.records.delete(n);
    for (const n of shownNames.keys()) if (!known.has(n)) shownNames.delete(n);
    return { hide, notes, tasks, strip: tellUp(tasks), git, known, noted: away || names.length > 0 || ideas !== null, away, ideas: (ideas?.got ?? []).filter((i) => !i.task || !known.has(i.task)), marks: kept.marks };
  }

  /** The board of a listed project. */
  async board(dir: string, who: Who = NOBODY): Promise<Board> { return this.boardOf(await this.gather(dir, who), who.open); }

  private boardOf(k: Known, open: Open[]): Board {
    const b: Board = { line: "", empty: false, noted: k.noted, waiting: [], planned: [], progress: [], done: [], notes: [...k.notes] }, waits = (group: Card[], c: Card) => { b.waiting.push(c); group.push(c); };
    const blank = { id: null, more: null, at: null, day: false, session: null, by: null, steps: null } satisfies Partial<Card>;
    const held = new Set(k.tasks.filter((it) => it.now.state === "waiting" || !it.below.length).map((it) => it.now.session?.id)); // the task's own card leads to it (that of one whose smaller ones wait leads to those)
    b.notes = b.notes.map((n) => (n.left || n.fix ? n : { ...n, fix: BOARD_FIX })); const boxes = [BOARD_FIX, TWO_FIX].filter((k) => b.notes.some((n) => n.fix === k)); // the page shows each as one box, which leads to its session too
    for (const s of open) {
      if (s.id !== null && (held.has(s.id) || (s.task && boxes.includes(s.task)))) continue; const t = s.turn, c = { ...blank, kind: "session" as const, id: s.id, session: s.id, title: cut(k.hide(s.title)) || "Session", at: t?.at ?? s.startedAt };
      if (t?.s === "ask") waits(b.progress, { ...c, state: "waiting", text: ASKED[t.what ?? "question"] });
      else if (t?.s === "work") b.progress.push({ ...c, state: "working", text: "APAD is working." });
      else b.progress.push({ ...c, state: "open", text: s.id === null ? "Open elsewhere on this computer." : !t ? "Open." : t.what === "error" ? "The work stopped because of an error." : t.s === "done" ? "The session has finished its answer." : "Idle." });
    }
    for (const it of k.tasks) {
      const { state, group, text, session, ...small } = shownAs(it), strip = k.strip.has(it), turned = session ? it.now.since : null, v = it.where.state === "done" || it.where.state === "off" ? null : current(it.visits), at = v && (v.result === "running" || (v.result === null && v.r.end === null) ? v.at : v.ended);
      const c: Card = { ...blank, kind: "task", id: it.id, title: it.title, text: state === "running" ? withOthers(it, text) : text, more: sentence(cut(it.t?.goal ?? "")) || null, state, at: turned || at || it.at || (it.visits.at(-1)?.ended ?? null), day: !turned && !at && !it.gone && !!it.t?.day, steps: it.visits.length + (it.rec?.old.length ?? 0) || null, session, ...(it.sum && { sum: it.sum }), ...(it.conv && { conv: it.conv }), ...(it.versions.length && { versions: it.versions }), ...(strip && small) };
      if (c.at === null && state === "done" && it.fileAt) { c.at = it.fileAt; c.byFile = true; }
      if (strip) waits(b[group], c); else b[group].push(c); // one that waits below another stands in that one's card
    }
    for (const c of k.git.commits) b.done.push({ ...blank, kind: "commit", id: c.id, title: c.title || "A change without a description", state: "done", text: "Added to the project.", at: c.at });
    const sorted = [...k.ideas.filter((i) => i.by === "user"), ...k.ideas.filter((i) => i.by === "claude")];
    for (const i of sorted.slice(0, IDEAS_MAX)) { const [title, rest] = headOf(cut(i.text)); b.planned.push({ ...blank, kind: "idea", title: sentence(title), more: [sentence(rest), sentence(cut(i.more))].filter(Boolean).join(" — ") || null, state: "planned", text: i.by === "user" ? "Asked for by you." : "Suggested by a session.", by: i.by, line: i.line, sum: i.sum }); }
    if (sorted.length > IDEAS_MAX) b.notes.push({ title: null, text: `${count(sorted.length - IDEAS_MAX, "more plan is", "more plans are")} not shown.`, left: true });
    const newest = (x: Card, y: Card) => (y.at ?? 0) - (x.at ?? 0); b.done.sort(newest);
    for (const l of [b.waiting, b.progress]) l.sort((x, y) => Number(y.kind === "session") - Number(x.kind === "session") || newest(x, y)); // a session waits or works at this moment
    const first = firstLine(b, boxes.map((k) => ({ n: b.notes.filter((x) => x.fix === k).length, works: open.filter((s) => s.id !== null && s.task === k).reduce<Open | null>((a, s) => (a && (a.startedAt ?? 0) > (s.startedAt ?? 0) ? a : s), null)?.turn?.s === "work" }))), busy = b.waiting.length > 0 || b.progress.length > 0; if (k.away && busy) b.notes.push({ title: null, text: NOT_HERE, left: true });
    return { ...b, ...first, ...(k.away && { empty: false, ...(!busy && { line: NOT_HERE }) }) };
  }

  /** One task's path; null = there is no such task, or its name is hidden and so not the only one of it. */
  async path(dir: string, id: string, who: Who = NOBODY): Promise<Path | null> {
    const k = await this.gather(dir, who), only = (i: string) => { const l = k.tasks.filter((x) => x.id === i); return l.length === 1 ? l[0] : null; };
    let it = only(id), step: Task["steps"][number] | null = null; const m = it ? null : /^(.+)#(\d{1,4})$/s.exec(id);
    if (m) { it = only(m[1]); step = it?.t?.steps.find((s) => s.n === Number(m[2])) ?? null; if (!step) it = null; }
    if (!it) return null;
    const pause = breath(), all = step ? it.visits.filter((v) => v.r.step === step.n) : it.visits, old = (it.rec?.old ?? []).filter((r) => !step || r.step === step.n), back = returns([...look(old, () => null, [], false, Date.now()), ...all]), v = current(all), notes: Path["notes"] = [], say = (text: string, left?: true, fix?: string) => { notes.push({ title: null, text, ...(fix && { fix }), ...(left && { left }) }); };
    const asks = it.asks && (!step || it.asks.v.r.step === step.n) ? it.asks : null, where = step ? partOf(it, step.n, k.hide) : it.now, visits: Path["visits"] = [];
    const openOf = (x: Visit | null) => (x?.r.sid ? who.open.find((o) => o.id !== null && o.sid === x.r.sid)?.id ?? null : null);
    for (const x of all) { await pause(); visits.push({ at: x.at, station: x.r.station, role: x.r.role, result: x.result, why: whyOf(x, k.hide) || null, minutes: x.minutes, waited: x.waited, ...(x.quiet && { quiet: true as const, ...(x.sign && { sign: x.sign }), session: openOf(x) }), ...(x.on && { on: x.on }) }); }
    if (it.both) say(it.both, it.versions.every((x) => x.state) || undefined, TWO_FIX);
    if (it.broken) say(`The record of its steps ${it.broken}`);
    if (it.rec?.cut) say("The oldest steps are no longer in the record.", true);
    if (old.length) say(`${count(old.length, "older step is", "older steps are")} not shown.`, true);
    if (it.rec?.bad) say(`${count(it.rec.bad, "line")} of the record could not be read.`);
    if (it.rec?.strange) say(`${count(it.rec.strange, "step")} of a kind this page does not know ${it.rec.strange === 1 ? "is" : "are"} not shown.`, true);
    // the session of the step it is at; while the session of one that runs asks, the task waits
    const last = Math.max(0, ...all.map((x) => x.ended ?? 0)) || null;
    const at = (state: NonNullable<Path["now"]>["state"], since: number | null, on = v) => ({ station: on?.r.station ?? null, state, since });
    const due = it.rec?.due ?? null, next = nextOf(all, due);
    const byFile = !step && last === null && it.at === null && it.fileAt !== null;
    const now = asks ? at("waiting", asks.at, asks.v) : where.state === "waiting" ? at("waiting", null) : where.state === "working" ? at("waiting", it.now.since) : where.state === "done" ? { ...at("done", last ?? it.at ?? (byFile ? it.fileAt : null)), ...(byFile && { byFile: true as const }) } : !v ? null : v.result === "running" ? { ...at("running", v.at), ...(v.on && { on: v.on }), ...(v.quiet && { quiet: true as const, ...(v.sign && { sign: v.sign }) }) } : v.result === null ? { ...at("unknown", v.ended), ...(v.on && { on: v.on }) } : where.state === "off" || v.result === "stopped" ? { ...at("stopped", v.ended), ...(v.result === "stopped" && v.on && { on: v.on }) } : { ...at("waiting", v.ended), ...(next && { next }) };
    const up = !step && it.t?.part && it.t.part !== it.name ? k.tasks.find((x) => x.name === it!.t!.part) : null, brief = (x: Item) => ({ id: x.id, title: x.title });
    const parts = step ? [] : [...(it.t?.steps ?? []).map((x) => { const p = partOf(it!, x.n, k.hide); return { id: `${it!.id}#${x.n}`, title: sentence(cut(x.title)) || `Step ${x.n}`, ...(it!.asks?.v.r.step === x.n ? { state: "waiting" as const, text: it!.asks.text, session: it!.asks.session.id } : { state: p.state, text: p.text, session: null }), ...(it!.sum && { sum: it!.sum }) }; }),
      ...k.tasks.filter((x) => x !== it && x.t?.part === it!.name).slice(0, PARTS_MAX).map((x) => { const { group: _, ...s } = shownAs(x); return { ...brief(x), ...s, ...(x.sum && { sum: x.sum }) }; })];
    const opened = openedFor(who.open, id)?.id ?? null, recorded = openOf(v); // one that waits is answered where its question was asked
    return { id, title: step ? sentence(cut(step.title)) || `Step ${step.n}` : it.title, text: asks?.text ?? where.text, state: asks ? "waiting" : where.state, more: step ? null : sentence(cut(it.t?.goal ?? "")) || null, session: asks ? asks.session.id : where.state === "waiting" || where.state === "working" ? opened ?? recorded : recorded ?? opened, ...(it.sum && { sum: it.sum }), part: step ? brief(it) : up ? brief(up) : null, parts, below: step ? [] : needsOf(it), belowCount: step ? 0 : it.below.length, visits, ...((old.length > 0 || it.rec?.cut) && { cut: true as const }), now, due, tries: back.tries, notes, ...(it.versions.length && { versions: it.versions }) };
  }

  // ---- what changed, for the pages that are open ----
  private pages = new Map<string, { path: string; asked: number; next: number; seen: string }>(); private ticking = false;
  /** The mark of all that an answer without the cards of its sessions is made of: also what changes by itself, a process that ended or a step without a sign. */
  private async sign(dir: string, who: Who): Promise<string> { const k = await this.gather(dir, who); return new Bun.CryptoHasher("sha256").update(JSON.stringify([this.boardOf(k, []), [...k.marks]])).digest("hex"); }
  /** A page asks about this project; called before its answer is made, so that no change falls in between. */
  async asked(path: string, who: Who): Promise<void> {
    const page = this.watch(path, ""), sign = await this.sign(path, who); page.next = nextLook(page.asked, 1000); page.seen = sign;
  }
  /** A page says that it shows this project. One nobody asked about since the start counts as changed: what it shows is older. */
  shows(path: string): void { if (!this.pages.has(path)) this.watch(path, "not known"); }
  private watch(path: string, seen: string) {
    this.pages.delete(path); while (this.pages.size >= PAGES) this.pages.delete(this.pages.keys().next().value!);
    const now = performance.now(), page = { path, asked: now, next: now, seen }; this.pages.set(path, page); return page;
  }
  /** Called once a second while a page is connected: looks at each project a page asked about, every second in the first
   *  minute, then every 5 for as long as it is among the `shown` ones; seldomer where a look costs much. `who` null = no longer listed. */
  async tick(who: (path: string) => Who | null, changed: (path: string) => void, shown: ReadonlySet<string>): Promise<void> {
    if (this.ticking) return; this.ticking = true; let workFlow: Flow | undefined, how: How = "same";
    try {
      for (const p of [...this.pages.values()]) {
        const now = performance.now(); if (!p.seen || now < p.next - 100) continue; workFlow ??= flow("work-look", { tick: true }); workFlow.step("look");
        const fresh = now - p.asked < 60e3, on = fresh || shown.has(p.path), w = on ? who(p.path) : null; if (!w) { this.pages.delete(p.path); if (on) changed(p.path); continue; } // no longer listed, or its folder is gone: the page that shows it asks, and is told so
        const sign = await this.sign(p.path, w); p.next = nextLook(now, fresh ? 1000 : 5000);
        if (sign !== p.seen && this.pages.get(p.path) === p) { workFlow.step("tell"); how = "done"; p.seen = sign; changed(p.path); }
      }
    } finally { this.ticking = false; workFlow?.end(how); }
  }

  /** A file of the project, taken apart; null = there is none. Read again only when its time or size changed. */
  private file<T>(kept: Kept, dir: string, rel: string, parse: (t: string) => T): Read<T> | null {
    const at = join(dir, ...rel.split("/")); let st; try { st = lstatSync(at); } catch { return null; }
    const mark = markOf(st), was = kept.files.get(rel) as Read<T> | undefined; kept.marks.set(rel, mark); if (was?.mark === mark) return was;
    const no = (why: string): Read<T> => ({ mark, got: null, why });
    const read = (): Read<T> => {
      if (st.isSymbolicLink() || !own(dir, rel)) return no(POINTER);
      const r = readSmallFile(at, FILE_MAX, st); if ("not" in r) return no(r.not === "big" ? "is too large to show." : "could not be read.");
      return r.text.includes("\0") ? no("could not be read: it is not a text file.") : { mark, got: parse(r.text), why: "", sum: sumOf(r.bytes), time: st.mtimeMs };
    };
    const now = read();
    if (settled(st)) kept.files.set(rel, now as Read<unknown>); else kept.files.delete(rel);
    return now;
  }

  /** What a copy's open.json says; read again only when it changed. */
  private open(kept: Kept, dir: string): ReturnType<typeof parseOpen> {
    const at = join(dir, "open.json"); let st; try { st = lstatSync(at); } catch { return parseOpen(""); }
    const mark = markOf(st), was = kept.opens.get(at); kept.marks.set(OPEN + dir, mark); if (was?.mark === mark) return was.got;
    const r = st.isFile() ? readSmallFile(at, 64 * 1024, st) : null, got = parseOpen(r && "text" in r ? r.text : ""); if (settled(st)) kept.opens.set(at, { mark, got }); else kept.opens.delete(at);
    return got;
  }

  /** The record of the task of these `names` (more than one: of its versions), this computer's and the copies of other devices as one; null = there is none. Kept under the first name. */
  private async record(kept: Kept, pipe: Pipe, names: string[], now: number, pause: () => Promise<void> | void): Promise<ReadRec | null> {
    const name = names[0], files = names.flatMap((name) => [{ name, dir: pipe.at, copy: null as Copy | null }, ...pipe.copies.map((c) => ({ name, dir: c.at, copy: c }))]).flatMap((f) => { if (!f.dir) return []; const at = join(f.dir, `t-${f.name}.jsonl`); try { return [{ ...f, at, st: lstatSync(at) }]; } catch { return []; } }); if (!files.length) return null;
    const mark = files.map((f) => (f.name === name ? "" : `${f.name}:`) + (f.copy ? `${f.copy.id}:` : "") + markOf(f.st)).join("|"), was = kept.records.get(name); kept.marks.set(RECORD + name, mark); if (was?.mark === mark && now < (was.got?.next ?? Infinity)) return was;
    const read = async (): Promise<ReadRec> => {
      const texts: { text: string; copy: Copy | null }[] = [], bad: string[] = [];
      for (const { at, st, copy } of files) {
        const r = st.isSymbolicLink() ? null : readSmallFile(at, RECORD_MAX, st), why = !r ? POINTER : "not" in r ? (r.not === "big" ? "is too large to show." : "could not be read.") : r.text.split("\n", LINES_MAX + 1).length > LINES_MAX ? "could not be read." : "";
        if (why) bad.push(copy ? `on another device ${why}` : why); else texts.push({ text: (r as { text: string }).text, copy });
      }
      if (!texts.length) return { mark, got: null, why: bad[0] }; if (texts.length === 1 && !texts[0].copy) return { mark, got: await parseRecord(texts[0].text, name, now, pause, names), why: bad[0] ?? "" };
      const all = await joinRecords(texts.map((t) => t.text), now, pause), far = new Map<string, string[]>(), mine = all.runs.filter((_, i) => !texts[i].copy); // what this computer's own record names is judged here
      for (const [i, { copy }] of texts.entries()) if (copy) for (const run of all.runs[i]) if (!mine.some((m) => m.has(run))) far.set(run, [...(far.get(run) ?? []), copy.id]);
      return { mark, got: await parseRecord(all.text, name, now, pause, names), why: bad[0] ?? "", far };
    };
    const got = await read(); if (files.every((f) => settled(f.st))) kept.records.set(name, got); else kept.records.delete(name); // as in file()
    return got;
  }

  /** What git knows; asked only when a branch moved. A failure is kept for a minute, so that a page that asks often starts no git each time. */
  private git(kept: Kept, dir: string): Promise<Git> {
    const gitDir = findGitDir(dir); if (!gitDir) { kept.git = null; return Promise.resolve(NO_GIT); }
    const common = commonDir(gitDir), small = (...p: string[]) => { const r = readSmallFile(join(common, ...p), 64 * 1024); return "text" in r ? r.text.trim() : ""; }, mark = (f: string) => { try { const s = lstatSync(join(common, f)); return `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { return ""; } };
    const h = readSmallFile(join(gitDir, "HEAD"), 4096), head = "text" in h ? h.text.trim() : "", now = /^ref: (refs\/heads\/\S+)$/.exec(head)?.[1] ?? "", fine = (r: string) => !!r && !/\.\.|[\x00-\x20~^:?*[\\]/.test(r);
    const m = `refs/heads/${mainBranch(common, now.slice(11))}`, main = fine(m) ? m : "refs/heads/main";
    const sign = [head, main, small(main), fine(now) ? small(now) : "", mark("packed-refs"), small("reftable", "tables.list")].join("\n");
    if (kept.git?.sign === sign && Date.now() - kept.git.at < GIT_RETRY) return kept.git.answer;
    const before = kept.git?.answer, answer = (async () => readGit(dir, main, kept.hide, await before))().catch((): Git => ({ ...NO_GIT, failed: true })), mine = { sign, at: Date.now(), answer }; kept.git = mine;
    void answer.then((g) => { if (!g.failed) mine.at = Infinity; });
    return answer;
  }

  /** Work that reached the main branch as another commit (a squash, a cherry-pick): one of its commits made since the hand-back
   *  gives every file that the noted commit changed the very same content. That is told by git's own ids, never by a message;
   *  a file that was changed further on the way tells nothing. Looked for once per commit noted and per state of the branches. */
  private async squashed(kept: Kept, dir: string, git: Git, items: Item[], added: (it: Item) => void): Promise<void> {
    if (!git.seen.size) return; const all = kept.landed, wanted = new Map(items.flatMap((it) => it.rec!.heads.filter((h) => !git.seen.has(h.head)).map((h) => [h.head, h.at] as const)));
    for (const h of all.keys()) if (!wanted.has(h)) all.delete(h);
    const todo = [...wanted].filter(([h]) => { const k = all.get(h); return !k || (k.looked !== git && !git.seen.has(k.on)); }).slice(0, HEADS_MAX);
    if (todo.length) await landings(dir, git, todo, all).catch(() => { for (const [h] of todo) all.set(h, { files: null, on: "", looked: git }); }); // git did not answer: not known, and all of it is looked for again when a branch moves
    for (const it of items) if (it.rec!.heads.every((h) => git.seen.has(h.head) || git.seen.has(all.get(h.head)?.on ?? ""))) added(it);
  }
}

/** A task: its file's text (null = not read) and its record. `gone`: "removed" from the main branch, "unread" = its file is there
 *  but cannot be read, "elsewhere" = only the record knows it. `at`: noted, or removed. `added`: what was built is on the main branch. */
interface Item { name: string; id: string; title: string; t: Task | null; gone: "" | "removed" | "unread" | "elsewhere"; at: number | null; rec: Rec | null; broken: string; visits: Visit[]; added: boolean; sum?: string; /** as of a card */ conv?: string; /** when its file was changed */ fileAt: number | null; /** what its file and its record say */ where: Where;
  /** the same with what its sessions do now: `session` is the one that answers it, `since` when what that one does began */ now: Where & { session: Open | null; since: number | null };
  /** the session of a step that runs asks something */ asks: { v: Visit; session: Open; at: number; text: string } | null; /** the tasks that wait among those it is made of, however deep */ below: Item[]; /** as of a card, [] = one version only; `both`: that, as a line for the page */ versions: Version[]; both: string }
interface Where { state: Card["state"]; group: "planned" | "progress" | "done"; text: string }
interface Known { hide: Mask; notes: Board["notes"]; tasks: Item[]; /** those with a card under what waits */ strip: Set<Item>; git: Git; known: Set<string>; noted: boolean; /** its state lies in private notes that are not here */ away: boolean; ideas: Idea[]; marks: Map<string, string> }
/** What the sessions do changes where a task stands: one whose step runs waits while the session of that step asks (a session that runs
 *  steps of several tasks does not say for which one, and has its own card), and one that waits does not while the session opened to answer it works.
 *  A session opened from a task's page or card belongs to it as long as it is open: one card, the task's, that leads to it. */
function standNow(tasks: Item[], open: Open[]): void {
  const by = new Map<string, Map<Item, Visit>>(); for (const it of tasks) for (const v of it.visits) if (v.result === "running" && v.r.sid) by.set(v.r.sid, (by.get(v.r.sid) ?? new Map<Item, Visit>()).set(it, v));
  for (const s of open) { const of = s.id !== null && s.sid && s.turn?.s === "ask" ? by.get(s.sid) : null; if (of?.size === 1) { const [[it, v]] = of; it.asks ??= { v, session: s, at: s.turn!.at, text: ASKED[s.turn!.what ?? "question"] }; } }
  for (const it of tasks) {
    const { asks: a, where } = it, s = openedFor(open, it.id) ?? null, t = s?.turn, own = where.state === "waiting" || where.state === "running" || where.state === "done" || where.state === "off"; // says more than that its session is at work
    it.now = a ? { state: "waiting", group: "progress", text: a.text, session: a.session, since: a.at } : t?.s === "ask" && where.state !== "waiting" ? { state: "waiting", group: "progress", text: ASKED[t.what ?? "question"], session: s, since: t.at }
      : s && t?.s === "work" && (!own || where.state === "waiting") ? { state: "working", group: "progress", text: "APAD is working on this in its session.", session: s, since: s.turn.at } : { ...where, session: s, since: null };
  }
}
const NOBODY: Who = { open: [], alive: [], sure: false }, RECORD = "record:", OPEN = "open:", COPIES_MAX = 20, PAGES = 8, HEADS_MAX = 20, SINCE_MAX = 200;
/** When a look that began at `began` and ended now is due again: after `least` ms, and so that looking takes a twentieth of the time at
 *  most; within 5 minutes, also when the computer slept meanwhile. */
const nextLook = (began: number, least: number) => { const now = performance.now(); return now + Math.min(Math.max(least, 20 * (now - began)), 300e3); };
/** A stick's clock ticks every 2 s: a file changed this moment can change again under the same time. One of the future has its time from elsewhere. */
const settled = (st: Stats) => Math.abs(Date.now() - st.mtimeMs) > 3000;
const ASKED: Record<TurnWhat, string> = { permission: "The session needs your permission to go on.", plan: "The session has a plan for you to approve.", question: "The session has a question for you.", error: "The session has a question for you." };
const POINTER = "is only a pointer to a file kept somewhere else.";
const markOf = (st: Stats) => `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`;

const said = new WeakMap<object, { hide: Mask; text: string }>();
/** The one text of a run or a record, hidden; looked through once. */
function shown(of: object, raw: string, hide: Mask): string { let s = said.get(of); if (s?.hide !== hide) said.set(of, s = { hide, text: raw && hide(raw) }); return s!.text; }
const whyOf = (v: Visit, hide: Mask) => cut(shown(v.r, v.r.why, hide)); // why a step ended as it did
const sayAt = (visits: Visit[], hide: Mask): string => { const v = current(visits)!; const found = returns(visits).fixing.get(v) ?? []; return sentenceOf(v, found, v.result === "fail" ? whyOf(v, hide) : found.length === 1 ? whyOf(found[0], hide) : ""); };

/** Where a task is: what it needs from the user, a step that runs, its own State, then the last step of the record. */
function whereIs(it: Item, hide: Mask, now: number): Where {
  const v = current(it.visits), runs = v?.result === "running", steps = (): Where => ({ state: runs ? "running" : v!.result === "stopped" ? "stopped" : "progress", group: "progress", text: it.added && v!.result === "pass" ? "Added to the project." : sayAt(it.visits, hide) });
  const own = it.t?.own ?? null;
  if (it.t && !it.gone && stateOf(it.t) === "waiting") return { state: "waiting", group: own === "done" || own === "off" ? "done" : own === "planned" && !v ? "planned" : "progress", text: sentence(cut(it.t.needs, 300 * (1 + it.versions.length))) };
  if (runs) return steps();
  if (own === "done") return { state: "done", group: "done", text: "Done." };
  if (it.gone === "removed" || it.gone === "elsewhere") {
    if (it.added) return { state: "done", group: "done", text: "Added to the project." };
    if (it.gone === "elsewhere" && now - (v?.ended ?? v?.at ?? 0) < 14 * DAY) return steps(); // built on another branch, say
    return { state: "off", group: "done", text: it.t ? "Taken off the list." : it.gone === "removed" ? "Removed from the project. Its last state is not known." : "Its file is not here, so its state is not known." };
  }
  if (own === "off") return { state: "off", group: "done", text: "Taken off the list." };
  return v ? steps() : own === "planned" ? { state: "planned", group: "planned", text: "Planned, not started." } : { state: "progress", group: "progress", text: "In progress, steps not recorded." };
}
/** Where a smaller part of it is that is a section of its file: only the runs that name its number tell. Built is not done: a
 *  question (the checks, the review, …) has to say yes after the last build, and none may stand at no, or broken off. */
function partOf(it: Item, n: number, hide: Mask): Where {
  const visits = it.visits.filter((v) => v.r.step === n), v = current(visits), over = it.where.state === "done", said = new Map(visits.slice(visits.findLastIndex((x) => FIXES.has(x.r.station)) + 1).filter((x) => ASKS.has(x.r.station)).map((x) => [x.r.station, x.result])), proven = said.size > 0 && [...said.values()].every((r) => r === "pass");
  if (!v) return over ? { state: "done", group: "done", text: "Done." } : { state: "planned", group: "planned", text: "Its steps are not recorded." };
  return { state: v.result === "running" ? "running" : over ? "done" : v.result === "stopped" ? "stopped" : v.result === "pass" && proven && current(it.visits)!.result !== "fail" ? "done" : "progress", group: "progress", text: sayAt(visits, hide) };
}

/** Notes each task that waits at all it is a part of, as far as these are not over. The answer: those that say so on the board, one
 *  card for each that waits: the largest task's above it, but never past one that waits for something of its own. */
function tellUp(tasks: Item[]): Set<Item> {
  const by = new Map(tasks.map((t) => [t.name, t])), strip = new Set<Item>();
  for (const w of tasks) {
    if (w.now.state !== "waiting") continue; const seen = new Set([w]); let top = w, free = true; // a file can name itself, or two each other
    for (let up = by.get(w.t?.part ?? ""); up && !seen.has(up) && up.now.group !== "done"; up = by.get(up.t?.part ?? "")) { seen.add(up); up.below.push(w); free &&= up.now.state !== "waiting"; if (free) top = up; }
    strip.add(top);
  }
  return strip;
}
/** Two steps at once: the card says who else works, and who may have stopped. */
function withOthers(it: Item, text: string): string {
  const v = current(it.visits), who = (q: boolean) => [...new Set(it.visits.filter((x) => x !== v && x.result === "running" && !!x.quiet === q && x.r.role !== v?.r.role && /^[a-z]{2,20}$/.test(x.r.role)).map((x) => x.r.role.length === 2 ? x.r.role.toUpperCase() : x.r.role[0].toUpperCase() + x.r.role.slice(1)))].slice(0, 3).join(" and ");
  const on = who(false), off = who(true); return `${text}${on ? ` Also at work: ${on}.` : ""}${off ? ` ${off} may have stopped.` : ""}`;
}
/** The session opened from the page for this task. */
const openedFor = (open: Open[], id: string) => open.find((s) => s.id !== null && s.task === id);
const needsOf = (it: Item): Need[] => it.below.slice(0, NEEDS_MAX).map((w) => ({ id: w.id, title: w.title, text: w.now.text, session: w.now.session?.id ?? null, ...(w.sum && { sum: w.sum }) }));
/** Where a task stands on the board and in the list of a larger one: it waits too while a smaller one of it does. */
function shownAs(it: Item): Where & { session: string | null; below?: Need[]; belowCount?: number } {
  const { state, group, text } = it.now, n = it.below.length; if (state === "waiting" || !n) return { state, group, text, session: it.now.session?.id ?? null };
  const below = needsOf(it); return { state: "waiting", group, text: n === 1 ? cut(`1 smaller task waits for you: ${below[0].text}`) : `${n} smaller tasks wait for you.`, session: null, below, belowCount: n };
}

interface Pipe { at: string; live: string; copies: Copy[]; names: Set<string>; note: string; /** copies too many to show */ over: number }
/** Where a run is from that only copies name (`ids`), and its newest sign there. */
function awayOf(run: string, copies: Copy[], ids: string[] = []): Away | null {
  if (!ids.length) return null; const of = copies.filter((c) => ids.includes(c.id)).map((c) => ({ c, sign: c.runs.get(run) ?? c.stopped.get(run) ?? null })).sort((a, b) => (b.sign ?? 0) - (a.sign ?? 0) || (a.c.id < b.c.id ? -1 : 1))[0];
  return of ? { on: of.c.on, here: of.c.here, sign: of.sign, stopped: !of.c.runs.has(run) && of.c.stopped.has(run) } : null;
}
/** The folder of the records, in the git folder that all worktrees share, the copies of other devices' in the private notes, and the names of the tasks that have one, newest first.
 *  `live`: the folder of the runs that have not ended, "" = none; it is never listed, only asked for the runs of a record. */
function recordsOf(dir: string, open: (at: string) => ReturnType<typeof parseOpen>, whose: (device: string) => Pick<Copy, "on" | "here">): Pipe {
  const git = findGitDir(dir), common = git && real(commonDir(git)), all = common ? copiesOf(dir) : [], copies = all.slice(0, COPIES_MAX).map((c) => { const o = open(c.at); return { ...c, ...o, ...whose(o.device) }; }), seen = new Map<string, number>();
  const add = (d: string) => { for (const n of readdirSync(d).filter((n) => /^t-.+\.jsonl$/.test(n)).sort().slice(0, NAMES_MAX)) { let t = 0; try { t = lstatSync(join(d, n)).mtimeMs; } catch {} const name = n.slice(2, -6); seen.set(name, Math.max(t, seen.get(name) ?? 0)); } };
  const pipe = (at: string, note = ""): Pipe => ({ at, live: at && itself(join(at, "live")) ? join(at, "live") : "", copies, names: new Set([...seen].sort((x, y) => y[1] - x[1]).slice(0, TASKS_MAX).map(([n]) => n)), note, over: all.length - copies.length });
  for (const c of copies) try { add(c.at); } catch {} // being replaced: the next look has it
  const at = common ? join(common, "pipeline") : ""; try { if (!at || !lstatSync(at)) return pipe(""); } catch { return pipe(""); }
  if (!itself(at)) return pipe("", lstatSync(at).isSymbolicLink() ? "The record of this project's steps is only a pointer to a folder kept somewhere else." : "The record of this project's steps could not be read.");
  try { add(at); return pipe(at); } catch { return pipe("", "The record of this project's steps could not be read."); }
}
/** The file of the run `run` that has not ended; null = there is none. */
function liveOf(kept: Kept, at: string, run: string): Live | null {
  let st; try { st = lstatSync(at); } catch { return null; } const mark = markOf(st), was = kept.live.get(run); if (was?.mark === mark) return was.got;
  let j: any = null; if (st.isFile()) { const r = readSmallFile(at, 16 * 1024); try { if ("text" in r) j = JSON.parse(r.text); } catch {} }
  const got = st.isFile() ? { at: st.mtimeMs, ...parseLive(j) } : null;
  if (settled(st)) kept.live.set(run, { mark, got }); else kept.live.delete(run); return got;
}

/** Is `rel` in the project itself, no link or junction on the way? */
const own = (dir: string, rel: string) => { const at = join(dir, ...rel.split("/")), r = real(at); return !!r && samePath(r, at); };

/** What the page says where the state lies in private notes that this computer does not have. */
export const NOT_HERE = "This project's plan is kept in its maintainers' private notes, which are not on this computer.";
const there = (dir: string, rel: string) => { try { lstatSync(join(dir, ...rel.split("/"))); return true; } catch { return false; } };
/** Another version of a task, as read: its name, its text and what is told of it. */
interface Second { name: string; t: Task | null; why: string; is: Version }
const SAYS: Record<Says, string> = { waiting: "waits for you", done: "is done", off: "is off the list", progress: "is in progress", planned: "is not started" };
const changedOnTwo = (more: string[]) => ["Changed on two devices.", ...(more.some(Boolean) ? more.filter(Boolean) : ["The text differs."]), "Both versions are kept."].join(" ");
/** The task that all its versions make: what any of them asks of the user, the parts of all, the newest line of a log; all else as in the first that could be read. */
function oneOf(first: Task | null, more: Second[]): Task | null {
  const all = [...(first ? [{ t: first, on: "" }] : []), ...more.flatMap((v) => (v.t ? [{ t: v.t, on: v.is.device }] : []))], t = all[0]?.t; if (all.length < 2) return t ?? null;
  const asks = all.filter((v, i) => stateOf(v.t) === "waiting" && all.findIndex((x) => stateOf(x.t) === "waiting" && x.t.needs === v.t.needs) === i), steps = [...t.steps]; for (const v of all) for (const s of v.t.steps) if (!steps.some((x) => x.n === s.n)) steps.push(s);
  const late = all.map((v) => v.t).reduce((x, y) => ((y.at ?? -Infinity) > (x.at ?? -Infinity) ? y : x));
  return { ...t, part: all.map((v) => v.t.part).find(Boolean) ?? "", at: late.at, day: late.day, steps: steps.length > t.steps.length ? steps.sort((x, y) => x.n - y.n).slice(0, PARTS_MAX) : t.steps,
    ...(asks.length && { needs: asks.map((v, i) => (i ? `The version from ${v.on} asks: ${cut(v.t.needs, 230)}` : cut(v.t.needs))).join(" "), own: (["progress", "planned", "off", "done"] as const).find((o) => asks.some((v) => v.t.own === o))! }) }; // where the one that asks stands
}
/** The names of the second versions of `<first>.md` in the folder `rel`. */
const secondsOf = (dir: string, rel: string, first: string): string[] => { try { return own(dir, rel) ? readdirSync(join(dir, ...rel.split("/"))).filter((n) => n.endsWith(".md") && n.slice(0, -3) !== first && n.slice(0, -3).replace(SECOND, "") === first).map((n) => n.slice(0, -3)).sort() : []; } catch { return []; } };
/** `seconds`: of a task changed on two devices, the names of its other versions (server/notes-both.ts makes them). */
interface Names { names: string[]; seconds: Map<string, string[]>; note: string; over: number }
const NO_TASKS: Names = { names: [], seconds: new Map(), note: "", over: 0 };
/** The task files in the folder `rel` of `dir`, newest first (of one with two versions, its newest); `over`: how many more there are. `notes`: they are private notes. */
function taskNames(dir: string, rel: string, notes: boolean): Names {
  const at = join(dir, ...rel.split("/")), seconds: Names["seconds"] = new Map(); let all: string[]; if (!there(dir, rel)) return NO_TASKS;
  if (!own(dir, rel)) return { ...NO_TASKS, note: "The folder with this project's tasks is only a pointer to a folder kept somewhere else." };
  try { all = readdirSync(at).filter((n) => /^[^.].*\.md$/i.test(n) && !/^readme\.md$/i.test(n) && n.endsWith(".md")); } catch { return { ...NO_TASKS, note: "The folder with this project's tasks could not be read." }; }
  if (notes) { const is = new Set(all); all = all.filter((n) => { const name = n.slice(0, -3), first = name.replace(SECOND, ""); if (first === name || !is.has(`${first}.md`)) return true; seconds.set(first, [...(seconds.get(first) ?? []), name]); return false; }); }
  const time = (n: string) => { try { return lstatSync(join(at, `${n}.md`)).mtimeMs; } catch { return 0; } }, seen = all.sort().slice(0, NAMES_MAX).map((f) => { const n = f.slice(0, -3); return { n, t: Math.max(time(n), ...(seconds.get(n) ?? []).map(time)) }; }).sort((x, y) => y.t - x.t);
  return { names: seen.slice(0, TASKS_MAX).map((x) => x.n), seconds, note: "", over: Math.max(0, all.length - TASKS_MAX) };
}

/** The folder of the tasks and plans, for a session that begins in `path`: from there, or whole where it lies elsewhere (a worktree, a folder below the checkout). */
export function stateFolder(path: string): string {
  const place = lookUp(path); if (place?.kind !== "private") return "agent";
  return samePath(real(path) ?? path, place.main) ? "agent/private/work" : join(place.main, "agent", "private", "work").replaceAll("\\", "/");
}
/** All that was changed on two devices in a project's tasks and list of plans, also of tasks the page does not show; null = nothing. */
export function changedTwice(path: string): TwoFacts | null {
  const place = lookUp(path); if (place?.kind !== "private") return null; // only private notes have second versions
  const at = "agent/private/work", md = (n: string) => `${n}.md`, plans = there(place.main, `${at}/ideas/BACKLOG.md`) ? secondsOf(place.main, `${at}/ideas`, "BACKLOG") : [];
  const pairs = [...[...taskNames(place.main, `${at}/tasks`, true).seconds].map(([first, l]) => ({ first: `tasks/${md(first)}`, others: [...l].sort().map((n) => `tasks/${md(n)}`) })).sort((a, b) => (a.first < b.first ? -1 : 1)), ...(plans.length ? [{ first: "ideas/BACKLOG.md", others: plans.map((n) => `ideas/${md(n)}`) }] : [])];
  return pairs.length ? { where: stateFolder(path), pairs } : null;
}

/** The last commits of the main branch, and the task files removed in its last WALK commits. Of these only the ones that
 *  `was`, the answer before, had not seen are looked into, so a new commit costs little in a long history. */
async function readGit(dir: string, main: string, hide: Mask, was: Git = NO_GIT): Promise<Git> {
  const guard = await repoGuard(dir, undefined, undefined, undefined, "outside"), env = { ...gitEnv(), GIT_NO_LAZY_FETCH: "1", GIT_LITERAL_PATHSPECS: "1" }; // a partial copy asks no server for what it left out
  const git = async (cmd: string[], input?: string) => run(inFolder("git", guard, dir, cmd), { env, timeout: limit(10_000), input, quiet: true });
  const failed = { ...NO_GIT, failed: true }, last = (at: string) => git(["log", `-${LATELY}`, "--no-merges", "--format=%x01%H%x00%ct%x00%s", at, "--"]), none = /bad revision|unknown revision|does not have any commits/;
  let at = main, r = await last(at); if (r.code !== 0 && none.test(r.err)) r = await last(at = "HEAD"); // no branch of that name
  if (r.code !== 0) return none.test(r.err) ? NO_GIT : failed;
  const commits = r.out.split("\n").flatMap((l) => { const [id, ct, ...s] = l.split("\0"), title = () => sentence(cut(hide(s.join("\0")).replace(/^[a-z]{2,12}(\([^()]{0,60}\))?!?:\s+/, ""))); return l[0] === "\x01" && HEX.test(id.slice(1)) ? [{ id: id.slice(1, 13), at: Number(ct) * 1000, title: title() }] : []; });
  if (!commits.length) return NO_GIT;
  const list = await git(["rev-list", `--max-count=${WALK}`, "--timestamp", at, "--"]); if (list.code !== 0) return { ...failed, commits };
  const times = new Map(list.out.split("\n").flatMap((l) => { const [ct, id] = l.trim().split(" "); return HEX.test(id ?? "") ? [[id, Number(ct) * 1000] as const] : []; }));
  const old = was.removed.every((r) => times.has(r.commit)) ? was : NO_GIT, fresh = [...times.keys()].filter((id) => !old.seen.has(id)); // a commit that is gone (a rewritten branch): all anew
  const d = fresh.length ? await git(["diff-tree", "--stdin", "-r", "-z", "--raw", "--no-renames", "--diff-filter=D", "--", TASKS], fresh.map((id) => `${id}\n`).join("")) : null; if (d && d.code !== 0) return { ...failed, commits };
  const gone: { name: string; at: number; commit: string; blob: string }[] = [], parts = d?.out.split("\0") ?? []; let commit = "";
  for (let i = 0; i < parts.length && gone.length < LATELY; i++) {
    const p = parts[i].trim(); if (HEX.test(p)) { commit = p; continue; }
    const m = /^:100\d{3} 0+ ([0-9a-f]{40,64}) 0+ D$/.exec(p); if (!m) { if (p[0] === ":") i++; continue; }
    const name = /^agent\/tasks\/([^/.][^/]*)\.md$/.exec(parts[++i] ?? "")?.[1]; if (name && !/^readme$/i.test(name) && !gone.some((g) => g.name === name)) gone.push({ name, at: times.get(commit) ?? 0, commit, blob: m[1] });
  }
  const texts = new Map<string, string>(); let bad = false; if (gone.length) { // a text git does not have, or a large one, is not known; a call that failed is tried again
    const sizes = await git(["cat-file", "--batch-check"], gone.map((g) => `${g.blob}\n`).join("")), small = new Set(sizes.out.split("\n").flatMap((l) => { const m = /^([0-9a-f]+) blob (\d+)$/.exec(l.trim()); return m && Number(m[2]) <= FILE_MAX ? [m[1]] : []; })); bad = sizes.code !== 0;
    if (small.size) {
      const r = await git(["cat-file", "--batch"], [...small].map((b) => `${b}\n`).join("")), raw = Buffer.from(r.raw);
      for (let i = 0; i < raw.length;) { const e = raw.indexOf(10, i), m = /^([0-9a-f]+) blob (\d+)$/.exec(raw.toString("latin1", i, e < 0 ? i : e)), end = e + 1 + Number(m?.[2]); if (!m || end > raw.length) break; texts.set(m[1], raw.toString("utf8", e + 1, end)); i = end + 1; }
      bad ||= r.code !== 0 || texts.size < small.size;
    }
  }
  const now = gone.map((g) => ({ name: g.name, at: g.at, commit: g.commit, task: texts.has(g.blob) ? parseTask(texts.get(g.blob)!, hide) : null })), names = new Set<string>();
  const removed = [...now, ...old.removed].sort((x, y) => y.at - x.at).filter((r) => !names.has(r.name) && !!names.add(r.name)).slice(0, LATELY);
  return { commits, removed, seen: bad ? new Map() : times, failed: bad };
}
/** For each of `todo` (a commit handed back, and when): what it changed since it left the main branch, and the first commit there
 *  since then that brings exactly this. Into `all`. */
async function landings(dir: string, now: Git, todo: (readonly [string, number])[], all: Map<string, Landed>): Promise<void> {
  const guard = await repoGuard(dir, undefined, undefined, undefined, "outside"), env = { ...gitEnv(), GIT_NO_LAZY_FETCH: "1", GIT_LITERAL_PATHSPECS: "1" };
  const git = async (cmd: string[], input?: string) => run(inFolder("git", guard, dir, cmd), { env, timeout: limit(10_000), input, quiet: true });
  /** per commit, what it gives each file it changes: mode, id and name */
  const changes = async (lines: string[]) => {
    const out = new Map<string, Set<string>>(), r = lines.length ? await git(["diff-tree", "--stdin", "-r", "-z", "--raw", "--no-renames"], lines.map((l) => `${l}\n`).join("")) : null, parts = r?.out.split("\0") ?? []; if (r && r.code !== 0) throw new Error("git diff-tree failed"); let of: Set<string> | null = null;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i].trim(); if (HEX.test(p)) { out.set(p, of = new Set()); continue; }
      const m = /^:\d{6} (\d{6}) [0-9a-f]{40,64} ([0-9a-f]{40,64}) [A-Z]$/.exec(p); if (m) of?.add(`${m[1]} ${m[2]} ${parts[++i] ?? ""}`);
    }
    return out;
  };
  const tip = now.seen.keys().next().value!, pairs: string[] = [];
  for (const [h] of todo) if (!all.get(h)?.files) { const r = await git(["merge-base", tip, h]), base = r.code === 0 ? r.out.trim() : ""; if (HEX.test(base)) pairs.push(`${h} ${base}`); }
  const own = await changes(pairs), before = (h: string) => { const k = all.get(h); return k?.files ? k.looked.seen : null; }, since = new Map(todo.map(([h, at]) => [h, [...now.seen].filter(([id, t]) => t >= at && !before(h)?.has(id)).map(([id]) => id).reverse().slice(0, SINCE_MAX)]));
  const there = await changes([...new Set([...since.values()].flat())]);
  for (const [h] of todo) {
    const files = all.get(h)?.files ?? [...(own.get(h) ?? [])], on = files.length ? since.get(h)!.find((id) => { const got = there.get(id); return !!got && files.every((f) => got.has(f)); }) : "";
    all.set(h, { files: files.length ? files : null, on: on ?? "", looked: now });
  }
}

/** The page's first line: what waits for the user, then as many as the column In progress shows, else what there is instead. `boxes`: each problem the
 *  page has a box for: how many things it names, and whether a session works on it. What nobody works on needs the user as well, thing by thing as the box counts them;
 *  a repair under way is no work of the project and is said on its own. */
function firstLine(b: Board, boxes: { n: number; works: boolean }[]): { line: string; empty: boolean } {
  const shown = b.waiting.length + b.progress.length + b.planned.length + b.done.length > 0, needs = shown ? boxes.reduce((n, x) => n + (x.works ? 0 : x.n), 0) : 0, repairs = shown ? boxes.reduce((n, x) => n + (x.works ? x.n : 0), 0) : 0, fixing = repairs ? `APAD is fixing ${count(repairs, "thing", "things")}.` : "", waits = b.waiting.length + needs, going = b.progress.filter((c) => c.state !== "waiting").length;
  if (needs) { const rest = firstLine({ ...b, waiting: [] }, boxes.filter((x) => x.works)).line; return { line: `${count(waits, "thing needs", "things need")} you.${/^Nothing here|finished lately/.test(rest) ? "" : ` ${rest}`}`, empty: false }; }
  if (waits || going || repairs) return { line: [waits && `${count(waits, "thing waits", "things wait")} for you.`, going && `${going} in progress.`, fixing].filter(Boolean).join(" "), empty: false };
  if (b.planned.length) return { line: `Nothing is in progress; ${b.planned.length} planned.`, empty: false };
  if (b.done.length) return { line: "Nothing is in progress. This was finished lately.", empty: false };
  return b.notes.length ? { line: "Nothing can be shown here now.", empty: false } : { line: "Nothing here yet: what is planned, done and finished in this project shows here.", empty: true };
}
