// bun tools/suggest-test.ts [-v] — D108 the playbook's own local changes (~5 s, selftest phase `suggest`, both systems):
// combining them with newer GitHub versions (no model: rebase, a kept copy, a clash changes nothing), dropping what GitHub
// already has, and sending them as one suggestion when this computer may not push (D145: what is shown against every
// object and request that leaves, what may be private; a stand-in GitHub API + local bare repositories for the git side). Temp folders only; no network, no model tokens.
import "./help";
import { checker, testGit } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubStandIn } from "./github-standin";
import { finished, startTestServer } from "./test-server";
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
  const known = OUT.knownHere({ pb, folders: [roots, homeHere], projects: ["harbour-ledger", "playbook"].map((name) => ({ name, path: join(roots, name) })), secrets: [TOKEN, OWN_KEY] });
  const see = (as: typeof A | null = A) => SG.preview(pb, as, sstate, known), send = (text: { title: string; body: string; seen?: string; asked?: string[] }, as: typeof A | null = A) => SG.send(pb, as, sstate, text, known);
  const whole = (f: any, not: string) => f.lines.filter((l: any) => l.sign !== not).map((l: any) => l.t + (l.noEnd ? "" : "\n")).join("");
  const raw = (dir: string, ...a: string[]) => Buffer.from(Bun.spawnSync(["git", "-C", dir, ...a], { env: process.env as any, windowsHide: true } as any).stdout), objects = (dir: string) => new Map(raw(dir, "cat-file", "--batch-all-objects", "--batch-check", "--unordered").toString().split("\n").filter(Boolean).map((l) => l.split(" ") as [string, string]));

  const pv = await see();
  check("the preview holds only this computer's change (not GitHub's newer one), whole, with who, where and the public copy to be made; nothing open yet",
    J(pv.files) === J([{ path: "lesson.md", kind: "new", text: true, lines: [{ n: 1, sign: "+", t: "- L1 WHEN x -> y. Why: z." }] }]) && J(pv.who) === J({ name: "helper-user", address: "1+helper-user@users.noreply.github.com", zone: "+0000" }) && pv.to?.name === "keeper/apad-playbook" && J(pv.copy) === J({ name: "apad-playbook", url: "https://github.com/helper-user/apad-playbook", there: false })
    && pv.open === null && pv.right === "no" && pv.stop === null && !pv.finds.length && pv.commits.length === 1 && !J(pv).includes("t@example.invalid"), J(pv));
  writeFileSync(join(pb, "dirty.md"), "x\n"); const sd = await send({ title: "t", body: "", seen: pv.seen }), pd = await see(); rmSync(join(pb, "dirty.md"));
  const s0 = await send({ title: "t", body: "", seen: pv.seen }, null), p0 = await see(null);
  check("not sent: with unsaved changes, or without a GitHub sign-in (plain reasons, the same the preview gives; the files are shown all the same)", !sd.ok && /unsaved/.test(sd.why) && sd.sync === true && pd.stop?.code === "unsaved" && !s0.ok && s0.code === "no-sign-in" && !s0.sync && /GitHub sign-in/.test(s0.why) && p0.stop?.code === "no-sign-in" && p0.files.length === 1, J({ sd, s0 }));
  const bad = [await send({ title: "t", body: "" }), await send({ title: "t", body: "", seen: "0".repeat(64) }), await send({ title: " ", body: "", seen: pv.seen }), await send({ title: "x".repeat(201), body: "", seen: pv.seen }), await send({ title: "a\nb", body: "", seen: pv.seen }), await send({ title: "t", body: "x".repeat(20001), seen: pv.seen })];
  check("not sent: what was shown is not said or no longer true; no title, one of two lines, a title or a text that is too long (said, never cut)", bad.map((x) => !x.ok && x.code).join() === "changed,changed,text,text,text,text" && gh.pulls.length === 0 && !gh.seen.some((x) => x.method !== "GET"), J(bad));

  { // each kind of change, a line that was put in and taken out again, and every object and request against the preview
    const L = (msg: string) => { g(pb, "add", "-A"); testGit(["-C", pb, "commit", "-qm", msg], { env: { ...process.env, GIT_AUTHOR_NAME: "Private Name", GIT_AUTHOR_EMAIL: "private@home.invalid", GIT_COMMITTER_NAME: "Private Name", GIT_COMMITTER_EMAIL: "private@home.invalid", GIT_AUTHOR_DATE: "1700000000 +0530", GIT_COMMITTER_DATE: "1700000000 +0530" } }); };
    const odd = "Grüße an Zoë.md", long = Array.from({ length: 400 }, (_, i) => `- line ${i + 1}`);
    writeFileSync(join(pb, "lesson.md"), "- L1 WHEN x -> y. Why: z.\n- PUT-IN-BETWEEN\n"); L("docs: EARLIER-MESSAGE one");
    writeFileSync(join(pb, "lesson.md"), "- L1 WHEN x -> y. Why: z.\n"); mkdirSync(join(pb, "with space")); writeFileSync(join(pb, "with space", odd), "erste Zeile\r\nzweite Zeile\r\nohne Ende"); writeFileSync(join(pb, "picture.png"), Buffer.from([0x89, 0x50, 0, 1, 2, 255])); writeFileSync(join(pb, "empty.md"), "");
    writeFileSync(join(pb, "rules.md"), read(join(pb, "rules.md")).replace("- R2 two", "- R2 two, sharper\n++ a line of plus signs")); rmSync(join(pb, "notes.md")); L("docs: EARLIER-MESSAGE two");
    // settings of this computer that would sign, change or add to what goes, a hook that would run, a tag
    for (const [k, v] of [["commit.gpgSign", "true"], ["push.gpgSign", "if-asked"], ["i18n.commitEncoding", "ISO-8859-1"], ["push.followTags", "true"], ["diff.noprefix", "true"], ["diff.context", "0"], ["core.hooksPath", join(base, "hooks").replace(/\\/g, "/")]]) g(pb, "config", k, v);
    mkdirSync(join(base, "hooks")); for (const h of ["pre-push", "commit-msg", "pre-commit", "reference-transaction"]) writeFileSync(join(base, "hooks", h), `#!/bin/sh\necho ran >> '${join(base, "hook-ran").replace(/\\/g, "/")}'\nexit 1\n`, { mode: 0o755 });
    testGit(["-C", pb, "-c", "core.hooksPath=", "tag", "-a", "-m", "a private tag", "mine", g(pb, "merge-base", "@{u}", "HEAD").out], { env: process.env });
    const local1 = g(pb, "rev-parse", "HEAD:lesson.md").out; testGit(["-C", pb, "-c", "core.hooksPath=", "replace", local1, g(pb, "rev-parse", "HEAD:rules.md").out], { env: process.env }); // git then shows another text here than it sends
    const p = await see(), f = (n: string) => p.files.find((x) => x.path === n) as any, tip = g(pb, "rev-parse", "HEAD").out, refs = g(pb, "for-each-ref").out;
    check("each file as a whole: new, changed, removed; Windows line ends, a missing last one, spaces and other letters in the name, an empty file; a picture by its size, named as not searched",
      p.files.map((x) => `${x.path}:${x.kind}:${x.text}`).sort().join() === ["notes.md:removed:true", "empty.md:new:true", "lesson.md:new:true", "picture.png:new:false", "rules.md:changed:true", `with space/${odd}:new:true`].sort().join()
      && whole(f(`with space/${odd}`), "-") === "erste Zeile\r\nzweite Zeile\r\nohne Ende" && whole(f("rules.md"), "-") === read(join(pb, "rules.md")) && whole(f("rules.md"), "+") === g(pb, "show", `${p.base}:rules.md`).out + "\n" && whole(f("lesson.md"), "-") === "- L1 WHEN x -> y. Why: z.\n" && f("rules.md").lines.filter((l: any) => l.sign !== " ").length === 3 && f("notes.md").lines[0].sign === "-" && f("empty.md").lines.length === 0 && f("picture.png").bytes === 6 && p.unsearched.join() === "picture.png", J(p));
    const pic = await SG.bytesOf(pb, p.tree!, "picture.png"), none = [await SG.bytesOf(pb, p.tree!, "rules.md"), await SG.bytesOf(pb, p.tree!, "gone.png"), await SG.bytesOf(pb, "HEAD", "picture.png")];
    check("a file that is no text can be had as it would be sent; a text, a name that is not there and any other version are refused", !!pic && Buffer.from(pic).equals(Buffer.from([0x89, 0x50, 0, 1, 2, 255])) && none.every((x) => x === null), J([pic, none]));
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
    const W = await OUT.search(['C:\\Users\\Ana\\x.md', '"C:\\\\Users\\\\Ana\\\\x"', "/c/Users/Ana/x", "c:/users/ana", "C:\\Users\\Anabel"].map((t, i) => ({ in: "text" as const, line: i + 1, t })), { folders: ["C:\\Users\\Ana"], names: [], words: [], secrets: [] }, pb);
    check("a Windows folder in each way it is written; not one whose name only begins so", W.finds.flatMap((x) => x.places.map((q) => q.line)).sort().join() === "1,2,3,4", J(W.finds));
  }
  { // too large to be shown whole: named, and not sent
    writeFileSync(join(pb, "huge.md"), "a line of a large file\n".repeat(100_000)); g(pb, "add", "-A"); g(pb, "commit", "-qm", "docs: huge");
    const p = await see(), s = await send({ title: "t", body: "", seen: p.seen, asked: p.asks }), f = p.files.find((x) => x.path === "huge.md") as any;
    check("a file too large to be shown whole is named, with its size, and nothing is sent", p.left.join() === "huge.md" && f.text === false && f.bytes === 2_300_000 && p.stop?.code === "too-much" && !s.ok && s.code === "too-much" && /huge\.md/.test(s.why), J([p.stop, s])); g(pb, "reset", "-q", "--hard", "HEAD~1");
  }
  { // the account's copy: another repository has its name; and a copy whose name GitHub alone knows
    const st2 = join(base, "state2"), look = () => SG.preview(pb, A, st2, known); mkdirSync(st2);
    gh.setLogin("other-user"); gh.repo("other-user", "apad-playbook", { private: false }); const a = await look();
    gh.repo("other-user", "my-rules", { private: false, fork: true, parent: { full_name: "keeper/apad-playbook" } }); const s = await SG.send(pb, A, st2, { title: "t", body: "", seen: a.seen, asked: a.asks }, known), b = await look();
    check("the copy is shown by the name it will have, and nothing goes to one with another name than was shown: that one is shown next", a.copy?.name === "apad-playbook-1" && !a.copy.there && !s.ok && s.code === "changed" && s.why.includes("github.com/other-user/my-rules") && b.copy?.name === "my-rules" && b.copy.there && gh.pulls.length === 1, J({ a: a.copy, s, b: b.copy })); gh.setLogin("helper-user");
  }
  { // what the page asks, through a real server
    const cfg = join(base, "cfg.md"), ss = join(base, "server-state"); mkdirSync(ss); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${roots}\n`);
    const srv = await startTestServer({ config: cfg, state: ss, env: { ...process.env, APAD_PLAYBOOK_DIR: pb, APAD_TEST_GH: "none", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    try {
      const headers = { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, ask = async (path: string, b?: unknown) => finished(await fetch(`${srv.base}/api/playbook/suggest${path}`, { headers, ...(b ? { method: "POST", body: J(b) } : {}) }), headers);
      const p = await ask(""), c = await ask("/check", { title: "harbour-ledger", body: `${roots}` }), no = await ask("/check", { title: 1 }), s = await ask("", { title: "t", body: "", seen: p.j.seen, asked: true });
      check("the server gives the preview, the finds in what is typed (with the projects and folders of its own settings), and refuses a sending with its reason", p.status === 200 && p.j.files.length > 3 && p.j.stop?.code === "no-sign-in" && p.j.finds.some((x: any) => x.what === "project") && c.status === 200 && c.j.finds.map((x: any) => x.what).sort().join() === "folder,project" && no.status === 400 && s.status === 409 && s.j.code === "no-sign-in", J([p.j.stop, p.j.finds, c, no, s]));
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
