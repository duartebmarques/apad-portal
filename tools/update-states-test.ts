// bun tools/update-states-test.ts [-v] — who may do what while an update is unfinished (SPEC D60 I5), headless, both
// systems. Every journal state × what its swapper's pid is by now × who asks (the next start, the status, a stage,
// Restart to update, Undo) against one written-down answer; the old server's pid and the folder a process belongs to;
// the staging lock: whose it is, many takers at once over many rounds, a folder it cannot be written in; the server
// never blocked by a slow command-line query. On a tiny stand-in APAD folder; the real thing end to end is
// tools/update-test.ts. The product is asked through its exports only. Exit 1 on any failure; leaves nothing behind.
import "./help";
import { checker } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
const WIN = process.platform === "win32", results: boolean[] = [];
const check = checker("update", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-update-states-"))), wordsFile = join(base, "words.txt");
Object.assign(process.env, { APAD_TEST: "1", APAD_TEST_SWAP_CUTFILE: wordsFile, APAD_TEST_RECOVER_WAIT_MS: "600", APAD_TEST_SWAP_RETRY_MS: "600", APAD_TEST_STAGE_WAIT_MS: "300", APAD_TEST_SWAP_START_MS: "3000" });
const SW = await import("./swap"), core = await import("../server/update-core"), F = await import("../server/faults");
const put = (f: string, t: string) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); };
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const word = (t: string) => writeFileSync(wordsFile, t);
const procs: Bun.Subprocess[] = [], run = (...a: string[]) => { const p = Bun.spawn([process.execPath, ...a], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true } as any); procs.push(p); return p; };
/** the argument that makes a stand-in process (a sleeper, a lock holder: never a server) look like the server of folder `d` */
const asServerOf = (d: string) => join(d, "server", "main.ts");
/** an answer in the form Windows' query gives: program name, line break, command line, as Base64 */
const answer = (line: string, name = basename(process.execPath)) => Buffer.from(`${name}\n${line}`).toString("base64");
const deadPid = () => 2_147_483_644; // no system gives this number out; that of a program just ended may be another's a moment later (Windows)
import { HANG_MS, until } from "./wait";

