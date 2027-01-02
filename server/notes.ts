// D101 Private notes, the engine: a project's `agent/private/` folder (the mount) is a git repository of its own, on
// branch `p/<id>` of the user's private notes repository (GitHub, found or created by server/github.ts); the
// repository's `main` holds the marker (`apad-notes.json`), one `projects/<id>.json` per project and one
// `devices/<id>.json` per device (server/notes-devices.ts), cloned into the personal folder's `notes/main/`. Nothing here is ever part of the project's tracked text (D101b).
//  init  find or create the repository; make the mount a repository IN PLACE (its files kept byte for byte, nothing
//        overwritten); write the mount's .gitattributes, .gitignore, README.md and .here only when missing; join the
//        notes another device already sent (as a sync does, without sending).
//  sync  the repository still private (else stop) → fetch → upload checks (a secret, a link, a nested repository, a
//        file over 1 MB, a name Windows cannot hold or two names differing only by case: left out, named with the
//        reason) → commit as this device → merge (union for log files; histories that began apart too) → push. Of a
//        note changed on both sides both versions are kept, as two files, lists and logs of tasks as one (server/notes-both.ts). A file changed by
//        another program while the sync runs, or one git ignores here, is never overwritten: the sync stops instead.
//        All notes gone from the folder = a cleanup: they come back from the last commit and no deletion is sent.
// One APAD at a time in a mount (notegit.takeLock). A project's folder may bring git settings of its own: git calls in
// it carry server/gitsafe.ts's overrides, and settings that could lead the notes elsewhere stop the sync.
// git runs through server/notegit.ts (the token only as a github.com header in this one process's environment, never
// in argv or a repository's config; no prompts, no hooks, windowsHide). Same code on Linux and Windows.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isUtf8 } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { Guards, netRisk, parseZ, REFUSE, repoGuardSync, type Held } from "./gitsafe";
import { gitEnded, MAX_NOTE, runGit, runGitNet, takeLock, type GitCtx } from "./notegit";
import { DEVICE_FILE, deviceEmail, deviceFile, deviceId, deviceText, entryFor, fileSafe, namedAs, nameIssue, offOf, parseDevice, unsentEntry, readDevices, clashWords, thisSystem, today, type Device } from "./notes-devices";
import { authorName, endAfter, indexLines, lastBy, treeFrom, treeWith, type Author, type Clash } from "./notes-both";
import { knownSecrets } from "./config";
import { where } from "./layout";
import { COPY, hasRecord, layRecord, placeOf, writerOf, type Lives } from "./place";
import { alive, renameRetry, writeAtomic } from "./os";
import { nameProblem, real, samePath } from "./paths";
import { limit, testSwitch } from "./testswitch";
import { MARKER, NOTES_REPO, findOrCreate, noAnswer, signIn, stillPrivate, whoami, type Found, type Repo } from "./github";
import type { Auth } from "./release";
export { LOCAL_MAX_MS, MAX_NOTE, NET_MAX_MS, NET_STALL_S } from "./notegit";
import { localValues, Scanner } from "../tools/leak-check";
import { memoryLines, wholeKeys } from "./memory-secrets";

export const ATTRIBUTES = "* -text\nlog.md merge=union\n*.log.md merge=union\n";
// the default ignore file (a folder of large or generated files is added to it by hand before the first sync; nested
// repositories, links and big files are left out by the upload checks whatever it says)
export const IGNORE = ["/.here", "*.bundle", "*.png", "*.jpg", "*.jpeg", "*.webp", "*.gif", "*.zip", "*.pyc", "__pycache__/"].join("\n") + "\n";
export const README = `# Private notes for this project. Never committed to the project; synced between the maintainer's devices by \`./apad notes sync\`.
handoff/<device>.md   what is in flight on that device. Write only this device's (its name: .here). Read all at start.
decisions/            decisions, with date and device. *-sources.log.md: one line per item.
log.md                history, one line per entry, newest last. Append only.
tools/<device>.md     commands, paths and accounts that exist only on that device.
RULES.md              rules that hold only on the maintainer's machines.
review/ tasks/ design-notes/   reports, finished task logs, designs.
terms.txt             words that must not appear in tracked files (one per line; re: for a pattern).
No password, token or key in any file here.
`;

export interface Ctx {
  apad: string;                 // the APAD folder (its secrets are searched for, its personal folder holds the store)
  project?: string;             // the project whose notes these are; default the APAD folder itself (a development checkout)
  mount?: string;               // default <project>/agent/private
  store?: string;               // default <apad>/PERSONAL/notes
  git?: string[];               // the git program (tests: a recorder)
  token?: string;               // the settings' GitHub token; none = the GitHub CLI's sign-in
  create?: boolean;             // false: a repository that is not there is not made (a round by itself)
  owner?: string;               // the GitHub account private notes were turned on for: signed in as another one, nothing is read or written on GitHub
  still?: () => Promise<boolean>; // asked again before anything is made or sent: is the user's yes still so? none = yes
  gh?: string[] | null;         // the GitHub CLI (tests: a stand-in); undefined = the real one
  out?: (line: string) => void;
  guards?: Guards;              // what the folders' own git settings said, kept by a caller of several calls (the portal's worker); none = read anew by each call
}
export type LeftKind = "secret" | "link" | "repository" | "big" | "name" | "case" | "unreadable" | "listed" | /** Claude's memory, which the user chose to leave out */ "memory-out";
/** A file that is not sent, and why; `line` = where a secret seems to be (never its value). */
export interface Left { path: string; why: string; kind: LeftKind; line?: number; /** (secret) all such lines, where there are several */ lines?: number[]; /** (listed, link) another device changed it, or something under it, since this one leaves it out: that is on GitHub and not taken over here */ elsewhere?: true }
/** account: signed in to GitHub as another account (`text` = its name) than the one private notes were turned on for. */
export type Trouble = { kind: "account" | "offline" | "public" | "right" | "signin" | "gone" | "taken" | "git"; text: string; /** of `offline`: GitHub gave no answer at all, as without a network */ none?: true; /** of `account`, in the page's words: the one signed in now */ account?: string };
/** What a call did, for a caller that shows it in its own words (the lines are the developer command's).
 *  state: synced = the same on GitHub · waiting = recorded here, not sent (trouble says why; null = asked not to, or
 *  nothing attached) · held = a file here is in the way of a received one, or
 *  changed meanwhile (`held` names them) · busy = another APAD works in this folder · stopped = nothing was done. */
