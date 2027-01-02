// D101 (n) The move of a project's plan into its private notes, and the way back. What moves: agent/STATUS.md, agent/tasks/*.md
// and agent/ideas/BACKLOG.md, to agent/private/work/ with the same names. Which of the two places counts is said by one line alone,
// the first of work/README.md (STATE_MARK, `lookUp` in server/place.ts), so each step before it changes nothing for anyone:
//   in    look → copy → sync, and read GitHub's files back → look at the sources again → the marker, sync → what was written
//         meanwhile is joined in → the project's own commit: the files out, a pointer line in
//   back  join what is late, sync → the texts pass the leak guard → copy into the project → its commit → compare again → the
//         first line says `agent-work: back` → the files go to archive/work-<date>/
// Ended at any moment, the next run goes on: what this device had done is noted in the notes' own `.git` (NOTE), never sent.
// A changed task in another worktree of the project comes along: joined against the version its branch began with (joinText),
// else kept beside as "x (from <branch>).md". Branches without a worktree are not read.
// It sends nothing itself: every send is a sync (server/notes.ts). The project's commit is never pushed from here.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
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

export const STATE_BACK = "agent-work: back";
const WORDS_IN = "The plan and state of this project lie here, under the names they had in its agent/ folder: STATUS.md, tasks/, ideas/. One place for every branch, worktree and device.";
const WORDS_BACK = "The plan and state of this project lie in the project again, in its agent/ folder. What was here is in archive/.";
const STATUS = "STATUS.md", BACKLOG = "ideas/BACKLOG.md", NOTE = "apad-move.json", OUT = "apad-moved", POINTER = Buffer.from(`${STATE_AWAY}\n`);

export interface Options { /** false: the project's files and history are left for a commit made by hand (of this project: a landing) */ commit?: boolean; /** told after each step; tests write in between */ at?: (step: string) => unknown }
export interface Outcome { ok: boolean; lines: string[]; /** why nothing, or nothing more, was done */ stops: string[]; /** where the plan counts now */ kind: "project" | "private" | "absent" | "none"; /** nothing is left to do */ done: boolean }
/** What this device has done of a move. `seen`: of each source, by checkout and name, the version that is in the notes, and under which name where that is another. */
interface Note { way: "in" | "back"; /** the marker came from another device: that one takes the files out of the project */ theirs?: boolean; /** what was copied before the marker: name → id */ wrote: Record<string, string>; seen: Record<string, { id: string; as?: string; /** taken out of the project: a file of that name there now is a new one, not a change of this */ out?: true }>; /** (back) the files put into the project are in its history */ landed?: boolean; /** (back) the folder in archive/ */ archive?: string }
interface Source { /** the worktree's name in its repository, "" = the main checkout */ key: string; from: string; rel: string; bytes: Buffer; id: string }
interface Tree { key: string; dir: string; from: string; /** path → id of the plan's files where its branch began */ was: Map<string, string>; /** the versions the main checkout's branch has had since */ had: Set<string> }

