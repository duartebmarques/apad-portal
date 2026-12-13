// bun tools/faults-test.ts [-v] — D123 problem reports, the local half (server/faults.ts), both systems, headless, no
// network, ~1 s: the record check (malformed and oversized records dropped and counted), stack frames of either system,
// the attribution table of SPEC D123 section 5, the thresholds of section 6, the storm breaker, the journal kept across
// a restart, and the run mark that tells an unexpected end. One line per check; selftest phase `faults` reads them.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attribute, FaultJournal, framesOf, fromError, parseRecord, places, RunMark, ENV_ERRNOS, type FaultRecord } from "../server/faults";
import { mapFrame as schemaMap, type Places } from "../server/report-schema";
import { freshVocab } from "./report-fixture";
import { APAD_DIR } from "../server/layout";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const verbose = process.argv.includes("-v"), WIN = process.platform === "win32";
const results: boolean[] = [];
const procs: { kill: (s?: any) => void }[] = []; // servers this test started: killed on every way out
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} faults: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1500)}` : ""}`); };

const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-faults-test-")));
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0), H = 3600_000, D = 24 * H;
// a stand-in APAD folder of either system: the real program list, a root in the other system's form too
const PL: Places = places(APAD_DIR, join(APAD_DIR, "agentic-pipeline-playbook")), V = (await freshVocab(APAD_DIR)).vocab; // freshly generated (SPEC D123 b)
const WPL: Places = { apadDir: "C:\\Users\\someone\\Desktop\\APAD", playbookDir: "C:\\Users\\someone\\Desktop\\APAD\\agentic-pipeline-playbook", text: PL.text };
const mapFrame = (f: string, pl: Places) => schemaMap(f, V, pl);
const rec = (o: Partial<FaultRecord> = {}): FaultRecord => ({ v: 1, source: "server", kind: "exception", errorClass: "TypeError", errno: "", message: "x is not a function", frames: [`${join(APAD_DIR, "server", "main.ts")}:api`], where: "", time: NOW, ...o });
let n = 0;
const fresh = (pl = PL) => { const d = join(base, `s${n++}`); mkdirSync(d, { recursive: true }); return { d, j: new FaultJournal(d, pl, V) }; };
const rowOf = (j: FaultJournal, sig: string, now = NOW) => j.rows(now).find((r) => r.sig === sig)!;

