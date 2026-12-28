// D96: is a project up to date with its git server? Checked when a session starts in it (never delaying the start), when
// its launch dialog opens, and every few minutes while a session works in it. Reads only: a fetch of the branch's own
// remote (or just `ls-remote` when nothing seems to have moved), never a prompt, never a window (D84), git in English.
// The one change it can make is the owner's own "Get the newer version": a fast-forward of a clean folder, nothing else.
// OS-neutral (git is the same program on both systems; the per-OS parts are `windowsHide` and NO_HOOKS in SAFE_GIT).
import { limit } from "./testswitch";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { gitEnv } from "./integrate";
import { inFolder, netRisk, refusal, repoGuard, type For } from "./gitsafe";
import { maskUrls, redact } from "./redact";
import { run as runProgram } from "./os";
import { flow, owns, type Flow } from "./recorder";
import { key } from "./paths";
import { GIT_FIX } from "./say";
import { halfDone, opProblem, type Problem } from "./problem";

export type GitWord = "gone" | "up-to-date" | "behind" | "ahead" | "diverged" | "no-upstream" | "detached" | "no-remote" | "not-git" | "no-git" | "busy" | "unknown";
export interface GitState {
  path: string; at: number; state: GitWord;
  branch: string | null; upstream: string | null; ahead: number; behind: number; dirty: number;
  /** the newest commit on the server's side when behind */
  latest: { hash: string; subject: string; author: string; at: number
} | null;
  detail?: string; // state "unknown": what git said (for the log)
  /** the server could not be asked this time (then the counts are as of the last successful fetch) */
  reach: null | { kind: "offline" | "auth" | "notfound" | "blocked" | "unsafe" | "other"; detail: string };
  fetchedAt: number | null;
  /** why git was not started in the sub-folders (a setting of theirs, gitsafe (d)): then `submodules` says nothing */
  unasked?: string;
  submodules: string[]; // sub-folders (submodules) not at the version the project records, or not set up
  canUpdate: boolean; busy: string | null;
  /** the server branch's commit as last fetched, and the folder's git directory (D98) */
  tip: string | null; gitDir: string;
  /** D98: the server's branch moved while a session was open here, and not by a push from this computer */
  movedElsewhere?: { count: number; author: string; subject: string; at: number } | null;
  text: string; short: string;
  /** a problem a press solves: its kind (server/fixes.ts) */ fix?: string; /** what the page says of it, or of newer work that only has to be brought here */ problem?: Problem;
}

const LIMIT_MS = Number(process.env.APAD_GIT_TIMEOUT_MS) || limit(15_000); // tests: a shorter wait for a server that never answers
const run = (argv: string[], cwd: string, env: Record<string, string>, timeout = LIMIT_MS, mark?: Flow) => runProgram(argv, { cwd, env, timeout, flow: mark, quiet: argv.some((a) => a === "fetch" || a === "ls-remote") }); // a silent server is an answer here (reachOf)

/** git's environment for a background check: gitEnv (no prompts, no credential windows, English, no inherited git
 *  config variables, the GitHub token only as a github.com header of this process) + ssh that never asks. */
export function checkEnv(token?: string): Record<string, string> {
  const env = gitEnv(token);
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) env.GIT_SSH_COMMAND = "ssh -o BatchMode=yes -o ConnectTimeout=8";
  env.SSH_ASKPASS_REQUIRE = "never"; env.GIT_ASKPASS = ""; env.SSH_ASKPASS = "";
  return env;
}

