# Task: the Windows check failures get their cause fixed, and a rerun runs only what failed
Owner: backend
State: in progress
Goal: three Windows failures found and fixed at their cause (no longer waits): uicheck "key bar: exact bytes" (leading Esc missing), selftest "oauth_token … in the session" and "statusline: project-level status line wins" (a fixed wait for a line); `./apad selftest --only <phase>[,…]` + `--list`.
Done-when:
1. Each cause stated with the measurement that shows it, and fixed.
2. `apad.cmd uicheck` passes 3 times in a row on Windows; the two selftest phases involved pass 5 times in a row there via `--only`.
3. `./apad selftest` (full) and `./apad uicheck` green on Linux; one full Windows run of python-install, selftest, uicheck green at the final commit.
4. KNOWN_ISSUES lines on the key bar and the oauth check replaced by what is now true; TOOLS.md has the `--only` line; SPEC updated if a product behaviour changed.

## Log
- Measured (VM, direct Bun PTY probe, no server or browser): a lone ESC written to the PTY reaches both a Git Bash `stty raw; cat -v` reader and a Bun raw-mode reader within 600 ms, alone and before a Tab; "ESC TAB" in one write arrives as both bytes. So ConPTY does not lose a lone ESC on its own. uicheck now names the bytes the page sent in the key bar detail (WebSocket.send wrapper); one uicheck on the quiet VM passed 80/80.
- Measured: the statusline failure's detail held PowerShell's window-title escape, so the stand-in had received the line and PowerShell had started; the 4 s wait ended before PowerShell printed. The oauth failure's empty detail = no CREDS line at all in 15 s; its READY wait (4 s) was never checked.
- Built (uncommitted): `selftest --only/--list` (checks tagged with their phase via AsyncLocalStorage; FAIL prints `rerun with --only …`); `Viewer.see()` stall-aware wait naming what was seen; vm-suites selftest2 only after a failed selftest, only its phases.
- Start: base 7e9676c. Next: read how the two selftest checks wait (tools/selftest.ts), measure the key bar bytes on Windows (raw bytes reaching the PTY vs what the recorder reads).
