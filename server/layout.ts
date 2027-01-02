// The layout of an APAD folder (SPEC D60). Two halves:
// - What belongs to the program: `PROGRAM.files` lists every top-level entry that is program, development-
//   checkout-only (`dev `) or an exception (`exc `, the playbook). One list for copies, packages, tests, the leak
//   check and the update.
// - Where the owner's files are: everything the program creates or changes lives in `PERSONAL/` (settings,
//   sign-in, sessions, saved screens, log…). `where()` names each place; `ensurePersonal()` creates the folder;
//   `checkWrite()` refuses a write into the program part. Old folders (config and `state/` in the root) keep
//   working where they are until `server/migrate.ts` moves them (only the launcher does that).
// Same code on Linux and Windows (relative paths with "/" separators).
//   bun server/layout.ts --list [install|dev] [--with-playbook]   one program file per line
//   bun server/layout.ts --gitignore                              the generated .gitignore
//   bun server/layout.ts --where [DIR]                            where() as JSON (tests)
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { inside, key, real } from "./paths";
import { canWriteIn, keepPrivate } from "./os";

export const APAD_DIR = resolve(import.meta.dir, "..");
export const LIST_NAME = "PROGRAM.files";
export const MANIFEST_NAME = "program-manifest.json";
export const PERSONAL_NAME = "PERSONAL";
/** Marker file: how deny rules, the leak check and other APAD folders recognise a personal folder. */
export const MARKER = ".apad-personal";
export const CONFIG_NAME = "APAD.config.md";
/** The places inside an APAD folder outside PERSONAL/ the program may write into (the rest of
 *  E1-E8 lies outside the folder): E1 the runtime binaries, E2 the playbook. E8 (development checkout only):
 *  `.git/` and Claude Code's own `.claude/settings.local.json`. */
export const WRITE_EXCEPTIONS = ["runtime", "agentic-pipeline-playbook"];
export const DEV_WRITE_EXCEPTIONS = [".git", ".claude/settings.local.json", "agent/private", "agent/evidence", ".claude/agents", "agent/STATUS.md", "agent/ideas", "agent/tasks"]; // D101: the private notes (their own git repository) and the stage evidence; D104: the generated agent types; D101 (n): the plan, moved to the notes and back

/** `YYMMDD-HHMMSS` (local time): short names for set-aside copies (long paths). */
export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getFullYear() % 100)}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };
const lexists = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };

export interface Where {
  dir: string; personal: string; config: string; state: string; log: string;
  launch: string; work: string; backups: string; update: string;
  /** the root `state/` / `APAD.config.md` of an old folder is still the one in use (not moved yet) */
  legacyState: boolean; legacyConfig: boolean;
  /** a development checkout (`.git` present): E8 applies */
  dev: boolean;
}
/** Where each of the owner's files is. `state` = `PERSONAL/state` if it exists, else the root `state/` of an old
 *  folder if that is a folder, else `PERSONAL/state`; `config` by the same rule. `backups`, `launch`, `work`,
 *  `update` are always under PERSONAL. Works before, during and after a partial move. */
function compute(dir: string): Where {
  const personal = join(dir, PERSONAL_NAME);
  const pState = join(personal, "state"), rState = join(dir, "state");
  const legacyState = !isDir(pState) && isDir(rState);
  const pCfg = join(personal, CONFIG_NAME), rCfg = join(dir, CONFIG_NAME);
  const legacyConfig = !lexists(pCfg) && isFile(rCfg);
  const state = legacyState ? rState : pState;
  return { dir, personal, config: legacyConfig ? rCfg : pCfg, state, log: join(state, "server.log"),
    launch: join(personal, "launch"), work: join(personal, "work"), backups: join(personal, "backups"), update: join(personal, "update"),
    legacyState, legacyConfig, dev: existsSync(join(dir, ".git")) };
}
const cache = new Map<string, Where>();
function fresh(dir = APAD_DIR): Where { const w = compute(dir); cache.set(dir, w); return w; }
/** Cached per process; `where.fresh(dir)` recomputes (after a migration; a restart after the folder moved). */
export const where = Object.assign((dir = APAD_DIR): Where => cache.get(dir) ?? fresh(dir), { fresh });

