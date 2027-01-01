// D138 One yes for everything that keeps the user's work safe: private copies of projects (`backup`, D132), private notes
// (`notes`, D101), copies of the pages Claude publishes (`pages`, D120) and guardrails (`gate`, D134). This file holds no switch
// of its own: the answers stand where each part keeps its own, and the engines of the parts do the work. It says which parts were
// never answered, writes an answer (POST /api/safety), and says how the yes went. `<state>/safety.json` names the parts of a yes
// whose end the user has not seen yet, so that a restart, or a sign-in that comes later, loses nothing, and for each part the
// GitHub account its yes was given for. `may()` is the one guard of everything that sends: right before the work it compares that
// account with the one signed in now; another one, or one that cannot be named, and the part holds until the user is asked anew.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./atomic";

/** In the order the yes switches them on: what needs no GitHub first; the copies before the notes, which need a project's address. */
export const PARTS = ["gate", "backup", "pages", "notes"] as const;
export type Part = (typeof PARTS)[number];
/** no: "No thanks" to what was never answered. off: the switch, for what is on. */
export type Answer = "yes" | "no" | "off";
/** `wants`: the yes is there, the part cannot start yet. `some`: on only in the projects made with APAD (guardrails). `again`: the
 *  account changed: the yes was for this one ("" = not known which), so the part holds and is asked about again. */
export interface PartState { on: boolean; answered: boolean; wants?: boolean; some?: boolean; again?: string }
/** The sign-in to GitHub. waits: it is another account's, and that needs a yes of its own (server/ghaccount.ts). */
export interface Sign { state: "ok" | "none" | "waits"; /** the account in use; "" = none, or not known whose it is */ login: string; /** the account that waits */ now?: string; /** a sign-in is there, and GitHub did not say whose it is */ unnamed?: boolean }
/** May a part send now? `login`: yes, to this account alone. `now`: the account in use, which is not the one of the yes. */
export type May = { login: string; why?: undefined; now?: undefined } | { login?: undefined; why: string; now?: string };
export const SAFE_WHY = "APAD runs in safe mode, so it sends nothing";
export interface Held { name: string; path: string }
/** How far the parts are. A `problem` stops its part until the user, or GitHub, does something. */
export interface Progress { backup: { settled: boolean; copied: number; held: Held[]; offline: boolean }; notes: { settled: boolean; problem?: string; /** the kind of that problem, where it is one of the sync's own (server/notes.ts) */ cause?: string; offline?: boolean }; pages: { settled: boolean; problem?: string; offline?: boolean }; /** own: the projects that still need the user, by what each dialog says; count: in how many the checks are on; left out = settled, none */ gate?: { settled: boolean; own: Held[]; count?: number } }
/** How the last yes went: the first of these that is so. */
export interface Result { kind: "signin" | "account" | "offline" | "held" | "pages" | "notes" | "working" | "done"; why?: string; /** notes: "public" = strangers can read the repository */ cause?: string; copied?: number; held?: Held[]; /** the parts of that yes that are on */ on?: Part[]; /** working: on nothing but the guardrails in all projects */ part?: "gate"; /** guardrails: the projects that still need the user, whatever the cause; what to do stands in the dialog of each */ own?: Held[]; /** with `own`: in how many projects they are on */ checked?: number }
export interface SafetyView { ask: Part[]; parts: Record<Part, PartState>; login: string; sign: Sign["state"]; now?: string; unnamed?: boolean; /** the yes for all projects, while it holds: in how many the checks are on, and those that still need the user; settled: each was looked at */ gate?: { settled: boolean; own: Held[]; checked: number }; result: Result | null }
export interface SafetyDeps {
  state: string; parts: () => Record<Part, PartState>; sign: () => Sign; /** find out whose the sign-in is, where that is not known; `anew`: also where it is */ ready: (anew?: boolean) => Promise<void>;
  /** keep one answer where the part keeps it; throws when it cannot. `account`: whose a yes is for ("" = the next one) */ set: (p: Part, a: Answer, account: string) => void | Promise<void>; /** the answers are kept: let them count now */ apply: () => void;
  progress: () => Progress; /** the accounts that hold what a part sent before */ owners: (p: Part) => string[]; /** why the sign-in there is is not used; "" = not known */ unused: () => string; /** safe mode: nothing is sent */ safe?: boolean;
}
type Reply = { status: number; body: any };
const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const github = (p: Part) => p !== "gate", UNNAMED = "APAD could not ask GitHub whose the sign-in is";

