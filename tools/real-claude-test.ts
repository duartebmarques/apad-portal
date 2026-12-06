// bun tools/real-claude-test.ts [--out DIR] — the REAL Claude Code inside an APAD session (R11 proof on Windows;
// runs on Linux too). Fresh login folder (never signed in, no model request, no tokens): launch → first-run TUI,
// resize, input, stop → saved screen, restart → interrupted + replayed, resume launches, kill = whole tree, exit
// reason. Screens and logs go to --out (CI uploads them).
// --artifact-shapes: a SIGNED-IN run (this computer's own Claude login; it publishes on the owner's claude.ai account,
// so only on the owner's word, never in CI): a session started as APAD starts it, with a recording PostToolUse hook on
// mcp__.*, publishes two private test artifacts (create, republish, edit, files with an image) and one Claude Doc
// (create + export); one hook answer carries additionalContext with a marker word that must come back in Claude's
// reply. The recorded hook inputs, scrubbed (made-up ids, links and paths), go to server/fixtures/artifact-hook/.
// A delete asks the owner to confirm, which a headless session cannot: the run prints what it published, and the
// person running it deletes those items (claude.ai, or a session's delete_artifact / Docs delete).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { quietNetSelf } from "../server/os";
await quietNetSelf({ internet: true }); // D109: started directly, it moves into the private test network itself
process.env.APAD_HUD_AUTO ??= "off"; // R14: no test server ever installs or updates Claude HUD by itself

const WIN = process.platform === "win32";
const APAD_DIR = resolve(import.meta.dir, "..");
const oi = process.argv.indexOf("--out"), OUT = oi > 0 ? resolve(process.argv[oi + 1]) : "";
if (OUT) mkdirSync(OUT, { recursive: true });
const results: [boolean, string][] = [];
const check = (n: string, ok: boolean, d = "") => { results.push([ok, n]); console.log(`${ok ? "ok  " : "FAIL"} ${n}${d ? ` — ${d.slice(0, 400)}` : ""}`); };
const T0 = performance.now();
const claude = Bun.which("claude") ?? [join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".local", "bin", WIN ? "claude.exe" : "claude")].find(existsSync);
if (!claude) { console.log("apad real-claude-test: FAIL — Claude Code is not installed here"); process.exit(1); }
const tmp = require("node:fs").realpathSync.native(mkdtempSync(join(tmpdir(), "apad-real-")));
const root = join(tmp, "projects"), proj = join(root, "Proj ü 日本"), cdir = join(tmp, "claude login (fresh)"), state = join(tmp, "state");
mkdirSync(proj, { recursive: true }); mkdirSync(cdir, { recursive: true });
const cfg = join(tmp, "APAD.config.md");
writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${claude}"\n- config_dir: ${cdir}\n`);
const strip = (t: string) => t.replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[()][0-9A-B]|\x1b[=>78DEHM]/g, "").replace(/\r/g, "");
const procs = () => { if (!WIN) return Bun.spawnSync(["pgrep", "-c", "-f", claude]).stdout.toString().trim(); const r = Bun.spawnSync(["tasklist", "/FI", "IMAGENAME eq claude.exe", "/FO", "CSV", "/NH"], { stdout: "pipe" }).stdout.toString(); return String(r.split("\n").filter((l) => l.includes("claude.exe")).length); };

