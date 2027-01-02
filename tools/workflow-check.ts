// bun tools/workflow-check.ts [-C DIR] [--pins FILE] [--online] [--release] [-v] — SPEC D103: the hosted checks are
// kept current by a tool, not by a person noticing.
// Offline (the selftest runs it): every `uses:` in DIR/.github/workflows/*.yml names an action and major listed in
// tools/workflow-pins.txt; every `runs-on` is a pinned runner image (no `-latest`); every workflow has a top-level
// `permissions:` key and no write right (`write-all`, `<scope>: write`) unless WRITE_OK names it; none uses
// `pull_request_target`; no `run:` block holds event data (`${{ github.event.… }}`, `${{ github.head_ref }}`).
// --online (never in a test run; honours APAD_NO_FETCH, APAD_TEST_GITHUB_API names a stand-in): asks GitHub for each
// pinned action's latest release (a newer major is a problem) and for the latest run of each workflow on the current
// branch (red, still running or carrying a warning annotation is a problem). --release (what `./apad release` runs):
// a workflow started by a push must have a green, warning-free run for HEAD; another workflow counts only when its
// latest run is for HEAD, and repeat.yml never does: it is started by hand to count how often a failure comes back, so
// a red run of it is its purpose, not a verdict on the commit. pr.yml is asked for its whole run (D129: at night on main, or
// started by hand): --online names the newest one on main when it is red, whatever branch is checked out (one whose jobs were skipped is
// passed over for the one before it); --release wants
// one of exactly HEAD, green with every job run; a landing's or a pull request's run, and one whose jobs were skipped, do
// not count, and a red run of HEAD that is newer refuses; red is also one with a failed job that was cancelled then, and a
// rerun that was cancelled leaves no answer. Sign-in: the GitHub CLI's login, as for releases (the token only in the Authorization header).
// --release also asks for the hosted checks of the playbook's version that HEAD names, on the playbook's main branch: not
// green is a problem, no answer only a WARNING line; `--playbook-unchecked <commit>`, the developer's own word, lets that one through.
// One line per problem, then one verdict line; exit 1 on any problem.
import "./help";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { failedJobs, unproved, WHOLE_EVENTS } from "./ci-ledger";

const APAD_DIR = resolve(import.meta.dir, "..");
const a = process.argv.slice(2), opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const DIR = resolve(opt("-C") ?? APAD_DIR), PINS = resolve(opt("--pins") ?? join(APAD_DIR, "tools", "workflow-pins.txt"));
const online = a.includes("--online") || a.includes("--release"), release = a.includes("--release"), verbose = a.includes("-v");
const problems: string[] = [];
const say = (p: string) => { problems.push(p); console.log(`workflow-check: ${p}`); };

// ---- the pin table ----
const pins = new Map<string, { major: string; checked: string }>();
if (!existsSync(PINS)) say(`no pin table at ${PINS}`);
else for (const [i, raw] of readFileSync(PINS, "utf8").split("\n").entries()) {
  const l = raw.replace(/#.*$/, "").trim(); if (!l) continue;
  const m = l.match(/^([\w.-]+\/[\w.-]+)\s+(v\d+)\s+(\d{4}-\d{2}-\d{2})$/);
  if (!m) { say(`${PINS} line ${i + 1}: not "<owner/action> v<major> <YYYY-MM-DD>"`); continue; }
  pins.set(m[1], { major: m[2], checked: m[3] });
}

// ---- the workflows ----
const WF = join(DIR, ".github", "workflows");
const files = existsSync(WF) ? readdirSync(WF).filter((f) => /\.ya?ml$/.test(f)).sort() : [];
const IMAGE = /^(ubuntu-\d{2}\.\d{2}|windows-\d{4}|macos-\d{2})(-arm|-arm64|-large|-xlarge)?$/;
/** The write scopes a workflow may hold, by file name, each with its reason. */
const WRITE_OK: Record<string, string[]> = {
  "reports.yml": ["issues"], // D123 (f): labels, comments, closing and reopening problem reports
};
/** Lines of `run:` blocks that place event data (`${{ github.event.… }}`, `${{ github.head_ref }}`) into the
 *  script: text an outsider writes (an issue's title or body, a branch name) would run as shell. Pass it through
 *  `env:` or read the event file instead. */
function eventInRun(lines: string[]): number[] {
  const found: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:-\s+)?run:(.*)$/); if (!m) continue;
    const ind = m[1].length + (lines[i].slice(m[1].length).startsWith("-") ? 2 : 0), block = [i];
    for (let j = i + 1; j < lines.length && (!lines[j].trim() || lines[j].match(/^\s*/)![0].length > ind); j++) block.push(j);
    for (const k of block) if (/\$\{\{[^}]*\bgithub\.(event\b|head_ref\b)/.test(lines[k])) found.push(k);
  }
  return found;
}
/** Every write right a workflow's `permissions:` keys give (top level and per job): `write-all` (scope "*"), the flow form
 *  `{ contents: write }` and the block form. */
