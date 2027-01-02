// APAD command line, one code base for Linux and Windows (R11). `apad` (bash) and `apad.cmd` only find Bun
// and run this file; everything else happens here. Run without arguments for the list of commands.
import { limit, testSwitch } from "./testswitch";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { alive, askWindow, bornMark, BUN_NAME, bunAsset, gui, killTree, lockWord, noexecAt, notify, notifyAside, openUrl, OS_NAME, procIsServerIn, quietNetArgv, runQuiet, samePath, spawnDetached, stillRuns, stopIfInstalled, tryLock, WIN } from "./os";
import { APAD_DIR, ensurePersonal, kind, PERSONAL_NAME, where } from "./layout";
import { migrateLegacy } from "./migrate";
import { shownTail, startReason } from "./redact";
import { awaitStart, endStart, noteStart, startFile, startGuard, startUnderWay, type Started } from "./startwait";

// D60: the owner's files are in PERSONAL/ (where(): an old folder's root state/ and config until they move);
// the launcher's own scratch files (lock, messages) in PERSONAL/launch, outside the state folder
const W = () => where(APAD_DIR);
const RUNTIME = join(APAD_DIR, "runtime"); // E1: the Bun binaries for both systems (D77)
const BUN = process.execPath;
const MAIN = join(APAD_DIR, "server", "main.ts");
const say = (s: string) => console.log(s);
const read = (f: string) => { try { return readFileSync(f, "utf8").trim(); } catch { return ""; } };

// claude's usual install location, appended so the user's own PATH order wins (D77: an old runtime/claude is never used)
const PSEP = WIN ? ";" : ":";
const userBin = join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".local", "bin");
if (existsSync(userBin) && !(process.env.PATH ?? "").split(PSEP).includes(userBin)) process.env.PATH = `${process.env.PATH}${PSEP}${userBin}`;

/** Windows: ask the server who it is (no /proc there); it answers with its own folder. "no": it answers, but not that (it is stopping). */
async function whoami(state: string): Promise<{ pid: number; dirKey: string } | "no" | null> {
  const u = read(join(state, "url")).replace(/\?.*$/, "").replace(/\/$/, "");
  if (!u) return null;
  try { const r = await fetch(`${u}/api/alive`, { signal: AbortSignal.timeout(limit(2500)) }); return r.ok ? await r.json() as any : "no"; } catch { return null; }
}
/** Does the server at `state`'s address say anything at all within `ms`? Whatever it says counts. `silent`: it takes the
 *  connection (the system does that for it) and says nothing; `none`: nobody takes it. That is no sign that no server runs: Windows
 *  refuses, and Linux does not answer, once the queue of one that stands still is full. Asked over a plain connection: a proxy
 *  of the user's settings must not answer for it. Time in which this computer slept does not count. `o.left`: what is left of
 *  `ms` afterwards; `o.over`: it is not needed any more. */
export async function answers(state: string, ms: number, o: { left?: number; over?: () => boolean } = {}): Promise<"yes" | "silent" | "none"> {
  let left = ms; const spent = (t: number) => { left -= Math.min(performance.now() - t, 1000); o.left = left; }; o.left = left;
  let u: URL; try { u = new URL(read(join(state, "url"))); } catch { return "none"; }
  let said: "yes" | "none" | "" = "", taken = false, s: { end(): void } | null = null;
  void Bun.connect({ hostname: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port) || 80, socket: {
    open(c) { taken = true; s = c; c.write(`GET /api/alive HTTP/1.1\r\nHost: ${u.host}\r\nConnection: close\r\n\r\n`); }, data() { said = "yes"; }, close() { said ||= "none"; }, error() { said ||= "none"; }, connectError() { said ||= "none"; } } }).catch(() => { said ||= "none"; });
  while (!said && left > 0 && !o.over?.()) { const t = performance.now(); await Bun.sleep(20); spent(t); }
  const heard = said || (taken ? "silent" : "none"); try { (s as { end(): void } | null)?.end(); } catch {} // (its end is told here too)
  return heard;
}
/** How long a server that runs may say nothing before the user is asked. */
const silence = () => Number(testSwitch("APAD_TEST_SILENCE_MS")) || limit(10_000);
/** pid of the server running from THIS folder with `state` as its state folder, or 0. One that marked the
 *  folder and lives is it, whatever its port says: a second one is never started beside it (D123 p); while it hands over to a new
 *  one, that start is waited for (D130). A copied apad.pid that
 *  names another folder's server — or any other process — is stale (QC-08). A folder renamed while running is
 *  still this one (QF-05). */
async function serverIn(state: string): Promise<number> {
  const own = (require("./faults") as typeof import("./faults")).marked(state, APAD_DIR);
  if (own && procIsServerIn(own, APAD_DIR) !== false && startUnderWay(W().launch, APAD_DIR)?.pid !== own) return own;
  const pid = Number(read(join(state, "apad.pid")).split(/\s/)[0]);
  if (!pid || !alive(pid)) return 0;
  const linux = procIsServerIn(pid, APAD_DIR);
  if (linux !== null) return linux ? pid : 0;
  const w = await whoami(state);
  if (!w || w === "no" || w.pid !== pid) return 0;
  const { dirKey } = await import("./os");
  return w.dirKey === dirKey(APAD_DIR) ? pid : 0;
}
/** The server of this folder, wherever its state folder is: PERSONAL/state, or the root state/ of an old folder —
 *  a server of the old program (or the new one started on the old layout) is still this folder's server. */
