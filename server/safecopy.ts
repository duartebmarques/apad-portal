// The safety copy of a project whose history a session rewrites (the kind `apad:history`, server/fixes.ts). It holds the very key that is
// taken out, so APAD names its place: a folder that only this user can open, outside the folders of projects. And a copy that lies among the
// projects all the same is told from a project: before the session starts, the project's git settings get a mark with its folder and its newest
// commit, which every copy takes along. A listed folder with the mark of another one, still at that commit while the other is there, is a
// copy: APAD does not list it and so offers nothing on it. With a commit of its own, or once the project is gone, it is a project again.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { inFolder, REFUSE, repoGuardSync } from "./gitsafe";
import { gitEnv } from "./integrate";
import { protect, runQuiet, WIN } from "./os";
import { inside, real, samePath } from "./paths";
import { commonDir, findGitDir } from "./place";

const NAME = ".apad-safety-copies", KEY = "apad.safety-from", MARK = /^\s*safety-from = ([0-9a-f]{40,64}) ([\w-]+)$/m;
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
/** A project's newest commit, read without a program; "" = none, or its git keeps it in another way. */
function headOf(git: string): string {
  const h = read(join(git, "HEAD")).trim(), ref = h.match(/^ref: (\S+)$/)?.[1]; if (!ref) return /^[0-9a-f]{40,64}$/.test(h) ? h : "";
  const all = commonDir(git); return read(join(all, ref)).trim() || (read(join(all, "packed-refs")).split("\n").find((l) => l.endsWith(` ${ref}`))?.split(" ")[0] ?? "");
}
/** The project this folder is a safety copy of; null = it is none, or nothing tells it. */
export function copyOf(dir: string): string | null {
  const git = findGitDir(dir), m = git && MARK.exec(read(join(git, "config"))); if (!m) return null;
  const from = Buffer.from(m[2], "base64url").toString("utf8"), its = findGitDir(from); if (!its || samePath(commonDir(its), git!)) return null; // a worktree and its main checkout share their settings
  return !samePath(real(from) ?? from, real(dir) ?? dir) && headOf(git!) === m[1] ? from : null;
}
export class SafeCopies {
  private made = new Map<string, string[]>();
  /** `roots`: the folders of projects; `home`: tests */
  constructor(private roots: () => string[], private home = "") {}
  /** The name begins with a dot, so it is listed nowhere even where the home folder itself is a folder of projects. */
  private folder(): string {
    const home = this.home || homedir(), at = [WIN ? (!this.home && process.env.LOCALAPPDATA) || join(home, "AppData", "Local") : join(home, ".local", "share"), home].map((d) => join(d, NAME)), within = (p: string) => this.roots().some((r) => inside(p, r) || samePath(p, r));
    return at.find((p) => !within(p)) ?? at[0];
  }
  /** An empty folder for the copy of this project, which gets its mark. `was`: the one that a session's message names, when it is started once more. Refuses with an error that has a `status`. */
  prepare(dir: string, was?: string): string {
    const no = (e: unknown) => Object.assign(new Error(`APAD could not make a folder for the safety copy (${String((e as any)?.code ?? "it could not be closed to others")}), so it opened no session. Nothing was changed.`), { status: 409 }), all = this.made.get(dir) ?? [], old = was ?? all.findLast((x) => existsSync(x)); if (old && all.includes(old) && existsSync(old)) return old;
    const at = was ? dirname(was) : this.folder(); if (basename(at) !== NAME) throw no(null); const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-"); let to = was ?? ""; if (!was) for (let k = 1; !to || existsSync(to); k++) to = join(at, `${basename(dir).replace(/[^\p{L}\p{N}._-]/gu, "-")}-${stamp}${k > 1 ? `-${k}` : ""}`);
    try { mkdirSync(at, { recursive: true, mode: 0o700 }); if (!protect(at, true)) throw 0; if (!was || !existsSync(to)) mkdirSync(to, { mode: 0o700 }); } catch (e) { throw no(e); }
    this.git(dir, ["config", "--local", KEY, `${headOf(findGitDir(dir) ?? "")} ${Buffer.from(real(dir) ?? dir).toString("base64url")}`]); this.made.set(dir, [...all, to]); return to; // without the mark the copy is still where no project is
  }
  /** Its session is over: the mark goes from the project, and the folder where nothing was copied. */
  over(dir: string) { this.git(dir, ["config", "--local", "--unset-all", KEY]); const l = this.made.get(dir) ?? []; this.made.delete(dir); for (const to of l) this.empty(to); }
  /** What a server left that was ended in the middle: the empty folders, and the marks in these projects, which would take a later copy of the user's own for a safety copy. */
  sweep(projects: string[] = []) {
    for (const p of projects) { const g = findGitDir(p), m = g && MARK.exec(read(join(commonDir(g), "config"))), from = m ? Buffer.from(m[2], "base64url").toString("utf8") : ""; if (from && samePath(real(from) ?? from, real(p) ?? p)) this.git(p, ["config", "--local", "--unset-all", KEY]); }
    const at = this.folder(); let l: string[] = []; try { l = readdirSync(at); } catch {} for (const n of l) this.empty(join(at, n));
  }
  private empty(to: string) { for (const d of [to, dirname(to)]) try { rmdirSync(d); } catch {} } // only an empty one goes
  private git(dir: string, cmd: string[]) { try { const env = gitEnv(), g = repoGuardSync(dir, env); if (!g.includes(REFUSE)) runQuiet(inFolder("git", g, dir, cmd), 10_000, env); } catch {} }
}
