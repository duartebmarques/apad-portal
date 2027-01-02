# Task: "nobody is here" holds in every project, and the person can see it
Goal: when the person says they are away, no question of the guard stalls a session, in every project of every APAD; they see that it is so in the portal and end it there.
Owner: coordinator
State: in progress
Left: a trial by hand on Windows with a real session: the words, the press, a goodbye that no phrase catches
Found (2027-01-01), from the code and one computer:
- the mode is in the playbook's `bin/route-gate` (`--unattended`, `--attended`), so every project whose routing hook runs has it
- it is switched on only by an agent that knows rule AU2; nothing in the page shows it, switches it or ends it
- a project that was never set up, or only by an old playbook, has no routing hook: no questions of the guard, and no guard; on that computer 3 of 8
- its state is one small file for each checkout and computer, so another device does not know of it; Claude Code's own permission questions are not covered
Done-when:
- a design settles who switches it on and off, where the person sees it, and what a project without the hook says
- the portal shows the mode at the session and the project and ends it with one press, on both systems
- the listed phrases and the press switch it on without the agent having to remember a rule, proven by a test; for other wording rule AU2 remains
- a project without the guard is named in Project settings, with the press that sets it up
Start from: agentic-pipeline-playbook/bin/route-gate, its `route-gate-part`, server/projectupdate.ts, server/playbook.ts, docs/spec/D124.md, D126.md, D134.md

