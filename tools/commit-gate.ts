// bun tools/commit-gate.ts --message FILE [-C DIR] — SPEC D126: a commit in an APAD development checkout holds code the
// whole selftest passed on. Run by tools/githooks/commit-msg. The selftest writes its result, pass or fail, through
// `record()` into `<common git folder>/apad-selftest/` (shared by the checkout's worktrees, never committed):
// `<code key>.json` = the newest result for that code, `green/<tree>` = that exact tree passed (what a release asks), `failed/<time>-<tree>.log` = the output of the last failed
// runs and of the last failed results.
// `rerun/<code key>` = the one rerun of only the failed phases (`apad selftest --failed`) this code gets has begun: made
// before it starts and gone only once a whole run passed, so no code gets a second one.
// `begun/<code key>-<time>-<pid>` = a whole run on this code has begun and left no result (yet): one newer than the
// newest result says that this result is not the last word on the code.
// A run that did not test the playbook version its tree names leaves no result at all (playbookProblem).
// The code key is a hash over the tree's entries without those the selftest does not judge as code: documents (isDoc),
// the playbook's pointer (its submodule is `ignore = all`) and the role files generated from it. So a commit passes
// when the same code passed, also with other documents (the newest result for that code decides), or when its code is
// HEAD's; what the selftest asks of documents (docProblems) is asked of the commit's own.
// `--pushed-wip A..B` (run by the pre-push hook for main): exit 1 when the range holds a `wip:` commit.
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, resolve, join } from "node:path";
import { renameOver, writeAtomic } from "../server/atomic";
import { FIXTURE, type FirstFailure, firstFailure, greenFile, inFixture } from "../server/devrecord";
import { redact } from "../server/redact";
import { pinHint, pinnedHere } from "../server/runtimes";
import { docProblems, isDoc, PRIVATE_RULES } from "./doc-limits";

/** Which phases of a whole run failed and passed, and its failures that belong to no phase (left files, a crash). */
export interface Phases { failed: string[]; passed: string[]; outside: string[] }
/** `phases`, `system`, `pinned` (it ran on the pinned Bun): of a failed whole run, for its rerun. `rerun`: a pass that a
 *  rerun completed: what failed first, and that run's output. `before`: the phases that failed in the whole run before
 *  this failed one, on the same code. */
export interface Result { result: "pass" | "fail"; tree: string; at: string; failed: string[]; log: string | null; phases?: Phases; system?: string; pinned?: boolean; before?: string[]; rerun?: FirstFailure & { at: string; phases: string[] } }
const RERUN_PHASES = 3, SYSTEM = `${process.platform}-${process.arch}`;
const KEEP_LOGS = 10, KEEP_RESULTS = 100, LOG_CAP = 2 * 1024 * 1024;
const PLAYBOOK = "agentic-pipeline-playbook";

const isFromPlaybook = (path: string) => path === PLAYBOOK || /^\.claude\/agents\//.test(path);

const git = (dir: string, args: string[], env?: Record<string, string>) => {
  const r = Bun.spawnSync(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } as any, windowsHide: true } as any);
  return { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString() };
};
const need = (dir: string, args: string[], env?: Record<string, string>) => { const r = git(dir, args, env); if (!r.ok) throw new Error(`git ${args[0]}: ${r.err.trim().split("\n")[0]}`); return r.out.trim(); };
/** A path git names, absolute. An empty answer is an error, never the folder itself. */
const gitPath = (dir: string, ...args: string[]) => { const p = need(dir, ["rev-parse", ...args]); if (!p) throw new Error(`git rev-parse ${args.join(" ")} named no folder`); return resolve(dir, p); };

/** The tree of an index, written through a copy: the real index (perhaps locked by the commit under way) is untouched.
 *  `files` = take the working files on top of it (`add -A`), as the selftest tested them. */
export function treeOf(dir: string, files: boolean): string {
  const index = process.env.GIT_INDEX_FILE && !files ? resolve(dir, process.env.GIT_INDEX_FILE) : gitPath(dir, "--git-path", "index");
  const copy = join(tmpdir(), `apad-gate-index-${process.pid}-${Math.random().toString(36).slice(2)}`), env = { GIT_INDEX_FILE: copy };
  try {
    if (existsSync(index)) { copyFileSync(index, copy); const t = statSync(index); utimesSync(copy, t.atime, t.mtime); } // git rereads files changed at or after the index's own time
    if (files) need(dir, ["add", "-A", "--", ".", `:(exclude)${PLAYBOOK}`], env); // the playbook stays as the index names it: some versions of git (2.47) stage its folder here despite `ignore = all`
    return need(dir, ["write-tree"], env);
  } finally { rmSync(copy, { force: true }); rmSync(copy + ".lock", { force: true }); }
}

