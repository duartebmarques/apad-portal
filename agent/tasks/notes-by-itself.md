# Task: private notes work by themselves (D101, amended)
Goal: once private notes are on, every project's notes sync without a question; the page shows a state, not a list of things to answer.
Owner: coordinator
State: done
User outcome: someone who turned private notes on never has to answer anything per project. The Private notes page says in one line that the notes are safe, and offers only: sync now, stop one project, turn off.
Constraints:
- One yes, when turning on: its text names the account and the repository and says that it covers every project on this machine, now and later.
- A project with notes and an address syncs by itself: no "waiting for your answer".
- A project whose address changed keeps its notes by itself: no "are these still the same notes?".
- The same note changed on two devices: both versions are kept by itself (the other one beside it, named by its device), nothing is lost, the sync goes on; sessions are told to join such a pair.
- The only choice left per project is to stop its sync (and to start it again); an earlier "no" stays a no.
- An install that already has private notes on needs no further answer after the update: its yes covers every project from then on (the release notes say so). No one-time question, no marker for it.
- Another GitHub account than the one private notes were turned on for: nothing is sent to its repository until private notes are turned on for it.
- Notes that are not sent are shown as one line per reason with a count, never one line per note (a project can have hundreds).
- The repository is private, always; secrets are left out; troubles (offline, public, gone, right, sign-in) stay as they are.
- The menu's line for private notes never counts projects that need the user.
- Windows and Linux; no command in any text; phone and desktop; no test depends on time or load (D128).
Done-when:
- with private notes on, a new project's first note reaches the second device without any click (two devices, stand-in GitHub)
- a note changed on both devices ends as two files on both devices, no state "choose" left, the sync goes on
- a changed address syncs on without a question
- the page with 14 projects shows no "Needs you" group; the list of projects is folded
- an install with the earlier answers: after the update every project with notes syncs without a click, except those with an earlier no
- whole selftest, uicheck and tour pass on both systems
Start from: server/notes-portal.ts (judge, state, answer, round), server/notes-choose.ts, server/notes.ts, server/notes-job.ts, server/sessions.ts (what a session is told), web/app.js (the Private notes page, from "---- Private notes (D101)"), tools/notes-portal-test.ts, tools/ui-notes-states.ts, tools/ui-check-notes.ts, tools/ui-tour.ts, docs/SPEC.md D101 (g) to (i)
Design: the design note `review/notes-by-itself-architect.md` in the private notes; its sections "Decisions", "The page, word for word" and "Steps" are binding for each step below.

