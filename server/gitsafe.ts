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
// A key is judged by its value too where git's documentation says that only some values start a program (risky).
// (b) Transports: only https, http, ssh and local folders (file); never ext:: or another remote helper, or git://.
// A protocol.* key of the folder is overridden too.
// (c) The network: a folder whose own settings could send a request elsewhere or let another host read it (http.* proxy,
// TLS and header keys, a remote's proxy or helper, url.*.insteadOf, a protocol key, a bundle address, an LFS address —
// also from its `.lfsconfig`), or whose remote is not an http(s),
// ssh or local address, gets no network git call and no token from APAD: netRisk() says why, and the caller reports
// the server as not checked. This user's own (global and system) settings are trusted as the user's.
// (d) Repositories inside the folder (a submodule, or a repository that was added): some commands start git in them, and
// that git reads the inner repository's own settings. APAD's `-c` overrides reach it, but they are made from the outer
// folder's settings. So a command either never enters (staysOut), or git lists the repositories it could enter, each is read
// by the same rules, and one whose settings would need an override of their own stops the command in the whole folder.
// (e) The guard knows which git calls it was tried for (FORMS) and refuses any other with an Error that names it: a later
// change of APAD's code cannot use one unnoticed.
// OS-neutral: the "no hooks" path is the only per-OS value.
import { limit, testSwitch } from "./testswitch";
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { closeSync, constants, existsSync, fstatSync, openSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { run, WIN } from "./os";

/** The environment of a git call that names files: a name is that name, never a pattern (git reads `[ ] * ?` and a leading
 *  `:` as one, so `plan[12].md` also means `plan1.md`). check-ignore refuses the switch and takes names as they are; stash
 *  passes a pattern of its own to git clean. */
export const literalPaths = (args: string[]): Record<string, string> => (args[0] === "check-ignore" || args[0] === "stash" ? {} : { GIT_LITERAL_PATHSPECS: "1" });
export const NO_HOOKS = WIN ? "NUL" : "/dev/null"; // a hooks path that is not a folder: no hook ever runs
/** Only the https, http, ssh and file transports (file: local folders, which git allows when a user asks for them;
 *  plain http carries no token: APAD gives it only to https://github.com/). */
export const PROTOCOLS = ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.http.allow=always", "-c", "protocol.ssh.allow=always", "-c", "protocol.file.allow=user"];
/** Always: no fsmonitor, no hooks, no submodule recursion, no pager, no external diff, no askpass, no alternate-refs
 *  command, never a credential prompt, no housekeeping by itself after a command (`gc.auto` for a git before 2.29), the
 *  transports of PROTOCOLS, and one way to read an index for every git: its entries in their order (`index.threads`: with
 *  more than one git takes them from offsets the file itself gives), no folder of them put together or taken apart by the
 *  tree the file names for it (`index.sparse`). So what git lists (links below) is what the next command works with.
 *  No order file and no list of other names for authors: git reads them whole, and the folder can name an endless device or
 *  hold a pipe as its `.mailmap`. /dev/null is git's own word for none, on every system (an empty order file name is an error). */
export const SAFE_BASE = ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${NO_HOOKS}`, "-c", "submodule.recurse=false", "-c", "core.pager=cat",
  "-c", "diff.external=", "-c", "core.askPass=", "-c", "credential.interactive=never", "-c", "core.alternateRefsCommand=", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "merge.autoStash=false", "-c", "index.threads=1", "-c", "index.sparse=false",
  "-c", "diff.orderFile=/dev/null", "-c", "mailmap.file=/dev/null", "-c", "log.mailmap=false", ...PROTOCOLS];

// A subsection's name (filter.<name>.clean) can hold anything but a line feed and NUL, or be empty: `.*` with the `s` flag, as
// a plain `.` also stops at CR, U+2028 and U+2029. Its case counts for git; section and key names come from git in small letters.
const RISKY = /^(core\.(fsmonitor|sshcommand|pager|editor|askpass|gitproxy|hookspath|alternaterefscommand|unsetenvvars)|protocol\.(.*\.)?allow|diff\.external|credential\.(.*\.)?(helper|protectprotocol)|branch\..*\.mergeoptions|filter\..*\.(clean|smudge|process)|diff\..*\.(textconv|command)|merge\..*\.driver|remote\..*\.(uploadpack|receivepack)|uploadpack\.packobjectshook|gpg\.(.*\.)?program|gpg\.ssh\.defaultkeycommand|sequence\.editor|interactive\.difffilter|hook\..*\.(command|event)|pager\..+|(difftool|mergetool)\..*\.cmd|trailer\..*\.(cmd|command)|submodule\..*\.update|lfs\.customtransfer\..*\.path|lfs\.extension\..*\.(clean|smudge))$/is;
/** Goes with a filter's program and starts none: overridden only where the folder names the program too, so that a filter of
 *  this user's own (a globally installed git-lfs) that must work still must. */
const REQUIRED = /^filter\..*\.required$/is;
/** The value APAD sets in place of a folder's own for a key of RISKY; an ssh command, credential helpers and config-based
 *  hooks are put together in assemble(). */
function neutral(key: string): string {
  const l = key.toLowerCase();
  if (l === "core.unsetenvvars") return "PERL5LIB"; // on Windows git drops these variables before it starts another program: the overrides are passed on in one. Its own default
  if (/^credential\..*protectprotocol$/s.test(l)) return "true"; // a line end in an address reaches this user's helper as another host's name
  if (/^protocol\./.test(l)) { const p = key.slice("protocol.".length, -".allow".length); return p === "https" || p === "http" || p === "ssh" ? "always" : p === "file" ? "user" : "never"; }
  return /\.uploadpack$/.test(l) ? "git-upload-pack" : /\.receivepack$/.test(l) ? "git-receive-pack" : l === "core.fsmonitor" || /^pager\./.test(l) || REQUIRED.test(l) ? "false" : l === "core.hookspath" ? NO_HOOKS : /^submodule\./.test(l) ? "checkout" : "";
}
/** Merge options that name no program and put nothing aside. */
const MERGE_OPTIONS = /^\s*(--(no-)?(ff|commit|squash|stat|summary|log|signoff|progress|verify|rerere-autoupdate|allow-unrelated-histories)|--ff-only|--log=\d+|--no-(edit|autostash)|--quiet|--verbose|-[nqv])?(\s+(?=-)(--(no-)?(ff|commit|squash|stat|summary|log|signoff|progress|verify|rerere-autoupdate|allow-unrelated-histories)|--ff-only|--log=\d+|--no-(edit|autostash)|--quiet|--verbose|-[nqv]))*\s*$/;
/** Can this setting start a program (or do what the key is on the list for)? By its value too where git's documentation
 *  (2.55, Documentation/config) gives harmless ones: what APAD would set itself; a submodule's way to update that is no
 *  `!command`; a pager that is only on or off; no proxy (`none`); a protocol that is never allowed; plain merge options. */
function risky({ key, value }: Setting): boolean {
  if (!RISKY.test(key)) return false; const l = key.toLowerCase();
  if (value === neutral(key)) return false;
  if (/^submodule\./.test(l)) return value.startsWith("!");
  if (/^pager\./.test(l)) return !/^(true|yes|on|false|no|off|[+-]?\d+[kmg]?)?$/i.test(value);
  if (l === "core.gitproxy") return !/^none( for [^]*)?$/.test(value);
  if (/^protocol\./.test(l)) return value !== "never";
  if (/^branch\./.test(l)) return !MERGE_OPTIONS.test(value);
  if (/^credential\..*protectprotocol$/s.test(l)) return !/^(true|yes|on|[1-9]\d*)$/i.test(value);
  return true;
}
/** A program no override switches off: the key is a list, and an empty value on the command line does not empty it. Only
 *  git's housekeeping starts it, and SAFE_BASE keeps every command from beginning that by itself. */
const NO_OVERRIDE = /^gc\.recentobjectshook$/i;
/** The keys SAFE_BASE sets for every call. */
const FIXED = new Set(SAFE_BASE.filter((x) => x !== "-c").map((x) => x.slice(0, x.indexOf("=")).toLowerCase()));
/** (c): keys of a folder's own config that could send a request elsewhere or let another host read it. The http.* keys
 *  that only tune a transfer are not among them. */
const NET_RISKY = /^(http\.(.*\.)?(?!(postbuffer|lowspeedlimit|lowspeedtime|maxrequests|minsessions|noepsv|useragent)$)[^.]+|remote\..*\.(proxy|proxyauthmethod|vcs|lfsurl|lfspushurl)|url\..*\.(insteadof|pushinsteadof)|protocol\..+|bundle\..+|(fetch|transfer)\.bundleuri|promisor\.acceptfromserverurl|lfs\.(.*\.)?(url|pushurl))$/is;
/** A remote address APAD connects to: https://, http://, ssh://, scp-like `user@host:path`, file:// or a local folder. */
export const goodRemote = (u: string) => /^(https?|ssh|file):\/\//i.test(u) || (!/::|^[a-z][a-z0-9+.-]*:\/\//i.test(u) && !/^-/.test(u));

/** What a git call printed, or null when it failed; `input` = what it reads from its standard input. */
async function outN(argv: string[], env: Record<string, string>, input?: Uint8Array): Promise<Uint8Array | null> {
  const r = await run(argv, { env, timeout: limit(8000), input }); return r.code === 0 ? r.raw : null;
}
function outSyncN(argv: string[], env: Record<string, string>, input?: Uint8Array): Uint8Array | null {
  try { const r = Bun.spawnSync(argv, { stdin: input ?? "ignore", stdout: "pipe", stderr: "ignore", env, timeout: limit(8000), windowsHide: true } as any); return r.exitCode === 0 ? r.stdout as any : null; } catch { return null; }
}
const text = (o: Uint8Array | null) => (o ? Buffer.from(o).toString() : "");
const out = async (argv: string[], env: Record<string, string>) => text(await outN(argv, env));

// Paths below are built by plain joining and opened as they stand, as git does: `link/../x` goes through the link. No
// function that tidies `..` may touch them (join, resolve, normalize, and Bun's realpath, the native one too).
/** The folder git works in for `dir`: it goes there first and looks upward from where it really is. "" = cannot be told. */
function startOf(dir: string): string {
  if (/(^|[\\/])\.\.([\\/]|$)/.test(dir)) return "";
  try { return realpathSync.native(dir); } catch { return resolve(dir); }
}
/** A folder inside a git repository (a `.git` here or above, or a bare repository itself), read from the disk alone. */
function inRepo(dir: string): boolean {
  let d = startOf(dir); if (!d) return true;
  if (existsSync(join(d, "HEAD")) && existsSync(join(d, "objects")) && existsSync(join(d, "config"))) return true;
  for (;;) { if (existsSync(join(d, ".git"))) return true; const u = dirname(d); if (u === d) return false; d = u; }
}

const absent = (e: unknown) => /^(ENOENT|ENOTDIR)$/.test((e as any)?.code);
/** The bytes behind a path, opened exactly as written. "missing" = nothing there (git skips it too); "unread" = something
 *  is there that cannot be read as a plain file. Opened without waiting: a pipe never holds the caller. */
function openFile(file: string, most = 64_000_000): Buffer | "missing" | "unread" {
  let fd: number; try { fd = openSync(file, WIN ? "r" : constants.O_RDONLY | constants.O_NONBLOCK); } catch (e) { return absent(e) ? "missing" : "unread"; }
  try { const s = fstatSync(fd); return s.isFile() && s.size <= most ? readFileSync(fd) : "unread"; } catch { return "unread"; } finally { try { closeSync(fd); } catch {} }
}
const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
/** What a file holds, as a mark to compare: "-" = not there; null = cannot be told (no plain file, over 1 MB, not
 *  readable), which never counts as unchanged. */
const markFor = (b: ReturnType<typeof openFile>): string | null => (b === "missing" ? "-" : b === "unread" || b.length > 1_000_000 ? null : hash(b));
const markOf = (file: string) => markFor(openFile(file));
/** Which folder a path leads to now (a link can be turned to another one): its device and number; "-" = none there. */
function folderOf(path: string): string | null {
  try { const s = statSync(path, { bigint: true }); return `${s.dev}:${s.ino}`; } catch (e) { return absent(e) ? "-" : null; }
}
/** A path written in one of git's own one-line files, placed beside `base` and not tidied; null = not text. */
function lineIn(b: ReturnType<typeof openFile>, base: string, prefix = ""): string | null {
  if (typeof b === "string") return "";
  if (!isUtf8(b)) return null;
  const t = b.toString(); if (!t.startsWith(prefix)) return "";
  const to = t.slice(prefix.length).replace(/[\r\n]+$/, ""); return !to ? "" : isAbsolute(to) ? to : `${base}/${to}`;
}
/** Where git finds the repository of `dir`: every `.git` from here up, a linked one's target and its common folder. */
function placeOf(dir: string): string | null {
  const start = startOf(dir); if (!start) return null;
  const parts: (string | null)[] = [start], has = (at: string) => ["HEAD", "objects", "refs", "commondir"].map((n) => (existsSync(`${at}/${n}`) ? 1 : 0)).join("");
  // which folder a repository takes its settings from: the folder itself, the bytes of its `commondir`, the folder these name
  const gitFolder = (g: string) => { const c = openFile(`${g}/commondir`), to = lineIn(c, g); parts.push(folderOf(g), has(g), markFor(c), to && folderOf(to)); };
  for (let d = start; ; d = dirname(d)) {
    const g = join(d, ".git"); let isDir = false; try { isDir = statSync(g).isDirectory(); } catch {}
    parts.push(has(d)); if (existsSync(join(d, "HEAD"))) gitFolder(d);
    if (isDir) { parts.push("d"); gitFolder(g); }
    else { const b = openFile(g), to = lineIn(b, d, "gitdir: "); parts.push(markFor(b), to === null ? null : ""); if (to) gitFolder(to); }
    if (parts.includes(null)) return null;
    if (dirname(d) === d) return parts.join("|");
  }
}
/** What an answer of repoGuard was read from: the repository's place and each config file (one that was not there too),
 *  marked by the very bytes git was given to read. */
export type Basis = { dir: string; place: string | null; files: Map<string, string | null> };
/** Would repoGuard read the same settings again? Judged by the bytes on disk, without starting a program. */
export const sameBasis = (b: Basis) => b.place !== null && placeOf(b.dir) === b.place && [...b.files].every(([f, m]) => m !== null && markOf(f) === m);

export type Setting = { key: string; value: string };
/** `key\nvalue` records of `git config -z` (a key without a value has no newline): the key never contains a newline,
 *  so a subsection holding `=` or a value holding newlines is read whole. */
export const parseZ = (o: string): Setting[] => o.split("\0").filter(Boolean).map((r) => { const i = r.indexOf("\n"); return i < 0 ? { key: r, value: "" } : { key: r.slice(0, i), value: r.slice(i + 1) }; });
const INCLUDE = /^(include|includeif\..*)\.path$/is;
export const INCLUDE_DEPTH = 10; // git's own limit: a deeper chain makes every git command stop
const MAX_FILES = 1000; // names followed for one folder; more than that is no real set of settings
/** The file an include in `from` names, as the string git hands to the system (git's `interpolate_path` and
 *  `handle_path_include`, 2.55): `~/` is the home folder, any other path that is not absolute begins beside the name the
 *  including file was opened by, and nothing else is expanded (`$HOME` is a plain name) or tidied. `why` = APAD cannot
 *  tell for certain what git opens: another user's home (`~name`), git's own folder or another marked form, a home folder
 *  that is not known, a name that is not plain text. On Windows also: a path from a drive's root without its drive (git's
 *  versions differ), `C:x`, and names Windows changes when it opens them (a space or dot at the end, a `:`); without HOME,
 *  both places git takes for it are read. */
export function includeAt(from: string, value: string, env: Record<string, string | undefined>, win = WIN): { files: string[] } | { why: string } {
  const no = { why: value.slice(0, 40) || "an empty path" }, v = value;
  if (!v || /^[%:]\(/.test(v) || v.includes("\uFFFD") || (v.startsWith("~") && !v.startsWith("~/"))) return no;
  const whole = (p: string) => (win ? /^([a-z]:[\\/]|\\\\[^\\/?.]|\/\/[^\\/?.])/i.test(p) : p.startsWith("/"));
  if (win && (/^\//.test(v) || (/^\\/.test(v) && !whole(v)) || /[:?*"<>|]/.test(v.replace(/^[a-z]:(?=[\\/])/i, "")) || v.split(/[\\/]/).some((n) => /[ .]$/.test(n) && n !== "." && n !== ".."))) return no;
  if (v.startsWith("~/")) {
    const e = (n: string) => env[n] ?? (win ? Object.entries(env).find(([k]) => k.toUpperCase() === n)?.[1] : undefined), home = e("HOME");
    const homes = home !== undefined ? [home] : win ? [...new Set([e("HOMEDRIVE") && e("HOMEPATH") ? `${e("HOMEDRIVE")}${e("HOMEPATH")}` : "", e("USERPROFILE") ?? ""])].filter(Boolean) : [];
    return homes.length && homes.every((h) => whole(h) && !h.includes("\uFFFD")) ? { files: homes.map((h) => h + v.slice(1)) } : { why: "no home folder to place it" };
  }
  return { files: [whole(v) ? v : from.slice(0, Math.max(from.lastIndexOf("/"), win ? from.lastIndexOf("\\") : -1) + 1) + v] };
}
/** Every setting of the folder's own git config files: the local and the worktree scope (`config.worktree`, which git
 *  reads when `extensions.worktreeConfig` is on), and every file they include — `include.path` and `includeIf.*.path`
 *  under any condition, since a condition false now (a branch name) can be true for the next command — as deep as git
 *  follows them (INCLUDE_DEPTH). APAD opens each file itself, by the name git would open (includeAt), and git only takes
 *  those bytes apart (`--file -`), so this user's own settings and APAD's own `-c` ones are never among them. A name is
 *  passed over only when the very same string was opened before. Never because it leads to a file already read: what a
 *  file includes lies beside the name it was opened by, so one file under two names can name different ones. Files with
 *  the same bytes are taken apart once.
 *  Fail closed: `unread` names what could not be read in full — the config files of a repository that could not be
 *  located, a file that is there but cannot be read or is not UTF-8 text, an include APAD cannot place, or a chain deeper
 *  than git's limit; the caller then treats the folder as risky.
 *  Written as steps (the git call to make → what it printed, null = failed) so one walk serves the async and sync callers. */
type Step = { argv: string[]; input?: Uint8Array };
type Read = { settings: Setting[]; unread: string[]; top: string; /** its git folder; "" = no repository */ gitDir: string };
type Walk<T> = Generator<Step, T, Uint8Array | null>;
/** `inner`: a repository inside another one, found as git finds it when it starts in there: its `.git` and nothing above. */
function* walk(dir: string, env: Record<string, string>, git: string, basis?: Basis, withTop = false, inner = false): Walk<Read> {
  const settings: Setting[] = [], unread: string[] = [], opened = new Set<string>(), parsed = new Map<string, Setting[] | null>(), todo: [string, number][] = [];
  const queue = (from: string, s: Setting, depth: number) => {
    if (!INCLUDE.test(s.key)) return;
    const at = includeAt(from, s.value, env); if ("why" in at) return void unread.push(`${s.key} (${at.why})`);
    if (depth >= INCLUDE_DEPTH) return void unread.push(`${s.key} (more than ${INCLUDE_DEPTH} files deep)`);
    for (const f of at.files) todo.push([f, depth + 1]);
  };
  // the folders git names, one to a line; null = git gave no answer, or not exactly `n` names that lead to a folder
  let answered = false;
  const names = (o: Uint8Array | null, n: number) => {
    if (!o) return null; answered = true; if (!isUtf8(o)) return null;
    const l = Buffer.from(o).toString().split(WIN ? /\r?\n/ : "\n"); return l.pop() === "" && l.length === n && l.every(Boolean) ? l : null;
  };
  const ask = (...x: string[]): Step => ({ argv: [git, ...SAFE_BASE, "-C", dir, ...(inner ? ["--git-dir=.git"] : []), "rev-parse", ...x] });
  // git 2.31+ prints absolute paths; an older one is asked again and its answer is relative to the folder
  let dirs: string[] | null = null, top = "";
  if (withTop) { dirs = names(yield ask("--path-format=absolute", "--git-common-dir", "--git-dir", "--show-toplevel"), 3); if (dirs) top = dirs.pop()!; } // no answer (a repository without files of its own): asked without it
  dirs ??= names(yield ask("--path-format=absolute", "--git-common-dir", "--git-dir"), 2);
  dirs ??= names(yield ask("--git-common-dir", "--git-dir"), 2)?.map((d) => (isAbsolute(d) ? d : `${resolve(dir)}/${d}`)) ?? null;
  if (dirs?.every((d) => { try { return statSync(d).isDirectory(); } catch { return false; } })) todo.push([`${dirs[0]}/config`, 0], [`${dirs[1]}/config.worktree`, 0]); // read even when worktreeConfig is off
  else if (answered || inRepo(dir)) unread.push("its config files (git could not locate them)");
  while (todo.length) {
    const [f, depth] = todo.shift()!; if (opened.has(f)) continue; // the first time was at least as near the top
    if (opened.size >= MAX_FILES) { unread.push(`more than ${MAX_FILES} included files`); break; }
    opened.add(f); const b = openFile(f); basis?.files.set(f, markFor(b));
    if (b === "missing") continue; // git skips a missing include too
    const no = () => void unread.push(`a config file it names could not be read (${f.split(/[\\/]/).pop()})`);
    if (b === "unread" || !isUtf8(b) || b.includes(0)) { no(); continue; }
    const h = hash(b);
    if (!parsed.has(h)) { const o: Uint8Array | null = yield { argv: [git, ...SAFE_BASE, "-C", dir, "config", "--no-includes", "-z", "--file", "-", "--list"], input: b }; parsed.set(h, o && isUtf8(o) ? parseZ(text(o)) : null); }
    const list = parsed.get(h); if (!list) { no(); continue; }
    for (const s of list) { settings.push(s); queue(f, s, depth); }
  }
  return { settings, unread, top, gitDir: dirs?.[1] ?? "" };
}
async function ask<T>(g: Walk<T>, env: Record<string, string>): Promise<T> { let r = g.next(); while (!r.done) r = g.next(await outN(r.value.argv, env, r.value.input)); return r.value; }
function askSync<T>(g: Walk<T>, env: Record<string, string>): T { let r = g.next(); while (!r.done) r = g.next(outSyncN(r.value.argv, env, r.value.input)); return r.value; }

// ---------------- repositories inside the folder (d) ----------------
/** The git calls APAD makes in a folder someone else may have written: each command with the options it was tried with
 *  there, real git (2.55) and repositories inside that name programs. `opts`: allowed options, "any" = none of the command's
 *  options starts git elsewhere or a program (its documentation); `needs`: what it must carry, and why; `enters`: it can
 *  start git in a repository inside the folder, whose settings are then read first. Anything else is refused (formWhy): a new
 *  form belongs here with a row in the selftest's `nestedRepos`. */
type Form = { opts: RegExp | "any"; needs?: [RegExp, string]; enters?: true; /** it is git's housekeeping: only with an answer made for this very call, which NO_OVERRIDE can refuse */ keeps?: true };
const QUIET: [RegExp, string] = [/^(-q|--quiet)$/, "-q (without it git looks into the repositories inside the folder, or prints what it was not tried for)"], ANY: Form = { opts: "any" };
const FORMS: Record<string, Form> = {
  ...Object.fromEntries(["cat-file", "check-attr", "check-ignore", "checkout-index", "commit-tree", "config", "for-each-ref", "hash-object", "ls-tree", "merge-base", "merge-tree", "rev-list", "rev-parse", "symbolic-ref", "update-index", "update-ref", "write-tree"].map((c) => [c, ANY])),
  "ls-files": { opts: /^(-[zstu]|--(stage|cached|others|deleted|exclude-standard|exclude-from=.*|error-unmatch))$/s }, "ls-remote": { opts: /^--heads$/ }, "read-tree": { opts: /^(-[mun]|--empty)$/ },
  status: { opts: /^(-z|--porcelain(=v[12])?|--untracked-files=(no|normal|all)|--ignore-submodules=(dirty|all))$/, needs: [/^--porcelain/, "--porcelain (the long text runs `git log` in a submodule where status.submoduleSummary is on)"] },
  diff: { opts: /^(-z|--(cached|quiet|name-only|no-renames|relative|diff-filter=[A-Z]+|ignore-submodules=(dirty|all)))$/, needs: [/^--(quiet|name-only)$/, "--quiet or --name-only (a patch can be asked of a submodule: diff.submodule)"] }, // `log` and `show` below: no patch either
  "diff-tree": { opts: /^(-r|-z|--(stdin|no-renames|name-status|raw)|--diff-filter=[A-Z]+)$/, needs: [/^--(name-status|raw)$/, "--name-status or --raw (a patch can be asked of a submodule: diff.submodule)"] },
  log: { opts: /^(-\d+|-n|--(format|since|date)=.*|--no-merges)$/s }, show: { opts: /^$/ }, branch: { opts: /^-[qD]$/ }, remote: { opts: /^--push$/ }, worktree: { opts: /^-b$/ },
  switch: { opts: /^(-[qc]|--(quiet|detach))$/, needs: QUIET }, checkout: { opts: /^(-q|--(quiet|detach))$/, needs: QUIET }, reset: { opts: /^(-q|--(quiet|keep|hard))$/, needs: QUIET }, merge: { opts: /^(-q|--(quiet|ff-only|no-edit))$/, needs: QUIET },
  fetch: { opts: /^(-q|--(quiet|progress|no-tags|no-recurse-submodules|no-write-fetch-head))$/ }, push: { opts: /^(-q|--(quiet|progress)|--force-with-lease=[^:\s]+:[0-9a-f]{40,64})$/ } /* forced only onto one named branch while it still is that very commit (D132) */,
  add: { opts: /^(-[Af]|--pathspec-(from-file=-|file-nul))$/, enters: true }, commit: { opts: /^(-q|-a|-m|-am|-qm|-qam|--(quiet|no-verify))$/, enters: true }, submodule: { opts: /^$/, enters: true }, stash: { opts: /^(-q|--quiet)$/, enters: true },
  gc: { opts: /^--(quiet|no-prune)$/, needs: [/^--no-prune$/, "--no-prune (without it git deletes what it holds for unused)"], keeps: true } /* the private notes' own folder (server/notes.ts) */,
};
/** The further words of these commands that were tried (`remote update` would fetch, `submodule update` runs a command). */
const WORDS: Record<string, RegExp> = { remote: /^(get-url|set-url|add)?$/, worktree: /^add$/, submodule: /^status$/, stash: /^push$/ };
const networkAddress = (u: string) => /^(https?|ssh):\/\/./i.test(u) || (!/^-|::|:\/\//.test(u) && /^[^\/\\:]{2,}:./.test(u));
/** Why APAD must not run this git call in a folder someone else may have written, "" = it was tried there. */
export function formWhy(cmd: string[]): string {
  const [c, ...rest] = cmd, form = Object.hasOwn(FORMS, c) ? FORMS[c] : null, end = rest.indexOf("--"), before = end < 0 ? rest : rest.slice(0, end), opts = before.filter((x) => /^-./.test(x)), words = before.filter((x) => !/^-./.test(x));
  if (!form) return `\`${c}\` was never tried there`;
  const { opts: may } = form; if (may !== "any") { const o = opts.find((x) => !may.test(x)); if (o) return `the option ${o.split("=")[0]} was never tried there`; }
  if (form.needs && !opts.some((x) => form.needs![0].test(x))) return `it needs ${form.needs[1]}`;
  if (WORDS[c] && !WORDS[c].test(words[0] ?? "")) return `\`${c} ${words[0] ?? ""}\` was never tried there`;
  if (c === "show" && !(words.length && words.every((x) => x.includes(":")))) return "only `<commit>:<file>` was tried (a commit prints a patch)";
  if (c === "push") { // into a folder on this computer git starts a program of its own there, which gets none of APAD's settings: the hooks and the housekeeping of that folder run
    const to = words[0] ?? "", base = testSwitch("APAD_TEST_GITHUB_BASE"); if (!networkAddress(to) && !(base && to.startsWith(base))) return "its target must be the address of a server (a name can stand for a folder on this computer, whose hooks and housekeeping would run whatever APAD sets)";
  }
  return "";
}
/** What a git call is made for: its command and arguments; "outside" = a caller that runs only commands that stay out;
 *  "status" = a program that runs git itself, of the commands that enter only `git status` (the playbook's tools). */
