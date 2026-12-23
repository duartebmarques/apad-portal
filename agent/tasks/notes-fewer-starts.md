# Task: private notes start fewer git programs per sync
Goal: a sync round in which nothing changed costs each project as few program starts as possible, and the private notes tests share prepared folders, so that syncing every project by itself stays cheap on a slow Windows computer and the tests take less of the selftest's time.
Owner: backend
State: in progress
User outcome: nothing new on screen; with many projects, the round every few minutes is not felt on a slow computer.
Constraints:
- nothing about what is sent, kept or refused changes: every check of `tools/notes-test.ts` and `tools/notes-portal-test.ts` keeps its meaning; none is removed or weakened to save time.
- measured, not estimated: program starts are counted per round and per project by the product's own code path, before and after.
- no cache that can go stale silently: what is skipped is skipped on evidence read in the same round (a changed file, a changed tip), and a skipped step is named in the design with what proves it safe.
- Windows and Linux alike; tests wait on events, never on time (D128).
Done-when:
- the number of git program starts is stated for a round where nothing changed and for a round where one note changed, per project, before and after, counted by a check that fails when the number rises again
- the private notes tests' share of the Windows selftest time is measured before and after on the hosted Windows jobs
- the whole selftest passes on Linux and on the hosted jobs
Start from: `server/notes.ts` (the engine: `lookAt`, the sync), `server/notes-job.ts` (the worker), `server/notes-portal.ts` (`round`), `tools/notes-test.ts`, `tools/notes-portal-test.ts`, `tools/notes-fixture.ts`; SPEC D101; the earlier cut of git starts in the playbook update code (git log: "fewer git starts", "fewer program starts") for the way starts were counted there.
Design: agent/private/review/notes-fewer-starts-architect.md (the counts, the ten steps with their checks, what is not cut and why).
Base: dcf85d0
Product: APAD is a web portal on the user's own computer that mirrors Claude Code terminal sessions over their projects; started by double-click, never by a command.
Users: people who run Claude Code sessions on several projects and devices and are not expected to use a terminal or to know git.
Subject: the CHANGELOG section of this change, the reasons a project's row gives on the Private notes page when something is left out or held back, and the KNOWN_ISSUES entries marked fixed (public-face).
Journey: a person with private notes on, on two devices: a note written on one device is on the other after a round, without a click; a note deleted on one is gone on the other; a note changed on both is kept as two files; a project where nothing changed stays "synced" round after round; a folder they list in the notes' `.gitignore` is no longer sent and the project goes on syncing; a link among the notes is left out and named.
Launch: a `git worktree` of the commit in a temp folder (never the installed copy); two servers with their own `--config` and `--state` there and the stand-in GitHub, as `tools/notes-fixture.ts` and `tools/ui-check-notes.ts --devices` start them (agent/TOOLS.md; nothing listens on a port of 1024 or above); headless, `APAD_TEST_NO_OPEN=1`.
Probe: rounds where nothing changed (state stays right, nothing is recorded again); a note changed without its size or time changing; changed and changed back; renamed; a folder that becomes a file and the reverse while another note is deleted; a push from the other device in the middle of a round; a stop given during a round and on the other device; turning off during a round; a changed sign-in; a listed folder, a listed file, `sub/*` with an exception, a list inside a folder; a link to a folder, to a file, to nowhere; many projects (14); what the page says in each case and that it is true on the stand-in GitHub.

## Step 1: the engine, first half
Design steps 1 to 4: the check that counts starts with today's numbers as limits; the git-settings guard read once per worker; one worker per round; git's questions asked together. Each lowers the limit of the counting check in its own commit.

## Step 2: the engine, second half
Design steps 5 to 7: `main` with one `add` and no `log` for unmoved branches; GitHub's branches asked once per round; "nothing changed" decided from the notes' contents. SPEC D101 says what "synced" means after it.

## Step 3: the tests
Design steps 8 and 9: a prepared world copied per check; git's own trace in place of the wrapper, the token check still seeing what it must.

Log:
- counted before (Linux): a round with nothing changed starts 65 git programs per project, with one changed note 75, with one received 72, and 19 per round; the design expects 13, 23, about 27 and about 15.
- 2026-12-23 16:08 resume point. Branch `work/notes-fewer-starts` (pull request 59), pushed: the engine's cuts are built, per unchanged project 14 git starts (counted, Linux; limits in the selftest phase `notes-starts`); defects of the released engine fixed there: a deletion not sent when a folder became a file, a listed folder stopping the sync, a link to nowhere deleting notes on GitHub, a name that is not UTF-8 deleting another note, a left-out name that another device changes stopping the whole project (now left out both ways). Reviews of the engine commits passed. In work when this was written: the wording of the page texts, CHANGELOG and KNOWN_ISSUES. Left: two low review findings on a damaged record of passed-by versions; a black-box re-check on two devices; a second look at the texts; the notes phases' time on hosted Windows before and after; rebase on main, whole selftest, uicheck, main. Next command: `git fetch origin && git log --oneline origin/main..origin/work/notes-fewer-starts`.
- The guard against a folder's own programs (`server/gitsafe.ts`) is hardened on branch `work/notes-guard` (its task file there: agent/tasks/git-guard.md), built on this branch: rebase it onto main after this one landed; its third review with real git passed.

