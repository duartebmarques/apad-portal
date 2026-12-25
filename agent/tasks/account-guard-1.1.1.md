# Task: 1.1.1, private copies stay in the GitHub account the yes was given for
Goal: a patch release on the code of v1.1.0 with one change: private copies of projects and of published pages never go to another GitHub account without a new yes, also when that account's token was saved.
Owner: coordinator
State: open
Done-when:
- with copies on for account A, saving a token of account B sends nothing to B: no repository, no commit, no page; shown by a server-side test for the project copies and one for the pages, against the stand-in GitHub, each failing on the code of v1.1.0
- the page says that the account changed, names both, and a yes to B makes the copies go on there; without it they hold, and with A's sign-in back they go on in A
- an install from v1.1.0 with copies on goes on without a question when the account in use is the single one that already holds its copies; otherwise it asks
- nothing else changes: no part of D138's one question, no Health fix; the diff against v1.1.0 holds the guard, its tests, its texts and documents, and the phone's refresh button at the right of the limits (3ae7144)
- release notes, D137 (g) and the known issue say what the code does
- every due stage passed; the short Windows check and the hosted checks are green; v1.1.1 is published and its download verified; the fix is on main too
Step: in v1.1.0 `GitHubAccount.known()` (`server/ghaccount.ts`) takes saving a token as the choice of that account, and `Backups` and `Artifacts` (`server/main.ts`, `server/backup.ts`, `server/artifacts.ts`) then send there. Keep for copies and for pages the account their yes was given for, and compare it with the account of the very token that is used right before each send, create or fetch, for a saved token and for the plain sign-in alike; an account that GitHub does not name counts as different. Reuse the question that v1.1.0 already shows for a changed sign-in ("Use <account>") instead of a new screen. The branch of D138 (`feat/safety-one-yes`, `server/safety.ts`: `may`, `bind`) solves the same for four parts: take its rule and its migration, not its card, its settings or its parts. A round under way when the account changes stops before its next send. Look whether private notes of v1.1.0 have the same gap; report it, change nothing there.
Start from: server/ghaccount.ts, server/backup.ts, server/artifacts.ts, server/main.ts (`backups`, `artifacts`, the `github_token` and account endpoints), tools/backup-test.ts, tools/artifacts-test.ts, tools/github-standin.ts
Log:
- 2026-12-25 the user agreed to a 1.1.1 with only the account guard. Decided: a branch `release/1.1.1` from the tag v1.1.0, because main already holds another fix; the release tool takes any pushed commit.
- 2026-12-25 the user, on a picture of the phone: the refresh button still stands below the limits, and "Use <account>…" says nothing as a button. So 1.1.1 also gets the finished button fix from main (3ae7144), and the card and its buttons say what happens.
