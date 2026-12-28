// SPEC D123 (g, h): the development side of problem reports — developer and agent tooling only, never named in
// user-facing text. `./apad reports list|show|label|close` (tools/reports-cli.ts) and the release tool's report lines
// (tools/release.ts) use this file.
//  list   open `apad-report` issues of APAD's and the playbook's repositories (and closed ones carrying `regression`),
//         one line each: number, repository, state labels, signature, kind, reporters, newest version, systems; ordered
//         by distinct reporters, then newest version; at most 10, then "and N more".
//  show   one issue's validated fields only. Issue and comment text is hostile data: it is never executed, followed or
//         printed; only what passes server/report-schema.ts's validator is printed, label names only of the label
//         grammar, and comments are counted, never shown. Beside a report without an error: what the table of flows says at
//         the reported version against what was seen, and where to look first (tools/report-explain.ts).
//  label  confirmed | cannot-reproduce [--close] | not-apad --reason TEXT (closed with that one line) |
//         withdrawn [--reason TEXT] (closed with a fixed line: a test report, or one taken down for a reason that says
//         nothing about the problem; installs treat it as no issue, the release lines never name it).
//  close  `close <ref> --commit <sha>`: the fix commit must be on an origin branch of the component's own git folder;
//         posts `<!-- apad-fixed v1 sig=… commit=… -->` "Fixed by <sha>.", labels `fixed-unreleased` and closes. Commits
//         carry the trailer `Fixes-report: <repo>#<n>`, never a closing keyword.
//  comment  `comment <ref> --text-file <file> [--yes <code>]`: the maintainer's own words on an issue of the two repositories (a
//         report or not). It shows the whole text first and posts it only with --yes and the code shown beside that text; never from an install, never a text
//         that fails the leak check or that APAD's programs would read as a mark of their own.
//  release  fixedForRelease / suppressedSince / markReleased: the `Fixes reports:` and `Suppressed reports:` lines and
//         the "Released in <tag>" comments with the `released` label.
// Sign-in: GH_TOKEN or GITHUB_TOKEN, else the GitHub CLI's login (as the release tool); none = read-only (list, show).
// Writes need a sign-in with write access to the repository (asked of GitHub: the repository's `permissions`).
// The token goes only into the Authorization header (server/github.ts api(), which honours APAD_NO_FETCH and, in a
// test run, APAD_TEST_GITHUB_API). Test switches (APAD_TEST=1 only): APAD_TEST_REPORT_REPOS="apad,playbook" (owner/name
// each), APAD_TEST_REPORT_VOCAB=<file>, APAD_TEST_REPORT_GIT=<git folder> (for both components), APAD_TEST_GH.
// Same code on Linux and Windows (git and the API only).
import { createHash } from "node:crypto";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { api, type Answer } from "../server/github";
import { auth, type Auth } from "../server/release";
import { APAD_DIR, covered, kind as folderKind, programList } from "../server/layout";
import { originRepo } from "../server/reports";
import { reportVocab } from "../server/faults";
import { testSwitch } from "../server/testswitch";
import * as R from "../server/report-schema";
import { findNotes, loadNotes, localValues, PUBLIC_HINT, Scanner } from "./leak-check";
import { explain } from "./report-explain";
import { DUP_RE, isBot, judge, plusOf, vocabAt, vocabsFrom, type Vocabs } from "./report-receive";

export const PLAYBOOK_DIR = join(APAD_DIR, "agentic-pipeline-playbook");
export const FIXED_MARK = "<!-- apad-fixed v1 ";
export const MAINTAINER = ["OWNER", "MEMBER", "COLLABORATOR"];
const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,49}$/, LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/, REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const RELEASED_RE = new RegExp(`^Released in (${R.TAG})( \\(pre-release\\))?\\s*$`, "m");
const FIXED_RE = /^<!-- apad-fixed v1 sig=(v1-[0-9a-f]{12}) commit=([0-9a-f]{40}) -->$/m;
export type Component = "apad" | "playbook";