Product: APAD is a web portal on the user's own computer that mirrors Claude Code terminal sessions over their projects; started by double-click, never by a command.
Users: people who run Claude Code sessions on several projects and devices and are not expected to use a terminal or to know git.
Subject: "The private notes are not user friendly: a huge list waits for a confirmation. The feature should work by itself, as a core autonomous function, simple, without user actions."
Change: private notes need one yes (turning on) and no other answer: every project with notes syncs by itself, a changed address keeps its notes, a note changed on two devices is kept as two files, files not sent are shown by reason with a count; the questions per project and the compare-and-choose view are removed.
Spec: docs/SPEC.md D101 (c), (e), (g), (h), (i); also README.md (the Private notes line) and CHANGELOG.md (a new section; the released one stays).
Journey: turn private notes on on device A (one yes); write a first note in a new project: it is on device B without a click; change the same note on both: two files on both, the sync goes on; change the project's address: it syncs on; stop one project: nothing more is sent from it, also after off and on; a project with hundreds of nested repositories in its notes: one line per reason; sign in as another GitHub account: nothing is sent until turned on for it.
Launch: a `git worktree` of the commit in a temp folder (never the installed copy); two servers with their own `--config` and `--state` there and the stand-in GitHub, as `tools/notes-fixture.ts` and `tools/ui-check-notes.ts --devices` start them (agent/TOOLS.md; nothing listens on a port of 1024 or above); headless, `APAD_TEST_NO_OPEN=1`.
Probe: a stop that something undoes; anything sent to another repository than the one turned on for; a version of a note lost or written over; an install with the released version's kept answers (one yes, one no, one unanswered) after the update; a device on the released version beside a new one; the page with 14 projects and with 544 files not sent, at phone size; texts that name a command or ask a question per project.
Screens: APAD menu → Private notes in each state (off, turning on, on, empty, waiting, each trouble, files not sent, 14 projects, a pair of two versions) and the menu's Private notes line.
Screenshots: agent/evidence/notes-by-itself/ (the tour; this change's screens are `menu-notes-*` and `confirm-notes-*`, each at desktop and phone size).
Compare with: `menu-artifacts-*` and `menu-secrets-*` in the same folder (pages of the same menu that did not change).

## Step 1: the engine keeps both versions; the choosing is removed
Role: backend. Design note: decisions 5, 6 and 8, and "Step 1" (files, what is added and removed, the cases of the check).
Done-when: a note changed on both devices is two files on both after one sync each, and the project is `synced`; the whole selftest passes.

## Step 2: one yes covers every project; files not sent are grouped
Role: backend, two commits. Design note: decisions 2 to 4, then 7, and "Step 2", without the marker `all`, the route `all`, the state `later` and the staged state `earlier`: private notes being on is the yes for every project (the Constraints above overrule the design note here).
Done-when: with private notes on, the first note of a new project is on the second device without a call to `project`; no state holds more than seven `left` entries per project; the whole selftest passes.

## Step 3: the page shows a state
Role: frontend. Design note: "The page, word for word" and "Step 3", without the one-time yes and the menu's "one question"; the state's shape: the step 2 report in the private notes.
Screens: APAD menu → Private notes (off, turning on, on, empty, waiting, each trouble with the new kind `account`, files not sent, 14 projects, a pair of two versions) and the menu's Private notes line.
Sizes: desktop and phone, as the tour takes them.
Done-when: with 14 projects the page shows no question and no project name until the list is opened; a project with 544 files not sent shows one line per reason; selftest, uicheck and the tour pass.

## Step 4: proof on both systems
Role: qa. Design note: "Step 4".

Log:
- design settled: one yes for the install kept as `all` in `portal.json`; a note changed on two devices is kept as two files, GitHub's under its name; the question flows are removed. Branch work/notes-by-itself.
- step 1 built (53fb6d6): the engine keeps both versions; the choosing, its routes and its test phase are gone. Selftest 1249/1249 on Linux.
- step 2 built (f070fe8, c61d45d): on covers every project; files not sent come grouped by reason. Another GitHub account is a trouble of its own (`account`): nothing is written to its repository. Selftest 1261/1261 on Linux. Open: Windows, uicheck and the tour (step 3).
- step 3 built (703aa52): the page shows a state; `POST on` checks the account the page showed. Linux: selftest 1262/1262, uicheck 183/183, the tour's 575 pictures. Open: Windows, the stages.
- the playbook is at 492f804 (backlog lines carry `[asked]` or `[idea]`); the backlog here is marked that way (89a1a9f, 7a55eb4).
- hardened: the ignore line is written once; joined ignore lists keep an allow-list working; the stored repository stands; a repository APAD did not make is never taken over (`apad.notes-made`); second files are written first; `cannot` says why in plain words, a linked notes folder included. New checks in `tools/notes-test.ts` and `tools/notes-portal-test.ts`. Open: Windows, uicheck and the tour with the new texts, the page's status line.
- the page: the status line counts every project; a page that did not load shows the error only; a shorter turn-on text; a free name proposed after a clash (`suggest`); a project whose own rules would take the notes in is `cannot`. Pictures: `agent/evidence/notes-by-itself/`. Open: Windows, the stages.
- settled: kept yeses that all name another repository than the stored one load private notes as off; no session is told to keep notes where the project's own rules would take them in; the page's texts (counts once, the other account, name clash, reasons, turning on); the changelog says first what an install that already had them on sends. Open: Windows, the stages.
- stages passed: reviewer (three looks), qa (two devices with the stand-in GitHub: the journey and every probe), ux (two looks), product, docs. Fixed on the way: a user's own repository in the notes folder is left alone; an allow-list ignore file survives a join; the two files of a clash are written so that an interrupted round completes them; kept answers that name another repository load private notes as off; the page's line counts every project. Left as a known issue: an update from v2026.12.23 with no kept yes and a moved repository.
- proof: Linux selftest 1272/1272, uicheck 189/189, the tour; hosted checks green on both systems; the short Windows 10 check passed. Not run: the real GitHub, two physical computers.
