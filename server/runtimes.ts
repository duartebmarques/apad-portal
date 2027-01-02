// D77 The folder is always hybrid: runtime/ carries Bun for Linux (`bun`) AND for Windows (`bun.exe`), so any plain
// copy of the folder (drag, USB stick, sync folder) starts by double-click on either system, offline too.
// The server keeps both in the background at every start (an update is a restart); `runtime/versions.json` records
// which version each file is. Quiet unless something is missing (Health: "Ready for Linux and Windows").
// An old `runtime/claude` (before D77) is never used; Health offers to remove it.
// D79 Which Bun: the one this APAD version was tested with (`server/bun.version`, set per release) — never "the
// latest". A folder on another version gets the pinned one by itself: downloaded (official release, checksum
// verified) into runtime/next/, proven by a self-check (this APAD started on it: terminal, server, an answer), and
// only then used — from the NEXT start, never under a running server. The version before stays in runtime/previous/;
// a start that fails on the new one goes back to it and that version is not tried again.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { APAD_DIR } from "./layout";
import { BUN_NAME, bunAsset, killChild, renameRetry, runQuiet, samePath, tryLock, WIN } from "./os";
import { awaitStart, startGuard } from "./startwait";
import { limit, testSwitch } from "./testswitch";
import { flow, program, waiting, type Flow } from "./recorder";

export type Sys = "linux" | "windows";
export const THIS: Sys = WIN ? "windows" : "linux";
export const OTHER: Sys = WIN ? "linux" : "windows";
export const SYS_NAME = (s: Sys) => (s === "windows" ? "Windows" : "Linux");
export const fileOf = (s: Sys) => (s === "windows" ? "bun.exe" : "bun");
const VERSIONS = "versions.json";
type Part = "" | "next" | "previous";
export const runtimeDir = (dir = APAD_DIR, part: Part = "") => (part ? join(dir, "runtime", part) : join(dir, "runtime"));
/** The Bun this process runs on, as it was named at start (a later switch of runtime/ must not change what "this one" is). */
export const RUNNING_BUN = process.execPath;
const exact = (x: string) => /^\d+\.\d+\.\d+$/.test(x);
/** D79: the Bun version this APAD version was tested with ("" = no pin: an old folder, the running version counts). */
export function pinned(dir = APAD_DIR): string {
  try { const v = readFileSync(join(dir, "server", "bun.version"), "utf8").trim(); return exact(v) ? v : ""; } catch { return ""; }
}

