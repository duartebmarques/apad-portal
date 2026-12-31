# Task: whoever suggests playbook changes sees everything that is sent
Goal: before Send, every text and every fact that leaves the computer with a suggestion can be read one press away, less leaves than before, and what may be private is pointed out at its line.
Owner: coordinator
State: open
Done-when:
- a suggestion is one new commit with the end state: no steps between, no earlier messages, no private e-mail, no time zone
- the preview holds all that is sent: each file's whole text with added and removed lines, title, text, name, address, time rule, target, the public copy in the account; a test compares it with what is pushed (every object) and with every request to GitHub
- keys refuse the sending; e-mail addresses, folders of this computer, names of the user's projects and private words ask once for all; files that cannot be searched are named
- a suggestion that was taken is known as done, though its commit is another one
- the dialog is the one of the mockup, on a phone too, in plain words

Design (D108 (c), (d); a new decision D145):
- `server/suggest.ts`. `build(pb, account)`: with git plumbing, in a throwaway index, one commit whose parent is the merge base with the upstream and whose tree is that of HEAD; message = title, blank line, text, exactly as shown (no trailers); author and committer = the account's login with `<id>+<login>@users.noreply.github.com` (the id from `GET /user`), date in UTC (+0000). No local branch moves, no hook of the project runs for it, no git setting may add a signature or change the message.
- `preview` gives: `files: [{path, from?, kind: new|changed|removed|renamed, text: true, lines: [{n, sign: " "|"+"|"-", t}]} | {path, kind, text: false, bytes}]`, whole files, nothing shortened silently (a limit names what is left out and then refuses the sending); `who {name, address}`, `to`, `copy {url, there}`, `open`; `finds: [{what: key|email|folder|project|word, value, places: [{in: title|text|file, path?, line}]}]`, equal values in one find; `unsearched: [path]`; an identity of the content (`tree` and base) that `send` gets back and compares.
- Searched: added lines, file names, title, text. Removed lines are public already. Keys by the rules of `server/redact.ts` (`holdsKey`), their value mostly hidden in the answer; folders: the home folder and the projects folders of this computer; names: the listed projects' folder names (whole words, not names the public playbook has already at the merge base); words: `terms.txt` of the playbook's private terms where there is one. The search is one function of its own (`server/outgoing.ts`), which other places that send can use later.
- `POST /api/playbook/suggest/check {title, body}`: the finds in these two alone, while they are typed. `send` searches again: a key refuses (409, with the finds); other finds need `asked`: the mark of exactly the finds the user was shown (every answer with finds carries it as `asks`); other finds by then: 409 with the new ones, asked again.
- Sending: the commit alone goes to the fork's branch. The pull request takes title and text. An earlier open suggestion is replaced; the answer says so (`replaces`), as the earlier one stays readable on GitHub.
- Taken: after a fetch, when merging the upstream with HEAD gives exactly the upstream's tree, the local commits are contained: the branch goes to the upstream, the old tip stays under `refs/apad/taken/<UTC time>`; only on a clean tree and never under an open playbook session (as `autoUpdate` already asks).
- Tests: tools for D108 that exist, extended: pushed objects against the preview; no earlier message, address or time zone in any of them; a line put in and taken out again never leaves; each kind of find, the key's refusal, the one question; taken as another commit; Windows line ends; a file name with spaces and non-ASCII letters; a binary file.

Step: the dialog `#suggest` as in the mockup, on the server's answers (the backend's report has their shapes), every state of it; `asked` as the mark of the finds that were shown, instead of `true` (server/suggest.ts, server/main.ts and tools/suggest-test.ts, a few lines). The list, the whole text of a file and the finds are a part of their own in web/app.js that another place that sends can use. *Fix it* opens the Playbook sync with the finds named. Checks in uicheck and the tour's states of this dialog renewed; D145 and the D108 texts follow. Each coherent part a `wip:` commit, pushed; no landing, no release, no whole selftest, no further agents.
Screens: the dialog of "Suggest to the playbook's maintainers…" on the page Rules, all states of the mockup.
Sizes: phone (390 wide) and desktop, dark; Linux and Windows, Chromium.
Base: 7307b3a
Start from: web/index.html `#suggest`; web/app.js `openSuggest`, `suggestStop`, `openPbSync`, `ask`, `keepFocus`; web/app.css (the dialogs); server/suggest.ts, server/outgoing.ts; the uicheck and tour parts that name `suggest` (grep tools/ui-*.ts).

Log:
- 2026-12-31 design settled, mockup made; the server side goes first.
- Server side built: `server/outgoing.ts`, `server/suggest.ts`, `dropTaken` in `server/playbook.ts`, `POST /api/playbook/suggest/check`; D145, D108 amended.
  Corrections to the Design: no throwaway index (the tree of HEAD exists already); `send` gets back one value, `seen`, over tree, base, name, address, target, copy and open suggestion, not tree and base alone; the leak guard's hook does not run on this push (it refuses a home folder and wording that the user may allow), its rules for secrets run in the search.
  Tested on Linux: `tools/suggest-test.ts` 35 of 35; phases suggest, rules, leak, r10, m6, ci-tools, project-gate, backup 271 of 271. 21 of 22 planted faults turned a check red; the other (own keys found by value) is caught a second time by the leak guard's rule.
  Read: GitHub REST 2022-11-28 (forks: `name`, `default_branch_only`; pulls: `head`), GitHub's page on noreply addresses, git-commit-tree (date format, `i18n.commitEncoding`). Unknown: a real fork and pull request, Windows.
- 2026-12-31 answer to the backend's Disagree: changed, `asked` is the mark of the finds that were shown, no longer `true`.
- 2026-12-31 The page built (D145 e): `#suggest`, the parts `outFinds`, `outFiles`, `outFile` in web/app.js; `tools/ui-check-suggest.ts` (part of uicheck), the tour's states renewed.
  Corrections to the Design: `asked` holds a list of marks, as the finds come in two answers (files: the preview; title and text: `check`); the picture a suggestion holds has a route of its own (`/suggest/file`), else it could not be seen before Send; Fix it on a find in the title or text alone leads to the place, as no session can change them; a Playbook sync that runs already is not told of the finds, the page says so.
  Tested on Linux: suggest-test 38 of 38; ui-check-suggest 20 of 20, twice; phases suggest, rules, leak, r10, m6, ci-tools, fix, project-gate 279 of 279; the tour's pictures of this dialog. Four planted faults each turned their check red; on the old page the first seven checks failed (the run was ended there). No library or outside API is new.
  Unknown: Windows, a real phone, the real GitHub, a real session behind Fix it, the whole uicheck and the whole tour with its coverage.
- Next: review, ux on the pictures, QA; then the landing.
