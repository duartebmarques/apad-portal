// Which GitHub account APAD works with (D137 g). Two things can sign it in: a token the user saved, which comes first, and the
// plain sign-in (the GitHub CLI's), which can become another account's at any moment, also outside APAD. The rule: nothing is
// sent with a sign-in whose account was not compared. The account and a hash of the CLI's token that was compared stand in
// <state>/github-account.json; `auth()` hands out the CLI's token only while its hash is that one (`guardCli`, in the server and
// in its helper processes alike), so a token that changed is compared before its first use, and GitHub is asked only then.
// The same account goes on by itself; another one, or one that is not known to be the same, waits for the user's yes.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./atomic";
import { whoami } from "./github";
import type { Auth } from "./release";
import { limit } from "./testswitch";

interface Kept { /** the account */ login?: string; /** the CLI's token that was compared with it, as a hash */ cli?: string;
  /** the saved token, as a hash: whose it is, and `over` once GitHub no longer takes it and the sign-in took its place */ saved?: { id: string; login?: string; over?: boolean };
  /** what the page's notes were answered for: `<kind>:<account>` */ seen?: string[] }
/** `over`: the saved token is refused, the sign-in is used now. `ask`: it is refused, and the sign-in is another account's, or it is
 *  not known whose the token was. `choice`: the user signed in while a saved token works. `switch`: the sign-in became another
 *  account's. `unsure`: GitHub does not say whose the new sign-in is. */
export interface AccountNote { kind: "over" | "ask" | "choice" | "switch" | "unsure"; was: string; now: string }
const id = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 24), same = (a = "", b = "") => !!a && a.toLowerCase() === b.toLowerCase();
const CHANGE = /^(switch|ask|unsure):/, seenAs = (n: AccountNote & { cli: string }) => `${n.kind}:${n.now || n.cli}`;
const read = (state: string): Kept => { try { const k = JSON.parse(readFileSync(join(state, "github-account.json"), "utf8")); return k && typeof k === "object" ? k : {}; } catch { return {}; } };
/** The saved token as it is to be used: "" where there is none, or the sign-in took its place. */
export const usable = (state: string, saved: string) => { const s = read(state).saved; return saved && !(s?.over && s.id === id(saved)) ? saved : ""; };
/** Was this very token of the CLI's compared? */
export const compared = (state: string) => (a: Auth) => read(state).cli === id(a.token);

export class GitHubAccount {
  private shown: (AccountNote & { cli: string }) | null = null; private looking: Promise<void> | null = null; private meeting: Promise<void> | null = null;
  private met = { cli: "", until: 0 }; private retry: Timer | undefined; private naming: Timer | undefined;
  /** why GitHub did not say whose the sign-in is, when it was asked last */ unsaid = "";
  /** `cli`: the plain sign-in, not compared yet, or null. `before`: accounts that hold copies made before the account was noted.
   *  `told`: something to say, or another sign-in counts now. */
  constructor(private o: { state: string; saved: () => string; cli: () => Auth | null; before?: () => string[]; told: () => void; /** it became known whose the saved token is */ named?: () => void; again?: number }) {}
  private keep(k: Kept) { try { writeAtomic(join(this.o.state, "github-account.json"), JSON.stringify(k) + "\n"); } catch (e) { console.error(`apad: could not note which GitHub account is used: ${(e as Error).message}`); } }
  /** The account is this one now, with this sign-in of the CLI's; what was asked about another one counts no more, so that one is
   *  asked about again when it comes back. */
  private take(login: string, cli: Auth, saved?: Kept["saved"]) { this.met = { cli: "", until: 0 }; const k = read(this.o.state); this.keep({ login, cli: id(cli.token), ...(saved ? { saved } : {}), ...(k.seen ? { seen: k.seen.filter((x) => !CHANGE.test(x)) } : {}) }); }
  private mine(token: string) { const s = read(this.o.state).saved; return s?.id === id(token) ? s : undefined; }
  token() { return usable(this.o.state, this.o.saved()); }

