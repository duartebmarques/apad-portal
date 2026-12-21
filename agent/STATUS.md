# STATUS
Goal: web portal mirroring Claude Code terminal sessions over host projects; portable, self-contained; the playbook nested in the root is the only definition of project standards. Spec: `docs/SPEC.md` (R1–R15, D1–D126).
State: built: M1–M6, R10–R15 and the decisions through D126 (SPEC milestones). Releases: this repository's Releases page. Latest regular release: v2026.12.20-947325b (D123 to D126 and the fixes since v2026.12.13-9e8fd1c); signed out it is the latest and both downloads match SHA256SUMS.
Verified for it: Linux selftest 1137/1137, uicheck 150/150; hosted checks on both systems; a local Windows VM: python-install, playbook selftest, python-test, uicheck 145/145, launch, stick, hud, integrate, update 46/46, release, notes, program-intact, agents, workflows, ui-tour 483 shots with every control shown; the Windows selftest passed but for phases that passed alone afterwards (a loaded VM, KNOWN_ISSUES). Black-box QA of the automatic rules update and a strict screen review: passed, findings fixed.
Not verified: real GitHub rate-limit answers and comments on a live issue (D123); the port filter (D125) on more than the maintainer's Android device.
Verify: `./apad selftest`, `./apad uicheck`, `./apad sticktest`, `./apad launchtest`; on Windows the same with `apad.cmd` (`agent/TOOLS.md`).
Checks on GitHub: each pull request and each push to `main` runs the leak guard and the selftest on Linux and Windows (`pr.yml`); the full `ci.yml` is started by hand.
Where to develop: a clone outside any installed copy; never read any `PERSONAL/`.
Machine changes (outside this folder, each with how to undo it): the routing hook's per-session files in the user's state folder (`agentic-pipeline-playbook/route-gate`; removed after 14 days by the hook; undo: switch the hook off and delete that folder).
Pending restore: none.
In flight (started, not finished; with its task file): D127 (review on a token-only portable APAD): pre-release v2026.12.21-b334eeb; since then only conversations get the token (facbdd8); next: the full Windows run on facbdd8, then `./apad release`. Playbook `bin/run-checks` + TK7, TK8 (slow checks with no agent waiting): on its master once its hosted check is green; next: move the pointer after the release. the intermittent rules-update failures on hosted Windows (KNOWN_ISSUES), evidence on branch diag/rules-scan.
Open: private notes: portal pages, timers and settings, the keep-both merge rule (D101) · a commit gate and project health line for projects made with APAD
Next: agent/ideas/BACKLOG.md; the intermittent checks in KNOWN_ISSUES name their cause on the next failure.
Private notes: `agent/private/` (never committed; missing = none).
