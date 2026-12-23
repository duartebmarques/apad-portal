// R10-11: git in a folder someone else may have written (a project, an update source, a downloaded repository) runs
// no program that the folder's own git settings name, and sends nothing where those settings point.
// (a) Programs: a repository's own config files (local, worktree — `config.worktree` — and every file they include,
// under any condition) can name programs git starts by itself: an fsmonitor, hooks (the hooks folder and config-based
// `hook.*` hooks), a pager, an editor, an ssh command, credential helpers, clean/smudge filters, diff and merge drivers,
// upload/receive programs, an alternate-refs command, signing programs, trailer commands, a submodule update command,
// git-lfs transfer agents and extensions. Every git call APAD makes on such a folder carries `-c` overrides for each
// such key the folder sets (command-line settings rank above every config file), plus the fixed safe ones; a key `-c`
// cannot name (a `=` in its subsection) makes git refuse to start. Aliases are left: git never lets one replace a
// built-in command, and APAD runs only built-in ones.
// (b) Transports: only https, http, ssh and local folders (file); never ext:: or another remote helper, or git://.
// A protocol.* key of the folder is overridden too.
// (c) The network: a folder whose own settings could send a request elsewhere or let another host read it (http.* proxy,
// TLS and header keys, a remote's proxy or helper, url.*.insteadOf, a protocol key, a bundle address, an LFS address —
// also from its `.lfsconfig`), or whose remote is not an http(s),
// ssh or local address, gets no network git call and no token from APAD: netRisk() says why, and the caller reports
// the server as not checked. This user's own (global and system) settings are trusted as the user's.
// OS-neutral: the "no hooks" path is the only per-OS value.
import { limit } from "./testswitch";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, posix, resolve, win32 } from "node:path";
import { WIN } from "./os";

/** The environment of a git call that names files: a name is that name, never a pattern (git reads `[ ] * ?` and a leading
 *  `:` as one, so `plan[12].md` also means `plan1.md`). check-ignore refuses the switch and takes names as they are; stash
 *  passes a pattern of its own to git clean. */
export const literalPaths = (args: string[]): Record<string, string> => (args[0] === "check-ignore" || args[0] === "stash" ? {} : { GIT_LITERAL_PATHSPECS: "1" });
export const NO_HOOKS = WIN ? "NUL" : "/dev/null"; // a hooks path that is not a folder: no hook ever runs
/** Only the https, http, ssh and file transports (file: local folders, which git allows when a user asks for them;
 *  plain http carries no token: APAD gives it only to https://github.com/). */
export const PROTOCOLS = ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.http.allow=always", "-c", "protocol.ssh.allow=always", "-c", "protocol.file.allow=user"];
/** Always: no fsmonitor, no hooks, no submodule recursion, no pager, no external diff, no askpass, no alternate-refs
 *  command, never a credential prompt, and the transports of PROTOCOLS. */