export interface Outcome {
  state: "synced" | "waiting" | "held" | "busy" | "stopped"; trouble: Trouble | null;
  notes: number; bytes: number; sent: number; received: number; /** notes brought back after a cleanup */ back: number; /** it wrote files here: received, brought back, second ones, APAD's own */ wrote: boolean;
  /** recorded here and not on GitHub */ unsent: boolean; /** second files made, for notes changed on both sides */ both: string[];
  left: Left[]; held: string[]; /** those of them that the other device deleted */ heldGone?: string[]; /** this device's and GitHub's commit */ here: string; other: string;
}
export interface Result extends Outcome { ok: boolean; lines: string[] }
const outcome = (): Outcome => ({ state: "stopped", trouble: null, notes: 0, bytes: 0, sent: 0, received: 0, back: 0, wrote: false, unsent: false, both: [], left: [], held: [], here: "", other: "" });
/** A file that counts as a note: not git's own, not the device's name, not the folder's README. */
export const isNote = (rel: string) => !/^(\.git[^/]*|\.here|README\.md)$/.test(rel);
/** GitHub's or git's answer → the kind of trouble. */
function troubleKind(status: number | undefined, words = ""): Trouble["kind"] {
  if (status === 401 || /\b401\b|Authentication failed|could not read (Username|Password)|Invalid username or password/i.test(words)) return "signin";
  if (status === 403 || /\b403\b|Permission to .* denied|denied to /i.test(words)) return "right";
  if (status === 404 || status === 301 || /Repository not found|\b404\b/i.test(words)) return "gone";
  return "offline";
}
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const REPO_RE = /^[A-Za-z0-9_-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
/** A project's address as kept on `main`: owner/name on GitHub, host/path/name elsewhere. */
const ADDRESS_RE = /^[a-z0-9][a-z0-9.:-]*(\/[a-z0-9._~+-]+)+$/;
const projectDir = (c: Ctx) => c.project ?? c.apad;
const mountOf = (c: Ctx) => c.mount ?? join(projectDir(c), "agent", "private");
/** What a folder's own git settings say: the caller's kept reading, else read now. */
/** Its overrides are for commands that stay out of a repository inside the folder (gitsafe.staysOut), as all of the notes' are:
 *  such a repository is never a note, and `add` gets only names of files. */
const guardOf = (c: Ctx, dir: string) => (c.guards ?? new Guards()).of(dir), kept = (c: Ctx): Ctx => (c.guards ? c : { ...c, guards: new Guards() });
/** The git calls in a mount: always this very repository and folder (whatever its settings or the environment say), its
 *  own program-naming settings overridden (gitsafe), no link ever written, a renamed note never matched with another. */
const inMount = (c: Ctx): GitCtx => { const M = mountOf(c); return { git: c.git, ended: () => gitEnded(join(M, ".git")), pre: [...guardOf(c, M).args, `--git-dir=${join(M, ".git")}`, `--work-tree=${M}`, "-c", "core.symlinks=false", "-c", "core.bare=false", "-c", "merge.renames=false"] }; };
const refusedBy = (m: GitCtx) => !!m.pre?.includes(REFUSE);
const storeOf = (c: Ctx) => c.store ?? join(c.apad, "PERSONAL", "notes");
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
/** The address git uses: GitHub's plain https address (no token in it); tests: a folder of bare repositories. */
export const remoteUrl = (owner: string, name: string) => testSwitch("APAD_TEST_GITHUB_BASE") ? join(testSwitch("APAD_TEST_GITHUB_BASE")!, owner, `${name}.git`) : `https://github.com/${owner}/${name}.git`;

/** The name in a mount's `.here`, "" = none. It stays as it is for ever: it is the name of the device's own files there. */
export function hereName(mount: string): string { const h = read(join(mount, ".here")).trim(); return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(h) ? h : ""; }
/** Was the user told, in this APAD folder, that the notes carry the record of stages too (D101)? Until then none is laid, and
 *  where a line on the page told it, none before `recordFrom`: a "no" then comes in time. A clock that was set back holds nothing longer. */
const recordTold = (c: Ctx): { told: boolean; open: boolean } => { const p = json(read(join(storeOf(c), "portal.json"))), told = p?.recordTold === true; return { told, open: told && !recordHeld(p.recordFrom) }; };
export const RECORD_WAIT = 15 * 60e3, recordHeld = (from: unknown) => { const left = (Number(from) || 0) - Date.now(); return left > 0 && left <= RECORD_WAIT; };
/** (m) Claude's own memory */
const UNDER_MEMORY = /^memory\//i;
/** Did the user, in this APAD folder, leave it out? Then what changes under `memory/` is held here, whoever wrote it; what the last commit has goes where the notes go, what comes from other devices is received. */
const memoryOut = (c: Ctx) => !c.mount && json(read(join(storeOf(c), "portal.json")))?.memory === "out", MEMORY_OUT_WHY = "project memory, left out by you; what is on GitHub already stays there";
/** This device as it records: the name the user gave it (its entry among the devices), else as before there were any. */
const me = (c: Ctx): { name: string; email: string; named: boolean } => { const id = deviceId(), d = readDevices(join(storeOf(c), "main")).find((x) => x.id === id); return { name: d?.name ?? deviceName(mountOf(c)), email: deviceEmail(id), named: !!d }; };
/** The name of this device's own files in a mount: its `.here` (never synced), else the computer's name. */
export function deviceName(mount: string): string {
  const h = hereName(mount); if (h) return h;
  return (hostname().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "device").slice(0, 64);
}
const author = (name: string, email = "apad-notes@invalid") => ({ GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email });

/** A git origin → the project's address and id, the same on every device: `owner/name` and `owner--name` on GitHub,
 *  `host/path/name` and `host--path--name` elsewhere (lower case; no sign-in of the address in either). null = no address
 *  another device could know it by: a folder, this very computer, a name only this computer's settings explain. Two
 *  addresses never share an id: where the joined form could be read two ways, or is too long, a hash of the address
 *  is part of it. */
export function addressOf(origin: string): { id: string; address: string } | null {
  { const base = testSwitch("APAD_TEST_GITHUB_BASE"); if (base && origin.startsWith(base)) origin = `https://github.com${origin.slice(base.length).replaceAll("\\", "/")}`; } // a private copy made in a test: remoteUrl's way back
  const u = origin.trim(), m = u.match(/^(https?|ssh|git):\/\/(?:[^/@]*@)?([^/:@]+)(?::(\d+))?\/+(.+)$/i) ?? (/:\/\//.test(u) ? null : u.match(/^()(?:[^/@:\\]+@)?([^/:@\\]{2,}):()(?!\\)(.+)$/));
  if (!m) return null;
  const web = /^http/i.test(m[1] ?? ""), port = web && m[3] && m[3] !== (m[1].toLowerCase() === "https" ? "443" : "80") ? `:${m[3]}` : "";
  let host = m[2].toLowerCase().replace(/^www\.(?=github\.com$)/, ""); if (host === "ssh.github.com") host = "github.com";
  const path = m[4].replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase().split("/").filter(Boolean);
  const hash = (x: string) => createHash("sha256").update(x).digest("hex").slice(0, 12), named = (id: string, x: string) => { // what git takes as a branch name, and ID_RE as an id
    const fit = id.replace(/\.{2,}/g, ".").replace(/\.$/, ""), full = /\.\.|\.lock$|\.$/.test(id) ? `${fit}--${hash(x)}` : id;
    return full.length <= 100 ? full : `${fit.slice(0, 80)}--${hash(x)}`; };
  if (host === "github.com") { const [o, n] = path; return path.length === 2 && REPO_RE.test(`${o}/${n}`) ? { id: named(`${o}--${n}`, `${o}/${n}`), address: `${o}/${n}` } : null; }
  if (!host.includes(".") || /^127\.|\.localhost$/.test(host) || path.length < 1 || path.some((x) => /^\.+$/.test(x))) return null;
  const address = [host + port, ...path.map((x) => x.replace(/%7e/g, "~"))].join("/"); if (!ADDRESS_RE.test(address)) return null;
  const plain = address.replace(/:/g, "--").split("/").join("--"), clear = !port && path.every((x) => /^[a-z0-9._]+(-[a-z0-9._]+)*$/.test(x)) && plain.length <= 90;
  const id = clear ? plain : `${plain.replace(/[^a-z0-9._-]/g, "-").slice(0, 80)}--${hash(address)}`;
  return { id: named(id, address), address };
}
/** The project's id and address from its git origin. */
export function projectOf(c: Ctx): { id: string; address: string } | null {
  return addressOf(runGit(inProject(c), projectDir(c), ["remote", "get-url", "origin"]).out);
}
const inProject = (c: Ctx): GitCtx => ({ git: c.git, pre: guardOf(c, projectDir(c)).args });

const writeIfMissing = (f: string, text: string, made: string[], name: string) => { if (!isThere(f)) { /* a link that leads nowhere is there: written, it would make a file outside */ writeFileSync(f, text); made.push(name); } };

// ---------------- the repository ----------------
export type Ensured = { ok: true; found: "ours" | "created" | "adopted"; a: Auth; repo: Repo; full: string; url: string; reg: string; sent: { ok: boolean; why: string } | null; /** GitHub's branches as it named them at this contact: `p/<id>` → commit; none = not asked, or no answer */ heads?: Record<string, string> }
  | { ok: false; kind: "clone"; why: string; found: "ours" | "created" | "adopted"; a: Auth; repo: Repo; full: string; url: string }
  | { ok: false; kind: "none" | "local" | "refused" | "account" | "ended"; why: string; status?: number };
/** Files for the repository's `main` (null = removed), and the commit's words. Asked again when another device was faster. */
export type Register = (reg: string) => { files: Record<string, string | null>; message: string } | null;
/** The private repository (D101): signed in with the settings' GitHub token, else the GitHub CLI's (github.signIn);
 *  found by name and marker or created private (github.findOrCreate); its `main` cloned into the personal folder's
 *  `notes/main/` and the marker kept there. `register` adds files to the same commit on `main` (notes: a project's
 *  entry). kind none = no sign-in, local = GitHub not reached or refused the sign-in, refused = a repository of that
 *  name that is public or not ours (left untouched), clone = found but not downloaded, account = signed in as another
 *  account than `Ctx.owner` (`why` = its name; its repository is not looked at).
 *  Several devices write `main`: each time it is set to GitHub's, the own files are written on it and sent; when
 *  another device was faster the whole step is done again (MAIN_TRIES). */
export const MAIN_TRIES = 3;
export async function ensureRepo(c: Ctx, o: { token?: string; device?: string; register?: Register; /** recorded here, not sent now */ hold?: boolean } = {}): Promise<Ensured> {
  const a = signIn(o.token ?? c.token ?? "", c.gh);
  if (!a) return { ok: false, kind: "none", why: "no GitHub sign-in on this computer" };
  const me = await whoami(a);
  if (!me.ok) return { ok: false, kind: "local", why: me.why, status: me.status };
  if (c.owner !== undefined && me.login.toLowerCase() !== c.owner.toLowerCase()) return { ok: false, kind: "account", why: me.login };
  const ended = async () => !!c.still && !(await c.still()), END = { ok: false as const, kind: "ended" as const, why: "This was switched off meanwhile." }; if (await ended()) return END;
  const f: Found = await findOrCreate(a, me.login, NOTES_REPO, c.create !== false); if (await ended()) return END;
  if (f.state === "local" || f.state === "refused") return { ok: false, kind: f.state, why: f.why, status: f.status };
  const repo = f.repo, full = `${repo.owner}/${repo.name}`, url = remoteUrl(repo.owner, repo.name), found = f.state;
  const reg = join(storeOf(c), "main"); mkdirSync(storeOf(c), { recursive: true });
  // one at a time, the first download included, so the lock stands beside the clone; another holder is waited for a while
  const take = () => takeLock(join(reg, ".git"), join(storeOf(c), "main.lock"));
  let lock = take(); for (let i = 0; lock === "busy" && i < 100; i++) { await Bun.sleep(limit(100)); lock = take(); }
  if (lock === "busy") return { ok: false, kind: "local", why: "Another APAD on this computer is working with the notes repository right now." };
  if ("error" in lock) return { ok: false, kind: "local", why: `The personal folder cannot be written (${lock.error}).` };
  try {
    const m: Ctx & GitCtx = { ...c, ended: () => gitEnded(join(reg, ".git")) }; let fresh = false;
    // a clone of another repository (another account, or one made anew under the same name): it only repeats what is on GitHub
    if (existsSync(join(reg, ".git"))) { const g = (...x: string[]) => runGit(m, reg, x).out.trim(), id = json(g("show", `${MAIN}:${MARKER}`))?.repo_id; if (g("config", "remote.origin.url") !== url || (id && id !== repo.id)) rmSync(reg, { recursive: true, force: true }); }
    if (!existsSync(join(reg, ".git"))) { // downloaded aside: a download that was cut off never counts as the clone
      const part = join(storeOf(c), "main.part"); rmSync(part, { recursive: true, force: true });
      const cl = await runGitNet(c, storeOf(c), ["clone", "-q", "--no-checkout", url, "main.part"], { token: a.token });
      let why = cl.code !== 0 ? cl.why : "";
      if (!why) { for (const [k, v] of [["core.autocrlf", "false"], ["core.longpaths", "true"], ["core.symlinks", "false"]]) runGit(c, part, ["config", k, v]); try { renameRetry(part, reg); fresh = true; } catch (e) { why = (e as Error).message; } }
      if (why) { rmSync(part, { recursive: true, force: true }); return { ok: false, kind: "clone", why, found, a, repo, full, url }; }
    }
    const w = await writeMain(m, reg, a, repo, fresh, o); tidy(join(reg, ".git"), () => () => runGit(m, reg, TIDY, { max: TIDY_MAX_MS })); // every project's notes are downloaded here too
    return { ok: true, found, a, repo, full, url, reg, ...w };
  } finally { lock.release(); }
}
const MAIN = "refs/remotes/origin/main";
/** `git ls-remote --heads` → GitHub's branches: `main`, `p/<id>` → commit. */
const headsIn = (out: string): Record<string, string> => Object.fromEntries(out.split(/\r?\n/).flatMap((l) => { const m = l.match(/^([0-9a-f]{40,64})\trefs\/heads\/(main|p\/\S+)$/); return m ? [[m[2], m[1]]] : []; }));
/** project id → the commit of its notes. */
const tipsIn = (heads: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(heads).flatMap(([b, id]) => (b.startsWith("p/") ? [[b.slice(2), id]] : [])));
/** Which commit the notes of each project are at on GitHub, and `main`: one question, nothing is downloaded, written or sent. Asked only
 *  with the sign-in of the account private notes are on for. null = it is not told; "none" = GitHub gave no answer at all, as without a network. */
export async function tipsOf(c: Ctx, repo: string): Promise<{ main: string; tips: Record<string, string> } | "none" | null> {
  const reg = join(storeOf(c), "main"), a = REPO_RE.test(repo) && existsSync(join(reg, ".git")) ? signIn(c.token ?? "", c.gh) : null; if (!a) return null;
  const me = await whoami(a), [ow, nm] = repo.split("/"); if (!me.ok) return noAnswer(me.why) ? "none" : null; if (me.login.toLowerCase() !== (c.owner ?? ow).toLowerCase()) return null;
  const ls = await runGitNet(c, reg, ["ls-remote", "--heads", remoteUrl(ow, nm)], { token: a.token }); if (ls.code !== 0) return null;
  const heads = headsIn(ls.out); return { main: heads.main ?? "", tips: tipsIn(heads) };
}
const json = (s: string): any => { try { return JSON.parse(s); } catch { return null; } };
const addressesOf = (s: string): string[] => { const x = json(s)?.addresses; return Array.isArray(x) ? x.filter((v) => typeof v === "string") : []; };
export const projectEntry = (addresses: string[]) => JSON.stringify({ addresses: [...new Set(addresses)].sort() }, null, 1) + "\n";
async function writeMain(c: Ctx & GitCtx, reg: string, a: Auth, repo: Repo, fresh: boolean, o: { device?: string; register?: Register; hold?: boolean }): Promise<{ sent: { ok: boolean; why: string } | null; heads?: Record<string, string> }> {
  const g = (...x: string[]) => runGit(c, reg, x), rev = (r: string) => g("rev-parse", "--verify", "--quiet", r).out.trim(); let heads: Record<string, string> | undefined;
  const end = (sent: { ok: boolean; why: string } | null) => ({ sent, ...(heads ? { heads } : {}) }), refs = (): Record<string, string> => Object.fromEntries(g("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/main", "refs/remotes/origin/").out.split(/\r?\n/).filter(Boolean).map((l) => l.split(" ") as [string, string]));
  for (let round = 1; ; round++) {
    const load = () => runGitNet(c, reg, ["fetch", "-q", "origin"], { token: a.token }); // no answer: on with what is known here; the sending then says why
    if (round > 1) await load();
    let at = refs();
    if (!fresh && round === 1) { // GitHub is asked once which commit each branch is at; downloaded only when one of them is not here yet
      const ls = await runGitNet(c, reg, ["ls-remote", "--heads", "origin"], { token: a.token });
      if (ls.code === 0) heads = headsIn(ls.out);
      if (heads && Object.entries(heads).some(([b, id]) => at[`refs/remotes/origin/${b}`] !== id)) { await load(); if (at[MAIN] !== heads.main) at = refs(); }
    }
    const there = at[MAIN] ?? "", mine = at["refs/heads/main"] ?? "";
    // registrations recorded here and never sent (a refused push, also an older APAD's): written again on GitHub's version
    const kept: Record<string, string> = {}; let base = "";
    if (there && mine && mine !== there && g("merge-base", "--is-ancestor", mine, there).code !== 0) {
      base = g("merge-base", mine, there).out.trim();
      for (const p of g(...(base ? ["diff", "--name-only", "-z", "--diff-filter=AM", base, mine] : ["ls-tree", "-r", "--name-only", "-z", mine])).out.split("\0")) if (/^projects\/[^/]+\.json$/.test(p) || p === deviceFile(deviceId())) kept[p] = g("show", `${mine}:${p}`).out;
    }
    g("symbolic-ref", "HEAD", "refs/heads/main");
    if (there) { const r = g("reset", "-q", "--hard", there); if (r.code !== 0) return end({ ok: false, why: r.why }); }
    const names = new Set<string>(), put = (files: Record<string, string | null>) => {
      for (const [rel, text] of Object.entries(files)) {
        const p = join(reg, ...rel.split("/"));
        if (text === null) { names.delete(rel); rmSync(p, { force: true }); g("rm", "-q", "--cached", "--ignore-unmatch", "--", rel); continue; }
        mkdirSync(dirname(p), { recursive: true }); if (!existsSync(p) || read(p) !== text) writeFileSync(p, text);
        names.add(rel);
      }
    };
    put(Object.fromEntries(Object.entries(kept).flatMap(([rel, t]): [string, string | null][] => { const now = read(join(reg, ...rel.split("/"))); 
      const id = rel.match(DEVICE_FILE)?.[1]; if (id) {
        const m = parseDevice(id, t), d = m && unsentEntry(m, base ? parseDevice(id, g("show", `${base}:${rel}`).out) : null, parseDevice(id, now)); t = d ? deviceText(d) : t; return d && !namedAs(readDevices(reg), d.name, [id, ...d.was]) ? /* another device took the name meanwhile: asked again, never sent */ [[rel, t], ...d.was.map((w) => deviceFile(w)).filter((f) => DEVICE_FILE.test(f)).map((f): [string, null] => [f, null])] : []; }
      return [[rel, addressesOf(t).every((x) => addressesOf(now).includes(x)) && now ? now : projectEntry([...addressesOf(now), ...addressesOf(t)])]]; })));
    const r = o.register?.(reg);
    put({ [MARKER]: JSON.stringify({ apad_private_notes: 1, repo_id: repo.id }) + "\n", ...(r?.files ?? {}) });
    // all in one call, also those whose text was there already: a run that was cut off may have written one and not taken it in
    { const ad = runGit(c, reg, ["update-index", "--add", "-z", "--stdin"], { input: [...names].join("\0") + "\0" }); if (ad.code !== 0) return end({ ok: false, why: ad.why }); }
    if (g("diff", "--cached", "--quiet").code !== 0) {
      const cm = runGit(c, reg, ["commit", "-q", "-m", r?.message ?? "notes: marker"], { env: o.device ? author(o.device) : author(me(c).name, me(c).email) });
      if (cm.code !== 0) return end({ ok: false, why: cm.why });
    }
    const head = rev("HEAD"); if (!head || head === there) return end(null);
    if (c.still && !(await c.still())) return end({ ok: false, why: "This was switched off meanwhile." });
    if (o.hold) return end({ ok: false, why: "not sent yet: the last tries failed" });
    const pu = await runGitNet(c, reg, ["push", "-q", "origin", "HEAD:refs/heads/main"], { token: a.token });
    if (pu.code === 0) return end({ ok: true, why: "" });
    if (round >= MAIN_TRIES || !/rejected|non-fast-forward|fetch first|cannot lock ref/i.test(pu.err + pu.why)) return end({ ok: false, why: pu.why });
  }
}

// ---------------- this device among the devices ----------------
export type Named = { ok: true; me: Device; devices: Device[]; /** GitHub has it (false: recorded here, sent with the next contact) */ sent: boolean; repo: string } | { ok: false; why: string; clash?: Device; trouble?: Trouble };
const notReached = (e: Exclude<Ensured, { ok: true }>): Trouble => ({ kind: e.kind === "account" ? "account" : e.kind === "none" ? "signin" : e.kind === "refused" ? (/ is public/.test(e.why) ? "public" : "taken") : troubleKind("status" in e ? e.status : undefined, e.why), text: e.why, ...(noAnswer(e.why) ? { none: true as const } : {}) });
/** Write this device's entry: its first name, a new one, or only that it was seen today (nothing is written when that
 *  stands already, so at most once a day). Judged against GitHub's list as it is at that moment. A name another device
 *  has is refused, whatever the letter case, unless `sameAs` says that entry is this very machine, set up again. An
 *  entry removed on another device comes back. `was`: names this machine had elsewhere (the `.here` of its folders). */
export async function keepDevice(c: Ctx, o: { name: string; sameAs?: string; was?: string[]; day?: string }): Promise<Named> {
  const bad = nameIssue(o.name); if (bad) return { ok: false, why: bad };
  let made: ReturnType<typeof entryFor> | null = null;
  const e = await ensureRepo(c, { register: (reg) => {
    made = entryFor(readDevices(reg), { id: deviceId(), system: thisSystem(), day: o.day ?? today() }, { name: o.name, sameAs: o.sameAs, was: [...(o.was ?? []), hereName(mountOf(c))] });
    if ("clash" in made) return null;
    return { files: { [deviceFile(made.entry.id)]: deviceText(made.entry), ...Object.fromEntries(made.gone.map((id) => [deviceFile(id), null])) }, message: "notes: devices" };
  } });
  if (!e.ok) return { ok: false, why: e.why, trouble: notReached(e) };
  const m = made as ReturnType<typeof entryFor> | null;
  if (!m || "clash" in m) return { ok: false, why: m ? clashWords(m.clash) : "The list of devices could not be written.", ...(m ? { clash: m.clash } : {}) };
  return { ok: true, me: m.entry, devices: readDevices(e.reg), sent: e.sent?.ok !== false, repo: e.full };
}
/** A project that syncs, for `main`: its id and the address it has now. `fixed`: the id is its folder's own, or this
 *  device already found it on `main`; else it is only made from the address. */
export interface Registered { id: string; address: string; fixed: boolean }
/** The projects the user stopped in this APAD folder, by id (`off`), and which stop and which start `main` was not told of yet. */
export interface Stopped { off: string[]; stop: string[]; start: string[] }
/** The start of a round: what GitHub's `main` says now, this device seen today, with the projects stopped on it, and the addresses of the projects that
 *  sync. Never makes a repository. A device that is not listed any more is listed again, by `name`. A project whose
 *  address `main` has under another id (another device knew it before its address changed) gets no second entry. */
export async function openRound(c: Ctx, o: { name: string; was?: string[]; projects: Registered[]; day?: string; /** what another APAD folder of this computer wrote stays */ stopped?: Stopped; /** what this device writes is not sent now: the last tries failed */ hold?: boolean }): Promise<{ ok: true; repo: string; sent: boolean; /** project id → the commit of its notes on GitHub, as of now */ tips?: Record<string, string> } | { ok: false; trouble: Trouble }> {
  const e = await ensureRepo({ ...c, create: false }, { hold: o.hold, register: (reg) => {
    const list = readDevices(reg), id = deviceId(), day = o.day ?? today(), prev = list.find((d) => d.id === id), was = prev ? (o.was ?? []).filter((w) => w && w !== prev.name && !prev.was.includes(w)) : [];
    const e = prev ? { entry: { ...prev, system: thisSystem(), seen: prev.seen > day ? prev.seen : day, was: [...prev.was, ...was] } } : entryFor(list, { id, system: thisSystem(), day }, { name: o.name, was: o.was }); // its own name stands, also where two devices chose the same one apart
    const entries = join(reg, "projects"), text = (pid: string) => read(join(entries, `${pid}.json`)); let names: string[] = []; try { names = readdirSync(entries); } catch {}
    if ("entry" in e && o.stopped) { // an entry that is new says all of them; never a project that `main` does not name
      const { off, stop, start } = o.stopped, { off: was = [], ...rest } = e.entry; e.entry = { ...rest, ...offOf([...was.filter((x) => !start.includes(x)), ...(prev ? stop : off).filter((x) => names.includes(`${x}.json`))]) }; }
    const known = new Set(names.flatMap((f) => addressesOf(read(join(entries, f))))), files: Record<string, string> = {};
    for (const p of o.projects) if (p.fixed || text(p.id) || !known.has(p.address)) files[`projects/${p.id}.json`] = projectEntry([...addressesOf(files[`projects/${p.id}.json`] ?? text(p.id)), p.address]);
    return { files: { ...("entry" in e ? { [deviceFile(id)]: deviceText(e.entry) } : {}), ...files }, message: "notes: devices and projects" };
  } });
  if (!e.ok) return { ok: false, trouble: notReached(e) };
  if (e.sent?.ok === false && troubleKind(undefined, e.sent.why) !== "offline") return { ok: false, trouble: { kind: troubleKind(undefined, e.sent.why), text: e.sent.why } };
  return { ok: true, repo: e.full, sent: e.sent?.ok !== false, ...(e.heads ? { tips: tipsIn(e.heads) } : {}) };
}
/** Take a device that is no longer used off the list: its notes and versions stay. Not this one. */
export async function removeDevice(c: Ctx, id: string): Promise<{ ok: true; devices: Device[] } | { ok: false; why: string; trouble?: Trouble }> {
  if (!DEVICE_FILE.test(deviceFile(id)) || id === deviceId()) return { ok: false, why: "Only another device can be removed from the list." };
  const e = await ensureRepo(c, { register: () => ({ files: { [deviceFile(id)]: null }, message: "notes: devices" }) });
  if (!e.ok) return { ok: false, why: e.why, trouble: notReached(e) };
  if (e.sent?.ok === false) return { ok: false, why: e.sent.why, trouble: { kind: troubleKind(undefined, e.sent.why), text: e.sent.why } };
  return { ok: true, devices: readDevices(e.reg) };
}

// ---------------- a project as it stands, setting its folder up, and stopping it ----------------
export interface Facts {
  own: boolean; /** its git origin, as `address` and the id made from it */ address: string; id: string;
  /** the folder is there, a real one */ folder: boolean; attached: string; /** the repository the folder is set to */ repo: string; off: boolean; /** a repository APAD did not make */ foreign: boolean; /** `agent/private` is a link or a file */ link: boolean; tracked: boolean; /** the project's own rules undo APAD's ignore line */ taken: boolean; here: string;
  has: boolean; /** the record of its stages is there, its own or another device's copies */ record?: true; notes: number; bytes: number; left: Left[]; /** changes when a file here does */ sig: string;
}
const ALL = "*"; // the ignore file a first note comes with: everything, until the folder is set up
export const walkSig = (M: string): { sig: string; has: boolean } => {
  const h = createHash("sha256"), past = read(passedAt(M)); let has = false; if (past) h.update(past); // what a look says of left-out names depends on it
  const w = (d: string, rel: string) => { let ns: string[] = []; try { ns = readdirSync(d).sort(); } catch {} for (const n of ns) { if (n === ".git") continue; const p = join(d, n), r = rel ? `${rel}/${n}` : n; try { const s = lstatSync(p); if (s.isDirectory()) w(p, r); else { h.update(`${r}\0${s.size}\0${s.mtimeMs}\0`); has ||= isNote(r); } } catch {} } };
  w(M, ""); return { sig: h.digest("hex"), has };
};
/** What the page has to know about a project; reads only. `prev` = the last answer: files that did not change are not
 *  read again; `brief`: without its files. `scratch`: an empty bare repository of APAD's, for listing a folder that is none yet. */
export function lookAt(c: Ctx, scratch: string, prev?: Facts, brief = false): Facts {
  c = kept(c);
  const P = projectDir(c), M = mountOf(c), pg = inProject(c), g = (...x: string[]) => runGit(pg, P, x);
  const same = (a: string, b: string) => { try { return samePath(real(a) ?? a, real(b) ?? b); } catch { return false; } };
  const own = existsSync(join(P, ".git")) && same(guardOf(c, P).top || g("rev-parse", "--show-toplevel").out.trim(), P), at = own ? projectOf(c) : null;
  const isDir = (d: string) => { try { return lstatSync(d).isDirectory(); } catch { return false; } }, folder = isDir(join(P, "agent")) && isDir(M);
  const f: Facts = { own, address: at?.address ?? "", id: at?.id ?? "", folder, attached: "", repo: "", off: false, foreign: false, link: false, tracked: own && g("ls-files", "-z", "--", "agent/private").out !== "", taken: false, here: "", has: false, notes: 0, bytes: 0, left: [], sig: "", ...(own && ((recordTold(c).told && hasRecord(P)) || isThere(join(M, "work", "record"))) && { record: true as const }) };
  if (!folder) { f.link = notAFolder(P); f.has = f.link && isThere(M); return f; }
  const repo = existsSync(join(M, ".git")) && !begun(M), m = repo ? inMount(c) : null;
  if (m) {
    { const k = marksOf(c, m, M); f.attached = k.id; f.repo = k.repo; f.off = k.off; }
    f.foreign = !isDir(join(M, ".git")) || refusedBy(m) || (!f.attached && (!ours(m, M) || runGit(m, M, ["rev-parse", "--verify", "--quiet", "HEAD"]).code === 0 || runGit(m, M, ["for-each-ref"]).out !== ""));
    if (f.foreign) { f.has = !brief && walkSig(M).has; return f; }
  }
  f.taken = own && runGit(pg, P, ["check-ignore", "-q", "agent/private"]).code === 1 && hasLine(excludeOf(pg, P)); // 1 = git says "not ignored"; anything else is a failure
  f.here = hereName(M); if (memoryOut(c)) f.sig = "-"; if (brief) return f; // not its files
  const s = walkSig(M); f.has = s.has; f.sig = `${s.sig}${f.attached}${f.sig}`;
  if (prev?.sig === f.sig) return { ...f, notes: prev.notes, bytes: prev.bytes, left: prev.left };
  let pl: Plan;
  if (m && f.attached) pl = plan(c, m);
  else {
    if (!existsSync(join(scratch, "HEAD"))) { mkdirSync(dirname(scratch), { recursive: true }); runGit(c, dirname(scratch), ["init", "-q", "--bare", scratch]); }
    const ig = read(join(M, ".gitignore")), rules = `${scratch}/apad-ignore`; writeFileSync(rules, IGNORE);
    pl = plan(c, { git: c.git, pre: [`--git-dir=${scratch}`, `--work-tree=${M}`, "-c", "core.bare=false"] }, !ig || ig.trim() === ALL ? [`--exclude-from=${rules}`] : ["--exclude-standard"]);
  }
  return { ...f, notes: pl.notes, bytes: pl.bytes, left: pl.left };
}
/** What the page has to know after a sync, without looking again: `f` = the brief look right before it, `files` = the files
 *  as they were before the sync read them (so one edited meanwhile shows as changed at the next look), the counts the
 *  sync's own. null = look again: it did not end in sync, or wrote files here. */
export const factsAfter = (f: Facts, files: { sig: string; has: boolean }, r: Outcome): Facts | null => (r.state !== "synced" || r.wrote ? null : { ...f, has: files.has, sig: `${files.sig}${f.attached}${f.sig}`, notes: r.notes, bytes: r.bytes, left: r.left });
// ---- whose repository the notes folder is: APAD's own say so in their settings, from before they are a repository ----
const NOT_OURS = "Its notes folder already belongs to something else, which APAD leaves alone.";
const MADE_KEY = "apad.notes-made", MADE = "[apad]\n\tnotes-made = 1\n";
const isThere = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };
/** APAD made this repository, or worked in it before it kept that mark: a set up folder, a stopped one. */
const ours = (m: GitCtx, M: string) => [MADE_KEY, "apad.notes-id", OFF_KEY].some((k) => runGit(m, M, ["config", "--get", k]).out.trim() !== "");
/** APAD was ended while it made the repository: git does not know it as one yet, and nobody's settings are in it. */
const begun = (M: string) => { const at = join(M, ".git"); try { return lstatSync(at).isDirectory() && !(isThere(join(at, "HEAD")) && isThere(join(at, "objects"))) && (read(join(at, "config")) === "" || read(join(at, "config")).startsWith(MADE)); } catch { return false; } };
/** Make the notes folder a repository of APAD's, marked as that first; one that is there already is left as it is. null = done. */
function makeRepo(c: Ctx, M: string): string | null {
  const at = join(M, ".git"); if (isThere(at) && !begun(M)) return null;
  try { mkdirSync(at, { recursive: true }); if (!read(join(at, "config"))) writeFileSync(join(at, "config"), MADE); } catch (e) { return (e as Error).message; }
  const g = runGit(c, M, ["init", "-q"]); return g.code === 0 ? null : g.why;
}
/** `agent` or `agent/private` is there and is no folder (a link, a file): nothing is written through it. */
const notAFolder = (P: string) => [join(P, "agent"), join(P, "agent", "private")].some((d) => { try { return !lstatSync(d).isDirectory(); } catch { return false; } });
/** The project's git ignores the notes folder · its local ignore list, and whether APAD's line is in it. */
const keptOut = (pg: GitCtx, P: string) => runGit(pg, P, ["check-ignore", "-q", "agent/private"]).code === 0;
const excludeOf = (pg: GitCtx, P: string) => resolve(P, runGit(pg, P, ["rev-parse", "--git-path", "info/exclude"]).out.trim() || ".git/info/exclude");
const LINE = "/agent/private/", hasLine = (f: string) => read(f).split(/\r?\n/).includes(LINE);
/** Keep the notes out of the project's git: one line in its local ignore list, only if they are not ignored already
 *  and it is not there yet. "" = they are ignored now; `rules`: the project's own rules undo that line. */
export function keepOut(c: Ctx): { why: string; rules?: true } {
  const P = projectDir(c), pg = inProject(c); if (keptOut(pg, P)) return { why: "" };
  const f = excludeOf(pg, P);
  try { mkdirSync(dirname(f), { recursive: true }); const t = read(f); if (!hasLine(f)) appendFileSync(f, `${t && !t.endsWith("\n") ? "\n" : ""}${LINE}\n`); } catch (e) { return { why: `The setting that keeps the notes out of the project itself could not be written (${(e as Error).message}).` }; } // added, never rewritten: this may be ended at any moment
  return keptOut(pg, P) ? { why: "" } : { why: "The project's own rules would take the notes into the project, so they cannot sync.", rules: true };
}
/** Set a project's notes folder up for a repository, the part on this computer: kept out of the project's git first, then
 *  the folder a repository of its own, set to that repository (also when it was set to another one). Nothing is sent; no
 *  note is changed. A folder the user stopped stays stopped (`stopped`): only with `start`, the user's own "Sync again",
 *  is the mark taken away. `apad.notes-repo` is written last: until then the folder counts as not set up. */
export async function attach(c: Ctx, o: { id: string; repo: string; start?: boolean }): Promise<{ ok: true } | { ok: false; why: string; stopped?: boolean }> {
  const P = projectDir(c), M = mountOf(c), no = (why: string, stopped = false) => ({ ok: false as const, why, ...(stopped ? { stopped } : {}) });
  if (!ID_RE.test(o.id) || !REPO_RE.test(o.repo)) return no("This project cannot be named in the notes repository.");
  if (notAFolder(P)) return no("Its folder agent/private is a link or a file, not a folder, so its notes cannot sync.");
  const off = () => !o.start && existsSync(join(M, ".git")) && isOff(inMount(c), M), STOP = "The notes of this project were stopped.";
  if (off()) return no(STOP, true);
  if (existsSync(join(M, ".git")) && !begun(M) && !ours(inMount(c), M)) return no(NOT_OURS);
  mkdirSync(M, { recursive: true });
  const out = keepOut(c); if (out.why) return no(out.why);
  { const bad = makeRepo(c, M); if (bad !== null) return no(`The notes folder could not be set up (${bad}).`); }
  const r = await alone({ ...c, out: undefined }, starting({ ...c, out: undefined }), async () => {
    const s = starting({ ...c, out: undefined }), m = inMount(c), g = (...x: string[]) => runGit(m, M, x), stop = (text: string) => s.done(false, { trouble: { kind: "git", text } });
    if (refusedBy(m)) return stop("The notes folder's own git settings cannot be read in full.");
    if (off()) return stop(STOP);
    const was = g("config", "apad.notes-id").out.trim(), had = g("config", "apad.notes-repo").out.trim();
    if (was && was !== o.id) return stop("The notes folder already belongs to another project.");
    if (!was) { if (!ours(m, M) || g("rev-parse", "--verify", "--quiet", "HEAD").code === 0) return stop(NOT_OURS); g("symbolic-ref", "HEAD", `refs/heads/p/${o.id}`); }
    const [ow, nm] = o.repo.split("/"), url = remoteUrl(ow, nm), set = (k: string, v: string) => { const x = g("config", k, v); return x.code === 0 ? null : stop(`The notes folder could not be set up (${x.why}).`); };
    for (const [k, v] of mountSettings(o.id)) { const bad = set(k, v); if (bad) return bad; }
    if (had && had.toLowerCase() !== o.repo.toLowerCase()) g("update-ref", "-d", `refs/remotes/origin/p/${o.id}`); // what the other repository had says nothing about this one
    if (g("remote", "get-url", "origin").code === 0) g("remote", "set-url", "origin", url); else g("remote", "add", "origin", url);
    const ig = join(M, ".gitignore"), at = stat(ig); if (!at || (at.isFile() && read(ig).trim() === ALL)) writeFileSync(ig, IGNORE);
    writeIfMissing(join(M, ".gitattributes"), ATTRIBUTES, [], ""); const mine = me(c); writeIfMissing(join(M, ".here"), (mine.named ? fileSafe(mine.name) : deviceName(M)) + "\n", [], "");
    { const bad = set("apad.notes-repo", o.repo); if (bad) return bad; }
    if (o.start && isOff(m, M)) g("config", "--unset-all", OFF_KEY);
    return s.done(true);
  });
  return r.ok ? { ok: true } : no(r.state === "busy" ? "Another APAD works in this project's notes folder right now. Try again in a moment." : r.trouble?.text ?? "The notes folder could not be set up.", r.trouble?.text === STOP);
}
/** The user stopped a project: kept in the folder's own git settings, so every APAD of this computer stops. A folder
 *  that was never set up becomes a repository for that mark, kept out of the project's git like any other. */
export function stopFolder(c: Ctx): { ok: boolean; why: string } {
  const P = projectDir(c), M = mountOf(c), fine = { ok: true, why: "" };
  if (!existsSync(join(M, ".git")) || begun(M)) {
    if (notAFolder(P)) return fine; // no APAD sets such a folder up
    const out = keepOut(c); if (out.why) return out.rules ? fine : { ok: false, why: out.why }; // nor one the project's rules would take in
    try { mkdirSync(M, { recursive: true }); } catch (e) { return { ok: false, why: (e as Error).message }; }
    const bad = makeRepo(c, M); if (bad !== null) return { ok: false, why: bad };
  } else if (!ours(inMount(c), M)) return fine; // nor one it did not make
  const r = runGit(inMount(c), M, ["config", OFF_KEY, "1"]); return { ok: r.code === 0, why: r.why };
}

// ---------------- init ----------------
type Say = (s: string) => void;
const starting = (c: Ctx) => { const lines: string[] = [], out = outcome(); return { lines, out, say: ((s) => { lines.push(s); c.out?.(s); }) as Say, done: (ok: boolean, more: Partial<Outcome> = {}): Result => ({ ...Object.assign(out, more), ok, lines }) }; };
const BUSY = "notes: another APAD is working in this notes folder right now, so nothing was done; try again in a moment";
/** Run `f` as the only APAD in the mount's repository. */
async function alone(c: Ctx, r: ReturnType<typeof starting>, f: () => Promise<Result>): Promise<Result> {
  const l = takeLock(join(mountOf(c), ".git"));
  if (l === "busy") { r.say(BUSY); return r.done(false, { state: "busy" }); }
  if ("error" in l) { r.say(`notes: the notes folder cannot be written (${l.error}); nothing was done`); return r.done(false, { trouble: { kind: "git", text: l.error } }); }
  try { return await f(); } finally { l.release(); }
}
const mountSettings = (id: string) => [["core.autocrlf", "false"], ["core.fileMode", "false"], ["core.longpaths", "true"], ["core.symlinks", "false"], ["apad.notes-id", id]];
export async function init(c: Ctx, o: { id?: string; addresses?: string[] } = {}): Promise<Result> {
  const r = starting(c), { say, done } = r;
  const M = mountOf(c);
  const p = projectOf(c);
  const id = (o.id ?? p?.id ?? "").toLowerCase();
  if (!ID_RE.test(id)) { say(`notes: no project id — give one with --id (lower-case letters, digits, . _ -), e.g. owner--name`); return done(false); }
  const addresses = [...new Set([...(o.addresses ?? []), ...(o.addresses?.length ? [] : p ? [p.address] : [])].map((x) => x.toLowerCase()))].sort();
  if (addresses.some((x) => !ADDRESS_RE.test(x))) { say("notes: an --address must be owner/name"); return done(false); }
  mkdirSync(M, { recursive: true });
  // the mount, in place: a repository of its own on p/<id>; existing files are never touched
  const branch = `p/${id}`, made = !existsSync(join(M, ".git")) || begun(M);
  { const bad = makeRepo(c, M); if (bad !== null) { say(`notes: git could not make the notes folder a repository (${bad})`); return done(false, { trouble: { kind: "git", text: bad } }); } }
  return alone(c, r, async () => {
    const m = inMount(c), g = (...x: string[]) => runGit(m, M, x);
    if (refusedBy(m)) { say("notes: the notes folder's own git settings cannot be read in full, so nothing was done"); return done(false, { trouble: { kind: "git", text: "the notes folder's own git settings cannot be read in full" } }); }
    const cur = g("symbolic-ref", "--short", "HEAD").out.trim();
    // just made here, or by a run that ended before it could name the branch
    if (made || (cur !== branch && ours(m, M) && !g("config", "apad.notes-id").out.trim() && g("rev-parse", "--verify", "--quiet", "HEAD").code !== 0 && !g("for-each-ref").out.trim())) {
      g("symbolic-ref", "HEAD", `refs/heads/${branch}`);
      say(`notes: the notes folder is now a git repository of its own (branch ${branch}); its files were not changed`);
    } else if (cur !== branch) { say(`notes: the notes folder is already attached as ${cur || "a detached state"}, not ${branch}; nothing was changed`); return done(false); }
    if (isOff(m, M)) { say(STOPPED); return done(false); }
    for (const [k, v] of mountSettings(id)) g("config", k, v);
    // the mount's own files, only where missing — after the notes of another device arrived (theirs win over a template)
    const defaults = () => {
      const wrote: string[] = [];
      writeIfMissing(join(M, ".gitattributes"), ATTRIBUTES, wrote, ".gitattributes"); writeIfMissing(join(M, ".gitignore"), IGNORE, wrote, ".gitignore");
      if (projectDir(c) === c.apad) writeIfMissing(join(M, "README.md"), README, wrote, "README.md"); // its words are for a development checkout
      const mine = me(c); writeIfMissing(join(M, ".here"), (mine.named ? fileSafe(mine.name) : deviceName(M)) + "\n", wrote, ".here");
      if (wrote.length) say(`notes: written (they were missing): ${wrote.join(", ")}`);
    };
    // the ignore file first: nothing it leaves out may be looked at by a later step
    if (!isThere(join(M, ".gitignore"))) { writeFileSync(join(M, ".gitignore"), IGNORE); say("notes: written (it was missing): .gitignore"); }
    // GitHub
    const e = await ensureRepo(c, { register: (reg) => ({ files: { [`projects/${id}.json`]: projectEntry([...addressesOf(read(join(reg, "projects", `${id}.json`))), ...addresses]) }, message: `notes: register ${id}` }) });
    if (!e.ok && e.kind === "none") { say("notes: no GitHub sign-in on this computer (GitHub CLI) — the notes stay on this computer only for now"); defaults(); return done(true, { state: "waiting", trouble: { kind: "signin", text: e.why } }); }
    if (!e.ok && e.kind === "local") { say(`notes: ${e.why} The notes stay on this computer only for now.`); defaults(); return done(true, { state: "waiting", trouble: { kind: troubleKind(e.status), text: e.why } }); }
    if (!e.ok && e.kind === "refused") { say(`notes: ${e.why}`); return done(false, { trouble: notReached(e) }); }
    const { a, full, url } = e as Exclude<Ensured, { kind: "none" | "local" | "refused" }>;
    say(`notes: ${e.found === "created" ? "created the private repository" : e.found === "adopted" ? "using the empty private repository" : "found the notes repository"} ${full}`);
    g("config", "apad.notes-repo", full);
    if (g("remote", "get-url", "origin").code === 0) g("remote", "set-url", "origin", url); else g("remote", "add", "origin", url);
    if (!e.ok) { say(`notes: the repository could not be downloaded (${e.why}); the notes stay on this computer only for now`); defaults(); return done(true, { state: "waiting", trouble: { kind: troubleKind(undefined, e.why), text: e.why } }); }
    if (e.sent) say(e.sent.ok ? `notes: registered ${id} (${addresses.join(", ")}) in ${full}` : `notes: the registration could not be sent (${e.sent.why}); run init again later`);
    // this project's notes already on GitHub (another device): joined as a sync does it, nothing sent. Of a
    // note that differs here and there both versions are kept, as two files
    const net = await reach(c, m, M, branch, { a, url });
    if ("R" in net && net.R && (!g("rev-parse", "--verify", "--quiet", "HEAD").out.trim() || !g("merge-base", "HEAD", net.R).out.trim())) {
      const j = await round(c, m, M, branch, { a, url, full, R: net.R, send: false, why: "" }, r);
      if (j.ok) say(`notes: attached to the notes already on GitHub (${branch}); files only there were added; of a note that differed both versions are kept`);
      else { defaults(); return done(true); }
    }
    defaults();
    say("notes: ready — `./apad notes sync` sends and receives");
    return done(true, { state: "waiting", trouble: "why" in net ? { kind: net.kind, text: net.why } : null });
  });
}

// ---------------- upload checks ----------------
export interface Plan { send: string[]; gone: string[]; /** the names in `gone` as git gave them, each ended by a NUL: one need not be UTF-8 */ goneBytes: Buffer; left: Left[]; /** the notes among `send`, and their size */ notes: number; bytes: number; /** what git's index holds, path → mode and object id; null = git did not list it, or it holds more than plain files */ index: Map<string, Entry> | null; /** with `hash`: the ids of the files to send, from their bytes as they are here */ ids: Map<string, string>; /** files of the last commit that the notes' own .gitignore lists, or their folder, here or not: they stay there as they are */ listed: Set<string>; /** the names of `passedOf` that are still left out here */ past: Set<string>; /** why git could not tell which those are ("" = it did) */ bad: string }
type Entry = { mode: string; id: string };
type Hash = "sha1" | "sha256";
/** Judges a note's text as every upload does: the guard's secret rules R1-R9 and this folder's secrets by value (not its home path: notes may name it). null = it may go. */
export function textJudge(c: Ctx): (rel: string, bytes: Uint8Array) => { why: string; line: number; lines: number[] } | null {
  const sc = new Scanner(c.apad, localValues(c.apad), []); let saved: string[] | null = null;
  const mine = () => saved ??= [...sc.values, ...knownSecrets(where(c.apad).state, where(c.apad).config), c.token ?? ""].filter((v) => v.length >= 8);
  return (rel, bytes) => {
    const before = sc.findings.length, text = Buffer.from(bytes).toString("utf8").split(/\r?\n/); text.forEach((l, i) => sc.line(l, i + 1, rel));
    if (sc.findings.length > before) { const f = sc.findings[before]; return { why: `looks like a secret (line ${f.line}, rule ${f.rule}); read it and remove the secret`, line: f.line, lines: wholeKeys(text, [...sc.findings.slice(before).map((x) => x.line), ...(UNDER_MEMORY.test(rel) ? memoryLines(bytes, mine()) : [])]) }; }
    const l = UNDER_MEMORY.test(rel) ? memoryLines(bytes, mine()) : []; // Claude's own notes: nobody chose their words
    return l.length ? { why: `looks like a password or key (line ${l[0]}); read it and take it out`, line: l[0], lines: l } : null;
  };
}
/** What a sync would send: every file git sees (not ignored), each one judged; tracked files that are gone. A link is no
 *  part of the notes, whatever it leads to: nothing behind it is read, and what was sent under its name before stays. */
export function plan(c: Ctx, m: GitCtx = inMount(c), ignore = ["--exclude-standard"], hash?: Hash): Plan {
  const M = mountOf(c), out: Plan = { send: [], gone: [], goneBytes: Buffer.alloc(0), left: [], notes: 0, bytes: 0, index: null, ids: new Map(), listed: new Set(), past: new Set(), bad: "" }, index = new Map<string, Entry>(); let plain = true;
  const all: string[] = [], others = new Set<string>(), deleted = new Set<string>(), // each with git's letter before it: R = it knows the file, and it is gone (listed as known too)
    odd = new Map<string, { rel: string; bytes: Buffer; gone: boolean }>(); // names that are not UTF-8, by their bytes: `rel` is only how they are shown
  const ls = runGit(m, M, ["ls-files", "-z", "-t", "--stage", "--cached", "--others", "--deleted", ...ignore]);
  const bytes = ls.out.includes("\ufffd") ? splitBytes(ls.raw ?? new Uint8Array()) : null;
  for (const [i, e] of ls.out.split("\0").entries()) if (e) {
    if (bytes && !isUtf8(bytes[i])) {
      plain = false; const at = e.startsWith("? ") ? 2 : bytes[i].indexOf(9) + 1, name = Buffer.from(bytes[i].subarray(at)), k = name.toString("latin1");
      if (at) odd.set(k, { rel: name.toString(), bytes: name, gone: e.startsWith("R ") || !!odd.get(k)?.gone }); continue;
    }
    if (e.startsWith("? ")) { all.push(e.slice(2)); others.add(e.slice(2)); continue; }
    const x = e.match(/^(\S) (\d+) ([0-9a-f]+) (\d)\t([\s\S]+)$/); if (!x) { plain = false; continue; }
    all.push(x[5]); if (x[1] === "R") deleted.add(x[5]);
    if (!/^[HR]$/.test(x[1]) || !/^100(644|755)$/.test(x[2]) || x[4] !== "0") plain = false; else index.set(x[5], { mode: x[2], id: x[3] });
  }
  if (ls.code === 0 && plain) out.index = index;
  const known = [...all.filter((f) => !others.has(f)), ...[...odd.values()].map((o) => o.rel)], past = [...passedOf(M).keys()], off = leftOutOf(m, M, [...known, ...past]);
  if (typeof off === "string") out.bad = off; else { for (const f of known) if (off.get(f)?.kind === "listed") out.listed.add(f); for (const f of past) if (off.has(f)) out.past.add(f); }
  const judged = textJudge(c), noMemory = memoryOut(c), asSent = (rel: string) => { const e = index.get(rel), p = join(M, ...rel.split("/")); try { return !!e && lstatSync(p).isFile() && objectId("blob", readFileSync(p), e.id.length === 64 ? "sha256" : "sha1") === e.id; } catch { return false; } };
  const seenCase = new Map<string, string>(), above = linkAbove(M), named = new Set<string>(), gone: Buffer[] = [];
  for (const { rel, o } of [...[...new Set(all)].map((rel) => ({ rel, o: undefined })), ...[...odd.values()].map((o) => ({ rel: o.rel, o }))].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) {
    const left = (kind: LeftKind, why: string, line?: number, path = rel, lines: number[] = []) => { named.add(path); out.left.push({ path, why, kind, ...(line ? { line } : {}), ...(lines.length > 1 ? { lines } : {}) }); };
    const link = above(rel); if (link) { if (!named.has(link)) left("link", "a link", undefined, link); continue; } // the link is named, once
    if (out.listed.has(rel)) {
      left("listed", LISTED_WHY); continue;
    }
    if (noMemory && UNDER_MEMORY.test(rel) && (o || !asSent(rel))) { left("memory-out", MEMORY_OUT_WHY); continue; } // as the last commit has it: nothing to hold
    if (o ? o.gone : deleted.has(rel)) { out.gone.push(rel); gone.push(o?.bytes ?? Buffer.from(rel), Buffer.of(0)); continue; }
    if (o) { left("name", "a name Windows cannot hold (not valid UTF-8 text)"); continue; }
    if (rel.endsWith("/")) { left("repository", "a folder that is a git repository of its own"); continue; }
    const bad = rel.split("/").map((s) => nameProblem(s)).find(Boolean);
    if (bad) { left("name", `a name Windows cannot hold (${bad})`); continue; }
    const low = rel.toLowerCase();
    if (seenCase.has(low)) { left("case", `differs from ${seenCase.get(low)} only by case (Windows keeps one of them)`); continue; }
    seenCase.set(low, rel);
    const p = join(M, ...rel.split("/"));
    let st; try { st = lstatSync(p); } catch { left("unreadable", "could not be read"); continue; }
    if (st.isSymbolicLink()) { left("link", "a link"); continue; }
    if (st.isDirectory()) { left("repository", "a folder that is a git repository of its own"); continue; }
    if (!st.isFile()) { left("unreadable", "not a regular file"); continue; }
    if (st.size > MAX_NOTE) { left("big", `over 1 MB (${(st.size / 1048576).toFixed(1)} MB)`); continue; }
    let bytes: Buffer, no: ReturnType<typeof judged>; try { bytes = readFileSync(p); no = judged(rel, bytes); } catch { left("unreadable", "could not be read"); continue; }
    if (no) { left("secret", no.why, no.line, rel, no.lines); continue; }
    out.send.push(rel); if (hash) out.ids.set(rel, objectId("blob", bytes, hash)); if (isNote(rel) && !COPY.test(rel)) { out.notes++; out.bytes += st.size; }
  }
  if (typeof off !== "string") for (const f of out.past) { // named once, by the link or as the file in the listed folder
    const o = off.get(f)!; let l = out.left.find((x) => x.kind === o.kind && x.path === o.path); if (!l) out.left.push(l = { path: o.path, why: o.kind === "link" ? "a link" : LISTED_WHY, kind: o.kind });
    if (!l.elsewhere) { l.elsewhere = true; l.why = `${l.why.replace(SENT_STAYS, "")}; another device added, changed or deleted it, which is on GitHub and not taken over here`; }
  }
  out.goneBytes = Buffer.concat(gone); return out;
}
/** What a project's notes leave out by their own lists or as a link, for a session that asks which of it shall sync again. `again`: sent once, still here; `gone`: not here
 *  any more, so off the list it is deleted everywhere; `stay`: seems to hold a password or key (`secret`), sent once or never, as the copy Fix it makes. */
export interface OutOfSync { again: string[]; gone: string[]; stay: string[]; links: string[] }
const NEVER_MAX = 500; // files that were never sent and are looked into: a list can cover thousands
export function outOfSync(c: Ctx, left: Left[], secret: (text: string) => boolean): OutOfSync {
  const M = mountOf(c), at = (f: string) => join(M, ...f.split("/").filter(Boolean)), of = (k: LeftKind) => left.filter((l) => l.kind === k).map((l) => l.path), listed = of("listed"), known = new Set(listed);
  const never: string[] = [], r = isThere(join(M, ".git")) ? runGit(inMount(c), M, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]) : null, seen = new Set(r?.code === 0 ? r.out.split("\0") : []);
  const walk = (d: string) => { let all; try { all = readdirSync(at(d), { withFileTypes: true }); } catch { return; } if (d && all.some((e) => e.name === ".git")) return; for (const e of all) { const f = d ? `${d}/${e.name}` : e.name; if (never.length >= NEVER_MAX) return; if (e.isDirectory()) { if (f !== ".git") walk(f); } else if (e.isFile() && !seen.has(f) && f !== ".here") never.push(f); } };
  if (r?.code === 0) walk(""); // what is here and git does not name
  const holds = (f: string) => { try { const st = lstatSync(at(f)); return st.isFile() && st.size <= MAX_NOTE && secret(readFileSync(at(f), "utf8")); } catch { return false; } }, held = new Set([...listed, ...never].filter(holds));
  return { again: listed.filter((f) => !held.has(f) && isThere(at(f))), gone: listed.filter((f) => !held.has(f) && !isThere(at(f))), stay: [...held], links: of("link") };
}
const SENT_STAYS = "; the version sent before stays on GitHub", LISTED_WHY = `the notes' .gitignore lists it, or its folder${SENT_STAYS}`;
const splitBytes = (b: Uint8Array) => { const out: Uint8Array[] = []; let from = 0; for (let i = b.indexOf(0); i >= 0; from = i + 1, i = b.indexOf(0, from)) out.push(b.subarray(from, i)); return [...out, b.subarray(from)]; };
/** Of a file's folders the outermost that is a link here ("" = none): the file is then not in the notes folder. */
const linkAbove = (M: string) => { const is = new Map<string, boolean>(), at = (d: string) => { if (!is.has(d)) { let l = false; try { l = lstatSync(join(M, ...d.split("/"))).isSymbolicLink(); } catch {} is.set(d, l); } return is.get(d)!; }; return (rel: string) => dirsOf(rel).find(at) ?? ""; };
/** The folders a file is in, the outermost first. */
const dirsOf = (rel: string) => rel.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"));
/** Which of these names this device leaves out both ways, and what it is that is left out (`path`): a link, or what is under
 *  one, is named by the link; a file the notes' own lists name, or its folder, by itself, also a file's name where a listed
 *  folder is here. Read from the disk now. A string = git could not tell what is listed. */
