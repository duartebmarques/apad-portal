// Playbook plumbing (M6): pointer status/repoint across managed projects, playbook git state,
// brain-change detection for the harvest ("Playbook sync") session, sync markers, add-brain.
// No model tokens are spent here; the sync session itself is a visible portal session.
import { limit, testSwitch } from "./testswitch";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { APAD_DIR, type Config } from "./config";
import { copyFixture, FIXTURE, fixtureDiff, gated, inFixture } from "./devrecord";
import { checkWrite } from "./layout";
import { leavesFolder, samePath } from "./paths";
export { leavesFolder };
import { checkEnv } from "./gitcheck";
import { api, signIn, type Answer } from "./github";
import { gitEnv, parseRepoLink } from "./integrate";
import { pythonArgv, writeAtomic, run } from "./os";
import { gateCall, inFolder, literalPaths, refusal, repoGuard, type For } from "./gitsafe";
import { gateScript } from "./projectgate";
import { hashOf } from "./instructions";
import { gitOperation, setUpHint } from "./projectupdate";
import { halfDone } from "./problem";
import { movedTo } from "./release";

export const playbookDir = () => process.env.APAD_PLAYBOOK_DIR || join(APAD_DIR, "agentic-pipeline-playbook");
const HOME = () => process.env.HOME || homedir();
const real = (p: string) => { try { return realpathSync(p); } catch { return null; } };

const sh = (argv: string[], o: { timeout?: number; input?: string; env?: Record<string, string> } = {}) => run(argv, { input: o.input, timeout: o.timeout ?? limit(60000), env: { ...gitEnv(), ...o.env } });
// R10-11: in a project folder, no program named by that folder's own git settings runs (the playbook's own
// repository keeps its hooks: APAD's leak guard, D66)
const guardFor = async (cwd: string, cmd: For) => { const pb = real(playbookDir()), c = real(cwd); return pb && c && pb === c ? [] : await repoGuard(cwd, undefined, undefined, undefined, cmd); };
const git = async (cwd: string, ...a: string[]) => { const g = await guardFor(cwd, a), no = refusal(g); return no ? { code: 128, out: "", err: `APAD does not use git there (${no})` } : sh(inFolder("git", g, cwd, a), { timeout: limit(10000), env: literalPaths(a) }); };

// ---------------- managed projects ----------------
export interface Proj { name: string; path: string }
/** Listed projects (non-hidden direct children of the roots), minus the playbook itself. */
export function managedProjects(cfg: Config): Proj[] {
  const pb = real(playbookDir());
  const out: Proj[] = [], seen = new Set<string>();
  for (const r of cfg.roots) {
    let names: string[] = [];
    try { names = readdirSync(r); } catch { continue; }
    for (const n of names.sort()) {
      if (n.startsWith(".")) continue;
      const p = real(join(r, n));
      if (!p || p === pb || seen.has(p)) continue;
      try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
      seen.add(p); out.push({ name: n, path: p });
    }
  }
  return out;
}

// ---------------- pointers ----------------
// A pointer = a path token naming the playbook folder: ~/…/NAME, /…/NAME, ./NAME, ../…/NAME (bare names are prose, not pointers).
// R11: on Windows a pointer may also be written C:\…\agentic-pipeline-playbook (or with / after the drive)
const START = process.platform === "win32" ? String.raw`(?:(?:~|\.{1,2})?[\\/]|[A-Za-z]:[\\/])` : String.raw`(?:~|\.{1,2})?/`;
const pointerRe = (name: string) => new RegExp(String.raw`(?<![^\s\`'"(<\[{=:])${START}[^\s\`'"()<>\[\]{}|;,*]*?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_.-])`, "g");
// QH-02: "other" = the target exists and is a playbook, just not this APAD's (e.g. a second APAD folder on the
// same machine) — not a problem; switching such pointers to this playbook is an explicit opt-in (adopt).
export type PtrState = "ok" | "ok-symlink" | "other" | "stale";
export interface Pointer { file: string; line: number; text: string; state: PtrState; resolved: string }

/** A folder that is a playbook: its README plus the stamp sources. */
export const isPlaybookAt = (p: string) => existsSync(join(p, "README.md")) && (existsSync(join(p, "templates", "project")) || existsSync(join(p, "bin", "new-project")));
function resolveToken(tok: string, fileDir: string): string {
  if (tok.startsWith("~/") || tok.startsWith("~\\")) return join(HOME(), tok.slice(2));
  return isAbsolute(tok) ? tok : resolve(fileDir, tok);
}
/** The current location written the way the file's other pointers are written (~/ when under home). */
export function preferredPath(pb = playbookDir()): string {
  const h = HOME();
  return pb.startsWith(h + sep) ? "~" + sep + pb.slice(h.length + 1) : pb;
}

/** Relative tokens are ambiguous (docs: relative to the file; scripts: to the project root) — either counts. */
export function scanText(text: string, fileDir: string, pb = playbookDir(), projRoot?: string): Omit<Pointer, "file">[] {
  const name = pb.split(/[\\/]/).pop()!, pbReal = real(pb), out: Omit<Pointer, "file">[] = [];
  const judge = (r: string): PtrState => (samePath(resolve(r), resolve(pb)) ? "ok" : pbReal && real(r) && samePath(real(r)!, pbReal) ? "ok-symlink" : isPlaybookAt(r) ? "other" : "stale");
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  text.split("\n").forEach((l, i) => {
    // QC-05: paths with spaces/non-ASCII are recognised when delimited — inside backticks, or after the
    // playbook's own stamp prefixes ("Playbook (defaults): <path> — …", "(layout: <path>/patterns/…")
    const toks = new Set<string>();
    for (const m of l.matchAll(/`([^`]*)`/g)) { const t = m[1].match(new RegExp(String.raw`(?:^|\s)(${START}.*?${esc})(?![A-Za-z0-9_.-])`)); if (t) toks.add(t[1]); }
    for (const m of l.matchAll(new RegExp(String.raw`(?:Playbook \(defaults\):|\(layout:|Playbook:|playbook:)\s+(${START}[^\`]*?${esc})(?![A-Za-z0-9_.-])`, "g"))) toks.add(m[1]);
    for (const m of l.matchAll(pointerRe(name))) if (![...toks].some((t) => t.endsWith(m[0]) && t !== m[0])) toks.add(m[0]);
    for (const tok of toks) {
      const cands = [resolveToken(tok, fileDir), ...(tok.startsWith(".") && projRoot ? [resolveToken(tok, projRoot)] : [])];
      const states = cands.map(judge);
      const k = Math.max(0, (["ok", "ok-symlink", "other"] as PtrState[]).map((x) => states.indexOf(x)).find((i) => i >= 0) ?? 0);
      out.push({ line: i + 1, text: tok, state: states[k], resolved: cands[k] });
    }
  });
  return out;
}

const CANDIDATE = /^(CLAUDE\.md|agent\/[^/]+\.md|agent\/tools\/[^/]+|tools\/[^/]+|bin\/[^/]+)$/;
/** Files that may hold pointers: tracked (git) or present (no git), small text only. */
async function candidateFiles(p: string): Promise<string[]> {
  let rel: string[] | null = null;
  if (existsSync(join(p, ".git"))) {
    const r = await git(p, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "CLAUDE.md", "agent", "tools", "bin"); // QC-06: freshly stamped files too
    if (r.code === 0) rel = r.out.split("\0").filter(Boolean);
    else console.error(`playbook: git did not list the files of ${p} (exit ${r.code}): the folder itself is read`); // never "no pointers" because git did not answer
  }
  if (!rel) {
    rel = [];
    if (existsSync(join(p, "CLAUDE.md"))) rel.push("CLAUDE.md");
    for (const d of ["agent", "agent/tools", "tools", "bin"]) { try { for (const n of readdirSync(join(p, d))) rel.push(`${d}/${n}`); } catch {} }
  }
  return rel.filter((f) => CANDIDATE.test(f)).filter((f) => { try { const s = statSync(join(p, f)); return s.isFile() && s.size <= 256 * 1024; } catch { return false; } });
}

/** D112: an APAD program folder or a playbook carries pointer-like paths as its own test data and documentation;
 *  its playbook is its own (a submodule), so it is neither reported nor rewritten. */
