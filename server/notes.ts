// D101 Private notes, the engine: a project's `agent/private/` folder (the mount) is a git repository of its own, on
// branch `p/<id>` of the user's private notes repository (GitHub, found or created by server/github.ts); the
// repository's `main` holds the marker (`apad-notes.json`), one `projects/<id>.json` per project and one
// `devices/<id>.json` per device (server/notes-devices.ts), cloned into the personal folder's `notes/main/`. Nothing here is ever part of the project's tracked text (D101b).
//  init  find or create the repository; make the mount a repository IN PLACE (its files kept byte for byte, nothing
//        overwritten); write the mount's .gitattributes, .gitignore, README.md and .here only when missing; join the
//        notes another device already sent (as a sync does, without sending).
//  sync  the repository still private (else stop) → fetch → upload checks (a secret, a link, a nested repository, a
//        file over 1 MB, a name Windows cannot hold or two names differing only by case: left out, named with the
//        reason) → commit as this device → merge (union for log files; histories that began apart too) → push. The
//        same note changed on both sides stops the sync: this device's version is recorded here, no file is changed
//        and nothing is sent until one is chosen (server/notes-choose.ts; both versions stay in the history). A file changed by another program while the sync runs, or one git
//        ignores here, is never overwritten: the sync stops instead. All notes gone from the folder = a cleanup: they
//        come back from the last commit and no deletion is sent.
// One APAD at a time in a mount (notegit.takeLock). A project's folder may bring git settings of its own: git calls in
// it carry server/gitsafe.ts's overrides, and settings that could lead the notes elsewhere stop the sync.
// git runs through server/notegit.ts (the token only as a github.com header in this one process's environment, never
// in argv or a repository's config; no prompts, no hooks, windowsHide). Same code on Linux and Windows.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { netRisk, REFUSE, repoGuardSync } from "./gitsafe";
import { gitEnded, runGit, runGitNet, takeLock, type GitCtx } from "./notegit";
import { DEVICE_FILE, deviceEmail, deviceFile, deviceId, deviceText, entryFor, fileSafe, namedAs, nameIssue, parseDevice, unsentEntry, readDevices, clashWords, thisSystem, today, type Device } from "./notes-devices";
import { authorName, canKeep, endAfter, filesOf, lastBy, rewrite, sameVersions, secondFor, sideOf, timeHere, treeWith, type Choice, type Chosen, type Keep, type Versions } from "./notes-choose";
import { renameRetry } from "./os";
import { nameProblem, real, samePath } from "./paths";
import { limit, testSwitch } from "./testswitch";
import { MARKER, NOTES_REPO, findOrCreate, signIn, stillPrivate, whoami, type Found, type Repo } from "./github";
import type { Auth } from "./release";
export { LOCAL_MAX_MS, NET_MAX_MS, NET_STALL_S } from "./notegit";
import { localValues, Scanner } from "../tools/leak-check";

export const MAX_NOTE = 1024 * 1024;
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
  gh?: string[] | null;         // the GitHub CLI (tests: a stand-in); undefined = the real one
  out?: (line: string) => void;
}
export type LeftKind = "secret" | "link" | "repository" | "big" | "name" | "case" | "unreadable";
/** A file that is not sent, and why; `line` = where a secret seems to be (never its value). */
export interface Left { path: string; why: string; kind: LeftKind; line?: number }
export type Trouble = { kind: "offline" | "public" | "right" | "signin" | "gone" | "taken" | "git"; text: string };
/** What a call did, for a caller that shows it in its own words (the lines are the developer command's).
 *  state: synced = the same on GitHub · waiting = recorded here, not sent (trouble says why; null = asked not to, or
 *  nothing attached) · choose = notes to choose between · held = a file here is in the way of a received one, or
 *  changed meanwhile (`held` names them) · busy = another APAD works in this folder · stopped = nothing was done. */
export interface Outcome {
  state: "synced" | "waiting" | "choose" | "held" | "busy" | "stopped"; trouble: Trouble | null;
  notes: number; bytes: number; sent: number; received: number; /** notes brought back after a cleanup */ back: number;
  /** recorded here and not on GitHub */ unsent: boolean; /** what is here and GitHub's version (as last seen) were put together, or `choose` says what is in the way */ compared: boolean;
  left: Left[]; held: string[]; choose: Choice[]; /** this device's and GitHub's commit */ here: string; other: string;
}
export interface Result extends Outcome { ok: boolean; lines: string[] }
const outcome = (): Outcome => ({ state: "stopped", trouble: null, notes: 0, bytes: 0, sent: 0, received: 0, back: 0, unsent: false, compared: false, left: [], held: [], choose: [], here: "", other: "" });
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
const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
/** A project's address as kept on `main`: owner/name on GitHub, host/path/name elsewhere. */
const ADDRESS_RE = /^[a-z0-9][a-z0-9.:-]*(\/[a-z0-9._~+-]+)+$/;
const projectDir = (c: Ctx) => c.project ?? c.apad;
const mountOf = (c: Ctx) => c.mount ?? join(projectDir(c), "agent", "private");
/** The git calls in a mount: always this very repository and folder (whatever its settings or the environment say), its
 *  own program-naming settings overridden (gitsafe), no link ever written, a renamed note never matched with another. */
const inMount = (c: Ctx): GitCtx => { const M = mountOf(c); return { git: c.git, ended: () => gitEnded(join(M, ".git")), pre: [...repoGuardSync(M), `--git-dir=${join(M, ".git")}`, `--work-tree=${M}`, "-c", "core.symlinks=false", "-c", "core.bare=false", "-c", "merge.renames=false"] }; };
const refusedBy = (m: GitCtx) => !!m.pre?.includes(REFUSE);
const storeOf = (c: Ctx) => c.store ?? join(c.apad, "PERSONAL", "notes");
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
/** The address git uses: GitHub's plain https address (no token in it); tests: a folder of bare repositories. */
export const remoteUrl = (owner: string, name: string) => testSwitch("APAD_TEST_GITHUB_BASE") ? join(testSwitch("APAD_TEST_GITHUB_BASE")!, owner, `${name}.git`) : `https://github.com/${owner}/${name}.git`;

