// D101 (l) Claude Code's own memory of a project lies in the project's private notes (`agent/private/memory/`), so that it is
// there on each of the user's devices. APAD names the folder to the sessions it starts (`autoMemoryDirectory` among its
// `--settings`, server/sessions.ts); Claude Code reads and writes it as it does its own. Here: where Claude Code keeps the memory
// by itself, whether the user has a say of their own in it, and the one copy of what that folder holds. Whether a session gets
// the folder is decided in server/notes-portal.ts. The old folder is only ever read.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Config } from "./config";
import { endAfter, secondName, withSecond } from "./notes-both";
import { deviceId } from "./notes-devices";
import { takeLock } from "./notegit";
import { replaceFile } from "./os";
import { real } from "./paths";
import { itself, placeOf } from "./place";
import { transcriptDirName } from "./projects";
import { holdsKey } from "./redact";
import { claudeDir } from "./usage";

/** From this Claude Code on the setting is known (its changelog). An older one gets nothing and starts as before. */
export const MEMORY_MIN = [2, 1, 74];
const INDEX = "MEMORY.md";

const json = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
/** Where Claude Code keeps the memory of the project with this main checkout; its worktrees share it. */
export const memoryFolder = (cfg: Config, main: string) => join(claudeDir(cfg), "projects", transcriptDirName(real(main) ?? main), "memory");
/** Did the user name a folder of their own, or switch the memory off? Then APAD leaves it alone. `dirs`: the session's folder and
 *  the main checkout. Local, project and user settings, the first that says something counts, as in Claude Code. */
export function ownMemory(cfg: Config, dirs: string[]): boolean {
  if (/^(1|true|yes|on)$/i.test(process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY ?? "")) return true;
  const all = [...dirs.flatMap((d) => ["settings.local.json", "settings.json"].map((n) => join(d, ".claude", n))), join(claudeDir(cfg), "settings.json")].map(json);
  return all.some((j) => j?.autoMemoryDirectory !== undefined) || all.find((j) => typeof j?.autoMemoryEnabled === "boolean")?.autoMemoryEnabled === false;
}

/** The index with the lines of another one that it lacks, each under its heading. Nothing is taken out. */
export function joinIndex(here: string, more: string): string {
  if (!here.trim()) return more; const nl = here.includes("\r\n") ? "\r\n" : "\n", out = here.trimEnd().split(/\r?\n/), has = new Set(out.map((l) => l.trim())), isHead = (l: string) => /^#{1,6}\s/.test(l); let head = "";
  for (const l of more.replace(/^\ufeff/, "").split(/\r?\n/)) {
    const t = l.trim(); if (!t) continue; if (isHead(l)) { head = t; continue; } if (has.has(t)) continue; has.add(t);
    if (head && !has.has(head)) { has.add(head); out.push("", head); }
    const at = head ? out.findIndex((x) => x.trim() === head) + 1 : 0, next = out.findIndex((x, i) => i >= at && isHead(x));
    let i = next < 0 || (!head && !next) ? out.length : next; while (i > at && !out[i - 1].trim()) i--; // behind the last line there
    out.splice(i, 0, l.trimEnd());
  }
  return out.join(nl) + nl;
}

/** Does this text look as if it held a password or key? Stricter than the notes' own check, as nobody chose to write it there:
 *  also the words of a sentence ("the password is …"), without Markdown's signs. */
