// D123 (n) The requests of sessions to report a problem of APAD (report-ask.ts), as they wait on the page for the user.
// Each is joined with what APAD has recorded of the same part in the last half hour (`earlier`: a day): the newest such
// problem is named to the user, who says first whether it is the same one ("same": then its report is shown, which says more; "none": one that
// names only the part and the kind is made). A request
// posts nothing and is no yes: what it names goes only with a ticket of the page (reports.ts). It is gone once the
// report was handed over, with the user's no, and after 7 days. Kept in <state>/faults/requests.json, so that one made
// while no page was open is there at the next opening, also after a restart.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { FaultJournal, Row } from "./faults";
import { splitFrame } from "./faults";
import { FLOWS } from "./flows";
import { checkWrite } from "./layout";
import { writeAtomic } from "./os";
import { ASKS_MAX, ASKS_MS, parseAsk, type Ask } from "./report-ask";
import { ASKED_MS, type Reporter } from "./reports";

const REQUESTS_MAX = 20, NOW_MS = 30 * 60_000, EARLIER_MS = 24 * 3600_000;
export interface Request extends Ask {
  id: string; /** the APAD session that asked */ session: string; at: number;
  /** the report shown: a problem of the list, or one made of the names alone; "" = none could be made */ sig: string;
  /** `sig` is a problem APAD had recorded, so the user may say that it is another one */ found: boolean;
  /** the user said that it is that one */ same?: true;
  /** the user had asked for that one already */ before?: true;
}
/** What the page gets: `state` and `text` where the report cannot be sent (it was sent before, its fix is out, …). */
export type RequestView = Request & { state?: string; text?: string };

