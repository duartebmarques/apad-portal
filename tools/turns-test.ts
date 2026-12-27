// bun tools/turns-test.ts [-v] — D131 what a session is doing (server/turnmark.ts, turnhook.ts), both systems, headless,
// ~5 s: the rule after each hook event, the Claude Code versions that get the hooks, the hook programs themselves, and a
// server that shows what a session's own hooks said. One line per check; selftest phase `turns` reads them.
import "./help";
import { checker } from "./suite";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quietNetSelf, WIN } from "../server/os";
import { limitOf, markTurn, nextTurn, readTurn, TURN_ERRORS, turnFile, turnsKnown, turnText, type Turn } from "../server/turnmark";
import { limitReset } from "../server/usage";
import { sayText, takeOut } from "../server/say";
import { startTestServer } from "./test-server";
import { until } from "./wait";
await quietNetSelf(); // D109

const results: boolean[] = [];
const check = checker("turns", results);
/** Its sessions end first: a server ended hard on Windows leaves their programs running in the folder that is deleted next. */
const stop = async () => { const s = srv; if (!s) return; srv = null; const h = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
  try { for (const x of ((await (await fetch(`${s.base}/api/sessions`, { headers: h })).json()) as any).sessions) await fetch(`${s.base}/api/sessions/${x.id}/kill`, { method: "POST", headers: h }); await fetch(`${s.base}/api/stop`, { method: "POST", headers: h, body: "{}" }); } catch {}
  if (!await until(() => s.proc.exitCode !== null || s.proc.signalCode !== null, 10_000)) s.proc.kill("SIGKILL"); await s.proc.exited; };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-turns-test-"))), ROOT = join(import.meta.dir, "..");
