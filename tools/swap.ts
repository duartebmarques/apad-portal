// Update core, step 3-4: the swap (SPEC D60 update core). Imports node:* only: a copy of this file runs from
// PERSONAL/update/ while the program files around it are replaced, so it never depends on them.
//   bun <APAD>/PERSONAL/update/swap.ts <APAD folder>
// Reads PERSONAL/update/journal.json (written by server/update-core.ts) and waits until the old server (pid) is gone.
//  kind "update": per file of the staged manifest that differs, current → previous/<rel>, staged → place (bytes, exec
//    bit), each step journaled before it is made; files the OLD manifest lists and the new one does not are moved to
//    previous/ too (no old manifest → nothing is removed); the new manifest is written last. A file still locked after
//    the retry window (10 s), or one this user may not change → everything is put back and the journal names the file
//    and why. Then the server is started; no pid + url + /api/alive (its process ended, or 120 s) → reversed, the previous version started, the journal says so.
//  kind "undo": the steps of the last update reversed (previous/ back in place, added files removed).
// Reversal is idempotent and crash-safe: it only looks at what exists. The launcher reverses a journal that is
// still "swapping" when no swapper runs (recover()).
// Test hooks: APAD_TEST_SWAP_RETRY_MS (lock retry window), APAD_TEST_SWAP_START_MS (start check window),
// APAD_TEST_SWAP_LOCKFILE=<file> (when it exists, the program file named in it counts as held by another program),
// APAD_TEST_SWAP_CUTFILE=<file> (words in it: cut:<step> = the swapper ends right after that step of the finish
// sequence, fail:<step> = that step fails; steps in FINISH, and cut:alive; holdswap = it waits half-way through the
// files while <file>.hold is there, and a start that waits for it writes <file>.waiting; nocmd, askby:<script> = how a pid's command line is read), APAD_TEST_RECOVER_WAIT_MS.
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

const WIN = process.platform === "win32";
export const MANIFEST = "program-manifest.json";
export interface Step { rel: string; had: boolean; removed?: boolean }
export interface Journal {
  state: "swapping" | "placed" | "undoing" | "done" | "undone" | "rolledback";
  kind: "update" | "undo"; version: string; fromVersion: string;
  pid: number; swapPid?: number; argv: string[]; bun: string; stateDir: string;
  steps: Step[]; error?: string; file?: string; at: string; seen?: boolean;
  /** why an update was put back (D123 G10): apad = a step of APAD's failed without an error code, or the new version
   *  did not start; errno = a step failed with an error code (in `errno`; the server's fault journal judges it: this
   *  computer's, or not known); environment = a file or server of this computer was in the way; interrupted = cut off */
  cause?: "apad" | "errno" | "environment" | "interrupted";
  errno?: string;
  /** the plain error behind a reason, for the fault journal (never shown) */
  detail?: string;
  /** the staged copy this update applies (update-core's Staged.id): once done, that copy is no longer offered */
  stagedId?: string;
}
export const upd = (apad: string) => join(apad, "PERSONAL", "update");
const jfile = (apad: string) => join(upd(apad), "journal.json");

