// D101 (n) The move of a project's plan into its private notes, and the way back. What moves: agent/STATUS.md, agent/tasks/*.md
// and agent/ideas/BACKLOG.md, to agent/private/work/ with the same names. Which of the two places counts is said by one line alone,
// the first of work/README.md (STATE_MARK, `lookUp` in server/place.ts), so each step before it changes nothing for anyone:
//   in    look → copy → sync, and read GitHub's files back → look at the sources again → the marker, sync → what was written
//         meanwhile is joined in → the project's own commit: the files out, a pointer line in
//   back  join what is late, sync → the texts pass the leak guard → a line in work/README.md says that it has begun (STATE_BEGUN), sync → copy into the project → its commit → compare again → the
//         first line says `agent-work: back` → the files go to archive/work-<date>/
// Ended at any moment, the next run goes on: what this device had done is noted in the notes' own `.git` (NOTE), never sent. The note
// counts only while the marker in work/README.md is one it names (markNow, Note.on): each marker has a number of its own, so what
// another device did with the plan since ends it.
// No text is lost or hidden in silence, also one that somebody writes between a look and a write: a file in the project or in work/ is
// written, replaced or deleted by `swap` alone (but work/README.md, `mark`), a text of the notes comes into the project by `give` alone,
// and what cannot be listed or read stops the run (`stat`, `namesIn`), it is never "none".
// A changed task in another worktree of the project comes along: joined against the version its branch began with (joinText),
// else kept beside as "x (from <branch>).md". Branches without a worktree are not read.
// It sends nothing itself: every send is a sync (server/notes.ts). The project's commit is never pushed from here.
import { createHash, randomBytes } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { projectPlaybook } from "./agents";
import { loadNotes } from "../tools/leak-check";
import { gitAt, inNotes, notesAt, readBack, sync, textJudge, type Ctx, type Result } from "./notes";
import { endAfter, joinText, kindOf, secondName, treeFrom } from "./notes-both";
import { today } from "./notes-devices";
import { SECOND } from "./notes-start";
import { MAX_NOTE, runGit, takeLock, type GitCtx } from "./notegit";
import { renameRetry, replaceFile } from "./os";
import { nameProblem, real, samePath } from "./paths";
import { commonDir, findGitDir, itself, lookUp, STATE_AWAY, STATE_MARK } from "./place";

export const STATE_BACK = "agent-work: back", /** a later line while a way back is under way: the playbook's bin/land lets the project's commit of it pass */ STATE_BEGUN = "agent-work-back: begun";
const WORDS_IN = "The plan and state of this project lie here, under the names they had in its agent/ folder: STATUS.md, tasks/, ideas/. One place for every branch, worktree and device.";
const WORDS_BACK = "The plan and state of this project lie in the project again, in its agent/ folder. What was here is in archive/.";
const STATUS = "STATUS.md", BACKLOG = "ideas/BACKLOG.md", NOTE = "apad-move.json", OUT = "apad-moved", POINTER = Buffer.from(`${STATE_AWAY}\n`);

export interface Options { /** false: the project's files and history are left for a commit made by hand (of this project: a landing) */ commit?: boolean; /** told after each step; tests write in between */ at?: (step: string) => unknown; /** told right before a file is written, replaced or deleted; for tests too */ write?: (file: string) => void }
export interface Outcome { ok: boolean; lines: string[]; /** why nothing, or nothing more, was done */ stops: string[]; /** where the plan counts now */ kind: "project" | "private" | "absent" | "none"; /** nothing is left to do */ done: boolean }
/** What this device has done of a move. `seen`: of each source, by checkout and name, the version that is in the notes, and under which name where that is another. */
interface Note { way: "in" | "back"; /** the markers it counts for: the one it began with, and the one it is about to set */ on: string[]; /** the marker came from another device: that one takes the files out of the project */ theirs?: boolean; /** what was copied before the marker: name → id */ wrote: Record<string, string>; seen: Record<string, { id: string; as?: string; /** taken out of the project: a file of that name there now is a new one, not a change of this */ out?: true }>; /** (back) the files put into the project are in its history */ landed?: boolean; /** (back) the folder in archive/ */ archive?: string }
interface Source { /** the worktree's name in its repository, "" = the main checkout */ key: string; from: string; rel: string; /** as git has it */ bytes: Buffer; id: string; /** as it lies there */ raw: Buffer }
interface Tree { key: string; dir: string; from: string; /** path → id of the plan's files where its branch began */ was: Map<string, string>; /** the versions the main checkout's branch has had since */ had: Set<string> }