function leftOutOf(m: GitCtx, M: string, names: string[]): Map<string, { kind: "link" | "listed"; path: string }> | string {
  const out = new Map<string, { kind: "link" | "listed"; path: string }>(), above = linkAbove(M), at = new Map(names.map((f) => [f, stat(join(M, ...f.split("/")))])), rest: string[] = [];
  for (const f of at.keys()) { const link = above(f) || (at.get(f)?.isSymbolicLink() ? f : ""); if (link) out.set(f, { kind: "link", path: link }); else rest.push(f); }
  const off = listedOf(m, M, rest, rest.filter((f) => at.get(f)?.isDirectory())); if (typeof off === "string") return off;
  for (const f of off) out.set(f, { kind: "listed", path: f });
  return out;
}
const stat = (p: string) => { try { return lstatSync(p); } catch { return null; } };
/** What other devices changed under names this device leaves out, and it did not take over: path → git's id of the version
 *  its own file there goes back to ("" = there was none), kept in the notes folder's `.git` from the first such change
 *  until the name is no longer left out. Only then does it count: without it, this device's older file, or its missing one,
 *  would look like a change made here on top of the other device's. Written before the commit that needs it. */
const passedAt = (M: string) => join(M, ".git", "apad-notes.passed");
function passedOf(M: string): Map<string, string> { const j = json(read(passedAt(M))); return new Map(j && typeof j === "object" && !Array.isArray(j) ? Object.entries(j).filter((e): e is [string, string] => typeof e[1] === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})?$/.test(e[1])) : []); }
function keepPassed(M: string, of: Map<string, string>): void {
  const f = passedAt(M), t = of.size ? JSON.stringify(Object.fromEntries([...of].sort(([a], [b]) => (a < b ? -1 : 1)))) + "\n" : ""; if (read(f) === t) return;
  if (!t) return rmSync(f, { force: true }); writeAtomic(f, t);
}
const PLAIN_RULES = new Set(IGNORE.split("\n")), PLAIN_NAME = /\.(bundle|png|jpe?g|webp|gif|zip|pyc)$|^__pycache__$/i; // what IGNORE could list
/** Never left out by a list: without them a device would not hear that the list has changed. */
const APADS = new Set([".gitattributes", ".gitignore", "README.md", ".here"]);
/** Which of `files` (known to git; `folders`: those of them that are folders here) the notes' own .gitignore files list, by
 *  themselves or by a folder of theirs; a string = why git could not tell. Git judges a name as a folder's only where one is,
 *  so it is asked beside empty folders of those names, with the notes' lists, made for the question: the answer is the same
 *  for what is deleted here. Git is asked only when a line APAD did not write, or a name, could list one. What a list outside
 *  the notes names stays a note. A folder that is a file or a link now lists nothing. */
