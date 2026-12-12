# Task: the Windows check failures get their cause fixed, and a rerun runs only what failed
Owner: backend
State: done (key bar cause open: see KNOWN_ISSUES)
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
- Measured (VM, quiet): Git Bash answers a line typed before it reads input (0/50/200 ms after spawn, after READY: 20/20 answered, 10-150 ms) — typeahead is never lost. Inside a full selftest on the quiet VM CREDS came 5029 ms after READY (the run's own load); 15 s was exceeded under host load. Also: lone ESC survives a resize just before/after it, OSC/DA/DSR replies before it, and "ESC TAB" merged; "ESC ESC [A" loses the first ESC (Alt+Up), and a DSR reply `ESC[3;1R` reaches the program as `ESC O R` (F3) — conhost, not APAD.
- uicheck on the quiet VM with the page-sent detail: 3 passes (also right after a selftest); page sent ESC 600 ms before Tab each time.
- Committed 61c1254 (selftest --only, see() waits). Running: vm-suites --only selftest,uicheck from the clean snapshot to reproduce the key bar failure with the new detail.
- vm-suites --only selftest,uicheck from the clean snapshot at 61c1254: selftest 628/628 (selftest2 not run, as designed), uicheck 80/80 — the key bar failure did not recur there.
- Reproduced with 4 busy loops inside the VM: uicheck key bar failed 1 of 2 (recorded "\t^[[Z…", ESC missing) while the page-sent detail shows ESC sent 637 ms before Tab on an open socket (no reconnect events). So the page is not the loss: it is after the WebSocket (server write → ConPTY → recorder).
- Same load, direct Bun PTY probe (no server, no browser), cat recorder and Bun recorder: ESC arrived 12/12. So plain ConPTY + recorder under load does not lose it.
- Running (last series, bounded): the same probe with a background `read; sleep 0.2` loop in the recorder's console, as uicheck's query poller has (10 runs). If ESC goes missing there, the cause is the test recorder's own poller subshell sharing the console; if not, stop and write up.
- Start: base 7e9676c. Next: read how the two selftest checks wait (tools/selftest.ts), measure the key bar bytes on Windows (raw bytes reaching the PTY vs what the recorder reads).
- Poller probe (background read+sleep loop in the recorder's console, quiet VM): ESC arrived 10/10 — not the cause. Chase stopped (bound). KNOWN_ISSUES rewritten. Next: VM `selftest --only phase-m2m3,tok` ×5, then `vm-suites --only python-install,selftest,uicheck`, then `vm-suites --end`.
- Final at b56e447 (Windows): python-install OK, selftest 628/628 (selftest2 not run), uicheck 80/80; then `selftest --only phase-m2m3,tok` 5/5 PASS (75/75 each), uicheck 2 more PASS (3 in a row). Linux: selftest 633/633, uicheck 85/85. Hosted pr.yml green at 61c1254 and b56e447.