async function running(): Promise<{ pid: number; state: string } | null> {
  for (const st of [...new Set([W().state, join(APAD_DIR, PERSONAL_NAME, "state"), join(APAD_DIR, "state")])]) {
    const pid = await serverIn(st); if (pid) return { pid, state: st };
  }
  return null;
}
const rel = (p: string) => relative(APAD_DIR, p).split(sep).join("/");

/** D79: a newer runtime that passed its self-check waits in runtime/next/ — taken now, while no server runs. One that
 *  does not even start here is put back at once. Returns the switch when the server about to start runs on it. */
function switchRuntime(): { from: string; to: string } | null {
  const R = require("./runtimes") as typeof import("./runtimes");
  const mine = join(RUNTIME, BUN_NAME), fromRuntime = existsSync(mine) && samePath(BUN, mine);
  const sw = R.applyStaged(); if (!sw) return null;
  let ok = false; try { ok = Bun.spawnSync([mine, "--version"], { stdout: "ignore", stderr: "ignore", timeout: startGuard(), windowsHide: true } as any).exitCode === 0; } catch {}
  if (!ok) { R.rollback(APAD_DIR, "it does not start on this computer"); return null; }
  return fromRuntime ? sw : null;
}
/** D79: the server did not come up on the runtime just switched to → the previous one is back (true = try the start
 *  again). `runtimeVerdict` after that try: it started → the new version is at fault and is not tried again. */
function runtimeBack(sw: { from: string; to: string } | null): boolean {
  if (!sw) return false;
  const R = require("./runtimes") as typeof import("./runtimes");
  return !!R.rollback(APAD_DIR, "", false);
}
function runtimeVerdict(sw: { from: string; to: string } | null, startedOnPrevious: boolean) {
  if (sw && startedOnPrevious) (require("./runtimes") as typeof import("./runtimes")).reject(APAD_DIR, sw.to, `APAD did not start on it, and did on Bun ${sw.from || "the version before"}`);
}

interface Start { pid: number; mark: string }
/** `stop` during a start leaves a new mark; a double-click already under way then opens nothing and starts
 *  nothing more. Never a time: a clock set back must not stop later double-clicks. Beside the server's own files, not the launcher's: it stays until the next start, as several may be waiting. */
const stopAsked = () => join(W().state, "stop-asked"), askedBefore = read(stopAsked()), stoppedSince = () => { const now = read(stopAsked()); return !!now && now !== askedBefore; };
function startDetached(extra: string[]): Start {
  const st = W().state; try { mkdirSync(st, { recursive: true, mode: 0o700 }); } catch {}
  for (const f of [join(st, "url"), stopAsked()]) try { rmSync(f, { force: true }); } catch {}
  // log private by explicit mode — no umask here: sessions must keep the user's umask (QC-10)
  writeFileSync(W().log, "", { mode: 0o600 }); try { require("node:fs").chmodSync(W().log, 0o600); } catch {}
  const pid = spawnDetached([BUN, MAIN, "--daemon", ...extra], W().log, process.env, APAD_DIR);
  noteStart(W().launch, pid);
  return { pid, mark: bornMark(pid) };
}
/** D130: until the server answers or its process has ended; the guard only ends a hang. A start that takes a few seconds
 *  is said once (`tell`). One still under way at the guard stays written down: the next double-click waits for it. */
let told = false; // one notice, however many servers this launcher starts
async function started(s: Start, tell: () => void): Promise<Started> {
  const url = join(W().state, "url"), lock = join(W().launch, "open.lock"); let beat = 0;
  const got = await awaitStart({ up: () => !!read(url), runs: () => stillRuns(s.pid, s.mark), notice: () => { if (!told) { told = true; tell(); } },
    tick: () => { if (Date.now() - beat > 10_000) { beat = Date.now(); try { utimesSync(lock, new Date(), new Date()); } catch {} } } }); // a lock two minutes old counts as left behind
  if (got !== "slow") endStart(W().launch);
  return got;
}
/** One start, with D79's way back. The server's process ended on the runtime just switched to: once more on the previous
 *  one, and the new one is refused when that works. It was still not up at the guard: that may be slowness or a hang, so
 *  the start goes on on the previous one, without a second wait here and without refusing the new one (it is made ready
 *  again, self-check included, and tried at a later start). */
async function startOnce(extra: () => string[], sw: { from: string; to: string } | null, tell: () => void): Promise<Started> {
  const s = startDetached(extra()), got = await started(s, tell);
  if (got === "up" || !sw || inUse() || (got === "ended" && stoppedSince())) return got;
  if (got === "slow") {
    killTree(s.pid, true, s.mark || undefined); for (let i = 0; i < 200 && stillRuns(s.pid, s.mark); i++) await Bun.sleep(50); // never two servers
    runtimeBack(sw); startDetached(extra()); return got;
  }
  const back = runtimeBack(sw); if (!back) return got;
  const again = await started(startDetached(extra()), tell);
  runtimeVerdict(sw, back && again === "up");
  return again;
}
/** The secrets this computer's APAD holds: hidden in whatever is shown from its log, by their value too. */
const secretValues = () => (require("./config") as typeof import("./config")).knownSecrets(W().state, W().config);
const reason = () => startReason(read(W().log), secretValues());
const inUse = () => { const l = read(W().log); return l.includes("FAIL —") && /already in use/.test(startReason(l)); };

