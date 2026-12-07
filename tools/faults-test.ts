// bun tools/faults-test.ts [-v] — D122 problem reports, the local half (server/faults.ts), both systems, headless, no
// network, ~1 s: the record check (malformed and oversized records dropped and counted), stack frames of either system,
// the attribution table of SPEC D122 section 5, the thresholds of section 6, the storm breaker, the journal kept across
// a restart, and the run mark that tells an unexpected end. One line per check; selftest phase `faults` reads them.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attribute, FaultJournal, framesOf, fromError, mapFrame, parseRecord, places, RunMark, ENV_ERRNOS, type FaultRecord, type Places } from "../server/faults";
import { APAD_DIR, programList } from "../server/layout";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const verbose = process.argv.includes("-v"), WIN = process.platform === "win32";
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} faults: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1500)}` : ""}`); };

const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-faults-test-")));
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0), H = 3600_000, D = 24 * H;
// a stand-in APAD folder of either system: the real program list, a root in the other system's form too
const PL: Places = places(APAD_DIR, join(APAD_DIR, "agentic-pipeline-playbook"));
const WPL: Places = { apadDir: "C:\\Users\\someone\\Desktop\\APAD", playbookDir: "C:\\Users\\someone\\Desktop\\APAD\\agentic-pipeline-playbook", list: programList(APAD_DIR) };
const rec = (o: Partial<FaultRecord> = {}): FaultRecord => ({ v: 1, source: "server", kind: "exception", errorClass: "TypeError", errno: "", message: "x is not a function", frames: [`${join(APAD_DIR, "server", "main.ts")}:api`], where: "", time: NOW, ...o });
let n = 0;
const fresh = (pl = PL) => { const d = join(base, `s${n++}`); mkdirSync(d, { recursive: true }); return { d, j: new FaultJournal(d, pl) }; };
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
    check("dropped records are counted, the count is kept across a restart and is never a fault row", new FaultJournal(d, PL).bad === 2 && new FaultJournal(d, PL).rows().length === 0, String(new FaultJournal(d, PL).bad));
  }
  { // frames of either system and of Python; the engine's own frames left out
    let real = ""; try { (function testThrower() { throw new TypeError("boom"); })(); } catch (e) { real = (e as Error).stack ?? ""; }
    const own = framesOf(real), mapped = own.map((f) => mapFrame(f, PL));
    const win = framesOf("TypeError: boom\n    at ended (C:\\Users\\someone\\Desktop\\APAD\\server\\sessions.ts:311:9)\n    at <anonymous> (native:1:2)\n    at C:\\Users\\someone\\Desktop\\APAD\\server\\main.ts:12:3\n    at processTicksAndRejections (native:7:39)");
    const py = framesOf('Traceback (most recent call last):\n  File "/home/someone/APAD/agentic-pipeline-playbook/bin/lock", line 40, in main\n  File "/usr/lib/python3.12/json/__init__.py", line 3, in loads\nValueError: x');
    check("frames: this system's stack names this test file and function; a Windows stack maps to APAD's own files on either system; engine frames left out; Python frames read",
      mapped[0] === "tools/faults-test.ts:testThrower" && win.length === 2 && mapFrame(win[0], WPL) === "server/sessions.ts:ended" && mapFrame(win[1], WPL) === "server/main.ts:<anonymous>"
        && mapFrame(py[0], places("/home/someone/APAD", "/home/someone/APAD/agentic-pipeline-playbook")) === "bin/lock:main" && mapFrame(py[1], PL) === "<other>",
      JSON.stringify({ mapped, win, py }));
    const outside = [WIN ? "D:\\Projects\\mine\\x.ts:f" : "/home/someone/Projects/mine/x.ts:f", "C:\\Users\\someone\\Desktop\\APADX\\server\\main.ts:f", `${APAD_DIR}/server/../../elsewhere/server/main.ts:f`, `${join(APAD_DIR, "PERSONAL", "x.ts")}:f`];
    check("frames outside APAD's program files (a project, a look-alike folder, a path with .., the personal folder) map to <other>", outside.every((f) => mapFrame(f, PL) === "<other>" && mapFrame(f, WPL) === "<other>"), JSON.stringify(outside.map((f) => [mapFrame(f, PL), mapFrame(f, WPL)])));
  }
  { // SPEC D122 section 5, row by row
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
    check(`attribution follows SPEC D122 section 5 (${cases.length} cases), each with a reason`, !wrong.length && cases.every(([, f]) => attribute(f).why.length > 10), wrong.join("; "));
    const e = fromError(Object.assign(new Error("no access"), { code: "EACCES", path: join(APAD_DIR, "server", "x") }), "exception");
    const e2 = fromError(Object.assign(new Error("no access"), { code: "EACCES", path: join(base, "x") }), "exception");
    check("a caught EACCES/EPERM says whether its path is inside the APAD folder", e.inApad === true && e2.inApad === false && e.errno === "EACCES", JSON.stringify([e.inApad, e2.inApad]));
  }
  { // SPEC D122 section 6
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
    const again = new FaultJournal(d, PL), r = rowOf(again, s, NOW + H);
    const mode = WIN ? 0o600 : statSync(join(d, "faults", "journal.json")).mode & 0o777;
    j.add(rec(), "run-c", NOW + 2 * H);
    check("the journal is kept across a restart (counts, runs, first seen) and is private to this user (0600)", r?.count === 2 && r.sessions === 2 && r.firstSeen === NOW && mode === 0o600 && rowOf(new FaultJournal(d, PL), s, NOW + 2 * H).state === "ready",
      JSON.stringify({ r, mode: mode.toString(8) }));
    const { d: d2 } = fresh(); mkdirSync(join(d2, "faults"), { recursive: true }); require("node:fs").writeFileSync(join(d2, "faults", "journal.json"), "{garbage");
    const g = new FaultJournal(d2, PL); g.add(rec(), "r", NOW);
    check("an unreadable journal starts empty and is replaced by a good one", JSON.parse(readFileSync(join(d2, "faults", "journal.json"), "utf8")).v === 1 && g.rows(NOW).length === 1, readFileSync(join(d2, "faults", "journal.json"), "utf8").slice(0, 100));
  }
  { // storm breaker
    const { j } = fresh();
    for (let i = 0; i < 10; i++) j.add(rec({ message: `fault ${"abcdefghij"[i]}` }), "r", NOW + i * 60_000);
    const p10 = j.pausedUntil(NOW + 10 * 60_000);
    for (let i = 0; i < 5; i++) j.add(rec({ errno: "ENOSPC", message: `disk ${"abcde"[i]}` }), "r", NOW + 11 * 60_000);
    const pEnv = j.pausedUntil(NOW + 11 * 60_000);
    j.add(rec({ message: "fault k" }), "r", NOW + 12 * 60_000);
    const p11 = j.pausedUntil(NOW + 12 * 60_000), later = j.pausedUntil(NOW + 12 * 60_000 + 25 * H);
    const { j: j2 } = fresh(); for (let i = 0; i < 11; i++) j2.add(rec({ message: `fault ${"abcdefghijk"[i]}` }), "r", NOW + i * 7 * 60_000);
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
} finally {
  rmSync(base, { recursive: true, force: true });
}

const failed = results.filter((r) => !r).length;
console.log(`faults: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
