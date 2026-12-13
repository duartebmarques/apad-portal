// bun tools/report-receive.ts --vocab FILE [--history] — SPEC D123 (f): the receiving side of problem reports, run by
// .github/workflows/reports.yml on an `issues` or `issue_comment` event, on the repository's own code at its default
// branch. Everything it reads from the issue is hostile input: the event file ($GITHUB_EVENT_PATH) gives only the issue
// number; the issue and its comments are then read afresh from the API and judged only by server/report-schema.ts.
// No text of an issue or comment is ever executed, put into a command line, echoed into a comment or printed to the
// log; the run log names the issue number and this file's own fixed reasons.
// Each run reconciles the whole issue from its current state (idempotent: a run that GitHub drops or repeats loses
// nothing, the next one decides the same):
//  - not a report (first line is not the report marker) → left alone;
//  - invalid body, or a title that is not the body's own → label invalid-report, one fixed comment, closed;
//  - valid → labels apad-report, kind:<kind>, os:<each system seen>, version:<newest seen> (one, replaced), and
//    needs-triage while it carries no state label; a report later made valid loses invalid-report and is reopened;
//  - an older OPEN report with the same signature → there a comment naming the other reporter's version and system,
//    here a fixed comment linking it, and this one closed;
//  - a valid later-reporter comment (apad-report-plus, same signature) counts in the "Reporters" summary comment the
//    workflow keeps (distinct logins, versions, systems: for ordering the work only; never `confirmed`);
//  - such a comment marked "seen again after the fix", made after the issue was closed with a fix label
//    (fixed-unreleased or released) → reopened, label regression, the fix labels removed.
// The vocabulary: FILE = the one of the checked-out default branch (`bun server/report-schema.ts --vocab`). With
// --history, a body refused by it is checked again against the vocabulary of the release commit its version names
// (the 7 hex of the tag), made from this checkout's history, so a report of an older release is not refused because
// a word or file has left the program since.
// Sign-in: GITHUB_TOKEN (the workflow's own token: issues write, contents read), only in the Authorization header to
// GITHUB_API_URL. Same code on Linux and Windows.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as R from "../server/report-schema";

export const MARK = "<!-- apad-report v1 -->";
export const BOT = "github-actions[bot]";
export const INVALID_MARK = "<!-- apad-receive invalid v1 -->";
export const INVALID_TEXT = "This report does not match APAD's report format, so it was closed.";
export const DUP_MARK = "<!-- apad-receive duplicate v1 -->";
export const SUMMARY_MARK = "<!-- apad-reporters v1 -->";
/** The labels the workflow keeps, with their colours and descriptions (created when missing). */
export const LABELS: Record<string, [string, string]> = {
  "apad-report": ["1d76db", "A problem report sent by an APAD install"],
  "needs-triage": ["fbca04", "A report not yet reproduced"],
  "confirmed": ["d93f0b", "Reproduced by triage"],
  "cannot-reproduce": ["cccccc", "Not reproduced after a bounded try"],
  "not-apad": ["cccccc", "The fault is not APAD's or the playbook's"],
  "invalid-report": ["e4e669", "Does not match APAD's report format"],
  "regression": ["b60205", "Seen again after the fix"],
  "fixed-unreleased": ["0e8a16", "Fixed on the main branch, not yet released"],
  "released": ["0e8a16", "The fix is in a release"],
};
const STATES = ["needs-triage", "confirmed", "cannot-reproduce", "not-apad", "invalid-report", "fixed-unreleased", "released"];
const labelLook = (name: string): [string, string] => LABELS[name] ?? (name.startsWith("kind:") ? ["c5def5", "Report kind"] : name.startsWith("os:") ? ["bfdadc", "System of a reporter"] : ["ededed", "Newest version a reporter runs"]);

export interface User { login: string; type: string }
export interface Issue { number: number; title: string; body: string; state: "open" | "closed"; user: User; labels: string[]; closed_at: string | null; pull_request: boolean }
export interface Comment { id: number; body: string; user: User; created_at: string }
/** What the workflow asks of GitHub. */
export interface Gh {
  issue(n: number): Promise<Issue | null>;
  comments(n: number): Promise<Comment[]>;
  openReports(): Promise<Issue[]>;
  labels(): Promise<Set<string>>;
  createLabel(name: string, color: string, description: string): Promise<void>;
  addLabels(n: number, names: string[]): Promise<void>;
  removeLabel(n: number, name: string): Promise<void>;
  comment(n: number, body: string): Promise<void>;
  editComment(id: number, body: string): Promise<void>;
  setState(n: number, state: "open" | "closed", reason: "not_planned" | "reopened"): Promise<void>;
}

