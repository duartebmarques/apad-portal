// The git calls of everything APAD keeps in the private repository (D101: notes; more uses share them): no prompts, no
// hooks, the token only as a github.com header in this one process's environment (gitEnv), never in argv or a
// repository's config; every call has an end. Same code on Linux and Windows.
import { gitEnv, SAFE_GIT } from "./integrate";
import { mkdirSync, readFileSync, renameSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { bornMark, killTree, stillRuns, WIN } from "./os";
import { limit, testSwitch } from "./testswitch";

/** The git program to run (tests: a recorder); default `git`. */
export interface GitCtx { git?: string[]; /** options before the command, after APAD's own (a folder's guard) */ pre?: string[] }
export interface G { code: number; out: string; err: string; why: string; /** stdout's bytes (local calls) */ raw?: Uint8Array }
/** Every git call has an end. Local calls: LOCAL_MAX_MS. Network calls (ls-remote, fetch, push, clone; any transport,
 *  a local folder too): no fixed time while git shows progress (`--progress`; any output counts), ended when it shows
 *  none for the stall limit (NET_STALL_S, the test switch APAD_TEST_NOTES_STALL_S), and at NET_MAX_MS in any case; http and
 *  ssh also end a dead connection themselves after that long (http.lowSpeedTime, ssh keep-alive), in their own words. */
export const NET_STALL_S = 60, NET_MAX_MS = 30 * 60_000, LOCAL_MAX_MS = 120_000;
const stallS = () => Number(testSwitch("APAD_TEST_NOTES_STALL_S")) || NET_STALL_S;
function gitArgv(c: GitCtx, cwd: string, args: string[], o: { token?: string; env?: Record<string, string> }, net: boolean) {
  const env = gitEnv(o.token);
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) env.GIT_SSH_COMMAND = `ssh -o BatchMode=yes -o ConnectTimeout=8 -o ServerAliveInterval=15 -o ServerAliveCountMax=${Math.ceil(NET_STALL_S / 15)}`;
  Object.assign(env, { SSH_ASKPASS_REQUIRE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_EDITOR: ":", ...(o.env ?? {}) });
  const argv = [...(c.git ?? ["git"]), "-C", cwd, ...SAFE_GIT, "-c", "credential.interactive=never", "-c", "core.askPass=", "-c", "commit.gpgsign=false", "-c", "core.quotepath=off",
    ...(net ? ["-c", "http.lowSpeedLimit=1", "-c", `http.lowSpeedTime=${NET_STALL_S}`, "-c", "maintenance.auto=false"] : []), ...(c.pre ?? []), ...args];
  return { argv, env };
}
const silentWhy = (cmd: string, code: number, s: number, signal?: string | null) => signal ? `git ${cmd} was ended by ${signal} after ${s} s`
  : `git ${cmd} ended with code ${code}${code > 255 || code < 0 ? ` (0x${(code >>> 0).toString(16)})` : ""} after ${s} s without saying why`;