/** The name in a mount's `.here`, "" = none. It stays as it is for ever: it is the name of the device's own files there. */
export function hereName(mount: string): string { const h = read(join(mount, ".here")).trim(); return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(h) ? h : ""; }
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
const inProject = (c: Ctx): GitCtx => ({ git: c.git, pre: repoGuardSync(projectDir(c)) });

const writeIfMissing = (f: string, text: string, made: string[], name: string) => { if (!existsSync(f)) { writeFileSync(f, text); made.push(name); } };

// ---------------- the repository ----------------
export type Ensured = { ok: true; found: "ours" | "created" | "adopted"; a: Auth; repo: Repo; full: string; url: string; reg: string; sent: { ok: boolean; why: string } | null }
  | { ok: false; kind: "clone"; why: string; found: "ours" | "created" | "adopted"; a: Auth; repo: Repo; full: string; url: string }
  | { ok: false; kind: "none" | "local" | "refused"; why: string; status?: number };
/** Files for the repository's `main` (null = removed), and the commit's words. Asked again when another device was faster. */
export type Register = (reg: string) => { files: Record<string, string | null>; message: string } | null;
/** The private repository (D101): signed in with the settings' GitHub token, else the GitHub CLI's (github.signIn);
 *  found by name and marker or created private (github.findOrCreate); its `main` cloned into the personal folder's
 *  `notes/main/` and the marker kept there. `register` adds files to the same commit on `main` (notes: a project's
 *  entry). kind none = no sign-in, local = GitHub not reached or refused the sign-in, refused = a repository of that
 *  name that is public or not ours (left untouched), clone = found but not downloaded.
 *  Several devices write `main`: each time it is set to GitHub's, the own files are written on it and sent; when
 *  another device was faster the whole step is done again (MAIN_TRIES). */
export const MAIN_TRIES = 3;
export async function ensureRepo(c: Ctx, o: { token?: string; device?: string; register?: Register } = {}): Promise<Ensured> {
  const a = signIn(o.token ?? c.token ?? "", c.gh);
  if (!a) return { ok: false, kind: "none", why: "no GitHub sign-in on this computer" };
  const me = await whoami(a);
  if (!me.ok) return { ok: false, kind: "local", why: me.why, status: me.status };
  const f: Found = await findOrCreate(a, me.login, NOTES_REPO, c.create !== false);
  if (f.state === "local" || f.state === "refused") return { ok: false, kind: f.state, why: f.why, status: f.status };
  const repo = f.repo, full = `${repo.owner}/${repo.name}`, url = remoteUrl(repo.owner, repo.name), found = f.state;
  const reg = join(storeOf(c), "main"); mkdirSync(storeOf(c), { recursive: true });
  // one at a time, the first download included, so the lock stands beside the clone; another holder is waited for a while
  const take = () => takeLock(join(reg, ".git"), "main", join(storeOf(c), "main.lock"));
  let lock = take(); for (let i = 0; lock === "busy" && i < 100; i++) { await Bun.sleep(limit(100)); lock = take(); }
  if (lock === "busy") return { ok: false, kind: "local", why: "Another APAD on this machine is working with the notes repository right now." };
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
    return { ok: true, found, a, repo, full, url, reg, sent: await writeMain(m, reg, a, repo, fresh, o) };
  } finally { lock.release(); }
}
const MAIN = "refs/remotes/origin/main";
const json = (s: string): any => { try { return JSON.parse(s); } catch { return null; } };
const addressesOf = (s: string): string[] => { const x = json(s)?.addresses; return Array.isArray(x) ? x.filter((v) => typeof v === "string") : []; };
export const projectEntry = (addresses: string[]) => JSON.stringify({ addresses: [...new Set(addresses)].sort() }, null, 1) + "\n";
async function writeMain(c: Ctx & GitCtx, reg: string, a: Auth, repo: Repo, fresh: boolean, o: { device?: string; register?: Register }): Promise<{ ok: boolean; why: string } | null> {
  const g = (...x: string[]) => runGit(c, reg, x), rev = (r: string) => g("rev-parse", "--verify", "--quiet", r).out.trim();
  for (let round = 1; ; round++) {
    if (!fresh || round > 1) await runGitNet(c, reg, ["fetch", "-q", "origin"], { token: a.token }); // no answer: on with what is known here; the sending then says why
    const there = rev(MAIN), mine = rev("refs/heads/main");
    // registrations recorded here and never sent (a refused push, also an older APAD's): written again on GitHub's version
    const kept: Record<string, string> = {}; let base = "";
    if (there && mine && g("merge-base", "--is-ancestor", mine, there).code !== 0) {
      base = g("merge-base", mine, there).out.trim();
      for (const p of g(...(base ? ["diff", "--name-only", "-z", "--diff-filter=AM", base, mine] : ["ls-tree", "-r", "--name-only", "-z", mine])).out.split("\0")) if (/^projects\/[^/]+\.json$/.test(p) || p === deviceFile(deviceId())) kept[p] = g("show", `${mine}:${p}`).out;
    }
    g("symbolic-ref", "HEAD", "refs/heads/main");
    if (there) { const r = g("reset", "-q", "--hard", MAIN); if (r.code !== 0) return { ok: false, why: r.why }; }
    const put = (files: Record<string, string | null>) => {
      for (const [rel, text] of Object.entries(files)) {
        const p = join(reg, ...rel.split("/"));
        if (text === null) { rmSync(p, { force: true }); g("rm", "-q", "--cached", "--ignore-unmatch", "--", rel); continue; }
        mkdirSync(dirname(p), { recursive: true }); if (!existsSync(p) || read(p) !== text) writeFileSync(p, text);
        g("add", "--", rel);
      }
    };
    put(Object.fromEntries(Object.entries(kept).flatMap(([rel, t]): [string, string | null][] => { const now = read(join(reg, ...rel.split("/"))); 
      const id = rel.match(DEVICE_FILE)?.[1]; if (id) {
        const m = parseDevice(id, t), d = m && unsentEntry(m, base ? parseDevice(id, g("show", `${base}:${rel}`).out) : null, parseDevice(id, now)); t = d ? deviceText(d) : t; return d && !namedAs(readDevices(reg), d.name, [id, ...d.was]) ? /* another device took the name meanwhile: asked again, never sent */ [[rel, t], ...d.was.map((w) => deviceFile(w)).filter((f) => DEVICE_FILE.test(f)).map((f): [string, null] => [f, null])] : []; }
      return [[rel, addressesOf(t).every((x) => addressesOf(now).includes(x)) && now ? now : projectEntry([...addressesOf(now), ...addressesOf(t)])]]; })));
    const r = o.register?.(reg);
    put({ [MARKER]: JSON.stringify({ apad_private_notes: 1, repo_id: repo.id }) + "\n", ...(r?.files ?? {}) });
    if (g("diff", "--cached", "--quiet").code !== 0) {
      const cm = runGit(c, reg, ["commit", "-q", "-m", r?.message ?? "notes: marker"], { env: o.device ? author(o.device) : author(me(c).name, me(c).email) });
      if (cm.code !== 0) return { ok: false, why: cm.why };
    }
    const head = rev("HEAD"); if (!head || head === there) return null;
    const pu = await runGitNet(c, reg, ["push", "-q", "origin", "HEAD:refs/heads/main"], { token: a.token });
    if (pu.code === 0) return { ok: true, why: "" };
    if (round >= MAIN_TRIES || !/rejected|non-fast-forward|fetch first|cannot lock ref/i.test(pu.err + pu.why)) return { ok: false, why: pu.why };
  }
}

