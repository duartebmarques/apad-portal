// D123 Problem reports: the ONE table of what a report's row shows, what its preview shows and what a Send does
// (SPEC D123 k). Pure: no I/O, no clock, no state of its own. server/reports.ts gathers the facts of a signature
// (time already applied: "fresh" is decided by the caller) and carries out what these functions answer; the row
// state, the preview, every Send (the user's, the outbox's, the automatic round's) and the round's choice of rows come
// from here and nowhere else. tools/reports-send-test.ts enumerates every combination of the facts and checks the
// invariants (what is posted is what was shown, no link path without the user, no stuck state, …).

/** Why a row cannot be sent now, in the order checked; "none" = it can. "fixed" is never given by the caller: it is
 *  the table's own answer for `listed: "ahead"` (after suppressed and dismissed, before the others). "local": a kind of
 *  problem that stays on this computer in this version, whatever the user chose. */
export type Block = "none" | "local" | "suppressed" | "dismissed" | "fixed" | "privacy" | "waiting" | "paused";
/** A release the update check sees lists the signature as fixed (its notes' `Fixes reports:` line): "no"; "ahead" =
 *  the first release that held the fix is of a strictly later day than this version (nothing is sent from this
 *  version: Update); "held" = this version holds the fix (it is that release, the release that lists it, or of a
 *  later day); "unknown" = another commit of the same day (tags carry only the day, so their order is not decided).
 *  "held" and "unknown" change nothing here: the row follows what the issue's own state says after a search. */
export type Listed = "no" | "ahead" | "held" | "unknown";
/** The issue of the signature as known here: none, open, closed (its fix not in a release older than this
 *  version), closed-released (closed, its fix released in a version older than this one: a regression), withdrawn
 *  (closed by the maintainers with the `withdrawn` label: taken down for a reason that says nothing about the problem,
 *  such as a test report; it counts as no issue at all, and what this install did for it counts as not done). */
export type Known = "none" | "open" | "closed" | "closed-released" | "withdrawn";
/** The last thing this install did for the signature. */
export type Did = "nothing" | "issue" | "comment" | "regression" | "private";
export interface SigFacts {
  mode: "off" | "ask" | "auto";
  confirmed: boolean;
  block: Block;
  security: boolean;
  /** usable = a sign-in GitHub has not refused here; refused = 401, or it may not open issues in this repository */
  signin: "usable" | "none" | "refused";
  backoff: boolean;
  /** yes; no (modified install, another login); unchecked (not yet: checked when sending); held (could not be had) */
  eligible: "yes" | "no" | "unchecked" | "held";
  known: Known;
  /** the knowledge of the issue is from a search within a day (or from this very Send) */
  fresh: boolean;
  did: Did;
  /** this install opened the issue (anywhere in its history, not only as its last action) */
  own: boolean;
  /** this version is of a later day than the version `did` was done from */
  newer: boolean;
  /** a link handed over and not yet found submitted, or an outbox entry */
  pending: "none" | "opened" | "queued";
  /** D123 h: what the newest release's notes say of the signature */
  listed: Listed;
  /** D123 l: the user asked for this very report: it needs no repeat, may go while reports are off (that one Send, nothing
   *  switched on, queued or confirmed), and is never sent without the user */
  asked: boolean;
  /** the user turned reports on under a text that says nothing of this kind of problem (reports.ts CONSENT_TEXT): it goes
   *  neither by itself nor from a queue, and reports.ts gives no ticket and refuses every Send before the new text is agreed to */
  untold?: boolean;
}
/** The facts as the table judges them: the user's "don't send" applies only to what is not sent yet, so a row already
 *  done (sent, commented or reported privately from this version) or fixed keeps its own state; a fix listed ahead of
 *  this version blocks the row as "fixed" (a developer's suppression comes first); a fix this version holds changes
 *  nothing. A report the user asked for does not wait for a repeat; every other block holds for it too. */
const eff = (f1: SigFacts): SigFacts => {
  const fw = f1.asked && f1.block === "waiting" ? { ...f1, block: "none" as const } : f1;
  // a withdrawn issue never blocks, suppresses or marks fixed: as if there were no issue and nothing had been sent
  // for it (a private security report is not an issue: it stays done)
  const f0: SigFacts = fw.known !== "withdrawn" ? fw : { ...fw, known: "none", ...(fw.security ? {} : { did: "nothing" as const, own: false, newer: false }) };
  const f = f0.block === "dismissed" && (done(f0) || f0.listed === "ahead") ? { ...f0, block: "none" as const } : f0;
  return f.listed === "ahead" && f.block !== "suppressed" && f.block !== "dismissed" && f.block !== "fixed" ? { ...f, block: "fixed" } : f;
};
export type Asker = "user" | "outbox-user" | "auto" | "outbox-auto";
export type Path = "api" | "link";
export type Kind = "report" | "comment" | "regression";
/** What the preview shows: the text a Send would post or put in GitHub's form, or "existing" (an open issue to
 *  open, no text), or "none" (nothing would be sent). */