export function runGit(c: GitCtx, cwd: string, args: string[], o: { token?: string; input?: string | Buffer; env?: Record<string, string> } = {}): G {
  const { argv, env } = gitArgv(c, cwd, args, o, false), t0 = Date.now();
  try {
    const r = Bun.spawnSync(argv, { stdin: o.input === undefined ? "ignore" : Buffer.from(o.input), stdout: "pipe", stderr: "pipe", env, timeout: limit(LOCAL_MAX_MS), windowsHide: true } as any) as any;
    const code = r.exitCode ?? 1, err = r.stderr.toString(), s = Math.round((Date.now() - t0) / 1000);
    const why = lastLine(err) || (r.exitedDueToTimeout || (r.exitCode === null && Date.now() - t0 >= LOCAL_MAX_MS) ? `git ${args[0]} did not finish within ${LOCAL_MAX_MS / 1000} s and was ended` : silentWhy(args[0], code, s, r.signalCode));
    return { code, out: r.stdout.toString(), err, why, raw: r.stdout };
  } catch (e) { return { code: 127, out: "", err: (e as Error).message, why: (e as Error).message }; }
}
/** A network call: `-q` becomes `--progress` (fetch, push, clone) so a working transfer is seen working. */
export async function runGitNet(c: GitCtx, cwd: string, args: string[], o: { token?: string; env?: Record<string, string> } = {}): Promise<G> {
  const a = args[0] === "ls-remote" ? args : [args[0], "--progress", ...args.slice(1).filter((x) => x !== "-q")];
  const { argv, env } = gitArgv(c, cwd, a, o, true), t0 = Date.now(), stall = stallS() * 1000;
  let p: ReturnType<typeof Bun.spawn>;
  try { p = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe", env, windowsHide: true } as any); } catch (e) { return { code: 127, out: "", err: (e as Error).message, why: (e as Error).message }; }
  let last = Date.now(), ended = "";
  const dec = new TextDecoder(), buf = { out: "", err: "" };
  const pump = async (s: any, k: "out" | "err") => { try { for await (const ch of s) { last = Date.now(); buf[k] += dec.decode(ch, { stream: true }); } } catch {} };
  const pipes = Promise.all([pump(p.stdout, "out"), pump(p.stderr, "err")]);
  const tick = setInterval(() => {
    const now = Date.now();
    if (now - last >= stall) ended = `git ${args[0]} showed no progress for ${Math.round(stall / 1000)} s and was ended`;
    else if (now - t0 >= NET_MAX_MS) ended = `git ${args[0]} did not finish within ${NET_MAX_MS / 60000} minutes and was ended`;
    if (ended) { clearInterval(tick); try { killTree(p.pid, true); } catch {} }
  }, Math.min(1000, stall / 4));
  await p.exited; clearInterval(tick);
  await Promise.race([pipes, Bun.sleep(2000)]); // a helper left holding the pipes never keeps the sync waiting
  const code = p.exitCode ?? 1, s = Math.round((Date.now() - t0) / 1000);
  const err = buf.err.split(/\r?\n|\r/).filter((l) => !/^(remote: )?(Counting|Compressing|Receiving|Resolving|Writing|Enumerating|Total|Unpacking|Delta compression)\b/.test(l.trim())).join("\n");
  return { code: ended ? 1 : code, out: buf.out, err, why: ended || lastLine(err) || silentWhy(args[0], code, s, p.signalCode) };
}
const lastLine = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop()?.slice(0, 200) ?? "";

// ---------------- one APAD at a time in a repository ----------------
export type Lock = { release: () => void } | "busy" | { error: string };
/** The lock of a repository APAD writes: the folder `<git folder>/apad-notes.lock` with its owner in it (process and its
 *  mark). It is made aside and renamed into place, so it is never seen without an owner (every file system APAD runs
 *  from has that, unlike a link). One whose owner no longer runs is taken over, and what a git ended half-way left
 *  locked is freed. An older APAD does not know it: git's own locks still hold there. */
export function takeLock(gitDir: string, branch = ""): Lock {
  const at = join(gitDir, "apad-notes.lock"), token = randomBytes(8).toString("hex"), mine = `${at}.${token}`;
  const owner = (d: string): { pid?: number; born?: string; token?: string } => { try { return JSON.parse(readFileSync(join(d, "owner"), "utf8")) ?? {}; } catch { return {}; } };
  const drop = (d: string) => { try { rmSync(d, { recursive: true, force: true }); } catch {} };
  try { mkdirSync(mine); writeFileSync(join(mine, "owner"), JSON.stringify({ pid: process.pid, born: bornMark(process.pid), token })); }
  catch (e) { drop(mine); return { error: (e as Error).message }; }
  let why = "", took = false;
  for (let i = 0; i < 20; i++) {
    try {
      renameSync(mine, at);
      if (took) for (const f of ["index", "HEAD", "config", "packed-refs", ...(branch ? [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`] : [])]) try { rmSync(join(gitDir, `${f}.lock`), { force: true }); } catch {}
      return { release: () => { if (owner(at).token !== token) return; try { renameSync(at, mine); drop(mine); } catch { drop(at); } } }; // aside first: never seen half removed
    } catch (e) { why = (e as Error).message; }
    if (!existsSync(at)) { if (WIN) Bun.sleepSync(25); continue; } // released meanwhile, or Windows still holds the name
    const o = owner(at);
    if (o.pid && stillRuns(o.pid, o.born)) { drop(mine); return "busy"; }
    if (!o.token && !existsSync(at)) continue;
    // its owner is gone: moved aside; when another APAD took it over in between, that one's lock is put back
    const old = `${mine}.old`;
    try { renameSync(at, old); } catch { continue; }
    if (owner(old).token !== o.token) { try { renameSync(old, at); } catch { drop(old); } continue; }
    drop(old); took = true;
  }
  drop(mine); return { error: why };
}
