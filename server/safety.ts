// D138 One yes for everything that keeps the user's work safe: private copies of projects (`backup`, D132), private notes
// (`notes`, D101), copies of the pages Claude publishes (`pages`, D120) and guardrails (`gate`, D134). This file holds no switch
// of its own: the answers stand where each part keeps its own, and the engines of the parts do the work. It says which parts were
// never answered, writes an answer (POST /api/safety), and says how the yes went. `<state>/safety.json` names the parts of a yes
// whose end the user has not seen yet, so that a restart, or a sign-in that comes later, loses nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./atomic";

/** In the order the yes switches them on: what needs no GitHub first; the copies before the notes, which need a project's address. */
export const PARTS = ["gate", "backup", "pages", "notes"] as const;
export type Part = (typeof PARTS)[number];
/** no: "No thanks" to what was never answered. off: the switch, for what is on. */
export type Answer = "yes" | "no" | "off";
/** `wants`: the yes is there, the part cannot start yet. `some`: on only in the projects made with APAD (guardrails). */
export interface PartState { on: boolean; answered: boolean; wants?: boolean; some?: boolean }
/** The sign-in to GitHub. waits: it is another account's, and that needs a yes of its own (server/ghaccount.ts). */
export interface Sign { state: "ok" | "none" | "waits"; /** the account in use; "" = none, or not known whose it is */ login: string; /** the account that waits */ now?: string }
export interface Held { name: string; path: string }
/** How far the parts are. A `problem` stops its part until the user, or GitHub, does something. */
export interface Progress { backup: { settled: boolean; copied: number; held: Held[]; offline: boolean }; notes: { settled: boolean; problem?: string; offline?: boolean }; pages: { settled: boolean; problem?: string; offline?: boolean } }
/** How the last yes went: the first of these that is so. */
export interface Result { kind: "signin" | "account" | "offline" | "held" | "pages" | "notes" | "working" | "done"; why?: string; copied?: number; held?: Held[]; /** the parts of that yes that are on */ on?: Part[] }
export interface SafetyView { ask: Part[]; parts: Record<Part, PartState>; login: string; sign: Sign["state"]; now?: string; result: Result | null }
export interface SafetyDeps {
  state: string; parts: () => Record<Part, PartState>; sign: () => Sign; /** find out whose the sign-in is, where that is not known */ ready: () => Promise<void>;
  /** keep one answer where the part keeps it; throws when it cannot */ set: (p: Part, a: Answer) => void | Promise<void>; /** the answers are kept: let them count now */ apply: () => void;
  progress: () => Progress;
}
type Reply = { status: number; body: any };
const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const github = (p: Part) => p !== "gate";

/** What to say of a yes: `pending` are its parts. Each part is only named as on when it is. */
export function resultOf(pending: Part[], parts: Record<Part, PartState>, sign: Sign["state"], at: Progress): Result | null {
  const of = pending.filter((p) => parts[p].on || parts[p].wants), has = (p: Part) => of.includes(p); if (!of.length) return null;
  if (of.some(github) && sign !== "ok") return { kind: sign === "none" ? "signin" : "account" };
  if ((has("backup") && at.backup.offline) || (has("notes") && at.notes.offline) || (has("pages") && at.pages.offline)) return { kind: "offline" };
  const count = has("backup") ? { copied: at.backup.copied } : {}, on = of.filter((p) => parts[p].on);
  if ((has("backup") && !at.backup.settled) || (has("notes") && !at.notes.settled && !at.notes.problem) || (has("pages") && !at.pages.settled && !at.pages.problem)) return { kind: "working" };
  if (has("backup") && at.backup.held.length) return { kind: "held", held: at.backup.held, ...count, on };
  if (has("notes") && at.notes.problem) return { kind: "notes", why: at.notes.problem, ...count, on };
  if (has("pages") && at.pages.problem) return { kind: "pages", why: at.pages.problem, ...count, on };
  return { kind: "done", ...count, on };
}

export class Safety {
  private pending: Part[]; private read = new Set<string>(); // what was said and read, until the next start or the next yes
  constructor(private d: SafetyDeps) {
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch {}
    this.pending = Array.isArray(j?.pending) ? PARTS.filter((p) => j.pending.includes(p)) : [];
  }
  private get file() { return join(this.d.state, "safety.json"); }
  private keep(pending: Part[]) { this.pending = pending; try { writeAtomic(this.file, JSON.stringify({ pending }) + "\n"); } catch (e) { console.error(`apad: could not note a yes that is under way: ${(e as Error).message}`); } }
  /** Is this part's yes still to be told about? */
  awaits(p: Part) { return this.pending.includes(p); }

  view(): SafetyView {
    const parts = this.d.parts(), s = this.d.sign(), r = this.pending.length ? resultOf(this.pending, parts, s.state, this.d.progress()) : null;
    return { ask: PARTS.filter((p) => !parts[p].answered), parts, login: s.login, sign: s.state, ...(s.now ? { now: s.now } : {}), result: r && !this.read.has(r.kind) ? r : null };
  }
  /** `parts`: what the page showed, so that the answer covers what was read and nothing else. `account`: the GitHub account it
   *  named ("" = it could name none); while APAD uses another one, nothing is written. */
  async answer(b: any): Promise<Reply> {
    if (b?.answer === "seen") { // the result was read: over, but for what goes on by itself
      const r = this.view().result; if (r) { if (["done", "held", "notes", "pages"].includes(r.kind)) this.keep([]); else this.read.add(r.kind); }
      return { status: 200, body: { safety: this.view() } };
    }
    if (!["yes", "no", "off"].includes(b?.answer)) return no(400, "answer must be yes, no, off or seen");
    if (!Array.isArray(b.parts) || !b.parts.length || !b.parts.every((p: any) => PARTS.includes(p))) return no(400, `parts must name one or more of ${PARTS.join(", ")}`);
    if (b.account !== undefined && typeof b.account !== "string") return no(400, "account must be the name of a GitHub account, or empty");
    const answer: Answer = b.answer; let parts = PARTS.filter((p) => b.parts.includes(p));
    if (answer === "yes" && parts.some(github)) {
      await this.d.ready(); const { login } = this.d.sign();
      if (!same(login, b.account ?? "")) return no(409, login ? `APAD is signed in to GitHub as ${login} now. Read once more where the copies go.` : "The sign-in to GitHub has changed. Read once more where the copies go.", { account: login, safety: this.view() });
    }
    if (answer === "no") { const now = this.d.parts(); parts = parts.filter((p) => !now[p].answered); } // answered meanwhile on another page: that stands
    if (answer === "yes") { this.read.clear(); this.keep(PARTS.filter((p) => parts.includes(p) || this.awaits(p))); }
    else if (parts.some((p) => this.awaits(p))) this.keep(this.pending.filter((p) => !parts.includes(p)));
    const failed: Part[] = [];
    for (const p of parts) try { await this.d.set(p, answer); } catch (e) { failed.push(p); console.error(`apad: an answer could not be kept (${p}): ${(e as Error).message}`); }
    this.d.apply();
    if (failed.length) { if (answer === "yes") this.keep(this.pending.filter((p) => !failed.includes(p))); return no(500, "APAD could not save that in your settings.", { failed, safety: this.view() }); }
    return { status: 200, body: { safety: this.view() } };
  }
}
