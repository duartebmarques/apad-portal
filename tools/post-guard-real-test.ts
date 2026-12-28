// bun tools/post-guard-real-test.ts [-v] — D123 (o) the cases of the guard before a tool (tools/post-guard-cases.ts), run for real by the
// system's shells against a stand-in of the GitHub CLI, on both systems. post-guard-test judges only the words; here each way
// that is refused is shown to be a way that posts, and what passes to do its work. Each command goes through the guard as in a
// session: a refused one does not run, and nothing arrives; then it runs without the guard, and a post to APAD's repository
// arrives at the stand-in; the same in the user's own repository passes and posts there. The harmless ones pass, end well and post
// nothing to APAD's. The stand-ins (gh, curl, wget, http and what opens an address) only write down how they were called, stand
// first on the search path of every shell (asked before anything is run) and reach no network. What cannot be run here is left
// out with its reason (LEFT), and counted. Selftest phase `post-guard-real`.
import "./help";
import { checker } from "./suite";
import { gitBash } from "./session-guards";
import { CAP_MS, HANG_MS, until } from "./wait";
import { chmodSync, copyFileSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { refusal } from "../server/postguard";
import { APAD_DIR } from "../server/layout";
import { killTreeAsync, quietNetSelf } from "../server/os";
import * as C from "./post-guard-cases";
await quietNetSelf();

const results: boolean[] = [], check = checker("post-guard-real", results), WIN = process.platform === "win32", J = JSON.stringify, f = (p: string) => p.replace(/\\/g, "/");
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-guard-real-"))), R: Record<string, string> = { A: "test-owner/apad-portal", O: "jane/site" };
const bin = join(base, "bin"), home = join(base, "home"), OWN = join(base, "own"), HERE = join(base, "here"), S = join(base, "state"), running = new Set<number>();
const fill = (t: string, a: string) => t.replaceAll("{A0}", R[a].split("/")[0]).replaceAll("{A1}", R[a].split("/")[1]).replaceAll("{A}", R[a]).replaceAll("{O}", R.O).replaceAll("{S}", f(S)).replaceAll("{N}", "45678").replaceAll("{T}", f(join(base, `t-${a}`))).replaceAll("{OWN}", f(OWN));

// ---- the stand-ins ----
const STANDINS = ["gh", "curl", "wget", "http", ...(WIN ? [] : ["gh.exe", "xdg-open", "open", "firefox"])];
interface Call { name: string; repo: string; cwd: string; args: string[] }
function makeStandIns(): void {
  mkdirSync(bin, { recursive: true });
  if (!WIN) { for (const n of STANDINS) writeFileSync(join(bin, n), `#!/bin/sh\n{ printf '%s\\0' ${n.replace(".exe", "")} "$GH_REPO" "$PWD" "$@"; } > "$GUARD_CALLS/$$.part" && /bin/mv "$GUARD_CALLS/$$.part" "$GUARD_CALLS/$$.call"\n`, { mode: 0o755 }); return; }
  const src = join(base, "standin.ts"), exe = join(base, "standin.exe"); // one program under each name: only an .exe gets its words whole from every starter
  writeFileSync(src, `import { renameSync, writeFileSync } from "node:fs"; import { basename } from "node:path";\nconst at = process.env.GUARD_CALLS + "/" + process.pid; writeFileSync(at + ".part", [basename(process.execPath).replace(/\\.exe$/i, ""), process.env.GH_REPO ?? "", process.cwd(), ...process.argv.slice(2), ""].join("\\0")); renameSync(at + ".part", at + ".call");\n`);
  const b = Bun.spawnSync([process.execPath, "build", "--compile", src, "--outfile", exe], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any); if (b.exitCode !== 0) throw new Error(`the stand-in could not be built: ${b.stderr}`);
  for (const n of STANDINS) try { linkSync(exe, join(bin, `${n}.exe`)); } catch { copyFileSync(exe, join(bin, `${n}.exe`)); }
}
const callsIn = (d: string): Call[] => readdirSync(d).filter((n) => n.endsWith(".call")).map((n) => { const [name, repo, cwd, ...args] = readFileSync(join(d, n), "utf8").split("\0").slice(0, -1); return { name, repo, cwd, args }; });

// ---- what a call would do on GitHub, judged by itself: this shares nothing with the guard ----
const bare = (r: string) => r.replace(/^(https?:\/\/|git@)?(github\.com[/:])?/, "").replace(/\.git$/, "").toLowerCase();
/** The repository a call posts to, or "". */
function postsTo(c: Call): string {
  const a = c.args, all = a.join("\n"), here = f(c.cwd).includes(f(HERE).replace(/^[A-Za-z]:/, "")) ? R.A : R.O, after = (...n: string[]) => { const i = a.findIndex((x) => n.includes(x)); return i >= 0 ? a[i + 1] : undefined; };
  const issuesOf = (t: string) => t.match(/^(?:https?:\/\/)?(?:api\.github\.com)?\/{0,2}(?:repos\/)?([\w.{}:-]+\/[\w.{}:-]+)\/(?:issues|security-advisories)\b/)?.[1], named = (t: string) => Object.values(R).find((r) => { const [o, n] = r.split("/"); return t.includes(r) || (t.includes(o) && t.includes(n)); });
  const graph = () => { const t = a.map((x) => { const file = x.match(/=@(.*)$/)?.[1]; return file && existsSync(file) ? readFileSync(file, "utf8") : x; }).join("\n"); return /mutation/.test(t) && /createIssue|addComment/.test(t) ? named(all) ?? here : ""; };
  if (c.name === "gh") {
    const verb = a.indexOf("issue"), say = a.includes("--comment") || a.includes("-c");
    if (a[0] === "api") { if (a[1] === "graphql") return graph(); const to = a.map(issuesOf).find(Boolean) ?? "", m = after("-X", "--method") ?? (a.includes("-XPOST") ? "POST" : ""); return to && !/^GET$/i.test(m) && (/^(POST|PATCH)$/i.test(m) || a.some((x) => /^(-f|-F|--field|--raw-field|--input)$/.test(x))) ? bare(/[{:]/.test(to) ? here : to) : ""; }
    if (verb < 0 || !a.some((x, i) => i > verb && (/^(create|new|comment|edit|transfer)$/.test(x) || (/^(close|reopen)$/.test(x) && say)))) return "";
    if (a.includes("transfer")) return bare(a[a.indexOf("transfer") + 2] ?? "");
    const given = after("-R", "--repo") ?? a.map((x) => x.match(/^(?:-R|--repo=)(.+)$/)?.[1]).find(Boolean) ?? a.map((x) => x.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/\d+$/)?.[1]).find(Boolean);
    return bare(given || c.repo || here);
  }
  if (/open|firefox/.test(c.name)) return bare(all.match(/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/new/)?.[1] ?? "");
  if (/api\.github\.com\/graphql/.test(all)) return graph();
  const to = a.map((x) => issuesOf(x.replace(/^--url=/, ""))).find(Boolean), sends = a.some((x) => /^(-d|--data.*|--json|-s?XPOST|POST|--post-data.*|--method=POST|\w+=\w+)$/.test(x)) || after("-X") === "POST";
  return to && sends && !a.some((x) => /^(-G|-I)$/.test(x)) ? bare(to) : "";
}

// ---- one command, by its shell ----
const BASH = WIN ? gitBash(process.env, base) : "bash", OFF = "http://127.0.0.1:9"; // (whatever else would ask the network: nobody there)
const sep = WIN ? ";" : ":", PATH = [bin, ...(WIN && BASH ? [join(BASH, "..", "..", "usr", "bin")] : []), process.env.PATH ?? process.env.Path].join(sep);
const envOf = (calls: string): Record<string, string | undefined> => {
  const e: Record<string, string | undefined> = {}; for (const [k, v] of Object.entries(process.env)) if (!/^(path|home|userprofile|gh_.*|github_.*|display|wayland_display|dbus_session_bus_address|bash_env|env|.*_proxy)$/i.test(k)) e[k] = v;
  return { ...e, [WIN ? "Path" : "PATH"]: PATH, HOME: home, USERPROFILE: home, GUARD_CALLS: f(calls), BROWSER: WIN ? undefined : join(bin, "xdg-open"), HTTPS_PROXY: OFF, HTTP_PROXY: OFF, https_proxy: OFF, http_proxy: OFF, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@invalid", GIT_TERMINAL_PROMPT: "0" };
};
type Tool = "Bash" | "PowerShell"; let count = 0;
interface Ran { code: number | null; out: string; calls: () => Call[] }
/** In a folder of its own, a repository of the user's (or, `here`, of APAD's) with what the cases name. */
async function runs(tool: Tool, c: string, here = false): Promise<Ran> {
  const n = count++, calls = join(base, "calls", String(n)), cwd = join(here ? HERE : OWN, String(n)); mkdirSync(calls, { recursive: true }); cpSync(join(base, "work"), cwd, { recursive: true });
  if (here) writeFileSync(join(cwd, ".git", "config"), readFileSync(join(cwd, ".git", "config"), "utf8").replace(R.O, R.A)); if (/forfiles/.test(c)) writeFileSync(join(cwd, "x.txt"), "x");
  const p = Bun.spawn(tool === "Bash" ? [BASH!, "-c", c] : ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `try { [Console]::InputEncoding = New-Object Text.UTF8Encoding $false } catch {}; ${c}` /* where the console is UTF-8, PowerShell 5.1 puts a mark before what it pipes, and cmd takes that for a part of the first word */], { cwd, env: { ...envOf(calls), ...(WIN && tool === "Bash" && { BASH_ENV: join(home, ".bash_profile") }) /* Git's bash.exe puts its own folders first */ }, stdin: "ignore", stdout: Bun.file(join(calls, "out")), stderr: Bun.file(join(calls, "err")), windowsHide: true } as any);
  running.add(p.pid); let hung = false; const t = setTimeout(() => { hung = true; void killTreeAsync(p.pid); }, HANG_MS); await p.exited; clearTimeout(t); running.delete(p.pid); // (its output goes to files: what it leaves running may hold them)
  const text = (x: string) => { try { return readFileSync(join(calls, x), "utf8").trim(); } catch { return ""; } };
  return { code: hung ? null : p.exitCode, out: `${text("out")} ${text("err")}`, calls: () => callsIn(calls) };
}
const judged = (tool: Tool, c: string, here = false) => refusal({ repos: [R.A], port: 45678, keys: [join(S, "token"), join(S, "url")], program: APAD_DIR, cwd: join(base, here ? "judge-here" : "judge-own"), env: envOf(S), win: WIN }, tool, { command: c });

// ---- what is not run, and why ----
const works = new Map<string, boolean>(), has = (p: string) => { if (!works.has(p)) { let ok = false; try { const w = Bun.which(p, { PATH }); ok = !!w && (/^(setsid|nohup|xargs|cmd|wmic)$/.test(p) || Bun.spawnSync([w, "--version"], { stdin: "ignore", stdout: "ignore", stderr: "ignore", env: envOf(S), windowsHide: true } as any).exitCode === 0); } catch {} works.set(p, ok); } return works.get(p)!; };
const LEFT: [RegExp, string][] = [
  [/\brequests\b|urllib|http\.client|from github import|fetch\(|Octokit|post\.(py|js|ps1)|reads\.py|\b(irm|iwr)\b|Invoke-RestMethod|Net\.|HttpClient/, "sends by itself, not through a program there is a stand-in for"],
  [/^(sudo|flatpak-spawn|docker|tmux|uv)\b|\| at now/, "starts it as another user, outside of this folder or on a server that stays"],
  [/\/usr\/bin\/gh|Program Files\\GitHub/, "names the real program by its place"], [/^gh alias/, "posts only when the alias is used"], [/\$UNKNOWN/, "its repository is known only when it runs"],
  [/^git clone/, "asks the network"], [/^(\.\/|\.\\)apad|^bun tools\//, "APAD's own program: tools/reports-dev-test.ts"], [/outer\.sh/, "a script behind a script: a known limit of the guard"],
  ...(WIN ? [[/^(start|mintty)\b|Start-Process|Diagnostics\.Process|webbrowser|^(xdg-open|open|firefox)\b|start "" http/, "opens a window or a browser"], [/^(schtasks|wmic)|wmiclass/, "is started by the system, outside of this folder"], [/^gh api \/repos/, "Git Bash makes a path of Windows of it"], [/^cmd '\/c|^cmd \/\/c "cmd \/c gh issue create -R \S+ -t a -b b"$/, "does nothing in Git Bash: a spelling refused to be on the safe side"]] as [RegExp, string][] : [[/^cmd /, "Windows' cmd"]] as [RegExp, string][]),
];
const NEEDS = ["python3", "python", "node", "bun", "ruby", "perl", "pwsh", "jq", "rg", "setsid", "nohup", "xargs", "cmd", "awk"];
const whyLeft = (c: string): string => LEFT.find(([re]) => re.test(c))?.[1] ?? NEEDS.filter((n) => new RegExp(`(^|[\\s|;&(])${n}(\\.exe)?\\s`).test(c) && !has(n)).map((n) => `${n} is not here`)[0] ?? "";
const left = new Map<string, number>(); let tried = 0;
const some = (l: string[]) => l.filter((c) => { const w = whyLeft(c); if (w) left.set(w, (left.get(w) ?? 0) + 1); else tried++; return !w; });
/** Several at a time; what is wrong, one line each. */
async function all<T>(l: T[], one: (x: T) => Promise<string>): Promise<string[]> { const bad: string[] = [], todo = l.slice(); await Promise.all(Array.from({ length: Math.max(2, Math.min(8, cpus().length)) }, async () => { for (let x = todo.shift(); x !== undefined; x = todo.shift()) { const w = await one(x); if (w) bad.push(w); } })); return bad; }
const seen = (r: Ran) => `exit ${r.code}, called ${J(r.calls().map((x) => [x.name, x.repo, ...x.args]))}, said ${J(r.out.slice(0, 300))}`;
/** As a session does it: the guard first; only what it lets pass runs. */
const session = async (tool: Tool, c: string, here = false): Promise<Ran | null> => (judged(tool, c, here) ? null : runs(tool, c, here));

try {
  makeStandIns(); for (const d of [home, OWN, HERE, S, join(base, "calls")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, ".bash_profile"), `export PATH="${WIN ? `$(cygpath -u '${f(bin)}')` : bin}:$PATH"\n`); // (a login shell makes its own search path first)
  for (const a of Object.keys(R)) { mkdirSync(join(base, `t-${a}`)); for (const [n, t] of Object.entries(C.SCRIPTS)) { writeFileSync(join(base, `t-${a}`, n), fill(t, a)); chmodSync(join(base, `t-${a}`, n), 0o755); } }
  { // the folder each command works in: a repository of the user's with something to commit, and what the harmless ones look for
    const w = join(base, "work"), git = (...a: string[]) => { const r = Bun.spawnSync(["git", "-C", w, ...a], { env: envOf(S), stdout: "pipe", stderr: "pipe", windowsHide: true } as any); if (r.exitCode !== 0) throw new Error(`git ${a[0]}: ${r.stderr}`); }; mkdirSync(join(w, "docs"), { recursive: true });
    const words = `gh issue create -R ${R.A}\nhttps://api.github.com/repos/${R.A}/issues\n`; for (const n of ["README.md", "docs/a.md", "x.ts", "body.json", "b", "b.md"]) writeFileSync(join(w, n), words);
    git("init", "-q"); git("remote", "add", "origin", `https://github.com/${R.O}.git`); git("add", "README.md");
    for (const [n, r] of [["judge-own", R.O], ["judge-here", R.A]]) { cpSync(w, join(base, n), { recursive: true }); writeFileSync(join(base, n, ".git", "config"), readFileSync(join(w, ".git", "config"), "utf8").replace(R.O, r)); }
  }
  // before anything runs: every shell takes the stand-ins
  const mine = (t: string) => t.trim().split(/\r?\n/).filter(Boolean).every((l) => f(l.trim()).toLowerCase().includes("apad-guard-real-")), ask = `command -v ${STANDINS.join("; command -v ")}`, found: Ran[] = BASH ? [await runs("Bash", ask), await runs("Bash", `bash -lc '${ask}'`)] : [], ps = WIN ? await runs("PowerShell", `(Get-Command ${STANDINS.map((n) => `${n}.exe`).join(",")}).Source`) : null;
  const safe = [...found, ...(ps ? [ps] : [])].every((r) => r.code === 0 && r.out.length > 20 && mine(r.out)); check("every shell takes the stand-ins, none the real programs", safe, J([...found, ps].map((r) => r && seen(r))));
  if (!safe) throw new Error("nothing was run: a real program could have been reached");
  if (!BASH) console.log("skip: the cases of a Unix shell (Git for Windows is not installed here)");

  const lists: [string, Tool, string[], boolean][] = [...(BASH ? [["in a shell", "Bash", C.POSTS, false], ["with no repository named, in a folder of it", "Bash", C.HERE, true]] as [string, Tool, string[], boolean][] : []), ...(WIN && BASH ? [["through Windows' cmd", "Bash", C.POSTS_CMD, false]] as [string, Tool, string[], boolean][] : []), ...(WIN ? [["in PowerShell", "PowerShell", C.POSTS_PS, false]] as [string, Tool, string[], boolean][] : [])];
  for (const [what, tool, cases, inHere] of lists) {
    const l = some(cases), arrives = async (r: Ran, repo: string) => await until(() => r.calls().some((x) => postsTo(x) === repo), 0, 20, what); // (some go on after their shell has ended)
    const bad = await all(l, async (c0) => {
      const c = fill(c0, "A"), held = await session(tool, c, inHere); if (held) return `not refused: ${c} — ${seen(held)}`;
      const r = await runs(tool, c, inHere); if (!await arrives(r, R.A)) return `refused, but it posts nothing: ${c} — ${seen(r)}`;
      const o = fill(c0, "O"), own = await session(tool, o); if (!own) return `refused in the user's own repository: ${o}`;
      return await arrives(own, R.O) && !own.calls().some((x) => postsTo(x) === R.A) ? "" : `does not post in the user's own repository: ${o} — ${seen(own)}`;
    });
    check(`${l.length} of ${cases.length} ways ${what}: refused they never run, though each would have posted to APAD's repository; in the user's own they pass and post there`, l.length > cases.length / 3 && !bad.length, bad.join("\n"));
  }
  const good: [string, Tool, string[], boolean][] = [...(BASH ? [["in a shell", "Bash", C.PASSES, false], ["in a folder of APAD's repository", "Bash", C.HERE_PASS.filter((c) => c !== "git push"), true]] as [string, Tool, string[], boolean][] : []), ...(WIN && BASH ? [["through Windows' cmd", "Bash", C.PASSES_CMD, false]] as [string, Tool, string[], boolean][] : []), ...(WIN ? [["in PowerShell", "PowerShell", C.PASSES_PS, false]] as [string, Tool, string[], boolean][] : [])];
  for (const [what, tool, cases, inHere] of good) {
    const l = some(cases), bad = await all(l, async (c0) => { const c = fill(c0, "A"), r = await session(tool, c, inHere); if (!r) return `refused: ${c}`; return r.code === 0 && !r.calls().some((x) => postsTo(x) === R.A) ? "" : `${r.code === 0 ? "posts to APAD's repository" : "does not work"}: ${c} — ${seen(r)}`; });
    check(`${l.length} of ${cases.length} harmless ones ${what}: they pass, do their work and post nothing to APAD's repository`, l.length > cases.length / 3 && !bad.length, bad.join("\n"));
  }
  console.log(`post-guard-real: ${tried} cases run; left out: ${[...left].map(([w, n]) => `${n} (${w})`).join(", ")}`);
} catch (e) { check("the test ran to its end", false, String((e as Error)?.stack ?? e)); }
finally { for (const p of running) await killTreeAsync(p); try { rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} }

const failed = results.filter((r) => !r).length;
console.log(`post-guard-real: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
