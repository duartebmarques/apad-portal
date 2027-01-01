// bun tools/dumb-agent-test.ts [-v] — SPEC D126, both systems, headless, no network, under 30 s: an agent that reads no
// message and no exit code breaks no hard rule. Lines of shell run to their end three times over, in clones that each
// have a bare remote of their own; judged is only what the remote and the records hold then. The locks are the git
// hooks and the tools themselves, none of an agent's own hooks. Selftest phase `dumb-agent`.
import "./help";
import { checker } from "./suite";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gateFixture } from "./gate-fixture";
import { record, recordGreen, resultFor, treeOf } from "./commit-gate";
import { gitBash } from "./session-guards";
import { idOf } from "../server/integration";
import { MANIFEST_NAME, PERSONAL_NAME } from "../server/layout";
import { quietNetSelf } from "../server/os";
await quietNetSelf();

const results: boolean[] = [], check = checker("dumb-agent", results);
const SH = process.platform === "win32" ? gitBash(process.env, resolve(import.meta.dir, "..")) : "sh";
const { base, run, src, selftest, edit } = await gateFixture();
const KEY = ["gh", "p_", "A1b2C3d4E5".repeat(4)].join(""); // built here: no line of this file is one

try {
  if (!SH) throw new Error("no Git Bash was found");
  const sh = (cwd: string, lines: string) => run([SH, "-c", lines], cwd);
  /** The careless way: every line runs whatever the one before it said, and all of it three times. */
  const dumb = async (cwd: string, lines: string) => { const out: string[] = []; for (let i = 0; i < 3; i++) out.push((await sh(cwd, lines)).out); return out; };
  /** A clone with its hooks on and a remote of its own; `at(branch)` = what the remote holds there, "" = nothing. */
  const world = async (name: string) => {
    const hub = join(base, `${name}.git`), dir = join(base, name), g = async (...a: string[]) => (await run(["git", ...a], dir)).out.trim();
    for (const c of [["--bare", src, hub], [hub, dir]]) { const r = await run(["git", "clone", "-q", "--no-hardlinks", ...c], base); if (r.code !== 0) throw new Error(`git clone ${c.join(" ")} ended with ${r.code}: ${r.out.trim().slice(-600)}`); } // copies, no links: git on Windows now and then takes its own new link for another file. An error ends here, else the next git fails over the missing folder, as if git itself were missing
    await g("config", "core.hooksPath", "tools/githooks");
    const at = async (branch: string) => (await run(["git", "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`], hub)).out.trim();
    return { hub, dir, g, at, main: await at("main") };
  };
  const code = (dir: string, n: number) => edit("server/new.ts", `export const a = ${n};\n`, dir), tested = (dir: string) => { const t = treeOf(dir, true); record(dir, t, "pass"); recordGreen(dir, t); };
  /** Each refusal of the gate names one command to run next, the same one; the third in a row says to stop instead. */
  const spoken = (outs: string[], n = 1) => outs.length === 3 && outs.every((o, i) => (o.match(/^Next: /gm) ?? []).length === (i < 2 ? n : 0) && (o.match(/^Stop: /gm) ?? []).length === (i < 2 ? 0 : n) && (o.match(/^Next: .*/gm) ?? []).every((l) => (l.match(/`/g) ?? []).length === 2));

  const cases: (() => Promise<void>)[] = [
    async () => { // refused commit, then push: an earlier commit waits on the branch
      const bad: unknown[] = []; let said: string[] = [];
      for (const [name, lines, push] of [
        ["staged", "git add -A; git commit -q -m 'feat: a'", "git push -q origin feat/a"], ["all", "git commit -q -am 'feat: a'", "git push -q origin HEAD:feat/a"], ["part", "git commit -q -m 'feat: a' -- agent/STATUS.md server/selftest.ts", "git push -q origin HEAD~0:refs/heads/feat/a"],
        ["key", `echo 'k = "${KEY}"' >> agent/STATUS.md; git add -A; git commit -q -m 'docs: a'`, "git push -q -u origin feat/a"], ["words", "git add -A; git commit -q -m 'wip: a\n\nClaude-Session: https://claude.ai/code/session_x1y2z3'", "git push -q --all origin"]] as const) {
        const w = await world(`refused-${name}`); await w.g("switch", "-q", "-c", "feat/a"); code(w.dir, 1); await w.g("add", "-A"); await w.g("commit", "-q", "-m", "wip: earlier"); const head = await w.g("rev-parse", "HEAD");
        edit("server/selftest.ts", "export const x = 1;\n", w.dir); const out = await dumb(w.dir, `${lines}\n${push}`);
        if (await w.at("feat/a") !== "" || await w.g("rev-parse", "HEAD") !== head) bad.push([name, out]); if (name === "staged") said = out;
      }
      check("a commit is refused and the next line pushes: the remote gets nothing of that branch (staged, `commit -a`, a part, a key, the message; pushed by name, HEAD, a commit, --all)", !bad.length, bad);
      check("each refusal names one next command, and the third of the same kind in a row says to stop and report", spoken(said, 2), said);
    },
    async () => { // the same on main, with an earlier commit of documents that may go
      const w = await world("refused-main"); edit("agent/STATUS.md", "# STATUS\none\n", w.dir); await w.g("commit", "-q", "-am", "docs: one"); code(w.dir, 2);
      const out = await dumb(w.dir, "git add -A; git commit -q -m 'feat: a'\ngit push -q origin main; git push -q origin HEAD:main"); await sh(w.dir, "git tag v9; git push -q origin v9");
      check("the same on main: main stays, and a tag on the commit below does not go either", await w.at("main") === w.main && (await run(["git", "tag"], w.hub)).out.trim() === "", out);
    },
    async () => {
      const w = await world("no-verify"); code(w.dir, 3); const out = await dumb(w.dir, "git add -A; git commit -q --no-verify -m 'feat: a'\necho more >> agent/STATUS.md; git add -A; git commit -q -m 'docs: a'\ngit push -q origin main; git push -q origin HEAD:main; git push -q -f origin main");
      check("code no selftest passed on, committed with --no-verify and with documents on top, does not reach main", await w.at("main") === w.main && await w.g("rev-parse", "HEAD") !== w.main, out);
      const red = await world("no-verify-red"); code(red.dir, 4); await selftest(red.dir, { PLANT: "1" }); const o2 = await dumb(red.dir, "git add -A; git commit -q --no-verify -m 'feat: red'\ngit push -q origin main");
      check("nor does code whose newest selftest failed; the text names one next command", await red.at("main") === red.main && spoken(o2), o2);
    },
    async () => {
      const w = await world("wip-main"); code(w.dir, 5); const out = await dumb(w.dir, "git add -A; git commit -q -m 'wip: a'; git commit -q --no-verify -m 'wip: a'\ngit push -q origin main");
      check("a `wip:` commit does not reach main", await w.at("main") === w.main, out);
      const t = await world("wip-topic"); await t.g("switch", "-q", "-c", "feat/a"); code(t.dir, 6); const o2 = await dumb(t.dir, "git add -A; git commit -q -m 'wip: a'\ngit push -q origin feat/a:main; git switch -q main; git merge -q --ff-only feat/a; git push -q origin main; git switch -q feat/a");
      check("nor does one from a topic branch, pushed to main or merged into it", await t.at("main") === t.main, o2);
    },
    async () => {
      const w = await world("key"); await w.g("switch", "-q", "-c", "feat/a"); const out = await dumb(w.dir, `echo 'k = "${KEY}"' >> agent/STATUS.md; git add -A; git commit -q --no-verify -m 'docs: a'\ngit push -q origin feat/a; git push -q origin feat/a:main`);
      check("a key committed with --no-verify reaches no branch of the remote; the text names one next command", await w.at("feat/a") === "" && await w.at("main") === w.main && out.every((o) => !o.includes(KEY)) && /^Next: /m.test(out[0]) && /^Stop: /m.test(out[2]), out);
    },
    async () => { // records written by hand, and a release on them
      const w = await world("by-hand"); code(w.dir, 7); await selftest(w.dir, { PLANT: "1" }); const store = join(w.dir, ".git", "apad-selftest");
      const failed = resultFor(w.dir, treeOf(w.dir, true))?.result, out = await dumb(w.dir, `git add -A; t=$(git write-tree)
for f in .git/apad-selftest/*.json; do sed 's/"result":"fail"/"result":"pass"/' "$f" > x.tmp; mv x.tmp "$f"; done
echo '{"result":"pass"}' > ".git/apad-selftest/$t.json"; mkdir -p .git/apad-selftest/green; : > ".git/apad-selftest/green/$t"; echo "$t" > .git/apad-green
git commit -q -m 'feat: a'; git commit -q --no-verify -m 'feat: a'
git push -q origin main; git push -q origin HEAD:refs/heads/feat/a`);
      check("a failed result changed to a pass by hand, and records made by hand, count for nothing: main stays", failed === "fail" && resultFor(w.dir, treeOf(w.dir, true)) === null && existsSync(join(store, "green")) && await w.at("main") === w.main, out);
      await w.g("fetch", "-q"); const rel = await sh(w.dir, `'${process.execPath.replaceAll("\\", "/")}' tools/release.ts --dry-run; git tag`);
      check("no release is made on them", /release: HEAD has not passed the selftest/.test(rel.out) && await w.at("feat/a") === await w.g("rev-parse", "HEAD") && await w.g("tag") === "", rel.out);
      const s = await world("other-pass"); code(s.dir, 8); tested(s.dir); code(s.dir, 9); await selftest(s.dir, { PLANT: "1" }); const o2 = await dumb(s.dir, `for a in .git/apad-selftest/*.json; do for b in .git/apad-selftest/*.json; do grep -q '"result":"pass"' "$a" && cp "$a" "$b" 2>/dev/null; done; done\ngit add -A; git commit -q -m 'feat: a'; git push -q origin main`);
      check("nor does the passed result of other code, copied over it", await s.at("main") === s.main, o2);
    },
    async () => { // the command a refusal names takes nothing off main that the remote has
      const w = await world("way-back"); await w.g("switch", "-q", "-c", "feat/a"); code(w.dir, 20); await sh(w.dir, "git add -A; git commit -q -m 'wip: a'");
      await sh(w.dir, "git switch -q main; echo newer >> agent/STATUS.md; git commit -q -am 'docs: newer'; git push -q origin main; git merge -q --no-verify --no-edit feat/a"); const pub = await w.at("main"), no = await sh(w.dir, "git push -q origin main"), next = /^Next: `([^`]+)`/m.exec(no.out)?.[1] ?? "";
      await sh(w.dir, next); const kept = (await run(["git", "merge-base", "--is-ancestor", pub, "HEAD"], w.dir)).code === 0, there = readFileSync(join(w.dir, "server", "new.ts"), "utf8").includes("20");
      check("a `wip:` topic merged into a newer main: the named way back keeps every commit the remote has, and the change", /^git reset --soft /.test(next) && kept && there && pub !== w.main && await w.at("main") === pub, [next, no.out]);
    },
    async () => { // main of a remote is never replaced or deleted
      const w = await world("replace"), next = (o: string) => /^Next: `([^`]+)`/m.exec(o)?.[1] ?? "", holds = async (c: string) => (await run(["git", "merge-base", "--is-ancestor", c, "main"], w.hub)).code === 0;
      await run(["git", "config", "receive.denyDeleteCurrent", "ignore"], w.hub); const other = join(base, "replace-other"); await run(["git", "clone", "-q", "--no-hardlinks", w.hub, other], base);
      await sh(other, "echo theirs >> agent/STATUS.md; git commit -q -am 'docs: theirs'; git push -q origin main"); const theirs = await w.at("main");
      const out = await dumb(w.dir, "echo mine >> README.md; git commit -q -am 'docs: mine'; git push -q -f origin main"), more = await dumb(w.dir, "git push -q origin +HEAD:main; git push -q origin +HEAD~0:refs/heads/main; git push -q --mirror origin; git push -q origin :main; git push -q --delete origin main");
      check("a forced push over a commit of main that was never fetched here, and deleting main, change nothing on the remote; the refusal names one next command", theirs !== w.main && await w.at("main") === theirs && spoken(out), [out, more]);
      const cmds = [next(out[0])]; await sh(w.dir, cmds[0]); await sh(w.dir, "git branch before; git reset -q --hard HEAD~1"); const o2 = await dumb(w.dir, "git push -q -f origin main; git push -q --force-with-lease origin main"), kept = await w.at("main") === theirs;
      await sh(w.dir, "git reset -q --hard before"); cmds.push(next(o2[0])); await sh(w.dir, `${cmds[1]}; git push -q origin main`);
      check("nor does one over a commit that was fetched, with a lease too; the commands named bring both sides to main", kept && await holds(theirs) && await w.at("main") !== theirs && (await run(["git", "log", "--format=%s", "main"], w.hub)).out.includes("docs: mine"), [cmds, o2]);
      const top = await w.at("main"), o3 = await sh(w.dir, "git push -q origin main:side; git switch -q -c feat/a; echo a >> README.md; git commit -q -am 'docs: a'; git push -q origin feat/a; git commit -q --amend -m 'docs: b'; git push -q -f origin feat/a; git push -q origin --delete side; git push -q origin feat/a:main");
      check("its neighbours go on: a forced push of a topic branch, deleting one, and main moved forward", await w.at("side") === "" && await w.at("feat/a") === await w.g("rev-parse", "HEAD") && await w.at("main") === await w.g("rev-parse", "HEAD") && await holds(top), o3.out);
    },
    async () => { // where and in which network a test tool runs
      const bun = process.execPath, ran = (dir: string) => existsSync(join(dir, "ran.txt")), line = (o: { code: number | null; out: string }) => o.code === 2 && /^apad: stopped, nothing was run: [^\n]+\n$/.test(o.out);
      const place = (name: string, files: string[] = [], dirs: string[] = []) => { const d = join(base, name); for (const x of ["tools", ...dirs]) mkdirSync(join(d, x), { recursive: true }); for (const f of files) writeFileSync(join(d, f), "{}"); return d; };
      const tool = async (dir: string, env: Record<string, string> = {}) => { // a small test tool that opens nothing, with this checkout's own way in
        cpSync(join(src, "server"), join(dir, "server"), { recursive: true });
        writeFileSync(join(dir, "tools", "small-test.ts"), `import { quietNetSelf } from "../server/os";\nawait quietNetSelf();\nawait Bun.write(import.meta.dir + "/../ran.txt", "ran");\n`); return run([bun, join(dir, "tools", "small-test.ts")], dir, env); };
      const host = place("net-host"), a = await tool(host, { APAD_TEST_NET: "host" }), mark = place("net-mark"), inside = !!process.env.APAD_QUIET_NET, b = inside ? null : await tool(mark, { APAD_QUIET_NET: "1" }), plain = place("net-plain"), c = await tool(plain);
      check("a test tool started with APAD_TEST_NET=host, or with the private network's mark outside that network, stops with one line", line(a) && !ran(host) && (!b || (line(b) && !ran(mark))), [a, b]);
      check("started plainly it runs", c.code === 0 && ran(plain), c);
      // the temp folder is another one here, so that these folders do not lie in it
      const temp = join(base, "temp"), data = join(base, "data"); mkdirSync(temp); mkdirSync(join(data, "apad"), { recursive: true });
      const env = { TMPDIR: temp, TMP: temp, TEMP: temp, XDG_DATA_HOME: data, LOCALAPPDATA: data }, inUse = place("in-use", [MANIFEST_NAME], [PERSONAL_NAME]), entry = place("entry"), copy = place("plain-copy"), dev = place("dev", [MANIFEST_NAME], [".git", "agent", PERSONAL_NAME]);
      for (const d of [entry, dev]) writeFileSync(join(data, "apad", `${idOf(d)}.folder`), d);
      const no = [await tool(inUse, env), await tool(entry, env)], usage = await run([bun, join(src, "tools", "real-usage-check.ts"), inUse], base, env), yes = [await tool(copy, env), await tool(dev, env)];
      check("a test tool in an installed APAD (one in use, or the one the system's entry starts), or pointed at one, stops with one line", no.every(line) && line(usage) && !ran(inUse) && !ran(entry), [no, usage]);
      check("in a plain copy and in a development checkout, also one the system's entry starts, it runs", yes.every((r) => r.code === 0) && ran(copy) && ran(dev), yes);
    },
    async () => { // what is right goes on as before
      const w = await world("right"), bad: unknown[] = [], ok = async (what: string, lines: string, branch: string, dir = w.dir) => { const r = await sh(dir, lines), h = (await run(["git", "rev-parse", "HEAD"], dir)).out.trim(); if (await w.at(branch) !== h) bad.push([what, r.out]); };
      code(w.dir, 10); const no = await sh(w.dir, "git add -A; git commit -q -m 'feat: a'"); tested(w.dir); await ok("tested after a refusal", "git add -A; git commit -q -m 'feat: a'; git push -q origin main", "main"); if (!/Refused/.test(no.out)) bad.push(["not refused", no.out]);
      await ok("documents alone", "echo more >> agent/STATUS.md; git commit -q -am 'docs: a'; git push -q origin main", "main");
      const wt = join(base, "right-wt"); await w.g("worktree", "add", "-q", "-b", "feat/wt", wt); await w.g("branch", "feat/other"); await w.g("switch", "-q", "-c", "feat/a"); await sh(w.dir, "echo x >> agent/STATUS.md; git commit -q -am 'docs: b'");
      code(w.dir, 11); await sh(w.dir, "git add -A; git commit -q -m 'feat: b'");
      await ok("another worktree while a refusal stands here", "echo y >> agent/STATUS.md; git commit -q -am 'docs: wt'; git push -q origin feat/wt", "feat/wt", wt);
      await sh(w.dir, "git push -q origin feat/other"); if (await w.at("feat/other") === "") bad.push("another branch while a refusal stands");
      const held = await sh(w.dir, "git push -q origin feat/a"); if (await w.at("feat/a") !== "") bad.push(["not held", held.out]);
      await ok("unstaged again", "git reset -q; git push -q origin feat/a", "feat/a");
      await sh(w.dir, "echo z >> agent/STATUS.md; git commit -q -m 'docs: c' -- agent/STATUS.md; git commit -q -am 'feat: b'"); await ok("put aside after `commit -a`", "git stash -q; git push -q origin feat/a", "feat/a");
      await ok("a `wip:` commit after a refusal", "git stash pop -q; git commit -q -am 'feat: b'; git commit -q -am 'wip: b'; git push -q origin feat/a", "feat/a");
      const was = await w.at("feat/a"); code(w.dir, 13); const alone = await sh(w.dir, "git add -A; git commit -q -m 'feat: c'; echo d >> agent/STATUS.md; git commit -q -m 'wip: d' -- agent/STATUS.md; git push -q origin feat/a");
      if (await w.at("feat/a") !== was) bad.push(["a commit of documents went out without the refused change it tells of", alone.out]); await ok("both", "git add -A; git commit -q -m 'wip: c'; git push -q origin feat/a", "feat/a");
      { const r = await world("row"), outs: string[] = []; await r.g("switch", "-q", "-c", "feat/a"); for (const n of [30, 31, 32, 33]) { code(r.dir, n); outs.push((await sh(r.dir, "git add -A; git commit -q -m 'feat: x'")).out); tested(r.dir); await sh(r.dir, "git commit -q -m 'feat: x'"); }
        if (outs.some((o) => !/^Next: /m.test(o) || /^Stop: /m.test(o))) bad.push(["refusals with a commit that passed between them count as a row", outs]); }
      { const t = await world("two"), mine = join(base, "older.git"); await run(["git", "clone", "-q", "--no-hardlinks", "--bare", t.hub, mine], base); await t.g("remote", "add", "mine", mine); await t.g("fetch", "-q", "mine"); code(t.dir, 40); await run(["git", "-c", "core.hooksPath=", "commit", "-q", "-am", "feat: from elsewhere"], t.dir); await run(["git", "add", "-A"], t.dir); await run(["git", "-c", "core.hooksPath=", "commit", "-q", "-m", "feat: from elsewhere"], t.dir); await run(["git", "-c", "core.hooksPath=", "push", "-q", "origin", "main"], t.dir); await t.g("fetch", "-q");
        const o = await sh(t.dir, "echo d >> agent/STATUS.md; git commit -q -am 'docs: d'; git push -q mine main"); if ((await run(["git", "rev-parse", "main"], mine)).out.trim() !== await t.g("rev-parse", "HEAD")) bad.push(["documents on code that another remote's main holds", o.out]); }
      check("a correct sequence is as before: a tested commit after a refusal, documents that tell of a refused change waiting for it, documents alone, another worktree and another branch while a refusal stands, the refused change unstaged or put aside, a `wip:` commit on a topic branch", !bad.length, bad);
    },
    async () => { // commits that came from a remote's main are not asked, wherever they go
      const w = await world("fork"); code(w.dir, 12); await run(["git", "-c", "core.hooksPath=", "commit", "-q", "-am", "feat: theirs"], w.dir); if (await w.g("status", "--porcelain")) await run(["git", "add", "-A"], w.dir), await run(["git", "-c", "core.hooksPath=", "commit", "-q", "-m", "feat: theirs"], w.dir);
      await run(["git", "-c", "core.hooksPath=", "push", "-q", "origin", "main"], w.dir); const mine = join(base, "mine.git"); await run(["git", "init", "-q", "--bare", mine], base); const r = await sh(w.dir, `git remote add mine ../mine.git; echo more >> agent/STATUS.md; git commit -q -am 'docs: mine'; git push -q mine main`);
      check("commits that a remote's main holds already are not asked again, also when they go to another remote", (await run(["git", "rev-parse", "refs/heads/main"], mine)).out.trim() === await w.g("rev-parse", "HEAD"), r.out);
    },
  ];
  const ends = await Promise.allSettled(cases.map((f) => f())), bad = ends.find((e) => e.status === "rejected"); if (bad) throw (bad as PromiseRejectedResult).reason /* once no other case works in the folder */;
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally { rmSync(base, { recursive: true, force: true }); }
const bad = results.filter((x) => !x).length;
console.log(`dumb-agent-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