const idOf = (b: Uint8Array, length = 40) => createHash(length === 64 ? "sha256" : "sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
const codeOf = (e: unknown) => String((e as { code?: string })?.code ?? e);
class Stop extends Error {}
/** null = it is not there; what cannot be told stops the run. */
const stat = (p: string) => { try { return lstatSync(p); } catch (e) { if (["ENOENT", "ENOTDIR"].includes(codeOf(e))) return null; throw new Stop(`${p} could not be looked at (${codeOf(e)})`); } };
const bytesOf = (p: string): Buffer | null => { try { return lstatSync(p).isFile() ? readFileSync(p) : null; } catch { return null; } };
const at = (d: string, rel: string) => join(d, ...rel.split("/"));
const firstLine = (b: Uint8Array | null) => (b ? Buffer.from(b).toString("utf8").replace(/^\ufeff/, "").split(/\r?\n/, 1)[0].trim() : "");
const textIn = (b: Buffer): Buffer => { if (firstLine(b) !== STATE_AWAY) return b; const i = b.indexOf(10); return i < 0 ? Buffer.alloc(0) : b.subarray(i + 1); };
/** The pointer line and nothing else. With more below it, it is a text: that without the line (textIn). */
const isPointer = (b: Buffer) => firstLine(b) === STATE_AWAY && !textIn(b).toString("utf8").trim();
/** A file of the plan, a second version of one too. */
const isPlan = (rel: string) => { const first = rel.replace(/\.md$/, "").replace(SECOND, ""); return rel.endsWith(".md") && (first === "STATUS" || first === "ideas/BACKLOG" || /^tasks\/[^/]+$/.test(rel)); };
const namesIn = (d: string) => { try { return readdirSync(d).sort(); } catch (e) { if (codeOf(e) === "ENOENT") return []; throw new Stop(`the folder ${d.replace(/[\\/]$/, "")} could not be listed (${codeOf(e)}), so nobody knows what is in it`); } };
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const BEGUN = new RegExp(`^${STATE_BEGUN}[ \\t]*(?:\\r?\\n|$)`, "gm");
const MARKER = /^Marker: ([0-9a-f]+)\r?\n?/m;
/** Which marker stands in the notes: its first line and its number. */
const markIn = (b: Uint8Array | null) => `${firstLine(b)}|${MARKER.exec(b ? Buffer.from(b).toString("utf8") : "")?.[1] ?? ""}`;
/** `b` has every line of `a`, in the same order: somebody wrote on in it. */
const goesOn = (a: Buffer, b: Buffer) => { const has = b.toString("utf8").split(/\r?\n/); let i = 0; return a.toString("utf8").split(/\r?\n/).every((l) => !l.trim() || (i = has.indexOf(l, i) + 1) > 0); };
const CHANGED = "another device has moved the plan, or taken it back, in the middle of this run; nothing more was changed: run it again";

/** One text of a file changed at two places since `was` (null = there was none); null = two files. */
function oneOf(rel: string, was: Uint8Array | null, here: Buffer, other: Buffer): Buffer | null {
  if (here.equals(other) || (was && other.equals(was))) return here; if (was && here.equals(was)) return other;
  const kind = kindOf(`work/${rel}`), t = kind && joinText(kind, was, here, other); return t && t.length <= MAX_NOTE ? t : null;
}

/** All that look, move and back share, for the project of `c`; a string = it cannot be done here, and why. */
function open(c: Ctx, o: Options) {
  c = { ...c, project: real(c.project ?? c.apad) ?? c.project ?? c.apad }; const lines: string[] = [], say = (s: string) => { lines.push(s); c.out?.(s); }, P = c.project!, found = lookUp(P), M = notesAt(c), W = join(M, "work"), GD = join(M, ".git");
  if (!found || !stat(join(P, ".git"))) return "there is no project with git here";
  if (!samePath(found.top, P) || !samePath(found.main, P)) return "this is not the project's main checkout; its private notes are in that one";
  if (!itself(M) || !itself(GD)) return "this project has no private notes on this computer";
  if (stat(W) && !itself(W)) return "`work` in the private notes is not a folder of its own";
  const m = inNotes(c), pg = gitAt(c, P), admin = join(commonDir(findGitDir(P)!), "worktrees"), lsTree = (rev: string) => runGit(pg, P, ["ls-tree", "-r", "-z", rev, "--", "agent"]);
  const step = async (s: string) => { endAfter(s); await o.at?.(s); };
  const must = (r: { code: number; why: string; out: string }, what: string) => { if (r.code !== 0) throw new Stop(`${what}: ${r.why}`); return r.out; };
  /** the plan's files in a commit of the project: name → id */
  const planIn = (rev: string) => new Map(must(lsTree(rev), "git could not list the project's files").split("\0").filter(Boolean).flatMap((l): [string, string][] => { const i = l.indexOf("\t"), rel = l.slice(i + 1).replace(/^agent\//, ""); return isPlan(rel) ? [[rel, l.slice(0, i).split(" ")[2]]] : []; }));
  const commitOf = (g: GitCtx, d: string, rev = "HEAD") => runGit(g, d, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).out.trim();
  const branchOf = (g: GitCtx, d: string) => runGit(g, d, ["symbolic-ref", "--quiet", "--short", "HEAD"]).out.trim();

  // ---- what this device noted ----
  const markNow = () => markIn(bytesOf(join(W, "README.md"))), holds = (n: Note) => n.on.includes(markNow());
  const load = (): Note | null => { try { const j = JSON.parse(readFileSync(join(GD, NOTE), "utf8")); return j && (j.way === "in" || j.way === "back") && j.seen && j.wrote && Array.isArray(j.on) && holds(j) ? j : null; } catch { return null; } };
  const fresh = (theirs?: true): Note => ({ way: "in", on: [markNow()], ...(theirs ? { theirs } : {}), wrote: {}, seen: {} });
  const put = (file: string, b: Uint8Array) => { const tmp = join(GD, "apad-move.tmp"); writeFileSync(tmp, b); replaceFile(tmp, file); };
  const save = (n: Note) => put(join(GD, NOTE), Buffer.from(`${JSON.stringify(n)}\n`));

  // ---- the one way a file in the project ("agent") or in the notes ("work") changes ----
  const D = join(GD, OUT), top = { agent: join(P, "agent"), work: W }, called = { agent: "agent", work: "agent/private/work" }; type Root = keyof typeof top;
  const folder = (root: Root, rel: string) => { let d = root === "work" ? M : P; for (const n of [root, ...rel.split("/").slice(0, -1)]) { d = join(d, n); try { mkdirSync(d); } catch {} if (!itself(d)) throw new Stop(`${d} is not a folder of its own`); } };
  /** A file to a name that is free; false = it is not. */
  const place = (from: string, to: string): boolean => { try { linkSync(from, to); } catch (e) { if (codeOf(e) === "EEXIST" || stat(to)) return false; renameRetry(from, to); return true; } rmSync(from); return true; };
  /** Only empty folders go: a file in there was not compared. */
  const emptyOut = () => { for (const d of ["agent/tasks", "agent/ideas", "agent", "work/tasks", "work/ideas", "work", "tasks", "ideas", ""]) try { rmdirSync(join(D, d)); } catch {} };
  /** For a loop that decides anew when somebody wrote meanwhile. */
  const often = (i: number, file: string) => { if (i >= 20) throw new Stop(`${file} cannot be read, or is written all the time; it stays as it is: run it again`); };
  /** `rel` is to be `b` (null: to be gone), decided on the bytes `was` (null: there was none). The file is moved out of reach first and compared there.
   *  false = somebody wrote it meanwhile: his text stands there, or beside, and the caller decides anew. */
  const swap = (root: Root, rel: string, was: Buffer | null, b: Uint8Array | null): boolean => {
    const p = at(top[root], rel), side = at(join(D, root), rel), tmp = join(GD, "apad-move.tmp"), unchanged = () => !was || !!bytesOf(side)?.equals(was); folder(root, rel); o.write?.(`${root}/${rel}`);
    if (was) { mkdirSync(dirname(side), { recursive: true }); try { renameRetry(p, side); } catch (e) { emptyOut(); if (codeOf(e) === "ENOENT") return false; throw e; } endAfter("aside"); }
    let ok = unchanged(); if (ok && b) { writeFileSync(tmp, b); ok = place(tmp, p); rmSync(tmp, { force: true }); }
    if (was) { if (ok && unchanged()) rmSync(side); else home(side, root, rel); emptyOut(); } return ok;
  };
  /** A file that was taken out goes back to where it was, over the pointer line too; beside it, where a text stands by now that has not all of its lines. Its name there. */
  const home = (from: string, root: Root, rel: string): string => {
    for (let i = 0; ; i++) {
      often(i, from); const p = at(top[root], rel), b = bytesOf(from), now = bytesOf(p); if (b && now && goesOn(b, now)) { rmSync(from); return rel; }
      if (now && isPointer(now) && !swap(root, rel, now, null)) continue;
      const as = stat(p) ? secondName(top[root], new Map(), rel, branchOf(pg, P) || basename(P), b ? idOf(b) : "") : rel; folder(root, as); if (b && bytesOf(at(top[root], as))?.equals(b)) { rmSync(from); return as; }
      if (place(from, at(top[root], as))) { if (as !== rel) say(`two versions are kept beside each other: ${called[root]}/${as}`); return as; }
    }
  };
  /** What a run that was ended in the middle of a swap had out of reach. */
  const heal = () => { for (const root of ["agent", "work"] as const) for (const rel of filesIn(join(D, root))) home(at(join(D, root), rel), root, rel); emptyOut(); };
  /** A version in the notes' own git, so that a later change can be joined against it. */
  const keep = (b: Uint8Array) => { const r = runGit(m, M, ["hash-object", "-w", "--stdin"], { input: Buffer.from(b) }); if (r.code !== 0) throw new Stop(`git could not keep a version: ${r.why}`); };
  const version = (id: string): Buffer | null => { if (!id) return null; for (const [g, d] of [[m, M], [pg, P]] as const) { const r = runGit(g, d, ["cat-file", "blob", id]); if (r.code === 0) return Buffer.from(r.raw!); } return null; };

  // ---- the sources ----
  /** As git records it: where a checkout has Windows line ends that git takes out, without them. */
  const clean = (g: GitCtx, d: string, rel: string, b: Buffer, known: (string | undefined)[]): Buffer => {
    if (!b.includes("\r\n")) return b; const lf = Buffer.from(b.toString("latin1").replace(/\r\n/g, "\n"), "latin1"); if (known.some((k) => k && k === idOf(lf, k.length))) return lf;
    const id = runGit(g, d, ["hash-object", "--stdin", `--path=agent/${rel}`], { input: b }).out.trim(); return id && id === idOf(lf, id.length) ? lf : b;
  };
  /** The worktrees git knows for this project, whose folder is there. */
  const trees = (): Tree[] => {
    const head = commitOf(pg, P), out: Tree[] = []; 
    for (const key of namesIn(admin)) {
      const own = bytesOf(join(admin, key, "gitdir"))?.toString("utf8").trim(), dir = own && real(dirname(own)), l = dir ? lookUp(dir) : null; if (!dir || !l || !samePath(l.top, dir) || !samePath(l.main, P)) continue; // gone, or not that repository's
      const g = gitAt(c, dir), tip = commitOf(g, dir), base = tip && head ? runGit(pg, P, ["merge-base", head, tip]).out.trim() : "";
      const had = base ? must(runGit(pg, P, ["rev-list", "--objects", head, `^${base}`, "--", "agent"]), "git could not list the project's earlier versions").split("\n").map((x) => x.split(" ")[0]) : [];
      out.push({ key, dir, from: branchOf(g, dir) || basename(dir), was: base ? planIn(base) : new Map(), had: new Set(had) });
    }
    return out;
  };
  const sourcesIn = (key: string, dir: string, from: string, known: Map<string, string>, odd: string[], stays: string[]): Source[] => {
    const A = join(dir, "agent"), g = key ? gitAt(c, dir) : pg, out: Source[] = [], where = key ? ` in the worktree ${from}` : "", names: string[] = []; if (!stat(A)) return out; if (!itself(A)) { odd.push(`agent${where} is not a folder of its own`); return out; }
    for (const d of ["tasks", "ideas"]) if (stat(join(A, d)) && !itself(join(A, d))) { odd.push(`agent/${d}${where} is not a folder of its own`); return out; }
    for (const d of ["", "ideas/", "tasks/"]) for (const n of namesIn(join(A, d))) if (isPlan(d + n)) names.push(d + n); else if (d && !key) stays.push(`agent/${d}${n}`);
    for (const rel of names) {
      const p = at(A, rel), st = stat(p); if (!st) continue; if (!st.isFile()) { odd.push(`agent/${rel}${where} is a link or no file`); continue; }
      let b: Buffer; try { b = readFileSync(p); } catch { if (stat(p)) odd.push(`agent/${rel}${where} could not be read`); continue; }
      if (isPointer(b)) continue; const raw = b; b = clean(g, dir, rel, b, [known.get(rel)]); out.push({ key, from, rel, bytes: b, id: idOf(b), raw });
    }
    return out;
  };
  const judged = textJudge(c);
  /** Why the notes would not take a file, "" = they would. */
  const refused = (rel: string, b: Uint8Array): string => { const bad = rel.split("/").map((s) => nameProblem(s)).find(Boolean); return bad ? `has a name Windows cannot hold (${bad})` : b.length > MAX_NOTE ? "is over 1 MB" : judged(`work/${rel}`, b)?.why ?? ""; };
  const listed = (rels: string[]) => { const r = rels.length ? runGit(m, M, ["check-ignore", "--no-index", "-z", "--stdin"], { input: rels.map((f) => `work/${f}\0`).join("") }) : null; if (r && r.code > 1) throw new Stop(`git could not say what the notes leave out: ${r.why}`); return r?.out.split("\0").filter(Boolean) ?? []; };
  const same = (s: Source, id: string | undefined) => !!id && id === (id.length === 40 ? s.id : idOf(s.bytes, id.length));

  /** What would lie in `work`, out of the main checkout and its worktrees. */
  const gather = () => {
    const stops: string[] = [], stays: string[] = [], seconds: string[] = [], want = new Map<string, Buffer>(), ids = new Map<string, string>(), seen: Note["seen"] = {}, versions: Buffer[] = [], all = trees(), low = new Map<string, string>();
    const add = (rel: string, b: Buffer) => { want.set(rel, b); ids.set(`work/${rel}`, idOf(b)); }, mine = sourcesIn("", P, branchOf(pg, P) || basename(P), planIn("HEAD"), stops, stays); let changed = 0;
    for (const s of mine) { add(s.rel, textIn(s.bytes)); seen[`|${s.rel}`] = { id: s.id }; versions.push(s.bytes); }
    for (const t of all) for (const s of sourcesIn(t.key, t.dir, t.from, t.was, stops, stays)) {
      const was = t.was.get(s.rel); if (same(s, was) || [...t.had].some((id) => same(s, id))) continue; changed++; versions.push(s.bytes);
      const text = textIn(s.bytes), here = want.get(s.rel), one = here ? oneOf(s.rel, was ? version(was) : null, here, text) : text; let as = s.rel;
      if (one) add(s.rel, one); else { as = secondName(join(GD, "none"), ids, `work/${s.rel}`, t.from, s.id).slice(5); if (!want.has(as)) seconds.push(as); add(as, text); }
      seen[`${t.key}|${s.rel}`] = { id: s.id, ...(as === s.rel ? {} : { as }) };
    }
    for (const [rel, b] of want) { const why = refused(rel, b); if (why) stops.push(`agent/${rel} ${why}`); const l = rel.toLowerCase(), twin = low.get(l); if (twin) stops.push(`agent/${rel} and agent/${twin} differ only by case`); low.set(l, rel); }
    for (const f of listed([...want.keys()])) stops.push(`the notes' own list leaves ${f} out`);
    return { want, seen, versions, stops, stays, seconds, trees: all, changed, mine };
  };
  type Gathered = ReturnType<typeof gather>;
  /** The plan's files, and whatever else lies with them, in the notes. */
  const inWork = (): Map<string, Buffer | null> => {
    const out = new Map<string, Buffer | null>(), walk = (rel: string) => { const p = at(W, rel), st = stat(p); if (!st) return; if (!st.isDirectory()) return void out.set(rel, bytesOf(p)); for (const n of namesIn(p)) walk(`${rel}/${n}`); };
    for (const n of namesIn(W)) if (n === "tasks" || n === "ideas" || isPlan(n)) walk(n); return out;
  };
  const present = (g: Gathered, n: Note | null) => { const stops: string[] = []; for (const [rel, b] of inWork()) if (!(b && (g.want.get(rel)?.equals(b) || n?.wrote[rel] === idOf(b)))) stops.push(`agent/private/work/${rel} is there already, and is not what the project has`); return stops; };
  const lay = (g: Gathered, n: Note) => {
    const had = inWork(), to = (rel: string, b: Buffer | null) => { if (!swap("work", rel, had.get(rel) ?? null, b)) throw new Stop(`agent/private/work/${rel} was written just now; run it again`); }; Object.assign(n.wrote, Object.fromEntries([...g.want].map(([rel, b]) => [rel, idOf(b)]))); const noted = { ...n.wrote }; // noted first: a copy that was cut off is known as one
    save(n); for (const rel of had.keys()) if (!g.want.has(rel)) { to(rel, null); delete noted[rel]; }
    for (const [rel, b] of g.want) if (!had.get(rel)?.equals(b)) to(rel, b); n.wrote = noted; n.seen = g.seen; const ids = new Set([...g.want.values()].map((b) => idOf(b))); for (const v of g.versions) if (!ids.has(idOf(v))) keep(v); save(n);
  };

  // ---- GitHub ----
  /** A sync that waits for another one in this folder, and goes again when another device was faster. */
  const synced = async (): Promise<Result> => { for (let n = 0; ; n++) { const r = await sync({ ...c, out: undefined }); if (r.state === "synced" || n >= 120 || (r.state !== "busy" && (r.state !== "waiting" || r.trouble || n >= 10))) return r; await Bun.sleep(r.state === "busy" ? 500 : 0); } };
  /** What GitHub has; it waits for another sync in this folder too. */
  const asked = async () => { for (let n = 0; ; n++) { const b = await readBack(c); if (!("why" in b) || !b.busy || n >= 120) return b; await Bun.sleep(500); } };
  const whyNot = (r: Result) => r.lines.at(-1)?.replace(/^notes: /, "") ?? r.state;
  /** Names of `of` that GitHub does not have with these very bytes. */
  const missing = async (of: Iterable<[string, Uint8Array]>): Promise<string[]> => { const b = await asked(); if ("why" in b) throw new Stop(`GitHub's files could not be read back: ${b.why}`); return [...of].filter(([rel, x]) => { const id = b.files.get(`work/${rel}`); return !id || id !== idOf(x, id.length); }).map(([rel]) => rel); };

  // ---- what was written at the old place since ----
  interface Late { s: Source; was: string; as: string }
  const key = (s: Source) => `${s.key}|${s.rel}`;
  /** `old`: the main checkout's files that are no news */
  const lateOnes = (n: Note, odd: string[], old: Source[] = []): Late[] => {
    const out: Late[] = []; let mine = new Map<string, string>(), had: string[] = [];
    if (n.theirs) { // no news: what the project's main branch on GitHub had where this one left it, and what the notes had once. A branch's own upstream says nothing: the other device may never have seen it
      const main = ["HEAD", "main", "master"].map((b) => commitOf(pg, P, `refs/remotes/origin/${b}`)).find(Boolean), base = main ? runGit(pg, P, ["merge-base", commitOf(pg, P), main]).out.trim() : ""; if (base) mine = planIn(base);
      had = must(runGit(m, M, ["rev-list", "--objects", "HEAD", "--", "work"]), "git could not list the notes' earlier versions").split("\n").map((l) => l.split(" ")[0]);
    }
    for (const s of sourcesIn("", P, branchOf(pg, P) || basename(P), planIn("HEAD"), odd, [])) { const e = n.seen[key(s)], was = e?.id ?? mine.get(s.rel) ?? ""; if (!same(s, was) && (e || !had.some((id) => same(s, id)))) out.push({ s, was: e?.out ? "" : was, as: e?.as ?? s.rel }); else old.push(s); }
    for (const t of trees()) for (const s of sourcesIn(t.key, t.dir, t.from, t.was, odd, [])) { const e = n.seen[key(s)], was = e?.id ?? t.was.get(s.rel) ?? ""; if (!same(s, was) && !same(s, t.was.get(s.rel)) && ![...t.had].some((id) => same(s, id))) out.push({ s, was, as: e?.as ?? s.rel }); }
    return out;
  };
  /** A second version under a name of its own. */
  const beside = (root: Root, rel: string, b: Buffer, who: string): string => { for (let i = 0; ; i++) { const as = secondName(top[root], new Map(), rel, who, idOf(b)); often(i, `${called[root]}/${as}`); if (bytesOf(at(top[root], as))?.equals(b) || swap(root, as, null, b)) return as; } };
  /** Into the notes, which count now: joined with what stands there, else beside it. "" = done, else why not. */
  const takeIn = (l: Late, n: Note, lies = l.s.rel): string => {
    const text = textIn(l.s.bytes), no = refused(l.s.rel, text); if (no) return `agent/${lies}${l.s.key ? ` in the worktree ${l.s.from}` : ""} was written after the move and ${no}; it stays where it is`;
    const was = version(l.was); let as = l.as; keep(l.s.bytes);
    for (let i = 0; ; i++) {
      often(i, `agent/private/work/${as}`); const here = bytesOf(at(W, as)), one = here ? oneOf(as, was, here, text) : text; if (one ? here?.equals(one) || swap("work", as, here, one) : (as = beside("work", l.s.rel, text, l.s.from))) break;
    }
    n.seen[key(l.s)] = { id: l.s.id, ...(as === l.s.rel ? {} : { as }) }; save(n); say(`joined in: agent/${l.s.rel}${l.s.key ? ` of the worktree ${l.s.from}` : ""}, written after the move${as === l.s.rel ? "" : `, as ${as}`}`); return "";
  };
  const late = (n: Note, old: Source[] = []): { took: number; held: string[] } => { const held: string[] = []; let took = 0; for (const l of lateOnes(n, held, old)) { const no = takeIn(l, n); if (no) held.push(no); else took++; } return { took, held }; };

  // ---- the project's own commit ----
  /** Why the project cannot take a commit now, "" = it can. */
  const noCommit = () => !branchOf(pg, P) ? "the project is on no branch" : ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"].some((r) => runGit(pg, P, ["rev-parse", "--verify", "--quiet", r]).code === 0) ? "the project is in the middle of a merge" : runGit(pg, P, ["ls-files", "-u", "-z"]).out ? "the project has files with a merge that is not finished" : "";
  /** One commit of these files alone ("" = out), whatever else is changed or staged; made first, in force only with `take`. null = nothing differs. */
  const commitOfFiles = (of: [string, string][], message: string): { take: () => void } | null => {
    const head = commitOf(pg, P), t = treeFrom(pg, P, head, of, join(GD, "apad-move.index")); if ("why" in t) throw new Stop(`git could not make the project's commit: ${t.why}`);
    const index = () => must(runGit(pg, P, ["update-index", "-z", "--index-info"], { input: of.map(([p, id]) => (id ? `100644 ${id}\t${p}\0` : `0 ${"0".repeat(head.length)}\t${p}\0`)).join("") }), "git could not write the project's index");
    if (t.tree === runGit(pg, P, ["rev-parse", `${head}^{tree}`]).out.trim()) return null;
    const ct = runGit(pg, P, ["commit-tree", t.tree, "-p", head, "-m", message]); if (ct.code !== 0) throw new Stop(`git could not make the project's commit: ${ct.why}`);
    return { take: () => { index(); must(runGit(pg, P, ["update-ref", "-m", `commit: ${message}`, "HEAD", ct.out.trim(), head]), "the project got another commit meanwhile"); } };
  };
  const blob = (rel: string, b: Uint8Array) => must(runGit(pg, P, ["hash-object", "-w", "--stdin", `--path=agent/${rel}`], { input: Buffer.from(b) }), "git could not keep a file of the project").trim();
  /** Is it a file the project's git would take? One of a folder it leaves out is no part of its history. */
  const taken = (rel: string, had: Map<string, string>) => had.has(rel) || runGit(pg, P, ["check-ignore", "-q", `agent/${rel}`]).code === 1;
  return { lines, say, P, M, W, GD, c, m, pg, found, step, markNow, holds, load, fresh, save, put, swap, home, heal, often, beside, folder, emptyOut, version, asked, refused, gather, present, inWork, lay, synced, whyNot, missing, late, lateOnes, takeIn, noCommit, commitOfFiles, blob, taken, planIn, sourcesIn, clean, judged, branchOf };
}
type Move = Exclude<ReturnType<typeof open>, string>;
const readme = (x: { W: string }) => bytesOf(join(x.W, "README.md"));
/** work/README.md with this first line and a number of its own, noted first; what somebody wrote below it stays. Replaced in one step and not by `swap`:
 *  a run ended while it is out of reach would leave no place that counts. */
function mark(x: Move, n: Note, line: string, words: string): void {
  if (!x.holds(n)) throw new Stop(CHANGED); const id = randomBytes(6).toString("hex"); n.on = [x.markNow(), `${line}|${id}`]; x.save(n);
  const was = readme(x)?.toString("utf8") ?? "", first = firstLine(readme(x)), rest = [STATE_MARK, STATE_BACK].includes(first) ? was.replace(/^\ufeff?[^\n]*\n?/, "") : was, own = [WORDS_IN, WORDS_BACK].reduce((t, w) => t.replace(`${w}\n`, ""), rest).replace(MARKER, "").replace(BEGUN, "");
  x.folder("work", "README.md"); x.put(join(x.W, "README.md"), Buffer.from(`${line}\nMarker: ${id}\n${words}\n${own}`));
}
/** Says in the notes that a way back has begun, or that it was given up; the marker and its number stay. true = the file is another now. */
function announce(x: Move, on: boolean): boolean {
  if (!x.holds(x.load() ?? x.fresh())) throw new Stop(CHANGED); const was = readme(x)?.toString("utf8") ?? "", without = was.replace(BEGUN, ""); if (on === (without !== was)) return false;
  x.put(join(x.W, "README.md"), Buffer.from(on ? was.replace(/^[^\n]*(\n|$)/, (l) => `${l.trimEnd()}\n${STATE_BEGUN}\n`) : without)); return true;
}
const begun = (x: Move) => (readme(x)?.toString("utf8") ?? "").search(BEGUN) >= 0;
async function run(c: Ctx, o: Options, f: (x: Move, done: (ok: boolean, stops?: string[], all?: boolean) => Outcome) => Promise<Outcome>, alone = true): Promise<Outcome> {
  let x: ReturnType<typeof open>; try { x = open(c, o); } catch (e) { if (!(e instanceof Stop)) throw e; x = e.message; } if (typeof x === "string") { c.out?.(`stopped: ${x}`); return { ok: false, lines: [`stopped: ${x}`], stops: [x], kind: "none", done: false }; }
  const end = (ok: boolean, stops: string[] = [], done = false): Outcome => { for (const s of stops) x.say(`stopped: ${s}`); return { ok, lines: x.lines, stops, kind: lookUp(x.P)?.kind ?? "none", done }; };
  const l = alone ? takeLock(x.GD, join(x.GD, "apad-move.lock")) : null; if (l === "busy") return end(false, ["another move of this project's plan is under way"]); if (l && "error" in l) return end(false, [`the notes folder cannot be written (${l.error})`]);
  try { if (alone) x.heal(); return await f(x, end); } catch (e) { if (e instanceof Stop) return end(false, [e.message]); const code = (e as { code?: string }).code; if (code) return end(false, [`a file could not be written or moved (${code}): ${(e as Error).message}`]); throw e; } finally { l?.release(); }
}
/** The playbook a project uses here knows where a moved plan lies. */
const playbookKnows = (P: string) => { const pb = projectPlaybook(P); return !!pb && !!bytesOf(join(pb, "bin", "state-folder")); };
const wayBackOpen = (x: Move) => firstLine(readme(x)) === STATE_BACK && !!x.load()?.archive;
/** Files of a plan in the notes though the project's own count: another device wrote them while it did not know of the way back. */
const strays = (x: Move): string[] => firstLine(readme(x)) !== STATE_BACK || wayBackOpen(x) ? [] : [...[...x.inWork()].filter(([r, b]) => !b || x.load()?.wrote[r] !== idOf(b)).map(([r]) => `work/${r}`), ...namesIn(join(x.M, "archive")).filter((d) => /^work-\d{4}-/.test(d)).flatMap((d) => {
  const to = join(x.M, "archive", d), put = new Map((bytesOf(join(to, LIST))?.toString("utf8") ?? "").split("\n").flatMap((l): [string, string][] => { const e = /^- ([0-9a-f]{40}) (.+)$/.exec(l); return e ? [[e[2], e[1]]] : []; }));
  return put.size ? filesIn(to).filter((r) => r !== LIST && put.get(r) !== idOf(bytesOf(at(to, r)) ?? Buffer.alloc(0))).map((r) => `archive/${d}/${r}`) : []; })];
/** In a plan's folder in archive/: what was put there, by git's ids. Git's merge takes a move of the files for a rename (also with merge.renames off, seen with
 *  2.47) and lays what another device wrote into work/ meanwhile into archive/, where nobody would look for it. */
const LIST = "README.md";

const LOST = "written in the notes after the way back, by a device that did not know of it, and not in the project: ";
const named = (x: Move) => { const s = strays(x); return s.length ? `; ${LOST}${s.join(", ")}` : ""; };
/** The project has the pointer line, and the notes here do not count. */
const absent = (x: Move) => (firstLine(readme(x)) === STATE_BACK ? "another device took the plan back into the project, and this checkout still has the line of the move in agent/STATUS.md: it has to get the project's newest version, and without the move's own commit where that was made here; the notes keep the files in archive/" : "the plan lies in private notes that are not on this computer") + named(x);
/** Where the project counts, nothing of it stays taken out. */
function restore(x: Move): void {
  const rels = filesIn(outOf(x)); if (!rels.length || lookUp(x.P)?.kind === "private") return;
  x.say(`back in the project, where an ended move had taken them out: ${rels.map((r) => `agent/${x.home(at(outOf(x), r), "agent", r)}`).join(", ")}`); x.emptyOut();
}
/** What a move would take along and what stops it. Changes no file; it asks GitHub what it has. */
export function look(c: Ctx, o: Options = {}): Promise<Outcome> {
  return run(c, o, async (x, end) => {
    const { kind } = x.found, n = x.load(), out = filesIn(outOf(x)); if (out.length) x.say(`taken out of the project by a move that was ended; the next run ${kind === "private" ? "compares them" : "puts them back"}: ${out.map((r) => `agent/private/.git/${OUT}/${r}`).join(", ")}`); if (kind === "absent") return end(false, [absent(x)]);
    if (kind === "private") {
      const odd: string[] = [], l = x.lateOnes(n ?? x.fresh(true), odd), left = [...x.planIn("HEAD").keys()].filter((r) => r.startsWith("tasks/")).length;
      x.say(`the plan lies in the private notes: ${many(x.inWork().size, "file")}`); for (const e of l) x.say(`written at the old place since: agent/${e.s.rel}${e.s.key ? ` in the worktree ${e.s.from}` : ""}`);
      if (left) x.say(`the project still has ${many(left, "task file")}${n && !n.theirs ? "; the next run takes them out" : "; they go with its next pull"}`); if (n?.way === "back" || begun(x)) x.say(`the way back has begun${n?.way === "back" ? "" : " on another device"} and is not finished; the private notes count until the project's history has the files`); return end(!odd.length, odd, !l.length && !left);
    }
    if (wayBackOpen(x)) return end(false, ["the way back is not finished: run it again"]);
    const g = x.gather(), stops = [...g.stops, ...x.present(g, n)], b = await x.asked(), mine = runGit(x.m, x.M, ["rev-parse", "--verify", "--quiet", "HEAD"]).out.trim(); if (!playbookKnows(x.P)) stops.push("the playbook of this project does not know a moved plan yet (it has no bin/state-folder)"); if (!g.mine.length) stops.push("the project has no plan to move");
    if ("why" in b) stops.push(`GitHub could not be asked: ${b.why}`); else if (b.tip !== mine) x.say("the notes here and on GitHub differ; the move syncs them first");
    x.say(`would move ${many(g.want.size, "file")} to agent/private/work/: STATUS, the list of plans and ${many([...g.want.keys()].filter((r) => r.startsWith("tasks/")).length, "task")}`);
    if (g.trees.length) x.say(`${many(g.trees.length, "worktree")} read${g.changed ? `, ${many(g.changed, "changed file")} of them comes along` : ", nothing changed there"}`); for (const s of g.seconds) x.say(`two versions stay beside each other: ${s}`);
    const others = runGit(x.pg, x.P, ["for-each-ref", "--format=%(refname)", "refs/heads/", "refs/remotes/"]).out.split("\n").filter((r) => r && !r.endsWith("/HEAD")).length - g.trees.length - 1; if (others > 0) x.say(`${others} other branches are not read`);
    for (const s of g.stays) x.say(`stays in the project: ${s}`); const lost = strays(x); if (lost.length) x.say(LOST + lost.join(", "));
    return end(!stops.length, stops);
  }, false);
}

/** The plan into the private notes; run again, it goes on where it was ended, and joins in what was written at the old place since. */
export function move(c: Ctx, o: Options = {}): Promise<Outcome> {
  return run(c, o, async (x, end) => {
    restore(x); if (lookUp(x.P)?.kind === "absent") return end(false, [absent(x)]);
    if (wayBackOpen(x)) return end(false, ["the way back is not finished: run it again"]);
    const first = await x.synced(), lost = strays(x); if (lost.length) x.say(LOST + lost.join(", ")); if (first.state !== "synced") return end(false, [`the notes are not the same as on GitHub: ${x.whyNot(first)}`]);
    restore(x); let n = x.load(); const kind = lookUp(x.P)?.kind; if (kind === "absent") return end(false, [absent(x)]);
    if (kind !== "private") { // the sync may have brought another device's marker
      if (!playbookKnows(x.P)) return end(false, ["the playbook of this project does not know a moved plan yet (it has no bin/state-folder)"]);
      n ??= x.fresh(); let g = x.gather(); if (!g.mine.length) return end(false, ["the project has no plan to move"]);
      for (let i = 0; ; i++) {
        const stops = [...g.stops, ...x.present(g, n)]; if (stops.length) return end(false, stops); x.lay(g, n); await x.step(i ? "again" : "copied");
        const s = await x.synced(); if (s.state !== "synced") return end(false, [`the copies are not on GitHub yet, so the project's own files still count: ${x.whyNot(s)}`]);
        const not = await x.missing(g.want); if (not.length) return end(false, [`GitHub does not have ${not.slice(0, 5).join(", ")} as it is here, so the project's own files still count`]); await x.step(i ? "sent-again" : "sent");
        const now = x.gather(); if (now.want.size === g.want.size && [...now.want].every(([r, b]) => g.want.get(r)?.equals(b)) || i >= 3) break; g = now; // what is written after this look is joined in below
      }
      x.say(`copied: ${many(g.want.size, "file")}, on GitHub with the same bytes`); for (const s of g.seconds) x.say(`two versions are kept beside each other: ${s}`);
      mark(x, n, STATE_MARK, WORDS_IN); await x.step("marked");
    }
    if (n?.way === "back") { announce(x, false); n.way = "in"; delete n.landed; delete n.archive; x.save(n); x.say("the way back that had begun here is given up"); await x.step("given-up"); }
    n ??= x.fresh(true); if (Object.keys(n.wrote).length) { n.wrote = {}; n.on = [x.markNow()]; x.save(n); } // the copies are notes now, like any other
    const still = () => { if (!x.holds(n!)) throw new Stop(CHANGED); };
    const s = await x.synced(); if (s.state !== "synced") return end(false, [`the plan counts in the private notes of this computer, and GitHub does not know it yet: ${x.whyNot(s)}`]); still();
    await x.step("told"); const held: string[] = [], again = async () => { still(); const r = x.late(n!); held.push(...r.held); if (r.took) { const z = await x.synced(); if (z.state !== "synced") throw new Stop(`what was written since is joined in, and not on GitHub yet: ${x.whyNot(z)}`); still(); } };
    still(); left(x, n); await again(); await x.step("late"); if (held.length) return end(false, held);
    if (n.theirs) { x.say("the plan was moved by another device; the project's own files go with the next pull"); return end(true, [], true); }
    if (o.commit === false) { x.say("the project's own files are left for a commit of another way: the tasks out, the pointer line in STATUS and in the list of plans"); return end(true); }
    const no = x.noCommit(); if (no) return end(false, [`the plan counts in the private notes; the project's own files stay for now: ${no}`]);
    const miss = await x.missing([...x.inWork()].map(([r, b]): [string, Buffer] => { if (!b) throw new Stop(`agent/private/work/${r} could not be read, so the project's own files stay`); return [r, b]; })); if (miss.length) return end(false, [`not on GitHub as it is here, so the project's own files stay: ${miss.slice(0, 5).join(", ")}`]);
    still(); await takeOut(x, n); await again(); if (held.length) return end(false, held); await x.step("finished"); x.say("the plan lies in the private notes, and the project keeps a line that says so; its commit is not pushed"); return end(true, [], true);
  });
}
const outOf = (x: Move) => join(x.GD, OUT);
/** Files an ended run had taken out of the project and not yet compared. One the notes do not take, or that cannot be read, goes back. */
function left(x: Move, n: Note): void {
  const from = x.branchOf(x.pg, x.P) || basename(x.P), D = outOf(x), held: string[] = [], putBack = (rel: string) => x.home(at(D, rel), "agent", rel);
  for (const rel of filesIn(D)) {
    const raw = bytesOf(at(D, rel)); if (!raw) { held.push(`agent/${putBack(rel)} could not be read; it stays where it is`); continue; }
    const e = n.seen[`|${rel}`], b = x.clean(x.pg, x.P, rel, raw, [e?.id]), s: Source = { key: "", from, rel, bytes: b, id: idOf(b), raw };
    if (!isPointer(b) && e?.id !== s.id) { const l = { s, was: e?.out ? "" : e?.id ?? "", as: e?.as ?? rel }, no = x.refused(rel, textIn(b)) ? x.takeIn(l, n, putBack(rel)) : x.takeIn(l, n); if (no) { held.push(no); continue; } }
    const now = n.seen[`|${rel}`]; if (now && !isPointer(b)) { now.out = true; x.save(n); } rmSync(at(D, rel), { force: true });
  }
  x.emptyOut(); if (held.length) throw new Stop(held.join("; "));
}
/** The project's own files out, each compared once more after it is out of reach, the pointer lines in, and one commit. */
async function takeOut(x: Move, n: Note): Promise<void> {
  const A = join(x.P, "agent"), had = x.planIn("HEAD"), odd: string[] = [], here = x.sourcesIn("", x.P, "", had, odd, []).map((s) => s.rel), list = had.has(BACKLOG) || !!stat(at(A, BACKLOG)), pointer = x.blob(STATUS, POINTER); if (odd.length) throw new Stop(odd[0]);
  const points = [STATUS, ...(list ? [BACKLOG] : [])], made = x.commitOfFiles([...[...had.keys()].filter((r) => !points.includes(r)).map((r): [string, string] => [`agent/${r}`, ""]), ...points.filter((r) => x.taken(r, had)).map((r): [string, string] => [`agent/${r}`, pointer])], "chore: the plan and state of this project are kept in its private notes");
  mkdirSync(join(outOf(x), "tasks"), { recursive: true }); mkdirSync(join(outOf(x), "ideas"), { recursive: true });
  for (const rel of here) renameRetry(at(A, rel), at(outOf(x), rel)); await x.step("out");
  for (const rel of points) if (!stat(at(A, rel))) x.swap("agent", rel, null, POINTER); try { rmdirSync(join(A, "tasks")); } catch {} // not empty: what stays is there
  await x.step("pointed"); left(x, n); await x.step("compared"); made?.take(); await x.step("committed");
}

/** The plan back into the project. The private notes count until all of it is there. */
export function back(c: Ctx, o: Options = {}): Promise<Outcome> {
  return run(c, o, async (x, end) => {
    const already = () => { restore(x); return end(false, [lookUp(x.P)?.kind === "absent" ? absent(x) : `the plan lies in the project already${named(x)}`]); };
    let n = x.load(); if (x.found.kind !== "private" && !wayBackOpen(x)) return already();
    if (!wayBackOpen(x)) {
      const no = o.commit === false ? "" : x.noCommit(); if (no) return end(false, [no]);
      const sync1 = async () => { const s = await x.synced(); if (s.state !== "synced") throw new Stop(`the notes are not the same as on GitHub: ${x.whyNot(s)}`); if (n && !x.holds(n)) throw new Stop(CHANGED); }; n = null; await sync1(); if (lookUp(x.P)?.kind !== "private") return already(); n = x.load() ?? x.fresh(true);
      left(x, n);
      for (;;) { const old: Source[] = [], l = x.late(n, old); if (l.held.length) return end(false, l.held); if (l.took) { await sync1(); continue; } for (const s of old) n.seen[`|${s.rel}`] ??= { id: s.id }; break; } // as often as somebody wrote while it was sent
      delete n.theirs; n.way = "back"; x.save(n); await x.step("joined");
      let stops = guard(x); if (stops.length) return end(false, stops); if (announce(x, true)) { await sync1(); stops = guard(x); if (stops.length) return end(false, stops); } await x.step("announced");
      await into(x, n, o); await x.step("committed-back");
      if (o.commit === false && !n.landed) { const has = x.planIn("HEAD"), not = [...x.inWork().keys()].filter((r) => { const b = x.version(has.get(r) ?? ""); return !b || firstLine(b) === STATE_AWAY; }); if (not.length || !has.size) { x.say(`the files are in the project folder, and ${many(not.length, "file")} not in its history yet; the private notes count until then. Commit them, bring them to the main checkout, then run this again`); return end(true); } }
      n.landed = true; x.save(n);
      await sync1(); { const s = guard(x); if (s.length) return end(false, s); } await into(x, n, o); await x.step("compared-back");
      let name = `work-${today()}`; for (let i = 2; stat(join(x.M, "archive", name)); i++) name = `work-${today()}-${i}`; n.archive = name;
      mark(x, n, STATE_BACK, WORDS_BACK); await x.step("marked-back");
    }
    const to = join(x.M, "archive", n!.archive!); let late = 0;
    const text = (d: string, rel: string) => { const b = bytesOf(at(d, rel)); if (!b) throw new Stop(`${lies(d)}/${rel} could not be read; it stays there`); return b; };
    const lies = (d: string) => (d === to ? `agent/private/archive/${n!.archive}` : "agent/private/work"), into1 = (rel: string, b: Buffer, from: string) => { late += give(x, n!, rel, b, from) ? 1 : 0; };
    for (const rel of x.inWork().keys()) { // first into the project, then away: what may not stand there stays in work/
      const b = text(x.W, rel); mkdirSync(dirname(at(to, rel)), { recursive: true }); if (!itself(dirname(at(to, rel)))) throw new Stop("archive in the private notes is not a folder of its own"); let as = rel;
      if (stat(at(to, rel))) { // there once more since an ended run: written on, it takes the place of the text put away; else nobody knows which counts
        const old = text(to, rel); into1(rel, old, `${lies(to)}/${rel}`); if (!goesOn(old, b)) { as = secondName(to, new Map(), rel, "the notes", idOf(b)); x.say(`two versions are kept beside each other: agent/${as}`); }
      }
      into1(as, b, `${lies(x.W)}/${rel}`); replaceFile(at(x.W, rel), at(to, as)); await x.step("archiving");
    }
    for (const rel of filesIn(to)) if (rel !== LIST) into1(rel, text(to, rel), `${lies(to)}/${rel}`); // written in the last moment, also where an ended run had moved it
    x.put(join(to, LIST), Buffer.from(`The plan as it went back into the project. Git's id of each file, by which a later change of one is seen:\n${filesIn(to).filter((r) => r !== LIST).map((r) => `- ${idOf(bytesOf(at(to, r))!)} ${r}\n`).join("")}`));
    for (const d of ["tasks", "ideas"]) try { rmdirSync(join(x.W, d)); } catch {} await x.step("archived"); if (late) x.say(`${many(late, "file")} written meanwhile ${late === 1 ? "is" : "are"} in the project, not committed`);
    const s = await x.synced(); if (s.state !== "synced") return end(false, [`the plan lies in the project again, and GitHub does not know it yet: ${x.whyNot(s)}`]);
    rmSync(join(x.GD, NOTE), { force: true }); x.say(`the plan lies in the project again; the notes keep it in archive/${n!.archive}/${named(x)}`); return end(true, [], true);
  });
}
const filesIn = (d: string, rel = ""): string[] => namesIn(rel ? at(d, rel) : d).flatMap((n) => { const r = rel ? `${rel}/${n}` : n; return stat(at(d, r))?.isDirectory() ? filesIn(d, r) : [r]; });
/** What must not stand in the project, which others may read: what looks like a key, and the words of the notes' terms.txt. Only the line is named. */
function unfit(x: Move, rel: string, b: Buffer | null): string[] {
  if (!b || !isPlan(rel)) return [b ? "is no file of a plan; take it out of there first" : "could not be read"]; const terms = loadNotes(x.M).terms, no = x.judged(`agent/${rel}`, b); if (!terms && stat(join(x.M, "terms.txt"))) throw new Stop("terms.txt in the private notes could not be read, so nobody knows which words must stay private");
  const l = terms?.length ? b.toString("utf8").split(/\r?\n/).flatMap((t, i) => (terms.some((w) => w.re.test(t)) ? [i + 1] : [])) : []; return [...(no ? [no.why] : []), ...(l.length ? [`names something that terms.txt keeps private (line ${l.slice(0, 5).join(", ")})`] : [])];
}
const guard = (x: Move) => [...x.inWork()].flatMap(([rel, b]) => unfit(x, rel, b).map((w) => `agent/private/work/${rel} ${w}`));
/** The one way a text of the notes comes into the project: `unfit` judges the very bytes it writes. The project's own copy counts for nothing until the
 *  way back is done; what somebody wrote there all the same is joined, or kept beside it. true = it was written. */
function give(x: Move, n: Note, rel: string, b: Buffer, lies = `agent/private/work/${rel}`): boolean {
  const k = `|${rel}`, seen = () => { n.seen[k] = { id: idOf(b) }; x.save(n); };
  for (let i = 0; ; i++) {
    x.often(i, `agent/${rel}`); const e = n.seen[k], raw = bytesOf(at(join(x.P, "agent"), rel)), here = raw && !isPointer(raw) ? x.clean(x.pg, x.P, rel, raw, [e?.id, idOf(b)]) : null; if (here?.equals(b)) { if (e?.id !== idOf(b)) seen(); return false; }
    if (e && e.id === idOf(b) && here) return false; // the notes have nothing new, the project has
    const one = here && e?.id !== idOf(here) ? oneOf(rel, x.version(e?.id ?? ""), b, textIn(here)) : b, no = unfit(x, rel, one ?? b); if (no.length) throw new Stop(`${lies} ${no.join("; ")}; it stays there and is not in the project`);
    const as = one ? "" : x.beside("agent", rel, textIn(here!), x.branchOf(x.pg, x.P) || "the project"); if (!x.swap("agent", rel, raw, one ?? b)) continue;
    if (as) x.say(`two versions are kept beside each other: agent/${as}`); seen(); return true;
  }
}
/** All of them, the files that are no more in the notes out of the project, and one commit. */
async function into(x: Move, n: Note, o: Options): Promise<void> {
  const A = join(x.P, "agent"), work = x.inWork(), had = x.planIn("HEAD"), here = () => { const odd: string[] = [], r = x.sourcesIn("", x.P, "", had, odd, []); if (odd.length) throw new Stop(odd[0]); return r; }; let wrote = 0;
  for (const [rel, b] of work) { if (!b) throw new Stop(`agent/private/work/${rel} could not be read`); wrote += give(x, n, rel, b) ? 1 : 0; } await x.step("put");
  for (const s of here()) if (!work.has(s.rel) && n.seen[`|${s.rel}`]?.id === s.id) x.swap("agent", s.rel, s.raw, null); // deleted in the notes since the move; written meanwhile, it stays
  for (const rel of [STATUS, BACKLOG]) { const b = bytesOf(at(A, rel)); if (b && isPointer(b)) x.swap("agent", rel, b, null); } // the notes have none
  if (wrote) x.say(`into the project: ${many(wrote, "file")}`); if (o.commit === false) return;
  const now = here(), names = new Set(now.map((s) => s.rel)), made = x.commitOfFiles([...[...had.keys()].filter((r) => !names.has(r)).map((r): [string, string] => [`agent/${r}`, ""]), ...now.filter((s) => x.taken(s.rel, had)).map((s): [string, string] => [`agent/${s.rel}`, x.blob(s.rel, s.bytes)])], "chore: the plan and state of this project are in the project again"); made?.take();
}