// ---------------- this device among the devices ----------------
export type Named = { ok: true; me: Device; devices: Device[]; /** GitHub has it (false: recorded here, sent with the next contact) */ sent: boolean; repo: string } | { ok: false; why: string; clash?: Device; trouble?: Trouble };
const notReached = (e: Exclude<Ensured, { ok: true }>): Trouble => ({ kind: e.kind === "none" ? "signin" : e.kind === "refused" ? (/ is public/.test(e.why) ? "public" : "taken") : troubleKind("status" in e ? e.status : undefined, e.why), text: e.why });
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
/** The start of a round: what GitHub's `main` says now, this device seen today, and the addresses of the projects that
 *  sync. Never makes a repository. A device that is not listed any more is listed again, by `name`. */
export async function openRound(c: Ctx, o: { name: string; was?: string[]; projects: { id: string; addresses: string[] }[]; day?: string }): Promise<{ ok: true; repo: string; sent: boolean } | { ok: false; trouble: Trouble }> {
  const e = await ensureRepo({ ...c, create: false }, { register: (reg) => {
    const list = readDevices(reg), id = deviceId(), day = o.day ?? today(), prev = list.find((d) => d.id === id), was = prev ? (o.was ?? []).filter((w) => w && w !== prev.name && !prev.was.includes(w)) : [];
    const e = prev ? { entry: { ...prev, system: thisSystem(), seen: prev.seen > day ? prev.seen : day, was: [...prev.was, ...was] } } : entryFor(list, { id, system: thisSystem(), day }, { name: o.name, was: o.was }); // its own name stands, also where two devices chose the same one apart
    return { files: { ...("entry" in e ? { [deviceFile(id)]: deviceText(e.entry) } : {}), ...Object.fromEntries(o.projects.map((p) => [`projects/${p.id}.json`, projectEntry([...addressesOf(read(join(reg, "projects", `${p.id}.json`))), ...p.addresses])])) }, message: "notes: devices and projects" };
  } });
  if (!e.ok) return { ok: false, trouble: notReached(e) };
  if (e.sent?.ok === false && troubleKind(undefined, e.sent.why) !== "offline") return { ok: false, trouble: { kind: troubleKind(undefined, e.sent.why), text: e.sent.why } };
  return { ok: true, repo: e.full, sent: e.sent?.ok !== false };
}
/** Take a device that is no longer used off the list: its notes and versions stay. Not this one. */
export async function removeDevice(c: Ctx, id: string): Promise<{ ok: true; devices: Device[] } | { ok: false; why: string; trouble?: Trouble }> {
  if (!DEVICE_FILE.test(deviceFile(id)) || id === deviceId()) return { ok: false, why: "Only another device can be removed from the list." };
  const e = await ensureRepo(c, { register: () => ({ files: { [deviceFile(id)]: null }, message: "notes: devices" }) });
  if (!e.ok) return { ok: false, why: e.why, trouble: notReached(e) };
  if (e.sent?.ok === false) return { ok: false, why: e.sent.why, trouble: { kind: troubleKind(undefined, e.sent.why), text: e.sent.why } };
  return { ok: true, devices: readDevices(e.reg) };
}

// ---------------- a project as it stands, and the user's yes and no ----------------
export interface Facts {
  own: boolean; /** its git origin, as `address` and the id made from it */ address: string; id: string;
  /** the folder is there, a real one */ folder: boolean; attached: string; /** the repository the folder is set to */ repo: string; off: boolean; foreign: boolean; tracked: boolean; here: string;
  has: boolean; notes: number; bytes: number; left: Left[]; /** changes when a file here does */ sig: string;
}
const ALL = "*"; // the ignore file a first note comes with: everything, until the user's yes
const walkSig = (M: string): { sig: string; has: boolean } => {
  const h = createHash("sha256"); let has = false;
  const w = (d: string, rel: string) => { let ns: string[] = []; try { ns = readdirSync(d).sort(); } catch {} for (const n of ns) { if (n === ".git") continue; const p = join(d, n), r = rel ? `${rel}/${n}` : n; try { const s = lstatSync(p); if (s.isDirectory()) w(p, r); else { h.update(`${r}\0${s.size}\0${s.mtimeMs}\0`); has ||= isNote(r); } } catch {} } };
  w(M, ""); return { sig: h.digest("hex"), has };
};
/** What the page has to know about a project; reads only. `prev` = the last answer: files that did not change are not
 *  read again; `brief`: without its files. `scratch`: an empty bare repository of APAD's, for listing a folder that is none yet. */