/** D60: an old folder's personal files move into PERSONAL/ — only here (open / start), only with the
 *  launcher lock held and only when no server of this folder runs. Never stops the start: whatever could not
 *  move stays usable where it is (where()), the next start continues. */
function migrate(): void {
  try {
    const r = migrateLegacy(APAD_DIR);
    if (r.moved.length || r.aside.length || r.strays || r.pending.length) console.error(`apad: personal files → PERSONAL: moved ${r.moved.join(", ") || "nothing"}${r.aside.length ? `; kept aside ${r.aside.join(", ")}` : ""}${r.strays ? `; ${r.strays} loose settings copies` : ""}${r.pending.length ? `; in use, moved next time: ${r.pending.join(", ")}` : ""}`);
  } catch (e) { console.error(`apad: the move into the PERSONAL folder stopped (${(e as Error).message}); the files are used where they are`); }
  where.fresh(APAD_DIR);
}
/** D60: a daily APAD whose handover from the development folder was interrupted finishes it first. */
/** D60 update core: an update or undo that was cut off (no swapper runs any more) is put back before anything starts.
 *  Returns why nothing may be started now (the swap still runs: the program files may be half-way), or null. */
async function recoverUpdate(): Promise<string | null> {
  try { const r = (await import("../tools/swap")).recover(APAD_DIR); if (r.hold) return r.say; if (r.say) console.error(`apad: ${r.say}`); } catch (e) { console.error(`apad: the interrupted update could not be checked (${(e as Error).message})`); }
  return null;
}
async function finishHandover(): Promise<void> {
  const H = await import("../tools/handover");
  const h = H.readHandover(APAD_DIR);
  if (h && !h.finished) { try { if (await H.runHandover(APAD_DIR, 20000)) console.error("apad: the handover from the development folder is finished"); } catch (e) { console.error(`apad: the handover from the development folder stopped (${(e as Error).message}); it continues at the next start`); } where.fresh(APAD_DIR); }
}
/** The launcher lock (QE-15): taken, or waited for up to `ms` while another launcher holds it. */
async function takeLock(ms = limit(30000), word = ""): Promise<(() => void) | null> {
  const lock = join(W().launch, "open.lock");
  for (const t = Date.now(); ;) {
    const r = tryLock(lock, word); if (r) return r;
    if (Date.now() - t >= ms) return null;
    await Bun.sleep(100);
  }
}

async function cmdStart(a: string[]): Promise<number> {
  const r0 = await running();
  if (r0) { say(`apad: already running (pid ${r0.pid})`); return 0; }
  const bad = ensurePersonal(APAD_DIR); if (bad) { say(`apad: FAIL — ${bad}`); return 1; }
  const release = await takeLock(undefined, "start"); // it opens no browser: a double-click meanwhile does that itself
  if (!release) { const r = await running(); if (r) { say(`apad: already running (pid ${r.pid})`); return 0; } say("apad: FAIL — another APAD launcher keeps this folder busy; try again in a minute"); return 1; }
  let fg: Bun.Subprocess | null = null;
  try {
    const r = await running(); // another launcher started it while this one waited
    if (r) { say(`apad: already running (pid ${r.pid})`); return 0; }
    const tell = () => console.error("apad: still starting; this can take a minute or two on a slow computer or drive");
    const late = startUnderWay(W().launch, APAD_DIR); // an earlier start, or a restart, that is not up yet (D130)
    if (late) {
      const got = await started(late, tell);
      if (got === "slow") { say(`apad: FAIL — APAD is still starting (pid ${late.pid})`); return 1; }
      if (got === "up") { say(`apad: already running (pid ${read(join(W().state, "apad.pid")).split(/\s/)[0]})`); return 0; }
    }
    const hold = await recoverUpdate(), r2 = await running(); // the swap waited for has started the server itself
    if (r2) { say(`apad: already running (pid ${r2.pid})`); return 0; }
    if (hold) { say(`apad: ${hold}`); return 1; }
    await finishHandover(); migrate();
    const sw = switchRuntime();
    if (a[0] === "-d") {
      const got = await startOnce(() => a.slice(1), sw, tell);
      if (got === "slow") { say(`apad: FAIL — the server has not finished starting after 2 minutes; it goes on starting (log: ${rel(W().log)})`); return 1; }
      if (got === "up") { say(`apad: started in background (pid ${read(join(W().state, "apad.pid")).split(/\s/)[0]}) — open ${read(join(W().state, "url"))}`); return 0; }
      say(`apad: FAIL — server did not start; see ${rel(W().log)}`); say(shownTail(read(W().log), 5, secretValues())); return 1;
    }
    fg = Bun.spawn([BUN, MAIN, ...a], { stdio: ["inherit", "inherit", "inherit"], cwd: APAD_DIR });
  } finally { release(); } // a foreground server runs on without the lock (its pid file now answers "running")
  const p = fg!;
  const fwd = () => { try { p.kill("SIGTERM"); } catch {} };
  process.on("SIGINT", fwd); process.on("SIGTERM", fwd);
  return await p.exited;
}

