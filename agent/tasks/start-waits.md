# Task: starting and restarting wait for a slow start, and a failed start says why
Goal: on a slow computer (a slow drive, a busy Windows machine: loads of 30–45 s are on record in D83) a double-click start and a Restart end with APAD open, and never with a false error; when a start really fails, the user reads the server's own reason.
Owner: backend
State: in progress
User outcome: double-click on a slow computer → after a few seconds a short notice that APAD is starting → the portal opens. Today: nothing for 8 s, then "APAD could not start … stopped right after starting without saying why … copy the APAD folder to another place", while the server is still coming up.
Constraints:
- a wait ends on its event: the server answers, or its process ended; a time limit is only the guard against a real hang (RU12, D128), the same 120 s the update's swap uses, and what the user reads at that guard is true (the server is still starting, not "stopped").
- a slow start is never blamed on a new Bun runtime (D79): the previous runtime comes back only when the process ended or the guard ran out.
- no new setting, no new question to the user; the notice needs no click.
- Windows and Linux alike; no console window on Windows; the "already starting" answer to a second double-click stays.
- every user text: plain words, no command, no file path the user must open by hand; secrets and login links stay masked in anything shown from the log.
Done-when:
- double-click start (`server/cli.ts`, the three `waitUrl(p, 8000)` and the two `waitUrl(p, 5000)` of `start -d`): waits while the server's process lives, up to the guard; a check holds a stand-in start back by an event, sees the notice, lets it go, and sees the browser opened and exit 0; the check fails on the code before the change
- Restart (`server/main.ts`, the fixed 10 s before "The restart failed"): the same rule, with its check
- an update whose new version does not start (`tools/swap.ts`, "The new version did not start. Restart the computer, then choose Retry"): the text carries the server's last log line, masked, when there is one, with its check
- a server that dies at once still gives its reason within a second or two (no wait for the guard), with its check
- SPEC (D83 or a new decision), CHANGELOG and KNOWN_ISSUES agree with the change; `./apad selftest`, `./apad launchtest` and `./apad uicheck` pass on Linux; the hosted Windows jobs pass
Start from: `server/cli.ts` (`waitUrl`, `failReason`, the start paths at the three waits, `notify`, `gui`); `server/main.ts` `shutdown()` (the restart wait, `APAD_RESTART_WAIT_MS`, `limit`); `tools/swap.ts` (the 120 s guard and the "did not start" text); `tools/wait.ts` (`until`); the launch tests (`./apad launchtest`, `tools/launch-test.ts` or what `agent/TOOLS.md` names); the Windows starter script that answers "already starting".
Base: 9ee719e
Product: APAD is a web portal on the user's own computer that mirrors Claude Code terminal sessions over their projects; started by double-click, never by a command.
Users: people who run Claude Code sessions on several projects and devices, on Windows and Linux computers of any speed, and are not expected to use a terminal.
Subject: the CHANGELOG section of this change and the texts a user reads while APAD starts slowly or does not start (public-face).
Journey: a person on a slow computer double-clicks APAD; for some seconds nothing shows, then a notice says APAD is starting, then the browser opens, signed in. They double-click once more while waiting: no second APAD starts. Later they choose Restart in the APAD menu: the page waits and comes back by itself. A start, a restart or an update that really fails tells them the reason and what to do next.
Launch: a `git worktree` of the commit in a temp folder (never the installed copy), started the way `tools/launch-test.ts` starts its copies: its own config and state folder, the stand-in browser opener and notifier, the test switch that holds a start back by an event (agent/TOOLS.md; nothing listens on a port of 1024 or above); headless, `APAD_TEST_NO_OPEN=1`.
Probe: a start held back past the notice and then let go; a second double-click during the wait; a server that ends at once (its reason within a second or two, secrets and login links masked: plant one in the last log line); the guard reached while the process lives; a slow start right after a switch to a new Bun runtime (the runtime is not put back); Restart with a slow new server, with one that ends, and at the guard; an update whose new version does not start; what stays behind after each (processes, lock files, folders).

## Step 1: the waits
Double-click start, `start -d` and Restart wait for the server's answer while its process lives, up to the guard; a notice after a few seconds of waiting says that APAD is starting; at the guard the text is true. With the checks of the first, second and fourth Done-when items.

## Step 2: the reason
A new version that does not start says the server's last log line; the other texts of a failed start are read once more for truth (what they claim, what they advise). With its check, and the documents of the last Done-when item.

Report: agent/private/review/start-waits-backend.md
Log:
