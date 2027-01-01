// bun tools/backup-test.ts [-v] — D132 a private copy of a project on GitHub (server/backup.ts), both systems, headless,
// ~10 s: the stand-in GitHub API (tools/github-standin.ts) and local bare repositories as its git side. Whole rounds of the
// engine (what goes, what waits and why, each kind of key, never by force), then a real server (the one yes, a
// session's turn that ended), and where the token went.
// One line per check; selftest phase `backup` reads them.
import "./help";
import { checker, NO_AGENTS, testGit } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { quietNetSelf } from "../server/os";
import { BACKUP_DESC, Backups, copyOwners, pushWhy, repoName } from "../server/backup";
import { GIT_FIX, HISTORY_FIX } from "../server/say";
import { githubStandIn } from "./github-standin";
import { gitTrace } from "./git-trace";
import { startTestServer } from "./test-server";
import { until } from "./wait";
await quietNetSelf(); // D109

const results: boolean[] = [], J = JSON.stringify;
const check = checker("backup", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-backup-test-"))), root = join(base, "projects"), GB = join(base, "github"), home = join(base, "home");
const TOKEN = ["fake", "backup", "token", "0123456789abcdef"].join("-"), KEY = ["gh", "p_", "A1b2C3d4E5".repeat(4)].join(""); // built here: no line of this file is one
for (const d of [root, GB, home, join(root, "mono", "part")]) mkdirSync(d, { recursive: true });
writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Sample User\n\temail = sample@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n");
const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, ".gitconfig") };
for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_CONFIG_DIR", "APAD_NO_FETCH"]) delete env[k];
const g = (d: string, ...a: string[]) => testGit(["-C", d, ...a], { env });
/** A project with one commit for each step: its files (null = taken out). */
const project = (name: string, ...steps: Record<string, string | null>[]) => {
  const d = join(root, name); mkdirSync(d, { recursive: true }); g(d, "init", "-q");
  steps.forEach((s, i) => { for (const [f, t] of Object.entries(s)) if (t === null) rmSync(join(d, f)); else writeFileSync(join(d, f), t); g(d, "add", "-A"); g(d, "commit", "-qm", `step ${i + 1}`); });
  return d;
};
const gh = githubStandIn(); gh.setLogin("ann");
const bare = (name: string) => join(GB, "ann", `${name}.git`), makeBare = (name: string) => { mkdirSync(bare(name), { recursive: true }); g(bare(name), "init", "-q", "--bare"); g(bare(name), "config", "receive.autogc", "false"); };
gh.onCreate((r) => makeBare(r.name));
const refs = (name: string) => g(bare(name), "for-each-ref", "--format=%(refname) %(objectname)").out;
const trace = gitTrace(join(base, "trace")); for (const k of ["GIT_TRACE2_EVENT", "GIT_TRACE2_REDACT"]) env[k] = process.env[k]!;
Object.assign(process.env, env, { APAD_TEST: "1", APAD_TEST_GH: "none", APAD_TEST_GITHUB_API: gh.url, APAD_TEST_GITHUB_BASE: GB }); for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GH_TOKEN", "GITHUB_TOKEN", "APAD_NO_FETCH"]) delete process.env[k];
const said: string[] = []; for (const k of ["error", "log"] as const) { const f = console[k].bind(console); console[k] = (...a: unknown[]) => { if (k === "error") said.push(a.join(" ")); f(...a); }; }
/** The engine with its own switch and sign-in; `list` = the projects it is given. */
const engine = (list: string[], o: { on?: boolean | null; token?: string } = {}) => {
  const st = { done: null as any, kicked: [] as string[], now: Date.now(), on: o.on === undefined ? true : o.on, token: o.token ?? TOKEN };
  const e = new Backups({ may: async () => ({ login: gh.login() }), apadDir: join(import.meta.dir, ".."), token: () => st.token, secrets: () => [TOKEN], gh: null, on: () => st.on, projects: () => list, ending: () => false, now: () => st.now, say: (_, v) => { said.push(J(v)); }, changed: () => {}, done: (copied, held) => { st.done = { copied, held }; }, kick: (p) => { st.kicked.push(p); } });
  return Object.assign(st, { round: () => e.round(), tell: e.tell.bind(e), rest: e.rest.bind(e), way: e.inTheWay.bind(e), begin: () => e.begin(), look: (d: string) => e.look(d), v: (d: string) => e.view(d) });
};
const made = () => gh.bodies.length, short = (d: string, rev: string) => g(d, "rev-parse", rev).out.slice(0, 7), head = (d: string) => g(d, "rev-parse", "HEAD").out, commit = (d: string, m = "more") => { g(d, "commit", "-q", "--allow-empty", "-m", m); return head(d); };
const settled = async (e: ReturnType<typeof engine>, d: string) => { await until(() => e.v(d)?.state !== "working", 20_000); return e.v(d); };
let srv: Awaited<ReturnType<typeof startTestServer>> | null = null;
try {
  const names = ["Meu Projeto ção", "a b", ".x.git", "日本", "ok_1.2"].map(repoName);
  check("a folder's name becomes one GitHub takes", J(names) === J(["Meu-Projeto-cao", "a-b", "x", "project", "ok_1.2"]), names);

  { // one round, three projects
    const fresh = project("My demo", { "a.txt": "1\n" }, { "a.txt": "2\n", "b.txt": "b\n" }), more = project("more", { "a.txt": "1\n" }), own = project("own server", { "a.txt": "1\n" });
    const theirs = join(base, "theirs.git"); mkdirSync(theirs); g(theirs, "init", "-q", "--bare"); g(own, "remote", "add", "origin", theirs); g(own, "push", "-q", "-u", "origin", "main"); commit(own);
    await engine([more]).round(); const first = refs("more"); writeFileSync(join(more, "a.txt"), "2\n"); g(more, "commit", "-qam", "next"); g(more, "tag", "-a", "v1", "-m", "v1"); writeFileSync(join(more, "a.txt"), "not saved\n");
    const off = engine([fresh, more, own], { on: false }), open = engine([fresh, more, own], { on: null }), n = gh.seen.length; await off.round(); await open.round();
    check("switched off, or never answered: GitHub is asked nothing; after a No a project that is only here has a line that says so, unanswered it has none", gh.seen.length === n && off.v(more) === null && refs("more") === first && J(await off.look(fresh)) === J({ path: fresh, branch: "main", state: "off" }) && await off.look(own) === null && await open.look(fresh) === null && (await open.look(more))?.state === "off" && gh.seen.length === n, [gh.seen.length - n, await off.look(fresh), await open.look(fresh)]);
    const e = engine([fresh, more, own]), cfgOwn = readFileSync(join(own, ".git", "config"), "utf8"); await e.round(); const b = gh.bodies.at(-1);
    check("one round: a project that is only here gets a private repository with its history, its remote and its upstream", b.private === true && b.auto_init === false && b.description === BACKUP_DESC && refs("My-demo") === `refs/heads/main ${head(fresh)}` && g(fresh, "rev-parse", "@{u}").out === head(fresh) && e.v(fresh)?.state === "ok" && e.v(fresh)?.url === "https://github.com/ann/My-demo", [e.v(fresh), refs("My-demo")]);
    check("a copy made here gets the new commits, and nothing else: no tag, no file that is not committed", first !== refs("more") && refs("more") === `refs/heads/main ${head(more)}` && e.v(more)?.state === "ok" && g(more, "status", "--porcelain").out === "M a.txt", [e.v(more), refs("more")]);
    check("a project with a server of its own is not touched, and nothing is said of it", e.v(own) === null && readFileSync(join(own, ".git", "config"), "utf8") === cfgOwn && !gh.repos.has("ann/own-server") && g(theirs, "rev-parse", "main").out !== head(own), e.v(own));
    { // what the first round says, and what needs the user
      const d = project("mine", { "a.txt": "1\n" }), k = project("needs me", { ".env": "A=1\n" }), x = engine([d, k]); await x.begin(); const done = x.done; x.done = null; await x.round();
      check("the first round after the yes tells its end once: how many have a copy, which ones wait for the user", J(done) === J({ copied: 1, held: [k] }) && x.done === null && x.v(k)?.needs === true && !x.v(d)?.needs, [done, x.done]);
      commit(d, "outside a session"); const l = await x.look(d), kick = x.kicked.join(); await x.round(); const l2 = await x.look(d);
      check("a commit made outside a session: the line does not say up to date, and looking starts the sending", l?.state === "working" && kick === d && l2?.state === "ok" && refs("mine").endsWith(head(d)), [l, x.kicked, l2]);
      await x.tell(d, "stop"); const st = await x.look(d); x.on = false; const sw = await x.look(d), none = await x.look(k), theirs = await x.look(own);
      check("stopped, or switched off: the line stays with the time of the last copy; one that never had a copy says that it is only here", st?.state === "stopped" && sw?.state === "off" && [st, sw].every((v) => Math.abs((v!.at ?? 0) - x.now) < 1000 && v!.url === "https://github.com/ann/mine") && none?.state === "off" && !none.at && theirs === null, [st, sw, none]);
    }
    const quiet = gh.seen.length; await e.round(); check("nothing new: a round asks GitHub nothing", gh.seen.length === quiet && e.v(more)?.state === "ok");

    // the other device was faster: never forced; a public repository; another one of that name
    const dev = join(base, "device"); g(base, "clone", "-q", bare("more"), dev); commit(dev, "theirs"); g(dev, "push", "-q", "origin", "main"); const theirsNow = refs("more"); commit(more, "mine"); await e.round();
    check("the copy has commits this folder lacks: it waits and says so, with what a press solves, and nothing is forced", e.v(more)?.state === "waits" && e.v(more)?.fix === GIT_FIX && !e.v(fresh)?.fix && /work that this folder never had/.test(e.v(more)?.why ?? "") && refs("more") === theirsNow, e.v(more));
    { // D96 (g): a second folder of the project sent to the copy itself; the project's folder is only behind
      const d = project("second", { "a.txt": "1\n" }), am = engine([d]), w = join(base, "second folder"); await am.round(); const h = head(d); g(d, "worktree", "add", "-q", "-b", "work", w); const mine = commit(w, "from the second folder"); g(w, "push", "-q", "origin", "HEAD:main");
      await am.round(); const s = am.v(d), l = await am.look(d); am.now += 25 * 3600_000; const n = gh.seen.length; await am.round(); const day = am.v(d), asked = gh.seen.length > n; await engine([d]).round(); // once a day GitHub is asked; and after a restart
      check("what a second folder of the project sent to the copy is no news: no word of it, now and when GitHub is asked; nothing moves, here or there", [s, l, day].every((v) => v?.state === "ok" && !v.needs && !v.fix) && asked && head(d) === h && refs("second") === `refs/heads/main ${mine}` && g(d, "rev-parse", "origin/main").out === mine, [s, l, day, asked, refs("second")]);
      const dev2 = join(base, "device 2"); g(base, "clone", "-q", bare("second"), dev2); commit(dev2, "theirs"); g(dev2, "push", "-q", "origin", "main"); am.now += 25 * 3600_000; await am.round(); const x = am.v(d); g(d, "fetch", "-q", "origin"); await am.round(); const y = am.v(d);
      check("work of another device on top of it: the copy waits and says so, as before, also once it was fetched", [x, y].every((v) => v?.state === "waits" && v.needs === true && v.fix === GIT_FIX), [x, y]);
    }
    { // rewritten here: GitHub's branch is always the newest version, each older one stays under a name of its own
      const d = project("amended", { "a.txt": "1\n" }), am = engine([d]), at = (s: string) => new Date(am.now).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-") + s; await am.round(); const v1 = head(d), t1 = at(""); writeFileSync(join(d, "a.txt"), "2\n"); g(d, "commit", "-qa", "--amend", "-m", "better"); await am.round(); const v2 = head(d), s2 = am.v(d), r2 = refs("amended"), up = g(d, "rev-parse", "--abbrev-ref", "@{u}").out;
      const v2b = commit(d); await am.round(); const r2b = refs("amended"); am.now += 60_000; const t3 = at(""); g(d, "commit", "-q", "--allow-empty", "--amend", "-m", "again"); await am.round(); const v3 = head(d);
      check("amended twice: main on GitHub is the newest version each time, and both older ones are there under names of their own", s2?.state === "ok" && r2 === `refs/heads/main ${v2}\nrefs/heads/main-before-${t1} ${v1}` && up === "origin/main" && r2b.startsWith(`refs/heads/main ${v2b}\n`) && refs("amended") === `refs/heads/main ${v3}\nrefs/heads/main-before-${t1} ${v1}\nrefs/heads/main-before-${t3} ${v2b}` && am.v(d)?.state === "ok", [s2, up, refs("amended")]);
      // another device sends right between the older version's branch and the move: the hook of the first push does it
      const far = join(base, "far"); g(base, "clone", "-q", bare("amended"), far); const theirs = commit(far, "theirs"); g(far, "push", "-q", "origin", "main:refs/heads/kept"); const hook = join(bare("amended"), "hooks", "post-receive"); mkdirSync(join(hook, ".."), { recursive: true }); writeFileSync(hook, `#!/bin/sh\nrm -f "$0"\ngit update-ref refs/heads/main ${theirs}\n`, { mode: 0o755 });
      g(d, "commit", "-q", "--allow-empty", "--amend", "-m", "third"); await am.round(); const moved = am.v(d), now = refs("amended"); await am.round();
      check("the copy moved in that very moment: nothing is overwritten, it waits, and the older version is kept all the same", !existsSync(hook) && moved?.state === "waits" && now.includes(`refs/heads/main ${theirs}`) && now.split(v3).length === 2 && am.v(d)?.state === "waits" && !!am.v(d)?.needs && refs("amended") === now, [moved, now]);
      g(more, "fetch", "-q", "origin"); await e.round(); check("commits that were only fetched here were never this folder's: it still waits", e.v(more)?.state === "waits" && refs("more") === theirsNow, e.v(more));
    }
    { // a copy that is up to date is looked at once a day
      const d = project("daily", { "a.txt": "1\n" }), x = engine([d]); await x.round(); const n = gh.seen.length; x.now += 23 * 3600_000; await x.round(); const none = gh.seen.length === n; gh.repos.get("ann/daily")!.private = false; x.now += 3600_000; await x.round(); const p = x.v(d); gh.repos.get("ann/daily")!.private = true; await x.round(); const back = x.v(d); gh.repos.delete("ann/daily"); x.now += 25 * 3600_000; await x.round();
      check("nothing new: once a day GitHub is asked whether the copy is there and private, and the line says when not", none && p?.state === "waits" && /not private/.test(p.why ?? "") && back?.state === "ok" && /no longer has/.test(x.v(d)?.why ?? ""), [none, p, back, x.v(d)]);
    }
    { // a refused push waits longer each time; Stop ends one that runs
      const d = project("refused", { "a.txt": "1\n" }), x = engine([d]), tries = join(base, "tries"), sl = (p: string) => p.replace(/\\/g, "/"), count = () => (existsSync(tries) ? readFileSync(tries, "utf8").length : 0); let hook = `printf x >> '${sl(tries)}'; exit 1`;
      const put = () => { mkdirSync(join(bare("refused"), "hooks"), { recursive: true }); writeFileSync(join(bare("refused"), "hooks", "pre-receive"), `#!/bin/sh\n${hook}\n`, { mode: 0o755 }); }; gh.onCreate((r) => { makeBare(r.name); put(); });
      const got: number[] = [], go = async (h = 0) => { x.now += h * 3600_000; await x.round(); got.push(count()); }; await go(); await go(0.9); await go(0.2); await go(3.5); await go(1); await go(20); await go(5); const w = x.v(d); x.token = `${TOKEN}-2`; await go(); await go(); commit(d); await go(); x.token = TOKEN; gh.onCreate((r) => makeBare(r.name));
      check("a push GitHub refuses is not sent again every round: after 1 hour, 4 hours, a day; at once for a new commit or another sign-in", J(got) === J([1, 1, 2, 2, 3, 3, 4, 5, 5, 6]) && w?.state === "waits", [got, w]);
      check("two pushes after turns are at least five minutes apart", x.rest(d) === 300_000 && (x.now += 200_000, x.rest(d) === 100_000) && (x.now += 200_000, x.rest(d) === 0));
      const z = engine([d]); await z.round(); const once = z.v(d); z.now += 3600_000; await z.round(); const twice = z.v(d); z.on = false; await z.round(); z.on = true; await z.round(); const back = z.v(d);
      check("a push refused a second time marks the project; switched off and on again it says so at once, not hours later", once?.state === "waits" && !once.needs && twice?.needs === true && back?.state === "waits", [once, twice, back]);
      rmSync(tries); hook = `printf x >> '${sl(tries)}'; exec sleep 60`; put(); commit(d); const t0 = performance.now(), run = x.round(); const began = await until(() => count() > 0, 20_000); await x.tell(d, "stop"); await run; const took = performance.now() - t0;
      check("Stop ends a push that is running", began && took < 30_000 && x.v(d)?.state === "stopped" && refs("refused") === "", [began, Math.round(took), x.v(d), refs("refused")]);
      rmSync(tries); g(d, "config", "--unset", "apad.backup-off"); commit(d); const y = engine([d]), r2 = y.round(); const b2 = await until(() => count() > 0, 20_000); y.on = false; await y.round(); await r2; check("so does switching all of it off", b2 && y.v(d) === null && refs("refused") === "", [b2, refs("refused")]);
    }
    const R = gh.repos.get("ann/my-demo")!, was = refs("My-demo"); commit(fresh); R.private = false; await e.round(); const pub = e.v(fresh); R.private = true; const id = R.id; R.id = 1; await e.round(); const other = e.v(fresh); R.id = id;
    check("the repository was made public, or is another one now: nothing more is sent, and the line says why", pub?.state === "waits" && /ann\/My-demo is not private/.test(pub.why ?? "") && other?.state === "waits" && /no longer has/.test(other.why ?? "") && refs("My-demo") === was, [pub, other]);
    await e.round(); check("private again: the next round goes on by itself", e.v(fresh)?.state === "ok" && refs("My-demo") === `refs/heads/main ${head(fresh)}`, e.v(fresh));
    await e.tell(fresh, "stop"); commit(fresh); await e.round(); const st = e.v(fresh), kept = refs("My-demo") !== `refs/heads/main ${head(fresh)}`; await e.tell(fresh, "start"); const on = await settled(e, fresh);
    check("Stop holds for this project until Start again", st?.state === "stopped" && kept && on?.state === "ok" && refs("My-demo") === `refs/heads/main ${head(fresh)}`, [st, on]);
    g(fresh, "switch", "-q", "-c", "idea"); commit(fresh); await e.round(); check("another branch goes too, once it is the one worked on", refs("My-demo").includes(`refs/heads/idea ${head(fresh)}`) && g(fresh, "rev-parse", "--abbrev-ref", "@{u}").out === "origin/idea", refs("My-demo"));
  }
  { // keys: each kind alone; in an older commit, in a commit's text; this APAD's own
    const x = (n: number) => "A1b2C3d4E5".repeat(5).slice(0, n), kinds: [string, Record<string, string>][] = [["GitHub token", { "a.ini": KEY }], ["OpenAI key", { "a.py": `k = "${["s", "k-proj-"].join("")}${x(40)}"` }], ["older OpenAI key", { "a.py": ["s", `k-${x(48)}`].join("") }], ["Stripe key", { "a.js": ["s", `k_live_${x(24)}`].join("") }], ["Stripe restricted key", { "a.js": ["r", `k_live_${x(24)}`].join("") }], ["AWS key", { "a.tf": ["AK", "IA", "ABCDEFGH12345678"].join("") }], ["Google key", { "a.js": ["AI", `za${x(35)}`].join("") }],
      ["Slack token", { "a.rb": ["xo", "xb-", x(20)].join("") }], ["GitLab token", { "a.yml": ["gl", "pat-", x(20)].join("") }], [".env", { ".env": "PORT=1\n" }], [".env.local", { ".env.local": "PORT=2\n" }], [".pem file", { "cert.pem": "0000 4\n" }], [".key file", { "a.key": "0000 1\n" }], [".p12 file", { "a.p12": "0000 3\n" }], ["prod.env", { "prod.env": "PORT=3\n" }], [".envrc", { ".envrc": "0000 5\n" }], [".git-credentials", { ".git-credentials": "0000 6\n" }], ["address with a password", { "db.py": ["postgres://", "app:", "h7Gk2pQz", "@db.internal/x"].join("") }], ["ssh key", { "id_ed25519": "0000 2\n" }], ["credentials.json", { "credentials.json": "{}\n" }], [".npmrc with a token", { ".npmrc": "//r/:_authToken=abc\n" }], [".netrc with a password", { ".netrc": "machine h login u password p\n" }]];
    const ds = kinds.map(([, f], i) => project(`kind ${i}`, f)), e = engine(ds), n = made(); await e.round();
    kinds.forEach(([k, f], i) => { const v = e.v(ds[i]); check(`held, and the file named: ${k}`, v?.state === "found" && v.head === head(ds[i]) && !!v.why?.includes(`${Object.keys(f)[0]} (commit ${short(ds[i], "HEAD")})`) && !v.why.includes(Object.values(f)[0].trim()), v); });
    const clean = project("harmless", { ".env.example": "PORT=\n", ".env.sample": "a\n", ".env.template": "b\n", ".npmrc": "save-exact=true\n", "docs.md": ["postgres://", "user:", "password@db.internal/x mysql://", "root:", "h7Gk2pQz@localhost/x http://", "u:", "${PASS}@h.internal"].join(""), "keyboard.css": ".sk-fading-circle-dot-animation-long-name { }\n" }); await engine([clean]).round();
    check("nothing is made for any of them; example files and ordinary settings do not hold a project", made() === n + 1 && refs("harmless") !== "", [made() - n]);

    const d = project("secret", { "a.txt": "1\n" }, { "conf.ini": `# x\nkey=${KEY}\n` }, { "conf.ini": "# x\n" }); commit(d, `use ${KEY}`); const s = engine([d]); await s.round(); const v = s.v(d), old = head(d);
    check("a key that only an older commit or a commit's text holds is found, naming the file and the commits and never the key", v?.state === "found" && v.fix === HISTORY_FIX && !!v.why?.includes(`conf.ini (commit ${short(d, "HEAD~2")})`) && v.why.includes(`the text of commit ${short(d, "HEAD")}`) && !v.why.includes(KEY) && !gh.repos.has("ann/secret"), v);
    commit(d, "newer"); await s.tell(d, "send", old); const late = await settled(s, d), none = !gh.repos.has("ann/secret"); await s.tell(d, "send", head(d)); const sent = await settled(s, d);
    check("\"only examples\" counts for the history it was said of: an older answer waits again, the right one sends", late?.state === "found" && late.head === head(d) && none && sent?.state === "ok" && refs("secret") === `refs/heads/main ${head(d)}`, [late, sent]);
    commit(d, "after"); await s.round(); const next = s.v(d); writeFileSync(join(d, "b.ini"), KEY); g(d, "add", "-A"); g(d, "commit", "-qm", "again"); await s.round();
    check("later commits are searched alone: without a key they go, with one they wait", next?.state === "ok" && s.v(d)?.state === "found" && !!s.v(d)?.why?.includes("b.ini") && !s.v(d)?.why?.includes("conf.ini"), [next, s.v(d)]);
    const own = project("own key", { "mine.txt": `x ${TOKEN}\n` }), o = engine([own]); await o.round(); const o1 = o.v(own); await o.tell(own, "send", head(own)); const o2 = await settled(o, own);
    check("a key this APAD itself uses never goes, whatever the user says", [o1, o2].every((q) => q?.state === "waits" && !q.head && q.fix === HISTORY_FIX && /APAD itself uses/.test(q.why ?? "") && q.why!.includes("mine.txt") && !q.why!.includes(TOKEN)) && !gh.repos.has("ann/own-key"), [o1, o2]); rmSync(join(own, "mine.txt")); // the token check at the end looks through every file
    const many = project("many", Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [`f${i}`, `${KEY} ${i}\n`]))), m = engine([many]); await m.round(); const mw = m.v(many)?.why ?? "";
    check("at most five are named, the rest counted", (mw.match(/\(commit /g) ?? []).length === 5 && / and 2 more\./.test(mw), mw);
    { const w = await m.way(many); commit(many, "newer"); const later = await m.way(many), seen = m.v(many)?.head === head(many); await m.tell(many, "stop"); const st = await m.way(many); g(many, "config", "--unset", "apad.backup-off"); g(many, "checkout", "-q", "--orphan", "fresh"); g(many, "rm", "-rqf", "."); writeFileSync(join(many, "a.txt"), "1\n"); g(many, "add", "-A"); g(many, "commit", "-qm", "anew"); await m.round(); const clean = await m.way(many);
      check("what is in the way in the history: of the commit the project is at, looked for anew where that is another one; nothing once the copy is stopped or the history holds it no more", w?.kind === "key" && /^f1 \(commit/.test(w.names) && later?.kind === "key" && seen && st === null && clean === null && m.v(many)?.state === "ok", [w, later, seen, st, clean, m.v(many)]); }
    const lfs = project("lfs", { "a.txt": "1\n", ".gitattributes": "*.psd filter=lfs diff=lfs merge=lfs -text\n" }), big = project("big", { "a.txt": "1\n" }); writeFileSync(join(big, "film.bin"), Buffer.alloc(100 * 1024 * 1024 + 1)); g(big, "add", "-A"); g(big, "commit", "-qm", "film"); g(big, "rm", "-q", "film.bin"); g(big, "commit", "-qm", "no film");
    const l = engine([lfs, big]); await l.round(); check("a project with Git LFS, or with a file GitHub would refuse for its size, waits with the reason, and nothing is made", /Git LFS/.test(l.v(lfs)?.why ?? "") && !l.v(lfs)?.fix && l.v(big)?.fix === HISTORY_FIX && /over 100 MB.*film\.bin/.test(l.v(big)?.why ?? "") && !gh.repos.has("ann/lfs") && !gh.repos.has("ann/big"), [l.v(lfs), l.v(big)]);
    const rep = project("replaced", { "a.txt": KEY }), blob = g(rep, "rev-parse", "HEAD:a.txt").out; writeFileSync(join(base, "plain.txt"), "plain\n"); g(rep, "replace", blob, g(rep, "hash-object", "-w", join(base, "plain.txt")).out); const p = engine([rep]); await p.round();
    check("what is searched is what would be sent, not a local replacement", p.v(rep)?.state === "found", p.v(rep));
  }
  { // names, and what GitHub answers
    gh.repo("ann", "taken", { description: "mine" }); gh.repo("ann", "taken-2", { private: false, description: "x" }); gh.repo("ann", "taken-3", { description: BACKUP_DESC }); makeBare("taken-3");
    const other = project("stranger", { "z.txt": "z\n" }); g(other, "push", "-q", bare("taken-3"), "main:main"); const was = refs("taken-3"), d = project("taken", { "a.txt": "1\n" }), e = engine([d]); await e.round();
    check("a name in use (another repository, a public one, another project's copy) is passed over, and none of them is touched", e.v(d)?.url === "https://github.com/ann/taken-4" && refs("taken-3") === was && refs("taken-4").endsWith(head(d)), e.v(d));
    const pub = project("pub", { "a.txt": "1\n" }), q = engine([pub]), n = made(); makeBare("pub"); gh.repos.delete("ann/pub"); gh.fail("POST", /^\/user\/repos$/, 201, { id: 9, name: "pub", owner: { login: "ann" }, private: false }); await q.round(); const q1 = q.v(pub); gh.repo("ann", "pub", { private: false, description: BACKUP_DESC }); await q.round();
    check("GitHub makes a public repository: nothing is sent, and the next rounds make no second one", [q1, q.v(pub)].every((v) => v?.state === "waits" && /not private/.test(v.why ?? "")) && refs("pub") === "" && g(pub, "remote").out === "" && made() === n, [q1, q.v(pub), made() - n]);
    const no = project("no-right", { "a.txt": "1\n" }), f = engine([no]); gh.fail("POST", /^\/user\/repos$/, 403); await f.round(); check("a sign-in without the right to make repositories: said so", /no right to create repositories/.test(f.v(no)?.why ?? ""), f.v(no));
    const half = project("half", { "a.txt": "1\n" }), h = engine([half]); gh.onCreate(() => {}); await h.round(); const h1 = h.v(half), left = g(half, "remote").out; gh.onCreate((r) => makeBare(r.name)); makeBare("half"); const m = made(); h.now += 3600_000; await h.round();
    check("a push that failed leaves the project as it was; the next try uses the same repository and finishes", h1?.state === "waits" && left === "" && h.v(half)?.state === "ok" && made() === m && refs("half").endsWith(head(half)), [h1, h.v(half)]);
  }
  { // who has no copy, and why one waits
    const plain = join(root, "plain"), empty = project("empty"), part = join(root, "mono", "part"); mkdirSync(plain); writeFileSync(join(part, "p"), "p"); g(join(root, "mono"), "init", "-q"); g(join(root, "mono"), "add", "-A"); g(join(root, "mono"), "commit", "-qm", "all");
    const proxied = project("proxied", { "a.txt": "1\n" }); g(proxied, "config", "http.proxy", "http://127.0.0.1:9"); const e = engine([plain, empty, part, proxied]), n = gh.seen.length; await e.round();
    check("no history, no commit, a part of a larger history: nothing is said; settings that lead elsewhere: it waits with the reason; GitHub is not asked", [plain, empty, part].every((d) => e.v(d) === null) && /http\.proxy/.test(e.v(proxied)?.why ?? "") && gh.seen.length === n, e.v(proxied));
    const d = project("later", { "a.txt": "1\n" }), out = engine([d], { token: "" }); await out.round(); const w = out.v(d); gh.setMode("401"); const bad = engine([d]); await bad.round(); gh.setMode("ok");
    check("no GitHub sign-in: a copy waits for one, which is no mark on the project; a sign-in GitHub does not accept (any more): says so, and marks the project", w?.why === "APAD needs your GitHub sign-in for this." && w.signin === true && !w.needs && /did not accept/.test(bad.v(d)?.why ?? "") && bad.v(d)?.signin === true && bad.v(d)?.needs === true, [w, bad.v(d)]);
  }
  const why = (e: string, k: boolean) => pushWhy(e, k).why;
  check("git's refusals in plain words: a private e-mail address, workflow files, no connection", /keep private/.test(why("remote: error: GH007: Your push would publish a private email address.", false)) && /"workflow"/.test(why("! [remote rejected] main -> main (refusing to allow a Personal Access Token to create or update workflow `.github/workflows/a.yml` without `workflow` scope)", false)) && /internet/.test(why("fatal: unable to access 'x': Could not resolve host: github.com", false)));
  { // the server: the one yes, and a session's turn that ended
    const sroot = join(base, "served"), cfg = join(base, "settings.md"), state = join(base, "state"); mkdirSync(sroot); const d = project(join("..", "served", "novel"), { "a.txt": "1\n" }), prog = join(base, "prog.ts"); writeFileSync(prog, `${NO_AGENTS}const fs = require("node:fs"), at = /SAFETY COPY: only into '([^']+)'/.exec(process.argv.join(" "))?.[1]; if (at) fs.writeFileSync(${J(join(base, "started.json"))}, JSON.stringify({ at, there: fs.existsSync(at), mode: fs.existsSync(at) ? fs.statSync(at).mode & 0o777 : 0, marked: fs.readFileSync(".git/config", "utf8").includes("safety-from"), lax: !process.argv.join(" ").includes("disableBypassPermissionsMode") }));\nsetInterval(() => {}, 1000);\n`);
    writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${sroot}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${home}\n## GitHub\n- token: ${TOKEN}\n`);
    srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST_BACKUP_MS: "200", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    const api = async (path: string, body?: unknown) => { const r = await fetch(`${srv!.base}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) }), t = await r.text(); said.push(t); return { status: r.status, ...JSON.parse(t) }; };
    const info = async () => { const w = new WebSocket(`${srv!.base.replace("http", "ws")}/ws/events?token=${srv!.token}`); try { return await new Promise<any>((ok) => { w.onmessage = (m) => { const x = JSON.parse(String(m.data)); const i = x.info ?? (x.type === "config" ? x : null); if (i) ok(i); }; }); } finally { w.close(); } };
    const copy = async () => (await api(`/api/backup?path=${encodeURIComponent(d)}`)).copy, asks = (await info()).safety.ask.includes("backup"), before = gh.repos.has("ann/novel");
    const yes = await api("/api/safety", { answer: "yes", parts: ["backup"], account: (await info()).safety.login }), first = await until(async () => (await copy())?.state === "ok", 30_000), i2 = await info();
    check("the server asks nothing of GitHub before the yes; the yes is kept in the settings and the copy is made by itself", asks && !before && yes.status === 200 && first && !i2.safety.ask.includes("backup") && i2.safety.ask.length === 3 && /- project_backup: yes/.test(readFileSync(cfg, "utf8")) && refs("novel").endsWith(head(d)), [asks, before, yes, await copy()]);
    const id = (await api("/api/sessions", { path: d })).session.id, h = commit(d, "a turn's work"), hook = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server", "donehook.ts"), id], { stdin: new Blob(["{}"]), stdout: "ignore", stderr: "ignore", env: { ...process.env, APAD_USAGE_DIR: join(state, "usage") } }); await hook.exited;
    check("a session's turn ended: its new commits go by themselves", await until(() => refs("novel").endsWith(h), 30_000), refs("novel"));
    { // another device was faster: what a press on the copy's line does
      const two = join(base, "two"); g(base, "clone", "-q", bare("novel"), two); const press = () => api("/api/fix", { kind: GIT_FIX, project: d }), apart = async () => { g(two, "pull", "-q", "--ff-only"); commit(two, "there"); g(two, "push", "-q"); commit(d, "here"); await api("/api/sessions", { path: d }).then(async (s) => api(`/api/sessions/${s.session.id}/kill`, {})); await api("/api/backup", { path: d, do: "start" }); return until(async () => (await copy())?.fix === GIT_FIX, 30_000); };
      const a = await apart(), p = await press(), id2 = p.session?.id; g(d, "merge", "-q", "--no-edit", "origin/main"); const h2 = head(d); writeFileSync(join(state, "usage", `${id2}.done`), `${Date.now()}\n`); const sent2 = await until(async () => refs("novel").endsWith(h2) && (await copy())?.state === "ok", 30_000), over = (await copy())?.fix; await api(`/api/sessions/${id2}/kill`, {}); await until(async () => !(await api("/api/sessions")).sessions.some((s: any) => s.id === id2 && s.running));
      check("the copy has commits of another device: its line carries what a press solves, the press opens a session, and once the two are combined APAD sends them by itself", a && p.status === 201 && p.session.workTask === GIT_FIX && sent2 && !over, [a, p, over, await copy()]);
      const b = await apart(); g(d, "fetch", "-q", "origin"); g(d, "merge", "-q", "--no-edit", "origin/main"); const h3 = head(d), q = await press();
      check("combined by hand: a press says solved, starts nothing, and the copy goes at once", b && q.status === 409 && q.solved === true && await until(() => refs("novel").endsWith(h3), 30_000), [b, q, await copy()]);
    }
    { // a key in the history: the press, a commit made meanwhile, and the key taken out
      const s = project(join("..", "served", "keys"), { "a.txt": "1\n" }, { "conf.ini": KEY }); await api("/api/projects?fresh=1"); const line = async () => (await api(`/api/backup?path=${encodeURIComponent(s)}`)).copy, press = () => api("/api/fix", { kind: HISTORY_FIX, project: s }); await api("/api/backup", { path: s, do: "start" });
      const found = await until(async () => (await line())?.fix === HISTORY_FIX, 30_000), at1 = await line(), c = commit(s, "later"), p = await press(); let id3 = p.session?.id; const moved = (await line())?.head === c;
      const S = join(base, "started.json"), started = async () => { let j: any = {}; await until(() => { j = JSON.parse(readFileSync(S, "utf8")); return true; }); rmSync(S, { force: true }); return j; }, marked = () => readFileSync(join(s, ".git", "config"), "utf8").includes("safety-from"), first = await started();
      await api(`/api/sessions/${id3}/kill`, {}); const went = await until(() => !existsSync(first.at) && !marked()), more = await api(`/api/sessions/${id3}/retry-reduced`, {}), second = more.session ? await started() : {}; id3 = more.session?.id;
      check("a key in the history, its session started once more: the folder for the safety copy that its message names is there again before it starts, closed to others, and the project has its mark", first.there && first.marked && !first.lax && went && more.status === 201 && second.at === first.at && second.there && second.marked && (process.platform === "win32" || (first.mode === 0o700 && second.mode === 0o700)), [first, went, more, second]);
      g(s, "reset", "-q", "--hard", "HEAD~2"); writeFileSync(join(state, "usage", `${id3}.done`), `${Date.now()}\n`); const sent3 = await until(async () => (await line())?.state === "ok", 30_000); await api(`/api/sessions/${id3}/kill`, {}); await until(async () => !(await api("/api/sessions")).sessions.some((x: any) => x.id === id3 && x.running)); const end = await press();
      check("a key in the history: the line carries what a press solves, the facts are those of the newest commit, and once the key is out of the history the copy is made and a press says solved", found && at1.state === "found" && p.status === 201 && p.session.workTask === HISTORY_FIX && p.session.extra?.join(" ") === "--permission-mode default" && moved && sent3 && refs("keys").endsWith(head(s)) && end.status === 409 && end.solved === true, [at1, p, moved, await line(), end]);
    }
    const r = [await api("/api/backup", { path: home, do: "stop" }), await api("/api/backup", { path: d, do: "send", head: "x" }), await api("/api/backup", { path: d, do: "stop" }), await api("/api/safety", { answer: "maybe", parts: ["backup"] })];
    check("a folder that is no project, and an unknown request: refused; Stop answers at once", r[0].status === 403 && r[1].status === 400 && r[2].copy?.state === "stopped" && r[3].status === 400, r);
  }
  { // the token
    if (srv) { srv.proc.kill("SIGTERM"); await srv.proc.exited; said.push(srv.log()); srv = null; }
    const t = trace.end(), forms = [TOKEN, Buffer.from(`x-access-token:${TOKEN}`).toString("base64")], held: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n), s = statSync(p); if (s.isDirectory()) { if (!/^(objects|trace)$/.test(n)) walk(p); } else if (s.size < 5e6) { const x = readFileSync(p, "utf8"); if (forms.some((f) => x.includes(f))) held.push(basename(p)); } } }; walk(base);
    check("the token is in no program's arguments, no file but the settings, no answer and no log; GitHub got it only as a header", t.seen && t.of("push") > 0 && !forms.some((f) => t.has(f) || said.some((x) => x.includes(f))) && J(held) === J(["settings.md"]) && gh.seen.every((x) => (x.auth === `Bearer ${TOKEN}` || x.auth === `Bearer ${TOKEN}-2`) && !x.path.includes(TOKEN) && !(x.body ?? "").includes(TOKEN)), [t.seen, t.of("push"), held]);
    check("never a plain forced push: only the moves of a rewritten branch, each from one named commit", t.of("--force") === 0 && t.of("-f") === 0 && t.of("--force-with-lease") === 0 && t.at("--force-with-lease=main:") === 3);
  }
  { // D137 (g): a sign-in whose account was not compared makes and sends nothing; whose the copies are is read from the projects
    const d = project("other-account", { "a.txt": "1\n" }), n = gh.seen.length, m = made(), { guardCli } = await import("../server/release"), prog = join(base, "gh-cli.ts"); writeFileSync(prog, `console.log("cli_token_of_the_test_0123456789");\n`); guardCli(() => false);
    const e = new Backups({ may: async () => ({ login: gh.login() }), apadDir: join(import.meta.dir, ".."), token: () => "", secrets: () => [], gh: [process.execPath, prog], unused: () => "You are signed in to GitHub as bea, but APAD worked with ann.", on: () => true, projects: () => [d], ending: () => false, say: () => {}, changed: () => {}, done: () => {}, kick: () => {} });
    await e.round(); const held = e.view(d), none = gh.seen.length === n && made() === m; guardCli(() => true); await e.round(); const made1 = e.view(d); guardCli(null);
    check("a sign-in of another account: no repository is made, GitHub is not asked, and the line says whose it is; once it is allowed the copy is made", held?.state === "waits" && held.signin === true && /as bea, but APAD worked with ann/.test(held.why ?? "") && none && made1?.state === "ok" && J(copyOwners([d, join(base, "nowhere")])) === '["ann"]', [held, none, made1, copyOwners([d])]);
  }
} catch (e) { check("ran to the end", false, String((e as Error).stack ?? e)); }
finally { if (srv) { srv.proc.kill("SIGTERM"); await srv.proc.exited; } gh.stop(); rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
const bad = results.filter((x) => !x).length;
console.log(`backup: ${bad ? "FAIL" : "OK"} — ${results.length - bad}/${results.length}`);
process.exit(bad ? 1 : 0);
