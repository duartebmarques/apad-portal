// bun tools/project-update-test.ts [-v] — D124 rules files kept current (selftest phase `project-update`, both systems,
// headless, no network, no model): server/projectupdate.ts around the playbook's bin/update-project on projects set
// up by older playbooks (the playbook's own tests/fixtures/ages through the submodule; a checkout without it uses
// projects made here), with backups, the path-limited commit, choices, Undo, the waits and the change-key cache.
// Temp folders only. Needs Python 3 (without it: the plain no-Python state is checked, the rest is a FAIL).
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { ProjectUpdates, stats, type Entry } from "../server/projectupdate";
import * as pih from "../server/integrate";
import { stamp } from "../server/playbook";
import { pythonArgv, quietNetSelf } from "../server/os";
import { testPort } from "./test-port";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself (its server part listens)
process.env.APAD_TEST = "1";

const APAD_DIR = resolve(import.meta.dir, "..");
const REAL_PB = join(APAD_DIR, "agentic-pipeline-playbook");
const HAVE_SUB = existsSync(join(REAL_PB, "bin", "update-project")) && existsSync(join(REAL_PB, "tests", "fixtures", "ages"));
const PB = HAVE_SUB ? REAL_PB : join(APAD_DIR, "server", "fixtures", "playbook");
const verbose = process.argv.includes("-v");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail: unknown = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} project-update: ${name}${!ok || verbose ? ` — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 1200)}` : ""}`); };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-pu-")));
const GCFG = join(base, "gitconfig"), EMPTY = join(base, "gitconfig-empty");
writeFileSync(GCFG, "[init]\n\tdefaultBranch = main\n[user]\n\tname = t\n\temail = t@example.invalid\n[core]\n\tautocrlf = false\n"); writeFileSync(EMPTY, "[init]\n\tdefaultBranch = main\n");
for (const k of ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete process.env[k];
Object.assign(process.env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: GCFG });
const g = (dir: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", dir, ...a], { stdout: "pipe", stderr: "pipe", env: { ...process.env } }); return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString() }; };
const read = (f: string) => { try { return readFileSync(f); } catch { return null; } };
const txt = (f: string) => read(f)?.toString("utf8") ?? "";
const files = (d: string): string[] => (readdirSync(d, { recursive: true }) as string[]).map((f) => String(f).split("\\").join("/")).filter((f) => !f.startsWith(".git/") && f !== ".git" && !f.startsWith("agent/.update-backup") && statSync(join(d, f)).isFile()).sort();
const snap = (d: string) => new Map(files(d).map((f) => [f, read(join(d, f))!.toString("base64")]));
const py = pythonArgv();
const today = new Date().toISOString().slice(0, 10);

let n = 0;
/** A project made from an age fixture (its {{PLAYBOOK}} = this playbook), committed. */
function age(name: string, gitRepo = true): string {
  const d = join(base, "p", `${name}-${++n}`); mkdirSync(d, { recursive: true });
  const src = join(PB, "tests", "fixtures", "ages", name);
  for (const f of files(src)) { const q = join(d, f); mkdirSync(join(q, ".."), { recursive: true }); writeFileSync(q, txt(join(src, f)).split("{{PLAYBOOK}}").join(PB.split("\\").join("/")).split("{{TODAY}}").join(today)); }
  if (gitRepo) { g(d, "init", "-q"); g(d, "add", "-A"); g(d, "commit", "-qm", "state"); }
  return d;
}
/** A project made here (no submodule): the retired stamp lines of the first layout and a stale pointer, committed. */
function handmade(gitRepo = true): string {
  const d = join(base, "p", `hand-${++n}`); mkdirSync(join(d, "agent"), { recursive: true });
  writeFileSync(join(d, "CLAUDE.md"), "# CLAUDE.md\nBuild: `make`.\nSession start: read `agent/STATUS.md`, `agent/README.md`, `agent/TOOLS.md`, open `agent/tasks/*.md`.\nOur rule: be nice.\n");
  writeFileSync(join(d, "agent", "STATUS.md"), "# STATUS\nWorking on the parser.\n");
  if (gitRepo) { g(d, "init", "-q"); g(d, "add", "-A"); g(d, "commit", "-qm", "state"); }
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
const lockSeen = (d: string) => { const f = join(d, "agent", ".update-backup", "update.lock"), t = txt(f), pid = Number(t.match(/pid=(\d+)/)?.[1]), start = Number(t.match(/start=(\d+)/)?.[1]);
  let alive: boolean | null = null; if (pid) { try { process.kill(pid, 0); alive = true; } catch (e) { alive = (e as any)?.code === "EPERM"; } }
  return t ? { line: t.trim(), ageS: start ? Math.round(Date.now() / 1000 - start) : null, alive } : "no lock file"; };
/** No sentence the page shows carries raw tool or git text. */
const plain = (e: Entry) => !/update-project:|fatal:|error:|Traceback|\bexit \d/.test(`${e.sentence ?? ""} ${e.consequence ?? ""}`);

