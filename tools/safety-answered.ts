// For a page test or the tour: the question "Keep my work safe?" (D138) was answered before, so its card does not stand on the
// start page or resize a terminal mid-test. Nothing on but the copies of published pages. A folder that has its own answers keeps them.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setConfigValues } from "../server/config";

export function safetyAnswered(state: string, config: string) {
  const kept = join(dirname(state), "notes", "portal.json");
  if (!existsSync(kept)) { mkdirSync(dirname(kept), { recursive: true }); writeFileSync(kept, JSON.stringify({ v: 1, on: false, declined: true, projects: {}, results: {} })); }
  const accounts = join(state, "safety.json"); if (!existsSync(accounts)) { mkdirSync(state, { recursive: true }); writeFileSync(accounts, JSON.stringify({ pending: [], accounts: { pages: "" } })); } // the yes for the pages came before any sign-in
  if (!existsSync(config)) return; const text = readFileSync(config, "utf8");
  for (const [k, sec, v] of [["project_gate", "Projects", "new"], ["project_backup", "GitHub", "no"], ["artifact_copies", "GitHub", "yes"]]) if (!new RegExp(`^- ${k}: *\\S`, "m").test(text)) setConfigValues(config, k, [v], sec);
}
