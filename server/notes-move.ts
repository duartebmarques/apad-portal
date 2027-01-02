// D101 (n) The move of a project's plan into its private notes, and the way back. What moves: agent/STATUS.md, agent/tasks/*.md and
// agent/ideas/BACKLOG.md, to agent/private/work/ with the same names. Which place counts is said by the first line of work/README.md alone
// (STATE_MARK, `lookUp` in server/place.ts).
//   in    copy → sync, and read GitHub's files back → the marker, sync → what was written at the old place since → pointer lines in, files out, commit
//   back  what was written at the old place → the guard → STATE_BEGUN, sync → into the project, commit → archive/ → the marker, sync → work/ emptied
// Every step reads the marker, the project's history and the files, and does what is missing; it can be done twice. Before the first change all
// files it may touch are copied into a folder of its own (`write`), and it holds the lock of the notes' sync from the first look to the last write.
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { projectPlaybook } from "./agents";
import { loadNotes } from "../tools/leak-check";
import { gitAt, holdNotes, inNotes, notesAt, readBack, sync, textJudge, type Ctx, type Result } from "./notes";
import { endAfter, joinText, kindOf, secondName, treeFrom } from "./notes-both";
import { today } from "./notes-devices";
import { SECOND } from "./notes-start";
import { MAX_NOTE, runGit, type GitCtx } from "./notegit";
import { replaceFile } from "./os";
import { machineSessions, projectOf, repoKey, sessionsAlive } from "./parallel";
import { nameProblem, real, samePath } from "./paths";
import { commonDir, findGitDir, itself, lookUp, STATE_AWAY, STATE_MARK } from "./place";

export const STATE_BACK = "agent-work: back";
/** A later line of work/README.md while a way back is under way: the playbook's bin/land lets the project's commit of it pass. */
export const STATE_BEGUN = "agent-work-back: begun";
const WORDS_IN = "The plan and state of this project lie here, under the names they had in its agent/ folder: STATUS.md, tasks/, ideas/. One place for every branch, worktree and device.";
const WORDS_BACK = "The plan and state of this project lie in the project again, in its agent/ folder. What was here is in archive/.";
const STATUS = "STATUS.md", BACKLOG = "ideas/BACKLOG.md", README = "README.md", POINTER = Buffer.from(`${STATE_AWAY}\n`), QUIET_S = 10;

export interface Options { /** false: the project's history is left for a commit made by hand */ commit?: boolean; /** Claude Code's folder, for its list of open sessions */ login?: string; /** told after each step; for tests */ at?: (step: string) => unknown; /** told right before a file is compared and written; for tests */ write?: (file: string) => void; /** told right after files were read for a decision: a folder, or one file; for tests */ read?: (what: string) => void }
export interface Outcome { ok: boolean; lines: string[]; /** why nothing, or nothing more, was done */ stops: string[]; /** where the plan counts now */ kind: "project" | "private" | "absent" | "none"; /** nothing is left to do */ done: boolean }
/** `bytes` and `id`: as git has it; `raw`: as it lies there. `was`: git's id of the version it was written on from, "" = none known. */
interface Source { key: string; from: string; rel: string; bytes: Buffer; id: string; raw: Buffer; was: string }
/** `was`: the plan's files where the worktree's branch began; `had`: the versions the main checkout's branch has had since. */
interface Tree { key: string; dir: string; from: string; was: Map<string, string>; had: Map<string, string> }
type Files = Map<string, Buffer>;
type Root = "agent" | "work" | "archive";

