// bun tools/hosted-first.ts — GitHub's green comes before main (developer tool, `git apad hosted-first`, D126): the hosted
// checks (pr.yml) of the files of HEAD, asked for before they reach main. A check of agent/land.json, so due at every landing.
// A green run of the same files counts at once: one of a push by the tree of its commit, one of a pull request by the tree of
// the merge it checked out. Of several the newest decides (by the start of its last attempt, so a rerun counts); a cancelled
// run decides nothing, a run from a fork never counts. Else HEAD is pushed to `land/<short id>`, on which pr.yml starts; the
// tool waits for that run, ends at the first red job with that job's failed checks (the other jobs go on), and deletes the
// branch. An interrupted landing leaves it: bin/run-checks ends its checks hard, so nothing here can run then. The next
// landing, on any computer, deletes such a branch once the run of its last push has ended, or when it never got a run and
// GitHub's record of pushes says it is a day old. One that stands at this very commit is another landing's: its run is
// waited for, and only when none starts is the branch made anew.
// The repository is the one `origin` names, for git and the GitHub CLI alike.
// Takes no arguments; needs a sign-in of the GitHub CLI. Refused in a test run (APAD_NO_FETCH). Last line, exit code:
//   hosted-first: OK — <the green run>      0
//   hosted-first: FAIL — <the red run>      1
//   hosted-first: ERROR — <why>             2: nothing was seen green: no connection, no sign-in, no run, a run cut off,
//                                           a commit message that tells GitHub to start none
import "./help";
import { resolve } from "node:path";
import { failedJobs, failedLog, ghCli, hostedRuns, jobsOf, parseFailedLog, logLine, type Gh, type HostedRun, type Job } from "./ci-ledger";

