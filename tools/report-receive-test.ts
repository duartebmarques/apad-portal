// bun tools/report-receive-test.ts [-v] — SPEC D123 (f): the receiving workflow's decisions (tools/report-receive.ts,
// the code .github/workflows/reports.yml runs) against fixture events and a local stand-in for GitHub's issues API (no
// network). In the selftest as phase `receive`, both systems. One line per check; exit 1 on a failure.
// Cases: a valid report labelled; a body with one extra line and a hostile title (shell metacharacters, run through
// the command as the workflow runs it) refused, commented once, closed, nothing executed or echoed; a duplicate merged
// into the older open report; a later reporter's comment counted; a regression comment reopening a fixed report (and
// not one closed for another reason, nor one made before the close); a non-report issue and a pull request left
// alone; forged markers ignored; a report of an older release checked against that release's vocabulary (--history).
import "./help";
import { checker, testGit } from "./suite";
import { CAP_MS } from "./wait";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
import * as R from "../server/report-schema";
import * as X from "./report-receive";
import { freshVocab } from "./report-fixture";
await quietNetSelf(); // D109: the stand-in listens on this computer only

const APAD_DIR = resolve(import.meta.dir, "..");
const results: boolean[] = [];
const check = checker("receive", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-receive-")));
const FRESH = await freshVocab(APAD_DIR), V = FRESH.vocab, PL = R.placesAt(APAD_DIR);
const vocabFile = join(base, "vocab.txt"); writeFileSync(vocabFile, FRESH.text);
const BOT = { login: X.BOT, type: "Bot" };
const person = (login: string) => ({ login, type: "User" });

// ---- the stand-in: GitHub's issues API, kept in memory ----
interface SIssue { number: number; title: string; body: string; state: "open" | "closed"; state_reason: string | null; user: any; labels: string[]; closed_at: string | null; closed_by: any; pull_request?: object }
let issues = new Map<number, SIssue>(), comments = new Map<number, { id: number; body: string; user: any; created_at: string }[]>(), labels = new Map<string, string>();
let calls = 0, failAt = 0; // failAt = N: the Nth request answers 500 (a run failing between two writes)
let writes: string[] = [], auth = new Set<string>(), clock = Date.parse("2026-12-01T00:00:00Z"), nextComment = 1;
const now = () => new Date((clock += 60000)).toISOString();
const reset = () => { issues = new Map(); comments = new Map(); labels = new Map(); writes = []; auth = new Set(); };
const open = (n: number, title: string, body: string, user = person("alice"), extra: Partial<SIssue> = {}) => { issues.set(n, { number: n, title, body, state: "open", state_reason: null, user, labels: [], closed_at: null, closed_by: null, ...extra }); comments.set(n, []); };
const say = (n: number, body: string, user: any = person("carol")) => comments.get(n)!.push({ id: nextComment++, body, user, created_at: now() });
const close = (n: number, by: any, ...ls: string[]) => { const i = issues.get(n)!; i.state = "closed"; i.closed_at = now(); i.closed_by = by; i.labels.push(...ls); };
const PERMS: Record<string, string> = { maint: "write", owner: "admin", reader: "read", mallory: "read", nobody: "none" };
/** the permission read refused or answered oddly for these logins (status, answer) */
const PERM_FAIL: Record<string, [number, unknown]> = { ghost: [404, { message: "Not Found" }], forbid: [403, { message: "Resource not accessible by integration" }], broken: [500, { message: "Server Error" }], odd: [200, { role_name: "write" }] };
const api = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
  const u = new URL(req.url), p = u.pathname.replace(/^\/repos\/test-owner\/demo/, ""), page = Number(u.searchParams.get("page") ?? "1");
  auth.add(req.headers.get("authorization") ?? "-");
  if (failAt && ++calls === failAt) return new Response(JSON.stringify({ message: "stand-in failure" }), { status: 500 });
  const j = (o: unknown, s = 200) => new Response(o === null ? null : JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
  const body: any = req.method === "GET" || req.method === "DELETE" ? null : await req.json();
  if (req.method !== "GET") writes.push(`${req.method} ${p} ${body ? JSON.stringify(body) : ""}`);
  const view = (i: SIssue) => ({ ...i, labels: i.labels.map((name) => ({ name })) });
  const pageOf = (xs: any[]) => xs.slice((page - 1) * 100, page * 100);
  let m: RegExpMatchArray | null;
  if (req.method === "GET" && p === "/issues") return j(pageOf([...issues.values()].filter((i) => i.state === u.searchParams.get("state") && (!u.searchParams.get("labels") || i.labels.includes(u.searchParams.get("labels")!))).map(view)));
  if (req.method === "GET" && p === "/labels") return j(pageOf([...labels.keys()].map((name) => ({ name }))));
  if (req.method === "POST" && p === "/labels") { if (labels.has(body.name)) return j({ message: "exists" }, 422); labels.set(body.name, body.color); return j({ name: body.name }, 201); }
  if ((m = p.match(/^\/collaborators\/([^/]+)\/permission$/)) && req.method === "GET" && PERM_FAIL[m[1]]) return j(PERM_FAIL[m[1]][1], PERM_FAIL[m[1]][0]);
  if ((m = p.match(/^\/collaborators\/([^/]+)\/permission$/)) && req.method === "GET") return PERMS[m[1]] ? j({ permission: PERMS[m[1]] }) : j({ message: "Not Found" }, 404);
  if ((m = p.match(/^\/issues\/comments\/(\d+)$/)) && req.method === "DELETE") { for (const cs of comments.values()) { const k = cs.findIndex((c) => c.id === Number(m![1])); if (k >= 0) { cs.splice(k, 1); return j(null, 204); } } return j({}, 404); }
  if ((m = p.match(/^\/issues\/comments\/(\d+)$/)) && req.method === "PATCH") { for (const cs of comments.values()) for (const c of cs) if (c.id === Number(m[1])) { c.body = body.body; return j(c); } return j({}, 404); }
  if (!(m = p.match(/^\/issues\/(\d+)(\/.*)?$/))) return j({ message: "Not Found" }, 404);
  const n = Number(m[1]), rest = m[2] ?? "", is = issues.get(n);
  if (!is) return j({ message: "Not Found" }, 404);
  if (rest === "" && req.method === "GET") return j(view(is));
  if (rest === "" && req.method === "PATCH") { if (body.state === "closed" && is.state === "open") { is.closed_at = now(); is.closed_by = BOT; } is.state = body.state; is.state_reason = body.state_reason ?? null; return j(view(is)); }
  if (rest === "/comments" && req.method === "GET") return j(pageOf(comments.get(n)!));
  if (rest === "/comments" && req.method === "POST") { say(n, body.body, BOT); return j({}, 201); }
  if (rest === "/labels" && req.method === "POST") { for (const l of body.labels) { if (!labels.has(l)) labels.set(l, "ededed"); if (!is.labels.includes(l)) is.labels.push(l); } return j([]); }
  if ((m = rest.match(/^\/labels\/(.+)$/)) && req.method === "DELETE") { const l = decodeURIComponent(m[1]); if (!is.labels.includes(l)) return j({}, 404); is.labels = is.labels.filter((x) => x !== l); return j([]); }
  return j({ message: "Not Found" }, 404);
} });
const API = `http://127.0.0.1:${api.port}`;
const gh = X.restGh(API, "test-owner/demo", "fake-token-receive");
const vocabs = X.vocabsFrom(V, null);
/** The release tags of the fixture "checkout" (the command reads the real checkout's). */
const TAGS = new Set(["v2026.12.07-f07f3d5", "v2026.12.10-abcdef1", "v2026.12.12-1234567", "v2026.12.20-7654321"]);
const ctx = (): X.Ctx => ({ gh, vocabs, isTag: (v) => TAGS.has(v) });
const run = (n: number) => X.reconcile(n, ctx());
const sweep = () => X.sweep(ctx());
/** The command as the workflow runs it, on a fixture event file. */
const cli = async (event: object, eventName = "issues", args = ["--vocab", vocabFile]) => {
  const ev = join(base, `event-${Math.random().toString(36).slice(2)}.json`); writeFileSync(ev, JSON.stringify(event));
  const p = Bun.spawn([process.execPath, join(APAD_DIR, "tools", "report-receive.ts"), ...args], { cwd: base, stdout: "pipe", stderr: "pipe",
    env: { ...process.env, GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: ev, GITHUB_REPOSITORY: "test-owner/demo", GITHUB_TOKEN: "fake-token-receive", GITHUB_API_URL: API } });
  const t = setTimeout(() => p.kill(), CAP_MS);
  const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); clearTimeout(t);
  return { code: p.exitCode, out: o + e };
};

