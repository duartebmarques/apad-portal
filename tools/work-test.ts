// bun tools/work-test.ts [-v] — D139 (b) to (d): what a project's work is (server/work.ts), both systems, headless, ~10 s:
// the task files and the backlog taken apart, projects of every kind with real git, hostile and broken files, how often git
// is started, the record of the stages (the playbook's own samples and damaged ones), and a real server with a session that works and asks. One line per check; selftest phase `work` reads them.
import "./help";
import { checker, NO_AGENTS, testGit } from "./suite";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { bornMark, quietNetSelf, WIN } from "../server/os";
import { living, sessionsAlive } from "../server/parallel";
import { turnFile } from "../server/turnmark";
import { parseBacklog, parseTask, stateOf, Work, type Board, type Card, type Path, type Who } from "../server/work";
import { look, parseRecord } from "../server/workrecord";
import { startTestServer } from "./test-server";
import { until } from "./wait";
await quietNetSelf(); // D109

const results: boolean[] = [], check = checker("work", results), J = JSON.stringify;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-work-test-"))), root = join(base, "projects"); mkdirSync(root);
let gits: string[] = []; const spawn = Bun.spawn; (Bun as any).spawn = (...a: any[]) => { if (/^git(\.exe)?$/.test(a[0]?.[0])) gits.push(a[0].join(" ")); return (spawn as any)(...a); };
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(base, "none"), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
let clock = 1_760_000_000; // each commit a minute after the one before
const G = (d: string, ...a: string[]) => { const at = `${clock} +0000`, r = testGit(a, { cwd: d, env: { ...env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } }); if (r.code !== 0) throw new Error(`git ${a.join(" ")}: ${r.err}`); return r.out; };
const project = (name: string, git = false) => { const d = join(root, name); mkdirSync(d); if (git) G(d, "init", "-q", "-b", "main"); return d; };
const put = (d: string, rel: string, text: string | Uint8Array) => { const f = join(d, ...rel.split("/")); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); utimesSync(f, 1_760_000_000, 1_760_000_000); };
const commit = (d: string, subject: string) => { clock += 60; G(d, "add", "-A"); G(d, "commit", "-q", "--allow-empty", "-m", subject); };
const task = (title: string, state = "open", more = "") => `# Task: ${title}\nGoal: it works\nOwner: coordinator\nState: ${state}\n${more}`;
const LOG = "Log:\n- 2026-01-02 begun\n- 2026-01-03 14:30 built\n";
const FAKE = ["sk", "live", "A1b2C3d4E5f6G7h8I9j0"].join("_"), SAVED = ["my", "own", "saved", "value"].join("."), GH = `gh${"p_"}${"A1b2C3d4E5".repeat(4)}`;
const engine = () => new Work(() => [SAVED]);
const say = (l: Card[]) => l.map((c) => `${c.kind}:${c.id ?? c.title}:${c.state}`).join(" ");
const cards = (b: Board) => [...b.planned, ...b.progress, ...b.done]; // what waits is in one of them too
/** One part's error ends that part alone. */
const part = async (name: string, f: () => Promise<void> | void) => { try { await f(); } catch (e) { check(`${name}: ran to the end`, false, String((e as Error).stack ?? e)); } };
let srv: Awaited<ReturnType<typeof startTestServer>> | null = null;
const api = async (path: string, method = "GET", body?: unknown) => { const r = await fetch(`${srv!.base}${path}`, { method, headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) }); return { status: r.status, j: await r.json() as any }; };

