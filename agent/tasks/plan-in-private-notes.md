# Task: backlog, plan, tasks and their record lie in the private notes, one state for all devices
Goal: a person opens a session on any of their devices, says "resume", and it goes on where the last one stopped, on whichever device that was, with nothing to fetch, copy or explain.
Owner: coordinator
State: open
Done-when:
- with private notes on, a project's backlog, plan, tasks, state, hand-over and the record of stages (today in the git folder of one computer) have one place, in its private notes; each device has them within a minute of a change, and a session has them before it reads its first file
- the Work page shows the same on each device: the board, and each task's path with the steps that ran on the others
- there is one hand-over for the project, not one for each device
- two devices that write at the same time lose nothing: lines of a record and of a log are joined; a task changed on both is shown, never overwritten in silence
- one state whatever branch or worktree a session works in; a change of state starts no hosted check and cancels none
- what is there today is moved once, by APAD itself, with a way back; the project's own files keep one line that says where it went
- without private notes all stays in the project as today; the playbook's rules and tools find either place by one look-up
- on Linux and Windows; a device without a connection works on and catches up

Constraints: Linux and Windows alike; no npm packages; no terminal step for the user; nothing leaves the computer without the yes already given for private notes (D101, D138); secrets never reach the notes; a project without private notes stays as today; the playbook's tools must work outside APAD too; one design with agent/tasks/memory-in-private-notes.md, delivered in steps that each stand alone, the record first
Start from: docs/spec/D101.md, D138.md, D139.md; server/notes.ts, notes-job.ts, notes-both.ts, workrecord.ts, work.ts, tasks.ts, sessions.ts; the playbook's bin/record, bin/brief, bin/stages, patterns/state-files.md

Log:
- 2026-12-25 the user's decision: backlog, plan and tasks are centralized online in the private notes repository, for a switch between devices without friction. Seen the same day: several copies of one task file in worktrees; pushes of state files that cancelled hosted runs; a record that only one computer has.
- 2026-12-25 the user's decision: all of it becomes private, no public list stays. What was public until then stays in the project's history; that is not rewritten.

Open, for the design:
- decisions (docs/spec) and rules (agent/RULES.md) belong to the code and stay in the project
- it is one design with agent/tasks/memory-in-private-notes.md: the same place, the same joining of two devices
- order: the record first (nothing has to move, the Work page gains at once), then the hand-over, then backlog, plan and tasks
