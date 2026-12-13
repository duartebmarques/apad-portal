// bun tools/api-sweep.ts [-v] — D87: no route of the server answers with its catch-all ("APAD could not do that …"),
// crashes or hangs, whatever it is sent. A fresh computer is stood in for: an empty home folder (no Projects folder,
// no Claude folder), settings that name only the OTHER system's folders, no Claude Code. Every route found in
// server/main.ts is called without a body and with bodies of the wrong shape. Nothing real is opened or downloaded
// (APAD_TEST_NO_OPEN, APAD_NO_FETCH); everything lives in a temp folder. One line per finding; exit 1 on any.
import { join, resolve } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const APAD_DIR = resolve(import.meta.dir, "..");
const WIN = process.platform === "win32", verbose = process.argv.includes("-v");
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-sweep-")));
const home = join(base, "home"), st = join(base, "st"), cfg = join(base, "cfg.md");
mkdirSync(home); mkdirSync(st);
// settings as copied from the other system: its folders are skipped here, so the defaults apply
const other = WIN ? ["/home/someone/Projects", "/home/someone/dev", "/home/someone/.claude"] : ["C:\\Users\\someone\\Projects", "D:\\dev", "C:\\Users\\someone\\.claude"];
writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${other[0]}\n- root: ${other[1]}\n- new_projects_root: ${other[0]}\n## Claude\n- command: nowhere-claude-sweep\n- config_dir: ${other[2]}\n## Playbook\n- playbook_sync: notify\n## GitHub\n- user: someone\n`);

const src = readFileSync(join(APAD_DIR, "server", "main.ts"), "utf8");
const routes = new Map<string, Set<string>>(); // path -> methods ("*" = not said on the line)
for (const m of src.matchAll(/p === "(\/api\/[a-z/-]+)"(?: && req\.method === "([A-Z]+)")?/g)) (routes.get(m[1]) ?? routes.set(m[1], new Set()).get(m[1])!).add(m[2] ?? "*");
// left out: they end or replace the server (checked at the end), reach the network, or copy this whole folder
const SKIP = new Set(["/api/stop", "/api/restart", "/api/update/release", "/api/daily"]);

const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off" };
// a checkout without the playbook submodule: the tracked stand-in playbook, as in the selftest
if (!existsSync(join(APAD_DIR, "agentic-pipeline-playbook", "templates", "project"))) env.APAD_PLAYBOOK_DIR = join(APAD_DIR, "server", "fixtures", "playbook");
else delete env.APAD_PLAYBOOK_DIR;
delete env.APAD_GUI_LOG; delete env.XDG_CONFIG_HOME; delete env.XDG_DATA_HOME; delete env.CLAUDE_CONFIG_DIR;
const proc = Bun.spawn([process.execPath, join(APAD_DIR, "server", "main.ts"), "--config", cfg, "--state", st], { env, stdout: "pipe", stderr: "pipe", stdin: "ignore", windowsHide: true } as any);
let log = ""; const dec = new TextDecoder();
for (const s of [proc.stdout, proc.stderr]) void (async () => { for await (const c of s as any) log += dec.decode(c); })();
let dead = false; void proc.exited.then(() => { dead = true; });
for (let i = 0; i < 150 && !existsSync(join(st, "url")) && !dead; i++) await Bun.sleep(100);
const findings: string[] = [];
// the sync runs the sweep opened (one per body sent to /api/playbook/sync) keep their temp folders while pending: they go first
const done = (code: number): never => { try { proc.kill(); } catch {} try { require("../server/playbook").removePendingRunDirs(base); } catch {} try { rmSync(base, { recursive: true, force: true }); } catch {} process.exit(code); };
if (!existsSync(join(st, "url"))) { console.log(`api-sweep: FAIL — the server did not start: ${log.slice(-600)}`); done(1); }
const b = readFileSync(join(st, "url"), "utf8").trim().replace(/\/\?token=.*/, ""), tok = readFileSync(join(st, "token"), "utf8").trim();
const H = { authorization: "Bearer " + tok, "content-type": "application/json", origin: b };

const nope = WIN ? "C:\\nope\\x" : "/nope/x";
// target: a folder that is not empty, so the copy route refuses it before it fills in this folder's runtime/
const junk = { name: "x", path: nope, root: nope, id: "nope", link: "nope", target: base, project: nope, source: "local", kind: "x", key: "x", value: "x", cols: "a", rows: -1, text: "x", where: "x", email: "x", on: "x", action: "x", version: "x", dir: nope };
const BODIES: [string, string | undefined][] = [["no body", undefined], ["{}", "{}"], ["wrong types", JSON.stringify(Object.fromEntries(Object.keys(junk).map((k) => [k, 1])))],
  ["texts", JSON.stringify(junk)], ["a list", "[]"], ["a text", '"x"'], ["not JSON", "{"], ["nested", JSON.stringify({ name: { a: 1 }, path: [1], root: null, id: {}, link: [], source: "github" })]];
