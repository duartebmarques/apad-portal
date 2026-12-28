// D101 (k): the hook that lets a session's first prompt wait for its private notes. Injected into the sessions a user starts in a
// project whose notes sync, via `claude --settings`, and started like the done hook (`bun.exe '<this file>' <apad session id>`,
// server/usage.ts), at a start, a resume and a /clear. Claude Code holds the prompt, not the terminal, until it ends. It ends
// at the latest WAIT ms after the session's start and exits 0 on every path, also without the server: then with what is known.
import { existsSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { hookFault, hookTestFault } from "./hookfault";
import { hookFlow } from "./hookmark";
import { pairsIn, PAIRS, startFile, startText, WAIT, waitFor } from "./notes-start";
import { limit } from "./testswitch";

const id = process.argv[2] ?? "", begun = Date.now();
// the same folder as the status-line wrapper (server/statusline.ts)
const root = resolve(import.meta.dir, ".."), ps = join(root, "PERSONAL", "state");
const dir = process.env.APAD_USAGE_DIR || join(!existsSync(ps) && existsSync(join(root, "state")) ? join(root, "state") : ps, "usage");
const notesFlow = hookFlow("hook-notes", dir, id);
try { // the hook's JSON is not read: nothing in it is needed
  if (/^[A-Za-z0-9-]{1,64}$/.test(id)) {
    hookTestFault();
    notesFlow.step("wait"); const s = await waitFor(startFile(dir, id), begun, limit(WAIT)); notesFlow.step("answer");
    if (s) writeSync(1 /* at once: what is still on its way when the program ends is lost on Windows */, JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: startText(s, pairsIn(s.folder, begun + limit(WAIT) + PAIRS)) } }));
  }
} catch (e) { hookFault(dir, id, e); } // D123 G3: recorded; Claude Code carries on as without it
process.exit(0);