class Stop extends Error {}
const idOf = (b: Uint8Array, length = 40) => createHash(length === 64 ? "sha256" : "sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
const codeOf = (e: unknown) => String((e as { code?: string })?.code ?? e);
const at = (d: string, rel: string) => join(d, ...rel.split("/"));
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** null = it is not there; what cannot be told stops the run, here and in the next two. */
function stat(p: string) {
  try { return lstatSync(p); } catch (e) {
    if (["ENOENT", "ENOTDIR"].includes(codeOf(e))) return null;
    throw new Stop(`${p} could not be looked at (${codeOf(e)})`);
  }
}
function bytesAt(p: string): Buffer | null {
  const st = stat(p);
  if (st && !st.isFile()) throw new Stop(`${p} is a link or no file`);
  try { return st && readFileSync(p); } catch (e) { throw new Stop(`${p} could not be read (${codeOf(e)})`); }
}
function namesIn(d: string): string[] {
  try { return readdirSync(d).sort(); } catch (e) {
    if (codeOf(e) === "ENOENT") return [];
    throw new Stop(`the folder ${d.replace(/[\\/]$/, "")} could not be listed (${codeOf(e)}), so nobody knows what is in it`);
  }
}
const filesIn = (d: string, rel = ""): string[] => namesIn(at(d, rel)).flatMap((n) => (stat(at(d, rel + n))?.isDirectory() ? filesIn(d, `${rel}${n}/`) : [rel + n]));
const firstLine = (b: Uint8Array | null) => (b ? Buffer.from(b).toString("utf8").replace(/^\ufeff/, "").split(/\r?\n/, 1)[0].trim() : "");
/** A text without the pointer line, where one was written below it. */
const textIn = (b: Buffer): Buffer => (firstLine(b) !== STATE_AWAY ? b : b.includes(10) ? b.subarray(b.indexOf(10) + 1) : Buffer.alloc(0));
const isPointer = (b: Buffer) => firstLine(b) === STATE_AWAY && !textIn(b).toString("utf8").trim();
/** A file of the plan, a second version of one too. */
const isPlan = (rel: string) => rel.endsWith(".md") && /^(STATUS|ideas\/BACKLOG|tasks\/[^/]+)$/.test(rel.replace(/\.md$/, "").replace(SECOND, ""));
const BEGUN = new RegExp(`^${STATE_BEGUN}[ \\t]*(?:\\r?\\n|$)`, "gm"), MARKER = /^Marker: ([0-9a-f]+)\r?\n?/m;
const numberIn = (b: Buffer | null) => MARKER.exec(b?.toString("utf8") ?? "")?.[1] ?? "";
const sameFiles = (a: Files, b: Files) => a.size === b.size && [...a].every(([rel, t]) => b.get(rel)?.equals(t));
/** `b` has every line of `a`, in the same order. */
function goesOn(a: Buffer, b: Buffer): boolean {
  const has = b.toString("utf8").split(/\r?\n/);
  let i = 0;
  return a.toString("utf8").split(/\r?\n/).every((l) => !l.trim() || (i = has.indexOf(l, i) + 1) > 0);
}
/** One text of a file changed at two places since `was` (null = there was none); null = two files. */
function oneOf(rel: string, was: Uint8Array | null, here: Buffer, other: Buffer): Buffer | null {
  if (here.equals(other) || (was && other.equals(was))) return here;
  if (was && here.equals(was)) return other;
  const kind = kindOf(`work/${rel}`), t = kind && joinText(kind, was, here, other);
  return t && t.length <= MAX_NOTE ? t : goesOn(other, here) ? here : null;
}

/** All that look, move and back share; a string = it cannot be done here, and why. */
function open(c: Ctx, o: Options) {
  const P = real(c.project ?? c.apad) ?? c.project ?? c.apad, lines: string[] = [], found = lookUp(P);
  c = { ...c, project: P };
  const M = notesAt(c), W = join(M, "work"), GD = join(M, ".git");
  if (!found || !stat(join(P, ".git"))) return "there is no project with git here";
  if (!samePath(found.top, P) || !samePath(found.main, P)) return "this is not the project's main checkout; its private notes are in that one";
  if (!itself(M) || !itself(GD)) return "this project has no private notes on this computer";
  if (stat(W) && !itself(W)) return "`work` in the private notes is not a folder of its own";
  const m = inNotes(c), pg = gitAt(c, P), judged = textJudge(c), A = join(P, "agent");
  const say = (s: string) => { lines.push(s); c.out?.(s); };
  const step = async (s: string) => { endAfter(s); await o.at?.(s); };
  const kind = () => lookUp(P)?.kind ?? "none";

  // ---- git: a failure is never an empty answer ----
  const ask = (g: GitCtx, d: string, args: string[], ok = [0], input?: string | Buffer): string => {
    const r = runGit(g, d, args, { input });
    if (!ok.includes(r.code)) throw new Stop(`git could not answer (${args[0]}): ${r.why}`);
    return r.out.trim();
  };
  const commitOf = (g: GitCtx, d: string, rev = "HEAD") => ask(g, d, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], [0, 1]);
  const branchOf = (g: GitCtx, d: string) => ask(g, d, ["symbolic-ref", "--quiet", "--short", "HEAD"], [0, 1]);
  /** The plan's files in a commit of the project: name → id. */
  const planIn = (rev: string) => new Map(ask(pg, P, ["ls-tree", "-r", "-z", rev, "--", "agent"]).split("\0").filter(Boolean).map((l): [string, string] => [l.slice(l.indexOf("\t") + 7), l.split(/[ \t]/)[2]]).filter(([rel]) => isPlan(rel)));
  /** What commits brought, the newest first: git's id → path. */
  const objects = (g: GitCtx, d: string, ...revs: string[]) => new Map(ask(g, d, ["rev-list", "--objects", ...revs]).split("\n").map((l): [string, string] => [l.split(" ")[0], l.slice(l.indexOf(" ") + 1)]));
  const version = (id: string, g = pg, d = P): Buffer | null => {
    if (!id) return null;
    const r = runGit(g, d, ["cat-file", "blob", id]);
    if (r.code !== 0) throw new Stop(`git could not read an earlier version: ${r.why}`);
    return Buffer.from(r.raw!);
  };

  // ---- the one way a file changes ----
  const top = { agent: A, work: W, archive: join(M, "archive") }, called = { agent: "agent", work: "agent/private/work", archive: "agent/private/archive" };
  let safe = "", writes = 0;
  /** A text into the safe copy, read back; under a further name where another text has this one. */
  const keep = (dir: string, rel: string, b: Buffer) => {
    for (let n = 1; ; n++) {
      const p = at(dir, n > 1 ? `${rel}.${n}` : rel), old = bytesAt(p);
      if (old?.equals(b)) return;
      if (old) continue;
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, b, { flag: "wx" });
      if (!bytesAt(p)?.equals(b)) throw new Stop(`the copy ${p} is not what was written`);
      return;
    }
  };
  const copyAll = () => {
    const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(2).toString("hex")}`;
    const whole = join(GD, "apad-moved", name), part = `${whole}-not-whole`; // its name until every text in it was read back
    mkdirSync(part, { recursive: true });
    for (const s of mainFiles()) keep(part, `agent/${s.rel}`, s.raw);
    for (const t of trees()) for (const s of sourcesIn(t.key, t.dir, t.from, t.was)) keep(part, `worktrees/${t.key}/${s.rel}`, s.raw);
    for (const [rel, b] of inWork()) keep(part, `work/${rel}`, b);
    replaceFile(part, whole);
    safe = whole;
  };
  const put = (p: string, b: Uint8Array) => {
    const tmp = join(GD, "apad-move.tmp");
    writeFileSync(tmp, b);
    replaceFile(tmp, p);
  };
  const folder = (root: Root, rel: string) => {
    let d = root === "agent" ? P : M;
    for (const n of [root, ...rel.split("/").slice(0, -1)]) {
      d = join(d, n);
      if (!stat(d)) mkdirSync(d);
      if (!itself(d)) throw new Stop(`${d} is not a folder of its own`);
    }
  };
  /** One reading of these files, for a decision and the write that follows from it. */
  const reading = (root: Root, ...rels: string[]): Files => {
    const files: Files = new Map(rels.flatMap((rel) => { const b = bytesAt(at(top[root], rel)); return b ? [[rel, b] as const] : []; }));
    for (const rel of rels) o.read?.(`${root}/${rel}`);
    return files;
  };
  /** `rel` becomes `b` (null: it goes). `seen` is the reading this was decided on, never a newer one: what it has of `rel` must lie there still, and is
   *  in the safe copy before; what it does not have is not there, and never deleted. Nothing else here writes or deletes a file of the plan. */
  const write = (root: Root, rel: string, seen: Files, b: Uint8Array | null) => {
    const was = seen.get(rel) ?? null;
    if (!was && !b) throw new Error(`${root}/${rel} would go, and nobody had read it`);
    if (!safe) copyAll();
    if (was) keep(safe, `${root}/${rel}`, was);
    folder(root, rel);
    o.write?.(`${root}/${rel}`);
    const p = at(top[root], rel), now = bytesAt(p);
    if (now ? !was?.equals(now) : was) throw new Stop(`${called[root]}/${rel} was changed just now and stays as it is: run it again`);
    if (b) put(p, b); else if (now) rmSync(p);
    endAfter(`write-${++writes}`);
  };

  // ---- the marker, and the one list of this device, a text as `<git's id> <name>`. `laid`: what a run lays into `work` before the marker; `texts`: what
  // of the project is in the notes that count; `moved`, `back`: the numbers of the markers it set, and began a way back from ----
  const LIST = join(GD, "apad-move.json"), list = { laid: [] as string[], texts: [] as string[], moved: "", back: "" };
  let branch = "";
  /** What a run goes by from its begin on, read once it has the lock: the one before it may have written the list while this one waited. */
  const load = () => {
    try { Object.assign(list, JSON.parse(bytesAt(LIST)?.toString("utf8") ?? "{}")); } catch (e) { if (e instanceof Stop) throw e; }
    branch = branchOf(pg, P);
  };
  const save = (change: Partial<typeof list> = {}) => { Object.assign(list, change); put(LIST, Buffer.from(JSON.stringify(list))); };
  const listed = (of: string[], rel: string, b: Buffer) => of.includes(`${idOf(b)} ${rel}`);
  const readme = () => bytesAt(join(W, README));
  const number = () => numberIn(readme());
  const mine = () => !!number() && [list.moved, list.back].includes(number());

  // ---- the files ----
  /** As git records it: where a checkout has Windows line ends that git takes out, without them. */
  const clean = (g: GitCtx, d: string, rel: string, b: Buffer): Buffer => {
    if (!b.includes("\r\n")) return b;
    const lf = Buffer.from(b.toString("latin1").replace(/\r\n/g, "\n"), "latin1"), id = ask(g, d, ["hash-object", "--stdin", `--path=agent/${rel}`], [0], b);
    return id === idOf(lf, id.length) ? lf : b;
  };
  /** One reading of the plan's files in a checkout, as they lie there, the pointer lines too. */
  const planAt = (dir: string): Files => {
    const d = join(dir, "agent");
    for (const n of ["", "tasks", "ideas"]) if (stat(join(d, n)) && !itself(join(d, n))) throw new Stop(`${join(d, n)} is not a folder of its own`);
    const names = ["", "ideas/", "tasks/"].flatMap((n) => (stat(d) ? namesIn(at(d, n)).map((f) => n + f) : [])).filter(isPlan);
    const files: Files = new Map(names.flatMap((rel) => { const b = bytesAt(at(d, rel)); return b ? [[rel, b] as const] : []; }));
    o.read?.(d);
    return files;
  };
  const sourcesIn = (key: string, dir: string, from: string, was: Map<string, string>, files = planAt(dir)): Source[] => {
    const g = key ? gitAt(c, dir) : pg;
    return [...files].flatMap(([rel, raw]) => {
      if (isPointer(raw)) return [];
      const bytes = clean(g, dir, rel, raw);
      return [{ key, from, rel, bytes, id: idOf(bytes), raw, was: was.get(rel) ?? "" }];
    });
  };
  const mainFiles = (files = planAt(P), was = new Map<string, string>()) => sourcesIn("", P, branchOf(pg, P) || basename(P), was, files);
  /** The worktrees git knows for this project, whose folder is there. */
  const trees = (): Tree[] => {
    const admin = join(commonDir(findGitDir(P)!), "worktrees"), head = commitOf(pg, P);
    return namesIn(admin).flatMap((key) => {
      const own = bytesAt(join(admin, key, "gitdir"))?.toString("utf8").trim();
      if (!own) throw new Stop(`git's record of the worktree ${key} could not be read`);
      const file = resolve(join(admin, key), own), dir = stat(file)?.isFile() ? real(dirname(file)) : null, l = dir && lookUp(dir); // git may record it relative to its own folder
      if (!dir || !l || !samePath(l.top, dir) || !samePath(l.main, P)) return []; // gone, or another repository's by now
      const g = gitAt(c, dir), tip = commitOf(g, dir), base = tip && head ? ask(pg, P, ["merge-base", head, tip], [0, 1]) : "";
      return [{ key, dir, from: branchOf(g, dir) || basename(dir), was: base ? planIn(base) : new Map(), had: base ? objects(pg, P, head, `^${base}`, "--", "agent") : new Map<string, string>() }];
    });
  };
  const same = (s: Source, id: string) => !!id && id === idOf(s.bytes, id.length);
  const changedIn = (t: Tree) => sourcesIn(t.key, t.dir, t.from, t.was).filter((s) => !same(s, s.was) && ![...t.had.keys()].some((id) => same(s, id)));
  /** The plan's files in the notes, and whatever else lies in their folders. */
  const inWork = (): Files => new Map(namesIn(W).filter((n) => n === "tasks" || n === "ideas" || isPlan(n)).flatMap((n) => (stat(join(W, n))?.isDirectory() ? filesIn(W, `${n}/`) : [n])).map((rel) => [rel, bytesAt(at(W, rel))!]));
  /** Why the notes would not take a file, "" = they would. */
  const refused = (rel: string, b: Uint8Array): string => {
    const bad = rel.split("/").map((s) => nameProblem(s)).find(Boolean);
    return bad ? `has a name Windows cannot hold (${bad})` : b.length > MAX_NOTE ? "is over 1 MB" : judged(`work/${rel}`, b)?.why ?? "";
  };

  // ---- GitHub; the run has the lock that a sync takes ----
  /** What GitHub has is here and the reverse, and the marker is the one from before (`first`: whatever it is). */
  const send = async (why: string, first = false) => {
    const was = `${firstLine(readme())} ${number()}`;
    let r: Result;
    for (let n = 0; ; n++) { // again when another device was faster
      r = await sync({ ...c, out: undefined }, { held: true });
      if (r.state !== "waiting" || r.trouble || n >= 10) break;
    }
    if (r.state !== "synced") throw new Stop(`${why}: ${r.lines.at(-1)?.replace(/^notes: /, "") ?? r.state}`);
    if (!first && was !== `${firstLine(readme())} ${number()}`) throw new Stop("another device has moved the plan, or taken it back, in the middle of this run; nothing more was changed: run it again");
  };
  /** Stops where GitHub does not have these very bytes. */
  const onGitHub = async (files: Files) => {
    const b = await readBack(c);
    if ("why" in b) throw new Stop(`GitHub's files could not be read back: ${b.why}`);
    const not = [...files].filter(([rel, t]) => { const id = b.files.get(`work/${rel}`); return !id || id !== idOf(t, id.length); }).map(([rel]) => rel);
    if (not.length) throw new Stop(`GitHub does not have ${not.slice(0, 5).join(", ")} as it is here, so the project's own files stay`);
  };
  return { c, o, P, M, W, A, m, pg, top, found, lines, say, step, kind, ask, commitOf, branchOf, planIn, objects, version, reading, write, planAt, load, branch: () => branch, list, save, listed, readme, number, mine, clean, mainFiles, trees, same, changedIn, inWork, refused, judged, send, onGitHub, safe: () => safe };
}
type Move = Exclude<ReturnType<typeof open>, string>;

