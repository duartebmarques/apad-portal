// bun tools/window-real-test.ts [--only a,b] [-v] — the "APAD is running" window on the REAL desktop (Linux, D80).
// MANUAL: never part of a suite. It shows real windows for a few seconds each, so every case runs only right after
// the playbook's `bin/idle-check user` says OK (the first one may wait a minute; BUSY → the remaining cases are
// skipped and named). Everything it opens it closes; a server it starts lives in a scratch folder on its own port.
// Cases: k-close (kdialog, the window's close box), k-stop (kdialog, the Stop APAD button), z-close / z-stop (the
// same with zenity: a search path without kdialog), z-ask (the "Stop APAD?" question on zenity → Keep running).
// The close box = the window manager's close request (a KWin script, by the window's own process id: never
// another window with the same title), so the close-box cases need KWin scripting: they are skipped (not failed)
// when org.kde.KWin is not on the session bus. A button = its accessibility action (AT-SPI), no pointer or key input.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

if (process.platform !== "linux") { console.log("apad window-real-test: Linux only (the Windows form is checked in a Windows desktop session)"); process.exit(0); }
const APAD_DIR = resolve(import.meta.dir, "..");
const verbose = process.argv.includes("-v");
const onlyAt = process.argv.indexOf("--only"), only = onlyAt > 0 ? (process.argv[onlyAt + 1] ?? "").split(",") : null;
const results: [boolean | null, string, string][] = [];
const check = (name: string, ok: boolean | null, detail = "") => { results.push([ok, name, detail]); console.log(`${ok === null ? "skip" : ok ? "ok  " : "FAIL"} ${name}${ok !== true || verbose ? ` — ${detail.slice(0, 700)}` : ""}`); };
const until = async (f: () => boolean | Promise<boolean>, ms: number) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await Bun.sleep(100); } return !!(await f()); };
const alive = (pid: number) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const sh = (argv: string[], env?: Record<string, string>) => { const r = Bun.spawnSync(argv, { stdout: "pipe", stderr: "pipe", env: env ?? process.env as any, timeout: 90000 }); return { code: r.exitCode, out: (r.stdout.toString() + r.stderr.toString()).trim() }; };

