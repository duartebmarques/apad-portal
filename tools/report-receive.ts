// bun tools/report-receive.ts --vocab FILE [--history] — SPEC D123 (f): the receiving side of problem reports, run by
// .github/workflows/reports.yml on an `issues` or `issue_comment` event (one issue), or on `workflow_dispatch` and the
// daily `schedule` (the sweep: every open issue whose body starts with the report marker), on the repository's own
// code at its default branch. Everything it reads from an issue is hostile input: the event file ($GITHUB_EVENT_PATH)
// gives only the issue number; the issue and its comments are then read afresh from the API and judged only by
// server/report-schema.ts. No text of an issue or comment is ever executed, put into a command line, echoed into a
// comment or printed to the log; the run log names issue numbers and this file's own fixed reasons. A label is made
// only from a closed set (the fixed labels, `kind:` and `os:` of the schema's lists) or a release tag of this checkout.
// Each run reconciles the whole issue from its current state (idempotent: a run GitHub drops or repeats loses
// nothing, the next one or the sweep decides the same; on a consistent repository the sweep writes nothing):
//  - not a report (first line is not a report marker, v1 or v2) → left alone;
//  - invalid body, or a title that is not the body's own → label invalid-report, one fixed comment, closed; the
//    reports merged into it are released (below);
//  - valid → labels apad-report, kind:<kind>, os:<each system seen>, version:<newest release seen> (only versions that
//    are release tags of this checkout; none otherwise); kind:/os:/version: labels the state does not justify are
//    removed; needs-triage while it carries no state label;
//  - one made valid again loses invalid-report; it is reopened only when the workflow itself closed it last and no
//    closing state label (fixed-unreleased, released, not-apad, cannot-reproduce, withdrawn) is set: a maintainer's
//    close stays;
//  - withdrawn (a maintainer's closing label that says nothing about the problem, such as a test report): a closing
//    label like the others, never a merge target (an open withdrawn one neither), and the reports merged into it are
//    released to be followed on their own; installs treat it as no issue (server/reports.ts);
//  - closed by an account that is neither the workflow nor one with write permission, with no closing state label →
//    reopened with a fixed comment, once per close (a stranger cannot bury a report). Only a clear answer reopens
//    (GitHub gives the closer's permission as read or none); when the permission cannot be read (an error, a refusal,
//    an answer of another shape) nothing is done and one fixed line says so: the issue's next event, or the sweep
//    (which also visits closed reports with no closing label), asks again;
//  - an older OPEN report with the same signature → there a comment naming the other reporter's version and system
//    (once per issue), here a fixed comment linking it, and this one closed;
//  - merged reports stay merged only while the issue they went to holds a valid report of their signature: when it
//    becomes invalid or changes signature, each merged one is released (its merge comments marked, reopened) and
//    reconciled in number order, so the lowest becomes the main report and the others merge into it again;
//  - a valid later-reporter comment (apad-report-plus, same signature and format) counts in the "Reporters" summary comment
//    (distinct logins, versions, systems: for ordering the work only; never `confirmed`); one summary is kept (the
//    oldest; later ones from concurrent runs are deleted);
//  - such a comment marked "seen again after the fix", made after the issue was closed with fixed-unreleased or
//    released (and not withdrawn) → labels regression and needs-triage only; reopening is the maintainers' triage
//    decision; on a withdrawn one it does nothing (no fix was claimed).
// Writes: in every step of several writes, the state that makes a run take that step again is removed last, so a run
// that fails between two writes is finished by the next run of the issue or by the sweep (an open issue); only label
// drift on a closed issue waits for that issue's next event.
// Paging: issues, comments and labels are read 100 a page, at most 20 pages (2000). Past that, open reports beyond
// the first 2000 are not seen as older duplicates nor swept, comments beyond an issue's first 2000 are not counted,
// and a label beyond the first 2000 is created again (GitHub refuses it, which is ignored).
// The vocabulary: FILE = the one of the checked-out default branch (`bun server/report-schema.ts --vocab`). With
// --history, a body refused by it is checked again against the vocabulary of the release commit its version names
// (the 7 hex of the tag), made from this checkout's history.
// Sign-in: GITHUB_TOKEN (the workflow's own token: issues write, contents read), only in the Authorization header to
// GITHUB_API_URL. Same code on Linux and Windows.
import { limit } from "../server/testswitch";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as R from "../server/report-schema";

