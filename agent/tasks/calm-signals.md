# Task: a normal day shows no warning
Goal: APAD says that somebody else works in a project, or that a session rests, only when that is so; and the Update page says when a version came out.
Owner: main
State: done
Files: server/parallel.ts, server/turnmark.ts, server/sessions.ts, server/news.ts, server/release.ts, server/notes-portal.ts, web/app.js, web/panel.js, web/app.css, tools/release.ts, tools/release-notes.ts
Done-when:
- a Claude Code that a program runs (`claude -p`, the SDK) is no other session (D97)
- one's own open sessions are a calm line in the project's dialog, only strangers a warning (D97)
- a session whose background tasks still run is not among those at rest (D131)
- the Update page shows day and time of each numbered version (D122, D136)
- *Fix it* in a listed worktree with notes of its own counts for that worktree (D101)
- the whole checks on both systems, a review, the pictures looked at

## Log
- 2026-12-27: built, each with a check. Seen with a real `claude -p`: listed as "interactive", its session file says `sdk-cli`. Pictures seen: background tasks good; the dialog's buttons crowded *New session* on a phone, moved to the line's end, to be looked at again.
- 2026-12-27: green on Linux: turns-test, ui-check-plain, ui-check-panel, uicheck's own part 103/103, the phases parallel and qc, notes-portal-test part itself 38/38. The dialog on a phone looked at: good. Left: the Update page's pictures, the review, the whole checks.
- 2026-12-27: first whole run: two checks were at fault, the code was right: one still expected the day alone, one took a small process number that lives on a hosted computer (shown by planting a living one). Mended.
- 2026-12-27: released as v1.5.1 (0a1ed99); every Done-when item holds.
