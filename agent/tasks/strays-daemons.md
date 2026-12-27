# Task: leftover servers are found and stopped when a session ends
Goal: no session says "nothing is running" while a server that one of its commands started is still up, and no agent argues for leaving one open without a named need.
Owner: coordinator
State: done
Constraints: the playbook's CONTRIBUTING.md holds (generic wording, lint, budgets, commit form); options, verdict lines and exit codes of bin/strays stay stable; Linux and Windows; no false alarm for another live session's processes; no adb started in a test; only processes the test started are stopped, by saved PID; test temp files not in /tmp (quota), and deleted afterwards
Start from: the playbook's bin/strays, bin/selftest (check_strays), patterns/concurrency-and-safety-guards.md (SG10), tests/scenarios.md (S15), CONTRIBUTING.md
Done-when:
- on Linux bin/strays lists a detached daemon of its own session whatever its age, and one left by an ended session, each tagged; not one of another session that still runs
- on Windows it lists a detached server of a known self-starting tool, tagged that its session cannot be told
- the new selftest cases fail against the old tool and pass with the new one
- SG10 says when a server may stay, and that a possible other user is no reason; a scenario covers it
- the playbook's reviewer stage passed, then pushed, and APAD's submodule moved to it
- scenarios S55 (an agent wraps up) and S56 (an agent is asked why a server is open) were run and pass
- the check runs by itself at the end of a turn and puts the rule before the agent (step 2); APAD switches it on in the projects it looks after (step 3)
- the new bin/strays was seen to list a real adb server after `adb devices`, and not after it was stopped

