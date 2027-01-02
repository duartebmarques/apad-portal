// bun tools/notes-move-test.ts [-v] [--part there|cut|know|race|told] [--older DIR] — D101 (n) the move of a project's plan into its private notes and the way
// back (server/notes-move.ts), both systems, headless, no network: GitHub's API is the local stand-in (tools/github-standin.ts),
// its git side local bare repositories. Two devices, each with a clone of one made-up project and its notes, made once and copied
// for every case. Part `there`: look changes nothing; the bytes and the count of lines before and after, forward and back; a
// worktree with changed tasks; a writer at every step; a file with a key; the other device; the way back with an offline device,
// with words that must stay private, with changes made meanwhile; what stops a move. Part `cut`: ended after each step, both ways,
// as if killed, and run again. Part `know`: what a run cannot know by itself
// (another device went on with the plan, a text that cannot be compared, a folder in use) ends in both texts or a name, never in silence. Part `race`: what somebody writes between a look and a write, below the pointer
// line, or where a folder cannot be listed. Part `told`: the line of a way back that has begun. --older DIR = the program files of an older APAD (`git archive <tag> server tools`), which
// then syncs the other device (olderThere). One line per check.
import "./help";
import { checker, dropFolder, endFolder, testGit } from "./suite";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { githubStandIn } from "./github-standin";
import { quietNetSelf, stopIfInstalled } from "../server/os";
await quietNetSelf(); // D109
process.env.APAD_TEST = "1";
const PARTS = ["there", "cut", "know", "race", "told"], PART = process.argv.includes("--part") ? process.argv[process.argv.indexOf("--part") + 1] : "";
if (process.argv.includes("--part") && !PARTS.includes(PART)) throw new Error(`no part ${PART}`);
if (!PART) { let bad = 0; for (const p of PARTS) bad += (await Bun.spawn([process.execPath, import.meta.path, ...process.argv.slice(2), "--part", p], { stdout: "inherit", stderr: "inherit", windowsHide: true } as any).exited) ? 1 : 0; process.exit(bad ? 1 : 0); }
const older = process.argv.includes("--older") ? resolve(process.argv[process.argv.indexOf("--older") + 1]) : ""; if (older) await stopIfInstalled(older); // D126
const results: boolean[] = [], check = checker("notes-move", results), J = JSON.stringify;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-move-test-"))), gh = githubStandIn(), TOKEN = `${"gh" + "o_"}fake${randomBytes(16).toString("hex")}`;
delete process.env.APAD_NO_FETCH; const LOGIN = join(base, "login"); mkdirSync(join(LOGIN, "sessions"), { recursive: true }); process.env.CLAUDE_CONFIG_DIR = LOGIN; process.env.APAD_TEST_GITHUB_API = gh.url;
writeFileSync(join(base, "fake-gh.ts"), `console.log(${J(TOKEN)});`); const GH = [process.execPath, join(base, "fake-gh.ts")];
const PB = join(base, "agentic-pipeline-playbook"); cpSync(join(import.meta.dir, "..", "server", "fixtures", "playbook"), PB, { recursive: true }); writeFileSync(join(PB, "bin", "state-folder"), "# the look-up\n"); process.env.APAD_PLAYBOOK_DIR = PB;
const { takeLock } = await import("../server/notegit"), N = await import("../server/notes"), V = await import("../server/notes-move"), { lookUp, STATE_AWAY, STATE_MARK } = await import("../server/place");

type Files = Record<string, string | null>;
const G = (cwd: string, ...a: string[]) => testGit(["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", "-c", "commit.gpgsign=false", ...a]);
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return null; } };
const put = (d: string, files: Files) => { for (const [f, t] of Object.entries(files)) { if (t === null) { rmSync(join(d, f), { force: true }); continue; } mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), t); } };
/** every file below a folder but git's: name → text, byte for byte */
const snap = (d: string, rel = ""): Record<string, string> => Object.assign({}, ...(existsSync(join(d, rel)) ? readdirSync(join(d, rel)) : []).filter((n) => n !== ".git" && !(rel === "agent" && n === "private")).sort().map((n) => { const r = rel ? `${rel}/${n}` : n; return lstatSync(join(d, r)).isDirectory() ? snap(d, r) : { [r]: readFileSync(join(d, r)).toString("latin1") }; }));
const same = (a: object, b: object) => J(Object.entries(a).sort()) === J(Object.entries(b).sort());
const linesOf = (f: Record<string, string>) => Object.values(f).flatMap((t) => t.split("\n").filter((l) => l.trim()));
const bare = (d: string) => { mkdirSync(d, { recursive: true }); G(d, "init", "-q", "--bare", "-b", "main"); G(d, "config", "receive.autogc", "false"); return d; };
const hub = () => process.env.APAD_TEST_GITHUB_BASE!, NOTES = "test-owner/apad-private-notes", ID = "ann--site", BR = `p/${ID}`;
gh.onCreate((r) => { const d = bare(join(hub(), r.owner.login, `${r.name}.git`)), blob = testGit(["-C", d, "hash-object", "-w", "--stdin"], { input: "# notes\n" }).out, tree = testGit(["-C", d, "mktree"], { input: `100644 blob ${blob}\tREADME.md\n` }).out; G(d, "update-ref", "refs/heads/main", G(d, "commit-tree", tree, "-m", "Initial commit").out); });
gh.contents((o, n, p) => { const d = join(hub(), o, `${n}.git`); if (!existsSync(d)) return null; if (!p) { const r = G(d, "ls-tree", "--name-only", "HEAD"); return r.code === 0 ? r.out.split("\n").filter(Boolean) : null; } const r = G(d, "show", `HEAD:${p}`); return r.code === 0 ? r.raw : null; });