const P = (root: string, rel: string) => join(root, ...rel.split("/"));
export function readJournal(apad: string): Journal | null { try { return JSON.parse(readFileSync(jfile(apad), "utf8")); } catch { return null; } }
export function saveJournal(apad: string, j: Journal) {
  mkdirSync(upd(apad), { recursive: true, mode: 0o700 });
  const f = jfile(apad), t = `${f}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(j, null, 1) + "\n", { mode: 0o600 });
  // Windows refuses to replace a file another program is reading at that moment (the server and the portal read the
  // journal while it changes): a short retry, as for the program files
  for (const t0 = Date.now(); ;) {
    try { renameSync(t, f); return; }
    catch (e) { if (!["EPERM", "EBUSY", "EACCES"].includes((e as any)?.code) || Date.now() - t0 >= 5000) { try { rmSync(t, { force: true }); } catch {} throw e; } sleep(50); }
  }
}
export const alive = (pid: number) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return (e as any)?.code === "EPERM"; } };
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const exists = (p: string) => { try { statSync(p); return true; } catch { return false; } };

/** A program file another program holds open (Windows refuses the rename): retried, then reported by name. */
export class Locked extends Error { constructor(public rel: string, public at = "", public by: string | null = null) { super(`${rel} is in use`); } }
/** A program file this user may not replace: its folder or the file itself (`at`) is read-only, or another user's (`owner`: the name, when known). */
export class Unwritable extends Error { constructor(public rel: string, public at: string, public what: "folder" | "file", public owner?: string) { super(`${rel} cannot be replaced`); } }
const REFUSED = ["EPERM", "EACCES", "EROFS"], BUSY = [...REFUSED, "EBUSY"], codeOf = (e: unknown) => String((e as any)?.code ?? "");
const refuses = (f: () => void) => { try { f(); return false; } catch (e) { return REFUSED.includes(codeOf(e)); } };
/** Whose `p` is when it is not this user's: the name the system has for it, "root", or "" when it has none; undefined = this user's, or not told (Windows). */
function ownerOf(p: string): string | undefined {
  if (WIN) return undefined;
  try { const uid = statSync(p).uid; if (uid === process.getuid!()) return undefined; try { return readFileSync("/etc/passwd", "utf8").split("\n").map((l) => l.split(":")).find((f) => f[2] === String(uid))?.[0] ?? ""; } catch { return ""; } } catch { return undefined; }
}
/** The program that holds `f`, as Windows' Restart Manager names it; null = not told. */
export function holderOf(f: string): string | null {
  if (!WIN) return null;
  const cs = `using System;using System.Text;using System.Runtime.InteropServices;public static class ApadHolder{
[StructLayout(LayoutKind.Sequential)]public struct U{public int P;public System.Runtime.InteropServices.ComTypes.FILETIME T;}
[StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]public struct I{public U Pr;[MarshalAs(UnmanagedType.ByValTStr,SizeConst=256)]public string App;[MarshalAs(UnmanagedType.ByValTStr,SizeConst=64)]public string Svc;public int Type;public uint St;public uint Se;[MarshalAs(UnmanagedType.Bool)]public bool Re;}
[DllImport("rstrtmgr.dll",CharSet=CharSet.Unicode)]static extern int RmStartSession(out uint h,int f,StringBuilder k);
[DllImport("rstrtmgr.dll")]static extern int RmEndSession(uint h);
[DllImport("rstrtmgr.dll",CharSet=CharSet.Unicode)]static extern int RmRegisterResources(uint h,uint n,string[] f,uint a,[In]U[] b,uint c,string[] d);
[DllImport("rstrtmgr.dll")]static extern int RmGetList(uint h,out uint need,ref uint n,[In,Out]I[] a,ref uint why);
public static string Who(string f){uint h;if(RmStartSession(out h,0,new StringBuilder(40))!=0)return "";try{if(RmRegisterResources(h,1,new string[]{f},0,null,0,null)!=0)return "";uint need,n=8,why=0;I[] a=new I[8];if(RmGetList(h,out need,ref n,a,ref why)!=0||n==0)return "";return a[0].App;}finally{RmEndSession(h);}}}`;
  try {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -TypeDefinition $env:APAD_CS; [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([ApadHolder]::Who($env:APAD_F)))"], { encoding: "utf8", windowsHide: true, timeout: ASK_MS, env: { ...process.env, APAD_CS: cs, APAD_F: f } });
    return r.status === 0 ? Buffer.from(String(r.stdout).trim(), "base64").toString("utf8").replace(/[\x00-\x1f]/g, "").trim().slice(0, 100) || null : null;
  } catch { return null; }
}
/** What an error while replacing the program file `cur` means. Windows gives the same codes for a file another program
 *  holds and for one the user may not write, so the codes alone say nothing: a new file tried in its folder and the file
 *  opened for writing tell them apart. Refused there = Unwritable; on Windows anything else = Locked. Elsewhere a held
 *  file never gives EPERM or EACCES, so without evidence the error stays what it is. */
export function obstacle(e: unknown, cur: string, rel: string): unknown {
  const code = codeOf(e); if (!BUSY.includes(code)) return e;
  if (code === "EBUSY") return new Locked(rel, cur, holderOf(cur));
  let dir = dirname(cur); for (let n = rel.split("/").length - 1; n > 0 && !exists(dir); n--) dir = dirname(dir); // a new file's folder may not be there yet
  const probe = join(dir, `.apad-write-test-${process.pid}`);
  if (refuses(() => { closeSync(openSync(probe, "wx")); unlinkSync(probe); })) return new Unwritable(rel, dir, "folder", ownerOf(dir));
  if (exists(cur) && refuses(() => closeSync(openSync(cur, "r+")))) return new Unwritable(rel, cur, "file", ownerOf(cur));
  return WIN ? new Locked(rel, cur, holderOf(cur)) : e;
}
/** What is wrong with a program file, as a sentence, and what the user can do about it without a terminal; null = another kind of error. */
export function inTheWay(e: unknown): { what: string; fix: string } | null {
  if (e instanceof Locked) return { what: `${e.by ?? "Another program"} is using a file of APAD${e.at && !e.by ? ` in the folder ${dirname(e.at)}` : ""}.`, fix: e.by ? `Close ${e.by}` : "Close other programs that may use this folder, or restart the computer" };
  if (!(e instanceof Unwritable)) return null;
  const all = e.what === "folder" ? "that folder and everything in it" : "that file";
  if (e.owner !== undefined) { const admin = "an administrator of this computer", root = e.owner === "root";
    return { what: `The ${e.what} ${e.at} belongs to ${root ? "the system's administrator (root)" : e.owner ? `another user of this computer, ${e.owner}` : "another user"}, and your user may not change it.`, fix: `Ask ${root || !e.owner ? admin : `${e.owner} or ${admin}`} to allow your user to change ${all}` }; }
  return { what: `Your user may not change the ${e.what} ${e.at}.`, fix: `Find that ${e.what} in ${WIN ? "File Explorer" : "your file manager"}, open its properties and allow your user to change ${all}` };
}
/** How every failed update reads: the reason and what to do first; then what is so now. */
export const notUpdated = (from: string, why: string, next: string) => `${why} ${next}, then choose Retry. ${from && from !== "unknown" ? `Version ${from}` : "The version you had"} still runs; nothing of yours was changed.`;
/** What to do when a start failed because of a setting ("" = it was not that): restarting the computer would change nothing. */
export const settingHelp = (said: string) => /no such address/.test(said) ? 'In APAD menu → Settings → More settings, set "Who can open this page" to this computer' : /already in use|APAD menu → Settings|\.md: line \d+: /.test(said) ? "Put that right in APAD menu → Settings" : "";
/** The new version's server ended, or did not answer within the limit (it is then ended too); `said` = its own reason. */
export const didNotStart = (from: string, o: { slow: boolean; said: string }) => notUpdated(from, o.slow ? "The new version was still not ready after 2 minutes, so it was stopped." : `The new version did not start.${o.said ? ` It left this message:\n${o.said}${/[.!?…]$/.test(o.said) ? "" : "."}\n` : ""}`, o.slow ? "Wait until the computer is less busy" : settingHelp(o.said) || "Restart the computer").replace("\n ", "\n"); // the full stop: a portal of before D130 shows it all in one line
/** Files that could not go back yet: why, and what finishes it (every start tries again). */
export function notBack(e: unknown): string { const way = inTheWay(e); return `${way ? `${way.what} ${way.fix}, then quit` : codeOf(e) === "ENOSPC" ? "The drive APAD is on is full. Delete something you no longer need or empty the trash, then quit" : "APAD does not know why. Quit"} APAD and start it again: it finishes that then.`; }
/** The sentence for an error of any kind. */
export function whyNot(from: string, e: unknown): string {
  const way = inTheWay(e); if (way) return notUpdated(from, way.what, way.fix);
  if (codeOf(e) === "ENOSPC") return notUpdated(from, "The drive APAD is on is full.", "Delete something you no longer need or empty the trash");
  return notUpdated(from, "APAD does not know why.", "Restart the computer");
}
/** D123 G10: why a step of the swap failed: a file in use or not writable → environment; an error with an error code → errno (the
 *  server's fault journal judges the code: this computer's, or not known); one without a code → apad. */
export function causeOf(e: unknown): { cause: NonNullable<Journal["cause"]>; errno?: string } {
  if (e instanceof Locked || e instanceof Unwritable) return { cause: "environment" };
  const code = (e as any)?.code;
  return typeof code === "string" && /^[A-Za-z][A-Za-z0-9_]{1,40}$/.test(code) ? { cause: "errno", errno: code } : { cause: "apad" };
}
/** test switches, words in APAD_TEST_SWAP_CUTFILE (APAD_TEST runs only): `cut:<step>` = the swapper "dies" right
 *  after that step (`cut:alive` = once the new server answered, before the finish sequence); `fail:<step>` = that
 *  step's file-system call fails (an injected error with a code) */
function testSet(): string[] {
  const f = process.env.APAD_TEST === "1" ? process.env.APAD_TEST_SWAP_CUTFILE : ""; if (!f) return [];
  try { return readFileSync(f, "utf8").split(/\s+/).filter(Boolean); } catch { return []; }
}
// `linger` beside the cut: the cut swapper takes 15 s to end, as an ending process may on a loaded Windows machine
function testCut(step: string) { if (testSet().includes(`cut:${step}`)) { log(`exit 9: the test cut it after ${step}`); if (testSet().includes("linger")) sleep(15000); process.exit(9); } }
function testFail(step: string) { if (testSet().includes(`fail:${step}`)) throw Object.assign(new Error(`test: ${step} fails`), { code: "EIO" }); }
function testLocked(rel: string): boolean {
  const f = process.env.APAD_TEST_SWAP_LOCKFILE; if (!f) return false;
  try { return readFileSync(f, "utf8").trim() === rel; } catch { return false; }
}
/** `at` = where the program file belongs (src when it is moved out, dst when it is put back). On Linux a refusal is final,
 *  so it is said at once; Windows refuses for a moment too (a virus scanner), so there it is judged after the retries. */
function move(src: string, dst: string, rel: string, at: string) {
  const ms = Number(process.env.APAD_TEST_SWAP_RETRY_MS) || 10000;
  for (const t = Date.now(); ;) {
    try { if (testLocked(rel)) throw Object.assign(new Error("test lock"), { code: "EBUSY" }); mkdirSync(dirname(dst), { recursive: true }); renameSync(src, dst); return; }
    catch (e) { if (!BUSY.includes(codeOf(e)) || Date.now() - t >= ms || (!WIN && codeOf(e) !== "EBUSY")) throw obstacle(e, at, rel); sleep(200); }
  }
}
function remove(p: string, rel: string) {
  if (!exists(p)) return;
  const ms = Number(process.env.APAD_TEST_SWAP_RETRY_MS) || 10000;
  for (const t = Date.now(); ;) {
    try { rmSync(p, { force: true }); return; }
    catch (e) { if (!BUSY.includes(codeOf(e)) || Date.now() - t >= ms || (!WIN && codeOf(e) !== "EBUSY")) throw obstacle(e, p, rel); sleep(200); }
  }
}
/** The new bytes of a program file, written in its place. */
function put(cur: string, bytes: Uint8Array, rel: string) {
  try { mkdirSync(dirname(cur), { recursive: true }); writeFileSync(cur, bytes); } catch (e) { throw obstacle(e, cur, rel); }
}

/** The file already holds these bytes. One another program holds without sharing cannot be read: it counts as
 *  different, so the move below names it as in use. */
function same(f: string, want: string): boolean {
  try { return sha(f) === want; } catch (e) { if (["EPERM", "EBUSY", "EACCES"].includes((e as any)?.code)) return false; throw e; }
}
/** The swapper's sign of life: the journal's time, renewed at least every 10 s of its work (files compared, files put
 *  back, a server waited for), so that the 10-minute rule for a command line that cannot be read (is()) sees it live. */
let beating = false, lastBeat = 0;
function beat(apad: string) { if (!beating || Date.now() - lastBeat < 10_000) return; lastBeat = Date.now(); try { const t = new Date(); utimesSync(jfile(apad), t, t); } catch {} }
/** Put the staged version in place (journal kind "update"). Throws Locked. */
export function place(apad: string, j: Journal) {
  const U = upd(apad), S = join(U, "staging"), prev = join(U, "previous");
  const next = JSON.parse(readFileSync(join(S, MANIFEST), "utf8")) as { files: Record<string, { sha256: string; exec?: boolean }> };
  let old: { files: Record<string, unknown> } | null = null; try { old = JSON.parse(readFileSync(join(apad, MANIFEST), "utf8")); } catch {}
  if (!j.steps.length) rmSync(prev, { recursive: true, force: true }); // a fresh update replaces the earlier undo point
  const step = (s: Step) => { j.steps.push(s); saveJournal(apad, j); };
  for (const rel of Object.keys(next.files).sort()) {
    if (rel === MANIFEST) continue; beat(apad);
    const cur = P(apad, rel);
    if (exists(cur) && same(cur, next.files[rel].sha256)) continue;
    const had = exists(cur), wasExec = had && !WIN && (statSync(cur).mode & 0o111) !== 0;
    step({ rel, had });
    if (had) move(cur, P(prev, rel), rel, cur);
    put(cur, readFileSync(P(S, rel)), rel); // bytes only: no mark of the web, no alternate streams travel
    if (!WIN) chmodSync(cur, next.files[rel].exec || wasExec ? 0o755 : 0o644);
    if (j.steps.length === 1 && testSet().includes("holdswap")) for (const t = Date.now(); exists(`${process.env.APAD_TEST_SWAP_CUTFILE}.hold`) && Date.now() - t < 600_000; ) sleep(50); // the 10 min: its test was killed
  }
  // removed: only what the OLD manifest lists and the new one does not (no old manifest → nothing)
  if (old) for (const rel of Object.keys(old.files ?? {}).sort()) {
    if (rel === MANIFEST || next.files[rel] || !exists(P(apad, rel))) continue;
    step({ rel, had: true, removed: true }); move(P(apad, rel), P(prev, rel), rel, P(apad, rel));
  }
  step({ rel: MANIFEST, had: exists(join(apad, MANIFEST)) }); // the manifest last
  if (exists(join(apad, MANIFEST))) move(join(apad, MANIFEST), join(prev, MANIFEST), MANIFEST, join(apad, MANIFEST));
  put(join(apad, MANIFEST), readFileSync(join(S, MANIFEST)), MANIFEST);
  j.state = "placed"; saveJournal(apad, j);
}

/** Put back what the steps changed, newest first; looks only at what exists, so it can run again after a crash. */
export function reverse(apad: string, j: Journal) {
  const prev = join(upd(apad), "previous");
  for (const s of [...j.steps].reverse()) {
    beat(apad);
    const cur = P(apad, s.rel), old = P(prev, s.rel);
    if (exists(old)) { remove(cur, s.rel); move(old, cur, s.rel, cur); }
    else if (!s.had) remove(cur, s.rel);
  }
}

/** End the server this swapper started, unless its number is another program's by now (Windows gives them out again at once). */
function killTree(apad: string, pid: number) {
  if (!pid || startedEnded() || !is({ pid, roles: ["server"], apad, of: `end ${Date.now()}`, since: Date.now() }, true)) return;
  if (WIN) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch {} }
}
/** Start the server as the restart does; true when it answers. A server that ends is a failure at once; one that
 *  is still starting is waited for up to 120 s, a hang guard: a slow computer or drive takes 30-45 s to load APAD
 *  (D83), and a shorter window rolled back an update that was fine. */
let startedEnded = () => false; // has the server startServer() last started ended?
let started = 0; // the pid of the server startServer() last saw answer
let notUp = { slow: false, said: "" }; // why the server startServer() last started is not up
// startReason() of server/redact.ts, which picks the reason out of a log and masks secrets, given the secrets this APAD
// holds (server/config.ts): both from the staged copy, the version this file comes from. Without them nothing is quoted.
let reasonIn: (log: string) => string = () => "";
export async function startServer(apad: string, j: Journal): Promise<boolean> {
  mkdirSync(j.stateDir, { recursive: true });
  for (const f of ["apad.pid", "url"]) rmSync(join(j.stateDir, f), { force: true });
  const fd = openSync(join(j.stateDir, "server.log"), "a", 0o600);
  let pid = 0, logged = 0; try { logged = statSync(join(j.stateDir, "server.log")).size; } catch {}
  try {
    const c = spawn(j.bun, [join(apad, "server", "main.ts"), ...j.argv, "--daemon"], { detached: true, stdio: ["ignore", fd, fd], windowsHide: true, cwd: apad, env: process.env });
    c.on("error", () => {}); c.unref(); startedEnded = () => c.exitCode !== null || c.signalCode !== null; pid = c.pid ?? 0;
  } finally { closeSync(fd); }
  const read = (f: string) => { try { return readFileSync(join(j.stateDir, f), "utf8").trim(); } catch { return ""; } };
  const until = Date.now() + (Number(process.env.APAD_TEST_SWAP_START_MS) || 8 * ASK_MS);
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 200)); beat(apad);
    if (!alive(pid)) break;
    const p = Number(read("apad.pid").split(/\s/)[0]), u = read("url").replace(/\?.*$/, "").replace(/\/$/, "");
    if (p !== pid || !u) continue;
    try { const r = await fetch(`${u}/api/alive`, { signal: AbortSignal.timeout(2000) }); if (r.ok && (await r.json() as any).pid === pid) { started = pid; return true; } } catch {}
  }
  notUp = { slow: alive(pid) && !startedEnded(), said: "" };
  if (!notUp.slow) try { notUp.said = reasonIn(readFileSync(join(j.stateDir, "server.log")).subarray(logged).toString("utf8")); } catch {}
  killTree(apad, pid);
  for (const f of ["apad.pid", "url"]) rmSync(join(j.stateDir, f), { force: true });
  return false;
}

// ---- who a pid is ----
// The states a question about an update meets (tools/update-states-test.ts walks all of them):
//   journal: none | mid (swapping, placed, undoing: files are moving) | done | ended otherwise (undone, rolledback)
//   swapper: starting (no pid recorded yet, under 60 s) | running | ended | reused (its pid is another program's) |
//            unreadable (the pid lives, its command line cannot be read: the swapper for 10 minutes after the
//            journal's last write, then not)
//   asked by: a start (recover), and the server (status, stage, apply, undo: server/update-core.ts).
/** The journal states in which the program files are half-way */
export const MID: readonly Journal["state"][] = ["swapping", "placed", "undoing"];
export type Role = "swapper" | "server";
const TAIL: Record<Role, string[]> = { swapper: ["PERSONAL", "update", "swap.ts"], server: ["server", "main.ts"] };
// one spelling of an accent (composed or not) is as good as the other
const fold = (p: string) => (WIN ? p.replace(/\//g, "\\").toLowerCase() : p).normalize("NFC");
/** as samePath in server/os.ts (this file imports nothing of APAD's) */
function sameDir(a: string, b: string): boolean { const n = (x: string) => { let p = x.replace(/[\\/]+$/, ""); try { p = realpathSync.native(p); } catch {} return fold(p); }; return n(a) === n(b); }
/** Do these arguments name THIS folder's program of that role? Another APAD folder's do not count. `cwd` where the
 *  system tells it (Linux): a relative argument, or a folder renamed while the program ran. null = cannot be told. */
export function names(args: string[], role: Role, apad: string, cwd: string | null = null): boolean | null {
  const want = TAIL[role], last = want[want.length - 1], home = role === "swapper" ? upd(apad) : apad; let unsure = false;
  for (const a of args) {
    if (fold(basename(a)) !== fold(last)) continue;
    if (!isAbsolute(a) && !cwd) { unsure = true; continue; }
    const full = isAbsolute(a) ? a : resolve(cwd!, a); let root = full; for (const _ of want) root = dirname(root);
    if (fold(join(root, ...want)) !== fold(join(full))) continue;
    if (sameDir(root, apad) || (cwd && sameDir(cwd, home))) return true;
  }
  return unsure ? null : false;
}
const words = (line: string) => [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
/** Windows' process table (PowerShell, about a second): the process's program name and its command line, as the Base64
 *  of their UTF-8 bytes (PowerShell prints text in the console's code page, which loses a folder name's letters), or
 *  `-` for no such process. A query that fails ends with an error. Test word `askby:<script>`: that script answers, in the same form. */
function query(pid: number): string[] | null {
  const by = testSet().find((x) => x.startsWith("askby:")); if (by) return [process.execPath, by.slice(6), String(pid)];
  return WIN ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}' -ErrorAction Stop; if ($p) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($p.Name + [char]10 + $p.CommandLine)) } else { '-' }`] : null;
}
/** A query's answer as the command line. "" = certainly not ours: no such process, or a program of another name without
 *  a command line (a system's). null = not readable, which is never "another program": an empty answer, anything but
 *  clean Base64 of clean UTF-8, a letter already lost (U+FFFD), and no command line for a program of our runtime's
 *  name (Windows keeps it from a start with fewer rights than the swapper has, and for a process starting or ending). */
