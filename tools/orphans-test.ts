// bun tools/orphans-test.ts [-v] — nothing a test starts outlives it (tools/test-guard.ts), both systems, headless, no
// network (selftest phase `orphans`): a real browser and a stand-in server end with their test when that is killed, ended
// at a time limit with its whole tree, or by Ctrl+C (not on Windows); the same for a whole ui-tour and ui-check run; what
// a test without the guard left is ended at the next start, a running test's and the user's own never; and `--help` of
// every tool prints its usage and starts nothing. Without a Chromium-family browser only the last part runs. One line
// per check; exit 1 on a failure. Leaves no temp folder and no program.
import "./help";
import { gitBash } from "./session-guards";
import { checker, programsNaming } from "./suite";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { bornMark, descendants, endPrograms, hasEnded, killTreeAsync, quietNetSelf, sameProcess } from "../server/os";
import { findBrowser } from "../server/penpotmake";
import { sweep } from "./test-guard";
import { never, until } from "./wait";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const WIN = process.platform === "win32", TOOLS = import.meta.dir, APAD_DIR = resolve(TOOLS, ".."), J = JSON.stringify;
const results: boolean[] = [], check = checker("orphans", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-orphans-")));
/** A temp folder of its own for what runs, as the system's: its guards and their sweep see nothing else. */
const place = (n: string) => { const d = join(base, n); mkdirSync(d, { recursive: true }); return d; };
const envOf = (t: string) => { const { APAD_SELFTEST_TMP: _, ...e } = process.env; return { ...e, TMPDIR: t, TEMP: t, TMP: t, APAD_TEST: "1", APAD_TEST_NO_OPEN: "1", APAD_TEST_SH: SH }; };
/** The shell a stand-in server starts a script with (Windows: Git Bash, "" = there is none). */
const SH = WIN ? gitBash(process.env, resolve(import.meta.dir, "..")) ?? "" : "/bin/sh";
/** The stand-ins run until they are ended, or until this test is gone. */
const STAY = `setInterval(() => { try { process.kill(${process.pid}, 0); } catch { process.exit(); } }, 1000);`;
const own: Bun.Subprocess[] = [];
const saidBy = (n: number) => join(base, `said-${n}.txt`);
/** On Linux in a process group of its own, as a terminal gives one to a command. */
const start = (file: string, args: string[], t: string) => { const p = Bun.spawn([...(WIN ? [] : ["setsid"]), process.execPath, file, ...args], { env: envOf(t), stdin: "ignore", stdout: "ignore", stderr: Bun.file(saidBy(own.length)), windowsHide: true } as any); own.push(p); return p; };
/** What a program this test started wrote before it ended: the reason, when it ended too early. */
const said = (p: Bun.Subprocess) => { try { return `exit ${p.exitCode ?? p.signalCode}: ${readFileSync(saidBy(own.indexOf(p)), "utf8").slice(-600)}`; } catch { return ""; } };
const named = (mark: string) => programsNaming(mark), show = (l: { pid: number; line: string }[]) => l.map((p) => `${p.pid} ${p.line.slice(0, 120)}`);
/** The programs that name this folder, and all they started, each with its mark. */
const allOf = (mark: string, not: number) => [...new Set(named(mark).flatMap((p) => [p.pid, ...descendants(p.pid)]))].filter((p) => p !== not).map((pid) => ({ pid, mark: bornMark(pid) }));
const guards = (t: string) => readdirSync(t).filter((n) => /^test-guard-/.test(n));
const profiles = (d: string): string[] => { try { return readdirSync(d, { recursive: true }).map(String).filter((n) => /^ui-shot-profile-/.test(basename(n))); } catch { return []; } };

/** Once `up`, `end` the program; then all that names its temp folder must end by itself, with all of that's own programs. */
async function endsWith(what: string, file: string, args: string[], t: string, up: () => boolean, end: (p: Bun.Subprocess) => unknown) {
  const mark = t, p = start(file, args, t), seen = await until(() => up() || hasEnded(p)); await Bun.sleep(500); const ready = seen && !hasEnded(p), early = ready ? "" : said(p);
  const before = allOf(mark, p.pid), t0 = Date.now(); await end(p); await p.exited;
  const quiet = await until(() => !named(mark).length && !before.some((b) => sameProcess(b.pid, b.mark))), ms = Date.now() - t0, left = named(mark), clean = await until(() => !profiles(t).length && !guards(t).length);
  check(what, ready && before.length > 1 && quiet && clean, J({ ready, ...(early ? { early } : {}), programs: before.length, ms, left: show(left), profiles: profiles(t), guards: guards(t) }));
}
const kill = (p: Bun.Subprocess) => p.kill("SIGKILL");
/** While this test runs, no other test's sweep ends what it plants (a selftest started beside it, or within it: phase `gate`). */
const OWN = `test-guard-${process.pid}-${bornMark(process.pid)}.txt`; writeFileSync(join(base, OWN), "");

try {
  if (!findBrowser(base)) console.log("ok   orphans: skipped: no Chromium-family browser on this computer, so nothing it leaves can be tested");
  else {
    const A = place("stand-in apad"); mkdirSync(join(A, "server")); // a server with a program of its own
    writeFileSync(join(A, "server", "main.ts"), `const st = process.argv[process.argv.indexOf("--state") + 1]; const own = require("node:path").join(st, "stand-in.ts"); require("node:fs").writeFileSync(own, ${J(STAY)}); Bun.spawn([process.execPath, own], { stdio: ["ignore", "ignore", "ignore"], windowsHide: true }); if (process.env.APAD_TEST_SH) { const sh = require("node:path").join(st, "stay.sh"); require("node:fs").writeFileSync(sh, "i=0; while [ $i -lt 300 ]; do sleep 1; i=$((i+1)); done\\n"); Bun.spawn([process.env.APAD_TEST_SH, sh], { stdio: ["ignore", "ignore", "ignore"], windowsHide: true }); } // a shell too: once its starter is gone it descends from nothing\nrequire("node:fs").writeFileSync(require("node:path").join(st, "url"), "http://127.0.0.1:9/?token=a\\n"); ${STAY}`);
    const holder = join(base, "holder.ts"), old = join(base, "old.ts"), idle = join(base, "idle.ts");
    writeFileSync(holder, `import { launchBrowser } from ${J(join(TOOLS, "ui-shot.ts"))}; import { startTestServer } from ${J(join(TOOLS, "test-server.ts"))}; import { quietNetSelf } from ${J(join(APAD_DIR, "server", "os.ts"))}; import { mkdirSync, writeFileSync } from "node:fs"; import { join } from "node:path";
await quietNetSelf(); const d = process.argv[2]; mkdirSync(join(d, "state"), { recursive: true }); const b = await launchBrowser(join(d, "browser")); await b.page("about:blank");
await startTestServer({ apad: ${J(A)}, config: "none", args: ["--port", "0"], state: join(d, "state"), env: process.env }); mkdirSync(join(d, "state0")); (await startTestServer({ apad: ${J(A)}, config: "none", args: ["--port", "0"], state: join(d, "state0"), env: process.env })).proc.kill("SIGKILL"); // its own program stays
writeFileSync(join(d, "up"), ""); if (process.argv[3] === "close") { await b.close(); process.exit(0); } ${STAY}`);
    // as tests did before the guard: a program of its own session, which only their own end-of-test code ended (Windows: detached, for Bun there ends its other children with itself)
    writeFileSync(old, `const [up, cmd, ...args] = process.argv.slice(2); require("node:child_process").spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }); require("node:fs").writeFileSync(up, ""); ${STAY}`);
    writeFileSync(idle, STAY);
    const hold = (n: string, what: string, end: (p: Bun.Subprocess) => unknown, ...more: string[]) => { const t = place(n), d = join(t, "apad-x"); return endsWith(what, holder, [d, ...more], t, () => existsSync(join(d, "up")), end); };
    await hold("killed", "a browser, a server and what a server that ended before left end with their test when it is killed, the browser's profile goes, and so does the guard", kill);
    await hold("limit", "the same when it is ended with its whole tree, as at a time limit", (p) => killTreeAsync(p.pid));
    if (!WIN) await hold("ctrl-c", "the same by Ctrl+C in its terminal", (p) => process.kill(-p.pid, "SIGINT"));

    { // a test whose home folder is in its own temp folder, as tests that run git have it
      const f = join(base, "home.ts"), t = place("home"), d = join(t, "apad-x"); writeFileSync(f, `import { startTestServer } from ${J(join(TOOLS, "test-server.ts"))}; import { quietNetSelf } from ${J(join(APAD_DIR, "server", "os.ts"))}; import { mkdirSync, rmSync } from "node:fs"; import { join } from "node:path";
await quietNetSelf(); const d = process.argv[2], h = join(d, "home"); mkdirSync(h, { recursive: true }); mkdirSync(join(d, "state")); process.env.HOME = process.env.USERPROFILE = h; const s = await startTestServer({ apad: ${J(A)}, config: "none", args: ["--port", "0"], state: join(d, "state"), env: process.env }); s.proc.kill("SIGKILL"); await s.proc.exited; rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); process.exit(0);`);
      const p = start(f, [d], t), code = await p.exited, over = await until(() => !guards(t).length && !named(t).length); check("the guard makes nothing again in a folder that its test deleted, also when that held the test's home folder", code === 0 && over && !existsSync(d), J({ code, over, made: existsSync(d) ? readdirSync(d, { recursive: true }) : [] }));
    }

    for (const [n, args] of [["ui-tour", ["--pictures"]], ["ui-check", []]] as [string, string[]][]) {
      const t = place(n), up = () => { const l = named(t); return l.some((p) => /main\.ts/.test(p.line)) && l.some((p) => /--type=renderer/.test(p.line)); };
      await endsWith(`a whole ${n} run killed in the middle leaves no program`, join(TOOLS, `${n}.ts`), [...args, ...(n === "ui-tour" ? ["--out", join(t, "out")] : [])], t, up, kill);
    }

    { // what tests without a guard left
      const t = place("before"), { browserCmd } = await import("./ui-shot"), port = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }), p = l.port; l.stop(true); return p; };
      const before = async (d: string, argv: string[]) => { mkdirSync(join(t, d), { recursive: true }); const up = join(base, `up-${d}`), p = start(old, [up, ...argv], t); await until(() => existsSync(up)); return p; };
      const real = join(t, "apad-gone", "browser", "ui-shot-profile-aaaaaa"), like = (d: string) => [process.execPath, idle, "--remote-debugging-port=1", `--user-data-dir=${join(t, d)}`]; mkdirSync(real, { recursive: true });
      const server = (d: string) => [process.execPath, join(A, "server", "main.ts"), "--config", "none", "--state", join(t, d)];
      const ended = [await before("apad-gone", browserCmd(real, port())), await before("apad-uitour-gone", server("apad-uitour-gone")), await before("own-browser", like("own-browser")), await before("apad-other", server("apad-other"))];
      const runs = [await before("apad-runs", like(join("apad-runs", "ui-shot-profile-bbbbbb"))), await before("apad-uitour-runs", server("apad-uitour-runs"))];
      const is = (d: string) => named(join(t, d)).filter((p) => !p.line.includes("old.ts")).length > 0, all = ["apad-gone", "apad-uitour-gone", "own-browser", "apad-other", "apad-runs", "apad-uitour-runs"];
      const there = await until(() => all.every(is) && named(real).some((p) => /--type=renderer/.test(p.line))); for (const p of ended) { p.kill("SIGKILL"); await p.exited; }
      const stayed = await never(() => !all.every(is), 3000);
      const next = join(t, "apad-next"), p = start(holder, [next, "close"], t); const code = await p.exited;
      const swept = await until(() => !is("apad-gone") && !is("apad-uitour-gone") && !existsSync(real)), kept = await never(() => !["own-browser", "apad-other", "apad-runs", "apad-uitour-runs"].every(is), 2000);
      check("what a test without the guard left is ended at the next test's start, its profile deleted; the user's own browser, another server and what a running test uses stay", there && stayed && code === 0 && swept && kept, J({ there, stayed, code, swept, kept, runs: all.map((d) => [d, is(d)]) }));
      check("a test that ends in order leaves no program, no profile and no guard", await until(() => !named(next).length && !profiles(next).length && !guards(t).length), J([show(named(next)), profiles(next), guards(t)]));
      for (const p of runs) kill(p); for (const d of all) for (const p of named(join(t, d))) await killTreeAsync(p.pid);
    }
  }

  { // a test that runs has a temp folder of its own in the one that is swept: what is in there is its business
    const t = place("around"), run = join(t, "apad-t-run"), prof = join(run, "ui-shot-profile-dddddd"), rec = join(run, OWN), old = join(base, "leave.ts"), idle = join(base, "stay.ts"), up = join(base, "up-around"); mkdirSync(prof, { recursive: true }); writeFileSync(rec, ""); writeFileSync(idle, STAY);
    writeFileSync(old, `require("node:child_process").spawn(process.execPath, process.argv.slice(3), { detached: true, stdio: "ignore", windowsHide: true }); require("node:fs").writeFileSync(process.argv[2], ""); ${STAY}`);
    const p = start(old, [up, idle, "--remote-debugging-port=1", `--user-data-dir=${prof}`], t); await until(() => existsSync(up)); kill(p); await p.exited; const there = await until(() => named(prof).length === 1);
    await sweep(t); const kept = named(prof).length === 1 && existsSync(prof); rmSync(rec); await sweep(t); const swept = await until(() => !named(prof).length && !existsSync(prof)); // Windows lets go of an ended program's files a moment later
    check("a sweep leaves alone what lies in the temp folder of a test that runs, and ends it once that is gone", there && kept && swept, J({ there, kept, swept }));
  }
  { // a number of the list that another program has got since then
    const idle = join(base, "listed.ts"), t = place("listed"); writeFileSync(idle, STAY); const stranger = start(idle, [], t), meant = start(idle, [], t); let looks = 0;
    await endPrograms(() => true, async () => looks++ ? [] : [{ pid: stranger.pid, ppid: 0, line: "x", mark: `${bornMark(stranger.pid)}0` }, { pid: meant.pid, ppid: 0, line: "x", mark: bornMark(meant.pid) }]);
    const ended = await until(() => hasEnded(meant)), spared = await never(() => hasEnded(stranger), 1000);
    check("a program that got the number of a listed one is left alone, the listed one ends", ended && spared, J({ ended, spared }));
  }
  if (WIN) { // the list cannot be had: a program that only fails stands in for PowerShell
    const t = place("no list"), bin = place("no list bin"), prof = join(t, "ui-shot-profile-cccccc"), f = join(t, `test-guard-${process.pid}-0.txt`); copyFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "where.exe"), join(bin, "powershell.exe"));
    const guard = async (path: string) => {
      mkdirSync(prof, { recursive: true }); writeFileSync(f, `browser\t${prof}\n`); const env: Record<string, string | undefined> = { ...envOf(t), APAD_TEST_GUARD: f, APAD_SELFTEST_TMP: t }; for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k]; env.Path = path;
      const p = Bun.spawn([process.execPath, join(TOOLS, "test-guard.ts"), "watch"], { env, stdin: "ignore", stdout: "ignore", stderr: "pipe", windowsHide: true } as any); own.push(p); const err = await new Response(p.stderr as any).text(); return { code: await p.exited, record: existsSync(f), profile: existsSync(prof), err: err.slice(-300) };
    };
    const path = process.env.PATH ?? "", without = await guard(`${bin};${path}`), withIt = await guard(path);
    check("a guard that cannot list the running programs keeps its record for the next test; one that can does its work", without.code !== 0 && without.record && without.profile && withIt.code === 0 && !withIt.record && !withIt.profile, J({ without, withIt }));
  }

  { // --help
    const files = readdirSync(TOOLS).filter((n) => /-test\.ts$|^ui-(tour|shot|check.*)\.ts$|^(api-sweep|repeat-run|pty-probe|ci-local|ci-ledger|hosted-first|real-usage-check|workflow-check)\.ts$/.test(n)).map((n) => join(TOOLS, n)).concat(join(APAD_DIR, "server", "selftest.ts"));
    const first = (f: string) => readFileSync(f, "utf8").match(/^import .*$/m)?.[0] ?? "", bad = files.filter((f) => !/^import "(\.|\.\.\/tools)\/help";$/.test(first(f)));
    check("every test and long tool asks for `--help` before anything else (its first import is tools/help.ts)", files.length > 40 && !bad.length, J([files.length, bad.map((f) => basename(f))]));
    const t = place("help"), cli = join(APAD_DIR, "server", "cli.ts"), wrong: string[] = [];
    for (const a of [[cli, "ui-tour"], [cli, "uicheck"], [cli, "ui-shot"], [cli, "launchtest"], [cli, "sticktest"], [cli, "selftest"], [join(TOOLS, "ui-check-backup.ts")], [join(TOOLS, "penpot-test.ts")]]) {
      const p = Bun.spawn([process.execPath, ...a, "--help"], { env: envOf(t), stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true } as any), out = await new Response(p.stdout as any).text(), code = await p.exited, made = readdirSync(t);
      if (code !== 0 || out.length < 100 || out.split("\n").some((l) => /^(ok  |FAIL)|: (PASS|FAIL|OK)\b/.test(l)) || made.length) wrong.push(`${a.map((x) => basename(x)).join(" ")}: exit ${code}, made ${made.join()}: ${out.slice(0, 200)}`);
    }
    check("`--help` prints the usage, makes no file and starts nothing", !wrong.length, wrong.join(" | "));
  }
} catch (e) { check("ran to the end", false, String((e as Error).stack ?? e)); }
finally { for (const p of own) if (p.exitCode === null && p.signalCode === null) await killTreeAsync(p.pid); for (const p of named(base)) await killTreeAsync(p.pid); for (let i = 0; i < 20; i++) try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(500); } }
const bad = results.filter((x) => !x).length; console.log(`orphans-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`); process.exit(bad ? 1 : 0);