const input = (o: Partial<R.Input> = {}): R.Input => ({ component: "apad", kind: "exception", version: "v2026.12.07-f07f3d5", prerelease: false, os: "linux", arch: "x64", bun: "1.4.5", claudeCode: "2.1.325",
  errorClass: "TypeError", errno: "", frames: ["server/main.ts:api", "server/sessions.ts:ended"], message: "undefined is not an object", count: 3, sessions: 2, firstSeenDays: 2, ...o });
const REPORT = R.build(input(), V, PL);
const plus = (o: Partial<R.Input> = {}, regression = false) => R.buildComment(REPORT.sig, { ...input(), ...o } as R.Input, regression);
const labelsOf = (n: number) => [...issues.get(n)!.labels].sort().join(" ");
const botSaid = (n: number) => comments.get(n)!.filter((c) => c.user.type === "Bot").map((c) => c.body);
try {
  { // a valid report
    reset(); open(1, REPORT.title, REPORT.body);
    const did = await run(1);
    check("a valid report: labels apad-report, kind, os, version and needs-triage; the fixed label set made once with colours; no comment; open",
      labelsOf(1) === "apad-report kind:exception needs-triage os:linux version:v2026.12.07-f07f3d5" && Object.keys(X.LABELS).every((l) => labels.has(l) && labels.get(l) !== "ededed")
      && !botSaid(1).length && issues.get(1)!.state === "open" && [...auth].every((a) => a === "Bearer fake-token-receive"), `${labelsOf(1)} | ${did.join(" ; ")} | ${writes.join(" ; ")}`);
    const w = writes.length; await run(1);
    check("a second run on the same state changes nothing (each run reconciles from the current state)", writes.length === w, writes.slice(w).join(" ; "));
  }
  { // format v2: a report without an error
    const s = { sign: "waiting", flow: "notes-round", steps: [{ flow: "notes-round", step: "open", times: 2 }], wait: { name: "git", state: "over" }, processor: 3, lasted: 1e6 }, W = R.build(input({ kind: "wait", frames: [], seen: s }), V, PL), more = (o: Partial<R.Input> = {}) => R.buildComment(W.sig, { ...input(), ...o } as R.Input, false, { seen: s, v: V });
    reset(); open(1, W.title, W.body); say(1, more({ os: "windows" }), person("carol")); say(1, R.buildComment(W.sig, input({ os: "macos" })), person("dave")); say(1, more({ os: "macos" }).replace("| wait | git over |", "| wait | jane over |"), person("eve"));
    await run(1); const sum = botSaid(1).join("\n");
    check("a report without an error (format v2) is labelled like any other; a later reporter's comment of its own format counts, one of the old format and one with a planted name do not", labelsOf(1) === "apad-report kind:wait needs-triage os:linux os:windows version:v2026.12.07-f07f3d5" && /\| 2 \| /.test(sum) && !/jane/.test(writes.join("\n")), `${labelsOf(1)} | ${sum}`);
    reset(); const planted: [string, string][] = [["an unknown flow", W.body.replace("| flow | notes-round |", "| flow | jane-secret |")], ["an extra row", W.body.replace("| count |", "| note | jane |\n| count |")], ["an exact time", W.body.replace("| lasted | 10-60m |", "| lasted | 999 |")], ["the old first line", W.body.replace("report v2", "report v1")]];
    planted.forEach(([, b], i) => open(i + 1, W.title, b)); for (let i = 1; i <= planted.length; i++) await run(i);
    const wrong = planted.filter(([, b], i) => b === W.body || labelsOf(i + 1) !== "invalid-report" || issues.get(i + 1)!.state !== "closed").map(([n]) => n);
    check(`format v2 with ${planted.map(([n]) => n).join(", ")}: invalid, closed, nothing of it posted`, !wrong.length && !/jane/.test(writes.join("\n")), wrong.join(", "));
    const before = X.vocabsFrom(R.parseVocab(FRESH.text.replace(/\[flows\]\n(?:.* \| .*\n)+/, "")), () => V); // the default branch without that name, the release with it
    check("format v2: a report is checked against the names of the release it comes from", X.judge(W.title, W.body, before).ok && !X.judge(W.title, W.body, X.vocabsFrom(R.parseVocab(FRESH.text.replace(/\[flows\]\n(?:.* \| .*\n)+/, "")), null)).ok);
  }
  { // a body with one extra line
    reset(); open(2, REPORT.title, REPORT.body + "my home is /home/jane and my project is secret-plan\n");
    await run(2); await run(2);
    const said = botSaid(2), all = writes.join("\n");
    check("a body with one extra line: label invalid-report, the fixed comment once (two runs), closed as not planned; none of its text is posted",
      labelsOf(2) === "invalid-report" && said.length === 1 && said[0] === `${X.INVALID_MARK}\n${X.INVALID_TEXT}\n` && issues.get(2)!.state === "closed" && issues.get(2)!.state_reason === "not_planned" && !/jane|secret-plan/.test(all), `${labelsOf(2)} | ${said.join(" / ")} | ${all}`);
  }
  { // a hostile title, run through the command as the workflow runs it
    reset();
    const p1 = join(base, "pwned-1"), p2 = join(base, "pwned-2"), p3 = join(base, "pwned-3");
    const title = `$(touch ${p1}) \`touch ${p2}\` \${{ github.token }} "; touch ${p3}; echo '`;
    open(3, title, REPORT.body.replace("| arch | x64 |", `| arch | x64 |\n| note | $(touch ${p1}) |`));
    const r = await cli({ action: "opened", issue: { number: 3, title, body: "ignored: read afresh from the API" } });
    const all = writes.join("\n") + r.out;
    check("a hostile title and body (shell metacharacters, ${{ }}) through the command: refused as invalid, closed, nothing executed, no text of either echoed to GitHub or the log",
      r.code === 0 && /OK — #3/.test(r.out) && labelsOf(3) === "invalid-report" && issues.get(3)!.state === "closed" && ![p1, p2, p3].some((f) => existsSync(f)) && !all.includes("touch") && !all.includes("github.token"), r.out + " | " + writes.join(" ; "));
    reset(); open(5, title, REPORT.body);
    await run(5);
    check("a valid body under a title that is not its own: refused (the title is public text too)", labelsOf(5) === "invalid-report" && issues.get(5)!.state === "closed");
  }
  { // a duplicate, then later reporters
    reset(); open(1, REPORT.title, REPORT.body, person("alice")); await run(1);
    const win = R.build(input({ os: "windows", version: "v2026.12.10-abcdef1" }), V, PL);
    check("the fixture: a report of the same fault from another system has the same signature", win.sig === REPORT.sig && win.body !== REPORT.body, `${win.sig} ${REPORT.sig}`);
    open(4, win.title, win.body, person("bob")); await run(4);
    const s1 = botSaid(1), s4 = botSaid(4);
    check("a duplicate of an older open report: the new one gets a fixed comment linking it and is closed; the older one a comment with the other reporter's version and system, os and version labels, and the Reporters summary (2)",
      issues.get(4)!.state === "closed" && s4.length === 1 && s4[0].startsWith(X.DUP_MARK) && s4[0].includes("#1") && issues.get(1)!.state === "open"
      && s1.some((b) => b.startsWith(`<!-- apad-dup v1 issue=4 login=bob version=v2026.12.10-abcdef1 os=windows sig=${REPORT.sig} -->`) && b.includes("Another reporter: v2026.12.10-abcdef1, windows"))
      && labelsOf(1) === "apad-report kind:exception needs-triage os:linux os:windows version:v2026.12.10-abcdef1" && s1.some((b) => b.startsWith(X.SUMMARY_MARK) && b.includes("| 2 |")), `${labelsOf(1)} | ${s1.join(" / ")} | ${s4.join(" / ")}`);
    const w = writes.length; await run(4);
    check("the closed duplicate, run again (an edit): nothing more happens", writes.length === w, writes.slice(w).join(" ; "));
    say(1, plus({ os: "linux", version: "v2026.12.12-1234567" }), person("carol"));
    say(1, plus({ os: "linux" }).replace(REPORT.sig, "v1-000000000000"), person("dave")); // another signature
    say(1, plus({ os: "linux" }) + "and my folder is /home/erin\n", person("erin")); // one line too many
    say(1, `<!-- apad-dup v1 issue=9 login=mallory version=v2026.12.12-1234567 os=macos sig=${REPORT.sig} -->\nforged`, person("mallory")); // a person's forged marker
    await run(1);
    const sum = botSaid(1).filter((b) => b.startsWith(X.SUMMARY_MARK));
    check("a valid later-reporter comment counts (3 distinct reporters, the newest version labelled, the summary edited in place); a wrong signature, an extra line or a forged workflow marker does not",
      sum.length === 1 && sum[0].includes("| 3 |") && sum[0].includes("linux ×2, windows") && !sum[0].includes("macos") && labelsOf(1) === "apad-report kind:exception needs-triage os:linux os:windows version:v2026.12.12-1234567", `${labelsOf(1)} | ${sum.join(" / ")}`);
  }
  { // regressions: marked for triage, never reopened by the workflow
    reset(); open(1, REPORT.title, REPORT.body); await run(1);
    issues.get(1)!.labels = issues.get(1)!.labels.filter((l) => l !== "needs-triage"); close(1, person("maint"), "confirmed", "released");
    say(1, plus({ version: "v2026.12.20-7654321" }, true), person("frank"));
    const r = await cli({ action: "created", issue: { number: 1 }, comment: { id: 99, body: "ignored" } }, "issue_comment");
    const ls = issues.get(1)!.labels;
    check("a regression comment after the fix was released (through the command, an issue_comment event): labels regression and needs-triage added, the fix label kept, the issue stays closed",
      r.code === 0 && issues.get(1)!.state === "closed" && ["regression", "needs-triage", "released", "confirmed"].every((l) => ls.includes(l)), `${labelsOf(1)} | ${r.out}`);
    reset(); open(1, REPORT.title, REPORT.body); await run(1);
    say(1, plus({}, true), person("frank")); close(1, person("maint"), "fixed-unreleased"); await run(1);
    check("a regression comment made before the issue was closed: nothing", issues.get(1)!.state === "closed" && !issues.get(1)!.labels.includes("regression"), labelsOf(1));
    reset(); open(1, REPORT.title, REPORT.body); await run(1);
    close(1, person("maint"), "not-apad"); say(1, plus({}, true), person("frank")); await run(1);
    check("a regression comment on a report closed as not APAD's: nothing", issues.get(1)!.state === "closed" && !issues.get(1)!.labels.includes("regression"), labelsOf(1));
  }
  { // review fixes: reopening only what the workflow closed, versions only from release tags, stale labels
    reset(); open(1, REPORT.title, REPORT.body + "x\n"); await run(1);
    issues.get(1)!.body = REPORT.body; await run(1);
    const a1 = issues.get(1)!.state;
    reset(); open(1, REPORT.title, REPORT.body + "x\n"); await run(1);
    close(1, person("maint")); issues.get(1)!.state = "closed"; issues.get(1)!.body = REPORT.body; await run(1);
    const a2 = issues.get(1)!.state;
    reset(); open(1, REPORT.title, REPORT.body + "x\n"); await run(1);
    issues.get(1)!.labels.push("not-apad"); issues.get(1)!.body = REPORT.body; await run(1);
    check("an invalid report edited valid: reopened only when the workflow closed it last and no closing state label is set; a maintainer's close stays",
      a1 === "open" && a2 === "closed" && issues.get(1)!.state === "closed" && !issues.get(1)!.labels.includes("invalid-report"), `${a1} ${a2} ${labelsOf(1)}`);
    reset(); const odd = R.build(input({ version: "v2026.12.08-deadbee" }), V, PL); open(1, odd.title, odd.body); await run(1);
    check("a version that is not a release tag of the checkout: the report stays valid, no version label, no label made from it",
      labelsOf(1) === "apad-report kind:exception needs-triage os:linux" && ![...labels.keys()].some((l) => l.startsWith("version:")), labelsOf(1));
    reset(); open(1, REPORT.title, REPORT.body); issues.get(1)!.labels.push("kind:crash", "os:macos", "version:v2026.12.10-abcdef1"); await run(1);
    check("kind:, os: and version: labels the current state does not justify are removed", labelsOf(1) === "apad-report kind:exception needs-triage os:linux version:v2026.12.07-f07f3d5", labelsOf(1));
  }
  { // a stranger cannot bury a report
    reset(); open(1, REPORT.title, REPORT.body, person("mallory")); await run(1);
    close(1, person("mallory")); await run(1); await run(1);
    const once = botSaid(1).filter((b) => b.startsWith(X.REOPEN_MARK));
    const stateA = issues.get(1)!.state;
    close(1, person("mallory")); await run(1);
    const twice = botSaid(1).filter((b) => b.startsWith(X.REOPEN_MARK)).length;
    close(1, person("maint")); await run(1);
    const byMaint = issues.get(1)!.state;
    reset(); open(1, REPORT.title, REPORT.body); await run(1); close(1, person("reader"), "not-apad"); await run(1);
    check("a report closed by an account without write permission and no closing label: reopened with the fixed comment, once per close; closed by a maintainer, or with a closing label: stays closed",
      stateA === "open" && once.length === 1 && once[0].endsWith(`${X.REOPEN_TEXT}\n`) && twice === 2 && byMaint === "closed" && issues.get(1)!.state === "closed", `${stateA} ${once.length} ${twice} ${byMaint}`);
    // a stranger's report takes in real ones, then is blanked or changed: the merged ones are released
    reset(); open(1, REPORT.title, REPORT.body, person("mallory")); await run(1);
    const r2 = R.build(input({ os: "windows", version: "v2026.12.10-abcdef1" }), V, PL), r3 = R.build(input({ os: "macos", arch: "arm64" }), V, PL);
    open(2, r2.title, r2.body, person("bob")); await run(2); open(3, r3.title, r3.body, person("carol")); await run(3);
    const mergedOk = issues.get(2)!.state === "closed" && issues.get(3)!.state === "closed";
    issues.get(1)!.body = "nothing here"; issues.get(1)!.body = REPORT.body.replace("| count | 2-5 |", "| count | 2-5 |\nbye"); await run(1);
    check("a report with merged duplicates becomes invalid: closed; the lowest merged one reopened as the main report, the next merged into it again (reporters 2)",
      mergedOk && issues.get(1)!.state === "closed" && issues.get(2)!.state === "open" && issues.get(3)!.state === "closed" && botSaid(2).some((b) => b.startsWith(X.SUMMARY_MARK) && b.includes("| 2 |"))
      && botSaid(3).some((b) => b.startsWith(X.DUP_MARK) && b.includes("#2")) && botSaid(3).some((b) => b.startsWith(X.UNMERGED_MARK)), `${[1, 2, 3].map((n) => `${n}:${issues.get(n)!.state} ${botSaid(n).map((b) => b.split("\n")[0]).join(",")}`).join(" | ")}`);
    reset(); open(1, REPORT.title, REPORT.body, person("mallory")); await run(1); open(2, r2.title, r2.body, person("bob")); await run(2);
    const other = R.build(input({ errorClass: "RangeError" }), V, PL); issues.get(1)!.title = other.title; issues.get(1)!.body = other.body; await run(1);
    check("a report with a merged duplicate changes signature: the merged one is released and followed on its own",
      issues.get(1)!.state === "open" && issues.get(2)!.state === "open" && !botSaid(1).some((b) => b.startsWith("<!-- apad-dup v1 ")), `${issues.get(2)!.state} ${botSaid(1).map((b) => b.split("\n")[0]).join(",")}`);
  }
  { // the closer's permission cannot be read: nothing is done to the issue; a clear answer later reopens it
    const out: string[] = [];
    for (const who of Object.keys(PERM_FAIL)) {
      reset(); open(1, REPORT.title, REPORT.body); await run(1); close(1, person(who)); const w = writes.length, did = await run(1);
      out.push(`${who}:${issues.get(1)!.state}:${writes.length - w}:${did.some((l) => l.includes("the closer's permission could not be read"))}`);
    }
    reset(); open(1, REPORT.title, REPORT.body); await run(1); close(1, person("ghost")); await run(1);
    const still = issues.get(1)!.state;
    PERMS.ghost = "read"; delete PERM_FAIL.ghost; await sweep(); // the sweep visits the closed report again and now has an answer
    const swept = issues.get(1)!.state, said = botSaid(1).filter((b) => b.startsWith(X.REOPEN_MARK)).length;
    PERM_FAIL.ghost = [404, { message: "Not Found" }]; delete PERMS.ghost;
    reset(); open(1, REPORT.title, REPORT.body); await run(1); close(1, person("nobody")); await run(1);
    check("a stranger's close whose permission cannot be read (404, 403, 500, an answer without a permission): left closed, nothing written, one fixed line; the sweep asks again and a clear read reopens it with the comment once; a clear none reopens too",
      out.every((x) => x.endsWith(":closed:0:true")) && still === "closed" && swept === "open" && said === 1 && issues.get(1)!.state === "open", `${out.join(" ")} ${still} ${swept} ${said}`);
  }
  { // withdrawn: a maintainer's closing label that says nothing about the problem
    reset(); open(1, REPORT.title, REPORT.body); await run(1);
    const r2 = R.build(input({ os: "windows", version: "v2026.12.10-abcdef1" }), V, PL);
    open(2, r2.title, r2.body, person("bob")); await run(2); // merged into #1
    const mergedFirst = issues.get(2)!.state === "closed";
    issues.get(1)!.labels = issues.get(1)!.labels.filter((l) => l !== "needs-triage"); close(1, person("ghost"), "withdrawn"); await run(1);
    const rel = issues.get(2)!.state, s1 = issues.get(1)!.state, l1 = labelsOf(1);
    say(1, plus({ version: "v2026.12.20-7654321" }, true), person("frank")); await run(1); // (counted as a reporter, as on any report)
    const quietRegression = issues.get(1)!.state === "closed" && !issues.get(1)!.labels.includes("regression") && !issues.get(1)!.labels.includes("needs-triage");
    // a reopened withdrawn report is no merge target either
    issues.get(1)!.state = "open"; const r3 = R.build(input({ os: "macos", arch: "arm64" }), V, PL); open(3, r3.title, r3.body, person("carol")); await run(3);
    check("withdrawn: a closing label (the close stays even when the closer's permission cannot be read; no needs-triage); the reports merged into it are released and followed on their own; a regression comment on it does nothing; a later report is never merged into it",
      mergedFirst && s1 === "closed" && !l1.includes("needs-triage") && l1.includes("withdrawn") && rel === "open" && botSaid(2).some((b) => b.startsWith(X.UNMERGED_MARK)) && quietRegression
        && issues.get(3)!.state === "closed" && botSaid(3).some((b) => b.startsWith(X.DUP_MARK) && b.includes("#2")) && !botSaid(3).some((b) => b.includes("#1")),
      `${mergedFirst} ${s1} ${l1} ${rel} ${quietRegression} ${issues.get(3)!.state} ${botSaid(3).join(" / ")}`);
  }
  { // idempotence across interrupted runs and concurrent ones; the sweep
    reset(); open(1, REPORT.title, REPORT.body); await run(1);
    const r2 = R.build(input({ os: "windows", version: "v2026.12.10-abcdef1" }), V, PL);
    open(2, r2.title, r2.body, person("bob"));
    say(1, `<!-- apad-dup v1 issue=2 login=bob version=v2026.12.10-abcdef1 os=windows sig=${REPORT.sig} -->\nAnother reporter`, BOT); // a run that stopped after this comment
    await run(2);
    const dups = botSaid(1).filter((b) => b.startsWith("<!-- apad-dup v1 issue=2 ")).length, sum = botSaid(1).filter((b) => b.startsWith(X.SUMMARY_MARK));
    check("a merge interrupted after its first comment, run again: one merge comment, the reporter counted once", dups === 1 && sum.length === 1 && sum[0].includes("| 2 |"), `${dups} ${sum.join(" / ")}`);
    say(1, sum[0], BOT); say(1, sum[0].replace("| 2 |", "| 9 |"), BOT); await run(1);
    const sums = comments.get(1)!.filter((c) => c.user.type === "Bot" && c.body.startsWith(X.SUMMARY_MARK));
    check("two runs made summaries at once: the oldest is kept (and correct), the later ones deleted", sums.length === 1 && sums[0].body === sum[0], sums.map((c) => `${c.id}`).join(","));
    reset(); open(1, REPORT.title, REPORT.body); open(2, r2.title, r2.body, person("bob")); open(3, "Feature idea", "dark mode please"); labels.set("apad-report", "1d76db");
    issues.get(1)!.labels.push("apad-report"); issues.get(2)!.labels.push("apad-report"); // two open reports of one signature (dropped runs)
    const d1 = await sweep();
    const merged = issues.get(2)!.state === "closed" && issues.get(1)!.state === "open" && labelsOf(3) === "";
    const w = writes.length; const d2 = await sweep(); const quiet = writes.length === w;
    const r = await cli({}, "workflow_dispatch"); // the command reads this checkout's own release tags, so its version label may differ
    check("the sweep (also through the command on workflow_dispatch): two open reports of one signature merged, a non-report left alone; on a consistent repository it writes nothing",
      merged && quiet && r.code === 0 && /OK — sweep/.test(r.out) && d1.length > 0 && d2.every((l) => /valid report|closed as a duplicate|merged into/.test(l)), `${d1.join(" ; ")} || ${r.out}`);
  }
  { // left alone
    reset(); open(6, "Feature idea: dark mode", "Could the portal have a dark mode?\n<!-- apad-report v1 -->\n"); open(7, REPORT.title, REPORT.body, person("alice"), { pull_request: {} });
    await run(6); await run(7);
    const r = await cli({ action: "opened", issue: { number: 6 } });
    const r2 = await cli({ action: "opened", issue: { number: 6 } }, "pull_request");
    check("an issue that is not a report (the marker not on its first line), a pull request, another event: left alone, nothing written",
      !writes.length && !labels.size && r.code === 0 && /not a report: left alone/.test(r.out) && r2.code === 0 && /nothing to do/.test(r2.out), writes.join(" ; ") + r.out + r2.out);
  }
  { // the command refuses what it does not know, before any step
    reset(); open(1, REPORT.title, REPORT.body);
    const bad = await Promise.all([cli({ issue: { number: 1 } }, "issues", ["--vocab", vocabFile, "--dry"]), cli({ issue: { number: 1 } }, "issues", ["--vocab"]), cli({ issue: { number: 1 } }, "issues", []),
      cli({ issue: { number: 1 } }, "issues", ["--vocab", join(base, "none.txt")]), cli({ issue: { number: "1; rm" } }), cli({}, "issues")]);
    check("the command: an unknown argument, --vocab without its file, no --vocab, a missing vocabulary, an event without an issue number → exit 2 with the reason, nothing written; the token is never printed",
      bad.every((b) => b.code === 2 && /report-receive: ERROR — /.test(b.out) && !b.out.includes("fake-token-receive")) && !writes.length, bad.map((b) => `${b.code} ${b.out.trim()}`).join(" | "));
  }
  { // --history: a report of an older release is checked against that release's vocabulary
    const g = join(base, "hist"); mkdirSync(join(g, "server"), { recursive: true });
    const G = (...a: string[]) => testGit(["-C", g, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", "-c", "commit.gpgsign=false", ...a]).out;
    G("init", "-q");
    writeFileSync(join(g, "server", "x.ts"), `export function api() { throw new Error("zebra frobnicated quietly"); }\n`); G("add", "-A"); G("commit", "-qm", "a");
    const old = G("rev-parse", "HEAD");
    writeFileSync(join(g, "server", "x.ts"), `export function api() { throw new Error("something else"); }\n`); G("commit", "-qam", "b");
    const keep = () => true, headV = R.parseVocab(R.vocabText(R.headSources(g, keep))), oldV = X.vocabAt(g, old.slice(0, 7), keep)!;
    const pl: R.Places = { apadDir: g, playbookDir: join(g, "none"), text: () => "export function api() {}" };
    const rep = R.build(input({ version: `v2026.11.30-${old.slice(0, 7)}`, frames: ["server/x.ts:api"], message: "zebra frobnicated quietly" }), oldV, pl);
    const without = X.judge(rep.title, rep.body, X.vocabsFrom(headV, null)), withH = X.judge(rep.title, rep.body, X.vocabsFrom(headV, (h) => X.vocabAt(g, h, keep)));
    G("tag", "v1.2.0", old); const num = R.build(input({ version: "v1.2.0", frames: ["server/x.ts:api"], message: "zebra frobnicated quietly" }), oldV, pl), numOk = X.judge(num.title, num.body, X.vocabsFrom(headV, (h) => X.vocabAt(g, h, keep))).ok; // D136: by its tag
    const unknown = R.build(input({ version: "v2026.11.30-0000000", frames: ["server/x.ts:api"], message: "zebra frobnicated quietly" }), oldV, pl);
    check("--history: a report whose words left the program since its release is refused by today's vocabulary and accepted by its release's; an unknown release commit falls back to today's only",
      rep.body.includes("`zebra frobnicated quietly`") && !without.ok && withH.ok && numOk && X.newest(["v2026.12.23-62bf8d0", "v1.10.0", "v1.9.0", "v1.10.0-pre.2", "dev"], () => true) === "v1.10.0" && !X.judge(unknown.title, unknown.body, X.vocabsFrom(headV, (h) => X.vocabAt(g, h, keep))).ok && X.vocabAt(g, "zzzzzzz", keep) === null,
      `${JSON.stringify(without)} ${JSON.stringify(withH).slice(0, 200)}`);
  }
  { // a run that fails between any two requests: the next run of the issue and the sweep finish it
    const snap = () => JSON.stringify([...issues.values()].sort((x, y) => x.number - y.number).map((i) => [i.number, i.state, [...i.labels].sort(), (comments.get(i.number) ?? []).map((c) => c.body.replace(/closed_at=\S+/, "closed_at=T")).sort()]));
    const r2 = R.build(input({ os: "windows", version: "v2026.12.10-abcdef1" }), V, PL), r3 = R.build(input({ os: "macos", arch: "arm64" }), V, PL), other = R.build(input({ errorClass: "RangeError" }), V, PL);
    const scenarios: [string, () => Promise<number>][] = [
      ["a main report blanked (two merged reports released)", async () => { open(1, REPORT.title, REPORT.body, person("mallory")); await run(1); open(2, r2.title, r2.body, person("bob")); await run(2); open(3, r3.title, r3.body, person("carol")); await run(3); issues.get(1)!.body = REPORT.body + "bye\n"; return 1; }],
      ["a main report changing signature", async () => { open(1, REPORT.title, REPORT.body, person("mallory")); await run(1); open(2, r2.title, r2.body, person("bob")); await run(2); issues.get(1)!.title = other.title; issues.get(1)!.body = other.body; return 1; }],
      ["an invalid report edited valid", async () => { open(1, REPORT.title, REPORT.body + "x\n"); await run(1); issues.get(1)!.body = REPORT.body; return 1; }],
      ["a stranger's close", async () => { open(1, REPORT.title, REPORT.body); await run(1); close(1, person("mallory")); return 1; }],
      ["a duplicate merged", async () => { open(1, REPORT.title, REPORT.body); await run(1); open(2, r2.title, r2.body, person("bob")); say(1, plus({ os: "linux" }), person("carol")); return 2; }],
    ];
    for (const [name, setup] of scenarios) {
      reset(); const n0 = await setup(); await run(n0); const want = snap();
      const bad: string[] = []; let N = 1;
      for (; N < 400; N++) {
        reset(); const n = await setup(); calls = 0; failAt = N; let failed = false; void failed;
        try { await run(n); } catch { failed = true; }
        failAt = 0;
        if (calls < N) break; // the run made fewer requests: every one has failed once (a failure may be swallowed, as canWrite's is)
        await run(n); await sweep();
        const got = snap(); if (got !== want && bad.length < 2) bad.push(`after a failure at request ${N}: ${got}`);
      }
      check(`${name}: failing at each of its ${N - 1} requests, then the issue's next run and the sweep, ends as one clean run does`, !bad.length && N > 3, `want ${want} | ${bad.join(" | ")}`);
    }
    // two runs racing made two duplicate comments and two merge records: a release handles every one
    reset(); open(1, REPORT.title, REPORT.body, person("mallory")); await run(1); open(2, r2.title, r2.body, person("bob")); await run(2);
    say(2, botSaid(2).find((b) => b.startsWith(X.DUP_MARK))!, BOT); say(1, botSaid(1).find((b) => b.startsWith("<!-- apad-dup v1 issue=2 "))!, BOT);
    const before = botSaid(1).filter((b) => b.startsWith(X.SUMMARY_MARK));
    issues.get(1)!.body = REPORT.body + "bye\n"; await run(1);
    check("a race left two duplicate comments and two merge records: the reporter counted once before, and a release changes every one",
      before.length === 1 && before[0].includes("| 2 |") && issues.get(2)!.state === "open" && !botSaid(2).some((b) => b.startsWith(X.DUP_MARK)) && botSaid(2).filter((b) => b.startsWith(X.UNMERGED_MARK)).length === 2
      && !botSaid(1).some((b) => b.startsWith("<!-- apad-dup v1 ")) && botSaid(1).filter((b) => b.startsWith(X.UNDUP_MARK)).length === 2, `${before.join("/")} | ${issues.get(2)!.state} | ${botSaid(1).map((b) => b.split("\n")[0]).join(",")} | ${botSaid(2).map((b) => b.split("\n")[0]).join(",")}`);
  }
  { // the workflow file itself
    const wf = readFileSync(join(APAD_DIR, ".github", "workflows", "reports.yml"), "utf8");
    const exprs = [...wf.matchAll(/\$\{\{([^}]*)\}\}/g)].map((m) => m[1].trim());
    check("reports.yml: issues opened, edited, reopened, closed, issue_comment created, a hand start and a daily sweep; issues write and contents read only; this command with --history; the only ${{ }} are the issue number (concurrency group) and the token (env)",
      /issues:\n\s+types: \[opened, edited, reopened, closed\]/.test(wf) && /workflow_dispatch:/.test(wf) && /schedule:\n\s+- cron: /.test(wf) && /issue_comment:\n\s+types: \[created\]/.test(wf) && /permissions:\n\s+contents: read\n\s+issues: write\n(?!\s+\w+: )/.test(wf)
      && /bun tools\/report-receive\.ts --vocab "\$RUNNER_TEMP\/report-vocab\.txt" --history/.test(wf) && /bun server\/report-schema\.ts --vocab/.test(wf) && exprs.join(" ") === "github.event.issue.number github.token", `expressions: ${exprs.join(" | ")}`);
  }
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
api.stop(true);
rmSync(base, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`receive: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
