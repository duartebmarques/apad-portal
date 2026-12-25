# Task: what Claude learns lies in the private notes, not in a folder on one computer
Goal: a lesson, a preference or a fact that a session learns is there on each of the user's devices, and nothing depends on Claude Code's own memory.
Owner: coordinator
State: open
Done-when:
- with private notes on, a session keeps what it learns in the project's private notes; Claude Code's own memory is off there, helpers too
- what an existing memory folder of a project holds is carried over once, checked for keys and passwords first; the folder is left as it is; the user is told in one line and can undo it
- what is not about one project (how the user likes to work, facts about a device) has a place of its own in the private repository, which every session on every device reads
- with private notes off nothing is switched off: Claude Code's memory stays as the user has it, and the page of private notes says what turning them on would bring
- on Linux and Windows; two devices that learned different things lose neither

Log:
- 2026-12-25 found: Claude Code's memory (a folder for each project in the login folder, on by default) was on although a project's memory is meant to be its own files. The switch works: with `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` the folder is gone from a session's instructions, without it it is there (checked against Claude Code itself).
- 2026-12-25 decided: the private notes are the place. A first build that only switches the memory off, everywhere, is not to be landed as it is: who has no private notes would lose it without a replacement (branch feat/no-claude-memory, D140).
