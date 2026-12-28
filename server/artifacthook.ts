// Artifact copies: APAD's PostToolUse hook, injected into APAD-launched sessions via `claude --settings` beside the
// done sound's Stop hook and started the same way (`bun.exe '<this file>' <apad session id>`, server/usage.ts). Claude Code
// runs it after an artifact publish (matcher: server/usage.ts TOOL_MATCHER). It hands the call to the APAD server
// through files — <usage dir>/<id>.artifacts/<time>-<pid>.req.json (0600, written atomically) — waits for the server's
// <same>.ans.json (at most 20 s), and gives its text to Claude as `additionalContext`. No answer in time: the server's
// interim <same>.ack.json, else a line that the copy is still being made. A call that is not a successful publish (an
// error answer, a shape it cannot read) writes nothing; one it could not hand over is said and recorded. It never fails the tool call: exit 0 in every case. No token,
// port or portal key is known here.
import { existsSync, mkdirSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { readHook } from "./artifacts";
import { limit, testSwitch } from "./testswitch";
import { writeAtomic } from "./atomic";
import { hookFault, hookTestFault } from "./hookfault";
import { hookFlow } from "./hookmark";

const WAIT_MS = Number(testSwitch("APAD_TEST_ARTIFACT_WAIT_MS")) || limit(20_000);
const STILL = "APAD is still making its copy of this artifact. Once made it is listed in the APAD portal (APAD menu → Published pages), with its link to your private GitHub repository.";
const LOST = "APAD made no copy of this artifact: it could not write to its folder on this computer (is the disk full?). Publish it again, and a copy is made.";
const say = (text: string): never => {
  if (text) writeSync(1 /* at once: what is still on its way when the program ends is lost on Windows */, JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: text } }));
  process.exit(0);
};
const textOf = (f: string): string | null => { try { const j = JSON.parse(readFileSync(f, "utf8")); return typeof j?.text === "string" ? j.text : null; } catch { return null; } };

/** An answer that was read counts, also when Windows does not let go of its file: the server sweeps it later. */
const drop = (base: string) => { for (const x of ["ans", "ack"]) try { rmSync(`${base}.${x}.json`, { force: true }); } catch {} };

// the same folder as the status-line wrapper and the done hook
const root = resolve(import.meta.dir, ".."), ps = join(root, "PERSONAL", "state");
const usageDir = process.env.APAD_USAGE_DIR || join(!existsSync(ps) && existsSync(join(root, "state")) ? join(root, "state") : ps, "usage");
const id = process.argv[2] ?? "";
const handFlow = hookFlow("hook-artifact", usageDir, id);
try {
  let raw = ""; try { raw = await new Response(Bun.stdin.stream()).text(); } catch {}
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) say("");
  hookTestFault();
  let h: unknown = null; try { h = JSON.parse(raw); } catch {}
  if (!readHook(h)) say("");
  handFlow.step("hand-over"); const dir = join(usageDir, `${id}.artifacts`);
  const base = join(dir, `${Date.now()}-${process.pid}`);
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); writeAtomic(`${base}.req.json`, raw); } catch (e) { hookFault(usageDir, id, e); say(LOST); }
  handFlow.step("wait"); const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    const t = textOf(`${base}.ans.json`);
    if (t !== null) { drop(base); say(t); }
    await Bun.sleep(200);
  }
  handFlow.step("answer"); const ack = textOf(`${base}.ack.json`); // the server picked it up and recorded it here; GitHub is slow
  drop(base);
  say(ack || STILL);
} catch (e) { hookFault(usageDir, id, e); say(""); } // D123 G3: recorded, and the tool call never fails