const base = mkdtempSync(join(tmpdir(), "apad-window-"));
// the on-screen gate, before EVERY window
let waited = false;
function idle(): string | null {
  const r = sh([join(APAD_DIR, "agentic-pipeline-playbook", "bin", "idle-check"), "user", ...(waited ? [] : ["--wait", "60"])]); waited = true;
  return r.code === 0 ? null : r.out.split("\n").pop() ?? "BUSY";
}
// a search path without kdialog (everything else as it is): the zenity path
const noKdialog = join(base, "path-without-kdialog"); mkdirSync(noKdialog);
for (const d of (process.env.PATH ?? "").split(":")) { try { for (const n of readdirSync(d)) if (n !== "kdialog" && !existsSync(join(noKdialog, n))) { try { symlinkSync(join(d, n), join(noKdialog, n)); } catch {} } } catch {} }
const cleanEnv = (zenity: boolean) => {
  const e: Record<string, string> = {}; for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^APAD_(TEST_NO_OPEN|GUI_LOG|GUI_ANSWER|NO_STATUS_WINDOW|TEST_WINDOW|OPENER_LOG)$/.test(k)) e[k] = v;
  return { ...e, APAD_NO_FETCH: "1", APAD_HUD_AUTO: "off", APAD_RUNTIME_KEEP: "off", APAD_NATIVE_USAGE: "off", APAD_PROBE_CAPS: "off", APAD_PLAYBOOK_DIR: join(base, "no-playbook"),
    QT_LINUX_ACCESSIBILITY_ALWAYS_ON: "1", ...(zenity ? { PATH: noKdialog } : {}) };
};
/** The dialog process below `root` (the server's window wrapper → kdialog / zenity). */
function windowPid(root: number): { pid: number; tool: string } | null {
  const kids = (p: number): number[] => { try { return read(`/proc/${p}/task/${p}/children`).trim().split(/\s+/).filter(Boolean).map(Number); } catch { return []; } };
  const walk = (p: number): { pid: number; tool: string } | null => { for (const k of kids(p)) { const c = read(`/proc/${k}/comm`).trim(); if (c === "kdialog" || c === "zenity") return { pid: k, tool: c }; const d = walk(k); if (d) return d; } return null; };
  return walk(root);
}
/** Is KWin on the session bus (its scripting drives the close box)? */
let kwinKnown: boolean | null = null;
function kwinOnBus(): boolean {
  if (kwinKnown !== null) return kwinKnown;
  const q = Bun.which("qdbus6") ?? Bun.which("qdbus");
  if (q) { const r = sh([q]); if (r.code === 0) return (kwinKnown = r.out.split("\n").some((l) => l.trim() === "org.kde.KWin")); }
  if (Bun.which("dbus-send")) return (kwinKnown = /boolean true/.test(sh(["dbus-send", "--session", "--print-reply", "--dest=org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus.NameHasOwner", "string:org.kde.KWin"]).out));
  return (kwinKnown = false);
}
/** The window's close box: KWin asks the window of process `pid` to close (what a click on × does). */
function closeBox(pid: number): string {
  const f = join(base, `close-${pid}.js`), name = `apad-window-test-${pid}`;
  writeFileSync(f, `var ws = workspace.windowList ? workspace.windowList() : workspace.clientList();\nfor (var i = 0; i < ws.length; i++) { if (ws[i].pid === ${pid}) ws[i].closeWindow(); }\n`);
  const q = Bun.which("qdbus6") ?? Bun.which("qdbus") ?? "qdbus";
  const id = sh([q, "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadScript", f, name]);
  const run = sh([q, "org.kde.KWin", `/Scripting/Script${id.out.trim()}`, "org.kde.kwin.Script.run"]);
  sh([q, "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", name]);
  return `script ${id.out.trim()}${run.code === 0 ? "" : ` (${run.out})`}`;
}
/** A button of process `pid`'s window pressed through the accessibility interface (no pointer, no keys). */
function pressButton(pid: number, label: string): string {
  const py = `import sys, gi\ngi.require_version('Atspi', '2.0')\nfrom gi.repository import Atspi\npid, label = int(sys.argv[1]), sys.argv[2]\ndef walk(a, d=0):\n    if a is None or d > 25: return None\n    try:\n        if a.get_role_name() in ('push button', 'button') and (a.get_name() or '').replace('_', '').replace('&', '') == label: return a\n        for i in range(a.get_child_count()):\n            r = walk(a.get_child_at_index(i), d + 1)\n            if r: return r\n    except Exception: return None\n    return None\ndesk = Atspi.get_desktop(0)\nfor i in range(desk.get_child_count()):\n    app = desk.get_child_at_index(i)\n    try:\n        if app is None or app.get_process_id() != pid: continue\n    except Exception: continue\n    b = walk(app)\n    if b:\n        print('pressed' if b.do_action(0) else 'no action'); sys.exit(0)\nprint('button not found'); sys.exit(1)\n`;
  let last = "";
  for (let i = 0; i < 20; i++) { const r = Bun.spawnSync(["python3", "-c", py, String(pid), label], { stdout: "pipe", stderr: "ignore", timeout: 30000 }); last = r.stdout.toString().trim().split("\n").pop() ?? ""; if (r.exitCode === 0) return last; Bun.sleepSync(300); }
  return last;
}
const freePort = () => { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); const p = s.port; s.stop(true); return p; };