/** The project's texts that the notes do not have: written at the old place since the move, here or in a worktree. No news is what the notes
 *  ever had, and what the project's main branch on GitHub had where this one left it. `now`: the reading of the project's files it judges. */
function news(x: Move, now: Files): Source[] {
  const main = ["HEAD", "main", "master"].map((b) => x.commitOf(x.pg, x.P, `refs/remotes/origin/${b}`)).find(Boolean);
  const base = main ? x.ask(x.pg, x.P, ["merge-base", "HEAD", main], [0, 1]) : "", old = base ? x.planIn(base) : new Map<string, string>();
  const had = x.commitOf(x.m, x.M) ? x.objects(x.m, x.M, "HEAD", "--", "work") : new Map<string, string>(), known = (s: Source) => had.has(s.id) || x.listed(x.list.texts, s.rel, s.bytes);
  const status = now.get(STATUS), out = !!status && firstLine(status) === STATE_AWAY; // the files were taken out: one that is there now is a new one
  const was = new Map([...(x.mine() ? [] : old), ...[...x.planIn("HEAD")].filter(([, id]) => had.has(id))]);
  return [...x.mainFiles(now, out ? undefined : was).filter((s) => !known(s) && !x.same(s, old.get(s.rel) ?? "")), ...x.trees().flatMap((t) => x.changedIn(t).filter((s) => !known(s)))];
}
/** The version a text was written on from: the newest of the notes that has no line it lacks, else the one git has for its checkout. */
function origin(x: Move, s: Source): Buffer | null {
  const name = `work/${s.rel}`, had = [...x.objects(x.m, x.M, "HEAD", "--", name)].filter(([, path]) => path === name).map(([id]) => x.version(id, x.m, x.M)!);
  return had.find((b) => goesOn(b, textIn(s.bytes))) ?? x.version(s.was);
}
/** News into the notes, which count: joined with what stands there, else beside it; then sent. As often as somebody wrote meanwhile. Gives the
 *  reading of the project's files that had no news: what may be replaced or taken out. */