function listedOf(m: GitCtx, M: string, files: string[], folders: string[]): Set<string> | string {
  const out = new Set<string>(), no = new Set<string>(), dirs = [...new Set([...files.flatMap(dirsOf), ...folders])].sort().filter((d) => {
    if (dirsOf(`${d}/x`).some((u) => no.has(u))) return false;
    try { if (!lstatSync(join(M, ...d.split("/"))).isDirectory()) { no.add(d); return false; } } catch {} return true; });
  files = files.filter((f) => !APADS.has(f) && !dirsOf(f).some((d) => no.has(d))); if (!files.length) return out;
  const own = ["", ...dirs].flatMap((d) => read(join(M, ...d.split("/"), ".gitignore")).split(/\r?\n/)).some((l) => l.trim() && !l.startsWith("#") && !PLAIN_RULES.has(l));
  if (!own && !files.some((f) => f.split("/").some((s) => PLAIN_NAME.test(s)))) return out;
  const GD = join(M, ".git"), copy = /^apad-lists-(\d+)-[0-9a-f]+$/, at = join(GD, `apad-lists-${process.pid}-${randomBytes(4).toString("hex")}`); let r: ReturnType<typeof runGit>;
  try {
    for (const n of readdirSync(GD)) { const pid = copy.exec(n)?.[1]; if (pid && !alive(Number(pid))) rmSync(join(GD, n), { recursive: true, force: true }); } // left by a run that was ended
    for (const d of ["", ...dirs]) {
      const to = join(at, ...d.split("/")), list = join(M, ...d.split("/"), ".gitignore"); mkdirSync(to, { recursive: true });
      let is = false; try { is = lstatSync(list).isFile(); } catch {} if (is) writeFileSync(join(to, ".gitignore"), readFileSync(list)); // git reads no list that is a link
    }
    r = runGit({ ...m, pre: [...(m.pre ?? []), `--work-tree=${at}`] }, at, ["check-ignore", "--no-index", "-v", "-n", "-z", "--stdin"], { input: files.map((f) => `${f}\0`).join("") });
  } catch (e) { return (e as Error).message; } finally { try { rmSync(at, { recursive: true, force: true }); } catch {} }
  const v = r.out.split("\0"); if (r.code !== 0 && r.code !== 1) return r.why;
  if (v.length !== files.length * 4 + 1) return `git check-ignore ended with code ${r.code} before it had answered for every file`; // -n: it answers for one that is not listed too. A git ended from outside on Windows can have code 1
  for (let i = 0; i + 3 < v.length; i += 4) if (/(^|\/)\.gitignore$/.test(v[i]) && !isAbsolute(v[i]) && !v[i + 2].startsWith("!")) out.add(v[i + 3]); // the list, its line's number, the line, the file; the first three empty = not listed
  return out;
}
/** The id git gives an object with this content. */
const objectId = (kind: string, bytes: Uint8Array, hash: Hash) => createHash(hash).update(`${kind} ${bytes.length}\0`).update(bytes).digest("hex");
/** The id of the tree git makes of these files. Compared only with an id git gave: a mistake here would never match. */
export function treeId(files: Map<string, Entry>, hash: Hash): string {
  const here: [name: string, mode: string, id: string][] = [], down = new Map<string, Map<string, Entry>>();
  for (const [path, e] of files) { const i = path.indexOf("/"); if (i < 0) { here.push([path, e.mode, e.id]); continue; } const d = path.slice(0, i); if (!down.has(d)) down.set(d, new Map()); down.get(d)!.set(path.slice(i + 1), e); }
  for (const [d, of] of down) here.push([d, "40000", treeId(of, hash)]);
  const key = ([name, mode]: (typeof here)[number]) => Buffer.from(mode === "40000" ? `${name}/` : name); // git's order: a folder as if its name ended in a slash
  return objectId("tree", Buffer.concat(here.map((e) => ({ e, k: key(e) })).sort((a, b) => Buffer.compare(a.k, b.k)).flatMap(({ e: [name, mode, id] }) => [Buffer.from(`${mode} ${name}\0`), Buffer.from(id, "hex")])), hash);
}
/** Would recording the folder give the commit's own tree again? Only where `pl` was listed from an index that holds
 *  exactly that tree: every file in it is here, is sent, and has the bytes it has there (one in a listed
 *  folder stays as it is there, whatever it is here), and git would record those bytes as
 *  they are (no conversion, filter or executable bit, asked of git for each file). No file time is used. Any doubt = false. */
