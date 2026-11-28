// Folder snapshots for the "program never writes outside PERSONAL/" proof (SPEC D60): what is in a
// folder (type, size, sha256, mode) so that two snapshots taken around an exercise show every file or folder
// that was added, removed or changed. Library for tools/program-intact-test.ts and the selftest.
// Keys are relative with "/" separators; on Windows they are case-folded (one file, whatever the case).
// Linux keeps the full mode bits (a chmod is a change too); Windows has none worth comparing.
import { lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const WIN = process.platform === "win32";
export interface Entry { type: "file" | "dir" | "link" | "other"; size: number; sha256: string; mode: number }
export type Snapshot = Map<string, Entry>;

/** Everything under `dir`, except paths for which `exclude(rel)` is true (their subtree is skipped too). */
export function snapshot(dir: string, exclude: (rel: string) => boolean = () => false): Snapshot {
  const out: Snapshot = new Map();
  const walk = (abs: string, rel: string) => {
    let names: string[] = []; try { names = readdirSync(abs); } catch { return; }
    for (const n of names) {
      const r = rel ? `${rel}/${n}` : n, p = join(abs, n);
      if (exclude(r)) continue;
      let st; try { st = lstatSync(p); } catch { continue; }
      const mode = WIN ? 0 : st.mode & 0o7777, key = WIN ? r.toLowerCase() : r;
      if (st.isDirectory()) { out.set(key, { type: "dir", size: 0, sha256: "", mode }); walk(p, r); }
      else if (st.isSymbolicLink()) out.set(key, { type: "link", size: 0, sha256: "", mode: 0 });
      else if (st.isFile()) { let h = "?"; try { h = createHash("sha256").update(readFileSync(p)).digest("hex"); } catch {} out.set(key, { type: "file", size: st.size, sha256: h, mode }); }
      else out.set(key, { type: "other", size: 0, sha256: "", mode });
    }
  };
  walk(dir, "");
  return out;
}

export interface Change { rel: string; what: "added" | "removed" | "changed" }
/** Every difference between two snapshots, sorted by path. */
export function compare(a: Snapshot, b: Snapshot): Change[] {
  const out: Change[] = [];
  for (const [k, v] of b) {
    const o = a.get(k);
    if (!o) out.push({ rel: k, what: "added" });
    else if (o.type !== v.type || o.size !== v.size || o.sha256 !== v.sha256 || o.mode !== v.mode) out.push({ rel: k, what: "changed" });
  }
  for (const k of a.keys()) if (!b.has(k)) out.push({ rel: k, what: "removed" });
  return out.sort((x, y) => (x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : 0));
}

/** Proves the snapshot sees a write at all: a planted file must be reported, and is removed again. */
export function canary(dir: string, sub = "", exclude: (rel: string) => boolean = () => false): boolean {
  const name = `.apad-canary-${process.pid}`, rel = sub ? `${sub}/${name}` : name, p = join(dir, ...rel.split("/"));
  const before = snapshot(dir, exclude);
  try { writeFileSync(p, "canary\n"); } catch { return false; }
  const seen = compare(before, snapshot(dir, exclude)).some((c) => c.rel === (WIN ? rel.toLowerCase() : rel) && c.what === "added");
  rmSync(p, { force: true });
  return seen && compare(before, snapshot(dir, exclude)).length === 0;
}

export const show = (cs: Change[], n = 12) => cs.slice(0, n).map((c) => `${c.what} ${c.rel}`).join(", ") + (cs.length > n ? ` … (+${cs.length - n})` : "");
