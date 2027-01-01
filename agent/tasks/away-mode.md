# Task: "nobody is here" holds in every project, and the person can see it
Goal: when the person says they are away, no question of the guard stalls a session, in every project of every APAD; they see that it is so in the portal and end it there.
Owner: coordinator
State: open
Found (2027-01-01), from the code and one computer:
- the mode is in the playbook's `bin/route-gate` (`--unattended`, `--attended`), so every project whose routing hook runs has it
- it is switched on only by an agent that knows rule AU2; nothing in the page shows it, switches it or ends it
- a project that was never set up, or only by an old playbook, has no routing hook: no questions of the guard, and no guard; on that computer 3 of 8
- its state is one small file for each checkout and computer, so another device does not know of it; Claude Code's own permission questions are not covered
Done-when:
- a design settles who switches it on and off, where the person sees it, and what a project without the hook says
- the portal shows the mode at the session and the project and ends it with one press, on both systems
- a session told to work alone has it on without the agent having to remember a rule, proven by a test
- a project without the guard is named in Project settings, with the press that sets it up
Start from: agentic-pipeline-playbook/bin/route-gate, its `route-gate-part`, server/projectupdate.ts, server/playbook.ts, docs/spec/D124.md, D126.md, D134.md

Log:
