// D125 "Port requests on this device": Android's Linux terminal only. The VM's agent service asks the phone to forward
// every port >= 1024 any program starts listening on; it learns of them from one tool it starts through the PATH:
// `stdbuf -oL /usr/sbin/tcpstates-libbpf`. A small root-owned `stdbuf`, first in that service's PATH by a drop-in, adds
// the tool's own `-L <allow-list>` to exactly that command, so the service never learns of any other port.
// Both files live under /run: a restart of the VM removes them, and APAD puts them back at its start while the user's
// setting is on. Every other machine: inert. Never a user-writable file in a path root runs.
import { closeSync, constants as fsc, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ANDROID_VM, replaceFile } from "./os";
import { limit, inTestRun, testSwitch } from "./testswitch";

const SERVICE = "linux_vm_manager";
export const WRAPPER = "/run/apad-port-filter/stdbuf", DROPIN = `/run/systemd/system/${SERVICE}.service.d/apad-port-filter.conf`;
const DIRS = ["/run/apad-port-filter", `/run/systemd/system/${SERVICE}.service.d`];
const TOOL = "/usr/sbin/tcpstates-libbpf", STDBUF = "/usr/bin/stdbuf";
const MAX_PORTS = 32;

/** What the system looks like from here: the real one, or a test's stand-in folder (files, /proc, sudo). */
export interface World { android: boolean; root: string; sudo: string[]; uid: number; waitMs: number; stepMs: number }
export function world(): World {
  const real = { root: "", sudo: ["/usr/bin/sudo"], uid: 0, waitMs: 15000, stepMs: 500 };
  // a test run never touches this machine's service: only a stand-in named by the test counts
  if (inTestRun()) { const t = testSwitch("APAD_TEST_PORT_FILTER"); return t && process.getuid ? { android: true, root: t, sudo: [join(t, "bin", "sudo")], uid: process.getuid(), waitMs: 1500, stepMs: 50 } : { ...real, android: false }; }
  return { ...real, android: ANDROID_VM && !process.env.APAD_QUIET_NET };
}

/** A port as a number or plain digits, 1-65535; anything else is null (refused, never repaired). */
export function parsePort(x: unknown): number | null {
  const n = typeof x === "number" ? x : typeof x === "string" && /^[0-9]{1,5}$/.test(x) ? Number(x) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}
/** The allow-list as the tool takes it ("7717,8000"): sorted, each port once. Throws on anything that is not a port. */
export function allowList(ports: unknown[]): string {
  const l = ports.map((x) => { const n = parsePort(x); if (n === null) throw new Error(`not a port number: ${JSON.stringify(x)} (1 to 65535, digits only)`); return n; });
  if (!l.length) throw new Error("the list of allowed ports is empty");
  const u = [...new Set(l)].sort((a, b) => a - b);
  if (u.length > MAX_PORTS) throw new Error(`at most ${MAX_PORTS} ports can be allowed`);
  return u.join(",");
}
export const wrapperText = (list: string) => `#!/bin/sh
# Written by APAD (Port requests on this device); gone after a restart of this machine.
# The agent's port watcher gets its own filter option; every other call goes to the real program unchanged.
if [ "$#" -eq 2 ] && [ "$1" = "-oL" ] && [ "$2" = "${TOOL}" ]; then
  exec ${STDBUF} -oL ${TOOL} -L ${list}
fi
exec ${STDBUF} "$@"
`;
export const DROPIN_TEXT = `# Written by APAD (Port requests on this device); gone after a restart of this machine.
[Service]
Environment="PATH=/run/apad-port-filter:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin"
`;

const rd = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return null; } };
/** The service's port watcher as it runs now, read without root: its pid and its -L list ("" = none); null = not running. */
function watcher(w: World): { pid: string; list: string } | null {
  let pids: string[] = []; try { pids = readdirSync(`${w.root}/proc`).filter((n) => /^\d+$/.test(n)); } catch {}
  for (const pid of pids) {
    const argv = (rd(`${w.root}/proc/${pid}/cmdline`) ?? "").split("\0");
    if (argv[0] !== TOOL || !(rd(`${w.root}/proc/${pid}/cgroup`) ?? "").trim().endsWith(`/${SERVICE}.service`)) continue;
    const i = argv.indexOf("-L"); return { pid, list: i > 0 ? argv[i + 1] ?? "" : "" };
  }
  return null;
}
/** Ports >= 1024 something listens on here, outside `list` (the service reports every port already open when it starts):
 *  port -> its socket's inode. */
