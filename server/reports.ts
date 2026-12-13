// D123 Problem reports, the sending half (SPEC D123 d-f): the ONE owner of everything that leaves this install about a
// fault. Nothing leaves while reporting is off, nor before the user has confirmed a first send (even in automatic
// mode); every title and body is built by server/report-schema.ts, validated again and passed through the leak
// check's content rules immediately before it is handed over (a body that fails either is never sent: "held by the
// privacy check"). Without a vocabulary no report is built, so nothing is sent.
//  sign-in   the settings' GitHub token (D120), else the GitHub CLI's login, else none. The token goes only into the
//            Authorization header of a request to the GitHub API (or the stand-in under APAD_TEST=1): never argv, a
//            log, an answer or a file of this module.
//  paths     api: search the signature (`apad-sig:` marker) → none: create the issue; open: one comment from this
//            install; closed as fixed in a release older than this version: a regression comment; closed as not APAD's,
//            cannot reproduce or invalid: suppressed here. link: no usable sign-in (or GitHub refused this one, or the
//            user prefers it): the page opens GitHub's new-issue form, filled in; the issue is found later by a search
//            and the row marked sent. A fault at a security-relevant site goes only as a private vulnerability report
//            (never a public issue, never automatically).
//  limits    3 new issues and 10 comments a day; one comment per signature (again only from a newer version); the
//            storm breaker of server/faults.ts; a 403/429 rate-limit answer backs off 1 h; the outbox
//            (<state>/faults/outbox/) is retried at start and every 15 min while not empty; APAD_NO_FETCH honoured.
//  eligible  only an install whose program files match its PUBLISHED release's manifest (fetched as the update core
//            trusts a release: package + SHA256SUMS; not fetchable = held), or a development checkout whose signed-in
//            login owns the release repository (SPEC D123 e, Q7).
//  state     <state>/faults/reports.json (0600, written whole by tmp + rename): mode, the first confirmation, what was
//            sent, what the user dismissed, what GitHub answered about each signature, the day's counts.
// Same code on Linux and Windows (the rename retries on Windows: os.ts replaceFile; the browser is opened by the page).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkWrite, kind as folderKind, MANIFEST_NAME, programList, walk } from "./layout";
import { replaceFile } from "./os";
import { api, type Answer } from "./github";
import { auth as authOf, movedTo, releaseManifest, tagFor, type Auth } from "./release";
import { build, buildComment, securitySite, validate, validTitle, VERSION_RE, type Input, type Vocab } from "./report-schema";
import { STATE_TEXT as FAULT_TEXT, type FaultJournal, type Row as FaultRow } from "./faults";
import { homeForms, localValues, Scanner } from "../tools/leak-check";

export type Mode = "off" | "ask" | "auto";
export const MODES: Mode[] = ["off", "ask", "auto"];
export const DAY_ISSUES = 3, DAY_COMMENTS = 10, BACKOFF_MS = 3600_000, OUTBOX_MS = 15 * 60_000, LINK_SEARCH_MS = 60_000, LINK_KEEP_MS = 7 * 86400_000, LINK_BODY_MAX = 6000;
/** A row's state (SPEC D123 e): the stable keys the page uses, with their words. */
export const STATE_TEXT = {
  ...FAULT_TEXT,
  privacy: "held by the privacy check", signin: "waiting for a GitHub sign-in", opened: "opened on GitHub: submit it there",
  queued: "queued: sent when GitHub can be reached", sent: "sent", commented: "commented", private: "private report sent (security)",
  "fix-coming": "fix on its way", fixed: "fixed in a newer version: Update", suppressed: "not APAD's (decided by its developer)", dismissed: "not sent: you chose not to",
} as const;
export type RowState = keyof typeof STATE_TEXT;
/** Why this APAD does not send reports (SPEC D123 e, Q7): the page's words for each key. */
export const NOT_ELIGIBLE = {
  modified: "This APAD's program files differ from the release, so it does not send reports.",
  "no-manifest": "This APAD's program files could not be checked against its published release (no program list here, or the release's list could not be fetched), so it does not send reports yet.",
  "dev-not-owner": "This development copy sends reports only when its GitHub sign-in owns APAD's repository.",
  "dev-no-signin": "This development copy sends reports only with a GitHub sign-in that owns APAD's repository.",
} as const;
export type NotEligible = keyof typeof NOT_ELIGIBLE;
/** T2: why eligibility is not checked yet, and the page's words where it does not already say it (off: the page shows
 *  reporting is off). */
export const UNCHECKED = {
  off: "",
  unconfirmed: "Whether this APAD may send is checked at your first Send.",
  manifest: "This APAD's program files are checked against its published release at the first Send.",
  backoff: "Whether this APAD may send is checked when GitHub can be reached again.",
} as const;
/** Words of a refused send (the answer's `error`). */
const SAY = {
  off: "Problem reports are off. Nothing was sent.",
  laterCheck: "Whether this APAD may send is checked when GitHub can be reached again.",
  unconfirmed: "The first report is sent only after you have seen it and chosen Send.",
  unknown: "There is no such problem in the list.",
  notReady: "This problem is not ready to be sent (it has not repeated, or it is not APAD's).",
  dismissed: "You chose not to send this one.",
  done: "This problem was already reported from here.",
  paused: "Sending is paused: many different problems appeared within an hour.",
  backoff: "GitHub asked APAD to wait; it tries again within the hour.",
  noVocab: "This APAD has no report vocabulary, so it builds no report. Nothing was sent.",
  noRepo: "This APAD does not know the repository to report to. Nothing was sent.",
  privacy: "The report did not pass the privacy check, so it was not sent.",
  dayIssues: `At most ${DAY_ISSUES} new reports a day are sent; this one is queued for tomorrow.`,
  dayComments: `At most ${DAY_COMMENTS} comments a day are sent; this one is queued for tomorrow.`,
  cannotFile: "This GitHub sign-in cannot open issues on APAD's repository. Use Open on GitHub instead.",
  offline: "GitHub could not be reached; the report is queued and sent later.",
  changed: "The report changed since it was shown. Show it again, then choose Send.",
  needsUser: "This one opens on GitHub, which needs you there: choose Send on it.",
  refusedSignin: "GitHub did not accept this GitHub sign-in. Use Open on GitHub instead, or enter another sign-in.",
  refusedComment: "GitHub refused the comment on that issue. Nothing was sent.",
} as const;

