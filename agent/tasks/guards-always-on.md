# Task: the routing hook is on in every development checkout
Goal: a session in a development checkout never runs without the playbook's routing hook, and never reads past a start line that says it is off.
Owner: coordinator
State: open
Done-when:
- the session start of a checkout without the routing hook sets it and says so; a test shows it on a fresh checkout and fails without the change (`tools/guards-test.ts`)
- setting it keeps what the local settings file holds; a file that is not a JSON object is left alone and the line says what to fix
- a second session start changes nothing and prints "guards: on"
- when it cannot be set, the line is an instruction ("switch them on before other work"), at most 300 characters
- `agent/tools/hooks.md` and D126 (e) say how the hook comes on, and no longer claim "on in this checkout"
Step: `cmdSession` in `server/cli.ts` (the tracked SessionStart hook, `apad __session`) only reports "guards: OFF" when the local settings have no route-gate hook. Let it run the playbook's `bin/route-gate --install <checkout>` in that case, as the first command of a fresh clone already sets the git hooks (`ensureHooks`), then print the line of `bin/breaches line` with a note that the hook was switched on just now and from when it holds. The hook stays in the git-ignored local settings: its command holds this computer's paths. Find out from Claude Code's official hooks page whether a hook added during a session holds at once or from the next session, and word the note so. Only in a development checkout, never in an installed APAD. Both systems. Files: server/cli.ts, tools/guards-test.ts, agent/tools/hooks.md, docs/spec/D126.md.
Start from: server/cli.ts (`cmdSession`), tools/commit-gate.ts (`ensureHooks`, the precedent), the playbook's bin/route-gate (`install`)
Log:
- 2026-12-24 seen: a development checkout whose local settings never had the hook; its sessions started with "guards: OFF" and went on. Switched on there by hand.
- 2026-12-24 decided: the session start sets the hook itself; not moved into the tracked settings, because the installed command holds the computer's own paths. The playbook's `bin/adoption-check` already asks for the hook, so nothing changes there.
