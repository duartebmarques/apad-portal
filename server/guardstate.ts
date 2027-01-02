// D146 (i): does a project have the playbook's guard (bin/route-gate, the "checks of risky steps" on the page), read from its hook settings alone:
// no process starts and nothing is written. Who switches it on: projectupdate.ts.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";

/** Where the guard's hook stands: the file `route-gate --install` writes, then the one a team may share. */
export const HOOK_FILE = ".claude/settings.local.json";
const FILES = [HOOK_FILE, ".claude/settings.json"];
/** on · old = it runs a copy that does not know that somebody can be away · gone = it runs a file that is not there · unsure = its command names that
 *  file in a way that cannot be followed here · none · unreadable = a settings file is no JSON object, so whether it is there cannot be said (and nobody writes into it). `at`: the copy it runs. */
export interface GuardSeen { is: "on" | "old" | "gone" | "unsure" | "none" | "unreadable"; at?: string; file?: string }

/** The script a hook's command names, as the shell puts the word together: quoted and bare pieces beside each other are one, `~` and the home and
 *  project folders are filled in, on Windows also in its own ways of writing them. null = it is no such hook; "" = it cannot be followed: another
 *  variable or a command stands in it somewhere. */
export function gateOf(h: any, dir: string, home = process.env.HOME || homedir(), win = process.platform === "win32"): string | null {
  const command = typeof h?.command === "string" ? h.command : "", direct = Array.isArray(h?.args), all = direct ? [command, ...h.args.map(String)] : [command];
  if (!all.some((t) => t.includes("route-gate"))) return null;
  let open = false; const KNOWN: Record<string, string> = { CLAUDE_PROJECT_DIR: dir, ...(direct ? {} : { HOME: home, USERPROFILE: home }) }; // without a shell only Claude Code's own is filled in
  const fill = (t: string) => t.replace(win ? /\$env:(\w+)|\$\{(\w+)\}|\$(\w+)|%(\w+)%|[$`]/gi : /\$\{(\w+)\}|\$(\w+)|[$`]/g, (m, ...g) => { const k = g.slice(0, win ? 4 : 2).find(Boolean) ?? ""; if (Object.hasOwn(KNOWN, k)) return KNOWN[k]; open = true; return m; });
  const bare = (t: string, first: boolean) => { const at = first && /^~(?=$|[\\/])/.test(t); if (first && !at && t.startsWith("~")) open = true; return (at ? home : "") + fill((at ? t.slice(1) : t).replace(/\\ /g, " ")); };
  const words = direct ? all.map(fill) : [...command.matchAll(/(?:"[^"]*"|'[^']*'|\\ |[^\s"';|&()<>])+/g)].map((w) => [...w[0].matchAll(/"([^"]*)"|'([^']*)'|((?:\\ |[^\s"'])+)/g)].map((m, i) => (m[3] !== undefined ? bare(m[3], !i) : m[1] !== undefined ? fill(m[1]) : m[2])).join(""));
  const at = words.find((w) => /(^|[\\/])route-gate$/.test(w)); if (!at) return "";
  const file = win ? at.replace(/^\/([a-z])(?=\/)/i, "$1:") : at; // Git Bash's way to write a drive
  return open && !existsSync(isAbsolute(file) ? file : join(dir, file)) ? "" : file;
}
const known = new Map<string, { key: string; knows: boolean }>();
/** Does this copy of it know the mode? null = it is not there. Read again only when its file changed. */
function knows(file: string): boolean | null {
  try {
    const s = statSync(file), key = `${s.mtimeMs}:${s.size}`, had = known.get(file); if (!s.isFile()) return null; if (had?.key === key) return had.knows;
    const k = readFileSync(file, "utf8").includes('"--unattended"'); known.set(file, { key, knows: k }); return k;
  } catch { return null; }
}
export function guardSeen(dir: string): GuardSeen {
  let bad: GuardSeen | null = null, worse: GuardSeen | null = null;
  for (const f of FILES) {
    let j: any; try { j = JSON.parse(readFileSync(join(dir, ...f.split("/")), "utf8").replace(/^\ufeff/, "").trim() || "{}"); } catch (e) { if ((e as any)?.code !== "ENOENT" && (e as any)?.code !== "ENOTDIR") bad ??= { is: "unreadable", file: f }; continue; }
    if (!j || typeof j !== "object" || Array.isArray(j)) { bad ??= { is: "unreadable", file: f }; continue; }
    const list = j.hooks?.PreToolUse;
    for (const e of Array.isArray(list) ? list : []) for (const h of Array.isArray(e?.hooks) ? e.hooks : []) {
      const at = gateOf(h, dir); if (at === null) continue;
      if (!at) { worse = { is: "unsure", file: f }; continue; }
      const file = isAbsolute(at) ? at : join(dir, at), k = knows(file); if (k) return { is: "on", at: file };
      if (worse?.is !== "unsure") worse ??= { is: k === null ? "gone" : "old", at: file };
    }
  }
  return worse ?? bad ?? { is: "none" };
}
/** Only for a message: the folder of the rules that copy belongs to, spelled as this system does (settings on Windows name it with "/"). */
export const rulesOf = (gate: string): string => normalize(dirname(dirname(gate)));
