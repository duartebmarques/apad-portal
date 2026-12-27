// D101 (m) Claude Code's own memory of a project lies in the project's private notes (`agent/private/memory/`), so that it is
// there on each of the user's devices. APAD names the folder to the sessions it starts (`autoMemoryDirectory` among its
// `--settings`, server/sessions.ts); Claude Code reads and writes it as it does its own. Here: where Claude Code keeps the memory
// by itself, whether the user has a say of their own in it, and bringing over what is new in that folder. Whether a session gets
// the folder is decided in server/notes-portal.ts. The old folder is only ever read.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Config } from "./config";
import { memoryHolds, memoryLines, secretLines } from "./memory-secrets";
import { endAfter, joinText, secondName, withSecond } from "./notes-both";
import { deviceId } from "./notes-devices";
import { takeLock } from "./notegit";
import { replaceFile } from "./os";
import { inside, real, samePath } from "./paths";
import { itself, placeOf } from "./place";
import { TRANSCRIPT, transcriptCwd, transcriptDirName } from "./projects";
import { claudeDir } from "./usage";

/** From this Claude Code on the setting is known (its changelog). An older one gets nothing and starts as before. */
export const MEMORY_MIN = [2, 1, 74];
const INDEX = "MEMORY.md", HEAD = /^#{1,6}\s/;

const json = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const nameOf = (main: string) => transcriptDirName(real(main) ?? main), NAME_MAX = 200;
/** Where Claude Code keeps the memory of the project with this main checkout; its worktrees share it. A longer name than NAME_MAX it cuts and ends in a way of its own: then
 *  the folder that begins so and names this project. */
export function memoryFolder(cfg: Config, main: string): string {
  const all = join(claudeDir(cfg), "projects"), name = nameOf(main), at = (n: string) => join(all, n, "memory"); if (name.length <= NAME_MAX) return at(name);
  let some: string[] = []; try { some = readdirSync(all).filter((n) => n.startsWith(name.slice(0, NAME_MAX))).map(at); } catch {} return some.find((d) => namesOnly(d, main)) ?? some[0] ?? at(name);
}
/** Claude Code makes the folder's name of the project's path, every other sign a "-": two projects can share one. Do both paths give the same? */
export const sameFolder = (a: string, b: string) => nameOf(a).slice(0, NAME_MAX) === nameOf(b).slice(0, NAME_MAX);
const saidIn = new Map<string, string>(); // a conversation's file → its project: never changes
/** Do the conversations beside a memory folder name this very project, and no other? None there = not known, so no. */
export function namesOnly(memory: string, main: string): boolean {
  const dir = dirname(memory), here = real(main) ?? main; let names: string[] = [], yes = false; try { names = readdirSync(dir); } catch {}
  for (const n of names) {
    if (!TRANSCRIPT.test(n)) continue; const f = join(dir, n); let cwd = saidIn.get(f) ?? null;
    if (cwd === null) try { const st = lstatSync(f); if (st.isFile()) cwd = transcriptCwd(f, st.size); if (cwd !== null) saidIn.set(f, cwd); } catch {}
    if (cwd === null) continue; if (samePath(cwd, here)) yes = true; else if (!inside(cwd, here)) return false;
  }
  return yes;
}
/** Did the user name a folder of their own, or switch the memory off? Then APAD leaves it alone. `dirs`: the session's folder and
 *  the main checkout. Local, project and user settings, the first that says something counts, as in Claude Code. */
export function ownMemory(cfg: Config, dirs: string[]): boolean {
  if (/^(1|true|yes|on)$/i.test(process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY ?? "")) return true;
  const all = [...dirs.flatMap((d) => ["settings.local.json", "settings.json"].map((n) => join(d, ".claude", n))), join(claudeDir(cfg), "settings.json")].map(json);
  if (all.some((j) => /^(1|true|yes|on)$/i.test(String(j?.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY ?? "")))) return true;
  return all.some((j) => j?.autoMemoryDirectory !== undefined) || all.find((j) => typeof j?.autoMemoryEnabled === "boolean")?.autoMemoryEnabled === false;
}

