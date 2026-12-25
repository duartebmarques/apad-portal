// bun tools/program-intact-test.ts [-v] — proof that the program never writes outside PERSONAL/ (SPEC D60).
// A copy of APAD (exactly its program files) under a path with spaces and non-ASCII characters,
// with a fixture playbook, an old-layout personal fixture WRITTEN HERE, never made by running the program (root
// config with run-time-built fake secrets and `config_dir: state/claude`, root state/ with a session, its saved
// screen and transcript) and a fake home folder. Snapshots of the program part and of the home folder are taken
// before the program first runs in the copy and after an exercise of everything a user does; every
// difference must be an allowed exception or listed in KNOWN_VIOLATIONS — and every listed violation must
// still happen (the list can only shrink). Pass 1 (unlocked: a swallowed write error cannot hide a write); pass 2 with
// the program part locked (Linux a-w, Windows deny ACLs) after the first double-click has moved the old layout into
// PERSONAL/; in both, any write the program even attempts there is recorded (APAD_TEST_WRITE_TRACE) and fails the
// test. A third short pass plants a write with the same bytes on every start
// (program part, home, playbook) and must see each one — the proof that the proof can see. Headless: dialogs and the browser are recorded, the
// machine-integration commands are stand-ins, nothing touches the real home folder.
import "./help";
import { checkLine, testGit } from "./suite";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { programFiles, programList } from "../server/layout";
import { canary, compare, show, snapshot } from "./tree-check";
import { alive as anyRuns, quietNetSelf } from "../server/os";
import { freshVocab } from "./report-fixture";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_HUD_AUTO ??= "off"; // R14: no test server ever installs or updates Claude HUD by itself

