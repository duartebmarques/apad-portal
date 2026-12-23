# APAD — Agentic Pipeline Assisted Development

APAD is an agentic development portal fueled by Claude Code: all your projects' sessions in one browser tab, a built-in playbook of agent roles and token-efficient rules, in one portable folder for Linux and Windows.

Pick a project folder on this computer and work with Claude Code in it from your browser, looking exactly as Claude Code does in its own window. You start APAD by double-click and never need a terminal.

The playbook is the shared rule set APAD gives every project it creates. It brings ready-made agent roles (architect, backend, frontend, docs, reviewer, qa, ux, product and release, with a coordinator that runs them in stages), which APAD installs as agent types in each project, and rules kept short on purpose: every session loads one core file of about 9 KB and reads the others only when a task calls for them.

<p>
<img src=".github/pictures/portal-desktop.png" width="640" alt="APAD in a browser on a computer: on the left the list of sessions and projects, in the middle a running Claude Code session that has changed a file and run its tests, at the bottom how much of the plan is used.">
<img src=".github/pictures/portal-phone.png" width="190" alt="APAD at the size of a phone: the start page with one running session to open, two closed ones to resume, a button for a new session in each project, and the plan usage at the bottom.">
</p>

The pictures show sample data: the projects, the conversation and the numbers are invented.