/** Asks the server to end (its sessions can be resumed then), and ends it where it does not within 7 s; true = it did by itself.
 *  One that comes round in these seconds gets the time its own end takes. */
async function endServer(r: { pid: number; state: string }): Promise<boolean> {
  const { pid } = r, mark = bornMark(pid); // its number may be another program's once it has ended
  let left = 7000, took = false;
  if (WIN) void (async () => { // no SIGTERM on Windows: ask the server to stop itself (it ends its sessions cleanly)
    const u = read(join(r.state, "url")), tok = (u.match(/[?&]token=([^&]+)/) ?? [])[1];
    while (!took && left > 0 && stillRuns(pid, mark)) try { took = (await fetch(`${u.replace(/\?.*$/, "").replace(/\/$/, "")}/api/stop`, { method: "POST", headers: { "x-apad-token": decodeURIComponent(tok ?? "") }, signal: AbortSignal.timeout(limit(7000)) })).ok; } catch { await Bun.sleep(200); }
  })(); else try { process.kill(pid, "SIGTERM"); } catch {}
  for (let more = true; left > 0;) {
    if (!stillRuns(pid, mark)) return true;
    const t = performance.now(); await Bun.sleep(100); left -= Math.min(performance.now() - t, 1000);
    if (left <= 0 && more) { more = false; if (WIN ? took : (await answers(r.state, 500)) !== "silent") left = limit(10_000); } // (its address is closed first)
  }
  killTree(pid, true, mark || undefined); for (let i = 0; i < 100 && stillRuns(pid, mark); i++) await Bun.sleep(100);
  return false;
}
async function cmdStop(): Promise<number> {
  // a start or a restart under way is waited for, then stopped as any other (its sessions end cleanly)
  const late = startUnderWay(W().launch, APAD_DIR);
  if (late) try { writeFileSync(stopAsked(), `${randomUUID()}\n`, { mode: 0o600 }); } catch {}
  if (late && (await started(late, () => console.error("apad: still starting; it is stopped as soon as it has started"))) === "slow") { say(`apad: FAIL — APAD is still starting (pid ${late.pid}); stop it when it has started`); return 1; }
  const r = await running();
  if (!r) { say("apad: not running"); return 0; }
  if (await endServer(r)) { say(`apad: stopped (pid ${r.pid})`); return 0; }
  say(`apad: killed (pid ${r.pid} did not stop by itself)`); return 1;
}

async function cmdStatus(): Promise<number> {
  const r = await running();
  if (r) { say(`apad: running (pid ${r.pid}) at ${read(join(r.state, "url")).replace(/\?.*$/, "")}${(await answers(r.state, silence())) !== "yes" ? ", but it gives no answer" : ""}`); return 0; }
  say("apad: not running"); return 3;
}

// ---- double-click entry point (R10): graphical feedback only ----
/** Every box of a double-click. This launcher has done what it can by then: its lock goes first, so the next double-click
 *  is served at once, and a file of its own, `told-<process number>`, is there as long as its box is open: the Windows
 *  starter takes a launcher without one for a start under way. */
let unlock = () => {}, release = () => {};
async function box(kind: "info" | "error", title: string, text: string): Promise<void> { await shown(() => gui(kind, title, text, W().launch)); }
async function shown<T>(show: () => Promise<T>): Promise<T> {
  const mark = join(W().launch, `told-${process.pid}`); unlock();
  try { writeFileSync(mark, "", { mode: 0o600 }); } catch {}
  try { return await show(); } finally { try { rmSync(mark, { force: true }); } catch {} }
}
/** Until it answers, its program has ended, or it was silent for `ms`. Being refused is silence too (answers): one that is ending
 *  closes its address first, and its program ends soon. */
async function hears(r: { state: string }, gone: () => boolean, ms: number, over?: () => boolean): Promise<"answers" | "gone" | "silent"> {
  for (const o = { left: ms, over }; o.left > 0 && !over?.();) {
    if (gone()) return "gone";
    const a = await answers(r.state, o.left, o); if (a === "yes") return "answers";
    if (a === "none") { await Bun.sleep(200); o.left -= 200; }
  }
  return gone() ? "gone" : "silent";
}
/** The server of this folder runs and gives no answer: the user is told soon that APAD waits for it, then decides. `ended`: a new one
 *  may start. What is asked again after "Wait" is asked only while it stays silent. When it answers, the browser opens, and a
 *  question that stands there closes. */