export function reachOf(err: string, killed: boolean): { kind: "offline" | "auth" | "notfound" | "blocked" | "other"; detail: string } {
  const e = err.trim(), detail = e.split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 200); // kept for the log, never shown as is (R10-07)
  if (killed) return { kind: "offline", detail: "no answer within the time limit" };
  if (/transport '[^']*' not allowed|protocol '[^']*' is not supported|unsupported protocol/i.test(e)) return { kind: "blocked", detail };
  if (/Authentication failed|could not read (Username|Password)|unable to get password|terminal prompts disabled|Permission denied \(publickey|Host key verification failed|returned error: 40[13]|Invalid username or password|access denied/i.test(e)) return { kind: "auth", detail };
  if (/Repository not found|does not appear to be a git repository|repository '[^']*' not found|returned error: 404|No such file or directory/i.test(e)) return { kind: "notfound", detail };
  if (/Could not resolve host|unable to access|Connection (timed out|refused|reset)|Network is unreachable|Operation timed out|Failed to connect|Could not read from remote repository|no route to host|ssh: connect to host/i.test(e)) return { kind: "offline", detail };
  return { kind: "other", detail: detail || "git did not say why" };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

/** Is it a state that a session can put right (server/gitfacts.ts finds the facts)? A search for a fault ("a bisect") is somebody's work, not left over. */
const wrong = (s: GitState) => s.state === "diverged" || (s.state === "behind" && s.dirty > 0) || (s.state === "busy" && s.busy !== "a bisect");
/** What a project's folder holds that is in no commit, over the whole repository: names from its top. */
export interface Changes { conflicts: string[]; changed: string[]; staged: number; /** files git does not know, a folder of them as one */ fresh: number }

/** The plain sentence and the chip's few characters for a state. */
export function words(s: GitState): { text: string; short: string } {
  const up = s.upstream ?? "its server", rem = up.split("/")[0], dirty = s.dirty ? ` ${plural(s.dirty, "file")} here ${s.dirty === 1 ? "has" : "have"} changes that are not saved in the project's history yet (new files are not counted).` : "";
  // R10-04, R10-07: when the server could not be asked, that comes first, in plain words, and what follows is
  // what was known before (never "checked just now")
  const why = !s.reach ? "" : s.reach.kind === "auth" ? `APAD could not ask ${rem} just now: it needs a sign-in that APAD never asks for in the background (for GitHub: APAD menu → Sign-in & secrets → GitHub token).`
    : s.reach.kind === "notfound" ? `${rem} says there is no such repository there (moved, renamed, or no access).`
    : s.reach.kind === "blocked" ? `APAD does not connect to ${rem}: its address is of a kind APAD does not use, for safety.`
    : s.reach.kind === "unsafe" ? `APAD did not ask ${rem}: this folder's own git settings (${s.reach.detail}) could send the request elsewhere, so APAD leaves its server alone, for safety.`
    : s.reach.kind === "offline" ? `APAD could not reach ${rem} just now (offline?).` : `APAD could not ask ${rem} just now (APAD menu → Show log has git's own words).`;
  const lead = why ? `${why} ${s.fetchedAt ? `As of the last time it answered (${ago(s.fetchedAt)}):` : "As of what this folder last knew of it:"} ` : "";
  const sub = s.submodules.length ? ` The sub-folder${s.submodules.length === 1 ? "" : "s"} ${s.submodules.join(", ")} (a submodule) ${s.submodules.length === 1 ? "is" : "are"} not at the version this project records.` : s.unasked ? ` APAD did not look at the sub-folders (submodules): ${s.unasked}.` : "";
  const latest = s.latest ? ` — the newest: "${s.latest.subject}" by ${s.latest.author}, ${ago(s.latest.at)}` : "";
  const moved = s.movedElsewhere ? ` While this session was open, ${plural(s.movedElsewhere.count, "new saved change")} by ${s.movedElsewhere.author} arrived on its server (${ago(s.movedElsewhere.at)}), not sent from this computer — another device or person is working on this project.` : "";
  switch (s.state) {
    case "not-git": return { text: "This folder has no version history (git).", short: "" };
    case "unknown": return { text: "APAD could not read this folder's git state just now (git did not answer as expected). It asks again at the next check.", short: "git ?" };
    case "no-git": return { text: "Git is not installed on this computer, so APAD cannot compare the project with its server.", short: "" };
    case "no-remote": return { text: `This project's history is only on this computer (no git server is set up for it).${dirty}${sub}`, short: "" };
    case "detached": return { text: `This folder shows one fixed version of the project, not its newest work, so APAD cannot compare it with a server.${dirty}${sub}`, short: "git ?" };
    case "no-upstream": return { text: `The branch ${s.branch} is not linked to a branch on a server, so APAD cannot compare it.${dirty}${sub}`, short: "git ?" };
    case "busy": return { text: `${wrong(s) ? `${halfDone(s.busy!)}.` : "A search for the change that brought a fault is in progress in this folder; APAD leaves it alone."}${dirty}`, short: "git …" };
    case "gone": return { text: `The branch ${up.slice(rem.length + 1)} no longer exists on ${rem} (it was deleted there), so this folder's ${s.branch} has nothing to compare with.${dirty}${sub}`, short: "git ?" };
    case "up-to-date": return { text: `${lead}${lead ? "u" : "U"}p to date with ${up}${lead ? "" : ` (checked ${ago(s.fetchedAt ?? s.at)})`}.${dirty}${sub}${moved}`, short: s.reach ? "git ?" : "✓ git" };
    case "behind": return { text: `${lead}${lead ? "its" : "Its"} server has ${plural(s.behind, "newer saved change")} that ${s.behind === 1 ? "is" : "are"} not in this folder${latest}.${dirty}${sub}${s.canUpdate ? "" : s.dirty ? " Get the newer version is offered once the changes here are saved in the project's history." : ""}${moved}`, short: `↓${s.behind}` };
    case "ahead": return { text: `${lead}${plural(s.ahead, "saved change")} here ${s.ahead === 1 ? "is" : "are"} not on the project's server yet. That is no problem: ${s.ahead === 1 ? "it stays" : "they stay"} on this computer until ${s.ahead === 1 ? "it is" : "they are"} sent there.${dirty}${sub}${moved}`, short: `↑${s.ahead}` };
    case "diverged": return { text: `${lead}${lead ? "this" : "This"} project was changed here and on another device (${plural(s.ahead, "saved change")} here, ${s.behind} there${latest}). The two have to be put together.${dirty}${sub}${moved}`, short: `↓${s.behind}↑${s.ahead}` };
  }
}

/** What the page's block says: of a state that a press solves, and of newer work that only has to be brought here. */
export function problemOf(s: GitState): Problem | undefined {
  if (!wrong(s) && !s.canUpdate) return undefined;
  const up = s.upstream ?? "its server", there = `${up} has ${plural(s.behind, "commit")} that ${s.behind === 1 ? "is" : "are"} not in this folder${s.latest ? `. The newest: "${s.latest.subject}" by ${s.latest.author}, ${ago(s.latest.at)}` : ""}.`, known = s.reach && s.fetchedAt ? ` The server did not answer just now; this is from ${ago(s.fetchedAt)}.` : s.reach ? " The server did not answer just now; this is what this folder last knew of it." : "";
  const files = s.dirty ? ` ${plural(s.dirty, "file")} here ${s.dirty === 1 ? "has" : "have"} changes in no commit.` : "";
  if (s.state === "busy") return { ...opProblem(s.busy!, "It stands half-way in this folder. Nothing is lost, but nothing newer can come in before it is finished or taken back."), detail: `Git calls this ${s.busy}.${files}` };
  if (s.state === "diverged") return { title: "This project was changed here and on another device", text: "The two versions have to be put together. Both are kept.", left: "the two versions are still not put together", detail: `This folder has ${plural(s.ahead, "commit")} that ${s.ahead === 1 ? "is" : "are"} not on ${up}. ${there}${files}${known}` };
  if (s.dirty) return { title: "A newer version cannot come in yet", text: `${plural(s.dirty, "file")} here ${s.dirty === 1 ? "has" : "have"} changes that are not saved in the project's history, so APAD does not bring the newer version in over ${s.dirty === 1 ? "it" : "them"}.`, left: "the newer version is still not here", detail: `${there}${known}` };
  return { title: "A newer version is on the project's server", text: "It was made on another device or by somebody else, and is not in this folder yet.", left: "it is still not here", detail: `${there}${known}` };
}

export class GitChecker {
  private cache = new Map<string, GitState>();
  private inflight = new Map<string, Promise<GitState>>();
  private fetchedAt = new Map<string, number>();
  /** limit: how long one git command may take (a server that never answers); the selftest gives its local stand-in servers, which always answer, a hang guard instead */
  constructor(private token: () => string = () => "", private git = "git", private limit = LIMIT_MS) {}
  get(path: string): GitState | null { return this.cache.get(key(path)) ?? null; }
  all(): GitState[] { return [...this.cache.values()]; }

  /** One check per folder at a time (a second caller gets the same answer). `fetch`: ask the server first. `anew`: never the answer of a check that had begun before. */
  check(path: string, o: { fetch?: boolean; maxAge?: number; anew?: boolean } = {}): Promise<GitState> {
    const k = key(path), c = this.cache.get(k);
    if (c && o.maxAge !== undefined && Date.now() - c.at < o.maxAge) return Promise.resolve(c);
    const f = this.inflight.get(k); if (f) { const next = () => this.check(path, { ...o, anew: false }); return o.anew ? f.then(next, next) : f; }
    const mark = flow("git-check"), p = this.run(path, !!o.fetch, mark).then((s) => { mark.step("tell"); const prev = this.cache.get(k); if (prev?.movedElsewhere && s.movedElsewhere === undefined && s.behind > 0) s.movedElsewhere = prev.movedElsewhere; Object.assign(s, words(s)); s.problem = problemOf(s); if (wrong(s)) s.fix = GIT_FIX; this.cache.set(k, s); const same = (x?: GitState) => JSON.stringify({ ...x, at: 0, fetchedAt: 0, text: "" }); mark.end(s.state === "unknown" || s.reach ? "failed" : same(s) === same(prev) ? "same" : "done"); return s; })
      .finally(() => { mark.end("failed"); this.inflight.delete(k); });
    this.inflight.set(k, p);
    return p;
  }
  forget(path: string) { this.cache.delete(key(path)); }
  /** D98: the server's branch moved from `from` to the state's tip, not by a push from this computer → said in the state. */
  async markMoved(st: GitState, from: string): Promise<GitState> {
    if (!st.tip || st.tip === from || !st.behind || pushedFromHere(st.gitDir, st.upstream ?? "", st.tip)) return st;
    const env = checkEnv(); // local only: no token
    const guard = await repoGuard(st.path, env, this.git, undefined, "outside"), g = (...a: string[]) => run(inFolder(this.git, guard, st.path, a), st.path, env, this.limit);
    const n = Number((await g("rev-list", "--count", `${from}..${st.tip}`)).out.trim()) || 0;
    const l = (await g("log", "-1", "--format=%an%x00%s%x00%ct", st.tip)).out.trim().split("\0");
    if (!n || l.length !== 3) return st;
    st.movedElsewhere = { count: n, author: l[0].slice(0, 60), subject: l[1].slice(0, 120), at: Number(l[2]) * 1000 };
    Object.assign(st, words(st)); st.problem = problemOf(st); this.cache.set(key(st.path), st);
    return st;
  }

  private async run(path: string, fetch: boolean, mark: Flow): Promise<GitState> {
    const risk = await netRisk(path, owns(mark, checkEnv()), this.git), env = owns(mark, checkEnv(risk ? undefined : this.token() || undefined)); // (c): no token, no network
    const guard = await repoGuard(path, env, this.git, undefined, "outside"), g = (...a: string[]) => run(inFolder(this.git, guard, path, a), path, env, this.limit, mark);
    const s: GitState = { path, at: Date.now(), state: "not-git", branch: null, upstream: null, ahead: 0, behind: 0, dirty: 0, latest: null, reach: null, fetchedAt: null, submodules: [], canUpdate: false, busy: null, tip: null, gitDir: "", text: "", short: "" };
    if (this.git === "git" && !Bun.which("git")) { s.state = "no-git"; return s; }
    const top = await g("rev-parse", "--show-toplevel", "--absolute-git-dir");
    // a git that did not answer (ended on the time limit, not started, another error) says nothing about the folder:
    // only git's own words for a state give that state, the rest is unknown and logged
    const unread = (what: string, r: { code: number; err: string; killed: boolean }) => {
      s.state = "unknown"; s.detail = `git ${what}: ${r.killed ? "no answer within the time limit" : `exit ${r.code}${r.err.trim() ? `, ${maskUrls(redact(r.err.trim())).slice(0, 300)}` : ", no message"}`}`;
      console.error(`apad: git check of a project: ${s.detail}`); return s;
    };
    if (top.code !== 0) return /not a git repository/i.test(top.err) ? s : unread("rev-parse", top);
    const gd = top.out.trim().split("\n")[1] ?? ""; s.gitDir = gd;
    s.busy = ([["MERGE_HEAD", "a merge"], ["rebase-merge", "a rebase"], ["rebase-apply", "a rebase"], ["CHERRY_PICK_HEAD", "a cherry-pick"], ["REVERT_HEAD", "a revert"], ["BISECT_LOG", "a bisect"]] as const)
      .find(([f]) => gd && existsSync(join(gd, f)))?.[1] ?? null;
    s.dirty = (await g("status", "--porcelain", "--untracked-files=no", "--ignore-submodules=all")).out.split("\n").filter(Boolean).length;
    if (existsSync(join(path, ".gitmodules"))) {
      const sm = await this.subStatus(path, env); if (sm.refused) s.unasked = sm.refused;
      if (sm.code === 0) s.submodules = sm.out.split("\n").filter((l) => /^[+-]/.test(l)).map((l) => l.slice(1).trim().split(/\s+/)[1]).filter(Boolean);
    }
    if (s.busy) { s.state = "busy"; return s; }
    const hd = await g("symbolic-ref", "--short", "-q", "HEAD");
    if (hd.code > 1 || hd.killed) return unread("symbolic-ref", hd); // 1 = not a branch
    s.branch = hd.out.trim() || null;
    if (!s.branch) { s.state = "detached"; return s; }
    const rm = await g("remote"); if (rm.code !== 0) return unread("remote", rm);
    const remotes = rm.out.split("\n").filter(Boolean);
    if (!remotes.length) { s.state = "no-remote"; return s; }
    const u = await g("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}");
    if (u.code !== 0) { if (!/no upstream|no such branch|not stored as a remote-tracking|unknown revision/i.test(u.err)) return unread("rev-parse @{u}", u); s.state = "no-upstream"; return s; }
    s.upstream = u.out.trim();
    const remote = (await g("config", "--get", `branch.${s.branch}.remote`)).out.trim() || s.upstream.split("/")[0];
    const k = key(path);
    if (fetch && risk) s.reach = { kind: "unsafe", detail: risk };
    else if (fetch) {
      mark.step("fetch"); const f = await g("fetch", "--quiet", "--no-recurse-submodules", "--no-tags", "--no-write-fetch-head", "--", remote);
      if (f.code === 0) {
        this.fetchedAt.set(k, Date.now());
        // R10-03: a branch deleted on the server stays in this folder's records until pruned: ask the server
        const lr = await g("ls-remote", "--heads", "--", remote, `refs/heads/${s.upstream.slice(remote.length + 1)}`);
        if (lr.code === 0 && !lr.out.trim()) { s.state = "gone"; s.fetchedAt = this.fetchedAt.get(k) ?? null; return s; }
      } else { s.reach = reachOf(f.err, f.killed); console.error(`apad: git check of a project could not ask ${remote}: ${maskUrls(redact(s.reach.detail))}`); }
    }
    s.fetchedAt = this.fetchedAt.get(k) ?? null; mark.step("compare");
    s.tip = (await g("rev-parse", "-q", "--verify", "@{u}")).out.trim() || null;
    const c = await g("rev-list", "--left-right", "--count", "HEAD...@{u}");
    if (c.code !== 0) return unread("rev-list", c); // never "up to date" from a count that was not read
    { const [a, b] = c.out.trim().split(/\s+/).map(Number); s.ahead = a || 0; s.behind = b || 0; }
    if (s.behind) {
      const l = (await g("log", "-1", "--format=%h%x00%s%x00%an%x00%ct", "@{u}")).out.trim().split("\0");
      if (l.length === 4) s.latest = { hash: l[0], subject: l[1].slice(0, 120), author: l[2].slice(0, 60), at: Number(l[3]) * 1000 };
    }
    s.state = s.ahead && s.behind ? "diverged" : s.behind ? "behind" : s.ahead ? "ahead" : "up-to-date";
    s.canUpdate = s.state === "behind" && s.dirty === 0;
    return s;
  }

  /** What is in no commit; null = git did not answer. */
  async changes(path: string): Promise<Changes | null> {
    const env = checkEnv(), guard = await repoGuard(path, env, this.git, undefined, "outside"), r = await run(inFolder(this.git, guard, path, ["status", "--porcelain", "-z", "--untracked-files=normal", "--ignore-submodules=all"]), path, env, this.limit);
    if (r.code !== 0) return null; const c: Changes = { conflicts: [], changed: [], staged: 0, fresh: 0 }, l = r.out.split("\0");
    for (let i = 0; i < l.length; i++) {
      const x = l[i][0], y = l[i][1], name = l[i].slice(3); if (!name) continue;
      if (x === "?") c.fresh++; else if (x === "U" || y === "U" || (x === y && /[AD]/.test(x))) c.conflicts.push(name); else { c.changed.push(name); if (x !== " ") c.staged++; }
      if (/[RC]/.test(x + y)) i++; // a renamed one: its old name follows
    }
    return c;
  }

  /** The branch's tip on the server, without fetching (ls-remote: writes nothing, takes no lock). null = unknown. */
  async remoteTip(path: string): Promise<{ tip: string | null; local: string | null; reach: GitState["reach"] }> {
    const risk = await netRisk(path, checkEnv(), this.git), env = checkEnv(risk ? undefined : this.token() || undefined);
    const guard = await repoGuard(path, env, this.git, undefined, "outside"), g = (...a: string[]) => run(inFolder(this.git, guard, path, a), path, env, this.limit);
    const st = this.get(path);
    if (!st?.upstream || !st.branch) return { tip: null, local: null, reach: null };
    const [remote, ...rest] = st.upstream.split("/"), rbranch = rest.join("/");
    if (risk) return { tip: null, local: (await g("rev-parse", "-q", "--verify", `refs/remotes/${st.upstream}`)).out.trim() || null, reach: { kind: "unsafe", detail: risk } };
    const r = await g("ls-remote", "--heads", "--", remote, `refs/heads/${rbranch}`);
    const local = (await g("rev-parse", "-q", "--verify", `refs/remotes/${st.upstream}`)).out.trim() || null;
    if (r.code !== 0) return { tip: null, local, reach: reachOf(r.err, r.killed) };
    return { tip: r.out.trim().split(/\s+/)[0] || null, local, reach: null };
  }

  /** "Get the newer version": only a fast-forward of a clean folder that is only behind. null = done, else why not. */
  async fastForward(path: string): Promise<string | null> {
    const s = await this.check(path);
    if (s.state !== "behind") return s.state === "up-to-date" ? "It is already up to date." : `Not offered: ${s.text}`;
    if (!s.canUpdate) return `Not done: ${plural(s.dirty, "file")} here ${s.dirty === 1 ? "has" : "have"} changes that are not saved in the project's history (new files are not counted), and APAD never risks them. It can be done once they are saved there.`;
    const env = checkEnv(); // a fast-forward is local: no token
    const guard = await repoGuard(path, env, this.git, undefined, "outside"), inSync = await this.subs(path, env, " ");
    const m = await run(inFolder(this.git, guard, path, ["merge", "--ff-only", "--quiet", "@{u}"]), path, env, 60_000);
    if (m.code === 0) for (const sub of await this.subs(path, env, "+")) if (inSync.includes(sub)) await this.followSub(path, sub, guard);
    await this.check(path);
    return m.code === 0 ? null : `git did not bring it up to date: ${maskUrls(redact((m.err || m.out).trim().split("\n")[0].slice(0, 200))) || "no reason given"}`;
  }

  /** `git submodule status`, which starts git in each submodule: only where the settings of all of them are safe. */
  private async subStatus(path: string, env: Record<string, string>) {
    const cmd: For = ["submodule", "status"], guard = await repoGuard(path, env, this.git, undefined, cmd), refused = refusal(guard);
    return refused ? { code: 128, out: "", refused } : { ...await run(inFolder(this.git, guard, path, cmd), path, env, this.limit), refused: null };
  }

  /** The submodules whose `git submodule status` line starts with `mark` (" " at the recorded version, "+" elsewhere). */
  private async subs(path: string, env: Record<string, string>, mark: " " | "+"): Promise<string[]> {
    if (!existsSync(join(path, ".gitmodules"))) return [];
    const r = await this.subStatus(path, env);
    return r.code !== 0 ? [] : r.out.split("\n").filter((l) => l.startsWith(mark)).map((l) => l.slice(1).trim().split(/\s+/)[1]).filter(Boolean);
  }

  /** Get the newer version moves a submodule that was at the recorded version to the newly recorded one, as `git submodule
   *  update` would, but keeps its branch: a fast-forward of a clean sub-folder (fetched first when the commit is not
   *  there yet), else nothing. Whatever is left is said by the check ("not at the version this project records"). */
  private async followSub(path: string, sub: string, guard: string[]): Promise<void> {
    const want = (await run(inFolder(this.git, guard, path, ["rev-parse", `HEAD:${sub}`]), path, checkEnv())).out.trim();
    const dir = join(path, sub);
    if (!/^[0-9a-f]{40,64}$/.test(want) || !existsSync(dir)) return;
    const risk = await netRisk(dir, checkEnv(), this.git), env = checkEnv(risk ? undefined : this.token() || undefined);
    const sg = await repoGuard(dir, env, this.git, undefined, "outside"), g = (...a: string[]) => run(inFolder(this.git, sg, dir, a), dir, env, 60_000);
    if ((await g("status", "--porcelain", "--untracked-files=no", "--ignore-submodules=dirty")).out.trim()) return; // changes there: never risked
    if ((await g("cat-file", "-e", `${want}^{commit}`)).code !== 0) {
      if (risk) return;
      await g("fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "origin");
      if ((await g("cat-file", "-e", `${want}^{commit}`)).code !== 0) return;
    }
    if ((await g("symbolic-ref", "-q", "HEAD")).code === 0) await g("merge", "--ff-only", "--quiet", want);
    else await g("checkout", "--quiet", "--detach", want);
  }
}

/** Who pushed from this computer: the remote-tracking branch's own log says "update by push" for this computer's pushes. */
export function pushedFromHere(gitDir: string, upstream: string, sha: string): boolean {
  try {
    const common = basename(dirname(gitDir)) === "worktrees" ? dirname(dirname(gitDir)) : gitDir; // a worktree keeps its remote refs in the main one
    const log = readFileSync(join(common, "logs", "refs", "remotes", ...upstream.split("/")), "utf8");
    return log.split("\n").some((l) => l.split(" ")[1] === sha && /\tupdate by push/.test(l));
  } catch { return false; }
}
