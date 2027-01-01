// D135: what a session is told about its project's mockups in Penpot, as data, and D120 of a published page that got no copy.
// The server (server/penpot.ts, server/artifacts.ts through main.ts) writes one small
// file for the session, <state>/penpot/notes/<session id>.json; the hook that runs with each prompt and tool call
// (server/cutoffhook.ts) takes it and gives its text to Claude, once. Kept free of APAD's bigger modules: a hook starts often.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./atomic";

const dir = (state: string) => join(state, "penpot", "notes"), MAX = 8000; // Claude Code takes up to 10,000 characters
/** `kind`: a text of which only the newest counts. */
interface Part { text: string; kind?: string }
interface Note { path: string; text: string; parts: Part[] }
const read = (f: string): Note | null => { try { const j = JSON.parse(readFileSync(f, "utf8")); return typeof j?.text === "string" && typeof j.path === "string" ? { path: j.path, text: j.text, parts: Array.isArray(j.parts) ? j.parts : [{ text: j.text }] } : null; } catch { return null; } };
/** Takes the note away, so that nobody else gets it. */
export function takeNote(state: string, id: string): Note | null {
  const f = join(dir(state), `${id}.json`), mine = `${f}.${process.pid}`; try { renameSync(f, mine); } catch { return null; }
  const n = read(mine); rmSync(mine, { force: true }); return n;
}
/** Adds `text` to what waits for the session. With a `kind` it takes the place of the one of that kind that still waits (an empty text only
 *  takes that one away) and is never cut: false = it has no room, and the session does not get it. */
export function addNote(state: string, id: string, path: string, text: string, kind?: string): boolean {
  const had = (takeNote(state, id)?.parts ?? []).filter((p) => !kind || p.kind !== kind), size = (l: Part[]) => l.reduce((n, p) => n + p.text.length + 2, 0);
  const fits = !kind || size(had.filter((p) => p.kind)) + text.length <= MAX, all = text && fits ? [...had, { text, ...(kind ? { kind } : {}) }] : had;
  let room = MAX - size(all.filter((p) => p.kind)); const parts = all.flatMap((p) => { if (p.kind) return [p]; const t = p.text.slice(0, Math.max(0, room)); room -= t.length + 2; return t ? [{ text: t }] : []; }); // the others share what is left
  if (parts.length) { mkdirSync(dir(state), { recursive: true, mode: 0o700 }); writeAtomic(join(dir(state), `${id}.json`), JSON.stringify({ path, text: parts.map((p) => p.text).join("\n\n"), parts })); }
  return fits;
}
/** The notes of this project whose session ended before it read them go to session `id`. */
export function passOn(state: string, id: string, path: string, running: (id: string) => boolean): void {
  let names: string[] = []; try { names = readdirSync(dir(state)); } catch {}
  for (const n of names) {
    const was = n.replace(/\.json$/, ""); if (was === n || was === id || running(was) || read(join(dir(state), n))?.path !== path) continue;
    for (const p of takeNote(state, was)?.parts ?? []) if (!p.kind || !read(join(dir(state), `${id}.json`))?.parts.some((x) => x.kind === p.kind)) addNote(state, id, path, p.text, p.kind); // one that waits there already is newer
  }
}
