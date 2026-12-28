// The git calls of everything APAD keeps in the private repository (D101: notes; more uses share them): no prompts, no
// hooks, a file name never read as a pattern (gitsafe.literalPaths), the token only as a github.com header in this one
// process's environment (gitEnv), never in argv or a repository's config; every call has an end. Same code on Linux and Windows.
import { gitEnv, SAFE_GIT } from "./integrate";
import { literalPaths, mayRun } from "./gitsafe";
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { alive, bornMark, killChild, runQuiet, stillRuns, WIN } from "./os";
import { limit, testSwitch } from "./testswitch";
import { program } from "./recorder";

/** The git program to run (tests: a recorder); default `git`. */
export interface GitCtx { git?: string[]; /** options before the command, after APAD's own (a folder's guard, for calls that stay out of a repository inside it: gitsafe.mayRun) */ pre?: string[]; /** the guard's answer in `pre`, where it was made for one call */ made?: string[]; /** called when one of its calls was ended hard */ ended?: () => void }
export interface G { code: number; /* a local git that was ended (a signal, the time limit) has 128, git's own number for a failure: 1 is an answer of several commands */ out: string; err: string; why: string; /** stdout's bytes (local calls) */ raw?: Uint8Array }
/** No single note is larger; what is, is left out and named. */
export const MAX_NOTE = 1024 * 1024;
/** Every git call has an end. Local calls: LOCAL_MAX_MS, or the call's own `max`. Network calls (ls-remote, fetch, push, clone; any transport,
 *  a local folder too): no fixed time while git shows progress (`--progress`; any output counts), ended when it shows
 *  none for the stall limit (NET_STALL_S, the test switch APAD_TEST_NOTES_STALL_S), and at NET_MAX_MS in any case; http and
 *  ssh also end a dead connection themselves after that long (http.lowSpeedTime, ssh keep-alive), in their own words. */
export const NET_STALL_S = 60, NET_MAX_MS = 30 * 60_000, LOCAL_MAX_MS = 120_000;
const stallS = () => Number(testSwitch("APAD_TEST_NOTES_STALL_S")) || NET_STALL_S;
function gitArgv(c: GitCtx, cwd: string, args: string[], o: { token?: string; env?: Record<string, string>; files?: boolean }, net: boolean) {
  if (c.pre) mayRun(c.made ?? null, args, o.files);
  const env = gitEnv(o.token);
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) env.GIT_SSH_COMMAND = `ssh -o BatchMode=yes -o ConnectTimeout=8 -o ServerAliveInterval=15 -o ServerAliveCountMax=${Math.ceil(NET_STALL_S / 15)}`;
  Object.assign(env, { SSH_ASKPASS_REQUIRE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_EDITOR: ":", ...literalPaths(args), ...(o.env ?? {}) });
  const argv = [...(c.git ?? ["git"]), "-C", cwd, ...SAFE_GIT, "-c", "credential.interactive=never", "-c", "core.askPass=", "-c", "commit.gpgsign=false", "-c", "core.quotepath=off",
    ...(net ? ["-c", "http.lowSpeedLimit=1", "-c", `http.lowSpeedTime=${NET_STALL_S}`, "-c", "maintenance.auto=false"] : []), ...(c.pre ?? []), ...args];
  return { argv, env };
}
const silentWhy = (cmd: string, code: number, s: number, signal?: string | null) => signal ? `git ${cmd} was ended by ${signal} after ${s} s`
  : `git ${cmd} ended with code ${code}${code > 255 || code < 0 ? ` (0x${(code >>> 0).toString(16)})` : ""} after ${s} s without saying why`;