/** Files that no flow names, by the part a person would call them. */
const FILES: [RegExp, string][] = [[/^web\//, "page"], [/^server\/(notes|notegit)/, "notes"], [/^server\/backup/, "backup"], [/^server\/artifact/, "published"], [/^server\/(update|release|runtimes|news|moved)/, "updates"],
  [/^server\/(fault|report)/, "reports"], [/^server\/(usage|cutoff|statusline|hud)/, "usage"], [/^server\/(sessions|turn|donehook|parallel)/, "sessions"], [/^server\/(project|git|playbook|work)/, "projects"], [/^server\/(config|ghaccount|safety)/, "settings"], [/^server\/(cli|startwait|integration|place)/, "start"]];
const KIND: Record<string, string> = { client: "page", "session-start": "sessions", update: "updates" };
/** The parts of APAD a recorded problem may belong to (a file with several flows: each of theirs). */
export function partsOf(r: Pick<Row, "component" | "kind" | "topFrame" | "where" | "seen">): string[] {
  if (r.seen?.part) return [r.seen.part];
  if (r.component === "playbook") return ["playbook"];
  const file = r.where || splitFrame(r.topFrame).file, of = new Set([...FLOWS.flows.values()].filter((f) => f.file === file).map((f) => f.part));
  if (KIND[r.kind]) of.add(KIND[r.kind]);
  if (!of.size) { const p = FILES.find(([re]) => re.test(file))?.[1]; if (p) of.add(p); }
  return of.size ? [...of] : ["other"];
}

export class Requests {
  private list: Request[] = [];
  private times = new Map<string, number[]>();
  private readonly file: string;
  constructor(private d: { state: string; apadDir: string; journal: FaultJournal; reporter: Reporter; now?: () => number; /** a request is over, or stands for another report now: the open pages look again */ over?: (r: Request) => void }) {
    this.file = join(d.state, "faults", "requests.json");
    let j: any; try { j = JSON.parse(readFileSync(this.file, "utf8")); } catch {}
    const s = (x: unknown, re: RegExp) => typeof x === "string" && re.test(x);
    if (Array.isArray(j)) this.list = j.filter((r) => r && typeof r === "object" && s(r.id, /^[0-9a-f-]{36}$/) && s(r.session, /^[A-Za-z0-9-]{1,64}$/) && s(r.sig, /^(v1-[0-9a-f]{12})?$/) && typeof r.at === "number" && typeof r.found === "boolean"
      && [r.part, r.what, r.when, r.flow ?? ""].every((x) => typeof x === "string") && !("error" in parseAsk(["--part", r.part, "--what", r.what, "--when", r.when, ...(r.flow !== undefined ? ["--flow", r.flow] : [])])))
      .slice(-REQUESTS_MAX).map((r) => ({ id: r.id, session: r.session, at: r.at, part: r.part, what: r.what, ...(r.flow !== undefined ? { flow: r.flow } : {}), when: r.when, sig: r.sig, found: r.found, ...(r.same === true && r.found ? { same: true as const } : {}), ...(r.before === true ? { before: true as const } : {}) }));
  }
  private now() { return (this.d.now ?? Date.now)(); }
  private save() {
    try { mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 }); checkWrite(this.file, "problem reports", this.d.apadDir); writeAtomic(this.file, JSON.stringify(this.list) + "\n"); }
    catch (e) { console.error("reports: a request could not be saved; it is kept until APAD ends:", String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)); }
  }
  /** One request of a session; null = one too many for this hour (the program that hands it over refuses it first). */
  add(a: Ask, session: string): Request | null {
    const now = this.now(), t = (this.times.get(session) ?? []).filter((x) => now - x < ASKS_MS); if (t.length >= ASKS_MAX) return null;
    this.times.set(session, [...t, now]); this.maybe.delete(session);
    const again = (x: { session: string; sig: string }, sig: string) => !!sig && x.session === session && x.sig === sig;
    const back = a.when === "earlier" ? EARLIER_MS : NOW_MS, r: Request = { id: crypto.randomUUID(), session, at: now, part: a.part, what: a.what, ...(a.flow ? { flow: a.flow } : {}), when: a.when, sig: "", found: false };
    for (const row of this.d.journal.rows(now)) { // the newest first
      if (now - row.lastSeen > back || row.kind === "user-report" || !partsOf(row).includes(a.part)) continue;
      const twin = this.list.find((x) => again(x, row.sig)), before = twin ? twin.before : this.d.reporter.askedOpen(row.sig) /* asked for by this very request a moment ago is not "before" */, got = this.d.reporter.ask(row.sig);
      if (got.ok || ["fixed", "sent", "commented", "private", "fix-coming"].includes(got.state ?? "")) { r.sig = row.sig; r.found = true; if (before) r.before = true; break; }
    }
    if (!r.found) this.plain(r);
    // the same again (the agent ran it twice): one line on the page
    this.list = [...this.view().filter((x) => !again(x, r.sig)).map(({ state, text, ...x }) => x), r].slice(-REQUESTS_MAX); this.save();
    return r;
  }
  /** A turn ended in which the user perhaps asked for a report and none was handed over (reportend.ts): the page may ask, in one
   *  line that can be closed. Kept only while the server runs. */
  private maybe = new Map<string, number>();
  hint(session: string) { this.maybe.set(session, this.now()); if (this.maybe.size > REQUESTS_MAX) this.maybe.delete(this.maybe.keys().next().value!); }
  hints(): { session: string; at: number }[] { return [...this.maybe].map(([session, at]) => ({ session, at })); }
  closeHint(session: unknown): boolean { return typeof session === "string" && this.maybe.delete(session); }
  /** The report that names only the part and the kind. */
  private plain(r: Request) {
    const before = this.d.reporter.askNew(r.part, r.what, r.flow); r.found = false; delete r.before; delete r.same; r.sig = before.sig ?? "";
  }
  /** The user's word on a request: "same" and "none" = it is the problem APAD had recorded, or another one; "close" = no report. */
  answer(id: unknown, act: unknown): { ok: true; request?: RequestView } | { ok: false; status: number; error: string } {
    if (act !== "same" && act !== "none" && act !== "close") return { ok: false, status: 400, error: "act must be same, none or close" };
    const r = this.list.find((x) => x.id === id); if (!r) return { ok: false, status: 404, error: "This request is no longer there." };
    if (act !== "close" && !r.found) return { ok: false, status: 409, error: "This report names only what you chose; there is no other one." };
    if (r.sig && !r.before && act !== "same") this.d.reporter.unask(r.sig);
    if (act === "same") r.same = true; else if (act === "none") this.plain(r); else this.list = this.list.filter((x) => x !== r);
    this.save(); this.d.over?.(r); const v = this.view().find((x) => x.id === r.id); return { ok: true, ...(v ? { request: v } : {}) };
  }
  /** What waits for the user, the newest last. */
  view(): RequestView[] {
    const now = this.now(), keep = this.list.filter((r) => { const age = now - r.at; return age >= 0 && age < ASKED_MS && !(r.sig && this.d.reporter.settled(r.sig, r.at)); });
    if (keep.length !== this.list.length) { const gone = this.list.filter((r) => !keep.includes(r)); this.list = keep; this.save(); for (const r of gone) this.d.over?.(r); }
    return keep.map((r) => {
      if (!r.sig) return { ...r, state: "none", text: "A file of APAD is missing, so it cannot make a report. Update APAD to bring it back." };
      const s = this.d.reporter.standing(r.sig); return s ? { ...r, ...s } : { ...r };
    });
  }
}
