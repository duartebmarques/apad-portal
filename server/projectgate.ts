// D134: guardrails for projects. The playbook's bin/gate does the work: copied into a project's git folder as its three
// hooks, it refuses a commit with a key in it, and on main code that did not pass the project's self-test; `git selftest`
// runs that test and records the result. APAD switches it on in each project it makes (playbook.ts stamp), after one yes
// in the projects that were there before, keeps the copy current when a session opens, and says in the project's dialog
// how the self-test stands. That is read from the record and from git's lists of files: APAD never starts a project's test.
// A project with hooks of its own is left alone until the switch is pressed in it: then APAD's checks go in beside them
// (`join`), and nothing of its own is changed. A second working folder and a folder inside a repository have no checks of their own: theirs
// are those of the repository they belong to (`checksOf`). APAD's own commits run without hooks (gitsafe.ts), as before.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { checkEnv } from "./gitcheck";
import { gateCall, inFolder, literalPaths, parseZ, refusal, repoGuard } from "./gitsafe";
import { run, WIN, writeAtomic } from "./os";
import { inside, key, real, samePath } from "./paths";
import { findGitDir, lookUp } from "./place";
import { redact } from "./redact";
import { CHECKS_FIX, TEST_FIX, type HooksFolder } from "./say";
import { limit } from "./testswitch";
import { flow } from "./recorder";

/** What a project has of its own where APAD's checks would be. `hooks`: those of HOOKS that git really starts there, in its order; none of
 *  them can be there all the same (a file git cannot start, a folder with other hooks); one that holds only APAD's lines is none. `path`: git takes the hooks from this folder
 *  (core.hooksPath), named from the project when inside it. `alias`: `git selftest` is something else there. */
export interface Own { hooks: string[]; path?: string; alias?: true }
/** `of`: the repository these checks belong to, where the project is a second working folder of it or a folder inside it: the switch acts there.
 *  `state`: own = the project has checks of its own and APAD's are not on; partly = on, but something else stands in place of some of
 *  ours (`missing`), since before the press or put there later; `idle`: in place of all three hooks, so nothing of APAD's runs yet;
 *  `added`: the press put APAD's checks in beside the project's own, and the two have not all run together since;
 *  `never`: checks of ours that the project's own tool cannot start at all, so that nothing is left to do about them (also with on);
 *  `loose`: a merge setting of the project's own lets work reach its main branch without the project's test (also with on). Both are said before the checks are on too, as what would be so then;
 *  none = never switched on; unknown = its history is kept where APAD does not look (`elsewhere`), or how its checks stand could not be read (`unread`, see `told`): nothing is known, and there is no switch; `has`: with own, and with off where there is any, the same in both; `left`: with own and off, the project's files that
 *  hold a line that starts APAD's check: it does nothing meanwhile; `why`: what keeps them off; `drive`: this drive can start none. `test`: how the self-test stands, when it is on.
 *  `at`: when it last ran, ms. `branch`: the work is on this branch and not on `main` yet. */
export interface GateView { path: string; of?: string; state: "on" | "partly" | "off" | "none" | "own" | "unknown"; unread?: true; missing?: string[]; never?: string[]; loose?: true; idle?: true; added?: true; has?: Own; left?: string[]; why?: string; drive?: true; test?: "none" | "never" | "passes" | "fails" | "changed"; at?: number; branch?: string; main?: string; /** a problem a press solves: its kind (server/fixes.ts) */ fix?: string; /** a second one: another program's check stands in place of one of ours */ fixChecks?: string }
type What = "install" | "join" | "refresh" | "status" | "remove";
export const gateScript = (pb: string) => join(pb, "bin", "gate").replaceAll("\\", "/");

/** What the script's exit code says (its header); null = it could not do it. */
const STATES: Record<number, GateView["state"] | "old"> = { 0: "on", 1: "old", 4: "own", 5: "partly" };
interface Said { state: GateView["state"] | "old"; missing?: string[]; never?: string[]; loose?: true; why?: string }
/** It could not do it; `cause`: a sentence for the user, "" = not known, and then that is said. */
interface Failed { state: "failed"; cause: string }
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };

/** The hooks bin/gate puts in, in the order git starts them. */
const HOOKS = ["pre-commit", "pre-merge-commit", "pre-push"];
/** Where git takes a project's hooks from. `own`: core.hooksPath names another folder than the one in .git; `outside` the project. */
interface Place { folder: string; own: boolean; outside: boolean; alias: boolean; /** a merge setting of the project's own */ loose: boolean; /** nothing says that a merge makes a commit, which bin/gate sets */ bare: boolean }
/** husky (9) has git look in `<its folder>/_`, where it writes a starter for every hook anew at each install; what the project wants done stands in
 *  `<its folder>/<hook>`, and the starter does nothing where that is missing. Two forms: `index.js` of husky 9.0.1 to 9.1.0, and of 9.1.7
 *  (https://unpkg.com/husky@9.0.11/index.js, https://unpkg.com/husky@9.1.7/index.js); the older ones write no starter for pre-merge-commit */
