// bun tools/ci-local.ts [--workflow pr.yml] [--job NAME] [--src DIR] [--workspace DIR] [--bun FILE] [--pressure N]
//                       [--keep] [-v]
// A hosted run of a workflow, here, before the push (SPEC D103): hosted CI confirms what this already proved.
// It reads the job's steps from the workflow file itself (so the two cannot drift) and runs them in order on a fresh
// checkout made as actions/checkout makes it for a push: a clone of the commit (HEAD of --src, default this checkout;
// fetch-depth as the step says), on its branch, `origin` = the GitHub address, no submodule content, no notes folder,
// in --workspace (default <temp>/a/APAD/APAD). The environment is a runner's: a new empty home (no Claude Code state, no
// git identity, no global git settings but those the steps make), CI=true, GITHUB_ACTIONS=true, GITHUB_SHA,
// GITHUB_WORKSPACE, GITHUB_PATH/GITHUB_ENV files honoured between steps, the system's program folders only on the
// search path (no Claude Code, no Bun but the one the steps install), Windows: PowerShell 7 for `shell: pwsh`.
// `${{ … }}` expressions: env.X, github.sha, github.ref_name, and github.event.before / pull_request.base.sha = the
// branch's commit on origin as this checkout last fetched it (what the push will be compared with).
// --bun FILE: a Bun step is not run; FILE is put on the search path instead (offline). --pressure N: N busy
// processes run beside the steps (a runner has few cores). --job: default the job whose runner is this system.
// One line per step, then `ci-local: PASS|FAIL — …`; exit 1 on a failed step. The workspace is removed unless --keep.
import "./help";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const WIN = process.platform === "win32";
const APAD_DIR = resolve(import.meta.dir, "..");
const a = process.argv.slice(2), opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const SRC = resolve(opt("--src") ?? APAD_DIR), WFNAME = opt("--workflow") ?? "pr.yml", verbose = a.includes("-v");
const die = (m: string): never => { console.log(`ci-local: FAIL — ${m}`); process.exit(1); };