let srv: Awaited<ReturnType<typeof startTestServer>> | null = null, ws: WebSocket | null = null;
try {
  { // the rule: a run of events → the state after each
    const run = (...ev: [string, Record<string, unknown>?][]) => { let c: Turn | null = null, n = 0; return ev.map(([e, i]) => { c = nextTurn(c, e, i ?? {}, ++n) ?? c; return c ? c.s + (c.what ? `:${c.what}` : "") : "-"; }).join(" "); };
    const bash = { tool_name: "Bash" }, got = [
      run(["UserPromptSubmit"], ["PermissionRequest", bash], ["Notification", { notification_type: "permission_prompt" }], ["PostToolUse", bash], ["Stop"]),
      run(["PermissionRequest", { tool_name: "AskUserQuestion" }], ["PostToolUse", { tool_name: "AskUserQuestion" }], ["PermissionRequest", { tool_name: "ExitPlanMode" }], ["Interrupt"]),
      run(["PermissionRequest", bash], ["PostToolUse", { tool_name: "Read" }], ["PostToolUse", { ...bash, agent_id: "a1" }], ["StopFailure"]), // another tool, an agent's tool: still asked
      run(["PermissionRequest", { ...bash, agent_id: "a1" }], ["PostToolUse", bash], ["PostToolUse", { ...bash, agent_id: "a1" }]), // an agent asks: only its own tool answers
      run(["PermissionRequest", bash], ["PostToolUseFailure", bash]),
      run(["Stop"], ["PostToolUse", { ...bash, agent_id: "a1" }], ["Notification", { notification_type: "elicitation_dialog" }])];
    const want = ["work ask:permission ask:permission work done", "ask:question work ask:plan idle", "ask:permission ask:permission ask:permission done:error", "ask:permission ask:permission work", "ask:permission work", "done done ask:question"];
    check("a prompt → working; a permission, a question, a plan → waiting, until that tool ends; the end of the turn, an error, a stop by the user", JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  }
  { // the end of what is asked, where no tool of that name ends: seconds after the question → the state
    const T = 1e12, ends = (ask: [string, Record<string, unknown>], ...ev: [number, string, Record<string, unknown>][]) => { let c = nextTurn({ s: "work", at: T - 9e3, from: T - 9e3 }, ask[0], ask[1], T)!; return ev.map(([sec, e, i]) => { c = nextTurn(c, e, i, T + sec * 1e3) ?? c; return c.s + (c.from === T - 9e3 ? "" : " (from lost)"); }).join(" "); };
    const N = (notification_type: string) => ({ notification_type }), form: [string, Record<string, unknown>] = ["Notification", N("elicitation_dialog")], net: [string, Record<string, unknown>] = ["Notification", N("permission_prompt")], perm = (agent_id?: string): [string, Record<string, unknown>] => ["PermissionRequest", { tool_name: "Bash", agent_id }];
    const tool = (tool_name: string, duration_ms?: unknown, agent_id?: string) => ({ tool_name, duration_ms, agent_id }), helpers = { background_tasks: [{ type: "subagent", status: "running" }] };
    const got = [ends(form, [5, "Notification", N("elicitation_response")]), ends(form, [5, "Notification", N("elicitation_complete")]), ends(form, [5, "PostToolUse", tool("Read")], [6, "PostToolUse", tool("mcp__x__form")]), ends(form, [5, "PostToolUseFailure", tool("mcp__x__form", 5e3, "a1")]),
      // one that began after the form is another one, however long it ran
      ends(form, [5, "PostToolUse", tool("mcp__y__read", 100, "a1")], [60, "PostToolUseFailure", tool("mcp__y__read", 59e3)], [61, "PostToolUse", tool("mcp__x__form", 62e3)]),
      ends(net, [5, "Notification", N("elicitation_response")], [6, "PostToolUse", tool("mcp__x__form")], [7, "PostToolUse", tool("Bash", 1, "a1")]), ends(perm(), [5, "Notification", N("elicitation_response")]),
      // the asker's other tools: one that ran beside the question says nothing, however late it ends; one that began well after it does
      ends(perm("a1"), [3, "PostToolUse", tool("Read", 100, "a1")], [60, "PostToolUse", tool("WebFetch", 59e3, "a1")], [61, "PostToolUse", tool("Read", undefined, "a1")], [62, "PostToolUse", tool("Read", "1", "a1")], [63, "PostToolUse", tool("Read", 100, "a2")], [64, "PostToolUse", tool("Read", 100)], [65, "Stop", helpers], [66, "PostToolUse", tool("Read", 100, "a1")]),
      ends(perm(), [60, "PostToolUse", tool("Read", 100, "a1")], [61, "PostToolUseFailure", tool("Read", 100)]),
      ends(perm("a1"), [5, "SubagentStop", { agent_id: "a2" }], [6, "Stop", helpers], [7, "SubagentStop", { agent_id: "a1" }]), ends(perm(), [5, "SubagentStop", { agent_id: "a1" }])];
    const want = ["work", "work", "ask work", "work", "ask ask work", "ask ask work", "ask", "ask ask ask ask ask ask ask work", "ask work", "ask ask work", "ask"];
    check("a form is over when its answer is sent or its tool ends, a question refused elsewhere when who asked begins another tool well after it or ends; nothing else running beside it ends either, a connected tool that began after a form neither", JSON.stringify(got) === JSON.stringify(want) && nextTurn({ s: "done", at: 1 }, "SubagentStop", { agent_id: "a1" }, 2) === null && nextTurn({ s: "done", at: 1 }, "Notification", N("elicitation_response"), 2) === null, JSON.stringify(got)); }
  // the words, by the inputs Claude Code documents for its hooks (code.claude.com/docs/en/hooks)
  const ask = (tool_name: string, tool_input: unknown, more = {}) => nextTurn(null, "PermissionRequest", { tool_name, tool_input, ...more }, 5)!, asked = (tool: string, input: unknown, more = {}) => turnText(ask(tool, input, more))!.join(" / ");
  const Q = (question: unknown, ...labels: unknown[]) => ({ question, header: "H", options: labels.map((label) => ({ label, description: "D" })), multiSelect: false });
  { const two = ask("AskUserQuestion", { questions: [Q("Which framework?", "React", "Vue"), Q("Which\nof these files, in full?", "a.ts", "b.ts", "c.ts")] });
    const note = (notification_type: string, message?: string) => turnText(nextTurn(null, "Notification", { notification_type, message }, 5)!)!.join(" / ");
    const got = [asked("ExitPlanMode", { plan: "Intro\n\n## Refactor the sign-in.\n1. Extract\n## Later", planFilePath: "/x/p.md" }), asked("ExitPlanMode", { plan: "just do it" }), asked("Bash", { command: "npm test\nrm x", description: "Run test suite" }), asked("Bash", { command: "\nnpm test\nrm x" }), asked("PowerShell", { command: "Get-Item x" }),
      asked("Edit", { file_path: "/home/u/proj/src/a b.ts" }, { cwd: "/home/u/proj" }), asked("Write", { file_path: "C:\\proj\\src\\i.ts" }, { cwd: "C:\\proj" }), asked("Write", { file_path: "/home/u/.profile" }, { cwd: "/home/u/proj" }), asked("NotebookEdit", { notebook_path: "/p/n.ipynb" }, { cwd: "/p/" }),
      asked("WebFetch", { url: "https://example.com/a?b=c", prompt: "p" }), asked("WebSearch", { query: "q" }), asked("mcp__x__make", { command: "no shell" }), note("permission_prompt", "Claude needs your permission"), note("elicitation_dialog", "Your name for the form?"), note("elicitation_url_dialog")];
    const want = ["The session has a plan: Refactor the sign-in. May it start?", "The session has a plan. May it start?", "May the session run a command? Run test suite", "May the session run a command? npm test", "May the session run a command? Get-Item x", "May the session change src/a b.ts?", "May the session change src/i.ts?", "May the session change /home/u/.profile?", "May the session change n.ipynb?",
      "May the session open https://example.com/a?b=c?", "May the session use WebSearch?", "May the session use mcp__x__make?", "The session needs your permission to go on.", "Your name for the form?", "A connected tool asks you something."];
    check("what is asked, in words: each question of a call whole and with its choices; a plan by its first heading; a permission as a sentence by its tool; what has only a notification by that", JSON.stringify(got) === JSON.stringify(want) && JSON.stringify([two.text, two.choices, two.cut]) === JSON.stringify([["Which framework?", "Which\nof these files, in full?"], [["React", "Vue"], ["a.ts", "b.ts", "c.ts"]], null].map((x) => x ?? undefined)), JSON.stringify([got, two])); }
  { const long = "word ".repeat(900).trim(), glued = `${"a ".repeat(990)}${"K".repeat(60)} end?`, five = ask("AskUserQuestion", { questions: Array.from({ length: 5 }, (_, i) => Q(`${i} ${long}`, ...Array.from({ length: 6 }, () => "L".repeat(500)))) }), whole = ask("AskUserQuestion", { questions: [Q(`${"w".repeat(1998)} ?`)] });
    const odd: unknown[] = [undefined, null, 7, "x", [], {}, { questions: null }, { questions: "x" }, { questions: [] }, { questions: [null] }, { questions: [7] }, { questions: [{ question: 7 }] }, { questions: [Q("Fine?"), Q("")] }], said = odd.map((x) => asked("AskUserQuestion", x)), shapes = ask("AskUserQuestion", { questions: [{ question: "Fine?", options: "x" }, { question: "Too?", options: [null, 7, { label: 7 }, { label: "ok" }] }] });
    const wild = odd.flatMap((x) => [asked("ExitPlanMode", x), asked("Bash", x), asked("Edit", x), asked("WebFetch", x)]).filter((x) => !["The session has a plan. May it start?", "May the session use Bash?", "May the session use Edit?", "May the session use WebFetch?"].includes(x));
    check("a question of up to 2,000 signs is whole; a longer one is cut between two words and says so, at most four of them, each with at most four choices of 200; another shape is no text, and the page says where to read it",
      five.text!.length === 4 && five.text!.every((x) => x.length <= 2000 && x.length > 1900 && x.endsWith("word…")) && five.cut === true && five.choices!.every((c) => c.length === 4 && c.every((l) => l.length === 200)) && whole.text![0].length === 2000 && !whole.cut && !ask("AskUserQuestion", { questions: [Q(glued)] }).text![0].includes("K")
      && new Set(said).size === 1 && said[0] === "The session has a question for you. Open it to read the question." && JSON.stringify([shapes.text, shapes.choices]) === JSON.stringify([["Fine?", "Too?"], [[], ["ok"]]]) && !wild.length && asked("Bash", { command: "x ".repeat(4000) }).length < 340, JSON.stringify([five.text?.map((x) => x.length), five.cut, whole.text?.[0].length, whole.cut, said, shapes, wild])); }
  { const end = (last_assistant_message: unknown, background_tasks?: unknown) => nextTurn({ s: "work", at: 1, from: 1 }, "Stop", { last_assistant_message, background_tasks }, 9)!, ends = (m: unknown) => end(m).text?.join(" / ") ?? "-", task = (type: string, status = "running") => ({ id: "t", type, status, description: "d" });
    const got = [ends("I've completed the refactoring. Here's a summary..."), ends("Done.\n\nThe tests pass. Shall I also\nupdate the docs?"), ends("Why? Because.\n\nAll is well."), ends("**Shall I go on?**"), ends("続けますか？"), ends(undefined), ends(7), ends("")];
    const works = [undefined, [], "x", [null, 7], [task("shell")], [task("monitor"), task("shell")], [task("subagent", "completed")], [task("shell"), task("subagent")], [task("workflow")], [task("teammate")]].map((b) => end("Done.", b).s).join(" ");
    check("a turn that ends with a question keeps its last paragraph, other ends nothing; while a helper still works the session goes on working, a test server beside it does not count", JSON.stringify(got) === JSON.stringify(["-", "The tests pass. Shall I also\nupdate the docs?", "-", "**Shall I go on?**", "続けますか？", "-", "-", "-"]) && works === `${"done ".repeat(7)}work work work` && end("Done.", [task("subagent")]).from === 1, JSON.stringify([got, works]));
    const left = [undefined, [task("shell")], [task("shell"), task("monitor"), task("shell", "completed")], [task("shell"), task("subagent")], [task("MCP task")]].map((b) => end("Done.", b).beside ?? 0).join(" "), f = join(base, "beside.turn"); writeFileSync(f, JSON.stringify(end("Done.", [task("shell")]))); const kept = readTurn(f)?.beside; writeFileSync(f, JSON.stringify({ s: "done", at: 1, beside: "2" })); const bad = readTurn(f)?.beside;
    check("a turn that ends while programs run beside it says how many, those that ended and helpers left out; the mark keeps it", left === "0 1 2 0 1" && kept === 1 && bad === undefined && nextTurn(end("Done.", [task("shell")]), "UserPromptSubmit", {}, 10)?.beside === undefined, JSON.stringify([left, kept, bad]));
    const over = [[task("teammate")], [task("teammate"), task("shell")], [task("teammate"), task("subagent")], [task("workflow")]].map((b) => (end("x", b).over ? 1 : 0)).join(""), asking = nextTurn({ s: "work", at: 1, from: 1 }, "PermissionRequest", { tool_name: "Bash", agent_id: "a1" }, 5)!, stops = (c: Turn, t: string) => nextTurn(c, "Stop", { background_tasks: [task(t)] }, 9), mate = stops(asking, "teammate")!, both = stops(mate, "subagent")!;
    check("where only teammates are listed as running the mark says that the turn itself is over, also while one of them asks; not where a helper works", over === "1100" && mate.s === "ask" && mate.at === 5 && mate.over === true && stops(asking, "subagent") === null && both.s === "ask" && !both.over, JSON.stringify([over, mate, both])); }
  { // times: event → since/from after it; what is asked stays with them
    const bash = { tool_name: "Bash", tool_input: { command: "x", description: "one" } }, run = (...ev: [string, Record<string, unknown>?][]) => { let c: Turn | null = null, n = 0; return ev.map(([e, i]) => { c = nextTurn(c, e, i ?? {}, ++n) ?? c; return `${c!.s}@${c!.at} ${c!.since ?? "-"}/${c!.from ?? "-"}${c!.text ? ` ${c!.text[0].slice(-4)}` : ""}`; }).join(", "); };
    const perm = { notification_type: "permission_prompt" }, form = { notification_type: "elicitation_dialog", message: "Your form" };
    const got = [run(["UserPromptSubmit"], ["PermissionRequest", bash], ["Notification", perm], ["Notification", perm], ["PostToolUse", bash], ["PostToolUse", bash], ["Stop"], ["UserPromptSubmit"]),
      run(["UserPromptSubmit"], ["PermissionRequest", bash], ["Notification", form], ["Notification", form], ["StopFailure"], ["PostToolUse", bash]),
      run(["UserPromptSubmit"], ["PermissionRequest", { ...bash, agent_id: "a1" }], ["Stop", { background_tasks: [{ type: "subagent", status: "running" }] }], ["PostToolUse", { ...bash, agent_id: "a1" }])];
    const want = ["work@1 -/1, ask@2 2/1  one, ask@3 2/1  one, ask@4 2/1  one, work@5 -/1, work@5 -/1, done@7 -/1, work@8 -/8", "work@1 -/1, ask@2 2/1  one, ask@3 3/1 form, ask@4 3/1 form, done@5 -/1, work@6 -/6", "work@1 -/1, ask@2 2/1  one, ask@2 2/1  one, work@4 -/1"];
    check("since when it asks and works: a repeated notification moves neither, an answer keeps the turn's beginning, another question starts anew, a helper that asks goes on asking when the turn beside it ends", JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got)); }
  { // an error against the plan's limit
    const at = 1e12, H = 3600e3, win = (pct: number, resetsAt: number | null) => ({ pct, resetsAt }), acc = (f: any, w: any, models: any[] = []) => ({ at, fiveHour: f, sevenDay: w, from: "x", models });
    const resets = [limitReset(null, null, at), limitReset(acc(win(99, at + H), win(40, at + 9 * H)), null, at), limitReset(acc(win(100, at + H), null), null, at), limitReset(acc(win(100, at + H), win(100, at + 9 * H)), null, at), limitReset(acc(win(100, at - 1), win(100, null)), null, at), ...["Opus 5", "Haiku 5", null].map((m) => limitReset(acc(null, null, [{ name: "Opus", ...win(100, at + H) }]), m, at))].map((x) => (x ? (x - at) / H : 0)).join();
    const fail = (error: unknown) => nextTurn(null, "StopFailure", { error, error_details: "MARKER", last_assistant_message: "MARKER" }, at)!, L = (before: any, e: any, full: number | null, now: number) => limitOf(before, fail(e), full, now), until = at + H, held = L(null, "rate_limit", until, at);
    const steps = [L(null, "rate_limit", null, at), L(null, "server_error", until, at), held, L(held, "rate_limit", null, until + 299e3), L(held, "rate_limit", null, until + 300e3), L(held, "rate_limit", until + 9 * H, until + 300e3)].map((x) => (x ? `${(x.until - at) / H}${x.reset ? ` reset ${x.reset - x.until}` : ""}` : "-")).join();
    const words = TURN_ERRORS.map((e) => `${e}: ${turnText(fail(e))![0]}`), over = turnText(fail("rate_limit"), { until, reset: until + 300e3 }), paused = turnText(fail("rate_limit"), held);
    const why = (e: string) => /not signed in/.test(e) ? "sign" : /your Claude account/.test(e) ? "account" : /could not be reached/.test(e) ? "away" : /because of an error/.test(e) ? "other" : "?";
    check("an error says why, a word Claude Code does not document as an unknown one, and none of its details are kept; without its words the plan's limit only where the numbers show a full window with its reset ahead, the latest one, a model's only for that model; five minutes after it without a sign, that it has reset",
      resets === "0,0,1,9,0,1,0,0" && steps === "-,-,1,1,1 reset 300000,10" && words.map(why).join() === "away,sign,sign,account,account,other,other,away,other,sign,away" && fail("new_word").error === "unknown" && fail(7).error === "unknown" && !JSON.stringify(fail("rate_limit")).includes("MARKER") && paused === null && /limit has reset/.test(over![0]), JSON.stringify([resets, steps, words, over, paused]));
    // its message names the limit: that word is kept, nothing else of it
    const said = (last_assistant_message: unknown, error = "rate_limit") => nextTurn(null, "StopFailure", { error, last_assistant_message }, at)!, S = "You've hit your session limit · resets 3:45pm", W = "You've hit your weekly limit · resets Mon 12:00am", O = "You’ve hit your Opus limit · resets 3:45pm";
    const NOT = "API Error: Server is temporarily limiting requests (not your usage limit)", SPEND = "You've hit your monthly spend limit · raise it at https://claude.ai/settings/usage", plans = [S, W, O, NOT, SPEND, `${SPEND} · your session limit resets 3:45pm`, "API Error: Rate limit reached", undefined, 7].map((m) => said(m).plan ?? "-").join();
    const mine = acc(win(98, at + H), win(100, at + 9 * H), [{ name: "Opus", ...win(97, at + 20 * H) }]), low = acc(win(98, at + H), win(40, at + 9 * H), [{ name: "Opus", ...win(97, at + 20 * H) }]), after = acc(win(2, at + 6 * H), null), end = (m: string, a: any, now = at, e = "rate_limit") => { const t = said(m, e), l = limitOf(null, t, limitReset(a, "Haiku 5", now, t.plan, t.at), now); return l ? (l.until - at) / H : `${turnText(t, l)![0].slice(0, 11)}`; };
    const ends = [end(S, low), end(S, mine), end(W, low), end(O, low), end(S, low, at, "unknown"), end(NOT, mine), end(SPEND, low), end(S, null), end(S, after, at + 2 * H)].join();
    check("the message of an error names the plan's limit: its window's reset counts, also while the numbers are older than the refusal, not that of the window after it; one that says it is not the plan's is an error to try again whatever the numbers say; where no reset is known the limit is said without one; only the limit's name is kept",
      plans === "session,weekly,opus,none,-,session,-,-,-" && ends === "1,9,9,20,1,Claude coul,Claude coul,Your plan's,Your plan's" && !/hit|resets|3:45/.test(JSON.stringify(said(S))), JSON.stringify([plans, ends, said(S)])); }
  { const v = ["2.1.334 (Claude Code)", "2.1.335 (Claude Code)", "2.1.357", "2.2.0", "3.0.0", "2.0.999", "1.9.400", "", null].map((x) => (turnsKnown(x) ? 1 : 0)).join("");
    check("the hooks are given only to a Claude Code that knows all of their events (2.1.335 on); an unknown version gets none", v === "011110000", v); }

  // a server whose Claude Code is a stand-in: it writes its arguments and echoes what is typed
  const home = join(base, "home"), proj = join(base, "roots", "demo"), state = join(base, "state"), argv = join(base, "argv.txt").replace(/\\/g, "/"), prog = join(base, "prog.sh"), cfg = join(base, "c.md");
  for (const d of [home, proj]) mkdirSync(d, { recursive: true });
  writeFileSync(prog, `case " $* " in *' --settings '*) printf '%s\\n' "$@" > '${argv}.tmp' && mv '${argv}.tmp' '${argv}';; esac\nexec cat > /dev/null\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${join(base, "roots")}\n## Claude\n- command: bash ${prog.replace(/\\/g, "/")}\n- config_dir: ${home}\n`);
  const start = (on: string) => startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST: "1", APAD_TEST_TURNS: on, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off" } });
  const api = async (path: string, method = "GET", body?: unknown) => (await fetch(`${srv!.base}${path}`, { method, headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>;
  const launch = async () => { rmSync(argv, { force: true }); const id = (await api("/api/sessions", "POST", { path: proj })).session.id as string; await until(() => existsSync(argv), 20_000);
    const a = readFileSync(argv, "utf8").split("\n"); return { id, hooks: JSON.parse(a[a.indexOf("--settings") + 1]).hooks as Record<string, any[]> }; };
  srv = await start("on");
  const { id, hooks } = await launch(), EV = ["PermissionRequest", "Notification", "PostToolUseFailure", "SubagentStop", "Interrupt", "StopFailure"];
  check("a session's settings carry the hook for each event with this session's id, beside the hooks that were there", EV.every((e) => new RegExp(`turnhook\\.ts'? ${id} ${e}$`).test(hooks[e]?.[0]?.hooks?.[0]?.command ?? ""))
    && !!hooks.Stop && !!hooks.PostToolUse && !!hooks.UserPromptSubmit, JSON.stringify(hooks));
  { // the first words a button gives: one argument, whatever stands in them, also through a wrapper that a shell reads (.cmd on Windows)
    const seenBy = join(base, "say.json"), show = join(base, "show.ts"), wrap = join(base, WIN ? "claude-wrap.cmd" : "claude-wrap"), hit = join(base, "hit"), cfg2 = join(base, "c2.md");
    writeFileSync(show, `const a = process.argv.slice(2); if (a.includes("--settings")) { require("node:fs").writeFileSync(${JSON.stringify(seenBy)} + ".tmp", JSON.stringify(a)); require("node:fs").renameSync(${JSON.stringify(seenBy)} + ".tmp", ${JSON.stringify(seenBy)}); }\nif (a.includes("--settings")) setInterval(() => {}, 1000);\n`);
    writeFileSync(wrap, WIN ? `@echo off\r\n"${process.execPath}" "${show}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${show}" "$@"\n`, { mode: 0o755 });
    // Windows: a program npm installed (its script beside its files, and the runtime it looks for first), and a script of somebody's own
    const npm = join(base, "npm"), cli = join(npm, "node_modules", "claude", "cli.js"), own = wrap; let program = wrap;
    if (WIN) { mkdirSync(join(npm, "node_modules", "claude"), { recursive: true }); cpSync(process.execPath, join(npm, "node.exe")); cpSync(show, cli); program = join(npm, "claude.cmd");
      writeFileSync(program, ["@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", "", 'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ") ELSE (", '  SET "_prog=node"', ")", "", 'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\claude\\cli.js" %*', ""].join("\r\n")); }
    writeFileSync(cfg2, `## Portal\n- port: 0\n## Projects\n- root: ${join(base, "roots")}\n## Claude\n- command: "${program}"\n- config_dir: ${home}\n`);
    const evil = `@/etc/passwd a" & echo x > "${hit}" & rem %PATH% !x! ^ | \`id\` $(id)\r\n--dangerously-skip-permissions ' \u202e\\`, words = takeOut("key", evil + "b".repeat(300)), first = await startTestServer({ config: cfg2, state: join(base, "state2"), env: { ...process.env, APAD_TEST: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off" } });
    const post = async (b: object) => { const r = await fetch(`${first.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${first.token}`, "content-type": "application/json" }, body: JSON.stringify({ path: proj, ...b }) }); const j = await r.json() as any; if (!j.session) no.push(`${r.status} ${j.error}`); return { status: r.status, id: j.session?.id as string }; }, no: string[] = [], got: string[][] = [];
    try {
      for (const say of [words, evil, "Fix the project's test, please."]) { rmSync(seenBy, { force: true }); const s = await post({ say }); if (await until(() => existsSync(seenBy), 20_000)) got.push(JSON.parse(readFileSync(seenBy, "utf8"))); await fetch(`${first.base}/api/sessions/${s.id}/kill`, { method: "POST", headers: { authorization: `Bearer ${first.token}` } }); }
      if (WIN) { // a script of somebody's own: started with the settings as a file, the words whole; also from a folder with a space in its name
        const spaced = join(base, "own folder", "claude-wrap.cmd"); mkdirSync(join(base, "own folder")); cpSync(own, spaced); const seenAt: Record<string, unknown[]> = {};
        for (const [where, prog2] of [["plain", own], ["spaced", spaced]] as const) {
          writeFileSync(cfg2, readFileSync(cfg2, "utf8").replace(/^- command: .*$/m, () => `- command: "${prog2}" "--verbose"`)); await until(async () => { const r = await fetch(`${first.base}/api/settings`, { headers: { authorization: `Bearer ${first.token}` } }); return ((await r.json()) as any).effective.command.includes(prog2); });
          for (const say of ["", words]) { rmSync(seenBy, { force: true }); const from = no.length, s = await post(say ? { say } : {}); if (s.id) await until(() => existsSync(seenBy), 20_000); const a = existsSync(seenBy) ? JSON.parse(readFileSync(seenBy, "utf8")) as string[] : [], file = a[a.indexOf("--settings") + 1] ?? ""; let json = false; try { json = !!JSON.parse(readFileSync(file, "utf8")).statusLine; } catch {}
            (seenAt[where] ??= []).push([s.status, say ? a[1] === words : a[1] === "--settings", json, no.slice(from).join()]); if (s.id) await fetch(`${first.base}/api/sessions/${s.id}/kill`, { method: "POST", headers: { authorization: `Bearer ${first.token}` } }); } }
        const good = (x: any) => x[0] === 201 && x[1] && x[2], told = (x: any) => x[0] === 409 && /is a script .*Choose Claude Code's own program, claude\.exe/.test(x[3]); console.log(`turns: a .cmd of somebody's own on this Windows: ${JSON.stringify(seenAt)}`);
        check("Windows: a script of somebody's own as the Claude command starts, with its settings as a file and the first words whole; from a folder with a space too, or it says what to do", seenAt.plain.every(good) && seenAt.spaced.every((x) => good(x) || told(x)), JSON.stringify(seenAt)); }
      const opt = (await post({ say: "--version" })).status, name = /instructions to you\): '([^']*)'\. /.exec(words)?.[1] ?? "";
      check("the first words a button gives a session arrive as one argument, the first one, through a wrapper too: no line break, no quote, nothing its shell acts on; an option is refused", got.length === 3 && got[0][0] === words && got[1][0] === sayText(evil) && got[2][0] === "Fix the project's test, please." && got.every((a) => a[1] === "--settings") && !existsSync(hit) && opt === 400, JSON.stringify([got.map((a) => a.slice(0, 2)), no, existsSync(hit)]));
      check("a file's name in them, which can be somebody else's text: quoted, one line, at most 160 characters, no control character, no quote of its own, no @ (Claude Code attaches the file after it)", name.length > 140 && name.length <= 160 && name.endsWith("…") && !words.includes("@") && !/["%^&|<>!`\\\p{Cc}\p{Cf}]/u.test(words), words);
    } finally { try { await fetch(`${first.base}/api/stop`, { method: "POST", headers: { authorization: `Bearer ${first.token}`, "content-type": "application/json" }, body: "{}" }); } catch {} if (!await until(() => first.proc.exitCode !== null || first.proc.signalCode !== null, 10_000)) first.proc.kill("SIGKILL"); await first.proc.exited; }
  }
  { // npm's script, read on any system: the program it names is started, everything else stays as it is
    const { throughShim } = await import("../server/os"), d = join(base, "shims"), at = (f: string, t: string) => { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), t, { mode: 0o755 }); return join(d, f); }, say = `a "b" %PATH% & c`;
    const HEAD = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n", JS = `${HEAD}\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\c\\cli.js" %*\r\n`;
    const exe = at("node_modules/c/bin/claude.exe", ""), js = at("node_modules/c/cli.js", ""), node = at("node.exe", ""), a = at("a.cmd", `${HEAD}"%dp0%\\node_modules\\c\\bin\\claude.exe"   %*\r\n`), b = at("b.cmd", JS), c = at("c.cmd", `@"C:\\x\\y.exe" %*\r\n`), gone = at("g.cmd", `${HEAD}"%dp0%\\none.exe" %*\r\n`), sets = at("s.cmd", JS.replace("SETLOCAL", "SETLOCAL\r\nSET CLAUDE_CONFIG_DIR=D:\\\\work")), flag = at("f.cmd", JS.replace('"%_prog%"  ', '"%_prog%"  --max-old-space-size=8192 ')), after = at("l.cmd", JS + "echo done\r\n");
    const got = [a, b, c, gone, exe, sets, flag, after].map((f) => throughShim([f, say], { Path: d }, true)), want = [[exe, say], [node, js, say], [c, say], [gone, say], [exe, say], [sets, say], [flag, say], [after, say]];
    check("npm's script for Claude Code (.cmd): the program it names is started itself, so no argument passes a shell; another script, one that sets something or gives the runtime an option first, and one whose program is gone are left as they are", JSON.stringify(got) === JSON.stringify(want) && throughShim([a, say], { Path: d }, false)[0] === a, JSON.stringify(got)); }
  { // a script that stays one, as Windows would start it (read on any system)
    const { startable } = await import("../server/os"), d = join(base, "scripts"), sp = join(d, "a b"); for (const x of [d, sp]) mkdirSync(x, { recursive: true }); const own = join(d, "own.cmd"), far = join(sp, "own.cmd"); for (const f of [own, far]) writeFileSync(f, "@echo off\r\nset X=1\r\nclaude %*\r\n", { mode: 0o755 });
    let put = ""; const S = `{"a":"b & c"}`, o = { win: true, words: 1, put: (j: string) => { put = j; return join(d, "s.json"); }, short: () => "" }, tell = (f: () => unknown) => { try { return JSON.stringify(f()); } catch (e) { return `${(e as any).status} ${(e as Error).message}`; } };
    const got = [startable([own, 'say\n"this" now', "--settings", S, "--remote-control", "desk · R&D"], {}, o), startable([own, "R&D is broken", "--settings", S], {}, o), startable([far, "--version"], {}, o), startable([far, "two words"], {}, { ...o, short: () => "C:\\X~1\\own.cmd" }), startable([own, "a & b"], {}, { ...o, win: false })];
    const said = [tell(() => startable([own, "--x", 'a "b"'], {}, o)), tell(() => startable([far, "two words"], {}, o))];
    { const file = join(d, "gone.json"), at: boolean[] = [], w = { ...o, put: (j: string) => { writeFileSync(file, j); return file; }, drop: (f: string) => { at.push(existsSync(f)); rmSync(f); } };
      const late = tell(() => startable([own, "--settings", S, "--x", 'a "b"'], {}, w)), left = existsSync(file), room = tell(() => startable([far, "two words", "--settings", S], {}, w)), left2 = existsSync(file), fine = tell(() => startable([own, "--settings", S], {}, w)), kept = existsSync(file);
      check("a start refused after its settings were written as a file takes that file away; a start that goes on keeps it", late.startsWith("409 ") && !left && room.startsWith("409 ") && !left2 && at.join() === "true,true" && !fine.startsWith("409") && kept, JSON.stringify([late, left, room, left2, at, fine, kept])); }
    check("a script as the Claude command on Windows: the settings go as a file, the first message as one plain line or, where a sign in it means something to the shell, not at all and marked; nothing is escaped; what cannot be given is refused with what to do", put === S
      && JSON.stringify(got) === JSON.stringify([{ argv: [own, "say 'this' now", "--settings", join(d, "s.json"), "--remote-control", "desk · R D"] }, { argv: [own, "--settings", join(d, "s.json")], unsaid: true }, { argv: [far, "--version"] }, { argv: ["C:\\X~1\\own.cmd", "two words"] }, { argv: [own, "a & b"] }])
      && /^409 The Claude command is a script \(own\.cmd\), and Windows cannot give a script an option with quotes in it .*Choose Claude Code's own program, claude\.exe/.test(said[0]) && /^409 .*folder with a space/.test(said[1]), JSON.stringify([got, said, put])); }
  if (!hooks.Interrupt) throw new Error("no hooks: the rest cannot run");
  const hook = async (file: string, args: string[], input: Record<string, unknown>) => { const p = Bun.spawn([process.execPath, join(ROOT, "server", file), id, ...args], { stdin: new Blob([JSON.stringify(input)]), stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_USAGE_DIR: join(state, "usage") } });
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return p.exitCode === 0 && !o && !e; };
  const shown = async () => { const t = (await api("/api/sessions")).sessions.find((s: any) => s.id === id)?.turn; return t ? t.s + (t.what ? `:${t.what}` : "") : "-"; };
  const seen: string[] = [], sees = async (want: string) => { await until(async () => (await shown()) === want, 10_000); seen.push(await shown()); };
  let quiet = (await shown()) === "-";
  quiet = await hook("cutoffhook.ts", ["UserPromptSubmit"], {}) && quiet; await sees("work");
  quiet = await hook("turnhook.ts", ["PermissionRequest"], { tool_name: "Bash" }) && quiet; await sees("ask:permission");
  quiet = await hook("cutoffhook.ts", ["PostToolUse"], { tool_name: "Bash" }) && quiet; await sees("work");
  quiet = await hook("donehook.ts", [], {}) && quiet; await sees("done");
  check("each hook prints nothing and ends with 0, and the server shows what it said: working, waiting for a permission, working, finished", quiet && seen.join() === "work,ask:permission,work,done", JSON.stringify([quiet, seen]));
  // the key that answers a permission: the tool may run for minutes before its hook says so
  ws = new WebSocket(`${srv.base.replace("http", "ws")}/ws/${id}?token=${srv.token}`); await new Promise((ok) => { ws!.onmessage = (m) => { if (/"replayed"/.test(String(m.data))) ok(0); }; });
  const key = (k: string) => ws!.send(new TextEncoder().encode(k)), n = seen.length;
  await hook("turnhook.ts", ["PermissionRequest"], { tool_name: "Bash" }); await sees("ask:permission"); const began = async () => (await api("/api/sessions")).sessions.find((s: any) => s.id === id)?.turn?.from, from0 = await began(); key("\x1b[B"); key("1"); await sees("work"); const from1 = await began();
  await hook("turnhook.ts", ["PermissionRequest"], { tool_name: "AskUserQuestion" }); await sees("ask:question"); key("\r"); await Bun.sleep(1200); seen.push(await shown());
  check("the key that answers a permission ends the waiting at once, and the turn's beginning stays; one in a question does not, it may have more steps", seen.slice(n).join() === "ask:permission,work,ask:question,ask:question" && from0 > 0 && from1 === from0, JSON.stringify([seen.slice(n), from0, from1]));
  { // the words on their way: the hook program, the mark, the server; two pages; and nowhere else
    const MARK = "Zebrafish", usageAt = join(state, "usage"), mark = turnFile(usageAt, id), now = async () => (await api("/api/sessions")).sessions.find((s: any) => s.id === id), pages: { last: any; told: number; dones: number[]; sock: WebSocket }[] = [];
    for (let i = 0; i < 2; i++) { const pg = { last: null as any, told: 0, dones: [] as number[], sock: new WebSocket(`${srv.base.replace("http", "ws")}/ws/events?token=${srv.token}`) }; pg.sock.onmessage = (m) => { const j = JSON.parse(String(m.data)), s = j.sessions?.find?.((x: any) => x.id === id); if (j.type === "done" && j.id === id) pg.dones.push(j.at); if (s) { pg.last = s; pg.told++; } }; pages.push(pg); }
    try {
      await until(() => pages.every((x) => x.last));
      const SECRET = `ghp_${"a1B2".repeat(9)}`, q1 = `Shall the ${MARK} <img src=x onerror=alert(1)> \u202egreet\u0007 with ${SECRET}, or ${srv.token}?`, q2 = `And the second, ${MARK}, in full?`;
      let quiet = await hook("cutoffhook.ts", ["UserPromptSubmit"], { prompt: MARK }); await sees("work"); const from = (await now()).turn.from;
      quiet = await hook("turnhook.ts", ["PermissionRequest"], { tool_name: "AskUserQuestion", tool_input: { questions: [Q(q1, `${MARK} a`, `b ${SECRET} ${srv.token}`), Q(q2, "c")] } }) && quiet; await sees("ask:question");
      await until(() => pages.every((x) => x.last.turn?.s === "ask")); const t = (await now()).turn, told = pages[0].told, at0 = readTurn(mark)!.at;
      quiet = await hook("turnhook.ts", ["Notification"], { notification_type: "permission_prompt", message: MARK }) && quiet; const again = readTurn(mark)!; await Bun.sleep(1200); const t2 = (await now()).turn;
      check("a question reaches the pages whole, as plain text of one line, with its choices and since when; a key and a saved secret in it or in a choice are hidden; the notification that repeats it moves no time and sends nothing",
        quiet && t.text.length === 2 && t.text[0] === "Shall the Zebrafish <img src=x onerror=alert(1)> greet with …, or …?" && t.text[1] === q2 && JSON.stringify(t.choices) === JSON.stringify([[`${MARK} a`, "b … …"], ["c"]]) && t.from === from && t.since >= from && !t.cut && again.at > at0 && t2.since === t.since && t2.at === again.at && pages[0].told === told && pages.every((x) => JSON.stringify(x.last.turn.text) === JSON.stringify(t.text)), JSON.stringify([quiet, t, t2, again.at - at0, pages[0].told - told]));
      // where the words are: every file below the test's folder, what the server printed, every other answer
      const holds = (d: string): string[] => readdirSync(d, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).filter((f) => { try { return readFileSync(f).includes(MARK); } catch { return false; } });
      const files = holds(base), others = ["/api/info", "/api/health", "/api/log", "/api/usage", "/api/projects", "/api/reports", `/api/work?path=${encodeURIComponent(proj)}`], in_: string[] = [], bad: string[] = [];
      for (const o of others) { const r = await fetch(srv.base + o, { headers: { authorization: `Bearer ${srv.token}` } }), x = await r.text(); if (!r.ok) bad.push(`${o} ${r.status}`); if (x.includes(MARK)) in_.push(o); }
      const board = JSON.stringify(await api(`/api/work?path=${encodeURIComponent(proj)}`)), noSign = await fetch(`${srv.base}/api/sessions`);
      check("the words of a question are in the session's mark and the sessions answer and nowhere else: no other file, not what the server prints, no other answer, nothing without the sign-in", files.join() === mark && !srv.log().includes(MARK) && !in_.length && !bad.length && /needs an answer|question/i.test(board) && noSign.status === 401 && !(await noSign.text()).includes(MARK), JSON.stringify([files, in_, bad, noSign.status, board.slice(0, 300)]));
      // odd input through the real hook programs: no word of it, no fault kept
      const raw = async (input: string) => { const p = Bun.spawn([process.execPath, join(ROOT, "server", "turnhook.ts"), id, "PermissionRequest"], { stdin: new Blob([input]), stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_USAGE_DIR: usageAt } }), [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return p.exitCode === 0 && !o && !e; };
      const odd = [`{"tool_name":"AskUserQuestion","tool_input":{"questions":"${MARK}"}}`, `{"tool_name":"AskUserQuestion","tool_input":{"questions":[{"question":{"a":"${MARK}"}}]}}`, `{"broken ${MARK}`, `["${MARK}"]`, "null", "", `{"tool_name":["${MARK}"],"tool_input":["${MARK}"]}`], ok: boolean[] = [];
      for (const o of odd) ok.push(await raw(o)); const faults = existsSync(join(usageAt, `${id}.faults`)) ? readdirSync(join(usageAt, `${id}.faults`)) : [], left = holds(base);
      const huge = await raw(JSON.stringify({ tool_name: "AskUserQuestion", tool_input: { questions: [Q("h ".repeat(2_000_000))] } })); await until(async () => (await now()).turn.cut === true); const big = (await now()).turn;
      check("odd and huge input to the hook program: it prints nothing, records no fault with the words in it, and a text of 4 million signs is cut and says so", ok.every(Boolean) && !faults.length && !left.length && huge && big.text[0].length > 1900 && big.text[0].length <= 2000 && big.cut === true, JSON.stringify([ok, faults, left, huge, big.text?.[0]?.length, big.cut]));
      // seen: one page says it, the other hears it
      await hook("donehook.ts", [], { last_assistant_message: `Done.\n\nShall ${MARK} go on?` }); await until(() => pages.every((x) => x.last.turn?.s === "done")); const done = pages[1].last, see = (at: unknown, who = id) => fetch(`${srv!.base}/api/sessions/${who}/seen`, { method: "POST", headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, body: JSON.stringify({ at }) }).then((r) => r.status);
      const refused = [await see(done.turn.at + 1), await see("1"), await see(null), await see(0), await see(-5), await see(1, crypto.randomUUID())].join(), before = (await now()).seenAt, first = await see(done.turn.at); await until(() => pages.every((x) => x.last.seenAt === done.turn.at)); const both = pages.map((x) => x.last.seenAt - x.last.turn.at).join(), older = await see(done.turn.at - 1), kept = (await now()).seenAt === done.turn.at, saved = JSON.parse(readFileSync(join(state, "sessions.json"), "utf8")).sessions.find((s: any) => s.id === id).seenAt === done.turn.at && !readFileSync(join(state, "sessions.json"), "utf8").includes(MARK);
      await hook("donehook.ts", [], { last_assistant_message: "Done." }); await until(() => pages.every((x) => x.last.turn?.at > done.turn.at)); const next = pages[0].last;
      check("what is seen is the session's own: said by one page, both have it, and it is kept; a newer result is not seen, an older time takes nothing back, a time it never showed is refused; a result keeps the question it ended with", done.turn.text?.[0] === `Shall ${MARK} go on?` && refused === "400,400,400,400,400,404" && before === null && first === 200 && both === "0,0" && older === 200 && kept && saved && next.seenAt < next.turn.at && next.turn.text === null, JSON.stringify([done.turn, refused, before, first, both, older, kept, saved, next.seenAt, next.turn]));
      // the done sound: not at a hand-over to helpers. The prompt after it shows that the server has looked since (both looks run in one tick)
      { const heard = pages[0].dones, end = (type?: string) => hook("donehook.ts", [], { background_tasks: type ? [{ type, status: "running" }] : [] }), doneAt = () => Number(readFileSync(join(usageAt, `${id}.done`), "utf8")); await until(() => heard.includes(doneAt())); const was = heard.length; // the sound of the turn before is on its way still
        await end("subagent"); const over = doneAt(); await hook("cutoffhook.ts", ["UserPromptSubmit"], {}); const f = readTurn(mark)!.from; await until(async () => (await now()).turn.from === f); await end("shell"); const last = doneAt(), came = await until(() => heard.includes(last), 10_000);
        await end("teammate"); const mates = doneAt(), heardToo = await until(() => heard.includes(mates), 10_000), still = (await now()).turn.s;
        check("the done sound comes when the turn is over, not when it only hands over to helpers and the session goes on working; teammates that are listed as running do not hold it back", came && over > 0 && !heard.includes(over) && heard.length === was + 2 && heardToo && still === "work", JSON.stringify([heard.slice(was), over, last, mates, still])); }
      // the plan's limit: the hook says only rate_limit, the account's numbers the rest
      await hook("turnhook.ts", ["StopFailure"], { error: "rate_limit", error_details: "429 Too Many Requests", last_assistant_message: "API Error: Rate limit reached" }); await until(async () => (await now()).turn?.error === "rate_limit"); const short = (await now()).turn, reset = Math.round(Date.now() / 1000) + 7200;
      const numbers = (pct: number) => writeFileSync(join(usageAt, `${id}.json`), JSON.stringify({ session_id: id, model: { display_name: "Opus" }, rate_limits: { five_hour: { used_percentage: pct, resets_at: reset }, seven_day: { used_percentage: 40, resets_at: reset + 9e5 } } }));
      numbers(98); await until(() => pages.every((x) => x.last.claudeSessionId === id)); // that news is out of the way: the next push is the limit's own
      numbers(100); await until(() => pages.every((x) => x.last.turn?.until)); const long = pages[1].last.turn;
      check("a refusal by the service is an error to try again; once the numbers show the plan's limit reached the same session is paused until its reset, and the pages hear it", short.what === "error" && short.until === null && /could not be reached/.test(short.text[0]) && long.until === reset * 1000 && long.reset === null && long.text === null, JSON.stringify([short, long]));
      // it ends while it asks: a hook that comes late, and one stopped while it wrote
      await hook("turnhook.ts", ["PermissionRequest"], { tool_name: "AskUserQuestion", tool_input: { questions: [Q(q2)] } }); await sees("ask:question"); writeFileSync(`${mark}.99-1.tmp`, MARK);
    } finally { for (const x of pages) x.sock.close(); }
  }
  ws.close(); ws = null;
  await api(`/api/sessions/${id}/kill`, "POST"); await until(async () => (await shown()) === "-", 10_000); const ended = await shown(), kept = !!readTurn(turnFile(join(state, "usage"), id));
  { const usageAt = join(state, "usage"), text = () => readdirSync(usageAt).filter((n) => n.startsWith(`${id}.turn`)).map((n) => readFileSync(join(usageAt, n), "utf8")), at = text(); await hook("turnhook.ts", ["PermissionRequest"], { tool_name: "AskUserQuestion", tool_input: { questions: [Q("Zebrafish?")] } }); const late = text(), s = (await api("/api/sessions")).sessions.find((x: any) => x.id === id);
    check("the mark of a session that ended while it asked holds no words any more, a hook that comes late writes none, and what one left half written is gone", at.length === 1 && !at[0].includes("Zebrafish") && JSON.parse(at[0]).s === "ask" && late.join() === at.join() && s.failed === false && s.turn === null, JSON.stringify([at, late, s.failed])); }
  await api(`/api/sessions/${id}`, "DELETE");
  check("an ended session shows no state, and its mark goes with it", ended === "-" && kept && !existsSync(turnFile(join(state, "usage"), id)), JSON.stringify([ended, kept]));
  { // the server and its computer were gone from one moment to the next while a session asked: what the hooks had written lies there at the next start, also for a session it does not know
    const { id: open } = await launch(), usageAt = join(state, "usage"), stray = crypto.randomUUID(), q = JSON.stringify({ tool_name: "AskUserQuestion", tool_input: { questions: [Q("Zebrafish?")] } }), old = srv!, far = join(state, "foreign-2026-01-01", "usage"); // and in the archive of another computer that uses this folder
    const having = () => [usageAt, far].flatMap((d) => readdirSync(d).map((n) => join(d, n))).filter((f) => { try { return readFileSync(f).includes("Zebrafish"); } catch { return false; } });
    await api("/api/stop", "POST", {}); if (!await until(() => old.proc.exitCode !== null || old.proc.signalCode !== null, 10_000)) old.proc.kill("SIGKILL"); await old.proc.exited;
    mkdirSync(far, { recursive: true }); for (const [d, x] of [[usageAt, open], [usageAt, stray], [far, stray]]) { rmSync(turnFile(d, x), { force: true }); markTurn(d, x, "PermissionRequest", q); writeFileSync(`${turnFile(d, x)}.99-1.tmp`, "Zebrafish"); }
    const had = having().length; srv = await start("on"); const left = having(), s = (await api("/api/sessions")).sessions.find((x: any) => x.id === open), kept = readTurn(turnFile(usageAt, open)), theirs = readTurn(turnFile(far, stray));
    check("words that lie there from before a server's start are gone after it, in every mark, also in the archived state of another computer; the marks stay, and the session that asked is one that was interrupted", had === 6 && theirs?.s === "ask" && !left.length && s?.state === "interrupted" && s.turn === null && s.failed === false && kept?.s === "ask" && !kept.text, JSON.stringify([had, left, s?.state, kept, theirs])); }
  await stop(); srv = await start("");
  const old = await launch();
  check("a Claude Code that does not know the events gets none of these hooks (it would hold the start with a warning)", !!old.hooks.Stop && EV.every((e) => !(e in old.hooks)), JSON.stringify(Object.keys(old.hooks)));
  await stop();
  { // a first message among the options (another session starts one so): given once, whatever starts the conversation again
    const { optionsOnly, optionWords } = await import("../server/options"), { transcriptPath } = await import("../server/projects"), msg = "Do the job, then report.";
    const cases: [string[], string[], string[]?][] = [
      [[msg], []], [["--model", "sonnet", msg], ["--model", "sonnet"]], [[msg, "--model", "sonnet"], ["--model", "sonnet"]], [["--model=sonnet", msg], ["--model=sonnet"]],
      [["--dangerously-skip-permissions", "continue"], ["--dangerously-skip-permissions"]], [["--add-dir", "../a", "b c", "--verbose", msg], ["--add-dir", "../a", "b c", "--verbose"]],
      [["--allowedTools", "Bash(git *)", "Read", "--append-system-prompt", "- be brief", msg], ["--allowedTools", "Bash(git *)", "Read", "--append-system-prompt", "- be brief"]],
      [["--debug", "api", msg, "-n", "my job"], ["--debug", "api", "-n", "my job"]], [["--tools=Read", msg], ["--tools=Read"]], [["--verbose", "--", msg, "--x"], ["--verbose"]],
      [["--disallowedtools", "Bash", "Edit"], ["--disallowedtools", "Bash", "Edit"]], [["--Disallowed-Tools=Bash", msg], ["--Disallowed-Tools=Bash"]], [["--disallowedTools", "--verbose", msg], ["--disallowedTools", "--verbose"]],
      [["--disallowedTools", "A", "--model", "x", "--disallowed-tools", "B c"], ["--disallowedTools", "A", "--model", "x", "--disallowed-tools", "B c"]],
      [["--not-known", "a", "b", msg, "--not-known-2", "--not-known=a b"], ["--not-known", "a", "b", "--not-known-2", "--not-known=a b"], ["the first message"]], [["--not-known", msg, "--verbose"], ["--verbose"], ["--not-known"]],
      [["--newer", "Bash(rm *)", msg], ["--newer", "Bash(rm *)"], ["the first message"]], [["--newer-list", "a b", "c d", "--flag-of-it", msg], ["--newer-list", "a b", "c d", "--flag-of-it"], ["the first message"]],
      [["--cloud", msg, "--remote=x"], [], ["--cloud", "--remote"]], [["--resume", "old", "-c", "--model", "x"], ["--model", "x"], []], [[], [], []]];
    const help = optionWords("Usage: claude [options]\n\nOptions:\n  --newer <rule>       One rule, like\n                       --not-known is not an option here\n  -q, --newer-list, --newer_list <rules...>\n      Several\n  --flag-of-it         On\n  --maybe [x]          Perhaps\n");
    const wrong = cases.map(([i, o, l]) => ({ i, o, l, g: optionsOnly(i, help) })).filter(({ o, l, g }) => JSON.stringify(g.keep) !== JSON.stringify(o) || (l && JSON.stringify(g.left) !== JSON.stringify(l)) || JSON.stringify(optionsOnly(o, help)) !== JSON.stringify({ keep: o, left: [] }));
    check("the options without a first message: each keeps its own values in every spelling a start takes, also one only the installed Claude Code's help lists; a text on its own goes, and what goes is named without its text", !wrong.length && JSON.stringify([...help]) === JSON.stringify([["--newer", "one"], ["-q", "many"], ["--newer-list", "many"], ["--newer_list", "many"], ["--flag-of-it", "none"], ["--maybe", "may"]]), JSON.stringify([wrong, [...help]]));

    const prog3 = join(base, "prog3.sh"), cfg3 = join(base, "c3.md"), state3 = join(base, "state3"), extra = ["--add-dir", "../x", "--model", "sonnet", msg, "--disallowedtools", "Bash"], opts = "--add-dir ../x --model sonnet";
    const die = join(base, "die").replace(/\\/g, "/"), sh = (f: string) => f.replace(/\\/g, "/"), dirOf = join(transcriptPath({ configDir: home } as any, proj, "x"), "..");
    writeFileSync(prog3, `case " $* " in *' --model sonnet '*) printf '%s\\n' "$@" > '${argv}.tmp' && mv '${argv}.tmp' '${argv}'
if [ -f '${die}' ]; then
  while [ $# -gt 0 ]; do [ "$1" = --session-id ] && sid=$2; shift; done
  [ "$(cat '${die}')" = said ] && mkdir -p '${sh(dirOf)}' && echo '{"type":"user"}' > '${sh(dirOf)}'/"$sid.jsonl"
  exit 3
fi;; esac
exec cat > /dev/null
`);
    writeFileSync(cfg3, readFileSync(cfg, "utf8").replace("prog.sh", "prog3.sh"));
    const quick = join(base, "quick-ms"); writeFileSync(quick, "600000"); const up = () => startTestServer({ config: cfg3, state: state3, env: { ...process.env, APAD_TEST: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_TEST_RC: "on", APAD_TEST_QUICK_FILE: quick } });
    // what one start gave Claude Code: how often the message, whether the options are whole, and which conversation
    const begin = async (path: string, body: unknown) => { rmSync(argv, { force: true }); const r = await api(path, "POST", body); if (!r.session) return { id: "", sid: "", got: `refused: ${r.error}` };
      const ran = await until(() => existsSync(argv), 20_000), a = ran ? readFileSync(argv, "utf8").split("\n") : [], at = a.indexOf("--resume");
      return { id: r.session.id as string, sid: r.session.claudeSessionId as string, got: `${a.filter((x) => x === msg).length} ${` ${a.join(" ")} `.includes(` ${opts} `) && (/reduced/.test(path) || a.slice(a.indexOf("--disallowedTools")).includes("Bash")) ? "options" : "no options"}${at >= 0 ? ` resume ${a[at + 1]}` : ""}` }; };
    const end = async (id: string) => { await api(`/api/sessions/${id}/kill`, "POST"); await until(async () => !(await api("/api/sessions")).sessions.find((s: any) => s.id === id)?.running, 10_000); };
    const talk = (sid: string) => { const f = transcriptPath({ configDir: home } as any, proj, sid); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, JSON.stringify({ type: "user", timestamp: new Date().toISOString(), sessionId: sid, message: { role: "user", content: msg } }) + "\n"); };
    srv = await up();
    const one = await begin("/api/sessions", { path: proj, args: extra }); talk(one.sid); await end(one.id);
    const two = await begin(`/api/sessions/${one.id}/resume`, {}); await end(two.id);
    const three = await begin(`/api/sessions/${two.id}/resume`, {}); await end(three.id);
    check("a session started with its first message among the options gives it once: not when it is resumed, nor resumed again; its options stay", one.got === "1 options" && two.got === `0 options resume ${one.sid}` && three.got === two.got, JSON.stringify([one, two, three]));

    const lost = await begin("/api/sessions", { path: proj, args: extra }); await end(lost.id); const again = await begin(`/api/sessions/${lost.id}/retry-reduced`, {}); await end(again.id);
    const came = await begin("/api/sessions", { path: proj, args: extra }); talk(came.sid); await end(came.id); const on = await begin(`/api/sessions/${came.id}/retry-reduced`, {}); await end(on.id);
    const cont = await begin("/api/sessions", { path: proj, args: extra, mode: "continue" }); writeFileSync(turnFile(join(state3, "usage"), cont.id), JSON.stringify({ s: "work", at: Date.now() })); await end(cont.id); const cont2 = await begin(`/api/sessions/${cont.id}/retry-reduced`, {}); await end(cont2.id);
    check("the retry without APAD's extras gives the message again only when it never reached Claude; when it did, the conversation goes on without it", lost.got === "1 options" && again.got === "1 options" && on.got === `0 options resume ${came.sid}` && cont.got === "1 options" && cont2.got === "0 options", JSON.stringify([lost, again, came, on, cont, cont2]));

    // hooks and status line off: what the conversations hold tells it; a conversation only opened again holds nothing new
    const dir3 = join(transcriptPath({ configDir: home } as any, proj, "x"), ".."); rmSync(dir3, { recursive: true, force: true });
    const c1 = await begin("/api/sessions", { path: proj, args: extra, mode: "continue" }); talk(crypto.randomUUID()); await end(c1.id); const c2 = await begin(`/api/sessions/${c1.id}/retry-reduced`, {}); await end(c2.id);
    const past = crypto.randomUUID(); talk(past); await Bun.sleep(5);
    const p1 = await begin("/api/sessions", { path: proj, args: extra, mode: "resume", resumeId: past }); appendFileSync(join(dir3, `${past}.jsonl`), JSON.stringify({ type: "mode", timestamp: new Date().toISOString() }) + "\n"); await end(p1.id); const p2 = await begin(`/api/sessions/${p1.id}/retry-reduced`, {}); await end(p2.id);
    check("where hooks are off, a message said in a continued conversation is not given again; one that a resumed conversation does not hold is", c2.got === "0 options" && p2.got === `1 options resume ${past}`, JSON.stringify([c1, c2, p1, p2]));

    { // Claude Code ends with an error at once: before the message reached it → once more without Remote Control; after → Resume
      const now = async () => (await api("/api/sessions")).sessions as any[]; rmSync(argv, { force: true });
      const quit = async (said: boolean) => { writeFileSync(die, said ? "said" : "unsaid"); const id = (await api("/api/sessions", "POST", { path: proj, args: extra })).session.id as string; let s: any, next: any;
        await until(async () => { const l = await now(); s = l.find((x) => x.id === id) ?? s; next = l.find((x) => x.retryOf === id); return !!next || !!s?.reached; }, 20_000); rmSync(die, { force: true }); return { rc: s?.rc?.on, next: !!next, quick: s?.quickExit, reached: s?.reached, can: s?.canResume, failed: s?.failed, id }; };
      const after = await quit(true), go = await begin(`/api/sessions/${after.id}/resume`, {}), left = (await now()).find((x) => x.id === go.id)?.leftOut; await end(go.id); const before = await quit(false);
      check("a session that ended by itself with an error says so", after.failed === true, JSON.stringify(after));
      check("a session that ends at once is started again without Remote Control only when its message had not reached Claude; else Resume goes on, and says what it left out", after.rc && !after.next && after.quick && after.reached && after.can && /^0 options resume /.test(go.got) && JSON.stringify(left) === '["the first message"]' && before.next, JSON.stringify([after, go, left, before]));
    }
    { const h = await api("/api/helper", "POST", {}); await end(h.session?.id ?? ""); const n = (await api("/api/sessions")).sessions.length, r = await api(`/api/sessions/${h.session?.id}/retry-reduced`, "POST", {}), m = (await api("/api/sessions")).sessions.length;
      check("a helper is never started without APAD's options, so its opening message cannot go out again that way", !!h.session && !r.session && /PERSONAL folder/.test(r.error ?? "") && n === m, JSON.stringify([h.session?.mode ?? h, r, n, m])); }

    // an entry as an earlier version saved it, live when that version was stopped for its update
    await stop(); const sid = crypto.randomUUID(), old3 = crypto.randomUUID(), file = join(state3, "sessions.json"), saved = JSON.parse(readFileSync(file, "utf8")); talk(sid);
    saved.sessions = [{ id: old3, path: proj, name: "demo", label: "", mode: "new", resumeId: null, extra, claudeSessionId: sid, transcriptPath: null, startedAt: new Date().toISOString(), endedAt: null, exitCode: null, state: "live" }]; writeFileSync(file, JSON.stringify(saved));
    srv = await up(); const was = await begin(`/api/sessions/${old3}/resume`, {});
    check("a session saved by an earlier version with the message among its options, resumed after the update: the message is not given again, the options are", was.got === `0 options resume ${sid}`, JSON.stringify(was));
  }
} catch (e) { check("ran to the end", false, String((e as Error).stack ?? e)); }
finally { ws?.close(); await stop(); rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
const bad = results.filter((x) => !x).length;
console.log(`turns: ${bad ? "FAIL" : "OK"} — ${results.length - bad}/${results.length}`);
process.exit(bad ? 1 : 0);