export type For = string[] | "outside" | "status";
/** Does this git call never start git in a repository inside the folder? `status` and `diff` only with the option: a setting
 *  (`submodule.<name>.ignore`) outranks `-c diff.ignoreSubmodules`. */
export function staysOut(cmd: For | undefined): boolean {
  if (cmd === "outside") return true; if (!Array.isArray(cmd) || formWhy(cmd) || FORMS[cmd[0]].enters || FORMS[cmd[0]].keeps) return false;
  const [c, ...rest] = cmd, end = rest.indexOf("--"), o = end < 0 ? rest : rest.slice(0, end);
  return !/^(status|diff)$/.test(c) || o.some((x) => x.startsWith("--ignore-submodules=")) || (c === "diff" && o.includes("--cached"));
}
/** What each answer of the guard was made for. */
const madeFor = new WeakMap<string[], For | "any">();
const give = (args: string[], cmd: For | undefined) => { madeFor.set(args, cmd ?? "any"); return args; };
const never = (cmd: string[], why: string) => new Error(`APAD's own code (server/gitsafe.ts) does not run \`git ${cmd.join(" ").slice(0, 200)}\` in a folder someone else may have written: ${why}`);
/** A git call with the guard's answer `args` (null = a copy of an answer for calls that stay out): an Error, for whoever
 *  changes APAD's code, when the call has a form that was never tried, or could enter a repository inside the folder and
 *  the answer was not made for it. `files`: the names it gets are all files (an `add` of files enters nothing). */