async function takeIn(x: Move): Promise<Files> {
  for (let n = 0; ; n++) {
    const now = x.planAt(x.P), late = news(x, now), where = (s: Source) => `agent/${s.rel}${s.key ? ` in the worktree ${s.from}` : ""}`;
    if (!late.length) return now;
    if (n >= 5) throw new Stop(`${where(late[0])} is written all the time; run it again`);
    const held = late.flatMap((s) => { const no = x.refused(s.rel, textIn(s.bytes)); return no ? [`${where(s)} was written after the move and ${no}; it stays where it is`] : []; });
    if (held.length) throw new Stop(held.join("; "));
    for (const s of late) {
      const text = textIn(s.bytes), seen = x.reading("work", s.rel), here = seen.get(s.rel), one = here ? oneOf(s.rel, origin(x, s), here, text) : text;
      const second = one ? null : secondFor(x, s, text), as = second?.as ?? s.rel, b = one ?? text, on = second?.seen ?? seen;
      if (!on.get(as)?.equals(b)) x.write("work", as, on, b);
      x.save({ texts: [...x.list.texts, `${s.id} ${s.rel}`, `${idOf(text)} ${as}`] });
      x.say(`joined in: ${where(s)}, written after the move${one ? "" : `, as ${as}`}`);
    }
    await x.send("what was written since is joined in, and not on GitHub yet");
  }
}
/** The name of a second version: never one that another text has, also where that came from the same place, but the next number. */
function secondFor(x: Move, s: Source, text: Buffer): { as: string; seen: Files } {
  for (;;) {
    const as = secondName(x.W, new Map(), s.rel, s.from, idOf(text)), seen = x.reading("work", as), there = seen.get(as);
    if (!there || there.equals(text)) return { as, seen };
  }
}

