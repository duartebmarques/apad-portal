// bun tools/flow-test.ts [-v] — D123 (p): what APAD is doing is recorded, and an endless loop, a repeating flow and a wait that
// never ends each give one local record with flow, steps and wait; a slow, loaded or slept computer gives none; the watcher can
// neither end the server nor stop it. Both systems, headless, no network; selftest phase `flows`. The judge gets its looks as
// data; a real server is asked with planted standstills, each as long as the test's file is there and two minutes at most, and
// its looks count as on time, with a share of the processor the test names, however loaded this computer is (APAD_TEST_LOOK_SHARE).
import "./help";
import { checker } from "./suite";
import { alive, OwnPids, until } from "./wait";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { answers } from "../server/cli";
import { FaultJournal, parseRecord, endedByUser, marked, places, RunMark } from "../server/faults";
import { FLOWS } from "../server/flows";
import { inRow, Judge, LOOK_MS, type Finding, type Look } from "../server/flow-judge";
import { cpuOf, now, used } from "../server/flow-watch";
import { APAD_DIR, programFiles, where } from "../server/layout";
import { quietNetSelf, run } from "../server/os";
import * as R from "../server/recorder";
import { CHILDREN, type Seen } from "../server/report-schema";
import { HookWatch, noteFrozen, seenFault, stallOf, stallsDir, takeStalls, watch } from "../server/stalls";
import { hookFlow } from "../server/hookmark";
import { freshVocab } from "./report-fixture";
import { startTestServer } from "./test-server";
await quietNetSelf();
process.env.APAD_TEST = "1";

const results: boolean[] = [], check = checker("flows", results), J = JSON.stringify, pids = new OwnPids();
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-flow-test-"))), FRESH = await freshVocab(APAD_DIR), V = FRESH.vocab, PL = places(APAD_DIR, join(APAD_DIR, "agentic-pipeline-playbook"));
const at = (name: string) => R.flowNames.indexOf(name);
const r_ = () => R.read(R.memory); let n = 0; const journal = () => { const d = join(base, `j${n++}`); mkdirSync(d); return { d, j: new FaultJournal(d, PL, V) }; };