function unchanged(c: Ctx, m: GitCtx, M: string, pl: Plan): boolean {
  if (!pl.index || pl.bad || pl.send.length + pl.listed.size !== pl.index.size || pl.send.some((f) => pl.index!.get(f)?.id !== pl.ids.get(f))) return false;
  const modes = guardOf(c, M).settings.filter((s) => /^core\.filemode$/i.test(s.key)); if (!modes.length || modes.some((s) => s.value !== "false")) return false;
  if (!pl.send.length) return true;
  const FINE: Record<string, string[]> = { text: ["unset"], filter: ["unspecified", "unset"], ident: ["unspecified", "unset"], "working-tree-encoding": ["unspecified"] }, asked = Object.keys(FINE);
  const r = runGit(m, M, ["check-attr", "-z", "--stdin", ...asked], { input: pl.send.join("\0") + "\0" }), v = r.out.split("\0");
  return r.code === 0 && v.length === pl.send.length * asked.length * 3 + 1 && pl.send.every((f, i) => asked.every((a, k) => { const at = (i * asked.length + k) * 3; return v[at] === f && v[at + 1] === a && FINE[a].includes(v[at + 2]); }));
}

// ---------------- status ----------------
export function status(c: Ctx): { ok: boolean; lines: string[]; plan?: Plan } {
  const M = mountOf(c), lines: string[] = [];
  if (!existsSync(join(M, ".git"))) return { ok: false, lines: ["notes: the notes folder is not set up — `./apad notes init`"] };
  const m = inMount(c);
  const br = runGit(m, M, ["symbolic-ref", "--short", "HEAD"]).out.trim(), repo = runGit(m, M, ["config", "apad.notes-repo"]).out.trim();
  const pl = plan(c, m);
  const hasHead = runGit(m, M, ["rev-parse", "--verify", "--quiet", "HEAD"]).code === 0; // read only: nothing is staged
  const inHead = new Set(hasHead ? runGit(m, M, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]).out.split("\0").filter(Boolean) : []);
  const differ = new Set(hasHead ? runGit(m, M, ["diff", "-z", "--name-only", "--ignore-submodules=all", "HEAD"]).out.split("\0").filter(Boolean) : []);
  const changed = pl.send.filter((f) => !inHead.has(f) || differ.has(f));
  lines.push(`notes: ${M} — branch ${br}, ${repo ? `repository ${repo}` : "this computer only"}, device ${deviceName(M)}`);
  lines.push(`notes: ${pl.send.length} file(s) would be kept in sync, ${changed.length + pl.gone.length} changed since the last sync, ${pl.left.length} left out`);
  for (const l of pl.left) lines.push(`notes: left out — ${l.path}: ${l.why}`);
  return { ok: true, lines, plan: pl };
}