export const SAFE_BASE = ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${NO_HOOKS}`, "-c", "submodule.recurse=false", "-c", "core.pager=cat",
  "-c", "diff.external=", "-c", "core.askPass=", "-c", "credential.interactive=never", "-c", "core.alternateRefsCommand=", ...PROTOCOLS];

const RISKY = /^(core\.(fsmonitor|sshcommand|pager|editor|askpass|gitproxy|hookspath|alternaterefscommand)|protocol\.(.+\.)?allow|diff\.external|credential\.(.+\.)?helper|filter\..+\.(clean|smudge|process|required)|diff\..+\.(textconv|command)|merge\..+\.driver|remote\..+\.(uploadpack|receivepack)|uploadpack\.packobjectshook|gpg\.(.+\.)?program|gpg\.ssh\.defaultkeycommand|sequence\.editor|interactive\.difffilter|hook\..+\.(command|event)|pager\..+|(difftool|mergetool)\..+\.cmd|trailer\..+\.(cmd|command)|submodule\..+\.update|lfs\.customtransfer\..+\.path|lfs\.extension\..+\.(clean|smudge))$/i;
/** (c): keys of a folder's own config that could send a request elsewhere or let another host read it. The http.* keys
 *  that only tune a transfer are not among them. */
const NET_RISKY = /^(http\.(.+\.)?(?!(postbuffer|lowspeedlimit|lowspeedtime|maxrequests|minsessions|noepsv|useragent)$)[^.]+|remote\..+\.(proxy|proxyauthmethod|vcs|lfsurl|lfspushurl)|url\..+\.(insteadof|pushinsteadof)|protocol\..+|bundle\..+|(fetch|transfer)\.bundleuri|lfs\.(.+\.)?(url|pushurl))$/i;
/** A remote address APAD connects to: https://, http://, ssh://, scp-like `user@host:path`, file:// or a local folder. */
export const goodRemote = (u: string) => /^(https?|ssh|file):\/\//i.test(u) || (!/::|^[a-z][a-z0-9+.-]*:\/\//i.test(u) && !/^-/.test(u));

/** The output of a git call, or null when it failed. */
async function outN(argv: string[], env: Record<string, string>): Promise<string | null> {
  try {
    const p = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "ignore", env, windowsHide: true } as any);
    const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} }, limit(8000));
    const [o] = await Promise.all([new Response(p.stdout as any).text(), p.exited]); clearTimeout(t);
    return p.exitCode === 0 ? o : null;
  } catch { return null; }
}
function outSyncN(argv: string[], env: Record<string, string>): string | null {
  try { const r = Bun.spawnSync(argv, { stdin: "ignore", stdout: "pipe", stderr: "ignore", env, timeout: limit(8000), windowsHide: true } as any); return r.exitCode === 0 ? r.stdout.toString() : null; } catch { return null; }
}
const out = async (argv: string[], env: Record<string, string>) => (await outN(argv, env)) ?? "";
const outSync = (argv: string[], env: Record<string, string>) => outSyncN(argv, env) ?? "";
/** A folder inside a git repository (a `.git` here or above, or a bare repository itself), read from the disk alone. */
function inRepo(dir: string): boolean {
  const { dirname, join, resolve } = require("node:path") as typeof import("node:path");
  let d = resolve(dir);
  if (existsSync(join(d, "HEAD")) && existsSync(join(d, "objects")) && existsSync(join(d, "config"))) return true;
  for (;;) { if (existsSync(join(d, ".git"))) return true; const u = dirname(d); if (u === d) return false; d = u; }
}

/** What a file holds now, as a mark to compare: "-" = not there; null = cannot be told (no plain file, over 1 MB, not
 *  readable), which never counts as unchanged. */
function markOf(file: string): string | null {
  try { const s = statSync(file); if (!s.isFile() || s.size > 1_000_000) return null; return createHash("sha256").update(readFileSync(file)).digest("hex"); }
  catch (e) { return /^(ENOENT|ENOTDIR)$/.test((e as any)?.code) ? "-" : null; }
}
/** Where git finds the repository of `dir`: every `.git` from here up, a linked one's target and its common folder. */
function placeOf(dir: string): string | null {
  const parts: string[] = [];
  for (let d = resolve(dir); ; d = dirname(d)) {
    const g = join(d, ".git"); let isDir = false; try { isDir = statSync(g).isDirectory(); } catch {}
    const has = (at: string) => ["HEAD", "objects", "refs", "commondir"].map((n) => (existsSync(join(at, n)) ? 1 : 0)).join("");
    // which folder a repository takes its settings from is what `commondir` holds: its bytes, wherever git would read one
    const bare = existsSync(join(d, "HEAD")) ? markOf(join(d, "commondir")) : "-"; if (bare === null) return null; parts.push(bare);
    if (isDir) { const c = markOf(join(g, "commondir")); if (c === null) return null; parts.push(`d${has(g)}`, c, has(d)); }
    else {
      const m = markOf(g); if (m === null) return null; parts.push(m, has(d));
      if (m !== "-") { let to = ""; try { to = readFileSync(g, "utf8").match(/^gitdir:\s*(.+?)\s*$/m)?.[1] ?? ""; } catch {} const c = to && markOf(join(resolve(d, to), "commondir")); if (c === null) return null; parts.push(c); }
    }
    if (dirname(d) === d) return parts.join("|");
  }
}
/** What an answer of repoGuard was read from: the repository's place and each config file (one that was not there too),
 *  marked right before git read it. */
export type Basis = { dir: string; place: string | null; files: Map<string, string | null> };
/** Would repoGuard read the same settings again? Judged by the bytes on disk, without starting a program. */
export const sameBasis = (b: Basis) => b.place !== null && placeOf(b.dir) === b.place && [...b.files].every(([f, m]) => m !== null && markOf(f) === m);

export type Setting = { key: string; value: string };
/** `key\nvalue` records of `git config -z` (a key without a value has no newline): the key never contains a newline,
 *  so a subsection holding `=` or a value holding newlines is read whole. */
export const parseZ = (o: string): Setting[] => o.split("\0").filter(Boolean).map((r) => { const i = r.indexOf("\n"); return i < 0 ? { key: r, value: "" } : { key: r.slice(0, i), value: r.slice(i + 1) }; });
const INCLUDE = /^(include|includeif\..+)\.path$/i;
/** Every setting of the folder's own git config files: the local and the worktree scope (`config.worktree`, which git
 *  reads when `extensions.worktreeConfig` is on), and every file they include — `include.path` and `includeIf.*.path`
 *  under any condition, since a condition false now (a branch name) can be true for the next command — as deep as git
 *  follows them (INCLUDE_DEPTH). The files are read one by one (`--file`), so this user's own settings and APAD's own
 *  `-c` ones are never among them. Fail closed: `unread` names what could not be read in full — the config files of a
 *  repository that could not be located, an include that exists but cannot be read, one APAD cannot place
 *  (includeAt), or a chain deeper than git's limit; the caller then treats the folder as risky.
 *  Written as steps (the git call to make → its output, null = failed) so one walk serves the async and sync callers. */
export const INCLUDE_DEPTH = 10; // git's own limit: a deeper chain makes every git command stop
/** The file an include in `from` names, placed as git places it (tried with git 2.55): `~/` is the home folder, any other
 *  path that is not absolute begins beside the file that names it, and nothing else is expanded (`$HOME` is a plain name).
 *  The path is not tidied: git leaves `link/../x` to the system, which goes through the link. `why` = git may follow it to a
 *  place APAD cannot tell: another user's home (`~name`), git's own folder, a home folder that is not known. On Windows,
 *  without HOME, both places git takes for it are read, and a path from the drive's root is on the drive of `dir`. */
export function includeAt(from: string, value: string, dir: string, env: Record<string, string | undefined>, win = WIN): { files: string[] } | { why: string } {
  const p = win ? win32 : posix, v = value;
  if (v.startsWith("~/") || (win && v.startsWith("~\\"))) {
    const homes = env.HOME !== undefined ? [env.HOME] : win ? [...new Set([env.HOMEDRIVE && env.HOMEPATH ? env.HOMEDRIVE + env.HOMEPATH : "", env.USERPROFILE ?? ""])].filter(Boolean) : [];
    return homes.length ? { files: homes.map((h) => `${h}/${v.slice(2)}`) } : { why: "no home folder to place it" };
  }
  if (v.startsWith("~") || v.startsWith("%(prefix)")) return { why: v.slice(0, 40) };
  if (win && /^[\\/](?![\\/])/.test(v)) return { files: [win32.resolve(dir, v)] };
  if (p.isAbsolute(v)) return { files: [v] };
  if (win && /^.:/su.test(v)) return { why: v.slice(0, 40) }; // "C:x": from wherever that drive's current folder is
  return { files: [`${p.dirname(from)}/${v}`] };
}
function* walk(dir: string, env: Record<string, string>, git: string, basis?: Basis, withTop = false): Generator<string[], { settings: Setting[]; unread: string[]; top: string }, string | null> {
  const settings: Setting[] = [], unread: string[] = [], seen = new Set<string>(), todo: [string, number][] = [];
  const queue = (from: string, s: Setting, depth: number) => {
    if (!INCLUDE.test(s.key) || !s.value) return;
    const at = includeAt(from, s.value, dir, env); if ("why" in at) return void unread.push(`${s.key} (${at.why})`);
    if (depth >= INCLUDE_DEPTH) return void unread.push(`${s.key} (more than ${INCLUDE_DEPTH} files deep)`);
    for (const f of at.files) todo.push([f, depth + 1]);
  };
  // git 2.31+ prints absolute paths; an older one is asked again and its answer is relative to the folder
  let dirs: string[] = [], top = "";
  if (withTop) { dirs = (yield [git, ...SAFE_BASE, "-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir", "--git-dir", "--show-toplevel"])?.split(/\r?\n/).filter(Boolean) ?? []; if (dirs.length === 3) top = dirs.pop()!; } // no answer (a repository without files of its own): asked without it
  if (dirs.length !== 2) dirs = (yield [git, ...SAFE_BASE, "-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir", "--git-dir"])?.split(/\r?\n/).filter(Boolean) ?? [];
  if (dirs.length !== 2) dirs = ((yield [git, ...SAFE_BASE, "-C", dir, "rev-parse", "--git-common-dir", "--git-dir"])?.split(/\r?\n/).filter(Boolean) ?? []).map((d) => resolve(dir, d));
  if (dirs.length === 2) todo.push([resolve(dirs[0], "config"), 0], [resolve(dirs[1], "config.worktree"), 0]); // read even when worktreeConfig is off
  else if (inRepo(dir)) unread.push("its config files (git could not locate them)");
  while (todo.length) {
    const [f, depth] = todo.shift()!; let one = f; try { one = join(realpathSync(dirname(f)), basename(f)); } catch {} if (seen.has(one)) continue; seen.add(one); basis?.files.set(f, markOf(f));
    if (!existsSync(f)) continue; // git skips a missing include too
    const o = yield [git, ...SAFE_BASE, "-C", dir, "config", "--no-includes", "-z", "--file", f, "--list"];
    if (o === null) { unread.push(`a config file it names could not be read (${basename(f)})`); continue; }
    for (const s of parseZ(o)) { settings.push(s); queue(f, s, depth); }
  }
  return { settings, unread, top };
}
async function own(dir: string, env: Record<string, string>, git: string, basis?: Basis) { const g = walk(dir, env, git, basis); let r = g.next(); while (!r.done) r = g.next(await outN(r.value, env)); return r.value; }
function ownSync(dir: string, env: Record<string, string>, git: string, basis?: Basis, withTop = false) { const g = walk(dir, env, git, basis, withTop); let r = g.next(); while (!r.done) r = g.next(outSyncN(r.value, env)); return r.value; }

/** (c): why APAD must not ask this folder's servers (null = it may). Read from the folder's own config files only, and
 *  from its `.lfsconfig` (the LFS server addresses git-lfs takes from the folder's files). */
export async function netRisk(dir: string, env: Record<string, string> = process.env as any, git = "git", known?: { settings: Setting[]; unread: string[]; top: string }): Promise<string | null> {
  const { settings, unread } = known ?? await own(dir, env, git); // known: what Guards.of() answered just now
  if (unread.length) return `its own git settings could not all be read: ${unread[0]}`;
  const top = known?.top || (await out([git, ...SAFE_BASE, "-C", dir, "rev-parse", "--show-toplevel"], env)).trim();
  const lfs = top && existsSync(join(top, ".lfsconfig")) ? parseZ(await out([git, ...SAFE_BASE, "-C", dir, "config", "--no-includes", "-z", "--file", join(top, ".lfsconfig"), "--list"], env)) : [];
  for (const { key: k, value: v } of [...settings, ...lfs]) {
    if (NET_RISKY.test(k)) return `its own git setting ${k}`;
    if (/^remote\..+\.(url|pushurl)$/i.test(k) && !goodRemote(v.trim())) return `a remote address of a kind APAD does not use (${k})`;
  }
  return null;
}

/** The `-c` overrides for `dir`: SAFE_BASE + one neutral value per program-naming key its own config files set.
 *  Credential helpers: the folder's own are dropped, this user's own (global and system) are kept. */
export async function repoGuard(dir: string, env: Record<string, string> = process.env as any, git = "git", basis?: Basis): Promise<string[]> {
  const o = await own(dir, env, git, basis), keys = riskyKeys(o.settings);
  if (o.unread.length) return [...SAFE_BASE, "-c", REFUSE]; // fail closed: git starts nothing in this folder
  const need = (re: RegExp) => keys.some((k) => re.test(k));
  const ssh = need(/^core\.sshcommand$/i) ? (await out([git, "config", "--global", "--get", "core.sshCommand"], env)).trim() : "";
  const helpers: string[] = [];
  if (need(/^credential\./i)) for (const scope of ["--system", "--global"]) helpers.push(...(await out([git, "config", scope, "--get-all", "credential.helper"], env)).split(/\r?\n/).filter(Boolean));
  return assemble(keys, ssh, helpers);
}
/** repoGuard with what it was read from, for a caller that uses one answer for several git calls: sameBasis before each. */
export async function repoGuardBasis(dir: string): Promise<{ args: string[]; basis: Basis }> {
  const basis: Basis = { dir, place: placeOf(dir), files: new Map() };
  return { args: await repoGuard(dir, process.env as any, "git", basis), basis };
}
/** The same overrides as an environment (`GIT_CONFIG_COUNT`, which ranks as `-c` does), for a program that runs git
 *  itself in the folder. Null when the guard refuses: that program is then not started there. */
export function guardEnv(args: string[]): Record<string, string> | null {
  if (args.includes(REFUSE)) return null;
  const kv = args.filter((a) => a !== "-c"), env: Record<string, string> = { GIT_CONFIG_COUNT: String(kv.length) };
  kv.forEach((a, i) => { const at = a.indexOf("="); env[`GIT_CONFIG_KEY_${i}`] = a.slice(0, at); env[`GIT_CONFIG_VALUE_${i}`] = a.slice(at + 1); });
  return env;
}
/** repoGuard for synchronous callers (the same overrides). */
export function repoGuardSync(dir: string, env: Record<string, string> = process.env as any, git = "git"): string[] { return argsOf(ownSync(dir, env, git), env, git); }
function argsOf(o: { settings: Setting[]; unread: string[] }, env: Record<string, string>, git: string): string[] {
  const keys = riskyKeys(o.settings);
  if (o.unread.length) return [...SAFE_BASE, "-c", REFUSE];
  const ssh = keys.some((k) => /^core\.sshcommand$/i.test(k)) ? outSync([git, "config", "--global", "--get", "core.sshCommand"], env).trim() : "";
  const helpers = keys.some((k) => /^credential\./i.test(k)) ? ["--system", "--global"].flatMap((s) => outSync([git, "config", s, "--get-all", "credential.helper"], env).split(/\r?\n/).filter(Boolean)) : [];
  return assemble(keys, ssh, helpers);
}
/** What a folder's own settings say: the overrides (as repoGuardSync), the settings netRisk judges, and the top folder of
 *  its repository ("" = git did not say; it follows from the place and the settings, so it holds as long as they do). */
export interface Held { args: string[]; settings: Setting[]; unread: string[]; top: string; basis: Basis }
/** repoGuardSync and netRisk's reading for one caller that works in a few folders for a while (the private notes' worker):
 *  an answer is used again only while the repository's place and the bytes of every settings file it was read from, those
 *  that were not there too, are the same (sameBasis, before each use). Not kept: settings that could not all be read, and
 *  an answer that also holds this user's own settings (the ssh command, credential helpers), which no basis covers. */
export class Guards {
  private kept = new Map<string, Held>();
  /** The reading kept for a folder, as it is (null = none): with `holds`, later, it proves that no setting changed in between. */
  last(dir: string): Held | null { return this.kept.get(dir) ?? null; }
  holds(dir: string, h: Held | null): boolean { return !!h && this.kept.get(dir) === h && sameBasis(h.basis); }
  of(dir: string): Held {
    const was = this.kept.get(dir); if (was && sameBasis(was.basis)) return was;
    const env = process.env as any, basis: Basis = { dir, place: placeOf(dir), files: new Map() }, o = ownSync(dir, env, "git", basis, true), now: Held = { ...o, args: argsOf(o, env, "git"), basis };
    if (o.unread.length || o.settings.some((s) => /^(core\.sshcommand$|credential\.)/i.test(s.key))) this.kept.delete(dir); else this.kept.set(dir, now);
    return now;
  }
}
/** Not a valid setting (no section): git stops before doing anything ("key does not contain a section"). */
export const REFUSE = "apad-refuses-a-git-setting-of-this-folder-it-cannot-override";
const riskyKeys = (list: Setting[]) => list.map((s) => s.key).filter((k) => RISKY.test(k));
function assemble(keys: string[], ssh: string, userHelpers: string[]): string[] {
  const args = [...SAFE_BASE], seen = new Set<string>();
  let helpers = false;
  for (const k of keys) {
    const l = k.toLowerCase(); if (seen.has(l)) continue; seen.add(l);
    if (k.includes("=")) { args.push("-c", REFUSE); continue; } // `-c` splits at the first `=`: no override can name this key, so git refuses to start
    if (/^credential\./.test(l)) { helpers = true; if (l !== "credential.helper") args.push("-c", `${k}=`); continue; }
    if (/^hook\./.test(l)) { const e = `${k.replace(/\.[^.]+$/, "")}.enabled`; if (!seen.has(e.toLowerCase())) { seen.add(e.toLowerCase()); args.push("-c", `${e}=false`); } continue; } // config-based hooks: core.hooksPath does not stop them
    if (/^protocol\./.test(l)) { const p = l.split(".").length > 2 ? l.split(".")[1] : ""; args.push("-c", `${k}=${p === "https" || p === "http" || p === "ssh" ? "always" : p === "file" ? "user" : "never"}`); continue; }
    const v = /\.uploadpack$/.test(l) ? "git-upload-pack" : /\.receivepack$/.test(l) ? "git-receive-pack" : l === "core.fsmonitor" ? "false" : l === "core.hookspath" ? NO_HOOKS : /^pager\./.test(l) ? "false" : /^submodule\./.test(l) ? "checkout"
      : l === "core.sshcommand" ? (ssh || "ssh") : /\.required$/.test(l) ? "false" : "";
    args.push("-c", `${k}=${v}`);
  }
  if (helpers) { // an empty value empties the list; then this user's own helpers again
    args.push("-c", "credential.helper=");
    for (const h of userHelpers) args.push("-c", `credential.helper=${h}`);
  }
  return args;
}
