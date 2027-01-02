// D121 Usage cutoff notes: APAD's PostToolUse and UserPromptSubmit hook, injected into every APAD-launched session
// (helpers too) via `claude --settings` and started the same way as the done hook (`bun.exe '<this file>' <apad session id>
// <event>`, server/usage.ts). It reads the account usage APAD keeps (<state>/usage-account.json beside the usage
// folder) and, once per threshold (85 %, 95 %) per window (5-hour, weekly) per session, tells Claude to record its
// resume point before the cutoff (server/cutoff.ts); it also hands over the server's note about the project's mockups in
// Penpot, once (D135, server/penpotnote.ts), and at a prompt that may ask to report a problem of APAD how that is done (D123 o), and at one
// that says nobody will answer, or that the person is back, it notes that for the project (D146, server/away.ts). Silent otherwise; it never blocks: exit 0 on every path.
import { existsSync, readFileSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { cutoffNote } from "./cutoff";
import { hookFault, hookTestFault } from "./hookfault";
import { hookFlow } from "./hookmark";
import { takeNote } from "./penpotnote";
import { markTurn, turnFile } from "./turnmark";

const EVENTS = ["PostToolUse", "UserPromptSubmit"];
const say = (event: string, text: string): never => {
  if (text && EVENTS.includes(event)) writeSync(1 /* at once: what is still on its way when the program ends is lost on Windows */, JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } }));
  process.exit(0);
};

const [id = "", event = "", packed] = process.argv.slice(2);
// the same folder as the status-line wrapper, the done hook and the artifact hook
const root = resolve(import.meta.dir, ".."), ps = join(root, "PERSONAL", "state");
const usageDir = process.env.APAD_USAGE_DIR || join(!existsSync(ps) && existsSync(join(root, "state")) ? join(root, "state") : ps, "usage");
const cutoffFlow = hookFlow("hook-cutoff", usageDir, id);
try {
  let input = ""; try { input = await new Response(Bun.stdin.stream()).text(); } catch {} // the hook's JSON
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) say(event, "");
  hookTestFault(); cutoffFlow.step("answer");
  if (EVENTS.includes(event)) markTurn(usageDir, id, event, input); // D131: the session works
  const penpot = EVENTS.includes(event) ? takeNote(dirname(usageDir), id)?.text ?? "" : ""; // D135: what the user changed in Penpot
  let hint = ""; if (event === "UserPromptSubmit") { let j: any = null; try { j = JSON.parse(input); } catch {} const R = await import("./reportend" /* only here: this program also runs after every tool */); hint = R.atPrompt(usageDir, id, j ?? {}, R.readFacts(packed, join(import.meta.dir, "moved.json")).repos); // D123 (o)
    try { const A = await import("./away"); hint = [A.awayAtPrompt(j ?? {}, process.env, Date.now(), A.toldFile(turnFile(usageDir, id))), hint].filter(Boolean).join("\n\n"); } catch (e) { hookFault(usageDir, id, e); } } // D146: the person's words say that nobody will answer, or that they are back
  let account: unknown = null;
  try { account = JSON.parse(readFileSync(join(dirname(usageDir), "usage-account.json"), "utf8")); } catch { say(event, [penpot, hint].filter(Boolean).join("\n\n")); }
  say(event, [cutoffNote(account, usageDir, id), penpot, hint].filter(Boolean).join("\n\n"));
} catch (e) { hookFault(usageDir, id, e); say(event, ""); } // D123 G3: recorded, silent as before