Log:
- decided: the playbook's mode file stays the only truth (one for each project and computer); APAD shows, sets and ends it. On: a press, listed phrases in the person's own message (ends after 24 hours), or the agent. Off: the press, the end time, or the agent when told; not the next message, since a person on a phone writes a line and is gone again
- decided: being away only refuses, it never permits; Claude Code's own questions are refused through the hook APAD gives each session it starts, so a project without the guard is covered too; first seen in a real session, before it is built
- decided: a project without the guard is named in Project settings with the press that mends it; each APAD sees only its own computer
- steps: 1 page and switch, 2 phrases, 3 Claude Code's own questions, 4 projects without the guard, 5 the file's form as a contract in the playbook, 6 a black-box pass on each system
- built, server part of step 1 and step 2: `server/away.ts`, the press `POST /api/projects/away`, the field `away` of projects and sessions, a look each second, the phrases in the prompt hook; API and limits in docs/spec/D146.md; test `tools/away-test.ts` (phase `away`)
- observed with Claude Code 2.1.358 (a session with a recording hook): `UserPromptSubmit` also runs for another agent's message, a helper's report and a timer's prompt; the first two come in their own tags, the last as bare text; no field names the sender. Documented at code.claude.com/docs/en/hooks.md#userpromptsubmit (read 2027-01-01): messages of other sessions too, and marked pastes in `<pasted_content>` lines
- unknown: short or unmarked pastes look like typed words
- not run: the whole selftest, anything on Windows (there Python's lower case of a path is checked by phase `away`); the comparison with the real guard needs the playbook, which the hosted checks do not fetch: run `bun tools/away-test.ts` in a full checkout on Windows
- 2027-01-01 backend: Disagree with showing the mode on the page before Claude Code's own questions are refused. Answer: changed, the page lands together with steps 3 and 4, so its words are true.
- 2027-01-01 backend: Disagree with a phase `away` that the hosted checks run without the playbook. Answer: changed, the hosted jobs get the playbook for it after the branch feat/hosted-proof has landed, which changes the same workflow file.
- open: the hosted jobs of the phase `away` need the playbook's submodule (after feat/hosted-proof); until then the comparison with the real guard is skipped there
- seen in a real session before building (D146 g): the `PermissionRequest` hook runs for a permission, for a question another hook raised, for a choice, a plan and a helper's permission; its refusal closes the dialog, the text reaches the model, the session goes on; `interrupt` ends the turn of who asked
- built, step 3: `server/awayask.ts`, `server/turnhook.ts`, `server/turnmark.ts`; D146 (g), (h). Who asks for the same a third time, or for anything a thirtieth time, is stopped
- seen with the built hook in a real session: a session told to ask for the same again and again was stopped the third time, its file was not made, and its state said why
- traced, the set-up project without its hook: an unsaved change in one rules file made the whole rules update wait, the hook with it, though the hook's file is outside the project's history
- built, server part of step 4: `server/guardstate.ts`, `ProjectUpdates.guard` and `switchOn`, the field `guard`, `POST /api/projects/guard`; D146 (i)
- open: a hook whose copy of the rules is not there any more (a folder moved between two systems) counts as on for the playbook's `--install`, so no press mends it; better: `--install` replaces an entry of its own form whose file is gone (playbook, with step 5)
- documented: code.claude.com/docs/en/hooks.md#permissionrequest-decision-control (read 2027-01-01): `behavior`, `message`, `interrupt`; a hook that times out gives no decision; none runs for a sandboxed command's network question
- not run: the whole selftest, anything on Windows
- built, the page of steps 1 and 4: D146 (k), `web/panel.js`, `web/app.js`; check `tools/ui-check-away.ts`, states `home-away*` and `project-dialog-no-checks`, `-away` of the tour
- mended after the review: `refused` (all, risky, none) for each session and project, and the words of the page and of the session's own line by it (D146 f, k); words behind pastes and attached files count, a person who says they are there does not; the hook's program is found as the shell finds it, else `unknown`; "by itself" only where the next look does it
- observed: away-test, project-update-test part 3, turns-test, cutoff-test, text-lint, ui-check-away and ui-check-suggest green; each server mend seen red without it. Not seen red: the new page check (the guard refuses a backend agent to write a screen's file). Not run: the whole selftest, Windows (its path forms only as text), a real session with a Claude Code before 2.1.335
- decided, the page's words: short ones for a project's row (two lines at most at 390 px and on a computer, without the end), the whole sentence on its page; the menu speaks of its own session only, as another worktree can hold less; D146 (k)
- mended: the reason of a press that was not taken stayed, and came back, after the server had said that it is so by other means
- observed: ui-check-away and ui-check-panel green; seen red: every case shown as `all` (sentences, then menu and settings), and the reason that stayed. Not run: the whole selftest, Windows
- mended after the landing review: with Claude Code's `disableAllHooks` (`server/hooksoff.ts`, the one reader) `refused` is `none` and the checks are not `on`, with the setting, its file and what to do; a session stopped after many different refusals says so; D146 (f), (h), (i), (j)
- observed with Claude Code 2.1.358 without a sign-in (`-p`): `disableAllHooks: true` in the user's, the project's or the local file stops the hooks given by `--settings` too; a `false` in the local file keeps them, one in the project's shared file does not, against code.claude.com/docs/en/hooks.md#disable-or-remove-hooks (read 2027-01-02); the local file lies at the top of the main checkout
- documented, not tried: an organisation's settings (managed-settings.md#delivery-mechanisms); those not delivered as a file are not seen
- observed: away-test, turns-test, cutoff-test, rules-test, text-lint, and the phases away, turns, cutoff, hud, project-update, report-ask, rules, work, project-look, notes-work green; seen red without the mends: the settings files, the open page, the checks' sentence, Check APAD, the second reason of a stop. Not run: the whole selftest, a browser, Windows, a signed-in session with the setting
- mended, server part: "I'm back" ends the mode (D146 c), a negated wish never begins it, a stated end is taken, leaving "for the night" counts (D146 d); the note names the whole command and reaches every session of the project once. Each mend's checks in away-test seen red without it
- open, the page's: the press on a project's page while nobody is away, and the reason of "may wait" beside its words. Not run: the whole selftest, Windows, a real session with these words
- mended, the words: work that only looks is no stop, an order to stop or wait does not keep "I'm back" from ending the mode, a "tomorrow" behind the time of day counts, and a session counts as told only once its note is complete, with 3 seconds in all for the look for Python; D146 (c), (d). Each check in away-test seen red without its mend. Not run: the whole selftest, Windows (there the stand-in for Python is a built program)
- 2027-01-02 a goodbye or a return that no phrase catches is judged by the session (D146 c, d): with the guard's command where no dialog opens for it, else with the words to tell the user. No new permission. Tried with real Claude Code sessions on Linux, in the modes default and auto: each goodbye, return and ordinary message judged rightly.
