// bun tools/reports-dev-test.ts [-v] — SPEC D123 (g, h): the development side of problem reports and the fix reaching
// the reporter, headless, against the local stand-in GitHub only (tools/github-standin.ts; APAD_NO_FETCH is set).
// Selftest phase `reports-dev`, both systems. One line per check.
//  cli:      `./apad reports` (tools/reports-cli.ts) list / show / label / close / comment, run as the developer runs it: unknown
//            arguments refused before any request; hostile issue text never printed; writes refused without a sign-in
//            or without write access; close only with a commit on origin; the token only in the Authorization header.
//  explain:  what show says beside a report without an error, by the table of flows (tools/report-explain.ts).
//  release:  the release tool's lines (tools/reports-dev.ts): fixed reports whose fix is in the release, suppressed
//            ones since the last release, "Released in <tag>" and the released label, the pre-release path (Q9).
//  install:  the update check reads the machine lines of the newest release's notes (server/release.ts); What is new
//            never shows them.
import "./help";
import { numbered } from "../server/report-schema";
import { checker, testGit } from "./suite";
import { CAP_MS, until } from "./wait";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { tagAfter, githubStandIn } from "./github-standin";
import { freshVocab } from "./report-fixture";
import { build, parseVocab, type Input, type Seen } from "../server/report-schema";
import { places } from "../server/faults";
import { FLOWS } from "../server/flows";
import { NOT_YET } from "./flow-names";
import { explain, markedBy } from "./report-explain";
import { APAD_DIR, MANIFEST_NAME, programFiles } from "../server/layout";
import { check as releaseCheck, plain, reportLines } from "../server/release";
import { compose } from "./release-notes";
import { quietNetSelf } from "../server/os";
import { startTestServer } from "./test-server";
await quietNetSelf(); // D109

const results: boolean[] = [];
const check = checker("reports-dev", results);

process.env.APAD_TEST = "1"; process.env.APAD_NO_FETCH = "1";
const gh = githubStandIn(); process.env.APAD_TEST_GITHUB_API = gh.url;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-reports-dev-test-")));
const REPO = "test-owner/apad-test", PBREPO = "test-owner/playbook-test", TOKEN = "fake-dev-token-0123456789abcdef0123";
const fresh = await freshVocab(APAD_DIR), V = fresh.vocab, vocabFile = join(base, "vocab.txt"); writeFileSync(vocabFile, fresh.text);
const PL = places(APAD_DIR, join(APAD_DIR, "agentic-pipeline-playbook"));
process.env.APAD_TEST_REPORT_REPOS = `${REPO},${PBREPO}`; process.env.APAD_TEST_REPORT_VOCAB = vocabFile; process.env.APAD_TEST_GH = "none";
delete process.env.GH_TOKEN; delete process.env.GITHUB_TOKEN;

// a git folder with an origin: one commit pushed, one not
const git = (dir: string, ...a: string[]) => testGit(["-C", dir, "-c", "user.name=t", "-c", "user.email=t@invalid", "-c", "commit.gpgsign=false", ...a]).out;
const bare = join(base, "origin.git"), work = join(base, "work"); mkdirSync(work, { recursive: true });
Bun.spawnSync(["git", "init", "-q", "--bare", bare]); git(work, "init", "-q"); git(work, "remote", "add", "origin", bare);
git(work, "commit", "-q", "--allow-empty", "-m", "a"); const C0 = git(work, "rev-parse", "HEAD");
git(work, "commit", "-q", "--allow-empty", "-m", "fix"); const FIX = git(work, "rev-parse", "HEAD");
git(work, "push", "-q", "origin", "HEAD:refs/heads/main"); git(work, "fetch", "-q", "origin");
git(work, "commit", "-q", "--allow-empty", "-m", "later"); const LOCAL = git(work, "rev-parse", "HEAD");
process.env.APAD_TEST_REPORT_GIT = work;

/** a valid report of its own signature (k picks the message) */
const ERR = ["TypeError", "RangeError", "SyntaxError", "ReferenceError"];
function report(k: number, o: Partial<Input> = {}) {
  const inp: Input = { component: "apad", kind: "exception", version: "v2026.12.01-aaaaaaa", prerelease: false, os: "linux", arch: "x64", bun: "1.2.3", claudeCode: "2.1.325",
    errorClass: ERR[k % 4], frames: [`${join(APAD_DIR, "server", "main.ts")}:api`], message: "x is not a function", count: 3, sessions: 2, firstSeenDays: 1, ...o };
  return build(inp, V, PL);
}
const plus = (sig: string, version: string, os: string) => `<!-- apad-report-plus v1 sig=${sig} -->\n| field | value |\n|---|---|\n| version | ${version} |\n| prerelease | no |\n| os | ${os} |\n| arch | x64 |\n| count | 2-5 |\n`;
/** the CLI as the developer runs it (asynchronously: a blocking spawn would stall the stand-in in this process) */
async function cli(args: string[], env: Record<string, string> = {}) {
  const p = Bun.spawn([process.execPath, join(APAD_DIR, "tools", "reports-cli.ts"), ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } as any, windowsHide: true } as any);
  const kill = setTimeout(() => p.kill(), CAP_MS);
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); clearTimeout(kill);
  return { code: p.exitCode, out: out + err };
}
const writes = (from: number) => gh.seen.slice(from).filter((s) => s.host === "api" && s.method !== "GET");
const tokenElsewhere = () => gh.seen.some((s) => (s.path + (s.search ?? "") + (s.body ?? "")).includes(TOKEN)) || gh.seen.some((s) => s.auth !== null && s.auth !== `Bearer ${TOKEN}`);
const W = { GH_TOKEN: TOKEN };
const procs: { kill: (s?: any) => void; exitCode: number | null }[] = [];