export function versions(dir = APAD_DIR, part: Part = ""): Record<string, string> {
  try { const v = JSON.parse(readFileSync(join(runtimeDir(dir, part), VERSIONS), "utf8")); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
/** The folder itself is never made: an APAD that was renamed or moved while it runs would put its old folder back (QF-05). */
function makeDir(dir: string, part: Part = "") {
  if (!existsSync(dir)) throw new Error("the APAD folder was moved or renamed");
  mkdirSync(runtimeDir(dir, part), { recursive: true });
}
function record(dir: string, name: string, version: string | null, part: Part = "") {
  const v = versions(dir, part); if (version === null) delete v[name]; else v[name] = version;
  makeDir(dir, part);
  writeFileSync(join(runtimeDir(dir, part), VERSIONS), JSON.stringify(v, null, 1) + "\n");
}
const isFile = (p: string) => { try { return statSync(p).isFile() && statSync(p).size > 1e6; } catch { return false; } };

/** What runtime/ holds: each system's Bun (present, version), and an old Claude Code copy (D77: no longer used). */
export function runtimeState(dir = APAD_DIR) {
  const v = versions(dir), r = runtimeDir(dir);
  const sys = (s: Sys) => ({ present: isFile(join(r, fileOf(s))), version: v[fileOf(s)] ?? "" });
  const claude = ["claude", "claude.exe"].filter((n) => existsSync(join(r, n)));
  const claudeMB = claude.reduce((n, f) => { try { return n + statSync(join(r, f)).size; } catch { return n; } }, 0) / 1e6;
  return { linux: sys("linux"), windows: sys("windows"), oldClaude: claude, oldClaudeMB: Math.round(claudeMB) };
}
export const ready = (dir = APAD_DIR) => { const s = runtimeState(dir); return s.linux.present && s.windows.present; };

/** Temporary files a placement is still writing: a process that ends meanwhile (stopped mid-copy) removes them on its
 *  way out, so runtime/ never keeps a `<name>.new-<pid>` (the next start's sweep is the fallback after a kill). */
const pending = new Set<string>();
process.on("exit", () => { for (const t of pending) try { rmSync(t, { force: true }); } catch {} });
/** On Windows another program (a virus scanner reading the new file) may hold a runtime file for a moment: a move is tried again this long, as for an update's files. */
const HELD_MS = 10_000;
/** Such a move for a server at work: its sessions go on between the tries. */
async function moveAside(src: string, dst: string) {
  for (const t = Date.now(); ;) { try { renameRetry(src, dst, 0); return; } catch (e) { if (!WIN || Date.now() - t >= HELD_MS || !["EPERM", "EBUSY", "EACCES"].includes((e as any)?.code)) throw e; } await Bun.sleep(100); }
}
/** Put `src` into runtime/<name> without ever leaving a half file there; a file in use (Windows) is moved aside first. */
async function place(dir: string, src: string | Uint8Array, name: string, part: Part = "") {
  const r = runtimeDir(dir, part), dst = join(r, name), tmp = join(r, `${name}.new-${process.pid}`);
  makeDir(dir, part);
  pending.add(tmp);
  try {
    await Bun.write(tmp, typeof src === "string" ? Bun.file(src) : src, { createPath: false });
    if (name === "bun") { try { chmodSync(tmp, 0o755); } catch {} }
    if (!existsSync(dst)) await moveAside(tmp, dst);
    else try { renameSync(tmp, dst); }
    catch { const old = join(r, `${name}.old-${Date.now()}`); await moveAside(dst, old); await moveAside(tmp, dst); try { rmSync(old, { force: true }); } catch {} }
  } finally { pending.delete(tmp); if (existsSync(tmp)) try { rmSync(tmp, { force: true }); } catch {} }
}
/** Remove a runtime file; one that a running program holds (Windows) is moved aside and swept later. */
function drop(p: string, ms = 0) {
  if (!existsSync(p)) return;
  try { rmSync(p, { force: true }); } catch {}
  if (existsSync(p)) { try { renameRetry(p, `${p}.old-${Date.now()}`, ms); } catch {} }
}
/** Leftovers of an interrupted placement (and files a running program held). */
function sweep(dir: string) {
  for (const part of ["", "next", "previous"] as Part[]) {
    const r = runtimeDir(dir, part);
    try { for (const n of readdirSync(r)) if (/^bun(\.exe)?\.(new|old)-\d+$/.test(n)) { try { rmSync(join(r, n), { force: true }); } catch {} } } catch {}
  }
}
/** D79: runtime/next/<name> becomes runtime/<name>; the one it replaces is kept as runtime/previous/<name> (one step back). */
function promote(dir: string, name: string, ms = 0) { // ms: how long a held file is waited for; it blocks, so only a start gives it
  const cur = join(runtimeDir(dir), name), nxt = join(runtimeDir(dir, "next"), name), prev = join(runtimeDir(dir, "previous"), name);
  const to = versions(dir, "next")[name] ?? "", had = existsSync(cur);
  const near = join(runtimeDir(dir), `${name}.new-${process.pid}`); renameRetry(nxt, near, ms); // a held new file is waited for while the old one still stands in its place: a start in that time finds a runtime
  try {
    if (had) { makeDir(dir, "previous"); drop(prev, ms); renameRetry(cur, prev, ms); record(dir, name, versions(dir)[name] ?? "", "previous"); }
    try { renameRetry(near, cur, ms); }
    catch (e) { if (had) { renameRetry(prev, cur, ms); record(dir, name, null, "previous"); } throw e; } // never a folder without its runtime
  } catch (e) { try { renameRetry(near, nxt, ms); } catch {} throw e; }
  if (name === "bun") { try { chmodSync(cur, 0o755); } catch {} }
  record(dir, name, to); record(dir, name, null, "next");
}
const forgetWhy = (dir: string) => { if (versions(dir)["not-switched-why"]) record(dir, "not-switched-why", null); }; // it is about the file that waited
const clearNext = (dir: string) => { forgetWhy(dir); try { rmSync(runtimeDir(dir, "next"), { recursive: true, force: true }); } catch {} };

/** The official Bun release for `os` into runtime/ (checksum verified). `version` = that release (default: the Bun
 *  APAD runs on, so both systems run the same version); null = done, else a plain reason. */
export async function fetchBun(os: Sys, quiet = false, version: string | null = Bun.version, dir = APAD_DIR, part: Part = ""): Promise<string | null> {
  const asset = bunAsset(os); if (!asset) return "this computer is not supported by the automatic download";
  const tag = version && /^\d+\.\d+\.\d+$/.test(version) ? `bun-v${version}` : "";
  const base = testSwitch("APAD_BUN_BASE_URL") ?? (tag ? `https://github.com/oven-sh/bun/releases/download/${tag}` : "https://github.com/oven-sh/bun/releases/latest/download");
  const tmp = join(tmpdir(), `apad-bun-${process.pid}-${Date.now()}`); mkdirSync(tmp, { recursive: true });
  try {
    const get = async (n: string) => { const over = waiting("github-answer", { limit: limit(300000) }); try { const r = await fetch(`${base}/${n}`, { signal: AbortSignal.timeout(limit(300000)) }); if (!r.ok) throw new Error(`${n}: HTTP ${r.status}`); return new Uint8Array(await r.arrayBuffer()); } finally { over(); } };
    if (!quiet) console.log(`Downloading ${asset}.zip${tag ? ` (${tag})` : ""} …`);
    const sums = new TextDecoder().decode(await get("SHASUMS256.txt"));
    const want = (sums.split("\n").find((l) => l.trim().endsWith(` ${asset}.zip`)) ?? "").trim().split(/\s+/)[0];
    const zip = await get(`${asset}.zip`);
    const got = createHash("sha256").update(zip).digest("hex");
    if (!want || want !== got) return "the download did not match its published checksum, so it was not used";
    writeFileSync(join(tmp, "b.zip"), zip);
    const x = join(tmp, "x");
    // Windows PowerShell by its full path: a bare search path (a service, a test) may not hold its folder
    const ps = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    // without PSModulePath: one set by PowerShell 7 makes Windows PowerShell load 7's Archive module, which fails there
    const psEnv: Record<string, string | undefined> = { ...process.env, Z: join(tmp, "b.zip"), X: x };
    for (const k of Object.keys(psEnv)) if (k.toLowerCase() === "psmodulepath") delete psEnv[k];
    const un = WIN ? runQuiet([existsSync(ps) ? ps : "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", `Expand-Archive -LiteralPath $env:Z -DestinationPath $env:X -Force`], 120000, psEnv as Record<string, string>)
      : Bun.which("unzip") ? runQuiet(["unzip", "-q", "-o", join(tmp, "b.zip"), "-d", x], 120000) : runQuiet(["python3", "-c", "import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", join(tmp, "b.zip"), x], 120000);
    const name = fileOf(os), src = join(x, asset, name);
    if (!un.ok || !existsSync(src)) return "the download could not be unpacked";
    await place(dir, src, name, part);
    record(dir, name, tag ? version! : (testSwitch("APAD_BUN_BASE_URL") ? (version ?? "") : "latest"), part);
    if (!quiet) console.log(`apad: runtime/${name} = ${asset}${tag ? ` ${version}` : ""} (checksum verified)`);
    return null;
  } catch (e) { return `the download failed (${(e as Error).message}; no internet connection?)`; }
  finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** This system's Bun into runtime/ (a copy of the one running). */
export async function vendorThis(dir = APAD_DIR): Promise<string | null> {
  const dst = join(runtimeDir(dir), BUN_NAME);
  try {
    if (!(existsSync(dst) && samePath(process.execPath, dst))) await place(dir, process.execPath, BUN_NAME);
    record(dir, BUN_NAME, Bun.version); return null;
  } catch (e) { return `this computer's runtime could not be put into the folder (${(e as Error).message.split("\n")[0]})`; }
}

/** May the keeper download? Tests switch the network off (APAD_NO_FETCH) unless they bring a stand-in mirror. */
const mayFetch = () => !process.env.APAD_NO_FETCH || !!testSwitch("APAD_BUN_BASE_URL");

/** The version a runtime file answers with; "" = not there or it does not start here. */
function saysVersion(p: string): string {
  if (!isFile(p)) return "";
  if (!WIN) { try { chmodSync(p, 0o755); } catch {} }
  try { return Bun.spawnSync([p, "--version"], { stdout: "pipe", stderr: "ignore", timeout: limit(30000), windowsHide: true } as any).stdout.toString().trim(); } catch { return ""; }
}
/** The checkout a git worktree belongs to (the folder of the common git folder); null for a checkout of its own. */
function mainCheckout(dir: string): string | null {
  try {
    const r = Bun.spawnSync(["git", "-C", dir, "rev-parse", "--git-common-dir"], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any), g = r.exitCode === 0 ? r.stdout.toString().trim() : "";
    const common = g ? resolve(dir, g) : "", main = dirname(common);
    return common && basename(common) === ".git" && !samePath(main, dir) && pinned(main) ? main : null;
  } catch { return null; }
}
/** D126, a development checkout: the pinned Bun that is already there, its own or the one of the checkout it is a worktree of; "" = none. */
export const pinnedHere = (dir = APAD_DIR): string => [dir, mainCheckout(dir)].map((d) => (d ? join(runtimeDir(d), BUN_NAME) : "")).find((b) => b && saysVersion(b) === pinned(dir)) ?? "";
/** D126, a development checkout: the pinned Bun, for a run that counts only on it (the selftest). One that is already
 *  there is used; else the official release is downloaded like the keeper's, asked for its version, and put in place. A
 *  worktree's goes to the checkout it belongs to, so that its other worktrees find it, unless that one has a runtime or a
 *  pin of its own: another checkout's runtime is never replaced. No self-check: the selftest is one. Runs in several
 *  worktrees take turns by one lock in the checkout they belong to: the second finds what the first fetched. */
export async function fetchPinned(dir = APAD_DIR): Promise<{ bin: string; fetched: boolean } | { why: string }> {
  const there = pinnedHere(dir); if (there) return { bin: there, fetched: false };
  if (!mayFetch()) return { why: "downloads are switched off" };
  const main = mainCheckout(dir), lock = join(runtimeDir(main ?? dir), "fetch.lock"), until = Date.now() + FETCH_WAIT_MS;
  let release: (() => void) | null = null;
  try {
    mkdirSync(dirname(lock), { recursive: true });
    while (!(release = tryLock(lock))) { if (Date.now() > until) return { why: "another run is still fetching it" }; await Bun.sleep(200); }
  } catch (e) { return { why: (e as Error).message.split("\n")[0] }; }
  const beat = setInterval(() => { try { utimesSync(lock, new Date(), new Date()); } catch {} }, 20000); // a lock older than two minutes counts as left behind
  try { return await fetchUnderLock(dir, main); } finally { clearInterval(beat); release(); }
}
const FETCH_WAIT_MS = 15 * 60_000; // longer than one download may take
async function fetchUnderLock(dir: string, main: string | null): Promise<{ bin: string; fetched: boolean } | { why: string }> {
  const want = pinned(dir), there = pinnedHere(dir); if (there) return { bin: there, fetched: false }; // fetched by the run this one waited for
  const to = main && pinned(main) === want && !existsSync(join(runtimeDir(main), BUN_NAME)) ? main : dir;
  try {
    const e = await fetchBun(THIS, true, want, to, "next"); if (e) return { why: e };
    const got = saysVersion(join(runtimeDir(to, "next"), BUN_NAME)); if (got !== want) { clearNext(to); return { why: got ? `the download is Bun ${got}` : "the download does not start on this computer" }; }
    promote(to, BUN_NAME); clearNext(to); return { bin: join(runtimeDir(to), BUN_NAME), fetched: true };
  } catch (e) { return { why: (e as Error).message.split("\n")[0] }; }
}
/** What to do when this run is not on the pinned Bun; "" when it is (or nothing is pinned). */
export const pinHint = (dir = APAD_DIR) => { const want = pinned(dir); return !want || want === Bun.version ? "" : `this is Bun ${Bun.version} and the selftest passes only on ${want}: with an internet connection, \`${WIN ? "apad.cmd" : "./apad"} vendor-runtime\` fetches it into runtime/; without one, commit on a topic branch with a subject that starts with \`wip:\` and test later`; };

/** D79 self-check: does `bin` run THIS APAD? It is started on `bin` in a scratch folder — a terminal child, the server
 *  with its own settings and state, one answered request — and nothing of the user's is touched. null = yes. */
export async function selfCheck(bin: string, dir = APAD_DIR): Promise<string | null> {
  const sw = testSwitch("APAD_TEST_SELFCHECK"); if (sw) return sw === "pass" ? null : "refused by the test switch";
  if (!WIN) { try { chmodSync(bin, 0o755); } catch {} }
  let p: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try { p = Bun.spawn([bin, join(dir, "server", "runtimes.ts"), "selfcheck"], { stdin: "ignore", stdout: "pipe", stderr: "pipe", cwd: dir, windowsHide: true } as any) as any; }
  catch (e) { return `it does not start on this computer (${(e as Error).message.split("\n")[0]})`; }
  const ms = Number(process.env.APAD_SELFCHECK_TIMEOUT_MS ?? startGuard() + 60_000), t = setTimeout(() => killChild(p), ms), over = program(["bun"], { limit: ms, pid: p.pid });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]).finally(over); clearTimeout(t);
  if (code === 0 && /apad-selfcheck: ok/.test(out)) return null;
  const last = (out + "\n" + err).split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";
  return (/apad-selfcheck: /.test(last) ? last.replace(/^.*apad-selfcheck: /, "") : `APAD did not run on it (${last.slice(0, 160) || "no answer in time"})`);
}
/** The self-check itself, run ON the Bun under test (`<bin> server/runtimes.ts selfcheck`). */
async function selfCheckMain(): Promise<number> {
  const fail = (why: string) => { console.log(`apad-selfcheck: ${why}`); return 1; };
  const tmp = mkdtempSync(join(tmpdir(), "apad-selfcheck-")); let srv: Bun.Subprocess | null = null;
  const until = async (f: () => boolean | Promise<boolean>, ms: number) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await Bun.sleep(100); } return false; };
  try {
    // 1. a terminal child (what every session is)
    let got = "";
    const c = Bun.spawn([process.execPath, "-e", "console.log('apad-pty-' + 6 * 7)"], { terminal: { cols: 80, rows: 24, data(_t: unknown, d: Uint8Array) { got += new TextDecoder().decode(d); } } } as any);
    const pty = await until(() => got.includes("apad-pty-42"), 20000);
    try { c.kill(); } catch {} try { (c as any).terminal?.close(); } catch {}
    if (!pty) return fail("a terminal session did not work on it");
    // 2. the server, on its own settings and state, answering one signed-in request
    const st = join(tmp, "state"), cfg = join(tmp, "settings.md"); mkdirSync(join(tmp, "projects"), { recursive: true });
    writeFileSync(cfg, `## Projects\n- root: ${join(tmp, "projects")}\n`);
    const env: Record<string, string> = { ...process.env as any, APAD_RUNTIME_KEEP: "off", APAD_NO_FETCH: "1", APAD_HUD_AUTO: "off", APAD_NATIVE_USAGE: "off", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_PLAYBOOK_DIR: join(tmp, "no-playbook") };
    srv = Bun.spawn([process.execPath, join(APAD_DIR, "server", "main.ts"), "--config", cfg, "--state", st, "--port", "0"], { stdin: "ignore", stdout: "ignore", stderr: "ignore", env, cwd: tmp, windowsHide: true } as any);
    const url = () => { try { return readFileSync(join(st, "url"), "utf8").trim(); } catch { return ""; } };
    const child = srv; // D130: a slow start is waited for; one that ends is a verdict at once
    if (await awaitStart({ up: () => !!url(), runs: () => child.exitCode === null && child.signalCode === null }) !== "up") return fail("the APAD server did not start on it");
    const u = url(), base = u.replace(/\/?\?.*$/, ""), tk = decodeURIComponent(u.split("token=")[1] ?? "");
    let name = ""; try { name = ((await (await fetch(`${base}/api/info`, { headers: { "x-apad-token": tk }, signal: AbortSignal.timeout(limit(10000)) })).json()) as any).name; } catch {}
    if (name !== "APAD") return fail("the APAD server did not answer on it");
    try { await fetch(`${base}/api/stop`, { method: "POST", headers: { "x-apad-token": tk }, signal: AbortSignal.timeout(limit(5000)) }); } catch {}
    await Promise.race([srv.exited, Bun.sleep(8000)]);
    console.log(`apad-selfcheck: ok (Bun ${Bun.version})`); return 0;
  } catch (e) { return fail(`the check itself failed (${(e as Error).message.split("\n")[0]})`); }
  finally { if (srv) killChild(srv); await Bun.sleep(100); try { rmSync(tmp, { recursive: true, force: true }); } catch {} }
}