export function decoded(out: string): string | null {
  const t = out.replace(/\s+/g, ""); if (t === "-") return "";
  if (!t || t.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(t)) return null;
  let s: string; try { s = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(t, "base64")); } catch { return null; }
  const i = s.indexOf("\n"), name = s.slice(0, Math.max(i, 0)).trim(), line = s.slice(i + 1).trim();
  if (i < 0 || !name || s.includes("\uFFFD")) return null;
  return line || ([basename(process.execPath), "bun.exe"].some((x) => x.toLowerCase() === name.toLowerCase()) ? null : "");
}
const ASK_MS = 15000 * (process.env.APAD_TEST === "1" ? Number(process.env.APAD_TEST_LIMIT_X) || 1 : 1); // server/testswitch.ts limit(): this file runs alone
/** a live process's arguments at once (/proc), null = not readable, undefined = only a query can tell */
function direct(pid: number): { args: string[]; cwd: string | null } | null | undefined {
  if (testSet().includes("nocmd")) return null; // test word: no command line can be read
  if (query(pid)) return undefined;
  if (process.platform !== "linux") return null;
  try { const line = readFileSync(`/proc/${pid}/cmdline`, "utf8"); if (line.includes("\uFFFD")) return null; const args = line.split("\0").filter(Boolean); let cwd: string | null = null; try { cwd = readlinkSync(`/proc/${pid}/cwd`); } catch {} return { args, cwd }; } catch { return null; }
}
/** For a failed check's detail: a pid's command line now (blocking), or null. */
export function commandLine(pid: number): string | null {
  const d = direct(pid); if (d !== undefined) return d && d.args.join(" ");
  const q = query(pid)!, r = spawnSync(q[0], q.slice(1), { encoding: "utf8", windowsHide: true, timeout: ASK_MS }); return r.status === 0 ? decoded(String(r.stdout)) : null;
}
/** A pid in question: `since` = the last sign of life of what it wrote (the journal, the lock); `of` tells one record
 *  from the next, so that an answer is never used for another process that got the same pid later. */