/** What would lie in `work`, out of the main checkout and its worktrees. */
function gather(x: Move) {
  const want: Files = new Map(), ids = new Map<string, string>(), texts: string[] = [], seconds: string[] = [], stops: string[] = [], low = new Map<string, string>(), trees = x.trees(), mine = x.mainFiles();
  const add = (rel: string, b: Buffer, s: Source) => { want.set(rel, b); ids.set(`work/${rel}`, idOf(b)); texts.push(`${s.id} ${s.rel}`, `${idOf(b)} ${rel}`); };
  for (const s of mine) add(s.rel, textIn(s.bytes), s);
  const changed = trees.flatMap(x.changedIn);
  for (const s of changed) {
    const text = textIn(s.bytes), here = want.get(s.rel), one = here ? oneOf(s.rel, x.version(s.was), here, text) : text;
    const as = one ? s.rel : secondName(join(x.M, ".git", "none"), ids, `work/${s.rel}`, s.from, s.id).slice(5);
    if (!want.has(as) && !one) seconds.push(as);
    add(as, one ?? text, s);
  }
  for (const [rel, b] of want) {
    const why = x.refused(rel, b), twin = low.get(rel.toLowerCase());
    if (why) stops.push(`agent/${rel} ${why}`);
    if (twin) stops.push(`agent/${rel} and agent/${twin} differ only by case`);
    low.set(rel.toLowerCase(), rel);
  }
  const out = want.size ? x.ask(x.m, x.M, ["check-ignore", "--no-index", "-z", "--stdin"], [0, 1], [...want.keys()].map((f) => `work/${f}\0`).join("")) : "";
  for (const f of out.split("\0").filter(Boolean)) stops.push(`the notes' own list leaves ${f} out`);
  if (!mine.length) stops.push("the project has no plan to move");
  if (!bytesAt(join(projectPlaybook(x.P) ?? x.W, "bin", "state-folder"))) stops.push("the playbook of this project does not know a moved plan yet (it has no bin/state-folder)");
  return { want, texts, seconds, stops, trees, changed };
}
/** What lies in `work` and no run laid there. */
const foreign = (x: Move, want: Files, work: Files) => [...work].filter(([rel, b]) => !want.get(rel)?.equals(b) && !x.listed(x.list.laid, rel, b) && !archived(x, rel, b)).map(([rel]) => `agent/private/work/${rel} is there already, and is not what the project has`);

// ---- archive/work-<date>/: the plan as it went back. Its README.md names each file with git's id: git's merge takes a move of the files for a rename (seen
// with 2.47) and lays what another device wrote into work/ meanwhile into archive/, where nobody would look for it. ----
const archives = (x: Move) => namesIn(x.top.archive).filter((d) => /^work-\d{4}-/.test(d) && itself(join(x.top.archive, d)));
const archived = (x: Move, rel: string, b: Buffer) => archives(x).some((d) => bytesAt(at(join(x.top.archive, d), rel))?.equals(b));
/** Files of a plan in the notes though the project's own count, and not in it. */
function strays(x: Move): string {
  if (firstLine(x.readme()) !== STATE_BACK) return "";
  const late = [...x.inWork()].filter(([rel, b]) => !x.listed(x.list.laid, rel, b) && !archived(x, rel, b)).map(([rel]) => `work/${rel}`);
  for (const d of archives(x)) {
    const put = new Map([...(bytesAt(join(x.top.archive, d, README))?.toString("utf8") ?? "").matchAll(/^- ([0-9a-f]{40}) (.+)$/gm)].map((e) => [e[2], e[1]]));
    if (put.size) late.push(...filesIn(join(x.top.archive, d)).filter((rel) => rel !== README && put.get(rel) !== idOf(bytesAt(at(join(x.top.archive, d), rel))!)).map((rel) => `archive/${d}/${rel}`));
  }
  return late.length ? `written in the notes after the way back, by a device that did not know of it, and not in the project: ${late.join(", ")}` : "";
}
function archive(x: Move, work: Files): string {
  const own = archives(x).find((d) => numberIn(bytesAt(join(x.top.archive, d, README))) === x.number()); // of a run that was ended
  let name = own ?? `work-${today()}`;
  for (let i = 2; !own && stat(join(x.top.archive, name)); i++) name = `work-${today()}-${i}`;
  const dir = join(x.top.archive, name), list = `The plan as it went back into the project. Git's id of each file, by which a later change of one is seen:\nMarker: ${x.number()}\n${[...work].map(([rel, b]) => `- ${idOf(b)} ${rel}\n`).join("")}`;
  const want: Files = new Map([[README, Buffer.from(list)], ...work]), had = x.reading("archive", ...(own ? filesIn(dir).map((rel) => `${name}/${rel}`) : []));
  for (const [rel, b] of want) if (!had.get(`${name}/${rel}`)?.equals(b)) x.write("archive", `${name}/${rel}`, had, b);
  for (const path of had.keys()) if (!want.has(path.slice(name.length + 1))) x.write("archive", path, had, null);
  return name;
}
/** Out of `work` goes what the archive has; any other text stays there, and `strays` names it. */
function clear(x: Move): void {
  const seen = x.inWork();
  for (const [rel, b] of seen) if (archived(x, rel, b)) x.write("work", rel, seen, null);
  for (const d of ["tasks", "ideas"]) try { rmdirSync(join(x.W, d)); } catch {} // not empty: what stays is there
}

/** work/README.md with this first line and a number of its own; what somebody wrote below it stays. */
function mark(x: Move, line: string, words: string): void {
  const seen = x.reading("work", README), was = seen.get(README) ?? null, text = was?.toString("utf8") ?? "", id = randomBytes(6).toString("hex");
  const rest = [STATE_MARK, STATE_BACK].includes(firstLine(was)) ? text.replace(/^\ufeff?[^\n]*\n?/, "") : text;
  const own = rest.replace(`${WORDS_IN}\n`, "").replace(`${WORDS_BACK}\n`, "").replace(MARKER, "").replace(BEGUN, "");
  if (line === STATE_MARK) x.save({ moved: id });
  x.write("work", README, seen, Buffer.from(`${line}\nMarker: ${id}\n${words}\n${own}`));
}
const begun = (x: Move, b = x.readme()) => (b?.toString("utf8") ?? "").search(BEGUN) >= 0;
/** Says in the notes that a way back has begun, or that it was given up; the marker and its number stay. */
function announce(x: Move, on: boolean): void {
  const seen = x.reading("work", README), was = seen.get(README)!, without = was.toString("utf8").replace(BEGUN, "");
  if (on !== begun(x, was)) x.write("work", README, seen, Buffer.from(on ? without.replace(/^[^\n]*(\n|$)/, (l) => `${l.trimEnd()}\n${STATE_BEGUN}\n`) : without));
}

