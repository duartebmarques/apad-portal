// Do hooks run in the sessions of a folder? Claude Code's setting `disableAllHooks` switches off all of them but an organisation's: the project's, the
// user's, and those APAD gives a session with `--settings` (D146 f). The one place that reads it; APAD never writes it. No process starts.
// Documented: code.claude.com/docs/en/settings-reference.md#disableallhooks, settings.md#settings-precedence, managed-settings.md#delivery-mechanisms.
import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseClaude } from "./claudefiles";
import { samePath } from "./paths";
import { checkoutOf } from "./place";

const WIN = process.platform === "win32";
/** The folder of the settings that an organisation puts on this computer. */
const managedDir = () => (WIN ? join(process.env.ProgramFiles || "C:\\Program Files", "ClaudeCode") : process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code");
/** Its files, the one that counts last at the end (APAD_HUD_MANAGED: tests, `;`-separated). */
export function managedFiles(): string[] {
  if (process.env.APAD_HUD_MANAGED !== undefined) return process.env.APAD_HUD_MANAGED.split(";").filter(Boolean);
  const dir = managedDir(), more = join(dir, "managed-settings.d"); let parts: string[] = []; try { parts = readdirSync(more).filter((n) => /^[^.].*\.json$/.test(n)).sort(); } catch {}
  return [join(dir, "managed-settings.json"), ...parts.map((n) => join(more, n))];
}

/** off = the setting in `file` switches them off · managed = an organisation's file does · unsure = `file` cannot be read, or its setting is neither yes nor no */
export interface HooksOff { is: "off" | "managed" | "unsure"; file: string }
/** What a file says: null = it is not there, "bad" = it cannot be read. */
type Says = { off: unknown; only: unknown } | "bad" | null;
const known = new Map<string, { key: string; says: Says }>();
/** Asked every second, so a file is read again only when it changed. */
function saysOf(file: string): Says {
  let key: string; try { const s = statSync(file); if (!s.isFile()) return "bad"; key = `${s.ino}:${s.mtimeMs}:${s.ctimeMs}:${s.size}`; } catch (e) { known.delete(file); return ["ENOENT", "ENOTDIR"].includes((e as any)?.code) ? null : "bad"; }
  const had = known.get(file); if (had?.key === key) return had.says;
  let says: Says = "bad"; try { const j: any = parseClaude(readFileSync(file)); if (j && typeof j === "object" && !Array.isArray(j)) says = { off: j.disableAllHooks, only: j.allowManagedHooksOnly }; } catch {}
  if (says === "bad") known.delete(file); else known.set(file, { key, says }); return says;
}
/** Where Claude Code keeps a project's own settings of this computer: at the top of the main checkout, and beside the shared ones, which older versions
 *  did; always there on Windows, without git, and where the top is the home folder or somebody else's. */
function localFiles(folder: string): string[] {
  const at = (d: string) => join(d, ".claude", "settings.local.json"), top = WIN ? null : checkoutOf(folder);
  const mine = (p: string) => { try { return lstatSync(p).uid === process.getuid?.(); } catch { return true; } };
  return top && !samePath(top, folder) && !samePath(top, process.env.HOME || homedir()) && [top, join(top, ".git"), join(top, ".claude")].every(mine) ? [at(top), at(folder)] : [at(folder)];
}
/** null = they run, as far as the files of this computer say. `folder`: the session's; null = the project's own settings do not count.
 *  The first file that sets it decides, as in Claude Code: the organisation's, the project's two, the user's. Only a "false" in the project's shared file
 *  does not count against the user's "true": hooks.md says that it does, 2.1.358 runs none (tried 2027-01-02). */
export function hooksOff(claudeDir: string | null, folder: string | null): HooksOff | null {
  let org: HooksOff | null | undefined;
  for (const file of managedFiles()) {
    const s = saysOf(file); if (!s) continue; if (s === "bad") return { is: "unsure", file };
    if (s.only !== undefined && s.only !== false) return { is: "managed", file }; // then only the organisation's own run; a wrong value counts as yes
    if (s.off !== undefined) org = s.off === true ? { is: "managed", file } : s.off === false ? null : { is: "unsure", file };
  }
  if (org !== undefined) return org;
  const shared = folder === null ? "" : join(folder, ".claude", "settings.json");
  for (const file of [...(folder === null ? [] : [...localFiles(folder), shared]), ...(claudeDir ? [join(claudeDir, "settings.json")] : [])]) {
    const s = saysOf(file); if (s === "bad") return { is: "unsure", file }; if (!s || s.off === undefined || (s.off === false && file === shared)) continue;
    return s.off === false ? null : { is: s.off === true ? "off" : "unsure", file };
  }
  return null;
}
/** Why risky steps are not checked and questions wait, and what the person can do. */
export const hooksOffWhy = (h: HooksOff): string => h.is === "off" ? `Claude Code's setting disableAllHooks is on, so risky steps are not checked and no question is refused while you are away. To change that, set it to false in ${h.file}. APAD leaves it alone.`
  : h.is === "managed" ? `Your organisation's settings for Claude Code let nothing of APAD run in a session, so risky steps are not checked and no question is refused while you are away. Only whoever manages ${h.file} can change that.`
  : `APAD cannot tell whether risky steps are checked and questions are refused while you are away: in ${h.file}, Claude Code's settings cannot be read, or disableAllHooks is neither true nor false. Put that file right.`;
