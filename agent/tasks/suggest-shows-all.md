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

Base: 39357c2

## Step 1: what the search and the preview miss
Design: in `server/suggest.ts`, `server/outgoing.ts`, `server/redact.ts`, `server/main.ts`.
- First confirm: a key in a file name, with one new file alone (in the name, as a folder, in a rename), preview and then Send. It must be found, stand mostly hidden everywhere in the answer, and refuse the sending.
- A git setting of the user (`url.*.pushInsteadOf`, `insteadOf`) that leads the push to another repository than the one shown: refused with a plain sentence. One that only changes the way to the same repository (https to ssh) stays allowed.
- A file name that is not UTF-8 refuses the sending and is named as far as it can be shown.
- Keys of fixed form are found too: npm (`npm_`), Hugging Face (`hf_`), JWT, `Authorization: Basic`. `password=...` in general stays out (too many false finds).
- Two more finds: the git user name of this computer, and the home folder as Claude Code writes it (every other sign a dash).
- Text that is not UTF-8 is read and shown: UTF-16 by its byte order mark, else Windows-1252 when it holds no NUL. The answer names the encoding; the lines are searched. What holds a NUL otherwise stays no text.
- The answer says for a file that is not shown which of the two holds: no text, or too large. Names and private words are found across a no-break space, two spaces or a line end, and in the other Unicode form (NFC, NFD).
- `GIT_DIFF_OPTS` and the like in the environment have no effect; APAD's own looks at a repository take no lock (`GIT_OPTIONAL_LOCKS=0`).
- Title and text are no longer filled from commit subjects: both start empty, and an empty title refuses the sending with a sentence.
Done-when: every point has a check in `tools/suggest-test.ts` that was red before the change; the preview still equals what is pushed, object by object.
Start from: server/suggest.ts; server/outgoing.ts; server/redact.ts; tools/suggest-test.ts

## Step 2: the dialog after its first judgement
Design: in `web/app.js` (`openSuggest`, `outFinds`, `outFiles`, `outFile`), `web/app.css`, `web/index.html`, on the answers of step 1.
- The question before sending: "Go back" stands where "Send..." was, "Send as it is" elsewhere, and a press within a moment after the change does nothing.
- One status box on top at a time; an earlier suggestion that is replaced, and the result of the search, are one line each.
- No answer, half done: the links to GitHub (the suggestions, the copy) stand in the box, with how to remove the copy. An error says whether something was sent, and what to do.
- Sending: shown at the top with a moving sign, fields greyed, and said beside Close that closing does not stop it.
- The red box holds the key alone; other finds stand in their own box below.
- In a file: the found word is marked, the explanation stands once, "Next place (n of m)" leads on. Rows of the finds show the text of their line; a long list is cut with "show all".
- Files that could not be searched are all named, each leads to its view; too large is called too large, with what to do.
- Title and text start empty with a hint of what to write; Send says what is missing. The sentence that title and text are changed here, not by Fix it, comes back.
- Small: "its 1 line taken out"; a mark "read" apart from the counts; a changed preview names the files that changed; space under the back link; the title stays in view; a short fixed mask for a key.
- Fix it while a Playbook sync runs already: hand that session the places, if APAD has a way to send to a running session without typing into what the user writes; otherwise the note stays and names the places to copy.
Done-when: each point has a check in `tools/ui-check-suggest.ts` or a picture in the tour, on phone and desktop; the check of the note on the first Fix it turns red on its planted fault.
Screens: the dialog of "Suggest to the playbook's maintainers..." on the page Rules, every state, also a removed, a renamed and a two-sided changed file, a find in the title, finds while typing, a large picture.
Sizes: phone (390 wide) and desktop, dark; Linux and Windows, Chromium.
Start from: web/app.js `openSuggest`; web/app.css (the dialogs); tools/ui-check-suggest.ts; the tour parts that name `suggest` in tools/ui-tour.ts