/** Why the project cannot take a commit now, "" = it can. */
function noCommit(x: Move): string {
  if (!x.branchOf(x.pg, x.P)) return "the project is on no branch";
  if (["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"].some((r) => x.commitOf(x.pg, x.P, r))) return "the project is in the middle of a merge";
  return x.ask(x.pg, x.P, ["ls-files", "-u", "-z"]) ? "the project has files with a merge that is not finished" : "";
}
/** What the project's history lacks for its plan to be `want`: path and git's id, "" = it has to go. */
function missing(x: Move, want: Files): [string, string][] {
  const had = x.planIn("HEAD"), taken = [...want].filter(([rel]) => had.has(rel) || !x.ask(x.pg, x.P, ["check-ignore", `agent/${rel}`], [0, 1])); // one of a folder its git leaves out is no part of its history
  const ids = taken.map(([rel, b]): [string, string] => [rel, x.ask(x.pg, x.P, ["hash-object", "-w", "--stdin", `--path=agent/${rel}`], [0], b)]);
  return [...[...had.keys()].filter((rel) => !want.has(rel)).map((rel): [string, string] => [`agent/${rel}`, ""]), ...ids.filter(([rel, id]) => had.get(rel) !== id).map(([rel, id]): [string, string] => [`agent/${rel}`, id])];
}
/** One commit of the project in which its plan is `want`, and of nothing else, whatever is changed or staged. */
function commit(x: Move, want: Files, message: string): void {
  const no = noCommit(x) || (x.branch() !== x.branchOf(x.pg, x.P) ? `the project was on the branch ${x.branch()} when this run began, and is on another one now` : "");
  if (no) throw new Stop(`the project's commit was not made, and the plan counts in the private notes: ${no}; go back to where it was, then run it again`);
  const head = x.commitOf(x.pg, x.P), had = x.planIn(head), git = (args: string[], input?: string | Buffer) => x.ask(x.pg, x.P, args, [0], input);
  const taken = [...want].filter(([rel]) => had.has(rel) || !x.ask(x.pg, x.P, ["check-ignore", `agent/${rel}`], [0, 1])); // one of a folder its git leaves out is no part of its history
  const of = [...[...had.keys()].filter((rel) => !want.has(rel)).map((rel): [string, string] => [`agent/${rel}`, ""]), ...taken.map(([rel, b]): [string, string] => [`agent/${rel}`, git(["hash-object", "-w", "--stdin", `--path=agent/${rel}`], b)])];
  const t = treeFrom(x.pg, x.P, head, of, join(x.M, ".git", "apad-move.index"));
  if ("why" in t) throw new Stop(`git could not make the project's commit: ${t.why}`);
  git(["update-index", "-z", "--index-info"], of.map(([p, id]) => (id ? `100644 ${id}\t${p}\0` : `0 ${"0".repeat(head.length)}\t${p}\0`)).join(""));
  if (t.tree !== git(["rev-parse", `${head}^{tree}`])) git(["update-ref", "-m", `commit: ${message}`, "HEAD", git(["commit-tree", t.tree, "-p", head, "-m", message]), head]);
}

/** Who works in the project now; "" = nobody. Claude Code's own list tells it, without this session, and always the times of the plan's files too:
 *  the list as read here names no session that a program runs, and no editor; an older Claude Code has none. */
async function busy(x: Move): Promise<string> {
  const login = x.o.login ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), alive = sessionsAlive(login), all = (alive && (await machineSessions(null, {}, login))) || [];
  const open = all.filter((s) => s.sessionId !== process.env.CLAUDE_CODE_SESSION_ID && alive!.some((a) => a.sid === s.sessionId) && projectOf(s.cwd, [{ path: x.P, key: repoKey(x.P) }]));
  if (open.length) return `${many(open.length, "other session")} ${open.length === 1 ? "is" : "are"} open in this project (by this computer's list of sessions); end ${open.length === 1 ? "it" : "them"} first`;
  const files = [...x.mainFiles().map((s) => at(x.A, s.rel)), ...x.trees().flatMap((t) => x.changedIn(t).map((s) => at(join(t.dir, "agent"), s.rel))), ...[...x.inWork().keys()].map((rel) => at(x.W, rel))];
  const now = files.find((f) => Math.abs(Date.now() - (stat(f)?.mtimeMs ?? 0)) < QUIET_S * 1000);
  return now ? `${now} was written less than ${QUIET_S} seconds ago, so somebody may work here; run it again when nobody does` : "";
}
async function run(c: Ctx, o: Options, f: (x: Move, done: (lines?: string[], all?: boolean) => Outcome) => Promise<Outcome>): Promise<Outcome> {
  let x: Move | null = null, lock: ReturnType<typeof holdNotes> = "busy";
  const stop = (why: string): Outcome => {
    const text = x?.safe() ? `${why} (every text as it was before this run: agent/private/.git/apad-moved/${basename(x.safe())}/)` : why;
    if (x) x.say(`stopped: ${text}`); else c.out?.(`stopped: ${text}`);
    return { ok: false, lines: x?.lines ?? [`stopped: ${text}`], stops: [text], kind: x?.kind() ?? "none", done: false };
  };
  try {
    const got = open(c, o);
    if (typeof got === "string") return stop(got);
    x = got;
    for (let n = 0; n < 120 && (lock = holdNotes(x.c)) === "busy"; n++) await Bun.sleep(500);
    if (lock === "busy") return stop("another APAD works in the notes folder all the time; run it again");
    if ("error" in lock) return stop(`the notes folder cannot be written (${lock.error})`);
    x.load();
    return await f(x, (stops = [], done = false) => (stops.length ? stop(stops.join("; ")) : { ok: true, lines: x!.lines, stops, kind: x!.kind(), done }));
  } catch (e) {
    if (e instanceof Stop) return stop(e.message);
    if ((e as { code?: string }).code) return stop(`a file could not be written (${codeOf(e)}): ${(e as Error).message}`);
    throw e;
  } finally { if (typeof lock === "object" && "release" in lock) lock.release(); }
}

