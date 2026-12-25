// D139 (b) to (d): what a project's work is, for the portal's Work page: what waits for the user, what is in progress, what
// is planned and what was finished lately. Read only, from the project's own files (agent/tasks/*.md, agent/ideas/BACKLOG.md),
// its main branch and the sessions the caller knows. The project may come from anybody: its files are data, read only when
// they are regular files that no link leads out to; every text is one line, bounded, with what looks like a key hidden; the
// page shows it as text, never as HTML. The record of the pipeline's stages is not read here yet: `steps` is null, which
// means "not recorded", never "passed".
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { inFolder, repoGuard } from "./gitsafe";
import { gitEnv } from "./integrate";
import { readSmallFile, run } from "./os";
import { key, plainText, real, samePath } from "./paths";
import { commonDir, findGitDir, mainBranch } from "./projects";
import { holdsKey, maskShown, redact } from "./redact";
import { limit } from "./testswitch";
import type { TurnState, TurnWhat } from "./turnmark";

export interface Card {
  kind: "task" | "session" | "idea" | "commit";
  /** a task: its file's name without `.md`; a session: APAD's id, null = not started here; a commit: its id; an idea: null */
  id: string | null;
  title: string;
  /** one sentence: where it is, or what is needed */
  text: string;
  /** what the task is for, what an idea brings */
  more: string | null;
  /** "stopped", "running" and the like come with the record; "off" = taken off the list; "open" = a session that does nothing now, or does not say */
  state: "waiting" | "progress" | "working" | "open" | "planned" | "done" | "off";
  /** ms: when it was last noted, began (a session's present state) or was finished; null = not known. `day`: only the day is known */
  at: number | null; day: boolean;
  /** the session one tap opens */
  session: string | null;
  /** an idea: whose wish it is */
  by: "user" | "claude" | null;
  /** the recorded steps of a task; null = not recorded */
  steps: null;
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
/** A session of this project that is open now; `id` null = not started in this APAD. */
export interface Open { id: string | null; title: string; startedAt: number | null; turn: { s: TurnState; at: number; what?: TurnWhat | null } | null }

const TASKS = "agent/tasks", IDEAS = "agent/ideas/BACKLOG.md", FILE_MAX = 256 * 1024, TASKS_MAX = 200, NAMES_MAX = 2000, IDEAS_MAX = 200, LATELY = 10, GIT_RETRY = 60e3, WALK = 5000;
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
export interface Task { head: string; title: string; goal: string; state: string; needs: string; at: number | null; day: boolean }
/** A task file: its title, a few `Key: text` lines, and the newest date in its log; its texts through `hide`. */
export function parseTask(text: string, hide: Mask = (t) => t): Task {
  const t: Task = { head: "", title: "", goal: "", state: "", needs: "", at: null, day: false }; let fence = false, log = false;
  for (const l of text.replace(/^\ufeff/, "").split(/\r\n|\n|\r/)) {
    if (/^\s{0,3}(```|~~~)/.test(l)) { fence = !fence; continue; }
    if (fence) continue;
    const h = /^#{1,6}\s+(.*)$/.exec(l); if (h) { if (!t.title) { t.head = h[1].trim(); t.title = hide(h[1]).replace(/^task\s*[:—–-]\s*/i, "").trim(); } log = /^log\b/i.test(h[1]); continue; }
    const k = /^(?:[-*]\s+)?\*{0,2}(Goal|State|Needs you|Log)\*{0,2}:\*{0,2}(.*)$/i.exec(l);
    if (k) { const w = k[1].toLowerCase(), v = k[2].trim(); if (w === "log") log = true; else if (w === "goal") t.goal ||= hide(v); else if (w === "state") t.state ||= v; else t.needs ||= hide(v); continue; }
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
interface Kept { values: string; hide: Mask; files: Map<string, Read<unknown>>; names: Map<string, string>; git: { sign: string; at: number; answer: Promise<Git> } | null }
const NO_GIT: Git = { commits: [], removed: [], seen: new Set(), failed: false }, HEX = /^[0-9a-f]{40,64}$/;

export class Work {
  private kept = new Map<string, Kept>();
  constructor(private secrets: () => string[]) {}

  /** The board of a listed project (`dir`: its real path). */
  async board(dir: string, open: Open[] = []): Promise<Board> {
    const secrets = this.secrets(), values = secrets.join("\0"); let kept = this.kept.get(key(dir));
    if (kept?.values !== values) this.kept.set(key(dir), kept = { values, hide: hider(secrets), files: new Map(), names: new Map(), git: null });
    const { hide, names: shownNames } = kept, all = kept, text = (t: string) => cut(hide(t)), notes: Board["notes"] = [], live = new Set<string>();
    const file = <T>(rel: string, parse: (t: string) => T): Read<T> | null => { live.add(rel); return this.file(all, dir, rel, parse); };
    const b: Board = { line: "", empty: false, waiting: [], planned: [], progress: [], done: [], notes };
    const waits = (group: Card[], c: Card) => { b.waiting.push(c); group.push(c); };
    const blank = { id: null, more: null, at: null, day: false, session: null, by: null, steps: null } satisfies Partial<Card>;

    for (const s of open) {
      const t = s.turn, c = { ...blank, kind: "session" as const, id: s.id, session: s.id, title: text(s.title) || "Session", at: t?.at ?? s.startedAt };
      if (t?.s === "ask") waits(b.progress, { ...c, state: "waiting", text: { permission: "Claude needs your permission to go on.", plan: "Claude has a plan for you to approve.", question: "Claude has a question for you.", error: "Claude has a question for you." }[t.what ?? "question"] });
      else if (t?.s === "work") b.progress.push({ ...c, state: "working", text: "Claude is working." });
      else b.progress.push({ ...c, state: "open", text: s.id === null ? "Open elsewhere on this computer." : !t ? "Open." : t.what === "error" ? "Claude stopped because of an error." : t.s === "done" ? "Claude has finished its answer." : "Open; Claude is not working." });
    }

    const { names, note, over } = taskNames(dir); if (note) notes.push({ title: null, text: note });
    if (over) notes.push({ title: null, text: `${count(over, "older task is", "older tasks are")} not shown.` });
    const known = new Set<string>(), titles = new Set<string>();
    const nameOf = (n: string) => { let s = shownNames.get(n); if (s === undefined) shownNames.set(n, s = hideName(n, hide)); return s; };
    const card = (name: string, t: Task | null): Omit<Card, "state" | "text"> => ({ ...blank, kind: "task", id: nameOf(name), title: sentence(cut(t?.title ?? "") || cut(nameOf(name).replace(/[-_]+/g, " ").trim())), more: sentence(cut(t?.goal ?? "")) || null, at: t?.at ?? null, day: t?.day ?? false });
    for (const name of names) {
      known.add(name); const r = file(`${TASKS}/${name}.md`, (t) => parseTask(t, hide)); if (!r) continue; // gone since the folder was listed
      const c = card(name, r.got); if (!r.got) { notes.push({ title: c.title, text: `This task ${r.why}` }); continue; }
      titles.add(r.got.head); const state = stateOf(r.got), own = stateOf({ ...r.got, needs: "" });
      if (state === "waiting") waits(own === "planned" || own === "progress" ? b[own] : b.done, { ...c, state, text: sentence(cut(r.got.needs)) });
      else if (state === "progress") b.progress.push({ ...c, state, text: "In progress, steps not recorded." });
      else if (state === "planned") b.planned.push({ ...c, state, text: "Planned, not started." });
      else b.done.push({ ...c, state, text: state === "done" ? "Done." : "Taken off the list." });
    }

    const git = await this.git(kept, dir); if (git.failed) notes.push({ title: null, text: "The saved changes of this project could not be read just now." });
    for (const { name, at, task } of git.removed) { // one that only got another file name is on the board already
      if (known.has(name) || (task?.head && titles.has(task.head))) continue; known.add(name);
      const done = !!task && stateOf({ ...task, needs: "" }) === "done"; b.done.push({ ...card(name, task), at, day: false, state: done ? "done" : "off", text: done ? "Done." : task ? "Taken off the list." : "Removed from the project. Its last state is not known." });
    }
    for (const c of git.commits) b.done.push({ ...blank, kind: "commit", id: c.id, title: c.title || "A change without a description", state: "done", text: "Added to the project.", at: c.at });

    const ideas = file(IDEAS, (t) => parseBacklog(t, hide)); if (ideas && !ideas.got) notes.push({ title: "The list of plans", text: `It ${ideas.why}` });
    const left = (ideas?.got ?? []).filter((i) => !i.task || !known.has(i.task)), sorted = [...left.filter((i) => i.by === "user"), ...left.filter((i) => i.by === "claude")];
    for (const i of sorted.slice(0, IDEAS_MAX)) b.planned.push({ ...blank, kind: "idea", title: sentence(cut(i.text)), more: sentence(cut(i.more)) || null, state: "planned", text: i.by === "user" ? "Asked for by you." : "Suggested by Claude.", by: i.by });
    if (sorted.length > IDEAS_MAX) notes.push({ title: null, text: `${count(sorted.length - IDEAS_MAX, "more plan is", "more plans are")} not shown.` });

    for (const f of kept.files.keys()) if (!live.has(f)) kept.files.delete(f);
    for (const n of shownNames.keys()) if (!known.has(n)) shownNames.delete(n);
    const newest = (x: Card, y: Card) => (y.at ?? 0) - (x.at ?? 0); b.done.sort(newest);
    for (const l of [b.waiting, b.progress]) l.sort((x, y) => Number(y.kind === "session") - Number(x.kind === "session") || newest(x, y)); // a session waits or works at this moment
    return { ...b, ...firstLine(b) };
  }

  /** A file of the project, taken apart; null = there is none. Read again only when its time or size changed. */
  private file<T>(kept: Kept, dir: string, rel: string, parse: (t: string) => T): Read<T> | null {
    const at = join(dir, ...rel.split("/")); let st; try { st = lstatSync(at); } catch { return null; }
    const mark = `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`, was = kept.files.get(rel) as Read<T> | undefined; if (was?.mark === mark) return was;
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
  const n = (l: Card[], f: (c: Card) => boolean) => l.filter(f).length, tasks = n(b.progress, (c) => c.state === "progress"), works = n(b.progress, (c) => c.state === "working"), idle = n(b.progress, (c) => c.state === "open"), waits = b.waiting.length;
  const now = [tasks && `${count(tasks, "task")} under way`, works && `Claude is working in ${count(works, "session")}`, waits && `${waits} ${waits === 1 ? "waits" : "wait"} for you`].filter(Boolean).join(", ");
  if (now) return { line: `${now}.`, empty: false };
  const rest = [idle && `${count(idle, "session")} open`, b.planned.length && `${b.planned.length} planned`].filter(Boolean).join(", ");
  if (rest) return { line: `Nothing is under way; ${rest}.`, empty: false };
  if (b.done.length) return { line: "Nothing is under way. This was finished lately.", empty: false };
  return b.notes.length ? { line: "Nothing can be shown here now.", empty: false } : { line: "Nothing here yet: what Claude plans, does and finishes in this project shows here.", empty: true };
}
