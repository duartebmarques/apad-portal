// The one file of the user's own that APAD changes on a press: Claude Code's instructions for all projects (`CLAUDE.md` in its folder). Only a
// line that names a playbook folder that is not there any more, and of it only that path; the page showed the line with its new text before.
// Every other byte stays, line ends and a mark at the start too. The file as it was is kept, and Undo puts the line back.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./os";
import { checkWrite } from "./layout";

export interface Stale { file: string; hash: string; stale: { line: number; text: string; fix: string }[] }
/** A change APAD made. The newest is offered with Undo until its notice is put away; once undone, the one before it. */
export interface Changed { id: string; at: string; file: string; line: number; was: string; now: string; copy: string; seen?: boolean }
type Answer = { status: number; body: any };
const no = (status: number, error: string, more: object = {}): Answer => ({ status, body: { error, ...more } });
export const hashOf = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 16);
/** Where line `n` (from 1) of the bytes lies, without its line feed. */
function lineAt(b: Buffer, n: number): [number, number] | null {
  let from = 0; for (let i = 1; i < n; i++) { const e = b.indexOf(10, from); if (e < 0) return null; from = e + 1; }
  const to = b.indexOf(10, from); return [from, to < 0 ? b.length : to];
}
const put = (b: Buffer, [from, to]: [number, number], text: string) => Buffer.concat([b.subarray(0, from), Buffer.from(text), b.subarray(to)]);
const says = (e: unknown) => String((e as any)?.code ?? "unknown reason");

export class Instructions {
  /** `backups`: the folder the copies go to; `look`: the file's outdated lines as they are now */
  constructor(private o: { state: string; backups: string; look: () => Stale }) {}
  private file = () => join(this.o.state, "instructions.json");
  private all(): Changed[] { try { const j = JSON.parse(readFileSync(this.file(), "utf8")); return Array.isArray(j) ? j.filter((c) => typeof c?.id === "string" && typeof c.copy === "string") : []; } catch { return []; } }
  private last = (): Changed | null => this.all().at(-1) ?? null;
  private note(all: Changed[]) { checkWrite(this.file(), "instructions record"); writeAtomic(this.file(), JSON.stringify(all.slice(-20))); }
  /** What a page shows with "Undo". */
  view(): Omit<Changed, "seen"> | null { const c = this.last(); if (!c || c.seen) return null; const { seen: _, ...v } = c; return v; }
  /** The new bytes in place of `was`: through a link, with the file's own rights, and only if it is still what was read. */
  private write(file: string, was: Buffer, now: Buffer): Answer | null {
    try { const at = realpathSync(file); if (!readFileSync(at).equals(was)) return no(409, "The file changed just now, so nothing was written.", { changed: true }); writeAtomic(at, now, statSync(at).mode & 0o777); return null; }
    catch (e) { return no(409, `APAD could not write ${file} (${says(e)}). Nothing was changed.`); }
  }
  /** `hash`, `line`, `fix`: as the page showed them */
  change(b: any): Answer {
    if (!Number.isInteger(b?.line) || typeof b.hash !== "string" || typeof b.fix !== "string") return no(400, "line (a number), hash and fix (texts) are required, as the line was shown.");
    const g = this.o.look(), x = g.stale.find((s) => s.line === b.line);
    if (!x || g.hash !== b.hash || x.fix !== b.fix) return no(409, "Your instructions changed since this line was shown; nothing was written. Look at it again.", { changed: true });
    let bytes: Buffer; try { bytes = readFileSync(g.file); } catch (e) { return no(409, `APAD could not read ${g.file} (${says(e)}). Nothing was changed.`); }
    const at = hashOf(bytes) === g.hash ? lineAt(bytes, x.line) : null; if (!at || !Buffer.from(x.text).equals(bytes.subarray(...at))) return no(409, "This line holds characters APAD cannot read, or it changed just now. Nothing was changed."); // else its other bytes would not come back
    const id = `${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-${g.hash.slice(0, 6)}`, copy = join(this.o.backups, `${id}.md`);
    try { checkWrite(copy, "copy of the instructions"); mkdirSync(this.o.backups, { recursive: true, mode: 0o700 }); writeAtomic(copy, bytes); if (!readFileSync(copy).equals(bytes)) throw new Error("the copy differs"); } catch (e) { return no(409, `APAD could not keep a copy of your instructions first (${says(e)}). Nothing was changed.`); }
    const c: Changed = { id, at: new Date().toISOString(), file: g.file, line: x.line, was: x.text, now: x.fix, copy }, before = this.all();
    try { this.note([...before, c]); } catch (e) { return no(409, `APAD could not note this change for Undo (${says(e)}). Nothing was changed.`); } // noted first: a change without its Undo is worse than a note without its change
    const bad = this.write(g.file, bytes, put(bytes, at, x.fix)); if (bad) { try { this.note(before); } catch {} return bad; }
    return { status: 200, body: { changed: this.view() } };
  }
  /** The line gets its old text back, also when other lines changed meanwhile; only where it stands exactly once as APAD wrote it. */
  undo(b: any): Answer {
    const c = this.last(); if (!c || typeof b?.id !== "string" || b.id !== c.id) return no(409, "There is no such change to undo.");
    let bytes: Buffer; try { bytes = readFileSync(c.file); } catch (e) { return no(409, `APAD could not read ${c.file} (${says(e)}). Your instructions from before are in ${c.copy}.`); }
    const now = Buffer.from(c.now), is = (n: number) => { const l = lineAt(bytes, n); return l && now.equals(bytes.subarray(...l)) ? l : null; };
    let at = is(c.line); if (!at) { const all: [number, number][] = []; for (let n = 1; lineAt(bytes, n); n++) { const l = is(n); if (l) all.push(l); } if (all.length === 1) at = all[0]; }
    if (!at) return no(409, `This line was changed again since, so APAD leaves it as it is. Your instructions from before are in ${c.copy}.`);
    const bad = this.write(c.file, bytes, put(bytes, at, c.was)); if (bad) return bad;
    this.note(this.all().filter((x) => x.id !== c.id)); return { status: 200, body: { undone: true } };
  }
  seen(b: any): Answer { this.note(this.all().map((c) => (c.id === b?.id ? { ...c, seen: true } : c))); return { status: 200, body: { ok: true } }; }
}
