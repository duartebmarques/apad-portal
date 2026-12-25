// D135: what a session is told about its project's mockups in Penpot, as data, and D120 of a published page that got no copy.
// The server (server/penpot.ts, server/artifacts.ts through main.ts) writes one small
// file for the session, <state>/penpot/notes/<session id>.json; the hook that runs with each prompt and tool call
// (server/cutoffhook.ts) takes it and gives its text to Claude, once. Kept free of APAD's bigger modules: a hook starts often.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./atomic";

const dir = (state: string) => join(state, "penpot", "notes"), MAX = 8000; // Claude Code takes up to 10,000 characters
const read = (f: string): { path: string; text: string } | null => { try { const j = JSON.parse(readFileSync(f, "utf8")); return typeof j?.text === "string" && typeof j.path === "string" ? j : null; } catch { return null; } };
/** Takes the note away, so that nobody else gets it. */
export function takeNote(state: string, id: string): { path: string; text: string } | null {
  const f = join(dir(state), `${id}.json`), mine = `${f}.${process.pid}`; try { renameSync(f, mine); } catch { return null; }
  const n = read(mine); rmSync(mine, { force: true }); return n;
}
export function addNote(state: string, id: string, path: string, text: string): void {
  const had = takeNote(state, id)?.text, f = join(dir(state), `${id}.json`); mkdirSync(dir(state), { recursive: true, mode: 0o700 });
  writeAtomic(f, JSON.stringify({ path, text: [had, text].filter(Boolean).join("\n\n").slice(0, MAX) }));
}
/** The notes of this project whose session ended before it read them go to session `id`. */
export function passOn(state: string, id: string, path: string, running: (id: string) => boolean): void {
  let names: string[] = []; try { names = readdirSync(dir(state)); } catch {}
  for (const n of names) { const was = n.replace(/\.json$/, ""); if (was === n || was === id || running(was) || read(join(dir(state), n))?.path !== path) continue; const t = takeNote(state, was); if (t) addNote(state, id, path, t.text); }
}
