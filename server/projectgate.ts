// D134: guardrails for projects. The playbook's bin/gate does the work: copied into a project's git folder as its three
// hooks, it refuses a commit with a key in it, and on main code that did not pass the project's self-test; `git selftest`
// runs that test and records the result. APAD switches it on in each project it makes (playbook.ts stamp), after one yes
// in the projects that were there before, keeps the copy current when a session opens, and says in the project's dialog
// how the self-test stands. That is read from the record and from git's lists of files: APAD never starts a project's test.
// A project with hooks of its own is left alone. APAD's own commits run without hooks (gitsafe.ts), as before.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkEnv } from "./gitcheck";
import { gateCall, inFolder, literalPaths, refusal, repoGuard } from "./gitsafe";
import { run, WIN, writeAtomic } from "./os";
import { key } from "./paths";
import { CHECKS_FIX, TEST_FIX } from "./say";
import { limit } from "./testswitch";
import { flow } from "./recorder";

/** `state`: own = the project has hooks of its own; partly = another program replaced some of ours (`missing`) later; none =
 *  never switched on; `why`: what keeps them off. `test`: how the self-test stands, when it is on.
 *  `at`: when it last ran, ms. `branch`: the work is on this branch and not on `main` yet. */
export interface GateView { path: string; state: "on" | "partly" | "off" | "none" | "own"; missing?: string[]; why?: string; test?: "none" | "never" | "passes" | "fails" | "changed"; at?: number; branch?: string; main?: string; /** a problem a press solves: its kind (server/fixes.ts) */ fix?: string; /** a second one: another program's check stands in place of one of ours */ fixChecks?: string }
type What = "install" | "refresh" | "status" | "remove";
export const gateScript = (pb: string) => join(pb, "bin", "gate").replaceAll("\\", "/");

/** What the script's exit code says (its header); null = it could not do it. */
const STATES: Record<number, GateView["state"] | "old"> = { 0: "on", 1: "old", 4: "own", 5: "partly" };
interface Said { state: GateView["state"] | "old"; missing?: string[]; why?: string }
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };

/** A hook of another program that itself starts our check, from the copy under the hook's name beside the record (what the kind apad:checks asks for): both run,
 *  so nothing is missing. The script counts only its own file as ours and keeps no such copy, so that is done here. */
