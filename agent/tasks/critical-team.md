# Task: every role critical and honest, and what a role misses is repaired
Goal: the playbook's roles say plainly what is bad, the brief included, and a design is judged as its user sees it.
Owner: coordinator
State: done
Done-when:
- a correction by the user changes the product or the playbook in the same unit of work; a note on one machine never counts as done
- the ux role has a trial with pictures whose verdict is known, one of them approved; a changed ux text counts only after it
- a role that misses what the user sees is repaired by the coordinator before the work goes on
- the playbook's lint and selftest are green, its reviewer stage passed on the whole range, it is on its master and this project points to it

Step: the rules on corrections (state-files), the trial of the ux role as a scenario, the coordinator's rule on a role that misses; order and reasons in the brief
Base: the playbook's 36f0de3 on feat/ux-whole-screen (its master: 14241fb)
Start from: patterns/state-files.md, tests/scenarios.md, agents/coordinator/rules.md in the playbook

Log:
- 2026-12-25 the exchange (`Disagree:` / `Answer:`), the judging of whole screens and the fresh judge are built on the playbook's branch feat/ux-whole-screen; the four points above are left.
- 2026-12-25 done: on the playbook's master at c47d7c1 and pointed to. Review: 2 medium and 5 low closed, then 1 medium, then pass. The trial of the ux role failed first (a yes or no could not tell a good design with loose ends from a wrong one), passed after the question got three answers. Not run on Windows.
