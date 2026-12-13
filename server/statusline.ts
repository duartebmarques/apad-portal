// APAD status-line wrapper (M3, R11: the same on Linux and Windows), injected into APAD-launched sessions via
// `claude --settings`. Claude Code runs the command through sh/bash (Linux, Git Bash on Windows) or PowerShell
// (Windows without Git for Windows); the command line is built so all of them read it the same way:
//   bun.exe '<this file>' <apad session id> <original status-line command, base64url, or ->
// 1) saves the status JSON Claude Code feeds on stdin to <usage dir>/<id>.json (atomic; errors ignored),
// 2) runs the user's own status-line command with the same stdin the way Claude Code would; its output passes
//    through untouched.
// No original command → prints only ESC[0m: verified (claude 2.1.325) to give the exact layout of a session with
// no status line configured; empty output would reserve a blank row instead.
import { renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { hookFault, hookTestFault } from "./hookfault";

const [id = "", b64 = "-"] = process.argv.slice(2);
// APAD sets APAD_USAGE_DIR; without it: the state folder of this APAD (D60: PERSONAL/state, or an old folder's
// root state/ until it moves) — kept inline, the wrapper runs on every status-line tick
const root = resolve(import.meta.dir, ".."), ps = join(root, "PERSONAL", "state");
const dir = process.env.APAD_USAGE_DIR || join(!existsSync(ps) && existsSync(join(root, "state")) ? join(root, "state") : ps, "usage");
let input = new Uint8Array(0);
try {
  input = new Uint8Array(await new Response(Bun.stdin.stream()).arrayBuffer());
  if (/^[A-Za-z0-9-]{1,64}$/.test(id)) {
    hookTestFault();
    const f = join(dir, `${id}.json`), t = `${f}.${process.pid}.tmp`;
    try { writeFileSync(t, input); renameSync(t, f); } catch { try { rmSync(t, { force: true }); } catch {} } // a full disk, no access: this computer's
  }
} catch (e) { hookFault(dir, id, e); } // D123 G3: recorded; the user's own status line still runs below
const orig = b64 && b64 !== "-" ? Buffer.from(b64, "base64url").toString("utf8") : "";
if (!orig) { process.stdout.write("\x1b[0m"); process.exit(0); }

/** the shell Claude Code itself would use for a status line on this system */
function shell(cmd: string): string[] {
  if (process.platform !== "win32") return ["sh", "-c", cmd];
  const ps = ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", cmd];
  if (process.env.APAD_TEST_NO_GIT_BASH) return ps; // tests: a Windows without Git for Windows
  const gb = process.env.CLAUDE_CODE_GIT_BASH_PATH;
  if (gb && existsSync(gb)) return [gb, "-c", cmd];
  for (const p of [join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe"), join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Git", "bin", "bash.exe"), join(process.env.LOCALAPPDATA ?? "", "Programs", "Git", "bin", "bash.exe")]) {
    if (existsSync(p)) return [p, "-c", cmd];
  }
  return ps;
}
const p = Bun.spawn(shell(orig), { stdin: "pipe", stdout: "inherit", stderr: "inherit", windowsHide: true } as any);
p.stdin.write(input); await p.stdin.end();
process.exit(await p.exited);
