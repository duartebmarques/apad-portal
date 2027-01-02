// Portal tasks (R10): fixes and maintenance that are commands run as visible terminal sessions of kind "task",
// so the user watches the real output. The argv is fixed here — never taken from the client.
import { join } from "node:path";
import { APAD_DIR, type Config } from "./config";
import { WIN } from "./os";

export interface Task { id: string; title: string; description: string; action?: string; argv: (cfg: Config) => string[]; /** beside the usual environment */ env?: Record<string, string> }
const apad = (...a: string[]) => () => [process.execPath, join(APAD_DIR, "server", "cli.ts"), ...a];

export const TASKS: Task[] = [
  // R11: Windows gets Anthropic's PowerShell installer (shown first in the docs); Linux the shell one
  { id: "install-claude", title: "Install Claude Code", description: "Downloads Anthropic's official installer and installs Claude Code for your user (a minute or two).", action: "Install Claude Code",
    argv: () => WIN ? ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "$ErrorActionPreference = 'Stop'; irm https://claude.ai/install.ps1 | iex"]
      : ["bash", "-c", "set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash"] }, // QE-05: a failed download fails the task
  // D105: the playbook's tools are Python; APAD installs it by itself at a start, and this is the repair
  ...(WIN || process.platform === "linux" ? [{ id: "install-python", title: "Install Python", description: "The playbook's tools that sessions run are Python programs. Installs a self-contained Python for your user only (checksum checked, no administrator rights); APAD also does this by itself when it starts without one.", action: "Install Python",
    argv: () => [process.execPath, join(APAD_DIR, "server", "python.ts"), "install"] }] : []),
  ...(WIN ? [{ id: "install-git", title: "Install Git for Windows (optional)", description: "Gives new projects a version history. It also makes Claude Code's status bar and APAD's usage numbers faster on a slow computer. Installed with Windows' own package manager.", action: "Install Git",
    argv: () => ["winget", "install", "--id", "Git.Git", "-e", "--source", "winget", "--accept-package-agreements", "--accept-source-agreements"] },
  { id: "install-gh", title: "Install GitHub tools", description: "Needed to sign in to GitHub. Windows installs them for you; then sign in (APAD menu → Sign-in & secrets).", action: "Install GitHub tools",
    argv: () => ["winget", "install", "--id", "GitHub.cli", "-e", "--source", "winget", "--accept-package-agreements", "--accept-source-agreements"] }] : []),
  { id: "claude-login", title: "Sign in to Claude", description: "Claude Code's own sign-in: a browser page asks you to confirm.", action: "Sign in", argv: (c) => [...c.command, "auth", "login"] },
  { id: "setup-token", title: "Create a portable sign-in token", description: "Opens Claude's sign-in page in your browser; the session then shows a token valid for one year. Copy it into Sign-in & secrets.", action: "Create the token",
    argv: (c) => [...c.command, "setup-token"] },
  // The GitHub CLI's own sign-in asks for `repo` (private repositories, making them too), `read:org` and `gist`; `workflow` too, or GitHub
  // refuses a private copy of a project that holds GitHub Actions files. Without its questions (GH_PROMPT_DISABLED) and
  // without --git-protocol it writes its own sign-in alone: no git protocol, no git settings of the user's, no SSH key
  { id: "gh-login", title: "Sign in to GitHub", description: "One sign-in for everything APAD does on GitHub: private copies of your projects, private notes, copies of published pages, and private projects you add. APAD shows a code to type on GitHub's page.", action: "Sign in to GitHub", argv: () => ["gh", "auth", "login", "--hostname", "github.com", "--web", "--scopes", "workflow"], env: { GH_PROMPT_DISABLED: "1" } },
  { id: "playbook-fetch", title: "Download the playbook", description: "Downloads the playbook that belongs to this APAD.", action: "Download it", argv: apad("playbook", "fetch") },
  { id: "doctor", title: "Check APAD (full report)", description: "The same checks as the Check APAD list, with every detail, as text you can copy.", action: "Show the report", argv: apad("doctor") },
  // D77: both systems' runtime is filled in by itself; this is the "now" button of its Health line
  { id: "runtime-keep", title: WIN ? "Get the Linux files now" : "Get the Windows files now", description: `Downloads what APAD needs to start on ${WIN ? "Linux" : "Windows"} (about 55 MB, checked) into this APAD folder, so a copy of it also starts there. Needs internet; APAD also does this by itself whenever this computer is online.`, action: "Get it now", argv: () => [process.execPath, join(APAD_DIR, "server", "runtimes.ts"), "keep"] },
  { id: "remove-old-claude", title: "Remove the old Claude Code copy", description: "Deletes the copy of Claude Code that an older APAD put into this folder and frees its space (Check APAD shows how much). APAD no longer uses it: Claude Code comes from Anthropic's installer and updates itself. Your sign-in and sessions stay.", action: "Remove it", argv: () => [process.execPath, join(APAD_DIR, "server", "runtimes.ts"), "remove-claude"] },
  { id: "selftest", title: "Run APAD's own tests", description: "Checks this version of APAD (about half a minute, uses no Claude messages). Create my daily APAD needs it first.", action: "Run the tests", argv: apad("selftest") },
  { id: "playbook-status", title: "Playbook report", description: "Where the playbook is, whether its lessons are saved and shared, and which projects use it.", action: "Show the report", argv: apad("playbook", "status") },
  { id: "playbook-repoint-dry", title: "Find project files that point to an old playbook", description: "Lists them; changes nothing.", action: "List them", argv: apad("playbook", "repoint", "--dry-run") },
  { id: "playbook-repoint", title: "Point project files at this playbook", description: "Rewrites old playbook locations in project files (a project with history gets a commit of only those files).", action: "Rewrite them", argv: apad("playbook", "repoint") },
  { id: "playbook-bump", title: "Save the playbook's version in APAD", description: "For developers of APAD: records which playbook version this APAD uses (a commit in the APAD folder). If it is refused because no tests have passed on it: run APAD's own tests, then save it again.", action: "Save it", argv: apad("playbook", "bump") },
  { id: "update-check", title: "Check for APAD updates", description: "Lists what is new; changes nothing.", action: "Check", argv: apad("update", "--check") },
  { id: "update-stash", title: "Keep my changes aside and update APAD", description: "Your own edits to APAD's files are kept aside (they can be brought back), then APAD updates. Restart APAD afterwards.", action: "Update", argv: apad("update", "--stash") },
  { id: "update", title: "Update APAD", description: "Brings in the new version of APAD and its playbook. Restart APAD afterwards.", action: "Update now", argv: apad("update") },
];

/** The exact command, written the way this system's own shell would take it. */
export const shellLine = (argv: string[]) => WIN
  ? argv.map((a) => (/^[A-Za-z0-9_\\/.:=@%+,-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)).join(" ")
  : argv.map((a) => (/^[A-Za-z0-9_\/.:=@%+,-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(" ");
export function taskList(cfg: Config) {
  // the removal says how much space it frees, not "Health shows how much"
  let mb = 0; try { mb = (require("./runtimes") as typeof import("./runtimes")).runtimeState().oldClaudeMB; } catch {}
  const desc = (t: Task) => (t.id === "remove-old-claude" ? t.description.replace(" (Check APAD shows how much)", mb ? ` (about ${mb} MB)` : "") : t.description);
  return TASKS.map((t) => ({ id: t.id, title: t.title, description: desc(t), action: t.action, line: shellLine(t.argv(cfg)) }));
}