// ---------------- sync ----------------
type Net = { a: Auth; url: string; /** GitHub's commit as it was named at the round's start */ tip?: string };
/** The last commit here with its files' tree, and GitHub's commit as last fetched ("" = none). `read`: git read them, so they are there. */
type Refs = { head: string; tree: string; remote: string; read?: true };
function refsOf(m: GitCtx, M: string, branch: string): Refs {
  const mine = `refs/heads/${branch}`, theirs = `refs/remotes/origin/${branch}`, r = runGit(m, M, ["for-each-ref", "--format=%(HEAD) %(refname) %(objectname) %(tree)", mine, theirs]);
  const l = r.code === 0 ? r.out.split(/\r?\n/).flatMap((x) => { const y = x.match(/^([* ]) (\S+) ([0-9a-f]{40,64}) ([0-9a-f]*)$/); return y ? [{ now: y[1] === "*", ref: y[2], id: y[3], tree: y[4] }] : []; }) : [], h = l.find((x) => x.now && x.ref === mine);
  if (h?.tree) return { head: h.id, tree: h.tree, remote: l.find((x) => x.ref === theirs)?.id ?? "", read: true };
  const rev = (x: string) => runGit(m, M, ["rev-parse", "--verify", "--quiet", x]).out.trim(), head = rev("HEAD"); // no commit yet, or not on that branch: one by one
  return { head, tree: head ? rev(`${head}^{tree}`) : "", remote: rev(theirs) };
}
/** This project's branch as GitHub has it now, fetched. `n.tip`, what it was at the round's start:
 *  where this folder has that commit already, nothing is asked. What another device sent since is not lost: git refuses to
 *  send over it, and the next round receives it. R = its commit ("" = none there yet); `at` = how both stand after it. */