// ---------------- where and who ----------------
/** The two repositories reports go to: APAD's (this checkout's origin) and the playbook's (its origin). */
export function repos(): Record<Component, string> {
  const t = testSwitch("APAD_TEST_REPORT_REPOS");
  if (t) { const [a, p] = t.split(","); return { apad: REPO_RE.test(a ?? "") ? a : "", playbook: REPO_RE.test(p ?? "") ? p : "" }; }
  return { apad: originRepo(APAD_DIR, APAD_DIR), playbook: originRepo(PLAYBOOK_DIR, APAD_DIR) };
}
/** The git folder of a component (where its fix commits are). */
export const gitDir = (c: Component) => testSwitch("APAD_TEST_REPORT_GIT") ?? (c === "apad" ? APAD_DIR : PLAYBOOK_DIR);
/** The developer's sign-in: GH_TOKEN / GITHUB_TOKEN, else the GitHub CLI's (a test run: only APAD_TEST_GH's stand-in). */
export function signIn(): Auth | null {
  const env = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
  if (env) return { token: env, from: "settings" };
  if (process.env.APAD_TEST === "1") { const g = testSwitch("APAD_TEST_GH"); return !g || g === "none" ? null : auth("", [g]); }
  return auth("");
}
/** The vocabularies a report body is judged by: this checkout's, then the one of the release its version names. */
export function vocabs(): Vocabs | null {
  const f = testSwitch("APAD_TEST_REPORT_VOCAB");
  let head: R.Vocab | null = null;
  try { head = f ? R.parseVocab(readFileSync(f, "utf8")) : reportVocab(APAD_DIR); } catch { head = null; }
  if (!head || !R.usable(head)) return null;
  const entries = programList(APAD_DIR).filter((e) => e.tag === "program");
  return vocabsFrom(head, f ? null : (hex) => vocabAt(APAD_DIR, hex, (rel) => !!covered(rel, entries)));
}

/** The table of flows a report is explained by: that of the release it names, where this checkout has it, else this checkout's. */
export function tableOf(body: string, version: string, vs: Vocabs): { flows: R.Vocab["flows"]; from: string } {
  const [head, old] = vs(version);
  if (old && R.validate(body, old).ok) return { flows: old.flows, from: `the table of ${version}` };
  return { flows: head.flows, from: version === "dev" ? "this checkout's table; the report is from a development checkout" : `this checkout's table; that of ${version} is not here` };
}

// ---------------- GitHub ----------------
export interface GhIssue { n: number; title: string; body: string; state: "open" | "closed"; labels: string[]; login: string; closedAt: string }
export interface GhComment { id: number; body: string; login: string; bot: boolean; assoc: string }
const toIssue = (j: any): GhIssue => ({ n: Number(j?.number), title: String(j?.title ?? ""), body: String(j?.body ?? ""), state: j?.state === "closed" ? "closed" : "open",
  labels: (Array.isArray(j?.labels) ? j.labels : []).map((l: any) => String(typeof l === "string" ? l : l?.name ?? "")), login: String(j?.user?.login ?? ""), closedAt: String(j?.closed_at ?? "") });
const toComment = (c: any): GhComment => ({ id: Number(c?.id) || 0, body: String(c?.body ?? ""), login: String(c?.user?.login ?? ""), bot: isBot({ login: String(c?.user?.login ?? ""), type: String(c?.user?.type ?? "") }), assoc: String(c?.author_association ?? "") });
/** One plain sentence for an answer that is not the one asked for. */
export function why(r: Answer, what: string): string {
  if (!r.ok) return `${r.why} (${what})`;
  if (r.status === 401) return `GitHub did not accept the sign-in (${what}).`;
  if (r.status === 403) return `GitHub refused ${what} (no right, or the rate limit).`;
  if (r.status === 404) return `GitHub has no ${what} (or it is private).`;
  return `GitHub answered ${what} with HTTP ${r.status}.`;
}
type Got<T> = { ok: true; v: T } | { ok: false; error: string };
async function pages(path: string, a: Auth | null, what: string, max = 10): Promise<Got<any[]>> {
  const out: any[] = [];
  for (let p = 1; p <= max; p++) {
    const r = await api("GET", `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${p}`, a);
    if (!r.ok || r.status !== 200 || !Array.isArray(r.json)) return { ok: false, error: why(r, what) };
    out.push(...r.json); if (r.json.length < 100) break;
  }
  return { ok: true, v: out };
}
export async function issues(repo: string, a: Auth | null, q: { state: "open" | "closed"; labels: string; since?: string }): Promise<Got<GhIssue[]>> {
  const g = await pages(`/repos/${repo}/issues?state=${q.state}&labels=${encodeURIComponent(q.labels)}${q.since ? `&since=${encodeURIComponent(q.since)}` : ""}`, a, `the issues of ${repo}`);
  return g.ok ? { ok: true, v: g.v.filter((j) => j && !j.pull_request && Number.isSafeInteger(j.number)).map(toIssue) } : g;
}
export async function comments(repo: string, n: number, a: Auth | null): Promise<Got<GhComment[]>> {
  const g = await pages(`/repos/${repo}/issues/${n}/comments`, a, `the comments of ${repo}#${n}`);
  return g.ok ? { ok: true, v: g.v.map(toComment) } : g;
}
export async function issue(repo: string, n: number, a: Auth | null): Promise<Got<GhIssue | null>> {
  const r = await api("GET", `/repos/${repo}/issues/${n}`, a);
  if (r.ok && r.status === 404) return { ok: true, v: null };
  if (!r.ok || r.status !== 200) return { ok: false, error: why(r, `${repo}#${n}`) };
  return { ok: true, v: r.json?.pull_request ? null : toIssue(r.json) };
}
/** May this sign-in write to `repo`? (the repository's `permissions` as GitHub gives them to the signed-in account) */
export async function canWrite(repo: string, a: Auth | null): Promise<Got<boolean>> {
  if (!a) return { ok: true, v: false };
  const r = await api("GET", `/repos/${repo}`, a);
  if (!r.ok || r.status !== 200) return { ok: false, error: why(r, `the repository ${repo}`) };
  const p = r.json?.permissions; return { ok: true, v: p?.push === true || p?.maintain === true || p?.admin === true };
}
async function write(method: string, path: string, a: Auth, body: unknown, what: string, okMissing = false): Promise<string | null> {
  const r = await api(method, path, a, body);
  if (r.ok && ((r.status >= 200 && r.status < 300) || (okMissing && r.status === 404))) return null;
  return why(r, what);
}