/** D79: `want` for this system into runtime/next/, self-checked. A failed check is remembered (that version is not tried again). */
async function stage(dir: string, want: string, keepFlow: Flow): Promise<{ kind: "download" | "check"; why: string } | null> {
  const name = BUN_NAME, prev = join(runtimeDir(dir, "previous"), name);
  forgetWhy(dir); drop(join(runtimeDir(dir, "next"), name)); record(dir, name, null, "next"); record(dir, "checked", null, "next");
  if (isFile(prev) && versions(dir, "previous")[name] === want) { await place(dir, prev, name, "next"); record(dir, name, want, "next"); } // the version it had before: no download
  else { keepFlow.step("download"); const e = await fetchBun(THIS, true, want, dir, "next"); if (e) return { kind: "download", why: e }; }
  keepFlow.step("check"); const c = await selfCheck(join(runtimeDir(dir, "next"), name), dir);
  if (c) { clearNext(dir); reject(dir, want, c); return { kind: "check", why: c }; }
  record(dir, "checked", name, "next"); return null;
}
/** D79, at a start (never under a running server): a checked runtime/next/ becomes the runtime; the old one is kept. */
export function applyStaged(dir = APAD_DIR): { from: string; to: string } | null {
  try {
    const n = versions(dir, "next"), to = n[BUN_NAME] ?? "";
    if (!isFile(join(runtimeDir(dir, "next"), BUN_NAME)) || n.checked !== BUN_NAME || !to) return null;
    if (versions(dir).rejected === to) { clearNext(dir); return null; }
    const from = versions(dir)[BUN_NAME] ?? "";
    promote(dir, BUN_NAME, HELD_MS); clearNext(dir); record(dir, "switched", new Date().toISOString());
    return { from, to };
  } catch (e) { // the new one waits for the next start; why is noted beside the versions: a double-click start has no output anyone sees
    try { record(dir, "not-switched-why", `${new Date().toISOString()} ${(e as any)?.code ?? (e as Error).message}`); } catch {}
    return null;
  }
}
/** D79: `version` does not run APAD on this computer: not tried again (a later APAD version names another one). */
export function reject(dir: string, version: string, why: string) { record(dir, "rejected", version); record(dir, "rejected-why", why); }
/** D79: the runtime just switched to does not start APAD here → the previous one is back (both systems, so they stay
 *  the same version) and the failed version is not tried again. Returns the version now in use, or null (nothing kept). */