async function reach(c: Ctx, m: GitCtx, M: string, branch: string, n: Net): Promise<{ R: string; at?: Refs } | { why: string; kind: Trouble["kind"] }> {
  const risk = await netRisk(M, undefined, undefined, guardOf(c, M)); // the folder's own settings could send the notes elsewhere: no network call in it
  if (risk) return { why: `the notes folder has a git setting APAD does not follow: ${risk}`, kind: "git" };
  const load = () => runGitNet(m, M, ["fetch", "-q", n.url, `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { token: n.a.token });
  if (n.tip) {
    const last = read(join(M, ".git", "refs", "remotes", "origin", ...branch.split("/"))).trim(); // another commit in git's own file: certainly not that one; else git says
    if (!last || last === n.tip) { const at = refsOf(m, M, branch); if (at.read && at.remote === n.tip) return { R: n.tip, at }; }
    if ((await load()).code === 0) { const at = refsOf(m, M, branch); return { R: at.remote, at }; } // else asked in full: it may be gone since
  }
  // by its address, never by the name `origin`: what was asked to be private is what is written to
  const ls = await runGitNet(m, M, ["ls-remote", "--heads", n.url, `refs/heads/${branch}`], { token: n.a.token });
  if (ls.code !== 0) return { why: `GitHub could not be reached: ${ls.why}`, kind: ls.code === 127 ? "git" : troubleKind(undefined, ls.err + ls.why) };
  if (!ls.out.trim()) return { R: "" };
  const fe = await load();
  if (fe.code !== 0) return { why: `the notes on GitHub could not be downloaded (${fe.why})`, kind: troubleKind(undefined, fe.err + fe.why) };
  const at = refsOf(m, M, branch); return { R: at.remote, at };
}
/** The entries `git merge-tree -z` lists for a merge it could not finish: the notes changed on both sides (read from git's records, never its words). */
function clashes(entries: string[], C: string, R: string): Clash[] {
  const by = new Map<string, Clash>();
  for (const e of entries) {
    const x = e.match(/^\d+ ([0-9a-f]+) ([123])\t([\s\S]+)$/); if (!x) continue;
    // a file here, a folder of that name there: git lists the file as `name~<commit>`
    const cut = [C, R].map((k) => `~${k}`).find((k) => x[3].endsWith(k)), note = cut ? x[3].slice(0, -cut.length) : x[3];
    const one = by.get(note) ?? { note, was: "", here: "", other: "" }; by.set(note, one);
    if (cut) one.folder = true;
    one[x[2] === "1" ? "was" : x[2] === "2" ? "here" : "other"] = x[1]; // 1 = the version both came from
  }
  return [...by.values()].sort((a, b) => (a.note < b.note ? -1 : 1));
}
/** Files here that a received version would replace although git does not know them (ignored here, or left out): git
 *  itself overwrites an ignored file without a word. */
function inTheWay(m: GitCtx, M: string, added: string[], tree: string, known: Set<string>): string[] {
  const out = new Set<string>(), at = (rel: string) => { try { return lstatSync(join(M, ...rel.split("/"))); } catch { return null; } };
  const strangers = (rel: string): boolean => readdirSync(join(M, ...rel.split("/"))).some((n) => { const p = `${rel}/${n}`; return at(p)?.isDirectory() ? strangers(p) : !known.has(p); });
  const seen = new Set<string>();
  for (const rel of added) {
    const parts = rel.split("/");
    for (let i = 1; i < parts.length; i++) { const up = parts.slice(0, i).join("/"); if (seen.has(up)) continue; seen.add(up); const s = at(up); if (s && !s.isDirectory() && !known.has(up)) out.add(up); }
    const s = at(rel); if (!s || known.has(rel)) continue;
    if (s.isDirectory()) { if (strangers(rel)) out.add(rel); continue; }
    let same = false; try { same = s.isFile() && Buffer.from(runGit(m, M, ["cat-file", "blob", `${tree}:${rel}`]).raw ?? []).equals(readFileSync(join(M, ...parts))); } catch {}
    if (!same) out.add(rel);
  }
  return [...out];
}
interface Change { how: string; path: string; /** the name as git gave it, and git's ids and mode ("" = not there) */ bytes: Uint8Array; was: string; id: string; mode: string }
/** What differs from one version of the notes (commit or tree; "" = none) to another; a string = why git could not say. */
function changesOf(m: GitCtx, M: string, from: string, to: string): Change[] | string {
  const r = runGit(m, M, from ? ["diff-tree", "-r", "-z", "--no-renames", "--raw", from, to] : ["ls-tree", "-r", "-z", to]); if (r.code !== 0) return r.why;
  const parts = splitBytes(r.raw ?? new Uint8Array()).slice(0, -1), text = (b: Uint8Array) => Buffer.from(b).toString(), some = (id: string) => (/^0*$/.test(id) ? "" : id);
  if (!from) return parts.map((b) => { const i = b.indexOf(9), [mode, , id] = text(b.subarray(0, i)).split(" "), bytes = b.subarray(i + 1); return { how: "A", path: text(bytes), bytes, was: "", id, mode }; });
  return parts.flatMap((b, i) => { if (i % 2 || !parts[i + 1]) return []; const [, mode, was, id, how] = text(b).split(" "); return [{ how, path: text(parts[i + 1]), bytes: parts[i + 1], was: some(was), id: some(id), mode }]; });
}
/** Changes as `git update-index --index-info -z` takes them, what goes first. */
const indexInput = (of: Change[], none: string) => Buffer.concat([...of.filter((x) => !x.id), ...of.filter((x) => x.id)].flatMap((x) => [Buffer.from(x.id ? `${x.mode} ${x.id}\t` : `0 ${none}\t`), Buffer.from(x.bytes), Buffer.of(0)]));
/** The user stopped this folder in a portal of this computer (any APAD folder's): nothing works in it until the user starts it again. */
const OFF_KEY = "apad.notes-off", STOPPED = "notes: syncing of this folder was stopped in the portal (APAD menu → Private notes); nothing was done";
const isOff = (m: GitCtx, M: string) => runGit(m, M, ["config", "--get", OFF_KEY]).out.trim() !== "";
/** APAD's own marks in a notes folder's git settings: the project's id, the repository, the user's stop. Asked together, and
 *  used again only with the kept reading of those settings (guardOf compares their bytes at each call), so a mark written
 *  meanwhile, by another APAD too, is seen. An answer without the id is never kept: it could be a git that was cut off. */
interface Marks { id: string; repo: string; off: boolean }
const marksRead = new WeakMap<Held, Marks>();
function marksOf(c: Ctx, m: GitCtx, M: string): Marks {
  const held = guardOf(c, M), was = marksRead.get(held); if (was) return was;
  const r = runGit(m, M, ["config", "-z", "--get-regexp", "^apad\\."]), one = (k: string) => runGit(m, M, ["config", "--get", k]).out.trim();
  if (r.code !== 0 && r.code !== 1) return { id: one("apad.notes-id"), repo: one("apad.notes-repo"), off: isOff(m, M) };
  const all = parseZ(r.out), last = (k: string) => all.findLast((s) => s.key === k)?.value.trim() ?? "", now: Marks = { id: last("apad.notes-id"), repo: last("apad.notes-repo"), off: last(OFF_KEY) !== "" };
  if (r.code === 0 && now.id) marksRead.set(held, now);
  return now;
}
/** The branch a notes folder is on: from git's own file where that names a notes branch, else asked. */
const branchOf = (m: GitCtx, M: string) => read(join(M, ".git", "HEAD")).match(/^ref: refs\/heads\/(p\/[a-z0-9][a-z0-9._-]*)\s*$/)?.[1] ?? runGit(m, M, ["symbolic-ref", "--short", "HEAD"]).out.trim();
/** `f` as the only APAD in a mount that is set up, on its branch, not stopped and (when named) set to `repo`. */
async function inFolder(c: Ctx, r: ReturnType<typeof starting>, repo: string | undefined, f: (m: GitCtx, M: string, branch: string, full: string) => Promise<Result>, held = false): Promise<Result> {
  const { say, done } = r;
  const M = mountOf(c);
  if (!existsSync(join(M, ".git"))) { say("notes: the notes folder is not set up — `./apad notes init`"); return done(false); }
  const m = inMount(c);
  if (refusedBy(m)) { say("notes: the notes folder's own git settings cannot be read in full, so nothing was done"); return done(false, { trouble: { kind: "git", text: "the notes folder's own git settings cannot be read in full" } }); }
  const branch = branchOf(m, M);
  if (!/^p\/[a-z0-9][a-z0-9._-]*$/.test(branch)) { say("notes: the notes folder is not on a notes branch (p/<id>); nothing was done"); return done(false, { trouble: { kind: "git", text: "the notes folder is not on the branch of its notes" } }); }
  const go = async (): Promise<Result> => {
    const { off, repo: full } = marksOf(c, m, M); if (off) { say(STOPPED); return done(false); }
    if (repo !== undefined && repo.toLowerCase() !== full.toLowerCase()) { say(`notes: this folder is set to ${full || "no repository"}, not to ${repo}; nothing was done`); return done(false, { trouble: { kind: "git", text: `the notes folder is set to ${full || "no repository"}` } }); }
    return f(m, M, branch, full);
  };
  return held ? go() : alone(c, r, go);
}
/** `who`: the sessions that live here, for what the record says of open runs. `repo`: the repository private notes are on for; a folder set to another one is not sent. `tip`: the commit of this
 *  project's notes there, as openRound was told it at the round's start (none = GitHub is asked). `laid`: told once the copies of the project's record are there. `held`: the caller has the folder's lock (holdNotes). */
export async function sync(c: Ctx, o: { local?: boolean; repo?: string; tip?: string; laid?: () => void; who?: ReturnType<Lives>; held?: boolean } = {}): Promise<Result> {
  c = kept(c); const r = starting(c), { say, done } = r;
  return inFolder(c, r, o.repo, async (m, M, branch, full) => {
    if (!c.mount && recordTold(c).open) { const sc = new Scanner(c.apad, localValues(c.apad), []); layRecord(projectDir(c), (l) => { const n = sc.findings.length; sc.line(l, 1, "work/record"); return sc.findings.length > n; }, Date.now(), [...sc.values, ...knownSecrets(where(c.apad).state, where(c.apad).config), c.token ?? ""], o.who && (() => o.who!)); } o.laid?.();
    // 1. still private? (else nothing is sent; no answer = this computer only) 2. what GitHub has now
    let a: Auth | null = null, why = "", R = "", url = "", at: Refs | undefined;
    const not = (w: string, kind?: Trouble["kind"]) => { why = w; a = null; if (kind) r.out.trouble = { kind, text: w }; };
    if (o.local) why = "--local";
    else if (!REPO_RE.test(full)) why = "no notes repository is attached (`./apad notes init`)";
    else if (!(a = signIn(c.token ?? "", c.gh))) not("no GitHub sign-in on this computer", "signin");
    else {
      const [ow, nm] = full.split("/"), pv = await stillPrivate(a, ow, nm);
      if (!pv.ok) not(pv.why, troubleKind(pv.status));
      else if (!pv.private) { say(`notes: ${full} is no longer private, so nothing was sent. Make it private again on GitHub, then sync.`); return done(false, { trouble: { kind: "public", text: `${full} is no longer private` } }); }
      else {
        url = remoteUrl(ow, nm);
        const n = await reach(c, m, M, branch, { a, url, ...(o.repo ? { tip: o.tip } : {}) });
        if ("why" in n) not(n.why, n.kind); else ({ R, at } = n);
      }
    }
    const end = await round(c, m, M, branch, { a, url, full, R, at, send: true, why }, r); if (end.state === "synced") tidyNotes(c, M); return end;
  }, o.held);
}
// ---------------- for the move of a project's plan (server/notes-move.ts) ----------------
export const notesAt = mountOf, inNotes = inMount, gitAt = (c: Ctx, dir: string): GitCtx => ({ git: c.git, pre: guardOf(c, dir).args });
/** The lock every sync of this folder takes, for a run of several syncs that must not be parted. */
export const holdNotes = (c: Ctx) => takeLock(join(mountOf(c), ".git"));
/** This project's notes as GitHub has them now, asked there, whatever was sent or noted here: path → git's id. The caller has the lock (holdNotes). */
export async function readBack(c: Ctx): Promise<{ tip: string; files: Map<string, string> } | { why: string }> {
  c = kept(c); const r = starting({ ...c, out: undefined }); let got: { tip: string; files: Map<string, string> } | null = null, why = "";
  const end = await inFolder(c, r, undefined, async (m, M, branch, full) => {
    const no = (w: string) => { why = w; return r.done(false); }, a = signIn(c.token ?? "", c.gh), [ow, nm] = full.split("/"); if (!REPO_RE.test(full)) return no("no notes repository is attached"); if (!a) return no("no GitHub sign-in on this computer");
    const at = await reach(c, m, M, branch, { a, url: remoteUrl(ow, nm) }); if ("why" in at) return no(at.why); if (!at.R) { got = { tip: "", files: new Map() }; return r.done(true); }
    const ls = runGit(m, M, ["ls-tree", "-r", "-z", at.R]); if (ls.code !== 0) return no(ls.why);
    got = { tip: at.R, files: new Map(ls.out.split("\0").filter(Boolean).map((l) => [l.slice(l.indexOf("\t") + 1), l.slice(0, l.indexOf("\t")).split(" ")[2]])) }; return r.done(true);
  }, true);
  return got ?? { why: why || end.lines.at(-1) || "the notes folder could not be read" };
}
// ---------------- git's own clean-up ----------------
/** Above so many objects in files of their own git puts them together: a sync makes a few with every change. */
export const LOOSE_MAX = 5000;
/** Nothing is ever deleted by it: what git holds for unused stays too, in a pack. */
const TIDY = ["gc", "--quiet", "--no-prune"];
/** How many objects of a repository lie in files of their own, from 8 of their 256 folders (the names are hashes). */
export const looseIn = (gitDir: string) => 32 * ["07", "27", "47", "67", "87", "a7", "c7", "e7"].reduce((n, d) => { try { return n + readdirSync(join(gitDir, "objects", d)).length; } catch { return n; } }, 0);
/** A slow disk needs longer for it than for any other local call. */
const TIDY_MAX_MS = 15 * 60_000;
/** Clean up where it is due, with the lock of that repository held. How many objects lie in files of their own is noted before it, and what it
 *  left after it, so that neither a full one nor one that failed or was cut off is begun anew with each sync: only once there are LOOSE_MAX
 *  more. One that was cut off has changed nothing that counts. `make`: null = not in this repository. */
function tidy(gitDir: string, make: () => (() => { code: number }) | null): void {
  const at = join(gitDir, "apad-notes.tidied"); if (looseIn(gitDir) <= LOOSE_MAX + (Number(read(at)) || 0)) return;
  try { const run = make(), note = () => writeAtomic(at, `${looseIn(gitDir)}\n`); if (!run) return; note(); if (run().code === 0) note(); } catch {}
}
/** In a notes folder, whose settings somebody else may have written: with the guard's answer for this very call, and not at all where
 *  they say how git is to pack (gc.repackFilter moves objects away). */
export function tidyNotes(c: Ctx, M: string): void {
  tidy(join(M, ".git"), () => {
    if (guardOf(c, M).settings.some((s) => /^(gc|pack|repack|maintenance)\.|^extensions\.partialclone$|\.(promisor|partialclonefilter)$/i.test(s.key))) return null;
    const made = repoGuardSync(M, process.env as any, "git", TIDY), m = inMount(c); if (made.includes(REFUSE)) return null;
    return () => runGit({ ...m, made, pre: [...made, ...m.pre!.slice(guardOf(c, M).args.length)] }, M, TIDY, { max: TIDY_MAX_MS });
  });
}
const otherName = (c: Ctx, a: Author) => authorName(readDevices(join(storeOf(c), "main")), a);
/** Record this folder, bring in R (GitHub's commit) and send. why set = record only; send false = all but the sending. */
async function round(c: Ctx, m: GitCtx, M: string, branch: string, n: { a: Auth | null; url: string; full: string; R: string; /** as reach left it, a moment ago; none = asked here */ at?: Refs; send: boolean; why: string }, r: ReturnType<typeof starting>): Promise<Result> {
  const { say, done, out } = r, { R } = n, g = (...x: string[]) => runGit(m, M, x), split = (s: string) => s.split("\0").filter(Boolean);
  const fail = (text: string, why: string, more: Partial<Outcome> = {}) => { say(text); return done(false, { state: "waiting", trouble: { kind: "git", text: why }, ...more }); };
  const refs = n.at ?? refsOf(m, M, branch), headOld = refs.head; out.here = headOld; out.other = R;
  // GitHub has the last commit, or is not asked: the files are read first. Where git's index holds that commit's tree, and
  // that is told by the tree's id, the list is the one the steps below would come to, and with every file as it is
  // there nothing is left to record
  const hash: Hash = refs.tree.length === 64 ? "sha256" : "sha1", near = headOld && (n.why || R === headOld) ? plan(c, m, undefined, hash) : null, listed = near?.index && treeId(near.index, hash) === refs.tree ? near : null;
  // the index starts from the last commit without any file times: `git add` then reads every note's content, so an
  // edit git's quick check would call unchanged (same size, the old time stamp kept or a coarse clock) is still sent
  const resetIndex = () => (headOld ? g("read-tree", headOld) : g("read-tree", "--empty"));
  const still = !!listed && unchanged(c, m, M, listed);
  let pl: Plan = listed!, tree = refs.tree, had: { path: string; blob: string }[] = [];
  if (!still) {
    const ri = resetIndex(); if (ri.code !== 0) return fail(`notes: git could not record the notes (${ri.why}); nothing was sent`, ri.why);
    // histories that began apart (recorded here before the first contact, or never): APAD's own unchanged template gives
    // way to the other devices' version of that file; nothing a person wrote is replaced
    if (R && R !== headOld && (!headOld || !g("merge-base", headOld, R).out.trim())) for (const [f, text] of [[".gitattributes", ATTRIBUTES], [".gitignore", IGNORE], ["README.md", README]]) {
      const p = join(M, f), at = stat(p), theirs = g("cat-file", "blob", `${R}:${f}`); // a link is left out like any other: never written through
      if (theirs.code === 0 && (at ? at.isFile() && read(p) === text : !headOld)) { writeFileSync(p, theirs.raw ?? ""); out.wrote = true; }
    }
    // 1. upload checks, 2. commit as this device
    if (!listed) pl = plan(c, m, undefined, hash);
    const untold = () => { resetIndex(); return fail(`notes: git could not tell which notes are left out (${pl.bad}); nothing was sent`, pl.bad); }; if (pl.bad) return untold();
    // what is sent is decided above: `-f`, or a list outside the notes that names a folder of sent ones would stop it all
    const add = () => pl.send.length ? runGit(m, M, ["add", "-f", "--pathspec-from-file=-", "--pathspec-file-nul"], { files: true, input: pl.send.join("\0") + "\0" }) : null;
    let ad = add(); if (ad && ad.code !== 0) { resetIndex(); return fail(`notes: git could not record the notes (${ad.why}); nothing was sent`, ad.why); }
    const away = new Set(pl.left.filter((l) => l.kind === "memory-out" && !stat(join(M, ...l.path.split("/")))).map((l) => l.path)); // deleted here, which is not sent
    { // every note gone (a cleanup of the project's folder): they come back, no deletion is sent. Notes that only moved
      // (their content is still here under other names) and one note deleted by itself are the user's own change
      had = listed ? [...listed.index!].map(([path, e]) => ({ path, blob: e.id })) : headOld ? split(g("ls-tree", "-r", "-z", "HEAD").out).map((l) => { const [i, p] = l.split("\t"); return { path: p, blob: i.split(" ")[2] }; }) : []; const gone = new Set(pl.gone);
      const place = placeOf(projectDir(c)), own = place && writerOf(place), mine = had.filter((h) => isNote(h.path) && !pl.listed.has(h.path) && !away.has(h.path) && COPY.exec(h.path)?.[1].toLowerCase() !== own), written = mine.filter((h) => !COPY.test(h.path)); // this device's copies of the record were laid here a moment ago
      const notes = written.length ? written : mine, all = notes.length > 0 && notes.every((h) => gone.has(h.path));
      if (all && (notes.length > 1 || gone.has(".gitignore"))) {
        const sending = new Set(pl.send), here = new Set(split(g("ls-files", "-s", "-z").out).map((l) => l.split("\t")).filter(([, p]) => sending.has(p)).map(([i]) => i.split(" ")[1]));
        if (notes.some((h) => !here.has(h.blob))) {
          out.wrote = true; resetIndex(); const co = runGit(m, M, ["checkout-index", "-q", "-z", "--stdin"], { input: Buffer.concat([pl.goneBytes, ...[...away].map((f) => Buffer.from(`${f}\0`))]) });
          pl = plan(c, m, undefined, hash); if (pl.bad) return untold(); out.back = notes.filter((h) => existsSync(join(M, ...h.path.split("/")))).length;
          if (co.code !== 0 && out.back < notes.length) return fail(`notes: all notes were gone from this folder and could not all be put back (${co.why}); nothing was sent`, co.why);
          say(`notes: all notes were gone from this folder; ${out.back} came back from the last recorded version, and no deletion was sent`);
          ad = add(); if (ad && ad.code !== 0) { resetIndex(); return fail(`notes: git could not record the notes (${ad.why}); nothing was sent`, ad.why); }
        }
      }
    }
    // by exact name: one the step above already dropped (its folder is a note of that name now) is no error, where `git rm`
    // would then drop none of them
    if (pl.gone.length) { const rm = runGit(m, M, ["update-index", "--force-remove", "-z", "--stdin"], { input: pl.goneBytes }); if (rm.code !== 0) { resetIndex(); return fail(`notes: git could not record the notes (${rm.why}); nothing was sent`, rm.why); } }
    tree = g("write-tree").out.trim();
  } else had = [...pl.index!].map(([path, e]) => ({ path, blob: e.id }));
  Object.assign(out, { notes: pl.notes, bytes: pl.bytes, left: pl.left });
  for (const l of pl.left) say(`notes: left out — ${l.path}: ${l.why}`);
  const dev = me(c), device = dev.name, env = author(device, dev.email);
  /** two versions put together, of a note changed in both both kept; `of`: a commit that tells who wrote the notes of R */
  const joined = (C: string, R: string, apart: boolean, of: string): { tree: string; both: string[]; second: [string, string][] } | { why: string } => {
    // only a note that moved unchanged is a renamed one: a deleted note and a new one like it are two. git
    // 2.47 ignores merge.renames here; one too old for -X answers 129 (its usage) and is asked without it
    const merge = (...x: string[]) => g("merge-tree", "--write-tree", "-z", "--no-messages", ...x, ...(apart ? ["--allow-unrelated-histories"] : []), C, R), first = merge("-X", "find-renames=100%"), mt = first.code === 129 ? merge() : first, parts = mt.out.split("\0"), clash = mt.code === 1 ? clashes(parts.slice(1), C, R) : [];
    // only 1 with its list is notes changed on both sides; anything else is git failing (128, 129: a git too old for this)
    if (!clash.length) return mt.code === 0 && /^[0-9a-f]{40,64}$/.test(parts[0]) ? { tree: parts[0], both: [], second: [] } : { why: mt.why };
    const t = treeWith(m, M, parts[0], clash, { C, R, mine: device, theirs: (note) => otherName(c, lastBy(m, M, of, note)), out: (note) => pl.left.some((l) => l.path === note || note.startsWith(l.path.endsWith("/") ? l.path : `${l.path}/`)) }); return "why" in t ? t : { ...t, second: t.second.filter(([p]) => !isThere(join(M, ...p.split("/")))) };
  };
  /** Write into the folder what differs from version `x` (the index holds it) to `y`: git refuses to overwrite a file that
   *  changed since it was read (another program writing a note just now), and nothing is written then. What this device
   *  leaves out stays as it is here; only the index takes it, and what its file goes back to is kept. */
  const bring = (x: string, y: string, second: [string, string][]): { end: Result } | { got: number; /** what this device leaves out */ passed: Change[] } => {
    const no = (why: string) => { resetIndex(); return { end: fail(`notes: the received notes could not be written (${why}); nothing was overwritten and nothing was sent`, why) }; };
    const ch = changesOf(m, M, x, y); if (typeof ch === "string") return no(ch);
    const off = leftOutOf(m, M, ch.map((e) => e.path)); if (typeof off === "string") return no(off);
    const doubtful = new Set(pl.left.filter((l) => l.kind === "memory-out" || (l.kind === "secret" && UNDER_MEMORY.test(l.path))).map((l) => l.path)); // left out by the user, or a doubt, which is often a false alarm: neither stops the project
    for (const e of ch) if (doubtful.has(e.path) && !off.has(e.path)) off.set(e.path, { kind: "listed", path: e.path });
    const mine = ch.filter((e) => off.has(e.path)), take = ch.filter((e) => !off.has(e.path)), names = new Set(take.map((e) => e.path)), added = take.filter((e) => e.how === "A").map((e) => e.path), known = new Set(x ? split(g("ls-tree", "-r", "-z", "--name-only", x).out) : []);
    { // a note received where a folder is: what this device leaves out in that folder is in the way
      const dirs = added.filter((p) => stat(join(M, ...p.split("/")))?.isDirectory()), inside = leftOutOf(m, M, [...known].filter((f) => dirs.some((d) => f.startsWith(`${d}/`)))); if (typeof inside === "string") return no(inside); for (const f of [...inside.keys(), ...doubtful]) known.delete(f); }
    const own = pl.left.filter((l) => l.kind !== "listed" && l.kind !== "link" && (names.has(l.path) || [...names].some((p) => p.startsWith(l.path.endsWith("/") ? l.path : `${l.path}/`)))).map((l) => l.path);
    const held = [...new Set([...own, ...inTheWay(m, M, added, y, known)])];
    if (held.length) { say(`notes: another device has a different version of a file that is left out here (${held.join(", ")}); nothing was overwritten and nothing was sent. Change, move or remove the file here, then sync again.`); return { end: done(false, { state: "held", held, heldGone: held.filter((h) => { const of = ch.filter((e) => e.path === h || e.path.startsWith(h.endsWith("/") ? h : `${h}/`)); return of.length > 0 && of.every((e) => e.how === "D"); }) }) }; }
    let from = x; if (mine.length) {
      const kept = passedOf(M); for (const e of mine) if (!kept.has(e.path) && !e.path.includes("\ufffd")) kept.set(e.path, e.was); try { keepPassed(M, kept); } catch (e) { return no((e as Error).message); }
      const r = runGit(m, M, ["update-index", "-z", "--index-info"], { input: indexInput(mine, "0".repeat(y.length)) }); if (r.code !== 0) return no(r.why);
      const w = g("write-tree"); if (w.code !== 0) return no(w.why); from = w.out.trim(); // `x` with these as `y` has them: nothing of them is left to write
    }
    if (take.length || !mine.length) out.wrote = true; const before = testSwitch("APAD_TEST_NOTES_BEFORE_APPLY"); if (before) { const [f, t] = before.split("\t"); writeFileSync(join(M, f), t); }
    second = second.filter(([p]) => !off.has(p)); const to = from ? [from, y] : [y]; let rt = second.length ? g("read-tree", "-n", "-m", "-u", ...to) : null;
    // the second files first, once git says it can write all: ended between two files, the next sync still finds this
    // device's text beside the note, and comes to the same two files
    if (rt?.code === 0) { rt = runGit(m, M, ["update-index", "-z", "--index-info"], { input: indexLines(second) }); if (rt.code === 0) rt = runGit(m, M, ["checkout-index", "-q", "-u", "-z", "--stdin"], { input: second.map(([p]) => `${p}\0`).join("") }); if (rt.code === 0) endAfter("second"); }
    if (!rt || rt.code === 0) rt = g("read-tree", "-m", "-u", ...to);
    if (rt.code !== 0) { say(`notes: a note changed while syncing (or a file here is in the way of one from the other device), so nothing was overwritten and nothing was sent. Your changes are recorded here; sync again. (${rt.why})`); return { end: done(false, { state: "held" }) }; }
    return { got: take.filter((e) => isNote(e.path)).length, passed: mine };
  };
  const BOTH = "notes: changed here and on another device, so both versions are kept, the second one as ";
  // names other devices changed while this one left them out, and that it leaves out no more: the ordinary merge, from the
  // version the file here goes back to, between it and the last commit's
  const passed = passedOf(M), then = new Map(passed);
  if (passed.size) {
    const inHead = new Map(had.map((h) => [h.path, h.blob])), sending = new Set(pl.send), held = new Set(pl.left.filter((l) => l.kind === "memory-out").map((l) => l.path)), loose = new Map<string, string>();
    for (const [p, was] of passed) {
      const head = inHead.get(p) ?? "", at = stat(join(M, ...p.split("/"))); if (was === head) { then.delete(p); continue; } // as it was before: nothing passed by
      if (pl.past.has(p) || held.has(p) || (!sending.has(p) && at && !(at.isDirectory() && pl.send.some((f) => f.startsWith(`${p}/`))))) continue; // still left out, for whatever reason
      then.delete(p); if ((sending.has(p) ? pl.ids.get(p) : "") !== head) loose.set(p, was);
    }
    if (loose.size && !still) {
      const no = (why: string) => { resetIndex(); return fail(`notes: git could not combine the notes here with those on GitHub (${why}); nothing was sent`, why); };
      const base = treeFrom(m, M, headOld, [...loose]); if ("why" in base) return no(base.why);
      const made: string[] = []; for (const [t, on] of [[base.tree, false], [tree, true], [refs.tree, true]] as const) { const ct = runGit(m, M, ["commit-tree", t, ...(on ? ["-p", made[0]] : []), "-m", "notes: left out before"], { env }); if (ct.code !== 0) return no(ct.why); made.push(ct.out.trim()); }
      const j = joined(made[1], made[2], false, headOld); if ("why" in j) return no(j.why);
      if (j.tree !== tree) { const b = bring(tree, j.tree, j.second); if ("end" in b) return b.end; tree = j.tree; out.received += b.got; endAfter("taken"); }
      out.both = [...out.both, ...j.both]; if (j.both.length) say(BOTH + j.both.join(", "));
    }
  }
  let C = headOld;
  if (headOld ? refs.tree !== tree : pl.send.length > 0) {
    const ct = runGit(m, M, ["commit-tree", tree, ...(headOld ? ["-p", headOld] : []), "-m", `notes: ${device} ${new Date().toISOString().slice(0, 16)}Z`], { env }); C = ct.out.trim();
    if (!C) { resetIndex(); return fail("notes: git could not record the notes; nothing was sent", ct.why); }
    const up = g("update-ref", "HEAD", C, ...(headOld ? [headOld] : [])); if (up.code !== 0) { resetIndex(); return fail(`notes: git could not record the notes (${up.why}); nothing was sent`, up.why); }
    endAfter("recorded");
  }
  if (passed.size) try { keepPassed(M, then); } catch (e) { return fail(`notes: the notes folder cannot be written (${(e as Error).message}); nothing was sent`, (e as Error).message); }
  out.here = C; out.unsent = !!C && C !== refs.remote;
  if (n.why) { say(`notes: ${C !== headOld ? "changes recorded" : "nothing new"} on this computer only — not sent (${n.why})`); return done(true, { state: "waiting" }); }
  // 3. merge, decided before any file here changes
  const anc = (x: string, y: string) => g("merge-base", "--is-ancestor", x, y).code === 0;
  let Mg = C, both: string[] = [], second: [string, string][] = [];
  if (R && (!C || (R !== C && anc(C, R)))) Mg = R;
  else if (R && C && R !== C && !anc(R, C)) {
    const mb = g("merge-base", C, R), t = mb.code > 1 ? { why: mb.why } : joined(C, R, !mb.out.trim(), R);
    if ("why" in t) return fail(`notes: git could not combine the notes here with those on GitHub (${t.why}); your changes are recorded here and nothing was sent`, t.why); const tree = t.tree; both = t.both; second = t.second;
    const ct = runGit(m, M, ["commit-tree", tree, "-p", C, "-p", R, "-m", `notes: ${device} merge`], { env }); Mg = ct.out.trim();
    if (!Mg) return fail(`notes: git could not combine the notes here with those on GitHub (${ct.why}); your changes are recorded here and nothing was sent`, ct.why);
  }
  if (Mg !== C) endAfter("merged");
  // 4. the received notes are written; a file in the way stops the sync, nothing is sent
  if (Mg !== C) {
    const b = bring(C, Mg, second); if ("end" in b) return b.end;
    endAfter("written"); const up = g("update-ref", "HEAD", Mg); if (up.code !== 0) return fail(`notes: git could not record the received notes (${up.why}); nothing was sent`, up.why);
    out.here = Mg; out.received += b.got; endAfter("moved");
    out.both = [...out.both, ...both]; if (both.length) say(BOTH + both.join(", "));
    if (b.passed.length) {
      const kept = passedOf(M); for (const e of b.passed) if (kept.get(e.path) === e.id) kept.delete(e.path); try { keepPassed(M, kept); } catch {} // the version the file here goes back to again; not written: the next sync does it
      const p = plan(c, m); if (!p.bad && [...passedOf(M).keys()].some((f) => !p.past.has(f))) return round(c, m, M, branch, { ...n, at: undefined }, r); /* the received list leaves them out no more: taken over now, with everything here recorded */
      if (!p.bad) out.left = p.left; for (const l of out.left) if (l.elsewhere) say(`notes: left out — ${l.path}: ${l.why}`); // named as a look right after names them
    }
  }
  if (!n.send) return done(true, { state: "waiting" });
  // 5. push
  const sending = !!Mg && Mg !== R;
  if (sending) {
    if (marksOf(c, m, M).off) { say(STOPPED.replace("nothing was done", "nothing was sent")); return done(false); } // taken back while this ran
    const pu = await runGitNet(m, M, ["push", "-q", n.url, `${Mg}:refs/heads/${branch}`], { token: n.a!.token });
    if (pu.code !== 0) { // another device was faster: no trouble, the next round takes its notes in first
      const race = /non-fast-forward|fetch first|cannot lock ref/i.test(pu.err + pu.why);
      say(`notes: the notes could not be sent (${pu.why}); they are recorded here — sync again`); return done(false, { state: "waiting", trouble: race ? null : { kind: /remote rejected/i.test(pu.err) ? "right" : troubleKind(undefined, pu.err + pu.why), text: pu.why } });
    }
    endAfter("sent"); g("update-ref", `refs/remotes/origin/${branch}`, Mg);
    { const ch = changesOf(m, M, R, Mg); out.sent = typeof ch === "string" ? 0 : ch.filter((x) => isNote(x.path)).length; }
  }
  out.unsent = false;
  say(`notes: in sync with ${n.full} — ${sending ? "sent" : "nothing to send"}${Mg !== C ? ", received the other device's notes" : ""} (${pl.send.length} file(s) kept in sync, ${pl.left.length} left out)`);
  return done(true, { state: "synced", other: Mg });
}

export { NOTES_REPO };