function othersOpen(w: World, list: string): Map<number, string> {
  const allow = new Set(list.split(",").map(Number)), out = new Map<number, string>();
  for (const f of ["tcp", "tcp6"]) for (const l of (rd(`${w.root}/proc/net/${f}`) ?? "").split("\n").slice(1)) {
    const c = l.trim().split(/\s+/); if (c[3] !== "0A") continue;
    const p = parseInt(c[1].split(":")[1], 16); if (p >= 1024 && !allow.has(p)) out.set(p, c[9] ?? "");
  }
  return out;
}
/** The names of the programs that hold these sockets, as far as this user may see them (another user's stay unknown). */
function programs(w: World, inodes: string[]): string[] {
  const want = new Set(inodes.filter((x) => /^[1-9]\d*$/.test(x)).map((x) => `socket:[${x}]`)), out = new Set<string>();
  let pids: string[] = []; if (want.size) try { pids = readdirSync(`${w.root}/proc`).filter((n) => /^\d+$/.test(n)); } catch {}
  for (const pid of pids) { let fds: string[] = []; try { fds = readdirSync(`${w.root}/proc/${pid}/fd`); } catch { continue; }
    if (fds.some((n) => { try { return want.has(readlinkSync(`${w.root}/proc/${pid}/fd/${n}`)); } catch { return false; } })) { const n = (rd(`${w.root}/proc/${pid}/comm`) ?? "").replace(/[^\x20-\x7e]/g, "").trim(); if (n) out.add(n); } }
  return [...out].sort();
}
const bootId = (w: World) => (rd(`${w.root}/proc/sys/kernel/random/boot_id`) ?? "").trim();

export type Seen = "unavailable" | "off" | "on" | "ineffective" | "differs";
/** What is in effect now, readable by any user: the watcher's own command line decides, never a file or a record. */
export function status(ports: unknown[], w = world()): Seen {
  if (!w.android) return "unavailable";
  const t = watcher(w);
  if (t?.list) return t.list === allowList(ports) ? "on" : "differs";
  return rd(w.root + DROPIN) !== null ? "ineffective" : "off";
}

/** One root command, without a password prompt; its input (a file's text) goes through stdin, never through a file. */
async function root(w: World, argv: string[], input = ""): Promise<boolean> {
  try {
    const p = Bun.spawn([...w.sudo, "-n", ...argv], { stdin: new TextEncoder().encode(input), stdout: "ignore", stderr: "ignore", timeout: limit(30000), windowsHide: true });
    return (await p.exited) === 0;
  } catch { return false; }
}
export const adminOk = (w = world()) => root(w, ["/usr/bin/true"]);
const ctl = (w: World, ...a: string[]) => root(w, ["/usr/bin/systemctl", ...a]);
/** Written as meant: a plain file of root's with this text and mode, in folders only root can write. */
function verified(w: World, path: string, text: string, mode: number): boolean {
  try {
    const f = lstatSync(w.root + path), d = lstatSync(w.root + path.replace(/\/[^/]+$/, ""));
    return f.isFile() && f.uid === w.uid && (f.mode & 0o7777) === mode && d.isDirectory() && d.uid === w.uid && !(d.mode & 0o022) && rd(w.root + path) === text;
  } catch { return false; }
}
/** Waits, within the bound, for the service to run with a watcher whose list is `list`, the same one twice in a row. */
async function settled(w: World, list: string): Promise<boolean> {
  let last = "";
  for (let i = 0; i < w.waitMs / w.stepMs; i++) { // counted in steps: a machine that froze meanwhile loses one step, not the wait
    await Bun.sleep(w.stepMs);
    const t = watcher(w), now = t && t.list === list ? t.pid : "";
    if (now && now === last && await ctl(w, "is-active", "--quiet", SERVICE)) return true;
    last = now;
  }
  return false;
}
/** Nothing of the filter is left: both files are gone and the service runs its watcher unfiltered. */
const undone = (w: World) => ![WRAPPER, DROPIN].some((f) => lstatSync(w.root + f, { throwIfNoEntry: false })) && watcher(w)?.list === "";
async function restartTo(w: World, list: string): Promise<boolean> { return await ctl(w, "restart", SERVICE) && await settled(w, list); }