try {
  await part("states", () => {
    const st = (state: string, more = "") => stateOf(parseTask(task("x", state, more)));
    const got = ["open", "", "done", "done.", "done 2026-01-01", "Done (v1.2)", "done but for the pull request", "built, in review", "withdrawn", "donely"].map((x) => st(x)).join(" ");
    check("a task's own state: open and empty are planned, done is done, done but for something is in progress", got === "planned planned done done done progress progress progress off progress", got);
    const not = ["done, not merged yet", "done; review pending", "done, except the tests", "done (code only), QA open", "finished 2026-01-01, QA failed", "Done: no", "done?"].filter((x) => st(x) !== "progress"), is = ["Done!", "**done**", "finished 2026-01-01.", "done on 2026-01-01 14:30", "Completed (2026-01-01)", "closed — 2026-01-01T10:00:00Z"].filter((x) => st(x) !== "done");
    check("done only when the State says nothing else but its date", !not.length && !is.length, [not, is]);
    const more = [st("open", LOG), st("open", "Needs you: say yes\n" + LOG), st("done", "Needs you: say yes\n"), st("open", "Needs you: nothing\n"), st("open", "```\nNeeds you: an example\n```\n"), st("open", "Log:\n- 2026-13-45 no day\n"), st("open", "- 2026-01-02 not in a log\n")].join(" ");
    check("a dated line of its log puts it in progress, Needs you in front; an example, no real date, or a date outside the log do not", more === "progress waiting waiting planned planned planned planned", more);
    const t = parseTask(`\ufeff# Task: a: b\r\n**State:** open\r\n## Log\r\n- 2026-01-03 14:30 x\r\n- 2026-01-02 y\r\n## Step 1: z\r\n- 2027-01-01 a plan\r\n`);
    check("Windows line ends, a byte order mark, bold keys, a log as a heading: read; the newest line of the log counts, a later section's dates do not", t.title === "a: b" && t.state === "open" && t.at === new Date(2026, 0, 3, 14, 30).getTime() && !t.day, t);
    const b = parseBacklog("# B\n- [todo] [idea] one — more — gain\n- [todo] two (task: t1)\n- [rejected] three\n- [todo] [asked] four\n- [todo] [asked]\nplain");
    check("the backlog: open lines only, whose wish each is, its gain and its task", J(b) === J([{ text: "one — more", more: "gain", by: "claude", task: null }, { text: "two", more: "", by: "user", task: "t1" }, { text: "four", more: "", by: "user", task: null }]), b);
  });
  await part("long lines", () => {
    const N = 250_000, sp = " ".repeat(N), lines = [`State: done${sp}x`, `State: ${"done ".repeat(N / 5)}x`, `State: done${".".repeat(N)}x`, `Part of: a${'"'.repeat(N)}b`, `# a${sp}\u2028b`, `#${sp}a\u2028b`, `Goal:${sp}a\u2028b`, `Needs you:${sp}no\u2028b`, `## Step 1${sp}x\u2028`, `Log:\n- ${sp}2026-01-02`];
    const plans = [`- [todo]${sp}a\u2028b`, `- [todo] [asked]${sp}a\u2028b`, `- [todo] a (task:${sp}`, `- [todo] ${"(task: ".repeat(N / 7)}`], prog = join(base, "long.ts"); // in a program of its own: a pattern at work cannot be stopped from inside
    writeFileSync(prog, `import { parseBacklog, parseTask, stateOf } from ${J(join(import.meta.dir, "..", "server", "work.ts"))};\nconst x = JSON.parse(await Bun.stdin.text());\nconsole.log(JSON.stringify([x.lines.map((l) => { const t = parseTask(l); return [stateOf(t), t.state.length, t.part.length, t.title.length > 0]; }), x.plans.map((l) => parseBacklog(l).length)]));\n`);
    const r = Bun.spawnSync([process.execPath, prog], { stdin: Buffer.from(J({ lines, plans })), stdout: "pipe", stderr: "pipe", timeout: 60_000, windowsHide: true } as any), out = String(r.stdout); let got: any = null; try { got = JSON.parse(out); } catch {}
    check("lines of 250,000 blanks, dots or quotes: read in passing (hours, if a pattern tried them again from each place), and done plus anything is not done", got && got[0].map((x: any) => x[0]).join() === "progress,progress,progress,planned,planned,planned,planned,waiting,planned,progress" && got[0].every((x: any) => x[1] <= 300 && x[2] <= 300) && got[0][4][3] && got[0][5][3] && J(got[1]) === "[1,1,1,1]", [out.slice(0, 600), String(r.stderr).slice(0, 300), r.exitCode]);
  });
  await part("nothing", async () => {
    const b = await engine().board(project("nothing"));
    check("a project with nothing at all: one line, nothing else, no git", b.empty && !cards(b).length && !b.notes.length && /^Nothing here yet: [^\n]*\.$/.test(b.line) && !gits.length, [b, gits]);
    const d = project("no git"); put(d, "agent/tasks/a.md", task("the button is blue", "open", LOG)); put(d, "agent/tasks/README.md", "# Tasks\n"); put(d, "agent/ideas/BACKLOG.md", "- [todo] [idea] later\n- [todo] [asked] sooner — less waiting\n");
    const n = await engine().board(d); check("no git: the tasks and the plans, the user's wishes first", !gits.length && n.line === "1 in progress." && !n.notes.length && say(n.progress) === "task:a:progress" && n.progress[0].title === "The button is blue" && n.progress[0].text === "In progress, steps not recorded." && n.progress[0].steps === null && n.planned.map((c) => `${c.title}/${c.by}/${c.more}`).join(" ") === "Sooner/user/Less waiting Later/claude/null" && !n.done.length, n);
    const u = await engine().board(project("unborn", true)); check("a repository without a commit is a project with nothing", u.empty && !u.notes.length, u);
  });
  await part("git only", async () => {
    const d = project("git only", true); for (let i = 1; i <= 12; i++) commit(d, i === 12 ? "feat(page)!: the page opens\u202e faster" : `change ${i}`); G(d, "switch", "-q", "-c", "topic"); commit(d, "not on main yet");
    const b = await engine().board(d);
    check("git only: the last 10 commits of the main branch, newest first, in plain words", b.done.length === 10 && !b.empty && b.line === "Nothing is in progress. This was finished lately." && b.done[0].title === "The page opens faster" && b.done[9].title === "Change 3" && b.done.every((c) => c.kind === "commit" && c.text === "Added to the project." && c.at! > 1e12) && cards(b).length === 10, b);
    const t = project("trunk"); G(t, "init", "-q", "-b", "trunk"); commit(t, "first"); const tb = await engine().board(t); check("a main branch of another name: the one checked out", tb.done[0]?.title === "First", tb);
    const w = join(root, "worktree"); G(d, "worktree", "add", "-q", w, "main"); const wb = await engine().board(w); check("a worktree of it: the same commits", J(wb.done) === J(b.done), wb);
    const broken = project("broken", true); commit(broken, "x"); writeFileSync(join(broken, ".git", "refs", "heads", "main"), `${"1".repeat(40)}\n`); put(broken, "agent/tasks/a.md", task("a")); const e = engine(), bb = await e.board(broken), n = gits.length; await e.board(broken);
    check("a repository git cannot read: one line says so, the tasks are there, and git is not asked again at once", bb.notes.length === 1 && /could not be read just now/.test(bb.notes[0].text) && say(bb.planned) === "task:a:planned" && gits.length === n, [bb, gits.slice(n)]);
  });
  await part("many", async () => {
    const d = project("many", true); for (let i = 0; i < 40; i++) put(d, `agent/tasks/t${i}.md`, task(`${i} ${"a long title ".repeat(40)}`, i < 10 ? "done" : "open", i % 4 === 3 ? "Needs you: choose a colour\n" : i % 4 === 2 ? LOG : "")); commit(d, "docs: forty tasks");
    const e = engine(), b = await e.board(d), n = gits.length;
    check("40 tasks: each in its column, titles bounded, the first line counts them", b.done.length === 11 && b.waiting.length === 10 && b.progress.length === 8 && b.planned.length === 22 && b.waiting.every((c) => c.state === "waiting" && [...b.planned, ...b.done].filter((x) => J(x) === J(c)).length === 1) && b.done.filter((c) => c.state === "waiting").length === 2 && b.line === "10 things wait for you. 8 in progress." && cards(b).every((c) => c.title.length <= 300) && b.waiting[0].text === "Choose a colour", [b.line, say(cards(b))]);
    let masked = 0; const look = String.prototype.matchAll; String.prototype.matchAll = function (this: string, re: any) { masked++; return look.call(this, re); }; // each text that is looked through for keys goes through it
    let again: Board; try { again = await e.board(d); } finally { String.prototype.matchAll = look; }
    check("nothing changed: the second answer is the same, starts no git and looks through no text again", n > 0 && gits.length === n && J(again) === J(b) && !masked, [masked, gits.slice(n)]);
    put(d, "agent/tasks/t39.md", task("t39", "done 2026-01-01")); const c = await e.board(d); check("a changed file is read again, still without git", c.waiting.length === 9 && c.planned.length === 21 && c.done.length === 12 && gits.length === n, [c.line, gits.slice(n)]);
    commit(d, "one more"); const f = await e.board(d); check("a new commit is seen", gits.length > n && f.done.some((x) => x.title === "One more"), f.done);
    const o = project("over"); for (let i = 0; i < 205; i++) put(o, `agent/tasks/t${i}.md`, task(`${i}`)); put(o, "agent/ideas/BACKLOG.md", "- [todo] x\n".repeat(203)); const ob = await engine().board(o);
    check("more than 200 tasks or plans: 200 of each, and a line for the rest", ob.planned.length === 400 && J(ob.notes.map((x) => x.text)) === J(["5 older tasks are not shown.", "3 more plans are not shown."]) && ob.notes.every((x) => x.left), [ob.planned.length, ob.notes]);
  });
  await part("removed", async () => {
    const d = project("removed", true); put(d, "agent/tasks/finished.md", task("the finished one", "done")); put(d, "agent/tasks/left.md", task("the left one", "open", LOG)); put(d, "agent/tasks/old-name.md", task("the renamed one")); put(d, "agent/tasks/aufräumen.md", task("the last one", "done")); put(d, "agent/tasks/stays.md", task("the one that stays"));
    put(d, "agent/ideas/BACKLOG.md", "- [todo] [asked] seen as a task (task: left)\n- [todo] [asked] on its own (task: none such)\n"); commit(d, "begin");
    for (const f of ["finished", "left", "old-name"]) rmSync(join(d, "agent", "tasks", `${f}.md`)); put(d, "agent/tasks/new-name.md", task("the renamed one")); commit(d, "clear up"); rmSync(join(d, "agent", "tasks", "aufräumen.md")); commit(d, "more");
    const b = await engine().board(d), t = b.done.filter((c) => c.kind === "task");
    check("a removed task: done when its last state was done, else taken off the list, since that commit; one that was renamed shows once", say(t) === "task:aufräumen:done task:finished:done task:left:off" && t[0].title === "The last one" && t[0].at === clock * 1000 && t[1].at === (clock - 60) * 1000 && t[2].text === "Taken off the list." && say(b.planned.slice(0, 2)) === "task:new-name:planned task:stays:planned", [say(b.done), say(b.planned)]);
    check("a plan that names a task shows as the task alone; one that names none that is there shows", b.planned.filter((c) => c.kind === "idea").map((c) => c.title).join() === "On its own", b.planned);
  });
  await part("hostile", async () => {
    const d = project("hostile", true), out = join(base, "outside"); mkdirSync(out); writeFileSync(join(out, "secret.md"), task("a file outside")); mkdirSync(join(out, "tasks")); writeFileSync(join(out, "tasks", "x.md"), task("a folder outside"));
    put(d, "agent/tasks/big.md", task("too big") + "x".repeat(10 * 1024 * 1024)); put(d, "agent/tasks/latin.md", Buffer.concat([Buffer.from("# Task: Aufr"), Buffer.from([0xe4]), Buffer.from("umen\nState: open\nGoal: \xff\n", "latin1")])); put(d, "agent/tasks/zero.md", "a\0b");
    put(d, "agent/tasks/html.md", task("<img src=x onerror=alert(1)>\u202e\u0007 end")); put(d, "agent/tasks/empty.md", ""); mkdirSync(join(d, "agent", "tasks", "folder.md"));
    put(d, "agent/tasks/keys.md", `# Task: use ${FAKE} for it\nGoal: with ${GH} and ${SAVED}\nNeeds you: open https://me:${"Pa55"}word@host.example.net/x\n`); put(d, `agent/tasks/${GH}.md`, ""); put(d, "agent/ideas/BACKLOG.md", `- [todo] the key ${FAKE} — ${GH}\n`); commit(d, `fix: ${GH} is out`);
    let linked = true; try { symlinkSync(join(out, "secret.md"), join(d, "agent", "tasks", "link.md"), "file"); } catch { linked = false; } // Windows without the right to make one
    const b = await engine().board(d), all = J(b), note = (t: string) => b.notes.find((n) => n.title === t)?.text ?? "", c = (id: string) => cards(b).find((x) => x.id === id);
    check("a 10 MB file, a file that is no text, a folder of that name: a plain line each, and the rest is there", note("Big") === "This task is too large to show." && /not a text file/.test(note("Zero")) && /could not be read/.test(note("Folder")) && c("empty")?.title === "Empty" && b.notes.length === 3 + Number(linked), b.notes);
    check("a link out of the project is not followed", !/outside/i.test(all) && (linked ? /only a pointer to a file kept somewhere else/.test(note("Link")) : WIN), b.notes);
    check("broken UTF-8 shows as far as it can be read", c("latin")?.title === "Aufr\ufffdumen" && c("latin")?.state === "planned", c("latin"));
    check("markup stays text, without signs that turn or hide it", c("html")?.title === "<img src=x onerror=alert(1)> end", c("html"));
    check("a planted key, a saved secret and a password in an address are nowhere in the answer, not in a commit or a file's name either", ![FAKE, GH, SAVED, "Pa55"].some((k) => all.includes(k)) && c("keys")?.state === "waiting", all);
    const l = project("linked"); mkdirSync(join(l, "agent")); symlinkSync(join(out, "tasks"), join(l, "agent", "tasks"), "junction"); const lb = await engine().board(l); check("a folder of tasks that is a link: one line, nothing read", !cards(lb).length && lb.notes.length === 1 && /^The folder with/.test(lb.notes[0].text) && !/folder outside/i.test(J(lb)) && !lb.empty, lb);
  });
  await part("hidden first", async () => {
    const d = project("hidden first", true), V = ["hunter2", "Secret9"].join(""), P = "pass" + "word", DASH = "my-own_saved-value", TASK = "Task-saved-9x", WIDE = "two  blanks", GAIN = "left — right", half = FAKE.slice(0, 20);
    const subjects = [`${P}: ${V}`, `fix: ${P}: ${V}`, `saved-value: more of ${FAKE}`]; for (const s of subjects) commit(d, s);
    put(d, `agent/tasks/${FAKE}.md`, ""); put(d, `agent/tasks/${DASH}.md`, "a\0b"); put(d, "agent/tasks/cut.md", task(TASK).replace("# Task: ", "# ")); put(d, "agent/tasks/wide.md", task(`use ${WIDE} here`));
    put(d, "agent/tasks/far.md", task(`x${" ".repeat(8000 - 8 - 20)}${FAKE}`)); put(d, "agent/tasks/red.md", task(`see ${FAKE.slice(0, 12)}\x1b[31m${FAKE.slice(12)}`)); put(d, "agent/tasks/Fix-the-2nd-page-of-the-long-login-form.md", ""); put(d, "agent/tasks/gone_my-own_saved-value.md", task("gone")); commit(d, "all in");
    rmSync(join(d, "agent", "tasks", "gone_my-own_saved-value.md")); commit(d, "one out"); put(d, "agent/ideas/BACKLOG.md", `- [todo] take ${GAIN} away\n- [todo] its ${P}: (task: none) ${V}\n`);
    const b = await new Work(() => [DASH, TASK, WIDE, GAIN, "Saved-value"]).board(d), all = J(b), out = [V, FAKE, FAKE.replace(/_/g, " "), half, FAKE.slice(12), DASH, "own saved", "saved-9x", "two blanks", "left", "right"].filter((k) => all.toLowerCase().includes(k.toLowerCase()));
    check("what looks like a key or is saved is hidden before a text is cut, split or changed: a commit's prefix, a file's name, a title's mark, an idea's gain, blanks, colours", !out.length && b.done.length === 6 && b.planned.length === 8, [out, b]);
    check("a long file name of words and a number is no key", b.planned.some((c) => c.title === "Fix the 2nd page of the long login form" && c.id === "Fix-the-2nd-page-of-the-long-login-form"), say(b.planned));
    put(d, "agent/tasks/Summer-Rain-Cloud.md", ""); put(d, "agent/tasks/After-Summer-Rain-Cloud-2.md", ""); const words = J(await new Work(() => ["Summer-Rain-Cloud"]).board(d)); check("a saved secret made of words is hidden in a file's name too", !/summer|rain.cloud/i.test(words), words);
    let saved = ["nothing yet"]; const w = new Work(() => saved), first = await w.board(d); saved = ["all in"]; const next = await w.board(d); check("a secret saved later is hidden in what was read before", first.done.some((c) => c.title === "All in") && !next.done.some((c) => /all in/i.test(c.title)) && next.done.length === first.done.length, next.done);
  });
  await part("not known", async () => {
    const d = project("not known", true), gone = async (b: Board, n: string) => b.done.find((c) => c.id === n); put(d, "agent/tasks/large.md", task("large", "done") + "x".repeat(300 * 1024)); put(d, "agent/tasks/lost.md", task("lost", "done")); put(d, "agent/tasks/asks.md", task("asks", "done", "Needs you: say yes\n")); commit(d, "begin");
    const blob = G(d, "rev-parse", "HEAD:agent/tasks/lost.md").trim(); for (const n of ["large", "lost", "asks"]) rmSync(join(d, "agent", "tasks", `${n}.md`)); commit(d, "clear");
    const e = engine(), now = Date.now, real = Bun.spawn, UNKNOWN = "Removed from the project. Its last state is not known."; let fail = "--batch"; (Bun as any).spawn = (a: string[], o: any) => (real as any)(fail && a.includes(fail) ? [process.execPath, "-e", "process.exit(3)"] : a, o); // one git call fails
    try {
      const b = await e.board(d); check("a git call for the old texts that failed: said, and no state is claimed", b.notes.some((n) => /could not be read just now/.test(n.text)) && (await gone(b, "lost"))?.text === UNKNOWN && (await gone(b, "asks"))?.text === UNKNOWN, b);
      fail = "--batch-check"; Date.now = () => now() + 61e3; const c = await e.board(d); check("the first of the two calls too", c.notes.length === 1 && (await gone(c, "lost"))?.text === UNKNOWN, c);
      fail = ""; Date.now = () => now() + 122e3; const f = await e.board(d); check("asked again after a minute: the state is there; one too large to read stays not known", !f.notes.length && (await gone(f, "lost"))?.state === "done" && (await gone(f, "asks"))?.text === "Done." && (await gone(f, "large"))?.text === UNKNOWN && (await gone(f, "large"))?.state === "off", f);
    } finally { (Bun as any).spawn = real; Date.now = now; }
    rmSync(join(d, ".git", "objects", blob.slice(0, 2), blob.slice(2)), { force: true }); const m = await engine().board(d); check("a text git no longer has: its state is not known", (await gone(m, "lost"))?.text === UNKNOWN && (await gone(m, "asks"))?.text === "Done.", m);
  });
  await part("long history", async () => {
    const d = project("long history", true); put(d, "agent/tasks/old.md", task("old", "done")); put(d, "agent/tasks/mid.md", task("mid")); commit(d, "begin"); rmSync(join(d, "agent", "tasks", "old.md")); commit(d, "old out"); const tip = G(d, "rev-parse", "HEAD").trim();
    const many = Array.from({ length: 5100 }, (_, i) => `commit refs/heads/main\ncommitter t <t@example.com> ${clock + i + 1} +0000\ndata 1\nx${i ? "" : `\nfrom ${tip}`}\n`).join("\n"); const r = Bun.spawnSync(["git", "-C", d, "fast-import", "--quiet"], { stdin: Buffer.from(many), env, stderr: "pipe", windowsHide: true } as any); if (r.exitCode !== 0) throw new Error(String(r.stderr)); clock += 6000; G(d, "reset", "-q", "--hard");
    let looked: number[] = []; const real = Bun.spawn; (Bun as any).spawn = (a: string[], o: any) => { if (a.includes("diff-tree")) looked.push(Buffer.from(o.stdin).toString().trim().split("\n").length); return (real as any)(a, o); };
    try {
      const e = engine(), t = (b: Board) => say(b.done.filter((c) => c.kind === "task")), a = await e.board(d); check("a long history is looked through 5000 commits back, not to its begin", J(looked) === "[5000]" && t(a) === "" && !a.notes.length, [looked, t(a)]);
      rmSync(join(d, "agent", "tasks", "mid.md")); commit(d, "mid out"); looked = []; const b = await e.board(d); check("after a new commit only that one is looked into", J(looked) === "[1]" && t(b) === "task:mid:off", [looked, t(b)]);
      commit(d, "more"); looked = []; const c = await e.board(d); check("what was found before is kept", J(looked) === "[1]" && t(c) === "task:mid:off", [looked, t(c)]);
      G(d, "reset", "-q", "--hard", "HEAD~2"); looked = []; const f = await e.board(d); check("a branch set back: what is no longer in it is gone", J(looked) === "[5000]" && t(f) === "" && f.planned.some((x) => x.id === "mid"), [looked, t(f)]);
    } finally { (Bun as any).spawn = real; }
  });
  await part("git's own files", async () => {
    const d = project("order", true); put(d, "agent/tasks/a.md", task("a", "done")); commit(d, "begin"); rmSync(join(d, "agent", "tasks", "a.md")); commit(d, "out"); G(d, "config", "diff.orderFile", join(base, "no such file").replace(/\\/g, "/")); if (!WIN) Bun.spawnSync(["mkfifo", join(d, ".mailmap")]); // a pipe holds a git that reads it
    const b = await engine().board(d); check("an order file its settings name and a .mailmap that is a pipe are not read", !b.notes.length && say(b.done.filter((c) => c.kind === "task")) === "task:a:done" && b.done.length === 3, b);
  });
  // ---- the record of the stages (D139 a, d) ----
  const SAMPLES = readFileSync(join(import.meta.dir, "..", "server", "fixtures", "playbook", "tests", "record-samples.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)), SID = "5e551011-0000-4000-8000-000000000001", at = (t: string) => Date.parse(t.length > 8 ? t : `2100-01-01T${t}Z`);
  const pipe = (d: string, ...rel: string[]) => join(d, ".git", "pipeline", ...rel), record = (d: string, name: string, lines: unknown[]) => { mkdirSync(pipe(d, "live"), { recursive: true }); writeFileSync(pipe(d, `t-${name}.jsonl`), lines.map((l) => (typeof l === "string" ? l : J(l)) + "\n").join("")); utimesSync(pipe(d, `t-${name}.jsonl`), 1_760_000_000, 1_760_000_000); };
  const alive = (d: string, run: string, sign: string, more: object = {}) => { mkdirSync(pipe(d, "live"), { recursive: true }); writeFileSync(pipe(d, "live", run), J({ run, agent: "a1", ...more })); utimesSync(pipe(d, "live", run), at(sign) / 1000, at(sign) / 1000); };
  const E = (t: string, e: string, run: number, role: string, more: object = {}) => ({ v: 1, t: `2100-01-01T${t}Z`, e, run: String(run).padStart(12, "0"), stage: role === "backend" || role === "frontend" ? "build" : role, role, sid: SID, ...more });
  const run = (n: number, role: string, from: string, to: string, result?: string, why?: string, more: object = {}) => [E(from, "start", n, role, more), E(to, "end", n, role, { ...more, result, why })];
  const who: Who = { open: [], alive: [{ sid: SID, startedAt: at("07:00:00") }], sure: true }, real = Date.now, then = async (t: string, f: () => Promise<void>) => { Date.now = () => at(t); try { await f(); } finally { Date.now = real; } };
  const row = (p: Path | null) => p?.visits.map((v) => `${v.station}:${v.result}`).join(" ") ?? "null", card = (b: Board, id: string) => cards(b).find((c) => c.id === id);
  await part("record", async () => {
    const d = project("samples", true), now = SAMPLES[0].now as string; mkdirSync(pipe(d, "live"), { recursive: true });
    for (const s of SAMPLES) if (s.line) appendFileSync(pipe(d, s.file), `${s.line}\n`); else if (s.live) { writeFileSync(pipe(d, "live", s.live), J(s.holds)); utimesSync(pipe(d, "live", s.live), at(s.sign) / 1000, at(s.sign) / 1000); }
    const live = new Map(SAMPLES.filter((s) => s.live).map((s) => [s.live, { at: at(s.sign), agent: !!s.holds.agent, pid: s.holds.pid ?? null, born: s.holds.born ?? "" }])), off: unknown[] = [];
    for (const s of SAMPLES.filter((x) => x.expect && x.expect !== "none.jsonl")) {
      const rec = (await parseRecord(readFileSync(pipe(d, s.expect), "utf8"), s.expect.slice(2, -6), at(now)))!, got = look(rec.runs, (r) => live.get(r) ?? null, who.alive, true, at(now));
      const mine = J([rec.bad, got.map((v) => [v.r.run, v.r.role, v.minutes, v.r.result, v.r.why])]), theirs = J([s.unreadable, s.runs.map((x: any) => [x.run, x.role, x.time === null ? null : Math.round(x.time / 6) / 10, x.result ?? null, x.why ?? ""])]); if (mine !== theirs) off.push([s.expect, mine, theirs]);
    }
    check("the playbook's samples of its record read here as they do there: runs, times without the gaps, verdicts, damaged lines", !off.length && SAMPLES.filter((x) => x.expect).length === 8, off);
    await then(now, async () => {
      const e = engine(), p = (id: string) => e.path(d, id, who), ret = await p("returns"), cut = await p("cut-off"), go = await p("running"), kill = await p("killed"), scr = await p("scripts"), dam = await p("damaged"), gap = await p("gap"), b = await e.board(d, who);
      check("sent back twice: both ways back with their reasons, the third try", ret?.tries === 3 && row(ret) === "design:pass backend:pass review:fail backend:pass review:pass use:fail backend:pass review:pass use:pass" && ret.visits[2].why === "an empty list writes a broken file" && ret.visits[5].why === "names with accents come out wrong" && ret.visits[2].minutes === 8 && ret.visits[2].waited === 2 && ret.visits[0].waited === null && ret.title === "Export the list as a file" && J(ret.now) === J({ station: "use", state: "waiting", since: at("10:03:00") }) && ret.text === "Tried out, no problem found (QA).", ret);
      check("its session is gone: stopped during that step since the last sign, and only the time until then counts", cut?.state === "stopped" && cut.text === "Stopped during the work on its screens (Frontend)." && J(cut.now) === J({ station: "frontend", state: "stopped", since: at("08:40:00") }) && cut.visits[0].minutes === 20 && cut.visits[0].result === "stopped", cut);
      check("its session lives and began before it: it runs, and who has it", go?.state === "running" && row(go) === "design:pass frontend:running" && go.text === "Being built: the screens (Frontend)." && J(go.now) === J({ station: "frontend", state: "running", since: at("09:50:00") }) && go.visits[1].minutes === 20, go);
      check("a script whose process is gone: stopped", row(kill) === "backend:pass checks:stopped" && kill?.text === "Stopped during the automatic checks (Scripts)." && kill.visits[1].minutes === 2, kill);
      check("the scripts' steps: the automatic checks and the check on every system; a red one run again without a fix is no way back", row(scr) === "backend:pass checks:fail backend:pass checks:pass review:pass systems:fail systems:pass" && scr?.tries === 2, scr);
      check("a damaged line spoils only itself, and is told", row(dam) === "backend:pass use:pass" && J(dam?.notes) === J([{ title: null, text: "1 line of the record could not be read." }]), dam);
      check("a silence is not counted as work", gap?.visits[0].minutes === 20, gap);
      check("the board says where each is; runs tied to no task are shown for none", b.line === "7 in progress." && card(b, "running")?.text === go?.text && card(b, "running")?.at === at("09:50:00") && card(b, "cut-off")?.state === "stopped" && card(b, "returns")?.steps === 9 && b.progress.length === 7 && !J(b).includes("000000000014"), [b.line, b.progress]);
    });
  });
  await part("running or not", async () => {
    const d = project("alive", true), e = engine(), p = async (id: string, w: Who = who) => (await e.path(d, id, w))!;
    record(d, "fix", [...run(1, "backend", "08:00:00", "08:10:00", "pass"), ...run(2, "reviewer", "08:11:00", "08:20:00", "fail", "it breaks"), E("08:21:00", "start", 3, "backend")]); alive(d, "000000000003", "08:40:00");
    record(d, "script", [E("08:21:00", "start", 4, "scripts", { stage: "gate" })]); alive(d, "000000000004", "08:40:00", { agent: undefined, pid: process.pid, born: bornMark(process.pid) }); record(d, "other-pid", [E("08:21:00", "start", 5, "scripts", { stage: "gate" })]); alive(d, "000000000005", "08:40:00", { pid: process.pid, born: "1" });
    record(d, "refused", [E("08:21:00", "start", 6, "qa")]); alive(d, "000000000006", "08:21:00", { agent: undefined }); record(d, "no-file", [E("08:21:00", "start", 7, "qa")]);
    await then("08:41:00", async () => {
      const f = await p("fix"); check("sent back and in the hands of who fixes it: who found what, a second try", f.text === "Backend is fixing what the Reviewer found: it breaks." && f.tries === 2 && f.state === "running" && f.visits[2].minutes === 19, f);
      check("a script runs while its own process does; another process with its number is not it", (await p("script")).state === "running" && (await p("other-pid")).state === "stopped" && (await p("other-pid")).text === "Stopped during the automatic checks (Scripts).", await p("other-pid"));
      const later = await p("fix", { ...who, alive: [{ sid: SID, startedAt: at("08:30:00") }] }), dead = await p("fix", { ...who, alive: [] }), unsure = await p("fix", { ...who, alive: [], sure: false });
      check("the same conversation opened again after the step began, or no such session: stopped, never running", later.state === "stopped" && dead.state === "stopped" && dead.text === "Stopped during the work behind its screens (Backend).", [later.text, dead.text]);
      check("where it cannot be known whether the session lives: not recorded, neither running nor stopped", unsure.visits[2].result === null && unsure.visits[2].minutes === null && unsure.state === "progress" && unsure.now?.state === "unknown" && unsure.text === "How the work behind its screens (Backend) ended is not recorded.", unsure);
      const no = await p("refused"), gone = await p("no-file"); check("a helper that never made a call, and a run whose file is gone: not running, no time claimed", no.visits[0].result === null && no.visits[0].minutes === null && gone.visits[0].result === "stopped" && gone.visits[0].minutes === null && gone.now?.since === null, [no, gone]);
      const open = { id: "s1", sid: SID, title: "x", startedAt: at("07:00:00"), turn: { s: "ask" as const, at: at("08:39:00"), what: "permission" as const } }, asks = await p("fix", { ...who, open: [open] });
      check("the session of its step asks: it waits for the user, and that session is the one to open", asks.session === "s1" && asks.state === "waiting" && J(asks.now) === J({ station: "backend", state: "waiting", since: at("08:39:00") }) && asks.text === "Claude needs your permission to go on.", asks);
    });
    record(d, "no-mark", [E("08:21:00", "start", 8, "scripts", { stage: "gate" })]); alive(d, "000000000008", "08:40:00", { pid: process.pid }); record(d, "no-mark-gone", [E("08:21:00", "start", 9, "scripts", { stage: "gate" })]); alive(d, "000000000009", "08:40:00", { pid: 2 ** 30 });
    await then("08:41:00", async () => { const a = await p("no-mark"), b = await p("no-mark-gone"); check("a script's process without its mark: another program may have its number, so not recorded; one with no such number has stopped", a.visits[0].result === null && a.visits[0].minutes === null && a.state === "progress" && a.text === "How the automatic checks (Scripts) ended is not recorded." && b.state === "stopped", [a, b]); });
    const due = (t: string, stages: unknown) => E(t, "due", undefined as any, "", { run: undefined, stage: undefined, role: undefined, stages }), b1 = run(1, "backend", "08:00:00", "08:10:00", "pass"), c1 = run(2, "scripts", "08:12:00", "08:20:00", "pass", "", { stage: "gate" }), v1 = run(3, "reviewer", "08:21:00", "08:30:00", "fail", "it breaks");
    await then("08:41:00", async () => { const at_ = async (...l: unknown[]) => { record(d, "due", l); const x = await engine().path(d, "due", who); return [x!.now!.next ?? null, x!.due]; }, D3 = due("08:11:00", ["gate", "reviewer", "qa", "<b>", 5]);
      const got = [await at_(...b1, D3), await at_(...b1, D3, ...c1), await at_(...b1, ...c1), await at_(...b1, D3, ...c1, ...v1), await at_(...b1, D3, ...c1, ...v1, ...run(4, "backend", "08:31:00", "08:35:00", "pass"))].map((x) => J(x)), all = '["checks","review","use"]';
      check("what a change needs, and so what comes after a step: only stations known here; nothing is claimed where it is not recorded or a problem was found; after a fix from the start", J(got) === J([`["checks",${all}]`, `["review",${all}]`, "[null,null]", `[null,${all}]`, `["checks",${all}]`]), got); });
    record(d, "beside", [E("08:00:00", "start", 1, "reviewer"), E("08:05:00", "start", 2, "backend"), E("08:10:00", "end", 1, "reviewer", { result: "fail" }), E("08:12:00", "end", 2, "backend", { result: "pass" })]); await then("08:41:00", async () => { const f = await p("beside"); check("work that began before a check beside it said no is not its fix", f.tries === 1 && f.visits[1].waited === 0 && f.text === "What is behind the screens is built (Backend).", f); });
    await then("08:56:00", async () => { const f = await p("fix"); check("no sign for more than 15 minutes: said, and its time stands still", f.state === "running" && f.text === "Backend is fixing what the Reviewer found: it breaks. No sign of it for more than 15 minutes." && f.now?.quiet === true && f.now.sign === at("08:40:00") && f.visits[2].minutes === 19, f); });
  });
  await part("what git and the file say", async () => {
    const d = project("joined", true), e = engine(), p = (id: string) => e.path(d, id, who), done = (n: number, head: string, branch: string) => [{ v: 1, t: "2100-01-01T08:00:00Z", e: "place", branch, head: "1".repeat(40) }, E("08:00:00", "start", n, "backend"), { v: 1, t: "2100-01-01T08:10:00Z", e: "place", branch, head }, E("08:10:00", "end", n, "backend", { result: "pass" })];
    put(d, "agent/tasks/gone.md", task("the one that went", "open", LOG)); put(d, "agent/tasks/kept.md", task("the one that stays", "open", "## Step 1: the first half\n## Step 2: the other half\n")); put(d, "agent/tasks/half.md", task("a part of it", "open", "Part of: `agent/tasks/kept.md`\n")); put(d, "agent/tasks/ask.md", task("asks", "open", "Needs you: say which\n")); put(d, "agent/tasks/plain.md", task("plain", "open", LOG)); commit(d, "begin"); rmSync(join(d, "agent", "tasks", "gone.md")); commit(d, "built");
    const tip = G(d, "rev-parse", "HEAD").trim(), T = (title: string) => ({ v: 1, t: "2100-01-01T08:00:00Z", e: "title", title });
    record(d, "gone", [T("the one that went"), ...done(1, tip, "feat/a")]); record(d, "never", [T("never was here"), ...done(2, "2".repeat(40), "feat/b")]); record(d, "started", [T("only begun"), { v: 1, t: "2100-01-01T08:00:00Z", e: "place", branch: "feat/c", head: tip }, ...run(3, "backend", "08:00:00", "08:10:00", "pass")]); record(d, "ask", run(4, "qa", "08:00:00", "08:10:00", "pass"));
    record(d, "kept", [...run(5, "backend", "08:00:00", "08:10:00", "pass", "", { step: 1 }), ...run(6, "frontend", "08:11:00", "08:20:00", "stopped", "", { step: 2 }), ...run(7, "product", "08:21:00", "08:30:00")]); record(d, "early", run(8, "product", "08:00:00", "08:10:00", "pass"));
    await then("09:00:00", async () => {
      const b = await e.board(d, who), g = await p("gone"); check("a task whose file is gone keeps its path; what it built is on the main branch: done, added to the project", g?.text === "Added to the project." && g.state === "done" && row(g) === "backend:pass" && g.now?.state === "done" && card(b, "gone")?.title === "The one that went" && b.done.some((c) => c.id === "gone"), g);
      const n = await p("never"), s = await p("started"); check("built elsewhere, or only begun at a commit of the main branch: not said to be added", n?.text === "What is behind the screens is built (Backend)." && n.state === "progress" && n.title === "Never was here" && s?.text === n.text, [n, s]);
      const k = await p("kept"), one = await p("kept#1"), two = await p("kept#2"), h = await p("half");
      check("the smaller parts, sections and files, each with its own state and path, and the way back", J(k?.parts.map((x) => [x.id, x.title, x.state])) === J([["kept#1", "The first half", "progress"], ["kept#2", "The other half", "stopped"], ["half", "A part of it", "planned"]]) && row(one) === "backend:pass" && one?.title === "The first half" && one.part?.id === "kept" && row(two) === "frontend:stopped" && h?.part?.title === "The one that stays" && !h.visits.length && h.now === null, [k, one, two, h]);
      check("Product before anything is built and after it are two stations; an end without a verdict is not recorded", row(await p("early")) === "outcome:pass" && row(k) === "backend:pass frontend:stopped words:null" && k?.text === "How the check of its texts (Product) ended is not recorded.", k);
      const a = await p("ask"); check("what a task needs from the user comes first, with its place on the way", a?.state === "waiting" && a.text === "Say which" && J(a.now) === J({ station: "use", state: "waiting", since: null }) && card(b, "ask")?.state === "waiting" && b.progress.some((c) => c.id === "ask"), a);
      const o = await p("plain"); check("a task without a record: not recorded, no steps, no place", o?.text === "In progress, steps not recorded." && !o.visits.length && o.now === null && o.tries === 1 && card(b, "plain")?.steps === null, o);
      const w = join(root, "side"); G(d, "worktree", "add", "-q", w, "HEAD"); const x = await engine().path(w, "kept", who); check("a worktree of it: the same record", row(x) === row(k), x);
      check("no such task, or a path instead of a name: none", (await Promise.all(["none such", "", "../kept", "kept#3", "kept#", "agent/tasks/kept", "../../../outside"].map(p))).every((v) => v === null));
    });
    const S = { step: 1 }, B = run(1, "backend", "08:00:00", "08:10:00", "pass", "", S), R = (n: number, from: string, to: string, result: string) => run(n, "reviewer", from, to, result, "", S), kept = async (...lines: unknown[]) => { record(d, "kept", lines); const x = (await engine().path(d, "kept#1", who))!; return `${x.state}/${x.now!.state}`; };
    await then("09:00:00", async () => {
      const got = [await kept(...B), await kept(...run(9, "reviewer", "07:00:00", "07:10:00", "pass", "", S), ...B), await kept(...B, ...R(2, "08:11:00", "08:20:00", "fail")), await kept(...B, ...R(2, "08:11:00", "08:20:00", "pass")), await kept(...B, ...R(2, "08:11:00", "08:20:00", "pass"), ...run(3, "backend", "08:21:00", "08:30:00", "pass", "", S))]; put(d, "agent/tasks/kept.md", task("the one that stays", "done", "## Step 1: the first half\n")); got.push(await kept(...B));
      put(d, "agent/tasks/kept.md", task("the one that stays", "open", "## Step 1: the first half\n")); const Q = run(4, "qa", "08:21:00", "08:30:00", "pass", "", S), beside = [await kept(...B, ...R(2, "08:11:00", "08:20:00", "fail"), ...Q), await kept(...B, ...R(2, "08:11:00", "08:20:00", "stopped"), ...Q), await kept(...B, ...R(2, "08:11:00", "08:20:00", "fail"), ...Q, ...run(5, "reviewer", "08:31:00", "08:40:00", "pass", "", S))];
      check("a yes of one question does not cover another's no, or one that broke off: done when that one too said yes", beside.map((x) => x.split("/")[0]).join(" ") === "progress progress done", beside);
      check("a smaller part is done only when a question after its last build said yes, or the whole task is done", got.join(" ") === "progress/waiting progress/waiting progress/waiting done/done progress/waiting done/done", got);
    });
    await then("2100-01-20T09:00:00Z", async () => { const n = await p("never"); check("long after, a task that only the record knows: its state is not known", n?.state === "off" && n.text === "Its file is not here, so its state is not known.", n); });
  });
  await part("smaller ones that wait", async () => {
    const d = project("waits", false), e = engine(), part_ = (of: string, more = "") => `Part of: ${of}\n${more}`, ask = (id: string, session = "s1"): Who => ({ ...who, open: [{ id: session, sid: "x", title: "answers", startedAt: 1, turn: { s: "work", at: 2 }, task: id }] });
    for (const [n, st, more] of [["whole", "open", LOG], ["half", "open", part_("whole")], ["deep", "open", part_("half", "Needs you: say which\n")], ["own", "open", "Needs you: say when\n"], ["owns", "open", part_("own", "Needs you: say where\n")], ["over", "done", ""], ["late", "open", part_("over", "Needs you: say how\n")], ["one", "open", part_("two", "Needs you: say who\n")], ["two", "open", part_("one")], ["self", "open", part_("self", "Needs you: say why\n")]]) put(d, `agent/tasks/${n}.md`, task(n, st, more));
    const b = await e.board(d, who), w = (await e.path(d, "whole", who))!, ids = b.waiting.map((c) => c.id).sort().join();
    check("a smaller task that waits, however deep, puts the largest one above it under what waits, once; one with a question of its own, one that is done and files that name each other hide nothing", ids === "late,own,owns,self,two,whole" && card(b, "whole")?.text === "1 smaller task waits for you: Say which" && J(card(b, "whole")?.below) === J([{ id: "deep", title: "Deep", text: "Say which", session: null }]) && b.line.startsWith("6 things wait for you."), [ids, b.line, b.waiting]);
    check("its page names it and what it asks; its own state stays", w.state === "progress" && w.below.length === 1 && w.parts[0].state === "waiting" && w.parts[0].below?.[0].id === "deep", w);
    const s = await e.board(d, ask("deep")), o = await e.board(d, ask("own")), p = (await e.path(d, "own", ask("own")))!, other = await e.board(d, ask("whole"));
    check("a session opened to answer it is no card of its own while the task waits, and the task leads to it; else it is one", !s.progress.some((c) => c.kind === "session") && card(s, "whole")?.below?.[0].session === "s1" && card(o, "own")?.session === "s1" && !o.progress.some((c) => c.kind === "session") && p.session === "s1" && other.progress.some((c) => c.kind === "session") && card(other, "whole")?.session === null, [s.progress, o.waiting, p.session, other.progress]);
  });
  await part("added to the project", async () => {
    const d = project("landed", true), e = engine(), D = (t: string) => `2098-01-01T${t}Z`, PL = (t: string, branch: string, head: string) => ({ v: 1, t: `2100-01-01T${t}Z`, e: "place", branch, head }), text = async (id: string, w = e) => (await w.path(d, id, who))!.text, rec98 = (id: string, lines: unknown[]) => record(d, id, lines.map((l) => J(l).replace(/"2100-/g, '"2098-'))), head = () => G(d, "rev-parse", "HEAD").trim(), ADDED = "Added to the project.", BUILT = "What is behind the screens is built (Backend).", was = clock;
    clock = at(D("08:00:00")) / 1000; /* git takes no date after 2099 */ put(d, "a.txt", "1\n"); put(d, "b.txt", "1\n"); commit(d, "begin"); const first = head();
    const work = (branch: string, files: Record<string, string>) => { G(d, "switch", "-q", "-c", branch, first); for (const [f, t] of Object.entries(files)) put(d, f, t); clock = at(D("08:09:00")) / 1000; commit(d, `wip: ${branch}`); const h = head(); G(d, "switch", "-q", "main"); return h; };
    const one = work("feat/one", { "a.txt": "2\n", "new.txt": "n\n" }), two = work("feat/two", { "b.txt": "2\n" }), three = work("feat/three", { "c.txt": "3\n" });
    const rec = (id: string, h: string) => rec98(id, [PL("08:01:00", `feat/${id}`, first), E("08:01:00", "start", 1, "backend"), PL("08:10:00", `feat/${id}`, h), E("08:10:00", "end", 1, "backend", { result: "pass" })]); rec("one", one); rec("two", two); rec("three", three); rec("lost", "3".repeat(40));
    rec98("early", [PL("08:01:00", "feat/early", "4".repeat(40)), E("08:01:00", "start", 1, "backend"), PL("08:10:00", "feat/early", first), E("08:10:00", "end", 1, "backend", { result: "pass" }), ...run(2, "reviewer", "08:11:00", "08:12:00", "fail"), ...run(3, "backend", "08:20:00", "08:30:00", "pass")]);
    try {
      await then(D("09:00:00"), async () => {
        check("a commit noted before the last build says nothing of what was built since", await text("early") === "The problem is fixed, to be checked again (Backend).", await text("early"));
        const before = [await text("one"), await text("two"), await text("three"), await text("lost")]; clock = at(D("08:40:00")) / 1000; put(d, "a.txt", "2\n"); put(d, "new.txt", "n\n"); put(d, "CHANGELOG.md", "one\n"); commit(d, "feat: one, as one commit"); put(d, "b.txt", "2 and more\n"); commit(d, "feat(two): two"); commit(d, "docs: three");
        const after = [await text("one"), await text("two"), await text("three"), await text("lost")]; gits.length = 0; const again = await text("one"), quiet = gits.length;
        check("work that reached the main branch as another commit counts when that gives each of its files the same content; other content, or a message alone, does not", before.join() === [BUILT, BUILT, BUILT, BUILT].join() && after.join() === [ADDED, BUILT, BUILT, BUILT].join(), [before, after]); check("it is looked for once: asked again, no git starts", again === ADDED && !quiet, gits);
        put(d, "a.txt", "9\n"); put(d, "c.txt", "3\n"); commit(d, "more"); check("later changes take nothing back, and a later commit still counts", await text("one") === ADDED && await text("three") === ADDED && await text("one", engine()) === ADDED, [await text("one"), await text("three")]);
        const f = engine(), own = Bun.spawn; (Bun as any).spawn = (a: string[], o: any) => (own as any)(a.includes("diff-tree") && !a.includes("--diff-filter=D") ? [process.execPath, "-e", "process.exit(3)"] : a, o); let no = ""; try { no = await text("one", f); } finally { (Bun as any).spawn = own; }
        commit(d, "once more"); check("a git call that failed there claims nothing, and all is looked for again when the branch moves", no === BUILT && await text("one", f) === ADDED, no);
        G(d, "reset", "-q", "--hard", first); check("a branch set back: no longer added", await text("one") === BUILT, await text("one"));
      });
    } finally { clock = was; }
  });
  await part("hostile record", async () => {
    const d = project("bad records", true), out = join(base, "outside-record"), ok = run(1, "qa", "08:00:00", "08:10:00", "pass"), PW = ["hunter2", "Secret9"].join(""); mkdirSync(out); writeFileSync(join(out, "x"), ok.map((l) => J(l)).join("\n"));
    record(d, "good", ok); record(d, "big", ["x".repeat(600 * 1024)]); record(d, "lines", ["\n".repeat(400_000)]); record(d, "deep", ["[".repeat(15_000), "{" + '"a":{'.repeat(2000) + "}".repeat(2001), ...ok]); mkdirSync(pipe(d, "t-folder.jsonl")); let links = true; try { symlinkSync(join(out, "x"), pipe(d, "t-link.jsonl"), "file"); } catch { links = false; } if (!WIN) Bun.spawnSync(["mkfifo", pipe(d, "t-pipe.jsonl")]);
    record(d, "types", [null, 7, [], "{}", { v: 2 }, { ...ok[0], run: "../../../etc" }, { ...ok[0], run: 5 }, { ...ok[0], t: 5 }, { ...ok[0], t: "2100-02-31T08:00:00Z" }, { ...ok[0], t: "0001-01-01T00:00:00Z" }, { ...ok[0], stage: {} }, { ...ok[0], e: "__proto__" }, { ...ok[0], task: "good" }, { ...ok[0], t: "2100-01-01T23:00:00Z" }, E("08:00:00", "gap", 1, "qa", { from: "2100-01-01T09:00:00Z", to: "2100-01-01T08:00:00Z" }), { v: 1, t: "2100-01-01T08:00:00Z", e: "place", branch: "x", head: "--output=/x" }, { v: 1, t: "2100-01-01T08:00:00Z", e: "title", title: ["a"] },
      { ...ok[0], step: "1", sid: { a: 1 } }, { ...ok[1], result: "PASSED", why: { a: 1 } }, E("08:20:00", "start", 2, "constructor"), E("08:20:00", "start", 3, "wizard")]);
    record(d, "keys", [{ v: 1, t: "2100-01-01T08:00:00Z", e: "title", title: `use ${FAKE}` }, ...run(1, "reviewer", "08:00:00", "08:10:00", "fail", `the ${"pass" + "word"}: ${PW} is shown`), ...run(2, "qa", "08:11:00", "08:12:00", "fail", `${"x ".repeat(140)}${FAKE}`), ...run(3, "ux", "08:13:00", "08:14:00", "fail", `<img src=x>\u202e ${SAVED}`)]);
    record(d, "many", Array.from({ length: 700 }, (_, i) => run(i + 1, "qa", "08:00:00", "08:01:00", "pass")).flat());
    await then("09:00:00", async () => {
      const e = engine(), b = await e.board(d, who), p = (id: string) => e.path(d, id, who), note = (t: string) => b.notes.find((n) => n.title === t)?.text ?? "";
      check("a record that is too large, a folder, a link, a pipe, or 400,000 lines: a plain line each, and the others are there", note("Big") === "The record of its steps is too large to show." && note("Lines") === "The record of its steps could not be read." && /could not be read/.test(note("Folder")) && (links ? /pointer to a file kept somewhere else/.test(note("Link")) : WIN) && (WIN || /could not be read/.test(note("Pipe"))) && row(await p("good")) === "use:pass", b.notes);
      const t = await p("types"); check("lines of wrong types, of another task, with a path for a run, of no real time or of the future: skipped and counted; what is not known stays not known", row(t) === "use:null" && t?.visits[0].why === null && J(t.notes.map((n) => n.text)) === J(["17 lines of the record could not be read.", "2 steps of a kind this page does not know are not shown."]), t);
      check("lines nested without end spoil only themselves", row(await p("deep")) === "use:pass", await p("deep"));
      const k = await p("keys"), all = J([k, b]); check("a key, a saved secret and a password in a reason or a title are nowhere in the answer, also where the text is cut; markup stays text", ![FAKE, FAKE.slice(0, 20), SAVED, PW].some((x) => all.includes(x)) && k?.visits[2].why === "<img src=x> …" && k.visits[1].why!.length <= 300 && k.visits.length === 3, k);
      const m = await p("many"); check("700 steps: the newest 500, and a line for the rest", m?.visits.length === 500 && /^200 older steps are not shown\.$/.test(m.notes[0].text) && m.notes[0].left === true && m.cut === true, m?.notes);
    });
    await then("2100-01-01T23:30:00Z", async () => { const t = await engine().path(d, "types", who); check("a line that was of the future counts once its time has come", J(t?.notes[0].text) === J("16 lines of the record could not be read."), t?.notes); });
    const many = project("many runs", true), J5 = Array.from({ length: 5852 }, (_, i) => ({ v: 1, t: "2100-01-01T08:00:00Z", e: "start", run: String(i + 1).padStart(12, "0"), stage: "qa" })); let calls = 0; const rec = (await parseRecord(J5.map((x) => J(x)).join("\n"), "x", at("09:00:00")))!, seen = look(rec.runs, () => { calls++; return null; }, [], true, at("09:00:00"));
    check("5852 steps without an end: a look goes through the newest 500, asks for the newest 50 of them and claims nothing of the others", seen.length === 500 && calls === 50 && seen.filter((v) => v.result === "stopped").length === 50 && seen.filter((v) => v.result === null).length === 450, [seen.length, calls]);
    await then("09:00:00", async () => { record(many, "x", J5); const mb = await engine().board(many, who), mp = await engine().path(many, "x", who); check("all of them are counted, and said", card(mb, "x")?.steps === 5852 && mp?.notes[0].text === "5352 older steps are not shown.", [card(mb, "x")?.steps, mp?.notes]);
    record(many, "back", Array.from({ length: 700 }, (_, i) => run(i + 1, i % 2 ? "reviewer" : "backend", `08:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`, `08:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`, i % 2 ? "fail" : "pass")).flat()); check("the ways back among the older steps count", (await engine().path(many, "back", who))?.tries === 350, (await engine().path(many, "back", who))?.tries); });
    record(many, "live", [E("08:20:00", "start", 9999, "qa")]); alive(many, "000000009999", "08:40:00"); for (let i = 0; i < 3000; i++) writeFileSync(pipe(many, "live", `a${String(i).padStart(11, "0")}`), ""); await then("08:41:00", async () => { const x = await engine().path(many, "live", who); check("a step that runs is found among 3000 other files", x?.state === "running", x); });
    const l = project("linked record", true); mkdirSync(join(out, "p", "live"), { recursive: true }); writeFileSync(join(out, "p", "t-a.jsonl"), ok.map((x) => J(x)).join("\n")); symlinkSync(join(out, "p"), pipe(l), "junction"); const lb = await engine().board(l, who); check("a folder of records that is a link: one line, nothing read", !cards(lb).length && lb.notes.length === 1 && /is only a pointer to a folder kept somewhere else/.test(lb.notes[0].text), lb);
  });
  await part("what it costs", async () => {
    const d = project("full records", true), e = engine(); for (let i = 0; i < 40; i++) { put(d, `agent/tasks/t${i}.md`, task(`t${i}`, "open", LOG)); record(d, `t${i}`, Array.from({ length: 1000 }, (_, n) => run(n + 1, n % 2 ? "backend" : "reviewer", "08:00:00", "08:01:00", n % 2 ? "pass" : "fail", `reason ${n}`)).flat()); }
    await then("09:00:00", async () => {
      let let_in = 0, parsed = 0, opened = 0, clock_ = 0; const { parse } = JSON, { alloc } = Buffer, nowIs = performance.now, im = setImmediate; JSON.parse = function (...a: any[]) { parsed++; return (parse as any)(...a); } as any; (Buffer as any).alloc = function (...a: any[]) { opened++; return (alloc as any)(...a); }; performance.now = () => (clock_ += 0.01); globalThis.setImmediate = ((f: any) => { let_in++; return im(f); }) as any;
      try {
        const a = await e.board(d, who), p = await e.path(d, "t7", who), first = [let_in, parsed, opened]; parsed = opened = 0; gits.length = 0; const b = await e.board(d, who), q = await e.path(d, "t7", who);
        check("40 tasks with full records: other work gets in between every few hundred lines; a repeated answer is the same and reads no record file and no git", first[0] >= 200 && first[1] >= 80_000 && !parsed && opened <= first[2] - 80 && !gits.length && J(a) === J(b) && J(p) === J(q) && p?.visits.length === 500, [first, parsed, opened, gits.length]);
      } finally { JSON.parse = parse; Buffer.alloc = alloc; performance.now = nowIs; globalThis.setImmediate = im; }
    });
  });
  await part("how often it looks", async () => {
    const d = project("looked at", true); let looks = 0, cost = 0, t = 1e6; const nowIs = performance.now; performance.now = () => t; // each look asks for the saved secrets once, and lasts `cost`
    try {
      const run = async (c: number, seconds: number, shown: string[]) => { cost = c; let n = 0; const e = new Work(() => { looks++; t += cost; return []; }); await e.asked(d, who); looks = 0; for (let i = 0; i < seconds; i++) { t += 1000; await e.tick(() => who, () => { n++; }, new Set(shown)); } return [looks, n]; };
      const near = (x: number, y: number) => x >= y - 2 && x <= y + 2, first = await run(0, 60, []), left = await run(0, 3600, []), stays = await run(0, 660, [d]), dear = await run(2000, 600, [d]), slept = await run(3600e3, 700, [d]);
      check("every second in the first minute after a page asked, then every 5 while a page says it shows it, and not at all once none does", near(first[0], 60) && near(left[0], 60) && near(stays[0], 180), [first, left, stays]);
      check("a look that costs 2 s comes every 40 s, and one during which the computer slept is made again within minutes", dear[0] >= 13 && dear[0] <= 16 && slept[0] >= 1 && slept[0] <= 3, [dear, slept]);
      cost = 0; const e = new Work(() => []), told: string[] = []; e.shows(d); await e.tick(() => who, (p) => { told.push(p); }, new Set([d])); for (let i = 0; i < 9; i++) { t += 1000; await e.tick(() => who, (p) => { told.push(p); }, new Set([d])); } check("a page that still shows a project after a restart is told once to ask again", J(told) === J([d]), told);
    } finally { performance.now = nowIs; }
  });
  await part("Claude Code's own list", () => {
    const other = { pid: 1, cwd: "", sessionId: "ended", startedAt: 5, status: null, name: null, kind: null }, mine = [{ sid: "m", startedAt: 1 }, { sid: null, startedAt: 2 }]; check("a session known from the look a minute ago counts only where the list cannot be read now", J(living(mine, [other], [{ sid: "a", startedAt: 5 }]).map((x) => x.sid)) === J(["m", "a"]) && J(living(mine, [other], null).map((x) => x.sid)) === J(["m", "ended"]));
    const l = join(base, "login"); mkdirSync(join(l, "sessions"), { recursive: true }); const f = (pid: number, j: unknown) => writeFileSync(join(l, "sessions", `${pid}.json`), typeof j === "string" ? j : J(j)); f(1, { pid: process.pid, sessionId: "a", startedAt: 5, kind: "bg" }); f(2, { pid: 2 ** 30, sessionId: "dead", startedAt: 5 }); f(3, "{"); f(4, { pid: "x", sessionId: "b" });
    check("the sessions that live, of any kind; no list there: not known", J(sessionsAlive(l)) === J([{ sid: "a", startedAt: 5 }]) && sessionsAlive(join(base, "none such")) === null, sessionsAlive(l));
  });
  await part("server", async () => {
    const d = project("served", true), cfg = join(base, "c.md"), state = join(base, "state"), prog = join(base, "prog.ts"); commit(d, "feat: begun"); put(d, "agent/tasks/a.md", task("a", "open", "Needs you: say which\n" + LOG));
    writeFileSync(prog, `${NO_AGENTS}setInterval(() => {}, 1000);\n`); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${join(base, "home")}\n`);
    srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST: "1", APAD_TEST_TURNS: "on", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    const url = `/api/work?path=${encodeURIComponent(d)}`, ask = async () => (await api(url)).j.work as Board;
    const no = [await api("/api/work"), await api(`/api/work?path=${encodeURIComponent(base)}`), await api(`/api/work?path=${encodeURIComponent(join(d, "agent"))}`)], bare = await fetch(`${srv.base}${url}`);
    check("only a listed project, only with the page's token", no.every((r) => r.status === 403 && /not one of the projects/.test(r.j.error)) && bare.status === 401, [no, bare.status]);
    const a = await ask(); check("the server answers with the board", a.line === "1 thing waits for you." && say(a.waiting) === "task:a:waiting" && a.waiting[0].text === "Say which" && a.done[0]?.title === "Begun" && J(a.progress) === J(a.waiting) && !a.planned.length, a);
    let at = 1_760_000_000_000; const id = (await api("/api/sessions", "POST", { path: d })).j.session.id as string, turn = (s: string, what?: string) => writeFileSync(turnFile(join(state, "usage"), id), J({ s, at: ++at, what }));
    let b = await ask(); check("a session that has said nothing yet is open, not working", b.progress[0]?.session === id && b.progress[0].state === "open" && say(b.waiting) === "task:a:waiting" && b.line === "1 thing waits for you. 1 in progress.", b);
    const seen = async (s: string) => { await until(async () => { b = await ask(); return cards(b).find((c) => c.session === id)?.state === s; }); return cards(b).find((c) => c.session === id); };
    turn("work"); const w = await seen("working"); check("it works: in progress, since when", w?.at === at && w.text === "Claude is working." && b.line === "1 thing waits for you. 1 in progress.", b);
    turn("ask", "permission"); const q = await seen("waiting"); check("it asks: waiting for the user, before the task, with the session to open, and in progress too, marked as waiting", !!q && J(b.progress) === J(b.waiting) && b.waiting.length === 2 && b.waiting[0].session === id && b.waiting[0].text === "Claude needs your permission to go on." && b.line === "2 things wait for you.", b);
    turn("done"); const f = await seen("open"); check("its turn is over: open, never working", f?.text === "Claude has finished its answer.", b);
    const over = await api("/api/sessions", "POST", { path: d, task: "x".repeat(401) }), odd = await api("/api/sessions", "POST", { path: d, task: 5 }); check("a session names its task in a bounded text", over.status === 400 && odd.status === 400, [over, odd]);
    // one path, and the push: a new line of the record reaches a page that is open
    const T = (ago = 0) => `${new Date(Date.now() - ago).toISOString().slice(0, 19)}Z`, sid = (await api("/api/sessions")).j.sessions.find((x: any) => x.id === id).claudeSessionId, line = (e: string, run: number, role: string, more: object = {}) => J({ v: 1, t: T(), e, run: String(run).padStart(12, "0"), task: "a", stage: role, role, sid, ...more }) + "\n", rec = pipe(d, "t-a.jsonl"), one = async (q = "a") => api(`${url}&task=${encodeURIComponent(q)}`);
    const none = [await one("none such"), await one("../a"), await one(""), await one("x".repeat(500))]; check("no such task: said in words", J(none.map((r) => r.status)) === "[404,404,400,400]" && /not in the project/.test(none[0].j.error), none);
    const told: any[] = [], ws = new WebSocket(`${srv.base.replace("http", "ws")}/ws/events?token=${srv.token}`); ws.onmessage = (m) => { const x = JSON.parse(String(m.data)); if (x.type === "work") told.push(x); }; await new Promise((go) => { ws.onopen = go; });
    try {
      mkdirSync(pipe(d, "live"), { recursive: true }); await one(); writeFileSync(pipe(d, "live", "000000000001"), J({ run: "000000000001", agent: "x" })); writeFileSync(rec, line("start", 1, "reviewer")); const came = await until(() => told.length > 0), p = (await one()).j.task as Path;
      check("a step begins: the open page is told which project changed, and the path shows it running, with its session", came && told[0].path === d && row(p) === "review:running" && p.session === id && p.state === "waiting" && p.id === "a", [told, p]);
      told.length = 0; rmSync(pipe(d, "live", "000000000001")); appendFileSync(rec, line("end", 1, "reviewer", { result: "fail", why: "a reason" })); const next = await until(() => told.length > 0), q = (await one()).j.task as Path; check("it ends: told again, with its reason", next && row(q) === "review:fail" && q.visits[0].why === "a reason", [told, q]);
      ws.send("{"); ws.send(J({ type: "work", path: 5 })); ws.send(J({ type: "work", path: base })); const e2 = join(root, "nothing"); told.length = 0; ws.send(J({ type: "work", path: e2 })); check("a page says which project it shows, one the server has not looked at yet: it is told to ask; what is no such message is passed over", await until(() => told.some((x) => x.path === e2)), told);
    } finally { ws.close(); }
    await api(`/api/sessions/${id}/kill`, "POST"); await until(async () => { b = await ask(); return !cards(b).some((c) => c.kind === "session"); }); check("ended: gone from the board", !cards(b).some((c) => c.kind === "session"), b);
  });
} finally {
  const s = srv as Awaited<ReturnType<typeof startTestServer>> | null;
  if (s) { try { for (const x of (await api("/api/sessions")).j.sessions) await api(`/api/sessions/${x.id}/kill`, "POST"); await api("/api/stop", "POST", {}); } catch {} if (!await until(() => s.proc.exitCode !== null || s.proc.signalCode !== null, 10_000)) s.proc.kill("SIGKILL"); await s.proc.exited; }
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
const bad = results.filter((x) => !x).length;
console.log(bad ? `FAILED ${bad} of ${results.length}` : `PASS ${results.length}`); process.exit(bad ? 1 : 0);
