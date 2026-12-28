// bun tools/report-ask-test.ts [-v] — D123 (n) the user asks a session to report a problem of APAD. Both systems, headless, a
// stand-in GitHub only; selftest phase `report-ask`.
//  names:   the program takes only names of the table (server/flows.ts), says which, and repeats nothing of what it refuses;
//           the hook allows exactly that command line without a question, and nothing that differs from it by a sign.
//  joined:  a request is joined with the newest problem of the same part APAD has recorded, else it makes one that names only
//           part and kind; "It is another problem"; when it is gone; what a restart keeps; it posts nothing in any mode.
//  server:  a real server, a project without the playbook and a helper's session: the instructions, the hook and the command as
//           Claude Code starts them, the waiting request with its preview, the fourth of an hour.
//  guard:   (o) in that session: a post of its own is refused before it runs and told the right way, its harmless neighbour
//           passes; the end of that turn is held back once; a prompt that may ask for a report brings a line of advice and, when
//           nothing came of it, a line on the page; what Check APAD says. Every way to post: tools/post-guard-test.ts.
import "./help";
import { checker, HOOK_ARGV, hookArgv, NO_AGENTS } from "./suite";
import { until } from "./wait";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectFaultDir, FaultJournal, places, type FaultRecord } from "../server/faults";
import { CONSENT_TEXT, Reporter, type Deps, type Facts } from "../server/reports";
import { partsOf, Requests } from "../server/report-requests";
import { ASKS_MAX, askCommand, askInstructions, isAskCommand, parseAsk, readAsk, run, type Ask } from "../server/report-ask";
import { likely, packFacts, readFacts } from "../server/reportend";
import { guardOff } from "../server/reportcheck";
import { FLOWS } from "../server/flows";
import { bunCommand, direct } from "../server/hookcommand";
import { quietNetSelf } from "../server/os";
import { githubStandIn } from "./github-standin";
import { freshVocab } from "./report-fixture";
import { APAD_DIR } from "../server/layout";
import { startTestServer } from "./test-server";
await quietNetSelf(); // D109

const results: boolean[] = [], check = checker("report-ask", results), WIN = process.platform === "win32", J = JSON.stringify;
process.env.APAD_TEST = "1"; process.env.APAD_NO_FETCH = "1";
const gh = githubStandIn(); process.env.APAD_TEST_GITHUB_API = gh.url;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-report-ask-"))), procs: { kill: (s?: any) => void }[] = [];
const PL = places(APAD_DIR, join(APAD_DIR, "agentic-pipeline-playbook")), V = (await freshVocab(APAD_DIR)).vocab;
const REPO = "test-owner/apad-test", H = 3600_000, M = 60_000, T0 = Date.UTC(2026, 11, 7, 12, 0, 0), T1 = ["fake", "ask", "token", "0123456789abcdef"].join("-");
gh.setLogin("test-owner"); gh.setToken(T1, "test-owner");
const now: Ask = { part: "notes", what: "stuck", when: "now" };
const posts = (at: number) => gh.seen.slice(at).filter((s) => s.host === "api" && s.method === "POST").length;

