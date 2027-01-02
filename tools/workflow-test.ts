// bun tools/workflow-test.ts [-v] — SPEC D103: tools/workflow-check.ts against sample workflows and a local stand-in
// for GitHub's API (no network). In the selftest as phase `workflows`. One line per check; exit 1 on a failure.
import "./help";
import { checker, testGit } from "./suite";
import { CAP_MS } from "./wait";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; // a test run: workflow-check honours the stand-in GitHub (server/testswitch.ts), also when this test is run by itself

const APAD_DIR = resolve(import.meta.dir, "..");
const results: boolean[] = [];
const check = checker("workflows", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-wf-")));
const pins = join(base, "pins.txt");
writeFileSync(pins, "# test table\nactions/checkout v7 2026-11-28\nactions/setup-python v7 2026-11-28\n");
// async: the stand-in GitHub answers from this process
const tool = async (dir: string, env: Record<string, string> = {}, ...extra: string[]) => {
  const e: Record<string, string> = { ...process.env as any, ...env }; if (!("APAD_TEST_GITHUB_API" in env)) delete e.APAD_TEST_GITHUB_API;
  const p = Bun.spawn([process.execPath, join(APAD_DIR, "tools", "workflow-check.ts"), "-C", dir, ...(extra.includes("--pins") ? [] : ["--pins", pins]), ...extra], { env: e, stdout: "pipe", stderr: "pipe" });
  const t = setTimeout(() => p.kill(), CAP_MS);
  const [o, er] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); clearTimeout(t);
  return { code: p.exitCode, out: o + er };
};
const repoWith = (name: string, wf: Record<string, string>) => {
  const d = join(base, name), w = join(d, ".github", "workflows"); mkdirSync(w, { recursive: true });
  for (const [f, t] of Object.entries(wf)) writeFileSync(join(w, f), t);
  const G = (...a: string[]) => testGit(["-C", d, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", ...a]);
  G("init", "-q", "-b", "main"); G("add", "-A"); G("commit", "-qm", "x"); G("remote", "add", "origin", "https://github.com/test-owner/demo.git");
  return { d, head: G("rev-parse", "HEAD").out };
};
const GOOD = `name: good\non:\n  push:\n    branches: [main]\npermissions:\n  contents: read\njobs:\n  a:\n    strategy:\n      matrix:\n        os: [ubuntu-24.04, windows-2022]\n    runs-on: \${{ matrix.os }}\n    steps:\n      - uses: actions/checkout@v7 # a comment\n      - uses: actions/setup-python@v7\n      - uses: ./local-action\n`;
const MANUAL = `name: manual\non:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v7\n`;
const WHOLE = MANUAL.replace("  workflow_dispatch:\n", "  schedule:\n    - cron: \"23 2 * * *\"\n  workflow_dispatch:\n");
try {
  // ---- offline ----
  const g = repoWith("good", { "good.yml": GOOD, "manual.yml": MANUAL, "pr.yml": WHOLE });
  const r1 = await tool(g.d);
  check("offline: pinned majors, pinned images (also through a matrix), permissions stated → OK", r1.code === 0 && /OK — 3 workflow/.test(r1.out), r1.out);
  const bad = repoWith("bad", { "bad.yml": `on:\n  pull_request_target:\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: someone/thing@v1\n  b:\n    runs-on: \${{ matrix.os }}\n` });
  const r2 = await tool(bad.d);
  check("offline: an old major, an action not in the table, a -latest image, an unreadable matrix, no permissions, pull_request_target → each named, exit 1",
    r2.code === 1 && /actions\/checkout@v4 — the pinned major is v7/.test(r2.out) && /someone\/thing is not in the pin table/.test(r2.out) && /ubuntu-latest is not a pinned runner image/.test(r2.out)
    && /not a plain list/.test(r2.out) && /no top-level permissions/.test(r2.out) && /pull_request_target/.test(r2.out) && /FAIL — 6 problem/.test(r2.out), r2.out);
  const wr = repoWith("write", { "all.yml": MANUAL.replace("permissions:\n  contents: read\n", "permissions: write-all\n"), "flow.yml": MANUAL.replace("permissions:\n  contents: read\n", "permissions: { contents: read, issues: write }\n"),
    "job.yml": MANUAL.replace("    runs-on:", "    permissions:\n      pull-requests: write\n    runs-on:") });
  const rw = await tool(wr.d);
  check("offline: a write right — write-all, a flow-form scope, a job's block-form scope — is named, exit 1 (read rights only)",
    rw.code === 1 && /all\.yml:\d+: permissions write-all/.test(rw.out) && /flow\.yml:\d+: permissions issues: write/.test(rw.out) && /job\.yml:\d+: permissions pull-requests: write/.test(rw.out) && /FAIL — 3 problem/.test(rw.out), rw.out);
  { // D123 (f): event data never in a run line; the reports workflow alone may write issues, nothing else
    const ISSUES = `on:\n  issues:\n    types: [opened]\npermissions:\n  contents: read\n  issues: write\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    steps:\n`;
    const inj = repoWith("inject", {
      "reports.yml": ISSUES + `      - run: echo "\${{ github.event.issue.title }}"\n      - name: block\n        run: |\n          ok=1\n          echo \${{github.event.comment.body}}\n      - env:\n          T: \${{ github.event.issue.title }}\n        run: printf '%s' "$T"\n`,
      "other.yml": ISSUES.replace("contents: read", "contents: write") + `      - run: echo "\${{ github.head_ref }}"\n` });
    const ri = await tool(inj.d);
    check("offline: event data in a run line (one-line and block form, also github.head_ref) is named; through env: it passes; issues: write only in reports.yml, contents: write refused there too",
      ri.code === 1 && /reports\.yml:11: event data in a run line/.test(ri.out) && /reports\.yml:15: event data/.test(ri.out) && !/reports\.yml:1[78]: event data/.test(ri.out) && !/reports\.yml:\d+: permissions issues/.test(ri.out)
      && /other\.yml:\d+: permissions contents: write/.test(ri.out) && /other\.yml:\d+: permissions issues: write/.test(ri.out) && /other\.yml:11: event data/.test(ri.out) && /FAIL — 5 problem/.test(ri.out), ri.out);
  }
  const r3 = await tool(join(APAD_DIR), {}, "--pins", join(APAD_DIR, "tools", "workflow-pins.txt"));
  check("offline: APAD's own workflows pass against tools/workflow-pins.txt", r3.code === 0, r3.out);
  const PBD = join(APAD_DIR, "agentic-pipeline-playbook");
  if (existsSync(join(PBD, ".github", "workflows"))) { const r = await tool(PBD, {}, "--pins", join(APAD_DIR, "tools", "workflow-pins.txt")); check("offline: the playbook's workflows pass against the same table", r.code === 0, r.out); }

  // ---- online, a stand-in GitHub ----
  let latest: Record<string, string> = { "actions/checkout": "v7.0.1", "actions/setup-python": "v7.1.0" };
  const ALL = ["linux (1/3)", "windows (1/7)", "windows real-claude", "linux program-intact"].map((name) => ({ name, conclusion: "success" }));
  let runs: Record<number, any> = {}, notes: any[] = [], jobs: Record<number, any[]> = {};
  let pbRuns: any[] = [], pbDown = false;
  const seen: string[] = [];
  const api = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) {
    const u = new URL(req.url), p = u.pathname; seen.push(`${p}${u.search} ${req.headers.get("authorization") ?? "-"}`);
    const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
    let m = p.match(/^\/repos\/([^/]+\/[^/]+)\/releases\/latest$/); if (m && latest[m[1]]) return j({ tag_name: latest[m[1]] });
    if (p === "/repos/test-owner/demo/actions/workflows") return j({ workflows: [{ id: 1, path: ".github/workflows/good.yml" }, { id: 2, path: ".github/workflows/manual.yml" }, { id: 3, path: ".github/workflows/repeat.yml" }, { id: 4, path: ".github/workflows/pr.yml" }, { id: 5, path: ".github/workflows/other.yml" }] });
    m = p.match(/^\/repos\/test-owner\/demo\/actions\/workflows\/(\d+)\/runs$/); if (m) return j({ workflow_runs: [runs[Number(m[1])] ?? []].flat().filter((r) => !r.head_branch || !u.searchParams.get("branch") || r.head_branch === u.searchParams.get("branch")) }); // head_sha is left to the tool: it must look itself
    m = p.match(/^\/repos\/test-owner\/demo\/actions\/runs\/(\d+)\/jobs$/); if (m) return j({ jobs: (jobs[Number(m[1])] ?? ALL).map((x) => ({ ...x, check_run_url: `https://x/check-runs/${m![1]}0` })) });
    if (/\/check-runs\/\d+\/annotations$/.test(p)) return j(notes);
    if (p.startsWith("/repos/test-owner/playbook") && pbDown) return j({ message: "Server Error" }, 500);
    if (p === "/repos/test-owner/playbook") return j({ default_branch: "master" });
    if (p === "/repos/test-owner/playbook/actions/runs") return j({ workflow_runs: u.searchParams.get("branch") === "master" ? pbRuns.filter((r) => r.head_sha === u.searchParams.get("head_sha")) : [] });
    return j({ message: "Not Found" }, 404);
  } });
  const ENV = { APAD_TEST_GITHUB_API: `http://127.0.0.1:${api.port}` };
  const run = (id: number, sha: string, conclusion: string | null) => ({ id, head_sha: sha, status: conclusion ? "completed" : "in_progress", conclusion, html_url: `https://github.example/run/${id}` });
  /** a run of pr.yml, started <id> minutes into a day; by hand on main, the whole run, unless `o` says otherwise */
  const wf = (id: number, sha: string, conclusion: string | null, o: object = {}) => ({ ...run(id, sha, conclusion), event: "workflow_dispatch", head_branch: "main", run_started_at: new Date(Date.UTC(2027, 0, 1, 0, id)).toISOString(), ...o });
  runs = { 1: run(11, g.head, "success"), 2: run(21, "0".repeat(40), "success") };
  const o1 = await tool(g.d, ENV, "--online");
  check("online: current majors and green, warning-free latest runs → OK; the stand-in never gets a sign-in", o1.code === 0 && /OK — 3 workflow.*online/.test(o1.out) && seen.every((s) => s.endsWith(" -")), o1.out + seen.join(" | "));
  latest = { ...latest, "actions/checkout": "v8.0.0" }; notes = [{ annotation_level: "warning", message: "Node.js 20 is deprecated." }]; runs[2] = run(21, "0".repeat(40), "failure");
  const o2 = await tool(g.d, ENV, "--online");
  check("online: a newer major, a warning annotation, a red latest run → each named, exit 1", o2.code === 1 && /a newer major exists — v8\.0\.0 \(pinned v7\)/.test(o2.out) && /carries a warning: Node\.js 20 is deprecated/.test(o2.out) && /manual\.yml.*the latest run is red \(failure\)/.test(o2.out), o2.out);
  latest = { ...latest, "actions/checkout": "v7.0.1" }; notes = []; runs[4] = wf(41, g.head, "success");
  const o3 = await tool(g.d, ENV, "--release");
  check("release: a workflow a push starts, green for HEAD → OK; a red run of a hand-started workflow on another commit does not count", o3.code === 0, o3.out);
  runs[1] = run(12, "1".repeat(40), "success");
  const o4 = await tool(g.d, ENV, "--release");
  check("release: no run for HEAD yet of a workflow a push starts → refused, named", o4.code === 1 && /good\.yml: no run for HEAD .* yet/.test(o4.out), o4.out);
  runs[1] = run(13, g.head, null);
  const o5 = await tool(g.d, ENV, "--release");
  check("release: the run for HEAD still running → refused", o5.code === 1 && /still running/.test(o5.out), o5.out);
  { // a diagnostic run (repeat.yml) measures a failure rate: red on HEAD is its purpose and never stops a release; any other hand-started workflow red on HEAD does
    const rp = repoWith("repeat", { "good.yml": GOOD, "repeat.yml": MANUAL, "other.yml": MANUAL, "pr.yml": WHOLE });
    runs = { 1: run(14, rp.head, "success"), 3: run(31, rp.head, "failure"), 4: wf(41, rp.head, "success"), 5: run(51, "2".repeat(40), "failure") };
    const a = await tool(rp.d, ENV, "--release"), line = await tool(rp.d, ENV, "--online");
    runs[3] = run(32, rp.head, null); const b = await tool(rp.d, ENV, "--release");
    runs[5] = run(52, rp.head, "failure"); const c = await tool(rp.d, ENV, "--release");
    check("release: a red or still running repeat.yml run on HEAD does not stop it (--online still names it); another hand-started one that is red on HEAD does",
      a.code === 0 && b.code === 0 && /repeat\.yml.*is red/.test(line.out) && c.code === 1 && /other\.yml.*the latest run is red/.test(c.out) && !/repeat\.yml/.test(c.out), [a, line, b, c].map((x) => x.out).join(" | "));
  }
  { // D129: a release stands on a green whole run of exactly its commit
    const h = g.head, land = { event: "push", head_branch: "land/0123456789ab" }, off: string[] = []; notes = [];
    const ask = async (name: string, list: any[], want: RegExp | null, more: Record<number, any[]> = {}) => { runs = { 1: run(16, h, "success"), 4: list }; jobs = more; const r = await tool(g.d, ENV, "--release"); if (want ? r.code !== 1 || !want.test(r.out) || !/FAIL — 1 problem/.test(r.out) : r.code !== 0) off.push(`${name}: ${r.out}`); };
    const none = /pr\.yml: no whole run of HEAD [0-9a-f]{7} is green .*`gh workflow run pr\.yml --ref main` starts one/, skipped = (n: string) => ALL.map((x) => x.name === n ? { ...x, conclusion: "skipped" } : x);
    await ask("no run", [], none); await ask("a landing's", [wf(43, h, "success", land)], none); await ask("a pull request's", [wf(43, h, "success", { event: "pull_request", head_branch: "topic" })], none);
    await ask("another commit's", [wf(43, "3".repeat(40), "success")], none); await ask("cut off", [wf(43, h, "cancelled")], none);
    await ask("a job skipped", [wf(43, h, "success")], none, { 43: skipped("windows real-claude") }); await ask("a job gone", [wf(43, h, "success")], none, { 43: ALL.slice(0, 3) }); await ask("no selftest", [wf(43, h, "success")], none, { 43: ALL.slice(1) }); await ask("every job skipped", [wf(43, h, "success")], none, { 43: ALL.map((x) => ({ ...x, conclusion: "skipped" })) });
    await ask("red", [wf(43, h, "failure")], /pr\.yml \(workflow_dispatch, .*: red \(failure\)/); await ask("the night's red, after a green one", [wf(44, h, "failure", { event: "schedule" }), wf(43, h, "success")], /\(schedule, .*: red \(failure\)/);
    await ask("green, listed first, and red later", [wf(43, h, "success"), wf(44, h, "failure")], /: red \(failure\)/); await ask("still going", [wf(44, h, null), wf(43, h, "success")], /still running/); await ask("a landing's red after it", [wf(44, h, "failure", land), wf(43, h, "success")], /\(push, .*: red/);
    await ask("by hand", [wf(43, h, "success")], null); await ask("the night's", [wf(43, h, "success", { event: "schedule" })], null); await ask("green after red", [wf(44, h, "success"), wf(43, h, "failure")], null); await ask("a landing's green after it", [wf(44, h, "success", land), wf(43, h, "success")], null);
    await ask("the night that left all out, after it", [wf(44, h, "success", { event: "schedule" }), wf(43, h, "success")], null, { 44: ALL.map((x) => ({ ...x, conclusion: "skipped" })) });
    const cut = ALL.map((x, i) => ({ ...x, conclusion: i ? "cancelled" : "failure" }));
    await ask("red, then cancelled, after a green one", [wf(44, h, "cancelled"), wf(43, h, "success")], /pr\.yml \(workflow_dispatch, .*\/44\): red \(linux \(1\/3\)\), then cancelled/, { 44: cut }); await ask("a landing's, the same", [wf(44, h, "cancelled", land), wf(43, h, "success")], /\(push, .*then cancelled/, { 44: cut });
    await ask("a cancelled rerun after a green one", [wf(44, h, "cancelled", { run_attempt: 2 }), wf(43, h, "success")], /a rerun of it was cancelled/); await ask("a red one being rerun", [wf(44, h, null, { run_attempt: 2 }), wf(43, h, "success")], /\/44\): still running/);
    await ask("cancelled with nothing red, after a green one", [wf(44, h, "cancelled"), wf(43, h, "success")], null, { 44: ALL.map((x) => ({ ...x, conclusion: "cancelled" })) }); await ask("green after red and cancelled", [wf(44, h, "success"), wf(43, h, "cancelled")], null, { 43: cut });
    jobs = {}; notes = [{ annotation_level: "warning", message: "old" }]; runs = { 4: wf(43, h, "success") }; const w = await tool(g.d, ENV, "--release"); notes = []; if (!/\(workflow_dispatch, .*carries a warning: old/.test(w.out)) off.push(`warning: ${w.out}`);
    const bare = repoWith("no-whole", { "good.yml": GOOD }); runs = { 1: run(16, bare.head, "success") }; const b = await tool(bare.d, ENV, "--release"); if (b.code !== 1 || !/pr\.yml is not in /.test(b.out)) off.push(`taken out: ${b.out}`);
    check("release: HEAD needs a whole run of pr.yml, by hand or the night's, green with every job run: none, a landing's, a pull request's, another commit's, a cut one, one with a job skipped or gone, a later red one, also one cancelled after a job failed or while it was rerun, or one still going → refused; a later landing's green changes nothing", !off.length, off.join(" | "));
    const seenOn = async (branch: string, list: any[]) => { await testGit(["-C", g.d, "switch", "-q", "-C", branch]); runs = { 1: run(16, h, "success"), 2: run(21, h, "success"), 4: list }; return tool(g.d, ENV, "--online"); };
    const redNight = [wf(47, h, "success", { event: "push" }), wf(46, h, null, { event: "schedule" }), wf(45, h, "failure", { event: "schedule" }), wf(44, h, "success")], on = [await seenOn("main", redNight), await seenOn("topic", redNight)], mended = await seenOn("main", [wf(48, h, "success"), ...redNight]);
    check("online: a red night on main is named from any branch, also while the next run goes on, until a whole run is green", on.every((r) => r.code === 1 && /\(schedule, .*the newest whole run on main is red \(failure\): no release/.test(r.out)) && mended.code === 0, [...on, mended].map((r) => r.out).join(" | "));
    { // a night that left everything out ends as a success: the whole run before it is the one that speaks
      const left = wf(49, h, "success", { event: "schedule" }), out = { 49: ALL.map((x) => ({ ...x, conclusion: "skipped" })) };
      jobs = out; const red = await seenOn("main", [left, wf(45, h, "failure")]), green = await seenOn("main", [left, wf(45, h, "success")]), alone = await seenOn("main", [left]);
      check("online: a run whose jobs were skipped is not taken for green: a red one before it is named, and with none before it that is said", red.code === 1 && /\/45\): the newest whole run on main is red/.test(red.out) && green.code === 0 && !/no whole run/.test(green.out) && alone.code === 0 && /note: pr\.yml: no whole run on main with every job run has ended yet/.test(alone.out), [red, green, alone].map((r) => r.out).join(" | ")); }
    jobs = {};
  }
  { // the playbook's version: only one whose hosted checks on the playbook's main branch are green is taken in, and released
    const s = repoWith("with-playbook", { "good.yml": GOOD, "pr.yml": WHOLE }), pb = join(s.d, "agentic-pipeline-playbook"), P = (...a: string[]) => testGit(["-C", pb, ...a]), S = (...a: string[]) => testGit(["-C", s.d, ...a]), head = (d: typeof P) => d("rev-parse", "HEAD").out.trim();
    mkdirSync(join(pb, ".github", "workflows"), { recursive: true }); writeFileSync(join(pb, ".github", "workflows", "check.yml"), MANUAL); P("init", "-q", "-b", "master"); for (const g of [P, S]) for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["core.hooksPath", ""], ["commit.gpgsign", "false"]]) g("config", k, v);
    P("add", "-A"); P("commit", "-qm", "one"); P("remote", "add", "origin", "https://github.com/test-owner/playbook.git"); writeFileSync(join(s.d, ".gitmodules"), `[submodule "agentic-pipeline-playbook"]\n\tpath = agentic-pipeline-playbook\n\turl = https://github.com/test-owner/playbook.git\n`); S("add", "-A"); S("commit", "-qm", "with the playbook"); const one = head(P);
    P("commit", "-q", "--allow-empty", "-m", "two"); const two = head(P), kept = { api: process.env.APAD_TEST_GITHUB_API, no: process.env.APAD_NO_FETCH }; process.env.APAD_TEST_GITHUB_API = ENV.APAD_TEST_GITHUB_API;
    const { bump } = await import("../server/playbook"), at = () => S("ls-tree", "HEAD", "agentic-pipeline-playbook").out.split(/\s+/)[2], pr = (id: number, sha: string, c: string | null, event = "push", w = 9) => ({ ...run(id, sha, c), event, workflow_id: w }), told: any[] = [];
    const tries: [string, any[], RegExp][] = [["none", [pr(60, one, "success"), pr(61, two, "success", "pull_request")], /has no hosted check on master/], ["red", [pr(63, two, "failure"), pr(62, two, "success")], /not green \(failure, https:\/\/github\.example\/run\/63\)/], ["a second one red", [pr(65, two, "success"), pr(64, two, "cancelled", "push", 8)], /not green \(cancelled/], ["running", [pr(66, two, null)], /has not ended yet/]];
    for (const [name, list, why] of tries) { pbRuns = list; const b = await bump(pb); told.push([name, !b.ok && why.test(b.msg) && b.msg.includes(two.slice(0, 7)) && at() === one && S("status", "--porcelain", "--ignore-submodules=all").out.trim() === "" && S("diff", "--cached", "--name-only").out.trim() === "", b.msg]); }
    check("playbook bump: a version without a hosted check on the playbook's main branch, with a red one or one that still runs is refused with its address; nothing is changed or staged", told.every((t) => t[1]), JSON.stringify(told));
    { const other = await bump(pb, one); pbRuns = []; const no = await bump(pb), kept = at(); const cmd = no.msg.match(/give bump the option --unchecked ([0-9a-f]{40})/)?.[1] ?? "", yes = await bump(pb, cmd), took = at();
      check("playbook bump: the refusal names the way past for this one commit; the developer's word for another commit does nothing, for this one takes it with a warning", !other.ok && /--unchecked names/.test(other.msg) && !no.ok && kept === one && cmd === two && yes.ok && /WARNING: taken without green checks, as you said: .*no hosted check/.test(yes.msg) && took === two, JSON.stringify([other, no, yes]));
      S("reset", "-q", "--soft", "HEAD~1"); S("update-index", "--cacheinfo", `160000,${one},agentic-pipeline-playbook`); }
    pbDown = true; const dark = await bump(pb), took = at(); P("commit", "-q", "--allow-empty", "-m", "three"); const three = head(P); pbDown = false; pbRuns = [pr(68, three, "success"), pr(67, three, "failure")]; const green = await bump(pb);
    check("playbook bump: no answer from GitHub is a warning and the version is taken; after a green check there is none", dark.ok && /WARNING: the hosted checks of the playbook's version [0-9a-f]{7} are not known: GitHub answered 500/.test(dark.msg) && took === two && green.ok && !/WARNING/.test(green.msg) && at() === three, JSON.stringify([dark, took, green]));
    { // `wip:` is for a checkout the commit gate judges (gated()), not for any project that has a file of that name
      const was = head(S), asked = pbRuns; S("switch", "-q", "-c", "topic"); mkdirSync(join(s.d, "server")); writeFileSync(join(s.d, "server", "selftest.ts"), ""); P("commit", "-q", "--allow-empty", "-m", "four"); pbRuns = [pr(70, head(P), "success")];
      const plain = await bump(pb), s1 = S("log", "-1", "--format=%s").out.trim(); writeFileSync(join(s.d, "PROGRAM.files"), ""); mkdirSync(join(s.d, "agent")); P("commit", "-q", "--allow-empty", "-m", "five"); pbRuns = [pr(71, head(P), "success")]; const own = await bump(pb), s2 = S("log", "-1", "--format=%s").out.trim();
      check("playbook bump: on a topic branch the subject starts with `wip:` only in a checkout the commit gate judges", plain.ok && /^chore: bump/.test(s1) && own.ok && /^wip: bump/.test(s2), JSON.stringify([plain, s1, own, s2]));
      for (const f of ["server", "PROGRAM.files", "agent"]) rmSync(join(s.d, f), { recursive: true }); S("switch", "-q", "main"); S("reset", "-q", "--soft", was); S("update-index", "--cacheinfo", `160000,${three},agentic-pipeline-playbook`); P("reset", "-q", "--hard", three); pbRuns = asked; }
    for (const [k, v] of [["APAD_TEST_GITHUB_API", kept.api], ["APAD_NO_FETCH", kept.no]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    runs = { 1: run(15, head(S), "success"), 4: wf(49, head(S), "success") }; const a = await tool(s.d, ENV, "--release"); pbRuns = [pr(69, three, "failure")]; const b = await tool(s.d, ENV, "--release"), line = await tool(s.d, ENV, "--online"); pbDown = true; const c = await tool(s.d, ENV, "--release");
    pbDown = false; const past = await tool(s.d, ENV, "--release", "--playbook-unchecked", three), wrong = await tool(s.d, ENV, "--release", "--playbook-unchecked", two);
    check("release: the refusal names the way past for this one version; the developer's word lets that one through with a warning, never another", b.out.includes(`--playbook-unchecked ${three}`) && past.code === 0 && /WARNING: let through without green checks/.test(past.out) && wrong.code === 1 && /--playbook-unchecked names/.test(wrong.out), [b, past, wrong].map((x) => x.out).join(" | "));
    check("release: the playbook's version it names has a red check → refused, named; green → OK; no answer → a warning, not a refusal; --online does not ask", a.code === 0 && !/WARNING/.test(a.out) && b.code === 1 && /the latest hosted check of the playbook's version [0-9a-f]{7} on master is not green \(failure/.test(b.out) && line.code === 0 && c.code === 0 && /WARNING: the hosted checks/.test(c.out) && seen.every((x) => x.endsWith(" -")), [a, b, line, c].map((x) => x.out).join(" | "));
  }
  const before = seen.length; const o6 = await tool(g.d, { APAD_NO_FETCH: "1" }, "--online");
  check("a test run (APAD_NO_FETCH, no stand-in): the online part is skipped and says so; nothing is asked", o6.code === 0 && /online part skipped/.test(o6.out) && seen.length === before, o6.out);
  api.stop(true);
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
rmSync(base, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`workflow-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
