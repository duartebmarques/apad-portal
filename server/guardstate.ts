// D146 (i): does a project have the playbook's guard (bin/route-gate, the "checks of risky steps" on the page), read from its hook settings alone:
// no process starts and nothing is written. Who switches it on: projectupdate.ts.
import { readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

/** Where the guard's hook stands: the file `route-gate --install` writes, then the one a team may share. */
export const HOOK_FILE = ".claude/settings.local.json";
const FILES = [HOOK_FILE, ".claude/settings.json"];
/** on · old = it runs a copy that does not know that somebody can be away · gone = it runs a file that is not there · none · unreadable = a settings
 *  file is no JSON object, so whether it is there cannot be said (and nobody writes into it). `at`: the copy it runs. */
export interface GuardSeen { is: "on" | "old" | "gone" | "none" | "unreadable"; at?: string; file?: string }

/** The script a hook's command names; its path may stand between quotes and hold spaces. */
function gateOf(h: any): string | null {
  const command = typeof h?.command === "string" ? h.command : "", words: string[] = Array.isArray(h?.args) ? [command, ...h.args.map(String)] : [...command.matchAll(/"([^"]*)"|'([^']*)'|((?:\\ |[^\s"'])+)/g)].map((m) => m[1] ?? m[2] ?? m[3].replace(/\\ /g, " "));
  return words.find((w) => /(^|[\\/])route-gate$/.test(w)) ?? (command.includes("route-gate") ? "" : null);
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
      const at = gateOf(h); if (at === null) continue;
      const p = at.replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, () => dir), file = isAbsolute(p) ? p : join(dir, p), k = at ? knows(file) : false;
      if (k) return { is: "on", at: file };
      worse ??= k === null ? { is: "gone", at: file } : { is: "old", at: at ? file : undefined };
    }
  }
  return worse ?? bad ?? { is: "none" };
}
/** Only for a message: the folder of the rules that copy belongs to. */
export const rulesOf = (gate: string): string => dirname(dirname(gate));