async function standsStill(r: { pid: number; state: string }): Promise<"answers" | "ended" | "left"> {
  const mark = bornMark(r.pid), gone = () => !stillRuns(r.pid, mark), soon = silence() / 5;
  for (let ms = silence(), first = true; ; ms = 6 * silence(), first = false) {
    let h = await hears(r, gone, first ? soon : ms);
    if (h === "silent" && first) { notifyAside("APAD has not answered yet", "APAD is running and may only need more time. Your browser opens when it answers. If it does not, APAD asks you in a few seconds what to do.", join(W().launch, "open.lock")); h = await hears(r, gone, ms - soon); }
    if (h === "silent") {
      const title = "APAD does not answer", text = "APAD is running but has not answered for a while. On a slow computer it may only need more time: choose Wait, and your browser opens when it answers. Restart APAD ends its sessions; they can be resumed.";
      const said = await shown(async () => {
        let over = false; const w = process.env.APAD_GUI_LOG ? { answer: gui("question", title, text, W().launch).then((y) => (y ? "yes" as const : "no" as const)), close: () => {} } : askWindow(title, text, "Restart APAD", "Wait", true);
        const back = (async () => { let b: "answers" | "gone" | "silent" = "silent"; while (b === "silent" && !over) b = await hears(r, gone, 600_000, () => over); return b; })();
        const q = await Promise.race([w.answer, back]); over = true; if (q === "answers" || q === "gone") w.close();
        if (q === "none") await gui("info", title, "APAD is running but has not answered for a while. On a slow computer it may only need more time. If it stays so, restart the computer and double-click APAD again.", W().launch); // no way to ask here
        return q;
      });
      if (said === "none" || said === "closed") return "left";
      if (said === "answers") return "answers";
      const back = await takeLock(); if (!back) return "left"; // another double-click is at it
      unlock = release = back;
      if (said === "no") continue;
      h = gone() ? "gone" : (await answers(r.state, 1000)) === "yes" ? "answers" : "silent"; // meanwhile
    }
    if (h === "answers") return "answers";
    if (h === "gone") return "ended";
    const S = require("./stalls") as typeof import("./stalls"); if (!S.stallOf(r.state, r.pid)) S.noteFrozen(r.state, r.pid);
    if (!(await endServer(r)) && gone()) (require("./faults") as typeof import("./faults")).endedByUser(r.state, r.pid);
    return gone() ? "ended" : "left";
  }
}
/** Marks of launchers that were ended with their box open */
function clearTold(): void { try { for (const n of readdirSync(W().launch)) { const m = /^told-(\d+)$/.exec(n); if (m && (Number(m[1]) === process.pid || !alive(Number(m[1])))) rmSync(join(W().launch, n), { force: true }); } } catch {} }
async function openBrowser(state = W().state): Promise<boolean> {
  const url = read(join(state, "url"));
  if (!url) { await box("error", "APAD", "APAD is running but its address is unknown. Use Stop in the APAD menu (or restart this computer) and double-click APAD again."); return false; }
  if (!(await openUrl(url))) await box("info", "APAD is running", `APAD could not open your browser. Open this address in your browser (it signs you in): ${url}`);
  return true;
}
const tellStarting = () => notifyAside("APAD is starting", "This can take a minute or two on a slow computer or drive. Your browser opens by itself when APAD is ready.", startFile(W().launch));
async function stillStarting(): Promise<number> {
  await box("info", "APAD is still starting", "APAD has been starting for 2 minutes and is not ready yet. It is still trying. Wait a few minutes, then double-click APAD once more: your browser opens as soon as APAD is ready. If it still does not open, restart the computer and double-click APAD again."); return 1;
}
async function cmdOpen(): Promise<number> {
  const bad = ensurePersonal(APAD_DIR);
  if (bad) { await box("error", "APAD cannot start", bad); return 1; }
  const lock = join(W().launch, "open.lock");
  let got1 = tryLock(lock); const t0 = Date.now();
  for (let word: string | null; !got1; got1 = tryLock(lock)) {
    if (Date.now() - t0 > limit(30000)) return 0; // a lock that can be neither read nor taken
    if ((word = lockWord(lock)) === null) { await Bun.sleep(20); continue; } // being written, or just gone
    if (word === "") { // QE-15: another double-click is already starting APAD — that one opens the tab (same text: the Windows starter)
      (WIN ? notify : notifyAside)("APAD is starting", "APAD is already starting. Your browser opens by itself when APAD is ready; there is no need to click again.", startFile(W().launch)); return 0;
    }
    told = true; tellStarting(); // a start that opens no browser (at sign-in): waited for, then opened here
    if (!(got1 = await takeLock(startGuard() + limit(30000)))) return stillStarting();
    break;
  }
  unlock = release = got1; clearTold();
  try {
    if (stoppedSince()) return 0; // stopped while this one waited for its turn
    const r = await running(); // a server of the old program (root state/) or of this one: opened, nothing moves
    if (r) {
      const now = await standsStill(r); if (now === "left") return 1;
      if (now === "answers") return (await openBrowser(r.state)) ? 0 : 1;
    }
    const late = startUnderWay(W().launch, APAD_DIR); // an earlier start, or a restart, that is not up yet: waited for, never a second one (D130)
    if (!late) endStart(W().launch); // of a start that was cut off
    else {
      const got = await started(late, tellStarting);
      if (got !== "slow" && stoppedSince()) return 0;
      if (got === "up") return (await openBrowser()) ? 0 : 1;
      if (got === "slow") return stillStarting();
    }
    if (noexecAt(APAD_DIR)) {
      await box("error", "APAD cannot run from here", "Programs cannot run from the drive this APAD folder is on (it is mounted without permission to run programs). Copy the APAD folder onto this computer, for example into your home folder, and double-click APAD there."); return 1;
    }
    const hold = await recoverUpdate(), r2 = await running(); // the swap waited for has started the server itself
    if (r2) return (await openBrowser(r2.state)) ? 0 : 1;
    if (hold) { await box("info", "APAD is being updated", hold); return 1; }
    await finishHandover(); migrate();
    // an invalid config → the portal opens in safe mode and shows the repair path
    const sw = switchRuntime();
    const modeNow = () => Bun.spawnSync([BUN, join(APAD_DIR, "server", "doctor.ts"), "check-config"], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any).exitCode === 0 ? [] : ["--safe"];
    let got = await startOnce(modeNow, sw, tellStarting);
    if (got !== "slow" && stoppedSince()) return 0;
    if (got === "up") return (await openBrowser()) ? 0 : 1;
    let why = "";
    if (got === "ended" && inUse()) { // another program holds APAD's port: use a free one this time, and say so
      got = await started(startDetached(["--port", "0", ...modeNow()]), tellStarting);
      if (got !== "slow" && stoppedSince()) return 0;
      if (got === "up") { notify("APAD", "Another program uses APAD's usual port, so APAD started on a different one this time."); return (await openBrowser()) ? 0 : 1; }
      why = `Another program is using APAD's port and no free port could be used. (${reason()})`;
    }
    if (got === "slow") return stillStarting();
    if (!why) {
      const last = reason();
      why = last ? `APAD stopped while it was starting. It left this message:\n${last}\nDouble-click APAD again. If it stops again, restart the computer and try once more.`
        : "APAD stopped while it was starting and gave no reason. Double-click APAD again. If it stops again, restart the computer and try once more. If it still does not start, copy the whole APAD folder to another place (for example your home folder) and start it from there."; // QF-01
    }
    await box("error", "APAD could not start", why); return 1;
  } finally { release(); }
}

