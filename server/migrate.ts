// Automatic move of an old APAD folder's personal files into PERSONAL/ (SPEC D60). Run ONLY by the
// launcher (`cli.ts open` / `start`), holding PERSONAL/launch/open.lock, and only when no server of this folder
// runs (old or new program): the server, a restart and the helper's subcommands never move anything.
// Every step is one rename with the precondition "source exists, target does not"; the only deletions are
// launcher/server scratch files and byte-identical copies. Nothing is copied, so nothing is ever half-written;
// an interruption leaves each item in one valid place (where() uses it there) and the next start continues.
//   M1 root state/ → PERSONAL/state (one rename; merged entry by entry when PERSONAL/state exists)
//   M2 root APAD.config.md → PERSONAL/APAD.config.md (same bytes: root copy removed; different: set aside)
//   M3 a `config_dir` inside the APAD folder outside PERSONAL → PERSONAL/claude, then the value
//   M4 loose copies of the settings in the root (reset backups, .apad-tmp, editor copies) → PERSONAL/backups
//   M5 anything moved → PERSONAL made private again (moved NTFS files keep their old ACL); report written
// Test hooks: APAD_TEST_MIGRATE_CRASH=<n> exits after step n (3 = after M3's rename, before its value);
// APAD_TEST_RENAME_FAIL=<name> (os.renameRetry) refuses renaming an entry of that name.
//   bun server/migrate.ts [DIR]   one run on DIR (tests), the report as JSON
import { existsSync, lstatSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CONFIG_NAME, ensurePersonal, PERSONAL_NAME, programList, setAside, stamp, where, WRITE_EXCEPTIONS } from "./layout";
import { parseConfigText, setConfigValues } from "./config";
import { protectTree, renameRetry, replaceFile } from "./os";
import { inside, key, real } from "./paths";

export interface Report {
  at: string;
  /** what moved into PERSONAL: "state", "settings", "Claude login folder", "<n> item(s) of the state folder" */
  moved: string[];
  /** two different copies: the one outside PERSONAL was kept in PERSONAL/backups/<stamp> */
  aside: ("settings" | "session data")[];
  /** loose copies of the settings found in the APAD folder and moved to PERSONAL/backups/<stamp> */
  strays: number;
  /** could not be moved yet (held open by another program): moved the next time APAD starts */
  pending: string[];
  /** QI-04: the old state folder was a link to this place outside the APAD folder; the link moved, the data stays there */
  linked?: string;
  /** the folder under PERSONAL/backups this run set things aside in (null = none) */
  backups: string | null;
  seen: boolean;
  /** written after a step that changed something; a run that stopped half-way is finished (and told) next time */
  partial?: boolean;
}
export const REPORT_NAME = "migration.json";

const VOLATILE = [/^apad\.pid$/, /^url$/, /^last-port$/, /^open\.lock$/, /^bun\.lock$/, /^bun-offer$/, /^launch-message\.html$/, /^\.w-/, /\.tmp$/, /^settings-check-.*\.md$/];
/** set aside without telling the user: history that is rebuilt anyway, or only diagnostic */
const QUIET = (rel: string) => /^state\/(usage(\/|$)|usage-account\.json$|server\.log$)/.test(rel);
const STRAY = [/^APAD\.config(?!\.example\.md$)/i, /^\.APAD\.config.*\.swp$/i, /^#APAD\.config.*#$/i];
const NOT_A_FOLDER = /^(state|PERSONAL)\.not-a-folder-/i;

const lexists = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };
const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p: string) => { try { return lstatSync(p).isFile(); } catch { return false; } };
const isRealDir = (p: string) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
const same = (a: string, b: string) => { try { return readFileSync(a).equals(readFileSync(b)); } catch { return false; } };
const crashAfter = (n: number) => { if (Number(process.env.APAD_TEST_MIGRATE_CRASH) === n) process.exit(97); };

export function readReport(dir: string): Report | null {
  try { return JSON.parse(readFileSync(join(dir, PERSONAL_NAME, REPORT_NAME), "utf8")); } catch { return null; }
}
export function writeReport(dir: string, r: Report) {
  const f = join(dir, PERSONAL_NAME, REPORT_NAME), t = `${f}.${process.pid}.tmp`;
  writeFileSync(t, JSON.stringify(r, null, 1) + "\n", { mode: 0o600 }); replaceFile(t, f);
}

