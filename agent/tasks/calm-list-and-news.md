# Task: a calm list of projects, and the news of each version always at hand
Goal: the sidebar's projects read as a list again; what is new in this and earlier versions can be read at any time on the Update page.
Owner: coordinator
State: open
Done-when:
- on a phone and a desktop each project is a row of the same build: the name, what stands out in small below it, *Work* and + quiet at the right; no frames, no amber where nothing is asked; what automatic rules updates did stands once, under the list, and opens into a row for each project with Undo
- a list of eight projects or fewer has no search field
- APAD menu → Update shows "What is new" of the installed version, and those of earlier ones folded, without a connection and without an update waiting; the text comes with the installed program
- selftest, uicheck, the tour with its coverage and the hosted checks are green; the short Windows 10 check before a release

Log:
- 2026-12-25 asked for on a picture of the phone, after the update to 1.2.0.
- 2026-12-25 step 2 built (D122 g): `server/news.ts`, `GET /api/update/news`, the Update page. The news stand below Advanced, so that a long text does not push the page's own controls away. Left: `CHANGELOG.md` has no section "APAD next" yet.

## Step 1: the list
Step: web/app.js `renderProjects`, `rulesRowParts`; web/app.css; branch `fix/project-list`.

## Step 2: what is new, always
Step: `CHANGELOG.md` becomes a program file that is packaged (PROGRAM.files); the server gives its sections; the Update page shows them. A copy's newest section may still be called "APAD next": it is that of the installed version. Installs updated from a version without the file, and a missing or odd file: a link to the Releases page.
Start from: PROGRAM.files, server/layout.ts, tools/release-notes.ts (`newestSection`), tools/release.ts, web/app.js (`upd-*`), web/index.html (`update-sec`)
Done-when: selftest: sections read right, a missing and a hostile file; the package holds the file; an update from the version before brings it; uicheck: shown without an update waiting, by keyboard, at 360 px
