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
//            storm breaker of server/faults.ts; a 403/429 rate-limit answer backs off 1 h; what waits to go is
//            retried every 15 min while there is any; APAD_NO_FETCH honoured.
//  the yes   (D123 l) counts only in the server it was given to: the user's queued Sends are kept in memory, and the choice
//            "Send automatically" holds until the server ends. Every program of this user can write the state folder, so
//            what is read from it (an entry of the outbox, the mode) is never a yes: after a restart the page asks again.
//            <state>/faults/outbox/ holds the automatic mode's entries only.
//  eligible  only an install whose program files match its PUBLISHED release's manifest (fetched as the update core
//            trusts a release: package + SHA256SUMS; not fetchable = held), or a development checkout whose signed-in
//            login owns the release repository (SPEC D123 e, Q7).
//  tickets   (D123 l) opening the preview for a Send gives one ticket: in memory, for one Send within 10 minutes, bound to
//            the signature, the exact title and text, the repository (and issue), the GitHub account and the way. Send
//            builds everything again; what differs is refused and shown again. A report the user asked for goes only so,
//            also while reporting is off: that one, with nothing queued, confirmed or switched on.
//  consent   the state keeps which text about the reports the user agreed to (CONSENT_TEXT). A kind of problem that text says
//            nothing of goes neither by itself nor by a Send before the user has agreed to the new one. STAYS: what does not
//            leave this computer in this version, whatever was chosen.
//  state     <state>/faults/reports.json (0600, written whole by tmp + rename): mode, that text's number, the first confirmation, what was
//            sent, what the user dismissed, what GitHub answered about each signature, the day's counts.
// Same code on Linux and Windows (the rename retries on Windows: os.ts replaceFile; the browser is opened by the page).
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkWrite, kind as folderKind, MANIFEST_NAME, programList, walk } from "./layout";
import { writeAtomic } from "./os";
import { api, type Answer } from "./github";
import { auth as authOf, movedTo, releaseManifest, tagOf, type Auth } from "./release";
import { build, buildComment, COMPONENTS, isSeen, KINDS, privateOnly, SEEN_KINDS, validate, validTitle, TAG, VERSION_RE, versionOrder, type Input, type Vocab } from "./report-schema";
import { STATE_TEXT as FAULT_TEXT, type FaultJournal, type Row as FaultRow } from "./faults";
import { FLOWS } from "./flows";
import { homeForms, localValues, Scanner } from "../tools/leak-check";
import * as Rules from "./report-rules";
import { flow } from "./recorder";

export type Mode = "off" | "ask" | "auto";
export const MODES: Mode[] = ["off", "ask", "auto"];
/** D123 k: the most searches one background round makes (the link path's and the re-looks together): GitHub's search
 *  allows 10 a minute without a sign-in, and the round runs once a minute. */
const ROUND_SEARCHES = 5;
export const DAY_ISSUES = 3, DAY_COMMENTS = 10, BACKOFF_MS = 3600_000, OUTBOX_MS = 15 * 60_000, LINK_SEARCH_MS = 60_000, LINK_KEEP_MS = 7 * 86400_000, LINK_BODY_MAX = 6000;
/** D123 l: how long a ticket holds, how many are kept, and how long a report the user asked for waits for the yes. */
export const TICKET_MS = 10 * 60_000, TICKETS_MAX = 50, ASKED_MS = 7 * 86400_000;
/** The number of the text that says what a report holds (`#rep-consent` in web/index.html carries it too). It is raised whenever
 *  a report can hold more than the text said, and with it goes what `isTold` answers. 1: a report is about an error. 2: also
 *  what APAD was doing, waited for and used, and the user's own answers (the kinds of format v2). */