/** The GitHub REST client: `base` = GITHUB_API_URL, `repo` = owner/name. The token goes only into the header. */
export function restGh(base: string, repo: string, token: string): Gh {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error("GITHUB_REPOSITORY is not owner/name");
  const root = `${base.replace(/\/+$/, "")}/repos/${repo}`;
  const call = async (method: string, path: string, body?: unknown, okMissing = false): Promise<any> => {
    const r = await fetch(root + path, { method, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "apad-reports-workflow", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    if (okMissing && (r.status === 404 || r.status === 422)) return null;
    if (!r.ok) throw new Error(`GitHub answered ${r.status} to ${method} ${path.replace(/\?.*$/, "")}`);
    return r.status === 204 ? null : r.json();
  };
  const pages = async (path: string) => { const out: any[] = []; for (let p = 1; p <= 20; p++) { const j = await call("GET", `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${p}`); if (!Array.isArray(j)) break; out.push(...j); if (j.length < 100) break; } return out; };
  const user = (u: any): User => ({ login: String(u?.login ?? ""), type: String(u?.type ?? "") });
  const toIssue = (j: any): Issue => ({ number: Number(j.number), title: String(j.title ?? ""), body: String(j.body ?? ""), state: j.state === "closed" ? "closed" : "open",
    user: user(j.user), labels: (j.labels ?? []).map((l: any) => String(typeof l === "string" ? l : l?.name ?? "")), closed_at: j.closed_at ?? null, pull_request: !!j.pull_request });
  return {
    issue: async (n) => { const j = await call("GET", `/issues/${n}`, undefined, true); return j ? toIssue(j) : null; },
    comments: async (n) => (await pages(`/issues/${n}/comments`)).map((c) => ({ id: Number(c.id), body: String(c.body ?? ""), user: user(c.user), created_at: String(c.created_at ?? "") })),
    openReports: async () => (await pages(`/issues?state=open&labels=apad-report`)).map(toIssue).filter((i) => !i.pull_request),
    labels: async () => new Set((await pages(`/labels`)).map((l) => String(l.name))),
    createLabel: async (name, color, description) => { await call("POST", `/labels`, { name, color, description }, true); }, // 422: made meanwhile
    addLabels: async (n, names) => { await call("POST", `/issues/${n}/labels`, { labels: names }); },
    removeLabel: async (n, name) => { await call("DELETE", `/issues/${n}/labels/${encodeURIComponent(name)}`, undefined, true); },
    comment: async (n, body) => { await call("POST", `/issues/${n}/comments`, { body }); },
    editComment: async (id, body) => { await call("PATCH", `/issues/comments/${id}`, { body }); },
    setState: async (n, state, reason) => { await call("PATCH", `/issues/${n}`, { state, state_reason: reason }); },
  };
}

/** The vocabularies a body is checked against, in order: the default branch's, then (for a release version) the one
 *  of that release's commit. */
export type Vocabs = (version: string | null) => R.Vocab[];
const versionIn = (body: string) => body.replace(/\r\n/g, "\n").match(/^\| version \| (v\d{4}\.\d{2}\.\d{2}-[0-9a-f]{7}|dev) \|$/m)?.[1] ?? null;
/** A body and its title judged: the fields, or the first refusal's reason (this file's or the schema's fixed text). */
export function judge(title: string, body: string, vocabs: Vocabs): R.Checked<R.Fields> {
  let first: string | null = null;
  for (const v of vocabs(versionIn(body))) {
    const c = R.validate(body, v);
    if (c.ok && R.validTitle(title, c.fields)) return c;
    first ??= c.ok ? "the title is not the report's own" : c.error;
  }
  return { ok: false, error: first ?? "there is no report vocabulary to check it against" };
}
const isBot = (u: User) => u.login === BOT && u.type === "Bot";
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
interface Reporter { login: string; version: string; os: string }
/** Newest version seen: the latest release tag (tags start with their date), else dev. */
export const newest = (vs: string[]) => vs.filter((v) => R.VERSION_RE.test(v)).sort().pop() ?? "dev";
const tally = (xs: string[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([x, k]) => (k > 1 ? `${x} ×${k}` : x)).join(", ");

/** One run: reconcile issue `n` with what its current state says. Returns the decisions taken, one fixed line each. */
export async function reconcile(n: number, gh: Gh, vocabs: Vocabs): Promise<string[]> {
  const did: string[] = [], say = (s: string) => { did.push(`#${n}: ${s}`); };
  const is = await gh.issue(n);
  if (!is || is.pull_request) { say("not an issue: left alone"); return did; }
  if (is.body.replace(/\r\n/g, "\n").split("\n")[0] !== MARK) { say("not a report: left alone"); return did; }
  const have = new Set(is.labels), known = await gh.labels();
  const make = async (x: string) => { if (!known.has(x)) { const [c, d] = labelLook(x); await gh.createLabel(x, c, d); known.add(x); } };
  const add = async (names: string[]) => {
    const want = names.filter((x) => !have.has(x)); if (!want.length) return;
    for (const x of want) await make(x);
    await gh.addLabels(n, want); for (const x of want) have.add(x); say(`labels + ${want.join(" ")}`);
  };
  const drop = async (names: string[]) => { for (const x of names.filter((y) => have.has(y))) { await gh.removeLabel(n, x); have.delete(x); say(`label - ${x}`); } };
  for (const x of Object.keys(LABELS)) await make(x); // the fixed set exists for triage and release tools too
  const comments = await gh.comments(n), ours = (mark: string) => comments.find((c) => isBot(c.user) && c.body.startsWith(mark));
  const c = judge(is.title, is.body, vocabs);
  if (!c.ok) {
    say(`invalid: ${c.error}`);
    await add(["invalid-report"]);
    if (!ours(INVALID_MARK)) { await gh.comment(n, `${INVALID_MARK}\n${INVALID_TEXT}\n`); say("invalid comment"); }
    if (is.state === "open") { await gh.setState(n, "closed", "not_planned"); say("closed"); }
    return did;
  }
  const f = c.fields, sig = c.sig;
  say(`valid report ${sig}`);
  if (ours(DUP_MARK)) { say("closed as a duplicate: followed in the older report"); return did; }
  if (have.has("invalid-report")) { await drop(["invalid-report"]); if (is.state === "closed") { await gh.setState(n, "open", "reopened"); is.state = "open"; say("reopened: valid now"); } }
  // later reporters: valid plus-comments of this signature, and duplicates merged into this issue (the workflow's own marker)
  const reporters: Reporter[] = [{ login: is.user.login, version: f.version, os: f.os }];
  let regressionAt = "";
  for (const cm of comments) {
    if (isBot(cm.user)) {
      const m = cm.body.match(/^<!-- apad-dup v1 issue=\d+ login=(\S+) version=(\S+) os=(\S+) -->/);
      if (m && LOGIN_RE.test(m[1]) && (m[2] === "dev" || R.VERSION_RE.test(m[2])) && (R.OSES as readonly string[]).includes(m[3])) reporters.push({ login: m[1], version: m[2], os: m[3] });
      continue;
    }
    const p = R.validateComment(cm.body);
    if (!p.ok || p.sig !== sig) continue;
    reporters.push({ login: cm.user.login, version: p.fields.version, os: p.fields.os });
    if (p.fields.regression && cm.created_at > regressionAt) regressionAt = cm.created_at;
  }
  // a duplicate of an older open report: merged there, closed here
  if (is.state === "open") {
    const older = (await gh.openReports()).filter((o) => o.number < n).sort((a, b) => a.number - b.number)
      .find((o) => { const oc = judge(o.title, o.body, vocabs); return oc.ok && oc.sig === sig; });
    if (older) {
      const login = LOGIN_RE.test(is.user.login) ? is.user.login : "unknown";
      await gh.comment(older.number, `<!-- apad-dup v1 issue=${n} login=${login} version=${f.version} os=${f.os} -->\nAnother reporter: ${f.version}, ${f.os} (#${n}, closed as a duplicate of this report).\n`);
      await add(["apad-report"]);
      await gh.comment(n, `${DUP_MARK}\nDuplicate of #${older.number}, which has the same report signature (${sig}); it is followed there.\n`);
      await gh.setState(n, "closed", "not_planned");
      say(`duplicate of #${older.number}: merged there, closed`);
      did.push(...await reconcile(older.number, gh, vocabs));
      return did;
    }
  }
  // a regression: reopened when seen again after the issue was closed with a fix
  if (is.state === "closed" && regressionAt && is.closed_at && regressionAt > is.closed_at && (have.has("fixed-unreleased") || have.has("released"))) {
    await gh.setState(n, "open", "reopened"); is.state = "open"; say("reopened: seen again after the fix");
    await drop(["fixed-unreleased", "released"]);
    await add(["regression"]);
  }
  const vNew = newest(reporters.map((r) => r.version));
  await drop([...have].filter((x) => x.startsWith("version:") && x !== `version:${vNew}`));
  await add(["apad-report", `kind:${f.kind}`, ...[...new Set(reporters.map((r) => `os:${r.os}`))].sort(), `version:${vNew}`]);
  if (!STATES.some((s) => have.has(s))) await add(["needs-triage"]);
  // the Reporters summary, kept once there is more than one report of this signature
  const summary = ours(SUMMARY_MARK);
  if (reporters.length > 1 || summary) {
    const text = `${SUMMARY_MARK}\n**Reporters** (kept by the reports workflow; for ordering the work only)\n| reporters | versions | systems |\n|---|---|---|\n| ${new Set(reporters.map((r) => r.login.toLowerCase())).size} | ${tally(reporters.map((r) => r.version))} | ${tally(reporters.map((r) => r.os))} |\n`;
    if (!summary) { await gh.comment(n, text); say("reporters summary made"); }
    else if (summary.body !== text) { await gh.editComment(summary.id, text); say("reporters summary updated"); }
  }
  return did;
}

/** The vocabulary of the commit `hex` (7 hex of a release tag) names in the checkout at `dir`: APAD's files that
 *  `keep` takes, the playbook it points at when that commit is here; null = not in this history or not usable. */
export function vocabAt(dir: string, hex: string, keep: (rel: string) => boolean): R.Vocab | null {
  if (!/^[0-9a-f]{7}$/.test(hex)) return null;
  const r = Bun.spawnSync(["git", "-C", dir, "rev-parse", "--verify", "--quiet", `${hex}^{commit}`], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
  const commit = r.exitCode === 0 ? r.stdout.toString().trim() : "";
  if (!/^[0-9a-f]{40}$/.test(commit)) return null;
  const v = R.parseVocab(R.vocabText(R.headSources(dir, keep, commit)));
  return R.usable(v) ? v : null;
}
/** Vocabularies: `head`, then (with `history`) the one of a release version's commit, made once per version. */
export function vocabsFrom(head: R.Vocab, history: ((hex: string) => R.Vocab | null) | null): Vocabs {
  const memo = new Map<string, R.Vocab | null>();
  return (version) => {
    const hex = history && version && R.VERSION_RE.test(version) ? version.slice(-7) : null;
    if (!hex) return [head];
    if (!memo.has(hex)) memo.set(hex, history!(hex));
    const old = memo.get(hex);
    return old ? [head, old] : [head];
  };
}

if (import.meta.main) {
  const fail = (why: string): never => { console.error(`report-receive: ERROR — ${why}`); process.exit(2); };
  const a = process.argv.slice(2);
  let vocabFile = "", withHistory = false;
  for (let i = 0; i < a.length; i++) { // CQ13: every argument known, before any step
    if (a[i] === "--vocab" && a[i + 1] && !a[i + 1].startsWith("--")) vocabFile = a[++i];
    else if (a[i] === "--history") withHistory = true;
    else fail(`unknown or incomplete argument ${JSON.stringify(a[i].slice(0, 40))} (usage: bun tools/report-receive.ts --vocab FILE [--history])`);
  }
  if (!vocabFile) fail("--vocab FILE is needed (usage: bun tools/report-receive.ts --vocab FILE [--history])");
  let head: R.Vocab | null = null;
  try { head = R.parseVocab(readFileSync(vocabFile, "utf8")); } catch { fail("the vocabulary file could not be read"); }
  if (!R.usable(head!)) fail("the vocabulary file holds no usable vocabulary");
  const eventName = process.env.GITHUB_EVENT_NAME ?? "", eventPath = process.env.GITHUB_EVENT_PATH ?? "", repo = process.env.GITHUB_REPOSITORY ?? "", token = process.env.GITHUB_TOKEN ?? "";
  if (eventName !== "issues" && eventName !== "issue_comment") { console.log("report-receive: OK — not an issues or issue_comment event: nothing to do"); process.exit(0); }
  if (!eventPath || !repo || !token) fail("GITHUB_EVENT_PATH, GITHUB_REPOSITORY and GITHUB_TOKEN are needed");
  let n = NaN;
  try { n = Number(JSON.parse(readFileSync(eventPath, "utf8"))?.issue?.number); } catch { fail("the event file could not be read"); }
  if (!Number.isSafeInteger(n) || n <= 0) fail("the event names no issue");
  const dir = resolve(import.meta.dir, "..");
  let history: ((hex: string) => R.Vocab | null) | null = null;
  if (withHistory) {
    const L = await import("../server/layout"), entries = L.programList(dir).filter((e) => e.tag === "program");
    history = (hex) => vocabAt(dir, hex, (rel) => !!L.covered(rel, entries));
  }
  try {
    const did = await reconcile(n, restGh(process.env.GITHUB_API_URL || "https://api.github.com", repo, token), vocabsFrom(head!, history));
    for (const l of did) console.log(`report-receive: ${l}`);
    console.log(`report-receive: OK — #${n}`);
  } catch (e) { fail(String((e as Error)?.message ?? e).slice(0, 300)); }
}