export function mayRun(args: string[] | null, cmd: string[], files = false): void {
  const why = formWhy(cmd); if (why) throw never(cmd, why);
  const made = args && madeFor.get(args); if (staysOut(cmd) || made === "any" || (files && cmd[0] === "add") || (Array.isArray(made) && made.join("\0") === cmd.join("\0"))) return;
  throw never(cmd, "it can start git in a repository inside the folder, and the guard was not asked for this very call");
}
/** The whole command line of a git call in `dir` with the guard's answer: the one way APAD's code puts the two together.
 *  An empty answer is APAD's own repository, which needs no guard. */
export function inFolder(git: string, args: string[], dir: string, cmd: string[]): string[] { if (args.length) mayRun(args, cmd); return [git, ...args, "-C", dir, ...cmd]; }
/** The command line that has git run the playbook's bin/gate in `dir` ($GATE names the script; git brings its own `sh` on
 *  Windows). It starts only git calls that stay out of the repositories inside (config, rev-parse, symbolic-ref,
 *  for-each-ref), which inherit the overrides; no project's alias replaces one from the command line. */
export function gateCall(args: string[], dir: string, what: "install" | "join" | "refresh" | "status" | "remove"): string[] { return ["git", ...args, "-c", `alias.apad-gate=!exec sh "$GATE" ${what}`, "-C", dir, "apad-gate"]; }
/** Could this call do git's housekeeping? Of FORMS only the one that is it (SAFE_BASE); a program that runs git itself could. */
const housekeeps = (cmd: For | undefined) => cmd === undefined || cmd === "status" || (Array.isArray(cmd) && !!FORMS[cmd[0]]?.keeps);
const MAX_INNER = 200; // repositories inside one folder that are looked at; more than that is refused
const NO_LIST = "its list of files (.git/index) could not be read";
/** The repositories (gitlinks) among `<mode> … <TAB><name>` records of `ls-files --stage -z` or `ls-tree -z`; a string = why
 *  they cannot be told. */