try {
  { // the memory
    const r = () => R.read(R.memory), a = r();
    const f = R.flow("notes-round"), b = r(); f.step("open"); f.step("sync"); const c = r(), g = R.flow("git-check"), over = R.waiting("git", { flow: g, child: "git", pid: 77 }), d = r();
    await Bun.sleep(1); const e = r(); over(); const h = r(); over(); g.end("same"); g.step("tell"); g.end("done"); f.end("done"); const i = r();
    check("a flow stands at its first step when it begins, each step moves it on, a wait names its flow, its limit and its program, and all are gone at their end; an ended flow marks nothing more",
      b.now?.step === "look" && J(c.last.slice(-3).map((x) => x.step)) === J(["look", "open", "sync"]) && J(d.open.map((x) => `${x.flow}:${x.step}`)) === J(["notes-round:sync", "git-check:look"]) && d.waits.length === 1 && J({ ...d.waits[0], id: 0 }) === J({ id: 0, wait: "git", flow: "git-check", limit: 120, child: "git", pid: 77, still: false })
      && !i.open.length && !i.waits.length && i.last.length === h.last.length && i.begun[at("git-check")] === a.begun[at("git-check")] + 1 && i.good[at("git-check")] === a.good[at("git-check")] && i.good[at("notes-round")] === a.good[at("notes-round")] + 1, J({ b: b.now, d: d.waits, open: i.open }));
    check("where the main thread is at work is known until it waits, and again right after a flow's wait has ended", d.now?.flow === "git-check" && e.now === null && h.now?.flow === "git-check", J([d.now, e.now, h.now]));
    const many = Array.from({ length: 200 }, () => R.flow("usage")), waits = Array.from({ length: 200 }, () => R.waiting("git")), full = r(); for (const x of many) x.step("sum"); const k = r(); for (const x of many) x.end(); for (const x of waits) x(); const l = r();
    check("more flows and waits than there is room for are left out, and disturb nothing", full.open.length === 64 && full.waits.length === 64 && k.last.length === 128 && k.last.every((x) => x.flow === "usage" && x.step === "sum") && !l.open.length && !l.waits.length, J([full.open.length, full.waits.length]));
    const first = R.flow("usage"); first.end(); const second = R.flow("git-check"); first.end(); check("a flow ended twice does not end the one that has its place now", r().open.length === 1 && r().open[0].flow === "git-check"); second.end();
    const threw = (x: () => void) => { try { x(); return ""; } catch (y) { return (y as Error).message; } }, bad = [() => R.flow("nosuch"), () => R.waiting("nosuch"), () => { const x = R.flow("usage"); try { x.step("nosuch"); } finally { x.end(); } }];
    const inTest = bad.map(threw); process.env.APAD_TEST = "0"; const released = bad.map(threw); process.env.APAD_TEST = "1";
    check("a name that is not in the table fails a test run and is left out in a release", inTest.every((x) => /not in the table/.test(x)) && released.every((x) => !x) && !r().open.length, J([inTest, released]));
    check("the names of the programs waited for are the report's", J(R.CHILD_NAMES) === J(CHILDREN));
    const names = [["/usr/bin/git", "git"], ["C:\\Program Files\\Git\\cmd\\git.exe", "git"], ["gh", "github-cli"], ["claude.cmd", "claude"], ["py", "python"], ["/x/python3.12", "python"], ["powershell.exe", "other-program"], ["/home/someone/my secret tool", "other-program"]].map(([p, want]) => { const o = R.program([p, "word"]), w = r().waits[0]; o(); return w?.wait === want && w.limit === FLOWS.waits.get(want)!.limit; });
    check("a program is known by its name alone, on both systems' paths", names.every(Boolean), J(names));
    const ticks: string[] = []; const t = R.every("usage", 5, (x) => { ticks.push(r().open.map((y) => y.flow).join()); x.step("sum"); }); await until(() => ticks.length >= 2, 0, 5); clearInterval(t); const failing = R.every("usage", 5, async () => { ticks.push("async"); return "done"; }); const g0 = r().good[at("usage")]; await until(() => r().good[at("usage")] > g0, 0, 5); clearInterval(failing);
    check("a timer that is a flow begins and ends it, also when its work goes on after it returned", ticks[0] === "usage" && await until(() => !r().open.length, 0, 5), J(ticks));
  }
  { // the waits every program goes through
    const seen: string[] = [], look = () => R.read(R.memory).waits.map((w) => `${w.wait} ${w.limit}${w.still ? " still" : ""}`).join(), env = process.env, bun = process.execPath;
    const ok = await run([bun, "-e", ""], { env, timeout: 200_000, started: () => { seen.push(look()); } }), none = await run([join(base, "no-such-program")], { env, timeout: 1000, quiet: true }), cut = await run([bun, "-e", "setInterval(() => {}, 1000)"], { env, timeout: 300, quiet: true });
    check("run(): the program is waited for while it runs, with the longer of its own limit and the table's; the wait is over when it ended, did not start or was cut off", ok.code === 0 && none.code === 127 && cut.killed && J(seen) === J(["other-program 200"]) && !look(), J([seen, look(), ok.code, none.code]));
    const spawn = Bun.spawnSync, sleep = Bun.sleepSync; (Bun as any).spawnSync = (...a: any[]) => { seen.push(look()); return spawn.apply(Bun, a as any); }; (Bun as any).sleepSync = (ms: number) => { seen.push(look()); sleep(ms); };
    seen.length = 0; R.markStandstills(); R.markStandstills();
    const r1 = Bun.spawnSync([bun, "-e", "process.exit(3)"], { timeout: 300_000 } as any), r2 = Bun.spawnSync({ cmd: [bun, "-e", ""], stdout: "ignore" } as any); Bun.sleepSync(1); Bun.sleepSync(1); const ids = R.read(R.memory).waits.map((w) => w.id); Bun.sleepSync(1);
    const same = J(ids) === J(R.read(R.memory).waits.map((w) => w.id)); let threw = false; try { Bun.spawnSync([join(base, "no-such-program")]); } catch { threw = true; }
    await until(() => !look(), 0, 5);
    check("the calls that stop the server are marked once each, give what they gave before, also an error; short naps in a row are one wait, over when the event loop turns",
      r1.exitCode === 3 && r2.exitCode === 0 && threw && same && ids.length === 1 && J(seen.slice(0, 3)) === J(["other-program 300 still", "other-program 120 still", "file-lock 60 still"]) && !look(), J(seen));
  }
  { // the judge, given its looks as data
    type Made = Partial<Look> & { gap?: number; share?: number };
    /** `n` looks: `f(i)` says what differs from a healthy idle server (the loop turns, 1 % of a core, looks on time). */
    const looks = (count: number, f: (i: number) => Made): Finding[] => {
      const j = new Judge(), zero = R.flowNames.map(() => 0), out: Finding[] = []; let t = 0, cpu = 0;
      for (let i = 0; i < count; i++) { const { gap = LOOK_MS, share = 1, ...x } = f(i); t += gap; cpu += (gap * share) / 100; out.push(...j.look({ turns: i, moves: 0, acts: 0, user: 0, now: null, last: [], open: [], waits: [], begun: zero, good: zero, memory: 0.2, ...x, at: t, cpu })); }
      return out;
    };
    const signs = (f: Finding[]) => f.map((x) => `${x.what} ${x.seen.sign}`).join(), S = (flow: string, step: string) => ({ flow, step }), stuck = { turns: 5 }, wait = (o = {}) => ({ id: 9, wait: "git", flow: "git-check", limit: 120, child: "git", pid: 5, still: false, ...o });
    const count = (flow: string, x: number) => R.flowNames.map((y) => (y === flow ? x : 0));
    // each of these must be found
    const step = looks(20, (i) => (i < 5 ? {} : { ...stuck, share: 99, now: S("notes-round", "sync"), last: [S("usage", "look"), S("notes-round", "sync")] }));
    check("a loop inside a step: found after 30 s of looks on time, with the step it is in, once", signs(step) === "found loop-in-step" && step[0].stands && step[0].seen.flow === "notes-round" && J(step[0].seen.steps!.at(-1)) === J({ flow: "notes-round", step: "sync", times: 1 }) && step[0].seen.processor! > 90, J(step));
    check("a loop five looks long is not one yet", !looks(11, (i) => (i < 5 ? {} : i < 10 ? { turns: 4, share: 99 } : {})).length);
    const steps = looks(20, (i) => (i < 5 ? {} : { ...stuck, share: 99, moves: i * 1000, now: S("notes-round", "open"), last: [S("usage", "look"), S("notes-round", "sync"), S("notes-round", "sync"), S("notes-round", "open")] }));
    check("a loop over steps: found with the flow most of the steps are of", signs(steps) === "found loop-over-steps" && steps[0].seen.flow === "notes-round" && steps[0].seen.steps![1].times === 2, J(steps));
    const unknown = looks(20, (i) => (i < 5 ? {} : { ...stuck, share: 99, last: [S("usage", "look")], open: [{ id: 1, ...S("git-check", "fetch") }] }));
    check("a loop after a wait, where nothing says whose it is: no flow is blamed; the last steps and what was open are there", signs(unknown) === "found loop-in-step" && unknown[0].seen.flow === undefined && J(unknown[0].seen.open) === J(["git-check"]) && unknown[0].seen.steps!.length === 1, J(unknown));
    const long = looks(150, (i) => (i < 5 || i > 140 ? { turns: i } : { ...stuck, share: 99, now: S("usage", "sum"), last: [S("usage", "sum")] }));
    check("a standstill is written again when it enters the next range of time, and once when it is over", signs(long) === "found loop-in-step,more loop-in-step,more loop-in-step,over loop-in-step" && long[3].seen.ended === "by-itself" && long[3].seen.lasted! >= 600_000, signs(long));
    const w = looks(100, (i) => ({ turns: i, waits: i < 5 ? [] : [wait()], last: [S("git-check", "fetch")] }));
    check("a wait that outlives twice its limit and half a minute: found once, with its name, flow, steps and program", signs(w) === "found waiting" && w[0].kind === "wait" && J(w[0].seen.wait) === J({ name: "git", state: "over" }) && w[0].seen.flow === "git-check" && w[0].seen.lasted! > 270_000 && w[0].seen.lasted! < 290_000 && w[0].child?.pid === 5 && !w[0].stands, J(w));
    const sync = looks(100, (i) => ({ turns: i < 5 || i > 90 ? i : 5, waits: i < 5 || i > 90 ? [] : [wait({ still: true, flow: "" })] }));
    check("the same with the whole server standing still for it: the wait, not \"stood still\", and its end", signs(sync) === "found waiting,over waiting" && sync[0].stands && sync[0].seen.flow === undefined, J(sync));
    const ended = looks(400, (i) => ({ turns: i < 5 || i > 200 ? i : 5, share: i < 5 || i > 200 ? 1 : 99, waits: i < 3 || i > 201 ? [] : [wait({ wait: "claude", limit: 60 })] }));
    check("a wait whose program ended while the server stood still in a loop: the loop, and no second record of a wait nobody could end", [...new Set(ended.map((x) => x.seen.sign))].join() === "loop-in-step", signs(ended));
    check("one standstill gives one record, whatever is open in it", signs(looks(100, (i) => (i < 5 ? {} : { ...stuck, share: 99, waits: [wait({ still: true })] })).filter((x) => x.what === "found")) === "found loop-in-step");
    const rep = looks(200, (i) => ({ turns: i, begun: count("git-check", i * 5), last: [S("git-check", "look")] }));
    check("a flow that begins more often than its line allows, and nothing comes of it: found once in an hour", signs(rep) === "found repeat" && rep[0].kind === "repeat" && rep[0].seen.flow === "git-check", J(rep));
    const busy = looks(70, (i) => ({ turns: i, share: 95 })); check("busy for five minutes with nothing asked: found", signs(busy) === "found busy" && busy[0].seen.processor! > 90 && !busy[0].stands, J(busy));
    check("a server that stands still for two minutes with no work and no wait it knows: found as that", signs(looks(40, (i) => (i < 5 ? {} : { ...stuck, share: 0.5 }))) === "found blocked");
    check("much memory: found once", signs(looks(30, () => ({ memory: 3.5 }))) === "found memory");
    // none of these may be
    const none: Record<string, Finding[]> = {
      "an idle server for a day": looks(17_280, (i) => ({ turns: i, begun: count("turns", i * 5) })),
      "a slow computer: 20 s of honest work at a time": looks(400, (i) => ({ turns: Math.floor(i / 4), share: 99, acts: i })),
      "a loaded computer: every look late, the loop far behind": looks(400, (i) => ({ turns: Math.floor(i / 30), gap: 9000, share: 60 })),
      "a loaded computer: the server gets a third of a core and does not come round": looks(400, () => ({ ...stuck, share: 33 })),
      "a computer that sleeps every minute, a wait open": looks(400, (i) => ({ turns: i, gap: i % 12 ? LOOK_MS : 8 * 3600_000, waits: [wait({ id: Math.floor(i / 40) })] })),
      "one night's sleep in the middle of a git call": looks(12, (i) => ({ turns: i, gap: i === 6 ? 9 * 3600_000 : LOOK_MS, waits: i < 2 || i > 9 ? [] : [wait()] })),
      "asleep in the middle of honest work": looks(12, (i) => ({ turns: i < 4 ? i : i < 8 ? 4 : i, gap: i === 6 ? 9 * 3600_000 : LOOK_MS, share: i === 6 ? 0 : 99 })),
      "a paused virtual machine, a flow's timers after it": looks(300, (i) => ({ turns: i, gap: i % 50 ? LOOK_MS : 600_000, begun: count("usage", i * 5 + Math.floor(i / 50) * 5) })),
      "looks two seconds late, a timer that keeps its time": looks(600, (i) => ({ turns: i, gap: 7000, begun: count("usage", i * 7) })),
      "a wait that may last (the user's)": looks(4000, (i) => ({ turns: i, waits: [wait({ wait: "window", limit: 0 })] })),
      "a wait just within twice its limit": looks(54, (i) => ({ turns: i, waits: [wait()] })),
      "many short waits, one after the other": looks(1000, (i) => ({ turns: i, waits: [wait({ id: i })] })),
      "a flow that repeats and gets somewhere": looks(300, (i) => ({ turns: i, begun: count("git-check", i * 5), good: count("git-check", Math.floor(i / 30)) })),
      "a user who presses the same button all the time": looks(300, (i) => ({ turns: i, begun: count("git-check", i * 5), user: i })),
      "a busy server that answers requests": looks(300, (i) => ({ turns: i, share: 95, acts: i })),
      "a busy server asked for something every 15 s": looks(400, (i) => ({ turns: i, share: 95, acts: Math.floor(i / 3) })),
      "a busy server with a download that moves on": looks(300, (i) => ({ turns: i, share: 95, good: count("update", i) })),
      "four busy minutes, a pause, four more": looks(110, (i) => ({ turns: i, share: i === 55 ? 5 : 95 })),
      "a program waited for with the server standing still, within its limit": looks(50, (i) => (i < 3 ? {} : i < 48 ? { ...stuck, share: 0, waits: [wait({ still: true })] } : { turns: i })),
      "much memory for a moment": looks(30, (i) => ({ memory: i % 6 ? 3.5 : 0.5 })),
    };
    for (const [what, f] of Object.entries(none)) check(`no record: ${what}`, !f.length, J(f));
    check("steps in a row are counted, the last twelve kept", J(inRow([S("a", "x"), S("a", "x"), S("a", "y")], S("a", "x"))) === J([{ flow: "a", step: "x", times: 2 }, { flow: "a", step: "y", times: 1 }, { flow: "a", step: "x", times: 1 }]) && inRow(Array.from({ length: 40 }, (_, i) => S("a", `s${i}`))).length === 12);
  }
  { // what the watcher measures, on this system
    const u = used(); while (used() - u < 60); check("the process's own processor time is measured", used() - u >= 60 && now() > 0);
    const p = Bun.spawn([process.execPath, "-e", "for (;;);"], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any); pids.add(p.pid);
    const grows = await until(() => (cpuOf(p.pid) ?? 0) >= 100); p.kill("SIGKILL"); await p.exited;
    check("a program that works is seen at work, and one that has ended as gone", grows && await until(() => cpuOf(p.pid) === null), String(cpuOf(p.pid)));
  }
  { // the journal: names and numbers only, and whose it is
    const { d, j } = journal(), loop: Seen = { sign: "loop-in-step", flow: "notes-round", steps: [{ flow: "notes-round", step: "sync", times: 3 }], lasted: 50_000, processor: 99, open: ["usage"] }, who = (s: string) => { const r = j.rows().find((x) => x.sig === s); return r ? `${r.who} ${r.state}` : "none"; };
    const word = "Zebrawitz", a = j.add(seenFault("stall", { ...loop, ended: "restarted" }), "r1"), a2 = j.add(seenFault("stall", { ...loop, lasted: 9e6, ended: "restarted" }), "r2"), slow = j.add(seenFault("stall", { ...loop, sign: "loop-over-steps", ended: "by-itself" }), "r1");
    const wt = j.add(seenFault("wait", { sign: "waiting", flow: "git-check", wait: { name: "git", state: "over" }, child: { name: "git", state: "idle" } }), "r1"), rp = j.add(seenFault("repeat", { sign: "repeat", flow: "git-check" }), "r1"), own = j.add(seenFault("stall", { sign: "busy" }, ["/usr/lib/x.js:y", join(APAD_DIR, "server", "main.ts") + ":api"]), "r1"), not = j.add(seenFault("stall", { sign: "busy" }, []), "r1"), fr = j.add(seenFault("stall", { sign: "frozen" }), "r1");
    check("a loop, a repeat, a wait and a busy server with a function of its own are APAD's; a loop that ended by itself soon, a busy one without a function, and a frozen one stay local",
      who(a) === "apad ready" && a === a2 && who(wt) === "apad waiting" && who(rp) === "apad waiting" && who(own) === "apad waiting" && [slow, not, fr].every((x) => who(x) === "uncertain held"), J([a, slow, wt, rp, own, not, fr].map(who)));
    check("the case that lasted longest is the one that is kept, and its part is the flow's", j.entry(a)!.seen!.lasted === 9e6 && j.entry(a)!.count === 2 && j.entry(a)!.seen!.part === "notes" && j.entry(own)!.topFrame === "server/main.ts:api");
    const bad0 = j.bad, planted: any[] = [{ sign: word }, { ...loop, flow: word }, { ...loop, steps: [{ flow: "notes-round", step: word, times: 1 }] }, { ...loop, open: [word] }, { ...loop, child: { name: "git", state: word } }, { ...loop, wait: { name: word, state: "over" } }, { ...loop, ended: word }, { ...loop, steps: word }, { sign: "repeat", flow: [word] }];
    const kept = planted.map((x) => j.add(seenFault("stall", x), "r3")).filter(Boolean), soft = j.add(seenFault("stall", { ...loop, processor: word, memory: { a: word }, slept: word, note: word, steps: [{ flow: "notes-round", step: "sync", times: word, note: word }] } as any), "r3"); j.add({ ...seenFault("stall", { sign: "frozen" }), message: word, where: word } as any, "r3"); j.flush();
    check("a word that is not in the table is refused wherever it stands, or left out with what it stands in; none reaches the file", !kept.length && j.bad === bad0 + planted.length && soft === a && !readFileSync(j.file, "utf8").includes(word), J([kept, j.bad - bad0]));
    check("such a record is the server's alone: none is taken from a session's folder", parseRecord(J(seenFault("stall", loop)))?.seen?.sign === "loop-in-step" && parseRecord(J({ ...seenFault("stall", loop), source: "hook" })) === null && parseRecord(J({ ...seenFault("stall", loop), seen: undefined })) === null);
    // the files of an earlier run
    const dir = stallsDir(d); mkdirSync(dir, { recursive: true }); noteFrozen(d, 4711); const isThere = stallOf(d, 4711), other = stallOf(d, 471);
    writeFileSync(join(dir, "1-12.json"), J({ v: 1, kind: "stall", seen: { ...loop, note: word } })); writeFileSync(join(dir, "2-13.json"), "{ cut"); writeFileSync(join(dir, "3-14.json"), J({ v: 1, kind: "user-report", seen: { part: "notes", what: "stuck" } })); writeFileSync(join(dir, `${word}.json`), "x"); writeFileSync(join(dir, "4-15.json"), "x".repeat(9000));
    const took = takeStalls(d); check("the files of an earlier run are taken once: whole ones only, as ended by the restart; the folder is gone", isThere && !other && J(took.map((x) => [x.pid, x.rec.seen!.sign, x.rec.seen!.ended])) === J([[12, "loop-in-step", "restarted"], [4711, "frozen", "restarted"]]) && !existsSync(dir) && !takeStalls(d).length, J(took));
  }
  { // a flow that is there all the time, waits that others begin, and fast timers of a test
    const a = r_(), q = R.flow("socket", { quiet: true }); q.step("message"); const b = r_(); q.end();
    const g = R.flow("git-check"), env = R.owns(g, { PATH: process.env.PATH }), long = run([process.execPath, "-e", "await Bun.sleep(300)"], { env: env as any, timeout: 60_000 }), c = r_(), other = R.waiting("git", { env: {} }), d = r_(); other(); await long; g.end();
    const n0 = r_().begun[at("projects-look")]; let ticks = 0; const t = R.every("projects-look", 5, () => { ticks++; }); await until(() => ticks > 20, 0, 5); clearInterval(t);
    const m0 = r_().last.length, l0 = J(r_().last.slice(-1)); const idle = R.flow("usage", { tick: true }); idle.step("sum"); const mid = r_(); idle.end("same"); const l1 = J(r_().last.slice(-1)), told = R.flow("usage", { tick: true }); told.step("sum"); told.step("tell"); told.end("done"); const l2 = r_().last.slice(-3);
    check("a timer that comes round all the time joins the last steps only when something came of it; where the server is at work is known all the same", mid.now?.step === "sum" && l1 === l0 && r_().last.length >= Math.min(128, m0 + 3) && J(l2.map((x) => x.step)) === J(["look", "sum", "tell"]), J([l0, mid.now, l1, l2]));
    check("a flow that is there all the time shows where the server is at work and fills neither the last steps nor the open flows; a program started with a flow's environment is that flow's wait; a test's fast timer is no repeating flow",
      b.now?.flow === "socket" && b.now.step === "message" && b.open.length === a.open.length && b.moves === a.moves && b.begun[at("socket")] === a.begun[at("socket")] + 1 && c.waits.at(-1)?.flow === "git-check" && d.waits.some((w) => w.wait === "git" && !w.flow) && r_().begun[at("projects-look")] === n0, J([b.now, c.waits, d.waits, ticks]));
  }
  { // hooks: programs of their own, seen by the mark they leave
    const u = join(base, "hooks ü"), src = join(base, "hooksrc"); mkdirSync(src, { recursive: true });
    const hook = (file: string, id: string, does: string) => { writeFileSync(join(src, file), `import { hookFlow } from ${J(join(APAD_DIR, "server", "hookmark.ts"))}; const f = hookFlow(process.argv[3], ${J(u)}, process.argv[2]); ${does}`); return (flow: string) => { const p = Bun.spawn([process.execPath, join(src, file), id, flow], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any); pids.add(p.pid); return p; }; };
    const loop = hook("reportguard.ts", "s-1", 'f.step("judge"); for (;;);')("hook-tool"), idle = hook("donehook.ts", "s-2", 'await Bun.sleep(600_000);')("hook-done"), fine = hook("turnhook.ts", "s-3", 'f.step("mark"); process.exit(0);')("hook-turn"), killed = hook("cutoffhook.ts", "s-4", 'await Bun.sleep(600_000);')("hook-cutoff");
    const file = (s: string) => { try { return readdirSync(join(u, `${s}.hooks`)); } catch { return []; } }, ids = ["s-1", "s-2", "s-3", "s-4", "s-5"]; await until(() => file("s-1").length && file("s-2").length && file("s-4").length); await fine.exited; killed.kill("SIGKILL"); await killed.exited;
    mkdirSync(join(u, "s-5.hooks")); writeFileSync(join(u, "s-5.hooks", `hook-notes-${idle.pid}`), "wait"); // the number is another program's by now
    if (process.platform === "linux") { mkdirSync(join(u, "s-6.hooks")); Bun.spawnSync(["mkfifo", join(u, "s-6.hooks", "hook-done-7")]); ids.push("s-6"); } // what would hold up whoever reads it
    await until(() => readFileSync(join(u, "s-1.hooks", file("s-1")[0]), "utf8") === "judge"); const w = new HookWatch(); const early: number[] = []; for (let i = 0; i < 6; i++) early.push((await w.look(u, ids)).length); const found = await w.look(u, ids), again = await w.look(u, ids);
    const { j } = journal(), who = found.map((x) => { const s = j.add(seenFault("stall", x.seen), x.id), e = j.rows().find((q) => q.sig === s); return `${e?.who} ${e?.seen?.part ?? j.entry(s)?.seen?.part}`; });
    check("a hook that does not end is noticed after a minute of looks, once, with its flow and step: one in a loop is APAD's, one that stands still stays here; one that ended or was ended says nothing, nor does a number given out again",
      J(early) === "[0,0,0,0,0,0]" && !again.length && J(found.map((x) => [x.id, x.seen.sign, x.seen.flow, x.seen.steps![0].step, x.seen.child!.state])) === J([["s-1", "loop-in-step", "hook-tool", "judge", "busy"], ["s-2", "blocked", "hook-done", "read", "idle"]]) && J(who) === J(["apad reports", "uncertain sessions"]) && !file("s-3").length && !file("s-4").length && !file("s-5").length, J([early, found, again, who, file("s-4"), file("s-5")]));
    for (const p of [loop, idle]) { p.kill("SIGKILL"); await p.exited; }
  }
  { // off under a debugger
    process.env.BUN_INSPECT = "x"; const off = watch({ state: join(base, "dbg"), note: () => {}, every: 1000 }); delete process.env.BUN_INSPECT;
    check("under a debugger nothing is watched", off === null && !existsSync(join(base, "dbg")));
  }
  { // a server that gives no answer, told from one that does not run
    const d = join(base, "ask"), to = (port: number) => writeFileSync(join(d, "url"), `http://127.0.0.1:${port}/?token=x\n`); mkdirSync(d);
    const mute = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }), web = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("no", { status: 503 }) }), none = await answers(d, 5000);
    to(mute.port); const silent = await answers(d, 200); to(web.port!); const yes = await answers(d, 60_000); const gone = mute.port; mute.stop(true); web.stop(true); to(gone); const closed = await answers(d, 60_000);
    check("any answer counts as one; a connection that is taken and stays silent is told from an address nobody listens at, and from no address", J([none, silent, yes, closed]) === J(["none", "silent", "yes", "none"]), J([none, silent, yes, closed]));
    const m = new RunMark(d); m.start(); const here = marked(d, APAD_DIR), copy = marked(d, base);
    const f = join(d, "faults", "run.json"), was = readFileSync(f, "utf8"); writeFileSync(f, was.replace(/"mark":"(\d)/, (_, d) => `"mark":"${d === "9" ? 8 : 9}`) /* always another start */); const reused = marked(d, APAD_DIR); writeFileSync(f, was); m.clean();
    check("a server is this folder's by its number, its start and the folder's key, whatever its address says: not a number given out again, not in a copied folder, not after a clean end", here === process.pid && !copy && !reused && !marked(d, APAD_DIR), J([here, copy, reused]));
    m.running(); endedByUser(d, process.pid + 1); const kept = marked(d, APAD_DIR); endedByUser(d, process.pid); check("a server the user had ended leaves no unexpected end behind; another server's mark is left alone", kept === process.pid && !marked(d, APAD_DIR) && new RunMark(d, process.pid, 1).start() === null, J([kept]));
  }
  if (process.platform === "linux") { // the question that comes by itself: what the keyboard would press, and what each end of the window means
    const sh = join(base, "shims"), log = join(base, "shim.log"), got: string[] = []; mkdirSync(sh); for (const x of ["sh", "sleep"]) symlinkSync(Bun.which(x)!, join(sh, x));
    for (const [tool, code] of [["kdialog", 0], ["kdialog", 1], ["kdialog", 2], ["kdialog", 134], ["zenity", 0], ["zenity", 1]] as const) {
      rmSync(join(sh, "kdialog"), { force: true }); writeFileSync(join(sh, tool), `#!/bin/sh\nprintf '%s ' "$@" > '${log}'\nexit ${code}\n`, { mode: 0o755 });
      const env: Record<string, string | undefined> = { ...process.env, PATH: sh, DISPLAY: ":99", APAD_TEST_NO_OPEN: undefined, APAD_GUI_LOG: undefined, APAD_NO_STATUS_WINDOW: undefined };
      const p = Bun.spawn([process.execPath, "-e", `const o = await import(${J(join(APAD_DIR, "server", "os.ts"))}); console.log(await o.askWindow("T", "x", "Restart APAD", "Wait", true).answer); process.exit(0)`], { env, stdout: "pipe", stderr: "ignore" } as any); pids.add(p.pid);
      got.push(`${tool} ${code} ${(await new Response(p.stdout as any).text()).trim()}`); if (!code) got.push(readFileSync(log, "utf8").trim());
    }
    check("the question's window on Linux: Enter and Space press Wait, closing it answers nothing, and only the button says restart", J(got) === J(["kdialog 0 no", "--title T --yes-label Wait --no-label Restart APAD --cancel-label Close --yesnocancel x", "kdialog 1 yes", "kdialog 2 closed", "kdialog 134 none", "zenity 0 yes", "--question --title=T --text=x --ok-label=Restart APAD --cancel-label=Wait --default-cancel", "zenity 1 no"]), J(got));
  }
  await serverPart();
  await launcherPart();
} finally {
  pids.end(); await until(() => !pids.running().length);
  rmSync(base, { recursive: true, force: true });
}