interface Who { pid: number; roles: Role[]; apad: string; of: string; since: number }
const judge = (w: Who, args: string[] | null, cwd: string | null = null): boolean | null => { if (!args) return null; const r = w.roles.map((x) => names(args, x, w.apad, cwd)); return r.includes(true) ? true : r.includes(null) ? null : false; };
const asked = new Map<string, { is: boolean | null; until: number; now?: Promise<void> }>();
const keyOf = (w: Who) => [w.pid, w.roles, w.apad, w.of].join("|");
// "no" is for good (a pid never becomes that process again); "yes" and "cannot be read" are asked again after a while
const keep = (w: Who, is: boolean | null, took: number) => { asked.set(keyOf(w), { is, until: is === false ? Infinity : Date.now() + Math.max(3000, 4 * took) }); };
const ended = new Set<string>(); // seen ended, which is for good too: who has the number after it is another program, also before its command line is read
/** Is that process still the one that wrote the pid? `wait` = a query may block this process (the launcher, the
 *  swapper); without it the kept answer is used as it is (the server, which refreshes it with refresh()). */
function is(w: Who, wait: boolean): boolean {
  if (ended.has(keyOf(w))) return false;
  if (!alive(w.pid)) { ended.add(keyOf(w)); return false; }
  const d = direct(w.pid); let a: boolean | null;
  if (d !== undefined) a = judge(w, d && d.args, d && d.cwd);
  else {
    const had = asked.get(keyOf(w));
    if (wait && !(had && Date.now() < had.until)) { const t = Date.now(), c = commandLine(w.pid); keep(w, judge(w, c === null ? null : words(c)), Date.now() - t); }
    else if (!wait) void refresh(w);
    a = asked.get(keyOf(w))?.is ?? null;
  }
  // not readable: believed for 10 minutes, then no longer; not when it ended while it was asked about (between the two questions)
  return a ?? (alive(w.pid) && Math.abs(Date.now() - w.since) < 600_000);
}
/** Asks again when the kept answer is due, without blocking; resolves when the answer is there. One query at a time per question. */
function refresh(w: Who): Promise<void> {
  if (!alive(w.pid) || direct(w.pid) !== undefined) return Promise.resolve();
  const k = keyOf(w), had = asked.get(k); if (had?.now) return had.now; if (had && Date.now() < had.until) return Promise.resolve();
  const q = query(w.pid)!, t = Date.now();
  const now = new Promise<void>((done) => {
    let out = "", over = false; const end = (c: string | null) => { if (over) return; over = true; clearTimeout(limit); keep(w, judge(w, c === null ? null : words(c)), Date.now() - t); done(); };
    let c: ReturnType<typeof spawn> | null = null; const limit = setTimeout(() => { end(null); try { c?.kill(); } catch {} }, ASK_MS);
    try { c = spawn(q[0], q.slice(1), { stdio: ["ignore", "pipe", "ignore"], windowsHide: true }); c.stdout!.on("data", (x) => { out += x; }); c.on("error", () => end(null)); c.on("close", (code) => end(code === 0 ? decoded(out) : null)); } catch { end(null); }
  });
  if (!(asked.get(k) && asked.get(k)!.until > Date.now())) asked.set(k, { is: had?.is ?? null, until: 0, now });
  return now;
}
const written = (apad: string, j: Journal) => { try { return statSync(jfile(apad)).mtimeMs; } catch { return Date.parse(j.at) || 0; } };
const swapWho = (apad: string, j: Journal): Who => ({ pid: j.swapPid!, roles: ["swapper"], apad, of: j.at, since: written(apad, j) });
/** Whether this journal's swapper runs, or is still being started (no pid recorded yet, under 60 s: an update or undo
 *  in the middle only). The one answer to that question, for a start and for the server (`wait`: see is()). */
