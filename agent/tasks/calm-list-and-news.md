# Task: the first view made anew, and the news of each version always at hand
Goal: a first view that shows at once what needs the user, in the finish of a current app; what is new in this and earlier versions can be read at any time on the Update page.
Owner: coordinator
State: open
Done-when:
- the first view answers "what needs me, what was I doing" before anything else: what asks (its question in full, never cut), what runs (said in words), then the projects, latest first; a new project and a new session always within reach
- it stands beside the best current apps on a phone: surfaces, space and type do the grouping, no ruled lines, no boxed rows, no word repeated in each row, one text edge; the usage is said in words a stranger understands
- what rules updates did is not in the panel but on their page, with Undo for each project and for all
- the user has chosen the mockup before it is built; ux has judged the mockup and the built panel, filled as after weeks of use
- APAD menu → Update shows "What is new" of the installed version, and those of earlier ones folded, without a connection and without an update waiting; the text comes with the installed program
- selftest, uicheck, the tour with its coverage and the hosted checks are green; the short Windows 10 check before a release

Log:
- 2026-12-25 a first repair and a mockup with thin lines were refused; two new directions are drawn and judged (a drawer with surfaces; a home screen with the question to answer on the spot). The user chose the drawer with surfaces (E); the home screen (F) is kept as an idea.
- 2026-12-25 asked for on a picture of the phone, after the update to 1.2.0.
- 2026-12-25 step 2 built (D122 g): `server/news.ts`, `GET /api/update/news`, the Update page. The news stand below Advanced, so that a long text does not push the page's own controls away. Left: `CHANGELOG.md` has no section "APAD next" yet.
- 2026-12-25 Step 2: the news stand above Advanced, each version at a glance with Read all, a waiting version on top drawn the same, the versions named by date in one fold, a failed request says so (D122 g). ui-check-plain and `selftest --only rules,leak,release,update` pass. Left: the whole selftest, uicheck, the tour, Windows, the judgement of ux on `agent/evidence/news-2/`.
- 2026-12-25 Step 2, the answers to the review and to ux are built: one leading button in each state (Download ‹version›, Restart to update), the going back beside the installed version, titles with the sentence that explains them, at most three of a long part, Show details at the list's end, first lines and days in the rows, Try again. Left: ux on the new pictures, qa, pictures from Windows (hosted run).
- 2026-12-25 Step 2, second and third round: one table of the page's states with one leading button each, checked by a walk through all; Restart APAD repairs an unfinished update; the latest five versions, the others behind one row; news shown whole, the rest below on a press; one name for going back. Kept for the step that changes the whole look: title sizes, the bar beside the news. Left out: progress and Cancel of a download.
- 2026-12-25 the user approved the finished mockup of the drawer (three rounds, each judged by a fresh ux); it is built as drawn.
- 2026-12-25 the build is designed, eight steps: 1 what a session asks, since when, why it stopped; 2 a project's colour, last session, to-do and done; 3 one door for the checks; 4 one ground of colours for the whole product; 5 new homes for what leaves the panel; 6 the drawer and the page bar; 7 a project's page; 8 clear out and prove it. No regular release between 4 and 8. Step 1 in work.
- 2026-12-25 step 1 built, in review. Before step 6: an answered form of a connected tool stays "asks" until the turn ends; it would stand in amber (fixed the same day).
- 2026-12-25 step 1 is on main: reviewed twice, selftest, uicheck and the hosted checks on both systems green. With step 2: a connected tool's end counts for a question only if the tool began after it; the done sound is held back for subagents and workflows only, not for teammates (review: M2, M3). No black-box pass of its own: nothing new to see but two words; it comes with step 6.
- 2026-12-25 Step 2, the news and the Update page, is on main (9aacd41). Its look (title sizes, bars, buttons) is judged again with step 4 of the drawer.
- 2026-12-25 for step 5: the notice of an update that did not finish gets the button Restart APAD, and one sentence with the Update page.
- 2026-12-26 step 2 of the drawer built (D140, D139 d, D131 b and g), on `feat/drawer-2-projects`: colour, last use and number of conversations of each project; a session's name; `conv`, `line`, `noted` on the board. M2 as the review says it, a connected tool's end counts only if the tool began *before* the question (the line of 2026-12-25 above has it the wrong way round); a sandboxed command's way to the network keeps the old rule, because `duration_ms` leaves out the wait for a permission (code.claude.com/docs/en/hooks, read 2026-12-26). M3: teammates alone do not hold the done sound back. Left: review, the whole selftest, Windows.
- 2026-12-26 step 4b of the drawer built on `feat/drawer-4-ground`: the Work page and a task's path on the new ground, each state looked at in three sizes. Left: a fresh ux, the whole selftest, uicheck, the tour, Windows.
- 2026-12-26 step 4c of the drawer: the findings of the fresh ux that belong to step 4 are built (D139 e): one sign for what opens, the legend folded below the drawing, a chosen station in its panel's colour, left-out stations named, the smoke of a fixed problem thin and faint. The tour's pictures of a published page were half as large as on a phone; mended. Left: the whole selftest, uicheck, the tour, Windows.
- 2026-12-26 step 4d of the drawer: fifteen last details of the ground (D139 e, D138 a): the locked page on a phone asks for the password first; an APAD that does not answer looks the same everywhere; a chosen station has the strongest edge, its panel no pointer; left-out stations say "skipped", the panel why; on a phone what goes on now stands before what is planned; clock times from one function in the person's locale. Left: the whole selftest, uicheck (its Artifacts part changed), the whole tour, Windows.

## Step 1: the side panel
Step: as the approved mockup, in every state it shows; first settle what the server must give: Claude's question as text, since when a session asks or works, new result and error told apart, a kept colour for each project, the source of to-do and done
Constraints: the terminal stays raw; Claude's question is never cut; no ruled lines, boxed rows or repeated words; Linux and Windows, phone and computer; what the present panel can do stays reachable; the entry that asks can later grow into an answer card
Start from: web/app.js `renderProjects`, `renderSessions`, `rulesRowParts`; web/app.css `#rail`

## Step 2: what is new, always
Step: `CHANGELOG.md` becomes a program file that is packaged (PROGRAM.files); the server gives its sections; the Update page shows them. A copy's newest section may still be called "APAD next": it is that of the installed version. Installs updated from a version without the file, and a missing or odd file: a link to the Releases page.
Start from: PROGRAM.files, server/layout.ts, tools/release-notes.ts (`newestSection`), tools/release.ts, web/app.js (`upd-*`), web/index.html (`update-sec`)
Done-when: selftest: sections read right, a missing and a hostile file; the package holds the file; an update from the version before brings it; uicheck: shown without an update waiting, by keyboard, at 360 px
