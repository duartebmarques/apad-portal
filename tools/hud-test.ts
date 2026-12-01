// bun tools/hud-test.ts [-v] — the Claude HUD guarantee (SPEC R14, D61), headless, both systems, never the real
// Claude folder: a temporary Claude login folder (config_dir), a Claude Code stand-in that implements the plugin
// commands on that folder, a small stand-in plugin (its setup.mjs `inspect` and launcher), a local web server for the
// online check and the no-git archive. In the selftest as phase `hud`. Prints one line per check; exit 1 on a failure.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { testPort } from "./test-port";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const WIN = process.platform === "win32";
const APAD_DIR = resolve(import.meta.dir, "..");
const verbose = process.argv.includes("-v");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} hud: ${name}${!ok || verbose ? ` — ${detail.replace(/\s*\n\s*/g, " | ").slice(0, 900)}` : ""}`); }; // one line: the selftest reads it line by line
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const json = (f: string) => { try { return JSON.parse(read(f)); } catch { return undefined; } };
const until = async (f: () => boolean | Promise<boolean>, ms: number) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await Bun.sleep(150); } return !!(await f()); };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-hud-")));
process.env.APAD_TEST = "1"; process.env.APAD_HUD_MANAGED = ""; process.env.APAD_TEST_NODE_IS_BUN = "1"; process.env.APAD_TEST_SYSTEM_NODE_DIRS = ""; // the stand-in Node.js is Bun answering as Node // never the computer's own managed settings // nor its own Node.js
const SECRET = `sk-ant-oat01-fake-${"x".repeat(40)}`;

/** every file under a folder → sha256 (the read-only proof) */
function snap(dir: string, rel = "", out: Record<string, string> = {}) {
  if (!existsSync(join(dir, rel))) return out;
  for (const n of readdirSync(join(dir, rel))) { const r = rel ? `${rel}/${n}` : n, p = join(dir, ...r.split("/")); if (statSync(p).isDirectory()) snap(dir, r, out); else out[r] = createHash("sha256").update(readFileSync(p)).digest("hex"); }
  return out;
}
const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

// ---- the stand-in plugin sources (what the marketplace would bring): the current layout (hud.mjs install, Node.js
// 22.18+ only, like upstream since 0.15) and the older one (scripts/setup.mjs inspect, Bun or Node) ----
function plugin(dir: string, layout: "current" | "older") {
  mkdirSync(join(dir, ".claude-plugin"), { recursive: true }); mkdirSync(join(dir, "scripts"), { recursive: true });
  writeFileSync(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "claude-hud", version: "9.9.9" }));
  writeFileSync(join(dir, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "claude-hud", plugins: [{ name: "claude-hud", source: "./" }] }));
  writeFileSync(join(dir, "scripts", "statusline.mjs"), `console.log("[hud stand-in] line 1"); console.log("[hud stand-in] line 2");\n`);
  // like upstream: the command embeds the runtime that runs the setup, and the launcher in the login folder
  const build = `const q = (s) => "'" + s.replace(/'/g, "'\\\\''") + "'";
const command = (shell, launcher) => shell === "posix" ? q(process.execPath) + " " + q(launcher) : shell === "gitbash" ? 'exec "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/claude-hud/statusline.cmd"' : 'cmd.exe /d /s /c ""' + process.execPath + '" "' + launcher + '""';`;
  if (layout === "current") writeFileSync(join(dir, "hud.mjs"), `import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"; import { join } from "node:path";
${build}
const a = process.argv.slice(2), cfg = process.env.CLAUDE_CONFIG_DIR, shell = a[a.indexOf("--shell") + 1] || "posix", hud = join(cfg, "plugins", "claude-hud"), launcher = join(hud, "statusline.mjs");
if (a[0] === "install") { const f = join(cfg, "settings.json"), s = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}; mkdirSync(hud, { recursive: true }); copyFileSync(new URL("./scripts/statusline.mjs", import.meta.url), launcher); s.statusLine = { type: "command", command: command(shell, launcher) }; writeFileSync(f, JSON.stringify(s)); console.log(JSON.stringify({ command: s.statusLine.command })); }
`);
  else writeFileSync(join(dir, "scripts", "setup.mjs"), `import { join } from "node:path";