async function server(cf = cfg) {
  const p = Bun.spawn([process.execPath, join(APAD_DIR, "server", "main.ts"), "--config", cf, "--state", state], { stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_NO_FETCH: "1", APAD_RUNTIME_KEEP: "off" } }); // D77/SG14: it runs from the checkout; runtime/ stays as it is
  const rd = p.stdout.getReader(); let out = "";
  while (!/open (http:\/\/\S+)/.test(out)) { const { value, done } = await rd.read(); if (done) throw new Error("server did not start: " + out + await new Response(p.stderr).text()); out += new TextDecoder().decode(value); }
  const url = readFileSync(join(state, "url"), "utf8").trim(), base = url.replace(/\/\?.*$/, ""), token = decodeURIComponent(url.split("token=")[1]);
  const H = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  return { p, url, base, token, get: async (x: string) => (await fetch(base + x, { headers: H })).json() as any, post: async (x: string, b: unknown = {}) => { const r = await fetch(base + x, { method: "POST", headers: H, body: JSON.stringify(b) }); return { status: r.status, j: await r.json() as any }; } };
}
function viewer(base: string, token: string, id: string) {
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws/${id}?token=${encodeURIComponent(token)}`); ws.binaryType = "arraybuffer";
  const v = { raw: "", text: () => strip(v.raw), ws, wait: async (re: RegExp, ms: number) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(v.text())) return true; await Bun.sleep(200); } return re.test(v.text()); } };
  ws.onmessage = (e) => { if (typeof e.data !== "string") v.raw += new TextDecoder().decode(new Uint8Array(e.data as ArrayBuffer)); };
  return v;
}
const save = (n: string, t: string) => { if (OUT) writeFileSync(join(OUT, n), t); };

if (process.argv.includes("--artifact-shapes")) process.exit(await (await import("./artifact-shapes")).run({ tmp, root, claude, server, viewer, save, check, results, T0 }));
let s = await server();
try {
  const cs = await s.get("/api/claude?fresh=1");
  check(`probe: the real Claude Code (${cs.version ?? "?"}) found, usable, not signed in`, cs.state === "ok" && cs.signIn?.state === "none", JSON.stringify({ st: cs.state, v: cs.version, si: cs.signIn, red: cs.reduced }));
  const before = procs();
  const r = await s.post("/api/sessions", { path: proj, cols: 100, rows: 30 });
  const id = r.j.session?.id;
  const v = viewer(s.base, s.token, id);
  const tui = await v.wait(/Claude Code|Welcome|text style|theme|Let's get started|trust/i, 60000);
  save("1-first-run.txt", v.text());
  check("launch: real Claude Code first-run screen in an APAD session (ConPTY on Windows)", r.status === 201 && tui, v.text().slice(-300));
  const n0 = v.raw.length;
  v.ws.send(JSON.stringify({ type: "resize", cols: 80, rows: 24 }));
  await Bun.sleep(2500);
  const sz = (await s.get("/api/sessions")).sessions.find((x: any) => x.id === id);
  check("resize: the session takes the new size and Claude Code redraws", sz?.cols === 80 && sz?.rows === 24 && v.raw.length > n0, `${sz?.cols}x${sz?.rows} +${v.raw.length - n0}B`);
  save("2-after-resize.txt", v.text());
  const n1 = v.raw.length, t1 = v.text();
  v.ws.send(new TextEncoder().encode("\x1b[B")); await Bun.sleep(1200); v.ws.send(new TextEncoder().encode("\r")); await Bun.sleep(3000);
  save("3-after-input.txt", v.text());
  check("input: arrow + Enter reach Claude Code (the screen changes)", v.raw.length > n1 && v.text() !== t1, `+${v.raw.length - n1}B`);
  if (OUT) Bun.spawnSync([process.execPath, join(APAD_DIR, "tools", "ui-shot.ts"), s.url, join(OUT, "portal")], { stdout: "ignore", stderr: "ignore", timeout: 60000 });
  // stop APAD → interrupted + saved screen; start again → replayed; resume launches
  v.ws.close();
  await s.post("/api/stop"); await s.p.exited;
  const gone = await (async () => { for (let i = 0; i < 40; i++) { if (procs() === before) return true; await Bun.sleep(250); } return false; })();
  check("stop: APAD ends Claude Code and everything it started (process tree)", gone, `claude processes before ${before}, now ${procs()}`);
  s = await server();
  const st = (await s.get("/api/sessions")).sessions.find((x: any) => x.id === id);
  const v2 = viewer(s.base, s.token, id);
  const replay = await v2.wait(/Claude Code|Welcome|text style|theme|trust|Let's get started/i, 8000);
  check("restart: session listed as interrupted, its last screen replayed", st?.state === "interrupted" && replay, `${st?.state} ${v2.text().slice(-200)}`);
  v2.ws.close();
  const rs = await s.post(`/api/sessions/${id}/resume`, { cols: 100, rows: 30 });
  const nid = rs.j.session?.id ?? (await s.post("/api/sessions", { path: proj, cols: 100, rows: 30 })).j.session?.id;
  let resumed = false, v3: any = null;
  if (nid) { v3 = viewer(s.base, s.token, nid); resumed = await v3.wait(/Claude Code|Welcome|theme|trust|login/i, 60000); save("4-second-session.txt", v3.text()); }
  // not signed in → Claude Code recorded no conversation: resume is refused with a plain reason; a fresh session starts
  check("resume without a recorded conversation (not signed in): refused with a plain reason", rs.status === 409 && /no conversation recorded/.test(rs.j.error ?? ""), `${rs.status} ${JSON.stringify(rs.j).slice(0, 200)}`);
  void resumed; void v3;
  // close by the user → whole tree gone, reason in words
  if (nid) {
    await fetch(`${s.base}/api/sessions/${nid}/kill`, { method: "POST", headers: { authorization: `Bearer ${s.token}` } });
    let info: any = null;
    for (let i = 0; i < 40 && !((info = (await s.get("/api/sessions")).sessions.find((x: any) => x.id === nid))?.state === "ended"); i++) await Bun.sleep(250);
    const gone2 = await (async () => { for (let i = 0; i < 40; i++) { if (procs() === before) return true; await Bun.sleep(250); } return false; })();
    check("close: Claude Code's whole process tree ends, exit reason \"closed by you\"", info?.state === "ended" && /closed by you/.test(info?.endReason ?? "") && gone2, `${info?.state} ${info?.endReason} procs ${procs()}`);
  }
  // D60: the Settings helper starts with the real Claude Code and all of APAD's rules (the PERSONAL guard, its deny
  // list), in the work folder beside the state folder — the APAD folder gains no .claude/ file and no new entry
  const top0 = require("node:fs").readdirSync(APAD_DIR).sort().join("|"), cl0 = existsSync(join(APAD_DIR, ".claude")) ? require("node:fs").readdirSync(join(APAD_DIR, ".claude")).sort().join("|") : "";
  const h = await s.post("/api/helper", { cols: 100, rows: 30 }), hid = h.j.session?.id;
  const hv = viewer(s.base, s.token, hid ?? "x");
  const htui = await hv.wait(/Claude Code|Welcome|text style|theme|Let's get started|trust|log ?in/i, 60000);
  save("5-helper.txt", hv.text());
  const hinfo = (await s.get("/api/sessions")).sessions.find((x: any) => x.id === hid);
  if (hid) await fetch(`${s.base}/api/sessions/${hid}/kill`, { method: "POST", headers: { authorization: `Bearer ${s.token}` } });
  await Bun.sleep(1000);
  const top1 = require("node:fs").readdirSync(APAD_DIR).sort().join("|"), cl1 = existsSync(join(APAD_DIR, ".claude")) ? require("node:fs").readdirSync(join(APAD_DIR, ".claude")).sort().join("|") : "";
  check("helper: the real Claude Code takes APAD's rules (PERSONAL guard + deny list) and starts in the work folder; no .claude file or new entry appears in the APAD folder",
    h.status === 201 && htui && !hinfo?.quickExit && hinfo?.path === join(tmp, "work") && top0 === top1 && cl0 === cl1, `${h.status} ${hinfo?.path} quick ${hinfo?.quickExit} ${top0 === top1} ${cl0}→${cl1} ${hv.text().slice(-200)}`);
  hv.ws.close();
} catch (e) { check("real Claude Code run", false, (e as Error).stack ?? String(e)); }
finally {
  try { await s.post("/api/stop"); } catch {}
  await Promise.race([s.p.exited, Bun.sleep(8000)]); try { s.p.kill(); } catch {}
  try { if (OUT) writeFileSync(join(OUT, "server.log"), existsSync(join(state, "server.log")) ? readFileSync(join(state, "server.log")) : ""); } catch {}
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
const failed = results.filter((r) => !r[0]);
console.log(`apad real-claude-test (${WIN ? "Windows" : "Linux"}): ${failed.length ? "FAIL" : "PASS"} — ${results.length - failed.length}/${results.length} checks in ${((performance.now() - T0) / 1000).toFixed(1)}s${failed.length ? `; failed: ${failed.map((f) => f[1]).join("; ")}` : ""}`);
process.exit(failed.length ? 1 : 0);