const started = (folder: string, hook: string) => basename(folder) === "_" && /^\s*\. "(\$\(dirname (-- )?"\$0"\)|\$\{0%\/\*\})\/h"\s*$/m.test(read(join(folder, hook)));
const wordsIn = (folder: string, hook: string) => join(started(folder, hook) ? dirname(folder) : folder, hook);
const isFile = (f: string) => { try { return statSync(f).isFile(); } catch { return false; } };
/** Does git start this hook? It runs none that is no program. */
const runs = (folder: string, hook: string) => { const f = join(folder, hook); try { return statSync(f).isFile() && (WIN || !!(statSync(f).mode & 0o111)) && isFile(wordsIn(folder, hook)); } catch { return false; } };
const ours = (f: string) => read(f).split("\n")[1]?.startsWith("# commit-gate") ?? false; // as bin/gate tells its own file

/** Where a project's checks are: `home` = the folder whose .git holds them, `top` = the checkout the project lies in. Both are the project itself,
 *  but for a second working folder (git takes a hooks folder that is named from the project from that very checkout) and a folder inside a repository. */
export interface Seat { home: string; top: string }
/** null = no history that APAD's checks could go into (none at all, a submodule, a working folder of a repository without one of its own). */
export function checksOf(dir: string): Seat | null {
  if (ownHistory(dir)) return { home: dir, top: dir };
  const at = lookUp(dir); return at && ownHistory(at.main) ? { home: at.main, top: at.top } : null;
}
/** The folder whose .git holds the checks of `dir`; `dir` itself where there is none. */
const homeOf = (dir: string) => checksOf(dir)?.home ?? dir;
/** Is this a folder with a history that `checksOf` has no place for: a submodule, or a working folder of a repository without a folder of its own? */
function elsewhere(dir: string): boolean { const at = lookUp(dir), git = at && findGitDir(at.top); return !!git && existsSync(git); }
const within = (f: string, s: Seat) => [s.top, s.home].some((d) => { const r = real(d); return !!r && inside(f, r); });