try {
  { // the record check: one owner, applied where a record enters
    const good = JSON.stringify(rec());
    const bad: [string, string][] = [["not JSON", "{"], ["a list", "[]"], ["no version", JSON.stringify({ ...rec(), v: 2 })], ["unknown source", JSON.stringify({ ...rec(), source: "mail" })],
      ["unknown kind", JSON.stringify({ ...rec(), kind: "oops" })], ["frames not a list", JSON.stringify({ ...rec(), frames: "a:b" })], ["a frame not text", JSON.stringify({ ...rec(), frames: [1] })],
      ["no time", JSON.stringify({ ...rec(), time: "now" })], ["over 8 KB", JSON.stringify({ ...rec(), message: "x".repeat(9000) })], ["agent report without defect", JSON.stringify({ ...rec(), source: "agent", kind: "agent-report", component: "apad", where: "server/main.ts" })],
      ["component on a non-agent record", JSON.stringify({ ...rec(), component: "apad" })], ["inApad not a yes/no", JSON.stringify({ ...rec(), inApad: "yes" })]];
    const refused = bad.filter(([, t]) => parseRecord(t) !== null).map(([w]) => w);
    check("a record is checked once where it enters: a good one is taken, each malformed or oversized one (12 shapes) is refused", parseRecord(good)?.message === "x is not a function" && !refused.length, `taken anyway: ${refused.join(", ")}`);
    const { d, j } = fresh(); j.dropped(); j.dropped();
    check("dropped records are counted, the count is kept across a restart and is never a fault row", new FaultJournal(d, PL, V).bad === 2 && new FaultJournal(d, PL, V).rows().length === 0, String(new FaultJournal(d, PL, V).bad));
  }
  { // frames of either system and of Python; the engine's own frames left out
    let real = ""; try { (function testThrower() { throw new TypeError("boom"); })(); } catch (e) { real = (e as Error).stack ?? ""; }
    const own = framesOf(real), mapped = own.map((f) => mapFrame(f, PL));
    const win = framesOf("TypeError: boom\n    at ended (C:\\Users\\someone\\Desktop\\APAD\\server\\sessions.ts:311:9)\n    at <anonymous> (native:1:2)\n    at C:\\Users\\someone\\Desktop\\APAD\\server\\main.ts:12:3\n    at processTicksAndRejections (native:7:39)");
    const py = framesOf('Traceback (most recent call last):\n  File "/home/someone/APAD/agentic-pipeline-playbook/bin/lock", line 40, in main\n  File "/usr/lib/python3.12/json/__init__.py", line 3, in loads\nValueError: x');
    const pyWant = PL.text("bin/lock") === null ? "bin/lock:<other>" : "bin/lock:main"; // a checkout without the playbook: its file text is not here to check the function in
    check("frames: this system's stack names this test file and function; a Windows stack maps to APAD's own files on either system; engine frames left out; Python frames read",
      mapped[0] === "tools/faults-test.ts:testThrower" && win.length === 2 && mapFrame(win[0], WPL) === "server/sessions.ts:ended" && mapFrame(win[1], WPL) === "server/main.ts:<other>"
        && mapFrame(py[0], { apadDir: "/home/someone/APAD", playbookDir: "/home/someone/APAD/agentic-pipeline-playbook", text: PL.text }) === pyWant && mapFrame(py[1], PL) === "<other>",
      JSON.stringify({ mapped, win, py }));
    const outside = [WIN ? "D:\\Projects\\mine\\x.ts:f" : "/home/someone/Projects/mine/x.ts:f", "C:\\Users\\someone\\Desktop\\APADX\\server\\main.ts:f", `${APAD_DIR}/server/../../elsewhere/server/main.ts:f`, `${join(APAD_DIR, "PERSONAL", "x.ts")}:f`];
    check("frames outside APAD's program files (a project, a look-alike folder, a path with .., the personal folder) map to <other>", outside.every((f) => mapFrame(f, PL) === "<other>" && mapFrame(f, WPL) === "<other>"), JSON.stringify(outside.map((f) => [mapFrame(f, PL), mapFrame(f, WPL)])));
  }
  { // SPEC D123 section 5, row by row
    const apadTop = "server/main.ts:api";
    const cases: [string, Parameters<typeof attribute>[0], string][] = [
      ["top frame in APAD's program, no errno", { source: "server", kind: "exception", errno: "", topFrame: apadTop, component: "apad", sessions: 1 }, "apad"],
      ["a playbook tool's crash record", { source: "playbook", kind: "tool-crash", errno: "", topFrame: "bin/lock:main", component: "playbook", sessions: 1 }, "playbook"],
      ["a playbook tool's usage error", { source: "playbook", kind: "tool-usage", errno: "", topFrame: "bin/lock:main", component: "playbook", sessions: 1 }, "misuse"],
      ["a quick exit whose reduced retry runs", { source: "server", kind: "session-start", errno: "", topFrame: "-", component: "apad", sessions: 1 }, "apad"],
      ["a session that ended on its own", { source: "server", kind: "session-end", errno: "", topFrame: "-", component: "apad", sessions: 1 }, "claude-code"],
      ["EACCES inside the APAD folder", { source: "server", kind: "exception", errno: "EACCES", inApad: true, topFrame: apadTop, component: "apad", sessions: 1 }, "apad"],
      ["EACCES outside the APAD folder", { source: "server", kind: "exception", errno: "EACCES", inApad: false, topFrame: apadTop, component: "apad", sessions: 1 }, "environment"],
      ["top frame in web/vendor/", { source: "client", kind: "client", errno: "", topFrame: "web/vendor/xterm/xterm.js:t", component: "apad", sessions: 1 }, "uncertain"],
      ["no frame of APAD's", { source: "server", kind: "exception", errno: "", topFrame: "<other>", component: "apad", sessions: 1 }, "uncertain"],
      ["a hand-off that did not finish (no frames)", { source: "server", kind: "hook", errno: "", topFrame: "-", component: "apad", sessions: 1 }, "uncertain"],
      ["a fault in the reports part itself", { source: "server", kind: "exception", errno: "", topFrame: "server/faults.ts:add", component: "apad", sessions: 1 }, "uncertain"],
      ["an agent's report seen in one session", { source: "agent", kind: "agent-report", errno: "", topFrame: "-", component: "playbook", sessions: 1 }, "uncertain"],
      ["an agent's report seen in two sessions", { source: "agent", kind: "agent-report", errno: "", topFrame: "-", component: "playbook", sessions: 2 }, "playbook"],
      ["an agent's report naming the host program", { source: "agent", kind: "agent-report", errno: "", topFrame: "-", component: "host", sessions: 3 }, "claude-code"],
      ...ENV_ERRNOS.filter((e) => e !== "EACCES").map((e) => [`errno ${e}`, { source: "server", kind: "exception", errno: e, topFrame: apadTop, component: "apad", sessions: 1 }, "environment"] as [string, Parameters<typeof attribute>[0], string]),
    ];
    const wrong = cases.filter(([, f, want]) => attribute(f).who !== want).map(([w, f]) => `${w} → ${attribute(f).who}`);
    check(`attribution follows SPEC D123 section 5 (${cases.length} cases), each with a reason`, !wrong.length && cases.every(([, f]) => attribute(f).why.length > 10), wrong.join("; "));
    const e = fromError(Object.assign(new Error("no access"), { code: "EACCES", path: join(APAD_DIR, "server", "x") }), "exception");
    const e2 = fromError(Object.assign(new Error("no access"), { code: "EACCES", path: join(base, "x") }), "exception");
    check("a caught EACCES/EPERM says whether its path is inside the APAD folder", e.inApad === true && e2.inApad === false && e.errno === "EACCES", JSON.stringify([e.inApad, e2.inApad]));
  }
  { // SPEC D123 section 6
    const { j } = fresh();
    const a = j.add(rec(), "run-a", NOW), b = j.add(rec(), "run-a", NOW + H);
    const s1 = rowOf(j, a, NOW + H).state; j.add(rec(), "run-a", NOW + 2 * H);
    const s2 = rowOf(j, a, NOW + 2 * H).state; j.add(rec(), "run-b", NOW + 3 * H);
    const s3 = rowOf(j, a, NOW + 3 * H).state, s4 = rowOf(j, a, NOW + 3 * H + 7 * D).state;
    check("an exception: 2 occurrences → waiting; 3 in one run → waiting; a 4th in another run → ready; a week later (old ones out of the 7 days) → waiting again",
      a === b && s1 === "waiting" && s2 === "waiting" && s3 === "ready" && s4 === "waiting", JSON.stringify([s1, s2, s3, s4]));
    const c = j.add(rec({ kind: "crash", message: "server crash" }), "run-a", NOW), c1 = rowOf(j, c).state; j.add(rec({ kind: "crash", message: "server crash" }), "run-a", NOW + H);
    check("a crash: 1 → waiting; 2 (one run) → ready", c1 === "waiting" && rowOf(j, c, NOW + H).state === "ready", JSON.stringify([c1, rowOf(j, c, NOW + H).state]));
    const ag = { source: "agent" as const, kind: "agent-report" as const, errorClass: "", message: "", frames: [], component: "playbook" as const, defect: "wrong-rule" as const, where: "TE4" };
    const g = j.add(rec(ag), "s-1", NOW); j.add(rec(ag), "s-1", NOW + H);
    const g1 = rowOf(j, g, NOW + H); j.add(rec(ag), "s-2", NOW + 2 * H);
    check("an agent's report: twice in one session → held (not sure); in a second session → playbook, ready", g1.state === "held" && rowOf(j, g, NOW + 2 * H).who === "playbook" && rowOf(j, g, NOW + 2 * H).state === "ready", JSON.stringify([g1.state, rowOf(j, g, NOW + 2 * H)]));
    const k = j.add(rec({ kind: "session-end", frames: [], message: "Claude Code ended on its own" }), "s-1", NOW);
    for (const t of [1, 2, 3, 4]) j.add(rec({ kind: "session-end", frames: [], message: "Claude Code ended on its own" }), `s-${t}`, NOW + t * H);
    check("a session that ended on its own, 5 times in 4 sessions: never ready to send (not APAD's: Claude Code)", rowOf(j, k, NOW + 5 * H).state === "claude-code", JSON.stringify(rowOf(j, k, NOW + 5 * H)));
    const v = j.add(rec({ errno: "ENOSPC", message: "no space left on device" }), "r1", NOW); for (const t of [1, 2, 3]) j.add(rec({ errno: "ENOSPC", message: "no space left on device" }), `r${t}`, NOW + t * H);
    check("a full disk, 4 times in 3 runs: never ready to send (not APAD's: this computer)", rowOf(j, v, NOW + 4 * H).state === "environment", JSON.stringify(rowOf(j, v, NOW + 4 * H)));
    const d1 = j.add(rec({ message: "port 7717 refused" }), "r", NOW), d2 = j.add(rec({ message: "port 7718 refused" }), "r", NOW);
    check("one signature per kind of fault: numbers in the message do not split it", d1 === d2 && /^v1-[0-9a-f]{12}$/.test(d1), `${d1} ${d2}`);
  }
  { // persistence + file mode
    const { d, j } = fresh();
    const s = j.add(rec(), "run-a", NOW); j.add(rec(), "run-b", NOW + H);
    const again = new FaultJournal(d, PL, V), r = rowOf(again, s, NOW + H);
    const mode = WIN ? 0o600 : statSync(join(d, "faults", "journal.json")).mode & 0o777;
    j.add(rec(), "run-c", NOW + 2 * H);
    check("the journal is kept across a restart (counts, runs, first seen) and is private to this user (0600)", r?.count === 2 && r.sessions === 2 && r.firstSeen === NOW && mode === 0o600 && rowOf(new FaultJournal(d, PL, V), s, NOW + 2 * H).state === "ready",
      JSON.stringify({ r, mode: mode.toString(8) }));
    const { d: d2 } = fresh(); mkdirSync(join(d2, "faults"), { recursive: true }); require("node:fs").writeFileSync(join(d2, "faults", "journal.json"), "{garbage");
    const g = new FaultJournal(d2, PL, V); g.add(rec(), "r", NOW);
    check("an unreadable journal starts empty and is replaced by a good one", JSON.parse(readFileSync(join(d2, "faults", "journal.json"), "utf8")).v === 1 && g.rows(NOW).length === 1, readFileSync(join(d2, "faults", "journal.json"), "utf8").slice(0, 100));
  }
  { // storm breaker (distinct signatures: words of the vocabulary, as a report keeps them)
    const WORDS = ["access", "argument", "array", "buffer", "connection", "directory", "element", "iterator", "module", "operand", "socket"];
    const { j } = fresh();
    for (let i = 0; i < 10; i++) j.add(rec({ message: `fault ${WORDS[i]}` }), "r", NOW + i * 60_000);
    const p10 = j.pausedUntil(NOW + 10 * 60_000);
    for (let i = 0; i < 5; i++) j.add(rec({ errno: "ENOSPC", message: `disk ${WORDS[i]}` }), "r", NOW + 11 * 60_000);
    const pEnv = j.pausedUntil(NOW + 11 * 60_000);
    j.add(rec({ message: `fault ${WORDS[10]}` }), "r", NOW + 12 * 60_000);
    const p11 = j.pausedUntil(NOW + 12 * 60_000), later = j.pausedUntil(NOW + 12 * 60_000 + 25 * H);
    const { j: j2 } = fresh(); for (let i = 0; i < 11; i++) j2.add(rec({ message: `fault ${WORDS[i]}` }), "r", NOW + i * 7 * 60_000);
    check("storm breaker: more than 10 new reportable signatures within an hour pause sending for 24 h; faults of this computer do not count; spread over more than an hour no pause",
      p10 === 0 && pEnv === 0 && p11 === NOW + 12 * 60_000 + 24 * H && later === 0 && j2.pausedUntil(NOW + 70 * 60_000) === 0, JSON.stringify({ p10, pEnv, p11, later }));
  }
  { // run mark
    const d = join(base, "run"); mkdirSync(d);
    const a = new RunMark(d, 11, NOW), a0 = a.start(); // first start ever
    const b = new RunMark(d, 12, NOW + 1), b0 = b.start(); // a ended without a clean stop
    b.clean(); const c = new RunMark(d, 13, NOW + 2), c0 = c.start(); c.crashed();
    const e = new RunMark(d, 14, NOW + 3), e0 = e.start();
    check("run mark: the first start finds nothing; a start after a run that neither stopped cleanly nor crashed names that run; after a clean stop or a recorded crash nothing",
      a0 === null && b0 === a.run && c0 === null && e0 === null, JSON.stringify([a0, b0, c0, e0]));
  }
  await serverPart();
} finally {
  for (const p of procs) try { p.kill("SIGKILL"); } catch {}
  rmSync(base, { recursive: true, force: true });
}

