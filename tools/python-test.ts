// bun tools/python-test.ts [-v] — SPEC D105: Python for the playbook's tools without a click (`server/python.ts`,
// `pythonArgv()` in server/os.ts, the start-up task in server/main.ts). A stand-in download server (python.org's API on
// Windows, the python-build-standalone release layout on Linux) and stand-in Pythons; temp home, nothing real is
// downloaded or installed. In the selftest as phase `python`; both systems. One line per check; exit 1 on a failure.
process.env.APAD_TEST = "1";
import "./help";
import { checker } from "./suite";
import { chmodSync, existsSync, linkSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
import { startTestServer } from "./test-server";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const APAD_DIR = resolve(import.meta.dir, "..");
const WIN = process.platform === "win32";
const results: boolean[] = [];
const check = checker("python", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-python-")));
import { CAP_MS, until } from "./wait";
const servers: { proc: ReturnType<typeof Bun.spawn> }[] = [];

// ---- stand-in Pythons: a script on Linux, one compiled program (its answer in <name>.json beside it) on Windows ----
let exeBuilt = "";
/** `gate`: it answers only once that file is there */
async function standInPython(dir: string, line: string, name = WIN ? "python.exe" : "python3", gate = "") {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, name);
  if (!WIN) { writeFileSync(f, `#!/bin/sh\n${gate ? `while [ ! -e "${gate}" ]; do /bin/sleep 0.1; done\necho "${line}"; exit 0\n` : ""}[ "$1" = --version ] && { echo "${line}" ${/Python 2/.test(line) ? ">&2" : ""}; exit 0; }\necho "stand-in python $*"\n`); chmodSync(f, 0o755); return f; }
  if (!exeBuilt) {
    const src = join(base, "py-src.ts"); exeBuilt = join(base, "py-base.exe");
    writeFileSync(src, `const k = JSON.parse(require("node:fs").readFileSync(process.execPath.replace(/\\.exe$/i, ".json"), "utf8"));\nif (k.gate) { while (!require("node:fs").existsSync(k.gate)) Bun.sleepSync(100); console.log(k.line); process.exit(0); }\nif (process.argv[2] === "--version") { (k.err ? console.error : console.log)(k.line); process.exit(0); }\nconsole.log("stand-in python");\n`);
    const b = Bun.spawnSync([process.execPath, "build", "--compile", src, "--outfile", exeBuilt], { stdout: "pipe", stderr: "pipe" });
    if (b.exitCode !== 0) throw new Error("could not build the stand-in python: " + b.stderr.toString());
  }
  try { linkSync(exeBuilt, f); } catch { copyFileSync(exeBuilt, f); }
  writeFileSync(f.replace(/\.exe$/i, ".json"), JSON.stringify({ line, err: /Python 2/.test(line), gate }));
  return f;
}

// ---- the archive the stand-in server hands out (what the real publisher's looks like inside) ----
const VER = "3.12.9", TAG = "20990101";
async function archive(): Promise<{ bytes: Uint8Array; name: string }> {
  const d = join(base, "arch"); rmSync(d, { recursive: true, force: true });
  if (WIN) {
    await standInPython(join(d, "x"), `Python ${VER}`);
    const z = join(base, "p.zip"); rmSync(z, { force: true });
    const r = Bun.spawnSync([join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), "-a", "-cf", z, "-C", join(d, "x"), "."], { stdout: "pipe", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error("zip: " + r.stderr.toString());
    return { bytes: new Uint8Array(readFileSync(z)), name: `python-${VER}-embed-${process.arch === "arm64" ? "arm64" : "amd64"}.zip` };
  }
  await standInPython(join(d, "python", "bin"), `Python ${VER}`);
  const t = join(base, "p.tar.gz");
  const r = Bun.spawnSync(["tar", "-czf", t, "-C", d, "python"], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error("tar: " + r.stderr.toString());
  return { bytes: new Uint8Array(readFileSync(t)), name: `cpython-${VER}+${TAG}-${process.arch === "arm64" ? "aarch64" : "x86_64"}-unknown-linux-gnu-install_only_stripped.tar.gz` };
}
const sha = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");

/** A .tar.gz made here byte by byte (ustar headers), so names no tar program would write can be tried: [name, type
 *  ("0" file, "5" folder, "2" symlink, "1" hard link, "3" device), link target or file text]. */
function craftedTar(entries: [string, string, string][]): Uint8Array {
  const blocks: Uint8Array[] = [], enc = new TextEncoder();
  for (const [name, type, x] of entries) {
    const h = new Uint8Array(512), put = (o: number, v: string) => h.set(enc.encode(v), o), data = type === "0" ? enc.encode(x) : new Uint8Array(0);
    put(0, name); put(100, "0000755\0"); put(108, "0000000\0"); put(116, "0000000\0"); put(124, data.length.toString(8).padStart(11, "0") + "\0"); put(136, "00000000000\0");
    put(156, type); if (type === "1" || type === "2") put(157, x); put(257, "ustar\0"); put(263, "00");
    put(148, "        "); let sum = 0; for (const b of h) sum += b; put(148, sum.toString(8).padStart(6, "0") + "\0 ");
    blocks.push(h); if (data.length) { const d = new Uint8Array(Math.ceil(data.length / 512) * 512); d.set(data); blocks.push(d); }
  }
  blocks.push(new Uint8Array(1024));
  const all = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0)); let o = 0; for (const b of blocks) { all.set(b, o); o += b.length; }
  return Bun.gzipSync(all);
}

/** mode: good | badsum | fail (every request answers 500). requests = what it was asked. alt: other archive bytes. */
function standInServer(a0: { bytes: Uint8Array; name: string }) {
  const st = { mode: "good" as "good" | "badsum" | "fail", requests: [] as string[], alt: null as Uint8Array | null };
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) {
    const u = new URL(req.url); st.requests.push(u.pathname);
    const a = st.alt ? { ...a0, bytes: st.alt } : a0;
    if (st.mode === "fail") return new Response("down", { status: 500 });
    const sum = st.mode === "badsum" ? "0".repeat(64) : sha(a.bytes);
    if (u.pathname === "/rel/latest/download/SHA256SUMS")
      return new Response([`${"1".repeat(64)}  cpython-3.16.0a2+${TAG}-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz`, `${sum}  ${a.name}`, `${"2".repeat(64)}  cpython-3.11.1+${TAG}-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz`].join("\n") + "\n");
    if (u.pathname === `/rel/download/${TAG}/${encodeURIComponent(a.name)}` || u.pathname === `/rel/download/${TAG}/${a.name}`) return new Response(a.bytes);
    if (u.pathname === "/api/release/") return Response.json([{ name: `Python ${VER}`, release_date: "2099-01-01", resource_uri: `${u.origin}/api/release/7/` }]);
    if (u.pathname === "/api/release_file/") return Response.json([{ url: `${u.origin}/files/${a.name}`, sha256_sum: sum }]);
    if (u.pathname === `/files/${a.name}`) return new Response(a.bytes);
    return new Response("no", { status: 404 });
  } });
  return { st, url: `http://127.0.0.1:${srv.port}`, stop: () => srv.stop(true) };
}

