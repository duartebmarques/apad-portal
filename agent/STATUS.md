# STATUS
Goal: web portal mirroring Claude Code terminal sessions over host projects; portable, self-contained; the playbook nested in the root is the only definition of project standards. Spec: `docs/SPEC.md` (R1–R15, D1–D111).
State: built — M1–M6, R10–R15 and the decisions through D111 (SPEC milestones). Releases: this repository's Releases page.
Verified: every suite of `agent/TOOLS.md` passed on Linux and Windows through D106. D21, D107, D108, D109: selftest, their suites, ui-tour and uicheck pass on Linux (uicheck's touch and press-and-hold checks fail in the headless Chromium of Android's Linux terminal, before these changes too; they pass in a phone's own browser); the Windows suites not yet run for them. D110: selftest and release-test pass on Linux, and a copy of a pre-publication playbook followed the move against the real GitHub repositories with no sign-in and no git identity; not yet on Windows. D111 (done sound): selftest, uicheck (its new check; only the known touch and press-and-hold checks fail, as before) and ui-tour pass on Linux; not yet on Windows, not yet heard on a real screen or phone.
Verify: `./apad selftest`, `./apad uicheck`, `./apad sticktest`, `./apad launchtest`; on Windows the same with `apad.cmd` (`agent/TOOLS.md`).
Checks on GitHub: each pull request and each push to `main` runs the leak guard and the selftest on Linux and Windows (`pr.yml`); the full `ci.yml` is started by hand.
Where to develop: a clone outside any installed copy; never read any `PERSONAL/`.
Machine changes (outside this folder, each with how to undo it): none.
Pending restore: none.
In flight (started, not finished; with its task file): none.
Open: private notes: portal pages, timers and settings, the keep-both merge rule (D101) · a commit gate and project health line for projects made with APAD · the playbook's opt-in routing hook is switched on nowhere · backlog in `agent/tasks/` (repoint home path, Windows fetch sign-in window, installs on the earlier program repository)
Next: the Windows suites for D21, D107, D108, D109, D110, D111 before the next regular release (published so far as pre-releases, the latest v2026.11.30-6c6104d, with D111). QA and UX review of D107/D108 done; their findings fixed and re-checked. D111 (done sound): deep code review (one low finding, fixed) and selftest done; no independent QA pass and not heard on a real screen yet.
Private notes: `agent/private/` (never committed; missing = none).