/** Does a line of this file, no comment, name the copy of our check that stands beside the record? */
const starts = (f: string, hook: string) => read(f).split("\n").some((l) => !/^\s*#/.test(l) && new RegExp(`commit-gate/${hook}(?![\\w.-])`).test(l));
/** A hook of another program that itself starts our check, from the copy under the hook's name beside the record (what the kind apad:checks asks for): both run,
 *  so nothing is missing. The script counts only its own file as ours and keeps no such copy, so that is done here. */
function joined(s: Seat, at: Place, hook: string, gate: string): boolean {
  if (!HOOKS.includes(hook) || !runs(at.folder, hook)) return false;
  const copy = join(s.home, ".git", "commit-gate", hook), file = real(wordsIn(at.folder, hook)); if (!file || !within(file, s) || !starts(file, hook)) return false;
  const now = read(gate); if (!now) return false; try { if (!existsSync(copy) || (lstatSync(copy).isFile() && read(copy) !== now)) writeAtomic(copy, now, 0o755); } catch { return false; }
  return lstatSync(copy).isFile();
}
/** Does the file do nothing but start our check, as the session of apad:checks writes it where the project had no such hook? Each statement has to be one
 *  of a few known forms; with any other the file counts as the project's own. */
function oursAlone(f: string, hook: string): boolean {
  const vars: Record<string, string> = {}; let ran = false; // `@`: the git folder that all checkouts share
  const word = (w: string) => w.replace(/^"(.*)"$/, "$1").replace(/\$\{(\w+)\}|\$(\w+)/g, (_m, a, b) => vars[a ?? b] ?? "?");
  const text = read(f).split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n").replace(/(?:\$\(|`)\s*git rev-parse (?:--path-format=absolute )?--git-common-dir(?: 2>\s*\/dev\/null)?\s*(?:\)|`)/g, "@");
  for (const part of text.split(/[\n;]|&&|\|\|?/)) {
    const s = part.trim().replace(/^(?:(?:if|then|else|!)\s+)+/, ""); let m: RegExpExecArray | null;
    if (/^(?:then|else|fi|set -[eu]+|exit(?: 0| "?\$\?"?)?)?$/.test(s)) continue;
    if ((m = /^(\w+)=(.*)$/.exec(s))) { const v = m[2] === "$(cat)" ? "list" : /^"?\$\?"?$/.test(m[2]) ? "code" : word(m[2]); if (v !== "list" && v !== "code" && !/^@[\w./-]*$/.test(v)) return false; vars[m[1]] = v; continue; }
    if ((m = /^exit ("?\$\{?\w+\}?"?)$/.exec(s)) && word(m[1]) === "code") continue;
    if ((m = /^(?:printf '%s(?:\\n)?'|echo) ("\$\{?\w+\}?")$/.exec(s)) && word(m[1]) === "list") continue;
    if ((m = /^(?:\[ (?:! )?-[efrsx] (\S+) \]|test (?:! )?-[efrsx] (\S+))$/.exec(s)) && word(m[1] ?? m[2]).startsWith("@")) continue;
    if ((m = /^(?:exec )?(?:\/bin\/)?sh (\S+)(?: "\$@")?$/.exec(s)) && word(m[1]) === `@/commit-gate/${hook}`) { ran = true; continue; }
    return false;
  }
  return ran;
}
/** A check git can never start here: husky writes the starters of its folder itself, and has none for it (9.0 for pre-merge-commit). Never said of the
 *  check that stops keys: without it nothing may read as protected. */
const cannot = (at: Place, hook: string) => hook !== "pre-commit" && HOOKS.includes(hook) && !at.outside && HOOKS.some((h) => started(at.folder, h)) && !existsSync(join(at.folder, hook));

/** The command on the "- self-test" line of agent/TOOLS.md, as bin/gate reads it; "" = none yet. */
export function selfTestCommand(tools: string): string {
  for (const l of tools.split(/\r?\n/)) {
    const m = /^(?:- self-test| .*- self-test).*? — `([^`]*)`/.exec(l) ?? /^- self-test[^`]*`([^`]*)`/.exec(l);
    if (m) return m[1] === "<command>" ? "" : m[1];
  }
  return "";
}
/** The newest run in the record of a project; null = none (a damaged line counts as none, as in bin/gate). */
export function lastRun(gitDir: string): { ok: boolean; tree: string; at: number } | null {
  const m = read(join(gitDir, "commit-gate", "results")).split("\n").map((l) => /^1\t(pass|fail)\t([0-9a-f]{40,64})\t([\dTZ:-]+)\t\d+\t\d+$/.exec(l)).filter(Boolean).pop();
  return m ? { ok: m[1] === "pass", tree: m[2], at: Date.parse(m[3]) || 0 } : null;
}
/** What bin/gate names beside the checks that something else took: a merge setting of the project's own. */
const FF = "fast-forward";
/** Why none of them can run, as bin/gate says it. */
const NO_RIGHTS = /cannot mark a file as a program/;
/** A folder or file as it is named from the checkout it lies in; `whole`, or outside of that: with its whole path. */
const shown = (top: string, f: string, whole = false) => (samePath(f, top) && !whole ? "." : inside(f, top) && !whole ? relative(top, f) : f).replaceAll("\\", "/");
const isCode = (f: string) => !/^(agent|docs)\/|\.md$|(^|\/)\.gitignore$/i.test(f); // bin/gate's own rule
/** A history of the project's own: the folder's .git is a folder (not a part of a larger project, not a second working folder). */
const ownHistory = (dir: string) => { try { return statSync(join(dir, ".git")).isDirectory(); } catch { return false; } };
/** Was it switched on or off there? "" = neither. Read from the project's git settings file: no program for each project each time. */
const known = (dir: string) => /^\s*\[gate\][^[]*?^\s*state\s*=\s*(\w+)/m.exec(read(join(dir, ".git", "config")))?.[1] ?? "";
/** What APAD notes in the project beside it (`apad.gate-…`). put: it was there before, the yes for all put it in; paused: the
 *  setting took it out, and a later setting brings it back; chosen: switched on by the user where the setting says no; beside: put in
 *  by the press in a project with checks of its own, until nothing of ours is missing any more; pressed: the user pressed its own switch on, so a later
 *  yes for all joins it again although it has checks of its own; only its own switch-off forgets that. */
type Mark = "put" | "paused" | "chosen" | "beside" | "pressed";
/** All that bin/gate writes in a project, to tell whether a run that failed changed something. */
const written = (dir: string) => { const g = join(dir, ".git"), own = join(g, "commit-gate"); let names: string[] = []; try { names = readdirSync(own).sort(); } catch {} return JSON.stringify([read(join(g, "config")), HOOKS.map((h) => read(join(g, "hooks", h))), names.map((n) => [n, read(join(own, n))])]); };
/** Why the script failed, by what it and git printed. */
function causeOf(err: string, late: boolean): string {
  if (late) return "It took too long and was stopped. Try again.";
  if (/ENOSPC|EDQUOT|no space left|disk full|not enough space|quota exceeded/i.test(err)) return "The disk is full. Free some space, then try again.";
  if (/permission denied|access is denied|not permitted|read-only file system/i.test(err)) return "APAD is not allowed to write in the folder .git of this project. Give your user the right to change that folder, then try again.";
  if (/could not lock config file/i.test(err)) return "Another program is changing this project's git settings. Wait until it is done, then try again. If none is at work, one that was stopped left the file .git/config.lock behind.";
  const own = err.split("\n").map((l) => /^(?:fatal|error|mkdir|cp|mv|chmod): (.+)/.exec(l.trim())?.[1]).filter(Boolean).pop(); // one line; what git may add to it are commands
  return own ? `The reason, in the system's own words: ${redact(own).slice(0, 200).replace(/[.:]?$/, ".")}` : "";
}
const marked = (dir: string, m: Mark) => new RegExp(`^\\s*gate-${m}\\s*=`, "m").test(read(join(dir, ".git", "config")));

export interface GateDeps { pb: () => string; /** the setting: in all projects, only in those made with APAD, in none; null = never answered */ on: () => "yes" | "new" | "no" | null; projects: () => string[]; ending: () => boolean }
/** What the yes for all projects says of one (the card, and the page Keep my work safe), by the view its dialog shows: on = each check that can run there does (`never` and
 *  `loose` leave nothing to do); off = the user's own choice; needs = all else, also what could not be read, and a last press that was `refused`. */