export function lookAt(c: Ctx, scratch: string, prev?: Facts, brief = false): Facts {
  const P = projectDir(c), M = mountOf(c), pg = inProject(c), g = (...x: string[]) => runGit(pg, P, x);
  const same = (a: string, b: string) => { try { return samePath(real(a) ?? a, real(b) ?? b); } catch { return false; } };
  const own = existsSync(join(P, ".git")) && same(g("rev-parse", "--show-toplevel").out.trim(), P), at = own ? projectOf(c) : null;
  const isDir = (d: string) => { try { return lstatSync(d).isDirectory(); } catch { return false; } }, folder = isDir(join(P, "agent")) && isDir(M);
  const f: Facts = { own, address: at?.address ?? "", id: at?.id ?? "", folder, attached: "", repo: "", off: false, foreign: false, tracked: own && g("ls-files", "-z", "--", "agent/private").out !== "", here: "", has: false, notes: 0, bytes: 0, left: [], sig: "" };
  if (!folder) return f;
  const repo = existsSync(join(M, ".git")), m = repo ? inMount(c) : null;
  if (m) {
    f.attached = runGit(m, M, ["config", "apad.notes-id"]).out.trim(); f.repo = runGit(m, M, ["config", "apad.notes-repo"]).out.trim(); f.off = isOff(m, M);
    f.foreign = !isDir(join(M, ".git")) || refusedBy(m) || (!f.attached && (runGit(m, M, ["rev-parse", "--verify", "--quiet", "HEAD"]).code === 0 || runGit(m, M, ["for-each-ref"]).out !== ""));
    if (f.foreign) { f.has = !brief && walkSig(M).has; return f; }
  }
  f.here = hereName(M); if (brief) return f; // not its files
  const s = walkSig(M); f.has = s.has; f.sig = `${s.sig}${f.attached}`;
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
/** The user's yes to a project, the part on this computer: kept out of the project's git first (one line in its local
 *  ignore list, only if it is not ignored already), then the folder a repository of its own, set to that repository.
 *  Nothing is sent; no note is changed. */
export async function attach(c: Ctx, o: { id: string; repo: string }): Promise<{ ok: true } | { ok: false; why: string }> {
  const P = projectDir(c), M = mountOf(c), pg = inProject(c), no = (why: string) => ({ ok: false as const, why });
  if (!ID_RE.test(o.id) || !REPO_RE.test(o.repo)) return no("This project cannot be named in the notes repository.");
  const ignored = () => runGit(pg, P, ["check-ignore", "-q", "agent/private"]).code === 0;
  mkdirSync(M, { recursive: true });
  if (!ignored()) {
    const f = resolve(P, runGit(pg, P, ["rev-parse", "--git-path", "info/exclude"]).out.trim() || ".git/info/exclude");
    try { mkdirSync(dirname(f), { recursive: true }); const t = read(f); writeFileSync(f, `${t}${t && !t.endsWith("\n") ? "\n" : ""}/agent/private/\n`); } catch (e) { return no(`The project's own ignore list could not be written (${(e as Error).message}).`); }
    if (!ignored()) return no("The project's own rules would take the notes into the project, so they cannot sync.");
  }
  if (!existsSync(join(M, ".git"))) { const g = runGit(c, M, ["init", "-q"]); if (g.code !== 0) return no(`Git could not make the notes folder a repository (${g.why}).`); }
  const r = await alone({ ...c, out: undefined }, `p/${o.id}`, starting({ ...c, out: undefined }), async () => {
    const s = starting({ ...c, out: undefined }), m = inMount(c), g = (...x: string[]) => runGit(m, M, x), stop = (text: string) => s.done(false, { trouble: { kind: "git", text } });
    if (refusedBy(m)) return stop("The notes folder's own git settings cannot be read in full.");
    const was = g("config", "apad.notes-id").out.trim();
    if (was && was !== o.id) return stop("The notes folder already belongs to another project.");
    if (!was) { if (g("rev-parse", "--verify", "--quiet", "HEAD").code === 0) return stop("The notes folder is already a git repository of something else."); g("symbolic-ref", "HEAD", `refs/heads/p/${o.id}`); }
    const [ow, nm] = o.repo.split("/"), url = remoteUrl(ow, nm);
    for (const [k, v] of [...mountSettings(o.id), ["apad.notes-repo", o.repo]]) { const x = g("config", k, v); if (x.code !== 0) return stop(`Git could not set up the notes folder (${x.why}).`); }
    if (g("remote", "get-url", "origin").code === 0) g("remote", "set-url", "origin", url); else g("remote", "add", "origin", url);
    const ig = join(M, ".gitignore"); if (!existsSync(ig) || read(ig).trim() === ALL) writeFileSync(ig, IGNORE);
    writeIfMissing(join(M, ".gitattributes"), ATTRIBUTES, [], ""); const mine = me(c); writeIfMissing(join(M, ".here"), (mine.named ? fileSafe(mine.name) : deviceName(M)) + "\n", [], "");
    if (isOff(m, M)) g("config", "--unset-all", OFF_KEY); // last: until here the folder stays stopped
    return s.done(true);
  });
  return r.ok ? { ok: true } : no(r.state === "busy" ? "Another APAD works in this project's notes folder right now. Try again in a moment." : r.trouble?.text ?? "The notes folder could not be set up.");
}
/** The user's no to a project that synced: kept in the folder's own git settings, so every APAD of this computer stops. */
export function stopFolder(c: Ctx): { ok: boolean; why: string } {
  const M = mountOf(c); if (!existsSync(join(M, ".git"))) return { ok: true, why: "" };
  const r = runGit(inMount(c), M, ["config", OFF_KEY, "1"]); return { ok: r.code === 0, why: r.why };
}

// ---------------- init ----------------
type Say = (s: string) => void;
const starting = (c: Ctx) => { const lines: string[] = [], out = outcome(); return { lines, out, say: ((s) => { lines.push(s); c.out?.(s); }) as Say, done: (ok: boolean, more: Partial<Outcome> = {}): Result => ({ ...Object.assign(out, more), ok, lines }) }; };
const BUSY = "notes: another APAD is working in this notes folder right now, so nothing was done; try again in a moment";
/** Run `f` as the only APAD in the mount's repository. */
async function alone(c: Ctx, branch: string, r: ReturnType<typeof starting>, f: () => Promise<Result>): Promise<Result> {
  const l = takeLock(join(mountOf(c), ".git"), branch);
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
  const branch = `p/${id}`, made = !existsSync(join(M, ".git"));
  if (made) { const g = runGit(c, M, ["init", "-q"]); if (g.code !== 0) { say(`notes: git could not make the notes folder a repository (${g.why})`); return done(false, { trouble: { kind: "git", text: g.why } }); } }
  return alone(c, branch, r, async () => {
    const m = inMount(c), g = (...x: string[]) => runGit(m, M, x);
    if (refusedBy(m)) { say("notes: the notes folder's own git settings cannot be read in full, so nothing was done"); return done(false, { trouble: { kind: "git", text: "the notes folder's own git settings cannot be read in full" } }); }
    const cur = g("symbolic-ref", "--short", "HEAD").out.trim();
    // just made here, or by a run that ended before it could name the branch
    if (made || (cur !== branch && !g("config", "apad.notes-id").out.trim() && g("rev-parse", "--verify", "--quiet", "HEAD").code !== 0 && !g("for-each-ref").out.trim())) {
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
    if (!existsSync(join(M, ".gitignore"))) { writeFileSync(join(M, ".gitignore"), IGNORE); say("notes: written (it was missing): .gitignore"); }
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
    // this project's notes already on GitHub (another device): joined as a sync does it, nothing sent. A note that
    // differs here and there is never decided for the user: both versions stay until one is chosen
    const net = await reach(c, m, M, branch, { a, url });
    if ("R" in net && net.R && (!g("rev-parse", "--verify", "--quiet", "HEAD").out.trim() || !g("merge-base", "HEAD", net.R).out.trim())) {
      const j = await round(c, m, M, branch, { a, url, full, R: net.R, send: false, why: "" }, r);
      if (j.ok) say(`notes: attached to the notes already on GitHub (${branch}); files only there were added, none here was changed`);
      else { defaults(); return done(true); }
    }
    defaults();
    say("notes: ready — `./apad notes sync` sends and receives");
    return done(true, { state: "waiting", trouble: "why" in net ? { kind: net.kind, text: net.why } : null });
  });
}

// ---------------- upload checks ----------------
export interface Plan { send: string[]; gone: string[]; left: Left[]; /** the notes among `send`, and their size */ notes: number; bytes: number }
/** What a sync would send: every file git sees (not ignored), each one judged; tracked files that are gone. */
export function plan(c: Ctx, m: GitCtx = inMount(c), ignore = ["--exclude-standard"]): Plan {
  const M = mountOf(c), out: Plan = { send: [], gone: [], left: [], notes: 0, bytes: 0 };
  const all = runGit(m, M, ["ls-files", "-z", "--cached", "--others", ...ignore]).out.split("\0").filter(Boolean);
  const deleted = new Set(runGit(m, M, ["ls-files", "-z", "--deleted"]).out.split("\0").filter(Boolean));
  const sc = new Scanner(c.apad, localValues(c.apad), []); // the guard's secret rules R1-R9 and this folder's secrets by value (not its home path: notes may name it)
  const seenCase = new Map<string, string>();
  for (const rel of [...new Set(all)].sort()) {
    if (deleted.has(rel)) { out.gone.push(rel); continue; }
    const left = (kind: LeftKind, why: string, line?: number) => out.left.push({ path: rel, why, kind, ...(line ? { line } : {}) });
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
    const before = sc.findings.length;
    try { readFileSync(p).toString("utf8").split(/\r?\n/).forEach((l, i) => sc.line(l, i + 1, rel)); } catch { left("unreadable", "could not be read"); continue; }
    if (sc.findings.length > before) { const f = sc.findings[before]; left("secret", `looks like a secret (line ${f.line}, rule ${f.rule}); read it and remove the secret`, f.line); continue; }
    out.send.push(rel); if (isNote(rel)) { out.notes++; out.bytes += st.size; }
  }
  return out;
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
  const differ = new Set(hasHead ? runGit(m, M, ["diff", "-z", "--name-only", "HEAD"]).out.split("\0").filter(Boolean) : []);
  const changed = pl.send.filter((f) => !inHead.has(f) || differ.has(f));
  lines.push(`notes: ${M} — branch ${br}, ${repo ? `repository ${repo}` : "this computer only"}, device ${deviceName(M)}`);
  lines.push(`notes: ${pl.send.length} file(s) would be kept in sync, ${changed.length + pl.gone.length} changed since the last sync, ${pl.left.length} left out`);
  for (const l of pl.left) lines.push(`notes: left out — ${l.path}: ${l.why}`);
  return { ok: true, lines, plan: pl };
}

// ---------------- sync ----------------
type Net = { a: Auth; url: string };
/** This project's branch as GitHub has it now, fetched: R = its commit ("" = none there yet). */
async function reach(c: Ctx, m: GitCtx, M: string, branch: string, n: Net): Promise<{ R: string } | { why: string; kind: Trouble["kind"] }> {
  const risk = await netRisk(M); // the folder's own settings could send the notes elsewhere: no network call in it
  if (risk) return { why: `the notes folder has a git setting APAD does not follow: ${risk}`, kind: "git" };
  // by its address, never by the name `origin`: what was asked to be private is what is written to
  const ls = await runGitNet(m, M, ["ls-remote", "--heads", n.url, `refs/heads/${branch}`], { token: n.a.token });
  if (ls.code !== 0) return { why: `GitHub could not be reached: ${ls.why}`, kind: ls.code === 127 ? "git" : troubleKind(undefined, ls.err + ls.why) };
  if (!ls.out.trim()) return { R: "" };
  const fe = await runGitNet(m, M, ["fetch", "-q", n.url, `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { token: n.a.token });
  if (fe.code !== 0) return { why: `the notes on GitHub could not be downloaded (${fe.why})`, kind: troubleKind(undefined, fe.err + fe.why) };
  return { R: runGit(m, M, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]).out.trim() };
}
/** The entries `git merge-tree -z` lists for a merge that needs a choice (read from git's records, never its words). */
function choices(entries: string[], C: string, R: string): Choice[] {
  const by = new Map<string, Choice>();
  for (const e of entries) {
    const x = e.match(/^\d+ ([0-9a-f]+) ([123])\t([\s\S]+)$/); if (!x) continue;
    // a file here, a folder of that name there: git lists the file as `name~<commit>`
    const cut = [C, R].map((k) => `~${k}`).find((k) => x[3].endsWith(k)), note = cut ? x[3].slice(0, -cut.length) : x[3];
    const one = by.get(note) ?? { note, here: "", other: "", base: "" }; by.set(note, one);
    if (cut) one.folder = true;
    one[x[2] === "1" ? "base" : x[2] === "2" ? "here" : "other"] = x[1];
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
/** The user stopped this folder in a portal of this computer (any APAD folder's): nothing works in it until a new yes. */
const OFF_KEY = "apad.notes-off", STOPPED = "notes: syncing of this folder was stopped in the portal (APAD menu → Private notes); nothing was done";
const isOff = (m: GitCtx, M: string) => runGit(m, M, ["config", "--get", OFF_KEY]).out.trim() !== "";
/** `f` as the only APAD in a mount that is set up, on its branch, not stopped and (when named) set to `repo`. */
async function inFolder(c: Ctx, r: ReturnType<typeof starting>, repo: string | undefined, f: (m: GitCtx, M: string, branch: string, full: string) => Promise<Result>): Promise<Result> {
  const { say, done } = r;
  const M = mountOf(c);
  if (!existsSync(join(M, ".git"))) { say("notes: the notes folder is not set up — `./apad notes init`"); return done(false); }
  const m = inMount(c);
  if (refusedBy(m)) { say("notes: the notes folder's own git settings cannot be read in full, so nothing was done"); return done(false, { trouble: { kind: "git", text: "the notes folder's own git settings cannot be read in full" } }); }
  const branch = runGit(m, M, ["symbolic-ref", "--short", "HEAD"]).out.trim();
  if (!/^p\/[a-z0-9][a-z0-9._-]*$/.test(branch)) { say("notes: the notes folder is not on a notes branch (p/<id>); nothing was done"); return done(false, { trouble: { kind: "git", text: "the notes folder is not on the branch of its notes" } }); }
  return alone(c, branch, r, async () => {
    if (isOff(m, M)) { say(STOPPED); return done(false); }
    const full = runGit(m, M, ["config", "apad.notes-repo"]).out.trim();
    if (repo !== undefined && repo.toLowerCase() !== full.toLowerCase()) { say(`notes: this folder is set to ${full || "no repository"}, not to ${repo}; nothing was done`); return done(false, { trouble: { kind: "git", text: `the notes folder is set to ${full || "no repository"}` } }); }
    return f(m, M, branch, full);
  });
}
/** `repo`: the repository the user said yes to; a folder set to another one is not sent. `choices`: what the user chose
 *  for notes changed on both sides; they count when there is one for each such note, for exactly these versions. */
export async function sync(c: Ctx, o: { local?: boolean; repo?: string; choices?: Chosen[] } = {}): Promise<Result> {
  const r = starting(c), { say, done } = r;
  return inFolder(c, r, o.repo, async (m, M, branch, full) => {
    // 1. still private? (else nothing is sent; no answer = this computer only) 2. what GitHub has now
    let a: Auth | null = null, why = "", R = "", url = "";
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
        const n = await reach(c, m, M, branch, { a, url });
        if ("why" in n) not(n.why, n.kind); else R = n.R;
      }
    }
    return round(c, m, M, branch, { a, url, full, R, send: true, why, choices: o.choices }, r);
  });
}
const seen = (m: GitCtx, M: string, branch: string) => runGit(m, M, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]).out.trim();
/** The choices put into the notes here, with GitHub's version as it was last seen; nothing is asked or sent. */
export async function settle(c: Ctx, o: { repo?: string; choices: Chosen[] }): Promise<Result> {
  const r = starting(c);
  return inFolder(c, r, o.repo, (m, M, branch, full) => round(c, m, M, branch, { a: null, url: "", full, R: seen(m, M, branch), send: false, why: "", choices: o.choices }, r));
}
/** Both versions of a note that needs a choice, as they are now: this folder is recorded first, no file changes and
 *  GitHub is not asked. `again`: a choice that was taken back, whose versions are in the history. */
export async function versions(c: Ctx, o: { repo?: string; note: string; again?: Chosen }): Promise<Result & { versions?: Versions }> {
  const r = starting(c); let v: Versions | undefined;
  const res = await inFolder(c, r, o.repo, async (m, M, branch, full) => {
    const show = (x: Choice, tree: string, time: string, from: Chosen["from"]) => { v = { choice: x, here: sideOf(m, M, x, x.here, time, MAX_NOTE), other: sideOf(m, M, x, x.other, from.time, MAX_NOTE), from, as: canKeep(x, "both") ? secondFor(m, M, x, filesOf(m, M, tree), me(c).name, otherName(c, from)) : "" }; };
    if (o.again) { const { note, here, other, base, folder } = o.again; show({ note, here, other, base, ...(folder ? { folder } : {}) }, "HEAD", o.again.time, o.again.from); return r.done(true, { state: "waiting" }); }
    const R = seen(m, M, branch);
    return round(c, m, M, branch, { a: null, url: "", full, R, send: false, why: "", look: (choose, tree) => { const x = choose.find((y) => y.note === o.note); if (x) show(x, tree, timeHere(m, M, x.note), lastBy(m, M, R, x.note)); } }, r);
  });
  return { ...res, ...(v ? { versions: v } : {}) };
}
const otherName = (c: Ctx, a: Chosen["from"]) => authorName(readDevices(join(storeOf(c), "main")), a);
/** Another choice after an undo: written as an ordinary change, which the next sync records and sends. */
export async function chooseAgain(c: Ctx, o: { repo?: string; was: Chosen; keep: Keep; as: string }): Promise<Result & { changed?: true }> {
  const r = starting(c); let changed = false;
  const res = await inFolder(c, r, o.repo, async (m, M) => { const x = rewrite(m, M, o.was, o.keep, o.as); if (x.ok) return r.done(true, { state: "waiting", unsent: true }); changed = !!x.changed; return r.done(false, { trouble: { kind: "git", text: x.why } }); });
  return { ...res, ...(changed ? { changed: true } : {}) };
}
/** Record this folder, bring in R (GitHub's commit) and send. why set = record only; send false = all but the sending;
 *  look = stop before anything received is written, telling the notes to choose between and the merged tree. */
async function round(c: Ctx, m: GitCtx, M: string, branch: string, n: { a: Auth | null; url: string; full: string; R: string; send: boolean; why: string; choices?: Chosen[]; look?: (choose: Choice[], tree: string) => void }, r: ReturnType<typeof starting>): Promise<Result> {
  const { say, done, out } = r, { R } = n, g = (...x: string[]) => runGit(m, M, x), split = (s: string) => s.split("\0").filter(Boolean);
  const fail = (text: string, why: string, more: Partial<Outcome> = {}) => { say(text); return done(false, { state: "waiting", trouble: { kind: "git", text: why }, ...more }); };
  const headOld = g("rev-parse", "--verify", "--quiet", "HEAD").out.trim(); out.here = headOld; out.other = R;
  // the index starts from the last commit without any file times: `git add` then reads every note's content, so an
  // edit git's quick check would call unchanged (same size, the old time stamp kept or a coarse clock) is still sent
  const resetIndex = () => (headOld ? g("read-tree", headOld) : g("read-tree", "--empty"));
  const ri = resetIndex(); if (ri.code !== 0) return fail(`notes: git could not record the notes (${ri.why}); nothing was sent`, ri.why);
  // histories that began apart (recorded here before the first contact, or never): APAD's own unchanged template gives
  // way to the other devices' version of that file; nothing a person wrote is replaced
  if (R && (!headOld || !g("merge-base", headOld, R).out.trim())) for (const [f, text] of [[".gitattributes", ATTRIBUTES], [".gitignore", IGNORE], ["README.md", README]]) {
    const p = join(M, f), theirs = g("cat-file", "blob", `${R}:${f}`);
    if (theirs.code === 0 && (existsSync(p) ? read(p) === text : !headOld)) writeFileSync(p, theirs.raw ?? "");
  }
  // 1. upload checks, 2. commit as this device
  let pl = plan(c, m);
  const add = () => pl.send.length ? runGit(m, M, ["add", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: pl.send.join("\0") + "\0" }) : null;
  let ad = add(); if (ad && ad.code !== 0) { resetIndex(); return fail(`notes: git could not record the notes (${ad.why}); nothing was sent`, ad.why); }
  { // every note gone (a cleanup of the project's folder): they come back, no deletion is sent. Notes that only moved
    // (their content is still here under other names) and one note deleted by itself are the user's own change
    const had = headOld ? split(g("ls-tree", "-r", "-z", "HEAD").out).map((l) => { const [i, p] = l.split("\t"); return { path: p, blob: i.split(" ")[2] }; }) : [], gone = new Set(pl.gone);
    const notes = had.filter((h) => isNote(h.path)), all = notes.length > 0 && notes.every((h) => gone.has(h.path));
    if (all && (notes.length > 1 || gone.has(".gitignore"))) {
      const sending = new Set(pl.send), here = new Set(split(g("ls-files", "-s", "-z").out).map((l) => l.split("\t")).filter(([, p]) => sending.has(p)).map(([i]) => i.split(" ")[1]));
      if (notes.some((h) => !here.has(h.blob))) {
        resetIndex(); const co = runGit(m, M, ["checkout-index", "-q", "-z", "--stdin"], { input: pl.gone.join("\0") + "\0" });
        pl = plan(c, m); out.back = notes.filter((h) => existsSync(join(M, ...h.path.split("/")))).length;
        if (co.code !== 0 && out.back < notes.length) return fail(`notes: all notes were gone from this folder and could not all be put back (${co.why}); nothing was sent`, co.why);
        say(`notes: all notes were gone from this folder; ${out.back} came back from the last recorded version, and no deletion was sent`);
        ad = add(); if (ad && ad.code !== 0) { resetIndex(); return fail(`notes: git could not record the notes (${ad.why}); nothing was sent`, ad.why); }
      }
    }
  }
  Object.assign(out, { notes: pl.notes, bytes: pl.bytes, left: pl.left });
  for (const l of pl.left) say(`notes: left out — ${l.path}: ${l.why}`);
  if (pl.gone.length) runGit(m, M, ["rm", "-q", "--cached", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: pl.gone.join("\0") + "\0" });
  const tree = g("write-tree").out.trim();
  const dev = me(c), device = dev.name, env = author(device, dev.email);
  let C = headOld;
  if (headOld ? g("rev-parse", `${headOld}^{tree}`).out.trim() !== tree : pl.send.length > 0) {
    const ct = runGit(m, M, ["commit-tree", tree, ...(headOld ? ["-p", headOld] : []), "-m", `notes: ${device} ${new Date().toISOString().slice(0, 16)}Z`], { env }); C = ct.out.trim();
    if (!C) { resetIndex(); return fail("notes: git could not record the notes; nothing was sent", ct.why); }
    const up = g("update-ref", "HEAD", C, ...(headOld ? [headOld] : [])); if (up.code !== 0) { resetIndex(); return fail(`notes: git could not record the notes (${up.why}); nothing was sent`, up.why); }
    endAfter("recorded");
  }
  out.here = C; out.unsent = !!C && C !== g("rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`).out.trim();
  if (n.why) { say(`notes: ${C !== headOld ? "changes recorded" : "nothing new"} on this computer only — not sent (${n.why})`); return done(true, { state: "waiting" }); }
  // 3. merge, decided before any file here changes
  const anc = (x: string, y: string) => g("merge-base", "--is-ancestor", x, y).code === 0;
  let Mg = C;
  if (R && (!C || (R !== C && anc(C, R)))) Mg = R;
  else if (R && C && R !== C && !anc(R, C)) {
    const mb = g("merge-base", C, R), mt = mb.code > 1 ? mb : g("merge-tree", "--write-tree", "-z", "--no-messages", ...(mb.out.trim() ? [] : ["--allow-unrelated-histories"]), C, R);
    const parts = mt.out.split("\0"), choose = mt.code === 1 ? choices(parts.slice(1), C, R) : [];
    const picks = choose.flatMap((x) => { const k = n.choices?.find((y) => sameVersions(x, y) && canKeep(x, y.keep)); return k ? [{ ...k, ...x }] : []; });
    let tree = parts[0];
    if (choose.length && (n.look || picks.length < choose.length)) {
      n.look?.(choose, tree); out.compared = true;
      say(`notes: the same note was changed here and on another device (${choose.map((x) => x.note).join(", ")}); nothing was changed here and nothing was sent (this device's version is recorded here). Keep one version of it, then sync again.`);
      return done(false, { state: "choose", choose });
    }
    // only 1 with its list is a choice; anything else is git failing (128, 129: a git too old for this)
    if (picks.length) { const t = treeWith(m, M, tree, picks, { C, R, mine: device, name: (a) => otherName(c, a) }); if ("why" in t) return fail(`notes: git could not combine the notes here with those on GitHub (${t.why}); your changes are recorded here and nothing was sent`, t.why); tree = t.tree; }
    else if (mt.code !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) return fail(`notes: git could not combine the notes here with those on GitHub (${mt.why}); your changes are recorded here and nothing was sent`, mt.why);
    const ct = runGit(m, M, ["commit-tree", tree, "-p", C, "-p", R, "-m", `notes: ${device} merge`], { env }); Mg = ct.out.trim();
    if (!Mg) return fail(`notes: git could not combine the notes here with those on GitHub (${ct.why}); your changes are recorded here and nothing was sent`, ct.why);
  }
  if (n.look) { n.look([], ""); return done(true, { state: "waiting", compared: true }); }
  if (Mg !== C) endAfter("merged");
  // 4. the received notes are written — git refuses to overwrite a file that changed since it was read (another program
  //    writing a note just now): the sync stops, nothing is sent
  const changed = (x: string, y: string) => { const o = split(x ? g("diff-tree", "-r", "-z", "--no-renames", "--name-status", x, y).out : g("ls-tree", "-r", "-z", "--name-only", y).out); return x ? o.flatMap((v, i) => (i % 2 ? [] : [{ how: v, path: o[i + 1] }])) : o.map((path) => ({ how: "A", path })); };
  if (Mg !== C) {
    const ch = changed(C, Mg), names = new Set(ch.map((x) => x.path)), known = new Set(C ? split(g("ls-tree", "-r", "-z", "--name-only", C).out) : []);
    const own = pl.left.filter((l) => names.has(l.path) || (l.path.endsWith("/") && [...names].some((p) => p.startsWith(l.path)))).map((l) => l.path);
    const held = [...new Set([...own, ...inTheWay(m, M, ch.filter((x) => x.how === "A").map((x) => x.path), Mg, known)])];
    if (held.length) { say(`notes: another device has a different version of a file that is left out here (${held.join(", ")}); nothing was overwritten and nothing was sent. Change, move or remove the file here, then sync again.`); return done(false, { state: "held", held }); }
    const before = testSwitch("APAD_TEST_NOTES_BEFORE_APPLY"); if (before) { const [f, t] = before.split("\t"); writeFileSync(join(M, f), t); }
    const rt = C ? g("read-tree", "-m", "-u", C, Mg) : g("read-tree", "-m", "-u", Mg);
    if (rt.code !== 0) { say(`notes: a note changed while syncing (or a file here is in the way of one from the other device), so nothing was overwritten and nothing was sent. Your changes are recorded here; sync again. (${rt.why})`); return done(false, { state: "held" }); }
    endAfter("written"); const up = g("update-ref", "HEAD", Mg); if (up.code !== 0) return fail(`notes: git could not record the received notes (${up.why}); nothing was sent`, up.why);
    out.here = Mg; out.received = ch.filter((x) => isNote(x.path)).length; endAfter("moved");
  }
  out.compared = true;
  if (!n.send) return done(true, { state: "waiting" });
  // 5. push
  const sending = !!Mg && Mg !== R;
  if (sending) {
    if (isOff(m, M)) { say(STOPPED.replace("nothing was done", "nothing was sent")); return done(false); } // taken back while this ran
    const pu = await runGitNet(m, M, ["push", "-q", n.url, `${Mg}:refs/heads/${branch}`], { token: n.a!.token });
    if (pu.code !== 0) { // another device was faster: no trouble, the next round takes its notes in first
      const race = /non-fast-forward|fetch first|cannot lock ref/i.test(pu.err + pu.why);
      say(`notes: the notes could not be sent (${pu.why}); they are recorded here — sync again`); return done(false, { state: "waiting", trouble: race ? null : { kind: /remote rejected/i.test(pu.err) ? "right" : troubleKind(undefined, pu.err + pu.why), text: pu.why } });
    }
    endAfter("sent"); g("update-ref", `refs/remotes/origin/${branch}`, Mg);
    out.sent = changed(R, Mg).filter((x) => isNote(x.path)).length;
  }
  out.unsent = false;
  say(`notes: in sync with ${n.full} — ${sending ? "sent" : "nothing to send"}${Mg !== C ? ", received the other device's notes" : ""} (${pl.send.length} file(s) kept in sync, ${pl.left.length} left out)`);
  return done(true, { state: "synced", other: Mg });
}

export { NOTES_REPO };
export type { Choice, Chosen, Keep, Versions };
