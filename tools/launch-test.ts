// bun tools/launch-test.ts [-v] — the double-click launcher on THIS system (R10/R11), in a copy of APAD placed
// under a path with spaces and non-ASCII characters (on Windows: on another drive than the checkout).
// Windows: Bun bootstrap in Windows PowerShell 5.1 (yes / no / checksum mismatch), "Start APAD (Windows).vbs"
// (no console), second launch, status/stop via apad.cmd, port fallback, safe mode, state-as-a-file (QF-01),
// a copy started while the original runs, a long path. Linux: the same through `apad open`.
// Dialogs and the browser are recorded (APAD_GUI_LOG / APAD_OPENER_LOG) — nothing pops up.
import "./help";
import { checkLine } from "./suite";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { programFiles } from "../server/layout";
import { alive as anyRuns, quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; // a test run: the test switches (server/testswitch.ts) are honoured here and in the servers it starts
process.env.APAD_HUD_AUTO ??= "off"; // R14: no test server ever installs or updates Claude HUD by itself

const WIN = process.platform === "win32";
const APAD_DIR = resolve(import.meta.dir, "..");
const verbose = process.argv.includes("-v");
const results: [boolean, string, string][] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push([ok, name, detail]); console.log(checkLine(name, ok, detail)); };
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
import { commandLine } from "./swap";
import { alive, CAP_MS, never, OwnPids, until } from "./wait";
const T0 = performance.now();

const base = mkdtempSync(join(WIN ? (process.env.APAD_TEST_OTHER_DRIVE ?? tmpdir()) : tmpdir(), "apad-launch-"));
const parent = join(base, "Tëst Földer ü 日本");
const C = join(parent, "APAD copy");
// D60: the copy carries exactly the program files (PROGRAM.files; QH-01: also from a plain copy without git) —
// never the checkout's personal files, development brain or playbook
const files = programFiles(APAD_DIR, "install");
for (const f of files) { const d = join(C, f); mkdirSync(join(d, ".."), { recursive: true }); try { cpSync(join(APAD_DIR, f), d); } catch {} }
const guiLog = join(base, "gui.log"), openLog = join(base, "open.log");
const freePort = () => { const s = Bun.serve({ port: 0, fetch: () => new Response("") }); const p = s.port; s.stop(true); return p; };
const PORT = freePort();
// D60: the owner's files live in PERSONAL/ (settings, state); the launcher's own in PERSONAL/launch
const cfgOf = (dir: string) => join(dir, "PERSONAL", "APAD.config.md"), stateOf = (dir: string) => join(dir, "PERSONAL", "state");
const putCfg = (dir: string, text: string) => { mkdirSync(join(dir, "PERSONAL"), { recursive: true }); writeFileSync(cfgOf(dir), text); };
putCfg(C, `## Portal\n- port: ${PORT}\n## Projects\n- root: ${join(base, "projects")}\n`);
mkdirSync(join(base, "projects"), { recursive: true });
/** Windows keeps the search path under `Path`: adding a `PATH` key next to it leaves the original in force for
 *  the child (Git would stay on the search path). Every other spelling is dropped, then PATH set. */
