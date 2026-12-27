// D101 (j) The quick sync of private notes: while a project is in use, what changes in its state (`work/` and `memory/` of its
// notes, the record of its stages) is sent, and what another device sent is fetched, within a minute. Here: what a look at the
// files gives, and what is due when. It starts no program, knows no clock of its own and syncs nothing: server/notes-portal.ts
// takes the steps, and a sync goes the way of every round.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { itself, recordMark, type Lives } from "./place";

/** ms between two steps · two looks at the files · after the last change · after the first at the latest · between two questions to GitHub · after a first failure, twice that after each further one, and the most between two questions while there is no network · before a sync that something held up is tried again */
export const STEP = 5000, LOOK = 10_000, REST = 5000, LATEST = 20_000, ASK = 30_000, SILENT = 60_000, AGAIN = 10_000;
/** What comes from GitHub counts as current that long after it was last found the same: a look or two may fail. */
export const CURRENT = 3 * 60_000;
/** A change that is not on GitHub after so long waits, and the pages say so. */
export const WAITS = 60_000;
const TRIES = 6; // of a sync that something here held up; then the next change or round
const FILES_MAX = 20_000;

/** Names, sizes and times of what counts: changes when a file there does. "" = nothing there. `record`: the record may be sent. A
 *  link is not followed, and the copies of the record are left out: they are written by the sync itself. */
export function markOf(project: string, record: boolean, now: number, who?: Lives): string {
  const M = join(project, "agent", "private"), out: string[] = [];
  const walk = (d: string, rel: string) => {
    let names: string[] = []; try { names = readdirSync(d).sort(); } catch {}
    for (const n of names) {
      const r = `${rel}/${n}`; if (/^work\/(record|\.git)$/i.test(r) || out.length >= FILES_MAX) continue;
      try { const s = lstatSync(join(d, n)); if (s.isDirectory()) walk(join(d, n), r); else out.push(`${r}\0${s.size}\0${s.mtimeMs}`); } catch {}
    }
  };
  for (const n of ["work", "memory"]) if (itself(join(M, n))) walk(join(M, n), n);
  const r = record ? recordMark(project, now, who) : "", t = out.join("\n"); return t || r ? String(Bun.hash(`${t}\0\0${r}`)) : "";
}

/** A project in use: its folder, and the id of its notes ("" = not known yet). */
export interface InUse { path: string; id: string }
/** How a sync of a project ended, as far as it says when the next is due. `same`: GitHub's commit, which is here now; `held`: something
 *  here was in the way for a moment; `failed`: whatever else went wrong with this project. null = nothing to be gained by trying again. */
export type Ended = { same: string } | "held" | "failed" | null;
/** Failures in a row, and until when (ms) nothing is tried again. */
interface Rest { fails: number; until: number }
interface Seen extends Rest { /** as it was right before the last sync read it */ base: string; mark: string; /** ms: the first and the last change since; 0 = none */ first: number; last: number; /** ms: the oldest change that no sync has brought to GitHub yet; 0 = none */ from: number;
  /** GitHub's commit that is here, and the last one a sync was started for */ tip: string; tried: string; /** ms: when to try again; 0 = not */ again: number; tries: number }

/** Whatever fails is tried again after SILENT, then twice as long each time, up to `most` (ms: the time between two rounds); the first
 *  success sets that back. Only while GitHub gives no answer at all (no network) it is asked again after ASK, then every SILENT: that costs one
 *  question, and a device in use goes on within a minute of being online. GitHub itself has one such rest, which holds everything up; each project has its own, and so has
 *  what this device writes on `main` (the path ""). */