function linksIn(o: Uint8Array | null): string[] | string {
  if (!o) return NO_LIST; const b = Buffer.from(o.buffer, o.byteOffset, o.byteLength), links: string[] = [];
  for (let at = 0; at < b.length; ) {
    const end = b.indexOf(0, at), tab = b.indexOf(9, at), mode = parseInt(b.toString("latin1", at, at + 6), 8); if (end < 0 || tab < 0 || tab > end || !mode) return NO_LIST;
    const name = b.subarray(tab + 1, end); at = end + 1; if ((mode & 0o170000) !== 0o160000) continue;
    if (!name.length || !isUtf8(name)) return NO_LIST; links.push(name.toString());
  }
  return links;
}
/** Commands known to take what they enter from the index alone. Any other (`commit -- <file>` begins with the last commit's
 *  list) is taken to go by the last commit too. */
const byIndex = (cmd: For | undefined) => cmd === "status" || (Array.isArray(cmd) && /^(add|status|diff|submodule|stash)$/.test(cmd[0]));
/** What the list of a repository's gitlinks is read from, as a mark: its index, the shared parts of a split one, and with
 *  `head` where its last commit is noted. Bytes of any size: a changed one is another list. null = cannot be told. */
function listMark(gitDir: string, head: boolean): string | null {
  let shared: string[]; try { shared = readdirSync(gitDir).filter((n) => n.startsWith("sharedindex.")).sort(); } catch { return null; }
  const m = ["index", ...shared, ...(head ? ["HEAD", "logs/HEAD"] : [])].map((n) => { const b = openFile(`${gitDir}/${n}`, Infinity); return b === "missing" ? "-" : b === "unread" ? null : hash(b); });
  return m.includes(null) ? null : [...shared, ...m].join();
}
/** The repositories recorded in a repository that was read, as git itself lists them (APAD never takes an index apart: only
 *  git reads every one as git does), under the very overrides the command will run with; these calls enter nothing. */