/** One migration run on the APAD folder `dir` (PERSONAL/ must exist: ensurePersonal first). Never throws for a
 *  single item: what cannot move now is listed in `pending` and stays usable where it is. */
export function migrateLegacy(dir: string): Report {
  const P = join(dir, PERSONAL_NAME);
  // a run that stopped half-way (crash, power cut): what it already moved is still to be told, its backups folder reused
  const prev = readReport(dir), carry = prev?.partial ? prev : null;
  const st = carry?.backups ? basename(carry.backups) : stamp();
  const moved: string[] = [...(carry?.moved ?? [])], aside: Report["aside"] = [...(carry?.aside ?? [])], pending: string[] = [];
  let strays = carry?.strays ?? 0, usedBackups = !!carry?.backups, changed = false, linked = carry?.linked;
  const report = (partial: boolean): Report => ({ at: new Date().toISOString(), moved, aside, strays, pending: partial ? [] : pending, backups: usedBackups ? `${PERSONAL_NAME}/backups/${st}` : null, seen: false, ...(linked ? { linked } : {}), ...(partial ? { partial } : {}) });
  let savedAt = -1; const step = () => { if (changed && savedAt !== moved.length + aside.length + strays + (usedBackups ? 1 : 0)) { savedAt = moved.length + aside.length + strays + (usedBackups ? 1 : 0); writeReport(dir, report(true)); } };
  const putAside = (p: string, sub = "") => { const to = setAside(dir, p, st, sub); if (to) { usedBackups = true; changed = true; } return to; };

  // ---- M1 state ----
  const rState = join(dir, "state"), pState = join(P, "state");
  if (isDir(rState)) {
    if (!lexists(pState)) {
      // a link is moved as a link (never followed, never copied): where it leads outside the APAD folder, the owner is told
      let out: string | undefined; try { if (lstatSync(rState).isSymbolicLink()) { const t = real(rState), r0 = real(dir) ?? dir; if (t && key(t) !== key(r0) && !inside(t, r0)) out = t; } } catch {}
      try { renameRetry(rState, pState); moved.push("state"); changed = true; if (out) linked = out; } catch { pending.push("state"); }
    } else if (isDir(pState)) {
      let n = 0, quietOnly = true, anyAside = false;
      const merge = (src: string, dst: string, rel: string) => {
        let names: string[] = []; try { names = readdirSync(src); } catch { pending.push(rel); return; }
        for (const name of names) {
          const s = join(src, name), d = join(dst, name), r = `${rel}/${name}`;
          if (!isDir(s) && VOLATILE.some((re) => re.test(name))) { try { rmSync(s, { force: true }); changed = true; } catch { pending.push(r); } continue; }
          if (!lexists(d)) { try { renameRetry(s, d); n++; changed = true; } catch { pending.push(r); } continue; }
          if (isRealDir(s) && isDir(d)) { merge(s, d, r); continue; } // a link is moved or set aside as a link, never followed
          if (isFile(s) && isFile(d) && same(s, d)) { try { rmSync(s); changed = true; } catch { pending.push(r); } continue; }
          if (putAside(s, dirname(r))) { anyAside = true; if (!QUIET(r)) quietOnly = false; } else pending.push(r);
        }
        try { rmdirSync(src); } catch {} // still holds what could not move: kept, tried again next time
      };
      merge(rState, pState, "state");
      if (n) moved.push(`${n} item(s) of the state folder`);
      if (anyAside && !quietOnly) aside.push("session data");
    }
  }
  step(); crashAfter(1);

  // ---- M2 settings ----
  const rCfg = join(dir, CONFIG_NAME), pCfg = join(P, CONFIG_NAME);
  if (isFile(rCfg)) {
    if (!lexists(pCfg)) { try { renameRetry(rCfg, pCfg); moved.push("settings"); changed = true; } catch { pending.push("settings"); } }
    else if (same(rCfg, pCfg)) { try { rmSync(rCfg); changed = true; } catch { pending.push("settings"); } }
    else if (putAside(rCfg)) aside.push("settings"); else pending.push("settings");
  }
  step(); crashAfter(2);

  // ---- M3 a Claude login folder inside the APAD folder but outside PERSONAL, every start ----
  try { if (m3(dir, P, st)) { moved.push("Claude login folder"); changed = true; } } catch { pending.push("Claude login folder"); }
  step(); crashAfter(3);

  // ---- M4 loose copies of the settings (and set-aside non-folders) in the root, every start ----
  const legacyCfg = where.fresh(dir).legacyConfig;
  let names: string[] = []; try { names = readdirSync(dir); } catch {}
  for (const n of names) {
    const p = join(dir, n);
    if (key(n) === key(CONFIG_NAME) && legacyCfg) continue; // still the one in use (M2 pending)
    if (STRAY.some((re) => re.test(n))) { if (putAside(p)) strays++; else pending.push(n); }
    else if (NOT_A_FOLDER.test(n) || (n === "state" && lexists(p) && !isDir(p))) { if (!putAside(p)) pending.push(n); }
  }
  step(); crashAfter(4);

  // ---- M5 private again, report ----
  if (changed || carry) protectTree(P);
  const r = report(false);
  where.fresh(dir);
  if (moved.length || aside.length || strays || pending.length) { writeReport(dir, r); return r; }
  // nothing to tell: an earlier report stays as it is (and whether it was seen) — only its pending list is done
  if (prev?.pending?.length || prev?.partial) { prev.pending = []; delete prev.partial; writeReport(dir, prev); }
  return r;
}

