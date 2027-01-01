// bun tools/commit-gate.ts --message FILE [-C DIR] — SPEC D126: a commit in an APAD development checkout holds code the
// whole selftest passed on, or GitHub's checks (tools/hosted-first.ts, through `recordHosted()`: the result names the run and
// is dated by its start, and never comes with a green record). Run by tools/githooks/commit-msg. The selftest writes its
// result, pass or fail, through `record()` into `<common git folder>/apad-selftest/` (shared by the checkout's worktrees, never committed):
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
// The suites do run the playbook and the role files, so a change of them is judged too (samePlaybook): a commit that
// changes them, and a push that brings main others than it has, want a result of a run on exactly these.
// Results and green records carry a seal (server/devrecord.ts): one written or changed by hand counts for nothing.
// `--refused` (run by the commit hooks after the leak guard refused): writes the refusal down, as the gate does with its own.
// `--push [--leaked]` (run by the pre-push hook, git's lines on stdin): refuses a push while a refused commit's changes still
// lie there (heldBy), and one that takes to main a `wip:` commit, or whose newest commit the gate would have refused (mainProblem).
// `<this worktree's git folder>/apad-refused-commit`, `-push` = the last refusal of each and how often it was given in a row;
// the first ends once none of the refused changes lies there uncommitted (heldBy), the second with a push.
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, resolve, join } from "node:path";
import { renameOver, writeAtomic } from "../server/atomic";
import { FIXTURE, type FirstFailure, firstFailure, greenFile, inFixture, seal, unseal } from "../server/devrecord";
import { redact } from "../server/redact";
import { pinHint, pinnedHere } from "../server/runtimes";
import { docProblems, isDoc, PRIVATE_RULES } from "./doc-limits";

/** Which phases of a whole run failed and passed, and its failures that belong to no phase (left files, a crash). */
export interface Phases { failed: string[]; passed: string[]; outside: string[] }
/** `phases`, `system`, `pinned` (it ran on the pinned Bun): of a failed whole run, for its rerun. `rerun`: a pass that a
 *  rerun completed: what failed first, and that run's output. `before`: the phases that failed in the whole run before
 *  this failed one, on the same code. `hosted`: GitHub's run that decided, and not a run here; `at` is then its start. */
export interface Result { hosted?: string; result: "pass" | "fail"; tree: string; at: string; failed: string[]; log: string | null; phases?: Phases; system?: string; pinned?: boolean; before?: string[]; rerun?: FirstFailure & { at: string; phases: string[] } }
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
/** The playbook's pointer and the role files made from it, which the code key leaves out: has tree `b` those of `a`? No, when one cannot be read. */
export const samePlaybook = (dir: string, a: string, b: string) => { const [x, y] = [a, b].map((t) => git(dir, ["ls-tree", "-r", "-z", t, "--", PLAYBOOK, ".claude/agents/"])); return x.ok && y.ok && x.out === y.out; };

export const storeOf = (dir: string) => join(gitPath(dir, "--git-common-dir"), "apad-selftest");
/** The green record (server/devrecord.ts). `.git/apad-green` is written too: an installed APAD up to 1.0.0
 *  reads only that when it takes an update from this folder. `first`: what failed before a rerun completed the run. */