const T = (n: string) => `# Task: ${n}\nState: open\nLeft: the page\nDone-when:\n- [ ] ${n} works\n\nLog:\n- 2027-01-01 ${n} begun\n`;
const PLAN = { "agent/STATUS.md": "# STATUS\nGoal: a site\nState: built\n", "agent/ideas/BACKLOG.md": "# BACKLOG\n- [todo] one\n- [todo] two\n", "agent/tasks/door.md": T("door"), "agent/tasks/old.md": T("old").replace("open", "done"), "agent/tasks/roof.md": `${T("roof")}\nA text of its own\nin two lines, with no end`, "agent/tasks/Wände.md": T("Wände") };
const REST = { "CLAUDE.md": `# site\nPlaybook (defaults): ${PB} — core rules\n`, "agent/RULES.md": "# RULES\n", "agent/tasks/sketch.txt": "no task\n", "index.html": "<p>site</p>\n", ".gitignore": "/agent/private/\n" };
const inWork = (f: Files) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k.replace(/^agent\//, ""), Buffer.from(v!).toString("latin1")]));
const PLANNED = inWork(PLAN);

// ---- two devices with the project and its notes, the same on both ----
const on = async <X>(name: string, f: () => Promise<X>) => { process.env.APAD_TEST_MACHINE = `raw-${name}`; try { return await f(); } finally { delete process.env.APAD_TEST_MACHINE; } };
const device = (dir: string, name: string) => { const P = join(dir, name, "site"), said: string[] = [], c = { apad: join(dir, name, "apad"), project: P, store: join(dir, name, "store"), gh: GH, out: (s: string) => void said.push(s) }; return { name, P, M: join(P, "agent", "private"), W: join(P, "agent", "private", "work"), c, said, sync: () => on(name, () => N.sync(c)), look: () => on(name, () => V.look(c)), move: (o = {}) => on(name, () => V.move(c, o)), back: (o = {}) => on(name, () => V.back(c, o)) }; };
type Dev = ReturnType<typeof device>;
let repo: any = null, n = 0; const FIRST = join(base, "first");
async function prepare(): Promise<void> {
  process.env.APAD_TEST_GITHUB_BASE = join(FIRST, "github"); const site = bare(join(FIRST, "site.git")), desk = device(FIRST, "Desk"), lap = device(FIRST, "Lap");
  for (const d of [desk, lap]) {
    mkdirSync(d.c.apad, { recursive: true }); G(FIRST, "clone", "-q", site, d.P); for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["core.autocrlf", "false"]]) G(d.P, "config", k, v); if (d === desk) { G(d.P, "checkout", "-q", "-B", "main"); put(d.P, { ...PLAN, ...REST }); G(d.P, "add", "-A"); G(d.P, "commit", "-q", "-m", "site"); G(d.P, "push", "-q", "-u", "origin", "main"); }
    const r = await on(d.name, async () => { await N.keepDevice(d.c, { name: d.name }); put(d.M, d === desk ? { "log.md": "one\n" } : {}); return [await N.init(d.c, { id: ID, addresses: ["ann/site"] }), await N.sync(d.c)]; }); if (!r.every((x) => x.ok) || r[1].state !== "synced") throw new Error(`no world: ${J(r)}`);
  }
  repo = { ...gh.repos.get(NOTES)! };
}
async function world() {
  if (!repo) await prepare(); const dir = join(base, `w${++n}`); cpSync(FIRST, dir, { recursive: true }); process.env.APAD_TEST_GITHUB_BASE = join(dir, "github"); gh.repos.set(NOTES, { ...repo });
  const desk = device(dir, "Desk"), lap = device(dir, "Lap"), site = join(dir, "site.git"); for (const d of [desk, lap]) G(d.P, "remote", "set-url", "origin", site);
  const NB = join(dir, "github", "test-owner", "apad-private-notes.git"), tree = (d: Dev, branch: string) => { const t = join(dir, d.name, `wt-${branch.replace("/", "-")}`); G(d.P, "worktree", "add", "-q", "-b", branch, t); return t; };
  return { dir, desk, lap, site, tree, offline: async (f: () => Promise<void>) => { const u = process.env.APAD_TEST_GITHUB_API; process.env.APAD_TEST_GITHUB_API = "http://127.0.0.1:9"; try { await f(); } finally { process.env.APAD_TEST_GITHUB_API = u; } }, /** a file of the notes on GitHub */ sent: (f: string) => { const r = G(NB, "show", `${BR}:${f}`); return r.code === 0 && r.raw ? Buffer.from(r.raw).toString("utf8") : null; }, done: () => dropFolder(dir) };
}
/** the plan as it lies in a device's notes */
const plan = (d: Dev) => { const f = snap(d.W); delete f["README.md"]; for (const k of Object.keys(f)) if (k.startsWith("record/")) delete f[k]; return f; };
const archived = (d: Dev, day: string) => { const { "README.md": _, ...f } = snap(join(d.M, "archive", day)); return f; };
const ofProject = (d: { P: string }) => Object.fromEntries(Object.entries(snap(d.P, "agent")).map(([k, v]) => [k.slice(6), v]).filter(([k]) => /^(STATUS.*|ideas\/.*|tasks\/.*)\.md$/.test(k)));
const kind = (d: Dev) => lookUp(d.P)?.kind, mark = (d: Dev) => read(join(d.W, "README.md"))?.split("\n")[0] ?? "", clean = (d: Dev) => G(d.P, "status", "--porcelain").out;
const MOVED = { "STATUS.md": `${STATE_AWAY}\n`, "ideas/BACKLOG.md": `${STATE_AWAY}\n` };
const all = (r: { lines: string[] }) => r.lines.join(" | ");
/** the run as a program of its own, ended after a step as if killed */
async function cutAt(d: Dev, way: "move" | "back", step: string): Promise<{ cut: boolean; text: string }> {
  const { out: _, ...c } = d.c, p = Bun.spawn([process.execPath, "-e", `const V = await import(${J(join(import.meta.dir, "..", "server", "notes-move.ts"))}); const r = await V.${way}(${J(c)}); console.log(JSON.stringify(r)); process.exit(0);`], { stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_TEST_MACHINE: `raw-${d.name}`, APAD_TEST_NOTES_END_AFTER: step }, windowsHide: true } as any) as any; // not spawnSync: the stand-in answers from this process
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return { cut: out === "", text: out + err };
}