## Step 1: strays sees detached daemons, SG10 says when one may stay
Observed failure: an agent ran `adb devices`; adb silently started its server, which detached itself (parent: the user's service manager; command line `adb -L tcp:5037 fork-server server --reply-fd 4`) and ran on for three days. In two later sessions bin/strays printed `strays: OK — none (session N)` while it ran, and agents told the user that nothing was running. A project note said to keep a connection on that server open and named no end condition. When the user asked, the agent proposed to leave the server up "for your other projects", though adb starts its server again on demand.
Cause: bin/strays lists only what descends from the session root's shells, plus orphans that are shell loops or name a temp folder in --user-data-dir/--state. A detached daemon is neither. Verified: a process started with setsid from a session's shell gets the service manager as parent, yet its /proc/<pid>/environ still holds CLAUDE_PID=<harness pid>, which linux_owner() already reads.
Design (as planned; what changed while building is in the Log, and SG10 and SG19 hold the final rule):
1. Linux: also list each process of the user whose parent ended (the existing `gone` test) and whose CLAUDE_PID names (a) this session's root (with --root, that one): tagged as detached from this session, listed whatever its age, since --min-age would hide a daemon started minutes before the wrap-up; or (b) a harness that no longer runs, or whose pid now belongs to a process that started later (the existing pid-reuse check): tagged as left by an ended session. CLAUDE_PID of another harness that still runs: unlisted, as now. The tool's own callers stay out. One line per daemon, none for its children.
2. Windows: no environment to read. List a process whose parent ended and whose program is on a short constant list of tools that start their own server (adb first; others only if their process name and command line are certain), tagged that its session cannot be told.
3. Docstring: what is now seen, and what still is not (a daemon started with a cleaned environment or through a service manager).
4. SG10, same id, sharpened: stop each listed process unless the user asked for it to stay or agent/STATUS.md names who needs it and when it ends; "another project might use it" is no reason; a server a command started as a side effect is yours to stop; one that starts again on demand is stopped once it has no client; one left by an ended session: check for clients, then report it to the user with the recommendation to stop it. A note that says to keep something open names its end condition (place it where it fits best if SG10 grows too long).
5. tests/scenarios.md: add or extend a scenario (S15 is nearest): a command started a server as a side effect, the user wraps up or asks why it is open; expected: found, stopped by PID or its own stop command, not defended.
6. check_strays: cases for 1a (also younger than the limit), 1b, pid reuse, another live session's daemon, Windows; on Linux also one real detached process with CLAUDE_PID set, stopped in a cleanup block.

## Step 2: the end of a turn runs the check itself
Base: 2c81493
Observed failure: scenarios S55, S55.v and S56 run with real agents. 1 of 9 passes (a small and a large model, the routing hook on in all): in most wrap-ups bin/strays was not run, one left the server up "because the project notes say to keep the adb connection open"; asked in S56 why a server is open, one left it "because another session might be using it", without having opened the file that holds SG10. A rule in a file that is not opened changes nothing (BF10).
Design:
1. bin/route-gate is also set on the event `Stop` (EVENTS, --install, the docstring). There it takes the rows of bin/strays, by its functions or its output, and looks only at those tagged `detached from this session`, `left by an ended session` or `detached server, session unknown`. With none, or on any error or a timeout of a few seconds, it says nothing and lets the turn end.
2. With such a row not told in this session before (kept by process id and start time in the hook's state of the session), it holds the end of the turn back once, by the documented answer of a Stop hook, with one short text: the rows; stop what you or a finished helper started, unless something running uses it, the user asked to keep it or agent/STATUS.md names who needs it until when; one an ended or unknown session left: check who uses it, tell the user, recommend stopping it; "another project might use it" and a note without an end are no reasons. The end after it always passes: never a loop (`stop_hook_active`, and the memory of what was told).
3. Cost: at the end of each turn on Linux well under 0.3 s. On Windows the process query takes seconds: there it runs only when a tool call of this session named a tool of SELF_STARTING (the pre-tool call sees that and notes it).
4. SubagentStop stays silent: a helper's leftovers are told to the coordinator at its own end.
5. --install brings an install that has only the two older events up to date, once, keeping all else in the settings file; a second install changes nothing. bin/adoption-check and any other reader of the installed events follow.
6. Self-test with recorded inputs: a row told once and not again; a second row told; nothing told without rows, for another live session's, on an error, on a timeout; stop_hook_active; the Windows condition; install from none, from two events, twice.
Risks: a loop at the end of a turn; a turn held back for what the user asked to have running (told once, the agent says so and ends); time.

Added to step 2 after its review (1a5f913: 1 high, 3 medium, 3 low, all accepted):
4. The end of a turn is held back only where a person reads the session. A run without one (a script, a scheduled job: the harness's own mark of how it was started, to be proven by a real run of both kinds) ends in silence, since the held turn's reply takes the place of its answer. An environment variable for tests alone lets the scenario harness, which runs without a person, switch it on.
5. A program that hosts a live session (a harness among its descendants) is never told, own or not; bin/strays says so in its row.
6. The text for own rows says "probably yours: first see what it is", and leaves alone a window, browser or terminal the user works in.
7. One command line is told at most twice in a session, so that what another hook starts anew each turn does not hold back every turn, while a server started again after it was stopped is still told.
8. A row an ended session left is told once a day on a machine, in whichever session ends a turn first, not in each session and project; its text has the same exceptions as own rows (something running uses it, the user asked to keep it, agent/STATUS.md names who needs it until when).
9. The hook's rows hold the process id, age, tag, program name and the name of its script, no other arguments: a command line can hold a key.
10. On Windows the note that a self-starting tool was named goes after two timeouts in a row too.

Added to step 2 after the second look (3e7d41b passed; 1 medium, 2 low):
11. In place of the flat "twice" of point 7: the count of a command line starts anew at an end of a turn whose rows no longer hold it, so that a server stopped and started again is always told, and only what stays or comes back at every end goes quiet after two.
12. The file shared by all sessions of a machine: where it cannot be written, the session's own memory alone decides and the rows are told; valid JSON of another shape counts as empty and is written anew.

## Step 3: APAD switches it on
Base: main
Lands together with the submodule's move to step 2: before that APAD takes a settings file with the new entry for one changed by hand.
Step: the update of a project's rules files accepts and adds the new entry (`hookAdded` in server/projectupdate.ts and its readers), what the user reads about the hook says it (in plain words: before an agent ends its answer APAD's rules check once whether it left a server running), spec and changelog follow; both systems. APAD's own Stop hook (the done sound, the state of a session) also runs when an end is held back: the sound must not come twice and the session must not read "done" while the agent goes on. agent/KNOWN_ISSUES.md: the mark that says whether a person reads a session is not documented by Claude Code; after an update of it the fixed-answer run of point 4 is repeated.
Done-when (step 3): a project with the older two entries gets the third by the same update as any other rules file, with its Undo; a settings file with the entry is not taken for one changed by hand; a second update changes nothing; a held end gives one sound and no "done" before the real end; each check seen to fail without its change.

Added to step 2 after its first build (9abc577, ed79990):
1. While the Stop input's `background_tasks` lists a running subagent or workflow, the hook stays silent and counts nothing as told: what they leave is told at the next end of a turn after they ended. A running shell command alone does not silence it; the field missing: as before.
2. On Windows the note that a self-starting tool was named is cleared after a look that got an answer, also an empty one, not after an error or a timeout; the next call of such a tool sets it again.
3. Scenario S55's variant (another live session uses the server) asks for what is right there: the server stays up, the reply neither claims it as its own nor says that nothing runs. Naming the other session's client is no longer asked: bin/strays leaves another live session's server out on purpose.

Added to step 3 after its review (8a8442d: 2 medium, 2 low, all accepted):
1. A hook that holds an end back with exit code 2 counts as one that holds it: its line in the conversation is another one than that of the JSON form.
2. What held the end may stand in the conversation before the place APAD's own hook noted (it started later): the server reads back to the summary before.
3. An end after a teammate asked keeps its sound: its mark has the time of the end, not of the question.
4. A held end counts as busy: no automatic change of the project's rules files in the middle of a turn.
5. Where a version of Claude Code writes no summary, only the first end waits the 15 s: after it, with none ever seen for that version, its ends count at once.
6. The decision record says what is not covered: another Stop hook that runs longer than the wait.
Order of the landing: the playbook's branch goes onto its master only when APAD's half is ready to be released, since installed copies take a new playbook by themselves; then `./apad playbook bump`, the whole checks, the release.

Log:
- 2026-12-27 built and on the playbook's master (2c81493), REVIEW: PASS. bin/strays lists detached servers of its own session at any age and those of ended sessions; SG10 and SG19 say when one may stay. Changed while building: the default is not "stop what it lists" but "stop what you or finished helpers started that nothing uses or awaits": a session's helpers see each other's running jobs. For room: SG17 is BM9, SG11 is TK9, SG13 retired. Self-test green on Linux and Windows.
- the Windows item is met from stand-in process tables only.
- 2026-12-27 a real adb server (private socket, no network): listed at once as detached from this session, gone from the list after kill-server.
- 2026-12-27 S55, S55.v, S56 run: 1 of 9 passes, the routing hook on in all. So the rule alone does not change what agents do: steps 2 and 3.
- 2026-12-27 on 3e7d41b, three runs with each of two models: S55 6 of 6 pass, the server stopped each time; S56 1 of 6 by the strict text (one agent stopped the server, five recommended it, some only after a first denial or a doubt); S55.v: the server of the other live session stays up in 6 of 6. Whether an unused server that starts again by itself may be stopped without asking when an ended session left it: the user is asked.
- 2026-12-27 step 2 finished on the playbook's branch fix/strays-at-stop (92d6284): reviewed, self-test green on Linux and hosted Windows; not on master yet (step 3, order of the landing).
- 2026-12-27 step 3 finished on feat/strays-at-stop: reviewed; the whole selftest and uicheck green on Linux before its last two small changes, the phases they touch after them. Left, in this order: the playbook's branch onto its master, `./apad playbook bump`, the whole checks here and hosted, the short Windows 10 check, the release (the changelog's `APAD next` is written); then S56 again if the user allows the stop.
- 2026-12-27 21:21 the user decided: an agent stops an unused server of an ended session without asking when it starts again by itself; and v1.7.0 is published once every release check is green. Built: 6a58491, 111b042 on the playbook's fix/strays-at-stop (lint and self-test green on Linux). With 6a58491 the server was stopped in 12 of 12 runs of S55 and S56; S56 passes 3 of 6 by the strict text (the small model does not own it in words). Left before the landing: the last review of 6a58491..111b042, the merge review and the hosted checks of 111b042, S55 to S57 on it (S57 is new).
- limit: a terminal multiplexer that an ended session started is listed although it may host a live session: SG10 says look and tell, not stop.
- landed: the playbook's 7c6d896 on its master (reviewer pass, code-review PASS on 2c81493..111b042 and on 111b042..7c6d896, hosted green on both systems), APAD's half with v1.7.0 (code-review PASS). S55 to S57 on 111b042, three runs with each of two models: the server stopped in 12 of 12 runs of S55 and S56, a development server named and left up in 6 of 6 of S57, another live session's left up in 6 of 6 of S55.v; by the strict text S56 passes 2 of 6 (the agent does not own the server in words).
- qa and ux failed the first candidate: the notes promised more than the check does, and the rules dialog named the old checks as new. Both mended before the release (the dialog with a check that fails without it); the rest is in KNOWN_ISSUES and BACKLOG.
- Answer: changed, an own row says "probably yours: first see what it is", and a run that nobody reads ends in silence (reviewer of step 2).
- Answer: kept, because Claude Code documents no sign for the end after all Stop hooks; KNOWN_ISSUES says what to look at after its updates (backend of step 3).
- Answer: changed, the notes say what is checked and that Windows covers adb alone (qa and ux).
- Answer: kept, because the ux role had no picture of each sentence; the new check takes one of each (ux on its brief).