/** The index with the lines of another one that it lacks, each under its heading. Nothing is taken out. */
export function joinIndex(here: string, more: string): string {
  if (!here.trim()) return more; const nl = here.includes("\r\n") ? "\r\n" : "\n", out = here.trimEnd().split(/\r?\n/), has = new Set(out.map((l) => l.trim())), isHead = (l: string) => HEAD.test(l); let head = "";
  for (const l of more.replace(/^\ufeff/, "").split(/\r?\n/)) {
    const t = l.trim(); if (!t) continue; if (isHead(l)) { head = t; continue; } if (has.has(t)) continue; has.add(t);
    if (head && !has.has(head)) { has.add(head); out.push("", head); }
    const at = head ? out.findIndex((x) => x.trim() === head) + 1 : 0, next = out.findIndex((x, i) => i >= at && isHead(x));
    let i = next < 0 || (!head && !next) ? out.length : next; while (i > at && !out[i - 1].trim()) i--; // behind the last line there
    out.splice(i, 0, l.trimEnd());
  }
  return out.join(nl) + nl;
}

const markOf = (main: string) => { const at = placeOf(main); return at && join(at.common, "apad-memory.json"); };
const idOf = (b: Uint8Array) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex"); // as git names it
/** What was noted of this device's copy, in the project's git folder: `from` = the folder it was taken from; each by a file's name there: `seen` = the version that was
 *  brought last (its id), `as` = the second version it became, `held` = the version that was not brought, or not whole; `index` = the lines of the index that were;
 *  `doubt` = what is new there was not taken, as the folder may be another project's too; `settled` = the versions of it that a session has looked through since
 *  (the page says no more of them; once the folder is surely this project's alone they come like the others). */
interface Noted { from: string; seen: Record<string, string>; as: Record<string, string>; held: Record<string, string>; index: string; doubt?: true; settled?: Record<string, string> }
const table = (x: any): Record<string, string> => Object.fromEntries(Object.entries(x && typeof x === "object" ? x : {}).filter((e): e is [string, string] => typeof e[1] === "string"));
function noted(main: string): Noted | null {
  const f = markOf(main), d = f && json(f)?.devices?.[deviceId()]; return d && typeof d.from === "string" ? { from: d.from, seen: table(d.seen), as: table(d.as), held: table(d.held), index: typeof d.index === "string" ? d.index : "", ...(d.doubt === true && { doubt: true as const }), ...(d.settled && { settled: table(d.settled) }) } : null;
}
/** Written whole, or not at all. */
const put = (mark: string, f: string, b: string | Uint8Array) => { const tmp = join(dirname(mark), "apad-memory.tmp"); writeFileSync(tmp, b); replaceFile(tmp, f); };
const note = (mark: string, x: Noted) => { const j = json(mark); put(mark, mark, `${JSON.stringify({ v: 1, devices: { ...(j?.v === 1 ? j.devices : {}), [deviceId()]: { at: new Date().toISOString(), ...x } } })}\n`); };
const bytesOf = (f: string) => { try { return lstatSync(f).isFile() ? readFileSync(f) : null; } catch { return null; } };
/** The files of Claude Code's own folder for it, by name; a link is not followed. None = Claude has remembered nothing there yet. */
function filesIn(from: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>(), walk = (rel: string) => { for (const e of readdirSync(join(from, rel), { withFileTypes: true })) { const at = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) { if (e.name !== ".git") walk(at); } else if (e.isFile()) out.set(at, readFileSync(join(from, at))); } };
  try { walk(""); } catch (e) { if ((e as any).code !== "ENOENT") throw e; } return new Map([...out].sort(([a], [b]) => (a < b ? -1 : 1)));
}
/** What the notes page says of the old folder: the files that were not brought along, or not whole, as long as they are there as they were; and whether anything there
 *  was not taken because the folder may be another project's too (`unsure`: those files, by name, with their version's id). `from`: that folder. */
