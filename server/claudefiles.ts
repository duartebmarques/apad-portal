// Files of the user's own that Claude Code reads and APAD does not own: its settings (`settings.json`), its record of the first questions,
// the folders and the account (`.claude.json`). Here: whether Claude Code can read them, and the one thing APAD does by itself where no
// session can help: the file is set aside beside itself, never changed and never deleted. No value of them, and no message of a parser,
// which quotes the text, leaves this module.
import { chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { APAD_DIR } from "./config";
import { MAX } from "./masked";
import { renameRetry, WIN } from "./os";
import { inside, real } from "./paths";
import { SETTINGS_FIX } from "./say";

/** json = no valid JSON, or no object · read = it cannot be read (rights, or a folder has its name) */
export interface Trouble { which: "settings" | "home"; file: string; what: "json" | "read" }
/** As Claude Code reads it (tried with 2.1.358): empty, a mark at the start and UTF-16 are fine; one comment or one comma too many, and it leaves out the whole file. */
export function parseClaude(b: Uint8Array): unknown {
  const t = new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : "utf-8").decode(b); return t.trim() ? JSON.parse(t) : {};
}
const wrong = (file: string): Trouble["what"] | null => {
  if (!existsSync(file)) return null; let b: Uint8Array; try { b = readFileSync(file); } catch { return "read"; }
  try { const j = parseClaude(b); return j && typeof j === "object" && !Array.isArray(j) ? null : "json"; } catch { return "json"; }
};
/** What Claude Code cannot read, the file first without which no session starts at all; null = nothing. `home`: where `.claude.json` is */
export function claudeTrouble(dir: string, home: string): Trouble | null {
  const h = wrong(home), file = join(dir, "settings.json"), s = h === "json" ? null : wrong(file); // a `.claude.json` whose rights keep APAD out is not judged: Claude Code may read it
  return h === "json" ? { which: "home", file: home, what: h } : s ? { which: "settings", file, what: s } : null;
}
const isFolder = (f: string) => { try { return statSync(f).isDirectory(); } catch { return false; } };
const large = (f: string) => { try { return statSync(f).size > MAX; } catch { return false; } };
/** No session can put it right: it would not start, not start without this file, or may not touch it as it lies among APAD's own private files; and a folder in the file's place is only to be moved, which the session's own settings refuse. */
export const byApad = (t: Trouble, caps: { settingSources?: boolean; disallowedTools?: boolean }, rejects: boolean) =>
  t.which === "home" || isFolder(t.file) || (t.what === "json" && large(t.file)) || rejects || caps.settingSources === false || caps.disallowedTools === false || ["PERSONAL", "state"].some((d) => { const p = join(APAD_DIR, d); return inside(real(dirname(t.file)) ?? t.file, real(p) ?? p); });
export const troubleText = (t: Trouble) => (t.which === "home" ? "Claude Code cannot read its own record file, so no session can start."
  : `Claude Code cannot read its own settings file, so it uses nothing of it, your status line included, and asks about it at every start.`);
/** What a page needs of it. `own`: a press opens no session, APAD sets the file aside. */
export const troubleFix = (own: boolean): { fix: string; own?: true } => ({ fix: SETTINGS_FIX, ...(own ? { own: true as const } : {}) });
/** The file gets a free name beside itself; what the page says of it, on a second line what it folds: the file's name and place. "" = there is nothing wrong any more. */
export async function setAside(look: () => Trouble | null): Promise<string> {
  const t = look(); if (!t) return ""; await Bun.sleep(400); // perhaps another program was writing it just now
  const now = look(); if (!now) return ""; if (now.file !== t.file) return setAside(look);
  const at = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-"); let to = ""; const folder = isFolder(now.file);
  for (let n = 1; !to || existsSync(to); n++) to = `${now.file}.apad-aside-${at}${n > 1 ? `-${n}` : ""}`;
  try { renameRetry(now.file, to); } catch (e) { throw Object.assign(new Error(`APAD could not set the ${folder ? "folder" : "file"} ${now.file} aside (${(e as any)?.code ?? "unknown reason"}). Nothing was changed.`), { status: 409 }); }
  if (!WIN) try { if (statSync(to).isFile()) chmodSync(to, 0o600); } catch {} // it can hold keys
  const place = `${basename(to)} in ${dirname(to)}`;
  if (folder) return `Solved. A folder stood in the file's place; Claude Code makes a new file there once it needs one.\nThe folder, with everything in it, is now ${place}.`;
  return now.which === "home" ? `Solved. Claude Code can start again.\nThe old file, with everything in it, is now ${place}. It held which folders you trust and your MCP servers (connections to other programs); once its fault is mended, it can be put back in the place of the new one.` : `Solved. Claude Code starts without your settings, until you put them into a new file.\nThe old file, with everything in it, is now ${place}.`;
}