${build}
const a = process.argv.slice(2), shell = a[a.indexOf("--shell") + 1] || "posix", cfg = process.env.CLAUDE_CONFIG_DIR;
console.log(JSON.stringify({ command: command(shell, join(cfg, "plugins", "claude-hud", "statusline.mjs")), existing: "none" }, null, 2));
`);
}
const SRC = join(base, "plugin-src"), SRC_OLD = join(base, "plugin-src-older");
plugin(SRC, "current"); plugin(SRC_OLD, "older");

// ---- the Claude Code stand-in: --version / --help / auth / update / the plugin commands, on CLAUDE_CONFIG_DIR ----
const FAKE = join(base, "fake-claude.ts"), LOG = join(base, "claude-calls.log");
writeFileSync(FAKE, `import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const a = process.argv.slice(2), C = process.env.CLAUDE_CONFIG_DIR, VF = join(C ?? ".", ".fake-version");
appendFileSync(${JSON.stringify(LOG)}, a.join(" ") + "\\n");
const J = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const W = (f, v) => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, JSON.stringify(v, null, 2)); };
const S = join(C, "settings.json"), K = join(C, "plugins", "known_marketplaces.json"), I = join(C, "plugins", "installed_plugins.json"), ID = "claude-hud@claude-hud";
if (a.includes("--version")) { console.log((existsSync(VF) ? readFileSync(VF, "utf8").trim() : process.env.FAKE_CLAUDE_VERSION || "2.1.325") + " (Claude Code)"); process.exit(0); }
if (a[0] === "--help") { console.log("Usage: claude [options]\\nOptions:\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt-file\\n  --allowedTools\\n  --disallowedTools\\nCommands:\\n  setup-token\\n  auth\\n  plugin"); process.exit(0); }
if (a[0] === "auth") { console.log(process.env.FAKE_SIGNED_OUT ? '{"loggedIn":false,"authMethod":"none"}' : '{"loggedIn":true,"authMethod":"claude.ai"}'); process.exit(0); }
if (a[0] === "update") { writeFileSync(VF, "2.1.400"); console.log("Updated to 2.1.400"); process.exit(0); }
const uninstall = () => { const i = J(I, { version: 2, plugins: {} }); delete i.plugins[ID]; W(I, i); rmSync(join(C, "plugins", "cache", "claude-hud"), { recursive: true, force: true }); const s = J(S, {}); if (s.enabledPlugins) delete s.enabledPlugins[ID]; W(S, s); };
if (a[0] === "plugin" && a[1] === "marketplace") {
  if (a[2] === "add") {
    const src = a[3], k = J(K, {});
    const dir = src.includes("/") && !existsSync(src) ? (process.env.FAKE_HUD_SRC || ${JSON.stringify(SRC)}) : src;
    cpSync(dir, join(C, "plugins", "marketplaces", "claude-hud"), { recursive: true });
    k["claude-hud"] = { source: existsSync(src) ? { source: "directory", path: src } : { source: "github", repo: src.split("#")[0], ...(src.includes("#") ? { ref: src.split("#")[1] } : {}) }, installLocation: join(C, "plugins", "marketplaces", "claude-hud") };
    W(K, k); console.log("✔ Successfully added marketplace: claude-hud"); process.exit(0);
  }
  if (a[2] === "remove") { const k = J(K, {}); delete k["claude-hud"]; W(K, k); uninstall(); rmSync(join(C, "plugins", "marketplaces", "claude-hud"), { recursive: true, force: true }); console.log("✔ Removed"); process.exit(0); }
  if (a[2] === "update") process.exit(0);
}
if (a[0] === "plugin" && a[1] === "install") {
  const p = join(C, "plugins", "cache", "claude-hud", "claude-hud", "9.9.9"); cpSync(join(C, "plugins", "marketplaces", "claude-hud"), p, { recursive: true });
  const i = J(I, { version: 2, plugins: {} }); i.plugins[ID] = [{ scope: "user", installPath: p, version: "9.9.9" }]; W(I, i);
  const s = J(S, {}); s.enabledPlugins = { ...(s.enabledPlugins ?? {}), [ID]: true }; W(S, s); console.log("✔ Successfully installed plugin: " + ID); process.exit(0);
}
if (a[0] === "plugin" && a[1] === "uninstall") { uninstall(); process.exit(0); }
if (a[0] === "plugin" && (a[1] === "enable" || a[1] === "disable")) { const s = J(S, {}); s.enabledPlugins = { ...(s.enabledPlugins ?? {}), [ID]: a[1] === "enable" }; W(S, s); process.exit(0); }
if (a[0] === "plugin" && a[1] === "update") process.exit(0);
console.log("FAKE READY"); for await (const _ of console) {}
`);

// a runtime of "this computer" for the HUD: Windows = node.exe (Bun answers as Node.js under that name), else bun
const BIN = join(base, "bin"); mkdirSync(BIN, { recursive: true });
// D77: the running Bun may be the APAD folder's own runtime/bun — a link would resolve into the APAD folder, so a copy
const standIn = (dst: string) => { if (WIN || process.execPath.startsWith(APAD_DIR)) { copyFileSync(process.execPath, dst); if (!WIN) require("node:fs").chmodSync(dst, 0o755); } else require("node:fs").symlinkSync(process.execPath, dst); };
standIn(join(BIN, WIN ? "node.exe" : "node"));
const home = join(base, "home"); mkdirSync(home, { recursive: true });
const WWW = join(base, "www"); mkdirSync(WWW, { recursive: true });
const web = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => { const p = decodeURIComponent(new URL(r.url).pathname); if (p === "/") return new Response("ok"); const f = join(WWW, ...p.split("/").filter((x) => x && x !== "..")); return existsSync(f) ? new Response(Bun.file(f)) : new Response("no", { status: 404 }); } });
/** Windows keeps the search path under `Path`: adding a `PATH` key next to it leaves the original in force for
 *  the child (Git would stay on the search path). Every other spelling is dropped, then PATH set. */
const withPath = (e: Record<string, string>, p: string) => { const o: Record<string, string> = {}; for (const [k, v] of Object.entries(e)) if (!/^path$/i.test(k)) o[k] = v; o.PATH = p; return o; };
const ENV: Record<string, string> = { ...withPath(process.env as any, `${BIN}${WIN ? ";" : ":"}${process.env.PATH}`), HOME: home, USERPROFILE: home, APAD_HUD_ONLINE_URL: `http://127.0.0.1:${web.port}/`, APAD_HUD_MANAGED: "", APAD_TEST_NO_GIT_BASH: "1", APAD_TEST_NODE_IS_BUN: "1" };
delete ENV.CLAUDE_CONFIG_DIR; delete ENV.Path;