export const CONSENT_TEXT = 2;
const isTold = (kind: string, text: number) => text >= CONSENT_TEXT || !isSeen(kind);
/** Signs that stay on this computer in this version: when they are a fault is not known well enough yet (D123 p). */
export const STAYS: readonly string[] = ["busy", "repeat"];
/** A row's state (SPEC D123 e): the stable keys the page uses, with their words. */
export const STATE_TEXT = {
  ...FAULT_TEXT,
  privacy: "held by the privacy check", signin: "waiting for a GitHub sign-in", opened: "opened on GitHub: submit it there",
  queued: "queued: sent when GitHub can be reached", sent: "sent", commented: "commented", private: "private report sent (security)",
  local: "stays on this computer", "fix-coming": "fix on its way", fixed: "fixed in a newer version: Update", suppressed: "not APAD's (decided by its developer)", dismissed: "not sent: you chose not to",
} as const;
export type RowState = keyof typeof STATE_TEXT;
/** A row queued because the day's limit was reached (GitHub is reachable): it goes out tomorrow (UTC). */
const CAP_TEXT = { issues: "queued: today's limit of new reports is reached, so it goes out tomorrow", comments: "queued: today's limit of comments is reached, so it goes out tomorrow" } as const;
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
  unconfirmed: "Whether this APAD may send is checked when you post the first report.",
  manifest: "This APAD's program files are checked against its published release when you post the first report.",
  backoff: "Whether this APAD may send is checked when GitHub can be reached again.",
  unreachable: "Whether this development copy may send could not be checked: GitHub was not reachable. It is checked again when you next open a report to post it.",
} as const;
/** Words of a refused send (the answer's `error`). */
const SAY = {
  off: "Problem reports are off. Nothing was sent.",
  laterCheck: "Whether this APAD may send is checked when GitHub can be reached again.",
  devUnreachable: "Whether this development copy may send could not be checked: GitHub was not reachable. Nothing was sent; try again later.",
  unconfirmed: "The first report is sent only after you have seen it and chosen to post it.",
  unknown: "There is no such problem in the list.",
  notReady: "This problem is not ready to be sent (it has not repeated, or it is not APAD's).",
  dismissed: "You chose not to send this one.",
  paused: "Sending is paused: many different problems appeared within an hour.",
  backoff: "GitHub asked APAD to wait; it tries again within the hour.",
  noVocab: "A file of APAD is missing, so it cannot make a report. Update APAD to bring it back. Nothing was sent.",
  noRepo: "This APAD does not know the repository to report to. Nothing was sent.",
  privacy: "The report did not pass the privacy check, so it was not sent.",
  dayIssues: `At most ${DAY_ISSUES} new reports a day are sent; this one is queued for tomorrow.`,
  dayComments: `At most ${DAY_COMMENTS} comments a day are sent; this one is queued for tomorrow.`,
  cannotFile: "This GitHub sign-in cannot open issues on APAD's repository. Open the report again: it can then be posted on GitHub itself.",
  offline: "GitHub could not be reached; the report is queued and sent later.",
  changed: "The report changed since it was shown, so nothing was posted. Open it again and read it before you post it.",
  needsUser: "This one is posted on GitHub itself, which needs you there: open the report and choose Open GitHub.",
  refusedSignin: "GitHub did not accept this GitHub sign-in. Open the report again: it can then be posted on GitHub itself. Or enter another sign-in.",
  refusedComment: "GitHub refused the comment on that issue. Nothing was sent.",
  fixed: "The fix for this problem is out: update APAD to get it. Nothing was sent.",
  fixComing: "This problem is reported and fixed already. The update with the fix is not out yet; the Update page offers it when it is. Nothing was sent.",
  asked: "You asked for this report, so it is sent only after you have seen it and chosen to post it.",
  ticket: "What was shown can no longer be posted: it was used already, or shown more than 10 minutes ago. Nothing was sent. Look at the report again.",
  noAccount: "GitHub could not be reached, so APAD cannot say under which account the report would be posted. Try again; if your browser reaches GitHub, you can also post it there yourself.",
  noAccountWait: "GitHub asked APAD to wait, so APAD cannot say under which account the report would be posted. Try again in an hour, or post it on GitHub yourself.",
  suppressed: "APAD's developer decided this is not APAD's problem; it is not sent.",
  local: "This kind of problem stays on this computer in this version of APAD. To report it all the same, choose Report a problem on the page Problem reports.",
  untold: "A report on this kind of problem holds more than you agreed to when you turned problem reports on. Read what is new and agree to it first; until then nothing of this kind is sent.",
  otherText: "This page shows another text than this version of APAD has. Load the page again and read what is new there.",
  undoFirst: "You chose not to send this one. Take that back first.",
  alreadyDone: "This one was already reported from here.",
  notApads: "APAD cannot make a report of this one: it holds nothing of APAD's own.",
} as const;
/** The same for the one report that may go while reports are off: it is not queued. */
const NOT_QUEUED = {
  backoff: "GitHub asked APAD to wait for an hour. Nothing was sent, and nothing is queued since problem reports are off.",
  offline: "GitHub could not be reached. Nothing was sent, and nothing is queued since problem reports are off.",
  dayIssues: `At most ${DAY_ISSUES} new reports a day are sent. Nothing was sent, and nothing is queued since problem reports are off.`,
  dayComments: `At most ${DAY_COMMENTS} comments a day are sent. Nothing was sent, and nothing is queued since problem reports are off.`,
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
/** What left this install; its exact text is kept of the newest SENT_TEXTS (not of one submitted in GitHub's form, which the user may have changed there). */
interface Sent { sig: string; /** what the page names it by, also when the problem has left the list: its kind, the place in the program and what was seen (absent: sent by a version before) */ kind?: string; frame?: string; about?: { sign?: string; what?: string }; what: "issue" | "comment" | "private"; n?: number; url: string; date: string; title?: string; body?: string }
interface Done { what: "issue" | "comment" | "private" | "regression"; n?: number; url: string; version: string; date: string }
/** `withdrawnNs`: the issues of this signature the same search found closed as withdrawn (this one too, if it is):
 *  what this install did on one of them counts as never made while it is so (report-rules didFrom); the next search
 *  replaces the list, so an issue the maintainers reinstate counts again. */
interface Issue { repo: string; n: number; url: string; state: "open" | "closed"; labels: string[]; at: number; releasedIn?: string; checkedBy?: string; withdrawnNs?: number[] }
interface Opened { repo: string; at: number; existing?: { n: number; url: string }; private?: boolean }
interface StateFile {
  v: 1; mode: Mode; /** the number of the text agreed to (CONSENT_TEXT) when reports were turned on, or since; 0 = off */ consent: number; /** the text the user said "Not now" to */ notNow: number; firstSendConfirmed: boolean; dismissed: string[]; dismissedKinds: string[]; suppressed: string[];
  done: Record<string, Done[]>; sent: Sent[];
  issues: Record<string, Issue>; held: Record<string, "privacy">; opened: Record<string, Opened>;
  /** L2: a repository where GitHub refused to create an issue for this sign-in (kind:login, never the token); tried
   *  again after a day, forgotten when the sign-in changes */
  cannotFile: { repo: string; who: string; at: number }[];
  /** L5: the last time the published manifest could not be had (tried again after 6 h) */
  manifestFailAt: number;
  day: { date: string; issues: number; comments: number }; backoffUntil: number;
  /** Q7: the published manifest of this release could not be fetched at the last send: ready rows are held */
  manifestHeld: boolean;
  /** what a development copy's eligibility check learned, with the sign-in it was checked against ("none", or kind:login,
   *  never the token) and when; used while that sign-in is the one here, dropped when it changes */
  verdict?: { v: NotEligible | null; who: string; at: number };
  /** SPEC D123 h: signatures a release the update check saw lists as fixed (its notes' `Fixes reports:` line): the
   *  release that listed it (`tag`, the one to update to) and the first release that held the fix (`first`; a regular
   *  release re-lists a fix first published in a pre-release). Judged against the running version each time: the row
   *  is "fixed" only while this version is older than `first` (report-rules listed "ahead"). */
  fixed: Record<string, { tag: string; first: string }>;
  /** D123 l: the reports the user asked for, and when; `done` once one was handed over (its fault then counts like any
   *  other as soon as it repeats) */
  asked: Record<string, { at: number; done?: true }>;
  /** the reports whose yes waited for GitHub, and since when: only so that the page can say after a restart that it has to
   *  ask again; nothing is sent because of it */
  yes: Record<string, number>;
}
/** The user's Send that waits for GitHub: in memory only. */
interface Queued { at: number; hash?: string; cap?: "issues" | "comments"; bound?: Partial<Bound> }
export interface ReportRow {
  sig: string; component: string; kind: string; frame: string; count: number; first: number; last: number;
  state: RowState; stateText: string; why: string; reason?: "no-manifest"; /** the error's message as a report has it, only words APAD knows */ says?: string; dismissedBy?: "one" | "kind"; issue?: { n: number; url: string }; fixedIn?: string; canSend: boolean; security: boolean; asked?: true; /** its yes was given to a server that ended before it could go */ again?: true; /** a report the user asked for: the part of APAD, what went wrong, the flow */ about?: { part?: string; what?: string; flow?: string };
}
export interface Preview { repo: string; title: string; body: string; hash: string; path: "api" | "link"; show: import("./report-rules").Show; linkUrl?: string; private: boolean; comment?: { n: number; url: string; regression: boolean }; existing?: { n: number; url: string; seenAt: number }; /** what was sent for it last, word for word, while that is kept */ posted?: { what: Sent["what"]; n?: number; url: string; date: string; title: string; body: string } }
/** What a Send is bound to besides its text: how it goes, where to, and as whom ("" = the user's browser decides). */
interface Bound { way: "api" | "link"; show: Rules.Show; repo: string; n: number; account: string }
interface Ticket extends Bound { sig: string; hash: string; prefer: "link" | null; at: number; /** reports were off when it was given */ off: boolean }
/** A name a user's report may hold: in a person's words, and in ones short enough for a phone ("" = none). */
export interface Choice { name: string; text: string; short: string }
/** The preview with what the user must know before the yes, and the ticket for one Send of exactly this; `cannot` instead
 *  of it says why nothing can be sent now. */
export interface Offer extends Preview { public: boolean; asked: boolean; account: { login: string; from: "settings" | "cli" } | null; ticket?: string; until?: number; cannot?: { reason: string; text: string } }
type SendResult = { ok: true; state: RowState; open?: string; text: string } | { ok: false; status: number; error: string; state?: RowState | "changed" | "ticket" | "consent" };
/** Who chose a send: the user's own Send (after seeing its text) or the automatic mode. An outbox entry keeps it. */
type By = "user" | "auto";
export interface SendOpts { user: boolean; hash?: string; prefer?: "link"; outbox?: boolean; bound?: Partial<Bound>; /** the one report shown while reports were off */ one?: boolean }
/** C3: the fingerprint of a report's exact text; a ticket (D123 l) and a queued yes hold it. */
const MANIFEST_RETRY_MS = 6 * 3600_000, SENT_TEXTS = 50, CANNOT_FILE_MS = 86400_000, REFRESH_MS = 86400_000;
export const textHash = (title: string, body: string) => createHash("sha256").update(`${title}\n${body}`).digest("hex");

const empty = (): StateFile => ({ v: 1, mode: "off", consent: 0, notNow: 0, firstSendConfirmed: false, dismissed: [], dismissedKinds: [], suppressed: [], done: {}, sent: [], issues: {}, held: {}, opened: {}, cannotFile: [], manifestFailAt: 0, day: { date: "", issues: 0, comments: 0 }, backoffUntil: 0, manifestHeld: false, fixed: {}, asked: {}, yes: {} });
const SUPPRESS = ["not-apad", "cannot-reproduce", "invalid-report"];
/** D123 g: a report the maintainers closed as `withdrawn` (a test report, or one taken down for a reason that says
 *  nothing about the problem): it counts as no issue (report-rules Known "withdrawn"), never suppresses, never fixes. */
export const WITHDRAWN = "withdrawn";
const withdrawn = (i: { state: string; labels: string[] }) => i.state === "closed" && i.labels.includes(WITHDRAWN);
const SIG = /^v1-[0-9a-f]{12}$/, RELEASED_RE = new RegExp(`^Released in (${TAG})\\b`, "m");
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");

/** The release an install says it is (its own program manifest: tag, commit, repository); null = none. Only names the
 *  release to check against: the files are judged by the published manifest (unmodified). */
export function installRelease(dir: string): { tag: string; commit: string; repo: string } | null {
  let m: any; try { m = JSON.parse(readFileSync(join(dir, MANIFEST_NAME), "utf8")); } catch { return null; }
  const commit = String(m?.commit ?? ""), tag = tagOf({ version: String(m?.version ?? ""), committed: String(m?.committed ?? ""), commit });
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
    // a user's Send that an earlier version (or anybody else) left in the outbox is no yes: said on the page, never sent
    const old = this.outboxEntries().filter((x) => x.by === "user"); for (const x of old) this.s.yes[x.sig] ??= this.now();
    if (old.length) try { this.save(); for (const x of old) this.dropEntry(x.sig); } catch (e) { console.error("reports: what waited to go could not be settled:", String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)); } // (looked at again at the next start; never sent)
  }
  private read(): StateFile {
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch { return empty(); }
    if (!j || j.v !== 1) return empty();
    const e = empty(), arr = (x: unknown) => (Array.isArray(x) ? x.filter((y) => typeof y === "string") : []), obj = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? x as any : {});
    const mode: Mode = MODES.includes(j.mode) ? j.mode : "off";
    return { ...e, mode, consent: mode === "off" ? 0 : Number.isInteger(j.consent) && j.consent > 0 ? j.consent : 1 /* turned on before the number was kept */, notNow: Number.isInteger(j.notNow) ? j.notNow : 0, firstSendConfirmed: j.firstSendConfirmed === true, dismissed: arr(j.dismissed), dismissedKinds: arr(j.dismissedKinds), suppressed: arr(j.suppressed),
      done: obj(j.done), sent: Array.isArray(j.sent) ? j.sent : [], issues: obj(j.issues), held: obj(j.held), opened: obj(j.opened), manifestFailAt: Number(j.manifestFailAt) || 0,
      cannotFile: (Array.isArray(j.cannotFile) ? j.cannotFile : []).filter((x: any) => typeof x?.repo === "string" && typeof x?.who === "string" && typeof x?.at === "number"),
      fixed: Object.fromEntries(Object.entries(obj(j.fixed)).filter(([k, x]: [string, any]) => SIG.test(k) && VERSION_RE.test(String(x?.tag)) && VERSION_RE.test(String(x?.first))).map(([k, x]: [string, any]) => [k, { tag: x.tag, first: x.first }])),
      asked: Object.fromEntries(Object.entries(obj(j.asked)).filter(([k, x]: [string, any]) => SIG.test(k) && typeof x?.at === "number").map(([k, x]: [string, any]) => [k, { at: x.at, ...(x.done === true ? { done: true as const } : {}) }])),
      yes: Object.fromEntries(Object.entries(obj(j.yes)).filter(([k, x]) => SIG.test(k) && typeof x === "number" && this.now() - x < ASKED_MS)) as Record<string, number>,
      day: { date: String(j.day?.date ?? ""), issues: Number(j.day?.issues) || 0, comments: Number(j.day?.comments) || 0 }, backoffUntil: Number(j.backoffUntil) || 0, manifestHeld: j.manifestHeld === true,
      ...(j.verdict && typeof j.verdict.who === "string" && typeof j.verdict.at === "number" && (j.verdict.v === null || Object.hasOwn(NOT_ELIGIBLE, j.verdict.v)) ? { verdict: { v: j.verdict.v, who: j.verdict.who, at: j.verdict.at } } : {}) };
  }
  private save() {
    mkdirSync(join(this.d.state, "faults"), { recursive: true, mode: 0o700 });
    checkWrite(this.file, "problem reports", this.d.apadDir); writeAtomic(this.file, JSON.stringify(this.s) + "\n");
  }
  /** The mode that counts: "Send automatically" only when it was chosen in this run of the server (else each is asked for). */
  get mode(): Mode { return this.s.mode === "auto" && !this.autoYes ? "ask" : this.s.mode; }
  private autoYes = false;
  /** the user's Sends that wait for GitHub */
  private mine = new Map<string, Queued>();
  /** Does a report wait to go (the user's yes, or an entry of the automatic mode)? */
  waiting(sig: string): boolean { return this.mine.has(sig) || existsSync(join(this.outbox, `${sig}.json`)); }
  get firstSendConfirmed() { return this.s.firstSendConfirmed; }

  // ---------------- sign-in and eligibility ----------------
  /** The sign-in reports use: the settings' token, else the GitHub CLI's; null = none (the link path). */
  signIn(): Auth | null { const t = this.d.settingsToken(); return this.d.gh === undefined ? authOf(t) : authOf(t, this.d.gh); }
  private login: { tok: string; login: string; at: number } | null = null;
  /** The signed-in login (asked of GitHub once per token and hour; only while reporting is on). "" = GitHub answered
   *  and named no login (refused the sign-in, or no usable answer to it); null = GitHub did not answer about it (not
   *  reachable, a server error, a rate limit or a back-off): not known, nothing remembered, asked again next time. */
  private async loginOf(a: Auth): Promise<string | null> {
    const key = createHash("sha256").update(a.token).digest("hex");
    if (this.login?.tok === key && this.now() - this.login.at < 3600_000) return this.login.login;
    if (this.s.backoffUntil > this.now()) return this.login?.tok === key ? this.login.login : null; // L4: nothing asked while GitHub asks APAD to wait
    const r = await api("GET", "/user", a);
    if (this.limited(r)) { this.s.backoffUntil = this.now() + BACKOFF_MS; this.save(); return null; } // a rate limit is a hold (back-off), not a verdict
    if (!r.ok || (r.status !== 200 && r.status !== 401 && r.status !== 403)) return null; // no verdict: only GitHub's answer about the sign-in is one
    const l = r.status === 200 && typeof r.json?.login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(r.json.login) ? r.json.login : "";
    this.login = { tok: key, login: l, at: this.now() };
    return l;
  }
  /** L2: the sign-in as kind and login (the login only once known; never the token). */
  private signKey(a: Auth): string | null { const k = createHash("sha256").update(a.token).digest("hex"); return this.login?.tok === k && this.login.login ? `${a.from}:${this.login.login}` : null; } // R3: unknown login = no key
  /** The login of this very sign-in, "" while it is not known. */
  private loginKnown(a: Auth): string { return this.login?.tok === createHash("sha256").update(a.token).digest("hex") ? this.login.login : ""; }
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
      if (this.mode === "off") { this.uncheckedWhy = "off"; return "unchecked"; }
      if (!this.s.firstSendConfirmed) { // C4: nothing asked; what an earlier click learned holds while its sign-in is the one here
        const w = this.whoNow(), vd = this.s.verdict;
        if (vd && w !== null && vd.who !== w) { delete this.s.verdict; this.save(); } // the sign-in changed: checked again at the next click
        else if (vd && w !== null && vd.who === w) return vd.v;
        this.uncheckedWhy = "unconfirmed"; return "unchecked";
      }
      const a = this.signIn(); if (!a) return "dev-no-signin";
      const l = await this.loginOf(a), owner = this.repoFor("apad").split("/")[0];
      if (l === null) { this.uncheckedWhy = this.s.backoffUntil > this.now() ? "backoff" : "unreachable"; return "unchecked"; } // S3: not asked during a back-off, or GitHub not reachable: checked again at the next Send
      return !l ? "dev-no-signin" : owner && l.toLowerCase() === owner.toLowerCase() ? null : "dev-not-owner";
    }
    const rel = installRelease(this.d.apadDir); if (!rel) return "no-manifest";
    const pub = this.published(); if (!pub || pub.tag !== rel.tag) { this.uncheckedWhy = "manifest"; return "unchecked"; }
    if (this.elig && this.now() - this.elig.at < 10 * 60_000) return this.elig.v;
    this.elig = { at: this.now(), v: unmodified(this.d.apadDir, pub.files) };
    return this.elig.v;
  }
  /** The sign-in here as the verdict names it: "none", kind:login, or null while its login is not known in this run. */
  private whoNow(): string | null { const a = this.signIn(); return !a ? "none" : this.signKey(a); }
  /** Keep what a development copy's check learned, with the sign-in it was checked against (when that is known). */
  private learnt(v: NotEligible | null): NotEligible | null { const w = this.whoNow(); if (w !== null) { this.s.verdict = { v, who: w, at: this.now() }; this.save(); } return v; }
  private get pubFile() { return join(this.d.state, "faults", "release-manifest.json"); }
  private published(): { tag: string; files: Record<string, string> } | null {
    try { const j = JSON.parse(readFileSync(this.pubFile, "utf8")); return typeof j?.tag === "string" && j.files && typeof j.files === "object" ? j : null; } catch { return null; }
  }
  /** At send time: the published manifest of this install's release, fetched once (as the update core trusts a release:
   *  its package and SHA256SUMS), then the files judged against it. null = eligible; "no-manifest" = it could not be had
   *  (the report is held). */
  private async verifyInstall(): Promise<NotEligible | "dev-unreachable" | null> {
    const e = await this.eligible();
    if (e !== "unchecked") return e;
    if (folderKind(this.d.apadDir) === "dev") { // the user's click (with a text shown) lets the login be asked now
      const a = this.signIn(); if (!a) return this.learnt("dev-no-signin");
      // eligible() just asked and GitHub did not answer: not asked a second time in this Send
      const l = this.s.firstSendConfirmed && this.uncheckedWhy === "unreachable" ? null : await this.loginOf(a), owner = this.repoFor("apad").split("/")[0];
      if (l === null) return "dev-unreachable"; // GitHub did not answer: a hold, nothing learnt, asked again at the next Send
      if (!l) return "dev-no-signin";
      return this.learnt(owner && l.toLowerCase() === owner.toLowerCase() ? null : "dev-not-owner");
    }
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
      errorClass: e.errorClass, errno: e.errno, frames: e.frames, message: e.message, defect: e.defect, where: e.where, ...(e.seen ? { seen: e.seen } : {}),
      count: row?.count ?? e.count, sessions: row?.sessions ?? 1, firstSeenDays: Math.floor((this.now() - e.firstSeen) / 86400_000) };
    let b: ReturnType<typeof build>;
    try { b = build(inp, v, this.d.places); } catch { return { ok: false, why: "privacy", held: true }; }
    const body = this.d.tamper ? this.d.tamper(b.body) : b.body;
    const ok = validate(body, v);
    if (!ok.ok || ok.sig !== sig || b.sig !== sig || !validTitle(b.title, ok.fields) || !this.leakFree(b.title, body)) return { ok: false, why: "privacy", held: true };
    return { ok: true, title: b.title, body, repo, security: privateOnly(ok.fields), component: e.component };
  }
  /** The leak check's content rules (secret shapes, this computer's secret values and home folder) find nothing. */
  private leakFree(...texts: string[]): boolean {
    const sc = new Scanner(this.d.apadDir, [...localValues(this.d.apadDir), ...this.d.secrets().filter((x) => x && x.length >= 8)], homeForms());
    sc.text(texts.join("\n"), "(report)", "(report)", true);
    return sc.findings.length === 0;
  }
  private faultRow(sig: string): FaultRow | undefined { return this.d.journal.rows(this.now()).find((r) => r.sig === sig); }
  /** The comment this install would post on issue #n (one per install and version; `regression` = seen after the fix). */
  private commentText(sig: string, n: number, regression: boolean): { title: string; body: string } {
    const f = this.d.facts(), row = this.faultRow(sig);
    return { title: regression ? `Comment on #${n}: seen again after the fix` : `Comment on #${n}`, body: buildComment(sig, { version: f.version, prerelease: f.prerelease, os: f.os, arch: f.arch, count: row?.count ?? 1 }, regression, isSeen(row?.kind ?? "") ? { seen: row!.seen ?? {}, v: this.vocab()! } : undefined) };
  }

  // ---------------- the facts of a signature (server/report-rules.ts decides on them) ----------------
  /** Which of the user's choices keeps a row from being sent: "kind" (never this kind) before "one" (not this one). */
  private dismissedBy(r: { sig: string; component: string; kind: string }): "one" | "kind" | null { return this.s.dismissedKinds.includes(`${r.component}|${r.kind}`) ? "kind" : this.s.dismissed.includes(r.sig) ? "one" : null; }
  private dismissedRow(r: { sig: string; component: string; kind: string }) { return this.s.dismissed.includes(r.sig) || this.s.dismissedKinds.includes(`${r.component}|${r.kind}`); }
  /** Eligibility as the table knows it (no request: `eligible()` asks nothing before the first confirmation). */
  private async eligibleFact(): Promise<Rules.SigFacts["eligible"]> {
    const e = await this.eligible();
    if (e === null) return "yes";
    if (e === "unchecked") return installRelease(this.d.apadDir) && this.now() - this.s.manifestFailAt < MANIFEST_RETRY_MS ? "held" : "unchecked";
    return "no";
  }
  /** Everything the table needs about one signature, with time applied here (fresh = searched within a day). */
  private factsOf(r: FaultRow, eligible: Rules.SigFacts["eligible"]): Rules.SigFacts {
    const sig = r.sig, iss = this.s.issues[sig], now = this.now(), a = this.signIn();
    const block: Rules.Block = STAYS.includes(r.seen?.sign ?? "") ? "local" : this.s.suppressed.includes(sig) ? "suppressed" : this.dismissedRow(r) ? "dismissed" : this.s.held[sig] ? "privacy" : r.state !== "ready" ? "waiting" : this.d.journal.pausedUntil(now) ? "paused" : "none";
    const known: Rules.Known = !iss ? "none" : withdrawn(iss) ? "withdrawn" : iss.state === "open" ? "open" : iss.releasedIn && this.holds(iss.releasedIn) ? "closed-released" : "closed"; // this version holds the fix: a repeat is a regression
    return { mode: this.mode, confirmed: this.s.firstSendConfirmed, block, security: this.isSecurity(sig),
      signin: !a ? "none" : this.refusedNow(a) || this.cannotFileHere(this.repoFor(r.component), a) ? "refused" : "usable",
      backoff: this.s.backoffUntil > now, eligible, known, fresh: !!iss && now - iss.at < REFRESH_MS,
      ...Rules.didFrom(this.s.done[sig] ?? [], (v) => this.newerThan(v), (n) => !!iss?.withdrawnNs?.includes(n)), // (a record on an issue last found withdrawn counts as never made)
      asked: this.askedFor(r), untold: this.untold(r.kind),
      pending: this.s.opened[sig] && !this.s.opened[sig].existing ? "opened" : this.waiting(sig) ? "queued" : "none", listed: this.listed(sig) };
  }
  /** Were reports turned on under a text that says nothing of this kind? (Off: nothing was agreed to, and the one report the
   *  user asks for says itself what it holds.) */
  private untold(kind: string): boolean { return this.mode !== "off" && !isTold(kind, this.s.consent); }
  /** Did the user ask for this report (and it still waits for their yes, or was handed over and has not repeated since)? */
  private askedFor(r: FaultRow): boolean { const x = this.s.asked[r.sig]; return !!x && (x.done ? r.state !== "ready" : this.now() - x.at < ASKED_MS); }
  /** The row's state: the table's, with the fault's own state where it is not ready (waiting, held, not APAD's). */
  private stateFrom(r: FaultRow, f: Rules.SigFacts): RowState { const st = Rules.rowState(f); return st === "waiting" ? r.state : st; }
  private linkUrl(repo: string, title: string, body: string, priv: boolean): string {
    return priv ? `https://github.com/${repo}/security/advisories/new` : `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
  }
  /** The text the table's `show` stands for (empty when nothing is sent: "existing", "none"). */
  private textOf(sig: string, show: Rules.Show, rep: { title: string; body: string }): { title: string; body: string } {
    const iss = this.s.issues[sig];
    if (show === "report") return { title: rep.title, body: rep.body };
    if ((show === "comment" || show === "regression") && iss) return this.commentText(sig, iss.n, show === "regression");
    return { title: "", body: "" };
  }
  /** GET /api/reports/preview: exactly what a Send with this path would hand over now (no request is made), from the
   *  table: the report, the comment on the issue known here, an issue to open (existing: no text), or nothing. `hash`
   *  always covers the text shown (empty text included). */
  preview(sig: string, prefer?: unknown): { ok: true; preview: Preview } | { ok: false; status: number; error: string } {
    if (!SIG.test(sig)) return { ok: false, status: 400, error: "sig: a report signature (v1- and 12 hex digits) is required" };
    if (prefer !== undefined && prefer !== "link") return { ok: false, status: 400, error: "path: only link may be chosen" };
    const r = this.report(sig);
    if (!r.ok) return { ok: false, status: r.why === "unknown" ? 404 : 409, error: SAY[r.why] };
    const row = this.faultRow(sig)!, f = this.factsOf(row, "yes" /* the preview does not depend on it */), pv = Rules.previewOf(f, prefer === "link" ? "link" : null);
    const t = this.textOf(sig, pv.show, r), iss = this.s.issues[sig], was = this.s.sent.findLast((x) => x.sig === sig);
    return { ok: true, preview: { repo: r.repo, title: t.title, body: t.body, hash: textHash(t.title, t.body), path: pv.path, private: r.security, show: pv.show,
      ...(was?.body ? { posted: { what: was.what, ...(was.n ? { n: was.n } : {}), url: was.url, date: was.date, title: was.title ?? "", body: was.body } } : {}),
      ...((pv.show === "comment" || pv.show === "regression") && iss ? { comment: { n: iss.n, url: iss.url, regression: pv.show === "regression" } } : {}),
      ...(pv.show === "existing" && iss ? { existing: { n: iss.n, url: iss.url, seenAt: iss.at }, linkUrl: iss.url } : pv.path === "link" && pv.show === "report" ? { linkUrl: this.linkUrl(r.repo, r.title, r.body, r.security) } : {}) } };
  }
  /** GET /api/reports */
  async list(): Promise<object> {
    const now = this.now(), a = this.signIn();
    const login = a && this.mode !== "off" && this.s.firstSendConfirmed ? await this.loginOf(a) : ""; // C4: never before the first confirmation
    const e0 = await this.eligible(), notE = e0 === "unchecked" ? null : e0, ef = await this.eligibleFact();
    // after the last call that can start a back-off (the login lookup): the header and the rows see the same back-off
    const paused = Math.max(this.d.journal.pausedUntil(now), this.s.backoffUntil > now ? this.s.backoffUntil : 0);
    const rows: ReportRow[] = this.d.journal.rows(now).map((r) => {
      const f = this.factsOf(r, ef), state = this.stateFrom(r, f), iss = this.s.issues[r.sig];
      // a user's Send could do something now (their click is the confirmation)
      const canSend = Rules.canSend(f) && !!this.repoFor(r.component) && !!this.vocab(); // U4: only when a Send would post, open or queue
      return { sig: r.sig, component: r.component, kind: r.kind, frame: r.topFrame, count: r.count, first: r.firstSeen, last: r.lastSeen, state, ...(r.seen ? { about: r.seen } : {}), stateText: this.lapsed(r.sig, state) ? "you said yes to this one, but APAD was restarted before it could be sent: look at it again" : state === "waiting" && r.kind === "user-report" ? "you asked for this report, and it was not sent" : state === "queued" && this.capOf(r.sig) ? CAP_TEXT[this.capOf(r.sig)!] : state === "waiting" && r.awaits ? r.awaits : STATE_TEXT[state], ...(r.message ? { says: r.message } : {}),
        why: state === "held" && f.eligible === "held" ? NOT_ELIGIBLE["no-manifest"] : r.why, ...(state === "held" && f.eligible === "held" ? { reason: "no-manifest" } : {}),
        ...(iss && !withdrawn(iss) ? { issue: { n: iss.n, url: iss.url } } : {}), ...(state === "fixed" ? { fixedIn: this.fixedIn(r.sig)! } : state === "fix-coming" && iss?.releasedIn ? { fixedIn: iss.releasedIn } : {}), canSend, security: f.security, ...(f.asked ? { asked: true as const } : {}), ...(this.lapsed(r.sig, state) ? { again: true as const } : {}), ...(state === "dismissed" && this.dismissedBy(r) ? { dismissedBy: this.dismissedBy(r)! } : {}) };
    });
    return { mode: this.mode, consent: { text: CONSENT_TEXT, agreed: this.s.consent, ...(this.s.notNow >= CONSENT_TEXT ? { notNow: true } : {}) }, ...(this.s.mode !== this.mode ? { autoEnded: true } : {}), firstSendConfirmed: this.s.firstSendConfirmed, signin: { kind: a ? (a.from === "gh" ? "cli" : "settings") : "none", ...(login ? { login } : {}), ...(this.refusedNow(a) ? { refused: true } : {}) },
      eligible: e0 === "unchecked" ? null : !notE, ...(e0 === "unchecked" ? { unchecked: { reason: this.uncheckedWhy, ...(UNCHECKED[this.uncheckedWhy] ? { text: UNCHECKED[this.uncheckedWhy] } : {}) } } : {}),
      ...(notE ? { notEligible: { reason: notE, text: NOT_ELIGIBLE[notE] } } : {}), ...(paused ? { pausedUntil: paused } : {}),
      rows, sent: this.s.sent.slice(-200).reverse().map(({ title, body, ...x }) => x) };
  }
  /** Does this version hold a fix first released in `first` (that release, or a later day)? */
  private holds(first: string): boolean { return this.d.facts().version === first || this.newerThan(first); }
  /** What the release notes the update check saw say of `sig` for this version (report-rules Listed). */
  private listed(sig: string): Rules.Listed { const x = this.s.fixed[sig]; return x ? this.judge(x.tag, x.first) : "no"; }
  /** A fix listed by release `tag`, first held by release `first`, for the running version: the release this version
   *  is (the one that lists it, or the first) holds it; a newer first release is ahead (versionOrder); an older one
   *  holds it; another commit of the same day: unknown (the order of two tags of one day is not decided). */
  private judge(tag: string, first: string): Rules.Listed {
    const v = this.d.facts().version;
    if (!VERSION_RE.test(v) || !VERSION_RE.test(first)) return "no";
    if (v === tag || v === first) return "held";
    const o = versionOrder(first, v);
    return o === null ? "unknown" : o > 0 ? "ahead" : "held";
  }
  /** The release to update to for a fix this version does not hold yet; "" = none. */
  private fixedIn(sig: string): string { return this.listed(sig) === "ahead" ? this.s.fixed[sig].tag : ""; }
  /** SPEC D123 h: what the update check (D68, D118) found in the newest release's notes, with no request of its own:
   *  `Suppressed reports:` signatures are never sent again (decided by APAD's developer); each `Fixes reports:`
   *  signature is kept with the release that listed it and the first release that held its fix: while this version is
   *  older than that first release the row shows "Fixed in <tag>" and offers no Send; a version that holds the fix
   *  sends as before (a repeat is the regression path). Returns whether a fault of this install's list is fixed in a
   *  release it does not run yet (the update offer says so). */
  learnRelease(c: { state?: string; tag?: string; fixes?: unknown; suppressed?: unknown }): boolean {
    const v = this.d.facts().version, sigs = (x: unknown) => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string" && SIG.test(y)).slice(0, 2000) : []);
    if (!VERSION_RE.test(v) || c.state === "error" || typeof c.tag !== "string" || !VERSION_RE.test(c.tag)) return false; // a development checkout is updated by git, not by releases
    let changed = false;
    // a release never lists a withdrawn report as suppressed (tools/reports-dev.ts): a line naming one whose issue was
    // last seen here withdrawn was written before that withdrawal, so the issue's labels are newer and decide; if it is
    // later seen again as not APAD's, learn() suppresses it then
    for (const sig of sigs(c.suppressed)) if (!this.s.suppressed.includes(sig) && !(this.s.issues[sig] && withdrawn(this.s.issues[sig]))) { this.s.suppressed.push(sig); this.unqueue(sig); changed = true; }
    if (this.s.suppressed.length > 4000) { this.s.suppressed = this.s.suppressed.slice(-4000); changed = true; }
    const fixes = (Array.isArray(c.fixes) ? c.fixes : []).slice(0, 2000).flatMap((x: any) => (SIG.test(String(x?.sig)) && VERSION_RE.test(String(x?.in)) ? [{ sig: String(x.sig), first: String(x.in) }] : []));
    for (const x of fixes) {
      const had = this.s.fixed[x.sig];
      if (had && (versionOrder(had.tag, c.tag) ?? 0) >= 0 && had.first === x.first) continue; // known from this release or a later one
      this.s.fixed[x.sig] = { tag: c.tag, first: x.first }; changed = true;
      if (this.judge(c.tag, x.first) === "ahead") this.unqueue(x.sig);
    }
    const keys = Object.keys(this.s.fixed); if (keys.length > 4000) { for (const k of keys.slice(0, keys.length - 4000)) delete this.s.fixed[k]; changed = true; }
    if (changed) this.save();
    const mine = new Set(this.d.journal.rows(this.now()).map((r) => r.sig));
    return fixes.some((x) => mine.has(x.sig) && !this.s.suppressed.includes(x.sig) && this.judge(c.tag!, x.first) === "ahead");
  }
  private isSecurity(sig: string): boolean { const e = this.d.journal.entry(sig); return !!e && privateOnly({ frames: e.frames, where: e.where, what: e.seen?.what }); }

  // ---------------- the user's choices ----------------
  /** POST /api/reports/mode. "off" = Stop reporting: nothing more leaves, the queue is emptied. `consent`: the number of the
   *  text the user turned them on under; a page that names none is an older one, with the first text. A choice between the two
   *  other modes agrees to nothing new. */
  setMode(m: unknown, consent?: unknown): { ok: true; mode: Mode } | { ok: false; error: string } {
    if (!MODES.includes(m as Mode)) return { ok: false, error: `mode must be one of ${MODES.join(", ")}` };
    this.s.consent = m === "off" ? 0 : Math.max(this.s.consent, Number.isInteger(consent) && (consent as number) > 0 && (consent as number) <= CONSENT_TEXT ? consent as number : 1);
    this.s.mode = m as Mode; this.autoYes = m === "auto";
    if (m === "off") { rmSync(this.outbox, { recursive: true, force: true }); this.mine.clear(); this.s.yes = {}; this.s.opened = {}; this.tickets.clear(); }
    else if (m !== "auto") for (const x of this.outboxEntries()) this.dropEntry(x.sig); // C1: what the automatic mode chose goes with it
    this.save(); return { ok: true, mode: this.mode };
  }
  /** POST /api/reports/consent {text, not?: true}: the user read what is new and agrees, or (`not`) says "Not now": what they agreed to
   *  before stays, and the page no longer asks by itself. The mode stays as it is. */
  agree(text: unknown, not?: unknown): { ok: true } | { ok: false; status: number; error: string } {
    if (this.mode === "off") return { ok: false, status: 409, error: SAY.off };
    if (text !== CONSENT_TEXT) return { ok: false, status: 409, error: SAY.otherText };
    if (not === true) { this.s.notNow = CONSENT_TEXT; this.save(); return { ok: true }; }
    this.s.consent = Math.max(this.s.consent, CONSENT_TEXT); this.save(); return { ok: true };
  }
  /** POST /api/reports/dismiss: "one" = never this signature; "kind" = never this component's kind. */
  /** `undo`: the user takes their "Not this one" / "Never this kind" back; the row then shows what the table says for
   *  its facts, and nothing is sent by the undo. A suppression decided by APAD's developer is not the user's to undo. */
  async dismiss(sig: unknown, scope: unknown, undo?: unknown): Promise<{ ok: true; state: RowState } | { ok: false; status: number; error: string; state?: RowState }> {
    if (typeof sig !== "string" || !SIG.test(sig)) return { ok: false, status: 400, error: "sig: a report signature (v1- and 12 hex digits) is required" };
    if (scope !== "one" && scope !== "kind") return { ok: false, status: 400, error: "scope must be one or kind" };
    if (undo !== undefined && typeof undo !== "boolean") return { ok: false, status: 400, error: "undo must be true or false" };
    const e = this.d.journal.entry(sig); if (!e) return { ok: false, status: 404, error: SAY.unknown };
    if (undo) {
      if (this.s.suppressed.includes(sig)) return { ok: false, status: 409, error: "APAD's developer decided this is not APAD's problem; that cannot be undone here.", state: "suppressed" };
      if (scope === "one") this.s.dismissed = this.s.dismissed.filter((x) => x !== sig);
      else { const k = `${e.component}|${e.kind}`; this.s.dismissedKinds = this.s.dismissedKinds.filter((x) => x !== k); }
      this.save();
      const row = this.faultRow(sig)!;
      return { ok: true, state: this.stateFrom(row, this.factsOf(row, await this.eligibleFact())) };
    }
    if (scope === "one") { if (!this.s.dismissed.includes(sig)) this.s.dismissed.push(sig); }
    else { const k = `${e.component}|${e.kind}`; if (!this.s.dismissedKinds.includes(k)) this.s.dismissedKinds.push(k); }
    this.unqueue(sig); delete this.s.asked[sig];
    this.save();
    const row = this.faultRow(sig)!; // the table decides what the row shows (a done or fixed row stays so)
    return { ok: true, state: this.stateFrom(row, this.factsOf(row, await this.eligibleFact())) };
  }

  // ---------------- sending ----------------
  private today() { const d = new Date(this.now()).toISOString().slice(0, 10); if (this.s.day.date !== d) this.s.day = { date: d, issues: 0, comments: 0 }; return this.s.day; }
  /** The entries of the outbox folder, `<sig>.json` = {sig, at, by}: the automatic mode's. One without it counts as such. */
  private outboxEntries(): { sig: string; by: By }[] {
    let names: string[] = []; try { names = readdirSync(this.outbox).filter((x) => /^v1-[0-9a-f]{12}\.json$/.test(x)); } catch {}
    return names.map((n) => { let by: By = "auto"; try { if (JSON.parse(readFileSync(join(this.outbox, n), "utf8"))?.by === "user") by = "user"; } catch {} return { sig: n.slice(0, -5), by }; });
  }
  /** C2: may this send still go on? Off always stops it; the automatic mode's send stops when the mode left auto. */
  private stopped(by: By) { return (this.mode === "off" && !this.cur.one) || (by === "auto" && this.mode !== "auto"); }
  private queue(sig: string, by: By, cap?: "issues" | "comments"): boolean {
    if (this.stopped(by) || this.cur.one) return false; // C2: a mode switched meanwhile wins
    this.confirmNow(); // the user's Send waits here to go: it was their choice
    // R4: the user's keeps the hash of the text shown, and whose account and which repository were
    if (by === "user") { const { hash, bound } = this.cur; this.mine.set(sig, { at: this.now(), ...(hash ? { hash } : {}), ...(cap ? { cap } : {}), ...(bound?.account !== undefined ? { bound: { account: bound.account, repo: bound.repo } } : {}) }); this.s.yes[sig] = this.now(); this.dropEntry(sig); return true; }
    mkdirSync(this.outbox, { recursive: true, mode: 0o700 }); const f = join(this.outbox, `${sig}.json`); checkWrite(f, "problem reports", this.d.apadDir);
    writeFileSync(f, JSON.stringify({ sig, at: this.now(), by, ...(cap ? { cap } : {}) }) + "\n", { mode: 0o600 }); return true;
  }
  /** What could not go now: queued, or, for the one report that goes while reports are off, only said. */
  private waits(sig: string, by: By, status: number, why: keyof typeof NOT_QUEUED, cap?: "issues" | "comments"): SendResult {
    if (this.cur.one) return { ok: false, status, error: NOT_QUEUED[why] };
    return this.queue(sig, by, cap) ? { ok: false, status, error: SAY[why], state: "queued" } : this.refusal("off");
  }
  /** The day's cap an outbox entry waits for (queued today because the day's limit was reached), else null. */
  private capOf(sig: string): "issues" | "comments" | null {
    try { const j = this.mine.get(sig) ?? JSON.parse(readFileSync(join(this.outbox, `${sig}.json`), "utf8")); return (j?.cap === "issues" || j?.cap === "comments") && new Date(Number(j.at)).toISOString().slice(0, 10) === new Date(this.now()).toISOString().slice(0, 10) ? j.cap : null; } catch { return null; }
  }
  private dropEntry(sig: string) { rmSync(join(this.outbox, `${sig}.json`), { force: true }); }
  private unqueue(sig: string) { this.mine.delete(sig); delete this.s.yes[sig]; this.dropEntry(sig); }
  /** A yes was given and its server ended before it could go: the row can be sent again, and says why it asks. */
  private lapsed(sig: string, state: RowState): boolean { return !!this.s.yes[sig] && !this.mine.has(sig) && state === "ready"; }
  private record(sig: string, d: Omit<Done, "date" | "version">, text?: { title: string; body: string }) {
    const date = new Date(this.now()).toISOString(), version = this.d.facts().version;
    (this.s.done[sig] ??= []).push({ ...d, date, version });
    if (this.s.asked[sig]) this.s.asked[sig].done = true;
    const row = this.faultRow(sig), about = row?.seen && { ...(row.seen.sign ? { sign: row.seen.sign } : {}), ...(row.seen.what ? { what: row.seen.what } : {}) };
    this.s.sent.push({ sig, ...(row ? { kind: row.kind, frame: row.topFrame, ...(about ? { about } : {}) } : {}), what: d.what === "regression" ? "comment" : d.what, ...(d.n ? { n: d.n } : {}), url: d.url, date, ...(text ? { title: text.title, body: text.body } : {}) });
    if (this.s.sent.length > 500) this.s.sent = this.s.sent.slice(-500);
    for (const x of this.s.sent.slice(0, -SENT_TEXTS)) { delete x.title; delete x.body; }
  }
  /** A rate-limit answer (secondary limit, or the primary one used up): back off 1 h. */
  private limited(r: Answer) { return r.ok && (r.status === 429 || (r.status === 403 && /rate limit/i.test(String(r.json?.message ?? "")))); }
  private searchQ(repo: string, sig: string) { return `/search/issues?q=${encodeURIComponent(`repo:${repo} is:issue in:body "apad-sig: ${sig}"`)}&per_page=10`; }
  /** The issue of this signature on GitHub (the oldest open one, else the oldest closed one, a withdrawn one last), null
   *  = none, or why it is not known. */
  private async search(repo: string, sig: string, a: Auth | null): Promise<{ ok: true; issue: Issue | null } | { ok: false; limited?: boolean; unauthorized?: boolean }> {
    const r = await api("GET", this.searchQ(repo, sig), a);
    // L4: a 403 on search is the rate limit; a 401 a refused sign-in
    if (!r.ok || r.status !== 200 || !Array.isArray(r.json?.items)) return { ok: false, limited: r.ok && (r.status === 403 || r.status === 429), unauthorized: r.ok && r.status === 401 };
    const marker = `<!-- apad-sig: ${sig} -->`, labelsOf = (i: any): string[] => (Array.isArray(i?.labels) ? i.labels : []).map((l: any) => String(l?.name ?? l)).filter(Boolean);
    // L8: an issue the receiving workflow closed as invalid-report (forged or malformed) is not this report
    const items = r.json.items.filter((i: any) => Number.isInteger(i?.number) && typeof i?.body === "string" && i.body.split(/\r?\n/).includes(marker) && !i.pull_request && typeof i.html_url === "string" && i.html_url.startsWith("https://") && !labelsOf(i).includes("invalid-report"))
      .sort((x: any, y: any) => { const rank = (i: any) => (i.state !== "closed" ? 0 : labelsOf(i).includes(WITHDRAWN) ? 2 : 1); return rank(x) - rank(y) || x.number - y.number; });
    const gone = items.filter((x: any) => x.state === "closed" && labelsOf(x).includes(WITHDRAWN)).map((x: any) => x.number as number);
    const i = items[0]; if (!i) return { ok: true, issue: null };
    return { ok: true, issue: { repo, n: i.number, url: i.html_url, state: i.state === "closed" ? "closed" : "open", labels: (i.labels ?? []).map((l: any) => String(l?.name ?? l)).filter(Boolean), at: this.now(), ...(gone.length ? { withdrawnNs: gone.slice(0, 10) } : {}) } };
  }
  /** The release a closed issue's fix came in, from the release comment of the repository's owner or members. */
  /** The first release of the issue's latest fix: the first "Released in <tag>" (a pre-release too) after the newest
   *  fixed marker, both by the repository's owner, a member or a collaborator; a later regular release that lists the
   *  same fix again does not move it, so a version holding the fix is newer than or equal to this tag. */
  private async releasedIn(iss: Issue, a: Auth | null): Promise<string> {
    const r = await api("GET", `/repos/${iss.repo}/issues/${iss.n}/comments?per_page=100`, a);
    if (!r.ok || r.status !== 200 || !Array.isArray(r.json)) return "";
    let tag = "";
    for (const c of r.json) if (["OWNER", "MEMBER", "COLLABORATOR"].includes(c?.author_association)) {
      const body = String(c?.body ?? "");
      if (body.startsWith("<!-- apad-fixed v1 ")) { tag = ""; continue; } // a new fix: its own first release counts
      const m = body.match(RELEASED_RE); if (m && !tag) tag = m[1];
    }
    return tag;
  }
  /** Is this install's version newer than the release `tag` (versionOrder; `dev` never is)? */
  private newerThan(tag: string): boolean { const v = this.d.facts().version; return VERSION_RE.test(v) && VERSION_RE.test(tag) && (versionOrder(v, tag) ?? 0) > 0; }

  // ---------------- the user's yes to one exact report (D123 l) ----------------
  private tickets = new Map<string, Ticket>();
  /** The user asks for a report of a problem in the list: it needs no repeat then, may go while reports are off, and waits
   *  7 days for the yes. Nothing is asked of GitHub or sent by this. */
  ask(sig: unknown): { ok: true; sig: string } | { ok: false; status: number; error: string; state?: RowState; /** askNew's: the report made, though it cannot go */ sig?: string } {
    if (typeof sig !== "string" || !SIG.test(sig)) return { ok: false, status: 400, error: "sig: a report signature (v1- and 12 hex digits) is required" };
    const row = this.faultRow(sig); if (!row) return { ok: false, status: 404, error: SAY.unknown };
    if (!(COMPONENTS as readonly string[]).includes(row.component) || ![...KINDS, ...SEEN_KINDS].includes(row.kind as any)) return { ok: false, status: 409, error: SAY.notApads };
    const no = this.unaskable(row); if (no) return { ok: false, status: 409, error: no.text, state: no.state };
    this.s.asked[sig] = { at: this.now() };
    for (const [k, x] of Object.entries(this.s.asked)) if (this.now() - x.at > ASKED_MS && !this.faultRow(k)) delete this.s.asked[k];
    this.save(); return { ok: true, sig };
  }
  /** Why a problem of the list cannot be reported (any more); null = it can. */
  private unaskable(row: FaultRow): { state: RowState; text: string } | null {
    const f = this.factsOf(row, "yes"), state = this.stateFrom(row, f);
    const text = state === "local" ? SAY.local : state === "suppressed" ? SAY.suppressed : state === "dismissed" ? SAY.undoFirst : state === "fixed" ? SAY.fixed : state === "privacy" ? SAY.privacy : state === "fix-coming" ? SAY.fixComing : Rules.done(f) ? SAY.alreadyDone : "";
    return text ? { state, text } : null;
  }
  /** For the requests of sessions (report-requests.ts): does the user's request for this one wait for their yes? */
  askedOpen(sig: string): boolean { const x = this.s.asked[sig]; return !!x && !x.done && this.now() - x.at < ASKED_MS; }
  /** The request for it is taken back; what was handed over stays so. */
  unask(sig: string) { if (this.s.asked[sig] && !this.s.asked[sig].done) { delete this.s.asked[sig]; this.save(); } }
  /** Has the user decided on it since `at`: handed over (posted, opened on GitHub, waiting to go) or not to be sent? */
  settled(sig: string, at: number): boolean {
    const e = this.d.journal.entry(sig);
    return !e || this.dismissedRow(e) || this.mine.has(sig) || (this.s.opened[sig]?.at ?? 0) >= at || (this.s.done[sig] ?? []).some((d) => Date.parse(d.date) >= at);
  }
  /** Why it cannot be sent, for a request that names it; null = it can. */
  standing(sig: string): { state: RowState; text: string } | null { const row = this.faultRow(sig); return row ? this.unaskable(row) : null; }
  /** What a user's report may name, with a person's words for each (GET /api/reports/choices). */
  choices(): { parts: Choice[]; whats: Choice[]; flows: (Choice & { part: string })[]; /** what APAD waits for, for the reports it makes itself */ waits: Choice[]; /** where APAD's own reports go, "owner/name"; "" = not known */ repo: string } {
    const t = this.vocab()?.flows, short = (kind: string, name: string) => FLOWS.short.get(`${kind} ${name}`) ?? "", two = (kind: string, m?: Map<string, string>) => [...(m ?? [])].map(([name, text]) => ({ name, text, short: short(kind, name) }));
    return { parts: two("part", t?.parts), whats: two("what", t?.whats), flows: [...(t?.flows.values() ?? [])].map((f) => ({ name: f.name, part: f.part, text: f.purpose, short: short("flow", f.name) })), waits: [...(t?.waits.values() ?? [])].map((w) => ({ name: w.name, text: w.what, short: short("wait", w.name) })), repo: this.repoFor("apad") };
  }
  /** The user reports a problem APAD has no record of: only names of the table, never words of their own. */
  askNew(part: unknown, what: unknown, flow?: unknown): ReturnType<Reporter["ask"]> {
    const c = this.choices(), no = (name: string, l: { name: string }[]) => ({ ok: false as const, status: 400, error: `${name}: one of ${l.map((x) => x.name).join(", ")}` });
    if (!c.parts.length) return { ok: false, status: 409, error: SAY.noVocab };
    if (!c.parts.some((x) => x.name === part)) return no("part", c.parts);
    if (!c.whats.some((x) => x.name === what)) return no("what", c.whats);
    const of = c.flows.filter((x) => x.part === part); if (flow !== undefined && !of.some((x) => x.name === flow)) return of.length ? no("flow", of) : { ok: false, status: 400, error: `flow: the part ${part} has none` };
    const sig = this.d.journal.add({ v: 1, source: "server", kind: "user-report", errorClass: "", errno: "", message: "", frames: [], where: "", time: this.now(), seen: { part: part as string, what: what as string, ...(flow !== undefined ? { flow: flow as string } : {}) } }, "asked", this.now());
    if (!sig) return { ok: false, status: 409, error: SAY.noVocab };
    const r = this.ask(sig); return r.ok ? r : { ...r, sig };
  }
  /** POST /api/reports/ticket: what a Send would hand over now, the account it goes out under (asked of GitHub: only here,
   *  where the user opened the report to send it), and the ticket for one Send of exactly this. */
  async ticket(sig: unknown, prefer?: unknown): Promise<{ ok: true; offer: Offer } | { ok: false; status: number; error: string }> {
    if (typeof sig !== "string") return { ok: false, status: 400, error: "sig: a report signature (v1- and 12 hex digits) is required" };
    let pv = this.preview(sig, prefer); if (!pv.ok) return pv;
    // before GitHub is asked whose sign-in this is
    if (["report", "comment", "regression"].includes(pv.preview.show) && this.untold(this.faultRow(sig)!.kind)) return { ok: true, offer: { ...pv.preview, public: !pv.preview.private, asked: this.askedFor(this.faultRow(sig)!), account: null, cannot: { reason: "consent", text: SAY.untold } } };
    let a = this.signIn(), login: string | null = "";
    if (pv.preview.path === "api" && a) {
      login = await this.loginOf(a);
      if (login === "") this.refused401.add(createHash("sha256").update(a.token).digest("hex")); // no account to post under: GitHub's form
    }
    // a development copy: whether its sign-in may send is known with the login (an install is checked at the Send)
    const ver = folderKind(this.d.apadDir) !== "dev" ? undefined : login === null ? "dev-unreachable" : await this.verifyInstall(), may = ver === undefined ? await this.eligibleFact() : ver === null ? "yes" : ver === "dev-unreachable" ? "held" : "no";
    a = this.signIn(); pv = this.preview(sig, prefer); if (!pv.ok) return pv; // both may have changed while GitHub was asked
    const p = pv.preview, way = p.path, row = this.faultRow(sig)!, f = this.factsOf(row, may), via = prefer === "link" ? "link" as const : null;
    const account = way === "api" && a ? this.loginKnown(a) : "";
    const offer: Offer = { ...p, public: !p.private, asked: f.asked, account: account ? { login: account, from: a!.from === "gh" ? "cli" : "settings" } : null };
    const cannot = (reason: string, text: string) => ({ ok: true as const, offer: { ...offer, cannot: { reason, text } } });
    const act = Rules.sendStep(f, "user", via, false, p.show);
    if (act.do === "refuse") return cannot(act.why, act.why === "notEligible" ? this.notEligibleText(ver ?? await this.eligible()) : (this.refusal(act.why) as { error: string }).error);
    if (act.do === "hold" && way === "api" && !account) return cannot("account", this.s.backoffUntil > this.now() ? SAY.noAccountWait : SAY.noAccount);
    if (act.do === "hold") return cannot("held", this.holdText(f, ver === "dev-unreachable"));
    if (act.do === "wait") return cannot("backoff", NOT_QUEUED.backoff);
    if (act.do === "nothing") return cannot("nothing", this.nothingText(sig, this.stateFrom(row, f)));
    if (way === "api" && !account) return cannot("account", this.s.backoffUntil > this.now() ? SAY.noAccountWait : SAY.noAccount);
    const now = this.now(), id = randomBytes(32).toString("hex");
    for (const [k, t] of this.tickets) if (!this.holdsStill(t)) this.tickets.delete(k);
    while (this.tickets.size >= TICKETS_MAX) this.tickets.delete(this.tickets.keys().next().value!);
    this.tickets.set(id, { sig, hash: p.hash, prefer: via, at: now, off: this.mode === "off", account, ...this.goesTo(sig, way, p.show, p.repo) });
    return { ok: true, offer: { ...offer, ticket: id, until: now + TICKET_MS } };
  }
  private holdsStill(t: Ticket) { const age = this.now() - t.at; return age >= 0 && age < TICKET_MS; }
  /** Where a Send of `show` goes: the repository, and the issue it is added to (0 = a new one). */
  private goesTo(sig: string, way: Bound["way"], show: Rules.Show, repo: string): Omit<Bound, "account"> {
    const iss = show === "comment" || show === "regression" || show === "existing" ? this.s.issues[sig] : undefined;
    return { way, show, repo: iss?.repo ?? repo, n: iss?.n ?? 0 };
  }
  /** POST /api/reports/send {ticket}: the user's yes. The ticket is spent whatever comes of it. */
  sendTicket(id: unknown): Promise<SendResult> {
    if (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) return Promise.resolve({ ok: false, status: 400, error: "ticket: the ticket the preview gave (64 hex digits) is required" });
    const t = this.tickets.get(id); this.tickets.delete(id);
    if (!t || !this.holdsStill(t)) return Promise.resolve({ ok: false, status: 409, error: SAY.ticket, state: "ticket" });
    const { sig, hash, prefer, way, show, repo, n, account, off } = t;
    return this.send(sig, { user: true, hash, ...(prefer ? { prefer } : {}), bound: { way, show, repo, n, account }, one: off });
  }

  /** Inside the server only (the page's way in is sendTicket; no request hands in a hash): the user's Send (`user` +
   *  `hash` of the text they were shown; that is also the first confirmation), the automatic mode and the outbox (an entry keeps who chose it and, for the user's, the hash).
   *  What happens is the table's (server/report-rules.ts sendStep); this carries it out. Never throws for GitHub's
   *  answers; each refusal is one plain sentence. */
  send(sig: unknown, o: SendOpts = { user: true }): Promise<SendResult> {
    const p = this.chain.then(() => this.sendNow(sig, o)); // L1: one send after the other (the user's, the outbox's, the automatic round's)
    this.chain = p.catch(() => {});
    return p;
  }
  private chain: Promise<unknown> = Promise.resolve();
  /** the send under way (sends run one at a time): the user's, with the hash of the text they were shown */
  private cur: { user: boolean; typed: boolean; /** the one report that goes while reports are off */ one: boolean; hash?: string; bound?: Partial<Bound> } = { user: false, typed: false, one: false };
  /** What is about to be posted or put in the form is what the user was shown (sends without the user need none): the
   *  text and, with a ticket, the way, the repository, the issue and the account. */
  private asShown(t: { title: string; body: string }, to: Bound) {
    const b = this.cur.bound;
    return !this.cur.user || (this.cur.hash === textHash(t.title, t.body) && (!b || (Object.keys(b) as (keyof Bound)[]).every((k) => b[k] === to[k])));
  }
  /** U1: the user's click confirms when it hands over what was shown (a post, a form, an issue to open, or the queue
   *  it waits in): called there, after the text was checked; never for a refusal, a hold or nothing. */
  private confirmNow() { if (this.cur.typed && !this.cur.one && !this.s.firstSendConfirmed) { this.s.firstSendConfirmed = true; this.save(); } }
  private refusal(why: Rules.Why, state?: RowState): SendResult {
    const text: Record<Rules.Why, string> = { local: SAY.local, untold: SAY.untold, off: SAY.off, unconfirmed: SAY.unconfirmed, dismissed: SAY.dismissed, suppressed: SAY.dismissed, fixed: SAY.fixed, privacy: SAY.privacy, notReady: SAY.notReady,
      paused: SAY.paused, security: "A problem that touches security is sent only after you have seen it and chosen to send it.", notEligible: "", needsUser: SAY.needsUser, asked: SAY.asked };
    return { ok: false, status: 409, error: why === "notEligible" ? "" : text[why], ...(state ? { state } : {}) };
  }
  private notEligibleText(e: NotEligible | "dev-unreachable" | "unchecked" | null | undefined) { return e && e !== "unchecked" && e !== "dev-unreachable" ? NOT_ELIGIBLE[e] : NOT_ELIGIBLE["no-manifest"]; }
  private holdText(f: Rules.SigFacts, unreachable = false) { return unreachable ? (this.s.backoffUntil > this.now() ? SAY.laterCheck : SAY.devUnreachable) : f.eligible === "held" || installRelease(this.d.apadDir) ? NOT_ELIGIBLE["no-manifest"] : SAY.laterCheck; }
  private nothingText(sig: string, st: RowState) { const iss = this.s.issues[sig]; return st === "suppressed" ? SAY.suppressed : iss ? (iss.state === "closed" ? `#${iss.n} is closed; its fix is on its way.` : `Already reported as #${iss.n}.`) : "Nothing more is sent for this one."; }
  private async sendNow(sig: unknown, o: SendOpts): Promise<SendResult> {
    if (typeof sig !== "string" || !SIG.test(sig)) return { ok: false, status: 400, error: "sig: a report signature (v1- and 12 hex digits) is required" };
    if (o.prefer !== undefined && o.prefer !== "link") return { ok: false, status: 400, error: "path: only link may be chosen" };
    if (o.hash !== undefined && (typeof o.hash !== "string" || !/^[0-9a-f]{64}$/.test(o.hash))) return { ok: false, status: 400, error: "hash: the hash the preview gave (64 hex digits) is required" };
    const asker: Rules.Asker = o.user ? (o.outbox ? "outbox-user" : "user") : (o.outbox ? "outbox-auto" : "auto"), by: By = o.user ? "user" : "auto", typed = asker === "user", prefer = o.prefer ?? null;
    // a report shown while reports were off may go while they are; one shown while they were on is stopped by a Stop
    this.cur = { user: o.user, typed, one: typed && this.mode === "off" && !!o.one, ...(o.user && o.hash ? { hash: o.hash } : {}), ...(o.user && o.bound ? { bound: o.bound } : {}) };
    if (this.stopped(by)) return this.refusal("off");
    const row = this.faultRow(sig); if (!row) return { ok: false, status: 404, error: SAY.unknown };
    if (typed && this.untold(row.kind)) return { ok: false, status: 409, error: SAY.untold, state: "consent" }; // every Send, with a ticket or without: that text says nothing of this kind
    const rep = this.report(sig);
    if (!rep.ok) { if (rep.held) { this.s.held[sig] = "privacy"; this.unqueue(sig); this.save(); return { ok: false, status: 409, error: SAY.privacy, state: "privacy" }; } return { ok: false, status: 409, error: SAY[rep.why] }; }
    // what the user asked for goes only with a ticket: a Send without one has the rules of every other fault
    const facts = (e: Rules.SigFacts["eligible"]): Rules.SigFacts => { const x = this.factsOf(row, e); return typed && !o.bound ? { ...x, asked: false } : x; };
    let f = facts(await this.eligibleFact());
    // the user's click names the text it was shown: checked before anything is asked of GitHub. It confirms only when
    // the table's step for it does (report-rules confirms: it posts, opens or queues what was shown), U1
    let shown: Rules.Show | null = null;
    if (typed) {
      if (this.stopped(by) || (f.mode === "off" && !f.asked)) return this.refusal("off");
      const pv = Rules.previewOf(f, prefer), a = this.signIn(); shown = pv.show;
      if (!this.asShown(this.textOf(sig, shown, rep), { ...this.goesTo(sig, pv.path, shown, rep.repo), account: pv.path === "api" && a ? this.loginKnown(a) : "" })) return { ok: false, status: 409, error: SAY.changed, state: "changed" };
    }
    // R3: a cannot-file mark is compared with the login known (asked only once confirmed, not during a back-off)
    const a0 = this.signIn();
    if (a0 && f.confirmed && !f.backoff) { await this.loginOf(a0); if (this.stopped(by)) return this.refusal("off"); f = facts(f.eligible); }
    let searched = false, verified: NotEligible | "dev-unreachable" | null | undefined;
    try {
      for (let step = 0; step < 6; step++) {
        const act = Rules.sendStep(f, asker, prefer, searched, shown);
        switch (act.do) {
          case "refuse": {
            // U2: an outbox entry goes only for a final refusal; a pause, a hold or a cap keep it
            if (o.outbox && ["off", "local", "untold", "dismissed", "suppressed", "fixed", "privacy", "notEligible", "needsUser", "security", "asked"].includes(act.why)) this.unqueue(sig);
            if (act.why === "notEligible") { const e = verified !== undefined ? verified : await this.eligible(); return { ok: false, status: 409, error: this.notEligibleText(e) }; }
            return this.refusal(act.why, act.state);
          }
          case "hold": return { ok: false, status: 409, error: this.holdText(f, verified === "dev-unreachable"), state: "held" };
          case "wait": return { ok: false, status: 503, error: NOT_QUEUED.backoff };
          case "verify": {
            const e = await this.verifyInstall(); if (this.stopped(by)) return this.refusal("off"); verified = e;
            if (e === "no-manifest" && installRelease(this.d.apadDir)) this.s.manifestHeld = true; else if (!e) this.s.manifestHeld = false;
            f = { ...facts(e === null ? "yes" : e === "dev-unreachable" || (e === "no-manifest" && installRelease(this.d.apadDir)) ? "held" : "no") }; continue;
          }
          case "queue": return this.waits(sig, by, 503, "backoff");
          case "search": {
            const path = Rules.pathOf(f, prefer), a = path === "api" ? this.signIn() : null; // the link path searches without the sign-in
            const found = await this.search(rep.repo, sig, a);
            if (this.stopped(by)) return this.refusal("off");
            if (!found.ok) {
              if (found.unauthorized && a) return this.unauthorized(sig, a);
              if (found.limited) this.s.backoffUntil = this.now() + BACKOFF_MS;
              if (path === "link") return { ok: false, status: 503, error: found.limited ? SAY.backoff : "GitHub could not be reached. Try again later." }; // the link path never queues
              return this.waits(sig, by, 503, found.limited ? "backoff" : "offline");
            }
            await this.learn(sig, found.issue, a); if (this.stopped(by)) return this.refusal("off");
            searched = true; f = facts(f.eligible); continue;
          }
          case "post": return await this.post(sig, act.kind, rep, by);
          case "open-form": {
            if (!this.asShown(rep, { way: "link", show: "report", repo: rep.repo, n: 0, account: "" })) return { ok: false, status: 409, error: SAY.changed, state: "changed" };
            if (rep.body.length >= LINK_BODY_MAX) return { ok: false, status: 409, error: "The report is too long for GitHub's form." };
            this.confirmNow(); this.s.opened[sig] = { repo: rep.repo, at: this.now(), ...(act.private ? { private: true } : {}) }; this.unqueue(sig);
            return { ok: true, state: "opened", open: this.linkUrl(rep.repo, rep.title, rep.body, act.private),
              text: act.private ? "Paste the report shown into GitHub's private report form." : "GitHub opens with the report filled in: choose Submit there. Until then nothing is posted." };
          }
          case "open-issue": {
            const iss = this.s.issues[sig]!; this.confirmNow();
            return { ok: true, state: this.stateFrom(row, this.factsOf(row, f.eligible)), open: iss.url,
              text: act.lastSeen ? `As last seen, this was already reported as #${iss.n}: you can add a thumbs-up or a comment there.` : `Already reported as #${iss.n}: you can add a thumbs-up or a comment there.` };
          }
          case "nothing": {
            this.unqueue(sig); const st = this.stateFrom(row, this.factsOf(row, f.eligible));
            return { ok: true, state: st, text: this.nothingText(sig, st) };
          }
        }
      }
      return { ok: false, status: 409, error: SAY.notReady };
    } finally { this.save(); }
  }
  /** A search's answer becomes what is known here (also when it says there is none). A closed issue's labels decide:
   *  not APAD's (suppressed here), or released (its release read from the owner's comment); a withdrawn one decides
   *  nothing (it is kept only to be known as withdrawn: no issue). */
  private async learn(sig: string, iss: Issue | null, a: Auth | null) {
    if (!iss) { delete this.s.issues[sig]; return; }
    if (withdrawn(iss)) { this.s.issues[sig] = iss; this.s.suppressed = this.s.suppressed.filter((x) => x !== sig); return; } // (a suppression it gave before goes with it)
    if (iss.state === "closed" && iss.labels.some((l) => SUPPRESS.includes(l)) && !this.s.suppressed.includes(sig)) this.s.suppressed.push(sig);
    if (iss.state === "closed" && iss.labels.includes("released")) { const tag = await this.releasedIn(iss, a); if (tag) iss.releasedIn = tag; }
    this.s.issues[sig] = iss;
  }
  private offline(sig: string, by: By, r?: Answer): SendResult {
    const limited = !!r && this.limited(r);
    if (limited) this.s.backoffUntil = this.now() + BACKOFF_MS;
    return this.waits(sig, by, 503, limited ? "backoff" : "offline");
  }
  /** L4: GitHub answered 401: this sign-in is not used again in this run (the link path is offered), nothing retried. */
  private unauthorized(sig: string, a: Auth): SendResult {
    this.refused401.add(createHash("sha256").update(a.token).digest("hex"));
    this.unqueue(sig); return { ok: false, status: 409, error: SAY.refusedSignin, state: "signin" };
  }
  /** Post what the table chose: the report as an issue, a comment or regression comment on the known issue, or the
   *  private report. The text must be the one the user was shown (else 409 changed: the page shows it again). */
  private async post(sig: string, kind: Rules.Kind | "private", rep: { title: string; body: string; repo: string }, by: By): Promise<SendResult> {
    const a = this.signIn(), day = this.today(), iss = this.s.issues[sig];
    if (!a) return { ok: false, status: 409, error: SAY.changed, state: "changed" }; // signed out meanwhile
    if (this.cur.bound?.account && !this.loginKnown(a)) { // a queued yes names its account: whose sign-in this is must be known first
      if ((await this.loginOf(a)) === null) return this.waits(sig, by, 503, "offline");
      if (this.stopped(by)) return this.refusal("off");
    }
    const to = (show: Rules.Show, repo: string, n: number): Bound => ({ way: "api", show, repo, n, account: this.loginKnown(a) }); // of the very sign-in the request below carries
    if (kind === "private") {
      if (!this.asShown(rep, to("report", rep.repo, 0))) { this.unqueue(sig); return { ok: false, status: 409, error: SAY.changed, state: "changed" }; }
      this.confirmNow();
      const r = await api("POST", `/repos/${rep.repo}/security-advisories/reports`, a, { summary: rep.title, description: rep.body });
      if (r.ok && r.status === 201 && typeof r.json?.html_url === "string") { this.unqueue(sig); this.record(sig, { what: "private", url: r.json.html_url }, rep); return { ok: true, state: "private", text: "Sent privately: only APAD's developer can read it, and GitHub tells you of an answer." }; }
      if (r.ok && r.status === 401) return this.unauthorized(sig, a);
      // not switched on, or this sign-in may not: the private form, with the user there (the repository is not marked)
      if (r.ok && (r.status === 403 || r.status === 404 || r.status === 422) && !this.limited(r)) {
        if (!this.cur.typed) { this.unqueue(sig); return { ok: false, status: 409, error: SAY.needsUser, state: "signin" }; }
        this.s.opened[sig] = { repo: rep.repo, at: this.now(), private: true };
        return { ok: true, state: "opened", open: this.linkUrl(rep.repo, rep.title, rep.body, true), text: "Paste the report shown into GitHub's private report form." };
      }
      return this.offline(sig, by, r);
    }
    if (kind === "report") {
      if (!this.asShown(rep, to("report", rep.repo, 0))) { this.unqueue(sig); return { ok: false, status: 409, error: SAY.changed, state: "changed" }; }
      this.confirmNow();
      if (day.issues >= DAY_ISSUES) return this.waits(sig, by, 429, "dayIssues", "issues");
      day.issues++; this.save(); // L1: counted before the request, given back when nothing was created
      const r = await api("POST", `/repos/${rep.repo}/issues`, a, { title: rep.title, body: rep.body });
      if (r.ok && r.status === 201 && Number.isInteger(r.json?.number)) {
        this.unqueue(sig);
        const url = String(r.json.html_url ?? `https://github.com/${rep.repo}/issues/${r.json.number}`);
        this.s.issues[sig] = { repo: rep.repo, n: r.json.number, url, state: "open", labels: [], at: this.now() };
        this.record(sig, { what: "issue", n: r.json.number, url }, rep);
        return { ok: true, state: "sent", text: `Posted publicly as issue #${r.json.number}. The developer may answer there; GitHub tells you.` };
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
    // a comment (or the regression comment) on the issue known here
    const regression = kind === "regression", ct = this.commentText(sig, iss!.n, regression);
    if (!this.asShown(ct, to(regression ? "regression" : "comment", iss!.repo, iss!.n))) { this.unqueue(sig); return { ok: false, status: 409, error: SAY.changed, state: "changed" }; }
    this.confirmNow();
    if (day.comments >= DAY_COMMENTS) return this.waits(sig, by, 429, "dayComments", "comments");
    if (!this.leakFree(ct.body)) { this.s.held[sig] = "privacy"; this.unqueue(sig); return { ok: false, status: 409, error: SAY.privacy, state: "privacy" }; }
    day.comments++; this.save(); // L1: counted before the request
    const r = await api("POST", `/repos/${iss!.repo}/issues/${iss!.n}/comments`, a, { body: ct.body });
    if (r.ok && r.status === 201) {
      this.unqueue(sig);
      this.record(sig, { what: regression ? "regression" : "comment", n: iss!.n, url: String(r.json?.html_url ?? iss!.url) }, ct);
      return { ok: true, state: "commented", text: regression ? `Posted as a public comment on issue #${iss!.n}: the problem is back after its fix.` : `Posted as a public comment on issue #${iss!.n}. The developer may answer there; GitHub tells you.` };
    }
    this.today().comments = Math.max(0, this.today().comments - 1);
    if (r.ok && r.status === 401) return this.unauthorized(sig, a);
    // L2: a refused comment on one issue (locked, …) says nothing about opening issues: no mark, nothing retried
    if (r.ok && (r.status === 403 || r.status === 404 || r.status === 410 || r.status === 422) && !this.limited(r)) { this.unqueue(sig); return { ok: false, status: 409, error: SAY.refusedComment }; }
    return this.offline(sig, by, r);
  }

  // ---------------- in the background ----------------
  private lastLinkSearch = 0;
  private linkCursor = 0;
  private busy = false;
  /** D123 k: when each signature was last looked up again by the round (at most once a day each, in this run) */
  private relookAt = new Map<string, number>();
  /** One background round (the server calls it every minute, at start, and after a fault was kept): link-path issues
   *  found by search (5 a round, in turn), the outbox (at start and every 15 min while not empty), and the rows the
   *  table lets the automatic mode send (report-rules roundSends). Nothing while off. */
  async tick(o: { outbox?: boolean } = {}): Promise<void> {
    if (this.mode === "off") for (const [sig, x] of Object.entries(this.s.opened)) if (this.now() - x.at > LINK_KEEP_MS) { delete this.s.opened[sig]; this.save(); } // (the one report handed to GitHub's form while off)
    if (this.busy || this.mode === "off") return;
    this.busy = true; const roundFlow = flow("reports-round");
    try {
      const now = this.now(); let searches = 0;
      for (const [sig, x] of Object.entries(this.s.opened)) if (now - x.at > LINK_KEEP_MS) delete this.s.opened[sig]; // L7: expired ones first
      const opened = Object.entries(this.s.opened).filter(([, x]) => !x.private && !x.existing);
      if (opened.length && now - this.lastLinkSearch >= LINK_SEARCH_MS && this.s.backoffUntil <= now) {
        this.lastLinkSearch = now;
        const start = this.linkCursor % opened.length, take = [...opened.slice(start), ...opened.slice(0, start)].slice(0, ROUND_SEARCHES); // L7: in turn
        searches += take.length;
        this.linkCursor = start + take.length;
        for (const [sig, x] of take) {
          if (this.mode === "off") break;
          const f = await this.search(x.repo, sig, null);
          if (!f.ok && f.limited) { this.s.backoffUntil = this.now() + BACKOFF_MS; break; }
          // (a withdrawn one is not the issue the user submitted)
          if (f.ok && f.issue && !withdrawn(f.issue) && this.s.opened[sig]) { delete this.s.opened[sig]; this.s.issues[sig] = f.issue; this.record(sig, { what: "issue", n: f.issue.n, url: f.issue.url }); }
        }
        this.save();
      }
      if (!this.s.firstSendConfirmed) return; // C4: nothing before the first confirmed send
      roundFlow.step("queue"); if (o.outbox) {
        for (const [sig, x] of [...this.mine]) { if (!this.faultRow(sig)) this.unqueue(sig); else await this.send(sig, { user: true, outbox: true, ...(x.hash ? { hash: x.hash } : {}), ...(x.bound ? { bound: x.bound } : {}) }); }
        for (const x of this.outboxEntries()) { if (!this.faultRow(x.sig) || this.mode !== "auto") this.dropEntry(x.sig); else if (!this.mine.has(x.sig)) await this.send(x.sig, { user: false, outbox: true }); } // C1
      }
      // D123 k: a row resting on what an issue said is looked at again once the knowledge is a day old, while the
      // fault keeps occurring (seen since the last look): the search's answer decides (withdrawn: no issue, the
      // suppression it gave lifted; still not APAD's: stays suppressed, known afresh)
      for (const r of this.d.journal.rows(this.now())) {
        if (searches >= ROUND_SEARCHES || this.mode === "off" || this.s.backoffUntil > this.now()) break;
        const iss = this.s.issues[r.sig], last = this.relookAt.get(r.sig);
        if (!iss || !(r.lastSeen > iss.at) || (last !== undefined && this.now() - last < REFRESH_MS) || !Rules.relook(this.factsOf(r, "yes" /* relook does not read it: nothing is asked for it */))) continue;
        this.relookAt.set(r.sig, this.now()); searches++;
        const a = this.signIn(), use = a && !this.refusedNow(a) ? a : null;
        const found = await this.search(this.repoFor(r.component), r.sig, use);
        if (this.mode === "off") break;
        if (!found.ok) { if (found.limited) this.s.backoffUntil = this.now() + BACKOFF_MS; continue; } // (asked again tomorrow)
        await this.learn(r.sig, found.issue, use);
      }
      this.save();
      if (this.mode !== "auto") return;
      const ef = await this.eligibleFact();
      for (const r of this.d.journal.rows(this.now())) {
        if (this.mode !== "auto") break;
        if (Rules.roundSends(this.factsOf(r, ef))) { roundFlow.step("send"); await this.send(r.sig, { user: false }); }
      }
    } catch (e) { console.error("reports: a background round failed:", String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)); }
    finally { this.busy = false; roundFlow.end(); }
  }
  /** Does nothing wait to go? */
  outboxEmpty(): boolean { if (this.mine.size) return false; try { return !readdirSync(this.outbox).some((x) => x.endsWith(".json")); } catch { return true; } }
}