/** ineffective = taken back completely; stuck = it did not work and something of it is left */
export type Outcome = "on" | "waiting" | "needs-admin" | "ineffective" | "stuck";
/** Puts the filter in place. `mark` writes down the step that comes next, before it is made: "files" (nothing placed
 *  yet; when it cannot be written, nothing is done), "restart", "undo". From the first file on there is one way out
 *  besides "on": everything is taken back here and now, whatever failed or threw, so the phone never loses the portal. */
export async function apply(ports: unknown[], w = world(), mark: (at: "files" | "restart" | "undo") => void = () => {}): Promise<Outcome> {
  const list = allowList(ports);
  if (status(ports, w) === "on") return "on";
  if (othersOpen(w, list).size) { // tried again later; files a cut-off switch left without effect do not stay meanwhile
    return status(ports, w) === "ineffective" && !(await remove(w)) ? "stuck" : "waiting"; }
  if (!(await adminOk(w))) return "needs-admin";
  const own = ["-o", "root", "-g", "root"];
  const put = async (path: string, text: string, mode: string) => await root(w, ["/usr/bin/install", ...own, "-m", mode, "/dev/stdin", w.root + path], text) && verified(w, path, text, parseInt(mode, 8));
  mark("files"); let restarted = false;
  try {
    if (await root(w, ["/usr/bin/install", "-d", ...own, "-m", "0755", ...DIRS.map((d) => w.root + d)])
      && await put(WRAPPER, wrapperText(list), "0755") && await put(DROPIN, DROPIN_TEXT, "0644") && await ctl(w, "daemon-reload")) {
      mark("restart"); restarted = true;
      if (await restartTo(w, list)) return "on";
    }
  } catch {} // told by `mark`
  try { mark("undo"); } catch {} // the undo is made even when it cannot be written down
  return await remove(w, restarted) ? "ineffective" : "stuck";
}
/** Takes both files away; restarts the service unless its watcher runs unfiltered already (`restart`: always). false = not undone. */
export async function remove(w = world(), restart = false): Promise<boolean> {
  if (!w.android) return true;
  if (!(await root(w, ["/usr/bin/rm", "-f", "--", w.root + WRAPPER, w.root + DROPIN]))) return undone(w); // refused: fine only when there was nothing to take away
  for (const d of DIRS) await root(w, ["/usr/bin/rmdir", "--", w.root + d]); // only when empty
  await ctl(w, "daemon-reload");
  if (!restart && watcher(w)?.list === "") return true;
  await ctl(w, "reset-failed", SERVICE); // one that ended several times in a row refuses a start otherwise
  return restartTo(w, "");
}

// ---- one server at a time: the old one of a restart works on while the new one starts, and two copies of APAD share the
// service. The kernel's own file lock: free again the moment its holder ends, however it ends. ----
let flock: ((fd: number, op: number) => number) | null | undefined;
/** The lock, or null when another server holds it. Without a lock to be had here at all, work goes on without one. */
function take(w: World): (() => void) | null {
  if (!w.android) return () => {};
  if (flock === undefined) try { flock = (require("bun:ffi") as any).dlopen("libc.so.6", { flock: { args: ["i32", "i32"], returns: "i32" } }).symbols.flock; } catch { flock = null; }
  if (!flock) return () => {};
  let fd: number; try { fd = openSync(w.root ? join(w.root, "lock") : `/tmp/apad-port-filter-${process.getuid?.() ?? 0}.lock`, fsc.O_CREAT | fsc.O_RDWR | fsc.O_NOFOLLOW, 0o600); } catch { return () => {}; }
  if (flock(fd, 2 | 4) !== 0) { closeSync(fd); return null; } // LOCK_EX | LOCK_NB
  return () => { try { closeSync(fd); } catch {} };
}

// ---- the setting, the server's side: one per server, the record in the state folder (this computer's own) ----
/** on = the user's setting; exposed = ports opened on purpose; tried = the restart made in this boot; failed = it did not
 *  work; left = the boot in which taking it back failed (a restart of the machine clears what was left);
 *  step = the switch under way, written down before each step: what a new server has to finish. do: on | off (the
 *  user's) | undo (of a switch on that failed). at: asked (nothing done) | files (being placed) | restart (asked of the
 *  service). from: the watcher's process when the step was written. No step = nothing under way. */
