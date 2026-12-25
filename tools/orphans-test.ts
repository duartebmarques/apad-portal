// bun tools/orphans-test.ts [-v] — nothing a test starts outlives it (tools/test-guard.ts), both systems, headless, no
// network (selftest phase `orphans`): a real browser and a stand-in server end with their test when that is killed, ended
// at a time limit with its whole tree, or by Ctrl+C (not on Windows); the same for a whole ui-tour and ui-check run; what
// a test without the guard left is ended at the next start, a running test's and the user's own never; and `--help` of
// every tool prints its usage and starts nothing. Without a Chromium-family browser only the last part runs. One line
// per check; exit 1 on a failure. Leaves no temp folder and no program.
import "./help";
import { checker, programsNaming } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { bornMark, descendants, killTreeAsync, quietNetSelf, sameProcess } from "../server/os";
import { findBrowser } from "../server/penpotmake";
import { never, until } from "./wait";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const WIN = process.platform === "win32", TOOLS = import.meta.dir, APAD_DIR = resolve(TOOLS, ".."), J = JSON.stringify;
const results: boolean[] = [], check = checker("orphans", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-orphans-")));
/** A temp folder of its own for what runs, as the system's: its guards and their sweep see nothing else. */
const place = (n: string) => { const d = join(base, n); mkdirSync(d, { recursive: true }); return d; };
const envOf = (t: string) => { const { APAD_SELFTEST_TMP: _, ...e } = process.env; return { ...e, TMPDIR: t, TEMP: t, TMP: t, APAD_TEST: "1", APAD_TEST_NO_OPEN: "1" }; };
/** The stand-ins run until they are ended, or until this test is gone. */
const STAY = `setInterval(() => { try { process.kill(${process.pid}, 0); } catch { process.exit(); } }, 1000);`;
const own: Bun.Subprocess[] = [];
/** On Linux in a process group of its own, as a terminal gives one to a command. */
const start = (file: string, args: string[], t: string) => { const p = Bun.spawn([...(WIN ? [] : ["setsid"]), process.execPath, file, ...args], { env: envOf(t), stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true } as any); own.push(p); return p; };
const named = (mark: string) => programsNaming(mark), show = (l: { pid: number; line: string }[]) => l.map((p) => `${p.pid} ${p.line.slice(0, 120)}`);
/** The programs that name this folder, and all they started, each with its mark. */
const allOf = (mark: string, not: number) => [...new Set(named(mark).flatMap((p) => [p.pid, ...descendants(p.pid)]))].filter((p) => p !== not).map((pid) => ({ pid, mark: bornMark(pid) }));
const guards = (t: string) => readdirSync(t).filter((n) => /^test-guard-/.test(n));
const profiles = (d: string): string[] => { try { return readdirSync(d, { recursive: true }).map(String).filter((n) => /^ui-shot-profile-/.test(basename(n))); } catch { return []; } };

/** Once `up`, `end` the program; then all that names its temp folder must end by itself, with all of that's own programs. */
async function endsWith(what: string, file: string, args: string[], t: string, up: () => boolean, end: (p: Bun.Subprocess) => unknown) {
  const mark = t, p = start(file, args, t), ready = await until(() => up() || p.exitCode !== null) && p.exitCode === null; await Bun.sleep(500);
  const before = allOf(mark, p.pid), t0 = Date.now(); await end(p); await p.exited;
  const quiet = await until(() => !named(mark).length && !before.some((b) => sameProcess(b.pid, b.mark))), ms = Date.now() - t0, left = named(mark), clean = await until(() => !profiles(t).length && !guards(t).length);
  check(what, ready && before.length > 1 && quiet && clean, J({ ready, programs: before.length, ms, left: show(left), profiles: profiles(t), guards: guards(t) }));
}
const kill = (p: Bun.Subprocess) => p.kill("SIGKILL");

try {
  if (!findBrowser(base)) console.log("ok   orphans: skipped: no Chromium-family browser on this computer, so nothing it leaves can be tested");
  else {
    const A = place("stand-in apad"); mkdirSync(join(A, "server")); // a server with a program of its own
    writeFileSync(join(A, "server", "main.ts"), `const st = process.argv[process.argv.indexOf("--state") + 1]; const own = require("node:path").join(st, "stand-in.ts"); require("node:fs").writeFileSync(own, ${J(STAY)}); Bun.spawn([process.execPath, own], { stdio: ["ignore", "ignore", "ignore"], windowsHide: true });\nrequire("node:fs").writeFileSync(require("node:path").join(st, "url"), "http://127.0.0.1:9/?token=a\\n"); ${STAY}`);
    const holder = join(base, "holder.ts"), old = join(base, "old.ts"), idle = join(base, "idle.ts");
    writeFileSync(holder, `import { launchBrowser } from ${J(join(TOOLS, "ui-shot.ts"))}; import { startTestServer } from ${J(join(TOOLS, "test-server.ts"))}; import { mkdirSync, writeFileSync } from "node:fs"; import { join } from "node:path";
const d = process.argv[2]; mkdirSync(join(d, "state"), { recursive: true }); const b = await launchBrowser(join(d, "browser")); await b.page("about:blank");
await startTestServer({ apad: ${J(A)}, config: "none", state: join(d, "state"), env: process.env }); mkdirSync(join(d, "state0")); (await startTestServer({ apad: ${J(A)}, config: "none", state: join(d, "state0"), env: process.env })).proc.kill("SIGKILL"); // its own program stays
writeFileSync(join(d, "up"), ""); if (process.argv[3] === "close") { await b.close(); process.exit(0); } ${STAY}`);
    // as tests did before the guard: a program of its own session, which only their own end-of-test code ended (Windows: detached, for Bun there ends its other children with itself)
    writeFileSync(old, `const [up, cmd, ...args] = process.argv.slice(2); require("node:child_process").spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }); require("node:fs").writeFileSync(up, ""); ${STAY}`);
    writeFileSync(idle, STAY);
    const hold = (n: string, what: string, end: (p: Bun.Subprocess) => unknown, ...more: string[]) => { const t = place(n), d = join(t, "apad-x"); return endsWith(what, holder, [d, ...more], t, () => existsSync(join(d, "up")), end); };
    await hold("killed", "a browser, a server and what a server that ended before left end with their test when it is killed, the browser's profile goes, and so does the guard", kill);
    await hold("limit", "the same when it is ended with its whole tree, as at a time limit", (p) => killTreeAsync(p.pid));
    if (!WIN) await hold("ctrl-c", "the same by Ctrl+C in its terminal", (p) => process.kill(-p.pid, "SIGINT"));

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

  { // --help
    const files = readdirSync(TOOLS).filter((n) => /-test\.ts$|^ui-(tour|shot|check.*)\.ts$|^(api-sweep|repeat-run|pty-probe|ci-local|ci-ledger|real-usage-check|workflow-check)\.ts$/.test(n)).map((n) => join(TOOLS, n)).concat(join(APAD_DIR, "server", "selftest.ts"));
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