type Word = "on" | "off" | "needs";
const wordOf = (v: GateView | null, refused: boolean): Word => refused ? "needs" : v?.state === "on" ? "on" : v?.state === "off" && !v.why ? "off" : "needs";
export class Gates {
  private line: Promise<unknown> = Promise.resolve(); // one at a time: two at once would meet at the project's git settings
  private no = new Map<string, { why: string; on: boolean }>(); // why the last press in a project was refused, and what it wanted
  private own = new Set<string>(); // asked once: projects with hooks of their own
  private looked: { on: ReturnType<GateDeps["on"]> } | null = null; // the last look at all projects that came to its end
  private words = new Map<string, Word>(); // what the last look at each project found
  private files = new Map<string, string>(); // what stood in its git folder then
  private looks = new Map<string, number>(); // how many looks at a project began: one that a newer one overtook says nothing
  private userHooks: string | null = ""; // the hooks folder set for the whole computer, as the last round found it
  private going = 0; // rounds that are not over
  private rounds: Promise<void> = Promise.resolve();
  private answers = 0; // how often the setting changed
  constructor(private d: GateDeps) {}

  private async script(dir: string, what: What): Promise<Said | null> { const s = await this.start({ home: dir, top: dir }, what); return s.state === "failed" ? null : s; }
  /** `status` is asked in the checkout itself; all that writes goes to the repository's own folder. */
  private start(s: Seat, what: What): Promise<Said | Failed> {
    const dir = what === "status" ? s.top : s.home;
    const failed = (cause: string): Failed => ({ state: "failed", cause }), go = async (): Promise<Said | Failed> => {
      const gate = gateScript(this.d.pb()); if (!existsSync(gate)) return failed("The playbook, where these checks come from, is missing on this computer or too old."); if (!ownHistory(s.home)) return failed(elsewhere(s.top) ? "The history of this folder is kept in another place, which APAD does not look into." : "This folder has no history of its own, so there is nothing to check.");
      const env = checkEnv(), args = await repoGuard(dir, env, "git", undefined, "outside"), no = refusal(args); if (no) return failed(`APAD starts no git in this project: ${no}.`);
      const r = await run(gateCall(args, dir, what), { cwd: dir, env: { ...env, GATE: gate }, timeout: limit(30_000) });
      const state = what === "remove" ? (r.code === 0 ? "off" : null) : r.code === 3 ? (/gate: off/.test(r.out) ? "off" : "none") : STATES[r.code] ?? null;
      if (!state) console.error(`apad: the guardrails of a project (${what}): ${(r.err.trim() || `exit ${r.code}`).slice(-300)}`);
      if (!state) return failed(causeOf(r.err, r.killed)); if (what === "remove") return { state };
      const lost = /partly on — without (.+)/.exec(r.out)?.[1].trim().split(" "); if (!lost) return { state, why: /gate: off — (.+)/.exec(r.out)?.[1].trim() };
      const loose = lost.includes(FF), at = lost.some((h) => HOOKS.includes(h)) ? await this.place({ ...s, top: dir }, args, env) : null, open = lost.filter((h) => h !== FF && (!at || !joined({ ...s, top: dir }, at, h, gate))), never = open.filter((h) => at && cannot(at, h)), missing = open.filter((h) => !never.includes(h));
      return { state: missing.length ? state : "on", ...(missing.length && { missing }), ...(never.length && { never }), ...(loose && { loose }) };
    };
    const p = this.line.then(go, go); this.line = p.catch(() => {}); return p;
  }