const absent = (x: Move) => (firstLine(x.readme()) === STATE_BACK ? "another device took the plan back into the project, and this checkout still has the line of the move in agent/STATUS.md: it has to get the project's newest version, and without the move's own commit where that was made here; the notes keep the files in archive/" : "the plan lies in private notes that are not on this computer");
/** A move was ended before its commit, and another device took the plan back: what it had taken out is in the project's history. */
function takenOut(x: Move): { out: [string, string][]; seen: Files } {
  const head = x.kind() === "absent" && firstLine(x.readme()) === STATE_BACK ? x.planIn("HEAD") : new Map<string, string>(), status = head.get(STATUS) ?? "", seen: Files = head.size ? x.planAt(x.P) : new Map();
  if (!status || isPointer(x.version(status)!)) return { out: [], seen };
  const out = [...head].filter(([rel]) => { const b = seen.get(rel); return !b || isPointer(b); }).sort(([a], [b]) => Number(a === STATUS) - Number(b === STATUS)); // STATUS last: its line says that this is not done
  return { out, seen };
}
/** What both ways begin with. */
async function begin(x: Move): Promise<void> {
  const who = await busy(x);
  if (who) throw new Stop(who);
  await x.send("the notes are not the same as on GitHub", true);
  const { out, seen } = takenOut(x), lost = strays(x);
  for (const [rel, id] of out) x.write("agent", rel, seen, x.version(id));
  if (out.length) x.say(`back in the project, where an ended move had taken them out: ${out.map(([rel]) => `agent/${rel}`).join(", ")}`);
  if (lost) x.say(lost);
  if (x.kind() === "absent") throw new Stop(absent(x));
}

/** What a move would take along and what stops it. Changes no file; it asks GitHub what it has. */
export function look(c: Ctx, o: Options = {}): Promise<Outcome> {
  return run(c, o, async (x, end) => {
    const { out } = takenOut(x), lost = strays(x), tasks = (rels: Iterable<string>) => [...rels].filter((r) => r.startsWith("tasks/")).length;
    if (lost) x.say(lost);
    if (out.length) x.say(`taken out of the project by a move that was ended; the next run puts them back: ${out.map(([rel]) => `agent/${rel}`).join(", ")}`);
    if (x.kind() === "absent") return end([absent(x)]);
    if (x.kind() === "private") {
      const late = news(x, x.planAt(x.P)), left = tasks(x.planIn("HEAD").keys());
      x.say(`the plan lies in the private notes: ${many(x.inWork().size, "file")}`);
      for (const s of late) x.say(`written at the old place since: agent/${s.rel}${s.key ? ` in the worktree ${s.from}` : ""}`);
      if (left) x.say(`the project still has ${many(left, "task file")}; ${x.mine() ? "the next run takes them out" : "they go with its next pull"}`);
      if (begun(x)) x.say(`the way back has begun${x.list.back === x.number() ? "" : " on another device"} and is not finished; the private notes count until the project's history has the files`);
      return end([], !late.length && !left);
    }
    const g = gather(x), b = await readBack(x.c), who = await busy(x), stops = [...g.stops, ...foreign(x, g.want, x.inWork()), ...(who ? [who] : []), ...("why" in b ? [`GitHub could not be asked: ${b.why}`] : [])];
    if ("tip" in b && b.tip !== x.commitOf(x.m, x.M)) x.say("the notes here and on GitHub differ; the move syncs them first");
    x.say(`would move ${many(g.want.size, "file")} to agent/private/work/: STATUS, the list of plans and ${many(tasks(g.want.keys()), "task")}`);
    if (g.trees.length) x.say(`${many(g.trees.length, "worktree")} read${g.changed.length ? `, ${many(g.changed.length, "changed file")} of them comes along` : ", nothing changed there"}`);
    for (const s of g.seconds) x.say(`two versions stay beside each other: ${s}`);
    const others = x.ask(x.pg, x.P, ["for-each-ref", "--format=%(refname)", "refs/heads/", "refs/remotes/"]).split("\n").filter((r) => r && !r.endsWith("/HEAD")).length - g.trees.length - 1;
    if (others > 0) x.say(`${others} other branches are not read`);
    for (const d of ["ideas", "tasks"]) for (const n of namesIn(join(x.A, d))) if (!isPlan(`${d}/${n}`)) x.say(`stays in the project: agent/${d}/${n}`);
    return end(stops);
  });
}

