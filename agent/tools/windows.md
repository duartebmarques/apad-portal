# Windows runs — the detail behind agent/TOOLS.md, one section per line there

## Commands and hosted runs
- R11 (Windows): `apad.cmd <command>` = `./apad` on Windows; `bun tools/launch-test.ts [-v]` (double-click path on THIS system: bootstrap, launcher, copy, port fallback, safe mode, both systems, no Git); `bun tools/real-claude-test.ts [--out DIR]` (the real Claude Code in an APAD session, not signed in, no model request); CI: `.github/workflows/pr.yml` runs by itself on each pull request, landing (`land/**`) and push to `main` (leak guard + selftest, both systems, read-only); `.github/workflows/ci.yml` (started by hand) — watch with `gh run watch <id> --exit-status`, failures `gh run view <id> --log-failed`; `APAD_TEST_FAKEW=1` runs the Windows fake family (compiled .exe) on Linux.

## Selftest on a remote Windows computer
- Windows selftest recipe: `git archive HEAD` of APAD, and of the playbook into `APAD/agentic-pipeline-playbook`, as one tar copied to the remote computer and unpacked there (with `runtime/bun.exe` and `runtime/versions.json` when its own Bun is not the pinned one); then, through the remote shell, `$env:Path = 'C:\Program Files\Git\bin;' + $env:Path; cmd /c 'apad.cmd selftest'` in that folder — without Git's `bin` on the Path the remote session has no `bash` and the first phase fails with "could not start `bash`" (17/20). Then `runtime\bun.exe tools/<suite>.ts` for hud-test, integrate-test, update-test, launch-test, notes-test, release-test, and `apad.cmd uicheck`, `apad.cmd sticktest`.

## Window checks
- Windows window checks (D69) need a desktop: a remote-shell session has no desktop (WinForms cannot show). Run the test as an interactive scheduled task in a signed-in desktop session (`schtasks /Create /TN t /TR <cmd> /SC ONCE /ST 23:59 /IT /RU <account>` + `schtasks /Run`, `/IT` without `/RP`); check visibility with `Get-Process | ? MainWindowTitle` or a screenshot. Clicking the form's buttons from a test: UI Automation sees them as Panes without Invoke (and a failed call still prints the next line), so find the button by name and `PostMessage(hwnd, 0xF5 /*BM_CLICK*/)`.

## Console windows
- Windows desktop console-window proof (D84): any change that starts programs from the server needs a run in a signed-in Windows desktop session with a console-window watcher (a PowerShell loop that records every visible console window, by process and window title, every few hundred ms while the test runs): a session without a desktop never shows a flashing console window, so a suite run through a remote shell cannot fail on one.
