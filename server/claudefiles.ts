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
const large = (f: string) => { try { return statSync(f).size > MAX; } catch { return false; } };
/** No session can put it right: it would not start, not start without this file, or may not touch it as it lies among APAD's own private files. */
export const byApad = (t: Trouble, caps: { settingSources?: boolean; disallowedTools?: boolean }, rejects: boolean) =>
  t.which === "home" || (t.what === "json" && large(t.file)) || rejects || caps.settingSources === false || caps.disallowedTools === false || ["PERSONAL", "state"].some((d) => { const p = join(APAD_DIR, d); return inside(real(dirname(t.file)) ?? t.file, real(p) ?? p); });
export const troubleText = (t: Trouble) => (t.which === "home" ? "Claude Code's own record file (.claude.json) is not valid JSON, so no session can start."
  : `Claude Code's own settings file ${t.what === "json" ? "is not valid JSON" : "cannot be read"}, so Claude Code uses nothing of it, your status line included, and asks about it at every start.`);
/** What a page needs of it. `own`: a press opens no session, APAD sets the file aside. */
export const troubleFix = (own: boolean): { fix: string; own?: true } => ({ fix: SETTINGS_FIX, ...(own ? { own: true as const } : {}) });
/** The file gets a free name beside itself; what the page says of it. "" = there is nothing wrong any more. */
export async function setAside(look: () => Trouble | null): Promise<string> {
  const t = look(); if (!t) return ""; await Bun.sleep(400); // perhaps another program was writing it just now
  const now = look(); if (!now) return ""; if (now.file !== t.file) return setAside(look);
  const at = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-"); let to = "";
  for (let n = 1; !to || existsSync(to); n++) to = `${now.file}.apad-aside-${at}${n > 1 ? `-${n}` : ""}`;
  try { renameRetry(now.file, to); } catch (e) { throw Object.assign(new Error(`APAD could not set the file ${now.file} aside (${(e as any)?.code ?? "unknown reason"}). Nothing was changed.`), { status: 409 }); }
  if (!WIN) try { if (statSync(to).isFile()) chmodSync(to, 0o600); } catch {} // it can hold keys
  return `APAD set the file aside: it is ${basename(to)} in ${dirname(to)} now, with everything in it. ${now.which === "home" ? "Claude Code makes a new one and asks its first questions again. The old one also held which folders you trust and your MCP servers (connections to other programs); once its fault is mended, it can be put back in the place of the new one." : "Claude Code starts without your settings from it until you put them into a new one."}`;
}
