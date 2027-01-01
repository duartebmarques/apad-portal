// D132: a private copy of each project on the user's own GitHub, kept by APAD itself. One switch for all projects
// (`project_backup`), part of the one yes (D138); without that yes nothing is asked of GitHub. While it is on, a project whose history is
// nowhere but on this computer gets a private repository and its history; one whose remote is a copy made here (marked in its
// own git settings: `apad.backup = <repository id> <owner>/<name>`) gets its current branch's new commits. When the
// history was rewritten here (an amended commit), its old version is first kept there as `<branch>-before-<time>`, and only
// then the branch is moved, by force and only from that very commit: nothing is ever lost. A
// project with a server of its own is never touched; APAD commits nothing and sends nothing that is not committed.
// Before anything goes, what is new is searched for keys and tokens (the leak guard's rules R1-R9, and KEY_FILES and
// holdsKey in redact.ts): a find waits until the user says it is only an example (`apad.backup-reviewed = <commit>`), and a secret
// of this APAD itself never goes. `apad.backup-off` = the user stopped this project. Every git call goes through the guard
// (gitsafe.ts); the GitHub token only in the Authorization header of the API and of the calls to the server (gitEnv).
// One project at a time; a failure is said on the project's own line and tried again in the next round.
import { GIT_FIX, HISTORY_FIX, type HistoryFacts } from "./say";
import type { Problem } from "./problem";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { checkEnv, reachOf, source } from "./gitcheck";
import { api, getRepo, LOGIN, NOTES_REPO, reason, signIn, whoami } from "./github";
import { inFolder, literalPaths, netRisk, refusal, repoGuard } from "./gitsafe";
import { remoteUrl } from "./notes";
import { findGitDir } from "./place";
import { key } from "./paths";
import { holdsKey, KEY_FILES, maskUrls, redact } from "./redact";
import { killTreeAsync, run } from "./os";
import { limit } from "./testswitch";
import type { Auth } from "./release";
import type { May } from "./safety";
import { remoteRepo, Scanner } from "../tools/leak-check";
import { flow, owns, type Flow } from "./recorder";

export const BACKUP_DESC = "Private copy of a project, made by APAD. Keep this repository private.";
const NO_SIGN_IN = "APAD needs your GitHub sign-in for this.";
const NOT_ACCEPTED = "GitHub did not accept the sign-in found on this computer.";
const SEARCH_MAX = 20 * 1024 * 1024, GITHUB_MAX = 100 * 1024 * 1024; // a larger file is not searched; GitHub refuses one over 100 MB
const LONG = limit(30 * 60_000); // a big history on a slow line; only ends a hang
const HOUR = 3600_000, LATER = [1, 4, 24].map((h) => h * HOUR); // a push that GitHub refused is tried again after these, then daily
const lines = (o: string) => o.split(/\r?\n/).filter(Boolean);
const list = (x: string[]) => x.slice(0, 5).join(", ") + (x.length > 5 ? ` and ${x.length - 5} more` : "");
/** git's environment here: what is searched and what is sent are the very objects, never a local replacement (`git replace`). */
const gitVars = (token?: string) => ({ ...checkEnv(token), GIT_NO_REPLACE_OBJECTS: "1" });

/** What a project's settings say of its copy. `at`: when it was last found up to date; for one that is switched off or
 *  stopped, the last copy. `head`: the commit a find was made at. `needs`: nothing goes on without the user. `signin`: a
 *  GitHub sign-in is what is missing. */
export interface CopyView { path: string; state: "ok" | "working" | "waits" | "found" | "stopped" | "off"; why?: string; needs?: boolean; /** a problem a press solves: its kind (server/fixes.ts) */ fix?: string; /** what the page says of it */ problem?: Problem; signin?: boolean; at?: number; url?: string; head?: string; /** files too large to be searched for keys */ unsearched?: number; branch?: string }
type View = Omit<CopyView, "path">;
export interface BackupDeps {
  apadDir: string; token: () => string; /** this APAD's own secrets, searched by value */ secrets: () => string[]; /** the GitHub CLI (tests: a stand-in, null = none) */ gh?: string[] | null; /** why the sign-in there is is not used ("" = there is none) */ unused?: () => string;
  /** the switch: null = never answered */ on: () => boolean | null; /** the guard (server/safety.ts): to which account may be sent now */ may: () => Promise<May>; projects: () => string[]; ending: () => boolean; /** at least this long between two pushes of one project after turns */ gap?: number; now?: () => number;
  /** a line changed (view null = none); a project's server is new or got commits */
  say: (path: string, view: CopyView | null) => void; changed: (path: string) => void;
  /** the first round after the yes is over: how many projects have a copy, which ones need the user */ done: (copied: number, held: string[]) => void; /** start a look at this project now */ kick: (path: string) => void;
}

