# Task: technical debt of tests, tools and documents
State: done but for one uicheck run on Windows 10 (point 12)
Goal: a change is proven faster, no step depends on an agent remembering it, and a session reads only what it needs.
Source: the maintainer's notes `review/debt-process.md` (evidence per point).
- [x] 1 phases `update` (four parts) and `git-safety` (three), the longest first: whole selftest 185.9 and 183.7 s before, 150.9 and 149.1 s after, on the same quiet computer; no check name lost.
- [x] 2 `./apad playbook bump` also copies the test fixture and stages the pointer (`git add` skips it); the commit gate refuses a changed fixture with an old pointer and the reverse, naming the command.
- [x] 3 the green record belongs to a tree, not to the checkout that ran it: any checkout of the repository can commit and release that tree; the exact-tree rule stays.
- [x] 4 agent/KNOWN_ISSUES.md: entries marked fixed move to `agent/KNOWN_ISSUES-archive.md` (nothing lost, first line says what it is); entries that an identified repair ended are closed with that reason.
- [x] 5 intermittent checks, repair A: a git read that fails in a test is a failure with git's reason, never an empty text; failure details are not cut. Repair B: the check of the real Claude Code's own first-run screens runs at a release, not in the blocking selftest.
- [x] 6 agent/TOOLS.md: times and statements that are no longer true; local hosted-like runs only for workflow changes.
- [x] 7 docs/SPEC.md split: 62 decisions longer than 1,500 characters have `docs/spec/D<n>.md`, one sentence per line; SPEC.md went from 438 to 71 KB. Proven: the same 6144 sentences, 71547 words and 136 numbers. The parts (a) to (k) of D123 stood behind D124: they are back in D123. The selftest keeps lines, links and numbers right.
- [x] 8 the suite wrappers in selftest.ts become `suitePhase`, which gets the hang limit; the two server starters become one.
- [x] 9 the commit gate's rule also knows `SECRET_KEY`: that is the playbook's; landed there.
- [x] 11 the stand-ins answer `agents` and end; the selftest's last check also names and ends programs of the run that still run (seen red and green on Linux; the hosted Windows runs pass).
- [x] 12 uicheck's key bar check types into a native program on both systems (the one the paste checks use); hosted Windows passes; build 19045, where it had failed, is still to come.
- [x] 13 (hosted Windows, `private copies`) a project whose dialog saw its branch before its first commit never got its line: proven with a look in between, repaired in `setProjects`. The older failure "switched on without a GitHub sign-in" (at 1d3c041) showed the project before it: that dialog did not ask at all; repaired since 1fe3c5e.
Not in this batch: selftest.ts, web/app.js and main.ts cut into files.
Done when: the above, each in a commit of its own that passed the whole selftest (or fewer commits), hosted green.
Log:
- 2, 3, 5, 8: every phase passed in two partial runs; check names compared with the run before: 7 added, 1 changed (the real first-run screens left the selftest; the probe half stays), none lost otherwise.
- 4: 14 fixed and 13 closed entries moved whole; the closed ones rest on D128, D130 or a named fix and on the ledger of the last 70 hosted runs.
- 6: the plain suites' lines left agent/TOOLS.md for `agent/tools/suites.md` and `screens.md`; durations dropped.
