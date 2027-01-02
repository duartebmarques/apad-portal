// bun tools/ci-ledger.ts [-n N] [--workflow FILE] [--branch B] [--json] [--top K] [--clean] — the failure ledger of the
// hosted runs (developer tool, `./apad ci-ledger`): for the last N runs of a workflow (default pr.yml, 100 runs) one table
// per system of every failed check — its name as the selftest's `failed checks:` line (else its verdict) lists it —
// how many runs it failed in, its rate over the runs whose selftest step ran on that system, the first and last run id, the branches — then every failed step other than the selftest, and the failed jobs that printed no FAIL line
// (cancelled, timed out, a crash). A line counts only when it starts with `FAIL `: the leak-check's own sample lines
// ("leak-check: FAIL — …") and `ok   …` lines whose text holds "FAIL" are not failures; where the selftest's verdict
// line names its failed checks, a FAIL line counts only if the verdict names it (a FAIL printed inside another check's
// detail does not).
// Read-only: `gh run list`, `gh run view --json jobs`, the failed jobs' logs (`gh api …/actions/jobs/<id>/logs`), with the
// GitHub CLI's own sign-in.
// Completed runs are cached (their jobs, their failed-step log gzipped) under <cache>/apad/ci-ledger, at most 64 MB,
// the oldest first out, entries older than 30 days removed; --clean empties it. Refused in a test run (APAD_NO_FETCH).
// `--rerun <run id>` (D126): saves the output of the run's failed jobs as <cache>/<run id>-attempt-<n>.log, prints the
// file, and only then reruns those jobs (`gh run rerun <id> --failed`); without that output it reruns nothing.
// --json prints the whole ledger as JSON. Exit 0; 1 when gh fails; 2 on a wrong argument.
import "./help";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { killChild } from "../server/os";

export type Job = { id?: number; name: string; conclusion: string | null; steps: { name: string; conclusion: string | null }[] };
export type Run = { databaseId: number; conclusion: string | null; status: string; headBranch: string; event?: string; createdAt?: string };
export type Row = { os: string; kind: "check" | "step" | "nofail"; name: string; count: number; ran: number; rate: number; first: number; last: number; branches: Record<string, number>; runs: number[] };
export type Ledger = { workflow: string; runs: number; from: string; to: string; conclusions: Record<string, number>;
  systems: Record<string, { jobs: number; ranSelftest: number; failed: number; cancelled: number }>; rows: Row[] };

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
/** the system a job runs on, from its name (pr.yml: `linux`, `windows`; a matrix job: `a (windows-2022)`) */
export const osOf = (job: string) => /windows/i.test(job) ? "windows" : /macos/i.test(job) ? "macos" : /linux|ubuntu/i.test(job) ? "linux" : job;
/** the text of one line of a run's log as this tool keeps it (`job<TAB>step<TAB><timestamp> text`, the form of
 *  `gh run view --log-failed`), its colours removed */
export function logLine(raw: string): { job: string; step: string; text: string } | null {
  const p = raw.split("\t"); if (p.length < 3) return null;
  const text = p.slice(2).join("\t").replace(/^\uFEFF/, "").replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "").replace(ANSI, "").replace(/\r$/, "");
  return { job: p[0], step: p[1], text };
}
/** a FAIL line's name when nothing else tells (a log cut off before its verdict): up to its first " — " — a name that
 *  holds " — " itself is cut short here; the verdict and the names line below do not have that problem */
export const checkName = (text: string) => text.slice(5).split(" — ")[0].trim();
/** the verdict (`failed: <name> (<detail>); <name>; …`) lists the check whose FAIL line reads `FAIL <t>`: of the ways to
 *  split t into `<name> — <detail>` (names may hold " — " too), the longest name the verdict lists as an item — at the
 *  list's start or after "; ", followed by " (<the detail's first line>" or, without a detail, by ";" or the end. A FAIL
 *  line printed inside another check's detail is no item of the list. Null when the verdict does not list it. */
export function verdictName(v: string, t: string): string | null {
  const cands: { n: string; d: string }[] = [{ n: t, d: "" }];
  for (let i = t.indexOf(" — "); i >= 0; i = t.indexOf(" — ", i + 1)) cands.push({ n: t.slice(0, i), d: t.slice(i + 3) });
  cands.sort((a, b) => b.n.length - a.n.length);
  for (const { n, d } of cands) for (let i = v.indexOf(n); i >= 0; i = v.indexOf(n, i + 1)) {
    if (i !== 0 && v.slice(i - 2, i) !== "; ") continue;
    const rest = v.slice(i + n.length);
    if (d ? rest.startsWith(` (${d}`) : rest === "" || rest.startsWith(";") || rest.startsWith("\n")) return n.trim();
  }
  return null;
}
/** per job of one run's failed-step log: the checks that failed. The selftest's names line (`apad selftest: failed
 *  checks: <JSON array>`) decides when there is one; else its verdict (an older log); else the FAIL lines alone. */
