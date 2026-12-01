# Each development computer: no leftover of the private era, nothing that can leak
Goal: every computer APAD is developed on works only in an apad-portal clone, describes it as public, and publishes no personal data.
Why: the repository went public with a fresh history while the earlier private repository was frozen. A computer set up before that can still carry what was right for the private repository: a trusted-repository description that calls the work repository private ("confidential material is fine here"), a git committer address that is not a no-reply one (three public commits carry one as committer, made on such a computer), an old folder of the private repository, and leftovers that confuse a session.
Check at the start of the first session on each development computer (done on the first one; the others when work resumes there):
1. Claude Code's own settings (`~/.claude/settings.json`, auto mode environment): the trusted repository is apad-portal, described as PUBLIC (only public-grade text); the source control list names apad-portal and apad-playbook only; no path or name of the earlier private repository.
2. git addresses: `git config user.email` (global and in each clone) and any `GIT_AUTHOR_EMAIL` / `GIT_COMMITTER_EMAIL` in the environment are the GitHub no-reply address. The leak guard refuses a pushed commit with another address (E2), so a wrong one shows at the first push.
3. Old folders: a clone or folder of the earlier private repository is removed once nothing in it exists only there (unpushed commits, stashes, untracked files, private notes); the history itself stays on GitHub.
4. Leftovers: local branches never pushed (an automatic playbook stamp can carry absolute paths), stale remote-tracking branches (`git fetch --prune`), test entries in Claude Code's projects folder (`-tmp-apad-*`, empty).
5. Claude Code's memory for the development folder lives under the apad-portal clone's path, not the old folder's.
6. The launcher commands of the installed daily APAD point at the installed copy, not at a development folder.
Done when: every development computer passed 1–6; this file then moves to the private notes.
Log: first computer done (settings, old folder, leftovers, memory; addresses no-reply in this clone).
