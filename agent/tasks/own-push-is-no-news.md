# Task: work that this computer sent itself is no news
Goal: when a session pushes from a second working folder of a project, APAD never calls that work somebody else's and raises no alarm for it; it changes no file by itself.
Owner: backend
State: done 2027-01-01
Files: server/gitcheck.ts, server/backup.ts, tools/own-push-test.ts, tools/backup-test.ts, server/selftest.ts, web/app.js, tools/ui-check-sent.ts, tools/ui-check.ts, tools/ui-tour.ts, agent/tools/screens.md, docs/spec/D96.md, docs/spec/D98.md, docs/spec/D132.md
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
- 2027-01-01: the button is written, NOT yet run in any browser: `drawLaunchGit` in `web/app.js` (shown for `behind`, `from` here, nothing unsaved; not tied to `canUpdate`, which the server keeps false for such work), its page check `tools/ui-check-sent.ts` (called by `tools/ui-check.ts`), the tour's shot `project-dialog-git-sent-here`, D96 (g).
  Left, in this order, one browser at a time, with 2,500 MB available and no self-test or `bin/land` running:
  1. Red first: with `web/app.js` as in afd7973, `bun tools/ui-check-sent.ts` must fail at the button; the check of work from elsewhere must pass. Put the file back.
  2. Green: `bun tools/ui-check-sent.ts --shots <folder>`; look at `sent-here-*` at 1280 and 390 wide (quiet button, no box, no amber), and at the refusal, unsaved and elsewhere pictures.
  3. `./apad ui-tour --shots project-dialog-git-sent-here --out <folder>`; then a whole tour, as only that one judges the coverage.
  4. The existing checks of the same dialog: `bun tools/ui-check-fix.ts --git`.
  5. The whole checks on both systems, the ux stage, the review. feat/own-checks changes the same dialog: rebase once it has landed.
- 2027-01-01: reviewed, passed; three rare cases are named under Limits in D96 (g). Left: the page's checks on both systems, a look at the pictures.
- 2027-01-01: the button's page check ran: red without the button, 7 of 7 with it; its pictures at 1280 and 390 wide were looked at. Left: the whole checks on both systems (hosted), the tour's coverage.
- 2027-01-02: state set to done from the landing 21fee45 on main. Not tried by hand yet: KNOWN_ISSUES, "Not tried by hand yet". The page's hosted checks on both systems are the landing's own run (bin/land), not re-read here.