export const looksSecret = (t: string) => holdsKey(t, "memory.yml") || holdsKey(t.replace(/[*`"']/g, "").replace(/\b(pass\w*|pwd|secret|token|key)\s+(is|was)\s+/gi, "$1: ").replace(/^([^:=\n]*[:=][ \t]*\S+?)[.,;)]*([ \t].*)?$/gm, "$1").replace(/^.*\b(pass\w*|pwd|secret)[ \t]*[:=]/gim, "password:"), "memory.yml");

const markOf = (main: string) => { const at = placeOf(main); return at && join(at.common, "apad-memory.json"); };
const idOf = (b: Uint8Array) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex"); // as git names it
/** What was noted of this device's copy, in the project's git folder: `from` = the folder it was taken from, `held` = its files that were not copied, name → id. */
function noted(main: string): { from: string; held: Record<string, string> } | null {
  const f = markOf(main), d = f && json(f)?.devices?.[deviceId()]; return d && typeof d.from === "string" && d.held && typeof d.held === "object" ? d : null;
}
const bytesOf = (f: string) => { try { return lstatSync(f).isFile() ? readFileSync(f) : null; } catch { return null; } };
/** The files that were not brought along, or not whole, as long as they are in the old folder as they were. */
export const heldBack = (main: string): string[] => { const n = noted(main); return n ? Object.keys(n.held).filter((f) => { const b = bytesOf(join(n.from, f)); return !!b && idOf(b) === n.held[f]; }) : []; };

/** Bring what `from` holds into the project's private notes, once for each device and project, and give the folder; null = not now
 *  (another APAD is at work there, or it cannot be written): the session then starts as before and the next one tries again.
 *  Nothing is written over: another text under a name goes beside it, as a second version. The index comes last and the note
 *  that it is done after that, so a copy that was cut off is done again and finds what is there already. `name`: this
 *  device's. `secret`: the notes' own check, with the saved secrets. A link is not followed. */
export function bringMemory(o: { main: string; from: string; name: string; secret: (text: string) => boolean }): string | null {
  const mark = markOf(o.main), mount = join(o.main, "agent", "private"), to = join(mount, "memory"); if (!mark) return null;
  const lays = (d: string) => { try { mkdirSync(d); } catch {} return itself(d); }; if (![dirname(mount), mount].every(lays)) return null;
  if (noted(o.main)) return lays(to) ? to : null;
  const git = join(mount, ".git"), lock = itself(git) ? takeLock(git) : null; if (lock === "busy" || (lock && "error" in lock)) return null;
  try {
    if (!lays(to)) return null;
    const files: string[] = [], held: Record<string, string> = {}, seconds: [string, string][] = [], tmp = join(dirname(mark), "apad-memory.tmp"), put = (f: string, b: string | Uint8Array) => { writeFileSync(tmp, b); replaceFile(tmp, f); }, bad = (t: string) => o.secret(t) || looksSecret(t);
    const walk = (rel: string) => { for (const e of readdirSync(join(o.from, rel), { withFileTypes: true })) { const at = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) { if (e.name !== ".git") walk(at); } else if (e.isFile()) files.push(at); } };
    try { walk(""); } catch (e) { if ((e as any).code !== "ENOENT") throw e; } // none: Claude has remembered nothing here yet
    for (const f of files.sort()) {
      if (f === INDEX) continue; const b = readFileSync(join(o.from, f)); if (bad(b.toString("utf8"))) { held[f] = idOf(b); continue; }
      const there = bytesOf(join(to, f)); if (there?.equals(b)) continue; let as = `memory/${f}`;
      try { lstatSync(join(to, f)); as = secondName(mount, new Map(), as, o.name, idOf(b)); seconds.push([f, as.slice(7)]); } catch {}
      mkdirSync(dirname(join(mount, as)), { recursive: true }); put(join(mount, as), b); endAfter("memory");
    }
    // of the index only the lines with such a text stay behind, and those that lead to a file that did; a private key has more lines than its first
    const old = bytesOf(join(o.from, INDEX)), index = old?.toString("utf8") ?? "", lines = index.split(/\r?\n/), none = /PRIVATE KEY/.test(index), fine = none ? [] : lines.filter((l) => !bad(l) && !Object.keys(held).some((h) => l.includes(`(${h})`) || l.includes(`(<${h}>)`)));
    if (old && (none || lines.some(bad))) held[INDEX] = idOf(old);
    const was = bytesOf(join(to, INDEX))?.toString("utf8") ?? "", more = fine.length === lines.length ? index : fine.join("\n"); let now = more.trim() ? joinIndex(was, more) : was;
    for (const [first, second] of seconds) if (!first.includes("/") && now) now = withSecond(Buffer.from(now), first, second)?.toString("utf8") ?? now;
    if (now !== was) put(join(to, INDEX), now);
    endAfter("memory-index");
    const j = json(mark); put(mark, `${JSON.stringify({ v: 1, devices: { ...(j?.v === 1 ? j.devices : {}), [deviceId()]: { at: new Date().toISOString(), from: o.from, held } } })}\n`);
    return to;
  } catch (e) { console.error(`apad: Claude's memory of ${basename(o.main)} was not brought into its notes: ${(e as Error).message}`); return null; }
  finally { lock?.release(); }
}
