# Task: a calm list of projects, and the news of each version always at hand
Goal: the sidebar's projects read as a list again; what is new in this and earlier versions can be read at any time on the Update page.
Owner: coordinator
State: open
Done-when:
- the side panel answers first "what needs me, what was I doing": *Now* on top (what asks, then what runs, with one short line on what it is about), the other projects below it by name; every row of one height, a line between rows, nothing repeated in each row
- a tap on a *Now* row opens its session; › opens the project's page: go on, a new session, to do and done, past conversations, settings
- what rules updates did is not in the panel but on their page, with Undo for each project and for all
- the user has chosen the mockup before it is built; ux has judged the mockup and the built panel, filled as after weeks of use
- APAD menu → Update shows "What is new" of the installed version, and those of earlier ones folded, without a connection and without an update waiting; the text comes with the installed program
- selftest, uicheck, the tour with its coverage and the hosted checks are green; the short Windows 10 check before a release

Log:
- 2026-12-25 asked for on a picture of the phone, after the update to 1.2.0.
- 2026-12-25 step 2 built (D122 g): `server/news.ts`, `GET /api/update/news`, the Update page. The news stand below Advanced, so that a long text does not push the page's own controls away. Left: `CHANGELOG.md` has no section "APAD next" yet.
- 2026-12-25 Step 2: the news stand above Advanced, each version at a glance with Read all, a waiting version on top drawn the same, the versions named by date in one fold, a failed request says so (D122 g). ui-check-plain and `selftest --only rules,leak,release,update` pass. Left: the whole selftest, uicheck, the tour, Windows, the judgement of ux on `agent/evidence/news-2/`.

## Step 1: the side panel
Step: as the mockup the user chose; the sessions' own controls (rename, restart, dismiss) find a place; can the server give Claude's question as a short text? A first repair (the old list with quieter parts) was dropped: uneven rows, no lines, a second list of the same projects.
Start from: web/app.js `renderProjects`, `renderSessions`, `rulesRowParts`; web/app.css `#rail`

## Step 2: what is new, always
Step: `CHANGELOG.md` becomes a program file that is packaged (PROGRAM.files); the server gives its sections; the Update page shows them. A copy's newest section may still be called "APAD next": it is that of the installed version. Installs updated from a version without the file, and a missing or odd file: a link to the Releases page.
Start from: PROGRAM.files, server/layout.ts, tools/release-notes.ts (`newestSection`), tools/release.ts, web/app.js (`upd-*`), web/index.html (`update-sec`)
Done-when: selftest: sections read right, a missing and a hostile file; the package holds the file; an update from the version before brings it; uicheck: shown without an update waiting, by keyboard, at 360 px
