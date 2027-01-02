// APAD server: static UI + JSON API + WebSocket PTY bridge. Zero npm deps.
// Usage: bun server/main.ts [--config FILE] [--state DIR] [--port N] [--bind ADDR] [--command CMD]
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { ServerWebSocket } from "bun";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { APAD_DIR, HOT_KEYS, loadConfig, LOGIN_DIR_RULE, loginDirMisplaced, parseConfigText, RESTART_KEYS, resolvePath, SECRET_KEYS, setConfigValues, splitCommand } from "./config";
import { Projects, transcriptTexts } from "./projects";
import { Colours, COLOURS_FILE, ProjectLooks } from "./projectlook";
import { GitChecker, type GitState } from "./gitcheck";
import { Backups, copyOwners, copyStopped } from "./backup";
import { Safety, type Held, type Part } from "./safety";
import { checksOf, Gates } from "./projectgate";
import { Penpot } from "./penpot";
import { addNote } from "./penpotnote";
import { hider, savedForms } from "./hide";
import { changedTwice, NOT_HERE, stateFolder, Work, type Who } from "./work";
import { LOGIN_RE, signIn } from "./github";
import { checkKept, cliAuth, forgetSignIn, guardCli, heard, installed } from "./release";
import { UpdateFirst } from "./updatefirst";
import { GitHubAccount } from "./ghaccount";
import { living, machineSessions, projectOf, repoKey, sessionsAlive, type Foreign } from "./parallel";
import { cleanLabel, parseExtra, SessionManager, type Mode, type Session, type ViewerData } from "./sessions";
import { bunCommand, UsageStore } from "./usage";
import { NotesPortal, type Listed } from "./notes-portal";
import { Artifacts, COMMIT_RE, FOLDER_RE, LATEST, ViewKeys } from "./artifacts";
import { NativeRunner } from "./usage-native";
import * as integration from "./integration";
import { endPortFilter } from "./portfilter";
import { claudeJsonPath, endProbes, probeClaude, type Probe } from "./claude";
import { Twins, type Masked } from "./masked";
import { SafeCopies } from "./safecopy";
import { byApad, claudeTrouble, parseClaude, setAside, troubleFix, troubleText } from "./claudefiles";
import { addUserBin, askWindow, bornMark, dirKey, fileEnd, killTree, LOG_KEPT, machineId, openUrl, OS_NAME, peerOf, protect, pythonArgv, run, runningWindow, spawnDetached, stillRuns, trimLog, WIN } from "./os";
import { pythonAutoMarker } from "./python";
import { checkWrite, ensurePersonal, ensureWork, kind, ProgramWriteError, stamp, where } from "./layout";
import { REPORT_NAME, type Report } from "./migrate";
import { badPathReason, inside as insidePath, nameProblem, permPath, real as realPath, samePath } from "./paths";
import { asksBeforeStop, childEnv } from "./sessions";
import { START_MIN, startFile } from "./notes-start";
import { MEMORY_MIN, memoryFolder, ownMemory } from "./memory";
import { lookUp, mainOf, noteHomes } from "./place";
import { turnsKnown } from "./turnmark";
import { hooksOff } from "./hooksoff";
import { redact, shownTail, startReason, tail4 } from "./redact";
import { settingHelp } from "../tools/swap";
import { awayMany, endAway, setAway, type Away } from "./away";
import { BOARD_FIX, OWN_TASK, SAY_MAX, sayText, STAMP_FIX, type LookFacts } from "./say";
import { Fixes, kinds } from "./fixes";
import { Instructions } from "./instructions";
import { gitFacts } from "./gitfacts";
import { startKeeper } from "./runtimes";
import { awaitStart, endStart, noteStart, startGuard } from "./startwait";
import { TASKS, taskList } from "./tasks";
import { isGreen } from "./devrecord";
import * as updateCore from "./update-core";
import { probeHud, readChoice, readHudJournal, hudDir, type HudProbe } from "./hud";
import { claudeDir } from "./usage";
import { stampWithAgents as stampProject, syncProjects } from "./agents"; // D104: the stamp, then the role agents
import * as pih from "./integrate";
import { ProjectUpdates } from "./projectupdate";
import { inTestRun, limit, testSwitch } from "./testswitch";
import { collectFaultDir, FaultJournal, fromClient, fromError, fromInput, fromOutput, logFault, noteFault, places as faultPlaces, plainFault, reportVocab, RunMark, setFaultSink } from "./faults";
import { Reporter } from "./reports";
import { reportsApi } from "./reports-api";
import { Requests } from "./report-requests";
import { packFacts, unanswered } from "./reportend";
import { act, every, flow, markStandstills, waiting, type Flow, type How } from "./recorder";
import { HookWatch, seenFault, takeStalls, watch, type Watched } from "./stalls";
import { LOOK_MS } from "./flow-judge";
import moved from "./moved.json";
import { autoUpdate, combine, claudeMdBlock, ensureLeakHooks, playbookMissingMsg, addBrain, applyDone, removeRunDir, autoDue, changedProjects, globalPointers, holdsOwnPointers, loadSync, managedProjects, playbookDir, playbookLeft, leftWords, needsSync, stampBlocked, playbookState, preferredPath, repoint, saveSync, scanPointers, writeDigest } from "./playbook";
import * as news from "./news"; // loaded at the start: once the folder is renamed while APAD runs, nothing more can be loaded from it