export interface Facts { version: string; prerelease: boolean; os: string; arch: string; bun: string; claudeCode: string }
export interface Deps {
  state: string; apadDir: string; playbookDir: string; journal: FaultJournal;
  /** this folder's report vocabulary (faults.ts reportVocab); null = none, nothing is built */
  vocab: () => Vocab | null;
  /** the settings' GitHub token, or "" */
  settingsToken: () => string;
  /** the GitHub CLI argv (`auth token` is asked); null = none; undefined = the one on PATH */
  gh?: string[] | null;
  /** this install's facts for the report rows (version is the release tag or "dev") */
  facts: () => Facts;
  /** the secret values the leak gate searches for besides the config's own (this server's token, …) */
  secrets: () => string[];
  places: import("./report-schema").Places;
  now?: () => number;
  /** the repositories (tests: a stand-in's); absent = the install's manifest or the checkout's origin, the playbook's origin */
  repos?: { apad: string; playbook: string };
  /** the published manifest of a release (default: release.ts releaseManifest; tests may pass their own) */
  releaseManifest?: typeof releaseManifest;
  /** tests only: changes a built body before the check (proves that a body failing the check is never sent) */
  tamper?: (body: string) => string;
}
interface Done { what: "issue" | "comment" | "private" | "regression"; n?: number; url: string; version: string; date: string }
interface Issue { repo: string; n: number; url: string; state: "open" | "closed"; labels: string[]; at: number; releasedIn?: string; checkedBy?: string }
interface Opened { repo: string; at: number; existing?: { n: number; url: string }; private?: boolean }
interface StateFile {
  v: 1; mode: Mode; firstSendConfirmed: boolean; dismissed: string[]; dismissedKinds: string[]; suppressed: string[];
  done: Record<string, Done[]>; sent: { sig: string; what: "issue" | "comment" | "private"; n?: number; url: string; date: string }[];
  issues: Record<string, Issue>; held: Record<string, "privacy">; opened: Record<string, Opened>;
  /** L2: a repository where GitHub refused to create an issue for this sign-in (kind:login, never the token); tried
   *  again after a day, forgotten when the sign-in changes */
  cannotFile: { repo: string; who: string; at: number }[];
  /** L5: the last time the published manifest could not be had (tried again after 6 h) */
  manifestFailAt: number;
  day: { date: string; issues: number; comments: number }; backoffUntil: number;
  /** Q7: the published manifest of this release could not be fetched at the last send: ready rows are held */
  manifestHeld: boolean;
}
export interface ReportRow {
  sig: string; component: string; kind: string; frame: string; count: number; first: number; last: number;
  state: RowState; stateText: string; why: string; reason?: "no-manifest"; issue?: { n: number; url: string }; fixedIn?: string; canSend: boolean; security: boolean;
}
export interface Preview { repo: string; title: string; body: string; hash?: string; path: "api" | "link"; linkUrl?: string; private: boolean; comment?: { n: number; url: string; regression: boolean }; existing?: { n: number; url: string; seenAt: number } }
type SendResult = { ok: true; state: RowState; open?: string; text: string } | { ok: false; status: number; error: string; state?: RowState | "changed" };
/** Who chose a send: the user's own Send (after seeing its text) or the automatic mode. An outbox entry keeps it. */
type By = "user" | "auto";
export interface SendOpts { user: boolean; hash?: string; prefer?: "link"; outbox?: boolean }
/** C3: the fingerprint of a report's exact text; the page gets it with the preview and gives it back with Send. */
const MANIFEST_RETRY_MS = 6 * 3600_000, CANNOT_FILE_MS = 86400_000, REFRESH_MS = 86400_000;
export const textHash = (title: string, body: string) => createHash("sha256").update(`${title}\n${body}`).digest("hex");

const empty = (): StateFile => ({ v: 1, mode: "off", firstSendConfirmed: false, dismissed: [], dismissedKinds: [], suppressed: [], done: {}, sent: [], issues: {}, held: {}, opened: {}, cannotFile: [], manifestFailAt: 0, day: { date: "", issues: 0, comments: 0 }, backoffUntil: 0, manifestHeld: false });
const SUPPRESS = ["not-apad", "cannot-reproduce", "invalid-report"];
const SIG = /^v1-[0-9a-f]{12}$/;
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");

/** The release an install says it is (its own program manifest: tag, commit, repository); null = none. Only names the
 *  release to check against: the files are judged by the published manifest (unmodified). */
export function installRelease(dir: string): { tag: string; commit: string; repo: string } | null {
  let m: any; try { m = JSON.parse(readFileSync(join(dir, MANIFEST_NAME), "utf8")); } catch { return null; }
  const commit = String(m?.commit ?? ""), tag = tagFor(String(m?.committed ?? ""), commit);
  return /^[0-9a-f]{40}$/.test(commit) && VERSION_RE.test(tag) ? { tag, commit, repo: REPO.test(String(m?.repo ?? "")) ? movedTo(m.repo, dir) : "" } : null;
}
/** Q7: do this folder's program files match the PUBLISHED release's manifest `files` (path → sha256): every listed
 *  file there with its hash, every file under the program entries of PROGRAM.files listed? null = yes. */