export const BOT = "github-actions[bot]";
export const INVALID_MARK = "<!-- apad-receive invalid v1 -->";
export const INVALID_TEXT = "This report does not match APAD's report format, so it was closed.";
export const DUP_MARK = "<!-- apad-receive duplicate v1 -->";
export const UNMERGED_MARK = "<!-- apad-receive unmerged v1 -->";
export const UNDUP_MARK = "<!-- apad-undup v1 -->";
export const REOPEN_MARK = "<!-- apad-receive reopened v1";
export const REOPEN_TEXT = "Reopened: a problem report is closed by the maintainers once it is triaged or fixed.";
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
  "withdrawn": ["cccccc", "Taken down by the maintainers; says nothing about the problem"],
};
const STATES = ["needs-triage", "confirmed", "cannot-reproduce", "not-apad", "invalid-report", "fixed-unreleased", "released", "withdrawn"];
/** State labels a maintainer closes a report with: a close carrying one is never undone by the workflow. */
const CLOSING = ["fixed-unreleased", "released", "not-apad", "cannot-reproduce", "withdrawn"];
export const WITHDRAWN = "withdrawn";
const labelLook = (name: string): [string, string] => LABELS[name] ?? (name.startsWith("kind:") ? ["c5def5", "Report kind"] : name.startsWith("os:") ? ["bfdadc", "System of a reporter"] : ["ededed", "Newest release a reporter runs"]);

export interface User { login: string; type: string }
export interface Issue { number: number; title: string; body: string; state: "open" | "closed"; user: User; labels: string[]; closed_at: string | null; closed_by: User | null; pull_request: boolean }
export interface Comment { id: number; body: string; user: User; created_at: string }
/** What the workflow asks of GitHub. */
export interface Gh {
  issue(n: number): Promise<Issue | null>;
  comments(n: number): Promise<Comment[]>;
  /** open issues labelled apad-report */
  openReports(): Promise<Issue[]>;
  /** every open issue (the sweep) */
  openIssues(): Promise<Issue[]>;
  /** closed issues labelled apad-report (the sweep looks again at those closed without a closing label) */
  closedReports(): Promise<Issue[]>;
  labels(): Promise<Set<string>>;
  createLabel(name: string, color: string, description: string): Promise<void>;
  addLabels(n: number, names: string[]): Promise<void>;
  removeLabel(n: number, name: string): Promise<void>;
  comment(n: number, body: string): Promise<void>;
  editComment(id: number, body: string): Promise<void>;
  deleteComment(id: number): Promise<void>;
  setState(n: number, state: "open" | "closed", reason: "not_planned" | "reopened"): Promise<void>;
  /** may this login write to the repository? null when it cannot be told (an error or an answer of another shape) */
  canWrite(login: string): Promise<boolean | null>;
}
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/** The GitHub REST client: `base` = GITHUB_API_URL, `repo` = owner/name. The token goes only into the header. */
export function restGh(base: string, repo: string, token: string): Gh {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error("GITHUB_REPOSITORY is not owner/name");
  const root = `${base.replace(/\/+$/, "")}/repos/${repo}`;
  const call = async (method: string, path: string, body?: unknown, okMissing = false): Promise<any> => {
    const r = await fetch(root + path, { method, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "apad-reports-workflow", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(limit(30000)) });
    if (okMissing && (r.status === 404 || r.status === 422)) return null;
    if (!r.ok) throw new Error(`GitHub answered ${r.status} to ${method} ${path.replace(/\?.*$/, "")}`);
    return r.status === 204 ? null : r.json();
  };
  const pages = async (path: string) => { const out: any[] = []; for (let p = 1; p <= 20; p++) { const j = await call("GET", `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${p}`); if (!Array.isArray(j)) break; out.push(...j); if (j.length < 100) break; } return out; };
  const user = (u: any): User => ({ login: String(u?.login ?? ""), type: String(u?.type ?? "") });
  const toIssue = (j: any): Issue => ({ number: Number(j.number), title: String(j.title ?? ""), body: String(j.body ?? ""), state: j.state === "closed" ? "closed" : "open",
    user: user(j.user), labels: (j.labels ?? []).map((l: any) => String(typeof l === "string" ? l : l?.name ?? "")), closed_at: j.closed_at ?? null, closed_by: j.closed_by ? user(j.closed_by) : null, pull_request: !!j.pull_request });
  return {
    issue: async (n) => { const j = await call("GET", `/issues/${n}`, undefined, true); return j ? toIssue(j) : null; },
    comments: async (n) => (await pages(`/issues/${n}/comments`)).map((c) => ({ id: Number(c.id), body: String(c.body ?? ""), user: user(c.user), created_at: String(c.created_at ?? "") })),
    openReports: async () => (await pages(`/issues?state=open&labels=apad-report`)).map(toIssue).filter((i) => !i.pull_request),
    openIssues: async () => (await pages(`/issues?state=open`)).map(toIssue).filter((i) => !i.pull_request),
    closedReports: async () => (await pages(`/issues?state=closed&labels=apad-report`)).map(toIssue).filter((i) => !i.pull_request),
    labels: async () => new Set((await pages(`/labels`)).map((l) => String(l.name))),
    createLabel: async (name, color, description) => { await call("POST", `/labels`, { name, color, description }, true); }, // 422: made meanwhile
    addLabels: async (n, names) => { await call("POST", `/issues/${n}/labels`, { labels: names }); },
    removeLabel: async (n, name) => { await call("DELETE", `/issues/${n}/labels/${encodeURIComponent(name)}`, undefined, true); },
    comment: async (n, body) => { await call("POST", `/issues/${n}/comments`, { body }); },
    editComment: async (id, body) => { await call("PATCH", `/issues/comments/${id}`, { body }); },
    deleteComment: async (id) => { await call("DELETE", `/issues/comments/${id}`, undefined, true); },
    setState: async (n, state, reason) => { await call("PATCH", `/issues/${n}`, { state, state_reason: reason }); },
    canWrite: async (login) => {
      if (!LOGIN_RE.test(login)) return null; // (GitHub gives no login of another shape: not an answer)
      let j: any; try { j = await call("GET", `/collaborators/${login}/permission`); } catch { return null; } // a refusal (403, 404), an error, no answer
      const p = j?.permission; // the legacy base roles: admin, write (maintain too), read (triage too), none
      return p === "admin" || p === "write" ? true : p === "read" || p === "none" ? false : null;
    },
  };
}

