// The Claude HUD changes (SPEC R14, D61), run by the portal as a visible task (or quietly for the daily update):
//   bun server/hud-cli.ts install|adjust|undo|update --config <APAD.config.md> --state <state folder> [--plan <id>]
// install / adjust: prerequisites first (an older Claude Code is updated with its own updater; no Node.js 22.18+ on this
// computer → the current Node.js LTS from nodejs.org (checksum verified), for this user only; no git → the
// plugin's current source archive is fetched over HTTPS into Claude Code's own plugins folder and added from there),
// then the marketplace (jarrodwatts/claude-hud, unpinned), the plugin (user scope, enabled), option files set aside,
// the status line written the way the plugin's own setup builds it. Every change is journaled in
// <state>/hud/journal.json (what was there before); a failure puts back what this run changed. Undo reverses the last
// change; after undoing an install APAD does not install again by itself. Only plain sentences are printed by APAD;
// the Claude CLI's own lines pass through. Never prints the replaced status line (it may hold a secret).
// Test hooks: APAD_HUD_OFFLINE=1 (the download source counts as unreachable), APAD_HUD_ONLINE_URL (reachability URL),
// APAD_HUD_ARCHIVE_URL (the no-git archive), APAD_HUD_NO_GIT=1 (behave as if git were missing).
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { APAD_DIR, loadConfig } from "./config";
import { claudeDir } from "./usage";
import { childEnv } from "./sessions";
import { samePath, WIN } from "./os";
import { inside, real } from "./paths";
import { setupProblem, launcherSource, findRuntimes, runtimesFor, nodeVersion, NODE_MIN, HUD_ID, HUD_MIN_CLAUDE, HUD_MKT, HUD_REPO, hudDir, installRecord, launcherPath, marketplaceState, noGitSource, optionFiles, probeHud, readChoice, readHudJournal, setupCommand, statusShell, type Choice } from "./hud";
import { limit, testSwitch } from "./testswitch";