export function rollback(dir = APAD_DIR, why = "APAD did not start on it", refuse = true): string | null {
  try {
    const prev = join(runtimeDir(dir, "previous"), BUN_NAME), pv = versions(dir, "previous");
    if (!isFile(prev)) return null;
    const bad = versions(dir)[BUN_NAME] ?? "", back = pv[BUN_NAME] ?? "";
    for (const name of [BUN_NAME, fileOf(OTHER)]) {
      const p = join(runtimeDir(dir, "previous"), name);
      if (!isFile(p) || (name !== BUN_NAME && (pv[name] !== back || versions(dir)[name] !== bad))) continue;
      drop(join(runtimeDir(dir), name), HELD_MS); renameRetry(p, join(runtimeDir(dir), name), HELD_MS); if (name === "bun") { try { chmodSync(join(runtimeDir(dir), name), 0o755); } catch {} }
      record(dir, name, pv[name] ?? ""); record(dir, name, null, "previous");
    }
    if (bad && refuse) reject(dir, bad, why);
    return back || "the previous version";
  } catch { return null; }
}

export interface KeepResult { this: string | null; other: string | null; changed: string[]; staged?: string; waiting?: string }
/** Both runtimes present, and on their way to the pinned version (D79). Never throws. */
export async function keep(dir = APAD_DIR): Promise<KeepResult> {
  const out: KeepResult = { this: null, other: null, changed: [] }, keepFlow = flow("runtime-keep");
  try {
    sweep(dir);
    const want = pinned(dir) || (exact(Bun.version) ? Bun.version : "");
    const mine = join(runtimeDir(dir), BUN_NAME), mineRunning = existsSync(mine) && samePath(RUNNING_BUN, mine);
    if (mineRunning && versions(dir)[BUN_NAME] !== Bun.version) record(dir, BUN_NAME, Bun.version); // it is the one running
    const refused = () => !!want && versions(dir).rejected === want;
    // this system
    if (!isFile(mine)) {
      let e: string | null = "x";
      if (want && want !== Bun.version && !refused() && mayFetch()) { const s = await stage(dir, want, keepFlow); if (!s) { promote(dir, BUN_NAME); clearNext(dir); e = null; } } // nothing there to switch under: placed once checked
      if (e) e = await vendorThis(dir); // the one running (also when the pinned one cannot be had now: the folder starts here either way)
      out.this = e; if (!e) out.changed.push(SYS_NAME(THIS));
    }
    if (isFile(mine) && want && versions(dir)[BUN_NAME] !== want && !refused()) {
      const n = versions(dir, "next");
      if (isFile(join(runtimeDir(dir, "next"), BUN_NAME)) && n[BUN_NAME] === want && n.checked === BUN_NAME) out.staged = want;
      else if (mayFetch() || versions(dir, "previous")[BUN_NAME] === want) { const s = await stage(dir, want, keepFlow); if (!s) out.staged = want; else if (s.kind === "download") out.waiting = s.why; }
    }
    // the other system: cannot be run here, so it follows this one's verdict (the pinned version unless refused here)
    const o = fileOf(OTHER), have = isFile(join(runtimeDir(dir), o)), ow = refused() ? (exact(Bun.version) ? Bun.version : "") : want;
    if (!have || (ow && versions(dir)[o] !== ow && !(refused() && have))) {
      if (!mayFetch()) out.other = have ? null : "downloads are switched off";
      else {
        keepFlow.step("download"); const e = await fetchBun(OTHER, true, ow || null, dir, have ? "next" : "");
        if (!e && have) promote(dir, o);
        out.other = e; if (!e) out.changed.push(SYS_NAME(OTHER));
      }
      if (out.other && have) { out.waiting ??= out.other; out.other = null; } // an older copy still starts the folder there; brought up to date next time
    }
  } catch (e) { out.this ??= `the runtime could not be kept (${(e as Error).message.split("\n")[0]})`; }
  keepFlow.end(out.this || out.other ? "failed" : out.changed.length || out.staged ? "done" : "same"); return out;
}
/** D79, for Health → Advanced: what runs, what the folder carries, what waits for the next start, what is kept. */
export function report(dir = APAD_DIR) {
  const v = versions(dir), n = versions(dir, "next"), p = versions(dir, "previous");
  const has = (part: Part, name: string) => isFile(join(runtimeDir(dir, part), name));
  // a file that is there but whose version was never written down: the running one's is known; else "?" (never "none")
  const mine = join(runtimeDir(dir), BUN_NAME), running = existsSync(mine) && samePath(RUNNING_BUN, mine);
  const ver = (name: string) => (has("", name) ? v[name] || (name === BUN_NAME && running ? Bun.version : "?") : "");
  return { running: Bun.version, pinned: pinned(dir), linux: ver("bun"), windows: ver("bun.exe"),
    next: has("next", BUN_NAME) && n.checked === BUN_NAME ? n[BUN_NAME] ?? "" : "",
    previous: [...new Set(["bun", "bun.exe"].filter((x) => has("previous", x)).map((x) => p[x] ?? "").filter(Boolean))].join(", "),
    rejected: v.rejected ?? "", rejectedWhy: v["rejected-why"] ?? "" };
}