try {
  { // ---- the names ----
    const ok = (a: string[]) => !("error" in parseAsk(a)), P = ["--part", "notes", "--what", "stuck"];
    const all = [...FLOWS.parts.keys()].every((p) => [...FLOWS.whats.keys()].every((w) => ok(["--part", p, "--what", w]))) && [...FLOWS.flows.values()].every((f) => ok(["--what", "slow", "--part", f.part, "--flow", f.name, "--when", "earlier"]));
    const wrong = [["--part", "notes"], ["--part", "jane", "--what", "stuck"], ["--part", "notes", "--what", "my notes of jane are gone"], [...P, "--flow", "usage"], [...P, "--flow", "jane"], [...P, "--when", "yesterday"], [...P, "jane"], [...P, "--what", "slow"], ["--part"], ["--note", "jane"], [...P, "--title=jane"], ["notes", "stuck"], ["--part", "constructor", "--what", "stuck"], ["--part", "", "--what", "stuck"]];
    const said = wrong.map((w) => run(w, {}));
    check("names: every part, kind and flow of the table is taken; a sentence, a name that is not there, a flow of another part, an option twice or without its name are refused, naming the choices and repeating nothing of what was given", all && said.every((s) => s.code === 2 && /^Nothing was handed over\. /.test(s.text) && !/jane|yesterday|constructor/.test(s.text)) && said[1].text.includes("sessions, projects") && said[2].text.includes("wrong-result") && /notes-round/.test(said[3].text), J(said));
    const c = run([], {}); check("names: without values it prints every part and kind in a person's words, and that nothing is posted by it", c.code === 0 && [...FLOWS.parts, ...FLOWS.whats].every(([n, t]) => c.text.includes(`  ${n}: ${t}`)) && /Nothing is posted/.test(c.text), c.text);
    const cmd = askCommand()!, L = `${cmd} --part notes --what stuck`;
    const pass = [cmd, L, `${L} --flow notes-round`, `${L} --when earlier`, `${cmd} --what slow --part page`], no = [`${L} `, ` ${L}`, `${L};id`, `${L} && id`, `${L}\nid`, `${L} | sh`, `${L} > x`, `${L} $(id)`, `${L} --flow usage`, `${L} --part page`, `${cmd} --part "notes" --what stuck`, `${cmd} --part notes --what stuck x`, `${cmd} --part jane --what stuck`, `${cmd}x`, `${cmd} -e`, `X=1 ${L}`, L.replace("report-ask", "report-asks"), L.replace("--part", "--Part"), "", "ls"];
    check("allowed without a question: exactly the command with names of the table; not with another word, sign, quote, line, order of its program or value", pass.every((x) => isAskCommand(x)) && !no.some((x) => isAskCommand(x)), J([pass.filter((x) => !isAskCommand(x)), no.filter((x) => isAskCommand(x))]));
    const w = bunCommand("C:\\My Tools\\APAD\\server\\report-ask.ts", [], true), q = bunCommand("C:\\Jane's\\APAD\\server\\report-ask.ts", [], true);
    check("the command as each system's shells read it; where a folder's name cannot be written for both of Windows' shells the menu is named instead", w === "bun.exe 'C:/My Tools/APAD/server/report-ask.ts'" && isAskCommand(`${w} --part page --what slow`, w) && !isAskCommand(`${w}; id`, w) && q === null && !isAskCommand("ls", null) && bunCommand("/a b/it's.ts", [], false, "/x y/bun") === "'/x y/bun' '/a b/it'\\''s.ts'"
      && askInstructions(w).includes(`${w}\n`) && /Report a problem/.test(askInstructions(null)) && !/\{\{|run this/.test(askInstructions(null)) && [askInstructions(w), askInstructions(null)].every((t) => /Never write an issue/.test(t)), J([w, q, askInstructions(null)]));
    const hk = { type: "command", command: "bun.exe 'C:/My Tools/APAD/server/reportguard.ts' s-1 eyJy_-9", timeout: 10 }, d1 = direct(hk, true, "C:\\r t\\bun.exe");
    check("a hook's line for Windows' shells becomes the program and its words, to be started with no shell; elsewhere, and any other line, it stays", J(d1) === J({ type: "command", command: "C:/r t/bun.exe", timeout: 10, args: ["C:/My Tools/APAD/server/reportguard.ts", "s-1", "eyJy_-9"] }) && J(hookArgv(d1)) === J(["C:/r t/bun.exe", ...d1.args!]) && direct(hk, false) === hk && ["echo x", "bun.exe 'a' b; c", "bun.exe 'a' $x"].every((c) => !direct({ command: c }, true).args), J(d1));
    // what lies in the folder is read as strictly
    const good = { v: 1, source: "ask", part: "notes", what: "stuck", when: "now", time: T0 }, bad = [{ ...good, part: "jane" }, { ...good, what: undefined }, { ...good, flow: "usage" }, { ...good, flow: 5 }, { ...good, when: undefined }, { ...good, time: "x" }, { ...good, source: "agent" }, { ...good, v: 2 }, [], null];
    const u = join(base, "u0"), d = join(u, "s-1.faults"); mkdirSync(d, { recursive: true }); const env = { PLAYBOOK_FAULT_DIR: d, APAD_USAGE_DIR: u };
    const r = [1, 2, 3, 4].map((k) => run(["--part", "notes", "--what", "stuck", ...(k === 2 ? ["--flow", "notes-round"] : [])], env, T0 + k)), late = run(["--part", "page", "--what", "slow"], env, T0 + 1 + H), files = readdirSync(d);
    let kept = 0, dropped = 0; const got: Ask[] = []; writeFileSync(join(d, "5-5.json"), J(bad[0])); collectFaultDir(d, () => kept++, () => dropped++, new Set(), T0, (a) => got.push(a));
    const out = [run(["--part", "notes", "--what", "stuck"], {}, T0), run(["--part", "notes", "--what", "stuck"], { ...env, APAD_USAGE_DIR: base }, T0), run(["--part", "notes", "--what", "stuck"], { PLAYBOOK_FAULT_DIR: join(u, "s-2.faults"), APAD_USAGE_DIR: u }, T0)];
    check("handed over: one file of names in the session's folder, read once by the server; the fourth in an hour is refused and one an hour after the first goes; a request that is not whole, a session APAD did not start and a folder that is gone hand over nothing, and say what else the user can do",
      r.slice(0, 3).every((x) => x.code === 0 && /only their yes there/.test(x.text)) && r[3].code === 1 && /at most 3/.test(r[3].text) && late.code === 0 && files.length === 4 && !!readAsk(J(good)) && bad.every((b) => !readAsk(J(b))) && !readAsk("{") && got.length === 4 && got.filter((g) => g.flow === "notes-round").length === 1 && kept === 0 && dropped === 1 && !readdirSync(d).length && out.every((o) => o.code === 1 && /Report a problem/.test(o.text)), J([r, late, files, got, dropped, out]));
  }
  { // ---- joined with what APAD recorded ----
    let n = 0;
    const FNS = new Map<string, string[]>(), at = (file: string, k = 0) => { if (!FNS.has(file)) FNS.set(file, [...new Set([...readFileSync(join(APAD_DIR, file), "utf8").matchAll(/function ([A-Za-z_$][\w$]*)/g)].map((m) => m[1]))].filter((f) => V.words.has(f))); return [`${join(APAD_DIR, ...file.split("/"))}:${FNS.get(file)![k]}`]; };
    const rec = (o: Partial<FaultRecord> = {}): FaultRecord => ({ v: 1, source: "server", kind: "exception", errorClass: "TypeError", errno: "", message: "failed", frames: at("server/notes.ts"), where: "", time: T0, ...o });
    const rig = (o: { mode?: "ask" | "auto" } = {}) => {
      const dir = join(base, `r${n++}`), t = { t: T0 }; mkdirSync(dir, { recursive: true }); const journal = new FaultJournal(dir, PL, V);
      const facts: Facts = { version: "dev", prerelease: false, os: WIN ? "windows" : "linux", arch: "x64", bun: Bun.version, claudeCode: "2.1.325" };
      const deps: Deps = { state: dir, apadDir: APAD_DIR, playbookDir: join(APAD_DIR, "agentic-pipeline-playbook"), journal, places: PL, vocab: () => V, settingsToken: () => T1, gh: null, facts: () => facts, secrets: () => [T1], repos: { apad: REPO, playbook: "test-owner/playbook-test" }, now: () => t.t };
      const make = () => { const r = new Reporter(deps); return { r, q: new Requests({ state: dir, apadDir: APAD_DIR, journal, reporter: r, now: () => t.t, over: (x) => over.push(x.id) }) }; }, over: string[] = [], m = make(); if (o.mode) m.r.setMode(o.mode, CONSENT_TEXT);
      return { ...m, make, over, t, journal, dir, add: (x: FaultRecord, ago: number, session = "s-0") => journal.add(x, session, t.t - ago), row: async (sig: string, r = m.r) => ((await r.list()) as any).rows.find((k: any) => k.sig === sig) };
    };
    const send = async (r: Reporter, sig: string) => { const o = await r.ticket(sig); return o.ok && o.offer.ticket ? r.sendTicket(o.offer.ticket) : o; };
    const x = rig(), older = x.add(rec({ frames: at("server/notes.ts", 1) }), 20 * M), sig = x.add(rec(), 10 * M); x.add(rec({ frames: at("server/backup.ts") }), M); x.add(rec({ frames: at("server/notes.ts", 2) }), 40 * M);
    const from = gh.seen.length, r = x.q.add(now, "s-1")!, shown = x.r.preview(sig), row = await x.row(sig), v = x.q.view();
    check("joined: the newest problem of the same part in the last half hour is what the request shows; it was seen once and reports are off, and the user can post that one all the same; nothing is asked of GitHub", r.sig === sig && r.found && v.length === 1 && v[0].session === "s-1" && shown.ok && shown.preview.body.includes("server/notes.ts") && row.asked && row.canSend && !(await x.row(older)).asked && gh.seen.length === from, J([r, sig, older, row]));
    const none = x.q.answer(r.id, "none") as any, un = await x.row(sig), mine = await x.row(none.request?.sig);
    check("joined: \"It is another problem\" takes that one back and makes the report that names only the part and the kind; it cannot be said a second time", none.ok && none.request.sig !== sig && !none.request.found && !un.asked && !un.canSend && mine?.about?.part === "notes" && mine.about.what === "stuck" && mine.canSend && !(x.q.answer(r.id, "none") as any).ok, J([none, un, mine]));
    const sm = rig(), ss = sm.add(rec(), M), s0 = sm.q.add(now, "s-1")!, sa = sm.q.answer(s0.id, "same") as any, skept = sm.make().q.view()[0], srow = await sm.row(ss), sn = sm.q.answer(s0.id, "none") as any, sx = sm.q.answer(s0.id, "same") as any;
    check("joined: \"the same problem\" is kept over a restart, tells the other pages and leaves the report waiting for the yes; it can still be taken back, and a report of the answers alone has nothing to be the same as", !s0.same && sa.ok && sa.request.same === true && sa.request.sig === ss && skept.same === true && srow.asked && sm.over.length === 2 && sn.ok && sn.request.same === undefined && !sn.request.found && sx.status === 409, J([s0, sa, skept, srow, sn, sx]));
    const e = rig(), day = e.add(rec(), 5 * H); e.add(rec({ frames: at("server/notes.ts", 1) }), 30 * H); const e1 = e.q.add(now, "s-1")!, e2 = e.q.add({ ...now, when: "earlier" }, "s-2")!;
    check("joined: a problem of five hours ago only when it was \"earlier\"; without one the report names part and kind alone", !e1.found && !!e1.sig && e2.found && e2.sig === day, J([e1, e2]));
    const o = rig(); o.add(rec({ kind: "session-end", frames: [], message: "x" }), M); const disk = o.add(rec({ errorClass: "Error", errno: "ENOSPC" }), 5 * M), dr = o.q.add(now, "s-1")!, w = await o.row(disk);
    check("joined: what this computer caused is shown with its cause and can be reported anyway", dr.sig === disk && w.canSend && /this computer/.test(w.why), J([dr, w]));
    const no = rig(), gone = no.add(rec(), M); await no.r.dismiss(gone, "one"); const nr = no.q.add(now, "s-1")!; check("joined: a problem the user chose not to report is not shown again; the report names part and kind", !nr.found && nr.sig !== gone, J(nr));
    const pb = rig(), ps = pb.q.add({ part: "playbook", what: "wrong-result", when: "now" }, "s-1")!; check("joined: one about the rules goes to the playbook's repository", (pb.r.preview(ps.sig) as any).preview?.repo === "test-owner/playbook-test", J(ps));
    const part = (o: object) => partsOf({ component: "apad", kind: "exception", topFrame: "-", where: "", ...o } as any).sort().join();
    check("a problem's part: by its flow's file, its kind, its place in the program; else \"other\"", part({ topFrame: "server/backup.ts:x" }) === "backup" && part({ topFrame: "server/main.ts:x" }) === "page,settings,start" && part({ kind: "client", topFrame: "web/app.js:x" }) === "page" && part({ topFrame: "server/notes-both.ts:x" }) === "notes" && part({}) === "other" && part({ component: "playbook" }) === "playbook" && part({ seen: { part: "usage" } }) === "usage", part({ topFrame: "server/main.ts:x" }));
    // it goes with a yes, a no, or time; a restart keeps it; no mode posts it
    const y = rig({ mode: "ask" }), y1 = y.q.add(now, "s-1")!, again = y.make(), kept = again.q.view(); y.r.setMode("auto"); (y.r as any).s.firstSendConfirmed = true; const p0 = posts(0); await y.r.tick({ outbox: true }); await y.r.tick(); const quiet = posts(0) === p0;
    const s = await send(y.r, y1.sig) as any, left = y.q.view().length, back = (y.t.t += M, y.q.add(now, "s-1")!), said = y.q.view()[0];
    check("a request waits also over a restart, is never sent by automatic sending, and is gone once the report was posted; asked for again it says that it was reported already", kept.length === 1 && kept[0].id === y1.id && quiet && s.ok && s.state === "sent" && left === 0 && back.sig === y1.sig && said?.state === "sent" && /already reported/.test(said.text ?? ""), J([kept, quiet, s, left, said]));
    const c = rig(), cs = c.add(rec(), M), c1 = c.q.add(now, "s-1")!, closed = c.q.answer(c1.id, "close"), cr = await c.row(cs), c2 = c.q.add(now, "s-2")!; await c.r.dismiss(c2.sig, "one"); const c3 = c.q.view().length, c4 = c.q.add(now, "s-3")!; c.t.t += 7 * 24 * H; const c5 = c.q.view().length;
    check("a request is gone with the user's no, with \"Not this one\" and after 7 days; what it named is then as before", closed.ok && !cr.asked && c3 === 0 && !!c4 && c5 === 0 && !(c.q.answer(c1.id, "close") as any).ok && (c.q.answer(c4.id, "post") as any).status === 400, J([closed, cr, c3, c5]));
    const tw = rig(), ts2 = tw.add(rec(), M); tw.q.add(now, "s-1"); const t2 = tw.q.add(now, "s-1")!; tw.q.answer(t2.id, "close"); const tr = await tw.row(ts2); check("the same request handed over twice, then closed: the problem no longer counts as asked for", !tr.asked && tw.q.view().length === 0, J([t2, tr]));
    const ov = rig(), os = ov.add(rec(), M), o1 = ov.q.add(now, "s-1")!; ov.q.view(); const at1 = ov.over.length; ov.q.answer(o1.id, "none"); const at2 = ov.over.join(); ov.q.answer(o1.id, "close"); ov.q.view(); const at3 = ov.over.length, o2 = ov.q.add(now, "s-2")!; await ov.r.dismiss(os, "one"); ov.q.view(); ov.q.view(); const o3 = ov.q.add({ ...now, part: "usage" }, "s-3")!; ov.t.t += 7 * 24 * H; ov.q.view();
    check("the open pages are told once when a request is over (closed, settled, 7 days old) and when it stands for another report, and not while it waits", at1 === 0 && at2 === o1.id && at3 === 2 && J(ov.over) === J([o1.id, o1.id, o2.id, o3.id]), J([o1.id, o2.id, o3.id, ov.over]));
    const lo = rig(), here = lo.add(rec({ kind: "repeat", errorClass: "", message: "", frames: [], seen: { sign: "repeat", flow: "notes-round", steps: [{ flow: "notes-round", step: "sync", times: 1 }] } }), M), lr = lo.q.add(now, "s-1")!; check("joined: what stays on this computer is not what a request shows; the report then names part and kind", !!here && !lr.found && !!lr.sig && lr.sig !== here, J(lr));
    const b4 = rig(), bs = b4.add(rec(), M); b4.r.ask(bs); const br = b4.q.add(now, "s-1")!; b4.q.answer(br.id, "close"); check("the user's own request for the same problem stays when a session's is closed", (await b4.row(bs)).asked, J(br));
    const f = rig(), four = [1, 2, 3, 4].map(() => f.q.add({ ...now, what: "slow" }, "s-1")), other = f.q.add(now, "s-2"), lines = f.q.view().length; f.t.t += H; const next = f.q.add(now, "s-1");
    check("the server takes 3 an hour of a session, whatever its program says, and another session's beside them; the same one twice is one line", four.filter(Boolean).length === ASKS_MAX && !four[3] && !!other && lines === 2 && !!next, J([four, lines]));
    const m = rig(), mf = join(m.dir, "faults", "requests.json"); m.q.add(now, "s-1"); const one = JSON.parse(readFileSync(mf, "utf8"))[0]; writeFileSync(mf, J([{ ...one, part: "jane" }, { ...one, id: "x" }, { ...one, sig: "jane" }, { ...one, note: "jane" }, 5, null])); const mk = m.make().q.view(); writeFileSync(mf, "{"); const mz = m.make().q.view();
    check("a kept request that is not whole is left out, and no word that is not a name of the table comes out of the file", mk.length === 1 && !/jane/.test(J(mk)) && mz.length === 0, J([mk, mz]));
  }
  await serverPart();
} catch (e) { check("the test ran to its end", false, String((e as Error)?.stack ?? e)); }
finally { for (const p of procs) try { p.kill("SIGKILL"); } catch {} gh.stop(); try { rmSync(base, { recursive: true, force: true }); } catch {} }
process.on("exit", () => { try { rmSync(base, { recursive: true, force: true }); } catch {} });

// ---- a real server and the stand-in Claude Code ----
async function serverPart() {
  const S = join(base, "srv"), home = join(S, "home"), st = join(S, "state"), root = join(S, "projects"), proj = join(root, "plain"), jobs = join(S, "jobs"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts");
  for (const d of [home, st, proj, jobs]) mkdirSync(d, { recursive: true });
  // The stand-in runs a command as Claude Code does: first the PreToolUse hooks whose matcher takes the tool, then, unless one
  // denied it, the command itself, both by the system's shell. `<name>.job` = {in: folder's name, command}.
  writeFileSync(fake, `${NO_AGENTS}${HOOK_ARGV}const a = process.argv.slice(2), fs = require("node:fs"), path = require("node:path"), dir = ${J(jobs)}, WIN = process.platform === "win32", here = path.basename(process.cwd());
if (a.includes("--version")) { console.log("2.1.340 (Claude Code)"); process.exit(0); }
if (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings\\n  --append-system-prompt-file\\n  --disallowedTools\\n  --allowedTools"); process.exit(0); }
const at = a.indexOf("--settings"), st = at < 0 ? {} : JSON.parse(a[at + 1].startsWith("{") ? a[at + 1] : fs.readFileSync(a[at + 1], "utf8")), pi = a.indexOf("--append-system-prompt-file"), prompt = pi < 0 ? "" : fs.readFileSync(a[pi + 1], "utf8");
const hook = (h, input) => { const r = Bun.spawnSync(hookArgv(h), { stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", windowsHide: true }); return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() }; };
fs.writeFileSync(path.join(dir, here + ".up"), JSON.stringify({ prompt, hooks: st.hooks, args: a.filter((x) => !x.startsWith("{")) }));
setInterval(() => { for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".job"))) { const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); if (j.in !== here) continue; fs.rmSync(path.join(dir, f)); const done = (x) => { const o = path.join(dir, f.replace(/job$/, "out")); fs.writeFileSync(o + ".tmp", JSON.stringify(x)); fs.renameSync(o + ".tmp", o); };
  if (j.event) { done((st.hooks?.[j.event] ?? []).flatMap((g) => g.hooks).map((h) => hook(h, JSON.stringify({ hook_event_name: j.event, cwd: process.cwd(), ...j.input })))); continue; }
  if (j.tool) { done((st.hooks?.PreToolUse ?? []).filter((g) => new RegExp(g.matcher).test(j.tool)).flatMap((g) => g.hooks).map((h) => hook(h, JSON.stringify({ hook_event_name: "PreToolUse", cwd: process.cwd(), tool_name: j.tool, tool_input: j.input })))); continue; }
  const tool = WIN ? "PowerShell" : "Bash", hooks = (st.hooks?.PreToolUse ?? []).filter((g) => new RegExp(g.matcher).test(tool)).flatMap((g) => g.hooks).map((h) => hook(h, JSON.stringify({ hook_event_name: "PreToolUse", cwd: process.cwd(), tool_name: tool, tool_input: { command: j.command } })));
  const said = hooks.map((h) => { try { return JSON.parse(h.out).hookSpecificOutput; } catch { return null; } }).filter(Boolean), res = said.some((s) => s.permissionDecision === "deny") ? null : hook({ command: j.command }, "");
  done({ hooks, said, res }); } }, 50);
`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n`);
  const env: Record<string, string> = { ...process.env as any, APAD_TEST_GH: "none", APAD_TEST_GITHUB_API: gh.url, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_TEST_WRITE_TRACE: "", APAD_FAULT_POLL_MS: "200" };
  if (!existsSync(join(APAD_DIR, "agentic-pipeline-playbook", "templates", "project"))) env.APAD_PLAYBOOK_DIR = join(APAD_DIR, "server", "fixtures", "playbook");
  delete env.CLAUDE_CONFIG_DIR; delete env.APAD_GUI_LOG; delete env.PLAYBOOK_FAULT_DIR; delete env.APAD_USAGE_DIR;
  const ts = await startTestServer({ config: cfg, state: st, env, onProc: (p) => procs.push(p) });
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(ts.base + path, { method, headers: { authorization: `Bearer ${ts.token}`, "content-type": "application/json" }, body: body === undefined ? undefined : J(body) }); return { status: r.status, j: await r.json().catch(() => null) as any }; };
  const read = (f: string) => { try { return JSON.parse(readFileSync(join(jobs, f), "utf8")); } catch { return null; } }; let k = 0;
  const does = async (where: string, command: string | object) => { const id = `j${k++}`; writeFileSync(join(jobs, `${id}.tmp`), J({ in: where, ...(typeof command === "string" ? { command } : command) })); renameSync(join(jobs, `${id}.tmp`), join(jobs, `${id}.job`)); await until(() => read(`${id}.out`)); return read(`${id}.out`); };
  try {
    await until(async () => !!(await call("GET", "/api/claude")).j?.version);
    const ses = (await call("POST", "/api/sessions", { path: proj })).j?.session; await until(() => read("plain.up")); const up = read("plain.up"), cmd = askCommand()!, at = gh.seen.length;
    check("server: a session in a project without the playbook is told the command and that a yes in the chat does not count, and has the hook before a command runs", up.prompt.includes(cmd) && /a yes in this chat does not count/.test(up.prompt) && !up.args.some((a: string) => a.includes("report-ask.ts")) && /reportguard\.ts/.test(J(up.hooks.PreToolUse)) && up.hooks.PreToolUse[0].hooks[0].onFailure === "continue" && (!WIN || (up.hooks.PreToolUse[0].hooks[0].command === process.execPath.replace(/\\/g, "/") && Object.values(up.hooks as Record<string, any[]>).flat().flatMap((g) => g.hooks).every((h: any) => Array.isArray(h.args)))), J([up?.args, up?.hooks?.PreToolUse]));
    const lists = await does("plain", cmd), one = await does("plain", `${cmd} --part notes --what stuck`), free = await does("plain", `${cmd} --part notes --what "it lost my file"`), ls = await does("plain", "ls"); let list: any[] = []; await until(async () => (list = (await call("GET", "/api/reports")).j.requests ?? []).length > 0);
    const row = (await call("GET", "/api/reports")).j, pv = await call("GET", `/api/reports/preview?sig=${list[0]?.sig}`), mine = row.rows.find((r: any) => r.sig === list[0]?.sig);
    check("server: the command as this system's shell runs it: allowed without a question, it hands the request over, which waits on the page with its preview while reports are off; nothing was posted; free text and another command get no permission from the hook, and free text hands over nothing",
      lists.said[0]?.permissionDecision === "allow" && lists.res.code === 0 && lists.res.out.includes("--part") && one.said[0]?.permissionDecision === "allow" && one.res.code === 0 && /nothing is posted by this/.test(one.res.out) && !free.said.length && free.hooks[0].code === 0 && free.res.code === (WIN ? 1 /* PowerShell's -Command says 1 for any failure */ : 2) && /^Nothing was handed over/.test(free.res.err || free.res.out) && !ls.said.length && ls.res.code === 0
      && list.length === 1 && list[0].session === ses.id && list[0].part === "notes" && row.mode === "off" && mine?.canSend && mine.asked && pv.j?.body.includes("| what | stuck |") && gh.seen.length === at, J({ lists, one, free, ls, list, mine, pv }));
    const more = [await does("plain", `${cmd} --part page --what slow`), await does("plain", `${cmd} --part usage --what missing`), await does("plain", `${cmd} --part start --what error`)]; await until(async () => (list = (await call("GET", "/api/reports")).j.requests).length >= 3);
    check("server: the fourth request of an hour is refused, and the user is told of the menu", more.map((m) => m.res.code).join() === "0,0,1" && /at most 3/.test(more[2].res.out) && list.length === 3, J([more, list.length]));
    const h = (await call("POST", "/api/helper", { cols: 100, rows: 30 })).j?.session; await until(() => read("work.up")); const hu = read("work.up"), hr = await does("work", `${cmd} --part settings --what wrong-result`); await until(async () => (list = (await call("GET", "/api/reports")).j.requests).length >= 4);
    check("server: a helper's session hands one over the same way", hu.prompt.includes(cmd) && hr.said[0]?.permissionDecision === "allow" && hr.res.code === 0 && list.some((r) => r.session === h.id && r.part === "settings"), J([hr, list]));
    await guard(does, call, ts, proj, st, ses.id, home);
    const no = await call("POST", "/api/reports/request", { id: list[0].id, act: "close" }), bad = await call("POST", "/api/reports/request", { id: list[1].id, act: "post" }), after = (await call("GET", "/api/reports")).j.requests;

    check("server: the page's no ends one, and nothing else is taken for an answer", no.status === 200 && bad.status === 400 && after.length === 3 && !after.some((r: any) => r.id === list[0].id), J([no, bad, after.length]));
    const asked = join(st, "usage", `${ses.id}.asked`), was = existsSync(asked), marks = ["refused", "likely"].map((m) => join(st, "usage", `${ses.id}.${m}`)); for (const m of marks) writeFileSync(m, "{}"); await call("DELETE", `/api/sessions/${ses.id}`); await until(() => !existsSync(asked)); await Bun.sleep(50);
    check("server: what the session kept about its requests and its refusals goes with it; its requests stay for the user", was && !existsSync(asked) && !marks.some((m) => existsSync(m)) && (await call("GET", "/api/reports")).j.requests.some((r: any) => r.session === ses.id));
  } finally { await call("POST", "/api/stop").catch(() => null); await until(() => ts.proc.exitCode !== null); }
}

// ---- the guard in that session, the end of its turns, Check APAD ----
async function guard(does: (where: string, x: string | object) => Promise<any>, call: (m: string, p: string, b?: unknown) => Promise<{ status: number; j: any }>, ts: { base: string; proc: Bun.Subprocess }, proj: string, st: string, id: string, home: string) {
  const mine = "jane/site", theirs = Object.values(JSON.parse(readFileSync(join(APAD_DIR, "server", "moved.json"), "utf8")) as Record<string, string>)[0], usage = join(st, "usage"), port = new URL(ts.base).port, cmd = askCommand()!;
  // a stand-in GitHub CLI: it only notes that it was started, so that a refusal is seen as nothing having run
  const bin = join(base, "gh-bin"), ran = join(base, "gh-ran"); mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, "gh.ts"), `require("node:fs").appendFileSync(${J(ran)}, process.argv.slice(2).join(" ") + "\\n");`);
  const gh = (args: string) => (WIN ? `function gh { & '${process.execPath}' '${join(bin, "gh.ts")}' @args }; gh ${args}` : `gh() { '${process.execPath}' '${join(bin, "gh.ts")}' "$@"; }; gh ${args}`), started = () => { try { return readFileSync(ran, "utf8"); } catch { return ""; } };
  const turn = async (stop = {}) => (await does("plain", { event: "Stop", input: { stop_hook_active: false, last_assistant_message: "Done.", ...stop } }))[0], prompt = async (text: string) => (await does("plain", { event: "UserPromptSubmit", input: { prompt: text } })).map((h: any) => h.out).join(""), done = () => { try { return readFileSync(join(usage, `${id}.done`), "utf8"); } catch { return ""; } };
  const asked = readFileSync(join(usage, `${id}.asked`), "utf8"); await prompt("hello"); const ended0 = await turn();
  const bad = await does("plain", gh(`issue create -R ${theirs} -t x -b y`)), good = await does("plain", gh(`issue create -R ${mine} -t x -b y`)), key = await does("plain", `cat '${join(st, "token")}'`), route = await does("plain", { tool: "Bash", input: { command: `curl -d x http://127.0.0.1:${port}/api/reports/send` } }), other = await does("plain", { tool: "Bash", input: { command: `curl -d x http://127.0.0.1:${Number(port) + 1}/api/reports/send` } });
  const mcp = await does("plain", { tool: "mcp__github__create_issue", input: { owner: theirs.split("/")[0], repo: theirs.split("/")[1], title: "x" } }), mcpOwn = await does("plain", { tool: "mcp__github__create_issue", input: { owner: "jane", repo: "site", title: "x" } }), watch = await does("plain", { tool: "Monitor", input: { command: `gh issue comment 5 -R ${theirs} -b x` } }), said = (h: any[]) => { try { return JSON.parse(h[0].out).hookSpecificOutput; } catch { return null; } };
  check("guard: in a real session its own post to APAD's repository is refused before it runs and told the command that hands it over; the same in the user's own repository runs; so for a connected service's tool, a watch, APAD's sign-in, and the request that sends (at this APAD's port, not at another's)",
    ended0.out === "" && bad.res === null && bad.said[0]?.permissionDecision === "deny" && bad.said[0].permissionDecisionReason.includes(cmd) && good.res?.code === 0 && !good.said.length && started() === `issue create -R ${mine} -t x -b y\n` && key.res === null && /sign-in of APAD's page/.test(key.said[0].permissionDecisionReason)
    && said(route)?.permissionDecision === "deny" && said(other) === null && said(mcp)?.permissionDecision === "deny" && said(mcpOwn) === null && said(watch)?.permissionDecision === "deny", J({ ended0, bad, good, key, route, other, mcp, mcpOwn, watch, ran: started() }));
  // the end of the turn
  const before = done(), one = await turn(), mid = done(), two = await turn({ stop_hook_active: true }), after = done(), reason = (() => { try { return JSON.parse(one.out); } catch { return null; } })();
  await does("plain", gh(`issue comment 5 -R ${theirs} -b x`)); const again = await turn();
  check("end of a turn: after a refused post with nothing handed over it is held back once, with the command, and does not count as ended; the next end passes and counts, also after another refusal in the same turn", reason?.decision === "block" && reason.reason.includes(cmd) && one.code === 0 && mid === before && two.out === "" && after !== before && again.out === "", J([one, two, again, before === mid]));
  await prompt("go on"); const quiet = await turn(); await does("plain", gh(`issue comment 5 -R ${theirs} -b x`)); await prompt("something else"); const other2 = await turn(); await does("plain", `cat '${join(st, "token")}'`); const sign = await turn();
  await does("plain", gh(`issue comment 5 -R ${theirs} -b x`)); writeFileSync(join(usage, `${id}.asked`), J([Date.now() + 1])); const handed = await turn(); rmSync(join(usage, `${id}.asked`), { force: true });
  check("end of a turn: not held back without a refusal, in a later turn, after a refusal that was no post, or once the problem was handed over", [quiet, other2, sign, handed].every((x) => x.code === 0 && x.out === ""), J([quiet, other2, sign, handed]));
  await prompt("one more"); await does("plain", gh(`issue comment 5 -R ${theirs} -b x`)); const fresh = await turn(); await turn();
  check("end of a turn: a refusal in a later turn holds that one back once again", /"block"/.test(fresh.out), J(fresh));
  // a prompt that may ask for a report
  const hints = async () => (await call("GET", "/api/reports")).j.hints as { session: string }[], none = [await prompt("fix the report page of my app"), await prompt("tidy up the notes")]; await turn(); await Bun.sleep(1200); const h0 = await hints();
  const told = await prompt("O APAD tem um problema, reporta isto por favor"), ended = await turn(); await until(async () => (await hints()).length > 0); const h1 = await hints(), closed = await call("POST", "/api/reports/hint", { session: id }), h2 = await hints();
  check("a prompt that names APAD and a fault brings Claude the command, the turn's end is not held back, and the page may ask once (a line that can be closed); other prompts bring nothing", none.every((n) => n === "") && h0.length === 0 && told.includes("additionalContext") && told.includes("report-ask.ts") && ended.out === "" && h1.length === 1 && h1[0].session === id && closed.j.closed === true && h2.length === 0, J([none, h0, told, ended, h1, closed, h2]));
  await prompt("APAD hangs, report it"); writeFileSync(join(usage, `${id}.asked`), J([Date.now() + 1])); await turn(); await until(() => !existsSync(join(usage, `${id}.likely`))); await Bun.sleep(100); const h3 = await hints(); rmSync(join(usage, `${id}.asked`), { force: true });
  check("the page does not ask where the problem was handed over in that turn", h3.length === 0, J(h3));
  writeFileSync(join(usage, `${id}.asked`), asked);
  const facts = { repos: ["test-owner/apad-portal"], port: 1 }, here = join(base, "dev"); mkdirSync(join(here, ".git"), { recursive: true }); writeFileSync(join(here, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/test-owner/apad-portal\n');
  const yes = ["APAD is broken, please report that", "report this APAD problem", "Bitte melde den Fehler in APAD", "o APAD bloqueou, relata isso", "APAD se cuelga, informa del error", "signale ce problème d'APAD", "APADのバグを報告して", "apad doesn't work"], no = ["fix the report page of my app", "add an error page", "open the APAD folder", "what does APAD do?", "bug in /home/x/apad/file.ts", "apadana has a bug", "how good APAD's reports look"], off = [...yes.filter((t) => !likely(t, proj, facts.repos)), ...no.filter((t) => likely(t, proj, facts.repos)), ...yes.filter((t) => likely(t, here, facts.repos))];
  check("which prompts may ask for a report: APAD's name and such a word, in some languages; not in APAD's own repository, where they are the work", !off.length, off.join(" | "));
  // what the hook is told, and when it fails
  const pack = readFacts(packFacts({ repos: ["a/b"], port: 7, key: "/k" }), ""), older = readFacts(undefined, join(APAD_DIR, "server", "moved.json")), junk = readFacts("%%", join(base, "none"));
  const hook = (command: string, fault = "hook") => { const r = Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "reportguard.ts"), "s-9", packFacts(facts)], { stdin: Buffer.from(J({ tool_name: "Bash", cwd: proj, tool_input: { command } })), env: { ...process.env, APAD_TEST: "1", APAD_TEST_FAULT: fault, APAD_USAGE_DIR: usage }, stdout: "pipe", stderr: "pipe" }); return `${r.exitCode} ${r.stdout}`; };
  const f1 = hook("gh issue list -R test-owner/apad-portal"), f2 = hook("ls"), f3 = hook("gh issue list -R test-owner/apad-portal", ""), rec = readdirSync(join(usage, "s-9.faults")).length;
  check("when the guard fails inside it is recorded, a command that names APAD's repository is refused and any other passes; what it is told survives the command line, an older start takes the known names", /^0 .*"deny".*could not tell/.test(f1) && f2 === "0 " && f3 === "0 " && rec === 2 && J(pack) === J({ repos: ["a/b"], port: 7, key: "/k" }) && older.repos.includes(theirs) && !junk.repos.length, J([f1, f2, f3, rec, pack, older, junk]));
  // how long it takes
  const time = (argv: string[]) => { const t: number[] = []; for (let i = 0; i < 15; i++) { const a = performance.now(); Bun.spawnSync(argv, { stdin: Buffer.from(J({ tool_name: "Bash", cwd: proj, tool_input: { command: "git status && ls -la" } })), env: { ...process.env, APAD_USAGE_DIR: usage }, stdout: "ignore", stderr: "ignore" }); t.push(performance.now() - a); } return t.sort((a, b) => a - b)[7].toFixed(0); };
  writeFileSync(join(base, "empty.ts"), ""); console.log(`report-ask: one look before a command ${time([process.execPath, join(APAD_DIR, "server", "reportguard.ts"), "s-9", packFacts(facts)])} ms, an empty program ${time([process.execPath, join(base, "empty.ts")])} ms (the middle of 15)`);
  // Check APAD
  const cfg = { configDir: join(home, ".claude") } as any, w = [guardOff(cfg, st)]; mkdirSync(cfg.configDir, { recursive: true }); writeFileSync(join(cfg.configDir, "settings.json"), J({ disableAllHooks: true })); w.push(guardOff(cfg, st)); writeFileSync(join(cfg.configDir, "settings.json"), J({ disableAllHooks: false })); w.push(guardOff(cfg, st), guardOff(cfg, st, null));
  const s2 = join(base, "s2"); mkdirSync(s2); const live = { state: "live", mode: "new", dropped: ["usage capture"] }; writeFileSync(join(s2, "sessions.json"), J([live, { ...live, state: "ended" }, { ...live, mode: "task" }, { ...live, dropped: [] }])); w.push(guardOff(cfg, s2)); rmSync(join(cfg.configDir, "settings.json"));
  const health = (await call("GET", "/api/health")).j.results.find((r: any) => r.name === "problem reports");
  check("Check APAD: says that only the user can post, and names where the guard is missing: hooks switched off, a folder its command cannot name, a running session without what APAD adds", w[0] === null && /disableAllHooks/.test(w[1]!) && w[2] === null && /Rename that folder/.test(w[3]!) && /one running session was/.test(w[4]!) && health?.ok === true, J([w, health]));
}

const failed = results.filter((r) => !r).length;
console.log(`report-ask: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
