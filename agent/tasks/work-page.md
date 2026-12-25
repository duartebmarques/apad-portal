# Task: a work page: backlog, board, and one task's path through the pipeline
Goal: a person who is no developer opens a project in the portal and sees without asking what is planned, what is being worked on, where each task stands in the pipeline and how it got there.
Owner: coordinator
State: open
User outcome: when Claude has been working without me, I want to see at a glance what is done, what is under way and what waits for me, so I can trust it to go on, or step in where needed, without asking. (Whole text: section below.)
Done-when:
- 1 first use: a small project with saved changes and no record: Work shows what was finished lately and any running session, no empty board or diagram, nothing to set up; a project with nothing at all says so in one line
- 2 tasks planned, in progress and waiting for the user, on a phone: the waiting one on top with what is needed in one sentence; one tap opens the session concerned, if there is one
- 3 a task sent back twice: its path shows both returns, each with its reason in plain words, and marks the place where it is; when the next stage starts the page follows without a reload
- 4 a task whose session ended in the middle of a stage: "stopped during <step>" and since when, never "working"; an unreadable record gives one plain line and the rest of the page works
- 5 a task split into smaller ones: they appear inside its Build step with their own state, each opens its own path, and there is a way back
- the record writes itself: the tools of the pipeline note a stage's start and end; no added prompt, no model call made only to record; a planted key appears neither in the record nor on the page; a stage nobody recorded reads "not recorded", never "passed"
- 40 tasks with long titles at phone width: no sideways scrolling; desktop and phone, Linux and Windows
Decided:
- one project at a time, opened from that project; read only (the coordinator's defaults: the user was asked and left it open; both can be widened later)
- the page is called Work, an entry of each project; its first line is a sentence ("2 tasks under way, 1 waits for you"). Views: a board with four columns (Waiting for you, In progress, Planned, Done; on a phone one list in that order); Planned opens the whole backlog, the user's own requests first, then "Suggested by Claude"; a task opens to one sentence on where it is and why, then its path, which draws itself when opened, "Every step so far" folded; the general pipeline as a recursive diagram behind "How a task moves"
- the task on its path is a small rocket: it travels the path when the task is opened and stands where the task is now, engine on while a stage runs; its trail is thicker the longer a stage took, red where the task went back and was fixed; the same in words for who cannot see it, and still for who switched motion off
- words on screen: Added to the project (land), Tried out (qa), Automatic checks (selftest, uicheck), Done, Planned, "third try" for the third time through, "found a problem, fixing it" (a step back); no test counts, no progress bar per card, no filter chips, no statistics
- a first mockup exists and shows the drawing: path across the stages, one line per round, red where it went back; on a phone upright
- sources that exist: agent/ideas/BACKLOG.md, agent/tasks/*.md, git, the playbook's bin/stages, bin/brief, bin/run-checks; what is missing is the record of stage events
Risks to guard: "working" while nothing runs (every now has its since); a step back read as failure; private text or keys in the record; recording that slows work.
Later, not now: starting or moving tasks from the page, all projects on one page, filters.
Log:
- 2026-12-25 the user asked for it, on a diagram of the pipeline, and for a breakdown into focused tasks. First mockup made with one night's real tasks.
- 2026-12-25 product stage: pass, 5 acceptance checks (now the Done-when). Kept against its proposal: columns on a computer (the user asked for a board) and the path that draws itself.