export type Show = Kind | "existing" | "none";
export type RowState = "local" | "waiting" | "ready" | "held" | "privacy" | "signin" | "opened" | "queued" | "sent" | "commented" | "private" | "fix-coming" | "fixed" | "suppressed" | "dismissed";
export type Why = "local" | "untold" | "off" | "unconfirmed" | "dismissed" | "suppressed" | "fixed" | "privacy" | "notReady" | "paused" | "security" | "notEligible" | "needsUser" | "asked";
export type Act =
  | { do: "refuse"; why: Why; state?: RowState }
  | { do: "hold" } | { do: "verify" } | { do: "queue" } | { do: "search" }
  /** GitHub is not asked now, and nothing is queued since reports are off */
  | { do: "wait" }
  | { do: "post"; kind: Kind | "private" }
  | { do: "open-form"; private: boolean } | { do: "open-issue"; lastSeen: boolean }
  | { do: "nothing" };

const user = (a: Asker) => a === "user" || a === "outbox-user";
/** Already done from this version: nothing more is sent for the signature (one report per version). */
const final = (f: SigFacts) => (f.did === "issue" || f.did === "comment" || f.did === "regression") && !f.newer;
/** What this install did for a signature, from its records (oldest first): the last record that is not on an issue
 *  known withdrawn now (`withdrawn`: by its number, from the latest search). A record on a withdrawn issue counts as
 *  never made, whatever issue is known now, so it never makes a row final (an open issue of another install is then
 *  commented on, not taken for this install's); once the issue is reinstated it counts again (no comment on it). */
export function didFrom(records: readonly { what: Exclude<Did, "nothing">; version: string; n?: number }[], newer: (version: string) => boolean, withdrawn: (n: number) => boolean): Pick<SigFacts, "did" | "own" | "newer"> {
  const live = records.filter((d) => d.n === undefined || !withdrawn(d.n)), last = live[live.length - 1];
  return { did: last ? last.what : "nothing", own: live.some((d) => d.what === "issue"), newer: !!last && newer(last.version) };
}
/** Done: sent, commented or reported privately from this version (nothing more goes for it). */
export const done = (f: SigFacts) => (f.security ? f.did === "private" : final(f));

/** The path a Send takes: a security fault goes as a private report (the API with a usable sign-in, else the form);
 *  otherwise the API with a usable sign-in unless the link is preferred. */
export function pathOf(f: SigFacts, prefer: "link" | null): Path {
  if (f.security) return f.signin === "usable" ? "api" : "link";
  return prefer === "link" || f.signin !== "usable" ? "link" : "api";
}

/** What a Send would do with these facts taken as GitHub's truth (after its search). */
function outcome(f: SigFacts, path: Path): Act {
  if (f.security) return f.did === "private" ? { do: "nothing" } : path === "api" ? { do: "post", kind: "private" } : { do: "open-form", private: true };
  if (final(f)) return { do: "nothing" };
  const own = f.own; // this install opened it: no comment on its own issue
  switch (f.known) {
    case "none": return path === "api" ? { do: "post", kind: "report" } : { do: "open-form", private: false };
    case "open": return own ? { do: "nothing" } : path === "api" ? { do: "post", kind: "comment" } : { do: "open-issue", lastSeen: false };
    case "closed": return { do: "nothing" };
    case "closed-released": return path === "api" ? { do: "post", kind: "regression" } : { do: "open-issue", lastSeen: false };
    case "withdrawn": return path === "api" ? { do: "post", kind: "report" } : { do: "open-form", private: false }; // (eff makes it none first)
  }
}
const showOf = (a: Act): Show => (a.do === "post" ? (a.kind === "private" ? "report" : a.kind) : a.do === "open-form" ? "report" : a.do === "open-issue" ? "existing" : "none");
/** Knowledge older than a day is not trusted: the preview and the row treat the issue as not known (a Send searches). */
const trusted = (f: SigFacts): SigFacts => (f.fresh ? f : { ...f, known: "none" });

/** The preview: what a Send with this path preference would hand over, with what is known here. */
export function previewOf(f0: SigFacts, prefer: "link" | null): { path: Path; show: Show } {
  const f = eff(f0);
  const path = pathOf(f, prefer);
  if (f.block !== "none" && f.block !== "paused") return { path, show: "none" }; // (paused: the text stays shown; Send waits)
  return { path, show: showOf(outcome(trusted(f), path)) };
}

