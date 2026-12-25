# Task: playbook: strays sees left browsers; builders never hold for long checks; the hook's installer is careful
Goal: four small faults of the playbook, each seen in this project, are fixed in the playbook's development clone.
Owner: coordinator
State: done
Done-when:
- `bin/strays` lists a program whose parent has ended and whose command names a profile or state folder in the system's temp folder (`--user-data-dir`, `--state`), and still no program of the user's or of another live session; its docstring and its test hold the case
- the backend and frontend workflows (step 5) and profiles say the same as TK7: a self-test of over about 5 minutes is not run by the builder, who runs the suites of what it changed, commits as `wip:`, pushes and hands back its `run-checks` command; the coordinator's workflow runs it
- `bin/route-gate --install` keeps the file's mode, reads a file with a byte order mark, and names what is wrong when `hooks` is not an object
- when `- allowed: ... --force-with-lease` stands in agent/RULES.md but agent/guards.json has no matching permission, the question of the force-push row says so in its text, so that the reader knows why it is asked
Step: one commit per fault, each by CONTRIBUTING.md (a test that fails before; lint; `bin/selftest`). No new rule where an existing one can be sharpened.
Start from: bin/strays, bin/route-gate (`install`, `guard_hits`, the row "force-push"), agents/backend, agents/frontend, agents/coordinator/workflows/feature.md, tests/
Log:
- 2026-12-25 seen: browsers of ended tests ran for hours while `strays` printed "none"; three builders held long conversations for whole-product checks; a force-push that the project's rules allow was asked about five times.