/** One real server (--daemon → the real window), then `act` on its window; passes when the server stops by itself. */
async function serverCase(id: string, zenity: boolean, how: "close" | "stop") {
  if (only && !only.includes(id)) return;
  const tool = zenity ? "zenity" : "kdialog", name = `${tool}: ${how === "close" ? "closing the box with the window's close button" : "the Stop APAD button"} stops APAD`;
  if (!Bun.which(tool)) return check(name, null, `${tool} is not installed`);
  if (how === "close" && !kwinOnBus()) return check(name, null, "the close box is driven by KWin scripting, and org.kde.KWin is not on the session bus");
  const busy = idle(); if (busy) return check(name, null, `not run: ${busy}`);
  const d = join(base, id), st = join(d, "state"), cfg = join(d, "settings.md"), log = join(d, "server.log"); mkdirSync(join(d, "projects"), { recursive: true });
  writeFileSync(cfg, `## Portal\n- port: ${freePort()}\n## Projects\n- root: ${join(d, "projects")}\n`);
  const srv = Bun.spawn([process.execPath, join(APAD_DIR, "server", "main.ts"), "--config", cfg, "--state", st, "--daemon"], { env: cleanEnv(zenity), stdin: "ignore", stdout: Bun.file(log), stderr: Bun.file(log), cwd: d });
  let w: { pid: number; tool: string } | null = null, did = "";
  try {
    const shown = await until(() => !!(w = windowPid(srv.pid)), 15000);
    if (!shown || !w) return check(name, false, `no window process appeared; log: ${read(log).slice(-300)}`);
    await Bun.sleep(2500); // on screen, and past the "could not be shown" window of 1.5 s
    const still = alive((w as any).pid) && alive(srv.pid);
    did = how === "close" ? closeBox((w as any).pid) : pressButton((w as any).pid, "Stop APAD");
    const stopped = await until(() => !alive(srv.pid), 12000);
    const line = (read(log).match(/window was closed or Stop APAD was pressed \(([^)]*)\)/) ?? [])[1] ?? "";
    check(name, (w as any).tool === tool && still && stopped && !alive((w as any).pid) && !existsSync(join(st, "apad.pid")) && line.startsWith(tool), JSON.stringify({ tool: (w as any).tool, shownFor: "2.5 s", did, stopped, ended: line }));
  } finally { if (w && alive((w as any).pid)) { try { process.kill((w as any).pid); } catch {} } if (alive(srv.pid)) { try { process.kill(srv.pid, "SIGKILL"); } catch {} } }
}
/** The "Stop APAD?" question on zenity: Keep running → "no" (APAD keeps running). */
async function askCase() {
  if (only && !only.includes("z-ask")) return;
  const name = "zenity: the \"Stop APAD?\" question — Keep running answers no";
  if (!Bun.which("zenity")) return check(name, null, "zenity is not installed");
  const busy = idle(); if (busy) return check(name, null, `not run: ${busy}`);
  const code = `const os = await import(${JSON.stringify(join(APAD_DIR, "server", "os.ts"))}); const a = os.askWindow("Stop APAD?", "1 session is still running. Stopping APAD ends it (it can be resumed later). [APAD window test]", "Stop APAD", "Keep running"); console.log("answer=" + await a.answer);`;
  const p = Bun.spawn([process.execPath, "-e", code], { env: cleanEnv(true), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let w: { pid: number; tool: string } | null = null;
  try {
    const shown = await until(() => !!(w = windowPid(p.pid)), 15000);
    if (!shown || !w) return check(name, false, "no window process appeared");
    await Bun.sleep(2000);
    const did = pressButton((w as any).pid, "Keep running");
    const out = await Promise.race([new Response(p.stdout).text(), Bun.sleep(10000).then(() => "")]);
    check(name, (w as any).tool === "zenity" && /answer=no/.test(out), JSON.stringify({ tool: (w as any).tool, did, out: out.trim() }));
  } finally { if (w && alive((w as any).pid)) { try { process.kill((w as any).pid); } catch {} } try { p.kill(); } catch {} }
}

try {
  await serverCase("k-close", false, "close");
  await serverCase("k-stop", false, "stop");
  await serverCase("z-close", true, "close");
  await serverCase("z-stop", true, "stop");
  await askCase();
} finally { await Bun.sleep(300); try { rmSync(base, { recursive: true, force: true }); } catch {} }
const f = results.filter((r) => r[0] === false), sk = results.filter((r) => r[0] === null);
console.log(`apad window-real-test: ${f.length ? "FAIL" : "PASS"} — ${results.filter((r) => r[0] === true).length}/${results.length} checks${sk.length ? `, ${sk.length} skipped` : ""}`);
process.exit(f.length ? 1 : 0);