  /** Where git takes the hooks from; null = git did not say. Not asked of `git rev-parse --git-path hooks`: the guard's own core.hooksPath would be the answer. */
  private async place(s: Seat, args: string[], env: Record<string, string>): Promise<Place | null> {
    // no --type: with one, git stops at the first of them that stands there without a value
    const ask = (...cmd: string[]) => run(inFolder("git", args, s.top, ["config", ...cmd]), { cwd: s.top, env, timeout: limit(15_000) }), r = await ask("--show-scope", "-z", "--get-regexp", "^(core\\.hookspath|alias\\.selftest|merge\\.ff|branch\\.(main|master)\\.mergeoptions)$"); if (r.code !== 0 && r.code !== 1) return null; // 1: neither is set
    const said = r.out.split("\0"), set: Record<string, string> = {}; for (let i = 0; i + 1 < said.length; i += 2) if (said[i] !== "command") { if (said[i + 1] === "core.hookspath") return null; /* without a value: an older git stops at it, whatever it is asked; no git says a folder */ for (const { key, value } of parseZ(said[i + 1])) set[key] = value; }
    if (/^(~|%\(prefix\)|:\(optional\))/.test(set["core.hookspath"] ?? "")) { const p = await ask("--type=path", "-z", "--default", set["core.hookspath"], "--get", "gate.nopath"), at = p.code === 0 ? p.out.split("\0")[0] : ""; if (at) set["core.hookspath"] = at; else if ((p.code === 0 || p.code === 1) && !p.killed && set["core.hookspath"].startsWith(":(optional)")) delete set["core.hookspath"]; /* git from 2.52: such a folder that is not there is as if none were set */ else return null; } // git's own reading of it, as bin/gate asks for it
    const plain = join(s.home, ".git", "hooks"), to = set["core.hookspath"], alias = !!set["alias.selftest"] && !/commit-gate/.test(set["alias.selftest"]); if (!real(s.top)) return null;
    const ff = set["merge.ff"], ways = ["main", "master"].map((b) => set[`branch.${b}.mergeoptions`]), loose = ff !== undefined ? ff !== "false" : ways.some((w) => w !== undefined && !w.includes("--no-ff")), bare = ff === undefined && ways.includes(undefined as any); // as bin/gate judges it
    const folder = to === undefined ? plain : !to ? resolve("/") : resolve(s.top, to), is = real(folder), usual = real(plain), own = to !== undefined && !samePath(is ?? folder, usual ?? plain);
    return { folder, own, alias, loose, bare, outside: is ? !within(is, s) : ![s.top, s.home].some((d) => inside(folder, d)) };
  }
  private async placeOf(s: Seat): Promise<Place | null> { const env = checkEnv(), args = await repoGuard(s.top, env, "git", undefined, "outside"); return refusal(args) ? null : this.place(s, args, env); }
  /** What the project has of its own (`has`; left out = nothing), and its files with a line that starts APAD's check; null = it could not be read, which no line may take for nothing. */
  private async there(s: Seat): Promise<{ has?: Own; left: string[]; would: Pick<GateView, "never" | "loose"> } | null> {
    const at = await this.placeOf(s); if (!at) return null; const theirs = (h: string) => !ours(join(at.folder, h)) && !oursAlone(wordsIn(at.folder, h), h), hooks = HOOKS.filter((h) => runs(at.folder, h) && theirs(h));
    const idle = !at.own && HOOKS.some((h) => lstatSync(join(at.folder, h), { throwIfNoEntry: false }) && theirs(h)); // in the way, though git cannot start it
    const folders = [join(s.home, ".git", "hooks"), at.folder, ...(HOOKS.some((h) => started(at.folder, h)) ? [dirname(at.folder)] : [])], left = new Set<string>();
    for (const d of folders) for (const h of HOOKS) { const f = join(d, h), is = isFile(f) ? real(f) : null; if (is && within(is, s) && !ours(f) && starts(f, h)) left.add(shown(s.top, f)); }
    const never = HOOKS.filter((h) => cannot(at, h)); return { would: { ...(never.length && { never }), ...(at.loose && { loose: true as const }) }, left: [...left], ...((hooks.length || at.own || at.alias || idle) && { has: { hooks, ...(at.own && { path: shown(s.top, at.folder, at.outside) }), ...(at.alias && { alias: true as const }) } }) };
  }
  /** The folder a session has to work in to have both run, when it is not the one in .git; null = it could not be read. A session that does not
   *  begin in the checkout's top folder gets it with its whole path. */
  async folder(dir: string): Promise<{ folder?: HooksFolder } | null> {
    const s = checksOf(dir), at = s && await this.placeOf(s); if (!s || !at) return null; const far = !samePath(real(dir) ?? dir, real(s.home) ?? s.home), name = (folder: string) => shown(s.top, folder, far || at.outside);
    if (!at.own) return far ? { folder: { path: name(at.folder) } } : {}; if (at.outside) return { folder: { path: name(at.folder), outside: true } };
    const starters = HOOKS.some((h) => started(at.folder, h)), folder = starters ? dirname(at.folder) : at.folder, top = inside(real(folder) ?? folder, real(s.top) ?? s.top) ? s.top : s.home;
    // in .git it is this computer's alone; else whatever git has or would take of it goes to everybody who gets the project
    const env = checkEnv(), args = await repoGuard(top, env, "git", undefined, "outside"), cmd = ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", shown(top, folder)]; if (refusal(args)) return null;
    const r = await run(inFolder("git", args, top, cmd), { cwd: top, env: { ...env, ...literalPaths(cmd) }, timeout: limit(15_000) }); if (r.code !== 0) return null;
    return { folder: { path: name(folder), ...(starters && { starters: name(at.folder) }), ...(r.out && { shared: true }) } };
  }