const idOf = (b: Uint8Array, length = 40) => createHash(length === 64 ? "sha256" : "sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
const stat = (p: string) => { try { return lstatSync(p); } catch { return null; } };
const bytesOf = (p: string): Buffer | null => { try { return lstatSync(p).isFile() ? readFileSync(p) : null; } catch { return null; } };
const at = (d: string, rel: string) => join(d, ...rel.split("/"));
const firstLine = (b: Uint8Array | null) => (b ? Buffer.from(b).toString("utf8").replace(/^\ufeff/, "").split(/\r?\n/, 1)[0].trim() : "");
const isPointer = (b: Uint8Array) => firstLine(b) === STATE_AWAY;
/** A file of the plan, a second version of one too. */
const isPlan = (rel: string) => { const first = rel.replace(/\.md$/, "").replace(SECOND, ""); return rel.endsWith(".md") && (first === "STATUS" || first === "ideas/BACKLOG" || /^tasks\/[^/]+$/.test(rel)); };
const namesIn = (d: string) => { try { return readdirSync(d).sort(); } catch { return []; } };
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
class Stop extends Error {}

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
  const load = (): Note | null => { try { const j = JSON.parse(readFileSync(join(GD, NOTE), "utf8")); return j && (j.way === "in" || j.way === "back") && j.seen && j.wrote ? j : null; } catch { return null; } };
  const put = (file: string, b: Uint8Array) => { const tmp = join(GD, "apad-move.tmp"); writeFileSync(tmp, b); replaceFile(tmp, file); };
  const save = (n: Note) => put(join(GD, NOTE), Buffer.from(`${JSON.stringify(n)}\n`));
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
      if (isPointer(b)) continue; b = clean(g, dir, rel, b, [known.get(rel)]); out.push({ key, from, rel, bytes: b, id: idOf(b) });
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
    const give = (rel: string, b: Buffer) => { want.set(rel, b); ids.set(`work/${rel}`, idOf(b)); }, mine = sourcesIn("", P, branchOf(pg, P) || basename(P), planIn("HEAD"), stops, stays); let changed = 0;
    for (const s of mine) { give(s.rel, s.bytes); seen[`|${s.rel}`] = { id: s.id }; versions.push(s.bytes); }
    for (const t of all) for (const s of sourcesIn(t.key, t.dir, t.from, t.was, stops, stays)) {
      const was = t.was.get(s.rel); if (same(s, was) || [...t.had].some((id) => same(s, id))) continue; changed++; versions.push(s.bytes);
      const here = want.get(s.rel), one = here ? oneOf(s.rel, was ? version(was) : null, here, s.bytes) : s.bytes; let as = s.rel;
      if (one) give(s.rel, one); else { as = secondName(join(GD, "none"), ids, `work/${s.rel}`, t.from, s.id).slice(5); if (!want.has(as)) seconds.push(as); give(as, s.bytes); }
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
  const layIn = (rel: string, b: Uint8Array) => { let d = M; for (const n of ["work", ...rel.split("/").slice(0, -1)]) { d = join(d, n); try { mkdirSync(d); } catch {} if (!itself(d)) throw new Stop(`${n} in the private notes is not a folder of its own`); } put(at(W, rel), b); };
  const lay = (g: Gathered, n: Note) => {
    const had = inWork(); Object.assign(n.wrote, Object.fromEntries([...g.want].map(([rel, b]) => [rel, idOf(b)]))); const noted = { ...n.wrote }; // noted first: a copy that was cut off is known as one
    save(n); for (const rel of had.keys()) if (!g.want.has(rel)) { rmSync(at(W, rel), { force: true }); delete noted[rel]; }
    for (const [rel, b] of g.want) if (!had.get(rel)?.equals(b)) layIn(rel, b); n.wrote = noted; n.seen = g.seen; const ids = new Set([...g.want.values()].map((b) => idOf(b))); for (const v of g.versions) if (!ids.has(idOf(v))) keep(v); save(n);
  };

  // ---- GitHub ----
  /** A sync that waits for another one in this folder, and goes again when another device was faster. */
  const synced = async (): Promise<Result> => { for (let n = 0; ; n++) { const r = await sync({ ...c, out: undefined }); if (r.state === "synced" || n >= 120 || (r.state !== "busy" && (r.state !== "waiting" || r.trouble || n >= 10))) return r; await Bun.sleep(r.state === "busy" ? 500 : 0); } };
  const whyNot = (r: Result) => r.lines.at(-1)?.replace(/^notes: /, "") ?? r.state;
  /** Names of `of` that GitHub does not have with these very bytes. */
  const missing = async (of: Iterable<[string, Uint8Array]>): Promise<string[]> => { const b = await readBack(c); if ("why" in b) throw new Stop(`GitHub's files could not be read back: ${b.why}`); return [...of].filter(([rel, x]) => { const id = b.files.get(`work/${rel}`); return !id || id !== idOf(x, id.length); }).map(([rel]) => rel); };

  // ---- what was written at the old place since ----
  interface Late { s: Source; was: string; as: string }
  const key = (s: Source) => `${s.key}|${s.rel}`;
  const lateOnes = (n: Note, odd: string[]): Late[] => {
    const out: Late[] = []; let mine = new Map<string, string>();
    if (n.theirs) { const head = commitOf(pg, P), up = commitOf(pg, P, "@{upstream}"), base = up ? runGit(pg, P, ["merge-base", head, up]).out.trim() : ""; mine = planIn(base || head); } // what GitHub's project has came with the other device's move
    for (const s of sourcesIn("", P, branchOf(pg, P) || basename(P), planIn("HEAD"), odd, [])) { const e = n.seen[key(s)], was = e?.id ?? mine.get(s.rel) ?? ""; if (!same(s, was)) out.push({ s, was: e?.out ? "" : was, as: e?.as ?? s.rel }); }
    for (const t of trees()) for (const s of sourcesIn(t.key, t.dir, t.from, t.was, odd, [])) { const e = n.seen[key(s)], was = e?.id ?? t.was.get(s.rel) ?? ""; if (!same(s, was) && !same(s, t.was.get(s.rel)) && ![...t.had].some((id) => same(s, id))) out.push({ s, was, as: e?.as ?? s.rel }); }
    return out;
  };
  /** Into the notes, which count now: joined with what stands there, else beside it. "" = done, else why not. */
  const takeIn = (l: Late, n: Note): string => {
    const no = refused(l.s.rel, l.s.bytes); if (no) return `agent/${l.s.rel}${l.s.key ? ` in the worktree ${l.s.from}` : ""} was written after the move and ${no}; it stays where it is`;
    const was = version(l.was); let as = l.as; keep(l.s.bytes);
    for (let i = 0; ; i++) { // a session may write the same file just now
      const p = at(W, as), here = bytesOf(p), one = here ? oneOf(as, was, here, l.s.bytes) : l.s.bytes;
      if (!one) { as = secondName(M, new Map(), `work/${l.s.rel}`, l.s.from, l.s.id).slice(5); layIn(as, l.s.bytes); break; }
      const now = bytesOf(p); if (i < 20 && (now === null) !== (here === null) || (now && here && !now.equals(here))) continue; if (!here?.equals(one)) layIn(as, one); break;
    }
    n.seen[key(l.s)] = { id: l.s.id, ...(as === l.s.rel ? {} : { as }) }; save(n); say(`joined in: agent/${l.s.rel}${l.s.key ? ` of the worktree ${l.s.from}` : ""}, written after the move${as === l.s.rel ? "" : `, as ${as}`}`); return "";
  };
  const late = (n: Note): { took: number; held: string[] } => { const held: string[] = []; let took = 0; for (const l of lateOnes(n, held)) { const no = takeIn(l, n); if (no) held.push(no); else took++; } return { took, held }; };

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
  return { lines, say, P, M, W, GD, c, m, pg, found, step, load, save, put, gather, present, inWork, lay, layIn, synced, whyNot, missing, late, lateOnes, takeIn, noCommit, commitOfFiles, blob, taken, planIn, sourcesIn, clean, judged, trees, branchOf, oneOf };
}
type Move = Exclude<ReturnType<typeof open>, string>;
const readme = (x: { W: string }) => bytesOf(join(x.W, "README.md"));
/** work/README.md with this first line; what somebody wrote below it stays. */
function mark(x: Move, line: string, words: string): void {
  const was = readme(x)?.toString("utf8") ?? "", first = firstLine(readme(x)), rest = [STATE_MARK, STATE_BACK].includes(first) ? was.replace(/^\ufeff?[^\n]*\n?/, "") : was, own = [WORDS_IN, WORDS_BACK].reduce((t, w) => t.replace(`${w}\n`, ""), rest);
  x.layIn("README.md", Buffer.from(`${line}\n${words}\n${own}`));
}
async function run(c: Ctx, o: Options, f: (x: Move, done: (ok: boolean, stops?: string[], all?: boolean) => Outcome) => Promise<Outcome>, alone = true): Promise<Outcome> {
  const x = open(c, o); if (typeof x === "string") { c.out?.(`stopped: ${x}`); return { ok: false, lines: [`stopped: ${x}`], stops: [x], kind: "none", done: false }; }
  const end = (ok: boolean, stops: string[] = [], done = false): Outcome => { for (const s of stops) x.say(`stopped: ${s}`); return { ok, lines: x.lines, stops, kind: lookUp(x.P)?.kind ?? "none", done }; };
  const l = alone ? takeLock(x.GD, join(x.GD, "apad-move.lock")) : null; if (l === "busy") return end(false, ["another move of this project's plan is under way"]); if (l && "error" in l) return end(false, [`the notes folder cannot be written (${l.error})`]);
  try { return await f(x, end); } catch (e) { if (e instanceof Stop) return end(false, [e.message]); const code = (e as { code?: string }).code; if (code) return end(false, [`a file could not be written or moved (${code}): ${(e as Error).message}`]); throw e; } finally { l?.release(); }
}
/** The playbook a project uses here knows where a moved plan lies. */
const playbookKnows = (P: string) => { const pb = projectPlaybook(P); return !!pb && !!bytesOf(join(pb, "bin", "state-folder")); };
const wayBackOpen = (x: Move) => firstLine(readme(x)) === STATE_BACK && x.load()?.way === "back";
/** Files of a plan in the notes though the project's own count: another device wrote them while it did not know of the way back. */
const strays = (x: Move): string[] => firstLine(readme(x)) !== STATE_BACK || x.load() ? [] : [...[...x.inWork().keys()].map((r) => `work/${r}`), ...namesIn(join(x.M, "archive")).filter((d) => /^work-\d{4}-/.test(d)).flatMap((d) => {
  const to = join(x.M, "archive", d), put = new Map((bytesOf(join(to, LIST))?.toString("utf8") ?? "").split("\n").flatMap((l): [string, string][] => { const e = /^- ([0-9a-f]{40}) (.+)$/.exec(l); return e ? [[e[2], e[1]]] : []; }));
  return put.size ? filesIn(to).filter((r) => r !== LIST && put.get(r) !== idOf(bytesOf(at(to, r)) ?? Buffer.alloc(0))).map((r) => `archive/${d}/${r}`) : []; })];
/** In a plan's folder in archive/: what was put there, by git's ids. Git's merge takes a move of the files for a rename (also with merge.renames off, seen with
 *  2.47) and lays what another device wrote into work/ meanwhile into archive/, where nobody would look for it. */
const LIST = "README.md";

const LOST = "written in the notes after the way back, by a device that did not know of it, and not in the project: ";
/** What a move would take along and what stops it. Changes no file; it asks GitHub what it has. */
export function look(c: Ctx, o: Options = {}): Promise<Outcome> {
  return run(c, o, async (x, end) => {
    const { kind } = x.found, n = x.load(); if (kind === "absent") return end(false, ["the plan lies in private notes that are not on this computer"]);
    if (kind === "private") {
      const odd: string[] = [], l = x.lateOnes(n ?? { way: "in", theirs: true, wrote: {}, seen: {} }, odd), left = [...x.planIn("HEAD").keys()].filter((r) => r.startsWith("tasks/")).length;
      x.say(`the plan lies in the private notes: ${many(x.inWork().size, "file")}`); for (const e of l) x.say(`written at the old place since: agent/${e.s.rel}${e.s.key ? ` in the worktree ${e.s.from}` : ""}`);
      if (left) x.say(`the project still has ${many(left, "task file")}${n && !n.theirs ? "; the next run takes them out" : "; they go with its next pull"}`); if (n?.way === "back") x.say("the way back has begun and is not finished"); return end(!odd.length, odd, !l.length && !left);
    }
    if (wayBackOpen(x)) return end(false, ["the way back is not finished: run it again"]);
    const g = x.gather(), stops = [...g.stops, ...x.present(g, n)], b = await readBack(c), mine = runGit(x.m, x.M, ["rev-parse", "--verify", "--quiet", "HEAD"]).out.trim(); if (!playbookKnows(x.P)) stops.push("the playbook of this project does not know a moved plan yet (it has no bin/state-folder)"); if (!g.mine.length) stops.push("the project has no plan to move");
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
    if (x.found.kind === "absent") return end(false, ["the plan lies in private notes that are not on this computer"]);
    if (wayBackOpen(x) || x.load()?.way === "back") return end(false, ["the way back is not finished: run it again"]);
    const first = await x.synced(), lost = strays(x); if (lost.length) x.say(LOST + lost.join(", ")); if (first.state !== "synced") return end(false, [`the notes are not the same as on GitHub: ${x.whyNot(first)}`]);
    let n = x.load();
    if (lookUp(x.P)?.kind !== "private") { // the sync may have brought another device's marker
      if (!playbookKnows(x.P)) return end(false, ["the playbook of this project does not know a moved plan yet (it has no bin/state-folder)"]);
      if (!n || n.theirs) n = { way: "in", wrote: {}, seen: {} }; let g = x.gather(); if (!g.mine.length) return end(false, ["the project has no plan to move"]);
      for (let i = 0; ; i++) {
        const stops = [...g.stops, ...x.present(g, n)]; if (stops.length) return end(false, stops); x.lay(g, n); await x.step(i ? "again" : "copied");
        const s = await x.synced(); if (s.state !== "synced") return end(false, [`the copies are not on GitHub yet, so the project's own files still count: ${x.whyNot(s)}`]);
        const not = await x.missing(g.want); if (not.length) return end(false, [`GitHub does not have ${not.slice(0, 5).join(", ")} as it is here, so the project's own files still count`]); await x.step(i ? "sent-again" : "sent");
        const now = x.gather(); if (now.want.size === g.want.size && [...now.want].every(([r, b]) => g.want.get(r)?.equals(b)) || i >= 3) break; g = now; // what is written after this look is joined in below
      }
      x.say(`copied: ${many(g.want.size, "file")}, on GitHub with the same bytes`); for (const s of g.seconds) x.say(`two versions are kept beside each other: ${s}`);
      mark(x, STATE_MARK, WORDS_IN); await x.step("marked");
    }
    n ??= { way: "in", theirs: true, wrote: {}, seen: {} };
    const s = await x.synced(); if (s.state !== "synced") return end(false, [`the plan counts in the private notes of this computer, and GitHub does not know it yet: ${x.whyNot(s)}`]);
    await x.step("told"); const held: string[] = [], again = async () => { const r = x.late(n!); held.push(...r.held); if (r.took) { const z = await x.synced(); if (z.state !== "synced") throw new Stop(`what was written since is joined in, and not on GitHub yet: ${x.whyNot(z)}`); } };
    left(x, n); await again(); await x.step("late"); if (held.length) return end(false, held);
    if (n.theirs) { x.say("the plan was moved by another device; the project's own files go with the next pull"); return end(true, [], true); }
    if (o.commit === false) { x.say("the project's own files are left for a commit made by hand: agent/tasks/ out, the pointer line in agent/STATUS.md and agent/ideas/BACKLOG.md"); return end(true); }
    const no = x.noCommit(); if (no) return end(false, [`the plan counts in the private notes; the project's own files stay for now: ${no}`]);
    const miss = await x.missing([...x.inWork()].flatMap(([r, b]) => (b ? [[r, b] as [string, Buffer]] : []))); if (miss.length) return end(false, [`not on GitHub as it is here, so the project's own files stay: ${miss.slice(0, 5).join(", ")}`]);
    await takeOut(x, n); await again(); if (held.length) return end(false, held); await x.step("finished"); x.say("the plan lies in the private notes, and the project keeps a line that says so; its commit is not pushed"); return end(true, [], true);
  });
}
const outOf = (x: Move) => join(x.GD, OUT);
/** Files an ended run had taken out of the project and not yet compared. */
function left(x: Move, n: Note): void {
  const from = x.branchOf(x.pg, x.P) || basename(x.P), D = outOf(x), rels = filesIn(D);
  for (const rel of rels) {
    let b = bytesOf(at(D, rel)); if (!b) continue; b = x.clean(x.pg, x.P, rel, b, [n.seen[`|${rel}`]?.id]); const s: Source = { key: "", from, rel, bytes: b, id: idOf(b) }, e = n.seen[`|${rel}`];
    if (!isPointer(b) && e?.id !== s.id) { const no = x.takeIn({ s, was: e?.out ? "" : e?.id ?? "", as: e?.as ?? rel }, n); if (no) { if (!stat(at(join(x.P, "agent"), rel))) { mkdirSync(dirname(at(join(x.P, "agent"), rel)), { recursive: true }); renameRetry(at(D, rel), at(join(x.P, "agent"), rel)); } throw new Stop(no); } }
    const now = n.seen[`|${rel}`]; if (now && !isPointer(b)) { now.out = true; x.save(n); } rmSync(at(D, rel), { force: true });
  }
  rmSync(D, { recursive: true, force: true });
}
/** The project's own files out, each compared once more after it is out of reach, the pointer lines in, and one commit. */
async function takeOut(x: Move, n: Note): Promise<void> {
  const A = join(x.P, "agent"), had = x.planIn("HEAD"), odd: string[] = [], here = x.sourcesIn("", x.P, "", had, odd, []).map((s) => s.rel), list = had.has(BACKLOG) || !!stat(at(A, BACKLOG)), pointer = x.blob(STATUS, POINTER); if (odd.length) throw new Stop(odd[0]);
  const points = [STATUS, ...(list ? [BACKLOG] : [])], made = x.commitOfFiles([...[...had.keys()].filter((r) => !points.includes(r)).map((r): [string, string] => [`agent/${r}`, ""]), ...points.filter((r) => x.taken(r, had)).map((r): [string, string] => [`agent/${r}`, pointer])], "chore: the plan and state of this project are kept in its private notes");
  mkdirSync(join(outOf(x), "tasks"), { recursive: true }); mkdirSync(join(outOf(x), "ideas"), { recursive: true });
  for (const rel of here) renameRetry(at(A, rel), at(outOf(x), rel)); await x.step("out");
  for (const rel of points) { mkdirSync(dirname(at(A, rel)), { recursive: true }); if (!bytesOf(at(A, rel))) x.put(at(A, rel), POINTER); } try { rmdirSync(join(A, "tasks")); } catch {} // not empty: what stays is there
  await x.step("pointed"); left(x, n); await x.step("compared"); made?.take(); await x.step("committed");
}

/** The plan back into the project. The private notes count until all of it is there. */
export function back(c: Ctx, o: Options = {}): Promise<Outcome> {
  return run(c, o, async (x, end) => {
    let n = x.load();
    if (x.found.kind !== "private" && !wayBackOpen(x)) { const s = strays(x); return end(false, [x.found.kind === "absent" ? "the plan lies in private notes that are not on this computer" : `the plan lies in the project already${s.length ? `; ${LOST}${s.join(", ")}` : ""}`]); }
    if (!wayBackOpen(x)) {
      const no = o.commit === false ? "" : x.noCommit(); if (no) return end(false, [no]);
      const sync1 = async () => { const s = await x.synced(); if (s.state !== "synced") throw new Stop(`the notes are not the same as on GitHub: ${x.whyNot(s)}`); }; await sync1(); n = x.load() ?? { way: "in", theirs: true, wrote: {}, seen: {} };
      left(x, n); const l = x.late(n); if (l.held.length) return end(false, l.held); if (l.took) await sync1(); for (const s of x.sourcesIn("", x.P, "", x.planIn("HEAD"), [], [])) n.seen[`|${s.rel}`] ??= { id: s.id }; /* all of it is in the notes */ delete n.theirs; n.way = "back"; x.save(n); await x.step("joined");
      const stops = guard(x); if (stops.length) return end(false, stops);
      await into(x, n, o); await x.step("committed-back");
      if (o.commit === false && !n.landed) { const has = x.planIn("HEAD"), not = [...x.inWork().keys()].filter((r) => !has.has(r)); if (not.length || !has.size) { x.say(`the files are in the project folder, and ${many(not.length, "file")} not in its history yet; the private notes count until then. Commit them, bring them to the main checkout, then run this again`); return end(true); } }
      n.landed = true; x.save(n);
      await sync1(); { const s = guard(x); if (s.length) return end(false, s); } await into(x, n, o); await x.step("compared-back");
      let name = `work-${today()}`; for (let i = 2; stat(join(x.M, "archive", name)); i++) name = `work-${today()}-${i}`; n.archive = name; x.save(n);
      mark(x, STATE_BACK, WORDS_BACK); await x.step("marked-back");
    }
    const to = join(x.M, "archive", n!.archive!); let late = 0;
    for (const [rel, b] of x.inWork()) { mkdirSync(dirname(at(to, rel)), { recursive: true }); if (!itself(dirname(at(to, rel)))) throw new Stop("archive in the private notes is not a folder of its own"); if (b && stat(at(to, rel))) { late += give(x, n!, rel, b) ? 1 : 0; rmSync(at(x.W, rel)); continue; } /* written once more since an ended run */ renameRetry(at(x.W, rel), at(to, rel)); if (b) late += give(x, n!, rel, bytesOf(at(to, rel)) ?? b) ? 1 : 0; await x.step("archiving"); }
    for (const rel of filesIn(to)) if (rel !== LIST) late += give(x, n!, rel, bytesOf(at(to, rel))!) ? 1 : 0; // written in the last moment, also where an ended run had moved it
    x.put(join(to, LIST), Buffer.from(`The plan as it went back into the project. Git's id of each file, by which a later change of one is seen:\n${filesIn(to).filter((r) => r !== LIST).map((r) => `- ${idOf(bytesOf(at(to, r))!)} ${r}\n`).join("")}`));
    for (const d of ["tasks", "ideas"]) try { rmdirSync(join(x.W, d)); } catch {} await x.step("archived"); if (late) x.say(`${many(late, "file")} written meanwhile ${late === 1 ? "is" : "are"} in the project, not committed`);
    const s = await x.synced(); if (s.state !== "synced") return end(false, [`the plan lies in the project again, and GitHub does not know it yet: ${x.whyNot(s)}`]);
    rmSync(join(x.GD, NOTE), { force: true }); x.say(`the plan lies in the project again; the notes keep it in archive/${n!.archive}/`); return end(true, [], true);
  });
}
const filesIn = (d: string, rel = ""): string[] => namesIn(rel ? at(d, rel) : d).flatMap((n) => { const r = rel ? `${rel}/${n}` : n; return stat(at(d, r))?.isDirectory() ? filesIn(d, r) : [r]; });
/** What must not stand in the project, which others may read: what looks like a key, and the words of the notes' terms.txt. Only the line is named. */
function guard(x: Move): string[] {
  const out: string[] = [], terms = loadNotes(x.M).terms ?? [];
  for (const [rel, b] of x.inWork()) {
    if (!b || !isPlan(rel)) { out.push(`agent/private/work/${rel} is no file of a plan; take it out of there first`); continue; } const no = x.judged(`agent/${rel}`, b); if (no) out.push(`agent/private/work/${rel} ${no.why}`);
    const l = terms.length ? b.toString("utf8").split(/\r?\n/).flatMap((t, i) => (terms.some((w) => w.re.test(t)) ? [i + 1] : [])) : []; if (l.length) out.push(`agent/private/work/${rel} names something that terms.txt keeps private (line ${l.slice(0, 5).join(", ")})`);
  }
  return out;
}
/** One file of the notes into the project, whose own copy counts for nothing until the way back is done; true = it was written. What somebody wrote
 *  there all the same is joined, or kept beside it. */
function give(x: Move, n: Note, rel: string, b: Buffer): boolean {
  const p = at(join(x.P, "agent"), rel), k = `|${rel}`, e = n.seen[k], raw = bytesOf(p), here = raw && !isPointer(raw) ? x.clean(x.pg, x.P, rel, raw, [e?.id, idOf(b)]) : null; if (here?.equals(b)) { if (e?.id !== idOf(b)) { n.seen[k] = { id: idOf(b) }; x.save(n); } return false; }
  if (e && e.id === idOf(b) && here) return false; // the notes have nothing new, the project has
  const was = e ? runGit(x.m, x.M, ["cat-file", "blob", e.id]) : null, one = here ? (e?.id === idOf(here) ? b : x.oneOf(rel, was?.code === 0 ? Buffer.from(was.raw!) : null, b, here)) : b;
  mkdirSync(dirname(p), { recursive: true }); if (!one) { const as = secondName(join(x.P, "agent"), new Map(), rel, x.branchOf(x.pg, x.P) || "the project", idOf(here!)); x.put(at(join(x.P, "agent"), as), here!); x.say(`two versions are kept beside each other: agent/${as}`); }
  x.put(p, one ?? b); n.seen[k] = { id: idOf(b) }; x.save(n); return true;
}
/** All of them, the files that are no more in the notes out of the project, and one commit. */
async function into(x: Move, n: Note, o: Options): Promise<void> {
  const A = join(x.P, "agent"), work = x.inWork(), had = x.planIn("HEAD"); let wrote = 0; for (const [rel, b] of work) wrote += give(x, n, rel, b!) ? 1 : 0; await x.step("put");
  for (const s of x.sourcesIn("", x.P, "", had, [], [])) if (!work.has(s.rel) && n.seen[`|${s.rel}`]?.id === s.id) rmSync(at(A, s.rel), { force: true }); // deleted in the notes since the move
  for (const rel of [STATUS, BACKLOG]) { const b = bytesOf(at(A, rel)); if (b && isPointer(b)) rmSync(at(A, rel)); } // the notes have none
  if (wrote) x.say(`into the project: ${many(wrote, "file")}`); if (o.commit === false) return;
  const now = x.sourcesIn("", x.P, "", had, [], []), names = new Set(now.map((s) => s.rel)), made = x.commitOfFiles([...[...had.keys()].filter((r) => !names.has(r)).map((r): [string, string] => [`agent/${r}`, ""]), ...now.filter((s) => x.taken(s.rel, had)).map((s): [string, string] => [`agent/${s.rel}`, x.blob(s.rel, s.bytes)])], "chore: the plan and state of this project are in the project again"); made?.take();
}
