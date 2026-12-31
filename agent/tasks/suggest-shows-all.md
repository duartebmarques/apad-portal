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
- `POST /api/playbook/suggest/check {title, body}`: the finds in these two alone, while they are typed. `send` searches again: a key refuses (409, with the finds); other finds need `asked: true`.
- Sending: the commit alone goes to the fork's branch. The pull request takes title and text. An earlier open suggestion is replaced; the answer says so (`replaces`), as the earlier one stays readable on GitHub.
- Taken: after a fetch, when merging the upstream with HEAD gives exactly the upstream's tree, the local commits are contained: the branch goes to the upstream, the old tip stays under `refs/apad/taken/<UTC time>`; only on a clean tree and never under an open playbook session (as `autoUpdate` already asks).
- Tests: tools for D108 that exist, extended: pushed objects against the preview; no earlier message, address or time zone in any of them; a line put in and taken out again never leaves; each kind of find, the key's refusal, the one question; taken as another commit; Windows line ends; a file name with spaces and non-ASCII letters; a binary file.

Step: the server side of the Design with its tests and docs/spec/D145.md (its line in docs/SPEC.md, D108 amended), nothing in web/. Each coherent part a `wip:` commit on feat/suggest-shows-all, pushed; no landing, no release, no whole selftest, no further agents. Another landing's tests run on this computer: a red is saved and run once more.
Base: 83c5227
Start from: server/suggest.ts; server/main.ts (`/api/playbook/suggest`, `scanPlaybook`, `startJob`); server/playbook.ts (`autoUpdate`, `combine`); server/redact.ts; server/github.ts (`whoami`); server/integrate.ts (`gitEnv`); the tests that name D108 (grep); docs/spec/D108.md.

Log:
- 2026-12-31 design settled, mockup made; the server side goes first.
- Server side built: `server/outgoing.ts`, `server/suggest.ts`, `dropTaken` in `server/playbook.ts`, `POST /api/playbook/suggest/check`; D145, D108 amended.
  Corrections to the Design: no throwaway index (the tree of HEAD exists already); `send` gets back one value, `seen`, over tree, base, name, address, target, copy and open suggestion, not tree and base alone; the leak guard's hook does not run on this push (it refuses a home folder and wording that the user may allow), its rules for secrets run in the search.
  Tested on Linux: `tools/suggest-test.ts` 35 of 35; phases suggest, rules, leak, r10, m6, ci-tools, project-gate, backup 271 of 271. 21 of 22 planted faults turned a check red; the other (own keys found by value) is caught a second time by the leak guard's rule.
  Read: GitHub REST 2022-11-28 (forks: `name`, `default_branch_only`; pulls: `head`), GitHub's page on noreply addresses, git-commit-tree (date format, `i18n.commitEncoding`). Unknown: a real fork and pull request, Windows.
- Next: the page. Until then the old dialog's Send is refused (it sends no `seen`), and the tour's pictures `suggest-sent` and `suggest-open` fail.
