// The private notes' two devices for a test (tools/notes-portal-test.ts, tools/ui-check-notes.ts, tools/two-devices.ts): real servers of this
// checkout, each with a machine id, settings, projects folder and personal folder of its own, against the stand-in
// GitHub (tools/github-standin.ts) and local bare repositories; no network. Invented names only.
import { testGit } from "./suite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { githubStandIn } from "./github-standin";
import { startTestServer, type TestServer } from "./test-server";
import { CAP_MS, until } from "./wait";

const J = JSON.stringify;
export interface Dev { name: string; root: string; store: string; machine: string; cfg: string; state: string; s: TestServer; call: (route: string, body?: unknown) => Promise<{ status: number; j: any }>; start: (extra?: Record<string, string>, args?: string[], onLog?: (t: string) => void) => Promise<void>; stop: () => Promise<void> }

export function notesFixture(base: string) {
  const gh = githubStandIn(), GB = join(base, "github"), TOKEN = `${"gh" + "p_"}fake${randomBytes(16).toString("hex")}`;
  const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
  const put = (d: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), t); } };
  const G = (cwd: string, ...a: string[]) => testGit(["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", "-c", "commit.gpgsign=false", ...a]);
  gh.setLogin("ann");
  gh.onCreate((r) => { const d = join(GB, r.owner.login, `${r.name}.git`), w = join(base, `seed-${r.owner.login}-${r.name}`); mkdirSync(d, { recursive: true }); G(d, "init", "-q", "--bare", "-b", "main"); G(d, "config", "receive.autogc", "false"); if (r.name !== "apad-private-notes") return; mkdirSync(w); G(w, "init", "-q", "-b", "main"); put(w, { "README.md": "x\n" }); G(w, "add", "-A"); G(w, "commit", "-q", "-m", "Initial commit"); G(w, "push", "-q", d, "main"); });
  gh.contents((o, n, p) => { const d = join(GB, o, `${n}.git`); if (!existsSync(d)) return null; if (!p) { const r = G(d, "ls-tree", "--name-only", "HEAD"); return r.code === 0 ? r.out.split("\n").filter(Boolean) : null; }
    const r = G(d, "show", `HEAD:${p}`), raw = r.raw; return r.code === 0 ? raw : null; });
  const REPO = "ann/apad-private-notes", NB = join(GB, "ann", "apad-private-notes.git");
  const branches = (d = NB) => (existsSync(d) ? G(d, "for-each-ref", "--format=%(refname:short)", "refs/heads/p/").out.split("\n").filter(Boolean) : []);
  const there = (id: string, f: string) => G(NB, "show", `p/${id}:${f}`).out, tip = (id: string) => G(NB, "rev-parse", "--verify", "--quiet", `p/${id}`).out;
  // ---- the devices ----
  const procs: any[] = [], answers: string[] = [];
  function device(name: string): Dev {
    const at = join(base, name), root = join(at, "projects"), personal = join(at, "personal"), state = join(personal, "state"), cfg = join(at, "settings.md"), machine = `raw-${name}-${randomBytes(8).toString("hex")}`, home = join(at, "home");
    for (const d of [root, state, home]) mkdirSync(d, { recursive: true });
    // a session whose settings name a hook for its start runs it, as Claude Code does, writes what it said into hook.json, and stays; `stay`: one without a hook stays too; `hook-limit`: the hook's own time, whatever the test run sets
    const start = `const s = JSON.parse(a[a.indexOf("--settings") + 1] || "{}").hooks?.SessionStart?.[0], h = s?.hooks[0], m = h && (h.args ? [h.command, ...h.args] : /'([^']+notesstarthook\\.ts)' (\\S+)$/.exec(h.command)), fs = require("node:fs"); if (m) { const env = { ...process.env, ...(fs.existsSync(${J(join(at, "hook-limit"))}) ? { APAD_TEST_LIMIT_X: "1" } : {}) }, r = Bun.spawnSync([process.execPath, m[1], m[2]], { env, stdin: Buffer.from(JSON.stringify({ hook_event_name: "SessionStart", source: "startup" })), stdout: "pipe", stderr: "pipe", windowsHide: true }); fs.writeFileSync(${J(join(at, "hook.tmp"))}, JSON.stringify({ id: m[2], code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString(), at: Date.now() })); fs.renameSync(${J(join(at, "hook.tmp"))}, ${J(join(at, "hook.json"))}); setInterval(() => {}, 1e6); } else if (fs.existsSync(${J(join(at, "stay"))})) setInterval(() => {}, 1e6);`;
    const fake = join(at, "claude.ts"); writeFileSync(fake, `const a = process.argv.slice(2);\nif (a.includes("--version")) console.log("2.1.325 (Claude Code)"); else if (a.includes("--help")) console.log("Options:\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt[-file]\\n  --allowedTools\\n  --disallowedTools\\n  --setting-sources"); else if (a.includes("--session-id")) require("node:fs").writeFileSync(${J(join(at, "session.json"))}, JSON.stringify(a)), a[0].startsWith("-") || console.log("> " + a[0]) /* the first message, as Claude Code shows it */, begin(); else console.log('{"loggedIn":true}');\nfunction begin() { ${start} }\n`);
    writeFileSync(cfg, `## Portal\n- port: 0\n- device_name: ${name}\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n## GitHub\n- token: ${TOKEN}\n`);
    const env: Record<string, string> = { ...process.env as any, APAD_TEST_GH: "none", APAD_TEST_MACHINE: machine, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_TEST_WRITE_TRACE: "", APAD_TEST_NOTES_STEP_MS: "0" }; // no quick sync by itself: a suite takes its steps, or starts a device with the real time
    Object.assign(env, { APAD_TEST: "1", APAD_TEST_GITHUB_API: gh.url, APAD_TEST_GITHUB_BASE: GB }); delete env.APAD_NO_FETCH;
    for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "APAD_PLAYBOOK_DIR"]) delete env[k];
    const d: Dev = { name, root, machine, cfg, state, store: join(personal, "notes"), s: null as any,
      call: async (route, body) => { const r = await fetch(`${d.s.base}/api/notes${route ? `/${route}` : ""}`, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${d.s.token}`, origin: d.s.base, "content-type": "application/json" }, ...(body === undefined ? {} : { body: J(body) }), signal: AbortSignal.timeout(CAP_MS) }), t = await r.text(); answers.push(t); return { status: r.status, j: JSON.parse(t) }; },
      // git's trace as it is set now, not as it was when the device was made: gitTrace() (tools/git-trace.ts) sees the servers started after it
      start: async (extra = {}, args = [], onLog) => { const trace = Object.fromEntries(["GIT_TRACE2_EVENT", "GIT_TRACE2_REDACT"].map((k) => [k, process.env[k]])); d.s = await startTestServer({ config: cfg, state, args, env: { ...env, ...trace, ...extra }, onProc: (p) => procs.push(p), onLog }); },
      stop: async () => { d.s.proc.kill("SIGTERM"); await d.s.proc.exited; } };
    return d;
  }
  /** a project: a repository with one commit and an address (none = no address) */
  const project = (root: string, name: string, origin: string | null) => { const p = join(root, name); put(p, { "code.txt": "code\n" }); G(p, "init", "-q", "-b", "main"); G(p, "add", "-A"); G(p, "commit", "-q", "-m", "first"); if (origin) G(p, "remote", "add", "origin", origin); return p; };
  const notesOf = (p: string) => join(p, "agent", "private");
  const row = (r: { j: any }, name: string) => r.j.projects?.find((x: any) => x.name === name), show = (r: { status?: number; j: any }) => `${r.status} ${J(r.j.error ?? { t: r.j.trouble, run: r.j.running, p: r.j.projects?.map((x: any) => [x.name, x.state, x.id, x.notes, x.text]) })}`;
  /** a round to its end, and the state after it */
  const synced = async (d: Dev) => { const r = await d.call("sync", {}); await until(async () => !(await d.call("")).j.running); return d.call(""); };
  /** stop a project (false) or start it again */
  const answer = (d: Dev, r: any, sync: boolean) => d.call("project", { project: r.project, sync });
  /** end what still runs */
  const close = async () => { for (const p of procs) try { if (p.exitCode === null) { p.kill("SIGKILL"); await p.exited; } } catch {} gh.stop(); };
  return { gh, GB, TOKEN, read, put, G, REPO, NB, branches, there, tip, procs, answers, device, project, notesOf, row, show, synced, answer, close };
}
