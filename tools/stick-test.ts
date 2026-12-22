// bun tools/stick-test.ts [-v] [--keep] — "Check that a copy works elsewhere" in TypeScript (D60; the portal task
// runs it on Windows, where tools/stick-test.sh cannot run; it works on Linux too). Makes a program-only copy with Bun
// by the portal's own Make a copy… code into a temp path with spaces and non-ASCII characters, starts it with another
// home folder and a bare PATH, checks UI + API from the copy, stops it and removes everything. One verdict line.
import { CAP_MS } from "./wait";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const WIN = process.platform === "win32", SRC = resolve(import.meta.dir, ".."), V = process.argv.includes("-v");
const results: [boolean, string][] = [];
const check = (n: string, ok: boolean, d = "") => { results.push([ok, n]); if (V || !ok) console.log(`${ok ? "ok  " : "FAIL"} ${n}${d && !ok ? ` — ${d.slice(0, 300)}` : ""}`); };
const T = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-stick-")));
const C = join(T, "my stick ü", "APAD copy"), H = join(T, "other home");
mkdirSync(join(H, "Projects", "demo"), { recursive: true });
const bunName = WIN ? "bun.exe" : "bun";
const env: Record<string, string> = { APAD_TEST: "1", APAD_HUD_AUTO: "off", HOME: H, USERPROFILE: H, PATH: WIN ? `${process.env.SystemRoot ?? "C:\\Windows"}\\System32;${process.env.SystemRoot ?? "C:\\Windows"}` : "/usr/bin:/bin", LANG: "C.UTF-8", APAD_NO_FETCH: "1",
  ...(WIN ? { SystemRoot: process.env.SystemRoot ?? "C:\\Windows", TEMP: process.env.TEMP ?? T, TMP: process.env.TMP ?? T, APPDATA: join(H, "AppData", "Roaming"), LOCALAPPDATA: join(H, "AppData", "Local") } : {}) };
const cli = (...a: string[]) => { const r = Bun.spawnSync([join(C, "runtime", bunName), join(C, "server", "cli.ts"), ...a], { cwd: T, env, stdout: "pipe", stderr: "pipe", timeout: CAP_MS }); return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() }; };
try {
  const { makeCopy } = await import(join(SRC, "server", "copy.ts"));
  const r = makeCopy(C, { bun: true });
  const lk = Bun.spawnSync([process.execPath, join(SRC, "tools", "leak-check.ts"), "--tree", C], { stdout: "pipe", stderr: "pipe" });
  check("Share APAD without my data (D77): program, manifest and the runtime as this folder has it; no PERSONAL, no playbook; the leak check passes on it", r.ok && existsSync(join(C, "runtime", bunName)) && existsSync(join(C, "runtime", "versions.json")) && existsSync(join(C, "program-manifest.json")) && !existsSync(join(C, "PERSONAL")) && !existsSync(join(C, "agentic-pipeline-playbook")) && lk.exitCode === 0, JSON.stringify(r) + lk.stdout.toString().slice(-200));
  const port = (() => { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); const p = s.port; s.stop(true); return p; })();
  mkdirSync(join(C, "PERSONAL"), { recursive: true });
  writeFileSync(join(C, "PERSONAL", "APAD.config.md"), `## Portal\n- port: ${port}\n## Projects\n- root: ${join(H, "Projects")}\n`);
  const st = cli("start", "-d");
  check("the copy starts on its own Bun with another home folder and a bare PATH", st.code === 0 && /started in background/.test(st.out), st.out.replace(/token=\S+/, "token=…"));
  const tok = (() => { try { return readFileSync(join(C, "PERSONAL", "state", "token"), "utf8").trim(); } catch { return ""; } })();
  let ui = 0, projects = "";
  try { ui = (await fetch(`http://127.0.0.1:${port}/`)).status; projects = await (await fetch(`http://127.0.0.1:${port}/api/projects`, { headers: { authorization: `Bearer ${tok}` } })).text(); } catch {}
  check("UI served from the copy", ui === 200, String(ui));
  check("API with the copy's own token lists the other home's projects", /"name":"demo"/.test(projects), projects.slice(0, 160));
  const sp = cli("stop");
  check("stopped, nothing left", sp.code === 0 && /stopped|not running/.test(sp.out), sp.out);
  // D77: a hand copy (the whole folder, PERSONAL included) with only this system's runtime starts and fills in the
  // other system's by itself (a stand-in for Bun's release download), records its version, and Health says so
  const { bunMirror, fakeBin } = await import(join(SRC, "tools", "bun-mirror.ts"));
  const C2 = join(T, "hand copy", "APAD"), other = WIN ? "bun" : "bun.exe";
  require("node:fs").cpSync(C, C2, { recursive: true }); rmSync(join(C2, "runtime", other), { force: true }); rmSync(join(C2, "runtime", "versions.json"), { force: true });
  const port2 = (() => { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); const p = s.port; s.stop(true); return p; })();
  writeFileSync(join(C2, "PERSONAL", "APAD.config.md"), `## Portal\n- port: ${port2}\n## Projects\n- root: ${join(H, "Projects")}\n`);
  const mir = bunMirror(fakeBin("stick-hybrid"));
  const st2 = Bun.spawnSync([join(C2, "runtime", bunName), join(C2, "server", "cli.ts"), "start", "-d"], { cwd: T, env: { ...env, APAD_BUN_BASE_URL: mir.url, APAD_RUNTIME_DELAY_MS: "0" }, stdout: "pipe", stderr: "pipe", timeout: CAP_MS });
  let filled = false; for (let i = 0; i < 900 && !filled; i++) { filled = existsSync(join(C2, "runtime", "versions.json")) && /stick-hybrid/.test(existsSync(join(C2, "runtime", other)) ? readFileSync(join(C2, "runtime", other)).subarray(0, 12).toString() : ""); if (!filled) await Bun.sleep(150); }
  let ver: any = {}; try { ver = JSON.parse(readFileSync(join(C2, "runtime", "versions.json"), "utf8")); } catch {}
  const tok2 = (() => { try { return readFileSync(join(C2, "PERSONAL", "state", "token"), "utf8").trim(); } catch { return ""; } })();
  let sys: any = null; try { sys = ((await (await fetch(`http://127.0.0.1:${port2}/api/health`, { headers: { authorization: `Bearer ${tok2}` } })).json()) as any).results.find((x: any) => x.name === "systems"); } catch {}
  mir.stop();
  Bun.spawnSync([join(C2, "runtime", bunName), join(C2, "server", "cli.ts"), "stop"], { cwd: T, env, stdout: "pipe", stderr: "pipe", timeout: CAP_MS });
  check("a hand copy with one runtime starts and fills in the other system's by itself (checksum verified, version recorded); Health: Ready for Linux and Windows", st2.exitCode === 0 && filled && !!ver[other] && ver[other] === ver[bunName] && sys?.ok === true && /Ready for Linux and Windows/.test(sys.detail), JSON.stringify({ code: st2.exitCode, filled, ver, sys, hits: mir.stats.paths.slice(0, 4) }));
} catch (e) { check("sticktest ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  if (existsSync(join(C, "PERSONAL", "state", "apad.pid"))) cli("stop");
  if (!process.argv.includes("--keep")) { try { rmSync(T, { recursive: true, force: true }); } catch {} }
}
const failed = results.filter((x) => !x[0]);
console.log(`apad sticktest (${WIN ? "Windows" : "Linux"}, TypeScript): ${failed.length ? "FAIL" : "PASS"} — ${results.length - failed.length}/${results.length} checks`);
process.exit(failed.length ? 1 : 0);
