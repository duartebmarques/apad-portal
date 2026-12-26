// bun tools/two-devices.ts --dir <folder> — a stage for trying by hand what two devices share: two whole APADs ("Laptop" and
// "Phone"), each with its own settings and personal folder, both with the project "website" (a git repository with an
// online address), against the stand-in GitHub (tools/github-standin.ts). Private notes can be turned on and are not
// answered yet. No real sign-in, network or home folder is used; a session opened there runs no Claude. It prints each
// one's sign-in address, project folder and log, then waits; Ctrl+C (or SIGTERM) stops all and deletes what it made.
// As on a real device, what changes in a project that is in use (its page is open) is on the other within a minute.
// <folder> must be empty or not there yet. While it runs, from another shell:
//   --dir <folder> --step <laptop|phone> <task> <role> <pass|fail|open> ["<reason>"]   a step in that device's record, written by
//         the playbook's bin/record (needs Python); <role>: a playbook role; open = it still runs and keeps no reason;
//         pass or fail ends the open step of that role, the newest, or adds a whole one where none is open
//   --dir <folder> --offline <laptop|phone> on|off   that device reaches GitHub no more (on), or again (off)
//   --dir <folder> --files    what the stand-in GitHub's notes repository holds
//   --dir <folder> --clock <minutes>   does nothing: the 15-minute wait has no test switch ("Sync now" ends it)
import "./help";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, appendFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { notesFixture, type Dev } from "./notes-fixture";
import { endNaming } from "./test-guard";
import { bornMark, quietNetSelf, stillRuns } from "../server/os";

const WIN = process.platform === "win32", NAMES = ["Laptop", "Phone"], USAGE = "Usage: bun tools/two-devices.ts --dir <folder> [--step … | --offline … | --files | --clock <minutes>]; --help says more.";
interface Stage { pid: number; born: string; github: string; devices: Record<string, { root: string; project: string }> }
const stop = (why: string): never => { console.error(`two-devices: ${why}`); process.exit(2); };

const argv = process.argv.slice(2);
if (argv[0] !== "--dir" || !argv[1] || argv[1].startsWith("--")) stop(USAGE);
const DIR = resolve(argv[1]), STAGE = join(DIR, "stage.json"), [cmd, ...rest] = argv.slice(2);

// ---- a command on a stage that runs ----
function running(): Stage {
  let s: Stage | null = null; try { s = JSON.parse(readFileSync(STAGE, "utf8")); } catch {}
  return s && stillRuns(s.pid, s.born) ? s : stop(`no stage runs in ${DIR}. Start one first: bun tools/two-devices.ts --dir ${DIR}`);
}
const deviceName = (v: string | undefined) => NAMES.find((n) => n.toLowerCase() === v) ?? stop(`say which device: laptop or phone${v ? `, not "${v}"` : ""}.`);

// bin/record's own functions write the lines, so they are what its hook would write
const RECORD_PY = `
import os, sys, time, types
sys.dont_write_bytecode = True
tool, root, task, role, result, why = sys.argv[1:]
record = types.ModuleType("record"); record.__file__ = tool
exec(compile(open(tool, encoding="utf-8").read(), tool, "exec"), record.__dict__)
def no(text): print(text, file=sys.stderr); sys.exit(2)
if record.ident(task) != task or not task: no("a task's name has letters, digits, - and _ only, at most 60.")
if record.role_in(role) != role: no("no such playbook role: " + role)
if result != "open" and record.clean(why) != why: no("bin/record would not keep this reason as written: one line, at most 200 characters, nothing that looks like a key.")
base = record.folder(root); run = record.run_of(None); now = time.time()
who = {"run": run, "task": task, "stage": record.stage_of(role), "role": role}
with record.turn(base):
    live = os.path.join(base, "live"); runs = [record.object_of(os.path.join(live, n)) or {} for n in sorted(os.listdir(live), key=lambda n: os.stat(os.path.join(live, n)).st_mtime)] if os.path.isdir(live) else []
    begun = [r for r in runs if r.get("task") == task and r.get("role") == role and r.get("run") and not r.get("left")] if result != "open" else []
    if begun: who = record.base_of(begun[-1])
    else: record.begin(base, who, now, aid=run)
    if result != "open": record.finish(base, who, now, result, why, aid=who["run"])
`;

