// R12: APAD must work on machines with a missing, old or misconfigured Claude Code. This module probes the
// configured `claude` without spending model tokens (only --version, --help, `auth status`) and reports
// what works, what is reduced and what the portal can offer. OS-neutral: per-OS install locations.
import { optionWords, type Words } from "./options";
import { limit } from "./testswitch";
import { hasEnded, killAll, startable } from "./os";
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { Config } from "./config";
import { resolvePath } from "./config";
import { byApad, claudeTrouble, troubleFix, troubleText } from "./claudefiles";
import { flow, owns, program, type Flow } from "./recorder";

export type Cap = "settings" | "sessionId" | "resume" | "continue" | "appendSystemPromptFile" | "appendSystemPrompt" | "allowedTools" | "disallowedTools" | "setupToken" | "authStatus" | "settingSources" | "strictMcpConfig" | "remoteControl" | "agentsJson";
// QG-03: whole option names only (`(?![\w-])`): --append-system-prompt never counts as --append-system-prompt-file
const OPT = (n: string) => new RegExp(String.raw`(^|[\s,\[(])${n}(?![\w-])`, "m");
export const CAP_FLAGS: Record<Cap, RegExp> = {
  settings: OPT("--settings"), sessionId: OPT("--session-id"), resume: OPT("--resume"), continue: OPT("--continue"),
  appendSystemPromptFile: /(^|[\s,\[(])--append-system-prompt(-file(?![\w-])|\[-file\])/m, appendSystemPrompt: /(^|[\s,\[(])--append-system-prompt(?![\w-]|-file)(\[-file\])?/m, // the help may say "--append-system-prompt[-file]"
  allowedTools: OPT("--allowed-?[tT]ools"), disallowedTools: OPT("--disallowed-?[tT]ools"),
  setupToken: /^\s+setup-token(?![\w-])/m, authStatus: /^\s+auth(?![\w-])/m,
  settingSources: OPT("--setting-sources"), strictMcpConfig: OPT("--strict-mcp-config"),
  agentsJson: /^\s+agents(?![\w-])/m, // D97: `claude agents --json` (this computer's live sessions)
  remoteControl: OPT("--remote-control"), // D95; OPT's whole-name rule keeps --remote-control-session-name-prefix from counting
};
// what each missing capability costs the user (plain words)
export const CAP_EFFECT: Record<Cap, string> = {
  settings: "the usage numbers (APAD cannot read Claude Code's status updates)",
  sessionId: "choosing the conversation id up front (Resume after a restart works only once Claude Code has reported its conversation through its status updates; otherwise the project's page lists its past sessions under History)",
  resume: "Resume and \"pick a past conversation\"",
  continue: "\"Continue last\"",
  appendSystemPromptFile: "the Settings helper's instructions file (falls back to passing the text directly, if possible)",
  appendSystemPrompt: "the Settings helper and Playbook sync instructions",
  allowedTools: "pre-approved actions for the helpers (you will be asked more often)",
  disallowedTools: "the helper's protection from reading secrets in the config",
  setupToken: "creating a portable sign-in token",
  authStatus: "checking the sign-in without starting a session",
  settingSources: "the integration helper for projects from someone else (it must switch off the project's own Claude settings and hooks)",
  strictMcpConfig: "the integration helper for projects from someone else (it must switch off the project's own MCP servers)",
  remoteControl: "Remote Control at session start",
  agentsJson: "seeing Claude Code sessions on this computer that APAD did not start",
};

/** state "hangs": the program the configured command names is there and did not answer within the limit (a busy computer, or it is stuck) */
const NO_ANSWER = "Claude Code is slow to answer. It is installed; nothing to install";

export interface Probe {
  configured: string; path: string | null; candidates: string[];
  state: "ok" | "missing" | "not-runnable" | "hangs" | "error" | "rejects-flags";
  detail: string; version: string | null; caps: Record<Cap, boolean>; missingCaps: Cap[]; takes?: Map<string, Words>;
  signIn: { state: "machine" | "token" | "api_key" | "none" | "expired" | "unknown"; method?: string; expiresAt?: string | null; note?: string };
  /** D113: with a portable token, this computer's own login (null = not asked: no token, an API key, or no `auth status`) */
  machineSignIn?: { state: "machine" | "none" | "expired" | "unknown"; method?: string; expiresAt?: string | null } | null;
  onboardingPending: boolean; claudeJson: string;
  settingsIssue: string | null; /** the press that solves it (server/fixes.ts) */ settingsFix?: ReturnType<typeof troubleFix>; statusLineBlocked: string | null; configDirIssue: string | null;
  usable: boolean; reduced: string[]; at: number;
  /** QH-05: APAD options the configured command (a wrapper) rejects although its help lists them */
  rejected: string[];
}

/** Health's "features" row (QH-05): a wrapper that rejects options is not "too old" — say which options. */
export function featuresLine(pr: Probe, command: string[]): string {
  const eff = pr.reduced.map((x) => x.replace(/^not available with this Claude Code: /, "")).join("; ");
  return pr.rejected.length ? `the Claude command (\`${command.join(" ")}\`) does not accept APAD's options (${pr.rejected.join(", ")}) — not available: ${eff}`
    : `this Claude Code is too old for some APAD features — ${eff}`;
}

const HOME = () => process.env.HOME || process.env.USERPROFILE || homedir();
const WIN = process.platform === "win32";
/** Where Claude Code usually lives, per OS (native installer, npm global, Homebrew, Bun). */
export function knownLocations(home?: string): string[] {
  const h = home || HOME();
  if (WIN) {
    const ad = process.env.APPDATA || join(h, "AppData", "Roaming"), la = process.env.LOCALAPPDATA || join(h, "AppData", "Local");
    return [join(h, ".local", "bin", "claude.exe"), join(ad, "npm", "claude.cmd"), join(la, "Programs", "claude", "claude.exe"), join(h, ".bun", "bin", "claude.exe")];
  }
  return [join(h, ".local", "bin", "claude"), join(h, ".claude", "local", "claude"), "/usr/local/bin/claude", "/opt/homebrew/bin/claude",
    join(h, ".npm-global", "bin", "claude"), join(h, ".bun", "bin", "claude"), "/usr/bin/claude"];
}
function runnable(p: string) { try { if (!statSync(p).isFile()) return false; if (!WIN) accessSync(p, constants.X_OK); return true; } catch { return false; } }

/** The checks of Claude Code that are running right now (`--version`, `--help`, `auth status`). A server that
 *  stops ends them first: left alone, one outlives the server and writes into the login folder a moment later —
 *  after the launcher moved an old folder's personal files, into the old place, which then exists again. */
const live = new Set<Bun.Subprocess<"ignore", "pipe", "pipe">>();
export function endProbes(): void { for (const p of live) if (!hasEnded(p)) killAll(p.pid); live.clear(); }

type RunResult = { code: number | null; out: string; err: string; hung: boolean; spawnError?: string };
async function run(argv: string[], env: Record<string, string>, ms = limit(6000), cwd?: string): Promise<RunResult> {
  let p: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try { p = Bun.spawn(startable(argv, env).argv, { stdout: "pipe", stderr: "pipe", stdin: "ignore", env, cwd, windowsHide: true } as any); }
  catch (e) { return { code: null, out: "", err: "", hung: false, spawnError: (e as any)?.code ?? (e as Error).message }; }
  // on timeout answer at once: a grandchild may keep the output pipes open long after the program is killed
  let timer: Timer | undefined;
  const done = Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]).then(([out, err, code]) => ({ code, out, err, hung: false }));
  const late = new Promise<{ code: null; out: string; err: string; hung: true }>((res) => { timer = setTimeout(() => { if (!hasEnded(p)) killAll(p.pid); /* QG-09: the whole tree */ res({ code: null, out: "", err: "", hung: true }); }, ms); });
  live.add(p); const over = program(["claude"], { limit: ms, pid: p.pid, env });
  const r = await Promise.race([done, late]);
  clearTimeout(timer); live.delete(p); over();
  return r;
}

const envPath = (env: Record<string, string>) => env.PATH ?? env.Path ?? Object.entries(env).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? process.env.PATH ?? "";
/** D71: one run of APAD's configured Claude command (as sessions start it) with extra arguments; the whole tree is
 *  ended on timeout and when the server stops. */
export function runClaude(cfg: Config, args: string[], env: Record<string, string>, cwd: string, ms: number): Promise<RunResult> {
  const c = cfg.command[0] ?? "claude";
  const path = isAbsolute(c) || c.includes("/") || c.includes("\\") ? resolvePath(c) : Bun.which(c, { PATH: envPath(env) });
  if (!path) return Promise.resolve({ code: null, out: "", err: "", hung: false, spawnError: "not found" });
  return run([path, ...cfg.command.slice(1), ...args], env, ms, cwd);
}

/** Claude Code's `.claude.json` (onboarding state): inside CLAUDE_CONFIG_DIR when set, else in the home folder. */
export function claudeJsonPath(cfg: Config) {
  const dir = cfg.configDir || process.env.CLAUDE_CONFIG_DIR;
  return dir ? join(dir, ".claude.json") : join(HOME(), ".claude.json");
}
export function managedSettingsPath() {
  if (WIN) return join(process.env.ProgramFiles || "C:\\Program Files", "ClaudeCode", "managed-settings.json");
  if (process.platform === "darwin") return "/Library/Application Support/ClaudeCode/managed-settings.json";
  return "/etc/claude-code/managed-settings.json";
}

export async function probeClaude(cfg: Config, env: Record<string, string>, opts: { timeoutMs?: number } = {}): Promise<Probe> {
  const probeFlow = flow("claude-probe"); try { const p = await probed(cfg, owns(probeFlow, { ...env }), opts, probeFlow); probeFlow.end(p.version ? "done" : "failed"); return p; } finally { probeFlow.end("failed"); }
}
async function probed(cfg: Config, env: Record<string, string>, opts: { timeoutMs?: number }, probeFlow: Flow): Promise<Probe> {
  const T = opts.timeoutMs ?? limit(6000);
  const configured = cfg.command[0] ?? "claude";
  const caps = Object.fromEntries(Object.keys(CAP_FLAGS).map((k) => [k, false])) as Record<Cap, boolean>;
  const r: Probe = { configured, path: null, candidates: [], state: "missing", detail: "", version: null, caps, missingCaps: [], signIn: { state: "unknown" },
    onboardingPending: false, claudeJson: claudeJsonPath(cfg), settingsIssue: null, statusLineBlocked: null, configDirIssue: null, usable: false, reduced: [], at: Date.now(), rejected: [] };
  // where is it?
  const explicit = isAbsolute(configured) || configured.includes("/") || configured.includes("\\");
  r.path = explicit ? (existsSync(resolvePath(configured)) ? resolvePath(configured) : null) : Bun.which(configured, { PATH: env.PATH ?? env.Path ?? Object.entries(env).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? process.env.PATH ?? "" }); // Windows: the key is often Path (E2E-11)
  if (!r.path) {
    // QG-13: only offer a candidate that answers like Claude Code
    const found = knownLocations(env.HOME || env.USERPROFILE).filter(runnable), good: string[] = []; let late = "";
    for (const c of found) { const v = await run([c, "--version"], env, Math.min(T, limit(4000))); if (v.hung) late ||= c; if (v.code === 0 && /\d+\.\d+.*Claude Code/i.test(v.out)) good.push(c); }
    r.candidates = good;
    r.detail = r.candidates.length ? `Claude Code was found at ${r.candidates[0]}, but APAD's command (\`${configured}\`) does not reach it`
      : late ? `APAD is set to use \`${configured}\`, which was not found. There is a Claude Code at ${late}, but it did not answer` // not offered: whether it works is not known
      : "Claude Code is not installed on this computer";
  } else {
    const v = await run([r.path, ...cfg.command.slice(1), "--version"], env, T);
    if (v.spawnError) { r.state = "not-runnable"; r.detail = (() => { try { return statSync(r.path!).isDirectory(); } catch { return false; } })() ? `the Claude command points at a folder, not a program (${r.path}) — choose the claude program itself in APAD menu → Settings` /* QG-12 */ : v.spawnError === "EACCES" ? "Claude Code is there but may not run (no permission to run it)" : `Claude Code cannot run here (${v.spawnError === "ENOEXEC" ? "wrong kind of program for this computer" : v.spawnError})`; }
    else if (v.hung) { r.state = "hangs"; r.detail = NO_ANSWER; }
    else if (v.code !== 0 || !/\d+\.\d+/.test(v.out)) { r.state = "error"; r.detail = `Claude Code does not work properly (${(v.err || v.out).trim().split("\n")[0] || `exit ${v.code}`})`; }
    else {
      r.version = v.out.trim().split(/\s+/)[0]; probeFlow.step("abilities");
      const h = await run([r.path, ...cfg.command.slice(1), "--help"], env, T);
      let late = h.hung; // no answer to one of these questions says nothing about what this Claude Code can do
      const help = h.out + "\n" + h.err;
      for (const k of Object.keys(CAP_FLAGS) as Cap[]) caps[k] = CAP_FLAGS[k].test(help);
      r.takes = optionWords(help);
      if (caps.appendSystemPromptFile) caps.appendSystemPrompt = caps.appendSystemPrompt || true;
      r.missingCaps = (Object.keys(caps) as Cap[]).filter((k) => !caps[k]);
      // a wrapper that swallows or rejects APAD's options: --version with them answers without starting a
      // conversation (QH-05: --continue / --resume too); one call when all pass, one per option otherwise
      const Z = "00000000-0000-4000-8000-000000000000";
      const tries = ([["settings", ["--settings", "{}"]], ["continue", ["--continue"]], ["resume", ["--resume", Z]]] as [Cap, string[]][]).filter(([c]) => caps[c]);
      const takes = async (a: string[]) => { const w = await run([r.path!, ...cfg.command.slice(1), ...a, "--version"], env, T); late ||= w.hung; return w.code === 0 && w.out.includes(r.version!); };
      const bad = late || !tries.length || await takes(tries.flatMap(([, a]) => a)) || late ? [] : (await Promise.all(tries.map(async ([c, a]) => (await takes(a) ? null : c)))).filter((c): c is Cap => !!c);
      for (const c of bad) if (c !== "settings") caps[c] = false;
      r.missingCaps = (Object.keys(caps) as Cap[]).filter((k) => !caps[k]);
      r.rejected = bad.map((c) => ({ settings: "--settings", continue: "--continue", resume: "--resume" } as Record<string, string>)[c]);
      if (late) { r.state = "hangs"; r.detail = NO_ANSWER; r.missingCaps = []; r.rejected = []; }
      else if (bad.includes("settings")) { r.state = "rejects-flags"; r.detail = `the Claude command (\`${cfg.command.join(" ")}\`) does not accept APAD's options (${r.rejected.join(", ")}) — sessions start without them`; }
      else { r.state = "ok"; r.detail = `Claude Code ${r.version}`; }
      // sign-in (no model request): config credentials first, then `claude auth status`
      probeFlow.step("sign-in");
      if (late) {} // the sign-in stays unknown: asking on would only take longer
      else if (cfg.apiKey) r.signIn = { state: "api_key", note: "an API key from APAD's settings (pay per token); whether it is accepted is only known after a first request" };
      else if (cfg.oauthToken) r.signIn = { state: "token", note: "a portable sign-in token from APAD's settings; whether it is still valid is only known after a first request" };
      else if (caps.authStatus) {
        let a = await run([r.path, ...cfg.command.slice(1), "auth", "status"], env, T);
        // a start of Claude Code now and then takes longer than the limit while the next one answers at once
        // (KNOWN_ISSUES): one more try, with more time, before the sign-in is called unknown
        if (a.hung) a = await run([r.path, ...cfg.command.slice(1), "auth", "status"], env, Math.max(T, limit(6000)) + 2000);
        let st: any = null; try { st = JSON.parse(a.out); } catch {}
        if (!st) r.signIn = { state: "unknown", note: a.hung ? "the sign-in check did not answer" : "the sign-in check gave no answer" };
        else if (st.loggedIn && st.loginExpiresAt && Date.parse(st.loginExpiresAt) < Date.now()) r.signIn = { state: "expired", method: st.authMethod, expiresAt: st.loginExpiresAt };
        else if (st.loggedIn) r.signIn = { state: "machine", method: st.authMethod, expiresAt: st.loginExpiresAt ?? null };
        else r.signIn = { state: "none" };
      } else r.signIn = { state: "unknown", note: "this Claude Code cannot report its sign-in without starting a session" };
      if (!late && !cfg.apiKey && cfg.oauthToken && caps.authStatus) { // D113: Remote Control can use this computer's own claude.ai login instead
        const { CLAUDE_CODE_OAUTH_TOKEN: _t, ...own } = env; owns(probeFlow, own);
        let a = await run([r.path, ...cfg.command.slice(1), "auth", "status"], own);
        if (a.hung) a = await run([r.path, ...cfg.command.slice(1), "auth", "status"], own, Math.max(T, limit(6000)) + 2000);
        let st: any = null; try { st = JSON.parse(a.out); } catch {}
        r.machineSignIn = !st ? { state: "unknown" } : !st.loggedIn ? { state: "none" }
          : { state: st.loginExpiresAt && Date.parse(st.loginExpiresAt) < Date.now() ? "expired" : "machine", method: st.authMethod, expiresAt: st.loginExpiresAt ?? null };
      }
    }
  }
  // onboarding (fresh config): Claude Code shows a theme choice and a login-method screen first — even with a token
  try { const j = JSON.parse(readFileSync(r.claudeJson, "utf8")); r.onboardingPending = !j.hasCompletedOnboarding; } catch { r.onboardingPending = true; }
  // Claude Code's own settings file and managed settings (never edited by APAD)
  const sdir = cfg.configDir || process.env.CLAUDE_CONFIG_DIR || join(HOME(), ".claude");
  const bad = claudeTrouble(sdir, r.claudeJson); if (bad) { r.settingsIssue = troubleText(bad); if (r.state === "ok" || r.state === "rejects-flags") r.settingsFix = troubleFix(byApad(bad, caps, r.state === "rejects-flags")); }
  try { const m = JSON.parse(readFileSync(managedSettingsPath(), "utf8")); if (m.statusLine) r.statusLineBlocked = "this computer's managed Claude Code settings set their own status line, so APAD cannot read usage"; } catch {}
  if (cfg.configDir) {
    if (!existsSync(cfg.configDir)) r.configDirIssue = `the folder where Claude keeps its sign-in (${cfg.configDir}) does not exist`;
    else if (!statSync(cfg.configDir).isDirectory()) r.configDirIssue = `the folder where Claude keeps its sign-in (${cfg.configDir}) is a file, not a folder`; // QG-08
    else { try { accessSync(cfg.configDir, constants.W_OK); } catch { r.configDirIssue = `the folder where Claude keeps its sign-in (${cfg.configDir}) is not writable`; } }
  }
  // what is reduced, in plain words
  if (r.state === "ok" || r.state === "rejects-flags") {
    const effects = (r.state === "rejects-flags" ? ["settings", "sessionId", ...r.missingCaps.filter((c) => c === "continue" || c === "resume")] as Cap[] : r.missingCaps.filter((c) => (c !== "appendSystemPrompt" || !caps.appendSystemPromptFile) && c !== "settingSources" && c !== "strictMcpConfig" && c !== "remoteControl" && c !== "agentsJson")); // D95: Remote Control's own chip says why it is off // R15: those two matter only to the integration helper, which says so itself
    for (const c of effects) r.reduced.push(`not available with this Claude Code: ${CAP_EFFECT[c]}`);
    if (r.statusLineBlocked) r.reduced.push(`usage numbers unavailable: ${r.statusLineBlocked}`);
  }
  r.usable = (r.state === "ok" || r.state === "rejects-flags") && ["machine", "token", "api_key"].includes(r.signIn.state) && !r.configDirIssue;
  return r;
}