/** The one text for a folder APAD cannot save into: a double-click shows it as a dialog. */
export const CANNOT_SAVE = "APAD cannot save your files here: its PERSONAL folder cannot be written (a read-only drive?). Copy the APAD folder to a place where you can save files, then double-click APAD there.";

/** Move `p` into `PERSONAL/backups/<stamp>/<name>` (never deleted); returns the new path or null. */
export function setAside(dir: string, p: string, st = stamp(), sub = ""): string | null {
  const d = join(dir, PERSONAL_NAME, "backups", st, ...(sub ? sub.split("/") : []));
  let to = join(d, basename(p));
  for (let i = 2; lexists(to); i++) to = join(d, `${basename(p)}-${i}`);
  try { mkdirSync(d, { recursive: true, mode: 0o700 }); renameSync(p, to); return to; } catch { return null; }
}

/** Create `PERSONAL/` (and `launch/`) when missing; returns null, or the text to show when it cannot be written.
 *  A non-folder named PERSONAL is renamed `PERSONAL.not-a-folder-<stamp>` (QF-01; the sweep moves it into backups);
 *  on a case-sensitive drive a `Personal/` (any other case) becomes PERSONAL when there is none, else is set
 *  aside. Private to this user (Linux 0700 each time; Windows an owner-only ACL when first seen). Marker and
 *  README.txt written when missing. Only creates: never moves the owner's files (that is migrate.ts). */
export function ensurePersonal(dir = APAD_DIR): string | null {
  const personal = join(dir, PERSONAL_NAME);
  try {
    if (lexists(personal) && !isDir(personal)) renameSync(personal, `${personal}.not-a-folder-${stamp()}`);
    let names: string[] = []; try { names = readdirSync(dir); } catch {}
    const variants = names.filter((n) => n !== PERSONAL_NAME && n.toLowerCase() === PERSONAL_NAME.toLowerCase() && isDir(join(dir, n)))
      .filter((n) => !(lexists(personal) && key(real(join(dir, n)) ?? n) === key(real(personal) ?? personal))); // a case-insensitive drive: the same folder
    if (variants.length && !lexists(personal)) renameSync(join(dir, variants.shift()!), personal);
    const created = !lexists(personal);
    mkdirSync(personal, { recursive: true, mode: 0o700 });
    for (const v of variants) setAside(dir, join(dir, v));
    // a FILE where a folder of PERSONAL belongs (QF-01): kept, set aside, never deleted
    for (const n of ["state", "launch", "backups"]) { const p = join(personal, n); if (lexists(p) && !isDir(p)) setAside(dir, p); }
    mkdirSync(join(personal, "launch"), { recursive: true, mode: 0o700 });
    const marker = join(personal, MARKER);
    keepPrivate(personal, created || !lexists(marker));
    if (!canWriteIn(personal)) return CANNOT_SAVE;
    if (!lexists(marker)) writeFileSync(marker, JSON.stringify({ format: 1 }) + "\n", { mode: 0o600 });
    const readme = join(personal, "README.txt");
    if (!lexists(readme)) writeFileSync(readme, "Everything in this folder is yours: your settings, sign-in, sessions, saved screens and log. Updates replace the program around it and never touch it. Do not share it.\n", { mode: 0o600 });
    return null;
  } catch { return CANNOT_SAVE; }
}

/** What kind of APAD folder `dir` is: a development checkout (`.git` + `agent/`), an install (it has a
 *  program manifest) or a plain copy. */
export function kind(dir = APAD_DIR): "dev" | "install" | "copy" {
  if (existsSync(join(dir, ".git")) && isDir(join(dir, "agent"))) return "dev";
  return existsSync(join(dir, MANIFEST_NAME)) ? "install" : "copy";
}

/** Another APAD folder (or this one): its PERSONAL marker, or — an old folder — its program plus a root config. */
export const isApadFolder = (dir: string) => existsSync(join(dir, PERSONAL_NAME, MARKER)) || (existsSync(join(dir, "server", "main.ts")) && existsSync(join(dir, CONFIG_NAME)));

/** The working folder of the Settings helper and of portal tasks: Claude Code's own
 *  `.claude/` lands there, inside PERSONAL, never in the program part. Holds the shim `apad`, so the helper's
 *  pre-approved `./apad …` commands run the APAD folder's own `apad` (relative to the shim when the work folder is
 *  inside this APAD folder, so the folder stays portable; Git Bash on Windows, as before). Returns the folder. */