function writeScopes(lines: string[]): { scope: string; i: number }[] {
  const found: { scope: string; i: number }[] = [];
  lines.forEach((l, i) => {
    const m = l.match(/^(\s*)permissions:\s*(.*?)\s*$/); if (!m) return;
    const v = m[2].replace(/^["']|["']$/g, "");
    if (/^write-all$/i.test(v)) return void found.push({ scope: "*", i });
    if (v.startsWith("{")) { for (const p of v.replace(/[{}]/g, "").split(",")) { const [k, x] = p.split(":").map((y) => y.trim()); if (/^write$/i.test(x ?? "")) found.push({ scope: k, i }); } return; }
    if (v) return;
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim()) continue;
      const k = lines[j].match(/^(\s*)([\w-]+):\s*["']?(\w+)/); if (!k || k[1].length <= m[1].length) break;
      if (/^write$/i.test(k[3])) found.push({ scope: k[2], i: j });
    }
  });
  return found;
}
const pushed = new Set<string>(); // workflows a push starts
/** Workflows that measure and never judge a commit: not asked about for a release. */
const MEASURES = new Set(["repeat.yml"]);
/** The workflow whose whole run a release stands on. */
const WHOLE = "pr.yml";
const used = new Set<string>();
for (const f of files) {
  const text = readFileSync(join(WF, f), "utf8"), lines = text.split("\n").map((l) => l.replace(/(^|\s)#.*$/, ""));
  const body = lines.join("\n"), at = (i: number) => `${f}:${i + 1}`;
  if (!/^permissions:/m.test(body)) say(`${f}: no top-level permissions: key (the token's rights must be stated)`);
  for (const w of writeScopes(lines)) if (!(WRITE_OK[f] ?? []).includes(w.scope)) say(`${at(w.i)}: permissions ${w.scope === "*" ? "write-all" : `${w.scope}: write`} — a workflow gets read rights only, unless this tool's WRITE_OK table names that scope for it`);
  for (const i of eventInRun(text.split("\n"))) say(`${at(i)}: event data in a run line (\${{ github.event… }}): pass it through env: or read the event file`);
  if (/\bpull_request_target\b/.test(body)) say(`${f}: uses pull_request_target (runs code of a pull request with this repository's rights)`);
  if (/^on:\s*\[?[^\n]*\bpush\b/m.test(body) || /^on:\s*\n(?:\s+.*\n)*?\s{2}push:/m.test(body + "\n")) pushed.add(f);
  lines.forEach((l, i) => {
    const u = l.match(/^\s*-?\s*uses:\s*["']?([^\s"']+)/);
    if (u && !u[1].startsWith("./") && !u[1].startsWith("docker://")) {
      const [name, ref = ""] = u[1].split("@"), action = name.split("/").slice(0, 2).join("/"), pin = pins.get(action);
      used.add(action);
      if (!pin) say(`${at(i)}: ${action} is not in the pin table (${PINS.split(/[\\/]/).slice(-2).join("/")})`);
      else if (ref !== pin.major) say(`${at(i)}: ${action}@${ref || "?"} — the pinned major is ${pin.major}`);
    }
    const r = l.match(/^\s*runs-on:\s*(.+?)\s*$/);
    if (r) {
      const mx = r[1].match(/^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/);
      const vals = mx ? (body.match(new RegExp(`^\\s*${mx[1]}:\\s*\\[([^\\]]*)\\]`, "m"))?.[1].split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean) ?? null) : [r[1].replace(/^["']|["']$/g, "")];
      if (!vals) say(`${at(i)}: runs-on ${r[1]} — its values are not a plain list in this file`);
      else for (const v of vals) if (!IMAGE.test(v)) say(`${at(i)}: runs-on ${v} is not a pinned runner image (name a version, never -latest)`);
    }
  });
}
for (const [k] of pins) if (!used.has(k) && verbose) console.log(`workflow-check: note: ${k} is pinned but not used in ${DIR}`);

// ---- online ----
async function onlinePart() {
  if (process.env.APAD_NO_FETCH && !process.env.APAD_TEST_GITHUB_API) { console.log("workflow-check: online part skipped (APAD_NO_FETCH: a test run)"); return; }
  const { api, signIn } = await import("../server/github");
  const { parseRepoLink } = await import("../server/integrate");
  const au = signIn("", process.env.APAD_TEST_GITHUB_API ? null : undefined); // a stand-in never gets the real sign-in
  const get = async (path: string) => { const r = await api("GET", path, au); return r.ok && r.status === 200 ? r.json : { __error: r.ok ? `HTTP ${r.status}` : r.why }; };
  for (const [action, pin] of pins) {
    const j = await get(`/repos/${action}/releases/latest`);
    if (j.__error) { say(`${action}: its latest release could not be read (${j.__error})`); continue; }
    const latest = String(j.tag_name ?? "").match(/^(v\d+)/)?.[1];
    if (!latest) { say(`${action}: its latest release has no version tag (${j.tag_name})`); continue; }
    if (Number(latest.slice(1)) > Number(pin.major.slice(1))) say(`${action}: a newer major exists — ${j.tag_name} (pinned ${pin.major}): read its release notes, then move the workflows and the pin table`);
    else if (verbose) console.log(`workflow-check: ${action} ${pin.major} is current (${j.tag_name})`);
  }
  const G = (...x: string[]) => Bun.spawnSync(["git", "-C", DIR, ...x], { stdout: "pipe", stderr: "pipe" }).stdout.toString().trim();
  const PB = "agentic-pipeline-playbook", at = release ? G("ls-tree", "HEAD", "--", PB).match(/^160000 commit ([0-9a-f]{40,64})\t/)?.[1] : "";
  if (at) {
    const { hostedChecks, namesCommit } = await import("../server/playbook"), said = opt("--playbook-unchecked"), c = await hostedChecks(G("config", "--blob", "HEAD:.gitmodules", "--get", `submodule.${PB}.url`), at);
    if (said && !namesCommit(said, at)) say(`--playbook-unchecked names ${JSON.stringify(said)}, but HEAD has the playbook's version ${at}`);
    else if (c && "bad" in c && said) console.log(`workflow-check: WARNING: let through without green checks, as you said: ${c.bad}`);
    else if (c && "bad" in c) say(`${c.bad}. If you, the developer, decide to release with this one version all the same: --playbook-unchecked ${at}`); else if (c) console.log(`workflow-check: WARNING: ${c.unknown}`); else if (verbose) console.log(`workflow-check: the playbook's version ${at.slice(0, 7)}: green`);
  }
  if (!files.length) return;
  const link = parseRepoLink(G("remote", "get-url", "origin")) as any, branch = G("rev-parse", "--abbrev-ref", "HEAD"), head = G("rev-parse", "HEAD");
  if (!link?.owner) { say(`${DIR}: origin is not a GitHub repository`); return; }
  const repo = `${link.owner}/${link.repo}`;
  if (release && !files.includes(WHOLE)) say(`${WHOLE} is not in ${DIR}: without it no whole run can prove this commit`);
  const wl = await get(`/repos/${repo}/actions/workflows?per_page=100`);
  if (wl.__error) { say(`${repo}: its workflows could not be read (${wl.__error})`); return; }
  for (const f of files) {
    if (release && MEASURES.has(f)) continue;
    const w = (wl.workflows ?? []).find((x: any) => String(x.path).endsWith(`/${f}`));
    if (!w) { say(`${f}: GitHub does not list this workflow for ${repo} (not pushed yet?)`); continue; }
    if (f === WHOLE) { await wholeRun(w.id); continue; }
    const rl = await get(`/repos/${repo}/actions/workflows/${w.id}/runs?branch=${encodeURIComponent(branch)}&per_page=1`);
    if (rl.__error) { say(`${f}: its runs could not be read (${rl.__error})`); continue; }
    const run = rl.workflow_runs?.[0], forHead = run?.head_sha === head;
    if (release && !pushed.has(f) && !forHead) continue; // started by hand, not on this commit: not this release's matter
    if (!run) { if (release || pushed.has(f)) say(`${f}: no run on ${branch} yet`); continue; }
    const where = `${f} on ${branch} (${String(run.head_sha).slice(0, 7)}, ${run.html_url})`;
    if (release && !forHead) { say(`${f}: no run for HEAD ${head.slice(0, 7)} yet — the latest is for ${String(run.head_sha).slice(0, 7)}`); continue; }
    if (run.status !== "completed") { say(`${where}: still running`); continue; }
    if (run.conclusion !== "success") { say(`${where}: the latest run is red (${run.conclusion})`); continue; }
    const jobs = await jobsOfRun(where, run); if (jobs) await warnings(where, jobs);
  }
  async function jobsOfRun(where: string, run: any): Promise<any[] | null> {
    const jobs = await get(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
    if (jobs.__error) { say(`${where}: its jobs could not be read (${jobs.__error})`); return null; }
    return jobs.jobs ?? [];
  }
  async function warnings(where: string, jobs: any[]) {
    const before = problems.length;
    for (const job of jobs) {
      const id = String(job.check_run_url ?? "").split("/").pop();
      if (!id) continue;
      const an = await get(`/repos/${repo}/check-runs/${id}/annotations?per_page=100`);
      if (an.__error) { say(`${where}: the annotations of ${job.name} could not be read (${an.__error})`); continue; }
      for (const x of Array.isArray(an) ? an : []) if (x.annotation_level === "warning" || x.annotation_level === "failure")
        say(`${where}: ${job.name} carries a ${x.annotation_level}: ${String(x.message ?? "").replace(/\s+/g, " ").slice(0, 200)}`);
    }
    if (verbose && problems.length === before) console.log(`workflow-check: ${where}: green, no warning`);
  }
  async function wholeRun(id: number) {
    const rl = await get(`/repos/${repo}/actions/workflows/${id}/runs?${release ? `head_sha=${head}` : "branch=main"}&per_page=100`);
    if (rl.__error) return say(`${WHOLE}: its runs could not be read (${rl.__error})`);
    const whole = (r: any) => WHOLE_EVENTS.includes(r.event), at = (r: any) => Date.parse(r.run_started_at ?? r.created_at) || 0;
    const list = (rl.workflow_runs ?? []).filter((r: any) => release ? r.head_sha === head : whole(r) && r.head_branch === "main").sort((a: any, b: any) => at(b) - at(a));
    for (const run of list) { // the newest that decides
      const where = `${WHOLE} (${run.event}, ${String(run.head_sha).slice(0, 7)}, ${run.html_url})`;
      if (run.status !== "completed") { if (release) return say(`${where}: still running`); console.log(`workflow-check: note: ${where}: still running`); continue; }
      if (run.conclusion === "cancelled") { // newer than any green one below: what it had found by then counts
        const cut = await jobsOfRun(where, run), red = cut && failedJobs(cut).map((j) => j.name).join(", "); if (!cut) return;
        if (red || run.run_attempt > 1) return say(`${where}: ${red ? `red (${red}), then cancelled` : "a rerun of it was cancelled, so its result is open"}: a new whole run that is green ends this`);
        continue;
      }
      if (run.conclusion !== "success") return say(`${where}: ${release ? "red" : "the newest whole run on main is red"} (${run.conclusion})${release ? "" : ": no release until a whole run is green; mend it with a new landing"}`);
      if (release && !whole(run)) continue;
      const jobs = await jobsOfRun(where, run); if (!jobs) return;
      if (unproved(jobs, true)) { if (verbose) console.log(`workflow-check: ${where}: no whole run, not run or not green in it: ${unproved(jobs, true)}`); continue; }
      return warnings(where, jobs);
    }
    if (release) say(`${WHOLE}: no whole run of HEAD ${head.slice(0, 7)} is green (the night's, or one started by hand; a landing's or a pull request's does not count): \`gh workflow run ${WHOLE} --ref ${branch}\` starts one`);
    else console.log(`workflow-check: note: ${WHOLE}: no whole run on main with every job run has ended yet`);
  }
}
if (online) await onlinePart();
console.log(problems.length ? `workflow-check: FAIL — ${problems.length} problem(s) (${files.length} workflow(s) in ${DIR})` : `workflow-check: OK — ${files.length} workflow(s), ${pins.size} pinned action(s)${online ? ", online" : ""}`);
process.exit(problems.length ? 1 : 0);