/** D77: remove an old Claude Code copy from runtime/ (Health → Remove it). */
export function removeOldClaude(dir = APAD_DIR): string | null {
  for (const n of ["claude", "claude.exe"]) { const p = join(runtimeDir(dir), n); if (existsSync(p)) { try { rmSync(p, { force: true }); } catch (e) { return `it could not be removed (${(e as Error).message.split("\n")[0]}); close the sessions that use it and try again`; } } }
  return null;
}

/** The server's keeper: shortly after start, then every 30 minutes while something is missing or waits for a download. */
export function startKeeper(log: (s: string) => void, dir = APAD_DIR) {
  if (process.env.APAD_RUNTIME_KEEP === "off") return;
  const delay = Number(process.env.APAD_RUNTIME_DELAY_MS ?? 4000), retry = Number(process.env.APAD_RUNTIME_RETRY_MS ?? 30 * 60000);
  let busy = false, said = "";
  const once = (s: string) => { if (s !== said) { said = s; log(s); } }; // one line per new state, not one per retry
  const go = async () => {
    if (busy || !existsSync(dir)) return; busy = true; // moved or renamed: the start from the new place has its own keeper
    try {
      const rej0 = versions(dir).rejected ?? "";
      const r = await keep(dir);
      if (r.changed.length) log(`apad: runtime for ${r.changed.join(" and ")} brought into this folder; it starts on Linux and Windows`);
      if (r.staged) once(`apad: Bun ${r.staged} is downloaded and checked (this APAD was tested with it); it is used from the next start, Bun ${Bun.version} stays as the way back`);
      const rej = versions(dir).rejected ?? ""; if (rej && rej !== rej0) log(`apad: Bun ${rej} did not pass APAD's check on this computer (${versions(dir)["rejected-why"] ?? ""}); staying on Bun ${Bun.version}`);
      if (r.this || r.other) once(`apad: the runtime for ${r.this ? SYS_NAME(THIS) : SYS_NAME(OTHER)} is not in this folder yet (${r.this ?? r.other}); trying again later`);
      else if (r.waiting) once(`apad: a newer runtime could not be fetched yet (${r.waiting}); trying again later`);
      if (r.this || r.other || r.waiting) setTimeout(go, retry).unref?.();
    } finally { busy = false; }
  };
  setTimeout(go, delay).unref?.();
}