export function ensureWork(work = where().work, dir = APAD_DIR): string {
  mkdirSync(work, { recursive: true, mode: 0o700 });
  const rel = relative(work, dir).split(sep).join("/");
  const target = rel && !rel.startsWith("/") && !/^[A-Za-z]:/.test(rel) && inside(real(work) ?? work, real(dir) ?? dir) ? `"$(dirname "$0")/${rel}/apad"` : `"${join(dir, "apad").split(sep).join("/")}"`;
  const text = `#!/usr/bin/env bash\n# APAD: the Settings helper works in this folder; its ./apad commands run the APAD folder's own apad\nexec ${target} "$@"\n`;
  const shim = join(work, "apad");
  let cur = ""; try { cur = readFileSync(shim, "utf8"); } catch {}
  if (cur !== text) { writeFileSync(shim, text, { mode: 0o755 }); try { require("node:fs").chmodSync(shim, 0o755); } catch {} }
  return work;
}

/** Raised when the program is about to write into its own program files. */
export class ProgramWriteError extends Error {
  constructor(readonly purpose: string, readonly rel: string) { super(`APAD will not write into its own program files (${purpose}: ${rel}) — personal files belong in the PERSONAL folder`); }
}
/** Real path of `p`, also when it does not exist yet (its nearest existing folder resolved, the rest appended). */
function realish(p: string): string {
  const rest: string[] = []; let cur = resolve(p);
  for (;;) {
    const r = real(cur); if (r) return rest.length ? join(r, ...rest.reverse()) : r;
    const up = dirname(cur); if (up === cur) return resolve(p);
    rest.push(basename(cur)); cur = up;
  }
}
/** Refuse a write to `p` inside the APAD folder but outside PERSONAL/, the exceptions (E1 runtime, E2 playbook,
 *  E8 in a development checkout) and — while an old folder still uses them — the root `state/` and config.
 *  Throws ProgramWriteError; with `APAD_TEST_WRITE_TRACE=<file>` the refusal is also recorded (`purpose<TAB>rel`),
 *  so a caller that swallows the error is still seen by the proof test. Outside the folder: no-op. */
export function checkWrite(p: string, purpose: string, dir = APAD_DIR): void {
  const root = real(dir) ?? dir, r = realish(p);
  if (!inside(r, root) && key(r) !== key(root)) return;
  const rel = relative(root, r).split(sep).join("/");
  const k = key(rel.split("/").join(sep)), under = (x: string) => { const q = key(x.split("/").join(sep)); return k === q || k.startsWith(q + sep); };
  const w = where(dir);
  if (rel && (under(PERSONAL_NAME) || WRITE_EXCEPTIONS.some(under))) return;
  if (w.legacyState && under("state")) return;
  if (w.legacyConfig && (k === key(CONFIG_NAME) || k === key(`${CONFIG_NAME}.apad-tmp`))) return;
  if (w.dev && DEV_WRITE_EXCEPTIONS.some(under)) return;
  if (process.env.APAD_TEST_WRITE_TRACE) { try { appendFileSync(process.env.APAD_TEST_WRITE_TRACE, `${purpose}\t${rel || "."}\n`); } catch {} }
  throw new ProgramWriteError(purpose, rel || ".");
}

export interface Entry { path: string; dir: boolean; tag: "program" | "dev" | "exc" }

/** PROGRAM.files of `dir`: one entry per line (`#` comments), a trailing `/` = folder. */
export function programList(dir = APAD_DIR): Entry[] {
  let t = ""; try { t = readFileSync(join(dir, LIST_NAME), "utf8"); } catch { return []; }
  return t.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => {
    const m = l.match(/^(dev|exc)\s+(.+)$/);
    const p = (m ? m[2] : l).trim();
    return { path: p.replace(/\/$/, ""), dir: p.endsWith("/"), tag: (m?.[1] ?? "program") as Entry["tag"] };
  });
}

/** Does `rel` (a "/" path relative to the folder) belong to one of the entries? */
export function covered(rel: string, entries: Entry[]): Entry | undefined {
  const low = process.platform === "win32" ? (s: string) => s.toLowerCase() : (s: string) => s;
  const r = low(rel);
  return entries.find((e) => (e.dir ? r === low(e.path) || r.startsWith(low(e.path) + "/") : r === low(e.path)));
}