/** M3: returns true when it moved the folder or rewrote the value. */
function m3(dir: string, P: string, st: string): boolean {
  const cfgPath = where.fresh(dir).config;
  let text = ""; try { text = readFileSync(cfgPath, "utf8"); } catch { return false; }
  const kv = parseConfigText(text);
  const all = kv.get("claude.config_dir") ?? [...kv].filter(([k]) => k.endsWith(".config_dir")).flatMap(([, v]) => v);
  const otherOs = (v: string) => (process.platform === "win32" ? /^\/(?!\/)/.test(v) : /^[A-Za-z]:[\\/]|^\\\\/.test(v));
  const v = all.filter((e) => e.v && !otherOs(e.v)).pop()?.v;
  if (!v) return false;
  const segs = v.split(/[\\/]+/);
  if (!isAbsolute(v) && !v.startsWith("~") && key(segs[0]) === key("state")) return false; // follows the state folder (M1)
  const abs = v === "~" ? homedir() : v.startsWith("~/") ? resolve(homedir(), v.slice(2)) : isAbsolute(v) ? resolve(v) : resolve(dir, v);
  const root = real(dir) ?? dir, a = real(abs) ?? abs;
  if (!inside(a, root)) return false;
  const pr = real(P) ?? P, sr = real(join(P, "state")) ?? join(P, "state"), rs = join(root, "state");
  if ([pr, sr].some((x) => key(a) === key(x) || inside(a, x)) || key(a) === key(rs) || inside(a, rs)) return false;
  // never a program entry or a folder inside one (QI-03: web/vendor, tools/x), nor anything in the runtime, the
  // playbook or .git: moving those breaks the program
  // (the load-time warning stays and tells the owner to choose another folder)
  const top = relative(root, a).split(sep)[0], tops = [...programList(dir).map((e) => e.path.split("/")[0]), ...WRITE_EXCEPTIONS, ".git"];
  if (tops.some((t) => key(t) === key(top))) return false;
  const journal = join(P, ".migrating-login.json");
  let target = "";
  try { target = JSON.parse(readFileSync(journal, "utf8")).to ?? ""; } catch {}
  if (lexists(abs)) {
    target = join(P, "claude"); if (lexists(target)) target = join(P, `claude-${st}`);
    writeFileSync(journal, JSON.stringify({ from: abs, to: target }) + "\n", { mode: 0o600 });
    renameRetry(abs, target);
    crashAfter(3); // the hard case: folder moved, value not written yet — the next start finishes it
  } else if (!target || !existsSync(target)) target = join(P, "claude"); // never created yet: it will be made in PERSONAL
  setConfigValues(cfgPath, "config_dir", [`${PERSONAL_NAME}/${basename(target)}`], "Claude");
  rmSync(journal, { force: true });
  return true;
}

if (import.meta.main) {
  // what the launcher does: PERSONAL made (a FILE named PERSONAL set aside), then the move
  const d = resolve(process.argv[2] ?? join(import.meta.dir, ".."));
  const e = ensurePersonal(d); if (e) { console.log(JSON.stringify({ error: e })); process.exit(1); }
  console.log(JSON.stringify(migrateLegacy(d)));
}