export const holdsOwnPointers = (p: string) => (existsSync(join(p, "server", "main.ts")) && existsSync(join(p, "PROGRAM.files"))) || isPlaybookAt(p);
export interface ProjectPointers { name: string; path: string; pointers: Pointer[] }
export async function scanPointers(cfg: Config, pb = playbookDir()): Promise<ProjectPointers[]> {
  const out: ProjectPointers[] = [];
  for (const pr of managedProjects(cfg)) {
    if (holdsOwnPointers(pr.path)) continue; // D112
    const pointers: Pointer[] = [];
    for (const f of await candidateFiles(pr.path)) {
      let text: string;
      try { text = readFileSync(join(pr.path, f), "utf8"); } catch { continue; }
      if (text.includes("\0")) continue;
      for (const x of scanText(text, dirname(join(pr.path, f)), pb, pr.path)) pointers.push({ file: f, ...x });
    }
    if (pointers.length) out.push({ name: pr.name, path: pr.path, pointers });
  }
  return out;
}

/** Stale pointers in the user's global Claude config, one entry a line: reported here; a press changes them (server/instructions.ts). `hash`: of the file these were found in. */
export function globalPointers(cfg: Config, pb = playbookDir()) {
  const f = join(cfg.configDir || process.env.CLAUDE_CONFIG_DIR || join(HOME(), ".claude"), "CLAUDE.md");
  type G = { line: number; text: string; fix: string; target: string };
  let bytes: Buffer; try { bytes = readFileSync(f); } catch { return { file: f, hash: "", stale: [] as G[], other: [] as G[] }; }
  const text = bytes.toString("utf8"), lines = text.split("\n"), found = scanText(text, dirname(f), pb), to = preferredPath(pb);
  // only the whole path: one that is the beginning or the end of a longer one there is another path
  const whole = (tok: string) => new RegExp(String.raw`(?<![^\s\`'"(<\[{=:])${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_.-])`, "g");
  const of = (st: PtrState): G[] => [...new Set(found.filter((p) => p.state === st).map((p) => p.line))].map((n) => { const ps = found.filter((p) => p.state === st && p.line === n), l = lines[n - 1];
    return { line: n, text: l, fix: ps.reduce((t, p) => t.replace(whole(p.text), () => to), l), target: ps[0].resolved }; });
  return { file: f, hash: hashOf(bytes), stale: of("stale"), other: of("other") };
}

// ---------------- repoint ----------------
export interface RepointFile { project: string; file: string; changes: { line: number; from: string; to: string }[]; status: "changed" | "would-change" | "skipped"; reason?: string }
export interface RepointResult { files: RepointFile[]; commits: { project: string; commit: string }[]; global: ReturnType<typeof globalPointers> }

function rewrite(text: string, fileDir: string, pb: string, projRoot: string, which: PtrState[]) {
  const to = preferredPath(pb), changes: RepointFile["changes"] = [];
  const stale = new Set(scanText(text, fileDir, pb, projRoot).filter((p) => which.includes(p.state)).map((p) => `${p.line}\0${p.text}`));
  const lines = text.split("\n").map((l, i) => {
    let out = l;
    for (const key of stale) {
      const [ln, tok] = key.split("\0");
      if (Number(ln) !== i + 1) continue;
      out = out.split(tok).join(to);
      changes.push({ line: i + 1, from: tok, to });
    }
    return out;
  });
  return { text: lines.join("\n"), changes, staleLines: [...new Set([...stale].map((k) => Number(k.split("\0")[0])))].map((n) => text.split("\n")[n - 1]) };
}

/** Rewrite stale pointers to the current location. In a git repo commit ONLY those files, built from
 *  HEAD's content (a temporary index), so other staged/unstaged work is never swept in; a file whose
 *  pointer lines carry uncommitted edits (or that has staged changes) is skipped. Idempotent. */
export async function repoint(cfg: Config, dryRun: boolean, pb = playbookDir(), adopt = false): Promise<RepointResult> {
  // adopt (QH-02, explicit opt-in): also switch pointers that name another APAD folder's (valid) playbook
  const which: PtrState[] = adopt ? ["stale", "other"] : ["stale"];
  const res: RepointResult = { files: [], commits: [], global: globalPointers(cfg, pb) };
  for (const pr of await scanPointers(cfg, pb)) {
    const files = [...new Set(pr.pointers.filter((p) => which.includes(p.state)).map((p) => p.file))];
    if (!files.length) continue;
    const isGit = existsSync(join(pr.path, ".git"));
    // QC-04: predict the identity skip in dry runs too
    const hasId = !isGit || await hasIdentity(pr.path);
    const toCommit: { file: string; blob: string; mode: string; abs: string; text: string }[] = [];
    for (const f of files) {
      const abs = join(pr.path, f), dir = dirname(abs);
      const work = readFileSync(abs, "utf8");
      const w = rewrite(work, dir, pb, pr.path, which);
      const entry: RepointFile = { project: pr.name, file: f, changes: w.changes, status: dryRun ? "would-change" : "changed" };
      res.files.push(entry);
      const ls0 = isGit ? await git(pr.path, "ls-files", "--error-unmatch", "--", f) : null, tracked = ls0?.code === 0;
      if (ls0 && ls0.code !== 0 && ls0.code !== 1) { entry.status = "skipped"; entry.reason = "git did not answer for this project just now — try again"; continue; } // 1 = untracked; else unknown: never edited on a guess
      if (isGit && !tracked) { entry.reason = "untracked file — edited in place, nothing to commit"; if (!dryRun) writeOver(abs, w.text); continue; } // QC-06
      if (isGit) {
        if (!hasId) { entry.status = "skipped"; entry.reason = "no git name/e-mail in this repo — set one in APAD menu → Check APAD"; continue; }
        const head = await git(pr.path, "show", `HEAD:${f}`);
        const staged = await git(pr.path, "diff", "--cached", "--quiet", "--", f);
        if (head.code !== 0) { entry.status = "skipped"; entry.reason = "added but not committed yet"; continue; }
        if (staged.code !== 0) { entry.status = "skipped"; entry.reason = "has staged changes"; continue; }
        const h = rewrite(head.out, dir, pb, pr.path, which);
        if (h.staleLines.join("\n") !== w.staleLines.join("\n")) { entry.status = "skipped"; entry.reason = "uncommitted edits on the pointer lines"; continue; }
        if (dryRun) continue;
        const ls = await git(pr.path, "ls-files", "-s", "--", f);
        const mode = ls.out.split(/\s/)[0] || "100644";
        const blob = (await sh(inFolder("git", await guardFor(pr.path, "outside"), pr.path, ["hash-object", "-w", "--stdin"]), { input: h.text })).out.trim();
        toCommit.push({ file: f, blob, mode, abs, text: w.text }); // working file written only once the commit exists
        continue;
      }
      if (!dryRun) writeOver(abs, w.text);
    }
    if (isGit && toCommit.length && !dryRun) {
      const idx = join(tmpdir(), `apad-repoint-${process.pid}-${Date.now()}.idx`); // throwaway index: HEAD + our files only
      const env = { GIT_INDEX_FILE: idx };
      const guard = await guardFor(pr.path, "outside"), g = (...a: string[]) => sh(inFolder("git", guard, pr.path, a), { env, timeout: limit(10000) });
      const head = (await git(pr.path, "rev-parse", "HEAD")).out.trim();
      await g("read-tree", "HEAD");
      for (const c of toCommit) await g("update-index", "--cacheinfo", `${c.mode},${c.blob},${c.file}`);
      const tree = (await g("write-tree")).out.trim();
      const msg = `chore: repoint playbook path to ${preferredPath(pb)}\n\nUpdated by APAD's playbook repoint (only these files): ${toCommit.map((c) => c.file).join(", ")}`;
      const ct = await sh(inFolder("git", guard, pr.path, ["commit-tree", tree, "-p", head, "-m", msg]));
      const commit = ct.out.trim();
      const upd = commit ? await git(pr.path, "update-ref", "-m", "apad playbook repoint", "HEAD", commit, head)
        : { code: 1, out: "", err: /identity|tell me who you are/i.test(ct.err) ? "no git name/e-mail configured — set one in APAD menu → Check APAD" : ct.err };
      rmSync(idx, { force: true });
      if (upd.code === 0) {
        // the real index follows for exactly these paths (they had no staged changes)
        for (const c of toCommit) { await git(pr.path, "update-index", "--cacheinfo", `${c.mode},${c.blob},${c.file}`); writeOver(c.abs, c.text); }
        res.commits.push({ project: pr.name, commit: commit.slice(0, 9) });
      } else for (const f of res.files) if (f.project === pr.name && toCommit.some((c) => c.file === f.file)) { f.status = "skipped"; f.reason = "commit failed: " + upd.err.trim().split("\n")[0]; }
    }
  }
  return res;
}