const say = (s: string) => console.log(s);
const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const action = process.argv[2] ?? "";
const cfg = loadConfig(arg("--config") ?? null);
const STATE = arg("--state") ?? join(APAD_DIR, "PERSONAL", "state");
const CFG = claudeDir(cfg), H = hudDir(STATE);
// E2E-13: CLAUDE_CONFIG_DIR only when the login folder is not Claude Code's default — set to the default, Claude Code
// looks for <dir>/.claude.json instead of ~/.claude.json and prints "configuration file not found … restore it by running cp …"
const env: Record<string, string> = { ...childEnv(cfg), ...(samePath(CFG, join(process.env.USERPROFILE || process.env.HOME || homedir(), ".claude")) ? {} : { CLAUDE_CONFIG_DIR: CFG }) };
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"]) delete env[k]; // plugin commands need no sign-in
const writeJson = (f: string, v: unknown, mode = 0o600) => { mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); const t = `${f}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(v, null, 1) + "\n", { mode }); renameSync(t, f); };
const saveChoice = (c: Choice) => writeJson(join(H, "choice.json"), c);
interface Step { type: string; [k: string]: any }
interface J { kind: "install" | "adjust"; at: string; steps: Step[]; absent?: string[]; newFiles?: string[]; finished?: boolean; undone?: boolean; seen?: boolean; wrote?: Record<string, string> }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Claude Code's plugin list files: one that this run created and that is empty again after a failure or Undo is removed (QJ-11) */
const pluginLists = () => [join(CFG, "plugins", "installed_plugins.json"), join(CFG, "plugins", "known_marketplaces.json")];
let journal: J | null = null;
const saveJ = () => writeJson(join(H, "journal.json"), journal);
const push = (s: Step) => { journal!.steps.push(s); saveJ(); };

/** the Claude CLI, its own output passing through to the task's terminal */
function claude(...a: string[]): { ok: boolean; out: string } {
  const r = Bun.spawnSync([...cfg.command, ...a], { env: env as any, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: limit(300000), windowsHide: true } as any);
  const out = r.stdout.toString() + r.stderr.toString();
  if (out.trim()) process.stdout.write(out.endsWith("\n") ? out : out + "\n");
  return { ok: r.exitCode === 0, out };
}
const ver = (s: string) => (s.match(/(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1, 4).map(Number);
const older = (a: number[], b: number[]) => { for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0); return false; };
function claudeVersion(): number[] { const r = Bun.spawnSync([...cfg.command, "--version"], { env: env as any, stdout: "pipe", stderr: "ignore", timeout: limit(30000), windowsHide: true } as any); return ver(r.stdout.toString()); }

/** One key of Claude Code's settings.json: the rest of the file stays as it is (no copy of the file anywhere);
 *  a symlinked file is written through, its mode kept; a file changed while writing is merged again once. */
export function setSettingsKey(file: string, k: string, v: unknown): void {
  let target = file; try { target = realpathSync(file); } catch {}
  for (let attempt = 0; ; attempt++) {
    let text = "", obj: any = {};
    if (existsSync(target)) { text = readFileSync(target, "utf8"); obj = JSON.parse(text.replace(/^\uFEFF/, "") || "{}"); }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Claude Code's settings file is not a JSON object");
    if (v === undefined) delete obj[k]; else obj[k] = v;
    const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600, tmp = `${target}.apad-${process.pid}.tmp`;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", { mode });
    const now = existsSync(target) ? readFileSync(target, "utf8") : "";
    if (now !== text && attempt === 0) { rmSync(tmp, { force: true }); continue; }
    renameSync(tmp, target); if (!WIN) try { chmodSync(target, mode); } catch {}
    return;
  }
}
const settingsFile = () => join(CFG, "settings.json");
const readSettings = (): any => { try { return JSON.parse(readFileSync(settingsFile(), "utf8").replace(/^\uFEFF/, "")); } catch { return {}; } };
const fileStep = (path: string, content: string | Buffer) => {
  push({ type: "file", path, before: existsSync(path) ? readFileSync(path).toString("base64") : null });
  mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content);
};

/** E2E-01: a folder unpacked in the temp folder moves to its place; the temp folder is often another drive (Linux
 *  tmpfs), where one rename cannot do it → copy (links kept as links), then remove the temp copy. */
function moveDir(src: string, dst: string) {
  try { if (process.env.APAD_TEST_XDEV) throw Object.assign(new Error("EXDEV (test)"), { code: "EXDEV" }); renameSync(src, dst); return; }
  catch (e) { if ((e as any)?.code !== "EXDEV") throw e; }
  try { require("node:fs").cpSync(src, dst, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true }); }
  catch (e) { rmSync(dst, { recursive: true, force: true }); throw e; }
  rmSync(src, { recursive: true, force: true });
}
async function online(): Promise<boolean> {
  if (process.env.APAD_HUD_OFFLINE) return false;
  try { const r = await fetch(testSwitch("APAD_HUD_ONLINE_URL") ?? "https://github.com", { method: "HEAD", signal: AbortSignal.timeout(limit(10000)) }); return r.status < 500; } catch { return false; }
}
const hasGit = () => !process.env.APAD_HUD_NO_GIT && !!Bun.which("git", { PATH: env.PATH ?? env.Path ?? "" });

/** No git on this computer: the plugin's current source archive (HTTPS) unpacked into Claude Code's own plugins
 *  folder — never into the APAD folder — and added from there as a local marketplace. */
async function noGitCopy(record = true): Promise<string> {
  const dst = noGitSource(CFG), url = testSwitch("APAD_HUD_ARCHIVE_URL") ?? `https://github.com/${HUD_REPO}/archive/HEAD.tar.gz`;
  const tmp = join(tmpdir(), `apad-hud-${process.pid}`); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(limit(120000)) }); if (!r.ok) throw new Error(`download: HTTP ${r.status}`);
    writeFileSync(join(tmp, "a.tgz"), new Uint8Array(await r.arrayBuffer()));
    const x = Bun.spawnSync([WIN ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar", "-xzf", join(tmp, "a.tgz"), "-C", tmp], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
    const top = readdirSync(tmp).find((n) => n !== "a.tgz" && statSync(join(tmp, n)).isDirectory());
    if (x.exitCode !== 0 || !top || !existsSync(join(tmp, top, ".claude-plugin"))) throw new Error("the download could not be unpacked");
    const had = existsSync(dst);
    if (had) rmSync(dst, { recursive: true, force: true });
    mkdirSync(dirname(dst), { recursive: true }); moveDir(join(tmp, top), dst);
    if (!had && record) push({ type: "dir", path: dst });
    return dst;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** The current Node.js LTS from nodejs.org (APAD_HUD_NODE_DIST: tests), checksum verified, for this user only:
 *  Linux/macOS ~/.local/lib/apad-node/<build> + ~/.local/bin/node; Windows %LOCALAPPDATA%\Programs\nodejs. */
async function ensureNode(): Promise<string> {
  const dist = testSwitch("APAD_HUD_NODE_DIST") ?? "https://nodejs.org/dist";
  say("Claude HUD runs on Node.js 22.18 or newer, which this computer does not have. Installing the current Node.js LTS for your user (from nodejs.org, checksum verified)…");
  const tmp = join(tmpdir(), `apad-node-${process.pid}`); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  try {
    const get = async (u: string) => { const r = await fetch(u, { signal: AbortSignal.timeout(limit(300000)) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; };
    const lts = ((await (await get(`${dist}/index.json`)).json()) as any[]).find((x) => x.lts);
    if (!lts) throw new Error("no LTS release listed");
    const arch = process.arch === "arm64" ? "arm64" : "x64", os = WIN ? "win" : process.platform === "darwin" ? "darwin" : "linux";
    const name = `node-${lts.version}-${os}-${arch}`, file = `${name}${WIN ? ".zip" : ".tar.gz"}`;
    const bytes = new Uint8Array(await (await get(`${dist}/${lts.version}/${file}`)).arrayBuffer());
    const want = (await (await get(`${dist}/${lts.version}/SHASUMS256.txt`)).text()).split("\n").find((l) => l.trim().endsWith(`  ${file}`))?.split(/\s+/)[0];
    const got = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    if (!want || want !== got) throw new Error("the download did not match its published checksum");
    writeFileSync(join(tmp, file), bytes);
    const x = Bun.spawnSync([WIN ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar", "-xf", join(tmp, file), "-C", tmp], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
    if (x.exitCode !== 0 || !existsSync(join(tmp, name))) throw new Error("the download could not be unpacked");
    const home = env.HOME || env.USERPROFILE || homedir();
    if (WIN) {
      const dst = join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Programs", "nodejs");
      if (existsSync(dst) && readdirSync(dst).length) throw new Error(`${dst} is not empty`);
      mkdirSync(dirname(dst), { recursive: true }); rmSync(dst, { recursive: true, force: true }); moveDir(join(tmp, name), dst);
      push({ type: "created", path: dst });
    } else {
      const root = join(home, ".local", "lib", "apad-node"), dst = join(root, name), link = join(home, ".local", "bin", "node");
      if (!existsSync(dst)) { mkdirSync(root, { recursive: true }); moveDir(join(tmp, name), dst); push({ type: "created", path: dst }); }
      if (!existsSync(link)) { mkdirSync(dirname(link), { recursive: true }); require("node:fs").symlinkSync(join(dst, "bin", "node"), link); push({ type: "created", path: link }); }
    }
  } catch (e) {
    throw new Stop((e as Error).message.startsWith("HTTP") || /fetch|network|timed out|connect/i.test((e as Error).message) ? "offline" : "needs-node",
      `Claude HUD needs Node.js 22.18 or newer, and APAD could not install it here (${(e as Error).message}). APAD tries again tomorrow; Try again (in Claude HUD…) does it now. What APAD changed was put back.`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  const found = findRuntimes(APAD_DIR, env).filter((p) => /node(\.exe)?$/i.test(p));
  const ok = found.find((p) => { const v = nodeVersion(p); return !!v && v[0] * 1000 + v[1] >= NODE_MIN[0] * 1000 + NODE_MIN[1]; });
  if (!ok) throw new Stop("needs-node", "Node.js was installed, but APAD cannot find it to run Claude HUD. What APAD changed was put back.");
  say(`Node.js installed (${ok}).`);
  return ok;
}

class Stop extends Error { constructor(public code: string, msg: string) { super(msg); } }

async function apply(kind: "install" | "adjust") {
  const pre = probeHud({ cfgDir: CFG, apadDir: APAD_DIR, stateDir: STATE, claudeUsable: true, env });
  if (pre.state === "blocked" && !pre.reasons.includes("choice") && !["offline", "old-claude", "needs-node", "failed", "unsafe-path"].includes(pre.reasons[0])) throw new Stop(pre.reasons[0], pre.text);
  const s0 = readSettings(), o0 = isObj(s0) ? s0 : {}; // keys the Claude CLI may create: an empty one left behind after Undo is removed again
  journal = { kind, at: new Date().toISOString(), steps: [], absent: ["enabledPlugins", "extraKnownMarketplaces"].filter((k) => !(k in o0)), newFiles: pluginLists().filter((f) => !existsSync(f)) }; saveJ();
  // QJ-11: an enabledPlugins that is not an object (a text, a list, null) counts as absent — set aside, journaled so Undo restores it
  if ("enabledPlugins" in o0 && !isObj(o0.enabledPlugins)) { push({ type: "key", key: "enabledPlugins", had: true, before: o0.enabledPlugins }); setSettingsKey(settingsFile(), "enabledPlugins", undefined); }
  let rec = installRecord(CFG); if (rec === "unknown") throw new Stop("unknown-format", pre.text);
  const mkt = marketplaceState(CFG);
  if ((!rec || mkt !== "ok") && !(await online())) throw new Stop("offline", "Claude HUD could not be downloaded (its download source could not be reached). APAD tries again the next time it starts.");
  // prerequisite 1: a Claude Code new enough for the plugin — updated with its own updater
  const v = claudeVersion();
  if (v.length && older(v, ver(HUD_MIN_CLAUDE))) {
    say(`Claude Code ${v.join(".")} is older than Claude HUD needs (${HUD_MIN_CLAUDE}). Updating Claude Code first…`);
    claude("update");
    const v2 = claudeVersion();
    if (older(v2, ver(HUD_MIN_CLAUDE))) throw new Stop("old-claude", `Claude HUD needs Claude Code ${HUD_MIN_CLAUDE} or newer; this computer has ${v2.join(".") || v.join(".")}, and its update did not finish (no permission, or no internet connection). APAD tries again tomorrow; Try again (in Claude HUD…) does it now.`);
  }
  // the marketplace: jarrodwatts/claude-hud, following its newest version
  if (mkt === "foreign" || mkt === "pinned") {
    const old = JSON.parse(readFileSync(join(CFG, "plugins", "known_marketplaces.json"), "utf8"))[HUD_MKT]?.source;
    say(mkt === "pinned" ? "Letting Claude HUD follow its newest version again…" : "Replacing the other download source of Claude HUD with its original public source…");
    if (!claude("plugin", "marketplace", "remove", HUD_MKT).ok) throw new Stop("failed", "Claude Code could not remove the other Claude HUD source. Nothing else was changed.");
    push({ type: "mkt-removed", source: old, hadPlugin: !!rec }); rec = null;
  }
  if (marketplaceState(CFG) !== "ok") {
    say("Adding Claude HUD's public source (jarrodwatts/claude-hud) to Claude Code…");
    const src = hasGit() ? HUD_REPO : await noGitCopy();
    if (!hasGit()) say("(Git is not installed, so APAD downloaded Claude HUD's current files over HTTPS into Claude Code's own plugins folder.)");
    if (!claude("plugin", "marketplace", "add", src, "--scope", "user").ok || marketplaceState(CFG) !== "ok") throw new Stop("failed", "Claude Code could not add Claude HUD's source. Nothing else was changed.");
    push({ type: "mkt-added" });
  }
  // the plugin, user scope, enabled
  rec = installRecord(CFG) as any;
  if (!rec) {
    say("Installing the newest Claude HUD…");
    if (!claude("plugin", "install", HUD_ID, "--scope", "user").ok || !installRecord(CFG)) throw new Stop("failed", "Claude Code could not install Claude HUD. What APAD changed was put back.");
    push({ type: "plugin-installed" }); rec = installRecord(CFG) as any;
  }
  if (readSettings().enabledPlugins?.[HUD_ID] !== true) {
    say("Turning the Claude HUD plugin on…");
    const before = readSettings().enabledPlugins?.[HUD_ID];
    const r = claude("plugin", "enable", HUD_ID, "--scope", "user");
    if (readSettings().enabledPlugins?.[HUD_ID] !== true) { // the CLI said no (or is old): the one key, journaled
      const cur = readSettings().enabledPlugins, ep = { ...(isObj(cur) ? cur : {}), [HUD_ID]: true };
      push({ type: "key", key: "enabledPlugins", had: "enabledPlugins" in readSettings(), before: readSettings().enabledPlugins });
      setSettingsKey(settingsFile(), "enabledPlugins", ep);
    } else if (r.ok) push({ type: "plugin-enabled", before: before ?? null });
  }
  // prerequisite 2: a program of this computer that runs this version (never APAD's own Bun, never a path inside the
  // APAD folder); none → the current Node.js LTS for this user only (official build, checksum verified)
  let rt = runtimesFor(rec!.path, findRuntimes(APAD_DIR, env))[0];
  if (!rt) rt = await ensureNode();
  // default options: the HUD's option files set aside (kept for Undo)
  for (const f of optionFiles(CFG)) if (existsSync(f)) {
    const to = join(H, "options", `${Date.now()}-${basename(f)}`); mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    say(`Setting Claude HUD's display options back to its defaults (your file ${basename(f)} is kept for Undo)…`);
    copyFileSync(f, to); rmSync(f); push({ type: "moved", from: f, to });
  }
  // the status line, built by the plugin's own setup (read-only inspect), written key by key
  const shell = statusShell(env), cmd = setupCommand(rec!.path, rt, CFG, shell, env);
  const why = cmd ? undefined : setupProblem(rec!.path, rt, CFG, shell);
  if (why) throw new Stop("unsafe-path", `${why} What APAD changed was put back.`); // QJ-09
  if (!cmd) throw new Stop("failed", "Claude HUD's own setup did not answer, so the status line was not changed. What APAD changed was put back.");
  const cfgInApad = inside(real(CFG) ?? CFG, real(APAD_DIR) ?? APAD_DIR);
  if (!cfgInApad && cmd.replace(/\\/g, "/").includes(APAD_DIR.replace(/\\/g, "/"))) throw new Stop("failed", "Claude HUD's status line would point into the APAD folder, so it was not changed. What APAD changed was put back.");
  say("Setting Claude HUD as Claude Code's status line…");
  fileStep(launcherPath(CFG), readFileSync(launcherSource(rec!.path)));
  if (shell === "gitbash") fileStep(join(dirname(launcherPath(CFG)), "statusline.cmd"), `@echo off\r\n"${rt}" "%~dp0statusline.mjs"\r\n`);
  const s = readSettings();
  push({ type: "key", key: "statusLine", had: "statusLine" in s, before: s.statusLine });
  setSettingsKey(settingsFile(), "statusLine", { type: "command", command: cmd });
  journal.wrote = { statusLine: cmd };
  journal.finished = true; saveJ();
  const c = readChoice(STATE); delete c.off; delete c.leave; delete c.lastFail; saveChoice(c);
  const post = probeHud({ cfgDir: CFG, apadDir: APAD_DIR, stateDir: STATE, claudeUsable: true, env });
  say(post.state === "ok" ? "Claude HUD is installed and set up. New sessions show it." : `Done, but APAD's check says: ${post.text}`);
}

/** Put back what the journal's steps changed, newest first. */
function reverse(j: J) {
  for (const s of [...j.steps].reverse()) {
    try {
      if (s.type === "key") { setSettingsKey(settingsFile(), s.key, s.had ? s.before : undefined); }
      else if (s.type === "file") { if (s.before === null) rmSync(s.path, { force: true }); else writeFileSync(s.path, Buffer.from(s.before, "base64")); }
      else if (s.type === "moved") { if (existsSync(s.to) && !existsSync(s.from)) { mkdirSync(dirname(s.from), { recursive: true }); copyFileSync(s.to, s.from); rmSync(s.to); } }
      else if (s.type === "created" || s.type === "dir") rmSync(s.path, { recursive: true, force: true });
      else if (s.type === "plugin-installed") claude("plugin", "uninstall", HUD_ID, "--scope", "user");
      else if (s.type === "plugin-enabled") { if (s.before === false) claude("plugin", "disable", HUD_ID, "--scope", "user"); }
      else if (s.type === "mkt-added") claude("plugin", "marketplace", "remove", HUD_MKT);
      else if (s.type === "mkt-removed" && s.source) {
        const src = s.source.source === "github" ? `${s.source.repo}${s.source.ref ? "#" + s.source.ref : ""}` : s.source.url ?? s.source.path;
        if (src && claude("plugin", "marketplace", "add", src, "--scope", "user").ok && s.hadPlugin) claude("plugin", "install", HUD_ID, "--scope", "user");
      }
      else if (s.type === "note") say(s.text + ".");
    } catch (e) { say(`One change could not be put back: ${(e as Error).message.split("\n")[0]}`); }
  }
  for (const k of j.absent ?? []) { const v = readSettings()?.[k]; if (v && typeof v === "object" && !Object.keys(v).length) try { setSettingsKey(settingsFile(), k, undefined); } catch {} }
  for (const f of j.newFiles ?? []) { // QJ-11: a plugin list file this run created, now empty → removed
    let v: any; try { v = JSON.parse(readFileSync(f, "utf8")); } catch { continue; }
    const lists = isObj(v) ? (isObj(v.plugins) ? v.plugins : Object.fromEntries(Object.entries(v).filter(([k]) => k !== "version"))) : v;
    if ((Array.isArray(lists) && !lists.length) || (isObj(lists) && !Object.keys(lists).length)) rmSync(f, { force: true });
  }
}

async function main(): Promise<number> {
  // QJ-10/11: install acts only when the probe says so (install, or the same situation after Undo / a failure); in any other
  // state — the owner's own status line, an odd one, organisation settings, unreadable settings — it refuses with the
  // probe's own plain text, before anything is written
  if (action === "install") { const p = probeHud({ cfgDir: CFG, apadDir: APAD_DIR, stateDir: STATE, claudeUsable: true, env }); if (!p.installable) { say(p.text); return 1; } }
  mkdirSync(H, { recursive: true, mode: 0o700 });
  if (action === "install" || action === "adjust") {
    if (action === "adjust" && arg("--plan")) {
      const p = probeHud({ cfgDir: CFG, apadDir: APAD_DIR, stateDir: STATE, claudeUsable: true, env });
      if (p.plan !== arg("--plan")) { say("The situation changed. Please look at the changes again."); return 1; }
    }
    say(action === "install" ? "Installing Claude HUD (the status bar that shows your usage) for your Claude Code…" : "Adjusting Claude HUD to the APAD standard…");
    try { await apply(action); return 0; }
    catch (e) {
      const code = e instanceof Stop ? e.code : "failed", text = e instanceof Stop ? e.message : `Setting up Claude HUD stopped (${(e as Error).message.split("\n")[0]}). What APAD changed was put back.`;
      if (journal?.steps.length) reverse(journal);
      rmSync(join(H, "journal.json"), { force: true });
      const c = readChoice(STATE); c.lastFail = { code, at: new Date().toISOString(), text }; saveChoice(c);
      say(text); return 1;
    }
  }
  if (action === "undo") {
    const j = readHudJournal(STATE) as J | null;
    if (!j?.finished || j.undone) { say("There is no Claude HUD change to undo."); return 1; }
    say("Putting back what APAD's last Claude HUD change replaced…");
    const cur = readSettings().statusLine?.command;
    if (j.wrote?.statusLine && cur !== j.wrote.statusLine) say("The status line was changed again after APAD's change; it is put back to what it was before APAD's change.");
    reverse(j);
    j.undone = true; writeJson(join(H, `journal-undone-${Date.now()}.json`), j); rmSync(join(H, "journal.json"), { force: true });
    const c = readChoice(STATE); if (j.kind === "install") c.off = true; delete c.leave; saveChoice(c);
    say(j.kind === "install" ? "Claude HUD was removed again. APAD does not install it by itself any more; Health offers it." : "The earlier Claude HUD setup is back.");
    return 0;
  }
  if (action === "update") { // quiet, at most once a day, only when everything is set up: the newest version
    const c = readChoice(STATE); c.lastUpdate = new Date().toISOString(); saveChoice(c);
    if (!(await online())) return 0;
    if (existsSync(noGitSource(CFG)) && !hasGit()) { try { await noGitCopy(false); } catch { return 0; } }
    claude("plugin", "marketplace", "update", HUD_MKT); claude("plugin", "update", HUD_ID, "--scope", "user");
    return 0;
  }
  say("usage: bun server/hud-cli.ts install|adjust|undo|update --config <file> --state <dir> [--plan <id>]"); return 2;
}
if (import.meta.main) process.exit(await main());
