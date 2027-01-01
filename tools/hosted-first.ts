// bun tools/hosted-first.ts — GitHub's green comes before main (developer tool, `git apad hosted-first`, D126): the hosted
// checks (pr.yml) of the files of HEAD, asked for before they reach main. A check of agent/land.json, so due at every landing.
// A green run of the same files counts at once: one of a push by the tree of its commit, one of a pull request by the tree of
// the merge it checked out. Else HEAD is pushed to `land/<short id>`, on which pr.yml starts; the tool waits for that run,
// ends at the first red job with that job's failed checks (the other jobs go on), and deletes the branch in every case. A
// run that was killed hard cannot: the next one deletes its branch once the checks on it have ended.
// Takes no arguments; needs a sign-in of the GitHub CLI. Refused in a test run (APAD_NO_FETCH). Last line, exit code:
//   hosted-first: OK — <the green run>      0
//   hosted-first: FAIL — <the red run>      1
//   hosted-first: ERROR — <why>             2: nothing was seen green: no connection, no sign-in, no run, a run cut off
import "./help";
import { resolve } from "node:path";
import { failedJobs, failedLog, ghCli, hostedRuns, jobsOf, parseFailedLog, logLine, type Gh, type HostedRun, type Job } from "./ci-ledger";

const WORKFLOW = "pr.yml", REMOTE = "origin", OWN = /^land\/[0-9a-f]{12}$/;
const START_LOOKS = 12, START_S = 5, LOOK_S = 15, LOST = 20; // looks for a new run, the seconds between two, the failed ones in a row that end the wait
export type Deps = { gh: Gh; git: (...a: string[]) => { code: number; out: string; err: string }; sleep: (s: number) => Promise<unknown>; say: (line: string) => void; stop?: AbortSignal };
const line1 = (e: unknown) => String((e as Error)?.message ?? e).trim().split("\n")[0];

/** the tree a pull request's run tested: that of the merge commit its checkout fetched, which the run's record does not
 *  name. "" when that cannot be read: such a run counts for nothing */
async function mergedTree(gh: Gh, run: number): Promise<string> {
  try {
    const job = jobsOf(await gh("run", "view", String(run), "--json", "jobs")).find((j) => j.conclusion === "success"); if (!job) return "";
    const merge = (await failedLog(gh, [job])).match(/\+([0-9a-f]{40}):refs\/remotes\/pull\/\d+\/merge\b/)?.[1];
    return merge ? JSON.parse(await gh("api", `repos/{owner}/{repo}/git/commits/${merge}`)).tree.sha : "";
  } catch { return ""; }
}
async function greenRun(gh: Gh, tree: string, topic: string): Promise<HostedRun | undefined> {
  let asked = 0;
  for (const r of await hostedRuns(gh, WORKFLOW, "status=success&per_page=100")) {
    if (r.status !== "completed" || r.conclusion !== "success") continue;
    if (r.event === "push" && r.tree === tree) return r;
    if (r.event === "pull_request" && (r.tree === tree || r.branch === topic) && asked++ < 3 && await mergedTree(gh, r.id) === tree) return r;
  }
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
async function judge({ gh, git, sleep, say, stop }: Deps, onBranch: (b: string) => void): Promise<[number, string]> {
  const must = (...a: string[]) => { const r = git(...a); if (r.code) throw new Error(`git ${a[0]}: ${line1(r.err) || `exit ${r.code}`}`); return r.out; };
  const wait = async (s: number) => { await sleep(s); if (stop?.aborted) throw new Error("stopped from outside"); };
  let lost = 0, why = "";
  const patient = async <T>(f: () => Promise<T>): Promise<T | null> => { // one bad answer is no result
    try { const r = await f(); lost = 0; return r; } catch (e) { why = line1(e); if (++lost >= LOST) throw new Error(`the connection to GitHub was lost: ${why}`); return null; }
  };
  const dirty = must("status", "--porcelain"); if (dirty) throw new Error(`uncommitted: ${dirty.split("\n")[0].trim()}; only a commit can be checked`);
  const sha = must("rev-parse", "HEAD"), tree = must("rev-parse", "HEAD^{tree}"), branch = `land/${sha.slice(0, 12)}`;
  const green = await greenRun(gh, tree, git("symbolic-ref", "-q", "--short", "HEAD").out);
  if (green) return [0, `OK — already green on these files (${green.event}, ${green.branch}): ${green.url}`];

  const runsOn = async (commit: string, on: string) => (await hostedRuns(gh, WORKFLOW, `head_sha=${commit}&per_page=100`)).filter((r) => r.event === "push" && r.branch === on);
  let run: HostedRun | undefined;
  for (const l of must("ls-remote", "--heads", REMOTE, "refs/heads/land/*").split("\n").filter(Boolean)) { // what a killed run left
    const [commit, ref] = l.split("\t"), on = ref.slice("refs/heads/".length); if (!OWN.test(on)) continue;
    const runs = await runsOn(commit, on), live = runs.find((r) => r.status !== "completed");
    if (on === branch && live) run = live; // the run of these very files still goes on: wait for it
    else if (!live && (runs.length || on === branch)) git("push", "-q", REMOTE, "--delete", on);
  }
  const before = new Set((await runsOn(sha, branch)).map((r) => r.id));
  onBranch(branch);
  if (!run) {
    const p = git("push", "-q", REMOTE, `${sha}:refs/heads/${branch}`);
    if (p.code) { for (const l of `${p.out}\n${p.err}`.trim().split("\n").slice(-10)) say(`  ${l}`); throw new Error(`${branch} could not be pushed`); }
    for (let i = 0; !run && i < START_LOOKS; i++) { await wait(START_S); run = (await patient(() => runsOn(sha, branch)))?.find((r) => !before.has(r.id)); }
    if (!run) throw new Error(lost ? `it could not be seen whether ${WORKFLOW} started: ${why}` : `${WORKFLOW} did not start on ${branch} within a minute`);
  }
  say(`hosted-first: waiting for ${run.url}`);
  for (;;) {
    const now = await patient(async () => { const t = await gh("run", "view", String(run!.id), "--json", "jobs,status,conclusion"), v = JSON.parse(t); return { ended: v.status === "completed", conclusion: String(v.conclusion || ""), jobs: jobsOf(t) }; });
    if (now?.ended && now.conclusion === "success") return [0, `OK — ${WORKFLOW} is green on ${sha.slice(0, 7)}: ${run.url}`];
    const red = failedJobs(now?.jobs ?? []);
    for (const j of red) for (const l of await whatFailed(gh, j, sleep)) say(l);
    if (red.length || (now?.ended && /fail|timed_out/.test(now.conclusion))) return [1, `FAIL — ${red.map((j) => j.name).join(", ") || now!.conclusion}: ${run.url}`];
    if (now?.ended) throw new Error(`the run was cut off (${now.conclusion || "no conclusion"}): ${run.url}`);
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
