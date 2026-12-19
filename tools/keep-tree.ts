// keepTree(src, dest, opts) — a bounded copy of a test's temp folder, kept for a failure (APAD_TEST_KEEP_DIR, set by
// tools/repeat-run.ts): logs and records first (*.log, *.json, *.jsonl, *.txt, *.md), then the other files smallest
// first, until `cap` bytes; a file over `fileCap`, a link and a file that cannot be read (Windows: still held open) are
// left out. dest/KEPT.txt lists every file left out and why. Never follows a link; never throws.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const KEEP_CAP = 64 * 1024 * 1024, KEEP_FILE_CAP = 8 * 1024 * 1024;
const RECORD = /\.(log|json|jsonl|txt|md)$/i;
/** the cap a caller should use: APAD_TEST_KEEP_CAP_MB (what repeat-run has left of its total) or KEEP_CAP */
export const keepCap = () => { const v = Number(process.env.APAD_TEST_KEEP_CAP_MB); return Number.isFinite(v) && v >= 0 && process.env.APAD_TEST_KEEP_CAP_MB ? v * 1024 * 1024 : KEEP_CAP; };
export function keepTree(src: string, dest: string, opts: { cap?: number; fileCap?: number } = {}): { files: number; bytes: number; left: string[] } {
  const cap = opts.cap ?? keepCap(), fileCap = opts.fileCap ?? KEEP_FILE_CAP;
  const found: { rel: string; size: number }[] = [], left: string[] = [];
  const walk = (rel: string) => {
    let names: string[] = []; try { names = readdirSync(join(src, rel)); } catch (e) { left.push(`${rel || "."}/ (not listed: ${(e as any)?.code ?? e})`); return; }
    for (const n of names) {
      const r = rel ? `${rel}/${n}` : n;
      try { const s = lstatSync(join(src, ...r.split("/"))); if (s.isSymbolicLink()) left.push(`${r} (a link)`); else if (s.isDirectory()) walk(r); else found.push({ rel: r, size: s.size }); }
      catch (e) { left.push(`${r} (${(e as any)?.code ?? e})`); }
    }
  };
  if (!existsSync(src)) return { files: 0, bytes: 0, left: [`${src} (gone)`] };
  walk("");
  found.sort((a, b) => Number(!RECORD.test(a.rel)) - Number(!RECORD.test(b.rel)) || a.size - b.size);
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
