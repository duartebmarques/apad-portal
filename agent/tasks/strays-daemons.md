# Task: a server that detached itself is found at wrap-up, and stopped instead of defended
Goal: no session says "nothing is running" while a server that one of its commands started is still up, and no agent argues for leaving one open without a named need.
Owner: coordinator
State: open
Constraints: the playbook's CONTRIBUTING.md holds (generic wording, lint, budgets, commit form); options, verdict lines and exit codes of bin/strays stay stable; Linux and Windows; no false alarm for another live session's processes; no adb started in a test; only processes the test started are stopped, by saved PID; test temp files not in /tmp (quota), and deleted afterwards
Base: 161b8c1
Start from: the playbook's bin/strays, bin/selftest (check_strays), patterns/concurrency-and-safety-guards.md (SG10), tests/scenarios.md (S15), CONTRIBUTING.md
Done-when:
- on Linux bin/strays lists a detached daemon of its own session whatever its age, and one left by an ended session, each tagged; not one of another session that still runs
- on Windows it lists a detached server of a known self-starting tool, tagged that its session cannot be told
- the new selftest cases fail against the old tool and pass with the new one
- SG10 says when a server may stay, and that a possible other user is no reason; a scenario covers it
- the playbook's reviewer stage passed, then pushed, and APAD's submodule moved to it
- scenarios S55 (an agent wraps up) and S56 (an agent is asked why a server is open) were run and pass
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

Log:
- 2026-12-27 built and on the playbook's master (2c81493), REVIEW: PASS. bin/strays lists detached servers of its own session at any age and those of ended sessions; SG10 and SG19 say when one may stay. Changed while building: the default is not "stop what it lists" but "stop what you or finished helpers started that nothing uses or awaits": a session's helpers see each other's running jobs. For room: SG17 is BM9, SG11 is TK9, SG13 retired. Self-test green on Linux and Windows.
- open: the last two Done-when items; all before them are met, the Windows one from stand-in process tables only.
- limit: a terminal multiplexer that an ended session started is listed although it may host a live session: SG10 says look and tell, not stop.