// ---- a small YAML reader for workflow files: maps, lists, inline lists, `|` blocks, quoted scalars ----
type Y = any;
function parseYaml(text: string): Y {
  const lines = text.split(/\r?\n/).map((raw) => ({ raw, ind: raw.match(/^ */)![0].length, t: raw.replace(/(^|\s)#(?![^"']*["']\s*$).*$/, "").trimEnd() }));
  let i = 0;
  const scalar = (v: string): Y => {
    v = v.trim();
    if (/^".*"$/.test(v)) return JSON.parse(v);
    if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
    if (/^\[.*\]$/.test(v)) return v.slice(1, -1).split(",").map((x) => scalar(x)).filter((x) => x !== "");
    return v;
  };
  const skip = () => { while (i < lines.length && !lines[i].t.trim()) i++; };
  function block(ind: number): string { // the lines of a `|` block, indentation removed
    const out: string[] = []; let base = -1;
    while (i < lines.length && (!lines[i].raw.trim() || lines[i].ind > ind)) { const l = lines[i].raw; if (l.trim() && base < 0) base = lines[i].ind; out.push(l.trim() ? l.slice(base) : ""); i++; }
    while (out.length && out[out.length - 1] === "") out.pop();
    return out.join("\n") + "\n";
  }
  function node(ind: number): Y {
    skip(); if (i >= lines.length) return null;
    if (lines[i].t.trimStart().startsWith("- ") || lines[i].t.trim() === "-") return list(lines[i].ind);
    return map(lines[i].ind);
  }
  function entry(obj: Record<string, Y>, text: string, ind: number) {
    const m = text.match(/^([^:]+?):(?:\s+(.*))?$/); if (!m) throw new Error(`line ${i}: cannot read "${text}"`);
    const k = m[1].trim().replace(/^["']|["']$/g, ""), v = (m[2] ?? "").trim();
    if (v === "|" || v === "|-" || v === ">") obj[k] = block(ind);
    else if (v) obj[k] = scalar(v);
    else { skip(); obj[k] = i < lines.length && lines[i].ind > ind ? node(lines[i].ind) : null; }
  }
  function map(ind: number): Y {
    const o: Record<string, Y> = {};
    while (true) { skip(); if (i >= lines.length || lines[i].ind !== ind || lines[i].t.trimStart().startsWith("- ")) break; const t = lines[i].t.trim(); i++; entry(o, t, ind); }
    return o;
  }
  function list(ind: number): Y {
    const out: Y[] = [];
    while (true) {
      skip(); if (i >= lines.length || lines[i].ind !== ind || !lines[i].t.trimStart().startsWith("-")) break;
      const rest = lines[i].t.trim().replace(/^-\s*/, ""), inner = ind + 2; i++;
      if (!rest) { out.push(node(inner)); continue; }
      if (!/^[^"'\[]*?:(\s|$)/.test(rest)) { out.push(scalar(rest)); continue; }
      const o: Record<string, Y> = {}; entry(o, rest, inner);
      while (true) { skip(); if (i >= lines.length || lines[i].ind !== inner || lines[i].t.trimStart().startsWith("- ")) break; const t = lines[i].t.trim(); i++; entry(o, t, inner); }
      out.push(o);
    }
    return out;
  }
  return node(0);
}

// ---- the workflow and its job ----
const wfFile = join(SRC, ".github", "workflows", WFNAME);
if (!existsSync(wfFile)) die(`no workflow ${wfFile}`);
const wf = parseYaml(readFileSync(wfFile, "utf8"));
const jobs = wf?.jobs ?? {};
const jobName = opt("--job") ?? Object.keys(jobs).find((k) => String(jobs[k]["runs-on"]).startsWith(WIN ? "windows" : "ubuntu"));
if (!jobName || !jobs[jobName]) die(`no job for this system in ${WFNAME}`);
const job = jobs[jobName], steps: Y[] = job.steps ?? [];

// ---- the commit and where it goes ----
const git = (cwd: string, env: Record<string, string> | undefined, ...x: string[]) => { const r = Bun.spawnSync(["git", "-C", cwd, ...x], { env, stdout: "pipe", stderr: "pipe" }); return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() }; };
const sha = git(SRC, undefined, "rev-parse", "HEAD").out, branch = git(SRC, undefined, "rev-parse", "--abbrev-ref", "HEAD").out;
if (!/^[0-9a-f]{40}$/.test(sha)) die(`${SRC} is not a git checkout`);
if (git(SRC, undefined, "status", "--porcelain", "--untracked-files=no").out) console.log("ci-local: note — the checkout has uncommitted changes; the run uses its HEAD commit only");
const originUrl = git(SRC, undefined, "remote", "get-url", "origin").out;
const gh = originUrl.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/);
const before = git(SRC, undefined, "rev-parse", "-q", "--verify", `refs/remotes/origin/${branch}`).out || "0".repeat(40);
const root = mkdtempSync(join(tmpdir(), "ci-local-"));
const ws = resolve(opt("--workspace") ?? join(root, "a", gh?.[2] ?? "repo", gh?.[2] ?? "repo"));
if (existsSync(ws)) die(`the workspace ${ws} exists already`);
const home = join(root, "home"), runnerTemp = join(root, "runner-temp"); mkdirSync(home, { recursive: true }); mkdirSync(runnerTemp, { recursive: true });
const ghPath = join(root, "github_path"), ghEnv = join(root, "github_env"); writeFileSync(ghPath, ""); writeFileSync(ghEnv, "");
const gitGlobal = join(home, ".gitconfig"); writeFileSync(gitGlobal, "");

// ---- the runner's environment ----
const sysPath = WIN ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32"), process.env.SystemRoot ?? "C:\\Windows", join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0"), join(process.env.ProgramFiles ?? "C:\\Program Files", "PowerShell", "7"), join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "cmd"), join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin"), join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "usr", "bin")]
  : ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"];
const keep = WIN ? ["SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData", "CommonProgramFiles", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS", "COMPUTERNAME", "USERNAME", "USERDOMAIN"] : ["LANG", "TERM", "USER", "LOGNAME", "TZ"];
const env: Record<string, string> = {};
for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k]!;
if (process.env.APAD_QUIET_NET) env.APAD_QUIET_NET = process.env.APAD_QUIET_NET; // D109: the network this run is in, not a setting of this computer
Object.assign(env, {
  HOME: home, CI: "true", GITHUB_ACTIONS: "true", GITHUB_SHA: sha, GITHUB_REF: `refs/heads/${branch}`, GITHUB_REF_NAME: branch, GITHUB_EVENT_NAME: "push",
  GITHUB_WORKSPACE: ws, GITHUB_PATH: ghPath, GITHUB_ENV: ghEnv, GITHUB_REPOSITORY: gh ? `${gh[1]}/${gh[2]}` : "", RUNNER_TEMP: runnerTemp, RUNNER_OS: WIN ? "Windows" : "Linux",
  GIT_CONFIG_GLOBAL: gitGlobal, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0",
});
if (WIN) Object.assign(env, { USERPROFILE: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2), APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local"), TEMP: process.env.TEMP ?? runnerTemp, TMP: process.env.TMP ?? runnerTemp }); // the user's own temp folder, as on a runner (a short path)
else Object.assign(env, { XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"), XDG_STATE_HOME: join(home, ".local", "state"), XDG_CACHE_HOME: join(home, ".cache"), TMPDIR: runnerTemp });
if (WIN) for (const d of [env.APPDATA, env.LOCALAPPDATA]) mkdirSync(d, { recursive: true });
for (const [k, v] of Object.entries(wf.env ?? {})) env[k] = String(v);
for (const [k, v] of Object.entries(job.env ?? {})) env[k] = String(v);
const PATHK = WIN ? "Path" : "PATH";
let extraPath: string[] = [];
const bunGiven = opt("--bun");
if (bunGiven) { const d = join(root, "bun-bin"); mkdirSync(d); copyFileSync(resolve(bunGiven), join(d, WIN ? "bun.exe" : "bun")); if (!WIN) chmodSync(join(d, "bun"), 0o755); extraPath.push(d); }
// one level at a time: a recursive mkdir fails at the root of a substituted drive on Windows (EPERM on "\\")
function mkdirAll(d: string) { if (existsSync(d)) return; const up = dirname(d); if (up !== d) mkdirAll(up); try { mkdirSync(d); } catch (e) { if (!existsSync(d)) throw e; } }
const pathNow = () => [...extraPath, ...sysPath.filter((d) => existsSync(d))].join(delimiter);

const expr = (s: string, stepEnv: Record<string, string>) => s.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_m, e: string) => {
  for (const alt of e.split("||").map((x) => x.trim())) {
    let v = "";
    if (alt === "github.event.before" || alt === "github.event.pull_request.base.sha") v = alt.endsWith("before") ? before : "";
    else if (alt === "github.sha") v = sha;
    else if (alt === "github.ref_name") v = branch;
    else if (alt === "runner.temp") v = runnerTemp;
    else if (alt.startsWith("env.")) v = stepEnv[alt.slice(4)] ?? env[alt.slice(4)] ?? "";
    else if (alt.startsWith("matrix.")) v = String(job.strategy?.matrix?.[alt.slice(7)]?.[0] ?? "");
    else die(`the expression \${{ ${e} }} is not known to ci-local`);
    if (v) return v;
  }
  return "";
});

// ---- busy processes beside the steps ----
const pressure = Number(opt("--pressure") ?? 0), burners: { kill(): void }[] = [];
for (let n = 0; n < pressure; n++) burners.push(Bun.spawn([process.execPath, "-e", "let x = 0; for (;;) x = (x * 31 + 7) % 1000003;"], { stdout: "ignore", stderr: "ignore" }));

// ---- the steps ----
const results: { name: string; ok: boolean; s: number; note?: string }[] = [];
let failed = false;
const t0 = performance.now();
for (const [n, st] of steps.entries()) {
  const name = st.name ?? (st.uses ? String(st.uses) : String(st.run ?? "").split("\n")[0]).slice(0, 70);
  const ts = performance.now();
  if (failed) { results.push({ name, ok: false, s: 0, note: "not run (an earlier step failed)" }); continue; }
  const stepEnv: Record<string, string> = { ...env };
  for (const line of readFileSync(ghEnv, "utf8").split(/\r?\n/)) { const m = line.match(/^([^=]+)=(.*)$/); if (m) env[m[1]] = stepEnv[m[1]] = m[2]; }
  for (const [k, v] of Object.entries(st.env ?? {})) stepEnv[k] = expr(String(v), stepEnv);
  stepEnv[PATHK] = pathNow(); if (WIN) delete stepEnv.PATH;
  let ok = true, note = "";
  if (st.uses) {
    const u = String(st.uses);
    if (u.startsWith("actions/checkout@")) {
      const depth = Number(st.with?.["fetch-depth"] ?? 1);
      mkdirAll(dirname(ws));
      const c = Bun.spawnSync(["git", "clone", "-q", "--no-checkout", ...(depth > 0 ? ["--depth", String(depth)] : []), "--no-local", `file://${SRC.replace(/\\/g, "/")}`, ws], { env: stepEnv, stdout: "pipe", stderr: "pipe" });
      ok = c.exitCode === 0;
      if (ok) {
        if (gh) git(ws, stepEnv, "remote", "set-url", "origin", `https://github.com/${gh[1]}/${gh[2]}`);
        ok = git(ws, stepEnv, "checkout", "-q", "--force", "-B", branch, sha).code === 0;
      }
      note = ok ? `${sha.slice(0, 7)} on ${branch}, ${depth > 0 ? `depth ${depth}` : "full history"}, no submodule content` : c.stderr.toString().trim().slice(0, 300);
    } else { note = `${u}: not run here (only actions/checkout is)`; }
  } else if (st.run) {
    const isBun = /bun\.sh\/install/.test(String(st.run));
    if (isBun && bunGiven) note = "not run: --bun given";
    else {
      const script = expr(String(st.run), stepEnv), shell = String(st.shell ?? (WIN ? "pwsh" : "bash"));
      const f = join(root, `step-${n}${shell === "pwsh" || shell === "powershell" ? ".ps1" : shell === "cmd" ? ".cmd" : ".sh"}`);
      writeFileSync(f, shell === "pwsh" || shell === "powershell" ? `$ErrorActionPreference = 'stop'\n${script}\nif ((Test-Path -LiteralPath variable:/LASTEXITCODE)) { exit $LASTEXITCODE }\n` : script);
      const argv = shell === "pwsh" ? ["pwsh", "-NoProfile", "-NonInteractive", "-Command", `. '${f}'`]
        : shell === "powershell" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", `. '${f}'`]
        : shell === "cmd" ? ["cmd.exe", "/D", "/E:ON", "/V:OFF", "/S", "/C", `CALL "${f}"`]
        : ["bash", "--noprofile", "--norc", "-eo", "pipefail", f];
      if (shell === "pwsh" && !Bun.which("pwsh", { PATH: stepEnv[PATHK] } as any)) { ok = false; note = "PowerShell 7 (pwsh) is not installed here, as it is on the runner"; }
      else {
        const p = Bun.spawn(argv, { cwd: existsSync(ws) ? ws : root, env: stepEnv, stdout: "pipe", stderr: "pipe" });
        const lim = Number(job["timeout-minutes"] ?? 30) * 60000, timer = setTimeout(() => p.kill(), lim);
        const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); clearTimeout(timer);
        ok = p.exitCode === 0;
        const outText = (o + e).trim();
        writeFileSync(join(root, `step-${n}.log`), outText + "\n");
        if (verbose) console.log(outText.split("\n").map((l) => `  | ${l}`).join("\n"));
        else if (!ok) { const fl = outText.split("\n").filter((l) => /^FAIL\b|: FAIL\b/.test(l)); console.log((fl.length ? fl : outText.split("\n").slice(-40)).map((l) => `ci-local:   | ${l.trimEnd().slice(0, 1500)}`).join("\n")); }
        note = outText.split("\n").filter(Boolean).pop()?.slice(0, 200) ?? "";
      }
    }
  }
  for (const l of readFileSync(ghPath, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).map((x) => x.replace(/^\uFEFF/, "").trim()).filter(Boolean)) if (!extraPath.includes(l)) extraPath.unshift(l);
  writeFileSync(ghPath, "");
  const s = (performance.now() - ts) / 1000;
  results.push({ name, ok, s, note }); console.log(`ci-local: step ${n + 1} ${ok ? "PASS" : "FAIL"} ${name} (${s.toFixed(0)} s)${note ? ` — ${note}` : ""}`);
  if (!ok) failed = true;
}
for (const b of burners) b.kill();
if (!a.includes("--keep")) { try { rmSync(root, { recursive: true, force: true }); } catch {} if (opt("--workspace")) try { rmSync(ws, { recursive: true, force: true }); } catch {} }
else console.log(`ci-local: kept ${root}${opt("--workspace") ? ` and ${ws}` : ""}`);
const verdict = `${WFNAME} job ${jobName} at ${sha.slice(0, 7)} (${((performance.now() - t0) / 1000).toFixed(0)} s${pressure ? `, ${pressure} busy processes beside it` : ""})`;
console.log(failed ? `ci-local: FAIL — ${verdict}: ${results.filter((r) => !r.ok).map((r) => r.name).join(", ")}` : `ci-local: PASS — ${verdict}`);
process.exit(failed ? 1 : 0);