function* linksOf(r: Read, over: string[], git: string, head: boolean, env: Record<string, string>): Walk<string[] | string> {
  const at = [git, ...over, "-C", r.top || r.gitDir, `--git-dir=${r.gitDir}`, ...(r.top ? [`--work-tree=${r.top}`] : [])], out = new Set<string>();
  if (existsSync(`${r.gitDir}/index`) || env.GIT_INDEX_FILE) { const l = linksIn(yield { argv: [...at, "ls-files", "--stage", "-z"] }); if (typeof l === "string") return l; for (const x of l) out.add(x); }
  if (head) {
    const o: Uint8Array | null = yield { argv: [...at, "ls-tree", "-r", "-z", "--full-tree", "HEAD"] };
    // no answer: no commit yet, which git says itself, or a fault
    if (!o && !/ missing\r?\n$/.test(text(yield { argv: [...at, "cat-file", "--batch-check"], input: Buffer.from("HEAD^{tree}\n") }))) return "the list of files of its last commit could not be read";
    const l = o ? linksIn(o) : []; if (typeof l === "string") return "the list of files of its last commit could not be read"; for (const x of l) out.add(x);
  }
  return [...out];
}
/** Is there a repository at `at` for git to start in? It asks for the `.git` there alone; one that leads nowhere is none. */
function repoAt(at: string): boolean {
  const g = `${at}/.git`; let s: ReturnType<typeof statSync>; try { s = statSync(g); } catch (e) { return !absent(e); }
  if (s.isDirectory()) return true;
  const to = lineIn(openFile(g), at, "gitdir: "); return !to || folderOf(to) !== "-";
}
/** Why git must not be started where it could enter the repositories inside this one, to any depth; "" = it may: each of
 *  them was read in full and no setting of theirs needs an override. The fixed ones of SAFE_BASE reach git in there.
 *  `over`: the overrides of the command to come. Nothing locks an index against another program (git's own lock would stop
 *  the command itself), so the answer counts only while every index it came from still holds the same bytes at its end;
 *  else all is read again, and a folder that does not come to rest is refused. `lists`: lists made before under the same
 *  overrides, used again for the same bytes (a caller that asks several times); settings are never kept there. */