export function swapperRuns(apad: string, j: Journal, wait = true): boolean {
  if (!j.swapPid) return MID.includes(j.state) && Math.abs(Date.now() - Date.parse(j.at)) < 60_000;
  return is(swapWho(apad, j), wait);
}
/** The server, before it decides: the answers about the journal's swapper and the staging lock's owner brought up to
 *  date, without blocking. */
export async function settle(apad: string): Promise<void> {
  const j = readJournal(apad), o = lockOwner(apad);
  await Promise.all([j?.swapPid ? refresh(swapWho(apad, j)) : null, o ? refresh(lockWho(apad, o)) : null]);
}

// ---- the next start ----
export const STILL_SWAPPING = "An update of APAD is still being put in place, so APAD was not started a second time. It starts by itself when the update is done. If it has not after a few minutes, start APAD again.";
const recoverMs = () => (process.env.APAD_TEST === "1" && Number(process.env.APAD_TEST_RECOVER_WAIT_MS)) || 20000;
/** The launcher, before it starts anything. It decides only on a journal read after the swapper was seen to be gone
 *  (a swapper finishes its own work, so what was read before may be over): an update that was cut off is reversed; one
 *  whose swapper still runs (or is just being started) is waited for, at most 20 s, then `hold`: the program files
 *  may be half-way, so nothing is started. Also for an update put back or undone whose swapper is still starting the
 *  server. `say`: one sentence for the user. A program file another program holds is retried once, then named, and the
 *  journal is left as it is, so the next start tries again. */