export function parseFailedLog(log: string): Map<string, string[]> {
  const lines = new Map<string, string[]>(), verdict = new Map<string, string>(), named = new Map<string, string[]>(), open = new Set<string>();
  for (const raw of log.split("\n")) {
    const l = logLine(raw); if (!l) continue;
    if (/^FAIL \S/.test(l.text)) { const a = lines.get(l.job) ?? []; a.push(l.text.slice(5)); lines.set(l.job, a); }
    else if (/^apad selftest: rerun with /.test(l.text)) { open.delete(l.job); continue; }
    else if (l.text.startsWith("apad selftest: failed checks: ")) { try { const j = JSON.parse(l.text.slice(30)); if (Array.isArray(j)) named.set(l.job, j.map(String)); } catch {} continue; }
    else { const m = l.text.match(/^apad selftest: FAIL — .*?; failed: (.*)$/); if (m) { verdict.set(l.job, m[1]); open.add(l.job); continue; } }
    // a failed check's detail may hold line breaks: the verdict runs on to its `rerun with` line
    if (open.has(l.job)) verdict.set(l.job, verdict.get(l.job) + "\n" + l.text);
  }
  const fails = new Map<string, string[]>();
  for (const job of new Set([...lines.keys(), ...named.keys()])) {
    const v = verdict.get(job), names: string[] = [];
    if (named.has(job)) names.push(...named.get(job)!);
    else for (const t of lines.get(job) ?? []) { const n = v !== undefined ? verdictName(v, t) : checkName("FAIL " + t); if (n) names.push(n); }
    fails.set(job, [...new Set(names)]);
  }
  return fails;
}
const SELFTEST = /^selftest$/i;
const ran = (c: string | null) => c === "success" || c === "failure";
/** the ledger from the runs (newest first, as gh lists them), their jobs and their failed-step logs */
export function buildLedger(workflow: string, runs: Run[], jobs: Record<number, Job[]>, logs: Record<number, string>): Ledger {
  const rows = new Map<string, Row>(), systems: Ledger["systems"] = {}, conclusions: Record<string, number> = {};
  const ranStep = new Map<string, number>(); // os|step → jobs in which that step ran
  const add = (os: string, kind: Row["kind"], name: string, run: Run) => {
    const k = `${os}|${kind}|${name}`, r = rows.get(k) ?? { os, kind, name, count: 0, ran: 0, rate: 0, first: run.databaseId, last: run.databaseId, branches: {}, runs: [] };
    if (r.runs.includes(run.databaseId)) return;
    r.count++; r.runs.push(run.databaseId); r.branches[run.headBranch] = (r.branches[run.headBranch] ?? 0) + 1;
    r.first = Math.min(r.first, run.databaseId); r.last = Math.max(r.last, run.databaseId); rows.set(k, r);
  };
  for (const run of runs) {
    const c = run.conclusion || run.status; conclusions[c] = (conclusions[c] ?? 0) + 1;
    const fl = logs[run.databaseId] !== undefined ? parseFailedLog(logs[run.databaseId]) : new Map<string, string[]>();
    for (const job of jobs[run.databaseId] ?? []) {
      const os = osOf(job.name), s = systems[os] ??= { jobs: 0, ranSelftest: 0, failed: 0, cancelled: 0 };
      s.jobs++;
      for (const st of job.steps) if (ran(st.conclusion)) ranStep.set(`${os}|${st.name}`, (ranStep.get(`${os}|${st.name}`) ?? 0) + 1);
      if (job.steps.some((st) => SELFTEST.test(st.name) && ran(st.conclusion))) s.ranSelftest++;
      if (job.conclusion === "cancelled") { s.cancelled++; add(os, "nofail", "cancelled", run); continue; }
      if (job.conclusion !== "failure" && job.conclusion !== "timed_out") continue;
      s.failed++;
      const names = fl.get(job.name) ?? [], steps = job.steps.filter((st) => st.conclusion === "failure");
      for (const n of names) add(os, "check", n, run);
      for (const st of steps) if (!SELFTEST.test(st.name)) add(os, "step", st.name, run);
      if (!names.length) add(os, "nofail", job.conclusion === "timed_out" ? "timed out" : steps.some((st) => SELFTEST.test(st.name)) ? "selftest failed, no FAIL line (crash, timeout or a lost log)" : steps.length ? "failed in another step only" : "failed outside every step (runner, setup)", run);
    }
  }
  for (const r of rows.values()) {
    r.ran = r.kind === "check" ? systems[r.os]?.ranSelftest ?? 0 : r.kind === "step" ? ranStep.get(`${r.os}|${r.name}`) ?? 0 : systems[r.os]?.jobs ?? 0;
    r.rate = r.ran ? r.count / r.ran : 0;
  }
  const order = { check: 0, step: 1, nofail: 2 };
  const dates = runs.map((r) => r.createdAt ?? "").filter(Boolean).sort();
  return { workflow, runs: runs.length, from: dates[0] ?? "", to: dates[dates.length - 1] ?? "", conclusions, systems,
    rows: [...rows.values()].sort((a, b) => a.os.localeCompare(b.os) || order[a.kind] - order[b.kind] || b.count - a.count || b.last - a.last) };
}
/** the compact table: per system its runs, then its rows (at most `top` checks; every step and no-FAIL row) */
export function formatLedger(L: Ledger, top = 30): string {
  const out = [`ci-ledger: ${L.workflow}, last ${L.runs} completed runs (${L.from.slice(0, 10)} … ${L.to.slice(0, 10)}): ${Object.entries(L.conclusions).map(([k, v]) => `${v} ${k}`).join(", ")}`];
  const br = (b: Record<string, number>) => { const e = Object.entries(b).sort((x, y) => y[1] - x[1]); return e.slice(0, 3).map(([k, v]) => `${k}(${v})`).join(",") + (e.length > 3 ? `,+${e.length - 3}` : ""); };
  for (const [os, s] of Object.entries(L.systems).sort()) {
    out.push("", `${os}: ${s.jobs} jobs, selftest ran in ${s.ranSelftest}, ${s.failed} failed, ${s.cancelled} cancelled`, "  runs  rate   first        last         branches                          name");
    const rows = L.rows.filter((r) => r.os === os), checks = rows.filter((r) => r.kind === "check");
    for (const r of [...checks.slice(0, top), ...rows.filter((r) => r.kind !== "check")]) {
      const label = r.kind === "check" ? r.name : r.kind === "step" ? `[step] ${r.name}` : `[no FAIL line] ${r.name}`;
      out.push(`  ${String(r.count).padStart(4)}  ${(r.rate * 100).toFixed(1).padStart(4)}%  ${String(r.first).padEnd(11)}  ${String(r.last).padEnd(11)}  ${br(r.branches).slice(0, 32).padEnd(32)}  ${label.length > 110 ? label.slice(0, 109) + "…" : label}`);
    }
    if (checks.length > top) out.push(`  … ${checks.length - top} more failed check(s) (--top, --json)`);
  }
  return out.join("\n");
}