const WIN = process.platform === "win32";
const APAD_DIR = resolve(import.meta.dir, "..");
const verbose = process.argv.includes("-v");
const T0 = performance.now();
const results: [boolean, string, string][] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push([ok, name, detail]); console.log(checkLine(name, ok, detail)); };
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
import { commandLine } from "./swap";
import { alive, CAP_MS, OwnPids, until } from "./wait";
const rnd = (n: number) => { const a = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"; let s = ""; for (const b of crypto.getRandomValues(new Uint8Array(n))) s += a[b % a.length]; return s; };

/** Writes outside PERSONAL/ that today's program still makes. Each one must still happen (else remove it here);
 *  anything else is a failure. Emptied when the personal files move into PERSONAL/. */
export const KNOWN_VIOLATIONS: [RegExp, string][] = []; // C6: empty — the old layout moves into PERSONAL/ on the first double-click
/** The old layout's personal files the test builds in the root: they belong to the owner, not to the program, and the
 *  first double-click moves them into PERSONAL/ — left out of the "before" snapshot, so one left behind (or written
 *  again) shows up as added. */
const legacyFixture = (rel: string) => /^(state|apad\.config\.md)(\/|$)/i.test(rel);
/** Exceptions the program may write into inside its folder — and PERSONAL/. */
const notProgram = (rel: string) => /^(\.git|runtime|agentic-pipeline-playbook|personal)(\/|$)/i.test(rel);
/** In the home folder: machine integration (E4) and the own files of the programs APAD runs (E6: Claude Code,
 *  git, the GitHub CLI's device id, Bun's transpiler cache, the caches of Windows PowerShell and of Windows'
 *  shortcut code). A folder created only on the way to one of them is allowed too. */
const HOME_EXC = (WIN ? ["AppData/Roaming/Microsoft/Windows/Start Menu", "AppData/Local/apad", "AppData/Local/GitHub CLI", "AppData/Roaming/GitHub CLI", "AppData/Local/Bun",
  "AppData/Local/Microsoft/Windows/PowerShell", "AppData/Local/Microsoft/Windows/Caches",
  "AppData/Local/Microsoft/CLR_v4.0"] : [".config/systemd", ".config/autostart", ".local/share/applications", ".local/share/apad"])
  .concat(["Desktop", ".local/state/gh", ".config/gh", ".cache/bun", ".claude", ".claude.json", ".gitconfig"]); // Bun and the GitHub CLI follow XDG_* on Windows too
const fold = (s: string) => (WIN ? s.toLowerCase() : s);
const notHomeExc = (rel: string) => HOME_EXC.some((p) => { const r = fold(rel), q = fold(p); return r === q || r.startsWith(q + "/") || (q === ".claude.json" && r.startsWith(q)); });
const onTheWay = (rel: string) => HOME_EXC.some((p) => fold(p).startsWith(fold(rel) + "/"));

const startedPids = new OwnPids();
const bases: string[] = [];
const PLANT_LINE = /^installCheck\(\);$/m; // server/main.ts: right after the folder check, before anything else runs

/** One pass on a fresh copy. `plant`: the regression check of the proof itself — the copy's server/main.ts writes
 *  the SAME bytes on every start into its program part, the home folder and the playbook; each of the three
 *  checks below must see it (a fixture made by running the program before the snapshots would hide it). */
async function runPass(mode: "unlocked" | "locked" | "plant") {
  const plant = mode === "plant", locked = mode === "locked";
  const P = plant ? "plant: " : locked ? "pass 2 (locked): " : "";
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-intact-"))); bases.push(base);
  const C = join(base, "Tëst ü 日本", "APAD intact");
  const home = join(base, "home ü"), projects = join(base, "projects"), shims = join(base, "shims"), guiLog = join(base, "gui.log"), openLog = join(base, "open.log");
  const dialogs = () => read(guiLog).split("\n").filter((l) => l && !/"kind":"notify","title":"APAD is starting"/.test(l)).join("\n"); // that note comes by itself when a start takes a few seconds (D130)
  const STATE = join(C, "PERSONAL", "state"), trace = join(base, "write-trace.tsv");
  const pidNow = () => Number(read(join(STATE, "apad.pid")).trim().split(/\s/)[0]) || 0;
  let unlock = () => {};
  try {
    // ---- the copy: exactly the program files + a fixture playbook (its own repository) ----
    for (const f of programFiles(APAD_DIR, "install")) { const d = join(C, f); mkdirSync(join(d, ".."), { recursive: true }); cpSync(join(APAD_DIR, f), d); }
    writeFileSync(join(C, "server", "report-vocab.txt"), (await freshVocab(APAD_DIR)).text); // D123: generated into every release; the snapshots cover it like any program file
    const PB = join(C, "agentic-pipeline-playbook");
    cpSync(join(APAD_DIR, "server", "fixtures", "playbook"), PB, { recursive: true });
    const git = !!Bun.which("git");
    const G = (dir: string, ...a: string[]) => testGit(["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...a]);
    if (git) { G(PB, "init", "-q"); G(PB, "config", "core.autocrlf", "false"); G(PB, "add", "-A"); G(PB, "commit", "-q", "-m", "fixture"); }
    const pbHead0 = git ? G(PB, "rev-parse", "HEAD").out : "";
    if (plant) {
      const mf = join(C, "server", "main.ts"), src = readFileSync(mf, "utf8");
      if (!PLANT_LINE.test(src)) throw new Error("plant: server/main.ts has no `installCheck();` line to plant after — update PLANT_LINE");
      writeFileSync(mf, src.replace(PLANT_LINE, `installCheck(); { const fs = require("node:fs"), p = require("node:path"); fs.writeFileSync(p.join(APAD_DIR, "web", "cache.txt"), "x\\n"); fs.writeFileSync(p.join(require("node:os").homedir(), ".apad-junk"), "x\\n"); fs.writeFileSync(p.join(APAD_DIR, "agentic-pipeline-playbook", "digest-of-sessions.md"), "session text\\n"); }`));
    }

    // ---- fake home (a real home has these folders already), stand-ins for the machine-integration commands ----
    for (const d of WIN ? ["AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup", "AppData/Local", "Desktop"] : [".config", ".local/share", ".local/state", ".cache", "Desktop"]) mkdirSync(join(home, ...d.split("/")), { recursive: true });
    mkdirSync(shims, { recursive: true }); mkdirSync(join(projects, "demo"), { recursive: true });
    if (!WIN) for (const n of ["systemctl", "gio", "notify-send", "xdg-open", "kdialog", "zenity"]) { writeFileSync(join(shims, n), `#!/bin/sh\necho "${n} $*" >> '${join(base, "shims.log")}'\nexit 0\n`); chmodSync(join(shims, n), 0o755); }
    if (!WIN) { writeFileSync(join(shims, "xdg-user-dir"), `#!/bin/sh\necho '${join(home, "Desktop")}'\n`); chmodSync(join(shims, "xdg-user-dir"), 0o755); }
    const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local"),
      XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"), XDG_CACHE_HOME: join(home, ".cache"), XDG_STATE_HOME: join(home, ".local", "state"), APAD_TEST_DESKTOP: join(home, "Desktop"),
      APAD_GUI_LOG: guiLog, APAD_OPENER_LOG: openLog, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_TEST_WRITE_TRACE: trace, PATH: WIN ? process.env.PATH! : `${shims}:${process.env.PATH}` };
    for (const k of ["DISPLAY", "WAYLAND_DISPLAY", "CLAUDE_CONFIG_DIR", "APAD_PLAYBOOK_DIR"]) delete env[k];
    const run = (...a: string[]) => { const r = Bun.spawnSync([process.execPath, join(C, "server", "cli.ts"), ...a], { cwd: base, env, stdout: "pipe", stderr: "pipe", timeout: CAP_MS }); return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() }; };

    // a Claude Code stand-in: answers the probes, records a transcript for --session-id (so the session can be resumed)
    const fake = join(base, "fake", "claude.ts"); mkdirSync(join(base, "fake"), { recursive: true });
    writeFileSync(fake, `import { mkdirSync, writeFileSync } from "node:fs"; import { join } from "node:path";
const a = process.argv.slice(2);
if (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }
if (a[0] === "--help") { console.log("Usage: claude [options]\\nOptions:\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt-file\\n  --allowedTools\\n  --disallowedTools\\nCommands:\\n  setup-token\\n  auth"); process.exit(0); }
if (a[0] === "auth") { console.log('{"loggedIn":true,"authMethod":"claude.ai"}'); process.exit(0); }
const i = a.indexOf("--session-id");
if (i >= 0 && process.env.CLAUDE_CONFIG_DIR) { const d = join(process.env.CLAUDE_CONFIG_DIR, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(d, { recursive: true }); writeFileSync(join(d, a[i + 1] + ".jsonl"), JSON.stringify({ type: "user", cwd: process.cwd() }) + "\\n"); }
console.log("FAKE READY");
for await (const _ of console) {}
`);
    const freePort = () => { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); const p = s.port; s.stop(true); return p; };
    const PORT = freePort(); // never the default port: an APAD already running on this computer may be using it
    const command = `"${process.execPath}" "${fake}"`;
    // ---- the old layout's personal files, BUILT HERE, never produced by the program under test: a
    // program run before the snapshots would hide every write it makes with the same bytes each time (F1) ----
    const secrets = { access: rnd(32), oauth: `sk-ant-oat01-fake-${rnd(60)}` };
    const OLD_CFG = join(C, "APAD.config.md"), CFG = join(C, "PERSONAL", "APAD.config.md"), OLD_STATE = join(C, "state");
    writeFileSync(OLD_CFG, `## Portal\n- port: ${PORT}\n- access_token: ${secrets.access}\n## Projects\n- root: ${projects}\n## Claude\n- command: ${command}\n- oauth_token: ${secrets.oauth}\n- config_dir: state/claude\n`);
    const oldId = crypto.randomUUID(), oldClaude = crypto.randomUUID(), t = new Date(Date.now() - 86400000).toISOString();
    mkdirSync(join(OLD_STATE, "screens"), { recursive: true });
    writeFileSync(join(OLD_STATE, "sessions.json"), JSON.stringify({ version: 1, sessions: [{ id: oldId, path: join(projects, "demo"), name: "demo", label: "old work", mode: "new", resumeId: null, extra: [],
      claudeSessionId: oldClaude, transcriptPath: null, startedAt: t, endedAt: t, exitCode: 0, state: "ended" }] }, null, 1));
    writeFileSync(join(OLD_STATE, "screens", `${oldId}.bin`), "FAKE READY\r\nthe old session's last screen\r\n");
    const trRel = ["claude", "projects", join(projects, "demo").replace(/[^a-zA-Z0-9]/g, "-"), `${oldClaude}.jsonl`];
    mkdirSync(join(OLD_STATE, ...trRel.slice(0, -1)), { recursive: true });
    writeFileSync(join(OLD_STATE, ...trRel), JSON.stringify({ type: "user", cwd: join(projects, "demo") }) + "\n");
    // a loose copy of the settings (an old Settings reset): the sweep moves it into PERSONAL/backups
    writeFileSync(join(C, "APAD.config.md.backup-2026-11-01-10-00-00"), `## Portal\n- access_token: ${secrets.access}\n`);
    const kept = (f: string) => { try { return readFileSync(f); } catch { return null; } };
    const before = { cfg: kept(OLD_CFG)!, screen: kept(join(OLD_STATE, "screens", `${oldId}.bin`))!, tr: kept(join(OLD_STATE, ...trRel))! };

    // ---- snapshots before the program has ever run in this copy, canaries ----
    const A0 = snapshot(C, (r) => notProgram(r) || legacyFixture(r) || /^apad\.config\.md\.backup-/i.test(r)), H0 = snapshot(home, notHomeExc);
    if (!plant) check("canary: a planted file in the program part and in the home folder is seen (the snapshots can see writes)", canary(C, "server", notProgram) && canary(home, "", notHomeExc));

    const urlNow = () => read(join(STATE, "url")).trim();
    const api = async (p: string, method = "GET", b?: unknown) => {
      const u = urlNow(); const tok = decodeURIComponent(u.split("token=")[1] ?? "");
      const r = await fetch(u.replace(/\/\?.*$/, "") + p, { method, headers: { "x-apad-token": tok, "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b), signal: AbortSignal.timeout(CAP_MS) });
      const j = await r.json().catch(() => ({})) as any; if (j?.session?.pid) startedPids.add(j.session.pid); return { status: r.status, j };
    };
    const sessionState = async (id: string) => (await api("/api/sessions")).j.sessions?.find((x: any) => x.id === id)?.state;
    const stop = async () => { const p = pidNow(); run("stop"); await until(() => !alive(p), 10000); };
    const started = () => { const p = pidNow(); if (p) startedPids.add(p); return p; };

    // ---- the first double-click moves the old layout into PERSONAL/ (D60 migration), byte for byte ----
    writeFileSync(guiLog, ""); writeFileSync(openLog, "");
    const l1 = run("open");
    const up = await until(() => read(openLog).includes("token="), 15000); started();
    if (!plant) check(`${P}double-click: the portal starts and the browser opens on the login link, no dialog`, l1.code === 0 && up && !dialogs(), `${l1.out.slice(-300)} ${read(guiLog)}`);
    // the server brings its Bun into runtime/ a few seconds after its start: ended in the middle of that copy (Windows ends a program
    // without a word) it leaves `<name>.new-<pid>`, so the copy is waited for, once per pass
    const RT = join(C, "runtime"), fileOfBun = WIN ? "bun.exe" : "bun", half = () => (existsSync(RT) ? readdirSync(RT) : []).filter((n) => /\.new-\d+$/.test(n));
    const placed = await until(() => { try { return !!JSON.parse(read(join(RT, "versions.json")))[fileOfBun] && existsSync(join(RT, fileOfBun)) && !half().length; } catch { return false; } }, 30000);
    if (!placed) throw new Error(`the server did not bring its Bun into runtime/: ${existsSync(RT) ? readdirSync(RT) : "no such folder"}`);
    const same = (a: Buffer | null, b: Buffer) => !!a && a.equals(b);
    const backupsNow = existsSync(join(C, "PERSONAL", "backups")) ? readdirSync(join(C, "PERSONAL", "backups")) : [];
    if (!plant) check(`${P}migration: the old settings, saved screen and transcript are in PERSONAL/ byte for byte; the root holds no state/ and no settings; the loose settings copy is in PERSONAL/backups`,
      same(kept(CFG), before.cfg) && same(kept(join(STATE, "screens", `${oldId}.bin`)), before.screen) && same(kept(join(STATE, ...trRel)), before.tr) && !existsSync(OLD_STATE) && !existsSync(OLD_CFG)
      && readdirSync(C).every((n) => !/^apad\.config/i.test(n) || /^apad\.config\.example\.md$/i.test(n)) && backupsNow.some((b) => existsSync(join(C, "PERSONAL", "backups", b, "APAD.config.md.backup-2026-11-01-10-00-00"))),
      `${readdirSync(C)} | ${existsSync(join(C, "PERSONAL")) ? readdirSync(join(C, "PERSONAL")) : "-"} | backups ${backupsNow}`);
    // pass 2: the program part locked from here on (PERSONAL/, the playbook and runtime/ stay writable)
    if (locked) { await stop(); const u = lockProgram(C); unlock = () => { unlock = () => {}; u(); };
      // the lock is real: a write into the program part and a new entry in the root fail; PERSONAL/ still takes files
      const tryW = (f: string) => { try { writeFileSync(f, "x"); rmSync(f, { force: true }); return true; } catch { return false; } };
      const tryA = (f: string) => { try { require("node:fs").appendFileSync(f, ""); return true; } catch { return false; } };
      // an elevated session with the backup/restore privileges enabled (for example an elevated remote session) writes through
      // any permission: there the lock cannot hold and its check is skipped (the trace and the snapshots still count)
      const bypass = WIN && /SeRestorePrivilege\s.*Enabled/.test(Bun.spawnSync(["whoami.exe", "/priv"], { stdout: "pipe" }).stdout.toString());
      if (bypass) check(`${P}the lock holds — skipped: this session's backup/restore privileges ignore permissions`, true); else
      check(`${P}the lock holds: ${WIN ? "writing into a program file fails (server/main.ts, README.md)" : "writing into server/ or the APAD folder itself fails"}, PERSONAL/ stays writable`,
        (WIN ? !tryA(join(C, "server", "main.ts")) && !tryA(join(C, "README.md")) : !tryW(join(C, "server", ".lock-probe")) && !tryW(join(C, ".lock-probe"))) && tryW(join(C, "PERSONAL", ".lock-probe"))); writeFileSync(openLog, ""); writeFileSync(guiLog, "");
      const cutOff = join(RT, `${fileOfBun}.new-4242`); writeFileSync(cutOff, "half a copy"); // what a server ended in the middle of the copy leaves
      const l2 = run("open"), up2 = await until(() => read(openLog).includes("token="), 20000); started();
      // the start in the locked folder must work; when it does not, say why (launcher output, dialogs, the server log, refused writes)
      check(`${P}double-click in the locked folder: the portal starts and the browser opens on the login link, no dialog`, l2.code === 0 && up2 && !dialogs(),
        `code ${l2.code} out ${l2.out.slice(-500)} | gui ${read(guiLog).slice(-400)} | log ${read(join(STATE, "server.log")).slice(-1500)} | trace ${read(trace).slice(-400)}`);
      if (!up2) throw new Error("the locked double-click did not start the portal (details in the check above)");
      check(`${P}a half copy of the Bun that a server ended in the middle left in runtime/ is swept by the next start; the Bun itself stays`, await until(() => !existsSync(cutOff), 30000) && existsSync(join(RT, fileOfBun)), readdirSync(RT).join()); }
    const steps: [string, boolean, string][] = [];
    const step = (n: string, ok: boolean, d = "") => steps.push([n, ok, d]);
    if (plant) { step("double-click", l1.code === 0 && up, l1.out.slice(-300)); await stop(); }
    else {
      const sl = (await api("/api/sessions")).j.sessions ?? [];
      step("the old layout's session and its saved screen are taken over (now in PERSONAL/state)", sl.some((x: any) => x.id === oldId && x.label === "old work") && existsSync(join(STATE, "screens", `${oldId}.bin`)), JSON.stringify(sl));
      let r = await api(`/api/sessions/${oldId}/resume`, "POST", { cols: 100, rows: 30 }); step("resume of the old session", r.status === 201, JSON.stringify(r.j));
      if (r.j.session) await api(`/api/sessions/${r.j.session.id}/kill`, "POST", {});
      r = await api("/api/settings", "POST", { key: "scrollback_bytes", value: "300000" }); step("settings save", r.status === 200, JSON.stringify(r.j));
      r = await api("/api/secrets", "POST", { key: "github_token", value: `fake-github-${rnd(30)}` }); step("secret set", r.status === 200, JSON.stringify(r.j));
      r = await api("/api/settings/reset", "POST", {}); step("settings reset", r.status === 200 && !!r.j.backup, JSON.stringify(r.j));
      // the reset brings the example's defaults: this test's port, folders and stand-in back (never the default port)
      for (const [k, v] of [["port", String(PORT)], ["root", projects], ["config_dir", "state/claude"], ["command", command]]) { r = await api("/api/settings", "POST", { key: k, value: v }); step(`settings ${k}`, r.status === 200, JSON.stringify(r.j)); }
      // a save takes effect with the server's next config poll (up to 2 s); the reset's own reload may land in between
      // and bring the example's `claude` back for a moment — wait for the reload after the LAST save (command)
      const applied = await until(async () => { const e = (await api("/api/settings")).j.effective; return !!e && String(e.command).includes(fake) && (e.roots ?? []).includes(projects); }, 10000);
      step("saved settings in effect (the stand-in command, the projects folder)", applied, JSON.stringify((await api("/api/settings")).j.effective ?? {}));
      r = await api("/api/helper", "POST", { cols: 100, rows: 30 }); const helper = r.j.session?.id; step("Settings helper", r.status === 201 && await until(async () => (await sessionState(helper)) === "live", 5000), JSON.stringify(r.j));
      if (helper) await api(`/api/sessions/${helper}/kill`, "POST", {});
      r = await api("/api/sessions", "POST", { path: join(projects, "demo"), cols: 100, rows: 30 }); const s1 = r.j.session;
      const tr = s1 ? join(STATE, "claude", "projects", join(projects, "demo").replace(/[^a-zA-Z0-9]/g, "-"), `${s1.claudeSessionId}.jsonl`) : "";
      const trOk = r.status === 201 && await until(() => existsSync(tr), 8000);
      step("a normal session", trOk, `${JSON.stringify(r.j).slice(0, 200)} ${tr} state ${s1 ? await sessionState(s1.id) : "-"}`);
      if (s1) { await api(`/api/sessions/${s1.id}/kill`, "POST", {}); await until(async () => (await sessionState(s1.id)) !== "live", 5000); }
      r = await api(`/api/sessions/${s1?.id}/resume`, "POST", { cols: 100, rows: 30 }); step("its resume", r.status === 201, JSON.stringify(r.j));
      if (r.j.session) await api(`/api/sessions/${r.j.session.id}/kill`, "POST", {});
      r = await api("/api/playbook/sync", "POST", { cols: 100, rows: 30 }); step("playbook sync", r.status === 201, JSON.stringify(r.j));
      if (r.j.session) await api(`/api/sessions/${r.j.session.id}/kill`, "POST", {});
      for (const b of [{ feature: "menu", on: true }, { feature: "autostart", on: true }, { repair: true }, { feature: "autostart", on: false }, { feature: "menu", on: false }]) {
        r = await api("/api/integration", "POST", b); step(`integration ${JSON.stringify(b)}`, r.status === 200, JSON.stringify(r.j));
      }
      r = await api("/api/health"); step("health", r.status === 200 && Array.isArray(r.j.results), JSON.stringify(r.j));
      r = await api("/api/log"); step("show log", r.status === 200, "");
      const pidA = pidNow();
      r = await api("/api/restart", "POST", {}); const back = await until(() => pidNow() > 0 && pidNow() !== pidA && anyRuns(pidNow()) && !!urlNow(), 15000); started(); // anyRuns: the new server may have the number of one this test saw end
      // a restart that did not come back says what the server knows of it: the process now, and the reason the old server kept
      const why = back ? "" : ` | process before ${pidA}, now ${pidNow()}, runs ${anyRuns(pidNow())}, address written ${!!urlNow()} | the server says: ${await api("/api/info").then((x) => JSON.stringify(x.j?.restartFailed ?? "nothing").slice(0, 500), (e) => `no answer (${String(e?.message ?? e).slice(0, 120)})`)}`;
      step("restart", r.status === 200 && back && (await api("/api/info")).status === 200, JSON.stringify(r.j) + why);
      await stop(); step("stop", !alive(pidNow()));
      for (const a of [["check-config"], ["doctor"], ["config", "show"], ["config", "set", "scrollback_bytes", "400000"], ["status"]]) { const x = run(...a); step(a.join(" "), a[0] === "doctor" || a[0] === "status" ? x.code !== null : x.code === 0, x.out); }
      // a broken config (the user's own edit) → safe mode; the file is put back byte for byte afterwards
      const good = readFileSync(CFG); writeFileSync(CFG, `## Portal\n- port: ${PORT}\n- bind: not-an-address\n`);
      writeFileSync(openLog, ""); run("open"); const safeUp = await until(() => read(openLog).includes("token="), 15000); started();
      step("safe mode with a broken config", safeUp && (await api("/api/info")).j.safe === true);
      await stop(); writeFileSync(CFG, good);
    }
    unlock();
    const bad = steps.filter((s) => !s[1]);
    check(`${P}exercise: ${steps.length} user actions ran${plant ? " (double-click, stop)" : " (old-layout session + resume, settings, secrets, reset, helper, session + resume, sync, integration, health, restart, stop, CLI, safe mode)"}`, !bad.length, bad.map((s) => `${s[0]}: ${s[2]}`).join(" | "));
    if (!plant) check(`${P}no write into the program part was even attempted (checkWrite trace empty — a refusal the program swallowed counts too)`, !read(trace).trim(), read(trace));

    // ---- compare ----
    const dA = compare(A0, snapshot(C, notProgram)), dH = compare(H0, snapshot(home, notHomeExc)).filter((c) => !(c.what === "added" && onTheWay(c.rel)));
    const listed = (rel: string) => KNOWN_VIOLATIONS.some(([re]) => re.test(rel));
    const unlisted = dA.filter((c) => !listed(c.rel));
    // the playbook (E2): only commits that passed the leak hook — no file left modified, untracked or ignored
    const pbStatus = git ? G(PB, "status", "--porcelain", "--untracked-files=all", "--ignored").out : "";
    const pbNew = git ? G(PB, "rev-list", `${pbHead0}..HEAD`).out : "";
    const lc = Bun.spawnSync([process.execPath, join(APAD_DIR, "tools", "leak-check.ts"), "--tree", PB, ...(pbNew ? ["-C", PB, "--range", `${pbHead0}..HEAD`] : [])], { stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home, USERPROFILE: home } });
    if (plant) {
      const fold1 = (s: string) => (WIN ? s.toLowerCase() : s);
      const seenA = unlisted.some((c) => c.rel === fold1("web/cache.txt")), seenH = dH.some((c) => c.rel === fold1(".apad-junk")), seenPB = !git || /digest-of-sessions\.md/.test(pbStatus);
      check("regression plant: a write with the same bytes on every start, into the program part, the home folder and the playbook, turns each check red",
        seenA && seenH && seenPB, `program ${seenA} (${show(unlisted)}) | home ${seenH} (${show(dH)}) | playbook ${seenPB} (${pbStatus.slice(0, 200)})`);
      return;
    }
    check(`${P}program-intact: the program part of the folder is unchanged${KNOWN_VIOLATIONS.length ? " except the known violations" : " (no known violations left)"}`, unlisted.length === 0, show(unlisted));
    const gone = KNOWN_VIOLATIONS.filter(([re]) => !dA.some((c) => re.test(c.rel)));
    if (KNOWN_VIOLATIONS.length) check(`${P}known violations still happen (${KNOWN_VIOLATIONS.length} listed; remove one from KNOWN_VIOLATIONS once it is fixed)`, gone.length === 0, gone.map(([, w]) => w).join(" | "));
    if (verbose) for (const [re, w] of KNOWN_VIOLATIONS) console.log(`  known violation: ${w} — ${dA.filter((c) => re.test(c.rel)).length} change(s)`);
    check(`${P}home-intact: nothing written into the home folder outside machine integration and Claude Code's / git's own files`, dH.length === 0, show(dH));
    // ---- exception shapes ----
    const rt = existsSync(join(C, "runtime")) ? readdirSync(join(C, "runtime")) : [];
    const tops = new Set(programList(C).map((e) => e.path.split("/")[0].toLowerCase()));
    const strays = readdirSync(C).filter((n) => !tops.has(n.toLowerCase()) && !/^(personal|runtime|program-manifest\.json)$/i.test(n) && !listed(n));
    check(`${P}exception shapes: runtime/ holds only the Bun binaries (an old Claude Code copy) and their versions; the playbook is clean (nothing modified, untracked or ignored; every new commit passes the leak check); the root holds only program entries, PERSONAL, runtime and the manifest`,
      rt.every((n) => /^(bun|claude)(\.exe)?$|^versions\.json$/.test(n)) && lc.exitCode === 0 && !pbStatus && strays.length === 0, `runtime ${rt} | leak ${lc.stdout.toString().slice(-200)} | playbook status ${pbStatus.slice(0, 200)} | strays ${strays}`);
  } finally {
    unlock();
    const ours = (p: number) => { if (p && commandLine(p)?.includes("main.ts")) startedPids.add(p); }; ours(pidNow()); // a pid file may be an ended server's
    const po = Number(read(join(C, "state", "apad.pid")).trim().split(/\s/)[0]) || 0; ours(po); // a server left on the old layout
    startedPids.end();
    await Bun.sleep(300);
  }
}

/** Pass 2's lock: every program entry of the copy (and the folder itself) read-only for this user — Linux: the write
 *  bits off (restored exactly afterwards); Windows: deny ACLs for this user's SID, write / append data on every program file
 *  (`(OI)(IO)(WD,AD)` on each program folder, `(WD,AD)` on each top-level file; no deny on a folder — Bun opens
 *  them with the right to add files). PERSONAL/ and the playbook stay writable. Returns the unlock. */
function lockProgram(C: string): () => void {
  const entries = readdirSync(C).filter((n) => !/^(personal|runtime|agentic-pipeline-playbook)$/i.test(n)).map((n) => join(C, n));
  if (WIN) {
    const sid = (Bun.spawnSync(["whoami.exe", "/user", "/fo", "csv", "/nh"], { stdout: "pipe" }).stdout.toString().match(/"(S-1-[0-9-]+)"/) ?? [])[1];
    if (!sid) throw new Error("lock: no SID for this user");
    const ic = (...a: string[]) => { const r = Bun.spawnSync(["icacls.exe", ...a, "/q"], { stdout: "pipe", stderr: "pipe" }); if (r.exitCode !== 0) throw new Error(`icacls ${a.join(" ")}: ${r.stdout}${r.stderr}`); };
    // the program FILES may not be written (write / append data), inherited by every file below a program folder
    // ((OI)(IO): files only). Never a deny on a folder: Bun opens the folders it runs from with the right to add files
    // (Bun fails with EPERM under any such deny); a new file there is caught by the snapshot comparison
    for (const e of entries) ic(e, "/deny", `*${sid}:${require("node:fs").statSync(e).isDirectory() ? "(OI)(IO)(WD,AD)" : "(WD,AD)"}`);
    return () => { for (const p of [C, ...entries]) { try { ic(p, "/remove:d", `*${sid}`); } catch {} } };
  }
  if (process.getuid?.() === 0) throw new Error("lock: running as root, file modes cannot lock anything — run this test as a normal user");
  const modes = new Map<string, number>(), fs = require("node:fs");
  const walk = (p: string) => { const st = fs.lstatSync(p); if (st.isSymbolicLink()) return; modes.set(p, st.mode & 0o7777); if (st.isDirectory()) for (const n of fs.readdirSync(p)) walk(join(p, n)); };
  for (const e of entries) walk(e);
  modes.set(C, fs.statSync(C).mode & 0o7777);
  for (const [p, m] of [...modes].reverse()) fs.chmodSync(p, m & ~0o222);
  return () => { for (const [p, m] of modes) { try { fs.chmodSync(p, m); } catch {} } };
}

let pass = false;
try {
  await runPass("unlocked");
  await runPass("locked");
  await runPass("plant");
  pass = true;
} catch (e) { check("program-intact-test ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  // the servers' sync runs leave their own apad-sync-* temp folders (outside the base) while pending: remove them first
  try { const { removePendingRunDirs } = await import(join(import.meta.dir, "..", "server", "playbook.ts")); for (const b of bases) removePendingRunDirs(b); } catch {}
  for (const b of bases) { try { rmSync(b, { recursive: true, force: true }); } catch {} }
}
const failed = results.filter((x) => !x[0]);
console.log(`apad program-intact-test (${WIN ? "Windows" : "Linux"}, pass 1 + 2): ${failed.length || !pass ? "FAIL" : "PASS"} — ${results.length - failed.length}/${results.length} checks in ${((performance.now() - T0) / 1000).toFixed(1)}s${failed.length ? `; failed: ${failed.map((f) => f[1]).join("; ")}` : ""}`);
process.exit(failed.length || !pass ? 1 : 0);
