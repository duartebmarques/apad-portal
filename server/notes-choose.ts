// D101 (h) Two versions of one note, and the user's choice between them: what can be kept, the name of a second note,
// the merged notes with every choice in them, both versions as the page shows them, and a new choice after an undo.
// The versions are git's ids of their contents ("" = not there, deleted), so a choice counts only for exactly what was
// shown. Nothing here talks to GitHub; the callers (server/notes.ts) hold the folder's lock.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runGit, type GitCtx } from "./notegit";
import { deviceOf, type Device } from "./notes-devices";
import { replaceFile } from "./os";
import { plainText } from "./paths";
import { testSwitch } from "./testswitch";

/** A note changed on both sides: the two versions and the one both came from, as git's ids ("" = not there, deleted).
 *  `folder` = on one side a folder has this name: only both can be kept. */
export interface Choice { note: string; here: string; other: string; base: string; folder?: true }
export type Keep = "here" | "other" | "both";
export interface Author { name: string; email: string; /** ISO; "" = not known */ time: string }
/** A choice as made: `as` = the second note's name if both are kept, `time` = when the version here was written, `from` =
 *  who recorded the other one. */
export interface Chosen extends Choice { keep: Keep; as: string; time: string; from: Author }
export const sameVersions = (a: Pick<Choice, "note" | "here" | "other">, b: Pick<Choice, "note" | "here" | "other">) => a.note === b.note && a.here === b.here && a.other === b.other;
/** Both only for a file against a folder; never both when one side deleted the note. */
export const canKeep = (x: Choice, k: Keep) => (x.folder ? k === "both" : k !== "both" || (!!x.here && !!x.other));
/** What a choice leaves in the folder: file → its content's id, "" = no such file. */
export const leaves = (x: Choice, keep: Keep, as: string): Record<string, string> => (keep === "both" ? { [x.note]: x.here, [as]: x.other } : { [x.note]: keep === "here" ? x.here : x.other });

/** Tests: the process ends here as if it were killed (APAD_TEST_NOTES_END_AFTER = the step just done). */
export const endAfter = (step: string) => { if (testSwitch("APAD_TEST_NOTES_END_AFTER") === step) process.kill(process.pid, "SIGKILL"); };

const at = (M: string, rel: string) => join(M, ...rel.split("/"));
const there = (p: string) => { try { return lstatSync(p); } catch { return null; } };
/** The id git gives the file's content, "" = there is none, null = something else than a file has the name. */
export function idOf(M: string, rel: string, length = 40): string | null {
  const s = there(at(M, rel)); if (!s) return ""; if (!s.isFile()) return null;
  try { const b = readFileSync(at(M, rel)); return createHash(length === 64 ? "sha256" : "sha1").update(`blob ${b.length}\0`).update(b).digest("hex"); } catch { return null; }
}
/** Is the folder still as a choice left it? */
export const stillLeft = (M: string, left: Record<string, string>) => { const n = Object.values(left).find(Boolean)?.length; return Object.entries(left).every(([f, id]) => idOf(M, f, n) === id); };

/** Who last changed a note in a version of the notes, and when. */
export function lastBy(m: GitCtx, M: string, rev: string, note: string): Author {
  const ask = (...x: string[]) => runGit(m, M, ["log", "-1", "--format=%an%x00%ae%x00%cI", rev, ...x]).out.trim();
  const [name = "", email = "", time = ""] = (ask("--", note) || ask()).split("\0"), t = Date.parse(time);
  return { name, email, time: t ? new Date(t).toISOString() : "" };
}
export const authorName = (devices: Device[], a: Author) => deviceOf(devices, a)?.name ?? plainText(a.name);

/** The files of a tree: path → id. */
export const filesOf = (m: GitCtx, M: string, tree: string) => new Map(runGit(m, M, ["ls-tree", "-r", "-z", tree]).out.split("\0").filter(Boolean).map((l): [string, string] => { const i = l.indexOf("\t"); return [l.slice(i + 1), l.slice(0, i).split(" ")[2]]; }));
/** May `id` be written as `path`: nothing has that name in any letter case, in the merged notes or in the folder, or it
 *  is there already with this very content (left by a sync that was ended). */