const writeOver = (abs: string, text: string) => writeAtomic(abs, text, statSync(abs).mode & 0o7777);

// ---------------- playbook git state ----------------
export interface PlaybookState { path: string; present: boolean; identity: boolean | null; branch: string | null; dirty: number; ahead: number | null; behind: number | null; offline: boolean; state: "missing" | "no-git" | "clean" | "uncommitted" | "unpushed" | "behind"; fetchedAt?: number | null;
  /** D110: GitHub's history is not this copy's (the repository moved); `ahead` counts only the commits made here since */
  moved?: boolean; remote?: string; fetchError?: string | null }
let lastFetch: number | null = null, lastFetchError: string | null = null;
/** D110: the upstream tip from before the playbook's repository moved; the commits after it are this copy's own work */
export const MOVED_BASE = "refs/apad/moved-from";
const GH_URL = /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}?)(\.git)?\/?$/i;
/** D110: the playbook's origin as the program's move map (`server/moved.json`, D102) sends it, in the same form
 *  (https or ssh, `.git` or not); null = not a GitHub address, or it did not move. */
export function movedRemote(url: string, dir = APAD_DIR): string | null {
  const m = url.trim().match(GH_URL); if (!m) return null;
  const to = movedTo(m[2], dir);
  return to.toLowerCase() === m[2].toLowerCase() ? null : `${m[1]}${to}${m[3] ?? ""}`;
}
/** D110: origin set to `url`; the upstream tip it had is kept as MOVED_BASE (the first one, if it moves again). */
export async function markMoved(pb: string, url: string): Promise<boolean> {
  const up = (await git(pb, "rev-parse", "--verify", "-q", "@{u}")).out.trim();
  if (up && (await git(pb, "rev-parse", "--verify", "-q", MOVED_BASE)).code !== 0 && (await git(pb, "update-ref", MOVED_BASE, up)).code !== 0) return false;
  return (await git(pb, "remote", "set-url", "origin", url)).code === 0;
}
async function followMove(pb: string) {
  const url = (await git(pb, "remote", "get-url", "origin")).out.trim(), to = url ? movedRemote(url) : null;
  if (to && await markMoved(pb, to)) console.log(`playbook: its repository moved; origin is now ${to}`);
}
const noUserinfo = (u: string) => u.replace(/^([a-z+]+:\/\/)[^@/]*@/i, "$1");
/** git can commit here: user.name + user.email from config, or the GIT_AUTHOR/COMMITTER env variables. */
export async function hasIdentity(dir: string) {
  const e = process.env;
  const email = (await git(dir, "config", "--get", "user.email")).out.trim() || (e.GIT_AUTHOR_EMAIL && e.GIT_COMMITTER_EMAIL);
  const name = (await git(dir, "config", "--get", "user.name")).out.trim() || (e.GIT_AUTHOR_NAME && e.GIT_COMMITTER_NAME);
  return !!email && !!name;
}
export async function playbookState(fetch: boolean, pb = playbookDir()): Promise<PlaybookState> {
  const s: PlaybookState = { path: pb, present: false, identity: null, branch: null, dirty: 0, ahead: null, behind: null, offline: false, state: "missing" };
  if (!existsSync(join(pb, "README.md")) && !existsSync(join(pb, "bin", "new-project"))) return s;
  s.present = true;
  if (!existsSync(join(pb, ".git"))) { s.state = "no-git"; return s; } // QC-09: a plain copy, not a repository
  s.branch = (await git(pb, "rev-parse", "--abbrev-ref", "HEAD")).out.trim() || null;
  // commits need user.name + user.email (repo or global); the sync session must not improvise one
  s.identity = await hasIdentity(pb);
  s.dirty = (await git(pb, "status", "--porcelain")).out.split("\n").filter(Boolean).length;
  if (fetch) {
    await followMove(pb); // D110: before the fetch, so a moved repository is asked at its new address
    // D84: a background fetch never opens a window: no credential prompt (Git Credential Manager on Windows answers a
    // private or missing repository with its sign-in window), no askpass program, ssh that never asks
    const f = await sh(["git", "-c", "credential.interactive=never", "-c", "core.askPass=", "-C", pb, "fetch", "--quiet"], { timeout: limit(6000), env: checkEnv() }); s.offline = f.code !== 0;
    if (!s.offline) { lastFetch = Date.now(); lastFetchError = null; } else lastFetchError = (f.err || f.out).trim().split("\n").find((l) => /\S/.test(l))?.slice(0, 200) ?? "git gave no reason";
  }
  s.fetchedAt = lastFetch; // ahead/behind are relative to the last successful fetch (QC-02: shown as "as of")
  s.fetchError = lastFetchError; s.remote = noUserinfo((await git(pb, "remote", "get-url", "origin")).out.trim()) || undefined;
  const c = await git(pb, "rev-list", "--left-right", "--count", "HEAD...@{u}");
  if (c.code === 0) { const [a, b] = c.out.trim().split(/\s+/).map(Number); s.ahead = a; s.behind = b; }
  // D110: after a move, the copy's history is not GitHub's: only the commits after the old tip are its own work
  const base = (await git(pb, "rev-parse", "--verify", "-q", MOVED_BASE)).out.trim();
  if (base && c.code === 0) {
    if ((await git(pb, "merge-base", "--is-ancestor", base, "HEAD")).code !== 0) await git(pb, "update-ref", "-d", MOVED_BASE); // on the new history: done
    else if ((await git(pb, "merge-base", "HEAD", "@{u}")).code !== 0) { s.moved = true; s.ahead = Number((await git(pb, "rev-list", "--count", `${base}..HEAD`)).out.trim()) || 0; }
  }
  s.state = s.dirty ? "uncommitted" : s.ahead ? "unpushed" : s.behind ? "behind" : "clean";
  return s;
}

/** D75 R8 "auto-updated": a playbook that is only behind (no uncommitted change, no local commit) is fast-forwarded
 *  to its upstream by APAD itself. Anything local → never touched; `why` says plainly why (the sync session handles it).
 *  null = nothing to do (not behind, no upstream, a plain copy). */
// D108: one git step at a time in the playbook — the scan's update and the user's button never run at once
let pbLock: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> { const r = pbLock.then(f, f); pbLock = r.catch(() => {}); return r; }
const backupName = () => `refs/apad/backup/${new Date().toISOString().replace(/[-:]/g, "").replace(/\.(\d+)Z$/, "$1")}-${Math.random().toString(36).slice(2, 6)}`;

export function autoUpdate(st: PlaybookState, busy = false): Promise<{ updated: string } | { why: string } | null> { return serial(() => autoUpdateNow(st, busy)); }
async function autoUpdateNow(st: PlaybookState, busy: boolean): Promise<{ updated: string } | { why: string } | null> {
  if (!st.present || st.state === "missing" || st.state === "no-git") return null;
  const taken = busy ? null : await dropTaken(st); if (taken) return taken;
  if (!st.behind) return null;
  const n = `GitHub has ${st.behind === 1 ? "a newer version" : `${st.behind} newer versions`} of the playbook`;
  if (st.dirty) return { why: `${n}, not brought in by itself because of your ${st.dirty} unsaved change${st.dirty === 1 ? "" : "s"} here` };
  if (st.moved && !st.ahead && !busy) { // D110: nothing of this copy's own: it becomes GitHub's (no commit made, so no git identity needed)
    const h = (await git(st.path, "rev-parse", "HEAD")).out.trim(); if (!h || (await git(st.path, "update-ref", backupName(), h)).code !== 0) return { why: `${n}, not brought in: git could not keep a copy of the current state, so nothing was changed` };
    const r = await git(st.path, "reset", "--keep", "--quiet", "@{u}");
    if (r.code !== 0) return { why: `${n}, not brought in: ${firstLine(r)}` };
    await git(st.path, "update-ref", "-d", MOVED_BASE);
    return { updated: (await git(st.path, "log", "-1", "--format=%h %s")).out.trim() || "the newest version" };
  }
  if (st.ahead || st.moved) {
    // D108: local commits are put back on top of the newer versions by themselves when that works without a clash;
    // D110: a copy whose repository moved takes the new history the same way (its own commits, if any, on top)
    if (busy) return { why: `${n}, brought in after the playbook session ends${st.ahead ? ` (your ${st.ahead} change${st.ahead === 1 ? "" : "s"} saved here but not shared yet kept)` : ""}` };
    const c = await combineNow(st, false);
    return c.ok ? { updated: c.to } : { why: `${n}, not brought in: ${c.why}` };
  }
  const m = await git(st.path, "merge", "--ff-only", "--quiet", "@{u}");
  if (m.code !== 0) return { why: `${n} on GitHub not taken automatically: ${(m.err || m.out).trim().split("\n")[0].slice(0, 160) || "git could not fast-forward"}` };
  return { updated: (await git(st.path, "log", "-1", "--format=%h %s")).out.trim() || "the newest version" };
}