/** The vocabularies a body is checked against, in order: the default branch's, then (for a release version) the one
 *  of that release's commit. */
export type Vocabs = (version: string | null) => R.Vocab[];
const versionIn = (body: string) => body.replace(/\r\n/g, "\n").match(new RegExp(`^\\| version \\| (${R.TAG}|dev) \\|$`, "m"))?.[1] ?? null;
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
/** A later reporter's comment on the report `c`: its fields, or null (another signature, the other format, not valid). */
export function plusOf(body: string, c: { sig: string; fields: R.Fields }, vocabs: Vocabs): (Record<string, string> & { regression: boolean }) | null {
  for (const v of vocabs(versionIn(body))) { const p = R.validateComment(body, v); if (p.ok && p.sig === c.sig && p.format === (R.isSeen(c.fields.kind) ? 2 : 1)) return p.fields; }
  return null;
}
export const isBot = (u: User | null) => !!u && u.login === BOT && u.type === "Bot";
interface Reporter { login: string; version: string; os: string }
/** The newest of these versions that is a release tag of this checkout, else null. */
export const newest = (vs: string[], isTag: (v: string) => boolean) => R.newestVersion(vs.filter(isTag)) ?? null;
const tally = (xs: string[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([x, k]) => (k > 1 ? `${x} ×${k}` : x)).join(", ");
export const DUP_RE = /^<!-- apad-dup v1 issue=(\d+) login=(\S+) version=(\S+) os=(\S+) sig=(v1-[0-9a-f]{12}) -->/;

/** What a run works with: GitHub, the vocabularies, the release tags of this checkout. */
export interface Ctx { gh: Gh; vocabs: Vocabs; isTag: (version: string) => boolean; known?: Set<string> }
const isReport = (body: string) => (R.MARKS as readonly string[]).includes(body.replace(/\r\n/g, "\n").split("\n")[0]);

/** One run: reconcile issue `n` with what its current state says. Returns the decisions taken, one fixed line each. */
export async function reconcile(n: number, ctx: Ctx, depth = 0): Promise<string[]> {
  const { gh, vocabs } = ctx, did: string[] = [], say = (s: string) => { did.push(`#${n}: ${s}`); };
  if (depth > 4) { say("left for the next run (too many linked reports in one run)"); return did; }
  const is = await gh.issue(n);
  if (!is || is.pull_request) { say("not an issue: left alone"); return did; }
  if (!isReport(is.body)) { say("not a report: left alone"); return did; }
  const have = new Set(is.labels), known = (ctx.known ??= await gh.labels());
  const make = async (x: string) => { if (!known.has(x)) { const [c, d] = labelLook(x); await gh.createLabel(x, c, d); known.add(x); } };
  const add = async (names: string[]) => {
    const want = names.filter((x) => !have.has(x)); if (!want.length) return;
    for (const x of want) await make(x);
    await gh.addLabels(n, want); for (const x of want) have.add(x); say(`labels + ${want.join(" ")}`);
  };
  const drop = async (names: string[]) => { for (const x of names.filter((y) => have.has(y))) { await gh.removeLabel(n, x); have.delete(x); say(`label - ${x}`); } };
  for (const x of Object.keys(LABELS)) await make(x); // the fixed set exists for triage and release tools too
  const comments = await gh.comments(n), ours = (mark: string) => comments.filter((c) => isBot(c.user) && c.body.startsWith(mark));
  // the reports merged into this one (the workflow's own merge comments; a race may have made two for one issue:
  // the reporter counts once, every record is handled)
  const merged = new Map<number, { ids: number[]; r: Reporter; sig: string }>();
  for (const cm of ours("<!-- apad-dup v1 ")) {
    const m = cm.body.match(DUP_RE); if (!m) continue;
    const had = merged.get(Number(m[1])); if (had) { had.ids.push(cm.id); continue; }
    if (LOGIN_RE.test(m[2]) && (m[3] === "dev" || R.VERSION_RE.test(m[3])) && (R.OSES as readonly string[]).includes(m[4])) merged.set(Number(m[1]), { ids: [cm.id], r: { login: m[2], version: m[3], os: m[4] }, sig: m[5] });
  }
  /** Release the merged reports whose signature this issue no longer holds (all when `keep` is null), then reconcile
   *  them in number order: the lowest becomes the main report, the others merge into it again. Writes in an order
   *  whose every prefix a later run finishes: #m's own duplicate comments first, then #m reopened, and the record on
   *  this issue (what makes a run release #m) last. */
  const release = async (keep: string | null) => {
    const out = [...merged].filter(([, x]) => x.sig !== keep).sort((a, b) => a[0] - b[0]);
    for (const [m, x] of out) {
      for (const dup of (await gh.comments(m)).filter((c) => isBot(c.user) && c.body.startsWith(DUP_MARK))) await gh.editComment(dup.id, `${UNMERGED_MARK}\nReopened: #${n} no longer holds this report.\n`);
      const mi = await gh.issue(m);
      if (mi && mi.state === "closed" && isBot(mi.closed_by) && !CLOSING.some((s) => mi.labels.includes(s))) await gh.setState(m, "open", "reopened");
      for (const id of x.ids) await gh.editComment(id, `${UNDUP_MARK}\nNo longer followed here: #${m} is followed on its own again.\n`);
      say(`released #${m}`);
    }
    for (const [m] of out) did.push(...await reconcile(m, ctx, depth + 1));
  };
  const c = judge(is.title, is.body, vocabs);
  if (!c.ok) {
    say(`invalid: ${c.error}`);
    await add(["invalid-report"]);
    if (!ours(INVALID_MARK).length) { await gh.comment(n, `${INVALID_MARK}\n${INVALID_TEXT}\n`); say("invalid comment"); }
    await release(null); // while this issue is still open, so the sweep finishes a release a failed run left half-done
    if (is.state === "open") { await gh.setState(n, "closed", "not_planned"); say("closed"); }
    return did;
  }
  const f = c.fields, sig = c.sig, closing = () => CLOSING.some((s) => have.has(s));
  say(`valid report ${sig}`);
  if (ours(DUP_MARK).length) { // merged into another report: stays closed (also after a run that stopped half-way)
    if (is.state === "open") { await gh.setState(n, "closed", "not_planned"); say("closed again: merged into another report"); }
    return did;
  }
  if (have.has("invalid-report")) { // reopened first, the label (what makes a run reopen) dropped last
    if (is.state === "closed" && isBot(is.closed_by) && !closing()) { await gh.setState(n, "open", "reopened"); is.state = "open"; say("reopened: valid now"); }
    await drop(["invalid-report"]);
  }
  // closed by someone who may not close reports (a stranger burying one): reopened, once per close
  if (is.state === "closed" && !closing() && !have.has("invalid-report") && !isBot(is.closed_by)) {
    const mark = `${REOPEN_MARK} closed_at=${String(is.closed_at).replace(/[^0-9TZ:.-]/g, "")} -->`;
    // the comment records the decision for this close; a run that stopped after it finishes the reopening
    const decided = ours(mark).length > 0;
    const may = decided ? false : is.closed_by ? await gh.canWrite(is.closed_by.login) : null;
    if (may === null) say("left closed: the closer's permission could not be read; asked again at the next run");
    else if (!may) {
      if (!decided) await gh.comment(n, `${mark}\n${REOPEN_TEXT}\n`);
      await gh.setState(n, "open", "reopened"); is.state = "open"; say("reopened: closed by an account that does not triage reports");
    }
  }
  const gone = have.has(WITHDRAWN); // withdrawn: nothing stays merged into it
  await release(gone ? null : sig);
  for (const [m] of [...merged].filter(([, x]) => gone || x.sig !== sig)) merged.delete(m);
  // later reporters: valid plus-comments of this signature, and the reports merged here
  const reporters: Reporter[] = [{ login: is.user.login, version: f.version, os: f.os }, ...[...merged.values()].map((x) => x.r)];
  let regressionAt = "";
  for (const cm of comments) {
    if (isBot(cm.user)) continue;
    const p = plusOf(cm.body, { sig, fields: f }, vocabs);
    if (!p) continue;
    reporters.push({ login: cm.user.login, version: p.version, os: p.os });
    if (p.regression && cm.created_at > regressionAt) regressionAt = cm.created_at;
  }
  // a duplicate of an older open report: merged there, closed here
  if (is.state === "open") {
    const older = (await gh.openReports()).filter((o) => o.number < n && !o.labels.includes(WITHDRAWN)).sort((a, b) => a.number - b.number)
      .find((o) => { const oc = judge(o.title, o.body, vocabs); return oc.ok && oc.sig === sig; });
    if (older) {
      const login = LOGIN_RE.test(is.user.login) ? is.user.login : "unknown";
      if (!(await gh.comments(older.number)).some((cm) => isBot(cm.user) && cm.body.startsWith(`<!-- apad-dup v1 issue=${n} `)))
        await gh.comment(older.number, `<!-- apad-dup v1 issue=${n} login=${login} version=${f.version} os=${f.os} sig=${sig} -->\nAnother reporter: ${f.version}, ${f.os} (#${n}, closed as a duplicate of this report).\n`);
      await add(["apad-report"]);
      // another run (the sweep) may have merged it meanwhile: read again just before writing
      if (!(await gh.comments(n)).some((cm) => isBot(cm.user) && cm.body.startsWith(DUP_MARK))) await gh.comment(n, `${DUP_MARK}\nDuplicate of #${older.number}, which has the same report signature (${sig}); it is followed there.\n`);
      await gh.setState(n, "closed", "not_planned");
      say(`duplicate of #${older.number}: merged there, closed`);
      did.push(...await reconcile(older.number, ctx, depth + 1));
      return did;
    }
  }
  // seen again after the fix: marked for triage (reopening is the maintainers' decision)
  const regression = is.state === "closed" && !!regressionAt && !!is.closed_at && regressionAt > is.closed_at && (have.has("fixed-unreleased") || have.has("released")) && !have.has(WITHDRAWN); // (withdrawn: there was no fix)
  if (regression) await add(["regression", "needs-triage"]);
  const vNew = newest(reporters.map((r) => r.version), ctx.isTag), kinds = [`kind:${f.kind}`], oses = [...new Set(reporters.map((r) => `os:${r.os}`))].sort();
  await drop([...have].filter((x) => (x.startsWith("version:") && x !== `version:${vNew}`) || (x.startsWith("kind:") && !kinds.includes(x)) || (x.startsWith("os:") && !oses.includes(x))));
  await add(["apad-report", ...kinds, ...oses, ...(vNew ? [`version:${vNew}`] : [])]);
  if (!STATES.some((s) => have.has(s))) await add(["needs-triage"]);
  // the Reporters summary, kept once there is more than one report of this signature; one only (the oldest)
  let summaries = ours(SUMMARY_MARK).sort((a, b) => a.id - b.id);
  if (reporters.length > 1 || summaries.length) {
    const text = `${SUMMARY_MARK}\n**Reporters** (kept by the reports workflow; for ordering the work only)\n| reporters | versions | systems |\n|---|---|---|\n| ${new Set(reporters.map((r) => r.login.toLowerCase())).size} | ${tally(reporters.map((r) => r.version))} | ${tally(reporters.map((r) => r.os))} |\n`;
    if (!summaries.length) {
      await gh.comment(n, text); say("reporters summary made");
      summaries = (await gh.comments(n)).filter((cm) => isBot(cm.user) && cm.body.startsWith(SUMMARY_MARK)).sort((a, b) => a.id - b.id); // a concurrent run may have made one too
    } else if (summaries[0].body !== text) { await gh.editComment(summaries[0].id, text); say("reporters summary updated"); }
    for (const extra of summaries.slice(1)) { await gh.deleteComment(extra.id); say("extra reporters summary deleted"); }
  }
  return did;
}

/** The sweep: every open issue whose body starts with the report marker, then the closed reports closed by someone
 *  other than the workflow with no closing label (a close whose closer's permission could not be read before),
 *  reconciled in number order. */
export async function sweep(ctx: Ctx): Promise<string[]> {
  const did: string[] = [];
  for (const i of (await ctx.gh.openIssues()).filter((x) => isReport(x.body)).sort((a, b) => a.number - b.number)) did.push(...await reconcile(i.number, ctx));
  for (const i of (await ctx.gh.closedReports()).filter((x) => isReport(x.body) && !isBot(x.closed_by) && !CLOSING.some((s) => x.labels.includes(s)) && !x.labels.includes("invalid-report")).sort((a, b) => a.number - b.number)) did.push(...await reconcile(i.number, ctx));
  return did;
}

/** The vocabulary of the commit `hex` (7 hex of a date tag, or `refs/tags/<tag>` of a version number) names in the checkout at `dir`: APAD's files that
 *  `keep` takes, the playbook it points at when that commit is here; null = not in this history or not usable. */
export function vocabAt(dir: string, hex: string, keep: (rel: string) => boolean): R.Vocab | null {
  if (!/^[0-9a-f]{7}$/.test(hex) && !(hex.startsWith("refs/tags/") && R.VERSION_RE.test(hex.slice(10)))) return null;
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
    const hex = history && version && R.VERSION_RE.test(version) ? (R.numbered(version) ? `refs/tags/${version}` : version.slice(-7)) : null;
    if (!hex) return [head];
    if (!memo.has(hex)) memo.set(hex, history!(hex));
    const old = memo.get(hex);
    return old ? [head, old] : [head];
  };
}
/** The release tags of the checkout at `dir` (`v…` tags of the release format). */
export function releaseTags(dir: string): Set<string> {
  const r = Bun.spawnSync(["git", "-C", dir, "tag", "--list", "v*"], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
  return new Set((r.exitCode === 0 ? r.stdout.toString() : "").split(/\r?\n/).filter((t) => R.VERSION_RE.test(t)));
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
  const swept = eventName === "workflow_dispatch" || eventName === "schedule";
  if (!swept && eventName !== "issues" && eventName !== "issue_comment") { console.log("report-receive: OK — not an event this workflow handles: nothing to do"); process.exit(0); }
  if (!repo || !token || (!swept && !eventPath)) fail("GITHUB_REPOSITORY, GITHUB_TOKEN and (for an issue event) GITHUB_EVENT_PATH are needed");
  let n = NaN;
  if (!swept) {
    try { n = Number(JSON.parse(readFileSync(eventPath, "utf8"))?.issue?.number); } catch { fail("the event file could not be read"); }
    if (!Number.isSafeInteger(n) || n <= 0) fail("the event names no issue");
  }
  const dir = resolve(import.meta.dir, "..");
  let history: ((hex: string) => R.Vocab | null) | null = null;
  if (withHistory) {
    const L = await import("../server/layout"), entries = L.programList(dir).filter((e) => e.tag === "program");
    history = (hex) => vocabAt(dir, hex, (rel) => !!L.covered(rel, entries));
  }
  const tags = releaseTags(dir);
  const ctx: Ctx = { gh: restGh(process.env.GITHUB_API_URL || "https://api.github.com", repo, token), vocabs: vocabsFrom(head!, history), isTag: (v) => tags.has(v) };
  try {
    const did = swept ? await sweep(ctx) : await reconcile(n, ctx);
    for (const l of did) console.log(`report-receive: ${l}`);
    console.log(`report-receive: OK — ${swept ? `sweep, ${did.length} line(s)` : `#${n}`}`);
  } catch (e) { fail(String((e as Error)?.message ?? e).slice(0, 300)); }
}