export function recover(apad: string): { say: string | null; hold: boolean } {
  const NOTHING = { say: null, hold: false }, HOLD = { say: STILL_SWAPPING, hold: true };
  // a journal that is there but cannot be read at this moment (Windows, while it is replaced) is not "no journal"
  const look = () => { for (const t = Date.now(); ; sleep(50)) { const j = readJournal(apad); if (j || !exists(jfile(apad)) || Date.now() - t >= 2000) return j; } };
  const first = look(); if (!first || first.state === "done") return NOTHING;
  let j = first;
  for (const t = Date.now(); ;) {
    const runs = swapperRuns(apad, j), k = look();
    if (!k) return MID.includes(j.state) ? HOLD : NOTHING;
    if (k.at !== first.at) return MID.includes(k.state) ? HOLD : NOTHING; // another update began meanwhile: its own swapper's
    if (k.state === "done") return NOTHING;
    const same = k.state === j.state && k.swapPid === j.swapPid; j = k;
    if (!runs && same) break;
    if (Date.now() - t >= recoverMs()) return HOLD;
    if (runs) { if (testSet().includes("holdswap")) writeFileSync(`${process.env.APAD_TEST_SWAP_CUTFILE}.waiting`, ""); sleep(250); }
  }
  return { say: MID.includes(j.state) ? putBack(apad, j) : null, hold: false };
}
/** An update or undo cut off half-way, put back. The caller knows that no swapper works on it. */
function putBack(apad: string, j: Journal): string {
  const back = () => { try { reverse(apad, j); return null; } catch (e) { return e; } };
  let err = back(); if (err) { sleep(2000); err = back(); }
  const way = inTheWay(err);
  if (err) { // for the portal, which may come up all the same
    j.error = `${j.kind === "undo" ? goingBack(j) : "The last update was cut off, and the previous version could not be put back completely yet."} ${notBack(err)}`; j.detail = `Not put back: ${said(err)}`; j.seen = false; try { saveJournal(apad, j); } catch {}
  }
  if (err) return way
    ? `The last update was cut off, and the previous version could not be put back yet. ${way.what} ${way.fix}, then start APAD again.`
    : `the interrupted update could not be put back yet (${(err as Error).message}); APAD tries again at the next start`;
  delete j.detail; delete j.error;
  if (j.kind === "undo") { j.state = "undone"; rmSync(join(upd(apad), "previous"), { recursive: true, force: true }); }
  else { j.state = "rolledback"; j.error = notUpdated(j.fromVersion, "The update was cut off before it was finished.", "Leave the computer on"); j.cause = "interrupted"; }
  j.seen = false; saveJournal(apad, j);
  return j.kind === "undo" ? "the interrupted undo was finished" : "the interrupted update was put back";
}

