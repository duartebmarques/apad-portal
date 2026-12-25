// bun tools/work-test.ts [-v] — D139 (b) to (d): what a project's work is (server/work.ts), both systems, headless, ~10 s:
// the task files and the backlog taken apart, projects of every kind with real git, hostile and broken files, how often git
// is started, and a real server with a session that works and asks. One line per check; selftest phase `work` reads them.
import "./help";
import { checker, NO_AGENTS, testGit } from "./suite";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { quietNetSelf, WIN } from "../server/os";
import { turnFile } from "../server/turnmark";
import { parseBacklog, parseTask, stateOf, Work, type Board, type Card } from "../server/work";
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
  await part("nothing", async () => {
    const b = await engine().board(project("nothing"));
    check("a project with nothing at all: one line, nothing else, no git", b.empty && !cards(b).length && !b.notes.length && /^Nothing here yet: [^\n]*\.$/.test(b.line) && !gits.length, [b, gits]);
    const d = project("no git"); put(d, "agent/tasks/a.md", task("the button is blue", "open", LOG)); put(d, "agent/tasks/README.md", "# Tasks\n"); put(d, "agent/ideas/BACKLOG.md", "- [todo] [idea] later\n- [todo] [asked] sooner — less waiting\n");
    const n = await engine().board(d); check("no git: the tasks and the plans, the user's wishes first", !gits.length && n.line === "1 task under way." && !n.notes.length && say(n.progress) === "task:a:progress" && n.progress[0].title === "The button is blue" && n.progress[0].text === "In progress, steps not recorded." && n.progress[0].steps === null && n.planned.map((c) => `${c.title}/${c.by}/${c.more}`).join(" ") === "Sooner/user/Less waiting Later/claude/null" && !n.done.length, n);
    const u = await engine().board(project("unborn", true)); check("a repository without a commit is a project with nothing", u.empty && !u.notes.length, u);
  });
  await part("git only", async () => {
    const d = project("git only", true); for (let i = 1; i <= 12; i++) commit(d, i === 12 ? "feat(page)!: the page opens\u202e faster" : `change ${i}`); G(d, "switch", "-q", "-c", "topic"); commit(d, "not on main yet");
    const b = await engine().board(d);
    check("git only: the last 10 commits of the main branch, newest first, in plain words", b.done.length === 10 && !b.empty && b.line === "Nothing is under way. This was finished lately." && b.done[0].title === "The page opens faster" && b.done[9].title === "Change 3" && b.done.every((c) => c.kind === "commit" && c.text === "Added to the project." && c.at! > 1e12) && cards(b).length === 10, b);
    const t = project("trunk"); G(t, "init", "-q", "-b", "trunk"); commit(t, "first"); const tb = await engine().board(t); check("a main branch of another name: the one checked out", tb.done[0]?.title === "First", tb);
    const w = join(root, "worktree"); G(d, "worktree", "add", "-q", w, "main"); const wb = await engine().board(w); check("a worktree of it: the same commits", J(wb.done) === J(b.done), wb);
    const broken = project("broken", true); commit(broken, "x"); writeFileSync(join(broken, ".git", "refs", "heads", "main"), `${"1".repeat(40)}\n`); put(broken, "agent/tasks/a.md", task("a")); const e = engine(), bb = await e.board(broken), n = gits.length; await e.board(broken);
    check("a repository git cannot read: one line says so, the tasks are there, and git is not asked again at once", bb.notes.length === 1 && /could not be read just now/.test(bb.notes[0].text) && say(bb.planned) === "task:a:planned" && gits.length === n, [bb, gits.slice(n)]);
  });
  await part("many", async () => {
    const d = project("many", true); for (let i = 0; i < 40; i++) put(d, `agent/tasks/t${i}.md`, task(`${i} ${"a long title ".repeat(40)}`, i < 10 ? "done" : "open", i % 4 === 3 ? "Needs you: choose a colour\n" : i % 4 === 2 ? LOG : "")); commit(d, "docs: forty tasks");
    const e = engine(), b = await e.board(d), n = gits.length;
    check("40 tasks: each in its column, titles bounded, the first line counts them", b.done.length === 11 && b.waiting.length === 10 && b.progress.length === 8 && b.planned.length === 22 && b.waiting.every((c) => c.state === "waiting" && [...b.planned, ...b.done].filter((x) => J(x) === J(c)).length === 1) && b.done.filter((c) => c.state === "waiting").length === 2 && b.line === "8 tasks under way, 10 wait for you." && cards(b).every((c) => c.title.length <= 300) && b.waiting[0].text === "Choose a colour", [b.line, say(cards(b))]);
    let masked = 0; const look = String.prototype.matchAll; String.prototype.matchAll = function (this: string, re: any) { masked++; return look.call(this, re); }; // each text that is looked through for keys goes through it
    let again: Board; try { again = await e.board(d); } finally { String.prototype.matchAll = look; }
    check("nothing changed: the second answer is the same, starts no git and looks through no text again", n > 0 && gits.length === n && J(again) === J(b) && !masked, [masked, gits.slice(n)]);
    put(d, "agent/tasks/t39.md", task("t39", "done 2026-01-01")); const c = await e.board(d); check("a changed file is read again, still without git", c.waiting.length === 9 && c.planned.length === 21 && c.done.length === 12 && gits.length === n, [c.line, gits.slice(n)]);
    commit(d, "one more"); const f = await e.board(d); check("a new commit is seen", gits.length > n && f.done.some((x) => x.title === "One more"), f.done);
    const o = project("over"); for (let i = 0; i < 205; i++) put(o, `agent/tasks/t${i}.md`, task(`${i}`)); put(o, "agent/ideas/BACKLOG.md", "- [todo] x\n".repeat(203)); const ob = await engine().board(o);
    check("more than 200 tasks or plans: 200 of each, and a line for the rest", ob.planned.length === 400 && J(ob.notes.map((x) => x.text)) === J(["5 older tasks are not shown.", "3 more plans are not shown."]), [ob.planned.length, ob.notes]);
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
    check("a link out of the project is not followed", !/outside/i.test(all) && (linked ? /link to another place/.test(note("Link")) : WIN), b.notes);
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
  await part("server", async () => {
    const d = project("served", true), cfg = join(base, "c.md"), state = join(base, "state"), prog = join(base, "prog.ts"); commit(d, "feat: begun"); put(d, "agent/tasks/a.md", task("a", "open", "Needs you: say which\n" + LOG));
    writeFileSync(prog, `${NO_AGENTS}setInterval(() => {}, 1000);\n`); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${join(base, "home")}\n`);
    srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST: "1", APAD_TEST_TURNS: "on", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    const url = `/api/work?path=${encodeURIComponent(d)}`, ask = async () => (await api(url)).j.work as Board;
    const no = [await api("/api/work"), await api(`/api/work?path=${encodeURIComponent(base)}`), await api(`/api/work?path=${encodeURIComponent(join(d, "agent"))}`)], bare = await fetch(`${srv.base}${url}`);
    check("only a listed project, only with the page's token", no.every((r) => r.status === 403 && /not one of the projects/.test(r.j.error)) && bare.status === 401, [no, bare.status]);
    const a = await ask(); check("the server answers with the board", a.line === "1 waits for you." && say(a.waiting) === "task:a:waiting" && a.waiting[0].text === "Say which" && a.done[0]?.title === "Begun" && J(a.progress) === J(a.waiting) && !a.planned.length, a);
    let at = 1_760_000_000_000; const id = (await api("/api/sessions", "POST", { path: d })).j.session.id as string, turn = (s: string, what?: string) => writeFileSync(turnFile(join(state, "usage"), id), J({ s, at: ++at, what }));
    let b = await ask(); check("a session that has said nothing yet is open, not working", b.progress[0]?.session === id && b.progress[0].state === "open" && say(b.waiting) === "task:a:waiting" && b.line === "1 waits for you.", b);
    const seen = async (s: string) => { await until(async () => { b = await ask(); return cards(b).find((c) => c.session === id)?.state === s; }); return cards(b).find((c) => c.session === id); };
    turn("work"); const w = await seen("working"); check("it works: in progress, since when", w?.at === at && w.text === "Claude is working." && b.line === "Claude is working in 1 session, 1 waits for you.", b);
    turn("ask", "permission"); const q = await seen("waiting"); check("it asks: waiting for the user, before the task, with the session to open, and in progress too, marked as waiting", !!q && J(b.progress) === J(b.waiting) && b.waiting.length === 2 && b.waiting[0].session === id && b.waiting[0].text === "Claude needs your permission to go on." && b.line === "2 wait for you.", b);
    turn("done"); const f = await seen("open"); check("its turn is over: open, never working", f?.text === "Claude has finished its answer.", b);
    await api(`/api/sessions/${id}/kill`, "POST"); await until(async () => { b = await ask(); return !cards(b).some((c) => c.kind === "session"); }); check("ended: gone from the board", !cards(b).some((c) => c.kind === "session"), b);
  });
} finally {
  const s = srv as Awaited<ReturnType<typeof startTestServer>> | null;
  if (s) { try { for (const x of (await api("/api/sessions")).j.sessions) await api(`/api/sessions/${x.id}/kill`, "POST"); await api("/api/stop", "POST", {}); } catch {} if (!await until(() => s.proc.exitCode !== null || s.proc.signalCode !== null, 10_000)) s.proc.kill("SIGKILL"); await s.proc.exited; }
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
const bad = results.filter((x) => !x).length;
console.log(bad ? `FAILED ${bad} of ${results.length}` : `PASS ${results.length}`); process.exit(bad ? 1 : 0);