const pyDirOf = (home: string) => WIN ? join(home, "AppData", "Local", "Programs", "apad-python") : join(home, ".local", "share", "apad-python");
const exeOf = (home: string) => WIN ? join(pyDirOf(home), "python.exe") : join(pyDirOf(home), "bin", "python3");
const envFor = (home: string, mirror: string | null, sysDirs: string) => {
  const e: Record<string, string> = { ...process.env as any, APAD_TEST: "1", HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, "AppData", "Local"), APPDATA: join(home, "AppData", "Roaming"),
    APAD_TEST_PYTHON_DIRS: sysDirs, APAD_NO_FETCH: "1", APAD_HUD_AUTO: "off", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_NO_STATUS_WINDOW: "1", APAD_TEST_NO_OPEN: "1", APAD_RUNTIME_KEEP: "off", APAD_TEST_WRITE_TRACE: "" };
  delete e.XDG_DATA_HOME; delete e.XDG_CONFIG_HOME; delete e.APAD_TEST_PY_API; delete e.APAD_TEST_PY_BASE; delete e.CLAUDE_CONFIG_DIR;
  if (mirror) { e.APAD_TEST_PY_API = `${mirror}/api`; e.APAD_TEST_PY_BASE = `${mirror}/rel`; }
  if (!existsSync(join(APAD_DIR, "agentic-pipeline-playbook", "templates", "project"))) e.APAD_PLAYBOOK_DIR = join(APAD_DIR, "server", "fixtures", "playbook");
  return e;
};
mkdirSync(join(base, "nothing"), { recursive: true });
const NONE = "-"; // APAD_TEST_PYTHON_DIRS: search no folder for a system Python