function joined(dir: string, hook: string, gate: string): boolean {
  if (!/^pre-[a-z-]+$/.test(hook)) return false; const at = join(dir, ".git", "commit-gate", hook), file = join(dir, ".git", "hooks", hook);
  try { if (!lstatSync(file).isFile() || (!WIN && !(statSync(file).mode & 0o111))) return false; } catch { return false; } // git runs no hook that is no program
  if (!read(file).split("\n").some((l) => !/^\s*#/.test(l) && new RegExp(`commit-gate/${hook}(?![\\w.-])`).test(l))) return false;
  const now = read(gate); if (!now) return false; try { if (!existsSync(at) || (lstatSync(at).isFile() && read(at) !== now)) writeAtomic(at, now, 0o755); } catch { return false; }
  return lstatSync(at).isFile();
}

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
/** What another program took of ours; a merge setting (`fast-forward`) is the user's own. */
export const taken = (missing: string[] = []) => missing.filter((m) => m !== "fast-forward");
const isCode = (f: string) => !/^(agent|docs)\/|\.md$|(^|\/)\.gitignore$/i.test(f); // bin/gate's own rule
/** A history of the project's own: the folder's .git is a folder (not a part of a larger project, not a second working folder). */
const ownHistory = (dir: string) => { try { return statSync(join(dir, ".git")).isDirectory(); } catch { return false; } };
/** Was it switched on or off there? "" = neither. Read from the project's git settings file: no program for each project each time. */
const known = (dir: string) => /^\s*\[gate\][^[]*?^\s*state\s*=\s*(\w+)/m.exec(read(join(dir, ".git", "config")))?.[1] ?? "";
/** What APAD notes in the project beside it (`apad.gate-…`). put: it was there before, the yes for all put it in; paused: the
 *  setting took it out, and a later setting brings it back; chosen: switched on by the user where the setting says no. */
type Mark = "put" | "paused" | "chosen";
const marked = (dir: string, m: Mark) => new RegExp(`^\\s*gate-${m}\\s*=`, "m").test(read(join(dir, ".git", "config")));

export interface GateDeps { pb: () => string; /** the setting: in all projects, only in those made with APAD, in none; null = never answered */ on: () => "yes" | "new" | "no" | null; projects: () => string[]; ending: () => boolean }
export class Gates {
  private line: Promise<unknown> = Promise.resolve(); // one at a time: two at once would meet at the project's git settings
  private own = new Set<string>(); // asked once: projects with hooks of their own
  constructor(private d: GateDeps) {}

  private script(dir: string, what: What): Promise<Said | null> {
    const go = async () => {
      const gate = gateScript(this.d.pb()); if (!existsSync(gate) || !ownHistory(dir)) return null;
      const env = checkEnv(), args = await repoGuard(dir, env, "git", undefined, "outside"); if (refusal(args)) return null;
      const r = await run(gateCall(args, dir, what), { cwd: dir, env: { ...env, GATE: gate }, timeout: limit(30_000) });
      const state = r.code === 3 ? (/gate: off/.test(r.out) ? "off" : "none") : STATES[r.code] ?? null;
      if (!state) console.error(`apad: the guardrails of a project (${what}): ${(r.err.trim() || `exit ${r.code}`).slice(-300)}`);
      if (!state) return null; if (what === "remove") return { state: "off" };
      const lost = /partly on — without (.+)/.exec(r.out)?.[1].trim().split(" "), missing = lost?.filter((h) => !joined(dir, h, gate)); if (lost && !missing!.length) return { state: "on" };
      return { state, missing, why: /gate: off — (.+)/.exec(r.out)?.[1].trim() };
    };
    const p = this.line.then(go, go); this.line = p.catch(() => {}); return p;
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
   *  or off in one project stays. */
  async round(): Promise<void> {
    const on = this.d.on(), gatesFlow = flow("gates"); try {
    if (existsSync(gateScript(this.d.pb()))) for (const p of this.d.projects()) {
      if (this.d.ending() || this.d.on() !== on) return;
      gatesFlow.step("look"); if (!ownHistory(p)) continue; const k = key(p), is = known(p), want = this.wanted(p);
      if (is === "off" || marked(p, "chosen") || (is === "on" && want)) continue;
      if (is === "on") { if (await this.script(p, "remove")) { await this.mark(p, "paused", true); await this.note(p, "gate.state", null); } continue; }
      if (want && !this.own.has(k)) {
        gatesFlow.step("install"); const s = (await this.script(p, "install"))?.state; if (s === "own") this.own.add(k);
        if (s === "on" || s === "partly") { if (marked(p, "paused")) await this.mark(p, "paused", false); else await this.mark(p, "put", true); }
      }
    }
    } finally { gatesFlow.end(); }
  }
  /** A session opens there: where it is on, the copy becomes the playbook's of now. */
  async refresh(dir: string): Promise<void> { if (ownHistory(dir) && known(dir)) await this.script(dir, "refresh"); }
  /** The switch in the project's settings; why not, or null. */
  async tell(dir: string, on: boolean): Promise<string | null> {
    const r = await this.script(dir, on ? "install" : "remove"), s = r?.state; this.own.delete(key(dir));
    if (!on) await this.mark(dir, "chosen", false); else if (s === "on" || s === "partly") { await this.mark(dir, "paused", false); if (!this.wanted(dir)) await this.mark(dir, "chosen", true); }
    if (on && r?.why) return `APAD could not switch the safety checks on: ${r.why}.`;
    return (on ? s === "on" || s === "partly" : s === "off") ? null : s === "own" ? "This project has commit checks of its own, so APAD leaves them as they are." : "APAD could not change that in the project. Try again (APAD menu → Show log has the reason).";
  }

  /** The line of a dialog that opens. */
  async look(dir: string): Promise<GateView | null> {
    const s = await this.script(dir, "refresh"); if (!s || s.state === "old") return null; const { state, missing, why } = s; if (state !== "on" && state !== "partly") return { path: dir, state, why };
    const env = checkEnv(), args = await repoGuard(dir, env, "git", undefined, "outside"); if (refusal(args)) return null;
    const g = async (cmd: string[], input?: string) => { const r = await run(inFolder("git", args, dir, cmd), { input, cwd: dir, env: { ...env, ...literalPaths(cmd) }, timeout: limit(15_000) }); return r.code === 0 ? r.out : null; };
    const v: GateView = { path: dir, state, missing, ...(taken(missing).length > 0 && { fixChecks: CHECKS_FIX }), ...await this.offMain(g) }, last = lastRun(join(dir, ".git"));
    if (!selfTestCommand(read(join(dir, "agent", "TOOLS.md")))) return { ...v, test: "none" };
    if (!last) return { ...v, test: "never" };
    if (!last.ok) return { ...v, at: last.at, test: "fails", fix: TEST_FIX };
    return { ...v, at: last.at, test: await this.changed(dir, g, last) ? "changed" : "passes" };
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
