// bun tools/turns-test.ts [-v] — D131 what a session is doing (server/turnmark.ts, turnhook.ts), both systems, headless,
// ~5 s: the rule after each hook event, the Claude Code versions that get the hooks, the hook programs themselves, and a
// server that shows what a session's own hooks said. One line per check; selftest phase `turns` reads them.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quietNetSelf } from "../server/os";
import { nextTurn, readTurn, turnFile, turnsKnown, type Turn } from "../server/turnmark";
import { startTestServer } from "./test-server";
import { until } from "./wait";
await quietNetSelf(); // D109

const verbose = process.argv.includes("-v"), results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} turns: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1500)}` : ""}`); };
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
  const { id, hooks } = await launch(), EV = ["PermissionRequest", "Notification", "PostToolUseFailure", "Interrupt", "StopFailure"];
  check("a session's settings carry the hook for each event with this session's id, beside the hooks that were there", EV.every((e) => new RegExp(`turnhook\\.ts'? ${id} ${e}$`).test(hooks[e]?.[0]?.hooks?.[0]?.command ?? ""))
    && !!hooks.Stop && !!hooks.PostToolUse && !!hooks.UserPromptSubmit, JSON.stringify(hooks));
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
  await hook("turnhook.ts", ["PermissionRequest"], { tool_name: "Bash" }); await sees("ask:permission"); key("\x1b[B"); key("1"); await sees("work");
  await hook("turnhook.ts", ["PermissionRequest"], { tool_name: "AskUserQuestion" }); await sees("ask:question"); key("\r"); await Bun.sleep(1200); seen.push(await shown());
  check("the key that answers a permission ends the waiting at once; one in a question does not, it may have more steps", seen.slice(n).join() === "ask:permission,work,ask:question,ask:question", seen.slice(n).join());
  ws.close(); ws = null;
  await api(`/api/sessions/${id}/kill`, "POST"); await until(async () => (await shown()) === "-", 10_000); const ended = await shown(), kept = !!readTurn(turnFile(join(state, "usage"), id));
  await api(`/api/sessions/${id}`, "DELETE");
  check("an ended session shows no state, and its mark goes with it", ended === "-" && kept && !existsSync(turnFile(join(state, "usage"), id)), JSON.stringify([ended, kept]));
  await stop(); srv = await start("");
  const old = await launch();
  check("a Claude Code that does not know the events gets none of these hooks (it would hold the start with a warning)", !!old.hooks.Stop && EV.every((e) => !(e in old.hooks)), JSON.stringify(Object.keys(old.hooks)));
} catch (e) { check("ran to the end", false, String((e as Error).stack ?? e)); }
finally { ws?.close(); await stop(); rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
const bad = results.filter((x) => !x).length;
console.log(`turns: ${bad ? "FAIL" : "OK"} — ${results.length - bad}/${results.length}`);
process.exit(bad ? 1 : 0);
