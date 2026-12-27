// D111 done sound: APAD's Stop hook, injected into APAD-launched sessions via `claude --settings` next to the
// status-line wrapper and started the same way (`bun.exe '<this file>' <apad session id>`, server/usage.ts). Claude
// Code runs it when it has finished its turn and waits for the user. It marks <usage dir>/<id>.done with the
// current time (atomic; errors ignored), prints nothing and exits 0, so Claude Code carries on as without it. Another Stop
// hook may hold that end back: they run side by side, so the server finds out (turnmark.endOf), not this program.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { writeAtomic } from "./atomic";
import { hookFault, hookTestFault } from "./hookfault";
import { markTurn } from "./turnmark";

const id = process.argv[2] ?? "";
// the same folder as the status-line wrapper (server/statusline.ts)
const root = resolve(import.meta.dir, ".."), ps = join(root, "PERSONAL", "state");
const dir = process.env.APAD_USAGE_DIR || join(!existsSync(ps) && existsSync(join(root, "state")) ? join(root, "state") : ps, "usage");
try {
  let input = ""; try { input = await new Response(Bun.stdin.stream()).text(); } catch {} // the hook's JSON
  if (/^[A-Za-z0-9-]{1,64}$/.test(id)) {
    hookTestFault();
    const at = markTurn(dir, id, "Stop", input); // D131; the same time in both marks tells which end each one is about
    try { writeAtomic(join(dir, `${id}.done`), String(at)); } catch {} // a full disk, no access: this computer's
  }
} catch (e) { hookFault(dir, id, e); } // D123 G3: recorded; Claude Code carries on as without it
process.exit(0);
