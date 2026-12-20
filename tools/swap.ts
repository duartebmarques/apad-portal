// Update core, step 3-4: the swap (SPEC D60 update core). Imports node:* only: a copy of this file runs from
// PERSONAL/update/ while the program files around it are replaced, so it never depends on them.
//   bun <APAD>/PERSONAL/update/swap.ts <APAD folder>
// Reads PERSONAL/update/journal.json (written by server/update-core.ts) and waits until the old server (pid) is gone.
//  kind "update": per file of the staged manifest that differs, current → previous/<rel>, staged → place (bytes, exec
//    bit), each step journaled before it is made; files the OLD manifest lists and the new one does not are moved to
//    previous/ too (no old manifest → nothing is removed); the new manifest is written last. A file still locked after
//    the retry window (10 s) → everything is put back and the journal names the file. Then the server is started; no
//    pid + url + /api/alive within 10 s → reversed, the previous version started, the journal says so.
//  kind "undo": the steps of the last update reversed (previous/ back in place, added files removed).
// Reversal is idempotent and crash-safe: it only looks at what exists. The launcher reverses a journal that is
// still "swapping" when no swapper runs (recover()).
// Test hooks: APAD_TEST_SWAP_RETRY_MS (lock retry window), APAD_TEST_SWAP_START_MS (start check window),
// APAD_TEST_SWAP_LOCKFILE=<file> (when it exists, the program file named in it counts as held by another program),
// APAD_TEST_SWAP_CUTFILE=<file> (words in it: cut:<step> = the swapper ends right after that step of the finish
// sequence, fail:<step> = that step fails; steps in FINISH, and cut:alive).
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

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
export class Locked extends Error { constructor(public rel: string) { super(`${rel} is in use`); } }
/** D123 G10: why a step of the swap failed: a file in use → environment; an error with an error code → errno (the
 *  server's fault journal judges the code: this computer's, or not known); one without a code → apad. */
export function causeOf(e: unknown): { cause: NonNullable<Journal["cause"]>; errno?: string } {
  if (e instanceof Locked) return { cause: "environment" };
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
function move(src: string, dst: string, rel: string) {
  mkdirSync(dirname(dst), { recursive: true });
  const ms = Number(process.env.APAD_TEST_SWAP_RETRY_MS) || 10000;
  for (const t = Date.now(); ;) {
    try { if (testLocked(rel)) throw Object.assign(new Error("test lock"), { code: "EBUSY" }); renameSync(src, dst); return; }
    catch (e) { const c = (e as any)?.code; if (!["EPERM", "EBUSY", "EACCES"].includes(c)) throw e; if (Date.now() - t >= ms) throw new Locked(rel); sleep(200); }
  }
}
function remove(p: string, rel: string) {
  if (!exists(p)) return;
  const ms = Number(process.env.APAD_TEST_SWAP_RETRY_MS) || 10000;
  for (const t = Date.now(); ;) {
    try { rmSync(p, { force: true }); return; }
    catch (e) { const c = (e as any)?.code; if (!["EPERM", "EBUSY", "EACCES"].includes(c) || Date.now() - t >= ms) throw new Locked(rel); sleep(200); }
  }
}

/** The file already holds these bytes. One another program holds without sharing cannot be read: it counts as
 *  different, so the move below names it as in use. */
function same(f: string, want: string): boolean {
  try { return sha(f) === want; } catch (e) { if (["EPERM", "EBUSY", "EACCES"].includes((e as any)?.code)) return false; throw e; }
}
/** Put the staged version in place (journal kind "update"). Throws Locked. */
export function place(apad: string, j: Journal) {
  const U = upd(apad), S = join(U, "staging"), prev = join(U, "previous");
  const next = JSON.parse(readFileSync(join(S, MANIFEST), "utf8")) as { files: Record<string, { sha256: string; exec?: boolean }> };
  let old: { files: Record<string, unknown> } | null = null; try { old = JSON.parse(readFileSync(join(apad, MANIFEST), "utf8")); } catch {}
  if (!j.steps.length) rmSync(prev, { recursive: true, force: true }); // a fresh update replaces the earlier undo point
  const step = (s: Step) => { j.steps.push(s); saveJournal(apad, j); };
  for (const rel of Object.keys(next.files).sort()) {
    if (rel === MANIFEST) continue;
    const cur = P(apad, rel);
    if (exists(cur) && same(cur, next.files[rel].sha256)) continue;
    const had = exists(cur), wasExec = had && !WIN && (statSync(cur).mode & 0o111) !== 0;
    step({ rel, had });
    if (had) move(cur, P(prev, rel), rel);
    mkdirSync(dirname(cur), { recursive: true });
    writeFileSync(cur, readFileSync(P(S, rel))); // bytes only: no mark of the web, no alternate streams travel
    if (!WIN) chmodSync(cur, next.files[rel].exec || wasExec ? 0o755 : 0o644);
  }
  // removed: only what the OLD manifest lists and the new one does not (no old manifest → nothing)
  if (old) for (const rel of Object.keys(old.files ?? {}).sort()) {
    if (rel === MANIFEST || next.files[rel] || !exists(P(apad, rel))) continue;
    step({ rel, had: true, removed: true }); move(P(apad, rel), P(prev, rel), rel);
  }
  step({ rel: MANIFEST, had: exists(join(apad, MANIFEST)) }); // the manifest last
  if (exists(join(apad, MANIFEST))) move(join(apad, MANIFEST), join(prev, MANIFEST), MANIFEST);
  writeFileSync(join(apad, MANIFEST), readFileSync(join(S, MANIFEST)));
  j.state = "placed"; saveJournal(apad, j);
}

/** Put back what the steps changed, newest first; looks only at what exists, so it can run again after a crash. */
export function reverse(apad: string, j: Journal) {
  const prev = join(upd(apad), "previous");
  for (const s of [...j.steps].reverse()) {
    const cur = P(apad, s.rel), old = P(prev, s.rel);
    if (exists(old)) { remove(cur, s.rel); move(old, cur, s.rel); }
    else if (!s.had) remove(cur, s.rel);
  }
}

function killTree(pid: number) {
  if (!alive(pid)) return;
  if (WIN) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch {} }
}
/** Start the server as the restart does; true when it answers. A server that ends is a failure at once; one that
 *  is still starting is waited for up to 120 s, a hang guard: a slow computer or drive takes 30-45 s to load APAD
 *  (D83), and a shorter window rolled back an update that was fine. */