  /** The guard of `auth()`: may this token of the CLI's be used? One not compared yet is compared now, and not used meanwhile. */
  allows(a: Auth): boolean { if (compared(this.o.state)(a)) { this.settled(); return true; } void this.meet(a); return false; }
  /** The account's own sign-in is there: what was asked about another one, and the answer, held for that change alone. */
  private settled() {
    if (this.shown && CHANGE.test(`${this.shown.kind}:`)) { this.shown = null; this.met = { cli: "", until: 0 }; }
    const k = read(this.o.state); if (k.seen?.some((x) => CHANGE.test(x))) this.keep({ ...k, seen: k.seen.filter((x) => !CHANGE.test(x)) });
  }
  /** Compare whose the CLI's token is with the account, once for each token (again after a minute where GitHub did not say). */
  meet(a: Auth): Promise<void> {
    if (this.meeting) return this.meeting; const cli = id(a.token); if (this.met.cli === cli && Date.now() < this.met.until) return Promise.resolve();
    clearTimeout(this.retry);
    return this.meeting = (async () => {
      const now = await whoami(a), k = read(this.o.state), was = [...(k.login ? [k.login] : this.o.before?.() ?? [])];
      this.unsaid = now.ok ? "" : now.why;
      if (!now.ok) {
        const wait = this.o.again ?? limit(60_000); this.met = { cli, until: Date.now() + wait }; if (was.length) this.shown = { kind: "unsure", was: was[0], now: "", cli };
        this.retry = setTimeout(() => { const c = this.o.cli(); if (c) this.allows(c); }, wait + 10); (this.retry as any).unref?.();
      } else if (!was.length || (was.length === 1 && same(was[0], now.login))) { this.take(now.login, a, k.saved); this.shown = null; if (!compared(this.o.state)(a)) this.met = { cli, until: Infinity }; } // could not be noted (a folder that cannot be written): not used, and not asked about without end
      else { this.met = { cli, until: Infinity }; this.shown = { kind: "switch", was: was.find((x) => !same(x, now.login))!, now: now.login, cli }; }
    })().finally(() => { this.meeting = null; this.o.told(); });
  }
  /** Before something the user asked for: the comparison, where one is due, is waited for. */
  /** `named`: also whose a saved token is, which works without knowing it. */
  /** `anew`: asked again although it is known: an account that was renamed keeps its sign-in. */
  async ready(named = true, anew = false) {
    const t = this.token(); if (t) { if (named && (anew || !this.login())) { const m = await whoami({ token: t, from: "settings" }); this.unsaid = m.ok ? "" : m.why; if (m.ok) this.known(t, m.login); else if (m.status !== 401) { clearTimeout(this.naming); this.naming = setTimeout(() => void this.ready(), this.o.again ?? limit(60_000)); (this.naming as any).unref?.(); } } return; }
    const c = this.o.cli(); if (c && !compared(this.o.state)(c)) await this.meet(c);
    else if (c && anew) { const m = await whoami(c); if (m.ok) this.heard("", m.login); await this.meeting; }
  }
  /** The account in use, by name; "" = there is no sign-in, one that waits for the user's yes, or it is not known yet whose it is. */
  login(): string {
    const t = this.token(); if (t) return this.mine(t)?.login ?? "";
    const c = this.o.cli(); return c && compared(this.o.state)(c) ? read(this.o.state).login ?? "" : "";
  }
  /** Is a sign-in there, whether or not it is known whose, and may be used? */
  there(): boolean { return !!(this.token() || this.o.cli()); }
  /** The sign-in that waits for the user's yes, also after a "Not now"; null = none. */
  waits(): { was: string; now: string } | null { const n = this.current(); return n && ["ask", "switch", "unsure"].includes(n.kind) ? { was: n.was, now: n.now } : null; }
  /** what is so for the sign-in as it is now */
  private current() { const n = this.shown, c = n && n.kind !== "over" ? this.o.cli() : null; return !n || (n.kind !== "over" && (!c || id(c.token) !== n.cli)) || (["over", "ask", "choice"].includes(n.kind) && !this.o.saved()) ? null : n; }
  /** the note for the page, until it was answered */
  note(): AccountNote | null { const n = this.current(); return !n || read(this.o.state).seen?.includes(seenAs(n)) ? null : { kind: n.kind, was: n.was, now: n.now }; }
  /** The note was read, or its question left open: only the one that the page showed (`account`: whom it named as signed in now). */
  answered(q: { kind?: unknown; was?: unknown; account?: unknown }) { const n = this.current(); if (!n || q.kind !== n.kind || q.was !== n.was || q.account !== n.now) return; const k = read(this.o.state); this.keep({ ...k, seen: [...(k.seen ?? []).slice(-20), seenAs(n)] }); if (n.kind === "over" || n.kind === "choice") this.shown = null; }