// ---- the runtimes (D77: the folder always carries Bun for Linux and Windows; server/runtimes.ts) ----
export { fetchBun } from "./runtimes";

/** A runtime file as a message names it: by its place in this folder, or whole when it is another checkout's (a worktree). */
const runtimeName = (bin: string) => (samePath(bin, join(RUNTIME, BUN_NAME)) ? `runtime/${BUN_NAME}` : bin);
async function cmdVendor(a: string[]): Promise<number> {
  if (a.includes("--with-claude")) { say("apad: Claude Code is no longer carried in the APAD folder (D77): a computer without it gets Anthropic's official installer on the first start."); return 2; }
  const R = await import("./runtimes");
  if (R.pinHint() && kind(APAD_DIR) === "dev") { // D126: a checkout is tested on the pinned Bun, so that one is fetched, not this one copied
    const r = await R.fetchPinned(); if ("why" in r) { say(`apad: FAIL — Bun ${R.pinned()} could not be fetched: ${r.why}`); return 1; }
    say(`apad: ${runtimeName(r.bin)} = Bun ${R.pinned()}, the version this APAD is tested on${r.fetched ? " (checksum verified)" : ""}`); return 0;
  }
  const e = await R.vendorThis(); if (e) { say(`apad: FAIL — ${e}`); return 1; }
  say(`apad: runtime/${BUN_NAME} = Bun ${Bun.version} (${Math.round(statSync(join(RUNTIME, BUN_NAME)).size / 1e6)} MB), ${OS_NAME} ${process.arch}`);
  return 0;
}

async function cmdPrepare(a: string[]): Promise<number> {
  const os = (a[0] ?? "").toLowerCase();
  if (os !== "windows" && os !== "linux") { say("usage: prepare windows|linux   (downloads Bun for that system into runtime/, checksum verified)"); return 2; }
  const err = await (await import("./runtimes")).fetchBun(os as any);
  if (err) { say(`apad: FAIL — ${err}`); return 1; }
  say(`apad: this folder now also starts on ${os === "windows" ? "Windows" : "Linux"}; each computer keeps its own sessions and sign-in link in the PERSONAL folder`);
  return 0;
}

const sub = async (file: string, a: string[]) => Bun.spawn([BUN, join(APAD_DIR, file), ...a], { stdio: ["inherit", "inherit", "inherit"] }).exited;
// D109: test runs that open ports, in the private test network where the machine needs one (Android's Linux terminal)
const testSub = async (file: string, a: string[], internet = false, bun = BUN) => Bun.spawn(quietNetArgv([bun, join(APAD_DIR, file), ...a], { internet }), { stdio: ["inherit", "inherit", "inherit"] }).exited;
/** D126: the selftest passes only on the pinned Bun (D79). In a development checkout started on another one, the pinned
 *  one is fetched first and the run goes on it; when that cannot be had the run goes on as it is and says what to do. */
async function cmdSelftest(a: string[]): Promise<number> {
  const R = await import("./runtimes"); let bun = BUN;
  if (R.pinHint() && kind(APAD_DIR) === "dev" && !a.some((x) => ["--list", "--help", "-h"].includes(x))) {
    const r = await R.fetchPinned();
    if ("why" in r) say(`apad: Bun ${R.pinned()} could not be fetched (${r.why}); ${R.pinHint()}`);
    else { bun = r.bin; say(`apad: the selftest runs on Bun ${R.pinned()}, ${r.fetched ? `fetched into ${runtimeName(r.bin)} (checksum verified)` : `from ${runtimeName(r.bin)}`}; this is ${Bun.version}`); }
  }
  return testSub("server/selftest.ts", a, false, bun);
}

