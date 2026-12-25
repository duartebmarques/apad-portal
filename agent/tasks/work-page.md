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
- the page is called Work, an entry of each project; its first line is a sentence ("2 tasks under way, 1 waits for you"). Views: above the board a strip with what waits for the user, not there when nothing does; a board with three columns in the order of the work (Planned, In progress, Done; on a phone one list in that order); Planned opens the whole backlog, the user's own requests first, then "Suggested by Claude"; a task opens to one sentence on where it is and why, then its path, which draws itself when opened, "Every step so far" folded; the general pipeline as a recursive diagram behind "How a task moves"
- a task's path is a flowchart in the form of an orbit: one station for each pipeline role on a ring, the coordinator in the middle, every no over the coordinator to whoever fixes it, the shorter ways too; the task is a small rocket that flies along it and leaves smoke: bigger puffs where a step took longer, red on the way to a fix; the same in words, and still for who switched motion off (D139 e, the mockup shows it)
- words on screen: Added to the project (land), Tried out (qa), Automatic checks (selftest, uicheck), Done, Planned, "third try" for the third time through, "found a problem, fixing it" (a step back); no test counts, no progress bar per card, no filter chips, no statistics
- a first mockup exists and shows the drawing: path across the stages, one line per round, red where it went back; on a phone upright
- sources that exist: agent/ideas/BACKLOG.md, agent/tasks/*.md, git, the playbook's bin/stages, bin/brief, bin/run-checks; what is missing is the record of stage events
Risks to guard: "working" while nothing runs (every now has its since); a step back read as failure; private text or keys in the record; recording that slows work.
Later, not now: starting or moving tasks from the page, all projects on one page, filters.
Design: docs/spec/D139.md
Constraints: no npm packages on the server; no terminal for the user; Windows equal to Linux; no added permission prompts; no model call made to record
Order: 1 and 2 first, in parallel; 3 after 2; 4 after 1; 5 after 1 and 2; 6 after 3 and 5; 7 after 6; 8 after 4; 9 last
Risks and their checks: the page says working while nothing runs, or ties a stage to the wrong task (steps 1 and 5); a key or private text in the record (steps 1 and 2); the hook gets slow or blocks work (step 1: under 10 ms more at the median of 200 calls, and a full disk, a held lock or a broken record lets the call through)
Log:
- 2026-12-25 the user asked for it, on a diagram of the pipeline, and for a breakdown into focused tasks. First mockup made with one night's real tasks.
- 2026-12-25 product stage: pass, 5 acceptance checks (now the Done-when). Kept against its proposal: columns on a computer (the user asked for a board) and the path that draws itself.
- 2026-12-25 architect: pass, D139, 9 steps.
- 2026-12-25 step 2 built on `feat/work-server`: `server/work.ts`, `GET /api/work?path=`, phase `work` (31 checks; each of 10 planted faults turns one red, the link to a folder of tasks once its check was made sharper). `&task=`, smaller tasks and the push stay with step 5; `steps` of a card is null until then, "not recorded". git's `log` with `--raw --diff-filter=D` is a new form of `server/gitsafe.ts`, with its row in phase `git-nested`. Seen on this project: a task file deleted while its State said open reads "Taken off the list", also when the work was finished, until step 5 knows its branch. Not run on Windows yet.
- 2026-12-25 step 2 follows the new columns: `waiting` is a list of its own, and each card in it is also in its group (`planned`, `progress`, `done`) with the state "waiting"; the first line counts it once, as waiting.
- 2026-12-25 step 2, review 1: its six findings fixed on `fix/work-server-review`, the form of the answer unchanged. Texts are masked before any change; Done is strict; an unread old text is not known and asked for again; no guarded git call reads `diff.orderFile`, `mailmap.file` or `.mailmap`; the history is walked 5,000 commits back at most. 13 of the 44 checks of phase `work` are new; 17 fail on the code before. The phase `git-settings` (its list of git's keys changed) and Windows are still to run.
- 2026-12-25 step 3 built on `feat/work-board`: the Work page (`openWork`, `drawWork` in web/app.js), `tools/ui-check-work.ts` (23 checks, wired into uicheck), `ui-tour --part work`. Observed here: that part, `ui-check-plain`, the suite `work` and the tour's Work shots pass. Not run: the whole selftest, uicheck and tour, anything on Windows. Found on the way: a dialog's `close` event comes late and emptied a page opened again at once. Next: gate, qa, ux (pictures in agent/evidence/work-page/board).
- 2026-12-25 step 6 built on `feat/work-orbit`: one task's page (`openTask`, `drawTask` in web/app.js) and its drawing (`web/orbit.js`, `apadOrbit.chart(svg, …).show(task | null)`; null draws it without a task, for step 7). Checked against a staged answer in the form of D139 (d), in `tools/ui-check-work.ts` and `ui-tour --part work`. Not run: the whole selftest, uicheck and tour, the real server's `&task=`, Windows. Next: join with step 5, gate, qa, ux (pictures in agent/evidence/work-page/orbit).
- 2026-12-25 the board after its first screen review, on `feat/work-orbit`: "Answer in a session", totals, "Dropped, not done", what could not be read with what to do, a way to begin. Changed in `server/work.ts`: the first line, "Idle.", the words for a link, `left` on a note that only counts what is left out. Pictures: agent/evidence/work-page/board-2.
- 2026-12-25 step 7 built on `feat/work-orbit`: "How a task moves" (`openHow`), a station's smaller steps (`INSIDE` in web/orbit.js), smaller tasks at the two stations that build, the browser's own Back (`workTrail`). `closedby` read on MDN (HTMLDialogElement/closedBy: "none" allows neither Escape nor a phone's dismiss gesture). Observed here in a headless browser: ui-check-work, ui-check-plain, the suite `work`, rules-test, the tour's part work. Unknown: Back on a real Android phone. Not run: the whole selftest, uicheck and tour, Windows. Next: join with step 5, gate, qa, ux (pictures in agent/evidence/work-page/moves).
- 2026-12-25 step 5 built on `feat/work-record`: `server/workrecord.ts`, `&task=`, cards from the record, smaller tasks, the push (`Work.tick`), one line in web/app.js that asks again on it. Phase `work`: 82 checks; of 11 planted faults one stayed green and got a check. 40 records of 505 KB: first answer 230 ms, a repeated one 13 ms, the longest block of the event loop 5 ms. The push looks longer than D139 (d) had it, see there. The samples' copy is not compared with the playbook's yet: `inFixture` gets it in step 9. Not run: uicheck, Windows, the whole selftest.
- 2026-12-25 step 5, review 2: its seven findings fixed, and work that landed as a squash is told by the content of its files (D139 c). Phase `work`: 101 checks, 17 of them fail on the code before. For step 6: the page has to say what it shows, `{type:"work", path}` on `/ws/events` (D139 d); without it the push ends a minute after the page last asked. Not run: uicheck, Windows, the whole selftest.
- 2026-12-25 steps 5 and 6 joined on `feat/work-all`, and the points of the drawing's first screen review: "You" and what comes next on the way, red and dimmed stations, one button in the page's head, what the drawing means above it, plain names. `due` of the record reaches the page (`due`, `now.next`, `now.quiet`, D139 d). The page says on its socket what it shows. `tools/ui-check-work.ts` has a part with nothing staged: a record in a project, the real server, lines added while the page is open. Not run: the whole selftest, uicheck and tour, Windows. Next: gate, qa, ux (pictures in agent/evidence/work-page/orbit-2).
- 2026-12-25 step 6, after a review of the whole diff and the third screen review, on `feat/work-all`: a file name that reads as a sentence is not in a session's first message; an end not recorded is said as such (`now.state` "unknown"); a session is tied to its task by id (`workTask`); smaller tasks that wait, one card for each thing that waits (`below`); a step without a sign in one sentence; ways around Screens on a phone. The new checks for the first three fail on the code before. Observed here, headless: ui-check-work, ui-check-plain, the suite `work`, selftest `work,rules,leak`, the tour's part work. Not run: the whole selftest, uicheck and tour, Windows. Seen, not changed: across (a computer), the smoke from Design to Backend passes behind a corner of Screens. Next: gate, qa, ux (pictures in agent/evidence/work-page/orbit-3).
- 2026-12-25 step 6, after a second review and a use of the whole page, on `feat/work-all`: of steps side by side the one that gives signs counts; one question has one card; "Claude is working on your answer"; a file named by the SHA-256 of its bytes where its name is not said; one session for each task, decided on the server; `space` and `left` of a run's file; a page whose project goes says so; reload and Back after a session lead back to the page (D139 c to e). Labels are checked with letters 10% wider, which is how Windows showed them too wide: four kinds of label got more room. The tour's picture of the error is staged until it is taken; before, the push of the server replaced it. Observed here, headless: ui-check-work, the suite `work` (124 checks), selftest `work,rules,leak`, the tour's part work. `ui-check-plain`: its check of "slow to answer" fails now and then, also on the code before (a staged state on the page is replaced meanwhile); not changed. Not run: the whole selftest, uicheck and tour, Windows, Back on a real phone. Next: gate, qa, ux (pictures in agent/evidence/work-page/orbit-4).

## Step 1: the record writes itself for helpers
Step: playbook, backend. New `bin/record` (write, read, `show <task>` as text) and a small call in `bin/route-gate`; no settings change, so it works where the hook is on. It alone lets the coordinator see each task's path, and history starts to collect. Keep the logic in `bin/record`: other branches change `bin/route-gate` too.
Start from: bin/route-gate (`main`, `untold`), bin/breaches (`Turn`), bin/gate (KEY), tests/gate-samples.json, bin/selftest
Done-when: `bin/selftest` proves with recorded hook inputs: start, hand-back pass and fail, a continued helper, a stopped one, two helpers of one role at once, a missing call id, a gap (clock given), 20 writers at once without a lost line, a worktree writing to the common folder, planted keys absent; a failing record never blocks a call; the median added time over 200 calls is under 10 ms; after one real helper run `record show` prints its start and end

## Step 2: the server tells what a project's work is, without a record
Step: APAD, backend. `server/work.ts` and `GET /api/work`: task files, backlog, commits, sessions; what waits for the user, and the three columns.
Start from: server/projects.ts, server/gitsafe.ts, server/parallel.ts, server/turnmark.ts, server/redact.ts, server/main.ts (`/api/penpot` as pattern)
Done-when: selftest phase `work`: no git, git only, 40 tasks, a removed task, a 10 MB file, a link out of the project, broken UTF-8 and a planted key each give the right answer; an unchanged second request starts no git

## Step 3: the Work page: board and backlog
Step: APAD, frontend. An entry in each project's dialog and row; the first line as a sentence; the strip of what waits; three columns, one list on a phone; the whole backlog; one tap to the session.
Start from: web/app.js (`openLaunch`, `renderHome`, `openEvents`), web/index.html, web/app.css, the mockup
Done-when: uicheck shows points 1 and 2 of the task and 40 long titles at 360 px without sideways scrolling; the tour covers each control

## Step 4: checks and due stages enter the record
Step: playbook, backend. `run-checks` writes start, sign and end; `stages` writes `due`; `place` ties a checkout's branch to its task; `brief` prints task and step in one fixed line. A checkout tied to no task goes to `none`.
Start from: bin/run-checks, bin/stages, bin/brief, bin/record
Done-when: selftest: a passed, a failed and a killed run each read right; a run in a worktree lands on the right task; output and exit codes of the three tools are otherwise unchanged

## Step 5: the server reads the record
Step: APAD, backend. Tries, times, running or stopped, smaller tasks, `&task=`, the push.
Start from: server/work.ts, the playbook's tests/record-samples.jsonl, server/parallel.ts
Done-when: selftest: two returns with reasons; a session ended in the middle of a stage reads "stopped during" with its last sign, and the dead time is not counted; a new line reaches an open page without a reload; a broken record harms only its task; 40 tasks with full records: a repeated answer reads no record file

## Step 6: one task's path, with the rocket
Step: APAD, frontend. The drawing of D139 (e), upright on a phone; "Every step so far" folded.
Start from: the mockup (path and rocket), web/app.js, web/app.css
Done-when: uicheck: points 3 and 4 of the task; each shape names its role, the one of the record where a task was there; engine on, off and landed; the size of the puffs for 1 minute, 30 minutes and 5 hours as computed; every return goes over the coordinator to the role that fixed it; times and number of visits in words; with motion switched off the final picture and no animation; nothing overlaps a label at 360 px; a flight with 14 returns stays smooth on a phone (one frame under 16 ms on this computer at a sixth of its speed)

## Step 7: smaller tasks, and How a task moves
Step: APAD, frontend. Smaller tasks inside the Build stop with their state, their own path and a way back; the general pipeline as a diagram that opens inwards, each smaller step with who does it.
Start from: web/app.js (step 6), the mockup (`PIPE`, `flow`)
Done-when: uicheck: point 5 of the task, by keyboard and by touch; the browser's back returns to the parent task

## Step 8: helpers without a hand-back, and the rule texts
Step: playbook, backend then docs; after `fix/strays-and-long-checks` landed. `route-gate --install` and `update-project` add `SubagentStop`, also where the hook is on already. Texts: the verdict's reason in plain words, `Needs you:`, `Part of:`, `(task: <name>)`.
Start from: bin/route-gate (`install`), bin/update-project (HOOK), agents/README.md, patterns/state-files.md
Done-when: selftest: a plain-text verdict ends its run; a hand-back followed by `SubagentStop` gives one end; a second install changes nothing; playbook-lint OK

## Step 9: into APAD, on both systems
Step: APAD, backend. The playbook's version raised, the fixture copied, `hookAdded` accepts the new entry, spec and changelog; the whole journey on Windows.
Start from: server/projectupdate.ts (`hookAdded`), server/devrecord.ts (BINS), docs/SPEC.md
Done-when: selftest and uicheck green on Linux and Windows; on Windows a real helper run appears on the page; a folder moved from Linux to Windows shows the same paths; no added permission prompt in the run
