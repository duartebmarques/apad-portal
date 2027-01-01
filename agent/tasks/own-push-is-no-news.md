# Task: work that this computer sent itself is no news
Goal: when a session pushes from a second working folder of a project, APAD never calls that work somebody else's and raises no alarm for it; it changes no file by itself.
Owner: backend
State: in progress
Files: server/gitcheck.ts, server/backup.ts, tools/own-push-test.ts, tools/backup-test.ts, server/selftest.ts, docs/spec/D96.md, docs/spec/D98.md, docs/spec/D132.md
Done-when:
- who made the newer work is known from the log of the server branch's ref; unknown is never claimed (D96 g)
- own work is one calm line in the project's dialog: nothing in the bar, its menu or the project's row, also where the project's server is its private copy
- APAD's own checks change nothing in the folder: its version, its index, its files
- somebody else's work, mixed work and work on both sides are said as before
- "Get the newer version" brings in the version that was looked at, once, and not while another git holds a lock
- the page offers that button beside the calm line (frontend)
- the whole checks on both systems, a review

## Log
- 2027-01-01: server, spec and the suite `own-push` built. Bringing own work in by itself was built and taken out again: the setting promises that a check changes no file (D96 g). Left: the button beside the calm line, the whole checks, Windows, the review.
