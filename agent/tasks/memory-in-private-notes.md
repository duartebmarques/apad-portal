# Task: Claude's own memory writes into the private notes
Goal: what a session learns is there on each of the user's devices, by the ability Claude Code already has; no copy of it is made anywhere, nothing has to be triggered.
Owner: coordinator
State: open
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

Open:
- what is not about one project (how the user likes to work, facts about a device): Claude Code keeps a memory for each project only
- do helpers use the folder too? the documentation does not say; the first 200 lines or 25 KB of the index load at a session's start
- the index grows: who tidies it, and when