export function leftBehind(main: string): { from: string; held: string[]; /** those files with their version's id */ kept: Record<string, string>; doubt: boolean; unsure: Record<string, string> } {
  const n = noted(main); if (!n) return { from: "", held: [], kept: {}, doubt: false, unsure: {} };
  let unsure: Record<string, string> = {}; if (n.doubt) try { unsure = Object.fromEntries([...filesIn(n.from)].map(([f, b]) => [f, idOf(b)]).filter(([f, id]) => n.seen[f] !== id && n.settled?.[f] !== id)); } catch {}
  const kept = Object.fromEntries(Object.entries(n.held).filter(([f, id]) => { const b = n.settled?.[f] === id ? null : bytesOf(join(n.from, f)); return !!b && idOf(b) === id; }));
  return { from: n.from, held: Object.keys(kept), kept, doubt: Object.keys(unsure).length > 0, unsure };
}
/** A session has looked through these files (`unsure` as it was told of them): nothing more is said of them until one changes. Of `kept`, files with a password, which stay
 *  as they are there, only once the notes hold a version of that name. */
export function settle(main: string, files: Record<string, string>, kept: Record<string, string> = {}) {
  const mark = markOf(main), n = noted(main); if (!mark || !n) return; const done = Object.fromEntries(Object.entries(kept).filter(([f]) => bytesOf(join(main, "agent", "private", "memory", f))));
  if (n.doubt || Object.keys(done).length) note(mark, { ...n, settled: { ...n.settled, ...(n.doubt ? files : {}), ...done } });
}
/** For each of these files of the old folder the lines that hold a password or key (from 1). */
export const linesHeld = (from: string, files: string[], secret: Secret): number[][] => files.map((f) => {
  const b = bytesOf(join(from, f)); if (!b) return []; const at = new Set(memoryLines(b)); b.toString("utf8").split(/\r?\n/).forEach((l, i) => { if (!at.has(i + 1) && secret(l)) at.add(i + 1); }); return [...at].sort((x, y) => x - y);
});

type Secret = (text: string) => boolean;
const looksBad = (secret: Secret) => (b: Buffer) => memoryHolds(b) > 0 || secret(b.toString("utf8"));
/** Of an index only the lines with such a text stay behind, and those that lead to a file that did (`away`). `cut`: some did for the first reason. */
function indexKept(b: Buffer, away: string[], bad: (b: Buffer) => boolean): { more: string; cut: boolean } {
  const text = b.toString("utf8"), lines = text.split(/\r?\n/), marked = secretLines(text); lines.forEach((l, i) => { if (bad(Buffer.from(l))) marked.add(i); });
  const more = marked.size || away.length ? lines.filter((l, i) => !marked.has(i) && !away.some((h) => l.includes(`(${h})`) || l.includes(`(<${h}>)`))).join("\n") : text;
  return { more: /PRIVATE KEY/.test(text) || bad(Buffer.from(more)) ? "" : more, cut: marked.size > 0 }; // a private key has more lines than its first
}
/** What the next session's start would bring, for the user to see before: by a file's name in the old folder, `go` = it comes (`cut`: the index, without some lines),
 *  `stay` = it looks as if it held a password or key; `doubt` = none comes, as the folder may be another project's too. Nothing is written. */
export function wouldBring(o: { main: string; from: string; secret: Secret; ours: () => boolean }): { go: string[]; stay: string[]; cut: boolean; doubt: boolean } {
  const none = { go: [], stay: [], cut: false, doubt: false }; if (!markOf(o.main)) return none; const was = noted(o.main), n = was?.from === o.from ? was : null, bad = looksBad(o.secret);
  let old: Map<string, Buffer>; try { old = filesIn(o.from); } catch { return none; } const fresh = [...old].filter(([f, b]) => n?.seen[f] !== idOf(b)); if (!fresh.length) return none;
  if (!o.ours()) return { ...none, stay: fresh.map(([f]) => f), doubt: true };
  const stay = fresh.filter(([f, b]) => f !== INDEX && bad(b)).map(([f]) => f), go = fresh.filter(([f]) => f !== INDEX && !stay.includes(f)).map(([f]) => f), b = fresh.find(([f]) => f === INDEX)?.[1]; if (!b) return { ...none, go, stay };
  const { more, cut } = indexKept(b, stay, bad), comes = !!more.trim() || !cut; return { ...none, go: comes ? [INDEX, ...go] : go, stay: comes ? stay : [INDEX, ...stay], cut: comes && cut };
}