const USAGE = `usage: ${WIN ? "apad.cmd" : "./apad"} <command>
  open                                           what the APAD icon runs: start if needed, open the browser (graphical messages)
  start [-d] [--port N] [--bind ADDR] [--safe]   start the portal (-d = in the background; --safe = defaults, loopback, to repair a broken config)
  stop | status                                  stop the portal (sessions become resumable) / show whether it runs
  doctor | check-config                          check dependencies / validate the settings (PERSONAL/APAD.config.md)
  config show | set <key> <value…>               redacted view / set one non-secret key (the Settings helper uses these)
  playbook status | repoint [--dry-run] | mark <run> | bump [--unchecked <commit>] | fetch
  notes init [--id ID] [--address o/n]... | sync [--local] | status   the private notes of a development checkout (agent/private/)
  notes look | move [--no-commit] | back [--no-commit]   its plan (STATUS.md, tasks/, the list of plans) into the private notes, and back; look only says what would move
  reports list | show <ref> | label <ref> <state> | close <ref> --commit <sha> | comment <ref> --text-file <file> [--yes]   problem reports on GitHub (developer command)
  agents [--project DIR] [--check]               the playbook's role profiles as agent types in .claude/agents/ (developer command)
  ci-ledger [-n N] [--workflow F] [--branch B] [--json] [--top K] [--clean]   failed checks per system over the last N hosted runs (developer command)
  ci-ledger --rerun <run id>                     save a failed hosted run's output, then rerun its failed jobs (developer command)
  hosted-first                                   GitHub's checks of this commit before it reaches main (developer command)
  testnet <command…>                             run a command in the private test network on Android's Linux terminal (developer command)
  vendor-runtime                                 this system's Bun into runtime/ (a development checkout: the pinned version; the server keeps both systems' by itself)
  prepare windows|linux                          download Bun for that system into runtime/ (checksum verified)
  runtime status|keep|remove-claude              both runtimes: what is there / fill in and update now / remove an old Claude Code copy
  update [--check | --stash]                     fast-forward a git checkout of APAD (+ playbook submodule)
  release [--dry-run] [--notes FILE] [--out DIR] publish HEAD as a GitHub release (clean, pushed, tested)
  integrate status|autostart on|off|menu on|off|repair   per-machine integration (also in the portal menu)
  selftest [-v] [--only <phase>[,<phase>…] | --failed] [--list] | uicheck [-v] [--shots DIR] | launchtest [-v] | sticktest [--keep] | ui-shot <url> <out-prefix> [--phone] | ui-tour [--out DIR] [--only desktop|phone] [--coverage] [--pictures]`;

/** D60, development checkout only: the PreToolUse hook of `.claude/settings.json` for Bash and PowerShell. A command that
 *  names the PERSONAL folder, an old folder's root `state/` or an `APAD.config.md` is blocked (exit 2, reason on
 *  stderr — Claude Code shows it to the session); everything else passes. Defence in depth next to the deny rules. */