interface Step { do: "on" | "off" | "undo"; at: "asked" | "files" | "restart"; boot: string; t: number; from?: string }
interface Rec { on: boolean; exposed: number[]; tried?: { boot: string; list: string }; failed?: boolean; left?: string; step?: Step }
export type State = Seen | "waiting" | "working" | "needs-admin" | "stuck";
/** Android's own words (the Terminal app's texts), so the user finds the same on the screen */
export const ANDROID_ASKS = "Terminal is requesting to open a new port";
/** The last way out, numbered on the card after what to try first */
export const RESTART = "close Android's Terminal (“Close” on its “Terminal is running” notification), then open the Terminal app again. This ends APAD and every session running in it.";
export const STUCK = {
  on: "Stopping the questions did not work, and APAD could not put everything back.",
  off: "Allowing the questions again did not work completely.",
  live: "The questions had stopped, but Android asks about every program again.",
};
export const STUCK_STEPS = ["Press “Try again”. It puts everything back as it was before, and this card then says Off.", `If this message stays, or this page no longer opens: ${RESTART}`];
/** what the card says in each state: what is so now, then what to do about it. No word the user does not meet elsewhere. */
export const SENTENCE: Record<State, string> = {
  unavailable: "Not needed here: this device does not ask these questions.",
  off: `Android asks “${ANDROID_ASKS}” each time a program on this device opens one. This stops those questions, except for APAD's own page.`,
  on: "Android asks only about APAD's page.",
  working: "This page loses its connection for about 10 seconds and comes back by itself. The result then shows here. Still nothing after a minute? Reload this page.",
  waiting: "Nothing to do: APAD waits until another program on this device has ended, and then finishes by itself. It looks again every 30 seconds. This page then loses its connection for about 10 seconds.",
  "needs-admin": "This device wants an administrator password for this, and APAD cannot give one. Android keeps asking about every program. There is nothing to do here: it becomes possible only if the device stops wanting that password.",
  ineffective: "It did not work on this device, and APAD put everything back. Android asks about every program, as before. Trying again is safe, but may end the same way.",
  stuck: STUCK.on,
  differs: "The questions have stopped for another APAD page, not for this one. That page belongs to another copy of APAD on this device, or to this copy with its earlier settings. “Switch to this APAD” makes it this page instead, and is safe to press.",
};
/** the one thing besides APAD's page Android may be let ask about, explained once on the card that names it */
export const OPENED = "A port opened on purpose is one that was let through to your browser, for example for a web server on this device.";
/** "on" with ports opened on purpose besides APAD's own */
export const ON_WITH_OPENED = `Android asks only about APAD's page and the ports opened on purpose. ${OPENED}`;
/** "waiting" with what is known now: the programs' names, or that none is left; `live` = whose earlier list is in effect meanwhile: this APAD's (its ports opened on purpose change) or another's */
export function waitingText(names: string[], open: boolean, live: "" | "own" | "other" = ""): string {
  const shown = names.slice(0, 3).map((n) => `“${n}”`), more = names.length - shown.length, all = more > 0 ? [...shown, `${more} more`] : shown;
  const who = all.length ? `${all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)} have` : `${all[0]} has`} ended` : "another program on this device has ended";
  return (live === "own" ? "The questions have stopped, and a change to the ports opened on purpose is still to come. " : live ? "The questions have stopped for another APAD page, not yet for this one. " : "") + (!open ? SENTENCE.waiting.replace(/^.*?30 seconds\./, "Nothing to do: the other program has ended, and APAD finishes this within 30 seconds.") : SENTENCE.waiting.replace("another program on this device has ended", who));
}
/** In words, what of a record could not be used: how many, why, what follows; `detail` = which. */
export function leftOut(over: number[], bad: number): { note: string; detail: string } {
  const n = over.length + bad, MAX = MAX_PORTS - 1; if (!n) return { note: "", detail: "" };
  const why = [...(over.length ? [`only ${MAX} fit`] : []), ...(bad ? [`APAD could not read ${bad === n ? (n === 1 ? "it" : "them") : "some of them"}`] : [])].join(" and ");
  return { note: `${n === 1 ? "1 port" : `${n} ports`} opened on purpose ${n === 1 ? "was" : "were"} left out: ${why}. Android asks about ${n === 1 ? "it" : "them"} again. There is nothing to do.`,
    detail: [...(over.length ? [`${over.length === 1 ? "Port" : "Ports"} ${over.slice(0, 100).join(", ")}${over.length > 100 ? ` and ${over.length - 100} more` : ""}`] : []), ...(bad ? [bad === 1 ? "1 that is not a port number" : `${bad} that are not port numbers`] : [])].join("; ") + "." };
}
export const UNREADABLE = "APAD could not read whether this was on, so it counts as off. Stopping the questions is safe. Ports opened on purpose are closed again: Android asks about them.";
/** The record as it can be used, and in words what of it cannot (a file changed by hand): never a reason to fail. */
function readRec(file: string): { rec: Rec; note: string; detail: string; unreadable?: boolean } {
  const none: Rec = { on: false, exposed: [] }, text = rd(file);
  if (text === null && !lstatSync(file, { throwIfNoEntry: false })) return { rec: none, note: "", detail: "" };
  let r: any = null; try { r = JSON.parse(text ?? ""); } catch {}
  if (!r || typeof r !== "object" || Array.isArray(r)) return { rec: none, note: UNREADABLE, detail: "", unreadable: true };
  const raw: unknown[] = Array.isArray(r.exposed) ? r.exposed : r.exposed === undefined ? [] : [r.exposed];
  const good = [...new Set(raw.map(parsePort).filter((p) => p !== null))], exposed = good.slice(0, MAX_PORTS - 1), over = good.slice(MAX_PORTS - 1), bad = raw.filter((x) => parsePort(x) === null).length;
  return { rec: { on: r.on === true, exposed, ...(r.tried?.boot ? { tried: r.tried } : {}), ...(r.failed === true ? { failed: true } : {}), ...(typeof r.left === "string" ? { left: r.left } : {}), ...(step(r.step) ? { step: r.step } : {}) },
    ...leftOut(over, bad) };
}
const loadRec = (file: string) => readRec(file).rec;
const step = (s: any): s is Step => !!s && ["on", "off", "undo"].includes(s.do) && ["asked", "files", "restart"].includes(s.at) && typeof s.boot === "string";
function saveRec(file: string, r: Rec): void {
  const text = JSON.stringify(r) + "\n"; if (rd(file) === text) return;
  try { writeFileSync(file + ".tmp", text, { mode: 0o600 }); replaceFile(file + ".tmp", file); }
  catch (e) { throw new Error(`APAD could not save this setting (is the disk full?), so nothing was changed. [${(e as any)?.code ?? "error"}]`); }
}
/** The exposed ports with `port` added or taken out, and in words what of the record was left out by it. A record that
 *  cannot be read is not written over: what the user had in it would be gone without a word. */
export function setExposed(file: string, port: number, on: boolean): { exposed: number[]; left: string } {
  const { rec: r, detail, unreadable } = readRec(file), l = r.exposed.filter((p) => p !== port);
  if (unreadable) throw new Error(`the saved setting (${basename(file)}) cannot be read, so nothing was changed; a press of the card's button (APAD menu → This computer) starts it anew`);
  if (on) { if (l.length >= MAX_PORTS - 1) throw new Error(`at most ${MAX_PORTS} ports can be allowed, APAD's own included`); l.push(port); }
  r.exposed = l.sort((a, b) => a - b); saveRec(file, r); return { exposed: r.exposed, left: detail };
}