  private async mark(dir: string, m: Mark, on: boolean) { if (marked(dir, m) !== on) await this.note(dir, `apad.gate-${m}`, on ? "1" : null); }
  /** A project that APAD made while the setting says no: a later setting puts the guardrails in. */
  async made(dir: string): Promise<void> { if (ownHistory(dir) && !known(dir)) await this.mark(dir, "paused", true); }
  /** One git setting of a project; `value` null = taken out. */
  private async note(dir: string, name: string, value: string | null) {
    const env = checkEnv(), args = await repoGuard(dir, env, "git", undefined, "outside"); if (refusal(args)) return;
    await run(inFolder("git", args, dir, value === null ? ["config", "--local", "--unset-all", name] : ["config", "--local", name, value]), { cwd: dir, env, timeout: limit(15_000) });
  }
  /** Does the setting want it in this project? yes: in all; new, or not answered: in those made with APAD; no: in none. */
  private wanted(dir: string): boolean { const on = this.d.on(); return on === "yes" || (on !== "no" && !marked(dir, "put") && (known(dir) === "on" || marked(dir, "paused"))); }
  /** Every project as the setting says. What the user switched on
   *  or off in one project stays. One at a time: a second one would take what the first is in the middle of for the user's own switch. */
  round(): Promise<void> { this.going++; const p = this.rounds.then(() => this.each()).finally(() => { this.going--; }); this.rounds = p.catch(() => {}); return p; }
  private async each(): Promise<void> {
    const on = this.d.on(), gatesFlow = flow("gates"), nth = this.answers, script = existsSync(gateScript(this.d.pb())); let whole = true; if (this.looked?.on !== on) this.own.clear(); // a new answer: each is asked anew
    try {
      if (on === "yes") { const was = this.userHooks; this.userHooks = await this.hooksForAll(); if (this.userHooks !== was || this.userHooks !== "") this.files.clear(); } // it counts in every project, and no file of theirs tells
      const speak = new Set(this.speaking());
    if (script || on === "yes") for (const p of this.d.projects()) {
      if (this.d.ending() || this.d.on() !== on || nth !== this.answers) { whole = false; return; }
      gatesFlow.step("look"); if (script && ownHistory(p)) await this.asSet(p, () => gatesFlow.step("install"));
      if (on === "yes" && speak.has(p) && !this.same(p)) await this.look(p).catch(() => {});
    }
    } finally { gatesFlow.end(); if (whole && nth === this.answers) this.looked = { on }; }
  }
  /** The listed projects that the yes for all speaks of: all but a second working folder of a repository, or a folder inside one, that is listed itself and speaks for them. */
  private speaking(): string[] {
    const all = this.d.projects(), is = (d: string) => key(real(d) ?? d); let homes: Set<string> | undefined;
    return all.filter((p) => { if (ownHistory(p)) return true; const at = checksOf(p); return !at || !(homes ??= new Set(all.filter(ownHistory).map(is))).has(is(at.home)); });
  }
  /** core.hooksPath as it is set outside of every project (the user's and the system's git settings, and the names of files they take in only for some folders); "" = not set, null = git did not say. */
  private async hooksForAll(): Promise<string | null> {
    const r = await run(["git", `--git-dir=${join(this.d.pb(), "no-repository")}`, "config", "-z", "--get-regexp", "^(core\\.hookspath|includeif\\..*\\.path)$"], { env: checkEnv(), timeout: limit(15_000) }); return r.code === 0 ? r.out : r.code === 1 ? "" : null;
  }
  /** Is what the last look found still so, by the files? Asked anew is a project that needs the user, and one with a hooks folder of its own, which lies elsewhere. */
  private same(p: string): boolean { const k = key(p), w = this.words.get(k), home = homeOf(p); return !!w && w !== "needs" && this.files.get(k) === written(home) && !/hookspath/i.test(read(join(home, ".git", "config"))); }
  /** One project as the setting says; one with checks of its own only where the user pressed its own switch on before. */
  private async asSet(p: string, installs: () => void): Promise<void> {
    const k = key(p), is = known(p), want = this.wanted(p);
    if (is === "off" || marked(p, "chosen") || (is === "on" && want)) return;
    if (is === "on") { if (await this.script(p, "remove")) { await this.mark(p, "beside", false); await this.mark(p, "paused", true); await this.note(p, "gate.state", null); } return; }
    if (!want || this.own.has(k)) return;
    installs(); let r = await this.script(p, "install"); if (r?.state === "own" && marked(p, "pressed")) { r = await this.script(p, "join"); if (r?.state === "on" || r?.state === "partly") await this.mark(p, "beside", !!r.missing); }
    const s = r?.state; if (s === "own") this.own.add(k);
    if (s === "on" || s === "partly") { if (marked(p, "paused")) await this.mark(p, "paused", false); else await this.mark(p, "put", true); }
  }
  /** The setting changed: what the last look found is no answer to it. */
  anew(): void { this.answers++; this.looked = null; }
  /** How the yes for all projects went, by what the last look at each found: `on` = in how many the checks run, `own` = those that still
   *  need the user, whatever the cause. Not settled: a look at all of them since that answer is not over, or one was listed since (`fresh`: and no look is under way). */
  left(): { settled: boolean; own: string[]; on: number; fresh?: true } {
    if (this.d.on() !== "yes" || this.looked?.on !== "yes") return { settled: false, own: [], on: 0 }; const all = this.speaking(), are = (w: Word) => all.filter((p) => this.words.get(key(p)) === w);
    if (all.some((p) => !this.words.has(key(p)) && (checksOf(p) || elsewhere(p)))) return { settled: false, own: [], on: 0, ...(!this.going && { fresh: true as const }) };
    return { settled: true, own: are("needs"), on: are("on").length };
  }
  /** A session opens there: where it is on, the copy becomes the playbook's of now. */
  async refresh(dir: string): Promise<void> { if (ownHistory(dir) && known(dir)) await this.script(dir, "refresh"); }
  /** The switch in the project's settings; why not, or null. Only this press puts APAD's checks in beside a project's own; the setting for all projects brings back what it put there. */
  async tell(dir: string, on: boolean): Promise<string | null> {
    const k = key(homeOf(dir)); let why: string | null = `The safety checks were not turned ${on ? "on" : "off"}.`;
    try { return why = await this.press(dir, on); } finally {
      if (why) this.no.set(k, { why, on }); else this.no.delete(k);
      const home = checksOf(dir)?.home; if (home && !samePath(home, dir)) for (const p of this.speaking()) { const h = homeOf(p); if (!samePath(p, dir) && samePath(real(h) ?? h, real(home) ?? home)) await this.look(p).catch(() => {}); } // pressed in another folder of that repository
    }
  }
  /** Why the last press there did nothing; "" = it did, or there was none since this server started, or what it wanted is so by now. */
  refused(dir: string): string { return this.no.get(key(homeOf(dir)))?.why ?? ""; }
  private async press(dir: string, on: boolean): Promise<string | null> {
    const s = checksOf(dir) ?? { home: dir, top: dir }, { home } = s, was = written(home); let r = await this.start(s, on ? "install" : "remove"); const own = on && r.state === "own"; if (own) r = await this.start(s, "join");
    this.own.delete(key(home)); // what the project had may be gone: the setting looks anew
    const done = on ? r.state === "on" || r.state === "partly" : r.state === "off";
    if (!done) {
      const old = own && !/\bjoin\b/.test(read(gateScript(this.d.pb()))), cause = old ? "APAD's rules on this computer are too old to add checks beside this project's own. Get the newer rules first, then try again."
        : r.state === "failed" ? r.cause : NO_RIGHTS.test(r.why ?? "") ? "The reason: this drive cannot mark a file as a program, so no check can run in this project." : r.why ? `The reason: ${r.why}.` : "";
      if (!on && known(home) === "on" && written(home) !== was) await this.start(s, "refresh"); // still on, so what is gone already comes back
      const part = written(home) !== was && `Only a part of ${on ? "what they need was written" : "them was taken out"}; the project's own files and checks are as they were.`;
      return `The safety checks were not turned ${on ? "on" : "off"}. ${part || "Nothing was changed."} ${cause || "APAD could not find out why. Try again."}`;
    }
    if (on) { await this.mark(home, "paused", false); if (!this.wanted(home)) await this.mark(home, "chosen", true); } else await this.mark(home, "chosen", false);
    await this.mark(home, "pressed", on);
    if (!on) await this.mark(home, "beside", false); else if (own && (r.state === "on" || r.state === "partly")) await this.mark(home, "beside", !!r.missing);
    return null;
  }