export const GUARD_PATTERNS = [/(^|[^\w.-])PERSONAL[\\/]/, /(^|[\s'"=;&|(<>`])(\.[\\/])?state[\\/]/, /APAD\.config\.md/i];
/** `anyCase`: for PowerShell, whose paths ignore upper and lower case. */
export function guardBlocks(command: string, anyCase = false): boolean { return GUARD_PATTERNS.some((re) => (anyCase ? new RegExp(re.source, "i") : re).test(command)); }
/** D126, development checkout only: the SubagentStart hook of `.claude/settings.json` for Explore and Plan, the two
 *  built-in helpers Claude Code starts without CLAUDE.md: the same rules files go to them as context. A missing file
 *  is left out; with none, nothing is printed. */
function cmdRules(): number {
  const text = ["agent/RULES.md", "agent/private/RULES.md"].map((f) => read(join(APAD_DIR, f))).filter(Boolean).join("\n\n");
  if (text) say(JSON.stringify({ hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: text } }));
  return 0;
}
/** D126: a clone of APAD has no hooks until something sets them, so its first commit would pass unchecked. Before a
 *  `git commit` the hook sets them in every APAD checkout the command names, and in the session's own folder. */
async function hooksBeforeCommit(cmd: string, cwd: string): Promise<void> {
  if (!/\bgit\b[^\n]*\bcommit\b/.test(cmd)) return;
  const home = process.env.HOME || process.env.USERPROFILE || "";
  // a path with a space is one word when quoted or escaped; the plain split also finds one behind a `=`
  const words = (cmd.match(/(?:"[^"\n]*"|'[^'\n]*'|\\ |[^\s;&|()'"`])+/g) ?? []).map((w) => w.replace(/\\ /g, " ").replace(/["']/g, ""));
  const named = [...words.filter((w) => w.includes(" ")), ...cmd.split(/[\s;&|()'"`=]+/)].map((t) => t.replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, home)).filter(Boolean).slice(0, 200);
  const { ensureHooks } = await import("../tools/commit-gate");
  for (const d of new Set([cwd, ...named.map((t) => resolve(cwd, WIN ? t.replace(/^\/([a-z])\//i, "$1:/") : t))])) { try { if (statSync(d).isDirectory()) ensureHooks(d); } catch {} }
}
/** D126, development checkout only: the SessionStart hook: one line (at most 300 characters) that Claude Code adds to the
 *  session's context: are the guard rows on (switched on or repaired here when they are not), the rules broken most, the
 *  rules that need a mechanism; or "guards: OFF", why, and what to do. All of it: tools/session-guards.ts. */
async function cmdSession(): Promise<number> {
  let sid = "session"; try { sid = String(JSON.parse(await new Response(Bun.stdin.stream()).text())?.session_id || sid); } catch {}
  say(await (await import("../tools/session-guards")).sessionLine(APAD_DIR, sid)); return 0;
}
async function cmdGuard(): Promise<number> {
  let cmd = "", cwd = "", ps = false;
  try { const j = JSON.parse(await new Response(Bun.stdin.stream()).text()); cmd = String(j?.tool_input?.command ?? ""); cwd = String(j?.cwd || APAD_DIR); ps = j?.tool_name === "PowerShell"; }
  catch { say(JSON.stringify({ systemMessage: "guards off: the development folder's command hook could not read the call; the command was let through" })); return 0; }
  if (!guardBlocks(cmd, ps)) { try { await hooksBeforeCommit(cmd, cwd); } catch {} return 0; }
  console.error("Blocked: this command names the PERSONAL folder, the old state/ folder or APAD.config.md — they hold the owner's settings and secrets, and sessions in the development folder never touch them. Search the code with the Grep tool, or leave those files out of the command.");
  return 2;
}

export async function main(argv: string[]): Promise<number> {
  const [cmd = "", ...a] = argv;
  // D126: any command run in a development checkout sets its git hooks, `git apad` and `git selftest` where they are not set (a fresh clone has none)
  if (cmd !== "__guard" && existsSync(join(APAD_DIR, ".git"))) { try { const g = await import("../tools/commit-gate"); if (!g.hooksSet(read(join(APAD_DIR, ".git", "config")))) g.ensureHooks(APAD_DIR); } catch {} }
  switch (cmd) {
    case "open": return cmdOpen();
    case "start": return cmdStart(a);
    case "stop": return cmdStop();
    case "status": return cmdStatus();
    case "selftest": return process.env.APAD_GIT_SELFTEST && !a.length ? sub("tools/hosted-first.ts", a) : cmdSelftest(a); // D126: `git selftest`, a landing's self-test (tools/githooks/find-bun.sh)
    case "ui-shot": return testSub("tools/ui-shot.ts", a);
    case "config": return sub("server/config-cli.ts", a);
    case "copy": return sub("server/copy.ts", a);
    case "check-config": case "doctor": return sub("server/doctor.ts", [cmd, ...a]);
    case "vendor-runtime": return cmdVendor(a);
    case "prepare": return cmdPrepare(a);
    case "runtime": return sub("server/runtimes.ts", a);
    case "update": return sub("tools/update.ts", a);
    case "release": return testSub("tools/release.ts", a, true); // its real /usage check starts servers; it needs the internet
    case "integrate": return sub("server/integration.ts", a);
    case "playbook": return sub("server/playbook-cli.ts", a);
    case "notes": return sub("server/notes-cli.ts", a); // D101 private notes (developer command)
    case "reports": return testSub("tools/reports-cli.ts", a, true); // D123 g problem reports on GitHub (developer command)
    case "agents": return sub("server/agents-cli.ts", a); // D104 the playbook's roles as agent types (developer command)
    case "sticktest": await stopIfInstalled(APAD_DIR); return WIN ? sub("tools/stick-test.ts", a) : Bun.spawn(quietNetArgv(["bash", join(APAD_DIR, "tools", "stick-test.sh"), ...a]), { stdio: ["inherit", "inherit", "inherit"], env: { ...process.env, APAD_BUN: BUN } }).exited;
    case "uicheck": return testSub("tools/ui-check.ts", a);
    case "ui-tour": return testSub("tools/ui-tour.ts", a);
    case "launchtest": return testSub("tools/launch-test.ts", a);
    case "ci-ledger": return sub("tools/ci-ledger.ts", a); // the hosted runs' failure ledger (developer command)
    case "hosted-first": return sub("tools/hosted-first.ts", a); // D126: GitHub's green before main (developer command)
    case "testnet": return a.length ? Bun.spawn(quietNetArgv(a), { stdio: ["inherit", "inherit", "inherit"] }).exited : (say("usage: ./apad testnet <command…>"), 2); // D109 (developer command)
    case "__guard": return cmdGuard();
    case "__rules": return cmdRules();
    case "__session": return cmdSession();
    default: say(USAGE); return 2;
  }
}

if (import.meta.main) {
  // QC-15: a missing home is reported plainly
  if (!process.env.HOME && !process.env.USERPROFILE) { say("apad: FAIL — no home folder is set for this user (start APAD from a normal login)"); process.exit(1); }
  process.exit(await main(process.argv.slice(2)));
}
