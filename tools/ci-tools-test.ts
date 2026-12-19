// bun tools/ci-tools-test.ts [-v] — the developer's CI tools without the network: the failure ledger (tools/ci-ledger.ts)
// on saved log excerpts (server/fixtures/ci-ledger/). In the selftest as phase `ci-tools`. One line per check; exit 1 on
// a failure. Leaves no temp folder.
import { mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
import { buildLedger, checkName, formatLedger, parseArgs, parseFailedLog, trimCache, type Job, type Run } from "./ci-ledger";

await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const APAD_DIR = resolve(import.meta.dir, "..");
const verbose = process.argv.includes("-v");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} ci-tools: ${name}${!ok || verbose ? ` — ${detail.replace(/\s+/g, " ").slice(0, 900)}` : ""}`); };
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
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
rmSync(base, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`ci-tools-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