let calls = 0;
async function call(method: string, path: string, label: string, bodyText?: string) {
  if (dead) return;
  calls++;
  const t = performance.now(); let status = 0, text = "";
  try {
    const r = await fetch(b + path, { method, headers: H, body: method === "GET" ? undefined : bodyText, signal: AbortSignal.timeout(20000) });
    status = r.status; text = (await r.text()).slice(0, 400);
  } catch (e) { text = `no answer: ${(e as Error).message}`; }
  const ms = Math.round(performance.now() - t);
  const bad = status === 0 || /"error":"internal"|APAD could not do that/.test(text) || ms > 15000;
  if (bad) findings.push(`${method} ${path} (${label}) → ${status || "-"} after ${ms} ms: ${text.replace(/\s+/g, " ").slice(0, 260)}`);
  if (verbose) console.log(`${bad ? "BAD " : "ok  "} ${method} ${path} (${label}) → ${status} ${ms} ms ${text.replace(/\s+/g, " ").slice(0, 110)}`);
}
// what a user does first on a fresh computer: a new project lands in the default folder, which is not there yet —
// with the settings copied from the other system, and again after Settings were reset to the defaults (which name ~/Projects)
async function firstProject(name: string, when: string) {
  const np = await fetch(b + "/api/projects", { method: "POST", headers: H, body: JSON.stringify({ name, cols: 100, rows: 30 }) }).catch(() => null);
  const t = np ? (await np.text()).slice(0, 300) : "no answer";
  // made = the folder is there with the playbook's files; the session may not start here (no Claude Code), which the answer then says
  if (!np || /"error":"internal"|APAD could not do that/.test(t) || !existsSync(join(home, "Projects", name, "CLAUDE.md")) || (np.status !== 201 && !/was created, but its first session did not start/.test(t))) findings.push(`new project on a fresh computer (${when}) → ${np?.status ?? "-"}: ${t}`);
}
await firstProject("first-project", "settings from the other system");
rmSync(join(home, "Projects"), { recursive: true, force: true }); // fresh again for the second case
const Q = "?path=" + encodeURIComponent(nope) + "&id=nope&project=" + encodeURIComponent(nope) + "&name=x&dir=" + encodeURIComponent(nope);
for (const [path, methods] of [...routes].sort()) {
  if (SKIP.has(path)) continue;
  if (methods.has("GET") || methods.has("*")) { await call("GET", path, "plain"); await call("GET", path + Q, "unknown things asked"); }
  if (methods.has("POST") || methods.has("*")) for (const [label, body] of BODIES) await call("POST", path, label, body);
  if (methods.has("*")) await call("DELETE", path + "?id=nope", "delete");
}
await fetch(b + "/api/settings/reset", { method: "POST", headers: H, body: "{}" }).catch(() => null);
await Bun.sleep(1500); // the server reloads its settings
await firstProject("second-project", "settings reset to the defaults");
// still alive and answering after all of it; then a clean stop
const alive = await fetch(b + "/api/info", { headers: H, signal: AbortSignal.timeout(10000) }).then((r) => r.status === 200).catch(() => false);
if (!alive || dead) findings.push(`the server no longer answers after the sweep: ${log.slice(-500).replace(/\s+/g, " ")}`);
await fetch(b + "/api/stop", { method: "POST", headers: H }).catch(() => null);
for (let i = 0; i < 80 && !dead; i++) await Bun.sleep(100);
if (!dead) findings.push("the server did not stop after /api/stop");
const errs = [...new Set(log.split("\n").filter((l) => /api error:|TypeError|ReferenceError|RangeError|unhandled|Unhandled/.test(l)).map((l) => l.trim().slice(0, 240)))];
for (const e of errs) findings.push(`server log: ${e}`);
for (const f of findings) console.log(`FAIL ${f}`);
console.log(`api-sweep (${WIN ? "Windows" : "Linux"}): ${findings.length ? "FAIL" : "PASS"} — ${routes.size - SKIP.size} routes, ${calls} calls, ${findings.length} finding(s)`);
done(findings.length ? 1 : 0);