export class Quick {
  constructor(private most: () => number) {}
  private of = new Map<string, Seen>(); private looked = -Infinity; private asked = -Infinity; private down: Rest = { fails: 0, until: 0 }; /** questions in a row without any answer */ private mute = 0; /** it answered the last question while a round's failure still stands */ private back = false;
  private at(path: string) { let s = this.of.get(path); if (!s) this.of.set(path, s = { base: "", mark: "", first: 0, last: 0, from: 0, tip: "", tried: "", again: 0, tries: 0, fails: 0, until: 0 }); return s; }
  /** One more failure; the time until the next try. */
  private fail(r: Rest, now: number): number { const w = Math.min(SILENT * 2 ** r.fails++, this.most()); r.until = now + w; return w; }
  /** GitHub did not do what was asked · it did. `none`: it gave no answer at all; where it answers the questions and only the rounds get none, the
   *  time still grows, because a round is dear. */
  silent(now: number, none = false) { if (none && !this.back) this.down.until = Math.max(this.down.until, now + Math.min(ASK * 2 ** this.mute++, SILENT, this.most())); else this.fail(this.down, now); }
  answered() { this.down = { fails: 0, until: 0 }; this.mute = 0; this.back = false; }
  /** Two questions in a row had no answer at all: the network, not one lost question. */
  get unheard(): boolean { return this.mute > 1; }
  /** What concerns this path alone failed · worked. */
  failed(path: string, now: number): number { return this.fail(this.at(path), now); }
  worked(path: string) { const s = this.at(path); s.fails = s.until = 0; }
  /** Is nothing to be tried for it now? */
  rests(path: string, now: number): boolean { return now < this.down.until || now < (this.of.get(path)?.until ?? 0); }
  /** Is it time to look at the files? A change that is not sent yet, and may be, is looked at with every step. */
  looks(now: number): boolean { const yes = now - this.looked >= LOOK || [...this.of].some(([path, s]) => s.first && !this.rests(path, now)); if (yes) this.looked = now; return yes; }
  saw(path: string, mark: string, now: number) {
    const s = this.at(path); if (mark === s.base) { s.first = s.last = 0; s.mark = mark; return; }
    if (!s.first) s.first = s.last = now; else if (mark !== s.mark) s.last = now; s.mark = mark;
  }
  /** Is it time to ask GitHub? */
  asks(now: number): boolean { return now - this.asked >= ASK && now >= this.down.until; }
  /** GitHub's answer: the commit of each project's notes; null = it did not tell, "none" = it gave no answer at all. `yet`: a round failed since it last answered one, so
   *  that only a round's success counts. */
  heard(list: InUse[], tips: Record<string, string> | "none" | null, now: number, yet: boolean) {
    this.asked = now; if (tips === "none") { this.back = false; return this.silent(now, true); } if (!tips) return this.silent(now); this.mute = 0; this.back = yet; if (!yet) this.answered();
    for (const { path, id } of list) { const s = this.at(path), tip = tips[id]; if (tip && tip !== s.tip && tip !== s.tried) { s.tried = tip; s.again = now; s.tries = 0; } }
  }
  /** Is GitHub's commit of it, as just heard, the one that is here? */
  same(path: string, tip: string | undefined): boolean { return !!tip && this.of.get(path)?.tip === tip; }
  /** ms: since when a change here waits to be on GitHub; 0 = none does, as far as was looked. */
  waits(path: string): number { const s = this.of.get(path); return s?.from || s?.first || 0; }
  due(path: string, now: number): boolean {
    const s = this.of.get(path); return !!s && !this.rests(path, now) && ((s.again > 0 && now >= s.again) || (s.first > 0 && (now - s.last >= REST || now - s.first >= LATEST)));
  }
  /** It may be in order again: a sync is due with the next step, whatever failed before. */
  soon(path: string, now: number) { const s = this.at(path); s.fails = s.until = s.tries = 0; s.again = now; }
  /** A sync of it begins: what is there now goes with it, what comes later is a new change. */
  begun(path: string, mark: string) { const s = this.at(path); if (mark !== s.base) s.tries = 0; s.from ||= s.first; s.base = s.mark = mark; s.first = s.last = s.again = 0; }
  ended(path: string, r: Ended, now: number) {
    const s = this.at(path);
    if (r && typeof r === "object") { s.tip = r.same; s.tries = s.from = 0; this.worked(path); }
    else if (r === "failed") { const w = this.failed(path, now); if (w < this.most()) s.again = now + w; } // else the next round, or a change after that time, tries it
    else if (r === "held" && ++s.tries <= TRIES) s.again = now + AGAIN;
  }
}