## Step 3: no key leaves in any file, and no find is missed for its form
Design: `server/suggest.ts`, `server/outgoing.ts`, `server/playbook.ts`, `server/main.ts`.
- The bytes of every file that is not shown as text are searched for key forms too: as single bytes and as UTF-16 both ways, whatever its size up to the limit. A find refuses the sending, and is named by its file. The same bytes are searched for the other finds (addresses, folders, names, private words) where they are readable; those ask, as in a text.
- Whether a file is text is decided by its new side: one that was no text and is now text is shown and searched as new. The old side's size never stops the sending.
- An e-mail address is found after any sign that cannot be a part of it: quotes of both kinds, a dash, a dot, brackets.
- A private key is hidden whole on one line too (`\n` written as two signs).
- Every place where a value found as a key stands is a place of that find, in files, names, title and text.
- A Playbook sync that starts while the page's press is under way gets the marked places, or the answer says that it did not.
- Files are read one after another within one limit for all, not all at once. A branch that cannot be moved to a taken suggestion adds no further ref each time.
- Each file's answer says whether it was searched: as text, by its bytes, or not at all and why; "nothing found" can be said only of what was searched.
Done-when: each point has a check in `tools/suggest-test.ts` (or the test of its module) that is red without it; a table there holds each kind of find in each kind of file (UTF-8, Latin-1, UTF-16 with and without a mark, with a NUL, a picture's bytes), and each key cell refuses.
Start from: server/suggest.ts (text or not, `filesOf`); server/outgoing.ts (`search`, the address pattern); tools/suggest-test.ts

## Step 4: the page says what was searched, and each button says what it does
Design: `web/app.js`, `web/style.css`, `tools/ui-check-suggest.ts`, the tour's sample data; after step 3, on its answers.
- "Nothing found" stands only beside what was searched. Files that could not be read as text are named in every state; from three on as a number that leads to them, marked in the list. Their readable strings are shown in the file's view. A text too long to be searched shows no "nothing found".
- The question before sending stands out above the footer. The button that leaves keeps the place of Close; "Send as it is" is neither the largest nor where a habitual press lands. It confirms only the finds the question showed: a find that came after asks again.
- Each button names its result: "Fix in a session", "Show the place", "Save them in a session" with the unsaved files listed. Where a setting leads the sending elsewhere, the same way to a session is offered, and the fields are off.
- Half done: the link names the earlier suggestion by its date. What deleting the copy on GitHub does to an open suggestion is said before it is advised.
- Unknown: looking on GitHub is the main button, Try again the quiet one. A second page, or one reloaded during a sending, says that it is being sent and waits; it gives no advice to delete.
- A marked place is in view, also far to the right in a long line. The count stands outside the buttons ("Place 7 of 13"), with previous and next.
- Invisible signs in title, text and file names are shown as in contents, called "invisible character" in words; U+2800, U+3164, U+115F, U+180E and U+FE0F count as such.
- Said once: what was searched, the value of a find with one place, a file's facts, the account rows without a sign-in. Without a sign-in the top says that one is needed and that what was written stays, and it does stay.
- The message for a session that must be pasted is one sentence with Copy; the long part is folded.
- Too many files is its own sentence with the number and the limit.
- The tour's sample text holds the finds it names; no line on the phone begins with a comma. Of the low ones: S18 to S25.
Done-when: `tools/ui-check-suggest.ts` has a check for each point that is red without it; a picture of each changed state at 1280x800 and 390x844, among them all kinds of finds at once, the last place, the tour without a sign-in and an unreadable file's strings.
Start from: web/app.js (`sugSend`, `sugCheck`, `sugFinds`, `outText`, `outPath`); tools/ui-check-suggest.ts

## Step 5: the last gaps, in the server and on the page
Design: `server/suggest.ts`, `web/app.js`, `web/app.css`, their tests.
Server:
- The bytes of every file are searched for keys, whatever is shown, but for a file that is plain UTF-8 and was searched as text in full.
- The running sending and the 409 for a second one have a check in `tools/suggest-test.ts`. `too-many` carries how many files were searched and how many there are.
Page:
- A waiting page that loses APAD, or whose sending is not known any more, says that it does not know whether it was sent, with looking on GitHub first. Title and text are kept only when the check gave no reason against them.
- One sentence on what is public for good, the same in both states: "Everyone can read it then; you can withdraw it, but copies others made stay."
- The question is a part of the bottom bar, without a frame of its own, with only its own two buttons.
- After "Fix in a session" the note holds a button "Back to the suggestion", lies above the session's text, and title and text are kept. The message of the other page's sending ("It was sent") is the same view as after an own one.
- "What else is public" stands above the files. Of more than ten files the first ten are shown, then "Show all 38 files"; files with a place to check come first. Too many: no tick, "1000 of 1203 files searched, nothing found" with the real numbers.
- Where a box says it, "Nothing is sent yet" and the bar's line are left out. Half done and unknown: what happened and the next step; how to remove the copy is folded.
- An opened file's remark turns to plain text, its tick says "Opened" in one column. The name of a file with several places stands once. Amber is only for places to check; a picture is "picture".
- The marked place in a field is read well (contrast 4.5:1). "hidden character" in words with a button that takes them out; the code only in the file's view. U+FE0F directly after an emoji is none.
- From the moment of sending nothing asks to look at a file.
- In a file: with a key "Nothing is sent while this key is in the file."; "Fix in a session" stands there by its name; one stepper through places and changes; none with one file.
- The button for unsaved changes is "Save in a session". The low ones: D15 to D19, F5, F6.
Done-when: each server point has a check that is red without it; each page point one in `tools/ui-check-suggest.ts`; new pictures of the states that changed.
Start from: server/suggest.ts (`asText`, `filesOf`); web/app.js (`sugWait`, `sugList`, `sugCheck`, `OUT_UNSEEN`); tools/ui-check-suggest.ts

## Step 6: one rule for what was not searched as text, and no sending forgotten
Design: `server/outgoing.ts`, `server/suggest.ts`, `web/app.js`, D145, their tests. Simplify where a special case of steps 3 to 5 falls away.
Server:
- Only a file that is valid UTF-8 without a NUL counts as searched text. Every other file (UTF-16 and other encodings, a mixed file, a picture, an archive) is always part of the one question, with what was found in its bytes. Its bytes are searched for every kind of find, not for keys alone, as 8-bit text and as UTF-16 of both orders; a key found there still refuses.
- The value beside a name that says password, passwd, secret, token or api key (`password=`, `DB_PASSWORD:`, `"client_secret": "…"`, `export API_KEY=`, `sshpass -p`) is a find of its own kind: pointed out at its line and part of the question, not a refusal. Not for an empty or short value (under 8 signs), a placeholder (`<…>`, `…`, `***`, `xxx`), a variable (`$X`, `${X}`, `%X%`, `{{x}}`) or a plain word of a sentence. The rules of today's playbook give no such find, or a handful that are right.
- A search also runs on the text without its hidden signs; the find stands at the line where it is.
- Before the push APAD keeps, in the playbook clone's own git settings or beside its other state, that a sending began, and forgets it when the pull request stands. The preview says so (`half`: the files may be, or are, on the public copy without a suggestion), also after a restart.
- A failed push is answered with a reason in plain words; what git said is a detail apart, without paths of this computer, never cut in the middle of a word.
Page:
- With `half`, the dialog begins: "The last sending was not finished. Its files are on your public copy already, but the playbook has not been told. Send finishes it." and the way to delete the copy as it stands today; never "Nothing is sent yet.". The page Rules says it too.
- "Nothing found" is said as what it is: "Nothing found. A search can miss something, so read what is sent." The list of what was searched for names passwords too.
- A failure after a wait says what is so and what to do; "another page" only where it was another one; git's words under Details.
- After a sending no session says that the suggestion waits.
- A page that waited and whose files are not the ones that were sent shows no list of files, but the link to GitHub.
- U+034F, U+17B4, U+17B5, U+1D173 to U+1D17A and U+FFFC are shown by number like the other hidden signs.
Not now: what was sent readable later in APAD, and the place of the button for somebody who keeps no playbook (agent/ideas/BACKLOG.md, "Your suggestions").
Done-when: each point has a check that is red without it; the table of finds in `tools/suggest-test.ts` has the mixed UTF-16 file of even and odd length, a compressed text in a picture, and the password forms with their counter-examples; new pictures of the states that changed.
Start from: server/outgoing.ts (`readable`, `search`), server/suggest.ts, web/app.js (`sugWait`, `sugDone`, `sugFail`), tools/suggest-test.ts, tools/ui-check-suggest.ts, docs/spec/D145.md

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
- 2027-01-01 Step 1 built. Confirmed first: on the old code a key in a file's name was shown whole, not found, and sent.
  Corrections to the Design: the new key forms are in `keyRanges` alone (`holdsKey` decides like the playbook's `bin/gate`); the preview's `commits` is gone, so `openSuggest` in web/app.js fails until step 2 takes it out; a repository inside that a setting hides (`ignore = all`) was sent and not shown, now shown.
  Tested on Linux: `tools/suggest-test.ts` 60 of 60; on the old server code its new checks were red, all but the one that the same repository on another way stays allowed; phases suggest, rules, leak, r10, m6, ci-tools, project-gate, backup, fix, update, phase-m2m3, paths 479 of 479.
  Git's order of `insteadOf` and `pushInsteadOf`: observed with git 2.47.3, its documentation not read. Unknown: Windows, macOS, a real push by ssh, the real forms of npm and Hugging Face keys (from the findings, not their documentation).
- 2027-01-01 Step 2 built: the dialog of D145 (e), its checks and tour states; `findsTold` names too large files and Fix it is offered for them; a Playbook sync that runs gets the places by the note of `server/penpotnote.ts`, which its hook hands over with its next message.
  Corrections to the Design: "Fix it" stays beside the question, so that its place does not move; a running session whose hooks have not spoken yet is not told, the page gives the words to copy; "Searched for … nothing found" is one short line, the full list and its limits stand once, at the files.
  Tested on Linux: `tools/ui-check-suggest.ts` 26 of 26, twice on the last code but one and once on the last; `tools/ui-check-fix.ts`; `tools/suggest-test.ts` 60 of 60. Planted in a copy, each turned its check red: the note of an open session on the first Fix it, no pause after the buttons change, all places at once, a reason that stays at every place.
  Phases suggest, rules, leak, r10, m6, ci-tools, project-gate, fix, phase-m2m3, turns, penpot: 452 of 453; the one names this file, which was edited during the run.
  One run of `tools/suggest-test.ts` failed once in "the server gives the preview …" under load and passed three times after; its output was not kept whole, the cause is unknown.
  Unknown: Windows (its fonts too), a real phone, the real GitHub and the steps to delete a copy there, a real session that reads the note, the whole uicheck, the whole tour with its coverage.
- Next: review, ux on the pictures, QA; then the landing.
- 2027-01-01 answers to the objections so far:
  Answer: changed, title and text are not filled from the subjects of old commits; both start empty with a hint (the frontend's and the ux role's objection).
  Answer: changed, the ux role's high and medium findings are step 2, the QA's are step 1; the page gets a QA pass of its own, as the first one never opened it.
  Answer: kept as built, the new key forms stand in the search of what is sent only; the gate and the backups get them by a change of the playbook (agent/ideas/BACKLOG.md).
  Answer: changed, the sentence about a push that a setting leads elsewhere says what happens in plain words; the setting's name stands in brackets for whoever set the computer up.
  Answer: changed, each brief names a scratch folder of its own.
- 2027-01-01 found by a check that failed once in several runs: a git that did not answer was taken for "the playbook is not on GitHub". Only what git says counts as that now; the rest is an error. Why git did not answer then is not known (twelve runs after it green).
- 2027-01-01 review: 2 high, 4 medium, 6 low; the screens: 3 high, 14 medium.
  Answer: changed, a file that cannot be shown is searched by its bytes, and a key in it refuses the sending (step 3).
  Answer: changed, the project gets a review checklist of its own (agent/review/REVIEW_PROMPT.md).
- 2027-01-01 Step 3 built: `readable` and the search in `server/outgoing.ts`, `filesOf` and `wordFinds` in `server/suggest.ts`, `dropTaken`, `openSync`; D145 (b), (c), (e), (f), (g).
  Corrections to the Design: a file without text whose bytes are the public version's is not searched (`public`), as a line that stays is not; finds in bytes other than keys need a run long enough to be no chance; the limit for all files is 50 MB; `unsearched` now names only what was not searched at all.
  Changed answers, for the page: each file has `searched`, a changed one may have `before`; a place may have `bytes: true` (line 0, not the name); `check` may name places in files.
  Added after the black-box pass: `strings` and `more` of a file without text; the find `unread`; the stop `too-many` with `count` and `most`; the secret half of an AWS key beside its name.
  Tested on Linux: `tools/suggest-test.ts` 80 of 80; on the old server code each new check was red. No library or outside API is new; the names and the length of an AWS secret are from the finding, its documentation was not read.
  Phases suggest, rules, leak, m6, ci-tools, project-gate, fix, phase-m2m3, penpot: 399 of 400, the one named two folders that the check of the sync left behind; mended, then suggest, phase-m2m3, m6, penpot, ci-tools, leak 272 of 272. `tools/ui-check-suggest.ts`: one check red, the sentence "Not searched, as it is no text", which step 4 changes.
  Unknown: Windows; the page on these answers.
- 2027-01-01 hands-on test: 2 high (both the review's first one), 6 medium. Added to step 3: readable strings of a file that is no text, such a file is part of the one question unless it is a picture, `too-many` as a stop of its own, an AWS secret beside its name.
  Answer: changed, a file that APAD cannot show as text no longer leaves on a side line alone (steps 3 and 4).
  Answer: changed, deleting the copy is advised only with what it does to an open suggestion (step 4).
  Answer: changed, step 4's evidence has pictures of the page Rules while a suggestion is open, after it was declined and after it was taken.
  Answer: changed, all files that are neither text nor a picture are one row of the question, which opens to their list (step 4).
  Answer: changed, "Save it" is not offered for a file in which a key was found; the page names the key's kind and what to do (step 4).
- 2027-01-01 Step 4 built: the page in web/app.js and web/app.css, its checks, the tour's states; D145 (b), (e).
  Added to the server, each with a check in `tools/suggest-test.ts`: `picture` of a file without text, `unsaved` (the names of what is not saved), a stop `elsewhere` that a session can solve, which is told of the setting. `GET /api/playbook/suggest` names a sending that runs (`sending`), a second one is refused with it; that is checked through the page alone.
  Corrections to the Design: the styles are in web/app.css; a title and text that hold a key are not kept over a reload; the question stands in a box above the footer.
  Tested on Linux: `tools/suggest-test.ts` 82 of 82; `tools/ui-check-suggest.ts` 36 of 36; `tools/ui-check-fix.ts` 39 of 39, after its words for unsaved work were renewed; phases suggest, rules, leak, r10, m6, ci-tools, project-gate, fix, phase-m2m3, penpot 425 of 425, before the last edits of the two page checks.
  Planted in a copy, in two rounds of several faults: 21 of the 36 checks were red, a few of them only as the consequence of another. Checks whose change is their expected words alone were not planted one by one; the one of the page Rules was red only by its own faults (it read too small a part, and it did not wait for APAD's new look), both mended.
  The tour used the computer's own sign-in to GitHub, so its picture without one showed the signed-in state; it has none now, and its stand-in refuses a push without a sign-in.
  Read: GitHub's pages "Deleting a repository" and "What happens to forks when a repository is deleted or changes visibility". Unknown: what GitHub does to an open suggestion when the copy is deleted (not in these pages; the page says "can also close").
  Unknown: Windows, a real phone, the real GitHub, a real session behind the buttons, the whole uicheck, the whole tour with its coverage.
  Answer: changed, U+FE0F directly after an emoji is a normal part of it and gets no note (with what the next review finds).
  Answer: changed, the bytes are searched whatever is shown (step 5).
  Answer: open, what became of a suggestion gets a part of its own on the page Rules, "Your suggestions", as the next task (agent/ideas/BACKLOG.md); with it the picture of an answered one.
- 2027-01-01 Step 5 built: `server/outgoing.ts`, `server/suggest.ts`, `web/app.js`, `web/app.css`, their two checks, the tour's states; D145 (b), (c), (e).
  Corrections to the Design: the answer of a sending carries `title`, `body` and `tree`, so that a page that waited shows what was sent; `elsewhere` has its git words apart (`detail`), folded under Details; the yes for the marked places holds for Try again; a page that waited and has no title and text of its own says that they are to be written again, not that they are still there.
  A key in bytes that are no UTF-8 is not named a second time where a line of the same file shows it.
  Tested on Linux: `tools/suggest-test.ts` 86 of 86; `tools/ui-check-suggest.ts` 39 of 39; phases suggest, rules, leak, r10, m6, ci-tools, project-gate, fix, phase-m2m3, penpot 429 of 429; `tools/ui-check-fix.ts` 39 of 39; the tour's pictures of this dialog.
  Red without it: the new server checks on the old server code or with the part taken out. On the page 19 faults planted in a copy, in two rounds: 20 of the 39 checks red, each fault with the check of its point; some checks were red only as the consequence of another. Not planted one by one: points that are new expected words or places alone (the order of the parts, one sentence for both states, the low ones). One fault, the colours of a marked place in a field, left its check green: it read a transparent ground as black; mended, then red.
  The note above the session lay over its text on a wide window: its rule stood in the cascade layer `place`, where the rule for wide windows wins. Found by its own check.
  No library or outside API is new. Unknown: Windows, a real phone, the real GitHub, a real session behind the buttons, the whole uicheck, the whole tour with its coverage.
  Answer: kept, a page that only waited for another page's sending does not show that page's title and text: the other page still holds them.
  Answer: changed, a value beside a password's name is pointed out, and a file that is no plain text is always asked about; a search that can miss something says so (step 6).
- 2027-01-01 Step 6 built: `server/outgoing.ts`, `server/suggest.ts`, `web/app.js`, their two checks, the tour's states; D145 (b), (c), (e), (g).
  Taken out: the reading of UTF-16 and Windows-1252 as lines with `encoding`, the second search of such a file for keys alone, the line of its own for pictures.
  Corrections to the Design: a text in another encoding than UTF-8 is no longer shown line by line, only as what reads as text in it; what the bytes of its public version have already is no find; the value after "password is" counts too; a quoted value in a settings file stays a key, as the rules for keys know it there.
  `half` is asked of GitHub (the end of the copy's branch), so a copy that was deleted is no unfinished sending; while a sending runs there is none.
  A page that waited cannot know which page began the sending, so it speaks of no other one.
  The rules of the playbook give no find of the new kind (checked by `tools/suggest-test.ts`).
  Read: GitHub REST 2022-11-28, "Get a reference" (path, `object.sha`, 404 where it is not there). Its 409 is taken for an empty repository (inferred); the right a token needs for it is not said there: refused, the page says "may be".
  Unknown: Windows, a real phone, the real GitHub, the whole uicheck, the whole tour with its coverage.