  /** On, but something of ours is not as it should be and could not be put right: by the files, are they all there? One that is gone: nothing may read as protected. */
  private async byFiles(s: Seat): Promise<Said | null> {
    const at = await this.placeOf(s), gate = gateScript(this.d.pb()); if (!at) return null; const dead = HOOKS.filter((h) => !(runs(at.folder, h) && ours(join(at.folder, h))) && !joined(s, at, h, gate));
    if (!at.own && dead.some((h) => { const f = join(at.folder, h); return !existsSync(f) || ours(f); })) return { state: "off", why: "a part of them is missing, and APAD could not put it back" };
    const never = dead.filter((h) => cannot(at, h)), missing = [...dead.filter((h) => !never.includes(h)), ...(at.alias ? ["selftest"] : [])]; return { state: missing.length ? "partly" : "on", ...(missing.length && { missing }), ...(never.length && { never }), ...((at.loose || at.bare) && { loose: true as const }) };
  }
  /** The line of a dialog that opens; what it says is kept for what the yes for all projects says. */
  async look(dir: string): Promise<GateView | null> {
    const k = key(dir), nth = (this.looks.get(k) ?? 0) + 1; this.looks.set(k, nth); let v: GateView | null = null;
    try { return v = await this.view(dir); } finally {
      const home = homeOf(dir), no = this.no.get(key(home)); if (no && (no.on ? v?.state === "on" : v?.state === "off" && !v.why)) this.no.delete(key(home)); // done since, in another way
      if (this.looks.get(k) === nth) { if (v || checksOf(dir)) { this.words.set(k, wordOf(v, !!this.refused(dir))); this.files.set(k, written(home)); } else this.words.delete(k); }
    }
  }
  /** `look` for the page: a project with a history whose checks could not be read is told as just that, never as nothing, since the yes for all projects names it. */
  async told(dir: string): Promise<GateView | null> {
    const v = await this.look(dir).catch((e) => { console.error("apad: guardrails:", (e as Error).message); return null; }); return v ?? (checksOf(dir) ? { path: dir, state: "unknown", unread: true } : null);
  }
  private async view(dir: string): Promise<GateView | null> {
    const at = checksOf(dir); if (!at) return elsewhere(dir) ? { path: dir, state: "unknown" } : null; const { home, top } = at, tree = !samePath(home, top), here = { path: dir, ...(!samePath(home, real(dir) ?? dir) && !samePath(home, dir) && { of: home }) };
    let s: Said | Failed | null = await this.start(at, "refresh"); if (tree || (s.state === "failed" && known(home) === "on")) s = await this.start(at, "status"); if (s.state === "old" && known(home) === "on") s = await this.byFiles(at);
    if (!s || s.state === "old" || s.state === "failed") return null; const { state, missing, never, loose, why } = s;
    if (state !== "on" && state !== "partly") {
      const own = await this.there(at), drive = NO_RIGHTS.test(why ?? "") && { drive: true as const }; if (!own) return { ...here, state, why, ...drive }; if (state === "none") return { ...here, state, ...own.would };
      return { ...here, state: state === "own" && !own.has ? "none" : state, why, ...drive, ...own.would, ...(own.has && { has: own.has }), ...(own.left.length && { left: own.left }) }; // all that is in the way are files with APAD's lines alone
    }
    const env = checkEnv(), args = await repoGuard(top, env, "git", undefined, "outside"); if (refusal(args)) return null;
    const g = async (cmd: string[], input?: string) => { const r = await run(inFolder("git", args, top, cmd), { input, cwd: top, env: { ...env, ...literalPaths(cmd) }, timeout: limit(15_000) }); return r.code === 0 ? r.out : null; };
    const open = !!missing, beside = marked(home, "beside"); if (beside && !open && !tree) await this.mark(home, "beside", false);
    const v: GateView = { ...here, state, missing, ...(never && { never }), ...(loose && { loose }), ...(beside && open && { added: true as const }), ...(HOOKS.every((h) => missing?.includes(h) || never?.includes(h)) && { idle: true as const }), ...(open && { fixChecks: CHECKS_FIX }), ...await this.offMain(g) }, last = lastRun(join(home, ".git"));
    if (!selfTestCommand(read(join(top, "agent", "TOOLS.md")))) return { ...v, test: "none" };
    if (!last) return { ...v, test: "never" };
    if (!last.ok) return { ...v, at: last.at, test: "fails", fix: TEST_FIX };
    return { ...v, at: last.at, test: await this.changed(top, g, last) ? "changed" : "passes" };
  }
  /** Is the project on a branch whose commits main does not have? */
  private async offMain(g: Git): Promise<Pick<GateView, "branch" | "main">> {
    const branch = (await g(["symbolic-ref", "-q", "--short", "HEAD"]))?.trim(), own = (await g(["config", "--local", "--get", "gate.main"]))?.trim(); if (!branch || branch === own || /^(main|master)$/.test(branch)) return {};
    for (const main of ["main", "master", ...(own ? [own] : [])]) { const ahead = await g(["rev-list", "-n", "1", `refs/heads/${main}..HEAD`]); if (ahead !== null) return ahead.trim() ? { branch, main } : {}; }
    return {};
  }
  /** Is a code file other than it was when that run started? A file git does not know yet is
   *  judged by its content too: one moved or copied in keeps its old time. A link by where it
   *  points; a repository inside the project only by its being there, as git keeps no files of it. */
  private async changed(dir: string, g: Git, last: { tree: string }): Promise<boolean> {
    const names = (o: string) => o.split("\0").filter((f) => f && isCode(f)), diff = await g(["diff", "--name-only", "--no-renames", "-z", "--ignore-submodules=all", last.tree]), others = await g(["ls-files", "--others", "--exclude-standard", "-z"]);
    if (diff === null || others === null) return true; const fresh = new Set(names(others).map((f) => f.replace(/\/$/, "")));
    if (names(diff).some((f) => !fresh.has(f)) || [...fresh].some((f) => /^"|\n/.test(f))) return true; if (!fresh.size) return false;
    const had = await g(["ls-tree", "-r", "-z", "--full-tree", last.tree]), inner = new Set(names(others).filter((f) => f.endsWith("/")).map((f) => f.slice(0, -1))); if (had === null) return true;
    const ids = new Map(had.split("\0").filter(Boolean).map((x) => { const i = x.indexOf("\t"); return [x.slice(i + 1), x.slice(0, i).split(" ")[2]]; }));
    const link = (f: string) => { try { return lstatSync(join(dir, f)).isSymbolicLink() ? (WIN ? readlinkSync(join(dir, f)).replaceAll("\\", "/") : readlinkSync(join(dir, f))) : null; } catch { return null; } }, plain: string[] = [];
    for (const f of fresh) {
      const id = ids.get(f), to = inner.has(f) ? null : link(f); if (!id) return true;
      if (to !== null) { if (createHash(id.length > 40 ? "sha256" : "sha1").update(`blob ${Buffer.byteLength(to)}\0${to}`).digest("hex") !== id) return true; } else if (!inner.has(f)) plain.push(f);
    }
    const now = plain.length ? await g(["hash-object", "--stdin-paths"], plain.map((f) => `${f}\n`).join("")) : ""; if (now === null) return true; const at = now.trim().split("\n");
    return plain.some((f, i) => ids.get(f) !== at[i]);
  }
}
type Git = (cmd: string[], input?: string) => Promise<string | null>;
