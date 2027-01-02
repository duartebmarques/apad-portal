// Per-OS layer (R11): everything that differs between Linux and Windows lives here, behind one small API.
// Callers never branch on the platform themselves for these concerns.
import { spawn } from "node:child_process";
import { closeSync, constants as fsc, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces, release, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { apadPython, pythonVersion, systemSearchPath } from "./python";
import { checkWrite } from "./layout";
import { limit, testSwitch } from "./testswitch";
import { held, renameOver, writeAtomic as write } from "./atomic";
import { program, type Flow } from "./recorder";
import { winProgram, type WinProgram } from "./winprogram";

export const WIN = process.platform === "win32";
/** Windows: npm installs a program as a script (`claude.cmd`) that starts the real one. A script runs through cmd.exe, which reads
 *  the whole command line again: quotes, `%` and `&` in an argument would mean something there. So the program npm's script names
 *  is started itself, its arguments untouched: only where each line is one npm writes. Any other script (it may set something first)
 *  and every other system: as given. */
const NPM_LINES = new Set(["@echo off", "goto start", ":find_dp0", "set dp0=%~dp0", "exit /b", ":start", "setlocal", "call :find_dp0", 'if exist "%dp0%\\node.exe" (', 'set "_prog=%dp0%\\node.exe"', ") else (", 'set "_prog=node"', "set pathext=%pathext:;.js;=;%", ")"]);
const NPM_START = /^(?:endlocal & goto #_undefined_# 2>nul \|\| title %comspec% & )?(?:"%_prog%" )?"%dp0%\\([^"%]+)" %\*$/i;
export function throughShim(argv: string[], env: Record<string, string | undefined> = process.env, win = WIN): string[] {
  if (!win || !argv.length) return argv; const path = env[Object.keys(env).find((k) => /^path$/i.test(k)) ?? "PATH"];
  const f = Bun.which(argv[0], { PATH: path ?? "" }) ?? argv[0]; if (!/\.(cmd|bat)$/i.test(f)) return argv;
  let t = ""; try { t = readFileSync(f, "utf8"); } catch { return argv; }
  const ls = t.length < 8192 ? t.split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, " ")).filter(Boolean) : [], rel = NPM_START.exec(ls.pop() ?? "")?.[1]; if (!rel || !ls.every((l) => NPM_LINES.has(l.toLowerCase()))) return argv;
  const dir = dirname(f), to = join(dir, ...rel.split(/[\\/]+/)); if (!existsSync(to)) return argv;
  if (/\.exe$/i.test(to)) return [to, ...argv.slice(1)];
  if (!/\.[cm]?js$/i.test(to)) return argv;
  const own = join(dir, "node.exe"), node = existsSync(own) ? own : Bun.which("node", { PATH: path ?? "" }); return node ? [node, to, ...argv.slice(1)] : argv;
}
// what cmd.exe would act on when it reads a script's command line; Bun starts no script with such an argument (measured with 1.4.5)
const CMD_SIGNS = /["%&|<>^\r\n]/;
/** The Claude command as it can be started here. Windows, where it stays a script (somebody's own `.cmd`): its arguments must hold
 *  nothing cmd.exe acts on, and nothing is escaped for it. `words` (the first message's place in argv) become one plain line,
 *  or are left out (`unsaid`); the settings go as a file (`put`; `drop` when the start is refused after all); a script in a folder with spaces is named by its short name, since
 *  cmd.exe starts nothing when both it and an argument have spaces. What is left over is refused with the reason and what to do. */
export function startable(argv: string[], env: Record<string, string | undefined> = process.env, o: { words?: number; put?: (json: string) => string; drop?: (file: string) => void; win?: boolean; short?: (p: string) => string } = {}): { argv: string[]; unsaid?: boolean } {
  const win = o.win ?? WIN, a = throughShim(argv, env, win); if (!win || a !== argv || !argv.length) return { argv: a };
  const f = Bun.which(argv[0], { PATH: env[Object.keys(env).find((k) => /^path$/i.test(k)) ?? "PATH"] ?? "" }) ?? argv[0]; if (!/\.(cmd|bat)$/i.test(f)) return { argv };
  let file = ""; const no = (why: string) => (file && o.drop?.(file), Object.assign(new Error(`The Claude command is a script (${basename(f)}), and ${why}. Choose Claude Code's own program, claude.exe, in APAD menu → Settings → More settings → Claude Code command.`), { status: 409 }));
  const out: string[] = []; let unsaid = false;
  for (let i = 1; i < argv.length; i++) {
    const x = argv[i], last = argv[i - 1];
    if (!CMD_SIGNS.test(x)) out.push(x);
    else if (i === o.words && !x.startsWith("-")) { const w = x.replace(/\s+/g, " ").replace(/"/g, "'").trim(); if (CMD_SIGNS.test(w)) unsaid = true; else out.push(w); }
    else if (last === "--settings" && o.put && /^\s*\{/.test(x)) { const p = file = o.put(x); if (CMD_SIGNS.test(p)) throw no("Windows cannot give a script the path of APAD's folder, which has a sign in it that means something there"); out.push(p); }
    else if (last === "--remote-control") out.push(x.replace(new RegExp(CMD_SIGNS, "g"), " ").replace(/\s+/g, " ").trim());
    else throw no(`Windows cannot give a script an option with ${/["]/.test(x) ? "quotes" : `the sign ${x.match(CMD_SIGNS)![0].trim() || "of a new line"}`} in it (${x.length > 60 ? `${x.slice(0, 59)}…` : x})`);
  }
  let prog = f; if (/\s/.test(f) && out.some((x) => /\s/.test(x) || !x)) { prog = (o.short ?? shortName)(f); if (!prog || /\s/.test(prog)) throw no("Windows starts no script from a folder with a space in its name when an option has one too"); }
  return { argv: [prog, ...out], ...(unsaid ? { unsaid } : {}) };
}
/** Windows' short name of a file or folder ("" = this drive has none). */
function shortName(p: string): string {
  if (/["%]/.test(p)) return "";
  try { const r = Bun.spawnSync(["cmd.exe", "/d", "/c", `for %I in ("${p}") do @echo %~sI`], { stdout: "pipe", stderr: "ignore", windowsHide: true, cwd: homedir(), timeout: limit(5000) } as any), s = r.stdout.toString().trim().split(/\r?\n/).pop() ?? ""; return s && existsSync(s) ? s : ""; } catch { return ""; }
}
export const OS_NAME = WIN ? "Windows" : process.platform === "darwin" ? "macOS" : "Linux";
/** file name of the Bun runtime APAD carries for THIS system (both can sit side by side in runtime/) */
export const BUN_NAME = WIN ? "bun.exe" : "bun";

/** same path? — Windows compares case-insensitively and with either separator */
export function samePath(a: string, b: string): boolean {
  const n = (x: string) => { let p = x.replace(/[\\/]+$/, ""); try { p = realpathSync.native(p); } catch {} return WIN ? p.replace(/\//g, "\\").toLowerCase() : p; };
  return n(a) === n(b);
}

/** a comparable key of a folder (case-insensitive on Windows) — lets two processes agree on "same folder" */
export function dirKey(dir: string): string {
  let p = dir.replace(/[\\/]+$/, ""); try { p = realpathSync.native(p); } catch {}
  if (WIN) p = p.replace(/\//g, "\\").toLowerCase();
  return new Bun.CryptoHasher("sha256").update(p).digest("hex").slice(0, 32);
}

export function alive(pid: number): boolean {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as any)?.code === "EPERM"; }
}

let created: ((pid: number) => string) | undefined;
/** A mark of the process `pid` that no other process with its number has: its start as the system keeps it, never
 *  compared with the clock (which can be set). The playbook's bin/lock writes the same mark. "" = this system does not say. */
export function bornMark(pid: number): string {
  try {
    if (WIN) {
      if (!created) {
        const { dlopen, ptr } = require("bun:ffi") as any;
        const k = dlopen("kernel32.dll", { OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" }, GetProcessTimes: { args: ["u64", "ptr", "ptr", "ptr", "ptr"], returns: "i32" }, CloseHandle: { args: ["u64"], returns: "i32" } }).symbols;
        created = (p) => {
          const h = k.OpenProcess(0x1000, 0, p); if (!h) return ""; // PROCESS_QUERY_LIMITED_INFORMATION
          const t = [0, 1, 2, 3].map(() => new BigUint64Array(1));
          try { return k.GetProcessTimes(h, ...t.map((x) => ptr(x))) ? String(t[0][0]) : ""; } finally { k.CloseHandle(h); }
        };
      }
      return created(pid);
    }
    if (process.platform === "linux") { const s = readFileSync(`/proc/${pid}/stat`, "utf8"); return s.slice(s.lastIndexOf(")") + 2).split(" ")[19] ?? ""; }
    return Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C", TZ: "UTC" }, stderr: "ignore", timeout: limit(10_000), windowsHide: true } as any).stdout.toString().trim().split(/\s+/).join("_");
  } catch { return ""; }
}
/** Does the process `pid` with this mark still run? Numbers are handed out again, on Windows at once. Without a mark
 *  (written by an older version), or where none can be read now: any process with that number. */
export const stillRuns = (pid: number, mark?: string): boolean => alive(pid) && (!mark || (bornMark(pid) || mark) === mark);
/** The process namespace this program is in: a number of a process says nothing in another one (a container). "" where there are none. */
export const pidSpace = (): string => { try { return WIN ? "" : readlinkSync("/proc/self/ns/pid"); } catch { return ""; } };
/** For ending one: is it certainly that very process? Without a mark to compare, no: a stranger is never ended. */
export const sameProcess = (pid: number, mark: string): boolean => !!mark && alive(pid) && bornMark(pid) === mark;

/** Linux: the process runs server/main.ts and its working folder is `dir` (the server chdirs into its APAD
 *  folder, and /proc/<pid>/cwd follows a rename — QF-05). Windows: answered over HTTP by the caller. */
export function procIsServerIn(pid: number, dir: string): boolean | null {
  if (WIN) return null;
  try {
    const cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    if (!cmd.some((a) => a.endsWith("server/main.ts"))) return false;
    return samePath(readlinkSync(`/proc/${pid}/cwd`), dir);
  } catch { return false; }
}

/** QG-09: a process we started and everything below it, even when it is not a group leader. */
export function killAll(pid: number) {
  if (WIN) { killTree(pid, true); return; }
  const all = [pid, ...descendants(pid)];
  for (const p of all) { try { process.kill(p, "SIGKILL"); } catch {} }
}

/** End a process and everything it started. Windows has no process groups: taskkill /T walks the tree (by start times
 *  too: it leaves a program alone whose dead starter had the number). Windows gives a number out again after about a
 *  hundred starts, so what taskkill left is ended only while it is still the process `mark` (bornMark) names; a pid
 *  read from a file or kept for a while comes with the mark taken then. */
export function killTree(pid: number, force = false, mark = WIN ? bornMark(pid) : ""): void {
  if (mark ? !sameProcess(pid, mark) : WIN && !alive(pid)) return;
  if (WIN) {
    try { Bun.spawnSync(["taskkill", "/PID", String(pid), "/T", ...(force ? ["/F"] : [])], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any); } catch {}
    if (force && sameProcess(pid, mark)) try { process.kill(pid); } catch {}
    return;
  }
  const s = force ? "SIGKILL" : "SIGTERM";
  // E2E-20: the process and its descendants (by parent links) — never the whole process group: a program the session
  // only launched (the browser `claude setup-token` opens through xdg-open) stays in the group after its launcher
  // exits, and a signal would end the user's own browser (it then reports a crash and restores stale pages)
  for (const p of [pid, ...descendants(pid)]) { try { process.kill(p, s); } catch {} }
}
/** killTree for a program this process started, unless it has ended: its number may be another program's then. */
export const hasEnded = (p: { exitCode: number | null; signalCode: unknown }): boolean => p.exitCode !== null || p.signalCode != null;
export function killChild(p: { pid: number; exitCode: number | null; signalCode: unknown }): void { if (!hasEnded(p)) killTree(p.pid, true); }
/** Linux: every live descendant of `pid` (from /proc parent links), deepest last. Windows: none (no /proc; killTree
 *  ends a tree with taskkill /T there). */
export function descendants(pid: number): number[] {
  if (WIN) return [];
  const kids = new Map<number, number[]>();
  try {
    for (const n of require("node:fs").readdirSync("/proc")) {
      if (!/^\d+$/.test(n)) continue;
      let st = ""; try { st = readFileSync(`/proc/${n}/stat`, "utf8"); } catch { continue; }
      const pp = Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[1]);
      if (!kids.has(pp)) kids.set(pp, []); kids.get(pp)!.push(Number(n));
    }
  } catch { return []; }
  const out: number[] = [], todo = [pid];
  while (todo.length) for (const k of kids.get(todo.shift()!) ?? []) { out.push(k); todo.push(k); }
  return out;
}

/** Windows: from now on every program this process starts, and whatever those start, ends with it, however it ends: the
 *  system keeps them together (a job object, closed with its last handle, which only this process has). `others()` = those
 *  that run now, by the system's own list. null: another system, or it could not be had (said once in the log). For a
 *  program of its own only (penpotmake.ts), never the server: a session's programs may outlive that. */
export function endTogether(): { others(): number[] } | null {
  if (!WIN) return null;
  try {
    const { dlopen, ptr } = require("bun:ffi") as any;
    const k = dlopen("kernel32.dll", { CreateJobObjectW: { args: ["ptr", "ptr"], returns: "u64" }, SetInformationJobObject: { args: ["u64", "i32", "ptr", "u32"], returns: "i32" }, AssignProcessToJobObject: { args: ["u64", "u64"], returns: "i32" },
      QueryInformationJobObject: { args: ["u64", "i32", "ptr", "u32", "ptr"], returns: "i32" }, GetCurrentProcess: { args: [], returns: "u64" }, GetLastError: { args: [], returns: "u32" } }).symbols;
    const job = k.CreateJobObjectW(null, null), limits = Buffer.alloc(144); limits.writeUInt32LE(0x2000, 16); // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if (!job || !k.SetInformationJobObject(job, 9, ptr(limits), limits.length) || !k.AssignProcessToJobObject(job, k.GetCurrentProcess())) throw new Error(`Windows error ${k.GetLastError()}`);
    return { others() { // JOBOBJECT_BASIC_PROCESS_ID_LIST: assigned, in the list, then the numbers
      const b = Buffer.alloc(8 + 8 * 1024); if (!k.QueryInformationJobObject(job, 3, ptr(b), b.length, null)) throw new Error("Windows does not list the programs of a job");
      return Array.from({ length: b.readUInt32LE(4) }, (_, i) => Number(b.readBigUInt64LE(8 + 8 * i))).filter((p) => p && p !== process.pid);
    } };
  } catch (e) { console.error(`apad: programs could not be tied to the one that starts them: ${(e as Error).message}`); return null; }
}
/** Wait until `pid` has ended, at most `ms`; true once it has. A kill does not end a process at once: Windows'
 *  TerminateProcess returns before the process is gone, and a signal is delivered later; check after this, not
 *  right after the kill. */
export async function waitExit(pid: number, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (alive(pid)) { if (Date.now() >= end) return false; await Bun.sleep(50); }
  return true;
}

/** killTree(pid, true) without blocking: the server keeps answering while Windows ends the tree (taskkill
 *  takes a noticeable moment each; a Stop with many sessions ran them one after another, synchronously). */
export async function killTreeAsync(pid: number): Promise<void> {
  if (!WIN) { killTree(pid, true); return; }
  const mark = bornMark(pid); if (!mark && !alive(pid)) return;
  try { await Bun.spawn(["taskkill", "/PID", String(pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any).exited; } catch {}
  if (sameProcess(pid, mark)) try { process.kill(pid); } catch {}
}

export interface Program { pid: number; ppid: number; /** its command line, without quotes */ line: string; /** bornMark of the program that is meant; "" = not known, or its number is another's by now */ mark?: string }
/** Every program of this computer that can be seen. Throws when the list cannot be had: that is never "nothing runs". */
export async function programs(): Promise<Program[]> {
  if (process.platform === "linux") return (require("node:fs").readdirSync("/proc") as string[]).filter((n) => /^\d+$/.test(n)).flatMap((n) => {
    try { const s = readFileSync(`/proc/${n}/stat`, "utf8"), x = s.slice(s.lastIndexOf(")") + 2).split(" "); return [{ pid: Number(n), ppid: Number(x[1]), mark: x[19] ?? "", line: readFileSync(`/proc/${n}/cmdline`, "utf8").replace(/\0/g, " ") }]; } catch { return []; } // ended meanwhile
  });
  const q = WIN ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)\" }"] : ["ps", "-axo", "pid=,ppid=,command="];
  let why = "";
  for (let i = 0; i < 3; i++) {
    if (i) await Bun.sleep(1000);
    const p = Bun.spawn(q, { stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true } as any), asked = bornMark(p.pid);
    const [out, err] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]);
    // Windows gives a number out again at once: what started after the question is not certainly the program of the list
    const mark = (pid: number) => { const m = bornMark(pid); return WIN && !(m && asked && BigInt(m) < BigInt(asked)) ? "" : m; };
    const all = out.split(/\r?\n/).map((l) => l.trim().match(/^(\d+)\s+(\d+)\s(.*)$/)).filter((m) => !!m).map((m) => ({ pid: Number(m![1]), ppid: Number(m![2]), line: m![3].replace(/"/g, ""), ...(WIN ? { mark: mark(Number(m![1])) } : {}) }));
    if (p.exitCode === 0 && all.some((x) => x.pid === process.pid)) return all;
    why = err.trim().split("\n")[0].slice(0, 200) || (p.exitCode === 0 ? "it does not hold this program" : `exit ${p.exitCode}`);
  }
  throw new Error(`the list of running programs could not be had: ${why}`);
}
// ---- which program is behind a connection to this server (server/reports-api.ts asks before a report may be posted) ----
/** device: another one; other-user: a program of another account here; own: one of this user's that no session started;
 *  session: one that a session of this server started; unseen: it could not be looked at (never to be taken for "own"). */
export type Peer = "device" | "other-user" | "own" | "session" | "unseen";
export interface PeerAsk {
  /** the other end of the connection, and the port of this server it reached */
  address: string; port: number; to: number;
  /** `NAME=value` that this server puts into the environment of its sessions, and only of its own */
  mark: string;
  /** the programs of its running sessions */
  roots: number[];
}
/** Where the answers come from; tests give recorded ones. */
export interface PeerSystem { win?: boolean; /** Linux: the folder of the processes */ proc?: string; uid?: number; here?: (address: string) => boolean; /** Windows: `netstat -ano`, and one program */ netstat?: () => Promise<string>; look?: (pid: number) => WinProgram | null }
/** An address in one form: IPv4 also when it is written inside IPv6, no zone, no brackets. */
export function plainAddress(a: string): string {
  const x = a.replace(/^\[|\]$/g, "").replace(/%.*$/, "").toLowerCase(); if (!x.includes(":")) return x;
  let c = x; try { c = new URL(`http://[${x}]/`).hostname.slice(1, -1); } catch { return x; }
  const m = c.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/); if (!m) return c;
  const [h, l] = [parseInt(m[1], 16), parseInt(m[2], 16)]; return `${h >> 8}.${h & 255}.${l >> 8}.${l & 255}`;
}
/** Is this address one of this computer's own? */
export function ownAddress(a: string): boolean {
  const x = plainAddress(a);
  return /^127\./.test(x) || x === "::1" || Object.values(networkInterfaces()).some((l) => l?.some((i) => plainAddress(i.address) === x));
}
/** The kernel's own table of connections (/proc/net/tcp, tcp6): each word of an address has its bytes reversed. */
export function kernelConnections(text: string): { address: string; port: number; to: number; uid: number; inode: string }[] {
  const addr = (h: string) => { const b = (h.match(/.{8}/g) ?? []).map((w) => w.match(/../g)!.reverse()); return b.length === 1 ? b[0].map((x) => parseInt(x, 16)).join(".") : plainAddress(b.map((w) => `${w[0]}${w[1]}:${w[2]}${w[3]}`).join(":")); };
  return text.split("\n").flatMap((l) => {
    const c = l.trim().split(/\s+/), a = c[1]?.match(/^([0-9A-F]{8}|[0-9A-F]{32}):([0-9A-F]{4})$/), r = c[2]?.match(/:([0-9A-F]{4})$/);
    return a && r && c.length > 9 ? [{ address: addr(a[1]), port: parseInt(a[2], 16), to: parseInt(r[1], 16), uid: Number(c[7]), inode: c[9] }] : [];
  });
}
function linuxPeer(q: PeerAsk, proc: string, me: number): Peer {
  const read = (f: string) => { try { return readFileSync(`${proc}/${f}`, "utf8"); } catch { return null; } }, at = plainAddress(q.address);
  const hits = ["net/tcp", "net/tcp6"].flatMap((f) => kernelConnections(read(f) ?? "")).filter((c) => c.address === at && c.port === q.port && c.to === q.to);
  // a connection whose program closed it, or ended, belongs to nobody any more: the kernel then says inode 0 and user 0
  if (!hits.length || hits.some((c) => c.inode === "0")) return "unseen";
  const mine = new Set(hits.filter((c) => c.uid === me).map((c) => `socket:[${c.inode}]`)); if (!mine.size) return "other-user";
  const held = new Set<string>(), holders: number[] = [];
  for (const n of readdirSync(proc)) {
    if (!/^\d+$/.test(n)) continue;
    let fds: string[]; try { fds = readdirSync(`${proc}/${n}/fd`); } catch { continue; } // another user's, or closed to every other program
    for (const fd of fds) { let l = ""; try { l = readlinkSync(`${proc}/${n}/fd/${fd}`); } catch { continue; } if (mine.has(l)) { held.add(l); if (!holders.includes(Number(n))) holders.push(Number(n)); } }
  }
  if (held.size < mine.size) return "unseen";
  let seen = true;
  for (const h of holders) {
    // the program itself and each one above it: a program can be started without the mark, but not without its starter
    for (let p = h, up = 0; p > 1 && up < 200; up++) {
      if (q.roots.includes(p)) return "session";
      const env = read(`${p}/environ`); if (env !== null && env.split("\0").includes(q.mark)) return "session"; if (env === null && p === h) seen = false;
      const st = read(`${p}/stat`); if (st === null) { if (p === h) seen = false; break; }
      p = Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[1]) || 0;
    }
  }
  return seen ? "own" : "unseen";
}
/** The programs `netstat -ano` names for a connection from address:port to the port `to`. The word of the state is in the
 *  system's language, so it is not read; 0 = a connection whose program is gone. */
export function netstatOwners(text: string, address: string, port: number, to: number): number[] {
  const at = plainAddress(address);
  return [...new Set(text.split(/\r?\n/).flatMap((l) => {
    const c = l.trim().split(/\s+/), a = c[1]?.match(/^(.*):(\d+)$/), r = c[2]?.match(/^(.*):(\d+)$/), pid = c[c.length - 1];
    return c[0] === "TCP" && c.length >= 5 && a && r && /^\d+$/.test(pid) && plainAddress(a[1]) === at && Number(a[2]) === port && Number(r[2]) === to ? [Number(pid)] : [];
  }))];
}
/** Windows: whose is the program `pid`? A session's when it, or a starter of it, carries the mark of this server's sessions or is
 *  a session's own program. The mark is handed on to whatever a program starts, so it stays when the starters have ended,
 *  after the session's end and over a restart of this server. A starter counts only while it is older than what it
 *  started (a number is given out again). Git Bash hands its own programs their environment in another way, and
 *  one started with an emptied one has none: neither holds USERPROFILE, which every program of a signed-in user has, a browser
 *  above all. So a program without it could not be looked at. */
export function windowsPeer(pid: number, roots: number[], mark: string, look: (pid: number) => WinProgram | null = winProgram): Peer {
  const it = look(pid); if (!it) return "unseen";
  for (let p = pid, x: WinProgram | null = it, n = 0; x && n < 200; n++) {
    if (roots.includes(p) || x.env?.includes(mark)) return "session";
    const up: WinProgram | null = x.up && x.up !== p ? look(x.up) : null; if (!up || up.born > x.born) break;
    p = x.up; x = up;
  }
  return it.mine === false ? "other-user" : it.mine && it.env?.some((v) => /^USERPROFILE=./i.test(v)) ? "own" : "unseen";
}
/** Whose program is at the other end of this connection? Looked up each time: a connection says nothing about the next one. */
export async function peerOf(q: PeerAsk, sys: PeerSystem = {}): Promise<Peer> {
  try {
    if (!q.address || !q.port) return "unseen";
    if (!(sys.here ?? ownAddress)(q.address)) return "device";
    if (sys.win ?? WIN) {
      const ask = async (argv: string[]) => { const r = await run(argv, { env: process.env, timeout: limit(20_000) }); if (r.code !== 0) throw new Error(`${programName(argv)} gave no answer`); return r.out; };
      const pids = netstatOwners(await (sys.netstat ?? (() => ask(["netstat.exe", "-ano", "-p", plainAddress(q.address).includes(":") ? "TCPv6" : "TCP"])))(), q.address, q.port, q.to);
      if (!pids.length || pids.includes(0)) return "unseen";
      const is: Peer[] = []; for (const pid of pids) is.push(windowsPeer(pid, q.roots, q.mark, sys.look));
      return (["session", "unseen", "own", "other-user"] as const).find((x) => is.includes(x))!;
    }
    return process.platform === "linux" || sys.proc ? linuxPeer(q, sys.proc ?? "/proc", sys.uid ?? process.getuid!()) : "unseen";
  } catch (e) { console.error(`apad: which program asked could not be found out: ${(e as Error).message.split("\n")[0].slice(0, 200)}`); return "unseen"; }
}

/** Ends every program whose command line `is` one meant, with all it started; looks again until there is none. For what
 *  descent does not reach: a Flatpak browser's pages are children of Flatpak's own service, and one that does not end
 *  keeps the browser's sandbox with it. So `is` must ask for something only the program meant has: a folder made for it.
 *  A number that is another program's by now is left alone. */
export async function endPrograms(is: (line: string) => boolean, list = programs): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const found = (await list()).filter((p) => p.pid !== process.pid && is(p.line)); if (!found.length) return;
    const all = new Map(found.map((p) => [p.pid, p.mark ?? bornMark(p.pid)])); for (const p of found) if (sameProcess(p.pid, all.get(p.pid)!)) for (const d of descendants(p.pid)) if (!all.has(d)) all.set(d, bornMark(d));
    for (const [pid, mark] of all) if (!sameProcess(pid, mark)) continue; else if (WIN) await killTreeAsync(pid); else try { process.kill(pid, "SIGKILL"); } catch {}
    await Bun.sleep(100);
  }
}
/** Is this a browser, or one of its parts, whose profile is the folder `dir` or lies in it? */
export function browserIn(line: string, dir: string): boolean {
  const same = (x: string) => (WIN ? x.toLowerCase().replace(/\//g, "\\") : x), l = `${same(line).trimEnd()} `, at = same(`--user-data-dir=${dir}`);
  return l.includes(`${at} `) || l.includes(at + (WIN ? "\\" : "/"));
}
/** Linux: ends every part of a browser whose profile is `dir` or lies in it. Windows: `endTogether` does it. */
export const endBrowsers = async (dir: string): Promise<void> => { if (process.platform === "linux") await endPrograms((line) => browserIn(line, dir)); };

/** A program and its step for the log ("git fetch", "bun doctor.ts"), never a path or another argument. */
export function programName(argv: string[]): string {
  const base = (p: string) => p.split(/[\\/]/).pop()!, name = base(argv[0] ?? "").replace(/\.exe$/i, "");
  let i = 1; while (i < argv.length && argv[i].startsWith("-")) i += name === "git" && (argv[i] === "-c" || argv[i] === "-C") ? 2 : 1;
  const step = base(argv[i] ?? ""); return /^[\w.-]{1,40}$/.test(step) && (name === "git" || /\.\w+$|^update-project$/.test(step)) ? `${name} ${step}` : name;
}
const noStart = new Set<string>();
/** What `run` gives for a program without an exit code of its own (ended at the limit, or from outside): a failure by every
 *  comparison, as a shell gives it. */
export const ENDED = 137;
export interface Ran { /** ENDED; 127: it could not be started */ code: number; out: string; err: string; /** what it printed, as bytes */ raw: Uint8Array; /** ended at the limit */ killed: boolean }
/** Run a program to its end, or to `timeout` (ms): the one way the server does it without blocking. At the limit its
 *  whole tree goes, and the answer does not wait for the output pipes: a program it started (git's transport helper) may
 *  hold them open for as long as a server stays silent (R10-05). A program that was ended or did not start is one line in
 *  the log, for the caller may see only an ordinary failure; `quiet`: where that is an answer the caller expects. */
export async function run(argv: string[], o: { env: Record<string, string | undefined>; timeout: number; cwd?: string; input?: string | Uint8Array; started?: (p: Bun.Subprocess) => void; quiet?: boolean; /** whose wait it is (recorder.ts) */ flow?: Flow }): Promise<Ran> {
  let over = () => {}; const none = new Uint8Array(0), say = (what: string) => { if (!o.quiet) console.error(`apad: ${programName(argv)} ${what}`); };
  try {
    const p = Bun.spawn(argv, { cwd: o.cwd, stdin: o.input === undefined ? "ignore" : Buffer.from(o.input as string), stdout: "pipe", stderr: "pipe", env: o.env, windowsHide: true } as any); over = program(argv, { limit: o.timeout, pid: p.pid, flow: o.flow, env: o.env }); o.started?.(p);
    let t: Timer | undefined;
    const late = new Promise<null>((res) => { t = setTimeout(() => { if (!hasEnded(p)) void killTreeAsync(p.pid); try { p.kill("SIGKILL"); } catch {} res(null); }, o.timeout); });
    const r = await Promise.race([Promise.all([new Response(p.stdout as any).arrayBuffer(), new Response(p.stderr as any).text(), p.exited]), late]);
    clearTimeout(t);
    if (r === null) { say(`did not end within ${o.timeout / 1000} s and was ended`); return { code: ENDED, out: "", err: `timed out after ${Math.round(o.timeout / 1000)} s`, raw: none, killed: true }; }
    if (p.exitCode === null) say(`was ended from outside (${p.signalCode ?? "no exit code"})`);
    const raw = new Uint8Array(r[0]);
    return { code: p.exitCode ?? ENDED, out: Buffer.from(raw).toString(), err: r[1], raw, killed: false };
  } catch (e) {
    const name = programName(argv).split(" ")[0]; if (!noStart.has(name)) { noStart.add(name); say(`did not start (${(e as any)?.code ?? "no reason given"})`); } // once: a missing git is asked for again and again
    return { code: 127, out: "", err: (e as Error).message, raw: none, killed: false };
  } finally { over(); }
}

/** atomic.ts, behind the guard of the program folder (D60). */
export function replaceFile(tmp: string, dst: string): void { checkWrite(dst, "replace file"); renameOver(tmp, dst); }
export function writeAtomic(file: string, data: string | Uint8Array, mode?: number): void { checkWrite(file, "write file"); write(file, data, mode); }

/** D123 S8: the text of a small regular file, or why not: never follows a link, never waits on a FIFO or a device
 *  (POSIX: O_NOFOLLOW | O_NONBLOCK; Windows has neither, and fstat refuses what is not a regular file), reads at most
 *  `max` + 1 bytes. "big" = larger than `max`; "other" = not a regular file (left where it is); "gone" = cannot open;
 *  "changed" = not the file `seen` (an lstat taken before) described. */
export function readSmallFile(path: string, max: number, seen?: { dev: number; ino: number; size: number; mtimeMs: number }): { text: string; bytes: Uint8Array } | { not: "big" | "other" | "gone" | "changed" } {
  let fd: number;
  try { fd = openSync(path, WIN ? "r" : fsc.O_RDONLY | (fsc.O_NOFOLLOW ?? 0) | (fsc.O_NONBLOCK ?? 0)); }
  catch (e) { return { not: (e as any)?.code === "ELOOP" ? "other" : "gone" }; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return { not: "other" };
    // R6: the file opened is the one looked at before (POSIX: same device and inode; Windows, whose inode numbers
    // Bun may not report: same size and time), else it was swapped in between and is not read
    if (seen && (WIN ? st.size !== seen.size || st.mtimeMs !== seen.mtimeMs : st.dev !== seen.dev || st.ino !== seen.ino)) return { not: "changed" };
    if (st.size > max) return { not: "big" };
    const buf = Buffer.alloc(max + 1); let n = 0, r = 0;
    while (n < buf.length && (r = readSync(fd, buf, n, buf.length - n, null)) > 0) n += r;
    return n > max ? { not: "big" } : { text: buf.subarray(0, n).toString("utf8"), bytes: buf.subarray(0, n) };
  } catch { return { not: "gone" }; }
  finally { try { closeSync(fd); } catch {} }
}

/** One rename that never overwrites (D60 migration): refuses when `dst` exists; on Windows a file held open by
 *  another program (reader, virus scanner, indexer) refuses the rename for a moment — retried for up to `ms`.
 *  Test hook: APAD_TEST_RENAME_FAIL=<name> refuses renaming an entry of that name (as a held file would). */
export function renameRetry(src: string, dst: string, ms = 2000): void {
  if (existsSync(dst)) throw Object.assign(new Error(`${dst} exists`), { code: "EEXIST" });
  if (process.env.APAD_TEST_RENAME_FAIL && require("node:path").basename(src) === process.env.APAD_TEST_RENAME_FAIL) throw Object.assign(new Error(`test: ${src} is in use`), { code: "EBUSY" });
  for (let t = Date.now(); ;) {
    try { renameSync(src, dst); return; }
    catch (e) { const c = (e as any)?.code; if (!WIN || Date.now() - t >= ms || !["EPERM", "EBUSY", "EACCES"].includes(c)) throw e; held.wait(100); }
  }
}

/** Start a program that outlives us: own session (Linux) / no console window (Windows), output appended
 *  to `log`. node:child_process with file descriptors — Bun.spawn numeric-fd stdio proved unreliable. */
/** Windows refuses to start a program whose working folder is longer than about 258 characters, even with long
 *  paths enabled — the start fails with a misleading "no such file" for the program itself (for example a
 *  278-character APAD folder). Such a folder is given in its short 8.3 form (the same folder); a drive without short names gets the
 *  home folder instead (the program then works by full paths, as APAD's do). Other systems: unchanged. */
const shortCache = new Map<string, string>();
export function workDir(p: string | undefined): string | undefined {
  if (!WIN || !p || p.length < 248) return p;
  const hit = shortCache.get(p); if (hit) return hit;
  let s = "";
  try {
    const r = Bun.spawnSync(["cmd.exe", "/d", "/c", `for %I in ("${p}") do @echo %~sI`], { stdout: "pipe", stderr: "ignore", windowsHide: true, cwd: homedir() } as any);
    s = r.stdout.toString().trim().split(/\r?\n/).pop() ?? "";
  } catch {}
  const out = s && s.length < 248 && existsSync(s) ? s : homedir();
  shortCache.set(p, out); return out;
}

/** The last `max` bytes of a file, from the start of a line. */
export function fileEnd(path: string, max: number): string {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size, from = Math.max(0, size - max), buf = Buffer.alloc(size - from); let n = 0, r = 0;
    while (n < buf.length && (r = readSync(fd, buf, n, buf.length - n, from + n)) > 0) n += r;
    return buf.subarray(from ? buf.indexOf(10) + 1 : 0, n).toString("utf8");
  } finally { closeSync(fd); }
}
/** The server's log keeps its newest megabyte. Shortened in place: this server writes to it already (every write goes to its end). */
export const LOG_KEPT = 1024 * 1024;
export function trimLog(log: string): void { try { if (statSync(log).size > LOG_KEPT) { checkWrite(log, "log"); writeFileSync(log, fileEnd(log, LOG_KEPT)); } } catch {} }

export function spawnDetached(argv: string[], log: string, env: Record<string, string | undefined>, cwd?: string): number {
  checkWrite(log, "log");
  const fd = openSync(log, "a", 0o600);
  try {
    const c = spawn(argv[0], argv.slice(1), { detached: true, stdio: ["ignore", fd, fd], windowsHide: true, env: env as any, cwd: workDir(cwd) });
    c.unref();
    return c.pid ?? 0;
  } finally { closeSync(fd); }
}

/** Every program here that may be a Python 3, in the order to ask them: Windows `py -3`, `python`, `python3` (never the
 *  Microsoft Store stand-in in WindowsApps, which opens the Store instead of running); Linux `python3`, `python`; then
 *  the one APAD installed for this user (D105). */
export function pythonCandidates(): string[][] {
  // every folder on the search path in turn (the first `python3` found may be one that does not run or is too old)
  const sp = systemSearchPath(), dirs = (sp ?? (process.env.PATH ?? process.env.Path ?? "")).split(WIN ? ";" : ":").filter(Boolean);
  const which = (n: string) => dirs.map((d) => Bun.which(n, { PATH: d })).filter((p): p is string => !!p);
  const tries: string[][] = [], seen = new Set<string>(), add = (a: string[]) => { const k = a.join("\0"); if (!seen.has(k)) { seen.add(k); tries.push(a); } };
  if (WIN) {
    const ok = (p: string) => !/[\\/]WindowsApps[\\/]/i.test(p);
    for (const p of which("py")) if (ok(p)) add([p, "-3"]);
    for (const n of ["python", "python3"]) for (const p of which(n)) if (ok(p)) add([p]);
  } else for (const n of ["python3", "python"]) for (const p of which(n)) add([p]);
  const ap = apadPython(); if (ap) tries.push([ap]);
  return tries;
}
/** Python 3 (at least PY_MIN) for the playbook's tools: the first candidate that runs and says so. null = none. `late` is
 *  called for each one that is there but did not answer in time: then it is not known that this computer has none.
 *  `within`: the most the whole look may take (ms), for one that somebody waits for; else each candidate has its own limit. */
export const pythonArgv = (late?: () => void, within?: number): string[] | null => {
  const end = within === undefined ? null : performance.now() + limit(within);
  return pythonCandidates().find((a) => { if (end === null) return pythonVersion(a, late); const left = Math.ceil(end - performance.now()); if (left <= 0) { late?.(); return false; } return pythonVersion(a, late, left); }) ?? null;
};

/** Windows: is this command a program of the MSYS or Cygwin runtime (Git Bash, MSYS2)? Judged by the runtime's own
 *  file beside the program; Git's bin\bash.exe is a starter for the one in usr\bin. */
export function runsMsys(argv: string[]): boolean {
  if (!WIN || !argv[0]) return false;
  const exe = Bun.which(argv[0]) ?? argv[0], dir = dirname(exe);
  return [dir, join(dir, "..", "usr", "bin")].some((d) => ["msys-2.0.dll", "cygwin1.dll"].some((f) => existsSync(join(d, f))));
}
/** Does this Windows' console take key events in that form? Measured: builds 20348 and 26100 do (it typed nothing in
 *  any program measured). Older ones (Windows 10) are not measured and could type it as text: not used there. Whether the
 *  console announces it (mode 9001) is no measure: build 20348 takes them without saying so. */
export const consoleTakesKeyEvents = (build = WIN ? Number(release().split(".")[2]) : 0) => build >= 20348;
/** Releasing Shift, in the form the Windows console reads key events from a terminal (win32-input-mode,
 *  `ESC [ Vk;Sc;Uc;Kd;Cs;Rc _`): an event that types nothing. */
export const MSYS_SPARE_KEY = "\x1b[16;42;0;0;0;1_";
/** Esc pressed and released, in the same form */
export const ESC_KEY = "\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_";
/** The MSYS runtime throws away one key event too many when two of its threads meet at a size change, so the first key
 *  typed after a resize is now and then lost (msys2/msys2-runtime issue 414; rates: agent/KNOWN_ISSUES.md). A spare
 *  event gives it something else to throw away: one right after the resize, one in front of the next input (either
 *  alone still lost or held back a line now and then).
 *  Once a console has received one such event, build 26100 no longer takes an ESC that ends the input for the Esc key:
 *  it keeps it as the start of a sequence and drops it at the next key (microsoft/terminal, stateMachine.cpp,
 *  EncounteredWin32InputModeSequence). So from the first spare event on, that Esc is sent as a key event too. */
export class ResizeSpare {
  private due = false; private sent = false;
  constructor(private on: boolean) {}
  static for(argv: string[]) { return new ResizeSpare(consoleTakesKeyEvents() && runsMsys(argv)); }
  /** what to write right after a resize, "" = nothing */
  resized(): string { this.due = this.sent = this.on; return this.due ? MSYS_SPARE_KEY : ""; }
  /** typed input as it is to be written, in one write: the spare event stays in front */
  typed(data: Uint8Array | string): Uint8Array | string {
    if (!this.sent) return data;
    const first = this.due ? MSYS_SPARE_KEY : ""; this.due = false;
    // Esc alone, or Alt with a character that could go on as a sequence (`ESC [`, `ESC O`, `ESC #` …); latin1 keeps every byte
    return Buffer.from(first + Buffer.from(data as Uint8Array).toString("latin1").replace(/\x1b(?=[ -\/OPX[\]^_]?$)/, ESC_KEY), "latin1");
  }
}

/** Run briefly, capture output, never through a shell. */
export function runQuiet(argv: string[], timeoutMs = 20000, env?: Record<string, string | undefined>): { ok: boolean; out: string } {
  try {
    const r = Bun.spawnSync(argv, { stdout: "pipe", stderr: "pipe", timeout: limit(timeoutMs), env: (env ?? process.env) as any, windowsHide: true } as any);
    return { ok: r.exitCode === 0, out: r.stdout.toString() + r.stderr.toString() };
  } catch { return { ok: false, out: "" }; }
}

// ---- graphical messages (R10: a double-click never needs a terminal) ----
export type GuiKind = "info" | "error" | "question";
/** QJ-14 test switch APAD_TEST_NO_OPEN=1: no browser, dialog or notification ever opens on the real desktop; the
 *  program writes what it would have opened as one line of its log (a login link with its token hidden) instead. */
export const noOpen = () => !!process.env.APAD_TEST_NO_OPEN;
const wouldOpen = (what: string) => console.error(`apad: APAD_TEST_NO_OPEN — would open ${what.replace(/([?&#]token=)[^&\s]+/g, "$1…")}`);
const hasDisplay = () => WIN || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY || process.env.APAD_GUI_FORCE);
const entities = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A Linux message box that shows `text` as it is written, whatever it holds (a line of a log): both tools read a
 *  backslash as the start of an escape; zenity reads the text as Pango markup, kdialog as rich text when it looks like it. */
export function dialogArgv(tool: "kdialog" | "zenity", kind: GuiKind, title: string, text: string): string[] {
  const t = entities(text).replace(/\\/g, "\\\\");
  return tool === "kdialog" ? ["kdialog", "--title", title, kind === "question" ? "--yesno" : kind === "error" ? "--error" : "--msgbox", `<qt>${t.replace(/\n/g, "<br>")}</qt>`]
    : ["zenity", kind === "question" ? "--question" : kind === "error" ? "--error" : "--info", `--title=${title}`, `--text=${t}`];
}
/** Native message box; for "question" the result is true = yes. Falls back to a notification or, as a
 *  last resort, a local HTML page in the browser. */
export async function gui(kind: GuiKind, title: string, text: string, stateDir?: string): Promise<boolean> {
  console.error(`apad: ${title} — ${text}`);
  if (process.env.APAD_GUI_LOG) { // tests: record instead of showing; APAD_GUI_ANSWER=yes answers questions
    try { writeFileSync(process.env.APAD_GUI_LOG, JSON.stringify({ kind, title, text }) + "\n", { flag: "a" }); } catch {}
    for (const hold = testSwitch("APAD_TEST_GUI_HOLD"); hold && existsSync(hold);) await Bun.sleep(50); // a message nobody has closed yet
    return kind === "question" ? process.env.APAD_GUI_ANSWER === "yes" : true;
  }
  if (noOpen()) { wouldOpen(`a ${kind} window: ${title}`); return kind === "question" ? process.env.APAD_GUI_ANSWER === "yes" : true; } // QJ-14
  if (WIN) {
    // text travels in the environment, never in a command line (no quoting, no injection)
    const btn = kind === "question" ? "YesNo" : "OK", icon = kind === "error" ? "Error" : kind === "question" ? "Question" : "Information";
    const r = runQuiet(["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
      `Add-Type -AssemblyName System.Windows.Forms; [Console]::Out.Write([System.Windows.Forms.MessageBox]::Show($env:APAD_MSG_TEXT, $env:APAD_MSG_TITLE, '${btn}', '${icon}'))`],
      24 * 3600 * 1000, { ...process.env, APAD_MSG_TEXT: text, APAD_MSG_TITLE: title });
    if (r.out) return kind === "question" ? /Yes/.test(r.out) : true;
  } else if (hasDisplay()) {
    for (const tool of ["kdialog", "zenity"] as const) if (Bun.which(tool)) {
      const r = Bun.spawnSync(dialogArgv(tool, kind, title, text), { stdout: "ignore", stderr: "ignore", windowsHide: true } as any);
      return kind === "question" ? r.exitCode === 0 : true;
    }
  }
  if (kind === "question") return false; // no way to ask: treat as "no"; the caller says what to do instead
  if (notify(title, text)) return true;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  let page = join(stateDir ?? tmpdir(), "launch-message.html");
  try { checkWrite(page, "message page"); mkdirSync(stateDir ?? tmpdir(), { recursive: true }); writeFileSync(page, "x"); } catch { page = join(tmpdir(), "apad-launch-message.html"); }
  try { writeFileSync(page, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>APAD</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#070b12;color:#eef2f7;color-scheme:dark;font:14px/20px system-ui,sans-serif"><main style="box-sizing:border-box;max-width:min(560px,calc(100% - 40px));padding:24px;background:#0f1622;border-radius:24px;overflow-wrap:anywhere"><h1 style="margin:0 0 8px;font-size:18px;line-height:24px">${esc(title)}</h1><p style="margin:0;color:#c5ceda">${esc(text).replace(/\n/g, "<br>")}</p></main></body>\n`); } catch {}
  await openUrl(page);
  return true;
}
/** D69 A two-button window that does NOT block (the server keeps serving while it is open): `answer` is "yes"
 *  (the first button), "no" (the second button or the window closed) or "none" (no way to show one here: no
 *  display, no kdialog/zenity, Windows without a desktop, or the test switches). `close()` takes the window away (the server stopped). */
/** `aside`: it comes by itself, not on a click, so it stands in front of the other windows and leaves them the keyboard; what is typed
 *  on into it anyway (a desktop that gives each new window the keyboard) means `no`, and closing it answers nothing ("closed"). */
export function askWindow(title: string, text: string, yes: string, no: string, aside = false): { answer: Promise<"yes" | "no" | "none" | "closed">; close: () => void } {
  const none = { answer: Promise.resolve("none" as const), close: () => {} };
  const standIn = testSwitch("APAD_TEST_WINDOW");
  if (standIn) { // tests: a stand-in answers "yes" / "no" on its first output line
    const w = spawnWindow([process.execPath, standIn, "ask"], { ...process.env, APAD_MSG_TEXT: text, APAD_MSG_TITLE: title, APAD_MSG_YES: yes, APAD_MSG_NO: no }, () => {});
    return { answer: w.done.then((r) => (r.last === "yes" ? "yes" : r.last === "no" || r.last === "closed" ? r.last : "none")), close: w.close };
  }
  if (process.env.APAD_GUI_LOG || process.env.APAD_NO_STATUS_WINDOW) return none;
  if (noOpen()) { wouldOpen(`a window: ${title}`); return none; } // QJ-14
  let argv: string[] | null = null;
  const env = { ...process.env, APAD_MSG_TEXT: text, APAD_MSG_TITLE: title, APAD_MSG_YES: yes, APAD_MSG_NO: no };
  if (WIN) {
    // text travels in the environment, never in a command line (no quoting, no injection)
    argv = ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
      // windowsHide (no console window) also hides the form's first showing: ShowWindow in Shown makes it visible
      "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::EnableVisualStyles(); " +
      "Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition 'using System; using System.Runtime.InteropServices; namespace ApadUi { public class Win { [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h, int c); } public class Aside : System.Windows.Forms.Form { protected override bool ShowWithoutActivation { get { return true; } } } }'; " +
      `$f = New-Object ${aside ? "ApadUi.Aside" : "System.Windows.Forms.Form"}; ` +
      "$f.Text = $env:APAD_MSG_TITLE; $f.Width = 460; $f.Height = 190; $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.StartPosition = 'CenterScreen'; " +
      "$l = New-Object System.Windows.Forms.Label; $l.Text = $env:APAD_MSG_TEXT; $l.Left = 14; $l.Top = 12; $l.Width = 420; $l.Height = 80; $f.Controls.Add($l); " +
      "$y = New-Object System.Windows.Forms.Button; $y.Text = $env:APAD_MSG_YES; $y.Left = 150; $y.Top = 105; $y.Width = 130; $y.DialogResult = 'Yes'; $f.Controls.Add($y); " +
      "$n = New-Object System.Windows.Forms.Button; $n.Text = $env:APAD_MSG_NO; $n.Left = 295; $n.Top = 105; $n.Width = 130; $n.DialogResult = 'No'; $f.Controls.Add($n); " +
      (!aside ? "$f.add_Shown({ [void][ApadUi.Win]::ShowWindow($f.Handle, 5); $f.Activate() }); $f.AcceptButton = $y; [Console]::Out.Write($f.ShowDialog())"
      // in front of all windows and without the keyboard (SW_SHOWNOACTIVATE), which ShowDialog would take; a click meant for what lay there before does not count in the first second
      : "$f.TopMost = $true; $n.TabIndex = 0; $y.TabIndex = 1; $f.AcceptButton = $n; $script:said = 'Cancel'; $y.Enabled = $false; $n.Enabled = $false; $t = New-Object System.Windows.Forms.Timer; $t.Interval = 1000; $t.add_Tick({ $t.Stop(); $n.Enabled = $true; $y.Enabled = $true; [void]$n.Select() }); " +
        "$y.add_Click({ $script:said = 'Yes'; $f.Close() }); $n.add_Click({ $script:said = 'No'; $f.Close() }); $f.add_Shown({ [void][ApadUi.Win]::ShowWindow($f.Handle, 4); $t.Start() }); [System.Windows.Forms.Application]::Run($f); [Console]::Out.Write($script:said)")];
  } else if (hasDisplay()) {
    // aside: Enter and Space press kdialog's first button, and closing the window is its third; zenity has a switch for the first
    if (Bun.which("kdialog")) argv = ["kdialog", "--title", title, ...(aside ? ["--yes-label", no, "--no-label", yes, "--cancel-label", "Close", "--yesnocancel"] : ["--yes-label", yes, "--no-label", no, "--yesno"]), text];
    else if (Bun.which("zenity")) argv = ["zenity", "--question", `--title=${title}`, `--text=${text}`, `--ok-label=${yes}`, `--cancel-label=${no}`, ...(aside ? ["--default-cancel"] : [])];
  }
  if (!argv) return none;
  let p: ReturnType<typeof Bun.spawn>;
  try { p = Bun.spawn(withParent(argv), { env, stdout: "pipe", stderr: "ignore", stdin: "ignore", windowsHide: true } as any); } catch { return none; }
  const answer = (async () => {
    const out = await new Response(p.stdout as ReadableStream).text().catch(() => "");
    const code = await p.exited;
    // Windows: no answer at all = the form could not be shown (no desktop: a service, a remote shell) → as without a display
    if (WIN && !out.trim()) return "none" as const;
    if (WIN) return /^Yes/.test(out.trim()) ? "yes" as const : aside && /^Cancel/.test(out.trim()) ? "closed" as const : "no" as const;
    // (kdialog that could not show it ends with another code)
    if (aside && argv![0] === "kdialog") return (["no", "yes", "closed"] as const)[code] ?? "none" as const;
    return code === 0 ? "yes" as const : "no" as const;
  })();
  return { answer, close: () => { try { if (WIN) killChild(p); else p.kill(); } catch {} } };
}
/** Linux: the window process ends with this one — a server killed outright (or crashed) never leaves a window for a
 *  dead server behind (D74). `close()` (TERM to the wrapper) ends the window too. Windows: the form watches itself. */
const WATCH = `p=$1; shift; "$@" & k=$!; trap 'kill $k 2>/dev/null; exit 143' TERM INT HUP; (while kill -0 "$p" 2>/dev/null; do sleep 1; done; kill $k 2>/dev/null) >/dev/null 2>&1 & w=$!; wait $k; c=$?; kill $w 2>/dev/null; exit $c`;
const withParent = (argv: string[]) => (WIN ? argv : ["sh", "-c", WATCH, "sh", String(process.pid), ...argv]);

/** A window process whose stdout is read line by line: `onLine` per line as it comes, `done` with the last line and the exit code. */
function spawnWindow(argv: string[], env: Record<string, string | undefined>, onLine: (l: string) => void): { done: Promise<{ last: string; code: number | null; ms: number; err: string; failed?: boolean }>; close: () => void } {
  const t0 = Date.now();
  let p: ReturnType<typeof Bun.spawn>;
  // Linux: what the dialog tool says on its error channel is kept (D80: "cannot open display" tells a box that never showed from one the user closed)
  try { p = Bun.spawn(withParent(argv), { env: { ...env, APAD_PARENT_PID: String(process.pid) }, stdout: "pipe", stderr: WIN ? "ignore" : "pipe", stdin: "ignore", windowsHide: true } as any); }
  catch { return { done: Promise.resolve({ last: "", code: null, ms: 0, err: "", failed: true }), close: () => {} }; }
  let closed = false;
  const errText = WIN ? Promise.resolve("") : new Response(p.stderr as ReadableStream).text().then((t) => t.slice(-2000)).catch(() => "");
  const done = (async () => {
    let buf = "", last = "";
    const dec = new TextDecoder();
    try {
      for await (const chunk of p.stdout as ReadableStream<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) { last = l; if (!closed) onLine(l); } }
      }
    } catch {}
    if (buf.trim()) { last = buf.trim(); if (!closed) onLine(last); }
    return { last, code: await p.exited, ms: Date.now() - t0, err: await errText };
  })();
  return { done, close: () => { closed = true; try { if (WIN) killChild(p); else p.kill(); } catch {} } };
}

/** D74 (D69 redesigned) The "APAD is running" window: ONE window for the server's whole life, which never opens
 *  anything by itself and never comes back after a click. Linux: a message box whose only button is `stop`
 *  (kdialog --msgbox / zenity --info with an ok-label); Windows: a form with `open` (a click handler: `onOpen` runs,
 *  the form stays) and `stop`. `done`: "stop" (the stop button or the window closed) or "none" (no way to show one:
 *  no display, neither tool, Windows without a desktop, the test switches). `close()` takes it away. */
export function runningWindow(title: string, text: string, stop: string, open: string, onOpen: () => void): { done: Promise<"stop" | "none">; close: () => void; how?: Promise<string> } {
  const none = { done: Promise.resolve("none" as const), close: () => {} };
  const env = { ...process.env, APAD_MSG_TEXT: text, APAD_MSG_TITLE: title, APAD_MSG_YES: open, APAD_MSG_NO: stop };
  const lines = (argv: string[]) => { // protocol of the form and the test stand-in: "open" per click, then "stop"
    const w = spawnWindow(argv, env, (l) => { if (l === "open") onOpen(); });
    // no final line = the form could not be shown (no desktop: a service, a remote shell) → as without a display, never "stop"
    return { done: w.done.then((r) => (r.last.startsWith("stop") ? "stop" as const : "none" as const)), close: w.close };
  };
  const standIn = testSwitch("APAD_TEST_WINDOW");
  if (standIn) return lines([process.execPath, standIn, "running"]);
  if (process.env.APAD_GUI_LOG || process.env.APAD_NO_STATUS_WINDOW) return none;
  if (noOpen()) { wouldOpen(`a window: ${title}`); return none; } // QJ-14
  const argv = runningWindowArgv(title, text, stop);
  if (!argv) return none;
  if (WIN) return lines(argv);
  const w = spawnWindow(argv, env, () => {});
  // the box ends only by its button or its close box (both = stop); a box that could not be shown = none (never "stop")
  return { done: w.done.then((r) => (boxEndedByUser(argv[0], r) ? "stop" as const : "none" as const)), close: w.close,
    how: w.done.then((r) => `${argv[0]} ended with ${r.code} after ${(r.ms / 1000).toFixed(1)} s`) };
}
/** D80, observed behaviour: kdialog ends with 0 for its button and 2 for the window's close box, and aborts (134) or
 *  fails otherwise when it has no display; zenity ends with 0 for its button and 1 for the close box — and also 1,
 *  saying "cannot open display", when it has none. So the exit code decides, at any speed: a box closed in its first
 *  second still stops APAD, and a tool that needs seconds to fail on a loaded computer never does. */
export function boxEndedByUser(tool: string, r: { code: number | null; ms: number; err?: string; failed?: boolean }): boolean {
  if (r.failed || r.code === null) return false;
  if (/kdialog$/.test(tool)) return r.code === 0 || r.code === 2;
  if (/zenity$/.test(tool)) return r.code === 0 || (r.code === 1 && !/display/i.test(r.err ?? ""));
  return r.code === 0 || r.ms >= 1500; // an unknown tool (tests): the old rule
}
/** The command behind runningWindow on this system (null: none can be shown); exported for the tests. */
export function runningWindowArgv(title: string, text: string, stop: string, win = WIN): string[] | null {
  if (win) return ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
    // text travels in the environment, never in a command line; windowsHide (no console window) also hides the
    // form's first showing: ShowWindow in Shown makes it visible. "Open portal" is a click
    // handler, not a DialogResult: the form stays. A timer closes it when the server is gone. A form that cannot be
    // shown (no desktop: SSH, a service — ShowDialog throws) says nothing and ends with 3: never "stop" (D85).
    "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::EnableVisualStyles(); " +
    "Add-Type -Name Win -Namespace ApadUi -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h, int c);'; " +
    "$f = New-Object System.Windows.Forms.Form; $f.Text = $env:APAD_MSG_TITLE; $f.Width = 460; $f.Height = 190; $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.StartPosition = 'CenterScreen'; " +
    "$l = New-Object System.Windows.Forms.Label; $l.Text = $env:APAD_MSG_TEXT; $l.Left = 14; $l.Top = 12; $l.Width = 420; $l.Height = 80; $f.Controls.Add($l); " +
    "$y = New-Object System.Windows.Forms.Button; $y.Text = $env:APAD_MSG_YES; $y.Left = 150; $y.Top = 105; $y.Width = 130; $y.add_Click({ [Console]::Out.WriteLine('open'); [Console]::Out.Flush() }); $f.Controls.Add($y); " +
    "$n = New-Object System.Windows.Forms.Button; $n.Text = $env:APAD_MSG_NO; $n.Left = 295; $n.Top = 105; $n.Width = 130; $n.DialogResult = 'No'; $f.Controls.Add($n); " +
    "$t = New-Object System.Windows.Forms.Timer; $t.Interval = 1000; $t.add_Tick({ if (-not (Get-Process -Id ([int]$env:APAD_PARENT_PID) -ErrorAction SilentlyContinue)) { $f.Close() } }); $t.Start(); " +
    "$f.add_Shown({ [void][ApadUi.Win]::ShowWindow($f.Handle, 5); $f.Activate() }); try { $r = $f.ShowDialog() } catch { exit 3 }; [Console]::Out.WriteLine('stop ' + $r); [Console]::Out.Flush()"];
  if (!hasDisplay()) return null;
  if (Bun.which("kdialog")) return ["kdialog", "--title", title, "--ok-label", stop, "--msgbox", text];
  if (Bun.which("zenity")) return ["zenity", "--info", `--title=${title}`, `--text=${text}`, `--ok-label=${stop}`];
  return null;
}
/** Windows: a tray balloon that disappears by itself; `stay` = what it waits for before its icon goes. */
const balloon = (stay: string) => ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
  `Add-Type -AssemblyName System.Windows.Forms; $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true; $n.ShowBalloonTip(8000, $env:APAD_MSG_TITLE, $env:APAD_MSG_TEXT, 'Info'); ${stay}; $n.Dispose()`];
/** A notification the caller does not wait for (it goes on with its work at once). On Windows its icon goes after 8 s, or
 *  as soon as `whileFile` is gone. Where no notification can be shown, nothing happens. */
export function notifyAside(title: string, text: string, whileFile: string): void {
  if (process.env.APAD_GUI_LOG || noOpen()) { notify(title, text); return; }
  const argv = WIN ? balloon("for ($i = 0; $i -lt 40 -and (Test-Path -LiteralPath $env:APAD_MSG_WHILE); $i++) { Start-Sleep -Milliseconds 200 }")
    : Bun.which("notify-send") ? ["notify-send", "-a", "APAD", title, text]
    : !hasDisplay() ? null : Bun.which("kdialog") ? ["kdialog", "--title", title, "--passivepopup", text, "8"] : Bun.which("zenity") ? ["zenity", "--notification", `--text=${title}: ${text}`] : null;
  if (!argv) return;
  try { Bun.spawn(argv, { env: { ...process.env, APAD_MSG_TEXT: text, APAD_MSG_TITLE: title, APAD_MSG_WHILE: whileFile }, stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true } as any).unref(); } catch {}
}
/** A passive notification (no answer needed). */
export function notify(title: string, text: string): boolean {
  if (process.env.APAD_GUI_LOG) { try { writeFileSync(process.env.APAD_GUI_LOG, JSON.stringify({ kind: "notify", title, text }) + "\n", { flag: "a" }); } catch {} return true; }
  if (noOpen()) { wouldOpen(`a notification: ${title} — ${text}`); return true; } // QJ-14
  if (WIN) return runQuiet(balloon("Start-Sleep 8"), 15000, { ...process.env, APAD_MSG_TEXT: text, APAD_MSG_TITLE: title }).ok;
  if (!Bun.which("notify-send")) return false;
  return Bun.spawnSync(["notify-send", "-a", "APAD", title, entities(text)], // its body is markup
    { stdout: "ignore", stderr: "ignore", windowsHide: true } as any).exitCode === 0;
}

/** Open a URL or local page in the user's browser. Linux: xdg-open → gio → kioclient → $BROWSER → known
 *  browsers (QE-06). Windows: the registered handler (never through cmd, so `&` in a URL is safe). */
export async function openUrl(u: string): Promise<boolean> {
  if (process.env.APAD_OPENER_LOG) { try { writeFileSync(process.env.APAD_OPENER_LOG, u + "\n", { flag: "a" }); return true; } catch { return false; } } // tests
  if (noOpen()) { wouldOpen(`the browser at ${u}`); return true; } // QJ-14
  if (process.env.APAD_OPENER) return Bun.spawnSync([process.env.APAD_OPENER, u], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any).exitCode === 0; // tests
  if (WIN) return runQuiet(["rundll32.exe", "url.dll,FileProtocolHandler", u], 20000).ok;
  for (const c of [["xdg-open"], ["gio", "open"], ["kioclient5", "exec"], ["kioclient", "exec"]]) {
    if (!Bun.which(c[0])) continue;
    if (runQuiet([...c, u], 20000).ok) return true;
  }
  for (const c of [...(process.env.BROWSER ? [process.env.BROWSER] : []), "firefox", "chromium", "chromium-browser", "google-chrome", "brave-browser"]) {
    if (!Bun.which(c)) continue;
    // a browser either hands the URL to a running instance and exits 0, or keeps running: both count
    const c2 = spawn(c, [u], { detached: true, stdio: "ignore" });
    const code = await new Promise<number | null>((res) => { const t = setTimeout(() => res(null), 2000); c2.on("exit", (n) => { clearTimeout(t); res(n); }); c2.on("error", () => { clearTimeout(t); res(1); }); });
    c2.unref();
    if (code === null || code === 0) return true;
  }
  return false;
}

/** QE-07: a drive mounted without permission to run programs (Linux). Windows has no such mount option. */
export function noexecAt(dir: string): boolean {
  if (WIN || !Bun.which("findmnt")) return false;
  const o = runQuiet(["findmnt", "-no", "OPTIONS", "--target", dir], 5000).out.trim();
  return `,${o},`.includes(",noexec,");
}

/** One launcher at a time (QE-15), on both systems: an exclusive lock file holding our pid; a lock whose
 *  owner is gone is taken over; one without a pid yet is being written by its taker. Returns a release function, or null when another launcher holds it.
 *  `word` stands behind the pid: what kind of launcher holds it (lockWord). */
export function tryLock(file: string, word = ""): (() => void) | null {
  const mine = word ? `${process.pid} ${word}` : String(process.pid);
  checkWrite(file, "launcher lock");
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(file, "wx", 0o600); writeFileSync(fd, mine); closeSync(fd);
      return () => { try { if (readFileSync(file, "utf8") === mine) rmSync(file); } catch {} };
    } catch (e) {
      if ((e as any)?.code !== "EEXIST") return () => {}; // cannot lock here (read-only?): go on unlocked
      // what is seen here (owner and time) must still be there when it is taken away: one taker at a time (`.take`) looks again
      const look = () => { try { return { owner: Number(readFileSync(file, "utf8").split(" ")[0]), at: statSync(file).mtimeMs }; } catch { return { owner: 0, at: 0 }; } };
      const seen = look(), age = seen.at ? Date.now() - seen.at : 0, take = file + ".take";
      if (seen.owner ? alive(seen.owner) && age < 120000 : age < 5000) { if (seen.at) return null; continue; } // gone meanwhile: try again
      try { closeSync(openSync(take, "wx", 0o600)); } catch { try { if (Date.now() - statSync(take).mtimeMs > 10000) rmSync(take); } catch {} return null; }
      try { const now = look(); if (now.owner === seen.owner && now.at === seen.at) rmSync(file); } catch {} finally { try { rmSync(take); } catch {} }
    }
  }
  return null;
}

/** The word of a lock another launcher holds ("" = none), or null while it is being written or when it is gone. */
export function lockWord(file: string): string | null { try { const m = /^\d+(?: (\S+))?$/.exec(readFileSync(file, "utf8")); return m ? m[1] ?? "" : null; } catch { return null; } }

/** Bun's release asset (official names on github.com/oven-sh/bun/releases). For THIS computer the fastest
 *  build it can run; for another computer ("prepare this copy for …") the baseline build, which runs everywhere. */
export function bunAsset(os: "linux" | "windows" = WIN ? "windows" : "linux", arch = process.arch): string | null {
  const here = os === (WIN ? "windows" : "linux");
  const avx2 = () => { if (!here) return false; try { return /\bavx2\b/.test(readFileSync("/proc/cpuinfo", "utf8")); } catch { return WIN; } };
  if (arch === "arm64") return os === "windows" ? "bun-windows-aarch64" : "bun-linux-aarch64";
  if (arch !== "x64") return null;
  return `bun-${os}-x64${avx2() ? "" : "-baseline"}`;
}

/** Can files be created in `dir`? A real write (a uniquely named empty file, removed at once): fs.access ignores
 *  Windows ACLs and the read-only attribute means nothing on a folder there, so only trying tells. Never creates `dir`. */
export function canWriteIn(dir: string): boolean {
  const fs = require("node:fs"), p = require("node:path").join(dir, `.apad-write-probe-${process.pid}-${Math.random().toString(36).slice(2)}`);
  try { fs.writeFileSync(p, "", { flag: "wx" }); } catch { return false; }
  try { fs.rmSync(p, { force: true }); } catch {}
  return true;
}

// ---- private files (R11): mode 600/700 on Linux, an owner-only ACL on Windows ----
/** The PERSONAL folder stays private: Linux mode 700 at every start (cheap); Windows the owner-only ACL when
 *  the folder is new to APAD (`first`) — later starts call protect() on it as before (main.ts). */
export function keepPrivate(dir: string, first: boolean): void {
  if (!WIN || first) protect(dir, true);
}
let mySid: string | null = null;
function currentSid(): string | null {
  if (mySid !== null) return mySid || null;
  const r = runQuiet(["whoami.exe", "/user", "/fo", "csv", "/nh"], 10000);
  mySid = (r.out.match(/"(S-1-[0-9-]+)"/) ?? [])[1] ?? "";
  return mySid || null;
}
/** Only the current user may read/write `path` (a folder: also everything created in it later). Windows:
 *  inheritance removed, one entry for the user's SID (never a name: those are localized / non-ASCII). */
export function protect(path: string, dir: boolean): boolean {
  if (!WIN) { try { require("node:fs").chmodSync(path, dir ? 0o700 : 0o600); return true; } catch { return false; } }
  const sid = currentSid(); if (!sid) return false;
  return runQuiet(["icacls.exe", path, "/inheritance:r", "/grant:r", `*${sid}:${dir ? "(OI)(CI)F" : "F"}`, "/q"], 15000).ok;
}
/** protect(folder) and, on Windows, every file and folder below it back to inheriting it: a file MOVED in from
 *  elsewhere on the same NTFS drive keeps the access rules it had there. Linux: the folder's mode is enough
 *  (moved files keep their own 600/700). */
export function protectTree(dir: string): boolean {
  const ok = protect(dir, true);
  if (!WIN) return ok;
  return runQuiet(["icacls.exe", join(dir, "*"), "/reset", "/T", "/C", "/Q"], 60000).ok && ok;
}
/** Who else can open it? Windows: the access rules (by SID, read through .NET — no PowerShell module needed)
 *  other than the user, SYSTEM and Administrators. null = cannot tell. */
export function othersCanRead(path: string): string[] | null {
  if (!WIN) { try { const m = require("node:fs").statSync(path).mode & 0o077; return m ? [`mode ${(m).toString(8)}`] : []; } catch { return null; } }
  const sid = currentSid();
  const r = runQuiet(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
    "$i = Get-Item -LiteralPath $env:APAD_P -Force; $i.GetAccessControl().GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object { if ($_.AccessControlType -eq 'Allow') { $_.IdentityReference.Value } }"],
    15000, { ...process.env, APAD_P: path });
  if (!r.ok) return null;
  const ok = new Set([sid, "S-1-5-18", "S-1-5-32-544"]);
  return [...new Set(r.out.split(/\s+/).filter((x) => /^S-1-/.test(x) && !ok.has(x)))];
}

