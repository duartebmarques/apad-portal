// D121 Usage cutoff notes: APAD's PostToolUse and UserPromptSubmit hook, injected into every APAD-launched session
// (helpers too) via `claude --settings` and started the same way as the done hook (`bun.exe '<this file>' <apad session id>
// <event>`, server/usage.ts). It reads the account usage APAD keeps (<state>/usage-account.json beside the usage
// folder) and, once per threshold (85 %, 95 %) per window (5-hour, weekly) per session, tells Claude to record its
// resume point before the cutoff (server/cutoff.ts). Silent otherwise; it never blocks: exit 0 on every path.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { cutoffNote } from "./cutoff";
import { hookFault, hookTestFault } from "./hookfault";

const EVENTS = ["PostToolUse", "UserPromptSubmit"];
const say = (event: string, text: string): never => {
  if (text && EVENTS.includes(event)) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } }));
  process.exit(0);
};

const [id = "", event = ""] = process.argv.slice(2);
// the same folder as the status-line wrapper, the done hook and the artifact hook
const root = resolve(import.meta.dir, ".."), ps = join(root, "PERSONAL", "state");
const usageDir = process.env.APAD_USAGE_DIR || join(!existsSync(ps) && existsSync(join(root, "state")) ? join(root, "state") : ps, "usage");
try {
  try { await new Response(Bun.stdin.stream()).arrayBuffer(); } catch {} // the hook's JSON: not needed, read so the writer never blocks
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) say(event, "");
  hookTestFault();
  let account: unknown = null;
  try { account = JSON.parse(readFileSync(join(dirname(usageDir), "usage-account.json"), "utf8")); } catch { say(event, ""); }
  say(event, cutoffNote(account, usageDir, id));
} catch (e) { hookFault(usageDir, id, e); say(event, ""); } // D123 G3: recorded, silent as before
