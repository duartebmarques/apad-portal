// bun tools/project-update-test.ts [-v] — D124 rules files kept current (selftest phase `project-update`, both systems,
// headless, no network, no model): server/projectupdate.ts around the playbook's bin/update-project on projects set
// up by older playbooks (the playbook's own tests/fixtures/ages through the submodule; a checkout without it uses
// projects made here), with backups, the path-limited commit, choices, Undo, the waits and the change-key cache.
// `--part N` runs a third of it. `--one <folder> <update|undo> <backups> <state> <playbook>` is this test's own child: one run in a process of its own, which the
// test switch APAD_TEST_RULES_CUT ends as if it were killed. Temp folders only. Needs Python 3 (without it: the plain no-Python state is checked, the rest is a FAIL).
import "./help";
import { checker, NO_AGENTS, testGit } from "./suite";
import { until as waitFor } from "./wait";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { hookAdded, lockFile, ProjectUpdates, stats, type Entry } from "../server/projectupdate";
import { gateOf, guardSeen } from "../server/guardstate";
import * as pih from "../server/integrate";
import { stamp } from "../server/playbook";
import { GIT_FIX, RULES_FIX } from "../server/say";
import { bornMark, pythonArgv, quietNetSelf } from "../server/os";
import { testPort } from "./test-port";
import { startTestServer } from "./test-server";
if (process.argv[2] === "--one") {
  const [dir, what, backups, state, pb] = process.argv.slice(3), pu = new ProjectUpdates({ state, backups, pb: () => pb, retryMs: 0 }), p = { name: basename(dir), path: dir };
  console.log(JSON.stringify(what === "undo" ? await pu.undo(p) : await pu.refresh(p, { auto: true }))); process.exit(0);
}
await quietNetSelf(); // D109: started directly, it moves into the private test network itself (its server part listens)
process.env.APAD_TEST = "1";

const APAD_DIR = resolve(import.meta.dir, "..");
const REAL_PB = join(APAD_DIR, "agentic-pipeline-playbook");
const HAVE_SUB = existsSync(join(REAL_PB, "bin", "update-project")) && existsSync(join(REAL_PB, "tests", "fixtures", "ages"));
const PB = HAVE_SUB ? REAL_PB : join(APAD_DIR, "server", "fixtures", "playbook");
/** `--part 1|2|3`: one third of the sections (the selftest runs the three side by side: git processes are slow to start
 *  on Windows); without it, all of them. */
const PART = Number(process.argv[process.argv.indexOf("--part") + 1]) || 0, on = (k: number) => !PART || PART === k;
const results: boolean[] = [], J = JSON.stringify;
const check = checker("project-update", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-pu-")));
const GCFG = join(base, "gitconfig"), EMPTY = join(base, "gitconfig-empty");
writeFileSync(GCFG, "[init]\n\tdefaultBranch = main\n[user]\n\tname = t\n\temail = t@example.invalid\n[core]\n\tautocrlf = false\n"); writeFileSync(EMPTY, "[init]\n\tdefaultBranch = main\n");
for (const k of ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete process.env[k];
Object.assign(process.env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: GCFG });
const g = (dir: string, ...a: string[]) => testGit(["-C", dir, ...a], { env: process.env });
const read = (f: string) => { try { return readFileSync(f); } catch { return null; } };
const txt = (f: string) => read(f)?.toString("utf8") ?? "";
const files = (d: string): string[] => (readdirSync(d, { recursive: true }) as string[]).map((f) => String(f).split("\\").join("/")).filter((f) => !f.startsWith(".git/") && f !== ".git" && !f.startsWith("agent/.update-backup") && statSync(join(d, f)).isFile()).sort();
const snap = (d: string) => new Map(files(d).map((f) => [f, read(join(d, f))!.toString("base64")]));
const py = pythonArgv();
const today = new Date().toISOString().slice(0, 10);

let n = 0;
/** The fixture's own repository, all committed: a git step that fails here is named, not found later as APAD's fault. */
function made(d: string) { for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "state"]]) { const r = g(d, ...a); if (r.code !== 0) throw new Error(`the test's own git ${a[0]} failed in ${basename(d)} (exit ${r.code}): ${r.err.trim().slice(0, 300)}`); } }
/** A project made from an age fixture (its {{PLAYBOOK}} = this playbook), committed. */
function age(name: string, gitRepo = true): string {
  const d = join(base, "p", `${name}-${++n}`); mkdirSync(d, { recursive: true });
  const src = join(PB, "tests", "fixtures", "ages", name);
  for (const f of files(src)) { const q = join(d, f); mkdirSync(join(q, ".."), { recursive: true }); writeFileSync(q, txt(join(src, f)).split("{{PLAYBOOK}}").join(PB.split("\\").join("/")).split("{{TODAY}}").join(today)); }
  if (gitRepo) made(d);
  return d;
}
/** A project made here (no submodule): the retired stamp lines of the first layout and a stale pointer, committed. */
function handmade(gitRepo = true): string {
  const d = join(base, "p", `hand-${++n}`); mkdirSync(join(d, "agent"), { recursive: true });
  writeFileSync(join(d, "CLAUDE.md"), "# CLAUDE.md\nBuild: `make`.\nSession start: read `agent/STATUS.md`, `agent/README.md`, `agent/TOOLS.md`, open `agent/tasks/*.md`.\nOur rule: be nice.\n");
  writeFileSync(join(d, "agent", "STATUS.md"), "# STATUS\nWorking on the parser.\n");
  if (gitRepo) made(d);
  return d;
}
const fixture = (name: string, gitRepo = true) => (HAVE_SUB ? age(name, gitRepo) : handmade(gitRepo));
const AGES = HAVE_SUB ? ["before-history", "v1", "v2", "v4"] : ["handmade"];
const mk = (retryMs = 0) => new ProjectUpdates({ state: join(base, "state"), backups: join(base, "backups"), pb: () => PB, busy: (d) => busyFor === d ? "Session 1" : null, retryMs });
let busyFor = "";
const proj = (d: string) => ({ name: basename(d), path: d });
const head = (d: string) => g(d, "rev-parse", "HEAD").out;
const branch = (d: string) => g(d, "symbolic-ref", "--short", "-q", "HEAD").out;
const templatesOk = (d: string) => { const r = Bun.spawnSync([...py!, join(PB, "bin", "adoption-check"), d, "--templates"], { stdout: "pipe", stderr: "pipe" }); return r.stdout.toString().trim().split("\n").pop() ?? ""; };
/** The project's update lock as a check saw it: its line, its age, whether its process still runs (failure evidence). */
const lockSeen = (d: string) => { const f = lockFile(d), t = f ? txt(f) : "", pid = Number(t.match(/pid=(\d+)/)?.[1]), start = Number(t.match(/start=(\d+)/)?.[1]);
  let alive: boolean | null = null; if (pid) { try { process.kill(pid, 0); alive = true; } catch (e) { alive = (e as any)?.code === "EPERM"; } }
  return t ? { line: t.trim(), ageS: start ? Math.round(Date.now() / 1000 - start) : null, alive } : "no lock file"; };
/** No sentence the page shows carries raw tool or git text. */
const plain = (e: Entry) => !/update-project:|fatal:|error:|Traceback|\bexit \d/.test(`${e.sentence ?? ""} ${e.consequence ?? ""}`);

