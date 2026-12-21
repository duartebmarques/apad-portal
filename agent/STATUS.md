# STATUS
Goal: web portal mirroring Claude Code terminal sessions over host projects; portable, self-contained; the playbook nested in the root is the only definition of project standards. Spec: `docs/SPEC.md` (R1–R15, D1–D126).
State: built: M1–M6, R10–R15 and the decisions through D127 (SPEC milestones). Releases: this repository's Releases page. Latest regular release: v2026.12.21-ab5ff76 (D127: code review on a portable APAD that signs in with its token); signed out it is the latest and both downloads match SHA256SUMS.
Verified for it: Linux selftest 1140/1140; hosted checks on both systems; every suite of the local Windows VM run (one selftest check opened its session after the check's 3 s wait and passed alone; the wait is fixed since).
Not verified: a review on a real portable APAD with a real token (D127); real GitHub rate-limit answers and comments on a live issue (D123); the port filter (D125) on more than the maintainer's Android device.
Verify: `./apad selftest`, `./apad uicheck`, `./apad sticktest`, `./apad launchtest`; on Windows the same with `apad.cmd` (`agent/TOOLS.md`).
Checks on GitHub: each pull request and each push to `main` runs the leak guard and the selftest on Linux and Windows (`pr.yml`); the full `ci.yml` is started by hand.
Where to develop: a clone outside any installed copy; never read any `PERSONAL/`.
Machine changes (outside this folder, each with how to undo it): the routing hook's per-session files in the user's state folder (`agentic-pipeline-playbook/route-gate`; removed after 14 days by the hook; undo: switch the hook off and delete that folder).
Pending restore: none.
In flight (started, not finished; with its task file): none. The intermittent rules-update failures on hosted Windows are fixed (a dead process's number reused by another program; hosted repeat of the whole selftest: 0 of 16 with a rules-update failure), not released yet.
Open: private notes: portal pages, timers and settings, the keep-both merge rule (D101) · a commit gate and project health line for projects made with APAD
Next: agent/ideas/BACKLOG.md; the intermittent checks in KNOWN_ISSUES name their cause on the next failure.
Private notes: `agent/private/` (never committed; missing = none).
