// D101 (k) A session waits for its state. At the start of a session the server syncs its project's private notes and says how
// that went in <usage dir>/<session>.notes.json (server/notes-portal.ts); Claude Code's SessionStart hook
// (server/notesstarthook.ts) waits for that and tells Claude where the notes lie and how old they are. Here: that file, its
// words and the pairs of notes. A text that came from another device or from git goes into neither: of a reason only a word of
// this list, of a pair only the file's name. Kept free of APAD's bigger modules: a hook starts with it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { plainText } from "./paths";
import { limit } from "./testswitch";

/** ms from the session's start: how long its first prompt waits at the most. The hook's own limit in the settings is HOOK_S. */
export const WAIT = 4500, HOOK_S = 5, PAIRS = 250, SOON = 2000; // SOON: ms for the server's first word; PAIRS: ms after WAIT for the search of pairs
/** From this Claude Code on, the terminal and an earlier conversation are there while a SessionStart hook runs, and only the first
 *  prompt waits for it. Below it a session starts without the hook, as before. */
export const START_MIN = [2, 1, 268];
export const START_EVENTS = "startup|resume|clear";

const WHY = {
  late: "the sync at this start is not finished yet", offline: "GitHub cannot be reached", signin: "APAD has no GitHub sign-in that works", account: "APAD is signed in to GitHub with another account",
  right: "the GitHub sign-in may not save to the notes repository", public: "the notes repository on GitHub is public now, so syncing is stopped", gone: "the notes repository on GitHub was renamed or deleted", taken: "the notes repository on GitHub holds something else",
  git: "syncing did not work on this computer", never: "syncing by itself is switched off in APAD", safe: "APAD's settings need attention first",
  held: "another device changed a file that is left out here", moving: "a note changed while it synced", busy: "another APAD was at work in the folder", failed: "the last sync of this project did not work", unsent: "something written here is not on GitHub yet",
};
export type Why = keyof typeof WHY;
/** What the server says of a session's notes. `from` = when the session started; `same` = when they were last the same here and on GitHub (ms, 0 = never). */
export interface Said { v: 1; from: number; done: boolean; folder: string; same: number; why: Why | "" }
export const startFile = (dir: string, id: string) => join(dir, `${id}.notes.json`);
/** null = there is none, or it is none: nothing is said. */
export function readSaid(file: string): Said | "nothing" | null {
  try { const j = JSON.parse(readFileSync(file, "utf8")); if (j?.v === 1 && j.nothing === true) return "nothing"; return j?.v === 1 && typeof j.folder === "string" && j.folder && Number.isFinite(j.from) && Number.isFinite(j.same) && typeof j.done === "boolean" && (j.why === "" || Object.hasOwn(WHY, j.why)) ? j : null; } catch { return null; }
}

/** The name of a second note, "next-steps (from Pocket).md" (server/notes-both.ts makes them), without its ending. */
export const SECOND = / \(from (?:[^()]|\([^()]*\))+\)(?: \d+)?$/; // an earlier version left ( and ) in a device's name
const FILES_MAX = 20_000, NAMED = 3;
/** The notes changed on two devices, by the second one's path; only where the first is still there. No link is followed, a repository of its own is not
 *  searched, and at `until` (ms) the search ends with what it has. */
export function pairsIn(folder: string, until = Infinity): string[] {
  const out: string[] = []; let n = 0;
  const walk = (rel: string) => {
    let all; try { all = readdirSync(join(folder, rel), { withFileTypes: true }); } catch { return; } const names = new Set(all.map((e) => e.name)); if (rel && names.has(".git")) return;
    for (const e of all.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (++n > FILES_MAX || Date.now() > until) return; const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (e.name !== ".git" && !/^work\/record$/i.test(at)) walk(at); continue; }
      const ext = e.name.match(/(?!^)\.[^.\s()]{1,16}$/)?.[0] ?? "", whole = e.name.slice(0, e.name.length - ext.length), first = whole.replace(SECOND, "");
      if (e.isFile() && first !== whole && names.has(first + ext)) out.push(at);
    }
  };
  walk(""); return out;
}
const quoted = (path: string) => { const t = plainText(path.replace(/[\p{Cf}\p{Variation_Selector}]/gu, "")).replace(/["`<>]/g, "'"); /* what nobody sees goes */ return `"${t.length > 160 ? `…${t.slice(-160)}` : t}"`; };
const two = (n: number) => String(n).padStart(2, "0");
const when = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
/** How a pair is joined, by the rule of Fix it's session for it (fixTwo in server/say.ts): nothing either device wrote may be lost. */
export const JOIN = "Join a pair only so: put what only the second one has into the first, and take nothing out of it. Where they contradict each other, ask the user first. Delete the second one only when a command shows that every line of it stands in the first, or the user chose what counts.";
/** What Claude is told: one or two sentences, and for the pairs their names and the rule. */
export function startText(s: Said, pairs: string[]): string {
  const why: Why | "" = s.why || (s.done && s.same ? "" : "late"), all = pairs.slice(0, NAMED).map(quoted).join(", ") + (pairs.length > NAMED ? ` and ${pairs.length - NAMED} more` : "");
  return [`This project's private notes are in the folder ${s.folder}: read and write them there.`,
    !why ? `They are as of ${when(s.same)} (this computer's time), the same as on GitHub.` : `They have ${s.same ? `not been synced since ${when(s.same)} (this computer's time)` : "never been synced with GitHub yet"}: ${WHY[why]}. What another device wrote ${s.same ? "since then " : ""}may be missing.`,
    ...(pairs.length ? [`Changed on two devices, each beside the note without "(from …)" in its name: ${all}. ${JOIN}`] : [])].join(" ");
}

/** The server's word that there is nothing to say. A file that is not there is another thing: the session was quicker than the
 *  server, or on Windows its next text is being put in its place. */
export const NOTHING = '{"v":1,"nothing":true}';
/** What the server says once it is done with its sync, or as it stands when the time is over; null = nothing, or no word came in time. */
export async function waitFor(file: string, begun: number, wait: number): Promise<Said | null> {
  let last: Said | null = null;
  for (;;) {
    const s = readSaid(file); if (s === "nothing") return null; if (s) last = s; if (s?.done) return s;
    const left = (last ? Math.min(last.from, begun) + wait : begun + Math.min(wait, limit(SOON))) - Date.now(); if (left <= 0) return last; await Bun.sleep(Math.min(50, left));
  }
}