## What you need
- **Claude Code and a sign-in to it.** If Claude Code is missing, APAD offers to install it (Anthropic's official installer, in a session you can watch); sign-in is Claude Code's own.
- **Bun**, the program APAD runs on: if it is not on the computer, APAD asks once whether it may download the official release into its own folder (checked against its published checksum; about 55 MB on Windows).

## Get it
1. Open the newest release: https://github.com/duartebmarques/apad-portal/releases/latest
2. Download `APAD-<version>.zip` (not "Source code", which cannot update itself).
3. Unpack it into a place where you can save files, for example your home folder: you get a folder named `APAD`.
4. Double-click `APAD` in that folder (on Windows: **Start APAD (Windows)**, see *First start*).

Published versions are all on the Releases page (https://github.com/duartebmarques/apad-portal/releases). An installed APAD finds and takes them itself: APAD menu → Update APAD. Developers clone the code with its submodule (see *For developers*).

## First start
**Linux**
1. Double-click `APAD` in the APAD folder (if your file manager will not start it, double-click `Start APAD`). It starts APAD if it is not running and opens it in your browser, already signed in.
2. If Claude Code is not on the computer yet, or does not work, APAD still opens and shows a short **Get started** list (below).
3. On the very first launch (no settings saved yet) the **Settings helper** opens by itself. It is a Claude Code session that asks a few questions (project folders, login/billing) and writes the config for you. **The first thing you see is Claude Code's own question whether you trust the APAD folder ("No, exit" is pre-selected): choose "Yes, I trust this folder"** — that is Claude's safety check, APAD does not skip it. "Skip — keep defaults" is always there (defaults: projects from `~/Projects`, this computer only, your existing Claude login); the helper stays in the project list on the left for later changes.

If double-clicking `APAD` does nothing, or it still does not start:
- On a fresh copy: the copy may have lost its "may run" permission. In your file manager, right-click `APAD` (and `Start APAD`) → Properties → Permissions → tick "Is executable" / "Allow executing file as program". On GNOME you may also need right-click → "Allow Launching". On KDE the first double-click may ask whether to run it — choose to execute it. Then double-click again.
- **If it still does not start**, a small window says why; if it mentions a drive that cannot run programs, copy the folder onto the computer itself.

**Windows 10 and 11**
1. Open the APAD folder in File Explorer and double-click **Start APAD (Windows)** (its type shows as "VBScript Script File"). No black window stays open; APAD starts and opens in your browser, already signed in. The other files named `APAD` / `Start APAD` are the Linux ones.
2. **Windows may show a warning** when you start APAD from a download or a zip. Windows marks files from the internet ("Mark of the Web"), and APAD is not signed by a publisher. Best: before unpacking, right-click the **zip** → **Properties** → tick **Unblock** → **OK**, then unpack it again. For a single file, right-click it → **Properties** → **Unblock**. If you see "Windows protected your PC" (SmartScreen), click **More info** → **Run anyway**. If an "Open File – Security Warning" asks, click **Open**. APAD itself never changes your PowerShell settings; it starts its helper with permission for that one run only.
3. Follow the same **Get started** list and the Settings helper as on Linux (Linux steps 2 and 3 above).

**Get started** (shown instead of the Settings helper when Claude Code is missing or does not work):
1. **Claude Code installed** — on a computer without it, APAD runs Anthropic's official installer by itself in a session you can watch; *Install Claude Code* does the same (APAD shows the exact command first; on Windows it runs in PowerShell in a window you can watch). If Claude Code is already somewhere APAD does not look, it offers *Use this one*.
2. **Signed in** — *Sign in* opens Claude Code's own sign-in (your browser asks you to confirm), or use a portable sign-in token / API key from *Sign-in & secrets*. The first time, Claude Code asks you to pick a text style and a login method — that is Claude Code itself.
3. **Settings** — the guided Settings helper (once 1 and 2 are done) or the Settings form.
Each step re-checks itself when its task ends. An older Claude Code works too: APAD says which of its features are unavailable (for example the usage strip) and offers *Update Claude Code*. If a session stops right away, its last output stays on screen and APAD offers one retry without its extras.

**Something wrong?** Double-clicking APAD with a broken config still opens the portal (safe mode: defaults, this computer only, on the config's port if that line is valid), and the notice offers the Settings helper to repair the file. Problems that stop APAD from starting at all appear in a small window.

## What APAD does on your computer
- **Where it listens**: on this computer only (`127.0.0.1`), with an access token always required. Another network address is an explicit setting (see *Config*); then the portal is open to the network over plain HTTP, protected only by the access token.
- **What it writes**: inside the APAD folder it writes only in `PERSONAL` (your settings, sign-in, sessions, saved screens, usage and log), in `runtime` (Bun for Linux and Windows) and in the playbook folder. Updates replace the program around `PERSONAL` and never touch it. Outside the folder it writes only what you switch on or ask for: the app-menu and desktop entries and starting with the computer (APAD menu → This computer), a Claude Code installation, Claude HUD, Git for Windows, private notes (in each of your projects, the folder `agent/private`, which also receives the notes from your other devices, and one line in the project's local ignore list, after you turn private notes on), and for a day the copies of files you paste or attach (in a private temporary folder).
- **Remote Control is on by default**: every Claude Code session APAD starts also uses Claude Code's Remote Control, so you can reach the session through your own claude.ai account (the Claude app and claude.ai/code on your other devices). The APAD page itself stays on this computer. A one-time note says so; switch it off in APAD menu → Settings → *Remote Control for new sessions*.
- **Problem reports** (off until you turn them on in APAD menu → Problem reports): when APAD keeps failing the same way, it can send a public GitHub issue to its developer, under your GitHub name. Its text holds the versions of APAD, Bun and Claude Code, your kind of system, the kind of error with its message, the place in APAD's program, and roughly how often and since when it happened; a problem that touches security goes privately, and only when you choose Send; you see it before it is sent (unless you choose automatic sending), and nothing is sent from a changed copy of APAD or without a GitHub account. Before a report, APAD also asks GitHub whether the same problem is already reported (a search on the report's signature).
- **Stop it**: APAD menu → Stop APAD. To start it again, double-click APAD.
- **Remove it**: stop APAD, remove its entries in APAD menu → This computer (the same switches that added them), then delete the APAD folder. Everything personal is in `PERSONAL` inside it: do not give that folder to anyone, it holds your secrets.

## Using APAD
- **Sessions**: click a project's **+** for a plain `claude` session, or its name for options (continue the last conversation, resume a past one, extra arguments — the dialog shows the exact command line first). Sessions keep running when you close the tab. After a restart they show as *interrupted* with one-click **Resume**.
- **New project**: **+ new** in the project list on the left creates the folder, gives it a `CLAUDE.md` and an `agent/` folder from the playbook (the playbook is the shared rule set APAD gives each project it creates; `agent/` is a folder of notes and rules that Claude Code reads at the start of each session), sets up git and opens a session in it. Publishing to GitHub stays your call, inside the session.
- **Usage strip** (bottom): plan limits (5-hour and weekly %, time to reset) and, for the open session, model, context % and cost. Cost is *API-equivalent, not billed* on a subscription login.
- **Done sound**: when Claude finishes its turn in a session and waits for you, the open APAD pages play a short fanfare (also on a phone that has the page open), so you notice without watching the screen. Browsers allow sound only after you have tapped or typed on the page once. On by default; switch it off in APAD menu → Settings.
- **Phone/touch**: the portal is reachable only on this computer unless you change the network setting (see *Config*). A key bar (Esc, Tab, Shift+Tab, Ctrl, arrows, Enter, Paste) shows on narrow or touch screens; ⌨ toggles it.
- **Pasting and files**: Ctrl+V (Cmd+V on a Mac) or the browser's Paste puts the clipboard's text into the session; on Windows a pasted line break becomes a new line in your message, never Enter. Files and images go in by pasting them, dropping them on the terminal, or with 📎 in the top bar (on a phone too): Claude Code gets the file's location — an image is attached to your message as [Image #1] (on Windows Claude opens it when it reads your message), any other file Claude reads when it needs it. APAD keeps these copies for a day in a private temporary folder.

## The APAD menu
The APAD menu is the list of pages on the left of the portal. One page per goal, listed there (on a phone: the list, then the page). Rare and developer things sit under each page's **Advanced**. Every confirmation is a small dialog of its own; a command line shows only under *Show details*.
- **Health**: every check (Bun, Claude Code, sign-in, git, GitHub, playbook, config, folders) with a **Fix** button where APAD can fix it — installing Claude Code with Anthropic's official installer, Claude or GitHub sign-in, fetching the playbook, a git name/e-mail form. Problems come first, each with its fix; passed checks are folded away. Fixes that run a command first say what they do (the command under *Show details*), then run as a terminal session you can watch. Advanced: the full report, the log, the login link.
- **Settings**: every setting that is not a secret (project folders, where new projects go, port, the Claude command, playbook sync…), checked the same way as at start-up and saved into your settings file (`PERSONAL/APAD.config.md`) with your notes kept — also in safe mode and without a working Claude. *Reset settings to defaults* keeps a dated backup.
- **Sign-in & secrets**: the portable sign-in token, an API key, the GitHub token and the portal access token — typed only here, shown back only as their last 4 characters.
- **Private notes** (off until you turn them on): keeps each project's working notes, its folder `agent/private`, the same on all your devices through your own private GitHub repository `apad-private-notes`; turning them on covers every project on that device, now and later, and you can stop a single project at any time. Files that look like they hold a password or key are not sent.
- **Artifacts**: when Claude publishes or updates a claude.ai artifact in an APAD session (or exports a Claude Doc), APAD keeps a copy in your private GitHub repository `apad-private-notes`, on its `artifacts` branch. The list shows the copies; each opens rendered in APAD, and *Open on GitHub* shows its code. Only you and the people you add to that repository can open the GitHub copy. Without a GitHub token (Sign-in & secrets) the copies stay on this computer until one is added.
- **Restart APAD** / **Stop APAD** at the end of the list (to start it again: double-click APAD). Under Health → Advanced: **Copy the login link** (for another browser on this computer; it contains your access token) and **Show the log** (what the APAD server wrote, secrets hidden). Config changes to folders and the claude command apply by themselves; `bind`/`port`/`access_token` changes show a Restart button. A restart is refused, with the reason, if the new config could not work; if the new server still fails, the old one comes back. After a token change, double-click APAD to open the page with the new token.
- **This computer**: *Start APAD when this computer starts* (a background service of your user, or your desktop's autostart) and *Add APAD to the app menu and the desktop*. Both are off by default, fully removable from the same place, and APAD offers to repair them if you move the folder.
- **Update APAD** (git checkouts): shows incoming changes and updates APAD's own files. If you changed APAD's own files, *Keep my changes aside and update* keeps them safe (named, recoverable) first; if this folder has its own commits, *Open a session in the APAD folder* lets Claude combine them. The playbook's own lessons are never touched by an update (share them from the Playbook entry). Then Restart. A plain copy is updated by copying a newer APAD folder over it.
- **Share APAD**: a clean copy without your settings, sign-in or sessions (both systems' runtime). To move APAD yourself, copy the folder.
- **Playbook**: its state in plain words, *Open the playbook*, *Collect new lessons now*. Advanced: the full report, old playbook locations in project files, and (development folder) saving its version in APAD.

## Windows notes
- **Git for Windows is optional**: without it new projects are plain folders (no version history) and Health offers *Install Git for Windows*; Claude Code also uses its Git Bash when it is there.
- **Start menu, desktop, start with Windows**: APAD menu → *Add APAD to the Start menu and the desktop* / *Start APAD when this computer starts* (a shortcut in your Startup folder, for your user only). Removing them is the same switch. Shortcuts hold no secrets; if you move the APAD folder, double-click **Start APAD (Windows)** in its new place and APAD fixes them.
- **Private files**: APAD's `PERSONAL` folder is readable only by your Windows user. A USB stick formatted FAT32/exFAT cannot do that — Health says so.
- **Both systems from one folder**: every APAD folder is ready for Linux and Windows (APAD menu → Health → *Linux and Windows*). Each computer keeps its own sessions and sign-in link; project folders can be listed for both systems in the Settings (each system uses its own).
- **Stopping**: APAD menu → Stop. Windows does not let you rename or move the APAD folder while APAD runs.

## Updating, copies and older versions
- **Update APAD**: APAD menu → Update APAD finds new versions on the Releases page by itself.
- **An older APAD that says it cannot read its releases** (it was made before APAD moved to this repository): unpack `APAD-<version>.zip` from the newest release, then in your APAD choose APAD menu → Update APAD → **Update from a folder…** and pick the unpacked `APAD` folder. From then on it finds new versions here by itself.
- **Update from a folder…** (APAD menu → Update APAD, in your daily APAD or any copy that is not a git checkout): choose a newer APAD folder (for example a copy on a USB stick). APAD copies and checks the new program first (*Version … is ready*), then *Restart to update* replaces only the program files — everything in `PERSONAL` stays as it is. If the new version does not start, or a file is held by another program, the previous version is put back by itself and the portal says why (*Retry* once the file is free). *Undo last update* brings the previous version back.
- **Updating a plain copy**: copy a newer APAD folder over yours; your `PERSONAL` folder stays as it is (APAD menu → Update tells you which kind of folder you have). An older APAD folder (settings and a `state` folder next to the program) moves them into `PERSONAL` by itself the first time you double-click APAD; nothing is deleted.
- **Copies**: to move APAD with your settings, **just copy the folder** (stop APAD first). Every APAD folder carries the runtime for Linux and Windows (APAD fills in and updates the other system's by itself whenever it is online), so a copy starts by double-click on either system, also without internet. APAD menu → **Share APAD** makes a clean copy: no settings, no sign-in, no sessions. Claude Code is not carried: a computer without it gets Anthropic's official installer on the first start.
- An `APAD` icon copied out of the folder (for example onto the desktop) only works if you added APAD to the app menu / desktop from the APAD menu once; use that option to get an icon that works anywhere.
- **Claude HUD** (the status bar with your usage inside every Claude session): when Claude Code has no status line yet, APAD installs Claude HUD (its newest version) and sets it up the same way everywhere — you see it happen and can undo it. If it is set up differently or another status line is in use, APAD only suggests the change (APAD menu → Health → Claude HUD… shows exactly what would change first). Anything it needs (a newer Claude Code, Node.js) is installed for your user by itself. The usage strip below the terminal stays as it is.

## More
Reference for when you need it: bringing an existing project up to the playbook, the playbook itself, settings, and carrying APAD on a USB stick.

### Integrate a project
**+ integrate** in the project list on the left (or **Integrate with the playbook…** in a project's dialog) brings an existing project up to the playbook in the APAD folder. The playbook alone defines what that means; APAD only prepares the project and runs the playbook's own tools.
- Choose a folder on this computer, or paste a GitHub link (`https://github.com/owner/name`). A folder outside your project folders is added only after you confirm it (its parent folder becomes a project folder). A private repository needs your GitHub token in **APAD menu → Sign-in & secrets**; APAD sends the token only to GitHub: for that download, for update checks, and to see whether your projects are up to date.
- APAD first does the plain steps itself, as a visible task: the download, a separate branch (`adopt-playbook`; with uncommitted changes, a separate folder beside the project, so nothing of yours is touched), the playbook's setup step, and the playbook's check. The dialog shows each step and the check's verdict line.
- Then **Start the integration helper** opens a Claude Code session in the project that works through the playbook with you: it surveys, writes a plan, and changes things only after you approve. It never pushes; anything that runs the project's own code asks you first. A repository of someone else is treated as untrusted (its own Claude settings, hooks and tools stay off, and the copy cannot push back).
- The integration is done when the playbook's check says OK. Close the helper any time: **Continue the helper** picks up the same conversation, **Check again** re-runs the check.

### Playbook
The bundled playbook (`agentic-pipeline-playbook/`) is the shared rule set every project reads. Projects add their own lessons to it as they work. APAD keeps it healthy:
- **Playbook** in the project list shows its state (clean / uncommitted / unpushed / behind / not a git repo) and opens a Claude Code session inside it; **⇅** runs a visible *Playbook sync* session that harvests reusable lessons the projects did not distil themselves (a count of new lessons appears when there are any; `playbook_sync: auto` in the config lets APAD open it by itself).
- **When does the count of new lessons / auto run?** The portal re-checks the playbook state and the projects' `agent/` folders about every minute (and when you return to the tab); remote ahead/behind is fetched every 15 min ("as of" in the tooltip). With `playbook_sync: auto` APAD opens the Playbook sync session itself on that check when something changed, at most once per `playbook_sync_min_hours` (default 12).
- If the playbook moves, a notice lists the project files that point at the old place, with a preview and a one-click repoint.
- **Add the `agent/` folder** (click a project without one) gives an existing folder its `CLAUDE.md` and `agent/` folder. An existing `CLAUDE.md` is never rewritten: the dialog shows the short block (read `agent/`, the playbook path, the distil-lessons rule) and appends it only if you tick the box.

### Config
Your settings, `PERSONAL/APAD.config.md` (the Settings helper writes it; template `APAD.config.example.md`): projects folders, where new projects go, the `claude` command (Claude Code itself or a wrapper that accepts its flags), optional API key (blank = your existing subscription login; a key means pay-per-token billing), optional `config_dir` for a portable Claude login. The portal listens on `127.0.0.1` by default (`bind: localhost` means the same); another `bind` address opens it to the network over plain HTTP, protected only by the access token.

### Portable sign-in (USB stick on other computers)
A copy of your APAD folder can carry a **portable sign-in token** instead of your login: APAD menu → *Sign-in & secrets* → *Signing in on another computer* → *Create a portable sign-in token*. Claude Code opens its sign-in page and prints a token valid for one year; paste it in the same place. Sessions then use your subscription (not billed per token; model requests only — no Remote Control, no claude.ai connectors). Anyone who has a copy of the folder can use your plan until the token expires.

### Portable (USB stick)
**Stop APAD before copying the folder** (APAD menu → Stop), then copy the whole folder: it starts on Linux and Windows, also offline. An APAD folder from before this version may still hold a copy of Claude Code in `runtime`; APAD no longer uses it and Health offers to remove it.
Everything personal is in `PERSONAL/` (settings, sign-in link, sessions, saved screens, usage, log). A copy of the whole folder carries it — for a copy without it use APAD menu → Share APAD. A copy that finds another folder's sessions sets them aside inside `PERSONAL` and starts fresh (new token, no sessions); each computer gets its own back. **What travels**: the code, your `PERSONAL` folder (settings and secrets), the playbook, the runtime for both systems, and optionally your Claude login (`config_dir` inside the folder — that puts a credential on the stick). **What does not**: the projects themselves, `gh`/git credentials, anything from `~/.claude` unless `config_dir` points into the folder, and the per-computer start/menu entries. The folder must be writable, and the drive must allow running programs. Linux: x86-64.
A copy without the `agentic-pipeline-playbook` folder needs that folder copied too; Health says so.

## For developers
The `./apad` command line is developer/agent tooling (run `./apad` alone for the list): `start [-d] [--port N] [--safe]`, `stop`, `status`, `open` (what the icon runs), `doctor`, `check-config`, `playbook status|repoint|bump`, `update`, `integrate`, `vendor-runtime`. Checks: `./apad selftest` (headless, no model tokens) before every commit, `./apad uicheck` (headless browser), `./apad sticktest` (copy + bare environment, launcher), `bun tools/text-lint.ts` (no shell instructions in user-facing text), `bun tools/leak-check.ts --tracked` (no personal file or secret in what git holds; also in the selftest, the git hooks in `tools/githooks` and on GitHub). What belongs to the program is listed in `PROGRAM.files`; `.gitignore` is generated from it (`bun server/layout.ts --gitignore`), so anything else in the folder is never committed. `bun tools/program-intact-test.ts` proves the program writes nothing outside its personal files (also on GitHub). Getting the code: clone with its submodule, `git clone --recurse-submodules`. Spec and decisions in `docs/SPEC.md`; the project's notes and rules in `agent/`.

## Contributing
Changes arrive as pull requests from a fork: see `CONTRIBUTING.md` (how to get the code, the rules a change keeps, the checks to run). Security problems: report them privately as `SECURITY.md` says, never in a public issue.

## Licence
No licence has been chosen yet. You may read the code, fork it on GitHub and run APAD for your own use; passing it on, changed or unchanged, is not permitted until a licence is chosen. By opening a pull request you allow the maintainer to use and distribute your contribution as part of this project.
