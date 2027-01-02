// D131: the hook that tells the portal a session waits for an answer or was stopped (events: turnmark.TURN_EVENTS). Injected
// into APAD-launched sessions via `claude --settings` and started like the done hook (`bun.exe '<this file>' <apad session
// id> <event>`, server/usage.ts). Prints nothing and exits 0: Claude Code asks and goes on as without it. One exception:
// while nobody is here (D146) what would be asked is refused (server/awayask.ts); nothing it prints ever permits anything.
import { existsSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { hookFault, hookTestFault } from "./hookfault";
import { hookFlow } from "./hookmark";
import { markTurn } from "./turnmark";

const [id = "", event = ""] = process.argv.slice(2);
// the same folder as the status-line wrapper (server/statusline.ts)
const root = resolve(import.meta.dir, ".."), ps = join(root, "PERSONAL", "state");
const dir = process.env.APAD_USAGE_DIR || join(!existsSync(ps) && existsSync(join(root, "state")) ? join(root, "state") : ps, "usage");
/** Refuses the question when nobody is here; gives the event to note. Whatever fails here leaves the question to the person, as without it. */
async function answer(stdin: string): Promise<string> {
  try {
    let input = {}; try { const j = JSON.parse(stdin); if (j && typeof j === "object") input = j; } catch {}
    const no = (await import("./awayask" /* only here: this program runs for other events too */)).refuse(dir, id, input); if (!no) return "PermissionRequest";
    writeSync(1 /* at once: what is still on its way when the program ends is lost on Windows */, no.answer); return no.stop === "same" ? "Halted" : no.stop ? "HaltedMany" : "Refused";
  } catch (e) { hookFault(dir, id, e); return "PermissionRequest"; }
}
const turnFlow = hookFlow("hook-turn", dir, id);
try {
  let input = ""; try { input = await new Response(Bun.stdin.stream()).text(); } catch {}
  if (/^[A-Za-z0-9-]{1,64}$/.test(id)) { hookTestFault(); turnFlow.step("mark"); markTurn(dir, id, event === "PermissionRequest" ? await answer(input) : event, input); }
} catch (e) { hookFault(dir, id, e); } // D123 G3: recorded; Claude Code carries on as without it
process.exit(0);
