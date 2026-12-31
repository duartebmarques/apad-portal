// bun tools/real-usage-check.ts <APAD folder> — D74e release check: the REAL `claude -p /usage`, asked the way an
// installed copy started by double-click asks it: that folder's own server in the background (--daemon), started
// with a desktop launch's environment (no terminal variables, a short system PATH), its own settings and state in
// a temp folder. Twice: with Claude Code's own sign-in, and with a portable sign-in token (oauth_token, a
// stand-in value: Claude Code answers such a sign-in with its cost summary, D74b). Each must end with plan numbers
// (state ok). Free: `/usage` makes no model request. Exit 0 = both ok; prints one line per case.
import "./help";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf, stopIfInstalled } from "../server/os";
import { startTestServer } from "./test-server";
await quietNetSelf({ internet: true }); // D109: started directly, it moves into the private test network itself

const WIN = process.platform === "win32";
const dir = resolve(process.argv[2] ?? join(import.meta.dir, ".."));
await stopIfInstalled(dir); // D126
const base = mkdtempSync(join(tmpdir(), "apad-usage-check-"));
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const free = () => { const s = Bun.serve({ port: 0, fetch: () => new Response("") }); const p = s.port; s.stop(true); return p; };
// a desktop launch: the session's basics only; Windows keeps its own (Explorer's environment is the user's)
const desktopEnv = (): Record<string, string> => {
  if (WIN) { const e = { ...process.env } as Record<string, string>; for (const k of Object.keys(e)) if (/^(ANTHROPIC_|CLAUDE_CODE_OAUTH|CLAUDECODE|CLAUDE_CODE_)/i.test(k)) delete e[k]; return e; }
  const e: Record<string, string> = { HOME: process.env.HOME || homedir(), PATH: "/usr/local/bin:/usr/bin:/bin" };
  for (const k of ["USER", "LOGNAME", "LANG", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]) if (process.env[k]) e[k] = process.env[k]!;
  return e;
};
async function one(name: string, extra: string): Promise<boolean> {
  const st = join(base, name), cfg = join(base, `${name}.md`);
  mkdirSync(st, { recursive: true });
  writeFileSync(cfg, `## Portal\n- port: ${free()}\n## Projects\n- root: ${join(base, "projects")}\n${extra}`);
  const env = { ...desktopEnv(), APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_NATIVE_GAP_MS: "0", APAD_NATIVE_TICK_MS: "500000" };
  let p: Bun.Subprocess | null = null;
  let ok = false, why = "server did not start";
  try {
    const s = await startTestServer({ apad: dir, config: cfg, state: st, env, args: ["--daemon"], cwd: base, onProc: (x) => { p = x; } }).catch((e) => { why = (e as Error).message; return null; }), url = s?.url ?? "";
    if (url) {
      const tok = decodeURIComponent(url.split("token=")[1] ?? ""), b = url.replace(/\/\?.*$/, ""), H = { "x-apad-token": tok };
      await fetch(`${b}/api/usage/refresh`, { method: "POST", headers: H });
      const t0 = Date.now(); let n: any = {};
      while (Date.now() - t0 < 90000) { await Bun.sleep(500); n = ((await (await fetch(`${b}/api/usage`, { headers: H })).json()) as any).native ?? {}; if (n.state && n.state !== "running" && n.state !== "idle") break; }
      ok = n.state === "ok"; why = `${n.state}${n.why ? `: ${n.why}` : ""}`;
    }
  } catch (e) { why = (e as Error).message; }
  finally { const q = p as Bun.Subprocess | null; try { q?.kill(); } catch {} if (q) await Promise.race([q.exited, Bun.sleep(5000)]); }
  console.log(`${ok ? "ok  " : "FAIL"} real /usage from a double-click-started copy, ${name}: ${why}`);
  return ok;
}
mkdirSync(join(base, "projects"), { recursive: true });
const own = await one("own sign-in", "");
const token = await one("portable token", `## Claude\n- oauth_token: ${["sk", "ant", "oat01", "x".repeat(40)].join("-")}\n`); // a stand-in value (never a real token)
try { rmSync(base, { recursive: true, force: true }); } catch {}
// Claude Code keeps an entry per working folder in its own projects folder; the probe ran in this check's temp
// folders, so their entries go too, when they hold nothing but empty folders (Claude Code's own naming: every
// character other than a letter or digit becomes "-")
{ const { existsSync, readdirSync, statSync } = await import("node:fs");
  const projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  const onlyEmptyDirs = (d: string): boolean => readdirSync(d).every((n) => { const q = join(d, n); return statSync(q).isDirectory() && onlyEmptyDirs(q); });
  const mine = base.replace(/[^a-zA-Z0-9]/g, "-");
  try { for (const n of readdirSync(projects)) { const d = join(projects, n); if (n.startsWith(mine) && existsSync(d) && onlyEmptyDirs(d)) rmSync(d, { recursive: true, force: true }); } } catch {} }
process.exit(own && token ? 0 : 1);
