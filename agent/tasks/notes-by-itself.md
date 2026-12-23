# Task: private notes work by themselves (D101, amended)
Goal: once private notes are on, every project's notes sync without a question; the page shows a state, not a list of things to answer.
Owner: coordinator
State: in progress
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