if (import.meta.main) { // bun server/runtimes.ts status | keep | remove-claude | selfcheck | apply | rollback  (developer tooling and the Check APAD tasks)
  const c = process.argv[2] ?? "status";
  if (c === "selfcheck") process.exit(await selfCheckMain());
  if (c === "keep") { const r = await keep(); const rp = report(); console.log(r.this || r.other ? `apad: FAIL — ${r.this ?? r.other}` : `apad: ready for Linux and Windows (Linux ${rp.linux}, Windows ${rp.windows}${r.changed.length ? `; added for ${r.changed.join(" and ")}` : ""}${r.staged ? `; Bun ${r.staged} is checked and used from the next start` : ""}${rp.rejected ? `; Bun ${rp.rejected} did not pass the check here: ${rp.rejectedWhy}` : ""}${r.waiting ? `; a newer runtime is not fetched yet: ${r.waiting}` : ""})`); process.exit(r.this || r.other ? 1 : 0); }
  if (c === "apply") { const a = applyStaged(); console.log(a ? `apad: runtime switched from Bun ${a.from || "?"} to ${a.to}` : versions(APAD_DIR)["not-switched-why"] ? `apad: the switch did not work (${versions(APAD_DIR)["not-switched-why"]}); the new Bun waits for the next start` : "apad: nothing is waiting to be switched to"); process.exit(0); }
  if (c === "rollback") { const b = rollback(APAD_DIR, "taken back by hand"); console.log(b ? `apad: back on Bun ${b}` : "apad: no previous runtime is kept"); process.exit(b ? 0 : 1); }
  if (c === "remove-claude") { const e = removeOldClaude(); console.log(e ? `apad: FAIL — the old Claude Code copy: ${e}` : "apad: the old Claude Code copy is removed from this folder"); process.exit(e ? 1 : 0); }
  console.log(JSON.stringify({ ...runtimeState(), report: report() })); process.exit(0);
}