/** File system of the drive holding `dir` (lower case: ext4, btrfs, tmpfs, ntfs, vfat, exfat, fuseblk…). */
export function fsTypeOf(dir: string): string | null {
  if (process.env.APAD_TEST_FSTYPE) return process.env.APAD_TEST_FSTYPE;
  if (WIN) {
    const r = runQuiet(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "try { ([System.IO.DriveInfo]::new([System.IO.Path]::GetPathRoot($env:APAD_P))).DriveFormat } catch { 'unknown' }"], 15000, { ...process.env, APAD_P: dir });
    return r.out.trim().toLowerCase() || null;
  }
  if (!Bun.which("findmnt")) return null;
  return runQuiet(["findmnt", "-no", "FSTYPE", "--target", dir], 5000).out.trim().toLowerCase() || null;
}
/** fsTypeOf(dir) + othersCanRead(each path) in one go — on Windows ONE PowerShell start instead of a whoami
 *  and three PowerShells (each takes seconds on a busy machine; Health waits for all of them). */
export function privacyReport(dir: string, paths: string[]): { fsType: string | null; others: (string[] | null)[] } {
  if (!WIN || process.env.APAD_TEST_FSTYPE) return { fsType: fsTypeOf(dir), others: paths.map(othersCanRead) };
  const env: Record<string, string | undefined> = { ...process.env, APAD_D: dir, APAD_N: String(paths.length) };
  paths.forEach((p, i) => { env[`APAD_P${i}`] = p; });
  const r = runQuiet(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
    "try { 'FS ' + ([System.IO.DriveInfo]::new([System.IO.Path]::GetPathRoot($env:APAD_D))).DriveFormat } catch { 'FS unknown' }; " +
    "'ME ' + [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value; " +
    "for ($k = 0; $k -lt [int]$env:APAD_N; $k++) { try { $i = Get-Item -LiteralPath ([Environment]::GetEnvironmentVariable('APAD_P' + $k)) -Force; " +
    "$s = $i.GetAccessControl().GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object { $_.IdentityReference.Value }; 'P' + $k + ' ' + ($s -join ' ') } catch { 'P' + $k + ' ?' } }"],
    20000, env);
  const lines = r.out.split(/\r?\n/).map((l) => l.trim());
  const fsType = (lines.find((l) => l.startsWith("FS ")) ?? "").slice(3).trim().toLowerCase() || null;
  const me = (lines.find((l) => l.startsWith("ME ")) ?? "").slice(3).trim() || currentSid();
  const ok = new Set([me, "S-1-5-18", "S-1-5-32-544"]);
  const others = paths.map((_, k) => {
    const l = lines.find((x) => x.startsWith(`P${k} `) || x === `P${k}`);
    if (!l || l.endsWith(" ?")) return null;
    return [...new Set(l.split(/\s+/).slice(1).filter((x) => /^S-1-/.test(x) && !ok.has(x)))];
  });
  return { fsType, others };
}
/** Is `p` inside a folder a cloud service synchronises? Under %OneDrive%…, a path
 *  segment OneDrive*, Dropbox, Nextcloud, ownCloud, Google Drive or pCloud*, or a `.dropbox` / `.nextcloudsync.log`
 *  marker in a folder above it. */