try {
  const HOSTILE = "$(touch PWNED)`id`${{ secrets.X }}";
  const r1 = report(0), r2 = report(1), r3 = report(2), r4 = report(3, { os: "windows" });
  const i1 = gh.issue(REPO, r1.title, r1.body, { labels: ["apad-report", "needs-triage", "kind:exception", "os:linux", "<b>x</b>"], user: "alice",
    comments: [{ body: plus(r1.sig, "v2026.12.05-bbbbbbb", "windows"), author_association: "NONE", html_url: "c1", login: "bob" }, { body: `HUMAN-COMMENT-TEXT ${HOSTILE}`, author_association: "NONE", html_url: "c2", login: "carol" }] });
  const i2 = gh.issue(REPO, r2.title, r2.body, { labels: ["apad-report", "needs-triage"], user: "dave" });
  const i3 = gh.issue(REPO, `[report] ${HOSTILE}`, `<!-- apad-report v1 -->\n${HOSTILE}\n`, { labels: ["apad-report"], user: "eve" });
  const i4 = gh.issue(REPO, r3.title, r3.body, { state: "closed", labels: ["apad-report", "released", "regression", "needs-triage"], user: "frank" });
  const p1 = gh.issue(PBREPO, r4.title, r4.body, { labels: ["apad-report", "confirmed"], user: "gina" });
  for (let k = 0; k < 9; k++) gh.issue(PBREPO, r4.title, r4.body, { labels: ["apad-report"], user: "gina" });

  { // usage: every argument known before any request
    const at = gh.seen.length;
    const u = [await cli([]), await cli(["lst"]), await cli(["close", "1", "--comit", FIX]), await cli(["close", "1", "--commit"]), await cli(["show"]), await cli(["list", "extra"])];
    check("usage: no command, an unknown command, an unknown option, an option without its value, a missing or extra argument → exit 2 with the usage line, nothing asked of GitHub",
      u.every((x) => x.code === 2 && /usage: \.\/apad reports/.test(x.out)) && gh.seen.length === at, JSON.stringify(u.map((x) => [x.code, x.out.slice(0, 120)])));
  }
  { // list
    const at = gh.seen.length, l = await cli(["list"]), lines = l.out.trim().split("\n");
    const first = lines[1] ?? "";
    check("list: open reports of both repositories and the closed one carrying regression, the most reported first (#1: 2 reporters, newest version, both systems), at most 10 then \"and N more\"; a hostile report is named not valid with none of its text; label names outside the label grammar left out; read-only without a sign-in",
      l.code === 0 && /^reports: 13 open \(apad-test 3, playbook-test 10\), 1 carrying regression$/.test(lines[0]) && first.startsWith(`#${i1.number} apad-test [needs-triage] ${r1.sig} apad exception — reporters 2, newest v2026.12.05-bbbbbbb, systems linux, windows`)
        && lines.length === 12 && lines[11] === "and 4 more" && !l.out.includes("PWNED") && !l.out.includes("secrets.X") && !l.out.includes("<b>") && !l.out.includes("HUMAN-COMMENT") && writes(at).length === 0 && gh.seen.slice(at).every((s) => s.auth === null),
      l.out);
    const sh = await cli(["show", String(i1.number)]), bad = await cli(["show", `apad#${i3.number}`]), none = await cli(["show", "apad#999"]), pb = await cli(["show", `playbook#${p1.number}`]);
    check("show: the validated fields only (signature, component, kind, version, frames, message…), reporters and systems, comments counted and never printed; a hostile issue → exit 1, not a valid report, nothing of its text; a missing issue and the playbook's repository by name",
      sh.code === 0 && sh.out.includes(`signature: ${r1.sig}`) && sh.out.includes("frames: server/main.ts:api") && sh.out.includes("reporters: 2") && sh.out.includes("comments: 2 (1 report records counted") && !sh.out.includes("HUMAN-COMMENT") && !sh.out.includes("PWNED")
        && bad.code === 1 && /not a valid report/.test(bad.out) && !bad.out.includes("PWNED") && !bad.out.includes("touch") && none.code === 1 && /has no issue #999/.test(none.out) && pb.code === 0 && pb.out.includes(`signature: ${r4.sig}`) && pb.out.includes("os: windows"),
      JSON.stringify({ sh: sh.out, bad: bad.out, none: none.out, pb: pb.code }));
  }
  { // show explains a report without an error by the table of flows
    const seen = (kind: string, x: Seen, o: Partial<Input> = {}) => report(0, { kind, errorClass: undefined, frames: [], message: undefined, version: "dev", seen: x, ...o }), g = (step: string, times = 1, flow = "git-check") => ({ flow, step, times });
    const round = Array.from({ length: 12 }, (_, k) => g(k % 2 ? "look" : "tell")), told = async (kind: string, x: Seen) => { const r = seen(kind, x), i = gh.issue(PBREPO, r.title, r.body, { labels: [] }), s = await cli(["show", `playbook#${i.number}`]), at = s.out.indexOf("what the table says"); return at > 0 && s.code === 0 ? s.out.slice(at) : `none: ${s.out}`; };
    const loop = await told("stall", { sign: "loop-in-step", flow: "git-check", steps: [g("look"), g("compare")], lasted: 700_000, processor: 99, slept: true });
    check("show, an endless loop: the flow with its purpose and file, the steps it should take and those it took, and to look first at the code of the step it stood in; that the computer slept before",
      loop.includes("git-check: Sees whether a project is up to date with its git server (server/gitcheck.ts)") && loop.includes("expected: look > fetch > compare > tell, begun at most 200 times") && loop.includes("seen: look > compare; not among the last steps: fetch, tell") && /endless loop inside the step compare, for 10 to 60 minutes/.test(loop) && loop.includes('look first: server/gitcheck.ts, what runs from step("compare") to step("tell")') && /slept in the hour before/.test(loop), loop);
    const rep = await told("repeat", { sign: "repeat", flow: "git-check", steps: round, lasted: 300_000 });
    check("show, a flow that repeats: how often it may begin, the round it goes, who may begin it, and the steps it leaves out", rep.includes("seen: look > tell, again and again; not among the last steps: fetch, compare") && /more than 200 times in 10 minutes, nothing came of any/.test(rep) && /look first: who begins it: .*its own end that begins it again\)\. Then why nothing comes of it: it goes from look to tell without fetch and compare, so what look meets stops it/.test(rep), rep);
    const wait = await told("wait", { sign: "waiting", flow: "git-check", steps: [g("look"), g("fetch"), g("received", 3, "request")], wait: { name: "git", state: "far-over" }, child: { name: "git", state: "gone" }, lasted: 4e6 });
    check("show, a wait without end: what was waited for, its limit against the time seen, what became of the program, the step it stood at though other flows went on, and who marks such a wait",
      /wait: git: limit 120 s .*more than 1200 s, for more than an hour, so the limit itself did not work/.test(wait) && /its program: git had ended already: APAD missed its end/.test(wait) && wait.includes("stood at the step fetch") && wait.includes('what runs from step("fetch") to step("compare")') && /look first: the one who marks this wait: run\(\) of server\/os\.ts.* Then server\/gitcheck\.ts/.test(wait), wait);
    const lone = await told("wait", { sign: "waiting", steps: [g("look")], open: ["git-check"], wait: { name: "git", state: "over" }, child: { name: "git", state: "idle" } }), lost = await told("stall", { sign: "loop-in-step", steps: [g("look")], open: ["notes-round"] });
    check("show, a wait or a loop that no flow is named with: the flows that were open or seen last, with their places", lone.includes('git-check at look (server/gitcheck.ts, what runs from flow("git-check") to step("fetch"))') && /still ran and did nothing/.test(lone) && lost.includes("git-check at look (server/gitcheck.ts), notes-round (server/notes-portal.ts)"), lone + lost);
    const user = await told("user-report", { part: "notes", what: "stuck" }), err = await cli(["show", String(i1.number)]), first = (t: string) => /look first: \S/.test(t);
    const rest: [string, Seen, Partial<Input>?][] = [["stall", { sign: "loop-over-steps", flow: "notes-round", steps: [g("open", 9, "notes-round"), g("sync", 9, "notes-round")] }], ["stall", { sign: "loop-over-steps" }], ["stall", { sign: "loop-in-step" }], ["stall", { sign: "busy" }, { frames: [`${join(APAD_DIR, "server", "main.ts")}:api`] }], ["wait", { sign: "waiting", wait: { name: "file-lock", state: "over" } }], ["repeat", { sign: "repeat", flow: "git-check" }], ["user-report", { part: "notes", what: "stuck", flow: "notes-round" }], ["user-report", { part: "other", what: "slow" }]];
    const lines = rest.map(([k, x, o]) => explain(seen(k, x, o).fields, FLOWS, "x").join("\n"));
    check("every other sign says where to look first, also with nothing but the sign known; a report with an error says nothing of flows", first(user) && user.includes("It hangs: nothing happens any more; part: Private notes") && lines.every(first) && lines.every((t) => !/undefined|null|NaN/.test(t)) && lines[0].includes('the loop around step("open") and step("sync")') && lines[3].includes("look first: server/main.ts:api") && !err.out.includes("what the table says"), lines.join("\n"));
    const code = readdirSync(join(APAD_DIR, "server")).filter((n) => n.endsWith(".ts")).map((n) => readFileSync(join(APAD_DIR, "server", n), "utf8")).join("\n"), lost2 = [...FLOWS.waits.values()].filter((w) => w.limit && !NOT_YET.waits.includes(w.name)).filter((w) => { const m = markedBy(w.name), file = m.match(/server\/[a-z-]+\.ts/)?.[0]; return m.startsWith("a call of") || (file && !existsSync(join(APAD_DIR, file))) || !code.includes(`"${w.name}"`); });
    check("each wait that is marked and has a limit names the place that marks it", !lost2.length, JSON.stringify(lost2));
    // the table of the release a report comes from, not today's
    const older = parseVocab(fresh.text.replace("look fetch compare tell | 200 |", "look compare tell | 60 |")), r = seen("repeat", { sign: "repeat", flow: "git-check", steps: [g("look", 9)] }, { version: "v2026.12.01-aaaaaaa" }), vs = (old: boolean) => (v: string | null) => (old && v === "v2026.12.01-aaaaaaa" ? [V, older] : [V]);
    const D = await import("./reports-dev"), t = D.tableOf(r.body, r.fields.version, vs(true)), today = D.tableOf(r.body, r.fields.version, vs(false));
    check("a report is explained by the table of the release it comes from; where that is not here, it says that it is today's", explain(r.fields, t.flows, t.from).join().includes("the table of v2026.12.01-aaaaaaa") && t.flows.flows.get("git-check")!.most === 60 && today.flows.flows.get("git-check")!.most === 200 && /that of v2026\.12\.01-aaaaaaa is not here/.test(today.from), JSON.stringify([t.from, today.from]));
  }
  { // close: refusals, then the real thing
    const at = gh.seen.length;
    const noSign = await cli(["close", String(i2.number), "--commit", FIX]);
    gh.repo("test-owner", "apad-test", { private: false, permissions: { push: false } });
    const noWrite = await cli(["close", String(i2.number), "--commit", FIX], W);
    gh.repo("test-owner", "apad-test", { private: false, permissions: { push: true } }); gh.repo("test-owner", "playbook-test", { private: false, permissions: { push: true } });
    const local = await cli(["close", String(i2.number), "--commit", LOCAL], W), notC = await cli(["close", String(i2.number), "--commit", "deadbeefdeadbeef"], W), invalid = await cli(["close", String(i3.number), "--commit", FIX], W);
    check("close is refused with one plain sentence and nothing written: no sign-in, a sign-in without write access, a commit not on origin yet, not a commit, an issue that is not a valid report",
      [noSign, noWrite, local, notC, invalid].every((x) => x.code === 1 && /^reports: ERROR — /m.test(x.out)) && /needs a GitHub sign-in/.test(noSign.out) && /no write access/.test(noWrite.out) && /not on origin yet/.test(local.out) && /not a commit/.test(notC.out) && /not a valid report/.test(invalid.out) && writes(at).length === 0,
      JSON.stringify([noSign, noWrite, local, notC, invalid].map((x) => x.out.trim())));
    gh.setCommenter("test-owner", "OWNER");
    const at2 = gh.seen.length, c = await cli(["close", String(i1.number), "--commit", FIX.slice(0, 10)], W), c2 = await cli(["close", String(i1.number), "--commit", FIX], W);
    const fixedC = i1.comments.filter((x) => x.body.startsWith("<!-- apad-fixed v1 "));
    check("close <n> --commit <sha>: one fixed comment naming the report's signature and the full commit (\"Fixed by <sha>.\"), labelled fixed-unreleased (needs-triage removed), closed as completed; a second run writes nothing new; the token only in the Authorization header",
      c.code === 0 && c2.code === 0 && fixedC.length === 1 && fixedC[0].body === `<!-- apad-fixed v1 sig=${r1.sig} commit=${FIX} -->\nFixed by ${FIX}.\n` && i1.labels.includes("fixed-unreleased") && !i1.labels.includes("needs-triage") && i1.state === "closed" && i1.state_reason === "completed"
        && writes(at2).length === 4 && !tokenElsewhere(),
      JSON.stringify({ c: c.out, c2: c2.out, labels: i1.labels, state: i1.state, writes: writes(at2).map((s) => `${s.method} ${s.path}`) }));
  }
  { // label
    const at = gh.seen.length;
    const r = [await cli(["label", String(i2.number), "wontfix"], W), await cli(["label", String(i2.number), "not-apad"], W), await cli(["label", String(i2.number), "not-apad", "--reason", "see https://x.example"], W), await cli(["label", String(i2.number), "confirmed", "--close"], W)];
    const refusedWrites = writes(at).length;
    gh.fail("POST", new RegExp(`/issues/${i2.number}/labels$`), 500, { message: "Server Error" }); // the first run stops after its comment
    const half = await cli(["label", String(i2.number), "not-apad", "--reason", "the disk of that computer was full"], W);
    const na = await cli(["label", String(i2.number), "not-apad", "--reason", "the disk of that computer was full"], W);
    const reasons = i2.comments.filter((x) => x.body.startsWith("Not APAD's problem:")).length;
    check("label: an unknown state, not-apad without a reason, a reason with a link, --close with confirmed → refused, nothing written; not-apad --reason → the one reason line, labelled not-apad (needs-triage removed), closed as not planned; a run that failed after its comment, run again, posts no second comment",
      r.every((x) => x.code === 1) && refusedWrites === 0 && half.code === 1 && reasons === 1 && na.code === 0 && i2.comments.some((x) => x.body === "Not APAD's problem: the disk of that computer was full\n") && i2.labels.includes("not-apad") && !i2.labels.includes("needs-triage") && i2.state === "closed" && i2.state_reason === "not_planned",
      JSON.stringify({ r: r.map((x) => x.out.trim()), na: na.out, labels: i2.labels, w: refusedWrites, half: half.out, reasons }));
  }
  { // label withdrawn: a closing label with no effect downstream (a test report, or one taken down)
    const r7 = report(2, { message: "cannot withdraw" });
    const i7 = gh.issue(REPO, r7.title, r7.body, { labels: ["apad-report", "needs-triage", "confirmed", "cannot-reproduce"], user: "hal" });
    const bad = [await cli(["label", String(i7.number), "withdrawn", "--close"], W), await cli(["label", String(i7.number), "withdrawn", "--reason", "see https://x.example"], W)];
    gh.fail("POST", new RegExp(`/issues/${i7.number}/labels$`), 500, { message: "Server Error" }); // the first run stops after its comment
    const half = await cli(["label", String(i7.number), "withdrawn", "--reason", "a test report"], W);
    const wd = await cli(["label", String(i7.number), "withdrawn", "--reason", "a test report"], W), at = gh.seen.length, again = await cli(["label", String(i7.number), "withdrawn", "--reason", "a test report"], W);
    const said = i7.comments.filter((x) => x.body.startsWith("Withdrawn by the maintainers:"));
    check("label <n> withdrawn [--reason]: --close or a reason with a link refused; one fixed line (with the reason), labelled withdrawn, every other state label removed last, closed as not planned; a run that failed after its comment posts no second one; a rerun writes nothing",
      bad.every((x) => x.code === 1) && half.code === 1 && wd.code === 0 && again.code === 0 && writes(at).length === 0 && said.length === 1
        && said[0].body === "Withdrawn by the maintainers: this says nothing about the problem, and installs that see it again report it afresh. Reason: a test report\n"
        && i7.labels.includes("withdrawn") && !["needs-triage", "confirmed", "cannot-reproduce"].some((l) => i7.labels.includes(l)) && i7.state === "closed" && i7.state_reason === "not_planned",
      JSON.stringify({ bad: bad.map((x) => x.out.trim()), half: half.out, wd: wd.out, labels: i7.labels, said: said.length }));
    // labels that would otherwise make it a fix or a suppression (set by hand later): the release lines below never name it
    i7.labels.push("not-apad", "fixed-unreleased"); i7.comments.push({ body: `<!-- apad-fixed v1 sig=${r7.sig} commit=${FIX} -->\nFixed by ${FIX}.\n`, author_association: "OWNER", html_url: "w" } as any);
  }
  const D = await import("./reports-dev");
  { // the maintainer's own words on an issue
    const human = gh.issue(REPO, `It hangs ${HOSTILE}`, `HUMAN-BODY ${HOSTILE}`, { user: "ivy" }), n = String(human.number), file = join(base, "answer.md"), put = (t: string | Uint8Array) => { writeFileSync(file, t); return file; }, said = "# Thank you\n\nIt is fixed in the next release.\n";
    const at = gh.seen.length, u = [await cli(["comment", n, "--text-file"], W), await cli(["comment", n, "--text", "x"], W), await cli(["comment", n, "--text-file", put(said), "--yess"], W), await cli(["comment", n, "--text-file", file, "--yes"], W), await cli(["comment"], W)], asked = gh.seen.length - at;
    const looked = await cli(["comment", n, "--text-file", put(said)], W), none = writes(at).length;
    check("comment: without --yes the whole text, where it would go and that anyone can read it are shown, and nothing is posted; nothing of the issue's own words; an unknown or incomplete argument asks GitHub nothing",
      u.every((x) => x.code === 2) && asked === 0 && looked.code === 1 && none === 0 && looked.out.includes(said) && looked.out.includes(`${REPO}#${n} (open), as a comment that anyone can read`) && /not posted\. To post exactly this, run it again with --yes [0-9a-f]{8}$/m.test(looked.out) && !/PWNED|HUMAN-BODY|It hangs/.test(looked.out), looked.out);
    const wrong: [string, string | Uint8Array, RegExp][] = [["empty", " \n", /is empty/], ["long", "a".repeat(60_001), /longer than/], ["not text", new Uint8Array([0xff, 0xfe, 65, 0]), /not UTF-8/], ["a hidden sign", "fine\nseen\u200bhidden", /line 2 holds a sign that cannot be seen \(U\+200B\)/], ["a screen's own signs", "a\u001b[2Kb", /U\+001B/], ["a line written over", "bad\rgood", /U\+000D/],
      ["a secret", `see ghp_${"a1B2".repeat(9)}`, /leak check/], ["a session's address", `https://claude.ai/code/session_${"0aB1".repeat(6)}`, /leak check/], ["the mark of a fix", `ok\n<!-- apad-fixed v1 sig=${r1.sig} commit=${FIX} -->`, /line 2 is one that APAD's own programs read/], ["the release's line", "Released in v2026.12.20-1234567", /own programs read/], ["the line of a taken down report", "Withdrawn by the maintainers: x", /own programs read/]];
    const at2 = gh.seen.length, w: string[] = []; for (const [what, t, re] of wrong) { const r = await cli(["comment", n, "--text-file", put(t), "--yes", "00000000"], W); if (r.code !== 1 || !re.test(r.out) || r.out.includes("a1B2")) w.push(`${what}: ${r.out}`); }
    const gone = await cli(["comment", n, "--text-file", join(base, "nosuch.md"), "--yes", "00000000"], W);
    check("comment: refused with --yes too, before GitHub is asked: a text that is empty, too long, not UTF-8 or not there, one with a sign that cannot be seen, one that fails the leak check, and one with a line that APAD's programs read as their own mark", !w.length && gone.code === 1 && /cannot be read \(ENOENT\)/.test(gone.out) && gh.seen.length === at2, w.join("\n") + gone.out);
    put(said); const code = looked.out.match(/--yes ([0-9a-f]{8})/)?.[1] ?? ""; const no = [await cli(["comment", n, "--text-file", file, "--yes", code])]; gh.repo("test-owner", "apad-test", { private: false, permissions: { push: false } }); no.push(await cli(["comment", n, "--text-file", file, "--yes", code], W)); gh.repo("test-owner", "apad-test", { private: false, permissions: { push: true } });
    const inst = join(base, "not-a-checkout"); for (const f of programFiles(APAD_DIR, "install")) { mkdirSync(dirname(join(inst, f)), { recursive: true }); cpSync(join(APAD_DIR, f), join(inst, f)); }
    const from = Bun.spawn([process.execPath, join(inst, "tools", "reports-cli.ts"), "comment", n, "--text-file", file, "--yes", code], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...W } as any, windowsHide: true } as any), fromOut = await new Response(from.stdout).text(); await from.exited; rmSync(inst, { recursive: true, force: true });
    check("comment: refused without a sign-in, without write access to the repository, and by an installed APAD, whoever is signed in", /needs a GitHub sign-in/.test(no[0].out) && /no write access/.test(no[1].out) && no.every((x) => x.code === 1) && from.exitCode === 1 && /only a development checkout of APAD answers issues/.test(fromOut) && !human.comments.length, JSON.stringify([no, fromOut]));
    gh.setCommenter("test-owner", "OWNER"); const other = String(gh.issue(REPO, "Another", "x", { user: "ivy" }).number), at3 = gh.seen.length, stale = [await cli(["comment", n, "--text-file", put(said + "More.\n"), "--yes", code], W), await cli(["comment", other, "--text-file", put(said), "--yes", code], W)], kept = writes(at3).length;
    check("comment: a yes to one text posts no changed text, and nothing on another issue; the text is shown again with its own code", stale.every((x) => x.code === 1 && /not the text or the issue that the yes was given to\. To post exactly this, run it again with --yes [0-9a-f]{8}/.test(x.out) && !x.out.includes(`--yes ${code}`)) && kept === 0 && !human.comments.length, JSON.stringify(stale));
    const did = await cli(["comment", `apad#${n}`, "--text-file", file, "--yes", code], W), twice = await cli(["comment", n, "--text-file", file, "--yes", code], W);
    check("comment --yes: exactly the text that was shown is posted, once; run again it says that it is there already", did.code === 0 && did.out.includes(said) && twice.code === 0 && /has this comment already; nothing posted/.test(twice.out) && human.comments.length === 1 && human.comments[0].body === said && human.state === "open" && !tokenElsewhere(), JSON.stringify([did, twice, human.comments]));
  }
  { // the release's lines
    const a = { token: TOKEN, from: "settings" as const };
    // a report whose fixed comment is not a maintainer's, and one whose fix is not in the release
    const r5 = report(0, { message: "cannot read" }), r6 = report(1, { message: "cannot read" });
    gh.setCommenter("stranger", "NONE");
    const i5 = gh.issue(REPO, r5.title, r5.body, { state: "closed", labels: ["apad-report", "fixed-unreleased"], comments: [{ body: `<!-- apad-fixed v1 sig=${r5.sig} commit=${FIX} -->\nFixed by ${FIX}.\n`, author_association: "NONE", html_url: "x" }] });
    const i6 = gh.issue(REPO, r6.title, r6.body, { state: "closed", labels: ["apad-report", "fixed-unreleased"], comments: [{ body: `<!-- apad-fixed v1 sig=${r6.sig} commit=${LOCAL} -->\nFixed by ${LOCAL}.\n`, author_association: "OWNER", html_url: "x" }] });
    const old = await D.fixedForRelease(C0, false, a), now = await D.fixedForRelease(FIX, false, a), sup = await D.suppressedSince("", a), supLater = await D.suppressedSince("2999-01-01T00:00:00Z", a);
    const fixes = now.ok ? now.v.fixed.map((f) => f.sig) : [], lines = D.machineLines(now.ok ? now.v.fixed : [], sup.ok ? sup.v : []);
    const notes = compose({ tag: "v2026.12.20-1234567", notes: "APAD gets better.\n\n### After updating\nNothing to do.", machine: lines }), back = reportLines(notes, "v2026.12.20-1234567");
    check("release lines: a fixed-unreleased report whose maintainer's fixed comment names a commit in the release is listed (one released before its fix is not); a fixed comment by another account, or a fix not in the release, leaves the report out and says why; not-apad reports closed since the last release are suppressed (none closed after a later date); a withdrawn report (also labelled not-apad and fixed-unreleased, with a fixed comment) is neither; the lines sit below the page-only marker and read back exactly; What is new never shows them",
      old.ok && old.v.fixed.length === 0 && now.ok && fixes.join() === r1.sig && now.v.skipped.some((x) => x.startsWith(`apad-test#${i5.number}: no fixed comment`)) && now.v.skipped.some((x) => x.startsWith(`apad-test#${i6.number}: its fix`))
        && sup.ok && sup.v.join() === r2.sig && supLater.ok && supLater.v.length === 0 && lines[0] === `Fixes reports: ${r1.sig}` && lines[1] === `Suppressed reports: ${r2.sig}`
        && notes.indexOf("Fixes reports:") > notes.indexOf("<!-- apad:page-only -->") && JSON.stringify(back.fixes) === JSON.stringify([{ sig: r1.sig, in: "v2026.12.20-1234567" }]) && back.suppressed.join() === r2.sig && !plain(notes).includes("reports:") && !plain(`x\n${lines.join("\n")}\n`).includes("reports:"),
      JSON.stringify({ old, now, sup, lines }));
    gh.setCommenter("test-owner", "OWNER");
    const pre = await D.markReleased(now.ok ? now.v.fixed : [], "v2026.12.20-1234567", true, a);
    const again = await D.fixedForRelease(FIX, false, a), againPre = await D.fixedForRelease(FIX, true, a);
    const relisted = D.machineLines(again.ok ? again.v.fixed : [], []), relistedBack = reportLines(relisted.join("\n"), "v2026.12.21-7654321");
    const reg = await D.markReleased(again.ok ? again.v.fixed : [], "v2026.12.21-7654321", false, a), after = await D.fixedForRelease(FIX, false, a);
    const rc = i1.comments.map((x) => x.body.trim()).filter((x) => x.startsWith("Released in"));
    check("after publishing: \"Released in <tag> (pre-release)\" and the released label (fixed-unreleased removed last); a later pre-release lists it no more, the next regular release lists it again naming the pre-release that first held the fix (`v1-…@<tag>`, read back as that first release) and says \"Released in <tag>\"; after that no release lists it",
      pre.failed.length === 0 && again.ok && again.v.fixed.map((f) => f.sig).join() === r1.sig && relisted[0] === `Fixes reports: ${r1.sig}@v2026.12.20-1234567` && JSON.stringify(relistedBack.fixes) === JSON.stringify([{ sig: r1.sig, in: "v2026.12.20-1234567" }]) && againPre.ok && againPre.v.fixed.length === 0 && reg.failed.length === 0 && after.ok && after.v.fixed.length === 0
        && rc.join("|") === "Released in v2026.12.20-1234567 (pre-release)|Released in v2026.12.21-7654321" && i1.labels.includes("released") && !i1.labels.includes("fixed-unreleased") && !tokenElsewhere(),
      JSON.stringify({ pre, again, againPre, relisted, reg, rc, labels: i1.labels }));
  }
  { // the install's update check reads the lines of the newest release
    const dir = join(base, "install"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, MANIFEST_NAME), JSON.stringify({ version: "2026-12-01 aaaaaaa", commit: "a".repeat(40), committed: "2026-12-01T10:00:00+00:00", repo: REPO, files: {} }));
    const forged = "v1-0123456789ab";
    gh.publish("v2026.12.20-1234567", compose({ tag: "v2026.12.20-1234567", notes: `APAD gets better.\n\nFixes reports: ${forged} (said in the notes, not a machine line)\n\n### After updating\nNothing to do.`, machine: [`Fixes reports: ${r1.sig}`, `Suppressed reports: ${r2.sig}`] }), []);
    const c = await releaseCheck(dir, { gh: null });
    check("update check: the newest release's machine lines give the fixed and suppressed signatures (a line in the notes' own text that is not exactly a machine line is ignored); the notes shown keep none of them",
      c.state === "available" && JSON.stringify(c.fixes) === JSON.stringify([{ sig: r1.sig, in: "v2026.12.20-1234567" }]) && c.suppressed?.join() === r2.sig && !c.notes?.includes(r1.sig), JSON.stringify(c));
  }
  await serverPart();
} catch (e) { check("the test ran to its end", false, String((e as Error)?.stack ?? e)); }
finally { for (const p of procs) try { p.kill("SIGKILL"); } catch {} gh.stop(); try { rmSync(base, { recursive: true, force: true }); } catch {} }