// ---- the cache: completed runs only; capped, oldest out ----
export const CACHE_CAP = 64 * 1024 * 1024, CACHE_DAYS = 30;
export function cacheDir(): string {
  if (process.env.APAD_CI_LEDGER_CACHE) return process.env.APAD_CI_LEDGER_CACHE;
  const root = process.platform === "win32" ? process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local") : process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(root, "apad", "ci-ledger");
}
/** remove entries older than CACHE_DAYS, then the oldest until the folder holds at most `cap` bytes */
export function trimCache(dir: string, cap = CACHE_CAP, now = Date.now()) {
  if (!existsSync(dir)) return;
  const files = readdirSync(dir).map((n) => { const p = join(dir, n), s = statSync(p); return { p, size: s.size, t: s.mtimeMs }; }).sort((a, b) => a.t - b.t);
  let total = files.reduce((s, f) => s + f.size, 0);
  for (const f of files) if (now - f.t > CACHE_DAYS * 864e5 || total > cap) { rmSync(f.p, { force: true }); total -= f.size; }
}

export type Gh = (...args: string[]) => Promise<string>;
/** the GitHub CLI, run in `cwd` (it names the repository unless the arguments do); a failure throws with the CLI's own
 *  words, and so does a call without an answer after `ms`, which is ended with what it started */
