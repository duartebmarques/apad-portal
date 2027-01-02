# Task: a project with checks of its own is told what is so, and can have APAD's beside them
Goal: the line "Safety checks off: this project has checks of its own." no longer reads as unprotected, says what runs and what APAD cannot tell, and one press adds APAD's checks beside the project's own.
Owner: coordinator
State: done 2027-01-01
Decisions: D134 (b) to (d), D137, D138 (f), D143.

What was built
- The playbook's `bin/gate join` puts the gate beside own hooks, a `selftest` alias or `core.hooksPath`; it writes over nothing, and `remove` takes out only what is the gate's.
- Project settings say one of four words with its sign: "Protected.", "Partly protected.", "Not protected.", "APAD cannot tell."; the cause stands in Details. The press adds APAD's checks; where a project's own hook is in the way a session (`apad:checks`) solves it and asks first.
- One source for every place that speaks of it: the view of that project (`look`), never the remembered setting alone. The card of the yes for all projects, the row in "Keep my work safe" and the menu name each project that still needs the user.
- A project with checks of its own that was never pressed is never touched; one that the user pressed comes back after the setting for all goes off and on.

Kept as it is
- `gate.state=off` stays after a switch-off: it is the remembered choice.
- A project that is off by choice has the same box as any unprotected one.
- A second open page follows within about 12 s.
- A refusal is forgotten when APAD restarts.

Done-when:
- [x] `tools/project-gate-test.ts`, `tools/fix-test.ts`, `tools/safety-test.ts`, `tools/ui-check-gate.ts` and `tools/ui-check-safety.ts` have a check for each point that is red without it.
- [x] Each word on the page agrees with a real commit and a real merge, tried by hand in a browser (Linux).
- [ ] The same by hand on Windows, and the join done by a real session in a project with husky. Not tried yet: KNOWN_ISSUES, "Not tried by hand yet".

Log:
- 2027-01-02: state set to done from the landing on main (34c2ce3). Not tried by hand yet: KNOWN_ISSUES, "Not tried by hand yet".