/** What to say of a yes: `pending` are its parts. Each part is only named as on when it is; one that is asked about again is not told about. */
export function resultOf(pending: Part[], parts: Record<Part, PartState>, sign: Sign["state"], at: Progress): Result | null {
  const of = pending.filter((p) => (parts[p].on || parts[p].wants) && parts[p].again === undefined), has = (p: Part) => of.includes(p); if (!of.length) return null;
  const own = has("gate") && at.gate?.own.length ? { own: at.gate.own, checked: at.gate.count ?? 0 } : {};
  if (of.some(github) && sign !== "ok") return { kind: sign === "none" ? "signin" : "account", ...own };
  if ((has("backup") && at.backup.offline) || (has("notes") && at.notes.offline) || (has("pages") && at.pages.offline)) return { kind: "offline", ...own };
  const count = { ...(has("backup") && { copied: at.backup.copied }), ...own }, on = of.filter((p) => parts[p].on);
  if ((has("backup") && !at.backup.settled) || (has("notes") && !at.notes.settled && !at.notes.problem) || (has("pages") && !at.pages.settled && !at.pages.problem)) return { kind: "working", ...own };
  if (has("gate") && at.gate && !at.gate.settled) return { kind: "working", part: "gate" };
  if (has("backup") && at.backup.held.length) return { kind: "held", held: at.backup.held, ...count, on };
  if (has("notes") && at.notes.problem) return { kind: "notes", why: at.notes.problem, ...(at.notes.cause ? { cause: at.notes.cause } : {}), ...count, on };
  if (has("pages") && at.pages.problem) return { kind: "pages", why: at.pages.problem, ...count, on };
  return { kind: "done", ...count, on };
}

/** null: that yes named no account, and the user then chose one for other parts: it is asked again */
type Accounts = Partial<Record<Part, string | null>>;
export class Safety {
  private pending: Part[]; private accounts: Accounts = {}; private searched = new Set<Part>(); private read = new Set<string>(); // what was said and read, until the next start or the next yes
  constructor(private d: SafetyDeps) {
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch {}
    this.pending = Array.isArray(j?.pending) ? PARTS.filter((p) => j.pending.includes(p)) : [];
    for (const p of PARTS) if (github(p) && (typeof j?.accounts?.[p] === "string" || j?.accounts?.[p] === null)) this.accounts[p] = j.accounts[p];
  }
  private get file() { return join(this.d.state, "safety.json"); }
  private keep(pending: Part[], accounts = this.accounts) { this.pending = pending; this.accounts = accounts; try { writeAtomic(this.file, JSON.stringify({ pending, accounts }) + "\n"); } catch (e) { console.error(`apad: could not note a yes that is under way: ${(e as Error).message}`); } }
  /** Is this part's yes still to be told about? */
  awaits(p: Part) { return this.pending.includes(p); }

  /** Which account a yes is for, where that is still open. Given before a sign-in ("", as the page said): the first one named after
   *  it. From before accounts were kept, or written into the settings by hand: the one account that holds what the part sent; none,
   *  or several: it is asked again. */
  bind() {
    const parts = this.d.parts(), { login } = this.d.sign(), at: Accounts = { ...this.accounts };
    for (const p of PARTS) {
      if (!github(p) || !(parts[p].on || parts[p].wants)) continue;
      if (at[p] === "" && login) at[p] = login;
      if (at[p] === undefined && !this.searched.has(p)) { this.searched.add(p); const o = this.d.owners(p); if (o.length === 1) at[p] = o[0]; }
    }
    if (JSON.stringify(at) !== JSON.stringify(this.accounts)) this.keep(this.pending, at);
  }
  /** Is there a yes to anything that sends? */
  sends(): boolean { return this.sending().length > 0; }
  /** The parts that send, or will once they can. */
  sending(): Part[] { const parts = this.d.parts(); return PARTS.filter((p) => github(p) && (parts[p].on || !!parts[p].wants)); }
  /** The user chose the sign-in that waited, for `named`: the parts the text beside the button listed. One that was switched on since,
   *  with a yes for "the account you choose", was not listed: it is asked about. Notes that are on for another account are turned on
   *  anew for this one, by an answer of their own. */
  chosen(login: string, named: Part[]) {
    const at: Accounts = { ...this.accounts }, notesOn = this.d.parts().notes.on;
    for (const p of this.sending()) if (!named.includes(p)) { if (at[p] === "") at[p] = null; } else if (p !== "notes" || !notesOn) at[p] = login;
    this.keep(this.pending, at);
  }
  /** The user said yes to this very account in another place, for these parts. */
  yesFor(login: string, parts: Part[]) { if (parts.length) this.keep(this.pending, { ...this.accounts, ...Object.fromEntries(parts.map((p) => [p, login])) }); }
  /** The guard: asked right before anything is sent to the user's GitHub account, made in it or read from it. */
  async may(p: Part): Promise<May> { const m = await this.judge(p); return m.now ? this.judge(p, true) : m; } // before a no for another account GitHub is asked once more whose the sign-in is
  private async judge(p: Part, anew = false): Promise<May> {
    if (this.d.safe) return { why: SAFE_WHY };
    await this.d.ready(anew); this.bind();
    const part = this.d.parts()[p], s = this.d.sign(), yes = this.accounts[p];
    if (!part.on && !part.wants) return { why: "This is switched off" };
    if (s.state !== "ok" || !s.login) return { why: this.d.unused().replace(/\.$/, "") || (s.state === "none" ? "APAD needs your GitHub sign-in for this" : UNNAMED) };
    if (yes && same(yes, s.login)) return { login: s.login };
    return { why: `APAD is signed in to GitHub as ${s.login} now, and ${yes ? `your yes was for ${yes}` : "for which account your yes was is not known"}, so nothing is sent until you answer again on APAD's start page`, now: s.login };
  }
  /** The parts as they are, and which of them hold because the account is not the one of their yes. */
  private parts(s: Sign): Record<Part, PartState> {
    const parts = { ...this.d.parts() };
    for (const p of PARTS) { const x = parts[p], yes = this.accounts[p]; if (github(p) && (x.on || x.wants) && (yes === undefined || yes === null || (yes && s.login && !same(yes, s.login)))) parts[p] = { ...x, again: yes ?? "" }; }
    return parts;
  }
  /** Must it be known whose the sign-in is? For the question, and for each yes, which is for one account. */
  needsName(): boolean { const parts = this.d.parts(); return PARTS.some((p) => github(p) && !parts[p].answered) || this.sends(); }

