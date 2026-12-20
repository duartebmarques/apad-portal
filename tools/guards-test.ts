// bun tools/guards-test.ts [-v] [--time [N]] — SPEC D126 (e), both systems, headless, no network, ~6 s: APAD's own guard rows
// (agent/guards.json) through the playbook's real bin/route-gate, each refused and a near miss let through, in the path forms
// of both systems; the breach counter; the development folder's command hook (`apad __guard`) for Bash and PowerShell; the
// session-start line (`apad __session`); hooks that fail. The counter and the hook's state go to a temp folder.
// `--time [N]` only measures: the middle time of N (20) calls of both hooks beside a program that does nothing.
// One line per check; selftest phase `guards` reads them.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pythonArgv, quietNetSelf, WIN } from "../server/os";
import { apadPython, apadPythonDir } from "../server/python";
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const APAD_DIR = resolve(import.meta.dir, ".."), CLI = join(APAD_DIR, "server", "cli.ts");
const verbose = process.argv.includes("-v");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} guards: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1500)}` : ""}`); };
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
    check("the rows of this project are read without a fault and only restrict", rows.code === 0 && /^RU1 .*deny \(agent\/guards\.json\)/m.test(rows.out) && !/relaxed/.test(rows.out) && Object.keys(JSON.parse(readFileSync(join(APAD_DIR, "agent", "guards.json"), "utf8"))).join() === "rows", rows.out + rows.err);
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
    check("a refusal names the rule, the cause and the way on", /^Refused \(RU4 failure first\): .*Instead: `\.\/apad ci-ledger --rerun <run id>`/m.test(said), said);
    if (PB === REAL) {
      const dir = join(state, "agentic-pipeline-playbook", "breaches"), lines = readdirSync(dir).filter((n) => n.endsWith(".tsv")).map((n) => readFileSync(join(dir, n), "utf8")).join("");
      check("each refusal is counted with its rule and the helper's type, never the command", ["RU1", "RU3", "RU4"].every((id) => new RegExp(`\\t${id}\\tbackend\\tdeny$`, "m").test(lines)) && !/apad-green|rerun|APAD_TEST_NET/.test(lines), lines.slice(0, 400));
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
      const noHook = session(); run([...gateOf(pb), "--install", copy], ""); const on = session();
      for (let i = 0; i < 2; i++) run([...py, join(pb, "bin", "breaches"), "add", "CO12", "--project", copy], ""); refused();
      const counted = session(), all = [noHook, on, counted];
      check("the session-start line, at most 300 characters: OFF while no hook is set; then on with the number of rows, the rules broken most and those that need a mechanism",
        all.every((r) => r.code === 0 && r.out.trim().split("\n").length === 1 && r.out.trim().length <= 300) && /^guards: OFF/.test(noHook.out) && /^guards: on \(\d+ rows\)/.test(on.out) && /most broken: CO12 2, RU4 1; needs a mechanism: CO12 2/.test(counted.out), JSON.stringify(all.map((r) => r.out + r.err)));
      const gate = join(pb, "bin", "route-gate"), good = readFileSync(gate, "utf8"), reads = "    call = json.loads(";
      writeFileSync(gate, good.replace(reads, `    raise RuntimeError("planted")\n${reads}`)); const broken = session(), through = refused();
      writeFileSync(gate, "def broken(:\n"); const syntax = session(); writeFileSync(gate, good);
      writeFileSync(join(copy, "agent", "guards.json"), "{"); const badRows = session();
      check("a routing hook that crashes lets the call through, and the session-start line says the guards are off; a faulty agent/guards.json is named", good.includes(reads) && broken.code === 0 && /^guards: OFF: the playbook's route-gate failed/.test(broken.out) && through.code === 0 && /could not decide/.test(through.err) && /^guards: OFF: /.test(syntax.out) && /guards\.json broken/.test(badRows.out), JSON.stringify([broken, through, syntax, badRows]));
    }
  }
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
