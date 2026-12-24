# Task: the routing hook is on in every development checkout
Goal: a session in a development checkout never runs without the playbook's routing hook, and never reads past a start line that says it is off.
Owner: coordinator
State: open
Done-when:
- a fresh clone's first session ends with the routing hook set; a test shows it (`tools/guards-test.ts`)
- while the hook is off, the session start line is an instruction to switch it on before other work, with the command
- `agent/tools/hooks.md` says "on" only where the session line says so
- playbook: a rule for a start line that reports guards off, and `bin/adoption-check` fails a project without the hook
Step: the hook is set by `route-gate --install` in the git-ignored `.claude/settings.local.json`, so only a checkout where it was once run has it; `apad __session` (`server/cli.ts`, the tracked SessionStart hook) only reports "guards: OFF". Make `apad __session` set the hook itself when it is missing (through `route-gate --install`, async spawn) and print that it holds from the next session, or, if nothing speaks against it in D126 (e), move the hook into the tracked `.claude/settings.json`; word the OFF line as an instruction. Files: server/cli.ts, tools/guards-test.ts, agent/tools/hooks.md, docs/spec/D126.md.
Log:
- 2026-12-24 seen: a development checkout whose local settings never had the hook; its sessions started with "guards: OFF" and went on. Switched on there by hand.