markStandstills(); // D123 (p): before anything here starts a program
// ---- args / config / state ----
const args = process.argv.slice(2);
// D60: everything this server prints passes redact() once — with --daemon stdout/stderr ARE the log on disk.
// Secret shapes plus the current secret values (also the GitHub token); the login URL is printed raw below.
const rawOut = console.log.bind(console);
const logSecrets = (): string[] => { // before a value exists (early start-up lines) it is simply not in the list yet
  const v: string[] = [];
  try { v.push(cfg.accessToken, cfg.apiKey, cfg.oauthToken, cfg.penpotToken); } catch {}
  try { v.push(TOKEN); } catch {}
  return [...v, savedGithub()];
};
let printed: string[] | null = null; // D130: what this server prints while it waits for the one a restart started (both write to the same log)
for (const k of ["log", "error", "warn", "info"] as const) { const orig = console[k].bind(console); console[k] = (...a: unknown[]) => { const t = redact(require("node:util").format(...a), logSecrets()); printed?.push(t); orig(t); }; }
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
// Plain one-line reasons, never a stack trace (QA-04/05); the way out of a broken config is --safe (QC-11)
const fail = (msg: string, hint = ""): never => { console.error(`apad: FAIL — ${msg}${hint}`); process.exit(2); };
const startFlow = flow("start"); // D123 (p)
// D60: the owner's files live in PERSONAL/ (where(); an old folder's root config and state/ are used where they are
// until the launcher moves them — this server never moves anything). --config / --state: tests and dev runs.
if (!opt("--config") || !opt("--state")) { const e = ensurePersonal(); if (e) fail(e); }
const W = where.fresh();
const CONFIG_PATH = opt("--config") ? resolvePath(opt("--config")!, process.cwd()) : W.config;
const STATE = opt("--state") ? resolvePath(opt("--state")!, process.cwd()) : W.state;
/** The launcher's folder, where a start under way is written down (D130), also after the folder was moved; "" = a test's or development server (--state) */
const launchDir = () => { let at = ""; try { at = movedTo; } catch {} return opt("--state") ? "" : where.fresh(at && at !== "?" ? at : APAD_DIR).launch; }; // (an early end: movedTo is not set yet)
process.on("exit", () => { try { const l = launchDir(); if (l) endStart(l, process.pid); } catch {} }); // this start ended, whoever still waits for it
try { checkWrite(CONFIG_PATH, "settings"); checkWrite(STATE, "state"); } catch (e) { if (e instanceof ProgramWriteError) fail(e.message); throw e; }
// `--safe` (QC-11): start with defaults (loopback, generated token) even when the config is invalid, so the
// Settings helper can repair it from the portal.
const SAFE = args.includes("--safe");
const fileCfg = loadConfig(CONFIG_PATH);
const cfg = SAFE ? { ...loadConfig(null), source: fileCfg.source } : fileCfg;
const safeErrors = SAFE ? [...fileCfg.errors] : [];
// CLI overrides win over the file, also after a hot reload (`localhost` = 127.0.0.1, QC-12)
const bindOpt = () => (opt("--bind") === "localhost" ? "127.0.0.1" : opt("--bind"));
const overrideErrors: string[] = [];
if (opt("--port") !== undefined && !(/^\d+$/.test(opt("--port")!) && Number(opt("--port")) <= 65535)) overrideErrors.push(`--port "${opt("--port")}" is not a number from 0 to 65535`);
if (opt("--bind") && !isIP(bindOpt()!)) overrideErrors.push(`--bind "${opt("--bind")}" is not an IP address`);
const applyOverrides = (c: typeof cfg) => {
  if (opt("--port") !== undefined && /^\d+$/.test(opt("--port")!)) c.port = Number(opt("--port"));
  if (opt("--bind") && isIP(bindOpt()!)) c.bind = bindOpt()!;
  if (opt("--command")) c.command = splitCommand(opt("--command")!); // tests (first launch without a config file)
  if (SAFE) { // QD-02: keep values that are individually valid and safe (port); never a non-loopback bind or the configured token
    c.bind = "127.0.0.1"; c.accessToken = "";
    if (opt("--port") === undefined && !fileCfg.errors.some((e) => /port "/.test(e))) c.port = fileCfg.port;
    // QE-13: config unreadable (no usable port line) → the last port that worked
    if (opt("--port") === undefined && fileCfg.errors.some((e) => /cannot read/.test(e))) { try { const lp = Number(readFileSync(join(STATE, "last-port"), "utf8")); if (lp > 0 && lp < 65536) c.port = lp; } catch {} }
  }
};
applyOverrides(cfg);
cfg.errors.push(...overrideErrors);
for (const w of cfg.warnings) console.error(`apad: warning — ${w}`);
// QJ-12: printed and logged (the portal shows the log): the way out is a double-click, never a command
if (cfg.errors.length) fail(cfg.errors.join("; "), " — double-click APAD: with this settings file it opens the portal in safe mode, where the notice offers the Settings helper to repair it");
if (SAFE) console.error(`apad: SAFE MODE — loopback only, defaults, generated token${safeErrors.length ? `; config errors: ${safeErrors.join("; ")}` : ""}`);
// the server works from its own folder: on Linux /proc/<pid>/cwd then follows a rename of the folder, so
// `apad status`/`stop` from the new place still find this server (QF-05); paths above are already absolute
try { process.chdir(APAD_DIR); } catch {}
const WEB = join(APAD_DIR, "web");
mkdirSync(STATE, { recursive: true, mode: 0o700 });
// R11/D60: the PERSONAL folder (token, sessions, screens, logs, settings) is private to this user — one owner-only
// ACL with inheritance on Windows, mode 700 on Linux, at every start; --state / --config (and an old folder's root
// state/ and config until they move) are protected themselves, as before
if (!opt("--config") || !opt("--state")) protect(W.personal, true);
if (WIN) { if (opt("--state") || W.legacyState) protect(STATE, true); if ((opt("--config") || W.legacyConfig) && existsSync(CONFIG_PATH)) protect(CONFIG_PATH, false); }

/** A path inside the APAD folder as `PERSONAL/state/…` (log lines name places inside the APAD folder by their short form). */
const shortPath = (p: string) => (p.startsWith(APAD_DIR + sep) ? p.slice(APAD_DIR.length + 1).split(sep).join("/") : p);
// ---- install marker (QC-08): a copied folder never adopts the source's server, token or sessions ----
function installCheck() {
  const machine = machineId();
  const mf = join(STATE, "install.json"), me = { path: APAD_DIR, machine };
  let prev: any = null;
  try { prev = JSON.parse(readFileSync(mf, "utf8")); } catch {}
  // QE-08: same machine and the old path no longer holds an APAD = the folder was MOVED → keep everything
  if (prev && prev.machine === me.machine && !samePath(prev.path, me.path) && !existsSync(join(prev.path, "server", "main.ts"))) {
    movedFrom = prev.path;
    console.error(`apad: this APAD folder moved from ${prev.path} — sessions, token and history kept`);
  } else if (prev && (!samePath(prev.path, me.path) || prev.machine !== me.machine)) {
    // state belongs to another folder/machine: archive it (not shown, not resumable — their cwd/ids belong there)
    const arch = join(STATE, `foreign-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    mkdirSync(arch, { recursive: true, mode: 0o700 });
    // (the log is this start's own, which the launcher began and reads why a start failed from)
    const log = (n: string) => n === "server.log" && args.includes("--daemon");
    for (const n of readdirSync(STATE)) if (!n.startsWith("foreign-") && !log(n) && n !== COLOURS_FILE /* by the projects' names, so they hold on every computer that uses this folder */) { try { renameSync(join(STATE, n), join(arch, n)); } catch {} }
    console.error(`apad: the saved state came from ${prev.path === me.path ? "another machine" : prev.path} — archived to ${shortPath(arch)}; fresh token and session list`);
    // R11 (one folder, both systems): this computer's own earlier state comes back — each machine keeps its
    // sessions, token and history; nothing is mixed
    const mineBefore = readdirSync(STATE).filter((n) => n.startsWith("foreign-") && join(STATE, n) !== arch).sort().reverse().find((n) => {
      try { const r = JSON.parse(readFileSync(join(STATE, n, "install.json"), "utf8")); return r.machine === me.machine && (samePath(r.path, me.path) || !existsSync(join(r.path, "server", "main.ts"))); } catch { return false; }
    });
    if (mineBefore) {
      for (const n of readdirSync(join(STATE, mineBefore))) { try { if (log(n)) rmSync(join(STATE, mineBefore, n)); else renameSync(join(STATE, mineBefore, n), join(STATE, n)); } catch {} }
      try { rmdirSync(join(STATE, mineBefore)); } catch {}
      console.error(`apad: this computer's own earlier state (${shortPath(join(STATE, mineBefore))}) restored — its sessions, token and history`);
    }
  } else if (!prev && existsSync(join(STATE, "sessions.json"))) { /* pre-marker state of this folder: adopt */ }
  writeFileSync(mf, JSON.stringify(me) + "\n", { mode: 0o600 });
}
let movedFrom = "";
let lastCopy = ""; // D77: Share APAD → Open the folder
installCheck();

/** The GitHub token of the config (not part of Config: only the secrets form and the log redaction read it). */
function savedGithub(): string {
  try { return (parseConfigText(readFileSync(CONFIG_PATH, "utf8")).get("github.token") ?? []).map((e) => e.v).filter(Boolean)[0] ?? ""; } catch { return ""; }
}
/** D60: what a copy of this whole APAD folder would carry — counts and yes/no only, never a value. */
function personalStatement() {
  const fs = require("node:fs");
  const walk = (p: string): { files: number; bytes: number } => { let files = 0, bytes = 0; try { const st = fs.lstatSync(p); if (!st.isDirectory()) return { files: 1, bytes: st.size }; for (const n of fs.readdirSync(p)) { const r = walk(join(p, n)); files += r.files; bytes += r.bytes; } } catch {} return { files, bytes }; };
  const ls = (d: string): string[] => { try { return fs.readdirSync(d); } catch { return []; } };
  const mb = (b: number) => (b < 1e6 ? `${Math.max(0.1, Math.round(b / 1e5) / 10)}` : `${Math.round(b / 1e5) / 10}`);
  const secrets = [["Claude sign-in token", !!cfg.oauthToken], ["Claude API key", !!cfg.apiKey], ["GitHub token", !!savedGithub()], ["password for this page", !!cfg.accessToken], ["Penpot token", !!cfg.penpotToken]].filter(([, on]) => on).map(([n]) => n as string);
  const screens = ls(join(STATE, "screens")).filter((n) => n.endsWith(".bin")), screenBytes = screens.reduce((a, n) => a + walk(join(STATE, "screens", n)).bytes, 0);
  const foreign = ls(STATE).filter((n) => n.startsWith("foreign-")), foreignBytes = foreign.reduce((a, n) => a + walk(join(STATE, n)).bytes, 0);
  const backupsDir = opt("--state") ? join(dirname(STATE), "backups") : W.backups;
  const backups = (function count(d: string): number { let n = 0; for (const x of ls(d)) { const p = join(d, x); if (fs.statSync(p).isDirectory()) n += count(p); else if (/^APAD\.config/i.test(x)) n++; } return n; })(backupsDir);
  const personal = opt("--state") ? dirname(STATE) : W.personal;
  const login = !!cfg.configDir && (samePath(cfg.configDir, personal) || cfg.configDir.startsWith(personal + sep));
  const parts = { secrets, signInLink: existsSync(join(STATE, "token")) || existsSync(join(STATE, "url")), sessions: sessions.sessions.size, screens: screens.length, screensMB: mb(screenBytes),
    usage: ls(join(STATE, "usage")).length > 0 || existsSync(join(STATE, "usage-account.json")), log: existsSync(join(STATE, "server.log")), backups, otherComputers: foreign.length, otherMB: mb(foreignBytes), claudeLogin: login };
  const items = ["your settings", ...(secrets.length ? [`your secrets (${secrets.join(", ")})`] : []), ...(parts.signInLink ? ["this computer's sign-in link"] : []),
    `${parts.sessions} session${parts.sessions === 1 ? "" : "s"} and ${parts.screens} saved screen${parts.screens === 1 ? "" : "s"} (everything those sessions showed, ${parts.screensMB} MB)`,
    ...(parts.usage ? ["usage history"] : []), ...(parts.log ? ["the log"] : []), ...(backups ? [`${backups} settings backup${backups === 1 ? "" : "s"} (same secrets)`] : []),
    ...(foreign.length ? [`history from ${foreign.length} other computer${foreign.length === 1 ? "" : "s"} (${parts.otherMB} MB)`] : []), ...(login ? ["a Claude login"] : [])];
  const text = `If you copy this whole APAD folder yourself, the copy also carries everything of yours (kept in its PERSONAL folder): ${items.join("; ")}. Anyone who has such a copy can open your APAD and use Claude as you.`;
  return { text, parts };
}
function loadToken(): string {
  if (cfg.accessToken) return cfg.accessToken;
  const f = join(STATE, "token");
  if (existsSync(f)) {
    const t = readFileSync(f, "utf8").trim();
    if (t) return t;
  }
  const t = randomBytes(24).toString("base64url");
  writeFileSync(f, t + "\n", { mode: 0o600 });
  chmodSync(f, 0o600);
  return t;
}
const TOKEN = loadToken();
const TOKEN_HASH = createHash("sha256").update(TOKEN).digest();

/** Constant-time token check (hash first so lengths always match). */
function tokenOk(given: string | null | undefined): boolean {
  if (!given) return false;
  return timingSafeEqual(createHash("sha256").update(given).digest(), TOKEN_HASH);
}
/** API: header only (Bearer / X-APAD-Token). `?token=` only for WebSockets (browsers cannot set
 *  headers there) — the page itself reads it client-side on first load (QA-10). */
function headerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim();
  return req.headers.get("x-apad-token");
}

/** DNS-rebinding hygiene: only IP-literal hosts or localhost may address the server (QA-10). */
function hostOk(req: Request): boolean {
  const h = req.headers.get("host");
  if (!h) return false;
  let name: string;
  try { name = new URL(`http://${h}`).hostname; } catch { return false; }
  name = name.replace(/^\[|\]$/g, "");
  return name === "localhost" || isIP(name) !== 0;
}

// ---- projects / sessions / usage ----
const looks = new ProjectLooks(() => claudeDir(cfg)); // D140: what Claude Code keeps of each project
const projects = new Projects(cfg, { colours: new Colours(join(STATE, COLOURS_FILE)), looks, used: () => sessions.used(), away: (p) => awayNow.get(p) ?? null, asks: (p) => sessions.turnsKnown && !hooksOff(claudeDir(cfg), p), guard: (p) => pu.guard(p, holdsOwnPointers(p.path)) });
let awayNow = new Map<string, Away>(); // D146: the folders of projects and sessions whose person is away, as last looked at
// sessions get credentials from the config only (childEnv strips inherited ones), so the config decides billing
const billing = () => (cfg.apiKey ? "api" : "subscription");
const usage = new UsageStore(STATE, billing);
// D96: is the project up to date with its git server — when a session starts (never delaying it), when its launch
// dialog opens, and every few minutes while a session works in it (ls-remote first: a fetch only when the server moved)
const ghCli = testSwitch("APAD_TEST_GH") ? { gh: testSwitch("APAD_TEST_GH") === "none" ? null : [testSwitch("APAD_TEST_GH")!] } : {};
/** The one GitHub sign-in: the token of the settings, else the GitHub CLI's login (a test never uses this computer's). */
const cliSign = () => (inTestRun() && !ghCli.gh ? null : ghCli.gh ? cliAuth(ghCli.gh) : cliAuth()), ghSign = () => signIn(githubToken(), inTestRun() && !ghCli.gh ? null : ghCli.gh);
/** D137 (g): the account APAD works with; every use of the CLI's sign-in, here and in the helper processes, goes through it. */
const account = new GitHubAccount({ state: STATE, saved: savedGithub, cli: cliSign, before: () => copyOwners(projects.names().map((p) => p.path)), told: () => { safety.bind(); broadcast({ type: "config", info: configInfo() }); signInCounts(); }, named: () => { safety.bind(); if (safety.sends()) signInCounts(); safetySoon(); } });
/** Another sign-in counts now: what waited for one goes on. */
function signInCounts() { backupSoon(); notes.signedIn(); void artifacts.retry().then(safetySoon); }
guardCli((a) => (inTestRun() && !ghCli.gh ? false : account.allows(a))); // a test run has only the stand-in CLI
const unusedSignIn = () => { const w = account.waits(); return !w ? "" : w.now ? `You are signed in to GitHub as ${w.now}, but APAD worked with ${w.was || "another account"}.` : "APAD could not ask GitHub whose the sign-in is, and tries again by itself."; };
/** The saved GitHub token as it is to be used; "" = the plain sign-in counts. */
function githubToken(): string { return account.token(); }
heard.refused = (a) => { if (a.from === "settings") void account.look(a.token); };
heard.login = (a, login) => { if (a.from === "settings") account.known(a.token, login); else if (a.token === cliSign()?.token) account.heard("", login); };
const gitc = new GitChecker(() => githubToken() || (cfg.projectBackup ? signIn("", ghCli.gh)?.token ?? "" : ""), testSwitch("APAD_TEST_GIT") || "git");
const GIT_MODES = new Set(["new", "continue", "resume", "pick", "integrate"]);
const gitPush = (g: GitState) => broadcast({ type: "git", git: g });
function gitAfterStart(path: string) { if (cfg.gitCheck) void gitc.check(path, { fetch: true }).then(gitPush, () => {}); }
// D60: the helper's and the tasks' working folder — PERSONAL/work (with --state: beside that folder; never the program part)
const sessions = new SessionManager(cfg, STATE, usage, opt("--state") ? join(dirname(STATE), "work") : W.work);
// D124: the projects' rules files (the personal backups folder's project-updates; with --state: beside that folder)
const PU_BACKUPS = join(opt("--state") ? join(dirname(STATE), "backups") : W.backups, "project-updates");
const pu = new ProjectUpdates({ state: STATE, backups: PU_BACKUPS, pb: () => playbookDir(), claude: () => claudeDir(cfg), busy: (d) => sessions.turnBusy(d), auto: () => cfg.updateRules, listed: (d) => !existsSync(d) || !!projects.resolve(d),
  onChange: (e) => broadcast({ type: "project-update", project: e }), onGuard: () => broadcast({ type: "projects" }) });
/** The projects whose rules files APAD keeps current: every listed one but APAD program folders and playbooks (D112). */
const updatable = () => managedProjects(cfg).filter((p) => !holdsOwnPointers(p.path));
async function scanRules(force = false) {
  const rulesFlow = flow("rules-scan"), ps = updatable(); pu.forget(new Set(ps.map((p) => p.path))); rulesFlow.step("compare");
  try { for (const p of ps) await pu.refresh(p, { force, auto: cfg.updateRules }).catch((e) => console.error(`rules update ${p.name}:`, (e as Error).message)); } finally { rulesFlow.end(); }
}
// D132: private copies of the projects on the user's GitHub, by itself: shortly after the start, after a session's turn
// and every 15 minutes, one project at a time. In a test only with APAD_TEST_BACKUP_MS (the wait before the first two)
let backupDone: { copied: number; held: Held[] } | null = null; // how the first round after the yes ended
/** For a test: a look by itself is over, which is the event that "nothing more was sent" is judged by. */
const looked = (what: string) => { if (testSwitch("APAD_TEST_BACKUP_MS")) console.log(`looked: ${what}`); };
const BACKUP_MS = Number(testSwitch("APAD_TEST_BACKUP_MS")) || (inTestRun() || process.env.APAD_NO_FETCH ? 0 : 30_000);
const backups = new Backups({ apadDir: APAD_DIR, token: () => githubToken(), secrets: logSecrets, ...ghCli, unused: unusedSignIn, on: () => cfg.projectBackup, may: () => safety.may("backup"), ending: () => stopping,
  projects: () => projects.names().map((p) => p.path).filter((p) => DEV || !samePath(p, APAD_DIR)), say: (path, copy) => broadcast({ type: "backup", path, copy }),
  ...(testSwitch("APAD_TEST_BACKUP_MS") ? { gap: BACKUP_MS } : {}), changed: (p) => { if (cfg.gitCheck) void gitc.check(p).then((s) => (s.state === "no-remote" ? gitc.check(p) : s)).then(gitPush, () => {}); },
  kick: (p) => { if (BACKUP_MS && !SAFE) void backups.round([p]); },
  done: (copied, held) => { if (!ghSign() || copiesOffline() || safety.view().parts.backup.again !== undefined) return; const names = projects.names(); notes.copied(); backupDone = { copied, held: held.map((path) => ({ path, name: names.find((n) => samePath(n.path, path))?.name ?? path })) }; broadcast({ type: "config", info: configInfo() }); } }); // again: a check that had begun before the copy was there
const backupTimers = new Map<string, Timer>();
/** A look after a moment, at one project or at all (""): several calls meanwhile are one. */
function backupSoon(path = "") {
  if (!BACKUP_MS || SAFE) return; clearTimeout(backupTimers.get(path));
  backupTimers.set(path, setTimeout(() => { backupTimers.delete(path); void (path ? backups.round([path]) : safety.awaits("backup") && !backupDone ? backups.begin() : backups.round()).catch((e) => console.error("apad: private copies:", (e as Error).message)).finally(() => looked("copies")); }, Math.max(BACKUP_MS, path ? backups.rest(path) : 0)));
}
backupSoon(); setInterval(/* flow: backup */ () => backupSoon(), 15 * 60e3).unref?.();
// D134: the guardrails in the projects that were there before, after one yes (switched off: in none); a new project has them from its stamp. In a
// test only with APAD_TEST_GATE_MS (the wait before the first look)
const GATE_MS = Number(testSwitch("APAD_TEST_GATE_MS")) || (inTestRun() ? 0 : 30_000);
const gates = new Gates({ pb: () => playbookDir(), on: () => cfg.projectGate, ending: () => stopping, projects: () => projects.names().map((p) => p.path).filter((p) => !keepsChecks(p)) });
let gateTimer: Timer | undefined;
function gatesSoon(ms = GATE_MS) { if (!GATE_MS || SAFE) return; clearTimeout(gateTimer); gateTimer = setTimeout(() => void gates.round().catch((e) => console.error("apad: guardrails:", (e as Error).message)).then(safetySoon), ms); }
/** An APAD folder, a playbook, or a second working folder of one: it keeps its own checks, and APAD says and changes nothing of them. */
const keepsChecks = (path: string) => holdsOwnPointers(path) || holdsOwnPointers(checksOf(path)?.home ?? path);
gatesSoon(); setInterval(/* flow: gates */ () => gatesSoon(), 15 * 60e3).unref?.();
// D135: the projects' mockups in the user's Penpot: after a session's turn, when a session starts, and once the token is there
const penpot = new Penpot({ state: STATE, url: () => cfg.penpotUrl, token: () => (SAFE ? "" : cfg.penpotToken), secrets: logSecrets, ending: () => stopping, running: (id) => !!sessions.sessions.get(id)?.running, say: (path, mockups) => broadcast({ type: "penpot", path, mockups }) });
const work = new Work(logSecrets, (id) => notes.called(id), (path, id) => looks.has(path, id));
sessions.hide = (t) => hider(savedForms(logSecrets()))(t); // D131: what a session asks, as every text on the Work page
sessions.listed = () => projects.names();
/** The sessions that live on this computer, and whether these are all (D139 a). */
function livesHere(): Pick<Who, "alive" | "sure"> {
  const mine = sessions.list().filter((s) => s.running && s.mode !== "task").map((s) => ({ sid: s.claudeSessionId, startedAt: Date.parse(s.startedAt) })), listed = cfg.parallelCheck ? sessionsAlive(claudeDir(cfg)) : null;
  return { alive: living(mine, foreign, listed), sure: listed !== null };
}
/** Who works in a project (D139 a). With `parallel_check: no` Claude Code's own list is not read, and what goes on outside this APAD is not known. */
function workWho(path: string): Who {
  const all = sessions.list(), mine = all.filter((s) => s.running && s.mode !== "task").map((s) => ({ sid: s.claudeSessionId, id: s.id, path: s.path, title: s.label || s.name, startedAt: Date.parse(s.startedAt), turn: s.turn && { s: s.turn.s, at: s.turn.at, what: s.turn.what } /* never what is asked: the board has its own words for it */, task: s.workTask }));
  return { open: [...mine.filter((s) => samePath(s.path, path)), ...foreign.filter((f) => samePath(f.project, path)).map((f) => ({ sid: f.sessionId, id: null, title: f.name ?? "", startedAt: f.startedAt, turn: null }))],
    ...livesHere(),
    by: all.filter((s) => s.workTask && s.claudeSessionId && samePath(s.path, path)).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map((s) => ({ task: s.workTask!, sid: s.claudeSessionId! })) };
}
const penpotAll = () => { for (const p of projects.names()) penpot.look(p.path, undefined, true); };
// ---- D123 problem reports, the local half: the faults this server sees go into the journal (nothing is sent) ----
startFlow.step("state"); const faults = new FaultJournal(STATE), runMark = new RunMark(STATE), RUN = runMark.run;
setFaultSink((rec, run) => { faults.add(rec, run ?? RUN); });
// G2: a crash is recorded first, then the server ends as Bun ends it (the error on stderr, exit 1)
function crashed(e: unknown) {
  try { faults.add(fromError(e, "crash"), RUN); } catch {}
  runMark.crashed();
  console.error(e); process.exit(1);
}
process.on("uncaughtException", crashed);
process.on("unhandledRejection", crashed);
/** D123 test switch APAD_TEST_FAULT (test runs only): api = the health route throws; uncaught = an error nobody catches
 *  half a second after the start; health = the health program crashes (server/doctor.ts); loop, steps, wait, naps, repeat, busy,
 *  watcher = testStall below; viewer = a session's first
 *  attach, then its first live send to a viewer, throw (server/sessions.ts); stop = at a stop, a round of the notes does not end. */
const TEST_FAULT = testSwitch("APAD_TEST_FAULT");
function testFaultThrow(): never { throw new TypeError("test fault switch: forced exception"); }
/** What the recorder (D123 p) is there for, planted, for as long as the test's file APAD_TEST_STALL_HOLD is there and never longer than
 *  two minutes: a loop inside a step, one over steps, a wait that never ends, naps for something that never comes, a flow that repeats, honest-looking work without end. */
async function testStall(kind: string): Promise<void> {
  const file = testSwitch("APAD_TEST_STALL_HOLD") ?? "", end = performance.now() + 120_000, on = () => !!file && performance.now() < end && existsSync(file);
  while (on() && !existsSync(`${file}.go`)) await Bun.sleep(20); // the test has looked at the healthy server
  if (kind === "watcher") return watching?.fail();
  if (kind === "wait") { const over = waiting("git", { flow: flow("git-check"), child: "git" }); while (on()) await Bun.sleep(20); return over(); }
  if (kind === "naps") { while (on()) Bun.sleepSync(5); return; }
  if (kind === "repeat") { while (on()) { flow("git-check").end("same"); await Bun.sleep(1); } return; }
  if (kind === "busy") { while (on()) { testBusy(); await new Promise((r) => setImmediate(r)); } return; }
  const f = flow("notes-round"); f.step("sync"); while (on()) if (kind === "steps") { f.step("open"); f.step("sync"); }
  f.end("failed");
}
function testBusy(): void { for (const t = performance.now(); performance.now() - t < 20;); }
let watching: Watched | null = null;
// QE-08: after a move, point this machine's start/menu entries at the new location quietly
if (movedFrom) { try { const st = integration.status(STATE); if (st.moved || st.broken) { integration.repair(STATE); console.error("apad: start/menu entries now point at the new location"); } } catch (e) { console.error("apad: could not update the start/menu entries:", (e as Error).message); } }

// ---- http helpers ----
const SEC_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src 'self'; frame-ancestors 'none'",
};
// D117: files pasted, dropped or attached in the portal live in a folder of this user's temporary folder (never in the
// APAD folder: they are personal and passing), readable by this user only, each in a folder of its own under its own
// name; one older than a day goes at the next attach.
const PASTE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const PASTE_MAX = 50 * 1024 * 1024;
function pasteName(name: string, type: string): string {
  let n = name.replace(/^.*[\\/]/, "").replace(/[^\w.\-]+/g, "_").replace(/^[._]+/, "").slice(-120);
  if (!n || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = `pasted${n ? "_" + n : ""}`;
  const ext = PASTE_EXT[type];
  if (ext && !/\.\w{1,5}$/.test(n)) n += "." + ext;
  return n;
}
function savePaste(bytes: Uint8Array, name: string): string {
  const dir = join(tmpdir(), WIN ? "apad-paste" : `apad-paste-${process.getuid?.() ?? ""}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!WIN) { const st = statSync(dir); if (st.uid !== process.getuid?.() || (st.mode & 0o077)) throw new Error("its folder belongs to someone else"); }
  const now = Date.now();
  for (const f of readdirSync(dir)) { try { if (now - statSync(join(dir, f)).mtimeMs > 86400e3) rmSync(join(dir, f), { recursive: true, force: true }); } catch {} }
  const sub = join(dir, `${new Date(now).toISOString().replace(/[-:]/g, "").replace(/\..*/, "")}-${randomBytes(4).toString("hex")}`);
  mkdirSync(sub, { mode: 0o700 });
  const file = join(sub, name);
  writeFileSync(file, bytes, { mode: 0o600 });
  return file;
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...SEC_HEADERS } });

function serveStatic(pathname: string): Response {
  let rel: string;
  try { rel = decodeURIComponent(pathname); } catch { return new Response("bad request", { status: 400, headers: SEC_HEADERS }); }
  if (rel.includes("\0")) return new Response("bad request", { status: 400, headers: SEC_HEADERS });
  if (rel === "/" || rel === "") rel = "/index.html";
  const file = resolve(WEB, "." + rel);
  if (!file.startsWith(WEB + sep)) return new Response("not found", { status: 404, headers: SEC_HEADERS });
  try { if (!statSync(file).isFile()) throw 0; } catch { return new Response("not found", { status: 404, headers: SEC_HEADERS }); }
  // the typeface never changes under its name (web/vendor/fonts/SOURCE.md): kept by the browser, and open to the page of an expired view, whose origin is opaque
  if (file.endsWith(".woff2")) return new Response(Bun.file(file), { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*", ...SEC_HEADERS } });
  return new Response(Bun.file(file), { headers: { "cache-control": "no-cache", ...SEC_HEADERS } });
}

/** Browsers always send Origin on WS; it must match the Host we were reached on. */
function originOk(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser client; the token is still required
  try { return new URL(origin).host === req.headers.get("host"); } catch { return false; }
}

// ---- events channel: sessions list + usage pushed to every open UI ----
const eventSockets = new Set<ServerWebSocket<ViewerData>>();
const broadcast = (msg: unknown) => { const t = JSON.stringify(msg); for (const w of eventSockets) w.send(t); };
const tasksEnded = new Set<string>();
sessions.onChange = () => {
  broadcast({ type: "sessions", sessions: sessions.list() });
  // R12: a fix (install, sign-in…) just ended → re-check Claude Code so the checklist updates by itself
  for (const s of sessions.sessions.values()) if (s.meta.mode === "task" && !s.running && !tasksEnded.has(s.id)) { tasksEnded.add(s.id); void reprobe(); }
};
// D146: is somebody there? A session's guard, a message's words and this page all write the same file, so it is looked at again and again
sessions.awayIn = (p) => awayNow.get(p) ?? null; sessions.hooksOffIn = (p, own) => !!hooksOff(claudeDir(cfg), own ? p : null); sessions.checksIn = (p) => pu.guard({ name: "", path: p }).state === "on";
let awaySaid = ""; // what of it the pages were told: who is away, and what of the questions is refused
const lookAway = () => {
  const l = [...sessions.sessions.values()], folders = new Set([...projects.names().map((p) => p.path), ...l.map((s) => s.meta.path)]); awayNow = awayMany(folders);
  const was = awaySaid; awaySaid = JSON.stringify([[...awayNow], sessions.turnsKnown, [...folders].map((p) => hooksOff(claudeDir(cfg), p)), l.filter((s) => s.running && !s.turns && s.meta.mode !== "task").map((s) => sessions.checksIn(s.meta.path))]); return awaySaid !== was;
};
const tellAway = () => { broadcast({ type: "projects" }); broadcast({ type: "sessions", sessions: sessions.list() }); };
lookAway(); every("away-look", 1000, (awayFlow) => { if (!lookAway()) return "same"; awayFlow.step("tell"); tellAway(); return "done"; });
setTimeout(() => void reprobe(), 50);
projects.onChange = looks.onChange = () => broadcast({ type: "projects" });
// D140: when each project was used last, its conversations counted, and the sessions' names: at the start and every 5 minutes; after a turn's end below
const lookRound = () => { const looksFlow = flow("projects-look"); looks.all(projects.names().map((p) => p.path)); looksFlow.step("titles"); void sessions.readTitles().finally(() => looksFlow.end()); };
setTimeout(lookRound, 0); setInterval(/* flow: projects-look */ lookRound, 5 * 60e3).unref?.();
sessions.onStateWarning = () => broadcast({ type: "config", info: configInfo() });
if (testSwitch("APAD_TEST_RC") === "on") sessions.rcKnown = true;
if (testSwitch("APAD_TEST_TURNS") === "on") sessions.turnsKnown = sessions.startKnown = sessions.memoryKnown = true;
sessions.onStarted = (s) => { if (s.argv.some((a) => a.includes("notesstarthook.ts"))) void notes.starts(s.id, s.meta.path, startFile(usage.dir, s.id)); if (GIT_MODES.has(s.meta.mode) || s.meta.integrate) { gitAfterStart(s.meta.path); if (!SAFE) void gates.refresh(s.meta.path).catch(() => {}); } if (GIT_MODES.has(s.meta.mode) && projects.resolve(s.meta.path)) penpot.look(s.meta.path, s.id, true); if (s.meta.mode !== "task") setTimeout(() => void scanMachine(), 3000); };
// D97: Claude Code sessions on this computer that this APAD did not start, by project (Claude Code's own list)
let foreign: (Foreign & { project: string })[] = [], foreignKnown = true, scanning = false;
const parallelPush = () => broadcast({ type: "parallel", foreign, known: foreignKnown });
async function scanMachine() {
  if (scanning) return;
  const live = [...sessions.sessions.values()].filter((x) => x.running && x.meta.mode !== "task");
  if (!cfg.parallelCheck || !live.length) { if (foreign.length) { foreign = []; parallelPush(); } return; }
  scanning = true; const parallelFlow = flow("parallel-scan"); let how: How = "failed";
  try {
    const argv = claudeProbe?.caps?.agentsJson !== false && (claudeProbe?.state === "ok" || process.env.APAD_PROBE_CAPS === "off") ? [...cfg.command, "agents", "--json"] : null;
    const list = await machineSessions(argv, childEnv(cfg), claudeDir(cfg)); parallelFlow.step("compare");
    const own = new Set<string>(), ownPids = new Set<number>();
    for (const x of sessions.sessions.values()) { if (x.meta.claudeSessionId) own.add(x.meta.claudeSessionId); const pid = x.info().pid; if (pid) ownPids.add(pid); }
    const projs = projects.list().projects.map((p) => ({ path: p.path, key: repoKey(p.path) }));
    const next = (list ?? []).filter((f) => !(f.sessionId && own.has(f.sessionId)) && !ownPids.has(f.pid)).map((f) => ({ ...f, project: projectOf(f.cwd, projs) ?? "" })).filter((f) => f.project);
    const changed = JSON.stringify(next) !== JSON.stringify(foreign) || foreignKnown !== !!list;
    foreign = next; foreignKnown = !!list;
    how = changed ? "done" : "same"; if (changed) { parallelFlow.step("tell"); parallelPush(); }
  } catch {} finally { scanning = false; parallelFlow.end(how); }
}
setInterval(/* flow: parallel-scan */ () => { if (eventSockets.size) void scanMachine(); }, Number(process.env.APAD_PARALLEL_POLL_MS) || 60e3);
// D71: Claude Code's own `/usage` (no model request, $0) is the primary source of plan limits: run in the background
// while a portal is connected and the numbers are older than 5 minutes (1 minute once a window's reset has passed),
// and on a click on Ask again in the dialog Usage. The HUD heartbeat (D70) is read only while it does not work.
const native = new NativeRunner(() => cfg, join(STATE, "usage-probe"), (u, at) => usage.setNative(u, at),
  () => { usage.native = { ...native.st }; broadcast({ type: "usage", usage: usage.snapshot() }); },
  undefined, Number(process.env.APAD_NATIVE_TIMEOUT_MS) || limit(30000), Number(process.env.APAD_NATIVE_GAP_MS ?? 10000)); // tests: shorter
usage.native = { ...native.st };
const nativeWorks = () => native.st.at !== null && Date.now() - native.st.at < 15 * 60e3 && native.st.state !== "unavailable" && native.st.state !== "failed";
const resetPassed = () => { const a = usage.account, t = Date.now(); return !!a && [a.fiveHour, a.sevenDay, ...(a.models ?? [])].some((w) => w?.resetsAt && w.resetsAt < t); };
const NATIVE_OFF = process.env.APAD_NATIVE_USAGE === "off"; // tests whose stand-in Claude Code is not meant to be asked
setInterval(/* flow: usage-probe */ () => { if (!NATIVE_OFF && eventSockets.size && native.due(resetPassed() ? 60e3 : 5 * 60e3)) void native.refresh(); }, Number(process.env.APAD_NATIVE_TICK_MS) || 15000);
setInterval(/* flow: git-check */ async () => { // D96: the folders sessions work in, re-checked: cheap (ls-remote) unless the server moved
  if (!cfg.gitCheck) return;
  const paths = new Map<string, string>(); for (const s of sessions.sessions.values()) if (s.running && (GIT_MODES.has(s.meta.mode) || s.meta.integrate)) paths.set(dirKey(s.meta.path), s.meta.path);
  for (const path of paths.values()) {
    try {
      const before = gitc.get(path); if (!before) { gitPush(await gitc.check(path, { fetch: true })); continue; }
      const t = before.upstream ? await gitc.remoteTip(path) : null;
      let after = await gitc.check(path, { fetch: !!t && (!!t.reach || (!!t.tip && t.tip !== t.local)) });
      if (cfg.parallelCheck && before.tip && after.tip && after.tip !== before.tip) after = await gitc.markMoved(after, before.tip); // D98
      if (JSON.stringify({ ...after, at: 0, text: "" }) !== JSON.stringify({ ...before, at: 0, text: "" })) gitPush(after);
    } catch {}
  }
}, Number(process.env.APAD_GIT_POLL_MS) || 5 * 60e3);
every("remote", Number(process.env.APAD_REMOTE_POLL_MS) || 5000, () => (sessions.pollRemote() ? "done" : "same")); // D95: Remote Control connected → the chip links to it
every("usage", 1000, (usageFlow) => { const own = sessions.pollUsage(); usageFlow.step("sum"); if (!(+own | +usage.pollMachine(claudeDir(cfg), nativeWorks()))) return "same"; usageFlow.step("tell"); broadcast({ type: "usage", usage: usage.snapshot() }); return "done"; });
setInterval(/* flow: work-look */ () => { if (eventSockets.size) void work.tick((p) => (projects.resolve(p) ? workWho(p) : null), (path) => broadcast({ type: "work", path }), new Set([...eventSockets].flatMap((w) => w.data.work ?? []))).catch((e) => console.error("apad: work:", (e as Error).message)); }, 1000); // D139 (d)
// D111: a session's Claude Code finished its turn (its Stop hook) → every open page plays the done sound, when on; not while helpers work on (D131 g)
// D131: first what each session does: working, waiting for an answer, finished
every("turns", 1000, (turnsFlow) => { let how: How = sessions.pollTurns() ? "done" : "same"; for (const d of sessions.pollDone()) { turnsFlow.step("tell"); how = "done"; if (cfg.doneSound && !d.goesOn) broadcast({ type: "done", id: d.id, at: d.at }); collectFaults(d.id); if (!d.goesOn && unanswered(usage.dir, d.id)) { requests.hint(d.id); broadcast({ type: "report-hint", session: d.id }); } void sessions.readTitles(d.id); const of = sessions.sessions.get(d.id); if (of) { looks.soon(of.meta.path); if (!d.goesOn) fixes.ended(of, true); } const at = (cfg.projectBackup || cfg.penpotToken) && projects.resolve(sessions.sessions.get(d.id)?.meta.path); if (at) { if (cfg.projectBackup) backupSoon(at.path); penpot.look(at.path, d.id); } } return how; }); // D123 S8: a turn's end also collects its fault folder
// Artifact copies: the sessions' PostToolUse hook hands each artifact publish over in <usage dir>/<id>.artifacts/; the
// copy goes to the private repository (created private on first need with the settings' GitHub token, else the GitHub
// CLI's); copies recorded earlier and not yet sent go at start.
// D138: only after the yes (`artifact_copies`). Never answered, on a computer that sent copies before there was a switch: that goes on
let portalOrigin = ""; // the scheme and Host of the last request that carried a valid token (the address the user reaches)
const pagesOn = (): boolean => !SAFE && (cfg.artifactCopies ?? (pagesBefore ??= artifacts.sentBefore())); let pagesBefore: boolean | null = null; // safe mode does not know the answers
const artifacts = new Artifacts({ on: pagesOn, tell: (id, text) => addNote(STATE, id, sessions.sessions.get(id)?.meta.path ?? "", text), safe: SAFE, ...ghCli, may: () => safety.may("pages"), apad: APAD_DIR, store: join(opt("--state") ? dirname(STATE) : W.personal, "notes"), token: () => githubToken(),
  deny: () => [...sessions.denyDirs(), claudeDir(cfg)], origin: () => portalOrigin || `http://127.0.0.1:${BOUND_PORT}` });
// D101 (g) private notes: the page's state and the rounds that sync by themselves; off until the user turns it on
const notes = new NotesPortal({ may: () => safety.may("notes"), yes: (login) => safety.yesFor(login, ["notes"]), heard: (token, login) => account.heard(token, login), anew: () => { forgetSignIn(); return account.ready(); }, safe: SAFE, ticked: () => looked("notes"), memory: (path, main) => (ownMemory(cfg, [path, main]) ? null : memoryFolder(cfg, main)), lives: livesHere, use: () => ({ page: eventSockets.size > 0, paths: [...sessions.sessions.values()].flatMap((s) => { const p = s.running && s.meta.path ? projects.resolve(s.meta.path) : null; const main = p && mainOf(p.path); return p ? [p.path, ...(main ? [main] : [])] : []; }) }), apad: APAD_DIR, store: join(opt("--state") ? dirname(STATE) : W.personal, "notes"), token: () => githubToken(), state: STATE, exclusive: (f) => artifacts.exclusive(f), deviceName: () => cfg.deviceName,
  projects: () => noteHomes(projects.names()).filter((p) => DEV || !samePath(p.path, APAD_DIR)), resolve: (p) => { const r = projects.resolve(p) ?? noteHomes(projects.names()).find((x) => x.path === p); return r && (DEV || !samePath(r.path, APAD_DIR)) ? r : null; }, push: (s) => { if (s.signin === "settings" && s.trouble?.kind === "signin") void account.look(savedGithub()); broadcast({ type: "notes", notes: s }); safetySoon(); }, told: () => safetySoon(),
  ...(testSwitch("APAD_TEST_GH") ? { gh: testSwitch("APAD_TEST_GH") === "none" ? null : [testSwitch("APAD_TEST_GH")!] } : {}) });
notes.start();
/** D124: opening a project brings its rules files up to date first (a lookup when nothing changed; an update that takes longer than 15 s goes on
 *  while the session starts). */
const freshRules = async (p: { path: string; name: string }) => { if (!holdsOwnPointers(p.path)) await Promise.race([pu.refresh({ name: p.name, path: p.path }, { auto: cfg.updateRules }).catch(() => null), Bun.sleep(15_000)]); };
// Fix it: a press starts a session that knows the problem
/** A project's rules files as they are now (null: APAD keeps none there). */
const rulesNow = async (path: string) => { const p = updatable().find((x) => samePath(x.path, path)); return p ? pu.refresh(p, { force: true, auto: cfg.updateRules }) : null; };
/** The private copy waits for what was put right: its round comes now, not in a quarter of an hour. */
const copyAgain = (path: string) => { if (backups.view(path)?.fix) void backups.round([path]).catch((e) => console.error("apad: private copies:", (e as Error).message)); };
/** Everything that can name a problem of a project's history looks anew, and the open pages get what it finds. */
const gitAgain = (path: string) => { if (cfg.gitCheck) void gitc.check(path, { anew: true }).then(gitPush, () => {}); void rulesNow(path).catch((e) => console.error("apad: rules files:", (e as Error).message)); copyAgain(path); };
/** The newest run of a project's self-test, when it failed. */
async function testFacts(path: string) {
  if (keepsChecks(path)) return null; const v = await gates.look(path); if (!v) throw Object.assign(new Error("APAD could not read how this project's test stands just now. Try again in a moment."), { status: 409 });
  return v.fix ? { at: v.at ?? 0, branch: v.branch ?? "" } : null;
}
/** Which of the guardrails' checks something else stands in place of, and where git looks for them. */
async function checksFacts(path: string) {
  if (keepsChecks(path)) return null; const v = await gates.look(path); if (!v) throw Object.assign(new Error("APAD could not read this project's safety checks just now. Try again in a moment."), { status: 409 });
  if (!v.fixChecks) return null; const at = await gates.folder(path); if (!at) throw Object.assign(new Error("APAD could not read where this project keeps its own checks. Try again in a moment."), { status: 409 });
  return { missing: v.missing ?? [], ...(v.added && { added: true as const }), ...at };
}
/** What a session is to find out of them: null = they are on, or can be, and the last press was not refused. */
async function lookFacts(path: string): Promise<LookFacts | null> {
  if (keepsChecks(path)) return null; const v = await gates.look(path), why = gates.refused(path);
  return !v ? { what: "unread" } : v.state === "unknown" ? { what: "elsewhere" } : why ? { what: "refused", why } : v.state !== "on" && v.state !== "partly" ? null : v.loose || v.never ? { what: "open", ...(v.loose && { loose: true as const }), ...(v.never && { never: v.never }) } : null;
}
const gateAgain = (path: string) => { if (!keepsChecks(path)) void gates.told(path).then((gate) => { broadcast({ type: "gate", path, gate }); safetySoon(); }).catch((e) => console.error("apad: guardrails:", (e as Error).message)); };
/** The file of a project's rules that APAD cannot read, or those it may not write. */
async function rulesFacts(path: string) {
  const files = pu.stillDenied(path); if (files.length) return { what: "write" as const, files, system: OS_NAME };
  const e = await rulesNow(path), again = pu.stillDenied(path); if (again.length) return { what: "write" as const, files: again, system: OS_NAME }; // the new look tried the update again
  if (e?.wrong) return { ...e.wrong, system: OS_NAME };
  if (e?.state === "error" && e.cause === "tool") throw Object.assign(new Error("APAD could not check this project's rules files just now. Try again in a moment."), { status: 409 });
  return null;
}
/** What the Work page cannot show. */
async function boardFacts(path: string) {
  const lost = (await work.board(path, workWho(path))).notes.filter((n) => n.fix === BOARD_FIX).map((n) => (n.title ? `${n.title}: ${n.text}` : n.text));
  return lost.length ? { where: stateFolder(path), lost } : null;
}
/** What keeps a project that is being brought in from being set up; null = nothing, or it is none. One from somebody else gets no ordinary session: it would lack the guards. */
async function stampFacts(path: string) {
  const recs = pih.listRecs(STATE).filter((r) => samePath(r.workDir, path) || samePath(r.dir, path)); if (recs.some((r) => r.untrusted)) throw Object.assign(new Error("This project comes from someone else, so APAD opens no session in it for this. Rename or move the file or folder yourself, then add the project once more."), { status: 409 });
  if (recs[0]?.state !== "failed" || !recs[0].steps.stamp?.wrongKind) return null; const wrong = await stampBlocked(PLAYBOOK, path); return wrong.length ? { wrong } : null;
}
/** The masked twins of its settings file, and the folders for safety copies; what an earlier server left of either goes. */
const twins = new Twins(join(STATE, "masked"), (id) => bunCommand(join(APAD_DIR, "server", "masked.ts"), [id])), safeCopies = new SafeCopies(() => projects.realRoots());
if (!SAFE) { twins.sweep(); safeCopies.sweep(projects.names().map((x) => x.path)); }
/** Claude Code's own files as they are now, and who can put them right: a session, or only APAD (server/claudefiles.ts). */
const claudeWrong = () => claudeTrouble(claudeDir(cfg), claudeJsonPath(cfg));
const claudeKind = { work: () => ensureWork(sessions.work), look: async () => { const t = claudeWrong(); return t && { file: t.file, what: t.what, system: OS_NAME }; },
  own: async () => { const t = claudeWrong(); return !t ? "" : byApad(t, sessions.caps, sessions.rejectsFlags) ? setAside(claudeWrong) : null; }, after: () => void (async () => { await probing; await reprobe(); })(), twin: (file: string) => twins.make(file), again: (m: Masked) => twins.again(m), untwin: (m: Masked) => twins.drop(m) }; // one that runs already may have looked before
const fixes = new Fixes({ kinds: kinds({ notes, claude: claudeKind, project: (at) => projects.resolve(at),
  git: { look: (path) => gitFacts(path, { check: (p) => gitc.check(p, { fetch: cfg.gitCheck, anew: true }), changes: (p) => gitc.changes(p), rules: (p) => pu.entry(p), rulesNow, undoHeld: (p) => pu.undoHeld(p), copy: (p) => backups.view(p) }), after: gitAgain },
  test: { look: testFacts, after: (path) => { gateAgain(path); broadcast({ type: "projects" }); } },
  checks: { look: checksFacts, after: gateAgain }, look: { look: lookFacts, after: gateAgain },
  stamp: { look: stampFacts, after: () => broadcast({ type: "integrations" }) },
  rules: { look: rulesFacts, after: (path) => void rulesNow(path).catch((e) => console.error("apad: rules files:", (e as Error).message)) },
  history: { look: (path) => backups.inTheWay(path), after: copyAgain, place: (path, was) => safeCopies.prepare(path, was), over: (path) => safeCopies.over(path) },
  board: { look: boardFacts, after: (path) => broadcast({ type: "work", path }) },
  two: { look: async (path) => changedTwice(path), after: (path) => broadcast({ type: "work", path }) } }), sessions, safe: SAFE, hide: (t) => redact(t, logSecrets()), ready: freshRules });
sessions.give = (m) => fixes.give(m); sessions.take = (m) => fixes.take(m);
// D138: one yes for the four parts; each answer stands where its part keeps it
const COPIES_OFFLINE = /could not be reached|did not answer in time/, copiesOffline = () => backups.all().some((v) => v.state === "waits" && COPIES_OFFLINE.test(v.why ?? ""));
const safety: Safety = new Safety({ state: STATE, safe: SAFE, unused: () => (account.waits() ? unusedSignIn() : account.unsaid),
  owners: (p) => (p === "backup" ? copyOwners(projects.names().map((x) => x.path)) : [p === "pages" ? artifacts.sentTo() : notes.holder()].filter(Boolean)), ready: (anew) => account.ready(true, anew),
  parts: () => { const n = notes.asked(), g = cfg.projectGate; return { gate: { on: g === "yes", answered: g !== null, some: g === "new" || g === null }, backup: { on: cfg.projectBackup === true, answered: cfg.projectBackup !== null },
    pages: { on: pagesOn(), answered: cfg.artifactCopies !== null || pagesOn() }, notes: { on: n.on, answered: n.answered, wants: n.want } }; },
  // a sign-in that is there and could not be named is not "none": nobody can say yes to it
  sign: () => { const w = account.waits(); if (w) return { state: "waits", login: "", now: w.now, unnamed: !w.now }; const there = !!ghSign() || account.there(), login = there ? account.login() : ""; return { state: there ? "ok" : "none", login, unnamed: there && !login }; },
  set: (p, a, login) => {
    if (p === "notes") { if (a === "yes") return notes.want(login); if (a === "no") return notes.decline(); return notes.call("on", { on: false }).then(() => {}); }
    const [k, sec, v] = p === "gate" ? ["project_gate", "Projects", a === "yes" ? "yes" : a === "no" ? "new" : "no"] : [p === "backup" ? "project_backup" : "artifact_copies", "GitHub", a === "yes" ? "yes" : "no"];
    if (p === "backup" && a === "yes") backupDone = null; setConfigValues(CONFIG_PATH, k, [v], sec);
  },
  apply: () => { configState.mtime = -1; pollConfig(); void artifacts.retry().then(safetySoon); },
  progress: () => { const n = notes.asked(), g = gates.left(), names = projects.names(); if (g.fresh) gatesSoon(0); return { gate: { settled: g.settled || !GATE_MS, count: g.on, own: g.own.map((path) => ({ name: names.find((p) => samePath(p.path, path))?.name ?? basename(path), path })) }, backup: { settled: !!backupDone || !BACKUP_MS, copied: backupDone?.copied ?? 0, held: backupDone?.held ?? [], offline: copiesOffline() }, notes: n, pages: { settled: !artifacts.waiting, ...(artifacts.failed ? { problem: artifacts.failed.text, offline: artifacts.failed.offline } : {}) } }; } });
let safetySent = "";
/** Tell the pages, when what they show of it changed. */
function safetySoon() { const t = JSON.stringify(safety.view()); if (t !== safetySent) { safetySent = t; broadcast({ type: "config", info: configInfo() }); } }
const needsName = () => !SAFE && safety.needsName(); // the card names the account, and a yes is for one
if (!SAFE) void account.ready(needsName()); // whose the sign-in is, before the first thing that needs it
sessions.notesTold = (path) => (DEV || !samePath(path, APAD_DIR) ? notes.at(path) : { told: false });
const viewKeys = new ViewKeys(); // the rendered copies' keys: one secret per server start, memory only
// `/v/<key>/<path>`: a copy's file, read-only, as its own sandboxed document — an opaque origin (no allow-same-origin):
// it cannot read the portal's storage (the token), its calls to /api and /ws carry no token and a non-GET sends
// Origin: null; framed only by the portal; the key never leaves in a Referer
const VIEW_TYPES: Record<string, string> = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm", wasm: "application/wasm",
  txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8" };
// The page may load libraries, styles, pictures and fonts over https (a CDN) and its own files; it may not reach this
// computer or the LAN over plain http, nor send fetch/XHR/form data anywhere but its own files (D120 g). `self` is
// spelled out as well: a sandboxed page's origin is opaque, and a browser may then match 'self' to nothing.
const VIEW_SELF = (url: URL) => (/^https?:\/\/[A-Za-z0-9.\-\[\]:]+$/.test(url.origin) ? ` ${url.origin}` : "");
const viewCsp = (self: string) => "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox; frame-ancestors 'self'; default-src 'none'; " +
  `script-src 'self'${self} 'unsafe-inline' 'unsafe-eval' https:; style-src 'self'${self} 'unsafe-inline' https:; img-src 'self'${self} data: blob: https:; font-src 'self'${self} data: https:; ` +
  `media-src 'self'${self} data: blob: https:; connect-src 'self'${self}; frame-src 'none'; form-action 'none'; base-uri 'none'`;
const viewHeaders = (url: URL) => ({ "content-security-policy": viewCsp(VIEW_SELF(url)),
  "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "cache-control": "no-store", "cross-origin-opener-policy": "same-origin", "access-control-allow-origin": "*" });
// a wrong or expired key: a page in the portal's colours that says so and links the portal (its root asks for the login
// as usual; this page itself has an opaque origin and holds nothing)
const VIEW_EXPIRED = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>This view has expired · APAD</title>
<style>@font-face{font-family:Inter;src:url(/vendor/fonts/inter-4.1.woff2) format("woff2");font-weight:400 700}
html{color-scheme:dark}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#070b12;color:#eef2f7;font:14px/20px Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:30em;margin:20px;padding:24px;background:#0f1622;border-radius:24px}h1{margin:0 0 8px;font-size:18px;line-height:24px}p{margin:8px 0;color:#c5ceda}
a{display:inline-flex;align-items:center;min-height:44px;margin-top:12px;padding:0 24px;border-radius:14px;background:#a3e635;color:#0a0f05;font-weight:600;text-decoration:none}a:hover{background:#b3ef4d}a:focus-visible{outline:2px solid #eef2f7;outline-offset:2px}</style></head>
<body><main><h1>This view has expired</h1><p>A view of an artifact copy works for one hour, and ends when APAD restarts.</p><p>Open APAD, then the copy again from APAD menu → Published pages.</p><a href="/">Open APAD</a></main></body></html>\n`;
function serveView(req: Request, url: URL): Response {
  const VIEW_HEADERS = viewHeaders(url);
  const none = () => new Response("not found", { status: 404, headers: { ...VIEW_HEADERS, "content-type": "text/plain; charset=utf-8" } });
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405, headers: VIEW_HEADERS });
  const m = /^\/v\/([^/]+)\/(.*)$/.exec(url.pathname); if (!m) return none();
  const k = viewKeys.check(m[1]);
  if (!k) return new Response(VIEW_EXPIRED, { status: 404, headers: { ...VIEW_HEADERS, "content-type": "text/html; charset=utf-8" } });
  let rel: string; try { rel = decodeURIComponent(m[2]); } catch { return none(); }
  if (rel.includes("\0")) return none();
  if (!rel) rel = artifacts.entry(k.commit, k.folder);
  const body = artifacts.read(k.commit, k.folder, rel); if (!body) return none();
  const type = VIEW_TYPES[/\.([A-Za-z0-9]+)$/.exec(rel)?.[1].toLowerCase() ?? ""];
  return new Response(req.method === "HEAD" ? null : body, { headers: { ...VIEW_HEADERS, ...(type ? { "content-type": type } : { "content-type": "application/octet-stream", "content-disposition": "attachment" }) } });
}
setInterval(/* flow: artifact-copy */ () => artifacts.poll(usage.dir), Number(process.env.APAD_ARTIFACT_POLL_MS) || 500);
setTimeout(() => void artifacts.retry(), 5000).unref?.(); setInterval(/* flow: artifact-retry */ () => void artifacts.retry().then(safetySoon), 15 * 60e3).unref?.();

const PLAYBOOK = playbookDir(); // env APAD_PLAYBOOK_DIR: tests only
// ---- D123 problem reports, the sending half (server/reports.ts): off until the user opts in in the portal ----
const reporter = new Reporter({
  state: STATE, apadDir: APAD_DIR, playbookDir: PLAYBOOK, journal: faults, places: faultPlaces(APAD_DIR, PLAYBOOK),
  vocab: () => reportVocab(APAD_DIR, STATE), settingsToken: githubToken, secrets: logSecrets,
  // test runs: APAD_TEST_GH names a stand-in GitHub CLI ("none" = no GitHub CLI), never the computer's own sign-in
  ...(testSwitch("APAD_TEST_GH") ? { gh: testSwitch("APAD_TEST_GH") === "none" ? null : [testSwitch("APAD_TEST_GH")!] } : {}),
  facts: () => {
    const R = require("./release") as typeof import("./release"), i = R.installed(APAD_DIR), v = claudeProbe?.version?.match(/\d+\.\d+\.\d+/)?.[0];
    return { version: kind(APAD_DIR) === "dev" ? "dev" : R.tagOf(i), prerelease: kind(APAD_DIR) !== "dev" && R.isPrerelease(APAD_DIR),
      os: WIN ? "windows" : process.platform === "darwin" ? "macos" : "linux", arch: process.arch, bun: Bun.version, claudeCode: v ?? "unknown" };
  },
});
const requests = new Requests({ state: STATE, apadDir: APAD_DIR, journal: faults, reporter, over: (r) => broadcast({ type: "report-request", id: r.id, session: r.session, over: true }) }); // D123 (n): the sessions' requests to report a problem of APAD
sessions.guardFacts = () => packFacts({ repos: [...new Set([reporter.repoFor("apad"), reporter.repoFor("playbook"), ...Object.entries(moved).flat()].filter(Boolean))], port: server.port ?? 0, ...(cfg.accessToken ? { key: CONFIG_PATH } : {}) });
setInterval(/* flow: reports-round */ () => void reporter.tick(), Number(process.env.APAD_REPORT_TICK_MS) || 60_000).unref?.();
setTimeout(() => void reporter.tick(), 5000).unref?.();
// the user's Sends that wait for GitHub: every 15 minutes while there is one
setInterval(/* flow: reports-round */ () => { if (!reporter.outboxEmpty()) void reporter.tick({ outbox: true }); }, 15 * 60_000).unref?.();
// S8: a session's fault folder (PLAYBOOK_FAULT_DIR) is read when its turn ends (the done hook's mark), when it ends,
// and by one slow timer for all sessions as the fallback (nothing to do while no session has a folder)
const faultSeen = new Set<string>(), hooks = new HookWatch();
function collectFaults(id: string): boolean { const got = collectFaultDir(join(usage.dir, `${id}.faults`), (rec) => noteFault(rec, id), () => faults.dropped(), faultSeen, Date.now(), (a) => { const r = requests.add(a, id); if (r) broadcast({ type: "report-request", id: r.id, session: id }); else faults.dropped(); }); return !!got; }
sessions.onEnded = (s) => { if (s.meta.taskId === "gh-login") { forgetSignIn(); if (s.meta.exitCode === 0) void account.look(savedGithub(), true); void account.ready(); broadcast({ type: "config", info: configInfo() }); signInCounts(); } notes.sessionEnded(s.id); fixes.ended(s, false); collectFaults(s.id); sessions.faultDirs.delete(s.id); };
every("faults-collect", Number(process.env.APAD_FAULT_POLL_MS) || 10_000, async (faultsFlow) => {
  let how: How = "same"; for (const id of sessions.faultDirs) if (collectFaults(id)) { faultsFlow.step("keep"); how = "done"; }
  for (const x of await hooks.look(usage.dir, sessions.sessions.keys())) { faultsFlow.step("keep"); how = "done"; noteFault(seenFault("stall", x.seen), x.id); } return how; // a hook of APAD's that does not end (hookmark.ts)
}).unref?.();
// S10 (G8): at most 10 portal errors a minute are taken
const clientFaults: number[] = [];
const SERVER_STARTED = new Date().toISOString();
/** Which page this server gives: a page that was loaded from another version sees by it that it is not of this one (D130 d). */
const PAGE_CODE = ((h) => { try { for (const f of readdirSync(WEB, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort()) h.update(`${f}\0`).update(readFileSync(join(WEB, f))); return h.digest("hex").slice(0, 16); } catch { return ""; } })(createHash("sha256")); // "" = cannot tell: no page is loaded again for it
// Settings form keys: [key, section, multi-valued]
const SETTINGS: [string, string, boolean][] = [["root", "Projects", true], ["new_projects_root", "Projects", true], ["port", "Portal", false], ["bind", "Portal", false],
  ["scrollback_bytes", "Portal", false], ["command", "Claude", false], ["config_dir", "Claude", false], ["playbook_sync", "Playbook", false], ["playbook_sync_min_hours", "Playbook", false], ["user", "GitHub", false], ["update_prereleases", "Portal", false],
  ["remote_control", "Claude", false], ["device_name", "Portal", false], ["project_git_check", "Projects", false], ["parallel_check", "Projects", false], ["done_sound", "Portal", false], ["update_rules", "Playbook", false], ["project_backup", "GitHub", false], ["artifact_copies", "GitHub", false], ["project_gate", "Projects", false], ["penpot_url", "Penpot", false]];
const MODES = new Set<Mode>(["new", "continue", "resume", "pick"]);

// ---- config hot reload (M4, D24): safe keys apply live; listener/token keys need a restart ----
let movedTo = ""; // QF-05: where the folder is now, if it was moved while running ("?" = unknown)
const running = { bind: cfg.bind, port: cfg.port, accessToken: cfg.accessToken };
const SKIP_FILE = join(STATE, "setup-skipped");
const RC_SEEN = join(STATE, "remote-control-notice-seen"); // D95: the one-time "sessions now start with Remote Control"
let configState = { errors: [...safeErrors] as string[], restart: [] as string[], mtime: (() => { try { return statSync(CONFIG_PATH).mtimeMs; } catch { return 0; } })() };
// ---- D60 migration notice: the launcher moved an old folder's files; shown until OK ----
// The report lives next to the state folder (PERSONAL/migration.json; with --state: beside that folder)
const REPORT_FILE = opt("--state") ? join(dirname(STATE), REPORT_NAME) : join(W.personal, REPORT_NAME);
function migrationInfo(): { lines: string[]; legacy: boolean } | null {
  let r: Report | null = null; try { r = JSON.parse(readFileSync(REPORT_FILE, "utf8")); } catch {}
  const lines: string[] = [];
  if (r && !r.seen) {
    const bk = r.backups ?? "PERSONAL/backups";
    if (r.moved.length) lines.push("APAD now keeps everything that is yours in one folder named PERSONAL, inside the APAD folder: your settings, sign-in, sessions, saved screens and log. Nothing was deleted. Updates replace the program and never touch PERSONAL.");
    for (const w of r.aside) lines.push(`Two different copies of ${w === "settings" ? "your settings" : "your session data"} were found. APAD uses the one in PERSONAL; the other is kept in ${bk}.`);
    if (r.strays) lines.push(`${r.strays} loose ${r.strays === 1 ? "copy" : "copies"} of your settings ${r.strays === 1 ? "was" : "were"} found in the APAD folder and moved to ${bk}. ${r.strays === 1 ? "It" : "They"} can contain your secrets.`);
    if (r.linked) lines.push(`Your session data folder is a link to ${r.linked}, a place outside the APAD folder. APAD keeps using it there: that data is not inside PERSONAL and does not travel with this folder or its copies.`);
    if (r.pending.length) lines.push(`${r.pending.length} ${r.pending.length === 1 ? "item was" : "items were"} in use and could not be moved yet. APAD moves them the next time it starts.`);
  }
  // a new program started on the old layout (portal Restart after a copy-over): it moves at the next cold start
  const legacy = !opt("--state") && !opt("--config") && (W.legacyState || W.legacyConfig);
  return lines.length || legacy ? { lines, legacy } : null;
}
// ---- D60: the development folder versus the daily APAD ----
// A development checkout started on its own settings (double-click, no --config) refuses to keep secrets: agent
// sessions working there could read them, and its portal runs half-finished code. "Create my daily APAD" moves them.
const DEV = kind(APAD_DIR) === "dev" && !opt("--config");
const DEV_SECRETS_NOTE = "This development folder still holds your secrets. Move them to your daily APAD (APAD menu → This computer → Create my daily APAD).";
const DEV_REFUSAL = "This is the development folder. Secrets are saved only in your daily APAD.";
const hasSecrets = () => !!(cfg.oauthToken || cfg.apiKey || cfg.accessToken || savedGithub());
/** The daily APAD may be made only from a clean tree whose HEAD is exactly a tree the whole selftest passed on (the green
 *  record, server/devrecord.ts). Null = OK, else why not. */
const NOT_GREEN = "This version has not passed APAD's own tests yet. Press Run the tests (about half a minute), then press Create my daily APAD again.";
async function greenProblem(): Promise<string | null> {
  if (!Bun.which("git")) return "Git is not installed, so APAD cannot tell which version is tested.";
  const g = async (...a: string[]) => (await runCapture(["git", "-C", APAD_DIR, ...a], limit(15000))).out.trim();
  if (await g("status", "--porcelain", "--untracked-files=normal")) return "The development folder has changes that are not committed. Commit them and run the tests, then try again.";
  if (!isGreen(resolve(APAD_DIR, await g("rev-parse", "--git-common-dir")), await g("rev-parse", "HEAD^{tree}"))) return NOT_GREEN;
  return null;
}
const PLAIN_COPY_UPDATE = "This APAD folder is a plain copy. Use Update from a folder…, or copy a newer APAD folder over this one without its playbook folder. Everything in the PERSONAL folder is yours and stays as it is.";
const LEGACY_NOTE = "Your personal files move into the PERSONAL folder the next time APAD starts after Stop or after this computer restarts.";
/** The result of the last update / undo, until the user has seen it (`stuck`: it stopped half-way, `error` says why). `retry`: the version that did not go in is still ready. */
/** The update's state for a page: what a failed one quotes of a log also loses the secrets this APAD knows by value. */
const updateStatus = () => { const s = updateCore.status(); return s.last?.error ? { ...s, last: { ...s.last, error: redact(s.last.error, logSecrets()) } } : s; };
function updateNote() {
  try { const s = updateStatus(), l = s.last; if (l && !l.seen && s.interrupted) return { ...l, stuck: true, error: s.interrupted, canUndo: false, retry: false }; return l && !l.seen && ["done", "undone", "rolledback"].includes(l.state) ? { ...l, canUndo: s.canUndo, retry: l.state === "rolledback" && !!s.staged } : null; } catch { return null; }
}
/** This server may be the new version itself, answering a moment before the swapper records the update as done: the pages
 *  already open are told the result then. */
function tellUpdateResult() {
  // a journal that is there but cannot be read at this moment (Windows, while the swapper replaces it) is asked again
  const t0 = Date.now(), open = () => { try { const s = updateCore.status(); return s.busy || (s.unread && Date.now() - t0 < 600_000); } catch { return false; } };
  if (!open() || updateNote()) return;
  const ask = () => { if (updateNote()) broadcast({ type: "config", info: configInfo() }); else if (open()) setTimeout(ask, 300); };
  setTimeout(ask, 300);
}
/** What the page of "Keep my work safe" and a later yes say beside the switches: was a part on before, and which projects did the user stop. */
async function safetyMore() {
  await account.ready(); const n = await notes.get(), own = (x: Listed) => ({ name: x.name, path: x.path }), listed = projects.names().filter((x) => DEV || !samePath(x.path, APAD_DIR));
  const more: Record<Part, { earlier: boolean; stopped: Held[] }> = { gate: { earlier: false, stopped: [] }, pages: { earlier: artifacts.unsent(), stopped: [] },
    backup: { earlier: copyOwners(listed.map((x) => x.path)).length > 0, stopped: listed.filter((x) => copyStopped(x.path)).map(own) }, notes: { earlier: notes.asked().earlier, stopped: n.projects.filter((x) => x.state === "out").map((x) => ({ name: x.name, path: (listed.find((l) => samePath(l.path, x.project)) ?? listed.find((l) => samePath(mainOf(l.path) ?? "", x.project)))?.path ?? x.project /* only its worktree is listed: the page can open that one */ })) } };
  return { safety: safety.view(), more };
}
let releases: string | undefined; // the Releases page, for a page that cannot read the news (D122 g); asked once
function configInfo() {
  const mig = migrationInfo();
  return { startedAt: SERVER_STARTED, pageCode: PAGE_CODE, devFolder: DEV, migration: mig?.lines.length ? mig.lines : null, safe: SAFE, address: `${cfg.bind}:${(() => { try { return server.port; } catch { return cfg.port; } })()}`, restartFailed, config: cfg.source ? shortPath(cfg.source) : "defaults", warnings: [...(movedTo ? [`The APAD folder was moved or renamed while APAD was running${movedTo !== "?" ? ` (it is now ${movedTo})` : ""}. APAD keeps its current settings until you use APAD menu → Restart.`] : []), ...(mig?.legacy ? [LEGACY_NOTE] : []), ...(DEV && hasSecrets() ? [DEV_SECRETS_NOTE] : []), ...cfg.warnings.filter((w) => !(claudeProbe && claudeProbe.state !== "missing" && /: command `[^`]*` not found/.test(w)))] /* E2E-11: no stale "not found" once it is found */, stateWarnings: sessions.stateWarnings(), configErrors: configState.errors,
    restartNeeded: configState.restart, firstLaunch: !cfg.source && !existsSync(SKIP_FILE), rcNotice: cfg.remoteControl && !existsSync(RC_SEEN), gitCheck: cfg.gitCheck, parallelCheck: cfg.parallelCheck, doneSound: cfg.doneSound, projectBackup: cfg.projectBackup === true, safety: SAFE ? null : safety.view(), notesRecord: notes.untold(), notesMemory: sessions.memoryKnown && notes.memoryAsks(), notesMemoryOut: notes.memoryOut(), ghCli: !!Bun.which("gh"), githubSaved: !!githubToken(), githubNote: account.note(), githubWaits: account.waits(), newProjectsRoots: cfg.newProjectsRoots,
    playbook: existsSync(join(PLAYBOOK, "bin", "new-project")), fixAsks: fixes.asks(), claude: claudeSummary(), update: updateNote(), releases };
}
/** QG-04 / QG-17: the Settings helper and the Playbook sync run only WITH their safeguards (instructions file +
 *  allowed/denied tools). Without them, or without a working Claude Code, they do not start: a plain reason
 *  and the route that works instead. */
async function safeguardsMissing(kind: "helper" | "sync" | "integrate", untrusted = false): Promise<string | null> {
  if (process.env.APAD_PROBE_CAPS === "off") return null; // tests with fake programs that do not describe themselves
  if (!claudeProbe) await reprobe();
  const pr = claudeProbe;
  const who = kind === "helper" ? "The Settings helper" : kind === "sync" ? "The Playbook sync" : "The integration helper";
  const instead = kind === "helper" ? "Use the Settings form instead (APAD menu → Settings)" : kind === "sync" ? "Update Claude Code first (APAD menu → Check APAD)"
    : "The plain steps (download, branch, playbook stamp, check) are done without it; update Claude Code from APAD menu → Check APAD to get the helper";
  if (!pr || (pr.state !== "ok" && pr.state !== "rejects-flags")) return `${who} needs a working Claude Code (${pr?.detail || "not checked yet"}). ${kind === "sync" ? "Install" : `${instead}, or install`} Claude Code from APAD menu → Check APAD.`;
  const need: [boolean, string][] = [[pr.caps.appendSystemPromptFile, "its instructions file (--append-system-prompt-file)"], [pr.caps.allowedTools, "its list of allowed commands (--allowedTools)"],
    ...(kind !== "sync" ? [[pr.caps.disallowedTools, "its list of denied commands (--disallowedTools), which keeps your secrets out of reach"] as [boolean, string]] : []),
    // R15: a project from someone else: its own Claude settings, hooks and MCP servers must stay off
    ...(kind === "integrate" && untrusted ? [[pr.caps.settingSources, "switching off the project's own Claude settings and hooks (--setting-sources)"], [pr.caps.strictMcpConfig, "switching off the project's own MCP servers (--strict-mcp-config)"]] as [boolean, string][] : [])];
  const miss = need.filter(([ok]) => !ok).map(([, w]) => w);
  if (pr.state === "rejects-flags") miss.push("APAD's options (the configured command rejects them)");
  return miss.length ? `${who} was not started: this Claude Code cannot give it ${miss.join(", ")}, and it never runs without them. ${instead}.` : null;
}

// ---- R12: Claude Code probe (no model tokens): drives the Get started checklist, health and reduced mode ----
let lastOnboardingBackup: { file: string; backup: string | null } | null = null;
let claudeProbe: Probe | null = null, probing: Promise<void> | null = null;
// ---- R14 Claude HUD guarantee: probe after every Claude Code probe; INSTALL starts by itself (visible task) ----
let hudProbe: HudProbe | null = null;
let hudAutoTried = false; // one automatic install per server run: a task that died without a result never loops
const HUD_TASK = "hud", HUD_AUTO = process.env.APAD_HUD_AUTO !== "off" && !process.env.APAD_NO_FETCH; // tests: no automatic install or update
const hudArgv = (action: string, ...extra: string[]) => [process.execPath, join(APAD_DIR, "server", "hud-cli.ts"), action, "--config", CONFIG_PATH, "--state", STATE, ...extra];
const hudTaskRunning = () => [...sessions.sessions.values()].some((s) => s.meta.mode === "task" && s.meta.taskId === HUD_TASK && s.running);
function hudRefresh(): HudProbe | null {
  try { hudProbe = probeHud({ cfgDir: claudeDir(cfg), apadDir: APAD_DIR, stateDir: STATE, claudeUsable: ["ok", "rejects-flags"].includes(claudeProbe?.state ?? "") } /* E2E-12: installed is enough (no sign-in needed to set up the HUD) */); }
  catch (e) { console.error("claude hud probe failed:", (e as Error).message); }
  return hudProbe;
}
function hudTask(action: string, title: string, ...extra: string[]) { return sessions.task(HUD_TASK, title, hudArgv(action, ...extra)); }
function hudAuto() {
  const h = hudProbe; if (!h || !HUD_AUTO || SAFE || hudTaskRunning()) return;
  if (h.state === "install") { if (hudAutoTried) return; hudAutoTried = true; try { hudTask("install", "Install Claude HUD"); console.log("claude hud: not installed, no status line — installing it (visible task)"); } catch (e) { console.error("claude hud install could not start:", (e as Error).message); } return; }
  const last = readChoice(STATE).lastUpdate;
  if (h.state === "ok" && (!last || Date.now() - Date.parse(last) > 24 * 3600e3)) { // the newest version, quietly, once a day
    void runCapture(hudArgv("update"), limit(600000)).then(() => { hudRefresh(); hudAuto(); broadcast({ type: "config", info: configInfo() }); }); // a newer version needing a prerequisite → fixed by itself
  }
}
/** E2E-09: a computer without Claude Code gets it by itself — Anthropic's official installer as a visible task, once per
 *  server run (the Get started list shows it running; a failure leaves the Install button). Only for the default
 *  command and when nothing usable was found anywhere; tests and safe mode never install. */
let claudeAutoTried = false;
const claudeInstalling = () => [...sessions.sessions.values()].some((s) => s.meta.mode === "task" && s.meta.taskId === "install-claude" && s.running);
function claudeAuto() {
  const p = claudeProbe;
  // test switch (test runs only) APAD_TEST_CLAUDE_INSTALLER=<script>: a stand-in for the official installer (run with this Bun), so the
  // whole path — missing → installer task → found in <home>/.local/bin → usable — is tested without the network
  const stand = testSwitch("APAD_TEST_CLAUDE_INSTALLER");
  if (!p || claudeAutoTried || !(HUD_AUTO || stand) || SAFE || p.state !== "missing" || p.candidates.length || cfg.command[0] !== "claude" || claudeInstalling()) return;
  claudeAutoTried = true;
  const t = TASKS.find((x) => x.id === "install-claude"); if (!t) return;
  try { sessions.task(t.id, t.title, stand ? [process.execPath, stand] : t.argv(cfg)); console.log("claude: not installed — installing it with Anthropic's official installer (visible task)"); }
  catch (e) { console.error("claude install could not start:", (e as Error).message); }
}
/** D105: the playbook's tools are Python, which sessions run all the time — a computer without a working Python 3 gets
 *  one for this user by itself, as a visible task (server/python.ts), ONCE: the marker in the state folder keeps a
 *  failed attempt from repeating at every start (Health's Install Python stays the repair). Offline is a failed
 *  attempt; APAD_NO_FETCH / APAD_HUD_AUTO=off (tests) and safe mode never try, unless a test names a stand-in server. */
function pythonAuto() {
  const stand = testSwitch(WIN ? "APAD_TEST_PY_API" : "APAD_TEST_PY_BASE");
  if (SAFE || !(HUD_AUTO || stand) || !(WIN || process.platform === "linux") || existsSync(pythonAutoMarker(STATE))) return;
  let late = false; if (pythonArgv(() => { late = true; })) return;
  if (late) { console.log("python: one is there but did not answer in time; none is installed beside it"); return; } // the next start looks again
  const t = TASKS.find((x) => x.id === "install-python"); if (!t) return;
  try {
    writeFileSync(pythonAutoMarker(STATE), JSON.stringify({ at: new Date().toISOString() }) + "\n", { mode: 0o600 });
    sessions.task(t.id, t.title, t.argv(cfg)); console.log("python: none that runs — installing one for this user (visible task)");
  } catch (e) { console.error("python install could not start:", (e as Error).message); }
}
setTimeout(pythonAuto, 1500);
function claudeSummary() {
  const p = claudeProbe;
  if (!p) return { checking: true };
  return { state: p.state, detail: p.detail, path: p.path, configured: p.configured, candidates: p.candidates, version: p.version, missingCaps: p.missingCaps,
    installing: claudeInstalling(), signIn: p.signIn, usable: p.usable, reduced: p.reduced, onboardingPending: p.onboardingPending, claudeJson: p.claudeJson, settingsIssue: p.settingsIssue, settingsFix: p.settingsFix,
    statusLineBlocked: p.statusLineBlocked, configDirIssue: p.configDirIssue, canSetupToken: p.caps.setupToken, canAuthLogin: p.caps.authStatus, at: p.at,
    hud: hudProbe ? { ...hudProbe, running: hudTaskRunning() } : null };
}
function reprobe(): Promise<void> {
  if (probing) return probing;
  probing = (async () => {
    try {
      addUserBin(); // E2E-11: Claude Code installed while APAD runs (its official place) is reached by everything from now on
      claudeProbe = await probeClaude(cfg, childEnv(cfg));
      const apply = process.env.APAD_PROBE_CAPS !== "off"; // tests with fake programs keep every flag unless they test reduced mode
      sessions.caps = apply && (claudeProbe.state === "ok" || claudeProbe.state === "rejects-flags") ? claudeProbe.caps : {}; if (claudeProbe.takes) sessions.takes = claudeProbe.takes;
      sessions.rejectsFlags = apply && claudeProbe.state === "rejects-flags";
      sessions.signIn = claudeProbe.signIn; sessions.machineSignIn = claudeProbe.machineSignIn ?? null;
      // D95: Remote Control only when this Claude Code lists it and takes APAD's options; a new version tries again
      if (sessions.rcVersion !== claudeProbe.version) { sessions.rcRefused = false; sessions.rcVersion = claudeProbe.version; }
      sessions.rcKnown = claudeProbe.state === "ok" ? !!claudeProbe.caps.remoteControl : claudeProbe.state === "rejects-flags" ? false : null;
      if (testSwitch("APAD_TEST_RC") === "on") sessions.rcKnown = true; // tests whose stand-in Claude Code is not a full one
      sessions.turnsKnown = (apply && claudeProbe.state === "ok" && turnsKnown(claudeProbe.version)) || testSwitch("APAD_TEST_TURNS") === "on"; // D131
      sessions.startKnown = (apply && claudeProbe.state === "ok" && turnsKnown(claudeProbe.version, START_MIN)) || testSwitch("APAD_TEST_TURNS") === "on"; // D101 (k)
      sessions.memoryKnown = (apply && claudeProbe.state === "ok" && turnsKnown(claudeProbe.version, MEMORY_MIN)) || testSwitch("APAD_TEST_TURNS") === "on"; // D101 (m)
      sessions.rejected = apply ? claudeProbe.rejected : [];
      hudRefresh(); hudAuto(); claudeAuto();
      broadcast({ type: "config", info: configInfo() });
    } catch (e) { console.error("claude probe failed:", (e as Error).message); }
    finally { probing = null; }
  })();
  return probing;
}
function pollConfig(configFlow?: Flow): How {
  // QF-05: the APAD folder was renamed/moved while running → keep the running settings (never fall back to
  // defaults), say so once, and let Restart continue from the new place
  if (!movedTo && !existsSync(join(APAD_DIR, "server", "main.ts"))) {
    let now = ""; try { now = require("node:fs").realpathSync(process.cwd()); } catch {}
    movedTo = now && existsSync(join(now, "server", "main.ts")) ? now : "?";
    console.error(`apad: the APAD folder was moved or renamed while running${movedTo !== "?" ? ` (now ${movedTo})` : ""}; settings kept until a restart`);
    broadcast({ type: "config", info: configInfo() });
  }
  if (movedTo) return "same";
  let m = 0; try { const st = statSync(CONFIG_PATH); m = st.mtimeMs; if (st.mode & 0o077) chmodSync(CONFIG_PATH, 0o600); } catch {} // QD-01: mode-only widening too
  if (m === configState.mtime) return "same";
  configFlow?.step("read"); configState.mtime = m;
  const next = loadConfig(CONFIG_PATH);
  if (SAFE) { // safe mode never applies the file; it only tells whether it is fixed (then: restart = leave safe mode)
    configState.errors = next.errors; configState.restart = next.errors.length ? [] : ["leave safe mode"];
    broadcast({ type: "config", info: configInfo() }); return "done";
  }
  configFlow?.step("apply"); applyOverrides(next);
  if (next.errors.length) { configState.errors = next.errors; broadcast({ type: "config", info: configInfo() }); return "done"; } // keep running config
  configState.errors = [];
  const backed = cfg.projectBackup, paged = cfg.artifactCopies, gated = cfg.projectGate, pen = `${cfg.penpotUrl} ${cfg.penpotToken}`; for (const k of HOT_KEYS) (cfg as any)[k] = next[k];
  cfg.source = next.source; cfg.warnings = next.warnings;
  configState.restart = RESTART_KEYS.filter((k) => next[k] !== running[k]).map((k) => (k === "accessToken" ? "access_token" : k));
  console.log(`config reloaded${configState.restart.length ? ` (restart needed for: ${configState.restart.join(", ")})` : ""}`);
  void scanPlaybook(false); void reprobe(); if (BACKUP_MS && backed !== true && cfg.projectBackup) void backups.begin(); else if (backed && !cfg.projectBackup) { backupDone = null; void backups.round(); } else backupSoon();
  if (paged !== cfg.artifactCopies) { pagesBefore = null; void artifacts.retry().then(safetySoon); }
  if (gated !== cfg.projectGate) gates.anew(); gatesSoon(gated !== cfg.projectGate ? 0 : GATE_MS);
  if (cfg.penpotToken && pen !== `${cfg.penpotUrl} ${cfg.penpotToken}`) penpotAll();
  broadcast({ type: "config", info: configInfo() });
  broadcast({ type: "projects" }); return "done";
}
every("settings-poll", Number(process.env.APAD_CONFIG_POLL_MS) || 2000, (configFlow) => pollConfig(configFlow)).unref?.();

async function body(req: Request): Promise<any> {
  try { const b = await req.json(); return b && typeof b === "object" ? b : null; } catch { return null; }
}

const shellQuote = (a: string) => (/^[A-Za-z0-9_\/.:=@%+,-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

function startError(e: unknown): Response {
  const msg = (e as Error).message ?? "";
  if ((e as any)?.status && (e as any).status < 500) return json({ error: msg }, (e as any).status); // a plain, specific reason (QG-02/11/17)
  if (!(e as any)?.noStart) return failed(e); // a fault on the way to it, or of a task's own program: said as what it is
  console.error("session start failed:", msg);
  const why = /ENOENT|not found|No such file/i.test(msg) ? "command not found" : /EACCES|permission/i.test(msg) ? "permission denied" : "it failed to start";
  return json({ error: `could not start \`${basename(cfg.command[0] ?? "claude")}\`: ${why} — APAD menu → Check APAD can install Claude Code, or set the Claude command in APAD menu → Settings`, /* for a place with a button that opens Check APAD */ check: true, why: `Claude Code could not start: ${why === "command not found" ? "its program was not found" : why === "permission denied" ? "your user of this computer may not run its program" : "its program did not run"}. Check APAD shows what to do.` }, 500);
}

// ---- new project (M5, D25): stamp with the playbook's bin/new-project, then open a session ----
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** D86: the folder for new projects may not exist yet (a fresh computer: the default ~/Projects; settings copied
 *  from another computer) — it is made when first needed; null, or the plain text when it cannot be made. */
function ensureNewRoot(root: string): string | null {
  try { mkdirSync(root, { recursive: true }); return statSync(root).isDirectory() ? null : `The folder for new projects, ${root}, is not a folder. Choose another one in APAD menu → Settings.`; }
  catch (e) { return `The folder for new projects, ${root}, does not exist and APAD could not make it (${(e as any)?.code ?? "unknown reason"}). Choose another one in APAD menu → Settings.`; }
}
async function newProject(b: any): Promise<Response> {
  if (!b || typeof b.name !== "string") return json({ error: "name (string) is required" }, 400);
  const name = b.name.trim();
  if (!NAME_RE.test(name) || name.endsWith(".git") || name.endsWith(".")) return json({ error: "name: letters, digits, '.', '_' or '-', up to 64, starting with a letter or digit, not ending with '.' (no slashes or spaces)" }, 400);
  const np = nameProblem(name); if (np) return json({ error: `name: ${np}` }, 400); // the same rules on both systems (a copy opens on either)
  if (b.root != null && typeof b.root !== "string") return json({ error: "root must be a string" }, 400);
  if (!cfg.newProjectsRoots.length) return json({ error: "There is no folder for new projects in your settings (APAD menu → Settings → Where new projects go)." }, 409);
  const root = b.root ? cfg.newProjectsRoots.find((r) => samePath(r, resolve(b.root))) : cfg.newProjectsRoots[0]; // trailing slash / case (Windows) ignored
  if (!root) return json({ error: "Choose one of your folders for new projects (APAD menu → Settings → Where new projects go)." }, 403);
  const noRoot = ensureNewRoot(root); if (noRoot) return json({ error: noRoot }, 409);
  const dir = join(root, name);
  if (existsSync(dir)) return json({ error: `${name} already exists in ${root}` }, 409);
  const stamp = join(PLAYBOOK, "bin", "new-project");
  if (!existsSync(stamp)) return json({ error: playbookMissingMsg() }, 409);
  mkdirSync(dir, { recursive: false });
  const cleanup = () => { try { if (readdirSync(dir).length === 0) rmdirSync(dir); } catch {} }; // only the folder we just made, only if still empty
  const r = stampProject(PLAYBOOK, dir, true, cfg.projectGate !== "no"); // R11: the templates contract in TypeScript — no bash needed
  const out = r.out.trim();
  if (!r.ok) {
    const left = (() => { try { return readdirSync(dir).length; } catch { return 0; } })();
    cleanup();
    return json({ error: `Stamping the new project from the playbook failed: ${out.split("\n").slice(-2).join(" / ") || "no output"}${left ? ` — ${dir} was left as it is (it has files)` : " — nothing was created"}` }, 422);
  }
  const proj = projects.resolve(dir);
  if (!proj) return json({ error: "The project was made, but it is not inside one of your projects folders (APAD menu → Settings).", created: dir }, 500);
  if (cfg.projectGate === "no") await gates.made(proj.path);
  broadcast({ type: "projects" });
  try {
    const s = sessions.create({ path: proj.path, name: proj.name, cols: b.cols, rows: b.rows, mode: "new", extra: [] });
    return json({ project: { name: proj.name, path: proj.path }, stamp: out, session: s.info() }, 201);
  } catch (e) { // D87: the project IS there — say so, or the user creates it again and is told it already exists
    const r = startError(e), why = ((await r.json().catch(() => ({}))) as any).error ?? "it failed to start";
    return json({ error: `The project ${proj.name} was created, but its first session did not start: ${why}`, created: dir }, r.status);
  }
}

// ---- R15 Project Integration Helper: plain steps as a visible task, then the AI helper session in the project ----
const intTask = (id: string) => `integrate-${id}`;
/** E2E-15: who the saved GitHub token belongs to (GitHub's /user; the token only in that request's header), so the
 *  owner's own repositories count as theirs without a separate GitHub user setting. github.user still wins. */
let tokenLogin: { tok: string; login: string } | null = null;
async function githubLogin(): Promise<string> {
  const u = githubUser(); if (u) return u;
  await account.ready(); const a = ghSign(), tok = a?.token; if (!tok) return "";
  if (tokenLogin?.tok === tok) return tokenLogin.login;
  try {
    const r = await fetch(`${testSwitch("APAD_TEST_GITHUB_API") ?? "https://api.github.com"}/user`, { headers: { authorization: `Bearer ${tok}`, accept: "application/vnd.github+json", "user-agent": "APAD" }, signal: AbortSignal.timeout(limit(10000)) });
    const j: any = r.ok ? await r.json() : null, login = typeof j?.login === "string" && LOGIN_RE.test(j.login) ? j.login : "";
    if (login) heard.login(a!, login); else if (r.status === 401) heard.refused(a!);
    tokenLogin = { tok, login }; return login;
  } catch { return ""; }
}
const githubUser = () => { try { return (parseConfigText(readFileSync(CONFIG_PATH, "utf8")).get("github.user") ?? []).map((e) => e.v).filter(Boolean)[0] ?? ""; } catch { return ""; } };
const helperOf = (dir: string) => [...sessions.sessions.values()].filter((s) => s.meta.integrate && samePath(s.meta.path, dir)).sort((a, b) => b.meta.startedAt.localeCompare(a.meta.startedAt))[0];
const checking = new Set<string>();
/** A record as the portal shows it: its steps, the task and helper sessions, listed or not. After the helper ended, the
 *  playbook's check runs again once (its verdict is what "done" means). */
async function integrationView(r: pih.Rec) {
  const h = helperOf(r.workDir), task = [...sessions.sessions.values()].find((s) => s.meta.mode === "task" && s.meta.taskId === intTask(r.id));
  if (r.state === "ready" && h && !h.running && h.meta.endedAt && (!r.steps.check || r.steps.check.at < h.meta.endedAt) && !checking.has(r.id)) await recheck(r);
  const room = projects.resolve(r.workDir) ? await stampFacts(r.workDir).catch(() => null) : null; // none for one from somebody else; `again`: the folder to add once more
  return { ...r, ...(room ? { fix: STAMP_FIX } : {}), again: r.state === "failed" && r.steps.stamp?.wrongKind ? r.workDir : null, task: task ? { id: task.id, running: task.running } : null, helper: h ? { id: h.id, running: h.running, canResume: h.canResume() } : null,
    listed: !!projects.resolve(r.workDir), done: !!r.steps.check?.ok };
}
/** The check the record was judged by (D62 (i): a folder set up before it was added, by what an update can fix), run
 *  again; its answer goes into the record as it is by then (one removed from the list meanwhile stays removed). */
async function recheck(r: pih.Rec) {
  checking.add(r.id);
  try {
    r.steps.check = pih.verdictStep(await pih.adoptionCheck(PLAYBOOK, r.workDir, pih.checkArgs(r)));
    const now = pih.loadRec(STATE, r.id); if (now) { now.steps.check = r.steps.check; pih.saveRec(STATE, now); }
  }
  finally { checking.delete(r.id); }
}
/** Add `dir` (a folder outside every project folder) to the project folders (the user confirmed it in the dialog). */
function addRoot(dir: string): string | null {
  const kv = existsSync(CONFIG_PATH) ? parseConfigText(readFileSync(CONFIG_PATH, "utf8")) : new Map();
  const cur = (kv.get("projects.root") ?? []).map((e: any) => e.v).filter(Boolean);
  const vals = [...(cur.length ? cur : cfg.roots), dir];
  try { setConfigValues(CONFIG_PATH, "root", vals, "Projects"); } catch { return "APAD could not save the new project folder in your settings."; }
  const next = loadConfig(CONFIG_PATH); applyOverrides(next);
  if (next.errors.length) return `Your settings have a problem, so the folder was not added: ${next.errors[0]}`;
  cfg.roots = next.roots; cfg.newProjectsRoots = next.newProjectsRoots;
  try { configState.mtime = statSync(CONFIG_PATH).mtimeMs; } catch {}
  broadcast({ type: "config", info: configInfo() }); broadcast({ type: "projects" });
  return null;
}
// ---- D124: the projects' rules files (server/projectupdate.ts) ----
/** A listed project whose rules files APAD keeps current, from a `path` (body or query); or why not. */
function puProject(path: unknown): { name: string; path: string } | Response {
  if (typeof path !== "string" || !path) return json({ error: "path (string) is required" }, 400);
  const proj = projects.resolve(path);
  if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
  if (holdsOwnPointers(proj.path)) return json({ error: `${proj.name} is an APAD folder or a playbook: it keeps its own playbook, so APAD does not update its rules files.` }, 409);
  return { name: proj.name, path: proj.path };
}
async function projectUpdateApi(req: Request, url: URL, p: string): Promise<Response | null> {
  if (p === "/api/project-update" && req.method === "GET") return json({ auto: cfg.updateRules, projects: pu.list() });
  if (p === "/api/project-update/plan" && req.method === "GET") {
    const pr = puProject(url.searchParams.get("path")); if (pr instanceof Response) return pr;
    return json(await pu.view(pr));
  }
  if (p === "/api/project-update/file" && req.method === "GET") {
    const pr = puProject(url.searchParams.get("path")); if (pr instanceof Response) return pr;
    const f = url.searchParams.get("file");
    if (!f) return json({ error: "file (string) is required" }, 400);
    const r = pu.fileChange(pr.path, f);
    return r ? json(r) : json({ error: `${f} is not a file of ${pr.name}'s last rules update.` }, 404);
  }
  if (req.method !== "POST") return null;
  const b = await body(req);
  if (p === "/api/project-update/check") { // Check now: one project, or all (no path)
    if (b?.path == null) { await scanRules(true); return json({ auto: cfg.updateRules, projects: pu.list() }); }
    const pr = puProject(b.path); if (pr instanceof Response) return pr;
    return json({ project: await pu.refresh(pr, { force: true, auto: cfg.updateRules }) });
  }
  if (p === "/api/project-update/apply") {
    if (!b) return json({ error: "invalid JSON" }, 400);
    const pr = puProject(b.path); if (pr instanceof Response) return pr;
    if (typeof b.hash !== "string" || !/^[a-z2-7]{16}$/.test(b.hash)) return json({ error: "hash must be the plan's hash (16 characters) as the plan showed it" }, 400);
    const take = b.take ?? [];
    if (!Array.isArray(take) || !take.every((t: unknown) => typeof t === "string" && t.length > 0 && t.length < 300) || take.length > 200) return json({ error: "take must be a list of choice ids" }, 400);
    const r = await pu.apply(pr, b.hash, take);
    if ("changed" in r) return json({ error: "The update changed since it was shown; it is shown again.", changed: true, plan: await pu.view(pr) }, 409);
    if ("error" in r) return json({ error: r.error, fix: r.fix }, r.status);
    return json({ project: r.entry });
  }
  if (p === "/api/project-update/save") { // Save my change: one commit of the files the project waits for, then its update
    const pr = puProject(b?.path); if (pr instanceof Response) return pr;
    const files = b.files;
    if (!Array.isArray(files) || !files.length || files.length > 200 || !files.every((f: unknown) => typeof f === "string" && f.length > 0 && f.length < 300)) return json({ error: "files must be the list of files to save, as the project's state names them (unsaved)" }, 400);
    const r = await pu.save(pr, files);
    if ("changed" in r) return json({ error: "The files with changes are others than shown; they are shown again. Nothing was saved.", changed: true, project: r.entry }, 409);
    return "error" in r ? json({ error: r.error, ...(r.cause ? { cause: r.cause } : {}), fix: r.fix }, r.status) : json({ saved: r.saved, project: r.entry });
  }
  if (p === "/api/project-update/undo") {
    const pr = puProject(b?.path); if (pr instanceof Response) return pr;
    if (b.at !== undefined && typeof b.at !== "string") return json({ error: "at must be the time of the update to undo, as the project's last update gives it" }, 400);
    const r = await pu.undo(pr, b.at);
    return "error" in r ? json({ error: r.error, fix: r.fix }, r.status) : json(r);
  }
  if (p === "/api/project-update/auto") {
    if (typeof b?.on !== "boolean") return json({ error: "on must be true or false" }, 400);
    try { setConfigValues(CONFIG_PATH, "update_rules", [b.on ? "yes" : "no"], "Playbook"); } catch { return json({ error: "APAD could not save that in your settings." }, 500); }
    cfg.updateRules = b.on; configState.mtime = -1; pollConfig();
    void scanRules(); // on: the updates due; off: each state's sentence said anew (no process for an unchanged project)
    return json({ auto: cfg.updateRules });
  }
  return null;
}
/** Projects whose request to be added is being answered: the checks before its task starts take a while, and a second
 *  request (a double click, another page) must not start a second one in the same repository. */
const adding = new Set<string>();
async function integrateApi(req: Request, p: string): Promise<Response | null> {
  if (p === "/api/integrations" && req.method === "GET") return json({ integrations: await Promise.all(pih.listRecs(STATE).map(integrationView)), playbook: existsSync(join(PLAYBOOK, "templates", "project")) });
  if (req.method !== "POST") return null;
  const b = await body(req);
  if (p === "/api/integrate/link") { // live check of a pasted link (nothing is downloaded)
    const l = pih.parseRepoLink(b?.link); if ("error" in l) return json({ error: l.error }, 400);
    const root = typeof b?.root === "string" && b.root ? cfg.newProjectsRoots.find((r) => samePath(r, resolve(b.root))) : cfg.newProjectsRoots[0];
    return json({ owner: l.owner, repo: l.repo, url: l.url, dest: root ? pih.freeDest(root, l.name) : null });
  }
  if (p === "/api/integrate") {
    if (!b || (b.source !== "local" && b.source !== "github")) return json({ error: "source must be local or github" }, 400);
    if (!existsSync(join(PLAYBOOK, "templates", "project"))) return json({ error: playbookMissingMsg() }, 409);
    const id = randomBytes(8).toString("hex"), now = new Date().toISOString();
    let rec: pih.Rec, mine = "";
    try {
    if (b.source === "github") {
      const l = pih.parseRepoLink(b.link); if ("error" in l) return json({ error: l.error }, 400);
      if (b.root != null && typeof b.root !== "string") return json({ error: "root must be a string" }, 400);
      if (!cfg.newProjectsRoots.length) return json({ error: "There is no folder for new projects in your settings (APAD menu → Settings → Where new projects go)." }, 409);
      const root = b.root ? cfg.newProjectsRoots.find((r) => samePath(r, resolve(b.root))) : cfg.newProjectsRoots[0];
      if (!root) return json({ error: "Choose one of your folders for new projects (APAD menu → Settings → Where new projects go)." }, 403);
      const noRoot = ensureNewRoot(root); if (noRoot) return json({ error: noRoot }, 409);
      const dest = pih.freeDest(root, l.name); if (!dest) return json({ error: `There are already too many folders named ${l.name} in ${root}.` }, 409);
      const me = await githubLogin(), own = !!me && me.toLowerCase() === l.owner.toLowerCase();
      rec = { id, createdAt: now, source: "github", link: l.url, owner: l.owner, untrusted: !own, dir: dest, workDir: dest, name: basename(dest), state: "preparing", steps: {} };
    } else {
      if (typeof b.path !== "string" || !b.path.trim()) return json({ error: "Type the folder of the project." }, 400);
      const raw = b.path.trim(), why = badPathReason(raw);
      if (why) return json({ error: `That folder name cannot be used: ${why}.` }, 400);
      const abs = resolvePath(raw, process.env.HOME || require("node:os").homedir());
      const rp = realPath(abs);
      if (!rp || !statSync(rp).isDirectory()) return json({ error: `There is no folder ${abs}.` }, 404);
      const apad = realPath(APAD_DIR) ?? APAD_DIR, pbr = realPath(PLAYBOOK) ?? PLAYBOOK;
      if ([apad, pbr].some((x) => samePath(rp, x) || insidePath(rp, x) || insidePath(x, rp))) return json({ error: "That is the APAD folder, its playbook, or a folder that holds them. Choose a project folder." }, 403);
      let proj = projects.resolve(rp);
      if (!proj) {
        const parent = dirname(rp);
        if (parent === rp || dirname(parent) === parent) return json({ error: "A folder directly on a drive cannot be added as a project. Move the project into a folder first." }, 403);
        if (basename(rp).startsWith(".")) return json({ error: "Hidden folders (names starting with a dot) are not shown as projects. Rename the folder first." }, 403);
        if (b.addRoot !== true) return json({ error: `${rp} is not in your project folders.`, needsRoot: { folder: rp, parent } }, 409);
        const e = addRoot(parent); if (e) return json({ error: e }, 500);
        proj = projects.resolve(rp);
        if (!proj) return json({ error: "The folder was added to your project folders, but the project is still not listed." }, 500);
      }
      if (adding.has(proj.path) || pih.listRecs(STATE).some((r) => r.state === "preparing" && samePath(r.dir, proj!.path) && [...sessions.sessions.values()].some((s) => s.meta.taskId === intTask(r.id) && s.running))) return json({ error: `${proj.name} is being prepared already.` }, 409);
      mine = proj.path; adding.add(mine);
      const was = await pu.setUp(proj.path);
      if (was.why) return json({ error: was.why }, 409);
      if (was.setUp) return json({ error: `${proj.name} is already set up with the playbook. APAD keeps its rules files up to date by itself; what needs your choice stands in APAD menu → Rules.`, setUp: true }, 409);
      rec = { id, createdAt: now, source: "local", untrusted: b.untrusted === true, dir: proj.path, workDir: proj.path, name: proj.name, state: "preparing", steps: {} };
    }
    pih.saveRec(STATE, rec);
    try {
      const [s] = sessions.task(intTask(id), `Integrate ${rec.name}: plain steps`, [process.execPath, join(APAD_DIR, "server", "integrate-cli.ts"), "prepare", "--config", CONFIG_PATH, "--state", STATE, "--backups", PU_BACKUPS, "--id", id], b.cols, b.rows);
      return json({ integration: await integrationView(rec), session: s.info() }, 201);
    } catch (e) { return startError(e); }
    } finally { adding.delete(mine); }
  }
  const r = typeof b?.id === "string" ? pih.loadRec(STATE, b.id) : null;
  if (!r) return json({ error: "no such integration" }, 404);
  if (p === "/api/integrate/check") { if (r.state !== "ready") return json({ error: "The plain steps are not finished." }, 409); await recheck(r); return json({ integration: await integrationView(r) }); }
  if (p === "/api/integrate/forget") { if ([...sessions.sessions.values()].some((s) => s.meta.taskId === intTask(r.id) && s.running)) return json({ error: "It is still being prepared." }, 409); rmSync(join(pih.recDir(STATE), `${r.id}.json`), { force: true }); return json({ ok: true }); }
  if (p === "/api/integrate/helper") {
    if (r.state !== "ready") return json({ error: r.state === "failed" ? `The plain steps failed: ${r.error}` : "The plain steps are not finished yet." }, 409);
    const proj = projects.resolve(r.workDir);
    if (!proj) return json({ error: "This project is not in your project folders any more." }, 409);
    const why = await safeguardsMissing("integrate", r.untrusted); if (why) return json({ error: why }, 409);
    const done = [r.steps.clone?.ok ? "downloaded it" : "", r.steps.protect?.note ?? "", r.steps.stamp?.ok ? `ran the playbook stamp${r.steps.stamp.committed ? " and committed it" : ""}${r.steps.stamp.note ? ` (${r.steps.stamp.note})` : ""}` : ""].filter(Boolean).map((t) => t.replace(/\.$/, "")).join("; ");
    const opening = `Please apply the playbook at ${PLAYBOOK} to this project, as its patterns/adopting-a-project.md says. APAD has already: ${done || "nothing"}. Last adoption check: ${r.steps.check?.line ?? r.steps.check?.why ?? "not run"}.${r.untrusted ? " This project comes from someone else: it is untrusted." : ""}`;
    try {
      const [s, created] = sessions.integrate({ path: proj.path, name: proj.name, pb: PLAYBOOK, untrusted: r.untrusted, opening, label: "integration helper", cols: b.cols, rows: b.rows });
      return json({ session: s.info(), created, integration: await integrationView(r) }, created ? 201 : 200);
    } catch (e) { return startError(e); }
  }
  return null;
}

// ---- playbook (M6, D27-D30): pointer status, git state, learnings detection, sessions ----
const pbDir = () => playbookDir();
let pbCache: any = { scanning: true };
const instructions = new Instructions({ state: STATE, backups: join(dirname(PU_BACKUPS), "instructions"), look: () => globalPointers(cfg) });
let pbScanning: Promise<void> | null = null;
let pbUpdated: { to: string; at: number } | null = null;
// D144: APAD's own update is looked for and offered before a playbook sync opens by itself
let pbLooked = false; // the start's own scan has begun: before it, none is needed (and it is the one that fetches)
type Kept = Awaited<ReturnType<typeof checkKept>>;
/** after a press that changed what a look reads at its start: one that runs already has the older picture, so a new one follows it */
const lookAnew = () => (pbScanning ?? Promise.resolve()).then(() => scanPlaybook(false));
const updateFirst = new UpdateFirst(() => { if (pbLooked) void lookAnew(); });
let startCheck: Promise<Kept> | null = null;
let pbDue = false, pbHeld = ""; // a sync is due by itself, as the last scan saw it; the version the pages were told that it waits for
/** The playbook's state for a page: `held` names the version whose unanswered offer holds a sync that is due by itself.
 *  None after an update that did not finish: the page then shows no offer, only the note that asks for the restart. */
const pbView = () => { const held = pbDue && updateFirst.holds && !updateCore.status().interrupted ? updateFirst.holds : ""; return held ? { ...pbCache, held } : pbCache; };
const pbTell = () => { const playbook = pbView(); pbHeld = playbook.held ?? ""; broadcast({ type: "playbook", playbook }); };
/** after an answer of GitHub's or the user's: the pages hear at once that a sync is held, or no longer */
const pbHeldTell = () => { if ((pbView().held ?? "") !== pbHeld) pbTell(); };
/** D144: the version is put off until APAD's next start; what waited for the answer goes on */
const putOff = (version: string) => { updateFirst.later(version); pbHeldTell(); broadcast({ type: "update-later", version }); };
/** After *Later* on the note of an unfinished update the page offers nothing, so no version may hold the sync: neither the one found nor one found after it. */
const putOffUnfinished = () => { const v = updateFirst.holds, s = v ? updateCore.status() : null; if (s?.interrupted && s.last?.seen) putOff(v); };
/** The latest release, as GitHub or the kept answer says it: the start and an opening page (`auto`) share one answer, a press asks afresh. */
async function askRelease(auto: boolean): Promise<Kept> {
  if (auto && startCheck) return startCheck;
  const c = await checkKept(APAD_DIR, { token: githubToken(), pre: cfg.updatePrereleases }, auto ? Date.parse(SERVER_STARTED) : Infinity);
  updateFirst.heard(c); putOffUnfinished(); pbHeldTell(); return c;
}
/** tests: APAD_NO_FETCH never reaches the real GitHub, only a stand-in named by APAD_TEST_GITHUB_API */
const mayAskRelease = () => !process.env.APAD_NO_FETCH || !!testSwitch("APAD_TEST_GITHUB_API");
function scanPlaybook(fetch: boolean): Promise<void> {
  if (pbScanning) return pbScanning;
  pbScanning = (async () => {
    const pbFlow = flow("playbook-scan");
    try {
      let [state, ptrs, changed] = await Promise.all([playbookState(fetch), scanPointers(cfg), changedProjects(cfg, loadSync(STATE))]); pbFlow.step("look");
      try { syncProjects(ptrs); } catch (e) { console.error("agents:", (e as Error).message); } // D104: the role agents follow the playbook
      // D75: only behind → fast-forwarded here (at start, after each fetch, so also after an APAD update); local work → why not
      const pbBusy = [...sessions.sessions.values()].some((x) => (x.meta.mode === "sync" || x.meta.mode === "playbook") && x.running); // D108: never move files under an open playbook session
      const au = await autoUpdate(state, pbBusy).catch((e) => ({ why: `could not update automatically: ${(e as Error).message}` }));
      if (au && "updated" in au) { pbUpdated = { to: au.updated, at: Date.now() }; console.log(`playbook: updated to ${au.updated}`); state = await playbookState(false); }
      let notAuto = au && "why" in au ? au.why : null;
      // D110: a fetch GitHub refuses (no such repository, or this GitHub user may not read it) is said, not just "offline"
      if (!notAuto && state.fetchError && /not found|does not exist|authentication|could not read username|askpass|terminal prompts disabled|permission denied|\b40[134]\b/i.test(state.fetchError))
        notAuto = `The playbook cannot be brought up to date: GitHub does not let this computer read its repository${state.remote ? ` (${state.remote})` : ""}, which does not exist there or is private to another GitHub user`;
      // D124: every project's rules files checked (a lookup when nothing changed), the safe changes made by themselves
      await scanRules();
      // D124: the instruction file's playbook line (and its @…/CORE.md import) is the rules update's to fix; repoint keeps the rest
      const fixedByUpdate = (p: { path: string }, x: { file: string; line: number }) => { const e = pu.entry(p.path); if (!e || !["up-to-date", "can-update", "needs-you", "waiting", "updating"].includes(e.state) || !/^(CLAUDE|AGENTS)\.md$/.test(x.file)) return false;
        try { const l = readFileSync(join(p.path, x.file), "utf8").split("\n")[x.line - 1].replace(/^- /, ""); return l.startsWith("Playbook (defaults):") || /^@\S*CORE\.md\s*$/.test(l); } catch { return false; } };
      const stale = ptrs.flatMap((p) => p.pointers.filter((x) => x.state === "stale" && !fixedByUpdate(p, x)).map((x) => ({ project: p.name, file: x.file, line: x.line, text: x.text })));
      // D108 (b): may this computer push the playbook's own commits? (asked only when there are some; kept 10 minutes)
      let push: { right: string; why: string; open: string | null; half: string | null } | null = null;
      if (state.ahead === 0) (await import("./suggest")).forgetSent(STATE); // QA-3: nothing of ours waits any more: the sent suggestion is done
      if (state.ahead && !state.moved) { const SG = await import("./suggest"), R = await import("./release"); const r = await SG.pushRight(state.path, R.auth(githubToken()), await SG.upstreamOf(state.path)).catch(() => ({ right: "unknown", why: "" })); push = { ...r, open: SG.loadSent(STATE)?.url ?? null, half: SG.halfKnown(STATE) }; }
      const sync = await needsSync(state);
      // the user's own instructions, which a press changes at any moment: read last, with no wait before the picture is kept, else it brings back what was put away meanwhile
      const g = globalPointers(cfg);
      // QH-02: pointers naming another APAD folder's playbook — an info line + opt-in switch, never a warning
      const other = [...ptrs.flatMap((p) => p.pointers.filter((x) => x.state === "other").map((x) => ({ project: p.name, file: x.file, line: x.line, text: x.text, target: x.resolved }))),
        ...g.other.map((x) => ({ project: null, file: g.file, line: x.line, text: x.text, target: x.target }))];
      pbCache = { at: Date.now(), state, stale, push, global: g.stale.map((x) => ({ file: g.file, hash: g.hash, ...x })), globalChanged: instructions.view(), other, target: preferredPath(),
        changed: changed.map((c) => ({ name: c.name, path: c.path })), mode: cfg.playbookSync, minHours: cfg.playbookSyncMinHours,
        sync, // the page leads to the Playbook sync, which is told of all this
        updated: pbUpdated && Date.now() - pbUpdated.at < 6 * 3600e3 ? pbUpdated : null, notAuto };
      const live = [...sessions.sessions.values()].some((x) => x.meta.mode === "sync" && x.running);
      pbDue = !live && !!state.present && autoDue(cfg.playbookSync, cfg.playbookSyncMinHours, changed.length, loadSync(STATE).lastAuto, Date.now());
      pbFlow.step("tell"); pbTell(); pbFlow.end();
      if (pbDue && !updateFirst.waits) {
        pbDue = false; const s2 = loadSync(STATE); s2.lastAuto = Date.now(); saveSync(STATE, s2);
        console.log(`playbook sync: auto-opening the sync session (${changed.length} project(s) changed)`);
        await openSync();
      }
    } catch (e) { console.error("playbook scan failed:", (e as Error).message); }
    finally { pbFlow.end("failed"); pbScanning = null; }
  })();
  return pbScanning;
}
setInterval(/* flow: playbook-scan */ () => { if (applyDone(STATE).length) void scanPlaybook(false); }, 2000).unref?.();
if (cfg.playbookSync === "auto" && !SAFE && mayAskRelease() && !existsSync(join(APAD_DIR, ".git")) && installed().repo)
  updateFirst.start(() => (startCheck = askRelease(true).finally(() => { startCheck = null; })));
setTimeout(() => { pbLooked = true; void scanPlaybook(!process.env.APAD_NO_FETCH); }, 300); // quiet fetch (6 s timeout) once at start
void ensureLeakHooks(pbDir()).catch(() => null); // D60: lessons committed in the playbook pass APAD's leak guard
let lastPbFetch = Date.now(), pbAsked = 0;
// QC-02/03: state, "N new" and the auto trigger stay current: a scan every minute, every half minute while a page asks
const PB_SCAN = Number(process.env.APAD_PB_SCAN_MS) || 60_000;
setInterval(/* flow: playbook-scan */ () => { const f = !process.env.APAD_NO_FETCH && Date.now() - lastPbFetch > 15 * 60_000; if (f) lastPbFetch = Date.now(); if (f || Date.now() - pbAsked < PB_SCAN / 2 || Date.now() - (pbCache.at ?? 0) > PB_SCAN * 0.9) void scanPlaybook(f); }, PB_SCAN / 2).unref?.();

/** `finds`: the user pressed Fix it on what may be private in a suggestion. A session that is open already gets the places by its
 *  hook, with its next message or step (D145 e), once its hooks have spoken and when the places have room there; else `say` is what the user can copy into it */
async function openSync(cols?: unknown, rows?: unknown, finds = false): Promise<{ s: Session; created: boolean; told?: boolean; say?: string }> {
  const open = async (live: Session) => {
    if (!finds) return { s: live, created: false };
    const say = (await (await import("./suggest")).findsTold(pbDir(), await privateHere())).trim(), hooks = !!live.info().turn;
    // the newest places alone: older ones that still wait are true no more, also when there are none now or these have no room
    const told = addNote(STATE, live.meta.id, live.meta.path, say && hooks ? `APAD: the user pressed the button for it in the suggestion to the playbook's maintainers. This is how it stands now. ${say}` : "", "suggestion");
    return !say ? { s: live, created: false } : hooks && told ? { s: live, created: false, told } : { s: live, created: false, told: false, say };
  };
  const live = [...sessions.sessions.values()].find((x) => x.meta.mode === "sync" && x.running); if (live) return open(live);
  const changed = await changedProjects(cfg, loadSync(STATE));
  const runId = crypto.randomUUID().slice(0, 8);
  const sync = loadSync(STATE);
  sync.pending ??= {};
  // D60: the digest and the done file live in the run's own private temp folder (the session may not read PERSONAL/)
  const digest = await writeDigest(STATE, runId, changed), runDir = dirname(digest);
  sync.pending[runId] = { at: Date.now(), projects: Object.fromEntries(changed.map((c) => [c.path, c.fp])), dir: runDir };
  for (const k of Object.keys(sync.pending)) if (Date.now() - sync.pending[k].at > 7 * 86400_000) { const d = sync.pending[k].dir; if (d) removeRunDir(d); delete sync.pending[k]; } // expired: its folder goes too
  saveSync(STATE, sync);
  const pb = pbDir();
  const doneFile = join(runDir, `${runId}.done`);
  const st = await playbookState(false);
  // D108: what is local in the playbook itself, and whether this computer may push it
  const SG = await import("./suggest"), R = await import("./release");
  const right = (st.ahead || st.dirty) ? (await SG.pushRight(pb, R.auth(githubToken()), await SG.upstreamOf(pb)).catch(() => ({ right: "unknown" as const, why: "" }))).right : "unknown";
  const local = st.ahead || st.dirty ? ` The playbook itself has ${st.ahead ?? 0} local commit(s) not on GitHub and ${st.dirty} uncommitted change(s): review them as the prompt's "Local changes" says.` : "";
  const leftNote = leftWords(await playbookLeft(pb));
  const behindNote = st.behind && (st.ahead || st.dirty) ? ` GitHub has ${st.behind} newer version(s) that could not be combined with them by APAD: combine them first as the prompt says.` : "";
  const findNote = finds ? await SG.findsTold(pb, await privateHere()) : "";
  const pushNote = right === "yes" ? " This computer may push to the playbook's GitHub repository." : right === "no" ? " This computer may NOT push to the playbook's GitHub repository: commit, never push; APAD then offers the user to send the local commits as one suggestion (a pull request)." : " Whether this computer may push is not known: push once; if GitHub refuses, leave the commits and say that APAD offers to send them as a suggestion.";
  const opening = `Playbook sync run ${runId}. Digest: ${digest} . ${changed.length} project(s) changed.${findNote}${local}${leftNote}${behindNote}${pushNote} When done, create the file ${doneFile} (Write tool) with a one-line summary.`
    + (st.identity === false ? ` Git identity is MISSING in the playbook repo: do not commit and do not set one; tell the user to set a name and e-mail in the portal's APAD menu → Check APAD (Set name + e-mail).` : "");
  // permission rules: //path = absolute; on Windows Claude Code matches POSIX-form paths (C:\x → //c/x)
  const abs = permPath;
  const tools = [...cfg.roots.map((r) => `Read(${abs(r)}/**)`), `Read(${abs(pb)}/**)`, `Read(${abs(runDir)}/**)`, `Edit(${abs(pb)}/**)`,
    "Bash(git status)", "Bash(git diff)", "Bash(git diff *)", "Bash(git log *)", "Bash(git add *)", "Bash(git commit *)", ...(right === "no" ? [] : ["Bash(git push)"]), "Bash(git rebase @{u})", "Bash(git rebase --continue)", "Bash(git rebase --abort)", "Bash(git stash push *)", "Bash(git stash pop)", "Bash(git checkout -- *)", "Bash(git restore *)", "Bash(python3 bin/playbook-lint *)", "Bash(python bin/playbook-lint *)", `Edit(${abs(doneFile)})`]; // the playbook's own lint (its CONTRIBUTING.md) before each commit
  const [s, created] = sessions.special("sync", pb, "Playbook sync", [opening, "@SETTINGS", "--session-id", "@SESSION_ID",
    "--append-system-prompt-file", join(APAD_DIR, "prompts", "playbook-sync.md"), "--allowedTools", ...tools], cols, rows);
  if (created) return { s, created };
  const now = loadSync(STATE); delete now.pending?.[runId]; saveSync(STATE, now); removeRunDir(runDir); // another one was started while this was made ready: this run never was, and that one's first message may have no places
  return open(s);
}

// ---- R10: health, tasks, git identity, stop, machine integration, update ----
const runCapture = (argv: string[], timeout = limit(30000)) => run(argv, { cwd: APAD_DIR, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, timeout }); // a look takes no lock
/** D145: what is private on this computer, for the search of what is sent */
const privateHere = async () => (await import("./outgoing")).knownHere({ pb: pbDir(), folders: cfg.roots, projects: managedProjects(cfg), secrets: logSecrets() });
const IDENTITY_SCOPES: Record<string, () => string[]> = {
  playbook: () => ["-C", playbookDir()], apad: () => ["-C", APAD_DIR], global: () => ["--global"],
};

// Work that can outlast one request (a download, a push, a copy to a slow drive): answered at once with the job's id (202),
// which the page asks for until it holds the work's own answer; the hello names what is still running, so that a page
// opened meanwhile shows it too. One of a kind at a time.
interface Job { id: string; kind: "release" | "copy" | "suggest" | "combine"; done: { status: number; body: unknown } | null }
const jobs = new Map<string, Job>();
function startJob(kind: Job["kind"], work: () => Promise<Response>): Response {
  const had = jobs.get(kind); if (had && !had.done) return json({ error: "APAD is doing this already, maybe asked by another page. Wait until it is finished." }, 409);
  const j: Job = { id: crypto.randomUUID(), kind, done: null }; jobs.set(kind, j);
  void work().catch(failed).then(async (r) => { j.done = { status: r.status, body: await r.json() }; });
  return json({ job: j.id }, 202);
}
/** the job that sends a suggestion just now */
const sendingNow = () => { const j = jobs.get("suggest"); return j && !j.done ? j.id : null; };
/** D86: never a bare "internal" — what went wrong, in the user's words as far as APAD knows them */
function failed(e: unknown): Response {
  noteFault(fromError(e, "exception", { input: fromInput(e) })); // D123 G1 (an error of the request's own input is not APAD's)
  const m = redact(String((e as Error)?.message ?? e), logSecrets()).split("\n")[0].slice(0, 300);
  console.error("api error:", m); return json({ error: `APAD could not do that: ${m || "an unexpected problem"}. Try again; if it keeps happening, restart APAD (APAD menu).` }, 500);
}

async function api(req: Request, url: URL): Promise<Response> {
  const p = url.pathname;
  if (p === "/api/job" && req.method === "GET") {
    const j = [...jobs.values()].find((x) => x.id === url.searchParams.get("id"));
    return !j ? json({ error: "APAD was started again before this was finished. Look whether it was done; if not, start it again." }, 404) : j.done ? json(j.done.body, j.done.status) : json({ running: true });
  }
  if (p === "/api/projects" && req.method === "GET") return json(projects.list(url.searchParams.get("fresh") === "1"));
  if (p === "/api/git" && req.method === "GET") { // D96: the launch dialog's line (a fresh answer at most a minute old)
    const proj = projects.resolve(url.searchParams.get("path"));
    if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    if (!cfg.gitCheck) return json({ git: null, off: true });
    // R10-05: never waits for the server (it may never answer): what is known now; a fresh answer arrives as a
    // `git` event when git is done (within its own time limit)
    const known = gitc.get(proj.path), fresh = !!known && Date.now() - known.at < 60e3 && url.searchParams.get("force") !== "1";
    // a commit made since then: what is known is no longer so. Looked at again here first, which needs no server
    const moved = known?.state === "up-to-date" && !!known.tip && await backups.head(proj.path) !== known.tip;
    void (async () => { if (moved) gitPush(await gitc.check(proj.path)); if (!fresh) gitPush(await gitc.check(proj.path, { fetch: true })); })().catch(() => {});
    return json({ git: moved ? null : known, checking: moved || !fresh, moved });
  }
  if (p === "/api/git/update" && req.method === "POST") { // D96 "Get the newer version": a fast-forward of a clean folder only
    const b = await body(req);
    const proj = projects.resolve(typeof b?.path === "string" ? b.path : null);
    if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    const live = [...sessions.sessions.values()].filter((s) => s.running && s.meta.mode !== "task" && dirKey(s.meta.path) === dirKey(proj.path));
    if (live.length && b.confirm !== true) return json({ error: "confirm", confirm: `Get the newer version now?\n${live.length === 1 ? "A session is" : `${live.length} sessions are`} working in this folder. New files arrive while ${live.length === 1 ? "it works" : "they work"}; nothing of yours is overwritten.` }, 409);
    const why = await gitc.fastForward(proj.path);
    const g = gitc.get(proj.path); if (g) gitPush(g); if (!why) copyAgain(proj.path);
    return why ? json({ error: why, git: g, fix: g?.fix }, 409) : json({ ok: true, git: g });
  }
  if (p === "/api/safety" && (req.method === "GET" || req.method === "POST")) { // D138: one answer for private copies, private notes, published pages and guardrails
    if (SAFE) return json({ error: "APAD runs in safe mode: your settings have errors. Put them right first (APAD menu → Settings)." }, 409);
    if (req.method === "GET") return json(await safetyMore());
    const b = await body(req); if (b?.answer !== "seen" && loadConfig(CONFIG_PATH).errors.length) return json({ error: "Your settings have errors. Put them right first (APAD menu → Settings)." }, 409);
    const r = await safety.answer(b); safetySoon(); return json(r.body, r.status);
  }
  if (p === "/api/backup" && (req.method === "GET" || req.method === "POST")) { // D132: a project's copy; POST: stop, start again, or send although something looks like a key
    const q = req.method === "POST" ? await body(req) : null, at = req.method === "POST" ? q?.path : url.searchParams.get("path"), proj = projects.resolve(typeof at === "string" ? at : null);
    if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    if (req.method === "GET") return json({ copy: await backups.look(proj.path) });
    if (!["stop", "start", "send"].includes(q.do) || (q.do === "send" && !/^[0-9a-f]{40,64}$/.test(String(q.head)))) return json({ error: "do must be stop, start or send (with head)" }, 400);
    if (!cfg.projectBackup) return json({ error: "Private copies are off (APAD menu → Keep my work safe)." }, 409);
    const why = await backups.tell(proj.path, q.do, q.head); return why ? json({ error: why }, 409) : json({ copy: backups.view(proj.path) });
  }
  if (p === "/api/gate" && (req.method === "GET" || req.method === "POST")) { // D134: a project's guardrails and how its self-test stands; POST: the switch. Refused or failed on its way, it says beside the reason how things stand then
    const q = req.method === "POST" ? await body(req) : null, at = req.method === "POST" ? q?.path : url.searchParams.get("path"), proj = projects.resolve(typeof at === "string" ? at : null);
    if (!proj && projects.gone(at)) return q ? json({ error: "The folder of this project is gone.", gate: null, gone: true }, 410) : json({ gate: null, gone: true });
    if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    if (q && typeof q.on !== "boolean") return json({ error: "on must be true or false" }, 400); const keeps = keepsChecks(proj.path);
    if (q && keeps) return json({ error: `${proj.name} is an APAD folder or a playbook, which keeps its own checks, so APAD does not change them.`, gate: null }, 409);
    const why = q ? await gates.tell(proj.path, q.on) : null, gate = keeps ? null : await gates.told(proj.path); safetySoon(); /* the card that names the projects that need the user */ return why ? json({ error: why, gate }, 409) : json({ gate });
  }
  if (p === "/api/penpot" && req.method === "GET") { // D135: the project's mockups in Penpot
    const proj = projects.resolve(url.searchParams.get("path")); if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    return json({ mockups: penpot.view(proj.path) });
  }
  if (p === "/api/work" && req.method === "GET") { // D139: what waits, is in progress, planned and done in a project
    const proj = projects.resolve(url.searchParams.get("path")); if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    const who = workWho(proj.path), id = url.searchParams.get("task"); if (id !== null && (!id || id.length > 400)) return json({ error: "task must name one task of this project." }, 400);
    const state = lookUp(proj.path)?.kind === "private" ? { state: "agent/private/work" } : {}; // where its plan and tasks lie, when not in its own agent/: a session's first message names the file
    await work.asked(proj.path, who); if (id === null) return json({ work: await work.board(proj.path, who), from: notes.from(proj.path), ...state }); // `from`: how old what other devices sent is (D101 j)
    const task = await work.path(proj.path, id, who); return task ? json({ task, from: notes.from(proj.path), ...state }) : json({ error: lookUp(proj.path)?.kind === "absent" ? NOT_HERE : "This task is not in the project any more." }, 404);
  }
  if (p === "/api/session-text" && req.method === "GET") { // D94: the true text behind the select view's copy
    const s = sessions.sessions.get(url.searchParams.get("id") ?? "");
    if (!s) return json({ error: "no such session" }, 404);
    return json({ texts: transcriptTexts(s.transcriptFile()) });
  }
  if (p === "/api/paste-file" && req.method === "POST") { // D117: a file pasted, dropped or attached in the portal; its path goes to the session
    const s = sessions.sessions.get(url.searchParams.get("id") ?? "");
    if (!s || !s.running) return json({ error: "no such running session" }, 404);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) return json({ error: "the file is empty" }, 400);
    if (bytes.length > PASTE_MAX) return json({ error: "the file is larger than 50 MB" }, 413);
    const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    try { return json({ path: savePaste(bytes, pasteName(url.searchParams.get("name") ?? "", type)) }); } catch (e) { return json({ error: `the file could not be saved (${(e as Error).message})` }, 500); }
  }
  if (p === "/api/conversations" && req.method === "GET") {
    const proj = projects.resolve(url.searchParams.get("path"));
    if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    const r = projects.conversations(proj.path, Math.max(0, Math.min(1e6, Number(url.searchParams.get("from")) || 0)), (t) => sessions.hide(t)); // a last prompt can hold a key (D131 f)
    return json(r);
  }
  if (p === "/api/notes" && req.method === "GET") return json(await notes.get(url.searchParams.has("nav"))); // D101 (g)
  if (p === "/api/notes/memory" && req.method === "GET") return json(await notes.remembered()); // (m) what would be copied of Claude's memory
  if (p.startsWith("/api/notes/") && req.method === "POST") { const lines = () => `${notes.untold()} ${notes.memoryAsks()} ${notes.memoryOut()}`, told = lines(), r = await notes.call(p.slice(11), await body(req)); if (told !== lines()) broadcast({ type: "config", info: configInfo() }); return json(r.body, r.status); }
  if (p === "/api/artifacts" && req.method === "GET") return json({ artifacts: artifacts.list(), github: artifacts.canSend(), on: pagesOn() }); // github: copies can be sent (a GitHub sign-in) // the copies on this computer, newest first
  if (p === "/api/artifacts/view" && req.method === "POST") { // a copy's rendered view: a key for /v/ (one folder of one commit, one hour)
    const b = await body(req), folder = b?.folder;
    let commit = b?.commit;
    if (typeof commit !== "string" || !(COMMIT_RE.test(commit) || commit === LATEST)) return json({ error: `commit must be a full commit id (40 or 64 hexadecimal characters) or "${LATEST}"` }, 400);
    if (typeof folder !== "string" || !FOLDER_RE.test(folder)) return json({ error: "folder must be artifacts/<name>--<id> or docs/<name>--<id>" }, 400);
    if (commit === LATEST) commit = await artifacts.latest(folder); // the copy's newest version (a link given before it was sent)
    if (!commit || !(await artifacts.ensure(commit, folder))) return json({ error: "This copy is not on this computer, and APAD could not get it from your private GitHub repository (APAD menu → Sign-in & secrets holds the GitHub token).", github: artifacts.canSend() }, 404);
    const entry = artifacts.entry(commit, folder);
    return json({ path: `/v/${viewKeys.make(commit, folder)}/`, entry, commit, size: artifacts.read(commit, folder, entry)?.length ?? null });
  }
  if (p === "/api/usage" && req.method === "GET") return json(usage.snapshot());
  if (p === "/api/usage/refresh" && req.method === "POST") { if (!NATIVE_OFF) void native.refresh(true); return json(usage.snapshot()); }
  if (p === "/api/sessions" && req.method === "GET") return json({ sessions: sessions.list() });
  if ((p === "/api/sessions" || p === "/api/sessions/preview") && req.method === "POST") {
    const b = await body(req);
    if (!b) return json({ error: "invalid JSON" }, 400);
    if (typeof b.path !== "string" || !b.path) return json({ error: "path (string) is required" }, 400);
    for (const k of ["label", "resumeId", "mode", "say", "task"]) if (b[k] != null && typeof b[k] !== "string") return json({ error: `${k} must be a string` }, 400);
    const say = sayText(b.say ?? ""); if (say.startsWith("-") || say.length > SAY_MAX) return json({ error: `say must be a message of at most ${SAY_MAX} characters` }, 400);
    if ((b.task ?? "").length > 400) return json({ error: "task must name one task of this project." }, 400);
    if (b.task?.startsWith(OWN_TASK)) return json({ error: "A session that solves a problem starts with Fix it." }, 400); // POST /api/fix: told by the server, never by the page
    const proj = projects.resolve(b.path);
    if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    const path = proj.path;
    const mode = (b.mode ?? "new") as Mode;
    if (!MODES.has(mode)) return json({ error: "mode must be new|continue|resume|pick" }, 400);
    const px = parseExtra(b.args);
    if ("error" in px) return json({ error: px.error }, 400);
    const extra = px.args;
    try {
      const opts = { path, name: proj.name, cols: b.cols, rows: b.rows, mode, resumeId: b.resumeId ?? null, extra, label: cleanLabel(b.label), say, workTask: b.task || undefined };
      if (p.endsWith("/preview")) {
        // the fresh session id is minted at launch: shown as a placeholder; --settings JSON abbreviated in `line`
        const argv = sessions.preview(opts).map((x, i, all) => (all[i - 1] === "--session-id" ? "<new-session-id>" : x));
        // `short` (the dialog shows it; the full line is its tooltip): APAD's own rule list folded into one word
        const short: string[] = [];
        for (let i = 0; i < argv.length; i++) {
          if (argv[i - 1] === "--settings") { short.push("'<APAD status-line settings>'"); continue; }
          if (argv[i] === "--disallowedTools") { let n = 0; while (i + 1 < argv.length && /^[A-Za-z]+\(.*\)$/.test(argv[i + 1])) { i++; n++; } short.push("--disallowedTools", `'<${n} rules that keep sessions out of APAD's private files>'`); continue; }
          short.push(shellQuote(argv[i]));
        }
        return json({ argv, line: argv.map((x, i) => (argv[i - 1] === "--settings" ? "'<APAD status-line settings>'" : shellQuote(x))).join(" "), short: short.join(" ") });
      }
      await freshRules({ name: proj.name, path });
      // D139 (e): two pages that answer the same task at once get one session (nothing is awaited between this look and the start)
      const there = mode === "new" && opts.workTask ? [...sessions.sessions.values()].find((x) => x.running && x.meta.workTask === opts.workTask && samePath(x.meta.path, path)) : null; if (there) return json({ session: there.info(), created: false });
      const s = sessions.create(opts);
      return json({ session: s.info() }, 201);
    } catch (e) {
      const msg = (e as Error).message;
      if (/resumeId/.test(msg)) return json({ error: msg }, 400);
      return startError(e);
    }
  }
  if (p === "/api/fix" && req.method === "POST") { try { const r = await fixes.press(await body(req)); return json(r.body, r.status); } catch (e) { return startError(e); } }
  const rr = p.match(/^\/api\/sessions\/([0-9a-f-]{36})\/retry-reduced$/);
  if (rr && req.method === "POST") {
    const b = (await body(req)) ?? {};
    try { return json({ session: sessions.retryReduced(rr[1], b.cols, b.rows).info() }, 201); } catch (e) { return json({ error: (e as Error).message }, (e as any).status ?? 500); }
  }
  if (p === "/api/claude" && req.method === "GET") { if (url.searchParams.get("fresh") === "1" || !claudeProbe) await reprobe(); return json(claudeSummary()); }
  if (p === "/api/claude/use" && req.method === "POST") { // "use this one": a Claude Code found in a usual place
    const b = await body(req);
    if (!claudeProbe || typeof b?.path !== "string" || !claudeProbe.candidates.includes(b.path)) return json({ error: "that is not one of the Claude Code programs APAD found" }, 400);
    setConfigValues(CONFIG_PATH, "command", [b.path.includes(" ") ? `"${b.path}"` : b.path], "Claude");
    configState.mtime = -1;
    setTimeout(() => void reprobe(), 2500);
    return json({ ok: true });
  }
  if (p === "/api/claude/skip-onboarding" && req.method === "POST") {
    // explicit, user-clicked, backed up: with a portable token / API key, Claude Code's first-run screens
    // (theme + login choice) would block every session on a fresh login folder
    if (!claudeProbe?.onboardingPending || !["token", "api_key"].includes(claudeProbe.signIn.state)) return json({ error: "nothing to skip" }, 409);
    const f = claudeProbe.claudeJson;
    // QG-07: only this one key; an unreadable file is never replaced; the backup is named; Undo restores it
    let j: any = {}, backup: string | null = null;
    if (existsSync(f)) {
      const t = readFileSync(f);
      try { j = parseClaude(t); } catch { const w = claudeWrong(); return json({ error: w ? troubleText(w) : "Claude Code's own file changed just now. Try again.", ...(w ? { ...troubleFix(true) } : {}) }, 409); }
      backup = `${f}.apad-backup-${Date.now()}`; writeFileSync(backup, t, { mode: 0o600 });
    }
    j.hasCompletedOnboarding = true;
    try { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(j, null, 2), { mode: 0o600 }); } catch (e) { return json({ error: "could not write Claude Code's settings file (permission?)" }, 500); }
    lastOnboardingBackup = { file: f, backup };
    await reprobe();
    return json({ ok: true, file: f, backup });
  }
  if (p === "/api/claude/skip-onboarding/undo" && req.method === "POST") {
    const u = lastOnboardingBackup; if (!u) return json({ error: "nothing to undo" }, 409);
    try { if (u.backup) writeFileSync(u.file, readFileSync(u.backup), { mode: 0o600 }); else rmSync(u.file, { force: true }); } catch { return json({ error: "could not restore the backup (permission?)" }, 500); }
    lastOnboardingBackup = null; await reprobe();
    return json({ ok: true, restored: u.backup ?? "(the file did not exist before — removed)" });
  }
  if (p === "/api/claude/config-dir" && req.method === "POST") {
    if (!cfg.configDir) return json({ error: "no Claude login folder is set" }, 409);
    try { mkdirSync(cfg.configDir, { recursive: true, mode: 0o700 }); } catch { return json({ error: "the folder could not be created there (permission?)" }, 500); }
    await reprobe();
    return json({ ok: true });
  }
  const m = p.match(/^\/api\/sessions\/([0-9a-f-]{36})(\/resume|\/kill|\/end)?$/);
  if (m && m[2] === "/end" && req.method === "POST") { const r = await sessions.end(m[1]); return r ? json({ ok: true, ...r }) : json({ error: "no such session" }, 404); }
  if (m && m[2] === "/kill" && req.method === "POST") return (await sessions.kill(m[1])) ? json({ ok: true }) : json({ error: "no such session" }, 404);
  if (m && !m[2] && req.method === "DELETE") return (await sessions.remove(m[1])) ? json({ ok: true }) : json({ error: "no such session" }, 404);
  if (m && !m[2] && req.method === "PATCH") {
    const b = await body(req);
    if (!b || typeof b.label !== "string") return json({ error: "body must be {label: string}" }, 400);
    return sessions.setLabel(m[1], b.label) ? json({ session: sessions.sessions.get(m[1])!.info() }) : json({ error: "no such session" }, 404);
  }
  const sn = p.match(/^\/api\/sessions\/([0-9a-f-]{36})\/seen$/);
  if (sn && req.method === "POST") { // D131
    const b = await body(req); if (typeof b?.at !== "number") return json({ error: "body must be {at: number}" }, 400);
    try { return sessions.seen(sn[1], b.at) ? json({ ok: true }) : json({ error: "no such session" }, 404); } catch (e) { return json({ error: (e as Error).message }, (e as any).status ?? 500); }
  }
  if (m && m[2] === "/resume" && req.method === "POST") {
    const b = (await body(req)) ?? {};
    try { return json({ session: (await sessions.resume(m[1], b.cols, b.rows)).info() }, 201); }
    catch (e) { return json({ error: (e as Error).message }, (e as any).status ?? 500); }
  }
  if (p === "/api/info" && req.method === "GET") { releases ??= news.releasesPage(); return json({ name: "APAD", os: WIN ? "windows" : "linux", command: cfg.command[0], billing: billing(), signIn: cfg.apiKey ? "api_key" : cfg.oauthToken ? "portable_token" : "machine", ...configInfo() }); }
  if (p === "/api/helper" && req.method === "POST") {
    const b = (await body(req)) ?? {};
    const why = await safeguardsMissing("helper"); if (why) return json({ error: why, fallback: "settings-form" }, 409);
    try { const [s, created] = sessions.helper(b.cols, b.rows); return json({ session: s.info(), created }, created ? 201 : 200); }
    catch (e) { return startError(e); }
  }
  if (p === "/api/remote-control/seen" && req.method === "POST") { // D95: the notice's OK
    try { checkWrite(STATE, "notice record"); writeFileSync(RC_SEEN, new Date().toISOString() + "\n", { mode: 0o600 }); } catch {}
    broadcast({ type: "config", info: configInfo() });
    return json({ ok: true });
  }
  if (p === "/api/migration/seen" && req.method === "POST") { // the notice's OK
    try { const r = JSON.parse(readFileSync(REPORT_FILE, "utf8")); if (!r.seen) { r.seen = true; checkWrite(REPORT_FILE, "migration report"); writeFileSync(REPORT_FILE, JSON.stringify(r, null, 1) + "\n", { mode: 0o600 }); } } catch {}
    broadcast({ type: "config", info: configInfo() });
    return json({ ok: true });
  }
  if (p === "/api/setup/skip" && req.method === "POST") {
    writeFileSync(SKIP_FILE, new Date().toISOString() + "\n", { mode: 0o600 });
    for (const s of sessions.sessions.values()) if (s.meta.mode === "helper" && s.running) await sessions.kill(s.id);
    broadcast({ type: "config", info: configInfo() });
    return json({ ok: true });
  }
  if (p === "/api/restart" && req.method === "POST") {
    // QC-01: validate what the new server will load (same path as check-config + start) and that it can bind,
    // BEFORE anything is killed
    const next = loadConfig(CONFIG_PATH);
    if (opt("--port") !== undefined && /^\d+$/.test(opt("--port")!)) next.port = Number(opt("--port"));
    if (opt("--bind") && isIP(bindOpt()!)) next.bind = bindOpt()!;
    next.errors.push(...overrideErrors);
    if (next.errors.length) return json({ error: `Restart refused — the config has errors, the portal keeps running: ${next.errors.join("; ")}` }, 409);
    if ((next.bind !== cfg.bind || next.port !== BOUND_PORT) && next.port !== 0) {
      try { const l = Bun.listen({ hostname: next.bind, port: next.port, socket: { data() {} } }); l.stop(true); }
      catch (e) { return json({ error: `Restart refused — cannot listen on ${next.bind}:${next.port} (${(e as any).code ?? (e as Error).message}); the portal keeps running` }, 409); }
    }
    const host = next.bind === "0.0.0.0" || next.bind === "::" ? "127.0.0.1" : next.bind;
    // the page that asked and every other one say the same: whose server goes, where the new one answers (moved: another address)
    restartNote = { pid: process.pid, url: `http://${host.includes(":") ? `[${host}]` : host}:${next.port || BOUND_PORT}/`, moved: next.bind !== cfg.bind || (next.port !== BOUND_PORT && next.port !== 0), tokenChanged: (next.accessToken || "") !== (SAFE ? "" : running.accessToken || "") };
    setTimeout(() => shutdown("restart", true), 50);
    return json({ ok: true, ...restartNote });
  }
  if (p === "/api/projects" && req.method === "POST") return newProject(await body(req));
  if (p === "/api/projects/open" && req.method === "POST") { // D88: a listed project's folder in the file manager (never any other path)
    const b = await body(req), proj = typeof b?.path === "string" && b.path ? projects.resolve(resolve(b.path)) : null;
    if (!proj) return json({ error: "That is not one of the listed projects." }, 404);
    return (await openUrl(proj.path)) ? json({ ok: true, path: proj.path }) : json({ error: `The folder could not be opened here. It is at ${proj.path}` }, 500);
  }
  if (p === "/api/projects/away" && req.method === "POST") { // D146: nobody answers this project's questions, or somebody does again
    const b = await body(req); if (typeof b?.path !== "string" || typeof b.on !== "boolean") return json({ error: "Say which project, and whether you are away." }, 400);
    // a session's own folder too: its message may have switched it on where no project is listed
    const path = projects.resolve(b.path)?.path ?? [...sessions.sessions.values()].find((s) => samePath(s.meta.path, b.path))?.meta.path;
    if (!path) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    try { if (b.on) setAway(path, null); else endAway(path); } catch (e) { return json({ error: `That could not be saved (${(e as any)?.code ?? "no reason given"}). Try again.` }, 500); }
    if (lookAway()) tellAway(); return json({ ok: true, path, away: awayNow.get(path) ?? null });
  }
  if (p === "/api/projects/guard" && req.method === "POST") { // D146: the checks of risky steps of a project, switched on by the person
    const b = await body(req); if (typeof b?.path !== "string") return json({ error: "Say which project." }, 400);
    const proj = projects.resolve(b.path); if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    if (holdsOwnPointers(proj.path)) return json({ error: pu.guard(proj, true).why ?? "APAD leaves the rules of this folder alone.", guard: pu.guard(proj, true) }, 409);
    const r = await pu.switchOn({ name: proj.name, path: proj.path }); return "error" in r ? json({ error: r.error, guard: r.guard }, r.status) : json({ ok: true, path: proj.path, guard: r.guard });
  }
  if (p === "/api/personal" && req.method === "GET") return json(personalStatement()); // D60: counts and yes/no, never values
  /** QJ-13c: a folder the user typed must be a full path (or start at the home folder); a relative one is asked again */
  const fullPath = (t: string) => t === "~" || /^~[\\/]/.test(t) || isAbsolute(t);
  if (p === "/api/daily" && req.method === "POST") { // D60: Create my daily APAD (development folder only)
    if (!DEV) return json({ error: "Only the development folder makes a daily APAD." }, 409);
    const b = (await body(req)) ?? {};
    const t0 = typeof b.target === "string" && b.target.trim() ? b.target.trim() : join(require("node:os").homedir(), "APAD");
    if (!fullPath(t0)) return json({ error: "Choose a full folder path for the daily APAD (one that starts at the drive or your home folder).", target: t0 }, 400); // QJ-13c
    const target = resolvePath(t0, APAD_DIR);
    const { checkTarget, copyApart } = await import("./copy");
    const c = checkTarget(target);
    if (c.error) return json({ error: c.error, target }, 400);
    if (cfg.roots.some((r) => samePath(r, target) || target.startsWith(r + sep))) return json({ error: "The daily APAD cannot be inside a project folder. Choose a folder outside them.", target }, 400);
    if ((await import("./os")).syncedFolder(target)) return json({ error: "The daily APAD cannot be in a folder that is synchronised to a cloud service: its PERSONAL folder would be uploaded.", target }, 400);
    const why = await greenProblem(); if (why) return json({ error: why, target, runTests: why === NOT_GREEN }, 409);
    if (b.check === true) return json({ ok: true, target, warnings: c.warnings });
    const r = await copyApart(target);
    if (!r.ok) return json({ error: r.error, target }, 400);
    // the playbook stays inside each APAD folder: the daily one gets its own clone (its lessons commit and push from there)
    const pbT = join(target, "agentic-pipeline-playbook");
    if (existsSync(join(PLAYBOOK, ".git")) && Bun.which("git")) {
      const cl = await runCapture(["git", "clone", "-q", "--no-hardlinks", PLAYBOOK, pbT], limit(120000));
      const url = (await runCapture(["git", "-C", PLAYBOOK, "remote", "get-url", "origin"], limit(10000))).out.trim();
      if (cl.code === 0 && url) await runCapture(["git", "-C", pbT, "remote", "set-url", "origin", url], limit(10000));
    } else if (existsSync(PLAYBOOK)) require("node:fs").cpSync(PLAYBOOK, pbT, { recursive: true, filter: (f: string) => basename(f) !== ".git" });
    const e = ensurePersonal(target); if (e) return json({ error: e, target }, 500);
    const up = join(target, "PERSONAL", "update"); mkdirSync(up, { recursive: true, mode: 0o700 });
    const ist = integration.status(STATE), wanted = { autostart: !!ist.autostart, menu: !!ist.menu };
    writeFileSync(join(up, "handover.json"), JSON.stringify({ from: APAD_DIR, wanted, pid: process.pid, done: [] }, null, 1) + "\n", { mode: 0o600 });
    writeFileSync(join(up, "handover.ts"), readFileSync(join(APAD_DIR, "tools", "handover.ts")), { mode: 0o600 });
    for (const f of ["autostart", "menu"] as const) if (wanted[f]) integration.setFeature(STATE, f, false);
    spawnDetached([process.execPath, join(up, "handover.ts"), target], join(up, "handover.log"), process.env, target);
    setTimeout(() => shutdown("handover to the daily APAD"), 300); // as Stop does: sessions end resumable, then the files move
    return json({ ok: true, target }, 201);
  }
  if (p === "/api/browse" && req.method === "GET") { // D82: the page's folder chooser — sub-folders of one folder (names only, never files), for the signed-in owner
    const fs = require("node:fs"), os = require("node:os"), nodePath = require("node:path");
    const standIn = testSwitch("APAD_TEST_COPY_PLACES"); // tests and the tour: this folder is "the computer" (never this computer's own folders in a shot)
    const top = standIn ? nodePath.resolve(standIn) : "";
    const home = top || os.homedir();
    let at = String(url.searchParams.get("path") ?? "").trim();
    if (at === "~" || !at) at = at === "" && url.searchParams.has("drives") ? "" : home;
    const drives = (): { name: string; path: string }[] => { const out: { name: string; path: string }[] = []; if (WIN && !top) for (const l of "CDEFGHIJKLMNOPQRSTUVWXYZ") { try { if (fs.existsSync(`${l}:\\`)) out.push({ name: `Drive ${l}:`, path: `${l}:\\` }); } catch {} } return out; };
    if (!at) return json({ path: "", name: "This computer", parent: null, home, dirs: drives(), drives: true });
    if (!isAbsolute(at)) return json({ error: "Choose a folder from the list." }, 400);
    at = nodePath.resolve(at);
    if (top && at !== top && !at.startsWith(top + nodePath.sep)) at = top;
    let names: string[];
    try { names = fs.readdirSync(at, { withFileTypes: true }).filter((d: any) => !d.name.startsWith(".") && !d.name.startsWith("$") && (d.isDirectory() || (d.isSymbolicLink() && (() => { try { return fs.statSync(join(at, d.name)).isDirectory(); } catch { return false; } })()))).map((d: any) => d.name); }
    catch { return json({ error: "This folder cannot be opened." }, 400); }
    names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    const up = nodePath.dirname(at), isTop = up === at || at === top;
    return json({ path: at, name: nodePath.basename(at) || at, parent: isTop ? (WIN && !top ? "" : null) : up, home, dirs: names.slice(0, 400).map((n) => ({ name: n, path: join(at, n) })), more: Math.max(0, names.length - 400), sep: nodePath.sep });
  }
  if (p === "/api/copy/places" && req.method === "GET") { // D76: removable drives as one-click targets for a copy (labels for the page; the path fills the field)
    const fs = require("node:fs"), out: { label: string; path: string }[] = [];
    // test switch APAD_TEST_COPY_PLACES=<folder>: its sub-folders stand in for the drives (tests and the tour never show this computer's own)
    const standIn = testSwitch("APAD_TEST_COPY_PLACES");
    if (standIn) { try { for (const n of fs.readdirSync(standIn)) out.push({ label: n, path: join(standIn, n, "APAD") }); } catch {} }
    else if (WIN) { for (const l of "DEFGHIJKLMNOPQRSTUVWXYZ") { try { if (fs.existsSync(`${l}:\\`)) out.push({ label: `Drive ${l}:`, path: `${l}:\\APAD` }); } catch {} } }
    else { const u = require("node:os").userInfo().username; for (const d of [`/run/media/${u}`, `/media/${u}`, "/media"]) { try { for (const n of fs.readdirSync(d)) { const m = join(d, n); if (n !== u && fs.statSync(m).isDirectory() && !out.some((o) => o.path.startsWith(m))) out.push({ label: n, path: join(m, "APAD") }); } } catch {} } }
    return json({ places: out.slice(0, 6) });
  }
  if (p === "/api/copy" && req.method === "POST") { // D77 "Share APAD without my data": program only + both runtimes, leak-checked (never PERSONAL)
    const b = (await body(req)) ?? {};
    if (typeof b.target !== "string") return json({ error: "target (string) is required" }, 400);
    if (!fullPath(b.target.trim())) return json({ error: "Choose a full folder path for the copy.", warnings: [], target: b.target }, 400); // QJ-13c: never resolved inside the APAD folder
    const target = resolvePath(b.target.trim(), APAD_DIR);
    const { checkTarget, copyApart } = await import("./copy");
    const c = checkTarget(target);
    if (b.check === true || c.error) return json({ ...c, target }, c.error ? 400 : 200); // a refused folder fills in nothing
    const R = await import("./runtimes");
    if (!R.ready()) await R.keep(); // normally done in the background already; offline the copy fills in itself later
    return startJob("copy", async () => { const r = await copyApart(target); if (r.ok) lastCopy = target; return json(r, r.ok ? 201 : 400); });
  }
  if (p === "/api/copy/open" && req.method === "POST") { // D77: the folder of the copy just made (never a path from the client)
    if (!lastCopy || !existsSync(lastCopy)) return json({ error: "No copy was made since APAD started." }, 404);
    return (await openUrl(lastCopy)) ? json({ ok: true }) : json({ error: "The folder could not be opened here. Open it in your file manager." }, 500);
  }
  if (p === "/api/secrets" && req.method === "GET") {
    // write-only: only set / not set and the last 4 characters
    const c = loadConfig(CONFIG_PATH), kv = existsSync(CONFIG_PATH) ? parseConfigText(readFileSync(CONFIG_PATH, "utf8")) : new Map();
    const val = (k: string) => (k === "oauth_token" ? c.oauthToken : k === "api_key" ? c.apiKey : k === "access_token" ? c.accessToken : k === "penpot_token" ? c.penpotToken : (kv.get("github.token")?.find((e: any) => e.v)?.v ?? ""));
    return json(Object.fromEntries(Object.keys(SECRET_KEYS).map((k) => { const v = val(k); return [k, { set: !!v, last4: tail4(v) || null }]; }).concat([["github_from", (ghSign()?.from ?? null) as any], ["github_waits", account.waits() as any], ["penpot_refused", penpot.refused() as any]])));
  }
  if (p === "/api/secrets" && req.method === "POST") {
    if (DEV) return json({ error: DEV_REFUSAL, daily: true }, 409); // D60
    const b = await body(req);
    const spec = typeof b?.key === "string" && Object.hasOwn(SECRET_KEYS, b.key) ? SECRET_KEYS[b.key] : undefined;
    if (!spec) return json({ error: "key must be oauth_token, api_key, github_token, penpot_token or access_token" }, 400);
    const v = b.value === null || b.value === "" ? null : typeof b.value === "string" ? b.value.trim() : undefined;
    // QG-17: say exactly what is wrong with the value
    if (v === undefined) return json({ error: "no value was sent" }, 400);
    if (v && v.length > 4096) return json({ error: "the value is too long (more than 4096 characters) — paste only the token" }, 400);
    if (v && /[\r\n]/.test(v)) return json({ error: "the value spans several lines — paste the token as one line" }, 400);
    if (v && /\s/.test(v)) return json({ error: "the value contains spaces — paste the token exactly as printed, without spaces" }, 400);
    if (v && /[\x00-\x1f]/.test(v)) return json({ error: "the value contains control characters — copy the token again" }, 400);
    if (v && b.key === "oauth_token" && !/^sk-ant-oat/.test(v)) return json({ error: "this does not look like a portable sign-in token (they start with sk-ant-oat…)" }, 400);
    if (v && b.key === "api_key" && !/^sk-ant-/.test(v)) return json({ error: "this does not look like an Anthropic API key (they start with sk-ant-…)" }, 400);
    if (b.key === "access_token" && v && v.length < 16) return json({ error: "The password for this page needs at least 16 characters." }, 400);
    const cur = loadConfig(CONFIG_PATH);
    if (v && b.key === "oauth_token" && cur.apiKey) return json({ error: "An API key is set — Claude Code would use it instead and bill per token. Remove the API key first." }, 409);
    if (v && b.key === "api_key" && cur.oauthToken) return json({ error: "A portable sign-in token is set. Remove it first if you really want pay-per-token billing with an API key." }, 409);
    setConfigValues(CONFIG_PATH, spec.key, v ? [v] : null, spec.section);
    configState.mtime = -1; // pick the change up on the next poll (restart notice for access_token)
    if (b.key === "github_token") void account.ready(needsName()).then(signInCounts);
    return json({ ok: true, key: b.key, set: !!v, restartNeeded: b.key === "access_token" });
  }
  if (p === "/api/github/sign-in" && req.method === "POST") { // D137 (g): the plain sign-in in the saved token's place, or the note was read
    const b = await body(req);
    if (b?.do === "seen") { account.answered(b); return json({ ok: true, info: configInfo() }); } // with what there is to ask now
    if (b?.do !== "use") return json({ error: "do must be use or seen" }, 400);
    if (DEV) return json({ error: DEV_REFUSAL, daily: true }, 409);
    const HUB = ["backup", "notes", "pages"] as const, GOES = { backup: "private copies of projects that have none yet", notes: "private notes", pages: "all published pages kept on this computer" };
    if (b.parts !== undefined && (!Array.isArray(b.parts) || !b.parts.every((x: any) => HUB.includes(x)))) return json({ error: `parts must name some of ${HUB.join(", ")}` }, 400);
    let on: Part[] = []; // what the question names, and so what a yes to it is for
    const goes = () => { on = HUB.filter((x) => safety.sending().includes(x)); const l = on.map((x) => GOES[x as (typeof HUB)[number]]), t = l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`; return t && t[0].toUpperCase() + t.slice(1); };
    // the user read whose account it is and what goes there from now on: that is the yes to it, for the parts that text named and no other
    const w = await account.use(typeof b.account === "string" ? b.account : "", { goes, taken: (login) => safety.chosen(login, b.parts ?? []) });
    if (w.none) return json({ error: "Sign in to GitHub first.", none: true }, 409);
    if (w.error) return json({ error: w.error }, 502);
    if (w.ask) return json({ error: w.ask, confirm: w.ask, account: w.now, parts: on }, 409); // the yes names the account and the parts it is for
    if (savedGithub()) { setConfigValues(CONFIG_PATH, "token", null, "GitHub"); configState.mtime = -1; }
    broadcast({ type: "config", info: configInfo() }); signInCounts();
    return json({ ok: true });
  }
  if (p === "/api/faults" && req.method === "GET") return json({ faults: faults.rows(), dropped: faults.bad, pausedUntil: faults.pausedUntil() || null }); // D123: the local journal (nothing is sent)
  if (p === "/api/faults" && req.method === "POST") { // D123 S10 (G8): an error of the page itself
    const b = await body(req);
    if (!b || typeof b.message !== "string" || b.message.length > 2000) return json({ error: "body: {message (text, at most 2000 characters), stack?, name?} is required" }, 400);
    if (b.stack !== undefined && (typeof b.stack !== "string" || b.stack.length > 16000)) return json({ error: "stack must be text of at most 16000 characters" }, 400);
    if (b.name !== undefined && (typeof b.name !== "string" || b.name.length > 100)) return json({ error: "name must be text of at most 100 characters" }, 400);
    const now = Date.now(); while (clientFaults.length && now - clientFaults[0] > 60_000) clientFaults.shift();
    if (clientFaults.length >= 10) return json({ error: "too many page errors this minute; this one was not kept" }, 429);
    clientFaults.push(now);
    const rec = fromClient(b, portalOrigin);
    if (!rec) return json({ ok: true, kept: false }); // no frame of the portal's own (an extension, another page)
    noteFault(rec); return json({ ok: true, kept: true }, 202);
  }
  // D123 problem reports (server/reports.ts): the page's Problem reports
  if (p === "/api/reports" || p.startsWith("/api/reports/")) return reportsApi(req, url, { reporter, requests, body, json, peer: () => { const a = server.requestIP(req);
    return peerOf({ address: a?.address ?? "", port: a?.port ?? 0, to: server.port ?? 0, mark: `APAD_USAGE_DIR=${sessions.usageDir}`, roots: [...sessions.sessions.values()].flatMap((s) => (s.running && s.proc?.pid ? [s.proc.pid] : [])) }); } });
  if (p === "/api/health" && req.method === "GET") {
    if (TEST_FAULT === "api") testFaultThrow();
    const r = await runCapture([process.execPath, join(APAD_DIR, "server", "doctor.ts"), "doctor", "--json", "--config", CONFIG_PATH, "--state", STATE], Number(testSwitch("APAD_TEST_HEALTH_LIMIT_MS")) || limit(20000));
    try { return json(JSON.parse(r.out.trim().split("\n").pop()!)); } catch {
      console.error(`health check: ${r.killed ? "ended after 20 s" : `exit ${r.code}`}; ${(r.err.trim() || r.out.trim()).split("\n").slice(-3).join(" | ").slice(0, 600) || "no output"}`);
      noteFault(r.killed ? plainFault("exception", "the health check did not finish within its time limit", "TimeoutError") : fromOutput(r.err, "exception") ?? plainFault("exception", "the health check could not run")); // D123 G9
      return json({ error: r.killed ? "The health check did not finish within 20 seconds (a program it checks does not answer)." : "The health check could not run." }, 500);
    }
  }
  if (p === "/api/tasks" && req.method === "GET") return json({ tasks: taskList(cfg) });
  const tm = p.match(/^\/api\/tasks\/([a-z0-9-]+)$/);
  if (tm && req.method === "POST") {
    const t = TASKS.find((x) => x.id === tm[1]);
    if (!t) return json({ error: "no such task" }, 404);
    const b = (await body(req)) ?? {};
    try { const [s, created] = sessions.task(t.id, t.title, t.argv(cfg), b.cols, b.rows); return json({ session: s.info(), created }, created ? 201 : 200); }
    catch (e) { return startError(e); }
  }
  if (p === "/api/git-identity" && req.method === "POST") {
    const b = await body(req);
    if (b?.scope === "apad" && !existsSync(join(APAD_DIR, ".git"))) return json({ error: "This APAD folder is a plain copy (not a git repository), so it makes no commits of its own — no name/e-mail needed here." }, 400);
    if (b?.scope === "playbook" && !existsSync(join(playbookDir(), ".git"))) return json({ error: "The playbook folder is a plain copy (not a git repository), so it cannot commit lessons — no name/e-mail needed until it is a repository." }, 400);
    const scope = typeof b?.scope === "string" && Object.hasOwn(IDENTITY_SCOPES, b.scope) ? IDENTITY_SCOPES[b.scope] : undefined;
    const name = typeof b?.name === "string" ? b.name.trim() : "", email = typeof b?.email === "string" ? b.email.trim() : "";
    if (!scope) return json({ error: "scope must be playbook, apad or global" }, 400);
    if (!name || name.length > 100 || /[\x00-\x1f]/.test(name)) return json({ error: "name: 1-100 characters, one line" }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json({ error: "e-mail address does not look valid" }, 400);
    if (name.startsWith("-") || email.startsWith("-")) return json({ error: "the name and the e-mail address cannot start with -" }, 400); // git would read it as an option
    for (const [k, v] of [["user.name", name], ["user.email", email]]) {
      const r = await runCapture(["git", ...scope(), "config", k, v]);
      if (r.code !== 0) return json({ error: `could not save the git ${k}: ${r.err.split("\n")[0]}` }, 500);
    }
    void lookAnew();
    return json({ ok: true, scope: b.scope });
  }
  if (p === "/api/stop" && req.method === "POST") { setTimeout(() => shutdown("stop from the portal"), 50); return json({ ok: true }); }
  if (p === "/api/integration" && req.method === "GET") return json(integration.status(STATE));
  if (p === "/api/integration" && req.method === "POST") {
    const b = await body(req);
    try {
      if (b?.repair === true) return json(integration.repair(STATE));
      if ((b?.feature !== "autostart" && b?.feature !== "menu") || typeof b?.on !== "boolean") return json({ error: "body: {feature: autostart|menu, on: boolean} or {repair: true}" }, 400);
      return json(integration.setFeature(STATE, b.feature, b.on));
    } catch (e) { return json({ error: (e as Error).message }, 500); }
  }
  if (p === "/api/update" && req.method === "GET") {
    if (url.searchParams.get("auto") === "1" && existsSync(join(APAD_DIR, ".git"))) return json({ checkout: true, skipped: true }); // a checkout is checked on demand only
    if (!existsSync(join(APAD_DIR, ".git"))) { // D68: an install asks GitHub for its latest release (the portal opening: afresh after each start, then kept an hour, D118; tests: only a stand-in)
      const R = await import("./release");
      if (!mayAskRelease()) return json({ checkout: false, skipped: true, ok: false, core: updateStatus(), text: "Checking for updates is switched off (test run)." });
      if (!R.installed().repo) return json({ checkout: false, ok: false, core: updateStatus(), release: { state: "error" }, text: R.NO_REPO }); // QK-09: the same plain way as the download
      const c = await askRelease(url.searchParams.get("auto") === "1"); // a press always asks afresh; its answer is the kept one from then on
      // D123 h: the newest release's machine lines (fixed and suppressed report signatures) reach the reports, no request of their own
      const fixesReported = c.state !== "error" && reporter.learnRelease(c) && c.state === "available";
      return json({ checkout: false, ok: c.state !== "error", at: c.at ?? Date.now(), lastAt: c.lastAt, offline: c.text === R.OFFLINE, core: updateStatus(), release: { state: c.state, version: c.version, notes: c.notes, news: c.md ? news.shownOf(c.md) : null, date: c.published ?? "", size: c.size ?? 0, tag: c.tag, pre: c.pre, ...(c.state === "available" && updateFirst.isOff(c.version) ? { later: true } : {}), ...(fixesReported ? { fixesReported: true } : {}) }, text: fixesReported ? `${c.text} It fixes a problem APAD reported.` : c.text });
    }
    const r = await runCapture([process.execPath, join(APAD_DIR, "tools", "update.ts"), "--check"], limit(30000));
    const states = [...r.out.matchAll(/^STATE: (\S+)/gm)].map((m) => m[1]);
    // ok: the source of updates was asked and answered
    return json({ checkout: true, ok: ["up-to-date", "incoming", "local-changes", "diverged"].some((s) => states.includes(s)), incoming: states.includes("incoming") || states.includes("local-changes"), localChanges: states.includes("local-changes"), diverged: states.includes("diverged"),
      text: r.out.split("\n").filter((l) => !l.startsWith("STATE:")).join("\n").trim() });
  }
  // R14 Claude HUD: state + changes (shown before anything happens); install / adjust (same plan only) / undo / leave it
  if (p === "/api/hud" && req.method === "GET") { const h = hudRefresh(); return json(h ? { ...h, running: hudTaskRunning() } : { state: "wait" }); }
  if (p.startsWith("/api/hud/") && req.method === "POST") {
    const what = p.slice(9), b = (await body(req)) ?? {}, h = hudRefresh();
    if (!h) return json({ error: "Claude Code has not been checked yet." }, 409);
    const startTask = (action: string, title: string, ...extra: string[]) => { try { const [s] = hudTask(action, title, ...extra); return json({ session: s.info() }, 201); } catch (e) { return startError(e); } };
    if (what === "adjust") {
      if (h.state !== "adjust" && !(h.state === "blocked" && h.reasons.includes("choice") && h.changes.length)) return json({ error: "There is nothing to adjust." }, 409);
      if (b.plan !== h.plan) return json({ error: "The situation changed. Please look at the changes again.", hud: h }, 409);
      return startTask("adjust", "Adjust Claude HUD", "--plan", h.plan);
    }
    if (what === "install") { if (!h.installable) return json({ error: h.text, hud: h }, 409); return startTask("install", "Install Claude HUD"); } // QJ-10: only when the probe says install
    if (what === "undo") { if (!h.undo) return json({ error: "There is no Claude HUD change to undo." }, 409); return startTask("undo", "Undo the last Claude HUD change"); }
    if (what === "leave" || what === "seen") {
      const f = join(hudDir(STATE), what === "leave" ? "choice.json" : "journal.json");
      try {
        mkdirSync(hudDir(STATE), { recursive: true, mode: 0o700 });
        const cur = what === "leave" ? readChoice(STATE) : readHudJournal(STATE);
        if (cur) { if (what === "leave") (cur as any).leave = h.plan; else cur.seen = true; writeFileSync(f, JSON.stringify(cur, null, 1) + "\n", { mode: 0o600 }); }
      } catch (e) { return json({ error: (e as Error).message }, 500); }
      hudRefresh(); broadcast({ type: "config", info: configInfo() }); return json({ ok: true });
    }
    return json({ error: "unknown action" }, 404);
  }
  // D60 update core: Update from a folder… → stage + verify; apply / undo swap after this server stops
  if (p === "/api/update/core" && req.method === "GET") return json(updateStatus());
  if (p === "/api/update/news" && req.method === "GET") return json(news.news()); // D122 g: from the program's own CHANGELOG.md, no connection
  if (p === "/api/update/stage" && req.method === "POST") {
    const b = (await body(req)) ?? {};
    if (typeof b.source !== "string" || !b.source.trim()) return json({ error: "Choose the newer APAD folder to take the program from." }, 400);
    if (!(await updateCore.waitFinished(APAD_DIR))) return json({ error: updateCore.STILL_FINISHING }, 400); // a finished update's swapper still tidies up
    const r = await updateCore.stage(resolvePath(b.source.trim(), APAD_DIR));
    return json(r.ok ? { ok: true, staged: r.staged, text: `Version ${r.staged!.version} is ready. Restart to update.` } : { error: r.error }, r.ok ? 200 : 400);
  }
  if (p === "/api/update/release" && req.method === "POST") { // D68 Download ‹version›: the latest release → its checksum → unpacked → stage() as above
    if (existsSync(join(APAD_DIR, ".git"))) return json({ error: "This is a development folder: it is updated with git (Check for updates)." }, 409);
    if (!(await updateCore.waitFinished(APAD_DIR))) return json({ error: updateCore.STILL_FINISHING }, 400);
    return startJob("release", async () => {
      const R = await import("./release"), r = await R.download(APAD_DIR, { token: githubToken(), pre: cfg.updatePrereleases });
      if (r.ok) { updateFirst.heard({ state: "available", version: r.staged!.version }); pbHeldTell(); } // D144: it can be newer than the one the check found; the offer is this one now
      return json(r.ok ? { ok: true, staged: r.staged, text: `Version ${r.staged!.version} is ready. Restart to update.` } : { error: r.error, offline: r.error === R.OFFLINE }, r.ok ? 200 : 400);
    });
  }
  if ((p === "/api/update/apply" || p === "/api/update/undo") && req.method === "POST") {
    const U = updateCore;
    await U.waitFinished(APAD_DIR); // a finished update's swapper still tidies up; whatever is then in the way, apply/undo say
    const b = (await body(req))?.id, id = typeof b === "string" ? b : undefined; // what the user was asked about: the staged copy, or the update to undo
    const why = p.endsWith("apply") ? U.apply(args, process.pid, APAD_DIR, id) : U.undo(args, process.pid, APAD_DIR, id);
    if (why) return json({ error: why, ...(why === U.OTHER_STAGED ? { staged: U.status().staged } : {}) }, 409); // the copy that is ready now, so that the page can name it
    setTimeout(() => shutdown(p.endsWith("apply") ? "update" : "undo last update"), 300); // as Restart does: sessions end resumable
    return json({ ok: true });
  }
  if (p === "/api/update/seen" && req.method === "POST") { updateCore.markSeen(); putOffUnfinished(); broadcast({ type: "config", info: configInfo() }); return json({ ok: true }); }
  if (p === "/api/update/later" && req.method === "POST") {
    const v = (await body(req))?.version;
    if (typeof v !== "string" || !v.trim() || v.length > 100) return json({ error: "Say which version to put off." }, 400);
    putOff(v); return json({ ok: true });
  }
  if (p === "/api/apad-session" && req.method === "POST") { // QE-04: "open a session in the APAD folder to sort it out"
    // D60: a session in the APAD folder itself only in a development checkout — in a daily APAD there is nothing to sort out by hand
    if (kind(APAD_DIR) !== "dev") return json({ error: "A session in the APAD folder itself is only offered in a development folder. Use the APAD menu (Check APAD, Update) instead." }, 409);
    const b = (await body(req)) ?? {};
    try { const [s, created] = sessions.special("apaddir", APAD_DIR, "APAD folder", null, b.cols, b.rows); return json({ session: s.info(), created }, created ? 201 : 200); }
    catch (e) { return startError(e); }
  }
  // ---- Settings form (every non-secret key; same validation as check-config; in place, notes kept) ----
  if (p === "/api/settings" && req.method === "GET") {
    const kv = existsSync(CONFIG_PATH) ? parseConfigText(readFileSync(CONFIG_PATH, "utf8")) : new Map();
    const v = (sec: string, k: string) => (kv.get(`${sec.toLowerCase()}.${k}`) ?? []).map((e: any) => e.v).filter(Boolean);
    return json({ exists: existsSync(CONFIG_PATH), values: Object.fromEntries(SETTINGS.map(([k, sec]) => [k, v(sec, k)])), effective: { roots: cfg.roots, port: cfg.port, bind: cfg.bind, command: cfg.command.join(" ") }, safe: SAFE });
  }
  if (p === "/api/settings" && req.method === "POST") {
    const b = await body(req);
    const spec = SETTINGS.find(([k]) => k === b?.key);
    if (!spec) return json({ error: "unknown setting" }, 400);
    const vals = Array.isArray(b.values) ? b.values : [b.value];
    if (!vals.every((x: unknown) => typeof x === "string" && x.length < 1000 && !/[\r\n]/.test(x as string))) return json({ error: "values must be one line each" }, 400);
    const clean = (vals as string[]).map((x) => x.trim()).filter(Boolean);
    if (clean.length > 1 && !spec[2]) return json({ error: `${spec[0]} takes one value` }, 400);
    if (spec[0] === "bind" && clean[0] && !["127.0.0.1", "::1", "localhost"].includes(clean[0])) return json({ error: "this computer only for now: choose 127.0.0.1, ::1 or localhost" }, 400);
    if (spec[0] === "config_dir" && clean[0] && loginDirMisplaced(resolvePath(clean[0]))) return json({ error: LOGIN_DIR_RULE }, 400); // D60
    if (["project_backup", "artifact_copies"].includes(spec[0]) && clean[0]?.toLowerCase() !== "no") /* a blank is no No: published pages would go on as before there was a switch */ return json({ error: "This is switched on in APAD menu → Keep my work safe, which says first what goes to which GitHub account." }, 409); // D138: one way to a yes
    // validate on a copy first: same checks as check-config, errors for this key refuse the change
    const tmpf = join(STATE, `settings-check-${process.pid}.md`);
    try { writeFileSync(tmpf, existsSync(CONFIG_PATH) ? readFileSync(CONFIG_PATH, "utf8") : "", { mode: 0o600 }); setConfigValues(tmpf, spec[0], clean.length ? clean : null, spec[1], false); } catch (e) { return json({ error: "could not prepare the change" }, 500); }
    const test = loadConfig(tmpf); rmSync(tmpf, { force: true });
    const mine = test.errors.filter((e) => e.includes(` ${spec[0]} `) || e.includes(`${spec[0]} "`) || e.includes(`: ${spec[0]}`));
    if (mine.length) return json({ error: mine.map((e) => e.replace(/^[^:]+: /, "")).join("; ") }, 400);
    test.warnings = test.warnings.map((w) => w.replace(/settings-check-\d+\.md/g, "APAD.config.md")); // QG-17: no temp-file names
    setConfigValues(CONFIG_PATH, spec[0], clean.length ? clean : null, spec[1]);
    configState.mtime = -1;
    pollConfig(); // R10-08: a session started right after Save already runs with the saved value
    // QF-03: only when the saved value differs from what this server runs with (7719 → 7720 → 7719 = none)
    applyOverrides(test);
    const restartNeeded = ["port", "bind"].includes(spec[0]) && (test as any)[spec[0]] !== (running as any)[spec[0]];
    return json({ ok: true, restartNeeded, warnings: test.warnings.filter((w) => w.includes(spec[1] === "Projects" && spec[0].endsWith("root") ? "projects folder" : spec[0])) });
  }
  if (p === "/api/settings/reset" && req.method === "POST") {
    // defaults from the example (notes included), secrets carried over; the old file kept as a dated backup in
    // PERSONAL/backups (D60: never next to the program; a --config test file keeps its backup beside it)
    const backup = !existsSync(CONFIG_PATH) ? null : opt("--config") ? `${CONFIG_PATH}.backup-${stamp()}` : join(W.backups, `APAD.config-${stamp()}.md`);
    if (backup) { try { mkdirSync(dirname(backup), { recursive: true, mode: 0o700 }); checkWrite(backup, "settings backup"); } catch (e) { return json({ error: "could not keep a backup of the current settings, so nothing was changed" }, 500); } }
    const old = loadConfig(CONFIG_PATH), yesNo = (x: boolean | null) => (x === null ? "" : x ? "yes" : "no"); // D138: the answers are kept too: a No is not asked about again
    const ghTok = savedGithub();
    if (backup) { writeFileSync(backup, readFileSync(CONFIG_PATH), { mode: 0o600 }); }
    writeFileSync(CONFIG_PATH, readFileSync(join(APAD_DIR, "APAD.config.example.md"), "utf8"), { mode: 0o600 }); protect(CONFIG_PATH, false);
    for (const [k, sec, v] of [["oauth_token", "Claude", old.oauthToken], ["api_key", "Claude", old.apiKey], ["access_token", "Portal", old.accessToken], ["token", "GitHub", ghTok], ["penpot_token", "Penpot", old.penpotToken], ["penpot_url", "Penpot", old.penpotToken ? old.penpotUrl : ""],
      ["project_gate", "Projects", old.projectGate ?? ""], ["project_backup", "GitHub", yesNo(old.projectBackup)], ["artifact_copies", "GitHub", yesNo(old.artifactCopies)]] as const) if (v) setConfigValues(CONFIG_PATH, k, [v], sec);
    configState.mtime = -1;
    return json({ ok: true, backup: backup ? basename(backup) : null });
  }
  if (p === "/api/log" && req.method === "GET") { // Show log: tail, secrets redacted
    let t = ""; try { t = fileEnd(join(STATE, "server.log"), LOG_KEPT); } catch { t = "(no log yet — the log is written when APAD runs in the background)"; }
    return json({ text: shownTail(t, 300, logSecrets()) }); // D60, D130: more than the log writer hides
  }
  if (p === "/api/login-link" && req.method === "GET") return json({ url: loginUrl }); // the caller already holds the token
  if (p === "/api/playbook" && req.method === "GET") {
    const fresh = url.searchParams.get("fresh") === "1" && Date.now() - (pbCache.at ?? 0) > 1000;
    pbAsked = Date.now();
    if (applyDone(STATE).length || fresh) await scanPlaybook(false);
    return json(pbView());
  }
  if (p === "/api/playbook/rescan" && req.method === "POST") { await scanPlaybook(true); return json(pbView()); }
  // D108 (d): what a suggestion would carry, and sending it — only on the user's click in the dialog that showed it
  if (p === "/api/playbook/suggest" && req.method === "GET") {
    const SG = await import("./suggest"), R = await import("./release");
    const had = sendingNow(), shown = await SG.preview(pbDir(), R.auth(githubToken()), STATE, await privateHere()), now = had ?? sendingNow();
    return json({ ...shown, ...(now ? { sending: now } : {}) }); // the page waits for that job's answer, also when it ended meanwhile
  }
  // D145: the finds in the title and the text, while they are typed; nothing leaves this computer for it
  if (p === "/api/playbook/suggest/check" && req.method === "POST") {
    const b = (await body(req)) ?? {}; if (typeof b.title !== "string" || typeof b.body !== "string") return json({ error: "title and body (strings) are required" }, 400);
    return json(await (await import("./suggest")).checkText(pbDir(), b.title, b.body, await privateHere()));
  }
  // a file that is no text (a picture), as it would be sent: the page shows it or saves it
  if (p === "/api/playbook/suggest/file" && req.method === "GET") {
    const got = await (await import("./suggest")).bytesOf(pbDir(), url.searchParams.get("tree") ?? "", url.searchParams.get("path") ?? "");
    return got ? new Response(got as Uint8Array<ArrayBuffer>, { headers: { ...SEC_HEADERS, "content-type": "application/octet-stream", "content-disposition": "attachment", "cache-control": "no-store" } }) : json({ error: "This file is not there any more. Close this and open it again." }, 404);
  }
  if (p === "/api/playbook/suggest" && req.method === "POST") {
    const b = (await body(req)) ?? {};
    if (typeof b.title !== "string" || typeof (b.body ?? "") !== "string") return json({ error: "title (string) is required" }, 400);
    const now = sendingNow(); if (now) return json({ error: "It is being sent already, maybe from another page.", sending: now }, 409);
    return startJob("suggest", async () => {
      const SG = await import("./suggest"), R = await import("./release");
      const r = await (async () => SG.send(pbDir(), R.auth(githubToken()), STATE, { title: b.title, body: b.body ?? "", seen: typeof b.seen === "string" ? b.seen : undefined, asked: Array.isArray(b.asked) ? b.asked.filter((x: unknown) => typeof x === "string") : undefined }, await privateHere()))().catch(async (e) => ({ ...(await failed(e).json() as { error: string }), ok: null, half: SG.halfKnown(STATE) }));
      if (r.ok === null) return json(r, 500);
      if (r.ok) console.log(`playbook: suggestion ${r.updated ? "updated" : "opened"}: ${r.url}`);
      void lookAnew();
      return json(r, r.ok ? 200 : 409);
    });
  }
  // D108 (a): "Get the newer playbook" — the local changes, uncommitted ones too, put back on top (no model)
  if (p === "/api/playbook/combine" && req.method === "POST") {
    if ([...sessions.sessions.values()].some((x) => (x.meta.mode === "sync" || x.meta.mode === "playbook") && x.running)) return json({ error: "A playbook session is open. Close it first, so no file changes under it." }, 409);
    return startJob("combine", async () => {
      const st = await playbookState(true), r = st.behind ? await combine(st, true) : { ok: true as const, to: null };
      if (r.ok && r.to) pbUpdated = { to: r.to, at: Date.now() };
      await lookAnew();
      return json({ ...r, playbook: pbView() }, r.ok ? 200 : 409);
    });
  }
  if (p === "/api/playbook/repoint" && req.method === "POST") {
    const b = (await body(req)) ?? {};
    const r = await repoint(cfg, b.dryRun !== false, pbDir(), b.adopt === true);
    if (b.dryRun === false) void lookAnew();
    return json(r);
  }
  if (p === "/api/playbook/instructions" && req.method === "POST") { // the user's own instructions: the lines as the page showed them
    const b = await body(req), r = b?.do === "change" ? instructions.change(b) : b?.do === "undo" ? instructions.undo(b) : b?.do === "seen" ? instructions.seen(b) : null; if (!r) return json({ error: "do must be change, undo or seen" }, 400);
    const g = globalPointers(cfg); pbCache = { ...pbCache, global: g.stale.map((x) => ({ file: g.file, hash: g.hash, ...x })), globalChanged: instructions.view() }; pbTell(); // the page has it at once, not after the next look at everything
    return json({ ...r.body, playbook: pbView() }, r.status);
  }
  if (p.startsWith("/api/project-update")) { const r = await projectUpdateApi(req, url, p); if (r) return r; }
  if (p === "/api/playbook/session" && req.method === "POST") {
    const b = (await body(req)) ?? {};
    if (!pbCache.state?.present && !existsSync(join(pbDir(), "README.md"))) return json({ error: playbookMissingMsg() }, 409);
    try { const [s, created] = sessions.special("playbook", pbDir(), "Playbook", null, b.cols, b.rows); return json({ session: s.info(), created }, created ? 201 : 200); }
    catch (e) { return startError(e); }
  }
  if (p === "/api/playbook/sync" && req.method === "POST") {
    const b = (await body(req)) ?? {};
    if (!existsSync(join(pbDir(), "README.md"))) return json({ error: playbookMissingMsg() }, 409);
    const why = await safeguardsMissing("sync"); if (why) return json({ error: why, fix: "task:install-claude" }, 409);
    try { const { s, ...how } = await openSync(b.cols, b.rows, b.finds === true); pbDue = false; pbHeldTell(); return json({ session: s.info(), ...how }, how.created ? 201 : 200); }
    catch (e) { return startError(e); }
  }
  if (p.startsWith("/api/integrat")) { const r = await integrateApi(req, p); if (r) return r; }
  if (p === "/api/projects/brain/preview" && req.method === "POST") {
    const b = await body(req);
    const proj = typeof b?.path === "string" ? projects.resolve(b.path) : null;
    if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    const has = existsSync(join(proj.path, "CLAUDE.md"));
    return json({ hasClaudeMd: has, block: has ? claudeMdBlock() : null, git: existsSync(join(proj.path, ".git")) });
  }
  if (p === "/api/projects/brain" && req.method === "POST") {
    const b = await body(req);
    if (!b || typeof b.path !== "string") return json({ error: "path (string) is required" }, 400);
    const proj = projects.resolve(b.path);
    if (!proj) return json({ error: "This folder is not one of the projects in your projects folders (APAD menu → Settings)." }, 403);
    if (existsSync(join(proj.path, "agent", "STATUS.md"))) return json({ error: `${proj.name} already has a brain` }, 409);
    const isGit = existsSync(join(proj.path, ".git"));
    const r = await addBrain(proj.path, isGit ? true : b.git === true, cfg.projectGate !== "no");
    if (!r.ok) return json({ error: r.out }, /missing/.test(r.out) ? 409 : 500);
    // QC-07: an existing CLAUDE.md is never rewritten; the stamp's block is APPENDED only on explicit request
    let appended = false;
    const cm = join(proj.path, "CLAUDE.md"), block = claudeMdBlock();
    if (b.appendClaudeMd === true && block && /skip CLAUDE\.md/.test(r.out)) {
      const cur = readFileSync(cm, "utf8");
      if (!cur.includes(block.split("\n")[1] ?? block)) { writeFileSync(cm, cur + (cur.endsWith("\n") ? "" : "\n") + "\n" + block + "\n"); appended = true; }
    }
    r.out += appended ? "\nappended the brain + playbook block to CLAUDE.md" : /skip CLAUDE\.md/.test(r.out) ? "\nCLAUDE.md kept unchanged (it does not point at agent/ or the playbook)" : "";
    broadcast({ type: "projects" }); void lookAnew();
    return json({ ok: true, output: r.out, gitInit: !isGit && b.git === true, appended });
  }
  return json({ error: "not found" }, 404);
}

/** Bun closes a connection that is silent this long (s; 0 = never). A test run stretches the limits an answer has past any value this takes (D128), except where this one is the subject. */
const IDLE_S = inTestRun() ? Number(testSwitch("APAD_TEST_IDLE_S")) || 0 : 130;
let server: ReturnType<typeof Bun.serve<ViewerData>>;
const serveOptions = {
  hostname: cfg.bind,
  port: cfg.port,
  idleTimeout: IDLE_S, // also before its first byte: Bun cuts a connection silent for 10 s, and a stalled browser needs longer (`srv.timeout` below comes only with a request)
  async fetch(req: Request, srv: any) {
    const url = new URL(req.url);
    if (!hostOk(req)) return new Response("misdirected request (unknown Host)", { status: 421 });
    if (url.pathname.startsWith("/ws/")) {
      if (!tokenOk(headerToken(req) ?? url.searchParams.get("token"))) return new Response("unauthorized", { status: 401 });
      if (!originOk(req)) return new Response("forbidden origin", { status: 403 });
      const id = url.pathname.slice(4);
      const kind = id === "events" ? "events" : "term", late = kind === "events" && Number(testSwitch("APAD_TEST_EVENTS_LATE_MS")); if (late) await Bun.sleep(late); // tests: a page that is open well before the server can tell it anything
      if (kind === "term" && !sessions.sessions.has(id)) return new Response("no such session", { status: 404 });
      if (srv.upgrade(req, { data: { kind, sessionId: id, nudgePending: false } })) return undefined as unknown as Response;
      return new Response("upgrade failed", { status: 400 });
    }
    if (url.pathname.startsWith("/v/")) return serveView(req, url); // a rendered artifact copy: the key is the capability
    // the launcher asks "are you the server of this folder?" (Windows has no /proc): pid + a key of the folder, no secrets
    if (url.pathname === "/api/alive" && req.method === "GET") return stopping ? json({ error: "APAD is stopping" }, 503) : json({ pid: process.pid, dirKey: dirKey(APAD_DIR) });
    if (url.pathname.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD" && !originOk(req)) return json({ error: "forbidden origin" }, 403); // QC-17
      if (!tokenOk(headerToken(req))) return json({ error: "unauthorized" }, 401);
      portalOrigin = `${url.protocol}//${req.headers.get("host")}`; // hostOk: localhost or an IP literal
      // Bun closes a connection that is silent for 10 s. Several answers may take longer on a slow computer (the health
      // check has 20 s, a rules update 120 s): each has a limit of its own, so the connection outlasts them all
      srv.timeout(req, IDLE_S);
      act(req.method !== "GET" && req.method !== "HEAD"); const mark = flow("request"); // D123 (p)
      try { const a = await api(req, url); mark.step("answer"); mark.end(); return a; } catch (e) { mark.end("failed"); return failed(e); }
    }
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
    return serveStatic(url.pathname);
  },
  websocket: {
    maxPayloadLength: 4 * 1024 * 1024,
    idleTimeout: 0, // terminal sessions may sit idle for hours
    sendPings: true,
    open(ws) { const socketFlow = flow("socket", { quiet: true }); ws.data.flow = socketFlow; try { // D123 G7: a handler's exception is recorded and logged, the server goes on
      if (ws.data.kind === "events") {
        eventSockets.add(ws);
        ws.send(JSON.stringify({ type: "hello", sessions: sessions.list(), usage: usage.snapshot(), git: cfg.gitCheck ? gitc.all() : [], foreign, known: foreignKnown, copies: backups.all(), jobs: [...jobs.values()].filter((j) => !j.done).map(({ id, kind }) => ({ id, kind })) }));
        ws.send(JSON.stringify({ type: "config", info: configInfo() })); // the page asked for it before it connected: what changed in between (the look at Claude Code ended) would never reach it
        return;
      }
      const s = sessions.sessions.get(ws.data.sessionId);
      if (s) s.attach(ws); else ws.close(4404, "no such session"); // never leave a silent socket open
    } catch (e) { // a socket half set up is unregistered and closed: the portal reconnects and gets a whole replay
      wsFault(e, ws.data.sessionId);
      try { if (ws.data.kind === "events") eventSockets.delete(ws); else sessions.sessions.get(ws.data.sessionId)?.detach(ws); } catch {}
      try { ws.close(1011, "could not attach"); } catch {}
    } },
    message(ws, msg) { act(); const socketFlow = ws.data.flow; socketFlow?.step("message"); try {
      if (ws.data.kind === "events") { // D139 (d): `{type:"work", path}` = this page shows the work of that project, "" = of none any more
        if (typeof msg !== "string" || msg.length > 10_000) return; let m: any; try { m = JSON.parse(msg); } catch { return; }
        if (m?.type === "work" && typeof m.path === "string") { ws.data.work = projects.resolve(m.path)?.path; if (ws.data.work) work.shows(ws.data.work); }
        return;
      }
      const s = sessions.sessions.get(ws.data.sessionId);
      if (!s) return;
      if (typeof msg !== "string") { s.input(ws, msg); return; } // binary = raw keyboard bytes
      let m: any;
      try { m = JSON.parse(msg); } catch { return; }
      if (m?.type === "resize") s.resize(ws, m.cols, m.rows);
    } catch (e) { wsFault(e, ws.data.sessionId); } },
    close(ws) { const socketFlow = ws.data.flow; socketFlow?.step("close"); try {
      if (ws.data.kind === "events") eventSockets.delete(ws);
      else sessions.sessions.get(ws.data.sessionId)?.detach(ws);
    } catch (e) { wsFault(e, ws.data.sessionId); } finally { socketFlow?.end(); } },
  },
} as Parameters<typeof Bun.serve<ViewerData>>[0];
function wsFault(e: unknown, id: string) { const rec = fromError(e, "exception"); noteFault(rec, sessions.sessions.has(id) ? id : undefined); logFault("websocket handler failed", rec); }
startFlow.step("listen"); try {
  if (process.env.APAD_FAIL_START) fail("test: forced start failure (APAD_FAIL_START)");
  for (const hold = testSwitch("APAD_TEST_START_HOLD"); hold && existsSync(hold);) Bun.sleepSync(50); // tests: a slow start, for as long as that file is there
  server = Bun.serve<ViewerData>(serveOptions);
} catch (e) {
  const code = (e as any)?.code ?? "", msg = (e as Error).message ?? "";
  if (code === "EADDRINUSE" || /in use/i.test(msg)) fail(`port ${cfg.port} on ${cfg.bind} is already in use (another APAD or program?) — choose another port in APAD menu → Settings, or double-click APAD (it uses a free port then)`);
  if (code === "EADDRNOTAVAIL" || /not available|assign/i.test(msg)) fail(`cannot listen on ${cfg.bind}: no such address on this computer — choose "this computer" in APAD menu → Settings`);
  fail(`cannot listen on ${cfg.bind}:${cfg.port} (${code || msg.split("\n")[0]})`);
}

const shownHost = cfg.bind === "0.0.0.0" || cfg.bind === "::" ? "127.0.0.1" : cfg.bind.includes(":") ? `[${cfg.bind}]` : cfg.bind;
const loginUrl = `http://${shownHost}:${server.port}/?token=${encodeURIComponent(TOKEN)}`;
const BOUND_PORT = server.port;
// QE-13: remember the last port that worked, for safe mode with an unreadable config
if (!SAFE && cfg.port !== 0) { try { writeFileSync(join(STATE, "last-port"), String(BOUND_PORT), { mode: 0o600 }); } catch {} }
let restartFailed = "", restartNote: { pid: number; url: string; moved: boolean; tokenChanged: boolean } | null = null;
const PIDFILE = join(STATE, "apad.pid"), URLFILE = join(STATE, "url");
writeFileSync(PIDFILE, `${process.pid}\n`, { mode: 0o600 });
{ // D123 G2: the last server run here ended without a clean stop or a recorded crash; G10: an update put back for APAD's own cause
  // (one that stood still has said so itself, D123 p: its end then is no second problem)
  const stood = takeStalls(STATE), prev = runMark.start(), of = (pid: number) => (prev?.startsWith(`run-${pid}-`) ? prev : `run-${pid}`);
  for (const x of stood) noteFault(x.rec, of(x.pid));
  if (prev && !stood.some((x) => of(x.pid) === prev)) noteFault(plainFault("crash", "the APAD server ended unexpectedly"), prev);
  watching = watch({ state: STATE, note: noteFault, every: Number(testSwitch("APAD_TEST_LOOK_MS")) || LOOK_MS, ...(testSwitch("APAD_TEST_LOOK_SHARE") ? { share: testSwitch("APAD_TEST_LOOK_SHARE")! } : {}) });
  // G10: put back for APAD's own reason, or for an error code (the attribution decides: this computer's, or not known)
  try { const l = updateCore.status().last; if (l?.state === "rolledback" && (l.cause === "apad" || l.cause === "errno") && faults.once(`update ${l.at}`)) noteFault(plainFault("update", l.detail ?? l.error ?? "the update was put back", "Unknown", { errno: l.errno ?? "" })); } catch {}
  if (TEST_FAULT === "uncaught") setTimeout(testFaultThrow, 500);
  if (["loop", "steps", "wait", "naps", "repeat", "busy", "watcher"].includes(TEST_FAULT ?? "")) void testStall(TEST_FAULT!);
  tellUpdateResult();
}
for (const f of [PIDFILE, join(STATE, "server.log")]) try { chmodSync(f, 0o600); } catch {}
writeFileSync(URLFILE, loginUrl + "\n", { mode: 0o600 });
trimLog(join(STATE, "server.log")); // here, not earlier: what waits for a start reads why it failed from the log by its place in it
if (launchDir()) endStart(launchDir()); // D130: the start is over, also when nobody waits for it any more
// The one place the token is printed: a terminal, once. Any other stdout (--daemon's log file, the system journal
// of the "start with this computer" service, a test's pipe) gets the address only; the login URL is in
// PERSONAL/state/url (mode 600), where the launcher and the tests read it.
const shown = !args.includes("--daemon") && process.stdout.isTTY ? loginUrl : loginUrl.replace(/\?token=.*/, "") + ` (login URL in ${shortPath(URLFILE)})`;
rawOut(`APAD listening on ${cfg.bind}:${server.port} (${cfg.source ? shortPath(cfg.source) : "default settings, none saved yet"}) — open ${shown}`);
// D77: the folder always carries both systems' runtime (filled in and kept in step in the background; an update is a restart)
startKeeper((t) => console.error(t));
void endPortFilter(join(STATE, "port-filter.json"), (t) => console.error(t)); // D125: withdrawn; what an earlier version left goes

let stopping = false;
// D69 no hidden processes: a server started by double-click (--daemon) shows a small window while it runs.
// D74: ONE window for the server's life; it never opens the browser by itself and never comes back after a click.
// Stop APAD or closing it → stop (asked first when conversations run; "Keep running" shows it again).
let closeWindow = () => {}, windowGen = 0;
async function statusWindow() {
  const windowFlow = flow("window", { quiet: true }), asks = async <T>(answer: Promise<T>) => { windowFlow.step("wait"); const over = waiting("window", { flow: windowFlow }); try { return await answer; } finally { over(); } };
  try { return await windowLoop(windowFlow, asks); } finally { windowFlow.end(); }
}
async function windowLoop(windowFlow: Flow, asks: <T>(answer: Promise<T>) => Promise<T>) {
  const gen = ++windowGen; // a restart fallback starts a fresh loop; an older one ends (never two windows)
  const addr = loginUrl.replace(/\?token=.*/, "");
  const text = `APAD is running at ${addr} from ${APAD_DIR}.\n\n` + (WIN ? "Open portal opens it in your browser (signed in). " : "To open the portal, double-click APAD again. ")
    + "Stop APAD or closing this window stops APAD and every session it runs.";
  while (!stopping && gen === windowGen) {
    const w = runningWindow("APAD is running", text, "Stop APAD", "Open portal", () => { if (!stopping) void openUrl(loginUrl); });
    closeWindow = w.close;
    if ((await asks(w.done)) === "none" || stopping || gen !== windowGen) return;
    windowFlow.step("act"); if (w.how) console.error(`apad: the "APAD is running" window was closed or Stop APAD was pressed (${await w.how})`);
    const n = [...sessions.sessions.values()].filter((s) => s.running && asksBeforeStop(s.meta)).length;
    if (n) {
      const c = askWindow("Stop APAD?", `${n} session${n === 1 ? " is" : "s are"} still running. Stopping APAD ends ${n === 1 ? "it" : "them"} (${n === 1 ? "it" : "they"} can be resumed later).`, "Stop APAD", "Keep running");
      closeWindow = c.close;
      if ((await asks(c.answer)) !== "yes" || stopping || gen !== windowGen) continue;
    }
    return shutdown("status window closed");
  }
}
if (args.includes("--daemon")) { startFlow.step("window"); statusWindow(); }
async function shutdown(sig: string, restart = false) {
  if (stopping) return;
  stopping = true; let stopFlow: Flow | undefined, restartFlow: Flow | undefined; if (restart) restartFlow = flow("restart"); else stopFlow = flow("stop");
  closeWindow();
  // D130: from here on a double-click waits for this restart: it is written down before the old address goes
  if (restart) { if (launchDir()) noteStart(launchDir(), process.pid); for (const f of [PIDFILE, URLFILE]) try { rmSync(f); } catch {} }
  console.log(`APAD stopping (${sig}); killing ${[...sessions.sessions.values()].filter((s) => s.running).length} running session(s)`);
  // D130: every open page is told before its connection goes. A page answers by closing its events connection, so the wait
  // ends as soon as all know; a page that does not answer (asleep, an older one) holds the restart up for this long at most
  if (restart && restartNote) { broadcast({ type: "restarting", ...restartNote }); for (const t = performance.now(); eventSockets.size && performance.now() - t < 1500;) await Bun.sleep(10); }
  server.stop(true); stopFlow?.step("sessions");
  for (const hold = restart && testSwitch("APAD_TEST_CLOSE_HOLD"); hold && existsSync(hold);) await Bun.sleep(50); // tests: sessions that take long to close
  // D123: a stop is marked as one once the sessions have ended. A computer that is switched off gives a few seconds only, and a round of the notes may
  // need them all: cut off there, this was no crash
  const closed = sessions.shutdown().then(() => { if (!restart) runMark.closing(); }), rounds = TEST_FAULT === "stop" ? new Promise(() => {}) /* a round that does not end */ : notes.stop();
  await Promise.race([Promise.all([closed, rounds]), Bun.sleep(5000)]); await notes.end(); // a round of the notes at work gets the same time
  endProbes(); // a check of Claude Code still running must not outlive the server
  stopFlow?.step("save"); restartFlow?.step("check");
  if (!restart) for (const f of [PIDFILE, URLFILE]) try { rmSync(f); } catch {}
  runMark.clean(); // D123: a clean stop (a restart's new server starts its own run)
  if (restart) {
    // portal "restart" (D24): a fresh background server with the same arguments (minus --safe); it writes
    // the new pid/url. QC-01: if it does not come up, this server takes its old address back.
    // D60: the moved folder's state folder by the same rule as at start (where.fresh: PERSONAL/state, or an old root state/)
    // an update cut off half-way: put back before the new server starts, as the launcher does (D60); APAD starts again also when that fails
    if (!movedTo) try { if (updateCore.status().interrupted) { const r = updateCore.recover(); if (r.say) console.error(`apad: ${r.say}`); } } catch (e) { console.error(`apad: the interrupted update could not be put back (${(e as Error).message}); the next start tries again`); }
    const stateNow = () => (movedTo && movedTo !== "?" && !opt("--state") ? where.fresh(movedTo).state : STATE);
    const log = join(stateNow(), "server.log");
    try { writeFileSync(log, "", { flag: "a", mode: 0o600 }); chmodSync(log, 0o600); } catch {}
    // D79: a checked newer runtime waiting in runtime/next/ is taken at this restart (this server is on its way out);
    // one that does not even start is put back at once
    const RT = await import("./runtimes");
    let switched = movedTo ? null : RT.applyStaged();
    if (switched) { let ok = false; try { ok = Bun.spawnSync([RT.RUNNING_BUN, "--version"], { stdout: "ignore", stderr: "ignore", timeout: startGuard(), windowsHide: true } as any).exitCode === 0; } catch {} if (!ok) { RT.rollback(APAD_DIR, "it does not start on this computer"); switched = null; } }
    restartFlow?.step("hand-over");
    const argv = [RT.RUNNING_BUN, join(APAD_DIR, "server", "main.ts"), ...args.filter((a) => a !== "--daemon" && a !== "--safe"), "--daemon"];
    const env = { ...process.env, ...(process.env.APAD_TEST_FAIL_NEXT ? { APAD_FAIL_START: "1" } : {}) };
    delete (env as any).APAD_TEST_FAIL_NEXT;
    if (movedTo) argv[1] = join(movedTo, "server", "main.ts"); // QF-05: restart from where the folder is now
    // own session / no console window, output appended to the log; NO umask: children keep the user's (QC-10)
    const logged = (() => { try { return statSync(log).size; } catch { return 0; } })();
    printed = [];
    const child = spawnDetached(argv, log, env, movedTo || APAD_DIR), mark = bornMark(child);
    const line = `apad: restart: the new server is process ${child}`; printed.push(line);
    try { writeFileSync(log, `${line}\n`, { flag: "a" }); } catch {} // into the new server's log, which a server started in a terminal does not write to
    const up = () => { const st = stateNow(); try { const pid = Number(readFileSync(join(st, "apad.pid"), "utf8")); return !!pid && pid !== process.pid && existsSync(join(st, "url")); } catch { return false; } };
    restartFlow?.step("listen"); const over = waiting("server-start", { flow: restartFlow, limit: startGuard(), child: "bun", pid: child }), got = await awaitStart({ up, runs: () => stillRuns(child, mark) }); over();
    if (got === "up") process.exit(0);
    if (got === "slow") { killTree(child, true, mark || undefined); for (let i = 0; i < 200 && stillRuns(child, mark); i++) await Bun.sleep(50); } // never two servers
    let said = ""; if (got === "ended") try { said = startReason(readFileSync(log).subarray(logged).toString("utf8"), logSecrets(), printed); } catch {} // this server writes there too
    printed = null;
    // the new server did not come up: back on the old settings (sessions stay interrupted — resumable)
    // (D79: was it the runtime just switched to? Its self-check decides: failing → the previous one is back for good)
    // (one that only took too long says nothing about the runtime: the previous one is back, this one is not refused)
    if (switched && got === "slow") RT.rollback(APAD_DIR, "", false);
    else if (switched) { const c = await RT.selfCheck(join(RT.runtimeDir(), RT.fileOf(RT.THIS))); if (c && RT.rollback(APAD_DIR, c)) console.error(`apad: Bun ${switched.to} does not run APAD here (${c}); back on Bun ${switched.from || "the previous version"}`); }
    try {
      server = Bun.serve<ViewerData>({ ...serveOptions, port: BOUND_PORT });
      stopping = false; sessions.stopping = false; notes.resume(); runMark.running();
      writeFileSync(PIDFILE, `${process.pid}\n`, { mode: 0o600 }); writeFileSync(URLFILE, loginUrl + "\n", { mode: 0o600 });
      if (launchDir()) endStart(launchDir());
      restartFailed = `APAD could not restart${got === "slow" ? ": it was still not ready after 2 minutes, so this attempt was stopped." : said ? `. It left this message:\n${said}\n` : "."}${said ? "" : " "}APAD is running again on the previous settings; sessions were interrupted and can be resumed. ${settingHelp(said) ? `${settingHelp(said)}, then choose Restart APAD again.` : "Choose Restart APAD again. If it fails again, restart the computer."}`;
      console.error("apad: " + restartFailed);
      if (args.includes("--daemon")) statusWindow(); // D69: the window comes back with the server
      restartFlow?.end("failed"); return;
    } catch (e) { console.error("apad: restart fallback failed:", (e as Error).message); }
  }
  stopFlow?.step("end"); process.exit(0);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
if (!args.includes("--daemon")) process.on("SIGHUP", () => shutdown("SIGHUP")); // daemon survives its terminal
startFlow.step("ready"); startFlow.end();