/** The row's state. */
export function rowState(f0: SigFacts): RowState {
  const f = eff(f0);
  switch (f.block) {
    case "local": return "local"; case "suppressed": return "suppressed"; case "dismissed": return "dismissed"; case "fixed": return "fixed"; case "privacy": return "privacy"; case "waiting": return "waiting";
    default: break;
  }
  if (f.did === "private") return "private";
  if (f.pending === "opened") return "opened";
  if (f.pending === "queued") return "queued";
  if (final(f)) return f.did === "issue" ? "sent" : "commented";
  const t = trusted(f), o = outcome(t, pathOf(t, null));
  if (o.do === "nothing") return t.known === "closed" ? "fix-coming" : t.did === "issue" ? "sent" : "commented";
  if (f.signin === "refused") return "signin";
  if (f.eligible === "held") return "held";
  return "ready"; // (paused: ready, but no Send goes now)
}
/** D123 k: the background round looks the issue up again (one search; its answer decides the row). For a row whose
 *  state rests on what an issue said: suppressed while an issue is known (a release line's suppression too), or sent
 *  or commented from this version on a known issue, the knowledge older than a day. Never while off, before the first
 *  confirmation, during a back-off, nor for a security fault (a private report is never searched for). The caller
 *  adds the cost bound: only while the fault keeps occurring (seen since the issue was last looked at), at most once a
 *  day per signature, a few a round. */
export function relook(f0: SigFacts): boolean {
  const f = eff(f0);
  if (f.mode === "off" || !f.confirmed || f.backoff || f.security || f.fresh || f.known === "none") return false;
  return f.block === "suppressed" || (f.block === "none" && f.pending === "none" && final(f));
}
/** May the automatic round send this row? Only a ready one, with a usable sign-in (the round never takes the link
 *  path), never a security fault. */
export const roundSends = (f: SigFacts) => f.mode === "auto" && f.confirmed && f.signin === "usable" && !f.security && !f.asked && !f.untold && eff(f).block === "none" && rowState(f) === "ready";
/** Does this step of the user's Send confirm (the first confirmation)? Only one that posts, opens a form or an issue
 *  the user was shown, or queues it to go later; never a refusal, a hold or nothing, and never the one report that goes
 *  while reports are off. */
export const confirms = (a: Act, f: Pick<SigFacts, "mode">) => f.mode !== "off" && (a.do === "post" || a.do === "open-form" || a.do === "open-issue" || a.do === "queue");
/** May the user Send this row now (it would post, open or queue, possibly after a search)? */
export function canSend(f: SigFacts, prefer: "link" | null = null): boolean {
  const shown = previewOf(f, prefer).show; if (shown === "none") return false; // nothing shown: nothing a Send could hand over
  const a = sendStep(f, "user", prefer, false, shown);
  return a.do !== "refuse" && a.do !== "hold" && a.do !== "nothing" && a.do !== "wait";
}

/** One step of a Send by `asker`. `searched`: the issue facts come from this Send's own search (or none was needed).
 *  `shown`: for the user's click, what the preview showed (the caller checked the click's hash against it). Before
 *  the first confirmation only such a click with something shown goes on; it confirms when its step does (confirms). */
export function sendStep(f0: SigFacts, asker: Asker, prefer: "link" | null, searched: boolean, shown: Show | null = null): Act {
  const f = eff(f0);
  if (f.mode === "off" && !(f.asked && asker === "user")) return { do: "refuse", why: "off" };
  if (!user(asker) && f.mode !== "auto") return { do: "refuse", why: "off" };
  if (!f.confirmed && !(asker === "user" && shown !== null && shown !== "none")) return { do: "refuse", why: "unconfirmed" };
  if (f.block === "suppressed" && searched) return { do: "nothing" }; // this Send's search found it closed as not APAD's
  if (f.block !== "none") return { do: "refuse", why: f.block === "waiting" ? "notReady" : f.block, state: rowState(f) };
  if (asker === "user" && shown === "none") return { do: "nothing" }; // nothing was shown: nothing is handed over, queued or asked
  if (f.asked && !user(asker)) return { do: "refuse", why: "asked", state: rowState(f) };
  if (f.untold && asker !== "user") return { do: "refuse", why: "untold", state: rowState(f) };
  if (f.security && !user(asker)) return { do: "refuse", why: "security" };
  const path = pathOf(f, prefer);
  if (path === "link" && asker !== "user") return { do: "refuse", why: "needsUser", state: "signin" }; // the form needs the user there; nothing is checked first
  if (f.eligible === "no") return { do: "refuse", why: "notEligible" };
  if (f.eligible === "held") return { do: "hold" };
  if (f.eligible === "unchecked") return f.backoff ? { do: "hold" } : { do: "verify" };
  if (path === "api" && f.backoff && !(f.security ? f.did === "private" : final(f))) return { do: f.mode === "off" ? "wait" : "queue" }; // nothing asked of GitHub meanwhile
  if (f.security) return outcome(f, path); // a private report is not searched for
  if (final(f)) return { do: "nothing" };
  if (!searched) {
    if (path === "link" && f.backoff) { const o = outcome(trusted(f), path); return o.do === "open-issue" ? { ...o, lastSeen: true } : o; } // nothing asked: as last seen
    return { do: "search" };
  }
  return outcome(f, path);
}
