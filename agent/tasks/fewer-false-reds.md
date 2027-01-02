# Task: a red check means a fault, and it comes before main
Goal: a check that fails points at a fault of the product, and is seen before the change reaches `main`; the causes of false reds go as a class, not one check at a time.
Owner: coordinator
State: open: steps 1 and 2 on main (645bfb3, 4558d89); steps 3 to 6 not begun; the two counts are not measured yet
Left: steps 3 to 6 where the playbook does not take them over; the two counts; two waits that still go by time (last Log line)
Measured (117 hosted red runs, 20 December to 1 January): 45 % the check itself (timing, its set-up, an outdated expectation), 22 % the product, 17 % never explained, 9 % a rule of the repository (a text too long, a picture missing), 6 % the environment. Of 46 updates of `main` that changed documents alone, 12 were red.
Done-when:
- red first runs on `main`: 0 of the next 20 (24 of 97 before)
- false alarms: at most one run in twenty (about one in four before), counted by the ledger
- [x] a landing needs no page checks on the maintainer's computer

## Step 1: GitHub's green comes before main
Design: new `tools/hosted-first.ts` (as `git apad hosted-first`), `agent/land.json`, `.github/workflows/pr.yml`, D126.
- The tool pushes the topic commit to `land/<short id>`, sees within a minute that `pr.yml` started on it, waits for its end, stops at the first red job with that job's failed checks, and deletes that branch; what an interrupted landing leaves, the next one deletes. `pr.yml` also starts on `land/**`.
- A run of `pr.yml` that is already green for the same tree counts at once (the run record's `head_commit.tree_id`), also one of a pull request where its merge result has that tree.
- In `agent/land.json` it takes the place of `uicheck`, with no `when`: due for every landing. `uicheck` stays a command for the part one works on.
- Without a connection or a sign-in it ends with a reason in one line and exit 2; nothing is taken for green that was not seen green.
- `bin/land` of the playbook stays as it is: other projects use it.
Done-when: a landing whose page check is broken on purpose ends with `land: STOP` and `origin/main` is unchanged; tests with a stand-in for `gh` cover green, red, never started, cut off, already green, another tree.
Start from: agent/land.json, .github/workflows/pr.yml, tools/ (the ledger of hosted runs), docs/spec/D126.md, agentic-pipeline-playbook/bin/land, agentic-pipeline-playbook/bin/run-checks

## Step 2: that green takes the place of the whole selftest here; the whole run moves to the night and the release
Design: D126, D129, D103.
- `git selftest` is `git apad hosted-first` and writes the gate's result; documents alone pass at once; a running pull request of the commit is waited for.
- `pr.yml` runs no more after a landing; at night on `main` and by hand it is the whole run; a release wants one of its commit; `ci.yml` is gone.
Done-when: a landing starts no whole run here (no mark in `.git/apad-selftest/begun`) and makes one hosted run; a release without a whole green run of HEAD is refused.

## Later steps, each landing by itself
3. The heavy screens only where they say something: a map of the tests (`tools/test-map.ts`), page checks in shards, whole for any change to `web/`; anything unknown runs everything. Before it chooses, a change to the map, to `pr.yml`, `hosted-first.ts`, `commit-gate.ts` or `doc-limits.ts` runs everything.
4. The suites by what a change touches, from the same map, which then is the one table of the phases.
5. Take away what nothing needs any more: `apad selftest --failed` with its marks, `sticktest` and `launchtest` in `agent/land.json`.
6. One sealed stage for pretend screens, one file at a time, in the order the nights name: no word of the real server reaches it; each part keeps a check against the real server.
Absorbed: documents alone and no tree twice, the nightly run (step 2); page checks side by side (step 3). Gone: ten runs under load for each new check, unless the nights show that new checks fail. Checks that name things and not sentences: only in a file one changes anyway.

Log:
- 2027-01-01 step 1 built. The tool's remote and workflow are `origin` and `pr.yml`, written in it: `agent/land.json` is a document, which no program of the checkout may read unjudged.
- 2027-01-01 a pull request's run names the tree of its branch, not of the merge it tested; the merge commit stands in the checkout's output, and its tree is asked of GitHub.
- 2027-01-01 GitHub's REST API (`actions/workflow-runs`: `head_sha`, `status`) read in docs.github.com. Seen on a run still going: the output of a job that has ended can be read. Not in the documents found: that deleting a branch leaves its run alone.
- 2027-01-01 planted landing (bare repository, a stand-in for `gh`, a broken page check): `land: STOP — a check did not pass … hosted-first`, `git ls-remote origin` the same before and after, no `land/` branch left; also after SIGTERM. The real run records, read only: a pull request's green run and one of main are found by their trees.
- 2027-01-01 `tools/hosted-first.ts`: a fork's run never counts, the newest completed run of a tree decides, a branch without a run goes a day after its push, a branch that stands at the same commit is waited for, a skip mark is refused, `gh` gets the repository of `origin` and 60 s per call. `ci-ledger --rerun` reads the attempt over `gh api`. Each new test row was red with its fault planted.
- 2027-01-01 read in docs.github.com: "Skip workflow runs" (the five marks, the `skip-checks` trailer; for `push` and `pull_request`) and REST "List repository activities" (`ref`, `activity_type`, `timestamp`). The age of a branch is judged by that push record, not by the commit's date: a commit can be older than its push. Seen in the record of `main`: a push stands there 2 to 3 s before its run was made. The record's delay and how long it is kept: not documented; without an entry a branch stays.
- Open: the first real landing shows whether `pr.yml` starts on `land/**` and passes there; no run was started for it.
- 2027-01-01 the red `a resumed session says once …` of hosted Windows: the check changed one answer of `/api/sessions` and then let the true ones through; a refresh that follows a session's end could put the true list back before the page was looked at. What is staged for a session now stays until it is taken back (`stage`, `unstage` in `tools/ui-check-plain.ts`).
- 2027-01-01 the first landings through step 1: `pr.yml` starts on `land/**` and passes there; a pull request's green run of the same files counted at once, three times. One red came first on `main` all the same (`flows`, "Restart APAD", hosted Windows): the same files had passed before; the check counted the record and then asked at once whether its file was gone, which follows a moment later. It waits for both now.
- 2027-01-01 decided: a change is tested in its scope; the whole run is the regression test before a release.
- 2027-01-01 step 2 built. Read in docs.github.com: a skipped job "will report its status as Success", so a green run counts only with its jobs looked at; `schedule` and `workflow_dispatch` start only from the workflow file on the default branch, a schedule can come late and ends after 60 days without activity; REST "List workflow runs for a workflow" (`head_sha`, `branch`). A rerun of failed jobs still lists all jobs of the run (looked up in a run record; not in the documents).
- 2027-01-01 `ci.yml` held one more own part than the real Claude Code: program-intact on Linux. Both are jobs of the whole run now.
- 2027-01-01 step 2 proved with stand-ins: `gate`, `ci-tools`, `workflows`, `release`, `dumb-agent`, `rules`, `guards` green on Linux, each new check red with its fault planted. Open: the first real landing (one hosted run, no mark in `begun/`, no run on `main` after it), the first night, the first whole run by hand (its two own jobs have not run in `pr.yml` yet), Windows.
- 2027-01-01 after the review of step 2: another playbook version or role file needs a green run of its own (the hosted jobs fetch the playbook, so they test it); a run with a failed job is red also when it was cancelled, a rerun is waited for; the setting behind `git selftest` stays as older versions set it, the checkout decides what it is; uicheck, program-intact and the real Claude Code look again for files left in the checkout. Open: that look has not run on GitHub yet; `windows-suites` and the tour have none.
- 2027-01-01 a whole local run red in two checks of 2,574 that judge by the clock (`notes-waits`: the hook that is quicker than the server's word; `update-after`: a start that waits 2 s for an update), beside other work on the computer; the same files were green at GitHub, and both passed alone. To be judged by the event.
- 2027-01-02 Done-when marked: the page checks of a landing run at GitHub (step 1). The two counts are not measured yet.
- 2027-01-02 both clock checks judge by the event. `notes-waits`: the hook's own record says that it waits before the server's word is written; its limit for the first word goes through `limit()`. `update-after`: the swap is held by a file (`holdswap`) until the start is seen to wait, or has given up. Old checks red with the slow side held (a word 2.6 s late, a start 11 s late), new ones green under the same.
- 2027-01-02 "there" taken for "whole": 11 places read a file once it was there, 3 of them one not written by rename (`away-test` twice, `notes-portal-test` once); all go through `written`, `readsAtOnce` refuses the next one. It sees a read in the same line or the next three, not one behind a function. Old `away-test` red with the file written in two steps, new one green.
- 2027-01-02 the command line read at once: no further place; the four waits for it are one, `showsOwnLine`. No refusal in the sources: APAD itself asks, through a process number in a file, so a line of the test does not show it.
- Open: the start that waits for the update has 60 s from its own beginning to the end of that update. `update-done` still sets a stage's 8 s against a clean-up of 3 s and of 20 s.
