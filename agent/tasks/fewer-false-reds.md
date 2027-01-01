# Task: a red check means a fault, and it comes before main
Goal: a check that fails points at a fault of the product, and is seen before the change reaches `main`; the causes of false reds go as a class, not one check at a time.
Owner: coordinator
State: open
Measured (117 hosted red runs, 20 December to 1 January): 45 % the check itself (timing, its set-up, an outdated expectation), 22 % the product, 17 % never explained, 9 % a rule of the repository (a text too long, a picture missing), 6 % the environment. Of 46 updates of `main` that changed documents alone, 12 were red.
Done-when:
- red first runs on `main`: 0 of the next 20 (24 of 97 before)
- false alarms: at most one run in twenty (about one in four before), counted by the ledger
- a landing needs no page checks on the maintainer's computer

## Step 1: GitHub's green comes before main
Design: new `tools/hosted-first.ts` (as `git apad hosted-first`), `agent/land.json`, `.github/workflows/pr.yml`, D126.
- The tool pushes the topic commit to `land/<short id>`, sees within a minute that `pr.yml` started on it, waits for its end, stops at the first red job with that job's failed checks, and deletes that branch; what an interrupted landing leaves, the next one deletes. `pr.yml` also starts on `land/**`.
- A run of `pr.yml` that is already green for the same tree counts at once (the run record's `head_commit.tree_id`), also one of a pull request where its merge result has that tree.
- In `agent/land.json` it takes the place of `uicheck`, with no `when`: due for every landing. `uicheck` stays a command for the part one works on.
- Without a connection or a sign-in it ends with a reason in one line and exit 2; nothing is taken for green that was not seen green.
- `bin/land` of the playbook stays as it is: other projects use it.
Done-when: a landing whose page check is broken on purpose ends with `land: STOP` and `origin/main` is unchanged; tests with a stand-in for `gh` cover green, red, never started, cut off, already green, another tree.
Start from: agent/land.json, .github/workflows/pr.yml, tools/ (the ledger of hosted runs), docs/spec/D126.md, agentic-pipeline-playbook/bin/land, agentic-pipeline-playbook/bin/run-checks

## Later steps, each landing by itself
2. Documents run the document checks alone, and a tree that is green already is not run twice.
3. A nightly run of everything on an unchanged `main`; the ledger counts the false alarms and names each check that failed twice.
4. The page checks run side by side on GitHub.
5. A new or changed check passes ten times under load on both systems before it counts.
6. One sealed stage for pretend screens: no word of the real server reaches it; each part keeps a check against the real server.
7. Checks name things, not sentences; wording is tested once, without a browser.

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
