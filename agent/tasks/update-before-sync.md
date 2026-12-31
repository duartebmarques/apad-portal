# Task: the update of APAD is offered before playbook sync sessions start
Goal: at start APAD first looks for its own update and offers it; only then may it start playbook sync sessions, which otherwise keep the user from restarting APAD for the update.
Owner: coordinator
State: open
Done-when:
- at start no playbook sync session starts before the update check has ended (found, none, failed or offline)
- while an update is offered and not answered, no sync session starts by itself; after "later", or without an update, they start as before
- offline or with a check that hangs, sync still starts (by the end of the check, which has its own limit)
- a test shows each case, and fails without the change; the spec says the order

Log:
- 2026-12-31 begun, nothing built yet. Next: read how server/main.ts starts sync sessions (server/playbook.ts, server/sessions.ts) and when the update check runs; settle the design; then build.