  /** GitHub said whose the saved token is (while it works): saving it was the choice of that account. */
  known(token: string, login: string) {
    if (!token || token !== this.token()) return; const k = read(this.o.state); if (k.saved?.id === id(token) && k.saved.login === login && k.login === login) return;
    this.keep({ ...k, login, saved: { id: id(token), login }, ...(same(k.login, login) ? {} : { cli: undefined }) }); this.o.named?.();
  }
  /** GitHub said whose a sign-in is that something just worked with (`token`: the saved one it used, "" = the CLI's). A compared one can
   *  only have another name than the noted one when the account was renamed: compared anew, so that the user is asked. */
  heard(token: string, login: string) {
    if (token) return this.known(token, login);
    const c = this.token() ? null : this.o.cli(), k = read(this.o.state); if (!c || k.cli !== id(c.token) || same(k.login, login)) return;
    this.met = { cli: "", until: 0 }; this.keep({ ...k, cli: undefined }); void this.meet(c);
  }
  /** GitHub refused the saved token (`signedIn` false), or the user has just signed in: which of the two counts, and what the page says. */
  async look(token: string, signedIn = false): Promise<void> {
    if (this.looking) { if (!signedIn) return this.looking; await this.looking; return this.look(token, signedIn); } // refused meanwhile: the look under way finds it; signed in: looked at afresh
    this.looking = this.weigh(token, signedIn).finally(() => { this.looking = null; }); return this.looking;
  }
  private async weigh(token: string, signedIn: boolean): Promise<void> {
    if (!token || token !== this.token()) return;
    const mine = await whoami({ token, from: "settings" }); if (mine.ok) this.known(token, mine.login);
    const dead = !mine.ok && mine.status === 401; if (!dead && !(signedIn && mine.ok)) return;
    const cli = this.o.cli(); if (!cli) return; // nothing to use instead: what needs GitHub says that it was refused
    const now = await whoami(cli); if (!now.ok || token !== this.o.saved()) return;
    const was = this.mine(token)?.login ?? "", n = { was, now: now.login, cli: id(cli.token) };
    if (dead && same(was, now.login)) { this.take(now.login, cli, { id: id(token), login: was, over: true }); this.shown = { kind: "over", ...n }; }
    else this.shown = { kind: dead ? "ask" : "choice", ...n };
    this.o.told();
  }
  /** Use the plain sign-in from now on. The same account: done. Another one, or not known whose it was: only with the user's yes to
   *  that very account (`yes`), else what to ask. `goes`: what then goes to it, for the question. `taken`: told of that yes right before
   *  the sign-in counts, so that nothing is sent with it before it is known for what the yes was. */
  async use(yes = "", o: { goes?: () => string; taken?: (login: string) => void } = {}): Promise<{ done?: true; ask?: string; now?: string; none?: boolean; error?: string }> {
    const t = this.o.saved(), cli = this.o.cli(); if (!cli) return { none: true };
    const now = await whoami(cli); if (!now.ok) return { error: now.why };
    const k = read(this.o.state); let was = t ? this.mine(t)?.login ?? "" : k.login ?? this.o.before?.().find((x) => !same(x, now.login)) ?? now.login;
    if (t && !was) { const m = await whoami({ token: t, from: "settings" }); if (m.ok) was = m.login; }
    const goes = o.goes?.() ?? ""; if (!same(was, now.login) && !same(yes, now.login)) return { now: now.login,
      ask: `You are signed in to GitHub as ${now.login}. ${!was ? "Whose the saved token was, APAD cannot tell." : t ? `The saved token is ${was}'s, another account.` : `Until now APAD worked with ${was}, another account.`} Use ${now.login} from now on? ${goes ? `${goes} then go to ${now.login}; what` : "What"} ${was || "the other account"} has stays there and is no longer kept current.` };
    if (same(yes, now.login)) o.taken?.(now.login); this.take(now.login, cli); this.shown = null; return { done: true };
  }
}
