// D140 What the list of projects says of each beside its git state: a colour of its own that stays, when it was used last, and
// how many conversations Claude Code keeps of it. A list only asks what is known here: Claude Code's folders are looked through
// in the background (at the start, after a turn's end, every 5 minutes), two projects at a time.
import { lstatSync } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { readSmallFile, writeAtomic } from "./os";
import { key, samePath } from "./paths";
import { cwdIn, transcriptDirName, TRANSCRIPT } from "./projects";

export const COLOURS_FILE = "projects.json"; // in the state folder
/** A project's colour is one of these, by its number; its hue in degrees, none near amber, which means "asks", nor of the hues that turn olive or brown on a dark ground (below 150 a dark ground of it is olive, above 0 it is brown). */
export const HUES = Array.from({ length: 10 }, (_, i) => Math.round(160 + (i * 195) / 9));
const KEPT = 500, TOGETHER = 2, HEAD = 64 * 1024, FIRST = 8 * 1024, TELL_MS = 2000;
const apart = (a: number, b: number) => { const d = Math.abs(HUES[a] - HUES[b]); return Math.min(d, 360 - d); };
/** The folder's name: the path differs between two systems that share a stick, the name does not. */
const nameKey = (n: string) => n.normalize("NFC").toLowerCase();

interface Colour { c: number; /** when it was listed last (ms) */ seen: number }
export class Colours {
  private all: Map<string, Colour> | null = null; // in the order they were given
  constructor(private file: string) {}

  /** The colours of the projects listed now, by their names; the file is written only when one is new. */
  of(names: string[]): number[] {
    const all = (this.all ??= this.load()), now = Date.now(), keys = names.map(nameKey), listed = new Set(keys); let added = false;
    for (const k of listed) { const e = all.get(k); if (e) e.seen = now; }
    for (const k of listed) if (!all.has(k)) { all.set(k, { c: this.next(all, listed), seen: now }); added = true; }
    if (added) {
      if (all.size > KEPT) for (const [k] of [...all].filter(([k]) => !listed.has(k)).sort((a, b) => a[1].seen - b[1].seen).slice(0, all.size - KEPT)) all.delete(k);
      try { writeAtomic(this.file, JSON.stringify({ version: 1, projects: [...all].map(([k, e]) => [k, e.c, e.seen]) })); } catch (e) { console.error("apad: the projects' colours could not be saved:", (e as Error).message); }
    }
    return keys.map((k) => all.get(k)!.c);
  }

  /** The least used one: among the projects listed now, then among all that are kept; on a draw the one furthest from the last given. */
  private next(all: Map<string, Colour>, listed: Set<string>): number {
    const here = HUES.map(() => 0), ever = HUES.map(() => 0); let last = -1;
    for (const [k, e] of all) { ever[e.c]++; if (listed.has(k)) here[e.c]++; last = e.c; }
    const far = (c: number) => (last < 0 ? 0 : apart(c, last));
    return HUES.map((_, c) => c).sort((a, b) => here[a] - here[b] || ever[a] - ever[b] || far(b) - far(a) || a - b)[0];
  }

  /** What is no such entry is left out; a file that cannot be read is begun again: nothing else depends on it. */
  private load(): Map<string, Colour> {
    const all = new Map<string, Colour>(), r = readSmallFile(this.file, 1024 * 1024); let list: unknown = null;
    if ("text" in r) try { list = JSON.parse(r.text)?.projects; } catch {}
    for (const e of Array.isArray(list) ? list : []) if (Array.isArray(e) && typeof e[0] === "string" && Number.isInteger(e[1]) && e[1] >= 0 && e[1] < HUES.length) all.set(e[0], { c: e[1], seen: Number.isFinite(e[2]) ? e[2] : 0 });
    return all;
  }
}

/** A project's conversations at Claude Code. */
interface Known { /** the newest one's time */ last: number | null; ids: Set<string> }
/** `cwd` null = not told yet in the first `size` bytes */
interface Told { size: number; cwd: string | null }
export class ProjectLooks {
  private known = new Map<string, Known>();
  /** For each of Claude Code's folders the project each file says it is of: that never changes, so it is read once. */
  private told = new Map<string, Map<string, Told>>();
  private waiting = new Map<string, string>();
  private running = new Set<string>();
  private changed = false; private toldAt = 0;
  /** How often the head of a conversation was read (tests). */
  reads = 0;
  /** What a list says changed. */
  onChange: () => void = () => {};

