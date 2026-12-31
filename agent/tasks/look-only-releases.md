# Task: how much a release that changes only the look has to pass
Goal: a release that changes only the look is out sooner, without a fault that only the longer checks would show.
Owner: coordinator
State: done
Done-when:
- the user has decided; a yes stands in agent/RULES.md (RU8) and D129, with what counts as "only the look"

Log:
- 2026-12-27 written down as a task: the question was asked before and stood in no list.
- 2026-12-31 decided: only `.css`, pictures and documents changed: no Windows 10 check (RU8, D129). The hosted checks on the released commit stay: they draw every screen on two Windows versions, where text is taller, and most layout faults showed there. There is one hosted run for a commit, so no second one to drop.
