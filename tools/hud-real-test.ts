// bun tools/hud-real-test.ts [-v] — one real end-to-end run of the Claude HUD install (SPEC R14) with the REAL Claude
// Code and the real plugin from GitHub, into a TEMPORARY Claude login folder (never the real one; HOME is a temp folder
// too). Needs internet; no sign-in, no model request. Install → the probe says OK → the status line command prints the
// HUD → Undo → Claude Code's settings exactly as before → the temp folders removed. Not part of the selftest (network).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const WIN = process.platform === "win32";
const APAD_DIR = resolve(import.meta.dir, "..");
const verbose = process.argv.includes("-v");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} hud-real: ${name}${!ok || verbose ? ` — ${detail.slice(0, 1500)}` : ""}`); };
const claude = Bun.which("claude") ?? join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".local", "bin", "claude" + (WIN ? ".exe" : ""));
if (!existsSync(claude)) { console.log("hud-real: SKIP — Claude Code is not installed on this computer"); process.exit(0); }
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-hud-real-")));
const CFG = join(base, "claude"), STATE = join(base, "state"), HOME = join(base, "home"), conf = join(base, "APAD.config.md");
for (const d of [CFG, STATE, HOME]) mkdirSync(d, { recursive: true });
writeFileSync(join(CFG, "settings.json"), JSON.stringify({ theme: "dark" }, null, 2));
writeFileSync(conf, `## Claude\n- command: "${claude}"\n- config_dir: ${CFG}\n`);
const env: Record<string, string> = { ...process.env as any, HOME, USERPROFILE: HOME, APAD_HUD_MANAGED: "" };
delete env.CLAUDE_CONFIG_DIR;
const cli = async (action: string) => {
  const p = Bun.spawn([process.execPath, join(APAD_DIR, "server", "hud-cli.ts"), action, "--config", conf, "--state", STATE], { env: env as any, stdout: "pipe", stderr: "pipe" });
  const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code: p.exitCode, out: o + e };
};
try {
  const H = await import("../server/hud");
  const probe = () => H.probeHud({ cfgDir: CFG, apadDir: APAD_DIR, stateDir: STATE, claudeUsable: true, env });
  check("a fresh login folder → INSTALL", probe().state === "install", JSON.stringify(probe()));
  const t = Date.now(), i = await cli("install"), p = probe();
  check(`install with the real Claude Code and the real plugin → OK (${Math.round((Date.now() - t) / 1000)} s)`, i.code === 0 && p.state === "ok", i.out + JSON.stringify(p));
  const s = JSON.parse(readFileSync(join(CFG, "settings.json"), "utf8"));
  check("settings: plugin enabled at user scope, status line set, other keys kept, nothing points into the APAD folder", s.theme === "dark" && s.enabledPlugins?.["claude-hud@claude-hud"] === true && typeof s.statusLine?.command === "string" && !s.statusLine.command.includes(APAD_DIR), JSON.stringify(s));
  // the status line the way Claude Code runs it, with the sample input of the plugin's own setup
  const sample = JSON.stringify({ model: { display_name: "Opus" }, context_window: { used_percentage: 12, context_window_size: 200000 } });
  const sh = WIN ? (H.statusShell(env) === "gitbash" ? [join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe"), "-c"] : ["powershell.exe", "-NoProfile", "-Command"]) : ["sh", "-c"];
  const r = Bun.spawnSync([...sh, s.statusLine?.command ?? "false"], { stdin: new TextEncoder().encode(sample), env: { ...env, CLAUDE_CONFIG_DIR: CFG, COLUMNS: "120" } as any, stdout: "pipe", stderr: "pipe", timeout: 30000 });
  const out = r.stdout.toString();
  check("the status line prints the HUD (not blank, no error)", r.exitCode === 0 && out.trim().length > 0 && !/\[claude-hud\] (Error|Initializing)/.test(out), JSON.stringify(out.slice(0, 400)) + r.stderr.toString().slice(0, 300));
  const u = await cli("undo"), s2 = JSON.parse(readFileSync(join(CFG, "settings.json"), "utf8"));
  check("Undo: Claude Code's settings exactly as before; APAD does not reinstall by itself", u.code === 0 && JSON.stringify(s2) === JSON.stringify({ theme: "dark" }) && probe().reasons[0] === "choice", u.out + JSON.stringify(s2));
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally { for (let i = 0; i < 10; i++) { try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(500); } } }
const bad = results.filter((x) => !x).length;
console.log(`hud-real-test: ${results.length - bad}/${results.length} ok`);
process.exit(bad ? 1 : 0);
