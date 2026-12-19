// keepTree(src, dest, opts) — a bounded copy of a test's temp folder, kept for a failure (APAD_TEST_KEEP_DIR, set by
// tools/repeat-run.ts): logs and records (*.log, *.json, *.jsonl, *.txt, *.pid, url), smallest first, until `cap`
// bytes; other files are left out, and so is every program copy (a folder holding PROGRAM.files: only its personal
// folder is looked at, and there not the staged and previous program); a file over `fileCap`, a link and a file that cannot be read (Windows: still held open) are
// left out. dest/KEPT.txt lists every file left out and why. Never follows a link; never throws. `budgetRoot`: the
// folder the cap is for (one iteration's kept/): what it already holds counts against the cap, so several copies into
// it share one budget.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const KEEP_CAP = 64 * 1024 * 1024, KEEP_FILE_CAP = 8 * 1024 * 1024;
const RECORD = /(\.(log|json|jsonl|txt|pid)|^url|\/url)$/i, OWN = "PERSONAL", PROGRAMS = new Set(["staging", "previous", "node_modules", ".git"]);
/** bytes in a folder, its links not followed */
export function duOf(d: string): number { let n = 0; try { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); n += e.isDirectory() ? duOf(p) : lstatSync(p).size; } } catch {} return n; }
/** the budget of the whole APAD_TEST_KEEP_DIR: APAD_TEST_KEEP_CAP_MB (what repeat-run gives an iteration) or KEEP_CAP */
export const keepCap = () => { const v = Number(process.env.APAD_TEST_KEEP_CAP_MB); return Number.isFinite(v) && v >= 0 && process.env.APAD_TEST_KEEP_CAP_MB ? v * 1024 * 1024 : KEEP_CAP; };
export function keepTree(src: string, dest: string, opts: { cap?: number; fileCap?: number; budgetRoot?: string } = {}): { files: number; bytes: number; left: string[] } {
  const cap = Math.max(0, (opts.cap ?? keepCap()) - (opts.budgetRoot ? duOf(opts.budgetRoot) : 0)), fileCap = opts.fileCap ?? KEEP_FILE_CAP;
  const found: { rel: string; size: number }[] = [], left: string[] = [];
  let other = 0;
  const walk = (rel: string) => {
    let names: string[] = []; try { names = readdirSync(join(src, rel)); } catch (e) { left.push(`${rel || "."}/ (not listed: ${(e as any)?.code ?? e})`); return; }
    if (names.includes("PROGRAM.files")) { left.push(`${rel || "."}/ (a program copy: only its ${OWN} folder is kept)`); names = names.filter((n) => n === OWN); }
    for (const n of names) {
      if (PROGRAMS.has(n)) { left.push(`${rel ? `${rel}/` : ""}${n}/ (program files)`); continue; }
      const r = rel ? `${rel}/${n}` : n;
      try { const s = lstatSync(join(src, ...r.split("/"))); if (s.isSymbolicLink()) left.push(`${r} (a link)`); else if (s.isDirectory()) walk(r); else if (RECORD.test(r)) found.push({ rel: r, size: s.size }); else other++; }
      catch (e) { left.push(`${r} (${(e as any)?.code ?? e})`); }
    }
  };
  if (!existsSync(src)) return { files: 0, bytes: 0, left: [`${src} (gone)`] };
  walk("");
  found.sort((a, b) => a.size - b.size);
  if (other) left.push(`${other} other file(s) (no log or record)`);
  let bytes = 0, files = 0;
  for (const f of found) {
    if (f.size > fileCap) { left.push(`${f.rel} (${f.size} bytes: over the ${fileCap}-byte file cap)`); continue; }
    if (bytes + f.size > cap) { left.push(`${f.rel} (${f.size} bytes: over the ${cap}-byte cap)`); continue; }
    try { const to = join(dest, ...f.rel.split("/")); mkdirSync(dirname(to), { recursive: true }); copyFileSync(join(src, ...f.rel.split("/")), to); bytes += f.size; files++; }
    catch (e) { left.push(`${f.rel} (${(e as any)?.code ?? e})`); }
  }
  try { mkdirSync(dest, { recursive: true }); writeFileSync(join(dest, "KEPT.txt"), `kept ${files} file(s), ${bytes} bytes, of ${src}\n${left.length ? `left out:\n${left.join("\n")}\n` : "nothing left out\n"}`); } catch {}
  return { files, bytes, left };
}
/** a failed test's own folder, kept under APAD_TEST_KEEP_DIR/<name> within that folder's one budget; nothing when unset */
export function keepForFailure(src: string, name: string): void {
  const k = process.env.APAD_TEST_KEEP_DIR; if (!k) return;
  keepTree(src, join(k, name), { cap: keepCap(), budgetRoot: k });
}