function* innerWhy(outer: Read, over: string[], env: Record<string, string>, git: string, cmd: For | undefined, lists: Lists = new Map()): Walk<string> {
  for (let i = 0; i < 3; i++) {
    const marks: [string, boolean, string | null][] = [], why = yield* innerOnce(outer, over, env, git, cmd, marks, lists);
    if (marks.every(([g, head, m]) => m !== null && listMark(g, head) === m)) return why;
    if (marks.some(([, , m]) => m === null)) return why || NO_LIST;
  }
  return "its list of files (.git/index) changed while APAD read it";
}
type Lists = Map<string, { mark: string; links: string[] }>;
function* innerOnce(outer: Read, over: string[], env: Record<string, string>, git: string, cmd: For | undefined, marks: [string, boolean, string | null][], lists: Lists): Walk<string> {
  const seen = new Set<string>(), todo: [Read, string][] = [[outer, ""]];
  while (todo.length) {
    const [r, at] = todo.shift()!, head = r === outer && !byIndex(cmd); if (!r.gitDir) continue; // git in an inner one runs `status`
    const mark = listMark(r.gitDir, head), had = lists.get(r.gitDir); marks.push([r.gitDir, head, mark]);
    const say = (p: string, why: string) => `${p ? `the git repository inside it at ${p}: ` : ""}${why}`, links = had && had.mark === mark ? had.links : yield* linksOf(r, over, git, head, env);
    if (mark !== null && typeof links !== "string") lists.set(r.gitDir, { mark, links });
    if (typeof links === "string") return say(at, links);
    if (links.length && !r.top) // no work tree: no place for them
      return say(at, "git did not say where its files are");
    for (const l of links) {
      const sub = `${r.top}/${l}`, name = at ? `${at}/${l}` : l; if (seen.has(sub)) continue;
      if (seen.size >= MAX_INNER) return `more than ${MAX_INNER} git repositories inside it`;
      seen.add(sub); if (!repoAt(sub)) continue;
      const i = yield* walk(sub, env, git, undefined, true, true);
      if (i.unread.length) return say(name, `its own git settings could not all be read (${i.unread[0]})`);
      const k = i.settings.find((s) => NO_OVERRIDE.test(s.key) || (risky(s) && !FIXED.has(s.key.toLowerCase()))); if (k) return say(name, `its own git setting ${k.key} can start a program`);
      todo.push([i, name]);
    }
  }
  return "";
}