export function syncedFolder(p: string): boolean {
  const path = require("node:path") as typeof import("node:path"), fs = require("node:fs");
  const abs = path.resolve(p), k = (x: string) => (WIN ? x.toLowerCase() : x);
  for (const v of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]) { const d = process.env[v]; if (d && (k(abs) === k(d) || k(abs).startsWith(k(path.resolve(d)) + path.sep))) return true; }
  if (abs.split(/[\\/]+/).some((seg) => /^(OneDrive.*|Dropbox|Nextcloud|ownCloud|Google Drive|pCloud.*)$/i.test(seg))) return true;
  for (let d = abs; ; d = path.dirname(d)) {
    if ([".dropbox", ".nextcloudsync.log", ".owncloudsync.log"].some((m) => fs.existsSync(path.join(d, m)))) return true;
    if (path.dirname(d) === d) return false;
  }
}
/** Drives that cannot keep a file private from other users of the computer. */
export const NO_PERMISSIONS_FS = new Set(["vfat", "fat", "fat12", "fat16", "fat32", "exfat", "msdos", "fuseblk"]);

/** This computer's stable id (state of a copied folder is recognised as foreign by it). */
export function machineId(): string {
  if (process.env.APAD_TEST_MACHINE) return process.env.APAD_TEST_MACHINE; // tests: "another computer"
  if (WIN) {
    const r = runQuiet(["reg.exe", "query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], 10000);
    const m = r.out.match(/MachineGuid\s+REG_SZ\s+(\S+)/i); if (m) return m[1].toLowerCase();
  } else { try { return readFileSync("/etc/machine-id", "utf8").trim(); } catch {} }
  return require("node:os").hostname();
}

export const exists = existsSync;

/** E2E-11: Claude Code's official installer puts it in <home>/.local/bin, which is often not on PATH (on Windows it never
 *  is right after the install). Appended to this process's PATH when it exists (the user's own order wins). */
export function addUserBin(): void {
  const ub = join(process.env.USERPROFILE || process.env.HOME || homedir(), ".local", "bin"), sep = WIN ? ";" : ":";
  const cur = process.env.PATH ?? "", norm = (p: string) => (WIN ? p.toLowerCase() : p).replace(/[\\/]$/, "");
  if (existsSync(ub) && !cur.split(sep).some((p) => norm(p) === norm(ub))) process.env.PATH = cur ? `${cur}${sep}${ub}` : ub;
}

// D109: Android's Linux terminal (the Android Virtualization Framework's Debian VM) asks the phone to forward every TCP
// port ≥ 1024 that starts listening anywhere in the VM, in any network namespace, and the phone shows a request for each.
// Developer test runs open many short-lived ports, so there they run in a private network whose random ports are drawn
// below 1024 (which the forwarder skips), as the user's own id again. With pasta (package passt) that network reaches
// the internet (outgoing only: no port of the VM is opened for it); without, it has none. Anything missing → as it is.
export const ANDROID_VM = !WIN && existsSync("/usr/bin/linux_vm_manager");
/** The ports below 1024 that a browser opens no page on (Chromium's net::ERR_UNSAFE_PORT, measured from 100 up): a test server that got one showed an empty page. */
export const BROWSER_REFUSES = [101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995];
const LOW_PORTS = `printf 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start && printf "600 1023" > /proc/sys/net/ipv4/ip_local_port_range && { printf "${BROWSER_REFUSES.join(",")}" > /proc/sys/net/ipv4/ip_local_reserved_ports || :; }`;
const BACK_TO_USER = `u=$1 g=$2 net=$3; shift 3; exec unshare -U --map-user="$u" --map-group="$g" env APAD_QUIET_NET="$net" "$@"`;
const PASTA = ["pasta", "--config-net", "-t", "none", "-u", "none", "-T", "none", "-U", "none", "-q", "--"]; // no forwards in either direction
type Quiet = { wrap: (a: string[]) => string[]; internet: boolean } | null;
let quiet: Quiet | undefined;
function quietWay(): Quiet {
  if (quiet !== undefined) return quiet;
  const u = process.getuid?.(), g = process.getgid?.(); if (u === undefined || g === undefined) return (quiet = null);
  const ok = (w: (a: string[]) => string[]) => { try { return Bun.spawnSync(w(["true"]), { stdout: "ignore", stderr: "ignore", windowsHide: true }).exitCode === 0; } catch { return false; } };
  // pasta started with a command would also give it its own process and mount namespaces (process ids then differ from
  // /proc); so the network namespace is made here and pasta joins it from outside, by the process that holds it
  const inner = `i=0; while ! ip route 2>/dev/null | grep -q default; do i=$((i+1)); [ $i -gt 200 ] && exit 98; sleep 0.05; done; ${LOW_PORTS} || exit 97\n${BACK_TO_USER}`;
  const outer = `exec 3<&0; unshare -rn sh -c '${inner.replace(/'/g, `'\\''`)}' sh "$@" <&3 & c=$!; me=$(readlink /proc/self/ns/net); j=0; while [ "$(readlink /proc/$c/ns/net 2>/dev/null)" = "$me" ] && [ $j -lt 200 ]; do j=$((j+1)); sleep 0.02; done; ${PASTA.slice(0, -1).join(" ")} -f "$c" >/dev/null 2>&1 </dev/null & p=$!; wait "$c"; r=$?; kill "$p" 2>/dev/null; wait "$p" 2>/dev/null; exit $r`;
  const viaPasta = (a: string[]) => ["sh", "-c", outer, "sh", String(u), String(g), "internet", ...a];
  const offline = (a: string[]) => ["unshare", "-rn", "sh", "-c", `ip link set lo up && ${LOW_PORTS} || exit 97\n${BACK_TO_USER}`, "sh", String(u), String(g), "offline", ...a];
  return (quiet = Bun.which("pasta") && !process.env.APAD_TEST_NO_PASTA && ok(viaPasta) ? { wrap: viaPasta, internet: true } : ok(offline) ? { wrap: offline, internet: false } : null);
}
const STOP = "apad: stopped, nothing was run: ";
/** Why no test may start with this environment, or null (D109): `APAD_TEST_NET=host` would open the run's ports to the
 *  phone, and `APAD_QUIET_NET` is the private network's own mark, which only a process inside it has (`inside`). */
export function testNetProblem(env: Record<string, string | undefined>, inside: () => boolean): string | null {
  if (env.APAD_TEST_NET === "host") return `${STOP}APAD_TEST_NET=host switches the private test network off. Unset it and run the same command again`;
  if (env.APAD_QUIET_NET && !inside()) return `${STOP}APAD_QUIET_NET is set, but this is not the private test network, which sets it itself. Unset it and run the same command again`;
  return null;
}
/** The private network lets every user open any port; nothing outside it does so on Android's Linux terminal. */
const inQuietNet = () => { try { return ANDROID_VM && readFileSync("/proc/sys/net/ipv4/ip_unprivileged_port_start", "utf8").trim() === "0"; } catch { return false; } };
/** `quietNetSelf` has returned in this process: inside already, or it decided to run as it is. Only the code sets it. */
let stays = false;
/** Where this process runs its tests (D109): `elsewhere` than on Android's Linux terminal; `inside` the private network;
 *  `as it is`: outside by `quietNetSelf`'s own decision; `outside`: it never asked. */
export type TestNet = "elsewhere" | "inside" | "as it is" | "outside";
export const testNet = (vm = ANDROID_VM, inside = inQuietNet): TestNet => !vm ? "elsewhere" : inside() ? "inside" : stays ? "as it is" : "outside";
/** Ends a test tool, with one line, whose target folder is an installed APAD. */
export async function stopIfInstalled(dir: string): Promise<void> {
  if (!(await import("./integration")).isInstalled(dir)) return;
  console.error(`${STOP}${dir} is an installed APAD, and tests run only in a development checkout or a copy in the temp folder`); process.exit(2);
}
/** The argv that runs `argv` in the private test network where one is needed and can be made; else `argv` itself.
 *  `internet`: the command needs it — run as it is when the private network would have none. */
export function quietNetArgv(argv: string[], o: { internet?: boolean } = {}): string[] {
  const no = testNetProblem(process.env, inQuietNet); if (no) { console.error(no); process.exit(2); }
  if (!ANDROID_VM || process.env.APAD_QUIET_NET) return argv;
  const q = quietWay();
  return q && (q.internet || !o.internet) ? q.wrap(argv) : argv;
}
/** A developer tool started directly (`bun tools/<x>.ts`) moves itself into the private test network where one is
 *  needed: it runs again there and this process ends with its exit code. Already inside, or not needed: returns.
 *  In an installed APAD it stops, except a tool that is no test (`anywhere`). */
export async function quietNetSelf(o: { internet?: boolean; anywhere?: boolean } = {}): Promise<void> {
  if (!o.anywhere) await stopIfInstalled(join(import.meta.dir, ".."));
  const argv = [process.execPath, ...process.argv.slice(1)];
  const w = quietNetArgv(argv, o);
  if (w === argv) { stays = true; return; }
  const p = Bun.spawn(w, { stdio: ["inherit", "inherit", "inherit"] });
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => p.kill(s));
  process.exit(await p.exited);
}
