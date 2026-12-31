// What a test starts ends with it, however the test ends (killed from outside, at a time limit, with Ctrl+C, Windows too).
// `launchBrowser` (tools/ui-shot.ts) and `startTestServer` (tools/test-server.ts) call `tie(kind, path)` before they start
// their program. The first call starts one guard for this process: a program apart, that no signal to the test's group or
// tree reaches. Once the test is gone, it ends every program that names a tied folder, with all it started, and deletes a
// browser's profile. By the folder's own name and not by descent: a Flatpak browser runs most of itself outside the tree
// of the command that started it.
// A guard first ends what a test without one left in this temp folder (`sweep`): only programs whose test is gone.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { bornMark, browserIn, endPrograms, programs, stillRuns, type Program } from "../server/os";
import { until } from "./wait";

const WIN = process.platform === "win32", LINUX = process.platform === "linux";
/** folder: the test's own temp folder, for the stand-in programs a server that ended before left (Bun with a file of it) */
export type Kind = "browser" | "server" | "folder";
interface Tied { kind: Kind; path: string }
const RECORD = /^test-guard-(\d+)-(\w*)\.txt$/; // not `apad-*`: the selftest counts those as left behind while this guard still ends its work
const PROFILE = /^ui-shot-profile-/;

/** As the test was started: one that makes its own temp folder its home takes that folder away, and Windows' PowerShell,
 *  asked by the guard afterwards, would make it again. */
const ENV = { ...process.env };
let record = "";
/** From now on the programs that name `path` (a browser's profile, a server's state folder) end with this process. */
export function tie(kind: "browser" | "server", path: string): void {
  let lines = `${kind}\t${path}\n`;
  if (kind === "server") { const root = tmpdir(), t = [root, (() => { try { return realpathSync.native(root); } catch { return root; } })()].find((r) => path.startsWith(join(r, "apad-"))); if (t) lines += `folder\t${join(t, relative(t, path).split(sep)[0])}\n`; }
  if (record) { appendFileSync(record, lines); return; }
  const f = join(tmpdir(), `test-guard-${process.pid}-${bornMark(process.pid)}.txt`);
  writeFileSync(f, lines, { mode: 0o600, flag: "wx" }); record = f;
  // The record goes by the environment: a command line that named this temp folder would count as a program left in it.
  // In between stands a program that ends at once, so that ending the test's whole tree does not reach the guard.
  // PLAYBOOK_ENDS_WITH: the playbook's bin/strays reports no guard whose test still runs.
  const env = { ...ENV, APAD_TEST_GUARD: f, PLAYBOOK_ENDS_WITH: String(process.pid) }, me = [process.execPath, import.meta.path];
  const argv = WIN ? [...me, "start"] : ["sh", "-c", `"$@" &`, "sh", ...me, "watch"];
  spawn(argv[0], argv.slice(1), { detached: true, stdio: "ignore", windowsHide: true, env, cwd: dirname(process.execPath) }).unref();
}

