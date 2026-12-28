# Task: Fix it wherever APAD names a problem
Goal: no place in APAD names a problem and leaves the person to describe it to a session: one press solves it or opens a session that knows it.
Owner: main
State: open
Constraints: the button of private notes (notes-fix-button.md, D101) is the pattern, one shared way and no copy per place; a session asks before anything could be lost; where a plain action of APAD solves it, that action and no session; no text tells the user to run a command. Decided: a press lets APAD change the one outdated line in the user's own instructions file: the change is shown first, a copy is kept, Undo is there; nothing else in that file is ever changed.
Done-when:
- each place that names a problem without a button is listed, with what its button does or why it has none
- the buttons are built on one shared way, each with a check that presses it
- a check fails when a text sends the user to a session without a button
- the whole checks on both systems, a review, the pictures looked at

## Log
- 2026-12-27: decided and written.
- 2026-12-27: designed in 12 steps, after the texts of apad-words.md; the instructions file decided (Constraints).
- step 1 built: the lint fails for a text that sends the person to a session, but for the 29 places on the list `SENT` in `tools/text-rules.ts` (26 get a button, 3 stay with their reason); it reads every file of the server now, not nine.
- step 2 built: `server/fixes.ts`, `POST /api/fix`, the shared rules `fixRules`, private notes on it, `tools/fix-test.ts` (phase `fix`). On the way: the first message could pass 4,000 characters although it would fit; mended (`fixNotes`). Seen to fail with each of 13 planted faults. No library or outside API used. Not run: Windows, the browser checks, the whole selftest.
- step 4 built: the kind `apad:git` with one set of facts (`server/gitfacts.ts`) from the check against the server, the rules files and the private copy; `fix` in these three states and in a refused save, undo or update; seven texts only say what is, `SENT` has 22 places left. On the way: a folder of another user was called "settings APAD cannot switch off", as git answers nothing there; it is named now (`ofAnother`). Browser check of the button: owed until its screens are there (`OWED` in `tools/fix-test.ts`). Seen to fail with each of 21 planted faults. Its phases and those of git, backup, rules, work, guardrails, notes and turns are green. Not run: Windows, the browser checks, the whole selftest.
- step 6, the server's half built: the kinds `apad:test`, `apad:history`, `apad:board` with their facts, `fix` in the state of the guardrails, of the private copy and of the Work page's notes, a new event `gate`. The page still uses its old three buttons; the old field `claude` of the copy goes with them. Seen to fail with 8 of 10 planted faults; not singled out: that the list of projects is drawn anew after the self-test (another part sends the same event), and that the copy goes at the turn's end by this and not by its own look. Not run: Windows, the browser checks, the whole selftest.
- step 3 built: `fixPart` in `web/app.js` is the page's one button, the notes use it; "Start again" once the session has stopped; the message of a session that could not be given it, with "Copy" (`say` of the session); `POST /api/notes/fix` and the exception in `POST /api/sessions` are gone, which refuses every `apad:` task; `tools/ui-check-fix.ts`. Seen to fail with each of 14 planted faults. Found: a message of Fix it holds no sign that Windows cannot pass to a script (`sayText`), so today none is left out and that note is a safeguard only. No library or outside API used. Not run: Windows, the whole browser check, the whole selftest.
- steps 3 and 4 and the server half of 6 built and joined; their suites are green on Linux.
- Answer: changed, a real Claude Code solves a project's git problems, a conflict and unsaved changes among them, right after step 5 and before any release (backend).
- Answer: changed, steps 4 and 5 land together (backend).
- Answer: kept as a safeguard, nothing more is built on the message with "Copy" (frontend).
- Answer: changed, the server tells the page whether this Claude Code reports turns, and "Start again" waits for the first one (frontend); with step 7.
- step 7, "Start again": a session's `turns` tells whether its Claude Code reports turns; until its first one the server shows it instead of starting a second. The page has to read it.
- step 7, the server's half built: the kind `apad:two`, one message for all tasks and the list of plans that two devices changed (`changedTwice`); its lines on the Work page and on a task's page carry the kind; a folder that does not lie below the session's is named whole (`stateFolder`), for the kind `apad:board` too. Seen to fail with each of 11 planted faults. Not run: Windows, the browser checks, the whole selftest.
