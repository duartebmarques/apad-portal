// Whose GitHub account the private copies of the projects (`backup`, D132) and of the published pages (`pages`, D120) go to
// (D137 g). Each has the account its yes was given for, in <state>/safety.json; "" = the yes came before any sign-in, so the
// first account named after it. `may()` is asked with the very token that is about to be used, right before anything is
// made on GitHub, sent there or fetched (the pages also for a view): GitHub says whose it is, for a saved token and for the plain sign-in alike.
// Another account, or one GitHub does not name, holds the copies until the user says yes to it by name (`yesTo`); with
// the first account back they go on by themselves. An install from before this was kept goes on where one single account
// holds its copies; else it asks.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./atomic";
import { copiesSay, notThatOne } from "./ghaccount";
import { whoami } from "./github";
import type { Auth } from "./release";

export type Part = "backup" | "pages";
const PARTS: Part[] = ["backup", "pages"], WHAT = { backup: "private copies of your projects", pages: "copies of published pages" };
/** `held`: it waits for the user's yes. `changed`: another sign-in counts by now, so the work begins anew. `status`: GitHub's answer where it did not say whose the sign-in is. */
export type May = { login: string } | { login?: undefined; why: string; held?: boolean; changed?: boolean; status?: number };
/** For the page. `was`: "" = not known which. `what`: what waits. `pages`: where the published pages go, only where that is not `was` too. */
export interface CopyWait { was: string; now: string; what: string; pages?: string }
export const same = (a = "", b = "") => !!a && a.toLowerCase() === b.toLowerCase();

export class CopyAccount {
  private at: Partial<Record<Part, string>> = {}; private seen: string[] = []; private waiting = false;
  private held: (CopyWait & { token: string }) | null = null;
  constructor(private o: {
    state: string; /** the sign-in that counts now */ sign: () => Auth | null; /** is there one that is not used, as it is another account's? */ unused: () => boolean;
    /** are private copies of the projects switched on? */ on: () => boolean; /** the accounts that hold some */ copies: () => string[];
    /** the account the pages were sent to; "" = none ever was; null = not known */ pages: () => string | null; /** are pages kept here that were not sent yet? */ kept: () => boolean;
    /** something to say */ told: () => void; /** nothing is held any more: what waited can go */ free: () => void }) {
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch {}
    for (const p of PARTS) if (typeof j?.accounts?.[p] === "string") this.at[p] = j.accounts[p];
    if (Array.isArray(j?.seen)) this.seen = j.seen.filter((x: unknown) => typeof x === "string");
  }
  private get file() { return join(this.o.state, "safety.json"); }
  private keep(at = this.at, seen = this.seen) { this.at = at; this.seen = seen; try { writeAtomic(this.file, JSON.stringify({ accounts: at, seen }) + "\n"); } catch (e) { console.error(`apad: could not note which GitHub account the copies go to: ${(e as Error).message}`); } }

  /** The account of a part's yes; undefined = not known, so it is asked. `login`: the one in use. */
  private whose(p: Part, login: string): string | undefined {
    let y = this.at[p];
    if (y === undefined && p === "backup") { const l = this.o.copies(); if (l.length === 1) y = l[0]; }
    if (y === undefined && p === "pages") { const l = this.o.pages(); y = l || (l === null ? undefined : this.o.on() ? this.whose("backup", login) : login); } // the first page of all: with the project copies, else the account in use
    if (y === "") y = login;
    if (y && y !== this.at[p]) this.keep({ ...this.at, [p]: y });
    return y;
  }
  /** Is there anything of this part to hold? Pages once one was sent, or where some are kept here that go with the project copies. */
  private concerns(p: Part) { return p === "backup" ? this.o.on() : this.at.pages !== undefined || this.o.pages() !== "" || (this.o.on() && this.o.kept()); }
  private judge(token: string, login: string, asks?: Part): CopyWait | null {
    const other = PARTS.filter((p) => p === asks || this.concerns(p)).flatMap((p) => { const y = this.whose(p, login); return same(y, login) ? [] : [{ p, y: y ?? "" }]; });
    const before = JSON.stringify(this.held), was = other[0]?.y ?? "", pages = other[1] && other[1].y.toLowerCase() !== was.toLowerCase() ? { pages: other[1].y } : {};
    this.held = other.length ? { was, now: login, what: other.map((x) => WHAT[x.p]).join(" and "), ...pages, token } : null;
    if (this.held) this.waiting = true; else if (this.seen.length) this.keep(this.at, []); // "Not now" was for that change alone
    if (JSON.stringify(this.held) !== before) this.o.told();
    if (!this.held && this.waiting) { this.waiting = false; this.o.free(); }
    return asks && !other.some((x) => x.p === asks) ? null : this.held;
  }
  private counts(a: Auth) { return this.o.sign()?.token === a.token; }

