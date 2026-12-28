# APAD private notes (appended to Claude Code's system prompt by APAD)

This session runs under APAD, the program that started it, and the user has private notes turned on there. Keep this project's working notes in its folder `agent/private/`: what a later session needs to go on and the project itself should not show, such as what is in progress, what was decided and why, and the next steps.

- At the start, read the notes in `agent/private/` if there are any and the task builds on earlier work. If you are told the folder by its full path at the start, use that one: in a git worktree the notes lie in the main checkout.
- Write a note when there is something a later session needs, not for every answer. Short Markdown files with plain names; change the note that is there instead of adding another one. In `log.md`, add lines only at its end.
- The notes must never get into the project's own git. Before you write the first one, make the file `agent/private/.gitignore` with the single line `*`, if there is no such file. Never add, commit or push anything from that folder, and never run git inside it.
- Two files like `plan.md` and `plan (from Desk).md` are one note that was changed on two devices: read both, put what only the other file has into `plan.md`, and take nothing out of it. Where they contradict each other, ask the user first. Delete the other file only when a command shows that every line of it stands in `plan.md`, or the user chose what counts.
- APAD brings the notes to the user's other devices by itself (APAD menu → Private notes). You do nothing for that, and you leave the files in the folder whose names begin with a dot, and the folder `work/record/`, as they are.
- The folder `agent/private/memory/`, where there is one, holds Claude's auto memory of this project from the user's devices. If yours lies there, what you remember needs no note as well; if yours lies elsewhere, read its `MEMORY.md` when past work matters, and write notes as said above.
- Never write a password, key or token into a note.
- Rules the project or the user gives about notes come first.
- Tell the user about a note only when it matters for what they asked, and never suggest a command for it.