/** D108, D145: a suggestion that was taken is known by what it holds, not by its commit (it is another one there): when
 *  GitHub's version already holds every local change, also with more on top, the branch becomes GitHub's. The commits
 *  stay under refs/apad/taken/<UTC time>. Only on a clean tree; null = nothing was taken, nothing moved. */
async function dropTaken(st: PlaybookState): Promise<{ updated: string } | null> {
  if (!st.ahead || st.dirty || st.moved) return null;
  const G = async (...a: string[]) => { const r = await git(st.path, ...a); return r.code === 0 ? r.out.trim() : ""; };
  const head = await G("rev-parse", "HEAD"), up = await G("rev-parse", "@{u}"), tree = up && await G("rev-parse", `${up}^{tree}`); if (!head || !tree) return null;
  if (await G("rev-parse", `${head}^{tree}`) !== tree && (await G("merge-tree", "--write-tree", up, head)).split("\n")[0] !== tree) return null; // git before 2.38 has no such merge-tree: only an equal tree counts there
  const kept = `refs/apad/taken/${new Date().toISOString().replace(/[-:.]/g, "")}`; if ((await git(st.path, "update-ref", kept, head, "")).code !== 0) return null;
  if ((await git(st.path, "reset", "--keep", "--quiet", up)).code !== 0) { if (await G("rev-parse", "HEAD") === head) await git(st.path, "update-ref", "-d", kept, head); return null; } // the branch holds them still: the next look would keep them once more
  return { updated: `${await G("log", "-1", "--format=%h %s")}; your local changes are now on GitHub` };
}

/** `sync`: the Playbook sync puts it right: it is told of the unfinished step, the clash and the work set aside (playbookLeft) */
type Combined = { ok: true; to: string } | { ok: false; why: string; sync?: true };
const ASIDE = "APAD: before bringing in newer versions", MID = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD"];
/** What an earlier step left in the playbook: git in the middle of something, or uncommitted work that APAD set aside and could not bring back. */
export async function playbookLeft(pb = playbookDir()): Promise<{ mid: boolean; aside: boolean }> {
  const G = async (...a: string[]) => (await sh(["git", "-C", pb, ...a], { timeout: limit(10000), env: { LC_ALL: "C" } })).out.trim(), gd = await G("rev-parse", "--absolute-git-dir"); // APAD's own repository, as in combine
  return { mid: !!gd && MID.some((f) => existsSync(join(gd, f))), aside: (await G("stash", "list")).includes(ASIDE) };
}
/** The same for the Playbook sync's first message. */
export const leftWords = (l: { mid: boolean; aside: boolean }) => (l.mid ? " Git is in the middle of an unfinished step in the playbook (a rebase, merge or cherry-pick): look at it with git status first, tell the user what it is, and finish or end it with them before anything else." : "")
  + (l.aside ? ` Uncommitted work from before is still set aside in git's stash ("${ASIDE}"), as it clashed: bring it back with the user, and drop nothing.` : "");
/** Does the playbook hold what the Playbook sync has to put right with the user: lessons not saved, not shared or to be combined, or something left over? */
export const needsSync = async (st: PlaybookState) => st.present && st.state !== "no-git" && (!!st.dirty || !!st.ahead || Object.values(await playbookLeft(st.path)).some(Boolean));

/** D108 (a): the newer versions from GitHub, with the playbook's own local changes put back on top of them (rebase, never a
 *  merge commit). Before anything moves, the current commit (and, with `uncommitted`, the uncommitted work as a stash
 *  commit) is kept under refs/apad/backup/; a clash leaves everything exactly as it was. Commits whose changes GitHub
 *  already has are dropped (git drops a commit that becomes empty; a branch whose whole difference is gone goes back to
 *  GitHub's). No model, no network (it uses the last fetch). */