/** Does the guard act on this key (an override, a refusal, an include that is followed, or no network)? For the check that
 *  asks git for all its keys. */
export const guarded = (key: string) => [RISKY, REQUIRED, NET_RISKY, NO_OVERRIDE, INCLUDE].some((r) => r.test(key)) || FIXED.has(key.toLowerCase());
/** (c): why APAD must not ask this folder's servers (null = it may). Read from the folder's own config files only, and
 *  from its `.lfsconfig` (the LFS server addresses git-lfs takes from the folder's files). */
export async function netRisk(dir: string, env: Record<string, string> = process.env as any, git = "git", known?: { settings: Setting[]; unread: string[]; top: string }): Promise<string | null> {
  const { settings, unread } = known ?? await ask(walk(dir, env, git), env); // known: what Guards.of() answered just now
  if (unread.length) return `its own git settings could not all be read: ${unread[0]}`;
  const top = known?.top || (await out([git, ...SAFE_BASE, "-C", dir, "rev-parse", "--show-toplevel"], env)).replace(WIN ? /\r?\n$/ : /\n$/, "");
  const lfs = top && existsSync(join(top, ".lfsconfig")) ? parseZ(await out([git, ...SAFE_BASE, "-C", dir, "config", "--no-includes", "-z", "--file", join(top, ".lfsconfig"), "--list"], env)) : [];
  for (const { key: k, value: v } of [...settings, ...lfs]) {
    if (/^protocol\.version$/i.test(k) || (/^protocol\.(.*\.)?allow$/is.test(k) && v === "never")) continue; // how to speak with the same server, or not at all
    if (NET_RISKY.test(k)) return `its own git setting ${k}`;
    if (/^remote\..*\.(url|pushurl)$/is.test(k) && !goodRemote(v.trim())) return `a remote address of a kind APAD does not use (${k})`;
    if (/^(branch\..*\.(remote|pushremote)|remote\.pushdefault)$/is.test(k) && !goodRemote(v)) return `a remote of a kind APAD does not use (${k})`; // a name or an address; `--upload-pack=…` would be an option
  }
  return null;
}

/** Why the guard refused (its answer holds REFUSE), in words for the user: "this project: <why>"; null = it did not. */
const whys = new WeakMap<string[], string>();
export const refusal = (args: string[]): string | null => (args.includes(REFUSE) ? whys.get(args) ?? "its own git settings hold one APAD cannot switch off" : null);
/** What the folder may not set and this user may: an ssh command, credential helpers (also for one address). */
const OWN = /^(core\.sshcommand|credential\.(.*\.)?helper)$/is;
const refused = (why: string) => { const args = [...SAFE_BASE, "-c", REFUSE]; whys.set(args, why); return args; }; // fail closed: git starts nothing in this folder
const unheld = (o: Read) => { const k = o.settings.find((s) => NO_OVERRIDE.test(s.key)); return k ? `its own git setting ${k.key} names a program that APAD cannot switch off` : ""; };
/** Everything the guard says of a folder, as steps: its settings and the overrides. */
function* guard(dir: string, env: Record<string, string>, git: string, basis?: Basis, cmd?: For, withTop = false): Walk<Read & { args: string[] }> {
  if (Array.isArray(cmd)) { const why = formWhy(cmd); if (why) throw never(cmd, why); }
  const out = staysOut(cmd), o = yield* walk(dir, env, git, basis, withTop || !out);
  if (o.unread.length) return { ...o, args: give(refused(`its own git settings could not all be read: ${o.unread[0]}`), cmd) };
  if (housekeeps(cmd)) { const why = unheld(o); if (why) return { ...o, args: give(refused(why), cmd) }; }
  const keys = riskyKeys(o.settings), eq = keys.find((k) => k.includes("="));
  let mine: Setting[] = [];
  if (keys.some((k) => OWN.test(k))) { // this user's own, as git reads them for this folder: in order, with every file they include
    const l = yield { argv: [git, ...SAFE_BASE, "-C", dir, "config", "--list", "--show-scope", "--includes", "-z"] };
    if (l) { const z = text(l).split("\0"); for (let i = 0; i + 1 < z.length; i += 2) if (!/^(local|worktree)$/.test(z[i])) mine.push(...parseZ(z[i + 1])); }
    else for (const scope of ["--system", "--global"]) mine.push(...parseZ(text(yield { argv: [git, "-C", dir, "config", scope, "--includes", "-z", "--list"] }))); // git before 2.26
    mine = mine.filter((s) => OWN.test(s.key));
  }
  const ssh = mine.filter((s) => /^core\.sshcommand$/i.test(s.key)).pop()?.value.trim() ?? "", helpers = mine.filter((s) => /^credential\./i.test(s.key));
  const args = give(assemble(keys, ssh, helpers), cmd); if (eq) whys.set(args, `its own git setting ${eq} cannot be switched off`);
  if (!out && !eq) { const why = yield* innerWhy(o, args, env, git, cmd); if (why) return { ...o, args: give(refused(why), cmd) }; }
  return { ...o, args };
}
/** The `-c` overrides for a git call in `dir`: SAFE_BASE + one neutral value per program-naming key its own config files
 *  set. Credential helpers: the folder's own are dropped, this user's own (global and system) are kept. `cmd`: the call
 *  they are for (an Error when it has a form that was never tried: FORMS); without it, or where it could start git in a
 *  repository inside the folder, those are read too (d). Put together with the call by inFolder. */