  /** `claude`: Claude Code's own folder. */
  constructor(private claude: () => string) {}

  /** What is known of the project; null = not looked at yet, which this makes happen soon. */
  of(path: string): Known | null { const k = this.known.get(key(path)); if (!k) this.soon(path); return k ?? null; }

  /** Is this conversation the project's own, and still there? */
  has(path: string, id: string): boolean {
    if (!this.known.get(key(path))?.ids.has(id)) return false;
    try { return lstatSync(join(this.dir(path), `${id}.jsonl`)).isFile(); } catch { return false; }
  }

  /** Looks at every one of these projects, and forgets all others. */
  all(paths: string[]): void {
    const keys = new Set(paths.map(key)), dirs = new Set(paths.map((p) => this.dir(p)));
    for (const k of this.known.keys()) if (!keys.has(k)) this.known.delete(k);
    for (const d of this.told.keys()) if (!dirs.has(d)) this.told.delete(d);
    for (const p of paths) this.soon(p);
  }

  /** Looks at this project as soon as it is its turn; at one that is being looked at, once more. */
  soon(path: string): void { this.waiting.set(key(path), path); this.pump(); }

  private dir(path: string): string { return join(this.claude(), "projects", transcriptDirName(path)); }

  private pump(): void {
    for (const [k, path] of this.waiting) {
      if (this.running.size >= TOGETHER) return;
      if (this.running.has(k)) continue;
      this.waiting.delete(k); this.running.add(k);
      void this.look(path).catch(() => null).then((now) => {
        this.running.delete(k); const was = this.known.get(k);
        if (now) { this.known.set(k, now); if (!was || was.last !== now.last || was.ids.size !== now.ids.size) this.changed = true; }
        const idle = !this.waiting.size && !this.running.size;
        if (this.changed && (idle || performance.now() - this.toldAt > TELL_MS)) { this.changed = false; this.toldAt = performance.now(); this.onChange(); }
        this.pump();
      });
    }
  }

  /** null = the folder could not be read just now: what was known stays. */
  private async look(path: string): Promise<Known | null> {
    const dir = this.dir(path), out: Known = { last: null, ids: new Set() }; let names: string[];
    try { names = await readdir(dir); } catch (e) { return (e as any)?.code === "ENOENT" ? out : null; } // no folder: never used
    const before = this.told.get(dir), told = new Map<string, Told>();
    for (const n of names) {
      const id = TRANSCRIPT.exec(n)?.[1]; if (!id) continue;
      try {
        const f = join(dir, n), st = await lstat(f); if (!st.isFile()) continue; // never follows a link out of Claude's folder (QB-06)
        let t = before?.get(id); if (!t || (t.cwd === null && t.size < HEAD && t.size !== st.size)) t = { size: st.size, cwd: await this.head(f, st.size) };
        told.set(id, t); if (!t.cwd || !samePath(t.cwd, path)) continue; // the folder's name is not unique: "a b" and "a-b" share one (QB-05)
        out.ids.add(id); out.last = Math.max(out.last ?? 0, Math.round(st.mtimeMs));
      } catch {} // gone, or held by another program: the next look has it
    }
    this.told.set(dir, told); return out;
  }

  /** The project a conversation says it is of: it stands in one of the first lines, seldom further on. */
  private async head(f: string, size: number): Promise<string | null> {
    this.reads++; const h = await open(f, "r");
    try {
      for (const max of [FIRST, HEAD]) {
        const n = Math.min(size, max), buf = Buffer.alloc(n); let got = 0;
        while (got < n) { const { bytesRead } = await h.read(buf, got, n - got, got); if (!bytesRead) break; got += bytesRead; }
        const cwd = cwdIn(buf.toString("utf8", 0, got)); if (cwd !== null || n === size) return cwd;
      }
      return null;
    } finally { await h.close(); }
  }
}