export function combine(st: PlaybookState, uncommitted: boolean): Promise<Combined> { return serial(() => combineNow(st, uncommitted)); }
async function combineNow(st: PlaybookState, uncommitted: boolean): Promise<Combined> {
  const pb = st.path, G = (...a: string[]) => sh(["git", "-C", pb, ...a], { timeout: limit(180000), env: { GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true", LC_ALL: "C" } });
  if (!st.present || st.state === "no-git" || st.behind === null) return { ok: false, why: "the playbook has no GitHub version to combine with" };
  if (st.dirty && !uncommitted) return { ok: false, why: `the playbook has ${st.dirty} uncommitted change${st.dirty === 1 ? "" : "s"}` };
  if (st.identity === false) return { ok: false, why: "combining needs a name and e-mail for git (APAD menu → Check APAD → Set name + e-mail)" };
  const gd = (await G("rev-parse", "--absolute-git-dir")).out.trim();
  if (!gd || MID.some((f) => existsSync(join(gd, f)))) { const op = gitOperation(pb); return { ok: false, why: op ? halfDone(op) : "a step in its history was started and not finished", sync: true }; }
  const head = (await G("rev-parse", "HEAD")).out.trim(), bk = backupName();
  if (!head || (await G("update-ref", bk, head, "")).code !== 0) return { ok: false, why: "git could not keep a copy of the current state, so nothing was changed" };
  let stashed = false;
  if (st.dirty) {
    const s = await G("stash", "push", "--include-untracked", "--quiet", "-m", ASIDE);
    if (s.code !== 0) return { ok: false, why: `git could not set the uncommitted changes aside (${firstLine(s)}); nothing was changed` };
    stashed = true; const w = (await G("rev-parse", "stash@{0}")).out.trim(); if (w) await G("update-ref", `${bk}-work`, w);
  }
  const KEPT = `your uncommitted work is kept in git's stash and in ${bk.replace("refs/", "")}-work`;
  // the uncommitted work back: applied, and dropped from the stash only once it is fully back. A failed apply may have
  // written the stash's untracked files already; back to the commit from before, those copies removed (the stash still
  // holds them), and applied again there, where it fits as it did.
  const restore = async (): Promise<boolean> => {
    if ((await G("stash", "apply", "--quiet", "stash@{0}")).code === 0) { await G("stash", "drop", "--quiet", "stash@{0}"); return true; }
    await G("reset", "--hard", "--quiet", head);
    const untracked = (await G("ls-tree", "-r", "-z", "--name-only", "stash@{0}^3")).out.split("\0").filter(Boolean);
    for (const f of untracked) { try { rmSync(join(pb, ...f.split("/")), { force: true }); } catch {} }
    if ((await G("stash", "apply", "--quiet", "stash@{0}")).code === 0) { await G("stash", "drop", "--quiet", "stash@{0}"); }
    return false;
  };
  // GitHub's version already holds every local change (a suggestion squash-merged, then perhaps more on top): replaying
  // the original commits would clash with their merged copy, so the branch simply becomes GitHub's (git ≥ 2.38 can tell)
  // D110: a moved repository's new history shares no commit with this copy: only the commits after the old tip are replayed
  const base = st.moved ? (await G("rev-parse", "--verify", "-q", MOVED_BASE)).out.trim() : "";
  const upTree = (await G("rev-parse", "@{u}^{tree}")).out.trim(), mt = base ? null : await G("merge-tree", "--write-tree", "@{u}", "HEAD");
  const contained = (await G("diff", "--quiet", "@{u}", "HEAD")).code === 0 || (base ? (await G("rev-list", "--count", `${base}..HEAD`)).out.trim() === "0"
    : mt!.code === 0 && !!upTree && mt!.out.trim().split("\n")[0] === upTree);
  const rb = contained ? await G("reset", "--keep", "--quiet", "@{u}") : base ? await G("rebase", "--quiet", "--onto", "@{u}", base) : await G("rebase", "--quiet", "@{u}");
  if (rb.code !== 0) {
    await G("rebase", "--abort");
    if ((await G("rev-parse", "HEAD")).out.trim() !== head) await G("reset", "--hard", "--quiet", head); // an abort that could not finish
    if (stashed && !(await restore()) && (await G("stash", "list")).out.includes(ASIDE)) return { ok: false, why: `your local changes clash with the newer versions; ${KEPT}`, sync: true };
    return { ok: false, why: "your local changes clash with the newer versions (everything kept as it was)", sync: true };
  }
  if (stashed && !(await restore())) {
    const left = (await G("stash", "list")).out.includes(ASIDE);
    return { ok: false, why: left ? `your uncommitted changes clash with the newer versions; ${KEPT}` : "your uncommitted changes clash with the newer versions (everything kept as it was)", sync: true };
  }
  if (!contained && !stashed && (await G("diff", "--quiet", "@{u}", "HEAD")).code === 0) await G("reset", "--keep", "--quiet", "@{u}");
  if (base) await G("update-ref", "-d", MOVED_BASE);
  await pruneBackups(pb);
  const left = Number((await G("rev-list", "--count", "@{u}..HEAD")).out.trim()) || 0;
  const to = "the newest version from GitHub";
  const kept = [left ? `your ${left} change${left === 1 ? "" : "s"} saved here but not shared yet` : "", stashed ? "your unsaved changes" : ""].filter(Boolean).join(" and ");
  return { ok: true, to: kept ? `${to}; ${kept} kept on top` : to };
}
const firstLine = (r: { out: string; err: string }) => ((r.err || r.out).trim().split("\n")[0] || "no reason given").slice(0, 160);
/** The 20 newest backups stay. */
async function pruneBackups(pb: string) {
  const refs = (await sh(["git", "-C", pb, "for-each-ref", "--format=%(refname)", "refs/apad/backup/"], { timeout: limit(10000) })).out.split("\n").filter(Boolean).sort();
  const keep = new Set(refs.map((r) => r.replace(/-work$/, "")).filter((v, i, a) => a.indexOf(v) === i).slice(-20));
  for (const r of refs) if (!keep.has(r.replace(/-work$/, ""))) await sh(["git", "-C", pb, "update-ref", "-d", r], { timeout: limit(10000) });
}

// ---------------- harvest: change detection + markers ----------------
const BRAIN = ["agent/LEARNINGS.md", "agent/RULES.md", "agent/TOOLS.md", "agent/KNOWN_ISSUES.md"];
export interface SyncState { lastRun: number | null; lastAuto: number | null; projects: Record<string, { fp: string; at: number }>; pending?: Record<string, { at: number; projects: Record<string, string>; dir?: string }> }
export const syncFile = (state: string) => join(state, "playbook-sync.json");
export function loadSync(state: string): SyncState {
  try { const j = JSON.parse(readFileSync(syncFile(state), "utf8")); return { lastRun: j.lastRun ?? null, lastAuto: j.lastAuto ?? null, projects: j.projects ?? {}, pending: j.pending ?? {} }; }
  catch { return { lastRun: null, lastAuto: null, projects: {}, pending: {} }; }
}
export function saveSync(state: string, s: SyncState) {
  checkWrite(state, "playbook sync record");
  mkdirSync(state, { recursive: true });
  writeAtomic(syncFile(state), JSON.stringify(s, null, 1));
}

function brainFiles(p: string): string[] {
  const out = BRAIN.filter((f) => existsSync(join(p, f)));
  try { for (const n of readdirSync(join(p, "agent", "tasks"))) if (n.endsWith(".md")) out.push(`agent/tasks/${n}`); } catch {}
  return out;
}
/** Fingerprint of a project's learnings: newest brain-file mtime + HEAD commit (cheap, no model). */
export async function fingerprint(p: string): Promise<string | null> {
  if (!existsSync(join(p, "agent", "STATUS.md"))) return null; // not a brain-managed project
  let m = 0;
  for (const f of brainFiles(p)) { try { m = Math.max(m, statSync(join(p, f)).mtimeMs); } catch {} }
  const head = existsSync(join(p, ".git")) ? (await git(p, "rev-parse", "--short", "HEAD")).out.trim() : "";
  return `${Math.round(m)}:${head}`;
}
export async function changedProjects(cfg: Config, sync: SyncState) {
  const out: { name: string; path: string; fp: string; since: number | null }[] = [];
  for (const pr of managedProjects(cfg)) {
    const fp = await fingerprint(pr.path);
    if (fp && sync.projects[pr.path]?.fp !== fp) out.push({ ...pr, fp, since: sync.projects[pr.path]?.at ?? null });
  }
  return out;
}

/** Auto trigger rule: only in `auto` mode, only when something changed, at most once per minHours. */
export function autoDue(mode: string, minHours: number, changed: number, lastAuto: number | null, now: number) {
  return mode === "auto" && changed > 0 && (lastAuto === null || now - lastAuto >= minHours * 3600_000);
}

/** Digest the sync session reads: per changed project, its brain files and recent commit subjects. It lives in a
 *  private run folder of its own in the OS temp folder (D60: the session may not read PERSONAL/, so
 *  neither the digest nor its done file can be there); the folder goes when the run is done or expires. */
export async function writeDigest(_state: string, runId: string, changed: Awaited<ReturnType<typeof changedProjects>>, pb = playbookDir()) {
  const fs = require("node:fs");
  const dir: string = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), "apad-sync-"))); // real path: the session's rules name it exactly (Windows 8.3 names)
  try { fs.chmodSync(dir, 0o700); } catch {}
  const lines = [`# Playbook sync digest ${new Date().toISOString()}`, `Playbook: ${pb}`, `Projects with new learnings: ${changed.length}`, ""];
  for (const c of changed) {
    lines.push(`## ${c.name} — ${c.path}`, c.since ? `Last synced: ${new Date(c.since).toISOString()}` : "Never synced before.");
    for (const f of brainFiles(c.path)) {
      let m = 0; try { m = statSync(join(c.path, f)).mtimeMs; } catch {}
      if (!c.since || m > c.since) lines.push(`- read: ${join(c.path, f)}`);
    }
    if (existsSync(join(c.path, ".git"))) {
      const r = await git(c.path, "log", "--no-merges", "--format=%h %ad %s", "--date=short", "-n", "30", ...(c.since ? [`--since=@${Math.floor(c.since / 1000)}`] : []));
      const subj = r.out.trim().split("\n").filter(Boolean);
      if (subj.length) { lines.push("Recent commits:"); for (const s of subj) lines.push(`  ${s}`); }
    }
    lines.push("");
  }
  const f = join(dir, `${runId}.md`);
  writeFileSync(f, lines.join("\n"), { mode: 0o600 });
  return f;
}