export const goingBack = (j: Journal) => `Going back to ${j.version && j.version !== "unknown" ? `version ${j.version}` : "the previous version"} did not finish.`;
type Fail = (msg: string, o: { cause: Journal["cause"]; errno?: string; file?: string; detail?: string }) => Promise<number>;
const said = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0];
export async function run(apad: string): Promise<number> {
  const j = readJournal(apad); if (!j || !["swapping", "undoing"].includes(j.state)) return 1;
  j.swapPid = process.pid; saveJournal(apad, j); beating = true;
  const server = (pid: number) => !!pid && is({ pid, roles: ["server"], apad, of: j.at, since: Date.now() }, true); // this folder's, not whoever has the pid by now
  for (const t = Date.now(); server(j.pid) && Date.now() - t < 60000; beat(apad)) await new Promise((r) => setTimeout(r, 200));
  // the folder's own record of its server, not only the pid handed over: a server of this folder still running would
  // keep the port, the new server could not start, and the old one would be left without its pid file — nothing changes
  const own = () => { try { return Number(readFileSync(join(j.stateDir, "apad.pid"), "utf8").trim().split(/\s/)[0]) || 0; } catch { return 0; } };
  for (const t = Date.now(); j.kind === "update" && server(own()) && Date.now() - t < (Number(process.env.APAD_TEST_SWAP_RETRY_MS) || 15000); beat(apad)) await new Promise((r) => setTimeout(r, 200));
  if (j.kind === "update" && server(own())) {
    j.state = "rolledback"; j.steps = []; j.cause = "environment";
    j.error = notUpdated(j.fromVersion, "Another APAD of this folder was still running.", "Restart the computer"); j.seen = false; saveJournal(apad, j); return 1;
  }
  const U = upd(apad);
  const fail: Fail = async (msg, { cause, errno, file, detail }) => {
    try { reverse(apad, j); } catch (e) { j.error = `The last update was not installed, and the previous version could not be put back completely yet. ${notBack(e)}`; j.detail = `${detail ?? msg} Not put back: ${said(e)}`; j.seen = false; saveJournal(apad, j); await startServer(apad, j); return 1; }
    j.state = "rolledback"; j.error = msg; j.file = file; j.cause = cause; j.detail = detail; if (errno) j.errno = errno; j.seen = false; saveJournal(apad, j);
    await startServer(apad, j); return 1;
  };
  if (j.kind === "undo") {
    try { reverse(apad, j); } catch (e) { j.error = `${goingBack(j)} ${notBack(e)}`; j.detail = `Not put back: ${said(e)}`; j.seen = false; saveJournal(apad, j); await startServer(apad, j); return 1; }
    j.state = "undone"; j.seen = false; rmSync(join(U, "previous"), { recursive: true, force: true }); saveJournal(apad, j);
    const l = takeStageLock(apad); if ("release" in l) l.release(); // a lock left by a cut-off stage goes: the version now in place may not know it
    await startServer(apad, j); return 0;
  }
  try {
    const [r, c, l] = await Promise.all(["redact.ts", "config.ts", "layout.ts"].map((f) => import(join(U, "staging", "server", f))));
    const own = j.argv.indexOf("--config"), config = own >= 0 ? resolve(apad, j.argv[own + 1]) : l.where(apad).config;
    const values: string[] = c.knownSecrets(j.stateDir, config);
    reasonIn = (log) => r.startReason(log, values);
  } catch {}
  try { place(apad, j); }
  catch (e) {
    return fail(whyNot(j.fromVersion, e), { ...causeOf(e), file: e instanceof Locked || e instanceof Unwritable ? e.rel : undefined, detail: `The update could not be put in place (${said(e)}); the previous version is back.` });
  }
  if (!(await startServer(apad, j))) return fail(didNotStart(j.fromVersion, notUp), { cause: "apad", detail: "Update failed; the previous version is back." });
  testCut("alive");
  return finish(apad, j, fail);
}

/** The finish sequence (SPEC D60), from the new server answering alive to nothing left: one file-system call per
 *  step, each guarded. `done` failing → the new server is stopped and the previous version put back, the staged copy
 *  kept (Retry); any later step failing → a leftover the next stage removes. The portal never offers again the copy
 *  a finished swap put in (status(), by the staging's id), so nothing after `done` is needed for that. */
export const FINISH = ["done", "staged-record", "staging"] as const;
// ---- the staging lock ----
// stage() holds it while it writes the staging folder, the finish while it deletes the leftover one, so a new staging
// is never deleted under its writer. It is a folder, `stage.lock`, holding one empty file named after its owner:
// <pid>-<time>-<random>. Every step is one file-system operation that has one winner on any file system (exFAT has no
// hard links), and none can undo another taker's:
//   taken     the owner's own folder, its file already inside, renamed to stage.lock: refused while that holds a file,
//             so a lock is never there without its owner, and an empty one is a left one;
//   taken over  the dead owner's file deleted by its name (a new owner's has another), then the empty folder;
//   released  the same, by the owner's own name only.
const lockDir = (apad: string) => join(upd(apad), "stage.lock");
const OWNER = /^(\d+)-(\d+)-[0-9a-f]+$/;
interface Owner { name: string; pid: number; at: number }
function lockOwner(apad: string): Owner | null { try { for (const n of readdirSync(lockDir(apad))) { const m = OWNER.exec(n); if (m) return { name: n, pid: Number(m[1]), at: Number(m[2]) }; } } catch {} return null; }
const lockWho = (apad: string, o: Owner): Who => ({ pid: o.pid, roles: ["server", "swapper"], apad, of: o.name, since: o.at });
const mine = new Set<string>(); // the locks this process holds
const tryFs = (f: () => void) => { try { f(); } catch {} };
export type StageLock = { release: () => void } | { held: true } | { error: Error };
/** `held`: an APAD server or swapper of this folder has it. `error`: it could not be written (a full or read-only
 *  drive, no access). It blocks while it waits: for the swapper and the launcher; the server uses the one below. */
