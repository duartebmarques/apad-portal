# Task: a selftest that failed in few phases needs only those again
Goal: one failed check of about two thousand no longer costs a second whole selftest. On unchanged code only the failed phases run again, and that completes the first run. The maintainer decided it.
Owner: main
State: done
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

## Step 2: the review's findings
Base: fdfbf17
Start from: tools/commit-gate.ts, server/selftest.ts, tools/release.ts, tools/gate-test.ts, docs/spec/D126.md
Design (line numbers of the base):
- First merge the main branch. No new options; the change stays small.
- server/selftest.ts:3405: a rerun completes although the check that failed never ran again. Each name in `first.failed` must stand as ok in the rerun (exception: the "ran to the end" names).
- server/selftest.ts:25, tools/commit-gate.ts:92: a newer whole run that ended without a result (killed, crash, hang) makes the older failure not completable.
- tools/commit-gate.ts:75: `keepOutput` also keeps the logs that `green/<tree>` names.
- tools/commit-gate.ts:145: completion removes the claim, so a code can get a second rerun and lose the first failure. One rerun a code until a whole run passes.
- tools/commit-gate.ts:143: `green/<tree>` is written although a newer failing run landed between; a late error leaves "pass" although "not completed" was said. Test with two worktrees.
- Windows: a rename refused for a moment is tried again (use a helper the project has); the stopped-rerun test runs there too where a portable stop exists.
- New rule: `--failed` refuses when a phase of the newest failure also failed in the whole run before it on the same code; one plain line, which names the whole selftest.
Done-when:
- the ordinary case, through the real entry with planted phases: one failed check in one phase of an unchanged tree is completed by `--failed` straight away, and the failed run's last line names that command
- a check in tools/gate-test.ts for each line above, each seen red without its mend (throwaway copy); gate-test passes
- docs/spec/D126.md and agent/tools/selftest.md say it
Constraints:
- A release run uses this computer: run only `nice -n 15 runtime/bun tools/gate-test.ts`, one at a time, APAD_TEST_NO_OPEN=1. Do not run the whole checks and do not wait for them; hand back their `run-checks` command.
- Commit `wip:` on feat/rerun-failed-phases and push, without force, after the mends and at the end. Work only in this worktree; leave no program or temp folder.

## Log
- 2026-12-26 22:50: task written, base main after 1.4.2.
- 2026-12-26: step 1 built (`selftest --failed`). Tested on Linux: gate-test, and the phases gate, release, rules, guards, ci-tools, leak, workflows, project-gate. Each refusal's check was seen failing without its rule. Open: the whole selftest, Windows, review.
- Decided while building: the rerun is used up when it starts (a stopped one counts as failed), and a whole run that fails again gives no new one; the first run must be of the same system.
- 2026-12-27: step 2 built. Observed on Linux: gate-test 63/63. Each mend taken out alone in a throwaway copy made its check fail (62/63 to 59/63): what failed first must run again; a stopped newer whole run, before the rerun and during it; outputs a green record names; the kept mark; the undo and the order of the green record; a phase that failed twice. One gate-test run failed 4 checks because the temp folder's quota was full (EDQUOT in its output); with the temp folder on another disk it passed.
- Unproven: the Windows parts (a result held by another program; the stopped rerun, where Windows gives exit code 1 and so no "stopped" line) have not run. No library or API is new.
- Decided while building: a whole run that failed without a record (a faulty document, files changed) keeps its mark in `begun/`, so it stands in the way of a rerun like a stopped one; one that passed does not.
- 2026-12-27: REVIEW (deep) of 55aa72b: 0 high, 2 med, 1 low, all mended: a check's name with a time or count in it is known again in the rerun; an error after the failure was moved away puts back the same file, which needs no space; the undo touches the green record only once the rerun began to write it, so a whole run that passes beside it keeps its own. Each check seen red without its mend; gate-test 66/66 on Linux.
- Decided: a rerun that is unsure leaves the tree without a green record; the worst case is one more whole run.
- 2026-12-27: released with 1.5.0 (b79fb29).