export const ghCli = (cwd?: string, { cmd = ["gh"], ms = 60_000 } = {}): Gh => async (...args) => {
  const p = Bun.spawn([...cmd, ...args], { cwd, stdout: "pipe", stderr: "pipe" }), what = `gh ${args.slice(0, 3).join(" ")}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), ms); });
  const got = await Promise.race([Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]), late]); clearTimeout(timer);
  if (!got) { killChild(p); throw new Error(`${what}: no answer within ${ms / 1000} s, ended`); }
  if (p.exitCode !== 0) throw new Error(`${what}: ${got[1].trim().slice(0, 300) || `exit ${p.exitCode}`}`);
  return got[0];
};
/** a run as GitHub's own record has it: with the tree of its commit and its attempt, which `gh run list` and an older
 *  `gh run view` lack. `own`: its files come from this repository, not from a fork (unknown = no); `started`: its newest attempt */
export type HostedRun = { id: number; event: string; branch: string; tree: string; status: string; conclusion: string; url: string; own: boolean; attempt: number; created: number; started: number };
const hostedRun = (r: any): HostedRun => ({ id: r.id, event: r.event, branch: r.head_branch ?? "", tree: r.head_commit?.tree_id ?? "", status: r.status, conclusion: r.conclusion ?? "", url: r.html_url,
  own: !!r.head_repository?.full_name && r.head_repository.full_name === r.repository?.full_name, attempt: Number(r.run_attempt) || 1, created: Date.parse(r.created_at) || 0, started: Date.parse(r.run_started_at ?? r.created_at) || 0 });
/** the runs of a workflow, newest first */
export const hostedRuns = async (gh: Gh, workflow: string, query: string): Promise<HostedRun[]> =>
  JSON.parse(await gh("api", `repos/{owner}/{repo}/actions/workflows/${workflow}/runs?${query}`)).workflow_runs.map(hostedRun);
/** what starts a whole run of pr.yml: the night on main, and a developer before a release; and the jobs that run only then */
export const WHOLE_EVENTS = ["schedule", "workflow_dispatch"], WHOLE_ONLY = ["windows real-claude", "linux program-intact"];
/** Why a run that GitHub calls green does not prove its files, "" when it does: a skipped job counts as a success there, and
 *  a run whose jobs were taken out of the workflow is green too. `whole`: as a release asks it, no job left out. */
export function unproved(jobs: { name: string; conclusion: string | null }[], whole = false): string {
  const not = jobs.filter((j) => j.conclusion !== "success" && (whole || !WHOLE_ONLY.includes(j.name))).map((j) => j.name), there = (ok: (n: string) => boolean) => jobs.some((j) => ok(j.name));
  const gone = [...["linux (", "windows ("].filter((p) => !there((n) => n.startsWith(p))).map((p) => `${p.slice(0, -2)} selftest`), ...(whole ? WHOLE_ONLY.filter((w) => !there((n) => n === w)) : [])];
  return [...not, ...gone].join(", ");
}
export const jobsOf = (text: string): Job[] => JSON.parse(text).jobs.map((j: any) => ({ id: j.databaseId, name: j.name, conclusion: j.conclusion || null, steps: (j.steps ?? []).map((s: any) => ({ name: s.name, conclusion: s.conclusion || null })) }));
export const failedJobs = (jobs: Job[]) => jobs.filter((j) => j.conclusion === "failure" || j.conclusion === "timed_out");
/** each failed job's whole log (`gh run view --log-failed` prints nothing for some runs), its lines named by job */
export async function failedLog(gh: Gh, failed: Job[]): Promise<string> {
  // a newer GitHub CLI refuses an answer with colours in it unless told; an older one does not know the option
  const log = async (at: string) => { try { return await gh("api", at); } catch (e) { if (!/--allow-escape-sequences/.test((e as Error).message)) throw e; return await gh("api", "--allow-escape-sequences", at); } };
  let text = "";
  for (const j of failed) text += (await log(`repos/{owner}/{repo}/actions/jobs/${j.id}/logs`)).split("\n").map((l) => `${j.name}\t\t${l}`).join("\n") + "\n";
  return text;
}
/** D126 (RU4): the failed jobs' output into a file of `dir`, then the rerun. Throws, with nothing rerun, when the run is
 *  still going, has no failed job or its output cannot be had. */
export async function rerunSaved(gh: Gh, id: string, dir: string): Promise<{ file: string; jobs: string[] }> {
  const r = hostedRun(JSON.parse(await gh("api", `repos/{owner}/{repo}/actions/runs/${id}`)));
  if (r.status !== "completed") throw new Error(`run ${id} is ${r.status}: nothing to save yet, nothing was rerun`);
  const failed = failedJobs(jobsOf(await gh("run", "view", id, "--json", "jobs"))); if (!failed.length) throw new Error(`run ${id} has no failed job: nothing was rerun`);
  let text = ""; for (const j of failed) { const one = await failedLog(gh, [j]); if (!one.split("\n").some((l) => logLine(l)?.text.trim())) throw new Error(`run ${id}: the output of "${j.name}" is empty, so nothing was rerun`); text += one; }
  const file = join(dir, `${id}-attempt-${r.attempt}.log`); mkdirSync(dir, { recursive: true }); writeFileSync(file, text);
  await gh("run", "rerun", id, "--failed");
  return { file, jobs: failed.map((j) => j.name) };
}

/** the options, every unknown argument and every option without its value refused (CQ13) */
export function parseArgs(a: string[]): { n: number; top: number; workflow: string; branch?: string; json: boolean; clean: boolean; rerun?: string } | string {
  const o = { n: 100, top: 30, workflow: "pr.yml", branch: undefined as string | undefined, json: false, clean: false, rerun: undefined as string | undefined };
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    if (k === "--json") { o.json = true; continue; }
    if (k === "--clean") { o.clean = true; continue; }
    if (!["-n", "--top", "--workflow", "--branch", "--rerun"].includes(k)) return `unknown argument ${JSON.stringify(k)} (use -n N, --workflow FILE, --branch B, --json, --top K, --clean, --rerun ID)`;
    const v = a[++i]; if (v === undefined || v.startsWith("-")) return `${k} needs a value`;
    if (k === "-n" || k === "--top") { const x = Number(v); if (!/^\d+$/.test(v) || x < 1 || (k === "-n" && x > 1000)) return `${k} must be a whole number from 1${k === "-n" ? " to 1000" : ""} (got ${JSON.stringify(v)})`; if (k === "-n") o.n = x; else o.top = x; }
    else if (k === "--rerun") { if (!/^\d{1,20}$/.test(v)) return `--rerun needs a run id, a number (got ${JSON.stringify(v)})`; if (a.length > 2) return "--rerun takes no other option"; o.rerun = v; }
    else if (k === "--workflow") o.workflow = v; else o.branch = v;
  }
  return o;
}

if (import.meta.main) {
  const o = parseArgs(process.argv.slice(2));
  if (typeof o === "string") { console.log(`ci-ledger: ${o}`); process.exit(2); }
  const dir = cacheDir();
  if (o.clean) { rmSync(dir, { recursive: true, force: true }); console.log(`ci-ledger: cache emptied (${dir})`); process.exit(0); }
  if (process.env.APAD_NO_FETCH) { console.log("ci-ledger: refused in a test run (APAD_NO_FETCH): it reads GitHub"); process.exit(1); }
  const gh = ghCli();
  if (o.rerun) {
    try { const r = await rerunSaved(gh, o.rerun, dir); console.log(`ci-ledger: run ${o.rerun}: the output of ${r.jobs.join(", ")} is saved: ${r.file}; its failed jobs run again. Read that file.`); process.exit(0); }
    catch (e) { console.log(`ci-ledger: ${(e as Error).message}`); process.exit(1); }
  }
  try {
    mkdirSync(dir, { recursive: true }); trimCache(dir);
    const runs: Run[] = JSON.parse(await gh("run", "list", "--workflow", o.workflow, "-L", String(o.n), "--json", "databaseId,conclusion,status,headBranch,event,createdAt", ...(o.branch ? ["--branch", o.branch] : [])));
    const done = runs.filter((r) => r.status === "completed");
    const jobs: Record<number, Job[]> = {}, logs: Record<number, string> = {};
    const one = async (r: Run) => {
      const jf = join(dir, `${r.databaseId}.jobs.json`), lf = join(dir, `${r.databaseId}.log.gz`);
      if (existsSync(jf)) jobs[r.databaseId] = JSON.parse(readFileSync(jf, "utf8"));
      else {
        jobs[r.databaseId] = jobsOf(await gh("run", "view", String(r.databaseId), "--json", "jobs"));
        writeFileSync(jf, JSON.stringify(jobs[r.databaseId]));
      }
      const failed = failedJobs(jobs[r.databaseId]);
      if (!failed.length) return;
      if (existsSync(lf)) { logs[r.databaseId] = new TextDecoder().decode(Bun.gunzipSync(readFileSync(lf))); return; }
      try {
        const text = await failedLog(gh, failed);
        logs[r.databaseId] = text; writeFileSync(lf, Bun.gzipSync(Buffer.from(text)));
      } catch (e) { console.error(`ci-ledger: run ${r.databaseId}: its log could not be read (${(e as Error).message}); its failed jobs count as "no FAIL line"`); }
    };
    for (let i = 0; i < done.length; i += 6) await Promise.all(done.slice(i, i + 6).map(one));
    trimCache(dir);
    const L = buildLedger(o.workflow, done, jobs, logs);
    console.log(o.json ? JSON.stringify(L, null, 1) : formatLedger(L, o.top));
  } catch (e) { console.log(`ci-ledger: ${(e as Error).message}`); process.exit(1); }
}
