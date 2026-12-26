// APAD config: tolerant parser for APAD.config.md (format: see APAD.config.example.md).
// `## Heading` opens a section; `- key: value` bullets set keys; everything else is ignored.
import { protect, replaceFile } from "./os";
import { SECRET_SHAPES, tail4 } from "./redact";
import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { APAD_DIR, checkWrite, PERSONAL_NAME, where } from "./layout";
import { inside, key, real } from "./paths";

export { APAD_DIR };

export interface Config {
  source: string | null; // config file used, null = defaults
  errors: string[]; // fatal: refuse to start
  warnings: string[]; // shown at start + in the portal
  bind: string;
  port: number;
  accessToken: string; // "" = generate into PERSONAL/state/token
  roots: string[]; // absolute
  newProjectsRoots: string[]; // where "New project" may create folders (each must be a root)
  command: string[]; // argv
  apiKey: string;
  oauthToken: string; // portable subscription sign-in (claude setup-token) → CLAUDE_CODE_OAUTH_TOKEN
  configDir: string;
  scrollbackBytes: number;
  playbookSync: "notify" | "auto";
  /** D90: the Update page also takes pre-releases (versions not checked on Windows). */
  updatePrereleases: boolean;
  /** D95-D97 (default on): Remote Control at session start, the name it shows, the git check, other sessions on the project */
  remoteControl: boolean; deviceName: string; gitCheck: boolean; parallelCheck: boolean;
  /** D111 (default on): the open portal pages play a short sound when a session's Claude Code finishes its turn */
  doneSound: boolean;
  /** D124: APAD makes the safe updates of the projects' rules files by itself (default yes) */
  updateRules: boolean;
  /** D132: private copies of the projects on the user's GitHub; null = never answered (off) */
  projectBackup: boolean | null;
  /** D138: the pages Claude publishes are also sent to the user's private GitHub repository (yes), or only kept here (no); null = never answered */
  artifactCopies: boolean | null;
  /** D134: guardrails in every project (yes), only in those made with APAD (new), in none (no); null = never answered, as `new` */
  projectGate: "yes" | "new" | "no" | null;
  /** D135: the user's Penpot, where the mockups go; no token = nothing goes */
  penpotUrl: string; penpotToken: string;
  playbookSyncMinHours: number;
}

/** `~` = home, relative = from the APAD folder. A relative value whose first segment is `state` (an old
 *  folder's `config_dir: state/claude`) means the state folder wherever it is now (D60: `PERSONAL/state`, or the
 *  root `state/` until it moves) — the owner's file is not rewritten. */
export function resolvePath(p: string, base = APAD_DIR): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return resolve(homedir(), p.slice(2));
  const segs = p.split(/[\\/]+/);
  if (!isAbsolute(p) && base === APAD_DIR && segs.length && key(segs[0]) === key("state")) return resolve(where().state, ...segs.slice(1));
  const abs = isAbsolute(p) ? resolve(p) : resolve(base, p);
  // the old place written any other way (`./state/claude`, the absolute path) follows the state folder too — else an
  // old folder's Claude login would look signed out after the move and a fresh one would appear next to the program
  const rs = join(APAD_DIR, "state");
  if (key(abs) === key(rs) || inside(abs, rs)) { const w = where(); if (!w.legacyState) return join(w.state, relative(rs, abs)); }
  return abs;
}

/** D60: a Claude login folder inside the APAD folder must be inside PERSONAL/ (else it would travel with the
 *  program, and an update could replace it). The state folder counts as PERSONAL (an old folder's `state/claude`). */
export const LOGIN_DIR_RULE = "The Claude login folder must be inside the PERSONAL folder or outside the APAD folder.";
export function loginDirMisplaced(dir: string, apad = APAD_DIR): boolean {
  const r = real(dir) ?? resolve(dir), root = real(apad) ?? apad;
  if (!inside(r, root)) return false;
  const w = where(apad), ok = [join(root, PERSONAL_NAME), real(w.state) ?? w.state];
  return !ok.some((x) => key(r) === key(x) || inside(r, x));
}