export function walk(root: string, rel: string, out: string[]) {
  const p = join(root, ...rel.split("/"));
  let st; try { st = statSync(p); } catch { return; }
  if (!st.isDirectory()) { out.push(rel); return; }
  let names: string[] = []; try { names = readdirSync(p); } catch { return; }
  for (const n of names.sort()) if (n !== ".git") walk(root, `${rel}/${n}`, out);
}

/** Every program file of `dir` ("install" = what a copy or package carries; "dev" adds the development files),
 *  relative with "/" separators, sorted. A checkout lists what git knows (tracked + not ignored), an install its
 *  manifest, a plain copy a walk of the entries. `withPlaybook` adds the exception folder (walked, no .git). */
export function programFiles(dir = APAD_DIR, set: "install" | "dev" = "install", withPlaybook = false): string[] {
  const entries = programList(dir).filter((e) => e.tag === "program" || (set === "dev" && e.tag === "dev"));
  if (!entries.length) throw new Error(`${LIST_NAME} is missing or empty in ${dir}`);
  let files: string[] = [];
  const g = existsSync(join(dir, ".git")) && Bun.which("git")
    ? Bun.spawnSync(["git", "-C", dir, "-c", "core.quotepath=off", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any) : null;
  if (g?.exitCode === 0) files = g.stdout.toString().split("\0").filter((f) => f && covered(f, entries) && existsSync(join(dir, ...f.split("/"))) && !statSync(join(dir, ...f.split("/"))).isDirectory());
  else if (existsSync(join(dir, MANIFEST_NAME))) {
    try { files = Object.keys(JSON.parse(readFileSync(join(dir, MANIFEST_NAME), "utf8")).files ?? {}).filter((f) => covered(f, entries)); } catch { files = []; }
  } else for (const e of entries) walk(dir, e.path, files);
  if (withPlaybook) for (const e of programList(dir).filter((x) => x.tag === "exc")) walk(dir, e.path, files);
  return [...new Set(files)].sort();
}

/** The .gitignore generated from PROGRAM.files (selftest asserts the tracked file equals it): everything at the
 *  top level is ignored except the listed entries, so a stray file of any name never shows up for `git add`. */
export function gitignoreText(dir = APAD_DIR): string {
  const esc = (s: string) => s.replace(/[\\*?[\]!#]/g, (c) => `\\${c}`).replace(/ $/, "\\ ");
  const lines = ["# Generated from PROGRAM.files (bun server/layout.ts --gitignore) — edit PROGRAM.files instead; the selftest compares.",
    "# Everything at the top level is ignored except the program's own entries: personal files (PERSONAL/, the config,",
    "# state/), runtime/ and strays of any name never show up for `git add`.", "/*"];
  const nested = new Map<string, string[]>();
  for (const e of programList(dir)) {
    const [top, ...rest] = e.path.split("/");
    if (!rest.length) { lines.push(`!/${esc(top)}${e.dir ? "/" : ""}`); continue; }
    if (!nested.has(top)) nested.set(top, []);
    nested.get(top)!.push(`!/${e.path.split("/").map(esc).join("/")}${e.dir ? "/" : ""}`);
  }
  for (const [top, inner] of nested) lines.push(`!/${esc(top)}/`, `/${esc(top)}/*`, ...inner);
  lines.push("/agent/private/", "/agent/evidence/", "node_modules/", "*.log"); // D101: the private notes and the stage evidence are never part of the project
  lines.push("/server/report-vocab.txt"); // D123: generated (a release carries it, a checkout makes it on demand), never tracked
  return lines.join("\n") + "\n";
}

if (import.meta.main) {
  const a = process.argv.slice(2);
  if (a[0] === "--gitignore") process.stdout.write(gitignoreText());
  else if (a[0] === "--list") { const set = a[1] === "dev" ? "dev" : "install"; for (const f of programFiles(APAD_DIR, set, a.includes("--with-playbook"))) console.log(f); }
  else if (a[0] === "--where") console.log(JSON.stringify(where(a[1] ? resolve(a[1]) : APAD_DIR)));
  else { console.log("usage: bun server/layout.ts --list [install|dev] [--with-playbook] | --gitignore | --where [DIR]"); process.exit(2); }
}
