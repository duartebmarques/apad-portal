// D101 (h) A note changed on two devices: both versions are kept, by themselves. GitHub's keeps the note's name and this
// device's goes beside it, "next-steps (from Pocket).md": the other device then only receives an added file, and going on
// with its own note does not clash again. A few kinds of note are joined into one instead (joinText): lists line by line,
// and a task to which both only added. Here: the clashes git found put into the merged notes, and the second name.
// Nothing here talks to GitHub or changes a file; the caller (server/notes.ts) holds the folder's lock and makes the
// commit with both versions as its parents.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { MAX_NOTE, runGit, type GitCtx } from "./notegit";
import { deviceOf, type Device } from "./notes-devices";
import { SECOND } from "./notes-start";
import { plainText } from "./paths";
import { testSwitch } from "./testswitch";

/** A note changed on both sides: git's ids of the two versions ("" = not there: deleted, or a folder has the name).
 *  `was` = the version both came from, as git found it ("" = none). `folder` = on one side a folder has this name. */
export interface Clash { note: string; was: string; here: string; other: string; folder?: true }
export interface Author { name: string; email: string }

/** Tests: the process ends here as if it were killed (APAD_TEST_NOTES_END_AFTER = the step just done). */
export const endAfter = (step: string) => { if (testSwitch("APAD_TEST_NOTES_END_AFTER") === step) process.kill(process.pid, "SIGKILL"); };

const at = (M: string, rel: string) => join(M, ...rel.split("/"));
const there = (p: string) => { try { return lstatSync(p); } catch { return null; } };
/** The id git gives the file's content, null = not a file that can be read. */
function idOf(M: string, rel: string, length: number): string | null {
  try { if (!lstatSync(at(M, rel)).isFile()) return null; const b = readFileSync(at(M, rel)); return createHash(length === 64 ? "sha256" : "sha1").update(`blob ${b.length}\0`).update(b).digest("hex"); } catch { return null; }
}

/** Who last changed a note in a version of the notes. */
export function lastBy(m: GitCtx, M: string, rev: string, note: string): Author {
  const ask = (...x: string[]) => runGit(m, M, ["log", "-1", "--format=%an%x00%ae", rev, ...x]).out.trim();
  const [name = "", email = ""] = (ask("--", note) || ask()).split("\0"); return { name, email };
}
export const authorName = (devices: Device[], a: Author) => deviceOf(devices, a)?.name ?? plainText(a.name);

/** The files of a tree: path → id. */
const filesOf = (m: GitCtx, M: string, tree: string) => new Map(runGit(m, M, ["ls-tree", "-r", "-z", tree]).out.split("\0").filter(Boolean).map((l): [string, string] => { const i = l.indexOf("\t"); return [l.slice(i + 1), l.slice(0, i).split(" ")[2]]; }));
/** May `id` be written as `path`: nothing has that name in any letter case, in the merged notes or in the folder, or it
 *  is there already with this very content (the same clash again, or a sync that was ended). */
function free(M: string, files: Map<string, string>, path: string, id: string): boolean {
  if (files.get(path) === id) return true;
  const low = path.toLowerCase(); for (const f of files.keys()) { const l = f.toLowerCase(); if (l === low || l.startsWith(`${low}/`)) return false; }
  return !there(at(M, path)) || idOf(M, path, id.length) === id;
}
/** The name of the second note: "next-steps (from Pocket).md", with a number if that is taken by another text. A clash on
 *  a second note is named after the first one, never "… (from Desk) (from Pocket)". */