// ---------------- stamp (R11: TypeScript, no bash — the templates/README.md contract, byte for byte) ----------------
const templateFiles = (tpl: string) => (readdirSync(tpl, { recursive: true }) as string[]).map(String).filter((f) => statSync(join(tpl, f)).isFile()).map((f) => f.split(sep).join("/"));
export interface WrongKind { path: string; want: "folder" | "file" }
/** Where the project has a file and the playbook needs a folder, or a folder named CLAUDE.md. `kind`: what lies there, as it is now unless told otherwise. */
function wrongKinds(files: string[], dir: string, kind = (rel: string) => { try { return statSync(join(dir, ...rel.split("/"))).isDirectory() ? "dir" : "file"; } catch { return null; } }): WrongKind[] {
  const dirs = new Set<string>(["agent", ...["tasks", "experiments", "ideas", "review"].map((d) => `agent/${d}`)]);
  for (const f of files) { const parts = f.split("/"); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/")); }
  return [...[...dirs].sort().filter((rel) => kind(rel) === "file").map((path) => ({ path, want: "folder" as const })), ...(files.includes("CLAUDE.md") && kind("CLAUDE.md") === "dir" ? [{ path: "CLAUDE.md", want: "file" as const }] : [])];
}
/** The same for a project that is to be brought in: in the folder, and in its last commit, as with other changes waiting it is the commit that is set up. */
export async function stampBlocked(pb: string, dir: string): Promise<WrongKind[]> {
  let files: string[]; try { files = templateFiles(join(pb, "templates", "project")); } catch { return []; } const here = wrongKinds(files, dir);
  const saved = existsSync(join(dir, ".git")) ? await git(dir, "ls-tree", "-r", "-t", "-z", "HEAD") : null, was = new Map((saved?.code === 0 ? saved.out.split("\0") : []).filter(Boolean).map((l) => { const [head, path] = l.split("\t"); return [path, head.includes(" tree ") ? "dir" : "file"] as const; }));
  return [...here, ...wrongKinds(files, dir, (rel) => was.get(rel) ?? null).filter((x) => !here.some((h) => h.path === x.path))];
}

/** What the playbook's bin/new-project does, on every system: agent/{tasks,experiments,ideas,review}; every file
 *  of templates/project/ written where nothing exists yet, {{PLAYBOOK}} → the playbook's path, {{TODAY}} → the
 *  date; `git init` unless asked not to (with the guardrails unless `guard` says no: D134), already a repo, or git is not installed (then a plain folder). */
export function stamp(pb: string, dir: string, withGit: boolean, adopt = false, guard = true): { ok: boolean; out: string; gitMissing?: boolean; linkOut?: string; wrongKind?: WrongKind; failAt?: { path: string; code: string } } {
  const tpl = join(pb, "templates", "project");
  if (!existsSync(tpl)) return { ok: false, out: `new-project: templates missing at ${tpl}` };
  if (adopt && !existsSync(dir)) return { ok: false, out: `new-project: --adopt needs an existing folder: ${dir}` };
  if (adopt) withGit = false; // contract step 4
  const fs = require("node:fs");
  const out: string[] = [];
  try {
    const files = templateFiles(tpl).sort((a, b) => (Buffer.compare(Buffer.from(join(tpl, a)), Buffer.from(join(tpl, b))))); // = sort -z of full paths
    // contract step 10, before anything is written
    for (const rel of [...["tasks", "experiments", "ideas", "review"].map((d) => `agent/${d}`), ...files]) {
      const via = leavesFolder(dir, rel);
      if (via) return { ok: false, out: `new-project: ${via} is a link that leads outside the folder; nothing written`, linkOut: via };
    }
    // QJ-08: a file where the stamp needs a folder (`agent`, `agent/tasks`, …), or a folder named CLAUDE.md: refused before
    // anything is written, with the path (the caller says it in plain words)
    const [wk] = wrongKinds(files, dir).filter((x) => adopt || x.want === "folder");
    if (wk) return { ok: false, out: `new-project: ${wk.path} is a ${wk.want === "folder" ? "file where a folder" : "folder where a file"} is needed; nothing written`, wrongKind: wk };
    // contract step 7 (adopt; after APAD's own refusals above, which name the path in plain words): a project already set up goes to the playbook's bin/update-project, the one owner of the
    // block merge for it (it takes no choice: a line the user edited stays theirs); its output and exit code are the run's
    const upd = join(pb, "bin", "update-project");
    if (adopt && existsSync(upd)) {
      const py = pythonArgv();
      if (py) {
        const run = (...a: string[]) => { const r = Bun.spawnSync([...py, upd, dir, ...a], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any); return { code: r.exitCode, out: (r.stdout.toString() + r.stderr.toString()).trim() }; };
        const chk = run("--check");
        if (chk.code !== 2) { const a = run("--apply"); return { ok: a.code === 0 || a.code === 1, out: ["new-project: this project is already set up with the playbook: bin/update-project updates it", a.out].filter(Boolean).join("\n") }; }
        if (!/not set up with the playbook/.test(chk.out)) return { ok: false, out: chk.out };
      } else if (setUpHint(dir)) return { ok: false, out: "new-project: --adopt needs a working Python (set PYTHON, or put python3 on PATH)" };
    }
    for (const d of ["tasks", "experiments", "ideas", "review"]) fs.mkdirSync(join(dir, "agent", d), { recursive: true });
    const d0 = new Date(), today = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, "0")}-${String(d0.getDate()).padStart(2, "0")}`;
    for (const rel of files) {
      const target = join(dir, ...rel.split("/"));
      // a CLAUDE.md that is a link to a file of the project (CLAUDE.md -> AGENTS.md): the file it names is merged, the link stays
      if (rel === "CLAUDE.md" && adopt && existsSync(target)) { out.push(`${mergeBlock(fs.realpathSync(target), join(tpl, "CLAUDE.md"), pb, today)} CLAUDE.md`); continue; }
      if (existsSync(target)) { out.push(`skip ${rel}`); continue; }
      fs.mkdirSync(dirname(target), { recursive: true });
      const c = fs.readFileSync(join(tpl, ...rel.split("/")), "utf8").replaceAll("{{PLAYBOOK}}", pb).replaceAll("{{TODAY}}", today);
      fs.writeFileSync(target, c); out.push(`new  ${rel}`);
    }
  } catch (e) {
    const er = e as NodeJS.ErrnoException, at = er.path ? relative(dir, er.path).split(sep).join("/") || "." : ".";
    return { ok: false, out: [...out, `new-project: ${er.message}`].join("\n"), failAt: { path: at, code: er.code ?? "" } };
  }
  let gitMissing = false;
  if (withGit && !existsSync(join(dir, ".git"))) { // a file there: a linked worktree or a submodule, whose history is elsewhere
    if (!Bun.which("git")) { gitMissing = true; out.push("git is not installed: a plain folder (no version history) — APAD menu → Check APAD shows how to add Git"); }
    else if (Bun.spawnSync(["git", "-C", dir, "init", "-q"], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any).exitCode === 0) {
      Bun.spawnSync(["git", "-C", dir, "symbolic-ref", "HEAD", "refs/heads/main"], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any); // whatever this git calls a first branch
      out.push(`git init (${basename(resolve(dir))})`);
      // contract step 4: the guardrails (D134), and a .gitignore; both only where the history begins here
      const gate = gateScript(pb), ignore = join(pb, "templates", "gitignore");
      if (guard && existsSync(gate)) { const r = Bun.spawnSync(gateCall([], dir, "install"), { stdout: "pipe", stderr: "pipe", env: { ...gitEnv(), GATE: gate }, windowsHide: true } as any); out.push((r.stdout.toString().trim() || r.stderr.toString().trim()).split("\n").pop()!); }
      if (existsSync(ignore) && !existsSync(join(dir, ".gitignore"))) { writeFileSync(join(dir, ".gitignore"), readFileSync(ignore)); out.push("new  .gitignore"); }
    }
  }
  // contract step 11, both modes: the playbook's own route-gate switches the routing hook on (git-ignored settings)
  const gate = join(pb, "bin", "route-gate");
  if (existsSync(gate)) {
    const py = pythonArgv();
    if (!py) out.push("route-gate: not switched on: it needs Python 3, which is not installed on this computer");
    else {
      const r = Bun.spawnSync([...py, gate, "--install", dir], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
      const said = (r.stdout.toString() + r.stderr.toString()).trim();
      if (said) out.push(said);
    }
  }
  return { ok: true, out: out.join("\n"), gitMissing };
}


/** templates/README.md contract steps 7-9 (adopt mode, CLAUDE.md existed): the playbook block replaces the old block
 *  lines (and the retired stamp lines) where the first of them stood, or goes after the last line; no other line
 *  changes; line ends and a missing final newline kept. Returns "merge" (file changed) or "skip". */
const RETIRED = ["Session start: read `agent/STATUS.md`, `agent/README.md`, `agent/TOOLS.md`, open `agent/tasks/*.md`.", "Reusable lessons (rules, workflows, tools another project could use) go to the playbook."];
function mergeBlock(file: string, tplFile: string, pb: string, today: string): "merge" | "skip" {
  const lines = (t: string) => { const p = t.split("\n"); if (t === "" || t.endsWith("\n")) p.pop(); return p; };
  const block: string[] = [], labels: string[] = [];
  for (const raw of lines(readFileSync(tplFile, "utf8")).slice(1)) {
    const l = raw.replace(/\r$/, ""); if (!l) continue;
    const f = l.split("{{PLAYBOOK}}").join(pb).split("{{TODAY}}").join(today);
    block.push(f); if (f.includes(":")) labels.push(f.slice(0, f.indexOf(":") + 1));
  }
  const isBlock = (l: string) => ["Playbook (defaults):", "Playbook state:", "Playbook missing:", ...labels].some((p) => l.startsWith(p))
    || RETIRED.includes(l);
  const cur = readFileSync(file, "utf8");
  const src = lines(cur), eol = src[0]?.endsWith("\r") ? "\r" : "", endnl = cur === "" || cur.endsWith("\n");
  const out: string[] = []; let placed = false, lastorig = false, fence = "";
  for (const line of src) {
    lastorig = false;
    const l = line.replace(/\r$/, ""), f = l.match(/^ {0,3}(```|~~~)/); // a fenced code block is the user's text: never merged into
    if (f) fence = !fence ? f[1] : f[1] === fence ? "" : fence;
    if (!fence && !f && isBlock(l)) { if (!placed) { out.push(...block.map((b) => b + eol)); placed = true; } continue; }
    out.push(line); lastorig = true;
  }
  if (!placed) { if (!endnl && out.length) out[out.length - 1] += eol; out.push(...block.map((b) => b + eol)); lastorig = false; }
  const text = out.map((l, i) => (i === out.length - 1 && !endnl && lastorig ? l : l + "\n")).join("");
  if (text === cur) return "skip";
  writeOver(file, text);
  return "merge";
}

// ---------------- add brain ----------------
export async function addBrain(projectDir: string, withGit: boolean, guard = true, pb = playbookDir()) {
  if (!existsSync(join(pb, "templates", "project"))) return { ok: false, out: playbookMissingMsg() };
  const r = stamp(pb, projectDir, withGit, false, guard);
  if (!r.ok) return { ok: r.ok, out: r.out };
  const ag = await import("./agents"); // D104: the role agents of the playbook the project now points at
  const ls = ag.agentsAfterStamp(projectDir, pb);
  if (ls.length) await ag.excludeAgents(projectDir).catch(() => null); // machine-local: the project's status stays clean
  return { ok: true, out: [r.out, ...ag.stampLines(ls)].filter(Boolean).join("\n") };
}

export const relTo = (from: string, p: string) => relative(from, p) || ".";

/** Sync completion: the session writes `<run folder>/<run>.done` with the Write tool (a path rule
 *  works with spaces in the path, unlike an exact Bash command); the server turns the fingerprints captured at its
 *  start into markers and removes the run folder. An older run without its own folder used `<state>/playbook-sync/`.
 *  Returns the runs applied. */
export function applyDone(state: string): string[] {
  const applied: string[] = [];
  let s: SyncState | null = null;
  const sync = () => (s ??= loadSync(state));
  let legacy: string[] = []; try { legacy = readdirSync(join(state, "playbook-sync")); } catch {}
  const runs = new Set([...legacy.map((n) => n.match(/^([0-9a-f]{8})\.done$/)?.[1]).filter(Boolean) as string[]]);
  let pend: SyncState["pending"] = {}; try { pend = JSON.parse(readFileSync(syncFile(state), "utf8")).pending ?? {}; } catch {}
  for (const [run, p] of Object.entries(pend ?? {})) if (p.dir && existsSync(join(p.dir, `${run}.done`))) runs.add(run);
  for (const run of runs) {
    const p = sync().pending?.[run]; if (!p) continue;
    const dir = p.dir;
    markRun(sync(), run);
    if (dir) removeRunDir(dir);
    applied.push(run);
  }
  if (applied.length) saveSync(state, sync());
  return applied;
}
/** Tests: remove the temp folder of every sync run still pending in the state folders below `root` (a server stopped
 *  mid-run leaves them; the product removes them when the run is done or expires). */
export function removePendingRunDirs(root: string) {
  const walk = (d: string) => { let names: string[] = []; try { names = readdirSync(d); } catch { return; }
    for (const n of names) { const p = join(d, n); if (n === "playbook-sync.json") { try { for (const r of Object.values(JSON.parse(readFileSync(p, "utf8")).pending ?? {}) as any[]) if (r?.dir) removeRunDir(r.dir); } catch {} } else { try { if (statSync(p).isDirectory() && !n.startsWith(".")) walk(p); } catch {} } } };
  walk(root);
}
/** A sync run's own temp folder goes (only ever one APAD made: `apad-sync-*` in the OS temp folder). */
export function removeRunDir(dir: string) {
  if (/^apad-sync-/.test(basename(dir)) && samePath(dirname(dir), (() => { try { return realpathSync.native(tmpdir()); } catch { return tmpdir(); } })())) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
}
export function markRun(s: SyncState, run: string) {
  const pend = s.pending![run];
  for (const [p, fp] of Object.entries(pend.projects)) s.projects[p] = { fp, at: pend.at };
  s.lastRun = Date.now(); delete s.pending![run];
  return Object.keys(pend.projects).length;
}

/** The hosted checks of the playbook's version `commit` on the main branch of its repository `url`, asked of GitHub: null = green;
 *  `bad`: they are not, and why; `unknown`: no answer that tells. A stand-in never gets the sign-in. */
export async function hostedChecks(url: string, commit: string): Promise<null | { bad: string } | { unknown: string }> {
  const link = parseRepoLink(url), name = `the playbook's version ${commit.slice(0, 7)}`;
  if ("error" in link) return { unknown: `the hosted checks of ${name} are not known: its repository is not on GitHub` };
  const au = signIn("", testSwitch("APAD_TEST_GITHUB_API") ? null : undefined), repo = `/repos/${link.owner}/${link.repo}`, not = (r: Answer) => ({ unknown: `the hosted checks of ${name} are not known: ${r.ok ? `GitHub answered ${r.status}` : r.why}` });
  const r = await api("GET", repo, au); if (!r.ok || r.status !== 200 || typeof r.json?.default_branch !== "string") return not(r); const branch = r.json.default_branch as string;
  const l = await api("GET", `${repo}/actions/runs?branch=${encodeURIComponent(branch)}&head_sha=${commit}&per_page=100`, au); if (!l.ok || l.status !== 200 || !Array.isArray(l.json?.workflow_runs)) return not(l);
  const latest = new Map<unknown, any>(); for (const x of l.json.workflow_runs) if (x?.head_sha === commit && x.event !== "pull_request" && !latest.has(x.workflow_id)) latest.set(x.workflow_id, x); // newest first
  if (!latest.size) return { bad: `${name} has no hosted check on ${branch}: push it there, or take a version that was checked` };
  const off = [...latest.values()].find((x) => x.status !== "completed" || x.conclusion !== "success"); if (!off) return null;
  return { bad: off.status !== "completed" ? `the hosted check of ${name} on ${branch} has not ended yet (${off.html_url})` : `the latest hosted check of ${name} on ${branch} is not green (${off.conclusion}, ${off.html_url})` };
}

/** Does what the developer wrote name this commit: its whole id, or its first 7 digits or more? */
export const namesCommit = (said: string, commit: string) => /^[0-9a-f]{7,64}$/.test(said) && commit.startsWith(said);

/** `apad playbook bump`: record the playbook submodule's current commit in the superproject with a
 *  path-limited commit (`.gitmodules ignore = all` makes plain `git add` a no-op → `add -f`). APAD's own checkout
 *  also takes the playbook's files into its test fixture. There the commit gate wants passed tests on this version first, whether
 *  a file of the fixture changed or not: everything then stays staged, so that the tests run on it, and the next bump commits it. A version whose hosted checks are not green is not taken;
 *  where GitHub gives no answer that is said, and it is. `unchecked`: the developer's own word for this one commit. */
export async function bump(pb = playbookDir(), unchecked = "") {
  const sup = dirname(pb), sub = pb.slice(sup.length + 1);
  const head = (await git(pb, "rev-parse", "HEAD")).out.trim();
  if (!head) return { ok: false, msg: `${pb} is not a git checkout` };
  if (unchecked && !namesCommit(unchecked, head)) return { ok: false, msg: `--unchecked names ${JSON.stringify(unchecked)}, but the playbook is at ${head}. Nothing was changed` };
  const rec = (await git(sup, "ls-tree", "HEAD", sub)).out.trim().split(/\s+/)[2] ?? "";
  if (!rec) return { ok: false, msg: `${sub} is not a submodule recorded in ${sup}` };
  // what is copied is the commit the pointer will name, never files somebody is still changing there
  const tmp = mkdtempSync(join(tmpdir(), "apad-bump-")), files = join(tmp, "files");
  try {
    for (const a of [["read-tree", head], ["checkout-index", "--all", `--prefix=${files.replace(/\\/g, "/")}/`]]) { const r = await sh(["git", "-C", pb, ...a], { env: { GIT_INDEX_FILE: join(tmp, "index") } }); if (r.code !== 0) return { ok: false, msg: `the playbook's version ${head.slice(0, 7)} could not be read: ${r.err.trim().split("\n")[0]}` }; }
    const own = gated(sup), fixture = join(sup, FIXTURE), roles = existsSync(join(sup, ".claude", "agents"));
    const mine = (await git(pb, "status", "--porcelain", "-z", "--untracked-files=all")).out.split("\0").filter(Boolean).map((l) => l.slice(3)).filter((f) => (existsSync(fixture) && inFixture(f)) || (roles && f.startsWith("agents/")));
    const leftOut = mine.length ? `; not taken: the playbook's changes that are not committed (${mine.slice(0, 3).join(", ")}${mine.length > 3 ? `, ${mine.length} in all` : ""})` : "";
    const fixtureStale = existsSync(fixture) && (fixtureDiff(files, fixture).length > 0 || !!(await git(sup, "status", "--porcelain", "--untracked-files=all", "--", FIXTURE)).out.trim());
    const staged = (await git(sup, "ls-files", "-s", "--", sub)).out.trim().split(/\s+/)[1] ?? rec; // a bump to another version that was refused can still stand there
    if (rec === head && staged === rec && !fixtureStale) return { ok: true, msg: `already current (${head.slice(0, 7)})${leftOut}` };
    if (!(await hasIdentity(sup))) return { ok: false, msg: `no git name/e-mail in ${sup} — set one in APAD menu → Check APAD, then try again (nothing was staged)` }; // QC-16
    const checks = rec !== head && (await git(pb, "ls-tree", head, "--", ".github/workflows")).out.trim() ? await hostedChecks((await git(pb, "remote", "get-url", "origin")).out.trim(), head) : null; // a playbook without workflows has none
    if (checks && "bad" in checks && !unchecked) return { ok: false, msg: `${checks.bad}. Nothing was changed; bump again once it is green. If you, the developer, decide to take this one version all the same, give bump the option --unchecked ${head}${leftOut}` };
    const warn = !checks ? "" : "bad" in checks ? `; WARNING: taken without green checks, as you said: ${checks.bad}` : `; WARNING: ${checks.unknown}`;
    const subj = (await git(pb, "log", "-1", "--format=%s")).out.trim();
    const a = await git(sup, "add", "-f", "--", sub);
    if (a.code !== 0) return { ok: false, msg: a.err.trim() };
    // D104: the generated agent types this repository tracks (APAD's own) follow the playbook in the same commit
    const ag = await import("./agents"), paths = [sub];
    const copied = fixtureStale ? copyFixture(files, fixture) : [];
    if (fixtureStale && (await git(sup, "add", "-A", "--", FIXTURE)).code === 0) paths.push(FIXTURE);
    if (roles) for (const l of ag.writeAgents(sup, pb, false, files).lines.filter((x) => x.act !== "yours" && x.act !== "skip")) if ((await git(sup, "add", "-A", "--", l.file)).code === 0) paths.push(l.file);
    // the file of a role that is gone, taken out by a bump that was refused then: staged, and no longer there to be listed
    if (roles) for (const f of (await git(sup, "diff", "--cached", "--name-only", "--no-renames", "--diff-filter=D", "-z", "--", ".claude/agents")).out.split("\0").filter(Boolean)) if (!paths.includes(f) && ag.markerHash((await git(sup, "show", `HEAD:${f}`)).out) !== null) paths.push(f);
    if (rec === head && (await git(sup, "diff", "--cached", "--quiet", "HEAD", "--", ...paths)).code === 0) return { ok: true, msg: `already current (${head.slice(0, 7)}); what was staged for another version is taken back${leftOut}` };
    // D126: APAD's own commit gate wants a run on this version first. On a topic branch it comes with the landing, so the commit is
    // a `wip:` one; main takes none, and on no branch (a detached HEAD) nothing lands: there the tests come first
    const on = (await git(sup, "symbolic-ref", "-q", "--short", "HEAD")).out.trim(), kind = own && on && !/^(main|master)$/.test(on) ? "wip" : "chore";
    const loose = own && !on ? "; this folder is on no branch: a commit made here is on none either, and is lost from sight once another version is checked out, unless you make a branch of it" : "";
    const c = await sh(["git", "-C", sup, "commit", "-q", "-m", `${kind}: bump playbook to ${head.slice(0, 7)} (${subj})`, "--", ...paths], { timeout: limit(15000), env: literalPaths(["commit"]) });
    const why = c.err.split("\n").find((l) => /Refused/.test(l))?.trim() || c.err.trim().split("\n")[0] || c.out.trim();
    if (c.code !== 0 && (fixtureStale || own)) return { ok: false, msg: `the pointer ${fixtureStale ? `and the test fixture (${copied.length} files copied now) are` : "is"} staged, not committed yet: ${why.replace(/\.$/, "")}. ${own && /CO13/.test(why) ? "Or stay here and run APAD's own tests: a pass counts for exactly these files. " : ""}Then bump again (in the portal: Save it)${loose}${leftOut}${warn}` };
    if (c.code !== 0) { await git(sup, "reset", "-q", "--", ...paths); return { ok: false, msg: `commit failed (pointer unstaged again): ${why}` }; }
    return { ok: true, msg: `bumped ${rec.slice(0, 7)} → ${head.slice(0, 7)} (${subj}); push when ready${loose}${leftOut}${warn}` };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** D60: the playbook repository this APAD uses gets APAD's leak guard as its git hooks (pre-commit: no
 *  personal file or secret staged; pre-push: none in the pushed commits) — so a lesson committed by ANY session there
 *  passes the same check. Only when the repository has no hooks path of its own; the nested playbook names APAD's
 *  hooks relatively (`../tools/githooks`: the pair moves together), another one absolutely. Returns the value in use. */
export async function ensureLeakHooks(pb = playbookDir()): Promise<string | null> {
  if (!existsSync(join(pb, ".git"))) return null;
  const cur = (await git(pb, "config", "--local", "--get", "core.hooksPath")).out.trim();
  if (cur) return cur;
  const hooks = join(APAD_DIR, "tools", "githooks");
  const nested = samePath(dirname(resolve(pb)), APAD_DIR);
  const value = nested ? "../tools/githooks" : hooks.split(sep).join("/");
  const r = await git(pb, "config", "--local", "core.hooksPath", value);
  return r.code === 0 ? value : null;
}

/** QC-15: the right remedy for a missing/empty playbook — a git clone vs a plain copy (USB). */
export function playbookMissingMsg(): string {
  const pb = playbookDir();
  const clone = existsSync(join(APAD_DIR, ".git"));
  let url = "";
  try { url = readFileSync(join(APAD_DIR, ".gitmodules"), "utf8").match(/url\s*=\s*(\S+)/)?.[1] ?? ""; } catch {}
  return clone
    ? `The playbook folder (${pb}) is missing or empty — APAD menu → Check APAD → Fix downloads it.`
    : `This APAD folder has no playbook (${pb}), so projects cannot be integrated here yet. Copy the agentic-pipeline-playbook folder of the APAD folder this one was copied from into this one (a copy of the whole folder carries it)${url ? ` (its source: ${url})` : ""}.`;
}

/** QC-07: the block "Add brain" offers to APPEND to an existing CLAUDE.md — the playbook stamp's own
 *  CLAUDE.md text (session-start line, playbook pointer, distil-lessons rule), read from bin/new-project. */
export function claudeMdBlock(pb = playbookDir()): string | null {
  // the stamp's single source of truth: templates/project/CLAUDE.md ({{PLAYBOOK}} placeholder); older playbooks carry it inline
  try {
    const t = readFileSync(join(pb, "templates", "project", "CLAUDE.md"), "utf8");
    return t.split("\n").filter((l) => !/^# CLAUDE\.md\s*$/.test(l)).join("\n").split("{{PLAYBOOK}}").join(pb).split("{{TODAY}}").join(new Date().toISOString().slice(0, 10)).trim();
  } catch {}
  let src = "";
  try { src = readFileSync(join(pb, "bin", "new-project"), "utf8"); } catch { return null; }
  const m = src.match(/put CLAUDE\.md <<T\n([\s\S]*?)\nT\n/);
  if (!m) return null;
  return m[1].split("\n").filter((l) => !/^# CLAUDE\.md\s*$/.test(l)).join("\n")
    .replace(/\\`/g, "`").replace(/\$pb/g, pb).replace(/\$\{pb\}/g, pb).trim();
}
