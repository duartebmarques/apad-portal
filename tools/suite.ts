// What the test suites share: how a check is printed, and how a test runs git for itself.
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { killTreeAsync } from "../server/os";
import { commandLine, holderOf } from "./swap";
import { CAP_MS, until } from "./wait";
const verbose = process.argv.includes("-v");
/** One line per check: the selftest reads a suite line by line. A failed check's detail is whole, whatever its length:
 *  the part that differs once lay behind the cut (agent/KNOWN_ISSUES.md). */
export function checkLine(name: string, ok: boolean, detail: unknown = "", label = ""): string {
  const d = (typeof detail === "string" ? detail : JSON.stringify(detail) ?? "").replace(/\r?\n/g, "\\n");
  return `${ok ? "ok  " : "FAIL"} ${label && `${label}: `}${name}${!ok ? ` — ${d}` : verbose && d ? ` — ${d.slice(0, 900)}` : ""}`;
}
/** A suite's `check`: prints the line and adds the result to `results`. */
export const checker = (label: string, results: boolean[]) => (name: string, ok: boolean, detail: unknown = "") => { results.push(ok); console.log(checkLine(name, ok, detail, label)); };

/** The first line of a stand-in Claude Code that otherwise runs for ever: the server asks it for this computer's sessions
 *  (`agents --json`) a moment after a session starts; one that does not answer outlives the server that asked. */
export const NO_AGENTS = `if (process.argv.includes("agents")) { console.log("[]"); process.exit(0); }\n`;
/** The program and words by which Claude Code starts a hook of the settings: with `args` the program itself, else its shell with the line
 *  (Windows without Git Bash). Every stand-in that runs a hook starts it so: APAD's hooks have `args` on Windows (server/hookcommand.ts). */
export function hookArgv(h: { command: string; args?: string[] }): string[] {
  return h.args ? [h.command, ...h.args] : process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", h.command] : ["sh", "-c", h.command];
}
/** The same for a stand-in that is a script of its own. */
export const HOOK_ARGV = `const hookArgv = ${hookArgv};\n`;

/** Waits until a program just started shows its own command line, known by `has`: between the fork and its exec it still shows the line of the
 *  program that started it, and whoever looks then (APAD asks so who a process number is) takes it for that one. */
export const showsOwnLine = (pid: number, has: string): Promise<boolean> => until(() => !!commandLine(pid)?.includes(has), 0, 50, `${pid} shows its own command line`);
/** The programs that name `mark` in their command line (this one left out); throws when the system gives no list. */
export function programsNaming(mark: string): { pid: number; line: string }[] {
  let all: { pid: number; line: string }[];
  if (process.platform === "linux") all = readdirSync("/proc").filter((n) => /^\d+$/.test(n)).map((n) => { try { return { pid: Number(n), line: readFileSync(`/proc/${n}/cmdline`, "utf8").replace(/\0/g, " ").trim() }; } catch { return { pid: Number(n), line: "" }; } }); // ended meanwhile
  else {
    const q = process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"] : ["ps", "-axo", "pid=,command="];
    const r = Bun.spawnSync(q, { stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true, timeout: CAP_MS } as any); if (r.exitCode !== 0) throw new Error(`the list of running programs could not be had: ${r.stderr!.toString().trim() || `exit ${r.exitCode}`}`);
    all = r.stdout!.toString().split(/\r?\n/).map((l) => l.trim().match(/^(\d+) (.*)$/)).filter((m) => !!m).map((m) => ({ pid: Number(m![1]), line: m![2] }));
  }
  if (!all.some((p) => p.pid === process.pid)) throw new Error("the list of running programs does not hold this one");
  return all.filter((p) => p.pid !== process.pid && p.line.includes(mark));
}
/** Waits for those programs to end; ends the ones that stay, and names them. */
export async function endLeftPrograms(mark: string, wait = (f: () => boolean) => until(f, 0, 500)): Promise<string[]> {
  let left: { pid: number; line: string }[] = []; if (await wait(() => !(left = programsNaming(mark)).length)) return [];
  for (const p of left) await killTreeAsync(p.pid);
  return left.map((p) => `${p.pid}: ${p.line.slice(0, 300)}`);
}