/** The plan into the private notes; run again, it does what is missing, and joins in what was written at the old place since. */
export function move(c: Ctx, o: Options = {}): Promise<Outcome> {
  return run(c, o, async (x, end) => {
    await begin(x);
    if (x.kind() === "project") {
      const g = gather(x), had = x.inWork(), stops = [...g.stops, ...foreign(x, g.want, had)];
      if (stops.length) return end(stops);
      x.save({ laid: [...new Set([...x.list.laid, ...g.texts])] }); // listed first: a copy of a run that is ended is known as one
      for (const rel of had.keys()) if (!g.want.has(rel)) x.write("work", rel, had, null);
      for (const [rel, b] of g.want) if (!had.get(rel)?.equals(b)) x.write("work", rel, had, b);
      await x.step("copied");
      await x.send("the copies are not on GitHub yet, so the project's own files still count");
      await x.onGitHub(g.want);
      await x.step("sent");
      if (!sameFiles(gather(x).want, g.want)) return end(["the plan was changed while it was copied, so the project's own files still count: run it again"]);
      x.say(`copied: ${many(g.want.size, "file")}, on GitHub with the same bytes`);
      for (const s of g.seconds) x.say(`two versions are kept beside each other: ${s}`);
      mark(x, STATE_MARK, WORDS_IN);
      x.save({ laid: [], texts: [...new Set([...x.list.texts, ...g.texts])] });
      await x.step("marked");
    } else if (begun(x) && x.list.back === x.number()) {
      x.save({ moved: x.number(), back: "" });
      announce(x, false);
      x.say("the way back that had begun here is given up");
      await x.step("given-up");
    }
    await x.send("the plan counts in the private notes of this computer, and GitHub does not know it yet");
    await x.step("told");
    await takeIn(x);
    await x.step("late");
    if (!x.mine()) { x.say("the plan was moved by another device; the project's own files go with the next pull"); return end([], true); }
    if (o.commit === false) { x.say("the project's own files are left for a commit of another way: the tasks out, the pointer line in STATUS and in the list of plans"); return end(); }
    const no = noCommit(x);
    if (no) return end([`the plan counts in the private notes; the project's own files stay for now: ${no}`]);
    await x.onGitHub(x.inWork());
    const now = x.planAt(x.P), late = news(x, now); // what was judged here is what goes, and nothing else
    if (late.length) return end([`agent/${late[0].rel} was written just now: run it again`]);
    const points = [STATUS, ...(x.planIn("HEAD").has(BACKLOG) || now.has(BACKLOG) ? [BACKLOG] : [])]; // the line first: it says what the missing files mean
    for (const rel of points) { const b = now.get(rel); if (!b || !isPointer(b)) x.write("agent", rel, now, POINTER); }
    await x.step("pointed");
    for (const [rel, b] of now) if (!points.includes(rel) && !isPointer(b)) x.write("agent", rel, now, null);
    try { rmdirSync(join(x.A, "tasks")); } catch {} // not empty: what stays is there
    await x.step("out");
    commit(x, new Map(points.map((rel) => [rel, POINTER])), "chore: the plan and state of this project are kept in its private notes");
    await x.step("committed");
    x.say("the plan lies in the private notes, and the project keeps a line that says so; its commit is not pushed");
    return end([], true);
  });
}

/** The notes' texts that go into the project, which others may read: none has what looks like a key, or a word of the notes' terms.txt. Only the line is named. */
function fit(x: Move): Files {
  const work = x.inWork(), terms = loadNotes(x.M).terms, stops: string[] = [];
  if (!terms && stat(join(x.M, "terms.txt"))) throw new Stop("terms.txt in the private notes could not be read, so nobody knows which words must stay private");
  for (const [rel, b] of work) {
    const no = x.judged(`agent/${rel}`, b), lines = b.toString("utf8").split(/\r?\n/).flatMap((t, i) => (terms?.some((w) => w.re.test(t)) ? [i + 1] : []));
    if (!isPlan(rel)) stops.push(`agent/private/work/${rel} is no file of a plan; take it out of there first`);
    if (no) stops.push(`agent/private/work/${rel} ${no.why}`);
    if (lines.length) stops.push(`agent/private/work/${rel} names something that terms.txt keeps private (line ${lines.slice(0, 5).join(", ")})`);
  }
  if (stops.length) throw new Stop(stops.join("; "));
  return work;
}
/** The plan back into the project. The private notes count until all of it is there. */
export function back(c: Ctx, o: Options = {}): Promise<Outcome> {
  return run(c, o, async (x, end) => {
    await begin(x);
    if (x.kind() === "project") {
      if (firstLine(x.readme()) === STATE_BACK) clear(x);
      await x.send("the plan lies in the project, and GitHub does not know it yet");
      x.say("the plan lies in the project already");
      return end([], true);
    }
    const no = o.commit === false ? "" : noCommit(x);
    if (no) return end([no]);
    await takeIn(x);
    await x.step("joined");
    fit(x);
    x.save({ back: x.number() });
    announce(x, true);
    await x.send("the notes are not the same as on GitHub");
    await x.step("announced");
    let work: Files;
    do { // again when another device wrote meanwhile
      const now = await takeIn(x);
      work = fit(x);
      let wrote = 0;
      for (const [rel, b] of work) {
        const raw = now.get(rel);
        if (raw && !isPointer(raw) && x.clean(x.pg, x.P, rel, raw).equals(b)) continue;
        x.write("agent", rel, now, b);
        wrote++;
      }
      for (const [rel, b] of now) if (!work.has(rel) && (!isPointer(b) || rel === STATUS || rel === BACKLOG)) x.write("agent", rel, now, null); // deleted in the notes since the move, or a line for what they do not have
      if (wrote) x.say(`into the project: ${many(wrote, "file")}`);
      await x.step("put");
      if (o.commit !== false) commit(x, work, "chore: the plan and state of this project are in the project again");
      await x.step("committed-back");
      const not = o.commit === false ? missing(x, work) : []; // its texts as they are now, not only a file of each name
      if (not.length) { x.say(`the files are in the project folder, and ${many(not.length, "file")} not in its history yet; the private notes count until then. Commit them, bring them to the main checkout, then run this again`); return end(); }
      await x.send("the notes are not the same as on GitHub");
      await x.step("compared-back");
    } while (!sameFiles(work, x.inWork()));
    const name = archive(x, work);
    await x.step("archived");
    mark(x, STATE_BACK, WORDS_BACK);
    await x.step("marked-back");
    clear(x);
    await x.step("cleared");
    await x.send("the plan lies in the project again, and GitHub does not know it yet");
    const lost = strays(x);
    x.say(`the plan lies in the project again; the notes keep it in archive/${name}/${lost ? `; ${lost}` : ""}`);
    return end([], true);
  });
}
