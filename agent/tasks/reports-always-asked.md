# Task: no problem report is posted without the user's press
Goal: the choice "Send automatically" is gone from Problem reports: the modes are off and "ask", and nothing is posted unless the user pressed the button for exactly that text.
Owner: coordinator
State: done
Files: server/report-rules.ts, server/reports.ts, server/reports-api.ts, server/main.ts, web/index.html, web/app.js, web/app.css, tools/report*-test.ts, tools/ui-check-reports.ts, tools/ui-tour.ts, docs/spec/D123.md, docs/SPEC.md, CHANGELOG.md
Design:
- No mode "auto", no asker "auto" or "outbox-auto", no `autoYes` or `autoEnded`, no round that sends by itself; what is dead by it goes. What the periodic round does besides sending stays, and so does the user's own queued send, held in memory.
- A state file that says "auto" reads as "ask", without an error. Outbox files that the automatic mode wrote are dropped, never sent. A request for the mode "auto" is refused like any unknown one.
- `GET /api/reports` keeps what a page of an older version needs.
- The button `rep-auto` and the radio `rep-mode-auto` go with their texts; no radio group with a single choice stays. The consent text says that the user sees each report before it is posted and presses the button. It only narrows what was agreed to: its number does not go up, nobody is asked again.
- A test that proved a limit of the automatic mode proves instead that the mode cannot come back: a state file with "auto", a planted outbox entry, a request for it. No other check gets weaker.
- D123 states the rule and its reason. The changelog gets a section headed exactly `## APAD next`: one sentence, `### Changed`, `### After updating`; who had chosen it is now asked before each report.
Constraints: Linux and Windows; no real post to GitHub; nothing opens on the screen (`APAD_TEST_NO_OPEN=1`).
Done-when:
- no way leads to a post without a ticket the user pressed: shown by the tests above, on both systems
- the page offers no automatic choice, on a desktop and at 390 and 360 px
- an install that had it goes on without an error and asks before each report
- the whole selftest, code-review, the hosted checks and the short Windows 10 check pass

## Log
- released in v1.8.1 (a10a898): the selftest, code-review (PASS), the hosted checks on the branch and on main, the short Windows 10 check, the download against its checksums. The button that turns reports on is called *Turn on problem reports*, as there is no other way to choose from.