let n = 0;
/** a fresh APAD state folder + Claude login folder + config naming them */
function world(settings?: object | string, loginName = "claude") {
  const d = join(base, `w${++n}`), cfgDir = join(d, loginName), state = join(d, "state"), conf = join(d, "APAD.config.md");
  mkdirSync(cfgDir, { recursive: true }); mkdirSync(state, { recursive: true });
  if (settings !== undefined) writeFileSync(join(cfgDir, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings, null, 2));
  writeFileSync(conf, `## Claude\n- command: "${process.execPath}" "${FAKE}"\n- config_dir: ${cfgDir}\n`);
  return { d, cfgDir, state, conf };
}
type World = ReturnType<typeof world>;
const H = await import("../server/hud");
const probe = (w: World, env: Record<string, string> = {}) => H.probeHud({ cfgDir: w.cfgDir, apadDir: APAD_DIR, stateDir: w.state, claudeUsable: true, env: { ...ENV, ...env } });
const withEnv = <T>(e: Record<string, string>, f: () => T): T => { const old: Record<string, string | undefined> = {}; for (const k of Object.keys(e)) { old[k] = process.env[k]; process.env[k] = e[k]; } try { return f(); } finally { for (const k of Object.keys(e)) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } };
/** async: the local web server (online check, archive) answers from this process meanwhile */
const cli = async (w: World, action: string, env: Record<string, string> = {}, ...extra: string[]) => {
  const p = Bun.spawn([process.execPath, join(APAD_DIR, "server", "hud-cli.ts"), action, "--config", w.conf, "--state", w.state, ...extra], { env: { ...ENV, ...env } as any, stdout: "pipe", stderr: "pipe" });
  const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code: p.exitCode, out: o + e };
};
const settingsOf = (w: World) => json(join(w.cfgDir, "settings.json"));