// ---------------- reading a report ----------------
export interface Summary { repo: string; n: number; state: "open" | "closed"; labels: string[]; valid: boolean; error?: string; fields?: R.Fields; sig?: string; reporters: number; versions: string[]; oses: string[]; comments: number; counted: number }
/** The labels worth printing: only names of the label grammar (anyone with triage rights may name a label). */
export const safeLabels = (ls: string[]) => ls.filter((l) => LABEL_RE.test(l));
/** An issue judged by the schema: its fields, signature and reporters (the opener, the workflow's merge records, valid
 *  later-reporter comments of its signature), with no text of it kept beyond the validated fields. */
export function summarize(repo: string, is: GhIssue, cs: GhComment[], vs: Vocabs): Summary {
  const base = { repo, n: is.n, state: is.state, labels: safeLabels(is.labels), comments: cs.length };
  const c = judge(is.title, is.body, vs);
  if (!c.ok) return { ...base, valid: false, error: c.error, reporters: 0, versions: [], oses: [], counted: 0 };
  const who = [{ login: is.login.toLowerCase(), version: c.fields.version, os: c.fields.os }];
  let counted = 0;
  for (const cm of cs) {
    if (cm.bot) { const m = cm.body.match(DUP_RE); if (m && m[5] === c.sig && LOGIN_RE.test(m[2]) && (m[3] === "dev" || R.VERSION_RE.test(m[3])) && (R.OSES as readonly string[]).includes(m[4])) { who.push({ login: m[2].toLowerCase(), version: m[3], os: m[4] }); counted++; } continue; }
    const p = plusOf(cm.body, c, vs); if (!p) continue;
    who.push({ login: cm.login.toLowerCase(), version: p.version, os: p.os }); counted++;
  }
  return { ...base, valid: true, fields: c.fields, sig: c.sig, reporters: new Set(who.map((x) => x.login)).size, versions: [...new Set(who.map((x) => x.version))].sort(), oses: [...new Set(who.map((x) => x.os))].sort(), counted };
}
const short = (repo: string) => repo.split("/")[1] ?? repo;
const newest = (s: Summary) => R.newestVersion(s.versions) ?? (s.versions.includes("dev") ? "dev" : "-");
/** One line of `list` (fields of the validator only). */
export function line(s: Summary): string {
  const st = s.labels.filter((l) => !l.startsWith("kind:") && !l.startsWith("os:") && !l.startsWith("version:") && l !== "apad-report");
  const head = `#${s.n} ${short(s.repo)}${s.state === "closed" ? " (closed)" : ""} [${st.join(" ") || "-"}]`;
  if (!s.valid) return `${head} not a valid report (${s.error})`;
  return `${head} ${s.sig} ${s.fields!.component} ${s.fields!.kind} — reporters ${s.reporters}, newest ${newest(s)}, systems ${s.oses.join(", ")}`;
}