async function there(): Promise<void> {
  { // look, then the move, then the other device
    const k = await world(), { desk, lap } = k; put(desk.P, { "index.html": "<p>changed</p>\n", "agent/tasks/new.md": T("new") }); G(desk.P, "add", "index.html"); const want = { ...PLANNED, "tasks/new.md": inWork({ x: T("new") }).x };
    const before = J([snap(desk.P), snap(desk.M), G(desk.P, "rev-parse", "HEAD").out, G(desk.M, "rev-parse", "HEAD").out]), l = await desk.look();
    check("look says how many files would move and what stays, and changes nothing", l.ok && l.kind === "project" && /would move 7 files/.test(all(l)) && /stays in the project: agent\/tasks\/sketch\.txt/.test(all(l)) && J([snap(desk.P), snap(desk.M), G(desk.P, "rev-parse", "HEAD").out, G(desk.M, "rev-parse", "HEAD").out]) === before, all(l));
    const tip = G(desk.P, "rev-parse", "HEAD").out, r = await desk.move(), f = plan(desk);
    check("the move: every file, also one git does not know yet, lies in the notes with the same bytes, here and on GitHub, as many lines as before; the marker stands", r.ok && r.done && kind(desk) === "private" && mark(desk) === STATE_MARK && same(f, want) && linesOf(f).length === linesOf(want).length && Object.entries(want).every(([x, t]) => k.sent(`work/${x}`) === Buffer.from(t, "latin1").toString("utf8")) && k.sent("work/README.md")?.startsWith(`${STATE_MARK}\n`) === true, `${all(r)} ${J(f)}`);
    const names = G(desk.P, "diff", "--name-only", `${tip}..HEAD`).out.split("\n").map((x) => x.replaceAll('"', "")).sort();
    check("the project keeps two files of one line, in one commit of only these files that is not pushed; what somebody had staged is staged still, and another file in tasks/ stays", same(ofProject(desk), MOVED) && G(desk.P, "rev-list", "--count", `${tip}..HEAD`).out === "1" && names.length === 6 && names.every((x) => /^agent\/(STATUS\.md|ideas\/BACKLOG\.md|tasks\/.+\.md)$/.test(x)) && clean(desk) === "M  index.html" && read(join(desk.P, "agent/tasks/sketch.txt")) === "no task\n" && G(k.site, "rev-parse", "main").out === tip, `${clean(desk)} ${names}`);
    const again = await desk.move(), l2 = await desk.look(); check("run again: nothing is left to do, nothing changes", again.ok && again.done && l2.ok && l2.done && same(plan(desk), want) && G(desk.P, "rev-list", "--count", `${tip}..HEAD`).out === "1", `${all(again)} || ${all(l2)}`);
    await lap.sync(); put(lap.P, { "agent/tasks/door.md": `${T("door")}- 2027-01-02 on Lap, before it knew\n` }); const o = await lap.move(), h = G(lap.P, "rev-parse", "HEAD").out; await desk.sync();
    check("the other device finds the plan in the notes after a sync; what it had written at the old place is joined in, and it leaves the project's files to the next pull", o.ok && kind(lap) === "private" && /moved by another device/.test(all(o)) && h === tip && read(join(desk.W, "tasks/door.md")) === `${T("door")}- 2027-01-02 on Lap, before it knew\n` && same(plan(lap), plan(desk)) && Object.keys(plan(desk)).length === 7, `${all(o)} ${J(plan(desk))}`);
    G(desk.P, "push", "-q", "origin", "main"); G(lap.P, "checkout", "-q", "--", "agent/tasks/door.md"); G(lap.P, "pull", "-q", "--ff-only"); check("after the pull it has the pointer lines, and still finds the plan", same(ofProject(lap), MOVED) && kind(lap) === "private"); await k.done();
  }
  { // worktrees: joined, second versions, landed already, unchanged, gone
    const k = await world(), { desk } = k, a = k.tree(desk, "feat/door"), b = k.tree(desk, "fix/roof"), c = k.tree(desk, "quiet"), gone = k.tree(desk, "gone"); await dropFolder(gone);
    put(a, { "agent/tasks/door.md": T("door").replace("State: open", "State: paused") + "- 2027-01-02 in the worktree\n", "agent/tasks/extra.md": T("extra") }); G(a, "add", "-A"); G(a, "commit", "-q", "-m", "w"); put(a, { "agent/ideas/BACKLOG.md": "# BACKLOG\n- [todo] one\n- [todo] two\n- [todo] not committed\n", "agent/tasks/old.md": null });
    put(b, { "agent/tasks/roof.md": `${T("roof")}\nAnother text\n`, "agent/STATUS.md": "# STATUS\nGoal: a better site\n" }); put(c, { "agent/tasks/old.md": "landed\n" }); G(c, "commit", "-qam", "landed by squash");
    put(desk.P, { "agent/tasks/old.md": "landed\n" }); G(desk.P, "commit", "-qam", "squashed"); put(desk.P, { "agent/tasks/old.md": "landed\nand more\n", "agent/tasks/door.md": `${T("door")}- 2027-01-02 in the main checkout\n`, "agent/tasks/roof.md": `${T("roof")}\nA text changed here\n` }); G(desk.P, "commit", "-qam", "on");
    const l = await desk.look(), r = await desk.move(), f = plan(desk), want = { ...PLANNED, ...inWork({ "STATUS.md": "# STATUS\nGoal: a better site\n", "tasks/old.md": "landed\nand more\n", "tasks/extra.md": T("extra"), "ideas/BACKLOG.md": "# BACKLOG\n- [todo] one\n- [todo] two\n- [todo] not committed\n", "tasks/door.md": `${T("door").replace("State: open", "State: paused")}- 2027-01-02 in the main checkout\n- 2027-01-02 in the worktree\n`, "tasks/roof.md": `${T("roof")}\nA text changed here\n`, "tasks/roof (from fix-roof).md": `${T("roof")}\nAnother text\n` }) };
    check("worktrees: what is changed there, committed or not, comes along: joined where that is plain, a new task as it is, a free text changed at both as a second version named after its branch; a version the main branch has had already, an unchanged one and a folder that is gone add nothing", r.ok && same(f, want) && /3 worktrees read, 5 changed files/.test(all(l)) && /tasks\/roof \(from fix-roof\)\.md/.test(all(l)), `${all(l)} || ${all(r)} || ${J(f)}`);
    const d = k.tree(desk, "late"); G(d, "reset", "-q", "--hard", "HEAD~1"); put(d, { "agent/tasks/door.md": `${read(join(d, "agent/tasks/door.md"))}- 2027-01-03 a session that began before\n` }); put(b, { "agent/tasks/roof.md": `${T("roof")}\nAnother text, later\n` }); const r2 = await desk.move(), g = plan(desk);
    check("what such a session writes at the old place after the move is joined in by the next run: into the task, or into its own second version", r2.ok && same(g, { ...want, "tasks/door.md": `${want["tasks/door.md"]}- 2027-01-03 a session that began before\n`, "tasks/roof (from fix-roof).md": inWork({ x: `${T("roof")}\nAnother text, later\n` }).x }), `${all(r2)} || ${J(g)}`); await k.done();
  }
  { // a writer at every step, at the place that counts for it
    const wrong: string[] = [], steps: string[] = [], k = await world(), { desk } = k, tasks: string[] = []; let i = 0;
    const write = (s: string) => { steps.push(s); const l = `- 2027-01-02 written at ${s} ${++i}`, door = join(desk.P, "agent/tasks/door.md"), t = `agent/tasks/at-${i}.md`; writeFileSync(door, `${read(door) ?? T("door")}${l}\n`); put(desk.P, { [t]: T(`at ${i}`) }); tasks.push(t.slice(6)); };
    const r = await desk.move({ at: write }), r2 = await desk.move(), f = plan(desk), text = Object.entries(f).filter(([x]) => x.startsWith("tasks/door")).map(([, t]) => t).join("");
    for (const [x, s] of steps.entries()) { if (!text.includes(`written at ${s} ${x + 1}\n`)) wrong.push(`the line of ${s} is lost`); if (f[`tasks/at-${x + 1}.md`] !== inWork({ x: T(`at ${x + 1}`) }).x) wrong.push(`the task of ${s} is lost`); }
    check(`a session that writes into the project at each of the ${steps.length} steps of a move loses no line and no new task, at the latest with the next run; then the project has the pointer alone`, r2.ok && r2.done && !wrong.length && steps.length >= 9 && same(ofProject(desk), MOVED) && !clean(desk), `${wrong} ${steps} || ${all(r)} || ${all(r2)} || ${J(f)} ${clean(desk)}`); await k.done();
  }
  { // a file with a key
    const key = `token = ${"gh" + "p_"}${"a1B2c3D4e5".repeat(4).slice(0, 36)}`, k = await world(), { desk } = k; put(desk.P, { "agent/tasks/roof.md": `${T("roof")}- ${key}\n` }); const before = J([snap(desk.P), snap(desk.M)]), l = await desk.look(), r = await desk.move();
    check("a task with what looks like a key stops the move before anything is copied; it is named with its line, never the key", !l.ok && !r.ok && [l, r].every((x) => /agent\/tasks\/roof\.md looks like a secret \(line 9/.test(x.stops.join()) && !all(x).includes("a1B2c3")) && kind(desk) === "project" && J([snap(desk.P), snap(desk.M)]) === before, `${all(l)} || ${all(r)}`);
    put(desk.P, { "agent/tasks/roof.md": PLAN["agent/tasks/roof.md"] }); await desk.move(); put(desk.P, { "agent/tasks/roof.md": `${key}\n` }); const r2 = await desk.move(); check("one written at the old place after the move stays there and is told", !r2.ok && /written after the move and looks like a secret/.test(r2.stops.join()) && read(join(desk.P, "agent/tasks/roof.md")) === `${key}\n` && !J(plan(desk)).includes("a1B2c3"), all(r2)); await k.done();
  }
  { // the way back
    const k = await world(), { desk, lap } = k, before = ofProject(desk), head = G(desk.P, "rev-parse", "HEAD^{tree}").out; await desk.move(); const r = await desk.back(); await lap.sync(); const day = readdirSync(join(desk.M, "archive"))[0];
    check("forward and back: the same bytes, the project's files as in the commit before, as many lines; the notes keep the files in archive/, and the other device hears of it", r.ok && r.done && kind(desk) === "project" && kind(lap) === "project" && mark(lap) === "agent-work: back" && same(ofProject(desk), before) && G(desk.P, "rev-parse", "HEAD^{tree}").out === head && !clean(desk) && !Object.keys(plan(desk)).length && [desk, lap].every((d) => same(archived(d, day), before)) && linesOf(archived(lap, day)).length === linesOf(before).length, `${all(r)} ${clean(desk)}`);
    const m = await desk.move(); check("and forward once more", m.ok && m.done && kind(desk) === "private" && same(plan(desk), before), all(m)); await k.done();
  }
  { // what changed in the notes; the project not committed yet
    const k = await world(), { desk } = k; await desk.move(); put(desk.W, { "tasks/door.md": `${T("door")}- 2027-01-02 done in the notes\n`, "tasks/next.md": T("next"), "tasks/old.md": null }); const r = await desk.back({ at: (s: string) => { if (s === "committed-back") put(desk.W, { "tasks/next.md": `${T("next")}- 2027-01-02 in the last moment\n` }); } });
    const { "tasks/old.md": _, ...rest } = PLANNED, want = { ...rest, ...inWork({ "tasks/door.md": `${T("door")}- 2027-01-02 done in the notes\n`, "tasks/next.md": `${T("next")}- 2027-01-02 in the last moment\n` }) };
    check("the way back brings what the notes have by then: a changed task, a new one, one less, and a line written while it ran", r.ok && same(ofProject(desk), want) && !clean(desk), `${all(r)} ${J(ofProject(desk))} ${clean(desk)}`); await k.done();
  }
  { // only the notes' half, as where the project takes commits another way
    const { "tasks/old.md": _, ...noOld } = PLANNED, k = await world(), { desk } = k, h = () => G(desk.P, "rev-parse", "HEAD").out, was = h(), m = await desk.move({ commit: false }), still = same(ofProject(desk), PLANNED) && !clean(desk) && kind(desk) === "private"; put(desk.W, { "tasks/door.md": `${T("door")}- 2027-01-02 in the notes\n`, "tasks/old.md": null }); const fast = await desk.back({ commit: false });
    check("without a commit the move leaves the project's files and history alone; the way back is then the notes' half and what changed since, a deleted task too", m.ok && !m.done && still && fast.ok && fast.done && kind(desk) === "project" && h() === was && same(ofProject(desk), { ...noOld, ...inWork({ "tasks/door.md": `${T("door")}- 2027-01-02 in the notes\n` }) }), `${all(m)} || ${all(fast)}`);
    await desk.move(); const b1 = await desk.back({ commit: false }), waits = !b1.done && kind(desk) === "private" && same(ofProject(desk), { ...noOld, ...inWork({ "tasks/door.md": `${T("door")}- 2027-01-02 in the notes\n` }) }); G(desk.P, "add", "-A"); G(desk.P, "commit", "-q", "-m", "by hand"); const b2 = await desk.back({ commit: false });
    check("the way back without a commit puts the files there and waits: the notes count until the project's history has them", b1.ok && waits && b2.ok && b2.done && kind(desk) === "project" && !clean(desk), `${all(b1)} || ${all(b2)}`); await k.done();
  }
  { // the way back while another device is offline and writes
    const k = await world(), { desk, lap } = k; let off: any; await desk.move(); await lap.sync(); await k.offline(async () => { put(lap.W, { "tasks/door.md": `${T("door")}- 2027-01-02 offline\n`, "tasks/alone.md": T("alone") }); off = await lap.sync(); }); const r = await desk.back(), on2 = await lap.sync(); await desk.sync(); const l = await desk.look(), l2 = await lap.look(), b2 = await desk.back(), m = await desk.move();
    const back = (d: Dev, f: string) => [join(d.W, f), join(d.M, "archive", readdirSync(join(d.M, "archive"))[0], f)].map(read).includes(f === "tasks/door.md" ? `${T("door")}- 2027-01-02 offline\n` : T("alone"));
    check("a device that wrote offline meanwhile: its text is in the notes of both, where git's merge laid it, and is named by look on either device, by another way back and by a new move, which writes over none of it", r.ok && kind(lap) === "project" && [desk, lap].every((d) => back(d, "tasks/door.md") && back(d, "tasks/alone.md")) && [l, m, l2, b2].every((x) => /not in the project: .*tasks\/alone\.md.*tasks\/door\.md/.test(all(x))), `${all(r)} || offline ${all(off)} || then ${all(on2)} || ${all(l)} || ${all(m)} ${J(plan(desk))}`); await k.done();
  }
  { // private words on the way back
    const k = await world(), { desk } = k; await desk.move(); put(desk.M, { "terms.txt": "Hidden Valley\n" }); put(desk.W, { "tasks/door.md": `${T("door")}- seen in Hidden Valley\n`, "tasks/old.md": `token = ${"gh" + "p_"}${"a1B2c3D4e5".repeat(4).slice(0, 36)}\n` }); await desk.sync(); const was = J(ofProject(desk)), r = await desk.back();
    check("the way back stops at a word terms.txt keeps private and at what looks like a key, names file and line and not the word, and puts nothing into the project", !r.ok && /work\/tasks\/door\.md names something that terms\.txt keeps private \(line 9\)/.test(r.stops.join()) && /work\/tasks\/old\.md looks like a secret \(line 1/.test(r.stops.join()) && !all(r).includes("Valley") && J(ofProject(desk)) === was && kind(desk) === "private", all(r)); await k.done();
  }
  { // what stops a move
    const k = await world(), { desk } = k, t = k.tree(desk, "side"), wrong: string[] = [], stops = async (what: string, re: RegExp, c = desk.c) => { const was = J([snap(desk.P), snap(desk.M)]), r = await on("Desk", () => V.move(c)); if (r.ok || !re.test(r.stops.join()) || J([snap(desk.P), snap(desk.M)]) !== was || kind(desk) !== "project") wrong.push(`${what}: ${all(r)}`); };
    await stops("a worktree", /not the project's main checkout/, { ...desk.c, project: t }); await k.offline(() => stops("offline", /not the same as on GitHub/)); const sf = join(PB, "bin", "state-folder"); rmSync(sf); await stops("an old playbook", /does not know a moved plan/); writeFileSync(sf, "# the look-up\n");
    put(desk.M, { "work/tasks/door.md": "another text\n" }); await stops("another text in the notes", /work\/tasks\/door\.md is there already/); put(desk.M, { "work/tasks/door.md": null }); put(desk.M, { ".gitignore": `${N.IGNORE}work/tasks/old.md\n` }); await stops("a file the notes' list leaves out", /leaves work\/tasks\/old\.md out/); put(desk.M, { ".gitignore": N.IGNORE });
    check("a worktree instead of the main checkout, no connection, a playbook without the look-up, another text in the notes, a file the notes' own list leaves out: the move stops, says why and changes nothing", !wrong.length, wrong.join("\n"));
    const r0 = await desk.move({ at: (s: string) => { if (s === "copied") put(desk.W, { "tasks/door.md": "changed on its way\n" }); } }); check("GitHub has another text than the project: no marker, the project counts on", !r0.ok && /GitHub does not have tasks\/door\.md as it is here/.test(r0.stops.join()) && kind(desk) === "project" && same(ofProject(desk), PLANNED), all(r0)); put(desk.W, { "tasks/door.md": PLAN["agent/tasks/door.md"] });
    G(desk.P, "checkout", "-q", "--detach"); const r = await desk.move(); check("a project on no branch: the plan counts in the notes, and the project's files stay until it can take a commit", !r.ok && /on no branch/.test(r.stops.join()) && kind(desk) === "private" && same(ofProject(desk), PLANNED), all(r)); G(desk.P, "checkout", "-q", "main"); const r2 = await desk.move(); check("then the next run takes them out", r2.ok && r2.done && same(ofProject(desk), MOVED), all(r2)); await k.done();
  }
  { // Windows line ends in the checkout
    const k = await world(), { desk } = k; G(desk.P, "config", "core.autocrlf", "true"); put(desk.P, Object.fromEntries(Object.entries(PLAN).map(([f, t]) => [f, t.replaceAll("\n", "\r\n")]))); const r = await desk.move(), f = plan(desk); check("a checkout with Windows line ends that git takes out: the notes get the text as git has it", r.ok && same(f, PLANNED), `${all(r)} ${J(f)}`); const b = await desk.back(); check("and the way back leaves nothing changed in the project", b.ok && !clean(desk), `${all(b)} ${clean(desk)}`); await k.done();
  }
}

/** An older APAD on the other device: it carries the plan as ordinary notes, writes into it, and hears of the way back. */
async function olderThere(): Promise<void> {
  const O = await import(join(older, "server", "notes.ts")), k = await world(), { desk, lap } = k, old = () => on("Lap", () => O.sync(lap.c)) as Promise<any>; await desk.move(); const a = await old(), got = same(plan(lap), PLANNED) && mark(lap) === STATE_MARK;
  put(lap.W, { "tasks/door.md": `${T("door").replace("State: open", "State: done")}- 2027-01-02 on the older one\n` }); const b = await old(); put(desk.W, { "tasks/door.md": `${T("door")}- 2027-01-02 on the newer one\n` }); await desk.sync(); const c = await old();
  check("older: the other device's older version takes the moved plan as ordinary notes; what it writes into a task is joined with what this one logged", a.ok && got && b.ok && c.ok && same(plan(desk), { ...PLANNED, "tasks/door.md": `${T("door").replace("State: open", "State: done")}- 2027-01-02 on the newer one\n- 2027-01-02 on the older one\n` }) && same(plan(lap), plan(desk)), `${all(a)} || ${all(b)} || ${all(c)} ${J(plan(desk))}`);
  const r = await desk.back(), d = await old(); check("older: the way back reaches it too", r.ok && d.ok && kind(lap) === "project" && !Object.keys(plan(lap)).length, `${all(r)} || ${all(d)}`); await k.done();
}

const IN = ["copied", "sent", "marked", "told", "late", "out", "pointed", "compared", "committed"], BACK = ["joined", "announced", "put", "committed-back", "compared-back", "marked-back", "archiving", "archived"];
async function cut(): Promise<void> {
  const wrong: string[] = [], LATE = "- 2027-01-02 written after the end\n";
  for (const [i, step] of IN.entries()) {
    const k = await world(), { desk, lap } = k, head = G(desk.P, "rev-parse", "HEAD").out, c = await cutAt(desk, "move", step), first = i < 2, mid = `${kind(desk)} ${J(ofProject(desk))}`; if (!c.cut) wrong.push(`${step}: not ended (${c.text.slice(0, 400)})`);
    if (first ? kind(desk) !== "project" || !same(ofProject(desk), PLANNED) || G(desk.P, "rev-parse", "HEAD").out !== head : kind(desk) !== "private" || !same(plan(desk), PLANNED)) wrong.push(`${step}: what is there after the end: ${mid}`);
    const changed = first ? join(desk.P, "agent/tasks/door.md") : join(desk.W, "tasks/door.md"); writeFileSync(changed, T("door") + LATE); // the place that counts is written into before the next run
    const r = await desk.move(); await lap.sync(); if (!(r.ok && r.done && same(plan(desk), { ...PLANNED, "tasks/door.md": inWork({ x: T("door") + LATE }).x }) && same(plan(lap), plan(desk)) && same(ofProject(desk), MOVED) && !clean(desk) && G(desk.P, "rev-list", "--count", `${head}..HEAD`).out === "1" && !existsSync(join(desk.M, ".git", "apad-moved")))) wrong.push(`${step}: the next run: ${all(r)} ${J(plan(desk))} ${J(ofProject(desk))} ${clean(desk)}`); await k.done();
  }
  check(`a move ended after each of its ${IN.length} steps: before the marker the project counts and is as it was, after it the notes have all; the next run ends it, with what was written meanwhile, in one commit`, !wrong.length, wrong.join("\n")); wrong.length = 0;
  { const k = await world(), { desk } = k, c = await cutAt(desk, "move", "out"); put(desk.P, { "agent/tasks/old.md": "written anew\n" }); const r = await desk.move(), f = plan(desk); check("ended with the files taken out, and one written anew there before the next run: both are in the notes, as two versions", c.cut && r.ok && same(f, { ...PLANNED, "tasks/old (from main).md": "written anew\n" }) && same(ofProject(desk), MOVED), `${c.text} ${all(r)} ${J(f)}`); await k.done(); }
  for (const step of BACK) {
    const k = await world(), { desk, lap } = k; await desk.move(); const c = await cutAt(desk, "back", step), first = BACK.indexOf(step) < BACK.indexOf("marked-back"); if (!c.cut) wrong.push(`${step}: not ended (${c.text.slice(0, 400)})`);
    if (first ? kind(desk) !== "private" || !same(plan(desk), PLANNED) : kind(desk) !== "project" || !same(ofProject(desk), PLANNED)) wrong.push(`${step}: what is there after the end: ${kind(desk)} ${J(ofProject(desk))}`);
    if (!first && (await desk.move()).ok) wrong.push(`${step}: a move began in the middle of it`); writeFileSync(first ? join(desk.W, "tasks/door.md") : join(desk.P, "agent/tasks/door.md"), T("door") + LATE);
    const r = await desk.back(); await lap.sync(); const day = readdirSync(join(desk.M, "archive")); if (!(r.ok && r.done && kind(lap) === "project" && same(ofProject(desk), { ...PLANNED, "tasks/door.md": inWork({ x: T("door") + LATE }).x }) && !Object.keys(plan(desk)).length && day.length === 1 && Object.keys(archived(lap, day[0])).length === 6)) wrong.push(`${step}: the next run: ${all(r)} ${J(ofProject(desk))} ${J(plan(desk))} ${day}`); await k.done();
  }
  check(`the way back ended after each of its ${BACK.length} steps: until the last ones the notes count and have all, then the project does, and no move begins; the next run ends it with what was written since`, !wrong.length, wrong.join("\n"));
}
/** The way back says in the notes that it has begun, before the project's commit is made or asked for, and no longer than it takes. */
async function told(): Promise<void> {
  const SAYS = "agent-work-back: begun", says = (t: string | null) => !!t?.split("\n").slice(1).includes(SAYS), here = (d: Dev) => says(read(join(d.W, "README.md"))), line = "- 2027-01-02 in the project meanwhile\n";
  for (const giveUp of [false, true]) {
    const k = await world(), { desk, lap } = k; await desk.move(); put(desk.W, { "README.md": `${read(join(desk.W, "README.md"))}a line of somebody\n` }); const number = /^Marker: .+$/m.exec(read(join(desk.W, "README.md"))!)?.[0] ?? "-", b = await desk.back({ commit: false }), sent = says(k.sent("work/README.md")); await lap.sync(); const l = await desk.look(), l2 = await lap.look();
    check(`the way back while its commit is awaited${giveUp ? ", once more" : ""}: the notes say so, here, on GitHub and on the other device; first line and number of the marker stay, the plan counts in the notes, and look names it on both`, b.ok && !b.done && here(desk) && sent && here(lap) && [desk, lap].every((d) => mark(d) === STATE_MARK && kind(d) === "private" && read(join(d.W, "README.md"))!.includes(number)) && [l, l2].every((x) => /the way back has begun/.test(all(x))) && /on another device/.test(all(l2)), `${all(b)} || ${all(l)} || ${all(l2)} ${read(join(desk.W, "README.md"))}`);
    if (giveUp) put(desk.P, { "agent/tasks/door.md": T("door") + line }); else { G(desk.P, "add", "-A"); G(desk.P, "commit", "-qm", "by hand"); } const r = giveUp ? await desk.move() : await desk.back({ commit: false }); await lap.sync(); const f = plan(desk), t = read(join(desk.W, "README.md"))!;
    check(giveUp ? "given up by a move: the line is gone here, on GitHub and on the other device, what was written in the project meanwhile is in the notes, and the project has the pointer lines" : "the way back is done: the line is gone here, on GitHub and on the other device", r.ok && r.done && !t.includes(SAYS) && !k.sent("work/README.md")!.includes(SAYS) && !here(lap) && t.includes("a line of somebody\n") && (giveUp ? kind(desk) === "private" && same(f, { ...PLANNED, "tasks/door.md": inWork({ x: T("door") + line }).x }) && same(ofProject(desk), MOVED) && !clean(desk) && /given up/.test(all(r)) : kind(desk) === "project" && same(ofProject(desk), PLANNED)), `${all(r)} ${t} ${J(f)} ${clean(desk)}`); await k.done();
  }
  const wrong: string[] = []; for (const step of ["joined", "announced", "put", "committed-back", "compared-back"]) { const k = await world(), { desk } = k; await desk.move(); const c = await cutAt(desk, "back", step), r = await desk.move(); if (!(c.cut && r.ok && r.done && kind(desk) === "private" && !here(desk) && !says(k.sent("work/README.md")) && same(plan(desk), PLANNED) && same(ofProject(desk), MOVED) && !clean(desk))) wrong.push(`${step}: ${c.text} ${all(r)} ${J(ofProject(desk))} ${clean(desk)}`); await k.done(); }
  check("a way back ended after a step before the marker, and then a move: it is given up, and the notes have the plan as before", !wrong.length, wrong.join("\n"));
  { const k = await world(), { desk } = k; let before: boolean | null = null, at = ""; await desk.move(); const h = G(desk.P, "rev-parse", "HEAD").out, r = await desk.back({ write: (f: string) => { if (before === null && f.startsWith("agent/")) { before = says(k.sent("work/README.md")); at = G(desk.P, "rev-parse", "HEAD").out; } } }); check("with a commit of its own too the line is on GitHub before the first file is put into the project", r.ok && r.done && before === true && at === h && !here(desk), `${all(r)} ${before}`); await k.done(); }
}
/** A run that cannot know which text counts keeps both and names them, or stops and names the file where it lies. */
async function know(): Promise<void> {
  const key = `token = ${"gh" + "p_"}${"a1B2c3D4e5".repeat(4).slice(0, 36)}`, line = (t: string) => `- 2027-01-02 ${t}\n`, head = (d: Dev) => G(d.P, "rev-parse", "HEAD").out, MV = (d: Dev) => join(d.M, ".git", "apad-moved");
  const push = (d: Dev) => G(d.P, "push", "-q", "origin", "main"), pull = (d: Dev) => { const r = G(d.P, "pull", "-q", "--ff-only"); if (r.code !== 0) throw new Error(`no pull on ${d.name}: ${r.err ?? r.out}`); };
  /** moved on Desk, and Lap has all of it */
  const moved = async (desk: Dev, lap: Dev) => { await desk.move(); push(desk); await lap.sync(); pull(lap); };
  for (const more of [true, false]) { // the way back ended while it put the files away, then a text in work/ again
    const k = await world(), { desk } = k, old = PLAN["agent/STATUS.md"], text = more ? `${old}${line("a session still open")}` : "# STATUS\nGoal: what another device had\n"; await desk.move(); const c = await cutAt(desk, "back", "archiving"), gone = !existsSync(join(desk.W, "STATUS.md")); put(desk.W, { "STATUS.md": text }); const r = await desk.back(), f = ofProject(desk), day = archived(desk, readdirSync(join(desk.M, "archive"))[0]);
    const want = more ? { ...PLANNED, "STATUS.md": text } : { ...PLANNED, "STATUS (from the notes).md": text };
    check(more ? "the way back ended while it put the files away, and one of them written on in the notes: the newer text is in the project and in the archive" : "the same with a text that does not go on from the one put away: both are in the project and in the archive, and named", c.cut && gone && r.ok && r.done && same(f, want) && same(day, want) && !Object.keys(plan(desk)).length && (more || /STATUS \(from the notes\)\.md/.test(all(r))), `${c.text} ${all(r)} ${J(f)} ${J(day)}`); await k.done();
  }
  for (const commit of [true, false]) { // a way back begun here, ended by the other device
    const k = await world(), { desk, lap } = k; await moved(desk, lap); if (commit) { put(desk.M, { "terms.txt": "Hidden Valley\n" }); put(desk.W, { "tasks/door.md": `${T("door")}- seen in Hidden Valley\n` }); } const b = await desk.back({ commit }), open = kind(desk) === "private" && !b.done;
    if (commit) put(desk.W, { "tasks/door.md": T("door") }); else { G(desk.P, "checkout", "-q", "--", "agent"); G(desk.P, "clean", "-qfd", "agent/tasks"); } await desk.sync(); await lap.sync(); const e = await lap.back(); push(lap); await desk.sync(); pull(desk);
    const l = await desk.look(), again = await desk.back(), m = await desk.move(); check(`a way back begun here, ${commit ? "stopped at a private word" : "waiting for its commit"}, and ended by another device: look and back say the plan is in the project, and a new move works`, open && e.ok && l.ok && !/not finished/.test(all(l)) && /lies in the project already/.test(again.stops.join()) && m.ok && m.done && same(plan(desk), PLANNED), `${all(b)} || ${all(e)} || ${all(l)} || ${all(again)} || ${all(m)}`); await k.done();
  }
  { // moved here, taken back there, changed, moved again there
    const k = await world(), { desk, lap } = k; await moved(desk, lap); const b = await lap.back(); put(lap.P, { "agent/tasks/door.md": T("door") + line("in the project again") }); G(lap.P, "commit", "-qam", "door"); push(lap); await desk.sync(); pull(desk); const m = await lap.move(); put(lap.W, { "tasks/door.md": T("door") + line("in the project again") + line("in the notes again") }); await lap.sync();
    const h = head(desk), l = await desk.look(), r = await desk.move(); check("moved here, taken back and moved again by another device: this device's old record does not count, so no second version comes and the project's files are left to the pull", b.ok && m.ok && r.ok && /moved by another device/.test(all(r)) && !/written at the old place/.test(all(l)) && head(desk) === h && same(plan(desk), plan(lap)) && Object.keys(plan(desk)).length === 6, `${all(m)} || ${all(l)} || ${all(r)} ${J(Object.keys(plan(desk)))}`); await k.done();
  }
  { // the device whose text went into the archive had moved the plan itself
    const k = await world(), { desk, lap } = k; await moved(desk, lap); await k.offline(async () => { put(desk.W, { "tasks/door.md": T("door") + line("offline") }); await desk.sync(); }); const b = await lap.back(); push(lap); await desk.sync(); const RE = /not in the project: .*tasks\/door\.md/, first = [await desk.look(), await desk.move(), await desk.back()]; pull(desk); const then = [await desk.look(), await desk.back(), await desk.move()];
    check("a text that git laid into the archive is named by look, move and back on the device that wrote it too, though it had moved the plan itself; before its pull and after it", b.ok && first.every((x) => !x.ok && RE.test(all(x))) && then.every((x) => RE.test(all(x))), `${first.map(all).join(" || ")} ||| ${then.map(all).join(" || ")}`); await k.done();
  }
  for (const pushed of [false, true]) { // the other device is on a branch of its own
    const k = await world(), { desk, lap } = k; put(desk.P, { "agent/tasks/roof.md": "newer than what Lap has\n" }); G(desk.P, "commit", "-qam", "roof"); G(lap.P, "checkout", "-q", "-b", "feat"); put(lap.P, { "agent/tasks/door.md": T("door") + line("committed on the branch"), "agent/tasks/own.md": T("own") }); G(lap.P, "add", "-A"); G(lap.P, "commit", "-qm", "feat"); if (pushed) G(lap.P, "push", "-q", "-u", "origin", "feat");
    await desk.move(); await lap.sync(); const l = await lap.look(), r = await lap.move(), want = { ...PLANNED, ...inWork({ "tasks/roof.md": "newer than what Lap has\n", "tasks/door.md": T("door") + line("committed on the branch"), "tasks/own.md": T("own") }) };
    check(`what the other device has committed on a branch of its own${pushed ? ", pushed" : ", not pushed"}, is named by look and joined in by its next run; an older version it still has is not`, r.ok && same(plan(lap), want) && ["door", "own"].every((x) => all(l).includes(`since: agent/tasks/${x}.md`)) && !all(l).includes("since: agent/tasks/roof.md"), `${all(l)} || ${all(r)} ${J(plan(lap))}`); await k.done();
  }
  { // another APAD works in the notes folder just now
    const k = await world(), { desk } = k, hold = () => { const l = takeLock(join(desk.M, ".git")); if (l === "busy" || "error" in l) throw new Error("no lock"); setTimeout(() => l.release(), 700); };
    hold(); const l = await desk.look(), r = await desk.move({ at: (s: string) => { if (s === "late") hold(); } }); check("look and the question to GitHub in the middle of a move wait for another sync in the notes folder", l.ok && r.ok && r.done && same(ofProject(desk), MOVED), `${all(l)} || ${all(r)}`); await k.done();
  }
  { // refused once it was out of reach
    const k = await world(), { desk } = k, r = await desk.move({ at: (s: string) => { if (s === "late") put(desk.P, { "agent/STATUS.md": `${PLAN["agent/STATUS.md"]}${key}\n` }); } }), there = read(join(desk.P, "agent/STATUS.md")), r2 = await desk.move();
    put(desk.P, { "agent/STATUS.md": `${PLAN["agent/STATUS.md"]}and more\n` }); const r3 = await desk.move(); check("a STATUS.md with a key, written in the last moment: it lies in the project again, where the message says; put right there, the next run takes it", !r.ok && /agent\/STATUS\.md .*looks like a secret/.test(r.stops.join()) && there === `${PLAN["agent/STATUS.md"]}${key}\n` && !existsSync(MV(desk)) && !r2.ok && r3.ok && r3.done && same(plan(desk), { ...PLANNED, "STATUS.md": `${PLAN["agent/STATUS.md"]}and more\n` }) && same(ofProject(desk), MOVED), `${all(r)} || ${there} || ${all(r2)} || ${all(r3)}`); await k.done();
  }
  { // taken out, and not readable
    const k = await world(), { desk } = k, c = await cutAt(desk, "move", "out"), f = join(MV(desk), "tasks", "old.md"), other = join(k.dir, "elsewhere"), link = process.platform === "win32" || process.getuid?.() === 0; if (link) { mkdirSync(other); rmSync(f); symlinkSync(other, f, "junction"); } else { writeFileSync(f, "a last change\n"); chmodSync(f, 0); }
    const r = await desk.move(), p = join(desk.P, "agent/tasks/old.md"); let is = false; try { is = !!lstatSync(p); } catch {} const r2 = await desk.move(); if (is) { if (link) { rmSync(p, { force: true }); put(desk.P, { "agent/tasks/old.md": "a last change\n" }); } else chmodSync(p, 0o644); } const r3 = await desk.move();
    check("a file taken out that cannot be read is not deleted: it lies in the project again and is named there; readable once more, its change comes along", c.cut && !r.ok && /agent\/tasks\/old\.md/.test(r.stops.join()) && is && !r2.ok && r3.ok && r3.done && plan(desk)["tasks/old.md"] === "a last change\n" && !existsSync(MV(desk)), `${all(r)} || ${all(r2)} || ${all(r3)} ${J(plan(desk))}`); await k.done();
  }
  { // the other device took the plan back, and this one hears of it in the middle of its own run
    const k = await world(), { desk, lap } = k; await moved(desk, lap); await lap.back(); push(lap); pull(desk); const h = head(desk), r = await desk.back(); check("a way back on a device that only hears by its first sync that another one did it: the project's files stay as they are", !r.ok && /lies in the project already/.test(r.stops.join()) && same(ofProject(desk), PLANNED) && head(desk) === h && !clean(desk), `${all(r)} ${J(ofProject(desk))}`); await k.done();
    const w = await world(), d = w.desk, h2 = head(d); let b: any; const m = await d.move({ at: async (s: string) => { if (s !== "late") return; await w.lap.sync(); b = await w.lap.back(); await d.sync(); process.env.APAD_TEST_MACHINE = "raw-Desk"; } }); check("the same in the middle of a move: it takes nothing out of the project", b?.ok && !m.ok && /another device/.test(m.stops.join()) && kind(d) === "project" && same(ofProject(d), PLANNED) && head(d) === h2, `${all(m)} ${J(ofProject(d))}`); await w.done();
  }
  { // ended with the files taken out, then the plan is in the project again by another device
    const k = await world(), { desk, lap } = k, c = await cutAt(desk, "move", "pointed"); await lap.sync(); const b = await lap.back(); await desk.sync(); const l = await desk.look(), r = await desk.back(); check("ended with the files taken out, and another device took the plan back: look names them where they lie, and the next run puts them back into the project", c.cut && b.ok && /agent\/private\/\.git\/apad-moved\/STATUS\.md/.test(all(l)) && /lies in the project already/.test(r.stops.join()) && same(ofProject(desk), PLANNED) && !clean(desk) && !existsSync(MV(desk)), `${all(l)} || ${all(r)} ${J(ofProject(desk))}`); await k.done();
  }
}
/** Somebody writes between a look and a write, or what is there cannot be seen: no text is lost, and none is passed over in silence. */
async function race(): Promise<void> {
  const line = (t: string) => `- 2027-01-02 ${t}\n`, head = (d: Dev) => G(d.P, "rev-parse", "HEAD").out, project = (d: Dev) => J(ofProject(d)), SECRET = `${T("door")}- seen in Hidden Valley\n`, private1 = (d: Dev) => put(d.M, { "terms.txt": "Hidden Valley\n" });
  const LATER = { "agent/STATUS.md": `${STATE_AWAY}\nwritten below the line\n`, "agent/ideas/BACKLOG.md": `${STATE_AWAY}\n- [todo] three\n` };
  for (const way of ["move", "back"] as const) { // below the pointer line
    const k = await world(), { desk } = k; await desk.move(); put(desk.P, LATER); const l = await desk.look(), r = await desk[way](), at = way === "move" ? plan(desk) : ofProject(desk), want = { ...PLANNED, "STATUS (from main).md": "written below the line\n", "ideas/BACKLOG (from main).md": "- [todo] three\n" };
    check(`a text below the pointer line is a text: look names it, and ${way === "move" ? "the next run takes it into the notes" : "the way back brings it"}, beside the plan's own`, !l.done && ["STATUS", "ideas/BACKLOG"].every((x) => all(l).includes(`since: agent/${x}.md`)) && r.ok && r.done && same(at, want) && (way === "back" || same(ofProject(desk), MOVED)) && !clean(desk), `${all(l)} || ${all(r)} || ${J(at)} ${clean(desk)}`); await k.done();
  }
  for (const ended of [true, false]) { // a private word after the last check
    const k = await world(), { desk } = k; await desk.move(); private1(desk); await desk.sync(); const write = () => put(desk.W, { "tasks/door.md": SECRET }); let c = { cut: true, text: "" }; if (ended) { c = await cutAt(desk, "back", "marked-back"); write(); }
    const r = await desk.back({ at: (s: string) => { if (s === "marked-back") write(); } }), lies = read(join(desk.W, "tasks/door.md")) === SECRET, out = !project(desk).includes("Valley"); put(desk.W, { "tasks/door.md": T("door") + line("put right") }); const r2 = await desk.back();
    check(`a private word written into the notes ${ended ? "after a way back was ended" : "while a way back puts the files away"}: it does not come into the project; the run stops and names the file where it lies, and goes on once it is put right`, c.cut && !r.ok && /work\/tasks\/door\.md names something that terms\.txt keeps private \(line 9\)/.test(r.stops.join()) && !all(r).includes("Valley") && lies && out && r2.ok && r2.done && same(ofProject(desk), { ...PLANNED, "tasks/door.md": inWork({ x: T("door") + line("put right") }).x }), `${c.text} ${all(r)} ${lies} ${out} || ${all(r2)} ${project(desk)}`); await k.done();
  }
  for (const theirs of [false, true]) { // written while what was late is sent
    const k = await world(), { desk, lap } = k, d = theirs ? lap : desk; await desk.move(); await lap.sync(); put(d.P, { "agent/tasks/late.md": T("late") }); let wrote = false;
    const put1 = (s: string) => { d.said.push(s); if (!wrote && /^joined in/.test(s)) { wrote = true; put(d.P, { "agent/tasks/new.md": T("new"), ...(theirs ? { "agent/tasks/door.md": T("door") + line("on Lap") } : {}) }); } }; put(d.W, { "tasks/door.md": T("door") + line("in the notes") }); await d.sync(); d.c.out = put1; const r = await d.back(), f = ofProject(d);
    check(`the way back${theirs ? " on a device that had the plan moved by another" : ""}: what is written at the old place while the late texts are sent is in the project at the end`, wrote && r.ok && f["tasks/new.md"] === inWork({ x: T("new") }).x && f["tasks/late.md"] === inWork({ x: T("late") }).x && f["tasks/door.md"].includes("in the notes") && (!theirs || f["tasks/door.md"].includes("on Lap")), `${all(r)} ${J(f)}`); await k.done();
  }
  if (process.platform !== "win32" && process.getuid?.() === 0) console.log("SKIP notes-move: a folder that cannot be listed (root lists every folder)");
  else { // a folder that cannot be listed
    const shut = (d: string, on: boolean) => { if (process.platform !== "win32") chmodSync(d, on ? 0 : 0o755); else if (Bun.spawnSync(["icacls.exe", d, ...(on ? ["/deny", "*S-1-1-0:(RD)"] : ["/remove:d", "*S-1-1-0"]), "/q"], { windowsHide: true } as any).exitCode !== 0) throw new Error(`icacls: ${d}`); };
    const k = await world(), { desk } = k, h = head(desk), tasks = join(desk.P, "agent", "tasks"); let l: any, r: any; shut(tasks, true); try { l = await desk.look(); r = await desk.move(); } finally { shut(tasks, false); } const still = kind(desk) === "project" && head(desk) === h && same(ofProject(desk), PLANNED), m = await desk.move();
    check("a folder of the plan that cannot be listed stops look and move, which name it; nothing is moved, and the next run has all of it", [l, r].every((x) => !x.ok && /tasks could not be listed/.test(x.stops.join())) && still && m.ok && same(plan(desk), PLANNED), `${all(l)} || ${all(r)} || ${all(m)}`);
    const work = join(desk.W, "tasks"); let b: any; shut(work, true); try { b = await desk.back(); } finally { shut(work, false); } check("the same in the notes stops the way back", !b.ok && kind(desk) === "private" && same(plan(desk), PLANNED) && same(ofProject(desk), MOVED), all(b)); await k.done();
  }
  { // --no-commit, and only a part is committed
    const k = await world(), { desk } = k; await desk.move(); await desk.back({ commit: false }); G(desk.P, "add", "agent/tasks"); G(desk.P, "commit", "-qm", "the tasks alone"); const r = await desk.back({ commit: false }), waits = kind(desk) === "private" && !r.done && /2 files not in its history yet/.test(all(r)); G(desk.P, "add", "-A"); G(desk.P, "commit", "-qm", "all"); const r2 = await desk.back({ commit: false });
    check("the way back without a commit waits also where the project's history has the pointer line alone for STATUS and the list of plans", waits && r2.ok && r2.done && kind(desk) === "project" && same(ofProject(desk), PLANNED), `${all(r)} || ${all(r2)}`); await k.done();
  }
  for (const way of ["move", "back"] as const) { // the very moment before a file is replaced
    const k = await world(), { desk } = k, text = T("door") + line("in the last moment"); let wrote = false; if (way === "back") { await desk.move({ commit: false }); put(desk.W, { "tasks/door.md": T("door") + line("in the notes") }); } else { await desk.move({ commit: false }); put(desk.P, { "agent/tasks/door.md": T("door") + line("at the old place") }); }
    const r = await desk[way]({ write: (f: string) => { if (wrote || f !== (way === "move" ? "work/tasks/door.md" : "agent/tasks/door.md")) return; wrote = true; put(way === "move" ? desk.W : join(desk.P, "agent"), { "tasks/door.md": text }); } }), f = (way === "move" ? plan(desk) : ofProject(desk))["tasks/door.md"];
    check(`a line written in the very moment before a run replaces the file (${way}): it stays, joined with what the run brings`, wrote && r.ok && r.done && f.includes("in the last moment") && f.includes(way === "move" ? "at the old place" : "in the notes") && !existsSync(join(desk.M, ".git", "apad-moved")), `${wrote} ${all(r)} ${f}`); await k.done();
  }
  for (const way of ["move", "back"] as const) { // ended while a file is out of reach
    const k = await world(), { desk } = k, want = { ...PLANNED, "tasks/door.md": inWork({ x: T("door") + line("more") }).x }; await desk.move({ commit: false }); put(way === "back" ? desk.W : desk.P, { [way === "back" ? "tasks/door.md" : "agent/tasks/door.md"]: T("door") + line("more") });
    const c = await cutAt(desk, way, "aside"), l = await desk.look(), r = await desk[way]({ commit: way === "move" }), f = way === "move" ? plan(desk) : ofProject(desk); check(`ended while it has a file out of reach (${way}): look says where it lies, and the next run puts it back and goes on`, c.cut && /apad-moved\/(work|agent)\/tasks\/door\.md/.test(all(l)) && r.ok && same(f, want) && !existsSync(join(desk.M, ".git", "apad-moved")), `${c.text} || ${all(l)} || ${all(r)} ${J(f)}`); await k.done();
  }
}
try { await (PART === "told" ? told() : PART === "race" ? race() : PART === "know" ? know() : PART === "cut" ? cut() : older ? olderThere() : there()); } catch (e) { check("the run", false, (e as Error).stack ?? e); } finally { await (gh as any).stop?.(); await endFolder(base); }
const bad = results.filter((x) => !x).length; console.log(`notes-move-test ${PART}: ${results.length - bad}/${results.length} ok`); process.exit(bad ? 1 : 0);
