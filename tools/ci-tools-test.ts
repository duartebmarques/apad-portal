// bun tools/ci-tools-test.ts [-v] — the developer's CI tools without the network: the failure ledger (tools/ci-ledger.ts)
// on saved log excerpts (server/fixtures/ci-ledger/); the repeat loop (tools/repeat-run.ts) on a stand-in selftest; the
// bounded copy of a failed test's temp folder (tools/keep-tree.ts); GitHub's green before main (tools/hosted-first.ts). In the selftest as phase `ci-tools`. One line per check; exit 1 on
// a failure. Leaves no temp folder.
import "./help";
import { checker, checkLine, dropFolder, endFolder, endLeftPrograms, GitAnswer, heldDeletes, programsNaming, showsOwnLine, suiteRun, testGit } from "./suite";
import { commandLine } from "./swap";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { quietNetSelf, type TestNet } from "../server/os";
import { CAP_MS, OwnPids, ownWaits, readsAtOnce, until, written } from "./wait";
import { keepTree } from "./keep-tree";
import { handMadeServerStarts, portProblem, startTestServer, TestServerError } from "./test-server";
import { parseArgs as repeatArgs, repeat } from "./repeat-run";
import { buildLedger, checkName, formatLedger, parseArgs, parseFailedLog, rerunSaved, trimCache, ghCli, WHOLE_ONLY, type Job, type Run } from "./ci-ledger";
import { githubRepo, hostedFirst } from "./hosted-first";
import { codeKey, resultFor, storeOf } from "./commit-gate";
import { seal } from "../server/devrecord";

