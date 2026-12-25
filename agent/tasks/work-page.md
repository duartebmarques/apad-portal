# Task: a work page: backlog, board, and one task's path through the pipeline
Goal: a person who is no developer opens a project in the portal and sees without asking what is planned, what is being worked on, where each task stands in the pipeline and how it got there.
Owner: coordinator
State: open
User outcome: (product's stage writes it here)
Done-when:
- the tools of the pipeline record by themselves when a stage of a task starts and how it ends; nobody writes a history by hand; the record holds no secret and is no burden for a project without it
- the page shows three views of one project: the backlog (what the user asked for first), a board with the tasks in progress, and one task in focus with its path drawn as it happened: rounds, steps back, the place where it is now, live
- the pipeline itself is shown as a diagram whose steps open into the smaller steps inside, a task's smaller tasks included
- desktop and phone, Linux and Windows; a project without tasks or record says so in one line
- it only shows: nothing is started, moved or changed from the page (first version)
Decided:
- one project at a time, opened from that project; read only (the coordinator's defaults: the user was asked and left it open; both can be widened later)
- a first mockup exists and shows the drawing: path across the stages, one line per round, red where it went back; on a phone upright
- sources that exist: agent/ideas/BACKLOG.md, agent/tasks/*.md, git, the playbook's bin/stages, bin/brief, bin/run-checks; what is missing is the record of stage events
Log:
- 2026-12-25 the user asked for it, on a diagram of the pipeline, and for a breakdown into focused tasks. First mockup made with one night's real tasks.
