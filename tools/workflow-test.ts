// bun tools/workflow-test.ts [-v] — SPEC D103: tools/workflow-check.ts against sample workflows and a local stand-in
// for GitHub's API (no network). In the selftest as phase `workflows`. One line per check; exit 1 on a failure.
import { CAP_MS } from "./wait";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; // a test run: workflow-check honours the stand-in GitHub (server/testswitch.ts), also when this test is run by itself

const APAD_DIR = resolve(import.meta.dir, "..");
const verbose = process.argv.includes("-v");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} workflows: ${name}${!ok || verbose ? ` — ${detail.replace(/\s+/g, " ").slice(0, 900)}` : ""}`); };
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
  const G = (...a: string[]) => Bun.spawnSync(["git", "-C", d, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", ...a], { stdout: "pipe", stderr: "pipe" });
  G("init", "-q", "-b", "main"); G("add", "-A"); G("commit", "-qm", "x"); G("remote", "add", "origin", "https://github.com/test-owner/demo.git");
  return { d, head: G("rev-parse", "HEAD").stdout.toString().trim() };
};
const GOOD = `name: good\non:\n  push:\n    branches: [main]\npermissions:\n  contents: read\njobs:\n  a:\n    strategy:\n      matrix:\n        os: [ubuntu-24.04, windows-2022]\n    runs-on: \${{ matrix.os }}\n    steps:\n      - uses: actions/checkout@v7 # a comment\n      - uses: actions/setup-python@v7\n      - uses: ./local-action\n`;
const MANUAL = `name: manual\non:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v7\n`;
try {
  // ---- offline ----
  const g = repoWith("good", { "good.yml": GOOD, "manual.yml": MANUAL });
  const r1 = await tool(g.d);
  check("offline: pinned majors, pinned images (also through a matrix), permissions stated → OK", r1.code === 0 && /OK — 2 workflow/.test(r1.out), r1.out);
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
  let runs: Record<number, any> = {}, notes: any[] = [];
  const seen: string[] = [];
  const api = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) {
    const u = new URL(req.url), p = u.pathname; seen.push(`${p}${u.search} ${req.headers.get("authorization") ?? "-"}`);
    const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
    let m = p.match(/^\/repos\/([^/]+\/[^/]+)\/releases\/latest$/); if (m && latest[m[1]]) return j({ tag_name: latest[m[1]] });
    if (p === "/repos/test-owner/demo/actions/workflows") return j({ workflows: [{ id: 1, path: ".github/workflows/good.yml" }, { id: 2, path: ".github/workflows/manual.yml" }, { id: 3, path: ".github/workflows/repeat.yml" }, { id: 4, path: ".github/workflows/pr.yml" }] });
    m = p.match(/^\/repos\/test-owner\/demo\/actions\/workflows\/(\d+)\/runs$/); if (m) return j({ workflow_runs: runs[Number(m[1])] ? [runs[Number(m[1])]] : [] });
    m = p.match(/^\/repos\/test-owner\/demo\/actions\/runs\/(\d+)\/jobs$/); if (m) return j({ jobs: [{ name: "a (ubuntu-24.04)", check_run_url: `https://x/check-runs/${m[1]}0` }] });
    if (/\/check-runs\/\d+\/annotations$/.test(p)) return j(notes);
    return j({ message: "Not Found" }, 404);
  } });
  const ENV = { APAD_TEST_GITHUB_API: `http://127.0.0.1:${api.port}` };
  const run = (id: number, sha: string, conclusion: string | null) => ({ id, head_sha: sha, status: conclusion ? "completed" : "in_progress", conclusion, html_url: `https://github.example/run/${id}` });
  runs = { 1: run(11, g.head, "success"), 2: run(21, "0".repeat(40), "success") };
  const o1 = await tool(g.d, ENV, "--online");
  check("online: current majors and green, warning-free latest runs → OK; the stand-in never gets a sign-in", o1.code === 0 && /OK — 2 workflow.*online/.test(o1.out) && seen.every((s) => s.endsWith(" -")), o1.out + seen.join(" | "));
  latest = { ...latest, "actions/checkout": "v8.0.0" }; notes = [{ annotation_level: "warning", message: "Node.js 20 is deprecated." }]; runs[2] = run(21, "0".repeat(40), "failure");
  const o2 = await tool(g.d, ENV, "--online");
  check("online: a newer major, a warning annotation, a red latest run → each named, exit 1", o2.code === 1 && /a newer major exists — v8\.0\.0 \(pinned v7\)/.test(o2.out) && /carries a warning: Node\.js 20 is deprecated/.test(o2.out) && /manual\.yml.*the latest run is red \(failure\)/.test(o2.out), o2.out);
  latest = { ...latest, "actions/checkout": "v7.0.1" }; notes = [];
  const o3 = await tool(g.d, ENV, "--release");
  check("release: a workflow a push starts, green for HEAD → OK; a red run of a hand-started workflow on another commit does not count", o3.code === 0, o3.out);
  runs[1] = run(12, "1".repeat(40), "success");
  const o4 = await tool(g.d, ENV, "--release");
  check("release: no run for HEAD yet of a workflow a push starts → refused, named", o4.code === 1 && /good\.yml: no run for HEAD .* yet/.test(o4.out), o4.out);
  runs[1] = run(13, g.head, null);
  const o5 = await tool(g.d, ENV, "--release");
  check("release: the run for HEAD still running → refused", o5.code === 1 && /still running/.test(o5.out), o5.out);
  { // a diagnostic run (repeat.yml) measures a failure rate: red on HEAD is its purpose and never stops a release; any other hand-started workflow red on HEAD does
    const rp = repoWith("repeat", { "good.yml": GOOD, "repeat.yml": MANUAL, "pr.yml": MANUAL });
    runs = { 1: run(14, rp.head, "success"), 3: run(31, rp.head, "failure"), 4: run(41, "2".repeat(40), "failure") };
    const a = await tool(rp.d, ENV, "--release"), line = await tool(rp.d, ENV, "--online");
    runs[3] = run(32, rp.head, null); const b = await tool(rp.d, ENV, "--release");
    runs[4] = run(42, rp.head, "failure"); const c = await tool(rp.d, ENV, "--release");
    check("release: a red or still running repeat.yml run on HEAD does not stop it (--online still names it); a red pr.yml run on HEAD does",
      a.code === 0 && b.code === 0 && /repeat\.yml.*is red/.test(line.out) && c.code === 1 && /pr\.yml.*the latest run is red/.test(c.out) && !/repeat\.yml/.test(c.out), [a, line, b, c].map((x) => x.out).join(" | "));
  }
  const before = seen.length; const o6 = await tool(g.d, { APAD_NO_FETCH: "1" }, "--online");
  check("a test run (APAD_NO_FETCH, no stand-in): the online part is skipped and says so; nothing is asked", o6.code === 0 && /online part skipped/.test(o6.out) && seen.length === before, o6.out);
  api.stop(true);
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
rmSync(base, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`workflow-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
