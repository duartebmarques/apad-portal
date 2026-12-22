// bun tools/port-filter-test.ts [-v] — D125 "Port requests on this device" (selftest phase `port-filter`): files, modes
// and the real wrapper script, the service's restart, undo, once per boot, the routes and the setting. Everything is a
// stand-in folder (files, /proc, sudo, systemctl): no test ever reaches this machine's own service, /run or sudo.
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
import { startTestServer } from "./test-server";
if (process.argv[2] === "--act") { // a server of its own for the walk below: it makes one switch, and may be killed meanwhile
  process.env.APAD_TEST = "1"; const [root, file, what] = process.argv.slice(3), G = await import("../server/portfilter");
  const f = new G.PortFilter(file, () => 7717, () => {}, { android: true, root, sudo: [join(root, "bin", "sudo")], uid: process.getuid?.() ?? 0, waitMs: 2000, stepMs: 20 }, 60, 0);
  f.set(what.startsWith("on")); if (what.endsWith("!")) process.kill(process.pid, "SIGKILL"); await f.idle(); process.exit(0);
}
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; delete process.env.APAD_TEST_PORT_FILTER;

const WIN = process.platform === "win32", verbose = process.argv.includes("-v"), APAD_DIR = resolve(import.meta.dir, "..");
const F = await import("../server/portfilter");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail: unknown = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} port-filter: ${name}${!ok || verbose ? ` — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).replace(/\n/g, "⏎").slice(0, 900)}` : ""}`); };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-pf-")));
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };

/** A stand-in machine: `mode` says how its service behaves with the filter in place: ok | dead (never comes back) |
 *  deaf (starts the watcher without the PATH, so without -L) | cut (never comes back, and root's rights are gone from
 *  then on) | down (never comes back, with or without the filter) | slow (as ok, a moment after the command has ended).
 *  ctl/at "<n> before|after kill|full": at the n-th root command the server is killed, or its record cannot be written any more */
let n = 0;
function machine() {
  const root = join(base, `m${++n}`), p = (...x: string[]) => join(root, ...x);
  for (const d of ["bin", "run/systemd/system", "proc/net", "proc/sys/kernel/random", "ctl", "rec"]) mkdirSync(p(d), { recursive: true });
  const sh = (f: string, t: string) => { writeFileSync(p("bin", f), `#!/bin/sh\nD='${root}'\n${t}`); chmodSync(p("bin", f), 0o755); };
  // sudo: logs, refuses on request, drops the owner options (a test is not root) and runs the rest for real
  sh("sudo", `printf '%s\\n' "$*" >> "$D/ctl/log"
[ -f "$D/ctl/refuse" ] && exit 1
k=0; when=""; how=""; [ -f "$D/ctl/at" ] && read k when how < "$D/ctl/at"; i=$(($(cat "$D/ctl/i" 2>/dev/null || echo 0)+1)); echo $i > "$D/ctl/i"; parent=$PPID
hit() { [ "$i" = "$k" ] && [ "$when" = "$1" ] || return 0; echo "$how" > "$D/ctl/hit"; [ "$how" = full ] && chmod 500 "$D/rec"; [ "$how" = kill ] && { [ "$1" = before ] && sed -i "\$ s/ restart / (never made) /" "$D/ctl/log"; kill -9 "$parent"; [ "$1" = before ] && exit 1; }; return 0; }
hit before
[ "$1" = -n ] || exit 9; shift; c=$1; shift
( case "$c" in
  /usr/bin/install) [ "$1" = -d ] && { shift 5; exec "$c" -d "$@"; }; shift 4; exec "$c" "$@";;
  /usr/bin/systemctl) exec "$D/bin/systemctl" "$@";;
  /usr/bin/rm|/usr/bin/rmdir|/usr/bin/true) exec "$c" "$@";;
esac
exit 9 ); rc=$?
hit after; exit $rc
`);
  sh("stdbuf", `shift; printf '%s\\0' "$@"`); // what the real one would start, as /proc shows it
  // systemctl: a restart starts the watcher as the agent does, through the real wrapper's text when the drop-in names it
  sh("systemctl", `case "$1" in
  is-active) [ -f "$D/ctl/active" ]; exit;;
  restart) ;;
  *) exit 0;;
esac
rm -rf "$D"/proc/[0-9]*; mode=$(cat "$D/ctl/mode"); i=$(($(cat "$D/ctl/n")+1)); echo $i > "$D/ctl/n"; rm -f "$D/ctl/active"
conf="$D${F.DROPIN}"
[ "$mode" = slow ] && { mode=ok; [ "$2" = now ] || { echo $(($i-1)) > "$D/ctl/n"; ( sleep 0.25; "$0" restart now ) > /dev/null 2>&1 & exit 0; }; }
[ -f "$conf" ] && [ "$mode" = dead ] && exit 0
[ -f "$conf" ] && [ "$mode" = cut ] && { touch "$D/ctl/refuse"; exit 0; }
[ "$mode" = down ] && exit 0
mkdir "$D/proc/$i"; echo "0::/system.slice/linux_vm_manager.service" > "$D/proc/$i/cgroup"; touch "$D/ctl/active"
if [ -f "$conf" ] && [ "$mode" = ok ]; then sed "s#/usr/bin/stdbuf#$D/bin/stdbuf#g" "$D${F.WRAPPER}" > "$D/ctl/wrapper"; sh "$D/ctl/wrapper" -oL /usr/sbin/tcpstates-libbpf > "$D/proc/$i/cmdline"
else printf '/usr/sbin/tcpstates-libbpf\\0' > "$D/proc/$i/cmdline"; fi
`);
  writeFileSync(p("ctl/n"), "100\n"); writeFileSync(p("ctl/log"), "");
  const m = { root, p, w: { android: true, root, sudo: [p("bin", "sudo")], uid: process.getuid?.() ?? 0, waitMs: 600, stepMs: 20 },
    mode: (x: string) => writeFileSync(p("ctl/mode"), x), boot: (id: string) => writeFileSync(p("proc/sys/kernel/random/boot_id"), id + "\n"),
    refuse: (on: boolean) => on ? writeFileSync(p("ctl/refuse"), "") : rmSync(p("ctl/refuse"), { force: true }),
    // hex "local address:port", state 0A = listening, 01 = connected
    listen: (...ports: number[]) => { if (ports[0] === -1) { writeFileSync(p("proc/net/tcp"), "head\n"); return; } // -1: nothing at all
      const l = (x: number, st: string) => `   0: 0100007F:${x.toString(16).toUpperCase().padStart(4, "0")} 00000000:0000 ${st} 00000000:00000000 00:00000000 00000000  1000        0 ${100000 + x} 1`;
      writeFileSync(p("proc/net/tcp"), ["  sl  local_address rem_address   st", l(7717, "0A"), l(53, "0A"), l(45000, "01"), ...ports.map((x) => l(x, "0A"))].join("\n") + "\n"); writeFileSync(p("proc/net/tcp6"), "head\n"); },
    program: (pid: number, name: string, ...ports: number[]) => { mkdirSync(p("proc", String(pid), "fd"), { recursive: true }); writeFileSync(p("proc", String(pid), "comm"), name + "\n"); ports.forEach((x, i) => symlinkSync(`socket:[${100000 + x}]`, p("proc", String(pid), "fd", String(i + 3)))); },
    log: () => read(p("ctl/log")).split("\n").filter(Boolean), restarts: () => m.log().filter((l) => / restart /.test(l)).length,
    files: () => [F.WRAPPER, F.DROPIN].filter((f) => existsSync(root + f)).length, clean: () => !existsSync(p("run/apad-port-filter")) && !existsSync(p("run/systemd/system/linux_vm_manager.service.d")),
    watcher: () => { for (let i = 100; i < 200; i++) { const t = read(p("proc", String(i), "cmdline")); if (t) return t.split("\0").filter(Boolean).slice(1).join(" "); } return null; } };
  m.mode("ok"); m.boot("boot-1"); m.listen(); Bun.spawnSync([p("bin", "systemctl"), "restart"]); // as after the machine's own start
  return m;
}