let started = 0; // the pid of the server startServer() last saw answer
export async function startServer(apad: string, j: Journal): Promise<boolean> {
  mkdirSync(j.stateDir, { recursive: true });
  for (const f of ["apad.pid", "url"]) rmSync(join(j.stateDir, f), { force: true });
  const fd = openSync(join(j.stateDir, "server.log"), "a", 0o600);
  let pid = 0;
  try {
    const c = spawn(j.bun, [join(apad, "server", "main.ts"), ...j.argv, "--daemon"], { detached: true, stdio: ["ignore", fd, fd], windowsHide: true, cwd: apad, env: process.env });
    c.on("error", () => {}); c.unref(); pid = c.pid ?? 0;
  } finally { closeSync(fd); }
  const read = (f: string) => { try { return readFileSync(join(j.stateDir, f), "utf8").trim(); } catch { return ""; } };
  const until = Date.now() + (Number(process.env.APAD_TEST_SWAP_START_MS) || 120_000);
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 200));
    if (!alive(pid)) break;
    const p = Number(read("apad.pid").split(/\s/)[0]), u = read("url").replace(/\?.*$/, "").replace(/\/$/, "");
    if (p !== pid || !u) continue;
    try { const r = await fetch(`${u}/api/alive`, { signal: AbortSignal.timeout(2000) }); if (r.ok && (await r.json() as any).pid === pid) { started = pid; return true; } } catch {}
  }
  killTree(pid);
  for (const f of ["apad.pid", "url"]) rmSync(join(j.stateDir, f), { force: true });
  return false;
}

/** The command line of a live process, because a live pid alone says nothing: an ended process's pid can be another
 *  program's a moment later (Windows hands freed pids out again soon). Linux: /proc; Windows: the process table
 *  (PowerShell, about a second, blocking). "" = it has just ended, or it belongs to another account, which this
 *  folder's processes do not; null = it could not be asked (a failed query ends with an error there; also every other system). */
