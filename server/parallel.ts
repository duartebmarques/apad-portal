// D97: other sessions working on the same project. This APAD knows its own; Claude Code sessions on this computer that
// this APAD did not start are read from Claude Code's own list (`claude agents --json`: "for scripts; works without a
// terminal" — the same login folder as APAD's sessions, so the same list); other devices show only through the
// project's git server (D98, in gitcheck.ts). Reads only; no tokens; never a window (windowsHide).
import { limit } from "./testswitch";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { alive, dirKey, readSmallFile, startable, stillRuns } from "./os";
import { commonDir, findGitDir } from "./place";
import { inside, real } from "./paths";
import type { Alive } from "./workrecord";
import { program } from "./recorder";

export interface Foreign { pid: number; cwd: string; sessionId: string | null; startedAt: number | null; status: string | null; name: string | null; kind: string | null }

/** The same project = the same repository (a git worktree of it counts), else the same real folder. */
export function repoKey(path: string): string {
  const gd = findGitDir(path);
  if (gd) return "git:" + dirKey(commonDir(gd));
  return "dir:" + dirKey(path);
}

/** A Claude Code that a program runs (`claude -p`, the Agent SDK), such as a review a session starts: nobody sits at it. Its `kind` is "interactive"
 *  all the same; only how it was started (`sdk-cli`, `sdk-ts`, …, in the session's file, not in the command's list) tells. */
const isHelper = (x: any) => typeof x?.entrypoint === "string" && x.entrypoint.startsWith("sdk");
/** The same of a session in the command's list, asked of its file; the file of an earlier program with that number says nothing. */
function helperByFile(loginDir: string, f: Foreign): boolean {
  const r = readSmallFile(join(loginDir, "sessions", `${f.pid}.json`), 64 * 1024); let j: any = null; try { if ("text" in r) j = JSON.parse(r.text); } catch {}
  return isHelper(j) && (!f.sessionId || typeof j.sessionId !== "string" || j.sessionId === f.sessionId);
}

/** Parse `claude agents --json` (or the session list files): live interactive sessions only, unknown fields ignored. */
export function parseAgents(text: string): Foreign[] | null {
  let j: unknown; try { j = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(j)) return null;
  const out: Foreign[] = [];
  for (const x of j as any[]) {
    if (!x || typeof x !== "object" || typeof x.cwd !== "string" || typeof x.pid !== "number") continue;
    if ((x.kind && x.kind !== "interactive") || isHelper(x)) continue; // background agents have their own folders and lists
    out.push({ pid: x.pid, cwd: x.cwd, sessionId: typeof x.sessionId === "string" ? x.sessionId : null, startedAt: typeof x.startedAt === "number" ? x.startedAt : null,
      status: typeof x.status === "string" ? x.status.slice(0, 20) : null, name: typeof x.name === "string" ? x.name.slice(0, 80) : null, kind: x.kind ?? null });
  }
  return out;
}

/** This computer's live Claude Code sessions. `argv` = the configured command + `agents --json`; without that command
 *  (an older Claude Code) the same list is read from `<login folder>/sessions/*.json` (never the `.key` files beside them). */
export async function machineSessions(argv: string[] | null, env: Record<string, string>, loginDir: string): Promise<Foreign[] | null> {
  if (argv) {
    try {
      const p = Bun.spawn(startable(argv, env).argv, { stdin: "ignore", stdout: "pipe", stderr: "ignore", env, windowsHide: true } as any);
      const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} }, limit(8000)), over = program(["claude"], { limit: limit(8000), pid: p.pid });
      const [out] = await Promise.all([new Response(p.stdout as any).text(), p.exited]).finally(over); clearTimeout(t);
      const r = p.exitCode === 0 ? parseAgents(out) : null;
      if (r) return r.filter((f) => !helperByFile(loginDir, f));
    } catch {}
  }
  let names: string[] = []; try { names = readdirSync(join(loginDir, "sessions")).filter((n) => /^\d+\.json$/.test(n)); } catch { return null; }
  const list: any[] = [];
  for (const n of names) { try { const j = JSON.parse(readFileSync(join(loginDir, "sessions", n), "utf8")); if (typeof j.pid === "number" && alive(j.pid)) list.push(j); } catch {} }
  return parseAgents(JSON.stringify(list));
}

/** Every Claude Code session of this login that lives now (D139 a), of any kind, from the same small files and without
 *  starting a program; null = no such list here (an older Claude Code). */
export function sessionsAlive(loginDir: string): Alive[] | null {
  const dir = join(loginDir, "sessions"); let names: string[]; try { names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)).slice(0, 500); } catch { return null; }
  return names.flatMap((n) => {
    const r = readSmallFile(join(dir, n), 64 * 1024); let j: any = null; try { if ("text" in r) j = JSON.parse(r.text); } catch {}
    if (typeof j?.sessionId !== "string" || !Number.isInteger(j.pid) || j.pid <= 0) return [];
    const mark = process.platform === "linux" && typeof j.procStart === "string" && /^\d+$/.test(j.procStart) ? j.procStart : undefined; // written there as bornMark reads it
    return stillRuns(j.pid, mark) ? [{ sid: j.sessionId, startedAt: typeof j.startedAt === "number" ? j.startedAt : null }] : [];
  });
}

/** The sessions that live: this APAD's own and those of the list just read. `foreign` was read up to a minute ago, so it counts only
 *  where there is no such list (`listed` null): one that ended since would still seem to live. */
export const living = (mine: { sid: string | null; startedAt: number | null }[], foreign: Foreign[], listed: Alive[] | null): Alive[] =>
  [...[...mine, ...(listed ? [] : foreign.map((f) => ({ sid: f.sessionId, startedAt: f.startedAt })))].flatMap((s) => (s.sid ? [{ sid: s.sid, startedAt: s.startedAt }] : [])), ...(listed ?? [])];

/** Which listed project a folder belongs to (the project itself, a folder inside it, or a worktree of its repository). */
export function projectOf(cwd: string, projects: { path: string; key: string }[]): string | null {
  const rc = real(cwd) ?? cwd, k = repoKey(cwd);
  for (const p of projects) { const rp = real(p.path) ?? p.path; if (dirKey(rc) === dirKey(rp) || inside(rc, rp) || p.key === k) return p.path; }
  return null;
}
