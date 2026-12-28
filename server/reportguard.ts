// D123 (o): APAD's hook before a tool runs (PreToolUse), in every session APAD starts, injected via `claude --settings` and
// started like the done hook (`bun.exe '<this file>' <apad session id> <facts>`, server/usage.ts). It allows the one command that
// hands a problem of APAD over (report-ask.ts) without a question, exactly that one, and refuses what would post to the
// issues of APAD or its playbook, read APAD's sign-in or call the requests that lead to a post (postguard.ts). Everything
// else goes its normal way, unsaid. When it fails inside, a call that names one of the repositories is refused.
import { existsSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { hookFault, hookTestFault } from "./hookfault";
import { hookFlow } from "./hookmark";
import { apadCheckout, names, refusal, type Refusal } from "./postguard";
import { isAskCommand } from "./report-ask";
import { HOW, markRefused, readFacts } from "./reportend";

const [id = "", packed] = process.argv.slice(2);
// the same folder as the status-line wrapper (server/statusline.ts)
const root = resolve(import.meta.dir, ".."), ps = join(root, "PERSONAL", "state");
const dir = process.env.APAD_USAGE_DIR || join(!existsSync(ps) && existsSync(join(root, "state")) ? join(root, "state") : ps, "usage");
const answer = (permissionDecision: "allow" | "deny", permissionDecisionReason: string) =>
  toolFlow.step("answer") ?? writeSync(1 /* at once: what is still on its way when the program ends is lost on Windows */, JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason } }));
const WHY: Record<Refusal | "unsure", (own?: string) => string> = {
  post: (own = "") => `Not run: only the user posts to APAD's GitHub issues, on APAD's page, after seeing the whole report. To hand the problem over, ${HOW()}${own ? ` To answer an issue as its maintainer, in ${own}: ./apad reports comment <number, or playbook#number> --text-file <file>. It shows the text; the maintainer's yes to that text comes first, then --yes with the code shown beside it posts it.` : ""}`,
  route: () => `Not run: only the user's own page may ask APAD to show or send a problem report. To hand a problem over, ${HOW()}`,
  sign: () => "Not run: this reads the sign-in of APAD's page, which is the user's alone. Nothing a session needs lies there.",
  unsure: () => `Not run: this names APAD's GitHub repository and APAD could not tell what it does. Do it in smaller steps. To report a problem of APAD, ${HOW()}`,
};
const toolFlow = hookFlow("hook-tool", dir, id), facts = readFacts(packed, join(import.meta.dir, "moved.json")); let j: any = null;
try {
  let input = ""; try { input = await new Response(Bun.stdin.stream()).text(); } catch {}
  j = JSON.parse(input); hookTestFault(); toolFlow.step("judge");
  const command = j?.tool_input?.command, tool = String(j?.tool_name ?? "");
  if (typeof command === "string" && /^(Bash|PowerShell)$/.test(tool) && isAskCommand(command)) answer("allow", "APAD's own command: it only hands the request over");
  else {
    const state = resolve(dir, ".."), cwd = typeof j?.cwd === "string" ? j.cwd : process.cwd(), no = refusal({ repos: facts.repos, port: facts.port, keys: [join(state, "token"), join(state, "url"), ...(facts.key ? [facts.key] : [])], program: root, cwd, env: process.env, win: process.platform === "win32" }, tool, j?.tool_input);
    if (no) { if (no !== "sign" && /^[A-Za-z0-9-]{1,64}$/.test(id)) markRefused(dir, id); answer("deny", WHY[no](no === "post" ? apadCheckout(facts.repos, cwd) : "")); }
  }
} catch (e) { hookFault(dir, id, e); if (names(facts, j?.tool_input)) answer("deny", WHY.unsure()); } // recorded; without the name the tool goes its normal way
process.exit(0);