await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const APAD_DIR = resolve(import.meta.dir, "..");
const results: boolean[] = [];
const check = checker("ci-tools", results);
const base = mkdtempSync(join(tmpdir(), "apad-citools-"));
try {
  // ---- the failure ledger ----
  const FX = join(APAD_DIR, "server", "fixtures", "ci-ledger");
  const log = readFileSync(join(FX, "windows-and-linux.txt"), "utf8").replace(/<ESC>/g, "\x1b"); // the hosted log's colours, kept out of the tracked file
  const fl = parseFailedLog(log);
  const win = fl.get("windows") ?? [], lin = fl.get("linux") ?? [];
  check("ledger: a FAIL line gives the check's name, cut where its detail starts", checkName("FAIL update: I6: x — stage 400") === "update: I6: x" && checkName("FAIL pty: resize (stty size)") === "pty: resize (stty size)");
  check("ledger: the leak-check's own FAIL sample lines, `ok` lines holding \"FAIL\" and the doctor's \"fix the FAIL lines\" are no failures",
    !win.some((n) => /leak-check|invalid config|doctor|leak-rules/.test(n)), JSON.stringify(win));
  check("ledger: the verdict (on several lines when a detail holds a line break) decides: its three checks count, a FAIL line printed inside a detail does not",
    JSON.stringify(win) === JSON.stringify(["update: I6: a copy staged after a finished update is offered and applied", "git safety: the phase ran to the end", "pty: resize reaches PTY (stty size)"]), JSON.stringify(win));
  { // names that hold " — " themselves, a detail with "; " and ")", an inner FAIL line: from the verdict (an older log) and from the names line
    const dl = parseFailedLog(readFileSync(join(FX, "names-with-dashes.txt"), "utf8"));
    const want = ["check-config: a config that is not UTF-8 — warnings with lines (QC-11)", "tok: the token — never in argv", "update: I6: plain"];
    check("ledger: a check name holding \" — \" is counted whole, from the verdict (details with \"; \" and \")\", an inner FAIL line not counted) and from the selftest's `failed checks:` line",
      JSON.stringify(dl.get("windows")) === JSON.stringify(want) && JSON.stringify(dl.get("linux")) === JSON.stringify(["tok: the token — never in argv"]), JSON.stringify([...dl]));
  }
  check("ledger: a job cut off before its verdict counts its FAIL lines, each once", JSON.stringify(lin) === JSON.stringify(["cleanup: no apad-* folder or file of this run left in its system temp folder"]), JSON.stringify(lin));
  const steps = (selftest: string, extra: Record<string, string> = {}) => [{ name: "Set up job", conclusion: "success" }, { name: "selftest", conclusion: selftest }, ...Object.entries(extra).map(([name, conclusion]) => ({ name, conclusion }))];
  const runs: Run[] = [
    { databaseId: 104, conclusion: "failure", status: "completed", headBranch: "feat/a", createdAt: "2026-12-19T00:50:00Z" },
    { databaseId: 103, conclusion: "cancelled", status: "completed", headBranch: "feat/a", createdAt: "2026-12-18T00:50:00Z" },
    { databaseId: 102, conclusion: "failure", status: "completed", headBranch: "main", createdAt: "2026-12-17T00:50:00Z" },
    { databaseId: 101, conclusion: "success", status: "completed", headBranch: "main", createdAt: "2026-12-16T00:50:00Z" },
  ];
  const jobs: Record<number, Job[]> = {
    104: [{ name: "windows", conclusion: "failure", steps: steps("failure") }, { name: "linux", conclusion: "failure", steps: steps("failure") }],
    103: [{ name: "windows", conclusion: "cancelled", steps: steps("cancelled") }, { name: "linux", conclusion: "success", steps: steps("success") }],
    102: [{ name: "windows", conclusion: "failure", steps: steps("failure") }, { name: "linux", conclusion: "failure", steps: steps("skipped", { "leak check": "failure" }) }],
    101: [{ name: "windows", conclusion: "success", steps: steps("success") }, { name: "linux", conclusion: "success", steps: steps("success", { "leak check": "success" }) }],
  };
  const L = buildLedger("pr.yml", runs, jobs, { 104: log, 102: "windows\t\t2026-12-17T00:52:00Z FAIL pty: resize reaches PTY (stty size) — 24 80\n" });
  const row = (os: string, name: string) => L.rows.find((r) => r.os === os && r.name === name);
  const pty = row("windows", "pty: resize reaches PTY (stty size)"), i6 = row("windows", "update: I6: a copy staged after a finished update is offered and applied");
  check("ledger: per system and check — runs, rate over the runs whose selftest ran, first and last run, branches",
    pty?.count === 2 && pty.ran === 3 && Math.abs(pty.rate - 2 / 3) < 1e-9 && pty.first === 102 && pty.last === 104 && pty.branches.main === 1 && pty.branches["feat/a"] === 1 && i6?.count === 1 && L.systems.windows.ranSelftest === 3 && L.systems.linux.ranSelftest === 3,
    JSON.stringify([pty, i6, L.systems]));
  const leak = row("linux", "leak check"), cancelled = row("windows", "cancelled");
  check("ledger: a failed step other than the selftest, and a cancelled job, are rows of their own (no FAIL line); a run's conclusions are counted",
    leak?.kind === "step" && leak.count === 1 && leak.ran === 2 && cancelled?.kind === "nofail" && cancelled.count === 1 && L.conclusions.failure === 2 && L.conclusions.cancelled === 1 && L.conclusions.success === 1, JSON.stringify([leak, cancelled, L.conclusions]));
  const noLog = buildLedger("pr.yml", [runs[0]], { 104: jobs[104] }, {});
  check("ledger: a failed selftest whose log holds no FAIL line is counted as that, not dropped", noLog.rows.some((r) => r.os === "windows" && r.kind === "nofail" && /no FAIL line/.test(r.name)), JSON.stringify(noLog.rows));
  const table = formatLedger(L, 1);
  check("ledger: the table names each system, its counts, at most --top checks, then its steps and no-FAIL rows",
    /^ci-ledger: pr\.yml, last 4 completed runs \(2026-12-16 … 2026-12-19\)/.test(table) && /windows: 4 jobs, selftest ran in 3, 2 failed, 1 cancelled/.test(table) && /\n {5}2 {2}66\.7% {2}102 .*pty: resize reaches PTY/.test(table) && /… 2 more failed check/.test(table) && /\[step\] leak check/.test(table) && /\[no FAIL line\] cancelled/.test(table), table);
  const bad = [[], ["-n"], ["-n", "0"], ["-n", "1001"], ["-n", "x"], ["--top", "-1"], ["--frobnicate"], ["--branch"]].map((a) => [a.join(" "), parseArgs(a)] as const);
  check("ledger: every unknown argument, an option without its value and a count out of range are refused by name (no default taken instead)",
    typeof bad[0][1] === "object" && bad.slice(1).every(([, r]) => typeof r === "string") && /-n needs a value/.test(String(bad[1][1])) && /unknown argument "--frobnicate"/.test(String(bad[6][1])), JSON.stringify(bad));
  const cache = join(base, "cache"); require("node:fs").mkdirSync(cache);
  const now = Date.now();
  for (const [n, size, ageDays] of [["old.log.gz", 10, 40], ["a.log.gz", 400, 3], ["b.log.gz", 400, 2], ["c.jobs.json", 400, 1]] as const) { const f = join(cache, n); writeFileSync(f, "x".repeat(size)); utimesSync(f, (now - ageDays * 864e5) / 1000, (now - ageDays * 864e5) / 1000); }
  trimCache(cache, 900, now);
  check("ledger: the cache drops entries older than 30 days, then the oldest until it fits its cap", JSON.stringify(readdirSync(cache).sort()) === JSON.stringify(["b.log.gz", "c.jobs.json"]), readdirSync(cache).join(","));

  // ---- the bounded copy of a temp folder ----
  const src = join(base, "src"), mk = (rel: string, n: number) => { const f = join(src, ...rel.split("/")); require("node:fs").mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, "x".repeat(n)); };
  mk("srv/logs/server.log", 300); mk("big.bin", 2000); mk("a/b/small.txt", 100); mk("a/huge.log", 5000); mk("big.json", 2000); mk("copy/PROGRAM.files", 5); mk("copy/server/main.json", 5); mk("copy/PERSONAL/update/swap.log", 20); mk("copy/PERSONAL/update/staging/x.json", 5); mk("srv/update/journal.json", 50);
  const k = keepTree(src, join(base, "kept"), { cap: 1000, fileCap: 4000 }), kept = (r: string) => existsSync(join(base, "kept", ...r.split("/")));
  const note = readFileSync(join(base, "kept", "KEPT.txt"), "utf8");
  check("keep-tree: logs and records only, the smallest first, within the cap; of a program copy only its own records; what is left out is listed in KEPT.txt",
    kept("srv/logs/server.log") && kept("srv/update/journal.json") && kept("a/b/small.txt") && kept("copy/PERSONAL/update/swap.log") && !kept("copy/server/main.json") && !kept("copy/PERSONAL/update/staging/x.json") && !kept("big.bin") && !kept("a/huge.log") && k.bytes === 470 && /a\/huge\.log \(5000 bytes: over the 4000-byte file cap\)/.test(note) && /big\.json \(2000 bytes: over the 1000-byte cap\)/.test(note) && /copy\/ \(a program copy/.test(note) && /1 other file/.test(note), JSON.stringify(k) + " " + note);
  check("keep-tree: a folder that is gone gives nothing and does not throw", keepTree(join(base, "nothing-here"), join(base, "kept2")).files === 0);

  // ---- the repeat loop, on a stand-in selftest: iterations 2 and 4 fail ----
  const fake = join(base, "fake-selftest.ts"), count = join(base, "count.txt");
  writeFileSync(fake, `import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"; import { join } from "node:path";
const c = join(${JSON.stringify(base)}, "count.txt"), n = (existsSync(c) ? Number(readFileSync(c, "utf8")) : 0) + 1; writeFileSync(c, String(n));
writeFileSync(join(${JSON.stringify(base)}, "seen.txt"), process.argv.slice(2).join(" ") + " " + process.env.APAD_SELFTEST_TMP.length);
if (process.argv.includes("refuse")) { console.log("apad selftest: --only needs phase names from --list; unknown: refuse"); process.exit(2); }
console.log("ok   a: passes " + process.argv.slice(2).join(" "));
if (process.argv.includes("hang")) { // a hung run whose grandchild holds the output pipes
  const g = Bun.spawn([process.execPath, "-e", "await Bun.sleep(600000)"], { stdio: ["ignore", "inherit", "inherit"] });
  writeFileSync(join(${JSON.stringify(base)}, "hang-pids.txt"), process.pid + " " + g.pid); writeFileSync(join(process.env.APAD_SELFTEST_TMP, "hang.log"), "hung");
  console.log("FAIL hang: never ends"); await Bun.sleep(600000); }
if (n === 2 || n === 4) { writeFileSync(join(process.env.APAD_SELFTEST_TMP, "server.log"), "the server's log " + n); // the run's own temp folder
  const k = process.env.APAD_TEST_KEEP_DIR; mkdirSync(join(k, "update-test"), { recursive: true }); writeFileSync(join(k, "update-test", "swap.log"), "kept by the test itself");
  console.error("\\x1b[31;1mFAIL update: I6: planted — stage 400 " + n + "\\x1b[0m"); console.log("leak-check: FAIL — 1 finding(s) (staged)"); process.exit(1); }
`);
  const out = join(base, "rep"), lines: string[] = [];
  const ro = repeatArgs(["--only", "update", "-n", "5", "--out", out, "--selftest", fake]);
  const rc = typeof ro === "string" ? -1 : await repeat(ro, (l) => lines.push(l));
  const dirs = existsSync(out) ? readdirSync(out).sort() : [];
  check("repeat: all N iterations run past the first failure; `repeat: 2/5 failed`, exit 1; each failing iteration keeps its whole output and its kept files, a passing one nothing",
    rc === 1 && readFileSync(count, "utf8") === "5" && lines[lines.length - 1] === "repeat: 2/5 failed — --only update" && JSON.stringify(dirs) === JSON.stringify(["iter-02", "iter-04", "summary.txt"])
    && /FAIL update: I6: planted — stage 400 2/.test(readFileSync(join(out, "iter-02", "output.log"), "utf8")) && /--only update/.test(readFileSync(join(out, "iter-02", "output.log"), "utf8"))
    && readFileSync(join(out, "iter-04", "kept", "selftest-temp", "server.log"), "utf8") === "the server's log 4" && existsSync(join(out, "iter-04", "kept", "update-test", "swap.log")) && /iteration 2: FAIL \(exit 1, \d+ s\) — update: I6: planted$/m.test(readFileSync(join(out, "summary.txt"), "utf8")),
    JSON.stringify({ rc, dirs, lines }));
  rmSync(count, { force: true });
  const lr: string[] = [], rr = repeatArgs(["--only", "refuse", "-n", "3", "--out", join(base, "rep2"), "--selftest", fake]);
  const rc2 = typeof rr === "string" ? -1 : await repeat(rr, (l) => lr.push(l));
  check("repeat: a selection the selftest refuses stops at once with its words, exit 2 (not counted as runs)", rc2 === 2 && readFileSync(count, "utf8") === "1" && /refused the selection: apad selftest: --only needs phase names/.test(lr.join("\n")), JSON.stringify([rc2, lr]));
  { // a hung iteration whose grandchild holds the pipes: ended with its tree, counted, the loop goes on, no process left
    const lh: string[] = [], rh = repeatArgs(["--only", "hang", "-n", "1", "--iteration-s", "2", "--out", join(base, "rep3"), "--selftest", fake]);
    const th = Date.now(), hung = new OwnPids(), pidsNow = () => (existsSync(join(base, "hang-pids.txt")) ? readFileSync(join(base, "hang-pids.txt"), "utf8") : "").split(" ").map(Number).filter(Boolean), known = until(() => { const l = pidsNow(); for (const p of l) hung.add(p); return l.length === 2; }), rch = typeof rh === "string" ? -1 : await repeat(rh, (l) => lh.push(l)), secs = (Date.now() - th) / 1000;
    await known; const pids = pidsNow();
    const gone = await until(() => !hung.running().length);
    check("repeat: a hung iteration (its grandchild holding the output pipes) is ended with everything it started, counted as timed out, its temp folder kept; the loop finishes; no process left",
      rch === 1 && secs < CAP_MS / 1000 && pids.length === 2 && gone && /iteration 1: FAIL \(timed out after 2 s, \d+ s\) — hang: never ends/.test(lh.join("\n")) && lh[lh.length - 1] === "repeat: 1/1 failed — --only hang"
      && existsSync(join(base, "rep3", "iter-01", "kept", "selftest-temp", "hang.log")), JSON.stringify({ rch, secs, pids, gone, lh }));
    for (const p of pids) try { process.kill(p, "SIGKILL"); } catch {}
  }
  { // one budget per iteration: what its kept folder already holds counts against the cap
    const root = join(base, "kept-budget"); require("node:fs").mkdirSync(join(root, "update-test"), { recursive: true }); writeFileSync(join(root, "update-test", "a.log"), "x".repeat(600));
    const kb = keepTree(src, join(root, "selftest-temp"), { cap: 1000, fileCap: 4000, budgetRoot: root });
    check("keep-tree: copies into one iteration's kept folder share its one budget (600 bytes held, cap 1000: 170 bytes of records fit, a further 300-byte log does not)", kb.bytes === 170 && !existsSync(join(root, "selftest-temp", "srv", "logs", "server.log")), JSON.stringify(kb));
  }
  const rbad = [["-n", "0"], ["-n", "51"], ["-n"], ["--only", "a b"], ["--only", "x;rm"], ["--count", "3"], ["--cap-mb", "-1"], ["--only", ""], ["--temp-length", "5"]].map((a) => repeatArgs(a));
  { const lt: string[] = [], o = repeatArgs(["--only", "all", "-n", "1", "--temp-length", "120", "--out", join(base, "rep4"), "--selftest", fake]); writeFileSync(count, "4");
    const code = typeof o === "string" ? -1 : await repeat(o, (l) => lt.push(l)), seen = existsSync(join(base, "seen.txt")) ? readFileSync(join(base, "seen.txt"), "utf8") : "";
    check("repeat: --only all is the whole selftest (no --only passed on); --temp-length gives a temp path of that length", code === 0 && lt[lt.length - 1] === "repeat: 0/1 failed — the whole selftest, temp path of 120 characters" && seen === "-v 120", JSON.stringify([o, lt, seen])); }
  check("repeat: a count outside 1-50, an option without its value, a selection that is not phase names and an unknown argument are refused by name",
    rbad.every((r) => typeof r === "string") && /-n must be a whole number from 1 to 50/.test(String(rbad[0])) && /unknown argument "--count"/.test(String(rbad[5])), JSON.stringify(rbad));

  { // ---- a rerun saves the failure first (D126, RU4), with a stand-in for the GitHub CLI ----
    const dir = join(base, "reruns"), J = (o: object = {}) => ({ status: "completed", run_attempt: 2, jobs: [{ databaseId: 7, name: "linux", conclusion: "failure", steps: [] }, { databaseId: 8, name: "windows", conclusion: "success", steps: [] }], ...o });
    const KNOWN = "conclusion createdAt databaseId displayTitle event headBranch headSha jobs name number startedAt status updatedAt url workflowDatabaseId workflowName".split(" "); // the fields of `gh run view --json` in GitHub CLI 2.46.0: another one is refused
    const go = async (run: ReturnType<typeof J>, log: string | Error) => { const calls: string[] = []; let saved = false; try { const r = await rerunSaved(async (...a) => { calls.push(a.join(" ")); if (a[1] === "view") { const no = a[a.indexOf("--json") + 1].split(",").find((f) => !KNOWN.includes(f)); if (no) throw new Error(`Unknown JSON field: "${no}"`); return JSON.stringify({ jobs: run.jobs, status: run.status }); } if (/\/actions\/runs\/55$/.test(a[1])) return JSON.stringify({ id: 55, ...run }); if (a[0] === "api") { if (log instanceof Error && !(a[1] === "--allow-escape-sequences" && /escape/.test(log.message))) throw log; return log instanceof Error ? "\x1b[31mFAIL planted\x1b[0m\n" : log; } saved = existsSync(join(dir, "55-attempt-2.log")); return ""; }, "55", dir); return { calls, saved, r, why: "" }; } catch (e) { return { calls, saved, r: null, why: (e as Error).message }; } };
    const ok = await go(J(), "2026-01-01T00:00:00Z FAIL planted check\n"), text = ok.r ? readFileSync(ok.r.file, "utf8") : ""; rmSync(dir, { recursive: true, force: true });
    const no = [await go(J({ status: "in_progress" }), "x"), await go(J({ jobs: [] }), "x"), await go(J(), "\n"), await go(J(), new Error("HTTP 404"))];
    const coloured = await go(J(), new Error("the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway"));
    check("ledger --rerun: a GitHub CLI that refuses coloured output is asked again with its option, once", !!coloured.r && coloured.saved && coloured.calls.filter((c) => c.endsWith("/logs")).length === 2, JSON.stringify(coloured));
    check("ledger --rerun: the failed jobs' output is saved before the rerun, which names only them; a run still going, one without a failed job and one whose output is empty or cannot be had are not rerun",
      ok.saved && ok.calls[ok.calls.length - 1] === "run rerun 55 --failed" && text === "linux\t\t2026-01-01T00:00:00Z FAIL planted check\nlinux\t\t\n" && !ok.calls.some((c) => c.includes("/8/")) && no.every((n) => n.why && !n.calls.some((c) => c.startsWith("run rerun"))), JSON.stringify({ ok, text, no }));
    check("ledger --rerun takes one run id and nothing else", typeof parseArgs(["--rerun", "x"]) === "string" && typeof parseArgs(["--rerun", "5", "--json"]) === "string" && typeof parseArgs(["--rerun"]) === "string" && (parseArgs(["--rerun", "5"]) as any).rerun === "5");
  }

  { // ---- GitHub's green before main (tools/hosted-first.ts, D126): a stand-in for the GitHub CLI, a real bare repository ----
    const dir = join(base, "hosted"), bare = join(dir, "origin.git"), work = join(dir, "work"), T = (...a: string[]) => testGit(["-C", work, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", ...a]);
    mkdirSync(dir); testGit(["init", "-q", "--bare", "-b", "main", bare]); testGit(["init", "-q", "-b", "main", work]); writeFileSync(join(work, "a.txt"), "a\n"); T("add", "-A"); T("commit", "-qm", "one"); T("remote", "add", "origin", bare); T("push", "-q", "origin", "main");
    T("switch", "-qc", "topic"); writeFileSync(join(work, "a.txt"), "b\n"); T("commit", "-qam", "two");
    const sha = T("rev-parse", "HEAD").out, tree = T("rev-parse", "HEAD^{tree}").out, main = T("rev-parse", "main").out, mainTree = T("rev-parse", "main^{tree}").out, own = `land/${sha.slice(0, 12)}`, old = `land/${main.slice(0, 12)}`, merge = "c".repeat(40);
    const heads = () => testGit(["-C", bare, "for-each-ref", "--format=%(refname:short) %(objectname)"]).out.split("\n");
    const t0 = Date.now() - 3600_000, at = (s: number) => new Date(t0 + s * 1000).toISOString(), here = { full_name: "o/r" }, fork = { full_name: "someone/r" }; // run <id> was made <id> seconds after t0, an hour ago
    const run = (id: number, o: object = {}) => ({ id, event: "push", repository: here, head_repository: here, created_at: at(id), run_started_at: at(id), head_branch: "main", head_sha: main, head_commit: { tree_id: mainTree }, status: "completed", conclusion: "success", html_url: `https://example.invalid/${id}`, ...o });
    const mine = (o: object = {}) => run(900, { head_branch: own, head_sha: sha, head_commit: { tree_id: tree }, status: "in_progress", conclusion: null, ...o }), pull = (o: object = {}) => run(50, { event: "pull_request", head_branch: "other", head_commit: { tree_id: tree }, ...o });
    const job = (name: string, conclusion = "") => ({ databaseId: name.length, name, conclusion, steps: [...(conclusion === "skipped" ? [] : [{ name: "Run actions/checkout@v7", conclusion: "success" }]), ...(conclusion === "failure" ? [{ name: "its step", conclusion }] : [])] });
    const both = [{ databaseId: 1, name: "due", conclusion: "success", steps: [] }, job("linux (1/3)", "success"), job("windows (1/7)", "success"), job("windows real-claude", "skipped"), job("linux program-intact", "skipped")];
    const going = { status: "in_progress", conclusion: "", jobs: [job("linux"), job("uicheck")] }, green = { status: "completed", conclusion: "success", jobs: both }, red = { ...going, jobs: [job("linux"), job("uicheck", "failure")] };
    const these = (id: number, conclusion = "success", o: object = {}) => run(id, { head_commit: { tree_id: tree }, conclusion, ...o });
    const live = (o: object = {}) => pull({ id: 60, html_url: "https://example.invalid/60", head_branch: "topic", head_sha: sha, status: "in_progress", conclusion: null, ...o });
    type Case = { runs?: any[]; starts?: boolean; views?: (object | "down")[]; log?: string; merged?: string; down?: string; left?: string[]; dirty?: boolean; stopAt?: number; /** the last push of a left branch: seconds after t0 */ pushed?: number; theirs?: boolean; message?: string; origin?: string; pushTo?: string;
      /** the jobs of a run other than the landing's own */ jobs?: Record<number, any[]>; /** what run 60 answers, look by look, the first one also when the list of runs is gone through */ sixty?: object[]; /** a result of a whole run here, its time in seconds after t0 */ local?: ["pass" | "fail", number]; /** HEAD's code is main's; only this differs */ docs?: "words" | "pointer" | "roles" };
    const go = async (c: Case) => {
      const said: string[] = [], runs: any[] = [...(c.runs ?? [])], views = [...(c.views ?? [])], sixty = c.sixty ? [c.sixty[0], ...c.sixty] : [], stop = new AbortController(); let slept = 0, looks = 0, pushes = 0, late = 0, asked = 0, seen = false;
      const key = codeKey(work, tree); rmSync(storeOf(work), { recursive: true, force: true }); if (c.local) { mkdirSync(storeOf(work)); writeFileSync(join(storeOf(work), `${key}.json`), seal(key, { result: c.local[0], tree, at: at(c.local[1]), failed: ["planted"], log: null })); }
      if (c.docs) { T("switch", "-qc", "docs", "main"); if (c.docs === "pointer") T("update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},agentic-pipeline-playbook`); else { const f = join(work, ...(c.docs === "roles" ? [".claude", "agents", "a.md"] : ["docs", "a.md"])); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, "words\n"); T("add", "-A"); } T("commit", "-qm", "docs: a"); if (c.docs === "pointer") mkdirSync(join(work, "agentic-pipeline-playbook"), { recursive: true }); }
      for (const l of c.left ?? []) T("push", "-q", "origin", `${l === own ? sha : main}:refs/heads/${l}`);
      if (c.dirty) writeFileSync(join(work, "a.txt"), "c\n");
      const gh = async (...a: string[]) => {
        asked++; if (c.down) throw new Error(c.down);
        const q = a[1] ?? ""; if (a[0] === "api" ? !q.startsWith("repos/o/r/") || !a.join(" ").endsWith(" --hostname github.com") : !a.join(" ").endsWith(" -R github.com/o/r")) throw new Error(`the repository is not named: ${a.join(" ")}`);
        if (/\/runs\?per_page=/.test(q)) return JSON.stringify({ workflow_runs: runs });
        if (/\/activity\?ref=refs\/heads\/land\//.test(q)) return JSON.stringify(c.pushed === undefined ? [] : [{ activity_type: "branch_creation", after: main, timestamp: at(c.pushed) }]);
        if (/\/runs\?head_sha=/.test(q)) { if ((c.theirs ? slept > 2 : pushes && late++) && c.starts !== false && !runs.some((r) => r.id === 900)) runs.unshift(mine()); return JSON.stringify({ workflow_runs: runs.filter((r) => q.includes(r.head_sha)) }); }
        if (/\/git\/commits\//.test(q)) return JSON.stringify({ tree: { sha: q.endsWith(merge) ? c.merged : "" } });
        if (/\/jobs\/\d+\/logs$/.test(q)) return c.log ?? `2027-01-01T00:00:00Z [command]git fetch origin +${merge}:refs/remotes/pull/7/merge\n`;
        if (a[0] === "run" && a[2] === "60" && sixty.length) return JSON.stringify(sixty.length > 1 ? sixty.shift() : sixty[0]);
        if (a[0] === "run" && a[2] !== "900") return JSON.stringify(c.jobs?.[Number(a[2])] ? { ...green, jobs: c.jobs[Number(a[2])] } : runs.find((r) => String(r.id) === a[2])?.conclusion === "failure" ? { jobs: [job("uicheck", "failure")] } : green);
        if (++looks > 100) stop.abort(); seen ||= heads().some((h) => h === `${own} ${sha}`); const v = views.length > 1 ? views.shift()! : views[0]; if (v === "down") throw new Error("error connecting to api.github.com"); return JSON.stringify(v);
      };
      const git = (...a: string[]) => { if (a[0] === "remote") return { code: 0, out: (a.includes("--push") && c.pushTo) || (c.origin ?? "https://github.com/o/r.git"), err: "" }; if (a[0] === "log" && c.message) return { code: 0, out: c.message, err: "" }; const was = heads().join(), r = T(...a); if (a[0] === "push" && !a.includes("--delete") && heads().join() !== was) pushes++; /* one that moves nothing starts no run */ return { code: r.code, out: r.toJSON().out, err: r.err }; };
      const code = await hostedFirst({ dir: work, gh, git, say: (l) => said.push(l), stop: stop.signal, sleep: async () => { if (++slept === (c.stopAt ?? 300)) stop.abort(); } });
      const land = heads().filter((h) => h.startsWith("land/")).map((h) => h.split(" ")[0]), mainThere = heads().includes(`main ${main}`);
      if (c.dirty) T("checkout", "-q", "a.txt"); for (const l of land) T("push", "-q", "origin", "--delete", l);
      const kept = resultFor(work, tree), proof = existsSync(join(storeOf(work), "green")) || existsSync(join(work, ".git", "apad-green")); if (c.docs) { T("switch", "-q", "topic"); T("branch", "-qD", "docs"); rmSync(join(work, "agentic-pipeline-playbook"), { recursive: true, force: true }); }
      return { kept, proof, code, said: said.join("\n"), last: said[said.length - 1], land, mainThere, pushes, looks, slept, seen, asked };
    };
    const FAILS = "2027-01-01T00:00:00Z ok   a\n2027-01-01T00:00:00Z FAIL panel: opens — 1 of 2\n", CANNOT = "gh api: To get started with GitHub CLI, please run:  gh auth login\nmore";
    const table: [string, Case, code: number, last: RegExp, pushes: number, more?: (r: Awaited<ReturnType<typeof go>>) => boolean][] = [
      ["green", { views: [going, going, green] }, 0, /^hosted-first: OK — pr\.yml is green on .*\/900$/, 1, (r) => r.seen && r.looks === 3],
      ["red: ends at the first red job, the others still going, with its failed checks", { views: [going, red], log: FAILS }, 1, /^hosted-first: FAIL — uicheck: .*\/900$/, 1, (r) => r.said.includes("\nFAIL uicheck: panel: opens\n") && r.looks === 2],
      ["red without a FAIL line: the step and the end of its output", { views: [red], log: "2027-01-01T00:00:00Z boom\n" }, 1, /FAIL — uicheck/, 1, (r) => r.said.includes("FAIL uicheck: its step; the end of its output:\n  boom")],
      ["red before any job", { views: [{ status: "completed", conclusion: "startup_failure", jobs: [] }] }, 1, /FAIL — startup_failure/, 1],
      ["never started", { starts: false }, 2, /ERROR — pr\.yml did not start on land\/\w+ within a minute$/, 1, (r) => r.slept === 12],
      ["cut off: cancelled", { views: [going, { ...going, status: "completed", conclusion: "cancelled", jobs: [job("linux", "success"), job("uicheck", "cancelled"), job("windows (1/7)", "cancelled")] }] }, 2, /ERROR — the run was cut off \(cancelled: uicheck, windows \(1\/7\)\): .*\/900$/, 1],
      ["cut off: the connection is lost for good", { views: [going, "down"] }, 2, /ERROR — the connection to GitHub was lost: error connecting/, 1, (r) => r.looks === 21],
      ["the connection is lost for a moment", { views: [going, "down", "down", green] }, 0, /OK/, 1],
      ["cut off: told to end", { views: [going], stopAt: 3 }, 2, /ERROR — stopped from outside$/, 1],
      ["already green: a push of the same files", { runs: [run(40, { head_commit: { tree_id: tree } })] }, 0, /OK — already green on these files \(push, main\): .*\/40$/, 0],
      ["already green: a pull request whose merge is these files", { runs: [pull()], merged: tree }, 0, /already green on these files \(pull_request, other\)/, 0],
      ["already green: this branch's pull request, merged with a newer main", { runs: [pull({ head_branch: "topic", head_commit: { tree_id: "d".repeat(40) } })], merged: tree }, 0, /already green/, 0],
      ["a pull request with these files whose merge is another tree", { runs: [pull()], merged: mainTree, views: [red], log: FAILS }, 1, /FAIL/, 1],
      ["a pull request whose merge cannot be read", { runs: [pull()], log: "nothing", views: [red] }, 1, /FAIL/, 1],
      ["another tree is green", { runs: [run(41)], views: [red], log: FAILS }, 1, /FAIL/, 1],
      ["red before, landed again: the old run is not taken", { runs: [mine({ id: 800, html_url: "https://example.invalid/800", status: "completed", conclusion: "failure" })], views: [green] }, 0, /OK .*\/900$/, 1],
      ["no sign-in", { down: CANNOT }, 2, /ERROR — gh api: To get started with GitHub CLI, please run: {2}gh auth login$/, 0, (r) => r.said === r.last],
      ["uncommitted files", { dirty: true }, 2, /ERROR — uncommitted: M a\.txt/, 0],
      ["a killed run's branches: this commit's run still goes on and is waited for", { left: [own], runs: [mine()], views: [green] }, 0, /OK .*\/900$/, 0],
      ["a killed run's branches: this commit's never started", { left: [own], views: [green] }, 0, /OK .*\/900$/, 1, (r) => r.slept === 14 && r.seen],
      ["another computer lands this commit: its run is waited for, its branch neither deleted nor pushed again", { left: [own], theirs: true, views: [green] }, 0, /OK .*\/900$/, 0, (r) => r.seen],
      ["a killed run's branches: another commit's checks have ended", { left: [old], pushed: 29, runs: [run(30, { head_branch: old, conclusion: "failure" })], views: [green] }, 0, /OK/, 1],
      ["another landing's branch stays", { left: [old], runs: [run(30, { head_branch: old, status: "in_progress", conclusion: null })], views: [green] }, 0, /OK/, 1, (r) => r.land.join() === old],
      ["another landing's branch, just made anew after an ended run, stays", { left: [old], pushed: 31, runs: [run(30, { head_branch: old, conclusion: "failure" })], views: [green] }, 0, /OK/, 1, (r) => r.land.join() === old],
      ["an old branch that never got a run goes", { left: [old], pushed: -2 * 86400, views: [green] }, 0, /OK/, 1],
      ["a fresh branch without a run stays", { left: [old], pushed: 3000, views: [green] }, 0, /OK/, 1, (r) => r.land.join() === old],
      ["a branch without a run whose push GitHub does not tell stays", { left: [old], views: [green] }, 0, /OK/, 1, (r) => r.land.join() === old],
      ["a branch land/<another form> stays, whatever its age", { left: ["land/by-hand"], pushed: -2 * 86400, runs: [run(30, { head_branch: "land/by-hand" })], views: [green] }, 0, /OK/, 1, (r) => r.land.join() === "land/by-hand"],
      ["a fork's green pull request with these files does not count", { runs: [pull({ head_repository: fork })], merged: tree, views: [green] }, 0, /\/900$/, 1],
      ["a green pull request of an unknown repository does not count", { runs: [pull({ head_repository: null })], merged: tree, views: [green] }, 0, /\/900$/, 1],
      ["these files: green, later red", { runs: [these(42, "failure"), these(41)], views: [green] }, 0, /\/900$/, 1],
      ["these files: red, later green", { runs: [these(42), these(41, "failure")] }, 0, /already green .*\/42$/, 0],
      ["these files: green, later cancelled", { runs: [these(42, "cancelled"), these(41)] }, 0, /already green .*\/41$/, 0],
      ["these files: a red run made green by a rerun after another red one", { runs: [these(42, "failure"), these(41, "success", { run_started_at: at(43), run_attempt: 2 })] }, 0, /already green .*\/41$/, 0],
      ["these files: green, later red in a pull request", { runs: [pull({ conclusion: "failure" }), these(41)], merged: tree, views: [green] }, 0, /\/900$/, 1],
      ["these files: green, later a red pull request whose merge cannot be read", { runs: [pull({ conclusion: "failure" }), these(41)], log: "nothing", views: [green] }, 0, /\/900$/, 1],
      ...["[skip ci]", "[ci skip]", "[no ci]", "[skip actions]", "[actions skip]", "skip-checks: true", "skip-checks:true"].map((m): typeof table[number] => [`a commit message with ${m}`, { message: m[0] === "[" ? `fix: a ${m}\n\nwhy` : `fix: a\n\nwhy\n\n\n${m}` }, 2, /ERROR — the commit's message holds "[^"]+", so GitHub starts no checks for it: take it out$/, 0, (r) => r.said === r.last && r.last.includes(`"${m}"`)]),
      ["a commit message that only speaks of the trailer", { message: "fix: a\n\nskip-checks: true\n\nis refused", views: [green] }, 0, /OK/, 1],
      // what the commit gate finds then: green only for a green run of these files, dated by its start
      ["a landing's green is the code's result, without a green record", { views: [green] }, 0, /\/900$/, 1, (r) => r.kept?.result === "pass" && r.kept.hosted === "https://example.invalid/900" && r.kept.at === at(900)],
      ["a run started by hand, and the night's, count", { runs: [these(42, "success", { event: "schedule" }), these(41, "failure", { event: "workflow_dispatch" })] }, 0, /already green on these files \(schedule, main\)/, 0, (r) => r.kept?.result === "pass"],
      ["a run whose jobs were all skipped decides nothing", { runs: [these(42, "success", { event: "schedule" }), these(41)], jobs: { 42: both.map((j) => ({ ...j, conclusion: "skipped" })) } }, 0, /already green .*\/41$/, 0],
      ["a green run without the selftest on one system is no proof", { runs: [these(42)], jobs: { 42: [job("linux (1/3)", "success")] }, views: [{ ...green, jobs: both.map((j) => j.name === "windows (1/7)" ? { ...j, conclusion: "skipped" } : j) }] }, 2, /ERROR — the run is green, but this did not run in it: windows \(1\/7\): .*\/900$/, 1, (r) => r.kept === null],
      ["red is the code's result too", { views: [red], log: FAILS }, 1, /FAIL/, 1, (r) => r.kept?.result === "fail" && r.kept.failed.join() === "uicheck"],
      ["a cut off run leaves no result", { views: [{ ...going, status: "completed", conclusion: "cancelled" }] }, 2, /cut off/, 1, (r) => r.kept === null],
      ["the whole selftest failed here after the green run", { runs: [these(41)], local: ["fail", 50] }, 1, /^hosted-first: FAIL — the whole selftest failed here on this code after GitHub's green run began \(planted\): mend it, let the selftest pass here, or, .*by hand \(`gh workflow run pr\.yml --ref topic`\): green, that later run counts\. The run: .*\/41$/, 0, (r) => r.kept?.result === "fail" && !r.kept.hosted],
      ["it failed here while the landing's run went on", { views: [green], local: ["fail", 950] }, 1, /FAIL — the whole selftest failed here/, 1, (r) => r.kept?.result === "fail"],
      ["it failed here before the green run", { runs: [these(41)], local: ["fail", 30] }, 0, /already green/, 0, (r) => r.kept?.result === "pass"],
      ["it passed here after the green run: that result stays", { runs: [these(41)], local: ["pass", 50] }, 0, /already green/, 0, (r) => r.kept?.result === "pass" && !r.kept.hosted],
      ["documents alone: no run is asked for, GitHub not either", { docs: "words" }, 0, /^hosted-first: OK — only documents differ from origin\/main/, 0, (r) => !r.asked && r.said === r.last && r.kept === null],
      ["only the playbook's version differs: the suites run it, so GitHub is asked", { docs: "pointer", down: CANNOT }, 2, /ERROR — gh api: To get started/, 0, (r) => r.asked > 0],
      ["only the role files made from the playbook differ: the same", { docs: "roles", down: CANNOT }, 2, /ERROR — gh api: To get started/, 0, (r) => r.asked > 0],
      ["these files: green, later one with a failed job, then cancelled", { runs: [these(42, "cancelled"), these(41)], jobs: { 42: [job("linux (1/3)", "cancelled"), job("uicheck", "failure")] }, views: [green] }, 0, /\/900$/, 1],
      ["these files: green, later one that goes on with a failed job", { runs: [these(42, "", { status: "in_progress", conclusion: null }), these(41)], jobs: { 42: [job("linux (1/3)"), job("uicheck", "failure")] }, views: [green] }, 0, /\/900$/, 1],
      ["these files: green, later one that goes on, nothing failed", { runs: [these(42, "", { status: "in_progress", conclusion: null }), these(41)], jobs: { 42: [job("linux (1/3)")] } }, 0, /already green .*\/41$/, 0],
      ["these files: green, a later red one is being rerun: that is waited for", { runs: [these(60, "", { status: "in_progress", conclusion: null, run_attempt: 2 }), these(41)], sixty: [going, green] }, 0, /OK — pr\.yml is green on .*\/60$/, 0],
      ["these files: green, the rerun of a later red one was cancelled", { runs: [these(42, "cancelled", { run_attempt: 2 }), these(41)], views: [green] }, 0, /\/900$/, 1],
      ["these files: it failed here, and a run started by hand after that is green", { runs: [these(51, "success", { event: "workflow_dispatch", head_branch: "topic" }), these(41)], local: ["fail", 50] }, 0, /already green on these files \(workflow_dispatch, topic\)/, 0],
      ["this commit's pull request run goes on: it is waited for", { runs: [live()], sixty: [going, green, green], merged: tree }, 0, /OK — pr\.yml is green on .*\/60$/, 0, (r) => r.kept?.hosted === "https://example.invalid/60"],
      ["it ends red", { runs: [live()], sixty: [red], merged: tree, log: `2027-01-01T00:00:00Z +${merge}:refs/remotes/pull/7/merge\n${FAILS}` }, 1, /FAIL — uicheck: .*\/60$/, 0, (r) => r.kept?.result === "fail"],
      ["its merge is another tree: seen at its first ended job, and a run of its own is started", { runs: [live()], sixty: [going, { ...going, jobs: [job("linux", "success"), job("uicheck")] }], merged: mainTree, views: [green] }, 0, /\/900$/, 1, (r) => r.slept === 3],
      ["it is red, and its merge cannot be read", { runs: [live()], sixty: [red], log: "nothing", views: [green] }, 0, /\/900$/, 1],
      ["it is cut off by a newer push", { runs: [live()], sixty: [going, { ...going, status: "completed", conclusion: "cancelled", jobs: both }], merged: tree, views: [green] }, 0, /\/900$/, 1],
      ["a fork's pull request run of this commit is not waited for", { runs: [live({ head_repository: fork })], sixty: [green], merged: tree, views: [green] }, 0, /\/900$/, 1],
      ["origin is not on GitHub", { origin: "https://u:pw@example.invalid/o/r.git" }, 2, /ERROR — origin is not one repository on GitHub: its checks cannot be asked for$/, 0, (r) => r.said === r.last && !r.asked],
      ["origin is pushed to another repository", { pushTo: "git@github.com:someone/r.git" }, 2, /ERROR — origin is not one repository on GitHub/, 0, (r) => !r.asked],
    ];
    const off: string[] = [];
    for (const [name, c, code, last, pushes, more] of table) { const r = await go(c); if (r.code !== code || !last.test(r.last ?? "") || r.pushes !== pushes || r.proof || (r.code === 0 && !c.docs && r.kept?.result !== "pass") || (r.code !== 0 && r.kept?.result === "pass") || !r.mainThere || r.land.includes(own) || (!more && r.land.length) || (more && !more(r))) off.push(`${name}: ${JSON.stringify(r)}`); }
    check("hosted-first: green, red, never started, cut off, already green (a push, a pull request), another tree, no sign-in, what a killed run left: each its verdict and exit code; its branch is gone and main untouched each time; a fork, a later red run, another computer, a skip mark, another origin; the code's result is a pass only after OK, never beside a newer failure here, and never with a green record; documents alone ask nothing, another playbook version or role file does; a failed job counts also in a run that was cancelled or goes on, and a rerun is waited for; a running pull request of this commit is waited for", table.length === 71 && !off.length, off.join(" | "));
    const wf = readFileSync(join(APAD_DIR, ".github", "workflows", "pr.yml"), "utf8"); check("hosted-first: pr.yml starts on the branches it makes and not on a push to main; at night and by hand it is the whole run", /^on:\n {2}pull_request:\n {2}push:\n {4}branches: \["land\/\*\*"\]\n {2}schedule:\n {4}- cron: "[^"]+"\n {2}workflow_dispatch:\n\w/m.test(wf.replace(/\r\n/g, "\n")));
    { // every job hangs on `due`; the two of the whole run alone are those unproved() lets a landing leave out
      const parts = wf.replace(/\r\n/g, "\n").split(/^jobs:\n/m)[1].split(/^ {2}(?=[\w-]+:)/m).slice(1).map((t) => ({ id: t.match(/^[\w-]+/)![0], name: t.match(/^ {4}name: (.+)$/m)?.[1] ?? "", on: t.match(/^ {4}if: needs\.due\.outputs\.(\w+) == 'true'$/m)?.[1] ?? "", needs: t.match(/^ {4}needs: (.+)$/m)?.[1] ?? "", text: t }));
      const whole = parts.filter((x) => x.on === "whole").map((x) => x.name).sort(), other = parts.filter((x) => x.on !== "whole" && !(x.on === "run" && x.needs === "due")).map((x) => `${x.id}<${x.needs}`);
      check("pr.yml: every job runs in every run, but the two that unproved() names for the whole run alone", whole.join() === [...WHOLE_ONLY].sort().join() && other.join() === "ui-coverage<ui-tour,due<" && parts.every((x) => x.on !== "whole" || x.needs === "due"), JSON.stringify(parts.map(({ text: _, ...x }) => x)));
      const lacks = (step: RegExp, free: string[]) => parts.filter((x) => step.test(x.text) === free.includes(x.id)).map((x) => x.id);
      const noPb = lacks(/^ {8}run: for n in 1 2 3; do git submodule update --init --quiet && exit 0; /m, ["ui-coverage", "due"]), dirt = lacks(/^ {6}- name: checkout untouched .*\n {8}if: always\(\)\n(?: {8}shell: pwsh\n)? {8}run: \|\n {10}(?:o="\$\(|\$o = )git status --porcelain --ignored --untracked-files=all/m, ["ui-tour", "ui-coverage", "due"]);
      check("pr.yml: every job that runs the suites fetches the playbook at the commit the branch points at, so none runs on the stand-in; the selftests, uicheck, the launcher, program-intact, the Windows suites (windows-suites) and the real Claude Code end on an untouched checkout", parts.length === 10 && !noPb.length && !dirt.length, JSON.stringify({ noPb, dirt }));
      if (process.platform !== "win32") { // the step that decides, with a stand-in for `gh`: only a green answer at night leaves all out
        const sh = wf.split("        id: due\n")[1].split("        run: |\n")[1].replace(/^ {10}/gm, ""), bin = join(dir, "bin"); mkdirSync(bin); writeFileSync(join(dir, "due.sh"), sh);
        const due = (event: string, gh: string) => { writeFileSync(join(bin, "gh"), `#!/bin/sh\n${gh}\n`, { mode: 0o755 }); const out = join(dir, "out"); writeFileSync(out, ""); const r = Bun.spawnSync(["bash", "-eo", "pipefail", join(dir, "due.sh")], { env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_EVENT_NAME: event, GITHUB_SHA: sha, GITHUB_RUN_ID: "90", GITHUB_REPOSITORY: "o/r", GITHUB_OUTPUT: out }, stdout: "pipe", stderr: "pipe" }); return `${r.exitCode} ${readFileSync(out, "utf8").trim().split("\n").join(" ")}`; };
        const got = [due("push", "echo success"), due("pull_request", "echo success"), due("workflow_dispatch", "echo success"), due("schedule", "echo success"), due("schedule", "echo failure"), due("schedule", "echo"), due("schedule", "echo cancelled"), due("schedule", "echo success; exit 1")];
        check("pr.yml: a landing and a pull request run all but the whole run's jobs; by hand everything runs; at night too, unless this commit's newest whole run is green, a cancelled one is not (no answer = everything)", got.join("|") === ["0 run=true whole=false", "0 run=true whole=false", "0 run=true whole=true", "0 run=false whole=false", "0 run=true whole=true", "0 run=true whole=true", "0 run=true whole=true", "0 run=true whole=true"].join("|") && !/select\([^\n]*cancelled/.test(sh), got.join(" | "));
        // the step's own question, put to a list of runs as GitHub gives it
        if (!Bun.which("jq")) console.log("ci-tools-test: not run here (no jq): which run the night's first job asks for");
        else {
          const R = (id: number, status: string, conclusion: string | null, event = "schedule") => ({ id, status, conclusion, event, run_started_at: `2027-01-01T00:${id}:00Z` }), self = R(90, "in_progress", null), list = join(dir, "runs.json");
          const night = (...runs: object[]) => { writeFileSync(list, JSON.stringify({ workflow_runs: [self, ...runs] })); return due("schedule", `while [ "$1" != --jq ]; do shift; done\nexec jq -r "$2" '${list}'`); }, all = "0 run=true whole=true", none = "0 run=false whole=false";
          const asked = { green: night(R(10, "completed", "success")), alone: night(), "one that goes on hides no green one": night(R(20, "in_progress", null, "workflow_dispatch"), R(10, "completed", "success")), queued: night(R(20, "queued", null, "workflow_dispatch"), R(10, "completed", "success")), red: night(R(20, "completed", "failure"), R(10, "completed", "success")), "green again": night(R(10, "completed", "failure"), R(20, "completed", "success")), "a landing's": night(R(20, "in_progress", null, "push"), R(10, "completed", "success")) };
          check("pr.yml: the night leaves itself out and asks the newest other whole run of its commit: one that has not ended means everything runs, also over an older green one", Object.values(asked).join("|") === [none, all, all, all, all, none, none].join("|"), JSON.stringify(asked));
        }
      }
    }
    check("hosted-first: on such a branch pr.yml's leak check covers every commit main lacks", /\n +case "\$GITHUB_REF" in refs\/heads\/main\) BASE="\$\{GITHUB_SHA\}~1" ;; esac\n +bun tools\/leak-check\.ts -v --tracked --range "\$\{BASE:-origin\/main\}\.\.\$\{GITHUB_SHA\}"\n/.test(wf.replace(/\r\n/g, "\n")));
    const yes = ["https://github.com/o/r", "https://github.com/o/r.git", "https://u:pw@github.com/o/r.git/", "git@github.com:o/r.git", "ssh://git@github.com/o/r.git", "ssh://git@ssh.github.com:443/o/r.git"], not = ["https://example.invalid/o/r", "https://github.com.example.invalid/o/r", "https://example.invalid/github.com/o/r", "git@example.invalid:o/r.git", "/srv/github.com/o/r", "https://github.com/o", ""];
    check("hosted-first: owner and repository are read from each form of a GitHub address, and from no other", yes.every((u) => githubRepo(u) === "o/r") && not.every((u) => !githubRepo(u)), JSON.stringify([yes.map(githubRepo), not.map(githubRepo)]));
    const hangs = join(base, "gh-hangs.ts"); writeFileSync(hangs, "setInterval(() => {}, 1000);\n"); let why = "";
    void ghCli(undefined, { cmd: [process.execPath, hangs], ms: 1000 })("api", "x").then(() => { why = "an answer"; }, (e) => { why = e.message; });
    check("the GitHub CLI without an answer is ended after its limit, and that is a failed call", await until(() => !!why) && why === "gh api x: no answer within 1 s, ended" && await until(() => !programsNaming(hangs).length), why); await endLeftPrograms(hangs, async (f) => f());
  }

  // ---- a test tool's server: started and awaited in one place ----
  const tools = Object.fromEntries(readdirSync(join(APAD_DIR, "tools")).filter((n) => n.endsWith(".ts")).map((n) => [n, readFileSync(join(APAD_DIR, "tools", n), "utf8")])), hand = handMadeServerStarts(tools);
  const SP = "spawn", planted = handMadeServerStarts({ "x.ts": `a;\nconst p = Bun.${SP}([process.execPath, join(D, "server", "main.ts"), "--state", st], {});`, "y.ts": `${SP}Sync([bun, join(D, "server/main.ts")])`, "test-server.ts": `Bun.${SP}([b, "main.ts"])` });
  check("test server: every test tool starts server/main.ts through startTestServer (an address is there, or a named error), none by hand", hand.length === 0 && JSON.stringify(planted) === JSON.stringify(["x.ts:2", "y.ts:1"]), JSON.stringify([hand, planted]));
  const again = (files: Record<string, string>) => Object.entries(files).filter(([n, src]) => n !== "ui-shot.ts" && /location\s*\.\s*reload\s*\(|["']Page\.reload["']/.test(src)).map(([n]) => n), RE = "reload()";
  check("test pages: a page is loaded anew through Page.reload (tools/ui-shot.ts), which never takes the old page for the new one", !again(tools).length && JSON.stringify(again({ "x.ts": `ev("location.${RE}")`, "ui-shot.ts": `location.${RE}` })) === '["x.ts"]', JSON.stringify(again(tools)));
  // D128: a wait of its own with a short limit is red on a slow computer, and one by a process number alone waits for whoever has that number now
  const decides = Object.entries({ ...tools, "selftest.ts": readFileSync(join(APAD_DIR, "server", "selftest.ts"), "utf8") }).filter(([n]) => /^(.*-test|ui-check.*|selftest)\.ts$/.test(n) && !/-real-test\.ts$|^real-/.test(n)), byTime = ownWaits(Object.fromEntries(decides));
  const W = "wait" + "Exit", FOR = "for (let i = 0; i <", RACE = "Promise." + "race";
  check("tests: what decides waits through tools/wait.ts, none with a short limit of its own or by a process number alone", !byTime.length && JSON.stringify(ownWaits({ "a-test.ts": `const g = await ${W}(p, 10000);\n${FOR} 50; i++) { if (ok()) break; await Bun.sleep(100); }\n${RACE}([p.exited.then(() => true), Bun.sleep(8000).then(() => false)]);\n${FOR} 900; i++) { if (ok()) break; await Bun.sleep(100); }\n${FOR} 10; i++) { try { rmSync(b); break; } catch { await Bun.sleep(300); } }\nawait ${RACE}([p.exited, Bun.sleep(6000)]); p.kill();` })) === '["a-test.ts:1","a-test.ts:2","a-test.ts:3"]', byTime.join(", "));
  // D128: a file is there before its text is, and a program just started shows the command line of the one that started it
  const atOnce = readsAtOnce(Object.fromEntries(decides)), THERE = "await until(() => " + "exists" + "Sync(";
  check("tests: a file another program writes is read through `written` (tools/wait.ts), not because it is there", !atOnce.length && JSON.stringify(readsAtOnce({ "a-test.ts": `${THERE}argv), 20_000);\nconst a = readFileSync(argv, "utf8");\n${THERE}join(d, "x")));\nconst n = 1;\nconst b = JSON.parse(read(join(d, "x")));\n${THERE}f) && readFileSync(f, "utf8").includes("z")); const c = readFileSync(f, "utf8");\n${THERE}g)); rmSync(g); one(); const e = read(g);\n${THERE.replace("exists", "!exists")}h)); const i = read(h);\n${THERE}k));` })) === '["a-test.ts:1","a-test.ts:3"]', atOnce.join(", "));
  { const f = join(base, "in-steps.json"), got = written(f, JSON.parse); for (const t of ["", '{"a":', '{"a":1}']) { writeFileSync(f, t); await Bun.sleep(200); } check("tests: a file written in steps is taken once it is whole", JSON.stringify(await got) === '{"a":1}', await got); }
  if (process.platform !== "win32") { // held before its exec: a shell, whose line does not name the program
    const go = join(base, "go-on"), prog = join(base, "own-line.ts"); writeFileSync(prog, "setTimeout(() => {}, 3600_000);");
    const p = Bun.spawn(["sh", "-c", 'while [ ! -e "$GO" ]; do sleep 0.05; done; exec "$BUN" "$PROG"'], { env: { ...process.env, GO: go, BUN: process.execPath, PROG: prog }, stdin: "ignore", stdout: "ignore", stderr: "ignore" }), now = () => !!commandLine(p.pid)?.includes("own-line.ts");
    let over = false; const own = showsOwnLine(p.pid, "own-line.ts").then((r) => { over = true; return r; }); await Bun.sleep(300); const early = [over, now()]; writeFileSync(go, ""); const late = [await own, now()]; p.kill("SIGKILL"); await p.exited;
    check("tests: a program just started is waited for until it shows its own command line", JSON.stringify([early, late]) === "[[false,false],[true,true]]", JSON.stringify([early, late]));
  }
  // ---- a folder in which a program works: deleted once that program lets go, and by no test in another way ----
  const byHand = heldDeletes({ ...Object.fromEntries(decides), "ui-tour.ts": tools["ui-tour.ts"], "api-sweep.ts": tools["api-sweep.ts"], ...Object.fromEntries(Object.entries(tools).filter(([n]) => /fixture|two-devices|-real-test/.test(n))) }), RM = "rm" + "Sync", MK = "mkdtemp" + "Sync", ALL = "{ recursive: true, force: true }";
  const seen = heldDeletes({ "a-test.ts": `const base = realpathSync.native(${MK}(join(tmpdir(), "x")));\n${RM}(base, ${ALL});\n${RM}(join(base, "plain"), ${ALL});\n${RM}(f, { recursive: true, max${"Retries"}: 10 });\nprocess.on("exit", () => { ${RM}(base, ${ALL}); });\n${RM}(f);`, "ui-check-x.ts": `${RM}(join(F.notesOf(garden), ".git"), ${ALL});\n${RM}(lock, { force: true });` });
  check("tests: a folder in which a program ran or runs is deleted by dropFolder (tools/suite.ts), which waits until that program lets go: a test's own whole folder, any folder in a page check, and nowhere by maxRetries, which Bun does not know", !byHand.length && JSON.stringify(seen) === '["a-test.ts:2","a-test.ts:4","ui-check-x.ts:1"]', JSON.stringify([byHand, seen]));
  { // Windows refuses by itself while a program works in the folder; elsewhere the stand-in for its refusal looks at the same program
    const WIN = process.platform === "win32", dir = join(base, "held folder"), start = async () => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "a.txt"), "a"); const p = Bun.spawn([process.execPath, "-e", "console.log('up'); process.stdin.on('end', () => process.exit(0)).resume()", dir], { cwd: dir, stdin: "pipe", stdout: "pipe", stderr: "ignore", windowsHide: true } as any) as any; await p.stdout.getReader().read(); return p; };
    const plain = (p: any) => { if (!WIN && p.exitCode === null) throw Object.assign(new Error("test: in use"), { code: "EBUSY" }); rmSync(dir, { recursive: true, force: true }); }, code = (f: () => void) => { try { f(); return ""; } catch (e) { return String((e as any).code); } };
    const p = await start(), refused = code(() => plain(p)); let tries = 0; await dropFolder(dir, { remove: () => { if (++tries === 3) p.stdin.end(); plain(p); } }); const gone = !existsSync(dir) && await p.exited === 0;
    const q = await start(), stays = await dropFolder(dir, { remove: () => plain(q), wait: async (f) => f() }).then(() => "", (e) => e.message as string), runs = q.exitCode === null; q.stdin.end(); await q.exited;
    let once = 0; const other = await dropFolder(dir, { remove: () => { once++; throw Object.assign(new Error("full"), { code: "ENOSPC" }); } }).then(() => "", (e) => e.message as string);
    check("dropFolder: a folder a program works in, which a plain delete refuses, goes once that program has ended; one that stays is left running and named with the folder; another error is not waited for", !!refused && tries > 3 && gone && stays.includes(dir) && stays.includes(`${q.pid}: `) && runs && other === "full" && once === 1, { refused, tries, gone, stays, runs, other, once }); await dropFolder(dir);
    const end = (last: string) => { const f = join(base, "end.ts"); writeFileSync(f, `import { endFolder } from ${JSON.stringify(join(import.meta.dir, "suite.ts"))};\ntry { ${last} } finally { await endFolder("x", async () => { throw new Error("is held"); }); }\nconsole.log("verdict"); process.exit(0);\n`); const e = Bun.spawnSync([process.execPath, f], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any); return [e.exitCode, `${e.stdout}${e.stderr}`] as const; }, whole = end(""), thrown = end('throw new Error("the real reason")');
    check("endFolder: a folder that stays at a test's end is a FAIL line of its own and ends the run red, after the verdict, and hides no error that ended the test", whole[0] === 1 && /FAIL .*is held/.test(whole[1]) && whole[1].includes("verdict") && thrown[0] !== 0 && /FAIL .*is held/.test(thrown[1]) && thrown[1].includes("the real reason"), [whole, thrown]);
  }
  // a comment put into the middle of a line takes the rest of it along: the page then lacks that step without a word
  const lost = (src: string) => src.split("\n").flatMap((l, i) => (/\/\/ .*\$\("[a-z0-9-]+"\)\.[a-zA-Z.]+(\(.*\)| = .*);/.test(l) ? [i + 1] : [])), web = readdirSync(join(APAD_DIR, "web")).filter((n) => n.endsWith(".js")).flatMap((n) => lost(readFileSync(join(APAD_DIR, "web", n), "utf8")).map((i) => `${n}:${i}`));
  check("the page's code: no comment holds a step that was meant to run", !web.length && lost('a = 1; // why $("x-y").hidden = b;\n$("x").hidden = b; // why\n// say $("x") = the box').join() === "1", web.join(", "));
  const A = join(base, "stand-in apad"); mkdirSync(join(A, "server"), { recursive: true });
  writeFileSync(join(A, "server", "main.ts"), `const st = process.argv[process.argv.indexOf("--state") + 1], how = process.env.HOW; console.log("how " + how);
if (how === "ends") { console.error("planted: cannot listen"); process.exit(4); }
if (how === "late") setTimeout(() => require("node:fs").writeFileSync(require("node:path").join(st, "url"), "http://127.0.0.1:9/?token=a%20b\\n"), 1500);
setTimeout(() => {}, 3600_000);`);
  const its = new OwnPids(), go = async (how: string, o: object = {}) => { const st = join(base, "st-" + how); mkdirSync(st, { recursive: true }); writeFileSync(join(st, "url"), "http://127.0.0.1:1/?token=old\n"); let pid = 0;
    try { const s = await startTestServer({ apad: A, config: "none", args: ["--port", "0"], state: st, env: { ...process.env, HOW: how }, onProc: (p) => { pid = p.pid; its.add(pid); }, ...o }); s.proc.kill("SIGKILL"); return { s, err: null as Error | null, pid }; } catch (e) { return { s: null, err: e as Error, pid }; } };
  const late = await go("late"), ends = await go("ends"), may = await go("ends", { mayEnd: true }), never = await go("never", { ms: 800 });
  const t1 = Date.now(), held = go("late", { ms: 4000 }); await Bun.sleep(50);
  { const url = join(base, "st-late", "url"); while (Date.now() - t1 < 5000 || !/a%20b/.test(readFileSync(url, "utf8"))) Bun.sleepSync(50); } // this process frozen for longer than the limit, and until the address is there
  const stalled = await held, left = !(await until(() => !its.running().length, 0, 50, "the stand-in servers have ended")); // by their marks: Windows gives a number out again soon
  check("test server: a late address is waited for (an earlier server's file is not taken for it); one that ends or never answers is a named error with its output, and is stopped; a stall of the test process itself does not use up the limit",
    late.s?.base === "http://127.0.0.1:9" && late.s.token === "a b" && ends.err instanceof TestServerError && /ended with code 4 .*planted: cannot listen/s.test(ends.err.message) && may.s?.up === false
    && never.err instanceof TestServerError && /gave no address in time /.test(never.err.message) && !left && stalled.s?.up === true,
    JSON.stringify([late.err?.message, late.s?.base, ends.err?.message, may.err?.message, never.err?.message, stalled.err?.message, { token: late.s?.token, mayEnd: may.s?.up, stalled: stalled.s?.up, left }]));
  // the port it would take: asked as a function, and of the stand-in, which listens on nothing
  { const conf = (n: string, t: string) => { const f = join(base, `port-${n}.md`); writeFileSync(f, t); return f; }, P = (v: string) => `## Portal\n- port: ${v}\n`, last = join(base, "st-last"); mkdirSync(last); writeFileSync(join(last, "last-port"), "7717");
    const none = join(base, "port-absent.md"), bare = conf("bare", "## Projects\n"), own = conf("own", P("7717")), zero = conf("zero", P("0")), low = conf("low", P("900")), high = conf("high", P("24000")), wrong = conf("wrong", P("nope")), twice = conf("twice", "## Portal\n- port: nope\n- port: 900\n"), dir = join(base, "port-dir.md"); mkdirSync(dir); // a folder: cannot be read
    type Case = [name: string, config: string, args?: string[], state?: string];
    const never7717: Case[] = [["no settings file", none], ["settings without a port", bare], ["7717", own], ["--port 7717 over port 0", zero, ["--port", "7717"]], ["--safe over a wrong port line", wrong, ["--safe"]], ["--safe over a wrong port line and a right one", twice, ["--safe"]], ["--safe, unreadable settings, last port 7717", dir, ["--safe"], last]];
    const insideOnly: Case[] = [["24000", high], ["--port 1024", zero, ["--port", "1024"]]], fine: Case[] = [["0", zero], ["900", low], ["--port 0 over no file", none, ["--port", "0"]], ["--port 1023 over 7717", own, ["--port", "1023"]], ["a wrong port line: it ends by itself", wrong], ["--safe keeps a right port", low, ["--safe"]]];
    const says = ([, config, args, state = base]: Case, net: TestNet) => portProblem({ config, args, state }, net), off: string[] = [];
    for (const net of ["inside", "as it is", "elsewhere"] as const) {
      for (const c of [...never7717, ...(net === "inside" ? insideOnly : [])]) { const t = says(c, net); if (!t.includes(c[1]) || !t.includes("`port: 0` under [portal]") || !t.includes("--port 0")) off.push(`passed (${net}): ${c[0]}: ${t}`); }
      for (const c of [...fine, ...(net === "inside" ? [] : insideOnly)]) { const t = says(c, net); if (t) off.push(`refused (${net}): ${c[0]}: ${t}`); }
    }
    for (const c of [...never7717, ...insideOnly, ...fine]) { const t = says(c, "outside"); if (!t.includes("was not started") || !t.includes("`./apad testnet ")) off.push(`passed (outside): ${c[0]}: ${t}`); }
    for (const [name, config, args = [], from] of never7717) { const r = await go("port", { config, args, ms: 800, ...(from ? { state: from } : {}) }); if (r.pid || !(r.err instanceof TestServerError) || !/was not started: .*port 7717/.test(r.err.message) || (!from && !existsSync(join(base, "st-port", "url")))) off.push(`started: ${name}: pid ${r.pid} ${r.err?.message}`); }
    check("test server: one that would take port 7717 (no settings file, none named, --port, --safe) is refused before anything starts, and inside the private test network any of 1024 and above; 0 and 900 pass; outside it every port is refused to a program that never asked for it, and only 7717 to one that runs as it is by that question's own answer", !off.length, off.join(" | "));
    // where a program runs: told as on Android's Linux terminal outside the network; no `unshare` or `pasta` is found, so none can be made
    const os = JSON.stringify(join(APAD_DIR, "server", "os.ts")), empty = join(base, "no programs"); mkdirSync(empty);
    const where = (asks: string, env: Record<string, string> = {}) => { const e: Record<string, string | undefined> = { ...process.env }; for (const k of Object.keys(e)) if (/^(path|APAD_QUIET_NET)$/i.test(k)) delete e[k]; const f = join(base, "where.ts"); writeFileSync(f, `import { quietNetSelf, testNet } from ${os};\n${asks}\nconsole.log([testNet(true, () => false), testNet(true, () => true), testNet(false)].join());`);
      const r = Bun.spawnSync([process.execPath, f], { env: { ...e, PATH: empty, ...env }, stdout: "pipe", stderr: "pipe", windowsHide: true }); return r.stdout.toString().trim() || r.stderr.toString().trim(); };
    const asked = [where("await quietNetSelf();"), where("await quietNetSelf({ internet: true });")], never = [where(""), where("", { APAD_QUIET_NET: "offline" }), where("", { APAD_TEST_NO_PASTA: "1" })];
    check("test network: a program is outside until quietNetSelf itself decided to run as it is; no environment variable says so", asked.every((x) => x === "as it is,inside,elsewhere") && never.every((x) => x === "outside,inside,elsewhere"), JSON.stringify([asked, never])); }
  // ---- what the suites share (tools/suite.ts) ----
  const thrown = (f: () => unknown) => { try { f(); return ""; } catch (e) { return (e as Error).message; } }, R = join(base, "git repo"), G = (...a: string[]) => testGit(["-C", R, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", ...a]);
  mkdirSync(R); G("init", "-q"); const none = G("rev-parse", "--verify", "HEAD").out; writeFileSync(join(R, "a.txt"), "a\n"); G("add", "-A"); G("commit", "-qm", "one");
  const absent = [none, G("rev-parse", "--verify", "--quiet", "nope").out, G("show", "HEAD:nope.txt").out, G("config", "--get", "no.key").out]; writeFileSync(join(R, ".git", "HEAD"), "damaged\n");
  const broken = thrown(() => G("log", "-1", "--format=%s").out), cut = thrown(() => new GitAnswer("show x", -1, new Uint8Array(), " (ended by SIGKILL)").out);
  check("a test's own git: what git says is not there reads as empty; a read that failed is an error with git's reason, never an empty text", absent.every((x) => x === "") && /git -C .* log -1 --format=%s` failed \(exit 128\): fatal: not a git repository/.test(broken) && /ended by SIGKILL/.test(cut), JSON.stringify([absent, broken, cut]));
  const long = checkLine("x", false, `${"a".repeat(9000)}\nend`, "l"); check("a failed check's detail is one line and whole, whatever its length", long === `FAIL l: x — ${"a".repeat(9000)}\\nend`, long.slice(-60));
  const hang = join(base, "hangs.ts"), pidFile = join(base, "hang-child"); writeFileSync(hang, `const c = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 3600000)"], { stdout: "inherit" }); console.log("ok   l: first"); require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid)); setTimeout(() => {}, 3600_000);`);
  const kid = new OwnPids(), hr = await suiteRun(hang, [], process.env, until(() => { const p = existsSync(pidFile) && Number(readFileSync(pidFile, "utf8")); if (p) kid.add(p); return !!p; })); check("a suite that hangs is ended with the programs it started, what it said is kept, and the reason is named", /^it hung/.test(hr.hung) && /ok   l: first/.test(hr.out) && existsSync(pidFile) && await until(() => !kid.running().length), JSON.stringify(hr));
  const slow = join(base, "slow.ts"); writeFileSync(slow, `for (let i = 0; i < 8; i++) { console.log("ok   l: " + i); await Bun.sleep(400); }`); writeFileSync(hang, `console.log("ok   l: first"); setTimeout(() => {}, 3600_000);`);
  const sl = await suiteRun(slow, [], process.env, undefined, 2500), mute = await suiteRun(hang, [], process.env, undefined, 2500); check("a suite that takes long but says one check after the other is no hang; one that says nothing any more is", !sl.hung && sl.code === 0 && /l: 7/.test(sl.out) && /^it hung: .* without a word/.test(mute.hung) && /l: first/.test(mute.out), JSON.stringify([sl, mute]));
  const mark = basename(base), stays = join(base, "stays.ts"); writeFileSync(stays, "setInterval(() => {}, 1000);\n");
  const run1 = Bun.spawn([process.execPath, stays], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true } as any); await until(() => programsNaming(mark).some((p) => p.pid === run1.pid));
  const named = await endLeftPrograms(mark, async (f) => f()), ended = await until(() => run1.exitCode !== null || run1.signalCode !== null), none2 = await endLeftPrograms(mark, async (f) => f()), alone = await endLeftPrograms(`${mark}-of-nobody`, async (f) => f());
  check("a program still running from a run's temp folder is named and ended; without one nothing is named", named.length === 1 && named[0].startsWith(`${run1.pid}: `) && named[0].includes("stays.ts") && ended && !none2.length && !alone.length, JSON.stringify([named, ended, none2, alone]));
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
await endFolder(base);
const bad = results.filter((x) => !x).length;
console.log(`ci-tools-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
