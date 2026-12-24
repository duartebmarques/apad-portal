# Contributing to APAD
APAD is a local web portal that mirrors Claude Code terminal sessions over the project folders of one computer. No licence has been chosen yet: see *Licence* below.

## Get it
- `git clone --recurse-submodules <this repository's address>` (the playbook is a submodule in `agentic-pipeline-playbook/`).
- Bun, the version in `server/bun.version` (APAD runs on that one version; the selftest fails on another).
- `./apad selftest` (Windows: `apad.cmd selftest`) must pass before you change anything: it also installs the git hooks that run the leak guard on every commit and push. A commit is accepted once the selftest has passed on its code (changes to documents alone need no new run); unfinished work on your own branch may start its subject with `wip:`.

## Rules a change keeps (from `CLAUDE.md`)
- No terminal for users: everything a user does is a double-click or a click in the portal; no user-facing text tells anyone to run a command.
- Windows is a first-class target: a change works on Windows as on Linux, with OS specifics only in the per-OS layer.
- No dependencies outside the folder except `claude` and a Bun runtime; no npm packages on the server; browser libraries vendored in `web/vendor/`.
- The portal mirrors the terminal raw (PTY bytes to xterm.js); Claude Code's output is never re-rendered or reinterpreted.
- Personal data lives only in `PERSONAL/` and never reaches git, a package or a log.
- Public-grade text: tracked files and commit messages state facts and decisions; no personal names, dates of who said what, machine names, private paths or session links. `tools/leak-check.ts` refuses them.
- `docs/SPEC.md`, with its long decisions in `docs/spec/`, is the source of truth: a change that adds or alters behaviour updates it in the same commit.

## Checks
The commands and what they cover are in `agent/TOOLS.md`. At least: `./apad selftest`; for portal changes `./apad uicheck`; for start, copy or update changes `./apad launchtest` and `./apad sticktest`; the same with `apad.cmd` on Windows when you can.

## Pull requests
- From a fork; one coherent change per pull request; a Conventional Commits title (`fix(sessions): …`, `feat: …`).
- A description of at most ten lines: what, why, how it was checked (with the verdict lines of the checks you ran), and what was not checked.
- Pull requests run `.github/workflows/pr.yml` (leak guard and selftest on Linux and Windows) by themselves.
- The maintainer reviews each one and squash-merges it; `main` takes no merge commits.

## Elsewhere
- Security problems: `SECURITY.md` (privately, never in a public issue).
- Rules of the playbook (`agentic-pipeline-playbook/`): that repository's own `CONTRIBUTING.md`.

## Licence
No licence has been chosen yet. You may read the code, fork it on GitHub and run APAD for your own use; passing it on, changed or unchanged, is not permitted until a licence is chosen. By opening a pull request you allow the maintainer to use and distribute your contribution as part of this project.