function free(M: string, files: Map<string, string>, path: string, id: string): boolean {
  if (files.get(path) === id) return true;
  const low = path.toLowerCase(); for (const f of files.keys()) { const l = f.toLowerCase(); if (l === low || l.startsWith(`${low}/`)) return false; }
  return !there(at(M, path)) || idOf(M, path, id.length) === id;
}
/** The name of the second note: "next-steps (from Pocket).md", with a number if that is taken. */
export function secondName(M: string, files: Map<string, string>, note: string, device: string, id: string): string {
  const i = note.lastIndexOf("/") + 1, base = note.slice(i), d = base.lastIndexOf("."), ext = d > 0 ? base.slice(d) : "", who = plainText(device).replace(/[<>:"/\\|?*]/g, "-") || "another device";
  for (let n = 1; ; n++) {
    const tail = ` (from ${who})${n > 1 ? ` ${n}` : ""}${ext}`; let stem = [...(d > 0 ? base.slice(0, d) : base)];
    while (stem.length > 1 && Buffer.byteLength(stem.join("") + tail) > 240) stem = stem.slice(0, -1); // file systems hold 255 bytes
    const name = note.slice(0, i) + stem.join("") + tail; if (free(M, files, name, id)) return name;
  }
}
/** Which version gets the second name, and whose it is: the other device's; of a file against a folder, the file. */
const second = (x: Choice) => (x.folder && !x.other ? { id: x.here, mine: true } : { id: x.other, mine: false });
export function secondFor(m: GitCtx, M: string, x: Choice, files: Map<string, string>, mine: string, other: string): string { const s = second(x); return s.id ? secondName(M, files, x.note, s.mine ? mine : other, s.id) : ""; }

/** The merged notes (`tree`, as git left them, with the notes it could not merge) with every choice put in. */
export function treeWith(m: GitCtx, M: string, tree: string, picks: Chosen[], o: { C: string; R: string; mine: string; name: (a: Author) => string }): { tree: string } | { why: string } {
  const idx = join(M, ".git", "apad-notes.index"), g = (args: string[], input?: string) => runGit(m, M, args, { env: { GIT_INDEX_FILE: idx }, ...(input === undefined ? {} : { input }) });
  const clean = () => { for (const f of [idx, `${idx}.lock`]) rmSync(f, { force: true }); };
  clean();
  try {
    const files = filesOf(m, M, tree), rt = g(["read-tree", tree]); if (rt.code !== 0) return { why: rt.why };
    const drop: string[] = [], put: [string, string][] = [];
    for (const x of picks) {
      const isFolder = [...files.keys()].some((f) => f.startsWith(`${x.note}/`));
      for (const f of [x.note, `${x.note}~${o.C}`, `${x.note}~${o.R}`]) if (files.has(f)) drop.push(f);
      if (x.keep !== "both") { const id = x.keep === "here" ? x.here : x.other; if (id) put.push([x.note, id]); continue; }
      const s = second(x), as = x.as && free(M, files, x.as, s.id) ? x.as : secondFor(m, M, x, files, o.mine, o.name(x.from));
      if (!isFolder && !s.mine && x.here) put.push([x.note, x.here]);
      put.push([as, s.id]); files.set(as, s.id);
    }
    if (drop.length) { const r = g(["update-index", "--force-remove", "-z", "--stdin"], drop.join("\0") + "\0"); if (r.code !== 0) return { why: r.why }; }
    if (put.length) { const r = g(["update-index", "-z", "--index-info"], put.map(([p, id]) => `100644 ${id}\t${p}\0`).join("")); if (r.code !== 0) return { why: r.why }; }
    const w = g(["write-tree"]); return w.code === 0 ? { tree: w.out.trim() } : { why: w.why };
  } finally { clean(); }
}

/** One version for the page; text null = not text, or too much to show. */
export interface Side { version: string; text: string | null; deleted: boolean; bytes: number; time: string }
export interface Versions { choice: Choice; here: Side; other: Side; from: Author; as: string }
export function sideOf(m: GitCtx, M: string, x: Choice, id: string, time: string, max: number): Side {
  if (!id) return { version: "", text: null, deleted: !x.folder, bytes: 0, time };
  const b = Buffer.from(runGit(m, M, ["cat-file", "blob", id]).raw ?? []); let text: string | null = null;
  if (b.length <= max && !b.includes(0)) try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b); } catch {}
  return { version: id, text, deleted: false, bytes: b.length, time };
}
/** When the version here was written: the file's own time, else (deleted) the last commit's that touched it. */
export function timeHere(m: GitCtx, M: string, note: string): string { const s = there(at(M, note)); return s ? s.mtime.toISOString() : lastBy(m, M, "HEAD", note).time; }

/** A new choice after an undo, as an ordinary change of the files. Only while the folder is as the last choice left it
 *  (or partly as this one does: it was ended). Both versions are in the history, so nothing written over is lost; the
 *  second note is written first and taken away last. */
export function rewrite(m: GitCtx, M: string, was: Chosen, keep: Keep, as: string): { ok: true } | { ok: false; changed?: true; why: string } {
  const old = leaves(was, was.keep, was.as), next = leaves(was, keep, as), n = (was.here || was.other).length, paths = [...new Set([...Object.keys(next), ...Object.keys(old)])];
  for (const p of paths) { const now = idOf(M, p, n); if (now === null || (now !== (old[p] ?? "") && now !== (next[p] ?? ""))) return { ok: false, changed: true, why: "the note changed since" }; }
  for (const p of paths) for (let d = dirname(p); d !== "."; d = dirname(d)) { const s = there(at(M, d)); if (s && !s.isDirectory()) return { ok: false, changed: true, why: "the note's folder changed since" }; }
  const order = paths.filter((p) => next[p]).sort((a, b) => Number(b === as) - Number(a === as)), tmp = join(M, ".git", "apad-notes.tmp");
  for (const p of order) {
    if (idOf(M, p, n) === next[p]) continue;
    const b = runGit(m, M, ["cat-file", "blob", next[p]]); if (b.code !== 0) return { ok: false, why: b.why };
    mkdirSync(dirname(at(M, p)), { recursive: true }); try { writeFileSync(tmp, b.raw ?? ""); replaceFile(tmp, at(M, p)); } finally { rmSync(tmp, { force: true }); } endAfter("rewritten");
  }
  for (const p of paths) if (!next[p]) rmSync(at(M, p), { force: true });
  return { ok: true };
}
