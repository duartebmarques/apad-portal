# STATUS
Goal: web portal mirroring Claude Code terminal sessions over host projects; portable, self-contained; the playbook nested in the root is the only definition of project standards. Spec: `docs/SPEC.md` (R1–R15, D1–D115).
State: built — M1–M6, R10–R15 and the decisions through D114 (SPEC milestones). Releases: this repository's Releases page.
Verified: every suite of `agent/TOOLS.md` passed on Linux and Windows through D114. Windows (local VM, 2026-11-30): playbook selftest, python-install, python-test, uicheck 72/72, launch 29/29, stick 6/6, hud 44/44, integrate 34/34, update 30/30, release 36/36, notes 24/24, program-intact 20/20, agents, workflows, ui-tour 179 shots 203/203 at 685b841; the selftest's D110 check failed there only because of Git for Windows' CRLF checkout (test fixed), then selftest 558/558 (one run had one intermittent update check, KNOWN_ISSUES). Linux: uicheck's touch and press-and-hold checks fail in the headless Chromium of Android's Linux terminal (they pass in a phone's own browser). D111 (done sound): not yet heard on a real screen or phone. D113 (Remote Control with the portable token): seen working in a real APAD session. D114: in the daily copy. D115 (Health names its time limit on Windows): selftest on Linux and in the Windows VM (559/559), hud-test on Windows; a second Windows selftest run had the intermittent update checks of KNOWN_ISSUES.
Verify: `./apad selftest`, `./apad uicheck`, `./apad sticktest`, `./apad launchtest`; on Windows the same with `apad.cmd` (`agent/TOOLS.md`).
Checks on GitHub: each pull request and each push to `main` runs the leak guard and the selftest on Linux and Windows (`pr.yml`); the full `ci.yml` is started by hand.
Where to develop: a clone outside any installed copy; never read any `PERSONAL/`.
Machine changes (outside this folder, each with how to undo it): none.
Pending restore: none.
In flight (started, not finished; with its task file): none.
Open: private notes: portal pages, timers and settings, the keep-both merge rule (D101) · a commit gate and project health line for projects made with APAD · the playbook's opt-in routing hook is switched on nowhere · backlog in `agent/tasks/` (Windows fetch sign-in window, installs on the earlier program repository)
Next: a regular release (all Windows suites green; needs the maintainer's go). D111 (done sound): no independent QA pass and not heard on a real screen yet.
Private notes: `agent/private/` (never committed; missing = none).
