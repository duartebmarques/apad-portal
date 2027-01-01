// bun tools/suggest-test.ts [-v] — D108 the playbook's own local changes (~40 s, selftest phase `suggest`, both systems):
// combining them with newer GitHub versions (no model: rebase, a kept copy, a clash changes nothing), dropping what GitHub
// already has, and sending them as one suggestion when this computer may not push (D145: what is shown against every
// object and request that leaves, what may be private; a stand-in GitHub API + local bare repositories for the git side). Temp folders only; no network, no model tokens.
import "./help";
import { checker, testGit } from "./suite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubStandIn } from "./github-standin";
import { finished, startTestServer } from "./test-server";
import { until } from "./wait";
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
  const OUT = await import("../server/outgoing"), fork = join(hub, "helper-user", "apad-playbook.git"), J = JSON.stringify;
  // this computer's private things: a home, a projects folder with two projects, a list of private words, a sign-in of its own
  const homeHere = join(base, "home", "ana"), roots = join(base, "work space"), OWN_KEY = `own-${"k".repeat(20)}`; for (const d of [homeHere, join(roots, "harbour-ledger"), join(roots, "playbook")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(base, "words.txt"), "# private words\nBlue Heron\nre:ticket-\\d+\n"); process.env.PLAYBOOK_PRIVATE_TERMS = join(base, "words.txt");
  g(pb, "config", "user.name", "Private Person"); const known = await OUT.knownHere({ pb, folders: [roots, homeHere], projects: ["harbour-ledger", "playbook"].map((name) => ({ name, path: join(roots, name) })), secrets: [TOKEN, OWN_KEY] });
  const see = (as: typeof A | null = A) => SG.preview(pb, as, sstate, known), send = (text: { title: string; body: string; seen?: string; asked?: string[] }, as: typeof A | null = A) => SG.send(pb, as, sstate, text, known);
  const whole = (f: any, not: string) => f.lines.filter((l: any) => l.sign !== not).map((l: any) => l.t + (l.noEnd ? "" : "\n")).join("");
  const raw = (dir: string, ...a: string[]) => Buffer.from(Bun.spawnSync(["git", "-C", dir, ...a], { env: process.env as any, windowsHide: true } as any).stdout), objects = (dir: string) => new Map(raw(dir, "cat-file", "--batch-all-objects", "--batch-check", "--unordered").toString().split("\n").filter(Boolean).map((l) => l.split(" ") as [string, string]));

  const pv = await see();
  check("the preview holds only this computer's change (not GitHub's newer one), whole, with who, where and the public copy to be made; nothing open yet, and no subject of a commit to begin a title with",
    J(pv.files) === J([{ path: "lesson.md", kind: "new", text: true, lines: [{ n: 1, sign: "+", t: "- L1 WHEN x -> y. Why: z." }], searched: "text" }]) && J(pv.who) === J({ name: "helper-user", address: "1+helper-user@users.noreply.github.com", zone: "+0000" }) && pv.to?.name === "keeper/apad-playbook" && J(pv.copy) === J({ name: "apad-playbook", url: "https://github.com/helper-user/apad-playbook", there: false })
    && pv.open === null && pv.right === "no" && pv.stop === null && !pv.finds.length && !J(pv).includes("a generic lesson") && !("commits" in pv) && !J(pv).includes("t@example.invalid"), J(pv));
  writeFileSync(join(pb, "dirty.md"), "x\n"); const sd = await send({ title: "t", body: "", seen: pv.seen }), pd = await see(); rmSync(join(pb, "dirty.md"));
  const s0 = await send({ title: "t", body: "", seen: pv.seen }, null), p0 = await see(null);
  check("not sent: with unsaved changes, or without a GitHub sign-in (plain reasons, the same the preview gives; the files are shown all the same)", !sd.ok && /unsaved/.test(sd.why) && sd.sync === true && pd.stop?.code === "unsaved" && pd.unsaved.join() === "dirty.md" && !pv.unsaved.length && !s0.ok && s0.code === "no-sign-in" && !s0.sync && /GitHub sign-in/.test(s0.why) && p0.stop?.code === "no-sign-in" && p0.files.length === 1, J({ sd, s0 }));
  const bad = [await send({ title: "t", body: "" }), await send({ title: "t", body: "", seen: "0".repeat(64) }), await send({ title: " ", body: "", seen: pv.seen }), await send({ title: "x".repeat(201), body: "", seen: pv.seen }), await send({ title: "a\nb", body: "", seen: pv.seen }), await send({ title: "t", body: "x".repeat(20001), seen: pv.seen }), await send({ title: "", body: "b", seen: pv.seen }), await send({ title: "\u200b", body: "b", seen: pv.seen })];
  check("not sent: what was shown is not said or no longer true; no title, one of two lines, a title or a text that is too long (said, never cut)", bad.map((x) => !x.ok && x.code).join() === "changed,changed,text,text,text,text,text,text" && [bad[2], bad[6], bad[7]].every((x) => !x.ok && x.why === "Give the suggestion a title.") && gh.pulls.length === 0 && !gh.seen.some((x) => x.method !== "GET"), J(bad));

  { // each kind of change, a line that was put in and taken out again, and every object and request against the preview
    const L = (msg: string) => { g(pb, "add", "-A"); testGit(["-C", pb, "commit", "-qm", msg], { env: { ...process.env, GIT_AUTHOR_NAME: "Private Name", GIT_AUTHOR_EMAIL: "private@home.invalid", GIT_COMMITTER_NAME: "Private Name", GIT_COMMITTER_EMAIL: "private@home.invalid", GIT_AUTHOR_DATE: "1700000000 +0530", GIT_COMMITTER_DATE: "1700000000 +0530" } }); };
    const odd = "Grüße an Zoë.md", long = Array.from({ length: 400 }, (_, i) => `- line ${i + 1}`);
    writeFileSync(join(pb, "lesson.md"), "- L1 WHEN x -> y. Why: z.\n- PUT-IN-BETWEEN\n"); L("docs: EARLIER-MESSAGE one");
    writeFileSync(join(pb, "lesson.md"), "- L1 WHEN x -> y. Why: z.\n"); mkdirSync(join(pb, "with space")); writeFileSync(join(pb, "with space", odd), "erste Zeile\r\nzweite Zeile\r\nohne Ende"); writeFileSync(join(pb, "picture.png"), Buffer.from([0xff, 0xd8, 0xff, 1, 0, 255])); writeFileSync(join(pb, "empty.md"), "");
    writeFileSync(join(pb, "rules.md"), read(join(pb, "rules.md")).replace("- R2 two", "- R2 two, sharper\n++ a line of plus signs")); rmSync(join(pb, "notes.md")); L("docs: EARLIER-MESSAGE two");
    // settings of this computer that would sign, change or add to what goes, a hook that would run, a tag
    for (const [k, v] of [["commit.gpgSign", "true"], ["push.gpgSign", "if-asked"], ["i18n.commitEncoding", "ISO-8859-1"], ["push.followTags", "true"], ["diff.noprefix", "true"], ["diff.context", "0"], ["core.hooksPath", join(base, "hooks").replace(/\\/g, "/")]]) g(pb, "config", k, v);
    mkdirSync(join(base, "hooks")); for (const h of ["pre-push", "commit-msg", "pre-commit", "reference-transaction"]) writeFileSync(join(base, "hooks", h), `#!/bin/sh\necho ran >> '${join(base, "hook-ran").replace(/\\/g, "/")}'\nexit 1\n`, { mode: 0o755 });
    testGit(["-C", pb, "-c", "core.hooksPath=", "tag", "-a", "-m", "a private tag", "mine", g(pb, "merge-base", "@{u}", "HEAD").out], { env: process.env });
    const local1 = g(pb, "rev-parse", "HEAD:lesson.md").out; testGit(["-C", pb, "-c", "core.hooksPath=", "replace", local1, g(pb, "rev-parse", "HEAD:rules.md").out], { env: process.env }); // git then shows another text here than it sends
    const p = await see(), f = (n: string) => p.files.find((x) => x.path === n) as any, tip = g(pb, "rev-parse", "HEAD").out, refs = g(pb, "for-each-ref").out;
    check("each file as a whole: new, changed, removed; Windows line ends, a missing last one, spaces and other letters in the name, an empty file; a picture by its size; each says how it was searched, what is taken out was not",
      p.files.map((x) => `${x.path}:${x.kind}:${x.text}`).sort().join() === ["notes.md:removed:true", "empty.md:new:true", "lesson.md:new:true", "picture.png:new:false", "rules.md:changed:true", `with space/${odd}:new:true`].sort().join()
      && whole(f(`with space/${odd}`), "-") === "erste Zeile\r\nzweite Zeile\r\nohne Ende" && whole(f("rules.md"), "-") === read(join(pb, "rules.md")) && whole(f("rules.md"), "+") === g(pb, "show", `${p.base}:rules.md`).out + "\n" && whole(f("lesson.md"), "-") === "- L1 WHEN x -> y. Why: z.\n" && f("rules.md").lines.filter((l: any) => l.sign !== " ").length === 3 && f("notes.md").lines[0].sign === "-" && f("empty.md").lines.length === 0 && f("picture.png").bytes === 6 && !p.unsearched.length && p.files.every((x) => x.searched === (x.kind === "removed" ? "taken-out" : x.path === "picture.png" ? "bytes" : "text")), J(p));
    const pic = await SG.bytesOf(pb, p.tree!, "picture.png"), none = [await SG.bytesOf(pb, p.tree!, "rules.md"), await SG.bytesOf(pb, p.tree!, "gone.png"), await SG.bytesOf(pb, "HEAD", "picture.png")];
    check("a file that is no text can be had as it would be sent; a text, a name that is not there and any other version are refused", !!pic && Buffer.from(pic).equals(Buffer.from([0xff, 0xd8, 0xff, 1, 0, 255])) && none.every((x) => x === null), J([pic, none]));
    gh.onFork((from, to) => { const d = join(hub, to.owner.login); mkdirSync(d, { recursive: true }); g(base, "clone", "-q", "--bare", bare, join(d, `${to.name}.git`)); });
    const n0 = gh.seen.length, had = objects(bare), title = "Eine Lehre — a generic lesson", body = "- what and why\n\n# not a comment\nZoë", s = await send({ title, body, seen: p.seen });
    const now = objects(fork), fresh = [...now].filter(([id]) => !had.has(id)), of = (t: string) => fresh.filter(([, x]) => x === t).map(([id]) => id), [commit] = of("commit"), text = raw(fork, "cat-file", "commit", commit).toString(), time = /^author .* (\d+) \+0000$/m.exec(text)?.[1];
    const said = p.files.filter((x) => x.kind !== "removed").map((x) => (x.text ? whole(x, "-") : "picture")).sort(), sent = of("blob").map((id) => { const b = raw(fork, "cat-file", "blob", id); return b.includes(0) ? "picture" : b.toString(); }).sort();
    check("sent: one commit, byte by byte what was shown (title, text, name, address, world time; no signature, no other encoding), on top of what GitHub has",
      s.ok && !s.updated && s.replaces === null && of("commit").length === 1 && text === `tree ${p.tree}\nparent ${p.base}\nauthor helper-user <1+helper-user@users.noreply.github.com> ${time} +0000\ncommitter helper-user <1+helper-user@users.noreply.github.com> ${time} +0000\n\n${title}\n\n${body}\n` && had.has(p.base!) && Math.abs(Number(time) - Date.now() / 1000) < 600, J({ s, text }));
    check("every other object that arrived is in the preview: each file's text, no tag, no name of a folder or file that was not shown",
      J(said) === J(sent) && !of("tag").length && of("tree").every((id) => raw(fork, "ls-tree", "-z", "--name-only", id).toString().split("\0").filter(Boolean).every((n) => p.files.some((x) => x.path.split("/").includes(n)) || raw(bare, "ls-tree", "-r", "-t", "-z", "--name-only", p.base!).toString().split("\0").includes(n))), J({ said, sent, fresh }));
    const all = fresh.map(([id, t]) => raw(fork, "cat-file", t === "tree" ? "-p" : t, id).toString()).join("\n");
    check("no step between, earlier message, name, address, time or time zone of this computer is in any of them", !/PUT-IN-BETWEEN|EARLIER-MESSAGE|Private Name|private@home|1700000000|\+0530|t@example|a private tag/.test(all) && /PUT-IN-BETWEEN/.test(raw(pb, "log", "-p").toString()), all.slice(0, 2000));
    const asked = gh.seen.slice(n0), wrote = asked.filter((x) => x.method !== "GET");
    check("every request to GitHub says only what was shown: the copy by its name, then title, text and branches; none asks for anything but the account, the two repositories and its open suggestion",
      J(wrote.map((x) => [x.method, x.path, JSON.parse(x.body!)])) === J([["POST", "/repos/keeper/apad-playbook/forks", { name: "apad-playbook", default_branch_only: true }], ["POST", "/repos/keeper/apad-playbook/pulls", { title, body, head: `helper-user:${SG.SUGGEST_BRANCH}`, base: "master", maintainer_can_modify: true }]])
      && asked.filter((x) => x.method === "GET").every((x) => ["/user", "/repos/keeper/apad-playbook", "/repos/helper-user/apad-playbook", "/repos/keeper/apad-playbook/pulls"].includes(x.path)) && /\/keeper\/apad-playbook\/pull\/1$/.test(s.ok ? s.url : ""), J(asked));
    check("nothing moved here: the same commit and refs, a clean tree; no hook ran", g(pb, "rev-parse", "HEAD").out === tip && g(pb, "for-each-ref").out === refs && g(pb, "status", "--porcelain").out === "" && !existsSync(join(base, "hook-ran")), read(join(base, "hook-ran")));
    for (const k of ["commit.gpgSign", "push.gpgSign", "i18n.commitEncoding", "push.followTags", "diff.noprefix", "diff.context", "core.hooksPath"]) g(pb, "config", "--unset", k); g(pb, "tag", "-d", "mine"); g(pb, "replace", "-d", local1);
  }

  { // what may be private: each kind, where it stands, and what it does to the sending
    const home = homeHere.replace(/\\/g, "/"), KEY = ["gh", "p_", "A1b2C3d4E5".repeat(4)].join(""), n = gh.pulls.length, tipBefore = g(fork, "rev-parse", SG.SUGGEST_BRANCH).out;
    writeFileSync(join(pb, "rules.md"), read(join(pb, "rules.md")) + `Ask jonas@mail.invalid, or Jonas@mail.invalid.\nSee ${home}/notes/a.md, in Harbour-Ledger or the playbook.\nThe blue heron has ticket-42 and git@github.com:o/r.git\n`); writeFileSync(join(pb, "harbour-ledger.md"), "x\n"); g(pb, "add", "-A"); g(pb, "commit", "-qm", "docs: finds");
    const p = await see(), at = (w: string) => p.finds.filter((x) => x.what === w).map((x) => `${x.value}@${x.places.map((q) => `${q.path}:${q.line}`).join("+")}`), last = read(join(pb, "rules.md")).split("\n").length - 1;
    const exact = p.finds.every((x) => x.places.every((q) => { const f = p.files.find((y) => y.path === q.path) as any, t = q.line ? f.lines.find((l: any) => l.sign !== "-" && l.n === q.line).t : f.path; return t.slice(q.from, q.to).toLowerCase() === x.value.toLowerCase(); }));
    check("found, each value once with all its places: an address, a folder of this computer with the rest of its path, a project's name (in a file's name too), private words; not a project's name that the public playbook has, nor how git names a server",
      at("email").join() === `jonas@mail.invalid@rules.md:${last - 2}+rules.md:${last - 2}` && at("folder").join() === `${home}/notes/a.md@rules.md:${last - 1}` && at("project").join().toLowerCase() === `harbour-ledger@harbour-ledger.md:0+rules.md:${last - 1}` && at("word").sort().join() === `blue heron@rules.md:${last},ticket-42@rules.md:${last}` && !at("key").length && exact && p.stop === null, J(p.finds));
    const typed = await SG.checkText(pb, "About Harbour-Ledger", `one\n\nmail eva@mail.invalid and ${KEY}`, known);
    check("title and text alone, while they are typed: by their lines, a key mostly hidden", typed.why === null && typed.finds.map((x) => `${x.what}:${x.places[0].in}:${x.places[0].line}`).join() === "key:text:3,project:title:1,email:text:3" && !J(typed).includes(KEY.slice(0, 12)) && typed.finds[0].value.startsWith("ghp_A1") && (await SG.checkText(pb, "x".repeat(201), "", known)).why !== null, J(typed));
    const ask = await send({ title: "t", body: "b", seen: p.seen }), key = await send({ title: "t", body: KEY, seen: p.seen, asked: p.asks });
    check("not sent before the one question; a key refuses it, asked or not; nothing reached GitHub", !ask.ok && ask.code === "ask" && ask.finds?.length === p.finds.length && !key.ok && key.code === "key" && key.finds?.[0].what === "key" && !J(key).includes(KEY) && g(fork, "rev-parse", SG.SUGGEST_BRANCH).out === tipBefore && gh.pulls.length === n, J({ ask, key }));
    const other = await send({ title: "ask eva@mail.invalid", body: "", seen: p.seen, asked: p.asks });
    check("the one yes is for the finds that were shown: with another one in the title it is asked again, with the marks of all", !other.ok && other.code === "ask" && other.finds?.length === p.finds.length + 1 && other.asks?.length === 2 && other.asks.includes(p.asks[0]) && (await SG.checkText(pb, "ask eva@mail.invalid", "", known)).asks[0] === other.asks[0] && gh.pulls.length === n, J(other));
    const told = await SG.findsTold(pb, known);
    check("the session that takes them out is told each place, and no value", told.includes(`an e-mail address: "rules.md", line ${last - 2}`) && told.includes('the name of one of the user\'s projects: "harbour-ledger.md", its name') && !/jonas|heron|notes\/a\.md/i.test(told), told);
    writeFileSync(join(pb, "deploy.md"), `Ex: GH_TOKEN=${KEY} left it\nand ${OWN_KEY}\n-----BEGIN ${"PRIVATE"} KEY-----\nMIIBODYBODY\n-----END ${"PRIVATE"} KEY-----\n`); writeFileSync(join(pb, ".env"), "A=1\n"); g(pb, "add", "-A", "-f"); g(pb, "commit", "-qm", "docs: a key");
    const k = await see(), ks = k.finds.filter((x) => x.what === "key"), kf = k.files.find((x) => x.path === "deploy.md") as any, r = await send({ title: "t", body: "", seen: k.seen, asked: k.asks });
    check("a key in a file: refused; by its form, by this computer's own, a private key, a file that holds keys by its name; the answer has none of them", !r.ok && r.code === "key" && ks.map((x) => `${x.places[0].path}:${x.places[0].line}`).sort().join() === ".env:0,deploy.md:1,deploy.md:2,deploy.md:3" && !J([k, r]).includes(KEY) && !J([k, r]).includes(OWN_KEY) && !J(k).includes("MIIBODY") && kf.lines[0].t.startsWith("Ex: GH_TOKEN=ghp_A1•") && kf.lines[0].t.length === `Ex: GH_TOKEN=${KEY} left it`.length, J(k.finds));
    g(pb, "reset", "-q", "--hard", "HEAD~1");
    const gone = await see(), pr1 = gh.pulls[0], s2 = await send({ title: "A sharper lesson", body: "now sharper", seen: gone.seen, asked: gone.asks });
    check("taken out again, though a commit between had it: no key is found; asked once, it goes and replaces the open suggestion (same pull request, new title and text), and the answer says which",
      !gone.finds.some((x) => x.what === "key") && gone.open === pr1.html_url && !!gone.openAt && gone.copy?.there === true && s2.ok && s2.updated && s2.replaces?.url === pr1.html_url && s2.url === pr1.html_url && gh.pulls.length === 1 && pr1.title === "A sharper lesson" && pr1.body === "now sharper" && g(fork, "rev-parse", `${SG.SUGGEST_BRANCH}^{tree}`).out === g(pb, "rev-parse", "HEAD^{tree}").out && g(fork, "rev-list", "--count", `${gone.base}..${SG.SUGGEST_BRANCH}`).out === "1" && ![...objects(fork).keys()].some((id) => raw(fork, "cat-file", "-p", id).includes(KEY)), J({ gone: gone.finds, s2 }));
    // sent from another computer of the same account: known from GitHub, not from this one's note
    SG.forgetSent(sstate); check("a suggestion that another computer of this account sent is known too", (await see()).open === pr1.html_url && SG.loadSent(sstate) === null, "");
    // forms on Windows, judged on both systems
    const W = await OUT.search(['C:\\Users\\Ana\\x.md', '"C:\\\\Users\\\\Ana\\\\x"', "/c/Users/Ana/x", "c:/users/ana", "C:\\Users\\Anabel", "projects/c--Users-Ana-notes/x", "C--Users-Anabel"].map((t, i) => ({ in: "text" as const, line: i + 1, t })), { folders: ["C:\\Users\\Ana"], names: [], people: [], words: [], patterns: [], secrets: [] }, pb);
    check("a Windows folder in each way it is written; not one whose name only begins so", W.finds.flatMap((x) => x.places.map((q) => q.line)).sort().join() === "1,2,3,4,6", J(W.finds));
  }
  { // what the search and the preview once missed
    const KEY = ["gh", "p_", "Z9y8X7w6V5".repeat(4)].join(""), n = gh.pulls.length, tip0 = g(pb, "rev-parse", "HEAD").out, forkTip = () => g(fork, "rev-parse", SG.SUGGEST_BRANCH).out, tipF = forkTip(), back = () => g(pb, "reset", "-q", "--hard", tip0);
    const put = (f: string, t: string | Uint8Array) => { mkdirSync(join(pb, f, ".."), { recursive: true }); writeFileSync(join(pb, f), t); }, save = () => { g(pb, "add", "-A", "-f"); g(pb, "commit", "-qm", "docs: a trial"); }, trySend = (p: Awaited<ReturnType<typeof see>>, asked = p.asks) => send({ title: "t", body: "", seen: p.seen, asked });
    // a key in a file's name
    const names: Record<string, () => void> = {
      "one new file": () => put(`see ${KEY} there.md`, "x\n"), "beside a _": () => put(`see_${KEY}_old.md`, "x\n"), "a folder": () => put(`${KEY}/a.md`, "x\n"), "a renamed file": () => g(pb, "mv", "README.md", `read ${KEY}.md`), "two that look alike": () => { put(`${KEY}.md`, "x\n"); put(`${KEY.slice(0, -1)}6.md`, "y\n"); }, "a picture": () => put(`${KEY}.png`, new Uint8Array([0, 1, 2])), "too large": () => put(`${KEY}.md`, "a line of a large file\n".repeat(100_000)),
    };
    for (const [what, make] of Object.entries(names)) {
      make(); save(); const p = await see(), s = await trySend(p), all = J([p, s, await SG.findsTold(pb, known)]), ks = p.finds.filter((x) => x.what === "key");
      check(`a key in a name (${what}): found, hidden in every answer, each name its own, and not sent`, ks.length === (what === "two that look alike" ? 2 : 1) && ks.every((x) => x.value.startsWith("ghp_Z9•") && x.places.every((q) => q.line === 0 && p.files.some((f) => f.path === q.path))) && !all.includes(KEY.slice(0, 12)) && new Set(p.files.map((f) => f.path)).size === p.files.length && !s.ok && s.code === (what === "too large" ? "too-much" : "key") && forkTip() === tipF && gh.pulls.length === n, [all.replaceAll(KEY, "THE-KEY"), s]); back();
    }
    put("moved.md", "- a rule that stays as it is\n- another rule that stays\n- and a third one\n"); put("public.md", `a ${KEY}\nb\n`); save(); g(pb, "push", "-q", "origin", "HEAD:refs/heads/with-key"); // as if the public version had it
    { const up0 = g(pb, "rev-parse", "@{u}").out; g(pb, "update-ref", "refs/remotes/origin/master", "HEAD"); put("public.md", `a ${KEY}\nb ${KEY}\n`); save(); const p = await see(); check("a key that the public version has already and that is put in once more is hidden in the line that stays too", p.finds.filter((x) => x.what === "key").length === 1 && p.files.length === 1 && !J(p).includes(KEY), J(p).replaceAll(KEY, "THE-KEY")); g(pb, "update-ref", "refs/remotes/origin/master", up0); g(bare, "update-ref", "-d", "refs/heads/with-key"); back(); }

    // a git setting that leads the push elsewhere
    const wrong = join(base, "elsewhere.git"), slash = (x: string) => x.replace(/\\/g, "/"), url = (x: string) => `file://${slash(x).startsWith("/") ? "" : "/"}${slash(x)}`; g(base, "init", "-q", "--bare", wrong); put("way.md", "x\n"); save();
    for (const kind of ["pushInsteadOf", "insteadOf"]) {
      g(pb, "config", `url.${slash(wrong)}.${kind}`, fork); const p = await see(), s = await trySend(p), told = await SG.findsTold(pb, known); g(pb, "config", "--unset", `url.${slash(wrong)}.${kind}`); const calm = await SG.findsTold(pb, known);
      check(`that setting (${kind}): the page can open a session for it, which is told where the push is led and to change nothing unasked; once the setting is gone it is told nothing of it`, p.stop?.sync === true && told.includes("elsewhere.git") && /change it only when they say/.test(told) && !/elsewhere\.git/.test(calm), J([p.stop, told, calm]));
      check(`a git setting (${kind}) that leads the push to another repository: refused, the other place is named, nothing reaches either`, p.stop?.code === "elsewhere" && p.stop.detail?.includes("elsewhere.git") && !/insteadOf|elsewhere\.git/.test(p.stop.why) && !s.ok && s.code === "elsewhere" && !objects(wrong).size && forkTip() === tipF, J([p.stop, s]));
    }
    { const gh1 = "https://github.com/ana/rules.git"; check("the same repository on another way (https, ssh) is the same; another owner, name or server is not", ["git@github.com:ana/rules.git", "ssh://git@github.com/Ana/rules", "ssh://git@ssh.github.com:443/ana/rules.git", "https://ana@github.com/ana/rules.git"].every((x) => SG.sameTarget(gh1, x)) && !["git@github.com:eva/rules.git", "git@github.com:ana/rule.git", "https://git.invalid/ana/rules.git", "git@github.com.invalid:ana/rules.git", "/srv/rules.git"].some((x) => SG.sameTarget(gh1, x)), ""); }
    { g(pb, "config", `url.${url(fork)}.pushInsteadOf`, fork); const p = await see(), s = await trySend(p); g(pb, "config", "--unset", `url.${url(fork)}.pushInsteadOf`); check("a git setting that only changes the way to the same repository stays allowed", p.stop === null && s.ok && forkTip() !== tipF, J([p.stop, s])); } back();

    // a name that is not UTF-8 (put into the history alone: not every system can have such a file)
    { const id = testGit(["-C", pb, "hash-object", "-w", "--stdin"], { env: process.env, input: "x\n" } as any).out || g(pb, "rev-parse", "HEAD:lesson.md").out, row = Buffer.concat([Buffer.from(`100644 ${id}\tbad`), Buffer.from([0xff, 0xfe]), Buffer.from(" näme.md\0")]);
      Bun.spawnSync(["git", "-C", pb, "update-index", "-z", "--add", "--index-info"], { stdin: row, env: process.env as any, windowsHide: true } as any); g(pb, "commit", "-qm", "docs: a name"); const p = await see(), s = await trySend(p), at = forkTip();
      check("a file name that is not UTF-8 is named as far as it can be shown, and refuses the sending", p.stop?.code === "bad-name" && p.stop.why.includes("bad[0xFF][0xFE] näme.md") && p.files.some((f) => f.path === "bad[0xFF][0xFE] näme.md") && !s.ok && s.code === "bad-name" && (await SG.findsTold(pb, known)).includes("bad[0xFF][0xFE] näme.md") && forkTip() === at, J([p.stop, p.files, s])); back(); }

    // keys of a fixed form, and what is none
    { const r = (x: string, k: number) => x.repeat(k), yes = [["np", "m_", r("a1B2c3", 6)], ["h", "f_", r("aBcDeFgH1", 4).slice(0, 34)], ["ey", "JhbGciOiJIUzI1NiJ9.", "ey", "JzdWIiOiIxMjM0NTY3ODkwIn0.", r("dozjgNryP4", 4)], ["Authorization: ", "Basic ", Buffer.from("ana:s3cr3t-Pw9").toString("base64")], ["\"authorization\": \"", "basic ", Buffer.from("x:Tr0ub4dor").toString("base64"), "\""]].map((x) => x.join(""));
      const no = ["npm_config_cache=/tmp", "hf_hub_download(repo)", "password=hunter2hunter2", "Authorization: Basic <your token>", `Authorization: Basic ${Buffer.from("user:password").toString("base64")}`, "Authorization: Basic credentials", "an eyJ and a dot."];
      const t = await SG.checkText(pb, "t", [...yes, ...no].join("\n"), known), ls = t.finds.filter((x) => x.what === "key").flatMap((x) => x.places.map((q) => q.line)).sort((a, b) => a - b);
      check("keys of a fixed form are found: npm, Hugging Face, a signed login (JWT), Authorization: Basic; no setting, placeholder or password= in general", ls.join() === yes.map((_, i) => i + 1).join() && !yes.some((y) => J(t).includes(y)), J([ls, t])); }

    // the user's name in git, the home folder as Claude Code writes it, gaps and forms of letters
    const dash = homeHere.replace(/[^a-zA-Z0-9]/g, "-"), text = async (body: string, k = known) => (await SG.checkText(pb, "t", body, k)).finds.map((x) => `${x.what}:${x.value}`);
    { const a = await text(`by private  person\nsee its/folders/${dash}-notes/x.jsonl\nand ${dash}bel`), b = await text("Will will\nwilling", { ...known, people: ["Will"] }), one = (await SG.checkText(pb, "t", "Will will\nwilling", { ...known, people: ["Will"] })).finds[0]?.places.length;
      check("found: the name git has for the user, and the home folder as Claude Code writes it; a name of one word only in its own case", a.join() === `name:private person,folder:${dash}-notes` && b.join() === "name:Will" && one === 1, J([a, b, one])); }
    { const nfd = "Cafe\u0301 Ode\u0301on", k = { ...known, names: [...known.names, "Café Odéon", "한글 노트"], words: [...known.words, "Grüne Wiese"] }, t = `a Blue\u00a0Heron\nthe blue   heron\nthe Blue\r\n  Heron too\nat ${nfd}, x\nthe Gru\u0308ne\u00a0Wiese.\n${"한글 노트".normalize("NFD")}\nTicket-7\u00a0x\nBlue\n\nHeron`, c = await SG.checkText(pb, "t", t, k), ls = t.split("\n"), cut = (v: string) => c.finds.find((x) => x.value.toLowerCase() === v)?.places ?? [], over = cut("blue heron").filter((q) => q.till);
      check("names and private words are found over a space that does not break, two spaces, a line end, and in the other form of their letters, each at its exact place", cut("blue heron").length === 4 && over.length === 2 && over[0].line === 3 && ls[2].slice(over[0].from, over[0].to) === "Blue\r" && over[0].till!.line === 4 && ls[3].slice(0, over[0].till!.to) === "  Heron" && cut("café odéon").map((q) => ls[q.line - 1].slice(q.from, q.to)).join() === nfd && cut("grüne wiese").map((q) => ls[q.line - 1].slice(q.from, q.to)).join() === "Gru\u0308ne\u00a0Wiese" && cut("한글 노트").length === 1 && cut("ticket-7").length === 1, J(c)); }
    { put("rules.md", read(join(pb, "rules.md")).replace("- R1 one, theirs\n", "- R1 one, theirs Blue\nHeron\n")); save(); const p = await see(), a = p.finds.filter((x) => x.what === "word" && x.places.some((q) => q.till)); back();
      const up0 = g(pb, "rev-parse", "@{u}").out; put("half.md", "the blue\nx\n"); save(); g(pb, "update-ref", "refs/remotes/origin/master", "HEAD"); put("half.md", "the blue\nheron\n"); save(); const q = await see(); g(pb, "update-ref", "refs/remotes/origin/master", up0); back();
      check("in a file too: over the end of a line, and where the first half was public already", a.length === 1 && q.finds.length === 1 && q.finds[0].places[0].line === 1 && q.finds[0].places[0].till?.line === 2, J([p.finds, q.finds])); }

    // text that is not UTF-8
    { const u16 = (t: string, be = false) => { const b = Buffer.from(`\ufeff${t}`, "utf16le"); return be ? b.swap16() : b; }, l1 = (t: string) => Buffer.from(t, "latin1");
      put("old.txt", l1("Gr\xfc\xdfe\nzweite\ndritte\n")); put("wide.txt", u16("eins\r\nzwei\r\n")); put("now8.txt", l1("Stra\xdfe\n")); save(); const up0 = g(pb, "rev-parse", "@{u}").out, tipU = g(pb, "rev-parse", "HEAD").out; g(pb, "update-ref", "refs/remotes/origin/master", tipU);
      put("old.txt", l1("Gr\xfc\xdfe\nzweite, mail eva@mail.invalid\ndritte\n")); put("wide.txt", u16("eins\r\nblue heron\r\nzwei\r\n")); put("big.txt", u16("Zo\xeb jon@mail.invalid", true)); put("now8.txt", "Straße\n"); put("euro.txt", new Uint8Array([0x80, 0x20, 0x93, 0x78, 0x94])); put("nul.dat", "text\0 to nul@mail.invalid\n"); put("odd.dat", new Uint8Array([0xff, 0xfe, 0x41])); save();
      const before = objects(pb).size, p = await see(), f = (n: string) => p.files.find((x) => x.path === n) as any, signs = (n: string) => f(n).lines?.map((l: any) => l.sign).join(""), e = (n: string) => J(f(n).encoding);
      check("text in UTF-16 and Windows-1252 is shown with its encoding, line by line, and searched; what holds a NUL otherwise is no text, says so, and is searched by its bytes", signs("old.txt") === " -+ " && e("old.txt") === J({ was: "Windows-1252", is: "Windows-1252" }) && signs("wide.txt") === " + " && e("wide.txt") === J({ was: "UTF-16LE", is: "UTF-16LE" }) && e("big.txt") === J({ is: "UTF-16BE" }) && signs("now8.txt") === " " && e("now8.txt") === J({ was: "Windows-1252", is: "UTF-8" }) && f("euro.txt").lines?.[0].t === "€ “x”"
        && f("nul.dat").why === "no-text" && f("nul.dat").searched === "bytes" && e("odd.dat") === J({ is: "Windows-1252" }) && p.finds.some((y) => y.value === "nul@mail.invalid" && y.places.some((q) => q.path === "nul.dat" && q.bytes && q.line === 0)) && ["eva@mail.invalid@old.txt:2", "jon@mail.invalid@big.txt:1", "blue heron@wide.txt:2"].every((x) => p.finds.some((y) => y.places.some((q) => `${y.value}@${q.path}:${q.line}` === x))) && objects(pb).size === before, J(p));
      const bytes: Record<string, Buffer> = { "old.txt": l1(whole(f("old.txt"), "-")), "wide.txt": Buffer.from(whole(f("wide.txt"), "-"), "utf16le"), "big.txt": Buffer.from(whole(f("big.txt"), "-"), "utf16le").swap16(), "now8.txt": Buffer.from(whole(f("now8.txt"), "-")) };
      const s = await trySend(p); check("and what is shown of it is what arrives, byte by byte", s.ok && Object.entries(bytes).every(([x, b]) => raw(fork, "cat-file", "blob", `${SG.SUGGEST_BRANCH}:${x}`).equals(b)), J(s)); g(pb, "update-ref", "refs/remotes/origin/master", up0); back(); }

    // each kind of find in each kind of file: found at its line, or in a file that is no text by its bytes; a key refuses each time
    { const PEM1 = `-----BEGIN ${"PRIVATE"} KEY-----`, PEM2 = `-----END ${"PRIVATE"} KEY-----`, BODY = "MIIEvAbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefghijk", k2 = { ...known, people: [...known.people, "Zoë Ångström"], names: [...known.names, "Журнал"] };
      const what: Record<string, [string, string]> = { key: ["key", KEY], "own key": ["key", OWN_KEY], "private key": ["key", `${PEM1}\n${BODY}\n${PEM2}`], address: ["email", "jonas@mail.invalid"], folder: ["folder", `${homeHere}/notes`], "folder with dashes": ["folder", homeHere.replace(/[^a-zA-Z0-9]/g, "-")], project: ["project", "harbour-ledger"], name: ["name", "Private Person"], "name in other letters": ["name", "Zoë Ångström"], word: ["word", "Blue\nHeron"], rule: ["word", "ticket-4711"] };
      const noise = (n: number, seed = 7) => { const b = Buffer.alloc(n); for (let i = 0, x = seed; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 16; } return b; }, l1 = (t: string) => Buffer.from(t, "latin1"), be = (t: string) => Buffer.from(t, "utf16le").swap16(), le = (t: string) => Buffer.from(t, "utf16le"), png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]), all = Buffer.concat, high = Buffer.from([0xff, 0xd8, 0xe3]);
      const kinds: Record<string, [boolean, (t: string) => Buffer]> = { "UTF-8": [true, (t) => Buffer.from(`Grüße\n${t}`)], "Latin-1": [true, (t) => l1(`Grüße\n${t}`)], "UTF-16LE with a mark": [true, (t) => le(`\ufeffx\n${t}`)], "UTF-16BE with a mark": [true, (t) => be(`\ufeffx\n${t}`)],
        "UTF-16LE without a mark": [false, (t) => le(`x\n${t}`)], "UTF-16BE without a mark": [false, (t) => be(`x\n${t}`)], "UTF-8 with a NUL": [false, (t) => Buffer.from(`Grüße\0\n${t}`)], "Latin-1 with a NUL": [false, (t) => l1(`Grüße\0\n${t}`)], "UTF-16 with a mark and a NUL": [false, (t) => le(`\ufeffx\0\n${t}`)],
        "a picture": [false, (t) => all([png, noise(4000), high, Buffer.from(t), high, noise(4000, 9)])], "a picture, as UTF-16 from an odd byte": [false, (t) => all([png, noise(4001), Buffer.from([255, 255]), le(t), Buffer.from([255, 255]), noise(4000, 9)])], "a picture over the limit of a text": [false, (t) => all([png, noise(2_200_000), high, Buffer.from(t), high])] };
      const look = async () => SG.preview(pb, A, sstate, k2), missed: string[] = [], sentKeys: string[] = [], names: string[] = Object.keys(kinds), file = (i: number, j: number) => `cells/c${i}-${j}.dat`, asks = Object.entries(what).filter(([, [w]]) => w !== "key"), keys = Object.entries(what).filter(([, [w]]) => w === "key");
      for (const [i, n] of names.entries()) for (const [j, [, [, v]]] of asks.entries()) put(file(i, j), kinds[n][1](`see ${v}, there\n`)); save(); const p = await look(), s = await SG.send(pb, A, sstate, { title: "t", body: "", seen: p.seen }, k2);
      for (const [i, n] of names.entries()) for (const [j, [w, [kind]]] of asks.entries()) { const [text] = kinds[n], f = p.files.find((x) => x.path === file(i, j)), at = p.finds.filter((x) => x.what === kind).flatMap((x) => x.places).filter((q) => q.path === file(i, j)); if (at.length !== 1 || (text ? at[0].line !== 2 || at[0].bytes : at[0].line !== 0 || !at[0].bytes) || f?.text !== text || f.searched !== (text ? "text" : "bytes")) missed.push(`${w} in ${n}: ${J(at)}`); }
      check(`a table: each of ${asks.length} kinds of find that asks, in each of ${names.length} kinds of file, once at its place, and no other find in any of them; asked before it is sent`, !missed.length && p.finds.filter((x) => x.what !== "unread").reduce((a, x) => a + x.places.filter((q) => q.path?.startsWith("cells/")).length, 0) === names.length * asks.length && !s.ok && s.code === "ask", J([missed, p.finds.map((x) => [x.what, x.value, x.places.length]), s.ok])); back();
      const at = forkTip(); for (const [n, [text, make]] of Object.entries(kinds)) for (const [w, [, v]] of keys) { put("cell.dat", make(`see ${v}, there\n`)); save(); const p = await look(), s = await SG.send(pb, A, sstate, { title: "t", body: "", seen: p.seen, asked: p.asks }, k2), ks = p.finds.filter((x) => x.what === "key"); back();
        if (s.ok || s.code !== "key" || ks.length !== 1 || ks[0].places.length !== 1 || ks[0].places[0].path !== "cell.dat" || ks[0].places[0].line !== (text ? 2 : 0) || !!ks[0].places[0].bytes === text || J([p, s]).includes(KEY) || J([p, s]).includes(OWN_KEY) || J([p, s]).includes(BODY)) sentKeys.push(`${w} in ${n}: ${s.ok ? "sent" : s.code} ${J(ks.map((x) => x.places))}`); }
      check(`and each of ${keys.length} kinds of key in each kind of file: found, hidden in the answer, and not sent`, !sentKeys.length && forkTip() === at, J(sentKeys));
      { const big = all([Buffer.from([0]), le(`${"x".repeat(5_000_000)} ${KEY}`)]), t0 = OUT.readable("f", big, k2), far = OUT.readable("f", all([noise(500), le("это Журнал, да"), noise(501), be("ЖУРНАЛ")]), k2); check("a run of some million signs is read to its end; a name in letters that are not Latin is found in UTF-16 without a mark", t0.some((x) => x.t.endsWith(KEY)) && far.filter((x) => /журнал/i.test(x.t)).length === 2, J([t0.length, far.map((x) => x.t)])); }
      { const clean = OUT.readable("f", noise(3_000_000), k2), r = await OUT.search(clean, { ...k2, names: [...k2.names, "x", "Ana", "Bob"] }, pb); check("in bytes without meaning nothing is found by chance", !r.finds.length, J(r.finds)); }
      // an address after each sign that cannot begin one
      { const a = "ana@corp.invalid", yes = [`email: '${a}'`, `to="${a}",`, `-${a}`, `.${a}`, `(${a})`, `[${a}]`, `<'jo.o'brien@corp.invalid>`, `\u2018${a}\u2019`, `mailto:${a}`, `${"long-".repeat(20)}${a}`, `{${a}}`], no = ["'git@github.invalid:o/r.git'", "-git@github.invalid:o/r.git"], f = (await SG.checkText(pb, "t", [...yes, ...no].join("\n"), k2)).finds.filter((x) => x.what === "email"), ls = f.flatMap((x) => x.places.map((q) => q.line)).sort((x, y) => x - y);
        check("an e-mail address is found after a quote of either kind, a dash, a dot and brackets; how git names a server is none", ls.join() === yes.map((_, i) => i + 1).join() && f.some((x) => x.value === a) && f.some((x) => x.value === "jo.o'brien@corp.invalid"), J(f)); }
      // a private key on one line
      { put("sa.json", `{"private_key": "${PEM1}\\n${BODY}\\n${PEM2}\\n", "client_email": "eva@mail.invalid"}\n{"cut": "${PEM1}\\n${BODY}x\n`); put("body.md", `again ${BODY}\n`); save(); const p = await look(); back(); const t = (p.files.find((x) => x.path === "sa.json") as any).lines[0].t;
        check("a private key on one line is hidden whole, also one without its end, and where its lines stand again; what follows it there is searched", !J(p).includes(BODY.slice(4, 30)) && t.startsWith(`{"private_key": "${PEM1}•`) && t.includes("client_email") && p.finds.some((x) => x.value === "eva@mail.invalid") && p.finds.some((x) => x.what === "key" && x.places.some((q) => q.path === "body.md")), J([t, p.finds])); }
    }
    // a file that is no text: what can be read in it is in the answer, and it is part of the one question, a picture is not
    { const AWS = ["wJa1rXUtnFEMI", "K7MDENGbPxRfiCYzzzzzz", "Key123"].join("/").slice(0, 40).padEnd(40, "q"), webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([1, 2, 3, 4]), Buffer.from("WEBPVP8 ")]); put("u.md", `# notes\nToken: ${KEY}\nend\0\n`); put("wide.txt", Buffer.from("# a plain note\nsecond line", "utf16le").swap16()); put("p.png", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]), Buffer.from("tEXtComment\0by jonas@mail.invalid")])); put("p.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])); put("p.gif", Buffer.from("GIF89a\0\x01")); put("p.webp", webp); put("fake.png", Buffer.from("PNG\0\x01")); save();
      const p = await see(), f = (n: string) => p.files.find((x) => x.path === n) as any, un = p.finds.filter((x) => x.what === "unread"), told = await SG.findsTold(pb, known); back();
      check("a file that is no text carries what can be read in it, a key hidden; one that is no picture by its first bytes is a find of its own, which asks; a picture's text fields are searched", J(f("u.md").strings) === J([`# notes\nToken: ghp_Z9${"•".repeat(KEY.length - 6)}\nend`]) && J(f("wide.txt").strings) === J(["# a plain note\nsecond line"]) && f("p.png").strings.includes("by jonas@mail.invalid") && p.files.filter((x: any) => x.picture).map((x) => x.path).sort().join() === "p.gif,p.jpg,p.png,picture.png" && p.finds.some((x) => x.what === "email" && x.places.some((q) => q.path === "p.png" && q.bytes)) && un.map((x) => x.value).sort().join() === "fake.png,u.md,wide.txt" && un.every((x) => x.places.length === 1 && x.places[0].path === x.value) && told.includes('"wide.txt", the file itself') && !J(p).includes(KEY), J([p.files.map((x: any) => [x.path, x.strings]), un]).replaceAll(KEY, "THE-KEY"));
      put("u.bin", Buffer.from("\0\x01 nothing in it")); save(); const q = await see(), s = await trySend(q, q.asks.slice(1)); back(); check("such a file alone is not sent without the question", q.finds.some((x) => x.what === "unread" && x.value === "u.bin") && !s.ok && s.code === "ask", J(s));
      put("long.bin", Buffer.from(`\0${"x".repeat(1_500_000)}\0${"y".repeat(1_500_000)}\0a short run`)); save(); const l = (await see()).files.find((x) => x.path === "long.bin") as any; back(); check("what has no room in the answer is counted", l.strings.length === 2 && l.strings[1] === "a short run" && l.more === 1, J([l.strings?.length, l.more]));
      const yes = [`aws_secret_access_key = ${AWS}`, `"SecretAccessKey": "${AWS}"`, `AWS_SECRET_ACCESS_KEY=${AWS}`, `<SecretAccessKey>${AWS}</SecretAccessKey>`, `aws configure set aws_secret_access_key ${AWS}`, `\\"secretAccessKey\\": \\"${AWS}\\"`], no = [`checksum ${AWS.slice(0, 39)}w`, "aws_secret_access_key = <your key>", `aws_secret_access_key = ${"x".repeat(40)}`, "aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "password=hunter2hunter2"];
      const c = await SG.checkText(pb, "t", [...yes, ...no].join("\n"), known), ls = c.finds.filter((x) => x.what === "key").flatMap((x) => x.places.map((q) => q.line)).sort((a, b) => a - b); check("the secret half of an AWS key is found beside its name, and hidden; not without the name, no placeholder, not AWS's example, no password= in general", ls.join() === yes.map((_, i) => i + 1).join() && !J(c).includes(AWS), J([ls, c]).replaceAll(AWS, "THE-SECRET")); }
    { for (let i = 0; i < 1001; i++) put(`many/f${i}.md`, `${i}\n`); save(); const p = await see(), s = await trySend(p), n = p.files.length, told = await SG.findsTold(pb, known); back();
      check("too many files is a reason of its own, with the number and the limit; none of them is called too large", p.stop?.code === "too-many" && p.stop.count === n && p.stop.most === 1000 && p.stop.searched === p.files.filter((x) => x.searched === "text" || x.searched === "bytes").length && p.stop.searched > 900 && p.stop.searched <= 1000 && p.stop.why.includes(`${n} files`) && p.stop.sync === true && !p.left.length && p.files.filter((x) => !x.text && x.why === "too-many").length === n - 1000 && p.unsearched.join() === p.files.filter((x) => x.searched === "too-many").map((x) => x.path).join() && p.unsearched.length > 0 && !s.ok && s.code === "too-many" && told.includes(`these are ${n} files`) && !/too large/.test(told), J([p.stop, p.left, s, n])); }
    // a text whose lines hide a key: UTF-16 by its mark, with a piece in 8 bits put at its end
    { const le = (t: string) => Buffer.from(t, "utf16le"), mixed = (t: string) => { const b = Buffer.concat([le("\ufeffhello\r\n"), Buffer.from(t)]); return b.length % 2 ? Buffer.concat([b, Buffer.from("\n")]) : b; }, row = `set T=${KEY}\r\n`, f = (p: Awaited<ReturnType<typeof see>>) => p.files.find((x) => x.path === "ps.txt") as any;
      put("ps.txt", mixed(row)); save(); const at = forkTip(), p = await see(), s = await trySend(p), k = p.finds.filter((x) => x.what === "key"), told = await SG.findsTold(pb, known); back();
      check("a key in 8 bits at the end of a UTF-16 text, whose lines do not show it, is found by the file's bytes, named once, and refuses the sending", f(p).text === true && f(p).encoding?.is === "UTF-16LE" && !f(p).lines.some((l: any) => l.t.includes("set T")) && k.length === 1 && k[0].places.length === 1 && k[0].places[0].path === "ps.txt" && k[0].places[0].bytes === true && !s.ok && s.code === "key" && forkTip() === at && told.includes('a key: "ps.txt", in its bytes, not in a line') && !J([p, s, told]).includes(KEY), J([p.finds, s, told]).replaceAll(KEY, "THE-KEY"));
      put("ps.txt", mixed("mail eva@mail.invalid, blue heron\r\n")); save(); const q = await see(); back(); check("only keys are looked for in such bytes", !q.finds.some((x) => x.places.some((y) => y.path === "ps.txt")), J(q.finds));
      put("ps.txt", mixed(row)); save(); const up0 = g(pb, "rev-parse", "@{u}").out; g(pb, "update-ref", "refs/remotes/origin/master", "HEAD"); put("ps.txt", Buffer.concat([le("\ufeffone more\r\n"), mixed(row).subarray(2)])); save(); const o = await see(); g(pb, "update-ref", "refs/remotes/origin/master", up0); back(); check("one that the public version of that file has in its bytes already is none", o.files.length === 1 && !o.finds.length, J(o.finds)); }
    // a value that was found as a key, wherever it stands
    { const PW = ["Zq9Lm", "T4vXc2b"].join(""), secretLine = `password: "${PW}"\n`; put("a-first.md", `run: login ${PW}\n`); put("conf.yml", secretLine); put(`for ${PW}.md`, "x\n"); put("z.bin", Buffer.from(`\0\0login ${PW}\0`)); save();
      const p = await see(), k = p.finds.filter((x) => x.what === "key"), c = await SG.checkText(pb, `with ${PW}`, `a\nb ${PW}`, known), s = await send({ title: `with ${PW}`, body: "", seen: p.seen }), told = await SG.findsTold(pb, known); back();
      check("every place where a key's value stands is a place of that find: another file, a name, a file that is no text, the title and the text; hidden in each", k.length === 1 && k[0].places.map((q) => `${q.path!.replace(/•/g, "")}:${q.line}${q.bytes ? "b" : ""}`).sort().join() === "a-first.md:1,conf.yml:1,for Zq9.md:0,z.bin:0b" && c.finds.length === 1 && c.finds[0].places.map((q) => `${q.in}:${q.line}`).join() === "title:1,text:2" && !s.ok && s.code === "key" && !J([p, c, s]).includes(PW) && told.includes('a key: "z.bin", somewhere in the file, which is no text') && !told.includes(PW), J([p.finds, c, s]).replaceAll(PW, "THE-VALUE"));
      put("a-first.md", `run: login ${PW}\n`); save(); const q = await see(), d = await SG.checkText(pb, "t", secretLine, known); back(); const inIt = q.finds.some((x) => x.places.some((y) => y.path === "a-first.md"));
      check("a value that only the text shows to be a key is named at its places in the files too", !inIt && d.finds.length === 1 && d.finds[0].places.map((x) => `${x.in}:${x.path ?? ""}:${x.line}`).join() === "text::1,file:a-first.md:1" && !J(d).includes(PW), J([q.finds, d]).replaceAll(PW, "THE-VALUE"));
      put(".npmrc.d/.netrc", `machine h.invalid\nlogin ana\npassword\n  ${PW}\n`); put("b.md", `${PW}\n`); save(); const n = await see(), nk = n.finds.filter((x) => x.what === "key"); back(); check("also the value on the line after its name in a sign-in file", nk.length === 1 && nk[0].places.map((x) => `${x.path}:${x.line}`).join() === ".npmrc.d/.netrc:4,b.md:1" && !J(n).includes(PW), J(n.finds).replaceAll(PW, "THE-VALUE")); }

    // what the version before was does not count: no text, too large
    { const up0 = g(pb, "rev-parse", "@{u}").out, large = "a line of a large file\n".repeat(100_000); put("was.dat", "old\0\n"); put("shrunk.md", large); put("gone.md", large); put("gone.bin", Buffer.alloc(21 * 1024 * 1024)); put("moved.bin", Buffer.from(`\0jon@mail.invalid ${"y".repeat(99)}`)); save(); g(pb, "update-ref", "refs/remotes/origin/master", "HEAD");
      put("was.dat", `now text\n${KEY} eva@mail.invalid\n`); put("shrunk.md", "small, eva@mail.invalid\n"); for (const f of ["gone.md", "gone.bin"]) rmSync(join(pb, f)); g(pb, "mv", "moved.bin", "there.bin"); save(); const p = await see(), s = await trySend(p), f = (n: string) => p.files.find((x) => x.path === n) as any; g(pb, "update-ref", "refs/remotes/origin/master", up0); back();
      check("a file that was no text and is text now is shown and searched as new, and its key refuses the sending; one that was too large is shown as it is now", f("was.dat").text && f("was.dat").before === "no-text" && f("was.dat").lines.map((l: any) => l.sign).join("") === "++" && p.finds.some((x) => x.what === "key" && x.places[0].path === "was.dat" && x.places[0].line === 2) && f("shrunk.md").before === "too-large" && whole(f("shrunk.md"), "-") === "small, eva@mail.invalid\n" && p.finds.find((x) => x.what === "email")?.places.length === 2 && !s.ok && s.code === "key" && !J(p).includes(KEY), J([p.finds, s]));
      check("the size of what was there before never stops the sending, taken out or made smaller; a file that is the same under another name is not searched and says so", p.stop === null && !p.left.length && f("gone.md").searched === "taken-out" && f("gone.bin").searched === "taken-out" && f("there.bin").searched === "public" && !p.finds.some((x) => x.value === "jon@mail.invalid"), J([p.stop, p.left, p.files.map((x) => [x.path, x.searched])])); }
    // one limit for all files together, and never all of them read at once
    { const trace = join(base, "git-trace.json"), conf = read(join(base, "gitconfig")); for (const [i, n] of ["a", "b", "c"].entries()) put(`big-${n}.bin`, Buffer.alloc(18 * 1024 * 1024, Buffer.from([0, i + 1]))); save(); writeFileSync(join(base, "gitconfig"), `${conf}[trace2]\n\teventTarget = ${trace.replace(/\\/g, "/")}\n`); const p = await see(); writeFileSync(join(base, "gitconfig"), conf); back();
      const reads = read(trace).split("\n").filter((l) => l.includes('"event":"start"') && /"cat-file","--batch"\]/.test(l)).length; check("files that are too much together are named and not sent, though each alone is not; they are read one after another", p.left.join() === "big-c.bin" && p.stop?.code === "too-much" && p.files.filter((x) => x.path.startsWith("big-") && x.searched === "bytes").length === 2 && reads === 2, J([p.left, p.stop, reads])); }

    // the environment, a setting that hides, and locks
    { const vars = { GIT_DIFF_OPTS: "-u0", GIT_EXTERNAL_DIFF: "false", GIT_NAMESPACE: "x", GIT_LITERAL_PATHSPECS: "1", GIT_OBJECT_DIRECTORY: join(base, "nowhere") }, a = await see(); Object.assign(process.env, vars); let b: unknown; try { b = await see(); } catch (e) { b = String(e); } finally { for (const k of Object.keys(vars)) delete process.env[k]; } check("git's variables in APAD's environment (GIT_DIFF_OPTS and the like) change nothing", J(a) === J(b) && a.files.some((f) => f.kind === "changed"), J(b)); }
    { const id = (c: string) => c.repeat(40), sub = (c: string) => { g(pb, "update-index", "--add", "--cacheinfo", `160000,${id(c)},inner`); g(pb, "commit", "-qm", "docs: inner"); }, up0 = g(pb, "rev-parse", "@{u}").out; put(".gitmodules", '[submodule "inner"]\n\tpath = inner\n\turl = ./inner\n\tignore = all\n'); save(); sub("1"); g(pb, "update-ref", "refs/remotes/origin/master", "HEAD"); sub("2");
      const p = await see(); g(pb, "update-ref", "refs/remotes/origin/master", up0); back(); check("a repository inside that moved on is shown, also where a setting tells git to be silent about it", p.files.length === 1 && p.files[0].path === "inner" && p.files[0].form?.is === "repository" && J(p.files[0]).includes(id("2")), J(p.files)); }
    { const { manifest } = await import("../server/copy"), { sourceProblem } = await import("../server/update-core"), D = join(base, "looked-at"), index = join(D, ".git", "index"); mkdirSync(join(D, "server"), { recursive: true }); for (const f of ["server/main.ts", "PROGRAM.files"]) writeFileSync(join(D, f), "x\n"); g(D, "init", "-q"); g(D, "add", "-A"); g(D, "commit", "-qm", "x"); g(D, "tag", "v1.2.3");
      const looks: Record<string, () => unknown> = { "the preview": () => SG.preview(D, null, sstate, known), "what a copy is made of": () => manifest(D, D, []).version, "the source of an update": () => sourceProblem(D) }, wrote: string[] = [], said: unknown[] = [];
      for (const [what, look] of Object.entries(looks)) { utimesSync(join(D, "PROGRAM.files"), 1e9, 1e9 + wrote.length + said.length); const was = readFileSync(index); said.push(await look()); if (!readFileSync(index).equals(was)) wrote.push(what); }
      check("APAD's own looks at a repository take no lock: git's index stays as it is, though a file's time has changed", !wrote.length && said[1] === "v1.2.3" && /not passed the tests/.test(String(said[2])), J([wrote, said])); }
    SG.forgetSent(sstate); gh.pulls.splice(1); await trySend(await see());
  }
  { // too large to be shown whole: named, and not sent
    writeFileSync(join(pb, "huge.md"), "a line of a large file\n".repeat(100_000)); g(pb, "add", "-A"); g(pb, "commit", "-qm", "docs: huge");
    const p = await see(), s = await send({ title: "t", body: "", seen: p.seen, asked: p.asks }), f = p.files.find((x) => x.path === "huge.md") as any;
    check("a file too large to be shown whole is named, with its size, nothing is sent, and the session of Fix it is told", p.left.join() === "huge.md" && p.unsearched.join() === "huge.md" && f.searched === "too-large" && f.text === false && f.why === "too-large" && f.bytes === 2_300_000 && p.stop?.code === "too-much" && p.stop.sync === true && /these files are too large for it \(at most 2 MB for a text.*"huge\.md"\. Ask the user/.test(await SG.findsTold(pb, known)) && !s.ok && s.code === "too-much" && /huge\.md/.test(s.why), J([p.stop, s])); g(pb, "reset", "-q", "--hard", "HEAD~1");
  }
  { // the account's copy: another repository has its name; and a copy whose name GitHub alone knows
    const st2 = join(base, "state2"), look = () => SG.preview(pb, A, st2, known); mkdirSync(st2);
    gh.setLogin("other-user"); gh.repo("other-user", "apad-playbook", { private: false }); const a = await look();
    gh.repo("other-user", "my-rules", { private: false, fork: true, parent: { full_name: "keeper/apad-playbook" } }); const s = await SG.send(pb, A, st2, { title: "t", body: "", seen: a.seen, asked: a.asks }, known), b = await look();
    check("the copy is shown by the name it will have, and nothing goes to one with another name than was shown: that one is shown next", a.copy?.name === "apad-playbook-1" && !a.copy.there && !s.ok && s.code === "changed" && s.why.includes("github.com/other-user/my-rules") && b.copy?.name === "my-rules" && b.copy.there && gh.pulls.length === 1, J({ a: a.copy, s, b: b.copy })); gh.setLogin("helper-user");
  }
  { // git that gives no answer is not "nothing is there"
    const sure = async (dir: string) => SG.upstreamOf(dir, true).then((u) => (u ? "there" : "none"), (e) => `no answer: ${(e as Error).message}`), lone = join(base, "lone"); mkdirSync(lone); g(lone, "init", "-q"); const plain = join(base, "no-git-here");
    const said = [await sure(pb), await sure(lone), await sure(plain)], shown = await SG.preview(plain, A, st, known).then((x) => x.stop?.code ?? "shown", () => "thrown");
    check("when git does not answer, that is said: never that the playbook is not on GitHub", said[0] === "there" && said[1] === "none" && /^no answer: git could not read the playbook/.test(said[2]) && shown === "thrown" && await SG.upstreamOf(plain) === null, J([said, shown]));
  }
  { // what the page asks, through a real server
    const cfg = join(base, "cfg.md"), ss = join(base, "server-state"); mkdirSync(ss); const temp = join(base, "server-temp"); mkdirSync(temp); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${roots}\n## Claude\n- command: "${process.execPath}" "${join(base, "fake-claude.ts")}"\n`); writeFileSync(join(base, "fake-claude.ts"), "setTimeout(() => {}, 120000);\n");
    const srv = await startTestServer({ config: cfg, state: ss, env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp, APAD_PLAYBOOK_DIR: pb, APAD_TEST_GH: "none", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    try {
      const headers = { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, ask = async (path: string, b?: unknown) => finished(await fetch(`${srv.base}/api/playbook/suggest${path}`, { headers, ...(b ? { method: "POST", body: J(b) } : {}) }), headers);
      const p = await ask(""), c = await ask("/check", { title: "harbour-ledger", body: `${roots}` }), no = await ask("/check", { title: 1 }), s = await ask("", { title: "t", body: "", seen: p.j.seen, asked: true });
      check("the server gives the preview, the finds in what is typed (with the projects and folders of its own settings), and refuses a sending with its reason", p.status === 200 && p.j.files.length > 3 && p.j.stop?.code === "no-sign-in" && p.j.finds.some((x: any) => x.what === "project") && c.status === 200 && c.j.finds.map((x: any) => x.what).sort().join() === "folder,project" && no.status === 400 && s.status === 409 && s.j.code === "no-sign-in", J([p.j.stop, p.j.finds, c, no, s]));
      // one sending at a time: a second one, and whoever looks meanwhile, gets the name of the one that runs
      await fetch(`${srv.base}/api/secrets`, { method: "POST", headers, body: J({ key: "github_token", value: TOKEN }) }); const see2 = await ask(""), gate = join(base, "gate"), hook = join(fork, "hooks", "pre-receive"), slash = (x: string) => x.replace(/\\/g, "/"); writeFileSync(gate, ""); mkdirSync(join(fork, "hooks"), { recursive: true }); writeFileSync(hook, `#!/bin/sh\n: > "${slash(gate)}-in"\nwhile [ -e "${slash(gate)}" ]; do sleep 0.1; done\n`); chmodSync(hook, 0o755);
      try {
        const post = (t: string) => fetch(`${srv.base}/api/playbook/suggest`, { method: "POST", headers, body: J({ title: t, body: "Why.", seen: see2.j.seen, asked: see2.j.asks }) }), one = await post("The first"), job = (await one.json() as any).job, job1 = () => fetch(`${srv.base}/api/job?id=${job}`, { headers }).then((r) => r.json()) as Promise<any>;
        await until(async () => existsSync(`${gate}-in`) || !(await job1()).running); const two = await post("The second"), twoSays = await two.json() as any, during = (await ask("")).j.sending, pullsThen = gh.pulls.length; rmSync(gate); let end: any; await until(async () => !(end = await job1()).running); const after = await ask("");
        check("while a suggestion is sent, a second one is refused with the name of the first, and the preview gives it too; the answer says what was sent, and then nothing runs", one.status === 202 && typeof job === "string" && two.status === 409 && twoSays.sending === job && during === job && end.ok === true && end.title === "The first" && end.body === "Why." && end.tree === see2.j.tree && after.j.sending === undefined && gh.pulls.length <= Math.max(pullsThen, 1) && !gh.pulls.some((x) => x.title === "The second"), J([one.status, job, two.status, twoSays, during, end, after.j.sending]));
      } finally { rmSync(gate, { force: true }); rmSync(hook, { force: true }); }
      const sync = async (finds: boolean) => finished(await fetch(`${srv.base}/api/playbook/sync`, { method: "POST", headers, body: J({ finds }) }), headers), [first, fixIt] = await Promise.all([sync(false), sync(true)]);
      check("a Playbook sync that starts while Fix it is under way: the answer says whether the session has the marked places, and gives them if not; the run that did not start leaves nothing", readdirSync(temp).filter((x) => x.startsWith("apad-sync-")).length === 1 && first.j.session?.id === fixIt.j.session?.id && first.j.created !== fixIt.j.created && (fixIt.j.created === true || (fixIt.j.told === false && /may be private/.test(fixIt.j.say))), J([first, fixIt]));
    } finally { srv.proc.kill(); await srv.proc.exited; }
  }
  check("the token went only to the GitHub API (never into a request elsewhere or a git remote setting)", gh.seen.every((x) => x.host === "api") && !read(join(pb, ".git", "config")).includes(TOKEN) && !g(pb, "remote", "-v").out.includes("helper-user"), "");
  gh.repo("keeper", "apad-playbook", { private: false, permissions: { push: true } });
  const r1 = await SG.pushRight(pb, A, upInfo);
  check("who may push is kept for a while (10 minutes), then asked again", r1.right === "no", JSON.stringify(r1));

  // 5. the maintainers take the suggestion as another commit: the local commits go by themselves
  const mine = g(pb, "rev-parse", "HEAD").out, tip5 = raw(fork, "rev-parse", SG.SUGGEST_BRANCH).toString().trim();
  g(other, "pull", "-q", "--ff-only", "origin", "master"); g(other, "fetch", "-q", fork, SG.SUGGEST_BRANCH); g(other, "merge", "-q", "--squash", "FETCH_HEAD"); g(other, "commit", "-qm", "docs(lesson): a generic lesson (#1)"); g(other, "push", "-q", "origin", "master");
  up("extra.md", "extra, later\n", "docs: a later change on top"); // GitHub moved on after the merge
  gh.pulls[0].state = "closed"; // merged
  const pv5 = await see();
  { const st = await state(), held = await PB.autoUpdate(st, true); check("taken, while a playbook session is open: nothing moves", !!held && "why" in held && g(pb, "rev-parse", "HEAD").out === mine, J(held)); }
  writeFileSync(join(pb, "dirty.md"), "x\n"); { const held = await PB.autoUpdate(await state()); check("taken, with unsaved changes: nothing moves", !!held && "why" in held && g(pb, "rev-parse", "HEAD").out === mine, J(held)); } rmSync(join(pb, "dirty.md"));
  { const taken = () => g(pb, "for-each-ref", "refs/apad/taken/").out, lock = join(pb, ".git", "index.lock"); writeFileSync(lock, ""); const st = await state(); await PB.autoUpdate(st); await PB.autoUpdate(st); rmSync(lock);
    check("taken, but the branch cannot be moved (another git's lock): nothing moves, and no copy more is kept with each look", taken() === "" && g(pb, "rev-parse", "HEAD").out === mine, taken()); }
  const st5 = await state(), a5 = await PB.autoUpdate(st5); // the fetch result is named when the check fails (intermittent on Windows hosted runners)
  const kept5 = g(pb, "for-each-ref", "--format=%(refname) %(objectname)", "refs/apad/taken/").out;
  check("after the suggestion is merged as another commit (and GitHub moved on): it is no longer shown as open; the local commits are dropped, the playbook is GitHub's version again, the old tip kept under refs/apad/taken/<UTC time>", pv5.open === null && SG.loadSent(sstate) === null && !!a5 && "updated" in a5 && g(pb, "rev-parse", "HEAD").out === g(pb, "rev-parse", "@{u}").out && g(pb, "status", "--porcelain").out === ""
    && /^refs\/apad\/taken\/\d{8}T\d{9}Z [0-9a-f]+$/.test(kept5) && kept5.endsWith(mine) && tip5 !== mine, JSON.stringify({ a5, kept5, offline: st5.offline, fetchError: st5.fetchError, ahead: st5.ahead, behind: st5.behind, git: g(pb, "version").out }));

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
