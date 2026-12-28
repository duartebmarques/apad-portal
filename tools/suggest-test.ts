// bun tools/suggest-test.ts [-v] — D108 the playbook's own local changes (~5 s, selftest phase `suggest`, both systems):
// combining them with newer GitHub versions (no model: rebase, a kept copy, a clash changes nothing), dropping what GitHub
// already has, and sending them as one suggestion when this computer may not push (a stand-in GitHub API + local bare
// repositories for the git side). Temp folders only; no network, no model tokens.
import "./help";
import { checker, testGit } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubStandIn } from "./github-standin";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1";

const results: boolean[] = [];
const check = checker("suggest", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-sug-")));
const ID = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
Object.assign(process.env, ID, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(base, "gitconfig") });
writeFileSync(join(base, "gitconfig"), "[init]\n\tdefaultBranch = master\n[protocol \"file\"]\n\tallow = always\n[user]\n\tname = t\n\temail = t@example.invalid\n");
const g = (dir: string, ...a: string[]) => testGit(["-C", dir, ...a], { env: process.env });
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const gh = githubStandIn();

try {
  const PB = await import("../server/playbook");
  const SG = await import("../server/suggest");
  // GitHub = a folder of bare repositories; "upstream" = the playbook's repository, "other" = a second computer
  const hub = join(base, "hub"); mkdirSync(join(hub, "keeper"), { recursive: true });
  process.env.APAD_TEST_GITHUB_BASE = hub; process.env.APAD_TEST_GITHUB_API = gh.url;
  const bare = join(hub, "keeper", "apad-playbook.git");
  g(base, "init", "-q", "--bare", bare);
  const other = join(base, "other"); g(base, "clone", "-q", bare, other);
  writeFileSync(join(other, "README.md"), "# playbook\n"); writeFileSync(join(other, "rules.md"), "- R1 one\n- R2 two\n- R3 three\n");
  g(other, "add", "-A"); g(other, "commit", "-qm", "first"); g(other, "push", "-q", "origin", "master");
  const pb = join(base, "pb"); g(base, "clone", "-q", bare, pb);
  const up = (file: string, text: string, msg: string) => { writeFileSync(join(other, file), text); g(other, "add", "-A"); g(other, "commit", "-qm", msg); g(other, "push", "-q", "origin", "master"); };
  const local = (file: string, text: string, msg: string) => { writeFileSync(join(pb, file), text); g(pb, "add", "-A"); g(pb, "commit", "-qm", msg); };
  const state = async () => PB.playbookState(true, pb);
  const backups = () => g(pb, "for-each-ref", "--format=%(refname)", "refs/apad/backup/").out.split("\n").filter(Boolean).length;

  // 1. a local commit + a newer version that touch different lines → both, local on top, a copy kept
  local("notes.md", "a local lesson\n", "docs: a local lesson");
  up("rules.md", "- R1 one, sharper\n- R2 two\n- R3 three\n", "docs: sharpen R1");
  let st = await state();
  const busy = await PB.autoUpdate(st, true);
  check("an open playbook session: nothing moves, the reason says so", !!busy && "why" in busy && /after the playbook session ends/.test(busy.why) && g(pb, "rev-list", "--count", "HEAD..@{u}").out === "1", JSON.stringify(busy));
  const a1 = await PB.autoUpdate(st);
  check("local commits + newer versions: combined by itself (rebase), the local commit on top, a copy of the state before kept",
    !!a1 && "updated" in a1 && /1 change saved here but not shared yet kept on top/.test(a1.updated) && g(pb, "rev-list", "--count", "HEAD..@{u}").out === "0" && g(pb, "rev-list", "--count", "@{u}..HEAD").out === "1"
    && g(pb, "rev-list", "--merges", "--count", "HEAD").out === "0" && read(join(pb, "rules.md")).includes("sharper") && read(join(pb, "notes.md")) === "a local lesson\n" && backups() === 1, JSON.stringify(a1));

  // 2. a clash: everything stays as it was
  local("rules.md", "- R1 one, mine\n- R2 two\n- R3 three\n", "docs: my R1");
  up("rules.md", "- R1 one, theirs\n- R2 two\n- R3 three\n", "docs: their R1");
  const head2 = g(pb, "rev-parse", "HEAD").out;
  const a2 = await PB.autoUpdate(await state());
  check("a clash: nothing changes (same commit, same files, no git step left open), the reason says it clashes",
    !!a2 && "why" in a2 && /clash/.test(a2.why) && !/session/.test(a2.why) && g(pb, "rev-parse", "HEAD").out === head2 && g(pb, "status", "--porcelain").out === "" && read(join(pb, "rules.md")).includes("mine") && !existsSync(join(pb, ".git", "rebase-merge")), JSON.stringify(a2));
  { const c = await PB.combine(await state(), false); check("a clash of what is saved here: the button's answer leads to the Playbook sync", !c.ok && /clash/.test(c.why) && c.sync === true, JSON.stringify(c)); }
  g(pb, "reset", "-q", "--hard", "HEAD~1"); // the test drops its clashing commit

  { // what the Playbook sync is told, and when the page leads to it
    const S = join(base, "left"); g(base, "clone", "-q", bare, S); const see = async () => { const l = await PB.playbookLeft(S); return [l.mid, l.aside, await PB.needsSync(await PB.playbookState(false, S))].join(); }, seen = [await see()];
    writeFileSync(join(S, "README.md"), "# mine\n"); seen.push(await see()); g(S, "stash", "push", "-q", "-m", "mine"); seen.push(await see()); g(S, "stash", "drop", "-q");
    writeFileSync(join(S, "README.md"), "# mine\n"); g(S, "stash", "push", "-q", "-m", "APAD: before bringing in newer versions"); seen.push(await see()); g(S, "stash", "drop", "-q");
    writeFileSync(join(S, ".git", "CHERRY_PICK_HEAD"), `${g(S, "rev-parse", "HEAD").out}\n`); seen.push(await see()); rmSync(S, { recursive: true, force: true });
    const w = (mid: boolean, aside: boolean) => PB.leftWords({ mid, aside }); check("the Playbook sync is told of an unfinished step and of work that is still set aside, a stash of the user's own is none; the page leads to it for these and for lessons that are not saved",
      seen.join(" ") === "false,false,false false,false,true false,false,false false,true,true true,false,true" && w(false, false) === "" && /unfinished step/.test(w(true, false)) && /set aside in git's stash .*drop nothing/.test(w(false, true)), JSON.stringify(seen)); }

  // 3. uncommitted work: never by itself; the button's combine keeps it, a clash with it changes nothing
  writeFileSync(join(pb, "notes.md"), "a local lesson\nand an unsaved line\n"); writeFileSync(join(pb, "new.md"), "an untracked file\n");
  st = await state();
  const a3 = await PB.autoUpdate(st);
  const c3 = await PB.combine(await state(), true);
  check("uncommitted changes: not taken by itself (the reason says why; its button stands beside it on the page); the button combines and keeps them, untracked files too",
    !!a3 && "why" in a3 && /not brought in by itself because of your 2 unsaved changes here$/.test(a3.why) && c3.ok && read(join(pb, "notes.md")).includes("unsaved") && read(join(pb, "new.md")) === "an untracked file\n" && read(join(pb, "rules.md")).includes("theirs")
    && g(pb, "rev-list", "--count", "HEAD..@{u}").out === "0" && g(pb, "stash", "list").out === "", JSON.stringify({ a3, c3 }));
  up("notes.md", "a local lesson\ntheir different line\n", "docs: a clashing notes line");
  g(pb, "fetch", "-q");
  const before = { head: g(pb, "rev-parse", "HEAD").out, notes: read(join(pb, "notes.md")), status: g(pb, "status", "--porcelain").out };
  const c4 = await PB.combine(await state(), true);
  check("uncommitted changes that clash: everything as it was (commit, files, status), nothing left in the stash",
    !c4.ok && /clash/.test(c4.why) && c4.sync === true && g(pb, "rev-parse", "HEAD").out === before.head && read(join(pb, "notes.md")) === before.notes && g(pb, "status", "--porcelain").out === before.status && g(pb, "stash", "list").out === "", JSON.stringify({ c4, before }));
  g(pb, "checkout", "-q", "--", "notes.md"); rmSync(join(pb, "new.md"));

  // 3b. the scan's update and the button at the same moment: one after the other, never two git steps at once
  g(pb, "reset", "-q", "--hard", "@{u}"); local("later.md", "later\n", "docs: later"); up("rules.md", "- R1 one, theirs\n- R2 two\n- R3 three, again\n", "docs: R3 again");
  const stB = await state(), [cc1, cc2] = await Promise.all([PB.combine(stB, false), PB.autoUpdate(stB)]);
  check("two combines at once: both finish, the playbook is combined once (no git step left open, nothing lost)", cc1.ok && !!cc2 && g(pb, "rev-list", "--count", "HEAD..@{u}").out === "0" && g(pb, "rev-list", "--count", "@{u}..HEAD").out === "1"
    && read(join(pb, "later.md")) === "later\n" && !existsSync(join(pb, ".git", "rebase-merge")) && g(pb, "status", "--porcelain").out === "", JSON.stringify({ cc1, cc2 }));
  g(pb, "reset", "-q", "--hard", "@{u}"); // start the next part from GitHub's version

  // 4. who may push, and the suggestion
  gh.repo("keeper", "apad-playbook", { private: false, permissions: { push: false } });
  gh.setLogin("helper-user");
  gh.onFork((from, to) => { const d = join(hub, to.owner.login); mkdirSync(d, { recursive: true }); g(base, "clone", "-q", "--bare", bare, join(d, `${to.name}.git`)); });
  const TOKEN = `${"gh" + "p_"}fake${"S".repeat(36)}`, A = { token: TOKEN, from: "settings" as const };
  local("lesson.md", "- L1 WHEN x -> y. Why: z.\n", "docs(lesson): a generic lesson");
  const upInfo = await SG.upstreamOf(pb);
  const r0 = await SG.pushRight(pb, A, upInfo);
  check("who may push is GitHub's answer for the signed-in account (here: no)", upInfo?.owner === "keeper" && upInfo.repo === "apad-playbook" && upInfo.branch === "master" && r0.right === "no", JSON.stringify({ upInfo, r0 }));
  up("extra.md", "extra\n", "docs: extra"); g(pb, "fetch", "-q"); // diverged: a local commit and a newer version
  const rN = await SG.pushRight(pb, null, upInfo);
  check("without a GitHub sign-in: git's own sign-in decides, and a diverged playbook still counts as may push (nothing is sent)", rN.right === "yes" && g(pb, "rev-list", "--count", "HEAD..@{u}").out === "1"
    && g(bare, "rev-parse", "master").out === g(other, "rev-parse", "HEAD").out, JSON.stringify(rN));
  const sstate = join(base, "state"); mkdirSync(sstate);
  const pv = await SG.preview(pb, A, sstate);
  check("the preview lists the local commits, their authors and only their change (not GitHub's newer one); nothing open yet", pv.commits.length === 1 && /a generic lesson/.test(pv.commits[0].subject) && pv.authors.join() === "t <t@example.invalid>" && /lesson\.md/.test(pv.stat) && !/extra\.md/.test(pv.stat) && pv.open === null && pv.right === "no", JSON.stringify(pv));
  writeFileSync(join(pb, "dirty.md"), "x\n");
  const sd = await SG.send(pb, A, sstate, { title: "t", body: "" });
  rmSync(join(pb, "dirty.md"));
  const s0 = await SG.send(pb, null, sstate, { title: "t", body: "" });
  check("not sent: with unsaved changes, or without a GitHub sign-in (plain reasons)", !sd.ok && /unsaved/.test(sd.why) && sd.sync === true && !s0.sync && !s0.ok && /GitHub sign-in/.test(s0.why), JSON.stringify({ sd, s0 }));
  const sh0 = await SG.send(pb, A, sstate, { title: "t", body: "", head: "0".repeat(40) });
  check("not sent: the commits changed since the dialog showed them", !sh0.ok && /changed since/.test(sh0.why) && gh.pulls.length === 0, JSON.stringify(sh0));
  const s1 = await SG.send(pb, A, sstate, { title: "A generic lesson", body: "- what and why", head: pv.head });
  const forkHead = g(join(hub, "helper-user", "apad-playbook.git"), "rev-parse", `refs/heads/${SG.SUGGEST_BRANCH}`).out;
  check("sent: a fork under the user's account, the local commits on its suggestion branch, one pull request with the user's title and text",
    s1.ok && !s1.updated && /\/keeper\/apad-playbook\/pull\/1$/.test(s1.url) && forkHead === g(pb, "rev-parse", "HEAD").out && gh.pulls.length === 1 && gh.pulls[0].title === "A generic lesson" && gh.pulls[0].head === `helper-user:${SG.SUGGEST_BRANCH}` && gh.pulls[0].base === "master",
    JSON.stringify({ s1, forkHead, pulls: gh.pulls }));
  local("lesson.md", "- L1 WHEN x -> y. Why: z, sharper.\n", "docs(lesson): sharpen");
  const s2 = await SG.send(pb, A, sstate, { title: "A sharper lesson", body: "now sharper" });
  check("sent again: the open suggestion is updated (same pull request, the new commit on the branch, the new title and text)", s2.ok && s2.updated && s2.url === (s1.ok ? s1.url : "") && gh.pulls.length === 1 && gh.pulls[0].title === "A sharper lesson" && gh.pulls[0].body === "now sharper"
    && g(join(hub, "helper-user", "apad-playbook.git"), "rev-parse", `refs/heads/${SG.SUGGEST_BRANCH}`).out === g(pb, "rev-parse", "HEAD").out && SG.loadSent(sstate)?.url === (s1.ok ? s1.url : ""), JSON.stringify(s2));
  check("the token went only to the GitHub API (never into a request elsewhere or a git remote setting)", gh.seen.every((x) => x.host === "api") && !read(join(pb, ".git", "config")).includes(TOKEN) && !g(pb, "remote", "-v").out.includes("helper-user"), "");
  gh.repo("keeper", "apad-playbook", { private: false, permissions: { push: true } });
  const r1 = await SG.pushRight(pb, A, upInfo);
  check("who may push is kept for a while (10 minutes), then asked again", r1.right === "no", JSON.stringify(r1));

  // 5. the maintainers squash-merge the suggestion: the local commits go by themselves
  writeFileSync(join(other, "lesson.md"), "- L1 WHEN x -> y. Why: z, sharper.\n"); g(other, "add", "-A"); g(other, "commit", "-qm", "docs(lesson): a generic lesson (#1)"); g(other, "push", "-q", "origin", "master");
  up("rules.md", "- R1 one, theirs\n- R2 two, later\n- R3 three\n", "docs: a later change on top"); // GitHub moved on after the merge
  gh.pulls[0].state = "closed"; // merged
  const pv5 = await SG.preview(pb, A, sstate);
  const st5 = await state(), a5 = await PB.autoUpdate(st5); // the fetch result is named when the check fails (intermittent on Windows hosted runners)
  check("after the suggestion is merged (and GitHub moved on): it is no longer shown as open; the local commits are dropped, the playbook is GitHub's version again", pv5.open === null && SG.loadSent(sstate) === null && !!a5 && "updated" in a5 && g(pb, "rev-parse", "HEAD").out === g(pb, "rev-parse", "@{u}").out && g(pb, "status", "--porcelain").out === "", JSON.stringify({ a5, offline: st5.offline, fetchError: st5.fetchError, ahead: st5.ahead, behind: st5.behind, git: g(pb, "version").out }));

  // 6. D84: the background fetch never opens a window, also when the repository asks for a sign-in: Git Credential
  // Manager is told not to ask (GCM_INTERACTIVE, credential.interactive), no askpass program runs
  { const auth = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("sign in", { status: 401, headers: { "www-authenticate": 'Basic realm="x"' } }) });
    const rec = join(base, "cred.txt"), asked = join(base, "askpass.txt"), fwd = (p: string) => p.replace(/\\/g, "/");
    const askpass = join(base, process.platform === "win32" ? "askpass.cmd" : "askpass.sh");
    writeFileSync(askpass, process.platform === "win32" ? `@echo asked>>"${asked}"\r\n` : `#!/bin/sh\necho asked >> '${asked}'\n`, { mode: 0o755 });
    const before = g(pb, "remote", "get-url", "origin").out;
    g(pb, "remote", "set-url", "origin", `http://127.0.0.1:${auth.port}/apad-playbook.git`);
    g(pb, "config", "credential.helper", `!f() { printf '%s|%s\\n' "$GCM_INTERACTIVE" "$GIT_CONFIG_PARAMETERS" >> '${fwd(rec)}'; }; f`);
    const prev = process.env.GIT_ASKPASS; process.env.GIT_ASKPASS = askpass; // as a desktop might have set one
    const s6 = await state();
    if (prev === undefined) delete process.env.GIT_ASKPASS; else process.env.GIT_ASKPASS = prev;
    g(pb, "config", "--unset", "credential.helper"); g(pb, "remote", "set-url", "origin", before); auth.stop(true);
    const seen = read(rec);
    check("a repository that asks for a sign-in: the fetch fails quietly; Git Credential Manager is told never to ask and no askpass program runs (D84)",
      s6.offline === true && /^never\|.*credential\.interactive'?='?never/m.test(seen) && !existsSync(asked), JSON.stringify({ offline: s6.offline, seen, asked: read(asked) }));
  }
} catch (e) { check("the suggestion test ran", false, (e as Error).stack ?? String(e)); }
finally { gh.stop(); try { rmSync(base, { recursive: true, force: true }); } catch {} }
const failed = results.filter((x) => !x).length;
console.log(`suggest-test: ${failed ? "FAIL" : "OK"} — ${results.length - failed}/${results.length}`);
process.exit(failed ? 1 : 0);
