# Task: work that this computer sent itself is no news
Goal: when a session pushes from a second working folder of a project, APAD brings that work into the project's folder by itself, and never calls it somebody else's.
Owner: backend
State: in progress
Files: server/gitcheck.ts, server/main.ts, tools/own-push-test.ts, server/selftest.ts, APAD.config.example.md, docs/spec/D96.md, docs/spec/D98.md, web/app.js
Done-when:
- who made the newer work is known from the log of the server branch's ref; unknown is never claimed (D96 g)
- own work comes into a clean folder by itself, once, and not while another git holds a lock
- own work that cannot come in is one calm line in the project's dialog, nowhere else
- somebody else's work, mixed work and work on both sides are said as before
- the line of the setting "Look for newer code" no longer says "It only reads." (web/app.js)
- the whole checks on both systems, a review

## Log
- 2027-01-01: server, spec and the suite `own-push` built; 14 checks green on Linux, each seen red with a planted fault. The page needs no other change: it draws from `short`, `problem`, `fix`, `canUpdate` and `text`. Left: the setting's line, the whole checks, Windows, the review.