try {
  if (!py) {
    process.env.APAD_TEST_NO_PYTHON = "1";
    const e = await mk().refresh(proj(fixture(AGES[0])), { auto: true });
    check("no Python on this computer: a plain state that names Python and Check APAD, nothing written", e.state === "error" && /needs Python 3/.test(e.sentence ?? "") && plain(e), e);
    check("Python 3 is needed for the rest of this test", false, "not found");
    throw "done";
  }
  // a development checkout or a hosted run must compare the four ages byte for byte: their absence is a failure there;
  // only a plain copy of APAD (no .git, no playbook) falls back to projects made by this test
  const devCheckout = existsSync(join(APAD_DIR, ".git"));
  if (on(1)) check(`the four ages of the playbook's tests/fixtures/ages are compared (${HAVE_SUB ? "submodule present" : devCheckout ? "MISSING: check the playbook submodule out (git submodule update --init)" : "a plain copy without the playbook: projects made by this test"})`, HAVE_SUB || !devCheckout);

  // ---- 1. each age: brought up to date by itself, nothing of the user's changed ----
  if (on(1)) for (const a of AGES) {
    const pu = mk(), d = fixture(a), before = snap(d), h0 = head(d), br0 = branch(d);
    const cm0 = txt(join(d, "CLAUDE.md"));
    const e0 = await pu.refresh(proj(d), { auto: false });
    const plan = await pu.view(proj(d));
    const e = await pu.refresh(proj(d), { auto: true });
    const after = snap(d), last = e.last;
    const changed = new Set(last?.files.map((f) => f.path) ?? []);
    // every file the update did not write is byte for byte as before; every user line of CLAUDE.md is still there, in order
    const untouched = [...before.keys()].filter((f) => !changed.has(f)).every((f) => after.get(f) === before.get(f));
    const userLines = cm0.split("\n").filter((l) => l && !/^(- )?Playbook /.test(l) && !/^(- )?(Session start: read|Reusable lessons \(rules)/.test(l));
    const cm = txt(join(d, "CLAUDE.md")).split("\n"); let at = 0; const inOrder = userLines.every((l) => { const i = cm.indexOf(l, at); if (i < 0) return false; at = i + 1; return true; });
    const keptSame = plan.groups.kept.every((i) => after.get(i.path) === before.get(i.path));
    const commitFiles = g(d, "show", "--name-only", "--format=", "HEAD").out.split("\n").filter(Boolean).sort();
    const tracked = [...changed].filter((f) => g(d, "check-ignore", "-q", "--", f).code !== 0).sort();
    check(`${a}: before the update the state says what not updating costs`, ["can-update", "needs-you"].includes(e0.state) && e0.counts.change > 0 && plain(e0), e0);
    const onlyChoices = e.state === "needs-you" && plan.groups.choice.length > 0 && plan.groups.choice.every((i) => i.action === "choice");
    check(`${a}: updated by itself (at most its edited lines wait for a choice); every other file and every own line of CLAUDE.md unchanged; the files kept as written are byte for byte the same`,
      (e.state === "up-to-date" || onlyChoices) && untouched && inOrder && keptSame && plain(e), { e, untouched, inOrder, keptSame, userLines });
    check(`${a}: one commit on the same branch with exactly the files it changed (ignored ones left out), the tree clean, a backup ref of the commit before`,
      branch(d) === br0 && g(d, "rev-parse", "HEAD~1").out === h0 && JSON.stringify(commitFiles) === JSON.stringify(tracked) && g(d, "status", "--porcelain").out === ""
      && g(d, "for-each-ref", "--format=%(objectname)", "refs/apad/rules-backup/").out === h0 && last?.how === "automatic" && !!last?.commit, { commitFiles, tracked, status: g(d, "status", "--porcelain").out });
    if (e.state === "up-to-date") check(`${a}: the playbook's own check of the templates now passes`, /^adoption-check: OK/.test(templatesOk(d)), templatesOk(d));
    else { const k = await pu.apply(proj(d), e.hash!, []); check(`${a}: its edited lines kept as written (the user's choice): up to date, and the playbook's check names only the kept line`, "ok" in k && k.entry.state === "up-to-date" && /^adoption-check: (OK|TODO — \d+\/\d+ checks; next: A4 )/.test(templatesOk(d)), { k, v: templatesOk(d) }); }
    check(`${a}: the backup holds each file as it was before (or nothing for an added one)`, !!last && last.files.every((f) => f.existed ? read(join(last.backup, f.path))?.toString("base64") === before.get(f.path) : !existsSync(join(last.backup, f.path))), last);
    if (a === "v1") check("v1 (f92ff62, friction 9): it said sessions do not load the core rules (level 3), not \"wording only\"", /do not load the playbook's core rules/.test(e0.consequence ?? ""), e0);
    if (a === "v2") check("v2 (friction 6): a project whose playbook path is stale is offered and updated; its path now names a playbook", /moved-away/.test(cm0) && !/moved-away\/agentic-pipeline-playbook —/.test(txt(join(d, "CLAUDE.md"))) && txt(join(d, "CLAUDE.md")).includes(`Playbook (defaults): ${PB.split("\\").join("/")}`), txt(join(d, "CLAUDE.md")));
    if (a === "before-history" || a === "handmade") check(`${a} (friction 7): a project with no playbook path at all is found and set right`, !/Playbook \(defaults\)/.test(cm0) && txt(join(d, "CLAUDE.md")).includes("Playbook (defaults):"), cm0);
    if (a === "v4") check("v4 (friction 8): an untouched old copy of a template is replaced by the new template", plan.groups.change.some((i) => i.action === "replace" && i.kind === "file"), plan.groups.change);
  }

  // ---- 2. an edited block line is left and offered; 3. apply with a choice; keep mine is remembered ----
  if (on(1)) {
    const pu = mk(), d = fixture(AGES[AGES.length - 1]);
    await pu.refresh(proj(d), { auto: true });
    const f = join(d, "CLAUDE.md"), t = txt(f), i = t.indexOf("Playbook state: ");
    writeFileSync(f, t.slice(0, i) + "Playbook state: MY OWN WORDS — " + t.slice(i + "Playbook state: ".length)); g(d, "commit", "-qam", "my words");
    const mine = txt(f), h = head(d);
    const e = await pu.refresh(proj(d), { auto: true }), v = await pu.view(proj(d));
    const c = v.groups.choice.find((x) => x.id.endsWith("#playbook-state"));
    check("friction 1: an edited playbook line is never rewritten by itself; it is offered as a choice with what keeping it costs",
      e.state === "needs-you" && txt(f) === mine && head(d) === h && !!c && !!c.loses && c.yours?.includes("MY OWN WORDS") === true && !!c.new, { e, c });
    const stale = await pu.apply(proj(d), "aaaaaaaaaaaaaaaa", []);
    check("a plan that changed since it was shown: refused as changed (shown again), nothing written", "changed" in stale && txt(f) === mine && head(d) === h, stale);
    const bad = await pu.apply(proj(d), e.hash!, ["CLAUDE.md#no-such-line"]);
    check("a choice that is not one of the plan's: refused naming it", "error" in bad && bad.status === 400 && /no-such-line/.test(bad.error), bad);
    const keep = await pu.apply(proj(d), e.hash!, []);
    check("keep mine: the line stays, the project reads up to date and is not asked again", "ok" in keep && keep.entry.state === "up-to-date" && txt(f) === mine && (await pu.refresh(proj(d), { force: true, auto: true })).state === "up-to-date", keep);
    writeFileSync(f, mine + "an own line, not saved\n"); const kd = await pu.refresh(proj(d), { auto: true });
    writeFileSync(f, mine.replace("MY OWN WORDS", "OTHER WORDS")); const nd = await pu.refresh(proj(d), { auto: true });
    check("unsaved changes in a file whose line was kept: nothing is due, so nothing waits; a line changed again waits for the save and then for the choice, with no promise of an update", kd.state === "up-to-date" && !kd.unsaved.length && nd.state === "waiting" && /needs your choice once that change is saved or taken back\.$/.test(nd.sentence ?? ""), { kd, nd });
    writeFileSync(f, mine.replace("MY OWN WORDS", "OTHER WORDS")); g(d, "commit", "-qam", "other words");
    const e2 = await pu.refresh(proj(d), { auto: true });
    const take = await pu.apply(proj(d), e2.hash!, ["CLAUDE.md#playbook-state"]);
    check("the same line changed again is asked again; taking the new text writes it, in one commit, recorded as chosen",
      e2.state === "needs-you" && "ok" in take && take.entry.state === "up-to-date" && !txt(f).includes("OTHER WORDS") && take.entry.last?.how === "chosen" && g(d, "status", "--porcelain").out === "" && g(d, "log", "-1", "--format=%s").out === "chore: update the playbook rules files", take);
    const lf2 = pu.record(d).last!;
    check("the record of an update counts what was written (one line, one of them the user's choice) and names the branch of its commit", lf2.files.length === 1 && lf2.files[0].changes === 1 && lf2.files[0].taken === 1 && lf2.branch === branch(d), lf2);
    { const bad = fixture(AGES[0]); writeFileSync(join(bad, "CLAUDE.md"), Buffer.from([0x23, 0xff, 0xfe, 0x0a])); g(bad, "commit", "-qam", "not text");
      const eb = await pu.refresh(proj(bad), { auto: true }); rmSync(bad, { recursive: true, force: true }); const eg = await pu.refresh(proj(bad), { auto: true });
      check("a failed check names its cause in plain words: a file that is not text, then a folder that is gone", eb.state === "error" && eb.cause === "unreadable" && eg.cause === "gone" && eb.fix === RULES_FIX && J(eb.wrong) === J({ what: "encoding", files: ["CLAUDE.md"] }) && !eg.fix && /its CLAUDE\.md is saved in an older format, with characters that APAD cannot read\.$/.test(eb.sentence ?? "") && eg.state === "error" && /its folder is gone/.test(eg.sentence ?? "") && plain(eb) && plain(eg), { eb, eg }); }
    { const seen: unknown[] = [], look = async (make: (f: string) => void, end: (f: string) => void) => { const x = fixture(AGES[0]), f = join(x, "CLAUDE.md"), old = readFileSync(f); make(f); const e = await pu.refresh(proj(x), { force: true, auto: false }); end(f); if (existsSync(f)) rmSync(f, { recursive: true }); writeFileSync(f, old); const e2 = await pu.refresh(proj(x), { force: true, auto: false }); seen.push([e.fix, e.wrong, e2.state === "can-update" && !e2.fix && !e2.wrong, /press |Rename|Move most|Give your/i.test(e.sentence ?? ""), plain(e)]); };
      await look((f) => { rmSync(f); mkdirSync(f); }, () => {}); await look((f) => writeFileSync(f, "x\n".repeat(1_100_000)), () => {}); const rights = process.platform !== "win32" && process.getuid?.() !== 0; if (rights) await look((f) => chmodSync(f, 0), (f) => chmodSync(f, 0o644));
      check("a folder in the file's place, over 2 MB, no right to read: each says what it is and carries its kind and cause; put right, all of it is gone", J(seen) === J(["folder", "big", ...(rights ? ["read"] : [])].map((what) => [RULES_FIX, { what, files: ["CLAUDE.md"] }, true, false, true])), seen); }
    const fc = pu.fileChange(d, "CLAUDE.md");
    check("what changed: before and after of the file, from the backup", !!fc && fc.before?.includes("OTHER WORDS") === true && fc.after?.includes("OTHER WORDS") === false && !fc.changedSince, fc);
  }

  // ---- 4. undo; 5. undo after a later edit ----
  if (on(1)) {
    const pu = mk(), d = fixture(AGES[0]), before = snap(d);
    const e = await pu.refresh(proj(d), { auto: true }), h1 = head(d);
    const u = await pu.undo(proj(d));
    const after = snap(d);
    const same = [...before.keys()].every((f) => after.get(f) === before.get(f)) && [...after.keys()].every((f) => before.has(f) || f.startsWith(".claude/"));
    check("undo: every file back as before the update, as one new commit (history kept: the update's commit is still there)",
      "ok" in u && same && g(d, "rev-parse", "HEAD~1").out === h1 && g(d, "status", "--porcelain").out === "" && u.restored.length > 0 && u.left.length === 0, { u, e });
    const again = await pu.refresh(proj(d), { force: true, auto: true });
    check("after an undo APAD does not make the same update again by itself; it says why and stays offered", again.state === "can-update" && again.held && head(d) === head(d) && g(d, "rev-list", "--count", "HEAD").out === "3" && /after your Undo/.test(again.sentence ?? ""), again);
    check("an update undone is not offered for undo again", "error" in await pu.undo(proj(d)));
    const d2 = fixture(AGES[0]); await pu.refresh(proj(d2), { auto: true });
    { const f = pu.record(d2).last!.files[0].path, none = await pu.undoHeld(d2); writeFileSync(join(d2, f), `${txt(join(d2, f))}\nstaged\n`); g(d2, "add", "--", f); const held = await pu.undoHeld(d2), r = await pu.undo(proj(d2)); g(d2, "reset", "-q", "--hard"); writeFileSync(join(d, "CLAUDE.md"), "mine\n"); g(d, "add", "CLAUDE.md"); const undone = await pu.undoHeld(d); g(d, "reset", "-q", "--hard");
      check("a staged change in a file of the update holds its undo back: refused, with what a press solves, and the file is named to it; without one, or with the update undone already, nothing is held", !none.length && held.join() === f && "error" in r && r.fix === GIT_FIX && /has a change that was picked for saving and not saved yet, and the undo would mix it with its own\.$/.test(r.error) && !(await pu.undoHeld(d2)).length && !undone.length, { none, held, r }); }
    const lf = pu.record(d2).last!.files.find((f) => f.path === "CLAUDE.md")!;
    writeFileSync(join(d2, "CLAUDE.md"), txt(join(d2, "CLAUDE.md")) + "My later line.\n"); g(d2, "commit", "-qam", "later");
    const u2 = await pu.undo(proj(d2));
    check("undo after a later edit of one file: that file stays as the user has it and is named; the others are put back",
      "ok" in u2 && u2.left.includes("CLAUDE.md") && txt(join(d2, "CLAUDE.md")).includes("My later line.") && u2.restored.length > 0 && !!lf, u2);
  }

  // ---- how many programs an update and an Undo start (each start is slow on a busy Windows): a number, never a time ----
  if (on(1)) {
    const pu = mk(), d = fixture(AGES[0]);
    /** git writes one file per process it runs as, the tool's own git calls too */
    const starts = async (f: () => Promise<unknown>) => {
      const t = join(base, `starts-${++n}`), s0 = stats.spawns; mkdirSync(t); process.env.GIT_TRACE2_EVENT = t;
      try { await f(); } finally { delete process.env.GIT_TRACE2_EVENT; }
      return { git: readdirSync(t).length, tool: stats.spawns - s0, argv: readdirSync(t).sort().map((x) => { // whole: a cut line loses what a check looks for where the folder's path is long
        const a: string[] = txt(join(t, x)).split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.event === "start")?.argv ?? [];
        return a.slice(1).filter((v, i, all) => !/^-[cC]$/.test(v) && !/^-[cC]$/.test(all[i - 1] ?? "")).join(" "); }) };
    };
    const up = await starts(() => pu.refresh(proj(d), { auto: true })), last = pu.record(d).last, un = await starts(() => pu.undo(proj(d)));
    check(`an update starts at most 36 git programs and 3 of the tool, its Undo at most 26 and 2, whatever the number of files (${last?.files.length} files: ${up.git} and ${up.tool}, ${un.git} and ${un.tool})`,
      !!last?.commit && !!pu.record(d).last?.undone?.commit && up.git > 5 && up.git <= 36 && up.tool <= 3 && un.git > 5 && un.git <= 26 && un.tool <= 2, { up, un });
    const d2 = fixture(AGES[0]); await pu.refresh(proj(d2), { auto: false });
    const asks = (x: { argv: string[] }) => x.argv.filter((a) => a.includes("--git-common-dir")).length;
    const shown = await starts(() => pu.view(proj(d2))), next = await starts(() => pu.refresh(proj(d2), { force: true, auto: false }));
    check("the next operation after the dialog was shown reads the project's git settings anew, once: no answer from before it is used", asks(shown) === 1 && asks(next) === 1, { shown, next });
  }

  // ---- the waits: 6. uncommitted, 7. staged, 8. merge, identity, a turn, the lock ----
  if (on(1)) {
    const pu = mk();
    const wait = async (d: string, prep: () => void, re: RegExp, name: string) => {
      prep(); const s0 = g(d, "status", "--porcelain").out, h = head(d), b = snap(d);
      const e = await pu.refresh(proj(d), { auto: true });
      const s1 = snap(d);
      check(name, e.state === "waiting" && re.test(e.sentence ?? "") && /by itself/.test(e.sentence ?? "") && plain(e) && head(d) === h && g(d, "status", "--porcelain").out === s0
        && [...b.keys()].every((f) => s1.get(f) === b.get(f)), { e, s0, s1: g(d, "status", "--porcelain").out });
      return e;
    };
    const d6 = fixture(AGES[0]);
    await wait(d6, () => writeFileSync(join(d6, "CLAUDE.md"), txt(join(d6, "CLAUDE.md")) + "uncommitted\n"), /CLAUDE\.md in \S+ has a change that is not saved to the project's history yet, so APAD leaves it alone\. The update follows by itself once that change is saved or taken back\.$/, "a file with uncommitted changes: waiting, in one sentence; nothing written, no commit");
    g(d6, "commit", "-qam", "now committed");
    const e6 = await pu.refresh(proj(d6), { auto: true });
    check("... once they are committed it updates by itself on the next scan", e6.state === "up-to-date", e6);
    const d7 = fixture(AGES[0]);
    await wait(d7, () => { writeFileSync(join(d7, "CLAUDE.md"), txt(join(d7, "CLAUDE.md")) + "staged\n"); g(d7, "add", "CLAUDE.md"); }, /CLAUDE\.md in \S+ has a change/, "a staged change on a path it would write: waiting; the staged change is not swept into a commit");
    const d8 = fixture(AGES[0]);
    await wait(d8, () => { const b0 = branch(d8); g(d8, "switch", "-q", "-c", "side"); writeFileSync(join(d8, "x.txt"), "side\n"); g(d8, "add", "x.txt"); g(d8, "commit", "-qm", "side"); g(d8, "switch", "-q", b0); writeFileSync(join(d8, "x.txt"), "main\n"); g(d8, "add", "x.txt"); g(d8, "commit", "-qm", "main"); g(d8, "merge", "side"); },
      /Putting two versions together was started and not finished/, "a merge in progress: waiting; nothing written");
    { const was = pu.entry(d8)?.fix; g(d8, "merge", "--abort"); const now = await pu.refresh(proj(d8), { force: true, auto: true });
      check("... the wait for a merge carries what a press solves, and no other state does; with the merge ended it is gone", was === GIT_FIX && !now.fix && now.state === "up-to-date" && !pu.entry(d6)?.fix && !pu.entry(d7)?.fix, { was, now }); }
    { const d = fixture(AGES[0]); process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = "1"; const e = await pu.refresh(proj(d), { force: true, auto: true }), s = await pu.setUp(d); delete process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER; const ok = await pu.refresh(proj(d), { force: true, auto: true });
      check("a folder of another user: the check says so and carries what a press solves; asked while a project is added, it says to add it again", e.state === "error" && e.cause === "git-read" && e.fix === GIT_FIX && / its folder belongs to another user of this computer, so git does not read it\.$/.test(e.sentence ?? "") && !s.setUp && /Add the project again once that is put right\.$/.test(s.why ?? "") && !ok.fix && ok.state === "up-to-date", { e, s, ok }); }
    const d9 = fixture(AGES[0]);
    process.env.GIT_CONFIG_GLOBAL = EMPTY;
    await wait(d9, () => {}, /no name and e-mail .*Check APAD \(Set name and e-mail…\)/, "friction 12: git has no name and e-mail: waiting with that reason (not a raw git error), nothing written");
    process.env.GIT_CONFIG_GLOBAL = GCFG;
    const d10 = fixture(AGES[0]); busyFor = d10;
    await wait(d10, () => {}, /in the middle of a turn/, "a session of the project in the middle of a turn: waiting; nothing written");
    busyFor = "";
    const d11 = fixture(AGES[0]); mkdirSync(join(d11, "agent", ".update-backup"), { recursive: true });
    const lockF = join(d11, "agent", ".update-backup", "update.lock");
    await wait(d11, () => writeFileSync(lockF, `pid=${process.pid} start=${Math.floor(Date.now() / 1000)} limit=30 owner=test\n`), /Another update .* is running/, "another update holds the project's lock: waiting (retry later, not a failure)");
    rmSync(lockF, { force: true });
    check("... and once the lock is gone the next scan updates it", (await pu.refresh(proj(d11), { auto: true })).state === "up-to-date");
  }

  // ---- a project two levels inside its repository; other staged work in that repository; a held index.lock ----
  if (on(1)) {
    const pu = mk(), repo = join(base, "p", `mono-${++n}`); mkdirSync(repo, { recursive: true });
    g(repo, "init", "-q"); writeFileSync(join(repo, "top.txt"), "top\n"); writeFileSync(join(repo, "other.txt"), "other\n");
    const sub = join(repo, "apps", "web"); mkdirSync(join(sub, ".."), { recursive: true });
    renameSync(fixture(AGES[0], false), sub);
    g(repo, "add", "-A"); g(repo, "commit", "-qm", "mono");
    writeFileSync(join(repo, "other.txt"), "other, staged\n"); g(repo, "add", "other.txt"); // the user's own staged work elsewhere
    const clean = () => g(repo, "status", "--porcelain", "--", "apps/web").out === "";
    const stagedOther = () => g(repo, "diff", "--cached", "--name-only").out === "other.txt";
    const h0 = head(repo), e1 = await pu.refresh(proj(sub), { auto: true });
    const added = e1.last?.files.find((f) => !f.existed)?.path ?? "";
    const inHead = (p: string) => g(repo, "ls-tree", "--name-only", "HEAD", "--", `apps/web/${p}`).out !== "";
    const c1 = g(repo, "show", "--name-only", "--format=", "HEAD").out.split("\n").filter(Boolean);
    check("a project two levels inside its repository: updated in one commit of only its own paths, the user's staged work elsewhere neither swept in nor unstaged, its paths clean",
      e1.state === "up-to-date" && !!e1.last?.commit && g(repo, "rev-parse", "HEAD~1").out === h0 && c1.every((f) => f.startsWith("apps/web/")) && !!added && inHead(added) && clean() && stagedOther(), { e1: e1.state, c1, st: g(repo, "status", "--porcelain").out });
    const u = await pu.undo(proj(sub));
    check("... undo there removes the file it added from the history too (one new commit), its paths clean, the staged work still staged",
      "ok" in u && u.restored.includes(added) && !inHead(added) && !existsSync(join(sub, added)) && clean() && stagedOther() && g(repo, "rev-list", "--count", "HEAD").out === "3", { u, st: g(repo, "status", "--porcelain").out });
    const e2 = await pu.refresh(proj(sub), { force: true, auto: false });
    const a2 = await pu.apply(proj(sub), e2.hash!, []);
    check("... and updating again after the undo works the same way", "ok" in a2 && a2.entry.state === "up-to-date" && inHead(added) && clean() && stagedOther(), { a2, st: g(repo, "status", "--porcelain").out });

    const d = fixture(AGES[0]), lock = join(d, ".git", "index.lock"), hd = head(d), idx0 = g(d, "ls-files", "-s", "--", "CLAUDE.md").out;
    writeFileSync(lock, ""); // another git program holds the index for longer than APAD waits
    const e3 = await pu.refresh(proj(d), { auto: true });
    rmSync(lock, { force: true });
    check("a held index.lock: HEAD is not moved and the index keeps its entries (a plain commit later cannot revert anything); nothing is recorded as committed, the reason is said",
      head(d) === hd && g(d, "ls-files", "-s", "--", "CLAUDE.md").out === idx0 && e3.last?.commit === null && /index is in use by another git program/.test(e3.last?.note ?? "") && g(d, "diff", "--cached", "--name-only").out === "", { e3: e3.last, idx: g(d, "ls-files", "-s", "--", "CLAUDE.md").out });
    const d2 = fixture(AGES[0]), lock2 = join(d2, ".git", "index.lock"); writeFileSync(lock2, "");
    setTimeout(() => rmSync(lock2, { force: true }), 1200); // released while APAD waits for it
    const e4 = await pu.refresh(proj(d2), { auto: true });
    const agree = (e4.last?.files ?? []).filter((f) => g(d2, "check-ignore", "-q", f.path).code !== 0).every((f) => g(d2, "rev-parse", `HEAD:${f.path}`).out === g(d2, "ls-files", "-s", "--", f.path).out.split(/\s/)[1]);
    check("an index.lock released while APAD waits: committed, HEAD and the index agree for every file", !!e4.last?.commit && agree && g(d2, "status", "--porcelain").out === "", { e4: e4.last, st: g(d2, "status", "--porcelain").out });
  }

  // ---- a run stopped between a write and the manifest's save; a lock that goes stale ----
  if (on(1)) {
    const pu = mk(), d = fixture(AGES[0]), b = snap(d), hd = head(d);
    process.env.UPDATE_PROJECT_TEST_EXIT_AFTER = "1"; // the tool's own self-test switch: it exits hard after one file is written
    const e = await pu.refresh(proj(d), { auto: true });
    delete process.env.UPDATE_PROJECT_TEST_EXIT_AFTER;
    const a = snap(d), bk = readdirSync(join(base, "backups")).flatMap((x) => readdirSync(join(base, "backups", x)).map((y) => join(base, "backups", x, y))).filter((x) => { try { return resolve(JSON.parse(txt(join(x, "update.json"))).folder).toLowerCase() === resolve(d).toLowerCase(); } catch { return false; } });
    check("an update stopped between a write and its record: nothing recorded as done, the backup with the only old copy kept, the state says the files go back once the stopped run's lock is free; no commit",
      e.state === "waiting" && /stopped part-way\. APAD finishes it or puts its files back by itself/.test(e.sentence ?? "") && [...b.keys()].some((f) => a.get(f) !== b.get(f)) && head(d) === hd && bk.length >= 1 && !!pu.record(d).pending, { e, bk, lock: lockSeen(d) });
    const lk = lockFile(d)!; // the stopped run's lock, as it reads 31 s later
    writeFileSync(lk, txt(lk).replace(/start=\d+/, `start=${Math.floor(Date.now() / 1000) - 31}`));
    const e2 = await pu.refresh(proj(d), { auto: true });
    check("... once that lock is free the files go back from the backup (judged by bytes) and the whole update is made and recorded", e2.state === "up-to-date" && !pu.record(d).pending && (e2.last?.files ?? []).some((f) => f.path === "CLAUDE.md") && g(d, "status", "--porcelain").out === "", { e2: e2.last, st: g(d, "status", "--porcelain").out });
    const pr = mk(300), d3 = fixture(AGES[0]); mkdirSync(join(d3, "agent", ".update-backup"), { recursive: true });
    const lf = join(d3, "agent", ".update-backup", "update.lock");
    writeFileSync(lf, `pid=${process.pid} start=${Math.floor(Date.now() / 1000)} limit=30 owner=test\n`);
    const w = await pr.refresh(proj(d3), { auto: true });
    const s0 = stats.spawns; await pr.refresh(proj(d3), { auto: true }); const again = stats.spawns - s0;
    rmSync(lf, { force: true });
    const t0 = Date.now(), by = await (async () => { while (Date.now() - t0 < 90_000) { if (pr.entry(d3)?.state === "up-to-date") return true; await Bun.sleep(100); } return false; })();
    check("a plan that waits on the lock is not kept (each look checks again), and APAD checks again by itself: up to date without anyone asking", w.state === "waiting" && again >= 1 && by, { w, again, now: pr.entry(d3), waitedMs: Date.now() - t0, lock: lockSeen(d3) });
  }

  // ---- the user's bytes, for each shape a project's instruction file and folder can have ----
  if (on(2)) {
    const pu = mk(), raw = (b: Buffer | null) => (b ?? Buffer.alloc(0)).toString("latin1").match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const theirs = (l: string) => /^(\xef\xbb\xbf)?(- )?(Playbook |Session start: read|Reusable lessons \(rules)/.test(l);
    const A0 = HAVE_SUB ? "v1" : AGES[0];
    const own = "Our rule: be nice.\n\nPlaybook notes of ours are elsewhere.\n```\nPlaybook state: in a code block\n```\nlast own line\n";
    const shapes: [string, (t: string) => string][] = [
      ["LF", (t) => t.replace(/\r\n/g, "\n") + own], ["CRLF", (t) => (t.replace(/\r\n/g, "\n") + own).replace(/\n/g, "\r\n")],
      ["CRLF with own lines that end in LF", (t) => t.replace(/\r?\n/g, "\r\n") + own], ["LF with own lines that end in CRLF", (t) => t.replace(/\r\n/g, "\n") + own.replace(/\n/g, "\r\n")],
      ["each line's end another than the one before", (t) => { let k = 0; return (t.replace(/\r\n/g, "\n") + own).replace(/\n/g, () => (k++ % 2 ? "\r\n" : "\n")); }],
      ["no final newline", (t) => (t + own).replace(/\r?\n$/, "")], ["no final newline, mixed", (t) => (t.replace(/\r?\n/g, "\r\n") + own).replace(/\n$/, "")],
      ["a byte order mark", (t) => "\ufeff" + t + own]];
    const one = async (name: string, d: string, file: string) => {
      const b = read(join(d, file)), e = await pu.refresh(proj(d), { auto: true }), a = read(join(d, file));
      const mine = raw(b).filter((l) => !theirs(l)), kept = raw(a).filter((l) => !theirs(l));
      const ok = !!e.last && !a!.equals(b!) && JSON.stringify(mine) === JSON.stringify(kept) && /\n$/.test(b!.toString("latin1")) === /\n$/.test(a!.toString("latin1"));
      const clean = g(d, "status", "--porcelain").out === "", again = await pu.refresh(proj(d), { force: true, auto: true });
      const u = await pu.undo(proj(d));
      check(`bytes, ${name}: every own line keeps its bytes and its line end, the final newline stays as it was, the tree is clean, the next check finds nothing more to change, Undo gives the same bytes as before`,
        ok && clean && again.last?.at === e.last?.at && !["can-update", "error"].includes(again.state) && "ok" in u && !u.left.length && read(join(d, file))!.equals(b!) && g(d, "status", "--porcelain").out === "", { state: e.state, s: e.sentence, mine, kept, clean, again: again.state, u: "ok" in u ? u.left : u });
    };
    const runs: Promise<void>[] = []; // side by side: each is a project of its own
    for (const [name, f] of shapes) { const d = fixture(A0); writeFileSync(join(d, "CLAUDE.md"), f(txt(join(d, "CLAUDE.md")))); g(d, "commit", "-qam", "shape"); runs.push(one(name, d, "CLAUDE.md")); }
    const mixed = (d: string, f = "CLAUDE.md") => { writeFileSync(join(d, f), txt(join(d, f)).replace(/\r?\n/g, "\r\n") + own); g(d, "add", "-A"); g(d, "commit", "-qm", "mixed"); };
    if (process.platform !== "win32") {
      const d = fixture(A0); renameSync(join(d, "CLAUDE.md"), join(d, "AGENTS.md")); symlinkSync("AGENTS.md", join(d, "CLAUDE.md")); mixed(d, "AGENTS.md"); runs.push(one("CLAUDE.md a link to AGENTS.md (mixed line ends)", d, "AGENTS.md").then(() =>
        check("... and the link is still a link", realpathSync(join(d, "CLAUDE.md")) === realpathSync(join(d, "AGENTS.md")), "")));
    }
    const m = fixture(A0); mixed(m); const wt = join(base, "p", `wt-${++n}`); g(m, "worktree", "add", "-q", "-b", "other", wt); runs.push(one("a git worktree (mixed line ends)", wt, "CLAUDE.md"));
    const sup = join(base, "p", `super-${++n}`); mkdirSync(sup); g(sup, "init", "-q"); g(sup, "-c", "protocol.file.allow=always", "submodule", "add", "-q", m, "lib"); g(sup, "commit", "-qm", "sub"); runs.push(one("a submodule (mixed line ends)", join(sup, "lib"), "CLAUDE.md"));
    await Promise.all(runs);
  }

  // ---- keep mine is byte for byte, a gone playbook folder inside the line too; no text of the tool's on the page ----
  if (on(2)) {
    const pu = mk(), d = fixture(AGES[AGES.length - 1]); await pu.refresh(proj(d), { auto: true });
    const f = join(d, "CLAUDE.md"), mine = "Playbook (defaults): /gone/agentic-pipeline-playbook — OUR OWN WORDS, see @/gone/agentic-pipeline-playbook/CORE.md first";
    writeFileSync(f, txt(f).replace(/^Playbook \(defaults\):.*$/m, mine).replace(/^(Playbook state: )/m, "$1MINE — ")); rmSync(join(d, "agent", "LEARNINGS.md")); g(d, "commit", "-qam", "ours");
    const pn = mk(), e = await pn.refresh(proj(d), { auto: false }), v = await pn.view(proj(d)), c = v.groups.choice.find((x) => x.id === "CLAUDE.md#playbook-defaults");
    check("a line with a gone playbook folder: shown exactly as it stands in the file; the folder is named as what keeping it loses", c?.yours === mine && c?.stalePath === "/gone/agentic-pipeline-playbook" && /\/gone\/agentic-pipeline-playbook, which holds no rules any more/.test(c?.loses ?? ""), c);
    const toolText = [...v.groups.change, ...v.groups.kept, ...v.groups.choice].filter((i) => i.action !== "remove" && /--|run again|commit them|adoption-check|bin\/|update-project/.test(i.reason));
    check("no reason on the page carries a command or a program name of the playbook's tool", v.groups.choice.length === 2 && !toolText.length, { toolText, c: v.groups.choice.map((x) => x.reason) });
    const b0 = read(f)!, a = await pn.apply(proj(d), e.hash!, []), one = "ok" in a ? a.entry.last?.files.map((x) => x.path) : null;
    check("Keep mine while another file is updated: the kept lines and the whole CLAUDE.md are byte for byte the same; only the other file is in the update", "ok" in a && read(f)!.equals(b0) && JSON.stringify(one) === JSON.stringify(["agent/LEARNINGS.md"]) && a.entry.state === "up-to-date" && g(d, "status", "--porcelain").out === "", { a });
    writeFileSync(f, txt(f).replace("MINE — ", "MINE TOO — ")); g(d, "commit", "-qam", "again");
    const e2 = await pn.refresh(proj(d), { auto: false }), a2 = await pn.apply(proj(d), e2.hash!, ["CLAUDE.md#playbook-state"]);
    check("... one line taken, the other kept: the kept line keeps its gone folder", "ok" in a2 && txt(f).includes(`${mine}\n`) && !txt(f).includes("MINE TOO") && a2.entry.state === "up-to-date", { a2, t: txt(f) });
  }

  // ---- Undo of the update the person was shown (`at`), and never in the middle of a turn ----
  if (on(2)) {
    let ask = "", updating = "", at = "", mid: ReturnType<ProjectUpdates["undo"]> | undefined; // asked at the last look of an update, just before its first change
    const pu: ProjectUpdates = new ProjectUpdates({ state: join(base, "state"), backups: join(base, "backups"), pb: () => PB, retryMs: 0, onChange: (e) => { if (e.state === "updating") updating = e.path; }, busy: (x) => { if (x === ask && x === updating) { ask = ""; mid = pu.undo(proj(x), at); } return busyFor === x ? "Session 1" : null; } });
    const d = fixture(AGES[0]), same = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([f, x]) => b.get(f) === x);
    await pu.refresh(proj(d), { auto: true }); at = pu.record(d).last?.at ?? "";
    g(d, "reset", "-q", "--hard", "HEAD~1"); updating = ""; ask = d; await pu.refresh(proj(d), { auto: true }); const r1 = await mid, l2 = pu.record(d).last, h = head(d), s = snap(d);
    check("Undo of the update shown while another one runs: refused in one sentence, the new one stays", !!r1 && "error" in r1 && r1.status === 409 && /are being updated right now, so nothing was put back\.$/.test(r1.error) && !!l2?.commit && l2.at !== at && !l2.undone && l2.commit === h, { r1, l2, at });
    const kept = () => head(d) === h && same(s, snap(d)) && !pu.record(d).last?.undone && !pu.record(d).pending;
    const r2 = await pu.undo(proj(d), at);
    check("... and after the other one has landed: refused, nothing changed", "error" in r2 && r2.status === 409 && /were updated again since this was shown, so nothing was put back\.$/.test(r2.error) && kept(), r2);
    busyFor = d; const r3 = await pu.undo(proj(d)), k3 = kept(), r4 = await pu.undo(proj(d), l2?.at), k4 = kept(); busyFor = "";
    check("Undo while a session is in the middle of a turn: refused in an update's words, nothing changed (with and without the time)", k3 && k4 && [r3, r4].every((r) => "error" in r && r.status === 409 && r.error === `A session in ${basename(d)} is in the middle of a turn. Try again when it has finished.`), { r3, r4 });
    const r5 = await pu.undo(proj(d), l2?.at);
    check("... once it has finished, the update shown is undone", "ok" in r5 && r5.restored.length > 0 && !!pu.record(d).last?.undone && head(d) !== h, r5);
  }

  // ---- Undo holds: an edit not saved yet, saved later, another day ----
  if (on(2)) {
    const pu = mk(), d = fixture(AGES[0]), f = join(d, "CLAUDE.md"); await pu.refresh(proj(d), { auto: true });
    writeFileSync(f, txt(f) + "my edit\n");
    const u = await pu.undo(proj(d)), e = await pu.refresh(proj(d), { auto: true });
    check("Undo with an edit not saved yet: the edit stays; the project is held, and no sentence promises an update by itself", "ok" in u && u.left.includes("CLAUDE.md") && txt(f).includes("my edit\n") && (e.held ? !/by itself/.test((e.sentence ?? "").replace(/does not make this update again by itself/, "")) : false), e);
    const d2 = fixture(AGES[0]), f2 = join(d2, "CLAUDE.md"); await pu.refresh(proj(d2), { auto: true }); await pu.undo(proj(d2));
    writeFileSync(f2, txt(f2) + "my edit\n"); const w = await pu.refresh(proj(d2), { auto: true });
    check("... an edit made after the Undo: waiting, the sentence says the user has the update made", w.state === "waiting" && w.held && /You undid this update, so APAD leaves it to you: save the change first, then press Update rules\.$/.test(w.sentence ?? ""), w);
    g(d2, "commit", "-qam", "my edit"); const h = head(d2), w2 = await pu.refresh(proj(d2), { auto: true });
    check("... and once that edit is saved the update is still not made again by itself", w2.state === "can-update" && w2.held && head(d2) === h, w2);
    const off = new ProjectUpdates({ state: join(base, "state-off"), backups: join(base, "backups-off"), pb: () => PB, auto: () => false, retryMs: 0 }), d3 = fixture(AGES[0]); writeFileSync(join(d3, "CLAUDE.md"), txt(join(d3, "CLAUDE.md")) + "x\n");
    const o = await off.refresh(proj(d3), { auto: false });
    check("automatic updating off: a waiting project's sentence promises nothing by itself either", o.state === "waiting" && !/by itself/.test(o.sentence ?? "") && /Automatic updating is off/.test(o.sentence ?? ""), o);
  }

  // ---- the server killed at each step of an update and of an Undo: the next start ends it ----
  if (on(3)) {
    const kill = (d: string, what: "update" | "undo", env: Record<string, string>) => Bun.spawnSync([process.execPath, import.meta.path, "--one", d, what, join(base, "backups"), join(base, "state"), PB], { env: { ...process.env as any, ...env }, stdout: "pipe", stderr: "pipe" });
    const aged = (d: string) => { const lk = lockFile(d); if (lk) writeFileSync(lk, txt(lk).replace(/start=\d+/, `start=${Math.floor(Date.now() / 1000) - 31}`)); };
    const mine = "my own LF line\n";
    const mk2 = () => { const d = fixture(AGES[0]), f = join(d, "CLAUDE.md"); writeFileSync(f, txt(f).replace(/\r?\n/g, "\r\n") + mine); g(d, "commit", "-qam", "mine"); return d; };
    const ended = (d: string, e: Entry, h: string) => e.state === "up-to-date" && !mk().record(d).pending && g(d, "status", "--porcelain").out === "" && g(d, "rev-parse", "HEAD~1").out === h && !!e.last?.commit && e.last.commit === head(d) && read(join(d, "CLAUDE.md"))!.toString("latin1").includes(`\n${mine}`);
    for (const [point, name] of [["written", "after the tool wrote every file"], ["own-lines", "after the user's line ends were put back, before that was noted"], ["committed", "after the commit, before its record"]]) {
      const d = mk2(), h = head(d), b = read(join(d, "CLAUDE.md"))!, k = kill(d, "update", { APAD_TEST_RULES_CUT: point });
      const st = g(d, "status", "--porcelain").out, e = await mk().refresh(proj(d), { auto: true }), done = ended(d, e, h), u = await mk().undo(proj(d));
      check(`killed ${name}: the next start finishes that same update (one commit, recorded, nothing called the user's change), and Undo gives the bytes of before`,
        k.exitCode !== 0 && (point === "committed" ? head(d) !== h : st !== "" ) && done && "ok" in u && !u.left.length && read(join(d, "CLAUDE.md"))!.equals(b), { exit: k.exitCode, st, e, u, log: g(d, "log", "--oneline").out });
    }
    { // only some files written: waiting while the killed tool's lock is fresh, then put back and made anew
      const d = mk2(), h = head(d); kill(d, "update", { APAD_TEST_RULES_CUT: "written", UPDATE_PROJECT_TEST_EXIT_AFTER: "2" });
      const st = g(d, "status", "--porcelain").out, w = await mk().refresh(proj(d), { auto: true }); aged(d);
      const e = await mk().refresh(proj(d), { auto: true });
      check("killed with only some files written: first waiting, said as APAD's own stopped update and not as the user's change; then put back and made whole, in one commit", st !== "" && w.state === "waiting" && w.cause === "stopped" && !w.unsaved.length && /was stopped part-way/.test(w.sentence ?? "") && ended(d, e, h), { st, w, e, now: g(d, "status", "--porcelain").out }); }
    { // the routing hook was on before the end of a helper was recorded, or that of a turn checked: the entry comes with the next update
      const gate = (d: string) => [...py!, join(PB, "bin", "route-gate"), "--install", d], S = (d: string) => join(d, ".claude", "settings.local.json");
      const own = { matcher: "*", hooks: [{ type: "command", command: "echo mine" }] };
      /** up to date but for the entries of `lacks`; `own` stands in those lists and in the first */
      const before = async (lacks = ["SubagentStop", "Stop"]) => { const d = fixture(AGES[0]); await mk().refresh(proj(d), { auto: true }); if (!existsSync(S(d))) Bun.spawnSync(gate(d)); const c = JSON.parse(txt(S(d))); c.hooks.PreToolUse.unshift(own); for (const e of lacks) c.hooks[e] = [own]; writeFileSync(S(d), JSON.stringify(c)); return { d, c, b: read(S(d))! }; };
      const one = await before(), want = JSON.parse(JSON.stringify(one.c)); for (const e of ["SubagentStop", "Stop"]) want.hooks[e].push(want.hooks.PreToolUse[1]);
      const seen = await mk().refresh(proj(one.d), { auto: false }), why = (await mk().view(proj(one.d))).groups.change.map((i) => i.reason), e = await mk().refresh(proj(one.d), { auto: true }), ok = JSON.stringify(JSON.parse(txt(S(one.d)))) === JSON.stringify(want), u = await mk().undo(proj(one.d));
      check("a project whose hook is on already gets the entries for the end of a helper and of a turn with its next update, own entries stay, and Undo gives the bytes of before", seen.state === "can-update" && why.length === 1 && !/bin\//.test(why[0]) && e.state === "up-to-date" && ok && "ok" in u && !u.left.length && read(S(one.d))!.equals(one.b), { seen, why, e, u, t: txt(S(one.d)) });
      const cut = await before(); kill(cut.d, "update", { APAD_TEST_RULES_CUT: "written", UPDATE_PROJECT_TEST_EXIT_AFTER: "1" }); const wrote = !read(S(cut.d))!.equals(cut.b); aged(cut.d);
      const f = await mk().refresh(proj(cut.d), { auto: true }), uf = await mk().undo(proj(cut.d));
      check("... killed right after that entry was written, before its record: known as the update's own, finished, and Undo gives the bytes of before", wrote && f.state === "up-to-date" && !mk().record(cut.d).pending && "ok" in uf && !uf.left.length && read(S(cut.d))!.equals(cut.b), { wrote, f, uf, t: txt(S(cut.d)) });
      { const two = await before(["Stop"]), want2 = JSON.parse(JSON.stringify(two.c)); want2.hooks.Stop.push(want2.hooks.PreToolUse[1]);
        const seen = await mk().refresh(proj(two.d), { auto: false }), why = (await mk().view(proj(two.d))).groups.change.map((i) => i.reason), e = await mk().refresh(proj(two.d), { auto: true }), ok = JSON.stringify(JSON.parse(txt(S(two.d)))) === JSON.stringify(want2), b = read(S(two.d))!, at = head(two.d);
        const again = await mk().refresh(proj(two.d), { auto: true }), still = read(S(two.d))!.equals(b) && head(two.d) === at && again.last?.backup === e.last?.backup, u = await mk().undo(proj(two.d));
        check("a project with the two older entries gets the third, for the end of a turn, by the same update: it is due, not changed by hand; a second update changes nothing, and Undo gives the bytes of before", seen.state === "can-update" && why.length === 1 && /end of a turn/.test(why[0]) && !/bin\//.test(why[0]) && e.state === "up-to-date" && ok && again.state === "up-to-date" && still && "ok" in u && !u.left.length && read(S(two.d))!.equals(two.b), { seen, why, e, again, u, t: txt(S(two.d)) });
        const cut2 = await before(["Stop"]); kill(cut2.d, "update", { APAD_TEST_RULES_CUT: "written", UPDATE_PROJECT_TEST_EXIT_AFTER: "1" }); const wrote2 = !read(S(cut2.d))!.equals(cut2.b); aged(cut2.d); const f2 = await mk().refresh(proj(cut2.d), { auto: true }), u2 = await mk().undo(proj(cut2.d));
        check("... killed right after the third entry was written, before its record: known as the update's own, and Undo gives the bytes of before", wrote2 && f2.state === "up-to-date" && !mk().record(cut2.d).pending && "ok" in u2 && !u2.left.length && read(S(cut2.d))!.equals(cut2.b), { wrote2, f2, u2, t: txt(S(cut2.d)) }); }
      const G = (command = '"python3" "/pb/bin/route-gate"', matcher = "*") => ({ matcher, hooks: [{ type: "command", command }] }), J = (pre: object[] | null, end: object[] | null, more = {}, turn: object[] | null = null) => Buffer.from(JSON.stringify({ ...more, hooks: { ...(pre && { PreToolUse: pre }), ...(end && { SubagentStop: end }), ...(turn && { Stop: turn }) } })), other = G('"python3" "/other/route-gate"');
      const cases: [string, boolean, Buffer | null, Buffer | null][] = [
        ["both added to no file", true, J([G()], [G()]), null], ["both added after own entries", true, J([own, G()], [own, G()], { a: 1 }), J([own], [own], { a: 1 })], ["the first alone (an older playbook)", true, J([G()], null), null], ["the second alone, the first was there", true, J([G()], [G()]), J([G()], null)],
        ["nothing added, only written anew", false, Buffer.from(JSON.stringify(JSON.parse(J([G()], [G()]).toString()), null, 1)), J([G()], [G()])], ["an own entry added last", false, J([G()], [G(), own]), J([G()], null)], ["an own entry added before it", false, J([G()], [own, G()]), J([G()], null)], ["an own first entry beside it", false, J([own, G()], [G()]), J([G()], null)],
        ["only the second, the first was not there", false, J(null, [G()]), null], ["a second one of another command", false, J([G()], [other]), J([G()], null)], ["an own hook in the same entry", false, J([G()], [{ matcher: "*", hooks: [...G().hooks, ...own.hooks] }]), J([G()], null)], ["for some helpers only", false, J([G()], [G(undefined, "Explore")]), J([G()], null)],
        ["a second gate where one was", false, J([G()], [G(), G()]), J([G()], [G()])], ["another setting changed too", false, J([G()], [G()], { a: 2 }), J([G()], null, { a: 1 })], ["no file any more", false, null, J([G()], null)],
        ["the second alone, beside a line with work of the user's own", true, J([G('echo mine; "python3" "/pb/bin/route-gate"')], [G()]), J([G('echo mine; "python3" "/pb/bin/route-gate"')], null)],
        ["all three added to no file", true, J([G()], [G()], {}, [G()]), null], ["the third alone, the two were there", true, J([G()], [G()], {}, [G()]), J([G()], [G()])], ["the third alone after an own entry", true, J([G()], [G()], {}, [own, G()]), J([G()], [G()], {}, [own])], ["the second and the third", true, J([G()], [G()], {}, [G()]), J([G()], null)],
        ["the third without the second", false, J([G()], null, {}, [G()]), J([G()], null)], ["a third one of another command", false, J([G()], [G()], {}, [other]), J([G()], [G()])], ["an own entry added after the third", false, J([G()], [G()], {}, [G(), own]), J([G()], [G()])],
        ["a line with more than the gate added last", false, J([G()], [G('echo mine; "python3" "/pb/bin/route-gate"')]), J([G()], null)],
        ["a byte order mark in the copy", true, J([G()], [G()]), Buffer.concat([Buffer.from("\ufeff"), J([G()], null)])]];
      const wrong = cases.filter(([, is, now, was]) => hookAdded(now, was) !== is).map(([name]) => name);
      check(`only the entries the tool adds are taken for the update's own (${cases.length} forms)`, !wrong.length, wrong); }
    { // the killed server's and tool's numbers now belong to another program (Windows hands them out again at once)
      const recs = join(base, "state", "project-updates.json"), d = mk2(), h = head(d);
      kill(d, "update", { APAD_TEST_RULES_CUT: "written", UPDATE_PROJECT_TEST_EXIT_AFTER: "2" }); aged(d);
      const other = Bun.spawn([process.execPath, "-e", "setTimeout(()=>{},3600_000)"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      try {
        const j = JSON.parse(txt(recs)), q = j.projects[d].pending, was = q.born, save = () => writeFileSync(recs, JSON.stringify(j)), pid = other.pid;
        q.pid = pid; q.born = bornMark(pid); save(); const w = await mk().refresh(proj(d), { auto: true }); // that very process still runs
        q.born = was; save(); const lk = lockFile(d)!, line = txt(lk), mark = line.match(/ born=(\S+)/)?.[1];
        writeFileSync(lk, line.replace(/pid=\d+/, `pid=${pid}`)); renameSync(lk, join(lk, "..", basename(lk).replace(/^\d+/, String(pid))));
        const e = await mk().refresh(proj(d), { auto: true });
        check("killed, and its process number belongs to another program by now: the next start ends the update at once; the process that wrote it, still running, is waited for", !!was && !!mark && w.state === "waiting" && w.cause === "lock" && ended(d, e, h), { was, mark, w, e });
      } finally { other.kill(); await other.exited; }
    }
    for (const part of [false, true]) { // a file the user changed after the kill
      const d = mk2(); kill(d, "update", { APAD_TEST_RULES_CUT: "written", ...(part ? { UPDATE_PROJECT_TEST_EXIT_AFTER: "1" } : {}) }); aged(d);
      const f = join(d, "CLAUDE.md"); writeFileSync(f, Buffer.concat([read(f)!, Buffer.from("typed after the kill\n")])); const b = read(f)!, u0 = mk();
      const e = await u0.refresh(proj(d), { auto: true });
      check(`... a file the user changed after the kill (${part ? "some" : "all"} files written) is not touched, only that one is called unsaved, and the rest is ended`, read(f)!.equals(b) && e.unsaved.every((x) => x === "CLAUDE.md") && !u0.record(d).pending && g(d, "status", "--porcelain").out.split("\n").every((l) => / CLAUDE\.md$/.test(" " + l)), { e, st: g(d, "status", "--porcelain").out });
    }
    { const d = mk2(); kill(d, "update", { APAD_TEST_RULES_CUT: "written", UPDATE_PROJECT_TEST_EXIT_AFTER: "2" }); aged(d); g(d, "add", "-A"); g(d, "commit", "-qm", "the user committed it"); const h = head(d), got = g(d, "show", "--name-only", "--format=", "HEAD").out.split("\n"), e = await mk().refresh(proj(d), { auto: true });
      check("... half an update the user committed meanwhile stays committed, nothing is put back over it; the rest follows in one commit", got.length === 2 && g(d, "rev-parse", "HEAD~1").out === h && !g(d, "show", "--name-only", "--format=", "HEAD").out.split("\n").some((x) => got.includes(x)) && e.state === "up-to-date" && g(d, "status", "--porcelain").out === "" && !mk().record(d).pending, e); }
    { const d = mk2(), b = snap(d); await mk().refresh(proj(d), { auto: true }); const h = head(d); kill(d, "undo", { APAD_TEST_RULES_CUT: "undone" });
      const st = g(d, "status", "--porcelain").out, e = await mk().refresh(proj(d), { auto: true }), a = snap(d);
      check("an Undo killed before its commit: the next start ends it (one commit, recorded as undone, held)", st !== "" && e.held && !!e.last?.undone?.commit && g(d, "rev-parse", "HEAD~1").out === h && g(d, "status", "--porcelain").out === "" && [...b.keys()].every((x) => a.get(x) === b.get(x)), { st, e }); }
    { const d = mk2(), pu = mk(), lock = join(d, ".git", "index.lock"); writeFileSync(lock, ""); await pu.refresh(proj(d), { auto: true }); rmSync(lock); const e = await pu.refresh(proj(d), { auto: true });
      check("a commit that had to wait for another git program is made at the next check", !!e.last?.commit && e.state === "up-to-date" && g(d, "status", "--porcelain").out === "" && !pu.record(d).pending, e); }
    { const d = mk2(), nd = fixture(AGES[0], false); kill(nd, "update", { APAD_TEST_RULES_CUT: "written", UPDATE_PROJECT_TEST_EXIT_AFTER: "1" }); aged(nd); const e = await mk().refresh(proj(nd), { auto: true });
      check("no version history: an update killed part-way is made whole at the next start", e.state === "up-to-date" && !!e.last && !mk().record(nd).pending && !!d, e); }
    process.env.UPDATE_PROJECT_TEST_EXIT_AFTER = "1";
    { const d = mk2(), pu = mk(); let e = await pu.refresh(proj(d), { auto: true }); for (let i = 0; i < 3; i++) { aged(d); e = await pu.refresh(proj(d), { auto: true }); } const s0 = stats.spawns; await pu.refresh(proj(d), { auto: true });
      check("an update that stops part-way each time is not tried for ever: after the second time the files are as before, the state says so and what to do, and only Check again tries again", e.state === "error" && e.cause === "update" && /stopped part-way 2 times.*Press Check again/.test(e.sentence ?? "") && g(d, "status", "--porcelain").out === "" && stats.spawns === s0, { e, st: g(d, "status", "--porcelain").out, n: stats.spawns - s0 }); }
    delete process.env.UPDATE_PROJECT_TEST_EXIT_AFTER;
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
     for (const choice of [false, true]) { // alone, and beside a line that needs the user's choice
      const d = fixture(AGES[0]), pu = mk(), dir = join(d, "agent", "ideas");
      if (choice) { await pu.refresh(proj(d), { auto: true }); writeFileSync(join(d, "CLAUDE.md"), txt(join(d, "CLAUDE.md")).replace("Playbook state: ", "Playbook state: OURS — ")); }
      mkdirSync(dir, { recursive: true }); rmSync(join(dir, "BACKLOG.md"), { force: true }); g(d, "commit", "-qam", "no backlog"); chmodSync(dir, 0o555);
      const e = await pu.refresh(proj(d), { auto: true }), s0 = stats.spawns, e1 = await pu.refresh(proj(d), { auto: true }), n1 = stats.spawns - s0, denied = pu.stillDenied(d), kinds = [e.fix, e1.fix]; chmodSync(dir, 0o755); const free = pu.stillDenied(d);
      const e2 = await pu.refresh(proj(d), { force: true, auto: true });
      check(`a file APAD may not write${choice ? " beside an open choice" : ""}: the state names the file, the cause and what to do; not tried again and again; Check again after the cause is gone makes it`, (J(denied) === '["agent/ideas/BACKLOG.md"]' && !free.length && !readdirSync(dir).some((x) => x.startsWith(".apad-")) && J(kinds) === J([RULES_FIX, choice ? undefined : RULES_FIX]) && e.state === "error" && e.cause === "update" && /agent\/ideas\/BACKLOG\.md .*not allowed to write .*press Check again/.test(e.sentence ?? "") && plain(e) && e1.state === (choice ? "needs-you" : "error") && n1 === 0 && e2.state === (choice ? "needs-you" : "up-to-date") && existsSync(join(dir, "BACKLOG.md"))), { e, e1: e1.state, n1, e2 });
     }
    }
  }

  // ---- D146 (i): the checks of risky steps of a project: is the guard's hook there, why not, and the press ----
  if (on(3) && HAVE_SUB) {
    const S = (d: string) => join(d, ".claude", "settings.local.json"), put = (f: string, t: string) => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, t); }, gateIn = (d: string) => guardSeen(d).is, hookTo = (gate: string, more = {}) => J({ ...more, hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `"${py![0]}" "${gate.split("\\").join("/")}"` }] }] } });
    /** the words of a page: none of the tool's own, and not "safety checks", which there are the key and test checks (D134) */
    const page = (w: { why: string | null }) => !/\b(hook|guard|unattended|route-gate|safety checks?)\b/i.test(w.why ?? "") && (w.why === null || /\.$/.test(w.why));
    let auto = true, told: string[] = []; const pu = new ProjectUpdates({ state: join(base, "guard-state"), backups: join(base, "guard-backups"), pb: () => PB, busy: (d) => (busyFor === d ? "Session 1" : null), auto: () => auto, onGuard: (d) => { told.push(d); }, retryMs: 0 });
    { // the fault the task found: set up, the hook missing, CLAUDE.md with a change that is not saved
      const d = fixture(AGES[0]), own = txt(join(d, "CLAUDE.md")) + "my words, not saved\n"; writeFileSync(join(d, "CLAUDE.md"), own); put(S(d), J({ permissions: { allow: ["Bash(ls)"] }, hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } })); const b = snap(d), h = head(d), st = g(d, "status", "--porcelain").out.replace(/.*\.claude.*/, "").trim();
      const looked = await pu.refresh(proj(d), { auto: false }), no = pu.guard(proj(d)), none = gateIn(d); busyFor = d; const turn = await pu.refresh(proj(d), { auto: true }), g1 = pu.guard(proj(d)), still = gateIn(d); busyFor = "";
      const e = await pu.refresh(proj(d), { auto: true }), after = snap(d), set = JSON.parse(txt(S(d))), yes = pu.guard(proj(d)), n0 = stats.spawns; await pu.refresh(proj(d), { auto: true });
      check("a set-up project whose rules files wait for the user's unsaved change gets its checks of risky steps by themselves at the next look; those files, the other settings and the history stay byte for byte as they were, and the update goes on waiting", looked.state === "waiting" && none === "none" && no.state === "off" && no.press === "switch-on" && page(no) && e.state === "waiting" && e.cause === "unsaved" && yes.state === "on" && yes.why === null && told.join() === d
        && [...b.keys()].filter((f) => !f.startsWith(".claude/")).every((f) => after.get(f) === b.get(f)) && txt(join(d, "CLAUDE.md")) === own && head(d) === h && g(d, "status", "--porcelain").out.trim() === st && set.permissions.allow[0] === "Bash(ls)" && set.hooks.Stop[0].hooks[0].command === "echo mine", { looked, no, e, yes, told, st: [st, g(d, "status", "--porcelain").out], set });
      check("... not while a session of it is in the middle of its work, which the sentence says; and once they are on, no process starts for them again", turn.state === "waiting" && still === "none" && g1.state === "off" && /in the middle of its work/.test(g1.why ?? "") && page(g1) && stats.spawns === n0, { turn, g1, spawns: [n0, stats.spawns] }); }
    { auto = false; told = []; const d = fixture(AGES[0]), c = txt(join(d, "CLAUDE.md")) + "x\n"; writeFileSync(join(d, "CLAUDE.md"), c); const e = await pu.refresh(proj(d), { auto: false }), no = pu.guard(proj(d)), none = gateIn(d), r = await pu.switchOn(proj(d)), twice = await pu.switchOn(proj(d)); auto = true;
      check("automatic updating off: nothing is switched on by itself, the reason says so, and the press does it at once, without the other files", e.state === "waiting" && none === "none" && /Automatic updating .* is off/.test(no.why ?? "") && page(no) && "ok" in r && r.guard.state === "on" && "ok" in twice && gateIn(d) === "on" && txt(join(d, "CLAUDE.md")) === c && told.join() === d, { e, no, r, twice }); }
    { const d = join(base, "p", "never"); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "a.txt"), "x\n"); made(d); const b = J([...snap(d)]); await pu.refresh(proj(d), { auto: true }); const w = pu.guard(proj(d)), r = await pu.switchOn(proj(d));
      check("a project that was never set up says so, with the press that sets it up; the other press writes nothing there", w.state === "not-set-up" && w.press === "set-up" && page(w) && "error" in r && r.status === 409 && r.error === w.why && J([...snap(d)]) === b, { w, r }); }
    { const d = fixture(AGES[0]); writeFileSync(join(d, "CLAUDE.md"), txt(join(d, "CLAUDE.md")) + "x\n"); const broken: [string, string][] = [["no JSON", "{ no"], ["a list", "[1]"], ["a list in place of the entries", '{"hooks":{"PreToolUse":{}}}']], out: unknown[] = [];
      for (const [w, t] of broken) { put(S(d), t); const first = new ProjectUpdates({ state: join(base, "guard-state"), backups: join(base, "guard-backups"), pb: () => PB }).guard(proj(d)); await pu.refresh(proj(d), { force: true, auto: true }); const r = await pu.switchOn(proj(d)), now = pu.guard(proj(d)); out.push([w, (w === broken[2][0] || /cannot read the settings file/.test(first.why ?? "")) && now.state === "off" && "error" in r && /cannot read the settings file/.test(r.error) && page(now) && page({ why: r.error }) && txt(S(d)) === t, r, now]); }
      check("a settings file that cannot be used is never written; the press says which file and why", out.every((x: any) => x[1]), out);
      if (process.platform !== "win32") { rmSync(S(d)); const far = join(base, "far.json"); writeFileSync(far, "{}"); symlinkSync(far, S(d)); await pu.refresh(proj(d), { force: true, auto: true }); const r = await pu.switchOn(proj(d)); check("a settings file that is a link is not written through", "error" in r && /is a link/.test(r.error) && page({ why: r.error }) && txt(far) === "{}", r); } }
    { const d = fixture(AGES[0]), old = join(base, "old rules", "bin", "route-gate"); put(old, "# an older copy\n"); put(S(d), hookTo(old)); const was = txt(S(d)); await pu.refresh(proj(d), { auto: false }); const w = pu.guard(proj(d)), r = await pu.switchOn(proj(d)), same = txt(S(d)) === was; rmSync(old); const gone = pu.guard(proj(d)); put(S(d), hookTo(join(PB, "bin", "route-gate"))); const good = pu.guard(proj(d)); rmSync(S(d)); put(join(d, ".claude", "settings.json"), hookTo("$CLAUDE_PROJECT_DIR/tool/route-gate")); put(join(d, "tool", "route-gate"), txt(join(PB, "bin", "route-gate"))); const shared = pu.guard(proj(d));
      check("a copy of the rules that does not know that somebody can be away is named with its folder and left alone; one that is not there any more is said too; a current one, also in the settings a team shares, is on", w.state === "old" && w.press === null && !!w.why?.includes(join(base, "old rules")) && page(w) && "error" in r && same && gone.state === "old" && /is not there/.test(gone.why ?? "") && page(gone) && good.state === "on" && shared.state === "on", { w, r, gone, good, shared }); }
    { // Claude Code's setting that switches every hook off
      const d = fixture(AGES[0]), conf = join(base, "claude home"), U = join(conf, "settings.json"), good = join(PB, "bin", "route-gate"), at = new ProjectUpdates({ state: join(base, "guard-state"), backups: join(base, "guard-backups"), pb: () => PB, claude: () => conf }), is = () => at.guard(proj(d)), had = process.env.APAD_HUD_MANAGED, org = join(base, "org.json"); process.env.APAD_HUD_MANAGED = org;
      try { put(S(d), hookTo(good)); const on = is(); put(U, '{"disableAllHooks":true}'); const user = is(), press = await at.switchOn(proj(d)), left = txt(U); put(S(d), hookTo(good, { disableAllHooks: false })); const own = is(); put(U, "{}"); put(S(d), hookTo(good, { disableAllHooks: true })); const project = is(); put(S(d), hookTo(good)); put(U, "{ no"); const broken = is(); put(U, "{}"); put(org, '{"allowManagedHooksOnly":true}'); const managed = is(); rmSync(org);
        rmSync(S(d)); put(U, '{"disableAllHooks":true}'); const lacks = is(), never = at.guard(proj(join(base, "p", "never"))), all = { on, user, press, own, project, broken, managed, lacks, never };
        put(U, "{}"); const nd = join(base, "p", "never"); mkdirSync(dirname(S(nd)), { recursive: true }); put(S(d), '{"disableAllHooks":"true"}'); const odd = is(); put(S(d), "{ no"); const torn = is(); put(org, "{ no"); const both = is(); rmSync(org); const shared = join(dirname(S(d)), "settings.json"), was = txt(shared); put(shared, "{ no"); put(S(d), '{"disableAllHooks":"true"}'); const two = is(); put(shared, was); put(S(d), "{ no"); put(S(nd), "{ no"); const tornNever = at.guard(proj(nd));
        check("a settings file of the project's own that is torn, or whose disableAllHooks is neither yes nor no, is named also where the checks are missing, once, and an organisation's beside it; the press stays", odd.state === "off" && odd.press === "switch-on" && odd.why!.includes(`in ${S(d)}, `) && torn.state === "off" && /^APAD cannot read the settings file/.test(torn.why!) && !/cannot tell/.test(torn.why!) && /^APAD cannot read the settings file/.test(both.why!) && both.why!.includes(`in ${org}, `) && two.why!.includes("settings file .claude/settings.json ") && two.why!.includes(`in ${S(d)}, `) && tornNever.state === "not-set-up" && tornNever.press === "set-up" && tornNever.why!.includes(`in ${S(nd)}, `) && page(odd) && page(tornNever), { odd, torn, both, two, tornNever });
        check("checks that are there but that Claude Code's setting disableAllHooks switches off are never said to be on: the sentence names the setting, its file and what to do; a project's own no keeps them on; settings that cannot be read are said to be that; an organisation's are not the person's to change; a project without the checks keeps its press; the setting itself is left alone",
          on.state === "on" && user.state === "old" && user.press === null && user.why!.includes(`set it to false in ${U}`) && page(user) && "error" in press && left === '{"disableAllHooks":true}' && own.state === "on" && project.state === "old" && /disableAllHooks is on/.test(project.why!) && broken.state === "unknown" && /cannot tell/.test(broken.why!) && page(broken) && managed.state === "old" && /organisation/.test(managed.why!) && page(managed) && lacks.state === "off" && lacks.press === "switch-on" && /disableAllHooks is on/.test(lacks.why!) && never.state === "not-set-up" && never.press === "set-up" && /disableAllHooks is on/.test(never.why!), all); } finally { if (had === undefined) delete process.env.APAD_HUD_MANAGED; else process.env.APAD_HUD_MANAGED = had; } }
    { // what the shell makes of a command, and what of it is followed here
      const P = "/p/my proj", H = "/h/anna", W = "C:\\Users\\anna", WP = "D:\\my proj", c = (command: string, win = false, args?: string[]) => gateOf({ command, ...(args && { args }) }, win ? WP : P, win ? W : H, win);
      const rows: [string, string | null, string | null][] = [["quoted and bare joined", c('python3 "$CLAUDE_PROJECT_DIR"/tool/route-gate'), `${P}/tool/route-gate`], ["braces", c('python3 "${CLAUDE_PROJECT_DIR}/tool"/"route-gate"'), `${P}/tool/route-gate`], ["$HOME", c("python3 $HOME/r/route-gate"), `${H}/r/route-gate`], ["~", c("python3 ~/r/route-gate || true"), `${H}/r/route-gate`], ["~ in front of a quoted part", c('python3 ~/"my r"/route-gate; true'), `${H}/my r/route-gate`], ["~ in quotes is a name", c('python3 "~/route-gate"'), "~/route-gate"], ["an escaped space", c("python3 /r\\ s/route-gate"), "/r s/route-gate"], ["without a shell", c("python3", false, ["${CLAUDE_PROJECT_DIR}/route-gate"]), `${P}/route-gate`],
        ["Windows: %USERPROFILE%", c('py "%USERPROFILE%\\r\\route-gate"', true), `${W}\\r\\route-gate`], ["Windows: $env:", c('py "$env:USERPROFILE\\r\\route-gate"', true), `${W}\\r\\route-gate`], ["Windows: ~ and backslashes", c("py ~\\r\\route-gate", true), `${W}\\r\\route-gate`], ["Windows: joined", c('py "%CLAUDE_PROJECT_DIR%"\\tool\\route-gate', true), `${WP}\\tool\\route-gate`], ["Windows: Git Bash's drive", c("python /c/r/route-gate", true), "C:/r/route-gate".replace("C", "c")], ["Windows: a plain path", c('"C:/Py/python.exe" "D:/r s/route-gate"', true), "D:/r s/route-gate"],
        ["another variable", c("python3 $RULES/route-gate"), ""], ["one set before", c("G=/r/route-gate; python3 $G"), ""], ["a command in it", c('python3 "$(cat x)/route-gate"'), ""], ["another's home", c("python3 ~bob/route-gate"), ""], ["$HOME without a shell", c("python3", false, ["$HOME/route-gate"]), ""], ["Windows: another variable", c("py %RULES%\\route-gate", true), ""], ["no such hook", c("python3 $HOME/other"), null]], odd = rows.filter(([, is, want]) => is !== want);
      check("the program of a hook is found as the shell would find it, on both systems: joined pieces, the home and project folders; with any other variable it is not followed", !odd.length, odd); }
    { const d = fixture(AGES[0]), home = process.env.HOME, h = join(base, "a home"), real = txt(join(PB, "bin", "route-gate")), cmd = (command: string) => { put(S(d), J({ hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command }] }] } })); return pu.guard(proj(d)); }; put(join(h, "r", "route-gate"), real); put(join(d, "tool", "route-gate"), real); process.env.HOME = h;
      try { const good = ['python3 "$CLAUDE_PROJECT_DIR"/tool/route-gate', "python3 $HOME/r/route-gate", 'python3 ~/"r"/route-gate'].map(cmd), gone = ['python3 "$CLAUDE_PROJECT_DIR"/gone/route-gate', "python3 ~/gone/route-gate", `python3 "${base.split("\\").join("/")}/gone/route-gate"`].map(cmd), unsure = cmd("python3 $RULES/route-gate"), press = await pu.switchOn(proj(d));
        check("checks that work are on, however their file is named; one that is gone is said to be; where APAD cannot follow the name it says that, never that they are gone, and no press writes there", good.every((x) => x.state === "on") && gone.every((x) => x.state === "old" && /is not there/.test(x.why ?? "")) && unsure.state === "unknown" && unsure.press === null && /cannot follow/.test(unsure.why ?? "") && !/is not there|do nothing/.test(unsure.why!) && page(unsure) && "error" in press, { good, gone, unsure, press }); } finally { if (home === undefined) delete process.env.HOME; else process.env.HOME = home; } }
    { // "by itself" is promised only where a look does it
      const BY = /by itself at its next look/, PRESS = /Press Switch on/, edit = (d: string) => writeFileSync(join(d, "CLAUDE.md"), txt(join(d, "CLAUDE.md")) + "x\n"), out: Record<string, unknown[]> = {}, look = async (k: string, d: string) => { const g0 = pu.guard(proj(d)); await pu.refresh(proj(d), { force: true, auto: false }); const g1 = pu.guard(proj(d)); await pu.refresh(proj(d), { force: true, auto: true }); const g2 = pu.guard(proj(d)); out[k] = [g0.why, g1.why, g2.state, g2.why]; return [g0, g1, g2]; };
      const plain = fixture(AGES[0]), waits = fixture(AGES[0]); edit(waits); const a = await look("no change", plain), b = await look("unsaved rules files", waits);
      const shared = fixture(AGES[0]); put(S(shared), "{}"); g(shared, "add", "-f", ".claude/settings.local.json"); g(shared, "commit", "-qm", "shared"); edit(shared); const c = await look("in the history", shared);
      const changed = fixture(AGES[0]); put(S(changed), "{}"); g(changed, "add", "-f", ".claude/settings.local.json"); g(changed, "commit", "-qm", "shared"); put(S(changed), '{"a":1}'); const e = await look("unsaved settings", changed);
      const un = [a, b, c, e].every(([x]) => PRESS.test(x.why ?? "") && !BY.test(x.why ?? "") && page(x)), yes = [a, b].every(([, x, y]) => BY.test(x.why ?? "") && y.state === "on"), no = [c, e].every((l) => l.slice(1).every((x) => x.state === "off" && x.press === "switch-on" && !BY.test(x.why ?? "") && PRESS.test(x.why ?? "") && page(x)));
      let link = true; if (process.platform !== "win32") { const l = fixture(AGES[0]), far = join(base, "far folder"); mkdirSync(far, { recursive: true }); symlinkSync(far, join(l, ".claude")); edit(l); link = (await look("a linked folder", l)).every((x) => x.state === "off" && /is a link/.test(x.why ?? "") && !BY.test(x.why ?? "")); }
      check("that APAD switches them on by itself is said only where its next look does; before its first look, with a settings file in the project's history or not saved, or a link, the words name the press", un && yes && no && link, out); }
    { const d = fixture(AGES[0]), is = () => (pu as any).tracked(d) as Promise<boolean>, was = await is(); writeFileSync(join(d, ".git", "index"), "no index"); const broken = await is(); check("where git cannot say whether the settings file is in the project's history, it counts as if it were", !was && broken, [was, broken]); }
    { const d = fixture(AGES[0]); await pu.refresh(proj(d), { auto: true }); const u = await pu.undo(proj(d)), off = gateIn(d); writeFileSync(join(d, "CLAUDE.md"), txt(join(d, "CLAUDE.md")) + "x\n"); const e = await pu.refresh(proj(d), { force: true, auto: true }), w = pu.guard(proj(d)), r = await pu.switchOn(proj(d));
      check("after the user's Undo they are not switched on again by themselves, and the reason says so; the press still does it", "ok" in u && off === "none" && e.state === "waiting" && w.state === "off" && /You undid/.test(w.why ?? "") && "ok" in r && gateIn(d) === "on", { u, off, e, w, r }); }
    { const d = fixture(AGES[0]); put(S(d), "{}"); g(d, "add", "-f", ".claude/settings.local.json"); g(d, "commit", "-qm", "shared"); writeFileSync(join(d, "CLAUDE.md"), txt(join(d, "CLAUDE.md")) + "x\n"); await pu.refresh(proj(d), { auto: true });
      check("a settings file that is part of the project's history is left to the update, which saves it there", txt(S(d)) === "{}", txt(S(d))); }
    if (process.platform !== "win32" && process.getuid?.() !== 0) { const d = fixture(AGES[0]), at = join(d, ".claude"); mkdirSync(at, { recursive: true }); chmodSync(at, 0o555); await pu.refresh(proj(d), { auto: false }); const r = await pu.switchOn(proj(d)); chmodSync(at, 0o755);
      check("where APAD may not write the press says so in the words of the page", "error" in r && r.status === 500 && /could not be switched on: APAD is not allowed to write/.test(r.error) && page({ why: r.error }) && page(r.guard) && gateIn(d) === "none", r); }
    { const d = fixture(AGES[0]); process.env.APAD_TEST_NO_PYTHON = "1"; const w = pu.guard(proj(d)), r = await pu.switchOn(proj(d)); delete process.env.APAD_TEST_NO_PYTHON; check("without Python the reason is that, with the way to it", w.state === "python" && w.press === "python" && /need Python 3/.test(w.why ?? "") && page(w) && "error" in r && gateIn(d) === "none", { w, r }); }
  }

  // ---- what a step read before it waited is looked at again where it acts ----
  if (on(3)) {
    { const d = fixture(AGES[0]), f = join(d, "CLAUDE.md"), mark = join(base, `filter-ran-${n}`).split("\\").join("/");
      writeFileSync(join(d, ".gitattributes"), "CLAUDE.md filter=x\n"); g(d, "add", "-A"); g(d, "commit", "-qm", "attributes"); g(d, "config", "filter.x.clean", `touch "${mark}"; cat`);
      const touch = () => utimesSync(f, new Date(), new Date(Date.now() - 100_000)); touch(); // the same bytes, another time: git reads the file again
      await mk().refresh(proj(d), { force: true, auto: false }); touch(); await pih.adoptionCheck(PB, d, ["--templates"]); const ran = existsSync(mark);
      touch(); g(d, "status", "--porcelain"); check("a filter program the project's own git settings name never runs in a check (a plain git status there runs it)", !ran && existsSync(mark), { ran }); }
    { let auto = true; const pu = new ProjectUpdates({ state: join(base, "state"), backups: join(base, "backups"), pb: () => PB, auto: () => auto, retryMs: 500 }), d = fixture(AGES[0]), h = head(d), lk = join(d, "agent", ".update-backup", "update.lock");
      mkdirSync(join(lk, ".."), { recursive: true }); writeFileSync(lk, `pid=${process.pid} start=${Math.floor(Date.now() / 1000)} limit=30 owner=test\n`);
      const w = await pu.refresh(proj(d), { auto: true }); auto = false; rmSync(lk, { force: true });
      const t0 = Date.now(); while (pu.entry(d)?.state === "waiting" && Date.now() - t0 < 60_000) await Bun.sleep(50);
      const e = await pu.refresh(proj(d), { auto: false }), d2 = fixture(AGES[0]), h2 = head(d2); auto = true; const going = pu.refresh(proj(d2), { auto: true }); auto = false; const e2 = await going;
      check("automatic updating switched off while a project waits, or while its check runs: the next try and that check write nothing", w.state === "waiting" && e.state === "can-update" && head(d) === h && e2.state === "can-update" && head(d2) === h2, { w, e, e2 }); }
    { const d = fixture(AGES[0]), f = join(d, "CLAUDE.md"); writeFileSync(f, Buffer.from("# Caf\xe9\n", "latin1")); rmSync(join(d, "agent"), { recursive: true, force: true }); const s = await mk().setUp(d);
      const no = fixture(AGES[0]); rmSync(join(no, "agent"), { recursive: true, force: true }); writeFileSync(join(no, "CLAUDE.md"), "# Ours\n"); const sn = await mk().setUp(no), sy = await mk().setUp(fixture(AGES[0]));
      check("is it set up: a file APAD cannot read is said as the cause, never as \"set up already\"", !s.setUp && /saved in an older format, with characters that APAD cannot read.*then add the project again\.$/.test(s.why ?? "") && !sn.setUp && !sn.why && sy.setUp && !sy.why, { s, sn, sy }); }
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      const d = fixture(AGES[0]), pu = mk(), b = snap(d); await pu.refresh(proj(d), { auto: true }); const inAgent = pu.record(d).last!.files.some((f) => /^agent\/[^/]+$/.test(f.path));
      chmodSync(join(d, "agent"), 0o555); const u = await pu.undo(proj(d)), r = pu.record(d); chmodSync(join(d, "agent"), 0o755);
      const held = await pu.refresh(proj(d), { auto: true }), u2 = await pu.undo(proj(d)), a = snap(d);
      check("an Undo that may not write some files: an error naming them and the cause, not recorded as undone, not updated over; pressed again once it may, it puts back the rest", inAgent && "error" in u && u.fix === RULES_FIX && /could not put back agent\/.*not allowed to write .*press Undo again/.test(u.error) && !r.last?.undone && !r.pending && held.held && "ok" in u2 && !u2.left.length && !!pu.record(d).last?.undone && [...b.keys()].every((f) => a.get(f) === b.get(f)) && g(d, "status", "--porcelain").out === "", { u, held, u2, st: g(d, "status", "--porcelain").out });
      // another git program at the worst moment: a stand-in git that acts once, right before APAD's own step
      const real = Bun.which("git")!, bin = join(base, "bin"), path0 = process.env.PATH; mkdirSync(bin);
      writeFileSync(join(bin, "git"), `#!/bin/sh\ncase "$*" in *"$RACE_AT"*) if [ ! -e "$RACE_DONE" ]; then : > "$RACE_DONE"; (unset GIT_INDEX_FILE; cd "$RACE_DIR" && eval "$RACE_DO"); fi;; esac\nexec "${real}" "$@"\n`); chmodSync(join(bin, "git"), 0o755);
      const race = async (at: string, act: string) => { const d = fixture(AGES[0]); Object.assign(process.env, { PATH: `${bin}:${path0}`, RACE_AT: at, RACE_DIR: d, RACE_DO: act, RACE_DONE: join(base, `race-${n}`) }); const e = await mk().refresh(proj(d), { auto: true }); process.env.PATH = path0; return { d, e, ran: existsSync(process.env.RACE_DONE!) }; };
      const c = await race("apad: rules files update HEAD", `"${real}" commit -qm theirs`), st = g(c.d, "status", "--porcelain").out;
      check("a plain commit of the user's right before APAD's: it took the update in, and the index is not turned back to the old files (a staged revert)", c.ran && st === "" && g(c.d, "log", "-1", "--format=%s").out === "theirs" && !mk().record(c.d).pending && c.e.state === "up-to-date", { st, e: c.e });
      const t = await race("update-index --add --remove -z --stdin", "echo typed >> CLAUDE.md");
      check("a file the user changes while APAD commits: their words are in no commit of APAD's", t.ran && txt(join(t.d, "CLAUDE.md")).endsWith("typed\n") && !g(t.d, "log", "-p").out.includes("typed"), t.e);
      const sg = await race("commit-tree", `echo mine >> CLAUDE.md; "${real}" add CLAUDE.md`), sh = g(sg.d, "show", ":CLAUDE.md").out;
      check("a file the user stages right before APAD writes the index: their staged text stays, no other file is staged and nothing is committed", sg.ran && sh.endsWith("mine") && g(sg.d, "diff", "--cached", "--name-only").out === "CLAUDE.md" && g(sg.d, "rev-list", "--count", "HEAD").out === "1", { staged: g(sg.d, "diff", "--cached", "--name-only").out, e: sg.e });
      const mv = await race("apad: rules files update HEAD", `echo o > other; "${real}" add other; "${real}" commit -qm theirs --only other`), cached = g(mv.d, "diff", "--cached", "--name-only").out, end = await mk().refresh(proj(mv.d), { auto: true });
      check("a commit of the user's of another file right before APAD's: every index entry is given back, and the next check makes APAD's commit on top", mv.ran && cached === "" && end.state === "up-to-date" && g(mv.d, "log", "--format=%s").out.split("\n").slice(0, 2).join("|") === "chore: update the playbook rules files|theirs" && g(mv.d, "status", "--porcelain").out === "", { cached, end, log: g(mv.d, "log", "--format=%s").out });
      const mark = join(base, `late-filter-${n}`), inc = join(base, `late-include-${n}`);
      writeFileSync(inc, `[filter "x"]\n\tclean = touch '${mark}'; cat\n`);
      const late = await race("rev-parse -q --verify", `mkdir -p .git/info; echo '* filter=x' > .git/info/attributes; "${real}" config include.path '${inc}'`), quiet = !existsSync(mark);
      utimesSync(join(late.d, "CLAUDE.md"), new Date(), new Date(Date.now() - 100_000)); g(late.d, "status", "--porcelain");
      check("a program the project's git settings begin to name while an update runs is not started by the rest of it (a plain git status there runs it)", late.ran && quiet && existsSync(mark) && !!mk().record(late.d).last?.commit, { quiet, e: late.e });
    }
  }

  // ---- Save my change ----
  if (on(2)) {
    const pu = mk(), own = "my unsaved words\n";
    const dirty = (d: string) => { writeFileSync(join(d, "CLAUDE.md"), txt(join(d, "CLAUDE.md")) + own); writeFileSync(join(d, "a.txt"), "a\n"); writeFileSync(join(d, "b.txt"), "b\n"); };
    const base0 = (mod: (d: string) => void = () => {}) => { const d = fixture(AGES[0]); writeFileSync(join(d, "a.txt"), "0\n"); writeFileSync(join(d, "b.txt"), "0\n"); g(d, "add", "-A"); g(d, "commit", "-qm", "ab"); mod(d); dirty(d); return d; };
    const d = base0(); g(d, "add", "a.txt"); writeFileSync(join(d, "a.txt"), "a, more\n"); writeFileSync(join(d, "new.txt"), "new\n"); // staged, then changed again; b.txt only changed; new.txt untracked
    const h = head(d), st0 = g(d, "status", "--porcelain").out.split("\n").filter((l) => !/CLAUDE/.test(l)).join("\n"), ix = g(d, "ls-files", "-s", "--", "a.txt", "b.txt").out, b = read(join(d, "CLAUDE.md"))!;
    const w = await pu.refresh(proj(d), { auto: true }), s = await pu.save(proj(d), w.unsaved), log = g(d, "log", "--format=%s", `${h}..HEAD`).out.split("\n");
    check("Save my change: one commit of only the named file as it is on disk, then the update in its own commit at once; other staged, changed and new files stay exactly as they were",
      w.state === "waiting" && w.cause === "unsaved" && JSON.stringify(w.unsaved) === '["CLAUDE.md"]' && "ok" in s && s.entry.state === "up-to-date" && s.saved.branch === branch(d) && log.length === 2 && /^chore: save changes to CLAUDE\.md$/.test(log[1])
      && g(d, "show", "--name-only", "--format=", "HEAD~1").out === "CLAUDE.md" && Buffer.from(g(d, "show", "HEAD~1:CLAUDE.md").raw).equals(b)
      && g(d, "status", "--porcelain").out === st0 && g(d, "ls-files", "-s", "--", "a.txt", "b.txt").out === ix && txt(join(d, "a.txt")) === "a, more\n" && txt(join(d, "CLAUDE.md")).includes(own), { w, s, log, st: g(d, "status", "--porcelain").out, st0 });
    const d2 = base0(); g(d2, "add", "CLAUDE.md"); writeFileSync(join(d2, "CLAUDE.md"), txt(join(d2, "CLAUDE.md")) + "and more\n"); const s2 = await pu.save(proj(d2), ["CLAUDE.md"]);
    check("... a file partly staged is saved whole, as it is on disk", "ok" in s2 && g(d2, "show", "HEAD~1:CLAUDE.md").out.includes("and more") && !/CLAUDE/.test(g(d2, "status", "--porcelain").out), s2);
    const refused = async (name: string, d: string, re: RegExp, fix = false) => { const h = head(d), st = g(d, "status", "--porcelain").out, r = await pu.save(proj(d), ["CLAUDE.md"]);
      check(`Save my change ${name}: refused in plain words, nothing changed${fix ? ", and a session can solve it" : ""}`, "error" in r && re.test(r.error) && r.fix === (fix ? GIT_FIX : undefined) && !/fatal|HEAD|rebase-merge|update-project/.test(r.error) && head(d) === h && g(d, "status", "--porcelain").out === st, { r, st }); return r; };
    const twoSides = (d: string) => { const b0 = branch(d); g(d, "switch", "-q", "-c", "side"); writeFileSync(join(d, "x.txt"), "side\n"); g(d, "add", "x.txt"); g(d, "commit", "-qm", "side"); g(d, "switch", "-q", b0); writeFileSync(join(d, "x.txt"), "main\n"); g(d, "add", "x.txt"); g(d, "commit", "-qm", "main"); };
    await refused("during a merge", base0((d) => { twoSides(d); g(d, "merge", "side"); }), /: .* is half-way through putting two versions together\. Finish that, then save\.$/, true);
    await refused("during a rebase", base0((d) => { twoSides(d); g(d, "rebase", "side"); }), /is half-way through moving changes onto a newer version\. Finish that, then save\.$/, true);
    await refused("during a cherry-pick", base0((d) => { twoSides(d); g(d, "cherry-pick", "side"); }), /is half-way through taking over a change from another version\. Finish that, then save\.$/, true);
    await refused("on no branch", base0((d) => g(d, "switch", "-q", "--detach")), /: .* is showing an earlier state of the project\. A change saved now would not become part of the newest one\.$/, true);
    await refused("with a conflict from an older stash", base0((d) => { writeFileSync(join(d, "CLAUDE.md"), `${txt(join(d, "CLAUDE.md"))}one\n`); g(d, "stash", "-q"); writeFileSync(join(d, "CLAUDE.md"), `${txt(join(d, "CLAUDE.md"))}two\n`); g(d, "commit", "-qam", "two"); g(d, "stash", "pop"); }), /CLAUDE\.md still holds two versions of the same lines, from putting two versions together\.$/, true);
    const t = base0(); busyFor = t; await refused("while a session is in the middle of a turn", t, /a session in .* is in the middle of a turn/); busyFor = "";
    const i = base0(); process.env.GIT_CONFIG_GLOBAL = EMPTY; const ri = await refused("without a name and e-mail in git", i, /Check APAD \(Set name and e-mail…\), then save your change/) as any; process.env.GIT_CONFIG_GLOBAL = GCFG;
    check("Save my change refused for git's missing name and e-mail says so as its cause (the page offers the form)", ri.cause === "identity", ri);
    const c = base0(), hc = head(c), ch = await pu.save(proj(c), ["CLAUDE.md", "a.txt"]);
    check("Save my change with other files than the ones it waits for: shown again, nothing saved", "changed" in ch && ch.entry.unsaved.join() === "CLAUDE.md" && head(c) === hc, ch);
    const f = base0((d) => g(d, "switch", "-q", "-c", "feature/x")), mainAt = g(f, "rev-parse", "main").out, sf = await pu.save(proj(f), ["CLAUDE.md"]);
    check("... on another branch: saved there; main does not move", "ok" in sf && sf.saved.branch === "feature/x" && g(f, "rev-parse", "main").out === mainAt, sf);
    const k = fixture(AGES[0]); await pu.refresh(proj(k), { auto: true }); await pu.undo(proj(k)); dirty(k); const sk = await pu.save(proj(k), ["CLAUDE.md"]);
    check("... after an Undo: the change is saved, the update is not made again by itself", "ok" in sk && sk.entry.held && sk.entry.state === "can-update" && g(k, "log", "-1", "--format=%s").out === "chore: save changes to CLAUDE.md", sk);
    const r = fixture(AGES[0]); g(r, "remote", "add", "origin", "https://example.invalid/x.git"); await pu.refresh(proj(r), { auto: false }); const v = await pu.view(proj(r)), er = await pu.refresh(proj(r), { auto: true });
    const here = PB.split("\\").join("/");
    check("a project with a server copy: before and after, one sentence says which files name this computer's playbook folder; without one nothing is said", !!v.pathNote && v.pathNote.includes("CLAUDE.md") && v.pathNote.includes(`will name the folder of APAD's rules on this computer (${here})`) && !!er.last?.pathNote?.includes(here) && "ok" in s && s.entry.last?.pathNote === null, { v: v.pathNote, l: er.last?.pathNote });
  }

  // ---- automatic updating off; no git; the cache; two projects at once ----
  if (on(1)) {
    const pu = mk(), d = fixture(AGES[0]), b = snap(d), h = head(d);
    const e = await pu.refresh(proj(d), { auto: false });
    const s1 = snap(d);
    check("automatic updating off: nothing written, the update is offered", e.state === "can-update" && head(d) === h && [...b.keys()].every((f) => s1.get(f) === b.get(f)) && s1.size === b.size, e);
    const s0 = stats.spawns;
    const e2 = await pu.refresh(proj(d), { auto: false }), e3 = await pu.refresh(proj(d), { auto: false });
    const looked = stats.spawns - s0;
    writeFileSync(join(d, "agent", "STATUS.md"), txt(join(d, "agent", "STATUS.md")) + "x\n");
    await pu.refresh(proj(d), { auto: false });
    const after = stats.spawns - s0;
    await pu.refresh(proj(d), { auto: false, force: true });
    check("the cache: nothing changed = no process started; a changed file or Check again = one check", looked === 0 && after === 1 && stats.spawns - s0 === 2 && e2.state === e3.state, { looked, after, total: stats.spawns - s0 });
    const nd = fixture(AGES[0], false), nb = snap(nd);
    const ne = await pu.refresh(proj(nd), { auto: true });
    const nu = await pu.undo(proj(nd)), na = snap(nd);
    check("no version history: updated by itself (no commit) and undone", ne.state === "up-to-date" && ne.last?.commit === null && "ok" in nu && [...nb.keys()].every((f) => na.get(f) === nb.get(f)), { ne, nu });
    const [x, y] = [fixture(AGES[0]), fixture(AGES[AGES.length - 1])];
    const [ex, ey] = await Promise.all([pu.refresh(proj(x), { auto: true }), pu.refresh(proj(y), { auto: true })]);
    check("two projects at once: both updated, each in its own commit", ex.state === "up-to-date" && ey.state === "up-to-date" && !!ex.last?.commit && !!ey.last?.commit && g(x, "status", "--porcelain").out === "" && g(y, "status", "--porcelain").out === "", { ex, ey });
    const nop = mk(); process.env.APAD_TEST_NO_PYTHON = "1";
    const ep = await nop.refresh(proj(fixture(AGES[0])), { auto: true }); delete process.env.APAD_TEST_NO_PYTHON;
    check("no Python: a plain state that names Python and Check APAD, nothing written", ep.state === "error" && /needs Python 3/.test(ep.sentence ?? "") && plain(ep), ep);
    const ns = join(base, "p", "never-set-up"); mkdirSync(ns, { recursive: true }); writeFileSync(join(ns, "main.c"), "int main(){}\n");
    const ns2 = join(base, "p", "own-claude"); mkdirSync(ns2, { recursive: true }); writeFileSync(join(ns2, "CLAUDE.md"), "# mine\nBuild with make.\n");
    const [en, en2] = [await pu.refresh(proj(ns), { auto: true }), await pu.refresh(proj(ns2), { auto: true })];
    check("a folder never set up: not listed, nothing written (first adoption is the integration's)", en.state === "not-set-up" && en2.state === "not-set-up" && !pu.list().some((e) => e.path === ns || e.path === ns2) && txt(join(ns2, "CLAUDE.md")) === "# mine\nBuild with make.\n", { en, en2 });
  }

  // ---- friction 10: an update uses the playbook the project points at; foreign playbook code is never run ----
  if (on(1)) {
    const pu = mk();
    const other = join(base, "other-apad"); mkdirSync(join(other, "server"), { recursive: true }); writeFileSync(join(other, "server", "main.ts"), "\n"); writeFileSync(join(other, "PROGRAM.files"), "\n");
    cpSync(PB, join(other, "agentic-pipeline-playbook"), { recursive: true, filter: (s) => !/[\\/](\.git|tests)$/.test(s) });
    const opb = join(other, "agentic-pipeline-playbook").split("\\").join("/");
    const d = fixture(AGES[AGES.length - 1]);
    const f = join(d, "CLAUDE.md"); writeFileSync(f, txt(f).split(PB.split("\\").join("/")).join(opb).replace(/^(# CLAUDE\.md\n)?/, (m) => m + (/Playbook \(defaults\)/.test(txt(f)) ? "" : `Playbook (defaults): ${opb} — core rules: @${opb}/CORE.md (not loaded? read it at session start): they route to every other rule file.\n`)));
    g(d, "commit", "-qam", "other apad");
    const e = await pu.refresh(proj(d), { auto: true });
    check("friction 10: a project using another APAD folder's playbook is updated with that playbook and keeps pointing at it", e.state === "up-to-date" && e.playbook === realpathSync(opb) && txt(f).includes(`Playbook (defaults): ${opb}`) && !txt(f).includes(`Playbook (defaults): ${PB.split("\\").join("/")}`), { e, cm: txt(f) });
    const evil = join(base, "evil-pb"); mkdirSync(join(evil, "patterns"), { recursive: true }); mkdirSync(join(evil, "bin")); writeFileSync(join(evil, "CORE.md"), "# c\n");
    const marker = join(base, "evil-ran");
    writeFileSync(join(evil, "bin", "update-project"), `open(${JSON.stringify(marker)}, "w").write("ran")\n`);
    const d2 = fixture(AGES[0]); writeFileSync(join(d2, "CLAUDE.md"), `# x\nPlaybook (defaults): ${evil.split("\\").join("/")} — core rules\n`); g(d2, "commit", "-qam", "evil");
    const e2 = await pu.refresh(proj(d2), { auto: true });
    check("a playbook that is neither this APAD's nor another APAD folder's: its tool is never run; a plain sentence names the switch", e2.state === "other-playbook" && !existsSync(marker) && /switch it to this APAD's rules/.test(e2.sentence ?? ""), e2);
  }

  // ---- friction 1-5: the integration on a folder already set up hands over: no branch, no worktree, no full adoption ----
  if (on(1)) {
    const pu = mk(), d = fixture(AGES[AGES.length - 1]);
    const f = join(d, "CLAUDE.md"), t = txt(f), i = t.indexOf("Playbook state: ");
    writeFileSync(f, t.slice(0, i) + "Playbook state: EDITED — " + t.slice(i + 16)); g(d, "commit", "-qam", "edited");
    const br = branch(d), state = join(base, "int-state"); mkdirSync(state, { recursive: true });
    const rec: pih.Rec = { id: "0123456789abcdef", createdAt: new Date().toISOString(), source: "local", untrusted: false, dir: d, workDir: d, name: basename(d), state: "preparing", steps: {} };
    pih.saveRec(state, rec);
    let said = ""; const r = await pih.prepare(state, rec.id, PB, { say: (s) => { said += s; }, updates: pu });
    const wt = readdirSync(join(base, "p")).filter((x) => x.includes("adopt-playbook"));
    check("friction 1-4: a set-up folder given to the integration keeps its branch (no adopt-playbook branch, no worktree), its edited line stays, the rest is updated in one commit",
      r?.state === "ready" && branch(d) === br && g(d, "rev-parse", "-q", "--verify", `refs/heads/${pih.ADOPT_BRANCH}`).code !== 0 && !wt.length && txt(f).includes("EDITED —") && g(d, "status", "--porcelain").out === "", { r, said, wt });
    check("friction 5: it is judged by what an update fixes (--templates), and no helper session is suggested", /--templates|adoption-check: (OK|TODO)/.test(r?.steps.check?.line ?? "") && !/Start the integration helper/.test(said) && !/A1 |A2 /.test(r?.steps.check?.line ?? ""), r?.steps.check);
    const s = await pih.stampAdopt(PB, d, true, pu);
    check("stampAdopt on a set-up folder: handed to the rules update (no second block merge), the edited line kept", s.ok && txt(f).includes("EDITED —") && /Already set up/.test(s.note), s);
    // another process (the server's scan) is updating the folder: the step waits for its end
    const w = fixture(AGES[0]), lk = join(w, "agent", ".update-backup", "update.lock"), line = `pid=${process.pid} start=${Math.floor(Date.now() / 1000)}\n`;
    mkdirSync(join(lk, ".."), { recursive: true }); writeFileSync(join(lk, "..", ".gitignore"), "*\n"); writeFileSync(lk, line);
    const free = setTimeout(() => rmSync(lk, { force: true }), 2500), sw = await pih.stampAdopt(PB, w, true, pu); clearTimeout(free);
    check("stampAdopt while another update of the folder runs: waits for its end, then reports the finished state", sw.ok && sw.committed && /APAD updated \d+ of its rules files/.test(sw.note), sw);
    const [a, b] = ["sa", "sb"].map((x) => { const p = fixture(AGES[0]); writeFileSync(join(p, "CLAUDE.md"), txt(join(p, "CLAUDE.md")) + "my line\n"); return p; });
    const ts = stamp(PB, a, false, true);
    check("the TypeScript stamp in adopt mode follows the new contract: a set-up project goes to bin/update-project, which keeps the user's lines", ts.ok && /already set up with the playbook: bin\/update-project updates it/.test(ts.out) && txt(join(a, "CLAUDE.md")).includes("my line\n") && !!b, ts.out);
  }

  // ---- the server: a scan at start updates by itself; the routes; opening a project; the repoint notice ----
  if (on(3)) {
    const root = join(base, "srv-projects"), home = join(base, "srv-home"); mkdirSync(root, { recursive: true }); mkdirSync(home, { recursive: true });
    const mv = (d: string, name: string) => { const t = join(root, name); renameSync(d, t); return t; };
    const A = mv(fixture(AGES[0]), "alpha");
    const B = mv(fixture(AGES[AGES.length - 1]), "beta");
    { await mk().refresh(proj(B), { auto: true }); const f = join(B, "CLAUDE.md"), t = txt(f), i = t.indexOf("Playbook state: "); writeFileSync(f, t.slice(0, i) + "Playbook state: MINE — " + t.slice(i + 16)); g(B, "commit", "-qam", "mine"); }
    const D = mv(fixture(AGES[0]), "delta"); // waits (uncommitted work) with a stale pointer in CLAUDE.md and one in agent/TOOLS.md
    writeFileSync(join(D, "CLAUDE.md"), txt(join(D, "CLAUDE.md")).replace(/^(.*\n)/, "$1Playbook (defaults): /gone/agentic-pipeline-playbook — core rules\n")); writeFileSync(join(D, "agent", "TOOLS.md"), "# TOOLS\n- see `/gone/agentic-pipeline-playbook/bin/lock`\n");
    g(D, "add", "-A"); g(D, "commit", "-qm", "stale"); writeFileSync(join(D, "CLAUDE.md"), txt(join(D, "CLAUDE.md")) + "not committed\n");
    const port = testPort(), conf = join(base, "srv.md"), st = join(base, "srv-state"), prog = join(base, "claude.ts"), argv = join(base, "claude-argv.json"), TOK = "fake-pu-test-token-0123456789";
    writeFileSync(conf, `## Portal\n- port: ${port}\n- access_token: ${TOK}\n## Projects\n- root: ${root}\n- new_projects_root: ${root}\n## Claude\n- command: "${process.execPath}" "${prog}"\n## Playbook\n- playbook_sync: notify\n`);
    writeFileSync(prog, `${NO_AGENTS}require("node:fs").writeFileSync(${J(argv)}, J(process.argv.slice(2)));\nsetInterval(() => {}, 1000);\n`.replace("J(process", "JSON.stringify(process"));
    const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_HUD_AUTO: "off", APAD_NATIVE_USAGE: "off", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_CONFIG_POLL_MS: "300", APAD_TEST_WRITE_TRACE: "", ...(HAVE_SUB ? {} : { APAD_PLAYBOOK_DIR: PB }) };
    if (HAVE_SUB) delete env.APAD_PLAYBOOK_DIR;
    let log = ""; const srv = (await startTestServer({ config: conf, state: st, env, onLog: (t) => { log += t; } })).proc;
    const api = async (path: string, method = "GET", b?: unknown) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: `Bearer ${TOK}`, "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) }); let j: any = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
    const until = (f: () => Promise<boolean>, ms: number) => waitFor(async () => { try { return await f(); } catch { return false; } }, ms);
    const of = (l: any, d: string) => (l?.j?.projects ?? []).find((e: any) => samePathish(e.path, d));
    const samePathish = (a: string, b: string) => resolve(a).toLowerCase() === resolve(realpathSync(b)).toLowerCase();
    try {
      const t1 = Date.now(), up = await until(async () => { const x = await api("/api/project-update"); return of(x, A)?.state === "up-to-date" && !!of(x, B) && !!of(x, D) && !!(await api("/api/playbook")).j?.at; }, 150_000), upMs = Date.now() - t1; // ends as soon as it is so; the limit is for a hang (a slow hosted machine took over a minute)
      const l = await api("/api/project-update");
      check("server: at start the scan updates a project by itself; the list gives state, sentence, counts, last update", up && l.j.auto === true && !!of(l, A)?.last?.commit && of(l, B)?.state === "needs-you" && of(l, D)?.state === "waiting" && !l.j.projects.some((e: any) => e.state === "not-set-up"), { up, upMs, auto: l.j.auto, commit: !!of(l, A)?.last?.commit, states: l.j.projects.map((e: any) => [e.name, e.state, e.sentence]), log: log.slice(-800) });
      { const at = async (d: string) => (await api("/api/projects")).j.projects.find((x: any) => samePathish(x.path, d))?.guard, was = [await at(A), await at(D)], post = (b: unknown) => api("/api/projects/guard", "POST", b), ok = await post({ path: A }), bad = [await post({}), await post({ path: base }), await post(null)];
        check("server: the list of projects says of each whether it has the checks of risky steps, also of one whose update waits for the user; the press answers with it, and refuses another folder and a wrong value with a reason", was.every((x) => x?.state === "on" && x.why === null && x.press === null) && ok.status === 200 && ok.j.guard.state === "on" && J(bad.map((x) => x.status)) === "[400,403,400]" && bad.every((x) => !!x.j.error), { was, ok, bad }); }
      const pbs = await api("/api/playbook");
      const st2 = (pbs.j.stale ?? []).filter((x: any) => x.project === "delta");
      check("server: the playbook line of CLAUDE.md is the rules update's to fix (not in the repoint notice); a stale path elsewhere stays there", txt(join(D, "CLAUDE.md")).includes("Playbook (defaults): /gone/") && st2.length >= 1 && st2.every((x: any) => x.file !== "CLAUDE.md") && st2.some((x: any) => x.file === "agent/TOOLS.md"), { stale: pbs.j.stale, st: pbs.status });
      const pl = await api(`/api/project-update/plan?path=${encodeURIComponent(B)}`);
      const ch = pl.j?.groups?.choice?.[0];
      check("server: GET plan groups the items (will change / kept / needs your choice) with reason, loses and both texts", pl.status === 200 && !!ch && !!ch.loses && /MINE/.test(ch.yours) && Array.isArray(pl.j.groups.change) && Array.isArray(pl.j.groups.kept), pl.j);
      const c409 = await api("/api/project-update/apply", "POST", { path: B, hash: "aaaaaaaaaaaaaaaa", take: [] });
      check("server: apply with a plan that changed → 409, changed, shown again (the new plan in the answer)", c409.status === 409 && c409.j.changed === true && /shown again/.test(c409.j.error) && !!c409.j.plan?.groups, c409.j);
      const ok = await api("/api/project-update/apply", "POST", { path: B, hash: pl.j.entry.hash, take: [ch.id] });
      check("server: apply with the plan's hash and a choice taken → the new line, up to date", ok.status === 200 && ok.j.project.state === "up-to-date" && !txt(join(B, "CLAUDE.md")).includes("MINE"), ok.j);
      const fc = await api(`/api/project-update/file?path=${encodeURIComponent(B)}&file=CLAUDE.md`);
      check("server: what changed in one file of the last update (before/after)", fc.status === 200 && /MINE/.test(fc.j.before) && !/MINE/.test(fc.j.after), fc.j);
      const shown = of(await api("/api/project-update"), A)?.last, hA = head(A), u409 = await api("/api/project-update/undo", "POST", { path: A, at: new Date(Date.parse(shown.at) - 1).toISOString() }), u400 = await api("/api/project-update/undo", "POST", { path: A, at: 5 });
      check("server: undo of another update than the last → 409 with a plain sentence; a malformed time → 400; nothing changed", u409.status === 409 && /updated again since this was shown/.test(u409.j.error) && u400.status === 400 && head(A) === hA, [u409, u400]);
      check("server: the list tells which updates can be undone and from when (last: at, files, undone)", Date.now() - Date.parse(shown.at) < 7 * 86400e3 && shown.files.length > 0 && !shown.undone, shown);
      const un = await api("/api/project-update/undo", "POST", { path: A, at: shown.at });
      const after = of(await api("/api/project-update"), A);
      check("server: undo of the update shown puts the files back (one new commit) and APAD does not redo it by itself", un.status === 200 && un.j.restored.length > 0 && after?.held === true && after?.state === "can-update", { un: un.j, after });
      const cn = await api("/api/project-update/check", "POST", { path: A });
      check("server: Check again answers with the project's state (still held after the undo)", cn.status === 200 && cn.j.project.state === "can-update" && cn.j.project.held, cn.j);
      const bads = [await api("/api/project-update/apply", "POST", { path: B, hash: "x" }), await api("/api/project-update/apply", "POST", { path: B, hash: pl.j.entry.hash, take: "all" }),
        await api("/api/project-update/check", "POST", { path: join(base, "nowhere") }), await api("/api/project-update/auto", "POST", { on: "yes" }), await api("/api/project-update/plan")];
      check("server: malformed input is refused with a plain reason (hash, take, a path outside the project folders, on, a missing path)", bads.map((b) => b.status).join() === "400,400,403,400,400" && bads.every((b) => typeof b.j?.error === "string"), bads.map((b) => [b.status, b.j]));
      writeFileSync(join(B, "CLAUDE.md"), txt(join(B, "CLAUDE.md")).replace("Playbook state: ", "Playbook state: UNSAVED — ")); const wb = await api("/api/project-update/check", "POST", { path: B });
      const sv0 = await api("/api/project-update/save", "POST", { path: B, files: ["agent/STATUS.md"] }), svBad = await api("/api/project-update/save", "POST", { path: B, files: "CLAUDE.md" }), sv = await api("/api/project-update/save", "POST", { path: B, files: wb.j.project.unsaved });
      check("server: Save my change saves the files the state names (unsaved) and answers with the project; other files → 409 changed; a malformed list → 400", wb.j.project.cause === "unsaved" && sv0.status === 409 && sv0.j.changed === true && !!sv0.j.project && svBad.status === 400 && sv.status === 200 && sv.j.saved.files.join() === "CLAUDE.md" && sv.j.project.state === "needs-you" && g(B, "status", "--porcelain").out === "", { wb: wb.j, sv0: sv0.j, svBad: svBad.j, sv: sv.j });
      const off = await api("/api/project-update/auto", "POST", { on: false });
      const E = mv(fixture(AGES[0]), "epsilon"), hE = head(E);
      await api("/api/sessions", "POST", { path: E });
      const offState = of(await api("/api/project-update"), E);
      check("server: automatic updating off (saved in the settings): opening a project checks it and writes nothing", off.status === 200 && off.j.auto === false && /- update_rules: no/.test(txt(conf)) && offState?.state === "can-update" && head(E) === hE, { off: off.j, offState });
      await api("/api/project-update/auto", "POST", { on: true });
      const F = mv(fixture(AGES[0]), "phi");
      await api("/api/sessions", "POST", { path: F });
      const opened = of(await api("/api/project-update"), F); // the session start waits for it (up to 15 s): a slow machine may still be updating
      const settled = await until(async () => of(await api("/api/project-update"), F)?.state === "up-to-date", 60_000);
      check("server: opening a project brings its rules files up to date (before the session starts, when that takes under 15 s)", ["up-to-date", "updating"].includes(opened?.state) && settled && !!of(await api("/api/project-update"), F)?.last?.commit, { opened, now: of(await api("/api/project-update"), F) });
      { // Fix it for a file of the rules, from the press to the end of the session's turn
        const R = mv(fixture(AGES[0]), "rho"), f = join(R, "CLAUDE.md"), press = () => api("/api/fix", "POST", { kind: RULES_FIX, project: R }), first = await api("/api/project-update/check", "POST", { path: R }), told: any[] = [], ev = new WebSocket(`ws://127.0.0.1:${port}/ws/events?token=${TOK}`); ev.onmessage = (m) => { const x = JSON.parse(String(m.data)); if (x.type === "project-update" && x.project.name === "rho") told.push(x.project); }; await until(async () => ev.readyState === WebSocket.OPEN, 20_000);
        const asked = async () => { rmSync(argv, { force: true }); const p = await press(); await until(async () => !!read(argv)?.length, 20_000); return { p, say: String(JSON.parse(txt(argv) || "[]")[0]), id: p.j.session?.id }; };
        const over = async (id: string, state: string) => { told.length = 0; mkdirSync(join(st, "usage"), { recursive: true }); writeFileSync(join(st, "usage", `${id}.done`), `${Date.now()}\n`); const ok = await until(async () => told.at(-1)?.state === state, 60_000), last = told.at(-1); await api(`/api/sessions/${id}/kill`, "POST", {}); await until(async () => !(await api("/api/sessions")).j.sessions.some((s: any) => s.id === id && s.running), 20_000); return ok && !last.fix && !last.wrong; };
        const none = await press(), old = txt(f); writeFileSync(f, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(old, "utf16le")])); const bad = await api("/api/project-update/check", "POST", { path: R }), one = await asked(); writeFileSync(f, old); const gone = await over(one.id, "up-to-date"), after = await press();
        check("server: a rules file in UTF-16: its state carries the kind; the session is told the file, to copy it first and to compare the way back; turned into UTF-8, the failure goes at the end of its turn without Check again, and a press says solved", first.j.project.state === "up-to-date" && none.j.solved === true && bad.j.project.fix === RULES_FIX && one.p.status === 201 && one.p.j.session.label === "Fix: rules file cannot be read" && /PROBLEM: 'CLAUDE\.md' is not saved as UTF-8.*FIRST copy it byte for byte.*change no word.*it must be the same as the copy, byte for byte/.test(one.say) && gone && after.status === 409 && after.j.solved === true, [first.j, none.j, bad.j, one, gone, after.j]);
        if (process.platform !== "win32" && process.getuid?.() !== 0) {
          const dir = join(R, "agent", "ideas"); rmSync(join(dir, "BACKLOG.md")); g(R, "commit", "-qam", "no backlog"); chmodSync(dir, 0o555); const shut = await api("/api/project-update/check", "POST", { path: R }), w = await asked(); chmodSync(dir, 0o755); const free = await over(w.id, "up-to-date"), end = await press();
          check("server: a folder APAD may not write: the session is told the file and this system's rights, gives only my own user something back, and only explains what takes an administrator; put right, APAD makes the update itself at the turn's end", shut.j.project.fix === RULES_FIX && /PROBLEM: 'agent\/ideas\/BACKLOG\.md' cannot be written by APAD.*This computer runs (Linux|macOS): .*\(ls -l\).*use no administrator rights, and explain/.test(w.say) && free && existsSync(join(dir, "BACKLOG.md")) && end.j.solved === true, [shut.j, w, free, end.j]); }
        ev.close(); }
      const ia = await api("/api/integrate", "POST", { source: "local", path: B });
      check("server: the integration (first adoption) refuses a project set up already, saying its rules files are kept current", ia.status === 409 && ia.j.setUp === true && /already set up/.test(ia.j.error), ia.j);
      const G = join(root, "gamma"); mkdirSync(G); writeFileSync(join(G, "CLAUDE.md"), "# Ours\n"); g(G, "init", "-q"); g(G, "add", "-A"); g(G, "commit", "-qm", "ours");
      const two = await Promise.all([1, 2].map(() => api("/api/integrate", "POST", { source: "local", path: G })));
      check("server: a project added twice at once is prepared once; the second request is told so", two.map((x) => x.status).sort().join() === "201,409" && two.some((x) => /being prepared already/.test(x.j.error ?? "")), two.map((x) => [x.status, x.j.error]));
      await until(async () => (await api("/api/integrations")).j.integrations.every((x: any) => x.state !== "preparing"), 60_000);
    } finally {
      await until(async () => !(await api("/api/project-update")).j.projects.some((e: any) => e.state === "updating"), 60_000); // never stopped in the middle of an update
      try { srv.kill(); } catch {} await srv.exited;
    }
    // the server killed the moment an update begins, then started again: every project ends updated in one commit
    const root2 = join(base, "srv-kill"), conf2 = join(base, "srv-kill.md"), st3 = join(base, "srv-kill-state", "state"), port2 = testPort(); mkdirSync(root2, { recursive: true });
    writeFileSync(conf2, txt(conf).split(root).join(root2).replace(/- port: \d+/, `- port: ${port2}`));
    const ps = [...AGES, ...AGES].slice(0, 4).map((a, i) => { const d = fixture(a), t = join(root2, `k${i}`); renameSync(d, t); return { d: t, h: head(t) }; });
    // the process at once, not its address: the first one is killed the moment its update begins
    const boot = () => { let pr!: Bun.Subprocess; void startTestServer({ config: conf2, state: st3, env, mayEnd: true, onProc: (x) => { pr = x; } }).catch(() => null); return pr; };
    const one = boot(); await until(async () => ps.some(({ d }) => existsSync(join(d, "agent", ".update-backup"))), 60_000); one.kill("SIGKILL"); await one.exited;
    const mid = ps.map(({ d }) => g(d, "status", "--porcelain").out.split("\n").length), two = boot(); let seen: string[] = [];
    const list = async () => ((await (await fetch(`http://127.0.0.1:${port2}/api/project-update`, { headers: { authorization: `Bearer ${TOK}` } })).json()) as any).projects as Entry[];
    const all = await until(async () => { const l = await list(); seen.push(...l.filter((e) => e.unsaved.length).map((e) => `${e.name}: ${e.sentence}`)); return l.length === ps.length && l.every((e) => ["up-to-date", "needs-you"].includes(e.state)); }, 120_000);
    // the server's other work in a project (the role agents and their line in git's exclude file) ends before it is stopped
    const left = () => ps.map(({ d }) => g(d, "status", "--porcelain", "--untracked-files=all").out).filter(Boolean);
    await until(async () => !left().length, 30_000); const open = left();
    two.kill(); await two.exited;
    check("server: killed the moment an update begins and started again: each project ends with exactly one update commit and a clean tree, and none was said to have unsaved changes", all && !seen.length && ps.every(({ d, h }) => g(d, "rev-parse", "HEAD~1").out === h && g(d, "status", "--porcelain").out === ""), { all, seen: seen.slice(0, 2), mid, open, log: ps.map(({ d }) => [g(d, "log", "--oneline").out, g(d, "status", "--porcelain").out]) });
  }
} catch (e) { if (e !== "done") check("the test ran to its end", false, (e as Error)?.stack ?? String(e)); }
finally { rmSync(base, { recursive: true, force: true }); }
const bad = results.filter((x) => !x).length;
console.log(`project-update: ${bad ? `FAIL — ${bad} of ${results.length}` : `OK — ${results.length} checks`}`);
process.exit(bad ? 1 : 0);
