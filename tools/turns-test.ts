// bun tools/turns-test.ts [-v] — D131 what a session is doing (server/turnmark.ts, turnhook.ts), both systems, headless,
// ~5 s: the rule after each hook event, the Claude Code versions that get the hooks, the hook programs themselves, and a
// server that shows what a session's own hooks said. One line per check; selftest phase `turns` reads them.
import "./help";
import { checker } from "./suite";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quietNetSelf, WIN } from "../server/os";
import { nextTurn, readTurn, turnFile, turnsKnown, type Turn } from "../server/turnmark";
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
        await until(async () => { const l = await now(); s = l.find((x) => x.id === id) ?? s; next = l.find((x) => x.retryOf === id); return !!next || !!s?.reached; }, 20_000); rmSync(die, { force: true }); return { rc: s?.rc?.on, next: !!next, quick: s?.quickExit, reached: s?.reached, can: s?.canResume, id }; };
      const after = await quit(true), go = await begin(`/api/sessions/${after.id}/resume`, {}), left = (await now()).find((x) => x.id === go.id)?.leftOut; await end(go.id); const before = await quit(false);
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