export function runGit(c: GitCtx, cwd: string, args: string[], o: { token?: string; input?: string | Buffer; env?: Record<string, string>; /** every name given is a file's */ files?: boolean; /** its own time limit */ max?: number } = {}): G {
  const { argv, env } = gitArgv(c, cwd, args, o, false), t0 = Date.now(), max = o.max ?? LOCAL_MAX_MS;
  try {
    const r = Bun.spawnSync(argv, { stdin: o.input === undefined ? "ignore" : Buffer.from(o.input), stdout: "pipe", stderr: "pipe", env, timeout: limit(max), windowsHide: true } as any) as any;
    const cut = r.exitCode === null || !!r.exitedDueToTimeout || !!r.signalCode, code = cut ? 128 : r.exitCode, err = r.stderr.toString(), s = Math.round((Date.now() - t0) / 1000);
    if (cut) c.ended?.();
    const why = lastLine(err) || (r.exitedDueToTimeout || (r.exitCode === null && Date.now() - t0 >= max) ? `git ${args[0]} did not finish within ${max / 1000} s and was ended` : silentWhy(args[0], code, s, r.signalCode));
    return { code, out: r.stdout.toString(), err, why, raw: r.stdout };
  } catch (e) { return { code: 127, out: "", err: (e as Error).message, why: (e as Error).message }; }
}
/** A network call: `-q` becomes `--progress` (fetch, push, clone) so a working transfer is seen working. */
export async function runGitNet(c: GitCtx, cwd: string, args: string[], o: { token?: string; env?: Record<string, string> } = {}): Promise<G> {
  const a = args[0] === "ls-remote" ? args : [args[0], "--progress", ...args.slice(1).filter((x) => x !== "-q")];
  const { argv, env } = gitArgv(c, cwd, a, o, true), t0 = Date.now(), stall = stallS() * 1000;
  let p: ReturnType<typeof Bun.spawn>;
  try { p = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe", env, windowsHide: true } as any); } catch (e) { return { code: 127, out: "", err: (e as Error).message, why: (e as Error).message }; }
  let last = Date.now(), ended = ""; const over = program(["git"], { limit: NET_MAX_MS, pid: p.pid });
  const dec = new TextDecoder(), buf = { out: "", err: "" };
  const pump = async (s: any, k: "out" | "err") => { try { for await (const ch of s) { last = Date.now(); buf[k] += dec.decode(ch, { stream: true }); } } catch {} };
  const pipes = Promise.all([pump(p.stdout, "out"), pump(p.stderr, "err")]);
  const tick = setInterval(() => {
    const now = Date.now();
    if (now - last >= stall) ended = `git ${args[0]} showed no progress for ${Math.round(stall / 1000)} s and was ended`;
    else if (now - t0 >= NET_MAX_MS) ended = `git ${args[0]} did not finish within ${NET_MAX_MS / 60000} minutes and was ended`;
    if (ended) { clearInterval(tick); try { killChild(p); } catch {} }
  }, Math.min(1000, stall / 4));
  await p.exited; clearInterval(tick); over();
  if (ended || p.signalCode) c.ended?.();
  await Promise.race([pipes, Bun.sleep(2000)]); // a helper left holding the pipes never keeps the sync waiting
  const code = p.exitCode ?? 1, s = Math.round((Date.now() - t0) / 1000);
  const err = buf.err.split(/\r?\n|\r/).filter((l) => !/^(remote: )?(Counting|Compressing|Receiving|Resolving|Writing|Enumerating|Total|Unpacking|Delta compression)\b/.test(l.trim())).join("\n");
  return { code: ended ? 1 : code, out: buf.out, err, why: ended || lastLine(err) || silentWhy(args[0], code, s, p.signalCode) };
}
const lastLine = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop()?.slice(0, 200) ?? "";

// ---------------- one APAD at a time in a repository ----------------
export type Lock = { release: () => void } | "busy" | { error: string };
const OWNER = /^(\d+)-[0-9a-f]{16}$/;
const tryFs = (f: () => void) => { try { f(); } catch {} };
/** The lock of a repository APAD writes: a folder holding one file named after its owner, `<pid>-<random>`, with the
 *  mark of that process in it. The scheme of the staging lock (tools/swap.ts): every step is one file-system operation
 *  that has one winner on any file system, and none can undo another taker's. Taken: the owner's own folder, its file
 *  already inside, renamed into place (refused while another's file is there). Taken over, when the owner no longer
 *  runs, and released: the file deleted by its own name, then the empty folder. `gitDir`: the repository it guards; `at`:
 *  the lock's place. An older APAD does not know it: git's own locks still hold there. */
export function takeLock(gitDir: string, at = join(gitDir, "apad-notes.lock")): Lock {
  const name = `${process.pid}-${randomBytes(8).toString("hex")}`, own = `${at}.${name}`;
  const gone = (n: string) => { tryFs(() => unlinkSync(join(at, n))); tryFs(() => rmdirSync(at)); };
  const runs = (d: string, n: string): boolean | null => { try { return stillRuns(Number(OWNER.exec(n)![1]), readFileSync(join(d, n), "utf8")); } catch { return null; } }; // null: let go meanwhile
  try { mkdirSync(own); writeFileSync(join(own, name), bornMark(process.pid), { flag: "wx" }); }
  catch (e) { tryFs(() => rmSync(own, { recursive: true, force: true })); return { error: (e as Error).message }; }
  let held = false;
  try {
    tryFs(() => { for (const n of readdirSync(dirname(at))) { const m = n.startsWith(`${basename(at)}.`) ? n.slice(basename(at).length + 1) : ""; if (OWNER.test(m) && m !== name && !alive(Number(OWNER.exec(m)![1]))) tryFs(() => rmSync(join(dirname(at), n), { recursive: true, force: true })); } }); // a taker that was cut off
    for (let t0 = Date.now(), tries = 1; ; tries++) {
      let why = "";
      try { renameSync(own, at); held = true; freeLeft(gitDir); return { release: () => gone(name) }; } catch (e) { why = (e as Error).message; }
      let there: string[] = []; tryFs(() => { there = readdirSync(at); });
      const o = there.find((n) => OWNER.test(n));
      if (o) { const r = runs(at, o); if (r) return "busy"; if (r === false) { gitEnded(gitDir); gone(o); } }
      else { tryFs(() => { for (const n of there) rmSync(join(at, n), { recursive: true, force: true }); }); tryFs(() => rmdirSync(at)); } // empty: left by a release; anything else in it is no lock
      // the own folder could be written, so a refused rename is another taker or, on Windows, something that holds the
      // folder for a moment: an error only after 2 s and 50 tries
      if (tries >= 50 && Date.now() - t0 >= 2000) return { error: why };
      if (tries > 2) Bun.sleepSync(5 + Math.floor(Math.random() * 20));
    }
  } finally { if (!held) tryFs(() => rmSync(own, { recursive: true, force: true })); }
}
const ENDED = "apad-notes.ended";
/** Noted in a repository: a git of APAD's was ended hard there, and may have left its own `*.lock` files. */
export const gitEnded = (gitDir: string) => tryFs(() => writeFileSync(join(gitDir, ENDED), ""));
/** Those files go when the lock is taken next, never while a git that could own one still runs (then the time after). */
function freeLeft(gitDir: string): void {
  if (!existsSync(join(gitDir, ENDED))) return;
  const refs: string[] = []; tryFs(() => { for (const f of readdirSync(join(gitDir, "refs"), { recursive: true }) as string[]) if (f.endsWith(".lock")) refs.push(join(gitDir, "refs", f)); }); // of any branch: a clean-up packs them all
  const left = [...["index", "HEAD", "config", "packed-refs"].map((f) => join(gitDir, `${f}.lock`)).filter((f) => existsSync(f)), ...refs];
  if (left.length && anotherGit(gitDir, left)) return;
  for (const f of left) tryFs(() => rmSync(f, { force: true }));
  tryFs(() => rmSync(join(gitDir, ENDED), { force: true }));
}
/** Does a git run that could have made one of these files? Linux: one working in this repository. Windows does not say
 *  where a program works: any git started before the newest of them (one that ended while it was asked counts for
 *  nothing). Not known = yes. */
function anotherGit(gitDir: string, files: string[]): boolean {
  if (process.platform === "linux") {
    const roots = [gitDir, dirname(gitDir)].map((d) => { try { return realpathSync(d); } catch { return d; } });
    for (const pid of readdirSync("/proc")) {
      if (!/^\d+$/.test(pid)) continue;
      try { if (!/^git\b/.test(readFileSync(`/proc/${pid}/comm`, "utf8"))) continue; const d = readlinkSync(`/proc/${pid}/cwd`); if (roots.some((r) => d === r || d.startsWith(`${r}/`))) return true; } catch {}
    }
    return false;
  }
  if (!WIN) return true;
  let made = 0; for (const f of files) try { made = Math.max(made, statSync(f).mtimeMs); } catch {}
  const r = runQuiet(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "Get-Process git -ErrorAction SilentlyContinue | ForEach-Object { $p = $_; try { $p.StartTime.ToUniversalTime().ToString('o') } catch { $gone = $false; try { $gone = $p.HasExited } catch {}; if (-not $gone) { '?' } } }; 'end'"], limit(20_000));
  const said = r.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return said.pop() !== "end" || said.some((l) => !(Date.parse(l) > made));
}
