// bun tools/backup-test.ts [-v] — D132 a private copy of a project on GitHub (server/backup.ts), both systems, headless,
// ~10 s: the stand-in GitHub API (tools/github-standin.ts) and local bare repositories as its git side. Whole rounds of the
// engine (what goes, what waits and why, each kind of key, never by force), then a real server (the offer, the one yes, a
// session's turn that ended), where the token went, and the account the copies go to (D137 g).
// One line per check; selftest phase `backup` reads them.
import { checker, NO_AGENTS, testGit } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { quietNetSelf } from "../server/os";
import { BACKUP_DESC, Backups, copyOwners, pushWhy, repoName } from "../server/backup";
import { CopyAccount } from "../server/copyaccount";
import { whoami } from "../server/github";
import type { Auth } from "../server/release";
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
/** the guard of an engine whose account is not what a check is about */
const anyone = async (a: Auth) => { const m = await whoami(a); return m.ok ? { login: m.login } : { why: m.why, status: m.status }; };
/** The engine with its own switch and sign-in; `list` = the projects it is given. */
const engine = (list: string[], o: { on?: boolean | null; token?: string } = {}) => {
  const st = { done: null as any, kicked: [] as string[], now: Date.now(), on: o.on === undefined ? true : o.on, token: o.token ?? TOKEN, offered: -1 };
  const e = new Backups({ apadDir: join(import.meta.dir, ".."), token: () => st.token, secrets: () => [TOKEN], gh: null, may: anyone, on: () => st.on, projects: () => list, ending: () => false, now: () => st.now, say: (_, v) => { said.push(J(v)); }, offer: (n) => { st.offered = n; }, changed: () => {}, done: (copied, held) => { st.done = { copied, held }; }, kick: (p) => { st.kicked.push(p); } });
  return Object.assign(st, { round: () => e.round(), tell: e.tell.bind(e), rest: e.rest.bind(e), begin: () => e.begin(), look: (d: string) => e.look(d), v: (d: string) => e.view(d) });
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
    check("switched off, or never answered: GitHub is asked nothing; unanswered, it counts the projects that are only here", gh.seen.length === n && off.offered === 0 && open.offered === 1 && off.v(more) === null && refs("more") === first, [gh.seen.length - n, off.offered, open.offered]);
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
      check("stopped, or switched off: the line stays with the time of the last copy; a project that never had one has none", st?.state === "stopped" && sw?.state === "off" && [st, sw].every((v) => Math.abs((v!.at ?? 0) - x.now) < 1000 && v!.url === "https://github.com/ann/mine") && none === null && theirs === null, [st, sw, none]);
    }
    const quiet = gh.seen.length; await e.round(); check("nothing new: a round asks GitHub nothing", gh.seen.length === quiet && e.v(more)?.state === "ok");

    // the other device was faster: never forced; a public repository; another one of that name
    const dev = join(base, "device"); g(base, "clone", "-q", bare("more"), dev); commit(dev, "theirs"); g(dev, "push", "-q", "origin", "main"); const theirsNow = refs("more"); commit(more, "mine"); await e.round();
    check("the copy has commits this folder lacks: it waits and says so, and nothing is forced", e.v(more)?.state === "waits" && /commits that this folder never had/.test(e.v(more)?.why ?? "") && refs("more") === theirsNow, e.v(more));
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
    check("a key that only an older commit or a commit's text holds is found, naming the file and the commits and never the key", v?.state === "found" && !!v.why?.includes(`conf.ini (commit ${short(d, "HEAD~2")})`) && v.why.includes(`the text of commit ${short(d, "HEAD")}`) && !v.why.includes(KEY) && !gh.repos.has("ann/secret"), v);
    commit(d, "newer"); await s.tell(d, "send", old); const late = await settled(s, d), none = !gh.repos.has("ann/secret"); await s.tell(d, "send", head(d)); const sent = await settled(s, d);
    check("\"only examples\" counts for the history it was said of: an older answer waits again, the right one sends", late?.state === "found" && late.head === head(d) && none && sent?.state === "ok" && refs("secret") === `refs/heads/main ${head(d)}`, [late, sent]);
    commit(d, "after"); await s.round(); const next = s.v(d); writeFileSync(join(d, "b.ini"), KEY); g(d, "add", "-A"); g(d, "commit", "-qm", "again"); await s.round();
    check("later commits are searched alone: without a key they go, with one they wait", next?.state === "ok" && s.v(d)?.state === "found" && !!s.v(d)?.why?.includes("b.ini") && !s.v(d)?.why?.includes("conf.ini"), [next, s.v(d)]);
    const own = project("own key", { "mine.txt": `x ${TOKEN}\n` }), o = engine([own]); await o.round(); const o1 = o.v(own); await o.tell(own, "send", head(own)); const o2 = await settled(o, own);
    check("a key this APAD itself uses never goes, whatever the user says", [o1, o2].every((q) => q?.state === "waits" && !q.head && /APAD itself uses/.test(q.why ?? "") && q.why!.includes("mine.txt") && !q.why!.includes(TOKEN)) && !gh.repos.has("ann/own-key"), [o1, o2]); rmSync(join(own, "mine.txt")); // the token check at the end looks through every file
    const many = project("many", Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [`f${i}`, `${KEY} ${i}\n`]))), m = engine([many]); await m.round(); const mw = m.v(many)?.why ?? "";
    check("at most five are named, the rest counted", (mw.match(/\(commit /g) ?? []).length === 5 && / and 2 more\./.test(mw), mw);
    const lfs = project("lfs", { "a.txt": "1\n", ".gitattributes": "*.psd filter=lfs diff=lfs merge=lfs -text\n" }), big = project("big", { "a.txt": "1\n" }); writeFileSync(join(big, "film.bin"), Buffer.alloc(100 * 1024 * 1024 + 1)); g(big, "add", "-A"); g(big, "commit", "-qm", "film"); g(big, "rm", "-q", "film.bin"); g(big, "commit", "-qm", "no film");
    const l = engine([lfs, big]); await l.round(); check("a project with Git LFS, or with a file GitHub would refuse for its size, waits with the reason, and nothing is made", /Git LFS/.test(l.v(lfs)?.why ?? "") && /over 100 MB.*film\.bin/.test(l.v(big)?.why ?? "") && !gh.repos.has("ann/lfs") && !gh.repos.has("ann/big"), [l.v(lfs), l.v(big)]);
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
    const d = project("later", { "a.txt": "1\n" }), out = engine([d], { token: "" }), none = engine([d], { on: null, token: "" }); await out.round(); await none.round(); const w = out.v(d); gh.setMode("401"); const bad = engine([d]); await bad.round(); gh.setMode("ok");
    check("no GitHub sign-in: nothing is offered, and a copy waits for one, which is no mark on the project; a sign-in GitHub does not accept (any more): says so, and marks the project", none.offered === 0 && w?.why === "APAD needs your GitHub sign-in for this." && w.signin === true && !w.needs && /did not accept/.test(bad.v(d)?.why ?? "") && bad.v(d)?.signin === true && bad.v(d)?.needs === true, [none.offered, w, bad.v(d)]);
  }
  const why = (e: string, k: boolean) => pushWhy(e, k).why;
  check("git's refusals in plain words: a private e-mail address, workflow files, no connection", /keep private/.test(why("remote: error: GH007: Your push would publish a private email address.", false)) && /"workflow"/.test(why("! [remote rejected] main -> main (refusing to allow a Personal Access Token to create or update workflow `.github/workflows/a.yml` without `workflow` scope)", false)) && /internet/.test(why("fatal: unable to access 'x': Could not resolve host: github.com", false)));
  { // the server: the offer, the one yes, and a session's turn that ended
    const sroot = join(base, "served"), cfg = join(base, "settings.md"), state = join(base, "state"); mkdirSync(sroot); const d = project(join("..", "served", "novel"), { "a.txt": "1\n" }), prog = join(base, "prog.ts"); writeFileSync(prog, `${NO_AGENTS}setInterval(() => {}, 1000);\n`);
    writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${sroot}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${home}\n## GitHub\n- token: ${TOKEN}\n`);
    srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST_BACKUP_MS: "200", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    const api = async (path: string, body?: unknown) => { const r = await fetch(`${srv!.base}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) }), t = await r.text(); said.push(t); return { status: r.status, ...JSON.parse(t) }; };
    const info = async () => { const w = new WebSocket(`${srv!.base.replace("http", "ws")}/ws/events?token=${srv!.token}`); try { return await new Promise<any>((ok) => { w.onmessage = (m) => { const x = JSON.parse(String(m.data)); const i = x.info ?? (x.type === "config" ? x : null); if (i) ok(i); }; }); } finally { w.close(); } };
    const copy = async () => (await api(`/api/backup?path=${encodeURIComponent(d)}`)).copy, offered = await until(async () => (await info()).backupOffer === 1, 20_000), before = gh.repos.has("ann/novel");
    const yes = await api("/api/backup/on", { on: true }), first = await until(async () => (await copy())?.state === "ok", 30_000), i2 = await info();
    check("the server offers it once a sign-in is there; the one yes is kept in the settings and the copy is made by itself", offered && !before && yes.on === true && first && i2.backupOffer === 0 && /- project_backup: yes/.test(readFileSync(cfg, "utf8")) && refs("novel").endsWith(head(d)), [offered, before, yes, await copy()]);
    const id = (await api("/api/sessions", { path: d })).session.id, h = commit(d, "a turn's work"), hook = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server", "donehook.ts"), id], { stdin: new Blob(["{}"]), stdout: "ignore", stderr: "ignore", env: { ...process.env, APAD_USAGE_DIR: join(state, "usage") } }); await hook.exited;
    check("a session's turn ended: its new commits go by themselves", await until(() => refs("novel").endsWith(h), 30_000), refs("novel"));
    const r = [await api("/api/backup", { path: home, do: "stop" }), await api("/api/backup", { path: d, do: "send", head: "x" }), await api("/api/backup", { path: d, do: "stop" }), await api("/api/backup/on", { on: "yes" })];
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
    const e = new Backups({ apadDir: join(import.meta.dir, ".."), token: () => "", secrets: () => [], gh: [process.execPath, prog], unused: () => "You are signed in to GitHub as bea, but APAD worked with ann.", may: anyone, on: () => true, projects: () => [d], ending: () => false, say: () => {}, offer: () => {}, changed: () => {}, done: () => {}, kick: () => {} });
    await e.round(); const held = e.view(d), none = gh.seen.length === n && made() === m; guardCli(() => true); await e.round(); const made1 = e.view(d); guardCli(null);
    check("a sign-in of another account: no repository is made, GitHub is not asked, and the line says whose it is; once it is allowed the copy is made", held?.state === "waits" && held.signin === true && /as bea, but APAD worked with ann/.test(held.why ?? "") && none && made1?.state === "ok" && J(copyOwners([d, join(base, "nowhere")])) === '["ann"]', [held, none, made1, copyOwners([d])]);
  }
  { // D137 (g): the copies go to the account of the yes alone; the server, with a token of another account saved
    const G = githubStandIn(), ANN = ["fake", "ann", "token", "0123456789"].join("-"), BEA = ["fake", "bea", "token", "0123456789"].join("-"), S = join(base, "two"), sroot = join(S, "projects"), cfg = join(S, "settings.md"), state = join(S, "state"); mkdirSync(sroot, { recursive: true }); G.setToken(ANN, "ann"); G.setToken(BEA, "bea");
    const at = (o: string, n: string) => join(S, "github", o, `${n}.git`), tip = (o: string, n: string) => (existsSync(at(o, n)) ? g(at(o, n), "rev-parse", "-q", "--verify", "main").out : ""); G.onCreate((r) => { const d = at(r.owner.login, r.name); mkdirSync(d, { recursive: true }); g(d, "init", "-q", "--bare"); });
    const make = (n: string) => project(join("..", "two", "projects", n), { "a.txt": `${n}\n` }), first = make("first"), beas = () => [...G.repos.keys()].filter((k) => k.startsWith("bea/")), wrote = () => G.seen.filter((x) => x.auth === `Bearer ${BEA}` && x.method !== "GET").length;
    writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${sroot}\n## Claude\n- command: "${process.execPath}" "${join(base, "prog.ts")}"\n- config_dir: ${home}\n## GitHub\n- token: ${ANN}\n`);
    const start = async () => { srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST_GITHUB_API: G.url, APAD_TEST_GITHUB_BASE: join(S, "github"), APAD_TEST_BACKUP_MS: "200", APAD_CONFIG_POLL_MS: "200", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } }); }, end = async () => { srv!.proc.kill("SIGTERM"); await srv!.proc.exited; srv = null; };
    const api = async (path: string, body?: unknown) => { const r = await fetch(`${srv!.base}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) }); return { status: r.status, ...(await r.json() as any) }; };
    const info = async () => { const w = new WebSocket(`${srv!.base.replace("http", "ws")}/ws/events?token=${srv!.token}`); try { return await new Promise<any>((ok) => { w.onmessage = (m) => { const x = JSON.parse(String(m.data)), i = x.info ?? (x.type === "config" ? x : null); if (i) ok(i); }; }); } finally { w.close(); } };
    const copy = async (d: string) => (await api(`/api/backup?path=${encodeURIComponent(d)}`)).copy, stands = async (d: string, s = ["ok", "waits"]) => { let c: any; await until(async () => s.includes((c = await copy(d))?.state), 30_000); return c; }, save = (value: string) => api("/api/secrets", { key: "github_token", value });
    try {
      await start(); await api("/api/backup/on", { on: true }); const one = await stands(first, ["ok"]), was = tip("ann", "first"), quiet = (await info()).copiesNote ?? null;
      await save(BEA); const second = make("second"), h = commit(first, "while bea is signed in"), w2 = await stands(second), w1 = await stands(first, ["waits"]), i1 = await info();
      check("copies are on for one account and a token of another one is saved: nothing is made there or sent with it, neither a new project nor new commits", one?.url === "https://github.com/ann/first" && was !== "" && quiet === null && !beas().length && wrote() === 0 && tip("ann", "first") === was && w2?.state === "waits" && w1?.state === "waits", [one, quiet, beas(), wrote(), w2, w1]);
      const refused = await api("/api/github/sign-in", { do: "copies" }), wrong = await api("/api/github/sign-in", { do: "copies", account: "ann" }); await api("/api/github/sign-in", { do: "copies-seen" }); const i2 = await info();
      check("the page is told both accounts, and the project's line names them with a way to choose; the question names them too and a yes to another name is none; Not now takes the note away and holds", J(i1.copiesNote) === J({ was: "ann", now: "bea", what: "private copies of your projects" }) && w2?.signin === true && w2?.why === "You are signed in to GitHub as bea now. The private copies of your projects go to ann, so APAD has paused them. If you send new copies to bea, what is in ann stays there but is no longer updated. To go on with ann, sign in as ann again." && i1.copiesSay === w2.why && [refused, wrong].every((x) => x.status === 409 && x.account === "bea" && x.confirm === w2?.why && x.what === "private copies of your projects") && i2.copiesNote === null && i2.copiesWait?.now === "bea" && !beas().length, [i1.copiesNote, w2, refused, wrong, i2.copiesNote, i2.copiesWait]);
      await save(ANN); const late = await api("/api/github/sign-in", { do: "copies", account: "bea" }); check("a yes to bea that comes when ann is signed in again is refused, naming both, and changes nothing", late.status !== 200 && late.error === "You are signed in to GitHub as ann now, not as bea, so nothing was changed." && !beas().length && (JSON.parse(readFileSync(join(state, "safety.json"), "utf8")).accounts.backup === "ann"), late);
      const back = await until(() => tip("ann", "first") === h && tip("ann", "second") === head(second), 30_000), i3 = await info(); check("the first account's sign-in is back: the copies go on there by themselves, without a question", back && !beas().length && i3.copiesWait === null && i3.copiesNote === null, [back, i3.copiesWait]);
      await end(); rmSync(join(state, "safety.json"), { force: true }); await start(); const h2 = commit(first, "after the update"); await stands(first); const goes = await until(() => tip("ann", "first") === h2, 30_000), i4 = await info();
      check("an install that kept no account yet, whose copies are all in the account in use: goes on without a question", goes && i4.copiesNote === null && i4.copiesWait === null, [goes, i4.copiesNote]);
      await end(); rmSync(join(state, "safety.json"), { force: true }); writeFileSync(cfg, readFileSync(cfg, "utf8").replace(ANN, BEA)); await start(); const third = make("third"), asked = await until(async () => (await info()).copiesNote?.was === "ann", 30_000), w3 = await stands(third), none = !beas().length;
      const yes = await api("/api/github/sign-in", { do: "copies", account: "bea" }), went = await until(() => tip("bea", "third") === head(third), 30_000); commit(first, "stays"); let left: any; await until(async () => /is in the GitHub account ann/.test((left = await copy(first))?.why ?? ""), 30_000); const i5 = await info(); // its line from before the yes also "waits"
      check("the same install with another account in use: it asks and sends nothing; the yes to that account by name makes the copies go on there, and what the first one has stays as it is", asked && w3?.state === "waits" && none && yes.status === 200 && went && tip("ann", "first") === h2 && /is in the GitHub account ann, and APAD works with bea now/.test(left?.why ?? "") && i5.copiesWait === null, [asked, w3, none, yes, went, left]);
      await end();
    } finally { G.stop(); }
  }
  { // the same guard by itself: whose the yes is, and a round that is at work when another sign-in comes
    const T = { ann: "fake-guard-ann", bea: "fake-guard-bea", nobody: "fake-guard-nobody" }; gh.setToken(T.ann, "ann"); gh.setToken(T.bea, "bea"); gh.setToken(T.nobody, null); let n = 0;
    const guard = (o: { sign?: string; on?: boolean; copies?: string[]; pages?: string | null; state?: string }) => { const st = { sign: o.sign ?? T.ann, on: o.on ?? true, copies: o.copies ?? [], pages: o.pages === undefined ? "" : o.pages, state: o.state ?? join(base, `guard-${++n}`), free: 0, from: "gh" as Auth["from"] }; mkdirSync(st.state, { recursive: true });
      const G = new CopyAccount({ state: st.state, sign: () => (st.sign ? { token: st.sign, from: st.from } : null), unused: () => false, on: () => st.on, copies: () => st.copies, pages: () => st.pages, told: () => {}, free: () => { st.free++; } }); return Object.assign(st, { G, may: (p: "backup" | "pages") => G.may(p, { token: st.sign, from: st.from }) }); };
    const says = async (x: ReturnType<typeof guard>, p: "backup" | "pages" = "backup") => { const m = await x.may(p); return m.login ?? (m.held ? `held:${x.G.waits()?.was}` : m.changed ? "changed" : "no"); };
    const got: unknown[] = [await says(guard({ copies: ["Ann"] })), await says(guard({ copies: ["bea"] })), await says(guard({ copies: ["ann", "bea"] })), await says(guard({})), await says(guard({ copies: ["ann"], sign: T.nobody })), await says(guard({ on: false }), "pages"), await says(guard({ on: false, pages: "bea" }), "pages"), await says(guard({ pages: null, copies: ["ann"] }), "pages"), await says(guard({ copies: ["bea"] }), "pages")];
    check("whose the yes was, where it was not kept: the single account that holds the copies; none or several, or pages whose account is not known: asked; the first page ever goes where the project copies go, else to the account in use; a sign-in GitHub does not name gets nothing", J(got) === J(["ann", "held:bea", "held:", "held:", "no", "ann", "held:bea", "held:", "held:bea"]), got);
    { const x = guard({}); await x.G.given(); const a = await says(x), again = await says(guard({ state: x.state, sign: T.bea })); x.sign = T.bea; const b = await says(x); x.G.answered(); const hid = x.G.note(); x.sign = T.ann; await x.G.look(); const freed = x.free; x.sign = T.bea; await x.G.look(); const anew = x.G.note()?.now, off = guard({}); off.sign = ""; await off.G.given(); off.sign = T.bea; const later = await says(off); off.sign = T.ann; const then = await says(off), toggled = guard({ copies: ["ann"], sign: T.bea }); await toggled.G.given(); const t = await says(toggled);
      check("the switch: the yes is for the account in use, also after a restart; given before any sign-in it is for the first one; switched on where another account holds copies it asks; Not now is for that change alone, and the first account back sets free what waited", J([a, again, b, hid, freed, anew, later, then, t]) === J(["ann", "held:ann", "held:ann", null, 1, "bea", "bea", "held:bea", "held:ann"]), [a, again, b, hid, freed, anew, later, then, t]); }
    { const x = guard({}); await x.G.given(); const d = project("under-way", { "a.txt": "1\n" }), next = project("after-it", { "a.txt": "1\n" }), e = new Backups({ apadDir: join(import.meta.dir, ".."), token: () => x.sign, secrets: () => [], gh: null, may: (a) => x.G.may("backup", a), on: () => true, projects: () => [d, next], ending: () => false, say: () => {}, offer: () => {}, changed: () => {}, done: () => {}, kick: () => {} });
      x.from = "settings"; gh.onCreate((r) => { makeBare(r.name); x.sign = T.bea; }); await e.round(); const w = e.view(d), w2 = e.view(next), none = refs("under-way") === "" && ![...gh.repos.keys()].some((k) => k.startsWith("bea/")); gh.onCreate((r) => makeBare(r.name)); x.sign = T.ann; await e.round();
      check("another sign-in while a round is at work: it stops before its next send, the rest of the round too; with the first one back it finishes in the same repository", none && w?.state === "waits" && w2?.state === "waits" && refs("under-way") === `refs/heads/main ${head(d)}` && e.view(next)?.state === "ok", [none, w, w2, e.view(d), refs("under-way")]); }
  }
} catch (e) { check("ran to the end", false, String((e as Error).stack ?? e)); }
finally { if (srv) { srv.proc.kill("SIGTERM"); await srv.proc.exited; } gh.stop(); rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
const bad = results.filter((x) => !x).length;
console.log(`backup: ${bad ? "FAIL" : "OK"} — ${results.length - bad}/${results.length}`);
process.exit(bad ? 1 : 0);
