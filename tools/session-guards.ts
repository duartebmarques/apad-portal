// SPEC D126 (e): the line a session of an APAD development checkout starts with (`apad __session`, the SessionStart hook):
// "guards: on" only when a stored hook command that runs the playbook's bin/route-gate holds a call back here, tried as
// Claude Code runs it, for every tool. A checkout without one, or whose own entry does not work (the folder was renamed, or
// came from the other system), gets one in its git-ignored .claude/settings.local.json; the rest of that file stays, and so
// does an entry in a form this program does not write. The same command also stands on SubagentStop, where it records the end
// of a helper, and on Stop, where it tells a session once what it left running: added beside a working one, and replaced
// with a stale one (there a script that is gone does nothing).
// Else "guards: OFF", the cause and what to do. An installed APAD's settings are never changed.
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { where } from "../server/layout";
import { killChild, pythonCandidates, samePath, WIN, writeAtomic } from "../server/os";
import { versionIn } from "../server/python";
import { limit } from "../server/testswitch";
import { gated } from "../server/devrecord";

/** All programs of one session start together, and one alone: under the hook's own limit (`timeout` in .claude/settings.json). */
export const BUDGET_MS = 20000, CALL_MS = 10000;
const MAX = 300, LOCAL = ".claude/settings.local.json";
interface Ran { code: number | null; out: string; err: string; late: boolean }
interface Hook { command?: unknown; args?: unknown; shell?: unknown; if?: unknown; async?: unknown; asyncRewake?: unknown }
type State = "works" | "fails" | "late";
const last = (s: string) => s.trim().split("\n").pop()!.trim();
const isObject = (x: any) => !!x && typeof x === "object" && !Array.isArray(x);

/** Python begins what it says with its own path, which can take all the room the line has for the reason. */
const PYTHON_SAYS = /^.*[\\/](python[\d.]*|py)(\.exe)?: /i;
function offLine(why: string): string {
  const head = "guards: OFF: ", todo = `. Switch them on before other work: fix that, then run \`${WIN ? "apad.cmd" : "./apad"} __session\``, room = MAX - head.length - todo.length, w = why.replace(/\s+/g, " ").trim();
  return head + (w.length > room ? w.slice(0, room - 1) + "…" : w) + todo;
}
/** Windows: Git Bash where Claude Code looks for it (its page "Troubleshoot installation"): its variable, the usual folders,
 *  then beside the `git` on PATH, but not one inside the project folder. */
export function gitBash(e: Record<string, string | undefined>, dir: string): string | undefined {
  const git = Bun.which("git", { PATH: e.PATH ?? e.Path ?? "" }), up = git && !resolve(git).toLowerCase().startsWith(resolve(dir, "x").slice(0, -1).toLowerCase()) ? [dirname(dirname(git)), dirname(dirname(dirname(git)))] : []; // Git\cmd, Git\bin or Git\mingw64\bin
  const usual = [e.ProgramFiles ?? "C:\\Program Files", e["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", join(e.LOCALAPPDATA ?? "", "Programs")].map((d) => join(d, "Git"));
  return [e.CLAUDE_CODE_GIT_BASH_PATH, ...[...usual, ...up].map((d) => join(d, "bin", "bash.exe"))].find((p) => p && existsSync(p));
}
/** The shell Claude Code runs a hook's `command` with. */
function shellOf(h: Hook, cmd: string, dir: string): string[] {
  if (h.shell !== "powershell") {
    if (!WIN) return ["/bin/sh", "-c", cmd];
    const bash = gitBash(process.env, dir);
    if (bash) return [bash, "-c", cmd];
  }
  return [WIN ? "powershell.exe" : "pwsh", "-NoProfile", "-NonInteractive", "-Command", cmd];
}
const args = (h: Hook) => Array.isArray(h.args) ? h.args.map(String) : null;
const WORD = /(?:"[^"\n]*"|'[^'\n]*'|\\ |[^\s;&|()'"`])+/g;
const wordsOf = (h: Hook): string[] => { const a = args(h), c = String(h.command ?? ""); return a ? [c, ...a] : (c.match(WORD) ?? []).map((w) => w.replace(/\\ /g, " ").replace(/["']/g, "")); };
const quoted = (s: string) => /["$`\\]/.test(s) ? `'${s.replace(/'/g, "'\\''")}'` : `"${s}"`;