  view(): SafetyView {
    this.bind(); const s = this.d.sign(), parts = this.parts(s), at = this.pending.length || parts.gate.on ? this.d.progress() : null, r = at && this.pending.length ? resultOf(this.pending, parts, s.state, at) : null, g = parts.gate.on && at?.gate;
    // what the card asks about: never answered, or the account changed. Nothing while it could not say in whose account the copies are made
    const open = PARTS.filter((p) => !parts[p].answered || parts[p].again !== undefined), ask = s.unnamed && open.some(github) ? [] : open;
    return { ask, parts, login: s.login, sign: s.state, ...(s.now ? { now: s.now } : {}), ...(s.unnamed ? { unnamed: true } : {}), ...(g ? { gate: { settled: g.settled, own: g.own, checked: g.count ?? 0 } } : {}), result: r && !this.read.has(r.kind) ? r : null };
  }
  /** `parts`: what the page showed, so that the answer covers what was read and nothing else. `account`: the GitHub account it
   *  named ("" = the one the user signs in to next, or chooses); while APAD uses another one, nothing is written. Left out: the same yes
   *  once more, so only for the account it was given for. A no that names an account answers the question about that one alone. */
  async answer(b: any): Promise<Reply> {
    if (b?.answer === "seen") { // the result was read: over, but for what goes on by itself
      const r = this.view().result; if (r) { if (["done", "held", "notes", "pages"].includes(r.kind)) this.keep([]); else this.read.add(r.kind); }
      return { status: 200, body: { safety: this.view() } };
    }
    if (!["yes", "no", "off"].includes(b?.answer)) return no(400, "answer must be yes, no, off or seen");
    if (!Array.isArray(b.parts) || !b.parts.length || !b.parts.every((p: any) => PARTS.includes(p))) return no(400, `parts must name one or more of ${PARTS.join(", ")}`);
    if (b.account !== undefined && typeof b.account !== "string") return no(400, "account must be the name of a GitHub account, or empty");
    const answer: Answer = b.answer; let parts = PARTS.filter((p) => b.parts.includes(p)), account = "";
    const changed = (login: string) => no(409, login ? `APAD is signed in to GitHub as ${login} now. Read once more where the copies go.` : "The sign-in to GitHub has changed. Read once more where the copies go.", { account: login, safety: this.view() });
    if (answer === "no" && parts.some(github) && b.account !== undefined && !same(this.d.sign().login, b.account)) return changed(this.d.sign().login);
    if (answer === "yes" && parts.some(github)) {
      await this.d.ready(); this.bind(); const { login, unnamed } = this.d.sign(); account = login;
      if (unnamed) return no(409, `${UNNAMED}, so it cannot say where the copies go. Try again in a moment.`, { safety: this.view() });
      if (b.account === undefined ? !login || parts.some((p) => github(p) && !same(this.accounts[p] ?? "", login)) : !same(login, b.account)) return changed(login);
    }
    const now = this.parts(this.d.sign()), but = (l: Part[]): Accounts => Object.fromEntries(Object.entries(this.accounts).filter(([p]) => !l.includes(p as Part)));
    if (answer === "no") parts = parts.filter((p) => !now[p].answered || now[p].again !== undefined); // answered meanwhile on another page: that stands
    if (answer === "yes") { this.read.clear(); this.keep(PARTS.filter((p) => parts.includes(p) || this.awaits(p)), { ...but(parts), ...Object.fromEntries(parts.filter(github).map((p) => [p, account])) }); }
    else if (parts.some((p) => this.awaits(p))) this.keep(this.pending.filter((p) => !parts.includes(p)));
    const failed: Part[] = [];
    for (const p of parts) try { await this.d.set(p, answer === "no" && now[p].answered ? "off" : answer, account); } catch (e) { failed.push(p); console.error(`apad: an answer could not be kept (${p}): ${(e as Error).message}`); }
    if (answer !== "yes") { const gone = parts.filter((p) => !failed.includes(p) && p in this.accounts); if (gone.length) this.keep(this.pending, but(gone)); }
    this.d.apply();
    if (failed.length) { if (answer === "yes") this.keep(this.pending.filter((p) => !failed.includes(p)), but(failed.filter((p) => !now[p].on && !now[p].wants))); return no(500, "APAD could not save that in your settings.", { failed, safety: this.view() }); }
    return { status: 200, body: { safety: this.view() } };
  }
}
