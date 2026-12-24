# STATUS
Goal: web portal mirroring Claude Code terminal sessions over host projects; portable, self-contained; the playbook nested in the root is the only definition of project standards. Spec: `docs/SPEC.md` (R1–R15, D1–D136).
State: built: M1–M6, R10–R15 and the decisions through D129 (SPEC milestones). Releases: this repository's Releases page. Latest regular release: v1.0.0 (2026-12-24, e2d1f56): guardrails for projects (D134), mockups in Penpot (D135), version numbers (D136), one way for each thing the product did in several places (D133). On main since, not released: nothing.
Verified for it: Linux selftest 1487/1487, uicheck 218/218, the tour; all hosted jobs on both systems; on Windows 10 the short check (selftest part 410/410, launch 45/45, stick 6/6, program-intact 20/20, uicheck 213/213 on its second run: the first lost one Esc to the known MSYS fault) and Penpot's real library with Edge; the published download matches its checksums; an install of v2026.12.23-62bf8d0 updates to it (its code against the stand-in GitHub).
Not verified: mockups in Penpot (D135) on design.penpot.app, on another Penpot than 2.20.0, and Penpot's real library on Windows; a real desktop notification of a session that waits (D131); the git guard with partial clones; private notes with a fine-grained GitHub token that lacks a right, and after the repository was deleted; the one-yes sync of every project on the real GitHub and between two physical computers (the tests use a stand-in GitHub); a review on a real portable APAD with a real token (D127); real GitHub rate-limit answers and comments on a live issue (D123); the port filter (D125) on more than the maintainer's Android device.
Verify: `./apad selftest`, `./apad uicheck`, `./apad sticktest`, `./apad launchtest`; on Windows the same with `apad.cmd` (`agent/TOOLS.md`).
Checks on GitHub: each pull request and each push to `main` runs the leak guard, the selftest in shards on Linux and Windows, uicheck and the tour, and on Windows four more suites and the tour, a size per machine (`pr.yml`, about 7 minutes); the full `ci.yml` is started by hand.
Where to develop: a clone outside any installed copy; never read any `PERSONAL/`.
Machine changes (outside this folder, each with how to undo it): the routing hook's per-session files in the user's state folder (`agentic-pipeline-playbook/route-gate`; removed after 14 days by the hook; undo: switch the hook off and delete that folder).
Pending restore: none.
In flight (started, not finished): none. The loaded run after v2026.12.23-ee83236 passed (D129).
Open: none beyond In flight.
Next: agent/ideas/BACKLOG.md; the intermittent checks in KNOWN_ISSUES name their cause on the next failure.
Private notes: `agent/private/` (never committed; missing = none).
