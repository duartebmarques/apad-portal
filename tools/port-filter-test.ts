// bun tools/port-filter-test.ts [-v] — D125, withdrawn (selftest phase `port-filter`): a real server started over what an
// earlier version left ends the setting and never touches the service that carries the phone's connections. Everything is
// a stand-in folder (files, /proc, sudo): no test ever reaches this machine's own service, /run or sudo.
import "./help";
import { checker } from "./suite";
import { until } from "./wait";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
import { startTestServer } from "./test-server";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; delete process.env.APAD_TEST_PORT_FILTER;

const WIN = process.platform === "win32", APAD_DIR = resolve(import.meta.dir, "..");
const WRAPPER = "/run/apad-port-filter/stdbuf", DROPIN = "/run/systemd/system/linux_vm_manager.service.d/apad-port-filter.conf";
const results: boolean[] = [];
const check = checker("port-filter", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-pf-")));
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const servers: Bun.Subprocess[] = [];

/** A stand-in machine whose agent service runs with its port watcher (`list`: filtered to it, "" = as Android starts it),
 *  a server started on it over the record `rec`, and what became of both. */
async function start(name: string, o: { rec: string | null; files: boolean; list?: string; refuse?: boolean; again?: boolean; standIn?: boolean }) {
  const root = join(base, name), st = join(root, "state"), record = join(st, "port-filter.json"), log = join(root, "sudo.log");
  for (const d of ["bin", "proc/101", "proc/net", "proc/sys/kernel/random", "run/systemd/system", "state"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, "proc/101/cmdline"), ["/usr/sbin/tcpstates-libbpf", ...(o.list ? ["-L", o.list] : []), ""].join("\0"));
  writeFileSync(join(root, "proc/101/cgroup"), "0::/system.slice/linux_vm_manager.service\n");
  writeFileSync(join(root, "proc/net/tcp"), "head\n"); writeFileSync(join(root, "proc/sys/kernel/random/boot_id"), "boot-2\n");
  // sudo: writes down every root command, refuses on request, and does only what the cleanup may need
  writeFileSync(join(root, "bin/sudo"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n${o.refuse ? "exit 1" : `[ "$1" = -n ] || exit 9; shift\ncase "$1" in /usr/bin/rm|/usr/bin/rmdir) exec "$@";; esac\nexit 0`}\n`); chmodSync(join(root, "bin/sudo"), 0o755);
  if (!o.again) { if (o.rec !== null) writeFileSync(record, o.rec); if (o.files) for (const f of [WRAPPER, DROPIN]) { mkdirSync(dirname(root + f), { recursive: true }); writeFileSync(root + f, "x"); } }
  const cfg = join(root, "config.md"); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${base}\n## Claude\n- command: /bin/false\n`);
  const { proc, url, log: said } = await startTestServer({ config: cfg, state: st, env: { ...process.env, APAD_HUD_AUTO: "off", APAD_RUNTIME_KEEP: "off", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", ...(o.standIn === false ? {} : { APAD_TEST_PORT_FILTER: root }) }, onProc: (p) => servers.push(p) });
  const files = () => [WRAPPER, DROPIN].filter((f) => existsSync(root + f)).length;
  // its last act on this: the record gone, and with files there the line that says what became of them
  const ended = o.standIn === false || await until(() => !existsSync(record) && (!o.files || /files of "Stop Android's questions"/.test(said())), 20000);
  const u = new URL(url), ask = async (path: string, body?: object) => { const r = await fetch(`${u.origin}${path}`, { ...(body ? { method: "POST", body: JSON.stringify(body) } : {}), headers: { authorization: `Bearer ${u.searchParams.get("token")}` } }); return { status: r.status, text: await r.text() }; };
  const press = await ask("/api/port-filter", { on: true }), info = await ask("/api/info");
  proc.kill("SIGTERM"); await proc.exited;
  const commands = read(log).split("\n").filter(Boolean);
  return { ended: !!ended, record: existsSync(record), files: files(), folders: [WRAPPER, DROPIN].filter((f) => existsSync(dirname(root + f))).length, commands, press: press.status, info: info.text, watcher: read(join(root, "proc/101/cmdline")).split("\0").filter(Boolean).slice(1).join(" "),
    only: commands.every((l) => /^-n \/usr\/bin\/(rm -f --|rmdir --) /.test(l)) };
}

try {
  if (!WIN) {
    { const r = await start("boot", { rec: '{"on":true,"exposed":[]}', files: false });
      check("the setting on, after a restart of the machine: APAD's start runs no root command at all, so the service is not restarted, and the setting is gone", r.ended && !r.record && !r.commands.length, r);
      check("nothing is left to switch it on: the route answers 404 and /api/info does not name it", r.press === 404 && !/portQuestions/.test(r.info), { press: r.press }); }
    { const r = await start("updated", { rec: '{"on":true,"exposed":[8000]}', files: true, list: "7717,8000" });
      check("updated while the filter is in effect: its files and folders go, nothing but rm and rmdir runs as root, the service and its watcher stay as they are", r.ended && !r.record && !r.files && !r.folders && r.only && r.commands.length === 3 && r.watcher === "-L 7717,8000", r); }
    for (const [name, step] of [["cut-on", { do: "on", at: "restart" }], ["cut-off", { do: "off", at: "asked" }], ["cut-undo", { do: "undo", at: "asked" }]] as const) {
      const r = await start(name, { rec: JSON.stringify({ on: step.do === "on", exposed: [], tried: { boot: "boot-2", list: "7717" }, step: { ...step, boot: "boot-2", t: 1, from: "101" } }), files: true });
      check(`an earlier version's switch (${step.do}) cut off at "${step.at}" is not finished: only its files go`, r.ended && !r.record && !r.files && r.only, r); }
    { const r = await start("damaged", { rec: "{", files: false }); check("a record that cannot be read goes too", r.ended && !r.record && !r.commands.length, r); }
    { const r = await start("refused", { rec: '{"on":true}', files: true, refuse: true });
      check("no administrator rights: the server starts, the setting is gone, one attempt and no other root command", r.ended && !r.record && r.files === 2 && r.only && r.commands.length === 1, r);
      const s = await start("refused", { rec: null, files: true, again: true }); check("the next start tries the files again", s.ended && !s.files && s.only, s); }
    { const r = await start("elsewhere", { rec: '{"on":true}', files: true, standIn: false }); check("a test run with no stand-in is another machine: nothing is touched", r.record && r.files === 2 && !r.commands.length, r); }
  }
  // no code of the server's gives systemd an order about the service (D125: never restarted, reloaded or stopped)
  const naming = readdirSync(join(APAD_DIR, "server")).filter((f) => f.endsWith(".ts") && /linux_vm_manager/.test(read(join(APAD_DIR, "server", f)))).sort();
  check("only os.ts (is this Android's terminal) and portfilter.ts (the cleanup) name the service, and the cleanup calls no systemctl", naming.join() === "os.ts,portfilter.ts" && !/systemctl|pkill|\bkill\(/.test(read(join(APAD_DIR, "server/portfilter.ts"))), naming);
} catch (e) { check("the suite ran to its end", false, (e as Error).stack ?? String(e)); }
finally {
  for (const p of servers) if (p.exitCode === null) { p.kill("SIGKILL"); await p.exited; }
  rmSync(base, { recursive: true, force: true });
}
const bad = results.filter((x) => !x).length;
console.log(`apad port-filter-test: ${bad ? "FAIL" : "PASS"} — ${results.length - bad}/${results.length} checks`);
process.exit(bad ? 1 : 0);
