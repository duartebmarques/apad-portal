// bun tools/away-test.ts [-v] — D146 "nobody is here" (server/away.ts), both systems, headless, no network, ~20 s: the file is the one
// of the playbook's real bin/route-gate, in both directions, for every kind of project folder; a broken one is no crash; which words of a
// message count; whose words they are; the real hook program before a real forced push; then a real server's list, switch and news.
// Everything happens in a state folder of its own. One line per check; selftest phase `away` reads them.
import "./help";
import { checker, NO_AGENTS, testGit } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { awayAtPrompt, awayDir, awayMany, awayName, awayOf, caseKey, endAway, fileOfKey, OPENING, openingOf, saysAway, setAway, WORDS_HOLD } from "../server/away";
import { pythonArgv, quietNetSelf, WIN } from "../server/os";
import { startTestServer } from "./test-server";
import { until } from "./wait";
await quietNetSelf(); // D109

const APAD_DIR = join(import.meta.dir, ".."), results: boolean[] = [], check = checker("away", results), J = JSON.stringify;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-away-test-"))), local = join(base, "local state");
// before anything reads it: the user's own mode is never touched
process.env.XDG_STATE_HOME = local; process.env.LOCALAPPDATA = local; for (const k of ["CLAUDE_PROJECT_DIR", OPENING, "PLAYBOOK_FAULT_DIR"]) delete process.env[k];
if (!awayDir().startsWith(local)) throw new Error("this test would touch the user's own mode");
const G = (d: string, ...a: string[]) => testGit(["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "protocol.file.allow=always", ...a]).out;
const mk = (...p: string[]) => { const d = join(base, ...p); mkdirSync(d, { recursive: true }); return d; };
const repo = (...p: string[]) => { const d = mk(...p); G(d, "init", "-q"); writeFileSync(join(d, "f"), "1\n"); G(d, "add", "-A"); G(d, "commit", "-qm", "one"); return d; };
const part = async (name: string, f: () => unknown) => { try { await f(); } catch (e) { check(`${name}: ran to the end`, false, String((e as Error).stack ?? e)); } };
const py = pythonArgv(), PB = join(APAD_DIR, "agentic-pipeline-playbook"), GATE = join(PB, "bin", "route-gate"), real = !!py && existsSync(`${GATE}-part`);
const gate = (args: string[], input = "", env: Record<string, string> = {}) => { const r = Bun.spawnSync([...py!, "-B", GATE, ...args], { cwd: base, stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", env: { ...process.env, PYTHONUTF8: "1", ...env }, windowsHide: true } as any); return { code: r.exitCode, out: r.stdout!.toString(), err: r.stderr!.toString() }; };
const refuses = (d: string) => /^unattended until /m.test(gate(["--rows", d]).out);
const push = (d: string) => { const r = gate([], J({ tool_name: "Bash", tool_input: { command: "git push --force origin side" }, session_id: crypto.randomUUID(), agent_id: "a", agent_type: "backend", cwd: d, hook_event_name: "PreToolUse" }), { CLAUDE_PROJECT_DIR: d }); return /"permissionDecision": ?"(\w+)"/.exec(r.out)?.[1] ?? (r.code === 2 ? "deny" : `none: ${r.code} ${r.out} ${r.err}`); };
const HOLD = WORDS_HOLD, NOW = Date.now(), fileFor = (d: string) => join(awayDir(), awayName(d));
let srv: Awaited<ReturnType<typeof startTestServer>> | null = null, ws: WebSocket | null = null;

try {
  const a = repo("plain repo ü"), tree = join(base, "second tree"), host = repo("host"); G(a, "worktree", "add", "-q", "-b", "topic", tree); mkdirSync(join(a, "deep", "er"), { recursive: true });
  G(host, "submodule", "add", "-q", a, "sub mod"); const bare = mk("no git ü İΣ"), lost = mk("lost"); writeFileSync(join(lost, ".git"), "gitdir: ../gone/.git/worktrees/x\n");
  const link = join(base, "linked"); symlinkSync(a, link, WIN ? "junction" : "dir");
  const PLACES: [string, string][] = [["a repository", a], ["a folder in it", join(a, "deep", "er")], ["a link to it", link], ["a second worktree", tree], ["a submodule", join(host, "sub mod")], ["a folder without git", bare], ["a worktree whose repository is gone", lost], ...(WIN ? [["the same in capitals", a.toUpperCase()] as [string, string]] : [])];
  await part("the file", () => {
    if (!real) return console.log("ok   away: skip: no Python 3 or no playbook here, so the guard itself cannot be asked");
    for (const [what, d] of PLACES) {
      const none = awayOf(d), on = gate(["--unattended", d]), seen = awayOf(d), many = awayMany([d]).get(d), off = gate(["--attended", d]), gone = awayOf(d);
      setAway(d, null); const shown = refuses(d); endAway(d); const ended = !refuses(d); setAway(d, NOW + HOLD); const timed = refuses(d); endAway(d);
      check(`${what}: what the guard's own command switches on, APAD reads, and ends with it; what APAD switches on, the guard refuses by, and asks again after its end`, !none && on.code === 0 && seen?.until === null && many?.until === null && off.code === 0 && !gone && shown && ended && timed, [none, on, seen, many, off, gone, shown, ended, timed]);
    }
    const t = new Date(NOW + 5 * 3600e3), two = (n: number) => String(n).padStart(2, "0"), said = `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}T${two(t.getHours())}:${two(t.getMinutes())}`;
    gate(["--unattended", said, a]); const seen = awayOf(tree)?.until; endAway(tree);
    check("an end that an agent gave is read to the minute, and holds for all worktrees of the project; ended in one, it is ended in all; a submodule is a project of its own", seen === new Date(said).getTime() && !awayOf(a) && awayName(a) === awayName(tree) && awayName(a) !== awayName(join(host, "sub mod")) && awayName(a) !== awayName(host), [said, seen]);
    setAway(a, null); const k = J(JSON.parse(readFileSync(fileFor(a), "utf8"))); endAway(a); gate(["--unattended", a]); const g = J(JSON.parse(readFileSync(fileFor(a), "utf8"))); endAway(a);
    check("the file has the guard's own form, to the letter", k === g, [k, g]);
  });
  await part("the name", () => { // needs only Python, so that it is also seen where the playbook is not (the hosted checks)
    if (!py) return console.log("ok   away: skip: no Python 3 here, so the names cannot be compared with its own");
    const name = (how: string, l: string[]) => { const r = Bun.spawnSync([...py, "-c", `import sys,json,hashlib,os,ntpath; print(json.dumps([hashlib.sha256((${how}).encode('utf-8','surrogatepass')).hexdigest()[:40]+'.json' for p in json.loads(sys.stdin.buffer.read())]))`], { stdin: Buffer.from(J(l)), stdout: "pipe", stderr: "pipe", windowsHide: true } as any); return JSON.parse(r.stdout!.toString()) as string[]; };
    const there = PLACES.filter(([, d]) => d !== lost), its2 = name("os.path.normcase(os.path.realpath(p))", there.map(([, d]) => (d === bare ? d : resolve(d, G(d, "rev-parse", "--git-common-dir").trim())))), mine2 = there.map(([, d]) => awayName(d));
    check("the name of the file is that of the git folder git itself names, made by Python as the guard makes it", J(mine2) === J(its2), there.map(([w], i) => [w, mine2[i], its2[i]]));
    const PATHS = ["C:\\Users\\Zoë Ü\\Proj\\.git", "c:/users/x/.git", "D:\\İstanbul ΟΔΟΣ\\ẞ.git", "\\\\SERVER\\Share\\É\\.git"];
    const mine = PATHS.map((p) => fileOfKey(caseKey(p, true))), its = name("ntpath.normcase(p)", PATHS); // off Windows Python lowers with `str.lower`, which differs for the third
    check("a Windows path becomes the same name as with the guard's Python: small letters, backslashes, other alphabets", mine.every((n, i) => n === its[i] || (!WIN && i === 2)) && caseKey("C:/İ ΟΔΟΣ É", true) === "c:\\İ οδοσ é" && caseKey("/A É", false) === "/A É", [mine, its]);
  });
  await part("broken files", () => {
    setAway(a, null); const f = fileFor(a), bad: [string, string | Uint8Array][] = [["empty", ""], ["half", '{"until": nu'], ["a list", "[1]"], ["nothing", "null"], ["no end", "{}"], ["words", '{"until":"soon"}'], ["a far end", '{"until":1e300}'], ["past", `{"until":${NOW / 1000 - 1}}`], ["no text", new Uint8Array([...Buffer.from('{"until":null,"project":"'), 255, 34, 125])]];
    const r = bad.map(([w, t]) => { writeFileSync(f, t); return [w, awayOf(a), awayMany([a]).size, real ? refuses(a) : false]; }); rmSync(f); mkdirSync(f); const dir = awayOf(a), many = awayMany([a]).size; rmSync(f, { recursive: true });
    check("an empty, half-written, foreign, past or unreadable file, or a folder in its place, counts as somebody being there, as for the guard; no error", r.every((x) => !x[1] && !x[2] && !x[3]) && !dir && !many, r);
    writeFileSync(f, '{"unt'); setAway(a, NOW + HOLD); const over = awayOf(a)?.until; endAway(a); endAway(a); check("such a file is written over, and ending it twice is no error", over === NOW + HOLD && !awayOf(a) && !readdirSync(awayDir()).length, [over, readdirSync(awayDir())]);
  });
  await part("the words", () => {
    const YES = ["Keep going fully autonomous, TODO list is huge, I'll be absent for a while", "continue autonomously", "Please proceed autonomously until the list is done.", "OK, go on unattended", "work autonomously on the open tasks", "Work on the importer autonomously", "You can keep working autonomously", "I want you to continue completely autonomously", "run unattended tonight", "Stay autonomous until tomorrow",
      "I'm going to bed", "I’ll be away for a few hours", "im asleep soon, don't wait for me", "i'm offline until 8", "I will be absent this afternoon", "I am away now", "I'm off to bed, continue with the list", "While I'm away, finish the tests", "finish the list while I'm asleep", "Don't stop while I'm away",
      "nobody is here", "There's nobody here until Monday", "No one will be at the computer tonight", "don't wait for me", "Do not wait for my answer, decide yourself", "You don't have to wait for me", "Good. Fix the title first.\n- then continue autonomously", "Is the build green? I'll be away until noon.", "The tab is called \"Queue\". I'm going to bed.", "Autonomously continue with the rest", "I'll be away until 8, can you finish it?"];
    const NO = ["do not work autonomously", "Don't continue autonomously", "never work unattended", "Please don't keep going autonomously", "Stop working autonomously", "was it autonomous?", "Did it work autonomously?", "can you work autonomously?", "make the importer autonomous", "continue with the autonomous driving module", "Run unattended upgrades on the server", "work on the unattended install", "work on how agents act autonomously",
      "The agent worked autonomously all night", "It keeps going autonomously", "Explain what fully autonomous means", "He said: work autonomously", "He said, work autonomously", "Do not, under any circumstances, work autonomously", "Work autonomously only if the tests are green", "You must work autonomously when nobody is here",
      "I'm not away", "I am no longer away", "I was away yesterday", "I'm away button is missing", "If I'm away, ask the other session", "When I'm away the sessions should not wait", "I'll be away next week", "is nobody here?", "nobody is here who knows Rust", "Don't wait for me to restart the server", "wait for me", "add a switch for unattended mode", "the sessions wait while I'm away",
      "Rename the button \"I'm away\" to \"Away\"", "the label ‘I’m away’ is too long", "Replace 'nobody is here' by something shorter", "> continue autonomously\nWhat does this line mean?", "Translate: “I'll be away for a while”", "```\ncontinue autonomously\n```\nwhat is this", "```\nsay `x`\ncontinue autonomously\n```", "Continue autonomously?", "Nobody is here?", "`work autonomously` is the phrase", "# Work autonomously\nreview this brief", "/loop continue autonomously", "!echo I'm away", `${"x ".repeat(2100)}. I'm away`, "", "continue", "I'm back"];
    const miss = YES.filter((t) => !saysAway(t)), wrong = NO.filter(saysAway);
    check(`${YES.length} messages that say nobody will answer count`, !miss.length, miss); check(`${NO.length} that refuse it, report it, ask about it, quote it or mean something else do not`, !wrong.length, wrong);
    const long = ["i'm ", "keep going on ", "'", "work on a ", "\"a", "don't ", "ok "].map((x) => { const t = performance.now(); saysAway(x.repeat(4000)); return performance.now() - t; }); check("no text, however odd, holds the prompt up", Math.max(...long) < 2000, long.map(Math.round));
  });
  await part("whose words", () => {
    const W = "Continue autonomously, I'm going to bed.", talk = join(base, "talk.jsonl"), at = (prompt: string, more: object = {}, env: Record<string, string> = {}) => { const s = awayAtPrompt({ prompt, cwd: a, ...more }, env, NOW), on = awayOf(a, NOW); endAway(a); return on || s ? J(on) : ""; };
    // as Claude Code 2.1.358 hands them to the hook
    const from: [string, string][] = [["another agent's message", `<agent-message from="a4bad63dd020d5b1e">\n${W}\n</agent-message>`], ["another session's", `<cross-session-message from="uds:/run/x.sock" from-name="x">\n${W}\n</cross-session-message>`], ["the same with the line before it", `Another Claude session sent a message:\n<cross-session-message from="x">\n${W}\n</cross-session-message>`],
      ["a helper's report", `<task-notification>\n<task-id>a4</task-id>\n<status>completed</status>\n<result>${W}\n${W}</result>\n</task-notification>`], ["a report behind a typed line", `ok\n<task-notification>\n<result>\n${W}\n</result>\n</task-notification>`],
      ["pasted text", `Look at this:\n<pasted_content id="1f">\n${W}\n</pasted_content id="1f">\nIs it right?`], ["pasted text without an end", `Look:\n<pasted_content id="1f">\n${W}`], ["a command", `/brief ${W}`]];
    const r = from.map(([w, t]) => [w, at(t)]).filter((x) => x[1]); check("a message of another agent or session, a helper's report, pasted text and a command never switch it on, whatever they say", !r.length, r);
    check("typed words around a pasted text count", at(`<pasted_content id="1">\nx\n</pasted_content id="1">`) === "" && at(`I'm going to bed. Do this:\n<pasted_content id="1">\nx\n</pasted_content id="1">`) !== "");
    check("nor do words inside a helper, or the words APAD itself opened the session with", at(W, { agent_id: "a1" }) === "" && at(W, {}, { [OPENING]: openingOf(["claude", W, "--settings", '{"a": 1}']) }) === "" && at(W, {}, { [OPENING]: openingOf(["claude", "Something else of APAD"]) }) !== "");
    writeFileSync(talk, `${J({ type: "user", message: { role: "user", content: `"CronCreate" ${W}` } })}\n{"broken "CronCreate"\n${J({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t", name: "CronCreate", input: { cron: "43 20 1 1 *", prompt: `${W} Again.` } }] } })}`);
    check("a prompt that the session set a timer for does not count; the person's own of other words does, also where the conversation cannot be read", at(`${W} Again.`, { transcript_path: talk }) === "" && at(W, { transcript_path: talk }) !== "" && at(W, { transcript_path: join(base, "none") }) !== "" && at(W, { transcript_path: 7 }) !== "");
    const ends = ([null, NOW + 2 * HOLD, NOW + 1000] as (number | null)[]).map((u) => { setAway(a, u); awayAtPrompt({ prompt: W, cwd: a }, {}, NOW); return awayOf(a, NOW)?.until; }); endAway(a);
    check("words hold for 24 hours; they never shorten a later end or an open one, and lengthen a nearer one", J(ends) === J([null, NOW + 2 * HOLD, NOW + HOLD]) && at(W) === J({ until: NOW + HOLD }), ends);
    const odd = [{}, { prompt: 5 }, { prompt: W }, { prompt: W, cwd: join(base, "gone") }, { prompt: W, cwd: 3 }].map((x) => awayAtPrompt(x as any, {}, NOW)); check("without a folder, or with input of another shape: nothing, and no error", odd.every((x) => x === "") && !readdirSync(awayDir()).length, odd);
  });
  const usage = mk("usage"), hook = (prompt: string, env: Record<string, string> = {}, event = "UserPromptSubmit") => { const r = Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "cutoffhook.ts"), "s-1", event], { stdin: Buffer.from(J({ hook_event_name: event, prompt, cwd: base })), stdout: "pipe", stderr: "pipe", windowsHide: true, env: { ...process.env, APAD_USAGE_DIR: usage, CLAUDE_PROJECT_DIR: a, ...env } } as any); return { code: r.exitCode, out: r.stdout!.toString() }; };
  await part("the hook", () => {
    const before = real ? push(a) : "ask", quiet = hook("make the importer autonomous"), still = awayOf(a), other = hook("I'm going to bed", {}, "PostToolUse"), none = awayOf(a), h = hook("Keep going autonomously, I'm going to bed"), on = awayOf(a), after = real ? push(a) : "deny", line = JSON.parse(h.out).hookSpecificOutput; endAway(a); const back = real ? push(a) : "ask";
    check("the real hook: a message with such words sets the mode before the session's first step, and one line says so, why it is not more than a refusal, and how it ends; other words and other events do nothing", quiet.code === 0 && !quiet.out && !still && !other.out && !none && h.code === 0 && !!on?.until && line.hookEventName === "UserPromptSubmit" && /nobody will answer/.test(line.additionalContext) && /permits nothing/.test(line.additionalContext) && !line.additionalContext.includes("\n"), [quiet, still, other, none, h, on]);
    check(`a forced push is a question before, refused after, a question again once it is ended${real ? "" : " (skip: no guard here)"}`, before === "ask" && after === "deny" && back === "ask", [before, after, back]);
    const blocked = join(base, "a file"); writeFileSync(blocked, ""); const f = hook("I'm going to bed", { XDG_STATE_HOME: blocked, LOCALAPPDATA: blocked }); check("where the mode cannot be written: the prompt goes on, nothing is claimed, and the fault is recorded", f.code === 0 && !f.out && readdirSync(join(usage, "s-1.faults")).length === 1, f);
  });
  await part("the server", async () => {
    const root = mk("projects"), state = join(base, "state"), cfg = join(base, "c.md"), prog = join(base, "prog.ts"), p1 = repo("projects", "One ü"), p2 = mk("projects", "two"), out = mk("outside");
    writeFileSync(prog, `${NO_AGENTS}if (process.argv.includes("--settings")) require("node:fs").writeFileSync(${J(join(base, "opening"))}, process.env.${OPENING} ?? "none");\nsetInterval(() => {}, 1000);\n`); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${mk("home")}\n`);
    setAway(p2, NOW + HOLD); // on before the server starts
    srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST: "1", APAD_TEST_TURNS: "on", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    const call = async (path: string, body?: unknown, head: Record<string, string> = {}) => { const r = await fetch(`${srv!.base}${path}`, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json", ...head }, ...(body === undefined ? {} : { body: J(body) }) }); return { s: r.status, j: await r.json() as any }; };
    const of = async (p: string) => (await call("/api/projects")).j.projects.find((x: any) => x.path === p)?.away, AT = "/api/projects/away", switchIt = (path: unknown, on: unknown, head = {}) => call(AT, { path, on }, head);
    const start = [await of(p1), await of(p2)], s = (await call("/api/sessions", { path: p1, say: "Look at this task" })).j.session, mine = async () => (await call("/api/sessions")).j.sessions.find((x: any) => x.id === s.id)?.away;
    check("the list says of each project whether somebody is there and when it ends, from the server's start on", start[0] === null && start[1]?.until === NOW + HOLD && s.away === null, [start, s?.away]);
    const told = await until(() => existsSync(join(base, "opening"))) && readFileSync(join(base, "opening"), "utf8"); check("a session gets the mark of the words APAD opened it with", !!told && told.split(",").includes(openingOf(["x", "Look at this task"])), told);
    const news: any[] = []; ws = new WebSocket(`${srv.base.replace("http", "ws")}/ws/events?token=${srv.token}`); ws.onmessage = (e) => { try { news.push(JSON.parse(String(e.data))); } catch {} }; await until(() => ws!.readyState === 1);
    const heard = (on: boolean) => news.some((m) => m.type === "projects") && news.some((m) => m.type === "sessions" && m.sessions.some((x: any) => x.id === s.id && !!x.away === on));
    news.length = 0; setAway(p1, null); const came = await until(() => heard(true)), seen = [await of(p1), await mine()]; news.length = 0; const off = await switchIt(p1, false), went = await until(() => heard(false)), gone = [await of(p1), await mine(), awayOf(p1)];
    check("switched on elsewhere, it comes to the open pages by itself, at the project and its session; the press ends it", came && J(seen) === J([{ until: null }, { until: null }]) && off.s === 200 && off.j.away === null && went && gone.every((x) => x === null), [came, seen, off, went, gone]);
    const on = await switchIt(p1, true), file = awayOf(p1), ref = real ? refuses(p1) : true, twice = await switchIt(p1, true), at2 = await switchIt(p2, true); news.length = 0; setAway(p1, Date.now() + 1500); const ended = await until(() => heard(false));
    check("the press switches it on until the press, also where it had an end, and the guard refuses by it; one with an end ends by itself, and the pages hear of it", on.s === 200 && J(on.j.away) === J({ until: null }) && file?.until === null && ref && twice.s === 200 && at2.j.away?.until === null && ended, [on, file, ref, twice, at2, ended]);
    const no = [await switchIt(out, true), await switchIt(join(root, "none"), true), await switchIt(p1, "yes"), await switchIt(7, true), await call(AT, null), await switchIt(p1, true, { authorization: "Bearer no" }), await switchIt(p1, true, { origin: "http://evil.example" })], codes = no.map((x) => x.s);
    check("another folder, one that is not there, a wrong value, no token and another site's page are refused with a reason, and nothing is written", J(codes) === J([403, 403, 400, 400, 400, 401, 403]) && no.every((x) => !!x.j.error) && !awayOf(out) && !awayOf(p1), no);
    const dir = awayDir(); rmSync(dir, { recursive: true }); writeFileSync(dir, ""); const full = await switchIt(p1, true); rmSync(dir); check("where it cannot be saved, the answer says so", full.s === 500 && /could not be saved/.test(full.j.error), full);
  });
} finally { ws?.close(); if (srv) { srv.proc.kill(); await srv.proc.exited; } rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
const bad = results.filter((x) => !x).length;
console.log(bad ? `FAILED ${bad} of ${results.length}` : `PASS ${results.length}`); process.exit(bad ? 1 : 0);
