// D131 What a session is doing: working, waiting for an answer, or finished. Claude Code's own hooks say it, never the
// terminal's text: each writes one small mark, <usage dir>/<id>.turn, and the server reads it (server/sessions.ts).
// Written by cutoffhook.ts (a prompt sent, a tool done), donehook.ts (the turn ended) and turnhook.ts (the rest).
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** work = Claude works · ask = it waits for an answer (what: a permission, a question, a plan) · done = its turn ended by
 *  itself (what: "error" = an error of the service ended it) · idle = the user stopped it, so nobody has to be told */
export type TurnState = "work" | "ask" | "done" | "idle";
export type TurnWhat = "permission" | "question" | "plan" | "error";
export interface Turn { s: TurnState; at: number; what?: TurnWhat; /** the tool asked about, and the agent that asks ("" = the session itself) */ tool?: string; agent?: string }
const STATES = ["work", "ask", "done", "idle"], WHATS = ["permission", "question", "plan", "error"];

/** Claude Code shows a warning that holds the session's start when its settings name a hook event it does not know, so the
 *  hooks are given only from the version on that knows all of them (`Interrupt` is the newest). Below it: no state shown. */
export const TURN_MIN = [2, 1, 335];
export function turnsKnown(version: string | null | undefined): boolean {
  const v = version?.match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number); if (!v) return false;
  const i = v.findIndex((n, k) => n !== TURN_MIN[k]); return i < 0 || v[i] > TURN_MIN[i];
}
/** The events turnhook.ts is run for (the others have a hook of APAD's already), with their matcher. */
export const TURN_EVENTS: [string, string?][] = [["PermissionRequest", "*"], ["Notification", "permission_prompt|elicitation_dialog|elicitation_url_dialog"], ["PostToolUseFailure", "*"], ["Interrupt"], ["StopFailure"]];

const WHAT: Record<string, TurnWhat> = { AskUserQuestion: "question", ExitPlanMode: "plan" };
const str = (x: unknown) => (typeof x === "string" ? x.slice(0, 200) : "");
/** The mark after a hook event, null = the one that is there stays. */
export function nextTurn(cur: Turn | null, event: string, input: Record<string, unknown>, now: number): Turn | null {
  const agent = str(input.agent_id), tool = str(input.tool_name), asks = cur?.s === "ask";
  switch (event) {
    case "UserPromptSubmit": return { s: "work", at: now };
    // a tool that ended answers the question it asked; another one running beside it does not, and an agent in the
    // background says nothing about the session's own turn
    case "PostToolUse": case "PostToolUseFailure": return asks ? (cur!.agent ?? "") === agent && cur!.tool === tool ? { s: "work", at: now } : null : agent || cur?.s === "work" ? null : { s: "work", at: now };
    case "PermissionRequest": return { s: "ask", at: now, what: WHAT[tool] ?? "permission", tool, agent };
    // comes seconds after the dialog: says again what is asked (the answer to an earlier one may have cleared it)
    case "Notification": return asks ? { ...cur!, at: now } : { s: "ask", at: now, what: str(input.notification_type).startsWith("elicitation") ? "question" : "permission", tool: "", agent: "" };
    case "Stop": return { s: "done", at: now };
    case "StopFailure": return { s: "done", at: now, what: "error" };
    case "Interrupt": return { s: "idle", at: now };
  }
  return null;
}

export const turnFile = (dir: string, id: string) => join(dir, `${id}.turn`);
export function readTurn(file: string): Turn | null {
  try {
    const j = JSON.parse(readFileSync(file, "utf8"));
    if (!STATES.includes(j?.s) || !Number.isFinite(j.at)) return null;
    return { s: j.s, at: j.at, ...(WHATS.includes(j.what) ? { what: j.what } : {}), tool: str(j.tool), agent: str(j.agent) };
  } catch { return null; }
}
/** A hook's whole part in it; a disk that is full or cannot be written is this computer's matter, never Claude Code's. */
export function markTurn(dir: string, id: string, event: string, stdin: string): void {
  let input: Record<string, unknown> = {}; try { const j = JSON.parse(stdin); if (j && typeof j === "object") input = j; } catch {}
  const f = turnFile(dir, id), next = nextTurn(readTurn(f), event, input, Date.now()); if (!next) return;
  const t = `${f}.${process.pid}.tmp`;
  try { writeFileSync(t, JSON.stringify(next)); renameSync(t, f); } catch { try { rmSync(t, { force: true }); } catch {} }
}
