// D125 "Port requests on this device": Android's Linux terminal only. The VM's agent service asks the phone to forward
// every port >= 1024 any program starts listening on; it learns of them from one tool it starts through the PATH:
// `stdbuf -oL /usr/sbin/tcpstates-libbpf`. A small root-owned `stdbuf`, first in that service's PATH by a drop-in, adds
// the tool's own `-L <allow-list>` to exactly that command, so the service never learns of any other port.
// Both files live under /run: a restart of the VM removes them, and APAD puts them back at its start while the user's
// setting is on. Every other machine: inert. Never a user-writable file in a path root runs.
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANDROID_VM, replaceFile } from "./os";
import { inTestRun, testSwitch } from "./testswitch";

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
/** Ports >= 1024 something listens on here, outside `list` (the service reports every port already open when it starts). */
function othersOpen(w: World, list: string): number[] {
  const allow = new Set(list.split(",").map(Number)), out = new Set<number>();
  for (const f of ["tcp", "tcp6"]) for (const l of (rd(`${w.root}/proc/net/${f}`) ?? "").split("\n").slice(1)) {
    const c = l.trim().split(/\s+/); if (c[3] !== "0A") continue;
    const p = parseInt(c[1].split(":")[1], 16); if (p >= 1024 && !allow.has(p)) out.add(p);
  }
  return [...out].sort((a, b) => a - b);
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
    const p = Bun.spawn([...w.sudo, "-n", ...argv], { stdin: new TextEncoder().encode(input), stdout: "ignore", stderr: "ignore", timeout: 30000, windowsHide: true });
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
/** Puts the filter in place. `beforeRestart` runs right before the service restarts (the caller's record of it). A
 *  service that does not come back filtered gets its old self back here and now: the phone never loses the portal. */
export async function apply(ports: unknown[], w = world(), beforeRestart = () => {}): Promise<Outcome> {
  const list = allowList(ports);
  if (status(ports, w) === "on") return "on";
  if (othersOpen(w, list).length) return "waiting"; // nothing written yet; tried again later
  if (!(await adminOk(w))) return "needs-admin";
  const own = ["-o", "root", "-g", "root"];
  const put = async (path: string, text: string, mode: string) => await root(w, ["/usr/bin/install", ...own, "-m", mode, "/dev/stdin", w.root + path], text) && verified(w, path, text, parseInt(mode, 8));
  if (await root(w, ["/usr/bin/install", "-d", ...own, "-m", "0755", ...DIRS.map((d) => w.root + d)])
    && await put(WRAPPER, wrapperText(list), "0755") && await put(DROPIN, DROPIN_TEXT, "0644") && await ctl(w, "daemon-reload")) {
    beforeRestart();
    if (await restartTo(w, list)) return "on";
    return await remove(w, true) ? "ineffective" : "stuck";
  }
  return await remove(w) ? "ineffective" : "stuck";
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

// ---- the setting, the server's side: one per server, the record in the state folder (this computer's own) ----
/** on = the user's setting; exposed = ports opened on purpose; tried = the restart made in this boot; failed = it did not
 *  work; left = the boot in which taking it back failed (a restart of the machine clears what was left) */
interface Rec { on: boolean; exposed: number[]; tried?: { boot: string; list: string }; failed?: boolean; left?: string }
export type State = Seen | "waiting" | "working" | "needs-admin" | "stuck";
/** what the card says in each state */
export const SENTENCE: Record<State, string> = {
  unavailable: "Not needed here: this device does not ask about ports.",
  off: "Off: Android asks about every program on this device that opens a port.",
  on: "On: Android asks only about APAD's page.",
  working: "Switching… this page may disconnect for a few seconds.",
  waiting: "Almost on: another program on this device has a port open. APAD finishes this by itself once that program has ended.",
  "needs-admin": "Not possible here: this device wants an administrator password for it. Android keeps asking about every program.",
  ineffective: "It did not work on this device, so APAD put everything back. Android keeps asking about every program.",
  stuck: "Something went wrong, and APAD's change is not completely undone. Until it is, Android may ask about every program, and this page may not open in your browser next time. Press “Turn off” to try the undo again. If this message stays, restart this device: that clears what is left.",
  differs: "On, but for another list of programs than this APAD's, so this page may not open in your browser next time.",
};
/** The record as it can be used, and in words what of it cannot (a file changed by hand): never a reason to fail. */
function readRec(file: string): { rec: Rec; note: string } {
  const none: Rec = { on: false, exposed: [] }, text = rd(file);
  if (text === null && !lstatSync(file, { throwIfNoEntry: false })) return { rec: none, note: "" };
  let r: any = null; try { r = JSON.parse(text ?? ""); } catch {}
  if (!r || typeof r !== "object" || Array.isArray(r)) return { rec: none, note: "APAD's record of this setting could not be read, so it was left out: the setting counts as off, with no port opened on purpose." };
  const raw: unknown[] = Array.isArray(r.exposed) ? r.exposed : r.exposed === undefined ? [] : [r.exposed];
  const good = [...new Set(raw.map(parsePort).filter((p) => p !== null))], exposed = good.slice(0, MAX_PORTS - 1), over = good.slice(MAX_PORTS - 1), bad = raw.filter((x) => parsePort(x) === null).length;
  const out = [...(over.length ? [`${over.length === 1 ? "port" : "ports"} ${over.slice(0, 5).join(", ")}${over.length > 5 ? ` and ${over.length - 5} more` : ""} (at most ${MAX_PORTS} fit, APAD's own included)`] : []), ...(bad ? [bad === 1 ? "1 entry that is not a port number" : `${bad} entries that are not port numbers`] : [])];
  return { rec: { on: r.on === true, exposed, ...(r.tried?.boot ? { tried: r.tried } : {}), ...(r.failed === true ? { failed: true } : {}), ...(typeof r.left === "string" ? { left: r.left } : {}) },
    note: out.length ? `Left out of the ports opened on purpose: ${out.join(", and ")}.` : "" };
}
/** "on" with ports opened on purpose besides APAD's own */
export const ON_WITH_OPENED = "On: Android asks only about APAD's page and what was opened on purpose.";
const loadRec = (file: string) => readRec(file).rec;
const saveRec = (file: string, r: Rec) => { writeFileSync(file + ".tmp", JSON.stringify(r) + "\n", { mode: 0o600 }); replaceFile(file + ".tmp", file); };
/** The exposed ports with `port` added or taken out. */
export function setExposed(file: string, port: number, on: boolean): number[] {
  const r = loadRec(file), l = r.exposed.filter((p) => p !== port);
  if (on) { if (l.length >= MAX_PORTS - 1) throw new Error(`at most ${MAX_PORTS} ports can be allowed, APAD's own included`); l.push(port); }
  r.exposed = l.sort((a, b) => a - b); saveRec(file, r); return r.exposed;
}

export class PortFilter {
  private busy: Promise<void> | null = null; private waiting = false; private admin: boolean | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** `own`: the port this portal listens on; `delayMs`: the answer reaches the page before its connection is cut */
  constructor(private file: string, private own: () => number, private log: (t: string) => void, private w = world(), private retryMs = 30000, private delayMs = 400) {}
  private note = ""; // what was left out of a record changed by hand: kept when APAD writes the record anew, until the next click
  private rec(): Rec {
    const { rec, note } = readRec(this.file);
    if (note && note !== this.note) { this.note = note; this.log(`apad: port requests on this device: ${note}`); }
    return rec;
  }
  /** Takes the filter away and records whether something of it is left. */
  private async undo(): Promise<boolean> {
    const ok = await remove(this.w); this.keepLeft(!ok); return ok;
  }
  private keepLeft(left: boolean) { const r = this.rec(); if (left || r.left !== undefined) saveRec(this.file, { ...r, left: left ? bootId(this.w) : undefined }); }
  private ports() { return [this.own(), ...this.rec().exposed]; }
  async view(): Promise<{ state: State; ports: number[]; sentence: string; note?: string }> {
    const ports = this.ports(), out = (state: State) => ({ state, ports, sentence: state === "on" && ports.length > 1 ? ON_WITH_OPENED : SENTENCE[state], ...(this.note && state !== "unavailable" ? { note: this.note } : {}) });
    const seen = status(ports, this.w);
    if (seen === "unavailable") return out(seen);
    if (this.busy) return out("working");
    if (this.waiting) return out("waiting");
    if (seen === "ineffective" || this.rec().left === bootId(this.w) && !undone(this.w)) return out("stuck"); // files there without effect, or an undo that failed
    if (seen !== "off") return out(seen);
    this.admin ??= await adminOk(this.w); // asked once, then again at each click
    return out(!this.admin ? "needs-admin" : this.rec().failed ? "ineffective" : "off");
  }
  private run(job: () => Promise<void>) {
    this.busy = job().catch((e) => this.log(`apad: port requests: ${(e as Error).message}`)).finally(() => { this.busy = null; });
    return this.busy;
  }
  private async applyNow() {
    if (this.timer) clearTimeout(this.timer); this.timer = null;
    const ports = this.ports(), before = this.rec();
    const r = await apply(ports, this.w, () => saveRec(this.file, { ...this.rec(), tried: { boot: bootId(this.w), list: allowList(ports) } }));
    this.admin = r === "needs-admin" ? false : r === "waiting" ? this.admin : true;
    if (r === "waiting" && !this.waiting || r !== "waiting") this.log(`apad: port requests on this device: ${r}`);
    this.waiting = r === "waiting";
    if (this.waiting) { this.timer = setTimeout(() => { if (!this.busy && this.rec().on) void this.run(() => this.applyNow()); }, this.retryMs); (this.timer as any).unref?.(); }
    // no second try by itself: the setting goes off until the user turns it on again
    if (r === "on" || r === "ineffective" || r === "stuck") this.keepLeft(r === "stuck");
    if (r === "ineffective" || r === "stuck") saveRec(this.file, { ...this.rec(), on: false, failed: true }); else if (before.failed) saveRec(this.file, { ...this.rec(), failed: false });
  }
  /** At the server's start, with the setting on: nothing when it is in effect already or was tried in this boot. */
  start(): Promise<void> {
    const r = this.rec(); if (!this.w.android || !r.on) return Promise.resolve();
    const list = allowList(this.ports()), seen = status(this.ports(), this.w);
    if (seen === "on") return Promise.resolve();
    if (r.tried?.boot === bootId(this.w) && r.tried.list === list) {
      if (seen !== "ineffective") return Promise.resolve(); // taken off since, by someone: left as it is
      return this.run(async () => { const ok = await this.undo(); saveRec(this.file, { ...this.rec(), on: false, failed: true }); this.log(`apad: port requests on this device: ${ok ? "ineffective" : "stuck"}`); });
    }
    return this.run(() => this.applyNow());
  }
  /** The user's click. The work starts after the answer is out; false = the last one is still running. */
  set(on: boolean): boolean {
    if (this.busy) return false;
    const r = this.rec(); delete r.tried; saveRec(this.file, { ...r, on, failed: false }); this.note = "";
    if (on) void this.run(async () => { await Bun.sleep(this.delayMs); await this.applyNow(); });
    else void this.run(async () => {
      if (this.timer) clearTimeout(this.timer); this.timer = null; this.waiting = false;
      await Bun.sleep(this.delayMs); if ((status(this.ports(), this.w) !== "off" || r.left !== undefined) && !(await this.undo())) this.log("apad: port requests on this device: could not be turned off");
    });
    return true;
  }
  /** Developer command `./apad expose|unexpose <port>`: the list, and at once in effect while the filter is on. */
  expose(port: number, on: boolean): boolean {
    if (this.busy) return false;
    this.rec(); // what a record changed by hand loses here is still said
    setExposed(this.file, port, on);
    if (this.rec().on) void this.run(async () => { await Bun.sleep(this.delayMs); await this.applyNow(); });
    return true;
  }
  /** Until the work under way is done (tests). */
  async idle() { while (this.busy) await this.busy; }
}
