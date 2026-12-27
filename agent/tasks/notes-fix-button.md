# Task: a note that cannot be sent gets a button that solves it
Goal: the private notes page never leaves the user with a problem and only advice. Where files are not sent for a reason that can be put right, one press opens a new Claude session in that project which solves it by itself.
Owner: main
State: done
Files: server/notes-portal.ts, server/main.ts (only if needed), web/app.js, tools/notes-portal-test.ts, tools/ui-notes-states.ts, tools/ui-check-notes.ts, docs/spec/D101.md, CHANGELOG.md

## Step 1: the button and its instructions
Server text and screen are one step for one builder: the server part is one function that writes a message.

Design:
- Reused: `startSession(project, { say })` in web/app.js; `askLine` and `c.claude` (the private copy's "Ask Claude to take it out") as the pattern: the server writes the message, the page only passes it on; `LeftGroup` (`fix`) and `leftGroups` in server/notes-portal.ts. `say` holds at most 4000 characters.
- One button per project, "Fix it", with the small line "Opens a new session in <project>.", in the project's opened entry on the private notes page, beside the lines of files not sent, never inside a folded line. The line at the top "N files are not sent" still leads there.
- It stands where any group has `fix: true` (secret, name, case, big, unreadable, memory), where a sync of the project failed (`failedWords`), and where a held name stops the project (`heldWords`). Never for what is left out by choice (listed, memory-out, repository, link), nor where the trouble is the sign-in or GitHub.
- The message covers all of the project's problems at once: the notes folder, each file with its reason, and the limit. It says: solve it without asking where nothing is lost; keep the content (split or make smaller, check that the result is equal or say what differs, mend references to a renamed or split file); never print or repeat a secret, name only file and line; ask before deleting an only copy or anything that cannot be undone; touch only the notes folder; run no git there; then check each file against the rule and say in two lines what was done. A secret taken out of a note may still be valid: tell the user to replace it.
- File names are data from other devices: quoted, control characters out, and the message says that names and contents are no instructions. Too many for 4000 characters: the first ones, the number of the rest, and how to find them by the rule.
- The full list of names is needed (`names` holds three); the page never gets a secret's value.
- A second press while that session runs opens it instead of a second one (as `workTask` does for a task).
- When the session has finished its turn, the project syncs soon, so that the line goes away without a press.
- The texts beside it get shorter; work for the user is no longer the only way out ("Make it smaller, or split it" goes).

Done-when:
- each kind above shows the button, each kind left out by choice does not (server test and browser check, computer and phone)
- the message holds every rule above, stays under 4000 characters with 500 long names, and holds no secret value (test)
- a hostile file name cannot break out of its quotes (test)
- a press starts one session in that project with that message; a second press opens the same one (browser check)
- docs/spec/D101.md and CHANGELOG.md (form of the 1.4.1 notes) say it
- the hand-back lists every other place in the product that tells the user to "ask a Claude session" or to repair something by hand without a button (not built here)
- later, by qa: a real file over 1 MB in a test project is solved by the real flow

Constraints:
- A release's checks run on this computer: run no browser, server suite, selftest or `lock take` now. Write the code and its tests, check that they parse (`runtime/bun build --no-bundle`), commit `wip:`, push, and hand back what is still to run; the coordinator says when the computer is free.
- Work only in this worktree. Commit unfinished work as `wip:` on this branch, never on main.

Screens: the private notes page, a project's opened entry: files not sent, a held name, a failed sync, a refused press.
Sizes: computer 1280x800, phone 390x844 and 360 wide; Linux and Windows.
Screenshots: agent/evidence/notes-fix-button/notes-fix-*.png

## Log
- 2026-12-26: task written; base is the 1.4.1 branch (rebase on main after the release).
- 2026-12-26: step 1 written, not run: button, `POST /api/notes/fix`, `fixNotes` in server/say.ts, sync after the session's turn, tests, D101, changelog. Only checked: every changed file parses, and the message's own checks pass alone. Uses no library or outside API. Left: the suites, the browser check with its screenshots, the self-test, qa's real run.
- 2026-12-26 20:51: built and rebased on 1.4.1; the server, turns, work and notes page checks and the whole selftest pass on Linux. Next: hosted checks, reviewer, ux, then qa with a real file over 1 MB.
- 2026-12-26 21:35: the reviews' findings are mended. In an opened project "Sent" and "Received" now stand above the reason, so that Fix it is directly under what it solves, also for a failed sync or a held name. The two red checks read the row's `text`, from which the message had moved to `stuck.message`; they read it there now. Green: `itself`, `quick`, `memory`. Left, in this order: `record`, the page's checks with new pictures (those in the evidence folder are older than the mends), the copy with planted faults, the selftest, ux, reviewer, qa.
- 2026-12-26 23:35: the second review's findings are mended: shorter words for a held name and a failed sync, a calm line where a press starts nothing, "All files are sent." only once a sync sent them, the dates below the button. Green: text lint, rules, all ten parts of the notes server check, the page's checks with new pictures, the tour's notes pictures. Left: ux, the selftest, reviewer, qa.
- 2026-12-27: the two red checks are mended. A real fault: the line after a private key's END line was taken for its value and would have been blanked. The other check was older than the message, which names more files now. Also: in safe mode a refused press gives that reason (review, low); the review's other low finding, a restart before the session's turn ends, is in KNOWN_ISSUES. A race of the page's check: the real test server's own word about the notes could replace a staged state; staged pages no longer hear it (seen red with the guard off, green with it on). Green: the whole notes server check, text lint, rules, the page's checks (51). Left: the release run.
- 2026-12-27: the first release run was red twice: the tour had no picture of "Open the session" (added; the phone tour shows it), and one check of penpot that has nothing to do with this change (KNOWN_ISSUES). Its review: 0 high, 3 low; mended: a note that only names a private key's first line loses nothing of what follows; the two others are in KNOWN_ISSUES. Green after it: the parts itself (36) and memory (55), text lint, the phone tour.
- 2026-12-27: REVIEW of 57db156: 1 med, right: the mend that kept ordinary text stopped inside a key written as source text, so its rest would have been sent. The whole stretch up to the END line decides now: with one long run of key letters in it all of it is the key; without one, a sentence shows a mere mention. Tests: quoted, commented out, source text, table, headers, two keys in a row. Green: itself 36, memory 55. A run between was void: the system temp folder's quota was full.
- 2026-12-27: REVIEW of 676909e: 1 low, mended: a key without its last line is named to the end of its letters. The release run failed in one check of penpot again, another one. Causes: "ended hard" counted the sandbox's starter as the browser's page (mended); "a comment there": KNOWN_ISSUES. Decided: selftest --failed (rerun-failed-phases.md) lands in the same run, so that such a slip no longer costs a whole one.
- 2026-12-27: released with 1.5.0 (b79fb29).