/** Bring what is new or changed in `from` since the last time into the project's private notes, and give the folder; null = not now
 *  (another APAD is at work there, or it cannot be written): the session then starts as before and the next one tries again.
 *  A file that is in the notes as it was brought last goes on to the new version; one that was changed there too, or is another
 *  device's, stays, and this one goes beside it as a second version. The index is joined as in a sync. It comes last, and the note of what was
 *  brought after that, so a copy that was cut off is done again and finds what is there already. `name`: this
 *  device's. `secret`: the notes' own check, with the saved secrets. `ours`: does the old folder belong to this project alone? Asked only when something there is new; if
 *  not, nothing is taken. */
export function bringMemory(o: { main: string; from: string; name: string; secret: Secret; ours: () => boolean }): string | null {
  const mark = markOf(o.main), mount = join(o.main, "agent", "private"), to = join(mount, "memory"); if (!mark) return null;
  const lays = (d: string) => { try { mkdirSync(d); } catch {} return itself(d); }; if (![dirname(mount), mount].every(lays)) return null;
  const was = noted(o.main), n: Noted = was?.from === o.from ? was : { from: o.from, seen: {}, as: {}, held: {}, index: "" };
  let lock: ReturnType<typeof takeLock> | null = null;
  try {
    const old = filesIn(o.from), fresh = [...old].filter(([f, b]) => { const id = idOf(b); return n.seen[f] !== id && n.held[f] !== id; }); if (!fresh.length) return lays(to) ? to : null;
    if (!o.ours()) { if (!n.doubt) note(mark, { ...n, doubt: true }); return lays(to) ? to : null; }
    const git = join(mount, ".git"); lock = itself(git) ? takeLock(git) : null; if (lock === "busy" || (lock && "error" in lock)) return null; if (!lays(to)) return null;
    const bad = looksBad(o.secret), at = (f: string) => join(to, ...f.split("/")), is = (f: string) => { const b = bytesOf(at(f)); return b && idOf(b); }, isThere = (f: string) => { try { lstatSync(at(f)); return true; } catch { return false; } }, seconds: [string, string][] = [];
    for (const [f, b] of fresh) {
      if (f === INDEX) continue; const id = idOf(b), last = n.seen[f]; if (bad(b)) { n.held[f] = id; continue; } delete n.held[f];
      if (is(f) !== id) {
        let as = f; if (isThere(f) && !(last && is(f) === last)) { const second = n.as[f]; if (second && last && is(second) === last) as = second; else { as = secondName(mount, new Map(), `memory/${f}`, o.name, id).slice(7); seconds.push([f, as]); } n.as[f] = as; }
        mkdirSync(dirname(at(as)), { recursive: true }); put(mark, at(as), b); endAfter("memory");
      }
      n.seen[f] = id;
    }
    const b = old.get(INDEX); if (b) {
      const { more, cut } = indexKept(b, Object.keys(n.held).filter((h) => h !== INDEX && !(h in n.seen)), bad);
      if (cut || bad(b)) n.held[INDEX] = idOf(b); else delete n.held[INDEX];
      const here = bytesOf(at(INDEX))?.toString("utf8") ?? "", had = new Set(n.index.split(/\r?\n/).map((l) => l.trim())), added = more.split(/\r?\n/).filter((l) => l.trim() && (!had.has(l.trim()) || HEAD.test(l)));
      let now = here; if (!n.index) now = more.trim() ? joinIndex(here, more) : here; else if (added.some((l) => !HEAD.test(l)) || more !== n.index) now = (!cut && here && joinText("lines", Buffer.from(n.index), Buffer.from(here), Buffer.from(more))?.toString("utf8")) || (added.some((l) => !HEAD.test(l)) ? joinIndex(here, added.join("\n")) : here);
      for (const [first, second] of seconds) if (!first.includes("/") && now) now = withSecond(Buffer.from(now), first, second)?.toString("utf8") ?? now;
      if (now !== here) put(mark, at(INDEX), now); n.index = more; n.seen[INDEX] = idOf(b);
    }
    endAfter("memory-index"); delete n.doubt; n.settled = Object.fromEntries(Object.entries(n.settled ?? {}).filter(([f, id]) => n.held[f] === id)); /* a file with a password that did not change stays dealt with */ note(mark, n);
    return to;
  } catch (e) { console.error(`apad: the project memory of ${basename(o.main)} was not brought into its notes: ${(e as Error).message}`); return null; }
  finally { if (lock && typeof lock === "object" && "release" in lock) lock.release(); }
}
