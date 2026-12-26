# Task: backlog, plan, tasks and their record lie in the private notes, one state for all devices
Goal: a person opens a session on any of their devices, says "resume", and it goes on where the last one stopped, on whichever device that was, with nothing to fetch, copy or explain.
Owner: coordinator
State: open
Done-when:
- with private notes on, a project's backlog, plan, tasks, state, hand-over and the record of stages (today in the git folder of one computer) have one place, in its private notes; a device in use has them within a minute of a change, and a session APAD starts has them before its first prompt goes out (waiting at most 5 s, then it is told how old they are)
- the Work page shows the same on each device: the board, and each task's path with the steps that ran on the others
- there is one hand-over for the project, not one for each device
- two devices that write at the same time lose nothing: lines of a record and of a log are joined; a task changed on both is shown, never overwritten in silence
- one state whatever branch or worktree a session works in; a change of state starts no hosted check and cancels none
- what is there today is moved once, by APAD itself, with a way back; the project's own files keep one line that says where it went
- without private notes all stays in the project as today; the playbook's rules and tools find either place by one look-up
- on Linux and Windows; a device without a connection works on and catches up

Step: 1 of 9, the record of stages travels: APAD copies each device's record into the project's private notes, one writer for each file, and the Work page reads all of them as one
Base: main
Constraints: Linux and Windows alike; no npm packages; no terminal step for the user; nothing leaves the computer without the yes already given for private notes (D101, D138); secrets never reach the notes; a project without private notes stays as today; the playbook's tools must work outside APAD too; one design with agent/tasks/memory-in-private-notes.md, delivered in steps that each stand alone, the record first
Start from: docs/spec/D101.md, D138.md, D139.md; server/notes.ts, notes-job.ts, notes-both.ts, workrecord.ts, work.ts, tasks.ts, sessions.ts; the playbook's bin/record, bin/brief, bin/stages, patterns/state-files.md

Log:
- 2026-12-25 the user's decision: backlog, plan and tasks are centralized online in the private notes repository, for a switch between devices without friction. Seen the same day: several copies of one task file in worktrees; pushes of state files that cancelled hosted runs; a record that only one computer has.
- 2026-12-25 the user's decision: all of it becomes private, no public list stays. What was public until then stays in the project's history; that is not rewritten.

- 2026-12-25 designed: the state lies in one folder of the private notes with the names of agent/, a marker decides the one look-up, joining goes by kind of file. Steps: 1 the record travels; 2 a quick sync while a device is in use; 3 a session's start waits for its state; 4 lists and added lines are joined; 5 the look-up; 6 one hand-over; 7 the memory; 8 the move and its way back; 9 this project. The record is still written where it is and copied, never kept only in the notes.
- 2026-12-25 step 1: the product stage's high and medium findings are worded in (start line, cards, Private notes page, unknown ending, CHANGELOG, D101, D138, D139); no change of behaviour. Passed: the notes and work parts of uicheck, work-test.
- 2026-12-25 step 1 built on `feat/record-travels` (D139 g): `server/place.ts` lays each device's record into the notes at a sync, `joinRecords` reads all as one, the Work page says "on <device>". Tests: phases `work` and `notes-record`, `tools/ui-check-work.ts`; not run on Windows yet.
- 2026-12-25 `tools/two-devices.ts`: a stage of two APADs for trying step 1 by hand. Run by hand on Linux: sign-in, step, offline on and off, files, end with SIGINT and SIGTERM; not run on Windows. No test switch moves the 15-minute wait.
- 2026-12-26 step 1, after the trial: a copy ends with the task's title as its device shows it (D139 g), so the other device has the name without the file; a finished step names the other device it ran on (`visits[].on`). When a running step began was there already (`visits[].at`, `now.since`). The stage's `--step … pass|fail` ends that role's open step. Tried on the stage of two devices: both show the same title, also after it changed.
- 2026-12-26 step 2, the quick sync (D101 j), on `feat/quick-sync`: server and tests. The state names `asOf`, `news`, `stoppedOn` (a project of `/api/notes`) and `from` (`/api/work`); no page draws them yet. Passed on Linux: the phases of the notes, `work`, `safety`, `git-nested`, `git-settings`; not run on Windows.
- 2026-12-26 step 2, after its review: failures back off (D101 j), one project's failure stays its own, `off` holds only stops and starts new in this APAD folder and only of projects on `main`, the clean-up has its own limit and notes a failed try. An hour of one project's failing push, observed with a given clock on Linux: 120 failed pushes, 242 workers, 9,215 git programs and 608 API requests before; 8, 129, 744 and 172 after. Passed on Linux: the phases of the notes, `work`, `safety`, `git-nested`, `artifacts`, `rules`, `leak`; each new check fails on the code before. Not run: Windows, a real GitHub, the whole selftest.
- 2026-12-26 step 2, the quick sync, built (D101 j) and reviewed. Pressing OK on a line of private notes no longer lets it come back for a moment: the page holds it back until the server has the answer. On Windows the check of a held file tells its holder to let go instead of guessing when it does.
- Answer: changed, the line that came back is a race that main had too; the repair in the page mends it there.
- Answer: changed, the size loop of the two-device check waits for the panel now; it waited for a text that never came.
- 2026-12-26 step 2, the pages' words: Private notes says how many projects wait to be sent and since when, and one newest time; the Work page has one line when steps of other devices may be missing; times on an open task's page move on with the page's 30 s timer. For it the server also gives `trouble` offline after two questions without an answer, and `from.stopped`. Passed: the notes and work parts of uicheck; tried on the stage of two devices.
- 2026-12-26 step 2, after the tester: a device in use that had no answer from GitHub asks again at most 60 s later; a session that was ended says "Stopped" on the other devices too, within one sync; the notes page says what waits to be sent, and the Work page when steps of others may be missing. Reviewed again: two narrow words left (KNOWN_ISSUES). Hosted checks green on both systems. Left for later: the device's name in the headline of a task that stopped elsewhere.
- 2026-12-26 step 3, a session waits for its state (D101 k), on `feat/session-waits`: `server/notes-start.ts`, the hook `server/notesstarthook.ts`, `NotesPortal.starts`; test phase `notes-waits`. Read: code.claude.com/docs/en/hooks, /permissions, /settings-reference and Claude Code's changelog, for 2.1.358. Tried once with the real Claude Code on Linux (without a terminal, `-p`): it waited for the hook, named folder and time, and read a note of the main checkout from a worktree without a refusal. Open: the same in a terminal, where the prompt is held, on Linux and Windows; the phases on Windows.

Open, for the design:
- decisions (docs/spec) and rules (agent/RULES.md) belong to the code and stay in the project
- it is one design with agent/tasks/memory-in-private-notes.md: the same place, the same joining of two devices
- order: the record first (nothing has to move, the Work page gains at once), then the hand-over, then backlog, plan and tasks