export function takeStageLock(apad: string): StageLock {
  const g = taking(apad, true); for (;;) { const r = g.next(); if (r.done) return r.value; sleep(r.value); }
}
/** The same without blocking: its pauses are the event loop's, and no query is waited for (settle() first). */
export async function takeStageLockAsync(apad: string): Promise<StageLock> {
  const g = taking(apad, false); for (;;) { const r = g.next(); if (r.done) return r.value; const ms = r.value; await new Promise((ok) => setTimeout(ok, ms)); }
}
/** One try after another; yields the pause before the next (ms). */
function* taking(apad: string, wait: boolean): Generator<number, StageLock, void> {
  const D = lockDir(apad), name = `${process.pid}-${Date.now()}-${randomBytes(8).toString("hex")}`, own = `${D}.${name}`;
  const gone = (n: string) => { tryFs(() => unlinkSync(join(D, n))); tryFs(() => rmdirSync(D)); };
  try { mkdirSync(upd(apad), { recursive: true, mode: 0o700 }); mkdirSync(own, { mode: 0o700 }); writeFileSync(join(own, name), "", { flag: "wx", mode: 0o600 }); }
  catch (e) { tryFs(() => rmSync(own, { recursive: true, force: true })); return { error: e as Error }; }
  try {
    for (const n of readdirSync(upd(apad))) { const m = n.startsWith("stage.lock.") ? OWNER.exec(n.slice(11)) : null; if (m && !alive(Number(m[1]))) tryFs(() => rmSync(join(upd(apad), n), { recursive: true, force: true })); } // a taker that was cut off
    for (let t = Date.now(), tries = 1; ; tries++) {
      let err: Error;
      try { renameSync(own, D); mine.add(name); return { release: () => { mine.delete(name); gone(name); } }; } catch (e) { err = e as Error; }
      const o = lockOwner(apad);
      if (o && (mine.has(o.name) || (o.pid !== process.pid && is(lockWho(apad, o), wait)))) return { held: true };
      if (o) gone(o.name);
      else { // empty: left by a release or a takeover (a file in its place, or a stray one inside, is not a lock)
        tryFs(() => { if (!statSync(D).isDirectory()) unlinkSync(D); });
        tryFs(() => { for (const n of readdirSync(D)) if (!OWNER.test(n)) rmSync(join(D, n), { recursive: true, force: true }); });
        tryFs(() => rmdirSync(D));
      }
      // the owner's own folder could be written, so a refused rename is another taker or, on Windows, something that holds
      // the folder for a moment: an error only after 2 s AND 50 tries (a stall or a slow answer uses up the time alone),
      // and at the latest after 10 s (never on the first tries)
      const ms = Date.now() - t; if (tries >= 50 ? ms >= 2000 : tries > 3 && ms >= 10_000) return { error: err };
      yield tries > 2 ? 5 + Math.floor(Math.random() * 20) : 0;
    }
  } finally { if (!mine.has(name)) tryFs(() => rmSync(own, { recursive: true, force: true })); }
}
async function finish(apad: string, j: Journal, fail: Fail): Promise<number> {
  const U = upd(apad);
  const steps: Record<typeof FINISH[number], () => void> = {
    "done": () => { j.state = "done"; j.seen = false; saveJournal(apad, j); },
    "staged-record": () => rmSync(join(U, "staged.json"), { force: true }),
    "staging": () => rmSync(join(U, "staging"), { recursive: true, force: true }),
  };
  let unlock: (() => void) | null = null;
  try { for (const step of FINISH) {
    if (step === "staged-record") { // the leftover's deletion: under the staging lock, or left to the stage that holds it
      const slow = testSet().find((x) => x.startsWith("slowclean:")); if (slow) sleep(Number(slow.slice(10)) * 1000);
      const l = takeStageLock(apad);
      if (!("release" in l)) { log(`staged-record, staging: left for the next stage (${"error" in l ? `the staging lock could not be written: ${l.error.message}` : "a new version is being staged"})`); break; }
      unlock = l.release;
    }
    try { testFail(step); steps[step](); }
    catch (e) {
      if (step !== "done") { log(`${step}: ${(e as Error).message} (left for the next stage)`); testCut(step); continue; }
      j.state = "placed"; // not recorded as done: the new server goes, the previous version comes back
      killTree(apad, started); for (const f of ["apad.pid", "url"]) try { rmSync(join(j.stateDir, f), { force: true }); } catch {}
      return fail(whyNot(j.fromVersion, e), { ...causeOf(e), detail: `The update could not be recorded as done (${said(e)}); the previous version is back.` });
    }
    testCut(step);
  } } finally { unlock?.(); }
  return 0;
}
const log = (m: string) => { try { console.error(`swap: ${m}`); } catch {} }; // swap.log

/** I4: an error nothing else caught still ends in a journal state that says what happened: the update is put back as
 *  an interrupted one would be (recover), with the error and its cause (the server's fault journal judges it). */
async function crashed(apad: string, e: unknown): Promise<number> {
  log(`stopped by an error: ${(e as Error)?.stack ?? e}`);
  try {
    const j = readJournal(apad); if (!j || !["swapping", "placed", "undoing"].includes(j.state)) return 1;
    killTree(apad, started); putBack(apad, j); // this process is its swapper: a start meanwhile waits for it
    const k = readJournal(apad); if (!k) return 1;
    const c = causeOf(e); if (k.state === "rolledback") { k.error = whyNot(k.fromVersion, e); k.detail = `The update stopped with an error (${said(e)}); the previous version is back.`; } k.cause = c.cause; if (c.errno) k.errno = c.errno; saveJournal(apad, k);
    await startServer(apad, k);
  } catch (e2) { log(`and could not record it: ${(e2 as Error)?.message ?? e2}`); }
  return 1;
}

// every exit says its code and the journal's state in swap.log: a later start can tell how the swapper ended
if (import.meta.main) { const apad = process.argv[2] ?? join(import.meta.dir, "..", ".."); void run(apad).catch((e) => crashed(apad, e)).then((c) => { log(`exit ${c}: journal ${readJournal(apad)?.state ?? "unreadable"}${readJournal(apad)?.error ? ` (${readJournal(apad)!.error})` : ""}`); process.exit(c); }); } // no top-level await: update-core.ts require()s this file