// ---- the capture points of a real server (SPEC D123 S3): test switches APAD_TEST_FAULT and a stand-in Claude Code ----
async function serverPart() {
  const S = join(base, "srv"), home = join(S, "home"), st = join(S, "state"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts"), crashNow = join(S, "crash-now");
  for (const d of [home, st, join(root, "quick-proj"), join(root, "crash-proj"), join(root, "closed-proj")]) mkdirSync(d, { recursive: true });
  // the stand-in: answers the probe; in quick-proj it stops at once while APAD's options are on its command line and runs
  // without them; in crash-proj it runs until told, then ends with an error code; elsewhere it runs until closed
  require("node:fs").writeFileSync(fake, `const a = process.argv.slice(2), here = require("node:path").basename(process.cwd());
if (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }
if (a[0] === "--help") { console.log("Usage: claude [options]\\nOptions:\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt-file\\n  --allowedTools\\n  --disallowedTools"); process.exit(0); }
if (a[0] === "auth") { console.log('{"loggedIn":true,"authMethod":"claude.ai"}'); process.exit(0); }
if (here === "quick-proj" && a.includes("--settings")) { console.log("refusing an option"); process.exit(3); }
console.log("stand-in Claude Code running");
setInterval(() => { if (here === "crash-proj" && require("node:fs").existsSync(${JSON.stringify(crashNow)})) process.exit(7); }, 100);
`);
  require("node:fs").writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n`);
  const env = (fault: string): Record<string, string> => {
    const e: Record<string, string> = { ...process.env as any, APAD_TEST: "1", APAD_TEST_FAULT: fault, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1",
      APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_TEST_WRITE_TRACE: "" };
    if (!require("node:fs").existsSync(join(APAD_DIR, "agentic-pipeline-playbook", "templates", "project"))) e.APAD_PLAYBOOK_DIR = join(APAD_DIR, "server", "fixtures", "playbook");
    delete e.CLAUDE_CONFIG_DIR; delete e.APAD_GUI_LOG;
    return e;
  };
  const QUICK = WIN ? 8000 : 4000;
  async function start(fault: string) {
    rmSync(join(st, "url"), { force: true });
    const p = Bun.spawn([process.execPath, join(APAD_DIR, "server", "main.ts"), "--config", cfg, "--state", st], { env: env(fault), stdout: "pipe", stderr: "pipe", stdin: "ignore", windowsHide: true } as any);
    procs.push(p);
    let log = ""; const dec = new TextDecoder();
    for (const s of [p.stdout, p.stderr]) void (async () => { for await (const c of s as any) log += dec.decode(c); })();
    let dead = false; void p.exited.then(() => { dead = true; });
    for (let i = 0; i < 300 && !require("node:fs").existsSync(join(st, "url")) && !dead; i++) await Bun.sleep(100);
    const up = require("node:fs").existsSync(join(st, "url"));
    const b = up ? readFileSync(join(st, "url"), "utf8").trim().replace(/\/\?token=.*/, "") : "", tok = up ? readFileSync(join(st, "token"), "utf8").trim() : "";
    const H = { authorization: "Bearer " + tok, "content-type": "application/json", origin: b };
    const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(b + path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) }); let j: any = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
    return { p, up, call, log: () => log, rows: async () => ((await call("GET", "/api/faults")).j?.faults ?? []) as any[] };
  }
  const stop = async (s: Awaited<ReturnType<typeof start>>) => { await s.call("POST", "/api/stop").catch(() => null); for (let i = 0; i < 100 && s.p.exitCode === null; i++) await Bun.sleep(100); };
  const find = (rows: any[], f: (r: any) => boolean) => rows.find(f) ?? null;

  // 1: an API route throws (G1); sessions: a quick exit whose reduced retry runs (G5), Claude Code ending on its own (G6),
  // a session closed by the user (no fault)
  const s1 = await start("api");
  if (!s1.up) { check("server: the test server started", false, s1.log().slice(-800)); return; }
  const h = await s1.call("GET", "/api/health");
  const quick = (await s1.call("POST", "/api/sessions", { path: join(root, "quick-proj") })).j?.session;
  const crash = (await s1.call("POST", "/api/sessions", { path: join(root, "crash-proj") })).j?.session;
  const closed = (await s1.call("POST", "/api/sessions", { path: join(root, "closed-proj") })).j?.session;
  let qi: any = null; for (let i = 0; i < 60 && !(qi = ((await s1.call("GET", "/api/sessions")).j?.sessions ?? []).find((x: any) => x.id === quick?.id && x.state === "ended")); i++) await Bun.sleep(100);
  const retry = qi?.quickExit ? (await s1.call("POST", `/api/sessions/${quick.id}/retry-reduced`, { cols: 100, rows: 30 })).j?.session : null;
  await Bun.sleep(QUICK + 1500); // past the quick-exit time: the crash is not a quick exit, the reduced retry "runs"
  require("node:fs").writeFileSync(crashNow, "");
  if (closed) await s1.call("POST", `/api/sessions/${closed.id}/kill`);
  if (retry) await s1.call("DELETE", `/api/sessions/${retry.id}`); // dismissed while running: ended by APAD, not a fault
  let ci: any = null; for (let i = 0; i < 60 && !(ci = ((await s1.call("GET", "/api/sessions")).j?.sessions ?? []).find((x: any) => x.id === crash?.id && x.state === "ended")); i++) await Bun.sleep(100);
  await Bun.sleep(400);
  const r1 = await s1.rows();
  const api = find(r1, (r) => r.kind === "exception" && r.topFrame === "server/main.ts:testFaultThrow");
  check("server: an API route that throws (APAD_TEST_FAULT=api) → its answer says so, the fault is listed: exception, TypeError, top frame server/main.ts:testFaultThrow, APAD's, waiting for a repeat",
    h.status === 500 && /APAD could not do that/.test(h.j?.error ?? "") && api?.errorClass === "TypeError" && api.who === "apad" && api.state === "waiting" && /^v1-[0-9a-f]{12}$/.test(api.sig), JSON.stringify({ h, api }));
  const g5 = find(r1, (r) => r.kind === "session-start");
  check("server: a session that stopped right away with APAD's options and runs without them (a stand-in Claude Code) → session-start, APAD's",
    !!qi?.quickExit && retry?.reduced === true && g5?.who === "apad" && g5.count === 1, JSON.stringify({ qi: qi && { quickExit: qi.quickExit }, retry: retry && { reduced: retry.reduced }, g5 }));
  const ends = r1.filter((r) => r.kind === "session-end");
  check("server: a stand-in Claude Code that ends on its own with an error code → Claude Code's, never ready to send; a session closed by the user and one dismissed while running add nothing",
    ci?.exitCode === 7 && ends.length === 1 && ends[0].who === "claude-code" && ends[0].state === "claude-code" && ends[0].count === 1, JSON.stringify({ ci: ci && { exitCode: ci.exitCode, endReason: ci.endReason }, ends }));
  await stop(s1);

  // 2: a crash nobody catches (G2), twice: recorded before the server ends as Bun ends it (exit 1); a crash is ready at 2
  const codes: (number | null)[] = [], logs: string[] = [];
  for (const _ of [1, 2]) { const s = await start("uncaught"); for (let i = 0; i < 100 && s.p.exitCode === null; i++) await Bun.sleep(100); codes.push(s.p.exitCode); logs.push(s.log()); }
  // 3: the health program crashes (G9); then the server is killed (no clean stop) and the next start says the last run ended unexpectedly
  const s3 = await start("health");
  const h3 = await s3.call("GET", "/api/health");
  const r3 = await s3.rows();
  const crashRow = find(r3, (r) => r.kind === "crash" && r.topFrame === "server/main.ts:testFaultThrow"), health = find(r3, (r) => r.topFrame === "server/doctor.ts:healthTestFault");
  check("server: an uncaught error (APAD_TEST_FAULT=uncaught) ends the server with exit 1 and its error on stderr, recorded first; twice → crash, APAD's, ready to send",
    codes.every((c) => c === 1) && logs.every((l) => l.includes("test fault switch: forced exception")) && crashRow?.count === 2 && crashRow.sessions === 2 && crashRow.state === "ready" && !find(r3, (r) => /ended unexpectedly/.test(r.message)),
    JSON.stringify({ codes, crashRow, log: logs[0].slice(-300) }));
  check("server: the health program crashing (APAD_TEST_FAULT=health) → its answer says it could not run, the fault is listed with the health program's own frame, TypeError, APAD's",
    h3.status === 500 && health?.errorClass === "TypeError" && health.who === "apad" && api && !!find(r3, (r) => r.sig === api.sig), JSON.stringify({ h3, health }));
  s3.p.kill("SIGKILL"); for (let i = 0; i < 50 && s3.p.exitCode === null && s3.p.signalCode === null; i++) await Bun.sleep(100);
  const s4 = await start("");
  const r4 = await s4.rows(), gone = find(r4, (r) => r.kind === "crash" && /ended unexpectedly/.test(r.message));
  check("server: a start after a server that was killed (no clean stop, no crash record) → \"ended unexpectedly\", held: not sure it is APAD's; a clean stop before adds nothing",
    gone?.who === "uncertain" && gone.state === "held" && gone.count === 1, JSON.stringify(r4.map((r) => [r.kind, r.message, r.count])));
  await stop(s4);
  const s5 = await start("");
  const again = find(await s5.rows(), (r) => r.kind === "crash" && /ended unexpectedly/.test(r.message));
  check("server: after a clean stop the next start records nothing new", again?.count === 1, JSON.stringify(again));
  await stop(s5);
}
const failed = results.filter((r) => !r).length;
console.log(`faults: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
