// bun tools/project-gate-test.ts [-v] — D134 the guardrails of projects (server/projectgate.ts), both systems, headless,
// ~10 s, with real git and the playbook's own bin/gate (a checkout without the playbook uses its copy in the fixtures):
// the key rules against the playbook's samples; a new project from APAD's stamper; how the self-test stands, in each
// state and without ever being started by APAD; the one yes for the projects that were there before; hooks of a
// project's own; then a real server (the answer, a session that opens, the switch).
// One line per check; selftest phase `project-gate` reads them.
import "./help";
import { checker, NO_AGENTS, testGit } from "./suite";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quietNetSelf } from "../server/os";
import { stamp } from "../server/playbook";
import { Gates, selfTestCommand } from "../server/projectgate";
import { CHECKS_FIX, TEST_FIX } from "../server/say";
import { holdsKey, KEY_FILES, SECRET_SHAPES } from "../server/redact";
import { startTestServer } from "./test-server";
import { until } from "./wait";
await quietNetSelf(); // D109

const results: boolean[] = [], J = JSON.stringify;
const check = checker("project-gate", results);
const APAD = join(import.meta.dir, ".."), REAL = join(APAD, "agentic-pipeline-playbook"), PB = existsSync(join(REAL, "bin", "gate")) ? REAL : join(APAD, "server", "fixtures", "playbook");
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-gate-test-"))), root = join(base, "my prójects"), home = join(base, "home"), KEY = ["gh", "p_", "A1b2C3d4E5".repeat(4)].join(""); // built here: no line of this file is one
for (const d of [root, home]) mkdirSync(d, { recursive: true });
writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Sample User\n\temail = sample@example.invalid\n[init]\n\tdefaultBranch = trunk\n[core]\n\tautocrlf = false\n");
for (const k of Object.keys(process.env)) if (/^GIT_|^GH_|^CLAUDE_CONFIG_DIR$/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, ".gitconfig"), APAD_TEST: "1" });
const git = (d: string, ...a: string[]) => testGit(["-C", d, ...a], { env: process.env });
const put = (d: string, f: string, text: string) => { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), text); };
const commit = (d: string, m = "work") => { git(d, "add", "-A"); return git(d, "commit", "-qm", m); };
/** A self-test that fails while a.js says "broken", and leaves a mark outside each time it runs. */
const ran = join(base, "ran"), runs = () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split(/\s+/).length : 0);
const TOOLS = `# TOOLS\n- self-test — the quick check — \`echo x >>'${ran.replaceAll("\\", "/")}'; ! grep -q broken a.js\` — sh — verified\n`;
const old = (name: string) => { const d = join(root, name); mkdirSync(d); git(d, "init", "-q"); put(d, "a.js", "1\n"); commit(d); return d; };
let srv: Awaited<ReturnType<typeof startTestServer>> | null = null;
try {
  { // the same rules as the playbook's script
    const s = JSON.parse(readFileSync(join(PB, "tests", "gate-samples.json"), "utf8")), is = (t: string, f = "") => SECRET_SHAPES.some((x) => new RegExp(x.re.source).test(t)) || holdsKey(t, f), wrong: string[] = []; let n = 0;
    for (const [k, want] of [["refuse", true], ["pass", false]] as const) {
      for (const p of s.text[k]) { n++; if (is(p.join("")) !== want) wrong.push(`${k}: ${p.join("|").slice(0, 60)}`); }
      for (const [f, ...p] of [...s.lines[k], ...s.code[k]]) { n++; if (is(p.join(""), f) !== want) wrong.push(`${k} in ${f}: ${p.join("|")}`); }
      for (const f of s.names[k]) { n++; if (KEY_FILES.test(`a b/${f}`) !== want) wrong.push(`${k} the name ${f}`); }
    }
    check("the key rules decide every sample of the playbook's script as it does", n > 180 && !wrong.length, wrong.length ? wrong : n);
  }
  check("the self-test command is read as the script reads it", J(["- self-test — a `b` c — `x y` — z", "text\r\n- self-test: `npm test`\r\n", "- self-test — <what> — `<command>` — <needs>", "- checks — all — `no`", ""].map(selfTestCommand)) === J(["x y", "npm test", "", "", ""]));
  let answer: "yes" | "new" | "no" | null = null, listed: string[] = []; const gates = new Gates({ pb: () => PB, on: () => answer, projects: () => listed, ending: () => false });
  const d = join(root, "új project"); mkdirSync(d);
  { // a new project
    const r = stamp(PB, d, true), v = await gates.look(d), first = git(d, "symbolic-ref", "HEAD").out;
    check("a new project starts on main, has the guardrails and a .gitignore from its stamp, and the line says that there is no self-test yet", r.ok && first === "refs/heads/main" && /git init[^]*\ngate: on\n(new {2}\.gitignore)/.test(r.out) && v?.state === "on" && v.test === "none" && !v.branch && /node_modules/.test(readFileSync(join(d, ".gitignore"), "utf8")), [r.out, v]);
    put(d, "conf.js", `x = "${KEY}"\n`); const no = commit(d); rmSync(join(d, "conf.js")); const yes = commit(d);
    check("it refuses a commit with a key, naming the file and never the key, and takes the first one without", no.code !== 0 && /Refused: conf\.js line 1/.test(no.err) && !no.err.includes(KEY) && yes.code === 0, [no, yes]);
    const again = stamp(PB, d, true); check("a second stamp changes nothing", again.ok && !/^(new|git init|gate)/m.test(again.out), again.out);
    if (process.platform !== "win32" && Bun.which("bash")) {
      const a = join(base, "a", "p"), b = join(base, "b", "p"); mkdirSync(join(base, "a")); mkdirSync(join(base, "b")); mkdirSync(a); const x = stamp(PB, a, true), y = Bun.spawnSync(["bash", join(PB, "bin", "new-project"), b], { stdout: "pipe", stderr: "pipe", env: process.env as any }), same = (f: string) => readFileSync(join(a, f)).equals(readFileSync(join(b, f)));
      check("both stampers leave the same guardrails and .gitignore, and say the same", [".gitignore", ".git/config", ".git/hooks/pre-commit", ".git/hooks/pre-push", ".git/hooks/pre-merge-commit"].every(same) && x.out.split("\n").slice(-3, -1).join() === y.stdout.toString().split("\n").filter((l) => /^gate|^new {2}\.gitignore/.test(l)).join(), [x.out, y.stdout.toString()]);
    }
  }
  { // how the self-test stands
    const see = async () => { const v = await gates.look(d); return [v?.state, v?.test, v?.branch].filter(Boolean).join(" "); }, said: Record<string, string> = {}, now = () => runs();
    put(d, "agent/TOOLS.md", TOOLS); put(d, "a.js", "1\n"); said.never = await see(); const refused = commit(d);
    const first = now(); git(d, "selftest"); said.passes = await see(); const took = commit(d); said.committed = await see(); put(d, "agent/STATUS.md", "x\n"); put(d, "notes.md", "x\n"); said.docs = await see();
    put(d, "a.js", "2\n"); said.edited = await see(); put(d, "a.js", "1\n"); said.back = await see(); put(d, "b.js", "1\n"); utimesSync(join(d, "b.js"), 1e9, 1e9); said.added = await see(); rmSync(join(d, "b.js")); put(d, "c d.js", "1\n"); put(d, "é.js", "1\n"); git(d, "selftest"); said.untracked = await see(); put(d, "c d.js", "2\n"); utimesSync(join(d, "c d.js"), 1e9, 1e9); said.swapped = await see(); rmSync(join(d, "c d.js")); rmSync(join(d, "é.js"));
    { // what git keeps no text of: a repository inside the project, and a link
      const inner = join(d, "lib"), seen: string[] = []; mkdirSync(inner); git(inner, "init", "-q"); put(inner, "x.js", "1\n"); commit(inner); const links = process.platform !== "win32"; if (links) symlinkSync("a.js", join(d, "to-a"));
      git(d, "selftest"); seen.push(await see()); put(inner, "x.js", "2\n"); seen.push(await see()); if (links) { rmSync(join(d, "to-a")); symlinkSync("conf.js", join(d, "to-a")); seen.push(await see()); rmSync(join(d, "to-a")); }
      check("a repository inside the project and a link that git does not know yet are no change by themselves; a link that points elsewhere is one", J(seen) === J(["on passes", "on passes", ...(links ? ["on changed"] : [])]), seen); rmSync(inner, { recursive: true, force: true });
    }
    put(d, "a.js", "broken\n"); git(d, "selftest"); said.fails = await see(); const bad = commit(d), at = (await gates.look(d))?.at ?? 0;
    git(d, "checkout", "-q", "-b", "unfinished-login"); const saved = commit(d); said.branch = await see(); git(d, "checkout", "-q", "main"); const merge = git(d, "merge", "unfinished-login"); git(d, "merge", "--abort");
    check("a merge that would only move main to failing code is refused, and the sentence says how to stay on the branch and how to give the merge up", merge.code !== 0 && /stay on that branch until it is finished\..*git merge --abort/.test(merge.err) && !readFileSync(join(d, "a.js"), "utf8").includes("broken"), merge); git(d, "branch", "-q", "empty"); git(d, "checkout", "-q", "empty"); said.nothingNew = await see(); git(d, "checkout", "-q", "main");
    check("the line: never run, passes, still passes after a change of notes, changed since for an edited file, passes again when it is as it was; a file git does not know yet is judged by its content, whatever its time says", J([said.never, said.passes, said.committed, said.docs, said.edited, said.back, said.added, said.untracked, said.swapped]) === J(["on never", "on passes", "on passes", "on passes", "on changed", "on passes", "on changed", "on passes", "on changed"]) && refused.code !== 0 && /has not run on a\.js/.test(refused.err) && took.code === 0, [said, refused, took]);
    check("the line: fails, with the time of the run; main refuses that code, another branch takes it, and the line names the branch while its work is not on main", said.fails === "on fails" && Math.abs(Date.now() - at) < 600_000 && bad.code !== 0 && /failed on a\.js/.test(bad.err) && saved.code === 0 && said.branch === "on fails unfinished-login" && said.nothingNew === "on fails", [said, bad, saved]);
    check("APAD never starts a project's self-test: it ran only when the test asked for it", first === 0 && runs() === 4, [first, runs()]);
    const rec = join(d, ".git", "commit-gate", "results"), good = readFileSync(rec, "utf8"); writeFileSync(rec, "1\tpass\t--output=x\t2026-01-01T00:00:00Z\t1\t0\n"); const odd = await see(); writeFileSync(rec, `1\tpass\t${"0".repeat(40)}\t2026-01-01T00:00:00Z\t1\t0\n`); const gone = await see(); writeFileSync(rec, good);
    check("a damaged record is no run, and one of files git no longer has is an old one", odd === "on never" && gone === "on changed", [odd, gone]);
  }
  { // the projects that were there before
    const a = old("a"), b = old("b"), own = old("own"), husky = old("husky"), plain = join(root, "plain"), mono = old("mono"), part = join(mono, "part"), sub = old("tree"), tree = join(root, "tree2");
    mkdirSync(plain); mkdirSync(part); git(sub, "worktree", "add", "-q", tree); put(own, ".git/hooks/pre-commit", "#!/bin/sh\n# mine\nexit 0\n"); git(husky, "config", "core.hooksPath", ".husky/_");
    const cfg = (p: string) => readFileSync(join(p, ".git", "config"), "utf8"), was = [a, own, husky, mono, sub].map(cfg); listed = [d, a, b, own, husky, plain, part, tree]; await gates.round();
    check("without an answer the older projects stay as they are", J([a, own, husky, mono, sub].map(cfg)) === J(was) && (await gates.look(a))?.state === "none", await gates.look(a));
    answer = "new"; await gates.round(); const left = cfg(a); answer = "yes"; await gates.round();
    const st = await Promise.all([a, b, own, husky, plain, part].map((p) => gates.look(p)));
    check("\"No thanks\" changes nothing; the one yes switches it on in them, and never in one with hooks of its own", left === was[0] && J(st.map((v) => v?.state ?? null)) === J(["on", "on", "own", "own", null, null]) && cfg(own) === was[1] && cfg(husky) === was[2] && cfg(mono) === was[3] && cfg(sub) === was[4] && readFileSync(join(own, ".git", "hooks", "pre-commit"), "utf8").includes("# mine"), st);
    const off = await gates.tell(b, false), v = await gates.look(b); await gates.round(); const still = (await gates.look(b))?.state, free = (put(b, "k.js", KEY), commit(b)), on = await gates.tell(b, true), refused = await gates.tell(own, true);
    check("the switch of one project: off stays off, also after the next look at all of them; on again; with hooks of its own it says why not", off === null && v?.state === "off" && still === "off" && free.code === 0 && on === null && (await gates.look(b))?.state === "on" && /of its own/.test(refused ?? ""), [off, v, still, free, on, refused]);
    const hook = join(a, ".git", "hooks", "pre-commit"), src = readFileSync(join(PB, "bin", "gate")); appendFileSync(hook, "# older\n"); rmSync(join(a, ".git", "hooks", "pre-push")); await gates.refresh(a); const mended = readFileSync(hook).equals(src) && existsSync(join(a, ".git", "hooks", "pre-push")), bCfg = cfg(sub); await gates.refresh(sub);
    check("a session that opens makes an old or damaged copy the playbook's again, and switches nothing on", mended && cfg(sub) === bCfg && !existsSync(join(sub, ".git", "hooks", "pre-push")), mended);
    // another program puts its own hook in place of one of ours later
    const push = join(a, ".git", "hooks", "pre-push"); writeFileSync(push, "#!/bin/sh\n# theirs\nexit 0\n"); appendFileSync(hook, "# older\n"); const pv = await gates.look(a), fresh = readFileSync(hook).equals(src); put(a, "k.js", KEY); const kept = commit(a).code !== 0; rmSync(join(a, "k.js"));
    const poff = await gates.tell(a, false), gone = !existsSync(hook) && readFileSync(push, "utf8").includes("# theirs"); rmSync(push); const back = await gates.tell(a, true);
    check("a hook another program put in place of one of ours: partly on, naming it; the others are still refreshed and refuse; the switch takes away exactly ours", pv?.state === "partly" && pv.fixChecks === CHECKS_FIX && J(pv.missing) === J(["pre-push"]) && fresh && kept && poff === null && gone && back === null && (await gates.look(a))?.state === "on", [pv, fresh, kept, poff, gone, back]);
    { // both checks run: the other program's hook starts ours, as the session of Fix it is told to write it
      const q = old("both"), hub = join(base, "hub.git"), at = (n: string) => join(q, ".git", ...n.split("/")), mark = join(base, "other-ran").replaceAll("\\", "/"), seen = () => { try { return readFileSync(mark, "utf8"); } catch { return ""; } }, hookOf = (body: string) => { writeFileSync(at("hooks/pre-push"), body); chmodSync(at("hooks/pre-push"), 0o755); };
      git(q, "init", "-q", "--bare", hub); git(q, "branch", "-M", "main"); await gates.tell(q, true); git(q, "remote", "add", "o", hub); const OTHER = `cat >>'${mark}'\nexit 0\n`, ASK = `list=$(cat)\nif [ -f "$(git rev-parse --git-common-dir)/commit-gate/pre-push" ]; then printf '%s\\n' "$list" | sh "$(git rev-parse --git-common-dir)/commit-gate/pre-push" "$@" || exit $?; fi\nprintf '%s\\n' "$list" >>'${mark}'\nexit 0\n`;
      hookOf(`#!/bin/sh\n# starts commit-gate/pre-push one day\n${OTHER}`); const apart = await gates.look(q); hookOf(`#!/bin/sh\n${ASK}`); const both = await gates.look(q), copy = existsSync(at("commit-gate/pre-push"));
      put(q, "agent/TOOLS.md", TOOLS); git(q, "checkout", "-qb", "work"); put(q, "a.js", "2\n"); commit(q); const no = git(q, "push", "-q", "o", "HEAD:refs/heads/main"), quiet = seen(); git(q, "selftest"); const yes = git(q, "push", "-q", "o", "HEAD:refs/heads/main"), ran2 = seen();
      appendFileSync(at("commit-gate/pre-push"), "# older\n"); await gates.refresh(q); const current = readFileSync(at("commit-gate/pre-push")).equals(src), theirs = readFileSync(at("hooks/pre-push"), "utf8").includes("$list"); const gone2 = await gates.tell(q, false); put(q, "a.js", "3\n"); commit(q); const free2 = git(q, "push", "-q", "o", "HEAD:refs/heads/main");
      check("another program's hook that starts APAD's check: nothing is missing any more, a push without the self-test is refused, one with it reaches the other program too; the copy it starts is kept current, a comment that only names it does not count, and switched off the other hook goes on alone", apart?.state === "partly" && both?.state === "on" && !both.missing && !both.fixChecks && copy && no.code !== 0 && /self-test/.test(no.err) && !quiet && yes.code === 0 && /refs\/heads\/main/.test(ran2) && current && theirs && gone2 === null && !existsSync(at("commit-gate/pre-push")) && free2.code === 0, [apart, both, copy, no, quiet, yes, ran2, current, theirs, gone2, free2]);
      git(q, "config", "merge.ff", "only"); rmSync(at("hooks/pre-push")); await gates.tell(q, true); const ff = await gates.look(q); check("a merge setting of the user's own is no other program's check: no button", ff?.state === "partly" && J(ff.missing) === J(["fast-forward"]) && !ff.fixChecks, ff); }
    // No in Settings: off wherever APAD put them, also in one made here; a single project's switch still works; a later yes finds them again
    const alone = await gates.tell(b, false); answer = "no"; await gates.round(); const none0 = await Promise.all([d, a, b].map(async (p) => (await gates.look(p))?.state)), ownStill = readFileSync(join(own, ".git", "hooks", "pre-commit"), "utf8").includes("# mine"); await gates.tell(a, true); await gates.round(); const single = (await gates.look(a))?.state; await gates.tell(a, false); await gates.tell(a, true);
    const quiet = join(base, "quiet"); mkdirSync(quiet); const qs = stamp(PB, quiet, true, false, false); await gates.tell(a, false); await gates.tell(a, true); await gates.made(quiet); const was2 = listed; listed = [...listed, quiet]; const states = () => Promise.all([d, a, quiet, b].map(async (p) => (await gates.look(p))?.state)); answer = "new"; await gates.round(); const back1 = await states(); answer = "yes"; await gates.round(); const all1 = await states(); await gates.tell(b, true); listed = was2;
    check("No in Settings switches them off everywhere, also in a project made with APAD; one project's own switch still works; \"In projects made with APAD\" brings those back, also one made meanwhile, and a yes all of them, but not where the user had switched them off", alone === null && J(none0) === J(["none", "none", "off"]) && ownStill && single === "on" && J(back1) === J(["on", "on", "on", "off"]) && J(all1) === J(["on", "on", "on", "off"]), [none0, single, back1, all1]);
    const put1 = old("put"); answer = "yes"; listed = [put1, d]; await gates.round(); const p1 = (await gates.look(put1))?.state; answer = "new"; await gates.round(); const p2 = await Promise.all([put1, d].map(async (p) => (await gates.look(p))?.state)); listed = was2; answer = "yes";
    check("from \"In all my projects\" to \"In projects made with APAD\": it goes from the others alone", p1 === "on" && J(p2) === J(["none", "on"]), [p1, p2]);
    check("while they are off everywhere, a new project gets its .gitignore and no guardrails", qs.ok && !/^gate/m.test(qs.out) && existsSync(join(quiet, ".gitignore")), qs.out);
    if (process.platform !== "win32") { // a drive that keeps no execute permission: a chmod that does nothing, and a script without it
      const pb2 = join(base, "pb2"), shim = join(base, "shim"), was = process.env.PATH; put(pb2, "bin/gate", src.toString()); put(shim, "chmod", "#!/bin/sh\n"); chmodSync(join(shim, "chmod"), 0o755); const stick = old("stick"), g2 = new Gates({ pb: () => pb2, on: () => "new", projects: () => [stick], ending: () => false });
      process.env.PATH = `${shim}:${was}`; const why = await g2.tell(stick, true), sv = await g2.look(stick); process.env.PATH = was; check("where git can run no hook (a drive that keeps no permissions) it says off and why, never on", /this drive cannot/.test(why ?? "") && sv?.state === "off" && /this drive cannot/.test(sv.why ?? "") && (await g2.look(stick))?.state === "on", [why, sv]);
    }
    const side = join(root, "tree3"); git(sub, "worktree", "add", "-q", "-b", "side", side); const ss = stamp(PB, side, true); check("a second working folder keeps its branch and gets no history of its own when the files are stamped into it", ss.ok && !/git init/.test(ss.out) && git(side, "symbolic-ref", "HEAD").out === "refs/heads/side" && !existsSync(join(sub, ".git", "hooks", "pre-commit")), ss.out);
    const moved = join(root, "moved"); renameSync(a, moved); put(moved, "k.js", KEY); check("a project that was moved keeps them", commit(moved).code !== 0 && (await gates.look(moved))?.state === "on"); rmSync(join(moved, "k.js"));
    const mark = join(base, "program-ran").replaceAll("\\", "/"); git(moved, "config", "core.fsmonitor", `echo x >>'${mark}'; false`); git(moved, "config", "alias.apad-gate", `!echo x >>'${mark}'`); const hv = await gates.look(moved); await gates.refresh(moved);
    check("a program that the project's own git settings name does not run, nor an alias of the same name", hv?.state === "on" && !existsSync(mark), hv);
    const none = new Gates({ pb: () => join(base, "no-playbook"), on: () => null, projects: () => [sub], ending: () => false }); await none.round(); check("without the playbook, or with one that has no such script: no line is shown", await none.look(sub) === null);
  }
  { // the server
    const sroot = join(base, "served"), cfg = join(base, "settings.md"), state = join(base, "state"), prog = join(base, "prog.ts"); mkdirSync(sroot); const novel = join(sroot, "novel"), poems = join(sroot, "poems"); for (const p of [novel, poems]) { mkdirSync(p); git(p, "init", "-q"); put(p, "a.js", "1\n"); commit(p); }
    writeFileSync(prog, `${NO_AGENTS}setInterval(() => {}, 1000);\n`); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${sroot}\n- new_projects_root: ${sroot}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${home}\n`);
    srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_PLAYBOOK_DIR: PB, APAD_TEST_GATE_MS: "200", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    const api = async (path: string, body?: unknown) => { const r = await fetch(`${srv!.base}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) }); return { status: r.status, ...await r.json() as any }; };
    const info = () => api("/api/info"), see = async (p: string) => (await api(`/api/gate?path=${encodeURIComponent(p)}`)).gate, asks = (await info()).safety.ask.includes("gate"), before = (await see(novel))?.state, yes = await api("/api/safety", { answer: "yes", parts: ["gate"] }), all = await until(async () => (await see(novel))?.state === "on" && (await see(poems))?.state === "on", 30_000);
    check("the server: the yes, which needs no GitHub, is kept in the settings and does the rest", asks && before === "none" && yes.status === 200 && all && !(await info()).safety.ask.includes("gate") && /- project_gate: yes/.test(readFileSync(cfg, "utf8")), [asks, before, yes, all]);
    const hook = join(novel, ".git", "hooks", "pre-commit"); appendFileSync(hook, "# older\n"); const s = await api("/api/sessions", { path: novel }), made = await api("/api/projects", { name: "fresh", root: sroot });
    check("a session that opens brings the copy up to date; a project made here has it at once", s.status === 201 && made.status === 201 && await until(() => !readFileSync(hook, "utf8").includes("# older"), 30_000) && (await see(join(sroot, "fresh")))?.state === "on", [s.status, made]);
    { // a self-test that failed, from the press to the end of the session's turn
      put(poems, "agent/TOOLS.md", TOOLS); put(poems, "a.js", "broken\n"); git(poems, "selftest"); const v = await see(poems), p = await api("/api/fix", { kind: TEST_FIX, project: poems }), again = await api("/api/fix", { kind: TEST_FIX, project: poems }), id = p.session?.id; let last: any = null;
      const ev = new WebSocket(`${srv!.base.replace("http", "ws")}/ws/events?token=${srv!.token}`); ev.onmessage = (m) => { const x = JSON.parse(String(m.data)); if (x.type === "gate" && x.path === poems) last = x.gate; }; await until(() => ev.readyState === WebSocket.OPEN);
      put(poems, "a.js", "1\n"); git(poems, "selftest"); writeFileSync(join(state, "usage", `${id}.done`), `${Date.now()}\n`); const gone = await until(() => !!last), now = last; await api(`/api/sessions/${id}/kill`, {}); await until(async () => !(await api("/api/sessions")).sessions.some((s: any) => s.id === id && s.running)); last = null; const end = await api("/api/fix", { kind: TEST_FIX, project: poems }), redrawn = await until(() => !!last); ev.close();
      check("a failed self-test carries what a press solves; a second press shows the same session; the test passes, and at the turn's end the open pages are told, without a press; one more press says solved, and has the line drawn anew", redrawn && v?.fix === TEST_FIX && p.status === 201 && p.session.label === "Fix: self-test fails" && again.status === 200 && again.session.id === id && gone && now?.test === "passes" && !now.fix && end.status === 409 && end.solved === true, [v, p, again, now, end]);
      rmSync(join(poems, "agent"), { recursive: true }); rmSync(join(poems, ".git", "commit-gate", "results"));
    }
    { // another program's check, from the press to the end of the session's turn
      const theirs = join(poems, ".git", "hooks", "pre-push"), src = readFileSync(theirs); writeFileSync(theirs, "#!/bin/sh\nexit 0\n"); const v = await see(poems), other = await api("/api/fix", { kind: TEST_FIX, project: poems }), p = await api("/api/fix", { kind: CHECKS_FIX, project: poems }), id = p.session?.id; let last: any = null;
      const ev = new WebSocket(`${srv!.base.replace("http", "ws")}/ws/events?token=${srv!.token}`); ev.onmessage = (m) => { const x = JSON.parse(String(m.data)); if (x.type === "gate" && x.path === poems) last = x.gate; }; await until(() => ev.readyState === WebSocket.OPEN);
      writeFileSync(theirs, src); writeFileSync(join(state, "usage", `${id}.done`), `${Date.now()}\n`); await until(() => !!last); await api(`/api/sessions/${id}/kill`, {}); await until(async () => !(await api("/api/sessions")).sessions.some((s: any) => s.id === id && s.running)); const end = await api("/api/fix", { kind: CHECKS_FIX, project: poems }); ev.close();
      check("the server: another program's check carries what a press solves, a kind of its own beside the self-test's; put right, the open pages are told at the turn's end, and a press says solved", v?.state === "partly" && v.fixChecks === CHECKS_FIX && !v.fix && other.solved === true && p.status === 201 && p.session.label === "Fix: safety checks work in part" && last?.state === "on" && !last.fixChecks && end.status === 409 && end.solved === true, [v, other, p, last, end]); }
    put(novel, "agent/TOOLS.md", TOOLS); put(novel, "a.js", "broken\n"); git(novel, "selftest"); const row = (await api("/api/projects")).projects.map((p: any) => [p.name, p.git?.fails ?? false]), fails = (await see(novel))?.test, off = await api("/api/gate", { path: novel, on: false }), after = (await api("/api/projects")).projects.find((p: any) => p.name === "novel").git.fails ?? false;
    check("a failed self-test marks that project in the list alone; switched off, the mark is gone", J(row) === J([["fresh", false], ["novel", true], ["poems", false]]) && fails === "fails" && off.gate?.state === "off" && after === false, [row, fails, off, after]);
    const r = [await api("/api/gate", { path: home, on: true }), await api("/api/gate", { path: novel, on: "yes" }), await api("/api/safety", { answer: "yes", parts: ["gates"] }), await api(`/api/gate?path=${encodeURIComponent(home)}`)]; check("a folder that is no project, and an unknown request: refused", J(r.map((x) => x.status)) === J([403, 400, 400, 403]), r);
    await api("/api/settings", { key: "project_gate", values: [] }); const thanks = await api("/api/safety", { answer: "no", parts: ["gate"] }), kept = (await see(join(sroot, "fresh")))?.state, set = await api("/api/settings", { key: "project_gate", values: ["no"] }), offAll = await until(async () => (await see(poems))?.state === "none" && (await see(join(sroot, "fresh")))?.state === "none", 30_000), bare = await api("/api/projects", { name: "bare", root: sroot });
    check("the server: \"No thanks\" leaves those made with APAD as they are; No in Settings switches it off everywhere and new projects start without", /- project_gate: no/.test(readFileSync(cfg, "utf8")) && thanks.status === 200 && kept === "on" && set.status === 200 && offAll && bare.status === 201 && (await see(join(sroot, "bare")))?.state === "none", [thanks, kept, set.status, offAll, bare.status]);
    await api("/api/settings", { key: "project_gate", values: ["new"] }); const names = ["fresh", "bare"], again = await until(async () => (await Promise.all(names.map((n) => see(join(sroot, n))))).every((v) => v?.state === "on"), 30_000); check("the server: from No to \"In projects made with APAD\" those have them again, also one made meanwhile; an older project does not", again && (await see(poems))?.state === "none", [again, await see(poems)]);
  }
} catch (e) { check("ran to the end", false, String((e as Error).stack ?? e)); }
finally { if (srv) { srv.proc.kill("SIGTERM"); await srv.proc.exited; } rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
const bad = results.filter((x) => !x).length;
console.log(`project-gate: ${bad ? "FAIL" : "OK"} — ${results.length - bad}/${results.length}`);
process.exit(bad ? 1 : 0);
