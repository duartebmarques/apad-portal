// D146 (h): while nobody is here, what Claude Code itself would ask the person (a permission, a question with choices, a plan, and what another
// hook wants asked) is refused through its PermissionRequest hook (server/turnhook.ts), so that the session goes on instead of waiting.
// It can only refuse: the answer is made of fixed words, nothing of the hook's input gets into it, and there is no way here to one that permits.
// A refusal that could not be counted is not given (the dialog then stays, as without APAD): the count is what ends a session that asks for ever.
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, rmSync, statSync } from "node:fs";
import { awayOf, projectOf } from "./away";
import { readTurn, turnFile } from "./turnmark";

/** So often the same is asked for, and so often anything, until who asks is stopped: counted in one turn of the session, and over the whole life of a helper. */
export const SAME = 3, MANY = 30;
/** The refusals so far, one line each. The name ends with the mark's: it goes with it when the session ends (turnmark.ts closeTurn). */
export const refusedFile = (dir: string, id: string) => `${turnFile(dir, id)}.refused`;
const FILE_MAX = 256 * 1024;

const WHO = "APAD: the user is away and nobody can answer, so this was refused instead of waiting. ";
const REST = "Do not reach the same effect another way. Go on with the other work, and name what was refused in your report. If nothing is left that needs no answer, end your turn and say so.";
const SAY: Record<string, string> = {
  AskUserQuestion: `${WHO}Take the choice that can be undone, or leave this step; write the question and what you chose into your report. ${REST}`,
  ExitPlanMode: `${WHO}Nobody can approve the plan, so start nothing of it: put the plan into your report and end your turn.`,
};
const AGAIN = " You were refused this before: ask for it once more and you are stopped.", LAST = " You were refused many times: ask for anything once more and you are stopped.";
const sum = (x: unknown) => createHash("sha256").update(JSON.stringify(x) ?? "").digest("hex").slice(0, 16);
/** What is asked for, without the words around it: a command asked for again with another description is the same one. */
const asked = (tool: string, i: any) => sum(tool === "ExitPlanMode" ? [tool] : [tool, typeof i?.command === "string" ? i.command : i ?? null]);

/** What the hook answers, or null: the person is there, and it says nothing. `stop`: the answer also ends the turn of who asks, and why: the same too often, or too many things. Throws when it cannot count. */
export function refuse(dir: string, id: string, input: Record<string, unknown>, env: Record<string, string | undefined> = process.env, now = Date.now()): { answer: string; stop: "same" | "many" | null } | null {
  const folder = projectOf(input, env); if (!folder || !awayOf(folder, now)) return null;
  const tool = typeof input.tool_name === "string" ? input.tool_name : "", agent = typeof input.agent_id === "string" && input.agent_id ? sum(input.agent_id) : "-", key = asked(tool, input.tool_input);
  const file = refusedFile(dir, id), since = agent === "-" ? readTurn(turnFile(dir, id))?.from ?? 0 : 0;
  try { if (statSync(file).size > FILE_MAX) rmSync(file); } catch {}
  appendFileSync(file, `${now} ${agent} ${key}\n`, { mode: 0o600 }); // one short line at once: hooks of one step run side by side
  const mine = readFileSync(file, "utf8").split("\n").map((l) => l.split(" ")).filter((l) => l[1] === agent && Number(l[0]) >= since), same = mine.filter((l) => l[2] === key).length;
  const stop = same >= SAME ? "same" : mine.length >= MANY ? "many" : null;
  const message = (Object.hasOwn(SAY, tool) ? SAY[tool] : `${WHO}Leave this step. ${REST}`) + (stop ? "" : same === SAME - 1 ? AGAIN : mine.length === MANY - 1 ? LAST : "");
  return { stop, answer: JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message, ...(stop ? { interrupt: true } : {}) } } }) };
}
