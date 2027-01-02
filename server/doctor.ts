// ./apad check-config [--config FILE]  — the same validation as start; one line per problem; exit 1 on errors.
// ./apad doctor [--config FILE]        — one line per dependency + a verdict; run this first on a new machine.
// Never prints a secret in full (at most a token's last 4 characters, when it has 12 or more; no key, no account e-mail).
import { existsSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { canWriteIn, NO_PERMISSIONS_FS, privacyReport, pythonCandidates, run as runProgram, WIN as WINOS } from "./os";
import { APAD_DIR, loadConfig, resolvePath } from "./config";
import { kind, where } from "./layout";
import { PY_MIN_TEXT, pythonAutoMarker, versionIn } from "./python";
import { playbookDir, playbookMissingMsg } from "./playbook";
import { featuresLine, probeClaude } from "./claude";
import { childEnv } from "./sessions";
import { probeHud } from "./hud";
import { claudeDir } from "./usage";
import { guardOff } from "./reportcheck";
import { tail4 } from "./redact";
import { limit, testSwitch } from "./testswitch";

const args = process.argv.slice(2);
const mode = args[0];
const ci = args.indexOf("--config");
const file = ci >= 0 ? resolvePath(args[ci + 1], process.cwd()) : undefined;
const cfg = loadConfig(file);
const W = where(); // D60: the owner's files are in PERSONAL/ (an old folder: in the root until they move)
const si = args.indexOf("--state"), stateDir = si >= 0 ? resolvePath(args[si + 1], process.cwd()) : W.state; // the server's own (--state)
const cfgName = cfg.source ?cfg.source.replace(APAD_DIR + sep, "").split(sep).join("/") : "settings (none saved yet — defaults)";
const cfgPath = cfg.source || W.config;

if (mode === "check-config") {
  for (const e of cfg.errors) console.log(`error: ${e}`);
  for (const w of cfg.warnings) console.log(`warning: ${w}`);
  const restartHint = "a running portal picks up root/new_projects_root/command/api_key/config_dir by itself; bind/port/access_token need a restart";
  if (cfg.errors.length) { console.log(`check-config: FAIL — ${cfg.errors.length} error(s) in ${cfgName}; the portal will not start until they are fixed`); process.exit(1); }
  console.log(`check-config: OK — ${cfgName}${cfg.warnings.length ? ` (${cfg.warnings.length} warning(s))` : ""}; ${restartHint}`);
  process.exit(0);
}

// ---- doctor ----
// Each line may carry a `fix`: a portal task id ("task:install-claude"), "form:git-identity:<scope>",
// "helper" (settings helper) — the portal's Health list turns it into a button (R10). Texts never tell the
// user to type a command.
let problems = 0;
let runtimeReport: unknown = null; // D79: versions for Check APAD → Advanced
const JSON_OUT = args.includes("--json");
// D123 test switch (test runs only): the health program crashes, as a defect of its own would
if (testSwitch("APAD_TEST_FAULT") === "health") (function healthTestFault() { throw new TypeError("test fault switch: the health check crashed"); })();
// `optional`: works without it, so it is no fault: grey in the page, never counted
// `slow`: it is there but gave no answer in time (D115): the page counts it apart from what does not work
const results: { ok: boolean | "warn"; name: string; detail: string; fix?: string; /** a press opens no session: APAD does it itself */ own?: true; optional?: boolean; slow?: boolean }[] = [];
const line = (ok: boolean | "warn", name: string, detail: string, fix?: string, optional = false) => {
  if (ok === false) problems++;
  results.push({ ok, name, detail, ...(fix ? { fix } : {}), ...(optional && ok === "warn" ? { optional } : {}) });
  if (!JSON_OUT) console.log(`${ok === true ? "ok  " : ok === "warn" ? "warn" : "FAIL"} ${name.padEnd(10)} ${detail}`);
};
// a program that hangs must not hang the health list: 6 s each, asked side by side (the whole check has 20 s, D115)
const slow = (name: string, detail = SLOW, optional = false) => { line("warn", name, detail, undefined, optional); results[results.length - 1].slow = true; };
const run = async (argv: string[]) => { const r = await runProgram(argv, { env: process.env, timeout: limit(6000), quiet: true }); return { ok: r.code === 0, out: r.out.trim(), said: r.out + r.err, late: r.killed }; };
// D115: a program that is there and gives no answer in time is slow, never missing: a warning without a button
const SLOW = "slow to answer. It is installed; nothing to install.";
const which = (c: string) => Bun.which(c);

{ // D136: the version with its date and commit, which the rest of the page leaves out (a development folder has none)
  const i = kind(APAD_DIR) === "dev" ? null : (await import("./release")).installed();
  if (i?.version && i.commit) line(true, "apad", `version ${i.version}${i.committed ? `, made ${i.committed.slice(0, 10)}` : ""} from commit ${i.commit.slice(0, 7)}`);
}
const vendored = process.execPath.startsWith(join(APAD_DIR, "runtime"));
line(true, "bun", `${Bun.version} (${vendored ? `this folder's own: ${join("runtime", process.platform === "win32" ? "bun.exe" : "bun")}` : process.execPath.replace(process.env.HOME ?? "\0", "~")})`);
{ // D77: the folder starts on both systems (quiet when it does: one passed check)
  const R = await import("./runtimes"), st = R.runtimeState(), miss = (["linux", "windows"] as const).filter((x) => !st[x].present).map(R.SYS_NAME);
  if (!miss.length) line(true, "systems", "Ready for Linux and Windows: a copy of this folder starts on either, also without internet");
  else line("warn", "systems", `${miss.length * 55} MB still to fetch for ${miss.join(" and ")}, by itself when online`, undefined, true);
  runtimeReport = R.report();
  if (st.oldClaude.length) line("warn", "old claude", `This folder still holds an old copy of Claude Code (about ${st.oldClaudeMB} MB) that APAD no longer uses. Claude Code now comes from Anthropic's installer and updates itself; removing the copy frees that space`, "task:remove-old-claude", true);
}
// Claude Code (R12): found? runs? which options? signed in? — no model tokens spent
const git = which("git"), gh = which("gh"), pythons = pythonCandidates();
const asked = { git: git && run([git, "--version"]), gh: gh && run([gh, "auth", "status"]), python: Promise.all(pythons.map((a) => run([...a, "--version"]))) };
const pr = await probeClaude(cfg, childEnv(cfg));
const home = (x: string) => x.replace(process.env.HOME ?? "\0", "~");
if (pr.state === "missing") line(false, "claude", pr.detail, pr.candidates.length ? `claude-use:${pr.candidates[0]}` : "task:install-claude");
else if (pr.state === "hangs") { slow("claude", `slow to answer. It is installed (${home(pr.path ?? "")}); nothing to install.`); problems++; } // no session is sure to start: never "ready"
else if (pr.state === "not-runnable" || pr.state === "error") line(false, "claude", `${pr.detail} (${home(pr.path ?? "")})`, "task:install-claude");
else {
  line(pr.state === "ok" ? true : "warn", "claude", `${pr.state === "ok" ? `Claude Code ${pr.version}` : pr.detail} (${home(pr.path!)})`, pr.state === "ok" ? undefined : "helper-settings");
  if (pr.reduced.length) line("warn", "features", featuresLine(pr, cfg.command), pr.rejected.length ? "helper-settings" : "task:install-claude");
  const si = pr.signIn;
  if (si.state === "api_key") line("warn", "sign-in", "API key from APAD's settings — pay per token, billed to that key (not your subscription)", "form:secrets", true);
  else if (si.state === "token") line(true, "sign-in", `portable sign-in token from APAD's settings (your subscription${tail4(cfg.oauthToken) ? `; ends …${tail4(cfg.oauthToken)}` : ""}); its validity shows only on the first request`);
  else if (si.state === "machine") line(true, "sign-in", `this computer's Claude login (${si.method === "claude.ai" ? "subscription" : si.method ?? "?"})${cfg.configDir ? " — kept in " + cfg.configDir : ""}`);
  else if (si.state === "expired") line(false, "sign-in", "the Claude sign-in on this computer has expired — sign in again", "task:claude-login");
  else if (si.state === "none") line(false, "sign-in", `not signed in${cfg.configDir ? ` (login kept in ${cfg.configDir})` : ""} — sign in on this computer, or add a portable sign-in token`, "task:claude-login");
  else line("warn", "sign-in", `unknown: ${si.note}`);
  if (pr.onboardingPending && (si.state === "token" || si.state === "api_key")) line("warn", "first run", "Claude Code would ask for a theme and a sign-in in every session; APAD can skip these questions", "claude-skip-onboarding");
}
if (pr.settingsIssue) { line(/no session can start/.test(pr.settingsIssue) ? false : "warn", "claude cfg", pr.settingsIssue, pr.settingsFix?.fix); if (pr.settingsFix?.own) results[results.length - 1].own = true; }
{ const why = guardOff(cfg, stateDir); line(why ? "warn" : true, "problem reports", why ?? "only you can post one: sessions are kept from posting to APAD's page on GitHub themselves"); } // D123 (o)
if (pr.statusLineBlocked) line("warn", "usage", `usage numbers unavailable: ${pr.statusLineBlocked}`);
if (pr.configDirIssue) line(false, "login dir", pr.configDirIssue, existsSync(cfg.configDir) ? "helper-settings" : "claude-config-dir");
// R14: Claude HUD (status bar with your usage) — file reads only; the fix opens its own dialog in the portal
{ const hp = probeHud({ cfgDir: claudeDir(cfg), apadDir: APAD_DIR, stateDir: W.state, claudeUsable: ["ok", "rejects-flags"].includes(pr.state) });
  if (hp.state !== "wait") line(hp.state === "ok" ? true : "warn", "claude hud", hp.text, hp.state === "ok" || (hp.fix && pr.settingsIssue) ? undefined : "hud", true); } // the settings file nobody can read has its button in the line above
const gitSaid = await asked.git, pb = playbookDir(), pbOk = existsSync(join(pb, "bin", "new-project"));
// the name and e-mail git holds, null = not asked. One program, one row: a git late with either answer is slow, and nothing is said about the names
const identity = async (dir: string) => { if (!gitSaid || gitSaid.late || !existsSync(join(dir, ".git"))) return null; const r = await Promise.all(["user.email", "user.name"].map((k) => run([git!, "-C", dir, "config", "--get", k]))); return { id: r.every((x) => x.out), late: r.some((x) => x.late) }; };
const [pbId, apadId] = await Promise.all([pbOk ? identity(pb) : null, identity(APAD_DIR)]), gitLate = gitSaid?.late || pbId?.late || apadId?.late;
// R11: git is optional — without it new projects are plain folders and there is no project status
if (gitLate) slow("git", SLOW, true);
else line(git ? true : "warn", "git", gitSaid ? gitSaid.out : `not installed: new projects become plain folders without version history, and there is no project status${WINOS ? " — Git for Windows also gives Claude Code its Git Bash" : " — install it with your system's software center"}`, !git && WINOS ? "task:install-git" : undefined, true);
const ghSaid = await asked.gh;
if (!ghSaid) line("warn", "gh", "not installed: needed for private copies of your projects, private notes and publishing on GitHub", WINOS ? "task:install-gh" : undefined, true);
else if (ghSaid.late) slow("gh", SLOW, true);
else { const ghOk = ghSaid.ok; line(ghOk ? true : "warn", "gh", ghOk ? "signed in" : "not signed in: needed for private copies of your projects, private notes and publishing on GitHub", ghOk ? undefined : "task:gh-login", true); }
// D105: the playbook's tools are Python scripts that sessions run all the time — no longer optional
{ const said = await asked.python, py = said.map((r) => (r.ok ? versionIn(r.said) : null)).find(Boolean), canInstall = WINOS || process.platform === "linux", tried = existsSync(pythonAutoMarker(stateDir));
  if (!py && said.some((r) => r.late)) slow("python");
  else line(py ? true : "warn", "python", py ? `Python ${py}` : `not installed: the playbook's tools that sessions run need Python ${PY_MIN_TEXT} or newer.${!canInstall ? " Install it with your system's own installer." : tried ? " APAD's own install did not finish; Install Python tries again." : " APAD installs it by itself when this computer is online; Install Python does it now."}`, !py && canInstall ? "task:install-python" : undefined); }
// a copy without its history works for reading, but is not "all good": said as a warning with its way out (UX-02)
if (pbOk && !existsSync(join(pb, ".git"))) line("warn", "playbook", "read-only: this copy came without its history, so its lessons can be read and followed, but new ones cannot be saved or shared. Update APAD, or copy a whole APAD folder that has the full playbook", "form:update");
else line(pbOk, "playbook", pbOk ? "in place" : playbookMissingMsg(), pbOk ? undefined : existsSync(join(APAD_DIR, ".git")) ? "task:playbook-fetch" : undefined);
if (pbId && !gitLate) {
  // commits to the playbook (projects distilling lessons, the sync session) need an identity
  const { id } = pbId;
  line(id ? true : "warn", "git id", id ? "set for saving playbook lessons" : "no name and e-mail for saving playbook lessons yet: lessons, and the updates of projects' rules files, cannot be saved", id ? undefined : "form:git-identity:playbook");
}
if (apadId && !gitLate) { // APAD's own commits (recording the playbook version)
  const { id } = apadId;
  line(id ? true : "warn", "git id", id ? "set for saving changes to APAD itself" : "no name and e-mail for saving changes to APAD itself (developers only)", id ? undefined : "form:git-identity:apad", true);
}
// QG-17: offer the guided helper only when it can run (a working Claude Code); else the Settings form
const fixCfg = pr.state === "ok" ? "helper" : "form:settings";
if (cfg.errors.length) line(false, "config", `${cfgName}: ${cfg.errors.join("; ")}`, fixCfg);
// a projects folder that is gone has a line and a button of its own; one APAD makes with the first new project is no fault
const GONE = /: projects folder not found: (.+) — /, gone = cfg.warnings.flatMap((w) => GONE.exec(w)?.[1] ?? []), NO_CLAUDE = /: command `.*` not found — sessions cannot start/, // the line "claude" above says it, with its button: not a second fault
  other = cfg.warnings.filter((w) => !GONE.test(w) && !(pr.state === "missing" && NO_CLAUDE.test(w)));
if (!cfg.errors.length) line(other.length ? "warn" : true, "config", `${cfgName}${other.length ? ": " + other.join("; ") : other.length + gone.length < cfg.warnings.length ? " readable" : " valid"}`, other.length ? fixCfg : undefined, other.every((w) => / does not exist yet — /.test(w)));
for (const f of gone) line("warn", "projects", `projects folder not found: ${f}`, `folder:${f}`);
const roots = cfg.roots.map((r) => { try { const n = readdirSync(r).filter((x) => !x.startsWith(".")).length; return `${r.replace(process.env.HOME ?? "\0", "~")} (${n} project${n === 1 ? "" : "s"})`; } catch { return `${r} (missing)`; } });
if (cfg.roots.length || !gone.length) line(cfg.roots.length ? true : "warn", "projects", roots.join(", ") || "no usable projects folder");
const state = W.state, personal = W.personal;
// D60: it never creates a folder (APAD's start does); a missing one counts when the folder that would hold it takes
// new files. A real write probe (os.canWriteIn): fs.access cannot see a Windows deny ACL
if (canWriteIn(existsSync(state) ? state : existsSync(personal) ? personal : APAD_DIR)) line(true, "state", "APAD can save your settings and sessions in its private folder");
else { line(false, "state", "APAD cannot save your settings and sessions: its private folder (PERSONAL, inside the APAD folder) cannot be written (a read-only drive? copy the APAD folder to a place where you can save files)"); }
// R11: can this drive keep the sign-in token and settings private? (FAT/exFAT sticks cannot, on either system)
{
  const privPaths = [...new Set([personal, cfgPath, state])].filter((p) => existsSync(p));
  const priv = privacyReport(APAD_DIR, privPaths), fsT = priv.fsType;
  if (fsT && NO_PERMISSIONS_FS.has(fsT)) line("warn", "secrets", `this drive (${fsT === "fuseblk" ? "a Windows-formatted drive" : fsT}) cannot keep files private: anyone using this computer could read APAD's PERSONAL folder (sign-in link, settings, sessions). Keep this APAD folder on the computer's own drive if others use it.`);
  else {
    const leaks = privPaths.flatMap((p, i) => (priv.others[i] ?? []).map((w) => `${p === personal ? "PERSONAL" : p === state ? "PERSONAL/state" : cfgName}: ${w}`));
    line(leaks.length ? "warn" : true, "secrets", leaks.length ? `other users of this computer can open APAD's private files (${leaks.join("; ")}) — APAD makes them private again at its next start` : "only you can open APAD's private folder (settings, sign-in, sessions)");
  }
}
if (JSON_OUT) { console.log(JSON.stringify({ problems, results, runtime: runtimeReport })); process.exit(0); }
const failed = results.some((r) => r.ok === false), stuck = pr.state === "hangs" ? "Claude Code is slow to answer" : "";
console.log(problems ? `doctor: ${problems} problem(s) — ${[stuck, failed && "fix the FAIL lines above (or use Check APAD in the portal's APAD menu)"].filter(Boolean).join("; ")}` : "doctor: OK — ready");
process.exit(problems ? 1 : 0);
