# Task: a selftest that failed in few phases needs only those again
Goal: one failed check of about two thousand no longer costs a second whole selftest. On unchanged code only the failed phases run again, and that completes the first run. The maintainer decided it.
Owner: main
State: open
Files: tools/commit-gate.ts, server/selftest.ts, tools/gate-test.ts, tools/release.ts (only if it reads the record itself), docs/spec/D126.md, agent/tools/selftest.md, agent/TOOLS.md

## Step 1: a rerun completes a run
Design:
- A whole run that ended by itself and failed keeps, beside its result, which phases failed and which passed, for its code key and its tree.
- `./apad selftest --failed` runs exactly the failed phases of the newest whole result for this code. All pass: the record becomes green for the code and for the tree, as after a whole run, and says that it was completed by a rerun, with the first failure's checks and log. The verdict line says so too. A failed run's last line names this command.
- It completes only when: the tree is the very one of the first run (a document changed: as today, by the code key, for a commit; the release's exact tree needs its own); the first run was whole, on the pinned Bun and the playbook its tree names; at most 3 phases failed; no failure belongs to the run as a whole (left files or programs, a crash, a missing phase, the folder changed): those ask for a whole run, as the present "rerun with the whole selftest" does.
- Once only: a rerun that fails too makes the result a plain failure for that code; then only a whole run clears it. So nobody retries until it is green.
- Nothing is forgotten: the first failure's output stays under failed/, and the record of a completed run keeps the names of the checks that failed first; the release tool prints them ("passed on a rerun: ...") without stopping.
- Hosted jobs are not touched.
Done-when:
- a test for each line above, with a planted failing phase: completes, other tree, changed code, more than 3, a failure of the whole run, a second failure, an interrupted rerun, two runs at once on one code
- the commit gate and the release tool take a completed record; a partial run by --only still writes none
- docs/spec/D126.md, agent/tools/selftest.md and the tool list say it; both systems (no Linux-only call)
Constraints:
- Tests under `python3 agentic-pipeline-playbook/bin/lock take checks-heavy --limit 900 --wait 3000 --owner rerun -- <command>`, one program at a time: gate-test, and selftest phases of the changed files. APAD_TEST_NO_OPEN=1. The whole selftest is left to the coordinator.
- Commit `wip:` on feat/rerun-failed-phases and push it, without force.

## Log
- 2026-12-26 22:50: task written, base main after 1.4.2.
- 2026-12-26: step 1 built (`selftest --failed`). Tested on Linux: gate-test, and the phases gate, release, rules, guards, ci-tools, leak, workflows, project-gate. Each refusal's check was seen failing without its rule. Open: the whole selftest, Windows, review.
- Decided while building: the rerun is used up when it starts (a stopped one counts as failed), and a whole run that fails again gives no new one; the first run must be of the same system.
