// The one file of the user's own that APAD changes on a press: Claude Code's instructions for all projects (`CLAUDE.md` in its folder). Only the
// lines that name a playbook folder that is not there any more, and of them only that path; the page showed each with its new text before. One
// press changes all of them or none. Every other byte stays, line ends and a mark at the start too. The file as it was is kept, and Undo puts the lines back.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./os";
import { checkWrite } from "./layout";

export interface Stale { file: string; hash: string; stale: { line: number; text: string; fix: string }[] }
/** A change APAD made. The newest is offered with Undo until its notice is put away; once undone, the one before it. */
export interface Changed { id: string; at: string; file: string; lines: { line: number; was: string; now: string }[]; copy: string; seen?: boolean }
type Answer = { status: number; body: any };
const no = (status: number, error: string, more: object = {}): Answer => ({ status, body: { error, ...more } });
export const hashOf = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 16);
/** Where line `n` (from 1) of the bytes lies, without its line feed. */
function lineAt(b: Buffer, n: number): [number, number] | null {
  let from = 0; for (let i = 1; i < n; i++) { const e = b.indexOf(10, from); if (e < 0) return null; from = e + 1; }
  const to = b.indexOf(10, from); return [from, to < 0 ? b.length : to];
}
/** Each of these places gets its text; all else stays. */
function putAll(b: Buffer, l: [[number, number], string][]): Buffer {
  const out: Uint8Array[] = []; let done = 0; for (const [[from, to], text] of [...l].sort((x, y) => x[0][0] - y[0][0])) { out.push(b.subarray(done, from), Buffer.from(text)); done = to; } return Buffer.concat([...out, b.subarray(done)]);
}
const says = (e: unknown) => String((e as any)?.code ?? "unknown reason");

export class Instructions {
  /** `backups`: the folder the copies go to; `look`: the file's outdated lines as they are now */
  constructor(private o: { state: string; backups: string; look: () => Stale }) {}
  private file = () => join(this.o.state, "instructions.json");
  private all(): Changed[] { try { const j = JSON.parse(readFileSync(this.file(), "utf8")); return Array.isArray(j) ? j.filter((c) => typeof c?.id === "string" && typeof c.copy === "string" && Array.isArray(c.lines) && c.lines.length) : []; } catch { return []; } }
  private last = (): Changed | null => this.all().at(-1) ?? null;
  private note(all: Changed[]) { checkWrite(this.file(), "instructions record"); writeAtomic(this.file(), JSON.stringify(all.slice(-20))); }
  /** What a page shows with "Undo". */
  view(): Omit<Changed, "seen"> | null { const c = this.last(); if (!c || c.seen) return null; const { seen: _, ...v } = c; return v; }
  /** The new bytes in place of `was`: through a link, with the file's own rights, and only if it is still what was read. */
  private write(file: string, was: Buffer, now: Buffer): Answer | null {
    try { const at = realpathSync(file); if (!readFileSync(at).equals(was)) return no(409, "The file changed just now, so nothing was written.", { changed: true }); writeAtomic(at, now, statSync(at).mode & 0o777); return null; }
    catch (e) { return no(409, `APAD could not write ${file} (${says(e)}). Nothing was changed.`); }
  }
  /** `hash` and `lines` ({ line, fix }): as the page showed them. All of these lines or none */
  change(b: any): Answer {
    const asked: any[] = Array.isArray(b?.lines) ? b.lines : [];
    if (!asked.length || typeof b.hash !== "string" || !asked.every((l) => Number.isInteger(l?.line) && typeof l.fix === "string") || new Set(asked.map((l) => l.line)).size !== asked.length) return no(400, "hash (a text) and lines (each with line, a number, and fix, a text) are required, as they were shown.");
    const g = this.o.look(), found = asked.map((l) => g.stale.find((s) => s.line === l.line && s.fix === l.fix));
    if (g.hash !== b.hash || found.some((x) => !x)) return no(409, "Your instructions changed since this was shown; nothing was written. Look at it again.", { changed: true });
    const lines = (found as Stale["stale"]).sort((x, y) => x.line - y.line); let bytes: Buffer; try { bytes = readFileSync(g.file); } catch (e) { return no(409, `APAD could not read ${g.file} (${says(e)}). Nothing was changed.`); }
    const at = lines.map((x) => { const l = hashOf(bytes) === g.hash ? lineAt(bytes, x.line) : null; return l && Buffer.from(x.text).equals(bytes.subarray(...l)) ? l : null; });
    if (at.some((l) => !l)) return no(409, "One of these lines holds characters APAD cannot read, or it changed just now. Nothing was changed."); // else its other bytes would not come back
    const id = `${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-${g.hash.slice(0, 6)}`, copy = join(this.o.backups, `${id}.md`);
    try { checkWrite(copy, "copy of the instructions"); mkdirSync(this.o.backups, { recursive: true, mode: 0o700 }); writeAtomic(copy, bytes); if (!readFileSync(copy).equals(bytes)) throw new Error("the copy differs"); } catch (e) { return no(409, `APAD could not keep a copy of your instructions first (${says(e)}). Nothing was changed.`); }
    const c: Changed = { id, at: new Date().toISOString(), file: g.file, lines: lines.map((x) => ({ line: x.line, was: x.text, now: x.fix })), copy }, before = this.all();
    try { this.note([...before, c]); } catch (e) { return no(409, `APAD could not note this change for Undo (${says(e)}). Nothing was changed.`); } // noted first: a change without its Undo is worse than a note without its change
    const bad = this.write(g.file, bytes, putAll(bytes, lines.map((x, i) => [at[i]!, x.fix]))); if (bad) { try { this.note(before); } catch {} return bad; }
    return { status: 200, body: { changed: this.view() } };
  }
  /** The lines get their old text back, all or none, also when other lines changed meanwhile. Where one of them does not stand there any more as APAD
   *  wrote it, nothing is written and no Undo is offered any more. */
  undo(b: any): Answer {
    const c = this.last(); if (!c || typeof b?.id !== "string" || b.id !== c.id) return no(409, "There is no such change to undo.");
    let bytes: Buffer; try { bytes = readFileSync(c.file); } catch (e) { return no(409, `APAD could not read ${c.file} (${says(e)}). Your instructions from before are in ${c.copy}.`); }
    const spots: [number, number][] = []; for (let n = 1, l; (l = lineAt(bytes, n)); n++) spots.push(l);
    const back: [[number, number], string][] = [];
    for (const now of new Set(c.lines.map((l) => l.now))) { // as many as APAD wrote: in their order; else only where each stands at its old number
      const mine = c.lines.filter((l) => l.now === now), text = Buffer.from(now), is = (s?: [number, number]) => !!s && text.equals(bytes.subarray(...s)), all = spots.filter(is), at = all.length === mine.length ? all : mine.map((l) => spots[l.line - 1]);
      if (!at.every(is)) { this.seen({ id: c.id }); return no(409, c.lines.length === 1 ? "This line was changed again since, so APAD leaves it as it is." : "One of these lines was changed again since, so APAD leaves them as they are.", { gone: true, detail: `Your instructions from before are in ${c.copy}.` }); }
      mine.forEach((l, i) => back.push([at[i], l.was]));
    }
    const bad = this.write(c.file, bytes, putAll(bytes, back)); if (bad) return bad;
    this.note(this.all().filter((x) => x.id !== c.id)); return { status: 200, body: { undone: true } };
  }
  seen(b: any): Answer { this.note(this.all().map((c) => (c.id === b?.id ? { ...c, seen: true } : c))); return { status: 200, body: { ok: true } }; }
}
