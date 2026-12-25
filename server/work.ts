// D139 (b) to (d): what a project's work is, for the portal's Work page: what waits for the user, what is in progress, what
// is planned and what was finished lately. Read only, from the project's own files (agent/tasks/*.md, agent/ideas/BACKLOG.md),
// its main branch and the sessions the caller knows. The project may come from anybody: its files are data, read only when
// they are regular files that no link leads out to; every text is one line, bounded, with what looks like a key hidden; the
// page shows it as text, never as HTML. How far each task is comes from the record of its stages (server/workrecord.ts); a task
// without one says "not recorded", never "passed".
import { lstatSync, readdirSync, type Stats } from "node:fs";
import { join } from "node:path";
import { inFolder, repoGuard } from "./gitsafe";
import { gitEnv } from "./integrate";
import { readSmallFile, run } from "./os";
import { key, plainText, real, samePath } from "./paths";
import { commonDir, findGitDir, mainBranch } from "./projects";
import { holdsKey, maskShown, redact } from "./redact";
import { limit } from "./testswitch";
import type { TurnState, TurnWhat } from "./turnmark";
import { breath, current, look, parseRecord, RECORD_MAX, returns, sentenceOf, type Alive, type Live, type Rec, type Station, type Visit } from "./workrecord";

export interface Card {
  kind: "task" | "session" | "idea" | "commit";
  /** a task: its file's name without `.md`; a session: APAD's id, null = not started here; a commit: its id; an idea: null */
  id: string | null;
  title: string;
  /** one sentence: where it is, or what is needed */
  text: string;
  /** what the task is for, what an idea brings */
  more: string | null;
  /** a task: "running" = a step of it runs now, "stopped" = its last step broke off, "progress" = begun, between two steps or not
   *  recorded, "off" = taken off the list; a session: "working", or "open" = it does nothing now, or does not say */
  state: "waiting" | "progress" | "running" | "stopped" | "working" | "open" | "planned" | "done" | "off";
  /** ms: when it was last noted, began (a session's present state) or was finished; null = not known. `day`: only the day is known */
  at: number | null; day: boolean;
  /** the session one tap opens */
  session: string | null;
  /** an idea: whose wish it is */
  by: "user" | "claude" | null;
  /** how many steps of a task are recorded; null = not recorded */
  steps: number | null;
}
export interface Board {
  /** the page's first line */
  line: string;
  /** nothing at all to show: only `line` */
  empty: boolean;
  /** what waits for the user: no stage of the work, so each card here is also in its own group below, there too with the state "waiting" */
  waiting: Card[];
  /** the groups, in the order of the work */
  planned: Card[]; progress: Card[]; done: Card[];
  /** what could not be read or is left out, a plain line each */
  notes: { title: string | null; text: string }[];
}
/** One task's path (D139 d). `id` of a smaller part that is a section of its file: `<task>#<number>`. */
export interface Path {
  id: string; title: string; text: string; state: Card["state"]; more: string | null; session: string | null;
  part: { id: string; title: string } | null; parts: { id: string; title: string; state: Card["state"]; text: string }[];
  visits: { at: number; station: Station; role: string; result: Visit["result"]; why: string | null; minutes: number | null; waited: number | null }[];
  /** null = no step is recorded and nothing waits; "waiting" also between two steps: only `state` says that it waits for the user */
  now: { station: Station | null; state: "running" | "waiting" | "stopped" | "done"; since: number | null } | null;
  tries: number; notes: Board["notes"];
}
/** Who works in a project: its open sessions, the Claude Code sessions that live on this computer, and whether these are all. */
export interface Who { open: Open[]; alive: Alive[]; sure: boolean }
/** A session of this project that is open now; `id` null = not started in this APAD; `sid`: Claude Code's id of it. */
export interface Open { sid?: string | null; id: string | null; title: string; startedAt: number | null; turn: { s: TurnState; at: number; what?: TurnWhat | null } | null }

const TASKS = "agent/tasks", IDEAS = "agent/ideas/BACKLOG.md", FILE_MAX = 256 * 1024, TASKS_MAX = 200, NAMES_MAX = 2000, IDEAS_MAX = 200, LATELY = 10, GIT_RETRY = 60e3, WALK = 5000, PARTS_MAX = 100, VISITS_MAX = 500, DAY = 24 * 3600e3;
const HIDDEN = "(hidden: it looks like a password or key)";

