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

export interface Options { /** false: the project's history is left for a commit made by hand */ commit?: boolean; /** Claude Code's folder, for its list of open sessions */ login?: string; /** told after each step; for tests */ at?: (step: string) => unknown; /** told right before a file is compared and written; for tests */ write?: (file: string) => void }
export interface Outcome { ok: boolean; lines: string[]; /** why nothing, or nothing more, was done */ stops: string[]; /** where the plan counts now */ kind: "project" | "private" | "absent" | "none"; /** nothing is left to do */ done: boolean }
/** `bytes` and `id`: as git has it; `raw`: as it lies there. `was`: git's id of the version it was written on from, "" = none known. */
interface Source { key: string; from: string; rel: string; bytes: Buffer; id: string; raw: Buffer; was: string }
/** `was`: the plan's files where the worktree's branch began; `had`: the versions the main checkout's branch has had since. */
interface Tree { key: string; dir: string; from: string; was: Map<string, string>; had: Set<string> }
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
  const objects = (g: GitCtx, d: string, ...revs: string[]) => new Set(ask(g, d, ["rev-list", "--objects", ...revs]).split("\n").map((l) => l.split(" ")[0]));
  const version = (id: string): Buffer | null => {
    if (!id) return null;
    const r = runGit(pg, P, ["cat-file", "blob", id]);
    if (r.code !== 0) throw new Stop(`git could not read an earlier version: ${r.why}`);
    return Buffer.from(r.raw!);
  };

  // ---- the one way a file changes ----
  const top = { agent: A, work: W, archive: join(M, "archive") }, called = { agent: "agent", work: "agent/private/work", archive: "agent/private/archive" };
  let safe = "", writes = 0;
  /** A text into the safe copy, read back; under a further name where another text has this one. */
  const keep = (rel: string, b: Buffer) => {
    for (let n = 1; ; n++) {
      const p = at(safe, n > 1 ? `${rel}.${n}` : rel), old = bytesAt(p);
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
    safe = join(GD, "apad-moved", name);
    mkdirSync(safe, { recursive: true });
    for (const s of mainFiles()) keep(`agent/${s.rel}`, s.raw);
    for (const t of trees()) for (const s of sourcesIn(t.key, t.dir, t.from, t.was)) keep(`worktrees/${t.key}/${s.rel}`, s.raw);
    for (const [rel, b] of inWork()) keep(`work/${rel}`, b);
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
  /** `rel` becomes `b` (null: it goes), decided on the bytes `was` (null: there was none), which are in the safe copy before. */
  const write = (root: Root, rel: string, was: Buffer | null, b: Uint8Array | null) => {
    if (!safe) copyAll();
    if (was) keep(`${root}/${rel}`, was);
    folder(root, rel);
    o.write?.(`${root}/${rel}`);
    const p = at(top[root], rel), now = bytesAt(p);
    if (now ? !was?.equals(now) : was) throw new Stop(`${called[root]}/${rel} was changed just now and stays as it is: run it again`);
    if (b) put(p, b); else if (now) rmSync(p);
    endAfter(`write-${++writes}`);
  };

  // ---- the marker, and the one list of this device: which texts of the project a run has put into the notes, and which markers are its own ----
  const LIST = join(GD, "apad-move.json"), list: { texts: string[]; moved: string; back: string } = { texts: [], moved: "", back: "" };
  try { Object.assign(list, JSON.parse(bytesAt(LIST)?.toString("utf8") ?? "{}")); } catch (e) { if (e instanceof Stop) throw e; }
  const save = (ids: string[] = []) => { list.texts = [...new Set([...list.texts, ...ids])]; put(LIST, Buffer.from(JSON.stringify(list))); };
  const laid = (rel: string, b: Buffer) => list.texts.includes(`${idOf(b)} ${rel}`);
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
  const sourcesIn = (key: string, dir: string, from: string, was: Map<string, string>): Source[] => {
    const g = key ? gitAt(c, dir) : pg, d = join(dir, "agent");
    for (const n of ["", "tasks", "ideas"]) if (stat(join(d, n)) && !itself(join(d, n))) throw new Stop(`${join(d, n)} is not a folder of its own`);
    const names = ["", "ideas/", "tasks/"].flatMap((n) => (stat(d) ? namesIn(at(d, n)).map((f) => n + f) : [])).filter(isPlan);
    return names.flatMap((rel) => {
      const raw = bytesAt(at(d, rel));
      if (!raw || isPointer(raw)) return [];
      const bytes = clean(g, dir, rel, raw);
      return [{ key, from, rel, bytes, id: idOf(bytes), raw, was: was.get(rel) ?? "" }];
    });
  };
  const mainFiles = (was = new Map<string, string>()) => sourcesIn("", P, branchOf(pg, P) || basename(P), was);
  /** The worktrees git knows for this project, whose folder is there. */
  const trees = (): Tree[] => {
    const admin = join(commonDir(findGitDir(P)!), "worktrees"), head = commitOf(pg, P);
    return namesIn(admin).flatMap((key) => {
      const own = bytesAt(join(admin, key, "gitdir"))?.toString("utf8").trim();
      if (!own) throw new Stop(`git's record of the worktree ${key} could not be read`);
      const file = resolve(join(admin, key), own), dir = stat(file)?.isFile() ? real(dirname(file)) : null, l = dir && lookUp(dir); // git may record it relative to its own folder
      if (!dir || !l || !samePath(l.top, dir) || !samePath(l.main, P)) return []; // gone, or another repository's by now
      const g = gitAt(c, dir), tip = commitOf(g, dir), base = tip && head ? ask(pg, P, ["merge-base", head, tip], [0, 1]) : "";
      return [{ key, dir, from: branchOf(g, dir) || basename(dir), was: base ? planIn(base) : new Map(), had: base ? objects(pg, P, head, `^${base}`, "--", "agent") : new Set<string>() }];
    });
  };
  const same = (s: Source, id: string) => !!id && id === idOf(s.bytes, id.length);
  const changedIn = (t: Tree) => sourcesIn(t.key, t.dir, t.from, t.was).filter((s) => !same(s, s.was) && ![...t.had].some((id) => same(s, id)));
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
  return { c, o, P, M, W, A, m, pg, top, found, lines, say, step, kind, ask, commitOf, branchOf, planIn, objects, version, write, list, save, laid, readme, number, mine, clean, mainFiles, trees, same, changedIn, inWork, refused, judged, send, onGitHub, safe: () => safe };
}
type Move = Exclude<ReturnType<typeof open>, string>;