/** Minimal shell-like split: whitespace separates, '...' and "..." group. */
export function splitCommand(s: string): string[] {
  const out: string[] = [];
  let cur = "", q: string | null = null, any = false;
  for (const ch of s) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === "'" || ch === '"') { q = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (any || cur) out.push(cur); cur = ""; any = false; continue; }
    cur += ch;
  }
  if (any || cur) out.push(cur);
  return out;
}

function clean(v: string): string {
  v = v.trim();
  // strip surrounding backticks/quotes the user may add for readability
  // — but not `"a b" "c d"` (two quoted words: the quotes belong to the value, e.g. a command with spaces)
  const m = v.match(/^(`|"|')(.*)\1$/);
  return m && !m[2].includes(m[1]) ? m[2] : v;
}

export interface Entry { v: string; line: number }

/** Parse the markdown into { "section.key": [{v, line}...] } (lowercased names). */
// Known keys per section (QC-11: anything else is reported, with the closest match).
export const KNOWN: Record<string, string[]> = {
  portal: ["bind", "port", "access_token", "scrollback_bytes", "update_prereleases", "device_name", "done_sound"], projects: ["root", "new_projects_root", "project_git_check", "parallel_check", "project_gate"],
  claude: ["command", "api_key", "oauth_token", "config_dir", "remote_control"], github: ["user", "token", "project_backup", "artifact_copies"], playbook: ["playbook_sync", "playbook_sync_min_hours", "update_rules"],
  penpot: ["penpot_url", "penpot_token"],
};
const ALL_KEYS = Object.values(KNOWN).flat();
/** Key names that hold a secret in some section (D60): their values are never quoted in a warning or shown. */
const SECRET_NAMES = new Set(["oauth_token", "api_key", "access_token", "token", "penpot_token"]);
function closest(k: string): string | null {
  const d = (a: string, b: string) => { const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) m[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return m[a.length][b.length]; };
  let best: string | null = null, bd = 3;
  for (const c of ALL_KEYS) { const x = d(k, c); if (x < bd) { bd = x; best = c; } }
  return best;
}

/** Parse the markdown into { "section.key": [{v, line}...] } (lowercased names). Problems the parser can
 *  see (unknown keys, bullets without a colon, trailing comments) go to `notes` as line-numbered warnings. */
export function parseConfigText(text: string, notes: string[] = [], name = "config"): Map<string, Entry[]> {
  const kv = new Map<string, Entry[]>();
  let section = "";
  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.trim(), at = `${name} line ${idx + 1}`;
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) { section = h[1].trim().toLowerCase(); return; }
    const b = line.match(/^[-*+]\s+([A-Za-z0-9_.-]+)\s*:\s?(.*)$/);
    if (!b) {
      const nc = line.match(/^[-*+]\s+([A-Za-z_][A-Za-z0-9_.-]*)\s+(\S.*)$/);
      if (nc && ALL_KEYS.includes(nc[1].toLowerCase())) notes.push(SECRET_NAMES.has(nc[1].toLowerCase()) // D60: a secret's value is never repeated (logs, portal, helper)
        ? `${at}: "- ${nc[1]} …" has no colon — write "- ${nc[1]}: " followed by the value (ignored until then)`
        : `${at}: "- ${nc[1]} ${nc[2]}" has no colon — write "- ${nc[1]}: ${nc[2]}" (ignored until then)`);
      return;
    }
    const k = b[1].toLowerCase();
    if (!ALL_KEYS.includes(k)) { const c = closest(k); notes.push(`${at}: unknown key "${b[1]}"${c ? ` — did you mean "${c}"?` : ""} (ignored)`); }
    let v = b[2];
    const cm = v.match(/^(.*?)\s+#\s.*$/);
    if (cm && !/^["'`]/.test(v.trim())) { notes.push(SECRET_NAMES.has(k) || !ALL_KEYS.includes(k) ? `${at}: trailing comment removed — put notes on their own line starting with >` : `${at}: trailing comment removed ("${v.slice(cm[1].length).trim()}") — put notes on their own line starting with >`); v = cm[1]; }
    const key = `${section}.${k}`;
    if (!kv.has(key)) kv.set(key, []);
    kv.get(key)!.push({ v: clean(v), line: idx + 1 });
  });
  return kv;
}

