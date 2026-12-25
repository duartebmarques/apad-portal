# Task: no helper waits for slow checks, and each role does only its own work
Goal: what a helper costs goes into work: a wait costs nothing, and screens are built by the role for screens.
Owner: coordinator
State: done
Constraints: a guard, not a further sentence: TK5, TK7 and the roles' own lines said it already and were not followed; a short check of the changed part stays allowed; no false refusal for the coordinator's own background run; Linux and Windows
Start from: the playbook's bin/route-gate, bin/brief, bin/run-checks, agents/backend/PROFILE.md, agents/frontend/PROFILE.md, patterns/token-efficiency.md
Done-when:
- in a helper, the whole checks named in the project's `checks` line and waits for them (sleep, polling, following a hosted run) are refused with the way out: commit, push, hand back the run-checks command
- a brief that asks a helper to run the whole checks or to wait is refused when the coordinator starts it
- a backend that is about to edit the files of screens (the project names them) is refused, with the frontend named; a step that needs both is two steps
- a helper with a conversation above a limit is not continued for a new round: a fresh one starts from its report
- each guard was seen to refuse the real cases of 2026-12-25 and to let the normal ones through

Log:
- 2026-12-25 the user: agents sit waiting with hundreds of thousands of tokens, and backend agents do screens. Measured on that day's three builders: of 82 million tokens read (each turn reads the conversation again, mostly from the cache) 45 million went to calls that only waited for tests; two conversations had grown to about 600,000. The coordinator's briefs had asked for it. All three stopped the same hour, their checks run by script.
- 2026-12-25 done: the guard is on the playbook's master (f035f36) and switched on here by agent/helpers.json. Reviewed twice. Replayed on that day's transcripts it refuses all seven briefs that asked for the whole checks; about 6 of 582 briefs were refused wrongly. The same evening it refused a helper's whole screen tour and the coordinator's new round to a helper of 276,000 tokens. Not run on Windows. Left: the release role hands back its hosted run's address as the others do.
