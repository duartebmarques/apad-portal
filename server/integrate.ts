// R15 Project Integration Helper — the plain-code part (no model): link validation, the clone, protection of the
// user's uncommitted work, the playbook stamp (templates/README.md contract, adopt mode) and the playbook's own
// adoption check. APAD defines no standard here: the playbook in the APAD folder is the only definition; this
// module only prepares the folder and runs the playbook's tools. Both systems; argv arrays, never a shell.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { pythonArgv, replaceFile, WIN } from "./os";
import { installPython } from "./python";
import { nameProblem } from "./paths";
import { stamp } from "./playbook";
import { agentsAfterStamp, stampLines } from "./agents";
import { redact } from "./redact";
import { guardEnv, inFolder, literalPaths, refusal, repoGuard } from "./gitsafe";
import { limit, testSwitch } from "./testswitch";
import type { ProjectUpdates } from "./projectupdate";

/** The branch name the playbook's adopting-a-project file names for an adoption. */
export const ADOPT_BRANCH = "adopt-playbook";
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const NO_HOOKS = WIN ? "NUL" : "/dev/null"; // a hooks path that is not a folder: no hook ever runs

// ---------------- the pasted link ----------------
export interface Link { owner: string; repo: string; url: string; name: string }
const FORM = "Paste a GitHub repository link like https://github.com/owner/name (or git@github.com:owner/name.git).";
/** Accepts only github.com in its https and ssh forms; the clone URL is rebuilt from the parsed owner and name. */
export function parseRepoLink(input: unknown): Link | { error: string } {
  if (typeof input !== "string" || !input.trim()) return { error: FORM };
  const s = input.trim();
  if (s.length > 300) return { error: "That link is too long. " + FORM };
  if (/[\s\x00-\x1f\x7f\\%]/.test(s)) return { error: "That link contains spaces, backslashes or escaped characters. " + FORM };
  if (s.startsWith("-")) return { error: "That is not a link. " + FORM };
  const m = s.match(/^https:\/\/(?:www\.)?github\.com\/([^/?#@:]+)\/([^/?#@:]+?)(?:\.git)?\/?$/i)
    ?? s.match(/^git@github\.com:([^/?#@:]+)\/([^/?#@:]+?)(?:\.git)?\/?$/i)
    ?? s.match(/^ssh:\/\/git@github\.com\/([^/?#@:]+)\/([^/?#@:]+?)(?:\.git)?\/?$/i);
  if (!m) {
    if (/^http:\/\//i.test(s)) return { error: "Only secure links (https://) are accepted. " + FORM };
    if (/^https:\/\/(www\.)?github\.com\/[^/]+\/[^/]+\/./i.test(s)) return { error: "That link points inside a repository. Paste the repository's own link (https://github.com/owner/name)." };
    if (/github\.com/i.test(s)) return { error: "That is not a GitHub repository link APAD can use. " + FORM };
    return { error: "Only GitHub repositories are supported. " + FORM };
  }
  const [owner, repo] = [m[1], m[2]];
  if (!OWNER_RE.test(owner)) return { error: `"${owner}" is not a valid GitHub owner name. ` + FORM };
  if (!REPO_RE.test(repo) || repo === "." || repo === ".." || repo.startsWith("-")) return { error: `"${repo}" is not a valid GitHub repository name. ` + FORM };
  let name = repo.replace(/^[._-]+/, "").replace(/[.]+$/, "");
  if (!NAME_RE.test(name) || nameProblem(name)) name = `${owner}-repo`;
  return { owner, repo, url: `https://github.com/${owner}/${repo}.git`, name: name.slice(0, 64) };
}

/** A free folder for `name` in `root`: the name itself, else name-2 … name-99 (compared without case, as on Windows). */
export function freeDest(root: string, name: string): string | null {
  let names: string[] = []; try { names = readdirSync(root).map((n) => n.toLowerCase()); } catch {}
  for (let i = 1; i < 100; i++) { const n = i === 1 ? name : `${name.slice(0, 60)}-${i}`; if (!names.includes(n.toLowerCase())) return join(root, n); }
  return null;
}

// ---------------- the clone ----------------
/** git's environment for one process: no prompts, no windows, no LFS downloads, inherited git config variables gone;
 *  the GitHub token (if any) only as an Authorization header for github.com in GIT_CONFIG_* variables of this one
 *  process — never in argv, never in the repository's config. Messages in English (LC_ALL=C, no LANGUAGE). */
export function gitEnv(token?: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/i.test(k)) env[k] = v;
  delete env.LANGUAGE; // git's words are matched below (cloneError): untranslated, whatever the user's language
  Object.assign(env, { LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_LFS_SKIP_SMUDGE: "1", GIT_OPTIONAL_LOCKS: "0" });
  if (token) {
    const b64 = Buffer.from(`x-access-token:${token}`).toString("base64");
    Object.assign(env, { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "",
      GIT_CONFIG_KEY_1: "http.https://github.com/.extraHeader", GIT_CONFIG_VALUE_1: `Authorization: Basic ${b64}` });
  }
  return env;
}
/** The safe options every git call on a project from outside uses. */
export const SAFE_GIT = ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${NO_HOOKS}`, "-c", "submodule.recurse=false"];

export type CloneFailure = "not-found" | "no-access" | "offline" | "no-git" | "other";
/** git's error text → one plain reason (the user never sees git's words alone). */
export function cloneError(stderr: string, hadToken: boolean, spawnFailed = false): { kind: CloneFailure; message: string } {
  if (spawnFailed) return { kind: "no-git", message: `Git is not installed on this computer, so APAD cannot download the repository. ${WIN ? "APAD menu → Health → Install Git for Windows, then try again." : "Install Git (APAD menu → Health shows it), then try again."}` };
  const s = stderr;
  const last = s.split(/\r?\n|\r/).map((l) => l.trim()).filter(Boolean).pop() ?? "";
  if (/\b(401|403)\b|Authentication failed|could not read (Username|Password)|terminal prompts disabled|Invalid username or password|Permission to .* denied/i.test(s))
    return { kind: "no-access", message: hadToken ? "GitHub refused access to this repository with your GitHub token. Check that the token can read it (APAD menu → Sign-in & secrets), then try again." : "GitHub did not let APAD download this: either there is no repository at that link, or it is private. Check the link. For a private repository add a GitHub token in APAD menu → Sign-in & secrets, then try again." };
  if (/Repository not found|does not appear to be a git repository|repository '.*' does not exist|\b404\b/i.test(s))
    return { kind: "not-found", message: hadToken ? "GitHub has no repository at that link that your GitHub token can open. Check the link and the token's access, then try again." : "GitHub has no public repository at that link. Check the link. If the repository is private, add a GitHub token in APAD menu → Sign-in & secrets, then try again." };
  if (/Could not resolve host|Failed to connect|Couldn't connect|Connection (timed out|refused|reset)|Network is unreachable|Operation timed out|unable to access/i.test(s))
    return { kind: "offline", message: "APAD could not reach GitHub. Check that this computer is online, then try again." };
  return { kind: "other", message: `The download failed${last ? `: ${last.replace(/^fatal:\s*/i, "")}` : ""}.` };
}

/** Clone `link` into `dest` (which must not exist): no checkout hooks, no submodules, no fsmonitor, https only.
 *  `git` = the git program (tests pass a stand-in). APAD_TEST_GITHUB_BASE (tests only): a folder of bare repositories
 *  `<owner>/<repo>.git` standing in for GitHub. Output goes to `onOut` with the token redacted. */
export async function clone(o: { link: Link; dest: string; token?: string; git?: string[]; onOut?: (s: string) => void }): Promise<{ ok: true } | { ok: false; kind: CloneFailure; message: string; detail: string }> {
  if (existsSync(o.dest)) return { ok: false, kind: "other", message: `${basename(o.dest)} already exists in that folder.`, detail: "" };
  const testBase = testSwitch("APAD_TEST_GITHUB_BASE");
  const src = testBase ? join(testBase, o.link.owner, `${o.link.repo}.git`) : o.link.url;
  const proto = testBase ? ["-c", "protocol.allow=never", "-c", "protocol.file.allow=always"] : ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always"];
  const argv = [...(o.git ?? ["git"]), ...SAFE_GIT, ...proto, "clone", "--no-recurse-submodules", "--template=", "--progress", "--", src, o.dest];
  const secrets = o.token ? [o.token, Buffer.from(`x-access-token:${o.token}`).toString("base64")] : [];
  let err = "", proc: ReturnType<typeof Bun.spawn>;
  try { proc = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: gitEnv(o.token), windowsHide: true } as any); }
  catch { return { ok: false, ...cloneError("", !!o.token, true), detail: "" }; }
  const pump = async (st: ReadableStream<Uint8Array>) => { const dec = new TextDecoder(); for await (const c of st) { const t = redact(dec.decode(c, { stream: true }), secrets); err += t; o.onOut?.(t); } };
  const timer = setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} }, 30 * 60_000);
  await Promise.all([pump(proc.stdout as ReadableStream<Uint8Array>), pump(proc.stderr as ReadableStream<Uint8Array>), proc.exited]);
  clearTimeout(timer);
  if (proc.exitCode === 0 && existsSync(join(o.dest, ".git"))) return { ok: true };
  try { if (existsSync(o.dest)) rmSync(o.dest, { recursive: true, force: true }); } catch {} // only the folder this clone made
  return { ok: false, ...cloneError(err, !!o.token), detail: err.slice(-2000) };
}

// ---------------- the user's work ----------------
async function run(argv: string[], cwd?: string, timeout = 60_000, env: Record<string, string> = {}) {
  try {
    const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...gitEnv(), ...env }, windowsHide: true } as any);
    const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} }, limit(timeout));
    const [out, err] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]);
    clearTimeout(t);
    return { code: p.exitCode ?? 1, out, err };
  } catch (e) { return { code: 127, out: "", err: (e as Error).message }; }
}
const git = async (dir: string, ...a: string[]) => { const g = await repoGuard(dir, undefined, undefined, undefined, a), no = refusal(g); return no ? { code: 128, out: "", err: `${NO_GIT} (${no})` } : run(inFolder("git", g, dir, a), undefined, undefined, literalPaths(a)); }; // R10-11
const NO_GIT = "APAD does not use git in this project";

export interface WorkState { git: boolean; branch: string | null; dirty: number; busy: string | null }
/** Version control, branch, uncommitted entries, and an operation in progress (merge, rebase, …). */
export async function workState(dir: string): Promise<WorkState> {
  if (!Bun.which("git")) return { git: false, branch: null, dirty: 0, busy: null };
  const top = await git(dir, "rev-parse", "--show-toplevel");
  if (top.code !== 0) return { git: false, branch: null, dirty: 0, busy: null };
  const gd = (await git(dir, "rev-parse", "--absolute-git-dir")).out.trim();
  const busy = ([["MERGE_HEAD", "a merge"], ["rebase-merge", "a rebase"], ["rebase-apply", "a rebase"], ["CHERRY_PICK_HEAD", "a cherry-pick"], ["REVERT_HEAD", "a revert"], ["BISECT_LOG", "a bisect"]] as const)
    .find(([f]) => gd && existsSync(join(gd, f)))?.[1] ?? null;
  const st = await git(dir, "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=dirty");
  const branch = (await git(dir, "symbolic-ref", "--short", "-q", "HEAD")).out.trim() || null;
  return { git: true, branch, dirty: st.out.split("\n").filter(Boolean).length, busy };
}

export interface Protect { ok: boolean; workDir: string; branch: string | null; note: string; worktree?: boolean;
  /** QJ-07: APAD switched the project's own checkout: from which branch (null: a detached commit, `fromRev`), and whether it made the branch */
  switched?: { from: string | null; fromRev: string; created: boolean } }
const SAME_NAME = `This project already has a branch named ${ADOPT_BRANCH}; the integration continues on it.`;
/** Never lose uncommitted work: an operation in progress → refused; uncommitted changes → the integration works in
 *  its own folder beside the project (a git worktree on the adoption branch), the user's folder stays untouched;
 *  clean → the adoption branch in the project itself; no version control → nothing is changed by APAD. */
export async function protectWork(dir: string): Promise<Protect> {
  const w = await workState(dir);
  if (!w.git) return { ok: true, workDir: dir, branch: null, note: "This folder has no version history, so APAD changed nothing in it. The helper asks you before it starts one." };
  if (w.busy) return { ok: false, workDir: dir, branch: w.branch, note: `${w.busy[0].toUpperCase()}${w.busy.slice(1)} is in progress in this project. Finish or cancel it first (for example in a normal session); APAD changed nothing.` };
  const exists = (await git(dir, "rev-parse", "--verify", "-q", `refs/heads/${ADOPT_BRANCH}`)).code === 0;
  if (w.dirty) {
    const wt = freeDest(dirname(dir), `${basename(dir)}-${ADOPT_BRANCH}`);
    if (!wt) return { ok: false, workDir: dir, branch: w.branch, note: "This project has uncommitted changes and APAD found no free folder name beside it for a separate working folder. APAD changed nothing." };
    const r = exists ? await git(dir, "worktree", "add", wt, ADOPT_BRANCH) : await git(dir, "worktree", "add", "-b", ADOPT_BRANCH, wt);
    if (r.code !== 0) return { ok: false, workDir: dir, branch: w.branch, note: `This project has uncommitted changes, and APAD could not make a separate working folder for the integration (${r.err.trim().split("\n").pop()}). APAD changed nothing.` };
    return { ok: true, workDir: wt, branch: ADOPT_BRANCH, worktree: true, note: `This project has uncommitted changes (${w.dirty}). They stay untouched: the integration works in its own folder ${basename(wt)} beside it, on the branch ${ADOPT_BRANCH}.${exists ? ` ${SAME_NAME}` : ""}` };
  }
  if (w.branch === ADOPT_BRANCH) return { ok: true, workDir: dir, branch: ADOPT_BRANCH, note: `Working on the branch ${ADOPT_BRANCH}.` };
  const fromRev = (await git(dir, "rev-parse", "-q", "--verify", "HEAD^{commit}")).out.trim();
  const r = exists ? await git(dir, "switch", "-q", ADOPT_BRANCH) : await git(dir, "switch", "-q", "-c", ADOPT_BRANCH);
  if (r.code !== 0) return { ok: false, workDir: dir, branch: w.branch, note: `APAD could not switch to the branch ${ADOPT_BRANCH} (${r.err.trim().split("\n").pop()}). APAD changed nothing.` };
  const switched = { from: w.branch, fromRev, created: !exists };
  // QJ-07: a branch of that name that was already there is said plainly (it may hold other work)
  if (exists) return { ok: true, workDir: dir, branch: ADOPT_BRANCH, switched, note: `${SAME_NAME} Your other branches are unchanged.` };
  return { ok: true, workDir: dir, branch: ADOPT_BRANCH, switched, note: `Working on the branch ${ADOPT_BRANCH}${w.branch ? ` (made from ${w.branch})` : ""}; your other branches are unchanged.` };
}

/** QJ-07: the stamp was refused or failed → the project's checkout goes back where it was before APAD switched it; the
 *  adoption branch is deleted only when this run made it and it has no commit of its own. Returns a sentence for the note. */
export async function undoProtect(p: Protect): Promise<string> {
  const s = p.switched; if (!s || p.worktree) return "";
  const back = s.from ? await git(p.workDir, "switch", "-q", s.from) : await git(p.workDir, "switch", "-q", "--detach", s.fromRev);
  const where = s.from ? `the branch ${s.from}` : "the commit it was on";
  if (back.code !== 0) return `APAD could not put the project back on ${where} (${back.err.trim().split("\n").pop()}); it is still on the branch ${ADOPT_BRANCH}.`;
  if (s.created && s.fromRev && (await git(p.workDir, "rev-list", "--count", `${s.fromRev}..refs/heads/${ADOPT_BRANCH}`)).out.trim() === "0") await git(p.workDir, "branch", "-q", "-D", ADOPT_BRANCH);
  return `The project is back on ${where}.`;
}

/** QJ-08: why the stamp failed, with the path and the next step, in plain words (never the raw error alone). */
export function stampFailNote(r: { out: string; wrongKind?: { path: string; want: "folder" | "file" }; failAt?: { path: string; code: string } }): string {
  const wk = r.wrongKind, fa = r.failAt;
  if (wk?.want === "folder") return `In this project "${wk.path}" is a file, but the playbook needs a folder with that name. APAD wrote none of the playbook files. Rename or move that file, then integrate again.`;
  if (wk?.want === "file") return `In this project "${wk.path}" is a folder, but the playbook needs a file with that name (Claude Code reads it). APAD wrote none of the playbook files. Rename or move that folder, then integrate again.`;
  const wrote = /^new  /m.test(r.out) ? " The playbook files written before that stay in the project." : " APAD wrote none of the playbook files.";
  if (fa && /^(EACCES|EPERM)$/.test(fa.code)) return `APAD may not change this project: writing "${fa.path}" was refused (no permission).${wrote} Allow your user to change the project folder (in the folder's properties), then integrate again.`;
  if (fa?.code === "EROFS") return `The project is on a drive that cannot be written to ("${fa.path}").${wrote} Move the project to a drive that can be changed, then integrate again.`;
  if (fa?.code === "ENOSPC") return `The drive of this project is full ("${fa.path}" could not be written).${wrote} Free some space, then integrate again.`;
  return `The playbook stamp stopped at "${fa?.path ?? "."}"${fa?.code ? ` (${fa.code})` : ""}.${wrote} Check that the project folder can be changed, then integrate again.`;
}

/** The playbook's stamp in adopt mode, then one commit of only the stamped paths (no hooks run). A folder already set up
 *  with the playbook is handed to the rules update (D124, `updates`): its safe changes with backup and commit; the block
 *  merge has one owner, the playbook's bin/update-project. */
export async function stampAdopt(pb: string, dir: string, isGit: boolean, updates?: ProjectUpdates): Promise<{ ok: boolean; out: string; committed: boolean; note: string }> {
  const was = await updates?.setUp(dir);
  if (was?.why) return { ok: false, out: "", committed: false, note: was.why };
  if (updates && was?.setUp) return rulesUpdate(updates, dir);
  const r = stamp(pb, dir, false, true);
  const ag = r.ok ? agentsAfterStamp(dir, pb) : []; // D104: the role agents of the playbook the project now points at
  if (ag.length) r.out = [r.out, ...stampLines(ag)].filter(Boolean).join("\n");
  if (r.linkOut) return { ok: false, out: r.out, committed: false, note: `In this project "${r.linkOut}" is a link to a place outside the project folder, so the playbook files would land outside the project. APAD wrote none of them. Replace the link with a real folder or file inside the project, then integrate again.` };
  if (!r.ok) return { ok: false, out: r.out, committed: false, note: stampFailNote(r) };
  if (!isGit) return { ok: true, out: r.out, committed: false, note: "" };
  const changed = /^(new |merge|update |add  )/m.test(r.out) || ag.length > 0; // update/add: bin/update-project wrote it (a project set up already)
  if (!changed) return { ok: true, out: r.out, committed: false, note: "" };
  // CLAUDE.md or agent as a link to a place inside the project: the stamp wrote there, so that place is committed too
  const paths = ["CLAUDE.md", "agent"];
  try { const root = realpathSync(dir); for (const p of ["CLAUDE.md", "agent"]) { const rel = relative(root, realpathSync(join(dir, p))).split(sep).join("/"); if (rel && !rel.startsWith("..") && !paths.includes(rel)) paths.push(rel); } } catch {}
  const a = await git(dir, "add", "--", ...paths);
  if (a.code !== 0) return { ok: true, out: r.out, committed: false, note: a.err.startsWith(NO_GIT) ? `The stamped files are not committed: ${a.err}.` : "The stamped files are not committed (git refused to add them; they may be ignored in this project)." };
  // the generated agent files go into the same commit when the project's git takes them (a project may ignore .claude/)
  for (const l of ag) if ((await git(dir, "add", "-A", "--", l.file)).code === 0) paths.push(l.file);
  const c = await git(dir, "commit", "-q", "--no-verify", "-m", "chore: stamp the playbook files (new-project --adopt)", "--", ...paths);
  if (c.code !== 0) {
    await git(dir, "reset", "-q", "--", ...paths);
    const id = /user\.(name|email)|identity|Please tell me who you are/i.test(c.err + c.out);
    return { ok: true, out: r.out, committed: false, note: id ? "The stamped files are not committed: git has no name and e-mail yet (APAD menu → Health → Set name + e-mail)." : "The stamped files are not committed." };
  }
  return { ok: true, out: r.out, committed: true, note: "" };
}

/** D124: a folder already set up: its rules files brought up to date on its current branch, in the step's shape. */
async function rulesUpdate(updates: ProjectUpdates, dir: string): Promise<{ ok: boolean; out: string; committed: boolean; note: string }> {
  // the running server's own scan may be updating the folder at this moment (it lists it as soon as it is there): its end
  // is waited for, so the step reports, and the check after it judges, the finished state
  const p = { name: basename(dir), path: dir }, busy = (x: { state: string; cause: string | null }) => x.state === "waiting" && ["lock", "stopped", "history"].includes(x.cause ?? "");
  let e = await updates.updateNow(p);
  for (const t = Date.now(); busy(e) && Date.now() - t < 60_000; e = await updates.updateNow(p)) await Bun.sleep(500);
  const last = e.last && !e.last.undone && Date.now() - Date.parse(e.last.at) < 600_000 ? e.last : null;
  const out = last ? last.files.map((f) => `${f.action === "add" ? "new  " : "update"} ${f.path}`).join("\n") : "";
  const say = e.state === "up-to-date" ? "Its rules files are up to date." : e.state === "needs-you" ? `${e.sentence} APAD shows the choice on the Playbook page.` : e.sentence ?? "";
  return { ok: e.state !== "error", out, committed: !!last?.commit, note: [`Already set up with the playbook: ${last ? `APAD updated ${last.files.length} of its rules file${last.files.length === 1 ? "" : "s"}${last.commit ? " in one commit on its current branch" : ""}` : e.state === "waiting" ? "its rules files are not updated yet" : "nothing needed updating"}.`, say, last?.note ?? ""].filter(Boolean).join(" ") };
}

/** The playbook's own adoption check; its last line is the verdict. `line` null = it could not run (`why`). */
export async function adoptionCheck(pb: string, dir: string, extra: string[] = []): Promise<{ line: string | null; code: number; why?: string }> {
  const tool = join(pb, "bin", "adoption-check");
  if (!existsSync(tool)) return { line: null, code: 2, why: "The playbook in the APAD folder has no adoption check." };
  const py = process.env.APAD_TEST_NO_PYTHON ? null : pythonArgv();
  if (!py) return { line: null, code: 2, why: `The playbook's adoption check needs Python 3, which is not installed on this computer${WIN || process.platform === "linux" ? " (APAD installs it by itself; APAD menu → Health → Install Python does it now)" : " (install it with your system's own installer)"}.` };
  const args = await repoGuard(dir, undefined, undefined, undefined, "status"), guard = guardEnv(args); // the check runs `git status` in the folder itself (R10-11)
  if (!guard) return { line: null, code: 2, why: `The playbook's adoption check was not run: APAD does not use git in this project (${refusal(args)}).` };
  const r = await run([...py, tool, dir, ...extra], dir, 120_000, guard);
  const line = (r.out.split(/\r?\n/).filter((l) => l.startsWith("adoption-check:")).pop() ?? "").trim();
  return line ? { line, code: r.code } : { line: null, code: r.code, why: `The adoption check did not give a verdict${r.err.trim() ? ` (${r.err.trim().split("\n").pop()})` : ""}.` };
}

/** Which parts of the check judge a record's folder, and its answer as the record keeps it. */
export const checkArgs = (r: Rec) => (r.setUp ? ["--templates"] : []);
export const verdictStep = (c: { line: string | null; why?: string }) => ({ line: c.line, why: c.why, at: new Date().toISOString(), ok: !!c.line && c.line.startsWith("adoption-check: OK") });

// ---------------- the integration record (PERSONAL/state/integrations/<id>.json) ----------------
export interface Rec {
  id: string; createdAt: string; source: "local" | "github"; link?: string; owner?: string; untrusted: boolean;
  dir: string; workDir: string; name: string;
  state: "preparing" | "failed" | "ready";
  /** it was set up with the playbook before it was added: judged by what a rules update can fix, no helper suggested */
  setUp?: boolean;
  steps: { clone?: { ok: boolean; message: string }; protect?: { ok: boolean; note: string; branch: string | null; worktree?: boolean };
    stamp?: { ok: boolean; out: string; committed: boolean; note: string }; check?: { line: string | null; why?: string; at: string; ok: boolean } };
  error?: string;
}
export const recDir = (state: string) => join(state, "integrations");
export const ID_RE = /^[0-9a-f]{16}$/;
export function loadRec(state: string, id: string): Rec | null {
  if (!ID_RE.test(id)) return null;
  try { return JSON.parse(readFileSync(join(recDir(state), `${id}.json`), "utf8")); } catch { return null; }
}
export function saveRec(state: string, r: Rec) {
  mkdirSync(recDir(state), { recursive: true, mode: 0o700 });
  const f = join(recDir(state), `${r.id}.json`), t = `${f}.tmp`;
  writeFileSync(t, JSON.stringify(r, null, 1), { mode: 0o600 }); replaceFile(t, f);
}
export function listRecs(state: string): Rec[] {
  let names: string[] = []; try { names = readdirSync(recDir(state)); } catch {}
  return names.map((n) => n.match(/^([0-9a-f]{16})\.json$/)?.[1]).filter(Boolean).map((id) => loadRec(state, id!)).filter(Boolean)
    .sort((a, b) => b!.createdAt.localeCompare(a!.createdAt)) as Rec[];
}

/** The deterministic steps, in order, for one record (the visible task runs this): clone (GitHub link), protect the
 *  user's work, stamp, check. Prints each step for the task screen; the record carries the result. */
export async function prepare(state: string, id: string, pb: string, o: { token?: string; ghUser?: string; git?: string[]; say?: (s: string) => void; updates?: ProjectUpdates } = {}): Promise<Rec | null> {
  const r = loadRec(state, id); if (!r) return null;
  const say = o.say ?? ((s: string) => process.stdout.write(s));
  const fail = (msg: string) => { r.state = "failed"; r.error = msg; saveRec(state, r); say(`\n${msg}\n`); return r; };
  if (r.source === "github") {
    if (!r.steps.clone?.ok) {
      const link = parseRepoLink(r.link); if ("error" in link) return fail(link.error);
      say(`Downloading ${link.owner}/${link.repo} from GitHub into ${r.dir}\n`);
      const c = await clone({ link, dest: r.dir, token: o.token, git: o.git, onOut: say });
      r.steps.clone = { ok: c.ok, message: c.ok ? "Downloaded." : c.message }; saveRec(state, r);
      if (!c.ok) return fail(c.message);
      // a repository of someone else: this copy never pushes back (the push address is made unusable)
      if (r.untrusted) await git(r.dir, "remote", "set-url", "--push", "origin", "no-push-from-this-copy");
      say("Downloaded.\n");
    }
  } else if (!existsSync(r.dir) || !statSync(r.dir).isDirectory()) return fail(`The folder ${r.dir} is not there any more.`);
  if ((WIN || process.platform === "linux") && !process.env.APAD_TEST_NO_PYTHON && !process.env.APAD_NO_FETCH && !pythonArgv() && existsSync(join(pb, "bin", "adoption-check"))) { // E2E-14
    say("The playbook's tools need Python 3, which this computer does not have. Installing it for your user (checksum verified)…\n");
    try { await installPython(say); } catch (e) { say(`${(e as Error).message}\n`); }
  }
  // D124: first adoption only — a folder already set up keeps its branch; its rules files are updated, nothing else
  const was = await o.updates?.setUp(r.dir);
  if (was?.why) return fail(was.why);
  const setUp = r.setUp = !!was?.setUp;
  if (setUp) {
    const w = await workState(r.dir);
    const s = await rulesUpdate(o.updates, r.dir);
    r.steps.protect = { ok: true, note: "This folder is already set up with the playbook, so APAD changed no branch and nothing else in it.", branch: w.branch };
    r.steps.stamp = s; saveRec(state, r);
    say(`${r.steps.protect.note}\n${s.note}\n`);
    if (!s.ok) return fail(s.note);
  } else {
    const p = await protectWork(r.dir);
    r.steps.protect = { ok: p.ok, note: p.note, branch: p.branch, worktree: p.worktree }; r.workDir = p.workDir; saveRec(state, r);
    say(p.note + "\n");
    if (!p.ok) return fail(p.note);
    const isGit = p.branch !== null;
    if (isGit) {
      const back = async (msg: string) => { const b = await undoProtect(p); return fail(b ? `${msg} ${b}` : msg); }; // QJ-07
      if (!existsSync(join(pb, "templates", "project"))) return back("The playbook folder in the APAD folder is missing or empty, so there is nothing to apply.");
      const s = await stampAdopt(pb, r.workDir, true, o.updates);
      r.steps.stamp = s; saveRec(state, r);
      say(`Playbook stamp:\n${s.out}\n`);
      if (!s.ok) return back(s.note);
      if (s.note) say(s.note + "\n");
    }
  }
  // a set-up folder is judged by what an update can fix (--templates), never sent into a whole adoption
  const c = await adoptionCheck(pb, r.workDir, checkArgs(r));
  r.steps.check = verdictStep(c);
  r.state = "ready"; delete r.error; saveRec(state, r);
  say(`${c.line ?? c.why}\n\nReady.${setUp ? "" : " Start the integration helper from the Integrate dialog in the portal."}\n`);
  return r;
}