export function secondName(M: string, files: Map<string, string>, note: string, device: string, id: string): string {
  const i = note.lastIndexOf("/") + 1, base = note.slice(i), ext = base.match(/(?!^)\.[^.\s()]{1,16}$/)?.[0] ?? "", whole = base.slice(0, base.length - ext.length), first = whole.replace(SECOND, "") || whole;
  const who = plainText(device).replace(/[<>:"/\\|?*()]/g, "-") || "another device";
  for (let n = 1; ; n++) {
    const tail = ` (from ${who})${n > 1 ? ` ${n}` : ""}${ext}`; let stem = [...first];
    while (stem.length > 1 && Buffer.byteLength(stem.join("") + tail) > 240) stem = stem.slice(0, -1); // file systems hold 255 bytes
    const name = note.slice(0, i) + stem.join("") + tail; if (free(M, files, name, id)) return name;
  }
}

/** GitHub's lines, then what of this device's it takes that a file left out by a plain line on either side stays left out,
 *  and a file both take in (`*`, then `!*.md`) stays in: the last line that fits a file decides. So a plain line of this
 *  device is added when GitHub lacks it, or has a `!` line behind it that this device does not have there; behind an added
 *  line come this device's `!` lines that GitHub has too (behind one for everything, `*`: all of them), and behind each of
 *  those the plain lines, of both, that it would overrule. */
export function joinLines(other: Uint8Array, here: Uint8Array): Buffer {
  const text = (b: Uint8Array) => Buffer.from(b).toString("latin1"), lines = (s: string) => s.replace(/^\xEF\xBB\xBF/, "").split(/\r?\n/).filter((l) => l.trim()); // byte for byte, whatever the encoding
  const o = text(other), had = lines(o), mine = lines(text(here)), add: string[] = [], takesIn = (l: string) => l.startsWith("!"), behind = (l: string) => had.slice(had.lastIndexOf(l) + 1); // all, where GitHub lacks the line
  const put = (l: string) => { if (!add.slice(add.findLastIndex(takesIn) + 1).includes(l)) add.push(l); };
  for (const [i, l] of mine.entries()) {
    const later = new Set(mine.slice(i + 1));
    if (!takesIn(l)) { if (!had.includes(l) || add.some(takesIn) || behind(l).some((x) => takesIn(x) && !later.has(x))) put(l); }
    else if (add.length && (had.includes(l) || add.some((x) => /^\/?\*+(\/\*+)?$/.test(x)))) { add.push(l); for (const x of behind(l)) if (!takesIn(x) && !later.has(x)) put(x); }
  }
  return Buffer.from(o + (add.length && o && !o.endsWith("\n") ? "\n" : "") + add.map((l) => `${l}\n`).join(""), "latin1");
}

/** The notes that become one: git's own files (two of them would be no use), the lists, and the tasks. */
export type Kind = "git" | "list" | "task";
const INDEX = "memory/MEMORY.md", MEMORY = /^memory\/[^/]+\.md$/;
export const kindOf = (note: string): Kind | null => /(^|\/)\.git(ignore|attributes)$/.test(note) ? "git" : note === INDEX || note === "work/ideas/BACKLOG.md" ? "list" : /^work\/tasks\/[^/]+\.md$/.test(note) ? "task" : null;

/** `key`: the line with the lines it belongs to (the item above it that is indented less), so that the same words under two
 *  items are two lines; `head`: the heading it stands under. */
interface Line { t: string; key: string; head: string }
interface Text { lines: Line[]; bom: boolean; crlf: boolean | null; /** the last line is ended */ ended: boolean }
const HEADING = /^#{1,6}\s/, ITEM = /^([-*+]|\d+[.)])\s/, FIELD = /^(?:[-*]\s+)?\*{0,2}(Goal|Owner|State|Needs you|Part of|Step)\*{0,2}:/i;
/** opens or closes something that holds other lines: a second one in between would turn it inside out */
const block = (t: string) => { const open = t.indexOf("<!--"), shut = t.indexOf("-->"); return /^\s*(```|~~~)/.test(t) || t.lastIndexOf("<!--") > t.lastIndexOf("-->") || (shut >= 0 && (open < 0 || shut < open)); };
/** What git writes where it could not join the versions both sides came from. */
const marked = (ls: Line[]) => [/^<{7,} /, /^>{7,} /].every((m) => ls.some((l) => m.test(l.t)));
function keyed(ts: string[]): Line[] {
  let above: { by: number; key: string }[] = [], head = "", item = false; // item: the line before belongs to an item that begins at the margin
  return ts.map((t) => {
    if (!t.trim()) { item = false; return { t, key: "", head }; }
    const by = t.match(/^\s*/)![0].replace(/\t/g, "    ").length;
    if (!by && item && !ITEM.test(t) && !HEADING.test(t)) return { t, key: `${above[0].key}\n${t}`, head }; // an item that goes on without an indent
    above = above.filter((a) => a.by < by); const key = above.length && above.length < 20 ? `${above.at(-1)!.key}\n${t}` : t; above.push({ by, key });
    if (!by) { item = ITEM.test(t); if (HEADING.test(t)) head = t; }
    return { t, key, head };
  });
}
/** null = no text */
function textOf(b: Uint8Array): Text | null {
  let s; try { s = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b); } catch { return null; }
  if (s.includes("\0")) return null; const bom = s.startsWith("\ufeff"); if (bom) s = s.slice(1);
  const ts = s.split("\n"), ended = ts.at(-1) === "", first = ts[0]; if (ended) ts.pop();
  return { lines: keyed(ts.map((t) => t.replace(/\r$/, ""))), bom, crlf: s.includes("\n") ? first.endsWith("\r") : null, ended };
}
const CELLS_MAX = 4_000_000; // lines × lines, after what is the same at both ends
/** For each line of `a` the line of `b` it is, -1 = not there: the most lines in the same order, an empty one counting less. null = too long to tell. */
function align(a: string[], b: string[]): Int32Array | null {
  const at = new Int32Array(a.length).fill(-1); let s = 0, x = a.length, y = b.length;
  while (s < x && s < y && a[s] === b[s]) at[s] = s++;
  while (x > s && y > s && a[x - 1] === b[y - 1]) at[--x] = --y;
  const w = y - s + 1; if ((x - s) * w > CELLS_MAX) return null;
  const best = new Uint32Array((x - s + 1) * w), of = (i: number, j: number) => (i - s) * w + j - s;
  for (let i = x - 1; i >= s; i--) for (let j = y - 1; j >= s; j--) best[of(i, j)] = Math.max(best[of(i + 1, j)], best[of(i, j + 1)], a[i] === b[j] ? best[of(i + 1, j + 1)] + (a[i] ? 4 : 1) : 0);
  for (let i = s, j = s; i < x && j < y; ) { if (a[i] === b[j] && best[of(i, j)] === best[of(i + 1, j + 1)] + (a[i] ? 4 : 1)) at[i++] = j++; else if (best[of(i + 1, j)] >= best[of(i, j + 1)]) i++; else j++; }
  return at;
}
/** The lines of `side` that are not in `base`, by the base line they stand before. */
function addedIn(side: Line[], at: Int32Array): Line[][] {
  const gaps: Line[][] = Array.from({ length: at.length + 1 }, () => []), of = new Map<number, number>(); at.forEach((j, i) => { if (j >= 0) of.set(j, i); });
  let gap = 0; for (const [j, l] of side.entries()) { const i = of.get(j); if (i === undefined) gaps[gap].push(l); else gap = i + 1; } return gaps;
}
/** Without the lines that go, and without the empty lines before one that goes. */
function without(run: Line[], goes: (l: Line) => boolean): Line[] {
  const out: Line[] = []; let gone = false;
  for (const l of run) if (l.key && goes(l)) { gone = true; while (out.length && !out.at(-1)!.key) out.pop(); } else out.push(l);
  return gone && !out.some((l) => l.key) ? [] : out;
}
/** What goes on the item before the gap, what stands under the same heading, and what begins with a heading of its own (told before any line goes: the other side may have that heading too). */
function parts(run: Line[]): [Line[], Line[], Line[]] {
  let i = 0, h = run.findIndex((l) => HEADING.test(l.t)); if (h < 0) h = run.length; else while (h > 0 && !run[h - 1].key) h--;
  while (i < h && run[i].key.includes("\n")) i++; return [run.slice(0, i), run.slice(i, h), run.slice(h)];
}
/** One text out of a note's two versions, or null = keep both files. `ancestor`: the version both came from, null = there is none.
 *  "list": a line removed on one side goes, lines added or changed on either side stay, the same one once; without an ancestor
 *  all lines of both; an item counts with the one it is indented under, so one whose upper item changed is a new line. "task": only where both did nothing but add lines, and in the same place only in its log. GitHub's lines come first. In doubt
 *  null: what is no text, a line that would end up under another item or heading, one that would be missing. */
export function joinText(kind: Kind, ancestor: Uint8Array | null, github: Uint8Array, here: Uint8Array): Buffer | null {
  if (kind === "git") return joinLines(github, here);
  const r = joined(kind, ancestor, github, here); return r && joined(kind, ancestor, here, github) ? r : null; // which device was first never decides whether
}
function joined(kind: Kind, ancestor: Uint8Array | null, github: Uint8Array, here: Uint8Array): Buffer | null {
  const g = textOf(github), h = textOf(here); let was = ancestor && textOf(ancestor); if (was && marked(was.lines)) was = null;
  if (!g || !h || (!was && kind === "task")) return null;
  const keys = (ls: Line[]) => ls.map((l) => l.key); let base = was?.lines;
  if (!base) { const same = align(keys(g.lines), keys(h.lines)); if (!same) return null; base = g.lines.filter((_, i) => same[i] >= 0); }
  const inG = align(keys(base), keys(g.lines)), inH = align(keys(base), keys(h.lines)); if (!inG || !inH) return null;
  const [G, H, W] = [g.lines, h.lines, base].map((ls) => new Set(keys(ls).filter(Boolean))), gapsG = addedIn(g.lines, inG), gapsH = addedIn(h.lines, inH), newG = gapsG.flat(), newH = gapsH.flat();
  if ([...newG, ...newH].some((l) => block(l.t))) return null;
  if (kind === "task") {
    if (inG.includes(-1) || inH.includes(-1)) return null;
    let log = false; for (let i = 0; i <= base.length; i++) { if (!log && gapsG[i].length && gapsH[i].length) return null; const t = base[i]?.t ?? ""; if (/^(#{1,6}\s+|[-*]\s+)?\*{0,2}Log\b/i.test(t)) log = true; else if (HEADING.test(t)) log = false; }
    const field = (l: Line) => FIELD.exec(l.t)?.[1].toLowerCase(); for (const l of newG) if (field(l) && newH.some((x) => field(x) === field(l) && x.t !== l.t)) return null; // which of the two holds?
  }
  const end = (g.crlf ?? h.crlf) ? "\r\n" : "\n", text = (ls: Line[]) => Buffer.from((g.bom ? "\ufeff" : "") + ls.map((l) => l.t).join(end) + (ls.length && (g.ended || h.ended) ? end : ""));
  const must = new Set([...[...G].filter((k) => H.has(k) || !W.has(k)), ...[...H].filter((k) => !W.has(k))]); // what has to be there, and nothing else
  for (const [ls, has] of [[g.lines, G], [h.lines, H]] as const) if (has.size === must.size && [...must].every((k) => has.has(k))) return text(ls); // one of them is it already: a sync that was ended had written it
  const twice = new Map<string, number>(); for (const l of newG) twice.set(l.key, (twice.get(l.key) ?? 0) + 1);
  const goesG = (l: Line) => W.has(l.key) && !H.has(l.key), goesH = (l: Line) => { if (W.has(l.key) && !G.has(l.key)) return true; const n = twice.get(l.key) ?? 0; if (n) twice.set(l.key, n - 1); return n > 0; }; // moved here and removed there; the same line from both
  const out: { l: Line; mine: boolean; added: boolean }[] = [], put = (ls: Line[], mine: boolean, added = true) => { for (const l of ls) if (l.key || !out.length || out.at(-1)!.l.key || out.at(-1)!.mine === mine) out.push({ l, mine, added }); };
  for (let i = 0; i <= base.length; i++) {
    const [a, b] = ([[gapsG[i], goesG], [gapsH[i], goesH]] as const).map(([run, goes]) => parts(run).map((p) => without(p, goes))); for (const n of [0, 1, 2]) { put(a[n], false); put(b[n], true); }
    if (i < base.length && inG[i] >= 0 && inH[i] >= 0) put([g.lines[inG[i]]], false, false);
  }
  // each line where it belongs, and none missing: else the two files tell more than this text
  const made = keyed(out.map((o) => o.l.t)), has = new Set(keys(made)), heads = new Set(made.map((l) => l.head));
  if (out.some((o, i) => o.added && o.l.key && (made[i].key !== o.l.key || (made[i].head !== o.l.head && heads.has(o.l.head) && o.l.head)))) return null;
  return [...must].some((k) => !has.has(k)) ? null : text(out.map((o) => o.l));
}
/** The index of Claude's memory with a line for the second version of one of its files, which no session would read
 *  otherwise: behind the line of the first one. null = it has one, or the index is no text. */
export function withSecond(index: Uint8Array, first: string, second: string): Buffer | null {
  const x = textOf(index); if (!x || x.lines.some((l) => l.t.includes(second))) return null;
  const ts = x.lines.map((l) => l.t), i = ts.findIndex((t) => t.includes(`(${first})`) || t.includes(`(<${first}>)`)), end = x.crlf ? "\r\n" : "\n", name = second.replace(/\.md$/, "").replace(/[[\]\\]/g, "\\$&");
  ts.splice(i < 0 ? ts.length : i + 1, 0, `- [${name}](<${second}>) — second version, join it into the first (${first}), then delete it and this line`);
  return Buffer.from((x.bom ? "\ufeff" : "") + ts.join(end) + end);
}

/** Files as `git update-index --index-info -z` takes them. */
export const indexLines = (of: [string, string][]) => of.map(([p, id]) => `100644 ${id}\t${p}\0`).join("");

/** The files of `rev` with these set to other versions ("" = not there), as a tree. */
export function treeFrom(m: GitCtx, M: string, rev: string, of: [string, string][]): { tree: string } | { why: string } {
  const idx = join(M, ".git", "apad-notes.index"), clean = () => { for (const f of [idx, `${idx}.lock`]) rmSync(f, { force: true }); }; clean();
  try {
    let r = { code: 0, out: "", why: "" };
    for (const [args, input] of [[["read-tree", rev]], [["update-index", "-z", "--index-info"], [...of.filter(([, id]) => !id).map(([p]) => `0 ${"0".repeat(rev.length)}\t${p}\0`), indexLines(of.filter(([, id]) => id))].join("")], [["write-tree"]]] as [string[], string?][]) { r = runGit(m, M, args, { env: { GIT_INDEX_FILE: idx }, ...(input === undefined ? {} : { input }) }); if (r.code !== 0) return { why: r.why }; }
    return { tree: r.out.trim() };
  } finally { clean(); }
}

/** The merged notes (`tree`, as git left them, with the notes it could not merge) with every clash settled. `both` = the
 *  second notes made, `second` = their paths and git's ids. One side deleted the note: the changed
 *  one stays. A file against a folder: the file gets its device's name (`mine`, or `theirs` of that note). `out`: this device leaves
 *  the file out, so nothing is written into it here. */
export function treeWith(m: GitCtx, M: string, tree: string, clashes: Clash[], o: { C: string; R: string; mine: string; theirs: (note: string) => string; out: (note: string) => boolean }): { tree: string; both: string[]; second: [string, string][] } | { why: string } {
  const idx = join(M, ".git", "apad-notes.index"), g = (args: string[], input?: string | Buffer) => runGit(m, M, args, { env: { GIT_INDEX_FILE: idx }, ...(input === undefined ? {} : { input }) });
  const clean = () => { for (const f of [idx, `${idx}.lock`]) rmSync(f, { force: true }); };
  clean();
  try {
    const files = filesOf(m, M, tree), rt = g(["read-tree", tree]); if (rt.code !== 0) return { why: rt.why };
    const text = (id: string) => { const r = g(["cat-file", "blob", id]); if (r.code !== 0) throw new Error(r.why); return r.raw!; }, write = (b: Buffer) => { const r = g(["hash-object", "-w", "--stdin"], b); if (r.code !== 0) throw new Error(r.why); return r.out.trim(); };
    const one = new Set<Clash>(), drop: string[] = [], put: [string, string][] = [], both: string[] = [], keep = (path: string, id: string) => { put.push([path, id]); files.set(path, id); };
    for (const x of clashes) for (const f of [x.note, `${x.note}~${o.C}`, `${x.note}~${o.R}`]) if (files.delete(f)) drop.push(f);
    // first every name that stays, so that no second note takes one
    for (const x of clashes) {
      if (x.folder) continue;
      let id = x.other || x.here;
      const was = x.was ? g(["cat-file", "blob", x.was]) : null, kind = x.here && x.other && x.here !== x.other ? kindOf(x.note) : null, t = kind && joinText(kind, was?.code === 0 ? was.raw! : null, text(x.other), text(x.here));
      if (t && (kind === "git" || t.length <= MAX_NOTE)) { id = write(t); one.add(x); }
      if (id) keep(x.note, id);
    }
    for (const x of clashes) {
      if (!x.folder && (!x.here || !x.other || x.here === x.other || one.has(x))) continue;
      const id = x.here || x.other; if (!id) continue;
      const as = secondName(M, files, x.note, x.here ? o.mine : o.theirs(x.note), id); if (!files.has(as)) both.push(as); keep(as, id);
      const index = files.get(INDEX); if (x.folder || !index || !MEMORY.test(x.note) || o.out(INDEX)) continue;
      const t = withSecond(text(index), x.note.slice(7), as.slice(7)); if (t && t.length <= MAX_NOTE) keep(INDEX, write(t));
    }
    if (drop.length) { const r = g(["update-index", "--force-remove", "-z", "--stdin"], drop.join("\0") + "\0"); if (r.code !== 0) return { why: r.why }; }
    if (put.length) { const r = g(["update-index", "-z", "--index-info"], indexLines(put)); if (r.code !== 0) return { why: r.why }; }
    const w = g(["write-tree"]); return w.code === 0 ? { tree: w.out.trim(), both, second: put.filter(([p]) => both.includes(p)) } : { why: w.why };
  } catch (e) { return { why: (e as Error).message }; } finally { clean(); }
}
