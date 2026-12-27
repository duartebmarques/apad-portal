# Task: APAD speaks in its own name
Goal: APAD will work with other AIs than Claude; its own screens, states and names say APAD or name the thing itself, so that a second AI needs no renaming.
Owner: main
State: done
Constraints: decided: "Claude is working" becomes "APAD is working", "Rules for Claude" becomes "Rules". Claude stays named where it is the fact: the program Claude Code and its installation, its sign-in, plan and limits, its settings and files, its own words in the terminal. Never a claim that APAD supports another AI today. Comes after the project's page (calm-list-and-news.md, step 7), whose branch it starts from.
Done-when:
- a list of every user-facing text that names Claude, each with keep or its new words
- the texts, checks, tour, spec (a decision with the reason) and front page follow the list
- a check fails when a new user-facing text names Claude outside the list of places where it is the fact
- the whole checks on both systems, the pictures looked at

Product: a portal in the browser over a person's coding sessions and projects.
Users: people who build software with an AI, many not developers; computer and phone.
Journey: open APAD, see what needs an answer, press a project, see To do, Done and History, start something to do, come back to the list; open APAD menu, Rules and Settings.
Launch: a frozen copy (git archive) with its own port and state folder, a stand-in for Claude Code.
Probe: the project's page (Start, New session, Continue, History, Show all, Back), the new names in the menu, Settings, notices and Private notes.
Screenshots: agent/evidence/words
Screens: project, project-history-open, project-waits, project-others-work, project-ended-here, project-background, project-weeks-of-use, everyday, the menu, Settings
Compare with: usage-near-limit, find-in-use

## Log
- 2026-12-27: decided and written.
- 2026-12-27: the project's page merged in; its new texts name Claude nowhere else. All texts, checks and tour labels follow the list; decision D142; `text-lint` holds it, seen to fail for each of its three steps. Found on the way: `tools/update.ts` named Claude (now "ask it"); the check of the shortened consent text looked for a word the new text no longer has (now it would fail again). Not run: selftest, browser checks, tour, Windows; pictures not taken.
- 2026-12-27: the first message of *Fix it* can pass its limit of 4,000 characters by up to 61 when every kind of problem comes at once with few files; so before this change too.
- 2026-12-27 product: Disagree with APAD as the actor everywhere. Answer: changed, only the state says "APAD is working"; a session asks and needs permission.
- 2026-12-27 product: Disagree with another wording for "Ask ... to fix it". Answer: changed, it is "Fix it".
- 2026-12-27: built (texts, D142, the check). Hosted: two labels over five words, mended; the menu's answer about private notes that came late replaced a newer one, an older fault, mended with a check that forces the order.
- 2026-12-27: an answer asked for before the server told of something newer brought the older sessions or usage back (seen once as a started session that vanished); mended at every place that asks for them, with a check that forces the order.
- 2026-12-27 review of f81e220: FINDINGS 2 (high 0). Both mended with a check seen to fail before: Start named agent/ also where the plan lies in the private notes (the server now says where, the older Answer and Go on follow); Show older pressed during a refresh was lost.
- 2026-12-27 ux: one finding blocked, the chosen one of To do and Done; they are tabs with a line under the chosen one now, no filled ground, as that is the open session's (D3a). Also "Starts a new session for this.", the settings helper's sentence, the gap under the amber row. Later: its U3 to U7.
- 2026-12-27 ux: Disagree with amber for "Another session works here". Answer: kept, because amber is decided for sessions APAD does not know (D97).
- 2026-12-27 qa on a frozen copy: 2 high, 4 medium. "Nothing needs you" was said while a task waits: it claims only what it knows now ("No session waits for you"). Back on a phone leaves APAD from a session: so in 1.5.1 too and the trail of D141, needs a design; with the rest in ideas/BACKLOG.md. No state, menu entry or page seen still says Claude where APAD is meant.
- 2026-12-27 qa: Disagree with a frozen copy without its commit. Answer: changed, the next one holds a file that names it.
- 2026-12-27 review of c7a3e64: FINDINGS 1 (high 0): a worktree whose plan lies in the main checkout's notes; rare and wrong before too, in KNOWN_ISSUES. Whole selftest and the short Windows 10 check green on it; hosted red in one job: three checks of the bar met "works in part" when the stand-in for Claude Code answered slowly later on; shown by planting a changing answer, mended in the staged answers.
- 2026-12-27: review PASS (1b3ca39), whole selftest, hosted on both systems and the short Windows 10 check green; released as v1.6.0 (cec9324).
