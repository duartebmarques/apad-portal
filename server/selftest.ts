// ./apad selftest — headless end-to-end check of the real server (spawned as a subprocess on a
// free port with a temp state dir + config). Prints one verdict line; exit 1 on failure.
// The real `claude` launch sends no input at all (no model tokens): TUI bytes are enough.
import "../tools/help";
import { alive, CAP_MS, HANG_MS, never, OwnPids, until } from "../tools/wait";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { FIXTURE, fixtureDiff } from "./devrecord";
import { dropFolder, endLeftPrograms, OWN_FOLDER, suiteRun, testGit } from "../tools/suite";
import { quietNetSelf } from "./os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
// The system temp folder of the run is a folder of its own, given to every program it starts (TMPDIR, TEMP, TMP): at
// the end it must be empty — a test that leaves a temp folder or file behind is named — and other programs' temp
// files never count. Set before this process starts: Bun.spawn without an env does not pass on later process.env changes.
const OUTPUT_NAME = "selftest-output.log"; // every check of the run, in its temp folder: kept when the run fails (D126)
if (!process.env.APAD_SELFTEST_TMP) {
  const runTmp = mkdtempSync(join(tmpdir(), "apad-t-")); void import("../tools/test-guard").then((g) => g.sweep()).catch(() => {}); // what a test that is gone left running
  const p = Bun.spawn([process.execPath, ...process.argv.slice(1)], { stdio: ["inherit", "inherit", "inherit"], env: { ...process.env, APAD_SELFTEST_TMP: runTmp, TMPDIR: runTmp, TEMP: runTmp, TMP: runTmp } });
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => p.kill(sig));
  let code = await p.exited;
  // exit 2 is the run's own refusal of its arguments: it started nothing. A run stopped from outside (a signal, a
  // timeout) can leave servers running in this folder, and a server whose
  // folder is deleted under it keeps running without it: then the folder stays, and its path is printed
  if (p.signalCode || (code !== 0 && code !== 1 && code !== 2)) {
    let kept = ""; try { if (existsSync(join(import.meta.dir, "..", ".git"))) kept = (await import("../tools/commit-gate")).keepOutput(resolve(import.meta.dir, ".."), `stopped (${p.signalCode ?? `exit ${code}`})\n${readFileSync(join(runTmp, OUTPUT_NAME), "utf8")}`); } catch {} // nothing printed yet, or no git
    console.log(`apad selftest: stopped (${p.signalCode ?? `exit ${code}`}); ${kept ? `its output is kept: ${kept}; ` : ""}${process.argv.includes("--failed") ? "the one rerun this code gets is used, only a whole run that passes clears it; " : ""}its temp folder is left for programs that may still use it: ${runTmp}`);
  } else await dropFolder(runTmp).catch((e) => { console.log(`apad selftest: FAIL — ${(e as Error).message}`); code ||= 1; });
  process.exit(code);
}
const RUN_TMP = process.env.APAD_SELFTEST_TMP, OWN_ENV = process.env;
process.env.APAD_TEST = "1"; // a test run: the test switches (server/testswitch.ts) are honoured here and in the servers it starts
process.env.APAD_TEST_LIMIT_X ??= "20"; // no healthy program runs into a time limit of APAD, however loaded the computer (server/testswitch.ts)
process.env.APAD_HUD_AUTO ??= "off"; // R14: no test server ever installs or updates Claude HUD by itself
process.env.APAD_RUNTIME_KEEP ??= "off"; // D77: no test server fills in runtime/ by itself unless a check asks for it

const APAD_DIR = resolve(import.meta.dir, "..");
// the playbook is a submodule: a checkout without submodules does not have it → the tracked test fixture stands in
const REAL_PB = join(APAD_DIR, "agentic-pipeline-playbook");
const CLI = join(APAD_DIR, "server", "cli.ts");
const WINS = process.platform === "win32"; // the one command line on both systems (R11)
const PB_SRC = existsSync(join(REAL_PB, "templates", "project")) ? REAL_PB : join(APAD_DIR, "server", "fixtures", "playbook");
const PB_ENV: Record<string, string> = PB_SRC === REAL_PB ? {} : { APAD_PLAYBOOK_DIR: PB_SRC };
/** What a suite of its own inherits: never the test playbook that the m6 phase alongside names in this process's environment. A
 *  suite's server, with another home, would bring that one up to date meanwhile (on Windows with other line ends). */
const suiteEnv = (): Record<string, string | undefined> => { const { APAD_PLAYBOOK_DIR: _, ...e } = process.env; return { ...e, APAD_TEST_WRITE_TRACE: "", ...PB_ENV }; };
const verbose = process.argv.includes("-v");
/** `--only a,b`: run only these phases (ids = the names `-v` prints, lower case, spaces as hyphens; `--list` prints
 *  them); a partial run never writes the green record. `--failed` (D126): the phases that failed in the newest whole run
 *  on exactly these files, once; when they pass, that run is complete and the record green. Any other argument is refused, never ignored. */
const PHASE_IDS = ["phase-1", "r12", "phase-m2m3", "configchecks", "session-start", "git-check", "parallel", "git-safety", "git-nested", "git-settings", "m4m5", "qc", "qd", "m6", "r10", "tok", "qe", "paths", "claude", "leak", "personal", "migration", "update", "update-finish", "update-done", "update-after", "update-first", "update-table-1", "update-table-2", "update-states", "release", "notes-sync", "notes-guards", "notes-both", "notes-ended", "notes-portal", "notes-stops", "notes-itself", "notes-work", "notes-ends", "notes-record", "notes-starts", "notes-quick", "notes-waits", "notes-memory", "notes-move", "fix", "artifacts", "cutoff", "turns", "backup", "project-gate", "safety", "penpot", "work", "project-look", "faults", "reports", "sending", "report-guard", "report-ask", "post-guard", "post-guard-real", "flows", "reports-dev", "receive", "suggest", "workflows", "rules", "gate", "dumb-agent", "guards", "project-update", "ci-tools", "orphans", "port-filter", "agents", "own-push", "away", "python", "hud", "screen-wait", "nudge", "native", "integrate", "sweep"];
/** How long a phase takes, roughly: the longest start first. `--shard k/n` (hosted checks: n computers at once): every phase
 *  is in exactly one shard. The heaviest first, each to the lightest shard so far. The weights only balance; a phase without one counts as 40, and a wrong one costs time, never a check. integrate, python and sweep run after the others (Windows), so they weigh more than their time. */
const WEIGHT: Record<string, number> = { update: 110, "update-finish": 90, "update-done": 90, "update-after": 70, "update-first": 20, "update-table-1": 250, "update-table-2": 200, "update-states": 700, "project-update": 435, m6: 410, "git-safety": 150, "git-nested": 110, "git-settings": 170, "port-filter": 80, penpot: 600, sending: 230, guards: 100, faults: 100, orphans: 100, "git-check": 347, gate: 347, "dumb-agent": 170, artifacts: 313, leak: 299, personal: 263, migration: 248, release: 241, "notes-sync": 260, "notes-guards": 330, "notes-move": 250, "notes-both": 430, "notes-ended": 320, "notes-portal": 270, "notes-stops": 320, "notes-itself": 420, "notes-work": 490, "notes-ends": 480, "notes-record": 200, "notes-starts": 100, "notes-quick": 400, "notes-waits": 150, "notes-memory": 150, native: 195, qc: 190, parallel: 189, configchecks: 185, m4m5: 179, qe: 172, r10: 169, tok: 156, hud: 147, backup: 150, "project-gate": 150, safety: 300, "post-guard-real": 100, r12: 145, qd: 139, suggest: 132, paths: 130, python: 390, integrate: 400, sweep: 160 };
function shardOf(ids: string[], k: number, n: number): string[] {
  const w = (x: string) => WEIGHT[x] ?? 40, bins = Array.from({ length: n }, () => ({ sum: 0, ids: [] as string[] }));
  for (const id of [...ids].sort((x, y) => w(y) - w(x) || (x < y ? -1 : 1))) { const b = bins.reduce((p, q) => (q.sum < p.sum ? q : p)); b.sum += w(id); b.ids.push(id); }
  return bins[k - 1].ids;
}
const phaseId = (label: string) => label.toLowerCase().replace(/ \(.*\)$/, "").replace(/\s+/g, "-");
const FAILED = process.argv.slice(2).includes("--failed");
let ONLY: Set<string> | null = (() => {
  const a = process.argv.slice(2); if (FAILED && a.some((x) => x !== "--failed" && x !== "-v")) { console.log("apad selftest: --failed goes with -v only: the run that failed names the phases"); process.exit(2); } let only: Set<string> | null = null;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "-v" || a[i] === "--failed") continue;
    const sh = a[i] === "--shard" ? a[++i] : a[i].startsWith("--shard=") ? a[i].slice(8) : undefined;
    if (sh !== undefined) {
      const m = /^([1-9]\d?)\/([1-9]\d?)$/.exec(sh), k = Number(m?.[1]), n = Number(m?.[2]);
      if (!m || k > n) { console.log(`apad selftest: --shard needs k/n, such as 1/4`); process.exit(2); }
      only = new Set([...(only ?? []), ...shardOf(PHASE_IDS, k, n)]); continue;
    }
    if (a[i] === "--list") { console.log(PHASE_IDS.join("\n")); process.exit(0); }
    const v = a[i] === "--only" ? a[++i] : a[i].startsWith("--only=") ? a[i].slice(7) : undefined;
    if (v === undefined) { console.log(`apad selftest: unknown argument ${JSON.stringify(a[i])} (use -v, --only <phase>[,<phase>…], --failed, --shard <k>/<n>, --list)`); process.exit(2); }
    const ids = v.split(",").map((x) => x.trim()).filter(Boolean), bad = ids.filter((x) => !PHASE_IDS.includes(x));
    if (!ids.length || bad.length) { console.log(`apad selftest: --only needs phase names from --list${bad.length ? `; unknown: ${bad.join(", ")}` : ""}`); process.exit(2); }
    only = new Set([...(only ?? []), ...ids]);
  }
  return only;
})();
const t0 = performance.now();
const results: { name: string; ok: boolean; detail?: string; phase?: string }[] = [];
/** the phase a check runs in (phases run side by side): a failed run names its phases, for a rerun of only those */
const inPhase = new (require("node:async_hooks").AsyncLocalStorage)();
const spawnedPids = new OwnPids(); // every session pid we caused; all must be dead at the end
const serverPids = new OwnPids(); // every server we started
const OUTPUT = join(RUN_TMP, OUTPUT_NAME);
const toFile = (s: string) => { try { appendFileSync(OUTPUT, s + "\n"); } catch {} };
const log = (s: string) => { toFile(s); if (verbose) console.error(s); };
// D60: the selftest never writes into the folder it tests. Snapshot of its files now, compared at the end;
// .git, the playbook (E2), Claude Code's own .claude/ files (E8) and personal entries that exist already (a live
// instance keeps running next to this run) are left out — a personal entry the run CREATES is caught.
const TC = await import(join(APAD_DIR, "tools", "tree-check.ts"));
const preexisting = new Set((require("node:fs").readdirSync(APAD_DIR) as string[]).map((n) => n.toLowerCase()));
const progTops = new Set(((await import(join(APAD_DIR, "server", "layout.ts"))).programList(APAD_DIR) as { path: string }[]).map((e) => e.path.split("/")[0].toLowerCase()));
const notTested = (rel: string) => { const top = rel.split("/")[0].toLowerCase(); return /^(\.git|agentic-pipeline-playbook|node_modules)$/.test(top) || /^agent\/(private|evidence)(\/|$)/i.test(rel) || /^\.claude\/(?!settings\.json$)/i.test(rel) || (!progTops.has(top) && preexisting.has(top)); };
const SNAP0 = TC.snapshot(APAD_DIR, notTested);
// D126: the tree under test, taken before the run and compared after it: a record speaks only of files that stayed the same
const GATE = existsSync(join(APAD_DIR, ".git")) && Bun.which("git") ? await import("../tools/commit-gate") : null;
const treeNow = () => { try { return GATE?.treeOf(APAD_DIR, true) ?? ""; } catch (e) { return `unknown (${(e as Error).message})`; } };
const TREE0 = treeNow();
/** why this run says nothing about the tree it runs on, as far as the playbook goes; "" = nothing in the way */
const otherPlaybook = () => { try { return /^[0-9a-f]+$/.test(TREE0) ? GATE?.playbookProblem(APAD_DIR, TREE0) ?? "" : ""; } catch (e) { return (e as Error).message; } };
const PLAYBOOK0 = otherPlaybook();
/** `--failed`: the run this one completes. Taken here, before the first check: from now on this code has had its rerun. */
const AGAIN = !FAILED ? null : (() => {
  const r = ((): import("../tools/commit-gate").Rerun | { why: string } => {
    if (!GATE) return { why: "only a development checkout with git keeps the runs that failed" };
    if (!/^[0-9a-f]{40,64}$/.test(TREE0)) return { why: `git could not name the files under test: ${TREE0}` };
    try { return GATE.beginRerun(APAD_DIR, TREE0); } catch (e) { return { why: (e as Error).message }; }
  })();
  if ("why" in r) { console.log(`apad selftest: --failed ran nothing: ${r.why}. Run the whole selftest`); process.exit(2); }
  return r;
})();
/** A whole run's mark that it has begun (D126): gone with its result, so one that is stopped leaves it. */
const MARK = (() => { if (ONLY || FAILED || !GATE || !/^[0-9a-f]{40,64}$/.test(TREE0) || PLAYBOOK0) return ""; try { return GATE.beginRun(APAD_DIR, TREE0); } catch (e) { log(`this run could not be marked as begun: ${(e as Error).message}`); return ""; } })();
if (AGAIN) { ONLY = new Set(AGAIN.first.phases!.failed); log(`only the phases that failed in the run of ${AGAIN.first.at}: ${[...ONLY].join(",")}`); }

/** The stand-ins print `ARGV:<json>` and write the same JSON to a file named on an `ARGVFILE:` line: Windows' console
 *  layer (ConPTY) re-renders a line longer than the terminal is wide, so the long command line is read from the file. */
const ARGV_DIR = join(tmpdir(), `apad-selftest-argv-${process.pid}`);
const ARGV_JS = (expr: string) => `{ const fs = require("node:fs"); fs.mkdirSync(${JSON.stringify(ARGV_DIR)}, { recursive: true }); const f = require("node:path").join(${JSON.stringify(ARGV_DIR)}, process.pid + ".json"); fs.writeFileSync(f, JSON.stringify(${expr})); console.log("ARGVFILE:" + f); console.log("ARGV:" + JSON.stringify(${expr})); }`;
/** Screen text as one line: escape sequences and line breaks taken out. Windows' console layer wraps a line longer than
 *  the terminal is wide, at any column, so a stand-in's line that holds a path may come back split inside a word; once the
 *  screen scrolls it puts a backspace before that line break. */
const flat = (text: string) => text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\x08(?=\r)|[\r\n]/g, "");
/** Whether the screen shows `re`, as printed or wrapped. */
const shows = (text: string, re: RegExp | string) => typeof re === "string" ? text.includes(re) || flat(text).includes(re) : re.test(text) || re.test(flat(text));
function argvFromText(text: string): string[] {
  const f = (text.match(/ARGVFILE:(\S+\.json)/) ?? flat(text).match(/ARGVFILE:(.+?\.json)/))?.[1];
  if (f) { try { return JSON.parse(readFileSync(f, "utf8")); } catch {} }
  const m = text.match(/ARGV:(\[.*\])/); try { return m ? JSON.parse(m[1]) : []; } catch { return []; }
}
/** D60: every APAD session ends with the PERSONAL guard (`--disallowedTools` + rules on PERSONAL/, state/, the
 *  config); `guardOf` returns those rules, `userArgv` the argv without them (what the owner's options produced). */
const GUARD_RULE = /^(Read|Edit|Write)\(\/\/.*\/(PERSONAL\/\*\*|state\/\*\*|APAD\.config\.md\*)\)$/;
function guardAt(argv: string[]): number { const i = argv.lastIndexOf("--disallowedTools"); return i >= 0 && argv.slice(i + 1).some((a) => GUARD_RULE.test(a)) ? i : -1; }
const guardOf = (argv: string[]) => { const i = guardAt(argv); return i < 0 ? [] : argv.slice(i + 1).filter((a) => GUARD_RULE.test(a)); };
const userArgv = (argv: string[]) => { const i = guardAt(argv); return i < 0 ? argv : argv.slice(0, i); };
/** Q4: APAD's own instructions (prompts/artifact-copy.md) go into every session when the file is there; the servers
 *  this run starts use the real APAD folder's, so a session's argv holds one append option whether or not it exists.
 *  `appendCount` counts those options, `appendText` reads the file one names, `wantAppend` is the text a session
 *  whose own instructions are `own` (a helper's prompt file) must get: its own, then APAD's, joined by a blank line. */
const ART_PROMPT = join(APAD_DIR, "prompts", "artifact-copy.md");
const { askInstructions } = await import("./report-ask"); // D123 (n): the lines about a problem of APAD itself, last
const appendCount = (argv: string[]) => argv.filter((x) => /^--append-system-prompt(-file)?(=|$)/.test(x)).length;
const appendText = (argv: string[]) => { const i = argv.indexOf("--append-system-prompt-file"); try { return i < 0 ? null : readFileSync(argv[i + 1], "utf8"); } catch { return null; } };
const wantAppend = (own: string | null) => [own ? readFileSync(own, "utf8") : null, existsSync(ART_PROMPT) ? readFileSync(ART_PROMPT, "utf8") : null, askInstructions() || null].filter((t) => t !== null).join("\n\n") || null;
/** D121: the injected settings carry the cutoff hook for both events, for this session's id, after the artifact hook
 *  (PostToolUse: its own group for every tool); "" = all there, else what is missing. */
function cutoffHooksMissing(settings: any, id: string): string {
  const post = settings?.hooks?.PostToolUse ?? [], prompt = settings?.hooks?.UserPromptSubmit ?? [];
  const cmd = (g: any) => String(g?.hooks?.[0]?.command ?? ""), ours = (c: string, ev: string) => /cutoffhook\.ts'? /.test(c) && new RegExp(` ${id} ${ev}( [\\w-]+)?$`).test(c);
  const p = post.find((g: any) => ours(cmd(g), "PostToolUse")), u = prompt.find((g: any) => ours(cmd(g), "UserPromptSubmit"));
  return [!p ? "PostToolUse hook" : p.matcher !== "*" ? "PostToolUse matcher *" : "", !u ? "UserPromptSubmit hook" : "",
    post[0]?.matcher === TOOL_MATCHER_WANT ? "" : "the artifact hook first"].filter(Boolean).join(", ");
}
const TOOL_MATCHER_WANT = "^mcp__(.+__(publish_version|publish_files|edit_version)|claude_ai_Claude_Docs__export)$";
const permOf = (p: string) => (WINS ? "//" + p.replace(/^([A-Za-z]):/, (_m, d) => d.toLowerCase()).replace(/\\/g, "/") : "/" + p); // Claude Code rule paths
function check(name: string, ok: boolean, detail = "") {
  results.push({ name, ok, detail, phase: inPhase.getStore() });
  log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? " — " + (ok ? detail.slice(0, 1500) : detail).replace(/\r?\n/g, "\\n") : ""}`); // one line; a failed one whole
}
const until2 = until;

// ---- fixture ----
// real path: on Windows the temp folder is often written with an 8.3 short name (RUNNER~1); APAD works on real paths
const tmp = require("node:fs").realpathSync.native(mkdtempSync(join(tmpdir(), "apad-selftest-")));
process.env.APAD_TEST_PORT_DIR = join(tmp, "ports"); // tools/test-port.ts: the tests this run starts never pick the same port
const { testPort } = await import(join(APAD_DIR, "tools", "test-port.ts"));
const { startTestServer, stalledMs } = await import("../tools/test-server");
// compiled fake Claude Code (R12/R11: a real .exe on Windows), built while the first phases run
const FAKE_EXE = join(tmp, "fake-base.exe");
const fakeBuilt = (() => {
        const src = join(tmp, "fake-src.ts");
        writeFileSync(src, `import { readFileSync } from "node:fs";
  const k = JSON.parse(readFileSync(process.execPath.replace(/\\.exe$/i, ".json"), "utf8"));
  const a = process.argv.slice(2);
  if (k.hang || (k.hangHelp && a[0] === "--help")) await Bun.sleep(600_000);
  if (k.eatFlags && ["--settings", "--session-id", "--append-system-prompt-file", "--allowedTools"].includes(a[0])) { console.error("error: unknown option " + a[0]); process.exit(2); }
  if (k.eatLaunch && a.some((x: string) => x === "--continue" || x === "--resume")) { console.error("error: unknown option"); process.exit(2); }
  if (k.eatRc && a.includes("--remote-control")) { console.error("error: unknown option '--remote-control'"); process.exit(1); }
  if (a.includes("--version")) { console.log((k.version ?? "2.1.325") + " (Claude Code)"); process.exit(0); }
  if (a[0] === "--help") { console.log(k.help); process.exit(0); }
  if (a[0] === "agents") { console.log("[]"); process.exit(0); } // the server's list of this computer's sessions: none (and no argv record over a session's)
  if (a[0] === "auth") { console.log(k.auth ?? '{"loggedIn":true,"authMethod":"claude.ai"}'); process.exit(0); }
  if (k.exitAtOnce) { console.log("Error: something is wrong with this Claude Code"); process.exit(1); }
  console.log("FAKEARGV:" + a.join(" "));
  console.log("ARGVJSON:" + JSON.stringify(a));
require("node:fs").writeFileSync(process.execPath.replace(/\\.exe$/i, ".argv.json"), JSON.stringify(a)); // exact, not read off a (ConPTY) screen
  for await (const _ of console) {}
  `);
        const b = Bun.spawn([process.execPath, "build", "--compile", src, "--outfile", FAKE_EXE], { stdout: "ignore", stderr: "pipe" });
  return b.exited.then(async (c) => { if (c !== 0) console.error("fake build failed: " + (await new Response(b.stderr).text())); });
})();
// no Claude Code on this machine (CI runners): a stand-in `claude` that answers the probe and idles like a session
const NO_REAL_CLAUDE = !Bun.which("claude");
if (NO_REAL_CLAUDE) {
  const bin = join(tmp, "stand-in-bin"); mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "claude"), `#!/bin/bash
for a in "$@"; do [ "$a" = --version ] && { echo "2.1.325 (Claude Code)"; exit 0; }; done
case "$1" in
  --help) printf 'Usage: claude [options]\\nOptions:\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt[-file]\\n  --allowedTools\\n  --disallowedTools\\nCommands:\\n  setup-token\\n  auth\\n'; exit 0;;
  auth) echo '{"loggedIn":false}'; exit 0;;
esac
echo "STAND-IN CLAUDE:$*"; exec cat > /dev/null
`, { mode: 0o755 });
  process.env.PATH = `${bin}${WINS ? ";" : ":"}${process.env.PATH}`;
}
const root = join(tmp, "roots", "rootA"), proj = join(root, "proj1"), outside = join(tmp, "outside", "evil");
for (const d of [proj, outside, join(tmp, "state1"), join(tmp, "state2")]) mkdirSync(d, { recursive: true });
symlinkSync(outside, join(root, "sneaky"), WINS ? "junction" : undefined); // symlink inside a root pointing outside it
mkdirSync(join(root, ".hidden"), { recursive: true }); mkdirSync(join(proj, "sub"), { recursive: true });
symlinkSync(proj, join(root, "alias"), WINS ? "junction" : undefined); // listed symlink to a project inside the root
const script = join(tmp, "echo.sh"), scriptIn = join(tmp, "echo-in.log"); // every line the script read, by its pid: a failed check tells a lost input from a lost output
writeFileSync(script, [
  'echo "READY"',
  'while IFS= read -r l; do',
  `  printf '%s %s\\n' "$$" "$l" >> '${scriptIn.replace(/\\/g, "/")}'`,
  `  case "$l" in creds) echo "HANDOFF:\${PLAYBOOK_REVIEW_SIGNIN_TOKEN:-none}"; echo "CREDS:\${CLAUDE_CODE_OAUTH_TOKEN:-none}|\${ANTHROPIC_API_KEY:-none}|\${ANTHROPIC_AUTH_TOKEN:-none}";; umask) echo "UMASK:$(umask)";; env) tr '\\0' '\\n' < /proc/$$/environ | grep -E '^(PWD|OLDPWD)=' | sed 's/^/ENV:/'; echo ENV_END;; size) echo "SIZE:$(stty size)";; modes) printf '\\033[?2004h'; head -c 9000 /dev/zero | tr '\\0' x; echo; echo FLOOD_END;; quit) exit 7;; *) echo "echo:$l";; esac`,
  'done',
].join("\n"));
let cfgN = 0;
const cfgFile = (name: string, command: string, extra = "", scrollback = 4096) => {
  const f = join(tmp, name.replace(/\.md$/, `-${++cfgN}.md`)); // unique: parallel phases must never share a file being rewritten
  writeFileSync(f, `# test config\n## Portal\n- bind: 127.0.0.1\n- port: 0\n- access_token:\n## Projects\n- root: ${root}\n> note line ignored\n- scrollback_bytes: ${scrollback}\n## Claude\n- command: ${command}\n${extra}`);
  return f;
};

// ---- server process ----
interface Srv { proc: Bun.Subprocess; base: string; host: string; token: string; log: () => string }
const stopping = new Set<number>(), ended: string[] = []; // test servers stopped by stopServer / ended otherwise (a check's own stop included)
/** A step that starts PowerShell (a stand-in running a status line or hook as Claude Code does on Windows). */
const SLOW_SHELL_MS = WINS ? 30000 : 4000;
/** The time this test process was stalled since the mark `s0` (stalledMs(): another phase's blocking call), once the ticker has seen
 *  it: taken off measured times, so a stall here never counts as slowness of the server under test. */
const settled = async (s0: number) => { await Bun.sleep(150); return stalledMs() - s0; };
async function startServer(cfg: string, state: string, extraEnv: Record<string, string> = {}, extraArgs: string[] = [], umask?: string): Promise<Srv> {
  const env: Record<string, string> = { ...process.env as any, OLDPWD: "/stale-oldpwd", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_TEST_RC: "on", APAD_NO_STATUS_WINDOW: "1", APAD_NATIVE_USAGE: "off" }; // D71: no `/usage` runs unless a test asks; D69: test servers (and their restarts) show no window
  delete env.APAD_PLAYBOOK_DIR; Object.assign(env, PB_ENV); // as in suiteEnv
  // a search path given by the caller replaces every spelling (Windows keeps `Path`; a second key beside it is ignored — D67c)
  if (Object.keys(extraEnv).some((k) => /^path$/i.test(k))) for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k];
  let said = ""; const t0s = Date.now(), s0 = stalledMs();
  const s = await startTestServer({ config: cfg, state, env: { ...env, ...extraEnv }, args: extraArgs, umask, ms: HANG_MS, onLog: (t) => { said = (said + t).slice(-2000); }, onProc: (proc) => {
    serverPids.add(proc.pid); // killed at the end even when a phase throws
    void proc.exited.then(async (code) => { // evidence for a phase that fails on a refused connection: which test server had ended, how
      if (stopping.has(proc.pid)) return;
      await Bun.sleep(200); // its last lines
      ended.push(`${cfg} (pid ${proc.pid}) ended at +${((performance.now() - t0) / 1000).toFixed(1)}s, code ${code ?? proc.signalCode}${said.trim() ? ": " + said.trim().slice(-200) : ""}`);
    }); } });
  if (Date.now() - t0s > 3000) log(`slow server start: ${Date.now() - t0s} ms, ${Math.round(stalledMs() - s0)} ms of it this process stalled (${cfg})`);
  return { proc: s.proc, base: s.base, host: s.base.slice("http://".length), token: s.token, log: s.log };
}
async function stopServer(s: Srv) {
  stopping.add(s.proc.pid);
  // Windows has no SIGTERM (kill = hard stop, no clean shutdown): ask the server to stop, as `apad stop` does
  if (process.platform === "win32") { try { await fetch(`${s.base}/api/stop`, { method: "POST", headers: { authorization: `Bearer ${s.token}` }, signal: AbortSignal.timeout(CAP_MS) }); } catch {} }
  else s.proc.kill("SIGTERM");
  const done = await Promise.race([s.proc.exited.then(() => true), Bun.sleep(HANG_MS).then(() => false)]);
  if (!done) s.proc.kill("SIGKILL");
  return done;
}

// ---- ws viewer ----
class Viewer {
  ws: WebSocket; text = ""; msgs: any[] = []; opened = false; closed = false; closeCode = 0;
  constructor(url: string, headers: Record<string, string> = {}) {
    this.ws = new WebSocket(url, { headers } as any);
    this.ws.binaryType = "arraybuffer";
    this.ws.onopen = () => { this.opened = true; };
    this.ws.onmessage = (e) => {
      if (typeof e.data === "string") this.msgs.push(JSON.parse(e.data));
      else this.text += new TextDecoder().decode(new Uint8Array(e.data as ArrayBuffer));
    };
    this.ws.onclose = (e) => { this.closed = true; this.closeCode = e.code; };
    this.ws.onerror = () => {};
  }
  ready() { return until(() => this.opened || this.closed, 4000).then(() => this.opened); }
  send(s: string) { this.ws.send(new TextEncoder().encode(s)); }
  resize(cols: number, rows: number) { this.ws.send(JSON.stringify({ type: "resize", cols, rows })); }
  wait(re: RegExp | string, ms = 4000) { return until(() => shows(this.text, re), ms); }
  /** resize, then wait until the server says the terminal has that size (it resizes before it says so) */
  async resized(cols: number, rows: number, want = { cols, rows }) {
    const n = this.msgs.length; this.resize(cols, rows);
    return until(() => this.msgs.slice(n).some((m) => m.type === "size" && m.cols === want.cols && m.rows === want.rows), 4000);
  }
  /** what a failed terminal check names: the screen's last characters and the lines the echo script read */
  why() { let inLog = ""; try { inLog = readFileSync(scriptIn, "utf8").split("\n").slice(-6).join(" | "); } catch {} return `screen ${JSON.stringify(this.text.slice(-200))} | script read: ${inLog}`; }
  close() { this.ws.close(); return until(() => this.closed, 2000); }
  /** Waits for `re` on the screen; the deadline moves out by the time this process was stalled meanwhile. `seen` is
   *  what a failed check names: the time waited and the screen's last characters, escaped. */
  async see(re: RegExp | string, ms: number): Promise<{ ok: boolean; seen: string }> {
    const t0 = Date.now(), s0 = stalledMs();
    const ok = await until(() => shows(this.text, re), ms);
    if (Date.now() - t0 > 2000) log(`slow screen line ${JSON.stringify(String(re))}: ${ok ? "seen" : "not seen"} after ${Date.now() - t0} ms`);
    return { ok, seen: `${ok ? "seen" : "not seen"} after ${Date.now() - t0} ms (${Math.round(stalledMs() - s0)} ms of it this process stalled): ${JSON.stringify(this.text.slice(-240))}` };
  }
}

async function phase1() {
  // ================= phase 1: protocol, auth, security (harmless bash session) =================
  const s1 = await startServer(cfgFile("cfg1.md", `bash ${script}`), join(tmp, "state1"));
  check("start: stdout not a terminal → the line names the address and the url file, never the token (F1)", await until(() => /open http:\/\/[^\s?]+\/ \(login URL in /.test(s1.log())) && !s1.log().includes("token=") && !s1.log().includes(s1.token), s1.log().replace(s1.token, "<token>"));
  const A = { authorization: `Bearer ${s1.token}`, "content-type": "application/json" };
  const wsUrl = (id: string, tok = s1.token) => `ws://${s1.host}/ws/${id}?token=${encodeURIComponent(tok)}`;
  const post = (body: unknown, h: Record<string, string> = A) => fetch(`${s1.base}/api/sessions`, { method: "POST", headers: h, body: JSON.stringify(body) });

  check("http: missing token rejected", (await fetch(`${s1.base}/api/projects`)).status === 401);
  check("http: wrong token rejected", (await fetch(`${s1.base}/api/projects`, { headers: { authorization: "Bearer nope" } })).status === 401);
  const pj = await (await fetch(`${s1.base}/api/projects`, { headers: A })).json() as any;
  check("http: projects listed", pj.projects?.some((p: any) => p.name === "proj1"), JSON.stringify(pj.projects?.map((p: any) => p.name)));
  check("http: POST without token rejected", (await post({ path: proj }, { "content-type": "application/json" })).status === 401);

  check("security: path outside roots refused", (await post({ path: outside })).status === 403);
  check("security: ../ traversal refused", (await post({ path: `${root}/../../outside/evil` })).status === 403);
  check("security: symlink escaping root refused", (await post({ path: join(root, "sneaky") })).status === 403);
  check("security: root itself refused", (await post({ path: root })).status === 403);
  const st1 = await fetch(`${s1.base}/%2e%2e/server/main.ts`);
  const st2 = await fetch(`${s1.base}/..%2fserver%2fmain.ts`);
  check("security: static traversal refused", st1.status === 404 && st2.status === 404, `${st1.status}/${st2.status}`);
  check("static: index served", (await (await fetch(`${s1.base}/`)).text()).includes("vendor/xterm/xterm.js"));
  { // the typeface: the pinned files, as the page and an expired view fetch them
    const F = join(APAD_DIR, "web", "vendor", "fonts"), pinned = [...readFileSync(join(F, "SOURCE.md"), "utf8").matchAll(/^- ([0-9a-f]{64}) (\S+\.woff2)$/gm)], css = readFileSync(join(APAD_DIR, "web", "app.css"), "utf8"), bad: string[] = [];
    for (const [, sum, name] of pinned) { const r = await fetch(`${s1.base}/vendor/fonts/${name}`), b = await r.arrayBuffer();
      if (new Bun.CryptoHasher("sha256").update(b).digest("hex") !== sum || r.headers.get("content-type") !== "font/woff2" || r.headers.get("access-control-allow-origin") !== "*" || !css.includes(name)) bad.push(name); }
    const all = readdirSync(F).filter((f) => f.endsWith(".woff2")).sort();
    check("typeface: served by APAD, each file the pinned one, none without its checksum, no address outside", pinned.length === 2 && !bad.length && JSON.stringify(all) === JSON.stringify(pinned.map((m) => m[2]).sort()) && !/url\(["']?(https?:)?\/\//.test(css), JSON.stringify({ bad, all }));
  }
  // QA-10
  check("auth: ?token= refused on the API (Bearer only)", (await fetch(`${s1.base}/api/projects?token=${encodeURIComponent(s1.token)}`)).status === 401);
  const badHost = await fetch(`${s1.base}/api/projects`, { headers: { ...A, host: "evil.example" } });
  check("security: unknown Host header refused (DNS rebinding)", badHost.status === 421, String(badHost.status));
  const mode = (f: string) => (require("node:fs").statSync(f).mode & 0o777).toString(8);
  if (WINS) { const OS = await import(join(APAD_DIR, "server", "os.ts")); const o = OS.othersCanRead(join(tmp, "state1", "apad.pid")); check("state: pid file private to this user (owner-only ACL, inherited from state/)", Array.isArray(o) && o.length === 0, JSON.stringify(o)); }
  if (!WINS) check("state: pid file mode 600", mode(join(tmp, "state1", "apad.pid")) === "600", mode(join(tmp, "state1", "apad.pid")));
  // QA-07
  check("validation: missing / non-string path → 400", (await post({})).status === 400 && (await post({ path: 5 })).status === 400 && (await post({ path: proj, label: 3 })).status === 400);
  check("validation: hidden folder + nested subfolder not launchable", (await post({ path: join(root, ".hidden") })).status === 403 && (await post({ path: join(proj, "sub") })).status === 403);
  const al = await post({ path: join(root, "alias"), cols: -5, rows: 99999999 });
  const alS = (await al.json() as any).session;
  if (alS?.pid) spawnedPids.add(alS.pid);
  const plist = (await (await fetch(`${s1.base}/api/projects`, { headers: A })).json() as any).projects;
  check("symlinked project: one name (link) in list + session, real path", al.status === 201 && alS.name === "alias" && alS.path === proj
    && plist.some((p: any) => p.name === "alias" && p.path === proj), JSON.stringify({ n: alS?.name, p: alS?.path }));
  check("validation: cols/rows sanitised on create", alS?.cols === 120 && alS?.rows === 300, `${alS?.cols}x${alS?.rows}`);
  if (alS?.id) await fetch(`${s1.base}/api/sessions/${alS.id}`, { method: "DELETE", headers: A });

  const cr = await post({ path: proj, cols: 100, rows: 30 });
  const sess = (await cr.json() as any).session;
  check("session: created", cr.status === 201 && !!sess?.id, String(cr.status));
  if (!sess?.id) throw new Error("no session");
  spawnedPids.add(sess.pid);

  const bad1 = new Viewer(`ws://${s1.host}/ws/${sess.id}`);
  const bad2 = new Viewer(wsUrl(sess.id, "wrong"));
  const bad3 = new Viewer(wsUrl(sess.id), { origin: "http://evil.example" });
  const badOpen = await Promise.all([bad1.ready(), bad2.ready(), bad3.ready()]);
  check("ws: missing token rejected", !badOpen[0]);
  check("ws: wrong token rejected", !badOpen[1]);
  check("ws: foreign Origin rejected", !badOpen[2]);

  const v1 = new Viewer(wsUrl(sess.id), { origin: `http://${s1.host}` });
  check("ws: valid attach", await v1.ready());
  check("pty: child output reaches viewer", await v1.wait("READY"));
  v1.send("ping123\r");
  check("pty: input round-trips", await v1.wait("echo:ping123"));
  const sized1 = await v1.resized(91, 27);
  v1.send("size\r");
  check("pty: resize reaches PTY (stty size)", sized1 && await v1.wait("SIZE:27 91"), `size message: ${sized1} | ${v1.why()}`);
  v1.resize(0, -1); const sized2 = await v1.resized(99999, 2, { cols: 500, rows: 4 });
  v1.send("size\r");
  check("validation: nonsense resize ignored, extremes clamped", sized2 && await v1.wait("SIZE:4 500"), `size message: ${sized2} | ${v1.text.match(/SIZE:[^\r\n]*/g)?.at(-1) ?? ""} | ${v1.why()}`);
  await v1.resized(91, 27);
  v1.send("env\r");
  await v1.wait("ENV_END");
  check("env: child PWD = project dir, no stale OLDPWD", (WINS || v1.text.includes(`ENV:PWD=${proj}`)) && !v1.text.includes("ENV:OLDPWD") /* Git Bash rewrites PWD in its own form */, (v1.text.match(/ENV:[^\r\n]*/g) ?? []).join(","));
  check("replay: 'replayed' marker after attach; first viewer is responder", v1.msgs[0]?.responder === true && v1.msgs.some((m) => m.type === "replayed"));

  const v2 = new Viewer(wsUrl(sess.id));
  check("ws: second viewer attaches", await v2.ready());
  await until(() => v2.msgs.length > 0, 2000);
  check("responder: a second viewer is not the responder", v2.msgs[0]?.responder === false);
  v2.resize(80, 24);
  check("responder: moves to the viewer that resized/typed, size pushed to all", await until(() => v1.msgs.some((m) => m.type === "role" && m.responder === false)
    && v2.msgs.some((m) => m.type === "role" && m.responder === true) && v1.msgs.some((m) => m.type === "size" && m.cols === 80), 2000));
  check("replay: second viewer gets scrollback", await v2.wait("echo:ping123"));
  v2.send("both\r");
  const seen = await Promise.all([v1.wait("echo:both"), v2.wait("echo:both")]);
  check("multi-viewer: both see live output", seen[0] && seen[1], `v1 ${seen[0]}, v2 ${seen[1]} | ${v2.why()}`);

  await v1.close(); await v2.close();
  const ls = await (await fetch(`${s1.base}/api/sessions`, { headers: A })).json() as any;
  check("session: survives with no viewers", ls.sessions?.[0]?.running === true && ls.sessions?.[0]?.viewers === 0);
  const v3 = new Viewer(wsUrl(sess.id));
  await v3.ready();
  check("replay: reattach replays scrollback", await v3.wait(/echo:ping123[\s\S]*SIZE:27 91[\s\S]*echo:both/), v3.why());
  v3.send("modes\r");
  await v3.wait("FLOOD_END");
  const v4 = new Viewer(wsUrl(sess.id));
  await v4.ready(); await v4.wait("FLOOD_END");
  check("replay: truncated ring keeps terminal modes", (WINS || v4.text.startsWith("\x1b[?2004h")) && !v4.text.includes("READY") // ConPTY forwards only some modes (KNOWN_ISSUES)
    && v4.msgs[0]?.truncated === true, `${v4.text.length}B`);
  await v4.close();
  v3.send("quit\r");
  check("exit: viewers told when child exits", await until(() => v3.msgs.some((m) => m.type === "exit" && m.code === 7), 4000), JSON.stringify(v3.msgs));
  const ls2 = await (await fetch(`${s1.base}/api/sessions`, { headers: A })).json() as any;
  check("exit: session marked ended, reason in words (QC-13)", ls2.sessions?.[0]?.running === false && ls2.sessions?.[0]?.exitCode === 7 && ls2.sessions[0].endReason === "exited with code 7", ls2.sessions?.[0]?.endReason);
  await v3.close();

  // kill via API
  const k = (await (await post({ path: proj })).json() as any).session;
  spawnedPids.add(k.pid);
  const kv = new Viewer(wsUrl(k.id)); await kv.ready(); await kv.wait("READY");
  const del = await fetch(`${s1.base}/api/sessions/${k.id}`, { method: "DELETE", headers: A });
  check("kill: DELETE kills the PTY child", del.status === 200 && (await until(() => !alive(k.pid), 4000)));

  // server shutdown must take running sessions down with it
  const orphan = (await (await post({ path: proj })).json() as any).session;
  spawnedPids.add(orphan.pid);
  await Bun.sleep(150);
  const stopped = await stopServer(s1);
  check("shutdown: server exits and kills its sessions", stopped && (await until(() => !alive(orphan.pid), 4000)));

}
/** A phase that throws is one failed check, never the end of the run: the phases beside it and after it still run
 *  and are counted (an error here once hid half of the checks). */
/** At most two phases per core at work, the others wait their turn: started all at once they starve a small computer (4
 *  cores, 4 GB: a whole run took over 25 minutes). A phase started by a phase goes on at once. */
const SLOTS = Math.max(4, 2 * (navigator.hardwareConcurrency || 4)), waiting: (() => void)[] = []; let busySlots = 0;
const slot = async <T,>(f: () => Promise<T>): Promise<T> => {
  if (inPhase.getStore()) return f();
  if (busySlots >= SLOTS) await new Promise<void>((go) => waiting.push(go)); else busySlots++;
  try { return await f(); } finally { const next = waiting.shift(); if (next) next(); else busySlots--; }
};
const begun = new Set<string>(); // each phase the run came to, also one --only leaves out
const phase = (n: string, f: () => Promise<void>) => { begun.add(phaseId(n)); if (!PHASE_IDS.includes(phaseId(n))) check(`selftest: phase "${phaseId(n)}" is in the --only list`, false); if (ONLY && !ONLY.has(phaseId(n))) return Promise.resolve(); let t = performance.now(); return slot(() => { t = performance.now(); return inPhase.run(phaseId(n), f); }).then(() => log(`  ${n}: ${((performance.now() - t) / 1000).toFixed(1)}s`), (e) => inPhase.run(phaseId(n), () => check(`${n}: the phase ran to the end`, false, String((e as Error).stack || e).slice(0, 600) + (/ECONNREFUSED|Unable to connect/.test(String(e)) ? ` | test servers that ended without stopServer: ${ended.slice(-4).join(" ; ") || "none"}` : "")))); };
/** a stand-in Claude Code that prints its cwd and argv (m4m5 and m6 use it; written before any phase, for `--only`) */
const FAKE2 = join(tmp, "fake2.ts");
async function run() {
  writeFileSync(FAKE2, `console.log("FAKE2 READY");\nconsole.log("CWD:" + process.cwd());\n${ARGV_JS("process.argv.slice(2)")}\nfor await (const _ of console) {}`);
  { const all = [2, 3, 4, 7].map((n) => Array.from({ length: n }, (_, i) => shardOf(PHASE_IDS, i + 1, n)));
    check("--shard: every phase is in exactly one shard, and no shard is empty", all.every((s) => s.every((x) => x.length) && s.flat().sort().join() === [...PHASE_IDS].sort().join())); }
  await phase("phase 1", phase1);
  // r12 (the longest phase, it waits for the compiled fake) runs alongside m2m3 to keep the selftest inside its budget
  const r12p = phase("r12", r12);
  await phase("phase m2m3", m2m3);
  // ================= phase 2: one real claude launch (no input sent) — runs alongside qc + m6 =================
  const claudePhase = async () => {
  if (NO_REAL_CLAUDE) { log("skip: real claude phase (claude not installed here)"); return; }
  const s2 = await startServer(cfgFile("cfg2.md", "claude"), join(tmp, "state2"));
  try {
    const r = await fetch(`${s2.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${s2.token}`, "content-type": "application/json" }, body: JSON.stringify({ path: proj, cols: 120, rows: 36 }) });
    const cs = (await r.json() as any).session;
    check("claude: session started", r.status === 201 && !!cs?.pid, String(r.status));
    if (cs?.pid) {
      spawnedPids.add(cs.pid);
      const cv = new Viewer(`ws://${s2.host}/ws/${cs.id}?token=${encodeURIComponent(s2.token)}`);
      await cv.ready();
      // TUI = escape sequences plus some visible text (trust dialog / welcome box)
      const tui = await until(() => /\x1b\[/.test(cv.text) && /trust|Claude|claude/i.test(cv.text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")), 20000);
      const plain = cv.text.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, "").replace(/\s+/g, " ").trim();
      check("claude: real TUI output over WS", tui, `${cv.text.length}B: ${plain.slice(0, 80)}`);
      // reattach: replay + nudge must produce fresh output (a redraw)
      await cv.close();
      const cv2 = new Viewer(`ws://${s2.host}/ws/${cs.id}?token=${encodeURIComponent(s2.token)}`);
      await cv2.ready();
      await until(() => cv2.text.length > 0, 2000);
      const replayLen = cv2.text.length;
      cv2.resize(120, 36); // same size -> server nudges a SIGWINCH pair
      const redrew = await until(() => cv2.text.length > replayLen, 4000);
      check("claude: reattach replay + redraw nudge", replayLen > 0 && redrew, `replay ${replayLen}B, +${cv2.text.length - replayLen}B after nudge`);
      await cv2.close();
      await fetch(`${s2.base}/api/sessions/${cs.id}`, { method: "DELETE", headers: { authorization: `Bearer ${s2.token}` } });
      check("claude: killed", await until(() => !alive(cs.pid), 5000));
    }
  } finally {
    await stopServer(s2);
  }
  };
  if (WINS && NO_REAL_CLAUDE) { // Windows stand-in: the compiled fake as claude.exe (a .exe, like the real one)
    await fakeBuilt;
    const bin = join(tmp, "stand-in-bin"), fsx = require("node:fs");
    try { fsx.linkSync(FAKE_EXE, join(bin, "claude.exe")); } catch { fsx.copyFileSync(FAKE_EXE, join(bin, "claude.exe")); }
    writeFileSync(join(bin, "claude.json"), JSON.stringify({ auth: '{"loggedIn":false}', help: "Usage: claude [options]\nOptions:\n  --settings\n  --session-id\n  -r, --resume\n  -c, --continue\n  --append-system-prompt[-file]\n  --allowedTools\n  --disallowedTools\nCommands:\n  setup-token\n  auth" }));
  }
  { const t = performance.now(); const timed = phase;
    await timed("screen wait", seePhase); // alone: it blocks this process on purpose
    type Row = [string, () => Promise<void>];
    const suite = (label: string, file?: string): Row => [label, () => suitePhase(label, file)];
    const parts = (name: string, label: string, file: string | undefined, ps: string[]) => ps.map((part): Row => [`${name} ${part}`, () => suitePhase(label, file, part)]);
    const all: Row[] = [
      ["configChecks", configChecks], ["session start", sessionStartPhase], ["git check", gitCheckPhase], ["parallel", parallelPhase],
      ["git safety", gitSafetyPhase], ["git nested", () => nestedRepos(join(tmp, "git-nested"))], ["git settings", gitSettingsPhase],
      ["m4m5", m4m5], ["qc", qc], ["qd", qd], ["m6", m6], ["r10", r10], ["tok", tok], ["qe", qe], ["paths", paths], ["claude", claudePhase],
      ["leak", leak], ["personal", personal], ["migration", migration], ["nudge", nudgePhase], ["native", nativePhase],
      ["update", () => suitePhase("update", undefined, "swap")], ...parts("update", "update", undefined, ["finish", "done", "after", "first"]),
      ...parts("update", "update", "update-states-test.ts", ["table-1", "table-2"]), ["update states", () => suitePhase("update", "update-states-test.ts", "rest")],
      ...parts("notes", "notes", undefined, ["sync", "guards", "both", "ended"]),
      ["notes portal", () => suitePhase("notes-portal", undefined, "answers")], ...parts("notes", "notes-portal", undefined, ["stops", "itself", "work", "ends", "record", "starts", "quick", "waits", "memory"]),
      ...["notes-move", "release", "fix", "artifacts", "cutoff", "turns", "backup", "project-gate", "safety", "penpot", "work", "project-look", "faults", "reports-dev", "suggest", "ci-tools", "orphans", "port-filter", "agents", "own-push", "away", "hud"].map((x) => suite(x)),
      suite("reports", "report-test.ts"), suite("sending", "reports-send-test.ts"), suite("report-guard", "report-guard-test.ts"), suite("report-ask", "report-ask-test.ts"), suite("post-guard", "post-guard-test.ts"), suite("post-guard-real", "post-guard-real-test.ts"), suite("flows", "flow-test.ts"), suite("receive", "report-receive-test.ts"), suite("workflows", "workflow-test.ts"),
      ...(existsSync(join(APAD_DIR, "agent")) ? [suite("rules"), suite("gate"), suite("dumb-agent"), suite("guards"), ["project update", projectUpdatePhase] as Row] : []),
      ...(WINS ? [] : [suite("python"), suite("integrate")]),
    ];
    const weight = (label: string) => WEIGHT[phaseId(label)] ?? 40;
    all.sort((a, b) => weight(b[0]) - weight(a[0])); // the longest first: one that starts late lengthens the run
    await Promise.all([...all.map(([n, f]) => timed(n, f)), r12p]); log(`phase qc+m6+claude (parallel): ${((performance.now() - t) / 1000).toFixed(1)}s`);
    if (WINS) await timed("integrate (after the others: its git runs slow a loaded Windows down)", () => suitePhase("integrate"));
    if (WINS) await timed("python (after the others: its compiled stand-in and servers slow a loaded Windows down)", () => suitePhase("python"));
    await timed("sweep (after the others: several hundred requests)", sweepPhase);
    const never = PHASE_IDS.filter((x) => !begun.has(x) && !(["rules", "gate", "dumb-agent", "guards", "project-update"].includes(x) && !existsSync(join(APAD_DIR, "agent"))));
    check("selftest: no phase put a copy in the place of process.env, which every phase shares (on Windows a copy has no PATH, only Path)", process.env === OWN_ENV);
    check("selftest: every phase of the --only list is started by the run", !never.length, never.join(", ")); }
}

/** A wait whose process was blocked past its deadline (another phase's synchronous call) still reads what came meanwhile. */
async function seePhase() {
  const v = Object.assign(Object.create(Viewer.prototype), { text: "" }) as Viewer;
  setTimeout(() => { const t = Date.now(); while (Date.now() - t < 1500) {} }, 100); setTimeout(() => { v.text = "LATE"; }, 900);
  const r = await v.see("LATE", 1000), no = await never(() => v.text === "NEVER", 300), late = await never(() => v.text === "LATE", 300);
  // a condition that takes long to answer uses up the limit too, whether it waits or blocks
  const t0 = performance.now(), slow = await never(async () => { await Bun.sleep(700); return false; }, 1000), t1 = performance.now(), blocks = await never(() => { Bun.sleepSync(400); return false; }, 200), t2 = performance.now();
  check("selftest: a wait on the screen does not give up on what arrived while its own process was blocked, and still ends without it", r.ok && no && !late && slow && blocks, `${r.seen}; ${no} ${late}; slow ${Math.round(t1 - t0)} ms, blocking ${Math.round(t2 - t1)} ms`);
}

// ================= the reattach nudge reaches a program busy when the signals land =================
async function nudgePhase() {
  if (WINS) { log("skip: nudge phase on Windows (ConPTY tells a program of a new size only when it reads its input raw: KNOWN_ISSUES)"); return; }
  // a program busy 300 ms at a time that writes one line per size change it sees; three reattaches at the same size
  // must each give one: with the size put back after 80 ms most are missed (3 of 10 seen), after 1 s none
  const busy = join(tmp, "busy-tui.ts");
  writeFileSync(busy, `if (process.argv.includes("agents")) process.exit(1); // the server's own question, not a session: never left running after it\nprocess.stdout.on("resize", () => process.stdout.write("RESIZED " + process.stdout.columns + "\\n"));\nprocess.stdout.write("BUSY READY\\n");\nsetInterval(() => { const t = Date.now(); while (Date.now() - t < 300) {} }, 10);\n`);
  const s = await startServer(cfgFile("nudge.md", `"${process.execPath}" "${busy}"`), join(tmp, "state-nudge"));
  try {
    const A = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
    const sess = (await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: A, body: JSON.stringify({ path: proj, cols: 100, rows: 30 }) })).json() as any).session;
    if (sess?.pid) spawnedPids.add(sess.pid);
    const url = `ws://${s.host}/ws/${sess?.id}?token=${encodeURIComponent(s.token)}`;
    const v0 = new Viewer(url); await v0.ready(); const up = await v0.see("BUSY READY", 15000); await v0.close();
    const got: string[] = [];
    // for a miss: 100 columns here = the size went back and the program did not see it; 99 = it never went back
    const ttySize = (pid: number) => { try { return `the terminal has rows and columns ${Bun.spawnSync(["stty", "-F", readlinkSync(`/proc/${pid}/fd/0`), "size"]).stdout.toString().trim() || "unknown (stty gave none)"}`; } catch (e) { return `the terminal's size is not known (${(e as any)?.code ?? e})`; } };
    for (let i = 0; i < 3; i++) {
      const v = new Viewer(url); await v.ready(); await until(() => v.text.length > 0, 2000);
      const n = (v.text.match(/RESIZED/g) ?? []).length; v.resize(100, 30); // the same size: the server nudges
      const r = await v.see(new RegExp(`(RESIZED[\\s\\S]*){${n + 1}}`), 4000); got.push(r.ok ? "redrew" : `${ttySize(sess?.pid)}; ${r.seen.slice(0, 160)}`); await v.close();
    }
    check("reattach nudge: a program busy 300 ms at a time sees the size change on each of 3 reattaches", up.ok && got.every((g) => g === "redrew"), JSON.stringify({ up: up.ok ? "ok" : up.seen, got }));
    if (sess?.id) await fetch(`${s.base}/api/sessions/${sess.id}`, { method: "DELETE", headers: A });
  } finally { await stopServer(s); }
}

// ================= phase 3 (M2/M3): wrapper, usage capture/push, persistence, resume, labels, git info =================
async function m2m3() {
  // the injected command, run the way Claude Code runs a status line: sh (Linux); Git Bash AND PowerShell (Windows)
  const { wrapperCommand } = await import(join(APAD_DIR, "server", "usage.ts"));
  const WINT = process.platform === "win32";
  const gitBash = WINT ? [join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe")].find((p) => existsSync(p)) : undefined;
  const shells: [string, (c: string) => string[]][] = WINT
    ? [["PowerShell", (c) => ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", c]], ...(gitBash ? [["Git Bash", (c: string) => [gitBash, "-c", c]] as [string, (c: string) => string[]]] : [])]
    : [["sh", (c) => ["sh", "-c", c]]];
  const { childEnv: ce } = await import(join(APAD_DIR, "server", "sessions.ts"));
  { const k = ce({ apiKey: "sk-test", oauthToken: "", configDir: "" } as any), o = ce({ apiKey: "", oauthToken: "tok", configDir: "" } as any);
    check("D127: what is not a session (plugin commands, usage check, probes) never gets the sign-in token under the reviewer's name",
      o.CLAUDE_CODE_OAUTH_TOKEN === "tok" && k.ANTHROPIC_API_KEY === "sk-test" && ![k, o].some((e) => "PLAYBOOK_REVIEW_SIGNIN_TOKEN" in e));
    const { Session: SX } = await import(join(APAD_DIR, "server", "sessions.ts")), ud = join(tmp, "d127"), T = { apiKey: "", oauthToken: "tok", configDir: join(tmp, "d127-none") } as any;
    const has = (meta: any, cfg = T) => (SX.prototype as any).envFor.call({ id: "d127", argv: [], meta: { path: tmp, ...meta }, mgr: { usageDir: ud, faultDirs: new Set() } }, cfg).PLAYBOOK_REVIEW_SIGNIN_TOKEN === "tok";
    const got = [has({ mode: "new" }), has({ mode: "resume" }), has({ mode: "task" }), has({ mode: "new", rc: { on: true, machineLogin: true } }), has({ mode: "new" }, { ...T, apiKey: "sk-test" })];
    check("D127: conversations get the token under the reviewer's name; portal tasks, Remote Control on the machine login and API-key sessions do not", got.join() === "true,true,false,false,false", got.join()); }
  const capDir = join(tmp, "cap dir ü 日本"); mkdirSync(capDir, { recursive: true });
  const id = "11111111-2222-4333-8444-555555555555", capFile = join(capDir, `${id}.json`);
  const feed = '{"session_id":"x","model":{"display_name":"abc 日本"}}\n';
  // outer shell = how Claude Code starts the status line; inner = where the user's own command runs (Git Bash
  // when Git for Windows is there, else PowerShell — like Claude Code). Windows checks every pairing.
  const combos: [string, (c: string) => string[], boolean][] = WINT ? shells.flatMap(([n, f]) => [[`${n}, user command in PowerShell`, f, true], ...(gitBash ? [[`${n}, user command in Git Bash`, f, false] as [string, (c: string) => string[], boolean]] : [])] as [string, (c: string) => string[], boolean][]) : shells.map(([n, f]) => [n, f, false]);
  for (const [name, sh0, innerPs] of combos) {
    const sh = (orig: string, dir = capDir) => {
      const t = performance.now(); rmSync(capFile, { force: true });
      const r = Bun.spawnSync(sh0(wrapperCommand(join(dir, `${id}.json`), orig)), { stdin: new TextEncoder().encode(feed), stdout: "pipe", stderr: "pipe", env: { ...ce({ apiKey: "", oauthToken: "", configDir: "" } as any), APAD_USAGE_DIR: dir, ...(innerPs ? { APAD_TEST_NO_GIT_BASH: "1" } : {}) } });
      return { out: r.stdout.toString(), code: r.exitCode, ms: performance.now() - t, err: r.stderr.toString() };
    };
    const up = innerPs ? "$input | ForEach-Object { $_.ToUpper() }" : "tr a-z A-Z";
    const w1 = sh(up); await Bun.sleep(1);
    check(`wrapper (${name}): saves the status JSON verbatim (path with spaces + non-ASCII)`, existsSync(capFile) && readFileSync(capFile, "utf8") === feed, w1.err);
    check(`wrapper (${name}): user status line output passes through`, w1.out.replace(/\r?\n$/, "") === feed.toUpperCase().replace(/\n$/, "") && w1.code === 0, JSON.stringify([w1.out, w1.err.slice(0, 300)]));
    const w2 = sh(""); await Bun.sleep(1);
    check(`wrapper (${name}): no user status line -> only ESC[0m`, w2.out === "\x1b[0m" && w2.code === 0, JSON.stringify(w2.out + w2.err));
    const w3 = sh(innerPs ? "$input" : "cat", join(tmp, "no-such-dir")); await Bun.sleep(1);
    check(`wrapper (${name}): unwritable state never breaks the status line`, w3.out.replace(/\r?\n$/, "") === feed.replace(/\n$/, "") && w3.code === 0, JSON.stringify(w3.out + w3.err));
    // speed: what the wrapper adds to one status-line tick, judged against this machine's own process starts measured
    // right here (warm — the runs above were the warm-up — best of 2), never against a fixed number of ms: a cold or
    // slow machine fails that without any fault of APAD's (Windows PowerShell alone can take seconds to start).
    // Floor = the same outer shell starting Bun on an empty script (+ the user's command in its own shell).
    // A comparison of times: only where nothing else runs (APAD_TEST_SPEED=1, a step of its own in pr.yml), never in a whole run
    if (process.env.APAD_TEST_SPEED !== "1") continue;
    const env = { ...ce({ apiKey: "", oauthToken: "", configDir: "" } as any), APAD_USAGE_DIR: capDir, ...(innerPs ? { APAD_TEST_NO_GIT_BASH: "1" } : {}) };
    // every run blocks this process (spawnSync, for a clean time): hand the event loop back after each one, or the
    // phase running alongside loses its timers for the whole series (on Windows the series can take a minute, long enough for a 1.5 s timeout to fire late)
    const run = (argv: string[]) => { const t = performance.now(); Bun.spawnSync(argv, { stdin: new TextEncoder().encode(feed), stdout: "ignore", stderr: "ignore", env }); return performance.now() - t; };
    const noop = join(capDir, "noop.ts"); writeFileSync(noop, "");
    // floor and wrapper in alternating pairs, best of 3 each: both see the same machine moment (a load spike between a
    // floor-first series and the wrapper series would count against the wrapper)
    const fBun = () => run(sh0(WINT ? `bun.exe '${noop.replace(/\\/g, "/")}'` : `'${process.execPath}' '${noop}'`)), fUser = () => run(innerPs ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", up] : WINT ? [gitBash!, "-c", up] : ["sh", "-c", up]);
    let floorBun = Infinity, floorUser = Infinity, tUser = Infinity, tNone = Infinity;
    for (let k = 0; k < 3; k++) { floorBun = Math.min(floorBun, fBun()); await Bun.sleep(1); tNone = Math.min(tNone, sh("").ms); await Bun.sleep(1); floorUser = Math.min(floorUser, fUser()); await Bun.sleep(1); tUser = Math.min(tUser, sh(up).ms); await Bun.sleep(1); }
    const limit = (floor: number) => floor * 1.15 + 150;
    check(`wrapper (${name}): fast — at most 15 % + 150 ms over this machine's own time to start the same programs`, tUser <= limit(floorBun + floorUser) && tNone <= limit(floorBun),
      `with a user command ${tUser.toFixed(0)} ms (floor ${(floorBun + floorUser).toFixed(0)}), without ${tNone.toFixed(0)} ms (floor ${floorBun.toFixed(0)})`);
  }
  if (WINT && gitBash) { // a folder used on both systems: Linux's Bun named plain `bun` earlier on PATH must not be the one Git Bash starts
    const fake = join(tmp, "linux bun"); mkdirSync(fake, { recursive: true }); writeFileSync(join(fake, "bun"), "\x7fELF\x02\x01\x01\0not a Windows program");
    const env: Record<string, string> = { ...ce({ apiKey: "", oauthToken: "", configDir: "" } as any), APAD_USAGE_DIR: capDir };
    const pk = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "Path"; env[pk] = `${fake};${env[pk] ?? ""}`;
    const r = Bun.spawnSync([gitBash, "-c", wrapperCommand(capFile, "")], { stdin: new TextEncoder().encode(feed), stdout: "pipe", stderr: "pipe", env });
    check("wrapper (Git Bash): a Linux `bun` beside APAD's Windows one is never started", r.exitCode === 0 && r.stdout.toString() === "\x1b[0m", JSON.stringify([r.exitCode, r.stderr.toString().slice(0, 300)]));
  }
  if (WINT && !gitBash) log("skip: Git Bash status line (Git for Windows not installed here)");

  // fixture: git project with brain + CLAUDE.md + dirty file; plain project with its own status line
  const ccfg = join(tmp, "claudecfg"), proj2 = join(root, "proj2"), state3 = join(tmp, "state3");
  mkdirSync(join(proj, "agent"), { recursive: true }); mkdirSync(join(proj2, ".claude"), { recursive: true }); mkdirSync(ccfg, { recursive: true });
  writeFileSync(join(proj, "agent", "STATUS.md"), "x"); writeFileSync(join(proj, "CLAUDE.md"), "x");
  const git = (...a: string[]) => Bun.spawnSync(["git", "-C", proj, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdout: "ignore", stderr: "ignore" }).exitCode;
  const gitOk = git("init", "-q", "-b", "trunk") === 0 && git("add", "-A") === 0 && git("commit", "-qm", "init") === 0;
  writeFileSync(join(proj, "dirty.txt"), "x");
  writeFileSync(join(ccfg, "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "tr a-z A-Z", padding: 1 } }));
  writeFileSync(join(proj2, ".claude", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "cat >/dev/null; printf PROJ" } }));
  const fake = join(tmp, "fake-claude.ts");
  const postDir = join(tmp, "fake-posts"); mkdirSync(postDir, { recursive: true });
  const hookDir = join(tmp, "fake-hooks"); mkdirSync(hookDir, { recursive: true });
  writeFileSync(fake, `
const argv = process.argv.slice(2);
console.log("FAKE READY");
${ARGV_JS("argv")}
const i = argv.indexOf("--settings");
const st = i >= 0 ? JSON.parse(argv[i + 1]) : null;
for await (const line of console) {
  if (line.startsWith("status ")) {
    const r = Bun.spawnSync(process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", st.statusLine.command] : ["sh", "-c", st.statusLine.command], { stdin: new TextEncoder().encode(line.slice(7)), stdout: "pipe" });
    console.log("SL<" + r.stdout.toString() + ">PAD" + st.statusLine.padding);
  } else if (line === "stop") { // D111: what Claude Code does when its turn ends: run the Stop hooks
    const cmd = st.hooks.Stop[0].hooks[0].command;
    const r = Bun.spawnSync(process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", cmd] : ["sh", "-c", cmd], { stdin: new TextEncoder().encode('{"hook_event_name":"Stop","stop_hook_active":false}'), stdout: "pipe" });
    console.log("STOP" + r.exitCode + "<" + r.stdout.toString() + ">");
  } else if (line.startsWith("post ")) { // artifact copies: what Claude Code does after an artifact publish: run the PostToolUse hook
    const cmd = st.hooks.PostToolUse[0].hooks[0].command;
    const r = Bun.spawnSync(process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", cmd] : ["sh", "-c", cmd], { stdin: require("node:fs").readFileSync(line.slice(5)), stdout: "pipe", stderr: "pipe" });
    // the result goes to a file, not the screen: Windows' console re-renders and wraps a long line, which splits it
    const fs = require("node:fs"), pd = ${JSON.stringify(postDir)}, n = fs.readdirSync(pd).length, f = require("node:path").join(pd, String(n).padStart(3, "0"));
    fs.writeFileSync(f + ".tmp", JSON.stringify({ code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() })); fs.renameSync(f + ".tmp", f + ".json");
    console.log("POSTED" + n);
  } else if (line.startsWith("hook ")) { // D121: what Claude Code does on an event: run every hook whose matcher matches the tool
    const [, ev, tool = "-"] = line.split(" "), fs = require("node:fs"), res = [];
    for (const g of (st.hooks && st.hooks[ev]) || []) {
      if (tool !== "-" && g.matcher && g.matcher !== "*" && !new RegExp(g.matcher).test(tool)) continue;
      for (const hk of g.hooks) {
        const r = Bun.spawnSync(process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", hk.command] : ["sh", "-c", hk.command], { stdin: new TextEncoder().encode(JSON.stringify({ hook_event_name: ev, ...(tool !== "-" ? { tool_name: tool } : { prompt: "go on" }) })), stdout: "pipe", stderr: "pipe" });
        res.push({ code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() });
      }
    }
    const hd = ${JSON.stringify(hookDir)}, n = fs.readdirSync(hd).filter((f) => f.endsWith(".json")).length, f = require("node:path").join(hd, String(n).padStart(3, "0"));
    fs.writeFileSync(f + ".tmp", JSON.stringify(res)); fs.renameSync(f + ".tmp", f + ".json");
    console.log("HOOKED" + n);
  } else if (line === "quit") process.exit(3);
}`);
  const cfg3 = cfgFile("cfg3.md", `${process.execPath} ${fake}`, `- config_dir: ${ccfg}\n`, 65536); // (the stand-in prints its whole command line after its first words, which a restart must still show)
  let s3 = await startServer(cfg3, state3);
  let tok = s3.token;
  const H = () => ({ authorization: `Bearer ${tok}`, "content-type": "application/json" });
  const get = async (p: string) => (await fetch(`${s3.base}${p}`, { headers: H() })).json() as any;
  const req = (p: string, method: string, body?: unknown) => fetch(`${s3.base}${p}`, { method, headers: H(), body: body === undefined ? undefined : JSON.stringify(body) });
  const launch = async (body: unknown) => {
    const r = await req("/api/sessions", "POST", body);
    const j = await r.json() as any;
    if (j.session?.pid) spawnedPids.add(j.session.pid);
    return { status: r.status, s: j.session, error: j.error };
  };
  const term = (id: string) => new Viewer(`ws://${s3.host}/ws/${id}?token=${encodeURIComponent(tok)}`);
  const fullArgvOf = (v: Viewer): string[] => argvFromText(v.text);
  const argvOf = (v: Viewer): string[] => userArgv(fullArgvOf(v));

  // events channel auth
  const eBad = new Viewer(`ws://${s3.host}/ws/events?token=nope`), eOrig = new Viewer(`ws://${s3.host}/ws/events?token=${encodeURIComponent(tok)}`, { origin: "http://evil.example" });
  const eb = await Promise.all([eBad.ready(), eOrig.ready()]);
  check("events ws: bad token / foreign Origin rejected", !eb[0] && !eb[1]);
  const ev = new Viewer(`ws://${s3.host}/ws/events?token=${encodeURIComponent(tok)}`);
  check("events ws: hello with sessions + usage", (await ev.ready()) && (await until(() => ev.msgs.some((m) => m.type === "hello" && m.usage?.account === null), 2000)));

  // projects: git branch (instant) + dirty (async) + brain/CLAUDE.md flags
  const p1 = (await get("/api/projects")).projects.find((p: any) => p.name === "proj1");
  check("projects: branch, brain, CLAUDE.md", gitOk && p1?.git?.branch === "trunk" && p1.brain === true && p1.claudeMd === true, JSON.stringify(p1));
  let p1b: any; await until(async () => { p1b = (await get("/api/projects")).projects.find((p: any) => p.name === "proj1"); return p1b?.git?.dirty === true; }); // the push alone may tell of something else
  const dirtyPushed = await until(() => ev.msgs.some((m) => m.type === "projects"));
  const p2 = (await get("/api/projects")).projects.find((p: any) => p.name === "proj2");
  check("projects: dirty marker computed in background + pushed", dirtyPushed && p1b?.git?.dirty === true && p2?.git === null, JSON.stringify(p1b?.git));

  // launch with hostile extra args: argv only, never a shell
  const evil = `--model haiku "; touch PWNED" '$(touch PWNED2)' \`id\``;
  const a = await launch({ path: proj, cols: 100, rows: 30, args: evil, label: "first\x07 \u202elabel" });
  const va = term(a.s.id); await va.ready(); await va.wait("ARGV:");
  const av = argvOf(va);
  const si = av.indexOf("--session-id"), ri = av.indexOf("--remote-control"), mi = av.indexOf("--model");
  check("argv: settings injected, Remote Control named ‹device› · ‹project› · ‹label› (D95), extra args literal, session id preset",
    av[0] === "--settings" && ri > 0 && av[ri + 1] === `${hostname()} · proj1 · first label` && mi > 0 && av.slice(mi, mi + 5).join("|") === "--model|haiku|; touch PWNED|$(touch PWNED2)|`id`"
    && si > mi && av[si + 1] === a.s.claudeSessionId && !existsSync(join(proj, "PWNED")) && !existsSync(join(proj, "PWNED2")), JSON.stringify(av.slice(2)));
  const fa = fullArgvOf(va), fai = fa.indexOf("--append-system-prompt-file");
  check("argv: APAD's own instructions (prompts/artifact-copy.md, prompts/report-ask.md) appended as one option (Q4)",
    appendCount(fa) === 1 && /report-ask\.ts/.test(wantAppend(null) ?? "") && appendText(fa) === wantAppend(null), JSON.stringify(fa.filter((x) => /^--append/.test(x) || x.endsWith(".md"))));
  check("label: control + bidi chars stripped on create", a.s.label === "first label", JSON.stringify(a.s.label));
  const transcript = join(tmp, "t.jsonl"); writeFileSync(transcript, "{}\n");
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  const status = { session_id: a.s.claudeSessionId, transcript_path: transcript, model: { id: "m-1", display_name: "Fake One" },
    context_window: { used_percentage: 12 }, cost: { total_cost_usd: 0.5 },
    rate_limits: { five_hour: { used_percentage: 40, resets_at: resetsAt }, seven_day: { used_percentage: 7, resets_at: resetsAt + 86400 } } };
  va.send(`status ${JSON.stringify(status)}\r`);
  check("statusline: user's command runs via wrapper, output + padding intact", await va.wait(/SL<\{"SESSION_ID[^>]*FAKE ONE[^>]*>PAD1/), va.text);
  const pushed = await until(() => ev.msgs.some((m) => m.type === "usage" && m.usage?.sessions?.[a.s.id]?.model === "Fake One"), 3000);
  const u = await get("/api/usage");
  check("usage: pushed over events ws + API (account + session)", pushed && u.account?.fiveHour?.pct === 40 && u.account.fiveHour.resetsAt === resetsAt * 1000
    && u.account.sevenDay?.pct === 7 && u.sessions[a.s.id]?.ctxPct === 12 && u.sessions[a.s.id]?.costUsd === 0.5 && u.billing === "subscription", JSON.stringify(u));
  // D70: plan limits from a Claude Code session outside APAD (the HUD's heartbeat in the config dir) — only when newer
  mkdirSync(join(ccfg, "plugins", "claude-hud"), { recursive: true });
  writeFileSync(join(ccfg, "plugins", "claude-hud", "heartbeat.json"), JSON.stringify({ stdin: { transcript_path: "/x", rate_limits: { five_hour: { used_percentage: 3, resets_at: resetsAt }, seven_day: { used_percentage: 88, resets_at: resetsAt + 86400 } } } }));
  const mu = await until2(async () => (await get("/api/usage")).account?.sevenDay?.pct === 88, 3000);
  const mu2 = await get("/api/usage");
  check("usage: plan limits from any Claude Code session on this computer (HUD heartbeat), nothing else from it", mu && mu2.account.from === "machine" && mu2.account.fiveHour?.pct === 3 && !JSON.stringify(mu2).includes('"/x"'), JSON.stringify(mu2.account));
  const b = await launch({ path: proj2, cols: 100, rows: 30 });
  const vb = term(b.s.id); await vb.ready(); const vbUp = await vb.see("ARGV:", 20000);
  vb.send(`status {"session_id":"y"}\r`);
  // the stand-in runs the status line as Claude Code does on Windows: a PowerShell start, seconds on a loaded computer
  const slp = await vb.see("SL<PROJ>", SLOW_SHELL_MS);
  check("statusline: project-level status line wins over user's", vbUp.ok && slp.ok, vbUp.ok ? slp.seen : `the stand-in did not start: ${vbUp.seen}`);
  let artPath = ""; // a rendered artifact copy's key (it must die with a restart)
  // D111 done sound: the injected Stop hook → a "done" push on the events channel, only while done_sound is on (live)
  const dones = () => ev.msgs.filter((m) => m.type === "done" && m.id === b.s.id).length, stops = () => vb.text.split("STOP0<>").length - 1;
  const hookSet = JSON.parse(fullArgvOf(vb)[fullArgvOf(vb).indexOf("--settings") + 1] ?? "{}").hooks?.Stop?.[0]?.hooks?.[0];
  vb.send("stop\r");
  const d1 = await until(() => stops() === 1, 4000) && await until(() => dones() === 1, 3000);
  const dOff = await req("/api/settings", "POST", { key: "done_sound", values: ["no"] });
  vb.send("stop\r");
  const d2 = await until(() => stops() === 2, 4000); await Bun.sleep(1500); const offCount = dones();
  await req("/api/settings", "POST", { key: "done_sound", values: [] });
  vb.send("stop\r");
  const d3 = await until(() => stops() === 3, 4000) && await until(() => dones() === 2, 3000);
  check("done sound: Claude Code's Stop hook (silent, exit 0) → \"done\" pushed to the open pages; switched off in Settings → nothing, at once, for a live session; back on → pushed again (D111)",
    hookSet?.type === "command" && d1 && dOff.status === 200 && d2 && offCount === 1 && d3, JSON.stringify([hookSet, d1, dOff.status, d2, offCount, d3, vb.text.slice(-80)]));
  { // artifact copies: the injected PostToolUse hook hands the publish to the server and gives its answer to Claude
    const FX = join(APAD_DIR, "server", "fixtures", "artifact-hook"), hookAt = JSON.parse(fullArgvOf(vb)[fullArgvOf(vb).indexOf("--settings") + 1] ?? "{}").hooks?.PostToolUse?.[0];
    const posts = () => readdirSync(postDir).filter((f) => f.endsWith(".json")).sort().map((f) => { try { return JSON.parse(readFileSync(join(postDir, f), "utf8")) as { code: number; out: string; err: string }; } catch { return { code: -1, out: "", err: "unreadable" }; } });
    vb.send(`post ${join(FX, "publish_version-create.json")}\r`);
    await until(() => posts().length >= 1, 25000);
    const p1 = posts()[0], ctx = (() => { try { return JSON.parse(p1.out).hookSpecificOutput; } catch { return null; } })();
    const sha = /#artifact=([0-9a-f]{40}):artifacts\/apad-shape-test-a--00000000/.exec(ctx?.additionalContext ?? "")?.[1];
    // the hook alone, outside a server: no answer in time → the still-making line; an error answer and bad input → nothing written, nothing said; exit 0 always
    const lone = mkdtempSync(join(tmpdir(), "apad-arthook-")), hookCmd = [process.execPath, join(APAD_DIR, "server", "artifacthook.ts"), "s-1"];
    const hrun = (input: string | Buffer, extra: Record<string, string> = {}) => { const r = Bun.spawnSync(hookCmd, { stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_TEST: "1", APAD_USAGE_DIR: lone, APAD_TEST_ARTIFACT_WAIT_MS: "600", ...extra } }); return { code: r.exitCode, out: r.stdout.toString() }; };
    const slow = hrun(readFileSync(join(FX, "publish_version-create.json")));
    const errFx = JSON.parse(readFileSync(join(FX, "edit_version.json"), "utf8")); errFx.tool_response = [{ type: "text", text: "Error: base_version is not the live version" }];
    rmSync(join(lone, "s-1.artifacts"), { recursive: true, force: true });
    const e1 = hrun(JSON.stringify(errFx)), e2 = hrun("not json"), e3 = Bun.spawnSync([...hookCmd.slice(0, 2), "../x"], { stdin: readFileSync(join(FX, "publish_version-create.json")), stdout: "pipe", env: { ...process.env, APAD_USAGE_DIR: lone } });
    const slowCtx = (() => { try { return JSON.parse(slow.out).hookSpecificOutput.additionalContext; } catch { return ""; } })();
    check("artifact hook: publish → links in additionalContext; no answer in 20 s → still-sending text; an error answer → nothing written; exit 0 always",
      hookAt?.matcher === "^mcp__(.+__(publish_version|publish_files|edit_version)|claude_ai_Claude_Docs__export)$" && hookAt.hooks?.[0]?.timeout === 30 && p1?.code === 0 && ctx?.hookEventName === "PostToolUse" && !!sha && /on this computer only/.test(ctx.additionalContext)
        && Bun.spawnSync(["git", "-C", join(dirname(state3), "notes", "artifacts"), "cat-file", "-e", `${sha}:artifacts/apad-shape-test-a--00000000/index.html`]).exitCode === 0
        && slow.code === 0 && /^APAD is still making its copy of this artifact\. .*APAD menu → Published pages/.test(slowCtx) && e1.code === 0 && e1.out === "" && e2.code === 0 && e2.out === "" && e3.exitCode === 0 && e3.stdout.length === 0 && !existsSync(join(lone, "s-1.artifacts")),
      JSON.stringify({ hookAt, p1, screen: p1 ? undefined : vb.text.slice(-300), slow, e1, e2, lone: existsSync(join(lone, "s-1.artifacts")) ? require("node:fs").readdirSync(join(lone, "s-1.artifacts")) : [] }));
    await dropFolder(lone);
    // the rendered view: a key for one folder of one commit, served with the sandbox headers only
    const FA = "artifacts/apad-shape-test-a--00000000", vres: Response[] = [];
    const vget = async (path: string) => { const r = await fetch(`${s3.base}${path}`, { headers: { "accept-encoding": "identity" } }); vres.push(r); return { status: r.status, h: r.headers, text: await r.text() }; };
    const vw = await req("/api/artifacts/view", "POST", { commit: sha, folder: FA }), vj = await vw.json() as any;
    artPath = vj.path ?? "";
    const good = await vget(`${artPath}`), good2 = await vget(`${artPath}index.html`);
    const csp = good.h.get("content-security-policy") ?? "";
    const [kb, km] = (artPath.split("/")[2] ?? ".").split(".");
    const flip = `${kb}.${km.slice(0, -2)}${km.endsWith("AA") ? "BA" : "AA"}`;
    const otherBody = Buffer.from(Buffer.from(kb, "base64url").toString().replace(FA, "artifacts/apad-shape-test-b--00000000")).toString("base64url");
    const bad = await Promise.all([`/v/${flip}/index.html`, `/v/${otherBody}.${km}/index.html`, `/v/nokey/index.html`, `${artPath}..%2F..%2Findex.json`, `${artPath}x/..%2F..%2F..%2Findex.json`, `${artPath}/etc/passwd`, `${artPath}index.html%00`, `${artPath}a%5Cindex.html`, `${artPath}missing.html`].map(vget));
    // a publish with a file of an unknown type
    const pf = JSON.parse(readFileSync(join(FX, "publish_files.json"), "utf8")), pd = mkdtempSync(join(tmpdir(), "apad-artpub-"));
    writeFileSync(join(pd, "index.html"), "<p>files</p>"); writeFileSync(join(pd, "data.bin"), "raw"); writeFileSync(join(pd, "style.css"), "p{}");
    const media: Record<string, string> = { "a.ico": "image/x-icon", "a.avif": "image/avif", "a.webp": "image/webp", "a.mp3": "audio/mpeg", "a.mp4": "video/mp4", "a.webm": "video/webm", "a.ogg": "audio/ogg", "a.wav": "audio/wav", "a.wasm": "application/wasm", "a.ttf": "font/ttf", "a.otf": "font/otf", "a.woff": "font/woff", "a.woff2": "font/woff2" };
    for (const n of Object.keys(media)) writeFileSync(join(pd, n), Buffer.from([0, 1, 2, 3]));
    pf.tool_input.files = [{ as: "index.html", path: join(pd, "index.html") }, { as: "data.bin", path: join(pd, "data.bin") }, { as: "style.css", path: join(pd, "style.css") }, ...Object.keys(media).map((n) => ({ as: n, path: join(pd, n) }))];
    writeFileSync(join(pd, "hook.json"), JSON.stringify(pf));
    // the portal link carries the address the user reached the portal at (the last request with a valid token)
    await fetch(`${s3.base}/api/info`, { headers: { ...H(), host: `localhost:${s3.base.split(":").pop()}` } });
    vb.send(`post ${join(pd, "hook.json")}\r`);
    await until(() => posts().length >= 2, 25000);
    const ctx2 = (() => { try { return JSON.parse(posts()[1].out).hookSpecificOutput.additionalContext as string; } catch { return ""; } })();
    const FB = "artifacts/apad-shape-test-b--00000000", sha2 = /#artifact=([0-9a-f]{40}):/.exec(ctx2)?.[1] ?? "";
    const vb2 = await (await req("/api/artifacts/view", "POST", { commit: sha2, folder: FB })).json() as any;
    const bin = await vget(`${vb2.path}data.bin`), css = await vget(`${vb2.path}style.css`);
    const mediaGot = await Promise.all(Object.keys(media).map(async (n) => [n, (await vget(`${vb2.path}${n}`)).h.get("content-type")] as const));
    const mediaBad = mediaGot.filter(([n, t]) => t !== media[n]);
    // what a copy may reach: its own files (the portal's address spelled out: a sandboxed page's 'self' may match nothing) and https; no plain http elsewhere, no fetch/XHR/form data out
    const wantCsp = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox; frame-ancestors 'self'; default-src 'none'; " +
      `script-src 'self' ${s3.base} 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' ${s3.base} 'unsafe-inline' https:; img-src 'self' ${s3.base} data: blob: https:; font-src 'self' ${s3.base} data: https:; ` +
      `media-src 'self' ${s3.base} data: blob: https:; connect-src 'self' ${s3.base}; frame-src 'none'; form-action 'none'; base-uri 'none'`;
    const listed = (await get("/api/artifacts")).artifacts as any[];
    const lat = await req("/api/artifacts/view", "POST", { commit: "latest", folder: FA }), latJ = await lat.json() as any, latPage = lat.status === 200 ? await vget(latJ.path) : null;
    const latMissing = (await req("/api/artifacts/view", "POST", { commit: "latest", folder: "artifacts/none--12345678" })).status;
    const apiBad = await Promise.all([{ commit: "abc", folder: FA }, { commit: sha, folder: "../x" }, { commit: "f".repeat(40), folder: FA }].map(async (b) => (await req("/api/artifacts/view", "POST", b)).status));
    const { ViewKeys } = await import("./artifacts.ts"), vk = new ViewKeys(), t0 = Date.now(), k0 = vk.make(sha!, FA, t0 - 3600_000 - 1);
    const portalRes = await Promise.all(["/", "/index.html", "/nope", "/api/artifacts"].map((x) => fetch(`${s3.base}${x}`, { headers: H() })));
    check("artifact view: `latest` → the copy's newest commit (404 for a folder no copy has); valid key → file with sandbox CSP (own files and https only: connect, form and frame closed) and no allow-same-origin; pictures, sound, video, fonts and wasm with their types; wrong, expired or other-folder key → 404; `..`, absolute, NUL, backslash → 404; unknown type → attachment; every `/v/` answer has Referrer-Policy no-referrer; every non-`/v/` answer keeps frame-ancestors 'none'",
      vw.status === 200 && /^\/v\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}\/$/.test(artPath) && vj.entry === "index.html" && good.status === 200 && good.text.includes("<p>one</p>") && good2.text === good.text && /text\/html/.test(good.h.get("content-type") ?? "")
        && csp === wantCsp && !/allow-same-origin|allow-top-navigation|allow-downloads/.test(csp) && mediaBad.length === 0
        && good.h.get("x-frame-options") === null && good.h.get("cache-control") === "no-store" && good.h.get("x-content-type-options") === "nosniff" && good.h.get("cross-origin-opener-policy") === "same-origin"
        && bad.every((r) => r.status === 404) && bin.status === 200 && bin.h.get("content-type") === "application/octet-stream" && bin.h.get("content-disposition") === "attachment" && /text\/css/.test(css.h.get("content-type") ?? "")
        && vres.every((r) => r.headers.get("referrer-policy") === "no-referrer" && /^sandbox /.test(r.headers.get("content-security-policy") ?? ""))
        && portalRes.every((r) => /frame-ancestors 'none'/.test(r.headers.get("content-security-policy") ?? "") && r.headers.get("x-frame-options") === "DENY") && /frame-src 'self'/.test(portalRes[0].headers.get("content-security-policy") ?? "")
        && vk.check(k0, t0) === null && !!vk.check(vk.make(sha!, FA, t0), t0) && new ViewKeys().check(vk.make(sha!, FA, t0), t0) === null
        && JSON.stringify(apiBad) === "[400,400,404]" && lat.status === 200 && /^[0-9a-f]{40}$/.test(latJ.commit ?? "") && !!latPage?.text.includes("<p>one</p>") && latMissing === 404 && listed.some((x) => x.folder === FA) && listed.some((x) => x.folder === FB) && ctx2.includes(`http://localhost:${s3.base.split(":").pop()}/#artifact=`),
      JSON.stringify({ vw: vw.status, artPath, good: [good.status, csp, good.h.get("content-type")], mediaBad, bad: bad.map((b) => b.status), bin: [bin.status, bin.h.get("content-type"), bin.h.get("content-disposition")], apiBad, lat: [lat.status, latJ.commit, latMissing], ctx2: ctx2.slice(0, 200), listed: listed.length }));
    await fetch(`${s3.base}/api/info`, { headers: H() }); // the portal's address back to the usual one
    await dropFolder(pd);
  }
  { // D121 usage cutoff notes: the account's 5-hour window staged through the session's own status line; the injected
    // hooks run as Claude Code runs them (each matching group, its stdin) — a note at 86 %, once; none at 80 %
    const settings = JSON.parse(fullArgvOf(vb)[fullArgvOf(vb).indexOf("--settings") + 1] ?? "{}"), missing = cutoffHooksMissing(settings, b.s.id);
    const hooked = () => readdirSync(hookDir).filter((f) => f.endsWith(".json")).sort().map((f) => { try { return JSON.parse(readFileSync(join(hookDir, f), "utf8")) as { code: number; out: string; err: string }[]; } catch { return [{ code: -1, out: "", err: "unreadable" }]; } });
    const r5 = Math.floor(Date.now() / 1000) + 2 * 3600;
    const stage = async (pct: number) => {
      vb.send(`status ${JSON.stringify({ session_id: "y", rate_limits: { five_hour: { used_percentage: pct, resets_at: r5 }, seven_day: { used_percentage: 3, resets_at: r5 + 3 * 86400 } } })}\r`);
      return until2(async () => { const a = (await get("/api/usage")).account; return a?.fiveHour?.pct === pct && a?.sevenDay?.pct === 3; }, 5000);
    };
    const fire = async (ev: string, tool = "-") => { const n = hooked().length; vb.send(`hook ${ev} ${tool}\r`); await until(() => hooked().length > n, 15000); return hooked()[n] ?? null; };
    const notes = (r: { out: string }[] | null) => (r ?? []).map((x) => { try { return JSON.parse(x.out).hookSpecificOutput; } catch { return null; } }).filter(Boolean);
    const quiet = (r: { code: number; out: string }[] | null) => !!r && r.length === 1 && r[0].code === 0 && r[0].out === "";
    const s80 = await stage(80), off = [await fire("UserPromptSubmit"), await fire("PostToolUse", "Bash")];
    const s86 = await stage(86), first = await fire("UserPromptSubmit"), again = [await fire("PostToolUse", "Bash"), await fire("UserPromptSubmit")];
    const n1 = notes(first);
    check("cutoff notes: --settings carries the hook for PostToolUse (every tool, beside the artifact hook) and UserPromptSubmit; staged 80 % → nothing; 86 % → one note in the session (window, percentage, reset time, resume point), not repeated on the next tool call or prompt (D121)",
      missing === "" && s80 && off.every(quiet) && s86 && first?.length === 1 && first[0].code === 0 && n1.length === 1 && n1[0].hookEventName === "UserPromptSubmit"
        && /5-hour usage window is at 86 % \(resets ([A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} )?\d\d:\d\d local time\)/.test(n1[0].additionalContext) && /resume point now/.test(n1[0].additionalContext) && again.every(quiet),
      JSON.stringify({ missing, s80, off, s86, first, again }));
    // the account's numbers back to the machine heartbeat's (made newest again), as the restart checks below expect
    const hb = join(ccfg, "plugins", "claude-hud", "heartbeat.json"), tNow = new Date();
    require("node:fs").utimesSync(hb, tNow, tNow);
    await until2(async () => (await get("/api/usage")).account?.from === "machine", 5000);
  }
  {
    // two turn ends within one timestamp tick (FAT/exFAT keep 2 s mtimes): the second is still seen
    const { UsageStore } = await import("./usage.ts");
    const { utimesSync } = await import("node:fs");
    const doneDir = mkdtempSync(join(tmpdir(), "apad-done-")), us = new UsageStore(doneDir, () => "subscription");
    try {
    const mark = us.doneFile("t"), tick = new Date(Math.floor(Date.now() / 2000) * 2000 + 60000), t0 = Date.now() + 1000;
    mkdirSync(join(mark, ".."), { recursive: true });
    writeFileSync(mark, `${t0}\n`); utimesSync(mark, tick, tick); const p1 = us.pollDone("t"), p1b = us.pollDone("t");
    writeFileSync(mark, `${t0 + 700}\n`); utimesSync(mark, tick, tick); const p2 = us.pollDone("t");
    check("done sound: a second turn end with the same file time (coarse FAT/exFAT timestamps) is still pushed once (D111)",
      p1 === t0 && p1b === null && p2 === t0 + 700, JSON.stringify([p1, p1b, p2, t0]));
    } finally { await dropFolder(doneDir); }
  }

  // modes
  // QB-02: never rewritten — conflicting flags / --settings / unterminated quotes refused, flag named
  const refused: string[] = [];
  for (const [mode, args, flag] of [["resume", "--resume other --model x", "--resume"], ["continue", "-r abc", "-r"], ["continue", "--resume=zzz", "--resume"],
    ["new", "--from-pr 5", "--from-pr"], ["continue", "--fork-session", "--fork-session"], ["new", "-c", "-c"], ["new", "--session-id 9999", "--session-id"],
    ["new", "--settings {}", "--settings"], ["new", "'unterminated", "unterminated"]] as const) {
    const r = await launch({ path: proj, mode, resumeId: "0f0f0f0f-0000-4000-8000-000000000000", args });
    if (r.status !== 400 || !r.error?.includes(flag)) refused.push(`${args} → ${r.status} ${r.error}`);
  }
  check("extra args: selection flags / --settings / bad quotes refused with the flag named (never rewritten)", refused.length === 0, refused.join("; "));
  const pv = await (await req("/api/sessions/preview", "POST", { path: proj, mode: "continue", args: "-x 'two words'" })).json() as any;
  check("preview: exact command line before launch (positionals visible)", Array.isArray(pv.argv) && userArgv(pv.argv).slice(-3).join("|") === "-x|two words|--continue" && pv.line.includes("-x 'two words' --continue --disallowedTools ") && pv.line.includes("'<APAD status-line settings>'"), pv.line?.slice(-60));
  const c = await launch({ path: proj, mode: "continue", args: "-x" });
  const vc = term(c.s.id); await vc.ready(); await vc.wait("ARGV:");
  const cv = argvOf(vc);
  check("mode continue: one --continue last, no --session-id", cv.filter((x) => x === "--continue").length === 1
    && !cv.includes("--session-id") && cv.at(-1) === "--continue" && cv.includes("-x"), JSON.stringify(cv.slice(2)));
  // session-deny-personal: every session ends with the PERSONAL guard (--disallowedTools + permissions.deny in --settings);
  // the owner's own --disallowedTools is merged into it (one list, last)
  const cfull = fullArgvOf(vc), cset = (() => { try { return JSON.parse(cfull[cfull.indexOf("--settings") + 1]); } catch { return {}; } })();
  check("a session may read the playbook's folder, and nothing else outside the project, without a question: the rules its CLAUDE.md leads to", JSON.stringify(cset.permissions?.allow) === JSON.stringify([`Read(${permOf(PB_SRC)}/**)`]), JSON.stringify(cset.permissions?.allow));
  const own = await launch({ path: proj, mode: "new", args: ["--disallowedTools", "Bash(rm *)", "--model", "haiku"] });
  const vo = term(own.s.id); await vo.ready(); await vo.wait("ARGV:"); const ofull = fullArgvOf(vo);
  check("session-deny-personal: a session carries the PERSONAL guard of this APAD folder (flag + settings); the owner's own --disallowedTools merged into the one list",
    guardOf(cfull).includes(`Read(${permOf(APAD_DIR)}/PERSONAL/**)`) && guardOf(cfull).includes(`Edit(${permOf(APAD_DIR)}/state/**)`) && (cset.permissions?.deny ?? []).includes(`Edit(${permOf(APAD_DIR)}/PERSONAL/**)`) && ![...guardOf(cfull), ...(cset.permissions?.deny ?? [])].some((r: string) => r.startsWith("Write(")) /* E2E-06: Claude Code warns a Write() rule never matches */ && !!cset.statusLine
    && ofull.filter((x) => x === "--disallowedTools").length === 1 && ofull.slice(ofull.indexOf("--disallowedTools")).includes("Bash(rm *)") && guardOf(ofull).length >= 6 && ofull.includes("haiku"), JSON.stringify([guardOf(cfull).length, cset.permissions, ofull.slice(-12)]));
  await vo.close(); await req(`/api/sessions/${own.s.id}`, "DELETE");
  check("session settings: Claude Code's chart plugin is switched off under both its names, nothing else in enabledPlugins (D93: no local port per session)", cset.enabledPlugins?.["easel@builtin"] === false && cset.enabledPlugins?.["cc-plugin-easel@builtin"] === false && Object.keys(cset.enabledPlugins ?? {}).length === 2, JSON.stringify(cset.enabledPlugins));
  const d = await launch({ path: proj, mode: "pick", args: '"fix bug"' });
  const vd = term(d.s.id); await vd.ready(); await vd.wait("ARGV:");
  check("mode pick: bare --resume last (Claude's own picker)", argvOf(vd).slice(-2).join("|") === "fix bug|--resume");
  check("mode resume: bad id refused", (await launch({ path: proj, mode: "resume", resumeId: "../x" })).status === 400
    && (await launch({ path: proj, mode: "bogus" })).status === 400 && (await launch({ path: proj, args: 5 })).status === 400);
  for (const v of [vc, vd]) await v.close();
  const kr = await req(`/api/sessions/${c.s.id}/kill`, "POST");
  const kl = (await get("/api/sessions")).sessions.find((x: any) => x.id === c.s.id);
  check("kill: entry stays as ended with its final screen, \"closed by you\" (QC-13)", kr.status === 200 && !alive(c.s.pid) && kl?.state === "ended" && kl.hasScreen === true && kl.endReason === "closed by you"
    && existsSync(join(state3, "screens", `${c.s.id}.bin`)), JSON.stringify(kl?.state));
  await req(`/api/sessions/${c.s.id}`, "DELETE"); await req(`/api/sessions/${d.s.id}`, "DELETE");

  // R10-08: a setting saved in the form applies to a session started right after (no wait for the file poll)
  const sv = await req("/api/settings", "POST", { key: "remote_control", values: ["no"] });
  const rn = await launch({ path: proj, mode: "new" }), rnOn = rn.s?.rc?.on;
  await req("/api/settings", "POST", { key: "remote_control", values: [] });
  const ry = await launch({ path: proj, mode: "new" }), ryOn = ry.s?.rc?.on;
  check("settings: Remote Control switched off in the form → the very next session starts without it; back on → with it (R10-08)", sv.status === 200 && rnOn === false && ryOn === true, JSON.stringify([sv.status, rn.s?.rc, ry.s?.rc]));
  for (const x of [rn, ry]) if (x.s?.id) await req(`/api/sessions/${x.s.id}`, "DELETE");
  // label edit (+ push)
  const pr = await req(`/api/sessions/${a.s.id}`, "PATCH", { label: "renamed" });
  check("label: PATCH edits + pushes", pr.status === 200 && (await until(() => ev.msgs.some((m) => m.type === "sessions" && m.sessions.some((x: any) => x.label === "renamed")), 2000)));
  { // a page asks for the settings and what is known of Claude Code, then connects: what changed in between must reach it
    let still = 0, n = -1; await until(() => { still = ev.msgs.length === n ? still + 1 : 0; n = ev.msgs.length; return still >= 20; }); // nothing else is being told
    const late = new Viewer(`ws://${s3.host}/ws/events?token=${encodeURIComponent(tok)}`); await late.ready();
    check("events ws: a page that connects is told the present settings, what is known of Claude Code and when this APAD started (else it asks for a restart already made), also when nothing changes afterwards", await until(() => late.msgs.length > 1) && late.msgs[1].type === "config" && "claude" in (late.msgs[1].info ?? {}) && typeof late.msgs[1].info.startedAt === "string", JSON.stringify(late.msgs.map((x) => x.type))); await late.close(); }
  check("label: PATCH validates", (await req(`/api/sessions/${a.s.id}`, "PATCH", { label: 3 })).status === 400);

  // past conversations (best effort from the transcript folder)
  const tdir = join(ccfg, "projects", proj.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(tdir, { recursive: true });
  writeFileSync(join(tdir, "11111111-2222-4333-8444-555555555555.jsonl"), `{"type":"user","cwd":${JSON.stringify(proj)}}\n{"type":"ai-title","aiTitle":"Old work"}\n`);
  // QB-05/06: same mangled folder, other project's cwd → hidden; symlinked transcript → ignored
  writeFileSync(join(tdir, "22222222-2222-4333-8444-555555555555.jsonl"), `{"type":"user","cwd":"/elsewhere/proj1"}\n{"type":"ai-title","aiTitle":"Foreign"}\n`);
  symlinkSync("/etc/hostname", join(tdir, "33333333-2222-4333-8444-555555555555.jsonl"));
  const conv = await get(`/api/conversations?path=${encodeURIComponent(proj)}`);
  check("conversations: only this project's (recorded cwd), no symlinks", conv.conversations?.length === 1 && conv.conversations[0].title === "Old work", JSON.stringify(conv));
  // D94: the select view's copy takes Claude Code's own text from the session's transcript
  writeFileSync(transcript, [ // the transcript Claude Code reported for this session
    { type: "user", message: { role: "user", content: "print the command" } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "thinking", thinking: "Shown thinking, wrapped on screen." }, { type: "thinking", thinking: "", signature: "x" }, { type: "text", text: "```bash\nls -la /tmp\n```" }, { type: "tool_use", input: { command: "echo hi", description: "Say hi" } }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", content: [{ type: "text", text: "hi" }] }] } },
    { type: "assistant", isSidechain: true, message: { role: "assistant", content: [{ type: "text", text: "a subagent's" }] } },
    { type: "ai-title", aiTitle: "not a message" }].map((x) => JSON.stringify(x)).join("\n") + "\n{broken\n");
  const st94 = await get(`/api/session-text?id=${a.s.id}`), miss94 = await fetch(`${s3.base}/api/session-text?id=nope`, { headers: H() });
  check("session text: a session's prompts, thinking, replies, tool commands and their output from its transcript, newest last; subagents and other lines skipped; an unknown session 404 (D94)",
    JSON.stringify(st94.texts) === JSON.stringify(["print the command", "Shown thinking, wrapped on screen.", "```bash\nls -la /tmp\n```", "echo hi", "Say hi", "hi"]) && miss94.status === 404, JSON.stringify(st94));
  { // D117: a file pasted, dropped or attached is kept (private temporary folder, outside APAD, a folder each) for the session to use by its path
    const up = (id: string, type: string, body: Uint8Array, name?: string) => fetch(`${s3.base}/api/paste-file?id=${id}${name === undefined ? "" : `&name=${encodeURIComponent(name)}`}`, { method: "POST", headers: { ...H(), "content-type": type }, body });
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9, 9]), pdf = new TextEncoder().encode("%PDF-1.4\n");
    const got: string[] = []; let same = true;
    for (const [type, body, name] of [["image/png", png, "my shot.png"], ["image/png", png, undefined], ["application/pdf", pdf, "../../up/report.pdf"], ["application/octet-stream", pdf, "nul"]] as const) {
      const r = await up(a.s.id, type, body, name), j = await r.json() as any; got.push(r.status === 200 ? String(j.path) : `${r.status}`);
      try { same &&= Buffer.compare(readFileSync(j.path), Buffer.from(body)) === 0; } catch { same = false; }
    }
    const names = got.map((g) => g.split(/[\\/]/).pop()), dirs = new Set(got.map((g) => dirname(g)));
    const statuses = [(await up(a.s.id, "image/png", new Uint8Array())).status, (await up("nope", "image/png", png)).status];
    check("paste file: kept under its own name made safe, each in a folder of its own outside the APAD folder; an image without a name gets one; empty 400, an unknown session 404 (D117)",
      same && JSON.stringify(names) === JSON.stringify(["my_shot.png", "pasted.png", "report.pdf", "pasted_nul"]) && dirs.size === 4 && got.every((g) => !g.startsWith(APAD_DIR) && /apad-paste/.test(g))
      && JSON.stringify(statuses) === "[400,404]", JSON.stringify({ got, statuses }));
    for (const g of got) try { rmSync(dirname(g), { recursive: true, force: true }); } catch {}
    for (const g of got) try { require("node:fs").rmdirSync(dirname(dirname(g))); } catch {} // the paste folder itself, once empty
  }
  { // D141 (h): the real route says whether the ended session left the list
    const one = await launch({ path: proj, mode: "new" }), pb = await (await req("/api/playbook/session", "POST", {})).json() as any; if (pb.session?.pid) spawnedPids.add(pb.session.pid);
    for (const s of [one.s, pb.session]) if (s?.claudeSessionId) { const d = join(ccfg, "projects", s.path.replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${s.claudeSessionId}.jsonl`), `${JSON.stringify({ type: "user", cwd: s.path })}\n`); }
    const ans: any[] = []; for (const s of [one.s, pb.session]) ans.push(await (await req(`/api/sessions/${s?.id}/end`, "POST")).json());
    const left = (await get("/api/sessions")).sessions.map((x: any) => x.id);
    check("End session on a real server: a listed project's conversation leaves the list, the Playbook's stays, and each answer says so (D141)", JSON.stringify(ans) === JSON.stringify([{ ok: true, removed: true }, { ok: true, removed: false }]) && !left.includes(one.s?.id) && left.includes(pb.session?.id), JSON.stringify([ans, pb.error, one.error]));
    for (const s of [one.s, pb.session]) if (s?.id) await req(`/api/sessions/${s.id}`, "DELETE");
  }
  check("conversations: path confined to roots",(await fetch(`${s3.base}/api/conversations?path=${encodeURIComponent(outside)}`, { headers: H() })).status === 403);

  // stop -> live sessions marked interrupted, screens saved; restart -> restored
  await va.close(); await vb.close(); await ev.close();
  const pidsBefore = [a.s.pid, b.s.pid];
  await stopServer(s3);
  const saved = JSON.parse(readFileSync(join(state3, "sessions.json"), "utf8")).sessions as any[];
  check("stop: live sessions killed + marked interrupted", pidsBefore.every((p) => !alive(p)) && saved.length === 2 && saved.every((x) => x.state === "interrupted"), JSON.stringify(saved.map((x) => x.state)));
  s3 = await startServer(cfg3, state3); tok = s3.token;
  const oldKey = artPath ? (await fetch(`${s3.base}${artPath}index.html`)).status : 0;
  check("artifact view: a key made before a restart → 404 after it (the secret lives in memory only)", oldKey === 404, String(oldKey));
  const ls = (await get("/api/sessions")).sessions as any[];
  const ra = ls.find((x) => x.id === a.s.id), rb = ls.find((x) => x.id === b.s.id);
  check("restart: sessions restored as interrupted with label + claude id", ra?.state === "interrupted" && ra.label === "renamed"
    && ra.claudeSessionId === a.s.claudeSessionId && ra.canResume === true && rb?.canResume === false, JSON.stringify(ra));
  const vr = term(a.s.id); await vr.ready();
  check("restart: final screen replayed + exit state", (await vr.wait("FAKE READY")) && (await until(() => vr.msgs.some((m) => m.type === "exit" && m.state === "interrupted"), 2000)));
  await vr.close();
  check("restart: account usage persisted (the newest: the machine heartbeat, D70)", (await get("/api/usage")).account?.fiveHour?.pct === 3);
  const rr = await req(`/api/sessions/${a.s.id}/resume`, "POST", { cols: 90, rows: 25 });
  const rs = (await rr.json() as any).session;
  if (rs?.pid) spawnedPids.add(rs.pid);
  const vn = term(rs?.id ?? "x"); await vn.ready(); await vn.wait("ARGV:");
  const nv = argvOf(vn);
  const ls2 = (await get("/api/sessions")).sessions as any[];
  check("session-deny-personal: a resumed session carries the guard too", guardOf(fullArgvOf(vn)).includes(`Read(${permOf(APAD_DIR)}/PERSONAL/**)`));
  check("resume: claude --resume <claude id>, extra args + label kept, old entry replaced", rr.status === 201 && nv.slice(-2).join("|") === `--resume|${a.s.claudeSessionId}`
    && nv.includes("haiku") && !nv.includes("--session-id") && rs.label === "renamed" && !ls2.some((x) => x.id === a.s.id), JSON.stringify(nv.slice(-4)));
  check("resume: refused without a recorded conversation", (await req(`/api/sessions/${b.s.id}/resume`, "POST", {})).status === 409);
  await vn.close();
  const dd = await req(`/api/sessions/${b.s.id}`, "DELETE");
  check("dismiss: ended entry + saved screen removed, its artifact hand-off folder too", dd.status === 200 && !existsSync(join(state3, "screens", `${b.s.id}.bin`)) && !existsSync(join(state3, "usage", `${b.s.id}.artifacts`)));
  await stopServer(s3);
}

// ================= config validation (QA-04/05) + bad command + crash snapshot =================
async function configChecks() {
  if (PB_SRC === REAL_PB) { // keep the CI fixture identical to the real playbook's stamp sources
    const off = fixtureDiff(REAL_PB, join(APAD_DIR, FIXTURE));
    check("test fixture playbook matches the real playbook's stamp sources, adoption check, rules update tools, the guardrails with their samples, and the stages tool it loads (re-copy when the playbook changes)", !off.length, `${off.join(", ")}: run ./apad playbook bump`);
  }
  const runBad = async (name: string, body: string, extra: string[] = []) => {
    const f = join(tmp, name); writeFileSync(f, body);
    const p = Bun.spawn([process.execPath, join(APAD_DIR, "server/main.ts"), "--config", f, "--state", join(tmp, "state-" + name), ...extra], { stdout: "pipe", stderr: "pipe" });
    const t = setTimeout(() => p.kill("SIGKILL"), CAP_MS);
    const code = await p.exited; clearTimeout(t);
    const err = await new Response(p.stderr).text();
    return { code, err: err.trim() };
  };
  const oneLine = (r: { code: number; err: string }, re: RegExp) => r.code === 2 && re.test(r.err) && !/\n\s+at |error:|\^/.test(r.err) && r.err.split("\n").filter((l) => l.startsWith("apad: FAIL")).length === 1;
  const r1 = await runBad("badport.md", `## Portal\n- port: 99999\n## Projects\n- root: ${root}\n`);
  check("config: invalid port refused with a one-line reason", oneLine(r1, /line 2: port "99999"/), r1.err);
  const r2 = await runBad("badbind.md", `## Portal\n- bind: notanip\n- port: 0\n## Projects\n- root: ${root}\n`);
  check("config: invalid bind refused with a one-line reason", oneLine(r2, /bind "notanip"/), r2.err);
  const r3 = await runBad("weaklan.md", `## Portal\n- bind: 0.0.0.0\n- port: 0\n- access_token: short\n## Projects\n- root: ${root}\n`);
  check("config: short token refused when not loopback", oneLine(r3, /access_token is only 5 characters/), r3.err);
  const r3b = await runBad("weaklocal.md", `## Portal\n- port: 0\n- access_token: abc\n## Projects\n- root: ${root}\n`);
  check("config: short token refused on loopback too", oneLine(r3b, /line 3: access_token is only 3 characters; at least 16/), r3b.err);
  const busy = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const r4 = await runBad("busy.md", `## Portal\n- port: ${busy.port}\n## Projects\n- root: ${root}\n`);
  busy.stop(true);
  check("config: port in use → one-line reason", oneLine(r4, /already in use/), r4.err);
  const cc = (f: string) => { const r = Bun.spawnSync([process.execPath, CLI, "check-config", "--config", f], { stdout: "pipe" }); return { code: r.exitCode, out: r.stdout.toString() }; };
  const c1 = cc(join(tmp, "badport.md")), c2 = cc(cfgFile("cfg1.md", `bash ${script}`));
  check("check-config: one line per problem + exit code", c1.code === 1 && /^error: badport.md line 2: port/m.test(c1.out) && /check-config: FAIL/.test(c1.out)
    && c2.code === 0 && /check-config: OK/.test(c2.out), (c1.out + c2.out));
  // non-fatal: warnings at start + in /api/info; bad command → clean error
  const wf = join(tmp, "warn.md");
  writeFileSync(wf, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n- root: ${join(tmp, "nope")}\n- root:\n## Claude\n- command: ${join(tmp, "no-such-binary")}\n`);
  const sw = await startServer(wf, join(tmp, "state-warn"));
  try {
    const H = { authorization: `Bearer ${sw.token}`, "content-type": "application/json" };
    const info = await (await fetch(`${sw.base}/api/info`, { headers: H })).json() as any;
    const w = (info.warnings ?? []).join(" | ");
    check("config: warnings name the line (missing/empty projects folder) and reach the portal", /line 5: projects folder not found: .*nope /.test(w)
      && /line 6: an empty projects folder line is ignored/.test(w), w);
    const bc = await fetch(`${sw.base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ path: proj }) });
    const bj = await bc.json() as any, be = bj.error ?? "";
    check("bad command: clean error without internal paths, and in plain words for a place that has a button to Check APAD", bj.check === true && bj.why === "Claude Code could not start: its program was not found. Check APAD shows what to do." && bc.status === 500 && /command not found.*Check APAD can install Claude Code/.test(be) && !be.includes(tmp) && !/ENOENT|posix_spawn/.test(be), be);
  } finally { await stopServer(sw); }
  // QB-03: corrupt sessions.json kept aside + warned; QB-04: unwritable state warned, clears when fixed
  const sb = join(tmp, "state-bad"); mkdirSync(join(sb, "screens"), { recursive: true });
  writeFileSync(join(sb, "sessions.json"), '{"version":1,"sessions":[{"id":"trunc'); writeFileSync(join(sb, "screens", "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.bin"), "old screen");
  const sv = await startServer(cfgFile("cfg1.md", `bash ${script}`), sb, { APAD_STATE_PROBE_MS: "250" });
  const HV = { authorization: `Bearer ${sv.token}`, "content-type": "application/json" };
  const iv = await (await fetch(`${sv.base}/api/info`, { headers: HV })).json() as any;
  const names = require("node:fs").readdirSync(sb) as string[], scr = require("node:fs").readdirSync(join(sb, "screens")) as string[];
  check("corrupt sessions.json: kept as .bad-*, screens set aside, portal warning", /unreadable/.test(iv.stateWarnings?.[0] ?? "") && names.some((n) => n.startsWith("sessions.json.bad-"))
    && scr.some((n) => n.startsWith("orphaned-")) && !scr.some((n) => n.endsWith(".bin")), JSON.stringify(iv.stateWarnings));
  require("node:fs").chmodSync(sb, 0o500);
  const us = (await (await fetch(`${sv.base}/api/sessions`, { method: "POST", headers: HV, body: JSON.stringify({ path: proj }) })).json() as any).session;
  if (us?.pid) spawnedPids.add(us.pid);
  if (!WINS) check("unwritable state: a session starts all the same", !!us?.running, JSON.stringify(us ?? null));
  const iw = await (await fetch(`${sv.base}/api/info`, { headers: HV })).json() as any;
  require("node:fs").chmodSync(sb, 0o700);
  let ix: any = {}; // QC-18: clears by itself within a few seconds (periodic probe), no user action
  await until(async () => !((ix = await (await fetch(`${sv.base}/api/info`, { headers: HV })).json()).stateWarnings?.some((w: string) => /cannot write/.test(w))));
  if (!WINS) check("unwritable state: persistent warning, cleared once saving works again", iw.stateWarnings?.some((w: string) => /cannot write session state .* will not survive a restart/.test(w))
    && !ix.stateWarnings?.some((w: string) => /cannot write/.test(w)), JSON.stringify([iw.stateWarnings, ix.stateWarnings]));
  await stopServer(sv);

  // periodic snapshot → a crashed server still leaves a final screen
  const sc = join(tmp, "state-crash");
  let sk = await startServer(cfgFile("cfg1.md", `bash ${script}`), sc, { APAD_SNAPSHOT_MS: "150" });
  const HK = () => ({ authorization: `Bearer ${sk.token}`, "content-type": "application/json" });
  const ks = (await (await fetch(`${sk.base}/api/sessions`, { method: "POST", headers: HK(), body: JSON.stringify({ path: proj }) })).json() as any).session;
  spawnedPids.add(ks.pid);
  const kv = new Viewer(`ws://${sk.host}/ws/${ks.id}?token=${encodeURIComponent(sk.token)}`); await kv.ready(); await kv.wait("READY");
  kv.send("crashmark\r"); await kv.wait("echo:crashmark"); await Bun.sleep(400); await kv.close();
  sk.proc.kill("SIGKILL"); await sk.proc.exited;
  await until(() => !alive(ks.pid), 3000);
  sk = await startServer(cfgFile("cfg1.md", `bash ${script}`), sc);
  const kr = (await (await fetch(`${sk.base}/api/sessions`, { headers: HK() })).json() as any).sessions.find((x: any) => x.id === ks.id);
  const kv2 = new Viewer(`ws://${sk.host}/ws/${ks.id}?token=${encodeURIComponent(sk.token)}`); await kv2.ready();
  check("crash: session interrupted with its periodic screen snapshot", kr?.state === "interrupted" && kr.hasScreen === true && (await kv2.wait("echo:crashmark", 2000)), JSON.stringify(kr?.state));
  await kv2.close(); await stopServer(sk);
}
// ================= M4 (setup helper, first launch, check-config, hot reload, restart) + M5 (new project) =================
async function m4m5() {
  const fake = FAKE2;
  const root2 = join(tmp, "roots", "rootB");
  mkdirSync(join(root2, "other"), { recursive: true });
  const cfgPath = join(tmp, "cfg45.md");
  const writeCfg = (extra = "", port = "0") => writeFileSync(cfgPath, `## Portal\n- port: ${port}\n## Projects\n- root: ${root}\n${extra}## Claude\n- command: ${process.execPath} ${fake}\n`);
  writeCfg();
  const st = join(tmp, "state45");
  const env = { APAD_CONFIG_POLL_MS: "150" };
  let s = await startServer(cfgPath, st, env);
  const H = () => ({ authorization: `Bearer ${s.token}`, "content-type": "application/json" });
  const get = async (p: string) => (await fetch(`${s.base}${p}`, { headers: H() })).json() as any;
  const post = async (p: string, b: unknown = {}) => { const r = await fetch(`${s.base}${p}`, { method: "POST", headers: H(), body: JSON.stringify(b) }); const j = await r.json() as any; if (j.session?.pid) spawnedPids.add(j.session.pid); return { status: r.status, j }; };
  const view = async (id: string) => { const v = new Viewer(`ws://${s.host}/ws/${id}?token=${encodeURIComponent(s.token)}`); await v.ready(); await v.see("ARGV:", 20_000); await v.close(); return v; };

  // helper: argv, cwd, single instance
  const h1 = await post("/api/helper", { cols: 100, rows: 30 });
  const hv = await view(h1.j.session.id);
  const ha = argvFromText(hv.text);
  const ai = ha.indexOf("--allowedTools"), pi = ha.indexOf("--append-system-prompt-file");
  check("helper: opening message first, setup prompt appended, exactly the config file + checks pre-allowed",
    h1.status === 201 && /set up APAD/.test(ha[0]) && pi > 0 && appendCount(ha) === 1 && appendText(ha) === wantAppend(join(APAD_DIR, "prompts", "setup.md"))
    && JSON.stringify(ha.slice(ai + 1, ha.indexOf("--disallowedTools"))) === JSON.stringify(["Bash(./apad config example)", "Bash(./apad config show)", "Bash(./apad config set *)", "Bash(./apad check-config)", "Bash(./apad doctor)"])
    && ha.slice(ha.indexOf("--disallowedTools") + 1).includes("Read(./APAD.config.md)") && ha.slice(ha.indexOf("--disallowedTools") + 1).includes("Edit(./APAD.config.md)")
    && ha.includes("--settings") && ha.includes("--session-id"), JSON.stringify(ha.slice(0, 1).concat(ha.slice(pi))));
  // helper-cwd-in-personal: the helper works in the work folder beside the state folder (PERSONAL/work), whose
  // `apad` shim runs the APAD folder's own apad; Claude Code's own .claude/ lands there, never in the program part
  const workDir = join(require("node:path").dirname(st), "work");
  const shimRun = WINS || !existsSync(workDir) ? null : Bun.spawnSync(["bash", "-c", "./apad config example | head -1"], { cwd: workDir, stdout: "pipe", stderr: "pipe" });
  check("helper-cwd-in-personal: the helper works in the work folder (PERSONAL/work), whose ./apad runs this APAD's own apad", shows(hv.text, `CWD:${workDir}`) && !hv.text.includes(`CWD:${APAD_DIR}\n`) && existsSync(join(workDir, "apad"))
    && (WINS || /APAD/.test(shimRun?.stdout.toString() ?? "")), `${hv.text.match(/CWD:[^\n]*/)?.[0]} ${shimRun?.stdout.toString().slice(0, 80)} ${shimRun?.stderr.toString().slice(0, 200)}`);
  // session-deny-personal (helper): its argv carries the guard for this APAD folder, also in the injected settings
  const hs = (() => { try { return JSON.parse(ha[ha.indexOf("--settings") + 1]); } catch { return {}; } })();
  check("session-deny-personal: the helper carries the PERSONAL guard (--disallowedTools and permissions.deny in its settings)", guardOf(ha).includes(`Read(${permOf(APAD_DIR)}/PERSONAL/**)`) && guardOf(ha).includes(`Read(${permOf(APAD_DIR)}/APAD.config.md*)`)
    && (hs.permissions?.deny ?? []).includes(`Read(${permOf(APAD_DIR)}/PERSONAL/**)`) && ha.includes("Bash(./apad config * --config*)"), JSON.stringify([guardOf(ha).slice(0, 3), hs.permissions]));
  const hcut = cutoffHooksMissing(hs, h1.j.session?.id ?? "");
  check("cutoff notes: a helper's --settings carries the cutoff hook for PostToolUse and UserPromptSubmit too (D121)", hcut === "", `${hcut} ${JSON.stringify(hs.hooks).slice(0, 600)}`);
  const h2 = await post("/api/helper");
  check("helper: single instance (second call focuses the live one)", h2.status === 200 && h2.j.session.id === h1.j.session.id && h2.j.created === false);
  check("helper: not a normal launch mode, APAD folder not launchable unless listed", (await post("/api/sessions", { path: proj, mode: "helper" })).status === 400
    && (await post("/api/sessions", { path: APAD_DIR })).status === 403);

  // first launch = no config file (and not skipped)
  check("first launch: false when the config file exists", (await get("/api/info")).firstLaunch === false);

  // hot reload: new root appears live; port change → restart notice; broken file → previous config kept
  writeCfg(`- root: ${root2}\n- new_projects_root: ${root2}\n`);
  const poll = (fn: () => Promise<boolean>) => until(fn);
  const hot = await poll(async () => (await get("/api/projects")).projects.some((p: any) => p.name === "other"));
  const info1 = await get("/api/info");
  check("hot reload: roots + new_projects_root applied without restart", hot && info1.newProjectsRoots?.[0] === root2 && info1.restartNeeded?.length === 0, JSON.stringify(info1.restartNeeded));
  writeCfg(`- root: ${root2}\n- new_projects_root: ${root2}\n`, "7999"); await poll(async () => (await get("/api/info")).restartNeeded?.length > 0);
  check("hot reload: port change → restart needed (not applied)", JSON.stringify((await get("/api/info")).restartNeeded) === '["port"]');
  writeFileSync(cfgPath, `## Portal\n- port: nope\n`); await poll(async () => (await get("/api/info")).configErrors?.length > 0);
  const info2 = await get("/api/info");
  check("hot reload: broken config reported, running config kept", info2.configErrors?.length === 1 && (await get("/api/projects")).projects.some((p: any) => p.name === "other"), JSON.stringify(info2.configErrors));
  writeCfg(`- root: ${root2}\n- new_projects_root: ${root2}\n`); await poll(async () => (await get("/api/info")).configErrors?.length === 0);

  { // the console layer's wrap, at every column of a line that holds a long path
    const long = `CWD:${join(root2, "fresh-one")}`;
    const lost = [...long].map((_, i) => i).slice(1).filter((i) => !shows(`FAKE2 READY\r\n${long.slice(0, i)}\x1b[K\r\n${long.slice(i)}\r\nnext`, long));
    check("selftest: a stand-in's printed line is found wherever the terminal wraps it", lost.length === 0 && shows('SL<{"SESSION_ID":1} FA\x1b[K\r\nKE ONE {}>PAD1', /SL<\{"SESSION_ID[^>]*FAKE ONE[^>]*>PAD1/) && !shows(`${long}\r\nnext`, long + "x"), lost.join(",")); }
  // new project
  check("new project: name validated", (await post("/api/projects", { name: "a/b" })).status === 400 && (await post("/api/projects", { name: ".x" })).status === 400
    && (await post("/api/projects", { name: "other" })).status === 409 && (await post("/api/projects", { name: "ok", root: root })).status === 403);
  const np = await post("/api/projects", { name: "fresh-one", cols: 90, rows: 25 });
  const nd = join(root2, "fresh-one");
  const nv = np.j.session ? await view(np.j.session.id) : null;
  check("new project: stamped from the playbook (CLAUDE.md, agent/, git) + session opened in it", np.status === 201 && existsSync(join(nd, "CLAUDE.md"))
    && existsSync(join(nd, "agent", "STATUS.md")) && existsSync(join(nd, ".git")) && !!nv && shows(nv.text, `CWD:${nd}`),
    JSON.stringify({ status: np.status, error: np.j.error, files: ["CLAUDE.md", "agent/STATUS.md", ".git"].filter((f) => !existsSync(join(nd, f))), screen: nv?.text.slice(-300) }));
  check("new project: listed afterwards", (await get("/api/projects")).projects.some((p: any) => p.name === "fresh-one"));
  const um = process.umask();
  check("new project files get the user's umask, not 077 (QC-10)", (require("node:fs").statSync(join(nd, "CLAUDE.md")).mode & 0o777) === (0o666 & ~um), (require("node:fs").statSync(join(nd, "CLAUDE.md")).mode & 0o777).toString(8));
  await stopServer(s);

  // missing playbook → exact fetch instruction; first launch without a config file; skip
  s = await startServer(join(tmp, "no-such-config.md"), join(tmp, "state45b"), { APAD_PLAYBOOK_DIR: join(tmp, "empty-playbook") }, ["--port", "0"]); // never the default 7717 (a live APAD on this computer may hold it)
  const i0 = await get("/api/info");
  check("first launch: no config file → firstLaunch", i0.firstLaunch === true && i0.playbook === false);
  const mp = await post("/api/projects", { name: "x1" });
  check("new project: missing playbook → how to fetch it (a clone: Check APAD → Fix; a plain copy: copy the folder)", mp.status === 409 && (existsSync(join(APAD_DIR, ".git")) ? /Check APAD → Fix/ : /agentic-pipeline-playbook folder/).test(mp.j.error), mp.j.error);
  const hh = await post("/api/helper");
  await post("/api/setup/skip");
  const i1 = await get("/api/info");
  check("first launch: skip → no longer first launch, helper stopped", i1.firstLaunch === false && await until(() => !alive(hh.j.session.pid), 4000));
  await stopServer(s);

  // portal restart: a new background server takes over (same state), live sessions → interrupted
  const port = testPort();
  writeCfg("", String(port));
  s = await startServer(cfgPath, st, env);
  const live = await post("/api/sessions", { path: proj });
  const oldPid = s.proc.pid;
  const rr = await post("/api/restart");
  const exited = await Promise.race([s.proc.exited.then(() => true), Bun.sleep(HANG_MS).then(() => false)]);
  let newPid = 0;
  await until(() => { try { newPid = Number(readFileSync(join(st, "apad.pid"), "utf8")); return newPid > 0 && newPid !== oldPid && existsSync(join(st, "url")); } catch { return false; } }, 8000);
  if (newPid) spawnedPids.add(newPid);
  let ls: any = null; await until(async () => !!(ls = await (await fetch(`http://127.0.0.1:${port}/api/sessions`, { headers: H() }).catch(() => null))?.json().catch(() => null)));
  check("restart: old server exits, new one serves the same port + state, sessions interrupted", rr.status === 200 && exited && alive(newPid)
    && ls?.sessions?.find((x: any) => x.id === live.j.session.id)?.state === "interrupted", JSON.stringify({ exited, newPid, st: ls?.sessions?.map((x: any) => x.state) }));
  if (newPid) { process.kill(newPid, "SIGTERM"); await until(() => !alive(newPid), 6000); }
}
// ================= M6: playbook pointers/repoint, git state, learnings detection, sync session, add-brain =================
async function m6() {
  const PB = await import(join(APAD_DIR, "server", "playbook.ts"));
  const { loadConfig } = await import(join(APAD_DIR, "server", "config.ts"));
  const g = (cwd: string, ...a: string[]) => testGit(["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a]).out;
  const w = (f: string, t: string) => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, t); };
  const base = join(tmp, "m6"), pb = join(base, "pbhome", "agentic-pipeline-playbook"), remote = join(base, "pb-remote.git");
  const gone = join(base, "old-gone", "agentic-pipeline-playbook"), link = join(base, "old-link"), r6 = join(base, "root");
  mkdirSync(join(pb, "bin"), { recursive: true }); mkdirSync(join(link, ".."), { recursive: true });
  w(join(pb, "README.md"), "# fake playbook\n"); w(join(pb, "CLAUDE.md"), "# rules\n");
  writeFileSync(join(pb, "bin", "new-project"), readFileSync(join(PB_SRC, "bin", "new-project"))); require("node:fs").cpSync(join(PB_SRC, "templates"), join(pb, "templates"), { recursive: true });
  Bun.spawnSync(["git", "init", "-q", "--bare", remote]);
  g(pb, "init", "-q", "-b", "master"); g(pb, "add", "-A"); g(pb, "commit", "-qm", "init"); g(pb, "remote", "add", "origin", remote); g(pb, "push", "-q", "-u", "origin", "master");
  symlinkSync(join(base, "pbhome"), link, WINS ? "junction" : undefined); // old-link/agentic-pipeline-playbook → pb via a symlinked parent
  const brain = (p: string) => { w(join(p, "agent", "STATUS.md"), "# STATUS\n"); w(join(p, "agent", "LEARNINGS.md"), "# LEARNINGS\n"); };
  const pA = join(r6, "pA"), pB = join(r6, "pB"), pC = join(r6, "pC"), pD = join(r6, "pD");
  brain(pA); w(join(pA, "CLAUDE.md"), `Playbook: ${gone} — rules\n`); w(join(pA, "agent", "README.md"), `layout: ${pb}/patterns/state-files.md\n`); w(join(pA, "other.txt"), "v1\n");
  g(pA, "init", "-q"); g(pA, "add", "-A"); g(pA, "commit", "-qm", "init");
  w(join(pA, "other.txt"), "v2 staged\n"); g(pA, "add", "other.txt"); w(join(pA, "other.txt"), "v3 unstaged\n"); // unrelated work in progress
  brain(pB); w(join(pB, "CLAUDE.md"), `Playbook: ${gone}\n`); g(pB, "init", "-q"); g(pB, "add", "-A"); g(pB, "commit", "-qm", "init");
  w(join(pB, "CLAUDE.md"), `Playbook: ${gone} (my local edit)\n`); // uncommitted edit on the pointer line
  brain(pC); w(join(pC, "CLAUDE.md"), `see ${gone}\n`); w(join(pC, "agent", "README.md"), `layout: ${link}/agentic-pipeline-playbook/patterns\n`);
  mkdirSync(pD, { recursive: true }); w(join(pD, "notes.txt"), "x\n");
  // QH-02: a second APAD folder's playbook (valid, elsewhere) — pointers at it are "other", not stale
  const pb2 = join(base, "apad2", "agentic-pipeline-playbook"), r7 = join(base, "root7"), pO = join(r7, "pO");
  w(join(pb2, "README.md"), "# other playbook\n"); w(join(pb2, "bin", "new-project"), "#!/bin/sh\n");
  w(join(pO, "CLAUDE.md"), `Playbook (defaults): ${pb2} — rules\n`); g(pO, "init", "-q"); g(pO, "add", "-A"); g(pO, "commit", "-qm", "init");
  const ccfg = join(base, "claudecfg"); w(join(ccfg, "CLAUDE.md"), `# global\nPlaybook at ${gone} always.\nOther: ${pb2}\n`);
  const cfgPath = join(base, "cfg.md");
  const writeCfg = (extra = "") => writeFileSync(cfgPath, `## Portal\n- port: 0\n## Projects\n- root: ${r6}\n- root: ${r7}\n## Claude\n- command: ${process.execPath} ${FAKE2}\n- config_dir: ${ccfg}\n${extra}`);
  writeCfg();
  process.env.APAD_PLAYBOOK_DIR = pb;
  Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }); // temp repos have no identity
  const cfg = loadConfig(cfgPath);

  const sp = await PB.scanPointers(cfg);
  const st = (n: string) => sp.find((p: any) => p.name === n)?.pointers.map((x: any) => `${x.file}:${x.state}`).sort().join(",");
  check("pointers: stale / ok / ok-via-symlink detected per file", st("pA") === "CLAUDE.md:stale,agent/README.md:ok" && st("pC") === "CLAUDE.md:stale,agent/README.md:ok-symlink" && st("pB") === "CLAUDE.md:stale",
    JSON.stringify([st("pA"), st("pB"), st("pC")]));
  { // D112: an APAD program folder (its tests hold fake playbook paths) and a playbook repository are left alone
    const pE = join(r6, "pE"), pF = join(r6, "pF");
    w(join(pE, "server", "main.ts"), "\n"); w(join(pE, "PROGRAM.files"), "\n"); w(join(pE, "CLAUDE.md"), `Playbook: ${gone}\n`); w(join(pE, "tools", "x-test.ts"), `const p = "${gone}";\n`);
    w(join(pF, "README.md"), `see ${gone}\n`); w(join(pF, "bin", "new-project"), `#!/bin/sh\n# ${gone}\n`);
    const spE = await PB.scanPointers(cfg), dE = await PB.repoint(cfg, true);
    check("pointers: an APAD program folder and a playbook repository are neither reported nor repointed (D112)", !spE.some((p: any) => p.name === "pE" || p.name === "pF") && !dE.files.some((f: any) => f.project === "pE" || f.project === "pF") && st("pA") === "CLAUDE.md:stale,agent/README.md:ok",
      JSON.stringify(spE.map((p: any) => p.name)));
    rmSync(pE, { recursive: true, force: true }); rmSync(pF, { recursive: true, force: true });
  }
  const before = readFileSync(join(pA, "CLAUDE.md"), "utf8"), headA = g(pA, "rev-parse", "HEAD");
  const dry = await PB.repoint(cfg, true);
  check("repoint --dry-run: lists changes, touches nothing", dry.files.length === 3 && readFileSync(join(pA, "CLAUDE.md"), "utf8") === before && g(pA, "rev-parse", "HEAD") === headA
    && dry.files.find((f: any) => f.project === "pB")?.status === "skipped", JSON.stringify(dry.files.map((f: any) => [f.project, f.status])));
  const statusA = g(pA, "status", "--porcelain");
  const rp = await PB.repoint(cfg, false);
  const show = g(pA, "show", "--name-only", "--format=%s", "HEAD");
  check("repoint: path-limited commit (only CLAUDE.md), unrelated staged/unstaged work untouched", rp.commits.some((c: any) => c.project === "pA") && /^chore: repoint playbook path/.test(show)
    && show.split("\n").filter(Boolean).slice(1).join(",") === "CLAUDE.md" && g(pA, "status", "--porcelain") === statusA && readFileSync(join(pA, "CLAUDE.md"), "utf8").includes(pb.startsWith(require("node:os").homedir() + require("node:path").sep) ? "~" + require("node:path").sep : pb)
    && readFileSync(join(pA, "other.txt"), "utf8") === "v3 unstaged\n" && g(pA, "show", ":other.txt") === "v2 staged", show.replace(/\n/g, " | ") + " / " + g(pA, "status", "--porcelain").replace(/\n/g, ";"));
  check("repoint: dirty pointer line skipped; non-git file rewritten; global config only reported", readFileSync(join(pB, "CLAUDE.md"), "utf8").includes("my local edit") && readFileSync(join(pB, "CLAUDE.md"), "utf8").includes(gone)
    && !readFileSync(join(pC, "CLAUDE.md"), "utf8").includes(gone) && readFileSync(join(ccfg, "CLAUDE.md"), "utf8").includes(gone) && rp.global.stale.length === 1 && rp.global.stale[0].line === 2);
  const again = await PB.repoint(cfg, false);
  check("repoint: idempotent", again.files.filter((f: any) => f.status !== "skipped").length === 0 && again.commits.length === 0 && g(pA, "rev-list", "--count", "HEAD") === "2");
  // QH-02: another APAD's valid playbook = "other": no stale, untouched by repoint, CLI status stays OK with one info line
  const stO = (await PB.scanPointers(cfg)).find((p: any) => p.name === "pO")?.pointers.map((x: any) => x.state).join(",");
  const glO = PB.globalPointers(cfg);
  const cfg7 = join(base, "cfg7.md"), ccfg7 = join(base, "claudecfg7"); w(join(ccfg7, "CLAUDE.md"), `Playbook: ${pb2}\n`);
  writeFileSync(cfg7, `## Portal\n- port: 0\n## Projects\n- root: ${r7}\n## Claude\n- command: ${process.execPath} ${FAKE2}\n- config_dir: ${ccfg7}\n`);
  const cliO = Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "playbook-cli.ts"), "status", "--config", cfg7, "--state", join(base, "st7")], { stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_PLAYBOOK_DIR: pb } });
  const cliOut = cliO.stdout.toString() + cliO.stderr.toString();
  check("pointer at another APAD folder's playbook: not stale, not repointed by default, CLI status OK + one info line (QH-02)", stO === "other" && !again.files.some((f: any) => f.project === "pO")
    && glO.stale.length === 1 && glO.other.length === 1 && cliO.exitCode === 0 && /playbook status: OK/.test(cliOut) && !/STALE/.test(cliOut) && /2 pointer\(s\) use the playbook of another APAD folder at /.test(cliOut), JSON.stringify({ stO, gs: glO.stale.length, go: glO.other.length, cliOut }));
  { // git not answering for a project (here: a .git that is no repository) must not hide its pointers
    const r8 = join(base, "root8"), pQ = join(r8, "pQ"); mkdirSync(join(pQ, ".git"), { recursive: true }); w(join(pQ, "CLAUDE.md"), `Playbook: ${pb2}\n`);
    const q = await PB.scanPointers({ ...cfg, roots: [r8] });
    const was = readFileSync(join(pQ, "CLAUDE.md"), "utf8"), rq = await PB.repoint({ ...cfg, roots: [r8] }, false, pb, true);
    check("pointers: a project whose files git does not list is read from its folder, its pointer not lost, and nothing in it is rewritten (QH-02)", q.length === 1 && q[0].pointers[0]?.state === "other" && readFileSync(join(pQ, "CLAUDE.md"), "utf8") === was && rq.files.every((f: any) => f.status === "skipped"), JSON.stringify([q, rq.files])); }

  const s1 = await PB.playbookState(false);
  w(join(pb, "patterns", "x.md"), "x\n"); const s2 = await PB.playbookState(false);
  g(pb, "add", "-A"); g(pb, "commit", "-qm", "x"); const s3 = await PB.playbookState(false);
  g(pb, "push", "-q"); const s4 = await PB.playbookState(false);
  const missing = await PB.playbookState(false, join(base, "nope"));
  const emptyGlobal = join(base, "empty.gitconfig"); writeFileSync(emptyGlobal, "");
  process.env.GIT_CONFIG_GLOBAL = emptyGlobal;
  const idEnv = { GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL, GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME, GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL };
  for (const k of Object.keys(idEnv)) delete process.env[k];
  const idNo = (await PB.playbookState(false)).identity;
  Object.assign(process.env, idEnv);
  g(pb, "config", "user.name", "t"); g(pb, "config", "user.email", "t@t");
  const idYes = (await PB.playbookState(false)).identity;
  delete process.env.GIT_CONFIG_GLOBAL;
  check("playbook state: missing git identity reported", idNo === false && idYes === true, `${idNo}/${idYes}`);
  { // D75 R8 auto-updated: only behind → fast-forwarded by APAD; uncommitted changes or local commits → untouched, a plain reason
    const other = join(base, "pb-other"); Bun.spawnSync(["git", "clone", "-q", remote, other]);
    const pushNew = (f: string) => { w(join(other, f), "new\n"); g(other, "add", "-A"); g(other, "commit", "-qm", `add ${f}`); g(other, "push", "-q"); };
    // its own clone: a test server watching `pb` fast-forwards it by itself at its scans, and then nothing is left to do here
    const pa = join(base, "pb-auto"); Bun.spawnSync(["git", "clone", "-q", remote, pa]);
    pushNew("NEWS-1.md");
    g(pa, "fetch", "-q"); const b1 = await PB.playbookState(false, pa), a1 = await PB.autoUpdate(b1), c1 = await PB.playbookState(false, pa);
    const ffOk = b1.state === "behind" && b1.behind === 1 && a1 && "updated" in a1 && /add NEWS-1\.md/.test(a1.updated) && c1.state === "clean" && existsSync(join(pa, "NEWS-1.md"));
    pushNew("NEWS-2.md"); w(join(pa, "mine.txt"), "my work\n");
    g(pa, "fetch", "-q"); const b2 = await PB.playbookState(false, pa), a2 = await PB.autoUpdate(b2);
    const dirtyKept = b2.state === "uncommitted" && a2 && "why" in a2 && /unsaved change/.test(a2.why) && !existsSync(join(pa, "NEWS-2.md")) && readFileSync(join(pa, "mine.txt"), "utf8") === "my work\n";
    g(pa, "add", "-A"); g(pa, "commit", "-qm", "mine");
    g(pa, "fetch", "-q"); const b3 = await PB.playbookState(false, pa), a3 = await PB.autoUpdate(b3);
    // D108: local commits on a clean tree are put back on top of the newer versions by themselves
    const aheadKept = b3.ahead === 1 && b3.behind === 1 && a3 && "updated" in a3 && /1 change saved here but not shared yet kept on top/.test(a3.updated) && existsSync(join(pa, "NEWS-2.md")) && g(pa, "log", "-1", "--format=%s") === "mine" && g(pa, "rev-list", "--count", "HEAD..@{u}") === "0";
    g(pa, "reset", "-q", "--hard", "@{u}"); const none = await PB.autoUpdate(await PB.playbookState(false, pa));
    g(pb, "fetch", "-q"); g(pb, "merge", "-q", "--ff-only", "@{u}"); // the shared clone ends where it did before: on the newest version
    check("playbook auto-update: only behind → fast-forwarded (named in the note); uncommitted changes → nothing touched, a plain reason; local commits → kept on top of the newer versions (D108); up to date → nothing (D75)",
      !!ffOk && !!dirtyKept && !!aheadKept && none === null, JSON.stringify({ b1: b1.state, a1, c1: c1.state, b2: b2.state, a2, b3: [b3.ahead, b3.behind], a3, none }));
  }
  { // D110: the playbook's repository moved (a new repository, a new history): the copy follows by itself
    const md = join(base, "movemap"); w(join(md, "server", "moved.json"), JSON.stringify({ "a/old": "b/new" }));
    const mapOk = PB.movedRemote("https://github.com/A/Old.git", md) === "https://github.com/b/new.git" && PB.movedRemote("git@github.com:a/old", md) === "git@github.com:b/new"
      && PB.movedRemote("https://example.com/a/old.git", md) === null && PB.movedRemote("https://github.com/a/other.git", md) === null;
    const repo = (name: string, files: Record<string, string>) => // the new history's commits differ by their messages
 { const bare = join(base, `${name}.git`), wk = join(base, `${name}-work`);
      Bun.spawnSync(["git", "init", "-q", "--bare", "-b", "master", bare]); mkdirSync(wk, { recursive: true }); g(wk, "init", "-q", "-b", "master");
      for (const [f, t] of Object.entries(files)) { w(join(wk, f), t); g(wk, "add", "-A"); g(wk, "commit", "-qm", `${name}: add ${f}`); }
      g(wk, "remote", "add", "origin", bare); g(wk, "push", "-q", "-u", "origin", "master"); return bare; };
    const same = { "README.md": "# playbook\n", "templates/project/CLAUDE.md": "x\n" };
    const oldR = repo("pb-old", same), newR = repo("pb-new", { ...same, "NEW.md": "new\n" });
    const copy = async (name: string, mine: boolean) => { const d = join(base, name); Bun.spawnSync(["git", "clone", "-q", oldR, d]); g(d, "config", "user.name", "t"); g(d, "config", "user.email", "t@t");
      if (mine) { w(join(d, "mine.md"), "mine\n"); g(d, "add", "-A"); g(d, "commit", "-qm", "mine"); }
      const marked = await PB.markMoved(d, newR); g(d, "fetch", "-q"); const b = await PB.playbookState(false, d), a = await PB.autoUpdate(b), c = await PB.playbookState(false, d);
      return { d, marked, b, a, c, base: g(d, "rev-parse", "--verify", "-q", PB.MOVED_BASE) }; };
    const m1 = await copy("pb-moved-clean", false), m2 = await copy("pb-moved-mine", true);
    const cleanOk = m1.marked && m1.b.moved === true && m1.b.ahead === 0 && m1.a && "updated" in m1.a && existsSync(join(m1.d, "NEW.md")) && g(m1.d, "rev-parse", "HEAD") === g(m1.d, "rev-parse", "@{u}") && !m1.c.moved && m1.c.state === "clean" && m1.base === "";
    const mineOk = m2.marked && m2.b.moved === true && m2.b.ahead === 1 && m2.a && "updated" in m2.a && /1 change saved here but not shared yet kept on top/.test(m2.a.updated)
      && existsSync(join(m2.d, "NEW.md")) && existsSync(join(m2.d, "mine.md")) && readFileSync(join(m2.d, "mine.md"), "utf8").replace(/\r\n/g, "\n") === "mine\n" && g(m2.d, "rev-list", "--count", "@{u}..HEAD") === "1" && m2.c.ahead === 1 && !m2.c.moved && m2.base === ""; // Git for Windows checks files out with CRLF (core.autocrlf)
    check("playbook repository moved (D110): the address follows the move map; a copy on the old history takes the new one by itself, its own commits kept on top",
      mapOk && !!cleanOk && !!mineOk, JSON.stringify({ mapOk, m1: [m1.marked, m1.b.moved, m1.b.ahead, m1.a, m1.c.state, m1.base], m2: [m2.marked, m2.b.moved, m2.b.ahead, m2.a, m2.c.ahead, m2.base, existsSync(join(m2.d, "NEW.md")), existsSync(join(m2.d, "mine.md")) ? readFileSync(join(m2.d, "mine.md"), "utf8") : null, g(m2.d, "rev-list", "--count", "@{u}..HEAD"), m2.c.moved] }));
  }
  // bump: superproject records the submodule commit, path-limited, despite ignore = all
  const sup = join(base, "super");
  mkdirSync(sup); g(sup, "init", "-q"); w(join(sup, "x.txt"), "x\n");
  g(sup, "-c", "protocol.file.allow=always", "submodule", "add", "-q", remote, "agentic-pipeline-playbook"); g(sup, "add", "-A"); g(sup, "commit", "-qm", "init");
  Bun.spawnSync(["git", "-C", sup, "config", "-f", ".gitmodules", "submodule.agentic-pipeline-playbook.ignore", "all"]); g(sup, "commit", "-qam", "ignore all");
  const subPb = join(sup, "agentic-pipeline-playbook");
  g(subPb, "config", "user.name", "t"); g(subPb, "config", "user.email", "t@t");
  w(join(subPb, "new.md"), "n\n"); g(subPb, "add", "-A"); g(subPb, "commit", "-qm", "lesson: new");
  w(join(sup, "x.txt"), "unrelated wip\n"); g(sup, "add", "x.txt");
  const b1 = await PB.bump(subPb), b2 = await PB.bump(subPb);
  check("playbook bump: path-limited pointer commit despite ignore=all, idempotent", b1.ok && /bumped/.test(b1.msg) && g(sup, "show", "--ignore-submodules=none", "--name-only", "--format=", "HEAD") === "agentic-pipeline-playbook"
    && g(sup, "diff", "--cached", "--name-only") === "x.txt" && b2.ok && /already current/.test(b2.msg), `${b1.msg} / ${b2.msg} / [${g(sup, "show", "--name-only", "--format=", "HEAD")}] [${g(sup, "diff", "--cached", "--name-only")}]`);
  { // APAD's own checkout: the test fixture follows; refused by the hook (no selftest passed on it yet) both stay staged
    const fxd = join(sup, FIXTURE), hook = join(sup, ".git", "hooks", "commit-msg"), shas = () => g(sup, "rev-parse", "HEAD"), h0 = shas();
    w(join(fxd, "templates", "old.md"), "gone\n"); g(sup, "add", "--", FIXTURE); g(sup, "-c", "core.hooksPath=", "commit", "-qm", "fixture", "--", FIXTURE); const h1 = shas();
    w(join(subPb, "templates", "t.md"), "t\n"); g(subPb, "add", "-A"); g(subPb, "commit", "-qm", "template");
    w(hook, "#!/bin/sh\necho 'apad commit gate: Refused (CO13): no selftest' >&2; exit 1\n"); require("node:fs").chmodSync(hook, 0o755);
    const f1 = await PB.bump(subPb), staged = g(sup, "diff", "--cached", "--ignore-submodules=none", "--name-only"), h2 = shas(); rmSync(hook);
    const f2 = await PB.bump(subPb), f3 = await PB.bump(subPb), inIt = g(sup, "show", "--ignore-submodules=none", "--name-only", "--format=", "HEAD");
    check("playbook bump copies the test fixture too: refused by the commit gate, pointer and fixture stay staged and the reason is told; the next bump commits both",
      h0 !== h1 && !f1.ok && /Refused \(CO13\).*Then bump again/.test(f1.msg) && h2 === h1 && ["agentic-pipeline-playbook", `${FIXTURE}/templates/t.md`, `${FIXTURE}/templates/old.md`].every((f) => staged.split("\n").includes(f) && inIt.split("\n").includes(f)) && !existsSync(join(fxd, "templates", "old.md"))
      && f2.ok && f3.ok && /already current/.test(f3.msg), JSON.stringify({ f1, staged, f2, f3, inIt }));
    // changes somebody has not committed there yet: the copy is the commit's all the same
    w(join(subPb, "templates", "t.md"), "t2\n"); g(subPb, "commit", "-qam", "template 2"); w(join(subPb, "templates", "t.md"), "half done\n"); w(join(subPb, "templates", "draft.md"), "draft\n");
    const d1 = await PB.bump(subPb), d2 = await PB.bump(subPb), kept = g(sup, "show", `HEAD:${FIXTURE}/templates/t.md`), onDisk = readFileSync(join(fxd, "templates", "t.md"), "utf8").trim(), draft = existsSync(join(fxd, "templates", "draft.md"));
    g(subPb, "checkout", "--", "."); rmSync(join(subPb, "templates", "draft.md"));
    check("playbook bump copies the playbook's commit, never the files somebody is changing there, and names what it left out", d1.ok && /bumped/.test(d1.msg) && d2.ok && /already current/.test(d2.msg) && [d1, d2].every((x) => /not taken: the playbook's changes that are not committed \(templates\/t\.md, templates\/draft\.md\)/.test(x.msg)) && kept === "t2" && onDisk === "t2" && !draft, JSON.stringify({ d1, d2, kept, onDisk, draft })); }
  check("playbook state: clean / uncommitted / unpushed / missing", s1.state === "clean" && s2.state === "uncommitted" && s3.state === "unpushed" && s3.ahead === 1 && s4.state === "clean" && missing.state === "missing",
    [s1.state, s2.state, s3.state, s4.state, missing.state].join(","));

  const sync0 = { lastRun: null, lastAuto: null, projects: {}, pending: {} };
  const ch1 = (await PB.changedProjects(cfg, sync0)).map((c: any) => c.name).join(",");
  const marked = { ...sync0, projects: Object.fromEntries((await PB.changedProjects(cfg, sync0)).map((c: any) => [c.path, { fp: c.fp, at: Date.now() }])) };
  const ch2 = (await PB.changedProjects(cfg, marked)).length;
  await Bun.sleep(20); w(join(pA, "agent", "LEARNINGS.md"), "# LEARNINGS\n- new lesson\n");
  const ch3 = (await PB.changedProjects(cfg, marked)).map((c: any) => c.name).join(",");
  check("learnings detection: brain projects only, cleared by markers, new edit detected", ch1 === "pA,pB,pC" && ch2 === 0 && ch3 === "pA", `${ch1} / ${ch2} / ${ch3}`);
  const H = 3600_000, now = Date.now();
  check("auto trigger: rate-limited by min hours, only when changed, never in notify", PB.autoDue("auto", 12, 1, null, now) && !PB.autoDue("notify", 12, 5, null, now)
    && !PB.autoDue("auto", 12, 0, null, now) && !PB.autoDue("auto", 12, 2, now - 11 * H, now) && PB.autoDue("auto", 12, 2, now - 13 * H, now));
  { // D144: APAD's own update first. Each case notes what it waits for after each step, and how often the wait was over
    const { UpdateFirst } = await import("./updatefirst"), never = () => new Promise<never>(() => {}), bad: string[] = [];
    const its = (name: string, got: unknown[], want: unknown[]) => { if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${name}: ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`); };
    const make = () => { let n = 0, tell = () => {}; const over = new Promise<void>((r) => { tell = r; }), u = new UpdateFirst(() => { n++; tell(); }); return { u, over, n: () => n }; };
    const v = (version: string) => ({ state: "available" as const, version }), current = { state: "current" as const }, failed = { state: "error" as const };
    { const { u, n } = make(); its("no check at the start", [u.waits, n()], ["", 0]); }
    { const { u, over, n } = make(); u.start(async () => current); const at = u.waits; await over; its("nothing newer", [at, u.waits, n()], ["asking", "", 1]); }
    { const { u, over, n } = make(); u.start(async () => failed); const at = u.waits; await over; its("GitHub answers with an error", [at, u.waits, n()], ["asking", "", 1]); }
    { const { u, over, n } = make(); u.start(async () => { throw new Error("cut"); }); await over; its("the check fails", [u.waits, n()], ["", 1]); }
    { let answer = (_: any) => {}; const { u, over, n } = make(); u.start(() => new Promise<any>((r) => { answer = r; }), 1); await over; const at = u.waits; answer(v("2")); await Bun.sleep(0); its("a check that hangs ends at the cap, its late answer still counts", [at, n(), u.waits], ["", 1, "offered"]); }
    { const { u, n } = make(), got: unknown[] = []; u.start(never); u.heard(failed); got.push(u.waits); u.heard(v("2")); got.push(u.waits); u.heard(failed); got.push(u.waits); u.later("1"); got.push(u.waits, n()); u.later("2"); got.push(u.waits, n(), u.isOff("2"), u.isOff("3"));
      u.heard(v("2")); got.push(u.waits); u.heard(v("3")); got.push(u.waits); u.heard(current); got.push(u.waits, n());
      its("offered: held through an error and Later for another version, over with Later, held again by a newer one", got, ["asking", "offered", "offered", "offered", 0, "", 1, true, false, "", "offered", "", 2]); }
    check("the update of APAD first (D144): a sync of its own waits for the start's check and for an offer nobody answered, never past an answer, a failure, the cap or Later", bad.length === 0, bad.join(" | "));
  }

  // server: notice data, sync session (argv, narrow tools, single instance), mark, playbook session, add-brain, auto mode
  const st6 = join(base, "state");
  const s = await startServer(cfgPath, st6, { APAD_PLAYBOOK_DIR: pb, APAD_CONFIG_POLL_MS: "150" });
  const Hd = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
  const get = async (p: string) => (await fetch(`${s.base}${p}`, { headers: Hd })).json() as any;
  const post = async (p: string, b: unknown = {}) => { const r = await fetch(`${s.base}${p}`, { method: "POST", headers: Hd, body: JSON.stringify(b) }); const j = await r.json() as any; if (j.session?.pid) spawnedPids.add(j.session.pid); return { status: r.status, j }; };
  const argvOf = async (id: string) => { const v = new Viewer(`ws://${s.host}/ws/${id}?token=${encodeURIComponent(s.token)}`); await v.ready(); const seen = await v.see("ARGV:", 20000); await v.close(); return { argv: argvFromText(v.text), inFolder: (p: string) => shows(v.text, `CWD:${p}`), seen: seen.seen }; }; // ConPTY may end the line with ESC[K; a stand-in on a loaded computer may answer after 4 s (the deadline moves out by this process's stalls)
  await Bun.sleep(50);
  let info: any = {};
  await until(async () => !(!(info = await get("/api/playbook")).at)); // the first scan: up to 15 s (a slow Windows start needed over 1 s)
  check("server: playbook scan cached (state, stale pointers, changed projects)", info.state?.state === "clean" && info.stale?.length === 1 && info.stale[0].project === "pB" && info.changed?.length === 3 && info.global?.length === 1 && info.sync === false, JSON.stringify({ st: info.state?.state, stale: info.stale?.length, ch: info.changed?.length, dirty: info.state?.dirty, now: g(pb, "status", "--porcelain") }));
  check("server: another APAD's playbook = info data (pO + global), not stale (QH-02)", info.other?.length === 2 && info.other.some((o: any) => o.project === "pO" && o.target === pb2) && !info.stale?.some((x: any) => x.project === "pO"), JSON.stringify(info.other));
  const sy = await post("/api/playbook/sync", { cols: 100, rows: 30 });
  const sa = await argvOf(sy.j.session.id);
  if (!sa.argv.length) check("sync session: its command line was seen", false, sa.seen); // the checks below then fail on their own, by name
  const a0 = sa.argv[0] ?? "";
  const ai = sa.argv.indexOf("--allowedTools"), tools = userArgv(sa.argv).slice(ai + 1);
  const digest = a0.match(/Digest: (\S+)/)?.[1] ?? "";
  const runId = a0.match(/run ([0-9a-f]{8})/)?.[1] ?? "";
  const doneFile = a0.match(/create the file (\S+) \(Write tool\)/)?.[1] ?? "";
  const RP = (p: string) => (WINS ? "//" + p.replace(/^([A-Za-z]):/, (_m, d) => d.toLowerCase()).replace(/\\/g, "/") : "/" + p); // Claude Code rule paths
  const narrow = tools.every((t) => /^Read\(\/\//.test(t) || t === `Edit(${RP(pb)}/**)` || /^Bash\(git (status|diff|diff \*|log \*|add \*|commit \*|push|rebase @\{u\}|rebase --continue|rebase --abort|stash push \*|stash pop|checkout -- \*|restore \*)\)$/.test(t) || /^Bash\(python3? bin\/playbook-lint \*\)$/.test(t) || t === `Edit(${RP(doneFile)})`)
    && tools.includes(`Read(${RP(r6)}/**)`) && tools.includes(`Edit(${RP(pb)}/**)`) && tools.includes("Bash(python3 bin/playbook-lint *)") && !tools.some((t) => /Bash\(git \*\)|Edit\(\/\/\*\*\)|Bash\(\*\)/.test(t));
  check("sync session: opening with digest + mark command, prompt appended, only narrow tools, cwd = playbook", sy.status === 201 && existsSync(digest) && readFileSync(digest, "utf8").includes(join(pA, "agent", "LEARNINGS.md"))
    && appendCount(sa.argv) === 1 && appendText(sa.argv) === wantAppend(join(APAD_DIR, "prompts", "playbook-sync.md")) && narrow && sa.inFolder(pb), JSON.stringify(tools));
  // D60: the digest and the done file are in the run's own private folder in the OS temp folder — never in the
  // state folder, which the session's PERSONAL guard keeps out of reach; that guard is on the sync session too
  const runDir = require("node:path").dirname(digest), tmpReal = require("node:fs").realpathSync.native(require("node:os").tmpdir());
  check("sync-temp-folder: digest and done file in a private apad-sync-* folder of the OS temp folder (not the state folder); the session reads only that one; it carries the PERSONAL guard",
    /^apad-sync-/.test(require("node:path").basename(runDir)) && require("node:path").dirname(runDir) === tmpReal && require("node:path").dirname(doneFile) === runDir && !existsSync(join(st6, "playbook-sync"))
    && (WINS || (require("node:fs").statSync(runDir).mode & 0o777) === 0o700) && tools.includes(`Read(${RP(runDir)}/**)`) && guardOf(sa.argv).includes(`Read(${RP(APAD_DIR)}/PERSONAL/**)`), JSON.stringify({ runDir, doneFile, guard: guardOf(sa.argv).length }));
  // the sync prompt defers to the playbook's own CONTRIBUTING.md and its lint (no rules of the playbook restated in APAD)
  const syncPrompt = readFileSync(join(APAD_DIR, "prompts", "playbook-sync.md"), "utf8");
  check("sync prompt: follows the playbook's CONTRIBUTING.md and runs its strict lint before committing; restates no format (Why/Src, project names, dates)", /CONTRIBUTING\.md/.test(syncPrompt) && syncPrompt.includes("python3 bin/playbook-lint --strict --require-private-terms") && !/Src:|`Why:`|Conventional message|\d\d-\d\d`/.test(syncPrompt));
  check("sync session: single instance", (await post("/api/playbook/sync")).j.session?.id === sy.j.session.id);
  // playbook hooks path: the playbook APAD uses gets APAD's leak guard as its git hooks, so a lesson committed by any
  // session there is checked — a staged secret is refused; a hooks path of its own would be kept
  const G = (cwd: string, ...a: string[]) => testGit(["-C", cwd, ...a]);
  let hp = ""; await until(async () => !(!(hp = G(pb, "config", "--local", "--get", "core.hooksPath").out)));
  w(join(pb, "patterns-leak.md"), `- a lesson with sk-ant-oat01-${"Q".repeat(60)}\n`); G(pb, "add", "patterns-leak.md");
  const lc1 = Bun.spawnSync(["git", "-C", pb, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "lesson"], { stdout: "pipe", stderr: "pipe" });
  const kept = G(pb, "log", "-1", "--format=%s").out;
  G(pb, "reset", "-q", "--", "patterns-leak.md"); rmSync(join(pb, "patterns-leak.md"), { force: true });
  check("playbook-hooks: the playbook repository uses APAD's leak guard as its git hooks; a staged secret is refused", hp === join(APAD_DIR, "tools", "githooks").split(require("node:path").sep).join("/") && lc1.exitCode !== 0 && /leak-check: FAIL/.test(lc1.stdout.toString() + lc1.stderr.toString()) && kept !== "lesson",
    `${hp} ${lc1.exitCode} ${(lc1.stdout.toString() + lc1.stderr.toString()).slice(0, 200)} ${kept}`);
  writeFileSync(doneFile, "nothing new\n"); // what the session does at the end (Write tool, path rule)
  let after: any = {};
  await until(async () => !((after = await get("/api/playbook")).changed?.length !== 0));
  check("done file: markers recorded → no more changed projects", after.changed?.length === 0 && JSON.parse(readFileSync(join(st6, "playbook-sync.json"), "utf8")).lastRun > 0, doneFile);
  check("sync-temp-folder-removed: the run's temp folder (digest + done file) is gone once the run is recorded", !existsSync(runDir), runDir);
  const ps = await post("/api/playbook/session");
  check("playbook session: plain claude in the playbook folder", ps.status === 201 && (await argvOf(ps.j.session.id)).inFolder(pb));
  const ab = await post("/api/projects/brain", { path: pD, git: false });
  check("add brain: stamped without git when asked, refused twice", ab.status === 200 && existsSync(join(pD, "agent", "STATUS.md")) && existsSync(join(pD, "CLAUDE.md")) && !existsSync(join(pD, ".git"))
    && readFileSync(join(pD, "notes.txt"), "utf8") === "x\n" && (await post("/api/projects/brain", { path: pD })).status === 409, ab.j.error ?? "");
  // auto: kill the manual sync, make a change, switch to auto → APAD opens the sync session by itself, once
  await fetch(`${s.base}/api/sessions/${sy.j.session.id}/kill`, { method: "POST", headers: Hd });
  await Bun.sleep(20); w(join(pC, "agent", "LEARNINGS.md"), "# L\n- more\n");
  writeCfg("## Playbook\n- playbook_sync: auto\n- playbook_sync_min_hours: 12\n");
  let autoOpen: any[] = [];
  await until(async () => (autoOpen = ((await get("/api/sessions")).sessions as any[]).filter((x) => x.mode === "sync" && x.running)).length > 0);
  for (const x of autoOpen as any[]) if (x.pid) spawnedPids.add(x.pid);
  for (const x of autoOpen as any[]) await fetch(`${s.base}/api/sessions/${x.id}/kill`, { method: "POST", headers: Hd });
  w(join(pA, "agent", "LEARNINGS.md"), "# L\n- even more\n");
  await fetch(`${s.base}/api/playbook/rescan`, { method: "POST", headers: Hd });
  const again2 = ((await get("/api/sessions")).sessions as any[]).filter((x) => x.mode === "sync" && x.running);
  check("auto mode: opens the sync session itself when changed, then rate-limited", (autoOpen as any[]).length === 1 && again2.length === 0, `${(autoOpen as any[]).length}/${again2.length}`);
  // QC-02: ?fresh=1 really rescans (cache older than 1 s)
  await Bun.sleep(1100); w(join(pB, "agent", "LEARNINGS.md"), "# L\n- fresh\n");
  const fr = await get("/api/playbook?fresh=1");
  check("playbook ?fresh=1 picks up a new learning immediately (QC-02)", fr.changed?.some((c: any) => c.name === "pB"), JSON.stringify(fr.changed?.map((c: any) => c.name)));
  // QC-07: Add brain on a folder with its own CLAUDE.md — block shown, appended only on request, content kept
  const pH = join(r6, "pH"), pH2 = join(r6, "pH2");
  for (const d of [pH, pH2]) { mkdirSync(d, { recursive: true }); w(join(d, "CLAUDE.md"), "# Mine\nkeep me\n"); }
  const pv7 = (await post("/api/projects/brain/preview", { path: pH })).j;
  const a7 = (await post("/api/projects/brain", { path: pH, appendClaudeMd: true })).j, a8 = (await post("/api/projects/brain", { path: pH2 })).j;
  const t7 = readFileSync(join(pH, "CLAUDE.md"), "utf8");
  check("add brain with an existing CLAUDE.md: block previewed, appended only when asked, nothing rewritten (QC-07)", pv7.hasClaudeMd && /^Playbook \(defaults\): /m.test(pv7.block) && pv7.block.includes(pb)
    && t7.startsWith("# Mine\nkeep me\n") && t7.includes(pv7.block) && a7.appended === true && readFileSync(join(pH2, "CLAUDE.md"), "utf8") === "# Mine\nkeep me\n" && a8.appended === false
    && existsSync(join(pH, "agent", "STATUS.md")), JSON.stringify({ a7: a7.output, a8: a8.output }));
  // QH-02: the explicit opt-in switch — preview lists the file first, then a path-limited commit
  const adD = await post("/api/playbook/repoint", { dryRun: true, adopt: true });
  const untouched = readFileSync(join(pO, "CLAUDE.md"), "utf8").includes(pb2) && g(pO, "rev-list", "--count", "HEAD") === "1", adPrev = adD.j.files?.find((f: any) => f.project === "pO");
  const adR = await post("/api/playbook/repoint", { dryRun: false, adopt: true });
  check("switch to this folder's playbook (opt-in): preview first, nothing written; then switched + committed (QH-02)", adPrev?.status === "would-change" && untouched && adR.j.commits?.some((c: any) => c.project === "pO")
    && readFileSync(join(pO, "CLAUDE.md"), "utf8").includes(PB.preferredPath(pb)) && adD.j.global?.other?.length === 1 && (await PB.scanPointers(cfg)).find((p: any) => p.name === "pO")?.pointers[0].state === "ok", JSON.stringify([adPrev, adR.j.commits]));
  await stopServer(s);
  // QC-05 + QC-06: a path with spaces + non-ASCII in the stamp format, in an untracked (fresh) file
  const pU = join(r6, "pU"); mkdirSync(pU, { recursive: true }); g(pU, "init", "-q");
  const goneSp = join(base, "old dir ü", "agentic-pipeline-playbook");
  w(join(pU, "CLAUDE.md"), `Playbook (defaults): ${goneSp} — rules\nsee \`${goneSp}/patterns\`\n`);
  const spU = (await PB.scanPointers(cfg)).find((p: any) => p.name === "pU");
  const rU = await PB.repoint(cfg, false);
  const fU = rU.files.find((f: any) => f.project === "pU");
  check("pointers with spaces/non-ASCII (stamp + backticks) in an untracked file: found, edited in place (QC-05/06)", spU?.pointers.filter((x: any) => x.state === "stale").length === 2
    && fU?.status === "changed" && /untracked/.test(fU?.reason ?? "") && !readFileSync(join(pU, "CLAUDE.md"), "utf8").includes("old dir"), JSON.stringify(spU?.pointers.map((x: any) => x.text)));
  // QC-04: dry run predicts the no-identity skip; QC-16: bump without identity; QC-09: not a git repository
  const pI = join(r6, "pI"); mkdirSync(pI, { recursive: true }); w(join(pI, "CLAUDE.md"), `Playbook: ${gone}\n`);
  g(pI, "init", "-q"); g(pI, "add", "-A"); g(pI, "commit", "-qm", "i");
  // put back name by name: a plain copy in the place of process.env has no PATH on Windows (its key is Path there), and every phase beside this one shares it
  const saved = ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL", "GIT_CONFIG_GLOBAL"].map((k) => [k, process.env[k]] as const);
  for (const [k] of saved) delete process.env[k];
  process.env.GIT_CONFIG_GLOBAL = join(base, "empty.gitconfig");
  const dI = (await PB.repoint(cfg, true)).files.find((f: any) => f.project === "pI");
  w(join(subPb, "n2.md"), "n\n"); g(subPb, "add", "-A"); g(subPb, "commit", "-qm", "lesson: n2");
  Bun.spawnSync(["git", "-C", sup, "config", "--unset", "user.name"]);
  const bI = await PB.bump(subPb);
  for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  check("dry run predicts the no-git-identity skip (QC-04)", dI?.status === "skipped" && /no git name\/e-mail/.test(dI?.reason ?? ""), JSON.stringify(dI));
  check("playbook bump without identity: plain message, nothing staged (QC-16)", !bI.ok && /no git name\/e-mail/.test(bI.msg) && g(sup, "diff", "--cached", "--name-only") === "x.txt", `${bI.msg} [${g(sup, "diff", "--cached", "--name-only")}]`);
  const plain = join(base, "plainpb", "agentic-pipeline-playbook"); w(join(plain, "README.md"), "x\n");
  check("non-repo playbook = not a git repository (QC-09)", (await PB.playbookState(false, plain)).state === "no-git");
  delete process.env.APAD_PLAYBOOK_DIR;
}
// ================= QC-*: config, restart, origin, bind, umask and new-project checks =================
async function qc() {
  const fs = require("node:fs");
  const base = join(tmp, "qc"); mkdirSync(base, { recursive: true });
  const port = testPort;
  const startAt = async (cfgText: string, st: string, env: Record<string, string> = {}, extra: string[] = []) => {
    const f = join(base, `cfg-${Math.random().toString(36).slice(2)}.md`); writeFileSync(f, cfgText);
    return { s: await startServer(f, st, env, extra), f };
  };
  // QC-01: an invalid config written while running → restart refused, portal + session stay
  const p1 = port(), st1 = join(base, "st1");
  const { s: a, f: fa } = await startAt(`## Portal\n- port: ${p1}\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${script}\n`, st1, { APAD_CONFIG_POLL_MS: "100" });
  const HA = { authorization: `Bearer ${a.token}`, "content-type": "application/json" };
  const ss = (await (await fetch(`${a.base}/api/sessions`, { method: "POST", headers: HA, body: JSON.stringify({ path: proj }) })).json() as any).session;
  spawnedPids.add(ss.pid);
  writeFileSync(fa, `## Portal\n- port: ${p1}\n- bind: 0.0.0.0\n- access_token: short\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${script}\n`);
  await Bun.sleep(250);
  const rr = await fetch(`${a.base}/api/restart`, { method: "POST", headers: HA });
  const rj = await rr.json() as any;
  await Bun.sleep(300);
  const still = await fetch(`${a.base}/api/sessions`, { headers: HA }).then((r) => r.json()).catch(() => null) as any;
  check("restart with an invalid config: refused with the reason, portal + live session untouched (QC-01)", rr.status === 409 && /access_token is only 5/.test(rj.error) && alive(a.proc.pid)
    && still?.sessions?.find((x: any) => x.id === ss.id)?.state === "live" && alive(ss.pid), rj.error);
  // QD-01: a mode-only widening of the config file is put back to 600 by the periodic check
  fs.chmodSync(fa, 0o644); if (!WINS) await until(() => (fs.statSync(fa).mode & 0o777) === 0o600, 5000);
  if (!WINS) check("config chmod 644 without a content change → back to 600 (QD-01)", (fs.statSync(fa).mode & 0o777) === 0o600, (fs.statSync(fa).mode & 0o777).toString(8));
  // QC-17 on the same server: a foreign Origin on a state-changing route
  const fo = await fetch(`${a.base}/api/sessions/${ss.id}`, { method: "PATCH", headers: { ...HA, origin: "http://evil.example" }, body: JSON.stringify({ label: "x" }) });
  check("state-changing HTTP route refuses a foreign Origin (QC-17)", fo.status === 403);
  await stopServer(a);
  // QC-01 fallback: the new server fails to come up → the old one takes its address back
  const p2 = port(), st2 = join(base, "st2");
  const { s: b } = await startAt(`## Portal\n- port: ${p2}\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${script}\n`, st2, { APAD_TEST_FAIL_NEXT: "1" });
  const HB = { authorization: `Bearer ${b.token}`, "content-type": "application/json" };
  const r2 = await fetch(`${b.base}/api/restart`, { method: "POST", headers: HB });
  let back: any = null;
  for (let i = 0; i < 900 && !back?.restartFailed; i++) { await Bun.sleep(100); back = await fetch(`${b.base}/api/info`, { headers: HB }).then((r) => r.json()).catch(() => null); }
  check("restart whose new server ends at once: old server back on the old address without waiting for the guard, portal says so with the server's own reason (QC-01, D130)", r2.status === 200 && alive(b.proc.pid) && /^APAD could not restart\. It left this message:\ntest: forced start failure \(APAD_FAIL_START\)\nAPAD is running again/.test(back?.restartFailed ?? ""), JSON.stringify(back?.restartFailed));
  { // D130 the guard of a restart: a new server that never gets ready is ended, and the old one says that it was slow, not that it stopped
    const hold = join(base, "hold"), { s: g } = await startAt(`## Portal\n- port: ${port()}\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${script}\n`, join(base, "st2g"), { APAD_TEST_START_HOLD: hold, APAD_TEST_START_GUARD_MS: "1" });
    const HG = { authorization: `Bearer ${g.token}` }, log = () => readFileSync(join(base, "st2g", "server.log"), "utf8"), next = new OwnPids(); writeFileSync(hold, "");
    await fetch(`${g.base}/api/restart`, { method: "POST", headers: HG }); let said = "";
    await until(async () => { said = (await (await fetch(`${g.base}/api/info`, { headers: HG })).json() as any).restartFailed; return !!said; });
    const pid = Number(/the new server is process (\d+)/.exec(log())?.[1] ?? 0); next.add(pid); // still held: only the old server ends it
    const one = pid > 0 && await until(() => !next.running().length); rmSync(hold);
    check("restart whose new server is not ready at the guard: it is ended, the old server is back and says that it was not ready (D130)", one && /^APAD could not restart: it was still not ready after 2 minutes, so this attempt was stopped\. APAD is running again/.test(said), JSON.stringify({ pid, one, said }));
    await stopServer(g);
  }
  { // D130 what a person reads of a log: whatever is named or marked as a secret is hidden, a plain sentence about one is not
    const { maskShown, shownTail, startReason } = await import("./redact"), P = "PLANT", hidden = [`access_token: ${P}-kv`, `password=${P}-1`, `passwd: ${P}`, `sk-ant-oat01-${P}`, `Authorization: Bearer ${P}-b`, `-H 'Authorization: Basic ${P}='`, `Bearer ${P}-bearer`, `ANTHROPIC_API_KEY=${P}-env`, `GH_TOKEN=${P}`, `MY_KEY='${P} a'`,
      `{"token":"${P} json","why":"kept"}`, `{\\"secret\\":\\"${P} x\\",\\"why\\":\\"kept\\"}`, `{ accessToken: "${P}", x: 1 }`, `clientSecret => ${P}`, `x-api-key: ${P}`, `password: 'it\\'s ${P}'`, `--password ${P} kept`, `ghp_${P}`, `github_pat_${P}`,
      `http://127.0.0.1:1/?token=${P}&x=kept`, `https://host.example/login?code=${P}&state=${P}`, `%3Ftoken%3D${P}`, `https://u:${P}@host.example/kept`, `https://u:a/${P}@host.example/kept`, `https://${P}@host.example`, `u:${P}@host.example`, `the value ${P}-known alone`, `tokens: ${P}-many`, `passwords=${P}`, `api_keys: ${P}`, `auth_token=${P}`, `auth_tokens=${P}`];
    const plain = ["the token is missing", "Unexpected token '<', \"<html>\" is not valid JSON", "SyntaxError: Unexpected token: }", "token: not set", "tokens=12", "tokens: 1,234, then done", "access_token is only 5 characters long", "the password must have 8 characters", "the bearer token expired", "bearer of bad news", "open /a/token: permission denied",
      "cannot listen on 192.168.1.20: no such address on this computer", "git@github.com:org/repo.git", "http://127.0.0.1:7717/a@b", "monkey=5 keyboard: us", "key not found in settings", "Basic authentication is off", "checked out 9fceb02d0ae598e95dc970b74767f19372d61af8", "cannot open /home/someone/Projects/My App 2/server/private_key/main-file.ts", "C:\\Users\\someone\\APAD 2\\server.log", "at 12:30 me@host.example"];
    const show = (l: string) => startReason(`apad: FAIL — ${l}\n`, [`${P}-known`]), leaks = hidden.filter((l) => show(l).includes(P) || !show(l).includes("…") || (l.includes("kept") && !show(l).includes("kept"))), eaten = plain.filter((l) => show(l) !== l || maskShown(l) !== l);
    check("text of a log shown to a person: passwords, keys, tokens, sign-in links and known values are hidden in every form, a sentence about a token stays readable (D130)", !leaks.length && !eaten.length, JSON.stringify({ leaks: leaks.map((l) => [l, show(l)]), eaten: eaten.map((l) => [l, show(l)]) }));
    // the shorter key names, known token shapes, keys in a block, a value on the next line, a random run (each prefix is put together here: this file holds no such shape)
    const j = (...x: string[]) => x.join(""), run = "PLANTq7Rz2Kd9Wm4Xc6Vb8Nn1Lp3Ts5Yh", b64 = "UExBTlRzb21lOnBhc3N3b3Jk", B = j("-----BE", "GIN PRIVATE KEY-----"), E = j("-----E", "ND PRIVATE KEY-----"), body = "MIIEPLANTvQIBADANBgkqhkiG9w0BAQEFAASC/+x";
    const more = [`http://h.example/?pwd=${P}&x=kept`, `http://h.example/?pass=${P}`, `http://h.example/?key=${P}`, `pwd=${P}`, `pass: ${P}`, `key=${P}`, `key: ${P} kept`, `db_pass=${P}`, `{"pwd":"${P} x","why":"kept"}`, `{"key":"${P}"}`, `_auth=${P}`,
      `password:\n${P}\nkept`, `password:\n\n  "${P} a b" kept`, `"token":\n  "${P}"`, `secret: |\n  ${P}`, `password=\n${P}\nkept`, `DB_PASSWORD=\n\n  ${P} kept`, `Basic ${b64} kept`, j("ey", "JhbPLANT.ey", "JzdWIi.c2ln-PLANT kept"), j("AK", "IAPLANT0123456789A"), ...["xoxb-", "xoxp-", "xoxa-", "glpat-"].map((x) => j(x, "PLANT-12345678")), j("np", "m_PLANT01234567890123456789"),
      ...["o", "u", "s", "r", "p"].map((x) => j("gh", x, "_PLANT")), j("s", "k-PLANT-0123456789012345"), `the value ${run} kept`, `bad key: ${B} ${body}`, `x ${B}\n${body}\nPLANT==\n${E} kept`, `x ${B}\nProc-Type: 4,PLANT\n\n${body}\n${body}\nerror: kept`, `{"k":"${B}\\n${body}\\n${E}\\n","why":"kept"}`, `{\\"url\\":\\"u:${P}@host.example\\"}`,
      `${"word ".repeat(398)} ${run}`, `password=${"x".repeat(3000)}${P}`];
    const leaks2 = more.filter((l) => { const m = maskShown(l); return m.includes("PLANT") || m.includes(b64) || !m.includes("…") || (l.includes("kept") && !m.includes("kept")); });
    const known = maskShown(`${"word ".repeat(396)}the value ${P}-known-and-long`, [`${P}-known-and-long`]);
    check("text of a log shown to a person: short key names, known token shapes, a key's whole block, a value on the next line and a random run are hidden too, also at the cut of a long line (D130)", !leaks2.length && !known.includes(P), JSON.stringify([leaks2.map((l) => [l.slice(0, 200), maskShown(l).slice(-200)]), known.slice(-60)]));
    // no text makes it run long: every line is cut before a pattern sees it, so the length of what comes out shows it (no clock)
    const long = ["a.".repeat(100_000), ",a:".repeat(50_000), "password ".repeat(30_000), "://".repeat(60_000), "--a-".repeat(50_000), "token=…&".repeat(20_000), j("ey", "J").repeat(60_000), "cookie: not ".repeat(20_000), " ".repeat(200_000), "a@".repeat(90_000), "x:y@".repeat(50_000)], cut = long.map((l) => maskShown(l).length);
    check("text of a log shown to a person: a line of any length is cut to 2000 characters, marked, before anything looks at it (D130)", cut.every((n) => n > 0 && n <= 2001) && maskShown("a.".repeat(100_000)).endsWith("…"), cut.join());
    // one choice of the reason: a FAIL line, else a crash's error, else the last line; never what another process wrote there, never a hidden line alone
    const pick = [startReason("reading\nplain: the drive stopped answering\n"), startReason("plain: the drive stopped answering\napad: another line\n", [], ["apad: another line"]), startReason("one\nTypeError: broken\n    at x (y:1)\nafter\n"), startReason("apad: FAIL — no room\nlast\n"), startReason(`the key is bad\n${B}\n${body}\n`), startReason("")];
    check("the reason of a failed start: the server's own, else the crash's error, else its last line, without what the waiting server wrote (D130)", JSON.stringify(pick) === JSON.stringify(["plain: the drive stopped answering", "plain: the drive stopped answering", "TypeError: broken", "no room", "the key is bad", ""]), JSON.stringify(pick));
    check("Show log: the last lines, a key that begins above them hidden", shownTail(`${B}\n${`${body}\n`.repeat(20)}${E}\nlast`, 5) === "…\n…\n…\n…\nlast", shownTail(`${B}\n${`${body}\n`.repeat(20)}${E}\nlast`, 5));
    // … and in a Linux dialog it is text, never markup: what each tool is handed (sticktest runs both ends with stand-ins)
    const { dialogArgv } = await import("./os"), odd = "SyntaxError: <b>x</b> & C:\\new\nline 2", box = (tool: "kdialog" | "zenity") => dialogArgv(tool, "error", "T", odd).pop();
    check("a line of a log in a Linux dialog is shown as it is written, never read as markup or an escape (D130)", box("kdialog") === "<qt>SyntaxError: &lt;b&gt;x&lt;/b&gt; &amp; C:\\\\new<br>line 2</qt>" && box("zenity") === "--text=SyntaxError: &lt;b&gt;x&lt;/b&gt; &amp; C:\\\\new\nline 2", `${box("kdialog")} | ${box("zenity")}`);
  }
  { // D130 the one wait of every start, on a clock of its own
    const { awaitStart } = await import("./startwait");
    const go = async (upAt: number, endAt: number, step = 100) => { let t = 0, notes = 0, first = 0; const r = await awaitStart({ up: () => t >= upAt, runs: () => t < endAt, guard: 120_000, now: () => t, sleep: async () => { t += step; }, notice: () => { notes++; first ||= t; } }); return [r, t, notes, first].join(); };
    const got = [await go(3000, 1e9), await go(119_000, 1e9), await go(1e9, 500), await go(1e9, 1e9), await go(200_000, 1e9, 60_000)];
    check("waiting for a start: up as soon as it answers, however late before the guard; ended at once when its process is gone; the guard only for one that still runs; one note after 4 s; a computer that slept did not wait (D130)",
      JSON.stringify(got) === JSON.stringify(["up,3000,0,0", "up,119000,1,4000", "ended,500,0,0", "slow,120000,1,4000", "up,240000,0,0"]), JSON.stringify(got));
  }
  await stopServer(b);

  // QC-08: state copied from another folder → archived, fresh token, no adopted sessions
  const st3 = join(base, "st3"); mkdirSync(st3, { recursive: true });
  writeFileSync(join(st3, "install.json"), JSON.stringify({ path: "/somewhere/else/APAD", machine: "x" }));
  writeFileSync(join(st3, "token"), "copied-token-copied-token\n"); writeFileSync(join(st3, "sessions.json"), JSON.stringify({ version: 1, sessions: [] }));
  // QC-10 (config file mode) + QC-12 (localhost = 127.0.0.1)
  const { s: c, f: fc } = await startAt(`## Portal\n- port: 0\n- bind: localhost\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${script}\n`, st3);
  fs.chmodSync(fc, 0o644); // the server re-loads it on change; check-config fixes it too
  check("copied state from another folder: archived, fresh token (QC-08)", c.token !== "copied-token-copied-token" && fs.readdirSync(st3).some((n: string) => n.startsWith("foreign-"))
    && JSON.parse(readFileSync(join(st3, "install.json"), "utf8")).path === APAD_DIR);
  check("bind: localhost listens on 127.0.0.1 (QC-12)", c.host.startsWith("127.0.0.1:"), c.host);
  const HC = { authorization: `Bearer ${c.token}`, "content-type": "application/json" };
  // QC-10: sessions keep the user's umask
  const us = (await (await fetch(`${c.base}/api/sessions`, { method: "POST", headers: HC, body: JSON.stringify({ path: proj }) })).json() as any).session;
  spawnedPids.add(us.pid);
  const uv = new Viewer(`ws://${c.host}/ws/${us.id}?token=${encodeURIComponent(c.token)}`); await uv.ready(); await uv.wait("READY");
  uv.send("umask\r"); await uv.wait("UMASK:");
  const mine = (process.umask() & 0o777).toString(8).padStart(4, "0");
  if (!WINS) check("sessions run with the user's umask, not the server's (QC-10)", uv.text.includes(`UMASK:${mine}`), uv.text.match(/UMASK:\S+/)?.[0] ?? "");
  await uv.close();
  await stopServer(c);
  const cc = Bun.spawnSync([process.execPath, CLI, "check-config", "--config", fc], { stdout: "pipe" });
  check("config file kept at mode 600 when loaded (QC-10)", (WINS || (fs.statSync(fc).mode & 0o777) === 0o600) && cc.exitCode === 0);

  // QC-11: parser notes, unreadable file, --safe
  const fw = join(base, "notes.md");
  writeFileSync(fw, Buffer.concat([Buffer.from(`## Portal\n- prot: 7719\n- port 7719\n- port: 0 # my port\n## Projects\n- root: ${root}\n- bad: \xff\xfe\n`, "latin1")]));
  const cw = Bun.spawnSync([process.execPath, CLI, "check-config", "--config", fw], { stdout: "pipe" }).stdout.toString();
  check("check-config: unknown key (closest), missing colon, trailing comment, non-UTF-8 — warnings with lines (QC-11)",
    /line 2: unknown key "prot" — did you mean "port"/.test(cw) && /line 3: "- port 7719" has no colon/.test(cw) && /line 4: trailing comment removed/.test(cw) && /not UTF-8/.test(cw) && /check-config: OK/.test(cw), cw);
  const fu = join(base, "unreadable.md"); writeFileSync(fu, "## Portal\n"); fs.chmodSync(fu, 0o000);
  const cu = Bun.spawnSync([process.execPath, CLI, "check-config", "--config", fu], { stdout: "pipe", stderr: "pipe" });
  fs.chmodSync(fu, 0o600);
  if (!WINS) check("unreadable config: plain message, no stack (QC-11)", cu.exitCode === 1 && /cannot read unreadable\.md \(permission denied\)/.test(cu.stdout.toString()) && !/at /.test(cu.stderr.toString()), cu.stdout.toString());
  const fb = join(base, "broken.md"); writeFileSync(fb, `## Portal\n- port: nope\n## Projects\n- root: ${root}\n`);
  const bad = Bun.spawnSync([process.execPath, join(APAD_DIR, "server/main.ts"), "--config", fb, "--state", join(base, "stb")], { stdout: "pipe", stderr: "pipe" });
  const sm = await startServer(fb, join(base, "stb"), {}, ["--safe", "--port", "0"]); // the broken port falls back to the default, which may be in use here
  const si = await (await fetch(`${sm.base}/api/info`, { headers: { authorization: `Bearer ${sm.token}` } })).json() as any;
  check("invalid config: FAIL points to safe mode by double-click, never a command (QJ-12); --safe starts loopback with defaults + errors shown (QC-11)", bad.exitCode === 2 && /double-click APAD: .*safe mode/.test(bad.stderr.toString()) && !/\.\/apad|--safe/.test(bad.stderr.toString()) && sm.host.startsWith("127.0.0.1:")
    && si.safe === true && /line 2: port "nope"/.test(si.configErrors?.[0] ?? ""), JSON.stringify(si.configErrors));
  await stopServer(sm);

  { // D86: no projects folder listed for this computer (a fresh one; settings copied from the other system) and the default ~/Projects not there yet
    const home86 = join(base, "home86"); mkdirSync(home86, { recursive: true });
    const { s: f } = await startAt(`## Portal\n- port: 0\n## Projects\n- root: ${WINS ? "/home/someone/Projects" : "C:\\Users\\someone\\Projects"}\n## Claude\n- command: bash ${script}\n`, join(base, "st86"), { HOME: home86, USERPROFILE: home86 });
    const HF = { authorization: `Bearer ${f.token}`, "content-type": "application/json" };
    const r86 = await fetch(`${f.base}/api/projects`, { method: "POST", headers: HF, body: JSON.stringify({ name: "first-one", cols: 80, rows: 24 }) }), t86 = await r86.text();
    check("new project on a fresh computer: the default folder for new projects is made when first needed, never a bare \"internal\" (D86)", r86.status === 201 && existsSync(join(home86, "Projects", "first-one", "CLAUDE.md")) && !/"error":"internal"/.test(t86), `${r86.status} ${t86.slice(0, 300)}`);
    // D88: Open folder opens a listed project's folder in the file manager and nothing else
    const opened86 = join(base, "opened86.log");
    const { s: g } = await startAt(`## Portal\n- port: 0\n## Projects\n- root: ${join(home86, "Projects")}\n## Claude\n- command: bash ${script}\n`, join(base, "st88"), { HOME: home86, USERPROFILE: home86, APAD_OPENER_LOG: opened86 });
    const HG = { authorization: `Bearer ${g.token}`, "content-type": "application/json" };
    const op = (path: unknown) => fetch(`${g.base}/api/projects/open`, { method: "POST", headers: HG, body: JSON.stringify({ path }) });
    const o1 = await op(join(home86, "Projects", "first-one")), o2 = await op(home86), o3 = await op(42);
    const olog = existsSync(opened86) ? readFileSync(opened86, "utf8").trim().split("\n") : [];
    check("open folder: a listed project's folder is opened in the file manager; any other path is refused (D88)", o1.status === 200 && o2.status === 404 && o3.status === 404 && olog.length === 1 && /first-one$/.test(olog[0]), `${o1.status} ${o2.status} ${o3.status} ${olog}`);
    await stopServer(g);
    await stopServer(f);
  }
  // QC-14: trailing dot, root with trailing slash, failed stamp cleans up
  const failPb = join(base, "failpb", "agentic-pipeline-playbook"); mkdirSync(join(failPb, "bin"), { recursive: true });
  writeFileSync(join(failPb, "README.md"), "x\n"); writeFileSync(join(failPb, "bin", "new-project"), "echo boom >&2; exit 3\n");
  const { s: d } = await startAt(`## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${script}\n`, join(base, "st4"), { APAD_PLAYBOOK_DIR: failPb });
  const HD = { authorization: `Bearer ${d.token}`, "content-type": "application/json" };
  const np = (b: unknown) => fetch(`${d.base}/api/projects`, { method: "POST", headers: HD, body: JSON.stringify(b) });
  const dot = await np({ name: "trail." }), fail = await np({ name: "willfail", root: root + "/" });
  const fj = await fail.json() as any;
  check("new project: trailing dot refused; root with / accepted; failed stamp = clear 422, empty folder removed (QC-14)", dot.status === 400 && fail.status === 422
    && /templates missing/.test(fj.error) && /nothing was created/.test(fj.error) && !existsSync(join(root, "willfail")), `${dot.status} ${fail.status} ${fj.error}`);
  await stopServer(d);
}

// QD-02 + non-022 umask: own servers, runs in parallel with the other late phases
async function qd() {
  const base = join(tmp, "qd"); mkdirSync(base, { recursive: true });
  const port = testPort;
  // QD-02: safe mode keeps an individually valid port (never the bind/token)
  const pq = port(), fb2 = join(base, "broken2.md"); writeFileSync(fb2, `## Portal\n- port: ${pq}\n- bind: notanip\n- access_token: configured-token-123456\n## Projects\n- root: ${root}\n`);
  const sq = await startServer(fb2, join(base, "stq"), {}, ["--safe"]);
  const iq = await (await fetch(`${sq.base}/api/info`, { headers: { authorization: `Bearer ${sq.token}` } })).json() as any;
  check("safe mode keeps the config's valid port, loopback, generated token; notice has the address (QD-02)", sq.host === `127.0.0.1:${pq}` && sq.token !== "configured-token-123456" && iq.address === `127.0.0.1:${pq}`, `${sq.host} ${iq.address}`);
  await stopServer(sq);
  // non-022 umask: a server started under umask 027 gives sessions 027
  const { s: um } = await (async () => { const f = join(base, "um.md"); writeFileSync(f, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${script}\n`); return { s: await startServer(f, join(base, "stum"), {}, [], "027") }; })();
  const us2 = (await (await fetch(`${um.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${um.token}`, "content-type": "application/json" }, body: JSON.stringify({ path: proj }) })).json() as any).session;
  spawnedPids.add(us2.pid);
  const uv2 = new Viewer(`ws://${um.host}/ws/${us2.id}?token=${encodeURIComponent(um.token)}`); await uv2.ready(); await uv2.wait("READY");
  uv2.send("umask\r"); await uv2.wait("UMASK:");
  if (!WINS) check("server under umask 027 → session umask 027 (QC-10 variant)", uv2.text.includes("UMASK:0027"), uv2.text.match(/UMASK:\S+/)?.[0] ?? "");
  await uv2.close(); await stopServer(um);
}
// ================= R10: no terminal — text lint, tasks, health, git identity form, integration, update, stop =================
async function r10() {
  const fs = require("node:fs");
  const base = join(tmp, "r10"); mkdirSync(base, { recursive: true });
  const lint = await import(join(APAD_DIR, "tools", "text-lint.ts"));
  check("text lint: no user-facing shell instructions; a planted one is caught", lint.hits.length === 0 && lint.flags("then run `./apad start --safe`") && lint.flags("git config user.name x") && !lint.flags("double-click APAD"), lint.hits.slice(0, 3).join(" | "));
  // QJ-12: the server's printed lines reach the portal through its log, and no allow entry lets a terminal command through there
  check("text lint: a terminal command in a line the server prints or logs is caught (the QJ-12 sentence, a console line); the fixed sentence passes",
    lint.flagsServerLine(`if (cfg.errors.length) fail(cfg.errors.join("; "), " — fix the file, or run ./apad start --safe to open the portal with defaults");`) && lint.flagsServerLine(`  console.error("apad: run ./apad stop first");`)
    && !lint.flagsServerLine(`if (cfg.errors.length) fail(cfg.errors.join("; "), " — double-click APAD: with this settings file it opens the portal in safe mode");`) && !lint.flagsServerLine("  // run ./apad start (a comment)"));

  // integration with HOME/XDG redirected into scratch and a systemctl shim (never the real machine)
  const home = join(base, "home"), shims = join(base, "shims"), log = join(base, "systemctl.log");
  mkdirSync(join(home, "Desktop"), { recursive: true }); mkdirSync(shims, { recursive: true });
  writeFileSync(join(shims, "systemctl"), `#!/bin/sh\necho "$*" >> '${log}'\n[ "$2" = show-environment ] && exit \${SHIM_SYSTEMD:-0}\nexit 0\n`); fs.chmodSync(join(shims, "systemctl"), 0o755);
  writeFileSync(join(shims, "gio"), `#!/bin/sh\necho "gio $*" >> '${log}'\n`); fs.chmodSync(join(shims, "gio"), 0o755);
  writeFileSync(join(shims, "xdg-user-dir"), `#!/bin/sh\necho '${join(home, "Desktop")}'\n`); fs.chmodSync(join(shims, "xdg-user-dir"), 0o755);
  const st = join(base, "state");
  const integ = (args: string[], extra: Record<string, string> = {}) => {
    const r = Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "integration.ts"), ...args, "--state", st], { stdout: "pipe", stderr: "pipe",
      env: { PATH: `${shims}:/usr/bin:/bin`, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"), ...extra } });
    try { return JSON.parse(r.stdout.toString()); } catch { return { raw: r.stdout.toString() + r.stderr.toString() }; }
  };
  const id = require("node:crypto").createHash("sha1").update(APAD_DIR).digest("hex").slice(0, 8);
  if (WINS) { // Windows: Start-menu / desktop / Startup shortcuts in a redirected user profile
    const wh = join(base, "win home ü"), wenv: Record<string, string> = { USERPROFILE: wh, APPDATA: join(wh, "AppData", "Roaming"), LOCALAPPDATA: join(wh, "AppData", "Local"), APAD_TEST_DESKTOP: join(wh, "Desktop") };
    mkdirSync(wenv.APAD_TEST_DESKTOP, { recursive: true });
    const integW = (args: string[], e: Record<string, string> = {}) => { const r = Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "integration.ts"), ...args, "--state", st], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...wenv, ...e } }); try { return JSON.parse(r.stdout.toString()); } catch { return { raw: r.stdout.toString() + r.stderr.toString() }; } };
    const wid = require("node:crypto").createHash("sha1").update(APAD_DIR.toLowerCase()).digest("hex").slice(0, 8);
    const progs = join(wenv.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs"), menuL = join(progs, `APAD-${wid}.lnk`), deskL = join(wenv.APAD_TEST_DESKTOP, `APAD-${wid}.lnk`), startL = join(progs, "Startup", `APAD-${wid}.lnk`), ad = join(wenv.LOCALAPPDATA, "apad");
    const lnk = (p: string) => { const r = Bun.spawnSync(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:P); '' + $s.TargetPath + '|' + $s.Arguments + '|' + $s.Description"], { stdout: "pipe", env: { ...process.env, P: p } }); return r.stdout.toString().trim(); };
    const m1 = integW(["menu", "on"]);
    const ml = existsSync(menuL) ? lnk(menuL) : "", tokenBytes = existsSync(join(st, "token")) ? readFileSync(join(st, "token"), "utf8").trim() : "no-token-here";
    check("Windows: Start-menu + desktop shortcuts run APAD's entry helper (no folder path, no token), marked, recorded", m1.menu === true && existsSync(deskL) && /wscript\.exe\|.*entry\.vbs" [0-9a-f]{8} open\|.*X-APAD-Entry=/i.test(ml) && !ml.toLowerCase().includes(APAD_DIR.toLowerCase())
      && !readFileSync(menuL).includes(Buffer.from(tokenBytes, "utf16le")) && existsSync(join(ad, "entry.vbs")) && existsSync(join(ad, `${wid}.folder`)), JSON.stringify([m1, ml]));
    const a1 = integW(["autostart", "on"]);
    check("Windows: start with Windows = a Startup-folder shortcut for this user (start in the background)", a1.autostart === true && a1.autostartKind === "startup" && / start-d\|/.test(existsSync(startL) ? lnk(startL) : ""), JSON.stringify(a1));
    const off = [integW(["menu", "off"])];
    const keptW = existsSync(join(ad, `${wid}.folder`)) && existsSync(join(ad, `${wid}.files`)) && existsSync(startL) && off[0].broken === false && !readFileSync(join(ad, `${wid}.files`)).subarray(2).toString("utf16le").toLowerCase().includes(menuL.toLowerCase());
    off.push(integW(["autostart", "off"]));
    check("Windows: menu off keeps what the Startup shortcut still needs (QH-03); both off removes the shortcuts, entry.vbs and the empty apad folder (QH-04)", keptW && off.every((x) => x.menu === false || x.autostart === false) && !existsSync(menuL) && !existsSync(deskL) && !existsSync(startL) && !existsSync(ad), JSON.stringify([keptW, off]));
    // QE-03 on Windows: a crafted record never deletes foreign files; an unmarked shortcut with APAD's name stays
    const victim = join(base, "victim.txt"); writeFileSync(victim, "keep");
    Bun.spawnSync(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:P); $s.TargetPath = 'C:\\Windows\\notepad.exe'; $s.Description = 'not APAD'; $s.Save()"], { env: { ...process.env, P: menuL } });
    writeFileSync(join(st, "integration.json"), JSON.stringify({ apadDir: APAD_DIR, machine: (await import(join(APAD_DIR, "server", "os.ts"))).machineId(), menu: { files: [victim, menuL, "C:\\Windows\\win.ini"], at: "x" } }));
    const cr = integW(["menu", "off"]);
    check("Windows: crafted records never delete foreign files (victim, unmarked shortcut, C:\\Windows stay)", existsSync(victim) && existsSync(menuL) && existsSync("C:\\Windows\\win.ini") && (cr.report ?? []).length >= 2, JSON.stringify(cr));
    fs.rmSync(menuL, { force: true }); fs.rmSync(join(st, "integration.json"), { force: true });
    // a shortcut whose folder is gone: the helper asks, then removes only its own marked shortcuts (QE-08/QF-04)
    integW(["menu", "on"]);
    const fw = join(ad, `${wid}.folder`); writeFileSync(fw, "\ufeff" + join(base, "gone", "My APAD") + "\r\n", { encoding: "utf16le" });
    const gl = join(base, "gui-win.log");
    Bun.spawnSync(["wscript.exe", "//nologo", "//B", join(ad, "entry.vbs"), wid, "open"], { env: { ...process.env, ...wenv, APAD_GUI_LOG: gl, APAD_GUI_ANSWER: "yes" } });
    const glt = existsSync(gl) ? readFileSync(gl).subarray(2).toString("utf16le") : "";
    check("Windows: shortcut for a folder that is gone: asks with the folder's name (not a long path), then removes its shortcuts", /APAD folder "My APAD" that this shortcut belongs to/.test(glt) && !existsSync(menuL) && !existsSync(deskL) && !existsSync(fw), JSON.stringify([glt, existsSync(menuL)]));
    fs.rmSync(join(st, "integration.json"), { force: true });
  }
  else {
  const unit = join(home, ".config", "systemd", "user", `apad-${id}.service`), ad = join(home, ".local", "share", "apad");
  const sl = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
  const a1 = integ(["autostart", "on"]);
  check("start with this computer (systemd): unit runs APAD's entry helper (no folder path in ExecStart), enabled, recorded", a1.autostart === true && existsSync(unit)
    && readFileSync(unit, "utf8").includes(`ExecStart=/bin/sh "${join(ad, "entry.sh")}" ${id} start`) && readFileSync(join(ad, `${id}.folder`), "utf8").trim() === APAD_DIR
    && /--user enable apad-/.test(sl()) && JSON.parse(readFileSync(join(st, "integration.json"), "utf8")).autostart.files[0] === unit, JSON.stringify(a1));
  const a0 = integ(["autostart", "off"]);
  check("start with this computer off: unit disabled + removed", a0.autostart === false && !existsSync(unit) && /--user disable apad-/.test(sl()));
  const x1 = integ(["autostart", "on"], { SHIM_SYSTEMD: "1" });
  const xdg = join(home, ".config", "autostart", `apad-${id}.desktop`);
  check("start with this computer (no systemd user): XDG autostart entry via the helper", x1.autostart === true && x1.autostartKind === "xdg" && existsSync(xdg) && readFileSync(xdg, "utf8").includes(`entry.sh\\" ${id} start-d`) || (existsSync(xdg) && readFileSync(xdg, "utf8").includes(` ${id} start-d`)));
  integ(["autostart", "off"], { SHIM_SYSTEMD: "1" });
  const m1 = integ(["menu", "on"]);
  const app = join(home, ".local", "share", "applications", `apad-${id}.desktop`), desk = join(home, "Desktop", `apad-${id}.desktop`);
  check("app menu + desktop entries (open via helper), desktop one executable + trusted; off removes both", m1.menu === true && existsSync(app) && existsSync(desk) && readFileSync(app, "utf8").includes(` ${id} open`)
    && (fs.statSync(desk).mode & 0o111) !== 0 && /gio set .*metadata::trusted true/.test(sl()) && integ(["menu", "off"]).menu === false && !existsSync(app) && !existsSync(desk));
  // QH-03/04: each switch removes only what it alone owns; the shared helper goes with the last user of it
  integ(["menu", "on"]); integ(["autostart", "on"]);
  const aOff = integ(["autostart", "off"]);
  const keep = aOff.broken === false && aOff.menu === true && existsSync(join(ad, `${id}.folder`)) && existsSync(join(ad, `${id}.files`)) && existsSync(app) && !readFileSync(join(ad, `${id}.files`), "utf8").includes(unit);
  const otherId = "0123abcd"; writeFileSync(join(ad, `${otherId}.folder`), "/another/APAD\n");
  integ(["menu", "off"]);
  const sharedKept = existsSync(join(ad, "entry.sh")) && !existsSync(join(ad, `${id}.folder`)) && !existsSync(join(ad, `${id}.files`));
  fs.rmSync(join(ad, `${otherId}.folder`)); integ(["menu", "on"]); integ(["menu", "off"]);
  check("autostart off keeps the menu entry working (QH-03); both off leaves no helper/folder unless another APAD folder still uses it (QH-04)", keep && sharedKept && !existsSync(ad), JSON.stringify([aOff, keep, sharedKept, existsSync(ad)]));
  // QE-03: a crafted record must never delete a file APAD did not write
  const victim = join(home, "victim.txt"); writeFileSync(victim, "keep me\n");
  const fakeOwn = join(home, ".local", "share", "applications", `apad-${id}.desktop`); writeFileSync(fakeOwn, "[Desktop Entry]\nName=not ours (no marker)\n");
  const machine = (await import(join(APAD_DIR, "server", "os.ts"))).machineId();
  writeFileSync(join(st, "integration.json"), JSON.stringify({ apadDir: APAD_DIR, machine, menu: { files: [victim, fakeOwn, "/etc/hostname"], at: "x" }, autostart: { kind: "systemd", unit: "evil.service", files: [victim], at: "x" } }));
  const crafted = integ(["menu", "off"]);
  writeFileSync(join(st, "integration.json"), JSON.stringify({ apadDir: APAD_DIR, machine: "another-machine", menu: { files: [victim], at: "x" } }));
  const other = integ(["status"]); const rp0 = integ(["repair"]);
  check("crafted integration records never delete foreign files (QE-03): victim.txt, unmarked entry and /etc stay; other machine's record ignored + reported",
    existsSync(victim) && existsSync(fakeOwn) && existsSync("/etc/hostname") && !/disable evil/.test(sl()) && (crafted.report ?? []).length >= 2 && /another computer/.test(other.ignored ?? "") && existsSync(victim), JSON.stringify({ r: crafted.report, o: other.ignored }));
  fs.rmSync(fakeOwn, { force: true }); fs.rmSync(join(st, "integration.json"), { force: true }); void rp0;
  // QE-11: generated entries stay valid for any folder name (helper indirection + escaping); validators when present
  const DI = await import(join(APAD_DIR, "server", "integration.ts"));
  const weird = `/tmp/a b %c $d "e" \`f\` \\g`;
  const dv = Bun.which("desktop-file-validate");
  let deskOk = true;
  if (dv) { const f = join(base, "weird.desktop"); writeFileSync(f, `[Desktop Entry]\nType=Application\nName=x\nExec=/bin/sh ${DI.desktopArg(weird + "/entry.sh")} 1 open\n`); deskOk = Bun.spawnSync([dv, f]).exitCode === 0; }
  check("escaping for weird folder names: desktop arg validates, systemd arg escapes % and $", deskOk && DI.systemdArg('/x %b $HOME "q"') === '"/x %%b $$HOME \\"q\\""', DI.systemdArg('/x %b $HOME "q"'));
  // moved folder (QE-08 via the archived record): old entries detected, repair removes them (they carry the old id's marker)
  const oldId = require("node:crypto").createHash("sha1").update("/old/APAD").digest("hex").slice(0, 8);
  const oldFile = join(home, ".local", "share", "applications", `apad-${oldId}.desktop`); writeFileSync(oldFile, `[Desktop Entry]\nExec=x\nX-APAD-Entry=${oldId}\n`);
  mkdirSync(join(st, "foreign-1"), { recursive: true });
  writeFileSync(join(st, "foreign-1", "integration.json"), JSON.stringify({ apadDir: "/old/APAD", machine, menu: { files: [oldFile], at: "x" } }));
  const mv = integ(["status"]);
  const rp = integ(["repair"]);
  check("moved folder: old entries detected, repair removes them and installs for this folder", mv.moved?.from === "/old/APAD" && mv.moved.menu === true && !existsSync(oldFile) && rp.menu === true && existsSync(app) && rp.moved === null, JSON.stringify(mv.moved));
  integ(["menu", "off"]);
  // the entry helper: folder gone → offers removal (kdialog shim answers yes) and removes only its own entries
  integ(["menu", "on"]);
  writeFileSync(join(ad, `${id}.folder`), "/no/such/apad/folder\n");
  writeFileSync(join(shims, "kdialog"), `#!/bin/sh\necho "kdialog $*" >> '${log}'\nexit 0\n`); fs.chmodSync(join(shims, "kdialog"), 0o755);
  Bun.spawnSync(["/bin/sh", join(ad, "entry.sh"), id, "open"], { env: { PATH: `${shims}:/usr/bin:/bin`, HOME: home, DISPLAY: ":99" } });
  check("entry for a folder that is gone: asks (graphically), then removes its own entries (QE-08)", /kdialog .*--yesno .*APAD folder "[^"/]+" that this entry belongs to is no longer where it was/.test(sl()) && !existsSync(app) && !existsSync(desk) && existsSync(victim), sl());
  fs.rmSync(join(st, "integration.json"), { force: true });
  }

  // update (QE-04): incoming listed; local edits explained (+ --stash sets them aside); playbook lessons left alone, never detached
  const up = join(base, "upstream"), inst = join(base, "inst"), plain = join(base, "plain"), pbUp = join(base, "pbup");
  const G = (cwd: string, ...a: string[]) => testGit(["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "protocol.file.allow=always", ...a]);
  mkdirSync(pbUp, { recursive: true }); writeFileSync(join(pbUp, "p.md"), "1\n"); G(pbUp, "init", "-q", "-b", "master"); G(pbUp, "add", "-A"); G(pbUp, "commit", "-qm", "pb one");
  mkdirSync(join(up, "tools"), { recursive: true }); fs.copyFileSync(join(APAD_DIR, "tools", "update.ts"), join(up, "tools", "update.ts")); writeFileSync(join(up, "f.txt"), "1\n");
  G(up, "init", "-q", "-b", "main"); const subAdd = G(up, "submodule", "add", "-q", pbUp, "agentic-pipeline-playbook"); G(up, "add", "-A"); G(up, "commit", "-qm", "one");
  const cloned = Bun.spawnSync(["git", "-c", "protocol.file.allow=always", "-c", "core.autocrlf=false", "clone", "-q", "--recurse-submodules", up, inst], { stdout: "pipe", stderr: "pipe" });
  const setupErr = ` | submodule add (exit ${subAdd.code}): ${subAdd.err} | clone (exit ${cloned.exitCode}): ${cloned.stderr.toString().trim().slice(0, 300)} | playbook in clone: ${existsSync(join(inst, "agentic-pipeline-playbook", "p.md"))}`;
  Bun.spawnSync(["git", "-C", inst, "config", "core.autocrlf", "false"]); // Git for Windows' system default (true) would turn "2\n" into "2\r\n"
  Bun.spawnSync(["git", "-C", join(inst, "agentic-pipeline-playbook"), "checkout", "-q", "master"]);
  writeFileSync(join(up, "f.txt"), "2\n"); G(up, "commit", "-qam", "two: new feature");
  writeFileSync(join(inst, "agentic-pipeline-playbook", "lesson.md"), "a local lesson\n"); // uncommitted playbook lesson: must not block or be touched
  const U = (dir: string, ...a: string[]) => { const r = Bun.spawnSync([process.execPath, join(dir, "tools", "update.ts"), ...a], { stdout: "pipe", stderr: "pipe" }); return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }; };
  const c1 = U(inst, "--check");
  writeFileSync(join(inst, "f.txt"), "local\n");
  const c2 = U(inst);
  const c3 = U(inst, "--stash");
  const stash = G(inst, "stash", "list").out;
  const pbBranch = G(join(inst, "agentic-pipeline-playbook"), "symbolic-ref", "--short", "-q", "HEAD").out;
  mkdirSync(join(plain, "tools"), { recursive: true }); fs.copyFileSync(join(APAD_DIR, "tools", "update.ts"), join(plain, "tools", "update.ts"));
  const c4 = U(plain);
  // a failed run names each part that failed and what every run said (the one detail used to be c3's tail only)
  const fTxt = readFileSync(join(inst, "f.txt"), "utf8");
  const upParts: [string, boolean][] = [["c1 incoming", /two: new feature/.test(c1.out) && /STATE: incoming/.test(c1.out)], ["c2 local changes explained", /STATE: local-changes/.test(c2.out) && c2.code === 1 && /Keep my changes aside and update/.test(c2.out)],
    ["c3 set aside", c3.code === 0 && /set aside as "APAD update/.test(c3.out) && /APAD update/.test(stash)], ["f.txt updated", fTxt === "2\n"], ["lesson kept", existsSync(join(inst, "agentic-pipeline-playbook", "lesson.md"))],
    ["playbook on master", pbBranch === "master"], ["c3 playbook left", /left exactly as it is/.test(c3.out)], ["c4 plain copy", /plain copy/.test(c4.out)], ["no raw git", !/hint:|fatal:/.test(c1.out + c2.out + c3.out)]];
  const upBad = upParts.filter(([, ok]) => !ok).map(([n]) => n), q = (o: { code: number | null; out: string; err: string }) => `(exit ${o.code}) ${JSON.stringify(o.out.slice(-300))}${o.err.trim() ? ` stderr ${JSON.stringify(o.err.slice(-200))}` : ""}`;
  check("update: incoming listed; own edits explained then set aside by name (recoverable); playbook lesson untouched + not detached; plain copy explained; no raw git hints", upBad.length === 0,
    `failed: ${upBad.join(", ") || "none"} | c1 ${q(c1)} | c2 ${q(c2)} | c3 ${q(c3)} | c4 ${q(c4)} | f.txt=${JSON.stringify(fTxt)} | stash=${JSON.stringify(stash)} | branch=${pbBranch}` + setupErr);

  // server: tasks, health with fixes, git identity form, integration via API (redirected HOME), stop
  const pbr = join(base, "pb", "agentic-pipeline-playbook"); mkdirSync(join(pbr, "bin"), { recursive: true }); writeFileSync(join(pbr, "README.md"), "x\n");
  writeFileSync(join(pbr, "bin", "new-project"), readFileSync(join(PB_SRC, "bin", "new-project"))); require("node:fs").cpSync(join(PB_SRC, "templates"), join(pbr, "templates"), { recursive: true });
  G(pbr, "init", "-q");
  const cf = join(base, "cfg.md"); writeFileSync(cf, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: ${join(base, "no-claude-here")}\n`);
  const s = await startServer(cf, join(base, "srvstate"), { APAD_PLAYBOOK_DIR: pbr, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"), PATH: `${shims}${WINS ? ";" : ":"}${process.env.PATH}`, GIT_CONFIG_GLOBAL: join(base, "empty.gitconfig") });
  const H = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
  const get = async (p: string) => (await fetch(`${s.base}${p}`, { headers: H })).json() as any;
  const post = async (p: string, b: unknown = {}) => { const r = await fetch(`${s.base}${p}`, { method: "POST", headers: H, body: JSON.stringify(b) }); const j = await r.json() as any; if (j.session?.pid) spawnedPids.add(j.session.pid); return { status: r.status, j }; };
  // an answer that takes longer than Bun's own 10 s: here the server waits for the second half of a request. Runs beside the checks below
  const slowLog: string[] = [], slowT = performance.now(), slowAt = (what: string) => slowLog.push(`${what} ${Math.round(performance.now() - slowT)} ms (stalled ${Math.round(stalledMs())}, server ${s.proc.exitCode ?? "up"})`);
  const slow = new Promise<string>((done) => {
    const u = new URL(s.base), b = "{}", c = require("node:net").connect(Number(u.port), u.hostname, () => {
      c.write(`POST /api/git-identity HTTP/1.1\r\nHost: ${u.host}\r\nAuthorization: Bearer ${s.token}\r\nContent-Type: application/json\r\nContent-Length: ${b.length}\r\nConnection: close\r\n\r\n${b[0]}`);
      slowAt("first half sent"); setTimeout(() => { c.write(b[1]); slowAt("second half sent"); }, 14000); });
    let got = ""; c.on("data", (d: Buffer) => { slowAt("answer"); got += d; }); c.on("error", (e: Error) => { slowAt("error"); got += String(e); }); c.on("close", () => { slowAt("closed"); done(got); });
  });
  const tl = (await get("/api/tasks")).tasks as any[];
  check("tasks: fixed registry, exact command line shown (official Claude installer)", tl.find((t) => t.id === "install-claude")?.line === (WINS ? `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; irm https://claude.ai/install.ps1 | iex"` : "bash -c 'set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash'") && tl.some((t) => t.id === "update") && tl.some((t) => t.id === "runtime-keep") && tl.some((t) => t.id === "remove-old-claude") && !tl.some((t) => /vendor-runtime|prepare-other|sticktest/.test(t.id)));
  const h = await get("/api/health");
  const fixOf = (n: string) => h.results?.find((x: any) => x.name === n)?.fix;
  check("health: doctor results as data, failing lines carry their fix (task / form)", fixOf("claude") === "task:install-claude" && h.results.find((x: any) => x.name === "git id")?.fix === "form:git-identity:playbook"
    && h.results.every((x: any) => !lint.flags(x.detail)), JSON.stringify(h.results?.map((x: any) => [x.name, x.ok, x.fix])));
  { // D115: a health check past its time limit says so on every system (Windows reports a killed program as exit 1)
    const sT = await startServer(cf, join(base, "srvstate-hl"), { APAD_TEST_HEALTH_LIMIT_MS: "1" });
    const r = await fetch(`${sT.base}/api/health`, { headers: { authorization: `Bearer ${sT.token}` } }), j = await r.json() as any;
    await stopServer(sT);
    check("health past its time limit: 500 naming the limit, not \"could not run\" (D115)", r.status === 500 && /did not finish within 20 seconds/.test(j.error ?? ""), JSON.stringify([r.status, j]));
  }
  const bad = await post("/api/git-identity", { scope: "playbook", name: "A", email: "nope" }), badScope = await post("/api/git-identity", { scope: "/etc", name: "A", email: "a@b.c" });
  const ok = await post("/api/git-identity", { scope: "playbook", name: "Ada Lovelace", email: "ada@example.invalid" });
  const protoScope = await post("/api/git-identity", { scope: "toString", name: "A", email: "a@b.c" }), dash = await post("/api/git-identity", { scope: "playbook", name: "--file=x", email: "a@b.c" }),
    dashMail = await post("/api/git-identity", { scope: "playbook", name: "A", email: "--file=/x@y.z" });
  check("git identity form: an inherited key is no scope; a value starting with - is refused (git would read an option)", protoScope.status === 400 && dash.status === 400 && dashMail.status === 400 && /cannot start with -/.test(dash.j?.error ?? ""), `${protoScope.status} ${dash.status} ${dashMail.status}`);
  check("git identity form: validated, scope-limited, written to the playbook repo only", bad.status === 400 && badScope.status === 400 && ok.status === 200
    && G(pbr, "config", "--local", "user.name").out === "Ada Lovelace" && !existsSync(join(home, ".gitconfig")));
  const t1 = await post("/api/tasks/doctor", { cols: 100, rows: 30 }), t404 = await post("/api/tasks/rm-rf");
  const tv = new Viewer(`ws://${s.host}/ws/${t1.j.session.id}?token=${encodeURIComponent(s.token)}`); await tv.ready();
  // the task's end, not a time: the doctor prints its verdict line last (each program it runs has its own 6 s limit;
  // 120 s only stops a hung run from holding up the selftest)
  const ran = await until(() => tv.msgs.some((m) => m.type === "exit"), 120000) && tv.text.includes("doctor:"); await tv.close();
  // task-cwd-in-personal: tasks run in the work folder beside the state folder (PERSONAL/work), never the program part
  check("task-cwd-in-personal: a portal task runs in the work folder (PERSONAL/work)", t1.j.session.path === join(base, "work") && existsSync(join(base, "work", "apad")), `${t1.j.session.path}`);
  // config-cli-refuses-config-for-helper: the helper's `./apad config … --config <file>` is refused; elsewhere it works
  const ccf = join(tmp, "cc-helper.md"); writeFileSync(ccf, "## Portal\n- port: 0\n");
  const cc = (e: Record<string, string>) => Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "config-cli.ts"), "show", "--config", ccf], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...e } });
  const ch = cc({ APAD_SESSION_KIND: "helper" }), cn = cc({ APAD_SESSION_KIND: "" });
  check("config-cli-refuses-config-for-helper: `config … --config` refused in the Settings helper's session, works elsewhere", ch.exitCode === 1 && /refused/.test(ch.stdout.toString()) && cn.exitCode === 0 && /port: 0/.test(cn.stdout.toString()), ch.stdout.toString() + cn.stdout.toString());
  check("task session: visible PTY of kind task running the fixed command; unknown task 404", t1.status === 201 && t1.j.session.mode === "task" && t1.j.session.name === "Check APAD (full report)" && ran && t404.status === 404, tv.text);
  if (!WINS) {
  const ia = await post("/api/integration", { feature: "menu", on: true });
  check("integration via the portal writes only into the (redirected) home", ia.status === 200 && ia.j.menu === true && existsSync(join(home, ".local", "share", "applications", `apad-${id}.desktop`)));
  await post("/api/integration", { feature: "menu", on: false });
  }
  const late = await slow;
  check("a portal request that is silent for longer than 10 s still gets its answer (Bun closes such a connection by itself)", /^HTTP\/1\.1 400 .*scope must be playbook/s.test(late), `${late.slice(0, 200)} | ${slowLog.join(", ")}`);
  const sp = await post("/api/stop");
  const gone = await Promise.race([s.proc.exited.then(() => true), Bun.sleep(HANG_MS).then(() => false)]);
  check("stop from the portal: server exits", sp.status === 200 && gone);
}
// ================= R11: path safety per OS (security) =================
async function paths() {
  { // a Git Bash program on Windows loses the first key typed after a resize unless a spare event goes first (server/os.ts)
    const { Session } = await import(join(APAD_DIR, "server", "sessions.ts")), { MSYS_SPARE_KEY: K, ESC_KEY: E, ResizeSpare, runsMsys, consoleTakesKeyEvents } = await import(join(APAD_DIR, "server", "os.ts"));
    const run = (on: boolean) => {
      const did: string[] = [], s = new Session({ id: "spare", state: "live" }, {}, 100, 30), v: any = { data: {}, send() {}, getBufferedAmount: () => 0 };
      s.proc = { terminal: { write: (d: any) => did.push(Buffer.from(d).toString()), resize: (c: number, r: number) => did.push(`${c}x${r}`) } };
      s.spare = new ResizeSpare(on);
      s.input(v, "a"); s.resize(v, 90, 30); s.input(v, new TextEncoder().encode("é\x1b[A")); s.input(v, "c");
      return JSON.stringify(did);
    };
    const plain = JSON.stringify(["a", "90x30", "é\x1b[A", "c"]);
    check("resize: a Git Bash program gets a spare key event after it and in front of the next input only; any other program gets none",
      run(true) === JSON.stringify(["a", "90x30", K, K + "é\x1b[A", "c"]) && run(false) === plain, `${run(true)} ${run(false)}`);
    // Windows 11 24H2 keeps an ESC that ends the input for the start of a sequence once it has seen a key event, and drops it
    const typed = (on: boolean, resized: boolean, xs: string[]) => { const p = new ResizeSpare(on); if (resized) { p.resized(); p.typed("a"); } return xs.map((x) => Buffer.from(p.typed(new TextEncoder().encode(x))).toString()); };
    const lone = ["\x1b", "ab\x1b", "\x1b[", "\x1bO", "\x1b#"], whole = ["\x1b[A", "\x1bOA", "\x1b\r", "\x1bx", "\x1b[Z", "é[", "\x1b[200~a\x1b[201~", "[", ""];
    check("resize: from the first spare key event on, an Esc that ends the input is sent as the Esc key itself; whole sequences, a session without a resize and any other program stay byte for byte",
      JSON.stringify(typed(true, true, lone)) === JSON.stringify(lone.map((x) => x.replace("\x1b", E))) && JSON.stringify(typed(true, true, whole)) === JSON.stringify(whole)
      && JSON.stringify(typed(true, false, [...lone, ...whole])) === JSON.stringify([...lone, ...whole]) && JSON.stringify(typed(false, true, [...lone, ...whole])) === JSON.stringify([...lone, ...whole]), JSON.stringify(typed(true, true, [...lone, ...whole])));
    check("resize: Git Bash is recognised by its runtime file, APAD's own Bun is not; only a console known to take such events (not Windows 10) gets one", consoleTakesKeyEvents(20348) && consoleTakesKeyEvents(26100) && !consoleTakesKeyEvents(19045) && consoleTakesKeyEvents() === (WINS && Number(require("node:os").release().split(".")[2]) >= 20348) && runsMsys([process.execPath]) === false && runsMsys(["bash"]) === (WINS && !/system32|windowsapps/i.test(Bun.which("bash") ?? "")), `bash: ${Bun.which("bash")} ${runsMsys(["bash"])}`);
  }
  const fs = require("node:fs");
  const PS = await import(join(APAD_DIR, "server", "paths.ts"));
  const { Projects } = await import(join(APAD_DIR, "server", "projects.ts"));
  // string rules (both systems: a name made here must work on the other)
  const winBad = ["\\\\.\\PhysicalDrive0", "\\\\?\\GLOBALROOT\\x", "C:\\p\\proj:secret", "C:\\p\\proj::$DATA", "C:\\p\\NUL", "C:\\p\\con.txt", "C:\\p\\COM1\\x", "C:\\p\\lpt9.log", "C:\\p\\a\0b"];
  const winOk = ["C:\\p\\proj", "C:/p/proj", "\\\\server\\share\\proj", "\\\\?\\C:\\p\\proj", "\\\\?\\UNC\\server\\share\\proj", "D:\\Tëst 日本\\console"];
  check("Windows path rules: device paths, data streams (name:stream), reserved names refused; drive, UNC, \\\\?\\ and / accepted",
    winBad.every((p) => PS.badPathReason(p, "win")) && winOk.every((p) => !PS.badPathReason(p, "win")), JSON.stringify([winBad.filter((p) => !PS.badPathReason(p, "win")), winOk.filter((p) => PS.badPathReason(p, "win"))]));
  const names = ["nul", "Con", "aux.md", "COM3", "lpt1.txt", "x.", "x ", "a:b", "a|b"];
  check("new folder names: Windows-reserved / dropped / forbidden characters refused on both systems", names.every((n) => PS.nameProblem(n)) && !PS.nameProblem("console") && !PS.nameProblem("my-proj.v2"), names.filter((n) => !PS.nameProblem(n)).join(","));
  // the stamp in TypeScript gives byte-identical results to the playbook's own bin/new-project (R11)
  const PBm = await import(join(APAD_DIR, "server", "playbook.ts"));
  const listAll = (d: string): string[] => (fs.readdirSync(d, { recursive: true }) as string[]).map(String).sort();
  const dTs = join(tmp, "stamp ts ü", "p"); const st1 = PBm.stamp(PB_SRC, dTs, false);
  if (!WINS && Bun.which("bash")) {
    const dSh = join(tmp, "stamp sh ü", "p"); Bun.spawnSync(["bash", join(PB_SRC, "bin", "new-project"), dSh, "--no-git"], { stdout: "ignore", stderr: "ignore" });
    const a = listAll(dTs), b = listAll(dSh);
    const same = JSON.stringify(a) === JSON.stringify(b) && a.every((f) => fs.statSync(join(dTs, f)).isDirectory() || readFileSync(join(dTs, f)).equals(readFileSync(join(dSh, f))));
    const again = PBm.stamp(PB_SRC, dTs, false);
    check("stamp in TypeScript = the playbook's bin/new-project, byte for byte; never overwrites", st1.ok && same && /^skip /m.test(again.out) && !/^new /m.test(again.out), JSON.stringify([a.length, b.length, a.filter((x) => !b.includes(x))]));
  } else check("stamp in TypeScript (no bash): brain + CLAUDE.md written, {{PLAYBOOK}}/{{TODAY}} filled", st1.ok && existsSync(join(dTs, "CLAUDE.md")) && existsSync(join(dTs, "agent", "STATUS.md")) && !readFileSync(join(dTs, "CLAUDE.md"), "utf8").includes("{{"), st1.out);
  // one config for both systems: each system uses its own paths, the other system's are skipped silently
  const { loadConfig: LC } = await import(join(APAD_DIR, "server", "config.ts"));
  const hereRoot = join(tmp, "roots", "rootA"), cfgBoth = join(tmp, "both-os.md");
  writeFileSync(cfgBoth, `## Projects\n- root: ${hereRoot}\n- root: ${WINS ? "/home/someone/Projects" : "D:\\Projects"}\n- new_projects_root: ${WINS ? "/home/someone/Projects" : "D:\\Projects"}\n## Claude\n- config_dir: ${WINS ? "/home/someone/.claude" : "C:\\Users\\someone\\.claude"}\n`);
  const cb = LC(cfgBoth);
  check("one config for both systems: the other system's paths are skipped without warnings", cb.errors.length === 0 && cb.roots.length === 1 && cb.configDir === "" && !cb.warnings.some((w: string) => /someone|Projects/.test(w)), JSON.stringify([cb.roots, cb.warnings, cb.configDir]));
  // drives that cannot keep secrets are named in Health (FAT/exFAT; on both systems)
  const qcfg = join(tmp, "doctor-quick.md"); writeFileSync(qcfg, `## Claude\n- command: ${join(tmp, "no-claude-here")}\n`); // probe answers at once
  const dj = (e: Record<string, string>) => { try { return JSON.parse(Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "doctor.ts"), "doctor", "--json", "--config", qcfg], { stdout: "pipe", env: { ...process.env, ...e } }).stdout.toString()).results.find((x: any) => x.name === "secrets"); } catch { return null; } };
  const fat = dj({ APAD_TEST_FSTYPE: "exfat" }), here = dj({});
  check("health: a FAT/exFAT drive is reported as unable to keep the sign-in link private; this drive's protection checked", fat?.ok === "warn" && /cannot keep files private/.test(fat.detail) && !!here, JSON.stringify([fat, here]));
  // D60: the state check never creates state/, and it really writes (fs.access ignores Windows ACLs): a folder
  // without state/ that cannot be written into (Linux a-w; Windows a deny ACL) is reported; nothing is left behind
  {
    const rd = join(tmp, "ro-doctor", "APAD ü"); mkdirSync(rd, { recursive: true }); require("node:fs").cpSync(join(APAD_DIR, "server"), join(rd, "server"), { recursive: true });
    const sd = async () => { try { return JSON.parse(await new Response(Bun.spawn([process.execPath, join(rd, "server", "doctor.ts"), "doctor", "--json", "--config", qcfg], { stdout: "pipe", stderr: "ignore", env: process.env }).stdout).text()).results.find((x: any) => x.name === "state"); } catch { return null; } }; // async: this phase runs beside others
    const sid = WINS ? (Bun.spawnSync(["whoami.exe", "/user", "/fo", "csv", "/nh"], { stdout: "pipe" }).stdout.toString().match(/"(S-1-[0-9-]+)"/) ?? [])[1] : "";
    const lock = (on: boolean) => WINS ? Bun.spawnSync(["icacls.exe", rd, ...(on ? ["/deny", `*${sid}:(WD,AD)`] : ["/remove:d", `*${sid}`]), "/q"], { stdout: "pipe", stderr: "pipe" }).exitCode === 0 : (require("node:fs").chmodSync(rd, on ? 0o555 : 0o755), true);
    const open = await sd(), locked = lock(true), shut = await sd();
    let accessSays = "writable"; try { require("node:fs").accessSync(rd, require("node:fs").constants.W_OK); } catch { accessSays = "not writable"; } // the old check's answer (Windows: ACLs ignored)
    lock(false);
    const left = require("node:fs").readdirSync(rd);
    check("health: state check — a folder without state/ that cannot be written into is reported (a real write, not fs.access); never creates state/, leaves no probe file",
      open?.ok === true && locked && shut?.ok === false && JSON.stringify(left) === '["server"]', JSON.stringify([open, locked, shut, left, `fs.access on the locked folder: ${accessSays}`]));
  }
  if (WINS) {
    const OS = await import(join(APAD_DIR, "server", "os.ts"));
    const d = join(tmp, "acl test ü"), f = join(tmp, "acl-file.md"); mkdirSync(d, { recursive: true }); writeFileSync(f, "x");
    const pd = OS.protect(d, true), pf = OS.protect(f, false); writeFileSync(join(d, "later.json"), "{}");
    const o = [OS.othersCanRead(d), OS.othersCanRead(f), OS.othersCanRead(join(d, "later.json"))];
    check("Windows: owner-only ACL on a folder (inherited by files created later) and on a file", pd && pf && o.every((x) => Array.isArray(x) && x.length === 0), JSON.stringify(o));
  }
  // on disk, on THIS system
  const base = join(tmp, "paths"), rootA = join(base, "Root A ü"), out = join(base, "outside"); mkdirSync(join(rootA, "Proj One"), { recursive: true }); mkdirSync(out, { recursive: true });
  const P = new Projects({ roots: [rootA] } as any);
  const ok = (p: string) => P.resolve(p)?.name;
  const proj = join(rootA, "Proj One");
  if (!WINS) {
    symlinkSync(out, join(rootA, "escape"));
    check("Linux: case matters, a link out of the root is refused, ../ cannot escape", ok(proj) === "Proj One" && !ok(join(rootA, "proj one")) && !ok(join(rootA, "escape")) && !ok(join(proj, "..", "..", "outside")));
    return;
  }
  const sh = (c: string) => Bun.spawnSync(["cmd.exe", "/d", "/c", c], { stdout: "pipe", stderr: "pipe" });
  sh(`mklink /J "${join(rootA, "junction-out")}" "${out}"`);
  const symOk = sh(`mklink /D "${join(rootA, "link-out")}" "${out}"`).exitCode === 0;
  mkdirSync(join(base, "LongFolderNameHere", "proj"), { recursive: true });
  const shortRoot = Bun.spawnSync(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:P).ShortPath"], { stdout: "pipe", env: { ...process.env, P: join(base, "LongFolderNameHere") } }).stdout.toString().trim();
  const P2 = new Projects({ roots: [join(base, "LongFolderNameHere")] } as any);
  const variants = { lower: proj.toLowerCase(), upper: proj.toUpperCase(), slashes: proj.replace(/\\/g, "/"), prefix: "\\\\?\\" + proj, trailing: proj + "\\" };
  const seen = Object.fromEntries(Object.entries(variants).map(([k, v]) => [k, ok(v) ?? null]));
  check("Windows: one project whatever the case, separators, \\\\?\\ prefix or trailing separator", Object.values(seen).every((n) => n === "Proj One"), JSON.stringify(seen));
  check("Windows: a junction or symlink out of the root is refused; the stream name proj:x and the device NUL are refused",
    !ok(join(rootA, "junction-out")) && (!symOk || !ok(join(rootA, "link-out"))) && !ok(proj + ":x") && !ok(join(rootA, "NUL")) && !ok(join(proj, "..", "..", "outside")), JSON.stringify({ symOk, j: ok(join(rootA, "junction-out")) }));
  check("Windows: an 8.3 short name resolves to the same project", !shortRoot.includes("~") || P2.resolve(join(shortRoot, "proj"))?.name === "proj", shortRoot);
}

// ================= portable sign-in token + secrets =================
async function tok() {
  const fs = require("node:fs");
  const base = join(tmp, "tok"); mkdirSync(base, { recursive: true });
  const T = "sk-ant-oat01-FAKEtoken0000-abcd1234";
  const cf = join(base, "cfg.md");
  writeFileSync(cf, `# my notes stay\n## Portal\n- port: 0\n> portal note\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${script}\n- oauth_token: ${T}\n> claude note\n## GitHub\n- user: me\n`);
  const s = await startServer(cf, join(base, "st"), { CLAUDE_CODE_OAUTH_TOKEN: "inherited-oauth", ANTHROPIC_API_KEY: "inherited-key", ANTHROPIC_AUTH_TOKEN: "inherited-auth" });
  const H = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
  const get = async (p: string) => (await fetch(`${s.base}${p}`, { headers: H })).json() as any;
  const post = async (p: string, b: unknown) => { const r = await fetch(`${s.base}${p}`, { method: "POST", headers: H, body: JSON.stringify(b) }); return { status: r.status, j: await r.json() as any }; };
  const se = (await post("/api/sessions", { path: proj })).j.session;
  spawnedPids.add(se.pid);
  const v = new Viewer(`ws://${s.host}/ws/${se.id}?token=${encodeURIComponent(s.token)}`); await v.ready(); const up = await v.see("READY", 20000);
  v.send("creds\r"); const cr = await v.see(/CREDS:\S+\|\S+\|\S+\s/, 15000); // the whole line: under load it can arrive in pieces
  const cmdline = WINS ? "" : readFileSync(`/proc/${se.pid}/cmdline`, "utf8"); // Windows: the token is never an argument either (same code path)
  await v.close();
  check("oauth_token from the config → CLAUDE_CODE_OAUTH_TOKEN in the session; inherited API key/auth/oauth stripped; not in argv", v.text.includes(`CREDS:${T}|none|none`) && !cmdline.includes(T), !up.ok ? `the session did not start: ${up.seen}` : !cr.ok ? cr.seen : v.text.match(/CREDS:\S+/)?.[0] ?? "");
  check("D127: the session also has the token as PLAYBOOK_REVIEW_SIGNIN_TOKEN, for the playbook's reviewer", v.text.includes(`HANDOFF:${T}`), v.text.match(/HANDOFF:\S+/)?.[0]?.slice(0, 14) ?? "no HANDOFF line");
  const info = JSON.stringify(await get("/api/info")) + JSON.stringify(await get("/api/sessions")) + JSON.stringify(await get("/api/secrets"));
  const u = await get("/api/usage"), sec = await get("/api/secrets");
  check("token never in /api/info, /api/sessions, /api/secrets (last 4 only); billing stays subscription", !info.includes(T) && !info.includes("FAKEtoken") && sec.oauth_token.set && sec.oauth_token.last4 === "1234" && u.billing === "subscription"
    && (await get("/api/info")).signIn === "portable_token");
  const leaks: string[] = [];
  const walk = (d: string) => { for (const n of fs.readdirSync(d)) { const p = join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (!/screens/.test(p) && readFileSync(p, "latin1").includes(T)) leaks.push(p); } };
  walk(join(base, "st"));
  check("token not in any state file (only the config holds it)", leaks.length === 0, leaks.join(","));
  // secrets form: conflict, validation, in-place write keeping notes, mode 600, remove
  const c1 = await post("/api/secrets", { key: "api_key", value: "sk-ant-api03-x" });
  const c2 = await post("/api/secrets", { key: "access_token", value: "short" });
  const GH_FAKE = "gh" + "p_FAKEgithub5678"; // assembled at run time: no token-shaped literal in the file
  const g1 = await post("/api/secrets", { key: "github_token", value: GH_FAKE });
  const a1 = await post("/api/secrets", { key: "access_token", value: "a-long-enough-access-token" });
  const txt = readFileSync(cf, "utf8");
  check("secrets form: API key refused while a token is set, short access token refused, GitHub token + access token written in place (notes kept, 600), restart flagged",
    c1.status === 409 && c2.status === 400 && g1.status === 200 && a1.j.restartNeeded === true && txt.includes(`## GitHub\n- user: me\n- token: ${GH_FAKE}`) && /- access_token: a-long-enough-access-token/.test(txt)
    && txt.startsWith("# my notes stay\n") && txt.includes("> portal note") && txt.includes("> claude note") && (WINS || (fs.statSync(cf).mode & 0o777) === 0o600), txt);
  const before = readFileSync(cf, "utf8"), proto = await Promise.all(["constructor", "toString", "__proto__"].map((key) => post("/api/secrets", { key, value: "x" })));
  check("secrets form: an inherited key (constructor, toString, __proto__) is refused and writes nothing", proto.every((p) => p.status === 400) && readFileSync(cf, "utf8") === before, proto.map((p) => p.status).join(","));
  const r1 = await post("/api/secrets", { key: "oauth_token", value: null });
  check("secrets form: remove leaves a blank line, nothing else changes", r1.status === 200 && /- oauth_token:\n/.test(readFileSync(cf, "utf8")) && (await get("/api/secrets")).oauth_token.set === false);
  await stopServer(s);
  // config conflict + redacted helper view + config set
  const both = join(base, "both.md"); writeFileSync(both, `## Claude\n- api_key: sk-ant-api03-k\n- oauth_token: ${T}\n`);
  const cc = Bun.spawnSync([process.execPath, CLI, "check-config", "--config", both], { stdout: "pipe" });
  check("oauth_token + api_key = config error with a plain reason", cc.exitCode === 1 && /oauth_token and api_key .* both set — Claude Code would use the API key and bill per token/.test(cc.stdout.toString()));
  const red = join(base, "red.md"); writeFileSync(red, `## Projects\n- root: ${root}\n> keep\n## Claude\n- oauth_token: ${T}\n- api_key:\n`);
  const C = (...a: string[]) => { const r = Bun.spawnSync([process.execPath, CLI, "config", ...a, "--config", red], { stdout: "pipe" }); return { code: r.exitCode, out: r.stdout.toString() }; };
  const sh = C("show"), refused = C("set", "oauth_token", "x"), set2 = C("set", "root", root, join(tmp, "roots", "rootB"));
  const after = readFileSync(red, "utf8");
  check("helper view: `config show` redacts secrets, `config set` refuses secrets, edits non-secrets in place", !sh.out.includes("FAKEtoken") && /oauth_token: \(secret: set, ends …1234\)/.test(sh.out) && /api_key: \(secret: not set\)/.test(sh.out)
    && refused.code === 1 && /secret/.test(refused.out) && set2.code === 0 && (after.match(/^- root: /gm) ?? []).length === 2 && after.includes("> keep") && after.includes(T), sh.out);
  // D60: misspelled key, secret key under the wrong heading, a secret's shape under a plain key — all hidden
  const mis = "misspelled-" + "secret-" + "value-1234", wrongSec = "wrong-" + "section-" + "value-5678", shapedV = ["sk", "ant", "api03", "S4".repeat(22)].join("-");
  const unk = join(base, "unk.md"); writeFileSync(unk, `## Claude\n- oauth_tokn: ${mis}\n## Portal\n- oauth_token: ${wrongSec}\n## GitHub\n- user: ${shapedV}\n- token ${mis}x\n## Projects\n- root: ${root}\n`);
  const us = Bun.spawnSync([process.execPath, CLI, "config", "show", "--config", unk], { stdout: "pipe" }).stdout.toString();
  check("config-show-masks-unknown-keys: a misspelled key, a secret key in the wrong section, a secret-shaped value and a colon-less secret line are hidden; other lines stay", ![mis, wrongSec, shapedV].some((v) => us.includes(v)) && us.includes(`- root: ${root}`) && /oauth_tokn: \(secret: set, ends …1234\)/.test(us), us);
  const wv = "warning-" + "secret-" + "value-9012", wv2 = "comment-" + "secret-" + "3456";
  const wf = join(base, "warn.md"); writeFileSync(wf, `## Claude\n- oauth_token ${wv}\n- api_key: ${wv2} # ${wv2}-tail\n## Projects\n- root: ${root}\n`);
  const wc = Bun.spawnSync([process.execPath, CLI, "check-config", "--config", wf], { stdout: "pipe", stderr: "pipe" });
  const wout = wc.stdout.toString() + wc.stderr.toString();
  check("config-warning-hides-secret: the no-colon and trailing-comment warnings of a secret key never quote its value", /line 2: "- oauth_token …" has no colon/.test(wout) && /line 3: trailing comment removed/.test(wout) && !wout.includes(wv) && !wout.includes(wv2), wout);
  // D60: with --daemon the server's output IS the log on disk: shapes and current secret values never reach it
  const lgDir = join(base, "log-st"), lgCfg = join(base, "log.md"), ghV = "gh-" + "log-" + "value-" + "7890abcd";
  writeFileSync(lgCfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: nowhere-${T}-${shapedV}\n- oauth_token: ${T}\n## GitHub\n- token: ${ghV}\n`);
  mkdirSync(lgDir, { recursive: true }); writeFileSync(join(lgDir, "server.log"), `the oldest line\n${`${"x".repeat(99)}\n`.repeat(30_000)}the newest old line\n`); // 3 MB of earlier runs
  const { spawnDetached } = await import(join(APAD_DIR, "server", "os.ts"));
  const lpid = spawnDetached([process.execPath, join(APAD_DIR, "server", "main.ts"), "--config", lgCfg, "--state", lgDir, "--daemon"], join(lgDir, "server.log"), { ...process.env, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NO_STATUS_WINDOW: "1", ...PB_ENV }, APAD_DIR);
  serverPids.add(lpid);
  await until(() => existsSync(join(lgDir, "url")) && readFileSync(join(lgDir, "url"), "utf8").includes("token="), 10000); // written, not only made
  const lurl = readFileSync(join(lgDir, "url"), "utf8").trim(), ltok = readFileSync(join(lgDir, "token"), "utf8").trim(), lbase = lurl.replace(/\/\?token=.*/, "");
  const lH = { authorization: `Bearer ${ltok}` };
  await until(() => require("node:fs").statSync(join(lgDir, "server.log")).size < 2 << 20, 10000); const kept = readFileSync(join(lgDir, "server.log"), "utf8"), keptMB = Buffer.byteLength(kept) / 2 ** 20; // its own line may still come
  check("the server's log is shortened when it starts: the newest megabyte stays, whole lines, with what this start wrote", keptMB > 0.9 && keptMB < 1.1 && !kept.includes("the oldest line") && kept.startsWith("x".repeat(99) + "\n") && kept.includes("the newest old line\n") && /command `nowhere-/.test(kept), `${keptMB.toFixed(2)} MB; ${kept.slice(-300)}`);
  require("node:fs").appendFileSync(join(lgDir, "server.log"), `a line with ${ghV} and ${T}\n`); // as an older APAD may have written it
  const apiLog = (await (await fetch(`${lbase}/api/log`, { headers: lH })).json() as any).text ?? "";
  await fetch(`${lbase}/api/stop`, { method: "POST", headers: lH }).catch(() => null);
  await until(() => !alive(lpid), 8000);
  const disk = readFileSync(join(lgDir, "server.log"), "utf8").split("a line with")[0].split("the newest old line\n").pop()!;
  check("log-redacted-on-disk: a secret value and a secret shape in a start-up warning never reach server.log; /api/log also hides the GitHub token", /command `nowhere-…-…` not found/.test(disk) && !disk.includes(T) && !disk.includes(shapedV) && !disk.includes(ltok)
    && !apiLog.includes(ghV) && !apiLog.includes(T) && apiLog.includes("a line with"), `${disk.slice(0, 300)} | ${apiLog.slice(-200)}`);
  // health: sign-in line distinguishes portable token / API key
  const hd = Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "doctor.ts"), "doctor", "--json", "--config", red], { stdout: "pipe", env: process.env }).stdout.toString();
  const si = JSON.parse(hd).results.find((x: any) => x.name === "sign-in") ?? { detail: hd.slice(0, 600) };
  check("health: sign-in via portable token reported (last 4 only)", si?.ok === true && /portable sign-in token .*…1234/.test(si.detail) && !hd.includes("FAKEtoken"), JSON.stringify(si));
}
// ================= QE-*: duplicate keys, moved folders, the settings and log routes =================
async function qe() {
  const fs = require("node:fs");
  const base = join(tmp, "qe"); mkdirSync(base, { recursive: true });
  const port = testPort;
  const machine = (await import(join(APAD_DIR, "server", "os.ts"))).machineId();
  // QE-12: every occurrence validated, duplicates reported
  const dup = join(base, "dup.md"); writeFileSync(dup, `## Portal\n- port: 7719\n- port: abc\n## Projects\n- root: ${root}\n`);
  const cd = Bun.spawnSync([process.execPath, CLI, "check-config", "--config", dup], { stdout: "pipe" }).stdout.toString();
  check("duplicate keys: every occurrence validated, duplicates reported, last wins (QE-12)", /line 3: port "abc"/.test(cd) && /lines 2, 3: port is set 2 times — the last one \(line 3\) is used/.test(cd), cd);
  // QE-08: moved (old path gone, same machine) keeps token + sessions; copied (old path still an APAD) starts fresh
  const P = port(), stm = join(base, "moved-state"); mkdirSync(stm, { recursive: true });
  writeFileSync(join(stm, "install.json"), JSON.stringify({ path: "/gone/old/APAD", machine })); writeFileSync(join(stm, "token"), "kept-token-kept-token-kept\n");
  const sid = "aaaaaaaa-1111-4222-8333-444444444444";
  writeFileSync(join(stm, "sessions.json"), JSON.stringify({ version: 1, sessions: [{ id: sid, path: proj, label: "old one", mode: "new", resumeId: null, extra: [], claudeSessionId: null, transcriptPath: null, startedAt: "2026-11-14T00:00:00Z", endedAt: "2026-11-14T01:00:00Z", exitCode: 0, state: "ended" }] }));
  const cf = join(base, "cfg.md"); writeFileSync(cf, `## Portal\n- port: ${P}\n# keep this note\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${script}\n- oauth_token: sk-ant-oat01-keepme-9876\n`);
  const s = await startServer(cf, stm);
  const H = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
  const get = async (p: string) => (await fetch(`${s.base}${p}`, { headers: H })).json() as any;
  const post = async (p: string, b: unknown = {}) => { const r = await fetch(`${s.base}${p}`, { method: "POST", headers: H, body: JSON.stringify(b) }); return { status: r.status, j: await r.json() as any }; };
  check("folder moved on the same machine: token, sessions and history kept (QE-08)", s.token === "kept-token-kept-token-kept" && (await get("/api/sessions")).sessions.some((x: any) => x.id === sid) && !fs.readdirSync(stm).some((n: string) => n.startsWith("foreign-")));
  // Settings form: validation like check-config, in place (notes kept), bind limited to this computer, reset with backup (secrets kept)
  const bad = await post("/api/settings", { key: "port", values: ["abc"] }), bindLan = await post("/api/settings", { key: "bind", values: ["0.0.0.0"] }), unk = await post("/api/settings", { key: "oauth_token", values: ["x"] });
  const good = await post("/api/settings", { key: "port", values: [String(P + 1)] }), roots = await post("/api/settings", { key: "root", values: [root, join(tmp, "roots", "rootB")] });
  const txt = readFileSync(cf, "utf8");
  check("Settings form: invalid value refused with the check-config reason, LAN bind refused, secrets not here; valid values saved in place (notes kept), restart flagged",
    bad.status === 400 && /not a number from 0 to 65535/.test(bad.j.error) && bindLan.status === 400 && unk.status === 400 && good.j.restartNeeded === true && txt.includes(`- port: ${P + 1}`)
    && txt.includes("# keep this note") && (txt.match(/^- root: /gm) ?? []).length === 2 && roots.status === 200 && (await get("/api/settings")).values.port[0] === String(P + 1), JSON.stringify([bad.status === 400, /not a number from 0 to 65535/.test(bad.j.error), bindLan.status === 400, unk.status === 400, good.j.restartNeeded === true, txt.includes(`- port: ${P + 1}`), txt.includes("# keep this note"), (txt.match(/^- root: /gm) ?? []).length, roots.status, (await get("/api/settings")).values]));
  const back = await post("/api/settings", { key: "port", values: [String(P)] });
  check("Settings: port changed and changed back to the running one → no restart asked (QF-03)", back.status === 200 && back.j.restartNeeded === false, JSON.stringify(back.j));
  const rs = await post("/api/settings/reset");
  const after = readFileSync(cf, "utf8");
  check("Reset settings to defaults: dated backup kept, defaults written, secrets carried over", rs.status === 200 && !!rs.j.backup && existsSync(join(base, rs.j.backup)) && after.includes("- port: 7717") && after.includes("- oauth_token: sk-ant-oat01-keepme-9876"));
  // Show log (secrets redacted) + login link
  writeFileSync(join(stm, "server.log"), `APAD listening — open http://127.0.0.1:${P}/?token=${s.token}\nsomething with sk-ant-oat01-keepme-9876 in it\n`);
  const lg = await get("/api/log"), ll = await get("/api/login-link");
  check("Show log: tail with token + secrets redacted; Copy login link returns the signed-in URL", !lg.text.includes(s.token) && !lg.text.includes("keepme-9876") && /token=…/.test(lg.text) && ll.url.includes(`token=${encodeURIComponent(s.token)}`));
  // QE-09: plain errors from the identity form on non-repositories
  const pbPlain = join(base, "plainpb", "agentic-pipeline-playbook"); mkdirSync(pbPlain, { recursive: true }); writeFileSync(join(pbPlain, "README.md"), "x\n");
  await stopServer(s);
  const s2 = await startServer(cf, join(base, "st2"), { APAD_PLAYBOOK_DIR: pbPlain }, ["--port", "0"]); // the reset wrote the default port, which may be in use here
  const H2 = { authorization: `Bearer ${s2.token}`, "content-type": "application/json" };
  const gi = await fetch(`${s2.base}/api/git-identity`, { method: "POST", headers: H2, body: JSON.stringify({ scope: "playbook", name: "A", email: "a@b.cd" }) });
  const gj = await gi.json() as any;
  check("plain-language errors: identity form on a non-repository playbook (QE-09)", gi.status === 400 && /plain copy \(not a git repository\)/.test(gj.error) && !/fatal:/.test(gj.error), gj.error);
  await stopServer(s2);
  // QE-13: unreadable config → safe mode on the last port that worked
  const lp = join(base, "lp-state"); const Pl = port();
  const cfl = join(base, "lp.md"); writeFileSync(cfl, `## Portal\n- port: ${Pl}\n## Projects\n- root: ${root}\n`);
  const s3 = await startServer(cfl, lp); await stopServer(s3);
  fs.chmodSync(cfl, 0o000);
  const s4 = await startServer(cfl, lp, {}, ["--safe"]);
  fs.chmodSync(cfl, 0o600);
  check("unreadable config: safe mode reuses the last port that worked (QE-13)", s4.host === `127.0.0.1:${Pl}`, s4.host);
  await stopServer(s4);
}
// ================= the suites: tools of their own (tools/*-test.ts, on tools/suite.ts), their checks as ours =================
/** `<label>: ` lines are its checks; one that fails without such a line (a crash, a hang) is a failed check with all it said. */
async function suitePhase(label: string, file = `${label}-test.ts`, part = "") {
  const r = await suiteRun(join(APAD_DIR, "tools", file), part ? ["--part", part] : [], suiteEnv()), lines = r.out.split("\n").map((l) => l.match(/^(ok  |FAIL) (.*?)(?: — (.*))?$/)).filter((m) => m?.[2].startsWith(`${label}: `) || m?.[2] === OWN_FOLDER) as RegExpMatchArray[];
  for (const m of lines) check(m[2] === OWN_FOLDER ? `${label}: ${m[2]}` : m[2], m[1] === "ok  ", m[3] ?? "");
  const own = lines.some((m) => m[1] === "FAIL" && m[2] !== OWN_FOLDER), folder = lines.some((m) => m[1] === "FAIL" && m[2] === OWN_FOLDER);
  // a folder that stayed makes the exit code 1 by itself; an error that ended the suite is in what it wrote to stderr
  if (!lines.length || r.hung || (r.code !== 0 && !own && (!folder || r.err.trim()))) check(`${label}: the ${file} suite${part && ` (${part})`} ran to its end`, false, `${r.hung}exit ${r.code}\n${r.out.split("\n").filter((l) => !l.startsWith("ok  ")).join("\n")}${r.err}`);
}
/** D124: side by side, one after the other they take over 10 minutes on a hosted Windows. */
async function projectUpdatePhase() { await Promise.all(["1", "2", "3"].map((part) => suitePhase("project-update", undefined, part))); }
/** D87: every route with missing and wrong input on a stand-in fresh computer: one check. */
async function sweepPhase() {
  const r = await suiteRun(join(APAD_DIR, "tools", "api-sweep.ts"), [], { ...process.env, APAD_GUI_LOG: "" });
  check("api sweep: no route answers with the catch-all, crashes or hangs on missing or wrong input; a first project works on a fresh computer (D87)", r.code === 0 && /PASS/.test(r.out.trim().split("\n").pop() ?? ""), r.hung + r.out + r.err);
}

// ================= D60 leak guard: tools/leak-check.ts on this checkout + every rule on run-time-built samples =================
async function leak() {
  const LC = join(APAD_DIR, "tools", "leak-check.ts");
  // async: a run of the guard takes about a second on Windows, and a blocking run (spawnSync) would stall the phases running alongside
  const lc = async (args: string[], env: Record<string, string> = {}) => { const r = Bun.spawn([process.execPath, LC, ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } }); const [o, e] = await Promise.all([new Response(r.stdout).text(), new Response(r.stderr).text()]); return { code: await r.exited as number | null, out: o + e }; };
  // D60: this checkout's commits and pushes pass the same check — hooks set where none are configured
  if (existsSync(join(APAD_DIR, ".git")) && Bun.which("git")) {
    (await import("../tools/commit-gate")).ensureHooks(APAD_DIR);
  }
  const L = await import(join(APAD_DIR, "server", "layout.ts"));
  if (existsSync(join(APAD_DIR, ".gitignore"))) check("gitignore-from-program-files: the tracked .gitignore is exactly the one generated from PROGRAM.files, and it ignores the private notes and the stage evidence after agent/ (D101b)", readFileSync(join(APAD_DIR, ".gitignore"), "utf8").replace(/\r\n/g, "\n") === L.gitignoreText(APAD_DIR) && /^!\/agent\/\n(.*\n)*\/agent\/private\/\n\/agent\/evidence\/\n/m.test(L.gitignoreText(APAD_DIR)));
  const inst: string[] = L.programFiles(APAD_DIR, "install");
  check("program-files-no-dev: the install set has the program (server, web, launchers) and no agent/, .github/, CLAUDE.md, .claude/, playbook",
    ["server/main.ts", "web/index.html", "apad", "apad.cmd", "Start APAD (Windows).vbs", "PROGRAM.files", "APAD.config.example.md"].every((f) => inst.includes(f))
    && !inst.some((f) => /^(agent|\.github|\.claude|agentic-pipeline-playbook)\/|^CLAUDE\.md$|^\.git/.test(f)), JSON.stringify(inst.filter((f) => !/^(server|web|tools|prompts|docs)\//.test(f))));
  { // the source itself: no statement hidden after a // comment on its line (a joined line), no function or class declared twice in one file
    const files = [...["server", "tools"].flatMap((d) => require("node:fs").readdirSync(join(APAD_DIR, d)).filter((n: string) => n.endsWith(".ts")).map((n: string) => join(d, n))), join("web", "app.js"), join("web", "orbit.js"), join("web", "panel.js")];
    const hidden: string[] = [], twice: string[] = [];
    for (const f of files) {
      const names = new Map<string, number>();
      readFileSync(join(APAD_DIR, f), "utf8").split(/\r?\n/).forEach((l, i) => {
        if (/(^|\s)\/\/\s.*;\s*[\w$]+(\.[\w$]+)*\([^()]*\);\s*\}?;?\s*$/.test(l)) hidden.push(`${f}:${i + 1}`);
        const m = l.match(/^(?:export )?(?:async )?(?:function\*?|class) ([A-Za-z_$][\w$]*)/); if (m) names.set(m[1], (names.get(m[1]) ?? 0) + 1);
      });
      for (const [n, c] of names) if (c > 1) twice.push(`${f}: ${n}`);
    }
    check("source: no code hidden after a // comment on the same line, no function or class declared twice in one file", !hidden.length && !twice.length, JSON.stringify({ hidden, twice }));
  }
  const own = await lc(["-C", APAD_DIR, "--tracked", "--staged"]);
  check("leak-tracked: no personal file and no secret in this checkout's tracked files or index (the repo's fakes pass)", own.code === 0 && /leak-check: PASS/.test(own.out), own.out);
  // samples are assembled here at run time, so this file itself never holds one
  const base = join(tmp, "leak"), home = join(base, "home"), repo = join(base, "repo");
  mkdirSync(home, { recursive: true }); mkdirSync(repo, { recursive: true });
  const G = (...a: string[]) => testGit(["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", ...a]);
  G("init", "-q", "-b", "main");
  const S = {
    R1: ["sk", "ant", "oat01", "Q7".repeat(24)].join("-"), R2: "gh" + "p_" + "x9".repeat(18), R3: "-----BEGIN " + "OPENSSH PRIVATE KEY-----",
    R4: "http://127.0.0.1:7717/?" + "token=" + "y8".repeat(20), R5: "real" + "value" + "123", R6: "z7".repeat(12), R7: "portal" + "-token-" + "w6".repeat(10),
  };
  const put = (rel: string, text: string) => { const f = join(repo, ...rel.split("/")); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, text); };
  put("PERSONAL/notes.md", "x\n"); put("APAD.config (1).md", "x\n"); put("state/sessions.json", "{}\n"); put("tools/x.apad-tmp", "x\n");
  put("runtime/bun", "x\n"); put("server/.credentials.json", "{}\n"); put("tools/server.log", "x\n");
  put("docs/r1.md", `key ${S.R1}\n`); put("docs/r2.md", `\n\ngh: ${S.R2}\n`); put("docs/r3.md", `${S.R3}\n`); put("docs/r4.md", `${S.R4}\n`);
  put("docs/r5.md", `## Claude\n- api_key: ${S.R5}\n`); put("docs/r6.md", `GH_TOKEN=${S.R6}\n`); put("docs/r7.md", `${S.R7} and ${home}${WINS ? "\\" : "/"}Projects\n`);
  // QJ-06: the new shapes, forms and paths (each one passed before)
  const q6 = "z7".repeat(12);
  put("docs/q6-pgp.md", "-----BEGIN " + "PGP PRIVATE KEY BLOCK-----\n"); put("docs/q6-hash.md", `http://127.0.0.1:7717/#` + `token=${"y8".repeat(20)}\n`);
  put("docs/q6-enc.md", `open http%3A%2F%2F127.0.0.1%3A7717%2F%3F` + `token=${"y8".repeat(20)}\n`);
  put("docs/q6-json.json", `{\n "oauth_` + `token": "${q6}"\n}\n`); put("docs/q6-bearer.md", `curl -H 'Authori` + `zation: Bearer ${q6}'\n`);
  put("docs/q6-home.md", `see ${home.split("\\").join("/")}\n`); put("docs/q6-nul.bin", `x\0y\n- api_key: ${S.R5}\n`);
  for (const f of [".env", "sub/.env.local", "keys/id_rsa", "keys/server.pem", "keys/tls.key", "sub/PERSONAL/x.md", "sub/state/sessions.json"]) put(f, "x\n");
  put("docs/.env.example", "X=\n"); put("docs/id_rsa.pub", "ssh-rsa AAAA\n"); put("docs/q6-short.md", `"api_` + `key": "short"\n`); put("docs/q6-homelike.md", `${home}x and ${home}-old\n`);
  // false alarms that must pass: "fake" values in test files, the config example, an allow-listed value
  put("server/selftest.ts", `- oauth_token: sk-ant-oat01-fake-${"a".repeat(30)}\nGH_TOKEN=fake-${"b".repeat(30)}\n{ "api_` + `key": "fake-${"c".repeat(20)}", authorization: "Bearer fake-${"d".repeat(24)}" }\n`);
  put("APAD.config.example.md", "## Claude\n- oauth_token: paste-it-here-later\n");
  put("docs/allowed.md", "- token: not-a-secret-at-all\n");
  put("PROGRAM.files", "server/\ntools/\ndocs/\nAPAD.config.example.md\nPROGRAM.files\n"); put("notes.txt", "x\n"); // P8: not a program entry
  put("tools/leak-allow.txt", `${require("node:crypto").createHash("sha256").update("not-a-secret-at-all").digest("hex")} docs/allowed.md test value\n`);
  writeFileSync(join(repo, "APAD.config.md"), `## Portal\n- access_token: ${S.R7}\n`); // the folder's own secret: R7 searches it literally
  G("add", "-A", "-f"); G("commit", "-q", "-m", "samples");
  const env = { HOME: home, USERPROFILE: home, APAD_TEST_LEAK_LOCAL: "1" };
  const r = await lc(["-C", repo, "--tracked"], env);
  const want: [string, string][] = [["R3", "docs/q6-pgp.md:1"], ["R4", "docs/q6-hash.md:1"], ["R4", "docs/q6-enc.md:1"], ["R9", "docs/q6-json.json:2"], ["R8", "docs/q6-bearer.md:1"], ["R7", "docs/q6-home.md:1"], ["R5", "docs/q6-nul.bin:2"],
    ["P9", ".env"], ["P9", "sub/.env.local"], ["P10", "keys/id_rsa"], ["P10", "keys/server.pem"], ["P10", "keys/tls.key"], ["P1", "sub/PERSONAL/x.md"], ["P3", "sub/state/sessions.json"],
    ["P1", "PERSONAL/notes.md"], ["P2", "APAD.config (1).md"], ["P2", "APAD.config.md"], ["P3", "state/sessions.json"], ["P4", "tools/x.apad-tmp"], ["P5", "runtime/bun"],
    ["P6", "server/.credentials.json"], ["P7", "tools/server.log"], ["R1", "docs/r1.md:1"], ["R2", "docs/r2.md:3"], ["R3", "docs/r3.md:1"], ["R4", "docs/r4.md:1"], ["R5", "docs/r5.md:2"], ["R6", "docs/r6.md:1"], ["R7", "docs/r7.md:1"], ["P8", "notes.txt"]];
  const missing = want.filter(([rule, at]) => !r.out.split("\n").some((l) => l.startsWith(at + " " + rule) || l.startsWith(at + ":") && l.includes(` ${rule} `)));
  const shown = Object.values(S).filter((v) => r.out.includes(v));
  const falseAlarm = r.out.split("\n").filter((l) => /^(server\/selftest\.ts|APAD\.config\.example\.md|docs\/allowed\.md|docs\/\.env\.example|docs\/id_rsa\.pub|docs\/q6-short\.md|docs\/q6-homelike\.md)/.test(l));
  check("leak-rules: each path rule P1-P10 and content rule R1-R9 catches its sample, with path:line and the value hidden (QJ-06: PGP key, #token= / %3Ftoken= links, JSON key, Bearer header, home path in / form without separator, NUL-byte file, .env, key files, nested personal and state folders)", r.code === 1 && !missing.length && !shown.length, `missing ${JSON.stringify(missing)} shown ${shown.length} ${r.out.slice(0, 300)}`);
  check("leak-rules: test-file fakes, the config example, an allow-listed value, .env.example, a .pub key, a too-short value and a longer name starting like the home path pass", falseAlarm.length === 0, falseAlarm.join(" | "));
  // --range: a secret added in one commit and removed in the next, and one in a commit message
  const rr = join(base, "range"); mkdirSync(rr, { recursive: true });
  const R = (...a: string[]) => testGit(["-C", rr, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", ...a]);
  R("init", "-q", "-b", "main"); writeFileSync(join(rr, "a.md"), "start\n"); R("add", "-A"); R("commit", "-q", "-m", "base");
  const baseSha = R("rev-parse", "HEAD").out;
  writeFileSync(join(rr, "a.md"), `start\nkey: ${S.R1}\n`); R("commit", "-q", "-am", "add");
  writeFileSync(join(rr, "a.md"), "start\n"); R("commit", "-q", "-am", "remove");
  // QJ-04: a file the repository marks as not to be diffed is read as text all the same
  writeFileSync(join(rr, ".gitattributes"), "c.dat -diff\n"); writeFileSync(join(rr, "c.dat"), `x\nkey: ${S.R1}\n`); R("add", "-A"); R("commit", "-q", "-m", "attr add"); rmSync(join(rr, "c.dat")); R("commit", "-q", "-am", "attr remove");
  writeFileSync(join(rr, "b.md"), "b\n"); R("add", "-A"); R("commit", "-q", "-m", `note\n\nthe link was ${S.R4}`);
  const rg = await lc(["-C", rr, "--range", `${baseSha}..HEAD`], env), tr = await lc(["-C", rr, "--tracked"], env);
  const zero = await lc(["-C", rr, "--range", `${"0".repeat(40)}..HEAD`], env);
  check("leak-range: a secret added then removed across two commits and one in a commit message are caught (also from an all-zero start); the tree alone is clean",
    rg.code === 1 && /^\w{8} a\.md:2 R1 /m.test(rg.out) && /^\w{8} c\.dat:2 R1 /m.test(rg.out) && /^\w{8} \(commit message\):3 R4 /m.test(rg.out) && tr.code === 0 && zero.code === 1 && /a\.md:2 R1/.test(zero.out) && !rg.out.includes(S.R1),
    `${rg.out.slice(0, 300)} | ${tr.out.slice(0, 100)} | ${zero.out.slice(0, 200)}`);
  // a secret added only in a merge commit (a conflict fix), removed again afterwards: git log -p shows merges no diff by default
  const mBase = R("rev-parse", "HEAD").out;
  R("checkout", "-q", "-b", "side"); writeFileSync(join(rr, "s.md"), "side\n"); R("add", "-A"); R("commit", "-q", "-m", "side");
  R("checkout", "-q", "main"); writeFileSync(join(rr, "m.md"), "main\n"); R("add", "-A"); R("commit", "-q", "-m", "main2");
  R("merge", "-q", "--no-ff", "--no-commit", "side"); writeFileSync(join(rr, "m.md"), `main\ngh: ${S.R2}\n`); R("add", "-A"); R("commit", "-q", "-m", "merge side");
  writeFileSync(join(rr, "m.md"), "main\n"); R("commit", "-q", "-am", "drop it");
  const mg = await lc(["-C", rr, "--range", `${mBase}..HEAD`], env);
  check("leak-range: a secret added only in a merge commit is caught", mg.code === 1 && /^\w{8} m\.md:2 R2 /m.test(mg.out) && !mg.out.includes(S.R2), mg.out);
  writeFileSync(join(rr, "c.md"), `- token: ${S.R5}\n`); R("add", "c.md");
  const st = await lc(["-C", rr, "--staged"], env);
  check("leak-staged: a staged secret line is caught before the commit", st.code === 1 && /^c\.md:1 R5 /m.test(st.out), st.out);
  // --tree: the program part of a copy only; its PERSONAL/ is never searched
  const tree = join(base, "tree"); mkdirSync(join(tree, "PERSONAL"), { recursive: true }); mkdirSync(join(tree, "server"), { recursive: true });
  writeFileSync(join(tree, "PERSONAL", "APAD.config.md"), `- oauth_token: ${S.R1}\n`); writeFileSync(join(tree, "server", "ok.ts"), "x\n");
  const t1 = await lc(["--tree", tree], env);
  writeFileSync(join(tree, "APAD.config - Copy.md"), "x\n");
  const t2 = await lc(["--tree", tree], env);
  // QJ-06: a file over the size limit is named in a note (never a silent pass); a 3 MB file (over the old 2 MB limit) is searched
  const tb = join(base, "tree-big"); mkdirSync(join(tb, "server"), { recursive: true });
  writeFileSync(join(tb, "server", "mid.txt"), Buffer.concat([Buffer.alloc(3 * 1024 * 1024, 0x61), Buffer.from(`\nkey ${S.R1}\n`)]));
  writeFileSync(join(tb, "server", "huge.bin"), Buffer.alloc(21 * 1024 * 1024, 0x62));
  const t3 = await lc(["--tree", tb], env); rmSync(tb, { recursive: true, force: true });
  check("leak-size: a 3 MB file is searched; a file over 20 MB is named in a note as not searched (QJ-06)", t3.code === 1 && /^server\/mid\.txt:2 R1 /m.test(t3.out) && /note — server\/huge\.bin .*not searched/.test(t3.out), t3.out);
  // the hooks (tools/githooks): pre-commit and pre-push refuse; without Bun they fail closed
  const hk = join(base, "hooks"), bare = join(base, "bare.git"); mkdirSync(hk, { recursive: true });
  const hooks = join(APAD_DIR, "tools", "githooks").split("\\").join("/");
  const H = async (e: Record<string, string>, ...a: string[]) => { const x = Bun.spawn(["git", "-C", hk, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", `core.hooksPath=${hooks}`, ...a], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env, ...e } }); const [o, r] = await Promise.all([new Response(x.stdout).text(), new Response(x.stderr).text()]); return { code: await x.exited as number | null, out: o + r }; }; // async: each hook runs the guard (seconds on Windows)
  Bun.spawnSync(["git", "init", "-q", "--bare", bare]); await H({}, "init", "-q", "-b", "main"); await H({}, "remote", "add", "origin", bare);
  writeFileSync(join(hk, "ok.md"), "fine\n"); await H({}, "add", "ok.md"); const c0 = await H({}, "commit", "-q", "-m", "ok");
  writeFileSync(join(hk, "s.md"), `t: ${S.R2}\n`); await H({}, "add", "s.md"); const c1 = await H({}, "commit", "-q", "-m", "secret");
  const nob = await H({ APAD_HOOK_BUN: join(base, "no-bun-here") }, "commit", "-q", "-m", "secret");
  const c2 = await H({}, "commit", "-q", "--no-verify", "-m", "secret anyway"), p1 = await H({}, "push", "-q", "origin", "main");
  check("hooks: pre-commit refuses a staged secret, pre-push refuses a pushed one, both fail closed without Bun; a clean commit passes",
    c0.code === 0 && c1.code !== 0 && /s\.md:1 R2/.test(c1.out) && nob.code !== 0 && /Bun was not found/.test(nob.out) && c2.code === 0 && p1.code !== 0 && /s\.md:1 R2/.test(p1.out) && !p1.out.includes(S.R2),
    `${c0.code} ${c1.code} ${nob.code} ${c2.code} ${p1.code} ${(c1.out + p1.out).slice(0, 300)}`);
  check("leak-tree: a copy's PERSONAL/ is not searched; a stray config copy in its program part is caught", t1.code === 0 && t2.code === 1 && /^APAD\.config - Copy\.md P2 /m.test(t2.out), `${t1.out.slice(0, 200)} | ${t2.out.slice(0, 200)}`);
  // commit-msg hook: a message with a person next to a date is refused; the clean commit above ran it too
  writeFileSync(join(hk, "m.md"), "m\n"); await H({}, "add", "m.md");
  const cm = await H({}, "commit", "-q", "-m", `fix: the thing (${"own" + "er"} ${"01-" + "02"})`);
  check("hooks: commit-msg refuses a message with a person next to a date (G3), the clean one passed", cm.code !== 0 && /\(commit message\):1 G3/.test(cm.out) && c0.code === 0, cm.out);
  await publicGrade(lc, base, env);
}

/** D101 public-grade rules: each one's bad sample is caught as `where RULE`, the value never printed; its good sample passes.
 *  Every sample is assembled at run time, so this file holds none of them. */
async function publicGrade(lc: (a: string[], e?: Record<string, string>) => Promise<{ code: number | null; out: string }>, base: string, env: Record<string, string>) {
  const B = join(base, "pg"), N = join(B, "notes"), rp = join(B, "repo"); mkdirSync(join(N, "handoff"), { recursive: true }); mkdirSync(join(N, "design-notes"), { recursive: true }); mkdirSync(rp, { recursive: true });
  const TERM = "Zeph" + "yr", RE = "qu" + "asar", HAND = "the hand-off line that only this device knows today", DESIGN = "a design note line that quotes the product verbatim";
  const SHORT = "x".repeat(39), SID = "claude.ai/code/" + "session_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3", SID10 = "claude.ai/code/" + "session_" + "A1b2C3d4E5", TRAIL = "Claude" + "-Session: abc";
  const G3BAD = [`(${"own" + "er"} ${"01-" + "02"}: "x")`, `${"us" + "er"} ${"2001-" + "02-03"}`, `${"Own" + "er"} note ${"2001-" + "02-03"}`], G3OK = [`the ${"us" + "er"} picks 1-2 files`, `released ${"2001-" + "02-03"}`, `the ${"own" + "er"} of the folder`];
  writeFileSync(join(N, "terms.txt"), `# a comment\n${TERM}\nre:${RE.replace("a", "[a]")}\n`);
  writeFileSync(join(N, "handoff", "dev.md"), `${HAND}\n${SHORT}\n`); writeFileSync(join(N, "design-notes", "d.md"), `${DESIGN}\n`);
  const G = (...a: string[]) => testGit(["-C", rp, "-c", "user.name=t", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", ...a]).out;
  G("init", "-q", "-b", "main"); G("config", "user.email", "t@example.invalid");
  const put = (rel: string, text: string) => { const f = join(rp, ...rel.split("/")); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, text); };
  put("base.md", "base\n"); G("add", "-A"); G("commit", "-q", "-m", "base"); const root = G("rev-parse", "HEAD");
  const withN = ["--notes", N], bad: string[] = [], good: string[] = [];
  const want = (name: string, r: { code: number | null; out: string }, re: RegExp, values: string[] = []) => { if (r.code !== 1 || !re.test(r.out) || values.some((v) => r.out.includes(v))) bad.push(`${name}: ${r.out.slice(0, 200)}`); };
  const pass = (name: string, r: { code: number | null; out: string }) => { if (r.code !== 0) good.push(`${name}: ${r.out.slice(0, 200)}`); };
  // P11: staged, and as a nested-repository entry; the look-alikes pass
  put("agent/private/x.md", "x\n"); G("add", "-f", "agent/private/x.md");
  want("P11 staged", await lc(["-C", rp, "--staged", ...withN], env), /^agent\/private\/x\.md P11 /m);
  G("rm", "-q", "--cached", "agent/private/x.md"); rmSync(join(rp, "agent"), { recursive: true, force: true });
  G("update-index", "--add", "--cacheinfo", `160000,${root},agent/private`);
  want("P11 nested repository", await lc(["-C", rp, "--staged", ...withN], env), /^agent\/private P11 /m);
  G("rm", "-q", "--cached", "agent/private");
  put("agent/privateer.md", "x\n"); put("agent/review/x.md", "x\n"); G("add", "-A");
  pass("P11 look-alikes", await lc(["-C", rp, "--staged", ...withN], env));
  G("commit", "-q", "-m", "look-alikes");
  // T1: a staged line, a pattern term, a commit message, a tree, a pushed commit's author e-mail; a longer word passes
  put("docs/t1.md", `one ${TERM} here\nan ${RE.toUpperCase()} too\n${TERM}s and pre${TERM} are other words\n`); G("add", "-A");
  const t1 = await lc(["-C", rp, "--staged", ...withN], env);
  want("T1 staged + re:", t1, /^docs\/t1\.md:1 T1 \(private term #2\)/m, [TERM, RE]); want("T1 re:", t1, /^docs\/t1\.md:2 T1 \(private term #3\)/m);
  if (/docs\/t1\.md:3 /.test(t1.out)) bad.push("T1: a longer word was caught");
  G("reset", "-q");
  const msg = join(B, "msg.txt"); writeFileSync(msg, `fix: about ${TERM}\n# a comment line with ${TERM} is not the message\n`);
  want("T1 message", await lc(["--message", msg, "-C", rp, ...withN], env), /^\(commit message\):1 T1 /m, [TERM]);
  if (/\(commit message\):2 /.test((await lc(["--message", msg, "-C", rp, ...withN], env)).out)) bad.push("T1: a # line of the message was judged");
  const tr = join(B, "tree"); mkdirSync(join(tr, "server"), { recursive: true }); writeFileSync(join(tr, "server", "a.ts"), `// ${TERM}\n`);
  want("T1 tree", await lc(["--tree", tr, ...withN], env), /^server\/a\.ts:1 T1 /m, [TERM]);
  pass("T1 tree without notes (an install's copy: secrets only)", await lc(["--tree", tr], env));
  rmSync(join(rp, "docs"), { recursive: true, force: true });
  put("e.md", "e\n"); G("add", "-A"); Bun.spawnSync(["git", "-C", rp, "-c", "user.name=t", "-c", `user.email=${TERM.toLowerCase()}@example.invalid`, "-c", "core.hooksPath=", "commit", "-q", "-m", "mail"]);
  want("T1 author e-mail", await lc(["-C", rp, "--push", "--remote-url", "https://github.com/test-owner/x.git", "--range", "HEAD~1..HEAD", ...withN], env), /\(author e-mail\) T1 /, [TERM]);
  const nn = await lc(["-C", rp, "--tracked", "-v"], env);
  pass("T1 no notes folder", nn); if (!/no private notes folder found/.test(nn.out)) good.push("T1: -v does not say the notes folder is missing");
  want("--require-terms without a notes folder", await lc(["-C", rp, "--tracked", "--require-terms"], env), /T1 \(--require-terms/);
  const emptyN = join(B, "empty-notes"); mkdirSync(emptyN);
  want("--require-terms without terms.txt", await lc(["-C", rp, "--tracked", "--require-terms", "--notes", emptyN], env), /no terms\.txt/);
  // T2: a line copied from a hand-off; a 39-character line and a design-note line pass
  put("docs/t2.md", `  ${HAND.replace(/ /g, "   ")}\n${SHORT}\n${DESIGN}\n`); G("add", "-A"); G("commit", "-q", "-m", "t2");
  const t2 = await lc(["-C", rp, "--tracked", ...withN], env);
  want("T2", t2, /^docs\/t2\.md:1 T2 /m, [HAND]); if (/docs\/t2\.md:[23] /.test(t2.out)) bad.push("T2: a short or design-note line was caught");
  G("rm", "-q", "docs/t2.md"); G("commit", "-q", "-m", "t2 gone");
  // G1-G3
  put("docs/g.md", `see ${SID}\nfixture ${SID10}\n${TRAIL}\n${G3BAD.join("\n")}\n${G3OK.join("\n")}\n`); G("add", "-A");
  const g = await lc(["-C", rp, "--staged", ...withN], env);
  want("G1", g, /^docs\/g\.md:1 G1 /m, [SID.slice(-26)]);
  for (const n of [4, 5, 6]) want(`G3 line ${n}`, g, new RegExp(`^docs/g\\.md:${n} G3 `, "m"));
  if (/docs\/g\.md:(2|3|7|8|9) /.test(g.out)) bad.push(`G1/G2/G3 good samples caught: ${g.out.slice(0, 300)}`);
  G("reset", "-q"); rmSync(join(rp, "docs"), { recursive: true, force: true });
  // N1 working narrative: each bad sample on its own line, then the good ones
  const N1BAD = [`fixed in ${"QA" + " ro" + "und 10"}`, `(${"se" + "en"}: it broke)`, `${"VM-" + "pro" + "ven"}`, `a check (${"11-" + "21"})`, `see ${"des" + "ign §"}3`, `on ${"the te" + "st machine"}`, `${"ux" + "-r" + "3"} notes`, `${"pro" + "ven "}${"11-" + "28"} by hand`, `${"fo" + "und in use"} on a phone`],
    N1OK = ["const s = { seen: false };", "Math.round(x) and around 5 s", "pick (1-2 files)", "SPEC D60 (a)", "the user's own list"];
  put("docs/n.md", [...N1BAD, ...N1OK].join("\n") + "\n"); G("add", "-A");
  const n1 = await lc(["-C", rp, "--staged", ...withN], env);
  N1BAD.forEach((v, i) => want(`N1 line ${i + 1}`, n1, new RegExp(`^docs/n\\.md:${i + 1} N1 `, "m"), [v]));
  if (new RegExp(`docs/n\\.md:(${N1OK.map((_, i) => N1BAD.length + i + 1).join("|")}) `).test(n1.out)) bad.push(`N1 good samples caught: ${n1.out.slice(0, 300)}`);
  // N1 opt-out: an allow-list line for the matched text in that file
  put("tools/leak-allow.txt", `${require("node:crypto").createHash("sha256").update("the te" + "st machine").digest("hex")} docs/n.md sample\n`); put("docs/n.md", `${N1BAD[5]}\n`); G("add", "-A");
  pass("N1 allow-listed", await lc(["-C", rp, "--staged", ...withN], env));
  G("reset", "-q"); rmSync(join(rp, "docs"), { recursive: true, force: true }); rmSync(join(rp, "tools"), { recursive: true, force: true });
  // T3: a commit hash of the private history (notes old-hashes.txt): abbreviated and in full; another hash and tools/old-history.txt pass
  writeFileSync(join(N, "old-hashes.txt"), `${root.slice(0, 7)}\n`);
  const other7 = (root[0] === "a" ? "b" : "a") + root.slice(1, 7);
  put("docs/h.md", `released ${root.slice(0, 7)}\nthe tree ${root}\nnot it ${other7}\n`); put("tools/old-history.txt", `root ${root}\n`); G("add", "-A");
  const t3 = await lc(["-C", rp, "--staged", ...withN], env);
  want("T3 short", t3, /^docs\/h\.md:1 T3 /m, [root.slice(0, 7)]); want("T3 full", t3, /^docs\/h\.md:2 T3 /m, [root]);
  if (/docs\/h\.md:3 |tools\/old-history\.txt:1 T3/.test(t3.out)) bad.push(`T3 good samples caught: ${t3.out.slice(0, 300)}`);
  pass("T3 without old-hashes.txt", await (async () => { rmSync(join(N, "old-hashes.txt")); return lc(["-C", rp, "--staged", ...withN], env); })());
  G("reset", "-q"); rmSync(join(rp, "docs"), { recursive: true, force: true }); rmSync(join(rp, "tools"), { recursive: true, force: true });
  // the pending list: a listed file's old lines are judged for secrets only by --tracked (not with --require-terms); a line added to it is judged in full
  put("tools/public-grade-pending.txt", "# owed\ndocs/p.md\n"); put("docs/p.md", `${G3BAD[1]}\n`); G("add", "-A"); G("commit", "-q", "-m", "pending");
  const pt = await lc(["-C", rp, "--tracked", ...withN], env); pass("pending: a listed file's old line", pt); if (!/1 file\(s\) listed in tools\/public-grade-pending\.txt/.test(pt.out)) good.push(`pending: no note ${pt.out.slice(0, 200)}`);
  want("pending ignored with --require-terms", await lc(["-C", rp, "--tracked", "--require-terms", ...withN], env), /^docs\/p\.md:1 G3 /m);
  put("docs/p.md", `${G3BAD[1]}\n${G3BAD[2]}\n`); G("add", "-A");
  const ps = await lc(["-C", rp, "--staged", ...withN], env); want("pending: a line added to a listed file", ps, /^docs\/p\.md:2 G3 /m); if (/docs\/p\.md:1 /.test(ps.out)) bad.push("pending: --staged judged an old line");
  G("reset", "-q", "--hard"); G("rm", "-q", "-r", "docs", "tools"); G("commit", "-q", "-m", "pending gone");
  writeFileSync(msg, `fix: x\n\n${TRAIL}\n`);
  want("G2 message", await lc(["--message", msg, "-C", rp, ...withN], env), /^\(commit message\):3 G2 /m);
  const before = G("rev-parse", "HEAD"); put("g2.md", "x\n"); G("add", "-A"); G("commit", "-q", "-m", `g2\n\n${TRAIL}`);
  want("G2 range", await lc(["-C", rp, "--range", `${before}..HEAD`, ...withN], env), /\(commit message\):3 G2 /);
  // H1: the old history to a remote that is not its home; the same push to the home, and a clone without the root, pass
  const oh = join(B, "old-history.txt"); writeFileSync(oh, `root ${root}\nhome test-owner/home\n`);
  const hEnv = { ...env, APAD_TEST_OLD_HISTORY: oh }, push = async (dir: string, url: string) => lc(["-C", dir, "--push", "--remote-url", url, "--range", `${"0".repeat(40)}..HEAD`], hEnv);
  want("H1", await push(rp, "https://github.com/test-owner/other.git"), /H1 /);
  for (const u of ["https://github.com/Test-Owner/Home.git", "git@github.com:test-owner/home.git"]) { const r = await push(rp, u); if (/ H1 /.test(r.out)) good.push(`H1 home ${u}: ${r.out.slice(0, 200)}`); }
  const other = join(B, "other"); mkdirSync(other); const O = (...a: string[]) => Bun.spawnSync(["git", "-C", other, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", ...a], { stdout: "pipe" });
  O("init", "-q", "-b", "main"); O("config", "user.email", "t@example.invalid"); writeFileSync(join(other, "a.md"), "a\n"); O("add", "-A"); O("commit", "-q", "-m", "a");
  pass("H1 a clone without the root", await push(other, "https://github.com/test-owner/other.git"));
  // E1: a personal address in user.email; a no-reply one and an `@invalid` one pass
  const e1 = async (mail: string) => { O("config", "user.email", mail); return lc(["-C", other, "--push", "--remote-url", "https://github.com/test-owner/x.git", "--range", "HEAD", ...withN], env); };
  want("E1", await e1("someone@example.com"), /^\(git config user\.email\) E1 /m);
  pass("E1 no-reply", await e1("1+someone@users.noreply.github.com")); pass("E1 @invalid", await e1("playbook@invalid"));
  { O("config", "user.email", "someone@example.com"); const w = await lc(["-C", other, "--push", "--remote-url", "https://github.com/test-owner/x.git", "--range", "HEAD"], env); if (w.code !== 0 || !/warning/.test(w.out)) good.push(`E1 without a notes folder is a warning: ${w.out.slice(0, 200)}`); }
  { // E2: the addresses stamped on the pushed commit itself, whatever this clone's setting says
    O("config", "user.email", "t@example.invalid");
    const commitAs = (an: string, cn: string) => { writeFileSync(join(other, "e2.md"), `${an} ${cn}\n`); O("add", "-A"); Bun.spawnSync(["git", "-C", other, "-c", "core.hooksPath=", "commit", "-q", "-m", "e2"], { stdout: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: an, GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: cn } }); };
    const e2 = (notes: boolean) => lc(["-C", other, "--push", "--remote-url", "https://github.com/test-owner/x.git", "--range", "HEAD~1..HEAD", ...(notes ? withN : [])], env);
    commitAs("1+someone@users.noreply.github.com", "someone@example.com");
    want("E2 a no-reply author with a personal committer, also without a notes folder", await e2(false), /\(committer e-mail\) E2 /m);
    commitAs("someone@example.com", "someone@example.com");
    want("E2 a personal author (notes folder)", await e2(true), /\(author e-mail\) E2 /m);
    { const w = await e2(false); if (w.code !== 0 || !/warning — commit .* author e-mail/.test(w.out)) good.push(`E2 without a notes folder is a warning: ${w.out.slice(0, 200)}`); }
    commitAs("1+someone@users.noreply.github.com", "1+someone@users.noreply.github.com");
    pass("E2 no-reply author and committer", await e2(true));
  }
  check("public-grade rules (D101): P11, T1 (staged, re:, message, tree, author e-mail), T2, T3 (short and full hash), G1, G2 (message, range), G3, N1 (working narrative), H1, E1, E2 each catch their bad sample, the value never printed", bad.length === 0, bad.join(" | "));
  check("public-grade rules (D101): their good samples pass (look-alike paths, longer words, no notes folder, a 39-character or design-note line, a short session id, the trailer in a file, dates without a person, code and prose like the narrative, an allow-listed narrative line, another hash, tools/old-history.txt, the home remote, a clone without the root, no-reply and @invalid addresses); --require-terms fails without terms", good.length === 0, good.join(" | "));
}

// ================= D71: native usage — Claude Code's own `/usage`, through a stand-in that answers like it =================
async function nativePhase() {
  { // D80: how the Linux box ended is read from the tool's exit code as a real desktop reports it (tools/window-real-test.ts), not from the time it took
    const { boxEndedByUser: u } = await import("./os");
    const t = [
      u("kdialog", { code: 0, ms: 3000 }) === true, u("kdialog", { code: 2, ms: 3000 }) === true, u("kdialog", { code: 2, ms: 400 }) === true,   // button; close box; close box in the first second
      u("kdialog", { code: 134, ms: 800 }) === false, u("kdialog", { code: 134, ms: 9000 }) === false, u("kdialog", { code: 143, ms: 5000 }) === false, // no display (also slowly); taken away by APAD
      u("zenity", { code: 0, ms: 3000 }) === true, u("zenity", { code: 1, ms: 3000, err: "" }) === true, u("zenity", { code: 1, ms: 300, err: "" }) === true,
      u("zenity", { code: 1, ms: 40, err: "(zenity:1): Gtk-WARNING **: cannot open display: " }) === false, u("zenity", { code: 1, ms: 4000, err: "cannot open display: :99" }) === false,
      u("zenity", { code: 0, ms: 0, failed: true }) === false, u("/usr/bin/kdialog", { code: 2, ms: 10 }) === true,
    ];
    check("status window (D80): the box's own button or close box stops APAD at any speed (kdialog 0/2, zenity 0/1); a box that could not be shown never does, however long it took to fail", t.every(Boolean), JSON.stringify(t));
  }
  { // D69: closing the "APAD is running" window asks first only for conversations, not for APAD's own tasks (Claude HUD install on a first start)
    const { asksBeforeStop } = await import("./sessions");
    check("stop window: running tasks never make \"Stop APAD?\" ask; conversations and helpers do", !asksBeforeStop({ mode: "task" }) && ["new", "continue", "pick", "helper", "sync"].every((mode) => asksBeforeStop({ mode })));
  }
  const d = join(tmp, "native"), ccfgN = join(d, "claudecfg"), runs = join(d, "runs.jsonl"), modeF = join(d, "mode"), resF = join(d, "result.txt");
  mkdirSync(ccfgN, { recursive: true });
  const fakeU = join(d, "fake-usage.ts");
  writeFileSync(fakeU, `const fs = require("node:fs"); const a = process.argv.slice(2);
if (a[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }
fs.appendFileSync(${JSON.stringify(runs)}, JSON.stringify({ a, cfg: process.env.CLAUDE_CONFIG_DIR ?? null, key: process.env.ANTHROPIC_API_KEY ?? null, tok: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? null, cwd: process.cwd() }) + "\\n");
const mode = fs.readFileSync(${JSON.stringify(modeF)}, "utf8").trim();
// D74b Claude Code's answer for a sign-in without a plan view (a portable token always; "nosignin": the config folder's own too)
const cost = "Estimated cost:        $0.0000\\nTotal duration (API):  0s\\nUsage:                 0 input, 0 output";
if (process.env.CLAUDE_CODE_OAUTH_TOKEN || mode === "nosignin") { console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, total_cost_usd: 0, result: cost })); process.exit(0); }
if (mode === "hang") await Bun.sleep(3600_000);
if (mode === "text") { console.log("Usage: claude [options]"); process.exit(1); }
await Bun.sleep(150);
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: mode === "error", total_cost_usd: 0, result: fs.readFileSync(${JSON.stringify(resF)}, "utf8") }));`);
  // a reset time as Claude Code writes it: "Jan 5, 3:30pm (America/New_York)"
  const fmt = (t: number, tz: string, dateToo = true) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    const hm = `${p.hour}${p.minute === "00" ? "" : ":" + p.minute}${String(p.dayPeriod).toLowerCase()}`;
    return `${dateToo ? `${p.month} ${p.day}, ` : ""}${hm} (${tz})`;
  };
  const min = (t: number) => Math.floor(t / 60000) * 60000;
  const now0 = Date.now(), r5 = min(now0 + 2 * 3600e3), rW = min(now0 + 3 * 86400e3) - (min(now0 + 3 * 86400e3) % 3600e3), rF = min(now0 + 5 * 86400e3);
  const good = `You are currently using your subscription to power your Claude Code usage\n\nCurrent session: 10% used · 3h 0m of 5h · resets ${fmt(r5, "America/New_York")}\nCurrent week (all models): 50% used · day 4 of 7 · resets ${fmt(rW, "America/New_York")}\nCurrent week (Fable): 100% used · resets ${fmt(rF, "America/New_York")}\n\nLast 24h · 100 requests · 1 session\n  50%  Something`;
  const set = (mode: string, text = good) => { writeFileSync(modeF, mode); writeFileSync(resF, text); };
  { // Claude Code 2.1.346 added a middle part (time into the window) between "used" and "resets": new and old shapes
    // read the same; a middle part is tolerated only as the format note of server/usage-native.ts says
    const { parseUsageText: P } = await import(join(APAD_DIR, "server", "usage-native.ts"));
    const r5s = fmt(r5, "America/New_York"), rWs = fmt(rW, "America/New_York");
    const read = (t: string) => { const r = P(t, now0); return r.ok ? `${r.usage.fiveHour?.pct}@${r.usage.fiveHour?.resetsAt}/${r.usage.sevenDay?.pct}@${r.usage.sevenDay?.resetsAt}` : "refused"; };
    const want = `10@${r5}/50@${rW}`;
    const shapes = { new: `Current session: 10% used · 3h 0m of 5h · resets ${r5s}\nCurrent week (all models): 50% used · day 4 of 7 · resets ${rWs}`,
      old: `Current session: 10% used · resets ${r5s}\nCurrent week (all models): 50% used · resets ${rWs}` };
    const got = Object.entries(shapes).map(([k, t]) => `${k}=${read(t)}`);
    check("native usage: the session and week lines of Claude Code 2.1.346 (\"N% used · 3h 0m of 5h · resets …\", \"· day 4 of 7 ·\") and the older shape read the same",
      got.every((g) => g.endsWith("=" + want)), got.join(" "));
    const week = `\nCurrent week (all models): 50% used · resets ${rWs}`;
    const intoOf = (t: string) => { const r = P(t, now0); return r.ok ? [r.usage.fiveHour, r.usage.sevenDay].map((w: any) => (w?.into ? `${w.into.text}@${w.into.at === now0}` : "-")).join("/") : "refused"; };
    const mid = (m: string) => intoOf(`Current session: 10% used · ${m} · resets ${r5s}${week}`);
    const gi = [intoOf(shapes.new), intoOf(shapes.old), mid("45m of 5h"), mid("1d 2h of 7d"), mid("about half"), mid("3h 0m")];
    check("native usage: the time into the window is kept word for word with its time; absent in the older shape; any other middle text is read past",
      gi.join(" ") === "3h 0m of 5h@true/day 4 of 7@true -/- 45m of 5h@true/- 1d 2h of 7d@true/- -/- -/-", gi.join(" "));
    { // a status line's newer numbers keep it while the window is the same one (its reset did not move), not in the next window
      const { UsageStore: US } = await import(join(APAD_DIR, "server", "usage.ts")), sd = join(d, "st-into"), us = new US(sd, () => "subscription");
      const r = P(shapes.new, now0); if (r.ok) us.setNative(r.usage, now0);
      const line = (reset: number, t: number) => { const f = us.file("s1"); writeFileSync(f, JSON.stringify({ rate_limits: { five_hour: { used_percentage: 11, resets_at: reset / 1000 }, seven_day: { used_percentage: 51, resets_at: rW / 1000 } } })); require("node:fs").utimesSync(f, new Date(t), new Date(t)); us.poll("s1"); return `${us.account?.fiveHour?.pct}:${us.account?.fiveHour?.into?.text ?? "-"}`; };
      const same = line(r5, now0 + 60e3), next = line(r5 + 5 * 3600e3, now0 + 120e3), old = P(shapes.old, now0); if (old.ok) us.setNative(old.usage, now0);
      check("native usage: a session's newer numbers keep the time into the same window, a new window or an answer without it has none",
        same === "11:3h 0m of 5h" && next === "11:-" && !us.account?.sevenDay?.into, JSON.stringify({ same, next, week: us.account?.sevenDay }));
    }
    const badMid = [`10% used · 3h 0m of 5h`, `10% used · 40% of 5h · resets ${r5s}`, `10% used · 3h · 0m · resets ${r5s}`, `10% used · resets 3pm · resets ${r5s}`,
      `10% used · ${"x".repeat(41)} · resets ${r5s}`, `10% used ·  · resets ${r5s}`, `10% used · (3h) · resets ${r5s}`, `10% used · 3h 0m of 5h · resets soon`];
    const v = badMid.map((b) => read(`Current session: ${b}${week}`));
    check("native usage: a bad middle part (no reset after it, a percentage, two parts, a second reset, too long, empty, brackets, an unread reset) is refused",
      v.every((x) => x === "refused"), v.join(" "));
  }
  const usageRuns = () => { try { return readFileSync(runs, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.a[0] === "-p"); } catch { return []; } }; // not the server's checks of Claude Code
  const nRuns = () => usageRuns().length, lastRun = () => usageRuns().pop() ?? null;
  set("ok");
  const cfgN = cfgFile("native.md", `${process.execPath} ${fakeU}`, `- config_dir: ${ccfgN}\n`);
  // the product's own timeout for a `/usage` run (30 s): a stand-in that answers is never cut off however slow this
  // machine is; only the no-answer case below runs on a server with a short one, where any answer counts as none
  const env = { APAD_NATIVE_USAGE: "on", APAD_NATIVE_GAP_MS: "0", APAD_NATIVE_TICK_MS: "200", ANTHROPIC_API_KEY: "fake-inherited-key-native" };
  const RUN_END = 35000; // a run ends by itself within the product's timeout; waiting that long is a hang guard, not a speed limit
  const s = await startServer(cfgN, join(d, "st"), env);
  const H = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
  const get = async () => (await fetch(`${s.base}/api/usage`, { headers: H })).json() as any;
  const click = () => fetch(`${s.base}/api/usage/refresh`, { method: "POST", headers: H }).then((r) => r.status);
  try {
    await Bun.sleep(700);
    check("native usage: no portal connected → no background run", nRuns() === 0, String(nRuns()));
    const c1 = await Promise.all([click(), click(), click()]);
    const ok1 = await until2(async () => (await get()).native?.state === "ok", RUN_END);
    const u1 = await get(), r1 = lastRun();
    check("native usage: a click runs `claude -p /usage` once (three clicks during a run → one run), with APAD's command, config dir and no API key",
      c1.every((c) => c === 200) && ok1 && nRuns() === 1 && JSON.stringify(r1?.a) === JSON.stringify(["-p", "/usage", "--output-format", "json", "--no-session-persistence"])
      && r1?.cfg === ccfgN && r1?.key === null && !!r1?.cwd && r1.cwd !== APAD_DIR, JSON.stringify({ c1, n: nRuns(), r1, st: u1.native }));
    const a = u1.account ?? {};
    check("native usage: 5h, week and per-model windows with absolute reset times from the zone name",
      a.from === "native" && a.fiveHour?.pct === 10 && a.fiveHour?.resetsAt === r5 && a.sevenDay?.pct === 50 && a.sevenDay?.resetsAt === rW
      && a.models?.length === 1 && a.models[0].name === "Fable" && a.models[0].pct === 100 && a.models[0].resetsAt === rF, JSON.stringify(a));
    // odd but valid: no reset at 0 %, "only" in a model name, a time without a date, another zone
    set("ok", `Current session: 0% used\nCurrent week (all models): 12.5% used · resets ${fmt(min(now0 + 3600e3 * 20), "UTC", false)}\nCurrent week (Sonnet only): 4% used · resets ${fmt(rF, "Asia/Tokyo")}\n`);
    await click();
    const ok2 = await until2(async () => (await get()).account?.sevenDay?.pct === 12.5, RUN_END), a2 = (await get()).account;
    check("native usage: odd formats (no reset, a time without a date, \"Sonnet only\", other zones) parse right", ok2 && a2.fiveHour?.pct === 0 && a2.fiveHour.resetsAt === null
      && a2.sevenDay.resetsAt === min(now0 + 3600e3 * 20) && a2.models?.[0]?.name === "Sonnet" && a2.models[0].resetsAt === rF, JSON.stringify(a2));
    // unknown formats: "unavailable", the numbers stay those of the last good answer (with their time), never a guess
    const bads = ["Current session: lots used", "Current session: 3% used · resets Jan 5, 3:30pm (Mars/Olympus)", `Current session: 140% used`, `Current session: 3% used · resets ${fmt(rF, "America/New_York")}`, "Nothing to see here", ""];
    const verdicts: string[] = [];
    for (const b of bads) {
      set("ok", b); const before = nRuns(); await click();
      await until2(async () => nRuns() > before && (await get()).native?.state !== "running", RUN_END);
      const u = await get(); verdicts.push(`${u.native?.state}:${u.account?.sevenDay?.pct}`);
    }
    check("native usage: unknown or implausible answers → unavailable, the last good numbers kept as they were", verdicts.every((v) => v === "unavailable:12.5"), verdicts.join(" "));
    const u3 = await get();
    check("native usage: after a failure the next background run waits (backoff)", typeof u3.native?.next === "number" && u3.native.next > Date.now() + 30e3, JSON.stringify(u3.native));
    set("text"); const before = nRuns(); await click();
    await until2(async () => nRuns() > before && (await get()).native?.state !== "running", RUN_END);
    const u4 = await get();
    check("native usage: not JSON → failed with a plain reason", u4.native?.state === "failed" && /not JSON/.test(u4.native.why), JSON.stringify(u4.native));
    set("ok");
  } finally { await stopServer(s); }
  { // no answer: a server whose timeout is 1.5 s; the stand-in never answers, so a slow start of it changes nothing
    const s5 = await startServer(cfgN, join(d, "st5"), { ...env, APAD_NATIVE_TIMEOUT_MS: "1500" });
    const H5 = { authorization: `Bearer ${s5.token}` }, get5 = async () => (await fetch(`${s5.base}/api/usage`, { headers: H5 })).json() as any;
    try {
      set("hang"); const before = nRuns();
      await fetch(`${s5.base}/api/usage/refresh`, { method: "POST", headers: H5 });
      await until2(async () => nRuns() > before && (await get5()).native?.state !== "running", RUN_END);
      const u5 = await get5(); // the stand-in never answers: only the timeout ends it
      check("native usage: no answer within the timeout → failed with a plain reason, the stand-in ended", u5.native?.state === "failed" && /did not answer/.test(u5.native.why), JSON.stringify(u5.native));
    } finally { await stopServer(s5); set("ok"); }
  }
  const s2 = await startServer(cfgN, join(d, "st2"), env);
  try {
    const before = nRuns();
    await Bun.sleep(800);
    const idle = nRuns() === before;
    const ev = new Viewer(`ws://${s2.host}/ws/events?token=${encodeURIComponent(s2.token)}`); await ev.ready();
    const auto = await until(() => ev.msgs.some((m) => m.type === "usage" && m.usage?.native?.state === "ok" && m.usage?.account?.models?.[0]?.name === "Fable"), RUN_END);
    const once = nRuns() === before + 1;
    await Bun.sleep(800); // fresh data: no second run
    check("native usage: a connected portal starts a background run when the data is old, pushes the result, and does not repeat it while fresh", idle && auto && once && nRuns() === before + 1, JSON.stringify({ idle, auto, once, n: nRuns() - before }));
    ev.close();
  } finally { await stopServer(s2); }
  { // D74b a portable sign-in token (oauth_token) cannot see plan limits: Claude Code answers with the cost summary →
    // asked again with the config folder's own sign-in; later runs skip the token at once; neither → a plain reason
    const cfgT = cfgFile("native-tok.md", `${process.execPath} ${fakeU}`, `- config_dir: ${ccfgN}\n- oauth_token: sk-ant-oat01-fake-${"t".repeat(24)}\n`);
    const s4 = await startServer(cfgT, join(d, "st4"), env);
    const H4 = { authorization: `Bearer ${s4.token}` }, get4 = async () => (await fetch(`${s4.base}/api/usage`, { headers: H4 })).json() as any;
    const click4 = () => fetch(`${s4.base}/api/usage/refresh`, { method: "POST", headers: H4 });
    try {
      set("ok"); let before = nRuns(); await click4();
      const ok = await until2(async () => (await get4()).native?.state === "ok", RUN_END);
      const first = usageRuns().slice(before).map((r) => !!r.tok);
      before = nRuns(); await click4();
      await until2(async () => nRuns() > before && (await get4()).native?.state !== "running", RUN_END);
      const second = usageRuns().slice(before).map((r) => !!r.tok), a = (await get4()).account;
      check("native usage: with a portable sign-in token the cost-only answer is asked again without the token (plan numbers), and later runs skip it",
        ok && JSON.stringify(first) === "[true,false]" && JSON.stringify(second) === "[false]" && a?.sevenDay?.pct === 50 && a?.from === "native", JSON.stringify({ ok, first, second, a }));
      set("nosignin"); before = nRuns(); await click4();
      await until2(async () => nRuns() > before && (await get4()).native?.state !== "running", RUN_END);
      const u = await get4();
      check("native usage: no sign-in that can see plan limits → state noplan (not an error to retry), the reason names the sign-in", u.native?.state === "noplan" && /doesn't report plan usage/.test(u.native.why), JSON.stringify(u.native));
    } finally { await stopServer(s4); set("ok"); }
  }
  // an API key in the settings: plan limits do not apply, `/usage` is never run
  const cfgK = cfgFile("native-key.md", `${process.execPath} ${fakeU}`, `- config_dir: ${ccfgN}\n- api_key: sk-ant-api03-fake-${"n".repeat(24)}\n`);
  const s3 = await startServer(cfgK, join(d, "st3"), env);
  try {
    const before = nRuns();
    const r = await (await fetch(`${s3.base}/api/usage/refresh`, { method: "POST", headers: { authorization: `Bearer ${s3.token}` } })).json() as any;
    await Bun.sleep(600);
    const u = await (await fetch(`${s3.base}/api/usage`, { headers: { authorization: `Bearer ${s3.token}` } })).json() as any;
    check("native usage: with an API key in the settings it never runs (state off)", nRuns() === before && u.native?.state === "off" && r.billing === "api", JSON.stringify(u.native));
  } finally { await stopServer(s3); }
}

// ================= R12: missing / old / broken Claude Code (fake family) + a fresh config dir with the real binary =================
async function r12() {
  const fs = require("node:fs");
  const base = join(tmp, "r12"); mkdirSync(base, { recursive: true });
  await fakeBuilt;
  const CL = await import(join(APAD_DIR, "server", "claude.ts"));
  const { loadConfig } = await import(join(APAD_DIR, "server", "config.ts"));
  const ALL = ["--settings", "--session-id", "-r, --resume", "-c, --continue", "--append-system-prompt[-file]", "--append-system-prompt", "--allowedTools", "--disallowedTools", "--setting-sources", "--strict-mcp-config", "--remote-control [name]"];
  // fake claude: answers --version / --help / auth status; on a normal launch prints its argv; behaviour knobs baked in
  let fake = (name: string, o: { flags?: string[]; cmds?: string[]; auth?: string; hang?: boolean; exitAtOnce?: boolean; eatFlags?: boolean; eatLaunch?: boolean; eatRc?: boolean; exec?: boolean; version?: string } = {}) => {
    const f = join(base, name);
    const help = `Usage: claude [options]\\nOptions:\\n${(o.flags ?? ALL).map((x) => "  " + x).join("\\n")}\\nCommands:\\n${(o.cmds ?? ["setup-token", "auth", "agents"]).map((x) => "  " + x).join("\\n")}`;
    writeFileSync(f, `#!/bin/bash
${o.hang ? 'exec sleep 600' : ''}
${(o as any).hangChild ? `sleep 601 & echo $! > '${join(base, "grandchild.pid")}'; wait` : ''}
${o.eatFlags ? 'case "$1" in --settings|--session-id|--append-system-prompt-file|--allowedTools) echo "error: unknown option $1" >&2; exit 2;; esac' : ''}
${o.eatLaunch ? 'for a in "$@"; do case "$a" in --continue|--resume) echo "error: unknown option $a" >&2; exit 2;; esac; done' : ''}
${o.eatRc ? 'for a in "$@"; do [ "$a" = --remote-control ] && { echo "error: unknown option \'--remote-control\'" >&2; exit 1; }; done' : ''}
for a in "$@"; do [ "$a" = --version ] && { echo "${o.version ?? "2.1.325"} (Claude Code)"; exit 0; }; done
case "$1" in
  --help) ${(o as any).hangHelp ? "exec sleep 600" : ""}
    printf '${help}\\n'; exit 0;;
  auth) ${(o as any).authHangOnce ? `[ -e '${join(base, name + ".once")}' ] || { touch '${join(base, name + ".once")}'; exec sleep 600; }` : ''}
    echo '${o.auth ?? '{"loggedIn":true,"authMethod":"claude.ai"}'}'; exit 0;;
esac
${o.exitAtOnce ? 'echo "Error: something is wrong with this Claude Code"; exit 1' : ''}
echo "FAKEARGV:$*"; exec cat > /dev/null
`);
    if (o.exec !== false) fs.chmodSync(f, 0o755);
    return f;
  };
  // Windows: the same fake family as real programs (claude.exe is a native .exe): one compiled fake, hard-linked
  // per variant, its knobs in <name>.json next to it; "not runnable" = a text file named .exe
  const fakeLinux = fake;
  let fakeExe = "";
  const fakeW = (name: string, o: Parameters<typeof fakeLinux>[1] = {}) => {
    if (!fakeExe) {
      fakeExe = FAKE_EXE;
    }
    const f = join(base, `${name}.exe`);
    if (o.exec === false) writeFileSync(f, "this is not a program\n");
    else { try { fs.linkSync(fakeExe, f); } catch { fs.copyFileSync(fakeExe, f); } }
    const help = `Usage: claude [options]\nOptions:\n${(o.flags ?? ALL).map((x) => "  " + x).join("\n")}\nCommands:\n${(o.cmds ?? ["setup-token", "auth", "agents"]).map((x) => "  " + x).join("\n")}`;
    writeFileSync(join(base, `${name}.json`), JSON.stringify({ ...o, help }));
    return f;
  };
  if (WINS || process.env.APAD_TEST_FAKEW) fake = fakeW; // APAD_TEST_FAKEW=1: try the Windows fakes on Linux
  const cfgWith = (command: string, extra = "") => { const f = join(base, `cfg-${Math.random().toString(36).slice(2)}.md`); writeFileSync(f, `## Projects\n- root: ${root}\n## Claude\n- command: ${command}\n${extra}`); return loadConfig(f); };
  const env: Record<string, string> = { PATH: process.env.PATH!, HOME: join(base, "home"), ...(WINS ? { USERPROFILE: join(base, "home"), SystemRoot: process.env.SystemRoot ?? "C:\\Windows" } : {}) }; mkdirSync(env.HOME, { recursive: true });
  const P = (c: any, timeoutMs?: number) => CL.probeClaude(c, env, { timeoutMs }); // a limit only for a stand-in that never answers
  const T0 = performance.now(); const lap = (n: string) => log(`    r12 ${n}: ${((performance.now() - T0) / 1000).toFixed(1)}s`);
  const missing = await P(cfgWith(join(base, "nope", "claude")));
  const notexec = await P(cfgWith(fake("noexec", { exec: false })));
  const hcP = WINS ? Promise.resolve(null) : P(cfgWith(fake("hangs-child", { hangChild: true } as any)), 1500);
  const hangs = await P(cfgWith(fake("hangs", { hang: true })), 1500); await hcP;
  if (!WINS) { // QG-09: a timed-out probe takes its grandchildren down too
    const gp = Number(readFileSync(join(base, "grandchild.pid"), "utf8").trim() || 0);
    check("probe timeout ends the whole process tree (no orphaned grandchild) (QG-09)", gp > 0 && await until(() => !alive(gp)), String(gp)); // ended, not "already gone at this instant": a killed process is there until the system has taken it away
  }
  if (!WINS) { // a check still running when the server stops ends with it (otherwise it could later write into the login folder of a folder that has moved)
    rmSync(join(base, "grandchild.pid"), { force: true });
    const cfS = join(base, "stop-probe.md"); writeFileSync(cfS, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: ${fake("hangs-child-2", { hangChild: true } as any)}\n`);
    const sS = await startServer(cfS, join(base, "st-stop-probe"), { APAD_PROBE_CAPS: "on" });
    const gpOf = () => { try { return Number(readFileSync(join(base, "grandchild.pid"), "utf8").trim() || 0); } catch { return 0; } };
    const started = await until(() => gpOf() > 0, 6000), gp2 = gpOf();
    await stopServer(sS);
    check("stop: a check of Claude Code still running ends with the server (nothing left to write into the login folder later)", started && gp2 > 0 && await until(() => !alive(gp2), 2000), `started ${started} pid ${gp2} alive ${gp2 ? alive(gp2) : "-"}`);
  }
  lap("before good"); const good = await P(cfgWith(fake("good"))); lap("good");
  { // D63a: a computer without Claude Code gets it by itself — missing → the installer task (a stand-in here) → found
    // in <home>/.local/bin → usable, in one server run and without a click
    const hI = join(base, "home-install"), binI = join(hI, ".local", "bin"); mkdirSync(hI, { recursive: true });
    const src = fake("installed"), exe = WINS ? "claude.exe" : "claude";
    const inst = join(base, "stand-in-installer.ts");
    writeFileSync(inst, `const fs = require("node:fs"), p = require("node:path"); const bin = ${JSON.stringify(binI)}; fs.mkdirSync(bin, { recursive: true });
fs.copyFileSync(${JSON.stringify(src)}, p.join(bin, ${JSON.stringify(exe)})); ${WINS ? `fs.copyFileSync(${JSON.stringify(src.replace(/\.exe$/, ".json"))}, p.join(bin, "claude.json"));` : `fs.chmodSync(p.join(bin, "claude"), 0o755);`}
console.log("stand-in installer: claude placed");`);
    const pk = WINS ? "Path" : "PATH", sepP = WINS ? ";" : ":"; // Windows keeps it as Path: a PATH key beside it would not count
    const noClaude = (process.env.PATH ?? "").split(sepP).filter((d) => d && !existsSync(join(d, exe)) && !existsSync(join(d, "claude.cmd"))).join(sepP);
    const cfI = join(base, "auto-install.md"); writeFileSync(cfI, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n`); // default command: claude
    { // D2: outside a test run (no APAD_TEST=1) the installer stand-in is ignored — nothing is installed, nothing runs
      const s0 = await startServer(cfI, join(base, "st-auto-install-off"), { [pk]: noClaude, HOME: hI, USERPROFILE: hI, LOCALAPPDATA: join(hI, "AppData", "Local"), APPDATA: join(hI, "AppData", "Roaming"), APAD_TEST_CLAUDE_INSTALLER: inst, APAD_PROBE_CAPS: "on", APAD_TEST: "" });
      const H0 = { headers: { authorization: `Bearer ${s0.token}` } };
      let st0: any = null; await until2(async () => { try { st0 = await (await fetch(`${s0.base}/api/claude?fresh=1`, H0)).json(); } catch {} return st0?.state === "missing"; }, WINS ? 30000 : 10000);
      await Bun.sleep(1000);
      const t0 = JSON.stringify(await (await fetch(`${s0.base}/api/sessions`, H0)).json());
      await stopServer(s0);
      check("test switches are ignored outside a test run: APAD_TEST_CLAUDE_INSTALLER without APAD_TEST=1 runs no installer (D2)", st0?.state === "missing" && !t0.includes("install-claude") && !existsSync(join(binI, exe)), `${st0?.state} ${t0.slice(0, 200)}`);
    }
    const sI = await startServer(cfI, join(base, "st-auto-install"), { [pk]: noClaude, HOME: hI, USERPROFILE: hI, LOCALAPPDATA: join(hI, "AppData", "Local"), APPDATA: join(hI, "AppData", "Roaming"), APAD_TEST_CLAUDE_INSTALLER: inst, APAD_PROBE_CAPS: "on" });
    const cl = async () => { try { return await (await fetch(`${sI.base}/api/claude?fresh=1`, { headers: { authorization: `Bearer ${sI.token}` } })).json() as any; } catch { return null; } };
    let last: any = null; const okI = await until2(async () => { last = await cl(); return last?.state === "ok" && last?.usable === true; }, WINS ? 40000 : 15000);
    const tasks = await (await fetch(`${sI.base}/api/sessions`, { headers: { authorization: `Bearer ${sI.token}` } })).json() as any;
    const ranTask = JSON.stringify(tasks).includes("install-claude");
    await stopServer(sI);
    check("no Claude Code on this computer: APAD installs it by itself (installer task), finds it in the user's .local/bin and it is usable in the same run — no click (D63a)", okI && ranTask && existsSync(join(binI, exe)), JSON.stringify({ state: last?.state, usable: last?.usable, path: last?.path, ranTask }));
  }
  if (!WINS) { // a sign-in check that does not answer once (a slow start of Claude Code) is asked again before it counts as unknown
    const [once, noHelp] = await Promise.all([P(cfgWith(fake("auth-hang-once", { authHangOnce: true } as any)), 10_000), P(cfgWith(fake("help-hangs", { hangHelp: true } as any)), 10_000)]); // their other answers come long before
    check("probe: a Claude Code whose list of options does not come in time is slow, not one without those options (nothing to install or update)", noHelp.state === "hangs" && noHelp.reduced.length === 0 && noHelp.missingCaps.length === 0 && noHelp.rejected.length === 0, JSON.stringify([noHelp.state, noHelp.reduced, noHelp.rejected]));
    check("probe: a sign-in check that does not answer in time is asked once more, so one slow start does not make the sign-in unknown", once.state === "ok" && once.signIn.state === "machine", JSON.stringify(once.signIn));
  }
  check("probe: missing / not runnable / hangs / ok — plain details, no model request (R12)", missing.state === "missing" && /not installed/.test(missing.detail)
    && notexec.state === "not-runnable" && (WINS ? /cannot run|wrong kind|permission/ : /permission/).test(notexec.detail) && hangs.state === "hangs" && /is slow to answer/.test(hangs.detail) && good.state === "ok" && good.usable && good.missingCaps.length === 0,
    JSON.stringify([missing.state, notexec.state, hangs.state, `${hangs.detail}, path ${hangs.path}`, good.state, good.usable, good.signIn, good.configDirIssue]));
  // too old: each capability missing in turn → named effect
  const lacking: string[] = [];
  for (const [flag, cap] of [["--settings", "settings"], ["--session-id", "sessionId"], ["-r, --resume", "resume"], ["-c, --continue", "continue"], ["--allowedTools", "allowedTools"]] as const) {
    const pr = await P(cfgWith(fake(`old-${cap}`, { flags: ALL.filter((x) => x !== flag) })));
    if (!(pr.missingCaps.includes(cap) && pr.reduced.some((r: string) => r.includes(CL.CAP_EFFECT[cap])))) lacking.push(cap);
  }
  lap("old"); const noTok = await P(cfgWith(fake("old-cmds", { cmds: [] })));
  check("probe: an old Claude Code lacking each capability in turn → which APAD feature is affected (R12)", lacking.length === 0 && noTok.missingCaps.includes("setupToken") && noTok.missingCaps.includes("authStatus") && noTok.signIn.state === "unknown", lacking.join(","));
  const eat = await P(cfgWith(fake("eater", { eatFlags: true })));
  check("probe: a command wrapper that rejects APAD's options is detected (R12)", eat.state === "rejects-flags" && /does not accept APAD's options/.test(eat.detail), eat.detail);
  const eatL = await P(cfgWith(fake("eater-launch", { eatLaunch: true })));
  const fl = [CL.featuresLine(eat, ["my-wrapper"]), CL.featuresLine(eatL, ["my-wrapper"])];
  check("probe: a wrapper rejecting --continue/--resume is probed (no conversation); Check APAD's features row names the options, not \"too old\" (QH-05)", eatL.caps.continue === false && eatL.caps.resume === false && eatL.rejected.join(",") === "--continue,--resume"
    && fl.every((x: string) => /does not accept APAD's options \(--/.test(x) && !/too old|Update Claude/i.test(x)) && /--settings/.test(fl[0]) && /--continue, --resume/.test(fl[1]) && good.rejected.length === 0, JSON.stringify([eatL.state, eatL.rejected, fl]));
  const none = await P(cfgWith(fake("signedout", { auth: '{"loggedIn":false,"authMethod":"none"}' })));
  const exp = await P(cfgWith(fake("expired", { auth: '{"loggedIn":true,"authMethod":"claude.ai","loginExpiresAt":"2020-01-01T00:00:00Z"}' })));
  const tok = await P(cfgWith(fake("tok", { auth: '{"loggedIn":false}' }), "- oauth_token: sk-ant-oat01-fake-1234\n"));
  check("probe: not signed in / expired / portable token (validity only on the first request) distinguished (R12)", none.signIn.state === "none" && !none.usable && exp.signIn.state === "expired" && tok.signIn.state === "token" && /first request/.test(tok.signIn.note));
  // broken Claude settings + missing config dir + found elsewhere
  const cdir = join(base, "claudecfg"); mkdirSync(cdir, { recursive: true }); writeFileSync(join(cdir, "settings.json"), "{ not json");
  const br = await P(cfgWith(fake("good2"), `- config_dir: ${cdir}\n`));
  const nd = await P(cfgWith(fake("good3"), `- config_dir: ${join(base, "no-such-dir")}\n`));
  writeFileSync(join(base, "cfgdir-file"), "x");
  const fd8 = await P(cfgWith(fake("good5"), `- config_dir: ${join(base, "cfgdir-file")}\n`));
  check("config_dir that is a file is a Check APAD issue (QG-08)", /is a file, not a folder/.test(fd8.configDirIssue ?? "") && !fd8.usable, String(fd8.configDirIssue));
  const homeBin = join(env.HOME, ".local", "bin"), CN = WINS ? "claude.exe" : "claude"; mkdirSync(homeBin, { recursive: true }); fs.copyFileSync(fake("x"), join(homeBin, CN)); fs.chmodSync(join(homeBin, CN), 0o755); if (WINS) fs.copyFileSync(join(base, "x.json"), join(homeBin, "claude.json")); // the compiled fake's knobs
  const off = await CL.probeClaude(cfgWith("claude"), { ...env, PATH: WINS ? join(env.SystemRoot, "System32") : "/usr/bin:/bin" });
  { // slow is only the program the configured command reaches: one at a usual place that never answers leaves it missing, and is not offered
    const hS = join(base, "home-slow"), at = join(hS, ".local", "bin", CN); mkdirSync(join(hS, ".local", "bin"), { recursive: true }); fs.copyFileSync(fake("slow-there", { hang: true }), at); fs.chmodSync(at, 0o755); if (WINS) fs.copyFileSync(join(base, "slow-there.json"), join(hS, ".local", "bin", "claude.json"));
    const there = await CL.probeClaude(cfgWith(join(base, "nope", "claude")), { ...env, HOME: hS, USERPROFILE: hS }, { timeoutMs: 1500 }), named = await CL.probeClaude(cfgWith(at), { ...env, HOME: hS, USERPROFILE: hS }, { timeoutMs: 1500 });
    // (a computer may have a working one of its own outside any home folder: that one is offered)
    check("probe: a command that reaches nothing is missing, also when a Claude Code at a usual place does not answer in time, which is not offered; the same program as the configured command is slow", there.state === "missing" && there.path === null && !there.candidates.includes(at)
      && (there.candidates.length > 0 || (there.detail.startsWith("APAD is set to use `") && there.detail.includes(`which was not found. There is a Claude Code at ${at}, but it did not answer`))) && named.state === "hangs" && named.path === at, JSON.stringify([there.state, there.path, there.candidates, there.detail, named.state]));
  }
  check("probe: broken Claude settings reported (never edited), missing login folder, Claude Code found off the server's PATH (R12)", /^Claude Code cannot read its own settings file/.test(br.settingsIssue ?? "") && br.settingsFix?.fix === "apad:claude-settings" && br.usable
    && /does not exist/.test(nd.configDirIssue ?? "") && !nd.usable && off.state === "missing" && off.candidates[0] === join(homeBin, CN) && /was found at/.test(off.detail), JSON.stringify([br.usable, br.state, br.signIn, nd.usable, off.state, off.candidates, off.detail]));
  if (!WINS) { // E2E-20: ending a session ends its own processes only — a program it merely launched (the browser that
    // `claude setup-token` opens via xdg-open; the launcher exits, so it is no longer a descendant) keeps running
    const OS = await import(join(APAD_DIR, "server", "os.ts")), pf = join(base, "e2e20-orphan.pid");
    const lead = Bun.spawn(["setsid", "bash", "-c", `(sleep 300 & echo $! > ${pf}); exec sleep 300`], { stdout: "ignore", stderr: "ignore" });
    await until(async () => !(!(existsSync(pf) && readFileSync(pf, "utf8").trim())));
    const orphan = Number(readFileSync(pf, "utf8").trim()), alive = (p: number) => { try { process.kill(p, 0); return true; } catch { return false; } };
    await OS.killTreeAsync(lead.pid); await Promise.race([lead.exited, Bun.sleep(2000)]);
    const kept = alive(orphan), leaderGone = lead.exitCode !== null || lead.signalCode != null;
    try { process.kill(orphan, "SIGKILL"); } catch {} try { process.kill(-lead.pid, "SIGKILL"); } catch {}
    check("ending a session leaves a program it only launched (a browser) running, and ends its own processes", kept && leaderGone, JSON.stringify({ kept, leaderGone, orphan }));
  }
  { // a process number is given out again (on Windows after about a hundred starts): whoever has it by now is never ended
    const OS = await import(join(APAD_DIR, "server", "os.ts")), idle = () => Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 3600000)"], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true } as any);
    const a = idle(), b = idle(), mine = new OwnPids(); mine.add(a.pid); mine.add(b.pid); const mark = OS.bornMark(a.pid), other = `${mark}0`;
    OS.killTree(a.pid, true, other); const spared = await never(() => a.exitCode !== null || a.signalCode !== null, 500) && alive(a.pid) && !OS.sameProcess(a.pid, other) && !OS.sameProcess(a.pid, "");
    OS.killTree(a.pid, true, mark); const ended = await until(() => !alive(a.pid)); mine.end(); const last = await until(() => !alive(b.pid));
    check("ending a process by its number: only while it is still the same one; a later program with that number is left alone", !!mark && spared && ended && last, JSON.stringify({ mark, spared, ended, last }));
  }
  { // E2E-11: Claude Code installed while APAD runs lands in <home>/.local/bin, which the server's PATH lacks — sessions and the probe reach it anyway
    const SS = await import(join(APAD_DIR, "server", "sessions.ts"));
    // process.env is shared with the phases running in parallel: changed and put back with no await in between
    const sv = { PATH: process.env.PATH, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    let ce: Record<string, string>;
    try { process.env.PATH = WINS ? join(env.SystemRoot, "System32") : "/usr/bin:/bin"; process.env.HOME = env.HOME; process.env.USERPROFILE = env.HOME; ce = SS.childEnv(cfgWith("claude")); }
    finally { for (const [k, v] of Object.entries(sv)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    const fresh = await CL.probeClaude(cfgWith("claude"), ce);
    check("a Claude Code installed into the official place after APAD started is reached without any click (child PATH gets <home>/.local/bin)", fresh.state !== "missing" && fresh.path === join(homeBin, CN), JSON.stringify([fresh.state, fresh.path, fresh.detail]));
    if (WINS) { // E2E-22: the Python APAD installed for the user is on every session's PATH (the helper runs the playbook's check with it)
      const la = join(base, "localappdata"), pyDir = join(la, "Programs", "apad-python"); mkdirSync(pyDir, { recursive: true }); writeFileSync(join(pyDir, "python.exe"), "");
      const sv2 = process.env.LOCALAPPDATA; let ce2: Record<string, string>;
      try { process.env.LOCALAPPDATA = la; ce2 = SS.childEnv(cfgWith("claude")); } finally { if (sv2 === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = sv2; }
      const pth = Object.entries(ce2).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? "";
      check("sessions find the Python APAD installed (its folder on their PATH)", pth.toLowerCase().split(";").includes(pyDir.toLowerCase()), pth);
    }
  }

  lap("probes done");
  // server: reduced mode (old Claude Code), quick exit + retry without APAD's extras, "use this one"
  const old = fake("srv-old", { flags: ALL.filter((x) => x !== "--settings" && x !== "--session-id") });
  const cf = join(base, "srv.md"); writeFileSync(cf, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: ${old}\n`);
  const s = await startServer(cf, join(base, "st"), { APAD_PROBE_CAPS: "on", APAD_TEST_QUICK_FILE: (writeFileSync(join(base, "quick-ms"), "3600000"), join(base, "quick-ms")) });
  const H = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
  const get = async (p: string) => (await fetch(`${s.base}${p}`, { headers: H })).json() as any;
  const post = async (p: string, b: unknown = {}) => { const r = await fetch(`${s.base}${p}`, { method: "POST", headers: H, body: JSON.stringify(b) }); const j = await r.json() as any; if (j.session?.pid) spawnedPids.add(j.session.pid); return { status: r.status, j }; };
  const cs = await get("/api/claude?fresh=1");
  const se = (await post("/api/sessions", { path: proj })).j.session;
  const v = new Viewer(`ws://${s.host}/ws/${se.id}?token=${encodeURIComponent(s.token)}`); await v.ready(); await v.wait("FAKEARGV:"); await v.close();
  const info = (await get("/api/sessions")).sessions.find((x: any) => x.id === se.id);
  check("old Claude Code: sessions still launch without the unsupported flags, the portal is told what is reduced (R12)", cs.usable && cs.reduced.some((r: string) => /usage numbers/.test(r)) && !/--settings|--session-id/.test(v.text) && info.dropped.includes("usage capture"), JSON.stringify({ red: cs.reduced, d: info.dropped }));
  // QG-10: Health's promise for a Claude Code without --session-id = what the ended session actually offers
  await post(`/api/sessions/${se.id}/kill`);
  let ended: any = null; await until(async () => !(!(ended = (await get("/api/sessions")).sessions.find((x: any) => x.id === se.id && x.state === "ended"))));
  const promise = cs.reduced.find((r: string) => r.includes("conversation id")) ?? "";
  const listed = /<h2 id="proj-past-h">History /.test(readFileSync(join(APAD_DIR, "web", "index.html"), "utf8")), TO = /the project's page lists its past sessions under History/;
  check("no --session-id: Check APAD's Resume promise matches the ended session (no id → not resumable, both point to the list on the project's page) (QG-10)", !!ended && ended.canResume === false && TO.test(ended.resumeWhy ?? "") && TO.test(promise) && !/falls back/.test(promise) && listed,
    JSON.stringify({ ended: ended && [ended.canResume, ended.resumeWhy], promise }));
  // QG-04: the Settings helper never starts without its safeguards
  const noDeny = fake("no-deny", { flags: ALL.filter((x) => x !== "--disallowedTools") });
  writeFileSync(cf, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: ${noDeny}\n`);
  await until(async () => !(!((await get("/api/claude")).missingCaps ?? []).includes("disallowedTools")));
  const hq = await post("/api/helper", { cols: 100, rows: 30 });
  check("Settings helper refused (not started) when Claude Code cannot give it its deny list; the form is offered (QG-04)", hq.status === 409 && /was not started/.test(hq.j.error) && /Settings form/.test(hq.j.error) && !hq.j.session, JSON.stringify(hq.j));
  // argv never through a shell: awkward extra arguments reach Claude Code byte for byte (Windows quoting, R11)
  const goodS = fakeW("argv-good"); // the compiled fake on both systems (it prints its argv as JSON)
  writeFileSync(cf, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: ${goodS}\n`);
  await until(async () => !((await get("/api/info")).command !== goodS));
  const weirdArgs = ["a b", 'q"uote', "back\\slash\\", "%PATH%", "^&|<>", "ü日本", "it's", "$(touch PWNED3)"];
  const wa = (await post("/api/sessions", { path: proj, args: weirdArgs })).j.session;
  let argvSeen: string[] = [];
  const argvFile = goodS.replace(/\.exe$/i, ".argv.json");
  if (wa) await until(() => { try { argvSeen = JSON.parse(readFileSync(argvFile, "utf8")); return true; } catch { return false; } }); // there and whole: it is seen before it is written
  check("extra arguments reach Claude Code exactly, never through a shell (spaces, quotes, backslashes, %VAR%, ^&|<>, non-ASCII)", weirdArgs.every((w) => argvSeen.includes(w)) && !existsSync(join(proj, "PWNED3")), JSON.stringify(argvSeen));
  // QG-05: a setup-token task's screen (it prints the token) is never written to disk, not even at shutdown
  const stt = (await post("/api/tasks/setup-token", { cols: 100, rows: 30 })).j.session;
  if (stt) { const tv = new Viewer(`ws://${s.host}/ws/${stt.id}?token=${encodeURIComponent(s.token)}`); await tv.ready(); await tv.wait("FAKEARGV:"); await tv.close(); }
  const secretId = stt?.id ?? "none";
  if (stt) { // E2E-21: a token task that ends before printing a token is marked (the portal then says the browser page is no longer valid)
    await post(`/api/sessions/${stt.id}/kill`, {});
    let x: any = null; await until(async () => !(!(x = (await get("/api/sessions")).sessions.find((y: any) => y.id === stt.id && y.state === "ended"))));
    check("a token task that ended without printing a token is marked unfinished (no token text kept anywhere)", x?.tokenTask === "unfinished" && !JSON.stringify(x).includes("sk-ant"), JSON.stringify(x));
  }
  // D60: the claude-login task shows a sign-in link and code — its screen is never saved either
  const clt = (await post("/api/tasks/claude-login", { cols: 100, rows: 30 })).j.session;
  if (clt) await until(async () => !((await get("/api/sessions")).sessions.find((x: any) => x.id === clt.id)?.state !== "ended"));
  const loginId = clt?.id ?? "none";
  // R10-01: a Claude Code that lists --remote-control but refuses it → started again without it, by itself;
  // the session runs, says why, and later sessions of this run leave it out at once
  const rcEater = fake("rc-eater", { eatRc: true });
  writeFileSync(cf, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: ${rcEater}\n`);
  await until(async () => !((await get("/api/info")).command !== rcEater));
  const r1 = (await post("/api/sessions", { path: proj })).j.session;
  let r2: any = null; await until(async () => !(!(r2 = (await get("/api/sessions")).sessions.find((x: any) => x.retryOf === r1?.id))));
  await Bun.sleep((WINS ? 8000 : 4000) + 900);
  const r2now = (await get("/api/sessions")).sessions.find((x: any) => x.id === r2?.id);
  const r3 = (await post("/api/sessions", { path: proj })).j.session;
  check("remote control refused by this Claude Code: the session is started again without it by itself and runs, the chip says why; the next session leaves it out at once (R10-01)",
    r1?.rc?.on === true && !!r2 && r2now?.running === true && r2now.rc?.on === false && /stopped right away/.test(r2now.rc.why) && !(await get("/api/sessions")).sessions.some((x: any) => x.id === r1.id)
    && r3?.rc?.on === false && r3.running, JSON.stringify({ r1: r1?.rc, r2: r2now && { running: r2now.running, rc: r2now.rc }, r3: r3?.rc }));
  for (const x of [r2, r3]) if (x) await fetch(`${s.base}/api/sessions/${x.id}`, { method: "DELETE", headers: H });
  const qe = fake("quick", { exitAtOnce: true });
  writeFileSync(cf, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: ${qe}\n`);
  await until(async () => !((await get("/api/info")).command !== qe));
  let q = (await post("/api/sessions", { path: proj })).j.session;
  let qi: any = null; // (it may first be started again without Remote Control, by itself: the last one counts)
  for (let i = 0; i < 900 && q; i++) {
    const all = (await get("/api/sessions")).sessions as any[], next = all.find((x: any) => x.retryOf === q.id);
    if (next) { q = next; continue; }
    if ((qi = all.find((x: any) => x.id === q.id && x.state === "ended")) && !qi.rc?.on) break;
    await Bun.sleep(100);
  }
  const rr = await post(`/api/sessions/${q.id}/retry-reduced`, { cols: 100, rows: 30 });
  check("a session that stops right away: marked, output kept, one retry without APAD's extras (R12)", qi?.quickExit === true && qi.hasScreen && rr.status === 201 && rr.j.session.reduced === true, JSON.stringify(qi));
  let rr2: any = null;
  if (rr.j.session) { await until(async () => !((await get("/api/sessions")).sessions.find((x: any) => x.id === rr.j.session.id)?.state !== "ended")); rr2 = await post(`/api/sessions/${rr.j.session.id}/retry-reduced`, {}); }
  // session-deny-personal: a project that is another APAD folder (its PERSONAL marker) is guarded — its rules in every
  // session's guard, and a retry without APAD's extras (which drops the guard) is refused there (non-droppable)
  const flaggedP = join(root, "other apad"); mkdirSync(join(flaggedP, "PERSONAL"), { recursive: true }); writeFileSync(join(flaggedP, "PERSONAL", ".apad-personal"), '{"format":1}\n');
  const pvF = (await post("/api/sessions/preview", { path: flaggedP, mode: "new" })).j;
  let qf = (await post("/api/sessions", { path: flaggedP })).j.session;
  // D95: a session that stops right away with Remote Control asked for is started again without it, by itself
  // (this stand-in stops at once either way): the reduced retry is offered on that last one
  let qfi: any = null;
  for (let i = 0; i < 900 && qf; i++) {
    const all = (await get("/api/sessions")).sessions as any[], next = all.find((x: any) => x.retryOf === qf.id);
    if (next) { qf = next; continue; }
    if ((qfi = all.find((x: any) => x.id === qf.id && x.state === "ended")) && !qfi.rc?.on) break;
    await Bun.sleep(100);
  }
  const rf = qf ? await post(`/api/sessions/${qf.id}/retry-reduced`, { cols: 100, rows: 30 }) : { status: 0, j: {} as any };
  check("session-deny-personal: another APAD folder among the projects is guarded (its PERSONAL in the rules); a retry without the guard is refused there (409, plain reason)",
    guardOf(pvF.argv ?? []).includes(`Read(${permOf(flaggedP)}/PERSONAL/**)`) && guardOf(pvF.argv ?? []).includes(`Read(${permOf(APAD_DIR)}/PERSONAL/**)`) && rf.status === 409 && /cannot take the rule that keeps your PERSONAL folder out of its reach/.test(rf.j.error ?? ""), JSON.stringify([guardOf(pvF.argv ?? []).length, rf.status, rf.j.error, qfi?.quickExit]));
  check("one retry only, enforced by the server (QG-14)", rr2?.status === 409 && /already is the retry/.test(rr2.j.error ?? ""), JSON.stringify(rr2?.j ?? null));
  await stopServer(s);
  check("setup-token task: its screen is never saved (no final screen, no snapshot) (QG-05)", secretId !== "none" && !existsSync(join(base, "st", "screens", `${secretId}.bin`)), secretId);
  check("claude-login-screen-not-saved: the sign-in task's screen (link + code) is never written to disk (D60)", loginId !== "none" && existsSync(join(base, "st", "screens")) && !existsSync(join(base, "st", "screens", `${loginId}.bin`)), loginId);

  lap("server done");
  // the real binary with a brand-new, empty config dir: no sign-in, no tokens — what does APAD see and show?
  const fresh = join(base, "fresh-cfg"); mkdirSync(fresh, { recursive: true });
  const real = Bun.which("claude");
  if (real) {
    const pf = await CL.probeClaude(cfgWith(real, `- config_dir: ${fresh}\n`), { ...env, PATH: process.env.PATH! });
    // its first-run screens wait on Claude Code's own requests to the internet: tools/real-claude-test.ts, at a release
    check("real Claude Code, empty config dir: probe = installed, not signed in or not known offline, first-run pending", pf.state === "ok" && /^(none|unknown)$/.test(pf.signIn.state) && pf.onboardingPending && !pf.usable,
      JSON.stringify({ st: pf.state, si: pf.signIn.state, why: pf.signIn.note, ob: pf.onboardingPending }));
  }
}

// ================= D60: PERSONAL/ — where(), ensurePersonal(), checkWrite(), old-folder paths =================
async function personal() {
  const fs = require("node:fs");
  const base = join(tmp, "personal ü"); mkdirSync(base, { recursive: true });
  let L: any = {}; try { L = await import(join(APAD_DIR, "server", "layout.ts")); } catch {}
  const mk = (name: string, parts: string[]) => { const d = join(base, name); mkdirSync(d, { recursive: true }); for (const p of parts) { const f = join(d, ...p.replace(/\/$/, "").split("/")); if (p.endsWith("/")) mkdirSync(f, { recursive: true }); else { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, `x ${p}\n`); } } return d; };
  // a block that throws is a failed check, never a fatal error of the whole run (other phases are still mid-way)
  const guard = async (n: string, f: () => Promise<void>) => { try { await f(); } catch (e) { check(`${n} ran to the end`, false, (e as Error).stack?.slice(0, 400) ?? String(e)); } };
  const rel = (d: string, p: string) => require("node:path").relative(d, p).split(require("node:path").sep).join("/");
  // layout-where: new / old / both / neither (+ half moved); backups, launch, work, update always under PERSONAL
  await guard("personal block 1", async () => {
    const cases: [string, string[], string, string, boolean, boolean][] = [
      ["neither", [], "PERSONAL/state", "PERSONAL/APAD.config.md", false, false],
      ["old", ["state/", "APAD.config.md"], "state", "APAD.config.md", true, true],
      ["new", ["PERSONAL/state/", "PERSONAL/APAD.config.md"], "PERSONAL/state", "PERSONAL/APAD.config.md", false, false],
      ["both", ["state/", "APAD.config.md", "PERSONAL/state/", "PERSONAL/APAD.config.md"], "PERSONAL/state", "PERSONAL/APAD.config.md", false, false],
      ["half", ["state/", "PERSONAL/APAD.config.md"], "state", "PERSONAL/APAD.config.md", true, false],
      ["state-file", ["state", "APAD.config.md/"], "PERSONAL/state", "PERSONAL/APAD.config.md", false, false],
    ];
    const bad: string[] = [];
    for (const [n, parts, st, cf, ls, lc] of cases) {
      const d = mk(`where-${n}`, parts);
      let w: any = null; try { w = L.where.fresh(d); } catch {}
      const ok = !!w && rel(d, w.state) === st && rel(d, w.config) === cf && w.legacyState === ls && w.legacyConfig === lc && rel(d, w.log) === `${st}/server.log`
        && ["backups", "launch", "work", "update"].every((k) => rel(d, w[k]) === `PERSONAL/${k}`);
      if (!ok) bad.push(`${n}: ${w ? JSON.stringify({ state: rel(d, w.state), config: rel(d, w.config), ls: w.legacyState, lc: w.legacyConfig, backups: rel(d, w.backups) }) : "no where()"}`);
    }
    check("layout-where: new / old / both / neither / half moved — state and settings where they are; backups, launch, work, update always under PERSONAL", bad.length === 0, bad.join(" | "));
  });
  // ensurePersonal: creates PERSONAL (+ launch, marker, README), private; a FILE named PERSONAL or in place of
  // PERSONAL/state is set aside (QF-01); `Personal/` on a case-sensitive drive; a read-only folder → the one text
  await guard("personal block 2", async () => {
    const bad: string[] = [];
    const d1 = mk("ep-fresh", []); const e1 = L.ensurePersonal?.(d1);
    const P1 = join(d1, "PERSONAL");
    if (e1 !== null || !fs.statSync(P1).isDirectory() || !existsSync(join(P1, "launch")) || !/"format":1/.test(readFileSync(join(P1, ".apad-personal"), "utf8")) || !/Do not share it/.test(readFileSync(join(P1, "README.txt"), "utf8"))) bad.push(`fresh: ${e1} ${existsSync(P1) ? fs.readdirSync(P1) : "-"}`);
    if (!WINS && (fs.statSync(P1).mode & 0o777) !== 0o700) bad.push(`mode ${(fs.statSync(P1).mode & 0o777).toString(8)}`);
    if (WINS) { const OS = await import(join(APAD_DIR, "server", "os.ts")); const o = OS.othersCanRead(P1); if (!Array.isArray(o) || o.length) bad.push(`ACL ${JSON.stringify(o)}`); }
    const d2 = mk("ep-file", ["PERSONAL"]); const e2 = L.ensurePersonal?.(d2);
    const kept2 = fs.readdirSync(d2).find((n: string) => n.startsWith("PERSONAL.not-a-folder-"));
    if (e2 !== null || !kept2 || readFileSync(join(d2, kept2), "utf8") !== "x PERSONAL\n" || !fs.statSync(join(d2, "PERSONAL")).isDirectory()) bad.push(`file PERSONAL: ${e2} ${fs.readdirSync(d2)}`);
    const d3 = mk("ep-statefile", ["PERSONAL/state"]); const e3 = L.ensurePersonal?.(d3);
    const bk = join(d3, "PERSONAL", "backups"), st3 = existsSync(bk) ? fs.readdirSync(bk) : [];
    if (e3 !== null || existsSync(join(d3, "PERSONAL", "state")) || st3.length !== 1 || readFileSync(join(bk, st3[0], "state"), "utf8") !== "x PERSONAL/state\n") bad.push(`file PERSONAL/state: ${e3} ${st3}`);
    const probe = join(base, "CaseProbe"); writeFileSync(probe, ""); const caseSensitive = !existsSync(join(base, "caseprobe"));
    if (caseSensitive) {
      const d4 = mk("ep-case", ["Personal/APAD.config.md"]); L.ensurePersonal?.(d4);
      if (!existsSync(join(d4, "PERSONAL", "APAD.config.md")) || existsSync(join(d4, "Personal"))) bad.push(`Personal/ → PERSONAL: ${fs.readdirSync(d4)}`);
      const d5 = mk("ep-case2", ["Personal/notes.md", "PERSONAL/APAD.config.md"]); L.ensurePersonal?.(d5);
      const b5 = join(d5, "PERSONAL", "backups"), s5 = existsSync(b5) ? fs.readdirSync(b5) : [];
      if (existsSync(join(d5, "Personal")) || !existsSync(join(d5, "PERSONAL", "APAD.config.md")) || !s5.length || !existsSync(join(b5, s5[0], "Personal", "notes.md"))) bad.push(`Personal/ beside PERSONAL/: ${fs.readdirSync(d5)} ${s5}`);
    }
    const asRoot = !WINS && process.getuid?.() === 0; let readOnlyNote = "";
    if (!asRoot) {
      const d6 = mk("ep-readonly", []);
      const sid = WINS ? (Bun.spawnSync(["whoami.exe", "/user", "/fo", "csv", "/nh"], { stdout: "pipe" }).stdout.toString().match(/"(S-1-[0-9-]+)"/) ?? [])[1] : "";
      // Windows: only read and run left for this user (inheritance off). Not a deny entry: a session that holds the
      // backup/restore privileges enabled (for example an elevated remote session) is not stopped by one
      const lock = (on: boolean) => WINS ? Bun.spawnSync(["icacls.exe", d6, ...(on ? ["/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)(RX)`] : ["/reset"]), "/q"], { stdout: "pipe", stderr: "pipe" }).exitCode === 0 : (fs.chmodSync(d6, on ? 0o555 : 0o755), true);
      lock(true); let e6: any, bypass = false;
      // a session whose backup/restore privileges are enabled (for example an elevated remote session) writes through any folder
      // permission: then this case cannot be built here and is skipped (said in the check's name)
      try { if (WINS) { try { fs.mkdirSync(join(d6, "probe")); fs.rmdirSync(join(d6, "probe")); bypass = true; } catch {} } if (!bypass) e6 = L.ensurePersonal?.(d6); } finally { lock(false); }
      if (bypass) readOnlyNote = " (read-only case skipped: this session's privileges ignore folder permissions)";
      else if (e6 !== L.CANNOT_SAVE || !/PERSONAL folder cannot be written/.test(String(e6)) || fs.readdirSync(d6).length) bad.push(`read-only: ${e6} ${fs.readdirSync(d6)}`);
    }
    check(`ensurePersonal: creates a private PERSONAL (launch/, marker, README); a FILE named PERSONAL or PERSONAL/state is kept aside (QF-01)${caseSensitive ? "; Personal/ becomes PERSONAL or is set aside" : ""}; a read-only folder gives the one plain text${readOnlyNote}`, bad.length === 0, bad.join(" | "));
    { // D84: the server has no console on Windows, so every program it starts without windowsHide opens a console window
      const fsx = require("node:fs"); const badSpawn: string[] = [];
      const files = [...fsx.readdirSync(join(APAD_DIR, "server")).filter((n: string) => n.endsWith(".ts") && n !== "selftest.ts").map((n: string) => join("server", n)), join("tools", "leak-check.ts"), join("tools", "update.ts")];
      for (const f of files) {
        const src: string = readFileSync(join(APAD_DIR, f), "utf8");
        for (const m of src.matchAll(/Bun\.spawn(Sync)?\(/g)) {
          let d = 1, j = m.index! + m[0].length; for (; d && j < src.length; j++) { if (src[j] === "(") d++; else if (src[j] === ")") d--; }
          const call = src.slice(m.index!, j);
          if (!/windowsHide|terminal|inherit/.test(call)) badSpawn.push(`${f}:${src.slice(0, m.index!).split("\n").length}`);
        }
      }
      check("no console windows on Windows: every program the server's code starts is started hidden (windowsHide), in a terminal, or on the caller's own console (D84)", badSpawn.length === 0, badSpawn.join(" ")); }
    { // a test switch that names an address (where APAD downloads from or asks) works only in a test run: read through testSwitch()
      const fsx = require("node:fs"), direct: string[] = [];
      for (const n of fsx.readdirSync(join(APAD_DIR, "server")) as string[]) if (n.endsWith(".ts") && n !== "selftest.ts" && n !== "testswitch.ts")
        for (const m of readFileSync(join(APAD_DIR, "server", n), "utf8").matchAll(/env(?:\.|\[["'])(APAD_[A-Z0-9_]*(?:URL|DIST|BASE|API))\b/g)) direct.push(`server/${n}: ${m[1]}`);
      const sh = readFileSync(join(APAD_DIR, "tools", "open.sh"), "utf8"), ps = readFileSync(join(APAD_DIR, "tools", "bootstrap-bun.ps1"), "utf8");
      check("test switches that name an address are honoured only in a test run (testSwitch; the launchers check APAD_TEST=1 too)",
        direct.length === 0 && /\[ "\$\{APAD_TEST:-\}" = 1 \] && \[ -n "\$\{APAD_BUN_BASE_URL/.test(sh) && /\$env:APAD_TEST -eq '1' -and \$env:APAD_BUN_BASE_URL/.test(ps), direct.join(" ")); }
    { // D109: test runs on Android's Linux terminal open their ports in a private network, below the forwarded range
      const O = await import("./os"), { testPort } = await import("../tools/test-port");
      if (O.ANDROID_VM && process.env.APAD_QUIET_NET) {
        const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }), p0 = l.port; l.stop(true); const pt = testPort();
        check("private test network (Android's Linux terminal): any free port and a test server's own port are below 1024, so the phone is not asked to forward them (D109)", p0 < 1024 && pt < 600, `${p0} ${pt}`);
        // a hundred of each: one that a browser refuses would leave a test's page empty (40 of the numbers from 100 to 1023)
        const many = Bun.spawnSync([process.execPath, "-e", `const { testPort } = await import(${JSON.stringify(join(APAD_DIR, "tools", "test-port.ts"))}), L = []; for (let i = 0; i < 100; i++) L.push(Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })); console.log(JSON.stringify([...L.map((l) => l.port), ...Array.from({ length: 100 }, testPort)])); process.exit(0)`], { env: { ...process.env, APAD_TEST_PORT_DIR: undefined } as any }), got: number[] = JSON.parse(many.stdout.toString() || "[]"), no = got.filter((n) => O.BROWSER_REFUSES.includes(n)), held = readFileSync("/proc/sys/net/ipv4/ip_local_reserved_ports", "utf8").trim();
        check("private test network: no test server gets a port that a browser opens no page on (D109)", got.length === 200 && !no.length && held.split(",").length > 1, JSON.stringify([got.length, no, held, many.stderr.toString().slice(-300)]));
      } else check("private test network: not needed here or already in it — a command runs as it is (D109)", JSON.stringify(O.quietNetArgv(["x", "y"])) === JSON.stringify(["x", "y"]));
      { const say = (env: Record<string, string>, inside: boolean) => O.testNetProblem(env, () => inside), H = { APAD_TEST_NET: "host" }, Q = { APAD_QUIET_NET: "internet" };
        const no = [say(H, false), say({ ...H, ...Q }, true), say(Q, false)], yes = [say({}, false), say({ APAD_TEST_NET: "" }, false), say(Q, true)];
        check("private test network: no test starts with APAD_TEST_NET=host, nor with the network's own mark outside it; one line says which to unset (D109)",
          no.every((x) => /^apad: stopped, nothing was run: APAD_(TEST|QUIET)_NET[^\n]* Unset it [^\n]*$/.test(x ?? "")) && yes.every((x) => x === null), JSON.stringify([no, yes])); }
      // started directly (`bun tools/<x>.ts`), a tool that opens ports moves itself in: every test, check, ui, real and
      // release tool calls quietNetSelf at its top (static: a new tool cannot forget it)
      const fsx = require("node:fs"), quiet = (s: string) => /^await quietNetSelf\(/m.test(s);
      const missing = (fsx.readdirSync(join(APAD_DIR, "tools")) as string[])
        .filter((n) => /^(.*-test|real-.*|ui-(check|shot|tour)|ci-local|api-sweep|pty-probe|release)\.ts$/.test(n))
        .filter((n) => !quiet(readFileSync(join(APAD_DIR, "tools", n), "utf8")));
      if (!quiet(readFileSync(join(APAD_DIR, "server", "selftest.ts"), "utf8"))) missing.push("server/selftest.ts");
      check("private test network: every port-opening developer tool moves itself in when started directly (D109)", missing.length === 0, missing.join(" "));
    }
    { const vbs = readFileSync(join(APAD_DIR, "Start APAD (Windows).vbs"), "utf8"); // the double-click says it before Bun loads anything
      check("Windows starter: a folder it cannot save in gets the same one plain text at once, before Bun loads APAD", !!L.CANNOT_SAVE && vbs.includes(`"${L.CANNOT_SAVE}"`) && vbs.indexOf("CanWrite()") < vbs.indexOf("bun = FindBun()"), "text or order differs"); }
  });
  // checkWrite: inside the folder only PERSONAL/, runtime/, the playbook (+ an old folder's root state/ and config
  // while in use, + .git in a checkout); a refusal is traced (APAD_TEST_WRITE_TRACE) even when the caller swallows it
  await guard("personal block 3", async () => {
    const dn = mk("cw-new", ["PERSONAL/state/", "server/x.ts"]), dold = mk("cw-old", ["state/", "APAD.config.md", "server/x.ts"]), ddev = mk("cw-dev", ["PERSONAL/state/", ".git/", "server/x.ts"]);
    const trace = join(base, "write-trace.tsv");
    const script = `const L = await import(${JSON.stringify(join(APAD_DIR, "server", "layout.ts"))}); const r = {};
for (const [d, p] of ${JSON.stringify([[dn, "PERSONAL/state/sessions.json"], [dn, "runtime/bun"], [dn, "agentic-pipeline-playbook/x.md"], [dn, "server/cache.txt"], [dn, "state/sessions.json"], [dn, "APAD.config.md"], [dn, "."], [dn, "../outside.txt"],
  [dold, "state/sessions.json"], [dold, "APAD.config.md"], [dold, "APAD.config.md.apad-tmp"], [dold, "APAD.config.md.backup-1"], [dold, ".git/config"], [dn, "agent/private/x.md"], [ddev, "agent/private/x.md"], [ddev, "agent/x.md"], [dn, "agent/evidence/x.png"], [ddev, "agent/evidence/x.png"]])}) {
  const k = (d.endsWith("cw-new") ? "new:" : d.endsWith("cw-dev") ? "dev:" : "old:") + p;
  try { L.checkWrite(require("node:path").join(d, p), "test", d); r[k] = "ok"; } catch (e) { r[k] = e.constructor.name; } }
console.log(JSON.stringify(r));`;
    const cr = Bun.spawnSync([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_TEST_WRITE_TRACE: trace } });
    let r: any = {}; try { r = JSON.parse(cr.stdout.toString()); } catch {}
    const want: Record<string, string> = { "new:PERSONAL/state/sessions.json": "ok", "new:runtime/bun": "ok", "new:agentic-pipeline-playbook/x.md": "ok", "new:server/cache.txt": "ProgramWriteError", "new:state/sessions.json": "ProgramWriteError",
      "new:APAD.config.md": "ProgramWriteError", "new:.": "ProgramWriteError", "new:../outside.txt": "ok", "old:state/sessions.json": "ok", "old:APAD.config.md": "ok", "old:APAD.config.md.apad-tmp": "ok", "old:APAD.config.md.backup-1": "ProgramWriteError", "old:.git/config": "ProgramWriteError",
      "new:agent/private/x.md": "ProgramWriteError", "dev:agent/private/x.md": "ok", "dev:agent/x.md": "ProgramWriteError", "new:agent/evidence/x.png": "ProgramWriteError", "dev:agent/evidence/x.png": "ok" };
    const tr = existsSync(trace) ? readFileSync(trace, "utf8").trim().split(/\r?\n/) : [];
    check("checkWrite: a write into the program part (or a root state/ / config the folder no longer uses) is refused and traced; PERSONAL/, runtime/, the playbook, an old folder's own files in use and a development checkout's private notes (D101b) and stage evidence pass",
      Object.entries(want).every(([k, v]) => r[k] === v) && tr.length === 9 && tr.every((l) => l.startsWith("test\t")) && tr.includes("test\tserver/cache.txt"), `${JSON.stringify(r)} trace ${JSON.stringify(tr)} ${cr.stderr.toString().slice(0, 300)}`);
  });
  // state-relative-config: an old folder's `config_dir: state/claude` follows the state folder (root state/ while it is
  // used, PERSONAL/state once moved) without rewriting the file; a login folder elsewhere in the APAD folder is warned about
  await guard("personal block 4", async () => {
    const X = mk("relcfg", ["state/"]); fs.cpSync(join(APAD_DIR, "server"), join(X, "server"), { recursive: true });
    const cf = join(base, "relcfg.md");
    const probe = (cfgDir: string) => { writeFileSync(cf, `## Claude\n- config_dir: ${cfgDir}\n`); const r = Bun.spawnSync([process.execPath, "-e", `const c = await import(${JSON.stringify(join(X, "server", "config.ts"))}); const k = c.loadConfig(${JSON.stringify(cf)}); console.log(JSON.stringify({ dir: k.configDir, w: k.warnings }));`], { stdout: "pipe", stderr: "pipe" }); try { return JSON.parse(r.stdout.toString()); } catch { return { err: r.stderr.toString().slice(0, 200) }; } };
    const a = probe("state/claude"), a2 = probe(join(X, "state", "claude")); mkdirSync(join(X, "PERSONAL", "state"), { recursive: true }); const b = probe("state/claude");
    // the same old place written another way (./state/…, ".\\state\\…", the absolute path) follows the state folder too
    const b2 = probe("./state/claude"), b3 = probe(join(X, "state", "claude")), b4 = probe(".\\state\\claude");
    const inF = probe("my login"), inP = probe("PERSONAL/claude");
    const warned = (x: any) => (x.w ?? []).some((w: string) => /must be inside the PERSONAL folder or outside the APAD folder/.test(w));
    const inPS = join(X, "PERSONAL", "state", "claude");
    check("state-relative-config: `config_dir: state/claude` (also ./state/claude or the absolute path) = the state folder wherever it is (root state/ of an old folder, then PERSONAL/state); a login folder elsewhere in the APAD folder is warned about, PERSONAL/ is fine",
      a.dir === join(X, "state", "claude") && a2.dir === join(X, "state", "claude") && b.dir === inPS && b2.dir === inPS && b3.dir === inPS && (!WINS || b4.dir === inPS) && !warned(a) && !warned(b) && !warned(b2) && !warned(b3) && warned(inF) && !warned(inP) && inP.dir === join(X, "PERSONAL", "claude"), JSON.stringify([a, a2, b, b2, b3, b4, inF, inP]));
  });
  // resume-after-move: an old folder's session whose stored transcript path names the old place stays resumable once its
  // login folder (config_dir: state/claude) lives in PERSONAL/state — sessions.json is not rewritten
  await guard("personal block 5", async () => {
    const X = mk("resume", []); for (const d of ["server", "tools"]) fs.cpSync(join(APAD_DIR, d), join(X, d), { recursive: true }); // the program's folders the server loads
    const projR = join(base, "resume-projects"), pj = join(projR, "demo"); mkdirSync(pj, { recursive: true });
    const sid = crypto.randomUUID(), cid = crypto.randomUUID(), t = new Date(Date.now() - 3600_000).toISOString();
    const P = join(X, "PERSONAL"), td = join(P, "state", "claude", "projects", pj.replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(td, { recursive: true });
    writeFileSync(join(td, `${cid}.jsonl`), JSON.stringify({ type: "user", cwd: pj }) + "\n");
    writeFileSync(join(P, "APAD.config.md"), `## Portal\n- port: 0\n## Projects\n- root: ${projR}\n## Claude\n- config_dir: state/claude\n`);
    writeFileSync(join(P, "state", "sessions.json"), JSON.stringify({ version: 1, sessions: [{ id: sid, path: pj, name: "demo", label: "", mode: "new", resumeId: null, extra: [], claudeSessionId: cid,
      transcriptPath: join(X, "state", "claude", "projects", pj.replace(/[^a-zA-Z0-9]/g, "-"), `${cid}.jsonl`), startedAt: t, endedAt: t, exitCode: 0, state: "ended" }] }));
    const envR = { ...process.env, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off" } as Record<string, string>;
    delete envR.APAD_PLAYBOOK_DIR; // the m6 phase alongside sets it for its test playbook: this copy's server would give that playbook its own hooks path
    const p = Bun.spawn([process.execPath, join(X, "server", "main.ts")], { stdout: "pipe", stderr: "pipe", env: { ...envR, ...PB_ENV } });
    serverPids.add(p.pid);
    let s: any = null, info = "";
    try {
      await until(() => existsSync(join(P, "state", "url")) && readFileSync(join(P, "state", "url"), "utf8").includes("token="), 8000); // written, not only made
      const u = readFileSync(join(P, "state", "url"), "utf8").trim(), tk = decodeURIComponent(u.split("token=")[1] ?? "");
      s = ((await (await fetch(u.replace(/\/\?.*$/, "/api/sessions"), { headers: { "x-apad-token": tk } })).json()) as any).sessions?.find((x: any) => x.id === sid);
    } catch (e) { info = (e as Error).message; }
    finally { p.kill("SIGKILL"); await p.exited; }
    check("resume-after-move: a session of an old folder stays resumable when its transcript is found where the login folder is now (stored path stale, config_dir: state/claude)", s?.canResume === true, `${JSON.stringify(s)?.slice(0, 300)} ${info}`);
  });
  // the Settings form refuses a login folder inside the program part (D60), accepts one in PERSONAL/
  await guard("personal block 6", async () => {
    const cf = join(base, "settings-cfgdir.md"); writeFileSync(cf, `## Portal\n- port: 0\n`);
    const s = await startServer(cf, join(base, "settings-state"));
    try {
      const post = async (v: string) => { const r = await fetch(`${s.base}/api/settings`, { method: "POST", headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" }, body: JSON.stringify({ key: "config_dir", value: v }) }); return { status: r.status, j: await r.json() as any }; };
      const inside = await post(join(APAD_DIR, "server", "login")), ok = await post(join(tmp, "elsewhere-login"));
      check("settings: a Claude login folder inside the APAD folder but outside PERSONAL is refused with the plain rule; elsewhere is saved", inside.status === 400 && /must be inside the PERSONAL folder or outside the APAD folder/.test(inside.j.error) && ok.status === 200, JSON.stringify([inside, ok]));
    } finally { await stopServer(s); }
  });
  // personal-statement (D60): what a copy of the whole folder carries — counts and yes/no, never a value
  await guard("personal block 9", async () => {
    const d = join(base, "stmt"), st = join(d, "PERSONAL", "state"); mkdirSync(join(st, "screens"), { recursive: true }); mkdirSync(join(st, "foreign-1"), { recursive: true }); mkdirSync(join(d, "PERSONAL", "backups", "261101-100000"), { recursive: true });
    const acc = `acc-${crypto.randomUUID()}`, oat = `sk-ant-oat01-fake-${"z".repeat(50)}`;
    const cf = join(d, "PERSONAL", "APAD.config.md"); writeFileSync(cf, `## Portal\n- port: 0\n- access_token: ${acc}\n## Claude\n- oauth_token: ${oat}\n`);
    const t = new Date(Date.now() - 3600_000).toISOString(), ids = [crypto.randomUUID(), crypto.randomUUID()];
    writeFileSync(join(st, "sessions.json"), JSON.stringify({ version: 1, sessions: ids.map((id) => ({ id, path: base, name: "x", label: "", mode: "new", resumeId: null, extra: [], claudeSessionId: null, transcriptPath: null, startedAt: t, endedAt: t, exitCode: 0, state: "ended" })) }));
    for (const id of ids) writeFileSync(join(st, "screens", `${id}.bin`), "x".repeat(1000));
    writeFileSync(join(st, "foreign-1", "token"), "theirs"); writeFileSync(join(d, "PERSONAL", "backups", "261101-100000", "APAD.config.md"), "old");
    const sv = await startServer(cf, st);
    try {
      const r = await (await fetch(`${sv.base}/api/personal`, { headers: { authorization: `Bearer ${sv.token}` } })).json() as any;
      const raw = JSON.stringify(r);
      check("personal-statement: counts match the folder (secrets named, never their values; sessions, screens, settings backups, other computers)", r.parts?.sessions === 2 && r.parts.screens === 2 && r.parts.backups === 1 && r.parts.otherComputers === 1
        && /Claude sign-in token/.test(r.text) && /password for this page/.test(r.text) && !/API key|GitHub token/.test(r.text) && /2 sessions and 2 saved screens/.test(r.text) && /1 settings backup/.test(r.text) && /1 other computer/.test(r.text)
        && /use Claude as you/.test(r.text) && !raw.includes(acc) && !raw.includes(oat) && !raw.includes(sv.token), raw);
    } finally { await stopServer(sv); }
  });
  // portable-copy (D60): "Make a copy…" — program only (exactly the program list + manifest, leak-checked, no personal
  // path), the refusals, and the "with my settings" copy holding exactly the chosen parts; syncedFolder's heuristic
  await guard("personal block 10", async () => {
    const CP = await import(join(APAD_DIR, "server", "copy.ts")), OS = await import(join(APAD_DIR, "server", "os.ts")), fs = require("node:fs");
    const X = join(base, "copy src", "APAD"), Y = join(base, "copy with", "APAD"), Z = join(base, "copy plain", "APAD");
    const r1 = CP.makeCopy(X, {});
    const prog = L.programFiles(APAD_DIR, "install") as string[];
    const walkAll = (d: string, rel = ""): string[] => fs.readdirSync(join(d, rel)).flatMap((n: string) => { const r = rel ? `${rel}/${n}` : n; return fs.statSync(join(d, r)).isDirectory() ? walkAll(d, r) : [r]; });
    const got = existsSync(X) ? walkAll(X).sort() : [];
    const man = existsSync(join(X, "program-manifest.json")) ? JSON.parse(readFileSync(join(X, "program-manifest.json"), "utf8")) : {};
    const manOk = Object.keys(man.files ?? {}).length === prog.length && Object.entries(man.files ?? {}).every(([f, v]: any) => require("node:crypto").createHash("sha256").update(readFileSync(join(X, ...f.split("/")))).digest("hex") === v.sha256);
    const personalPath = got.find((f) => /^(personal|state|runtime|agent|\.github|\.claude|\.git)(\/|$)|^apad\.config(?!\.example\.md$)|^claude\.md$|server\.log$|\.pid$/i.test(f));
    const refusals = [CP.checkTarget(join(APAD_DIR, "server", "x")).error, CP.checkTarget(X).error, CP.checkTarget("relative/path").error, CP.checkTarget(base).error];
    check("portable-copy: program only = exactly the program list + a matching manifest, no personal or development path, leak-checked; refused inside the APAD folder, into a non-empty or a relative folder, or around this folder",
      r1.ok && JSON.stringify(got) === JSON.stringify([...prog, "program-manifest.json"].sort()) && manOk && !personalPath && refusals.every((e) => typeof e === "string" && e.length > 10), JSON.stringify({ r1, extra: got.filter((f) => !prog.includes(f)).slice(0, 5), missing: prog.filter((f) => !got.includes(f)).slice(0, 5), personalPath, manOk, refusals }));
    // D77: a copy never carries anything personal — the CLI refuses the old options instead of ignoring them
    const P = join(X, "PERSONAL");
    for (const [f, t] of Object.entries({ "APAD.config.md": "## Claude\n- config_dir: PERSONAL/claude\n", "claude/.credentials.json": "{}", "state/sessions.json": "{}", "state/token": "t" })) { mkdirSync(require("node:path").dirname(join(P, f)), { recursive: true }); writeFileSync(join(P, f), t); }
    const cc = (t: string, ...f: string[]) => { const r = Bun.spawnSync([process.execPath, join(X, "server", "copy.ts"), t, ...f], { stdout: "pipe", stderr: "pipe" }); let j: any = {}; try { j = JSON.parse(r.stdout.toString().trim().split("\n").pop()!); } catch {} return { code: r.exitCode, j }; };
    const W1 = join(base, "cli with", "APAD"), W2 = join(base, "cli share", "APAD");
    const c1 = cc(W1, "--with-personal"), c2 = cc(W2, "--bun");
    check("portable-copy (D77): the copy shrinks to \"share without my data\" — old personal options are refused (nothing made); --bun carries both systems' runtimes as this folder has them, never PERSONAL",
      c1.code === 2 && /never carries your settings/.test(c1.j.error ?? "") && !existsSync(W1) && c2.code === 0 && !existsSync(join(W2, "PERSONAL")) && existsSync(join(W2, "runtime", WINS ? "bun.exe" : "bun")) && existsSync(join(W2, "runtime", "versions.json")), JSON.stringify([c1, c2]));
    rmSync(P, { recursive: true, force: true });
    const sd = join(base, "sync probe"); mkdirSync(join(sd, "deep", "er"), { recursive: true }); writeFileSync(join(sd, ".dropbox"), "");
    check("syncedFolder: a OneDrive / Dropbox / Nextcloud folder or a sync marker above it is recognised; a plain folder is not",
      OS.syncedFolder(join(base, "Dropbox", "APAD")) && OS.syncedFolder(join(base, "OneDrive - Contoso", "x")) && OS.syncedFolder(join(base, "Nextcloud", "x")) && OS.syncedFolder(join(sd, "deep", "er")) && !OS.syncedFolder(join(base, "plain", "x")));
  });
  // D77 the folder is always hybrid: a folder with no runtime fills in both (this system's copied, the other's from a
  // stand-in mirror), a second run downloads nothing, a bad checksum places nothing; an old runtime/claude is never used
  // and Health offers to remove it
  await guard("runtimes", async () => {
    const CP = await import(join(APAD_DIR, "server", "copy.ts")), M = await import(join(APAD_DIR, "tools", "bun-mirror.ts")), fs = require("node:fs");
    const F = join(base, "hybrid src", "APAD"); CP.makeCopy(F, {});
    const mine = WINS ? "bun.exe" : "bun", other = WINS ? "bun" : "bun.exe", rt = join(F, "runtime");
    const keep = async (url: string) => { const r = Bun.spawn([process.execPath, join(F, "server", "runtimes.ts"), "keep"], { env: { ...process.env, APAD_BUN_BASE_URL: url, APAD_NO_FETCH: "1" }, stdout: "pipe", stderr: "pipe" }); const t = setTimeout(() => r.kill(), CAP_MS); const out = await new Response(r.stdout).text() + await new Response(r.stderr).text(); const code = await r.exited; clearTimeout(t); return { code, out }; }; // async: the mirror answers from this process
    const bad = M.bunMirror(M.fakeBin("bad"), { bad: true });
    const k0 = await keep(bad.url); bad.stop();
    const badOk = k0.code === 1 && /checksum/.test(k0.out) && !existsSync(join(rt, other)) && existsSync(join(rt, mine));
    const mir = M.bunMirror(M.fakeBin("hybrid-test"));
    const k1 = await keep(mir.url), hits1 = mir.stats.hits;
    let v: any = {}; try { v = JSON.parse(readFileSync(join(rt, "versions.json"), "utf8")); } catch {}
    const k2 = await keep(mir.url), hits2 = mir.stats.hits; mir.stop();
    const otherBytes = existsSync(join(rt, other)) ? readFileSync(join(rt, other)).subarray(0, 11).toString() : "";
    check("hybrid folder (D77): a folder without the other system's runtime fills it in (checksum verified, version recorded = the running Bun), this system's is copied in; a second run downloads nothing; a wrong checksum places nothing",
      badOk && k1.code === 0 && hits1 === 1 && otherBytes === "hybrid-test" && v[mine] === Bun.version && v[other] === Bun.version && k2.code === 0 && hits2 === hits1 && !fs.readdirSync(rt).some((n: string) => /\.(new|old)-/.test(n)),
      JSON.stringify({ k0, k1, k2, hits1, hits2, v, otherBytes, rt: fs.readdirSync(rt) }));
    // D79 runtime upgrades: the pinned version is the one under test; a folder on another version stages the pinned one
    // (self-checked), switches only at a start, keeps the one before, and never retries a version that failed here
    const pin = readFileSync(join(APAD_DIR, "server", "bun.version"), "utf8").trim();
    const ciPins = [".github/workflows/leak.yml", ".github/workflows/repeat.yml", ".github/workflows/pr.yml"].filter((f) => existsSync(join(APAD_DIR, f))).map((f) => (readFileSync(join(APAD_DIR, f), "utf8").match(/BUN_VERSION: "([^"]+)"/) ?? [])[1]);
    check("runtime pin (D79): this run is on the Bun version this APAD names (server/bun.version), and the workflows name the same", /^\d+\.\d+\.\d+$/.test(pin) && Bun.version === pin && ciPins.every((x) => x === pin), `${(await import("./runtimes")).pinHint()} ${JSON.stringify({ pin, running: Bun.version, ciPins })}`.trim());
    {
      const R = (c: string, env: Record<string, string> = {}) => { const r = Bun.spawnSync([process.execPath, join(F, "server", "runtimes.ts"), c], { env: { ...process.env, APAD_NO_FETCH: "1", ...env }, stdout: "pipe", stderr: "pipe", timeout: CAP_MS }); return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() }; };
      const keepA = async (url: string, env: Record<string, string> = {}) => { const r = Bun.spawn([process.execPath, join(F, "server", "runtimes.ts"), "keep"], { env: { ...process.env, APAD_BUN_BASE_URL: url, APAD_NO_FETCH: "1", ...env }, stdout: "pipe", stderr: "pipe" }); const t = setTimeout(() => r.kill(), CAP_MS); const out = await new Response(r.stdout).text() + await new Response(r.stderr).text(); const code = await r.exited; clearTimeout(t); return { code, out }; };
      const head = (f: string) => { try { return readFileSync(f).subarray(0, 8).toString(); } catch { return ""; } };
      const ver = (part = "") => { try { return JSON.parse(readFileSync(join(rt, part, "versions.json"), "utf8")); } catch { return {}; } };
      const size0 = fs.statSync(join(rt, mine)).size;
      // a newer pinned version whose download does not run here (stand-in bytes): the real self-check refuses it
      writeFileSync(join(F, "server", "bun.version"), "9.9.9\n");
      const m1 = M.bunMirror(M.fakeBin("refused!"));
      const a1 = await keepA(m1.url), h1 = m1.stats.hits, v1 = ver();
      const a2 = await keepA(m1.url), h2 = m1.stats.hits; m1.stop();
      check("runtime upgrade (D79): a pinned version that does not run APAD here is refused by the self-check — nothing switched, nothing staged, the other system's file left alone, and it is not downloaded again",
        a1.code === 0 && v1.rejected === "9.9.9" && !!v1["rejected-why"] && v1[mine] === Bun.version && v1[other] === Bun.version && fs.statSync(join(rt, mine)).size === size0 && !existsSync(join(rt, "next", mine)) && head(join(rt, other)) === "hybrid-t" && h1 === 1 && a2.code === 0 && h2 === 1,
        JSON.stringify({ a1, a2, h1, h2, v1 }));
      // one that passes (the check answered by the test switch): staged, not switched; switched by `apply` (= a start),
      // the one before kept; `rollback` brings both systems back and the version is not tried again
      writeFileSync(join(F, "server", "bun.version"), "9.9.8\n");
      const m2 = M.bunMirror(M.fakeBin("staged!!"));
      const b1 = await keepA(m2.url, { APAD_TEST_SELFCHECK: "pass" }), hb1 = m2.stats.hits, vn = ver("next"), vb = ver(), vp = ver("previous");
      const stagedOk = b1.code === 0 && hb1 === 2 && head(join(rt, "next", mine)) === "staged!!" && vn[mine] === "9.9.8" && vn.checked === mine && fs.statSync(join(rt, mine)).size === size0 && vb[mine] === Bun.version
        && head(join(rt, other)) === "staged!!" && vb[other] === "9.9.8" && head(join(rt, "previous", other)) === "hybrid-t" && vp[other] === Bun.version;
      const b2 = await keepA(m2.url, { APAD_TEST_SELFCHECK: "pass" }), hb2 = m2.stats.hits;
      // Windows: another program holds the checked file (no sharing) at the moment of the switch, and lets go once the switch is under way
      const hold = async (file: string, until: string) => { if (!WINS) return { held: true, end: async () => {} };
        const h = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", `$f = [System.IO.File]::Open($env:F, 'Open', 'Read', 'None'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); ${until}; $f.Close()`], { stdout: "pipe", stderr: "pipe", env: { ...process.env, F: file, C: join(rt, mine), G: join(rt, "..", "gap") } });
        spawnedPids.add(h.pid); const g = await Promise.race([h.stdout.getReader().read(), Bun.sleep(HANG_MS).then(() => null)]);
        return { held: !!g?.value && /held/.test(new TextDecoder().decode(g.value)), end: async () => { h.kill(); await h.exited; } }; };
      const hA = await hold(join(rt, "next", mine), "Start-Sleep -Milliseconds 2000; if (-not (Test-Path -LiteralPath $env:C)) { [System.IO.File]::WriteAllText($env:G, 'gone') }");
      const ap = R("apply"), va = ver(), vpa = ver("previous");
      await hA.end();
      const appliedOk = hA.held && !existsSync(join(rt, "..", "gap")) && ap.code === 0 && head(join(rt, mine)) === "staged!!" && va[mine] === "9.9.8" && fs.statSync(join(rt, "previous", mine)).size === size0 && vpa[mine] === Bun.version && !existsSync(join(rt, "next", mine));
      const hB = await hold(join(rt, mine), "Start-Sleep -Milliseconds 2000"); // the file to be replaced is the held one
      const rb = R("rollback"), vr = ver(); await hB.end();
      const backOk = hB.held && rb.code === 0 && fs.statSync(join(rt, mine)).size === size0 && vr[mine] === Bun.version && head(join(rt, other)) === "hybrid-t" && vr[other] === Bun.version && vr.rejected === "9.9.8" && !existsSync(join(rt, "previous", mine)) && !existsSync(join(rt, "previous", other));
      const b3 = await keepA(m2.url, { APAD_TEST_SELFCHECK: "pass" }), hb3 = m2.stats.hits; m2.stop();
      check("runtime upgrade (D79): a checked version waits in runtime/next (this system's file untouched, a second run downloads nothing); a start switches to it (Windows: also when another program holds the file for a moment) and keeps the one before; a rollback restores both systems and the version is not tried again",
        stagedOk && b2.code === 0 && hb2 === hb1 && appliedOk && backOk && b3.code === 0 && hb3 === hb1 && !fs.readdirSync(rt).some((n: string) => /\.(new|old)-/.test(n)),
        JSON.stringify({ stagedOk, held: [hA.held, hB.held], appliedOk, backOk, b1, ap, rb, hb1, hb2, hb3, vn, vb, vp, va, vr }));
      writeFileSync(join(F, "server", "bun.version"), pin + "\n"); fs.rmSync(join(rt, "versions.json"), { force: true }); fs.rmSync(join(rt, other), { force: true });
      const m3 = M.bunMirror(M.fakeBin("hybrid-test")); await keepA(m3.url); m3.stop(); // back to a plain hybrid folder for the checks below
    }
    // an old Claude Code copy in runtime/ (an APAD before D77): never on the search path, named in Health with a one-click removal
    const oc = join(rt, WINS ? "claude.exe" : "claude"); writeFileSync(oc, WINS ? "not a program" : "#!/bin/sh\necho '9.9.9 (Claude Code)'\n"); if (!WINS) fs.chmodSync(oc, 0o755);
    const H = join(base, "hybrid home"); mkdirSync(H, { recursive: true });
    const sepP = WINS ? ";" : ":", noClaude = (process.env.PATH ?? "").split(sepP).filter((d) => !existsSync(join(d, WINS ? "claude.exe" : "claude"))).join(sepP);
    const envD: Record<string, string> = {}; for (const [k, x] of Object.entries(process.env)) if (!/^path$/i.test(k) && x !== undefined) envD[k] = x;
    const doc = Bun.spawnSync([process.execPath, join(F, "server", "cli.ts"), "doctor", "--json"], { env: { ...envD, PATH: noClaude, HOME: H, USERPROFILE: H, APAD_NO_FETCH: "1" }, stdout: "pipe", stderr: "pipe", timeout: CAP_MS });
    let res: any[] = []; try { res = JSON.parse(doc.stdout.toString().trim().split("\n").pop()!).results ?? []; } catch {}
    const cl = res.find((x) => x.name === "claude"), old = res.find((x) => x.name === "old claude"), sys = res.find((x) => x.name === "systems");
    const rm = Bun.spawnSync([process.execPath, join(F, "server", "runtimes.ts"), "remove-claude"], { stdout: "pipe", stderr: "pipe" });
    check("old runtime/claude (D77): not used (Claude Code counts as missing here, the official installer is offered), Check APAD names it with Remove it; the removal deletes only it; Check APAD says \"Ready for Linux and Windows\"",
      !!cl && cl.ok === false && !/runtime|9\.9\.9/.test(JSON.stringify(cl)) && cl.fix === "task:install-claude" && old?.ok === "warn" && old.fix === "task:remove-old-claude" && sys?.ok === true && /Ready for Linux and Windows/.test(sys.detail)
      && rm.exitCode === 0 && !existsSync(oc) && existsSync(join(rt, mine)) && existsSync(join(rt, other)), JSON.stringify({ cl, old, sys, rm: rm.stdout.toString(), err: doc.stderr.toString().slice(0, 300) }));
  });
  // daily-handover (D60): a development folder refuses secrets, says it still holds some, and "Create my daily APAD"
  // (only from a tested, clean tree) makes the daily folder, moves the settings, sign-in and sessions there, stops
  // itself and the daily APAD starts on the same sign-in link; an interrupted handover is finished; the other-drive path
  await guard("personal block 11", async () => {
    const CP = await import(join(APAD_DIR, "server", "copy.ts")), fs = require("node:fs");
    const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
    const X = join(base, "dev folder", "APAD"), Y = join(base, "daily ü", "APAD"), H = join(base, "daily home"), projR = join(base, "daily projects");
    mkdirSync(join(projR, "demo"), { recursive: true }); mkdirSync(H, { recursive: true });
    CP.makeCopy(X, {}); mkdirSync(join(X, "agent"), { recursive: true }); writeFileSync(join(X, "agent", "README.md"), "# dev\n"); fs.copyFileSync(join(APAD_DIR, ".gitignore"), join(X, ".gitignore"));
    const gx = (...a: string[]) => testGit(["-C", X, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", ...a]);
    gx("init", "-q"); gx("add", "-A"); gx("commit", "-qm", "dev");
    const port = testPort();
    const acc = `acc-${crypto.randomUUID()}`, cfgText = `## Portal\n- port: ${port}\n- access_token: ${acc}\n## Projects\n- root: ${projR}\n`;
    mkdirSync(join(X, "PERSONAL", "state"), { recursive: true }); writeFileSync(join(X, "PERSONAL", "APAD.config.md"), cfgText);
    const opener = join(base, "daily-opener.log"), gui = join(base, "daily-gui.log");
    const env = { ...process.env, HOME: H, USERPROFILE: H, XDG_CONFIG_HOME: join(H, ".config"), XDG_DATA_HOME: join(H, ".local", "share"), APPDATA: join(H, "AppData", "Roaming"), LOCALAPPDATA: join(H, "AppData", "Local"),
      APAD_OPENER_LOG: opener, APAD_GUI_LOG: gui, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_TEST_NO_OPEN: "1", APAD_TEST_COPY_HOLD: join(base, "copy-hold") } as Record<string, string>;
    delete env.APAD_PLAYBOOK_DIR; // a phase running alongside may have set it for its own test playbook: never this folder's
    { // QJ-14: APAD_TEST_NO_OPEN=1 alone — no browser, dialog or notification is started (PATH shims would record one); one log line each, token hidden
      const shims = join(base, "noopen-shims"), calls = join(base, "noopen-calls.log"); mkdirSync(shims, { recursive: true });
      if (!WINS) for (const n of ["xdg-open", "gio", "kioclient5", "kioclient", "kdialog", "zenity", "notify-send"]) { writeFileSync(join(shims, n), `#!/bin/sh\necho "${n} $*" >> '${calls}'\n`); fs.chmodSync(join(shims, n), 0o755); }
      const e: Record<string, string> = { ...process.env as any, APAD_TEST_NO_OPEN: "1", DISPLAY: ":99", PATH: WINS ? process.env.PATH! : `${shims}:${process.env.PATH}` }; delete e.APAD_GUI_LOG; delete e.APAD_OPENER_LOG;
      const tk = "t9".repeat(20);
      const r = Bun.spawnSync([process.execPath, "-e", `const O = await import(${JSON.stringify(join(APAD_DIR, "server", "os.ts"))}); await O.openUrl("http://127.0.0.1:1/?token=${tk}"); console.log(await O.gui("question", "T", "x")); O.notify("N", "y");`], { env: e, stdout: "pipe", stderr: "pipe" });
      const er = r.stderr.toString(), sh = WINS ? null : Bun.spawnSync(["bash", "-c", `. "$APAD_DIR/tools/open.sh"; gui question T x; echo "q=$?"; gui error E y; echo "e=$?"`], { env: { ...e, APAD_DIR, PERSONAL: join(base, "noopen-p"), STATE: join(base, "noopen-p", "launch") }, stdout: "pipe", stderr: "pipe" });
      check("no-open switch (QJ-14): APAD_TEST_NO_OPEN=1 opens no browser, dialog or notification (server and double-click launcher); each is one log line, the token hidden",
        (er.match(/APAD_TEST_NO_OPEN — would open/g) ?? []).length === 3 && !er.includes(tk) && r.stdout.toString().trim() === "false" && !existsSync(calls)
        && (!sh || (/q=1/.test(sh.stdout.toString()) && /e=0/.test(sh.stdout.toString()) && (sh.stderr.toString().match(/would open/g) ?? []).length === 2)), er + " | " + (sh ? sh.stdout.toString() + sh.stderr.toString() : "") + " | " + read(calls));
    }
    const p = Bun.spawn([process.execPath, join(X, "server", "main.ts")], { cwd: base, env, stdout: "pipe", stderr: "pipe" }); serverPids.add(p.pid);
    const U = `http://127.0.0.1:${port}`, Hd = { "x-apad-token": acc, "content-type": "application/json" };
    try {
      let upX = false; for (let i = 0; i < 900 && !upX; i++) { try { upX = (await fetch(`${U}/api/info`, { headers: Hd })).ok; } catch { await Bun.sleep(100); } }
      if (!upX) { p.kill("SIGKILL"); throw new Error(`the development fixture's server did not start: ${(await new Response(p.stderr).text()).slice(0, 600)}`); }
      const info = await (await fetch(`${U}/api/info`, { headers: Hd })).json() as any;
      const sec = await fetch(`${U}/api/secrets`, { method: "POST", headers: Hd, body: JSON.stringify({ key: "github_token", value: "fake-github-token-123456789" }) });
      const secJ = await sec.json() as any;
      check("dev-refuses-secrets: the development folder (double-clicked) shows its chip, refuses to save a secret and says it still holds some", info.devFolder === true && sec.status === 409 && /Secrets are saved only in your daily APAD/.test(secJ.error) && secJ.daily === true
        && (info.warnings ?? []).some((w: string) => /still holds your secrets/.test(w)) && !readFileSync(join(X, "PERSONAL", "APAD.config.md"), "utf8").includes("fake-github"), JSON.stringify({ dev: info.devFolder, st: sec.status, w: info.warnings }));
      const daily = (b: any) => fetch(`${U}/api/daily`, { method: "POST", headers: Hd, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, j: await r.json() as any }));
      const notGreen = await daily({ target: Y, check: true }), inside = await daily({ target: join(X, "sub"), check: true }), inRoot = await daily({ target: join(projR, "APAD"), check: true });
      (await import("../tools/commit-gate")).recordGreen(X, gx("rev-parse", "HEAD^{tree}").out);
      const green = await daily({ target: Y, check: true });
      // QJ-13c: a relative path is asked again as a full path (never resolved into the APAD folder); the copy route likewise
      const rel = await daily({ target: "my daily/APAD", check: true });
      const cp = (b: any) => fetch(`${U}/api/copy`, { method: "POST", headers: Hd, body: JSON.stringify(b) }).then(async (r) => (await import("../tools/test-server")).finished(r, Hd));
      const crel = await cp({ target: "rel/copy", check: true });
      check("relative target (QJ-13c): Create my daily APAD and Share APAD ask for a full folder path",
        rel.status === 400 && /full folder path/.test(rel.j.error) && crel.status === 400 && /full folder path/.test(crel.j.error), JSON.stringify([rel, crel]));
      // D77 "Share APAD without my data" from a folder that holds settings with secrets: no PERSONAL in the copy (old
      // options of the API are ignored), the runtime goes with it, and the leak check passes on the whole copy
      const SH = join(base, "api share", "APAD"), hold = env.APAD_TEST_COPY_HOLD; writeFileSync(hold, "");
      let over = false; const making = cp({ target: SH, withPersonal: true, sessions: true, playbook: true, claude: true }).finally(() => { over = true; });
      // as long as the copy grows it is no hang, however slow this computer is; a copy that ends without the hold is the answer too
      const grown = () => [SH, join(X, "runtime")].reduce((n, d) => { try { return n + (fs.readdirSync(d, { recursive: true }) as string[]).reduce((k, f) => { try { return k + 1 + fs.statSync(join(d, f)).size; } catch { return k; } }, 0); } catch { return n; } }, 0);
      const there = () => existsSync(join(SH, "program-manifest.json")); for (let was = -1, now = grown(); !(await until(() => there() || over)) && now !== was; was = now, now = grown());
      const half = there() && !over, other = half && await Promise.race([fetch(`${U}/api/alive`).then((r) => r.ok), Bun.sleep(HANG_MS).then(() => false)]); // the copy waits half-made until the server has answered another
      rmSync(hold); const csh = await making;
      check("the server goes on answering while a copy of APAD is made", half && other && csh.status === 201, JSON.stringify({ half, other, status: csh.status, j: csh.j }));
      const lk = Bun.spawnSync([process.execPath, join(APAD_DIR, "tools", "leak-check.ts"), "--tree", SH], { stdout: "pipe", stderr: "pipe" });
      const shTxt = existsSync(SH) ? fs.readdirSync(SH).join(",") : "";
      check("Share APAD without my data (D77): the copy holds the program, the manifest and the runtime, never PERSONAL, the playbook or Claude Code; the leak check passes on it; no secret of the source in any of its files",
        csh.status === 201 && !existsSync(join(SH, "PERSONAL")) && !existsSync(join(SH, "agentic-pipeline-playbook")) && existsSync(join(SH, "runtime", WINS ? "bun.exe" : "bun")) && !existsSync(join(SH, "runtime", WINS ? "claude.exe" : "claude"))
        && lk.exitCode === 0 && !Bun.spawnSync(WINS ? ["findstr", "/s", "/m", acc, join(SH, "*")] : ["grep", "-rlF", acc, SH], { stdout: "pipe", stderr: "pipe" }).stdout.toString().trim(), JSON.stringify({ csh, shTxt, lk: lk.stdout.toString().slice(-300) }));
      check("daily gate: refused until the tested tree is HEAD (green record), inside the development folder or a project folder; then accepted", notGreen.status === 409 && /not passed APAD's own tests/.test(notGreen.j.error) && notGreen.j.runTests === true && /Press Run the tests/.test(notGreen.j.error) && inside.status === 400 && inRoot.status === 400 && green.status === 200 && green.j.ok,
        JSON.stringify([notGreen, inside.j.error, inRoot.j.error, green]));
      const go = await daily({ target: Y });
      const xGone = await until(() => !alive(p.pid), 15000);
      const up = await until(() => existsSync(join(Y, "PERSONAL", "state", "url")) && read(opener).includes(`127.0.0.1:${port}`), 30000);
      const ycfg = (() => { try { return readFileSync(join(Y, "PERSONAL", "APAD.config.md"), "utf8"); } catch { return ""; } })();
      let inst: any = {}; try { inst = JSON.parse(readFileSync(join(Y, "PERSONAL", "state", "install.json"), "utf8")); } catch {}
      check("daily-handover: the daily APAD is made (program + manifest), the development server stops, the settings and state move (byte for byte), the daily one starts on the same sign-in link; the development folder keeps no settings",
        go.status === 201 && xGone && up && ycfg === cfgText && existsSync(join(Y, "program-manifest.json")) && !existsSync(join(X, "PERSONAL", "APAD.config.md")) && !existsSync(join(X, "PERSONAL", "state")) && inst.path === Y && read(opener).includes(encodeURIComponent(acc)),
        JSON.stringify({ go, xGone, up, ycfg: ycfg.length, inst: inst.path, log: read(join(Y, "PERSONAL", "update", "handover.log")).slice(-300), opener: read(opener).slice(-200) }));
    } finally {
      if (alive(p.pid)) p.kill("SIGKILL");
      if (existsSync(join(Y, "server", "cli.ts"))) Bun.spawnSync([process.execPath, join(Y, "server", "cli.ts"), "stop"], { env, stdout: "ignore", stderr: "ignore" });
    }
    // interrupted after the state moved, then finished; and the other-drive path (copy, verify, delete the source last)
    for (const mode of ["crash", "xdev"]) {
      const A = join(base, `ho-${mode}`, "dev"), B = join(base, `ho-${mode}`, "daily");
      const parts: Record<string, string> = { "APAD.config.md": "cfg", "state/sessions.json": "{}", "state/screens/a.bin": "scr", "claude/.credentials.json": "{}", "backups/261101-100000/APAD.config.md": "b" };
      for (const [f, t] of Object.entries(parts)) { mkdirSync(require("node:path").dirname(join(A, "PERSONAL", f)), { recursive: true }); writeFileSync(join(A, "PERSONAL", f), t); }
      mkdirSync(join(B, "PERSONAL", "update"), { recursive: true }); writeFileSync(join(B, "PERSONAL", "update", "handover.json"), JSON.stringify({ from: A, wanted: { autostart: false, menu: false }, pid: 0, done: [] }));
      const run = (e: Record<string, string>) => Bun.spawnSync([process.execPath, "-e", `const H = await import(${JSON.stringify(join(APAD_DIR, "tools", "handover.ts"))}); console.log(await H.runHandover(${JSON.stringify(B)}, 100));`], { env: { ...process.env, ...e }, stdout: "pipe", stderr: "pipe" });
      const r1 = run(mode === "crash" ? { APAD_TEST_HANDOVER_CRASH: "state" } : { APAD_TEST_HANDOVER_XDEV: "1" });
      const mid = existsSync(join(B, "PERSONAL", "state", "sessions.json")) && existsSync(join(A, "PERSONAL", "claude"));
      const r2 = run({});
      const all = Object.entries(parts).every(([f, t]) => { try { return readFileSync(join(B, "PERSONAL", f), "utf8") === t && !existsSync(join(A, "PERSONAL", f)); } catch { return false; } });
      check(`daily-handover (${mode === "crash" ? "interrupted after the state moved, finished by the next run" : "the other-drive path: copied, verified, the source removed last"}): every item in the daily folder byte for byte, none left behind`,
        (mode === "crash" ? r1.exitCode === 97 && mid : r1.exitCode === 0) && r2.exitCode === 0 && all && readHandover(B)?.finished === true, `${r1.exitCode} ${mid} ${r2.stdout} ${r2.stderr.toString().slice(0, 200)} ${all}`);
    }
    function readHandover(d: string) { try { return JSON.parse(readFileSync(join(d, "PERSONAL", "update", "handover.json"), "utf8")); } catch { return null; } }
  });
  // __guard: the development checkout's Bash hook blocks commands that name the personal files, passes the rest
  await guard("personal block 8", async () => {
    const g = (command: string) => { const r = Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "cli.ts"), "__guard"], { stdin: new TextEncoder().encode(JSON.stringify({ tool_name: "Bash", tool_input: { command } })), stdout: "pipe", stderr: "pipe" }); return { code: r.exitCode, err: r.stderr.toString() }; };
    const blocked = ["cat PERSONAL/APAD.config.md", "ls ./PERSONAL/state", "grep token state/url", "cp APAD.config.md /tmp/x", "tar c PERSONAL\\state", "head -1 'state/token'"].map((c) => [c, g(c)] as const);
    const passed = ["./apad selftest", "git status", "grep -rn statefile server/", "cat server/state.ts", "ls tools/", "cat APAD.config.example.md"].map((c) => [c, g(c)] as const);
    let hook = ""; try { hook = JSON.parse(readFileSync(join(APAD_DIR, ".claude", "settings.json"), "utf8")).hooks.PreToolUse.find((h: any) => h.matcher === "Bash|PowerShell").hooks[0].command; } catch {}
    check("__guard: the development folder's Bash hook blocks a command naming PERSONAL/, state/ or APAD.config.md (exit 2, reason given) and passes the rest; .claude/settings.json runs it",
      blocked.every(([, r]) => r.code === 2 && /Blocked/.test(r.err)) && passed.every(([, r]) => r.code === 0) && /apad" __guard \|\| /.test(hook), JSON.stringify([...blocked, ...passed].filter(([, r], i)=> (i < blocked.length) !== (r.code === 2)).map(([c, r]) => [c, r.code]).concat([[hook, 0] as any])));
  });
  // the Linux launcher under Git Bash (it runs the development folder's Bash hook there): a folder used on both systems
  // holds Linux's runtime/bun beside runtime/bun.exe, and a mount keeping Windows permissions shows the Linux one as
  // runnable ("cannot execute binary file") — on Windows the launcher takes bun.exe, elsewhere runtime/bun
  if (process.platform !== "win32") await guard("launcher picks this system's Bun", async () => {
    const L = join(tmp, "launcher both"), rt = join(L, "runtime"); mkdirSync(rt, { recursive: true });
    writeFileSync(join(L, "apad"), readFileSync(join(APAD_DIR, "apad")));
    for (const [f, said] of [["bun", "LINUX"], ["bun.exe", "WINDOWS"]]) { writeFileSync(join(rt, f), `#!/bin/sh\necho ${said}\n`); require("node:fs").chmodSync(join(rt, f), 0o755); }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "WINDIR" && k !== "OS")) as Record<string, string>;
    const say = (e: Record<string, string>) => Bun.spawnSync(["bash", join(L, "apad"), "status"], { env: { ...env, ...e }, stdout: "pipe", stderr: "pipe" }).stdout.toString().trim();
    const lin = say({}), win = say({ OS: "Windows_NT" }), win2 = say({ WINDIR: "C:\\Windows" });
    check("launcher: on Windows (Git Bash) ./apad starts runtime/bun.exe even when Linux's runtime/bun beside it looks runnable; elsewhere runtime/bun", lin === "LINUX" && win === "WINDOWS" && win2 === "WINDOWS", JSON.stringify([lin, win, win2]));
  });
  // text lint: user text never names the old places of personal files
  await guard("personal block 7", async () => {
    const lint = await import(join(APAD_DIR, "tools", "text-lint.ts"));
    check("text lint: no user text names a root state/, the state folder or an APAD.config.md next to the program; a planted one is caught", lint.hits.length === 0 && !!lint.flagsLayout?.("keep your APAD.config.md and the state folder") && lint.flagsLayout?.("see state/server.log") && !lint.flagsLayout?.("kept in PERSONAL/APAD.config.md and PERSONAL/state/token"), lint.hits.slice(0, 3).join(" | "));
  });
}

// ================= D60 migrate-matrix: an old folder's files move into PERSONAL/, nothing is lost =================
async function migration() {
  const fs = require("node:fs"), P = require("node:path");
  const M = join(APAD_DIR, "server", "migrate.ts");
  // one launcher run on `d` (ensurePersonal + migrateLegacy, as `apad open` does), in its own process (crash hooks exit it)
  const mig = async (d: string, env: Record<string, string> = {}) => { const p = Bun.spawn([process.execPath, M, d], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } }); const [o, e] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()]; const code = await p.exited; let r: any = null; try { r = JSON.parse(o.trim().split("\n").pop()!); } catch {} return { code, r, out: o + e }; };
  const put = (d: string, files: Record<string, string>) => { for (const [k, v] of Object.entries(files)) { const f = join(d, ...k.replace(/\/$/, "").split("/")); if (k.endsWith("/")) mkdirSync(f, { recursive: true }); else { mkdirSync(P.dirname(f), { recursive: true }); writeFileSync(f, v); } } };
  /** the folder's content, comparable across runs: backup stamps folded to S, the report and the journal left out */
  const state = (d: string) => { const s = TC.snapshot(d, (r: string) => /(^|\/)(migration\.json|\.migrating-login\.json)$/i.test(r)); const o: Record<string, string> = {}; for (const [k, v] of s) o[k.replace(/backups\/\d{6}-\d{6}/, "backups/S")] = `${v.type}:${v.sha256}`; return JSON.stringify(Object.entries(o).sort()); };
  const sha = (f: string) => { try { return require("node:crypto").createHash("sha256").update(readFileSync(f)).digest("hex"); } catch { return "-"; } };
  const ls = (d: string) => (existsSync(d) ? fs.readdirSync(d).sort() : []);
  const one = (d: string) => ls(join(d, "PERSONAL", "backups"))[0] ?? "";
  const OLD = (): Record<string, string> => ({ "APAD.config.md": "## Portal\n- port: 0\n## Claude\n- config_dir: state/claude\n", "APAD.config.example.md": "example\n", "server/main.ts": "// program\n",
    "state/sessions.json": '{"version":1,"sessions":[]}\n', "state/token": "tok-123\n", "state/screens/a.bin": "screen\x00bytes", "state/usage/a.json": "{}", "state/apad.pid": "999999\n", "state/url": "http://x/?token=y\n",
    "state/claude/.credentials.json": "{\"fake\":1}", "state/foreign-1/install.json": '{"path":"/other","machine":"m2"}', "state/foreign-1/token": "theirs\n" });

  async function matrix(root: string): Promise<string[]> {
    const bad: string[] = []; let n = 0;
    const fresh = (files: Record<string, string>) => { const d = join(root, `c${n++}`); mkdirSync(d, { recursive: true }); put(d, files); return d; };
    try { // a case that throws is a failure listed with the others, never a fatal error of the whole run
    // fresh folder: PERSONAL made, nothing else
    { const d = fresh({ "server/main.ts": "x" }); const r = await mig(d); if (r.code !== 0 || r.r?.moved?.length || JSON.stringify(ls(d)) !== '["PERSONAL","server"]' || existsSync(join(d, "PERSONAL", "migration.json"))) bad.push(`fresh: ${r.out.slice(0, 200)} ${ls(d)}`); }
    // root config + state: one move each, every file byte-equal, volatile files come along harmlessly, foreign-* kept, root clean
    {
      const files = OLD(), d = fresh(files); const r = await mig(d);
      const movedOk = Object.entries(files).filter(([k]) => k.startsWith("state/") || k === "APAD.config.md").every(([k, v]) => sha(join(d, "PERSONAL", ...k.split("/"))) === require("node:crypto").createHash("sha256").update(v).digest("hex"));
      if (r.code !== 0 || !movedOk || JSON.stringify(r.r?.moved) !== '["state","settings"]' || r.r.aside.length || r.r.pending.length || JSON.stringify(ls(d)) !== '["APAD.config.example.md","PERSONAL","server"]' || !existsSync(join(d, "PERSONAL", "state", "foreign-1", "install.json"))) bad.push(`config+state: ${JSON.stringify(r.r)} ${ls(d)} bytes ${movedOk}`);
      const s1 = state(d), rep1 = readFileSync(join(d, "PERSONAL", "migration.json"), "utf8");
      const r2 = await mig(d), r3 = await mig(d);
      if (state(d) !== s1 || r2.r?.moved?.length || r3.r?.moved?.length || readFileSync(join(d, "PERSONAL", "migration.json"), "utf8") !== rep1) bad.push("second/third run changed something");
      // crash after each step, then a normal run: the same end state as the run without a crash (and the same report)
      for (const k of [1, 2, 3, 4]) {
        const c = fresh(files); const x = await mig(c, { APAD_TEST_MIGRATE_CRASH: String(k) }); const y = await mig(c);
        if (x.code !== 97 || state(c).replace(/c\d+\//g, "") !== s1.replace(/c\d+\//g, "") || JSON.stringify(y.r?.moved) !== '["state","settings"]') bad.push(`crash after M${k}: ${x.code} ${JSON.stringify(y.r)}`);
      }
    }
    // only one of them
    { const d = fresh({ "state/sessions.json": "s" }); const r = await mig(d); if (JSON.stringify(r.r?.moved) !== '["state"]' || readFileSync(join(d, "PERSONAL", "state", "sessions.json"), "utf8") !== "s") bad.push(`only state: ${JSON.stringify(r.r)}`); }
    { const d = fresh({ "APAD.config.md": "c" }); const r = await mig(d); if (JSON.stringify(r.r?.moved) !== '["settings"]' || readFileSync(join(d, "PERSONAL", "APAD.config.md"), "utf8") !== "c" || existsSync(join(d, "APAD.config.md"))) bad.push(`only config: ${JSON.stringify(r.r)}`); }
    // both present: identical settings → the root copy removed; different → kept aside, PERSONAL's used
    { const d = fresh({ "APAD.config.md": "same", "PERSONAL/APAD.config.md": "same" }); const r = await mig(d); if (existsSync(join(d, "APAD.config.md")) || r.r?.aside?.length || ls(join(d, "PERSONAL", "backups")).length) bad.push(`identical configs: ${JSON.stringify(r.r)}`); }
    { const d = fresh({ "APAD.config.md": "old one", "PERSONAL/APAD.config.md": "new one" }); const r = await mig(d); const b = one(d);
      if (existsSync(join(d, "APAD.config.md")) || JSON.stringify(r.r?.aside) !== '["settings"]' || readFileSync(join(d, "PERSONAL", "APAD.config.md"), "utf8") !== "new one" || readFileSync(join(d, "PERSONAL", "backups", b, "APAD.config.md"), "utf8") !== "old one" || r.r.backups !== `PERSONAL/backups/${b}`) bad.push(`different configs: ${JSON.stringify(r.r)}`); }
    // PERSONAL/state present: merged entry by entry — scratch removed, new entries moved in, same bytes dropped, different kept aside
    // (usage history quietly; anything else reported as session data)
    { const d = fresh({ "state/screens/old.bin": "o", "state/apad.pid": "1", "state/url": "u", "state/usage/a.json": "old", "state/token": "same", "state/foreign-2/token": "f",
        "PERSONAL/state/usage/a.json": "new", "PERSONAL/state/token": "same", "PERSONAL/state/screens/new.bin": "n" });
      const r = await mig(d); const b = one(d);
      if (existsSync(join(d, "state")) || readFileSync(join(d, "PERSONAL", "state", "screens", "old.bin"), "utf8") !== "o" || !existsSync(join(d, "PERSONAL", "state", "screens", "new.bin")) || existsSync(join(d, "PERSONAL", "state", "apad.pid"))
        || readFileSync(join(d, "PERSONAL", "state", "usage", "a.json"), "utf8") !== "new" || readFileSync(join(d, "PERSONAL", "backups", b, "state", "usage", "a.json"), "utf8") !== "old" || r.r?.aside?.length || !existsSync(join(d, "PERSONAL", "state", "foreign-2", "token"))) bad.push(`merge (quiet): ${JSON.stringify(r.r)} ${ls(join(d, "PERSONAL", "state"))}`);
      const d2 = fresh({ "state/sessions.json": "old list", "PERSONAL/state/sessions.json": "new list" }); const r2 = await mig(d2);
      if (JSON.stringify(r2.r?.aside) !== '["session data"]' || readFileSync(join(d2, "PERSONAL", "backups", one(d2), "state", "sessions.json"), "utf8") !== "old list" || readFileSync(join(d2, "PERSONAL", "state", "sessions.json"), "utf8") !== "new list") bad.push(`merge (reported): ${JSON.stringify(r2.r)}`); }
    // a FILE named PERSONAL: kept (swept into backups), the move goes on
    { const d = fresh({ "PERSONAL": "a file", "state/token": "t" }); const r = await mig(d); const b = one(d); const k = ls(join(d, "PERSONAL", "backups", b)).find((x: string) => /^PERSONAL\.not-a-folder-/.test(x));
      if (!k || readFileSync(join(d, "PERSONAL", "backups", b, k), "utf8") !== "a file" || readFileSync(join(d, "PERSONAL", "state", "token"), "utf8") !== "t" || ls(d).some((x: string) => /not-a-folder/.test(x))) bad.push(`file PERSONAL: ${JSON.stringify(r.r)} ${ls(d)}`); }
    // `Personal/` on a case-sensitive drive becomes PERSONAL, then the move merges into it
    { const probe = join(root, "CaSe"); writeFileSync(probe, ""); if (!existsSync(join(root, "case"))) { const d = fresh({ "Personal/APAD.config.md": "mine", "state/token": "t" }); await mig(d);
        if (existsSync(join(d, "Personal")) || readFileSync(join(d, "PERSONAL", "APAD.config.md"), "utf8") !== "mine" || readFileSync(join(d, "PERSONAL", "state", "token"), "utf8") !== "t") bad.push(`Personal/: ${ls(d)}`); } }
    // a Claude login folder inside the APAD folder: moved to PERSONAL/claude, then the value; a crash between the two is finished
    for (const crash of ["", "3"]) {
      const d = fresh({ "APAD.config.md": "## Claude\n- config_dir: my login\n> note kept\n", "my login/.credentials.json": "{\"fake\":2}" });
      if (crash) await mig(d, { APAD_TEST_MIGRATE_CRASH: crash });
      const r = await mig(d); const cfgT = readFileSync(join(d, "PERSONAL", "APAD.config.md"), "utf8");
      if (existsSync(join(d, "my login")) || readFileSync(join(d, "PERSONAL", "claude", ".credentials.json"), "utf8") !== "{\"fake\":2}" || !/- config_dir: PERSONAL\/claude\n/.test(cfgT) || !/> note kept/.test(cfgT) || existsSync(join(d, "PERSONAL", ".migrating-login.json")) || !(r.r?.moved ?? []).includes("Claude login folder")) bad.push(`login folder${crash ? " (crash between move and value)" : ""}: ${JSON.stringify(r.r)} ${cfgT}`);
    }
    // a login folder that IS a program entry (or the runtime / playbook / .git) is never moved: the program would break
    for (const v of ["web", "web/sub", "web/vendor/x", "runtime", "agentic-pipeline-playbook", ".git"]) { const d = fresh({ "PROGRAM.files": "web/\nexc agentic-pipeline-playbook/\n", "APAD.config.md": `## Claude\n- config_dir: ${v}\n`, [`${v}/keep.txt`]: "p" }); const r = await mig(d);
      if (readFileSync(join(d, v, "keep.txt"), "utf8") !== "p" || !readFileSync(join(d, "PERSONAL", "APAD.config.md"), "utf8").includes(`- config_dir: ${v}\n`) || (r.r?.moved ?? []).includes("Claude login folder") || existsSync(join(d, "PERSONAL", "claude"))) bad.push(`login folder = program entry ${v}: ${JSON.stringify(r.r)}`); }
    // a link inside the old state folder is moved as a link: what it points to (outside the APAD folder) is never emptied
    if (!WINS) { const outside = join(root, `outside-${n}`); put(outside, { "keep.bin": "theirs" }); const d = fresh({ "state/sessions.json": "s", "PERSONAL/state/screens/new.bin": "n" }); fs.symlinkSync(outside, join(d, "state", "screens"));
      const r = await mig(d); if (readFileSync(join(outside, "keep.bin"), "utf8") !== "theirs") bad.push(`link in state/ followed: ${JSON.stringify(r.r)} ${ls(outside)}`); }
    // QI-04: the whole old state folder is a link to a place outside the APAD folder: moved as a link, and the user is told
    if (!WINS) { const outside = join(root, `outstate-${n}`); put(outside, { "sessions.json": "theirs" }); const d = fresh({ "server/main.ts": "x" }); fs.symlinkSync(outside, join(d, "state"));
      const r = await mig(d); if (r.r?.linked !== fs.realpathSync(outside) || !fs.lstatSync(join(d, "PERSONAL", "state")).isSymbolicLink() || readFileSync(join(outside, "sessions.json"), "utf8") !== "theirs") bad.push(`state link to outside not reported: ${JSON.stringify(r.r)}`);
      const d2 = fresh({ "elsewhere/sessions.json": "mine" }); fs.symlinkSync("elsewhere", join(d2, "state")); const r2 = await mig(d2); if (r2.r?.linked || JSON.stringify(r2.r?.moved) !== '["state"]') bad.push(`state link inside the folder: ${JSON.stringify(r2.r)}`); }
    { const d = fresh({ "APAD.config.md": "## Claude\n- config_dir: state/claude\n", "state/claude/x": "1" }); await mig(d);
      if (!/- config_dir: state\/claude/.test(readFileSync(join(d, "PERSONAL", "APAD.config.md"), "utf8")) || !existsSync(join(d, "PERSONAL", "state", "claude", "x"))) bad.push("config_dir: state/claude must follow the state folder, unchanged"); }
    // stray sweep: loose copies of the settings → backups (counted), set-aside non-folders → backups; the example stays
    { const d = fresh({ "PERSONAL/APAD.config.md": "c", "APAD.config.md.backup-2026-11-01-10-00-00": "s1", "APAD.config.md.apad-tmp": "s2", "APAD.config (1).md": "s3", ".APAD.config.md.swp": "s4", "#APAD.config.md#": "s5", "state.not-a-folder-1": "f", "APAD.config.example.md": "e" });
      const r = await mig(d); const b = one(d);
      if (r.r?.strays !== 5 || JSON.stringify(ls(d)) !== '["APAD.config.example.md","PERSONAL"]' || ls(join(d, "PERSONAL", "backups", b)).length !== 6) bad.push(`sweep: ${JSON.stringify(r.r)} ${ls(d)}`); }
    // a rename refused (a file held open): pending, still used in place, done on the next run
    { const d = fresh({ "state/token": "t", "APAD.config.md": "c" }); const r = await mig(d, { APAD_TEST_RENAME_FAIL: "state" });
      const w = JSON.parse(Bun.spawnSync([process.execPath, join(APAD_DIR, "server", "layout.ts"), "--where", d], { stdout: "pipe" }).stdout.toString());
      const inPlace = existsSync(join(d, "state", "token")), r2 = await mig(d);
      if (JSON.stringify(r.r?.pending) !== '["state"]' || !w.legacyState || w.legacyConfig || !inPlace || JSON.stringify(r2.r?.moved) !== '["state"]' || r2.r.pending.length || readFileSync(join(d, "PERSONAL", "state", "token"), "utf8") !== "t") bad.push(`refused rename: ${JSON.stringify([r.r, w.legacyState, r2.r])}`); }
    // Windows: a file held open by another program (no sharing) refuses the folder's rename → pending; done once it is closed
    if (WINS) {
      const d = fresh({ "state/token": "t", "state/server.log": "log" });
      const h = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$f = [System.IO.File]::Open($env:F, 'Open', 'ReadWrite', 'None'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); Start-Sleep 60"], { stdout: "pipe", stderr: "pipe", env: { ...process.env, F: join(d, "state", "server.log") } });
      spawnedPids.add(h.pid);
      const rd = h.stdout.getReader(); await Promise.race([rd.read(), Bun.sleep(HANG_MS)]);
      const r = await mig(d); h.kill(); await h.exited; await Bun.sleep(500); const r2 = await mig(d);
      if (JSON.stringify(r.r?.pending) !== '["state"]' || JSON.stringify(r2.r?.moved) !== '["state"]' || readFileSync(join(d, "PERSONAL", "state", "server.log"), "utf8") !== "log") bad.push(`held file: ${JSON.stringify([r.r, r2.r])}`);
    }
    } catch (e) { bad.push(`stopped: ${(e as Error).message}`); }
    return bad;
  }
  { // one way to replace a file: whole, for the owner only, tried again while another program holds the target (Windows), nothing left behind when it fails
    const { writeAtomic } = await import("./atomic"), d = join(tmp, "whole files"), f = join(d, "a.json"), bad: string[] = []; mkdirSync(join(d, "folder"), { recursive: true });
    writeAtomic(f, "one"); if (!WINS && (fs.statSync(f).mode & 0o777) !== 0o600) bad.push("a new file is not the owner's only"); fs.chmodSync(f, 0o644); writeAtomic(f, "two", 0o644);
    if (readFileSync(f, "utf8") !== "two" || (!WINS && (fs.statSync(f).mode & 0o777) !== 0o644)) bad.push("not replaced as told");
    let threw = false; try { writeAtomic(join(d, "folder"), "x"); } catch { threw = true; } if (!threw) bad.push("a folder in its place: no error");
    if (WINS) { // held without sharing; the write's first pause is the event: the holder is told to let go then, and the pause lasts at least until it has, so no slow computer uses up the tries
      const go = join(tmp, "whole files let go"), h = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$f = [System.IO.File]::Open($env:F, 'Open', 'ReadWrite', 'None'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); while (-not [System.IO.File]::Exists($env:GO)) { [System.Threading.Thread]::Sleep(20) }; $f.Close()"], { stdout: "pipe", stderr: "pipe", env: { ...process.env, F: f, GO: go } }); spawnedPids.add(h.pid);
      await Promise.race([h.stdout.getReader().read(), Bun.sleep(HANG_MS)]);
      const wait = Atomics.wait; let pauses = 0, asked = Infinity;
      (Atomics as any).wait = (a: Int32Array, at: number, v: number, ms = 0) => { pauses++; asked = Math.min(asked, ms); writeFileSync(go, ""); for (const end = Date.now() + HANG_MS; Date.now() < end;) try { fs.closeSync(fs.openSync(f, "r+")); break; } catch { wait(a, at, v, 20); } return wait(a, at, v, ms); };
      try { writeAtomic(f, "three"); if (readFileSync(f, "utf8") !== "three") bad.push("held: not written"); } catch (e) { bad.push(`held: ${(e as Error).message}`); } finally { Atomics.wait = wait; writeFileSync(go, ""); }
      if (!pauses) bad.push("held: the write met no held file"); else if (!(asked > 0)) bad.push("held: tried again without a pause"); await Promise.race([h.exited, Bun.sleep(HANG_MS)]);
    }
    if (fs.readdirSync(d).sort().join() !== "a.json,folder") bad.push(`left behind: ${fs.readdirSync(d)}`);
    const own = fs.readdirSync(import.meta.dir).filter((n) => n.endsWith(".ts") && !["atomic.ts", "runtimes.ts", "selftest.ts"].includes(n)).filter((n) => /\brenameSync\((t|tmp),/.test(readFileSync(join(import.meta.dir, n), "utf8"))); // runtimes: a program that is running
    check("a file APAD replaces is written in one step, in one way (server/atomic.ts): private, tried again while Windows holds it, nothing left behind; no part has a rename of its own", !bad.length && !own.length, JSON.stringify({ bad, own }));
  }
  const short = join(tmp, "mm"); mkdirSync(short, { recursive: true });
  let long = join(tmp, "mig long"); while (long.length < 150) long = join(long, "a-long-folder-name-ü"); mkdirSync(long, { recursive: true });
  const [b1, b2] = await Promise.all([matrix(short), matrix(long)]);
  check(`migrate-matrix: fresh, config + state, only one, crash after each step, identical / different settings, merge into PERSONAL/state, FILE named PERSONAL, Personal/, in-folder login folder (+ crash), state/claude, stray sweep, refused rename${WINS ? ", a held file" : ""}; twice (also under a ${long.length}-character path) — nothing lost, a third run changes nothing`,
    !b1.length && !b2.length, [...b1, ...b2.map((x) => "long: " + x)].join(" | "));
}

let fatal = "";
try { await run(); } catch (e) { fatal = (e as Error).message; log(String((e as Error).stack)); }
// leave nothing behind
serverPids.end("SIGTERM"); if (serverPids.running().length) await Bun.sleep(1500);
serverPids.end(); spawnedPids.end("SIGKILL", true);
await fakeBuilt.catch(() => {}); // its compiler writes a temporary file into this folder until it is done (a short `--only` run)
const wrote = TC.compare(SNAP0, TC.snapshot(APAD_DIR, notTested));
check("selftest-leaves-folder-intact: nothing in this APAD folder was added, removed or changed by the run (D60)", wrote.length === 0, TC.show(wrote));
check("cleanup: no spawned process left", !spawnedPids.running().length && !serverPids.running().length);
// before the folders go: a program that runs from them has its folder's name, given to this run alone, in its command line
const stayed = await endLeftPrograms(basename(RUN_TMP)).catch((e) => [(e as Error).message]);
try { (await import(join(APAD_DIR, "server", "playbook.ts"))).removePendingRunDirs(tmp); } catch {} // sync runs the stopped servers left
for (const d of [tmp, ARGV_DIR]) await dropFolder(d).catch((e) => check("cleanup: the folder of this run goes at its end: no program is left that holds it", false, (e as Error).message));
{ // only APAD's own names count: other programs a test starts (the real Claude Code) keep theirs; all go with the folder
  const left = (() => { try { return readdirSync(RUN_TMP).filter((n) => /^apad-/i.test(n)); } catch { return []; } })();
  const files = (d: string, rel = ""): string[] => { const out: string[] = []; try { for (const e of readdirSync(join(d, rel), { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) out.push(...files(d, r)); else out.push(r); } } catch {} return out; };
  const what = (n: string) => { if (!/^apad-sync-/.test(n)) { const f = files(join(RUN_TMP, n)); return f.length ? `${n} (${f.length} file(s): ${f.slice(0, 5).join(", ")})` : n; } try { const d = readdirSync(join(RUN_TMP, n)).find((f) => f.endsWith(".md")); return `${n} (${d ? readFileSync(join(RUN_TMP, n, d), "utf8").split("\n").filter((l) => /^(Playbook|## )/.test(l)).join("; ").slice(0, 300) : "empty"})`; } catch { return n; } };
  check("cleanup: no apad-* folder or file of this run left in its system temp folder, and no program started from there still runs (every test removes and ends its own, also on failure)", !left.length && !stayed.length, (stayed.length ? `still running, ended now: ${stayed.join(" | ")} || ` : "") + left.slice(0, 20).map(what).join(", ") + (left.length > 20 ? ` … ${left.length} in all` : "")); }

const failed = results.filter((r) => !r.ok);
const secs = ((performance.now() - t0) / 1000).toFixed(1);
const onlyNote = AGAIN ? ` (only the phases that failed before: ${[...ONLY!].join(",")})` : ONLY ? ` (only ${[...ONLY].join(",")}; no green record)` : "";
// D126 the record of this run on this code, pass or fail, for the commit gate (tools/commit-gate.ts); a failed run's
// whole output is kept beside it. D60 the green record beside it (`.git/apad-green`, E8): the tree of the working files
// the run passed on — "Create my daily APAD" and `apad release` accept only a clean checkout whose HEAD is exactly that
// tree. A partial run (`--only`) proves nothing about the whole: its failed output is kept, and no record is written.
// `--failed` completes the whole run it belongs to, on the same files, or leaves that run's failure as it is.
const says = (s: string) => { toFile(s); console.log(s); };
const counts = GATE && (!ONLY || AGAIN), tree1 = counts ? treeNow() : "", pbWhy = counts ? PLAYBOOK0 || otherPlaybook() : "", tree = /^[0-9a-f]{40,64}$/.test(TREE0) && tree1 === TREE0 && !pbWhy ? TREE0 : "";
if (counts && !tree) says(`apad selftest: no record of this run: ${/^[0-9a-f]+$/.test(TREE0 + tree1) ? tree1 === TREE0 ? pbWhy : "the files changed while it ran; run it again on the files as they are now" : `git could not name the files under test: ${[TREE0, tree1].find((t) => !/^[0-9a-f]+$/.test(t))}`}`);
if (fatal || failed.length) {
  says(`apad selftest: FAIL — ${results.length - failed.length}/${results.length} checks passed in ${secs}s${onlyNote}; failed: ${[...failed.map((f) => f.name + (f.detail ? ` (${f.detail})` : "")), ...(fatal ? ["fatal: " + fatal] : [])].join("; ")}`);
  // one line for a rerun: `--only` these; the whole run only when nothing but checks outside every phase failed (what a
  // failed phase left behind fails the clean-up check too)
  says(`apad selftest: rerun with ${fatal || !failed.some((f) => f.phase) ? "the whole selftest" : `--only ${[...new Set(failed.map((f) => f.phase).filter(Boolean))].join(",")}`}`);
  if (!fatal && failed.some((f) => f.phase) && failed.some((f) => !f.phase)) says("apad selftest: a check outside these phases failed too: only a whole run shows whether they were its cause");
  // the failed checks' names, machine-readable (names may hold " — ", details "; "): tools/ci-ledger.ts reads this line
  says(`apad selftest: failed checks: ${JSON.stringify(failed.map((f) => f.name))}`);
  let next = AGAIN ? "the rerun failed too: only a whole run that passes clears this code" : ""; // the last line
  if (GATE) try {
    const kept = GATE.keepOutput(APAD_DIR, readFileSync(OUTPUT, "utf8"), /^[0-9a-f]+$/.test(TREE0) ? TREE0 : undefined);
    if (tree && !AGAIN) {
      const outside = [...failed.filter((f) => !f.phase).map((f) => f.name), ...(fatal ? ["fatal: " + fatal] : [])], bad = [...new Set(failed.flatMap((f) => f.phase ? [f.phase] : []))];
      GATE.record(APAD_DIR, tree, "fail", [...failed.map((f) => f.name), ...(fatal ? ["fatal: " + fatal] : [])], kept, { failed: bad, passed: [...new Set([...begun, ...results.flatMap((r) => r.phase ? [r.phase] : [])])].filter((p) => !bad.includes(p)), outside }, MARK);
      const r = GATE.rerunOf(APAD_DIR, tree);
      if ("why" in r) next = `only a whole run clears this code: ${r.why}`;
      else if (r.first.log === kept) next = `if the code is right and only the test slipped: \`${GATE.RUN} --failed\`, on these files as they are, runs just ${bad.join(",")} again, once, and completes this run`;
    }
    console.log(`apad selftest: the whole output of this run is kept: ${kept}`);
  } catch (e) { console.log(`apad selftest: the output could not be kept: ${(e as Error).message}`); }
  if (next) console.log(`apad selftest: ${next}`);
  process.exit(1);
}
let completes = "", exit = 0; // a `--failed` that completes nothing is no success, whatever its phases said
if (AGAIN) {
  const silent = [...ONLY!].filter((p) => !results.some((r) => r.phase === p));
  // what failed must have run again and passed; a check that only stands for a phase or suite that broke off has no passing form
  const plain = (n: string) => n.replace(/\d+(?:[.,]\d+)*/g, "#"); // a name may hold a time or a count
  const unseen = AGAIN.first.failed.filter((n) => !/\bran to (the|its) end$/.test(n) && !results.some((r) => plain(r.name) === plain(n) && r.ok)); let why = tree ? "" : "see the line above";
  if (tree) try { why = silent.length ? `no check ran in ${silent.join(",")}` : unseen.length ? `what failed first did not run again: ${unseen.join("; ")}` : GATE!.completeRerun(APAD_DIR, tree, AGAIN) ?? ""; } catch (e) { why = (e as Error).message; }
  exit = why ? 1 : 0; completes = why ? `; the run that failed is not completed: ${why}. Run the whole selftest` : `; completes the whole run of ${AGAIN.first.at}, the record is green. Failed first: ${AGAIN.first.failed.join("; ")}${AGAIN.first.log ? ` (output: ${AGAIN.first.log})` : ""}`;
} else if (MARK && !tree) rmSync(MARK, { force: true }); // it passed, on files that changed meanwhile: nothing against the code
else if (GATE && tree) try { GATE.record(APAD_DIR, tree, "pass", [], null, undefined, MARK); GATE.recordGreen(APAD_DIR, tree); } catch (e) { says(`apad selftest: no record of this run: ${(e as Error).message}`); }
console.log(`apad selftest: PASS — ${results.length}/${results.length} checks in ${secs}s${onlyNote}${completes}`);
process.exit(exit);

// ================= D95-D97: what happens when a session starts (Remote Control, git, other sessions) =================
async function sessionStartPhase() {
  const { SessionManager, Session, rcName } = await import("./sessions");
  const { loadConfig } = await import("./config");
  let nCfg = 0; const cfgOf = (t: string) => { const f = join(tmp, `ss-cfg-${nCfg++}.md`); writeFileSync(f, t); return loadConfig(f); };
  { // D141 (h): "End session" takes a session off the list only where nothing is lost by that
    const { transcriptPath } = await import("./projects");
    const home = join(tmp, "end-home"), proj = join(tmp, "end projects", "one"), other = join(tmp, "end elsewhere"); for (const d of [proj, other]) mkdirSync(d, { recursive: true });
    const cfg = cfgOf(`## Claude\n- config_dir: ${home}\n`), mgr = new SessionManager(cfg, join(tmp, "end-state"), { file: (id: string) => join(tmp, "end-usage", `${id}.json`), forget() {}, turn: () => null, closeTurns() {} } as any);
    mgr.listed = () => [{ path: proj }];
    let n = 0; const add = (o: any, cwd: string | null = o.path ?? proj) => {
      const id = `end-${++n}`, sid = `${String(n).padStart(8, "0")}-2222-4333-8444-555555555555`, path = o.path ?? proj, f = transcriptPath(cfg, path, sid);
      if (cwd) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, `${JSON.stringify({ type: "user", cwd })}\n`); }
      mgr.sessions.set(id, new Session({ id, path, name: "one", label: "", mode: "new", resumeId: null, extra: [], claudeSessionId: sid, transcriptPath: null, startedAt: "", endedAt: "", exitCode: 0, state: "ended", ...o }, mgr, 80, 24)); return id;
    };
    const cases: [string, string, boolean][] = [
      ...["new", "continue", "resume", "pick"].map((mode): [string, string, boolean] => [mode, add({ mode }), true]),
      ["no conversation", add({}, null), false], ["the Playbook", add({ mode: "playbook", path: other }), false], ["the APAD folder", add({ mode: "apaddir" }), false],
      ["an untrusted project's helper", add({ mode: "integrate", integrate: { pb: other, untrusted: true, opening: "x" } }), false], ["a trusted one's", add({ mode: "integrate", integrate: { pb: other, untrusted: false, opening: "x" } }), false],
      ["a folder that is not listed", add({ path: other }), false], ["options of the user's own", add({ extra: ["--permission-mode", "plan"] }), false], ["a conversation that says another folder", add({}, other), false]];
    const told = new Map(mgr.list().map((x) => [x.id, x.endRemoves])), got: string[] = [];
    for (const [what, id, want] of cases) { const r = await mgr.end(id); if (r?.removed !== want || mgr.sessions.has(id) === want || told.get(id) !== want) got.push(`${what}: ${JSON.stringify(r)}, told ${told.get(id)}`); }
    check("End session: a session leaves the list only where the History of a listed project's page offers its conversation and nothing of its guards is lost; any other stands in History itself, and the answer and the list say which (D141)", got.length === 0 && (await mgr.end("none")) === null, got.join("; "));
  }
  // Remote Control (D95): the rules, straight on the method (no server needed)
  const meta = (o: any = {}) => ({ id: "x", path: "/p/proj", name: "proj", label: "fix it", mode: "new", resumeId: null, extra: [], claudeSessionId: null, transcriptPath: null, startedAt: "", endedAt: null, exitCode: null, state: "live", ...o });
  const rc = (cfgText: string, o: { caps?: any; signIn?: any; machineSignIn?: any; meta?: any; env?: Record<string, string>; refused?: boolean } = {}) => {
    const keep: Record<string, string | undefined> = {}; for (const [k, v] of Object.entries(o.env ?? {})) { keep[k] = process.env[k]; process.env[k] = v; }
    try { const m = meta(o.meta); const a = SessionManager.prototype.rcArg.call({ cfg: cfgOf(cfgText), caps: o.caps ?? {}, rcKnown: o.caps?.remoteControl === false ? false : o.caps?.remoteControl === null ? null : true, rcRefused: !!o.refused, signIn: o.signIn ?? { state: "machine", method: "claude.ai" }, machineSignIn: o.machineSignIn ?? null }, m); return { a, rc: m.rc, m }; }
    finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
  };
  const on = rc("## Portal\n- device_name: Laptop\n"), named = rc(""), off = rc("## Claude\n- remote_control: no\n"), tokenC = rc("## Claude\n- oauth_token: sk-ant-" + "oat01-" + "x".repeat(60) + "\n");
  const key = rc("## Claude\n- api_key: sk-ant-" + "api03-" + "x".repeat(60) + "\n"), old = rc("", { caps: { remoteControl: false } }), out = rc("", { signIn: { state: "none" } }), consoleL = rc("", { signIn: { state: "machine", method: "console" } });
  const notYet = rc("", { caps: { remoteControl: null } }), refused = rc("", { refused: true }), again = rc("", { meta: { noRc: true } });
  check("remote control: left out while APAD does not know yet whether this Claude Code lists the option, and after it stopped right away with it (R10-01, R10-02)",
    [notYet, refused, again].every((x) => x.a.length === 0 && x.rc?.on === false) && /still checking/.test(notYet.rc!.why!) && /stopped right away/.test(refused.rc!.why!), JSON.stringify({ notYet, refused, again }));
  const own = rc("", { meta: { extra: ["--rc", "mine"] } }), envB = rc("", { env: { ANTHROPIC_BASE_URL: "https://example.invalid" } }), unknown = rc("", { signIn: { state: "unknown" } });
  check("remote control: on by default, named ‹device_name or this computer's name› · ‹project› · ‹label›; left out with a plain reason when switched off, with the portable token, an API key, no or another sign-in, an old Claude Code, a non-Anthropic service; the user's own --rc wins; an unknown sign-in still asks (D95)",
    on.a.join("|") === "--remote-control|Laptop · proj · fix it" && named.a[1] === `${hostname()} · proj · fix it` && unknown.a.length === 2
    && [off, tokenC, key, old, out, consoleL, envB].every((x) => x.a.length === 0 && x.rc?.on === false && !!x.rc.why) && /Settings/.test(off.rc!.why!) && /portable/.test(tokenC.rc!.why!) && /API key/.test(key.rc!.why!) && /too old/.test(old.rc!.why!) && /ANTHROPIC_BASE_URL/.test(envB.rc!.why!)
    && own.a.length === 0 && own.rc?.on === true && own.rc.own === true,
    JSON.stringify({ on, named, off, tokenC, key, old, out, consoleL, own, envB, unknown }));
  { // D113: with the portable token, Remote Control uses this computer's own claude.ai login, and the session gets no token
    const tok = "## Claude\n- oauth_token: sk-ant-" + "oat01-" + "y".repeat(60) + "\n", tCfg = cfgOf(tok);
    const tOwn = rc(tok, { signIn: { state: "token" }, machineSignIn: { state: "machine", method: "claude.ai" } });
    const tCon = rc(tok, { signIn: { state: "token" }, machineSignIn: { state: "machine", method: "console" } }), tExp = rc(tok, { signIn: { state: "token" }, machineSignIn: { state: "expired", method: "claude.ai" } });
    const tOff = rc(tok + "- remote_control: no\n", { signIn: { state: "token" }, machineSignIn: { state: "machine", method: "claude.ai" } });
    const { Session } = await import("./sessions") as any;
    const envOf = (m: any) => Session.prototype.envFor.call({ argv: [], meta: m, mgr: { usageDir: tmp } }, tCfg);
    check("remote control with the portable token: on with this computer's own claude.ai login, and that session starts without the token; off (with the reason) with no, an expired or a non-claude.ai own login, or when switched off (D113)",
      tOwn.a[0] === "--remote-control" && tOwn.rc?.machineLogin === true && !("CLAUDE_CODE_OAUTH_TOKEN" in envOf(tOwn.m)) && tokenC.rc?.on === false && /no claude\.ai sign-in of its own/.test(tokenC.rc!.why!)
      && [tCon, tExp, tOff].every((x) => x.a.length === 0 && x.rc?.on === false) && /^sk-ant-oat01-/.test(envOf(tOff.m).CLAUDE_CODE_OAUTH_TOKEN ?? "") && /^sk-ant-oat01-/.test(envOf(tCon.m).CLAUDE_CODE_OAUTH_TOKEN ?? ""),
      JSON.stringify({ tOwn: tOwn.rc, tCon: tCon.rc, tExp: tExp.rc, tOff: tOff.rc }));
  }
  check("remote control name: helpers by their job, control and direction characters removed, at most 80 characters (D95)",
    rcName("Laptop", { mode: "helper", name: "x", path: "/a", label: "" }) === "Laptop · APAD settings helper" && rcName("Laptop", { mode: "sync", path: "/a", label: "" }) === "Laptop · playbook sync"
    && rcName("Lap\u202etop\x07", { mode: "new", name: "p", path: "/a", label: "a\nb" }) === "Laptop · p · a b" && rcName("D".repeat(50), { mode: "new", name: "p".repeat(50), path: "/a", label: "" }).length === 80);
  { // Q4: one append option in every argv APAD builds (Remote Control refuses two), however many sources add instructions
    const { UsageStore } = await import("./usage");
    const aBase = join(tmp, "append"), aProj = join(aBase, "proj"), aPb = join(aBase, "pb"); mkdirSync(aProj, { recursive: true }); mkdirSync(aPb, { recursive: true });
    const apadP = join(aBase, "apad-prompt.md"); writeFileSync(apadP, "APAD-TEXT");
    const mgrOf = (rcOn: boolean) => {
      const st = join(aBase, `st-${rcOn}`); mkdirSync(st, { recursive: true });
      const m = new SessionManager(cfgOf(`## Projects\n- root: ${aBase}\n## Claude\n- command: claude\n- remote_control: ${rcOn ? "yes" : "no"}\n`), st, new UsageStore(st, () => "subscription"), join(aBase, "work"));
      Object.assign(m, { rcKnown: true, signIn: { state: "machine", method: "claude.ai" }, apadPrompt: apadP, askText: "" }); return m;
    };
    const metaA = (o: any) => meta({ id: crypto.randomUUID(), path: aProj, claudeSessionId: crypto.randomUUID(), ...o });
    const kinds: [string, any][] = [["new", {}], ["continue", { mode: "continue" }], ["resume", { mode: "resume", resumeId: crypto.randomUUID() }], ["pick", { mode: "pick" }],
      ["helper", { mode: "helper", path: join(aBase, "work") }], ["integrate", { mode: "integrate", integrate: { pb: aPb, untrusted: false, opening: "x" } }],
      ["sync", { mode: "sync", path: aPb, argvOverride: ["go", "@SETTINGS", "--session-id", "sid", "--append-system-prompt-file", join(APAD_DIR, "prompts", "playbook-sync.md"), "--allowedTools", "Read"] }]];
    const count = (a: string[]) => a.filter((x) => /^--append-system-prompt(-file)?(=|$)/.test(x)).length;
    const fileOf = (a: string[]) => { const i = a.indexOf("--append-system-prompt-file"); try { return readFileSync(a[i + 1], "utf8"); } catch { return null; } };
    const bad: string[] = [];
    for (const rcOn of [true, false]) {
      const mg = mgrOf(rcOn);
      for (const [k, o] of kinds) {
        const m = metaA(o), a = mg.buildArgv(m), txt = fileOf(a);
        const helperFile = k === "helper" ? "setup.md" : k === "integrate" ? "integrate.md" : k === "sync" ? "playbook-sync.md" : null;
        const want = helperFile ? readFileSync(join(APAD_DIR, "prompts", helperFile), "utf8") + "\n\nAPAD-TEXT" : null;
        const ok = count(a) === 1 && a.includes("--remote-control") === rcOn && (want ? txt === want : a[a.indexOf("--append-system-prompt-file") + 1] === apadP);
        if (!ok) bad.push(`${k} rc=${rcOn}: ${count(a)} ${JSON.stringify(a.filter((x) => !x.startsWith("{"))).slice(0, 300)} ${JSON.stringify(txt)?.slice(0, 80)}`);
      }
    }
    const mg = mgrOf(true);
    const mText = metaA({ extra: ["--append-system-prompt", "MINE", "-x"] }), aText = mg.buildArgv(mText), tText = fileOf(aText);
    const ownF = join(aBase, "own.md"); writeFileSync(ownF, "OWN-FILE");
    const mBoth = metaA({ extra: ["--append-system-prompt-file=" + ownF, "--append-system-prompt", "MINE"] }), aBoth = mg.buildArgv(mBoth);
    const mGone = metaA({ extra: ["--append-system-prompt-file", join(aBase, "missing.md")] }), aGone = mg.buildArgv(mGone);
    const pv = mg.buildArgv(metaA({ extra: ["--append-system-prompt", "MINE"] }), false), pvFile = pv[pv.indexOf("--append-system-prompt-file") + 1];
    { // D101 (i): with private notes on, a session the user starts in a project gets the notes text too, in the same option
      const notesP = join(aBase, "notes-prompt.md"), mn = mgrOf(true), asked: string[] = []; writeFileSync(notesP, "NOTES-TEXT"); Object.assign(mn, { notesPrompt: notesP, notesTold: (p: string) => { asked.push(p); return { told: true }; } });
      const got = [...kinds, ["playbook", { mode: "playbook", path: aPb }], ["apaddir", { mode: "apaddir" }], ["mine", { extra: ["--append-system-prompt", "MINE"] }]].map(([k, o]: any) => { const a = mn.buildArgv(metaA(o)), t = fileOf(a) ?? ""; return `${k} ${count(a)} ${/NOTES-TEXT/.test(t)}${k === "new" || k === "mine" ? ` ${JSON.stringify(t)}` : ""}`; }), task = mn.buildArgv(metaA({ mode: "task", rawArgv: ["x"] }));
      Object.assign(mn, { notesTold: () => ({ told: false }) }); const offA = mn.buildArgv(metaA({}));
      check("append: with private notes on, a session in a project is told where to keep notes, in the one option; helpers, the playbook's and the APAD folder's session and a task are not; off → as before",
        got.join("|") === ['new 1 true "APAD-TEXT\\n\\nNOTES-TEXT"', "continue 1 true", "resume 1 true", "pick 1 true", "helper 1 false", "integrate 1 false", "sync 1 false", "playbook 1 false", "apaddir 1 false", 'mine 1 true "MINE\\n\\nAPAD-TEXT\\n\\nNOTES-TEXT"'].join("|") && task.join() === "x" && asked.every((p) => p === aProj) && offA[offA.indexOf("--append-system-prompt-file") + 1] === apadP, `${got.join(" | ")} ${task} ${asked}`);
    }
    { // D101 (m): the folder for Claude's memory
      let asked = 0; const mem = join(aProj, "agent", "private", "memory"), mm = mgrOf(true), mem2 = (o: any, write = true) => { const a = mm.buildArgv(metaA(o), write), i = a.indexOf("--settings"); return i < 0 ? undefined : JSON.parse(a[i + 1]).autoMemoryDirectory; }, notesTold = () => ({ told: true, home: true, memory: () => { asked++; return mem; } });
      Object.assign(mm, { notesTold }); const older = kinds.map(([, o]: any) => mem2(o)), n0 = asked; mm.memoryKnown = true; const got = [...kinds, ["playbook", { mode: "playbook", path: aPb }], ["apaddir", { mode: "apaddir" }]].map(([k, o]: any) => `${k} ${mem2(o) === mem}`), n1 = asked, shown = mem2({}, false), red = mem2({ reduced: true }), n2 = asked;
      Object.assign(mm, { notesTold: () => ({ told: true, home: true, memory: () => null }) }); const none = mem2({});
      check("Claude's memory: a session in a project gets its folder in the notes; helpers, the playbook's and the APAD folder's session do not; an older Claude Code, a preview and a start without APAD's settings neither get it nor copy anything", got.join("|") === "new true|continue true|resume true|pick true|helper false|integrate false|sync false|playbook false|apaddir false" && older.every((x) => x === undefined) && !n0 && n1 === 4 && shown === undefined && red === undefined && n2 === n1 && none === undefined, JSON.stringify([got, older, n0, n1, shown, n2]));
    }
    const removed = await (async () => { const s: any = { meta: mText, kill: async () => {}, viewers: new Set(), running: false }; (mg as any).sessions.set(mText.id, s); const f = mg.promptFile(mText.id), had = existsSync(f); await mg.remove(mText.id); return had && !existsSync(f); })();
    const mRed = metaA({ reduced: true, extra: ["--append-system-prompt", "MINE"] }), red = mg.buildArgv(mRed);
    check("append: one option in new/continue/resume/pick/helper/integrate/sync, Remote Control on and off; the user's own text merged; an unreadable user file → theirs kept, APAD's dropped",
      !bad.length && count(aText) === 1 && tText === "MINE\n\nAPAD-TEXT" && aText.includes("-x") && count(aBoth) === 1 && fileOf(aBoth) === "OWN-FILE\n\nMINE\n\nAPAD-TEXT"
        && JSON.stringify(aGone.filter((x) => /^--append/.test(x) || x.endsWith("missing.md"))) === JSON.stringify(["--append-system-prompt-file", join(aBase, "missing.md")]) && (mGone.dropped ?? []).includes("artifact copy instructions")
        && count(pv) === 1 && !existsSync(pvFile) && removed && JSON.stringify(red.filter((x) => /^--append|^MINE$/.test(x))) === '["--append-system-prompt","MINE"]' && (mRed.dropped ?? []).includes("artifact copy instructions"),
      `${bad.join(" | ")} text=${JSON.stringify(tText)} both=${JSON.stringify(fileOf(aBoth))} gone=${JSON.stringify(aGone.filter((x) => /^--append|missing/.test(x)))} ${JSON.stringify(mGone.dropped)} pv=${count(pv)} ${existsSync(pvFile)} removed=${removed} red=${count(red)} ${JSON.stringify(mRed.dropped)}`);
  }
  const cfgBad = cfgOf("## Claude\n- remote_control: maybe\n## Portal\n- device_name: " + "x".repeat(41) + "\n## Projects\n- project_git_check: perhaps\n- parallel_check: 1\n");
  const cfgDef = cfgOf("");
  check("config: done_sound is yes or no, absent = yes (D111)", cfgDef.doneSound === true && cfgOf("## Portal\n- done_sound: no\n").doneSound === false
    && cfgOf("## Portal\n- done_sound: yes\n").doneSound === true && cfgOf("## Portal\n- done_sound: loud\n").errors.some((e: string) => /done_sound "loud" must be yes or no/.test(e)));
  check("config: remote_control, project_git_check, parallel_check are yes or no (absent = yes); device_name at most 40 characters (D95-D97)",
    cfgBad.errors.length === 4 && cfgDef.remoteControl === true && cfgDef.gitCheck === true && cfgDef.parallelCheck === true && cfgDef.deviceName === "" && cfgOf("## Claude\n- remote_control: no\n").remoteControl === false, JSON.stringify(cfgBad.errors));
  // connected or not: Claude Code's own list of running sessions (never its .key files)
  const cd = join(tmp, "rc-claude"); mkdirSync(join(cd, "sessions"), { recursive: true });
  writeFileSync(join(cd, "sessions", "101.json"), JSON.stringify({ pid: 101, sessionId: "s-1", bridgeSessionId: "session_01AbCdEfGh" }));
  writeFileSync(join(cd, "sessions", "102.json"), JSON.stringify({ pid: 102, sessionId: "s-2" }));
  writeFileSync(join(cd, "sessions", "101.abc.key"), "never read");
  const mk = (sid: string) => ({ running: true, meta: meta({ claudeSessionId: sid, rc: { on: true, name: "n", link: null } }) });
  const fakeMgr: any = { sessions: new Map([["a", mk("s-1")], ["b", mk("s-2")], ["c", mk("s-9")]]), cfg: cfgOf(`## Claude\n- config_dir: ${cd}\n`), changed() { this.n = (this.n ?? 0) + 1; } };
  const ch1 = SessionManager.prototype.pollRemote.call(fakeMgr), ch2 = SessionManager.prototype.pollRemote.call(fakeMgr);
  check("remote control: connected → the session links to its claude.ai page, from Claude Code's own session list; not connected → no link; unchanged → no push (D95)",
    ch1 === true && ch2 === false && fakeMgr.sessions.get("a").meta.rc.link === "https://claude.ai/code/session_01AbCdEfGh" && fakeMgr.sessions.get("b").meta.rc.link === null && fakeMgr.n === 1);
}

// D96: is the project up to date with its git server (real git, local repositories standing in for the server)
async function gitCheckPhase() {
  const { GitChecker, reachOf, words } = await import("./gitcheck");
  const d = join(tmp, "gitcheck"), up = join(d, "up.git"), a = join(d, "a"), b = join(d, "b");
  mkdirSync(d, { recursive: true });
  const G = (cwd: string, ...x: string[]) => testGit(["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "protocol.file.allow=always", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...x]).out;
  G(d, "init", "-q", "--bare", up); G(d, "clone", "-q", up, a); G(a, "config", "core.autocrlf", "false"); // Git for Windows' system default would write "\r\n" on checkout
  writeFileSync(join(a, "f.txt"), "1\n"); G(a, "add", "-A"); G(a, "commit", "-qm", "one"); G(a, "push", "-q", "-u", "origin", "HEAD:main"); G(a, "branch", "-q", "--set-upstream-to=origin/main");
  G(d, "clone", "-q", up, b);
  // the stand-in server is a local folder that always answers: 120 s is a hang guard; the product's 15 s is for a real server, and a local one that answers must not fail on machine speed
  const gc = new GitChecker(() => "", "git", 120_000);
  const s1 = await gc.check(a, { fetch: true });
  for (const n of ["two", "three: the newest"]) { writeFileSync(join(b, "f.txt"), n + "\n"); G(b, "commit", "-qam", n); }
  G(b, "push", "-q");
  const s2 = await gc.check(a, { fetch: true });
  writeFileSync(join(a, "f.txt"), "local edit\n");
  const s3 = await gc.check(a), refused = await gc.fastForward(a), kept = readFileSync(join(a, "f.txt"), "utf8") === "local edit\n";
  G(a, "checkout", "-q", "--", "f.txt");
  const done = await gc.fastForward(a), s4 = gc.get(a)!;
  writeFileSync(join(a, "g.txt"), "x\n"); G(a, "add", "-A"); G(a, "commit", "-qm", "mine");
  const s5 = await gc.check(a, { fetch: true });
  writeFileSync(join(b, "h.txt"), "y\n"); G(b, "add", "-A"); G(b, "commit", "-qm", "theirs"); G(b, "pull", "-q", "--rebase"); G(b, "push", "-q");
  const s6 = await gc.check(a, { fetch: true });
  check("git check: up to date / behind 2 (with the newest commit, Get the newer version offered) / changes here → not offered, fast-forward refused / clean → fast-forwarded / ahead 1 / diverged (D96)",
    s1.state === "up-to-date" && s1.short === "✓ git" && s2.state === "behind" && s2.behind === 2 && s2.latest?.subject === "three: the newest" && s2.canUpdate && /2 newer saved changes/.test(s2.text)
    && s3.dirty === 1 && !s3.canUpdate && !!refused && /never risks them/.test(refused) && s3.state === "behind" && kept
    && done === null && s4.state === "up-to-date" && readFileSync(join(a, "f.txt"), "utf8") === "three: the newest\n" && s5.state === "ahead" && s5.ahead === 1 && s6.state === "diverged" && /have to be put together/.test(s6.text),
    JSON.stringify([s1.state, s1.short, s1.reach, s2.state, s2.behind, s2.canUpdate, s2.text, s3.dirty, refused, done, s4.state, s5.state, s5.ahead, s6.state, s6.text]));
  // R10-03: the server's branch deleted → said, not "up to date"
  const gb = join(d, "gone"); G(d, "clone", "-q", up, gb); G(gb, "config", "core.autocrlf", "false"); G(gb, "checkout", "-q", "-b", "feat"); G(gb, "push", "-q", "-u", "origin", "feat");
  const gOk = await gc.check(gb, { fetch: true }); G(b, "push", "-q", "origin", ":feat");
  const gGone = await gc.check(gb, { fetch: true });
  check("git check: a branch deleted on the server is said as such, with no ✓ (R10-03)", gOk.state === "up-to-date" && gGone.state === "gone" && /no longer exists on origin/.test(gGone.text) && gGone.short !== "✓ git", JSON.stringify([gOk.state, gOk.detail ?? "", gGone.state, gGone.detail ?? "", gGone.text]));
  { // a git that does not answer is no statement about the folder: never "no history", "not linked" or "up to date"
    const noGit = await new GitChecker(() => "", join(d, "no-such-git"), 120_000).check(a, {});
    check("git check: git not answering → said as unknown (with git's words for the log), not as a folder without history", noGit.state === "unknown" && noGit.short === "git ?" && !!noGit.detail && /could not read/.test(noGit.text), JSON.stringify([noGit.state, noGit.detail, noGit.text])); }
  // the other states
  const plain = join(d, "plain"), loc = join(d, "local"), det = join(d, "det"); mkdirSync(plain, { recursive: true }); mkdirSync(loc, { recursive: true });
  G(loc, "init", "-q"); writeFileSync(join(loc, "x"), "1"); G(loc, "add", "-A"); G(loc, "commit", "-qm", "x");
  G(d, "clone", "-q", up, det); G(det, "checkout", "-q", "--detach");
  G(b, "checkout", "-q", "-b", "side");
  const busyGd = join(a, ".git"); writeFileSync(join(busyGd, "MERGE_HEAD"), "0".repeat(40) + "\n");
  const [sp, sl, sd, sn, sb] = [await gc.check(plain), await gc.check(loc), await gc.check(det), await gc.check(b), await gc.check(a)];
  rmSync(join(busyGd, "MERGE_HEAD"));
  check("git check: not a git folder / history only here / not on a branch / a branch not linked to the server / a merge in progress — each said in plain words, only the last three with a chip (D96)",
    sp.state === "not-git" && sp.short === "" && sl.state === "no-remote" && sl.short === "" && sd.state === "detached" && sn.state === "no-upstream" && /not linked/.test(sn.text) && sb.state === "busy" && /^Putting two versions together was started and not finished\./.test(sb.text) && !/alone/.test(sb.text),
    JSON.stringify([sp.state, sl.state, sd.state, sn.state, sb.state, sb.text]));
  // a server that cannot be reached: said, the counts as of the last fetch, never a prompt, back within the time limit
  G(b, "checkout", "-q", "main");
  G(a, "remote", "set-url", "origin", "http://127.0.0.1:9/nothing.git");
  const so = await gc.check(a, { fetch: true });
  G(a, "remote", "set-url", "origin", up);
  check("git check: an unreachable server is said (offline?), compared with what was fetched before; no prompt (D96)",
    so.reach?.kind === "offline" && so.state === "diverged" && /^APAD could not reach origin just now \(offline\?\)\. As of the last time it answered/.test(so.text) && !/checked/.test(so.text), JSON.stringify([so.reach, so.state]));
  // R10-04: up to date as far as known, the server not reached → never "checked just now"
  const uq = words({ ...so, state: "up-to-date", ahead: 0, behind: 0, fetchedAt: null } as any).text;
  check("git check: an unreachable server comes first; up to date only \"as of what this folder last knew\", never \"checked just now\" (R10-04)", /^APAD could not reach origin just now \(offline\?\)\. As of what this folder last knew of it: up to date with origin\/main\.$/.test(uq), uq);
  // R10-07: git's own words never shown; a password prompt is a sign-in, a missing repository is said, a refused address kind too
  const pw = reachOf("fatal: unable to get password from user", false), ex = reachOf("fatal: transport 'ext' not allowed", false), nf = reachOf("fatal: '/no/such' does not appear to be a git repository\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.", false);
  const ws3 = [pw, ex, nf].map((r) => words({ ...so, reach: r } as any).text);
  check("git check: git's refusals in plain words — a password prompt is a sign-in, a missing repository and a refused address kind are said; git's own lines never shown (R10-07)",
    pw.kind === "auth" && ex.kind === "blocked" && nf.kind === "notfound" && /Sign-in & secrets/.test(ws3[0]) && /no such repository/.test(ws3[2]) && /for safety/.test(ws3[1]) && !ws3.some((t) => /fatal|repository exists/.test(t)), JSON.stringify(ws3));
  check("git check: git's refusals sorted into offline / sign-in needed / other (D96)",
    reachOf("fatal: could not read Username for 'https://github.com': terminal prompts disabled", false).kind === "auth" && reachOf("git@github.com: Permission denied (publickey).", false).kind === "auth"
    && reachOf("fatal: unable to access 'https://x/': Could not resolve host: x", false).kind === "offline" && reachOf("", true).kind === "offline" && reachOf("fatal: weird", false).kind === "other"
    && /Sign-in & secrets/.test(words({ ...so, reach: { kind: "auth", detail: "" } } as any).text));
  // submodules: reported, never touched
  const sup = join(d, "sup"); mkdirSync(sup, { recursive: true }); G(sup, "init", "-q"); G(sup, "submodule", "add", "-q", up, "sub"); G(sup, "commit", "-qm", "with sub");
  const subGit = join(sup, "sub"); writeFileSync(join(subGit, "z"), "1"); G(subGit, "add", "-A"); G(subGit, "commit", "-qm", "moved on");
  const ss = await gc.check(sup);
  check("git check: a submodule not at the version the project records is named, and left as it is (D96)", ss.submodules.join() === "sub" && /sub \(a submodule\) is not at the version/.test(ss.text), JSON.stringify([ss.submodules, ss.text]));
  // Get the newer version takes along a submodule that was at the recorded version, on its own branch, fetching the new commit
  const subUp = join(d, "subup.git"), supUp = join(d, "supup.git"), seed = join(d, "seed"), here = join(d, "here"), there = join(d, "there");
  G(d, "init", "-q", "--bare", subUp); G(d, "init", "-q", "--bare", supUp); G(d, "clone", "-q", subUp, seed);
  writeFileSync(join(seed, "s"), "1\n"); G(seed, "add", "-A"); G(seed, "commit", "-qm", "s1"); G(seed, "push", "-q", "origin", "HEAD:main");
  G(d, "clone", "-q", supUp, there); G(there, "checkout", "-q", "-b", "main"); G(there, "submodule", "add", "-q", subUp, "pb"); G(there, "commit", "-qm", "with pb"); G(there, "push", "-q", "-u", "origin", "main");
  G(d, "clone", "-q", "--recurse-submodules", supUp, here); G(join(here, "pb"), "checkout", "-q", "main"); G(join(here, "pb"), "config", "core.autocrlf", "false"); // Git for Windows' system default would write "\r\n" on checkout
  const pbThere = join(there, "pb"); G(pbThere, "checkout", "-q", "main"); writeFileSync(join(pbThere, "s"), "2\n"); G(pbThere, "commit", "-qam", "s2"); G(pbThere, "push", "-q", "origin", "main");
  G(there, "add", "pb"); G(there, "commit", "-qm", "pointer to s2"); G(there, "push", "-q");
  await gc.check(here, { fetch: true });
  const subFf = await gc.fastForward(here), sAfter = gc.get(here)!, pbHere = join(here, "pb");
  check("git check: Get the newer version takes a submodule that was at the recorded version to the new one, on its branch, fetching it first",
    subFf === null && sAfter.state === "up-to-date" && sAfter.submodules.length === 0 && readFileSync(join(pbHere, "s"), "utf8") === "2\n" && G(pbHere, "symbolic-ref", "--short", "HEAD") === "main",
    JSON.stringify([subFf, sAfter.state, sAfter.submodules, G(pbHere, "log", "--oneline", "-1"), readFileSync(join(pbHere, "s"), "utf8"), G(pbHere, "symbolic-ref", "--short", "HEAD")]));
  // a submodule with changes of its own is left as it is, and said
  writeFileSync(join(pbThere, "s"), "3\n"); G(pbThere, "commit", "-qam", "s3"); G(pbThere, "push", "-q", "origin", "main"); G(there, "add", "pb"); G(there, "commit", "-qm", "pointer to s3"); G(there, "push", "-q");
  writeFileSync(join(pbHere, "s"), "mine\n");
  await gc.check(here, { fetch: true });
  const subKeep = await gc.fastForward(here), sKept = gc.get(here)!;
  check("git check: Get the newer version leaves a submodule with changes of its own as it is, and names it",
    subKeep === null && sKept.state === "up-to-date" && sKept.submodules.join() === "pb" && readFileSync(join(pbHere, "s"), "utf8") === "mine\n", JSON.stringify([subKeep, sKept.state, sKept.submodules]));
}

// D97/D98: other sessions on the same project — this computer (Claude Code's own list), other devices (the git server)
async function parallelPhase() {
  const { parseAgents, repoKey, machineSessions, projectOf } = await import("./parallel");
  const { GitChecker } = await import("./gitcheck");
  const d = join(tmp, "parallel"); mkdirSync(d, { recursive: true });
  const G = (cwd: string, ...x: string[]) => testGit(["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...x]).out;
  const proj = join(d, "proj"), wt = join(d, "proj-wt"), other = join(d, "other"); mkdirSync(proj); mkdirSync(other);
  G(proj, "init", "-q"); writeFileSync(join(proj, "f"), "1"); G(proj, "add", "-A"); G(proj, "commit", "-qm", "1"); G(proj, "worktree", "add", "-q", wt);
  const parsed = parseAgents(JSON.stringify([{ pid: 5, cwd: proj, kind: "interactive", sessionId: "s5", startedAt: 1, status: "busy", name: "n" }, { pid: 6, cwd: proj, kind: "background" }, { pid: 7, cwd: proj, kind: "interactive", entrypoint: "sdk-cli" }, { cwd: 3 }]));
  const projs = [{ path: proj, key: repoKey(proj) }, { path: other, key: repoKey(other) }];
  check("parallel: Claude Code's list read (interactive sessions only, odd entries skipped); a session in the project, a folder inside it or a worktree of its repository counts for it, another folder does not (D97)",
    parsed?.length === 1 && parsed[0].status === "busy" && parseAgents("not json") === null && repoKey(wt) === repoKey(proj) && repoKey(other) !== repoKey(proj)
    && projectOf(wt, projs) === proj && projectOf(join(proj, "sub"), projs) === proj && projectOf(other, projs) === other && projectOf(d, projs) === null, JSON.stringify([parsed, projectOf(wt, projs)]));
  // the command answers → its list; a command that fails → the session list files (live ones only, never the .key files)
  const lister = join(d, "lister.ts"); writeFileSync(lister, `console.log(JSON.stringify([{ pid: 77, cwd: ${JSON.stringify(proj)}, kind: "interactive", sessionId: "x" }]))`);
  const login = join(d, "login"); mkdirSync(join(login, "sessions"), { recursive: true });
  writeFileSync(join(login, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, cwd: other, kind: "interactive", sessionId: "live" }));
  writeFileSync(join(login, "sessions", "999999.json"), JSON.stringify({ pid: 999999, cwd: other, kind: "interactive", sessionId: "gone" }));
  writeFileSync(join(login, "sessions", `${process.pid}.k.key`), "{not to be read}");
  const viaCmd = await machineSessions([process.execPath, lister], process.env as any, login), viaFiles = await machineSessions([process.execPath, "-e", "process.exit(2)"], process.env as any, login), none = await machineSessions(null, process.env as any, join(d, "nowhere"));
  check("parallel: this computer's sessions from `claude agents --json`; if it fails, from Claude Code's session list (running ones only); nothing to read → unknown (D97)",
    viaCmd?.length === 1 && viaCmd[0].pid === 77 && viaFiles?.length === 1 && viaFiles[0].sessionId === "live" && none === null, JSON.stringify([viaCmd, viaFiles, none]));
  // a helper a session starts (`claude -p`: a review, say) is listed as "interactive"; how it was started stands in its file alone
  // numbers no system gives: a small one lives on some computers, and would be a running session
  const helpers = join(d, "helpers.ts"), file = (pid: number, x: object) => writeFileSync(join(login, "sessions", `${pid}.json`), JSON.stringify({ pid, cwd: proj, kind: "interactive", ...x }));
  writeFileSync(helpers, `console.log(JSON.stringify([[99999981, "cli"], [99999982, "review"], [99999983, "sdk"], [99999984, "later"]].map(([pid, sessionId]) => ({ pid, cwd: ${JSON.stringify(proj)}, kind: "interactive", sessionId }))))`);
  file(99999981, { sessionId: "cli", entrypoint: "cli" }); file(99999982, { sessionId: "review", entrypoint: "sdk-cli" }); file(99999983, { sessionId: "sdk", entrypoint: "sdk-ts" }); file(99999984, { sessionId: "earlier", entrypoint: "sdk-cli" });
  const seen = await machineSessions([process.execPath, helpers], process.env as any, login); writeFileSync(join(login, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, cwd: other, kind: "interactive", sessionId: "live", entrypoint: "sdk-cli" })); const seenFiles = await machineSessions(null, process.env as any, login);
  check("parallel: a Claude Code that a program runs, such as a review a session starts, is no other session, in the command's list and in the files; one at a terminal is, also under a number a helper had before (D97)",
    JSON.stringify(seen?.map((f) => f.pid)) === "[99999981,99999984]" && seenFiles?.length === 0, JSON.stringify([seen, seenFiles]));
  // another device: the server's branch moved while a session was open, not by a push from here
  const up = join(d, "up.git"), a = join(d, "a"), b = join(d, "b");
  G(d, "init", "-q", "--bare", up); G(d, "clone", "-q", up, a); writeFileSync(join(a, "f"), "1"); G(a, "add", "-A"); G(a, "commit", "-qm", "1"); G(a, "push", "-q", "-u", "origin", "HEAD:main"); G(a, "branch", "-q", "--set-upstream-to=origin/main");
  G(d, "clone", "-q", up, b);
  const gc = new GitChecker(() => "");
  const s0 = await gc.check(a, { fetch: true });
  writeFileSync(join(b, "f"), "2"); G(b, "commit", "-qam", "from another device"); G(b, "push", "-q");
  const s1 = await gc.markMoved(await gc.check(a, { fetch: true }), s0.tip!);
  G(a, "merge", "-q", "--ff-only", "@{u}"); writeFileSync(join(a, "g"), "x"); G(a, "add", "-A"); G(a, "commit", "-qm", "mine"); G(a, "push", "-q");
  const s2pre = await gc.check(a, { fetch: true }), s2 = await gc.markMoved(s2pre, s1.tip!);
  check("parallel: the server's branch moved while a session was open and not by a push from this computer → said, with who and how many (D98); this computer's own push → nothing",
    !!s1.movedElsewhere && s1.movedElsewhere.count === 1 && s1.movedElsewhere.subject === "from another device" && /not sent from this computer — another device or person/.test(s1.text) && !s2.movedElsewhere && s2.state === "up-to-date",
    JSON.stringify([s1.movedElsewhere, s1.text, s2.movedElsewhere, s2.state]));
}

// a git server that never answers, and git settings of the project folder itself that name programs
async function gitSafetyPhase() {
  const { GitChecker } = await import("./gitcheck");
  const { Projects } = await import("./projects");
  const { loadConfig } = await import("./config");
  const d = join(tmp, "git-safety"), r = join(d, "root"), p = join(r, "hangs"); mkdirSync(p, { recursive: true });
  const G = (cwd: string, ...x: string[]) => testGit(["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...x]);
  // R10-05: a server that accepts the connection and never answers
  const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, open() {} } });
  G(p, "init", "-q"); writeFileSync(join(p, "f"), "1"); G(p, "add", "-A"); G(p, "commit", "-qm", "1");
  G(p, "remote", "add", "origin", `http://127.0.0.1:${silent.port}/x.git`); G(p, "update-ref", "refs/remotes/origin/main", "HEAD"); G(p, "branch", "-q", "--set-upstream-to=origin/main");
  const stay = join(d, "stay.ts"); writeFileSync(stay, "for await (const _ of console) {}\n");
  const cfg = join(d, "cfg.md"); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${r}\n## Claude\n- command: ${process.execPath} ${stay}\n`);
  const s = await startServer(cfg, join(d, "state"), { APAD_GIT_TIMEOUT_MS: "3000" });
  try {
    const H = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
    let t = Date.now(), s0 = stalledMs(); const g1 = await (await fetch(`${s.base}/api/git?path=${encodeURIComponent(p)}`, { headers: H })).json() as any; let tGit = Date.now() - t; tGit -= await settled(s0);
    t = Date.now(); s0 = stalledMs(); const cr = await fetch(`${s.base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ path: p }) }); let tStart = Date.now() - t; tStart -= await settled(s0);
    const sess = (await cr.json() as any).session; if (sess?.pid) spawnedPids.add(sess.pid);
    let g2: any = null; await until(async () => !(!(g2 = (await (await fetch(`${s.base}/api/git?path=${encodeURIComponent(p)}`, { headers: H })).json() as any).git)));
    check("git check with a server that never answers: the dialog's request answers at once (\"checking\"), a session starts at once, the answer (offline?) comes after git's own time limit (R10-05)",
      g1.checking === true && tGit < 1500 && cr.status === 201 && tStart < 2000 && g2?.reach?.kind === "offline" && /could not reach origin/.test(g2.text), JSON.stringify({ tGit, tStart, g1, g2: g2 && { reach: g2.reach, text: g2.text } }));
    if (sess?.id) await fetch(`${s.base}/api/sessions/${sess.id}`, { method: "DELETE", headers: H });
  } finally { await stopServer(s); silent.stop(true); }
  { // every other part that asks git: git is ended at the limit while the helper it started still holds its output pipes
    // (a server that never answers); a program of its own, because the limits are real there
    const mute = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, open() {} } }), pb = join(d, "hung playbook"), S = (f: string) => JSON.stringify(join(import.meta.dir, f));
    mkdirSync(pb); G(pb, "init", "-q"); writeFileSync(join(pb, "README.md"), "x\n"); G(pb, "add", "-A"); G(pb, "commit", "-qm", "1"); G(pb, "remote", "add", "origin", `http://127.0.0.1:${mute.port}/x.git`);
    const ask = join(d, "ask.ts"); writeFileSync(ask, `import { playbookState } from ${S("playbook.ts")}; import { pushRight } from ${S("suggest.ts")}; import { run } from ${S("os.ts")};
const st = await playbookState(true, ${JSON.stringify(pb)}), right = await pushRight(${JSON.stringify(pb)}, null, { owner: "a", repo: "b", branch: "main" });
const p = await run(["git", "-C", ${JSON.stringify(pb)}, "fetch", "origin"], { env: process.env, timeout: 1500 }), none = await run(["no-such-program-here", "/secret/place"], { env: process.env, timeout: 1500 });
console.log(JSON.stringify({ offline: st.offline, why: st.fetchError, branch: st.branch, right: right.right, killed: p.killed, code: p.code, none: none.code })); process.exit(0);\n`);
    const env: any = { ...process.env, APAD_TEST_LIMIT_X: "0.5", APAD_PLAYBOOK_DIR: pb }; delete env.APAD_NO_FETCH;
    const c = Bun.spawn([process.execPath, ask], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
    const errs = new Response(c.stderr as any).text(), said = await Promise.race([new Response(c.stdout as any).text(), Bun.sleep(HANG_MS).then(() => "no end")]); (await import("./os")).killChild(c); mute.stop(true);
    let j: any = {}; try { j = JSON.parse(said); } catch {}
    check("a git server that never answers holds up neither the playbook's state nor the question who may push: git is ended with the helper that holds its output, and the answer comes (R10-05)",
      j.offline === true && /timed out/.test(j.why ?? "") && !!j.branch && j.right === "no" && j.killed === true && j.code > 1, said);
    const log = await errs;
    check("a program that was ended at its limit or did not start is one line in the log, with its name and step only, no path and no other argument",
      j.none === 127 && /^apad: git fetch did not end within [\d.]+ s and was ended$/m.test(log) && /^apad: git push did not end within/m.test(log) && /^apad: no-such-program-here did not start \(ENOENT\)$/m.test(log) && !log.includes(pb) && !log.includes("secret") && !log.includes("127.0.0.1"), log);
  }
  // R10-11: programs named by the folder's own git settings never run (fsmonitor, a clean filter, a hook, a pager)
  const q = join(r, "configured"), marker = join(d, "ran"); mkdirSync(q, { recursive: true });
  const up = join(d, "up.git"); G(d, "init", "-q", "--bare", up);
  G(q, "init", "-q"); writeFileSync(join(q, "a.txt"), "1\n"); writeFileSync(join(q, ".gitattributes"), "*.txt filter=evil\n"); G(q, "add", "-A"); G(q, "commit", "-qm", "1");
  G(q, "remote", "add", "origin", up); G(q, "push", "-q", "-u", "origin", "HEAD:main"); G(q, "branch", "-q", "--set-upstream-to=origin/main");
  const q2 = join(r, "configured-wt"); G(r, "clone", "-q", up, q2); G(q2, "branch", "-q", "--set-upstream-to=origin/main");
  const other = join(d, "other"); G(d, "clone", "-q", up, other); writeFileSync(join(other, "a.txt"), "2\n"); G(other, "commit", "-qam", "2"); G(other, "push", "-q");
  const prog = join(d, "mark.sh"); writeFileSync(prog, `#!/bin/sh\necho ran >> '${marker.replace(/\\/g, "/")}'\ncat\n`); require("node:fs").chmodSync(prog, 0o755);
  const hooks = join(d, "hooks"); mkdirSync(hooks); for (const h of ["post-merge", "post-checkout", "reference-transaction"]) { writeFileSync(join(hooks, h), `#!/bin/sh\necho ran >> '${marker.replace(/\\/g, "/")}'\n`); require("node:fs").chmodSync(join(hooks, h), 0o755); }
  const P = prog.replace(/\\/g, "/");
  for (const [k, v] of [["core.fsmonitor", P], ["filter.evil.clean", P], ["filter.evil.smudge", P], ["core.hooksPath", hooks.replace(/\\/g, "/")], ["core.pager", P], ["diff.external", P]]) G(q, "config", "--local", k, v);
  // the same programs from the folder's other config files: config.worktree (extensions.worktreeConfig) and files it
  // includes, also under a condition that is false now; and config-based hooks, which core.hooksPath does not stop
  const inc = join(d, "inc.cfg"), inc2 = join(d, "inc2.cfg"), cq = (v: string) => JSON.stringify(v);
  writeFileSync(inc, `[core]\n\thooksPath = ${cq(hooks.replace(/\\/g, "/"))}\n\tpager = ${cq(P)}\n[hook "evil"]\n\tcommand = ${cq(P)}\n\tevent = reference-transaction\n\tevent = post-merge\n[include]\n\tpath = inc2.cfg\n`);
  writeFileSync(inc2, `[diff]\n\texternal = ${cq(P)}\n[pager]\n\tstatus = ${cq(P)}\n`);
  G(q2, "config", "--local", "extensions.worktreeConfig", "true");
  for (const [k, v] of [["core.fsmonitor", P], ["filter.evil.clean", P], ["filter.evil.smudge", P], ["include.path", inc.replace(/\\/g, "/")]]) G(q2, "config", "--worktree", k, v);
  G(q2, "config", "--local", "includeIf.onbranch:not-now.path", inc2.replace(/\\/g, "/"));
  for (const x of [q, q2]) require("node:fs").utimesSync(join(x, "a.txt"), new Date(), new Date(Date.now() + 5000)); // racy: status would ask the clean filter
  const pr = new Projects(loadConfig((() => { const f = join(d, "cfg2.md"); writeFileSync(f, `## Projects\n- root: ${r}\n`); return f; })()));
  pr.list(true); await Bun.sleep(1500); pr.list(true); await Bun.sleep(1000);
  const gc = new GitChecker(() => "");
  const st = await gc.check(q, { fetch: true }), ff = await gc.fastForward(q);
  const st2 = await gc.check(q2, { fetch: true }), ff2 = await gc.fastForward(q2);
  check("git in a project folder never runs a program its own git settings name — fsmonitor, clean/smudge filter, hooks (the folder and config-based ones), pager, external diff — set in its config, its config.worktree or a file either includes (also under a condition false now), in the project list's status, the git check or Get the newer version (R10-11)",
    !existsSync(marker) && st.state === "behind" && ff === null && readFileSync(join(q, "a.txt"), "utf8").trim() === "2" && st2.state === "behind" && ff2 === null && readFileSync(join(q2, "a.txt"), "utf8").trim() === "2",
    JSON.stringify({ ran: existsSync(marker) ? readFileSync(marker, "utf8") : "", st: st.state, ff, st2: st2.state, ff2 }));
  await hostileGitConfig(d);
}
/** The guard's tables (server/gitsafe.ts), each one function below: apart from the phase above, side by side with it. */
async function gitSettingsPhase() { const b = join(tmp, "git-settings"); for (const f of [includeOracle, housekeeping, valuesOfKeys, formsOfCalls, keysOfGit, ownSettings, oddNames, keptReadings]) await f(b); }

/** R10-11 (a): git itself says which settings files it reads for a folder; the guard read each of them, or refuses the
 *  folder. One table of layouts, each in a scratch folder with its own home and its own user and system settings, each with
 *  a program named behind the include; `git add` with the guard's overrides must not start it. */
async function includeOracle(base: string) {
  const { includeAt, netRisk, repoGuard, repoGuardSync, REFUSE } = await import("./gitsafe"), { chmodSync, cpSync, linkSync, statSync, symlinkSync } = require("node:fs") as typeof import("node:fs"), { relative } = require("node:path") as typeof import("node:path");
  const top = join(base, "oracle"), blank = join(top, "blank"), sl = (p: string) => p.replace(/\\/g, "/"), KEY = "filter.x.clean", wrong: string[] = [], script = join(top, "ran.ts"); mkdirSync(blank, { recursive: true });
  writeFileSync(script, `require("node:fs").appendFileSync(process.argv[2], "ran\\n");\n`);
  const run = async (argv: string[], env: Record<string, string>) => { const p = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "ignore", env, timeout: CAP_MS, windowsHide: true } as any); const [o] = await Promise.all([new Response(p.stdout as any).arrayBuffer(), p.exited]); return { code: p.exitCode, out: Buffer.from(o) }; };
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k))) as Record<string, string>;
  await run(["git", "-c", "init.defaultBranch=main", "init", "-q", blank], clean);
  // what a row works with: its folders, and prog(file…) = a settings file that names the program
  type Ctx = { q: string; D: string; home: string; far: string; row: string; program: string; put(file: string, ...text: (string | Buffer)[]): void; cfg(...text: (string | Buffer)[]): void; link(to: string, at: string): void };
  // [name, the layout, git reads the program's setting, the guard: read it | refused | none of its business]
  type Row = [string, (c: Ctx) => void, boolean, "read" | "refused" | "none"];
  const inc = (path: string, cond = "") => `[include${cond && `If ${JSON.stringify(cond)}`}]\n\tpath = ${JSON.stringify(path)}\n`;
  const at = (name: string, path: string | ((c: Ctx) => string), file: string | ((c: Ctx) => string), git: boolean, guard: Row[3], cond = ""): Row => [name, (c) => { const f = typeof file === "string" ? file : file(c); if (f) c.put(f.startsWith("/") || /^[a-z]:/i.test(f) ? f : `${c.D}/${f}`, c.program); c.cfg(inc(typeof path === "string" ? path : path(c), cond)); }, git, guard];
  const chain = (n: number): Row => [`${n} files deep`, (c) => { for (let i = 1; i <= n; i++) c.put(`${c.D}/c${i}`, i < n ? inc(`c${i + 1}`) : c.program); c.cfg(inc("c1")); }, n <= 10, n <= 10 ? "read" : "refused"];
  const latin = (c: Ctx) => c.cfg(Buffer.from("[include]\n\tpath = e"), Buffer.from([0xff]), Buffer.from("\n"));
  const elsewhere = (c: Ctx, name: string) => { cpSync(c.D, `${c.row}/${name}`, { recursive: true }); c.put(`${c.row}/${name}/config`, readFileSync(`${c.D}/config`), c.program); };
  const rows: Row[] = [
    at("beside", "x.cfg", "x.cfg", true, "read"), at("./ and ../", "./sub/../sub/x.cfg", "sub/x.cfg", true, "read"), at("above", "../f.cfg", (c) => `${c.q}/f.cfg`, true, "read"), at("absolute", (c) => `${c.far}/x.cfg`, (c) => `${c.far}/x.cfg`, true, "read"),
    at("~/", "~/x.cfg", (c) => `${c.home}/x.cfg`, true, "read"), at("~//", "~//./x.cfg", (c) => `${c.home}/x.cfg`, true, "read"), at("$HOME", "$HOME/x.cfg", "$HOME/x.cfg", true, "read"),
    at("no such user", "~apad-no-such-user/x.cfg", "", false, "refused"), at("~ alone", "~", "", false, "refused"), at("%(prefix)", "%(prefix)/apad-none/x.cfg", "", false, "refused"), at("a missing file", "gone.cfg", "", false, "none"),
    at("no path", "", "", false, "refused"), at("a folder", "sub", "", false, "refused"),
    ["nested, each beside its own", (c) => { c.put(`${c.D}/sub/b.cfg`, inc("../two/c.cfg")); c.put(`${c.D}/two/c.cfg`, inc("d.cfg")); c.put(`${c.D}/two/d.cfg`, c.program); c.cfg(inc("sub/b.cfg")); }, true, "read"],
    ["one file under two names", (c) => { c.put(`${c.D}/sub/x.cfg`, c.program); c.cfg(inc("sub/c"), inc("x.cfg")); linkSync(`${c.D}/config`, `${c.D}/sub/c`); }, true, "read"],
    ["two files with the same text", (c) => { c.put(`${c.D}/e`, inc("x.cfg")); c.put(`${c.D}/sub/e`, inc("x.cfg")); c.put(`${c.D}/sub/x.cfg`, c.program); c.cfg(inc("e"), inc("sub/e")); }, true, "read"],
    ["including itself", (c) => c.cfg(inc("./config")), false, "refused"], chain(9), chain(10), chain(11),
    at("gitdir: true", "x.cfg", "x.cfg", true, "read", "gitdir:**/.git"), at("gitdir: false", "x.cfg", "x.cfg", false, "read", "gitdir:/apad-none/"), at("gitdir/i:", "x.cfg", "x.cfg", true, "read", "gitdir/i:**/.GIT"),
    at("onbranch: true", "x.cfg", "x.cfg", true, "read", "onbranch:main"), at("onbranch: false", "x.cfg", "x.cfg", false, "read", "onbranch:other"), at("an unknown condition", "x.cfg", "x.cfg", false, "read", "apad-none:x"),
    ...["https://example.invalid/x.git", "https://example.invalid/\u2028x.git"].map((u, i): Row => [`hasconfig: ${i}`, (c) => { c.put(`${c.D}/x.cfg`, c.program); c.cfg(`[remote "o"]\n\turl = ${u}\n`, inc("x.cfg", `hasconfig:remote.*.url:${u}`)); }, true, "read"]),
    ["config.worktree", (c) => { c.put(`${c.D}/config.worktree`, inc("x.cfg")); c.put(`${c.D}/x.cfg`, c.program); c.cfg("[extensions]\n\tworktreeConfig = true\n"); }, true, "read"],
    ["the user's own settings", (c) => { c.put(`${c.home}/mine`, c.program); c.put(`${c.home}/global`, inc("mine")); }, true, "none"],
    ["not UTF-8 in a path", (c) => { latin(c); c.put(`${c.D}/e\uFFFD`, "[a]\n\tb = 1\n"); }, false, "refused"], ["not UTF-8 elsewhere", (c) => c.cfg(Buffer.from("[a]\n\tb = "), Buffer.from([0xe9]), "\n", c.program), true, "refused"],
    ["a .git file", (c) => { elsewhere(c, "g"); rmSync(c.D, { recursive: true }); c.put(c.D, "gitdir: ../g\n"); }, true, "read"], ["commondir", (c) => { elsewhere(c, "g"); c.put(`${c.D}/commondir`, "../../g\n"); }, true, "read"],
    WINS ? at("a backslash", "sub\\x.cfg", "sub/x.cfg", true, "read") : at("a backslash", "sub\\x.cfg", "sub\\x.cfg", true, "read"),
  ];
  if (!WINS) { // what needs a link, a user's name, or a file name or byte that Windows does not have
    const [user, real] = Bun.spawnSync(["sh", "-c", 'u=$(id -un); echo "$u"; eval echo "~$u"'], { stdout: "pipe" }).stdout.toString().trim().split("\n"), by = (c: Ctx) => `~${user}/${relative(real, `${c.home}/x.cfg`)}`;
    const l = (c: Ctx) => c.link(`${c.far}/deep`, `${c.D}/l`), behind = (name: string, ...paths: (string | ((c: Ctx) => string))[]): Row => [`behind a link: ${name}`, (c) => { l(c); const last = paths.at(-1)!; for (const p of paths.slice(0, -1)) if (!(typeof p === "string" ? p : p(c)).includes("/l/")) c.put(`${c.D}/e`, "[a]\n\tb = 1\n"); c.put(`${c.far}/${(typeof last === "string" ? last : last(c)).split("/").pop()}`, c.program); c.cfg(...paths.map((p) => inc(typeof p === "string" ? p : p(c)))); }, true, "read"];
    rows.push(at("another user's home", by, (c) => `${c.home}/x.cfg`, true, "refused"), at("another user's home, false now", by, (c) => `${c.home}/x.cfg`, false, "refused", "onbranch:other"),
      behind("l/../x.cfg", "l/../x.cfg"), behind("l/../config", "l/../config"), behind("l/../config.worktree", "l/../config.worktree"), behind("e, then l/../e", "e", "l/../e"), behind("absolute", (c) => `${c.D}/e`, (c) => `${c.D}/l/../e`),
      ["a link to the settings file", (c) => { c.put(`${c.D}/sub/x.cfg`, c.program); c.link("../config", `${c.D}/sub/c`); c.cfg(inc("sub/c"), inc("x.cfg")); }, true, "read"],
      ["no such folder and back", (c) => { c.put(`${c.D}/x.cfg`, c.program); c.cfg(inc("none/../x.cfg")); }, false, "none"],
      at("a space at the end", "x.cfg ", "x.cfg ", true, "read"), at("a quote and a line end", 'a"b\nc', 'a"b\nc', true, "read"), at(":(optional)", ":(optional)x.cfg", ":(optional)x.cfg", true, "refused"),
      ["a path that is not UTF-8", (c) => { latin(c); writeFileSync(Buffer.concat([Buffer.from(`${c.D}/e`), Buffer.from([0xff])]), c.program); }, true, "refused"],
      ["a pipe", (c) => { Bun.spawnSync(["mkfifo", `${c.D}/p`]); c.cfg(inc("p", "onbranch:other")); }, false, "refused"],
      ["a .git file through a link", (c) => { c.link(`${c.far}/deep`, `${c.q}/l`); cpSync(c.D, `${c.far}/g`, { recursive: true }); c.put(`${c.far}/g/config`, readFileSync(`${c.D}/config`), c.program); rmSync(c.D, { recursive: true }); c.put(c.D, "gitdir: l/../g\n"); }, true, "read"],
      ["a repository's folder with a line end in its name", (c) => { elsewhere(c, "g\r"); rmSync(c.D, { recursive: true }); c.put(c.D, "gitdir: ../g\r/.\n"); }, true, "read"],
      ["a repository's folder that is not UTF-8", (c) => { const g = Buffer.concat([Buffer.from(`${c.row}/g`), Buffer.from([0xff])]); elsewhere(c, "g"); require("node:fs").renameSync(`${c.row}/g`, g); rmSync(c.D, { recursive: true }); writeFileSync(c.D, Buffer.concat([Buffer.from("gitdir: ../g"), Buffer.from([0xff, 10])])); }, true, "refused"]);
    if (process.getuid?.() !== 0) rows.push(["a file it may not read", (c) => { c.put(`${c.D}/x.cfg`, c.program); chmodSync(`${c.D}/x.cfg`, 0); c.cfg(inc("x.cfg", "onbranch:other")); }, false, "refused"]);
  }
  const id = (f: string | Buffer) => { try { const s = statSync(f, { bigint: true }); return `${s.dev}:${s.ino}`; } catch { return `none:${f}`; } };
  let started = 0; // without the guard the program does start: the rows can fail (asked with no index: git skips a file it holds)
  const one = async ([name, lay, follows, want]: Row, n: number) => {
    const row = sl(join(top, String(n))), q = `${row}/q`, D = `${q}/.git`, home = `${row}/home`, far = `${row}/far`, mark = `${row}/ran`;
    for (const x of [home, `${far}/deep`]) mkdirSync(x, { recursive: true }); cpSync(blank, q, { recursive: true }); for (const x of ["sub", "two", "$HOME"]) mkdirSync(`${D}/${x}`, { recursive: true });
    for (const x of ["global", "system"]) writeFileSync(`${home}/${x}`, ""); writeFileSync(`${q}/.gitattributes`, "* filter=x\n"); writeFileSync(`${q}/f`, "1");
    const put = (f: string, ...t: (string | Buffer)[]) => writeFileSync(f, Buffer.concat(t.map((x) => Buffer.from(x as any)))), env = { ...clean, HOME: home, GIT_CONFIG_GLOBAL: `${home}/global`, GIT_CONFIG_SYSTEM: `${home}/system`, GIT_TERMINAL_PROMPT: "0" } as Record<string, string>;
    lay({ q, D, home, far, row, put, cfg: (...t) => put(`${D}/config`, readFileSync(`${D}/config`), ...t), link: (to, a) => symlinkSync(to, a), program: `[filter "x"]\n\tclean = ${JSON.stringify(`"${sl(process.execPath)}" "${sl(script)}" "${mark}"`)}\n` });
    // git's own answer: scope, "file:<name>", key and value of each setting, for the folder's own two scopes
    const said = await run(["git", "-C", q, "config", "--list", "--show-scope", "--show-origin", "--includes", "-z"], env), z = said.out.toString("latin1").split("\0"), named = new Set<string>(); let sees = false;
    for (let i = 0; i + 2 < z.length; i += 3) { if (z[i + 2].startsWith(`${KEY}\n`)) sees = true; if (!/^(local|worktree)$/.test(z[i])) continue; const f = Buffer.from(z[i + 1].replace(/^file:/, ""), "latin1"); named.add(id(/^(\/|[a-z]:)/i.test(f.toString()) ? f : Buffer.concat([Buffer.from(`${q}/`), f]))); }
    const basis = { dir: q, place: null, files: new Map<string, string | null>() }, g = await repoGuard(q, env, "git", basis), refused = g.includes(REFUSE), over = g.includes(`${KEY}=`), read = new Set([...basis.files.keys()].map(id)), missed = [...named].filter((f) => !read.has(f)).length;
    const same = g.join() === repoGuardSync(q, env).join() && ((await netRisk(q, env)) !== null) === refused; // on every row; an ordinary https address (hasconfig) is no risk
    await run(["git", ...g, "-C", q, "add", "f"], env); const ran = existsSync(mark);
    if (name === "behind a link: l/../config" || name === "beside") { rmSync(`${D}/index`, { force: true }); await run(["git", "-C", q, "add", "f"], env); if (existsSync(mark)) started++; }
    const got = refused ? "refused" : over ? "read" : "none", mine = want === "none" && follows; // the user's own: trusted, runs
    if (sees !== follows || got !== want || !same || ran !== mine || (!refused && missed)) wrong.push(`${name}: git ${sees ? "reads it" : "does not"}, the guard ${got} (expected ${want}), files git read and it did not: ${missed}, ran ${ran}, one answer ${same}`);
  };
  const left = rows.map((r, i) => [r, i] as const); await Promise.all([0, 1, 2, 3].map(async () => { for (let x; (x = left.shift()); ) await one(...x); }));
  check(`git in a project folder: every settings file git says it reads was read by APAD too, or git is refused there, and the program named in it never runs (${rows.length} layouts of includes, links, conditions, .git files and names that are not text; R10-11)`, !wrong.length && started === (WINS ? 1 : 2), `${started} started without it || ${wrong.join(" || ")}`);
  // both systems' forms, wherever this runs
  const W = { USERPROFILE: "C:\\Users\\a", HOMEDRIVE: "H:", HOMEPATH: "\\a" }, w = (v: string, e: Record<string, string> = W, from = "E:/p/.git/config") => { const r = includeAt(from, v, e, true); return "why" in r ? "refused" : r.files.map(sl).join(); }, u = (v: string, e: Record<string, string>, from = "/p/.git/config") => { const r = includeAt(from, v, e, false); return "why" in r ? "refused" : r.files.join(); };
  const table: [string, string][] = [[w("~/x"), "H:/a/x,C:/Users/a/x"], [w("~\\x"), "refused"], [w("~/x", { ...W, HOME: "D:\\h" }), "D:/h/x"], [w("~/x", { Home: "D:\\h" }), "D:/h/x"], [w("~/x", { HOME: "/c/h" }), "refused"], [w("~/x", {}), "refused"], [w("~bea/x"), "refused"], [w("C:/x"), "C:/x"], [w("C:\\x"), "C:/x"], [w("C:x"), "refused"], [w("/x"), "refused"], [w("\\x"), "refused"], [w("//s/t/x"), "refused"], [w("\\\\s\\t\\x"), "//s/t/x"], [w("\\\\?\\C:\\x"), "refused"], [w("sub\\x"), "E:/p/.git/sub/x"], [w("l\\..\\X"), "E:/p/.git/l/../X"], [w("x", W, "E:\\p\\sub\\c"), "E:/p/sub/x"], [w("x ", W), "refused"], [w("a./x"), "refused"], [w("x:y"), "refused"], [w("%(prefix)/x"), "refused"],
    [u("~/x", { HOME: "/h" }), "/h/x"], [u("~/x", { HOME: "h" }), "refused"], [u("~/x", { USERPROFILE: "/h" }), "refused"], [u("~\\x", { HOME: "/h" }), "refused"], [u("~bea", { HOME: "/h" }), "refused"], [u("C:x", {}), "/p/.git/C:x"], [u("l/../x", {}), "/p/.git/l/../x"], [u("x", {}, "/p/l/../c"), "/p/l/../x"], [u("e\uFFFD", {}), "refused"]], off = table.map(([a, b], i) => [i, a, b]).filter(([, a, b]) => a !== b);
  check("an include is placed as its system places it: a Windows drive, a network folder, both home folders of Windows, and what cannot be placed for certain is refused (R10-11)", !off.length, JSON.stringify(off));
}

/** R10-11 (d): a repository inside the folder (a submodule, or one that was added, and one inside that) has settings of its
 *  own, and git reads them where it starts in there. Real git, a program that only leaves a mark: each git command APAD
 *  runs either never enters, or the guard read the inner settings by the same rules and refuses where one names a program. */
async function nestedRepos(base: string) {
  const gs = await import("./gitsafe"), { repoGuard, repoGuardSync, REFUSE } = gs, why = (a: string[]) => gs.refusal?.(a) ?? "", { cpSync, existsSync, realpathSync, renameSync } = require("node:fs") as typeof import("node:fs");
  const top = join(base, "nested"), sl = (p: string) => p.replace(/\\/g, "/"), wrong: string[] = [], script = join(top, "ran.ts"); mkdirSync(top, { recursive: true });
  writeFileSync(script, `require("node:fs").appendFileSync(process.argv[2], "ran\\n"); process.stdout.write(require("node:fs").readFileSync(0));\n`);
  writeFileSync(join(top, "global"), "[user]\n\tname = t\n\temail = t@t\n[init]\n\tdefaultBranch = main\n[protocol \"file\"]\n\tallow = always\n[core]\n\tautocrlf = false\n");
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k))), HOME: top, GIT_CONFIG_GLOBAL: `${sl(top)}/global`, GIT_CONFIG_SYSTEM: `${sl(top)}/none`, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" } as Record<string, string>; writeFileSync(join(top, "none"), "");
  const run = async (q: string, args: string[], input = "", more: Record<string, string> = {}) => { const p = Bun.spawn(["git", ...args], { cwd: q, stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", env: { ...env, ...more }, timeout: CAP_MS, windowsHide: true } as any); const [o, e] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]); return { code: p.exitCode, out: o, err: e }; };
  const G = async (q: string, ...a: string[]) => { const r = await run(q, a); if (r.code !== 0) throw new Error(`git ${a.join(" ")}: ${r.err}`); return r.out.trim(); };
  // q holds the repository sub, which holds the repository deep: each recorded as a commit in the one around it
  const make = async (q: string, ...init: string[]) => {
    for (const d of [q, join(q, "sub"), join(q, "sub", "deep")]) { mkdirSync(d); await G(d, "init", "-q", ...init); writeFileSync(join(d, "f"), "1\n"); }
    for (const d of [join(q, "sub", "deep"), join(q, "sub")]) { await G(d, "add", "-A"); await G(d, "commit", "-qm", "1"); }
    writeFileSync(join(q, ".gitmodules"), '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n'); await G(q, "add", "-A"); await G(q, "commit", "-qm", "1"); await G(q, "branch", "other");
    writeFileSync(join(q, "f"), "2\n"); await G(q, "commit", "-qam", "2"); await G(q, "config", "submodule.sub.ignore", "none"); await G(q, "config", "submodule.sub.url", "./sub");
  };
  const blank = join(top, "blank"), wide = join(top, "wide"); await Promise.all([make(blank), make(wide, "--object-format=sha256")]);
  type C = { q: string; mark: string; sub: string; deep: string; program: string }; let n = 0;
  const at = async (from = blank): Promise<C> => { const row = join(top, String(n++)), q = join(row, "q"), mark = `${sl(row)}/ran`; mkdirSync(row); cpSync(from, q, { recursive: true }); await G(q, "update-index", "-q", "--refresh"); // the copies are other files for git
    return { q, mark, sub: join(q, "sub"), deep: join(q, "sub", "deep"), program: `[filter "x"]\n\tclean = ${JSON.stringify(`"${sl(process.execPath)}" "${sl(script)}" "${mark}"`)}\n` }; };
  const cfg = (g: string, ...t: string[]) => writeFileSync(join(g, "config"), readFileSync(join(g, "config"), "utf8") + t.join(""));
  const arm = (d: string, program: string, g = join(d, ".git")) => { if (program) cfg(g, program); mkdirSync(join(g, "info"), { recursive: true }); writeFileSync(join(g, "info", "attributes"), "* filter=x\n"); writeFileSync(join(d, "f"), "3\n"); };
  const both = async (c: C) => { arm(c.sub, c.program); arm(c.deep, c.program); };
  const call = async (c: C, a: string[], input = "") => { const g = await repoGuard(c.q, env, "git", undefined, a[0] === "push" ? "outside" : a); return { g, ...await run(c.q, [...g, "-C", c.q, ...a], input) }; };
  // 1. the commands that stay out: they work, in a folder whose inner repositories name programs
  const outside: [string[], string?, ((c: C) => unknown)?][] = [
    [["status", "--porcelain", "--ignore-submodules=all"]], [["status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=dirty"]], [["diff", "-z", "--name-only", "--ignore-submodules=all", "HEAD"]], [["diff", "--name-only", "-z", "--ignore-submodules=dirty", "HEAD", "--", "f", "sub"]],
    [["diff", "--cached", "--name-only"]], [["diff", "--cached", "--quiet"]], [["ls-files", "-z", "-t", "--stage", "--cached", "--others", "--deleted", "--exclude-standard"]], [["update-index", "-q", "--refresh"]], [["update-index", "--add", "--remove", "-z", "--stdin"], "f\0"],
    [["switch", "-q", "other"]], [["switch", "-q", "-c", "new"]], [["checkout", "--quiet", "--detach", "HEAD~1"]], [["reset", "--keep", "--quiet", "HEAD~1"]], [["reset", "-q", "--", "f", "sub"]], [["merge", "--ff-only", "--quiet", "main"], "", (c) => G(c.q, "switch", "-q", "--discard-changes", "other")],
    [["worktree", "add", "-b", "wt", "../wt"]], [["read-tree", "-m", "-u", "HEAD~1"]], [["checkout-index", "-q", "-a", "-f"]], [["log", "-1", "--format=%h"]], [["show", "HEAD:f"]], [["ls-tree", "-r", "-z", "HEAD"]], [["check-attr", "-z", "--all", "f"]], [["hash-object", "-w", "--stdin"], "x"], [["diff-tree", "-r", "-z", "--no-renames", "--name-status", "HEAD~1", "HEAD"]], [["diff-tree", "-r", "-z", "--no-renames", "--raw", "HEAD~1", "HEAD"]], [["diff-tree", "--stdin", "-r", "-z", "--raw", "--no-renames", "--diff-filter=DM", "--", "sub", "f"], "", async (c) => `${await G(c.q, "rev-parse", "HEAD")}\n`], [["merge-tree", "--write-tree", "HEAD", "other"]], [["checkout", "-q", "--", "f"], "", (c) => writeFileSync(join(c.q, "f"), "4")], [["reset", "-q", "--hard", "HEAD~1"]],
    // the project records a newer commit of sub than its server has, and its settings ask git to go along into it
    ...[["fetch", "-q", "origin", "main"], ["push", "-q", "origin", "main:x"]].map((a): [string[], string, (c: C) => unknown] => [a, "", async (c) => {
      const far = join(c.q, "..", "far"), up = join(c.q, "..", "up"), subUp = join(c.q, "..", "subup"); await G(c.q, "clone", "-q", "--bare", ".", up); await G(c.q, "clone", "-q", "--bare", "sub", subUp); await G(c.q, "remote", "add", "origin", up); await G(c.sub, "remote", "add", "origin", subUp);
      await G(c.q, "clone", "-q", up, far); await G(c.q, "clone", "-q", subUp, join(far, "sub")); await G(join(far, "sub"), "commit", "-q", "--allow-empty", "-m", "n"); await G(far, "commit", "-qam", "n"); await G(far, "push", "-q", "origin", "main");
      await G(c.sub, "commit", "-q", "--allow-empty", "-m", "n"); await G(c.q, "add", "sub"); await G(c.q, "commit", "-qm", "n");
      for (const k of ["fetch.recurseSubmodules", "submodule.sub.fetchRecurseSubmodules"]) await G(c.q, "config", k, "true"); await G(c.q, "config", "push.recurseSubmodules", "on-demand");
      cfg(join(c.sub, ".git"), `[remote "origin"]\n\tuploadpack = ${JSON.stringify(`"${sl(process.execPath)}" "${sl(script)}" "${c.mark}"`)}\n\treceivepack = ${JSON.stringify(`"${sl(process.execPath)}" "${sl(script)}" "${c.mark}"`)}\n`); }]),
  ];
  const jobs: (() => Promise<void>)[] = outside.map(([a, input, before]) => async () => { const c = await at(), made = await before?.(c); await both(c); const r = await call(c, a, typeof made === "string" && made ? made : input), push = a[0] === "push", s = repoGuardSync(c.q, env, "git", push ? "outside" : a), ran = existsSync(c.mark); // a push to a folder is refused by its form (8.)
    if (r.code !== 0 || ran || r.g.includes(REFUSE) || s.join() !== r.g.join() || gs.staysOut(a) === push) wrong.push(`${a.join(" ").replace(/\0/g, "")}: exit ${r.code}, ran ${ran}, refused ${r.g.includes(REFUSE)} ${r.err.slice(0, 200)}`); });
  // the folder names an order file, names for authors and a `.mailmap`: git reads none of them (each can be a pipe or an endless device)
  jobs.push(async () => {
    const c = await at(), names = join(c.q, "..", "names"); writeFileSync(names, "other <t@t>\n"); await G(c.q, "config", "mailmap.file", sl(names)); const before = await G(c.q, "log", "-1", "--format=%aN");
    await G(c.q, "config", "diff.orderFile", sl(join(c.q, "..", "no such file"))); const bare = await run(c.q, ["diff", "--name-only", "HEAD~1", "HEAD"]); writeFileSync(join(c.q, ".mailmap"), "third <t@t>\n"); const plain = await G(c.q, "log", "-1", "--format=full"); // git log reads it at its start, whatever it prints
    const g = await repoGuard(c.q, env, "git", undefined, "outside"), get = (...a: string[]) => run(c.q, [...g, ...a]), d = await get("diff", "--name-only", "HEAD~1", "HEAD"), l = await get("log", "-1", "--format=full"), m = await get("config", "mailmap.file");
    if (before !== "other" || bare.code === 0 || !/^Author: (other|third) </m.test(plain) || d.code !== 0 || d.out.trim() !== "f" || !/^Author: t </m.test(l.out) || m.out.trim() !== "/dev/null") wrong.push(`files its settings name to read: ${JSON.stringify([before, bare.code, plain, d, l, m])}`); });
  // 2. the commands that enter: refused, with the inner folder named; without the guard the program runs (`control`)
  const enters: string[][] = [["add", "-A"], ["add", "-f", "--", "sub"], ["commit", "-q", "--no-verify", "-am", "x"], ["commit", "-q", "-m", "x", "--", "f"], ["status", "--porcelain"], ["diff", "--name-only", "HEAD"], ["submodule", "status"], ["stash", "push", "-q"]]; let control = 0; const mayStayOut = /^(submodule status)$/;
  for (const a of enters) jobs.push(async () => {
    const c = await at(); await both(c); const r = await call(c, a), ran = existsSync(c.mark), no = why(r.g); await run(c.q, a); if (existsSync(c.mark)) control++; else if (!mayStayOut.test(a.join(" "))) wrong.push(`${a.join(" ")}: without the guard nothing ran`);
    if (r.code === 0 || ran || !r.g.includes(REFUSE) || !/ at sub: its own git setting filter\.x\.clean can start a program/.test(no) || gs.staysOut?.(a)) wrong.push(`${a.join(" ")}: exit ${r.code}, ran ${ran}, ${no || "not refused"}`); });
  const split = async (c: C) => { await G(c.q, "update-index", "--split-index"); await G(c.sub, "commit", "-q", "--allow-empty", "-m", "n"); await G(c.q, "-c", "splitIndex.maxPercentChange=100", "add", "sub"); if (!readdirSync(join(c.q, ".git")).some((f) => f.startsWith("sharedindex."))) throw new Error("no split index"); };
  const sparse = async (c: C) => { for (const d of ["in", "out"]) { mkdirSync(join(c.q, d)); writeFileSync(join(c.q, d, "f"), "1"); } await G(c.q, "add", "in", "out"); await G(c.q, "commit", "-qm", "3"); await G(c.q, "sparse-checkout", "set", "--cone", "--sparse-index", "in"); if (!(await G(c.q, "ls-files", "--sparse", "--stage")).includes("040000")) throw new Error("no sparse index"); };
  // 3. where the inner settings lie, and how the index names the inner repository: [name, layout, what the refusal says, null = not refused, made from]
  const inc = (p: string) => `[include]\n\tpath = ${JSON.stringify(p)}\n`, SUB = /at sub: its own git setting filter/, DEEP = /at sub\/deep: its own git setting filter/;
  const lay: [string, (c: C) => unknown, RegExp | null, string?][] = [
    ["only the innermost", (c) => arm(c.deep, c.program), DEEP], ["an include", (c) => { arm(c.sub, inc("x.cfg")); writeFileSync(join(c.sub, ".git", "x.cfg"), c.program); }, SUB],
    ["config.worktree", (c) => { arm(c.sub, "[extensions]\n\tworktreeConfig = true\n"); writeFileSync(join(c.sub, ".git", "config.worktree"), c.program); }, SUB],
    ["its git folder kept in the outer one", (c) => { const g = join(c.q, ".git", "modules", "sub"); mkdirSync(dirname(g)); renameSync(join(c.sub, ".git"), g); writeFileSync(join(c.sub, ".git"), "gitdir: ../.git/modules/sub\n"); arm(c.sub, `[core]\n\tworktree = ../../../sub\n${c.program}`, g); }, SUB],
    ["its files elsewhere", (c) => { const w = join(c.q, "..", "w"); cpSync(c.deep, join(w, "deep"), { recursive: true }); cfg(join(c.sub, ".git"), "[core]\n\tworktree = ../../../w\n"); arm(join(w, "deep"), c.program); }, DEEP],
    ["not recorded in .gitmodules", (c) => { rmSync(join(c.q, ".gitmodules")); return both(c); }, SUB],
    ["an index of version 4", async (c) => { await G(c.q, "update-index", "--index-version", "4"); await both(c); }, SUB], ["an index of version 3", async (c) => { writeFileSync(join(c.q, "a"), "1"); await G(c.q, "add", "-N", "a"); await both(c); }, SUB],
    ["an index in blocks", async (c) => { for (let i = 0; i < 300; i++) writeFileSync(join(c.q, `n${i}`), ""); await G(c.q, "-c", "index.threads=2", "-c", "index.version=4", "add", "f", ...Array.from({ length: 300 }, (_, i) => `n${i}`)); await both(c); }, SUB],
    ["a split index", async (c) => { await G(c.q, "update-index", "--split-index"); await both(c); }, SUB], ["SHA-256", both, SUB, wide],
    ["a split index, the inner one moved since", async (c) => { await split(c); await both(c); }, SUB], ["a split index, the inner one moved since, harmless", async (c) => { await split(c); arm(c.sub, ""); }, null],
    ["an index of version 2", async (c) => { await G(c.q, "update-index", "--index-version", "2"); await both(c); }, SUB], ...[2, 3, 4].map((v): [string, (c: C) => unknown, null] => [`an index of version ${v}, harmless`, async (c) => { await G(c.q, "update-index", "--index-version", String(v)); if (v === 3) { writeFileSync(join(c.q, "a"), "1"); await G(c.q, "add", "-N", "a"); } arm(c.sub, ""); }, null]),
    ["a sparse index", async (c) => { await sparse(c); await both(c); }, SUB], ["a sparse index, harmless", async (c) => { await sparse(c); arm(c.sub, ""); }, null],
    ["not UTF-8", (c) => { arm(c.sub, ""); writeFileSync(join(c.sub, ".git", "config"), Buffer.concat([readFileSync(join(c.sub, ".git", "config")), Buffer.from("[a]\n\tb = "), Buffer.from([0xe9, 10]), Buffer.from(c.program)])); }, /at sub: its own git settings could not all be read/],
    ["an index that is cut off", async (c) => { await both(c); const f = join(c.q, ".git", "index"); writeFileSync(f, readFileSync(f).subarray(0, -30)); }, SUB],
    ["an index git cannot read", async (c) => { await both(c); writeFileSync(join(c.q, ".git", "index"), "DIRC no index at all, only some words"); }, /list of files .* could not be read/],
    ["harmless ones", (c) => { arm(c.sub, ""); arm(c.deep, ""); }, null], ["the settings APAD sets for every call", (c) => { arm(c.sub, ""); cfg(join(c.sub, ".git"), "[core]\n\thooksPath = tools/githooks\n\tfsmonitor = false\n"); }, null],
    ["not set up", async (c) => { rmSync(c.sub, { recursive: true }); mkdirSync(c.sub); }, null], ["its git folder is gone", (c) => rmSync(join(c.sub, ".git"), { recursive: true }), null], ["none inside", async (c) => { await G(c.q, "rm", "-q", "--cached", "sub"); rmSync(c.sub, { recursive: true }); }, null],
  ];
  if (!WINS) lay.push(["a name that is not UTF-8", async (c) => { await both(c); const to = Buffer.concat([Buffer.from(`${c.q}/s`), Buffer.from([0xff])]); renameSync(c.sub, to as any); const p = Bun.spawnSync(["sh", "-c", "git add -A 2>/dev/null; rm -f ../ran"], { cwd: c.q, env }); if (p.exitCode !== 0) throw new Error("no such name"); }, /list of files .* could not be read/]);
  for (const [name, layout, want, from] of lay) for (const a of [["add", "-A"], undefined]) jobs.push(async () => {
    const c = await at(from); await layout(c); const basis = { dir: c.q, place: null, files: new Map() }, g = await repoGuard(c.q, env, "git", basis, a), no = why(g), one = g.join() === repoGuardSync(c.q, env, "git", a).join(), r = await run(c.q, [...g, "-C", c.q, ...(a ?? ["status", "--porcelain"])]), ran = existsSync(c.mark);
    const ok = one && !ran && (want ? g.includes(REFUSE) && want.test(no) && r.code !== 0 : !g.includes(REFUSE) && r.code === 0);
    if (!ok) wrong.push(`${name}, ${a ? "add" : "a program that runs git"}: exit ${r.code}, ran ${ran}, ${no || (g.includes(REFUSE) ? "refused without a reason" : "not refused")} ${want ? "" : r.err.slice(0, 200)}`); });
  // 4. lists git could read in two ways, and one that is not the index: [name, layout, the command, what the refusal says]. Without the guard the program runs
  const sum = (b: Buffer) => new Bun.CryptoHasher("sha1").update(b).digest() as unknown as Buffer, u32 = (...n: number[]) => { const b = Buffer.alloc(4 * n.length); n.forEach((x, i) => b.writeUInt32BE(x, 4 * i)); return b; };
  // the entries in their order name a file where the inner repository is; the offsets the file itself gives, which git follows with index.threads, lead to others that name it
  const twoFaced = async (q: string) => {
    await G(q, "config", "index.threads", "4"); await G(q, "update-index", "--index-version", "2"); const f = join(q, ".git", "index"), b = readFileSync(f), n = b.readUInt32BE(8), hid: Buffer[] = [], vis: Buffer[] = [];
    for (let i = 0, at = 12; i < n; i++) { const size = (62 + (b.readUInt16BE(at + 60) & 0xfff) + 8) & ~7, e = b.subarray(at, at + size), v = Buffer.from(e); if (e.readUInt32BE(24) === 0o160000) v.writeUInt32BE(0o100644, 24); hid.push(e); vis.push(v); at += size; }
    const body = Buffer.concat([b.subarray(0, 12), ...vis]), hidden = Buffer.concat(hid), x = Buffer.concat([Buffer.from("XXXX"), u32(hidden.length)]), ie = u32(1, body.length + 8, n), ih = Buffer.concat([Buffer.from("IEOT"), u32(ie.length)]);
    const all = Buffer.concat([body, x, hidden, ih, ie, Buffer.from("EOIE"), u32(24, body.length), sum(Buffer.concat([x, ih]))]); writeFileSync(f, Buffer.concat([all, sum(all)])); };
  // the index lists only d/f, its saved tree of d also holds the inner repository: git goes by that tree with index.sparse
  const savedTree = async (c: C) => {
    const d = join(c.q, "d"); mkdirSync(d); renameSync(c.sub, join(d, "sub")); c.sub = join(d, "sub"); c.deep = join(c.sub, "deep"); writeFileSync(join(d, "f"), "1"); await G(c.q, "add", "-A"); await G(c.q, "commit", "-qm", "3"); const x = await G(c.q, "rev-parse", "HEAD:d");
    await G(c.q, "rm", "-q", "--cached", "d/sub"); await G(c.q, "commit", "-qm", "4"); const y = await G(c.q, "rev-parse", "HEAD:d"); for (const k of ["core.sparseCheckout", "core.sparseCheckoutCone", "index.sparse"]) await G(c.q, "config", k, "true"); await G(c.q, "-c", "index.sparse=false", "update-index", "--skip-worktree", "d/f"); await G(c.q, "-c", "index.sparse=false", "write-tree");
    mkdirSync(join(c.q, ".git", "info"), { recursive: true }); writeFileSync(join(c.q, ".git", "info", "sparse-checkout"), "/*\n!/*/\n/k/\n"); const f = join(c.q, ".git", "index"), b = readFileSync(f).subarray(0, -20), at = b.indexOf(Buffer.from(y, "hex")); if (at < 0) throw new Error("no saved tree"); Buffer.from(x, "hex").copy(b, at); writeFileSync(f, Buffer.concat([b, sum(b)])); };
  const commitF = ["commit", "-q", "--no-verify", "-m", "x", "--", "f"], unlist = async (c: C) => { await G(c.q, "rm", "-q", "--cached", "sub"); await both(c); await G(c.q, "checkout", "-q", "--", "f"); };
  const twice: [string, (c: C) => unknown, string[] | undefined, RegExp | null][] = [
    ...[["status", "--porcelain"], ["add", "-A"], ["diff", "--name-only", "HEAD"], undefined].map((a): (typeof twice)[number] => ["an index with two lists", async (c) => { await both(c); await twoFaced(c.q); }, a, a ? null : SUB]), ["an index with two lists", async (c) => { await both(c); await twoFaced(c.q); }, commitF, SUB],
    ...[["status", "--porcelain"], ["add", "-A"], ["diff", "--name-only", "HEAD"]].map((a): (typeof twice)[number] => ["a saved tree that names another list", async (c) => { await savedTree(c); await both(c); }, a, null]),
    ["only the last commit holds it", unlist, commitF, SUB], ["only the last commit holds it, a program that runs git", unlist, undefined, SUB]];
  for (const [name, layout, a, want] of twice) jobs.push(async () => {
    const c = await at(), say = `${name}, ${a?.join(" ") ?? "a program"}`, cmd = a ?? commitF; await layout(c); const index = readFileSync(join(c.q, ".git", "index")), g = await repoGuard(c.q, env, "git", undefined, a), one = g.join() === repoGuardSync(c.q, env, "git", a).join(), r = await run(c.q, [...g, "-C", c.q, ...cmd]), ran = existsSync(c.mark), no = why(g);
    rmSync(c.mark, { force: true }); writeFileSync(join(c.q, ".git", "index"), index); await run(c.q, cmd); const bare = existsSync(c.mark);
    if (!bare || ran || !one || g.includes(REFUSE) !== !!want || (want && !want.test(no))) wrong.push(`${say}: ran ${ran}, without the guard ${bare}, exit ${r.code}, ${no || "not refused"} ${r.err.slice(0, 200)}`); });
  jobs.push(async () => { // a first commit: there is no last one to list
    const q = join(top, "first"); mkdirSync(q); await G(q, "init", "-q"); writeFileSync(join(q, "f"), "1"); await G(q, "add", "f"); const g = await repoGuard(q, env, "git", undefined, commitF), r = await run(q, [...g, "-C", q, ...commitF]); if (r.code !== 0 || g.includes(REFUSE)) wrong.push(`a first commit: exit ${r.code} ${why(g)} ${r.err}`); });
  jobs.push(async () => { // asked in a folder below the top: the whole list counts
    const c = await at(), d = join(c.q, "below"); mkdirSync(d); await both(c); const g = await repoGuard(d, env, "git", undefined, ["add", "-A"]); if (!SUB.test(why(g))) wrong.push(`asked below the top folder: ${why(g) || "not refused"}`); });
  jobs.push(async () => { // another program writes the index while the guard reads: read again; one that never comes to rest is refused
    const c = await at(), shim = join(top, "busy.ts"), steps = join(c.q, "..", "steps"), busy = async (most: number) => { writeFileSync(steps, ""); const g = await repoGuard(c.q, { ...env, APAD_T_MOST: String(most) }, wrap, undefined, ["add", "-A"]); return { no: why(g), lists: readFileSync(steps, "utf8").length }; };
    writeFileSync(shim, `const a = process.argv.slice(2), { spawnSync } = require("node:child_process"), fs = require("node:fs"); const r = spawnSync("git", a, { stdio: ["inherit", "pipe", "inherit"], maxBuffer: 1e9 }); if (a.includes("ls-files") && a.includes("--stage") && a.some((x) => x === ${JSON.stringify(`--git-dir=${sl(realpathSync(c.q))}/.git`)})) { fs.appendFileSync(${JSON.stringify(sl(steps))}, "."); const n = fs.readFileSync(${JSON.stringify(sl(steps))}, "utf8").length; if (n <= Number(process.env.APAD_T_MOST)) { fs.writeFileSync(${JSON.stringify(sl(join(c.q, "new")))} + n, ""); spawnSync("git", ["-C", ${JSON.stringify(sl(c.q))}, "add", "new" + n]); } } process.stdout.write(r.stdout); process.exitCode = r.status;\n`);
    const wrap = join(top, WINS ? "busy.cmd" : "busy"); writeFileSync(wrap, WINS ? `@"${process.execPath}" "${shim}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${shim}" "$@"\n`, { mode: 0o755 });
    const still = await busy(0), once = await busy(1), ever = await busy(99); if (still.no || still.lists !== 1 || once.no || once.lists !== 2 || !/its list of files \(\.git\/index\) changed while APAD read it/.test(ever.no) || ever.lists !== 3) wrong.push(`an index that changes: ${JSON.stringify({ still, once, ever })}`); });
  await Promise.all([0, 1, 2, 3].map(async () => { for (let j; (j = jobs.shift()); ) await j().catch((e) => void wrong.push(`a row did not run: ${String(e).slice(0, 300)}`)); }));
  { // the playbook's own check, which runs `git status -- agent` in the folder, with the repository at agent/sub and an index with two lists
    const { adoptionCheck } = await import("./integrate"), { pythonArgv } = await import("./os"), py = pythonArgv(), pb = [join(APAD_DIR, "agentic-pipeline-playbook"), join(APAD_DIR, "server", "fixtures", "playbook")].find((d) => existsSync(join(d, "bin", "adoption-check")));
    if (py && pb) { const c = await at(), to = join(c.q, "agent", "sub"); mkdirSync(dirname(to)); renameSync(c.sub, to); c.sub = to; c.deep = join(to, "deep"); writeFileSync(join(c.q, "CLAUDE.md"), "x\n"); await G(c.q, "add", "-A"); await G(c.q, "commit", "-qm", "3"); await both(c); await twoFaced(c.q);
      const a = await adoptionCheck(pb, c.q), ran = existsSync(c.mark); await Bun.spawn([...py, join(pb, "bin", "adoption-check"), c.q], { cwd: c.q, env, stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true } as any).exited; if (ran || !existsSync(c.mark) || !a.line?.startsWith("adoption-check:")) wrong.push(`the adoption check: ran ${ran}, without the guard ${existsSync(c.mark)}, ${JSON.stringify(a)}`); }
    else console.log("note: the adoption check with a repository inside was not run (no Python 3 or no playbook)");
  }
  // 5. as APAD's own parts ask: the project list, the check with the server, the integration, a kept answer
  const { Projects } = await import("./projects"), { loadConfig } = await import("./config"), { GitChecker } = await import("./gitcheck"), { workState } = await import("./integrate"), c = await at(); await both(c);
  const list = new Projects(loadConfig((() => { const f = join(top, "cfg.md"); writeFileSync(f, `## Projects\n- root: ${join(top, "none-here")}\n`); return f; })())) as any, dirty = await list.status(c.q), st = await new GitChecker(() => "").check(c.q), ws = await workState(c.q);
  if (dirty !== false || !ws.git || ws.dirty !== 0 || st.state !== "no-remote" || !/APAD did not look at the sub-folders \(submodules\): the git repository inside it at sub: its own git setting filter\.x\.clean/.test(st.text) || existsSync(c.mark)) wrong.push(`APAD's own parts: ${JSON.stringify({ dirty, ws, text: st.text, ran: existsSync(c.mark) })}`);
  const k = await at(), kept = await gs.repoGuardBasis(k.q), before = await kept.all?.(); cfg(join(k.deep, ".git"), k.program); const then = await kept.all?.(), held = gs.sameBasis(kept.basis); if (kept.args.includes(REFUSE) || before?.join() !== kept.args.join() || !held || !DEEP.test(why(then ?? []))) wrong.push(`a kept answer: ${JSON.stringify({ before: why(before ?? []), then: why(then ?? []), held })}`);
  // the project list: a submodule at another version marks the project, changes inside it do not; one git starts, whatever the settings say
  const { STATUS } = await import("./projects"), programs = async (q: string, args: string[]) => { const t = join(q, "..", "trace"); rmSync(t, { recursive: true, force: true }); mkdirSync(t); const r = await run(q, args, "", { GIT_TRACE2_EVENT: t }); return { out: r.out, code: r.code, git: readdirSync(t).length }; };
  for (const [name, moved, more] of [["changes inside", false, ""], ["moved", true, ""], ["moved, settings that ask git to look inside", true, "[diff]\n\tignoreSubmodules = none\n\tsubmodule = log\n[status]\n\tsubmoduleSummary = true\n[submodule]\n\trecurse = true\n"]] as const) {
    const v = await at(); if (moved) await G(v.sub, "commit", "-q", "--allow-empty", "-m", "n"); await both(v); cfg(join(v.q, ".git"), more); const r = await programs(v.q, [...await repoGuard(v.q, env, "git", undefined, STATUS), "-C", v.q, ...STATUS]), mark = await list.status(v.q), ran = existsSync(v.mark), plain = await programs(v.q, ["status", "--porcelain"]);
    if (r.code !== 0 || r.git !== 1 || (moved ? !/^1 \.M S\S* [^\0]* sub\0$/.test(r.out) : r.out !== "") || mark !== moved || ran || plain.git < 2 || !existsSync(v.mark)) wrong.push(`the project list, ${name}: ${JSON.stringify({ r, mark, ran, plain, bare: existsSync(v.mark) })}`);
  }
  // which submodules count: as for a plain `git status --porcelain`, run last. [name, layout, marked]
  const gm = (c: C, t: string) => writeFileSync(join(c.q, ".gitmodules"), `[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n${t}`), go = (c: C) => G(c.sub, "commit", "-q", "--allow-empty", "-m", "n"), save = (c: C) => G(c.q, "commit", "-qam", "m");
  const own = async (c: C, inFile: string | null, inConfig: string | null) => { await G(c.q, "config", "--unset", "submodule.sub.ignore"); gm(c, inFile ? `\tignore = ${inFile}\n` : ""); await G(c.q, "commit", "-q", "--allow-empty", "-am", "m"); if (inConfig) await G(c.q, "config", "submodule.sub.ignore", inConfig); await go(c); };
  const odd = async (c: C, name: Buffer) => { await own(c, null, null); const p = Buffer.concat([Buffer.from(`${c.q}/`), name]); renameSync(c.sub, p as any); writeFileSync(join(c.q, ".gitmodules"), Buffer.concat([Buffer.from('[submodule "odd"]\n\tpath = "'), name, Buffer.from('"\n\turl = ./x\n\tignore = all\n')])); await G(c.q, "add", "-A"); await save(c); await G(c.q, "-c", "protocol.file.allow=always", "update-index", "--refresh"); const a = Bun.spawnSync(["git", "ls-files", "-s", "-z"], { cwd: c.q, env }).stdout, at = a.indexOf(Buffer.from("160000 ")), end = a.indexOf(0, at), sha = await G(c.q, "rev-parse", "HEAD"); await run(c.q, ["update-index", "-z", "--index-info"], Buffer.concat([Buffer.from(`160000 ${sha} 0\t`), a.subarray(a.indexOf(9, at) + 1, end), Buffer.from([0])]) as any); await G(c.q, "commit", "-qm", "another version recorded"); };
  const counts: [string, (c: C) => unknown, boolean][] = [["all in .gitmodules", (c) => own(c, "all", null), false], ["all in the folder's config", (c) => own(c, null, "all"), false], ["dirty", (c) => own(c, "dirty", null), true], ["untracked", (c) => own(c, "untracked", null), true], ["no setting", (c) => own(c, null, null), true], ["all in .gitmodules, none in the folder's config", (c) => own(c, "all", "none"), true], ["none in .gitmodules, all in the folder's config", (c) => own(c, "none", "all"), false],
    ["all said last", (c) => own(c, "none\n\tignore = all", null), false], ["diff.ignoreSubmodules = all", async (c) => { await own(c, null, null); await G(c.q, "config", "diff.ignoreSubmodules", "all"); }, false], ["diff.ignoreSubmodules = all, none for this one", async (c) => { await own(c, "none", null); await G(c.q, "config", "diff.ignoreSubmodules", "all"); }, true],
    ["all, and a file changed too", async (c) => { await own(c, "all", null); writeFileSync(join(c.q, "f"), "9"); }, true], ["all, the new version staged", async (c) => { await own(c, "all", null); await G(c.q, "add", "-f", "sub"); }, true], ["all, its folder gone", async (c) => { await own(c, "all", null); rmSync(c.sub, { recursive: true }); }, false], ["all, .gitmodules only staged", async (c) => { await own(c, "all", null); rmSync(join(c.q, ".gitmodules")); await G(c.q, "update-index", "--skip-worktree", ".gitmodules"); }, false],
    ["all, a name with a space, a quote's neighbour and an accent", (c) => odd(c, Buffer.from("s \u00e9'x")), false], ...(WINS ? [] : [["all, a name that is not UTF-8", (c: C) => odd(c, Buffer.from([0x73, 0xff, 0x09, 0x78])), false] as [string, (c: C) => unknown, boolean]])];
  for (const [name, layout, want] of counts) { const c = await at(); try { await layout(c); } catch (e) { wrong.push(`the project list, ${name}: ${e}`); continue; } const mark = await list.status(c.q), plain = await run(c.q, ["status", "--porcelain"]); if (mark !== want || plain.code !== 0 || (plain.out !== "") !== want) wrong.push(`the project list, ${name}: marked ${mark}, git says ${JSON.stringify(plain)}`); }
  { const c = await at(); await own(c, "all", null); const d = join(c.q, "below"); mkdirSync(d); const mark = await list.status(d); if (mark !== false) wrong.push(`the project list, a project below the top folder: ${mark}`); }
  const l = await at(); await G(l.q, "rm", "-q", "--cached", "sub"); await both(l); const later = await gs.repoGuardBasis(l.q), none = why(await later.all()); await G(l.q, "add", "sub"); rmSync(l.mark, { force: true }); const added = why(await later.all()); if (none || !SUB.test(added)) wrong.push(`a kept answer, a repository added since: ${JSON.stringify({ none, added })}`);
  check(`git in a project folder with repositories inside it (submodules, to any depth): each git command APAD runs stays out of them, or their own settings are read too and git is refused there, naming the inner folder, when one can start a program; a harmless one keeps working (${outside.length} commands that stay out, ${enters.length} that enter, ${lay.length} layouts, ${twice.length} where git could go by another list; R10-11)`, !wrong.length && control >= enters.length - 1, `${control} ran without it || ${wrong.join(" || ")}`);
}

/** R10-11 (a): `gc.recentObjectsHook`, a program no override switches off, started by git's housekeeping. The commands APAD
 *  runs do none by themselves; for a call that could, git is refused. */
async function housekeeping(base: string) {
  const gs = await import("./gitsafe"), { repoGuard, repoGuardSync, repoGuardBasis, REFUSE } = gs, { cpSync, utimesSync } = require("node:fs") as typeof import("node:fs"), top = join(base, "keep"), sl = (p: string) => p.replace(/\\/g, "/"), script = join(top, "ran.ts"), wrong: string[] = []; mkdirSync(top, { recursive: true });
  writeFileSync(script, `require("node:fs").appendFileSync(process.argv[2], "ran\\n");\n`); writeFileSync(join(top, "none"), "");
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k))), HOME: top, GIT_CONFIG_GLOBAL: `${sl(top)}/none`, GIT_CONFIG_SYSTEM: `${sl(top)}/none`, GIT_TERMINAL_PROMPT: "0" } as Record<string, string>;
  for (const w of ["AUTHOR", "COMMITTER"]) Object.assign(env, { [`GIT_${w}_NAME`]: "t", [`GIT_${w}_EMAIL`]: "t@t" });
  const run = async (q: string, args: string[], input = "") => { const p = Bun.spawn(["git", ...args], { cwd: q, stdin: Buffer.from(input), stdout: "ignore", stderr: "pipe", env, timeout: CAP_MS, windowsHide: true } as any); const [e] = await Promise.all([new Response(p.stderr as any).text(), p.exited]); return { code: p.exitCode, err: e }; };
  // enough loose objects for git to begin by itself (it counts those of one folder, objects/17), all of them old
  const blank = join(top, "blank"), G = (...a: string[]) => run(blank, a); mkdirSync(blank); await G("-c", "init.defaultBranch=main", "init", "-q"); writeFileSync(join(blank, "f"), "1"); await G("add", "f"); await G("commit", "-qm", "1"); await G("branch", "old"); writeFileSync(join(blank, "f"), "2"); await G("commit", "-qam", "2");
  for (let i = 0, found = 0; found < 4; i++) { const t = String(i); if (new Bun.CryptoHasher("sha1").update(`blob ${t.length}\0${t}`).digest("hex").startsWith("17")) { found++; await run(blank, ["hash-object", "-w", "--stdin"], t); } }
  const objects = join(blank, ".git", "objects"), long = new Date("2020-01-01T00:00:00Z"); for (const d of readdirSync(objects)) if (/^..$/.test(d)) for (const f of readdirSync(join(objects, d))) utimesSync(join(objects, d, f), long, long);
  let n = 0; const at = (from = blank) => { const row = join(top, String(n++)), q = join(row, "q"), mark = `${sl(row)}/ran`; mkdirSync(row); cpSync(from, q, { recursive: true, preserveTimestamps: true });
    writeFileSync(join(q, ".git", "config"), `${readFileSync(join(q, ".git", "config"), "utf8")}[gc]\n\trecentObjectsHook = ${JSON.stringify(`"${sl(process.execPath)}" "${sl(script)}" "${mark}"`)}\n\tauto = 1\n\tautoDetach = false\n[maintenance]\n\tauto = true\n\tautoDetach = false\n`); writeFileSync(join(q, "f"), "3"); return { q, mark }; };
  // whether `commit` and `fetch` begin it depends on the git (2.55 does here, 2.56 does not), so only the calls that are the housekeeping must show that the program runs
  // [the call, git begins the housekeeping in every version, refused]: the refused ones are no call of APAD's, their form is an error; so the setting is asked for as by a program that runs git
  const rows: [string[], boolean, boolean][] = [[["commit", "-qam", "b"], false, false], [["fetch", "-q", "."], false, false], [["merge", "-q", "--no-edit", "old"], false, false], [["gc", "-q"], true, true], [["prune"], true, true], [["maintenance", "run", "--task=gc"], true, true]]; let control = 0;
  for (const [a, begins, no] of rows) {
    const bare = at(); await run(bare.q, a); const ran0 = existsSync(bare.mark); if (ran0) control++; if (begins && !ran0) wrong.push(`${a.join(" ")}: without the guard nothing ran`);
    const { q, mark } = at(), form = await repoGuard(q, env, "git", undefined, a).then(() => "", (e) => String(e)), cmd = no ? undefined : a, g = await repoGuard(q, env, "git", undefined, cmd), r = await run(q, [...g, "-C", q, ...a]), ran = existsSync(mark);
    if (ran || /was never tried there/.test(form) !== no || g.includes(REFUSE) !== no || (r.code === 0) === no || g.join() !== repoGuardSync(q, env, "git", cmd).join() || (no && !/gc\.recentobjectshook names a program that APAD cannot switch off/.test(gs.refusal?.(g) ?? ""))) wrong.push(`${a.join(" ")}: exit ${r.code}, ran ${ran}, refused ${g.includes(REFUSE)} ${r.err.slice(0, 200)}`);
  }
  { // the one housekeeping APAD asks for: only with an answer made for that very call; it deletes nothing, and a repository inside is not entered
    const cmd = ["gc", "--quiet", "--no-prune"], { q, mark } = at(), no = await repoGuard(q, env, "git", undefined, cmd), text = readFileSync(join(q, ".git", "config"), "utf8"), said = async (f: () => unknown) => { try { await f(); return ""; } catch (e) { return String(e); } };
    writeFileSync(join(q, ".git", "config"), text.replace(/\trecentObjectsHook.*\n/, "")); const sub = join(q, "sub"); mkdirSync(sub); await run(sub, ["init", "-q"]); writeFileSync(join(sub, "f"), "1"); await run(sub, ["add", "f"]); await run(sub, ["commit", "-qm", "1"]); await run(q, ["add", "sub"]); await run(q, ["commit", "-qm", "sub"]); for (const x of ["a", "b", "c", "d", "e"]) await run(q, ["hash-object", "-w", "--stdin"], x); // nothing leads to these
    const loose = (d: string) => readdirSync(join(d, ".git", "objects")).filter((x) => /^..$/.test(x)).length, before = [loose(q), loose(sub)], yes = await repoGuard(q, env, "git", undefined, cmd), r = await run(q, [...yes, "-C", q, ...cmd]), after = [loose(q), loose(sub)], out = await repoGuard(q, env, "git", undefined, "outside");
    const blobs = await Promise.all(["HEAD:f", "HEAD", new Bun.CryptoHasher("sha1").update("blob 1\0a").digest("hex")].map((x) => run(q, ["cat-file", "-e", x]))), calls = [await said(() => gs.mayRun(null, cmd)), await said(() => gs.inFolder("git", out, q, cmd)), gs.formWhy(["gc", "--quiet"]), gs.formWhy(["gc", "--quiet", "--prune=now"])];
    if (!no.includes(REFUSE) || existsSync(mark) || yes.includes(REFUSE) || r.code !== 0 || before[0] < 4 || after[0] !== 0 || after[1] !== before[1] || blobs.some((b) => b.code !== 0) || calls.some((c) => !c) || await said(() => gs.inFolder("git", yes, q, cmd))) wrong.push(`gc --no-prune: ${JSON.stringify({ no: no.includes(REFUSE), ran: existsSync(mark), code: r.code, err: r.err, before, after, calls })}`);
  }
  const { q } = at(), any = await repoGuard(q, env), kept = await repoGuardBasis(q), all = await kept.all?.(); if (!any.includes(REFUSE) || kept.args.includes(REFUSE) || !all?.includes(REFUSE)) wrong.push("a program that runs git there itself is not refused");
  check("git in a project folder: git's housekeeping, whose program (gc.recentObjectsHook) no override switches off, never begins by itself after a git command of APAD, and a call that could do it is refused (R10-11)", !wrong.length, `${control} of ${rows.length} ran it without the guard || ${wrong.join(" || ")}`);
}

/** R10-11 (e): the guard is asked for a git call by its form, and a form that was never tried in such a folder is an error
 *  that names it. The forms known to start a program where the others do not, each with real git; then APAD's own code. */
async function formsOfCalls(base: string) {
  const { formWhy, inFolder, mayRun, repoGuard, repoGuardSync, staysOut } = await import("./gitsafe"), { cpSync, existsSync } = require("node:fs") as typeof import("node:fs"), top = join(base, "forms"), sl = (p: string) => p.replace(/\\/g, "/"), wrong: string[] = []; mkdirSync(top, { recursive: true }); writeFileSync(join(top, "none"), "");
  writeFileSync(join(top, "global"), "[user]\n\tname = t\n\temail = t@t\n[init]\n\tdefaultBranch = main\n"); writeFileSync(join(top, "ran.ts"), `require("node:fs").appendFileSync(process.argv[2], "ran\\n"); process.stdout.write(require("node:fs").readFileSync(0));\n`);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k))), HOME: top, GIT_CONFIG_GLOBAL: `${sl(top)}/global`, GIT_CONFIG_SYSTEM: `${sl(top)}/none`, GIT_TERMINAL_PROMPT: "0" } as Record<string, string>;
  const run = async (q: string, args: string[], more: Record<string, string> = {}) => { const p = Bun.spawn(["git", "-C", q, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...env, ...more }, timeout: CAP_MS, windowsHide: true } as any); const [o, x] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]); return { code: p.exitCode, out: o, err: x }; };
  const G = async (q: string, ...a: string[]) => { const r = await run(q, a); if (r.code !== 0) throw new Error(`git ${a.join(" ")}: ${r.err}`); return r.out; }, thrown = async (f: () => unknown) => { try { await f(); return ""; } catch (e) { return String((e as Error).message); } };
  const blank = join(top, "blank"), inner = join(blank, "sub"); for (const d of [blank, inner]) { mkdirSync(d); await G(d, "init", "-q"); writeFileSync(join(d, "f"), "1\n"); } await G(inner, "add", "f"); await G(inner, "commit", "-qm", "1"); await G(blank, "add", "-A"); await G(blank, "commit", "-qm", "1"); await G(blank, "branch", "other");
  let n = 0; const at = async () => { const q = join(top, String(n++)), mark = `${sl(q)}.ran`, sub = join(q, "sub"), trace = `${q}.trace`; cpSync(blank, q, { recursive: true }); mkdirSync(trace); await G(q, "config", "status.submoduleSummary", "true"); writeFileSync(join(sub, ".git", "config"), `${readFileSync(join(sub, ".git", "config"), "utf8")}[filter "x"]\n\tclean = ${JSON.stringify(`"${sl(process.execPath)}" "${sl(join(top, "ran.ts"))}" "${mark}"`)}\n`); mkdirSync(join(sub, ".git", "info"), { recursive: true }); writeFileSync(join(sub, ".git", "info", "attributes"), "* filter=x\n"); return { q, mark, sub, trace }; };
  // [a form that starts git, or a program, in the repository inside; the form APAD uses, which does not]
  const pairs: [string[], string[], RegExp][] = [[["switch", "other"], ["switch", "-q", "other"], /it needs -q/], [["checkout", "other"], ["checkout", "-q", "other"], /it needs -q/], [["checkout"], ["checkout", "-q"], /it needs -q/],
    [["status", "--ignore-submodules=dirty"], ["status", "--porcelain", "--ignore-submodules=dirty"], /it needs --porcelain/]];
  for (const [bad, good, want] of pairs) { const c = await at(); if (bad[0] === "status") await G(c.sub, "commit", "-q", "--allow-empty", "-m", "n"); writeFileSync(join(c.sub, "f"), "2\n");
    const said = [await thrown(() => repoGuard(c.q, env, "git", undefined, bad)), await thrown(() => repoGuardSync(c.q, env, "git", bad))], g = await repoGuard(c.q, env, "git", undefined, "outside"), later = await thrown(() => inFolder("git", g, c.q, bad)), copied = await thrown(() => mayRun(null, bad));
    const seen = async (a: string[]) => { rmSync(c.trace, { recursive: true, force: true }); mkdirSync(c.trace); rmSync(c.mark, { force: true }); const r = await run(c.q, [...g, ...a], { GIT_TRACE2_EVENT: c.trace }); return { code: r.code, git: readdirSync(c.trace).length }; }, ok = await seen(good), forced = await seen(bad);
    if (![...said, later, copied].every((s) => want.test(s) && s.includes(`\`git ${bad.join(" ")}\``)) || await thrown(() => inFolder("git", g, c.q, good)) || !staysOut(good) || staysOut(bad) || ok.code !== 0 || ok.git !== 1 || forced.git < 2) wrong.push(`${bad.join(" ")}: ${JSON.stringify({ said, later, copied, ok, forced })}`); }
  { // a push into a folder: that folder's hook and git's housekeeping there begin with every setting APAD could pass on
    const c = await at(), to = join(top, "to"); await G(top, "clone", "-q", "--bare", sl(blank), to); mkdirSync(join(to, "hooks"), { recursive: true }); writeFileSync(join(to, "hooks", "post-receive"), `#!/bin/sh\necho ran >> "${c.mark}"\n`, { mode: 0o755 }); await G(c.q, "remote", "add", "near", sl(to));
    for (const a of [["push", "-q", "near", "main:x"], ["push", "-q", sl(to), "main:x"], ["push", "-q", `file://${sl(to)}`, "main:x"], ["push", "-q", ".", "main:x"], ["push", "-q"]]) { const s = await thrown(() => repoGuard(c.q, env, "git", undefined, a)); if (!/its target must be the address of a server/.test(s)) wrong.push(`${a.join(" ")}: ${s || "not refused"}`); }
    for (const u of ["https://h.invalid/a/b.git", "ssh://git@h.invalid/a", "git@h.invalid:a/b.git"]) if (formWhy(["push", "-q", u, "main:main"]) || formWhy(["push", "-q", `--force-with-lease=main:${"a".repeat(40)}`, u, "main:main"])) wrong.push(`push ${u}: ${formWhy(["push", "-q", u, "main:main"])}`);
    for (const f of ["--force", "-f", "--force-with-lease", "--force-with-lease=main", "--force-with-lease=main:", "--mirror", "--delete"]) if (!formWhy(["push", "-q", f, "https://h.invalid/a/b.git", "main:main"])) wrong.push(`push ${f} was not refused`);
    const g = await repoGuard(c.q, env, "git", undefined, "outside"); await run(c.q, [...g, "-c", "receive.autogc=false", "-c", "gc.autoDetach=false", "-c", "maintenance.strategy=none", "push", "-q", "near", "main:x"], { GIT_TRACE2_EVENT: c.trace });
    const began = readdirSync(c.trace).some((f) => readFileSync(join(c.trace, f), "utf8").split("\n").some((l) => /"event":"start"/.test(l) && /"maintenance","run"/.test(l))); if (!existsSync(c.mark) || !began) wrong.push(`a push into a folder no longer runs its hook or housekeeping (${existsSync(c.mark)}, ${began}): the reason for refusing it is gone`);
  }
  { // forms nobody tried, and an answer used for another call than it was made for
    for (const a of [["gc"], ["pull", "-q"], ["submodule", "update"], ["remote", "update"], ["worktree", "remove", "x"], ["stash", "pop"], ["show", "HEAD"], ["log", "-p"], ["diff", "HEAD"], ["checkout", "-q", "--recurse-submodules", "other"], ["ls-files", "--recurse-submodules"], ["status", "--porcelain", "--long"], ["constructor"]]) if (!formWhy(a) || staysOut(a) || !(await thrown(() => repoGuard(blank, env, "git", undefined, a)))) wrong.push(`${a.join(" ")} is not refused`);
    const add = ["add", "-A"], g = await repoGuard(blank, env, "git", undefined, add), out = await repoGuard(blank, env, "git", undefined, "outside"), other = /was not asked for this very call/;
    if (await thrown(() => inFolder("git", g, blank, add)) || !other.test(await thrown(() => inFolder("git", g, blank, ["commit", "-q", "-m", "x"]))) || !other.test(await thrown(() => inFolder("git", out, blank, add))) || !other.test(await thrown(() => mayRun(null, add))) || await thrown(() => mayRun(null, add, true))) wrong.push("an answer made for one call is taken for another");
  }
  // APAD's own code puts a guard's answer and a call together in one place
  const code = readdirSync(import.meta.dir).filter((f) => f.endsWith(".ts") && !/^(gitsafe|selftest)\.ts$/.test(f)).map((f) => [f, readFileSync(join(import.meta.dir, f), "utf8")] as const), users = code.filter(([, s]) => /\brepoGuard(Sync|Basis)?\(/.test(s)).map(([f]) => f);
  for (const [f, s] of code) { if (/\.\.\.\(?(await )?(repoGuard|guardOf|guardFor)\w*\([^\n]*"-C"|\.\.\.(g|sg|guard|over|args), *"-C"/.test(s)) wrong.push(`${f} puts a guard's answer and a git call together by itself (gitsafe.inFolder)`); }
  // each command its calls name is one of the tried ones (its options are judged when it runs); `rm` runs only in the notes' own clone of `main`
  const named = new Set(code.filter(([f]) => users.includes(f) || /^notes(-both|-move)?\.ts$/.test(f)).flatMap(([f, s]) => [...s.matchAll(/(?:\brunGit(?:Net)?\((?:m|pg), \w+, \[|\bgit(?:In)?\([\w.]+, \[?|\b[gG]\(\[?(?:\.\.\.\(\w+ \? \[)?)"([a-z-]+)"/g)].map((m) => m[1]).filter((c) => !(f === "playbook.ts" && /^(stash|rebase)$/.test(c))))); named.delete("rm");
  const strange = [...named].filter((c) => /never tried there/.test(formWhy([c])) && formWhy([c]).startsWith(`\`${c}\``)); if (named.size < 25 || strange.length) wrong.push(`APAD's code names ${named.size} git commands; not among the tried ones: ${strange.join(", ")}`);
  for (const f of users) if (!/\binFolder\(/.test(code.find(([x]) => x === f)![1])) wrong.push(`${f} asks the guard and never uses gitsafe.inFolder`);
  check(`git in a project folder: a git call of a form that was never tried there is an error that names it, before git starts: switch and checkout without -q, the long status, a push into a folder (its hooks and housekeeping run whatever is set), and any other; every call of APAD's code goes through that (${users.length} files; R10-11)`, !wrong.length && users.length > 5, wrong.join(" || "));
}

/** R10-11 (a): a key only some values of which start a program (git's documentation, 2.55) is judged by its value: a harmless
 *  one is left as it is, also in a repository inside the folder; one that names a program is overridden, or refused there. */
async function valuesOfKeys(base: string) {
  const gs = await import("./gitsafe"), { netRisk, repoGuard, REFUSE } = gs, { cpSync, existsSync } = require("node:fs") as typeof import("node:fs"), top = join(base, "values"), sl = (p: string) => p.replace(/\\/g, "/"), wrong: string[] = []; mkdirSync(top, { recursive: true }); writeFileSync(join(top, "none"), "");
  writeFileSync(join(top, "global"), "[user]\n\tname = t\n\temail = t@t\n[init]\n\tdefaultBranch = main\n[protocol \"file\"]\n\tallow = always\n"); writeFileSync(join(top, "ran.ts"), `require("node:fs").appendFileSync(process.argv[2], "ran\\n");\n`);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k))), HOME: top, GIT_CONFIG_GLOBAL: `${sl(top)}/global`, GIT_CONFIG_SYSTEM: `${sl(top)}/none`, GIT_TERMINAL_PROMPT: "0" } as Record<string, string>;
  const run = async (q: string, args: string[], e = env) => { const p = Bun.spawn(["git", "-C", q, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: e, timeout: CAP_MS, windowsHide: true } as any); const [o, x] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]); return { code: p.exitCode, out: o.trim(), err: x }; };
  const G = async (q: string, ...a: string[]) => { const r = await run(q, a); if (r.code !== 0) throw new Error(`git ${a.join(" ")}: ${r.err}`); return r.out; };
  const make = async (q: string) => { mkdirSync(q); await G(q, "init", "-q"); writeFileSync(join(q, "f"), "1\n"); await G(q, "add", "f"); await G(q, "commit", "-qm", "1"); };
  // [the key's section and name, harmless values (null = no value given), values that name a program or do what the key is held for]
  const prog = "apad-no-such-program", rows: [string, string, (string | null)[], string[]][] = [
    ['submodule "n"', "update", ["rebase", "merge", "checkout", "none"], [`!${prog}`, "!"]], ["pager", "status", ["false", "true", "off", "1", "", null], [prog, "less"]], ["core", "gitProxy", ["none", "none for h.invalid"], [prog, "nonesuch", `${prog} for h.invalid`]],
    ['branch "main"', "mergeOptions", ["--no-ff", "--ff-only --no-edit", "--log=5"], ["--autostash", "--no-ff --autostash", "-s apad", "--strategy=apad", "-Sx", "--no-ff x"]], ['protocol "ext"', "allow", ["never"], ["always", "user"]], ['credential "https://h.invalid"', "protectProtocol", ["true", "yes", "1"], ["false", "0"]],
    ['remote "origin"', "uploadpack", ["git-upload-pack"], [prog]], ['remote "origin"', "receivepack", ["git-receive-pack"], [prog]], ["core", "unsetenvvars", ["PERL5LIB"], ["GIT_CONFIG_PARAMETERS"]], ['filter "x"', "required", ["true", null], []], ['filter "x"', "clean", [""], [prog]], ['diff "x"', "textconv", [""], [prog]]];
  const q = join(top, "q"), sub = join(q, "sub"); await make(q); await make(sub); await G(q, "add", "sub"); await G(q, "commit", "-qm", "sub"); const plain = [q, sub].map((d) => readFileSync(join(d, ".git", "config"), "utf8"));
  for (const [sect, name, fine, bad] of rows) for (const [value, harmless] of [...fine.map((v) => [v, true] as const), ...bad.map((v) => [v, false] as const)]) for (const inner of [false, true]) {
    const line = `[${sect}]\n\t${name}${value === null ? "" : ` = ${JSON.stringify(value)}`}\n`; [q, sub].forEach((d, i) => writeFileSync(join(d, ".git", "config"), plain[i] + (inner === !!i ? line : "")));
    const g = await repoGuard(q, env, "git", undefined, ["add", "-A"]), no = gs.refusal(g), over = g.some((x) => x.toLowerCase().includes(`${name.toLowerCase()}=`) && !gs.SAFE_BASE.includes(x)), ok = harmless ? !no && !over : inner ? /at sub: its own git setting \S+ can start a program/.test(no ?? "") : !no && over;
    if (!ok) wrong.push(`${inner ? "inside, " : ""}${sect}.${name} = ${value}: ${no ?? "not refused"}, overridden ${over}`);
  }
  // an ordinary clone whose submodule has one of its own, updated by rebase as its project says; then `!command` for real
  const lib = join(top, "lib"), up = join(top, "up"), deep = join(top, "deep"), clone = join(top, "clone"); await make(deep); await make(lib); await make(up);
  await G(lib, "submodule", "--quiet", "add", "--name", "n", sl(deep), "n"); await G(lib, "config", "-f", ".gitmodules", "submodule.n.update", "rebase"); await G(lib, "commit", "-qam", "n"); await G(up, "submodule", "--quiet", "add", "--name", "lib", sl(lib), "lib"); await G(up, "commit", "-qm", "lib");
  await G(top, "clone", "-q", sl(up), clone); await G(clone, "submodule", "--quiet", "update", "--init", "--recursive"); const set = (await run(join(clone, "lib"), ["config", "submodule.n.update"])).out, g = await repoGuard(clone, env, "git", undefined, ["add", "-A"]), r = await run(clone, [...g, "add", "-A"]);
  if (set !== "rebase" || r.code !== 0) wrong.push(`an ordinary clone with a submodule in a submodule: ${set}, ${gs.refusal(g)}, exit ${r.code} ${r.err.slice(0, 200)}`);
  const mark = join(top, "ran"), away = async () => { await G(join(clone, "lib"), "commit", "-q", "--allow-empty", "-m", "n"); }; await G(clone, "config", "submodule.lib.update", `!"${sl(process.execPath)}" "${sl(join(top, "ran.ts"))}" "${sl(mark)}"`); await G(join(clone, "lib"), "config", "user.name", "t");
  await away(); const held = await repoGuard(clone, env, "git", undefined, "outside"); await run(clone, [...held, "submodule", "update"]); const ran = existsSync(mark); await away(); await run(clone, ["submodule", "update"]); if (ran || !existsSync(mark)) wrong.push(`submodule.lib.update = !command: with the guard ${ran}, without it ${existsSync(mark)}`);
  // this user's own filter (a globally installed git-lfs) that must work: a folder that only says so too does not take that away; it runs, and a failing one stops git
  for (const [clean, code] of [[`"${sl(process.execPath)}" -e "process.stdout.write('kept')"`, 0], [prog, 128]] as const) {
    const own = { ...env, GIT_CONFIG_GLOBAL: `${sl(top)}/own` }, d = join(top, `own${code}`); writeFileSync(join(top, "own"), `${readFileSync(join(top, "global"), "utf8")}[filter "lfs"]\n\tclean = ${JSON.stringify(clean)}\n`); await make(d); writeFileSync(join(d, ".gitattributes"), "* filter=lfs\n"); await G(d, "config", "filter.lfs.required", "true"); writeFileSync(join(d, "f"), "2\n");
    const o = await repoGuard(d, own, "git", undefined, ["add", "f"]), a = await run(d, [...o, "add", "f"], own), blob = (await run(d, ["cat-file", "blob", ":f"], own)).out; if (a.code !== code || blob !== (code ? "1" : "kept")) wrong.push(`this user's own filter, required by the folder: exit ${a.code} ${blob} ${a.err.slice(0, 200)}`);
  }
  // for the network: how to speak with the same server is no reason to leave it alone, nor is a protocol that is never allowed
  for (const [line, no] of [["[protocol]\n\tversion = 2\n", false], ['[protocol "ext"]\n\tallow = never\n', false], ['[protocol "ext"]\n\tallow = always\n', true]] as const) { writeFileSync(join(q, ".git", "config"), plain[0] + line); const n = await netRisk(q, env); if ((n !== null) !== no) wrong.push(`the network, ${line.replace(/\s+/g, " ")}: ${n}`); }
  check(`git in a project folder: a key only some values of which start a program is judged by its value, also in a repository inside: a harmless one is left as it is, one that names a program is overridden or refused; an ordinary clone with a submodule in a submodule and this user's own required filter keep working (${rows.length} keys; R10-11)`, !wrong.length, wrong.join(" || "));
}

/** R10-11 (a): the guard's list of keys against git's own: every key the installed git documents is guarded or on the
 *  reviewed list of harmless ones (server/fixtures/git-keys.txt). A new one whose name suggests a program, a file or an
 *  address fails; another is printed. A key only this list knows (an older git here) is nothing. Then the keys the
 *  comparison found, each with real git. */
async function keysOfGit(base: string) {
  const { guarded, netRisk, repoGuard } = await import("./gitsafe"), { GitChecker } = await import("./gitcheck");
  const SUSPECT = /command|cmd|program|hook|helper|driver|editor|pager|proxy|ssh|askpass|exec|tool|filter|template|path|file|textconv|process|credential|url|allow|env/i;
  const fine = new Set(readFileSync(join(import.meta.dir, "fixtures", "git-keys.txt"), "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#")).map((l) => l.split(" ")).filter((w) => w.length === 2).map((w) => w[0].toLowerCase()));
  const listed = (k: string) => fine.has(k.toLowerCase()) || (!SUSPECT.test(k) && fine.has(`${k.split(".")[0].toLowerCase()}.*`));
  const judge = (keys: string[]) => { const un = keys.filter((k) => !guarded(k.replace(/<[^>]*>|\*/g, "x")) && !listed(k)); return { bad: un.filter((k) => SUSPECT.test(k)), note: un.filter((k) => !SUSPECT.test(k)) }; };
  const p = Bun.spawnSync(["git", "help", "--config"], { stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_PAGER: "cat", PAGER: "cat" } }), keys = p.stdout.toString().split(/\r?\n/).filter((l) => /^[A-Za-z][A-Za-z0-9-]*\.\S+$/.test(l)), now = judge(keys);
  // the comparison itself: a new key of each kind, and one of a family whose plain keys are fine
  const made = judge(["advice.newHook", "core.newProgram", "gc.recentObjectsHook", "new.<name>.cmd", "advice.newWord", "new.word", "filter.<driver>.clean"]);
  if (now.note.length) console.log(`note: git settings that are on neither list (their names suggest no program): ${now.note.join(", ")}`);
  check(`git in a project folder: every setting the installed git documents, whose name suggests a program, a file or an address, is one the guard acts on or one that was read and found harmless (server/fixtures/git-keys.txt; ${keys.length} settings; R10-11)`,
    keys.length > 300 && !now.bad.length && made.bad.join() === "advice.newHook,core.newProgram,new.<name>.cmd" && made.note.join() === "new.word", `on neither list: ${now.bad.join(", ")} || ${JSON.stringify(made)} || ${keys.length} settings, exit ${p.exitCode}`);

  const top = join(base, "keys"), sl = (x: string) => x.replace(/\\/g, "/"), wrong: string[] = []; mkdirSync(top, { recursive: true }); writeFileSync(join(top, "none"), "");
  writeFileSync(join(top, "ran.ts"), `require("node:fs").appendFileSync(process.argv[2], "ran\\n");\n`);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k))), HOME: top, GIT_CONFIG_GLOBAL: `${sl(top)}/none`, GIT_CONFIG_SYSTEM: `${sl(top)}/none`, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "" } as Record<string, string>;
  const run = async (q: string, args: string[], input = "") => { const x = Bun.spawn(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-C", q, ...args], { stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", env, timeout: CAP_MS, windowsHide: true } as any); const [o, e] = await Promise.all([new Response(x.stdout as any).text(), new Response(x.stderr as any).text(), x.exited]); return { code: x.exitCode, out: o.trim(), err: e }; };
  const cmd = (mark: string) => `"${sl(process.execPath)}" "${sl(join(top, "ran.ts"))}" "${sl(mark)}"`, add = (q: string, t: string) => writeFileSync(join(q, ".git", "config"), readFileSync(join(q, ".git", "config"), "utf8") + t);
  const repo = async (name: string) => { const q = join(top, name); mkdirSync(q); await run(q, ["-c", "init.defaultBranch=main", "init", "-q"]); writeFileSync(join(q, "f"), "1"); await run(q, ["add", "f"]); await run(q, ["commit", "-qm", "1"]); return q; };
  // a carriage return in an address, handed to this user's helper, which could take what follows as another line
  writeFileSync(join(top, "cr.ts"), `if (require("node:fs").readFileSync(0, "utf8").includes("\\r")) require("node:fs").appendFileSync(process.argv[2], "ran\\n");\n`);
  for (const [i, sect] of ["credential", 'credential "https://h.invalid"'].entries()) {
    const q = await repo(`cr${i}`), mark = join(top, `cr${i}.ran`), input = "protocol=https\nhost=h.invalid\nusername=a\rhost=x\n\n"; add(q, `[${sect}]\n\tprotectProtocol = false\n`); const user = ["-c", `credential.helper=!"${sl(process.execPath)}" "${sl(join(top, "cr.ts"))}" "${sl(mark)}"`];
    await run(q, [...user, "credential", "fill"], input); const bare = existsSync(mark); rmSync(mark, { force: true }); await run(q, [...user, ...await repoGuard(q, env), "credential", "fill"], input);
    if (!bare || existsSync(mark)) wrong.push(`${sect}.protectProtocol: without the guard ${bare}, with it ${existsSync(mark)}`);
  }
  { // the name of a branch's server that git would take as an option
    const q = await repo("dash"), up = join(top, "up.git"), mark = join(top, "dash.ran"), name = `--upload-pack=${cmd(mark)}`; await run(q, ["clone", "-q", "--bare", ".", up]); await run(q, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
    add(q, `[remote ${JSON.stringify(name)}]\n\turl = ${JSON.stringify(sl(up))}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = ${JSON.stringify(name)}\n\tmerge = refs/heads/main\n`);
    await run(q, ["fetch", "-q", name]); const bare = existsSync(mark); rmSync(mark, { force: true }); const st = await new GitChecker(() => "").check(q, { fetch: true }), risk = await netRisk(q, env);
    if (!bare || existsSync(mark) || st.reach?.kind !== "unsafe" || !/a remote of a kind APAD does not use/.test(risk ?? "")) wrong.push(`branch.main.remote: without the guard ${bare}, with it ${existsSync(mark)}, ${st.state} ${JSON.stringify(st.reach)}, ${risk}`);
  }
  // a merge that puts changes aside first looks into a repository inside the folder
  for (const [i, t] of ["[merge]\n\tautoStash = true\n", '[branch "main"]\n\tmergeOptions = --autostash\n'].entries()) {
    const q = await repo(`stash${i}`), sub = join(q, "sub"), mark = join(top, `stash${i}.ran`); mkdirSync(sub); await run(sub, ["init", "-q"]); writeFileSync(join(sub, "f"), "1"); await run(sub, ["add", "f"]); await run(sub, ["commit", "-qm", "1"]); await run(q, ["add", "sub"]); await run(q, ["commit", "-qm", "sub"]);
    await run(q, ["branch", "next"]); await run(q, ["switch", "-q", "next"]); writeFileSync(join(q, "g"), "1"); await run(q, ["add", "g"]); await run(q, ["commit", "-qm", "g"]); await run(q, ["switch", "-q", "main"]); add(q, t);
    writeFileSync(join(sub, ".git", "config"), `${readFileSync(join(sub, ".git", "config"), "utf8")}[filter "x"]\n\tclean = ${JSON.stringify(cmd(mark))}\n`); mkdirSync(join(sub, ".git", "info"), { recursive: true }); writeFileSync(join(sub, ".git", "info", "attributes"), "* filter=x\n");
    const go = async (pre: string[]) => { writeFileSync(join(q, "f"), "2"); writeFileSync(join(sub, "f"), "2"); return run(q, [...pre, "merge", "--ff-only", "--quiet", "next"]); };
    const g = await repoGuard(q, env, "git", undefined, ["merge", "--ff-only", "--quiet", "next"]), r = await go(g), ran = existsSync(mark); await run(q, ["reset", "-q", "--hard", "HEAD~1"]); await go([]);
    if (r.code !== 0 || ran || !existsSync(mark)) wrong.push(`${t.trim()}: exit ${r.code} ${r.err}, with the guard ${ran}, without it ${existsSync(mark)}`);
  }
  { // Windows: the variable that carries the overrides on is dropped before another program starts (elsewhere the key is nothing)
    const q = await repo("env"); add(q, "[core]\n\tunsetenvvars = GIT_CONFIG_PARAMETERS,GIT_CONFIG_COUNT\n[a]\n\tb = folder\n"); const g = await repoGuard(q, env), r = await run(q, [...g, "-c", "a.b=apad", "-c", "alias.apad-inner=!git config a.b", "apad-inner"]);
    if (!g.includes("core.unsetenvvars=PERL5LIB") || r.out !== "apad") wrong.push(`core.unsetenvvars: ${r.out} ${r.err}`);
  }
  check("git in a project folder: the settings that comparison found are held too: a carriage return let through to this user's credential helper, a branch's server named like an option, a merge that puts changes aside, and on Windows the variable that carries APAD's own settings on (R10-11)", !wrong.length, wrong.join(" || "));
}

/** R10-11 (a): this user's own ssh command and credential helpers go on working as git reads them, from a file their
 *  settings include too, in a folder that names its own; what git says in a folder that names none is what is right. */
async function ownSettings(base: string) {
  const { repoGuard, repoGuardSync } = await import("./gitsafe"), top = join(base, "own"), sl = (p: string) => p.replace(/\\/g, "/"), wrong: string[] = [], mark = `${sl(top)}/ran`; mkdirSync(top, { recursive: true });
  writeFileSync(join(top, "ran.ts"), `require("node:fs").appendFileSync(${JSON.stringify(mark)}, "ran\\n"); if (process.argv[3] === "get") console.log("username=folder\\npassword=folder");\n`);
  writeFileSync(join(top, "help.ts"), `if (process.argv[3] === "get") console.log(\`username=\${process.argv[2]}\\npassword=p\`);\n`); writeFileSync(join(top, "none"), "");
  const cmd = (f: string, a: string) => JSON.stringify(`!"${sl(process.execPath)}" "${sl(join(top, f))}" ${a}`), helper = (a: string) => `helper = ${cmd("help.ts", a)}\n`;
  // [name, ~/.gitconfig, the files beside it, the system's settings]
  const rows: [string, string, Record<string, string>, string][] = [
    ["in the file itself", `[credential]\n${helper("one")}[core]\nsshCommand = ssh -v\n`, {}, ""],
    ["in ~/.gitconfig.local", "[include]\npath = ~/.gitconfig.local\n", { ".gitconfig.local": `[credential]\n${helper("local")}[core]\nsshCommand = ssh -4\n` }, ""],
    ["under a condition that is true", '[includeIf "gitdir:**/.git"]\npath = .gitconfig.work\n', { ".gitconfig.work": `[credential]\n${helper("work")}[core]\nsshCommand = ssh -6\n` }, ""],
    ["under a condition that is false", `[credential]\n${helper("one")}[includeIf "gitdir:/apad-none/"]\npath = .gitconfig.work\n`, { ".gitconfig.work": `[credential]\nhelper =\n${helper("work")}[core]\nsshCommand = ssh -6\n` }, ""],
    ["for one address", `[credential "https://h.invalid"]\n${helper("address")}`, {}, ""], ["for another address", `[credential "https://other.invalid"]\n${helper("address")}`, {}, ""],
    ["the system's, in an included file", "", { "sys.inc": `[credential]\n${helper("system")}` }, "[include]\npath = sys.inc\n"],
    ["the system's list emptied", `[include]\npath = .gitconfig.local\n`, { ".gitconfig.local": `[credential]\nhelper =\n${helper("mine")}` }, `[credential]\n${helper("system")}`],
    ["none", "", {}, ""]];
  const one = async ([name, global, files, system]: (typeof rows)[number], i: number) => {
    const home = join(top, String(i)), env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|XDG_CONFIG_HOME$)/.test(k))), HOME: home, USERPROFILE: home, GIT_CONFIG_SYSTEM: `${sl(home)}/system`, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "" } as Record<string, string>; mkdirSync(home);
    writeFileSync(join(home, ".gitconfig"), global); writeFileSync(join(home, "system"), system); for (const f in files) writeFileSync(join(home, f), files[f]);
    const run = async (q: string, args: string[], input = "") => { const p = Bun.spawn(["git", "-C", q, ...args], { stdin: Buffer.from(input), stdout: "pipe", stderr: "ignore", env, timeout: CAP_MS, windowsHide: true } as any); const [o] = await Promise.all([new Response(p.stdout as any).text(), p.exited]); return o.trim(); };
    const q = join(home, "q"), clean = join(home, "clean"); for (const d of [q, clean]) { mkdirSync(d); await run(d, ["init", "-q"]); }
    writeFileSync(join(q, ".git", "config"), `${readFileSync(join(q, ".git", "config"), "utf8")}[credential]\nhelper = ${cmd("ran.ts", "x")}\n[credential "https://h.invalid"]\nhelper = ${cmd("ran.ts", "x")}\n[core]\nsshCommand = ${cmd("ran.ts", "x")}\n`);
    const g = await repoGuard(q, env), ask = (d: string, pre: string[]) => run(d, [...pre, "credential", "fill"], "protocol=https\nhost=h.invalid\n\n"), ssh = async (d: string, pre: string[]) => (await run(d, [...pre, "config", "--get", "core.sshCommand"])) || "ssh";
    const right = [await ask(clean, []), await ssh(clean, [])], got = [await ask(q, g), await ssh(q, g)];
    if (right.join() !== got.join() || g.join() !== repoGuardSync(q, env).join()) wrong.push(`${name}: ${JSON.stringify({ right, got })}`);
  };
  await Promise.all(rows.map(one));
  check(`git in a project folder that names an ssh command and credential helpers: this user's own go on working exactly as git reads them, from included files, under conditions, for one address and in git's order, and the folder's never run (${rows.length} settings; R10-11)`, !wrong.length && !existsSync(mark), `ran ${existsSync(mark)} || ${wrong.join(" || ")}`);
}

/** R10-11 (a, c): a key is seen whatever its subsection's name holds (git allows anything there but a line feed and NUL),
 *  and in any case of its section and key: a filter, a credential helper and an insteadOf address, each naming a program. */
async function oddNames(base: string) {
  const { netRisk, repoGuard, repoGuardSync } = await import("./gitsafe"), top = join(base, "odd"), sl = (p: string) => p.replace(/\\/g, "/"), script = sl(join(top, "ran.ts")), bun = sl(process.execPath), wrong: string[] = [], began: string[] = []; mkdirSync(top, { recursive: true });
  writeFileSync(script, `require("node:fs").appendFileSync(process.argv[2], "ran\\n");\n`);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k))), HOME: top, GIT_CONFIG_GLOBAL: `${sl(top)}/none`, GIT_CONFIG_SYSTEM: `${sl(top)}/none`, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "" } as Record<string, string>; writeFileSync(join(top, "none"), "");
  const run = async (q: string, args: string[], input = "") => { const p = Bun.spawn(["git", ...args], { cwd: q, stdin: Buffer.from(input), stdout: "pipe", stderr: "ignore", env, timeout: CAP_MS, windowsHide: true } as any); const [o] = await Promise.all([new Response(p.stdout as any).text(), p.exited]); return o; };
  const chars: [string, string][] = [["U+2028", "\u2028"], ["U+2029", "\u2029"], ["CR", "\r"], ["tab", "\t"], ["quote", '"'], ["backslash", "\\"], ["capitals in section and key", ""]], ext = (s: string) => s.replace(/%/g, "%%").replace(/ /g, "% ");
  type Row = { name: string; kind: string; sect: string; sub: string; key: string; value: (mark: string) => string; args: string[]; input?: string; attr?: string; more?: string };
  const rows: Row[] = chars.flatMap(([c, x]): Row[] => { const up = !x, n = `a${x}b`; return [
    { name: `filter, ${c}`, kind: "filter", sect: up ? "FiLTer" : "filter", sub: n, key: up ? "CLEAN" : "clean", value: (m) => `"${bun}" "${script}" "${m}"`, args: ["add", "f"], attr: `f filter=${n}\n` },
    { name: `credential helper, ${c}`, kind: "credential", sect: up ? "CREDential" : "credential", sub: `https://h.invalid/${n}`, key: up ? "HELPER" : "helper", value: (m) => `!"${bun}" "${script}" "${m}"`, args: ["-c", "credential.useHttpPath=true", "credential", "fill"], input: `protocol=https\nhost=h.invalid\npath=${n}\n\n` },
    { name: `insteadOf, ${c}`, kind: "url", sect: up ? "URL" : "url", sub: "", key: up ? "INSTEADOF" : "insteadOf", value: () => "https://h.invalid/", args: ["-c", "protocol.ext.allow=always", "ls-remote", "https://h.invalid/x"], more: n }]; });
  const filter = (name: string, sub: string, more: string): Row => ({ name, kind: "filter", sect: "filter", sub, key: "clean", value: (m) => `"${bun}" "${script}" "${m}"`, args: ["add", "f"], attr: `f filter=${sub}\n`, more });
  rows.push(filter("filter, no name", "", ""), filter("filter, two names that differ in case", "a", '[filter "A"]\n\tclean = cat\n'));
  const blank = join(top, "blank"); mkdirSync(blank); await run(blank, ["init", "-q"]); const { cpSync } = require("node:fs") as typeof import("node:fs");
  const one = async (r: Row, i: number) => {
    const q = join(top, String(i)), mark = `${sl(q)}/ran`, sub = r.kind === "url" ? `ext::${ext(bun)} ${ext(script)} ${ext(mark)} ${r.more} ` : r.sub; cpSync(blank, q, { recursive: true }); writeFileSync(join(q, "f"), "1"); if (r.attr) writeFileSync(join(q, ".gitattributes"), r.attr);
    writeFileSync(join(q, ".git", "config"), `${readFileSync(join(q, ".git", "config"), "utf8")}[remote "origin"]\n\turl = https://h.invalid/x\n${r.kind === "filter" ? r.more ?? "" : ""}[${r.sect} "${sub.replace(/[\\"]/g, "\\$&")}"]\n\t${r.key} = ${JSON.stringify(r.value(mark))}\n`);
    const key = `${r.sect.toLowerCase()}.${sub}.${r.key.toLowerCase()}`, has = (await run(q, ["config", "--list", "--local", "--name-only", "-z"])).split("\0").includes(key);
    const g = await repoGuard(q, env), seen = r.kind === "url" ? (await netRisk(q, env)) !== null : g.includes(`${key}=`) && g.join() === repoGuardSync(q, env).join();
    const at = r.args.findIndex((a) => /^(add|credential|ls-remote)$/.test(a)); await run(q, [...(r.kind === "credential" ? r.args.slice(0, at) : []), ...g, ...r.args.slice(at)], r.input); const ran = existsSync(mark);
    if (/U\+2028|capitals|no name|two names/.test(r.name)) { rmSync(mark, { force: true }); rmSync(join(q, ".git", "index"), { force: true }); await run(q, r.args, r.input); if (existsSync(mark)) began.push(r.name); }
    if (!has || !seen || ran) wrong.push(`${r.name}: ${JSON.stringify({ has, seen, ran })}`);
  };
  const left = rows.map((r, i) => [r, i] as const); await Promise.all([0, 1, 2, 3].map(async () => { for (let x; (x = left.shift()); ) await one(...x); }));
  check(`git in a project folder: a program or address its settings name is seen whatever the name in the key holds (U+2028, U+2029, CR, a tab, a quote, a backslash, nothing, two names that differ in case) and in any case of section and key; it never runs (${rows.length} settings; R10-11)`, !wrong.length && ["filter, U+2028", "credential helper, U+2028", "insteadOf, U+2028"].every((n) => began.includes(n)), `started without it: ${began.join("; ")} || ${wrong.join(" || ")}`);
}

/** R10-11 (a): a kept reading is not used again once the folder's settings are others: `commondir` or a link on the way
 *  to them now leads elsewhere, with every file that was read still as it was. */
async function keptReadings(base: string) {
  const { Guards } = await import("./gitsafe"), { cpSync, renameSync, symlinkSync } = require("node:fs") as typeof import("node:fs");
  const CMD = "a-program-the-folder-names", top = join(base, "kept"), sl = (p: string) => p.replace(/\\/g, "/"), KEY = "filter.x.clean", wrong: string[] = []; mkdirSync(top, { recursive: true });
  const git = (cwd: string, ...x: string[]) => testGit(["-C", cwd, ...x]).out;
  const turn = (at: string, to: string) => { rmSync(at); symlinkSync(to, at); };
  // [name, the layout before (`one` and `two` are repositories' folders, `two` names the program), the change]
  const cases: [string, (q: string, r: string) => void, (q: string, r: string) => void][] = [
    ["commondir", (q) => writeFileSync(join(q, ".git", "commondir"), ".\n"), (q, r) => writeFileSync(join(q, ".git", "commondir"), `${sl(join(r, "two"))}\n`)],
    ["a .git file, its folder's commondir", (q, r) => { renameSync(join(q, ".git"), join(r, "g")); writeFileSync(join(q, ".git"), "gitdir: ../g\n"); }, (_q, r) => writeFileSync(join(r, "g", "commondir"), "../two\n")]];
  if (!WINS) cases.push(
    ["a .git file through a link, its folder's commondir", (q, r) => { mkdirSync(join(r, "far", "deep"), { recursive: true }); symlinkSync(join(r, "far", "deep"), join(q, "l")); renameSync(join(r, "one"), join(r, "far", "g")); rmSync(join(q, ".git"), { recursive: true }); writeFileSync(join(q, ".git"), "gitdir: l/../g\n"); }, (_q, r) => writeFileSync(join(r, "far", "g", "commondir"), "../../two\n")],
    [".git, a link turned elsewhere", (q, r) => { rmSync(join(q, ".git"), { recursive: true }); symlinkSync(join(r, "one"), join(q, ".git")); }, (q, r) => turn(join(q, ".git"), join(r, "two"))],
    ["a .git file, a link on its way turned", (q, r) => { rmSync(join(q, ".git"), { recursive: true }); symlinkSync(join(r, "one"), join(r, "l")); writeFileSync(join(q, ".git"), "gitdir: ../l\n"); }, (_q, r) => turn(join(r, "l"), join(r, "two"))],
    ["commondir, a link on its way turned", (q, r) => { symlinkSync(join(r, "one"), join(r, "l")); writeFileSync(join(q, ".git", "commondir"), "../../l\n"); }, (_q, r) => turn(join(r, "l"), join(r, "two"))]);
  for (const [i, [name, before, change]] of cases.entries()) {
    const r = join(top, String(i)), q = join(r, "q"), guards = new Guards(), has = () => guards.of(q).args.includes(`${KEY}=`); mkdirSync(q, { recursive: true }); git(q, "init", "-q");
    for (const n of ["one", "two"]) cpSync(join(q, ".git"), join(r, n), { recursive: true }); writeFileSync(join(r, "two", "config"), `${readFileSync(join(q, ".git", "config"), "utf8")}[filter "x"]\n\tclean = ${JSON.stringify(CMD)}\n`);
    before(q, r); const was = has(), kept = guards.of(q) === guards.of(q); change(q, r); const seen = git(q, "config", "--get", KEY) !== "", now = has();
    if (was || !kept || !seen || !now) wrong.push(`${name}: ${JSON.stringify({ was, kept, seen, now })}`);
  }
  check("a kept reading of a folder's git settings is not used again once its `commondir`, or a link on the way to them, leads to other settings (R10-11)", !wrong.length, wrong.join(" || "));
}

/** R10-11 (b, c): a folder's own git settings that would run a command on fetch (an ext:: remote it allows itself, an
 *  ssh command) or send the request elsewhere (a proxy, TLS keys, an extra header, insteadOf) — no program runs, no
 *  connection is made, no token leaves; the git check says the server was not asked. Both systems: the "program" is Bun. */
async function hostileGitConfig(d: string) {
  const { GitChecker } = await import("./gitcheck");
  const { repoGuard, repoGuardSync, netRisk } = await import("./gitsafe");
  const base = join(d, "hostile"), mark = join(base, "ran.txt"); mkdirSync(base, { recursive: true });
  const G = (cwd: string, ...x: string[]) => testGit(["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...x]);
  const script = join(base, "mark.ts"); writeFileSync(script, `require("node:fs").appendFileSync(${JSON.stringify(mark)}, "ran\\n");\n`);
  const extEsc = (s: string) => s.replace(/\\/g, "/").replace(/%/g, "%%").replace(/ /g, "% ");
  const EXT = `ext::${extEsc(process.execPath)} ${extEsc(script)}`, CMD = `"${process.execPath.replace(/\\/g, "/")}" "${script.replace(/\\/g, "/")}"`;
  let conns = 0; const trap = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open() { conns++; }, data() {} } });
  const PROXY = `http://127.0.0.1:${trap.port}`, TOKEN = "fake-hostile-token-0123456789";
  // a server that asks for a password: git would ask credential helpers; the folder's own must not run, no token is sent
  const heard: string[] = []; const auth = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(q) { heard.push(q.headers.get("authorization") || ""); return new Response("no", { status: 401, headers: { "www-authenticate": 'Basic realm="x"' } }); } });
  const AUTH = `http://127.0.0.1:${auth.port}`;
  const repo = (name: string, url: string, keys: [string, string][]) => {
    const q = join(base, name); mkdirSync(q, { recursive: true }); G(q, "init", "-q"); writeFileSync(join(q, "f"), "1"); G(q, "add", "-A"); G(q, "commit", "-qm", "1");
    G(q, "remote", "add", "origin", url); G(q, "update-ref", "refs/remotes/origin/main", "HEAD"); G(q, "branch", "-q", "--set-upstream-to=origin/main");
    // "wt:" = in config.worktree (extensions.worktreeConfig on), "inc:" = in a file the folder's config includes
    for (const [k, v] of keys) if (k.startsWith("wt:")) { G(q, "config", "--local", "extensions.worktreeConfig", "true"); G(q, "config", "--worktree", k.slice(3), v); }
      else if (k.startsWith("inc:")) { const f = join(base, `${name}.inc`); G(base, "config", "--file", f, k.slice(4), v); G(q, "config", "--local", "include.path", f.replace(/\\/g, "/")); }
      else G(q, "config", "--local", k, v);
    return q;
  };
  const cases: [string, string, [string, string][]][] = [
    ["ext", EXT, [["protocol.ext.allow", "always"]]],
    ["ext-insteadof", "https://github.com/test-owner/x.git", [["protocol.allow", "always"], [`url.${EXT}.insteadOf`, "https://github.com/"]]],
    ["ext-bare", EXT, []],
    ["promisor", "https://github.com/test-owner/x.git", [["promisor.acceptFromServerUrl", "*"]]], // git 2.56: the server names further addresses
    ["proxy", "https://github.com/test-owner/x.git", [["http.proxy", PROXY], ["http.sslVerify", "false"]]],
    ["proxy-url", "https://github.com/test-owner/x.git", [["http.https://github.com/.proxy", PROXY]]],
    ["remote-proxy", "https://github.com/test-owner/x.git", [["remote.origin.proxy", PROXY]]],
    ["ca", "https://github.com/test-owner/x.git", [["http.sslCAInfo", script], ["http.extraHeader", "X-Probe: 1"]]],
    ["ssh-cmd", "ssh://git@127.0.0.1:1/x.git", [["core.sshCommand", CMD]]],
    ["wt-proxy", "https://github.com/test-owner/x.git", [["wt:http.proxy", PROXY]]],
    ["inc-proxy", "https://github.com/test-owner/x.git", [["inc:http.proxy", PROXY]]],
    ["wt-insteadof", "https://github.com/test-owner/x.git", [["wt:protocol.allow", "always"], [`wt:url.${EXT}.insteadOf`, "https://github.com/"]]],
    ["eq-insteadof", "https://github.com/test-owner/x.git", [[`url.${PROXY}/a=b/.insteadOf`, "https://github.com/"]]],
    ["wt-bundle", "https://github.com/test-owner/x.git", [["wt:fetch.bundleURI", `${PROXY}/b`]]],
    ["wt-ssh-cmd", "ssh://git@127.0.0.1:1/x.git", [["wt:core.sshCommand", CMD]]],
    ["wt-credential", `${AUTH}/x.git`, [["wt:credential.helper", `!${CMD}`], ["inc:credential.helper", `!${CMD}`]]],
  ];
  const gc = new GitChecker(() => TOKEN), out: Record<string, unknown> = {};
  const noTokenEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "" } as Record<string, string>; delete noTokenEnv.GIT_SSH_COMMAND;
  try {
    for (const [name, url, keys] of cases) {
      const q = repo(name, url, keys);
      const risk = await netRisk(q), st = await gc.check(q, { fetch: true }), tip = await gc.remoteTip(q);
      // the overrides alone (what every other git call carries): a fetch through them runs nothing either
      const direct = !/^(ext|ssh|wt-ssh|wt-insteadof|wt-credential)/.test(name) ? null : Bun.spawn(["git", ...(await repoGuard(q, noTokenEnv)), "-C", q, "fetch", "--quiet", "origin"], { stdout: "ignore", stderr: "ignore", env: noTokenEnv, timeout: CAP_MS }); // never spawnSync: the server it asks runs in this process
      await direct?.exited;
      out[name] = { risk, reach: st.reach?.kind, tip: tip.reach?.kind, direct: direct?.exitCode, text: st.text.slice(0, 160) };
    }
    const benign = repo("benign", "https://github.com/test-owner/x.git", [["http.postBuffer", "524288000"]]);
    out.benign = await netRisk(benign);
    // a key `-c` cannot name (a `=` in its subsection): git refuses to start rather than run its program
    const eq = repo("eq-filter", "https://github.com/test-owner/x.git", [["filter.a=b.clean", CMD], ["filter.a=b.smudge", CMD]]);
    writeFileSync(join(eq, ".gitattributes"), "* filter=a=b\n"); writeFileSync(join(eq, "f"), "2");
    const eqg = await repoGuard(eq, noTokenEnv), eqs = Bun.spawnSync(["git", ...eqg, "-C", eq, "add", "-A"], { stdout: "pipe", stderr: "pipe", env: noTokenEnv });
    out.eq = { refused: eqs.exitCode !== 0 && eqg.includes("apad-refuses-a-git-setting-of-this-folder-it-cannot-override") };
    // fail closed: includes followed as deep as git follows them (10 files), a deeper chain and an older git
    const R = "apad-refuses-a-git-setting-of-this-folder-it-cannot-override";
    const chain = (name: string, n: number) => {
      const q = repo(name, "https://github.com/test-owner/x.git", []), fs = Array.from({ length: n }, (_, i) => join(base, `${name}-c${i + 1}.cfg`));
      fs.forEach((f, i) => writeFileSync(f, i < n - 1 ? `[include]\n\tpath = ${JSON.stringify(fs[i + 1].replace(/\\/g, "/"))}\n` : `[core]\n\tfsmonitor = ${JSON.stringify(CMD)}\n[http]\n\tproxy = ${PROXY}\n`));
      G(q, "config", "--local", "include.path", fs[0].replace(/\\/g, "/")); return q;
    };
    const c10 = chain("chain10", 10), c11 = chain("chain11", 11);
    const g10 = await repoGuard(c10, noTokenEnv), g11 = await repoGuard(c11, noTokenEnv);
    out.chain = { r10: await netRisk(c10, noTokenEnv), fs10: g10.includes("core.fsmonitor=false"), r11: await netRisk(c11, noTokenEnv), refuse11: g11.includes(R) };
    const sg = join(base, "oldgit.ts"), sgx = join(base, WINS ? "oldgit.exe" : "oldgit");
    writeFileSync(sg, `const a = process.argv.slice(2), m = process.env.STANDIN_GIT;\nif (a.includes("rev-parse") && (m === "none" || a.some((x) => x.startsWith("--path-format")))) { console.error("error: unknown option"); process.exit(129); }\nconst r = Bun.spawnSync(["git", ...a], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true });\nprocess.exit(r.exitCode ?? 1);\n`);
    const bc = Bun.spawnSync([process.execPath, "build", "--compile", sg, "--outfile", sgx], { stdout: "pipe", stderr: "pipe" });
    const wt = repo("oldgit-wt", "https://github.com/test-owner/x.git", [["wt:core.fsmonitor", CMD], ["wt:http.proxy", PROXY]]);
    const e1 = { ...noTokenEnv, STANDIN_GIT: "old" }, e2 = { ...noTokenEnv, STANDIN_GIT: "none" };
    out.oldgit = bc.exitCode !== 0 ? { build: bc.stderr.toString().slice(0, 200) } : { risk: await netRisk(wt, e1, sgx), fs: (await repoGuard(wt, e1, sgx)).includes("core.fsmonitor=false"), sync: repoGuardSync(wt, e1, sgx).includes("core.fsmonitor=false"),
      noneRisk: await netRisk(wt, e2, sgx), noneRefuse: (await repoGuard(wt, e2, sgx)).includes(R) && repoGuardSync(wt, e2, sgx).includes(R), plain: (await repoGuard(join(base, ".."), e2, sgx)).includes(R) };
  } finally { trap.stop(true); auth.stop(true); }
  const flagged = cases.filter(([n]) => !["ext-bare", "ssh-cmd", "wt-ssh-cmd", "wt-credential"].includes(n)).every(([n]) => { const o = out[n] as any; return !!o.risk && o.reach === "unsafe" && o.tip === "unsafe" && /did not ask origin: this folder's own git settings/.test(o.text); });
  const bare = out["ext-bare"] as any;
  check("git in a project folder: a command its own settings name for a fetch (an ext:: remote it allows itself, ext:: through insteadOf, an ssh command, a credential helper) never runs, and a proxy, TLS, header, bundle or insteadOf key of the folder gets no connection and no token — also set in its config.worktree, in a file its config includes (10 files deep), or under a subsection holding `=` — the check says the server was not asked; a transfer-only http key is fine; a program key `-c` cannot name, a deeper include chain, or config files git cannot locate (an older git is asked the older way) make git refuse and count as risky — git itself stops on a deeper chain (R10-11)",
    !existsSync(mark) && conns === 0 && flagged && !!bare.risk && bare.reach === "unsafe" && out.benign === null && (out.eq as any).refused && heard.length > 0 && !heard.some((h) => h.includes(TOKEN) || /^basic /i.test(h))
      && !!(out.chain as any).r10 && (out.chain as any).fs10 && /more than 10 files deep|could not locate/.test((out.chain as any).r11 ?? "") && (out.chain as any).refuse11
      && !!(out.oldgit as any).risk && (out.oldgit as any).fs && (out.oldgit as any).sync && /could not locate/.test((out.oldgit as any).noneRisk ?? "") && (out.oldgit as any).noneRefuse && (out.oldgit as any).plain === false,
    JSON.stringify({ chain: out.chain, oldgit: out.oldgit, eq: out.eq, ran: existsSync(mark) ? readFileSync(mark, "utf8") : "", conns, heard, out }));
  const { maskUrls } = await import("./redact"), mu = maskUrls("fatal: https://u:p@ss@host.example/x.git?a=b@c and ssh://git@h/x");
  check("git's words in a log: an address's user name and password are masked whole, also a password holding `@` (R10-11)", mu === "fatal: https://…@host.example/x.git?a=b@c and ssh://…@h/x", mu);
}