/** The settings of `file`; null = there is none; a text = why it cannot be used. */
function settings(file: string): { cfg: any; bom: string } | string | null {
  let t: string; try { t = readFileSync(file, "utf8"); } catch (e) { return (e as any)?.code === "ENOENT" ? null : `cannot be read (${(e as any)?.code ?? "error"})`; }
  const bom = t.startsWith("\uFEFF") ? "\uFEFF" : ""; let cfg: any;
  try { cfg = JSON.parse(t.slice(bom.length)); } catch {}
  if (!isObject(cfg)) return "is not a JSON object: fix it first; nothing was written";
  if (cfg.hooks !== undefined && !isObject(cfg.hooks)) return "has a `hooks` that is not an object: fix it first; nothing was written";
  if (cfg.hooks?.PreToolUse !== undefined && !Array.isArray(cfg.hooks.PreToolUse)) return "has a `hooks.PreToolUse` that is not a list: fix it first; nothing was written";
  return { cfg, bom };
}
const hooksIn = (e: any): any[] => Array.isArray(e?.hooks) ? e.hooks : [];
const GATE = /[\\/]route-gate$/; // a path to it: a command that only names it, or another program's longer name, is no gate
const isGate = (h: any): h is Hook => isObject(h) && wordsOf(h).some((w) => GATE.test(w));
/** Is it held for every tool, and waited for? */
const forAll = (e: any, h: Hook) => ["", "*", ".*"].includes(e.matcher ?? "") && !h.if && !h.async && !h.asyncRewake;
/** The end of a helper and of a turn; each may have another shape: then it is left alone, and the guards count without it. */
const ENDS = [["SubagentStop", "the end of each helper is recorded"], ["Stop", "the end of a turn is checked for servers left running"]] as const;
const listOf = (cfg: any, event: string): any[] => Array.isArray(cfg.hooks?.[event]) ? cfg.hooks[event] : [];
const gatesOf = (cfg: any, event = "PreToolUse") => listOf(cfg, event).flatMap((e: any) => hooksIn(e).filter(isGate).map((h) => ({ h, all: forAll(e, h) }))) as { h: Hook; all: boolean }[];
/** The form this program and `route-gate --install` write: a Python, its options, the script. Only that is ever replaced. */
const plain = (h: Hook) => { const w = wordsOf(h); return (!!args(h) || !String(h.command).replace(WORD, "").trim()) && /(^|[\\/])(python[\d.]*|py)(\.exe)?$/i.test(w[0]) && w.slice(1, -1).every((x) => x.startsWith("-")) && GATE.test(w[w.length - 1]); };

