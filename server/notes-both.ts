// D101 (h) A note changed on two devices: both versions are kept, by themselves. GitHub's keeps the note's name and this
// device's goes beside it, "next-steps (from Pocket).md": the other device then only receives an added file, and going on
// with its own note does not clash again. Lists and tasks are joined into one instead where that is plain
// (joinText). Here: the clashes git found put into the merged notes, and the second name.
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

/** The notes that become one: git's own files (two of them would be no use), and the lists and tasks, by their lines. */
export type Kind = "git" | "lines" | "task" | "index";
const INDEX = "memory/MEMORY.md", MEMORY = /^memory\/[^/]+\.md$/;
export const kindOf = (note: string): Kind | null => /(^|\/)\.git(ignore|attributes)$/.test(note) ? "git" : note === INDEX ? "index" : note === "work/ideas/BACKLOG.md" ? "lines" : /^work\/tasks\/[^/]+\.md$/.test(note) ? "task" : null;

/** `key`: a number for the line's words under its item and its heading, a tick aside: the same words under two headings are
 *  two lines, a ticked line is the line it was. `gap`: the empty lines before it. `list`: a list line, or one that belongs to it. */
interface Line { t: string; key: number; /** the key of the line it stands under: an item, else its heading (0 = none) */ over: number; gap: number; head: boolean; /** a field of a task */ field: boolean; list: boolean }
interface Text { s: string; lines: Line[]; /** empty lines at the end */ tail: number; bom: boolean; crlf: boolean | null; /** the last line is ended */ ended: boolean; /** it is a task */ task: boolean }
const LINES_MAX = 20_000; // of one version, as MAX_NOTE is for its bytes; all work here grows with the texts, not with lines × lines
/** what other lines stand under: a heading, or at the margin a word with a colon ("Log:", "State: open") */
const HEAD = /^( {0,3}#{1,6}(\s|$)|\*{0,2}[A-Z][\w ,'-]{0,40}\*{0,2}:)/, ITEM = /^\s*([-*+]|\d+[.)])\s/;
/** What a task says of itself in one line. Such a line is known by its name: with another text it is the line it was. Two sides seldom change the same
 *  one, and a step that ends writes `State` or `Left` while another device writes into the log. */
const FIELD = /^(State|Step|Left|Needs you|Waits for|Owner):/;
const unticked = (t: string) => t.replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\]/, "$1[ ]");
/** changes what the lines around it are: opens or closes a code block or a comment, underlines a heading, or is git's mark */
const block = (t: string) => { const open = t.indexOf("<!--"), shut = t.indexOf("-->"); return /^\s*(```|~~~|(=+|-+)\s*$|(<{7}|>{7}|\|{7})( |$))/.test(t) || t.lastIndexOf("<!--") > t.lastIndexOf("-->") || (shut >= 0 && (open < 0 || shut < open)); };
/** `ids`: the numbers given so far, the same for all texts that are compared. */
function textOf(s: string, ids: Map<string, number>, task: boolean): Text {
  const bom = s.startsWith("\ufeff"), ts = (bom ? s.slice(1) : s).split("\n"), ended = ts.at(-1) === "", crlf = ts.length > 1 ? ts[0].endsWith("\r") : null, lines: Line[] = []; if (ended) ts.pop();
  let under: { by: number; key: number; list: boolean }[] = [], head = 0, gap = 0;
  for (const line of ts) {
    const t = line.replace(/\r$/, ""); if (!t.trim()) { gap++; continue; }
    const isHead = HEAD.test(t), field = task ? t.match(FIELD)?.[0] : undefined, by = t.match(/^\s*/)![0].replace(/\t/g, "    ").length, goesOn = !by && !gap && !isHead && !ITEM.test(t) && under[0]?.list; // an item that goes on without an indent
    if (isHead) under = []; else if (!goesOn) while (under.length && under.at(-1)!.by >= by) under.pop();
    const over = isHead ? undefined : goesOn ? under[0] : under.at(-1), at = isHead ? 0 : over?.key ?? head, name = `${at}\n${field ?? unticked(t)}`, key = ids.get(name) ?? ids.size + 1, list = !isHead && (ITEM.test(t) || !!over?.list); ids.set(name, key);
    if (isHead) head = key; else if (!goesOn) under.push({ by, key, list });
    lines.push({ t, key, over: at, gap, head: isHead, field: !!field, list }); gap = 0;
  }
  return { s, lines, tail: gap, bom, crlf, ended, task };
}
/** null = no text, or too much of it to compare: told before any of it is taken apart */
function read(b: Uint8Array, ids: Map<string, number>, task = false): Text | null {
  if (b.length > MAX_NOTE || b.includes(0)) return null; let n = 0; for (const c of b) if (c === 10 && ++n > LINES_MAX) return null;
  try { return textOf(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b), ids, task); } catch { return null; }
}
const counted = (ls: Line[]) => { const n = new Map<number, number>(); for (const l of ls) n.set(l.key, (n.get(l.key) ?? 0) + 1); return n; };
/** Where the lines `kept` stand in `side`; null = not all of them in this order, or at more than one place. */
function placed(kept: Line[], side: Line[]): number[] | null {
  const at: number[] = []; let j = 0; for (const l of kept) { while (j < side.length && side[j].key !== l.key) j++; if (j === side.length) return null; at.push(j++); }
  j = side.length - 1; for (let i = kept.length - 1; i >= 0; i--) { while (side[j].key !== kept[i].key) j--; if (at[i] !== j--) return null; }
  return at;
}
/** A log's new entries, each with the lines that belong to it; null = not every one begins with its day. */
function dated(ls: Line[]): { day: string; ls: Line[] }[] | null {
  const out: { day: string; ls: Line[] }[] = [];
  for (const l of ls) { const day = /^[-*+]\s+(?:\[[ xX]\]\s+)?\**(\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d)?)/.exec(l.t)?.[1]; if (day) out.push({ day, ls: [l] }); else if (out.length && /^\s/.test(l.t)) out.at(-1)!.ls.push(l); else return null; }
  return out;
}
/** The lines two sides added at one place: once where one side has all of the other's, null where they share only some.
 *  Else a log's entries by their day, all others one behind the other by their text, never by who was first: every device makes the same of them. */
function added(a: Line[], b: Line[]): Line[] | null {
  const holds = (x: Line[], y: Line[]) => { let i = 0; for (const l of x) if (i < y.length && y[i].t === l.t && y[i].key === l.key) i++; return i === y.length; };
  if (a.length === b.length && holds(a, b)) return a.map((l, i) => ({ ...l, gap: Math.max(l.gap, b[i].gap) }));
  if (holds(a, b)) return a; if (holds(b, a)) return b;
  const has = new Set(a.map((l) => l.key)), text = (ls: Line[]) => ls.map((l) => l.t).join("\n"); if (b.some((l) => has.has(l.key))) return null;
  const goesOn = (ls: Line[]) => !!ls.length && ls[0].list && !ls[0].gap && !ITEM.test(ls[0].t); if (goesOn(a) || goesOn(b)) return goesOn(a) && goesOn(b) ? null : goesOn(a) ? [...a, ...b] : [...b, ...a]; // the rest of the item above comes before anything new
  const x = dated(a), y = dated(b); if (!x || !y) return text(a) < text(b) ? [...a, ...b] : [...b, ...a];
  const out: Line[] = []; while (x.length && y.length) out.push(...(`${x[0].day}\n${text(x[0].ls)}` < `${y[0].day}\n${text(y[0].ls)}` ? x : y).shift()!.ls); for (const e of [...x, ...y]) out.push(...e.ls); return out;
}
/** What one side changed, else what the other has; `both`: when each changed it in its own way. */
const either = <T>(from: T, a: T, b: T, both: T): T => a === b ? a : a === from ? b : b === from ? a : both;
/** What stands under a field, up to the next heading. */
const under = (x: Text, field: number) => { const i = x.lines.findIndex((l) => l.key === field) + 1, n = x.lines.slice(i).findIndex((l) => l.head); return x.lines.slice(i, n < 0 ? undefined : i + n).map((l) => l.t).join("\n"); };
function joined(ids: Map<string, number>, was: Text, a: Text, b: Text): Text | null {
  const [inWas, inA, inB] = [was, a, b].map((x) => counted(x.lines)), everywhere = (k: number) => inWas.has(k) && inA.has(k) && inB.has(k); // a task's field may come or go, like a list line
  const heads = [was, a, b].map((x) => x.lines.filter((l) => l.head && (!l.field || everywhere(l.key))).map((l) => l.key)); if (new Set(heads[0]).size !== heads[0].length || heads.some((h) => h.join() !== heads[0].join())) return null;
  if ([was, a, b].some((x) => { const f = x.lines.filter((l) => l.field); return new Set(f.map((l) => l.key)).size !== f.length; })) return null; // which of the two is it?
  const goes = (k: number) => inWas.has(k) && !(inA.has(k) && inB.has(k)), gone = new Set<string>();
  for (const [side, n, other] of [[a, inA, b], [b, inB, a]] as const) {
    const there = new Map(other.lines.map((l) => [l.key, l.t]));
    for (const l of was.lines) {
      const now = n.get(l.key) ?? 0; if (now >= inWas.get(l.key)!) continue;
      if (now || inWas.get(l.key)! > 1 || !(l.list || l.field) || block(l.t) || (there.get(l.key) ?? l.t) !== l.t) return null; // one of several equal lines, no list line, or ticked by the other side
      gone.add(unticked(l.t).trim());
    }
    if (side.lines.some((l) => n.get(l.key)! > (inWas.get(l.key) ?? 0) && block(l.t))) return null;
  }
  for (const [x, n] of [[a, inA], [b, inB]] as const) if (x.lines.some((l) => n.get(l.key)! > (inWas.get(l.key) ?? 0) && gone.has(unticked(l.t).trim()))) return null; // moved
  const kept = was.lines.filter((l) => !goes(l.key)), [atWas, atA, atB] = [was, a, b].map((x) => placed(kept, x.lines)); if (!atWas || !atA || !atB) return null;
  const out: Line[] = [];
  for (let i = 0; i <= kept.length; i++) {
    const [w, x, y] = ([[was, atWas], [a, atA], [b, atB]] as const).map(([s, at]) => s.lines.slice(i ? at[i - 1] + 1 : 0, at[i] ?? s.lines.length)), [newA, newB] = [x, y].map((ls) => ls.filter((l) => !goes(l.key))), run = added(newA, newB);
    if (!run || (run.length > Math.max(newA.length, newB.length) && w.some((l) => !inA.has(l.key) && !inB.has(l.key)))) return null; // the second: one line changed by both
    for (const l of run) out.push(l); if (i === kept.length) break;
    const l = kept[i], la = a.lines[atA[i]], lb = b.lines[atB[i]], t = either(l.t, la.t, lb.t, ""); if (!t || (la.t !== lb.t && Math.max(inA.get(l.key)!, inB.get(l.key)!) > 1)) return null; // the second: which of the equal lines was ticked?
    if (l.field && la.t !== lb.t && under(la.t === l.t ? a : b, l.key) !== under(was, l.key)) return null; // one wrote it anew, the other changed what stands under it
    out.push({ ...l, t, gap: either(l.gap, la.gap, lb.gap, Math.max(la.gap, lb.gap)) });
  }
  // each line as often as it has to be there, and in the finished text under the item and heading it had
  const n = counted(out); for (const k of new Set([...inWas.keys(), ...inA.keys(), ...inB.keys()])) if ((n.get(k) ?? 0) !== (goes(k) ? 0 : Math.max(inA.get(k) ?? 0, inB.get(k) ?? 0))) return null;
  const crlf = either(was.crlf, a.crlf ?? b.crlf, b.crlf ?? a.crlf, false), end = crlf ? "\r\n" : "\n", ts: string[] = [], empty = (n: number) => { while (n--) ts.push(""); };
  for (const l of out) { empty(l.gap); ts.push(l.t); } empty(either(was.tail, a.tail, b.tail, Math.max(a.tail, b.tail)));
  const r = textOf((either(was.bom, a.bom, b.bom, false) ? "\ufeff" : "") + ts.join(end) + (ts.length && (a.ended || b.ended) ? end : ""), ids, was.task);
  return r.lines.length === out.length && r.lines.every((l, i) => l.key === out[i].key) ? r : null;
}
/** Two indexes with nothing in common to compare them by, as when each device began its own: each line of both once, under its heading and its item. Only where both have
 *  the same headings in the same order, each once (or none), and under them nothing but list items and what belongs to these, no line twice. The one that comes first by its
 *  text gives the order, so every device makes the same of them; one that has all of the other is the answer as it is, so joining again changes nothing. */
function united(ids: Map<string, number>, a: Text, b: Text): Buffer | null {
  const [x, y] = Buffer.compare(Buffer.from(a.s), Buffer.from(b.s)) <= 0 ? [a, b] : [b, a], [inX, inY] = [x, y].map((o) => new Map(o.lines.map((l) => [l.key, l]))), heads = (o: Text) => o.lines.filter((l) => l.head).map((l) => l.key).join();
  if (heads(x) !== heads(y) || inX.size !== x.lines.length || inY.size !== y.lines.length || [...x.lines, ...y.lines].some((l) => !l.head && (block(l.t) || !(ITEM.test(l.t) || (l.list && /^\s/.test(l.t))))) || x.lines.some((l) => (inY.get(l.key) ?? l).t !== l.t)) return null; // the last: ticked on one side
  const more = y.lines.filter((l) => !inX.has(l.key)); if (!more.length) return Buffer.from(x.s); if (x.lines.every((l) => inY.has(l.key))) return Buffer.from(y.s);
  const under = new Map<number, Line[]>(), put = (l: Line) => { const at = under.get(l.over); if (at) at.push(l); else under.set(l.over, [l]); }; for (const l of x.lines) if (!l.head) put(l);
  for (const l of more) { if (!ITEM.test(l.t) && inX.has(l.over) && under.has(l.over)) return null; put(l); } // the rest of an item's text behind what stands under it already
  const out: Line[] = [], all = (key: number) => { for (const l of under.get(key) ?? []) { out.push(l); all(l.key); } }; all(0); for (const h of x.lines) if (h.head) { out.push({ ...h, gap: Math.max(h.gap, inY.get(h.key)!.gap) }); all(h.key); }
  const ts = out.flatMap((l, i) => [...Array(inX.has(l.key) || !ITEM.test(l.t) || out[i - 1]?.head ? l.gap : 0).fill(""), l.t]), r = textOf(ts.join("\n"), ids, false);
  if (r.lines.length !== out.length || r.lines.some((l, i) => l.key !== out[i].key)) return null; // a line would stand under another item
  const end = x.crlf && y.crlf ? "\r\n" : "\n"; return Buffer.from(ts.join(end) + end);
}
/** One text out of a note's two versions, or null = keep both files. `ancestor`: the version both came from, null = there is none.
 *  "index": as "lines", and where there is no ancestor, united. "lines": only what is plain: under the headings all three have, each side added lines, or ticked or removed a list line the
 *  other left alone. "task": as "lines", and a field (`State: open`) that only one side wrote anew, added or took out is as that side has it. A move, another order, a line both changed, equal lines whose place is not clear: null. The same bytes
 *  whichever version is GitHub's, and the same again when joined with either of the two once more, as after a sync that was ended. */
export function joinText(kind: Kind, ancestor: Uint8Array | null, github: Uint8Array, here: Uint8Array): Buffer | null {
  if (kind === "git") return joinLines(github, here);
  if (kind === "index" && !ancestor) { const ids = new Map<string, number>(), g = read(github, ids), h = g && read(here, ids); return g && h ? united(ids, g, h) : null; }
  const ids = new Map<string, number>(), task = kind === "task", was = ancestor && read(ancestor, ids, task), g = was && read(github, ids, task), h = g && read(here, ids, task); if (!was || !g || !h) return null;
  if (g.s === h.s) return Buffer.from(g.s);
  const r = joined(ids, was, g, h); return r && ([[h, g], [r, g], [r, h]] as const).every(([a, b]) => joined(ids, was, a, b)?.s === r.s) ? Buffer.from(r.s) : null;
}
/** The index of Claude's memory with a line for the second version of one of its files, which no session would read
 *  otherwise: behind the line of the first one. null = it has one, or the index is no text or too long. */
export function withSecond(index: Uint8Array, first: string, second: string): Buffer | null {
  const x = read(index, new Map()); if (!x || x.s.includes(second)) return null;
  const end = x.crlf ? "\r\n" : "\n", ts = x.s.split(/\r?\n/), i = ts.findIndex((t) => t.includes(`(${first})`) || t.includes(`(<${first}>)`)), name = second.replace(/\.md$/, "").replace(/[[\]\\]/g, "\\$&"); if (x.ended) ts.pop();
  ts.splice(i < 0 ? ts.length : i + 1, 0, `- [${name}](<${second}>) — second version, join it into the first (${first}), then delete it and this line`);
  return Buffer.from(ts.join(end) + end);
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