export function unmodified(dir: string, files: Record<string, string>): "modified" | null {
  for (const [f, h] of Object.entries(files)) { if (f === MANIFEST_NAME) continue; try { if (sha(join(dir, ...f.split("/"))) !== h) return "modified"; } catch { return "modified"; } }
  const found: string[] = [];
  for (const e of programList(dir).filter((x) => x.tag === "program")) walk(dir, e.path, found);
  return found.length > 0 && found.every((f) => f === MANIFEST_NAME || Object.hasOwn(files, f)) ? null : "modified";
}
/** "owner/name" of a folder's git origin on GitHub (followed through the program's move map), or "". */
export function originRepo(dir: string, apadDir: string): string {
  if (!existsSync(join(dir, ".git"))) return "";
  const r = Bun.spawnSync(["git", "-C", dir, "remote", "get-url", "origin"], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
  const m = r.exitCode === 0 ? r.stdout.toString().trim().match(/github\.com[/:]([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i) : null;
  return m ? movedTo(m[1], apadDir) : "";
}

export class Reporter {
  readonly file: string; readonly outbox: string;
  private s: StateFile;
  private now: () => number;
  constructor(private d: Deps) {
    this.now = d.now ?? Date.now;
    this.file = join(d.state, "faults", "reports.json"); this.outbox = join(d.state, "faults", "outbox");
    this.s = this.read();
  }
  private read(): StateFile {
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch { return empty(); }
    if (!j || j.v !== 1) return empty();
    const e = empty(), arr = (x: unknown) => (Array.isArray(x) ? x.filter((y) => typeof y === "string") : []), obj = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? x as any : {});
    return { ...e, mode: MODES.includes(j.mode) ? j.mode : "off", firstSendConfirmed: j.firstSendConfirmed === true, dismissed: arr(j.dismissed), dismissedKinds: arr(j.dismissedKinds), suppressed: arr(j.suppressed),
      done: obj(j.done), sent: Array.isArray(j.sent) ? j.sent : [], issues: obj(j.issues), held: obj(j.held), opened: obj(j.opened), manifestFailAt: Number(j.manifestFailAt) || 0,
      cannotFile: (Array.isArray(j.cannotFile) ? j.cannotFile : []).filter((x: any) => typeof x?.repo === "string" && typeof x?.who === "string" && typeof x?.at === "number"),
      day: { date: String(j.day?.date ?? ""), issues: Number(j.day?.issues) || 0, comments: Number(j.day?.comments) || 0 }, backoffUntil: Number(j.backoffUntil) || 0, manifestHeld: j.manifestHeld === true };
  }
  private save() {
    mkdirSync(join(this.d.state, "faults"), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    checkWrite(tmp, "problem reports", this.d.apadDir);
    try { writeFileSync(tmp, JSON.stringify(this.s) + "\n", { mode: 0o600 }); replaceFile(tmp, this.file); } catch (e) { try { rmSync(tmp, { force: true }); } catch {} throw e; }
  }
  get mode(): Mode { return this.s.mode; }
  get firstSendConfirmed() { return this.s.firstSendConfirmed; }

  // ---------------- sign-in and eligibility ----------------
  /** The sign-in reports use: the settings' token, else the GitHub CLI's; null = none (the link path). */
  signIn(): Auth | null { const t = this.d.settingsToken(); return this.d.gh === undefined ? authOf(t) : authOf(t, this.d.gh); }
  private login: { tok: string; login: string; at: number } | null = null;
  /** The signed-in login (asked of GitHub once per token and hour; only while reporting is on). "" = unknown. */
  private async loginOf(a: Auth): Promise<string> {
    const key = createHash("sha256").update(a.token).digest("hex");
    if (this.login?.tok === key && this.now() - this.login.at < 3600_000) return this.login.login;
    if (this.s.backoffUntil > this.now()) return this.login?.tok === key ? this.login.login : ""; // L4: nothing asked while GitHub asks APAD to wait
    const r = await api("GET", "/user", a), l = r.ok && r.status === 200 && typeof r.json?.login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(r.json.login) ? r.json.login : "";
    if (r.ok) this.login = { tok: key, login: l, at: this.now() };
    return l;
  }
  /** L2: the sign-in as kind and login (the login only once known; never the token). */
  private signKey(a: Auth): string | null { const k = createHash("sha256").update(a.token).digest("hex"); return this.login?.tok === k && this.login.login ? `${a.from}:${this.login.login}` : null; } // R3: unknown login = no key
  /** L4: sign-ins GitHub answered 401 (in this process only, by a hash of the token, never written anywhere) */
  private refused401 = new Set<string>();
  private refusedNow(a: Auth | null) { return !!a && this.refused401.has(createHash("sha256").update(a.token).digest("hex")); }
  private cannotFileHere(repo: string, a: Auth | null): boolean {
    if (!a) return false;
    const who = this.signKey(a), now = this.now();
    if (!who) return false; // R3: a mark is compared only with a known login
    this.s.cannotFile = this.s.cannotFile.filter((x) => now - x.at < CANNOT_FILE_MS); // re-probed after a day
    return this.s.cannotFile.some((x) => x.repo === repo && x.who === who);
  }
  private elig: { at: number; v: NotEligible | null } | null = null;
  /** T2: why eligibility is not checked yet (set with each "unchecked" answer) */
  private uncheckedWhy: keyof typeof UNCHECKED = "unconfirmed";
  /** Q7, without asking GitHub. A development checkout: its sign-in's login must own APAD's repository (asked only
   *  while reporting is on). An install: its files against the published release's manifest when that was fetched for
   *  this release (kept in faults/release-manifest.json); not fetched yet = "unchecked" (send checks it first). */
  async eligible(): Promise<NotEligible | "unchecked" | null> {
    if (folderKind(this.d.apadDir) === "dev") {
      // C4: nothing is asked of GitHub while off or before the first confirmed send: not yet checked
      if (this.s.mode === "off" || !this.s.firstSendConfirmed) { this.uncheckedWhy = this.s.mode === "off" ? "off" : "unconfirmed"; return "unchecked"; }
      const a = this.signIn(); if (!a) return "dev-no-signin";
      const l = await this.loginOf(a), owner = this.repoFor("apad").split("/")[0];
      if (!l && this.s.backoffUntil > this.now()) { this.uncheckedWhy = "backoff"; return "unchecked"; } // S3: not asked during a back-off: checked when GitHub can be reached again
      return !l ? "dev-no-signin" : owner && l.toLowerCase() === owner.toLowerCase() ? null : "dev-not-owner";
    }
    const rel = installRelease(this.d.apadDir); if (!rel) return "no-manifest";
    const pub = this.published(); if (!pub || pub.tag !== rel.tag) { this.uncheckedWhy = "manifest"; return "unchecked"; }
    if (this.elig && this.now() - this.elig.at < 10 * 60_000) return this.elig.v;
    this.elig = { at: this.now(), v: unmodified(this.d.apadDir, pub.files) };
    return this.elig.v;
  }
  private get pubFile() { return join(this.d.state, "faults", "release-manifest.json"); }
  private published(): { tag: string; files: Record<string, string> } | null {
    try { const j = JSON.parse(readFileSync(this.pubFile, "utf8")); return typeof j?.tag === "string" && j.files && typeof j.files === "object" ? j : null; } catch { return null; }
  }
  /** At send time: the published manifest of this install's release, fetched once (as the update core trusts a release:
   *  its package and SHA256SUMS), then the files judged against it. null = eligible; "no-manifest" = it could not be had
   *  (the report is held). */
  private async verifyInstall(): Promise<NotEligible | null> {
    const e = await this.eligible();
    if (e !== "unchecked") return e;
    if (folderKind(this.d.apadDir) === "dev") return "dev-no-signin"; // unchecked = not confirmed yet: nothing is asked
    const rel = installRelease(this.d.apadDir)!, repo = rel.repo || this.repoFor("apad");
    if (this.now() - this.s.manifestFailAt < MANIFEST_RETRY_MS) return "no-manifest"; // L5: not asked again for 6 h
    const r = await (this.d.releaseManifest ?? releaseManifest)(repo, rel.tag, this.signIn());
    if (!r.ok || r.manifest.commit !== rel.commit) {
      this.s.manifestFailAt = this.now();
      if (!r.ok && r.limited) this.s.backoffUntil = this.now() + BACKOFF_MS;
      return "no-manifest";
    }
    this.s.manifestFailAt = 0;
    const files: Record<string, string> = {};
    for (const [f, x] of Object.entries<any>(r.manifest.files ?? {})) if (typeof x?.sha256 === "string") files[f] = x.sha256;
    mkdirSync(join(this.d.state, "faults"), { recursive: true, mode: 0o700 });
    checkWrite(this.pubFile, "problem reports", this.d.apadDir);
    writeFileSync(this.pubFile, JSON.stringify({ tag: rel.tag, files }) + "\n", { mode: 0o600 });
    this.elig = null;
    return (await this.eligible()) as NotEligible | null;
  }
  private repos: Record<string, string> = {};
  /** APAD's repository (the install's manifest, or a checkout's origin) or the playbook's (its origin); "" = unknown. */
  repoFor(component: string): string {
    if (this.repos[component] !== undefined) return this.repos[component];
    let r = "";
    if (this.d.repos) r = component === "playbook" ? this.d.repos.playbook : this.d.repos.apad;
    else if (component === "playbook") r = originRepo(this.d.playbookDir, this.d.apadDir);
    else if (folderKind(this.d.apadDir) === "dev") r = originRepo(this.d.apadDir, this.d.apadDir);
    else { try { const m = JSON.parse(readFileSync(join(this.d.apadDir, MANIFEST_NAME), "utf8")); r = REPO.test(String(m?.repo ?? "")) ? movedTo(m.repo, this.d.apadDir) : ""; } catch {} }
    return (this.repos[component] = REPO.test(r) ? r : "");
  }

  // ---------------- the report itself ----------------
  private vocabMemo: { at: number; v: Vocab | null } | null = null;
  private vocab(): Vocab | null { if (!this.vocabMemo || this.now() - this.vocabMemo.at > 60_000) this.vocabMemo = { at: this.now(), v: this.d.vocab() }; return this.vocabMemo.v; }
  /** Title and body exactly as they would be handed over, checked: validated (grammar, fields, signature equal to the
   *  fault's) and leak-checked. `held` = it failed a check (a builder bug: never sent). */
  report(sig: string): { ok: true; title: string; body: string; repo: string; security: boolean; component: string } | { ok: false; why: keyof typeof SAY; held?: boolean } {
    const e = this.d.journal.entry(sig); if (!e) return { ok: false, why: "unknown" };
    const v = this.vocab(); if (!v) return { ok: false, why: "noVocab" };
    const repo = this.repoFor(e.component); if (!repo) return { ok: false, why: "noRepo" };
    const f = this.d.facts(), row = this.faultRow(sig);
    const inp: Input = { component: e.component, kind: e.kind, version: f.version, prerelease: f.prerelease, os: f.os, arch: f.arch, bun: f.bun, claudeCode: f.claudeCode,
      errorClass: e.errorClass, errno: e.errno, frames: e.frames, message: e.message, defect: e.defect, where: e.where,
      count: row?.count ?? e.count, sessions: row?.sessions ?? 1, firstSeenDays: Math.floor((this.now() - e.firstSeen) / 86400_000) };
    let b: ReturnType<typeof build>;
    try { b = build(inp, v, this.d.places); } catch { return { ok: false, why: "privacy", held: true }; }
    const body = this.d.tamper ? this.d.tamper(b.body) : b.body;
    const ok = validate(body, v);
    if (!ok.ok || ok.sig !== sig || b.sig !== sig || !validTitle(b.title, ok.fields) || !this.leakFree(b.title, body)) return { ok: false, why: "privacy", held: true };
    return { ok: true, title: b.title, body, repo, security: securitySite(ok.fields.frames ?? []), component: e.component };
  }
  /** The leak check's content rules (secret shapes, this computer's secret values and home folder) find nothing. */
  private leakFree(...texts: string[]): boolean {
    const sc = new Scanner(this.d.apadDir, [...localValues(this.d.apadDir), ...this.d.secrets().filter((x) => x && x.length >= 8)], homeForms());
    sc.text(texts.join("\n"), "(report)", "(report)", true);
    return sc.findings.length === 0;
  }
  private faultRow(sig: string): FaultRow | undefined { return this.d.journal.rows(this.now()).find((r) => r.sig === sig); }
  private linkUrl(repo: string, title: string, body: string, priv: boolean): string {
    return priv ? `https://github.com/${repo}/security/advisories/new` : `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
  }
  /** The path a send would take now: api with a usable sign-in GitHub has not refused for this repository, else link. */
  private pathFor(repo: string, prefer?: "link"): "api" | "link" { const a = this.signIn(); return prefer === "link" || !a || this.refusedNow(a) || this.cannotFileHere(repo, a) ? "link" : "api"; }
  /** The comment this install would post on issue #n (one per install and version; `regression` = seen after the fix). */
  private commentText(sig: string, n: number, regression: boolean): { title: string; body: string } {
    const f = this.d.facts(), row = this.faultRow(sig);
    return { title: regression ? `Comment on #${n}: seen again after the fix` : `Comment on #${n}`, body: buildComment(sig, { version: f.version, prerelease: f.prerelease, os: f.os, arch: f.arch, count: row?.count ?? 1 }, regression) };
  }
  /** R5: what the API path would post now, as far as this install knows: a comment on a known open issue it did not
   *  open, a regression comment on a known closed one whose fix came in a release older than this version, else the
   *  report itself. */
  private shown(sig: string, rep: { title: string; body: string }): { title: string; body: string; comment?: { n: number; url: string; regression: boolean } } {
    const iss = this.s.issues[sig], mine = this.s.done[sig] ?? [], v = this.d.facts().version;
    if (iss?.state === "open" && !mine.some((d) => d.what === "issue")) return { ...this.commentText(sig, iss.n, false), comment: { n: iss.n, url: iss.url, regression: false } };
    if (iss?.state === "closed" && iss.releasedIn && this.newerThan(iss.releasedIn) && !mine.some((d) => d.what === "regression" && d.version === v)) return { ...this.commentText(sig, iss.n, true), comment: { n: iss.n, url: iss.url, regression: true } };
    return rep;
  }
  /** An open issue of this signature known here (S1). */
  private knownOpen(sig: string): Issue | null { const i = this.s.issues[sig]; return i?.state === "open" ? i : null; }
  /** T1: an issue known here and confirmed by a search within the last day */
  private fresh(i: Issue | null): Issue | null { return i && this.now() - i.at < REFRESH_MS ? i : null; }
  /** GET /api/reports/preview: exactly what the sender would hand over (no request is made): the report, or the comment
   *  on its known issue (R5); `hash` covers that text. */
  preview(sig: string, prefer?: unknown): { ok: true; preview: Preview } | { ok: false; status: number; error: string } {
    if (!SIG.test(sig)) return { ok: false, status: 400, error: "sig: a report signature (v1- and 12 hex digits) is required" };
    if (prefer !== undefined && prefer !== "link") return { ok: false, status: 400, error: "path: only link may be chosen" };
    const r = this.report(sig);
    if (!r.ok) return { ok: false, status: r.why === "unknown" ? 404 : 409, error: SAY[r.why] };
    const path = this.pathFor(r.repo, prefer as "link" | undefined);
    // S1: the link path with an open issue known here sends nothing: the page opens that issue (a thumbs-up there)
    const known = this.fresh(this.knownOpen(sig)); // T1: not confirmed for a day: the form with the full report instead
    if (path === "link" && !r.security && known) return { ok: true, preview: { repo: r.repo, title: "", body: "", path, private: false, linkUrl: known.url, existing: { n: known.n, url: known.url, seenAt: known.at } } };
    const t = path === "api" && !r.security ? this.shown(sig, r) : r;
    return { ok: true, preview: { repo: r.repo, title: t.title, body: t.body, hash: textHash(t.title, t.body), path, private: r.security, ...("comment" in t && t.comment ? { comment: t.comment } : {}),
      ...(path === "link" ? { linkUrl: this.linkUrl(r.repo, r.title, r.body, r.security) } : {}) } };
  }

  // ---------------- rows ----------------
  private dismissedRow(r: { sig: string; component: string; kind: string }) { return this.s.dismissed.includes(r.sig) || this.s.dismissedKinds.includes(`${r.component}|${r.kind}`); }
  private stateOf(r: FaultRow): RowState {
    const sig = r.sig, done = this.s.done[sig] ?? [], last = done[done.length - 1], iss = this.s.issues[sig];
    if (this.s.suppressed.includes(sig)) return "suppressed";
    if (this.dismissedRow(r)) return "dismissed";
    if (this.s.held[sig]) return "privacy";
    if (last?.what === "private") return "private";
    // a closed issue known here is looked at again after a day (reopened, released, …): ready again, never stuck
    if (iss?.state === "closed" && !last?.what.startsWith("regression")) return r.state === "ready" && this.now() - iss.at >= REFRESH_MS ? "ready" : "fix-coming";
    // L3: repeated on a newer version than it was sent from: ready again (its issue is looked at again, at most once a
    // day), so a closed and released fix gets its regression comment, also from the install that opened the issue
    const again = !!last && r.state === "ready" && this.newerThan(last.version) && this.now() - (iss?.at ?? 0) >= REFRESH_MS;
    if (last && !again) return last.what === "issue" ? "sent" : "commented";
    if (!last && iss && this.s.opened[sig]?.existing) return "commented";
    if (!last && this.s.opened[sig]) return "opened";
    if (existsSync(join(this.outbox, `${sig}.json`))) return "queued";
    // GitHub refused this sign-in for the repository: the row offers the link path (the user's browser sign-in);
    // checked before "ready" also for a signature ready again (R2), so no send without the user takes the link path
    const a = this.signIn();
    if (r.state === "ready" && (this.refusedNow(a) || this.cannotFileHere(this.repoFor(r.component), a))) return "signin";
    return again ? "ready" : r.state;
  }
  /** GET /api/reports */
  async list(): Promise<object> {
    const now = this.now(), e0 = await this.eligible(), notE = e0 === "unchecked" ? null : e0, a = this.signIn(), paused = Math.max(this.d.journal.pausedUntil(now), this.s.backoffUntil > now ? this.s.backoffUntil : 0);
    const login = a && this.s.mode !== "off" && this.s.firstSendConfirmed ? await this.loginOf(a) : ""; // C4: never before the first confirmation
    const rows: ReportRow[] = this.d.journal.rows(now).map((r) => {
      const st0 = this.stateOf(r), held = st0 === "ready" && this.s.manifestHeld, state: RowState = held ? "held" : st0, iss = this.s.issues[r.sig];
      const canSend = this.s.mode !== "off" && !notE && !paused && (["ready", "signin", "queued", "opened"].includes(state) || held) && !!this.repoFor(r.component) && !!this.vocab();
      return { sig: r.sig, component: r.component, kind: r.kind, frame: r.topFrame, count: r.count, first: r.firstSeen, last: r.lastSeen, state, stateText: STATE_TEXT[state], why: held ? NOT_ELIGIBLE["no-manifest"] : r.why, ...(held ? { reason: "no-manifest" } : {}),
        ...(iss ? { issue: { n: iss.n, url: iss.url } } : {}), canSend, security: this.isSecurity(r.sig) };
    });
    return { mode: this.s.mode, firstSendConfirmed: this.s.firstSendConfirmed, signin: { kind: a ? (a.from === "gh" ? "cli" : "settings") : "none", ...(login ? { login } : {}) },
      eligible: e0 === "unchecked" ? null : !notE, ...(e0 === "unchecked" ? { unchecked: { reason: this.uncheckedWhy, ...(UNCHECKED[this.uncheckedWhy] ? { text: UNCHECKED[this.uncheckedWhy] } : {}) } } : {}), ...(notE ? { notEligible: { reason: notE, text: NOT_ELIGIBLE[notE] } } : {}), ...(paused ? { pausedUntil: paused } : {}),
      rows, sent: this.s.sent.slice(-200).reverse() };
  }
  private isSecurity(sig: string): boolean { const e = this.d.journal.entry(sig); return !!e && securitySite(e.frames); }

  // ---------------- the user's choices ----------------
  /** POST /api/reports/mode. "off" = Stop reporting: nothing more leaves, the queue is emptied. */
  setMode(m: unknown): { ok: true; mode: Mode } | { ok: false; error: string } {
    if (!MODES.includes(m as Mode)) return { ok: false, error: `mode must be one of ${MODES.join(", ")}` };
    this.s.mode = m as Mode;
    if (m === "off") { rmSync(this.outbox, { recursive: true, force: true }); this.s.opened = {}; }
    else if (m !== "auto") for (const x of this.outboxEntries()) if (x.by === "auto") this.unqueue(x.sig); // C1: what the automatic mode chose goes with it
    this.save(); return { ok: true, mode: this.s.mode };
  }
  /** POST /api/reports/dismiss: "one" = never this signature; "kind" = never this component's kind. */
  dismiss(sig: unknown, scope: unknown): { ok: true; state: RowState } | { ok: false; status: number; error: string } {
    if (typeof sig !== "string" || !SIG.test(sig)) return { ok: false, status: 400, error: "sig: a report signature (v1- and 12 hex digits) is required" };
    if (scope !== "one" && scope !== "kind") return { ok: false, status: 400, error: "scope must be one or kind" };
    const e = this.d.journal.entry(sig); if (!e) return { ok: false, status: 404, error: SAY.unknown };
    if (scope === "one") { if (!this.s.dismissed.includes(sig)) this.s.dismissed.push(sig); }
    else { const k = `${e.component}|${e.kind}`; if (!this.s.dismissedKinds.includes(k)) this.s.dismissedKinds.push(k); }
    rmSync(join(this.outbox, `${sig}.json`), { force: true });
    this.save(); return { ok: true, state: "dismissed" };
  }

  // ---------------- sending ----------------
  private today() { const d = new Date(this.now()).toISOString().slice(0, 10); if (this.s.day.date !== d) this.s.day = { date: d, issues: 0, comments: 0 }; return this.s.day; }
  /** The outbox entries: `<sig>.json` = {sig, at, by}. An entry without a valid `by` counts as the automatic mode's. */
  private outboxEntries(): { sig: string; by: By; hash?: string }[] {
    let names: string[] = []; try { names = readdirSync(this.outbox).filter((x) => /^v1-[0-9a-f]{12}\.json$/.test(x)); } catch {}
    return names.map((n) => { let by: By = "auto", hash: string | undefined; try { const j = JSON.parse(readFileSync(join(this.outbox, n), "utf8")); if (j?.by === "user") by = "user"; if (typeof j?.hash === "string" && /^[0-9a-f]{64}$/.test(j.hash)) hash = j.hash; } catch {} return { sig: n.slice(0, -5), by, ...(hash ? { hash } : {}) }; });
  }
  /** C2: may this send still go on? Off always stops it; the automatic mode's send stops when the mode left auto. */
  private stopped(by: By) { return this.s.mode === "off" || (by === "auto" && this.s.mode !== "auto"); }
  private queue(sig: string, by: By): boolean {
    if (this.stopped(by)) return false; // C2: a mode switched meanwhile wins
    mkdirSync(this.outbox, { recursive: true, mode: 0o700 }); const f = join(this.outbox, `${sig}.json`); checkWrite(f, "problem reports", this.d.apadDir);
    writeFileSync(f, JSON.stringify({ sig, at: this.now(), by, ...(by === "user" && this.cur.hash ? { hash: this.cur.hash } : {}) }) + "\n", { mode: 0o600 }); return true; // R4: the user's entry keeps the hash of the text shown
  }
  private unqueue(sig: string) { rmSync(join(this.outbox, `${sig}.json`), { force: true }); }
  private record(sig: string, d: Omit<Done, "date" | "version">, list = true) {
    const date = new Date(this.now()).toISOString(), version = this.d.facts().version;
    (this.s.done[sig] ??= []).push({ ...d, date, version });
    if (list) this.s.sent.push({ sig, what: d.what === "regression" ? "comment" : d.what, ...(d.n ? { n: d.n } : {}), url: d.url, date });
    if (this.s.sent.length > 500) this.s.sent = this.s.sent.slice(-500);
  }
  /** A rate-limit answer (secondary limit, or the primary one used up): back off 1 h. */
  private limited(r: Answer) { return r.ok && (r.status === 429 || (r.status === 403 && /rate limit/i.test(String(r.json?.message ?? "")))); }
  private searchQ(repo: string, sig: string) { return `/search/issues?q=${encodeURIComponent(`repo:${repo} is:issue in:body "apad-sig: ${sig}"`)}&per_page=10`; }
  /** The issue of this signature on GitHub (the oldest open one, else the oldest), null = none, or why it is not known. */
  private async search(repo: string, sig: string, a: Auth | null): Promise<{ ok: true; issue: Issue | null } | { ok: false; limited?: boolean; unauthorized?: boolean }> {
    const r = await api("GET", this.searchQ(repo, sig), a);
    // L4: a 403 on search is the rate limit; a 401 a refused sign-in
    if (!r.ok || r.status !== 200 || !Array.isArray(r.json?.items)) return { ok: false, limited: r.ok && (r.status === 403 || r.status === 429), unauthorized: r.ok && r.status === 401 };
    const marker = `<!-- apad-sig: ${sig} -->`, labelsOf = (i: any): string[] => (Array.isArray(i?.labels) ? i.labels : []).map((l: any) => String(l?.name ?? l)).filter(Boolean);
    // L8: an issue the receiving workflow closed as invalid-report (forged or malformed) is not this report
    const items = r.json.items.filter((i: any) => Number.isInteger(i?.number) && typeof i?.body === "string" && i.body.split(/\r?\n/).includes(marker) && !i.pull_request && typeof i.html_url === "string" && i.html_url.startsWith("https://") && !labelsOf(i).includes("invalid-report"))
      .sort((x: any, y: any) => (x.state === y.state ? x.number - y.number : x.state === "open" ? -1 : 1));
    const i = items[0]; if (!i) return { ok: true, issue: null };
    return { ok: true, issue: { repo, n: i.number, url: i.html_url, state: i.state === "closed" ? "closed" : "open", labels: (i.labels ?? []).map((l: any) => String(l?.name ?? l)).filter(Boolean), at: this.now() } };
  }
  /** The release a closed issue's fix came in, from the release comment of the repository's owner or members. */
  private async releasedIn(iss: Issue, a: Auth | null): Promise<string> {
    const r = await api("GET", `/repos/${iss.repo}/issues/${iss.n}/comments?per_page=100`, a);
    if (!r.ok || r.status !== 200 || !Array.isArray(r.json)) return "";
    let tag = "";
    for (const c of r.json) if (["OWNER", "MEMBER", "COLLABORATOR"].includes(c?.author_association)) { const m = String(c?.body ?? "").match(/^Released in (v\d{4}\.\d{2}\.\d{2}-[0-9a-f]{7})\b/m); if (m) tag = m[1]; }
    return tag;
  }
  /** Is this install's version newer than the release `tag` (a later commit day; `dev` never is)? */
  private newerThan(tag: string): boolean { const v = this.d.facts().version; return VERSION_RE.test(v) && VERSION_RE.test(tag) && v.slice(1, 11) > tag.slice(1, 11); }

  /** POST /api/reports/send (`user` + `hash`: the user chose Send after seeing exactly this text, C3; that is also the
   *  first confirmation), the automatic mode and the outbox (an entry keeps who chose it, C1). Never throws for
   *  GitHub's answers; each refusal is one plain sentence. */
  send(sig: unknown, o: SendOpts = { user: true }): Promise<SendResult> {
    const p = this.chain.then(() => this.sendNow(sig, o)); // L1: one send after the other (the user's, the outbox's, the automatic round's)
    this.chain = p.catch(() => {});
    return p;
  }
  private chain: Promise<unknown> = Promise.resolve();
  /** the send under way (sends run one at a time): the user's, with the hash of the text they were shown */
  private cur: { user: boolean; typed: boolean; hash?: string } = { user: false, typed: false };
  /** R4/R5: the text about to be posted is the one the user was shown (sends without the user need no hash) */
  private asShown(t: { title: string; body: string }) { return !this.cur.user || this.cur.hash === textHash(t.title, t.body); }
  private async sendNow(sig: unknown, o: SendOpts): Promise<SendResult> {
    if (typeof sig !== "string" || !SIG.test(sig)) return { ok: false, status: 400, error: "sig: a report signature (v1- and 12 hex digits) is required" };
    if (o.prefer !== undefined && o.prefer !== "link") return { ok: false, status: 400, error: "path: only link may be chosen" };
    if (o.hash !== undefined && (typeof o.hash !== "string" || !/^[0-9a-f]{64}$/.test(o.hash))) return { ok: false, status: 400, error: "hash: the hash the preview gave (64 hex digits) is required" };
    const by: By = o.user ? "user" : "auto", typed = o.user && !o.outbox; // typed = the click itself, with its hash
    if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off };
    if (!o.user && !this.s.firstSendConfirmed) return { ok: false, status: 409, error: SAY.unconfirmed };
    const row = this.faultRow(sig); if (!row) return { ok: false, status: 404, error: SAY.unknown };
    const state = this.stateOf(row);
    if (state === "dismissed" || state === "suppressed") { this.unqueue(sig); return { ok: false, status: 409, error: SAY.dismissed, state }; }
    if (!["ready", "queued", "signin", "opened", "fix-coming"].includes(state) || (state === "fix-coming" && row.state !== "ready")) return { ok: false, status: 409, error: state === "waiting" || state === "held" || ["claude-code", "environment", "misuse"].includes(state) ? SAY.notReady : SAY.done, state };
    if (this.d.journal.pausedUntil(this.now())) return { ok: false, status: 409, error: SAY.paused };
    const rep = this.report(sig);
    if (!rep.ok) { if (rep.held) { this.s.held[sig] = "privacy"; this.unqueue(sig); this.save(); return { ok: false, status: 409, error: SAY.privacy, state: "privacy" }; } return { ok: false, status: 409, error: SAY[rep.why] }; }
    this.cur = { user: o.user, typed, ...(o.user && o.hash ? { hash: o.hash } : {}) };
    const backoff = this.s.backoffUntil > this.now();
    // R3: the sign-in's login is known before a cannot-file mark is compared (asked only after the first confirmation,
    // and not while GitHub asks APAD to wait)
    const a0 = this.signIn();
    if (a0 && this.s.firstSendConfirmed && !backoff) { await this.loginOf(a0); if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off }; }
    // R1: the path first: the link path needs the user there, never queues, and works under a back-off
    const path = this.pathFor(rep.repo, o.prefer);
    if (path === "link" && !typed) { this.unqueue(sig); this.save(); return { ok: false, status: 409, error: SAY.needsUser, state: "signin" }; } // R2: never without the user
    // S1: the link path with an open issue known here: nothing is sent and no text prefilled; the page opens the issue
    // T1: the user's Send on the link path searches first (not during a back-off: then the issue as last seen here);
    // the result corrects what is known here, and only an issue the search finds open is opened instead of the form
    let searched = false;
    // C4: before the first confirmed send nothing is asked: the text shown (the report) must match first
    if (typed && !this.s.firstSendConfirmed && !this.asShown(rep)) return { ok: false, status: 409, error: SAY.changed, state: "changed" };
    if (path === "link" && !rep.security && typed) {
      if (backoff) {
        const k = this.knownOpen(sig);
        if (k) { this.save(); return { ok: true, state, open: k.url, text: `As last seen, this was already reported as #${k.n}: you can add a thumbs-up there.` }; }
      } else {
        const found = await this.search(rep.repo, sig, null); // unauthenticated (allowed: 10 a minute)
        if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off };
        if (found.ok) {
          searched = true;
          if (found.issue) this.s.issues[sig] = found.issue; else delete this.s.issues[sig];
          if (found.issue?.state === "open") { this.save(); return { ok: true, state, open: found.issue.url, text: `Already reported as #${found.issue.n}: you can add a thumbs-up there.` }; }
        } else if (!found.ok && found.limited) this.s.backoffUntil = this.now() + BACKOFF_MS;
      }
    }
    // C3/R4/R5: the user's Send (or their queued entry) names the text it was shown; built again here, it must be the same
    const expect = path === "api" && !rep.security ? this.shown(sig, rep) : rep;
    if (o.user && !this.asShown(expect)) { if (o.outbox) this.unqueue(sig); this.save(); return { ok: false, status: 409, error: SAY.changed, state: "changed" }; }
    if (typed && !this.s.firstSendConfirmed) { this.s.firstSendConfirmed = true; this.save(); }
    if (rep.security && !o.user) return { ok: false, status: 409, error: "A security-relevant problem is sent only after you choose Send." };
    // L4: while GitHub asks APAD to wait, nothing is asked at all (the link path asks nothing it needs)
    if (backoff && path === "api") { if (!this.queue(sig, by)) return { ok: false, status: 409, error: SAY.off }; this.save(); return { ok: false, status: 503, error: SAY.backoff, state: "queued" }; }
    const e0 = backoff ? await this.eligible() : null;
    if (backoff && e0 === "unchecked" && !installRelease(this.d.apadDir)) { this.save(); return { ok: false, status: 409, error: SAY.laterCheck, state: "held" }; } // S3: held, not refused
    const notE = backoff ? (e0 === "unchecked" ? "no-manifest" : e0) : await this.verifyInstall();
    if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off }; // C2: re-read after every wait
    if (notE === "no-manifest" && installRelease(this.d.apadDir)) { this.s.manifestHeld = true; this.save(); return { ok: false, status: 409, error: NOT_ELIGIBLE[notE], state: "held" }; }
    if (notE) { this.save(); return { ok: false, status: 409, error: NOT_ELIGIBLE[notE] }; }
    if (this.s.manifestHeld) { this.s.manifestHeld = false; this.save(); }
    try {
      if (path === "link") return await this.sendLink(sig, rep, by, backoff || searched || typed);
      const a = this.signIn()!;
      return rep.security ? await this.sendPrivate(sig, rep, a, by) : await this.sendApi(sig, rep, a, by);
    } finally { this.save(); }
  }
  private offline(sig: string, by: By, r?: Answer): SendResult {
    const limited = !!r && this.limited(r);
    if (limited) this.s.backoffUntil = this.now() + BACKOFF_MS;
    if (!this.queue(sig, by)) return { ok: false, status: 409, error: SAY.off };
    return { ok: false, status: 503, error: limited ? SAY.backoff : SAY.offline, state: "queued" };
  }
  /** L4: GitHub answered 401: this sign-in is not used again in this run (the link path is offered), nothing retried. */
  private unauthorized(sig: string, a: Auth): SendResult {
    this.refused401.add(createHash("sha256").update(a.token).digest("hex"));
    this.unqueue(sig); return { ok: false, status: 409, error: SAY.refusedSignin, state: "signin" };
  }
  private async sendApi(sig: string, rep: { title: string; body: string; repo: string }, a: Auth, by: By): Promise<SendResult> {
    const found = await this.search(rep.repo, sig, a);
    if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off };
    if (!found.ok) return found.unauthorized ? this.unauthorized(sig, a) : this.offline(sig, by, found.limited ? { ok: true, status: 429, json: null } : undefined);
    const iss = found.issue, f = this.d.facts();
    if (!iss) {
      delete this.s.issues[sig]; // S2: the search corrects the issue known here first, so the next preview shows the report
      const day = this.today();
      if (day.issues >= DAY_ISSUES) { if (!this.queue(sig, by)) return { ok: false, status: 409, error: SAY.off }; return { ok: false, status: 429, error: SAY.dayIssues, state: "queued" }; }
      if (!this.asShown(rep)) { this.unqueue(sig); return { ok: false, status: 409, error: SAY.changed, state: "changed" }; }
      day.issues++; this.save(); // L1: counted before the request, given back when nothing was created
      const r = await api("POST", `/repos/${rep.repo}/issues`, a, { title: rep.title, body: rep.body });
      if (r.ok && r.status === 201 && Number.isInteger(r.json?.number)) {
        this.unqueue(sig);
        const url = String(r.json.html_url ?? `https://github.com/${rep.repo}/issues/${r.json.number}`);
        this.s.issues[sig] = { repo: rep.repo, n: r.json.number, url, state: "open", labels: [], at: this.now() };
        this.record(sig, { what: "issue", n: r.json.number, url });
        return { ok: true, state: "sent", text: `Sent as #${r.json.number}.` };
      }
      this.today().issues = Math.max(0, this.today().issues - 1);
      if (r.ok && r.status === 401) return this.unauthorized(sig, a);
      if (r.ok && (r.status === 403 || r.status === 404 || r.status === 410) && !this.limited(r)) { // L2: this sign-in may not open issues here
        await this.loginOf(a); const who = this.signKey(a); // R3: stored only with a known login
        if (who) this.s.cannotFile = [...this.s.cannotFile.filter((x) => x.repo !== rep.repo), { repo: rep.repo, who, at: this.now() }];
        this.unqueue(sig); return { ok: false, status: 409, error: SAY.cannotFile, state: "signin" };
      }
      return this.offline(sig, by, r);
    }
    this.s.issues[sig] = iss;
    if (iss.state === "closed") {
      if (iss.labels.some((l) => SUPPRESS.includes(l))) { if (!this.s.suppressed.includes(sig)) this.s.suppressed.push(sig); this.unqueue(sig); return { ok: true, state: "suppressed", text: "APAD's developer decided this is not APAD's problem; it is not sent." }; }
      const tag = iss.labels.includes("released") ? await this.releasedIn(iss, a) : "";
      if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off };
      if (tag) iss.releasedIn = tag;
      iss.checkedBy = f.version; // the automatic round asks again only from another version
      const already = (this.s.done[sig] ?? []).some((d) => d.what === "regression" && d.version === f.version);
      if (!tag || !this.newerThan(tag) || already) { this.unqueue(sig); return { ok: true, state: "fix-coming", text: `#${iss.n} is closed; its fix is on its way.` }; }
      return this.comment(sig, rep.repo, iss, a, true, by);
    }
    // one comment per signature from this install; again only from a newer version
    const mine = this.s.done[sig] ?? [], own = mine.some((d) => d.what === "issue"), commented = mine.filter((d) => d.what === "comment" || d.what === "regression");
    if (own || commented.some((d) => !this.newerThan(d.version))) { this.unqueue(sig); return { ok: true, state: own ? "sent" : "commented", text: `Already reported as #${iss.n}.` }; }
    return this.comment(sig, rep.repo, iss, a, false, by);
  }
  private async comment(sig: string, repo: string, iss: Issue, a: Auth, regression: boolean, by: By): Promise<SendResult> {
    const day = this.today(), f = this.d.facts(), row = this.faultRow(sig);
    if (day.comments >= DAY_COMMENTS) { if (!this.queue(sig, by)) return { ok: false, status: 409, error: SAY.off }; return { ok: false, status: 429, error: SAY.dayComments, state: "queued" }; }
    void f; void row;
    // R5: the user was shown this comment (its issue known here when they looked), else they see it first: nothing posted
    const ct = this.commentText(sig, iss.n, regression), body = ct.body;
    if (!this.asShown(ct)) { this.unqueue(sig); return { ok: false, status: 409, error: SAY.changed, state: "changed" }; }
    if (!this.leakFree(body)) { this.s.held[sig] = "privacy"; this.unqueue(sig); return { ok: false, status: 409, error: SAY.privacy, state: "privacy" }; }
    if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off };
    day.comments++; this.save(); // L1: counted before the request
    const r = await api("POST", `/repos/${repo}/issues/${iss.n}/comments`, a, { body });
    if (r.ok && r.status === 201) {
      this.unqueue(sig);
      const url = String(r.json?.html_url ?? iss.url);
      this.record(sig, { what: regression ? "regression" : "comment", n: iss.n, url });
      return { ok: true, state: "commented", text: regression ? `Reported again on #${iss.n}: seen after its fix.` : `Added to #${iss.n}.` };
    }
    this.today().comments = Math.max(0, this.today().comments - 1);
    if (r.ok && r.status === 401) return this.unauthorized(sig, a);
    // L2: a refused comment on one issue (locked, …) says nothing about opening issues: no mark, nothing retried
    if (r.ok && (r.status === 403 || r.status === 404 || r.status === 410 || r.status === 422) && !this.limited(r)) { this.unqueue(sig); return { ok: false, status: 409, error: SAY.refusedComment }; }
    return this.offline(sig, by, r);
  }
  private async sendPrivate(sig: string, rep: { title: string; body: string; repo: string }, a: Auth, by: By): Promise<SendResult> {
    if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off };
    const r = await api("POST", `/repos/${rep.repo}/security-advisories/reports`, a, { summary: rep.title, description: rep.body });
    if (r.ok && r.status === 201 && typeof r.json?.html_url === "string") {
      this.unqueue(sig); this.record(sig, { what: "private", url: r.json.html_url });
      return { ok: true, state: "private", text: "Sent as a private security report." };
    }
    if (r.ok && r.status === 401) return this.unauthorized(sig, a);
    // not switched on, or this sign-in may not: this report takes the link path (L2: the repository is not marked)
    if (r.ok && (r.status === 403 || r.status === 404 || r.status === 422) && !this.limited(r)) {
      if (!this.cur.typed) { this.unqueue(sig); return { ok: false, status: 409, error: SAY.needsUser, state: "signin" }; } // R2: the form needs the user there
      return this.sendLink(sig, { ...rep, security: true }, by);
    }
    return this.offline(sig, by, r);
  }
  /** The link path: the page opens the returned address. A new issue is found later by a search (tick). */
  private async sendLink(sig: string, rep: { title: string; body: string; repo: string; security: boolean }, by: By, noSearch = false): Promise<SendResult> {
    this.unqueue(sig);
    if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off };
    if (rep.security) { this.s.opened[sig] = { repo: rep.repo, at: this.now(), private: true }; return { ok: true, state: "opened", open: this.linkUrl(rep.repo, rep.title, rep.body, true), text: "Paste the report shown into GitHub's private report form." }; }
    if (rep.body.length >= LINK_BODY_MAX) return { ok: false, status: 409, error: "The report is too long for GitHub's form." };
    const found = noSearch ? { ok: false as const } : await this.search(rep.repo, sig, null); // unauthenticated (allowed: 10 a minute); none under a back-off
    if (this.stopped(by)) return { ok: false, status: 409, error: SAY.off };
    if (found.ok && found.issue && found.issue.state === "open") { // S1: known from now on; nothing is recorded as sent
      this.s.issues[sig] = found.issue;
      return { ok: true, state: "ready", open: found.issue.url, text: `Already reported as #${found.issue.n}: you can add a thumbs-up there.` };
    }
    if (found.ok && !found.issue) delete this.s.issues[sig]; // S2: the search corrects what was known
    this.s.opened[sig] = { repo: rep.repo, at: this.now() };
    return { ok: true, state: "opened", open: this.linkUrl(rep.repo, rep.title, rep.body, false), text: "GitHub opens with the report filled in: choose Submit there." };
  }

  // ---------------- in the background ----------------
  private lastLinkSearch = 0;
  private linkCursor = 0;
  private busy = false;
  /** One background round (the server calls it every minute, at start, and after a fault was kept): link-path issues
   *  found by search, the outbox (at start and every 15 min while not empty: the user's entries in ask or auto mode,
   *  the automatic mode's only in auto mode, C1), automatic sends. Nothing while off. */
  async tick(o: { outbox?: boolean } = {}): Promise<void> {
    if (this.busy || this.s.mode === "off") return;
    this.busy = true;
    try {
      const now = this.now();
      for (const [sig, x] of Object.entries(this.s.opened)) if (now - x.at > LINK_KEEP_MS) delete this.s.opened[sig]; // L7: expired ones first
      const opened = Object.entries(this.s.opened).filter(([, x]) => !x.private && !x.existing);
      if (opened.length && now - this.lastLinkSearch >= LINK_SEARCH_MS && this.s.backoffUntil <= now) {
        this.lastLinkSearch = now;
        const start = this.linkCursor % opened.length, take = [...opened.slice(start), ...opened.slice(0, start)].slice(0, 5); // L7: in turn
        this.linkCursor = start + take.length;
        for (const [sig, x] of take) {
          if (this.s.mode === "off") break;
          const f = await this.search(x.repo, sig, null);
          if (!f.ok && f.limited) { this.s.backoffUntil = this.now() + BACKOFF_MS; break; }
          if (f.ok && f.issue && this.s.opened[sig]) { delete this.s.opened[sig]; this.s.issues[sig] = f.issue; this.record(sig, { what: "issue", n: f.issue.n, url: f.issue.url }); }
        }
        this.save();
      }
      if (!this.s.firstSendConfirmed) return; // C4: nothing before the first confirmed send
      if (o.outbox) for (const x of this.outboxEntries()) {
        if (!this.faultRow(x.sig) || (x.by === "auto" && this.s.mode !== "auto")) { this.unqueue(x.sig); continue; } // C1
        await this.send(x.sig, { user: x.by === "user", outbox: true, ...(x.hash ? { hash: x.hash } : {}) });
      }
      if (this.s.mode !== "auto" || !this.signIn()) return; // automatic sending needs a sign-in (the link path needs the user)
      for (const r of this.d.journal.rows(this.now())) {
        if (this.s.mode !== "auto") break;
        const st = this.stateOf(r), iss = this.s.issues[r.sig];
        if (this.isSecurity(r.sig) || !(st === "ready" || (st === "fix-coming" && r.state === "ready" && iss?.checkedBy !== this.d.facts().version))) continue;
        await this.send(r.sig, { user: false });
      }
    } catch (e) { console.error("reports: a background round failed:", String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)); }
    finally { this.busy = false; }
  }
  /** Is the outbox empty? */
  outboxEmpty(): boolean { try { return !readdirSync(this.outbox).some((x) => x.endsWith(".json")); } catch { return true; } }
}
