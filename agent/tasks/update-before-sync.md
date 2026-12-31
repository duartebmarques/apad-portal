# Task: the update of APAD is offered before playbook sync sessions start
Goal: at start APAD first looks for its own update and offers it; only then may it start playbook sync sessions, which otherwise keep the user from restarting APAD for the update.
Owner: coordinator
State: done
Done-when:
- at start no playbook sync session starts before the update check has ended (found, none, failed or offline)
- while an update is offered and not answered, no sync session starts by itself; after "later", or without an update, they start as before
- offline or with a check that hangs, sync still starts (by the end of the check, which has its own limit)
- a test shows each case, and fails without the change; the spec says the order

Design (settled; decision D144):
- Cause: `scanPlaybook` (server/main.ts) opens the sync 0.3 s after the start (`autoDue` → `openSync`); GitHub is asked for a release only when a page asks (`GET /api/update?auto=1`).
- `server/updatefirst.ts`, class `UpdateFirst(opened: () => void)`, no I/O of its own: `waits: "" | "asking" | "offered"`; `start(ask, capMs = 30_000)` = the check at the start, over at its answer, its failure or the cap (an answer after the cap still counts); `heard({state, version})` = any answer of GitHub's, `available` → offered, `error` changes nothing; `later(version)` = put off until the next start (in memory); `isOff(version)`. `opened` is called each time `waits` turns to "".
- server/main.ts: the automatic open needs `!updateFirst.waits`, and `lastAuto` is not written while it waits. `opened` → wait for a scan under way, then `scanPlaybook(false)`. Every `checkKept` of `/api/update` goes through one helper that calls `heard`; a page that opens while the start's check runs shares its promise.
- The start's check runs only with `playbook_sync: auto`, not in safe mode, not in a checkout (`.git`), not without `installed().repo`, and with `APAD_NO_FETCH` only against `APAD_TEST_GITHUB_API`.
- `POST /api/update/later {version}` (400 without one); the answer of `/api/update` carries `release.later: true` for a version put off, and the page then does not offer it in the top note (the Update page still shows it).
- web/app.js: the notes of an offer (available; downloaded and checked; after a download, also a failed one) carry the version (`actionNote.later`); in them *Later* stands in the place of *Hide*, never both: it posts, then the note goes; a failure says why and keeps it. An offer leaves the top only by an answer: *What is new* and *Restart to update* keep the note (a question answered with no leaves the offer there); *Download* replaces it by its own note.
- *Later* reaches every open page: the server broadcasts `{type: "update-later", version}`, a page drops the note of that version.
- What is held is said: while an offer holds a sync that is due by itself (`auto`, lessons to collect), the playbook's state carries that version, and the page Rules says at the lessons that they are collected once the offer of that version is answered. It goes when the wait ends.
- Unchanged: a sync the user starts by hand never waits; `notify` mode; a staged copy from a folder holds nothing.
- Tests: the class in the selftest (each state, the cap, an error, later, a newer version after later); a new part `first` of tools/update-test.ts with an install of its own, registered like `after`: `playbook_sync: auto`, one project with agent/STATUS.md, the stand-in GitHub: (1) a newer release → GitHub asked without a page, no sync session after a finished scan; Later → it opens; (2) nothing newer → it opens; (3) GitHub fails → it opens. Waits by the event, never by time (RU12). Show that (1) fails without the gate.
- Docs: `docs/spec/D144.md` + its line in docs/SPEC.md, D30 and D118 amended; agent/tools/suites.md; CHANGELOG only at the release.

Step: the page: the three points of the Design on web/app.js, *Later* on every page and what is held, with the few server lines they need (server/main.ts, server/updatefirst.ts). Checks in tools/ui-check-update.ts against the stand-in for GitHub: *Later* and no *Hide*; the note stays after *What is new* and after a restart question answered with no; *Later* on one page clears the other and the sync opens; a page opened later offers nothing; the line on the page Rules. docs/spec/D144.md follows. `wip:` commits, pushed at once; no landing, no release, no whole selftest, no further agents.
Base: a86a8b3
Screens: the top note of an update offer (available, downloaded, download failed); the page Rules, the line about lessons to collect.
Sizes: phone (390 wide) and desktop, light and dark; Linux and Windows, Chromium.
Start from: web/app.js (`actionNoteButtons`, `actionTopnote`, `updateCoreGo`, `releaseNote`, `releaseAuto`, `renderPbPage`, the events channel `m.type`); server/main.ts (`updateFirst`, `pbCache`, `/api/update/later`); server/updatefirst.ts; tools/ui-check-update.ts; part `first` of tools/update-test.ts for an install with a due sync; docs/spec/D144.md.