  /** The guard: may this part work on GitHub with this very sign-in now, and as whom? */
  async may(p: Part, a: Auth): Promise<May> {
    const changed = { why: "The sign-in to GitHub has changed, so APAD looks again.", changed: true }; if (!this.counts(a)) { this.waiting = true; return changed; }
    const me = await whoami(a); if (!this.counts(a)) { this.waiting = true; return changed; }
    if (!me.ok) return { why: me.why, status: me.status };
    const w = this.judge(a.token, me.login, p); if (!w) return { login: me.login };
    return { held: true, why: copiesSay({ was: this.at[p] ?? "", now: me.login, what: WHAT[p] }) };
  }
  /** Another sign-in may count now: whose is it, and does something wait for a yes? GitHub is asked only where there is something to hold. */
  async look(): Promise<void> {
    const a = this.o.sign(); if (!a || !PARTS.some((p) => this.concerns(p))) { if (this.held) { this.held = null; this.o.told(); } return; }
    const me = await whoami(a); if (me.ok && this.counts(a)) this.judge(a.token, me.login);
  }
  /** Private copies were switched on: for the account in use, where none is known. Copies made before, or an account GitHub does not name: it is asked. */
  async given(): Promise<void> {
    if (this.at.backup || this.o.copies().length) return;
    const a = this.o.sign(); if (!a) { if (!this.o.unused()) this.keep({ ...this.at, backup: "" }); return; }
    const me = await whoami(a); if (me.ok && !this.at.backup && this.counts(a)) this.keep({ ...this.at, backup: me.login });
  }
  /** What waits for the user's yes, with the sign-in as it is now, also after a "Not now". */
  waits(): CopyWait | null { const h = this.held; if (!h || this.o.sign()?.token !== h.token) return null; const { token: _, ...w } = h; return w; }
  /** The same in words. */
  says(): string | null { const w = this.waits(); return w && copiesSay(w); }
  /** The same for the page's note, until it was answered. */
  note(): CopyWait | null { const w = this.waits(); return w && !this.seen.includes(w.now.toLowerCase()) ? w : null; }
  answered() { const w = this.waits(); if (w) this.keep(this.at, [w.now.toLowerCase()]); }
  /** The account a part's yes was given for, where one is kept. */
  of(p: Part): string | undefined { return this.at[p]; }
  /** Do all copies go to this account? */
  only(login: string) { const l = PARTS.map((p) => this.at[p]).filter(Boolean); return l.length > 0 && l.every((x) => same(x, login)); }
  /** The user said yes to this very account, by name, for these parts. */
  yesTo(login: string, of = PARTS) {
    this.keep({ ...this.at, ...(of.includes("pages") && (this.concerns("pages") || !this.o.on()) ? { pages: login } : {}), ...(of.includes("backup") && (this.o.on() || this.at.backup !== undefined) ? { backup: login } : {}) }, []);
    this.held = null; this.waiting = false; this.o.told(); this.o.free();
  }
  /** The page's yes to the sign-in in use. The account it names must be that one, and `of` (what its button covered) all that
   *  waits by now; else what to ask. */
  async use(yes = "", of = ""): Promise<{ done?: true; ask?: string; now?: string; what?: string; none?: boolean; error?: string }> {
    const a = this.o.sign(); if (!a) return { none: true };
    const me = await whoami(a); if (!me.ok) return { error: me.why };
    const w = this.counts(a) ? this.judge(a.token, me.login) : null; if (!w) return yes && !same(yes, me.login) ? { error: notThatOne(yes, me.login) } : { done: true, now: me.login };
    const said = PARTS.filter((p) => of.includes(WHAT[p]));
    if (same(yes, me.login) && PARTS.every((p) => said.includes(p) || !w.what.includes(WHAT[p]))) { this.yesTo(me.login, said); return { done: true, now: me.login }; }
    return { now: me.login, what: w.what, ask: copiesSay(w) };
  }
}