/** The secrets an APAD with this state folder and settings file holds: hidden by their value in text shown from its log. */
export function knownSecrets(state: string, config: string): string[] {
  const read = (f: string) => { try { return readFileSync(f, "utf8").trim(); } catch { return ""; } }, v = [read(join(state, "token"))];
  try { const c = loadConfig(config); v.push(c.accessToken, c.apiKey, c.oauthToken, ...(parseConfigText(read(config)).get("github.token") ?? []).map((e) => e.v)); } catch {}
  return v;
}

/** Load + validate. Problems the user must fix go to `errors` (server refuses to start, one line
 *  each); doubtful-but-usable values go to `warnings` (printed at start + shown in the portal).
 *  Blank values mean "default" (documented); written values never silently fall back. */
export function loadConfig(file?: string | null): Config {
  // null = no file at all (safe mode); undefined = the folder's own settings (PERSONAL/APAD.config.md, D60)
  const path = file === null ? "" : file ?? where().config;
  const present = !!path && existsSync(path);
  const name = present ? basename(path) : "config";
  const errors: string[] = [], warnings: string[] = [];
  let text = "";
  if (present) {
    try {
      const buf = readFileSync(path);
      // the config may hold an api_key/token: keep it private, quietly (QC-10)
      try { if (statSync(path).mode & 0o077) chmodSync(path, 0o600); } catch {}
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
      catch { text = buf.toString("utf8"); const bad = text.split(/\r?\n/).findIndex((l) => l.includes("\uFFFD")); warnings.push(`${name} line ${bad + 1}: contains bytes that are not UTF-8 text (save the file as UTF-8)`); }
    } catch (e) { errors.push(`cannot read ${name} (${(e as any).code === "EACCES" ? "permission denied" : (e as any).code ?? (e as Error).message})`); }
  }
  const kv = present ? parseConfigText(text, warnings, name) : new Map<string, Entry[]>();
  const at = (e: Entry) => `${name} line ${e.line}`;
  // key lookup: exact section.key, else the key in any section (tolerant of renamed headings)
  const all = (key: string, section: string): Entry[] => {
    const exact = kv.get(`${section}.${key}`);
    if (exact) return exact;
    const out: Entry[] = [];
    for (const [k, v] of kv) if (k.endsWith(`.${key}`)) out.push(...v);
    return out;
  };
  // QE-12: single-valued keys — every occurrence is validated (below), duplicates are reported, the LAST one wins
  const MULTI = new Set(["root", "new_projects_root"]);
  // R11 (one folder, both systems): a path written for the OTHER system is skipped here, so one config can list
  // the Linux and the Windows places side by side (e.g. "root: ~/Projects" and "root: D:\\Projects")
  const PATH_KEYS = new Set(["root", "new_projects_root", "config_dir", "command"]);
  const forOtherOs = (key: string, v: string) => PATH_KEYS.has(key) && (process.platform === "win32" ? /^\/(?!\/)/.test(v) : /^[A-Za-z]:[\\/]|^\\\\/.test(v.replace(/^["']/, "")));
  const allHere = (key: string, section: string) => all(key, section).filter((e) => !e.v || !forOtherOs(key, e.v));
  const one = (key: string, section: string): Entry | null => {
    const set = allHere(key, section).filter((e) => e.v);
    if (set.length > 1 && !MULTI.has(key)) warnings.push(`${name} lines ${set.map((e) => e.line).join(", ")}: ${key} is set ${set.length} times — the last one (line ${set[set.length - 1].line}) is used`);
    return set[set.length - 1] ?? null;
  };
  const each = (key: string, section: string, check: (e: Entry) => string | null) => { for (const e of all(key, section).filter((x) => x.v)) { const m = check(e); if (m) errors.push(`${at(e)}: ${m}`); } };
  each("port", "portal", (e) => (/^\d+$/.test(e.v) && Number(e.v) <= 65535 ? null : `port "${e.v}" is not a number from 0 to 65535`));
  each("bind", "portal", (e) => (isIP(e.v) || e.v === "localhost" ? null : `bind "${e.v}" is not an IP address (use 127.0.0.1 for this computer only)`));
  each("scrollback_bytes", "portal", (e) => (/^\d+$/.test(e.v) && Number(e.v) >= 4096 && Number(e.v) <= 256 * 1024 * 1024 ? null : `scrollback_bytes "${e.v}" must be a number from 4096 to 268435456`));
  each("update_prereleases", "portal", (e) => (e.v === "yes" || e.v === "no" ? null : `update_prereleases "${e.v}" must be yes or no`));
  for (const [k, sec] of [["remote_control", "claude"], ["project_git_check", "projects"], ["parallel_check", "projects"], ["done_sound", "portal"], ["update_rules", "playbook"], ["project_backup", "github"], ["artifact_copies", "github"]]) each(k, sec, (e) => (e.v === "yes" || e.v === "no" ? null : `${k} "${e.v}" must be yes or no`));
  each("project_gate", "projects", (e) => (/^(yes|new|no)$/.test(e.v) ? null : `project_gate "${e.v}" must be yes, new or no`));
  each("device_name", "portal", (e) => (e.v.length <= 40 && !/[\x00-\x1f\x7f]/.test(e.v) ? null : `device_name must be at most 40 characters, without control characters`));
  each("penpot_url", "penpot", (e) => { let u: URL | null = null; try { u = new URL(e.v); } catch {} return u && !u.search && !u.hash && !u.username && (u.protocol === "https:" || (u.protocol === "http:" && /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|[^.]+$|.*\.(local|lan|home\.arpa)$)/.test(u.hostname))) ? null : "penpot_url must be the address of a Penpot that starts with https:// (http:// only in your own network)"; });
  each("playbook_sync", "playbook", (e) => (e.v === "notify" || e.v === "auto" ? null : `playbook_sync "${e.v}" must be notify or auto`));
  each("playbook_sync_min_hours", "playbook", (e) => { const n = Number(e.v); return Number.isFinite(n) && n > 0 && n <= 24 * 365 ? null : `playbook_sync_min_hours "${e.v}" must be a positive number of hours`; });

  let port = 7717;
  const pe = one("port", "portal");
  if (pe) {
    const n = /^\d+$/.test(pe.v) ? Number(pe.v) : NaN;
    if (Number.isInteger(n) && n >= 0 && n <= 65535) port = n;
    // invalid values reported by each() above
  }
  let bind = "127.0.0.1";
  const be = one("bind", "portal");
  if (be) {
    if (isIP(be.v)) bind = be.v;
    else if (be.v === "localhost") bind = "127.0.0.1"; // QC-12: one well-defined loopback address (localhost may resolve to ::1 only)
    // invalid values reported by each() above
  }
  const te = one("access_token", "portal");
  const accessToken = te?.v ?? "";
  // a short token could be guessed by another program on this computer, too (the server has no attempt limit)
  if (te && te.v && te.v.length < 16) errors.push(`${at(te)}: access_token is only ${te.v.length} characters; at least 16 are required (or leave it blank and APAD makes one)`);
  let scrollbackBytes = 2 * 1024 * 1024;
  const se = one("scrollback_bytes", "portal");
  if (se) {
    const n = /^\d+$/.test(se.v) ? Number(se.v) : NaN;
    if (n >= 4096 && n <= 256 * 1024 * 1024) scrollbackBytes = n;
    // invalid values reported by each() above
  }
  const rootEntries = allHere("root", "projects");
  const roots: string[] = [];
  const notYet: { r: string; e: (typeof rootEntries)[number] }[] = [];
  for (const e of rootEntries) {
    if (!e.v) { warnings.push(`${at(e)}: an empty projects folder line is ignored`); continue; }
    const r = resolvePath(e.v);
    let st;
    try { st = statSync(r); } catch { // D87: not there yet but the folder it goes in is — kept for New project, which makes it
      let parentOk = false; try { parentOk = statSync(dirname(r)).isDirectory(); } catch {}
      if (parentOk) notYet.push({ r, e }); else warnings.push(`${at(e)}: projects folder not found: ${e.v} — change or remove it in APAD menu → Settings`);
      continue; }
    if (!st.isDirectory()) { warnings.push(`${at(e)}: the projects folder ${e.v} is not a folder — change or remove it in APAD menu → Settings`); continue; }
    try { readdirSync(r); } catch { warnings.push(`${at(e)}: the projects folder ${e.v} cannot be read — change or remove it in APAD menu → Settings`); continue; } // empty is fine (QC-14)
    roots.push(r);
  }
  if (!rootEntries.some((e) => e.v)) roots.push(resolvePath("~/Projects"));
  const ce = one("command", "claude");
  const command = splitCommand(ce?.v ?? "claude");
  if (!command.length) errors.push(`${ce ? at(ce) : name}: command is empty`);
  // QB-11: the command must be Claude Code (or a wrapper accepting its flags: --settings, --session-id, …)
  else if (!(command[0].includes("/") ? existsSync(resolvePath(command[0])) : Bun.which(command[0]))) warnings.push(`${ce ? at(ce) : name}: command \`${command[0]}\` not found — sessions cannot start (APAD menu → Check APAD can install Claude Code; the command itself is in APAD menu → Settings)`);
  // new_projects_root may repeat; each must be one of the roots or new projects would not be listed
  const newProjectsRoots: string[] = [];
  const samePathHere = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
  // D87: a listed projects folder that does not exist yet becomes a root when New project would use it — named as
  // new_projects_root, or the first one when no other root is usable (a fresh computer whose settings say ~/Projects)
  const npHere = allHere("new_projects_root", "projects").filter((e) => e.v).map((e) => resolvePath(e.v));
  for (const n of notYet) {
    const wanted = npHere.length ? npHere.some((x) => samePathHere(x, n.r)) : !roots.length && n === notYet[0];
    if (wanted) { roots.push(n.r); if (!samePathHere(n.r, resolvePath("~/Projects"))) warnings.push(`${at(n.e)}: the projects folder ${n.e.v} does not exist yet — APAD makes it with your first new project (or change it in APAD menu → Settings)`); }
    else warnings.push(`${at(n.e)}: projects folder not found: ${n.e.v} — change or remove it in APAD menu → Settings`);
  }
  if (rootEntries.some((e) => e.v) && !roots.length) warnings.push("none of your projects folders can be used — choose one in APAD menu → Settings");
  for (const e of allHere("new_projects_root", "projects")) {
    if (!e.v) continue;
    const r = resolvePath(e.v);
    if (!roots.some((x) => (process.platform === "win32" ? x.toLowerCase() === r.toLowerCase() : x === r))) { warnings.push(`${at(e)}: the folder for new projects ${e.v} is not one of your projects folders, so "New project" does not offer it — change or remove it in APAD menu → Settings`); continue; }
    newProjectsRoots.push(r);
  }
  if (!allHere("new_projects_root", "projects").some((e) => e.v) && roots[0]) newProjectsRoots.push(roots[0]);
  const cd = one("config_dir", "claude");
  if (cd && loginDirMisplaced(resolvePath(cd.v))) warnings.push(`${at(cd)}: config_dir ${cd.v} — ${LOGIN_DIR_RULE}`);
  const ak = one("api_key", "claude"), ot = one("oauth_token", "claude");
  // an API key outranks the subscription token in Claude Code and would bill per token: never both
  if (ak && ot) errors.push(`${at(ot)}: oauth_token and api_key (line ${ak.line}) are both set — Claude Code would use the API key and bill per token; keep only one (APAD menu → Sign-in & secrets)`);
  if (ot && /\s/.test(ot.v)) errors.push(`${at(ot)}: oauth_token contains spaces — paste the token exactly as printed`);
  let playbookSync: "notify" | "auto" = "notify";
  const ps = one("playbook_sync", "playbook");
  if (ps && (ps.v === "notify" || ps.v === "auto")) playbookSync = ps.v;
  const updatePrereleases = one("update_prereleases", "portal")?.v === "yes";
  const remoteControl = one("remote_control", "claude")?.v !== "no", gitCheck = one("project_git_check", "projects")?.v !== "no", parallelCheck = one("parallel_check", "projects")?.v !== "no";
  const doneSound = one("done_sound", "portal")?.v !== "no", updateRules = one("update_rules", "playbook")?.v !== "no", pb = one("project_backup", "github")?.v, projectBackup = pb === "yes" ? true : pb === "no" ? false : null, ac = one("artifact_copies", "github")?.v, artifactCopies = ac === "yes" ? true : ac === "no" ? false : null, pg = one("project_gate", "projects")?.v, projectGate = pg === "yes" || pg === "new" || pg === "no" ? pg : null;
  const dn = one("device_name", "portal")?.v ?? "", deviceName = dn.length <= 40 && !/[\x00-\x1f\x7f]/.test(dn) ? dn : "";
  let playbookSyncMinHours = 12;
  const ph = one("playbook_sync_min_hours", "playbook");
  if (ph) { const n = Number(ph.v); if (Number.isFinite(n) && n > 0 && n <= 24 * 365) playbookSyncMinHours = n; }
  return {
    source: present ? path : null, errors, warnings,
    bind, port, accessToken,
    roots,
    newProjectsRoots,
    command,
    apiKey: ak?.v ?? "",
    oauthToken: ot?.v ?? "",
    configDir: cd ? resolvePath(cd.v) : "",
    scrollbackBytes, playbookSync, playbookSyncMinHours, updatePrereleases, remoteControl, deviceName, gitCheck, parallelCheck, doneSound, updateRules, projectBackup, artifactCopies, projectGate,
    penpotUrl: (one("penpot_url", "penpot")?.v || "https://design.penpot.app").replace(/\/+$/, ""), penpotToken: one("penpot_token", "penpot")?.v ?? "",
  };
}

/** Keys that only take effect after a restart (the listener and the token); the rest hot-reload. */
export const RESTART_KEYS = ["bind", "port", "accessToken"] as const;
export const HOT_KEYS = ["roots", "newProjectsRoots", "command", "apiKey", "oauthToken", "configDir", "scrollbackBytes", "playbookSync", "playbookSyncMinHours", "updatePrereleases", "remoteControl", "deviceName", "gitCheck", "parallelCheck", "doneSound", "updateRules", "projectBackup", "artifactCopies", "projectGate", "penpotUrl", "penpotToken"] as const;

// ---- writing single values in place (R10 secrets form, helper's `config set`) ----
/** Secret keys: only the portal form writes them; values are never shown back (last 4 characters at most). */
export const SECRET_KEYS: Record<string, { section: string; key: string }> = {
  oauth_token: { section: "Claude", key: "oauth_token" }, api_key: { section: "Claude", key: "api_key" },
  github_token: { section: "GitHub", key: "token" }, access_token: { section: "Portal", key: "access_token" },
  penpot_token: { section: "Penpot", key: "penpot_token" },
};
const SECTION_OF: Record<string, string> = { bind: "Portal", port: "Portal", access_token: "Portal", scrollback_bytes: "Portal", update_prereleases: "Portal", device_name: "Portal", done_sound: "Portal", root: "Projects", new_projects_root: "Projects", project_git_check: "Projects", parallel_check: "Projects", remote_control: "Claude",
  command: "Claude", api_key: "Claude", oauth_token: "Claude", config_dir: "Claude", user: "GitHub", token: "GitHub", playbook_sync: "Playbook", playbook_sync_min_hours: "Playbook", update_rules: "Playbook", project_backup: "GitHub", artifact_copies: "GitHub", project_gate: "Projects", penpot_url: "Penpot", penpot_token: "Penpot" };

/** Set `- key: value` lines of one key in place (several values = repeated lines, e.g. root); null = blank.
 *  Notes, order and every other line are kept; a missing key/section is appended. File mode 600. */
export function setConfigValues(path: string, key: string, values: string[] | null, section = SECTION_OF[key], makePrivate = true) {
  let text = "";
  try { text = readFileSync(path, "utf8"); } catch { text = "# APAD config\nWritten by APAD. Format: `- key: value` bullets under headings; lines starting with > are notes.\n"; }
  const lines = text.split("\n"), keyRe = new RegExp(`^\\s*[-*+]\\s+${key}\\s*:`, "i");
  let sec = "", first = -1; const hits: number[] = [];
  lines.forEach((l, i) => { const h = l.match(/^#{1,6}\s+(.*)$/); if (h) { sec = h[1].trim().toLowerCase(); return; } if (keyRe.test(l) && sec === section.toLowerCase()) { hits.push(i); if (first < 0) first = i; } });
  const newLines = (values && values.length ? values : [""]).map((v) => `- ${key}: ${v}`.trimEnd());
  if (first >= 0) { for (const i of hits.slice().reverse()) lines.splice(i, 1); lines.splice(first, 0, ...newLines); }
  else {
    const si = lines.findIndex((l) => new RegExp(`^#{1,6}\\s+${section}\\s*$`, "i").test(l));
    if (si >= 0) { let j = si + 1; while (j < lines.length && /^\s*[-*+]\s+\w/.test(lines[j])) j++; lines.splice(j, 0, ...newLines); }
    else { if (lines[lines.length - 1] !== "") lines.push(""); lines.push(`## ${section}`, ...newLines, ""); }
  }
  const tmp = path + ".apad-tmp";
  checkWrite(path, "settings"); checkWrite(tmp, "settings");
  writeFileSync(tmp, lines.join("\n"), { mode: 0o600 });
  replaceFile(tmp, path); if (makePrivate) protect(path, false); // Windows: owner-only ACL (R11); a scratch copy inside PERSONAL/ inherits it
}

/** The config with every secret value replaced by set/not set (+ last 4) — what a helper session may see.
 *  D60: masked when the key NAME is a secret key in any section, when the key is unknown (a misspelling)
 *  and the value has 16+ characters, or when the value has a secret's shape anywhere. */
export function redactedConfig(path: string): string {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch { return "(no settings saved yet — defaults are in use)"; }
  const shaped = (v: string) => SECRET_SHAPES.some((s) => new RegExp(s.re.source).test(v));
  return text.split("\n").map((l) => {
    if (/^#{1,6}\s+/.test(l)) return l;
    const m = l.match(/^(\s*[-*+]\s+([A-Za-z0-9_.-]+)\s*:)\s?(.*)$/);
    const nc = m ? null : l.match(/^\s*[-*+]\s+([A-Za-z_][A-Za-z0-9_.-]*)\s+\S/); // a bullet without its colon
    if (!m) return shaped(l) || (nc && SECRET_NAMES.has(nc[1].toLowerCase())) ? "(a line that looks like a secret — hidden)" : l;
    const k = m[2].toLowerCase(), v = clean(m[3]);
    if (!SECRET_NAMES.has(k) && !(!ALL_KEYS.includes(k) && v.length >= 16) && !shaped(v)) return l;
    return `${m[1]} ${v ? `(secret: set${tail4(v) ? `, ends …${tail4(v)}` : ""})` : "(secret: not set)"}`;
  }).join("\n");
}