const same = (s: string) => (WIN ? s.toLowerCase().replace(/\//g, "\\") : s);
/** A shell that runs a script of this folder: one whose starter ended before it descends from nothing any more. The lines
 *  come without quotes (`programs`), so on Windows the shell's own path may hold spaces (C:\Program Files\Git). */
const SHELL = WIN ? /^(?:[^"]*?[\\/])?(?:ba|da)?sh\.exe\s+/ : /^(?:\S*\/)?(?:ba|da)?sh\s+/;
const shellRuns = (line: string, path: string): boolean => { const l = same(line).replace(/"/g, ""), m = SHELL.exec(l); return !!m && l.slice(m[0].length).startsWith(same(`${path}${sep}`)); };
/** Does this command line give `path` to a browser as its profile, or to APAD's server as its state folder? */
const names = (line: string, t: Tied): boolean => t.kind === "browser" ? browserIn(line, t.path) : t.kind === "folder" ? same(line).startsWith(same(`${process.execPath} ${t.path}${sep}`)) || shellRuns(line, t.path) : /[\\/]main\.ts /.test(line) && `${same(line).trimEnd()} `.includes(same(`--state ${t.path} `));
/** Ends every program that names one of these, and what it started. */
export const endNaming = async (tied: Tied[]): Promise<void> => { if (tied.length) await endPrograms((line) => tied.some((t) => names(line, t))); };
async function drop(profile: string): Promise<void> { if (PROFILE.test(basename(profile))) await until(() => { rmSync(profile, { recursive: true, force: true }); return !existsSync(profile); }, 0, 500); } // Windows: once nothing holds its files any more
const parse = (t: string) => t.split("\n").map((l) => l.split("\t")).filter((x) => ["browser", "server", "folder"].includes(x[0]) && !!x[1]).map(([kind, path]) => ({ kind: kind as Kind, path }));
async function finish(tied: Tied[]): Promise<void> { await endNaming(tied); for (const t of tied) if (t.kind === "browser") await drop(t.path); }

/** Ended and not yet collected by its starter counts as gone. */
const gone = (pid: number, mark: string): boolean => { if (!stillRuns(pid, mark)) return true; if (!LINUX) return false; try { const s = readFileSync(`/proc/${pid}/stat`, "utf8"); return /^[ZX]/.test(s.slice(s.lastIndexOf(")") + 2)); } catch { return true; } };
/** Was the program's starter gone before now? Linux: then the system's first process, or the user's, has taken it over. */
function orphan(p: Program): boolean {
  if (WIN) { const a = bornMark(p.ppid), b = bornMark(p.pid); return !!b && (!a || BigInt(a) > BigInt(b)); } // no such program, or a later one with its number
  if (p.ppid === 1) return true;
  try { return readFileSync(`/proc/${p.ppid}/comm`, "utf8").trim() === "systemd"; } catch { return false; }
}
/** What tests that are gone left in `tmp`: by the record of a guard that was ended too, and, from a test without a guard, a
 *  test browser (its profile's name) or the server of a screen test, whose starter is gone. Anything else is left alone,
 *  also what lies in the temp folder of a test that runs (it holds the record of a guard): that is swept from within. */
export async function sweep(tmp = tmpdir()): Promise<void> {
  const root = same((() => { try { return realpathSync.native(tmp); } catch { return tmp; } })()).replace(/[\\/]+$/, "") + (WIN ? "\\" : "/"), left: Tied[] = [], done: string[] = [];
  const busy = (path: string): boolean => { for (let d = dirname(path), last = path; d !== last && same(d).startsWith(root); last = d, d = dirname(d)) try { if (readdirSync(d).some((n) => { const m = n.match(RECORD); return !!m && !gone(Number(m[1]), m[2]); })) return true; } catch {} return false; };
  for (const n of readdirSync(tmp)) {
    const m = n.match(RECORD), f = join(tmp, n); if (!m || !gone(Number(m[1]), m[2])) continue;
    try { const s = lstatSync(f); if (!s.isFile() || (process.getuid && s.uid !== process.getuid())) continue; await Bun.sleep(1000); left.push(...parse(readFileSync(f, "utf8"))); done.push(f); } catch {} // gone within that second: its own guard did it
  }
  for (const p of await programs()) {
    const dir = p.line.match(/ --user-data-dir=(.*?[\\/]ui-shot-profile-[^\\/\s]+)(?= |$)/)?.[1], state = p.line.match(/[\\/]main\.ts .*--state (.*?)(?= --|\s*$)/)?.[1];
    if (dir && / --remote-debugging-port=/.test(p.line) && !/ --type=/.test(p.line) && same(dir).startsWith(root) && orphan(p) && !busy(dir)) left.push({ kind: "browser", path: dir });
    if (state && !/ --daemon/.test(p.line) && same(state).startsWith(`${root}apad-ui`) && orphan(p) && !busy(state)) left.push({ kind: "server", path: state }); // --daemon: its starter ends by design
  }
  if (left.length) await finish(left);
  for (const f of done) rmSync(f, { force: true }); // only now: when the work failed, the next test does it
}

if (import.meta.main) {
  const f = process.env.APAD_TEST_GUARD ?? "", m = basename(f).match(RECORD), mode = process.argv[2];
  if (!m || (mode !== "start" && mode !== "watch")) { console.error("tools/test-guard.ts is started by the tests themselves (tie)"); process.exit(2); }
  if (mode === "start") { spawn(process.execPath, [import.meta.path, "watch"], { detached: true, stdio: "ignore", windowsHide: true, env: process.env }).unref(); process.exit(0); }
  for (const s of ["SIGHUP", "SIGINT", "SIGTERM"] as const) process.on(s, () => {}); // its end is the test's end
  const swept = process.env.APAD_SELFTEST_TMP ? null : sweep(dirname(f)).catch(() => {}); // in the selftest the folder is the run's own: its start swept the one around it
  let text = ""; const read = () => { try { text = readFileSync(f, "utf8"); } catch {} }; // the last one read counts when the folder went first
  while (!gone(Number(m[1]), m[2])) { read(); await Bun.sleep(250); }
  read(); await finish(parse(text)); rmSync(f, { force: true }); await swept; process.exit(0);
}