// ---------------- the commands ----------------
export interface Out { lines: string[]; code: number }
const fail = (lines: string[], msg: string): Out => ({ lines: [...lines, `reports: ERROR — ${msg}`], code: 1 });
const NO_VOCAB = "this checkout has no report vocabulary, so no report can be judged";
/** `list`: open reports of both repositories (and closed ones carrying `regression`), the most reported first. */
export async function list(): Promise<Out> {
  const rp = repos(), a = signIn(), vs = vocabs();
  if (!vs) return fail([], NO_VOCAB);
  const all: Summary[] = [];
  for (const c of ["apad", "playbook"] as Component[]) {
    const repo = rp[c]; if (!repo) return fail([], `the ${c === "apad" ? "APAD" : "playbook"} checkout's origin names no GitHub repository`);
    const open = await issues(repo, a, { state: "open", labels: "apad-report" }); if (!open.ok) return fail([], open.error);
    const reg = await issues(repo, a, { state: "closed", labels: "regression" }); if (!reg.ok) return fail([], reg.error);
    for (const is of [...open.v, ...reg.v]) {
      const cs = await comments(repo, is.n, a); if (!cs.ok) return fail([], cs.error);
      all.push(summarize(repo, is, cs.v, vs));
    }
  }
  all.sort((x, y) => y.reporters - x.reporters || (newest(y) > newest(x) ? 1 : newest(y) < newest(x) ? -1 : 0) || x.n - y.n);
  const open = all.filter((s) => s.state === "open"), reg = all.filter((s) => s.labels.includes("regression"));
  const lines = [`reports: ${open.length} open (${short(rp.apad)} ${open.filter((s) => s.repo === rp.apad).length}, ${short(rp.playbook)} ${open.filter((s) => s.repo === rp.playbook).length}), ${reg.length} carrying regression`];
  for (const s of all.slice(0, 10)) lines.push(line(s));
  if (all.length > 10) lines.push(`and ${all.length - 10} more`);
  return { lines, code: 0 };
}
/** A reference to a report: `12` (APAD's repository), `apad#12`, `playbook#12`, or `<repository name>#12`. */
export function parseRef(ref: string | undefined): { c: Component; n: number } | null {
  const m = String(ref ?? "").match(/^(?:([A-Za-z0-9._-]{1,100})#)?(\d{1,9})$/); if (!m) return null;
  const rp = repos(), name = (m[1] ?? "apad").toLowerCase();
  const c: Component | null = name === "apad" || name === short(rp.apad).toLowerCase() ? "apad" : name === "playbook" || name === short(rp.playbook).toLowerCase() ? "playbook" : null;
  return c && Number(m[2]) > 0 ? { c, n: Number(m[2]) } : null;
}
const REF_HELP = "a report is named as 12 (APAD's repository), apad#12 or playbook#12";
async function load(ref: string | undefined): Promise<{ ok: true; repo: string; c: Component; is: GhIssue; cs: GhComment[]; s: Summary; a: Auth | null; vs: Vocabs } | { ok: false; out: Out }> {
  const r = parseRef(ref); if (!r) return { ok: false, out: fail([], REF_HELP) };
  const repo = repos()[r.c], a = signIn(), vs = vocabs();
  if (!repo) return { ok: false, out: fail([], `the ${r.c} checkout's origin names no GitHub repository`) };
  if (!vs) return { ok: false, out: fail([], NO_VOCAB) };
  const is = await issue(repo, r.n, a); if (!is.ok) return { ok: false, out: fail([], is.error) };
  if (!is.v) return { ok: false, out: fail([], `${repo} has no issue #${r.n}`) };
  const cs = await comments(repo, r.n, a); if (!cs.ok) return { ok: false, out: fail([], cs.error) };
  return { ok: true, repo, c: r.c, is: is.v, cs: cs.v, s: summarize(repo, is.v, cs.v, vs), a, vs };
}
/** `show`: the validated fields only, explained by the table of flows; comments counted, never printed. */
export async function show(ref: string | undefined): Promise<Out> {
  const l = await load(ref); if (!l.ok) return l.out;
  const s = l.s, lines = [`#${s.n} ${l.repo} ${s.state}, labels: ${s.labels.join(" ") || "-"}`];
  if (!s.valid) return { lines: [...lines, `not a valid report: ${s.error}; nothing of its text is shown`], code: 1 };
  lines.push(`signature: ${s.sig}`);
  for (const [k, v] of Object.entries(s.fields!)) lines.push(`${k}: ${Array.isArray(v) ? v.join(" ") || "-" : v === "" ? "-" : v}`);
  lines.push(`reporters: ${s.reporters} (versions ${s.versions.join(", ")}; systems ${s.oses.join(", ")})`);
  lines.push(`comments: ${s.comments} (${s.counted} report records counted; their text and any other comment are not shown)`);
  const t = tableOf(l.is.body, s.fields!.version, l.vs); lines.push(...explain(s.fields!, t.flows, t.from));
  return { lines, code: 0 };
}
async function mayWrite(repo: string, a: Auth | null): Promise<string | null> {
  if (!a) return `writing to ${repo} needs a GitHub sign-in with write access (GH_TOKEN, or the GitHub CLI signed in); none was found`;
  const w = await canWrite(repo, a); if (!w.ok) return w.error;
  return w.v ? null : `this GitHub sign-in has no write access to ${repo}, so nothing is written there`;
}
/** Labels set in order, the one that makes a rerun repeat the step removed last. */
async function relabel(repo: string, n: number, a: Auth, have: string[], add: string[], drop: string[]): Promise<string | null> {
  const want = add.filter((x) => !have.includes(x));
  if (want.length) { const e = await write("POST", `/repos/${repo}/issues/${n}/labels`, a, { labels: want }, `the labels of ${repo}#${n}`); if (e) return e; }
  for (const x of drop.filter((y) => have.includes(y))) { const e = await write("DELETE", `/repos/${repo}/issues/${n}/labels/${encodeURIComponent(x)}`, a, undefined, `the labels of ${repo}#${n}`, true); if (e) return e; }
  return null;
}
const closeIssue = (repo: string, n: number, a: Auth, reason: "completed" | "not_planned") => write("PATCH", `/repos/${repo}/issues/${n}`, a, { state: "closed", state_reason: reason }, `closing ${repo}#${n}`);
export const LABEL_STATES = ["confirmed", "cannot-reproduce", "not-apad", "withdrawn"] as const;
/** The closing label with no effect downstream (server/reports.ts WITHDRAWN): what it replaces is every state label. */
export const WITHDRAWN = "withdrawn";
const WITHDRAWN_DROPS = ["needs-triage", "confirmed", "cannot-reproduce", "not-apad", "fixed-unreleased", "released", "regression"];
const REASON = "Not APAD's problem:", WITHDRAWN_TEXT = "Withdrawn by the maintainers: this says nothing about the problem, and installs that see it again report it afresh.";
/** `label <ref> confirmed | cannot-reproduce [--close] | not-apad --reason TEXT | withdrawn [--reason TEXT]`. */
export async function label(ref: string | undefined, state: string | undefined, o: { close?: boolean; reason?: string }): Promise<Out> {
  if (!(LABEL_STATES as readonly string[]).includes(state ?? "")) return fail([], `the state must be one of ${LABEL_STATES.join(", ")}`);
  if (state === "not-apad" && o.reason === undefined) return fail([], "not-apad closes the report with one reason line: give it with --reason TEXT");
  if (o.reason !== undefined && (o.reason.length > 200 || /[\r\n<>`@]|\]\(|https?:/i.test(o.reason) || !o.reason.trim())) return fail([], "--reason is one plain line of at most 200 characters (no links, mentions, angle brackets or backticks)");
  if (o.reason !== undefined && state !== "not-apad" && state !== "withdrawn") return fail([], "--reason goes with not-apad or withdrawn");
  if (o.close && state !== "cannot-reproduce") return fail([], "--close goes with cannot-reproduce (not-apad and withdrawn always close; confirmed stays open)");
  const l = await load(ref); if (!l.ok) return l.out;
  if (!l.s.valid) return fail([], `#${l.is.n} is not a valid report (${l.s.error}); the receiving workflow handles it`);
  const e0 = await mayWrite(l.repo, l.a); if (e0) return fail([], e0);
  const a = l.a!, n = l.is.n, lines: string[] = [];
  // in order, each step skipped when done already (a rerun after a partial failure repeats nothing): the one reason
  // comment (any maintainer's earlier one counts), the state label, the close, and the labels it replaces last
  const head = state === WITHDRAWN ? WITHDRAWN_TEXT.split(":")[0] + ":" : REASON;
  if ((o.reason !== undefined || state === WITHDRAWN) && !l.cs.some((c) => MAINTAINER.includes(c.assoc) && c.body.startsWith(head))) {
    const body = state === WITHDRAWN ? `${WITHDRAWN_TEXT}${o.reason !== undefined ? ` Reason: ${o.reason.trim()}` : ""}\n` : `${REASON} ${o.reason!.trim()}\n`;
    const e = await write("POST", `/repos/${l.repo}/issues/${n}/comments`, a, { body }, `a comment on ${l.repo}#${n}`); if (e) return fail(lines, e); lines.push(`#${n}: ${state === WITHDRAWN ? "withdrawn" : "reason"} comment posted`);
  }
  const e1 = await relabel(l.repo, n, a, l.is.labels, [state!], []); if (e1) return fail(lines, e1);
  lines.push(`#${n}: labelled ${state}`);
  if ((state === "not-apad" || state === WITHDRAWN || o.close) && l.is.state === "open") { const e = await closeIssue(l.repo, n, a, "not_planned"); if (e) return fail(lines, e); lines.push(`#${n}: closed`); }
  const e2 = await relabel(l.repo, n, a, l.is.labels, [], state === WITHDRAWN ? WITHDRAWN_DROPS : ["needs-triage", ...LABEL_STATES.filter((x) => x !== state && x !== WITHDRAWN)]); if (e2) return fail(lines, e2);
  return { lines: [...lines, `reports: OK — ${l.repo}#${n} ${state}`], code: 0 };
}
/** The fix commit in full, when it is on an origin branch of the component's git folder; else why not. */
export function fixCommit(c: Component, sha: string): { ok: true; commit: string } | { ok: false; error: string } {
  if (!/^[0-9a-f]{7,40}$/.test(sha)) return { ok: false, error: "--commit takes a commit id (7 to 40 hex digits)" };
  const dir = gitDir(c), g = (...x: string[]) => Bun.spawnSync(["git", "-C", dir, ...x], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
  const r = g("rev-parse", "--verify", "--quiet", `${sha}^{commit}`), commit = r.exitCode === 0 ? r.stdout.toString().trim() : "";
  if (!/^[0-9a-f]{40}$/.test(commit)) return { ok: false, error: `${sha} is not a commit of the ${c === "apad" ? "APAD" : "playbook"} checkout` };
  if (!g("branch", "-r", "--contains", commit).stdout.toString().split("\n").some((l) => l.trim().startsWith("origin/"))) return { ok: false, error: `${commit.slice(0, 12)} is not on origin yet: a report is closed once its fix is pushed and its checks are green` };
  return { ok: true, commit };
}
/** `close <ref> --commit <sha>`: the fixed comment naming the commit, `fixed-unreleased`, closed. A rerun repeats
 *  nothing it already did. */
export async function close(ref: string | undefined, sha: string | undefined): Promise<Out> {
  const r = parseRef(ref); if (!r) return fail([], REF_HELP);
  if (!sha) return fail([], "--commit <sha> names the commit that fixes the report");
  const fc = fixCommit(r.c, sha); if (!fc.ok) return fail([], fc.error);
  const l = await load(ref); if (!l.ok) return l.out;
  if (!l.s.valid) return fail([], `#${l.is.n} is not a valid report (${l.s.error}); the receiving workflow handles it`);
  const e0 = await mayWrite(l.repo, l.a); if (e0) return fail([], e0);
  const a = l.a!, n = l.is.n, lines: string[] = [], mark = `${FIXED_MARK}sig=${l.s.sig} commit=${fc.commit} -->`;
  if (!l.cs.some((c) => MAINTAINER.includes(c.assoc) && c.body.split(/\r?\n/)[0] === mark)) {
    const e = await write("POST", `/repos/${l.repo}/issues/${n}/comments`, a, { body: `${mark}\nFixed by ${fc.commit}.\n` }, `a comment on ${l.repo}#${n}`); if (e) return fail(lines, e);
    lines.push(`#${n}: fixed comment posted (${fc.commit.slice(0, 12)})`);
  }
  // a fix again after a regression: the earlier release and regression marks go; the new fix is not released yet
  const e1 = await relabel(l.repo, n, a, l.is.labels, ["fixed-unreleased"], ["released", "regression", "needs-triage", "cannot-reproduce"]); if (e1) return fail(lines, e1);
  lines.push(`#${n}: labelled fixed-unreleased`);
  if (l.is.state === "open") { const e = await closeIssue(l.repo, n, a, "completed"); if (e) return fail(lines, e); lines.push(`#${n}: closed`); }
  return { lines: [...lines, `reports: OK — ${l.repo}#${n} closed as fixed by ${fc.commit.slice(0, 12)}`], code: 0 };
}

/** Why a text cannot be posted as a maintainer's comment: every sign of it must be seen before the yes, and no line may be one
 *  that installs, the receiving workflow or the release tool take for a mark of their own. null = nothing against it. */
export function textWrong(text: string): string | null {
  if (!text.trim()) return "the text is empty";
  if (text.length > 60_000) return "the text is longer than 60,000 characters";
  const t = text.replace(/\r\n/g, "\n"), c = t.match(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]|(?!\u200d)\p{Cf}/u); // (a joiner stands inside many emoji)
  if (c) return `line ${t.slice(0, c.index).split("\n").length} holds a sign that cannot be seen (U+${c[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")})`;
  const n = t.split("\n").findIndex((l) => /<!--\s*apad/i.test(l) || RELEASED_RE.test(l) || [REASON, WITHDRAWN_TEXT.split(":")[0]].some((x) => l.startsWith(x)));
  return n < 0 ? null : `line ${n + 1} is one that APAD's own programs read as their mark; label, close or the release writes those`;
}
/** The code of one text on one issue: a yes to it is none to another text, nor to another issue. */
export const commentCode = (at: string, text: string) => createHash("sha256").update(`${at}\n${text}`).digest("hex").slice(0, 8);
/** `comment <ref> --text-file <file> [--yes <code>]`. */
export async function comment(ref: string | undefined, file: string | undefined, yes?: string): Promise<Out> {
  if (folderKind(APAD_DIR) !== "dev") return fail([], "only a development checkout of APAD answers issues, not an installed APAD");
  if (!parseRef(ref)) return fail([], REF_HELP);
  if (!file) return fail([], "--text-file <file> names the file that holds the text");
  let text = ""; try { text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file)); } catch (e) { return fail([], e instanceof TypeError ? "the text file is not UTF-8" : `the text file cannot be read (${(e as any)?.code ?? "no reason given"})`); }
  const wrong = textWrong(text); if (wrong) return fail([], wrong);
  const nd = findNotes(APAD_DIR), sc = new Scanner(APAD_DIR, localValues(APAD_DIR)); sc.notesF = nd ? loadNotes(nd) : null; sc.text(text, "(the text)");
  if (sc.findings.length) return fail([...new Set(sc.findings.map((x) => `line ${x.line}: ${x.rule} (${x.label ?? "value hidden"})`))], `the text did not pass the leak check, so it is not posted: ${PUBLIC_HINT}`);
  const l = await load(ref); if (!l.ok) return l.out;
  const e0 = await mayWrite(l.repo, l.a); if (e0) return fail([], e0);
  const at = `${l.repo}#${l.is.n}`, lines = [`${at} (${l.is.state}), as a comment that anyone can read:`, "----- the text -----", ...text.replace(/\r?\n$/, "").split(/\r?\n/), "----- its end -----"];
  if (!sc.notesF?.terms) lines.push("reports: note: no private terms are here, so the text was checked for secrets and general wording only");
  if (l.cs.some((c) => MAINTAINER.includes(c.assoc) && c.body.replace(/\r\n/g, "\n").trim() === text.replace(/\r\n/g, "\n").trim())) return { lines: [...lines, `reports: OK — ${at} has this comment already; nothing posted`], code: 0 };
  const code = commentCode(at, text), how = `To post exactly this, run it again with --yes ${code}`;
  if (yes === undefined) return { lines: [...lines, `reports: not posted. ${how}`], code: 1 };
  if (yes !== code) return fail(lines, `not posted: this is not the text or the issue that the yes was given to. ${how}`);
  const e = await write("POST", `/repos/${l.repo}/issues/${l.is.n}/comments`, l.a!, { body: text }, `a comment on ${at}`); if (e) return fail(lines, e);
  return { lines: [...lines, `reports: OK — posted on ${at}`], code: 0 };
}

// ---------------- the release (tools/release.ts) ----------------
export interface Fixed { repo: string; c: Component; n: number; sig: string; commit: string; labels: string[]; /** the earlier release (a pre-release) the fix first came out in; absent = this one */ first?: string }
/** The first release of the latest fix: the first maintainer "Released in <tag>" after the newest fixed marker. */
const firstRelease = (cs: GhComment[]) => { let t = ""; for (const c of cs) if (MAINTAINER.includes(c.assoc)) { if (c.body.startsWith(FIXED_MARK)) { t = ""; continue; } const m = c.body.match(RELEASED_RE); if (m && !t) t = m[1]; } return t; };
/** The newest maintainer comment of a form: its match. */
const lastBy = (cs: GhComment[], re: RegExp) => { let m: RegExpMatchArray | null = null; for (const c of cs) if (MAINTAINER.includes(c.assoc)) { const x = c.body.match(re); if (x) m = x; } return m; };
/** Is `commit` in the release made of APAD's commit `head` (APAD's own history, or the playbook at its pointer there)? */
export function inRelease(c: Component, commit: string, head: string): boolean {
  const g = (dir: string, ...x: string[]) => Bun.spawnSync(["git", "-C", dir, ...x], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
  if (c === "apad") return g(gitDir("apad"), "merge-base", "--is-ancestor", commit, head).exitCode === 0;
  const p = g(gitDir("apad"), "ls-tree", head, "agentic-pipeline-playbook").stdout.toString().match(/^160000 commit ([0-9a-f]{40})\t/m)?.[1];
  return !!p && g(gitDir("playbook"), "merge-base", "--is-ancestor", commit, p).exitCode === 0;
}
/** The reports a release of APAD's commit `head` fixes: closed `fixed-unreleased` issues whose fixed comment (by a
 *  maintainer, naming the report's own signature) names a commit in the release; for a regular release also those
 *  released so far only in a pre-release (D90, Q9: a pre-release fix closes the report; the regular release lists it). */
export async function fixedForRelease(head: string, pre: boolean, a: Auth | null, rp = repos(), vsOf: () => Vocabs | null = vocabs): Promise<Got<{ fixed: Fixed[]; skipped: string[] }>> {
  let vs: Vocabs | null | undefined; // made only when there is a report to judge (a checkout's vocabulary is generated and cached)
  const fixed: Fixed[] = [], skipped: string[] = [];
  for (const c of ["apad", "playbook"] as Component[]) {
    const repo = rp[c]; if (!repo) continue;
    const f = await issues(repo, a, { state: "closed", labels: "fixed-unreleased" }); if (!f.ok) return f;
    const rel = pre ? { ok: true as const, v: [] as GhIssue[] } : await issues(repo, a, { state: "closed", labels: "released" }); if (!rel.ok) return rel;
    for (const is of [...f.v, ...rel.v.filter((x) => !x.labels.includes("fixed-unreleased"))].filter((x) => !x.labels.includes(WITHDRAWN))) { // a withdrawn report is never a fix
      const cs = await comments(repo, is.n, a); if (!cs.ok) return cs;
      if (!is.labels.includes("fixed-unreleased")) { const m = lastBy(cs.v, RELEASED_RE); if (!m || !m[2]) continue; } // in a regular release already
      if ((vs ??= vsOf()) === null) return { ok: false, error: NO_VOCAB };
      const s = summarize(repo, is, cs.v, vs); if (!s.valid) { skipped.push(`${short(repo)}#${is.n}: not a valid report`); continue; }
      const fm = lastBy(cs.v, FIXED_RE);
      if (!fm || fm[1] !== s.sig) { skipped.push(`${short(repo)}#${is.n}: no fixed comment naming its commit`); continue; }
      if (!inRelease(c, fm[2], head)) { skipped.push(`${short(repo)}#${is.n}: its fix ${fm[2].slice(0, 12)} is not in this release`); continue; }
      const first = is.labels.includes("fixed-unreleased") ? "" : firstRelease(cs.v); // re-listed: name the pre-release that held it first
      fixed.push({ repo, c, n: is.n, sig: s.sig!, commit: fm[2], labels: is.labels, ...(first ? { first } : {}) });
    }
  }
  return { ok: true, v: { fixed, skipped } };
}
/** The publication time of the latest regular release of `repo` ("" = none yet). */
export async function lastReleaseAt(repo: string, a: Auth | null): Promise<Got<string>> {
  const r = await api("GET", `/repos/${repo}/releases/latest`, a);
  if (r.ok && r.status === 404) return { ok: true, v: "" };
  if (!r.ok || r.status !== 200) return { ok: false, error: why(r, `the latest release of ${repo}`) };
  return { ok: true, v: typeof r.json?.published_at === "string" ? r.json.published_at : "" };
}
/** Signatures closed as not APAD's or not reproducible since `since` (an ISO time; "" = all). */
export async function suppressedSince(since: string, a: Auth | null, rp = repos(), vsOf: () => Vocabs | null = vocabs): Promise<Got<string[]>> {
  let vs: Vocabs | null | undefined;
  const out: string[] = [];
  for (const repo of [rp.apad, rp.playbook].filter(Boolean)) for (const lb of ["not-apad", "cannot-reproduce"]) {
    const g = await issues(repo, a, { state: "closed", labels: lb, ...(since ? { since } : {}) }); if (!g.ok) return g;
    for (const is of g.v) {
      if (is.labels.includes(WITHDRAWN)) continue; // a withdrawn report suppresses nothing
      if (since && !(Date.parse(is.closedAt) > Date.parse(since))) continue;
      if ((vs ??= vsOf()) === null) return { ok: false, error: NO_VOCAB };
      const c = judge(is.title, is.body, vs); if (c.ok && !out.includes(c.sig)) out.push(c.sig);
    }
  }
  return { ok: true, v: out.sort() };
}
/** The release notes' machine lines (below the page-only marker; server/release.ts reportLines reads them). */
export function machineLines(fixes: { sig: string; first?: string }[], suppressed: string[]): string[] {
  const fx = [...new Set(fixes.map((f) => (f.first ? `${f.sig}@${f.first}` : f.sig)))].sort();
  return [...(fx.length ? [`Fixes reports: ${fx.join(" ")}`] : []), ...(suppressed.length ? [`Suppressed reports: ${[...new Set(suppressed)].sort().join(" ")}`] : [])];
}
/** After publishing: "Released in <tag>" (or "… (pre-release)") on each fixed report, the `released` label, and
 *  `fixed-unreleased` (what makes a rerun take the issue again) removed last. */
export async function markReleased(fixed: Fixed[], tag: string, pre: boolean, a: Auth | null): Promise<{ lines: string[]; failed: string[] }> {
  const lines: string[] = [], failed: string[] = [], text = `Released in ${tag}${pre ? " (pre-release)" : ""}`;
  if (!a) return { lines, failed: fixed.map((f) => `${short(f.repo)}#${f.n}: no GitHub sign-in`) };
  for (const f of fixed) {
    const cs = await comments(f.repo, f.n, a); if (!cs.ok) { failed.push(`${short(f.repo)}#${f.n}: ${cs.error}`); continue; }
    if (!cs.v.some((c) => MAINTAINER.includes(c.assoc) && c.body.trim() === text)) {
      const e = await write("POST", `/repos/${f.repo}/issues/${f.n}/comments`, a, { body: `${text}\n` }, `a comment on ${f.repo}#${f.n}`); if (e) { failed.push(`${short(f.repo)}#${f.n}: ${e}`); continue; }
    }
    const e = await relabel(f.repo, f.n, a, f.labels, ["released"], ["fixed-unreleased"]); if (e) { failed.push(`${short(f.repo)}#${f.n}: ${e}`); continue; }
    lines.push(`${short(f.repo)}#${f.n}: ${text}`);
  }
  return { lines, failed };
}