/** What is left of `dir` once all that lets itself be deleted is gone: the files and the empty folders that something holds. */
function heldIn(dir: string): string[] {
  const out: string[] = []; let all: import("node:fs").Dirent[]; try { all = readdirSync(dir, { withFileTypes: true }); } catch { return existsSync(dir) ? [dir] : []; }
  for (const e of all) { const p = join(dir, e.name); if (e.isDirectory()) out.push(...heldIn(p)); else try { unlinkSync(p); } catch { try { rmSync(p, { force: true }); } catch { out.push(p); } } }
  if (!out.length) try { rmdirSync(dir); } catch { out.push(dir); }
  return out;
}
/** The one way a test deletes a folder in which a program ran or runs (its own whole folder, a project of a running server): Windows
 *  refuses while one has a file in it open or works in it. Tries until the folder is gone, which is when that program lets go; it ends
 *  none, and one that stays is an error that names what is held and by whom. Bun's `rmSync` knows no `maxRetries`: it fails at once. */
export async function dropFolder(dir: string, o: { remove?: (dir: string) => void; wait?: (f: () => boolean) => Promise<boolean> } = {}): Promise<void> {
  const remove = o.remove ?? ((d) => rmSync(d, { recursive: true, force: true })), wait = o.wait ?? ((f) => until(f, 0, 100, `${dir} can be deleted`));
  const held = process.platform === "win32" ? ["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"] : ["EBUSY", "ENOTEMPTY"]; let why: any = null;
  const over = await wait(() => { why = null; try { remove(dir); } catch (e) { why = e; } return why ? !held.includes(why.code) : !existsSync(dir); });
  if (over && !why) return;
  if (over) throw why; // another reason than a program: waiting would not help
  const left = heldIn(dir), s = (t: string) => t.replace(/\\/g, "/").toLowerCase(); let by = ""; for (const p of left.slice(0, 5)) if ((by = holderOf(p) ?? "")) break; /* each asks a program on Windows */ let names: string[]; try { names = programsNaming("").filter((p) => s(p.line).includes(s(dir))).map((p) => `${p.pid}: ${p.line.slice(0, 200)}`); } catch (e) { names = [(e as Error).message]; }
  throw new Error(`the test's folder ${dir} cannot be deleted (${why?.code ?? "it is still there"}): a program holds ${left.slice(0, 5).join(", ") || "what was let go only now"}${by ? `; it is ${by}` : ""}; programs that name the folder: ${names.join(" | ") || "none"}`);
}
/** The line endFolder prints, which the selftest takes from each suite beside the suite's labelled ones. */
export const OWN_FOLDER = "the test's own folder goes at its end: no program is left that holds it";
/** dropFolder at a test's end. An error thrown there, in a `finally`, would take the place of the one that ended the test, and the verdict
 *  line would be missing: a folder that stays is a FAIL line of its own, and the run ends red whatever it says afterwards. */
export async function endFolder(dir: string, drop: (dir: string) => Promise<void> = dropFolder): Promise<void> {
  try { await drop(dir); } catch (e) { console.log(checkLine(OWN_FOLDER, false, (e as Error).message)); process.on("exit", (code) => { if (!code) process.exitCode = 1; }); }
}
/** Test tools (name → source) that delete such a folder by hand: `file:line`. The folder a test made for itself (mkdtempSync), any folder
 *  in a page check, whose server runs all the time, and a delete that counts on `maxRetries`. Not the last try at a process's "exit", which cannot wait. */
