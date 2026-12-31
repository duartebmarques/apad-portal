// bun tools/guards-test.ts [-v] [--time [N]] — SPEC D126 (e), both systems, headless, no network, ~20 s: APAD's own guard rows
// (agent/guards.json) through the playbook's real bin/route-gate, each refused and a near miss let through, in the path forms
// of both systems; the breach counter; the development folder's command hook (`apad __guard`) for Bash and PowerShell; the
// session-start line (`apad __session`); hooks that fail. The counter and the hook's state go to a temp folder.
// `--time [N]` only measures: the middle time of N (20) calls of both hooks beside a program that does nothing.
// One line per check; selftest phase `guards` reads them.
import "./help";
import { checker } from "./suite";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pythonArgv, quietNetSelf, WIN } from "../server/os";
import { apadPython, apadPythonDir } from "../server/python";
import * as SG from "./session-guards";
const { BUDGET_MS, CALL_MS } = SG;
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const APAD_DIR = resolve(import.meta.dir, ".."), CLI = join(APAD_DIR, "server", "cli.ts");
const results: boolean[] = [];
const check = checker("guards", results);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-guards-test-")));
const py = pythonArgv(), REAL = join(APAD_DIR, "agentic-pipeline-playbook"), PB = existsSync(join(REAL, "bin", "breaches")) ? REAL : join(APAD_DIR, "server", "fixtures", "playbook");
const state = join(base, "local"), home = join(base, "home"); mkdirSync(home);
const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, XDG_STATE_HOME: state, LOCALAPPDATA: state, CLAUDE_PROJECT_DIR: APAD_DIR };
for (const k of ["PLAYBOOK_FAULT_DIR", "APAD_PLAYBOOK_DIR"]) delete env[k];
// APAD's own Python lies in the folders redirected above: the session-start line under test has to find it there too. On
// Windows a copy, never a link: the folder is deleted at the end. Elsewhere its own variable names the place.
if (apadPython()) { if (WIN) cpSync(apadPythonDir(), join(state, "Programs", "apad-python"), { recursive: true }); else env.XDG_DATA_HOME = dirname(apadPythonDir()); }
const run = (argv: string[], input: string, extra: Record<string, string> = {}, cwd = APAD_DIR) => { const r = Bun.spawnSync(argv, { cwd, stdin: new TextEncoder().encode(input), stdout: "pipe", stderr: "pipe", env: { ...env, ...extra }, windowsHide: true } as any); return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }; };
const call = (tool: string, what: string, more: object = {}) => JSON.stringify({ tool_name: tool, tool_input: /^(Bash|PowerShell)$/.test(tool) ? { command: what } : { file_path: what, content: "x" }, session_id: "t1", agent_id: "a1", agent_type: "backend", cwd: APAD_DIR, ...more });
const gateOf = (pb: string) => [...py!, join(pb, "bin", "route-gate")];
// the first call of a kind is held once for its route file (exit 2 without "Refused"): only a guard row's own refusal counts
const row = (tool: string, what: string) => { const r = run(gateOf(PB), call(tool, what)); return (r.err.match(/^Refused \((RU\d+) /m) ?? [])[1] ?? ""; };

if (process.argv.includes("--time")) {
  const n = Number(process.argv[process.argv.indexOf("--time") + 1]) || 20, c = call("Bash", "git status && ls server"), middle = (argv: string[]) => { const t: number[] = []; for (let i = 0; i < n; i++) { const a = performance.now(); run(argv, c); t.push(performance.now() - a); } return Math.round(t.sort((x, y) => x - y)[n >> 1]); };
  const g = py ? middle(gateOf(PB)) : 0, a = middle(WIN ? [process.execPath, CLI, "__guard"] : [join(APAD_DIR, "apad"), "__guard"]), e = middle(WIN ? ["cmd.exe", "/c", "exit 0"] : ["/bin/true"]);
  console.log(`guards-test: middle of ${n} calls: route-gate ${g} ms, apad __guard ${a} ms, both ${g + a} ms (an empty program ${e} ms)`); rmSync(base, { recursive: true, force: true }); process.exit(0);
}
try {
  if (!py) console.log("ok   guards: skip: no Python 3 runs here, so the playbook's route-gate cannot be tested");
  else {
    const rows = run([...gateOf(PB), "--rows", APAD_DIR], "");
    check("the rows of this project are read without a fault and only restrict; the one permission is the user's, for a push over an own topic branch of this repository", rows.code === 0 && /^RU1 .*deny \(agent\/guards\.json\)/m.test(rows.out) && !/not relaxed(?!: lease-own-topic is not on the integration branch)/.test(rows.out) && Object.keys(JSON.parse(readFileSync(join(APAD_DIR, "agent", "guards.json"), "utf8"))).join() === "rows,permissions" && JSON.stringify(JSON.parse(readFileSync(join(APAD_DIR, "agent", "guards.json"), "utf8")).permissions) === JSON.stringify([{ id: "CO6", scope: "lease-own-topic", remotes: ["github.com/duartebmarques/apad-portal"], recorded: "agent/RULES.md" }]), rows.out + rows.err);
    // [rule, refused calls, near misses that pass]; "P " = the PowerShell tool, "F " = a file an editor tool writes
    const T: [string, string, string[], string[]][] = [
      ["RU1", "the private test network stays on",
        ["APAD_TEST_NET=host ./apad selftest", "export APAD_TEST_NET='host'; ./apad uicheck", "env APAD_TEST_NET=host ./apad selftest", "APAD_QUIET_NET=1 bun tools/gate-test.ts", "P $env:APAD_TEST_NET = 'host'; .\\apad.cmd selftest", "cmd /c \"set APAD_TEST_NET=host&& apad.cmd selftest\"", "P setx APAD_TEST_NET host"],
        ["./apad selftest", "echo \"$APAD_TEST_NET\"", "grep -rn APAD_TEST_NET=host server/", "git commit -m 'docs: never set APAD_TEST_NET=host'", "unset APAD_TEST_NET", "APAD_TEST_NET=hostile ./x", "P $env:APAD_TEST_NET = ''; .\\apad.cmd selftest"]],
      ["RU3", "only the selftest writes its records",
        ["git rev-parse 'HEAD^{tree}' > .git/apad-green", "echo x >> \"$(git rev-parse --git-dir)/apad-green\"", "git rev-parse HEAD | tee /home/u/clone/.git/apad-green", "cp a.json .git/apad-selftest/b.json", "cp -r old .git/apad-selftest", "cd .git && echo x > apad-green", "sed -i s/fail/pass/ .git/apad-selftest/b.json", "dd if=x of=.git/apad-green", "touch .git/worktrees/w/apad-green",
          "P 'x' | Set-Content .git\\apad-green", "P Set-Content -Path C:\\src\\apad\\.git\\apad-green -Value x", "P Copy-Item a.json C:\\src\\apad\\.git\\apad-selftest\\b.json", "F /home/u/apad/.git/apad-green", "F C:\\src\\apad\\.git\\apad-selftest\\b.json", "F .git/worktrees/w/apad-green"],
        ["cat .git/apad-green", "cat .git/apad-green > /tmp/copy.txt", "ls -t .git/apad-selftest/failed", "cp .git/apad-selftest/failed/a.log /tmp/a.log", "sed -n 1,9p .git/apad-selftest/failed/a.log", "./apad selftest > /tmp/apad-selftest.log", "echo 'write .git/apad-green'", "P Get-Content .git\\apad-green", "P Copy-Item .git\\apad-selftest\\failed\\a.log C:\\tmp\\a.log", "F /home/u/apad/tools/apad-green.ts", "F C:\\src\\apad\\docs\\apad-selftest\\a.md"]],
      ["RU4", "a hosted run is rerun only after its failure is saved",
        ["gh run rerun 123 --failed", "gh -R o/r run rerun 123", "git fetch && gh run rerun 123", "gh api -X POST repos/o/r/actions/runs/123/rerun-failed-jobs", "P gh.exe run rerun 123"],
        ["gh run view 123 --log-failed", "gh run list", "gh run rerun --help", "./apad ci-ledger --rerun 123", "P .\\apad.cmd ci-ledger --rerun 123", "echo gh run rerun 123"]],
    ];
    const at = (s: string) => /^P /.test(s) ? row("PowerShell", s.slice(2)) : /^F /.test(s) ? row("Write", s.slice(2)) : row("Bash", s);
    for (const [id, what, hits, misses] of T) {
      const h = hits.filter((s) => at(s) !== id), m = misses.filter((s) => at(s) !== "");
      check(`${id} ${what}: refused in each form of both systems, and what only reads or names it passes`, !h.length && !m.length, JSON.stringify({ "not refused": h, "wrongly refused": m }));
    }
    const said = run(gateOf(PB), call("Bash", "gh run rerun 5")).err;
    if (existsSync(join(PB, "bin", "route-gate-lessons"))) { const l = run([...gateOf(PB), "--lessons", APAD_DIR], ""); // each entry's real miss fires it, its harmless neighbours do not
      check("the lessons of this project (agent/lessons.json, and the private file where there is one) pass their own examples", l.code === 0 && /^TE5 deny .*: ok$/m.test(l.out) && /^lessons: OK/m.test(l.out), l.out + l.err); }
    check("a refusal names the rule, the cause and the way on", /^Refused \(RU4 failure first\): .*Instead: `\.\/apad ci-ledger --rerun <run id>`/m.test(said), said);
    if (PB === REAL) {
      const dir = join(state, "agentic-pipeline-playbook", "breaches"), lines = readdirSync(dir).filter((n) => n.endsWith(".tsv")).map((n) => readFileSync(join(dir, n), "utf8")).join("");
      check("each refusal is counted with its rule and the helper's type, never the command", ["RU1", "RU3", "RU4"].every((id) => new RegExp(`\\t${id}\\tbackend\\tdeny$`, "m").test(lines)) && !/apad-green|rerun|APAD_TEST_NET/.test(lines), lines);
    }
    // ---- the session-start line, in a copy whose playbook can be broken ----
    const copy = join(base, "copy apad"), pb = join(copy, "agentic-pipeline-playbook"); mkdirSync(join(copy, "agent"), { recursive: true });
    for (const d of ["server", "tools"]) cpSync(join(APAD_DIR, d), join(copy, d), { recursive: true, filter: (f) => !/[\\/]fixtures$/.test(f) });
    cpSync(join(APAD_DIR, "agent", "guards.json"), join(copy, "agent", "guards.json"));
    const session = () => run([process.execPath, join(copy, "server", "cli.ts"), "__session"], '{"session_id":"s1","hook_event_name":"SessionStart"}', {}, copy);
    const none = session();
    check("without the playbook's tools the session-start line says the guards are off", none.code === 0 && /^guards: OFF: the playbook folder has no/.test(none.out), none.out + none.err);
    if (PB === REAL) {
      for (const d of ["bin", "patterns", "templates"]) cpSync(join(PB, d), join(pb, d), { recursive: true }); cpSync(join(PB, "CORE.md"), join(pb, "CORE.md"));
      const refused = () => run(gateOf(pb), call("Bash", "gh run rerun 5", { cwd: copy }), { CLAUDE_PROJECT_DIR: copy }, copy);
      const local = join(copy, ".claude", "settings.local.json"), text = () => existsSync(local) ? readFileSync(local, "utf8") : "", put = (t: string | object) => writeFileSync(local, typeof t === "string" ? t : JSON.stringify(t));
      cpSync(join(APAD_DIR, "PROGRAM.files"), join(copy, "PROGRAM.files"));
      const oneLine = (r: { code: number | null; out: string }) => r.code === 0 && r.out.trim().split("\n").length === 1 && r.out.trim().length <= 300;
      const commands = () => (JSON.parse(text() || "{}").hooks?.PreToolUse ?? []).flatMap((e: any) => e.hooks.map((h: any) => h.command)) as string[];
      const ends = (event = "SubagentStop") => (JSON.parse(text() || "{}").hooks?.[event] ?? []) as any[];
      renameSync(join(copy, "agent"), join(base, "agent")); const installed = session(), untouched = !existsSync(join(copy, ".claude")); renameSync(join(base, "agent"), join(copy, "agent"));
      check("an installed APAD (PROGRAM.files, no agent/, no .git) gets no settings from a session start, and the line does not say on", untouched && oneLine(installed) && /^guards: OFF/.test(installed.out), JSON.stringify([untouched, installed]));
      mkdirSync(join(copy, ".git")); // what tells a checkout from an installed copy (server/layout.ts)
      const fresh = session(), set = text(), again = session();
      check("the session start of a fresh development checkout switches the routing hook on and says so; the next one changes nothing",
        oneLine(fresh) && /^guards: on \(\d+ rows\), switched on just now/.test(fresh.out) && commands().length === 1 && /route-gate/.test(commands()[0]) && [ends(), ends("Stop")].every((x) => JSON.stringify(x) === JSON.stringify(JSON.parse(set).hooks.PreToolUse)) && again.out.startsWith("guards: on") && !/just now/.test(again.out) && text() === set, JSON.stringify([fresh, set, again]));
      const other = { matcher: "Bash", hooks: [{ type: "command", command: "true" }] }, own = { permissions: { allow: ["Bash(ls:*)"] }, hooks: { PreToolUse: [other], Stop: [] } };
      put(own); if (!WIN) chmodSync(local, 0o640); const kept = session(), now = JSON.parse(text()), added = now.hooks.PreToolUse.pop(), end = now.hooks.SubagentStop, turn = now.hooks.Stop, mode = statSync(local).mode & 0o777;
      delete now.hooks.SubagentStop; now.hooks.Stop = [];
      check("switching it on keeps what the local settings hold, and who may read them", /^guards: on .*just now/.test(kept.out) && /route-gate/.test(JSON.stringify(added)) && [end, turn].every((x) => JSON.stringify(x) === JSON.stringify([added])) && JSON.stringify(now) === JSON.stringify(own) && (WIN || mode === 0o640), kept.out + kept.err + text() + mode.toString(8));
      const wrong = ["[1]", "{ not json", '{"hooks":[]}', '{"hooks":{"PreToolUse":{}}}'].map((t) => { put(t); const r = session(); return { r, same: text() === t }; });
      check("local settings that are not a JSON object, or whose hooks have another shape, are left alone, and the line, at most 300 characters, says what to fix and to switch the guards on before other work",
        wrong.every(({ r, same }) => same && oneLine(r) && /^guards: OFF: \.claude\/settings\.local\.json .*: fix it first; .*Switch them on before other work: .*__session`$/.test(r.out.trim())), JSON.stringify(wrong));
      // ---- an entry that is there and does not work here: the name route-gate in the settings proves nothing ----
      const G = (d: string) => join(d, "bin", "route-gate").split("\\").join("/"), P = py!.map((a) => a.startsWith("-") ? a : `"${a.split("\\").join("/")}"`).join(" "), entry = (command: string, more: object[] = []) => ({ ...own, hooks: { PreToolUse: [other, { matcher: "*", hooks: [...more, { type: "command", command }] }], Stop: [] } });
      const mended = (r: ReturnType<typeof session>, old: string) => oneLine(r) && /^guards: on \(\d+ rows\), repaired just now/.test(r.out) && !commands().includes(old) && commands().filter((c) => c.includes("route-gate")).length === 1 && commands().some((c) => c.includes(G(pb))) && commands()[0] === "true" && JSON.parse(text()).permissions.allow[0] === "Bash(ls:*)" && !/just now/.test(session().out);
      const elsewhere = join(base, "renamed apad"); put(set); renameSync(copy, elsewhere);
      const moved = run([process.execPath, join(elsewhere, "server", "cli.ts"), "__session"], '{"session_id":"s1"}', { CLAUDE_PROJECT_DIR: elsewhere }, elsewhere), after = readFileSync(join(elsewhere, ".claude", "settings.local.json"), "utf8"); renameSync(elsewhere, copy);
      check("a renamed checkout: the entry with the old path is replaced by one for the new place, and the line says so", oneLine(moved) && /^guards: on \(\d+ rows\), repaired just now/.test(moved.out) && after.split("/renamed apad/").length === 4 && !after.includes("/copy apad/"), JSON.stringify([moved, after]));
      const bad: [string, string, object[]][] = [["an interpreter that is not here (the folder came from the other system)", `"/no such place/python3" "${G(pb)}"`, []], ["a script that is not here, beside another hook of the same entry", `${P} "/no such place/bin/route-gate"`, [{ type: "command", command: "echo mine" }]]];
      const twin = join(base, "other pb"); cpSync(pb, twin, { recursive: true }); bad.push(["the working route-gate of another folder (a copied checkout)", `${P} "${G(twin)}"`, []]);
      for (const [name, command, more] of bad) { const e: any = entry(command, more); e.hooks.SubagentStop = e.hooks.Stop = [other, e.hooks.PreToolUse[1]]; put(e); const r = session(), ok = mended(r, command) && !text().includes(JSON.stringify(command)) && [ends(), ends("Stop")].every((x) => JSON.stringify(x) === JSON.stringify(JSON.parse(text()).hooks.PreToolUse)); check(`an entry with ${name} is replaced, the rest of the file stays, and the line says so`, ok && (!more.length || commands().includes("echo mine")), JSON.stringify([r, text()])); }
      const hand = [`${P} "$CLAUDE_PROJECT_DIR/agentic-pipeline-playbook/bin/route-gate"`, `cd "$CLAUDE_PROJECT_DIR" && ${P} agentic-pipeline-playbook/bin/route-gate`].map((c) => { const e: any = entry(c); e.hooks.SubagentStop = e.hooks.Stop = [e.hooks.PreToolUse[1]]; put(e); const was = text(), r = session(); return { r, same: text() === was }; });
      put({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: py![0], args: [...py!.slice(1), "${CLAUDE_PROJECT_DIR}/agentic-pipeline-playbook/bin/route-gate"] }] }] } }); { const was = JSON.parse(text()).hooks.PreToolUse, r = session(), h = JSON.parse(text()).hooks; hand.push({ r, same: JSON.stringify(h.PreToolUse) === JSON.stringify(was) && [h.SubagentStop, h.Stop].every((x) => JSON.stringify(x?.[0]?.hooks) === JSON.stringify(was[0].hooks)) }); }
      check("a working entry somebody wrote in another form stays as it is, and the line says on", hand.every(({ r, same }) => same && /^guards: on \(\d+ rows\)/.test(r.out) && !/just now/.test(r.out)), JSON.stringify(hand));
      // a checkout whose hook was on before the end of a helper was recorded
      const late = JSON.parse(set), mineEnd = { hooks: [{ type: "command", command: "echo mine-route-gate-notes" }] }; late.hooks.SubagentStop = [mineEnd]; put(late); const first = session(), got = text(), next = session();
      late.hooks.SubagentStop = [mineEnd, late.hooks.PreToolUse[0]];
      check("a hook that is on without the end of a helper gets that entry with the same command, once; an own entry there stays, and the line says so", oneLine(first) && /^guards: on \(\d+ rows\), the end of each helper is recorded from this session on/.test(first.out) && JSON.stringify(JSON.parse(got)) === JSON.stringify(late) && /^guards: on/.test(next.out) && !/from this session on/.test(next.out) && text() === got, JSON.stringify([first, got, next]));
      // ... and one whose hook was on before the end of a turn was checked: the two older entries, an own one beside the new
      const two = JSON.parse(set); two.hooks.Stop = [mineEnd]; put(two); const third = session(), after3 = text(), rest = session(); two.hooks.Stop = [mineEnd, two.hooks.PreToolUse[0]];
      check("a hook that is on without the end of a turn gets that entry with the same command, once; an own entry there stays, and the line says so", oneLine(third) && /^guards: on \(\d+ rows\), the end of a turn is checked for servers left running from this session on/.test(third.out) && after3 === JSON.stringify(two, null, 2) + "\n" && /^guards: on/.test(rest.out) && !/from this session on/.test(rest.out) && text() === after3, JSON.stringify([third, after3, rest]));
      const older = JSON.parse(set); delete older.hooks.SubagentStop; delete older.hooks.Stop; put(older); const one = session();
      check("one that is on for the tool calls alone gets both, and the line names both", oneLine(one) && text() === set && /the end of each helper is recorded, the end of a turn is checked for servers left running from this session on/.test(one.out), JSON.stringify([one, text()]));
      const both: any = JSON.parse(set), gateOnly = both.hooks.PreToolUse[0].hooks[0].command; both.hooks.PreToolUse[0].hooks[0].command = `echo mine >&2; ${gateOnly}`; delete both.hooks.SubagentStop; put(both); const mixedRun = session(), endHooks = JSON.parse(text()).hooks;
      check("a line with work of the user's own beside the gate stays, and only the gate goes to the end of a helper", oneLine(mixedRun) && endHooks.PreToolUse.length === 1 && endHooks.PreToolUse[0].hooks[0].command === `echo mine >&2; ${gateOnly}` && endHooks.SubagentStop?.length === 1 && endHooks.SubagentStop[0].hooks[0].command === gateOnly, JSON.stringify([mixedRun, endHooks]));
      late.hooks.SubagentStop = {}; put(late); const shape = text(), odd = session(), alone = text() === shape, gone = JSON.parse(set); gone.hooks.SubagentStop[0].hooks[0].command = `${P} "/no such place/bin/route-gate"`; put(gone); const back = session();
      check("a SubagentStop of another shape is left alone and the guards stay on; one that runs a script that is gone is replaced", /^guards: on/.test(odd.out) && alone && /repaired just now/.test(back.out) && text() === set && !/from this session on/.test(odd.out), JSON.stringify([odd, back, text()]));
      // Python names itself by its whole path before the reason, and that path can be long
      const far = join(base, "a Python that lies in a folder with a long name, as on a hosted Windows computer"), farPy = join(far, "python3"); mkdirSync(far, { recursive: true }); if (!WIN) writeFileSync(farPy, `#!/bin/sh\necho "${farPy}: can't open file '/no such place/bin/route-gate': [Errno 2] No such file or directory" >&2\nexit 2\n`, { mode: 0o755 });
      const written = [["a script that is gone, its failure hidden", `${WIN ? P : `"${farPy}"`} "/no such place/bin/route-gate" || true`, /correct or remove .*ask the user.*does not work here \(.*can't open file/], ["a gate whose refusals are swallowed", `${P} "${G(pb)}" || true`, /does not work here \(it ends with 0, so a refusal stops nothing\)/]] as [string, string, RegExp][];
      for (const [name, command, why] of written) { put(entry(command)); const r = session(), again = session(); check(`a hand-written entry with ${name} stays, and the line names it and does not say on`, [r, again].every((x) => oneLine(x) && /^guards: OFF: correct or remove the route-gate command in \.claude\/settings\.local\.json/.test(x.out) && why.test(x.out)) && commands().includes(command), JSON.stringify([r, again, text()])); }
      const part = [{ matcher: "WebFetch", hooks: [{ type: "command", command: `${P} "${G(pb)}"` }] }, { matcher: "*", hooks: [{ type: "command", command: `${P} "${G(pb)}"`, if: "Bash(git *)" }] }].map((e) => { put({ hooks: { PreToolUse: [e] } }); const r = session(), pre = JSON.parse(text()).hooks.PreToolUse; return { r, pre, ok: /^guards: on .*switched on just now/.test(r.out) && pre.length === 2 && JSON.stringify(pre[0]) === JSON.stringify(e) && pre[1].matcher === "*" && !pre[1].hooks[0].if }; });
      check("a working gate that covers only some calls does not count as on: it stays, and one for every tool is added beside it", part.every((x) => x.ok), JSON.stringify(part));
      const notes = "echo mine-route-gate-notes; exit 1", named = `${P} "/no such place/mine-route-gate-notes"`; put({ hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: notes }, { type: "command", command: named }] }] } }); const beside = session();
      check("a user's own hook that only has route-gate in its text is no gate: it stays, and the gate is added beside it", /^guards: on .*switched on just now/.test(beside.out) && commands().length === 3 && commands()[0] === notes && commands()[1] === named, JSON.stringify([beside, text()]));
      // another start writes the entry between this one's two looks at the file: here the old entry's own interpreter does it
      const mid = join(base, "mid"), py3 = join(mid, "python3"); mkdirSync(mid); writeFileSync(join(mid, "set.json"), set); writeFileSync(py3, `#!/bin/sh\ncp "${join(mid, "set.json").split("\\").join("/")}" "${local.split("\\").join("/")}"\nexit 1\n`, { mode: 0o755 });
      put(entry(`"${py3.split("\\").join("/")}" "${G(pb)}"`)); const second = session();
      check("an entry that another session start wrote in the meantime is not written a second time", /^guards: on /.test(second.out) && text() === set, JSON.stringify([second, text()]));
      const rounds: any[] = []; for (let i = 0; i < 3; i++) {
        rmSync(local); const all = await Promise.all([1, 2, 3].map(async () => { const p = Bun.spawn([process.execPath, join(copy, "server", "cli.ts"), "__session"], { cwd: copy, stdin: new TextEncoder().encode("{}"), stdout: "pipe", stderr: "pipe", env, windowsHide: true } as any); return new Response(p.stdout as any).text(); }));
        rounds.push({ all, n: commands().length });
      }
      check("three session starts at the same time leave one entry, and each says on", rounds.every((x) => x.n === 1 && x.all.every((o: string) => /^guards: on /.test(o))), JSON.stringify(rounds));
      const users = join(home, ".claude", "settings.json"); mkdirSync(dirname(users), { recursive: true }); const blocked = JSON.stringify(entry(`${P} "/no such place/bin/route-gate"`)); writeFileSync(users, blocked); put(set); const theirs = session();
      check("a route-gate entry in the user's own settings that does not work is named and never changed", oneLine(theirs) && /^guards: OFF: correct or remove the route-gate command in ~\/\.claude\/settings\.json.*does not work here/.test(theirs.out) && readFileSync(users, "utf8") === blocked, JSON.stringify(theirs)); rmSync(users);
      const never = JSON.stringify(entry(`"${process.execPath.split("\\").join("/")}" -e "setInterval(() => {}, 1000)" "${G(pb)}"`)); put(never); const hung = run([process.execPath, join(copy, "server", "cli.ts"), "__session"], "{}", { APAD_TEST: "1", APAD_TEST_LIMIT_X: "1" }, copy);
      const limitS = JSON.parse(readFileSync(join(APAD_DIR, ".claude", "settings.json"), "utf8")).hooks.SessionStart[0].hooks[0].timeout;
      check("an entry that never answers is ended and left as it is, the line says so; all programs of a session start together get less time than Claude Code gives the hook", oneLine(hung) && /^guards: OFF: the routing hook in the settings did not answer in time/.test(hung.out) && text() === never && CALL_MS <= BUDGET_MS && BUDGET_MS + 5000 <= limitS * 1000, JSON.stringify([hung, limitS]));
      put(set); const on = session();
      for (let i = 0; i < 2; i++) run([...py, join(pb, "bin", "breaches"), "add", "CO12", "--project", copy], ""); refused();
      const counted = session(), all = [on, counted];
      check("the session-start line, at most 300 characters: on, with the number of rows, the rules broken most and those that need a mechanism",
        all.every((r) => r.code === 0 && r.out.trim().split("\n").length === 1 && r.out.trim().length <= 300) && /^guards: on \(\d+ rows\)/.test(on.out) && /most broken: CO12 2, RU4 1; needs a mechanism: CO12 2/.test(counted.out), JSON.stringify(all.map((r) => r.out + r.err)));
      const gate = join(pb, "bin", "route-gate"), good = readFileSync(gate, "utf8"), reads = "    call = json.loads(";
      writeFileSync(gate, good.replace(reads, `    raise RuntimeError("planted")\n${reads}`)); const broken = session(), through = refused();
      writeFileSync(gate, "def broken(:\n"); const syntax = session(); writeFileSync(gate, good);
      writeFileSync(join(copy, "agent", "guards.json"), "{"); const badRows = session();
      check("a routing hook that crashes lets the call through, and the session-start line says the guards are off; a faulty agent/guards.json is named", good.includes(reads) && broken.code === 0 && /^guards: OFF: the playbook's route-gate failed/.test(broken.out) && through.code === 0 && /could not decide/.test(through.err) && /^guards: OFF: /.test(syntax.out) && /guards\.json broken/.test(badRows.out), JSON.stringify([broken, through, syntax, badRows]));
    }
  }
  // Git Bash as Claude Code finds it on Windows: in the usual folders, else beside the git on PATH, never one of the project
  const D = join(base, "D"), exe = (...p: string[]) => { const f = join(D, ...p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, "", { mode: 0o755 }); return f; }, gits = [["Git", "cmd"], ["Git2", "mingw64", "bin"], ["proj", "Git", "cmd"]].map((p) => dirname(exe(...p, WIN ? "git.exe" : "git")));
  const bashes = ["Git", "Git2", "proj/Git", "pf/Git"].map((d) => exe(...d.split("/"), "bin", "bash.exe")), find = (PATH: string, pf = "none") => (SG as any).gitBash?.({ PATH, ProgramFiles: join(D, pf), "ProgramFiles(x86)": join(D, "none"), LOCALAPPDATA: join(D, "none") }, join(D, "proj"));
  const found = [find(gits[0]), find(gits[1]), find(gits[2]), find(gits[0], "pf"), find("")];
  check("on Windows Git Bash is found beside the git on PATH too, after the usual folders, and never inside the project", JSON.stringify(found) === JSON.stringify([bashes[0], bashes[1], undefined, bashes[3], undefined]), JSON.stringify(found));
  // ---- the development folder's command hook ----
  const guard = (tool: string, command: string) => run([process.execPath, CLI, "__guard"], call(tool, command)).code;
  const ps = { blocked: ["Get-Content PERSONAL\\state\\token", "gc .\\personal\\x", "type state\\url", "Get-Content 'C:\\a\\PERSONAL\\x'"], passed: [".\\apad.cmd selftest", "Get-Content server\\state.ts", "Get-ChildItem tools\\"] };
  check("the command hook blocks the personal files for the PowerShell tool too, also in another letter case", ps.blocked.every((c) => guard("PowerShell", c) === 2) && ps.passed.every((c) => guard("PowerShell", c) === 0) && guard("Bash", "cat PERSONAL/x") === 2, JSON.stringify([...ps.blocked, ...ps.passed].map((c) => [c, guard("PowerShell", c)])));
  const junk = run([process.execPath, CLI, "__guard"], "no json");
  check("the command hook given a call it cannot read lets it through and says the guards are off", junk.code === 0 && /guards off/.test(junk.out) && !!JSON.parse(junk.out).systemMessage, junk.out + junk.err);
  const S = JSON.parse(readFileSync(join(APAD_DIR, ".claude", "settings.json"), "utf8")), pre = S.hooks?.PreToolUse?.[0], start = S.hooks?.SessionStart?.[0];
  check("the development folder's settings run the command hook for Bash and PowerShell and the line at each session start, and its sessions' tests open no window (APAD_TEST_NO_OPEN)", pre?.matcher === "Bash|PowerShell" && / __guard /.test(pre.hooks[0].command) && start && !start.matcher && / __session /.test(start.hooks[0].command) && S.env?.APAD_TEST_NO_OPEN === "1", JSON.stringify(S));
  const sh = WIN ? Bun.which("bash") : "/bin/sh";
  if (sh) { // the two commands as Claude Code runs them, with a launcher that works, refuses, breaks or is missing
    const fake = join(base, "fake"); mkdirSync(fake); const as = (body: string | null, command: string) => { rmSync(join(fake, "apad"), { force: true }); if (body !== null) writeFileSync(join(fake, "apad"), `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return run([sh, "-c", command], "{}", { CLAUDE_PROJECT_DIR: fake.split("\\").join("/") }); };
    const g = pre.hooks[0].command, s = start.hooks[0].command, r = { ok: as("exit 0", g), no: as("echo why >&2; exit 2", g), crash: as("exit 1", g), gone: as(null, g), sCrash: as("exit 1", s), sOk: as("echo 'guards: on'", s) };
    check("a command hook that crashes or is missing never blocks (exit 1) and says the guards are off; a refusal still blocks; a session hook that fails says so to the session",
      r.ok.code === 0 && r.no.code === 2 && /why/.test(r.no.err) && [r.crash, r.gone].every((x) => x.code === 1 && /guards off/.test(x.err)) && r.sCrash.code === 0 && /^guards: OFF/m.test(r.sCrash.out) && r.sOk.out.trim() === "guards: on", JSON.stringify(r));
  }
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally { rmSync(base, { recursive: true, force: true }); }
const bad = results.filter((x) => !x).length;
console.log(`guards-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