// What looks like a key is hidden in the text as the file or git has it. Only then is the text cut, split or changed: a key in
// two halves, with other signs in it, or without the name that stood before it is not recognised.
type Mask = (t: string) => string;
const COLOUR = /\x1b\[[0-9;]{0,20}m/g; // as maskShown takes them out: after plainText their rest would stand inside a key
/** One whole text of the project on one line, with what looks like a key hidden. A saved secret counts also as plainText leaves it. */
const hider = (values: string[]): Mask => {
  const all = [...new Set([...values, ...values.map(plainText)])];
  return (t) => { const one = maskShown(redact(plainText(t.replace(COLOUR, "")), all), all); return holdsKey(one) ? HIDDEN : one; };
};
/** A hidden text at the length the page takes. */
const cut = (s: string, max = 300) => (s.length > max ? `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : s);
/** A file's name: as any text, but words and numbers joined by `-` or `_` are no random run, however long. */
function hideName(n: string, hide: Mask): string {
  const p = plainText(n), m = hide(p), low = p.toLowerCase(); if (m === p) return p;
  return p.split(/[-_]+/).every((w) => /^(\p{Lu}?\p{Ll}*|\p{Lu}+)\d{0,5}\p{Ll}{0,2}$/u.test(w)) && !holdsKey(p) && hide(low) === low && m === "…" ? p : m;
}
/** The first word with a capital, unless it is a name of its own kind (`iPhone`, `v1.2`, `web/app.js`). */
const sentence = (t: string) => (/^\p{Ll}+(?=[\s,:;]|$)/u.test(t) ? t[0].toUpperCase() + t.slice(1) : t);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** `head`: its title as the file has it, only to compare with another file's; never shown */
export interface Task { head: string; title: string; goal: string; state: string; needs: string; at: number | null; day: boolean; /** its sections `Step <n>:` */ steps: { n: number; title: string }[]; /** the task it is a part of */ part: string }
/** A task file: its title, a few `Key: text` lines, and the newest date in its log; its texts through `hide`. */
export function parseTask(text: string, hide: Mask = (t) => t): Task {
  const t: Task = { head: "", title: "", goal: "", state: "", needs: "", at: null, day: false, steps: [], part: "" }; let fence = false, log = false;
  for (const l of text.replace(/^\ufeff/, "").split(/\r\n|\n|\r/)) {
    if (/^\s{0,3}(```|~~~)/.test(l)) { fence = !fence; continue; }
    if (fence) continue;
    const h = /^#{1,6}\s+(.*)$/.exec(l); if (h) { if (!t.title) { t.head = h[1].trim(); t.title = hide(h[1]).replace(/^task\s*[:—–-]\s*/i, "").trim(); } const s = /^step\s+(\d{1,4})\b/i.exec(h[1]); if (s && Number(s[1]) && t.steps.length < PARTS_MAX && !t.steps.some((x) => x.n === Number(s[1]))) t.steps.push({ n: Number(s[1]), title: hide(h[1]).replace(/^step\s+\d+\s*[:.—–-]*\s*/i, "") }); log = /^log\b/i.test(h[1]); continue; }
    const k = /^(?:[-*]\s+)?\*{0,2}(Goal|State|Needs you|Part of|Log)\*{0,2}:\*{0,2}(.*)$/i.exec(l);
    if (k) { const w = k[1].toLowerCase(), v = k[2].trim(); if (w === "log") log = true; else if (w === "goal") t.goal ||= hide(v); else if (w === "state") t.state ||= v; else if (w === "part of") t.part ||= v.replace(/^[`"']+|[`"'.]+$/g, "").replace(/^.*[\\/]/, "").replace(/\.md$/i, ""); else t.needs ||= hide(v); continue; }
    const d = log && /^\s*[-*]\s+(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?(?!\d)/.exec(l); if (!d) continue;
    const [y, m, dd, hh, mm] = d.slice(1).map((x) => Number(x ?? 0)), at = new Date(y, m - 1, dd, hh, mm);
    if (at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === dd && hh < 24 && mm < 60 && at.getTime() >= (t.at ?? -Infinity)) { t.at = at.getTime(); t.day = !d[4]; }
  }
  return t;
}
const DONE = /^(done|finished|completed?|closed)[\s.,;:!()—–-]*((on|in|since|at)?\s*\d{4}-\d\d-\d\d([ T]\d\d:\d\d(:\d\d)?Z?)?[\s.,;:!()—–-]*)?$/i;
/** Where a task's own lines put it. What it needs from the user comes first; done is only a State that says nothing else but
 *  its date: "done, not merged yet" and "Done: no" are not. */
export function stateOf(t: Task): "done" | "off" | "waiting" | "progress" | "planned" {
  const s = t.state.replace(/[*_`]/g, "").trim();
  if (t.needs && !/^(no|none|nothing|-|—)\.?$/i.test(t.needs)) return "waiting";
  if (DONE.test(s)) return "done";
  if (/^(withdrawn|dropped|cancell?ed|rejected|abandoned)\b/i.test(s)) return "off";
  return t.at !== null || !/^($|open|planned|todo|to do|new|not started)\W*$/i.test(s) ? "progress" : "planned";
}
export interface Idea { text: string; more: string; by: "user" | "claude"; task: string | null }
/** The open lines of a backlog: `- [todo] [asked|idea] <idea> — <what it brings>`. A line without the second mark counts as asked. Each whole line through `hide`, without its mark for a task: the mark is no part of what is said. */
export function parseBacklog(text: string, hide: Mask = (t) => t): Idea[] {
  const out: Idea[] = [];
  for (const l of text.replace(/^\ufeff/, "").split(/\r\n|\n|\r/)) {
    const m = /^[-*]\s+\[todo\]\s*(?:\[(asked|idea)\]\s*)?(.*)$/i.exec(l); if (!m) continue;
    const TASK = /\(task:\s*([^()]{1,200})\)/i, task = TASK.exec(m[2]), t = hide(m[2].replace(TASK, " ")).trim(), i = t.lastIndexOf(" — ");
    if (t) out.push({ text: i > 0 ? t.slice(0, i) : t, more: i > 0 ? t.slice(i + 3) : "", by: m[1]?.toLowerCase() === "idea" ? "claude" : "user", task: task?.[1].trim().replace(/\.md$/i, "") ?? null });
  }
  return out;
}

/** `task` null = its last text could not be read. `seen`: the commits looked through for `removed`; none after a failure. */
interface Git { commits: { id: string; at: number; title: string }[]; removed: { name: string; at: number; commit: string; task: Task | null }[]; seen: Set<string>; failed: boolean }
type Read<T> = { mark: string; got: T | null; why: string };
/** What is known of a project, its texts hidden already by the secrets of `values`. */
interface Kept { values: string; hide: Mask; files: Map<string, Read<unknown>>; records: Map<string, Read<Rec>>; /** the runs that have not ended */ live: Map<string, { mark: string; got: Live | null }>; /** time and size of every file looked at last */ marks: Map<string, string>; names: Map<string, string>; git: { sign: string; at: number; answer: Promise<Git> } | null }
const NO_GIT: Git = { commits: [], removed: [], seen: new Set(), failed: false }, HEX = /^[0-9a-f]{40,64}$/;

export class Work {
  private kept = new Map<string, Kept>();
  constructor(private secrets: () => string[]) {}

  /** All that is known of the tasks of a listed project (`dir`: its real path). */
  private async gather(dir: string, who: Who): Promise<Known> {
    const secrets = this.secrets(), values = secrets.join("\0"); let kept = this.kept.get(key(dir));
    if (kept?.values !== values) this.kept.set(key(dir), kept = { values, hide: hider(secrets), files: new Map(), records: new Map(), live: new Map(), marks: new Map(), names: new Map(), git: null });
    const { hide, names: shownNames } = kept, notes: Board["notes"] = [], live = new Set<string>(), pause = breath(), now = Date.now(), tasks: Item[] = [], all = kept;
    const file = <T>(rel: string, parse: (t: string) => T): Read<T> | null => { live.add(rel); return this.file(all, dir, rel, parse); };
    const nameOf = (n: string) => { let s = shownNames.get(n); if (s === undefined) shownNames.set(n, s = hideName(n, hide)); return s; };
    const git = await this.git(kept, dir); if (git.failed) notes.push({ title: null, text: "The saved changes of this project could not be read just now." });
    const pipe = recordsOf(dir); if (pipe.note) notes.push({ title: null, text: pipe.note });
    const add = async (name: string, t: Task | null, gone: Item["gone"], at: number | null) => {
      const title = (rec: Rec | null) => sentence(cut(t?.title ?? "") || (rec ? cut(shown(rec, rec.title, hide)) : "") || cut(nameOf(name).replace(/[-_]+/g, " ").trim())), r = pipe.names.has(name) ? await this.record(all, pipe.at, name, now, pause) : null, rec = r?.got ?? null;
      const visits = rec ? look(rec.runs, (run) => (pipe.runs.has(run) ? liveOf(all, join(pipe.at, "live", run), run) : null), who.alive, who.sure, now) : [], built = rec?.places.filter((p) => p.built) ?? [];
      const it: Item = { name, id: nameOf(name), title: title(rec), t, gone, at, rec, broken: r && !rec ? r.why : "", visits, added: built.length > 0 && built.every((p) => git.seen.has(p.head)), where: null! };
      it.where = whereIs(it, hide, now); tasks.push(it); if (it.broken) notes.push({ title: it.title, text: `The record of its steps ${it.broken}` });
    };

    const { names, note, over } = taskNames(dir); if (note) notes.push({ title: null, text: note });
    if (over) notes.push({ title: null, text: `${count(over, "older task is", "older tasks are")} not shown.` });
    const known = new Set<string>(), titles = new Set<string>(), bare = (h: string) => plainText(h).replace(/^task\s*:\s*/i, "");
    for (const name of names) {
      await pause(); known.add(name); const r = file(`${TASKS}/${name}.md`, (t) => parseTask(t, hide)); if (!r) continue; // gone since the folder was listed
      if (r.got) { titles.add(bare(r.got.head)); await add(name, r.got, "", r.got.at); continue; }
      notes.push({ title: sentence(cut(nameOf(name).replace(/[-_]+/g, " ").trim())), text: `This task ${r.why}` }); // what is recorded of it still shows
      if (pipe.names.has(name)) { await add(name, null, "unread", null); if (!tasks.at(-1)!.visits.length) tasks.pop(); }
    }
    for (const { name, at, task } of git.removed) if (!known.has(name) && !(task?.head && titles.has(bare(task.head)))) { known.add(name); await add(name, task, "removed", at); } // one that only got another file name is there already
    for (const name of pipe.names) { // its file is only on another branch, or was removed long ago
      if (known.has(name)) continue; known.add(name); await add(name, null, "elsewhere", null);
      const it = tasks.at(-1)!; if (!it.visits.length || titles.has(bare(it.rec!.title))) tasks.pop();
    }
    const ideas = file(IDEAS, (t) => parseBacklog(t, hide)); if (ideas && !ideas.got) notes.push({ title: "The list of plans", text: `It ${ideas.why}` });
    for (const f of [kept.files, kept.marks]) for (const k of f.keys()) if (!live.has(k) && !pipe.names.has(k.slice(RECORD.length))) f.delete(k);
    for (const n of kept.live.keys()) if (!pipe.runs.has(n)) kept.live.delete(n);
    for (const n of kept.records.keys()) if (!pipe.names.has(n)) kept.records.delete(n);
    for (const n of shownNames.keys()) if (!known.has(n)) shownNames.delete(n);
    return { hide, notes, tasks, git, known, ideas: (ideas?.got ?? []).filter((i) => !i.task || !known.has(i.task)), marks: kept.marks };
  }

  /** The board of a listed project. */
  async board(dir: string, who: Who = NOBODY): Promise<Board> { return this.boardOf(await this.gather(dir, who), who.open); }

  private boardOf(k: Known, open: Open[]): Board {
    const b: Board = { line: "", empty: false, waiting: [], planned: [], progress: [], done: [], notes: [...k.notes] }, waits = (group: Card[], c: Card) => { b.waiting.push(c); group.push(c); };
    const blank = { id: null, more: null, at: null, day: false, session: null, by: null, steps: null } satisfies Partial<Card>;
    for (const s of open) {
      const t = s.turn, c = { ...blank, kind: "session" as const, id: s.id, session: s.id, title: cut(k.hide(s.title)) || "Session", at: t?.at ?? s.startedAt };
      if (t?.s === "ask") waits(b.progress, { ...c, state: "waiting", text: ASKED[t.what ?? "question"] });
      else if (t?.s === "work") b.progress.push({ ...c, state: "working", text: "Claude is working." });
      else b.progress.push({ ...c, state: "open", text: s.id === null ? "Open elsewhere on this computer." : !t ? "Open." : t.what === "error" ? "Claude stopped because of an error." : t.s === "done" ? "Claude has finished its answer." : "Open; Claude is not working." });
    }
    for (const it of k.tasks) {
      const { state, group, text } = it.where, v = it.where.state === "done" || it.where.state === "off" ? null : current(it.visits), at = v && (v.result === "running" || (v.result === null && v.r.end === null) ? v.at : v.ended);
      const c: Card = { ...blank, kind: "task", id: it.id, title: it.title, text, more: sentence(cut(it.t?.goal ?? "")) || null, state, at: at || it.at || (it.visits.at(-1)?.ended ?? null), day: !at && !it.gone && !!it.t?.day, steps: it.visits.length || null };
      if (state === "waiting") waits(b[group], c); else b[group].push(c);
    }
    for (const c of k.git.commits) b.done.push({ ...blank, kind: "commit", id: c.id, title: c.title || "A change without a description", state: "done", text: "Added to the project.", at: c.at });
    const sorted = [...k.ideas.filter((i) => i.by === "user"), ...k.ideas.filter((i) => i.by === "claude")];
    for (const i of sorted.slice(0, IDEAS_MAX)) b.planned.push({ ...blank, kind: "idea", title: sentence(cut(i.text)), more: sentence(cut(i.more)) || null, state: "planned", text: i.by === "user" ? "Asked for by you." : "Suggested by Claude.", by: i.by });
    if (sorted.length > IDEAS_MAX) b.notes.push({ title: null, text: `${count(sorted.length - IDEAS_MAX, "more plan is", "more plans are")} not shown.` });
    const newest = (x: Card, y: Card) => (y.at ?? 0) - (x.at ?? 0); b.done.sort(newest);
    for (const l of [b.waiting, b.progress]) l.sort((x, y) => Number(y.kind === "session") - Number(x.kind === "session") || newest(x, y)); // a session waits or works at this moment
    return { ...b, ...firstLine(b) };
  }

  /** One task's path; null = there is no such task, or its name is hidden and so not the only one of it. */
  async path(dir: string, id: string, who: Who = NOBODY): Promise<Path | null> {
    const k = await this.gather(dir, who), only = (i: string) => { const l = k.tasks.filter((x) => x.id === i); return l.length === 1 ? l[0] : null; };
    let it = only(id), step: Task["steps"][number] | null = null; const m = it ? null : /^(.+)#(\d{1,4})$/s.exec(id);
    if (m) { it = only(m[1]); step = it?.t?.steps.find((s) => s.n === Number(m[2])) ?? null; if (!step) it = null; }
    if (!it) return null;
    const pause = breath(), all = step ? it.visits.filter((v) => v.r.step === step.n) : it.visits, back = returns(all), v = current(all), newest = all.slice(-VISITS_MAX), notes: Path["notes"] = [], say = (text: string) => { notes.push({ title: null, text }); };
    const where = step ? partOf(it, step.n, k.hide) : it.where, visits: Path["visits"] = [];
    for (const x of newest) { await pause(); visits.push({ at: x.at, station: x.r.station, role: x.r.role, result: x.result, why: whyOf(x, k.hide) || null, minutes: x.minutes, waited: x.waited }); }
    if (it.broken) say(`The record of its steps ${it.broken}`);
    if (it.rec?.cut) say("The oldest steps are no longer in the record.");
    if (all.length > newest.length) say(`${count(all.length - newest.length, "older step is", "older steps are")} not shown.`);
    if (it.rec?.bad) say(`${count(it.rec.bad, "line")} of the record could not be read.`);
    if (it.rec?.strange) say(`${count(it.rec.strange, "step")} of a kind this page does not know ${it.rec.strange === 1 ? "is" : "are"} not shown.`);
    // the session of the step it is at; while that one asks, the step waits too
    const s = v?.r.sid ? who.open.find((o) => o.id !== null && o.sid === v.r.sid) ?? null : null, asks = v?.result === "running" && s?.turn?.s === "ask" ? s.turn : null, last = Math.max(0, ...all.map((x) => x.ended ?? 0)) || null;
    const at = (state: NonNullable<Path["now"]>["state"], since: number | null) => ({ station: v?.r.station ?? null, state, since });
    const now = where.state === "waiting" ? at("waiting", null) : where.state === "done" ? at("done", last ?? it.at) : !v ? null : asks ? at("waiting", asks.at) : v.result === "running" ? at("running", v.at) : where.state === "off" || v.result === "stopped" || v.result === null ? at("stopped", v.ended) : at("waiting", v.ended);
    const up = !step && it.t?.part && it.t.part !== it.name ? k.tasks.find((x) => x.name === it!.t!.part) : null, brief = (x: Item) => ({ id: x.id, title: x.title });
    const parts = step ? [] : [...(it.t?.steps ?? []).map((x) => { const p = partOf(it!, x.n, k.hide); return { id: `${it!.id}#${x.n}`, title: sentence(cut(x.title)) || `Step ${x.n}`, state: p.state, text: p.text }; }),
      ...k.tasks.filter((x) => x !== it && x.t?.part === it!.name).slice(0, PARTS_MAX).map((x) => ({ ...brief(x), state: x.where.state, text: x.where.text }))];
    return { id, title: step ? sentence(cut(step.title)) || `Step ${step.n}` : it.title, text: asks ? ASKED[asks.what ?? "question"] : where.text, state: where.state, more: step ? null : sentence(cut(it.t?.goal ?? "")) || null, session: s?.id ?? null, part: step ? brief(it) : up ? brief(up) : null, parts, visits, now, tries: back.tries, notes };
  }

  // ---- what changed, for the pages that are open ----
  private pages = new Map<string, { path: string; asked: number; next: number; seen: string }>(); private ticking = false;
  /** The mark of all that an answer without its sessions is made of: also what changes by itself, a process that ended or a step without a sign. */
  private async sign(dir: string, who: Who): Promise<string> { const k = await this.gather(dir, who); return new Bun.CryptoHasher("sha256").update(JSON.stringify([this.boardOf(k, []), [...k.marks]])).digest("hex"); }
  /** A page asks about this project; called before its answer is made, so that no change falls in between. */
  async asked(path: string, who: Who): Promise<void> {
    const now = performance.now(); this.pages.delete(path); while (this.pages.size >= PAGES) this.pages.delete(this.pages.keys().next().value!);
    const page = { path, asked: now, next: now + 1000, seen: "" }; this.pages.set(path, page); page.seen = await this.sign(path, who);
  }
  /** Called once a second while a page is connected: looks at each project a page asked about, every second in the first
   *  minute, then every 5. `who` null = no longer listed. */
  async tick(who: (path: string) => Who | null, changed: (path: string) => void): Promise<void> {
    if (this.ticking) return; this.ticking = true;
    try {
      for (const p of [...this.pages.values()]) {
        const now = performance.now(); if (!p.seen || now < p.next - 100) continue;
        const w = who(p.path); if (!w || now - p.asked > WATCHED) { this.pages.delete(p.path); continue; }
        p.next = now + (now - p.asked < 60e3 ? 1000 : 5000); const sign = await this.sign(p.path, w);
        if (sign !== p.seen && this.pages.get(p.path) === p) { p.seen = sign; changed(p.path); }
      }
    } finally { this.ticking = false; }
  }

  /** A file of the project, taken apart; null = there is none. Read again only when its time or size changed. */
  private file<T>(kept: Kept, dir: string, rel: string, parse: (t: string) => T): Read<T> | null {
    const at = join(dir, ...rel.split("/")); let st; try { st = lstatSync(at); } catch { return null; }
    const mark = markOf(st), was = kept.files.get(rel) as Read<T> | undefined; kept.marks.set(rel, mark); if (was?.mark === mark) return was;
    const no = (why: string): Read<T> => ({ mark, got: null, why }), LINK = "is a link to another place, so it is not shown.";
    const read = (): Read<T> => {
      if (st.isSymbolicLink() || !own(dir, rel)) return no(LINK);
      const r = readSmallFile(at, FILE_MAX, st); if ("not" in r) return no(r.not === "big" ? "is too large to show." : "could not be read.");
      return r.text.includes("\0") ? no("could not be read: it is not a text file.") : { mark, got: parse(r.text), why: "" };
    };
    const now = read(); // a stick's clock ticks every 2 s: a file changed this moment can change again under the same time
    if (Date.now() - st.mtimeMs > 3000) kept.files.set(rel, now as Read<unknown>); else kept.files.delete(rel);
    return now;
  }

  /** The record of the task `name`, taken apart; null = there is none. */
  private async record(kept: Kept, base: string, name: string, now: number, pause: () => Promise<void> | void): Promise<Read<Rec> | null> {
    const at = join(base, `t-${name}.jsonl`); let st; try { st = lstatSync(at); } catch { return null; }
    const mark = markOf(st), was = kept.records.get(name); kept.marks.set(RECORD + name, mark); if (was?.mark === mark && now < (was.got?.next ?? Infinity)) return was;
    const no = (why: string): Read<Rec> => ({ mark, got: null, why }), read = async (): Promise<Read<Rec>> => {
      if (st.isSymbolicLink()) return no("is a link to another place, so it is not shown.");
      const r = readSmallFile(at, RECORD_MAX, st); if ("not" in r) return no(r.not === "big" ? "is too large to show." : "could not be read.");
      const got = await parseRecord(r.text, name, now, pause); return got ? { mark, got, why: "" } : no("could not be read.");
    };
    const got = await read(); if (Date.now() - st.mtimeMs > 3000) kept.records.set(name, got); else kept.records.delete(name); // as in file()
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
}

/** A task: its file's text (null = not read) and its record. `gone`: "removed" from the main branch, "unread" = its file is there
 *  but cannot be read, "elsewhere" = only the record knows it. `at`: noted, or removed. `added`: what was built is on the main branch. */
interface Item { name: string; id: string; title: string; t: Task | null; gone: "" | "removed" | "unread" | "elsewhere"; at: number | null; rec: Rec | null; broken: string; visits: Visit[]; added: boolean; where: Where }
interface Where { state: Card["state"]; group: "planned" | "progress" | "done"; text: string }
interface Known { hide: Mask; notes: Board["notes"]; tasks: Item[]; git: Git; known: Set<string>; ideas: Idea[]; marks: Map<string, string> }
const NOBODY: Who = { open: [], alive: [], sure: false }, RECORD = "record:", PAGES = 8, RUNS_MAX = 500, WATCHED = 12 * 3600e3;
const ASKED: Record<TurnWhat, string> = { permission: "Claude needs your permission to go on.", plan: "Claude has a plan for you to approve.", question: "Claude has a question for you.", error: "Claude has a question for you." };
const markOf = (st: Stats) => `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`;

const said = new WeakMap<object, { hide: Mask; text: string }>();
/** The one text of a run or a record, hidden; looked through once. */
function shown(of: object, raw: string, hide: Mask): string { let s = said.get(of); if (s?.hide !== hide) said.set(of, s = { hide, text: raw && hide(raw) }); return s!.text; }
const whyOf = (v: Visit, hide: Mask) => cut(shown(v.r, v.r.why, hide)); // why a step ended as it did
const sayAt = (visits: Visit[], hide: Mask): string => { const v = current(visits)!; return sentenceOf(v, returns(visits).fixing.has(v), v.result === "fail" ? whyOf(v, hide) : ""); };

/** Where a task is: what it needs from the user, a step that runs, its own State, then the last step of the record. */
function whereIs(it: Item, hide: Mask, now: number): Where {
  const v = current(it.visits), runs = v?.result === "running", steps = (): Where => ({ state: runs ? "running" : v!.result === "stopped" ? "stopped" : "progress", group: "progress", text: it.added && v!.result === "pass" ? "Added to the project." : sayAt(it.visits, hide) });
  const own = it.t ? stateOf({ ...it.t, needs: "" }) : null;
  if (it.t && !it.gone && stateOf(it.t) === "waiting") return { state: "waiting", group: own === "done" || own === "off" ? "done" : own === "planned" && !v ? "planned" : "progress", text: sentence(cut(it.t.needs)) };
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
/** Where a smaller part of it is that is a section of its file: only the runs that name its number tell. */
function partOf(it: Item, n: number, hide: Mask): Where {
  const visits = it.visits.filter((v) => v.r.step === n), v = current(visits), over = it.where.state === "done";
  if (!v) return over ? { state: "done", group: "done", text: "Done." } : { state: "planned", group: "planned", text: "Its steps are not recorded." };
  return { state: v.result === "running" ? "running" : over ? "done" : v.result === "stopped" ? "stopped" : v.result === "pass" && current(it.visits)!.result !== "fail" ? "done" : "progress", group: "progress", text: sayAt(visits, hide) };
}

/** The folder of the records, in the git folder that all worktrees share, and the names of the tasks that have one, newest first. */
function recordsOf(dir: string): { at: string; runs: Set<string>; names: Set<string>; note: string } {
  const git = findGitDir(dir), common = git && real(commonDir(git)), at = common ? join(common, "pipeline") : "", none = { at, runs: new Set<string>(), names: new Set<string>(), note: "" };
  try { if (!common || !lstatSync(at)) return none; } catch { return none; }
  const mine = (p: string) => { const r = real(p); return !!r && samePath(r, p); }; if (!mine(at)) return { ...none, note: "The record of this project's steps is a link to another place, so it is not shown." };
  try {
    const seen = readdirSync(at).filter((n) => /^t-.+\.jsonl$/.test(n)).sort().slice(0, NAMES_MAX).map((n) => { let t = 0; try { t = lstatSync(join(at, n)).mtimeMs; } catch {} return { n: n.slice(2, -6), t }; }).sort((x, y) => y.t - x.t).slice(0, TASKS_MAX);
    let runs: string[] = []; try { if (mine(join(at, "live"))) runs = readdirSync(join(at, "live")).filter((n) => /^[0-9a-f]{12}$/.test(n)).slice(0, RUNS_MAX); } catch {} // none runs now
    return { at, runs: new Set(runs), names: new Set(seen.map((x) => x.n)), note: "" };
  } catch { return { ...none, note: "The record of this project's steps could not be read." }; }
}
/** The file of the run `run` that has not ended; null = there is none. */
function liveOf(kept: Kept, at: string, run: string): Live | null {
  let st; try { st = lstatSync(at); } catch { return null; } const mark = markOf(st), was = kept.live.get(run); if (was?.mark === mark) return was.got;
  let j: any = null; if (st.isFile()) { const r = readSmallFile(at, 16 * 1024); try { if ("text" in r) j = JSON.parse(r.text); } catch {} }
  const got = st.isFile() ? { at: st.mtimeMs, agent: typeof j?.agent === "string", pid: Number.isInteger(j?.pid) && j.pid > 0 && j.pid < 2 ** 31 ? j.pid as number : null, born: typeof j?.born === "string" ? j.born as string : "" } : null;
  if (Date.now() - st.mtimeMs > 3000) kept.live.set(run, { mark, got }); else kept.live.delete(run); return got;
}

/** Is `rel` in the project itself, no link or junction on the way? */
const own = (dir: string, rel: string) => { const at = join(dir, ...rel.split("/")), r = real(at); return !!r && samePath(r, at); };

/** The task files, newest first; `over`: how many more there are. */
function taskNames(dir: string): { names: string[]; note: string; over: number } {
  const at = join(dir, ...TASKS.split("/")); let all: string[]; try { lstatSync(at); } catch { return { names: [], note: "", over: 0 }; }
  if (!own(dir, TASKS)) return { names: [], note: "The folder with this project's tasks is a link to another place, so they are not shown.", over: 0 };
  try { all = readdirSync(at).filter((n) => /^[^.].*\.md$/i.test(n) && !/^readme\.md$/i.test(n) && n.endsWith(".md")); } catch { return { names: [], note: "The folder with this project's tasks could not be read.", over: 0 }; }
  const seen = all.sort().slice(0, NAMES_MAX).map((n) => { let t = 0; try { t = lstatSync(join(at, n)).mtimeMs; } catch {} return { n: n.slice(0, -3), t }; }).sort((x, y) => y.t - x.t);
  return { names: seen.slice(0, TASKS_MAX).map((x) => x.n), note: "", over: Math.max(0, all.length - TASKS_MAX) };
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
  return { commits, removed, seen: bad ? new Set() : new Set(times.keys()), failed: bad };
}

/** The page's first line: what is under way and what waits, else what there is instead. */
function firstLine(b: Board): { line: string; empty: boolean } {
  const n = (l: Card[], f: (c: Card) => boolean) => l.filter(f).length, tasks = n(b.progress, (c) => c.state === "progress" || c.state === "running"), off = n(b.progress, (c) => c.state === "stopped"), works = n(b.progress, (c) => c.state === "working"), idle = n(b.progress, (c) => c.state === "open"), waits = b.waiting.length;
  const now = [tasks && `${count(tasks, "task")} under way`, off && `${tasks ? off : count(off, "task")} stopped`, works && `Claude is working in ${count(works, "session")}`, waits && `${waits} ${waits === 1 ? "waits" : "wait"} for you`].filter(Boolean).join(", ");
  if (now) return { line: `${now}.`, empty: false };
  const rest = [idle && `${count(idle, "session")} open`, b.planned.length && `${b.planned.length} planned`].filter(Boolean).join(", ");
  if (rest) return { line: `Nothing is under way; ${rest}.`, empty: false };
  if (b.done.length) return { line: "Nothing is under way. This was finished lately.", empty: false };
  return b.notes.length ? { line: "Nothing can be shown here now.", empty: false } : { line: "Nothing here yet: what Claude plans, does and finishes in this project shows here.", empty: true };
}