try {
  if (!py) {
    process.env.APAD_TEST_NO_PYTHON = "1";
    const e = await mk().refresh(proj(fixture(AGES[0])), { auto: true });
    check("no Python on this computer: a plain state that names Python and Health, nothing written", e.state === "error" && /needs Python 3/.test(e.sentence ?? "") && plain(e), e);
    check("Python 3 is needed for the rest of this test", false, "not found");
    throw "done";
  }
  // a development checkout or a hosted run must compare the four ages byte for byte: their absence is a failure there;
  // only a plain copy of APAD (no .git, no playbook) falls back to projects made by this test
  const devCheckout = existsSync(join(APAD_DIR, ".git"));
  check(`the four ages of the playbook's tests/fixtures/ages are compared (${HAVE_SUB ? "submodule present" : devCheckout ? "MISSING: check the playbook submodule out (git submodule update --init)" : "a plain copy without the playbook: projects made by this test"})`, HAVE_SUB || !devCheckout);

  // ---- 1. each age: brought up to date by itself, nothing of the user's changed ----
  for (const a of AGES) {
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
    check(`${a}: before the update the state says what not updating costs (${e0.state})`, ["can-update", "needs-you"].includes(e0.state) && e0.counts.change > 0 && plain(e0), e0);
    const onlyChoices = e.state === "needs-you" && plan.groups.choice.length > 0 && plan.groups.choice.every((i) => i.action === "choice");
    check(`${a}: updated by itself (${e.state}${onlyChoices ? ": only its edited lines wait for a choice" : ""}); every other file and every own line of CLAUDE.md unchanged; the files kept as written are byte for byte the same`,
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
  {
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
    writeFileSync(f, mine.replace("MY OWN WORDS", "OTHER WORDS")); g(d, "commit", "-qam", "other words");
    const e2 = await pu.refresh(proj(d), { auto: true });
    const take = await pu.apply(proj(d), e2.hash!, ["CLAUDE.md#playbook-state"]);
    check("the same line changed again is asked again; taking the new text writes it, in one commit, recorded as chosen",
      e2.state === "needs-you" && "ok" in take && take.entry.state === "up-to-date" && !txt(f).includes("OTHER WORDS") && take.entry.last?.how === "chosen" && g(d, "status", "--porcelain").out === "" && g(d, "log", "-1", "--format=%s").out === "chore: update the playbook rules files", take);
    const lf2 = pu.record(d).last!;
    check("the record of an update counts what was written (one line, one of them the user's choice) and names the branch of its commit", lf2.files.length === 1 && lf2.files[0].changes === 1 && lf2.files[0].taken === 1 && lf2.branch === branch(d), lf2);
    { const bad = fixture(AGES[0]); writeFileSync(join(bad, "CLAUDE.md"), Buffer.from([0x23, 0xff, 0xfe, 0x0a])); g(bad, "commit", "-qam", "not text");
      const eb = await pu.refresh(proj(bad), { auto: true }); rmSync(bad, { recursive: true, force: true }); const eg = await pu.refresh(proj(bad), { auto: true });
      check("a failed check names its cause in plain words: a file that is not text, then a folder that is gone", eb.state === "error" && /its CLAUDE\.md is not saved as plain text/.test(eb.sentence ?? "") && eg.state === "error" && /its folder is gone/.test(eg.sentence ?? "") && plain(eb) && plain(eg), { eb, eg }); }
    const fc = pu.fileChange(d, "CLAUDE.md");
    check("what changed: before and after of the file, from the backup", !!fc && fc.before?.includes("OTHER WORDS") === true && fc.after?.includes("OTHER WORDS") === false && !fc.changedSince, fc);
  }

  // ---- 4. undo; 5. undo after a later edit ----
  {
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
    const lf = pu.record(d2).last!.files.find((f) => f.path === "CLAUDE.md")!;
    writeFileSync(join(d2, "CLAUDE.md"), txt(join(d2, "CLAUDE.md")) + "My later line.\n"); g(d2, "commit", "-qam", "later");
    const u2 = await pu.undo(proj(d2));
    check("undo after a later edit of one file: that file stays as the user has it and is named; the others are put back",
      "ok" in u2 && u2.left.includes("CLAUDE.md") && txt(join(d2, "CLAUDE.md")).includes("My later line.") && u2.restored.length > 0 && !!lf, u2);
  }

  // ---- the waits: 6. uncommitted, 7. staged, 8. merge, identity, a turn, the lock ----
  {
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
    await wait(d6, () => writeFileSync(join(d6, "CLAUDE.md"), txt(join(d6, "CLAUDE.md")) + "uncommitted\n"), /CLAUDE\.md in \S+ has changes that are not saved to the project's history yet\. APAD updates this project by itself once they are\. Nothing to do here\./, "a file with uncommitted changes: waiting, in one sentence; nothing written, no commit");
    g(d6, "commit", "-qam", "now committed");
    const e6 = await pu.refresh(proj(d6), { auto: true });
    check("... once they are committed it updates by itself on the next scan", e6.state === "up-to-date", e6);
    const d7 = fixture(AGES[0]);
    await wait(d7, () => { writeFileSync(join(d7, "CLAUDE.md"), txt(join(d7, "CLAUDE.md")) + "staged\n"); g(d7, "add", "CLAUDE.md"); }, /CLAUDE\.md in \S+ has changes/, "a staged change on a path it would write: waiting; the staged change is not swept into a commit");
    const d8 = fixture(AGES[0]);
    await wait(d8, () => { const b0 = branch(d8); g(d8, "switch", "-q", "-c", "side"); writeFileSync(join(d8, "x.txt"), "side\n"); g(d8, "add", "x.txt"); g(d8, "commit", "-qm", "side"); g(d8, "switch", "-q", b0); writeFileSync(join(d8, "x.txt"), "main\n"); g(d8, "add", "x.txt"); g(d8, "commit", "-qm", "main"); g(d8, "merge", "side"); },
      /A merge is in progress/, "a merge in progress: waiting; nothing written");
    const d9 = fixture(AGES[0]);
    process.env.GIT_CONFIG_GLOBAL = EMPTY;
    await wait(d9, () => {}, /no name and e-mail .*Health \(Set name and e-mail…\)/, "friction 12: git has no name and e-mail: waiting with that reason (not a raw git error), nothing written");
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
  {
    const pu = mk(), repo = join(base, "p", `mono-${++n}`); mkdirSync(repo, { recursive: true });
    g(repo, "init", "-q"); writeFileSync(join(repo, "top.txt"), "top\n"); writeFileSync(join(repo, "other.txt"), "other\n");
    const sub = join(repo, "apps", "web"); mkdirSync(join(sub, ".."), { recursive: true });
    require("node:fs").renameSync(fixture(AGES[0], false), sub);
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
  {
    const pu = mk(), d = fixture(AGES[0]), b = snap(d), hd = head(d);
    process.env.UPDATE_PROJECT_TEST_EXIT_AFTER = "1"; // the tool's own self-test switch: it exits hard after one file is written
    const e = await pu.refresh(proj(d), { auto: true });
    delete process.env.UPDATE_PROJECT_TEST_EXIT_AFTER;
    const a = snap(d), bk = readdirSync(join(base, "backups")).flatMap((x) => readdirSync(join(base, "backups", x)).map((y) => join(base, "backups", x, y))).filter((x) => { try { return resolve(JSON.parse(txt(join(x, "update.json"))).folder).toLowerCase() === resolve(d).toLowerCase(); } catch { return false; } });
    check("an update stopped between a write and its record: nothing recorded as done, the backup with the only old copy kept, the state says the files go back once the stopped run's lock is free; no commit",
      e.state === "waiting" && /stopped part-way; APAD puts its files back/.test(e.sentence ?? "") && [...b.keys()].some((f) => a.get(f) !== b.get(f)) && head(d) === hd && bk.length >= 1 && !!pu.record(d).pendingUndo, { e, bk, lock: lockSeen(d) });
    const lk = join(d, "agent", ".update-backup", "update.lock"); // the stopped run's lock, as it reads 31 s later
    writeFileSync(lk, txt(lk).replace(/start=\d+/, `start=${Math.floor(Date.now() / 1000) - 31}`));
    const e2 = await pu.refresh(proj(d), { auto: true });
    check("... once that lock is free the files go back from the backup (judged by bytes) and the whole update is made and recorded", e2.state === "up-to-date" && !pu.record(d).pendingUndo && (e2.last?.files ?? []).some((f) => f.path === "CLAUDE.md") && g(d, "status", "--porcelain").out === "", { e2: e2.last, st: g(d, "status", "--porcelain").out });
    const pr = mk(300), d3 = fixture(AGES[0]); mkdirSync(join(d3, "agent", ".update-backup"), { recursive: true });
    const lf = join(d3, "agent", ".update-backup", "update.lock");
    writeFileSync(lf, `pid=${process.pid} start=${Math.floor(Date.now() / 1000)} limit=30 owner=test\n`);
    const w = await pr.refresh(proj(d3), { auto: true });
    const s0 = stats.spawns; await pr.refresh(proj(d3), { auto: true }); const again = stats.spawns - s0;
    rmSync(lf, { force: true });
    const t0 = Date.now(), by = await (async () => { while (Date.now() - t0 < 90_000) { if (pr.entry(d3)?.state === "up-to-date") return true; await Bun.sleep(100); } return false; })();
    check("a plan that waits on the lock is not kept (each look checks again), and APAD checks again by itself: up to date without anyone asking", w.state === "waiting" && again >= 1 && by, { w, again, now: pr.entry(d3), waitedMs: Date.now() - t0, lock: lockSeen(d3) });
  }

  // ---- automatic updating off; no git; the cache; two projects at once ----
  {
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
    check("the cache: nothing changed = no process started; a changed file or Check now = one check", looked === 0 && after === 1 && stats.spawns - s0 === 2 && e2.state === e3.state, { looked, after, total: stats.spawns - s0 });
    const nd = fixture(AGES[0], false), nb = snap(nd);
    const ne = await pu.refresh(proj(nd), { auto: true });
    const nu = await pu.undo(proj(nd)), na = snap(nd);
    check("no version history: updated by itself (no commit) and undone", ne.state === "up-to-date" && ne.last?.commit === null && "ok" in nu && [...nb.keys()].every((f) => na.get(f) === nb.get(f)), { ne, nu });
    const [x, y] = [fixture(AGES[0]), fixture(AGES[AGES.length - 1])];
    const [ex, ey] = await Promise.all([pu.refresh(proj(x), { auto: true }), pu.refresh(proj(y), { auto: true })]);
    check("two projects at once: both updated, each in its own commit", ex.state === "up-to-date" && ey.state === "up-to-date" && !!ex.last?.commit && !!ey.last?.commit && g(x, "status", "--porcelain").out === "" && g(y, "status", "--porcelain").out === "", { ex, ey });
    const nop = mk(); process.env.APAD_TEST_NO_PYTHON = "1";
    const ep = await nop.refresh(proj(fixture(AGES[0])), { auto: true }); delete process.env.APAD_TEST_NO_PYTHON;
    check("no Python: a plain state that names Python and Health, nothing written", ep.state === "error" && /needs Python 3/.test(ep.sentence ?? "") && plain(ep), ep);
    const ns = join(base, "p", "never-set-up"); mkdirSync(ns, { recursive: true }); writeFileSync(join(ns, "main.c"), "int main(){}\n");
    const ns2 = join(base, "p", "own-claude"); mkdirSync(ns2, { recursive: true }); writeFileSync(join(ns2, "CLAUDE.md"), "# mine\nBuild with make.\n");
    const [en, en2] = [await pu.refresh(proj(ns), { auto: true }), await pu.refresh(proj(ns2), { auto: true })];
    check("a folder never set up: not listed, nothing written (first adoption is the integration's)", en.state === "not-set-up" && en2.state === "not-set-up" && !pu.list().some((e) => e.path === ns || e.path === ns2) && txt(join(ns2, "CLAUDE.md")) === "# mine\nBuild with make.\n", { en, en2 });
  }

  // ---- friction 10: an update uses the playbook the project points at; foreign playbook code is never run ----
  {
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
    check("a playbook that is neither this APAD's nor another APAD folder's: its tool is never run; a plain sentence names the switch", e2.state === "other-playbook" && !existsSync(marker) && /switch it to this APAD's playbook/.test(e2.sentence ?? ""), e2);
  }

  // ---- friction 1-5: the integration on a folder already set up hands over: no branch, no worktree, no full adoption ----
  {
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
    const [a, b] = ["sa", "sb"].map((x) => { const p = fixture(AGES[0]); writeFileSync(join(p, "CLAUDE.md"), txt(join(p, "CLAUDE.md")) + "my line\n"); return p; });
    const ts = stamp(PB, a, false, true);
    check("the TypeScript stamp in adopt mode follows the new contract: a set-up project goes to bin/update-project, which keeps the user's lines", ts.ok && /already set up with the playbook: bin\/update-project updates it/.test(ts.out) && txt(join(a, "CLAUDE.md")).includes("my line\n") && !!b, ts.out);
  }

  // ---- the server: a scan at start updates by itself; the routes; opening a project; the repoint notice ----
  {
    const root = join(base, "srv-projects"), home = join(base, "srv-home"); mkdirSync(root, { recursive: true }); mkdirSync(home, { recursive: true });
    const mv = (d: string, name: string) => { const t = join(root, name); require("node:fs").renameSync(d, t); return t; };
    const A = mv(fixture(AGES[0]), "alpha");
    const B = mv(fixture(AGES[AGES.length - 1]), "beta");
    { await mk().refresh(proj(B), { auto: true }); const f = join(B, "CLAUDE.md"), t = txt(f), i = t.indexOf("Playbook state: "); writeFileSync(f, t.slice(0, i) + "Playbook state: MINE — " + t.slice(i + 16)); g(B, "commit", "-qam", "mine"); }
    const D = mv(fixture(AGES[0]), "delta"); // waits (uncommitted work) with a stale pointer in CLAUDE.md and one in agent/TOOLS.md
    writeFileSync(join(D, "CLAUDE.md"), txt(join(D, "CLAUDE.md")).replace(/^(.*\n)/, "$1Playbook (defaults): /gone/agentic-pipeline-playbook — core rules\n")); writeFileSync(join(D, "agent", "TOOLS.md"), "# TOOLS\n- see `/gone/agentic-pipeline-playbook/bin/lock`\n");
    g(D, "add", "-A"); g(D, "commit", "-qm", "stale"); writeFileSync(join(D, "CLAUDE.md"), txt(join(D, "CLAUDE.md")) + "not committed\n");
    const port = testPort(), conf = join(base, "srv.md"), st = join(base, "srv-state"), TOK = "fake-pu-test-token-0123456789";
    writeFileSync(conf, `## Portal\n- port: ${port}\n- access_token: ${TOK}\n## Projects\n- root: ${root}\n- new_projects_root: ${root}\n## Claude\n- command: nowhere-claude-pu\n## Playbook\n- playbook_sync: notify\n`);
    const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_HUD_AUTO: "off", APAD_NATIVE_USAGE: "off", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_CONFIG_POLL_MS: "300", APAD_TEST_WRITE_TRACE: "", ...(HAVE_SUB ? {} : { APAD_PLAYBOOK_DIR: PB }) };
    if (HAVE_SUB) delete env.APAD_PLAYBOOK_DIR;
    const srv = Bun.spawn([process.execPath, join(APAD_DIR, "server", "main.ts"), "--config", conf, "--state", st], { env, stdout: "pipe", stderr: "pipe", stdin: "ignore", windowsHide: true } as any);
    let log = ""; for (const x of [srv.stdout, srv.stderr]) void (async () => { for await (const c of x as any) log += new TextDecoder().decode(c); })();
    const api = async (path: string, method = "GET", b?: unknown) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: `Bearer ${TOK}`, "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) }); let j: any = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
    const until = async (f: () => Promise<boolean>, ms: number) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await f()) return true; } catch {} await Bun.sleep(200); } return false; };
    const of = (l: any, d: string) => (l?.j?.projects ?? []).find((e: any) => samePathish(e.path, d));
    const samePathish = (a: string, b: string) => resolve(a).toLowerCase() === resolve(realpathSync(b)).toLowerCase();
    try {
      const up = await until(async () => { const x = await api("/api/project-update"); return of(x, A)?.state === "up-to-date" && !!of(x, B) && !!of(x, D) && !!(await api("/api/playbook")).j?.at; }, 60_000);
      const l = await api("/api/project-update");
      check("server: at start the scan updates a project by itself; the list gives state, sentence, counts, last update", up && l.j.auto === true && !!of(l, A)?.last?.commit && of(l, B)?.state === "needs-you" && of(l, D)?.state === "waiting" && !l.j.projects.some((e: any) => e.state === "not-set-up"), { states: l.j.projects.map((e: any) => [e.name, e.state, e.sentence]), log: log.slice(-800) });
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
      const un = await api("/api/project-update/undo", "POST", { path: A });
      const after = of(await api("/api/project-update"), A);
      check("server: undo puts the files back (one new commit) and APAD does not redo it by itself", un.status === 200 && un.j.restored.length > 0 && after?.held === true && after?.state === "can-update", { un: un.j, after });
      const cn = await api("/api/project-update/check", "POST", { path: A });
      check("server: Check now answers with the project's state (still held after the undo)", cn.status === 200 && cn.j.project.state === "can-update" && cn.j.project.held, cn.j);
      const bads = [await api("/api/project-update/apply", "POST", { path: B, hash: "x" }), await api("/api/project-update/apply", "POST", { path: B, hash: pl.j.entry.hash, take: "all" }),
        await api("/api/project-update/check", "POST", { path: join(base, "nowhere") }), await api("/api/project-update/auto", "POST", { on: "yes" }), await api("/api/project-update/plan")];
      check("server: malformed input is refused with a plain reason (hash, take, a path outside the project folders, on, a missing path)", bads.map((b) => b.status).join() === "400,400,403,400,400" && bads.every((b) => typeof b.j?.error === "string"), bads.map((b) => [b.status, b.j]));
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
      const ia = await api("/api/integrate", "POST", { source: "local", path: B });
      check("server: the integration (first adoption) refuses a project set up already, saying its rules files are kept current", ia.status === 409 && ia.j.setUp === true && /already set up/.test(ia.j.error), ia.j);
    } finally {
      await until(async () => !(await api("/api/project-update")).j.projects.some((e: any) => e.state === "updating"), 60_000); // never stopped in the middle of an update
      try { srv.kill(); } catch {} await srv.exited;
    }
  }
} catch (e) { if (e !== "done") check("the test ran to its end", false, (e as Error)?.stack ?? String(e)); }
finally { rmSync(base, { recursive: true, force: true }); }
const bad = results.filter((x) => !x).length;
console.log(`project-update: ${bad ? `FAIL — ${bad} of ${results.length}` : `OK — ${results.length} checks`}`);
process.exit(bad ? 1 : 0);