const WORKFLOW = "pr.yml", REMOTE = "origin", OWN = /^land\/[0-9a-f]{12}$/;
const START_LOOKS = 12, START_S = 5, LOOK_S = 15, LOST = 20, OLD_MS = 24 * 3600_000; // looks for a new run, the seconds between two, the failed ones in a row that end the wait; the age of a branch that gets no run any more
export type Deps = { gh: Gh; git: (...a: string[]) => { code: number; out: string; err: string }; sleep: (s: number) => Promise<unknown>; say: (line: string) => void; stop?: AbortSignal };
const line1 = (e: unknown) => String((e as Error)?.message ?? e).trim().split("\n")[0];
const RED = /fail|timed_out/;
/** what in a commit message makes GitHub start no run for it (docs.github.com, "Skip workflow runs"), "" without one */
const skipMark = (msg: string) => (msg.match(/\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]/i) ?? msg.trimEnd().split(/\n[ \t]*\n/).pop()!.match(/^skip-checks: *true$/im))?.[0] ?? "";
/** owner/repo from an address of GitHub, "" from any other. An address can hold a token: it is never shown */
export const githubRepo = (url: string) => url.match(/^(?:https?:\/\/(?:[^@/]*@)?(?:www\.)?github\.com\/|(?:ssh:\/\/)?(?:[^@/]+@)?(?:ssh\.)?github\.com(?::\d+\/|[:/]))([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i)?.[1] ?? "";

/** the tree a pull request's run tested: that of the merge commit its checkout fetched, which the run's record does not
 *  name. "" when that cannot be read: such a run counts for nothing */
async function mergedTree(gh: Gh, run: number): Promise<string> {
  try {
    const jobs = jobsOf(await gh("run", "view", String(run), "--json", "jobs")), job = jobs.find((j) => j.conclusion === "success") ?? failedJobs(jobs)[0]; if (!job) return "";
    const merge = (await failedLog(gh, [job])).match(/\+([0-9a-f]{40}):refs\/remotes\/pull\/\d+\/merge\b/)?.[1];
    return merge ? JSON.parse(await gh("api", `repos/{owner}/{repo}/git/commits/${merge}`)).tree.sha : "";
  } catch { return ""; }
}
/** the newest run that decided about these files, if it was green. A red one whose files cannot be told may be theirs:
 *  no older green one counts then */
async function greenRun(gh: Gh, tree: string, topic: string): Promise<HostedRun | undefined> {
  let asked = 0;
  for (const r of (await hostedRuns(gh, WORKFLOW, "status=completed&per_page=100")).sort((a, b) => b.started - a.started)) {
    const green = r.conclusion === "success"; if (!r.own || r.status !== "completed" || !(green || RED.test(r.conclusion))) continue;
    const pull = r.event === "pull_request" && (r.tree === tree || r.branch === topic); if (!pull && r.event !== "push") continue;
    const its = !pull ? r.tree : asked++ < 3 ? await mergedTree(gh, r.id) : "";
    if (its === tree) return green ? r : undefined;
    if (!its && !green) return;
  }
}
/** when GitHub got the last push of this commit to that branch; 0 when its record does not say (it can lag behind) */
async function pushedAt(gh: Gh, on: string, commit: string): Promise<number> {
  try { const a = JSON.parse(await gh("api", `repos/{owner}/{repo}/activity?ref=refs/heads/${on}&per_page=1`))[0]; return a.activity_type !== "branch_deletion" && a.after === commit && Date.parse(a.timestamp) || 0; } catch { return 0; }
}
/** one line per failed check of a red job; without a FAIL line its failed steps and the end of its output */
async function whatFailed(gh: Gh, job: Job, sleep: Deps["sleep"]): Promise<string[]> {
  const steps = job.steps.filter((s) => s.conclusion === "failure").map((s) => s.name).join(", ") || job.conclusion;
  for (let i = 0; ; i++) {
    try {
      const log = await failedLog(gh, [job]), names = parseFailedLog(log).get(job.name) ?? [];
      if (names.length) return names.map((n) => `FAIL ${job.name}: ${n}`);
      const end = log.split("\n").map((l) => logLine(l)?.text.trimEnd() ?? "").filter(Boolean).slice(-15);
      if (end.length) return [`FAIL ${job.name}: ${steps}; the end of its output:`, ...end.map((l) => `  ${l.slice(0, 300)}`)];
      throw new Error("it is empty");
    } catch (e) { if (i === 2) return [`FAIL ${job.name}: ${steps}; its output could not be read: ${line1(e)}`]; await sleep(START_S); } // an output can come a moment after its job's end
  }
}

/** the verdict and the exit code; `onBranch` is told the branch as soon as it may be on the remote */
async function judge({ gh: cli, git, sleep, say, stop }: Deps, onBranch: (b: string) => void): Promise<[number, string]> {
  const must = (...a: string[]) => { const r = git(...a); if (r.code) throw new Error(`git ${a[0]}: ${line1(r.err) || `exit ${r.code}`}`); return r.out; };
  const wait = async (s: number) => { await sleep(s); if (stop?.aborted) throw new Error("stopped from outside"); };
  let lost = 0, why = "";
  const patient = async <T>(f: () => Promise<T>): Promise<T | null> => { // one bad answer is no result
    try { const r = await f(); lost = 0; return r; } catch (e) { why = line1(e); if (++lost >= LOST) throw new Error(`the connection to GitHub was lost: ${why}`); return null; }
  };
  const dirty = must("status", "--porcelain"); if (dirty) throw new Error(`uncommitted: ${dirty.split("\n")[0].trim()}; only a commit can be checked`);
  const repo = githubRepo(must("remote", "get-url", REMOTE)); if (!repo || githubRepo(must("remote", "get-url", "--push", REMOTE)) !== repo) throw new Error(`${REMOTE} is not one repository on GitHub: its checks cannot be asked for`);
  const gh: Gh = (...a) => cli(...(a[0] === "api" ? [...a.map((x) => x.replace("{owner}/{repo}", repo)), "--hostname", "github.com"] : [...a, "-R", `github.com/${repo}`]));
  const sha = must("rev-parse", "HEAD"), tree = must("rev-parse", "HEAD^{tree}"), branch = `land/${sha.slice(0, 12)}`;
  const green = await greenRun(gh, tree, git("symbolic-ref", "-q", "--short", "HEAD").out);
  if (green) return [0, `OK — already green on these files (${green.event}, ${green.branch}): ${green.url}`];
  const skip = skipMark(must("log", "-1", "--format=%B")); if (skip) throw new Error(`the commit's message holds "${skip}", so GitHub starts no checks for it: take it out`);

  const runsOn = async (commit: string, on: string) => (await hostedRuns(gh, WORKFLOW, `head_sha=${commit}&per_page=100`)).filter((r) => r.own && r.event === "push" && r.branch === on);
  const before = new Set((await runsOn(sha, branch)).map((r) => r.id)); // asked before the branches: a run another landing starts from here on is not an old one
  let run: HostedRun | undefined, stands = false;
  for (const l of must("ls-remote", "--heads", REMOTE, "refs/heads/land/*").split("\n").filter(Boolean)) {
    const [commit, ref] = l.split("\t"), on = ref.slice("refs/heads/".length); if (!OWN.test(on)) continue;
    const runs = await runsOn(commit, on), live = runs.find((r) => r.status !== "completed");
    if (on === branch && commit === sha) { stands = true; run = live; continue; }
    if (live) continue;
    const at = await pushedAt(gh, on, commit); // a finished run can be that of an earlier push: the branch may have just been made anew
    if (at && (runs.some((r) => r.created >= at) || Date.now() - at > OLD_MS)) git("push", "-q", REMOTE, "--delete", on);
  }
  const started = async () => {
    for (let i = 0; i < START_LOOKS; i++) { await wait(START_S); const r = (await patient(() => runsOn(sha, branch)))?.find((r) => !before.has(r.id)); if (r) return r; }
    if (lost) throw new Error(`it could not be seen whether ${WORKFLOW} started: ${why}`);
  };
  if (stands) run ??= await started();
  if (!run) {
    if (stands) git("push", "-q", REMOTE, "--delete", branch);
    onBranch(branch);
    const p = git("push", "-q", REMOTE, `${sha}:refs/heads/${branch}`);
    if (p.code) { for (const l of `${p.out}\n${p.err}`.trim().split("\n").slice(-10)) say(`  ${l}`); throw new Error(`${branch} could not be pushed`); }
    run = await started();
    if (!run) throw new Error(`${WORKFLOW} did not start on ${branch} within a minute`);
  }
  onBranch(branch);
  say(`hosted-first: waiting for ${run.url}`);
  for (;;) {
    const now = await patient(async () => { const t = await gh("run", "view", String(run!.id), "--json", "jobs,status,conclusion"), v = JSON.parse(t); return { ended: v.status === "completed", conclusion: String(v.conclusion || ""), jobs: jobsOf(t) }; });
    if (now?.ended && now.conclusion === "success") return [0, `OK — ${WORKFLOW} is green on ${sha.slice(0, 7)}: ${run.url}`];
    const red = failedJobs(now?.jobs ?? []);
    for (const j of red) for (const l of await whatFailed(gh, j, sleep)) say(l);
    if (red.length || (now?.ended && RED.test(now.conclusion))) return [1, `FAIL — ${red.map((j) => j.name).join(", ") || now!.conclusion}: ${run.url}`];
    if (now?.ended) { const cut = now.jobs.filter((j) => j.conclusion === "cancelled").map((j) => j.name).join(", "); throw new Error(`the run was cut off (${now.conclusion || "no conclusion"}${cut && `: ${cut}`}): ${run.url}`); }
    await wait(LOOK_S);
  }
}
export async function hostedFirst(d: Deps): Promise<number> {
  let branch = "", code = 2, verdict = "";
  try { [code, verdict] = await judge(d, (b) => { branch = b; }); } catch (e) { verdict = `ERROR — ${line1(e)}`; }
  if (branch && d.git("push", "-q", REMOTE, "--delete", branch).code) { // it may never have got there, or another run of these files deleted it
    const left = d.git("ls-remote", "--heads", REMOTE, `refs/heads/${branch}`);
    if (left.code || left.out) d.say(`hosted-first: ${branch} could not be deleted; the next landing does it`);
  }
  d.say(`hosted-first: ${verdict}`);
  return code;
}

if (import.meta.main) {
  const no = (why: string) => { console.log(`hosted-first: ERROR — ${why}`); process.exit(2); };
  if (process.argv.length > 2) no(`unknown argument ${JSON.stringify(process.argv[2])} (it takes none)`);
  if (process.env.APAD_NO_FETCH) no("refused in a test run (APAD_NO_FETCH): it asks GitHub");
  const cwd = resolve(import.meta.dir, ".."), stop = new AbortController();
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => stop.abort());
  process.exit(await hostedFirst({
    gh: ghCli(cwd), say: (l) => console.log(l), stop: stop.signal,
    git: (...a) => { const r = Bun.spawnSync(["git", ...a], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true } as any); return { code: r.exitCode ?? -1, out: r.stdout!.toString().trim(), err: r.stderr!.toString().trim() }; },
    sleep: (s) => new Promise<void>((done) => { const t = setTimeout(done, s * 1000), now = () => { clearTimeout(t); done(); }; if (stop.signal.aborted) now(); else stop.signal.addEventListener("abort", now, { once: true }); }),
  }));
}
