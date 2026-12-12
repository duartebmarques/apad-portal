# Task: every regular release tells its users what changed
Owner: coordinator
State: in progress
Goal: a regular release cannot be published without notes written for users; the same text is the release's page and the portal's What is new.
Done-when (the product role's acceptance checks, adapted to what exists):
1. Given a regular release whose changelog has no new section, when `./apad release` runs, then it stops, says in plain words that notes are needed and where to write them, and publishes nothing (release-test: the refusal; a dry run prints the notes it would publish).
2. Given a regular release with notes, when a user clicks What is new (top notice, and APAD menu → Update APAD), then they read a one-sentence summary, the sections Added, Changed, Fixed that have content, and After updating; the Releases page shows the same text.
3. The release tool refuses notes that hold a line telling the user to run a command (the R10 text lint), a commit hash, or a developer word of its list, naming the line; and notes without a summary line or without After updating.
4. The first-download hint (which file to download, what the other two are for) is on the Releases page below the notes and is not shown by What is new.
5. A release without notes text (an old one) makes What is new say so and point to the Releases page, instead of showing only a title.
6. A pre-release takes the same notes when the changelog has a new section, under its existing first line that it was checked on Linux only.
7. `./apad selftest`, release-test and uicheck green on Linux; hosted pr.yml green on both systems; the Windows run is owed and said so in STATUS. SPEC decision in the same commit as the code.

## User outcome (product role)
Job story: when APAD tells me a new version is available, I want to read in a few lines what changed for me and whether I must do anything after updating, so I can choose to update now or later without fear. Second reader: a newcomer on the Releases page asking what to download.
Risks it named, each guarded above: notes that read like the team's process (3), a notice whose What is new shows only a title (1, 5), a hidden change of a default (the form: a changed default goes under Changed), a step the user cannot find (After updating names the menu entry).
Open questions for the maintainer (the defaults below hold until answered): the version shown to users keeps its commit; What is new shows the newest release only; a release with nothing user-visible is allowed with the summary "Internal improvements only."; notes are in English.

## Design (coordinator)
- Source of the notes: a tracked `CHANGELOG.md` at the repository root, written for users, newest section first. A section is `## APAD <date>`, then one summary sentence, then `### Added`, `### Changed`, `### Fixed` (each optional), then `### After updating` (required; "Nothing to do." when so). The file's head says in one line what it is and that earlier versions are on the Releases page.
- `tools/release.ts`: without `--notes`, the notes are the body of the changelog's newest section at the released commit. A regular release is refused when that section is missing, empty, fails the form or the wording checks, or is byte-equal to the newest section of the changelog at the last regular release's tag (nothing new was written; no such tag or no changelog there = no comparison). `--notes FILE` stays and is judged by the same form and wording checks. A pre-release uses the section when it is new, after its existing first line; otherwise it keeps today's one-line text.
- Wording checks: `tools/text-lint.ts`'s shell-instruction rule on the notes; a 7 to 40 character hexadecimal token; a short list of developer words kept beside the check (selftest, submodule, hook, bun, PTY, stderr, argv, CI and the like; the list is data, extended when a release note slips through). A refusal names the line and the reason.
- The page-only hint: the tool appends a marker line (an HTML comment) and the hint below the notes; `server/release.ts` `plain()` drops the marker and everything after it, so What is new never shows the hint. An install older than this change shows the hint too (harmless).
- What is new with empty notes (or notes equal to the release's title): one sentence that this release has no notes, with the Releases page link.
- Stage map: `/CHANGELOG.md -> docs, product` and `/README.md` anchored at the root (today `README.md` matches a README in any folder). The playbook's template gets the same two lines (separate task step, playbook repository).
- First content: one section for the next regular release, from the product role's draft in the private notes, each line checked against the spec's decisions since the last regular release (D109 completion, Make a copy, D120, D121, the Windows launcher and hook fixes, the submodule follow of Bring up to date).
- Left out: notes generated from commits; a digest across several skipped releases; notes for Update from a folder (no network); translations.
- Spec: one new decision (the next free number) recording the above, with the options considered (notes optional as today; notes generated from commits; a changelog section required: chosen).

## Log
- 2026-12-12 20:10 user outcome written by the product role (6 acceptance checks), design settled; builder (backend, large tier) started.
- 2026-12-12 20:27 playbook bf9a2a1: stage-map template anchors /README.md and adds /CHANGELOG.md; docs profile names public texts; product pass fails on a missing changed surface; test screenshots judged for the first minute only (lint OK, playbook selftest OK, hosted check green).
- 2026-12-12 20:27 Done-when 1, 3, 4, 6: tools/release.ts takes the newest CHANGELOG.md section (tools/release-notes.ts checks form and wording, naming file and line), refuses a regular release without a new section, appends the page-only download hint; pre-release keeps its first line. release-test 44/44.
- 2026-12-12 20:27 Done-when 2, 5: server/release.ts plain() drops the hint, shows headings as words, and says a release without notes has none with the Releases page link (web unchanged: the text comes from the server). CHANGELOG.md first section checked against SPEC (left out: the append-option merge, fixes inside unreleased artifact and cutoff work, the launcher under Git Bash, the private test network). SPEC D122. selftest 629/629, uicheck 85/85.
- 2026-12-12 21:01 Review findings fixed (pre-release not refused when the comparison fails, bodies compared, honest ids and plural team words, D68(g)/D122(b) as built, said when not compared, tour token restore in finally); CHANGELOG.md in the product pass's wording; hint opens with what APAD is; playbook 8ea9303 followed (fixtures equal, stage map adds /APAD.desktop and /Start?APAD, A14 passes); RULES allow developing the nested playbook. release-test 46/46, ui-tour 202 shots 211/211. Next: qa, second product read.