try {
  // ---- INSTALL: not installed, no status line → installed + configured; other keys kept; Undo puts all back ----
  const w1 = world({ theme: "dark", model: "opus" }), before1 = snap(w1.cfgDir);
  const p1 = probe(w1);
  check("not installed and no status line → INSTALL; the probe writes nothing", p1.state === "install" && same(before1, snap(w1.cfgDir)), JSON.stringify(p1));
  const i1 = await cli(w1, "install"), s1 = settingsOf(w1), p1b = probe(w1);
  check("install: plugin from jarrodwatts/claude-hud at user scope, enabled, status line = the plugin's own setup command → OK", i1.code === 0 && p1b.state === "ok" && s1?.enabledPlugins?.["claude-hud@claude-hud"] === true
    && json(join(w1.cfgDir, "plugins", "known_marketplaces.json"))?.["claude-hud"]?.source?.repo === "jarrodwatts/claude-hud" && /statusline\.mjs/.test(s1?.statusLine?.command ?? "") && existsSync(join(w1.cfgDir, "plugins", "claude-hud", "statusline.mjs")), i1.out + JSON.stringify(p1b));
  check("install: the rest of Claude Code's settings is kept; no copy of the settings file is made", s1?.theme === "dark" && s1?.model === "opus" && !readdirSync(w1.cfgDir).some((f) => /\.bak|backup/.test(f)), readdirSync(w1.cfgDir).join(","));
  check("install: plain sentences, no command for the user", /Installing Claude HUD/.test(i1.out) && /New sessions show it/.test(i1.out) && !/\b(run|type|terminal)\b.*claude plugin/i.test(i1.out), i1.out);
  check("installed and matching → OK, and probing again changes nothing", (() => { const a = snap(w1.cfgDir); return probe(w1).state === "ok" && same(a, snap(w1.cfgDir)); })());
  check("never into the APAD folder: the runtime in the status line is not APAD's own, and a runtime inside the APAD folder is never chosen",
    !(s1?.statusLine?.command ?? "").includes(APAD_DIR) && H.findRuntimes(BIN, { PATH: BIN, HOME: home, USERPROFILE: home, APAD_TEST_SYSTEM_NODE_DIRS: "" }).length === 0 && !!H.findRuntimes(APAD_DIR, { PATH: BIN, HOME: home, USERPROFILE: home, APAD_TEST_SYSTEM_NODE_DIRS: "" })[0]?.startsWith(BIN));
  const u1 = await cli(w1, "undo"), s1u = settingsOf(w1);
  check("Undo after an install: Claude Code's settings are exactly as before, the plugin is gone", u1.code === 0 && same(s1u, { theme: "dark", model: "opus" }) && !json(join(w1.cfgDir, "plugins", "installed_plugins.json"))?.plugins?.["claude-hud@claude-hud"] && !existsSync(join(w1.cfgDir, "plugins", "claude-hud", "statusline.mjs")), u1.out + JSON.stringify(s1u));
  const p1u = probe(w1);
  check("after Undo APAD does not install by itself again (your choice), but offers it", p1u.state === "blocked" && p1u.reasons[0] === "choice" && /your choice/.test(p1u.text), JSON.stringify(p1u));

  // ---- ADJUST: another status line → only suggested; the change list first; Adjust; Undo brings the old one back ----
  const own = { type: "command", command: `printf 'my line ${SECRET}'` };
  const w2 = world({ statusLine: own }), b2 = snap(w2.cfgDir), p2 = probe(w2);
  check("not installed but another status line → ADJUST (suggested, nothing written), the changes listed in plain words", p2.state === "adjust" && p2.reasons.includes("not-installed") && p2.changes.length > 0 && /Undo can bring it back/.test(p2.changes.join(" ")) && same(b2, snap(w2.cfgDir)), JSON.stringify(p2));
  const odd = [world({ statusLine: "my-line.sh" }), world({ statusLine: { type: "command" } })].map((w) => { const b = snap(w.cfgDir), p = probe(w); return p.state === "adjust" && p.reasons.includes("not-installed") && same(b, snap(w.cfgDir)); });
  check("a status line entry APAD cannot read (a bare text, an entry without a command) is only suggested too, never replaced unasked (QI-05)", odd.every(Boolean), JSON.stringify(odd));
  const stale = await cli(w2, "adjust", {}, "--plan", "0000");
  check("Adjust with a plan that is not the current one is refused (the situation changed)", stale.code === 1 && /situation changed/.test(stale.out) && same(b2, snap(w2.cfgDir)), stale.out);
  const a2 = await cli(w2, "adjust", {}, "--plan", p2.plan);
  check("Adjust now → OK; the replaced status line (it may hold a secret) is never printed", a2.code === 0 && probe(w2).state === "ok" && !a2.out.includes(SECRET), a2.out);
  check("the replaced status line is kept only in APAD's private journal", read(join(w2.state, "hud", "journal.json")).includes(SECRET));
  const u2 = await cli(w2, "undo");
  check("Undo after Adjust: the earlier status line is back exactly", u2.code === 0 && same(settingsOf(w2)?.statusLine, own) && !u2.out.includes(SECRET), u2.out + JSON.stringify(settingsOf(w2)));
  const p2c = probe(w2);
  check("after undoing an Adjust the suggestion is offered again (not installed by itself)", p2c.state === "adjust", JSON.stringify(p2c));
  // Leave it: remembered for exactly these reasons
  mkdirSync(join(w2.state, "hud"), { recursive: true }); writeFileSync(join(w2.state, "hud", "choice.json"), JSON.stringify({ leave: p2c.plan }));
  check("Leave it is remembered: the suggestion stays quiet (blocked, your choice) until the situation changes", (() => { const p = probe(w2); return p.state === "blocked" && p.reasons.includes("choice") && /your choice/.test(p.text); })());

  // ---- installed but configured differently: disabled plugin, option file, pinned, status line wired differently ----
  const w3 = world({}); await cli(w3, "install");
  const s3 = settingsOf(w3); s3.enabledPlugins["claude-hud@claude-hud"] = false; s3.statusLine.padding = 2; writeFileSync(join(w3.cfgDir, "settings.json"), JSON.stringify(s3));
  writeFileSync(join(w3.cfgDir, "plugins", "claude-hud", "config.json"), JSON.stringify({ lineLayout: "compact" }));
  const k3 = json(join(w3.cfgDir, "plugins", "known_marketplaces.json")); k3["claude-hud"].source.ref = "v0.1.0"; writeFileSync(join(w3.cfgDir, "plugins", "known_marketplaces.json"), JSON.stringify(k3));
  const b3 = snap(w3.cfgDir), p3 = probe(w3);
  check("installed but set up differently → ADJUST naming each difference (turned off, options, held at a version, extra settings); nothing written",
    p3.state === "adjust" && ["disabled", "options", "pinned", "extras"].every((r) => p3.reasons.includes(r)) && same(b3, snap(w3.cfgDir)), JSON.stringify(p3.reasons));
  const a3 = await cli(w3, "adjust", {}, "--plan", p3.plan);
  check("Adjust now fixes all of them → OK (options file kept for Undo, plugin on, unpinned)", a3.code === 0 && probe(w3).state === "ok" && !existsSync(join(w3.cfgDir, "plugins", "claude-hud", "config.json")), a3.out + JSON.stringify(probe(w3).reasons));
  await cli(w3, "undo");
  check("Undo brings the option file back", read(join(w3.cfgDir, "plugins", "claude-hud", "config.json")).includes("compact"));
  const w4 = world({}); await cli(w4, "install"); const s4 = settingsOf(w4); s4.statusLine.command = `bash -c 'node ~/x/claude-hud/index.js'`; writeFileSync(join(w4.cfgDir, "settings.json"), JSON.stringify(s4));
  check("a claude-hud status line started another way → ADJUST (wired differently)", probe(w4).reasons.includes("wired-differently"), JSON.stringify(probe(w4).reasons));
  s4.statusLine.command = `'${join(APAD_DIR, "runtime", "bun")}' '${join(w4.cfgDir, "plugins", "claude-hud", "statusline.mjs")}'`; writeFileSync(join(w4.cfgDir, "settings.json"), JSON.stringify(s4));
  check("a status line that points into the APAD folder → ADJUST (points into the APAD folder)", probe(w4).reasons.includes("into-apad"), JSON.stringify(probe(w4).reasons));

  // ---- BLOCKED only when automation is impossible ----
  const mf = join(base, "managed-settings.json"); writeFileSync(mf, JSON.stringify({ allowManagedHooksOnly: true }));
  const w5 = world({}), b5 = snap(w5.cfgDir);
  const pm = withEnv({ APAD_HUD_MANAGED: mf }, () => probe(w5));
  check("organisation-managed settings → BLOCKED with a plain reason, nothing written", pm.state === "blocked" && /organisation/.test(pm.text) && same(b5, snap(w5.cfgDir)), JSON.stringify(pm));
  const w6 = world({ disableAllHooks: true }), w7 = world("{ not json");
  check("disableAllHooks → BLOCKED; unreadable settings → BLOCKED; neither is changed", probe(w6).state === "blocked" && /disableAllHooks/.test(probe(w6).text) && probe(w7).state === "blocked" && read(join(w7.cfgDir, "settings.json")) === "{ not json");
  const w8 = world({}), b8 = snap(w8.cfgDir), off = await cli(w8, "install", { APAD_HUD_OFFLINE: "1" }), p8 = probe(w8);
  check("offline → the install stops with a plain reason, changes nothing, and is BLOCKED (offline) with a retry", off.code === 1 && /could not be reached/.test(off.out) && same(b8, snap(w8.cfgDir)) && p8.state === "blocked" && p8.reasons[0] === "offline", off.out + JSON.stringify(p8));
  const r8 = await cli(w8, "install");
  check("Try again once online → OK", r8.code === 0 && probe(w8).state === "ok", r8.out);

  // ---- prerequisites fixed automatically: an older Claude Code is updated first; no git → HTTPS archive ----
  const w9 = world({}), o9 = await cli(w9, "install", { FAKE_CLAUDE_VERSION: "2.1.100" });
  check("Claude Code older than the plugin needs → updated with its own updater, then the install continues → OK", o9.code === 0 && /^update$/m.test(read(LOG)) && probe(w9).state === "ok", o9.out);
  Bun.spawnSync([WIN ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar", "-czf", join(WWW, "archive.tgz"), "-C", base, "plugin-src"]);
  const w10 = world({}), o10 = await cli(w10, "install", { APAD_HUD_NO_GIT: "1", APAD_HUD_ARCHIVE_URL: `http://127.0.0.1:${web.port}/archive.tgz` });
  const src10 = json(join(w10.cfgDir, "plugins", "known_marketplaces.json"))?.["claude-hud"]?.source;
  check("no git → the plugin's current files over HTTPS into Claude Code's own plugins folder (not the APAD folder), added from there → OK", o10.code === 0 && probe(w10).state === "ok" && src10?.source === "directory" && src10.path.startsWith(w10.cfgDir) && existsSync(join(src10.path, ".claude-plugin")), o10.out + JSON.stringify(src10));
  const u10 = await cli(w10, "undo");
  check("Undo after the no-git install also removes the downloaded copy", u10.code === 0 && !existsSync(join(w10.cfgDir, "plugins", "apad-claude-hud-source")));

  // ---- the older plugin layout (Bun or Node, scripts/setup.mjs) installed and wired by its own setup → OK ----
  const w12 = world({}), o12 = await cli(w12, "install", { FAKE_HUD_SRC: SRC_OLD });
  check("an installed older version wired by its own setup counts as OK (a version difference is never a reason to adjust)", o12.code === 0 && probe(w12).state === "ok" && !existsSync(join(json(join(w12.cfgDir, "plugins", "installed_plugins.json")).plugins["claude-hud@claude-hud"][0].installPath, "hud.mjs")), o12.out + JSON.stringify(probe(w12)));

  // ---- no Node.js on this computer: the current Node.js LTS installed for this user (checksum verified), then Undo removes it ----
  {
    const v = "v24.0.0", arch = process.arch === "arm64" ? "arm64" : "x64", name = `node-${v}-${WIN ? "win" : "linux"}-${arch}`, file = `${name}${WIN ? ".zip" : ".tar.gz"}`;
    const nd = join(base, "nodebuild", name); mkdirSync(WIN ? nd : join(nd, "bin"), { recursive: true });
    standIn(WIN ? join(nd, "node.exe") : join(nd, "bin", "node"));
    mkdirSync(join(WWW, "dist", v), { recursive: true });
    const tar = WIN ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    Bun.spawnSync(WIN ? [tar, "-a", "--options", "zip:compression=store", "-cf", join(WWW, "dist", v, file), "-C", join(base, "nodebuild"), name] : [tar, "-czf", join(WWW, "dist", v, file), "-C", join(base, "nodebuild"), name]);
    writeFileSync(join(WWW, "dist", "index.json"), JSON.stringify([{ version: "v25.0.0", lts: false }, { version: v, lts: "Test" }]));
    writeFileSync(join(WWW, "dist", v, "SHASUMS256.txt"), `${createHash("sha256").update(readFileSync(join(WWW, "dist", v, file))).digest("hex")}  ${file}\n`);
    const home13 = join(base, "home13"); mkdirSync(home13, { recursive: true });
    const env13 = { HOME: home13, USERPROFILE: home13, LOCALAPPDATA: join(home13, "AppData", "Local"), PATH: process.env.PATH!.split(WIN ? ";" : ":").filter((d) => !d.startsWith(BIN) && !existsSync(join(d, WIN ? "node.exe" : "node"))).join(WIN ? ";" : ":"), APAD_HUD_NODE_DIST: `http://127.0.0.1:${web.port}/dist` };
    const w13 = world({}), o13 = await cli(w13, "install", env13), p13 = probe(w13, env13);
    const nodeAt = WIN ? join(home13, "AppData", "Local", "Programs", "nodejs", "node.exe") : join(home13, ".local", "bin", "node");
    check("no Node.js → the current LTS (not the newest non-LTS) installed for this user only, checksum verified; the status line uses it → OK", o13.code === 0 && existsSync(nodeAt) && p13.state === "ok" && (!WIN || (settingsOf(w13)?.statusLine?.command ?? "").includes("nodejs")), o13.out + JSON.stringify(p13));
    const u13 = await cli(w13, "undo", env13);
    check("Undo also removes the Node.js APAD installed", u13.code === 0 && !existsSync(nodeAt), u13.out);
    { // E2E-01: the temp folder on another drive than the home (Linux /tmp is often tmpfs) → one rename cannot move it
      const shm = !WIN && existsSync("/dev/shm") && statSync("/dev/shm").dev !== statSync(base).dev ? "/dev/shm" : "";
      const wX = world({}), oX = await cli(wX, "install", { ...env13, ...(shm ? { TMPDIR: shm } : { APAD_TEST_XDEV: "1" }) });
      check("Node.js unpacked on another drive than the home is still installed (copied, not renamed) → OK", oX.code === 0 && existsSync(nodeAt) && probe(wX, env13).state === "ok", oX.out);
      await cli(wX, "undo", env13);
    }
    writeFileSync(join(WWW, "dist", v, "SHASUMS256.txt"), `${"0".repeat(64)}  ${file}\n`);
    const w14 = world({}), o14 = await cli(w14, "install", env13);
    check("a Node.js download that does not match its checksum is not used; nothing is left changed", o14.code === 1 && /checksum/.test(o14.out) && !existsSync(nodeAt) && !json(join(w14.cfgDir, "plugins", "installed_plugins.json"))?.plugins?.["claude-hud@claude-hud"], o14.out);
  }

  // ---- QJ-10/QJ-11: install only acts when the probe says install; otherwise it refuses with the probe's text and writes nothing ----
  {
    const refused = async (w: World, env: Record<string, string> = {}) => {
      const b = snap(w.cfgDir), bs = snap(w.state), p = withEnv(env, () => probe(w, env)), r = await cli(w, "install", env);
      return { ok: r.code === 1 && r.out.trim() === p.text && same(b, snap(w.cfgDir)) && same(bs, snap(w.state)) && !/TypeError|Cannot use|is not a function|undefined|null is not/.test(r.out), detail: `${p.state} ${r.code} ${r.out}` };
    };
    const own = await refused(w2); // after "Leave it": blocked, your choice
    const odd = await refused(world({ statusLine: "my-line.sh" })), mine = await refused(world({ statusLine: { type: "command", command: "echo mine" } }));
    const org = await refused(w5, { APAD_HUD_MANAGED: mf });
    check("QJ-10: install refuses with the probe's own text and writes nothing for the owner's status line (also after Leave it), an odd-shaped one, and organisation settings", own.ok && odd.ok && mine.ok && org.ok, [own, odd, mine, org].map((x) => x.detail).join(" | "));
    const bad = await Promise.all(["null", '"x"', "[1]"].map((t) => refused(world(t))));
    check("QJ-11: malformed Claude settings (null, a bare text, a list) → install refuses with the plain 'cannot read' text, no internal error, nothing written", bad.every((x) => x.ok) && bad.every((x) => /cannot read Claude Code's settings/.test(x.detail)), bad.map((x) => x.detail).join(" | "));
    const we = world({ theme: "dark", enabledPlugins: "x" }), ie = await cli(we, "install"), se = settingsOf(we);
    const ue = await cli(we, "undo"), su = settingsOf(we);
    check("QJ-11: enabledPlugins that is not an object counts as absent (no {\"0\":\"x\"}); Undo restores it exactly", ie.code === 0 && probe(we).state !== "install" && same(Object.keys(se?.enabledPlugins ?? {}), ["claude-hud@claude-hud"]) && ue.code === 0 && same(su, { theme: "dark", enabledPlugins: "x" }), ie.out + JSON.stringify(se) + JSON.stringify(su));
    // a failed install (the plugin's own setup breaks after the plugin was installed): everything put back, no empty plugin list files left
    const BROKEN = join(base, "plugin-broken"); plugin(BROKEN, "current"); writeFileSync(join(BROKEN, "hud.mjs"), "process.exit(3);\n");
    const wf = world({ theme: "dark" }), fi = await cli(wf, "install", { FAKE_HUD_SRC: BROKEN });
    check("QJ-11: a failed install puts everything back and removes the empty plugin list files it created", fi.code === 1 && same(Object.keys(snap(wf.cfgDir)), ["settings.json"]) && same(settingsOf(wf), { theme: "dark" }) && !existsSync(join(wf.cfgDir, "plugins", "installed_plugins.json")) && !existsSync(join(wf.cfgDir, "plugins", "known_marketplaces.json")), fi.out + JSON.stringify(Object.keys(snap(wf.cfgDir))));
  }

  // ---- QJ-09: a login folder path with quote, $ or backtick characters ----
  {
    const TMPP = join(base, "apad-hud-setup-x"), REALP = WIN ? join(base, "it's $x") : join(base, `it's "$x" \`y\``);
    const fit = (c: string, sh = "posix") => H.fitPath(c.split("@T").join(TMPP), TMPP, REALP, sh);
    if (!WIN) { // what sh makes of the command: exactly the real path, in each quoting
      const echo = (c: string | null) => c === null ? null : Bun.spawnSync(["sh", "-c", c], { stdout: "pipe", stderr: "pipe" }).stdout.toString();
      const forms = ["printf '%s\\n' '@T/p.mjs'", `printf '%s\\n' "@T/p.mjs"`, "printf '%s\\n' @T/p.mjs"].map((c) => echo(fit(c).cmd));
      check("QJ-09: the real path is escaped for the quoting the plugin used around it (single, double, none): the shell reads exactly that path", forms.every((o) => o === `${REALP}/p.mjs\n`), JSON.stringify(forms));
    }
    const nest = fit(`bash -c 'node "@T/p.mjs"'`), psU = fit("node @T/p.mjs", "powershell"), psS = fit("& 'node' '@T/p.mjs'", "powershell"), psD = fit('& "node" "@T/p.mjs"', "powershell");
    check("QJ-09: a shell inside the command or an unquoted PowerShell path → no command, a plain reason; PowerShell quoting escaped its own way",
      nest.cmd === null && /cannot be set as the status line safely/.test(nest.why ?? "") && psU.cmd === null && psS.cmd === `& 'node' '${REALP.replace(/'/g, "''")}/p.mjs'` && psD.cmd === `& "node" "${REALP.replace(/[`"$]/g, "`$&")}/p.mjs"`
      && H.fitPath(`'n' '${TMPP}/x'`, TMPP, join(base, "plain"), "posix").cmd === `'n' '${join(base, "plain")}/x'`, JSON.stringify([nest, psU, psS, psD]));
    const wq = world({}, WIN ? "login it's $x" : `login it's "$x" \`y\``), iq = await cli(wq, "install"), cq = settingsOf(wq)?.statusLine?.command ?? "";
    if (!WIN) {
      const run = Bun.spawnSync(["sh", "-c", cq], { stdout: "pipe", stderr: "pipe", env: { ...ENV, CLAUDE_CONFIG_DIR: wq.cfgDir } as any });
      check("QJ-09: install with such a login folder → a status line the shell can read (the HUD prints its lines) → OK", iq.code === 0 && probe(wq).state === "ok" && run.stdout.toString().includes("[hud stand-in] line 1"), iq.out + cq + run.stderr.toString());
    } else {
      const pq = probe(wq);
      check("QJ-09: install with such a login folder where the quoting cannot be determined → stopped with a plain reason, nothing left changed, BLOCKED", iq.code === 1 && /cannot be set as the status line safely/.test(iq.out) && pq.state === "blocked" && settingsOf(wq)?.statusLine === undefined, iq.out + JSON.stringify(pq));
    }
  }

  // ---- the portal: INSTALL starts by itself as a visible task, banner, Seen; Health row ----
  const w11 = world({}), port = testPort();
  writeFileSync(w11.conf, read(w11.conf) + `## Portal\n- port: ${port}\n- access_token: fake-hud-test-token-0123456789\n## Projects\n- root: ${base}\n`);
  const env11 = { ...ENV, APAD_PROBE_CAPS: "off", FAKE_SIGNED_OUT: "1" } as Record<string, string>; delete env11.APAD_HUD_AUTO; delete env11.APAD_NO_FETCH; // E2E-12: not signed in yet (a fresh computer) — the HUD is still set up
  const srv = Bun.spawn([process.execPath, join(APAD_DIR, "server", "main.ts"), "--config", w11.conf, "--state", w11.state], { env: env11, stdout: Bun.file(join(base, "srv11.log")), stderr: Bun.file(join(base, "srv11.err")) });
  try {
    // 90 s per request is a hang guard only: the server bounds its slowest answer (Health) at 20 s itself, plus the start of the health check's own process
    // D106c: a refused connection names this server's state (still running, or ended with its code and last error line)
    const why = (e: unknown) => { const last = read(join(base, "srv11.err")).trim().split(/\r?\n/).pop() ?? ""; return new Error(`${(e as Error)?.message ?? e} — test server ${srv.exitCode === null ? "still running" : `ended with code ${srv.exitCode}`}, port ${port}${last ? `, its last error line: ${last.slice(0, 300)}` : ""}`); };
    const fetch = (u: string, o?: RequestInit) => globalThis.fetch(u, o).catch((e) => { throw why(e); });
    const api = async (p: string, method = "GET", b?: unknown) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { authorization: "Bearer fake-hud-test-token-0123456789", "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b), signal: AbortSignal.timeout(90000) }); return { status: r.status, j: await r.json().catch(() => ({})) as any }; };
    const up = await until(async () => { try { return (await api("/api/info")).status === 200; } catch { return false; } }, 15000);
    const sawTask = up && await until(async () => (await api("/api/sessions")).j.sessions?.some((s: any) => s.taskId === "hud"), 15000);
    const done = sawTask && await until(async () => { const i = (await api("/api/info")).j; return i.claude?.hud?.state === "ok" && !i.claude.hud.running; }, 60000);
    const i11 = (await api("/api/info")).j.claude?.hud;
    check("the portal installs by itself when nothing is installed, even before the Claude sign-in: a visible task in the rail, then OK with the 'APAD installed Claude HUD' banner flag and Undo", !!done && i11?.installedNote === true && i11?.undo === true, JSON.stringify(i11) + " | server: " + read(join(base, "srv11.log")).slice(-600) + read(join(base, "srv11.err")).slice(-600));
    await api("/api/hud/seen", "POST");
    check("the banner is shown once (Seen)", (await api("/api/info")).j.claude?.hud?.installedNote === false);
    const ad = await api("/api/hud/adjust", "POST", { plan: "x" });
    check("Adjust is refused when there is nothing to adjust", ad.status === 409);
    const tasks0 = (await api("/api/sessions")).j.sessions?.length, ins = await api("/api/hud/install", "POST");
    check("QJ-10: POST /api/hud/install when the probe is not 'install' → 409 with the probe's own text, no task started", ins.status === 409 && /is installed and set up/.test(ins.j.error ?? "") && (await api("/api/sessions")).j.sessions?.length === tasks0, JSON.stringify(ins));
    const hl = await api("/api/health");
    check("Health has a 'claude hud' row in plain words", hl.j.results?.some((r: any) => r.name === "claude hud"), JSON.stringify({ status: hl.status, names: hl.j.results?.map((r: any) => r.name), j: hl.j.results ? undefined : hl.j }).slice(0, 800) + (hl.j.results ? "" : " | server: " + read(join(base, "srv11.err")).slice(-600)));
  } finally { try { await fetch(`http://127.0.0.1:${port}/api/stop`, { method: "POST", headers: { authorization: "Bearer fake-hud-test-token-0123456789" } }); } catch {} await Promise.race([srv.exited, Bun.sleep(8000)]); try { srv.kill("SIGKILL"); } catch {} }
} catch (e) { check("ran to the end", false, String((e as Error).stack || e)); } // a timeout's error has an empty stack
finally {
  web.stop(true);
  for (let i = 0; i < 10; i++) { try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(400); } }
}
const bad = results.filter((x) => !x).length;
console.log(`hud-test: ${results.length - bad}/${results.length} ok`);
process.exit(bad ? 1 : 0);
