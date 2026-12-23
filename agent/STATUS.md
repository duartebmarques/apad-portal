# STATUS
Goal: web portal mirroring Claude Code terminal sessions over host projects; portable, self-contained; the playbook nested in the root is the only definition of project standards. Spec: `docs/SPEC.md` (R1–R15, D1–D132).
State: built: M1–M6, R10–R15 and the decisions through D129 (SPEC milestones). Releases: this repository's Releases page. Latest regular release: v2026.12.23-ee83236 (each session shows whether it works, waits for the user or finished, D131; a slow start is waited for, D130; private notes start fewer git programs; the git guard covers more settings). On main since, not released: private copies of the projects on GitHub, by themselves after one yes (D132).
Verified for it: Linux selftest 1327/1327, uicheck 195/195, the tour; all hosted jobs on both systems and the loaded run; on Windows 10 the short check (selftest part 399/399, uicheck 190/190, launch 45/45, stick 6/6, program-intact 20/20); the published download matches its checksums. Private copies (D132): tried once on the real GitHub (made private, later commits, an amended commit, switched off).
Not verified: a real desktop notification of a session that waits (D131); the git guard with partial clones; private notes with a fine-grained GitHub token that lacks a right, and after the repository was deleted; the one-yes sync of every project on the real GitHub and between two physical computers (the tests use a stand-in GitHub); a review on a real portable APAD with a real token (D127); real GitHub rate-limit answers and comments on a live issue (D123); the port filter (D125) on more than the maintainer's Android device.
Verify: `./apad selftest`, `./apad uicheck`, `./apad sticktest`, `./apad launchtest`; on Windows the same with `apad.cmd` (`agent/TOOLS.md`).
Checks on GitHub: each pull request and each push to `main` runs the leak guard, the selftest in shards on Linux and Windows, uicheck and the tour, and on Windows four more suites and the tour, a size per machine (`pr.yml`, about 7 minutes); the full `ci.yml` is started by hand.
Where to develop: a clone outside any installed copy; never read any `PERSONAL/`.
Machine changes (outside this folder, each with how to undo it): the routing hook's per-session files in the user's state folder (`agentic-pipeline-playbook/route-gate`; removed after 14 days by the hook; undo: switch the hook off and delete that folder).
Pending restore: none.
In flight (started, not finished): none. The loaded run after v2026.12.23-ee83236 passed (D129).
Open: none beyond In flight.
Next: agent/ideas/BACKLOG.md; the intermittent checks in KNOWN_ISSUES name their cause on the next failure.
Private notes: `agent/private/` (never committed; missing = none).
