# STATUS
Goal: web portal mirroring Claude Code terminal sessions over host projects; portable, self-contained; the playbook nested in the root is the only definition of project standards. Spec: `docs/SPEC.md` (R1–R15, D1–D105).
State: built — M1–M6, R10–R15 and the decisions through D105 (SPEC milestones). Releases: this repository's Releases page.
Verified: every suite of `agent/TOOLS.md` passes on Linux and Windows, and the hosted checks are green on this commit.
Verify: `./apad selftest`, `./apad uicheck`, `./apad sticktest`, `./apad launchtest`; on Windows the same with `apad.cmd` (`agent/TOOLS.md`).
Checks on GitHub: each pull request and each push to `main` runs the leak guard and the selftest on Linux and Windows (`pr.yml`); the full `ci.yml` is started by hand.
Where to develop: a clone outside any installed copy; never read any `PERSONAL/`.
Machine changes (outside this folder, each with how to undo it): none.
Pending restore: none.
In flight (started, not finished; with its task file): none.
Open: private notes: portal pages, timers and settings, the keep-both merge rule (D101) · a commit gate and project health line for projects made with APAD · the playbook's opt-in routing hook is switched on nowhere.
Next: —
Private notes: `agent/private/` (never committed; missing = none).