try {
  word("");
  // a stand-in APAD folder: a few program files, its swap.ts a program that ends at once
  const folder = (name: string, text: string) => { const d = join(base, name); put(join(d, "PROGRAM.files"), "server/\ntools/\ndocs/\nPROGRAM.files\n"); put(join(d, "server", "main.ts"), "process.exit(0);\n"); put(join(d, "tools", "swap.ts"), "process.exit(0);\n"); put(join(d, "docs", "x.txt"), text); return d; };
  const D = folder("daily APAD", "new\n"), other = folder("other APAD", "new\n"), src = folder("newer APAD", "newer\n"), U = join(D, "PERSONAL", "update"), J = join(U, "journal.json");
  mkdirSync(U, { recursive: true }); mkdirSync(join(other, "PERSONAL", "update"), { recursive: true });
  const sleeper = join(base, "sleeper.ts"); writeFileSync(sleeper, "await Bun.sleep(3600_000);\n");
  const P = { swapper: run(sleeper, join(U, "swap.ts"), D).pid, unrelated: run(sleeper).pid, otherSwapper: run(sleeper, join(other, "PERSONAL", "update", "swap.ts"), other).pid, server: run(sleeper, asServerOf(D)).pid, otherServer: run(sleeper, asServerOf(other)).pid, dead: deadPid() };
  const started = (pid: number, has: string) => until(() => !!SW.commandLine(pid)?.includes(has), 20000); // a process just begun has no command line of its own yet
  for (const p of [P.swapper, P.unrelated, P.otherSwapper, P.server, P.otherServer]) if (!(await started(p, "sleeper.ts"))) throw new Error(`setup: ${p} did not start`);
  const st0 = await core.stage(src, D); if (!st0.ok) throw new Error(`setup: ${st0.error}`);
  const staged = { json: read(join(U, "staged.json")), dir: join(base, "staged") }; renameSync(join(U, "staging"), staged.dir);
  const cp = (a: string, b: string) => require("node:fs").cpSync(a, b, { recursive: true });

  // ---- 1: the table ----
  const JOURNALS = ["none", "swapping", "placed", "undoing", "done", "undone", "rolledback"] as const, MIN = 60_000, old = Date.now() - 2 * MIN;
  // what the swapper's pid is by now; `live`: it counts as running (the question the table's two columns differ by)
  const SWAPPERS: Record<string, { pid: number; at?: () => number; words?: string; written?: number; live: boolean | "mid" }> = {
    "starting (no pid yet)": { pid: 0, at: () => Date.now(), live: "mid" }, "never started (no pid, 2 min)": { pid: 0, live: false },
    "running": { pid: P.swapper, live: true }, "ended": { pid: P.dead, live: false },
    "pid reused by another program": { pid: P.unrelated, live: false }, "pid reused by another APAD folder's swapper": { pid: P.otherSwapper, live: false }, "pid reused by this folder's server": { pid: P.server, live: false },
    "alive, unreadable, journal written just now": { pid: P.unrelated, words: "nocmd", live: true }, "alive, unreadable, journal written 11 min ago": { pid: P.unrelated, words: "nocmd", written: 11 * MIN, live: false } };
  const MOVING = "An update is being put in place right now.", FIN = "The last update is still being finished. Try again in a moment.", CUT = "The last update was interrupted. Start APAD again: it puts the previous version back first.";
  const HALF = "Going back to version n did not finish. Quit APAD and start it again: it finishes that then.";
  const STOP = "The last update did not finish. Quit APAD and start it again: the previous version is put back then, and Retry is offered.", NOUNDO = "There is no version to go back to.";
  type Row = { start: "nothing" | "hold" | "put back"; status: string; stage: string; apply: string; undo: string };
  const mid = { live: { start: "hold", status: "busy", stage: `${MOVING} Wait until APAD has restarted.`, apply: MOVING, undo: MOVING }, gone: { start: "put back", status: "interrupted", stage: CUT, apply: STOP, undo: STOP } } as const;
  const over = { live: { start: "hold", status: "free", stage: "ok", apply: "ok", undo: NOUNDO }, gone: { start: "nothing", status: "free", stage: "ok", apply: "ok", undo: NOUNDO } } as const;
  const WANT: Record<typeof JOURNALS[number], { live: Row; gone: Row }> = { none: { live: over.gone, gone: over.gone }, swapping: mid, placed: mid, undoing: { live: mid.live, gone: { start: "put back", status: HALF, stage: HALF, apply: HALF, undo: HALF } },
    done: { live: { start: "nothing", status: "busy", stage: FIN, apply: FIN, undo: FIN }, gone: { start: "nothing", status: "free", stage: "ok", apply: "ok", undo: "ok" } }, undone: over, rolledback: over };
  // the table in two halves and the rest: on Windows each case asks PowerShell, so the selftest runs them as phases of
  // their own (`--part table-1|table-2|rest`; none = everything). Each has its own folders and processes.
  const TABLE = { "table-1": ["none", "swapping", "placed", "undoing"], "table-2": ["done", "undone", "rolledback"] } satisfies Record<string, (typeof JOURNALS[number])[]>;
  const PART = process.argv[process.argv.indexOf("--part") + 1], wants = (p: string) => !process.argv.includes("--part") || PART === p;
  if (process.argv.includes("--part") && ![...Object.keys(TABLE), "rest"].includes(PART)) throw new Error(`no part ${PART}`);
  type At = { D: string; U: string; J: string };
  const HERE: At = { D, U, J };
  const reset = (state: string, s: typeof SWAPPERS[string], withStaged: boolean, { D, U, J }: At = HERE) => {
    for (const n of ["journal.json", "staged.json", "staging", "previous", "stage.lock"]) rmSync(join(U, n), { recursive: true, force: true });
    writeFileSync(join(D, "docs", "x.txt"), "new\n"); put(join(U, "previous", "docs", "x.txt"), "old\n");
    if (withStaged) { writeFileSync(join(U, "staged.json"), staged.json); cp(staged.dir, join(U, "staging")); }
    if (state !== "none") { writeFileSync(J, JSON.stringify({ state, kind: ["undoing", "undone"].includes(state) ? "undo" : "update", version: "n", fromVersion: "o", pid: P.dead, ...(s.pid ? { swapPid: s.pid } : {}), argv: [], bun: process.execPath, stateDir: join(D, "PERSONAL", "state"), steps: [{ rel: "docs/x.txt", had: true }], at: new Date(s.at?.() ?? old).toISOString() }));
      if (s.written) { const t = new Date(Date.now() - s.written); utimesSync(J, t, t); } }
    word(s.words ?? "");
  };
  const walk = async (at: At, states: readonly typeof JOURNALS[number][], swappers: typeof SWAPPERS) => { const { D, J } = at, wrong: string[] = []; let asks = 0;
  for (const state of states) for (const [name, s] of Object.entries(swappers)) {
    if (state === "none" && name !== "ended") continue;
    const live = s.live === true || (s.live === "mid" && ["swapping", "placed", "undoing"].includes(state)), want = WANT[state][live ? "live" : "gone"];
    for (const who of ["start", "status", "stage", "apply", "undo"] as const) {
      reset(state, s, who === "apply", at); const before = read(J); let got: string;
      if (who === "start") {
        const r = SW.recover(D) as any, after = read(J), back = read(join(D, "docs", "x.txt")) === "old\n";
        got = r?.hold && !back && after === before ? "hold" : back && ["undone", "rolledback"].includes(JSON.parse(after).state) && !r?.hold ? "put back" : !back && after === before ? "nothing" : `torn: ${JSON.stringify(r)} file ${back ? "old" : "new"} journal ${after === before ? "kept" : "changed"}`;
      } else {
        await core.waitFinished(D, 300); // as the routes do
        if (who === "status") { const c = core.status(D); got = c.busy ? "busy" : c.interrupted === CUT ? "interrupted" : c.interrupted ? String(c.interrupted) : "free"; }
        else if (who === "stage") { const r = await core.stage(src, D); got = r.ok ? "ok" : String(r.error); }
        else got = (who === "apply" ? core.apply([], P.dead, D, core.status(D).staged?.id) : core.undo([], P.dead, D, core.status(D).last?.at)) ?? "ok";
      }
      asks++; if (got !== want[who]) wrong.push(`${state} / ${name} / ${who}: ${got} (wanted ${want[who]})`);
    }
  }
  word(""); return { wrong, asks }; };
  for (const [part, states] of Object.entries(TABLE)) if (wants(part)) { const { wrong, asks } = await walk(HERE, states, SWAPPERS), n = states.reduce((x, s) => x + (s === "none" ? 1 : Object.keys(SWAPPERS).length), 0) * 5;
  check(`unfinished updates (${states.join(", ")}): every journal state × what the swapper's pid is by now × who asks (start, status, stage, Restart to update, Undo): the written-down answer each time (${asks} asked)`, asks === n && Object.values(TABLE).flat().sort().join() === [...JOURNALS].sort().join() && wrong.length === 0, `${wrong.length} wrong: ${wrong.join(" || ")}`); }
  if (wants("rest")) {
  // the same with real processes in folders whose names no console code page holds: accents (also spelled decomposed), other scripts, spaces
  { const bad: string[] = []; let n = 0;
    for (const name of ["Müller à l'été APAD", "Омега 日本 APAD ü", "Zoë\u0308 de\u0301compose\u0301 APAD"]) {
      const D2 = folder(name, "new\n"), U2 = join(D2, "PERSONAL", "update"); mkdirSync(U2, { recursive: true });
      const sw = run(sleeper, join(U2, "swap.ts"), D2).pid, sv = run(sleeper, asServerOf(D2)).pid; for (const p of [sw, sv]) await started(p, "sleeper.ts"); // its own command line: just after the fork it still shows this process's
      const w = await walk({ D: D2, U: U2, J: join(U2, "journal.json") }, ["swapping", "done"], { "running": { pid: sw, live: true }, "ended": { pid: P.dead, live: false }, "pid reused by another program": { pid: P.unrelated, live: false }, "pid reused by the swapper of an APAD folder with a plain name": { pid: P.swapper, live: false }, "pid reused by this folder's server": { pid: sv, live: false } });
      n += w.asks; if (w.wrong.length) bad.push(`${name}: ${w.wrong.length} wrong: ${w.wrong.slice(0, 4).join(" || ")}`);
      // the plain folder, its swapper's pid now that of a process in this one: not its own either
      const back = await walk(HERE, ["done"], { "pid reused by the swapper of a folder with accents": { pid: sw, live: false } }); n += back.asks; bad.push(...back.wrong);
    }
    check(`unfinished updates in APAD folders named with accents (composed and not), Cyrillic, Japanese and spaces: the same answers for real processes (${n} asked)`, n === 3 * 55 && bad.length === 0, bad.join(" || ")); }

  // a swapper seen ended stays ended when another program gets its number, also while that program's command line cannot be read yet
  { const s = { pid: P.unrelated, words: "nocmd", live: true }, kill = process.kill, seen = () => { const c = core.status(D); return c.interrupted ? "interrupted" : c.busy ? "busy" : "free"; };
    const at = Date.now() - 3 * MIN; reset("swapping", { ...s, at: () => at }, false); const unseen = seen(); // never seen ended: believed while it cannot be read
    reset("swapping", { ...s, at: () => at + 1 }, false); let before = ""; try { process.kill = ((p: number, x?: any) => { if (p === P.unrelated) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" }); return kill.call(process, p, x); }) as typeof process.kill; before = seen(); } finally { process.kill = kill; }
    const after = seen(); reset("swapping", { ...s, at: () => at + 2 }, false); const next = seen(); word(""); // the next update's swapper may have that number
    check("unfinished update: a swapper that was seen ended stays ended when another program gets its number, before that one's command line is read; the next update is judged anew", unseen === "busy" && before === "interrupted" && after === "interrupted" && next === "busy", JSON.stringify({ unseen, before, after, next })); }

  // ---- 2: a start decides on what the swapper left, not on what it read before it waited ----
  { const bad: string[] = [];
    for (const end of ["done", "rolledback", "another update"] as const) {
      reset("swapping", SWAPPERS.ended, false); const j = JSON.parse(read(J));
      // the swapper: runs, then finishes its own work and ends, while the start waits for it
      // (saved as the swapper saves, with its retry: Windows refuses to replace the journal while somebody reads it)
      const f = join(base, "ends.ts"); writeFileSync(f, `const { readJournal, saveJournal } = require(${JSON.stringify(join(import.meta.dir, "swap.ts"))}), D = ${JSON.stringify(D)};\nconst j = readJournal(D); j.swapPid = process.pid; saveJournal(D, j);\nawait Bun.sleep(1500); ${end === "another update" ? `j.at = new Date().toISOString(); delete j.swapPid;` : `j.state = ${JSON.stringify(end)}; j.error = "its own words";`} saveJournal(D, j);\n`);
      process.env.APAD_TEST_RECOVER_WAIT_MS = "60000"; const p = run(f, join(U, "swap.ts")), began = await until(() => { try { return JSON.parse(read(J)).swapPid === p.pid; } catch { return false; } }, 60000);
      const r = SW.recover(D) as any; process.env.APAD_TEST_RECOVER_WAIT_MS = "600"; await p.exited;
      const k = JSON.parse(read(J)), x = read(join(D, "docs", "x.txt"));
      if (!began || p.exitCode !== 0) { bad.push(`${end}: setup: the stand-in swapper ${began ? "began" : "did not begin"} and ended with ${p.exitCode}`); continue; }
      if (x !== "new\n" || (end === "another update" ? k.state !== "swapping" || k.at === j.at || !r?.hold : k.state !== end || k.error !== "its own words" || r?.hold)) bad.push(`${end}: file ${x.trim()} journal ${k.state} (${k.error ?? ""}) answer ${JSON.stringify(r)}`);
    }
    check("a start that waits for a running swapper leaves what that swapper finished as it is (done; put back with its own reason; another update begun meanwhile)", bad.length === 0, bad.join(" || ")); }

  // a swapper, or the owner of a left staging lock, that ends in the middle of a question about it: alive when asked
  // whether it lives, gone when its command line is read. Each question of a stage in turn is made that one.
  { const bad: string[] = [], kill = process.kill; let asks = 0;
    for (const whose of ["swapper", "lock"] as const) for (let nth = 1, n = nth; n >= nth; nth++) {
      reset("done", { ...SWAPPERS.ended, at: () => Date.now() - 60e3 - nth * 1000 }, false); /* a time of its own each: Windows keeps an answer for each start */ if (whose === "lock") { const j = JSON.parse(read(J)); delete j.swapPid; writeFileSync(J, JSON.stringify(j)); put(join(U, "stage.lock", `${P.dead}-${Date.now()}-00cc00cc`), ""); }
      n = 0; process.kill = ((pid: number, s?: any) => pid === P.dead && ++n === nth ? true : kill.call(process, pid, s)) as typeof process.kill;
      let r; try { await core.waitFinished(D, HANG_MS); r = await core.stage(src, D); } finally { process.kill = kill; }
      if (n >= nth) asks++; if (!r.ok) bad.push(`${whose}, ended during question ${nth}: ${r.error}`);
    }
    check("a finished update's swapper, or a staging lock's owner, that ends just while the server asks about it is not taken for a running one: the stage goes in", asks >= 4 && bad.length === 0, `${asks} asked; ${bad.join(" || ")}`); }

  // ---- 3: whose process it is ----
  { const N = (SW as any).names as undefined | typeof SW.names, bad: string[] = [], t = (what: string, want: boolean | null, got: boolean | null | undefined) => { if (got !== want) bad.push(`${what}: ${got}`); };
    const link = join(base, "link to APAD"); symlinkSync(D, link, "junction"); const s = join(U, "swap.ts"), m = join(D, "server", "main.ts");
    t("own swapper", true, N?.(["bun", s, D], "swapper", D)); t("own swapper through a link", true, N?.(["bun", join(link, "PERSONAL", "update", "swap.ts")], "swapper", D)); t("own server", true, N?.(["bun", m, "--daemon"], "server", D));
    t("another folder's", false, N?.(["bun", join(other, "server", "main.ts")], "server", D)); t("tools/swap.ts", false, N?.(["bun", join(D, "tools", "swap.ts")], "swapper", D)); t("a name that only ends alike", false, N?.(["vi", join(D, "server", "xmain.ts")], "server", D));
    t("relative, folder known", true, N?.(["bun", join("server", "main.ts")], "server", D, D)); t("relative, another folder", false, N?.(["bun", join("server", "main.ts")], "server", D, other)); t("relative, folder not known", null, N?.(["bun", join("server", "main.ts")], "server", D));
    t("renamed while it ran", true, N?.(["bun", join(base, "earlier name", "server", "main.ts")], "server", D, D));
    if (WIN) t("other letters and separators", true, N?.(["bun.exe", m.toUpperCase().replace(/\\/g, "/")], "server", D));
    check("a process is this folder's swapper or server only by its own program's path: through a link, relative, renamed while it ran; not another APAD folder's", bad.length === 0, bad.join("; ")); }
  // the swapper asks the same about the old server: a pid that is another program's, or another folder's server's, is not waited for
  { const bad: string[] = [];
    await Promise.all(([["the server it was told to wait for", P.unrelated, 0], ["apad.pid", P.dead, P.unrelated], ["apad.pid, another folder's server", P.dead, P.otherServer], ["apad.pid, this folder's server", P.dead, -1]] as const).map(async ([what, pid, own], i) => {
      const d = folder(`swap ${i}`, "new\n"), st = join(d, "PERSONAL", "state"), mine = own === -1 ? run(sleeper, asServerOf(d)).pid : own; if (mine) { await started(mine, "sleeper.ts"); put(join(st, "apad.pid"), `${mine}\n`); } mkdirSync(join(d, "PERSONAL", "update"), { recursive: true });
      writeFileSync(join(d, "PERSONAL", "update", "journal.json"), JSON.stringify({ state: "swapping", kind: "update", version: "n", fromVersion: "o", pid, argv: [], bun: process.execPath, stateDir: st, steps: [], at: new Date().toISOString() }));
      const t = Date.now(), done = await Promise.race([SW.run(d).then(() => true), Bun.sleep(HANG_MS).then(() => false)]), k = JSON.parse(read(join(d, "PERSONAL", "update", "journal.json"))), said = /Another APAD of this folder was still running/.test(k.error ?? "");
      // no staged version is there, so a swap that goes on ends as "could not be put in place"
      if (!done || said !== (own === -1) || k.state !== "rolledback") bad.push(`${what}: ${Date.now() - t} ms, ${k.state} ${k.error ?? ""}`);
    }));
    check("the swapper waits for this folder's old server only: a pid that is another program's or another APAD folder's server does not hold it up or end the update", bad.length === 0, bad.join(" || ")); }

  { // how Windows' answer travels (a stand-in for PowerShell, on both systems): a name in any script arrives whole; a line that lost letters is "cannot be read", never "another program"
    const bad: string[] = [], D2 = join(base, "Омега 日本 APAD ü"), U2 = join(D2, "PERSONAL", "update"), line = `"bun" "${join(U2, "swap.ts")}" "${D2}"`, b64 = (b: Buffer) => b.toString("base64");
    const at: At = { D: D2, U: U2, J: join(U2, "journal.json") }, oem = Buffer.from(line.replace(/[^\x00-\x7f]/g, "?"), "latin1"), cut = Buffer.concat([Buffer.from(line.slice(0, 20)), Buffer.from([0x81, 0xff]), Buffer.from(line.slice(20))]);
    const text = (t: string) => Buffer.from(t), raw = (b: Buffer) => text(b64(Buffer.concat([text("bun.exe\n"), b])));
    const answers: [string, Buffer, boolean][] = [["whole", text(answer(line)), true], ["decomposed accents", text(answer(line.normalize("NFD"))), true], ["plain text in an OEM code page", cut, true], ["plain text with ? for its letters", oem, true],
      ["bytes that are no UTF-8", raw(cut), true], ["a line with U+FFFD", text(answer(line.replace("Омега", "\uFFFD\uFFFD"))), true], ["another program", text(answer('"C:\\x\\Ünrelated.exe" ü', "Ünrelated.exe")), false], ["our runtime with another program's line", text(answer("bun other.ts")), false],
      ["no command line, our runtime's name (more rights than we have, starting or ending)", text(answer("", "bun.exe")), true], ["no command line, another name (a system process)", text(answer("", "svchost.exe")), false], ["no such process", text("-\r\n"), false], ["nothing at all", text(""), true]];
    for (const [i, [what, bytes, live]] of answers.entries()) {
      const f = join(base, `answer-${i}.ts`); writeFileSync(f, `process.stdout.write(Buffer.from(${JSON.stringify(b64(bytes))}, "base64"));\n`);
      reset("swapping", { pid: P.unrelated, live, words: "", at: () => old - 1000 * (i + 1) }, false, at); word(`askby:${f}`);
      await core.waitFinished(D2, 300); const c = core.status(D2); // the server: asked in the background
      reset("swapping", { pid: P.unrelated, live, words: `askby:${f}`, at: () => old - 500 - 1000 * (i + 1) }, false, at); const r = SW.recover(D2) as any; // a start: asked anew (another journal), blocking
      if (c.busy !== live || !!r?.hold !== live) bad.push(`${what}: busy ${c.busy} hold ${r?.hold} (wanted ${live})`);
    }
    word(""); check(`a process's command line arrives whole in any script; one that lost letters on the way reads as "cannot be read", not as another program (${answers.length} answers)`, bad.length === 0, bad.join("; ")); }
  { // the swapper's sign of life while it waits: a command line nobody can read still counts after 10 minutes
    const d = folder("long swap", "new\n"), U2 = join(d, "PERSONAL", "update"), f = join(U2, "journal.json"); mkdirSync(U2, { recursive: true }); const sv = run(sleeper, asServerOf(d)); await started(sv.pid, "sleeper.ts");
    writeFileSync(f, JSON.stringify({ state: "swapping", kind: "update", version: "n", fromVersion: "o", pid: sv.pid, argv: [], bun: process.execPath, stateDir: join(d, "PERSONAL", "state"), steps: [], at: new Date().toISOString() }));
    const ends = SW.run(d); await Bun.sleep(1000); const t = new Date(Date.now() - 11 * MIN); utimesSync(f, t, t);
    const fresh = await until(() => Date.now() - statSync(f).mtimeMs < 60_000, 20000); sv.kill("SIGKILL"); await sv.exited; await ends;
    check("a swapper that waits renews the journal's time, so it is not taken for gone after 10 minutes", fresh, "the journal's time stayed 11 minutes old for 20 s"); }
  { // an undo leaves no staging lock of a cut-off stage behind; one that is held stays
    const bad: string[] = [];
    for (const held of [false, true]) {
      const d = folder(`undo ${held ? "held" : "free"}`, "new\n"), U2 = join(d, "PERSONAL", "update"), st = join(d, "PERSONAL", "state"), dead = deadPid(), sv = run(sleeper, asServerOf(d)); await started(sv.pid, "sleeper.ts");
      for (const p of held ? [["stage.lock", sv.pid]] : [["stage.lock", dead], [`stage.lock.${dead}-1-0a`, dead]] as [string, number][]) put(join(U2, String(p[0]), `${p[1]}-${Date.now()}-0a`), "");
      writeFileSync(join(U2, "journal.json"), JSON.stringify({ state: "undoing", kind: "undo", version: "o", fromVersion: "n", pid: dead, argv: [], bun: process.execPath, stateDir: st, steps: [], at: new Date().toISOString() }));
      await SW.run(d); const left = require("node:fs").readdirSync(U2).filter((n: string) => n.startsWith("stage.lock")), state = JSON.parse(read(join(U2, "journal.json"))).state;
      if (state !== "undone" || left.length !== (held ? 1 : 0)) bad.push(`${held ? "held" : "free"}: ${state}, left ${left.join(",")}`);
    }
    check("an undo takes a staging lock left by a cut-off stage away; one that is held stays", bad.length === 0, bad.join("; ")); }

  // ---- 4: the staging lock ----
  const rel = (l: any): (() => void) | null => typeof l === "function" ? l : l?.release ?? null;
  const taker = join(base, "taker.ts"); // a process of this folder's server: takes the lock when told, at a given moment
  writeFileSync(taker, `const SW = require(${JSON.stringify(join(import.meta.dir, "swap.ts"))}); let held = null;\nconsole.log("ready");\nfor await (const line of console) { const [c, t] = line.split(" ");\n if (c === "take") { while (Date.now() < Number(t)); let l; try { l = SW.takeStageLock(${JSON.stringify(D)}); } catch (e) { l = { error: e }; } held = typeof l === "function" ? l : l?.release ?? null; console.log(held ? "won" : l?.error ? "error " + l.error.message : "held"); }\n else if (c === "release") { held?.(); held = null; console.log("released"); }\n else process.exit(0); }\n`);
  const startTaker = () => { const p = Bun.spawn([process.execPath, taker, asServerOf(D)], { stdin: "pipe", stdout: "pipe", stderr: "inherit", windowsHide: true } as any) as any; procs.push(p); const rd = p.stdout.getReader(), dec = new TextDecoder(); let buf = "";
    const line = async () => { while (!buf.includes("\n")) { const r = await rd.read(); if (r.done) return "ended"; buf += dec.decode(r.value); } const i = buf.indexOf("\n"), l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); return l; };
    return { p, line, say: (t: string) => { p.stdin.write(t + "\n"); p.stdin.flush(); } }; };
  const LOCK = join(U, "stage.lock"), kept = join(base, "dead lock");
  reset("none", SWAPPERS.ended, false); word("");
  { const t = startTaker(); await t.line(); t.say("take 0"); const w = await t.line(); t.say("exit"); await t.p.exited; if (w !== "won") throw new Error(`setup: the lock: ${w}`); renameSync(LOCK, kept); } // a lock whose owner ended without letting go
  { const N = 8, ROUNDS = 150, ts = Array.from({ length: N }, startTaker), count: Record<string, number> = {}, bad: string[] = []; await Promise.all(ts.map((t) => t.line()));
    if (WIN) word("nocmd"); // a query a round and taker would take minutes there; the owners are live processes either way
    for (let r = 0; r < ROUNDS; r++) {
      rmSync(LOCK, { recursive: true, force: true }); if (r % 2) cp(kept, LOCK); // every other round: a dead owner's lock to take over
      const at = Date.now() + 15; for (const t of ts) t.say(`take ${at}`);
      const said = await Promise.all(ts.map((t) => t.line())), won = said.filter((x) => x === "won").length; count[won] = (count[won] ?? 0) + 1;
      if (won !== 1 || said.some((x) => x !== "won" && x !== "held")) bad.push(`round ${r} (${r % 2 ? "a dead owner's lock" : "no lock"}): ${said.join(",")}`);
      const losers = ts.filter((_, i) => said[i] !== "won"); for (const t of losers) t.say("release"); await Promise.all(losers.map((t) => t.line()));
      if (won && !existsSync(LOCK)) bad.push(`round ${r}: the lock is gone while it is held`);
      for (const t of ts) t.say("release"); await Promise.all(ts.map((t) => t.line())); if (existsSync(LOCK)) bad.push(`round ${r}: the lock is left after its release`);
    }
    for (const t of ts) t.say("exit"); await Promise.all(ts.map((t) => t.p.exited)); word("");
    const left = require("node:fs").readdirSync(U).filter((n: string) => n.startsWith("stage.lock"));
    check(`staging lock: ${N} processes taking it at the same moment, ${ROUNDS} rounds, every other one over a dead owner's lock: exactly one has it each time, only its holder lets it go, nothing is left`, bad.length === 0 && left.length === 0, `winners per round ${JSON.stringify(count)}; left ${left.join(",")}; ${bad.length} bad: ${bad.slice(0, 6).join(" || ")}`); }
  { const bad: string[] = [];
    // an owner's pid that is another program's by now: taken over; this folder's live server: respected
    const t = startTaker(); await t.line(); t.say("take 0"); await t.line(); const a = rel(SW.takeStageLock(D)), s1 = (await core.waitFinished(D, 300), await core.stage(src, D)); if (a || s1.ok || s1.error !== FIN) bad.push(`held by a live server: taken ${!!a}, stage ${s1.error ?? "ok"}`);
    t.say("exit"); await t.p.exited; const s2 = (await core.waitFinished(D, 300), await core.stage(src, D)); if (!s2.ok) bad.push(`its owner ended: ${s2.error}`);
    for (const pid of [P.unrelated, P.otherServer]) { rmSync(LOCK, { recursive: true, force: true }); if (statSync(kept).isDirectory()) put(join(LOCK, `${pid}-${Date.now()}-00ff00ff`), ""); else writeFileSync(LOCK, String(pid)); await core.waitFinished(D, 300); const s = await core.stage(src, D); if (!s.ok) bad.push(`pid ${pid === P.unrelated ? "of another program" : "of another folder's server"}: ${s.error}`); }
    // it cannot be written: said as what it is, recorded as a fault, no lock left; not "still being finished" for ever
    const faults: any[] = []; F.setFaultSink((r) => { faults.push(r); }); const ro = folder("full drive", "new\n"); put(join(ro, "PERSONAL", "update"), "a file where the folder belongs\n");
    const s3 = await core.stage(src, ro); F.setFaultSink(null); if (s3.ok || !/^APAD could not write in its own update folder \(.+\), so the new version was not copied\. Nothing was changed\.$/.test(s3.error ?? "") || faults.length !== 1 || faults[0]?.kind !== "update") bad.push(`not writable: ${s3.error} faults ${faults.length}`);
    // a first try that takes longer than the whole limit (a stalled computer, a slow query about the owner) is no write error
    const slow = join(base, "slow-answer.ts"); writeFileSync(slow, `await Bun.sleep(2500); console.log("${answer("bun other.ts")}");\n`);
    rmSync(LOCK, { recursive: true, force: true }); if (statSync(kept).isDirectory()) put(join(LOCK, `${P.unrelated}-${Date.now()}-00aa00aa`), ""); word(`askby:${slow}`);
    const l4 = SW.takeStageLock(D) as any; word(""); if (!rel(l4)) bad.push(`a slow first try: ${l4?.error ? `error ${l4.error.message}` : "held"}`); rel(l4)?.();
    // a lock nobody can take (its dead owner's entry cannot be deleted): an error after a bounded wait, and the server answers meanwhile
    reset("none", SWAPPERS.ended, false); put(join(LOCK, `${P.dead}-${Date.now()}-00bb00bb`, "x"), ""); await core.waitFinished(D, HANG_MS); /* the dead owner's number may be another program's by now: who it is has been asked first */ let ticks = 0; const tick = setInterval(() => { ticks++; }, 20);
    const s5 = await core.stage(src, D); clearInterval(tick); rmSync(LOCK, { recursive: true, force: true });
    if (s5.ok || !/^APAD could not write in its own update folder/.test(s5.error ?? "") || ticks < 10) bad.push(`a lock nobody can take: ${s5.error ?? "ok"}; the server ran ${ticks} times meanwhile`);
    check("staging lock: a live server of this folder keeps it, an owner that ended or whose pid is another's loses it; a lock that cannot be written is said as that and recorded as a fault", bad.length === 0, bad.join(" || ")); }

  // ---- 5: a slow or blocked query never holds the server up (Windows asks PowerShell; here a slow stand-in for it on both systems) ----
  { const bad: string[] = [], ask = join(base, "ask.ts"), go = join(base, "go"); // the query answers only once `go` is there: a status that waited for it would never return
    writeFileSync(ask, `const { existsSync } = require("node:fs"); while (!existsSync(${JSON.stringify(go)})) await Bun.sleep(50); console.log(process.argv[2] === "${P.swapper}" ? "${answer(`"bun" "${join(U, "swap.ts")}" "x"`)}" : "${answer("bun other.ts")}");\n`);
    for (const [what, pid, end] of [["reused", P.unrelated, false], ["running", P.swapper, true]] as const) {
      rmSync(go, { force: true }); reset("done", { pid, live: end, words: `askby:${ask}`, at: () => old - pid }, false);
      const asking = [core.status(D).busy, (await Bun.sleep(300), core.status(D).busy)]; writeFileSync(go, "");
      await SW.settle(D); const last = core.status(D).busy;
      if (asking.some((x) => x !== true) || last !== end) bad.push(`${what}: while asked ${asking}, then ${last}`); }
    word("");
    check("status never waits for a command-line query: busy until the answer is there, then what it says", bad.length === 0, bad.join("; ")); }
  }
} catch (e) { check("the states test ran to its end", false, (e as Error).stack ?? String(e)); }
finally {
  for (const p of procs) try { p.kill("SIGKILL"); } catch {}
  await Promise.all(procs.map((p) => p.exited));
  for (let i = 0; i < 10; i++) { try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(500); } }
}
const failed = results.filter((x) => !x).length;
console.log(`update-states-test: ${results.length - failed}/${results.length} ok`);
process.exit(failed ? 1 : 0);