export async function sessionLine(dir: string, sid: string): Promise<string> {
  const end = Date.now() + limit(BUDGET_MS), env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  const go = async (argv: string[], input = ""): Promise<Ran> => {
    const none = { code: null, out: "", err: "" }, ms = Math.min(limit(CALL_MS), end - Date.now()); if (ms <= 0) return { ...none, late: true };
    let p; try { p = Bun.spawn(argv, { cwd: dir, stdin: new TextEncoder().encode(input), stdout: "pipe", stderr: "pipe", env, windowsHide: true } as any); } catch (e) { return { ...none, err: (e as Error).message, late: false }; }
    let timer: any; const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), ms); });
    const r = await Promise.race([Promise.all([p.exited, new Response(p.stdout as any).text(), new Response(p.stderr as any).text()]), late]); clearTimeout(timer);
    if (!r) { killChild(p); return { ...none, late: true }; } // its output is not waited for: a program it started may hold it open
    return { code: r[0], out: r[1].trim(), err: r[2].trim(), late: false };
  };
  const bin = join(process.env.APAD_PLAYBOOK_DIR || join(dir, "agentic-pipeline-playbook"), "bin"), gate = join(bin, "route-gate"), counter = join(bin, "breaches");
  if (!existsSync(gate) || !existsSync(counter)) return offLine("the playbook folder has no bin/route-gate or bin/breaches (git submodule update --init)");
  let py: string[] | null = null, slow = false;
  for (const c of pythonCandidates()) { const r = await go([...c, "--version"]); slow ||= r.late; if (r.code === 0 && versionIn(`${r.out} ${r.err}`)) { py = c; break; } }
  if (!py) return offLine(slow ? "Python 3, which the playbook's route-gate needs, did not answer in time" : "no Python 3 runs here, which the playbook's route-gate needs");

  // a call no guard row counts, which the gate holds back once in a session for its route file: each try is a session of its own
  let tries = 0; const probe = () => JSON.stringify({ tool_name: "Bash", tool_input: { command: "make install" }, session_id: `try${++tries}-${process.pid}-${Date.now()}-${sid}`, cwd: dir });
  const place = (s: string) => s.replace(/\$\{CLAUDE_PROJECT_DIR\}|\$CLAUDE_PROJECT_DIR\b/g, () => dir);
  const tryIt = async (h: Hook): Promise<{ state: State; why: string }> => {
    const a = args(h), r = await go(a ? [String(h.command ?? ""), ...a].map(place) : shellOf(h, String(h.command ?? ""), dir), probe());
    const held = /Playbook route for this step/.test(r.err);
    return { state: r.late ? "late" : held && r.code === 2 ? "works" : "fails", why: held ? `it ends with ${r.code}, so a refusal stops nothing` : last(r.err) || `exit ${r.code} without the gate's answer` };
  };
  const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } };
  /** Does it run the route-gate of another folder (this checkout was copied, the first one is still there)? */
  const foreign = (h: Hook) => wordsOf(h).filter((w) => GATE.test(w)).map((w) => place(w).replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/])/, () => homedir())).map((w) => resolve(dir, WIN ? w.replace(/^\/([a-z])\//i, "$1:/") : w))
    .some((p) => existsSync(p) && !samePath(real(p), real(gate)));

  const file = join(dir, ...LOCAL.split("/")), own = settings(file), stored = own && typeof own === "object" ? gatesOf(own.cfg) : [];
  const elsewhere = [[".claude/settings.json", join(dir, ".claude", "settings.json")], ["~/.claude/settings.json", join(homedir(), ".claude", "settings.json")]]
    .flatMap(([name, f]) => { const s = settings(f); return s && typeof s === "object" ? [{ name, gates: gatesOf(s.cfg), ends: (event: string) => gatesOf(s.cfg, event) }] : []; });
  const [mine, others] = await Promise.all([Promise.all(stored.map(async (x) => ({ name: LOCAL, ...x, ...(foreign(x.h) ? { state: "fails" as State, why: "it runs another folder's" } : await tryIt(x.h)) }))), Promise.all(elsewhere.flatMap(({ name, gates }) => gates.map(async (x) => ({ name, ...x, ...(await tryIt(x.h)) }))))]);
  if ([...mine, ...others].some((x) => x.state === "late")) return offLine("the routing hook in the settings did not answer in time"); // not known to be wrong: left as it is
  const old = mine.filter((x) => x.state === "fails" && x.all && plain(x.h)), stale = new Set(old.map((x) => JSON.stringify(x.h))), works = [...mine, ...others].find((x) => x.state === "works" && x.all);
  // the end of a helper and of a turn: a stale entry goes, a missing one is added; nothing here says that the guards are off
  const dev = gated(dir) && where(dir).dev, tried = new Map<string, Promise<State>>();
  const stateOf = (h: Hook) => { const id = JSON.stringify(h), known = mine.find((x) => JSON.stringify(x.h) === id)?.state; if (!tried.has(id)) tried.set(id, known || foreign(h) ? Promise.resolve(known ?? "fails") : tryIt(h).then((t) => t.state)); return tried.get(id)!; };
  const ends = await Promise.all(ENDS.map(async ([event, what]) => {
    const open = dev && typeof own !== "string" && Array.isArray(own?.cfg.hooks?.[event] ?? []), here = open ? gatesOf(own?.cfg ?? {}, event) : [];
    const stale = new Set((await Promise.all(here.filter((x) => x.all && plain(x.h)).map(async ({ h }) => ((await stateOf(h)) === "fails" ? [JSON.stringify(h)] : [])))).flat());
    return { event, what, open, stale, none: open && ![...here.filter((x) => !stale.has(JSON.stringify(x.h))), ...elsewhere.flatMap((x) => x.ends(event))].some((x) => x.all) };
  }));
  const staleEnds = ends.some((x) => x.stale.size), noEnds = ends.filter((x) => x.none).map((x) => x.what).join(", ");
  let note = "";
  if (!works || stale.size || staleEnds || noEnds) {
    if (!dev) return offLine("the settings hold no routing hook that works here for every tool");
    if (typeof own === "string") return offLine(`${LOCAL} ${own}`);
    const fresh = { type: "command", command: [resolve(py[0]), ...py.slice(1), gate].map((s) => WIN ? s.replace(/\\/g, "/") : s).map((s) => /^-\w+$/.test(s) ? s : quoted(s)).join(" ") };
    if (!works) { const t = await tryIt(fresh); if (t.state !== "works") return offLine(t.state === "late" ? "the playbook's route-gate did not answer in time" : `the playbook's route-gate failed (${t.why})`); }
    // Read again: Claude Code writes permissions into the same file. Starts at the same time need no lock: each makes the
    // same file of what it reads, and the entry another one has already written is not added again.
    try {
      const now = settings(file); if (typeof now === "string") return offLine(`${LOCAL} ${now}`);
      const cfg = now?.cfg ?? {}; let changed = false; cfg.hooks ??= {};
      /** The list of `event` without its stale entries, and with `hook` in their place (else last) where `lacks` says so. */
      const mend = (event: string, gone: Set<string>, hook: Hook, lacks: (kept: any[]) => boolean) => {
        let at = -1;
        const kept = listOf(cfg, event).flatMap((e, i) => { const left = hooksIn(e).filter((h) => !(isGate(h) && gone.has(JSON.stringify(h)))); if (left.length === hooksIn(e).length) return [e]; if (at < 0) at = i; return left.length ? [{ ...e, hooks: left }] : []; });
        const add = lacks(kept); if (add) kept.splice(at < 0 ? kept.length : at, 0, { matcher: "*", hooks: [hook] });
        if (add || at >= 0) { cfg.hooks[event] = kept; changed = true; }
      };
      mend("PreToolUse", stale, fresh, (kept) => !works && !kept.some((e) => hooksIn(e).some((h) => h?.command === fresh.command && !args(h) && forAll(e, h))));
      // as `route-gate --install` does: all events run the same command
      const same = works && plain(works.h) /* a line with work of the user's own beside the gate is not run a second time */ ? Object.fromEntries(["type", "command", "args", "shell", "timeout"].filter((k) => k in works.h).map((k) => [k, (works.h as any)[k]])) : fresh;
      for (const x of ends) if (x.open && Array.isArray(cfg.hooks[x.event] ?? [])) mend(x.event, x.stale, same, (kept) => x.none && !kept.some((e) => hooksIn(e).some((h) => isGate(h) && forAll(e, h))));
      mkdirSync(dirname(file), { recursive: true });
      if (changed) writeAtomic(real(file), (now?.bom ?? "") + JSON.stringify(cfg, null, 2) + "\n", now ? statSync(file).mode & 0o777 : 0o600);
      note = works && !stale.size && !staleEnds ? `, ${noEnds} from this session on (${LOCAL})` : "";
    } catch (e) {
      const why = `could not be written to ${LOCAL} (${(e as any)?.code ?? (e as Error).message})`;
      if (!works || stale.size) return offLine(`the routing hook ${why}`);
      note = `, but the end of a helper or of a turn is not seen: its hook ${why}`;
    }
    note ||= stale.size || staleEnds ? `, repaired just now in ${LOCAL} (its command did not run this checkout's route-gate), in force from this session on` : `, switched on just now in ${LOCAL}, in force from this session on`;
  }
  const broken = [...mine, ...others].find((x) => x.state === "fails" && !old.includes(x as any));
  if (broken) return offLine(`correct or remove the route-gate command in ${broken.name}, and if it blocks every tool, ask the user to do it; it does not work here (${broken.why.replace(PYTHON_SAYS, "")})`);
  const line = await go([...py, counter, "line", "--project", dir]);
  if (line.code !== 0 || !/^guards: /.test(line.out)) return offLine(line.late ? "the playbook's bin/breaches did not answer in time" : `the playbook's bin/breaches failed (${last(line.out || line.err) || `exit ${line.code}`})`);
  return line.out.split("\n")[0].replace(/^guards: (?:on|OFF \([^)]*\))( \(\d+ rows\))?/, (_, rows = "") => `guards: on${rows}${note}`).slice(0, MAX); // its own on/OFF only looks for the name
}
