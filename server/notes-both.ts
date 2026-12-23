// D101 (h) A note changed on two devices: both versions are kept, by themselves. GitHub's keeps the note's name and this
// device's goes beside it, "next-steps (from Pocket).md": the other device then only receives an added file, and going on
// with its own note does not clash again. Here: the clashes git found put into the merged notes, and the second name.
// Nothing here talks to GitHub or changes a file; the caller (server/notes.ts) holds the folder's lock and makes the
// commit with both versions as its parents.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runGit, type GitCtx } from "./notegit";
import { deviceOf, type Device } from "./notes-devices";
import { plainText } from "./paths";
import { testSwitch } from "./testswitch";

/** A note changed on both sides: git's ids of the two versions ("" = not there: deleted, or a folder has the name).
 *  `folder` = on one side a folder has this name. */
export interface Clash { note: string; here: string; other: string; folder?: true }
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
const SECOND = / \(from (?:[^()]|\([^()]*\))+\)(?: \d+)?$/; // an earlier version left ( and ) in a device's name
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

/** git's own files among the notes: two of them would be no use, so they become one. */
const JOINED = /(^|\/)\.git(ignore|attributes)$/;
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
 *  one stays. A file against a folder: the file gets its device's name (`mine`, or `theirs` of that note). */
export function treeWith(m: GitCtx, M: string, tree: string, clashes: Clash[], o: { C: string; R: string; mine: string; theirs: (note: string) => string }): { tree: string; both: string[]; second: [string, string][] } | { why: string } {
  const idx = join(M, ".git", "apad-notes.index"), g = (args: string[], input?: string | Buffer) => runGit(m, M, args, { env: { GIT_INDEX_FILE: idx }, ...(input === undefined ? {} : { input }) });
  const clean = () => { for (const f of [idx, `${idx}.lock`]) rmSync(f, { force: true }); };
  clean();
  try {
    const files = filesOf(m, M, tree), rt = g(["read-tree", tree]); if (rt.code !== 0) return { why: rt.why };
    const drop: string[] = [], put: [string, string][] = [], both: string[] = [], keep = (path: string, id: string) => { put.push([path, id]); files.set(path, id); };
    for (const x of clashes) for (const f of [x.note, `${x.note}~${o.C}`, `${x.note}~${o.R}`]) if (files.delete(f)) drop.push(f);
    // first every name that stays, so that no second note takes one
    for (const x of clashes) {
      if (x.folder) continue;
      let id = x.other || x.here;
      if (x.here && x.other && JOINED.test(x.note)) {
        const [a, b] = [x.other, x.here].map((v) => g(["cat-file", "blob", v])); if (a.code !== 0 || b.code !== 0) return { why: a.code !== 0 ? a.why : b.why };
        const w = g(["hash-object", "-w", "--stdin"], joinLines(a.raw!, b.raw!)); if (w.code !== 0) return { why: w.why }; id = w.out.trim();
      }
      if (id) keep(x.note, id);
    }
    for (const x of clashes) {
      if (!x.folder && (!x.here || !x.other || x.here === x.other || JOINED.test(x.note))) continue;
      const id = x.here || x.other; if (!id) continue;
      const as = secondName(M, files, x.note, x.here ? o.mine : o.theirs(x.note), id); if (!files.has(as)) both.push(as); keep(as, id);
    }
    if (drop.length) { const r = g(["update-index", "--force-remove", "-z", "--stdin"], drop.join("\0") + "\0"); if (r.code !== 0) return { why: r.why }; }
    if (put.length) { const r = g(["update-index", "-z", "--index-info"], indexLines(put)); if (r.code !== 0) return { why: r.why }; }
    const w = g(["write-tree"]); return w.code === 0 ? { tree: w.out.trim(), both, second: put.filter(([p]) => both.includes(p)) } : { why: w.why };
  } finally { clean(); }
}