async function startServer(home: string, st: string, env: Record<string, string>) {
  mkdirSync(home, { recursive: true }); mkdirSync(join(base, "projects"), { recursive: true });
  const cfg = join(base, `cfg-${servers.length}.md`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${join(base, "projects")}\n## Claude\n- command: ${join(base, "no-claude")}\n`);
  const { proc, base: b, token: tok, log } = await startTestServer({ config: cfg, state: st, env, onProc: (proc) => servers.push({ proc }) });
  const api = async (p: string) => { const r = await fetch(b + p, { headers: { authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(CAP_MS) }); return r.json() as any; };
  const tasks = async () => ((await api("/api/sessions")).sessions as any[]).filter((s) => s.taskId === "install-python" || JSON.stringify(s).includes("install-python"));
  const health = async () => ((await api("/api/health")).results as any[] ?? []).find((l) => l.name === "python");
  const stop = async () => { try { await fetch(b + "/api/stop", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", origin: b }, body: "{}" }); } catch {} await Promise.race([proc.exited, Bun.sleep(8000)]); try { proc.kill(); } catch {} };
  return { api, tasks, health, stop, log };
}

try {
  const PY = await import(join(APAD_DIR, "server", "python.ts"));
  const OS = await import(join(APAD_DIR, "server", "os.ts"));

  { // the choice among a release's builds
    const sums = ["a", "b", "c", "d", "e", "f"].map((c) => c.repeat(64));
    const list = [`${sums[0]}  cpython-3.13.5+20990101-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz`, `${sums[1]}  cpython-3.16.0a2+20990101-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz`,
      `${sums[2]}  cpython-3.14.2+20990101-x86_64-unknown-linux-gnu-freethreaded-install_only_stripped.tar.gz`, `${sums[3]}  cpython-3.14.1+20990101-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz`,
      `${sums[4]}  cpython-3.13.12+20990101-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz`, `${sums[5]}  cpython-3.14.1+20990101-x86_64-unknown-linux-gnu-install_only.tar.gz`].join("\n");
    const x = PY.pickLinuxBuild(list, "x86_64", "gnu"), a = PY.pickLinuxBuild(list, "aarch64", "gnu"), m = PY.pickLinuxBuild(list, "x86_64", "musl");
    check("Linux build choice: the newest stable version for this processor (no pre-release, no free-threaded build, the stripped install-only archive)",
      x?.name === "cpython-3.13.12+20990101-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz" && x.sha === sums[4] && x.tag === "20990101" && a?.v.join(".") === "3.14.1" && m === null, JSON.stringify([x, a, m]));
  }
  { // what counts as a usable Python
    const d = join(base, "vers"); const ok = await standInPython(join(d, "ok"), "Python 3.12.1"), two = await standInPython(join(d, "two"), "Python 2.7.18"), old = await standInPython(join(d, "old"), "Python 3.6.9");
    check(`a usable Python: 3.${PY.PY_MIN[1]} or newer that answers; Python 2 and 3.6 are not`, PY.pythonVersion([ok]) === "3.12.1" && PY.pythonVersion([two]) === null && PY.pythonVersion([old]) === null && PY.pythonVersion([join(d, "nope")]) === null,
      JSON.stringify([PY.pythonVersion([ok]), PY.pythonVersion([two]), PY.pythonVersion([old])]));
    const sv = process.env.APAD_TEST_PYTHON_DIRS, sv2 = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: process.env.LOCALAPPDATA, XDG_DATA_HOME: process.env.XDG_DATA_HOME };
    try { // this computer's own APAD-installed Python is out of sight here (an empty home)
      const eh = join(base, "empty-home"); mkdirSync(eh, { recursive: true });
      process.env.HOME = eh; process.env.USERPROFILE = eh; process.env.LOCALAPPDATA = join(eh, "AppData", "Local"); delete process.env.XDG_DATA_HOME;
      process.env.APAD_TEST_PYTHON_DIRS = [join(d, "two"), join(d, "ok")].join(WIN ? ";" : ":");
      const found = OS.pythonArgv();
      process.env.APAD_TEST_PYTHON_DIRS = join(d, "two"); const onlyTwo = OS.pythonArgv();
      check("pythonArgv() passes over a Python that is too old and takes the next that runs; none usable → none", found?.[0] === ok && onlyTwo === null, JSON.stringify([found, onlyTwo]));
    } finally {
      if (sv === undefined) delete process.env.APAD_TEST_PYTHON_DIRS; else process.env.APAD_TEST_PYTHON_DIRS = sv;
      for (const [k, v] of Object.entries(sv2)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }

  const arc = await archive(), mirror = standInServer(arc);
  // async: the stand-in server answers from this process
  const install = async (home: string) => { const r = Bun.spawn([process.execPath, join(APAD_DIR, "server", "python.ts"), "install"], { env: envFor(home, mirror.url, NONE), stdout: "pipe", stderr: "pipe" }); const t = setTimeout(() => r.kill(), CAP_MS); const out = await new Response(r.stdout).text() + await new Response(r.stderr).text(); const code = await r.exited; clearTimeout(t); return { code, out }; };
  { // the installer itself
    mirror.st.mode = "badsum"; const h1 = join(base, "home-badsum"); mkdirSync(h1, { recursive: true });
    const r1 = await install(h1);
    check("a download whose checksum does not match the published one installs nothing", r1.code === 1 && /checksum/.test(r1.out) && !existsSync(pyDirOf(h1)) && /Nothing was changed/.test(r1.out), r1.out);
    { const h0 = join(base, "home-nostand"); mkdirSync(h0, { recursive: true });
      const r = Bun.spawn([process.execPath, join(APAD_DIR, "server", "python.ts"), "install"], { env: envFor(h0, null, NONE), stdout: "pipe", stderr: "pipe" });
      const out = await new Response(r.stdout).text(); const code = await r.exited;
      check("a test run without a stand-in server never downloads from the real publisher", code === 1 && /test run/.test(out) && !existsSync(pyDirOf(h0)), out); }
    { // a crafted archive: every kind of entry that could land outside the folder is refused before anything is unpacked
      const T = (e: [string, string, string][]) => PY.tarProblem(craftedTar(e), "python");
      const ok = [["python/", "5", ""], ["python/bin/", "5", ""], ["python/bin/python3.12", "0", "x"], ["python/bin/python3", "2", "python3.12"], ["python/lib/x", "1", "python/bin/python3.12"]] as [string, string, string][];
      const bad: Record<string, [string, string, string][]> = {
        absolute: [...ok, ["/tmp/evil", "0", "x"]], dotdot: [...ok, ["python/../evil", "0", "x"]], other: [...ok, ["other/x", "0", "x"]],
        symlinkOut: [...ok, ["python/l", "2", "../../evil"]], symlinkAbs: [...ok, ["python/l", "2", "/etc"]], hardOut: [...ok, ["python/h", "1", "../evil"]], device: [...ok, ["python/d", "3", ""]],
      };
      const got = Object.fromEntries(Object.entries(bad).map(([k, e]) => [k, T(e)]));
      check("a Python archive is read entry by entry before unpacking: an absolute name, `..`, an entry outside its folder, a link pointing out, a device are each refused; an ordinary one passes",
        T(ok) === null && Object.values(got).every((v) => typeof v === "string"), JSON.stringify({ ok: T(ok), got }));
      const big = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(new Uint8Array(4096)) });
      let msg = ""; try { await PY.download(`http://127.0.0.1:${big.port}/x`, 1024); } catch (e) { msg = (e as Error).message; } finally { big.stop(true); }
      check("a download larger than a Python build is refused", /larger than/.test(msg), msg);
      if (!WIN) {
        const outside = join(base, "evil-out"); mirror.st.mode = "good";
        mirror.st.alt = craftedTar([["python/", "5", ""], ["python/bin/", "5", ""], ["python/bin/python3", "0", "#!/bin/sh\necho Python 3.12.9\n"], ["python/esc", "2", outside], ["python/esc/planted", "0", "x"]]);
        const he = join(base, "home-evil"); mkdirSync(he, { recursive: true }); const re = await install(he); mirror.st.alt = null;
        check("an archive with a link out of its folder (checksum right) installs nothing and writes nothing outside", re.code === 1 && /not unpacked/.test(re.out) && !existsSync(pyDirOf(he)) && !existsSync(outside), re.out);
      }
    }
    mirror.st.mode = "good"; const h2 = join(base, "home-good"); mkdirSync(h2, { recursive: true });
    const r2 = await install(h2);
    check(`the installer: the publisher's build, checksum checked, unpacked for this user outside the APAD folder (${WIN ? "%LOCALAPPDATA%\\Programs" : "~/.local/share"}/apad-python), and it runs`,
      r2.code === 0 && existsSync(exeOf(h2)) && PY.pythonVersion([exeOf(h2)]) === VER && !exeOf(h2).startsWith(APAD_DIR), r2.out);
    const n = mirror.st.requests.length, r3 = await install(h2);
    check("installed already → nothing is downloaded again", r3.code === 0 && mirror.st.requests.length === n && /already installed/.test(r3.out), r3.out);
    { // the sessions' search path reaches it (both systems)
      const SS = await import(join(APAD_DIR, "server", "sessions.ts")), CF = await import(join(APAD_DIR, "server", "config.ts"));
      const sv = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: process.env.LOCALAPPDATA, XDG_DATA_HOME: process.env.XDG_DATA_HOME };
      let ce: Record<string, string>;
      try { process.env.HOME = h2; process.env.USERPROFILE = h2; process.env.LOCALAPPDATA = join(h2, "AppData", "Local"); delete process.env.XDG_DATA_HOME; ce = SS.childEnv(CF.loadConfig(join(base, "none.md"))); }
      finally { for (const [k, v] of Object.entries(sv)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      const pth = Object.entries(ce).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? "", want = WIN ? pyDirOf(h2) : join(pyDirOf(h2), "bin");
      check("sessions find the Python APAD installed (its folder last on their PATH)", pth.split(WIN ? ";" : ":").some((p) => WIN ? p.toLowerCase() === want.toLowerCase() : p === want), pth);
    }
  }

  { // at start: no Python → the task, once; found after
    mirror.st.mode = "good"; mirror.st.requests.length = 0;
    const h = join(base, "home-start"), st = join(base, "st-start");
    const s = await startServer(h, st, envFor(h, mirror.url, NONE));
    const started = await until(async () => (await s.tasks()).length > 0, 15000);
    const done = await until(async () => existsSync(exeOf(h)) && !(await s.tasks()).some((t) => t.running), 40000);
    const line = await s.health(), ids = (await s.tasks()).map((t) => t.id);
    await s.stop();
    check("no Python on this computer: APAD starts installing one by itself (a visible task), and Python is found after", started && done && line?.ok === true && new RegExp(`Python ${VER.replace(/\./g, "\\.")}`).test(line.detail), JSON.stringify({ started, done, line }) + s.log());
    const s2 = await startServer(h, st, envFor(h, mirror.url, NONE)); await Bun.sleep(3000);
    const t2 = (await s2.tasks()).filter((t) => !ids.includes(t.id)); await s2.stop();
    check("the next start: Python is there, no second install", t2.length === 0, JSON.stringify(t2));
  }
  { // a working system Python → nothing is downloaded
    mirror.st.requests.length = 0;
    const h = join(base, "home-sys"), sys = join(base, "sys-py"); await standInPython(sys, "Python 3.11.4");
    const s = await startServer(h, join(base, "st-sys"), envFor(h, mirror.url, sys)); await Bun.sleep(3000);
    const t = await s.tasks(), line = await s.health(); await s.stop();
    check("a working system Python: nothing is downloaded, no task; Check APAD names it", t.length === 0 && mirror.st.requests.length === 0 && !existsSync(pyDirOf(h)) && line?.ok === true && /3\.11\.4/.test(line.detail), JSON.stringify({ t, req: mirror.st.requests, line }));
  }
  { // a failed attempt is not repeated at the next start; Check APAD offers it
    mirror.st.mode = "fail"; mirror.st.requests.length = 0;
    const h = join(base, "home-fail"), st = join(base, "st-fail");
    const s = await startServer(h, st, envFor(h, mirror.url, NONE));
    const started = await until(async () => (await s.tasks()).length > 0, 15000);
    const ended = await until(async () => !(await s.tasks()).some((t) => t.running), 30000);
    const ids = (await s.tasks()).map((t) => t.id);
    await s.stop(); const n = mirror.st.requests.length;
    const s2 = await startServer(h, st, envFor(h, mirror.url, NONE)); await Bun.sleep(3000);
    const t2 = (await s2.tasks()).filter((t) => !ids.includes(t.id)), line = await s2.health(); await s2.stop();
    check("a failed attempt (download server down) is not repeated at the next start, nothing installed; Check APAD says so and offers Install Python",
      started && ended && n > 0 && mirror.st.requests.length === n && t2.length === 0 && !existsSync(exeOf(h)) && line?.ok === "warn" && line.fix === "task:install-python" && /did not finish/.test(line.detail) && !/optional/i.test(line.detail),
      JSON.stringify({ started, ended, n, after: mirror.st.requests.length, t2, line }));
  }
  { // downloads switched off (and no stand-in): no attempt, a plain Check APAD line
    mirror.st.requests.length = 0;
    const h = join(base, "home-off");
    const s = await startServer(h, join(base, "st-off"), envFor(h, null, NONE)); await Bun.sleep(3000);
    const t = await s.tasks(), line = await s.health(); await s.stop();
    check("downloads switched off: no attempt; Check APAD: not installed, what needs it, Install Python (never \"optional\")", t.length === 0 && line?.ok === "warn" && line.fix === "task:install-python" && new RegExp(`Python ${PY.PY_MIN_TEXT.replace(".", "\\.")} or newer`).test(line.detail) && !/optional/i.test(line.detail), JSON.stringify({ t, line }));
  }
  { // a program that is there and does not answer in time is slow, not missing: the same stand-ins never answer, then answer, then are gone
    const h = join(base, "home-slow"), bin = join(base, "slow-bin"), gate = join(base, "may-answer"), x = WIN ? ".exe" : ""; mkdirSync(h, { recursive: true });
    for (const [n, says] of [["git", "git version 9.9.9"], ["gh", "Logged in"], ["claude", "2.1.325 (Claude Code)"], [WIN ? "python" : "python3", "Python 3.11.4"]]) await standInPython(bin, says, n + x, gate);
    const cfg = join(base, "cfg-slow.md"); writeFileSync(cfg, `## Projects\n- root: ${base}\n## Claude\n- command: claude\n`);
    const names = ["claude", "git", "gh", "python"];
    const doctor = async (dir: string, limitX: string, ...how: string[]) => {
      const e = envFor(h, null, dir); for (const k of Object.keys(e)) if (/^path$/i.test(k)) delete e[k];
      e.PATH = WIN ? `${dir};${join(process.env.SystemRoot ?? "C:\\Windows", "System32")}` : dir; e.APAD_TEST_LIMIT_X = limitX;
      const p = Bun.spawn([process.execPath, join(APAD_DIR, "server", "doctor.ts"), "doctor", ...how, "--config", cfg, "--state", join(base, "st-slow")], { env: e, stdout: "pipe", stderr: "pipe" }), [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
      return { out, err, code: await p.exited };
    };
    const health = async (dir: string, limitX: string) => { const r = await doctor(dir, limitX, "--json"); try { return JSON.parse(r.out).results as any[]; } catch { return [{ name: "no answer", detail: r.out + r.err }]; } };
    const rows = (r: any[]) => names.map((n) => r.find((l) => l.name === n)), show = (r: any[]) => JSON.stringify(r.map((l) => [l.name, l.ok, l.fix, l.detail]));
    const slow = await health(bin, "0.2");
    check("Check APAD: git, gh, Python and Claude Code that are there but do not answer in time are a warning that says so, without a button; nothing else is concluded from it",
      rows(slow).every((l) => l?.ok === "warn" && l.slow === true && !l.fix && /^slow to answer\. It is installed\b/.test(l.detail)) && !slow.some((l) => /install-|gh-login|git-identity/.test(l.fix ?? "") || /not installed|not signed in/.test(l.detail)), show(slow));
    { const s = await startServer(h, join(base, "st-slow-auto"), { ...envFor(h, mirror.url, bin), APAD_TEST_LIMIT_X: "0.1" }); mirror.st.mode = "good"; mirror.st.requests.length = 0;
      const said = await until(async () => /python: (one is there|none that runs)/.test(s.log())), t = await s.tasks(); await s.stop();
      check("a Python that does not answer in time: APAD installs none beside it at its start, and the next start may look again", said && t.length === 0 && mirror.st.requests.length === 0 && !existsSync(pyDirOf(h)) && !existsSync(PY.pythonAutoMarker(join(base, "st-slow-auto"))), JSON.stringify(t) + s.log()); }
    { const r = await doctor(bin, "0.2"), last = r.out.trim().split("\n").pop() ?? "";
      check("the full report: a Claude Code that does not answer in time is a problem (exit code 1), named in the verdict, never \"ready\"", r.code === 1 && /^doctor: \d+ problem\(s\) — Claude Code is slow to answer/.test(last) && /FAIL lines/.test(last) === /^FAIL /m.test(r.out), `${r.code} ${last}`); }
    writeFileSync(gate, "");
    const up = await health(bin, "20");
    check("Check APAD: the same programs once they answer: each one passes", rows(up).every((l) => l?.ok === true && !l.fix && !l.slow) && /9\.9\.9/.test(rows(up)[1].detail) && /3\.11\.4/.test(rows(up)[3].detail), show(up));
    const none = join(base, "nothing"), gone = await health(none, "20"), [c, g, hub, py] = rows(gone);
    check("Check APAD: programs that are not there are missing, each with its Install button where APAD can install it", py?.fix === "task:install-python" && /^not installed/.test(py.detail) && /^not installed/.test(g?.detail) && /^not installed/.test(hub?.detail)
      && g.fix === (WIN ? "task:install-git" : undefined) && hub.fix === (WIN ? "task:install-gh" : undefined) && /^(task:install-claude$|claude-use:)/.test(c?.fix ?? ""), show(gone)); // claude-use: this computer has one outside any home folder
  }
  mirror.stop();
} catch (e) {
  check("the Python test ran", false, (e as Error).stack ?? String(e));
} finally {
  for (const s of servers) try { s.proc.kill(); } catch {}
  await Bun.sleep(200);
  try { rmSync(base, { recursive: true, force: true }); } catch {}
}
const failed = results.filter((r) => !r).length;
console.log(`python: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