async function command(): Promise<void> {
  const s = running();
  if (cmd === "--step") {
    const [device, task, role, result, why = "", ...more] = rest;
    if (!result || more.length) stop('--step <laptop|phone> <task> <role> <pass|fail|open> ["<reason>"]; put the reason in quotes.');
    const d = s.devices[deviceName(device)];
    if (!["pass", "fail", "open"].includes(result)) stop(`the result is pass, fail or open, not "${result}".`);
    if (result !== "open" && !why.trim()) stop("give the reason of a pass or fail, in quotes.");
    if (result === "open" && why) stop("an open step has no reason yet: leave it out.");
    const python = (WIN ? ["python", "python3"] : ["python3", "python"]).map((n) => Bun.which(n)).find(Boolean) ?? stop("--step needs Python 3.");
    const tool = join(import.meta.dir, "..", "agentic-pipeline-playbook", "bin", "record");
    const p = Bun.spawnSync([python, "-I", "-c", RECORD_PY, tool, d.project, task, role, result, why], { windowsHide: true } as any);
    if (p.exitCode !== 0) stop(p.stderr.toString().trim() || `bin/record ended with ${p.exitCode}`);
    console.log(`written: ${task}, ${role}, ${result}, in the record of ${deviceName(device)}'s project`);
  } else if (cmd === "--offline") {
    const [device, how, ...more] = rest, name = deviceName(device);
    if (!["on", "off"].includes(how) || more.length) stop("--offline <laptop|phone> on|off");
    writeFileSync(join(DIR, name, "offline"), how);
    console.log(`${name} is ${how === "on" ? "offline: it reaches GitHub no more" : "online again"}`);
  } else if (cmd === "--files") {
    if (rest.length) stop("--files takes nothing more.");
    const repo = join(s.github, "ann", "apad-private-notes.git");
    if (!existsSync(repo)) return void console.log("nothing: there is no notes repository yet (private notes were never turned on).");
    const git = (...a: string[]) => Bun.spawnSync(["git", "-C", repo, "-c", "core.quotepath=false", ...a], { windowsHide: true } as any).stdout.toString().split("\n").filter(Boolean);
    console.log("ann/apad-private-notes");
    for (const b of git("for-each-ref", "--format=%(refname:short)", "refs/heads/")) { console.log(`  branch ${b}`); for (const f of git("ls-tree", "-r", "--name-only", b)) console.log(`    ${f}`); }
  } else if (cmd === "--clock") {
    stop('the clock cannot be moved: no test switch exists for the 15-minute wait (server/notes.ts RECORD_WAIT). "Sync now" on the Private notes page ends the wait.');
  } else stop(USAGE);
}
// ---- the stage ----
async function stage(): Promise<void> {
  await quietNetSelf();
  process.env.APAD_TEST = "1";
  const made = !existsSync(DIR);
  if (!made && readdirSync(DIR).length) stop(`${DIR} is not empty. Give a folder that is empty or not there yet.`);
  mkdirSync(DIR, { recursive: true });
  const base = realpathSync.native(DIR), f = notesFixture(base), devices: Dev[] = [], proxies: ReturnType<typeof Bun.serve>[] = [];
  let ending: Promise<never> | null = null;
  const end = (code: number) => (ending ??= (async () => {
    for (const d of devices) if (d.s?.proc.exitCode === null) { d.s.proc.kill("SIGTERM"); await Promise.race([d.s.proc.exited, Bun.sleep(10_000)]); }
    await f.close(); await endNaming(devices.map((d) => ({ kind: "server" as const, path: d.state }))); // also one that restarted itself
    for (const p of proxies) p.stop(true);
    // only what this run made (the stand-in's seed-* clones too): a file somebody else put there stays
    for (const n of readdirSync(base)) if ([...NAMES, "github", "stage.json", "stage.json.tmp"].includes(n) || n.startsWith("seed-")) rmSync(join(base, n), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    if (made) try { rmdirSync(base); } catch { console.error(`two-devices: ${base} stays: it holds files the stage did not make.`); }
    process.exit(code);
  })());
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => void end(0));
  try {
    mkdirSync(f.GB);
    const info: Stage = { pid: process.pid, born: bornMark(process.pid), github: f.GB, devices: {} }, lines: string[] = [];
    for (const name of NAMES) {
      const d = f.device(name), at = join(base, name), log = join(at, "server.log"), home = join(at, "home"), offline = join(at, "offline");
      devices.push(d); writeFileSync(offline, "off");
      // each device's own way to the stand-in, so that one can be offline alone
      const proxy = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
        if (readFileSync(offline, "utf8") === "on") return new Response("offline", { status: 503 });
        const u = new URL(req.url), headers = new Headers(req.headers); headers.delete("host");
        const r = await fetch(`${f.gh.url}${u.pathname}${u.search}`, { method: req.method, headers, redirect: "manual", ...(req.method === "GET" || req.method === "HEAD" ? {} : { body: await req.arrayBuffer() }) });
        return new Response(r.body, { status: r.status, headers: r.headers });
      } });
      proxies.push(proxy);
      const api = `http://127.0.0.1:${proxy.port}`, project = f.project(d.root, "website", "https://github.com/ann/website.git");
      f.put(project, { "agent/tasks/welcome-text.md": "# Task: a welcome text on the front page\nState: open\n" }); f.G(project, "add", "-A"); f.G(project, "commit", "-q", "-m", "a task");
      writeFileSync(log, "");
      await d.start({ APAD_TEST_NOTES_STEP_MS: "5000", APAD_TEST_GITHUB_API: api, APAD_TEST_PY_API: api, APAD_TEST_PY_BASE: api, XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"), XDG_STATE_HOME: join(home, ".local", "state"), XDG_CACHE_HOME: join(home, ".cache"), APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local") }, [], (t) => appendFileSync(log, t));
      info.devices[name] = { root: d.root, project };
      lines.push(`${name}\n  sign in: ${d.s.url}\n  project: ${project}\n  log:     ${log}`);
    }
    writeFileSync(`${STAGE}.tmp`, JSON.stringify(info)); renameSync(`${STAGE}.tmp`, STAGE);
    console.log(`${lines.join("\n")}\nready. Ctrl+C ends it and deletes what it made in ${base}.`);
    setInterval(() => { if (!existsSync(STAGE)) void end(1); }, 1000); // the folder was deleted under it
  } catch (e) { console.error(`two-devices: ${(e as Error).message}`); await end(1); }
}

if (cmd === undefined) await stage(); else await command();