Product: APAD, a web portal that shows Claude Code terminal sessions of a person's projects; it updates itself from GitHub and can open a session by itself that collects the projects' lessons into the shared rules (Playbook sync).
Users: one person who is no developer, on a desktop browser and on a phone.
Journey: a person starts APAD while a newer version is out and lessons wait to be collected. They are told of the version before any Playbook sync session opens; they read what is new, download, are asked to restart, say no, and choose Later; then the sync opens by itself. Another time they update instead. Another time nothing newer is out, or GitHub does not answer: the sync opens without them, at the latest about half a minute after the start.
Launch: the frozen copy and its launcher in the session's scratch folder `qa/` (its README.md); a port and a state folder of its own at each run.
Probe: two pages open at once, one of them a phone; Later on one of them; a page opened after Later; a restart after Later; a failed download, then Try again; `QA_RELEASE` none, silent and error; `QA_SYNC=notify`; a sync started by hand while the offer stands (POST /api/playbook/sync).
Screenshots: agent/private/review/update-before-sync-frontend/ and agent/private/review/update-before-sync-frontend-2/
Compare with: any other note at the top and the page Settings of the APAD menu, in the same pictures where they show.

Answers to what the roles disagreed with:
- Answer: changed, the page Rules says what the lessons wait for (an offer held the sync and nothing said so).
- Answer: changed, *Later* is told to every open page (a second page kept its note).
- Answer: kept, because the note stays at the top until it is answered, and collecting lessons means nothing to most people (the held line stands on the page Rules only).
- Answer: changed, after an update that did not finish the sync waits only until *Later* on that note (it stayed held until the restart).

Log:
- 2026-12-31 begun, nothing built yet. Next: read how server/main.ts starts sync sessions (server/playbook.ts, server/sessions.ts) and when the update check runs; settle the design; then build.
- 2026-12-31 design settled; building goes to the backend agent, then review and landing by bin/land.
- 2026-12-31 server side, tests and docs built (`server/updatefirst.ts`, `askRelease` in server/main.ts, update-test part `first`, D144; D118 moved to a file of its own, its line had passed the limit). Observed on Linux: part `first` 8/8, with the gate taken out 2/8; phases m6, update, update-first, release, rules green. Not run: the whole selftest, Windows. No outside library used. Next: *Later* in web/app.js, then reviewer, QA, landing.
- 2026-12-31 server side built (001192d, e83d84f): part `first` 8/8, 2/8 without the gate. The page showed that a second way to dismiss (*Hide*) would hold the sync without end: the Design names one answer, *Later*. Next: the page (frontend), then landing.
- 2026-12-31 the page built: the offer is a note of its own in web/app.js (`offer`), *Later* on every page (`update-later`), `held` in the playbook's state and the line on the page Rules; `offerPageChecks` in tools/ui-check-update.ts, a part of uicheck. Added to the Design: *Try again* in the note of a failed download, *Check for updates* offers too, a page asks again after a lost connection or a new start of APAD, a finished download sets the offered version on the server. The page has a dark look only, so no light pictures. Observed on Linux: the update part of uicheck 24/24, the jobs part, phases m6, update-first, rules. Not run: the whole selftest, Windows. No outside library used. Next: ux, reviewer, landing.
- 2026-12-31 both parts built; review, QA and the landing on this commit.
- 2026-12-31 code review of a86a8b3..5e56794: REVIEW: FINDINGS 2 (high 0): an offer stayed after GitHub had nothing newer (med), an unfinished update held the sync behind an offer no page showed (low); both mended, each with a check that fails without it.
- 2026-12-31 code review of a86a8b3..812188a: REVIEW: PASS. QA on the frozen 812188a: pass, 0 high, 1 medium (a second open page keeps *Download* after another page downloaded: BACKLOG), 1 low from the launcher's copy, no fault. Not run: a restart into a really different program, Windows, a real phone.
- 2026-12-31 ux: fail with 6 medium, all of them words: the failed download, the failed *Later* and the lessons' line mended (8b3f092, three findings and a fourth on the same line); the version as a code comes from the test's data; "Restart to update" said twice is older: BACKLOG.
- 2026-12-31 the landing's uicheck failed once, elsewhere: the line of the mockups in Penpot kept an answer older than the news that came before it. Mended with the guard its neighbours have (`penNews`); the check forces that order and fails without it. Code review of a86a8b3..72e2540: REVIEW: PASS.
