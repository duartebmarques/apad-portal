# Task: APAD speaks in its own name
Goal: APAD will work with other AIs than Claude; its own screens, states and names say APAD or name the thing itself, so that a second AI needs no renaming.
Owner: main
State: open
Constraints: decided: "Claude is working" becomes "APAD is working", "Rules for Claude" becomes "Rules". Claude stays named where it is the fact: the program Claude Code and its installation, its sign-in, plan and limits, its settings and files, its own words in the terminal. Never a claim that APAD supports another AI today. Comes after the project's page (calm-list-and-news.md, step 7), whose branch it starts from.
Done-when:
- a list of every user-facing text that names Claude, each with keep or its new words
- the texts, checks, tour, spec (a decision with the reason) and front page follow the list
- a check fails when a new user-facing text names Claude outside the list of places where it is the fact
- the whole checks on both systems, the pictures looked at

## Log
- 2026-12-27: decided and written.
- 2026-12-27: the project's page merged in; its new texts name Claude nowhere else. All texts, checks and tour labels follow the list; decision D142; `text-lint` holds it, seen to fail for each of its three steps. Found on the way: `tools/update.ts` named Claude (now "ask it"); the check of the shortened consent text looked for a word the new text no longer has (now it would fail again). Not run: selftest, browser checks, tour, Windows; pictures not taken.
- 2026-12-27: the first message of *Fix it* can pass its limit of 4,000 characters by up to 61 when every kind of problem comes at once with few files; so before this change too.
- 2026-12-27 product: Disagree with APAD as the actor everywhere. Answer: changed, only the state says "APAD is working"; a session asks and needs permission.
- 2026-12-27 product: Disagree with another wording for "Ask ... to fix it". Answer: changed, it is "Fix it".
- 2026-12-27: built (texts, D142, the check). Hosted: two labels over five words, mended; the menu's answer about private notes that came late replaced a newer one, an older fault, mended with a check that forces the order.