/** The tree's entries (`mode type hash<TAB>path`) that the selftest judges as code. */
const codeEntries = (dir: string, tree: string) => need(dir, ["ls-tree", "-r", "-z", tree]).split("\0").filter((l) => { const p = l.slice(l.indexOf("\t") + 1); return l && !isDoc(p) && !isFromPlaybook(p); });
export const codeKey = (dir: string, tree: string) => createHash("sha256").update(codeEntries(dir, tree).join("\0")).digest("hex").slice(0, 40);

export const storeOf = (dir: string) => join(gitPath(dir, "--git-common-dir"), "apad-selftest");
/** The green record (server/devrecord.ts). `.git/apad-green` is written too: an installed APAD up to 1.0.0
 *  reads only that when it takes an update from this folder. `first`: what failed before a rerun completed the run. */
export function recordGreen(dir: string, tree: string, first?: FirstFailure): void {
  const f = greenFile(gitPath(dir, "--git-common-dir"), tree), d = dirname(f); mkdirSync(d, { recursive: true }); writeFileSync(f, first ? JSON.stringify({ failed: first.failed, log: first.log }) + "\n" : "");
  for (const n of newestFirst(d, /^[0-9a-f]+$/).slice(KEEP_RESULTS)) rmSync(join(d, n), { force: true });
  writeFileSync(join(gitPath(dir, "--absolute-git-dir"), "apad-green"), tree + "\n");
}
const newestFirst = (dir: string, re: RegExp) => { try { return readdirSync(dir).filter((n) => re.test(n)).map((n) => ({ n, t: statSync(join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t || (a.n < b.n ? 1 : -1)).map((x) => x.n); } catch { return []; } };

const RESULT_FILE = /^[0-9a-f]{40}\.json$/;
const parseResult = (text: string): Result | null => { try { const j = JSON.parse(text); return j?.result === "pass" || j?.result === "fail" ? j : null; } catch { return null; } };
const readResult = (file: string): Result | null => { try { return parseResult(readFileSync(file, "utf8")); } catch { return null; } };
/** The output of the failure a result speaks of; of a completed run, its first failure's. */
const logOf = (r: Result | null) => r?.log ?? r?.rerun?.log ?? null;
/** A failed run's output, secrets hidden, the middle left out past the size cap. The newest KEEP_LOGS stay, and those
 *  the newest KEEP_LOGS failed or completed results name, and those a green record names (a release prints them): partial runs never push out the output a refusal points at. */
export function keepOutput(dir: string, text: string, tree = "unknown"): string {
  const d = join(storeOf(dir), "failed"); mkdirSync(d, { recursive: true });
  const file = join(d, `${new Date().toISOString().replace(/[:.]/g, "-")}-${tree.slice(0, 8)}-${process.pid}.log`);
  let b = Buffer.from(redact(text));
  if (b.length > LOG_CAP) b = Buffer.concat([b.subarray(0, LOG_CAP / 2), Buffer.from(`\n… ${b.length - LOG_CAP} bytes left out …\n`), b.subarray(b.length - LOG_CAP / 2)]);
  writeFileSync(file, b, { mode: 0o600 });
  const store = storeOf(dir), named = new Set(newestFirst(store, RESULT_FILE).map((n) => logOf(readResult(join(store, n)))).filter((l) => !!l).slice(0, KEEP_LOGS).map((l) => basename(l!)));
  for (const n of newestFirst(join(store, "green"), /^[0-9a-f]+$/)) { const l = firstFailure(dirname(store), n)?.log; if (l) named.add(basename(l)); }
  for (const n of newestFirst(d, /\.log$/).slice(KEEP_LOGS)) if (!named.has(n)) rmSync(join(d, n), { force: true });
  return file;
}

const inTree = (dir: string, tree: string) => (rel: string) => { const x = git(dir, ["cat-file", "blob", `${tree}:${rel}`]); return x.ok ? x.out : null; };
/** A whole run on this tree begins: its mark, for `record`. A run that is killed or hangs leaves it. */
export function beginRun(dir: string, tree: string): string {
  const d = join(storeOf(dir), "begun"), f = join(d, `${codeKey(dir, tree)}-${Date.now()}-${process.pid}`); mkdirSync(d, { recursive: true });
  writeFileSync(f, ""); for (const n of newestFirst(d, BEGUN).slice(KEEP_RESULTS)) rmSync(join(d, n), { force: true });
  return f;
}
const BEGUN = /^[0-9a-f]{40}-\d+-\d+$/, begunAt = (mark: string) => Number(basename(mark).split("-")[1]);
const begunOn = (dir: string, key: string) => { const d = join(storeOf(dir), "begun"); return newestFirst(d, BEGUN).filter((n) => n.startsWith(key)).map((n) => join(d, n)); };
/** The result of a whole run on the working files of `dir`. A failed run whose documents have problems of their own
 *  says nothing sure about the code, so it is not kept as the code's result: without a pass the code is refused anyway. */
export function record(dir: string, tree: string, result: Result["result"], failed: string[] = [], log: string | null = null, phases?: Phases, mark = ""): void {
  // the private rules file is in no tree, yet the run judged it (tools/rules-test.ts): read where the run read it
  const judged = (rel: string) => { if (rel !== PRIVATE_RULES) return inTree(dir, tree)(rel); try { return readFileSync(join(dir, rel), "utf8"); } catch { return null; } };
  if (result === "fail" && docProblems(judged).length) return;
  const d = storeOf(dir), key = codeKey(dir, tree), f = join(d, `${key}.json`), was = readResult(f); mkdirSync(d, { recursive: true });
  const before = result === "fail" && was?.result === "fail" ? was.phases?.failed : undefined;
  writeAtomic(f, JSON.stringify({ result, tree, at: new Date().toISOString(), failed, log, ...(phases ? { phases, system: SYSTEM, pinned: !pinHint(dir) } : {}), ...(before ? { before } : {}) } satisfies Result) + "\n");
  for (const m of begunOn(dir, key)) if (m === mark || !mark || begunAt(m) < begunAt(mark)) rmSync(m, { force: true }); // a run that began later stays in the way of a rerun
  if (result === "pass") rmSync(claimOf(dir, tree), { force: true }); // a whole run that failed again leaves it: the code had its rerun
  for (const n of newestFirst(join(d, "rerun"), /^[0-9a-f]{40}$/).slice(KEEP_RESULTS)) if (!existsSync(join(d, `${n}.json`))) rmSync(join(d, "rerun", n), { force: true });
  for (const n of newestFirst(d, RESULT_FILE).slice(KEEP_RESULTS)) rmSync(join(d, n), { force: true });
}
export function resultFor(dir: string, tree: string): Result | null {
  try { return readResult(join(storeOf(dir), `${codeKey(dir, tree)}.json`)); } catch { return null; }
}

const claimOf = (dir: string, tree: string) => join(storeOf(dir), "rerun", codeKey(dir, tree));
export interface Rerun { first: Result; raw: string }
/** The failed whole run on exactly this tree that a rerun of its failed phases may complete, or why there is none. What
 *  the run left on record decides; `beginRerun` also asks what holds now. */
export function rerunOf(dir: string, tree: string): Rerun | { why: string } {
  let raw = ""; try { raw = readFileSync(join(storeOf(dir), `${codeKey(dir, tree)}.json`), "utf8"); } catch {}
  const first = parseResult(raw), p = first?.phases;
  if (!first) return { why: "no failed whole run of this code is on record" };
  if (first.result === "pass") return { why: "the newest whole selftest of this code passed, so there is nothing to complete" };
  if (first.tree !== tree) return { why: "the documents are not those of the run that failed" };
  if (!Array.isArray(p?.failed) || !Array.isArray(p?.outside)) return { why: "the record of the run that failed does not say which phases failed" };
  if (p.outside.length || !p.failed.length) return { why: `a failure belongs to the run as a whole (${p.outside.join("; ").slice(0, 300) || "no phase is named"})` };
  if (p.failed.length > RERUN_PHASES) return { why: `${p.failed.length} phases failed, and a rerun completes a run with at most ${RERUN_PHASES}` };
  if (first.pinned !== true) return { why: "the run that failed was not on the pinned Bun" };
  if (first.system !== SYSTEM) return { why: `the run that failed was on another system (${first.system})` };
  if (existsSync(claimOf(dir, tree))) return { why: "this code already had its one rerun, which is still running, was stopped or failed" };
  if (begunOn(dir, codeKey(dir, tree)).length) return { why: "a newer whole run of this code was stopped before it left a result, or is still running" };
  const twice = p.failed.filter((x) => Array.isArray(first.before) && first.before.includes(x));
  if (twice.length) return { why: `${twice.join(", ")} also failed in the whole run before, so this is no slip` };
  return { first, raw };
}
/** Takes the one rerun this code gets, before anything runs: of two at once one gets it, and a stopped one has used it. */
export function beginRerun(dir: string, tree: string): Rerun | { why: string } {
  const r = rerunOf(dir, tree); if ("why" in r) return r;
  const now = pinHint(dir) || playbookProblem(dir, tree); if (now) return { why: now };
  const claim = claimOf(dir, tree); mkdirSync(dirname(claim), { recursive: true });
  try { writeFileSync(claim, `${new Date().toISOString()} ${process.pid}\n`, { flag: "wx" }); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; return { why: "another rerun of this code has just begun" }; }
  if (readRaw(dir, tree) === r.raw) return r;
  rmSync(claim, { force: true }); return { why: "another run of this code ended just now" }; // read before the other one's result came
}
const readRaw = (dir: string, tree: string) => { try { return readFileSync(join(storeOf(dir), `${codeKey(dir, tree)}.json`), "utf8"); } catch { return ""; } };
/** A rerun passed: the run it belongs to is complete, for its code and its tree. Only in the place of the very result it
 *  began from: that one is moved away first, and the new one never replaces a result that came meanwhile. The green
 *  record is written before the result, the last step that can fail: whatever goes wrong, both are as they were. The
 *  code keeps its mark in `rerun/`. Returns why nothing was recorded, or null. */
export function completeRerun(dir: string, tree: string, r: Rerun): string | null {
  const key = codeKey(dir, tree), f = join(storeOf(dir), `${key}.json`), away = `${f}.${process.pid}.away`, other = "another run of this code ended meanwhile, and its result counts";
  const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
  const put = (text: string) => {
    let fd: number; try { fd = openSync(f, "wx", 0o600); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
    try { writeFileSync(fd, text); } catch (e) { closeSync(fd); rmSync(f, { force: true }); throw e; } // a full disk: no half result
    closeSync(fd); return read(f) === text;
  };
  if (begunOn(dir, key).length) return "a newer whole run of this code has begun, and its result counts";
  const greens = [greenFile(gitPath(dir, "--git-common-dir"), tree), join(gitPath(dir, "--absolute-git-dir"), "apad-green")].map((p) => ({ p, was: read(p) }));
  try { renameOver(f, away); } catch (e) { return `the result it completes could not be taken (${(e as Error).message})`; }
  let done = false, wrote = false;
  try {
    if (read(away) !== r.raw) return other;
    const { at, failed, log, phases } = r.first;
    wrote = true; recordGreen(dir, tree, r.first);
    done = put(JSON.stringify({ result: "pass", tree, at: new Date().toISOString(), failed: [], log: null, rerun: { at, phases: phases!.failed, failed, log } } satisfies Result) + "\n");
    return done ? null : other;
  } finally {
    if (!done) {
      if (wrote) for (const { p, was } of greens) try { if (was === null) rmSync(p, { force: true }); else writeAtomic(p, was); } catch {} // one that cannot be written was not changed either. Not begun: what stands there is another run's
      // back in its place, never over another run's result; the same file, as a full disk takes no new one (a disk without links does not have it twice)
      try { linkSync(away, f); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST" && !existsSync(f)) { const old = read(away); if (old !== null) put(old); } }
    }
    try { rmSync(away, { force: true }); } catch {} // held for a moment (Windows): nothing reads it
  }
}

/** An APAD development checkout: the gate's own repository, never the playbook's or another one sharing the hooks. */
export const gated = (dir: string) => existsSync(join(dir, "server", "selftest.ts")) && existsSync(join(dir, "PROGRAM.files")) && existsSync(join(dir, "agent"));

/** The commits and pushes of the checkout `dir` is in (its top or any folder below it) pass APAD's hooks: set where no
 *  hooks folder is configured (a fresh clone). */
export function ensureHooks(dir: string): void {
  const r = git(dir, ["rev-parse", "--show-toplevel"]), top = r.ok ? r.out.trim() : "";
  if (!top || !gated(top) || !existsSync(join(top, "tools", "githooks"))) return;
  if (!git(top, ["config", "--get", "core.hooksPath"]).ok) git(top, ["config", "core.hooksPath", "tools/githooks"]);
}

const { GIT_DIR: _d, GIT_WORK_TREE: _w, GIT_INDEX_FILE: _i, GIT_PREFIX: _p, ...PLAIN } = process.env; // git's own, set in a hook for the outer repository
/** Why a run in `dir` did not test the playbook version that `tree` names (then the run proves nothing for that tree), or
 *  null: it is checked out at that commit without a change, or the tree names none. */
export function playbookProblem(dir: string, tree: string): string | null {
  const want = need(dir, ["ls-tree", tree, PLAYBOOK]).split(/\s+/)[2]; if (!want) return null;
  const at = join(dir, PLAYBOOK), to = `the version this tree names, ${want.slice(0, 7)}`; if (!existsSync(join(at, ".git"))) return `the playbook is not checked out here, so its stand-in was tested and not ${to}`;
  const ask = (...a: string[]) => { const r = Bun.spawnSync(["git", "-C", at, ...a], { stdout: "pipe", stderr: "pipe", env: PLAIN, windowsHide: true } as any); return r.exitCode === 0 ? r.stdout!.toString().trim() : null; };
  const head = ask("rev-parse", "HEAD"), changed = ask("status", "--porcelain", "--untracked-files=all");
  if (head === null || changed === null) return "git could not read the playbook's folder";
  return head !== want ? `the playbook stands at ${head.slice(0, 7)}, not at ${to}` : changed ? "the playbook has changes that are not committed" : null;
}

/** The playbook's copied test files (server/fixtures/playbook) in this tree against the playbook version the tree points
 *  at: what differs. A checkout without that version (a clone without the submodule) cannot tell and names nothing. */
function fixtureProblem(dir: string, tree: string): string | null {
  const list = (at: string, spec: string, e: any) => {
    const r = Bun.spawnSync(["git", "-C", at, "ls-tree", "-r", "-z", spec], { stdout: "pipe", stderr: "ignore", env: e, windowsHide: true } as any);
    return r.exitCode === 0 ? new Map(r.stdout!.toString().split("\0").filter(Boolean).map((l) => [l.slice(l.indexOf("\t") + 1), l.split(/\s/)[2]] as [string, string]).filter(([f]) => inFixture(f))) : null;
  };
  const at = need(dir, ["ls-tree", tree, PLAYBOOK]).split(/\s+/)[2], want = at && existsSync(join(dir, PLAYBOOK, "CORE.md")) ? list(join(dir, PLAYBOOK), at, PLAIN) : null, have = list(dir, `${tree}:${FIXTURE}`, process.env);
  if (!want || !have) return null;
  const off = [...new Set([...want.keys(), ...have.keys()])].filter((f) => want.get(f) !== have.get(f)).sort();
  return off.length ? `the playbook's pointer (${at.slice(0, 7)}) and its copied test files in ${FIXTURE} are not of one version (${off.slice(0, 3).join(", ")}${off.length > 3 ? `, ${off.length} in all` : ""})` : null;
}

/** The branch a commit lands on; during a rebase the one being rebased; "" = none (a detached checkout). */
function branchOf(dir: string): string {
  const b = git(dir, ["symbolic-ref", "-q", "--short", "HEAD"]); if (b.ok) return b.out.trim();
  for (const f of ["rebase-merge/head-name", "rebase-apply/head-name"]) { try { return readFileSync(gitPath(dir, "--git-path", f), "utf8").trim().replace(/^refs\/heads\//, ""); } catch {} }
  return "";
}
const isMain = (branch: string) => /^(main|master)$/.test(branch);
export const RUN = process.platform === "win32" ? "apad.cmd selftest" : "./apad selftest";

/** Why the commit under way is refused, or null. */
export function refusal(dir: string, message: string): string | null {
  const main = isMain(branchOf(dir)), isWip = (subject: string) => /^wip:/i.test(subject);
  if (isWip(message.split(/\r?\n/).find((l) => l.trim() && !l.startsWith("#")) ?? "")) return main ? `Refused (D126): on main unfinished work is never committed. Run \`git switch -c <topic branch>\` and commit there: the change, staged or not, comes along, and the \`wip:\` subject passes.` : null;
  const tree = treeOf(dir, false), r = resultFor(dir, tree), head = git(dir, ["log", "-1", "--format=%s", "HEAD"]), onWip = head.ok && isWip(head.out);
  const fixture = fixtureProblem(dir, tree); if (fixture) return `Refused: ${fixture}. Run \`${RUN.replace("selftest", "playbook bump")}\`: it copies the files and stages both`;
  // no code differs from HEAD (documents, the playbook's pointer): HEAD's code was judged when it was committed. Not so
  // when HEAD is a `wip:` commit: a commit on it, or an amend of it, under a normal subject would pass its code as tested
  const sameAsHead = r?.result !== "pass" && head.ok && codeKey(dir, tree) === codeKey(dir, "HEAD^{tree}");
  if (r?.result === "pass" || (sameAsHead && !onWip)) { // the documents were not part of a run: what the selftest asks of them is asked here
    const docs = docProblems(inTree(dir, tree));
    return docs.length ? `Refused (D126): ${docs.slice(0, 3).join("; ").slice(0, 600)}. Solve that, then commit again.` : null;
  }
  const failed = r ? `${r.failed.slice(0, 3).join("; ").slice(0, 300) || "see its output"}${r.failed.length > 3 ? `; ${r.failed.length} in all` : ""}${!r.log ? "" : existsSync(r.log) ? `; output: ${r.log}` : "; its output is no longer kept"}` : "";
  const hint = pinHint(dir), bun = hint && !pinnedHere(dir) ? `${hint[0].toUpperCase()}${hint.slice(1)}. ` : ""; // the run takes a pinned Bun that is there, or fetches it, unless it cannot
  if (sameAsHead && !main) { // the cause is the commit below, not this change: say so, and both ways on
    const h = need(dir, ["log", "-1", "--format=%h", "HEAD"]);
    return `Refused (CO13): this change adds no code, but the code it stands on, the \`wip:\` commit ${h}, ${r ? `failed its newest selftest (${failed})` : "never passed a whole selftest"}. ${bun}Either start this subject with \`wip:\` too, or ${r ? "fix that code, " : ""}run \`${RUN}\` once and commit again.`;
  }
  const why = r ? `the newest selftest of this code failed (${failed})` : "no whole selftest has passed on the code of this commit";
  const todo = r ? `Fix it, run \`${RUN}\` and commit again${"first" in rerunOf(dir, tree) ? `; if the code is right and only the test slipped, \`${RUN} --failed\` runs just the failed phases again, once` : ""}` : `Run \`${RUN}\` in a checkout holding exactly this change, then commit again`;
  return `Refused (CO13): ${why}. ${bun}${todo}${main ? "; unfinished work goes on a topic branch (`git switch -c <topic branch>`), with a subject that starts with `wip:`" : "; unfinished work on this branch may be committed with a subject that starts with `wip:`"}.`;
}

if (import.meta.main) {
  const a = process.argv.slice(2), opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const dir = resolve(opt("-C") ?? process.cwd()), msg = opt("--message"), range = opt("--pushed-wip");
  if (!msg === !range) { console.error("usage: bun tools/commit-gate.ts [-C DIR] --message FILE | --pushed-wip A..B"); process.exit(2); }
  if (!gated(dir)) process.exit(0);
  try {
    if (range) {
      const [from, to] = range.split(".."), known = !/^0*$/.test(from) && git(dir, ["cat-file", "-e", from]).ok; // a new main, or one not fetched: the whole history
      const wip = need(dir, ["log", "--format=%h %s", known ? `${from}..${to}` : to]).split("\n").filter((l) => /^\S+ wip:/i.test(l));
      if (wip.length) { console.error(`apad commit gate: Refused: main takes no unfinished commit (${wip.slice(0, 3).join("; ").slice(0, 300)}). Reword or squash it into a tested one, then push again.`); process.exit(1); }
    } else {
      const no = refusal(dir, readFileSync(resolve(dir, msg!), "utf8"));
      if (no) { console.error(`apad commit gate: ${no}`); process.exit(1); }
    }
  } catch (e) { console.error(`apad commit gate: Refused: the commit could not be checked (${(e as Error).message}). Solve that, then try again.`); process.exit(1); }
}
