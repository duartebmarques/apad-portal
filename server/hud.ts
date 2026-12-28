// The Claude HUD guarantee (SPEC R14, D61). Claude HUD = the plugin `claude-hud@claude-hud` from the marketplace
// `jarrodwatts/claude-hud`, enabled at user scope, default options (no option files), wired as Claude Code's status line
// the way the plugin's own setup does it (its `scripts/setup.mjs inspect` builds the command). Always the newest
// version: nothing is pinned. APAD's usage strip and status-line capture are separate and untouched.
// probeHud() only reads files (and runs the installed plugin's read-only `setup.mjs inspect`); it never starts `claude`.
// States: ok (nothing happens) · adjust (set up differently: suggest, change nothing without a click) · install (not
// installed, no status line: APAD installs it by itself, visibly, with Undo) · blocked (automation impossible: offline,
// managed settings, no rights, unreadable settings, the user's choice) · wait (Claude Code not usable yet).
// The changes themselves are server/hud-cli.ts, run as a visible task.
import { accessSync, constants, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { WIN } from "./os";
import { parseClaude } from "./claudefiles";
import { SETTINGS_FIX } from "./say";
import { inside, key, real } from "./paths";
import { limit, inTestRun } from "./testswitch";

export const HUD_ID = "claude-hud@claude-hud", HUD_MKT = "claude-hud", HUD_REPO = "jarrodwatts/claude-hud";
/** the plugin's own minimum Claude Code version (its README) */
export const HUD_MIN_CLAUDE = "2.1.260";
export type HudState = "ok" | "adjust" | "install" | "blocked" | "wait";
/** `installable` (QJ-10): the install action may run — state install, or the same situation held back only by the
 *  user's earlier Undo or a recent failure (Install / Try again). Every other state refuses it with `text`. */
export interface HudProbe { state: HudState; reasons: string[]; text: string; changes: string[]; plan: string; cfgDir: string; undo: boolean; installedNote: boolean; runtime: string | null; installable: boolean; /** a problem a press solves: its kind (server/fixes.ts) */ fix?: string }
export interface HudCtx { cfgDir: string; apadDir: string; stateDir: string; claudeUsable: boolean; env?: Record<string, string | undefined> }

const readJson = (f: string): any => JSON.parse(readFileSync(f, "utf8").replace(/^\uFEFF/, ""));
const tryJson = (f: string): any => { try { return readJson(f); } catch { return undefined; } };
export const hudDir = (stateDir: string) => join(stateDir, "hud");
export const launcherPath = (cfg: string) => join(cfg, "plugins", "claude-hud", "statusline.mjs");
export const optionFiles = (cfg: string) => [join(cfg, "plugins", "claude-hud", "config.json"), join(cfg, "claude-hud.json")];
/** where the no-git path keeps its copy of the plugin's source: in Claude Code's own folder, never in the APAD folder */
export const noGitSource = (cfg: string) => join(cfg, "plugins", "apad-claude-hud-source");
export interface Choice { off?: boolean; leave?: string; lastFail?: { code: string; at: string; text: string }; lastUpdate?: string }
export const readChoice = (stateDir: string): Choice => tryJson(join(hudDir(stateDir), "choice.json")) ?? {};
export const readHudJournal = (stateDir: string): any => tryJson(join(hudDir(stateDir), "journal.json")) ?? null;

/** Organisation-managed settings files Claude Code reads (APAD_HUD_MANAGED: tests, `;`-separated). */
function managedFiles(): string[] {
  if (process.env.APAD_HUD_MANAGED !== undefined) return process.env.APAD_HUD_MANAGED.split(";").filter(Boolean);
  if (WIN) return [join(process.env.ProgramFiles ?? "C:\\Program Files", "ClaudeCode", "managed-settings.json"), join(process.env.ProgramData ?? "C:\\ProgramData", "ClaudeCode", "managed-settings.json")];
  if (process.platform === "darwin") return ["/Library/Application Support/ClaudeCode/managed-settings.json"];
  return ["/etc/claude-code/managed-settings.json"];
}

/** Bun / Node.js programs of this computer that can run the HUD — never one inside the APAD folder (a computer-wide
 *  status line must keep working when the APAD folder is moved or unplugged). Windows: Node.js only (the plugin's rule). */
export function findRuntimes(apadDir: string, env: Record<string, string | undefined> = process.env): string[] {
  const names = WIN ? ["node.exe"] : ["bun", "node"], home = env.HOME || env.USERPROFILE || homedir();
  const path = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  // the folders every user of the computer shares; APAD_TEST_SYSTEM_NODE_DIRS replaces them (tests: a computer whose own
  // Node.js must not count, empty = none)
  const sys = inTestRun() && env.APAD_TEST_SYSTEM_NODE_DIRS !== undefined ? env.APAD_TEST_SYSTEM_NODE_DIRS.split(delimiter).filter(Boolean)
    : WIN ? [join(env.ProgramFiles ?? "C:\\Program Files", "nodejs")] : ["/usr/local/bin", "/usr/bin", "/opt/homebrew/bin"];
  const known = WIN ? [...sys, join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Programs", "nodejs")]
    : [join(home, ".bun", "bin"), join(home, ".local", "bin"), ...sys, join(home, ".volta", "bin")];
  const apad = real(apadDir) ?? apadDir, out: string[] = [];
  for (const n of names) for (const d of [...path, ...known]) {
    const p = join(d, n);
    try { if (!statSync(p).isFile()) continue; } catch { continue; }
    const r = real(p) ?? p;
    if (inside(r, apad) || inside(p, apad) || inside(p, apadDir)) continue; // the path itself, or where it leads
    if (!out.some((x) => key(x) === key(p))) out.push(p);
  }
  return out;
}
/** The shell Claude Code runs a status line with (the same decision as server/statusline.ts). */
export function statusShell(env: Record<string, string | undefined> = process.env): "posix" | "gitbash" | "powershell" {
  if (!WIN) return "posix";
  if (env.APAD_TEST_NO_GIT_BASH) return "powershell";
  const gb = env.CLAUDE_CODE_GIT_BASH_PATH;
  if (gb && existsSync(gb)) return "gitbash";
  for (const p of [join(env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe"), join(env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Git", "bin", "bash.exe"), join(env.LOCALAPPDATA ?? "", "Programs", "Git", "bin", "bash.exe")]) if (existsSync(p)) return "gitbash";
  return "powershell";
}

/** The plugin's own runtime rule: since its hud.mjs layout it runs on Node.js 22.18+ only ("Bun alone is not
 *  enough"); the older layout (scripts/setup.mjs) also ran on Bun. */
export const NODE_MIN = [22, 18, 0];
export const needsNode = (installPath: string) => existsSync(join(installPath, "hud.mjs"));
const nodeCache = new Map<string, number[] | null>();
/** the environment of the Node.js version probe: APAD_TEST_NODE_IS_BUN (Bun counts as Node.js) only in a test run */
const nodeProbeEnv = (): Record<string, string> => { const e = { ...process.env } as Record<string, string>; if (!inTestRun()) delete e.APAD_TEST_NODE_IS_BUN; return e; };
/** Node.js version of a program (null: not Node.js — Bun answering as Node does not count; tests: APAD_TEST_NODE_IS_BUN) */
export function nodeVersion(p: string): number[] | null {
  if (nodeCache.has(p)) return nodeCache.get(p)!;
  let v: number[] | null = null;
  try {
    const r = Bun.spawnSync([p, "-e", "process.stdout.write(process.versions.bun && !process.env.APAD_TEST_NODE_IS_BUN ? 'bun' : process.versions.node)"], { stdout: "pipe", stderr: "ignore", timeout: limit(10000), env: nodeProbeEnv(), windowsHide: true } as any);
    const m = r.stdout.toString().match(/^(\d+)\.(\d+)\.(\d+)/); if (r.exitCode === 0 && m) v = m.slice(1, 4).map(Number);
  } catch {}
  nodeCache.set(p, v); return v;
}
const atLeast = (a: number[], b: number[]) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return true; };
/** the runtimes of this computer that can run this installed version */
export function runtimesFor(installPath: string, all: string[]): string[] {
  if (!needsNode(installPath)) return all;
  return all.filter((p) => /node(\.exe)?$/i.test(p) && (() => { const v = nodeVersion(p); return !!v && atLeast(v, NODE_MIN); })());
}

/** QJ-09: put the real login-folder path where the plugin's setup wrote the temporary one. A path with a character that
 *  is special inside the quoting around it (' " $ `) is escaped for that quoting and shell; when the quoting cannot be
 *  determined (no quotes in PowerShell, a shell inside the command) → `why`, never a command the shell cannot read. */
export function fitPath(cmd: string, tmp: string, real: string, shellKind: string): { cmd: string | null; why?: string } {
  const forms: [string, string][] = [[tmp, real], [tmp.replace(/\\/g, "/"), real.replace(/\\/g, "/")]];
  if (!/['"$`]/.test(real)) { let c = cmd; for (const [t, r] of forms) c = c.split(t).join(r); return { cmd: c }; }
  const why = `Claude HUD cannot be set as the status line safely: the path of Claude Code's login folder (${real}) contains a quote, $ or \` character that its status line command cannot carry. Use a login folder without these characters (APAD menu → Settings), and APAD sets it up by itself.`;
  if (/\b(?:ba|z|da|k)?sh(?:\.exe)?\s+(?:-\w+\s+)*-c\b|\bcmd(?:\.exe)?\s+(?:\/\w+\s+)*\/c\b|\b(?:powershell|pwsh)(?:\.exe)?\b[^|]*-(?:c|command|encodedcommand)\b/i.test(cmd)) return { cmd: null, why }; // a shell inside the command: two quoting levels
  const ps = shellKind === "powershell", hits: { at: number; len: number; real: string }[] = [];
  for (const [t, r] of forms) for (let i = cmd.indexOf(t); i >= 0; i = cmd.indexOf(t, i + t.length)) if (!hits.some((h) => h.at === i)) hits.push({ at: i, len: t.length, real: r });
  hits.sort((a, b) => a.at - b.at);
  let out = "", pos = 0, q: "" | "'" | '"' = "";
  for (const h of hits) {
    for (let i = pos; i < h.at; i++) { // the quoting state up to this occurrence (posix: \ escapes outside single quotes; PowerShell: ` escapes, '' and "" stay inside)
      const ch = cmd[i];
      if (q !== "'" && ch === (ps ? "`" : "\\")) { i++; continue; }
      if (q === "") { if (ch === "'" || ch === '"') q = ch; }
      else if (ch === q) { if (ps && cmd[i + 1] === q) i++; else q = ""; }
    }
    let r: string;
    if (ps) { if (q === "'") r = h.real.replace(/'/g, "''"); else if (q === '"') r = h.real.replace(/[`"$]/g, "`$&"); else return { cmd: null, why }; }
    else r = q === "'" ? h.real.replace(/'/g, "'\\''") : q === '"' ? h.real.replace(/[\\"$`]/g, "\\$&") : h.real.replace(/[^A-Za-z0-9_./:@%+,=-]/g, "\\$&");
    out += cmd.slice(pos, h.at) + r; pos = h.at + h.len;
  }
  return { cmd: out + cmd.slice(pos) };
}

const inspectCache = new Map<string, string | null>(), setupWhy = new Map<string, string>();
/** why the last setupCommand for this plugin, runtime, folder and shell gave no command (QJ-09), if it said */
export const setupProblem = (installPath: string, runtime: string, cfgDir: string, shellKind: string) => setupWhy.get([installPath, runtime, cfgDir, shellKind].join("\0"));
/** The status-line command the plugin's own setup writes with `runtime`. Newer layout: its `hud.mjs install` run
 *  against an EMPTY temporary Claude folder (it writes there only), the temporary path then replaced by the real
 *  one; older layout: its read-only `scripts/setup.mjs inspect`. Never touches the real Claude folder. */
export function setupCommand(installPath: string, runtime: string, cfgDir: string, shellKind: string, env: Record<string, string | undefined> = process.env): string | null {
  const k = [installPath, runtime, cfgDir, shellKind].join("\0");
  if (inspectCache.has(k)) return inspectCache.get(k)!;
  let cmd: string | null = null;
  try {
    if (needsNode(installPath)) {
      const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-hud-setup-")));
      try {
        const r = Bun.spawnSync([runtime, join(installPath, "hud.mjs"), "install", "--shell", shellKind], { stdout: "pipe", stderr: "pipe", timeout: limit(20000), cwd: tmp, env: { ...env, CLAUDE_CONFIG_DIR: tmp } as any, windowsHide: true } as any);
        const c = r.exitCode === 0 ? JSON.parse(readFileSync(join(tmp, "settings.json"), "utf8"))?.statusLine?.command : null;
        if (typeof c === "string" && c) { const f = fitPath(c, tmp, cfgDir, shellKind); cmd = f.cmd; if (f.why) setupWhy.set(k, f.why); }
      } finally { rmSync(tmp, { recursive: true, force: true }); }
    } else {
      const r = Bun.spawnSync([runtime, join(installPath, "scripts", "setup.mjs"), "inspect", "--shell", shellKind], { stdout: "pipe", stderr: "pipe", timeout: limit(15000), env: { ...env, CLAUDE_CONFIG_DIR: cfgDir } as any, windowsHide: true } as any);
      if (r.exitCode === 0) { const t = r.stdout.toString().trim(); let o: any; try { o = JSON.parse(t); } catch { o = JSON.parse(t.split("\n").pop()!); } cmd = String(o?.command ?? "") || null; } // printed indented
    }
  } catch {}
  inspectCache.set(k, cmd); return cmd;
}
/** where the plugin keeps its launcher in the installed version */
export const launcherSource = (installPath: string) => join(installPath, "scripts", "statusline.mjs");

export function installRecord(cfgDir: string): { path: string; version: string } | null | "unknown" {
  const f = join(cfgDir, "plugins", "installed_plugins.json");
  if (!existsSync(f)) return null;
  const j = tryJson(f); if (!j || j.version !== 2 || typeof j.plugins !== "object") return "unknown";
  const list = Array.isArray(j.plugins[HUD_ID]) ? j.plugins[HUD_ID] : [];
  const e = list.find((x: any) => x?.scope === "user" && x.installPath && existsSync(x.installPath)) ?? list.find((x: any) => x?.installPath && existsSync(x.installPath));
  return e ? { path: e.installPath, version: String(e.version ?? "") } : null;
}
/** the marketplace entry: absent / ours (github repo, unpinned; or APAD's no-git copy) / pinned / foreign */
export function marketplaceState(cfgDir: string): "absent" | "ok" | "pinned" | "foreign" {
  const m = tryJson(join(cfgDir, "plugins", "known_marketplaces.json"))?.[HUD_MKT];
  if (!m) return "absent";
  const s = m.source ?? {};
  if (s.source === "github" && String(s.repo ?? "").toLowerCase() === HUD_REPO) return s.ref || s.sha ? "pinned" : "ok";
  if (s.source === "git" && /github\.com[/:]jarrodwatts\/claude-hud(\.git)?$/i.test(String(s.url ?? ""))) return s.ref || s.sha ? "pinned" : "ok";
  if ((s.source === "directory" || s.source === "local") && s.path && key(real(s.path) ?? s.path) === key(real(noGitSource(cfgDir)) ?? noGitSource(cfgDir))) return "ok";
  return "foreign";
}

const PHRASE: Record<string, string> = {
  disabled: "the plugin is turned off",
  source: "it comes from a different download source",
  pinned: "it is held at one version, so it does not get updates",
  options: "it has its own display options",
  "no-statusline": "it is installed but not switched on as the status line",
  "other-statusline": "Claude Code shows a different status line",
  "wired-differently": "the status line starts it in a different way",
  "into-apad": "the status line points into the APAD folder",
  extras: "the status line has extra display settings",
  runtime: "this computer has no Node.js 22.18 or newer to run it",
  "not-installed": "it is not installed, and Claude Code shows a different status line",
};
const CHANGE: Record<string, string> = {
  disabled: "Turn the Claude HUD plugin on.",
  source: "Take Claude HUD from its original public source (jarrodwatts/claude-hud) and install its newest version.",
  pinned: "Let Claude HUD follow its newest version again (its source stays the same).",
  options: "Set Claude HUD's display options back to its defaults (your option files are kept so Undo can bring them back).",
  "no-statusline": "Set Claude Code's status line to Claude HUD.",
  "other-statusline": "Set Claude Code's status line to Claude HUD. Your current status line is kept so Undo can bring it back.",
  "wired-differently": "Set Claude Code's status line to Claude HUD the way its own setup does it.",
  "into-apad": "Point Claude Code's status line at a program of this computer instead of the APAD folder.",
  extras: "Remove the extra status line settings.",
  "not-installed": "Install Claude HUD (its newest version, from its public source) and set it as Claude Code's status line. Your current status line is kept so Undo can bring it back.",
};
export const changesFor = (reasons: string[]) => reasons.map((r) => CHANGE[r]).filter(Boolean);
const planOf = (reasons: string[]) => createHash("sha256").update(reasons.join(",")).digest("hex").slice(0, 16);

export function probeHud(c: HudCtx): HudProbe {
  const env = c.env ?? process.env, cfg = c.cfgDir, choice = readChoice(c.stateDir), j = readHudJournal(c.stateDir);
  const base = { cfgDir: cfg, undo: !!j?.finished && !j.undone, installedNote: !!j?.finished && !j.undone && !j.seen && j.kind === "install", runtime: null as string | null };
  const out = (state: HudState, text: string, reasons: string[] = [], changes: string[] = [], installable = state === "install"): HudProbe => ({ ...base, state, text, reasons, changes, plan: planOf(reasons), installable });
  if (!c.claudeUsable) return out("wait", "Claude HUD is set up as soon as Claude Code works on this computer.", ["no-claude"]);
  for (const f of managedFiles()) {
    const m = tryJson(f);
    if (m && (m.statusLine || m.allowManagedHooksOnly || m.disableAllHooks)) return out("blocked", "Your organisation's Claude Code settings decide the status line on this computer, so Claude HUD cannot be shown.", ["managed"]);
  }
  const sf = join(cfg, "settings.json");
  let settings: any = {};
  if (existsSync(sf)) { try { settings = parseClaude(readFileSync(sf)); } catch { settings = null; } }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return { ...out("blocked", "APAD cannot read Claude Code's settings file, so it did not set up Claude HUD. Nothing was changed.", ["settings-unreadable"]), fix: SETTINGS_FIX };
  if (settings.disableAllHooks === true) return out("blocked", "Claude Code's setting disableAllHooks is on. It also switches every status line off, so Claude HUD cannot be shown. APAD does not change that setting.", ["hooks-off"]);
  if (!WIN && existsSync(cfg)) { try { accessSync(cfg, constants.W_OK); if (existsSync(sf)) accessSync(sf, constants.W_OK); } catch { return out("blocked", "APAD may not change Claude Code's settings on this computer (no permission), so Claude HUD cannot be set up.", ["no-rights"]); } }
  const rec = installRecord(cfg);
  if (rec === "unknown") return out("blocked", "APAD cannot tell whether Claude HUD is set up: this Claude Code keeps its plugin list in a form APAD does not know. Nothing was changed.", ["unknown-format"]);
  const mkt = marketplaceState(cfg), sl = settings.statusLine, cmd = sl && typeof sl === "object" && typeof sl.command === "string" ? sl.command : "";
  const runtimes = findRuntimes(c.apadDir, env), shellKind = statusShell(env);
  base.runtime = runtimes[0] ?? null;
  const fail = choice.lastFail, recent = fail && Date.now() - Date.parse(fail.at) < 24 * 3600e3;
  if (!rec) {
    // QI-05: a status line entry APAD cannot read (a bare text, no command) is the owner's too: suggested, never replaced unasked
    if (!cmd && sl == null && mkt !== "foreign") {
      if (choice.off) return out("blocked", "Claude HUD is not installed (your choice).", ["choice"], changesFor(["not-installed"]).slice(0, 1), true);
      if (recent && fail) return out("blocked", fail.text, [fail.code], ["Install Claude HUD and set it as Claude Code's status line."], true);
      return out("install", "Claude HUD is not installed. It shows a session's context and your plan usage in a line under it.", ["install"], ["Install Claude HUD (its newest version, from its public source) and set it as Claude Code's status line."]);
    }
    const reasons = ["not-installed", ...(mkt === "foreign" ? ["source"] : [])];
    return adjustOrLeave(out, choice, reasons);
  }
  const reasons: string[] = [];
  if (settings.enabledPlugins?.[HUD_ID] !== true) reasons.push("disabled");
  if (mkt === "foreign" || mkt === "absent") reasons.push("source"); else if (mkt === "pinned") reasons.push("pinned");
  if (optionFiles(cfg).some((f) => existsSync(f))) reasons.push("options");
  const apad = real(c.apadDir) ?? c.apadDir, cfgInApad = inside(real(cfg) ?? cfg, apad);
  if (!cmd) reasons.push("no-statusline");
  else if (!/claude-hud/.test(cmd)) reasons.push("other-statusline");
  else {
    const usable = runtimesFor(rec.path, runtimes);
    if (!usable.length) reasons.push("runtime");
    const expected = usable.map((rt) => setupCommand(rec.path, rt, cfg, shellKind, env)).filter(Boolean);
    const unsafe = usable.length && !expected.length ? setupProblem(rec.path, usable[0], cfg, shellKind) : undefined;
    if (unsafe) return out("blocked", unsafe, ["unsafe-path"]); // QJ-09: never a status line the shell cannot read
    const wired = expected.includes(cmd) && existsSync(launcherPath(cfg)) && (shellKind !== "gitbash" || existsSync(join(dirname(launcherPath(cfg)), "statusline.cmd")));
    if (!cfgInApad && (cmd.includes(c.apadDir) || cmd.replace(/\\/g, "/").includes(c.apadDir.replace(/\\/g, "/")))) reasons.push("into-apad");
    else if (!wired && usable.length) reasons.push("wired-differently");
    if (Object.keys(sl).some((k) => k !== "type" && k !== "command")) reasons.push("extras");
  }
  if (reasons.length === 1 && reasons[0] === "runtime") { // only the prerequisite is missing: fixed by itself, never a question
    if (recent && fail) return out("blocked", fail.text, [fail.code], ["Install Node.js for Claude HUD and set its status line again."], true);
    return out("install", "Claude HUD needs Node.js 22.18 or newer on this computer. APAD installs it and sets the status line again.", ["runtime"], ["Install Node.js (the current long-term version, for your user only) and set Claude HUD's status line again."]);
  }
  if (!reasons.length) {
    return out("ok", `Claude HUD${rec.version ? " " + rec.version : ""} is installed and set up the standard way. It shows in every session${cfgInApad ? " inside APAD" : ", in APAD and in your own terminal"}.`);
  }
  return adjustOrLeave(out, choice, reasons);
}
function adjustOrLeave(out: (s: HudState, t: string, r?: string[], c?: string[]) => HudProbe, choice: Choice, reasons: string[]): HudProbe {
  const phrases = reasons.map((r) => PHRASE[r]).filter(Boolean).join("; ");
  if (choice.leave === planOf(reasons)) return out("blocked", `Claude HUD is set up differently from the APAD standard (your choice): ${phrases}.`, [...reasons, "choice"], changesFor(reasons));
  return out("adjust", `Claude HUD is set up differently from the APAD standard: ${phrases}.`, reasons, changesFor(reasons));
}
