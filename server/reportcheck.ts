// D123 (o) Check APAD: where the guard before a tool (reportguard.ts) is missing, as far as APAD can know. null = nothing known.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config";
import { reportGuardCommand, claudeDir } from "./usage";

export function guardOff(cfg: Config, state: string, command = reportGuardCommand("x", "")): string | null {
  const read = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } }, could = "nothing keeps sessions from posting a problem report of APAD without your yes: ";
  if (!command) return `${could}the path of the APAD folder holds a ', so APAD cannot look at what a session runs. Rename that folder`;
  if (read(join(claudeDir(cfg), "settings.json"))?.disableAllHooks === true) return `${could}hooks are switched off in Claude Code's settings (disableAllHooks), and APAD looks at what a session runs through one`;
  const list = read(join(state, "sessions.json")), all: any[] = Array.isArray(list) ? list : Array.isArray(list?.sessions) ? list.sessions : [];
  const n = all.filter((s) => s?.state === "live" && s.mode !== "task" && Array.isArray(s.dropped) && s.dropped.includes("usage capture")).length;
  return n ? `${could}${n === 1 ? "one running session was" : `${n} running sessions were`} started without what APAD adds, since Claude Code did not take it` : null;
}