/** End to end: an install's own server (a copy of this program, no .git) whose update check sees a newer release
 *  with the machine lines shows the row fixed through GET /api/reports. */
async function serverPart() {
  const { makeCopy } = await import("../server/copy"), { installed, tagFor } = await import("../server/release"), { FaultJournal } = await import("../server/faults");
  const S = join(base, "srv"), A = join(S, "APAD"), st = join(S, "state"), home = join(S, "home"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts");
  for (const d of [st, home, join(home, "gh-not-signed-in"), join(S, "projects")]) mkdirSync(d, { recursive: true });
  const made = makeCopy(A, {}); if (!made.ok) { check("server: an install copy of this program is made", false, made.error); return; }
  writeFileSync(join(A, "server", "report-vocab.txt"), fresh.text); // what ./apad release adds to a package
  const me = installed(A), mine = numbered(me.version ?? "") ? `v${me.version}` : tagFor(me.committed, me.commit), NEWER = tagAfter(me.version); // this checkout may stand on a release's tag
  if (!me.repo) { check("server: the install copy names its repository", false, JSON.stringify(me)); return; }
  // two faults ready to send: one fixed first in the newer release, one first fixed in the version this install runs
  const j = new FaultJournal(st, places(A, join(A, "agentic-pipeline-playbook")), V), rec = (fn: string, cls: string) => ({ v: 1 as const, source: "server" as const, kind: "exception" as const, errorClass: cls, errno: "", message: "x is not a function", frames: [`${join(A, "server", "main.ts")}:${fn}`], where: "", time: Date.now() });
  const sigs = [rec("api", "TypeError"), rec("api", "RangeError")].map((r) => { j.add(r, "run-a", Date.now() - 3 * 3600_000); j.add(r, "run-b", Date.now() - 2 * 3600_000); return j.add(r, "run-b", Date.now() - 3600_000); }); j.flush();
  gh.publish(NEWER, compose({ tag: NEWER, notes: "APAD gets better.\n\n### After updating\nNothing to do.", machine: [`Fixes reports: ${sigs[0]} ${sigs[1]}@${mine}`] }), []);
  writeFileSync(fake, `if (process.argv.includes("--version")) console.log("2.1.325 (Claude Code)"); else if (process.argv[2] === "auth") console.log('{"loggedIn":true}'); else console.log("Usage: claude");\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${join(S, "projects")}\n## Claude\n- command: "${process.execPath}" "${fake}"\n`);
  const env: Record<string, string> = { ...process.env as any, APAD_TEST: "1", APAD_TEST_GITHUB_API: gh.url, APAD_NO_FETCH: "1", APAD_TEST_GH: "none", HOME: home, USERPROFILE: home, GH_TELEMETRY: "false", GH_CONFIG_DIR: join(home, "gh-not-signed-in"),
    APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_TEST_WRITE_TRACE: "" };
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "APAD_PLAYBOOK_DIR", "APAD_TEST_REPORT_REPOS", "APAD_TEST_REPORT_VOCAB", "APAD_TEST_REPORT_GIT"]) delete env[k];
  const s = await startTestServer({ apad: A, config: cfg, state: st, env, onProc: (p) => procs.push(p) }).catch((e) => e as Error);
  if (s instanceof Error) { check("server: the install's server started", false, s.message); return; }
  const p = s.proc, b = s.base, tok = s.token;
  const call = async (path: string) => { const r = await fetch(b + path, { headers: { authorization: "Bearer " + tok, origin: b }, signal: AbortSignal.timeout(CAP_MS) }); let x: any = null; try { x = await r.json(); } catch {} return { status: r.status, j: x }; };
  try {
    const before = await call("/api/reports"), up = await call("/api/update"), after = await call("/api/reports");
    const row = (l: any, sig: string) => l?.j?.rows?.find((x: any) => x.sig === sig);
    check("end to end: an install's update check sees a newer release whose notes list one of its faults as fixed there → GET /api/reports shows that row fixed with the release (fixedIn) and no Send, the update answer says it fixes a problem APAD reported; a fault listed as first fixed in the version this install runs stays as it was",
      row(before, sigs[0])?.state === "ready" && up.status === 200 && up.j?.release?.state === "available" && up.j?.release?.tag === NEWER && up.j?.release?.fixesReported === true && /It fixes a problem APAD reported\./.test(up.j?.text ?? "")
        && row(after, sigs[0])?.state === "fixed" && row(after, sigs[0])?.fixedIn === NEWER && row(after, sigs[0])?.canSend === false && row(after, sigs[1])?.state === row(before, sigs[1])?.state && !row(after, sigs[1])?.fixedIn,
      JSON.stringify({ before: before.j?.rows?.map((x: any) => x.state), up: up.j, after: after.j?.rows?.map((x: any) => [x.state, x.fixedIn]), log: s.log().slice(-300) }));
  } finally {
    await fetch(b + "/api/stop", { method: "POST", headers: { authorization: "Bearer " + tok, origin: b } }).catch(() => null);
    await until(async () => !(p.exitCode === null));
  }
}

const failed = results.filter((r) => !r).length;
console.log(`reports-dev: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