export class PortFilter {
  private busy: Promise<void> | null = null; private waiting = false; private admin: boolean | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** `own`: the port this portal listens on; `delayMs`: the answer reaches the page before its connection is cut */
  constructor(private file: string, private own: () => number, private log: (t: string) => void, private w = world(), private retryMs = 30000, private delayMs = 400) {}
  private note = ""; private detail = ""; // what was left out of a record someone changed: kept when APAD writes the record anew, until the next click
  private rec(): Rec {
    const { rec, note, detail } = readRec(this.file);
    if (note && note + detail !== this.note + this.detail) { this.note = note; this.detail = detail; this.log(`apad: port requests on this device: ${note}${detail ? ` (${detail})` : ""}`); }
    return rec;
  }
  private ports() { return [this.own(), ...this.rec().exposed]; }
  /** this machine asks these questions (the page shows the card while its state is still being read) */
  get applies() { return this.w.android; }
  private sentence(state: State, ports: number[]): string {
    if (state === "on" && ports.length > 1) return ON_WITH_OPENED;
    if (state === "waiting") { const o = othersOpen(this.w, allowList(ports)), now = watcher(this.w)?.list; return waitingText(programs(this.w, [...o.values()]), o.size > 0, !now ? "" : now.split(",").includes(String(this.own())) ? "own" : "other"); }
    if (state === "stuck") { const r = this.rec(); return r.failed ? STUCK.on : r.on ? STUCK.live : STUCK.off; }
    return SENTENCE[state];
  }
  /** `cut`: a press cuts the page's connection now (while waiting only when an earlier filter is in effect) */
  async view(): Promise<{ state: State; ports: number[]; sentence: string; steps?: string[]; cut?: boolean; note?: string; detail?: string }> {
    const ports = this.ports(), seen = status(ports, this.w);
    const out = (state: State) => ({ state, ports, sentence: this.sentence(state, ports), ...(state === "stuck" ? { steps: STUCK_STEPS } : {}), ...(state === "waiting" ? { cut: seen !== "off" } : {}),
      ...(this.note && state !== "unavailable" ? { note: state === "on" && ports.length > 1 || !this.detail ? this.note : `${this.note} ${OPENED}`, ...(this.detail ? { detail: this.detail } : {}) } : {}) });
    if (seen === "unavailable") return out(seen);
    if (this.busy || this.rec().step && this.elsewhere()) return out("working");
    if (this.waiting && this.rec().on) return out("waiting"); // off in the record meanwhile: nothing will finish it
    if (seen === "ineffective" || this.rec().left === bootId(this.w) && !undone(this.w)) return out("stuck"); // files there without effect, or an undo that failed
    if (seen !== "off") return out(seen);
    if (!this.admin) this.admin = await adminOk(this.w); // a yes is kept; after a no the card has no button, so each look asks again
    if (this.busy) return out("working"); // pressed while that was asked
    return out(!this.admin ? "needs-admin" : this.rec().failed ? "ineffective" : "off");
  }
  private elsewhere() { const free = take(this.w); free?.(); return !free; }
  /** One job at a time, here and over all servers: `free` = the lock when it is taken already, else it is waited for. */
  private run(job: () => Promise<void>, free?: () => void) {
    this.busy = (async () => {
      while (!free) { free = take(this.w) ?? undefined; if (!free) await Bun.sleep(this.w.stepMs); }
      try { await job(); }
      catch (e) { this.log(`apad: port requests: ${(e as Error).message}`); if (this.waiting) this.again(); }
      finally { this.busy = null; free(); }
    })();
    return this.busy;
  }
  /** Waiting goes on: another look later, or, once the setting is off, the end of it. */
  private again() {
    if (this.timer) clearTimeout(this.timer); this.timer = null;
    this.waiting = this.rec().on; if (!this.waiting) return;
    this.timer = setTimeout(() => { if (this.busy) return; if (this.rec().on) void this.run(() => this.applyNow()); else this.waiting = false; }, this.retryMs); (this.timer as any).unref?.();
  }
  private save(more: Partial<Rec>) { saveRec(this.file, { ...this.rec(), ...more }); }
  private step(what: Step["do"], at: Step["at"]): Step { return { do: what, at, boot: bootId(this.w), t: Date.now(), from: watcher(this.w)?.pid ?? "" }; }
  private async applyNow() {
    if (this.timer) clearTimeout(this.timer); this.timer = null;
    const ports = this.ports(), r = await apply(ports, this.w, (at) => {
      try {
        if (at === "undo") this.save({ step: this.step("undo", "asked") });
        else this.save({ step: this.step("on", at), ...(at === "restart" ? { tried: { boot: bootId(this.w), list: allowList(ports) } } : {}) });
      } catch (e) { this.log(`apad: port requests: ${(e as Error).message}`); throw e; }
    });
    this.admin = r === "needs-admin" ? false : r === "waiting" ? this.admin : true;
    if (r === "waiting" && !this.waiting || r !== "waiting") this.log(`apad: port requests on this device: ${r}`);
    this.waiting = r === "waiting"; if (this.waiting) this.again();
    this.ended(r);
  }
  /** The end of a switch on, written at once: no step left. No second try by itself: the setting goes off until the user turns it on again. */
  private ended(r: Outcome) {
    const bad = r === "ineffective" || r === "stuck";
    this.save({ step: undefined, failed: bad || undefined, ...(bad ? { on: false } : {}), ...(bad || r === "on" ? { left: r === "stuck" ? bootId(this.w) : undefined } : {}) });
  }
  /** Takes the filter away, the user's "off" or the undo of a failed switch; `resumed`: a server before this one began it. */
  private async finish(what: "off" | "undo", resumed = false) {
    if (this.timer) clearTimeout(this.timer); this.timer = null; this.waiting = false;
    const nothing = !resumed && status(this.ports(), this.w) === "off" && this.rec().left === undefined;
    // the service may still be coming up from the restart that server asked for: its own time first, then a judgement
    const ok = nothing || resumed && !watcher(this.w) && status(this.ports(), this.w) === "off" && await settled(this.w, "") || resumed && undone(this.w) || await remove(this.w);
    this.save({ step: undefined, on: false, failed: what === "undo" || undefined, left: ok ? undefined : bootId(this.w) });
    if (!ok || what === "undo") this.log(`apad: port requests on this device: ${what === "undo" ? (ok ? "ineffective" : "stuck") : "could not be turned off"}`);
  }
  /** At the server's start: a switch that was cut off is finished, judged only after the service had its time; else, with
   *  the setting on, nothing when it is in effect already or was tried in this boot. */
  start(): Promise<void> {
    const r = this.rec(); if (!this.w.android || !r.on && !r.step || !r.step && status(this.ports(), this.w) === "on") return Promise.resolve();
    return this.run(() => this.resume());
  }
  /** A whole filter with a list that is not this APAD's, started after the step was written: another copy's, put there since. */
  private replaced(r: Rec): boolean {
    const t = watcher(this.w); if (!t?.list || t.pid === r.step?.from) return false; // the same watcher as before: what this switch found there
    return t.list !== r.tried?.list && t.list !== allowList(this.ports()) && rd(this.w.root + WRAPPER) === wrapperText(t.list);
  }
  private async resume() {
    const r = this.rec(), boot = bootId(this.w), s = r.step, list = allowList(this.ports()); // read now: the server before may have ended its work meanwhile
    if (s) this.log(`apad: port requests on this device: a switch (${s.do}) was cut off at "${s.at}"${s.boot === boot ? "" : " before this machine restarted"}; finishing it`);
    const tried = r.tried?.boot === boot ? r.tried.list : null, restarted = s?.at === "restart" && s.boot === boot && tried;
    const came = restarted && await settled(this.w, tried); // its own time first, then a judgement
    if (s && s.boot === boot && this.replaced(r)) { // the user's later choice, made in the other copy: left as it is, and not tried again in this boot
      this.log("apad: port requests on this device: another copy of APAD has switched since; left as it is");
      return this.save({ step: undefined, ...(s.do === "on" ? { tried: { boot, list } } : { on: false, failed: s.do === "undo" || undefined, left: undefined }) }); }
    if (s && s.do !== "on") { if (s.boot === boot) return this.finish(s.do, true); return this.save({ step: undefined, on: false, failed: s.do === "undo" || undefined, left: undefined }); } // the restart took everything away
    if (!r.on) { if (s) this.save({ step: undefined }); return; }
    if (restarted) {
      if (!came && watcher(this.w)?.pid !== s.from) return this.finish("undo", true); // it did restart, and without the filter; the same watcher as before: never restarted
    } else if (!s && tried === list) {
      const seen = status(this.ports(), this.w); if (seen !== "ineffective" || await settled(this.w, list)) return; // off, differs: changed since, by someone; left as it is
      return this.finish("undo", true);
    }
    return this.applyNow(); // in effect by now: only written down
  }
  /** The user's click. The work starts after the answer is out; false = the last one is still running, here or in another server. */
  set(on: boolean): boolean {
    const free = this.busy ? null : take(this.w); if (!free) return false;
    try { this.save({ on, tried: undefined, failed: undefined, step: this.step(on ? "on" : "off", "asked") }); } catch (e) { free(); throw e; }
    this.note = this.detail = "";
    void this.run(async () => { await Bun.sleep(this.delayMs); await (on ? this.applyNow() : this.finish("off")); }, free);
    return true;
  }
  /** Developer command `./apad expose|unexpose <port>`: the list, and at once in effect while the filter is on. */
  expose(port: number, on: boolean): boolean {
    const free = this.busy ? null : take(this.w); if (!free) return false;
    try { this.rec(); setExposed(this.file, port, on); } catch (e) { free(); throw e; } // rec(): what a record someone changed loses here is still said
    if (this.rec().on) void this.run(async () => { await Bun.sleep(this.delayMs); await this.applyNow(); }, free); else free();
    return true;
  }
  /** Until the work under way is done (tests). */
  async idle() { while (this.busy) await this.busy; }
}