export function recordGreen(dir: string, tree: string, first?: FirstFailure): void {
  const f = greenFile(gitPath(dir, "--git-common-dir"), tree), d = dirname(f); mkdirSync(d, { recursive: true }); writeFileSync(f, seal(tree, first ? { failed: first.failed, log: first.log } : {}) + "\n");
  for (const n of newestFirst(d, /^[0-9a-f]+$/).slice(KEEP_RESULTS)) rmSync(join(d, n), { force: true });
  writeFileSync(join(gitPath(dir, "--absolute-git-dir"), "apad-green"), tree + "\n");
}
const newestFirst = (dir: string, re: RegExp) => { try { return readdirSync(dir).filter((n) => re.test(n)).map((n) => ({ n, t: statSync(join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t || (a.n < b.n ? 1 : -1)).map((x) => x.n); } catch { return []; } };

const RESULT_FILE = /^[0-9a-f]{40}\.json$/;
const parseResult = (key: string, text: string): Result | null => { const j = unseal(key, text); return j?.result === "pass" || j?.result === "fail" ? j : null; };
const readResult = (file: string): Result | null => { try { return parseResult(basename(file, ".json"), readFileSync(file, "utf8")); } catch { return null; } };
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
  writeAtomic(f, seal(key, { result, tree, at: new Date().toISOString(), failed, log, ...(phases ? { phases, system: SYSTEM, pinned: !pinHint(dir) } : {}), ...(before ? { before } : {}) } satisfies Result) + "\n");
  for (const m of begunOn(dir, key)) if (m === mark || !mark || begunAt(m) < begunAt(mark)) rmSync(m, { force: true }); // a run that began later stays in the way of a rerun
  if (result === "pass") rmSync(claimOf(dir, tree), { force: true }); // a whole run that failed again leaves it: the code had its rerun
  for (const n of newestFirst(join(d, "rerun"), /^[0-9a-f]{40}$/).slice(KEEP_RESULTS)) if (!existsSync(join(d, `${n}.json`))) rmSync(join(d, "rerun", n), { force: true });
  for (const n of newestFirst(d, RESULT_FILE).slice(KEEP_RESULTS)) rmSync(join(d, n), { force: true });
}
/** GitHub's checks (`run`) passed or failed on exactly these files: that is the result of their code, and no green record: a
 *  release asks for a whole run here too. A result that came after that run began stays; given back when it is a failure,
 *  since it then decides; a pass of a run on another playbook makes room for this one. Marks of runs here (`begun/`, `rerun/`) are left alone: they say nothing of GitHub's. */
export function recordHosted(dir: string, tree: string, result: Result["result"], run: { url: string; started: number }, failed: string[] = []): Result | null {
  const d = storeOf(dir), key = codeKey(dir, tree), f = join(d, `${key}.json`), was = readResult(f);
  if (was && !(Date.parse(was.at) <= run.started) && (was.result === "fail" || result === "fail" || samePlaybook(dir, was.tree, tree))) return was.result === "fail" ? was : null;
  mkdirSync(d, { recursive: true });
  writeAtomic(f, seal(key, { hosted: run.url, result, tree, at: new Date(run.started).toISOString(), failed, log: null } satisfies Result) + "\n");
  for (const n of newestFirst(d, RESULT_FILE).slice(KEEP_RESULTS)) rmSync(join(d, n), { force: true });
  return null;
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
  const first = parseResult(codeKey(dir, tree), raw), p = first?.phases;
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
    done = put(seal(key, { result: "pass", tree, at: new Date().toISOString(), failed: [], log: null, rerun: { at, phases: phases!.failed, failed, log } } satisfies Result) + "\n");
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

/** `git apad <command>` and `git selftest`: one spelling that runs in every shell of both systems, for the playbook's
 *  bin/land and agent/land.json. `git selftest` is what a landing asks for: GitHub's checks of HEAD (tools/hosted-first.ts).
 *  These settings are shared by worktrees on different versions of APAD and stay as an older one set them, so their text
 *  never changes: each checkout's own tools/githooks/find-bun.sh tells its server/cli.ts that `git selftest` started it. Bun is found as the hooks find it; git's own variables, which would point the tests'
 *  repositories at this one, are taken out. */
const alias = (args: string) => `!f() { here="$PWD/tools/githooks"; . "$here/find-bun.sh" && env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_PREFIX "$BUN" server/cli.ts ${args}"$@"; }; f`;
const SET = { "core.hooksPath": "tools/githooks", "alias.apad": alias(""), "alias.selftest": alias("selftest ") };
/** Does the text of a git config name each of them? */
export const hooksSet = (config: string) => Object.keys(SET).every((k) => new RegExp(`^\\s*${k.split(".")[1]}\\s*=`, "mi").test(config));

/** The commits and pushes of the checkout `dir` is in (its top or any folder below it) pass APAD's hooks: set where no
 *  hooks folder is configured (a fresh clone); and `git apad` and `git selftest` run there. */
export function ensureHooks(dir: string): void {
  const r = git(dir, ["rev-parse", "--show-toplevel"]), top = r.ok ? r.out.trim() : "";
  if (!top || !gated(top) || !existsSync(join(top, "tools", "githooks"))) return;
  for (const [key, value] of Object.entries(SET)) if (!git(top, ["config", "--get", key]).ok) git(top, ["config", key, value]);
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

/** Why something is refused, and the one command to run next. */
interface No { why: string; next: string }
const isWip = (subject: string) => /^wip:/i.test(subject);
const toTopic = () => `\`git switch -c unfinished-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}\`, then commit again`;

/** Why the commit under way is refused, or null. */
export function refusal(dir: string, message: string): No | null {
  const main = isMain(branchOf(dir));
  if (isWip(message.split(/\r?\n/).find((l) => l.trim() && !l.startsWith("#")) ?? "")) return main ? { why: `Refused (D126): on main unfinished work is never committed. Run \`git switch -c <topic branch>\` and commit there: the change, staged or not, comes along, and the \`wip:\` subject passes.`, next: toTopic() } : null;
  const tree = treeOf(dir, false), r = resultFor(dir, tree), head = git(dir, ["log", "-1", "--format=%s", "HEAD"]), onWip = head.ok && isWip(head.out);
  const fixture = fixtureProblem(dir, tree); if (fixture) return { why: `Refused: ${fixture}. Run \`${BUMP}\`: it copies the files and stages both`, next: `\`${BUMP}\`, then commit again` };
  // no code differs from HEAD, nor the playbook: HEAD's code was judged when it was committed. Not so
  // when HEAD is a `wip:` commit: a commit on it, or an amend of it, under a normal subject would pass its code as tested
  const headsPlaybook = head.ok && samePlaybook(dir, "HEAD^{tree}", tree), headsCode = head.ok && codeKey(dir, tree) === codeKey(dir, "HEAD^{tree}");
  const ran = r?.result === "pass" && samePlaybook(dir, r.tree, tree), sameAsHead = r?.result !== "pass" && headsCode && headsPlaybook;
  if (ran || (headsPlaybook && !onWip && (r?.result === "pass" || headsCode))) { // the documents were not part of a run: what the selftest asks of them is asked here
    const docs = docProblems(inTree(dir, tree));
    return docs.length ? { why: `Refused (D126): ${said(docs)}. Solve that, then commit again.`, next: "solve that in the file named, then `git add` that file and commit again" } : null;
  }
  const failed = r ? failedIn(r) : "", next = main ? toTopic() : "commit again with a subject that starts with `wip:`: GitHub's checks judge its code when it lands";
  if (r?.result === "pass" || (headsCode && !headsPlaybook && !r)) return { next, why: `Refused (CO13): ${UNTRIED} with this code${main ? ". On a topic branch (`git switch -c <topic branch>`) it may be committed with a subject that starts with `wip:`" : `. Commit it with a subject that starts with \`wip:\`, or run \`${RUN}\` in a checkout holding exactly this change`}.` };
  const hint = pinHint(dir), bun = hint && !pinnedHere(dir) ? `${hint[0].toUpperCase()}${hint.slice(1)}. ` : ""; // the run takes a pinned Bun that is there, or fetches it, unless it cannot
  if (sameAsHead && !main) { // the cause is the commit below, not this change: say so, and both ways on
    const h = need(dir, ["log", "-1", "--format=%h", "HEAD"]);
    return { next, why: `Refused (CO13): this change adds no code, but the code it stands on, the \`wip:\` commit ${h}, ${r ? `failed its newest selftest (${failed})` : "never passed a whole selftest"}. ${bun}Either start this subject with \`wip:\` too, or ${r ? "fix that code, " : ""}run \`${RUN}\` once and commit again.` };
  }
  const why = r ? `the newest selftest of this code failed (${failed})` : "no whole selftest has passed on the code of this commit";
  const todo = r ? `Fix it, run \`${RUN}\` and commit again${"first" in rerunOf(dir, tree) ? `; if the code is right and only the test slipped, \`${RUN} --failed\` runs just the failed phases again, once` : ""}` : `Run \`${RUN}\` in a checkout holding exactly this change, then commit again`;
  return { next, why: `Refused (CO13): ${why}. ${bun}${todo}${main ? "; unfinished work goes on a topic branch (`git switch -c <topic branch>`), with a subject that starts with `wip:`" : "; unfinished work on this branch may be committed with a subject that starts with `wip:`"}.` };
}
const UNTRIED = "no whole selftest and no run of GitHub's checks has passed on this playbook version (or the role files in .claude/agents/)";
const BUMP = RUN.replace("selftest", "playbook bump"), said = (docs: string[]) => docs.slice(0, 3).join("; ").slice(0, 600);
const failedIn = (r: Result) => `${r.failed.slice(0, 3).join("; ").slice(0, 300) || "see its output"}${r.failed.length > 3 ? `; ${r.failed.length} in all` : ""}${r.hosted ? `; GitHub's run: ${r.hosted}` : !r.log ? "" : existsSync(r.log) ? `; output: ${r.log}` : "; its output is no longer kept"}`;

// ---- what was refused, and the push after it ----
/** `changes`: what the refused commit held (path -> mode and content); `files`: it was not (all) in the index itself, as
 *  with `commit -a` or named files, which git puts back when a hook refuses. */
interface Held extends No { branch: string; changes: Record<string, string>; files: boolean }
type Kind = "commit" | "push";
const refusedFile = (dir: string, kind: Kind) => join(gitPath(dir, "--absolute-git-dir"), `apad-refused-${kind}`); // of this worktree alone
const lastRefusal = (dir: string, kind: Kind): { why?: string; n?: number; held?: Held } => { try { return JSON.parse(readFileSync(refusedFile(dir, kind), "utf8")) ?? {}; } catch { return {}; } };
const changes = (dir: string, from: string, to: string) => {
  const f = need(dir, ["diff-tree", "-r", "-z", "--no-renames", "--ignore-submodules=none", from, to]).split("\0"), out: Record<string, string> = {};
  for (let i = 0; i + 1 < f.length; i += 2) { const [, mode, , blob] = f[i].split(" "); out[f[i + 1]] = `${mode} ${blob}`; }
  return out;
};
/** Says a refusal and writes it down. The same one for the third time in a row: trying again is no way on. */
function refuse(dir: string, kind: Kind, no: No): never {
  let n = 1;
  try {
    const was = lastRefusal(dir, kind); n = was.why === no.why ? (was.n ?? 0) + 1 : 1; let held: Held | undefined;
    if (kind === "commit" && git(dir, ["rev-parse", "-q", "--verify", "HEAD"]).ok) {
      const tree = treeOf(dir, false), { GIT_INDEX_FILE: own } = process.env; delete process.env.GIT_INDEX_FILE; // the index that stays, not the one git made for this commit
      try { held = { ...no, branch: branchOf(dir), changes: changes(dir, "HEAD", tree), files: treeOf(dir, false) !== tree }; } finally { if (own !== undefined) process.env.GIT_INDEX_FILE = own; }
    }
    writeAtomic(refusedFile(dir, kind), JSON.stringify({ why: no.why, n, held }) + "\n");
  } catch (e) { console.error(`apad commit gate: this refusal could not be written down (${(e as Error).message})`); }
  console.error(`apad commit gate: ${no.why}\n${n < 3 ? `Next: ${no.next}.` : `Stop: this is the same refusal ${n} times in a row. Do not try it again: report it, with the text above, to whoever gave you this task.`}`);
  process.exit(1);
}
interface Line { lref: string; lsha: string; rref: string; rsha: string }
/** The refused commit of this worktree whose changes still lie there uncommitted, when this push sends the branch it was
 *  meant for: it would send an older state in its place. Ended when they are committed, changed or gone: a commit of
 *  something else leaves them lying, and would go out alone. */
function heldBy(dir: string, lines: Line[]): No | null {
  const h = lastRefusal(dir, "commit").held; if (!h) return null;
  const head = need(dir, ["rev-parse", "HEAD"]), here = branchOf(dir) === h.branch;
  const sends = ({ lref, lsha }: Line) => lref.startsWith("refs/heads/") ? lref === `refs/heads/${h.branch}` : lref.startsWith("refs/") ? git(dir, ["rev-parse", `${lsha}^{commit}`]).out.trim() === head : here; // a branch, a tag on this very commit, HEAD or a bare commit
  if (!lines.some(sends)) return null;
  const now = changes(dir, "HEAD", treeOf(dir, h.files));
  if (Object.entries(h.changes).some(([path, x]) => now[path] === x)) return { why: `Refused: the last commit on ${h.branch || "this checkout"} was refused, and its changes still lie here uncommitted, so this push would send an older state without them. To send only that, first ${git(dir, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).ok ? "end the merge (`git merge --abort`)" : h.files ? "put them aside (stash)" : "take them out of the index"}. The refusal was: ${h.why}`, next: h.next };
  rmSync(refusedFile(dir, "commit"), { force: true }); return null;
}
/** The way back from commits not sent yet, `first` the oldest of them: to its parent, or, where that would also take off what
 *  a remote's main holds (a topic merged into a newer main), to where this branch left main; null = no such place. */
const undo = (dir: string, first: string) => {
  const mains = mainsOf(dir), count = (at: string, ...not: string[]) => git(dir, ["rev-list", "--count", `${at}..HEAD`, ...(not.length ? ["--not", ...not] : [])]).out.trim();
  const places = [git(dir, ["rev-parse", "-q", "--verify", "--short", `${first}~1`]), ...mains.map((m) => git(dir, ["merge-base", "HEAD", m]))].filter((x) => x.ok).map((x) => x.out.trim());
  const at = places.find((x) => { const all = count(x); return all && all !== "0" && all === count(x, ...mains); });
  return at ? `\`git reset --soft ${at.slice(0, 12)}\` on that branch, which undoes these commits and keeps their changes; solve what is named above and commit them as one` : null;
};
const mainsOf = (dir: string) => need(dir, ["for-each-ref", "--format=%(objectname)", "refs/remotes/*/main", "refs/remotes/*/master"]).split("\n").filter(Boolean);
/** Why this push would take commits off a remote's main, or null: it deletes it, or puts something in its place that does not
 *  stand on what the remote says it holds (git tells the hook, so also when that was never fetched here). */
function replaces(dir: string, { lref, lsha, rref, rsha }: Line): No | null {
  if (/^0*$/.test(rsha)) return null; // the remote has none yet
  const main = rref.replace("refs/heads/", ""), at = rsha.slice(0, 12);
  if (/^0*$/.test(lsha)) return { why: `Refused (CO6): this push would delete ${main} on the remote. Leave it there.`, next: "`git status`, and go on without that push" };
  if (!git(dir, ["cat-file", "-e", `${rsha}^{commit}`]).ok) return { why: `Refused (CO6): the remote's ${main} holds ${at}, which is not here, so this push would take it off.`, next: "`git fetch --all`, then push again without force" };
  if (git(dir, ["merge-base", "--is-ancestor", rsha, lsha]).ok) return null;
  const branch = lref.startsWith("refs/heads/") ? lref.slice(11) : "", here = git(dir, ["rev-parse", "HEAD"]).out.trim() === lsha;
  return { why: `Refused (CO6): this push would take commits off the remote's ${main}, which holds ${at}. To undo one of them, commit its reversal (\`git revert\`).`,
    next: branch || here ? `\`git rebase ${at}${branch ? ` ${branch}` : ""}\`, which puts your commits on top of it, then push again without force` : `\`git log --oneline ${lsha.slice(0, 12)}..${at}\` to see what it would take off, and go on without that push` };
}
/** Why these commits may not reach main: what the gate asks at a commit, asked again, as `--no-verify` passes it there.
 *  Commits that this main, or a main of any remote, holds already are not asked. */
function mainProblem(dir: string, { lsha, rsha }: Line): No | null {
  const known = !/^0*$/.test(rsha); // else a new main: the whole history
  const again = (first: string) => undo(dir, first) ?? "`git log --oneline origin/main..HEAD` to see these commits, then join them into one tested commit";
  const wip = need(dir, ["log", "--format=%h %s", known ? `${rsha}..${lsha}` : lsha]).split("\n").filter((l) => /^\S+ wip:/i.test(l));
  if (wip.length) return { why: `Refused: main takes no unfinished commit (${wip.slice(0, 3).join("; ").slice(0, 300)}). Reword or squash it into a tested one, then push again.`, next: again(wip.at(-1)!.split(" ")[0]) };
  const mains = mainsOf(dir);
  const fresh = need(dir, ["rev-list", "--reverse", "--topo-order", lsha, "--not", ...(known ? [rsha] : []), ...mains]).split("\n").filter(Boolean);
  const documents = (tree: string) => need(dir, ["ls-tree", "-r", tree]).split("\n").filter((l) => isDoc(l.slice(l.indexOf("\t") + 1))).join("\n");
  // the newest commit's code stands for the rest: a tested series that was rebased has no result for each step (`wip:` is asked of every one, above)
  for (const c of fresh.slice(-1)) {
    const tree = need(dir, ["rev-parse", `${c}^{tree}`]), up = git(dir, ["rev-parse", "-q", "--verify", `${known ? rsha : mains[0] ?? "none"}^{tree}`]), key = codeKey(dir, tree), r = resultFor(dir, tree), passed = r?.result === "pass", name = need(dir, ["log", "-1", "--format=%h %s", c]).slice(0, 100);
    const there = [...(known ? [rsha] : []), ...mains].some((m) => samePlaybook(dir, `${m}^{tree}`, tree) && codeKey(dir, `${m}^{tree}`) === key); // the same code and playbook as a main has: that was asked
    if (!there && !(passed && samePlaybook(dir, r.tree, tree))) {
      const why = `Refused (CO13): ${passed ? `in ${name}: ${UNTRIED}` : r ? `the newest selftest of the code of ${name} failed (${failedIn(r)})` : `no whole selftest has passed on the code of ${name}`}, and main takes tested code only.`;
      return { why, next: `${r && !passed ? "solve what failed, then " : ""}\`git selftest\`, which asks GitHub's checks of the commit checked out, and push again when it passed` };
    }
    const fixture = fixtureProblem(dir, tree); if (fixture) return { why: `Refused: in ${name} ${fixture}.`, next: `\`${BUMP}\`, then commit and push again` };
    const docs = up.ok && documents(up.out.trim()) === documents(tree) ? [] : docProblems(inTree(dir, tree));
    if (docs.length) return { why: `Refused (D126): in ${name}: ${said(docs)}.`, next: again(c) };
  }
  return null;
}

if (import.meta.main) {
  const a = process.argv.slice(2), opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const dir = resolve(opt("-C") ?? process.cwd()), msg = opt("--message"), push = a.includes("--push"), refused = a.includes("--refused");
  if (Number(!!msg) + Number(push) + Number(refused) !== 1) { console.error("usage: bun tools/commit-gate.ts [-C DIR] --message FILE | --refused | --push [--leaked]"); process.exit(2); }
  if (!gated(dir)) process.exit(0);
  let no: No | null = null;
  try {
    if (push) {
      const all = (await Bun.stdin.text()).split("\n").map((l) => l.trim().split(" ")).filter((l) => l.length === 4).map(([lref, lsha, rref, rsha]) => ({ lref, lsha, rref, rsha })), lines = all.filter((l) => !/^0*$/.test(l.lsha)); // a deleted branch carries nothing
      const toMain = (l: Line) => /^refs\/heads\/(main|master)$/.test(l.rref);
      no = heldBy(dir, lines);
      for (const l of all) if (!no && toMain(l)) no = replaces(dir, l);
      for (const l of lines) if (!no && toMain(l)) no = mainProblem(dir, l);
      if (!no && a.includes("--leaked")) { const own = need(dir, ["rev-list", "--reverse", "--topo-order", ...lines.map((l) => l.lsha), "--not", "--remotes"]).split("\n")[0]; no = { why: "Refused: the leak check above found what may not leave this computer.", next: (own && undo(dir, own)) || "take what it names out, then `git commit --amend` and push again" }; }
      if (!no) rmSync(refusedFile(dir, "push"), { force: true });
    } else no = refused ? { why: "Refused: the leak check above found what may not be committed.", next: "take what it names out of the file or the message, then `git add` that file and commit again" } : refusal(dir, readFileSync(resolve(dir, msg!), "utf8"));
  } catch (e) { no = { why: `Refused: the ${push ? "push" : "commit"} could not be checked (${(e as Error).message}).`, next: "solve that (`git status` shows this checkout), then try again" }; }
  if (no) refuse(dir, push ? "push" : "commit", no);
  if (msg) { const { held } = lastRefusal(dir, "commit"); if (held) writeAtomic(refusedFile(dir, "commit"), JSON.stringify({ held }) + "\n"); } // one that passes ends the row of refusals, not what still lies there
}
