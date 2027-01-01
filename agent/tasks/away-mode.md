# Task: "nobody is here" holds in every project, and the person can see it
Goal: when the person says they are away, no question of the guard stalls a session, in every project of every APAD; they see that it is so in the portal and end it there.
Owner: coordinator
State: in progress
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
- next: the page (frontend), from D146 (f)
