// bun tools/gate-test.ts [-v] — SPEC D126, both systems, headless, no network, ~1 min: the commit gate with real git, the
// real hooks and the real selftest's own first and last part (its checks replaced by planted ones), in a small
// copy of this checkout. One line per check; selftest phase `gate` reads them.
import "./help";
import { checker } from "./suite";
import { until } from "./wait";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, resolve, join } from "node:path";
import { gateFixture } from "./gate-fixture";
import { beginRerun, codeKey, completeRerun, keepOutput, record, recordGreen, recordHosted, resultFor, storeOf, treeOf } from "./commit-gate";
import { isDoc } from "./doc-limits";
import { FIXTURE, firstFailure, isGreen, seal, unseal } from "../server/devrecord";
import { quietNetSelf } from "../server/os";
import { TASKS } from "../server/tasks";
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const APAD_DIR = resolve(import.meta.dir, "..");
const results: boolean[] = [];
const check = checker("gate", results);
const { base, env, run, src, G, selftest, edit, commits, commit } = await gateFixture();

try {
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
  const phases = await run(["git", "selftest"], join(clone3, "server"), { APAD_NO_FETCH: "1" }), direct = await run([process.execPath, join(clone3, "server", "cli.ts"), "selftest", "--list"], clone3);
  check("there `git selftest` asks for GitHub's checks (tools/hosted-first.ts), from any folder of the clone: the playbook's bin/land runs it as the self-test of a landing", phases.code === 2 && /^hosted-first: ERROR — refused in a test run/m.test(phases.out) && direct.code === 0 && direct.out.includes("gate"), JSON.stringify([phases, direct]).slice(0, 900));
  const C = (...a: string[]) => run(["git", "config", "--local", ...a], clone3); await C("--unset", "alias.selftest"); await C("branch.selftest = x.merge", "refs/heads/selftest");
  await run([process.execPath, join(clone3, "server", "cli.ts"), "agents", "--help"], clone3); const again = await C("--get", "alias.selftest"), other1 = await run(["git", "apad", "selftest", "--list"], clone3);
  check("an apad command also sets it in a checkout that has the hooks already; `git apad <command>` runs any other", again.out.includes("server/cli.ts selftest ") && other1.code === 0 && other1.out.trim() === direct.out.trim(), JSON.stringify([again, other1]).slice(0, 900));
  { // one setting for worktrees on different versions: each checkout's own find-bun.sh says what `git selftest` is there
    const older = join(base, "older"), set = "!f() { here=\"$PWD/tools/githooks\"; . \"$here/find-bun.sh\" && env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_PREFIX \"$BUN\" server/cli.ts selftest \"$@\"; }; f", now = again.out.replace(/\n$/, "");
    await run(["git", "worktree", "add", "-q", older], clone3); const fb = join(older, "tools", "githooks", "find-bun.sh"), is = readFileSync(fb, "utf8"); writeFileSync(fb, is.split("\n").filter((l) => !l.includes("APAD_GIT_SELFTEST")).join("\n"));
    const there = await run(["git", "selftest"], older, { APAD_NO_FETCH: "1" }), here = await run(["git", "selftest"], clone3, { APAD_NO_FETCH: "1" }), bare = await run(["git", "apad", "selftest"], clone3, { APAD_NO_FETCH: "1" });
    check("`git selftest` reads as an older APAD set it, so nothing has to be set anew: a checkout of this version asks GitHub, a worktree on an older one runs its own selftest; `git apad selftest` is the selftest",
      now === set && here.code === 2 && /^hosted-first: ERROR — refused in a test run/m.test(here.out) && [there, bare].every((r) => r.code === 0 && /^apad selftest: PASS/m.test(r.out) && !/hosted-first/.test(r.out)), JSON.stringify([now, here, there, bare]).slice(0, 2000));
    await run(["git", "worktree", "remove", "--force", older], clone3);
  }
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
  await G("update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},agentic-pipeline-playbook`); const n8 = await commits(); const c8 = await G("commit", "-q", "-m", "chore: bump playbook"), n8b = await commits(), c8b = await G("commit", "-q", "-m", "wip: bump playbook");
  mkdirSync(join(src, ".claude", "agents"), { recursive: true }); edit(".claude/agents/r.md", "a role\n"); const c8c = await commit("docs: a role"); await G("reset", "-q", "--hard");
  check("the playbook's pointer alone, or a role file made from it, is refused although this code passed (the suites run the playbook); it passes as `wip:`", n8b === n8 && (await commits()) === n8 + 1 && /no whole selftest and no run of GitHub's checks has passed on this playbook version .* with this code\. Commit it with a subject that starts with `wip:`/.test(c8.out) && !c8c.done && /on this playbook version/.test(c8c.out), c8.out + c8b.out + c8c.out);
  await G("rm", "-q", "--cached", "agentic-pipeline-playbook"); await G("commit", "-q", "-m", "wip: no playbook"); // the runs below have none to stand at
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
    edit("server/new.ts", "export const a = 61;\n", pw); const pf = await selftest(pw, { PLANT: "1" }); await run(["git", "checkout", "-q", v1], nested); const pOther = await selftest(pw, {}, "--failed"), nOther = recorded();
    await run(["git", "checkout", "-q", v2], nested); const pSame = await selftest(pw, {}, "--failed");
    check("`--failed` runs nothing while the playbook stands at another version than the tree names, which uses up nothing; at that version it completes the run", pf.code === 1 && pOther.code === 2 && /ran nothing: the playbook stands at/.test(pOther.out) && !nOther && pSame.code === 0 && recorded(), pf.out + pOther.out + pSame.out);
    await W("reset", "-q", "--hard"); put("templates/a.md", "three\n"); await P("commit", "-qam", "v3"); const v3 = (await P("rev-parse", "HEAD")).out.trim(); await run(["git", "checkout", "-q", "main"], nested); await run(["git", "pull", "-q"], nested); const m = await n();
    const bump = await run([process.execPath, join(pw, "server", "cli.ts"), "playbook", "bump"], pw, { APAD_NO_FETCH: "1", APAD_PLAYBOOK_DIR: "" }), top = (await W("log", "-1", "--format=%s")).out.trim(), names = (await W("ls-tree", "HEAD", "agentic-pipeline-playbook")).out.includes(v3);
    check("`playbook bump` in APAD's own checkout commits the new version and its test files on a topic branch as `wip:`, as no run has seen them yet", await n() === m + 1 && /^wip: bump playbook to /.test(top) && names, JSON.stringify([bump, top, names]));
    { // the portal's two buttons, by their own commands, on main (here `master`, which the gate treats alike) and on no branch: refused, tested, saved
      const press = (id: string) => run(TASKS.find((t) => t.id === id)!.argv({} as any).map((a) => a.replace(APAD_DIR, pw)), pw, { APAD_NO_FETCH: "1", APAD_PLAYBOOK_DIR: "" }), at = async (ref: string) => (await W("ls-tree", ref, "agentic-pipeline-playbook")).out.split(/\s+/)[2], staged = async () => (await W("diff", "--cached", "--name-only", "--ignore-submodules=none")).out.trim().split("\n").join();
      const version = async (m: string, more = () => {}) => { put("CORE.md", `${m}\n`); more(); await P("add", "-A"); await P("commit", "-qm", m); await run(["git", "pull", "-q"], nested); return (await P("rev-parse", "HEAD")).out.trim(); };
      const role = (r: string) => put(`agents/${r}/PROFILE.md`, `# ${r}\nDoes: ${r} work.\nNever: other work.\nTier: small\nTools: read\n`), subject = async () => (await W("log", "-1", "--format=%s")).out.trim();
      put("README.md", "a playbook\n"); put("templates/project/CLAUDE.md", "# c\n"); role("qa"); role("gone"); await version("v4"); mkdirSync(join(pw, ".claude", "agents"), { recursive: true });
      await W("switch", "-q", "-c", "master"); const first = await press("playbook-bump"), tests0 = await press("selftest"), saved0 = await press("playbook-bump"), had = (await W("ls-tree", "-r", "--name-only", "HEAD", ".claude/agents/")).out;
      const walk = async (v: string) => { const n0 = await n(), no = await press("playbook-bump"), kept = await staged(), still = await n() === n0, twice = await press("playbook-bump"), tests = await press("selftest"), yes = await press("playbook-bump"); return { no, kept, still, twice, tests, yes, ok: no.code === 1 && still && twice.code === 1 && /is staged, not committed yet: .*Refused \(CO13\).*run APAD's own tests.*Then bump again/.test(no.out) && tests.code === 0 && !/no record of this run/.test(tests.out) && yes.code === 0 && await at("HEAD") === v && /^chore: bump playbook to /.test(await subject()) && await staged() === "" }; };
      const onMain = await walk(await version("v5", () => rmSync(join(pbk, "agents", "gone"), { recursive: true }))), left = (await W("ls-tree", "-r", "--name-only", "HEAD", ".claude/agents/")).out;
      check("the portal alone saves a new playbook version on main, also when no copied test file changed: refused, everything stays staged, APAD's own tests pass on exactly these files, saved, the file of a role that is gone with it",
        first.code === 1 && tests0.code === 0 && saved0.code === 0 && /gone\.md/.test(had) && onMain.ok && onMain.kept === ".claude/agents/gone.md,agentic-pipeline-playbook" && /qa\.md/.test(left) && !/gone\.md/.test(left), JSON.stringify([first, tests0, saved0, had, onMain, left]));
      // refused, and then the recorded version again: nothing of the other one stays staged, its role file neither
      const was = await at("HEAD"), n1 = await n(); await version("v5b", () => role("late")); const no5 = await press("playbook-bump"), kept5 = await staged(); await run(["git", "checkout", "-q", was], nested); const again5 = await press("playbook-bump"), clean5 = await staged(), quiet5 = await press("playbook-bump"); await run(["git", "checkout", "-q", "-"], nested);
      check("the recorded version again after a refused one: what was staged is taken back, with the role files, nothing is committed, and the answer says so", no5.code === 1 && /late\.md/.test(kept5) && /agentic-pipeline-playbook/.test(kept5) && again5.code === 0 && /already current .*is taken back/.test(again5.out) && clean5 === "" && !existsSync(join(pw, ".claude", "agents", "late.md")) && await n() === n1 && /already current/.test(quiet5.out) && !/taken back/.test(quiet5.out), JSON.stringify([no5, kept5, again5, clean5, quiet5]));
      await W("switch", "-q", "--detach"); const loose = await walk(await version("v6", () => rmSync(join(pbk, "agents", "late"), { recursive: true })));
      check("on no branch it goes the same way, and both answers say that no branch holds the commit", loose.ok && loose.kept === "agentic-pipeline-playbook" && [loose.no, loose.yes].every((r) => /this folder is on no branch/.test(r.out)) && !/on no branch/.test(onMain.no.out + onMain.yes.out), JSON.stringify(loose));
    }
    await G("worktree", "remove", "--force", pw); await G("branch", "-q", "-D", "master");
  }
  await G("switch", "-q", "main"); edit("server/m.ts", "export {};\n"); const cm = await commit("wip: on main");
  const sw = await G("switch", "-q", "-c", "feat/moved"), cm2 = await commit("wip: on main"); await G("switch", "-q", "main");
  await selftest(src); edit("server/m.ts", "export {};\n"); await G("add", "-A"); await selftest(src); const cm3 = await commit("wip: tested"); // also when the code passed
  check("`wip:` on main is refused with the one command that moves the change to a topic branch, and there it passes", !cm.done && /on main unfinished work is never committed\. Run `git switch -c <topic branch>` and commit there/.test(cm.out) && sw.code === 0 && cm2.done && !cm3.done, cm.out + cm2.out + cm3.out);
  await G("reset", "-q", "--hard"); const remote = join(base, "remote.git"); await run(["git", "init", "-q", "--bare", remote], base); await G("remote", "add", "o", remote);
  const pb = await G("push", "-q", "o", "feat/x"), pm = await G("push", "-q", "o", "feat/x:main");
  check("pushing a `wip:` commit to a topic branch passes, to main it is refused", pb.code === 0 && pm.code !== 0 && /main takes no unfinished commit/.test(pm.out), pb.out + pm.out);

  { // ---- GitHub's checks in place of a run here (recordHosted, tools/hosted-first.ts) ----
    const ho = join(base, "hosted"), H = (...a: string[]) => run(["git", ...a], ho); await run(["git", "clone", "-q", src, ho], base); await H("config", "core.hooksPath", "tools/githooks"); const hub = join(base, "hosted.git"); await run(["git", "clone", "-q", "--bare", ho, hub], base); await H("remote", "add", "hub", hub); await H("fetch", "-q", "hub");
    const tip = async () => (await run(["git", "rev-parse", "main"], hub)).out.trim(), store = storeOf(ho), fileOf = (t: string) => join(store, `${codeKey(ho, t)}.json`), ran = (ago = 0) => ({ url: "https://example.invalid/runs/7", started: Date.now() - ago * 1000 });
    await H("switch", "-q", "-c", "feat/h", "hub/main"); edit("server/new.ts", "export const h = 1;\n", ho); const w0 = await commit("wip: h", [], ho), tree = (await H("rev-parse", "HEAD^{tree}")).out.trim();
    // as the playbook's bin/land makes the one commit: on main's newest, these files, a subject of its own
    const land = async () => { await H("reset", "-q", "--soft", "hub/main"); const n = await commits(ho), c = await H("commit", "-q", "-m", "feat: h"), made = (await commits(ho)) === n + 1, p = await H("push", "-q", "hub", "HEAD:main"); return { made, out: c.out + p.out, there: made && await tip() === (await H("rev-parse", "HEAD")).out.trim() }; };
    const at0 = await tip(), no0 = await land(), red: string[] = [];
    mkdirSync(store, { recursive: true }); writeFileSync(fileOf(tree), JSON.stringify({ hosted: "https://example.invalid/runs/7", result: "pass", tree, at: new Date().toISOString(), failed: [], log: null }) + "\n"); const no1 = await land();
    recordHosted(ho, "HEAD~0^{tree}", "pass", ran()); const other = resultFor(ho, tree); // another tree's: main's own
    recordHosted(ho, tree, "fail", ran(60), ["uicheck"]); const no2 = await land(); if (!/failed \(uicheck; GitHub's run: https:\/\/example\.invalid\/runs\/7\)/.test(no2.out)) red.push(no2.out);
    record(ho, tree, "fail", ["planted here"]); const back = recordHosted(ho, tree, "pass", ran(60)), no3 = await land(); if (back?.failed.join() !== "planted here" || !/planted here/.test(no3.out)) red.push(JSON.stringify(back) + no3.out);
    for (const [name, n] of [["nothing", no0], ["by hand", no1], ["red on GitHub", no2], ["a newer failure here", no3]] as const) if (n.made || n.there) red.push(`${name}: ${n.out}`);
    check("main takes nothing without GitHub's green or a whole selftest: no result, one written by hand, another tree's, a red run, a failure here that is newer than the green run", w0.done && !red.length && other === null && await tip() === at0, JSON.stringify([red, other]));
    const taken = recordHosted(ho, tree, "pass", { ...ran(), started: Date.now() + 1000 }), yes = await land(), r = resultFor(ho, tree), rel = await run([process.execPath, join(ho, "tools", "release.ts"), "--dry-run"], ho);
    check("GitHub's green run that began later brings exactly these files to main, and nothing ran here; it leaves no green record, so no release", taken === null && yes.there && r?.hosted === "https://example.invalid/runs/7" && !isGreen(join(ho, ".git"), tree) && !existsSync(join(store, "begun")) && /HEAD is not on origin|has not passed the selftest/.test(rel.out), yes.out + rel.out);
    await H("fetch", "-q", "hub"); await H("remote", "set-url", "origin", hub); await H("fetch", "-q", "origin"); const rel2 = await run([process.execPath, join(ho, "tools", "release.ts"), "--dry-run"], ho); check("a release on GitHub's green alone is refused: it asks for a whole selftest here", /HEAD has not passed the selftest/.test(rel2.out), rel2.out);
    { // only the playbook's version or a role file differs from main: that code has its green, these files do not
      const off: string[] = [], from = tree;
      for (const what of ["pointer", "roles"]) {
        await H("fetch", "-q", "hub"); await H("switch", "-q", "-C", `feat/${what}`, "hub/main");
        if (what === "pointer") await H("update-index", "--add", "--cacheinfo", `160000,${"2".repeat(40)},agentic-pipeline-playbook`); else { mkdirSync(join(ho, ".claude", "agents"), { recursive: true }); writeFileSync(join(ho, ".claude", "agents", "r.md"), "a role\n"); await H("add", "-A", "--", ".claude"); }
        const w = await H("commit", "-q", "-m", "wip: playbook"), t = (await H("rev-parse", "HEAD^{tree}")).out.trim(), was = await tip();
        if (w.code || codeKey(ho, t) !== codeKey(ho, from)) off.push(`${what}: set-up ${w.out}`);
        const no = await land(); if (no.made || no.there || !/on this playbook version/.test(no.out)) off.push(`${what}: committed: ${no.out}`);
        await H("-c", "core.hooksPath=", "commit", "-q", "-m", "feat: h"); const sent = await H("push", "-q", "hub", "HEAD:main"); if (await tip() !== was || !/Refused \(CO13\): in .* feat: h: no whole selftest and no run of GitHub's checks has passed on this playbook version/.test(sent.out)) off.push(`${what}: pushed: ${sent.out}`);
        // a pass here on the other playbook that is newer than GitHub's run does not keep that run's result out
        record(ho, from, "pass"); if (recordHosted(ho, t, "pass", ran(60)) !== null) off.push(`${what}: a failure was given back`);
        const ok = await land(); if (!ok.there) off.push(`${what}: ${ok.out}`);
      }
      check("another playbook version or role file with the code main has: neither the commit nor, past the commit gate, the push to main goes through before GitHub's green for exactly these files, and then both do", !off.length, off.join(" | "));
    }
  }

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

  { // ---- `--failed`: a rerun of only the failed phases completes a run, once (a repository of its own: its store is its own) ----
    const ag = join(base, "again"), A = (...a: string[]) => run(["git", ...a], ag); await run(["git", "clone", "-q", src, ag], base); await A("config", "core.hooksPath", "tools/githooks"); await A("switch", "-q", "-c", "feat/again");
    const gitDir = join(ag, ".git"), rec = () => resultFor(ag, treeOf(ag, true)), greenNow = () => isGreen(gitDir, treeOf(ag, true)), claimed = () => existsSync(join(gitDir, "apad-selftest", "rerun", codeKey(ag, treeOf(ag, true))));
    let n = 100; const code = () => edit("server/new.ts", `export const a = ${++n};\n`, ag), again = (extra: Record<string, string> = {}, ...a: string[]) => selftest(ag, extra, "--failed", ...a), last = (o: string) => o.trim().split("\n").pop()!;
    // refused: nothing ran, and neither the record nor the green record changed
    const refused = async (re: RegExp, extra: Record<string, string> = {}) => { const was = JSON.stringify(rec()), r = await again(extra); return r.code === 2 && /--failed ran nothing: /.test(r.out) && re.test(r.out) && !/PASS|FAIL/.test(r.out) && JSON.stringify(rec()) === was && !greenNow() ? "" : `${re}: ${r.code} ${r.out} ${was} -> ${JSON.stringify(rec())}`; };
    const clean = [await refused(/no failed whole run of this code is on record/)];
    code(); const f1 = await selftest(ag, { PLANT: "1", PLANT_IN: "leak" }), rec1 = rec(), no1 = await commit("feat: x", [], ag), a1 = await again(), rec2 = rec(), ok1 = greenNow(), out1 = rec1?.log ?? "", note = firstFailure(gitDir, treeOf(ag, true));
    check("a whole run that failed in two phases keeps which failed and which passed; its last line, and the commit's refusal, name `selftest --failed`", f1.code === 1 && rec1?.phases?.failed.sort().join() === "gate,leak" && ["qc", "qd", "rules"].every((p) => rec1!.phases!.passed.includes(p)) && !rec1.phases.outside.length && /selftest --failed`/.test(last(f1.out)) && !no1.done && /selftest --failed`/.test(no1.out), JSON.stringify(rec1) + f1.out + no1.out);
    check("`--failed` runs exactly those phases; they pass → the record is green for the code and the tree, says a rerun completed it, keeps the first failure's checks and output, and the verdict line says so",
      a1.code === 0 && /PASS — [^\n]*only the phases that failed before: (leak,gate|gate,leak)\)[^\n]*completes the whole run of [^\n]*Failed first: planted in leak; planted check/.test(a1.out) && rec2?.result === "pass" && rec2.rerun?.failed.join() === rec1!.failed.join() && rec2.rerun.log === out1 && existsSync(out1) && ok1 && note?.log === out1 && note.failed.join() === "planted in leak,planted check" && claimed(), a1.out + JSON.stringify([rec2, note, ok1, claimed()]));
    const byCount = Number((a1.out.match(/PASS — (\d+)\//) ?? [])[1]), whole = Number((f1.out.match(/\/(\d+) checks/) ?? [])[1]); check("the phases that had passed did not run again", whole - byCount === 3, `${whole} ${byCount}`);
    const c = await commit("feat: completed", [], ag); edit("agent/STATUS.md", "# STATUS\nafter\n", ag); const cd = await commit("docs: after", [], ag);
    check("the commit gate takes a completed record, for a later change of documents too; that other tree has no green record of its own", c.done && cd.done && !greenNow() && isGreen(gitDir, (await A("rev-parse", "HEAD~1^{tree}")).out.trim()), c.out + cd.out);
    for (let i = 0; i < 12; i++) keepOutput(ag, `run ${i}`); check("the first failure's output outlives later outputs", existsSync(out1), out1);
    clean.push(await refused(/the newest whole selftest of this code passed/));

    code(); await selftest(ag, { PLANT: "1" }); edit("agent/STATUS.md", "# STATUS\nother\n", ag); clean.push(await refused(/the documents are not those of the run that failed/)); await A("checkout", "-q", "--", "agent/STATUS.md");
    code(); clean.push(await refused(/no failed whole run of this code/));
    const f4 = await selftest(ag, { PLANT_IN: "leak,rules,qc,qd" }); clean.push(await refused(/4 phases failed, .* at most 3/)); if (/--failed`/.test(f4.out)) clean.push("four phases: named --failed " + f4.out);
    code(); await selftest(ag, { PLANT_IN: "leak,rules,qc" }); const three = await again(); if (three.code !== 0 || !greenNow()) clean.push("three phases: " + three.out);
    code(); const fo = await selftest(ag, { PLANT_IN: "leak,outside" }); clean.push(await refused(/belongs to the run as a whole \(planted outside\)/)); if (!/only a whole run clears this code/.test(last(fo.out))) clean.push("outside: " + fo.out);
    code(); await selftest(ag, { PLANT_IN: "leak", PLANT_THROW: "1" }); clean.push(await refused(/as a whole \(fatal: planted crash\)/));
    code(); await selftest(ag, { PLANT: "1", PLANT_EDIT: "1" }); await A("clean", "-qfd", ".claude"); clean.push(await refused(/no failed whole run of this code/));
    code(); await selftest(ag, { PLANT: "1" }, "--only", "gate"); clean.push(await refused(/no failed whole run of this code/));
    const both = await again({}, "--only", "gate"); if (both.code !== 2 || !/goes with -v only/.test(both.out)) clean.push("with --only: " + both.out);
    code(); await selftest(ag, { PLANT: "1" }); { // what the record says of the run that failed: its Bun, its system, its phases
      const f = join(gitDir, "apad-selftest", readdirSync(join(gitDir, "apad-selftest")).filter((x) => { try { return JSON.parse(readFileSync(join(gitDir, "apad-selftest", x), "utf8")).tree === rec()?.tree; } catch { return false; } })[0]), was = readFileSync(f, "utf8");
      for (const [change, re] of [[{ pinned: false }, /not on the pinned Bun/], [{ system: "other-x64" }, /on another system \(other-x64\)/], [{ phases: undefined }, /does not say which phases failed/]] as const) { writeFileSync(f, seal(basename(f, ".json"), { ...unseal(basename(f, ".json"), was), ...change })); clean.push(await refused(re)); }
      writeFileSync(f, was);
    }
    check("`--failed` runs nothing and changes no record, saying why: no failed run, changed code, a changed document, a newer pass, more than three phases (three pass), a failure outside every phase, a crash, files changed during the first run, a partial first run, another Bun, another system, an older record; not beside --only", clean.every((x) => !x), clean.filter(Boolean).join(" || "));

    const pin = join(base, "again-pin"); await run(["git", "clone", "-q", src, pin], base); edit("server/bun.version", "9.9.9\n", pin); await selftest(pin, { PLANT: "1" }); const rp = await selftest(pin, {}, "--failed");
    check("a first run on another Bun than the pinned one is recorded as such and cannot be completed", rp.code === 2 && /not on the pinned Bun/.test(rp.out) && resultFor(pin, treeOf(pin, true))?.result === "fail", rp.out);

    // once only
    const twice: string[] = []; code(); await selftest(ag, { PLANT: "1" }); const s1 = await again({ PLANT: "1" }), refuse2 = await commit("feat: red", [], ag);
    if (s1.code !== 1 || !/only a whole run that passes clears this code/.test(last(s1.out)) || rec()?.result !== "fail" || refuse2.done || /--failed/.test(refuse2.out)) twice.push(s1.out + refuse2.out);
    twice.push(await refused(/already had its one rerun/)); await selftest(ag, { PLANT: "1" }); twice.push(await refused(/already had its one rerun/));
    const w = await selftest(ag); if (w.code !== 0 || !greenNow() || claimed() || firstFailure(gitDir, treeOf(ag, true))) twice.push("a whole pass: " + w.out);
    check("a rerun that fails too leaves a plain failure: no second rerun, also not after another whole run that failed; a whole run that passes clears it", twice.every((x) => !x), twice.filter(Boolean).join(" || "));

    const odd: string[] = []; code(); await selftest(ag, { PLANT: "1" });
    { const k = await again({ PLANT_EDIT: "1" }); if (k.code !== 1 || !/files changed while it ran/.test(k.out) || !/is not completed/.test(k.out) || rec()?.result === "pass") odd.push("files changed: " + k.out); await A("clean", "-qfd", ".claude"); odd.push(await refused(/already had its one rerun/)); }
    code(); await selftest(ag, { PLANT_IN: "leak" }); { const k = await again({ PLANT_MUTE: "leak" }); if (k.code !== 1 || !/no check ran in leak/.test(k.out) || greenNow()) odd.push("a phase without a check: " + k.out); }
    code(); await selftest(ag, { PLANT_IN: "leak" }); { const k = await again({ PLANT_IN: "outside" }); if (k.code !== 1 || greenNow() || rec()?.result !== "fail") odd.push("a failure outside the phases: " + k.out); }
    check("a rerun whose files changed, in which a failed phase made no check, or with a failure outside its phases, completes nothing", odd.every((x) => !x), odd.filter(Boolean).join(" || "));
    // stopped from outside: its temp folder stays (Windows ends a program with exit code 1, so there the run around it tells no stop and removes the folder)
    const stop = async (cwd: string, ...a: string[]) => { const k = await selftest(cwd, { PLANT_KILL: "1" }, ...a); rmSync((k.out.match(/may still use it: (.+)/) ?? [, join(base, "none")])[1]!.trim(), { recursive: true, force: true }); return k; };
    { code(); await selftest(ag, { PLANT: "1" }); const k = await stop(ag, "--failed"), no = await refused(/already had its one rerun, which is still running, was stopped or failed/);
      check("a rerun stopped from outside has used the one rerun: the code stays failed", k.code !== 0 && (process.platform === "win32" || /the one rerun this code gets is used/.test(k.out)) && !no && rec()?.result === "fail", k.out + no); }
    // two at once: the first is held in its middle by a file, until the second has ended
    const held = async (name: string, second: () => Promise<{ code: number | null; out: string }>) => { code(); await selftest(ag, { PLANT: "1" }); const go = join(base, name), one = again({ PLANT_HOLD: go }); await until(() => existsSync(`${go}.here`)); const two = await second(); writeFileSync(go, ""); return { one: await one, two }; };
    const t1 = await held("go1", () => again()), g1 = greenNow() && rec()?.rerun?.failed.join() === "planted check";
    check("two reruns of one code at once: one runs and completes it, the other runs nothing", t1.two.code === 2 && /ran nothing/.test(t1.two.out) && t1.one.code === 0 && g1, t1.one.out + t1.two.out);
    const t2 = await held("go2", () => selftest(ag, { PLANT: "1", PLANT_IN: "qc" })), r2f = rec(), g2 = greenNow(), t3 = await held("go3", () => selftest(ag)), r3 = rec();
    check("a whole run that ends while a rerun of the same code goes on decides: its failure stays a failure, its pass a plain pass", t2.one.code === 1 && /another run of this code ended meanwhile/.test(t2.one.out) && r2f?.result === "fail" && r2f.failed.length === 2 && !g2 && t3.one.code === 1 && r3?.result === "pass" && !r3.rerun && greenNow(), t2.one.out + JSON.stringify(r2f) + t3.one.out + JSON.stringify(r3));

    { // the ordinary case, as a person meets it: one check slipped, nothing was touched, the command is the one the last line names
      code(); const cli = (...a: string[]) => run([process.execPath, join(ag, "server", "cli.ts"), "selftest", ...a], ag, { APAD_NO_FETCH: "1" }), f = await run([process.execPath, join(ag, "server", "cli.ts"), "selftest"], ag, { APAD_NO_FETCH: "1", PLANT_IN: "qc" });
      const named = (last(f.out).match(/`(?:\.\/apad|apad\.cmd) selftest ([^`]+)`/) ?? [])[1] ?? "", a = await cli(...named.split(" ")), c = await commit("feat: a slip", [], ag);
      check("one failed check in one phase, nothing changed: the last line of the failed run names `selftest --failed`, that command completes the run straight away, and the commit passes", f.code === 1 && named === "--failed" && a.code === 0 && /PASS — [^\n]*only the phases that failed before: qc\)[^\n]*completes the whole run/.test(a.out) && rec()?.result === "pass" && c.done && isGreen(gitDir, (await A("rev-parse", "HEAD^{tree}")).out.trim()), f.out + a.out + c.out);
    }
    code(); await selftest(ag, { PLANT_IN: "leak", PLANT_TIMED: "1" }); { const k = await again({ PLANT_TIMED: "1" }); check("a check whose name holds a time or a count is known again in the rerun", k.code === 0 && greenNow(), k.out); }
    code(); await selftest(ag, { PLANT_IN: "leak" }); { const k = await again({ PLANT_OTHER: "leak" }), bad = k.code !== 1 || !/what failed first did not run again: planted in leak\. Run the whole selftest/.test(k.out) || greenNow() || rec()?.result !== "fail" ? k.out : "";
      code(); await selftest(ag, { PLANT_BROKE: "leak" }); const b = await again(); check("a rerun in which the check that failed did not run again completes nothing; a phase that broke off has no such check, and running to its end completes it", !bad && b.code === 0 && greenNow(), bad + b.out); }

    const stopped: string[] = []; code(); await selftest(ag, { PLANT: "1" }); const st = await stop(ag); if (st.code === 0) stopped.push(st.out); stopped.push(await refused(/a newer whole run of this code was stopped before it left a result/)); if (claimed()) stopped.push("the refusal used up the rerun");
    const sf = await selftest(ag, { PLANT_IN: "leak" }), sa = await again(); if (!/selftest --failed`/.test(last(sf.out)) || sa.code !== 0 || !greenNow()) stopped.push("a run that ended after it: " + sf.out + sa.out);
    check("a whole run stopped before it left a result makes the failure before it one that no rerun completes; the next whole run that ends counts again", stopped.every((x) => !x), stopped.filter(Boolean).join(" || "));
    const ag2 = join(base, "again-2"), twin = () => cpSync(join(ag, "server", "new.ts"), join(ag2, "server", "new.ts")); await A("worktree", "add", "-q", "--detach", ag2); // the same files in another checkout
    const t4 = await held("go4", () => { twin(); return stop(ag2); }); check("nor is a run completed when a whole run began in another worktree and was stopped while its rerun went on", t4.one.code === 1 && /a newer whole run of this code has begun/.test(t4.one.out) && rec()?.result === "fail" && !greenNow(), t4.one.out);

    const same: string[] = []; code(); await selftest(ag, { PLANT_IN: "leak" }); const s2 = await selftest(ag, { PLANT_IN: "leak,qc" }), sr = await again(); same.push(await refused(/^apad selftest: --failed ran nothing: leak also failed in the whole run before, so this is no slip\. Run the whole selftest\n$/)); if (/--failed`/.test(s2.out) || claimed()) same.push(s2.out + sr.out);
    code(); await selftest(ag, { PLANT_IN: "leak" }); edit("agent/STATUS.md", "# STATUS\ntwice\n", ag); await selftest(ag, { PLANT_IN: "leak" }); same.push(await refused(/leak also failed in the whole run before/)); await A("checkout", "-q", "--", "agent/STATUS.md");
    check("`--failed` refuses, in one plain line, when a phase also failed in the whole run before it on this code, with other documents too", same.every((x) => !x), same.filter(Boolean).join(" || "));

    { // one rerun a code, and the first failure stays, also when the completed code fails later
      code(); const f = await selftest(ag, { PLANT_IN: "leak" }), first = rec()?.log ?? "", a = await again(), mid = claimed(); await selftest(ag, { PLANT: "1" }); const b = await again(); for (let i = 0; i < 12; i++) keepOutput(ag, `run ${i}`);
      check("a code whose run a rerun completed gets no second rerun when it fails later", a.code === 0 && mid && b.code === 2 && /already had its one rerun/.test(b.out) && rec()?.result === "fail", f.out + a.out + b.out);
      check("the output a green record names outlives later outputs, also when no result names it any more", first !== "" && existsSync(first) && firstFailure(gitDir, treeOf(ag, true))?.log === first && rec()?.log !== first, first);
      await selftest(ag); check("a whole run that passes gives the code its rerun back", !claimed() && rec()?.result === "pass");
    }
    { // an error at the end, and another checkout's failure at every moment of the completion
      const file = join(gitDir, "apad-green"), phases = { failed: ["gate"], passed: ["leak"], outside: [] }; code(); await selftest(ag, { PLANT: "1" }); const was = JSON.stringify(rec()); rmSync(file, { force: true }); mkdirSync(file); const k = await again(); rmSync(file, { recursive: true });
      check("an error while the completed run is recorded leaves the failure as it was and no green record", k.code === 1 && /is not completed/.test(k.out) && JSON.stringify(rec()) === was && !greenNow(), k.out + JSON.stringify(rec()));
      { // a full disk takes no new file: the failure comes back as the very file it was
        code(); const tree = treeOf(ag, true); record(ag, tree, "fail", ["planted check"], null, phases); const b = beginRerun(ag, tree), f = join(gitDir, "apad-selftest", `${codeKey(ag, tree)}.json`), id = statSync(f, { bigint: true }).ino, green = join(gitDir, "apad-selftest", "green"); let why = "";
        renameSync(green, `${green}-kept`); writeFileSync(green, ""); try { if (!("why" in b)) completeRerun(ag, tree, b); } catch (e) { why = (e as Error).message; } finally { rmSync(green); renameSync(`${green}-kept`, green); }
        check("an error after the failure was moved away puts back the same file, not a new one, which a full disk would not take", why !== "" && existsSync(f) && statSync(f, { bigint: true }).ino === id && rec()?.result === "fail" && !greenNow(), `${why} ${existsSync(f)}`);
      }
      const bad: string[] = [], spawnSync = Bun.spawnSync; let landed = 0;
      for (let at = 1, more = true; more && at < 40; at++) {
        code(); twin(); const tree = treeOf(ag, true); if (treeOf(ag2, true) !== tree) { bad.push("not one tree"); break; }
        record(ag, tree, "fail", ["planted check"], null, phases); const b = beginRerun(ag, tree); if ("why" in b) { bad.push(b.why); break; }
        let calls = 0; more = false; // the other checkout's whole run fails right before the at-th git command of the completion
        (Bun as any).spawnSync = (...a: any[]) => { if (++calls === at) { more = true; landed++; (Bun as any).spawnSync = spawnSync; record(ag2, tree, "fail", ["planted elsewhere"], null, phases); } return (spawnSync as any)(...a); };
        let why: string | null = ""; try { why = completeRerun(ag, tree, b); } catch (e) { why = (e as Error).message; } finally { (Bun as any).spawnSync = spawnSync; }
        const now = resultFor(ag2, tree), green = isGreen(gitDir, tree);
        if (more ? !why || now?.failed.join() !== "planted elsewhere" || green : why !== null || now?.result !== "pass" || !green) bad.push(`at ${at}: ${why} ${now?.result} ${now?.failed} green ${green}`);
      }
      check("a whole run in another worktree that fails at any moment of the completion decides: its failure stands, and the tree has no green record", !bad.length && landed > 2, `${landed} ` + bad.join(" || "));
      { // the other checkout's whole run has just left its result, and writes its green record right before the completion compares the failure it moved away with the one it began from
        code(); twin(); const tree = treeOf(ag, true); record(ag, tree, "fail", ["planted check"], null, phases); const b = beginRerun(ag, tree); let looked = 0, why: string | null = "why" in b ? b.why : "";
        record(ag2, tree, "pass"); if (!("why" in b)) why = completeRerun(ag, tree, { first: b.first, get raw() { looked++; recordGreen(ag2, tree); return b.raw; } });
        check("a whole run in another worktree that passed just before the completion keeps its result and the green record it still writes", looked === 1 && !!why && resultFor(ag2, tree)?.result === "pass" && isGreen(gitDir, tree), `${looked} ${why} ${resultFor(ag2, tree)?.result} green ${isGreen(gitDir, tree)}`);
      }
      await A("worktree", "remove", "--force", ag2);
    }
    if (process.platform === "win32") { // another program holds the result; the first pause of the write is the event that makes it let go
      code(); const tree = treeOf(ag, true); record(ag, tree, "fail", ["one"]); const f = join(gitDir, "apad-selftest", `${codeKey(ag, tree)}.json`), go = join(base, "let-go");
      const h = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$f = [System.IO.File]::Open($env:F, 'Open', 'ReadWrite', 'None'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); while (-not [System.IO.File]::Exists($env:GO)) { [System.Threading.Thread]::Sleep(20) }; $f.Close()"], { stdout: "pipe", stderr: "ignore", env: { ...env, F: f, GO: go }, windowsHide: true } as any);
      const wait = Atomics.wait; let pauses = 0, why = "";
      try {
        await (h.stdout as ReadableStream).getReader().read();
        (Atomics as any).wait = (a: Int32Array, at: number, v: number, ms = 0) => { pauses++; writeFileSync(go, ""); for (;;) { try { readFileSync(f); break; } catch { if (h.exitCode !== null) break; wait(a, at, v, 20); } } return wait(a, at, v, ms); };
        record(ag, tree, "fail", ["two"]);
      } catch (e) { why = (e as Error).message; } finally { Atomics.wait = wait; writeFileSync(go, ""); await h.exited; }
      check("a result that another program holds for a moment is written all the same (Windows)", !why && pauses > 0 && rec()?.failed.join() === "two", `${pauses} ${why}`);
    }
    check("no part of a record is left in the store", !readdirSync(join(gitDir, "apad-selftest")).some((x) => /tmp|away/.test(x)), readdirSync(join(gitDir, "apad-selftest")).join());
  }

  // ---- the kept output's bounds, a run stopped from outside, other repositories ----
  if (process.platform !== "win32") { const k = await selftest(src, { PLANT_KILL: "1" }), f = (k.out.match(/its output is kept: ([^;]+);/) ?? [])[1] ?? ""; check("a run stopped from outside keeps its output too", f !== "" && /^stopped \(SIGKILL\)\n[^]*about to stop/.test(readFileSync(f, "utf8")), k.out); rmSync((k.out.match(/may still use it: (.+)/) ?? [, join(base, "none")])[1]!.trim(), { recursive: true, force: true }); }
  edit("server/new.ts", "export const a = 91;\n"); const rk = await selftest(src, { PLANT: "1" }), own = resultFor(src, treeOf(src, true))?.log ?? "", named = new Set(readdirSync(storeOf(src)).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(storeOf(src), n), "utf8"))).map((r) => r.log ?? r.rerun?.log).filter(Boolean).map((f: string) => basename(f)));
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
