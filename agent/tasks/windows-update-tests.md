# Task: hosted Windows check failures in the update, terminal and temp-folder checks
Goal: find the cause of the hosted Windows selftest failures by evidence and fix the cause, not the symptom.
Owner: backend
State: in progress
Done-when:
- each failing check: cause stated (proven / inferred / unknown) and either fixed or made to name its cause next time
- hosted Windows job green 3 times in a row on the branch (statistical)
- every test removes its temp folders; the selftest fails, naming them, when one is left
Log:
- 2026-12-13 15:26 "update: swap: the staging folder is gone": tools/swap.ts wrote `done` before deleting the staging copy (file by file, slow on Windows). Proven on Linux by a planted 4 s delete: the old order fails the check (13 entries left, the staged version still offered), the new order passes. Fix: staged.json removed and staging renamed before `done`, deleted after.
- 2026-12-13 15:26 reattach nudge: a program busy 300 ms at a time saw 3 of 10 shrink+restore pairs 80 ms apart; restoring on the program's first output (at most 1 s) gave 10 of 10 (Bun terminal, Linux). Server changed.
- 2026-12-13 15:26 Bun 1.4.5: Bun.spawn/spawnSync without env do not see later process.env changes (node:child_process does); so m6's process.env changes do not reach r10's update runs.
- 2026-12-13 16:05 commits 6a94ae1 (update swap), 22b29b1 (nudge), d21afaf (terminal + update diagnostics) pushed; each on a green selftest.
- 2026-12-13 16:05 temp folders: the selftest runs in its own temp folder and fails naming apad-* leftovers. Found and fixed: api-sweep's 8 pending sync folders (one per body sent to /api/playbook/sync), the paste folder, the apad-done folder. Selftest 788/788.
- next: draft PR, hosted Windows run 3 times in a row.
- 2026-12-13 16:20 hosted Linux named the send test's leftover: apad-sending-test-*/fdj/faults/journal.json, a fault journal saved by server/faults.ts's exit handler after the test removed its base. Fixed (flush at use + removal at exit). m6 "sa.argv[0].match" on undefined: argvOf waited a fixed 4 s for the stand-in's ARGV line; now a stall-adjusted 20 s, and a missing line is a named failure. Rebased on a5387c3; selftest 788/788.
