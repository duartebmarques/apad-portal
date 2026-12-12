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
- Start: base 7e9676c. Next: read how the two selftest checks wait (tools/selftest.ts), measure the key bar bytes on Windows (raw bytes reaching the PTY vs what the recorder reads).
