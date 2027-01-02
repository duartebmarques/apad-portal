// Projects (M2): list folders under the configured roots with cheap metadata.
// Branch comes from reading .git/HEAD (no process); "dirty" needs `git status`, which runs in the
// background (max 2 at once, 5 s timeout) and is cached — a listing never waits for git.
import { limit as maxTime } from "./testswitch";
import { badPathReason, inside, key, real, samePath } from "./paths";
import { existsSync, lstatSync, openSync, readFileSync, readSync, closeSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { Config } from "./config";
import { resolvePath } from "./config";
import { claudeDir } from "./usage";
import { inFolder, repoGuard } from "./gitsafe";
import { gitEnv } from "./integrate";
import { refusedOf, type Away, type Refused } from "./away";
import type { Guard } from "./projectupdate";
import { commonDir, findGitDir } from "./place";
import { copyOf } from "./safecopy";
import { run } from "./os";
import { lastRun } from "./projectgate";
import type { Colours, ProjectLooks } from "./projectlook";
import { shownTitle, type Mask } from "./hide";

export interface Project {
  name: string; path: string; root: string;
  git: { branch: string | null; dirty: boolean | null; /** the project's main branch is the one checked out */ main: boolean; /** D134: the newest recorded run of its self-test failed */ fails?: true } | null; // null = not a git repo; dirty null = unknown yet
  brain: boolean; // agent/STATUS.md
  claudeMd: boolean;
  /** D140: its colour, a number into HUES (projectlook.ts) */ colour: number;
  /** when it was used last (ms): the newest of APAD's own sessions there and of its conversations at Claude Code; null = never, or not known yet */ last: number | null;
  /** how many conversations Claude Code keeps of it, those of open sessions too; null = not counted yet */ conversations: number | null;
  /** D146: nobody answers its sessions' questions, until then (ms; null = until somebody ends it); null = somebody does */ away: Away | null;
  /** what of a session's questions is refused while that is so, of one started now */ refused: Refused;
  /** D146: whether it has the checks of risky steps, and why not */ guard: Guard | null;
}
/** What the list says beside git, all of it known already: `used` = when APAD's own sessions used each folder last, by its key(). */
export interface About { colours: Pick<Colours, "of">; looks: Pick<ProjectLooks, "of">; used: () => Map<string, number>; away?: (path: string) => Away | null; guard?: (p: { name: string; path: string }) => Guard | null; /** a session started now gets APAD's hook for Claude Code's own questions */ asks?: (path: string) => boolean }

const DIRTY_TTL = 25_000, FRESH_TTL = 5_000, GIT_TIMEOUT = 5_000, GIT_PARALLEL = 2;
/** Never looks into a repository inside the project (a submodule): git would start there by its settings (gitsafe). */
/** The mark for changes: a submodule at another version than recorded counts (git reads that without starting in it), unless
 *  the project ignores it (stillCounts); what is changed inside one does not, as git would have to go in for it. */
export const STATUS = ["status", "--porcelain=v2", "-z", "--ignore-submodules=dirty"];
type Run = (cmd: string[]) => Promise<string | null>;
/** Does an answer of STATUS hold a change that a plain `git status` would show? The option outranks a project's own
 *  `submodule.<name>.ignore = all`, so for a submodule that only differs from what is staged the value is taken as git takes
 *  it (2.55, submodule.c and submodule-config.c): the path gives the name in .gitmodules (the file, else the staged one,
 *  else the last commit's); then git's settings for that name, the last one said, over .gitmodules, over
 *  diff.ignoreSubmodules. A staged version always counts, as for git. What cannot be read counts as changed. `ask`: a git
 *  call in the folder, its answer one character per byte, so a name of any bytes is compared as it is; null = failed. */
export async function stillCounts(out: string, ask: Run): Promise<boolean> {
  const moved: string[] = [];
  for (const e of out.split("\0").filter(Boolean)) { const m = e.match(/^1 \.[MD] S\S* \d+ 160000 (?:160000|000000) \S+ \S+ ([^]+)$/); if (!m) return true; moved.push(m[1]); }
  if (!moved.length) return false;
  const pairs = (o: string | null) => o?.split("\0").filter(Boolean).map((r) => { const i = r.indexOf("\n"); return i < 0 ? [r, ""] : [r.slice(0, i), r.slice(i + 1)]; }) ?? null;
  const up = await ask(["rev-parse", "--show-cdup"]), all = pairs(await ask(["config", "--list", "-z"])); if (up === null || !all) return true;
  const list = ["config", "--no-includes", "-z", "--list"], own = pairs(await ask([...list, "--file", `${up.replace(/\r?\n$/, "")}.gitmodules`]) ?? await ask([...list, "--blob", ":.gitmodules"]) ?? await ask([...list, "--blob", "HEAD:.gitmodules"])) ?? [];
  const name = new Map<string, string>(), ignore = new Map<string, string>(); let rest = "";
  for (const [k, v] of own) { const m = k.match(/^submodule\.([^]*)\.(path|ignore)$/); if (m && !/(^|[\\/])\.\.([\\/]|$)/.test(m[1])) { if (m[2] === "path") name.set(v, m[1]); else if (/^(untracked|dirty|all|none)$/.test(v)) ignore.set(m[1], v); } }
  for (const [k, v] of all) { const m = k.match(/^submodule\.([^]*)\.ignore$/); if (m) ignore.set(m[1], v); else if (k === "diff.ignoresubmodules") rest = v; }
  return moved.some((p) => (ignore.get(name.get(p) ?? "\0") ?? rest) !== "all");
}

export class Projects {
  private dirty = new Map<string, { value: boolean | null; at: number }>();
  private ttl = DIRTY_TTL;
  private queue: string[] = [];
  private running = 0;
  onChange: () => void = () => {};

  constructor(private cfg: Config, private about: About | null = null) {}

  realRoots() { return this.cfg.roots.flatMap((r) => { const x = real(r); return x ? [x] : []; }); }

  /** Real path of a directory strictly inside a configured root, else null. */
  private inRoots(p: string): string | null {
    const rp = real(p);
    if (!rp) return null;
    try { if (!statSync(rp).isDirectory()) return null; } catch { return null; }
    return this.realRoots().some((r) => inside(rp, r)) ? rp : null;
  }

  /** The listed projects: non-hidden direct children of a root (symlinks allowed if they resolve
   *  inside a root). `path` = real path (the session cwd), `name` = the listed (link) name. */
  private entries(): { name: string; link: string; path: string; root: string }[] {
    const out: { name: string; link: string; path: string; root: string }[] = [];
    for (const root of this.realRoots()) {
      let names: string[] = [];
      try { names = readdirSync(root); } catch { continue; }
      for (const name of names.sort((a, b) => a.localeCompare(b))) {
        if (name.startsWith(".")) continue;
        const link = join(root, name), real = this.inRoots(link);
        if (real && !copyOf(real)) out.push({ name, link, path: real, root }); // the safety copy of another project is none
      }
    }
    return out;
  }

  /** Only listed projects are launchable (QA-07): match the requested path as written (a listed
   *  symlink keeps its name) or by real path. */
  resolve(p: unknown): { path: string; name: string } | null {
    if (typeof p !== "string" || badPathReason(p)) return null; // R11: device paths, data streams, reserved names
    const abs = resolvePath(p);
    const rp = real(abs);
    if (!rp) return null;
    const es = this.entries();
    const e = es.find((x) => key(x.link) === key(abs)) ?? es.find((x) => samePath(x.path, rp) && x.link === x.path) ?? es.find((x) => samePath(x.path, rp));
    return e ? { path: e.path, name: e.name } : null;
  }

  /** Was this a folder in the projects folders that is not there any more? */
  gone(p: unknown): boolean {
    if (typeof p !== "string" || badPathReason(p)) return false; const abs = resolvePath(p); if (real(abs)) return false;
    return [...this.cfg.roots, ...this.realRoots()].some((r) => inside(abs, r));
  }

  /** Every listed project, name and path only. */
  names(): { name: string; path: string }[] { return this.entries().map(({ name, path }) => ({ name, path })); }

  /** fresh = the caller is a visible page polling: git "dirty" older than 5 s is re-checked (QB-01). */
  list(fresh = false): { roots: string[]; projects: Project[] } {
    this.ttl = fresh ? FRESH_TTL : DIRTY_TTL;
    const roots = this.realRoots(), out: Project[] = [], all = this.entries(), colours = this.about?.colours.of(all.map((e) => e.name)), used = this.about?.used();
    for (const [i, { name, path: p, root }] of all.entries()) {
      {
        const guard = this.about?.guard?.({ name, path: p }) ?? null, seen = this.about?.looks.of(p) ?? null, last = Math.max(used?.get(key(p)) ?? 0, seen?.last ?? 0);
        out.push({ name, path: p, root, git: this.git(p),
          brain: existsSync(join(p, "agent", "STATUS.md")),
          claudeMd: existsSync(join(p, "CLAUDE.md")) || existsSync(join(p, ".claude", "CLAUDE.md")),
          colour: colours?.[i] ?? 0, last: last || null, conversations: seen?.ids.size ?? null, away: this.about?.away?.(p) ?? null, refused: refusedOf(!!this.about?.asks?.(p), () => guard?.state === "on"), guard });
      }
    }
    return { roots, projects: out };
  }

  private git(p: string): Project["git"] {
    const gitDir = findGitDir(p);
    if (!gitDir) return null;
    let branch: string | null = null;
    try {
      const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
      branch = head.startsWith("ref: ") ? head.slice(5).replace(/^refs\/heads\//, "") : head.slice(0, 7);
    } catch {}
    const c = this.dirty.get(p);
    if (!c || Date.now() - c.at > this.ttl) this.enqueue(p);
    return { branch, main: !!branch && branch === mainBranch(gitDir, branch), dirty: c?.value ?? null, ...(lastRun(commonDir(gitDir))?.ok === false ? { fails: true as const } : {}) };
  }

  private enqueue(p: string) {
    if (this.queue.includes(p)) return;
    this.queue.push(p);
    this.pump();
  }

  private pump() {
    while (this.running < GIT_PARALLEL && this.queue.length) {
      const p = this.queue.shift()!;
      this.running++;
      this.status(p).then((value) => {
        const prev = this.dirty.get(p);
        this.dirty.set(p, { value, at: Date.now() });
        if (prev?.value !== value) this.onChange();
      }).finally(() => { this.running--; this.pump(); });
    }
  }

  private async status(p: string): Promise<boolean | null> {
    try {
      const guard = await repoGuard(p, undefined, undefined, undefined, STATUS), ask: Run = async (cmd) => {
        const r = await run(inFolder("git", guard, p, cmd), { env: gitEnv(), timeout: maxTime(GIT_TIMEOUT) }); // R10-11: no program named by the folder's own git settings
        return r.code === 0 ? Buffer.from(r.raw).toString("latin1") : null;
      };
      const out = await ask(STATUS); return out === null ? null : await stillCounts(out, ask);
    } catch { return null; }
  }

  /** Past Claude Code conversations of a project (best effort: reads Claude's transcript folder;
   *  undocumented layout, so any failure just yields fewer entries). Newest first; `from` = where to go on (`next` of the
   *  answer before, null = that was all). */
  conversations(projectDir: string, from: number, hide: Mask, limit = 25): { conversations: { id: string; title: string | null; mtime: number; size: number }[]; next: number | null } {
    const dir = join(claudeDir(this.cfg), "projects", transcriptDirName(projectDir));
    let files: { id: string; f: string; mtime: number; size: number }[] = [];
    try {
      for (const n of readdirSync(dir)) {
        const m = TRANSCRIPT.exec(n);
        if (!m) continue;
        const f = join(dir, n);
        // regular files only — never follow a symlink out of Claude's folder (QB-06)
        try { const st = lstatSync(f); if (st.isFile()) files.push({ id: m[1], f, mtime: st.mtimeMs, size: st.size }); } catch {}
      }
    } catch { return { conversations: [], next: null }; }
    files.sort((a, b) => b.mtime - a.mtime || a.id.localeCompare(b.id));
    // the folder name is a lossy mangling ("a b" and "a-b" collide): keep only transcripts whose recorded
    // cwd is this project (QB-05); bounded reads (head 64 KiB + tail 256 KiB), at most 100 files inspected for one answer
    const out: { id: string; title: string | null; mtime: number; size: number }[] = [];
    let at = from;
    for (const { id, f, mtime, size } of files.slice(from, from + 100)) {
      if (out.length >= limit) break;
      at++;
      if (transcriptCwd(f, size) !== projectDir) continue;
      out.push({ id, title: transcriptTitle(f, size, hide), mtime: Math.round(mtime), size });
    }
    return { conversations: out, next: at < files.length ? at : null };
  }
}

/** The project's main branch: the one its guardrails guard, else its server's, else main or master (`now`: the branch checked
 *  out). Read from git's own files, as the list is asked for often. */
export function mainBranch(gitDir: string, now: string): string {
  const read = (f: string) => { try { return readFileSync(join(gitDir, f), "utf8"); } catch { return ""; } };
  return /^\[gate\][^[]*?^\s*main\s*=\s*(\S+)/m.exec(read("config"))?.[1] ?? /^ref: refs\/remotes\/origin\/(\S+)/.exec(read("refs/remotes/origin/HEAD"))?.[1] ?? (now === "master" ? "master" : "main");
}

/** A conversation's file at Claude Code, and its id. */
export const TRANSCRIPT = /^([0-9a-f-]{36})\.jsonl$/;

/** Does the History of the project's page offer this conversation? By its rules: a regular file of Claude's that records this folder. */
export function isEarlierSession(cfg: Config, projectDir: string, id: string): boolean {
  const f = transcriptPath(cfg, projectDir, id);
  try { const st = lstatSync(f); return TRANSCRIPT.test(basename(f)) && st.isFile() && transcriptCwd(f, st.size) === projectDir; } catch { return false; }
}

/** Claude Code names a project's transcript folder after its path with non-alphanumerics → '-'. */
export function transcriptDirName(p: string) { return p.replace(/[^a-zA-Z0-9]/g, "-"); }

export function transcriptPath(cfg: Config, projectDir: string, claudeSessionId: string) {
  return join(claudeDir(cfg), "projects", transcriptDirName(projectDir), `${claudeSessionId}.jsonl`);
}

/** The working directory recorded in the transcript (first `"cwd":"…"` within the first 64 KiB). */
export function transcriptCwd(f: string, size: number): string | null {
  const n = Math.min(size, 64 * 1024), buf = Buffer.alloc(n);
  try { const fd = openSync(f, "r"); readSync(fd, buf, 0, n, 0); closeSync(fd); } catch { return null; }
  return cwdIn(buf.toString("utf8"));
}
/** The same in a text that may end within a line. */
export function cwdIn(text: string): string | null {
  for (const line of text.split("\n")) {
    if (!line.includes('"cwd":"')) continue;
    try { const j = JSON.parse(line); if (typeof j.cwd === "string") return j.cwd; } catch {}
  }
  return null;
}

/** Where a conversation's title stands: in its last part. */
export const TITLE_TAIL = 256 * 1024;
function transcriptTitle(f: string, size: number, hide: Mask): string | null {
  const n = Math.min(size, TITLE_TAIL);
  const buf = Buffer.alloc(n);
  try { const fd = openSync(f, "r"); readSync(fd, buf, 0, n, size - n); closeSync(fd); } catch { return null; }
  const t = titleIn(buf.toString("utf8"));
  return t ? shownTitle(t.text, hide) : null;
}
/** Title from the tail of a transcript, whole as it stands there: custom title > AI title > last prompt (`prompt`: only that). */
export function titleIn(text: string): { text: string; prompt: boolean } | null {
  let custom: string | null = null, ai: string | null = null, last: string | null = null;
  for (const line of text.split("\n")) {
    if (!line.includes("itle\"") && !line.includes("\"lastPrompt\"")) continue;
    try {
      const j = JSON.parse(line);
      if (typeof j.customTitle === "string") custom = j.customTitle;
      else if (typeof j.aiTitle === "string") ai = j.aiTitle;
      else if (typeof j.lastPrompt === "string") last = j.lastPrompt;
    } catch {}
  }
  const t = custom ?? ai ?? last;
  return t ? { text: t, prompt: (custom ?? ai) === null } : null;
}

/** D94: the true text of a session's recent messages, for the select view's copy (the terminal shows Claude Code's own
 *  line breaks; the transcript holds each message as written). Newest last: the prompts, the replies' text, the
 *  commands of tool calls and their output. Bounded: the last 4 MiB of the file, at most `max` characters in all,
 *  64 KiB per text; a regular file only (never a link). Undocumented format: anything unknown is skipped. */
export function transcriptTexts(f: string | null, max = 256 * 1024): string[] {
  if (!f) return [];
  let size = 0; try { const st = lstatSync(f); if (!st.isFile()) return []; size = st.size; } catch { return []; }
  const n = Math.min(size, 4 * 1024 * 1024), buf = Buffer.alloc(n);
  try { const fd = openSync(f, "r"); readSync(fd, buf, 0, n, size - n); closeSync(fd); } catch { return []; }
  const out: string[] = [];
  const add = (t: unknown) => { if (typeof t === "string" && /\S/.test(t)) out.push(t.length > 65536 ? t.slice(0, 65536) : t); };
  const lines = buf.toString("utf8").split("\n");
  if (n < size) lines.shift(); // a cut first line
  for (const line of lines) {
    if (!line.includes('"message"')) continue;
    let j: any; try { j = JSON.parse(line); } catch { continue; }
    if ((j.type !== "user" && j.type !== "assistant") || j.isSidechain) continue;
    const c = j.message?.content;
    if (typeof c === "string") { add(c); continue; }
    if (!Array.isArray(c)) continue;
    for (const p of c) {
      if (p?.type === "text") add(p.text);
      else if (p?.type === "thinking") add(p.thinking); // shown on screen when Claude Code shows its thinking
      else if (p?.type === "tool_use" && p.input && typeof p.input === "object") { for (const k of ["command", "description", "file_path", "pattern", "url", "prompt", "content", "new_string"]) add(p.input[k]); }
      else if (p?.type === "tool_result") { if (typeof p.content === "string") add(p.content); else if (Array.isArray(p.content)) for (const q of p.content) if (q?.type === "text") add(q.text); }
    }
  }
  let total = 0, i = out.length;
  while (i > 0 && total + out[i - 1].length <= max) total += out[--i].length;
  return out.slice(i);
}