const servers: Bun.Subprocess[] = [];
try {
  check("only plain digits from 1 to 65535 are a port; a list with anything else is refused whole", [1, 65535, "8000"].every((x) => F.parsePort(x) !== null)
    && [0, 65536, 1.5, NaN, "", " 80", "80 ", "0x50", "80,81", "8000;id", "$(id)", "-1", "1e3", null, undefined, [80], "123456"].every((x) => F.parsePort(x) === null)
    && throws(() => F.allowList([7717, "1;id"])) && throws(() => F.allowList([])) && F.allowList([8000, "7717", 8000]) === "7717,8000");
  check("a test run with no stand-in is another machine: unavailable, nothing to undo", F.status([7717]) === "unavailable" && F.world().android === false && await F.remove());

  if (!WIN) {
    const mode = (f: string) => (statSync(f).mode & 0o7777).toString(8);
    { // the real wrapper, against a stand-in for the program it wraps
      const d = join(base, "wrap"); mkdirSync(d); writeFileSync(join(d, "real"), `#!/bin/sh\nfor a in "$@"; do printf '[%s]' "$a"; done\n`); chmodSync(join(d, "real"), 0o755);
      writeFileSync(join(d, "stdbuf"), F.wrapperText("7717,8000").replaceAll("/usr/bin/stdbuf", join(d, "real"))); chmodSync(join(d, "stdbuf"), 0o755);
      const run = (...a: string[]) => Bun.spawnSync([join(d, "stdbuf"), ...a]).stdout.toString(), same = (...a: string[]) => run(...a) === a.map((x) => `[${x}]`).join("");
      check("the wrapper adds the list to exactly the agent's command", run("-oL", "/usr/sbin/tcpstates-libbpf") === "[-oL][/usr/sbin/tcpstates-libbpf][-L][7717,8000]", run("-oL", "/usr/sbin/tcpstates-libbpf"));
      check("the wrapper passes every other call on unchanged", same("-oL", "/usr/sbin/tcpstates-libbpf", "-T") && same("-o0", "/usr/sbin/tcpstates-libbpf") && same("-oL", "/usr/sbin/other") && same("-oL", "tcpstates-libbpf") && same("--version") && same("-i0", "-oL", "cat", "a b", "*", ""));
    }
    { const m = machine(); let before = "";
      const r = await F.apply([7717, 8000], m.w, () => { before = `${m.files()} files, ${m.restarts()} restarts`; });
      check("switched on: the files are in place before the one restart, the watcher then has the list, the state is on", r === "on" && before === "2 files, 0 restarts" && m.restarts() === 1 && m.watcher() === "-L 7717,8000" && F.status([8000, 7717], m.w) === "on", { r, before, w: m.watcher(), log: m.log() });
      check("the files: the wrapper 755 and the drop-in 644, in folders only root writes, with the text meant", mode(m.root + F.WRAPPER) === "755" && mode(m.root + F.DROPIN) === "644" && mode(m.p("run/apad-port-filter")) === "755"
        && read(m.root + F.WRAPPER) === F.wrapperText("7717,8000") && /^Environment="PATH=\/run\/apad-port-filter:\/usr\/local\/sbin:\/usr\/local\/bin:\/usr\/sbin:\/usr\/bin"$/m.test(read(m.root + F.DROPIN)));
      check("root writes them from its input, owner and mode set, never from a file of the user's; every root command is without a prompt", m.log().filter((l) => /install .*\/dev\/stdin/.test(l)).length === 2 && m.log().filter((l) => /\/usr\/bin\/install/.test(l)).every((l) => / -o root -g root -m 0(755|644) /.test(l)) && m.log().every((l) => l.startsWith("-n /usr/bin/")), m.log());
      check("another list in effect is seen as that", F.status([7717], m.w) === "differs");
      check("on already: applying again does nothing", await F.apply([7717, 8000], m.w) === "on" && m.restarts() === 1);
      const off = await F.remove(m.w); check("switched off: files and folders gone, restarted once more, the watcher as before", off && m.clean() && m.restarts() === 2 && m.watcher() === "" && F.status([7717], m.w) === "off", { off, w: m.watcher() });
    }
    { const m = machine(); m.listen(8123);
      check("another program's open port: waiting, nothing written, no restart, no root command", await F.apply([7717], m.w) === "waiting" && m.files() === 0 && !m.log().length, m.log());
      check("the same port in the list is no obstacle", await F.apply([7717, 8123], m.w) === "on");
    }
    { const m = machine(); m.refuse(true); check("no administrator rights: said so, nothing written", await F.apply([7717], m.w) === "needs-admin" && m.files() === 0 && m.watcher() === ""); }
    for (const [x, why] of [["dead", "does not come back"], ["deaf", "comes back without the list"]]) { const m = machine(); m.mode(x);
      const r = await F.apply([7717], m.w); check(`a service that ${why}: the filter is taken out again by itself and the service runs as before`, r === "ineffective" && m.clean() && existsSync(m.p("ctl/active")) && m.watcher() === "" && m.restarts() === 2, { r, w: m.watcher(), log: m.log() }); }
    { const m = machine(); await F.apply([7717], m.w); m.mode("deaf"); Bun.spawnSync([m.p("bin/systemctl"), "restart"]);
      check("files there, watcher without the list: ineffective", F.status([7717], m.w) === "ineffective"); }

    // the setting and its life over starts
    const filter = (m: ReturnType<typeof machine>, file = m.p("rec.json"), port = 7717) => new F.PortFilter(file, () => port, () => {}, m.w, 60, 0);
    { const m = machine(), a = filter(m); await a.start();
      check("off until the user turns it on: a start changes nothing", (await a.view()).state === "off" && m.files() === 0 && m.restarts() === 0, await a.view());
      a.set(true); const w = (await a.view()).state, second = a.set(false); await a.idle();
      check("the click: working at first (a second one is refused meanwhile), then on", w === "working" && !second && (await a.view()).state === "on" && m.restarts() === 1, { w, second, v: await a.view() });
      await filter(m).start(); check("the next start in the same boot: no restart", m.restarts() === 1);
      rmSync(m.p("run/apad-port-filter"), { recursive: true }); rmSync(m.p("run/systemd/system/linux_vm_manager.service.d"), { recursive: true }); m.boot("boot-2"); Bun.spawnSync([m.p("bin/systemctl"), "restart"]);
      const b = filter(m); await b.start(); await filter(m).start(); check("after a restart of the machine: put back once at APAD's start", (await b.view()).state === "on" && m.restarts() === 2, { v: await b.view(), r: m.restarts() });
      await F.remove(m.w); const r0 = m.restarts(); await filter(m).start(); check("taken off since in the same boot: not put back by itself (one restart per boot)", m.restarts() === r0 && m.files() === 0);
      b.set(true); await b.idle(); check("the list follows a port opened on purpose, and closed again", b.expose(8000, true) && (await b.idle(), m.watcher()) === "-L 7717,8000" && b.expose(8000, false) && (await b.idle(), m.watcher()) === "-L 7717", m.watcher());
      b.set(false); await b.idle(); const r1 = m.restarts(); await filter(m).start(); check("turned off: undone, and the next start leaves it so", m.clean() && m.restarts() === r1 && (await b.view()).state === "off");
    }
    { const m = machine(), a = filter(m); m.listen(8123); a.set(true); await a.idle(); const s = (await a.view()).state; await Bun.sleep(150); await a.idle(); const still = m.restarts(); m.listen();
      for (let i = 0; i < 9000 && !m.restarts(); i++) await Bun.sleep(20); await a.idle();
      check("another program's port open: waiting, then on by itself once it has closed", s === "waiting" && still === 0 && (await a.view()).state === "on" && m.restarts() === 1, { s, still, v: await a.view() }); }
    { const m = machine(), a = filter(m); m.mode("dead"); a.set(true); await a.idle(); const v = await a.view(), r = m.restarts(); await filter(m).start(); m.boot("boot-2"); await filter(m).start();
      check("it did not work: said so, and no start tries again by itself", v.state === "ineffective" && r === 2 && m.restarts() === 2, { v, n: m.restarts() });
      m.mode("ok"); a.set(true); await a.idle(); check("the user's next click tries again", (await a.view()).state === "on"); }
    // ---- the walk: a switch cut off, or thrown out, at every step; then a new server starts ----
    { const rec = (m: ReturnType<typeof machine>) => m.p("rec", "rec.json"), W = (m: ReturnType<typeof machine>) => ({ ...m.w, waitMs: 2000 }), server = (m: ReturnType<typeof machine>, retry = 60) => new F.PortFilter(rec(m), () => 7717, () => {}, W(m), retry, 0);
      const act = async (m: ReturnType<typeof machine>, what: string) => { const c = Bun.spawn([process.execPath, import.meta.path, "--act", m.root, rec(m), what], { stdout: "ignore", stderr: "ignore" }); servers.push(c); await c.exited; return c.signalCode === "SIGKILL"; };
      const at = (m: ReturnType<typeof machine>, how: string) => { rmSync(m.p("ctl/i"), { force: true }); rmSync(m.p("ctl/hit"), { force: true }); writeFileSync(m.p("ctl/at"), how + "\n"); }, calm = (m: ReturnType<typeof machine>) => rmSync(m.p("ctl/at"), { force: true });
      const reboot = (m: ReturnType<typeof machine>) => { for (const d of ["apad-port-filter", "systemd/system/linux_vm_manager.service.d"]) rmSync(m.p("run", d), { recursive: true, force: true }); m.boot("boot-2"); const x = read(m.p("ctl/mode")); m.mode("ok"); Bun.spawnSync([m.p("bin/systemctl"), "restart"]); m.mode(x); };
      const seen = async (m: ReturnType<typeof machine>) => { const v = await server(m).view(); return { state: v.state, text: v.sentence, files: m.files(), watcher: m.watcher(), restarts: m.restarts(), step: JSON.parse(read(rec(m)) || "{}").step ?? null }; };
      type End = { state: "on" | "off" | "ineffective"; files: number; watcher: string; restarts?: number };
      const right = (s: Awaited<ReturnType<typeof seen>>, e: End) => s.state === e.state && s.text === F.SENTENCE[e.state] && s.files === e.files && s.watcher === e.watcher && s.step === null && (e.restarts === undefined || s.restarts === e.restarts);
      const ON: End = { state: "on", files: 2, watcher: "-L 7717" }, OFF: End = { state: "off", files: 0, watcher: "" }, BACK: End = { state: "ineffective", files: 0, watcher: "" };
      // what is switched, how the service behaves, what must stand at the end, and after how many restarts in all
      const walks: [string, "on" | "off", string, End][] = [["on", "on", "slow", { ...ON, restarts: 1 }], ["off", "off", "slow", { ...OFF, restarts: 2 }], ["on, which does not work here", "on", "deaf", BACK]];
      for (const [name, what, mode, end] of walks) for (const after of ["", "reboot"]) {
        const wrong: unknown[] = []; let cuts = 0, steps = 0;
        const one = async (k: number, when: string) => { const m = machine(); if (what === "off") { const a = server(m); a.set(true); await a.idle(); } m.mode(mode);
          if (k) at(m, `${k} ${when} kill`); const killed = await act(m, k ? what : what + "!"); calm(m); if (!killed) return false; cuts++; steps = Math.max(steps, k);
          if (after) reboot(m); await server(m).start(); const s = await seen(m); if (!right(s, after ? { ...end, restarts: undefined } : end)) wrong.push({ k, when, last: m.log().slice(0, k + (what === "off" ? 7 : 0)).at(-1), s }); return true; };
        await one(0, ""); await Promise.all(["before", "after"].flatMap((when) => after && when === "after" ? [] : Array.from({ length: 9 }, (_, i) => one(i + 1, when))));
        check(`switching ${name}: the server is killed before or after any root command${after ? ", and the machine restarted" : ""}; the next one finishes it: the state, the files, the service and the card's text are right${end.restarts && !after ? ", with no restart too many" : ""}`, !wrong.length && steps >= 6 && cuts >= (after ? 7 : 13), { cuts, steps, wrong }); }
      if (process.getuid?.() !== 0) for (const [name, what, end] of [["on", "on", ON], ["off", "off", OFF]] as const) { const wrong: unknown[] = []; let hits = 0; // root writes everywhere
        await Promise.all(["before", "after"].flatMap((when) => Array.from({ length: 8 }, (_, i) => i + 1).map(async (k) => { const m = machine(); if (what === "off") { const a = server(m); a.set(true); await a.idle(); }
          at(m, `${k} ${when} full`); const a = server(m); a.set(what === "on"); await a.idle(); const hit = existsSync(m.p("ctl/hit")); calm(m); if (!hit) { chmodSync(m.p("rec"), 0o700); return; } hits++;
          const v = await a.view(), filtered = m.watcher() === "-L 7717", whole = filtered ? m.files() === 2 && v.state === "on" : m.watcher() === "" && m.files() === 0 && ["off", "ineffective"].includes(v.state) && v.sentence === F.SENTENCE[v.state];
          chmodSync(m.p("rec"), 0o700); await server(m).start(); const s = await seen(m); if (!whole || !right(s, end)) wrong.push({ k, when, v: v.state, whole, s }); })));
        check(`switching ${name}: from any root command on, the record cannot be written: what is there is whole (the filter in effect, or nothing of it), the card says so, and once it can be written the next server ends it`, !wrong.length && hits >= 12, { hits, wrong });
        }
      if (process.getuid?.() !== 0) { const m = machine(), a = server(m); m.listen(8123); a.set(true); await a.idle(); chmodSync(m.p("rec"), 0o500); m.listen(); await Bun.sleep(250); await a.idle(); const s = { state: (await a.view()).state, files: m.files() };
        chmodSync(m.p("rec"), 0o700); let v = ""; for (let i = 0; i < 9000 && v !== "on"; i++) { await Bun.sleep(50); v = (await a.view()).state; }
        check("waiting, and the record cannot be written when its turn comes: nothing is placed, it stays waiting and tries again, then is on", s.state === "waiting" && s.files === 0 && v === "on" && m.files() === 2, { s, v }); }
      { const bad: unknown[] = []; // the old server of a restart still works on while the new one starts
        await Promise.all(["on", "off"].flatMap((what) => [50, 200, 350].map(async (ms) => { const m = machine(); if (what === "off") { const a = server(m); a.set(true); await a.idle(); } m.mode("slow"); const n = m.restarts(), l = m.log().length; let works = true; const old = act(m, what).finally(() => { works = false; });
          for (let i = 0; i < 9000 && m.log().length === l; i++) await Bun.sleep(10); await Bun.sleep(ms);
          const under = () => works && read(rec(m)).includes('"step"'); // the old one is at it: its process ends a moment after its work
          const b = server(m), still = under(), v = (await b.view()).state; if (still && under() && v !== "working") bad.push({ what, ms, v }); const started = b.start(); if (under() && b.set(what === "off")) bad.push({ what, ms, pressed: true }); await Promise.all([old, started]); await b.idle(); const s = await seen(m);
          if (!right(s, what === "on" ? ON : OFF) || s.restarts !== n + 1) bad.push({ what, ms, v, s }); })));
        check("two servers at once: one works, the other says so, takes no press and waits; one restart in all", !bad.length, bad); }
    }
    { // an APAD stopped in the middle: files there, service restarted without effect, recorded as tried
      const m = machine(), a = filter(m); a.set(true); await a.idle(); m.mode("deaf"); Bun.spawnSync([m.p("bin/systemctl"), "restart"]); const r = m.restarts(); await filter(m).start();
      check("tried in this boot and without effect: the next start takes the files away, no restart", m.clean() && m.restarts() === r && (await a.view()).state === "ineffective", await a.view()); }
    { const m = machine(), a = filter(m); a.set(true); await a.idle(); m.mode("dead"); Bun.spawnSync([m.p("bin/systemctl"), "restart"]); await filter(m).start();
      check("the same with a service that is down: it is started again as it was", m.clean() && existsSync(m.p("ctl/active")) && m.watcher() === "", m.log()); }
    // taking it back fails too: never "put everything back", and what is left is named with its way out
    for (const [x, why, files] of [["cut", "the files could not be taken away", 2], ["down", "the service did not start again", 0]] as const) { const m = machine(), a = filter(m); m.mode(x); a.set(true); await a.idle();
      const v = await a.view(), again = await filter(m).view(), n = m.restarts(); await filter(m).start();
      check(`it did not work and ${why}: the card says it is not undone, also after a new start, and nothing is tried by itself`, v.state === "stuck" && again.state === "stuck" && !/APAD put everything back/.test(v.sentence) && v.sentence === F.STUCK.on && /^Stopping the questions did not work/.test(v.sentence) && v.steps?.length === 2 && /“Try again”/.test(v.steps[0]) && /“Terminal is running”.*ends APAD and every session/.test(v.steps[1]) && m.files() === files && m.restarts() === n, { v, again, files: m.files() });
      a.set(false); await a.idle(); const still = (await a.view()).state;
      m.mode("ok"); m.refuse(false); a.set(false); await a.idle(); const w = await a.view();
      check(`${why}: "Turn off" tries the undo again, and says off only once nothing is left`, still === "stuck" && w.state === "off" && m.clean() && m.watcher() === "", { still, w, w2: m.watcher() }); }
    { const m = machine(), a = filter(m); m.mode("cut"); a.set(true); await a.idle(); m.refuse(false); m.mode("ok"); for (const d of ["apad-port-filter", "systemd/system/linux_vm_manager.service.d"]) rmSync(m.p("run", d), { recursive: true }); m.boot("boot-2"); Bun.spawnSync([m.p("bin/systemctl"), "restart"]);
      const b = filter(m); await b.start(); const v = await b.view(); check("the restart of the machine the card names clears it: put back, and off", v.state === "ineffective" && m.files() === 0, v); }
    { const m = machine(), a = filter(m); a.set(true); await a.idle(); m.refuse(true); a.set(false); await a.idle();
      check("turned off, and the undo fails: the card says so, not just \"on\"", (await a.view()).state === "stuck" && (await a.view()).sentence === F.STUCK.off && m.files() === 2, await a.view()); }
    { const m = machine(), a = filter(m); a.set(true); await a.idle(); m.mode("deaf"); Bun.spawnSync([m.p("bin/systemctl"), "restart"]); const v = await a.view();
      check("it worked and then stopped working: said as that, not as a failed switch", v.state === "stuck" && v.sentence === F.STUCK.live, v); }
    for (const [why, text] of [["turned off in its record", '{"on":false}'], ["its record damaged", "{"]]) { // while it waits
      const m = machine(), a = filter(m); m.listen(8123); a.set(true); await a.idle(); const s = (await a.view()).state; writeFileSync(m.p("rec.json"), text); const at = (await a.view()).state;
      await Bun.sleep(150); writeFileSync(m.p("rec.json"), '{"on":true}'); const later = (await a.view()).state; m.listen(); await Bun.sleep(150); await a.idle();
      check(`waiting, and ${why}: no longer "almost on", at once and for good`, s === "waiting" && at === "off" && later === "off" && m.restarts() === 0, { s, at, later, n: m.restarts() }); }
    { const m = machine(), a = filter(m); a.set(true); await a.idle(); m.listen(8123); a.expose(8000, true); await a.idle(); const v = await a.view(); const m2 = machine(), b = filter(m2); m2.listen(8123); b.set(true); await b.idle(); const w = await b.view();
      check("waiting with an earlier filter in effect: said, and that a press cuts the page; with none, a press cuts nothing", v.state === "waiting" && v.cut === true && /^The questions have stopped, and a change /.test(v.sentence) && w.state === "waiting" && w.cut === false && w.sentence === F.SENTENCE.waiting, { v, w }); a.set(false); b.set(false); await a.idle(); await b.idle(); }
    { // two copies of APAD: this one listens on 7718, the other one's list (7717) is in effect
      const m = machine(); await F.apply([7717], m.w); const a = filter(m, m.p("rec.json"), 7718); a.set(true); await a.idle(); const v = await a.view(); a.set(false); await a.idle();
      check("waiting to switch over from another copy of APAD: said as that, not as a change to ports opened on purpose", v.state === "waiting" && v.cut === true && /^The questions have stopped for another APAD page, not yet for this one\. Nothing to do: /.test(v.sentence) && !/opened on purpose/.test(v.sentence), v); }
    { const wrong: unknown[] = []; // one copy's switch is cut off; before it starts again, the user switches on in the other copy
      for (const [what, at] of [["on", "asked"], ["on", "files"], ["on", "restart"], ["undo", "asked"], ["off", "asked"]]) { const m = machine(), f = m.p("rec.json"); m.listen(-1);
        writeFileSync(f, JSON.stringify({ on: what === "on", exposed: [], ...(at === "restart" || what === "undo" ? { tried: { boot: "boot-1", list: "7717" } } : {}), step: { do: what, at, boot: "boot-1", t: 1, from: "101" } }));
        const other = filter(m, m.p("other.json"), 7718); other.set(true); await other.idle(); const n = m.restarts();
        for (let i = 0; i < 2; i++) { await filter(m, f).start(); const v = await filter(m, f).view(), s = { state: v.state, w: m.watcher(), files: m.files(), more: m.restarts() - n, step: JSON.parse(read(f)).step };
          if (s.state !== "differs" || s.w !== "-L 7718" || s.files !== 2 || s.more || s.step || (await other.view()).state !== "on") wrong.push({ what, at, i, s }); } }
      check("a switch cut off at any step, and another copy of APAD switched on since: the next start leaves that one's filter as it is, and says so", !wrong.length, wrong); }
    { // waiting names the program, as far as it may be seen
      const m = machine(), a = filter(m); m.listen(8123, 8124); m.program(900, "python3", 8123); a.set(true); await a.idle(); const one = (await a.view()).sentence; m.program(901, "node", 8124); const two = (await a.view()).sentence;
      m.listen(8200); const unknown = (await a.view()).sentence; m.listen(); const gone = (await a.view()).sentence; a.set(false); await a.idle();
      check("waiting: the programs are named when they can be seen, and nothing has to be done; once they have ended it says so", /^Nothing to do: APAD waits until “python3” has ended,/.test(one) && /waits until “node” and “python3” have ended,/.test(two) && unknown === F.SENTENCE.waiting && /^Nothing to do: the other program has ended,/.test(gone), { one, two, unknown, gone }); }
    { const m = machine(), a = filter(m); m.refuse(true); const no = (await a.view()).state; m.refuse(false); const then = (await a.view()).state;
      check("no administrator rights: the card has no button then, so each look asks again, and it is offered once they are there", no === "needs-admin" && then === "off", { no, then }); }

    // a record changed by hand
    { const many = Array.from({ length: 40 }, (_, i) => 8001 + i), m = machine(); writeFileSync(m.p("rec.json"), JSON.stringify({ on: true, exposed: [...many, "9001", "x;id", 0] }));
      let threw = ""; const a = filter(m); try { await a.start(); } catch (e) { threw = String(e); } const v = await a.view().catch((e) => ({ state: "threw", note: String(e), ports: [] }));
      check("a record with more ports than fit, changed by hand: the start goes on with the first 31 and APAD's own, and the card names what was left out", !threw && v.state === "on" && v.ports.length === 32 && m.watcher() === `-L ${F.allowList([7717, ...many.slice(0, 31)])}` && v.note === "12 ports opened on purpose were left out: only 31 fit and APAD could not read some of them. Android asks about them again. There is nothing to do." && v.detail === "Ports 8032, 8033, 8034, 8035, 8036, 8037, 8038, 8039, 8040, 9001; 2 that are not port numbers.", { threw, v, w: m.watcher() });
      check("one more port is refused then; taking one out makes room", throws(() => a.expose(9100, true)) && a.expose(8001, false) && (await a.idle(), a.expose(9100, true)) && (await a.idle(), m.watcher()?.endsWith(",9100")) === true, m.watcher());
      a.set(false); await a.idle(); check("the next click takes the words about it away", (await a.view()).note === undefined); }
    { const m = machine(), odd: unknown[] = []; let n = 0;
      for (const t of ["", "{", "null", "[]", "7", '"on"', '{"on":true,"exposed":{"a":1}}', '{"on":true,"exposed":"8000;id","tried":5}', '{"on":true,"exposed":[[8000],{},null,1e9,-1]}']) { const f = m.p(`odd${n++}.json`); writeFileSync(f, t);
        try { const a = filter(m, f); await a.start(); const v = await a.view(); if (!v.note || JSON.stringify(v.ports) !== "[7717]") odd.push({ t, v }); } catch (e) { odd.push({ t, e: String(e) }); } }
      check("any other record changed by hand: never a failure, and the card says something was left out", !odd.length && (await filter(m, m.p("none.json")).view()).note === undefined, odd); }
    { const m = machine(), a = filter(m); m.refuse(true); check("no administrator rights are told before any click", (await a.view()).state === "needs-admin"); }

    // the routes, with a real server
    const serve = async (name: string, more: Record<string, string>) => {
      const st = join(base, name); mkdirSync(st, { recursive: true }); const cfg = join(base, `${name}.md`); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${base}\n## Claude\n- command: /bin/false\n`);
      const { proc, url } = await startTestServer({ config: cfg, state: st, env: { ...process.env, APAD_HUD_AUTO: "off", APAD_RUNTIME_KEEP: "off", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", ...more }, onProc: (p) => servers.push(p) });
      const u = new URL(url), tok = u.searchParams.get("token")!;
      const call = async (body?: unknown, h: Record<string, string> = { authorization: `Bearer ${tok}` }) => { const r = await fetch(`${u.origin}/api/port-filter`, { ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }), headers: h }); return { status: r.status, ...(await r.json() as any) }; };
      return { port: Number(u.port), call, stop: async () => { proc.kill("SIGTERM"); await proc.exited; }, auth: { authorization: `Bearer ${tok}` } };
    };
    { const m = machine(), s = await serve("on", { APAD_TEST_PORT_FILTER: m.root }); m.listen(-1);
      const g = await s.call(), no = [await s.call({ on: true }, {}), await s.call({ on: true }, { ...s.auth, origin: "http://evil.example" })].map((x) => x.status), bad = [await s.call({}), await s.call({ on: "yes" }), await s.call({ expose: "80;id" }), await s.call({ expose: 70000 })].map((x) => x.status);
      check("the routes: state, ports and a sentence; no token, a foreign origin and a wrong body are refused and change nothing", g.state === "off" && JSON.stringify(g.ports) === `[${s.port}]` && /^Android asks “Terminal is requesting to open a new port”/.test(g.sentence) && no.join() === "401,403" && bad.join() === "400,400,400,400" && m.files() === 0, { g, no, bad });
      const on = await s.call({ on: true }); let v = on; for (let i = 0; i < 9000 && v.state === "working"; i++) { await Bun.sleep(50); v = await s.call(); }
      check("the card's button: answered before the restart, then on with this portal's own port", on.state === "working" && v.state === "on" && m.watcher() === `-L ${s.port}`, { on, v, w: m.watcher() });
      const x = await s.call({ expose: 8000 }); v = x; for (let i = 0; i < 9000 && v.state === "working"; i++) { await Bun.sleep(50); v = await s.call(); }
      check("a port opened on purpose joins the list at once", v.state === "on" && m.watcher() === `-L ${F.allowList([s.port, 8000])}`, { v, w: m.watcher() });
      await s.stop();
      for (const d of ["apad-port-filter", "systemd/system/linux_vm_manager.service.d"]) rmSync(m.p("run", d), { recursive: true, force: true }); m.boot("boot-2"); Bun.spawnSync([m.p("bin/systemctl"), "restart"]); const r0 = m.restarts();
      const s2 = await serve("on", { APAD_TEST_PORT_FILTER: m.root }); for (let i = 0; i < 9000 && !m.watcher(); i++) await Bun.sleep(50);
      check("the server puts it back at its start after a restart of the machine", m.watcher() === `-L ${F.allowList([s2.port, 8000])}` && m.restarts() === r0 + 1, m.watcher()); await s2.stop(); }
    { const m = machine(); m.listen(-1); mkdirSync(join(base, "full")); writeFileSync(join(base, "full", "port-filter.json"), JSON.stringify({ on: true, exposed: Array.from({ length: 40 }, (_, i) => 8001 + i) }));
      const s = await serve("full", { APAD_TEST_PORT_FILTER: m.root }).catch(() => null); let v = await s?.call(); for (let i = 0; i < 9000 && v?.state === "working"; i++) { await Bun.sleep(50); v = await s!.call(); }
      check("the server starts with a record of 40 ports, and the route answers with what was left out", v?.status === 200 && v.state === "on" && /^9 ports opened on purpose /.test(v.note), v ?? "the server did not start"); await s?.stop(); }
    { const s = await serve("other", {}); const g = await s.call(), p = await s.call({ on: true }); check("any other machine: unavailable, and turning it on is refused", g.state === "unavailable" && p.status === 409, { g, p }); await s.stop(); }
  }
  if (!WIN) { // the developer command with no APAD running, in a copy of the program with a state folder of its own
    const dir = join(base, "prog"), m = machine(); mkdirSync(dir); for (const n of ["server", "tools", "web", "prompts", "PROGRAM.files", "APAD.config.example.md"]) cpSync(join(APAD_DIR, n), join(dir, n), { recursive: true });
    const st = (await import("../server/layout")).where(dir).state, f = join(st, "port-filter.json"); mkdirSync(st, { recursive: true });
    const run = (...a: string[]) => { const r = Bun.spawnSync([process.execPath, join(dir, "server/cli.ts"), ...a], { stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_TEST_PORT_FILTER: m.root } }); return { code: r.exitCode, out: r.stdout.toString() }; };
    writeFileSync(f, JSON.stringify({ on: true, exposed: [...Array.from({ length: 40 }, (_, i) => 8001 + i), "x"] })); const cut = run("unexpose", "8001"), now = JSON.parse(read(f)).exposed, clean = run("unexpose", "8002");
    check("the developer command with no APAD running: what it leaves out of a record with too much is printed", cut.code === 0 && now.length === 30 && /left out of the list: Ports 8032, 8033, .*8040; 1 that is not a port number/.test(cut.out) && clean.code === 0 && !/left out/.test(clean.out), { cut, n: now.length, clean });
    const broken = '{"on":true,"exposed":[8000,}'; writeFileSync(f, broken); const no = [run("expose", "8001"), run("unexpose", "8000")];
    check("a record it cannot read is refused and stays as it was", no.every((x) => x.code === 1 && /cannot be read, so nothing was changed/.test(x.out)) && read(f) === broken, no); }
  { const all = [...Object.values(F.SENTENCE), ...Object.values(F.STUCK), F.ON_WITH_OPENED, F.UNREADABLE, F.waitingText(["a", "b", "c", "d"], true), F.waitingText([], false), F.waitingText(["a"], true, "own"), F.waitingText(["a"], true, "other"), F.leftOut([1, 2], 1).note, F.leftOut([1], 0).note, F.leftOut([], 1).note, F.leftOut([], 2).note];
    const own = [...Object.values(F.SENTENCE), ...Object.values(F.STUCK), ...F.STUCK_STEPS, F.waitingText(["a", "b", "c", "d"], true)], odd = [...all, ...F.STUCK_STEPS].filter((x) => (own.includes(x) ? /\bports?\b/ : /\b[Pp]orts?\b(?! opened on purpose)/).test(x.replace(F.OPENED, "").replaceAll(F.ANDROID_ASKS, "")) || /\brecord\b|\blist\b|\bundo|\bservice\b|\bfilter\b|this APAD's|restart this device/i.test(x.replaceAll(F.ANDROID_ASKS, "")));
    const lint = await import("./text-lint"); check("the card's sentences: no developer's words, and the text lint reads the file they are in", !odd.length && lint.flagsServerLine("  x: \"run `./apad start`\",", "server/portfilter.ts") && lint.SERVER_FILES.includes("server/portfilter.ts"), odd); }
  const cli = (...a: string[]) => { const r = Bun.spawnSync([process.execPath, join(APAD_DIR, "server/cli.ts"), ...a], { stdout: "pipe", stderr: "pipe", env: { ...process.env } }); return { code: r.exitCode, out: r.stdout.toString() }; };
  const c = [cli("expose", "80;id"), cli("unexpose"), cli("expose", "8000")];
  check("the developer command: refuses what is not a port; on any other machine it does nothing", c[0].code === 2 && c[1].code === 2 && c[2].code === 0 && /nothing to do/.test(c[2].out), c);
} catch (e) { check("the suite ran to its end", false, (e as Error).stack ?? String(e)); }
finally {
  for (const p of servers) if (p.exitCode === null) { p.kill("SIGKILL"); await p.exited; }
  rmSync(base, { recursive: true, force: true });
}
const bad = results.filter((x) => !x).length;
console.log(`apad port-filter-test: ${bad ? "FAIL" : "PASS"} — ${results.length - bad}/${results.length} checks`);
process.exit(bad ? 1 : 0);