export function heldDeletes(files: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [name, src] of Object.entries(files)) {
    const own = new Set([...src.matchAll(/(\w+) = (?:[\w.()":]+\()?mkdtempSync\(/g)].map((m) => m[1])), page = /^ui-(check|tour)/.test(name);
    for (const [i, l] of src.split("\n").entries()) {
      if (/process\.on\("exit"/.test(l)) continue;
      if ([...l.matchAll(/\brmSync\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*?), \{([^}]*)\}/g)].some((m) => /\bmaxRetries\b/.test(m[2]) || (/\brecursive\b/.test(m[2]) && (page || own.has(m[1]))))) out.push(`${name}:${i + 1}`);
    }
  }
  return out;
}

/** Runs a tool of tests to its end. One that says nothing for a time in which every healthy one has another check done hangs, or when
 *  `limit` is over: it is ended with all it started. How long it takes as a whole says nothing: a loaded computer makes that long. */
export async function suiteRun(file: string, args: string[], env: Record<string, string | undefined>, limit?: Promise<unknown>, silent = 3 * CAP_MS) {
  const p = Bun.spawn([process.execPath, file, ...args], { stdout: "pipe", stderr: "pipe", env, windowsHide: true } as any) as any;
  let hung = "", over = false, quiet = 0, tick = performance.now(); const t0 = Date.now(), end = (why: string) => { if (over || hung) return; hung = `it hung: ended by the selftest after ${Math.round((Date.now() - t0) / 1000)} s${why}\n`; void killTreeAsync(p.pid); };
  void limit?.then(() => end("")); const t = setInterval(() => { const n = performance.now(); quiet += Math.min(n - tick, 1000); tick = n; if (quiet >= silent) end(`, ${Math.round(quiet / 1000)} s of them without a word`); }, Math.min(500, silent / 4));
  const heard = async (s: ReadableStream<Uint8Array>) => { const dec = new TextDecoder(); let text = ""; for await (const c of s as any) { quiet = 0; text += dec.decode(c, { stream: true }); } return text + dec.decode(); };
  const [out, err] = await Promise.all([heard(p.stdout), heard(p.stderr), p.exited]); over = true; clearInterval(t);
  return { out, err, code: p.exitCode as number | null, hung };
}

// git's own words for "what you asked for is not there" (in English: LC_ALL below), which is an answer, not a failure
const ABSENT = /does not exist in|exists on disk, but not in|invalid object name|unknown revision|bad revision|Needed a single revision|does not have any commits yet|not a valid object name|no upstream configured|not a valid ref|No such remote/i;
/** What one git command of a test answered. `out` = its output, trimmed; "" when git said there is no such thing (also by
 *  the bare exit code 1 of `--quiet` and `config --get`). Any other failure throws there with git's reason: a read that
 *  did not work never passes for an empty text. */
export class GitAnswer {
  constructor(private readonly what: string, readonly code: number, readonly bytes: Uint8Array, readonly err: string) {}
  get raw(): Uint8Array { if (this.code !== 0 && !(this.code === 1 && !this.err) && !ABSENT.test(this.err)) throw new Error(`the test's own \`git ${this.what}\` failed (exit ${this.code}): ${this.err || "git gave no reason"}`); return this.code === 0 ? this.bytes : new Uint8Array(); }
  get out(): string { return Buffer.from(this.raw).toString().trim(); }
  toJSON() { return { code: this.code, out: Buffer.from(this.bytes).toString().trim(), err: this.err }; }
}
/** Without `env`: this process's environment as it was at its start, not what a check sets for a while (git's trace, another
 *  settings file), which is meant for the program under test. */
const START_ENV = { ...process.env };
export function testGit(args: string[], o: { cwd?: string; env?: Record<string, string | undefined>; input?: string | Uint8Array } = {}): GitAnswer {
  const r = Bun.spawnSync(["git", ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: { ...(o.env ?? START_ENV), LC_ALL: "C" }, stdin: o.input === undefined ? "ignore" : Buffer.from(o.input), stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
  return new GitAnswer(args.join(" "), r.exitCode ?? -1, r.stdout as any, `${r.stderr!.toString().trim()}${r.signalCode ? ` (ended by ${r.signalCode})` : ""}`);
}