export function commandLine(pid: number): string | null {
  try {
    if (process.platform === "linux") return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim();
    if (WIN) { const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" -ErrorAction Stop).CommandLine`], { encoding: "utf8", windowsHide: true, timeout: 15000 }); return r.status === 0 ? String(r.stdout).trim() : null; }
  } catch {}
  return null;
}
/** `pid` lives and its command line matches; one that could not be asked counts as a match */
const runsAs = (pid: number, what: RegExp): boolean => { if (!alive(pid)) return false; const c = commandLine(pid); return c === null || what.test(c); };
const asked = new Map<string, { runs: boolean; until: number }>();
/** Whether the swapper this journal names still runs: the one answer to that question, here and in the server. Cheap
 *  enough for every status: the command line is asked only while the pid lives, and the answer is kept per journal
 *  and pid: "not the swapper" for good (a pid never becomes it again), "the swapper" for a few seconds (longer where
 *  asking is slow), and at most until the pid is gone. */
export function swapperRuns(j: Pick<Journal, "swapPid" | "at">): boolean {
  const pid = j.swapPid; if (!pid || !alive(pid)) return false;
  const k = `${pid} ${j.at}`, had = asked.get(k), t = Date.now(); if (had && (!had.runs || t < had.until)) return had.runs;
  const runs = runsAs(pid, /swap\.ts/), end = Date.now();
  asked.set(k, { runs, until: end + Math.max(3000, 4 * (end - t)) });
  return runs;
}
/** waits until the journal's swapper has ended, at most `ms` (an exit is not immediate on Windows; a start may follow
 *  the swapper's end closely) */
function waitGone(j: Journal, ms: number): boolean { for (const t = Date.now(); swapperRuns(j);) { if (Date.now() - t >= ms) return false; sleep(250); } return true; }

/** The launcher, before it starts anything: an update that was cut off (no swapper runs) is reversed. A swapper that
 *  is still ending is waited for (at most 20 s); a file another program holds is retried once, then named, and the
 *  journal is left as it is, so the next start tries again. */
export function recover(apad: string): string | null {
  const j = readJournal(apad);
  if (!j || !["swapping", "placed", "undoing"].includes(j.state)) return null;
  if (!waitGone(j, 20000)) return null; // a swapper that runs finishes its own work
  const back = () => { try { reverse(apad, j); return null; } catch (e) { return e; } };
  let err = back(); if (err) { sleep(2000); err = back(); }
  if (err) return err instanceof Locked
    ? `${err.rel} is in use by another program, so the previous version could not be put back yet. Close that program and start APAD again.`
    : `the interrupted update could not be put back yet (${(err as Error).message}); APAD tries again at the next start`;
  if (j.kind === "undo") { j.state = "undone"; rmSync(join(upd(apad), "previous"), { recursive: true, force: true }); }
  else { j.state = "rolledback"; j.error = "The last update was interrupted, so the previous version was put back."; j.cause = "interrupted"; }
  j.seen = false; saveJournal(apad, j);
  return j.kind === "undo" ? "the interrupted undo was finished" : "the interrupted update was put back";
}

export async function run(apad: string): Promise<number> {
  const j = readJournal(apad); if (!j || !["swapping", "undoing"].includes(j.state)) return 1;
  j.swapPid = process.pid; saveJournal(apad, j);
  for (const t = Date.now(); alive(j.pid) && Date.now() - t < 60000;) await new Promise((r) => setTimeout(r, 200));
  // the folder's own record of its server, not only the pid handed over: a server of this folder still running would
  // keep the port, the new server could not start, and the old one would be left without its pid file — nothing changes
  const own = () => { try { return Number(readFileSync(join(j.stateDir, "apad.pid"), "utf8").trim().split(/\s/)[0]) || 0; } catch { return 0; } };
  for (const t = Date.now(); j.kind === "update" && own() && alive(own()) && Date.now() - t < (Number(process.env.APAD_TEST_SWAP_RETRY_MS) || 15000);) await new Promise((r) => setTimeout(r, 200));
  if (j.kind === "update" && own() && alive(own())) {
    j.state = "rolledback"; j.steps = []; j.cause = "environment";
    j.error = "Another APAD server of this folder was still running, so nothing was changed. Stop it, then try again."; j.seen = false; saveJournal(apad, j); return 1;
  }
  const U = upd(apad);
  const fail = async (msg: string, file?: string, cause: Journal["cause"] = "apad", errno?: string) => {
    try { reverse(apad, j); } catch (e) { msg += ` Some files could not be put back yet (${(e as Error).message}); APAD finishes that at its next start.`; saveJournal(apad, j); await startServer(apad, j); return 1; }
    j.state = "rolledback"; j.error = msg; j.file = file; j.cause = cause; if (errno) j.errno = errno; j.seen = false; saveJournal(apad, j);
    await startServer(apad, j); return 1;
  };
  if (j.kind === "undo") {
    try { reverse(apad, j); } catch (e) { j.error = e instanceof Locked ? `${e.rel} is in use by another program. Close it, then choose Undo last update again.` : (e as Error).message; saveJournal(apad, j); await startServer(apad, j); return 1; }
    j.state = "undone"; j.seen = false; rmSync(join(U, "previous"), { recursive: true, force: true }); saveJournal(apad, j);
    await startServer(apad, j); return 0;
  }
  try { place(apad, j); }
  catch (e) {
    if (e instanceof Locked) return fail(`${e.rel} is in use by another program. Close it, then choose Retry.`, e.rel, "environment");
    const c = causeOf(e);
    return fail(`The update could not be put in place (${(e as Error).message.split("\n")[0]}); the previous version is back.`, undefined, c.cause, c.errno);
  }
  if (!(await startServer(apad, j))) return fail("Update failed; the previous version is back.");
  testCut("alive");
  return finish(apad, j, fail);
}

/** The finish sequence (SPEC D60), from the new server answering alive to nothing left: one file-system call per
 *  step, each guarded. `done` failing → the new server is stopped and the previous version put back, the staged copy
 *  kept (Retry); any later step failing → a leftover the next stage removes. The portal never offers again the copy
 *  a finished swap put in (status(), by the staging's id), so nothing after `done` is needed for that. */
export const FINISH = ["done", "staged-record", "staging"] as const;
/** The staging lock (stage.lock in the update folder, holding its owner's pid): stage() holds it while it writes the
 *  staging folder, the finish while it deletes the leftover one, so a new staging is never deleted under its writer.
 *  Taken without waiting; a lock whose owner has ended is taken over, also when its pid is another program's by now
 *  (an owner is an APAD server or a swapper). Returns its release, or null when another holds it. */
export function takeStageLock(apad: string): (() => void) | null {
  const f = join(upd(apad), "stage.lock");
  try { mkdirSync(upd(apad), { recursive: true, mode: 0o700 }); } catch {}
  for (let i = 0; i < 2; i++) {
    try { const fd = openSync(f, "wx", 0o600); try { writeSync(fd, String(process.pid)); } finally { closeSync(fd); } return () => { try { if (readFileSync(f, "utf8").trim() === String(process.pid)) rmSync(f, { force: true }); } catch {} }; }
    catch (e) {
      if ((e as any)?.code !== "EEXIST") return null;
      let p = 0; try { p = Number(readFileSync(f, "utf8").trim()) || 0; } catch {}
      if (p && p !== process.pid && runsAs(p, /server[\\/]main\.ts|swap\.ts/)) return null;
      try { rmSync(f, { force: true }); } catch { return null; } // its owner ended without letting go
    }
  }
  return null;
}
async function finish(apad: string, j: Journal, fail: (msg: string, file?: string, cause?: Journal["cause"], errno?: string) => Promise<number>): Promise<number> {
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
      unlock = takeStageLock(apad);
      if (!unlock) { log("staged-record, staging: left for the next stage (a new version is being staged)"); break; }
    }
    try { testFail(step); steps[step](); }
    catch (e) {
      if (step !== "done") { log(`${step}: ${(e as Error).message} (left for the next stage)`); testCut(step); continue; }
      j.state = "placed"; // not recorded as done: the new server goes, the previous version comes back
      killTree(started); for (const f of ["apad.pid", "url"]) try { rmSync(join(j.stateDir, f), { force: true }); } catch {}
      const c = causeOf(e);
      return fail(`The update could not be recorded as done (${(e as Error).message.split("\n")[0]}); the previous version is back.`, undefined, c.cause, c.errno);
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
    killTree(started); j.swapPid = 0; saveJournal(apad, j);
    recover(apad);
    const k = readJournal(apad); if (!k) return 1;
    const c = causeOf(e); k.error = `The update stopped with an error (${String((e as Error)?.message ?? e).split("\n")[0]}); the previous version is back.`; k.cause = c.cause; if (c.errno) k.errno = c.errno; saveJournal(apad, k);
    await startServer(apad, k);
  } catch (e2) { log(`and could not record it: ${(e2 as Error)?.message ?? e2}`); }
  return 1;
}

// every exit says its code and the journal's state in swap.log: a later start can tell how the swapper ended
if (import.meta.main) { const apad = process.argv[2] ?? join(import.meta.dir, "..", ".."); void run(apad).catch((e) => crashed(apad, e)).then((c) => { log(`exit ${c}: journal ${readJournal(apad)?.state ?? "unreadable"}${readJournal(apad)?.error ? ` (${readJournal(apad)!.error})` : ""}`); process.exit(c); }); } // no top-level await: update-core.ts require()s this file