export async function repoGuard(dir: string, env: Record<string, string> = process.env as any, git = "git", basis?: Basis, cmd?: For): Promise<string[]> { return (await ask(guard(dir, env, git, basis, cmd), env)).args; }
/** repoGuard with what it was read from, for a caller that uses one answer for several git calls: sameBasis before each.
 *  `args`: for calls that stay out of the repositories inside; `all()`: for any other, their settings read
 *  anew, and git lists them again when the index changed (the basis does not say when one is added); for a program that
 *  runs `git status` there itself. */
export async function repoGuardBasis(dir: string): Promise<{ args: string[]; all: () => Promise<string[]>; basis: Basis }> {
  const env = process.env as any, basis: Basis = { dir, place: placeOf(dir), files: new Map() }, lists: Lists = new Map(), r = await ask(guard(dir, env, "git", basis, "outside", true), env);
  return { args: r.args, all: async () => { const why = refusal(r.args) ? "" : unheld(r) || await ask(innerWhy(r, r.args, env, "git", "status", lists), env); return give(why ? refused(why) : [...r.args], "status"); }, basis };
}
/** Does git refuse this folder because it belongs to another user? Then no setting of it was read, and the guard can only say that it could not
 *  read them. Asked as `walk` asks: a call that starts no program, whatever the folder's settings name. */
export async function ofAnother(dir: string, env: Record<string, string> = process.env as any): Promise<boolean> {
  const r = await run(["git", ...SAFE_BASE, "-C", dir, "rev-parse", "--git-dir"], { env: { ...env, LC_ALL: "C" }, timeout: limit(8000) }); return r.code !== 0 && /dubious ownership/.test(r.err);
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
export function repoGuardSync(dir: string, env: Record<string, string> = process.env as any, git = "git", cmd?: For): string[] { return askSync(guard(dir, env, git, undefined, cmd), env).args; }
/** What a folder's own settings say: the overrides (as repoGuardSync), the settings netRisk judges, and the top folder of
 *  its repository ("" = git did not say; it follows from the place and the settings, so it holds as long as they do). */
export interface Held { args: string[]; settings: Setting[]; unread: string[]; top: string; basis: Basis }
/** repoGuardSync and netRisk's reading for one caller that works in a few folders for a while (the private notes' worker):
 *  an answer is used again only while the repository's place and the bytes of every settings file it was read from, those
 *  that were not there too, are the same (sameBasis, before each use). Not kept: settings that could not all be read, and
 *  an answer that also holds this user's own settings (the ssh command, credential helpers), which no basis covers.
 *  For callers whose git commands stay out of the repositories inside the folder ("outside"): those are not read. */
export class Guards {
  private kept = new Map<string, Held>();
  /** The reading kept for a folder, as it is (null = none): with `holds`, later, it proves that no setting changed in between. */
  last(dir: string): Held | null { return this.kept.get(dir) ?? null; }
  holds(dir: string, h: Held | null): boolean { return !!h && this.kept.get(dir) === h && sameBasis(h.basis); }
  of(dir: string): Held {
    const was = this.kept.get(dir); if (was && sameBasis(was.basis)) return was;
    const env = process.env as any, basis: Basis = { dir, place: placeOf(dir), files: new Map() }, o = askSync(guard(dir, env, "git", basis, "outside", true), env), now: Held = { ...o, basis };
    if (o.unread.length || o.settings.some((s) => /^(core\.sshcommand$|credential\.)/i.test(s.key))) this.kept.delete(dir); else this.kept.set(dir, now);
    return now;
  }
}
/** Not a valid setting (no section): git stops before doing anything ("key does not contain a section"). */
export const REFUSE = "apad-refuses-a-git-setting-of-this-folder-it-cannot-override";
/** The keys to override: a credential helper always, as an empty one also takes this user's own away. */
function riskyKeys(list: Setting[]): string[] {
  const keys = list.filter((s) => risky(s) || /^credential\.(.*\.)?helper$/is.test(s.key)).map((s) => s.key), filters = new Set(keys.filter((k) => /^filter\./.test(k)).map((k) => k.slice(0, k.lastIndexOf("."))));
  return [...keys, ...list.map((s) => s.key).filter((k) => REQUIRED.test(k) && filters.has(k.slice(0, k.lastIndexOf("."))))];
}
function assemble(keys: string[], ssh: string, userHelpers: Setting[]): string[] {
  const args = [...SAFE_BASE], seen = new Set<string>();
  let helpers = false;
  for (const k of keys) {
    const l = k.toLowerCase(); if (seen.has(k)) continue; seen.add(k); // filter.A and filter.a are two filters
    if (k.includes("=")) { args.push("-c", REFUSE); continue; } // `-c` splits at the first `=`: no override can name this key, so git refuses to start
    if (/^credential\./.test(l) && l.endsWith(".helper")) { helpers = true; if (l !== "credential.helper") args.push("-c", `${k}=`); continue; }
    if (/^hook\./.test(l)) { const e = `${k.replace(/\.[^.]+$/, "")}.enabled`; if (!seen.has(e)) { seen.add(e); args.push("-c", `${e}=false`); } continue; } // config-based hooks: core.hooksPath does not stop them
    args.push("-c", `${k}=${l === "core.sshcommand" ? ssh || "ssh" : neutral(k)}`);
  }
  if (helpers) { // an empty value empties the list, those for one address too; then this user's own again, in git's order
    args.push("-c", "credential.helper=");
    for (const h of userHelpers) if (!h.key.includes("=")) args.push("-c", `${h.key}=${h.value}`);
  }
  return args;
}
