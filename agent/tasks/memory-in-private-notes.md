# Task: Claude's own memory writes into the private notes
Goal: what a session learns is there on each of the user's devices, by the ability Claude Code already has; no copy of it is made anywhere, nothing has to be triggered.
Owner: coordinator
State: done
Done-when:
- with private notes on, each session APAD starts in a project gets `autoMemoryDirectory` = `<project>/agent/private/memory` with APAD's `--settings`; a worktree gets the folder of its main checkout; the notes' sync carries it as any note, checked for keys and passwords
- what the old folder of a project holds is brought over once (the old one is left as it is), the user is told in one line
- two devices that learned different things lose neither: the index (MEMORY.md) of both is joined line by line, not kept as "MEMORY (from <device>).md", which no session would read
- with private notes off nothing changes; the page of private notes says what turning them on brings
- a lesson about how to work still goes into the playbook or the product: the memory holds what is the user's own
- on Linux and Windows; a Claude Code that does not know the setting works as before

Log:
- 2026-12-25 found: Claude Code's memory (a folder for each project in the login folder, on by default) lies on one computer only. A first build that switches it off was not landed: it gives nothing in its place.
- 2026-12-25 the idea to keep the ability and only lead what it writes into the private notes was the user's. Tried with the real Claude Code: with `--settings {"autoMemoryDirectory": …}` it wrote the note and its index there, a new session knew it at its start, one without the setting did not.

- 2026-12-25 designed with agent/tasks/plan-in-private-notes.md (its step 7). A subagent has a memory only where its profile asks for one, so this reaches sessions.
- 2026-12-26 built on Linux (D101 m): `server/memory.ts`, the setting in `settingsArg`, the line on the start page with OK and Leave it out. The user decided that a yes given before covers it, told once. Only where the notes sync: a project without an online repository keeps its memory at Claude Code.
- 2026-12-26 read in Claude Code's documentation and tried with 2.1.358: both lists are in D101 (m). The index is read after the start hooks end; a general-purpose helper has the index of its session before it.
- 2026-12-26 checks: phases `notes-memory` (new) and `session-start`; each case seen to fail with its change taken out (13 planted faults). Passed: notes-memory, session-start, notes-waits, notes-both, notes-portal, notes-itself, notes-record, rules, leak, release, turns; `tools/ui-check-notes.ts --devices`. `r10` fails on a text of `server/playbook.ts` that was there before.
- 2026-12-26 after a review: passwords in a sentence are looked for at each sync too (`server/memory-secrets.ts`, a list of 151 and 139 lines); 15 minutes to say no; the answer is for one GitHub account; what was learned while it was off comes with the next start; a folder that may be two projects' is not taken, and the page says so. Passed: phases notes-memory, session-start, notes-waits, notes-both, notes-portal, notes-sync, notes-guards, notes-ended, rules, leak, release, r10 and `ui-check-notes --devices`; 18 planted faults, each caught. Not tried: Windows, the real Claude Code with these changes, how it cuts a long folder name (inferred).
- 2026-12-26 after a second review: the notes begin no longer anew for another GitHub account, the yes to it covers Claude's memory and names it; the files to be copied are listed before (See them); two memories begun apart have one index with the lines of both; 227 ways to write a password or PIN found, 7 of 215 harmless lines held back. Each new check was seen to fail without its change.
- 2026-12-26 after a third review: Leave it out also holds what is under `memory/` already, whoever wrote it; two indexes begun apart become one only with exactly the same headings. Each new check was seen to fail without its change; 2,000 pairs of indexes made at random.
- 2026-12-26 after a fourth review: what was recorded in the notes before Leave it out stays in their history and goes where they go, also to another account on its yes; the answer, the question for that account, D101 (m) and D138 say so. Making the last commit anew without `memory/` was tried and went: deleted notes came back and changed ones were there twice. Both cases of the review are checks, seen to fail with it. Passed: phases notes-memory, notes-both, notes-guards, notes-ended, notes-portal, notes-sync, safety, rules, leak, release, r10 and `ui-check-notes --devices`. Not tried: Windows, the real Claude Code with these changes.
- 2026-12-27 done: released with v1.4.0. Not tried: between two real devices, and with the real Claude Code on Windows (agent/STATUS.md, Not verified).
- Answer: changed, only the doubtful lines of the index stay behind at the copy; at a sync the whole index waits.
- Answer: changed, the notes do not begin anew for another account: the question for that account names the memory, and the notes keep one history.
- Answer: kept, because a yes to private notes covers the memory, told once with a way to leave it out (D101 m): the 15 minutes begin when the line has stood on the screen.
- Answer: changed, the card of the one yes names the memory (with the new panel, before a release).

Open:
- Windows: the phases, and one try with the real Claude Code
- the way back after OK or Leave it out: a switch on the page of private notes (the server takes both answers at any time)
- the card of the one yes does not name the memory; the line follows it
- what is not about one project (how the user likes to work, facts about a device): Claude Code keeps a memory for each project only; decided for now: it stays where it is, a task of its own
- the index grows: Claude Code asks for tidying near its limit and warns over it; whether that is enough shows in use
