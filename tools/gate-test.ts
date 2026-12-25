// bun tools/gate-test.ts [-v] — SPEC D126, both systems, headless, no network, ~10 s: the commit gate with real git, the
// real hooks and the real selftest's own first and last part (its checks replaced by one planted check), in a small
// copy of this checkout. One line per check; selftest phase `gate` reads them.
import "./help";
import { checker } from "./suite";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, resolve, join } from "node:path";
import { keepOutput, resultFor, storeOf, treeOf } from "./commit-gate";
import { isDoc } from "./doc-limits";
import { FIXTURE, isGreen } from "../server/devrecord";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const APAD_DIR = resolve(import.meta.dir, "..");
const results: boolean[] = [];
const check = checker("gate", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-gate-test-")));
const MAIL = `gate-${process.pid}@example.invalid`; // one no file of the copy holds: the push check looks for the author's own address
const home = join(base, "home"); mkdirSync(home);
// every git and hook run: no personal git settings, this Bun, and none of the outer run's own test variables
const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: join(base, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", APAD_HOOK_BUN: process.execPath, APAD_TEST: "1",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: MAIL, GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: MAIL, GIT_EDITOR: "true" };
for (const k of ["APAD_SELFTEST_TMP", "GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "APAD_TEST_WRITE_TRACE"]) delete env[k];
writeFileSync(env.GIT_CONFIG_GLOBAL, `[user]\n\tname = t\n\temail = ${MAIL}\n[commit]\n\tgpgsign = false\n[core]\n\tautocrlf = false\n[init]\n\tdefaultBranch = main\n`);
const run = async (argv: string[], cwd: string, extra: Record<string, string> = {}, input = "") => {
  const p = Bun.spawn(argv, { cwd, env: { ...env, ...extra }, stdin: new TextEncoder().encode(input), stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
  const [o, e] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]);
  return { code: p.exitCode, out: o + e };
};

try {
  const src = join(base, "src"), G = (...a: string[]) => run(["git", ...a], src);
  for (const d of ["server", "tools"]) cpSync(join(APAD_DIR, d), join(src, d), { recursive: true, filter: (f) => !/[\\/](fixtures|report-vocab\.txt)$/.test(f) });
  for (const f of ["PROGRAM.files", ".gitignore", ".gitattributes", "README.md", "CHANGELOG.md"]) cpSync(join(APAD_DIR, f), join(src, f));
  mkdirSync(join(src, "agent")); writeFileSync(join(src, "agent", "STATUS.md"), "# STATUS\n"); cpSync(join(APAD_DIR, "agent", "RULES.md"), join(src, "agent", "RULES.md")); cpSync(join(APAD_DIR, "CLAUDE.md"), join(src, "CLAUDE.md")); mkdirSync(join(src, ".claude")); writeFileSync(join(src, ".claude", "settings.json"), "{}\n"); mkdirSync(join(src, "prompts")); writeFileSync(join(src, "prompts", "x.md"), "a prompt\n");
  { // the real selftest without its checks: one planted check, failing on request, and a secret in its output
    const f = join(src, "server", "selftest.ts"), t = readFileSync(f, "utf8"), was = "try { await run(); }";
    if (t.split(was).length !== 2) throw new Error("server/selftest.ts no longer holds its one run() call");
    writeFileSync(f, t.replace(was, `try { if (process.env.PLANT_KILL) { log("about to stop"); process.kill(process.pid, "SIGKILL"); } if (process.env.PLANT_EDIT) { mkdirSync(join(APAD_DIR, ".claude", "agents"), { recursive: true }); writeFileSync(join(APAD_DIR, ".claude", "agents", "x.md"), "x"); } await inPhase.run("gate", async () => check("planted check", !process.env.PLANT, "detail of the planted check, key " + ["sk", "ant", "oat01", "Q7".repeat(24)].join("-"))); }`));
  }
  const selftest = (cwd: string, extra: Record<string, string> = {}, ...a: string[]) => run([process.execPath, join(cwd, "server", "selftest.ts"), ...a], cwd, extra);
  const edit = (rel: string, text: string, dir = src) => writeFileSync(join(dir, rel), text);
  const commits = async (cwd = src) => Number((await run(["git", "rev-list", "--count", "--all"], cwd)).out.trim()) || 0;
  const commit = async (msg: string, files: string[] = [], cwd = src) => { const n = await commits(cwd); if (!files.length) await run(["git", "add", "-A"], cwd); const r = await run(["git", "commit", "-q", "-m", msg, ...(files.length ? ["--", ...files] : [])], cwd); return { done: (await commits(cwd)) === n + 1 && r.code === 0, out: r.out }; };
  await G("init", "-q"); await G("add", "-A"); await G("-c", "core.hooksPath=", "commit", "-q", "-m", "base");

  // ---- a fresh clone: no hooks are configured, git cannot bring them ----
  const fresh = join(base, "fresh clone"), CLI = join(APAD_DIR, "server", "cli.ts"), hooksOf = async (d: string) => (await run(["git", "config", "--local", "--get", "core.hooksPath"], d)).out.trim();
  await run(["git", "clone", "-q", src, fresh], base); const before = await hooksOf(fresh);
  const guard = (command: string, cwd: string) => run([process.execPath, CLI, "__guard"], base, {}, JSON.stringify({ tool_name: "Bash", cwd, tool_input: { command } }));
  const g0 = await guard(`cd '${fresh}' && git status`, base), h0 = await hooksOf(fresh);
  const g1 = await guard("git commit -m x", fresh), h1 = await hooksOf(fresh);
  const bySpacelessPath = join(base, "clone2"); await run(["git", "clone", "-q", src, bySpacelessPath], base);
  await guard(`cd ${bySpacelessPath.split("\\").join("/")} && git commit -qm x`, base); const h2 = await hooksOf(bySpacelessPath);
  const clone3 = join(base, "clone3"); await run(["git", "clone", "-q", src, clone3], base); await run([process.execPath, join(clone3, "server", "cli.ts"), "agents", "--help"], clone3); const h3 = await hooksOf(clone3);
  check("a fresh clone has no hooks; the development folder's command hook sets them before a `git commit` there (the session's folder, or one the command names), and so does any apad command run in it; `git status` does not",
    before === "" && h0 === "" && g0.code === 0 && g1.code === 0 && h1 === "tools/githooks" && h2 === "tools/githooks" && h3 === "tools/githooks", JSON.stringify({ before, h0, h1, h2, h3 }));
  const spaced = ["a 1", "a 2", "a 3"].map((n) => join(base, n)), slash = (p: string) => p.split("\\").join("/"); for (const c of spaced) await run(["git", "clone", "-q", src, c], base);
  await guard(`cd '${slash(spaced[0])}' && git commit -m x`, base); await guard(`git -C "${slash(spaced[1])}" commit -m x`, base); await guard(`cd ${slash(spaced[2]).replace(/ /g, "\\ ")} && git commit -m x`, base);
  const hs = await Promise.all(spaced.map(hooksOf)); check("the hooks are also set in a clone whose path holds a space, quoted either way or escaped", hs.every((h) => h === "tools/githooks"), JSON.stringify(hs));
  const clone4 = join(base, "clone4"), clone5 = join(base, "clone5"); for (const c of [clone4, clone5]) await run(["git", "clone", "-q", src, c], base);
  await guard("git commit -m x", join(clone4, "server")); await guard(`cd clone5 && cd server && git commit -m x`, base); await guard(`cd ${join(clone5, "server").split("\\").join("/")} && git commit -m x`, base);
  check("the hooks are also set when the session stands in, or the command names, a folder below the clone's top", await hooksOf(clone4) === "tools/githooks" && await hooksOf(clone5) === "tools/githooks", JSON.stringify([await hooksOf(clone4), await hooksOf(clone5)]));
  edit("agent/STATUS.md", "# STATUS\nfrom a clone\n", fresh); const d0 = await commit("docs: status", [], fresh);
  check("a commit of documents alone passes in a fresh clone where no selftest ever ran: its code is HEAD's", d0.done && !existsSync(join(fresh, ".git", "apad-selftest")), d0.out);
  edit("server/new.ts", "export const a = 1;\n", fresh);
  const c0 = await commit("feat: a", [], fresh);
  check("no selftest ran → a code commit is refused, saying what to do in one sentence", !c0.done && /Refused \(CO13\): no whole selftest has passed on the code of this commit\. Run `.*selftest` in a checkout holding exactly this change, then commit again; unfinished work goes on a topic branch \(`git switch -c <topic branch>`\), with a subject that starts with `wip:`\./.test(c0.out), c0.out);

  // ---- results of the real selftest ----
  await G("config", "core.hooksPath", "tools/githooks"); await G("switch", "-q", "-c", "feat/x");
  edit("server/new.ts", "export const a = 1;\n");
  const r1 = await selftest(src, { PLANT: "1" }), kept = (r1.out.match(/whole output of this run is kept: (.+)/) ?? [])[1]?.trim() ?? "", log1 = kept && existsSync(kept) ? readFileSync(kept, "utf8") : "";
  const c1 = await commit("feat: a");
  check("a failed run is recorded: the commit is refused, naming the failed check and its kept output", r1.code === 1 && !c1.done && /the newest selftest of this code failed \(planted check; output: /.test(c1.out) && c1.out.includes(kept) && /start(s)? with `wip:`/.test(c1.out), r1.out + c1.out);
  check("the kept output holds every check with its detail and the verdict, without -v, secrets hidden", /FAIL planted check — detail of the planted check, key …/.test(log1) && /apad selftest: FAIL — /.test(log1) && !log1.includes("Q7Q7"), log1);
  const c1w = await commit("wip: a, not finished"), n1 = (await G("log", "-1", "--format=%s")).out.trim();
  check("the same red code passes on a topic branch with a subject that starts with `wip:`", c1w.done && /^wip:/.test(n1), c1w.out);
  const p0 = await selftest(src, {}, "--only", "leak"), c1p = await commit("feat: partial"), keyed = resultFor(src, treeOf(src, true));
  check("a partial run (--only) writes no result", p0.code === 0 && keyed?.result === "fail" && !c1p.done, p0.out);
  edit("server/new.ts", "export const a = 2;\n");
  const r2 = await selftest(src), green = readFileSync(join(src, ".git", "apad-green"), "utf8").trim(), c2 = await commit("feat: a works"), head = (await G("rev-parse", "HEAD^{tree}")).out.trim();
  check("a passed run → the commit goes through, and the release's green record is that commit's tree", r2.code === 0 && c2.done && green === head, r2.out + c2.out + green + " " + head);
  edit("server/new.ts", "export const a = 3;\n");
  const c3 = await commit("feat: later edit"); await G("reset", "-q", "--hard");
  check("a code edit after the run → refused", !c3.done && /no whole selftest has passed/.test(c3.out), c3.out);
  edit("agent/STATUS.md", "# STATUS\nnew\n"); edit("README.md", readFileSync(join(src, "README.md"), "utf8") + "\nMore words.\n"); const c4 = await commit("docs: words");
  edit("prompts/x.md", "another prompt\n"); const c5 = await commit("docs: a prompt"); await G("reset", "-q", "--hard");
  check("only documents differ from the passed code → accepted; a prompt the program uses is code → refused", c4.done && !c5.done && isDoc("docs/SPEC.md") && isDoc("agent/TOOLS.md") && !isDoc("APAD.config.example.md") && !isDoc("server/fixtures/a.md"), c4.out + c5.out);
  const rules = readFileSync(join(src, "agent", "RULES.md"), "utf8"); edit("agent/RULES.md", rules + `- WHEN a -> ${"b".repeat(2000)}\n`); const c9 = await commit("docs: a long rule"); await G("reset", "-q", "--hard");
  check("documents alone still pass their own limits: a rules file over its cap is refused", !c9.done && /Refused \(D126\): agent\/RULES\.md has \d+ bytes, the limit is 2000/.test(c9.out), c9.out);
  const front = readFileSync(join(src, "README.md"), "utf8"), badFront = front.replace("\n", "\n\nThen run `./apad start`.\n"), log = readFileSync(join(src, "CHANGELOG.md"), "utf8");
  edit("README.md", badFront); const c10 = await commit("docs: front page"); await G("reset", "-q", "--hard");
  edit("CHANGELOG.md", log.replace("\n## ", "\n## APAD soon\nNews\n\n## ")); const c11 = await commit("docs: notes"); await G("reset", "-q", "--hard");
  check("a front page or release notes the selftest would fail are refused at once, naming file and line, without asking for a run", !c10.done && /Refused \(D126\): README\.md:3: Then run/.test(c10.out) && !c11.done && /CHANGELOG\.md line \d+: the section heading must be/.test(c11.out) && !/Run `/.test(c10.out + c11.out), c10.out + c11.out);
  edit("README.md", badFront); const r12 = await selftest(src, { PLANT: "1" }), kept12 = resultFor(src, treeOf(src, true)); await G("reset", "-q", "--hard");
  check("a run that failed on files with a faulty document is not kept as the code's result", r12.code === 1 && kept12?.result === "pass", JSON.stringify(kept12));
  mkdirSync(join(src, "agent", "private"), { recursive: true }); writeFileSync(join(src, "agent", "private", "RULES.md"), "x".repeat(1001)); const rp = await selftest(src, { PLANT: "1" }), keptP = resultFor(src, treeOf(src, true)); rmSync(join(src, "agent", "private"), { recursive: true, force: true });
  check("nor is one that failed while the private rules file, which is in no commit, was over its cap", rp.code === 1 && keptP?.result === "pass", JSON.stringify(keptP));
  { // files changed while the run was going, and a git that names no folder
    edit("server/new.ts", "export const a = 31;\n"); const r13 = await selftest(src, { PLANT_EDIT: "1" }), rec = resultFor(src, treeOf(src, true)), g13 = readFileSync(join(src, ".git", "apad-green"), "utf8").trim();
    check("files changed while the run was going → it passes but leaves no result and no green record, and says so", r13.code === 0 && /no record of this run: the files changed while it ran/.test(r13.out) && rec === null && g13 === green, r13.out + JSON.stringify(rec));
    rmSync(join(src, ".claude", "agents"), { recursive: true, force: true });
    if (process.platform !== "win32") {
      const shim = join(base, "shim"), real = Bun.which("git")!; mkdirSync(shim);
      writeFileSync(join(shim, "git"), `#!/bin/sh\ncase "$*" in *--absolute-git-dir*|*--git-common-dir*) exit 0 ;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
      const r14 = await selftest(src, { PATH: `${shim}:${env.PATH}` }), left = ["apad-green", "apad-selftest"].filter((n) => existsSync(join(src, n)));
      check("a git that names no git folder → no record, said so, and nothing is written into the checkout", r14.code === 0 && /no record of this run: git rev-parse .* named no folder/.test(r14.out) && !left.length, r14.out + left.join());
    }
    await G("reset", "-q", "--hard"); await G("clean", "-qfd");
  }
  edit("server/one.ts", "export {};\n"); edit("server/new.ts", "export const a = 4;\n"); await G("add", "-A"); await selftest(src);
  const c6 = await commit("feat: half", ["server/new.ts"]), c7 = await commit("feat: both", ["server/new.ts", "server/one.ts"]);
  check("a partial commit is judged on its own tree: half of a tested change is refused, all of it passes", !c6.done && /no whole selftest/.test(c6.out) && c7.done, c6.out + c7.out);

  // ---- the playbook's pointer, worktrees, main, push ----
  await G("update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},agentic-pipeline-playbook`); const n8 = await commits(); const c8 = await G("commit", "-q", "-m", "chore: bump playbook");
  check("the playbook's pointer alone passes without a run of its own (the selftest cannot see it)", (await commits()) === n8 + 1, c8.out);
  await G("rm", "-q", "--cached", "agentic-pipeline-playbook"); await G("commit", "-q", "-m", "chore: no playbook"); // the runs below have none to stand at
  edit("server/new.ts", "export const a = 5;\n"); const c8w = await commit("wip: untested"), am = await G("commit", "-q", "--amend", "-m", "feat: done"), subj = (await G("log", "-1", "--format=%s")).out.trim();
  edit("agent/STATUS.md", "# STATUS\non a wip\n"); const onWip = await commit("docs: on a wip"); await G("reset", "-q", "--hard");
  check("a `wip:` commit amended under a normal subject is refused, and so is a normal commit of documents on top of it: its code was never tested; the text names that commit as the cause and both ways on", c8w.done && am.code !== 0 && subj === "wip: untested" && !onWip.done && [am.out, onWip.out].every((o) => /this change adds no code, but the code it stands on, the `wip:` commit [0-9a-f]{7,}, never passed a whole selftest\. Either start this subject with `wip:` too, or run `.*selftest` once and commit again\./.test(o)), am.out + onWip.out);
  const wt = join(base, "wt"); await G("worktree", "add", "-q", "-b", "feat/wt", wt); edit("server/wt.ts", "export {};\n", wt); const cw0 = await commit("feat: wt", [], wt); await selftest(wt); const cw1 = await commit("feat: wt", [], wt);
  check("a worktree: refused before its run, accepted after it, and the result is shared with the main checkout", !cw0.done && cw1.done && storeOf(wt) === storeOf(src), cw0.out + cw1.out);
  const treeWt = (await run(["git", "rev-parse", "HEAD^{tree}"], wt)).out.trim(); check("the green record of a run in a worktree counts in every checkout of the repository, for exactly its tree", isGreen(join(src, ".git"), treeWt) && isGreen(join(src, ".git"), head) && !isGreen(join(src, ".git"), "1".repeat(40)) && !isGreen(join(src, ".git"), ""), treeWt);
  { // the playbook's pointer and the copied test files move together
    const pbk = join(base, "pbk"), P = (...a: string[]) => run(["git", ...a], pbk), pw = join(base, "pw"), W = (...a: string[]) => run(["git", ...a], pw), put = (f: string, t: string) => { mkdirSync(join(pbk, f, ".."), { recursive: true }); writeFileSync(join(pbk, f), t); };
    put("CORE.md", "core\n"); put("templates/a.md", "one\n"); put("bin/gate", "gate 1\n"); put("tests/gate-samples.json", "{}\n"); await P("init", "-q"); await P("add", "-A"); await P("commit", "-q", "-m", "v1"); const v1 = (await P("rev-parse", "HEAD")).out.trim();
    await G("worktree", "add", "-q", "-b", "feat/pw", pw, "feat/wt"); rmSync(join(pw, "agentic-pipeline-playbook"), { recursive: true, force: true }); await run(["git", "clone", "-q", pbk, join(pw, "agentic-pipeline-playbook")], base);
    const nested = join(pw, "agentic-pipeline-playbook"), point = (id: string) => W("update-index", "--add", "--cacheinfo", `160000,${id},agentic-pipeline-playbook`), fx = join(pw, FIXTURE), n = () => commits(pw);
    const copy = () => { rmSync(fx, { recursive: true, force: true }); mkdirSync(fx, { recursive: true }); for (const d of ["templates", "bin", "tests"]) cpSync(join(pbk, d), join(fx, d), { recursive: true }); };
    const tryIt = async (m: string) => { const a = await n(), r = await W("commit", "-q", "-m", m); return { done: (await n()) === a + 1, out: r.out }; };
    // as in the real checkout: git takes no notice of the playbook's folder by itself
    writeFileSync(join(pw, ".gitmodules"), `[submodule "agentic-pipeline-playbook"]\n\tpath = agentic-pipeline-playbook\n\turl = ./none\n\tignore = all\n`); await W("add", ".gitmodules");
    // a run says something about a tree only when it tested the playbook version that tree names
    await point(v1); copy(); await W("add", "-A", "--", FIXTURE); const recorded = () => { const t = treeOf(pw, true); return resultFor(pw, t)?.result === "pass" || isGreen(join(src, ".git"), t); }, says = (r: { out: string }, re: RegExp) => r.out.split("\n").some((l) => l.startsWith("apad selftest: no record of this run: ") && re.test(l));
    renameSync(nested, `${nested}.away`); mkdirSync(nested); const none = await selftest(pw), n1 = recorded(); rmSync(nested, { recursive: true }); renameSync(`${nested}.away`, nested);
    writeFileSync(join(nested, "templates", "a.md"), "changed\n"); const dirty = await selftest(pw), n2 = recorded(); await run(["git", "checkout", "-q", "--", "."], nested);
    put("templates/a.md", "two\n"); await P("commit", "-qam", "v2"); const v2 = (await P("rev-parse", "HEAD")).out.trim(); await run(["git", "pull", "-q"], nested); const later = await selftest(pw), n3 = recorded();
    await run(["git", "checkout", "-q", v1], nested); const there = await selftest(pw), n4 = recorded(), both1 = await tryIt("chore: playbook v1");
    check("a run ends green but leaves no record, saying why in one line, when the playbook is not checked out, has changes, or stands at another commit than the tree names; at that commit it is recorded",
      [none, dirty, later, there].every((r) => r.code === 0) && !n1 && !n2 && !n3 && n4 && says(none, /is not checked out here/) && says(dirty, /has changes that are not committed/) && says(later, new RegExp(`stands at ${v2.slice(0, 7)}, not at .*${v1.slice(0, 7)}`)) && !/no record/.test(there.out), JSON.stringify([none, n1, dirty, n2, later, n3, there, n4]));
    await run(["git", "checkout", "-q", v2], nested);
    await point(v2); const ptr = await tryIt("chore: pointer alone"); await point(v1);
    copy(); await W("add", "-A", "--", FIXTURE); const files = await tryIt("chore: files alone"); await point(v2); await selftest(pw); const both2 = await tryIt("chore: playbook v2");
    check("the playbook's pointer and its copied test files are committed together: either one alone is refused, naming the file and the command; both pass", both1.done && both2.done && !ptr.done && !files.done && [ptr.out, files.out].every((o) => /not of one version \(templates\/a\.md\)\. Run `.*playbook bump`/.test(o)), JSON.stringify([both1, ptr, files, both2]));
    await G("worktree", "remove", "--force", pw);
  }
  await G("switch", "-q", "main"); edit("server/m.ts", "export {};\n"); const cm = await commit("wip: on main");
  const sw = await G("switch", "-q", "-c", "feat/moved"), cm2 = await commit("wip: on main"); await G("switch", "-q", "main");
  await selftest(src); edit("server/m.ts", "export {};\n"); await G("add", "-A"); await selftest(src); const cm3 = await commit("wip: tested"); // also when the code passed
  check("`wip:` on main is refused with the one command that moves the change to a topic branch, and there it passes", !cm.done && /on main unfinished work is never committed\. Run `git switch -c <topic branch>` and commit there/.test(cm.out) && sw.code === 0 && cm2.done && !cm3.done, cm.out + cm2.out + cm3.out);
  await G("reset", "-q", "--hard"); const remote = join(base, "remote.git"); await run(["git", "init", "-q", "--bare", remote], base); await G("remote", "add", "o", remote);
  const pb = await G("push", "-q", "o", "feat/x"), pm = await G("push", "-q", "o", "feat/x:main");
  check("pushing a `wip:` commit to a topic branch passes, to main it is refused", pb.code === 0 && pm.code !== 0 && /main takes no unfinished commit/.test(pm.out), pb.out + pm.out);

  { // ---- a fresh clone on a computer whose Bun is not the pinned one ----
    const { bunMirror, fakeBin } = await import("./bun-mirror"), BUN_FILE = process.platform === "win32" ? "bun.exe" : "bun", mark = join(base, "ran-on-pinned");
    const other = async (name: string) => { const d = join(base, name); await run(["git", "clone", "-q", src, d], base); writeFileSync(join(d, "server", "bun.version"), "9.9.9\n"); await run(["git", "config", "core.hooksPath", "tools/githooks"], d); return d; };
    const viaCli = (d: string, cmd: string, extra: Record<string, string>) => run([process.execPath, join(d, "server", "cli.ts"), cmd], d, { APAD_NO_FETCH: "1", ...extra });
    const offline = /without one, commit on a topic branch with a subject that starts with `wip:`/, has = (d: string) => existsSync(join(d, "runtime", BUN_FILE)), names = /vendor-runtime` fetches it into runtime/;
    const off = await other("offline"), o1 = await viaCli(off, "selftest", {}), oc = await commit("feat: pin", [], off);
    check("no internet: the selftest still runs, and its message and the commit's refusal name `vendor-runtime`", /Bun 9\.9\.9 could not be fetched \(downloads are switched off\)/.test(o1.out) && names.test(o1.out) && offline.test(o1.out) && /apad selftest: PASS/.test(o1.out) && !has(off), o1.out);
    await selftest(off, { PLANT: "1" }); edit("server/new.ts", "export const a = 77;\n", off); const oc2 = await commit("feat: pin 2", [], off);
    check("the commit gate's refusal names it too, only while the Bun is not the pinned one", !oc2.done && names.test(oc2.out) && offline.test(oc2.out) && !names.test(c3.out), oc.out + oc2.out);
    const badSum = bunMirror(fakeBin("x"), { bad: true }), b = await viaCli(await other("bad-sum"), "selftest", { APAD_BUN_BASE_URL: badSum.url }); badSum.stop();
    const wrong = bunMirror(fakeBin("not a program")), w = await viaCli(await other("wrong"), "vendor-runtime", { APAD_BUN_BASE_URL: wrong.url });
    check("a download with a wrong checksum, or one that does not start as the pinned version, is not used", /did not match its published checksum/.test(b.out) && !has(join(base, "bad-sum")) && w.code === 1 && /does not start|is Bun/.test(w.out) && !has(join(base, "wrong")), b.out + w.out);
    const inst = await other("install"); rmSync(join(inst, ".git"), { recursive: true, force: true }); const h0 = wrong.stats.hits, i1 = await viaCli(inst, "selftest", { APAD_BUN_BASE_URL: wrong.url }); wrong.stop();
    check("a folder that is no checkout fetches nothing for the selftest", wrong.stats.hits === h0 && !has(inst) && !/fetched/.test(i1.out), i1.out);
    if (process.platform !== "win32") { // the stand-in is a shell script that answers 9.9.9 and otherwise is this Bun
      const bytes = fakeBin("#!/bin/sh\n" + `[ "$1" = --version ] && { echo 9.9.9; exit 0; }\necho "$*" >> '${mark}'\nexec '${process.execPath}' "$@"\n`), mir = bunMirror(bytes), on = await other("online");
      const a1 = await viaCli(on, "selftest", { APAD_BUN_BASE_URL: mir.url }), ran1 = existsSync(mark) ? readFileSync(mark, "utf8") : "", a2 = await viaCli(on, "selftest", {}), hits1 = mir.stats.hits;
      check("a checkout started on another Bun fetches the pinned one first, says so in one line and runs on it; the next run uses the one that is there", a1.code === 0 && /^apad: the selftest runs on Bun 9\.9\.9, fetched into runtime\/bun \(checksum verified\)/m.test(a1.out) && /server\/selftest\.ts/.test(ran1) && has(on)
        && a2.code === 0 && /runs on Bun 9\.9\.9, from runtime\//.test(a2.out) && hits1 === 1, a1.out + ran1 + a2.out);
      const tree = async (of: string, name: string) => { const d = join(base, name); await run(["git", "worktree", "add", "-q", "-b", `feat/${name}`, d], of); writeFileSync(join(d, "server", "bun.version"), "9.9.9\n"); return d; };
      const w1 = await tree(on, "wt-of-online"), t1 = await viaCli(w1, "selftest", {}); edit("server/new.ts", "export const a = 78;\n", w1); const tc = await commit("feat: wt", [], w1);
      check("a worktree uses the pinned Bun of the checkout it belongs to: nothing is fetched, and a refusal there does not ask for a fetch", t1.code === 0 && t1.out.includes(`runs on Bun 9.9.9, from ${join(on, "runtime", BUN_FILE)}`) && !has(w1) && !tc.done && /no whole selftest/.test(tc.out) && !names.test(tc.out), t1.out + tc.out);
      const bare = await other("bare"), w2 = await tree(bare, "wt-of-bare"), t2 = await viaCli(w2, "selftest", { APAD_BUN_BASE_URL: mir.url });
      const own = await other("own-pin"); writeFileSync(join(own, "server", "bun.version"), "8.8.8\n"); const w3 = await tree(own, "wt-of-own"), t3 = await viaCli(w3, "vendor-runtime", { APAD_BUN_BASE_URL: mir.url });
      const both = await other("both"), w4 = await tree(both, "wt-1"), w5 = await tree(both, "wt-2"), hitsB = mir.stats.hits, tt = await Promise.all([w4, w5].map((w) => viaCli(w, "vendor-runtime", { APAD_BUN_BASE_URL: mir.url }))), hitsA = mir.stats.hits; mir.stop();
      check("two worktrees that need it at the same time fetch it once, one after the other; no lock is left", tt.every((t) => t.code === 0) && hitsA - hitsB === 1 && has(both) && !has(w4) && !has(w5) && !existsSync(join(both, "runtime", "fetch.lock")) && !existsSync(join(both, "runtime", "next")), `${hitsA - hitsB} ` + tt.map((t) => t.out).join());
      check("a worktree's fetch goes to the checkout it belongs to, for its other worktrees; into the worktree when that checkout is on another pin", t2.code === 0 && has(bare) && !has(w2) && t3.code === 0 && !has(own) && has(w3), t2.out + t3.out);
    }
  }

  // ---- the kept output's bounds, a run stopped from outside, other repositories ----
  if (process.platform !== "win32") { const k = await selftest(src, { PLANT_KILL: "1" }), f = (k.out.match(/its output is kept: ([^;]+);/) ?? [])[1] ?? ""; check("a run stopped from outside keeps its output too", f !== "" && /^stopped \(SIGKILL\)\n[^]*about to stop/.test(readFileSync(f, "utf8")), k.out); rmSync((k.out.match(/may still use it: (.+)/) ?? [, join(base, "none")])[1]!.trim(), { recursive: true, force: true }); }
  edit("server/new.ts", "export const a = 91;\n"); const rk = await selftest(src, { PLANT: "1" }), own = resultFor(src, treeOf(src, true))?.log ?? "", named = new Set(readdirSync(storeOf(src)).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(storeOf(src), n), "utf8")).log).filter(Boolean).map((f: string) => basename(f)));
  for (let i = 0; i < 12; i++) keepOutput(src, `run ${i}`); const big = keepOutput(src, "A" + "x".repeat(5 * 1024 * 1024) + "Z"), logs = readdirSync(join(storeOf(src), "failed"));
  const bigText = readFileSync(big, "utf8");
  const c14 = await commit("feat: pruned"), seen = existsSync(own); rmSync(own, { force: true }); const c15 = await commit("feat: pruned");
  check("the output a stored failed result names outlives 13 later outputs; one that is gone is not named as if it were there", rk.code === 1 && seen && c14.out.includes(`output: ${own}`) && !c15.done && !c15.out.includes(own) && /its output is no longer kept/.test(c15.out), c14.out + c15.out);
  check("the last 10 outputs are kept beside those, each at most about 2 MB with its start and its end", logs.filter((n) => !named.has(n)).length === 10 && named.size <= 10 && bigText.length < 2.1 * 1024 * 1024 && bigText.startsWith("Ax") && bigText.endsWith("xZ") && /bytes left out/.test(bigText), `${logs.length} ${bigText.length}`);
  const other = join(base, "other"); mkdirSync(other); await run(["git", "init", "-q"], other); await run(["git", "config", "core.hooksPath", join(src, "tools", "githooks").split("\\").join("/")], other); writeFileSync(join(other, "a.ts"), "x\n");
  const there = await commit("feat: there", [], other); check("another repository that shares the hooks (the playbook) is not gated", there.done, there.out);
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally { rmSync(base, { recursive: true, force: true }); }
const bad = results.filter((x) => !x).length;
console.log(`gate-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