// ---- a real server with a planted standstill ----
async function serverPart() {
  const S = join(base, "srv ü #1"), home = join(S, "home"), cfg = join(S, "cfg.md"), hold = join(S, "hold"); mkdirSync(home, { recursive: true }); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${join(S, "projects")}\n## Claude\n- command: "${process.execPath}" -e ""\n`);
  let k = 0;
  const start = async (fault: string, share = 1, state = join(S, `state${k++}`)) => {
    mkdirSync(state, { recursive: true }); writeFileSync(hold, ""); rmSync(`${hold}.share`, { force: true }); rmSync(`${hold}.go`, { force: true });
    const env: Record<string, string | undefined> = { ...process.env, APAD_TEST: "1", APAD_TEST_FAULT: fault, APAD_TEST_STALL_HOLD: hold, APAD_TEST_LOOK_MS: "50", APAD_TEST_LOOK_SHARE: `${hold}.share`, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_TEST_WRITE_TRACE: "", CLAUDE_CONFIG_DIR: undefined, APAD_GUI_LOG: undefined };
    const s = await startTestServer({ config: cfg, state, env, onProc: (p) => pids.add(p.pid) }), H = { authorization: `Bearer ${s.token}`, origin: s.base };
    const entries = (): any[] => { try { return Object.values(JSON.parse(readFileSync(join(state, "faults", "journal.json"), "utf8")).entries); } catch { return []; } };
    const files = () => { try { return readdirSync(stallsDir(state)).filter((x) => x.endsWith(".json")); } catch { return []; } };
    return { ...s, state, entries, files, go: () => { writeFileSync(`${hold}.share`, String(share)); writeFileSync(`${hold}.go`, ""); }, free: () => { rmSync(`${hold}.share`, { force: true }); rmSync(hold, { force: true }); }, alive: async () => (await fetch(`${s.base}/api/alive`)).status === 200, stop: async () => { await fetch(`${s.base}/api/stop`, { method: "POST", headers: H }).catch(() => null); return until(() => s.proc.exitCode !== null); }, rows: async () => ((await (await fetch(`${s.base}/api/faults`, { headers: H })).json()) as any).faults as any[] };
  };
  const brief = (e: any[]) => J(e.map((x) => ({ kind: x.kind, seen: x.seen, count: x.count, frame: x.topFrame })));

  { const s = await start("loop", 99); s.go(); // the server gives no answer from here on
    const file = await until(() => s.files().length === 1), text = file ? readFileSync(join(stallsDir(s.state), s.files()[0]), "utf8") : ""; const stood = !s.entries().length; s.free();
    const one = await until(() => s.entries().length === 1), e = s.entries(), answers = await until(s.alive);
    check("server: an endless loop is written down by the watcher while the server stands still; when it goes on, there is one record with flow, step and end, and no file is left", stood && one && answers && e[0].kind === "stall" && e[0].seen.sign === "loop-in-step" && e[0].seen.flow === "notes-round" && e[0].seen.steps.at(-1).step === "sync" && e[0].seen.ended === "by-itself" && e[0].count === 1 && !s.files().length && !/[\\/]|srv/.test(text), `${text} ${brief(e)}`);
    check("server: it stops as ever with the watcher in it", await s.stop() && s.proc.exitCode === 0, String(s.proc.exitCode)); }
  { const s = await start("steps", 99); s.go(); await until(() => s.files().length === 1); s.proc.kill("SIGKILL"); await s.proc.exited; const n0 = s.files().length; s.free();
    const t = await start("", undefined, s.state), got = await until(() => t.entries().length > 0), e = t.entries(), r = await t.rows();
    check("server: ended while it stood still, the next start holds one record of it, as ended by the restart, and none of an unexpected end", n0 === 1 && got && e.length === 1 && r.length === 1 && e[0].seen.sign === "loop-over-steps" && e[0].seen.flow === "notes-round" && e[0].seen.ended === "restarted" && !t.files().length, brief(e));
    await t.stop(); }
  // the server goes on in these two: that it stood still a moment is then the computer's doing, truly recorded and not what is asked here
  const stood = (x: any) => x.kind === "stall" && ["blocked", "frozen"].includes(x.seen?.sign);
  { const s = await start("wait", 1); s.go(); const one = await until(() => s.entries().some((x) => !stood(x))), all = s.entries(), e = all.filter((x) => !stood(x)), answers = await s.alive(); s.free();
    check("server: a wait that never ends gives one record with flow, step and wait, while the server goes on", one && answers && e.length === 1 && e[0].kind === "wait" && e[0].seen.flow === "git-check" && e[0].seen.wait.name === "git" && e[0].seen.steps.at(-1).step === "look", brief(all)); await s.stop(); }
  { const s = await start("naps", 1); s.go(); const one = await until(() => s.files().length === 1), text = one ? readFileSync(join(stallsDir(s.state), s.files()[0]), "utf8") : ""; s.free(); const kept = await until(() => s.entries().length > 0), e = s.entries();
    check("server: one that naps without end for something that never comes, and answers nobody meanwhile, gives one record with that wait", /file-lock/.test(text) && kept && e.length === 1 && e[0].kind === "wait" && e[0].seen.wait.name === "file-lock" && e[0].seen.ended === "by-itself", brief(e)); await s.stop(); }
  { const s = await start("repeat", 1); s.go(); const one = await until(() => s.entries().some((x) => !stood(x))), all = s.entries(), e = all.filter((x) => !stood(x)); s.free();
    check("server: a flow that repeats without end gives one record with its name and steps", one && e.length === 1 && e[0].kind === "repeat" && e[0].seen.flow === "git-check" && e[0].seen.steps.some((x: any) => x.flow === "git-check" && x.times > 1), brief(all)); await s.stop(); }
  { const s = await start("busy", 95); s.go(); const one = await until(() => s.entries().some((x) => x.seen?.sign === "busy")), e = s.entries(), b = e.filter((x) => x.seen?.sign === "busy"); s.free(); // (its looks go on at this share while the server makes the record)
    check("server: one that is busy with nothing to do gives one record that names its own function", one && b.length === 1 && b[0].topFrame === "server/main.ts:testBusy" && b[0].component === "apad", brief(e)); await s.stop(); }
  { const s = await start("watcher"); s.go(); const said = await until(() => /the watcher for problem reports has ended/.test(s.log())), answers = await s.alive();
    check("server: a watcher that fails is one line in the log; the server goes on and stops as ever", said && answers && (s.log().match(/watcher for problem reports/g) ?? []).length === 1 && alive(s.proc.pid) && await s.stop() && s.proc.exitCode === 0 && !s.entries().length, `${s.proc.exitCode} ${brief(s.entries())} ${s.log().slice(-300)}`); s.free(); }
  { const s = await start(""); await until(async () => (await s.alive())); for (let i = 0; i < 5; i++) await s.rows(); check("server: a healthy one records nothing", await s.stop() && !s.entries().length, brief(s.entries())); }
}
// ---- the double-click while the server gives no answer: dialogs and browser are recorded, nothing opens ----
async function launcherPart() {
  const S = join(base, "Desk töp"), C = join(S, "APAD"), hold = join(S, "hold"), gui = join(S, "gui.log"), opened = join(S, "open.log"), home = join(S, "home"), { state, config, personal } = where.fresh(C);
  for (const f of programFiles(APAD_DIR, "install")) { mkdirSync(dirname(join(C, f)), { recursive: true }); try { cpSync(join(APAD_DIR, f), join(C, f)); } catch {} }
  writeFileSync(join(C, "server", "report-vocab.txt"), FRESH.text); // a release carries it
  mkdirSync(personal, { recursive: true }); mkdirSync(home); writeFileSync(config, `## Portal\n- port: 0\n## Projects\n- root: ${join(S, "projects")}\n## Claude\n- command: "${process.execPath}" -e ""\n`);
  const env: Record<string, string | undefined> = { ...process.env, APAD_TEST: "1", APAD_TEST_FAULT: "loop", APAD_TEST_STALL_HOLD: hold, APAD_TEST_LOOK_MS: "50", APAD_TEST_LOOK_SHARE: `${hold}.share`, APAD_TEST_SILENCE_MS: "300", APAD_GUI_LOG: gui, APAD_OPENER_LOG: opened, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_TEST_WRITE_TRACE: "", CLAUDE_CONFIG_DIR: undefined };
  const open = (e: Record<string, string> = {}) => { const p = Bun.spawn([process.execPath, join(C, "server", "cli.ts"), "open"], { env: { ...env, ...e }, cwd: S, stdout: "ignore", stderr: "ignore", windowsHide: true } as any); pids.add(p.pid); return p; };
  const pid = () => { const p = Number((() => { try { return readFileSync(join(state, "apad.pid"), "utf8"); } catch { return ""; } })()) || 0; if (p) pids.add(p); return p; };
  const lines = (f: string) => { try { return readFileSync(f, "utf8").split("\n").filter(Boolean); } catch { return []; } }, asked = () => lines(gui).filter((l) => /does not answer/.test(l)).length, files = () => { try { return readdirSync(stallsDir(state)).filter((x) => x.endsWith(".json")).length; } catch { return 0; } };
  const entries = (): any[] => { try { return Object.values(JSON.parse(readFileSync(join(state, "faults", "journal.json"), "utf8")).entries); } catch { return []; } }, brief = () => J([entries().map((x) => [x.kind, x.seen?.sign, x.seen?.ended, x.count, x.seen?.flow, x.seen?.steps?.slice(-3)]), lines(gui).map((l) => l.slice(0, 60))]);
  // what the test planted: a loaded computer truly stands still a moment more, for example at the start (its own flow or none), and that is recorded too
  const planted = () => entries().filter((x) => x.seen?.flow === "notes-round" && x.kind === "stall" || x.seen?.sign === "frozen" || x.kind === "crash");
  const arm = () => { rmSync(`${hold}.go`, { force: true }); writeFileSync(hold, ""); }, loop = (share = true) => { if (share) writeFileSync(`${hold}.share`, "99"); writeFileSync(`${hold}.go`, ""); }, free = () => { rmSync(`${hold}.share`, { force: true }); rmSync(hold, { force: true }); };
  const stopped = async (p: number) => { const u = readFileSync(join(state, "url"), "utf8").trim(); await fetch(new URL("/api/stop", u), { method: "POST", headers: { authorization: `Bearer ${new URL(u).searchParams.get("token")}` } }).catch(() => null); return until(() => !alive(p)); };
  try {
    arm(); await open().exited; const a = pid(), one = lines(opened).length; await open().exited;
    check("double-click: a server that answers is opened, without a question", !!a && one === 1 && lines(opened).length === 2 && !asked() && pid() === a, brief());
    loop(); await until(() => files() === 1); const w = open({ APAD_GUI_ANSWER: "no" }), twice = await until(() => asked() >= 2), still = w.exitCode === null && lines(opened).length === 2; free(); await w.exited;
    check("double-click on one that stands still: it is asked, not started again; after \"Wait\" it is asked again while it stays silent, and the browser opens when it answers", twice && still && lines(opened).length === 3 && pid() === a && alive(a), brief());
    await until(() => planted().length === 1); const before = planted()[0]?.count;
    await stopped(a); arm(); await open().exited; const b = pid(); loop(); await until(() => files() === 1); const n1 = asked(); await open({ APAD_GUI_ANSWER: "yes", APAD_TEST_FAULT: "" }).exited; const c = pid(); await until(() => planted()[0]?.count > before && !files()); // the record is written first, then its file goes
    check("\"Restart APAD\": the one that stood still is ended, one new server runs and is opened, and it holds one more record of the standstill and none of an unexpected end", b !== a && c !== b && !alive(b) && alive(c) && asked() === n1 + 1 && planted().length === 1 && planted()[0].count === before + 1 && !files() && await answers(state, 60_000) === "yes", brief());
    free(); await stopped(c); arm(); await open().exited; const d = pid(); loop(false); await until(async () => (await answers(state, 300)) === "silent"); const none = files(); await open({ APAD_GUI_ANSWER: "yes", APAD_TEST_FAULT: "" }).exited; const e = pid(), got = await until(() => planted().length === 2);
    check("the same where the watcher wrote nothing: \"frozen\" is recorded, once, and no unexpected end", none === 0 && e !== d && !alive(d) && alive(e) && got && entries().filter((x) => x.seen?.sign === "frozen").length === 1 && !entries().some((x) => x.kind === "crash"), brief());
    // its queue is full: Windows refuses, Linux says nothing. The question stands open when it comes round
    free(); await stopped(e); arm(); await open().exited; const g = pid(), n2 = asked(), o2 = lines(opened).length, held = join(S, "held"); loop(); await until(() => files() === 1);
    const at = Number(new URL(readFileSync(join(state, "url"), "utf8").trim()).port), one1 = () => new Promise<void>((r) => { const t = setTimeout(r, 1000); void Bun.connect({ hostname: "127.0.0.1", port: at, socket: { open(c) { clearTimeout(t); c.end(); r(); }, data() {}, connectError() { clearTimeout(t); r(); } } }).catch(() => {}); });
    const full = await until(async () => { await Promise.all(Array.from({ length: 50 }, one1)); return (await answers(state, 300)) === "none"; });
    writeFileSync(held, ""); const w2 = open({ APAD_TEST_GUI_HOLD: held, APAD_GUI_ANSWER: "yes", APAD_TEST_FAULT: "" }), stands = await until(() => asked() === n2 + 1), only = pid() === g && alive(g) && lines(opened).length === o2;
    const said = lines(gui).slice(-2).map((l) => JSON.parse(l)); free(); const closes = await until(() => w2.exitCode !== null); rmSync(held, { force: true }); await w2.exited; 
    check("one whose queue is full is asked about as well, never doubled; before the question the user is told that APAD waits for it", full && stands && only && said[0]?.kind === "notify" && /has not answered yet/.test(said[0].title) && said[1]?.kind === "question", brief());
    check("one that comes round while the question stands open: the question closes, the browser opens, and it is not restarted", closes && w2.exitCode === 0 && lines(opened).length === o2 + 1 && pid() === g && alive(g) && !entries().some((x) => x.kind === "crash"), brief());
    await stopped(g);
  } finally { free(); pid(); }
}
const failed = results.filter((r) => !r).length;
console.log(`flows: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