/** Whose the private copies of these projects are, as each project's own git settings note it (`apad.backup`). */
export function copyOwners(dirs: string[]): string[] {
  const out = new Map<string, string>();
  for (const d of dirs) { const o = new RegExp(`^\\s*backup = \\d+ (${LOGIN})/`, "m").exec(noted(d))?.[1]; if (o) out.set(o.toLowerCase(), o); }
  return [...out.values()];
}
/** What APAD noted in a project's git settings, read without a program. */
function noted(dir: string): string { const g = findGitDir(dir); let t = ""; try { t = g ? readFileSync(join(g, "config"), "utf8") : ""; } catch {} return t.split(/^\[apad\]/m)[1]?.split(/^\[/m)[0] ?? ""; }
/** Did the user stop this project's copy? */
export const copyStopped = (dir: string) => /^\s*backup-off = \S/m.test(noted(dir));

/** A folder's name as GitHub takes one for a repository: letters without accents, digits, `.`, `_` and `-`. */
export const repoName = (folder: string) => folder.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").replace(/\.git$/i, "").slice(0, 80) || "project";

type Git = (cmd: string[], o?: { input?: string; ms?: number; started?: (p: Bun.Subprocess) => void }) => ReturnType<typeof run>;
interface Ready { dir: string; branch: string; head: string; remotes: string[]; /** `<id> <owner>/<name>` */ mark: string; off: boolean; reviewed: string; /** the last copy, ms; 0 = none */ at: number; git: Git; /** the copy is further than this folder, by this computer's own work: nothing to send, and nothing to note */ ahead?: boolean; /** git with the GitHub token, for the server alone */ net: (a: Auth) => Git; argv: (cmd: string[]) => string[] }
type Me = { a: Auth; login: string };
interface Search { unsearched: number; found: string; own: string }
/** Why a copy waits. `head`: it is a find at that commit; `refused`: GitHub took the whole push and said no. */
/** What the page's block says where a press solves it. */
const problemOf = (o: { way?: HistoryFacts; fix?: string }, why: string): Problem | undefined => {
  const said = { title: "The private copy is not being sent", left: "the private copy is still not sent" };
  if (o.way) return { ...said, text: { key: "Something in this project's history looks like a password or key, and APAD sends none.", own: "A key that APAD itself uses is in this project's history. It has to come out of there, and a new one has to take its place.", huge: "This project's history holds a file too large for GitHub (over 100 MB)." }[o.way.kind], detail: `Found: ${o.way.names}.` };
  return o.fix ? { ...said, text: "The copy on GitHub holds work that this folder does not have. The two have to be put together.", detail: why } : undefined;
};
class Wait extends Error { constructor(why: string, readonly o: { head?: string; refused?: boolean; needs?: boolean; signin?: boolean; way?: HistoryFacts; fix?: string } = {}) { super(why); } }
const USER = { needs: true }, BOTH = { fix: GIT_FIX }, SIGN = { needs: true, signin: true };

export class Backups {
  private views = new Map<string, CopyView>(); private todo = new Set<string>(); private working = false;
  private me: Promise<Me | string> | null = null; // asked once for a round
  private searched = new Map<string, { of: string; got: Search }>(); // a copy that waits is not searched again for the same commits
  private seen = new Map<string, number>(); // when GitHub last said that the copy is there, private and the same one
  private held = new Map<string, { head: string; token: string; tries: number; next: number }>(); // pushes GitHub refused
  private ways = new Map<string, HistoryFacts & { head: string }>(); // what in the history keeps a copy back, and at which commit it was found; kept while a round looks again
  private sent = new Map<string, number>(); private pushing = new Map<string, Bun.Subprocess>();
  constructor(private d: BackupDeps) {}
  private now = () => (this.d.now ?? Date.now)();
  /** How long a turn's end still waits after this project's last push. */
  rest(path: string): number { return Math.max(0, (this.sent.get(key(path)) ?? -Infinity) + (this.d.gap ?? 5 * 60_000) - this.now()); }
  /** Ends the push under way, of one project or any. */
  halt(path?: string) { for (const [k, p] of this.pushing) if (!path || k === key(path)) void killTreeAsync(p.pid); }

  view(path: string): CopyView | null { return this.d.on() ? this.views.get(key(path)) ?? null : null; }
  all(): CopyView[] { return this.d.on() ? [...this.views.values()] : []; }
  private first = false;
  /** The yes was given: a round at once, whose end is told. */
  begin() { this.first = true; return this.round(); }
  /** The line for a dialog that opens: what is so now. A commit made since the last look starts the sending. */
  async look(dir: string): Promise<CopyView | null> {
    const r = await this.ready(dir), url = r && await this.ours(r); if (!r || url === null) return null; const rest = { path: dir, at: r.at || undefined, url: url || undefined, branch: r.branch };
    if (!this.d.on()) return (r.at && url) || (url === "" && this.d.on() === false) ? { ...rest, state: "off" } : null; // a No: the line says that it is only here
    if (r.off) return { ...rest, state: "stopped" };
    const v = this.view(dir); if (v && (v.state !== "ok" || await this.same(r))) return v;
    if (v) this.set(dir, { state: "working", url: v.url }); this.d.kick(dir); return this.view(dir);
  }
  /** What in the history keeps this project's copy back, as the history is now; null = nothing does. */
  async inTheWay(dir: string): Promise<HistoryFacts | null> {
    const at = () => { const v = this.view(dir); return v?.fix === HISTORY_FIX || v?.state === "working" ? this.ways.get(key(dir)) : undefined; }, now = await this.head(dir); if (at() && at()!.head !== now) await this.round([dir]);
    const w = at(); if (!w) return null; if (w.head !== now) throw Object.assign(new Error("APAD is looking at this project's history right now. Try again in a moment."), { status: 409 });
    return { kind: w.kind, names: w.names };
  }
  /** The commit a project is at; "" = none. */
  async head(dir: string): Promise<string> { return (await this.ready(dir))?.head ?? ""; }
  /** The address of the copy made here; "" = the project has no server at all; null = one of its own. */
  private async ours(r: Ready): Promise<string | null> {
    if (!r.remotes.length) return ""; const at = (await r.git(["config", "--local", "--get", "remote.origin.url"])).out.trim(), repo = r.mark.split(" ")[1] ?? "", [o, n] = repo.split("/");
    return !repo || r.remotes.length > 1 || !at || (at !== remoteUrl(o, n) && remoteRepo(at) !== repo.toLowerCase()) ? null : `https://github.com/${repo}`;
  }
  private same = async (r: Ready) => { const tip = r.remotes.length ? (await r.git(["rev-parse", "-q", "--verify", `refs/remotes/origin/${r.branch}`])).out.trim() : ""; return !!tip && (tip === r.head || (await this.sentHere(r, tip) && !await this.hadHere(r, tip))); };
  /** D96 (g): does the copy hold all that is here, and beyond it only what another folder of this project sent from this computer? */
  private sentHere = async (r: Ready, tip: string) => (await r.git(["merge-base", "--is-ancestor", r.head, tip])).code === 0 && await source((...a) => r.git(a), (await r.git(["rev-parse", "--absolute-git-dir"])).out.trim(), tip) === "here";
  /** A look at every project (or these), one after the other; the switch off: nothing. */
  private backupFlow?: Flow;
  async round(paths?: string[]): Promise<void> {
    const on = this.d.on();
    if (!on) { this.halt(); this.first = false; for (const v of this.views.values()) this.d.say(v.path, null); this.views.clear(); this.todo.clear(); this.held.clear(); return; }
    for (const p of paths ?? this.d.projects()) this.todo.add(p);
    this.me = null; if (this.working) return; this.working = true; // asked for while one is at work, perhaps as another sign-in counts now: the rest of it asks again whose that is
    this.backupFlow = flow("backup");
    try { for (const p of this.todo) { this.todo.delete(p); if (this.d.ending() || !this.d.on()) break; this.backupFlow.step("look"); await this.one(p); } } finally { this.working = false; this.backupFlow.end(); }
    if (this.first && !this.d.ending() && this.d.on()) { this.first = false; const v = this.all(); this.d.done(v.filter((x) => x.state === "ok").length, v.filter((x) => x.needs).map((x) => x.path)); }
  }

  /** The user's word for one project: stop, start again, or send although something looks like a key. It is noted in the
   *  project, and the work goes on by itself: nobody waits for it. */
  async tell(dir: string, what: "stop" | "start" | "send", head = ""): Promise<string | null> {
    const r = await this.ready(dir); if (!r) return "This project has no history that APAD could keep a copy of.";
    const x = what === "send" ? await r.git(["config", "apad.backup-reviewed", head]) : what === "stop" ? await r.git(["config", "apad.backup-off", "1"]) : r.off ? await r.git(["config", "--unset-all", "apad.backup-off"]) : { code: 0 };
    if (x.code !== 0) return "APAD could not note that in the project. Try again.";
    this.held.delete(key(dir));
    if (what === "stop") { this.halt(dir); this.set(dir, await this.still(r)); } else { this.set(dir, { state: "working" }); void this.round([dir]); }
    return null;
  }
  private still = async (r: Ready): Promise<View> => ({ state: "stopped", at: r.at || undefined, url: (await this.ours(r)) || undefined });
  private set(dir: string, v: View | null) {
    const k = key(dir), was = this.views.get(k), now = v && { ...v, path: dir }; if (!was && !now) return;
    if (now) this.views.set(k, now); else this.views.delete(k);
    if (now?.state === "waits" && was?.why !== now.why) console.error(`apad: the private copy of a project waits: ${now.why}`);
    this.d.say(dir, now);
  }

  /** The project's history as it is now; null = nothing to copy (no history of its own, no commit) or a folder git must not run in. */
  private async ready(dir: string): Promise<Ready | null> {
    if (!existsSync(join(dir, ".git"))) return null;
    const mine = <T extends object>(e: T): T => (this.backupFlow ? owns(this.backupFlow, e) : e), env = mine(gitVars()), args = await repoGuard(dir, env, "git", undefined, "outside"); if (refusal(args)) return null;
    const argv = (cmd: string[]) => { const [git, ...rest] = inFolder("git", args, dir, cmd); return [git, ...(cmd[0] === "push" ? ["-c", "push.followTags=false"] : []), ...rest]; };
    const git = (e: Record<string, string>): Git => (cmd, o = {}) => run(argv(cmd), { cwd: dir, env: mine({ ...e, ...literalPaths(cmd) }), timeout: o.ms ?? limit(15_000), input: o.input, started: o.started, quiet: !!o.started });
    const g = git(env), one = async (...cmd: string[]) => (await g(cmd)).out.trim(), head = await one("rev-parse", "-q", "--verify", "HEAD"); if (!/^[0-9a-f]{40,64}$/.test(head)) return null;
    const rm = await g(["remote"]); if (rm.code !== 0) return null;
    const own = (k: string) => one("config", "--local", "--get", k);
    const branch = await one("symbolic-ref", "--short", "-q", "HEAD");
    return { dir, head, branch, at: Number(await own("apad.backup-at")) || 0, remotes: lines(rm.out), mark: await own("apad.backup"), off: !!(await own("apad.backup-off")), reviewed: await own("apad.backup-reviewed"), git: g, net: (a) => git(gitVars(a.token)), argv };
  }
  /** Did the user stop this project, or everything, since its turn began? */
  /** Right before something is asked of or sent to GitHub: not stopped, and the account of the yes is still the one signed in. */
  private async go(r: Ready, login: string) {
    if (await this.stopped(r)) throw new Wait("Stopped.");
    const m = await this.d.may(); if (m.login === undefined) throw new Wait(`${m.why}.`); if (m.login.toLowerCase() !== login.toLowerCase()) throw new Wait("The sign-in to GitHub has changed, so APAD looks again.");
  }
  private stopped = async (r: Ready) => !this.d.on() || !!(await r.git(["config", "--local", "--get", "apad.backup-off"])).out.trim();

  /** One project's turn. */
  private async one(dir: string): Promise<void> {
    const k = key(dir), was = this.views.get(k); let r: Ready | null = null, end: View, way: HistoryFacts | undefined;
    try {
      r = await this.ready(dir); if (!r) return this.set(dir, null);
      const url = await this.ours(r), [id, repo = ""] = r.mark.split(" "); if (url === null) return this.set(dir, null); // only a remote that is the copy made here
      if (r.off) return this.set(dir, await this.still(r));
      if (!r.branch) throw new Wait("This folder shows one fixed version of the project, not its newest work.");
      const ok = (at: string, unsearched?: number) => ({ state: "ok" as const, at: this.now(), url: at, branch: r!.branch, unsearched: unsearched || was?.unsearched });
      const same = await this.same(r);
      if (same && this.now() - (this.seen.get(k) ?? -Infinity) < 24 * HOUR) return this.set(dir, ok(url)); // once a day GitHub is asked although nothing is new
      const h = this.held.get(k); if (was && h && h.head === r.head && h.token === (signIn(this.d.token(), this.d.gh)?.token ?? "") && this.now() < h.next) return;
      const risk = await netRisk(dir, gitVars()); if (risk) throw new Wait(`APAD leaves this project alone, for safety: ${risk}.`);
      this.backupFlow?.step("account"); const me = await (this.me ??= this.account()); if (typeof me === "string") throw new Wait(me, { signin: me === NO_SIGN_IN || me === NOT_ACCEPTED || me === this.d.unused?.(), needs: me === NOT_ACCEPTED }); // one that ran out: nobody is told unless the project shows it
      if (!same && !h && (was?.state !== "found" || was.head !== r.head)) this.set(dir, { state: "working", ...(r.remotes.length ? { url } : {}) });
      const s = r.remotes.length ? await this.update(r, me, Number(id), repo) : await this.make(r, me);
      end = ok(s.url, s.unsearched); this.seen.set(k, this.now()); this.searched.delete(k); this.held.delete(k); if (!same) this.d.changed(dir);
    } catch (e) {
      if (!(e instanceof Wait)) console.error("apad: the private copy of a project:", (e as Error).message);
      this.seen.delete(k);
      if (r && e instanceof Wait && e.o.refused) { const h = this.held.get(k), token = signIn(this.d.token(), this.d.gh)?.token ?? "", tries = h && h.head === r.head && h.token === token ? h.tries + 1 : 1; this.held.set(k, { head: r.head, token, tries, next: this.now() + LATER[Math.min(tries, LATER.length) - 1] }); }
      way = e instanceof Wait ? e.o.way : undefined;
      end = e instanceof Wait ? { state: e.o.head ? "found" : "waits", why: e.message, head: e.o.head, needs: e.o.needs || (e.o.refused && this.held.get(k)!.tries > 1) || undefined, signin: e.o.signin, fix: e.o.way ? HISTORY_FIX : e.o.fix, problem: problemOf(e.o, e.message) } : { state: "waits", why: "Something went wrong (APAD menu → Show log has the reason)." };
    }
    if (way && r) this.ways.set(k, { ...way, head: r.head }); else this.ways.delete(k);
    this.set(dir, !this.d.on() ? null : r && await this.stopped(r) ? await this.still(r) : end); // all switched off is no stop of this project
  }

  private async account(): Promise<Me | string> {
    const a = signIn(this.d.token(), this.d.gh); if (!a) return this.d.unused?.() || NO_SIGN_IN;
    const me = await whoami(a); if (!me.ok) return me.status === 401 ? NOT_ACCEPTED : me.why;
    const m = await this.d.may(); return m.login === undefined ? `${m.why}.` : m.login.toLowerCase() === me.login.toLowerCase() ? { a, login: me.login } : "The sign-in to GitHub has changed, so APAD looks again.";
  }

  /** The branches GitHub has: name → commit. */
  private async tips(r: Ready, a: Auth, url: string): Promise<Map<string, string>> {
    const l = await r.net(a)(["ls-remote", "--heads", "--", url]); if (l.code !== 0) { const w = pushWhy(l.err, l.killed); throw new Wait(w.why, { needs: w.needs, signin: w.signin }); }
    return new Map(lines(l.out).map((x) => { const [id, ref] = x.split("\t"); return [ref.replace("refs/heads/", ""), id]; }));
  }
  private has = async (r: Ready, id: string) => (await r.git(["merge-base", "--is-ancestor", id, r.head])).code === 0;

  /** The first free name, or the repository an earlier round made for this very project: private, APAD's description, and
   *  either empty or holding only commits this project has. `after`: names GitHub refused. */
  private async place(r: Ready, { a, login }: Me, after: Set<string>): Promise<{ name: string; id: number }> {
    const base = repoName(basename(r.dir));
    for (let i = 1; i <= 30; i++) {
      const name = i === 1 ? base : `${base}-${i}`; if (after.has(name) || name.toLowerCase() === NOTES_REPO) continue;
      const g = await getRepo(a, login, name);
      if (!g.ok) { if (g.status === 301) continue; throw new Wait(g.why); } // 301: a renamed repository still answers to this name
      if (!g.repo) return { name, id: 0 };
      if (g.repo.description !== BACKUP_DESC) continue;
      const t = [...(await this.tips(r, a, remoteUrl(login, name))).values()];
      if (!g.repo.private) { if (t.length) continue; throw new Wait(notPrivate(`${login}/${name}`), USER); } // never one new repository a round
      if ((await Promise.all(t.map(async (x) => await this.has(r, x) || await this.hadHere(r, x)))).every(Boolean)) return { name, id: g.repo.id };
    }
    throw new Wait("GitHub already has many repositories of this name in your account. Another name for the project's folder helps.", USER);
  }

  private async make(r: Ready, me: Me): Promise<{ url: string; unsearched: number }> {
    const s = await this.clean(r, []), refused = new Set<string>(); let at = { name: "", id: 0 };
    while (!at.id) {
      at = await this.place(r, me, refused); if (at.id) break;
      await this.go(r, me.login);
      const c = await api("POST", "/user/repos", me.a, { name: at.name, description: BACKUP_DESC, private: true, auto_init: false });
      if (c.ok && c.status === 422 && refused.size < 5) { refused.add(at.name); continue; } // there, but this sign-in cannot see it
      if (!c.ok || c.status !== 201) throw c.ok && c.status === 403 ? new Wait("This GitHub sign-in has no right to create repositories.", SIGN) : new Wait(reason(c, "making the repository"));
      if (c.json?.private !== true) throw new Wait(notPrivate(`${me.login}/${at.name}`), USER);
      at.id = Number(c.json.id) || 0; if (!at.id) throw new Wait("GitHub did not answer as expected.");
    }
    await this.go(r, me.login); // the answer may have been long in coming
    const repo = `${me.login}/${at.name}`, url = remoteUrl(me.login, at.name), unsearched = await this.bring(r, me, url);
    // the remote last: until then the project counts as one without a copy, and the next round finishes the work
    await this.note(r, [["config", "apad.backup", `${at.id} ${repo}`], ["remote", "add", "origin", url]]);
    return { url: `https://github.com/${repo}`, unsearched: s.unsearched || unsearched };
  }

  /** The new commits of the branch the project is on; only onto what the copy has. */
  private async update(r: Ready, me: Me, id: number, repo: string): Promise<{ url: string; unsearched: number }> {
    const [owner, name] = repo.split("/"); if (owner.toLowerCase() !== me.login.toLowerCase()) throw new Wait(`This project's private copy is in the GitHub account ${owner}, and APAD works with ${me.login} now, so nothing is sent. To keep it current again, sign in to GitHub as ${owner}.`, USER);
    await this.go(r, me.login); const g = await getRepo(me.a, owner, name); if (!g.ok) throw new Wait(g.status === 301 ? `${repo} has another name on GitHub now.` : g.why);
    if (!g.repo || g.repo.id !== id) throw new Wait(`GitHub no longer has ${repo}, or this sign-in cannot open it.`, USER);
    if (!g.repo.private) throw new Wait(notPrivate(repo), USER);
    const unsearched = await this.bring(r, me, remoteUrl(owner, name)); if (!r.ahead) await this.note(r, []); return { url: `https://github.com/${repo}`, unsearched };
  }

  /** The branch on GitHub becomes what it is here. Rewritten here: the old version is kept there under a name of its own and
   *  seen to be there, before the branch moves, and it moves only from that very commit. */
  private async bring(r: Ready, me: Me, url: string): Promise<number> {
    const tips = await this.tips(r, me.a, url), old = tips.get(r.branch); if (old === r.head) return 0;
    const rewritten = !!old && !await this.has(r, old); if (rewritten && !await this.hadHere(r, old!)) { if (await this.sentHere(r, old!)) { r.ahead = true; return 0; } throw new Wait(THEIRS, { ...USER, ...BOTH }); }
    const known: string[] = []; for (const t of new Set(tips.values())) if (await this.here(r, t)) known.push(t);
    const { unsearched } = await this.clean(r, known), before = `${r.branch}-before-`;
    if (rewritten && ![...tips].some(([n, id]) => id === old && n.startsWith(before))) {
      let n = before + new Date(this.now()).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-"); while (tips.has(n)) n += "a"; await this.push(r, me, url, old!, n);
      if ((await this.tips(r, me.a, url)).get(n) !== old) throw new Wait("GitHub did not keep the older version of this project, so APAD left the copy as it is.");
    }
    await this.push(r, me, url, r.head, r.branch, rewritten ? old : ""); // the very commit that was searched
    r.at = this.now(); return unsearched;
  }

  /** Was this commit once this folder's own: sent from here, or in the record of where its branches stood? A commit that was
   *  only fetched is not. */
  private async hadHere(r: Ready, id: string): Promise<boolean> {
    if (!await this.here(r, id)) return false;
    if ((await r.git(["config", "--local", "--get", `branch.${r.branch}.apad-sent`])).out.trim() === id) return true;
    for (const ref of ["HEAD", `refs/heads/${r.branch}`]) if (lines((await r.git(["rev-list", "--walk-reflogs", ref])).out).includes(id)) return true;
    return false;
  }
  private here = async (r: Ready, id: string) => (await r.git(["cat-file", "-e", `${id}^{commit}`])).code === 0;

  /** `from`: the branch is moved by force, and only while it still is this commit. */
  private async push(r: Ready, { a, login }: Me, url: string, id: string, branch: string, from = "") {
    await this.go(r, login); this.backupFlow?.step("push");
    const k = key(r.dir); this.sent.set(k, this.now());
    const x = await r.net(a)(["push", "-q", ...(from ? [`--force-with-lease=${branch}:${from}`] : []), url, `${id}:refs/heads/${branch}`], { ms: LONG, started: (p) => { this.pushing.set(k, p); } }); this.pushing.delete(k); if (x.code === 0) return;
    if (await this.stopped(r)) throw new Wait("Stopped.");
    console.error(`apad: the private copy of a project was not sent: ${maskUrls(redact(x.err.trim().slice(-600), [a.token]))}`);
    if (/stale info|fetch first|non-fast-forward/i.test(x.err)) throw new Wait(THEIRS, BOTH); // it moved just now: the next round looks again
    const w = pushWhy(x.err, x.killed); throw new Wait(w.why, { needs: w.needs, signin: w.signin, refused: !w.offline });
  }
  /** What the project itself knows of its copy: the server's branch, the branch's upstream where it has none, and `more`. */
  private async note(r: Ready, more: string[][]) {
    const b = `branch.${r.branch}`, up = (await r.git(["config", "--local", "--get", `${b}.remote`])).out.trim();
    for (const cmd of [["update-ref", "-m", "update by push", `refs/remotes/origin/${r.branch}`, r.head], ["config", `${b}.apad-sent`, r.head], ["config", "apad.backup-at", String(r.at || this.now())], ...(up ? [] : [["config", `${b}.remote`, "origin"], ["config", `${b}.merge`, `refs/heads/${r.branch}`]]), ...more]) {
      const x = await r.git(cmd); if (x.code === 0) continue;
      console.error(`apad: the private copy of a project was sent, but not noted in it: git ${cmd[0]}: ${maskUrls(redact(x.err.trim().slice(-300)))}`); throw new Wait("The copy is on GitHub, but APAD could not note that in the project yet.");
    }
  }

  /** The search, and what a find means. */
  private async clean(r: Ready, known: string[]): Promise<Search> {
    this.backupFlow?.step("search"); if (await usesLfs(r)) throw new Wait("This project keeps large files with Git LFS, and APAD cannot copy those, so it sends nothing.", USER);
    const of = [r.head, ...known, ...this.d.secrets()].join("\n"), k = key(r.dir), had = this.searched.get(k), s = had?.of === of ? had.got : await this.search(r, known);
    this.searched.set(k, { of, got: s });
    if (s.own) throw new Wait(`The history holds a key that APAD itself uses (APAD menu → Sign-in & secrets), in ${s.own}. Replace that key with a new one.`, { ...USER, way: { kind: "own", names: s.own } });
    if (s.found && r.reviewed !== r.head) throw new Wait(`The history holds what looks like a key or a password file: ${s.found}.`, { ...USER, head: r.head, way: { kind: "key", names: s.found } });
    return s;
  }

  /** Every version of every file and every commit's text that the push would send, searched for keys and tokens. `found`,
   *  `own`: where something was (own: a secret of this APAD), files and commits, never what it is. `known`: commits GitHub has; what they hold is not searched again. */
  private async search(r: Ready, known: string[]): Promise<Search> {
    const bad = new Wait("APAD could not read this project's whole history, so it sent nothing.");
    const all = await r.git(["rev-list", "--objects", r.head, ...(known.length ? ["--not", ...known] : [])], { ms: LONG }); if (all.code !== 0) throw bad;
    const at = new Map<string, string>(); for (const l of all.out.split("\n")) { const i = l.indexOf(" "); if (l) at.set(i < 0 ? l : l.slice(0, i), i < 0 ? "" : l.slice(i + 1)); }
    if (!at.size) return { unsearched: 0, found: "", own: "" }; // GitHub has it all, on another branch
    const sizes = await r.git(["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], { ms: LONG, input: [...at.keys()].join("\n") + "\n" }); if (sizes.code !== 0) throw bad;
    const want: string[] = [], huge: string[] = [], hits = new Set<string>(), own = new Set<string>(); let unsearched = 0, seen = 0;
    for (const l of lines(sizes.out)) {
      const [id, type, n] = l.split(" "); seen++; if (type === "tree") continue; if (type !== "blob" && type !== "commit") throw bad;
      if (type === "blob" && KEY_FILES.test(at.get(id)!)) hits.add(id);
      if (Number(n) > GITHUB_MAX) huge.push(at.get(id)!); else if (Number(n) > SEARCH_MAX) unsearched++; else want.push(id);
    }
    if (seen !== at.size) throw bad;
    if (huge.length) throw new Wait(`GitHub takes no file over 100 MB, and this project's history holds ${list([...new Set(huge)])}.`, { ...USER, way: { kind: "huge", names: list([...new Set(huge)]) } });
    const sc = new Scanner(this.d.apadDir, this.d.secrets().filter((x) => x?.length >= 8), []); sc.pub = false;
    let t = performance.now(), read = 0;
    const ok = await contents(r.argv(["cat-file", "--batch"]), r.dir, want, async (id, bytes) => {
      read++; let n = 0; const path = at.get(id) || "(commit message)", text = bytes.toString("utf8");
      if (holdsKey(text, path)) hits.add(id);
      for (const l of text.split(/\r?\n/)) { sc.line(l, ++n, path); if (performance.now() - t > 30) { await Bun.sleep(0); t = performance.now(); } } // the open sessions go on meanwhile
      if (sc.findings.length) { hits.add(id); if (sc.findings.some((f) => f.rule === "R7")) own.add(id); sc.findings.length = 0; }
    });
    if (!ok || read !== want.length) throw bad;
    return { unsearched, found: await where(r, at, hits), own: await where(r, at, own) };
  }
}

/** Does the commit keep files with Git LFS? Its `.gitattributes` files say so. */
async function usesLfs(r: Ready): Promise<boolean> {
  const t = await r.git(["ls-tree", "-r", "-z", "--full-tree", r.head], { ms: LONG }), ids = [...new Set(t.out.split("\0").filter((x) => /(\t|\/)\.gitattributes$/.test(x)).map((x) => x.split(/\s/)[2]))]; let lfs = false;
  if (t.code !== 0 || !await contents(r.argv(["cat-file", "--batch"]), r.dir, ids, async (_, b) => { lfs ||= /^[^#\n]*\sfilter=lfs\b/m.test(b.toString("utf8")); })) throw new Wait("APAD could not read this project's files just now.");
  return lfs;
}

/** Where these objects are: at most five files or commits by name, the rest counted; "" = none. */
async function where(r: Ready, at: Map<string, string>, ids: Set<string>): Promise<string> {
  const texts = [...ids].filter((id) => !at.get(id)).map((id) => `the text of commit ${id.slice(0, 7)}`), files = [...new Set([...ids].map((id) => at.get(id)!).filter(Boolean))], out: string[] = [];
  for (const p of files) { const c = out.length < 5 ? await firstWith(r, p, ids) : null; out.push(c ? `${p} (commit ${c.slice(0, 7)})` : p); }
  return list([...out, ...texts]);
}

/** The oldest commit in which the file at `path` is one of `ids`. */
async function firstWith(r: Ready, path: string, ids: Set<string>): Promise<string | null> {
  const cs = lines((await r.git(["rev-list", "--reverse", r.head, "--", path])).out); if (!cs.length) return null;
  const o = (await r.git(["cat-file", "--batch-check=%(objectname)"], { input: cs.map((c) => `${c}:${path}\n`).join("") })).out.split(/\r?\n/);
  return cs.find((_, i) => ids.has(o[i])) ?? null;
}

/** What each object holds, one at a time (`cat-file --batch`: `<id> <type> <size>`, the bytes, a line end). false = not all of it came. */
async function contents(argv: string[], cwd: string, ids: string[], each: (id: string, bytes: Buffer) => Promise<void>): Promise<boolean> {
  if (!ids.length) return true;
  const p = Bun.spawn(argv, { cwd, stdin: Buffer.from(ids.join("\n") + "\n"), stdout: "pipe", stderr: "ignore", env: gitVars(), windowsHide: true } as any), rd = (p.stdout as any as ReadableStream<Uint8Array>).getReader();
  const hang = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} }, LONG);
  let have: Uint8Array[] = [], size = 0;
  const more = async () => { const x = await rd.read(); if (x.value) { have.push(x.value); size += x.value.length; } return !x.done; };
  const all = () => { if (have.length !== 1) have = [Buffer.concat(have)]; const b = have[0]; return Buffer.from(b.buffer as ArrayBuffer, b.byteOffset, b.byteLength); };
  try {
    for (const _ of ids) {
      let nl = -1; while ((nl = all().indexOf(10)) < 0) if (!await more()) return false;
      const m = all().toString("latin1", 0, nl).match(/^([0-9a-f]+) \w+ (\d+)$/); if (!m) return false;
      const end = nl + 1 + Number(m[2]); while (size < end + 1) if (!await more()) return false;
      const b = all(), body = b.subarray(nl + 1, end); have = [b.subarray(end + 1)]; size = have[0].length;
      await each(m[1], body);
    }
    return true;
  } catch { return false; } finally { clearTimeout(hang); try { p.kill(); } catch {} }
}

const notPrivate = (repo: string) => `${repo} is not private on GitHub, so APAD sends nothing there. Make it private on GitHub; APAD then goes on by itself.`;
const THEIRS = "The copy on GitHub holds work that this folder never had, so APAD sends nothing until the two are put together.";
/** Why GitHub did not take or answer it, in one plain sentence (git's own words go to the log). */
export function pushWhy(err: string, killed: boolean): { why: string; needs?: boolean; signin?: boolean; offline?: boolean } {
  if (/GH007|private email address/i.test(err)) return { needs: true, why: `GitHub refused it because your commits carry an e-mail address that you keep private there. Allow it on GitHub: Settings → Emails → "Block command line pushes that expose my email".` };
  if (/without .?workflows?.? (scope|permission)/i.test(err)) return { ...SIGN, why: `The project holds GitHub Actions files, and this GitHub sign-in has no right to send them ("workflow").` };
  const k = reachOf(err, killed).kind;
  if (killed || k === "offline") return { offline: !killed, why: "GitHub could not be reached (no internet connection?)." };
  if (k === "auth" || k === "notfound") return { ...SIGN, why: "This GitHub sign-in has no right to write to the repository." };
  return { why: "GitHub did not take it (APAD menu → Show log has the reason)." };
}