const withPath = (e: Record<string, string>, p: string) => { const o: Record<string, string> = {}; for (const [k, v] of Object.entries(e)) if (!/^path$/i.test(k)) o[k] = v; o.PATH = p; return o; };
const env: Record<string, string> = { ...process.env as any, APAD_GUI_LOG: guiLog, APAD_OPENER_LOG: openLog, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off" };
// never the user's or the runner's own Bun on PATH: the copy must use runtime\bun.exe it downloads/carries
const pathNoBun = (process.env.PATH ?? "").split(WIN ? ";" : ":").filter((p) => !existsSync(join(p, WIN ? "bun.exe" : "bun"))).join(WIN ? ";" : ":");
const run = (argv: string[], e: Record<string, string> = {}, cwd = base) => { const r = Bun.spawnSync(argv, { cwd, env: withPath({ ...env, ...e }, e.PATH ?? pathNoBun), stdout: "pipe", stderr: "pipe", timeout: CAP_MS }); return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() }; };
const BUN_NAME = WIN ? "bun.exe" : "bun";
const launch = (dir = C, e: Record<string, string> = {}) => WIN ? run(["wscript.exe", "//nologo", "//B", join(dir, "Start APAD (Windows).vbs"), "/wait"], e) : run(["bash", join(dir, "apad"), "open"], e);
const cli = (dir: string, ...a: string[]) => WIN ? run(["cmd.exe", "/d", "/c", join(dir, "apad.cmd"), ...a]) : run(["bash", join(dir, "apad"), ...a]);
const pidOf = (dir = C) => Number(read(join(stateOf(dir), "apad.pid")).trim().split(/\s/)[0]) || 0;
// "APAD is starting" is no dialog: it comes by itself whenever a start takes a few seconds (a loaded computer), so only the checks about it look for it
const startNotes = () => read(guiLog).split("\n").filter((l) => /"kind":"notify","title":"APAD is starting","text":"This/.test(l));
const ALREADY = "APAD is already starting. Your browser opens by itself when APAD is ready; there is no need to click again."; // the answer to one more double-click, on both systems
const guiLines = () => read(guiLog).split("\n").filter((l) => l && !/"kind":"notify","title":"APAD is starting"/.test(l));
/** A double-click this test does not wait for; D130: `hold` = the server it starts is held back while that file is there */
const holdFile = join(base, "hold"), hold = { APAD_TEST_START_HOLD: holdFile };
const launchAside = (dir: string, e: Record<string, string> = {}) => {
  const p = Bun.spawn(WIN ? ["wscript.exe", "//nologo", "//B", join(dir, "Start APAD (Windows).vbs"), "/wait"] : ["bash", join(dir, "apad"), "open"], { cwd: base, env: withPath({ ...env, ...e }, pathNoBun), stdout: "ignore", stderr: "ignore", stdin: "ignore", windowsHide: true } as any);
  return { p, ended: () => p.exitCode !== null || p.signalCode !== null };
};
const opened = () => read(openLog).split("\n").filter(Boolean);
const bgPids = new OwnPids(); // servers this test started outside the copies' own pid files (killed at the end)
const lap = (n: string) => console.log(`  ${n}: ${((performance.now() - T0) / 1000).toFixed(1)}s`);

// D77 proof: `--hand-copy DIR` — a folder prepared on the other system (both runtimes in it), copied by hand (a plain
// recursive copy, PERSONAL included) and started by double-click with no way to download anything and no Bun on the
// search path: it starts on its own runtime, opens the browser, and Health says "Ready for Linux and Windows".
/** The argv a file manager runs for a .desktop file: its Exec line unquoted by the desktop-entry rules, %k = the file. */
function desktopArgv(file: string): string[] {
  const v = (read(file).split("\n").find((l) => l.startsWith("Exec=")) ?? "").slice(5).replace(/\\\\/g, "\\");
  const a: string[] = []; let c = "", q = false;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (q) { if (x === "\\" && '"`$\\'.includes(v[i + 1] ?? "\0")) { c += v[++i]; continue; } if (x === '"') q = false; else c += x; }
    else if (x === '"') q = true; else if (x === " ") { a.push(c); c = ""; } else c += x;
  }
  a.push(c);
  return a.map((s) => s === "%k" ? file : s.replace(/%%/g, "%"));
}
const hc = process.argv.indexOf("--hand-copy");
if (hc > 0) {
  const SRC = resolve(process.argv[hc + 1] ?? ""), H = join(parent, "hand copy", "APAD");
  try {
    cpSync(SRC, H, { recursive: true });
    const p = freePort(); putCfg(H, `## Portal\n- port: ${p}\n## Projects\n- root: ${join(base, "projects")}\n`);
    writeFileSync(openLog, ""); writeFileSync(guiLog, "");
    // every download fails at once (offline); `--no-mirror`: the real download address stays in force and the caller
    // blocks the network itself (Linux: run this test inside `unshare -n`), so nothing here stands in for "offline"
    const noMirror = process.argv.includes("--no-mirror");
    const off: Record<string, string> = noMirror ? { APAD_RUNTIME_DELAY_MS: "0" } : { APAD_BUN_BASE_URL: "http://127.0.0.1:9", APAD_RUNTIME_DELAY_MS: "0" };
    if (noMirror) delete env.APAD_NO_FETCH;
    // `--desktop` (Linux): start through the Exec line of the copy's own APAD.desktop, as the file manager does
    const viaDesktop = !WIN && process.argv.includes("--desktop");
    const modeBefore = WIN ? 0 : statSync(join(H, "runtime", "bun")).mode & 0o111;
    const l = viaDesktop ? run(desktopArgv(join(H, "APAD.desktop")), off) : launch(H, off);
    const up = await until(() => opened().length >= 1, 60000);
    const url = read(join(stateOf(H), "url")).trim(), tk = decodeURIComponent(url.split("token=")[1] ?? ""), b0 = url.replace(/\/\?.*$/, "");
    let sys: any = null, bun: any = null; try { const h = await (await fetch(`${b0}/api/health`, { headers: { "x-apad-token": tk } })).json() as any; sys = h.results.find((x: any) => x.name === "systems"); bun = h.results.find((x: any) => x.name === "bun"); } catch {}
    const log = read(join(stateOf(H), "server.log"));
    check(`hand copy of a folder prepared on ${WIN ? "Linux" : "Windows"}: starts by double-click here offline${viaDesktop ? " (APAD.desktop's Exec line)" : ""}${noMirror ? ", real download address" : ""}, on its own runtime; Check APAD "Ready for Linux and Windows"; nothing downloaded`,
      up && sys?.ok === true && /Ready for Linux and Windows/.test(sys.detail) && /this folder's own/.test(bun?.detail ?? "") && !/download failed|not in this folder yet/.test(log), JSON.stringify({ code: l.code, out: l.out.slice(-200), up, sys, bun, gui: guiLines(), log: log.slice(-300) }));
    if (!WIN) console.log(`  runtime/bun permission bits as copied: ${modeBefore ? "runnable" : "not runnable"} (${(modeBefore).toString(8)}); after the start: ${(statSync(join(H, "runtime", "bun")).mode & 0o111).toString(8)}`);
    cli(H, "stop"); await until(() => !alive(pidOf(H)), 10000);
  } finally { const q = pidOf(H); if (q && anyRuns(q) && commandLine(q)?.includes("main.ts")) { try { process.kill(q); } catch {} } await Bun.sleep(300); try { rmSync(base, { recursive: true, force: true }); } catch {} }
  const f = results.filter((r) => !r[0]);
  console.log(`apad launch-test --hand-copy (${WIN ? "Windows" : "Linux"}): ${f.length ? "FAIL" : "PASS"} — ${results.length - f.length}/${results.length}`);
  process.exit(f.length ? 1 : 0);
}

try {
  // ---- Bun bootstrap (Windows PowerShell 5.1) ----
  if (WIN) {
    // async: the checksum test's mirror runs in this process. PSModulePath of the CI's PowerShell 7 removed
    // (Windows PowerShell 5.1 then finds its own modules, as after a double-click)
    const ps = async (e: Record<string, string>) => { const env2: Record<string, string> = withPath({ ...env, ...e }, e.PATH ?? pathNoBun); delete env2.PSModulePath; const p = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(C, "tools", "bootstrap-bun.ps1")], { cwd: base, env: env2, stdout: "pipe", stderr: "pipe" }); const t = setTimeout(() => p.kill(), CAP_MS); const [o, er] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()]; const code = await p.exited; clearTimeout(t); return { code, out: o + er }; };
    const ver = run(["powershell.exe", "-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"]).out.trim();
    writeFileSync(guiLog, "");
    const no = await ps({ APAD_GUI_ANSWER: "no" });
    check("bootstrap: declined → nothing downloaded, says how to get it", no.code === 1 && !existsSync(join(C, "runtime", "bun.exe")) && /cannot start without Bun/.test(read(guiLog)), `${ver} ${no.out} ${read(guiLog)}`);
    // D60: before Bun runs, the launcher writes nothing but PERSONAL\launch (the program part stays as copied)
    const tops = new Set(files.map((f) => f.split("/")[0].toLowerCase()));
    const extra = readdirSync(C).filter((n) => !tops.has(n.toLowerCase()) && n !== "PERSONAL"), inP = readdirSync(join(C, "PERSONAL")).filter((n) => n !== "APAD.config.md" && n !== "launch");
    check("launcher writes only PERSONAL\\launch before Bun (Windows PowerShell 5.1)", !extra.length && !inP.length && existsSync(join(C, "PERSONAL", "launch")), `${extra} | ${inP}`);
    // a mirror whose checksum does not match → rejected
    const fake = new TextEncoder().encode("not bun");
    const srv = Bun.serve({ port: 0, fetch: (r) => new URL(r.url).pathname.endsWith(".zip") ? new Response(fake) : new Response(`${"0".repeat(64)}  bun-windows-x64.zip\n${"0".repeat(64)}  bun-windows-x64-baseline.zip\n${"0".repeat(64)}  bun-windows-aarch64.zip\n`) });
    writeFileSync(guiLog, "");
    const bad = await ps({ APAD_GUI_ANSWER: "yes", APAD_BUN_BASE_URL: `http://127.0.0.1:${srv.port}` });
    srv.stop(true);
    check("bootstrap: checksum mismatch → rejected, nothing installed", bad.code === 1 && !existsSync(join(C, "runtime", "bun.exe")) && /did not match its published checksum/.test(read(guiLog)), bad.out + read(guiLog));
    writeFileSync(guiLog, "");
    const t = performance.now();
    const yes = await ps({ APAD_GUI_ANSWER: "yes" });
    const v = existsSync(join(C, "runtime", "bun.exe")) ? run([join(C, "runtime", "bun.exe"), "--version"]).out.trim() : "";
    check(`bootstrap in Windows PowerShell ${ver}: official Bun downloaded (checksum verified) into runtime\\bun.exe`, yes.code === 0 && /^\d+\.\d+/.test(v) && /Question/.test(read(guiLog)), `${v} in ${((performance.now() - t) / 1000).toFixed(0)}s ${yes.out}`);
  } else {
    mkdirSync(join(C, "runtime"), { recursive: true }); cpSync(process.execPath, join(C, "runtime", "bun")); require("node:fs").chmodSync(join(C, "runtime", "bun"), 0o755);
  }
  lap("bootstrap");

  // ---- launch: server up, browser opened with the login URL, no dialog ----
  writeFileSync(guiLog, ""); writeFileSync(openLog, "");
  const l1 = launch();
  const up = await until(() => opened().length >= 1, 15000);
  const pid1 = pidOf(); bgPids.add(pid1);
  check("double-click: server started from the copy, browser opened on the login URL, no dialog", up && pid1 > 0 && alive(pid1) && new RegExp(`^http://127\\.0\\.0\\.1:${PORT}/\\?token=`).test(opened()[0] ?? "") && guiLines().length === 0, `${l1.code} ${l1.out} ${opened()} ${guiLines()} ${read(join(stateOf(C), "server.log")).slice(-800)}`);
  const l2 = launch();
  await until(() => opened().length >= 2, 10000);
  check("second double-click: same server, only another browser tab", opened().length === 2 && pidOf() === pid1, `${l2.out} ${opened().length} ${pidOf()} vs ${pid1}`);
  const st = cli(C, "status");
  check("status from the command line finds the running server", st.code === 0 && st.out.includes(`running (pid ${pid1})`), st.out);
  lap("launch");

  // ---- a copy of the running folder: its own server, the original keeps running ----
  const C2 = join(parent, "APAD copy 2");
  cpSync(C, C2, { recursive: true });
  writeFileSync(cfgOf(C2), `## Portal\n- port: 0\n`);
  writeFileSync(openLog, "");
  launch(C2);
  await until(() => opened().length >= 1, 15000);
  const pid2 = pidOf(C2); bgPids.add(pid2);
  check("folder copied while running: the copy starts its own server, the original keeps running", pid2 > 0 && pid2 !== pid1 && alive(pid1) && alive(pid2) && opened().length === 1, `${pid1} ${pid2} ${read(join(stateOf(C2), "server.log")).slice(-600)}`);
  const s2 = cli(C2, "stop");
  check("stop of the copy stops only the copy", (await until(() => !alive(pid2), 8000)) && alive(pid1), s2.out);

  // ---- QF-05 (Linux; Windows refuses to rename a folder a program runs from): renamed WHILE running ----
  if (!WIN) {
    const CR = C + " renamed";
    require("node:fs").renameSync(C, CR);
    const st2 = cli(CR, "status");
    const tok = decodeURIComponent(read(join(stateOf(CR), "url")).trim().split("token=")[1] ?? "");
    let warn = "", roots: string[] = [];
    await until(async () => { try { const i = await (await fetch(`http://127.0.0.1:${PORT}/api/info`, { headers: { "x-apad-token": tok } })).json() as any; warn = (i.warnings ?? []).join(" "); return /moved or renamed/.test(warn); } catch { return false; } }, 6000);
    try { roots = (await (await fetch(`http://127.0.0.1:${PORT}/api/settings`, { headers: { "x-apad-token": tok } })).json() as any).effective.roots; } catch {}
    check("folder renamed while running: status from the new place finds it, settings kept (not defaults), user told (QF-05)", st2.code === 0 && /moved or renamed/.test(warn) && roots.includes(join(base, "projects")), `${st2.out} ${warn} ${roots}`);
    if (verbose) console.log(read(join(stateOf(CR), "server.log")).slice(-1500));
    // the keeper of runtime/ works in the background at just this time: it never puts the old folder back
    const gone = join(base, "renamed away"), url0 = process.env.APAD_BUN_BASE_URL; process.env.APAD_BUN_BASE_URL = "http://127.0.0.1:9";
    const kept = await (await import("../server/runtimes")).keep(gone); if (url0 === undefined) delete process.env.APAD_BUN_BASE_URL; else process.env.APAD_BUN_BASE_URL = url0;
    check("a folder renamed while running is not put back by what APAD still does for its runtime", !existsSync(gone) && !existsSync(C) && /moved or renamed/.test(kept.this ?? ""), JSON.stringify([kept, existsSync(gone), existsSync(C)]));
    require("node:fs").renameSync(CR, C);
  }

  // ---- stop ----
  const sp = cli(C, "stop");
  check("stop from the command line ends the server (sessions resumable)", (await until(() => !alive(pid1), 8000)) && /stopped|killed/.test(sp.out), sp.out);
  lap("copy/stop");

  // ---- D130 a slow start: waited for while its process runs, said once, never taken for a failed one ----
  { const launchDir = join(C, "PERSONAL", "launch"), fresh = () => { writeFileSync(guiLog, ""); writeFileSync(openLog, ""); }, stop = async () => { const p = pidOf(); cli(C, "stop"); await until(() => !alive(p), 8000); };
    const left = () => readdirSync(launchDir); // nothing stays behind there after any ending: no lock, no start written down
    const noted = () => Number(read(join(launchDir, "starting")).split(" ")[0]) || 0;
    fresh(); writeFileSync(holdFile, "");
    const a = launchAside(C, hold);
    const told = await until(() => startNotes().length > 0 || a.ended()) && startNotes().length === 1, first = noted(); bgPids.add(first);
    const l2 = launch(C, hold), answered = !a.ended() && read(guiLog).split(ALREADY).length === 2; // a second double-click ends with that answer while the first one still waits
    const waits = await never(() => a.ended(), 9000), quiet = guiLines().every((l) => l.includes(ALREADY)) && opened().length === 0; // longer than the 8 s after which a start once counted as failed
    rmSync(holdFile); const codeA = await a.p.exited;
    check("a slow start: after a few seconds one note that APAD is starting, no error while its server is still coming up; then the browser opens; a second double-click meanwhile is told at once that APAD is already starting (D130)",
      told && l2.code === 0 && answered && waits && quiet && codeA === 0 && opened().length === 1 && pidOf() === first && startNotes().length === 1 && left().length === 0, JSON.stringify({ told, answered, left: left(), waits, quiet, codeA, opened: opened().length, first, pid: pidOf(), gui: read(guiLog) }));
    await stop();
    // the guard ran out: true words, the start goes on, and the next double-click waits for that one instead of starting a second
    fresh(); writeFileSync(holdFile, "");
    const b = launch(C, { ...hold, APAD_TEST_START_GUARD_MS: "1" }), late = noted(), says = guiLines().join(" "); bgPids.add(late);
    const c = launchAside(C, hold), told2 = await until(() => startNotes().length > 0 || c.ended()) && !c.ended(), same = noted() === late && alive(late);
    rmSync(holdFile); const codeC = await c.p.exited;
    check("a start that takes longer than the guard: the user reads that it is still trying (not that it stopped); the next double-click waits for it and starts no second server (D130)",
      b.code === 1 && late > 0 && /APAD has been starting for 2 minutes and is not ready yet\. It is still trying\./.test(says) && !/could not start|stopped/.test(says) && left().length === 0 && told2 && same && codeC === 0 && opened().length === 1 && pidOf() === late, JSON.stringify({ b, says, late, told2, same, codeC, opened: opened().length, pid: pidOf(), gui: read(guiLog) }));
    // a restart: held back longer than the 10 s after which the old server once took over again
    const url0 = read(join(stateOf(C), "url")).trim(), b0 = url0.replace(/\/\?.*$/, ""), H = { "x-apad-token": decodeURIComponent(url0.split("token=")[1] ?? "") }; await stop();
    fresh(); launch(C, hold); const old = pidOf(); bgPids.add(old);
    const who = async () => { try { return (await (await fetch(`${b0}/api/alive`)).json() as any).pid as number; } catch { return 0; } };
    writeFileSync(holdFile, ""); const rs = await fetch(`${b0}/api/restart`, { method: "POST", headers: H }).then((r) => r.status).catch(() => 0);
    const down = await until(async () => !(await who())), stays = await never(who, 12_000);
    fresh(); const d = launchAside(C, hold), told3 = await until(() => startNotes().length > 0 || d.ended()) && !d.ended(); // a double-click meanwhile
    rmSync(holdFile); const codeD = await d.p.exited, now = await until(async () => { const p = await who(); return p && p !== old; }) ? await who() : 0; bgPids.add(now);
    const failed = await fetch(`${b0}/api/info`, { headers: H }).then(async (r) => (await r.json() as any).restartFailed).catch((e) => String(e));
    check("a slow restart: waited for while the new server is coming up, never called failed; a double-click meanwhile waits for it too and opens the one server (D130)",
      left().length === 0 && rs === 200 && down && stays && told3 && codeD === 0 && now > 0 && pidOf() === now && failed === "" && opened().length === 1 && (opened()[0] ?? "").startsWith(b0 + "/") && await until(() => !alive(old)) && noted() === 0, JSON.stringify({ rs, down, stays, told3, codeD, old, now, pid: pidOf(), failed, opened: opened().length, gui: read(guiLog), log: read(join(stateOf(C), "server.log")).slice(-300) }));
    await stop();
    // nobody waits any more when such a start ends: it takes its own note away, coming up or not
    fresh(); writeFileSync(holdFile, ""); launch(C, { ...hold, APAD_TEST_START_GUARD_MS: "1" }); const e1 = noted(); bgPids.add(e1); rmSync(holdFile);
    const cameUp = await until(() => !!read(join(stateOf(C), "url")).trim()) && await until(() => !left().length), upPid = pidOf(); await stop();
    writeFileSync(holdFile, ""); launch(C, { ...hold, APAD_TEST_START_GUARD_MS: "1" }); const e2 = noted(); bgPids.add(e2);
    const taken = Bun.serve({ port: PORT, hostname: "127.0.0.1", fetch: () => new Response("other program") }); rmSync(holdFile);
    const endedSelf = await until(() => !alive(e2)); taken.stop(true);
    check("a start nobody waits for any more leaves nothing behind in the launcher's folder, whether it comes up or ends (D130)", e1 > 0 && cameUp && upPid === e1 && e2 > 0 && endedSelf && left().length === 0, JSON.stringify({ e1, cameUp, upPid, e2, endedSelf, left: left() }));
    // stop during a start: waited for, then stopped
    fresh(); writeFileSync(holdFile, ""); const f = launchAside(C, hold); await until(() => noted() > 0); const fp = noted(); bgPids.add(fp);
    const sp = Bun.spawn(WIN ? ["cmd.exe", "/d", "/c", join(C, "apad.cmd"), "stop"] : ["bash", join(C, "apad"), "stop"], { cwd: base, env: withPath(env, pathNoBun), stdout: "pipe", stderr: "ignore", stdin: "ignore", windowsHide: true } as any);
    const early = await never(() => sp.exitCode !== null, 2000); rmSync(holdFile); const so = await new Response(sp.stdout as ReadableStream).text(), sc = await sp.exited, fc = await f.p.exited;
    check("stop during a start: it waits for the start and stops it, never \"not running\" while APAD then comes up; the double-click that waited opens no browser on the stopped APAD and shows no error", early && sc === 0 && /stopped \(pid/.test(so) && await until(() => !alive(fp)) && fc === 0 && opened().length === 0 && guiLines().length === 0 && left().length === 0, JSON.stringify({ early, so, sc, fc, opened: opened(), gui: guiLines(), left: left() }));
    { // the same while the start is one without a browser (at sign-in) and the double-click waits for its turn
      fresh(); writeFileSync(holdFile, ""); const asCli = (...a: string[]) => Bun.spawn(WIN ? ["cmd.exe", "/d", "/c", join(C, "apad.cmd"), ...a] : ["bash", join(C, "apad"), ...a], { cwd: base, env: withPath({ ...env, ...hold }, pathNoBun), stdout: "pipe", stderr: "ignore", stdin: "ignore", windowsHide: true } as any);
      const d1 = asCli("start", "-d"); await until(() => noted() > 0); const dp = noted(); bgPids.add(dp);
      const w = launchAside(C, hold), waited = await until(() => startNotes().length > 0 || w.ended()) && !w.ended(), s1 = asCli("stop"), asked = await until(() => existsSync(join(stateOf(C), "stop-asked")) || s1.exitCode !== null) && s1.exitCode === null;
      rmSync(holdFile); const codes = [await d1.exited, await s1.exited, await w.p.exited], now = pidOf(); if (now) bgPids.add(now);
      check("stop while a start is under way and a double-click waits for its turn: APAD is stopped, no browser opens and nothing is started again", waited && asked && codes[1] === 0 && codes[2] === 0 && await until(() => !alive(dp)) && !(now && alive(now)) && opened().length === 0 && left().length === 0, JSON.stringify({ waited, asked, codes, dp, now, opened: opened(), gui: read(guiLog), left: left() }));
      fresh(); const n = launch(), opens = opened().length === 1; bgPids.add(pidOf()); await stop();
      check("a double-click after that stop starts and opens APAD as ever", n.code === 0 && opens && !existsSync(join(stateOf(C), "stop-asked")), JSON.stringify({ n, opens })); }
    { // the mark of a stop is read by what changed, never as a time: one left by a clock that was ahead stops nothing
      fresh(); writeFileSync(join(stateOf(C), "stop-asked"), `${Date.now() + 3_600_000}\n`); const n = launch(), opens = opened().length === 1; bgPids.add(pidOf()); await stop();
      check("a double-click beside the mark of an earlier stop, also one from a clock that was ahead, starts and opens APAD", n.code === 0 && opens, JSON.stringify({ n, opens })); }
    // a double-click while a restart still closes the sessions
    { const closing = join(base, "closing"); fresh(); launch(C, { APAD_TEST_CLOSE_HOLD: closing }); const old = pidOf(); bgPids.add(old);
      const url = read(join(stateOf(C), "url")).trim(), b1 = url.replace(/\/\?.*$/, ""), H1 = { "x-apad-token": decodeURIComponent(url.split("token=")[1] ?? "") }; writeFileSync(closing, "");
      await fetch(`${b1}/api/restart`, { method: "POST", headers: H1 }); const gone = await until(async () => !(await fetch(`${b1}/api/alive`).then((r) => r.ok, () => false)));
      fresh(); const g = launchAside(C), waited = await until(() => startNotes().length > 0 || g.ended()) && !g.ended() && opened().length === 0 && alive(old);
      rmSync(closing); const code = await g.p.exited, now = pidOf(); bgPids.add(now);
      check("a double-click while a restart is still closing the sessions waits for that restart: no dead address opened, no second server (D130)", gone && waited && code === 0 && opened().length === 1 && now > 0 && now !== old && await until(() => !alive(old)) && left().length === 0, JSON.stringify({ gone, waited, code, opened: opened(), old, now, left: left(), gui: read(guiLog) }));
      await stop(); }
    // a server that ends at once: its own reason without waiting for the guard (120 s here: a wait would end in "still starting"), secrets masked
    const main = join(C, "server", "main.ts"), real = readFileSync(main), dies = (body: string) => { writeFileSync(main, body); fresh(); const r = launch(); return { r, says: guiLines().join(" ") }; };
    const x = dies(`console.error("apad: FAIL — test: the fake address http://someone:fakepw@127.0.0.1/?token=fake-1 cannot be used, password=fake-3 {\\"api_key\\":\\"fake-4\\"} Bearer fake-5-bearer and " + ${JSON.stringify(read(join(stateOf(C), "token")).trim())});process.exit(2);\n`), y = dies('console.log("reading the settings");\nthrow new TypeError("test: broken for http://127.0.0.1/?token=fake-2");\n'), z = dies("process.exit(3);\n");
    const known = read(join(stateOf(C), "token")).trim();
    // a launcher that has given up and only shows its message: the next double-click is served, not told to wait for it
    const msg = join(base, "message"); writeFileSync(msg, ""); writeFileSync(main, "process.exit(3);\n"); fresh();
    const h = launchAside(C, { APAD_TEST_GUI_HOLD: msg }), shows = await until(() => guiLines().length > 0 || h.ended()) && !h.ended();
    writeFileSync(main, real); const k = launch(), served = !h.ended() && opened().length === 1 && !read(guiLog).includes(ALREADY); bgPids.add(pidOf()); rmSync(msg); const hc2 = await h.p.exited;
    check("a double-click while an earlier one only shows its message: APAD starts and opens, it is not told that APAD is already starting (D130)", shows && k.code === 0 && served && hc2 === 1 && left().length === 0, JSON.stringify({ shows, k, served, hc2, left: left(), gui: read(guiLog) }));
    await stop();
    // two such messages open at once: each launcher has its own mark for the Windows starter; closing the later one leaves the earlier one's
    { const m1 = join(base, "message 1"), m2 = join(base, "message 2"), told = () => left().filter((n) => /^told-\d+$/.test(n)).sort(); for (const m of [m1, m2]) writeFileSync(m, ""); writeFileSync(main, "process.exit(3);\n"); fresh();
      const first = launchAside(C, { APAD_TEST_GUI_HOLD: m1 }), one = await until(() => guiLines().length === 1 || first.ended()) && !first.ended(), t1 = told();
      const second = launchAside(C, { APAD_TEST_GUI_HOLD: m2 }), two = await until(() => guiLines().length === 2 || second.ended()) && !second.ended(), t2 = told();
      rmSync(m2); await second.p.exited; const t3 = told(); rmSync(m1); await first.p.exited; writeFileSync(main, real);
      check("two messages open: each launcher marks its own; closing the later one leaves the mark of the earlier one, closing both leaves none (D130)", one && two && t1.length === 1 && t2.length === 2 && t2.includes(t1[0]) && t3.join() === t1.join() && left().length === 0, JSON.stringify({ one, two, t1, t2, t3, left: left() })); }
    // one that was ended with its message open left its mark: the next double-click takes it away
    { const gone = Bun.spawnSync([process.execPath, "-e", ""]).pid; writeFileSync(join(launchDir, `told-${gone}`), ""); fresh(); launch(); bgPids.add(pidOf()); check("a mark left by a launcher that was ended with its message open goes at the next double-click (D130)", opened().length === 1 && left().length === 0, left().join()); await stop(); }
    fresh();
    check("a server that ends at once: the reason it gave is shown at once, also a crash's error, secrets masked; one that said nothing is said to have given no reason (D130)",
      [x, y, z].every((q) => q.r.code === 1 && /could not start/.test(q.says) && !/still starting|fakepw|fake-\d/.test(q.says) && !q.says.includes(known)) && known.length > 20 && /It left this message:\\ntest: .*\\nDouble-click APAD again\. If it stops again, restart the computer and try once more\./.test(x.says) && /the fake address http:\/\/…@127\.0\.0\.1\/\?token=… cannot be used/.test(x.says) && /TypeError: test: broken for/.test(y.says) && /gave no reason\. Double-click APAD again\..* copy the whole APAD folder/.test(z.says) && left().length === 0 && opened().length === 0, JSON.stringify([x, y, z].map((q) => [q.r.code, q.says])));
    lap("slow start");
  }

  // ---- port taken by another program → a free port this time, and a notice ----
  const blocker = Bun.serve({ port: PORT, hostname: "127.0.0.1", fetch: () => new Response("other program") });
  writeFileSync(guiLog, ""); writeFileSync(openLog, "");
  launch();
  await until(() => opened().length >= 1, 20000);
  const port2 = Number((opened()[0] ?? "").match(/:(\d+)\//)?.[1]);
  check("port taken: started on a free port, user told why", !!port2 && port2 !== PORT && /different one this time/.test(read(guiLog)), `${opened()} ${read(guiLog)} ${read(join(stateOf(C), "server.log")).slice(-600)}`);
  cli(C, "stop"); await until(() => !alive(pidOf()), 8000);
  // the same in a folder that was copied while the first one runs: it sets the first one's state aside, and still says why it could not start
  { const mark = join(stateOf(C), "install.json"), was = JSON.parse(read(mark)); writeFileSync(mark, JSON.stringify({ ...was, path: APAD_DIR })); writeFileSync(guiLog, ""); writeFileSync(openLog, ""); const r = launch(); await until(() => opened().length >= 1 || guiLines().some((l) => /could not start/.test(l)), 20000); const p = Number((opened()[0] ?? "").match(/:(\d+)\//)?.[1]);
    check("a copied folder, double-clicked while the first one runs on the port: it starts on a free one at the first try", r.code === 0 && !!p && p !== PORT && readdirSync(stateOf(C)).some((n) => n.startsWith("foreign-")) && /different one this time/.test(read(guiLog)), `${r.code} ${opened()} ${read(guiLog)}`); }
  blocker.stop(true);
  cli(C, "stop"); await until(() => !alive(pidOf()), 8000);

  // ---- broken config → safe mode (portal opens, shows the repair path) ----
  const good = read(cfgOf(C));
  writeFileSync(cfgOf(C), `## Portal\n- port: ${PORT}\n- bind: not-an-address\n`); // port kept valid: never the default 7717 (an APAD already running on this computer may use it)
  writeFileSync(guiLog, ""); writeFileSync(openLog, "");
  launch();
  await until(() => opened().length >= 1, 15000);
  const u = opened()[0] ?? "";
  let safe = false;
  try { const tok = decodeURIComponent(u.split("token=")[1] ?? ""); const r = await fetch(u.replace(/\/\?.*$/, "/api/info"), { headers: { "x-apad-token": tok } }); safe = (await r.json() as any).safe === true; } catch {}
  check("broken config: the portal still opens, in safe mode", safe && guiLines().length === 0, `${u} ${guiLines()}`);
  cli(C, "stop"); await until(() => !alive(pidOf()), 8000);
  writeFileSync(cfgOf(C), good);

  // ---- QF-01: a FILE where PERSONAL/state belongs, and a FILE named PERSONAL ----
  const asideIn = (dir: string, re: RegExp) => { const out: string[] = []; const walk = (d: string) => { for (const n of (() => { try { return readdirSync(d); } catch { return []; } })()) { const p = join(d, n); if (re.test(n)) out.push(p); else if (statSync(p).isDirectory()) walk(p); } }; walk(dir); return out; };
  rmSync(stateOf(C), { recursive: true, force: true }); writeFileSync(stateOf(C), "oops-state");
  writeFileSync(guiLog, ""); writeFileSync(openLog, "");
  launch();
  await until(() => opened().length >= 1, 15000);
  const keptS = asideIn(join(C, "PERSONAL", "backups"), /^state$/).some((p) => read(p) === "oops-state");
  check("a file where PERSONAL/state belongs: set aside into PERSONAL/backups (kept), APAD starts normally (QF-01)", opened().length === 1 && keptS && guiLines().length === 0, `${readdirSync(join(C, "PERSONAL"))} ${guiLines()}`);
  cli(C, "stop"); await until(() => !alive(pidOf()), 8000);
  rmSync(join(C, "PERSONAL"), { recursive: true, force: true }); writeFileSync(join(C, "PERSONAL"), "oops-personal");
  // its settings went with it: an old folder's root config keeps this test on its own port (never the default)
  writeFileSync(join(C, "APAD.config.md"), good);
  writeFileSync(guiLog, ""); writeFileSync(openLog, "");
  launch();
  await until(() => opened().length >= 1, 15000);
  const keptP = [...asideIn(C, /^PERSONAL\.not-a-folder-/)].some((p) => read(p) === "oops-personal");
  check("a file named PERSONAL: set aside (kept), a PERSONAL folder made, APAD starts normally (QF-01)", opened().length === 1 && keptP && statSync(join(C, "PERSONAL")).isDirectory() && guiLines().length === 0, `${readdirSync(C)} ${guiLines()}`);
  cli(C, "stop"); await until(() => !alive(pidOf()), 8000);
  rmSync(join(C, "APAD.config.md"), { force: true }); rmSync(join(C, "state"), { recursive: true, force: true }); putCfg(C, good);
  for (const p of asideIn(C, /^PERSONAL\.not-a-folder-/)) rmSync(p, { force: true });
  lap("port/safe/state");

  // ---- one folder, both systems: the other system's Bun next to this one's; each computer keeps its own state ----
  // D77: the folder is always hybrid — a double-click start fills in the other system's runtime by itself (a stand-in
  // for Bun's release download), this system's stays
  const other = WIN ? "linux" : "windows", otherName = WIN ? "bun" : "bun.exe";
  { const { bunMirror, fakeBin } = await import("./bun-mirror");
    const mir = bunMirror(fakeBin("launch-hybrid")); writeFileSync(openLog, "");
    rmSync(join(C, "runtime", otherName), { force: true }); rmSync(join(C, "runtime", "versions.json"), { force: true });
    launch(C, { APAD_BUN_BASE_URL: mir.url, APAD_RUNTIME_DELAY_MS: "0" });
    const filled = await until(() => existsSync(join(C, "runtime", "versions.json")) && read(join(C, "runtime", otherName)).startsWith("launch-hybrid"), 30000);
    let ver: any = {}; try { ver = JSON.parse(read(join(C, "runtime", "versions.json"))); } catch {}
    mir.stop(); cli(C, "stop"); await until(() => !alive(pidOf()), 8000);
    check(`hybrid folder (D77): a double-click start fills in the runtime for ${other} by itself (checksum verified, same version as this one), this system's kept`, filled && !!ver[otherName] && ver[otherName] === ver[BUN_NAME] && existsSync(join(C, "runtime", BUN_NAME)) && mir.stats.hits === 1, JSON.stringify({ filled, ver, hits: mir.stats.hits, paths: mir.stats.paths.slice(0, 4) }));
  }
  // D79 runtime upgrade, end to end with a real runtime: the folder names a newer Bun; a double-click start fetches it
  // (stand-in mirror serving this computer's real Bun under that version), proves it with the real self-check, and
  // keeps running on the old one; the NEXT start runs on it, the one before kept. A staged runtime that does not start
  // is put back by the launcher and the folder still starts.
  { const { bunMirror, fakeBin } = await import("./bun-mirror"), { bunAsset } = await import("../server/os");
    const rt = join(C, "runtime"), jv = (part = "") => { try { return JSON.parse(read(join(rt, part, "versions.json"))); } catch { return {}; } };
    const health = async () => { const url = read(join(stateOf(C), "url")).trim(), tk = decodeURIComponent(url.split("token=")[1] ?? ""); try { return await (await fetch(`${url.replace(/\/\?.*$/, "")}/api/health`, { headers: { "x-apad-token": tk } })).json() as any; } catch { return null; } };
    const pinFile = join(C, "server", "bun.version"), pin0 = read(pinFile);
    writeFileSync(pinFile, "9.9.9\n");
    const mir = bunMirror(fakeBin("other-9.9.9"), { real: { asset: bunAsset(WIN ? "windows" : "linux")!, name: BUN_NAME, bytes: new Uint8Array(readFileSync(join(rt, BUN_NAME))) } });
    const size0 = statSync(join(rt, BUN_NAME)).size, m0 = statSync(join(rt, BUN_NAME)).mtimeMs; writeFileSync(openLog, "");
    launch(C, { APAD_BUN_BASE_URL: mir.url, APAD_RUNTIME_DELAY_MS: "0" });
    const pidA = pidOf(); bgPids.add(pidA);
    const staged = await until(() => jv("next").checked === BUN_NAME && jv()[otherName] === "9.9.9", 120000); // both are this one job, the other system's file its last step
    const h1 = await health(), vA = jv(), untouched = statSync(join(rt, BUN_NAME)).mtimeMs === m0 && alive(pidA) && pidOf() === pidA;
    check(`runtime upgrade (D79): a running APAD fetches the Bun its version names, proves it with the self-check (this APAD started on it) and only stages it — the server keeps running on the old one; the ${other} file is replaced with the one before kept; Check APAD → Advanced data says so`,
      staged && untouched && vA[BUN_NAME] === Bun.version && jv("next")[BUN_NAME] === "9.9.9" && vA[otherName] === "9.9.9" && read(join(rt, otherName)).startsWith("other-9.9.9") && existsSync(join(rt, "previous", otherName)) && h1?.runtime?.next === "9.9.9" && h1?.runtime?.running === Bun.version && !vA.rejected,
      JSON.stringify({ staged, untouched, vA, next: jv("next"), rt: h1?.runtime, hits: mir.stats.hits }));
    cli(C, "stop"); await until(() => !alive(pidA), 8000); mir.stop();
    // D130: this first start on the new runtime is slow (held back for longer than 8 s): that is never blamed on the runtime
    writeFileSync(guiLog, ""); writeFileSync(holdFile, "");
    const slow = launchAside(C, { APAD_RUNTIME_KEEP: "off", ...hold }); await until(() => startNotes().length > 0 || slow.ended()); const waited = await never(slow.ended, 5000);
    rmSync(holdFile); await slow.p.exited;
    const up2 = await until(() => anyRuns(pidOf()) && !!read(join(stateOf(C), "url")).trim(), 20000), h2 = await health(), vB = jv();
    check("runtime upgrade (D79): the next double-click start runs on the new runtime, also when that start is slow; the one before is kept in runtime/previous; nothing waits any more",
      up2 && waited && !vB.rejected && vB[BUN_NAME] === "9.9.9" && statSync(join(rt, "previous", BUN_NAME)).size === size0 && jv("previous")[BUN_NAME] === Bun.version && !existsSync(join(rt, "next", BUN_NAME)) && /this folder's own/.test(h2?.results?.find((x: any) => x.name === "bun")?.detail ?? "") && h2?.runtime?.previous?.includes(Bun.version),
      JSON.stringify({ up2, waited, vB, prev: jv("previous"), rt: h2?.runtime }));
    cli(C, "stop"); await until(() => !alive(pidOf()), 8000);
    // D130: the first start on a new runtime is not up at the guard: the previous one takes over within that one wait, and the new one is not refused for it
    mkdirSync(join(rt, "next"), { recursive: true }); cpSync(join(rt, BUN_NAME), join(rt, "next", BUN_NAME)); writeFileSync(join(rt, "next", "versions.json"), JSON.stringify({ [BUN_NAME]: "9.9.8", checked: BUN_NAME }));
    writeFileSync(guiLog, ""); writeFileSync(openLog, ""); writeFileSync(holdFile, "");
    const gl = launch(C, { APAD_RUNTIME_KEEP: "off", ...hold, APAD_TEST_START_GUARD_MS: "5000" }), notes = startNotes().length, vG = jv(), going = Number(read(join(C, "PERSONAL", "launch", "starting")).split(" ")[0]) || 0; bgPids.add(going); const lives = alive(going), told5 = guiLines();
    const nx = launchAside(C, { APAD_RUNTIME_KEEP: "off" }); await until(() => startNotes().length > notes || nx.ended()); rmSync(holdFile); const nc = await nx.p.exited;
    check("runtime upgrade (D79, D130): a first start on a new runtime that is still not up at the limit: one notice, one wait, the start goes on on the one before, and the new version is not refused; the next double-click opens it",
      gl.code === 1 && notes === 1 && told5.length === 1 && /still trying/.test(told5[0]) && vG[BUN_NAME] === "9.9.9" && !vG.rejected && going > 0 && lives && nc === 0 && opened().length === 1 && pidOf() === going && !existsSync(join(C, "PERSONAL", "launch", "starting")), JSON.stringify({ gl, notes, told5, vG, going, lives, nc, pid: pidOf(), opened: opened().length }));
    cli(C, "stop"); await until(() => !alive(going), 8000);
    // a staged runtime that cannot start at all (planted): the launcher puts the previous one back at once and APAD starts
    mkdirSync(join(rt, "next"), { recursive: true }); writeFileSync(join(rt, "next", BUN_NAME), fakeBin("broken")); if (!WIN) require("node:fs").chmodSync(join(rt, "next", BUN_NAME), 0o755);
    writeFileSync(join(rt, "next", "versions.json"), JSON.stringify({ [BUN_NAME]: "9.9.7", checked: BUN_NAME }));
    launch(C, { APAD_RUNTIME_KEEP: "off" });
    const up3 = await until(() => anyRuns(pidOf()) && !!read(join(stateOf(C), "url")).trim(), 20000), vC = jv(), h3 = await health();
    check("runtime upgrade (D79): a staged runtime that does not start is put back at the start — APAD starts on the one before, the bad version is remembered and not tried again",
      up3 && vC[BUN_NAME] === "9.9.9" && vC.rejected === "9.9.7" && statSync(join(rt, BUN_NAME)).size === size0 && !existsSync(join(rt, "next", BUN_NAME)) && h3?.runtime?.rejected === "9.9.7",
      JSON.stringify({ up3, vC, rt: h3?.runtime, gui: guiLines().slice(-2) }));
    cli(C, "stop"); await until(() => !alive(pidOf()), 8000);
    if (!WIN) { // one that answers --version but cannot run APAD (a script): the server does not come up → back, started again, refused
      const sh = "#!/bin/sh\n[ \"$1\" = --version ] && { echo 9.9.6; exit 0; }\nexit 1\n#" + "x".repeat(1_100_000) + "\n";
      mkdirSync(join(rt, "next"), { recursive: true }); writeFileSync(join(rt, "next", BUN_NAME), sh, { mode: 0o755 });
      writeFileSync(join(rt, "next", "versions.json"), JSON.stringify({ [BUN_NAME]: "9.9.6", checked: BUN_NAME }));
      // (9.9.7 is the remembered one; a new version may be tried)
      launch(C, { APAD_RUNTIME_KEEP: "off" });
      const up4 = await until(() => anyRuns(pidOf()) && !!read(join(stateOf(C), "url")).trim(), 30000), vD = jv();
      check("runtime upgrade (D79): a new runtime on which the server does not come up → the same double-click starts APAD on the one before, and that version is refused from then on",
        up4 && vD[BUN_NAME] === "9.9.9" && vD.rejected === "9.9.6" && statSync(join(rt, BUN_NAME)).size === size0 && guiLines().every((l) => !/could not start/i.test(l)), JSON.stringify({ up4, vD, gui: guiLines().slice(-2) }));
      cli(C, "stop"); await until(() => !alive(pidOf()), 8000);
    }
    // back to a plain hybrid folder on the real version for the checks below
    writeFileSync(pinFile, pin0 || Bun.version + "\n"); rmSync(join(rt, "previous"), { recursive: true, force: true }); rmSync(join(rt, "next"), { recursive: true, force: true });
    writeFileSync(join(rt, "versions.json"), JSON.stringify({ [BUN_NAME]: Bun.version, [otherName]: Bun.version }));
    lap("runtime upgrade");
  }
  const tok0 = read(join(stateOf(C), "token")).trim();
  const startAs = (m?: string) => { const r = run([join(C, "runtime", BUN_NAME), join(C, "server", "cli.ts"), "start", "-d"], m ? { APAD_TEST_MACHINE: m } : {}); return r; };
  const stopNow = async () => { cli(C, "stop"); await until(() => !alive(pidOf()), 8000); };
  startAs("another-computer"); const tokB = read(join(stateOf(C), "token")).trim(); await stopNow();
  startAs(); const tokA = read(join(stateOf(C), "token")).trim(); await stopNow();
  check("the same folder on another computer: its own token and sessions; back here: this computer's state returns (nothing mixed)", !!tok0 && !!tokB && tokB !== tok0 && tokA === tok0, `${tok0.slice(0, 4)} ${tokB.slice(0, 4)} ${tokA.slice(0, 4)}`);
  lap("both systems");

  // ---- no Git on this computer (Windows without Git for Windows): new project = plain folder, Health suggests Git ----
  const noGitPath = pathNoBun.split(WIN ? ";" : ":").filter((p) => !existsSync(join(p, WIN ? "git.exe" : "git"))).join(WIN ? ";" : ":");
  const ng = { PATH: noGitPath, APAD_PLAYBOOK_DIR: existsSync(join(C, "agentic-pipeline-playbook", "templates")) ? join(C, "agentic-pipeline-playbook") : join(C, "server", "fixtures", "playbook") };
  run([join(C, "runtime", BUN_NAME), join(C, "server", "cli.ts"), "start", "-d"], ng);
  const tokN = decodeURIComponent(read(join(stateOf(C), "url")).trim().split("token=")[1] ?? ""), baseN = read(join(stateOf(C), "url")).trim().replace(/\/\?.*$/, "");
  let npOk = false, gitLine: any = null, npErr = "";
  try {
    const r = await fetch(`${baseN}/api/projects`, { method: "POST", headers: { "x-apad-token": tokN, "content-type": "application/json" }, body: JSON.stringify({ name: "plain-one" }) });
    const j = await r.json() as any; npErr = JSON.stringify(j).slice(0, 300);
    npOk = (r.status === 201 || /could not start/.test(j.error ?? "")) && existsSync(join(base, "projects", "plain-one", "CLAUDE.md")) && !existsSync(join(base, "projects", "plain-one", ".git"));
    const h = await (await fetch(`${baseN}/api/health`, { headers: { "x-apad-token": tokN } })).json() as any;
    gitLine = (h.results ?? []).find((x: any) => x.name === "git");
  } catch (e) { npErr = (e as Error).message; }
  check("no Git installed: a new project is a plain folder (brain stamped, no repository); Check APAD suggests Git", npOk && gitLine?.ok === "warn" && (!WIN || gitLine?.fix === "task:install-git"), `${npErr} ${JSON.stringify(gitLine)}`);
  await stopNow();

  // ---- D60: an old folder (settings and state/ next to the program) moves into PERSONAL/ on its first double-click ----
  const noOtherBun = (src: string) => !(require("node:path").basename(src) === otherName && require("node:path").basename(require("node:path").dirname(src)) === "runtime"); // copies stay small
  const oldFolder = (name: string, port: number) => {
    const d = join(parent, name); cpSync(C, d, { recursive: true, filter: noOtherBun }); rmSync(join(d, "PERSONAL"), { recursive: true, force: true });
    const sid = crypto.randomUUID(), t = new Date(Date.now() - 86400000).toISOString(), tok = `old-token-${crypto.randomUUID()}`;
    writeFileSync(join(d, "APAD.config.md"), `## Portal\n- port: ${port}\n## Projects\n- root: ${join(base, "projects")}\n## Claude\n- config_dir: state/claude\n`);
    mkdirSync(join(d, "state", "screens"), { recursive: true }); mkdirSync(join(d, "state", "claude"), { recursive: true });
    writeFileSync(join(d, "state", "token"), tok + "\n");
    writeFileSync(join(d, "state", "sessions.json"), JSON.stringify({ version: 1, sessions: [{ id: sid, path: join(base, "projects", "plain-one"), name: "plain-one", label: "from the old folder", mode: "new", resumeId: null, extra: [], claudeSessionId: null, transcriptPath: null, startedAt: t, endedAt: t, exitCode: 0, state: "ended" }] }));
    writeFileSync(join(d, "state", "screens", `${sid}.bin`), "old screen\r\n"); writeFileSync(join(d, "state", "claude", ".credentials.json"), "{}");
    return { d, sid, tok };
  };
  const infoOf = async (u: string) => { try { const tk = decodeURIComponent(u.split("token=")[1] ?? ""); const h = { "x-apad-token": tk, "content-type": "application/json" }, b = u.replace(/\/\?.*$/, "");
    return { info: await (await fetch(`${b}/api/info`, { headers: h })).json() as any, sessions: ((await (await fetch(`${b}/api/sessions`, { headers: h })).json()) as any).sessions ?? [], seen: async () => (await fetch(`${b}/api/migration/seen`, { method: "POST", headers: h })).status }; } catch (e) { return null; } };
  {
    const PO = freePort(), o = oldFolder("APAD old", PO);
    writeFileSync(guiLog, ""); writeFileSync(openLog, "");
    launch(o.d);
    await until(() => opened().length >= 1, 15000);
    const u = opened()[0] ?? "", x = await infoOf(u);
    const rootClean = !existsSync(join(o.d, "state")) && !existsSync(join(o.d, "APAD.config.md"));
    const kept = read(join(stateOf(o.d), "token")).trim() === o.tok && existsSync(join(stateOf(o.d), "screens", `${o.sid}.bin`)) && existsSync(join(stateOf(o.d), "claude", ".credentials.json")) && read(cfgOf(o.d)).includes(`- port: ${PO}`);
    const notice = (x?.info?.migration ?? []).join(" ");
    const seen = x ? await x.seen() : 0, after = (await infoOf(u))?.info?.migration ?? null;
    check("old folder migrates on the first double-click: same sign-in link (token) and sessions, root holds no settings or state/, the portal says so once (D60)",
      u.includes(`token=${encodeURIComponent(o.tok)}`) && rootClean && kept && (x?.sessions ?? []).some((z: any) => z.id === o.sid && z.label === "from the old folder") && /one folder named PERSONAL/.test(notice) && /Nothing was deleted/.test(notice) && seen === 200 && after === null && guiLines().length === 0,
      `${u} ${readdirSync(o.d)} kept ${kept} notice "${notice}" seen ${seen} after ${JSON.stringify(after)} ${guiLines()}`);
    cli(o.d, "stop"); await until(() => !alive(pidOf(o.d)), 8000);
    // a server of the old layout still running (the old program, or this one after a copy-over + Restart): its URL
    // opens, nothing moves; after Stop the next double-click moves everything
    const PO2 = freePort(), o2 = oldFolder("APAD old running", PO2);
    // started the way a launcher starts it (detached, the starter exits): never a child of this test (no zombie to mistake for alive)
    run([join(o2.d, "runtime", BUN_NAME), "-e", `const os = await import(${JSON.stringify(join(o2.d, "server", "os.ts"))}); os.spawnDetached([process.execPath, ${JSON.stringify(join(o2.d, "server", "main.ts"))}, "--daemon"], ${JSON.stringify(join(o2.d, "state", "server.log"))}, process.env, ${JSON.stringify(o2.d)});`]);
    await until(() => !!read(join(o2.d, "state", "url")), 10000);
    const old = { pid: Number(read(join(o2.d, "state", "apad.pid")).trim()) || 0 }; bgPids.add(old.pid);
    const oldUrl = read(join(o2.d, "state", "url")).trim(), legacyWarn = ((await infoOf(oldUrl))?.info?.warnings ?? []).join(" ");
    writeFileSync(openLog, ""); writeFileSync(guiLog, "");
    launch(o2.d);
    await until(() => opened().length >= 1, 10000);
    const untouched = opened()[0] === oldUrl && existsSync(join(o2.d, "state", "token")) && existsSync(join(o2.d, "APAD.config.md")) && !existsSync(stateOf(o2.d)) && alive(old.pid);
    const st = cli(o2.d, "stop"); await until(() => !alive(old.pid), 8000);
    writeFileSync(openLog, "");
    launch(o2.d);
    await until(() => opened().length >= 1, 15000);
    const moved = !existsSync(join(o2.d, "state")) && read(join(stateOf(o2.d), "token")).trim() === o2.tok && (opened()[0] ?? "").includes(`token=${encodeURIComponent(o2.tok)}`);
    check("old-layout server still running: the double-click opens its URL and moves nothing (the portal says it moves after a Stop); after Stop the next double-click moves everything (D60)",
      untouched && /move into the PERSONAL folder the next time APAD starts/.test(legacyWarn) && /stopped/.test(st.out) && moved, `untouched ${untouched} warn "${legacyWarn.slice(0, 160)}" stop ${st.out} moved ${moved} ${readdirSync(o2.d)} ${opened()}`);
    cli(o2.d, "stop"); await until(() => !alive(pidOf(o2.d)), 8000);
    if (alive(old.pid)) { try { process.kill(old.pid); } catch {} }
    // an old folder copied from another computer: moved, then set aside inside PERSONAL/state as that computer's
    // (its token and sessions kept there, never used here); this computer starts fresh
    const PO3 = freePort(), o3 = oldFolder("APAD from elsewhere", PO3);
    writeFileSync(join(o3.d, "state", "install.json"), JSON.stringify({ path: "/somewhere/else/APAD", machine: "another-computer" }));
    writeFileSync(openLog, ""); writeFileSync(guiLog, "");
    launch(o3.d);
    await until(() => opened().length >= 1, 15000);
    const fo = (existsSync(stateOf(o3.d)) ? readdirSync(stateOf(o3.d)) : []).find((n) => n.startsWith("foreign-")) ?? "";
    const keptF = !!fo && read(join(stateOf(o3.d), fo, "token")).trim() === o3.tok && read(join(stateOf(o3.d), fo, "sessions.json")).includes(o3.sid) && existsSync(join(stateOf(o3.d), fo, "screens", `${o3.sid}.bin`));
    check("old folder from another computer: moved into PERSONAL/, its token and sessions kept aside there (nothing lost), a fresh sign-in link here (D60 + QC-08)",
      keptF && !existsSync(join(o3.d, "state")) && !(opened()[0] ?? "").includes(encodeURIComponent(o3.tok)) && (opened()[0] ?? "").includes("token=") && read(cfgOf(o3.d)).includes(`- port: ${PO3}`), `${fo} ${keptF} ${readdirSync(o3.d)} ${opened()}`);
    cli(o3.d, "stop"); await until(() => !alive(pidOf(o3.d)), 8000);
    for (const d of [o.d, o2.d, o3.d]) rmSync(d, { recursive: true, force: true });
  }

  // ---- a folder that cannot be written: one plain dialog, nothing created (Linux a-w; Windows a deny ACL) ----
  // an elevated session with the backup/restore privileges enabled (for example an elevated remote session) writes through any
  // permission, so no folder can be made read-only for it: the case is skipped there (said in the output)
  const privBypass = WIN && /SeRestorePrivilege\s.*Enabled/.test(run(["whoami.exe", "/priv"]).out);
  if (privBypass) console.log("  skipped: a folder that cannot be written — this session's backup/restore privileges ignore permissions");
  if ((WIN && !privBypass) || (!WIN && process.getuid?.() !== 0)) {
    const CRO = join(parent, "APAD read-only");
    cpSync(C, CRO, { recursive: true, filter: noOtherBun }); rmSync(join(CRO, "PERSONAL"), { recursive: true, force: true });
    const sid = WIN ? (run(["whoami.exe", "/user", "/fo", "csv", "/nh"]).out.match(/"(S-1-[0-9-]+)"/) ?? [])[1] : "";
    const lock = (on: boolean) => WIN ? run(["icacls.exe", CRO, ...(on ? ["/deny", `*${sid}:(WD,AD)`] : ["/remove:d", `*${sid}`]), "/q"]).code === 0 : (require("node:fs").chmodSync(CRO, on ? 0o555 : 0o755), true);
    writeFileSync(guiLog, ""); writeFileSync(openLog, "");
    const locked = lock(true);
    try { launch(CRO); } finally { lock(false); }
    const g = read(guiLog);
    check("a folder that cannot be written: one plain dialog says to copy APAD somewhere it can save files; nothing created, no server", locked && /PERSONAL folder cannot be written/.test(g) && /Copy the APAD folder to a place where you can save files/.test(g) && !existsSync(join(CRO, "PERSONAL")) && opened().length === 0, `${g} ${readdirSync(CRO)}`);
    rmSync(CRO, { recursive: true, force: true });
  }

  // ---- D85 the real form with nobody to show it to (SSH, a service) never answers "stop"; with a desktop it does when its server is gone ----
  if (WIN) {
    const O = await import(join(C, "server", "os.ts"));
    const f = Bun.spawnSync(O.runningWindowArgv("APAD is running", "test", "Stop APAD"), { env: { ...process.env, APAD_PARENT_PID: "999999", APAD_MSG_TEXT: "test", APAD_MSG_TITLE: "APAD is running", APAD_MSG_YES: "Open portal", APAD_MSG_NO: "Stop APAD" }, stdout: "pipe", stderr: "pipe", stdin: "ignore", windowsHide: true, timeout: CAP_MS } as any);
    const fo = f.stdout.toString().trim(), noDesk = f.exitCode === 3; // 3 = the form could not be shown
    check(`status window: the real form ${noDesk ? "cannot be shown here (no desktop) and says nothing — APAD keeps running" : "closes itself when its server is gone and says so"} (D85)`, noDesk ? fo === "" : /^stop \w+$/.test(fo), `${f.exitCode} out=${fo} err=${f.stderr.toString().slice(0, 200)}`);
  }

  // ---- a double-click while this folder is still starting APAD: told at once, nothing started twice ----
  if (WIN) { // a stand-in for the first start: a Bun process whose command line names this folder's server\cli.ts open
    const first = Bun.spawn([process.execPath, "-e", "await Bun.sleep(3600_000)", join(C, "server", "cli.ts"), "open"], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any);
    await until(() => !!commandLine(first.pid)?.includes("cli.ts"), 20000);
    writeFileSync(guiLog, ""); writeFileSync(openLog, "");
    const l = launch(), still = first.exitCode === null; // the first start never ends by itself: an answer is one that did not wait for it
    check("a second double-click while APAD is still starting: one note that it is starting, no second start, without waiting for the first", l.code === 0 && read(guiLog).includes(ALREADY) && still, `${l.code} ${read(guiLog)}`);
    // two of them, both only showing their message (each has its mark): the double-click starts APAD, also once the later message is closed;
    // with a mark missing its launcher counts as a start under way again
    const later = Bun.spawn([process.execPath, "-e", "await Bun.sleep(3600_000)", join(C, "server", "cli.ts"), "open"], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any), markOf = (p: number) => join(C, "PERSONAL", "launch", `told-${p}`);
    await until(() => !!commandLine(later.pid)?.includes("cli.ts"), 20000);
    const click = () => { writeFileSync(guiLog, ""); writeFileSync(openLog, ""); const r = launch(); return `${r.code} ${opened().length} ${read(guiLog).includes(ALREADY)}`; };
    writeFileSync(markOf(first.pid), ""); const one = click(); writeFileSync(markOf(later.pid), ""); const both = click(); bgPids.add(pidOf());
    rmSync(markOf(later.pid)); later.kill(); await later.exited; const left1 = click(); rmSync(markOf(first.pid)); const none = click();
    first.kill(); cli(C, "stop"); await until(() => !alive(pidOf()), 8000);
    check("double-clicks beside earlier ones that only show their message start and open APAD, also after the later message is closed; one without its mark is a start under way (Windows starter, D130)", JSON.stringify([one, both, left1, none]) === JSON.stringify(["0 0 true", "0 1 false", "0 1 false", "0 0 true"]), JSON.stringify([one, both, left1, none]));
  }

  // ---- D74 the "APAD is running" window: one window, never back after a click, never a tab by itself ----
  { // a stand-in window (APAD_TEST_WINDOW) speaks the form's protocol: "open" per click, then "stop"; its plan comes
    // from a file, one line per window shown. Every start is logged with its pid.
    const W = join(base, "win"), plan = join(W, "plan"), wlog = join(W, "starts.log"), sw = join(W, "standin.ts");
    mkdirSync(W, { recursive: true });
    writeFileSync(sw, `const fs = require("node:fs"); const kind = process.argv[2];
fs.appendFileSync(${JSON.stringify(wlog)}, JSON.stringify({ kind, pid: process.pid, title: process.env.APAD_MSG_TITLE, text: process.env.APAD_MSG_TEXT }) + "\\n");
const lines = fs.readFileSync(${JSON.stringify(plan)}, "utf8").split("\\n"); const step = (lines.shift() || "hold").trim(); fs.writeFileSync(${JSON.stringify(plan)}, lines.join("\\n"));
if (step === "hold") { setInterval(() => {}, 1e6); } else { for (const a of step.split(",")) { console.log(a); await Bun.sleep(150); } }`);
    const starts = () => read(wlog).split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const CW = join(base, "winst"), cfgW = join(W, "cfg.md");
    writeFileSync(cfgW, `## Portal\n- port: 0\n## Projects\n- root: ${join(base, "projects")}\n`);
    const bunW = existsSync(join(C, "runtime", BUN_NAME)) ? join(C, "runtime", BUN_NAME) : process.execPath;
    const startW = (p: string) => { writeFileSync(plan, p); writeFileSync(wlog, ""); writeFileSync(openLog, ""); rmSync(CW, { recursive: true, force: true }); mkdirSync(CW, { recursive: true });
      const e = withPath({ ...env, APAD_TEST_WINDOW: sw }, process.env.PATH ?? ""); delete (e as any).APAD_GUI_LOG;
      const pr = Bun.spawn([bunW, join(C, "server", "main.ts"), "--config", cfgW, "--state", CW, "--daemon"], { env: e, stdout: "ignore", stderr: "ignore", stdin: "ignore" }); bgPids.add(pr.pid); return pr; };
    // Open portal three times, then Stop: three tabs (no more), one window shown once, the server stopped
    const p1 = startW("open,open,open,stop");
    const gone1 = await until(() => !alive(p1.pid), 15000);
    await Bun.sleep(600);
    check("status window: each Open portal opens exactly one tab, the window is never shown again, Stop stops APAD (D74)",
      gone1 && opened().length === 3 && starts().length === 1 && starts()[0].kind === "running" && /double-click APAD again|Open portal opens/.test(starts()[0].text), JSON.stringify({ gone1, opened: opened().length, starts: starts() }));
    // a window that only stays: nothing is opened by itself
    const p2 = startW("hold");
    await until(() => starts().length === 1, 10000); bgPids.add(starts()[0]?.pid); await Bun.sleep(2500);
    const quiet = opened().length === 0 && starts().length === 1;
    // restart: the old window goes, exactly one new one (for the new server)
    const url2 = read(join(CW, "url")).trim(); if (!url2) throw new Error(`the status window server (pid ${p2.pid}, ${alive(p2.pid) ? "running" : "ended"}) has given no address`);
    const tk2 = decodeURIComponent(url2.split("token=")[1] ?? ""), b2 = url2.replace(/\/\?.*$/, "");
    const rr = await fetch(`${b2}/api/restart`, { method: "POST", headers: { "x-apad-token": tk2, "content-type": "application/json" }, body: "{}" }).then((r) => r.status).catch(() => 0);
    const two = await until(() => starts().length === 2, 20000); bgPids.add(starts()[1]?.pid);
    await until(() => !alive(starts()[0].pid), 5000);
    const newPid = Number(read(join(CW, "apad.pid")).trim()) || 0; if (newPid) bgPids.add(newPid);
    check("status window: shows nothing by itself; a restart leaves exactly one window, the new server's (D74)",
      quiet && rr === 200 && two && !alive(starts()[0].pid) && alive(starts()[1]?.pid) && alive(newPid) && newPid !== p2.pid && opened().length === 0, JSON.stringify({ quiet, rr, two, starts: starts(), newPid, opened: opened().length }));
    // the server killed outright (no clean stop): its window does not outlive it (Linux: the wrapper; Windows: the form's timer)
    if (!WIN) {
      try { process.kill(newPid, "SIGKILL"); } catch {}
      const wgone = await until(() => !alive(starts()[1]?.pid), 6000);
      check("status window: a server killed outright leaves no window behind (D74)", wgone, JSON.stringify(starts()));
    } else { cli(C, "stop"); if (alive(newPid)) try { process.kill(newPid); } catch {} }
    // the argv behind the real windows: one Stop button on Linux; on Windows Open portal is a click handler (the form stays)
    const { runningWindowArgv } = await import("../server/os");
    const wa = runningWindowArgv("APAD is running", "t", "Stop APAD", true)?.join(" ") ?? "";
    check("status window: Windows form keeps itself visible (ShowWindow), Open portal is a click handler (no DialogResult), it closes when the server is gone",
      /ShowWindow\(\$f\.Handle, 5\)/.test(wa) && /\$y\.add_Click/.test(wa) && !/\$y\.DialogResult/.test(wa) && /APAD_PARENT_PID/.test(wa) && !/AcceptButton/.test(wa), wa);
    lap("status window");
  }
  // ---- long path (> 260 characters) ----
  let deep = join(base, "long");
  while (deep.length < 270) deep = join(deep, "a-rather-long-folder-name-for-testing");
  const CL = join(deep, "APAD");
  try {
    cpSync(C, CL, { recursive: true });
    rmSync(stateOf(CL), { recursive: true, force: true });
    writeFileSync(cfgOf(CL), `## Portal\n- port: 0\n`);
    writeFileSync(openLog, ""); writeFileSync(guiLog, "");
    // Windows Script Host cannot open a script under a path that long, so the long-path check runs APAD's own
    // launcher code (what the .vbs hands over to) directly
    const direct = (c: string) => run([existsSync(join(C, "runtime", BUN_NAME)) ? join(C, "runtime", BUN_NAME) : process.execPath, join(CL, "server", "cli.ts"), c]);
    const ll = WIN ? direct("open") : launch(CL);
    const okL = await until(() => opened().length >= 1, 15000);
    check(`long path (${CL.length} characters): APAD starts`, okL, `${ll.out} ${guiLines()} ${read(join(stateOf(CL), "server.log")).slice(-400)}`);
    const deepPid = pidOf(CL), sl = WIN ? direct("stop") : cli(CL, "stop"); // cmd.exe opens no script under a path that long either
    check(`long path (${CL.length} characters): APAD stops`, deepPid > 0 && await until(() => !alive(deepPid), 8000), `pid ${deepPid} ${sl.out}`);
  } catch (e) { check(`long path (${CL.length} characters): APAD starts`, false, (e as Error).message); }
  lap("long path");
} finally {
  for (const d of [C, join(parent, "APAD copy 2"), join(parent, "APAD old"), join(parent, "APAD old running"), join(parent, "APAD from elsewhere")]) { const p = pidOf(d); if (p && anyRuns(p) && commandLine(p)?.includes("main.ts")) { try { process.kill(p); } catch {} } }
  bgPids.end("SIGTERM");
  await Bun.sleep(300);
  try { rmSync(base, { recursive: true, force: true }); } catch {}
}
const failed = results.filter((r) => !r[0]);
console.log(`apad launch-test (${WIN ? "Windows" : "Linux"}): ${failed.length ? "FAIL" : "PASS"} — ${results.length - failed.length}/${results.length} checks in ${((performance.now() - T0) / 1000).toFixed(1)}s${failed.length ? `; failed: ${failed.map((f) => f[1]).join("; ")}` : ""}`);
process.exit(failed.length ? 1 : 0);
