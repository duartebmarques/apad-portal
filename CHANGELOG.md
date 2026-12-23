# Changelog
What changed for people who use APAD, newest version first; earlier versions are on this repository's Releases page.

## APAD 2026-12-26
A deleted private note is now always deleted on GitHub in the same sync.

### Fixed
- **A deleted private note could stay on GitHub for one more sync.** When a folder in a project's notes had become a note of the same name and another note was deleted before the next sync, that deletion was not sent, while the project showed as in sync. The next sync sent it. Both now go in one sync.
- **Leaving out a folder of notes that were already sent stopped the project's sync.** Listing such a folder in the `.gitignore` of a project's notes ended every later sync of that project with a message from git. The project now goes on syncing: nothing more is sent from that folder, also not when you delete a file in it, and what was sent before stays on GitHub. The project's row on the Private notes page says how many files this concerns. To delete them everywhere, take the folder off the list, delete them and sync.
- **A link in place of a folder of notes stopped the project's sync, or sent deletions.** When you moved such a folder elsewhere and left a link to it, the project stopped syncing, or, when nothing was behind the link any more, its notes were deleted on GitHub. A link is now left out: nothing behind it is read or sent, the project goes on syncing, and what was sent before stays on GitHub.
- **A project's own git settings could still start a program in rare cases.** APAD switches off every program that a project's git settings name before it uses git there. It missed settings kept in a second file when the path to that file named a user (`~name/…`), went through a link and back, or had a doubled slash after `~`. These are now found, or APAD does not use git in that project.
- **A change on another device to notes that this device leaves out stopped the project's sync.** When you had listed a folder in the `.gitignore` of a project's notes, or put a link in its place, and another device changed a note in it, nothing of that project synced any more. That change now stays on GitHub, your files here are not touched, and the rest syncs.

### After updating
- Nothing to do.

## APAD 2026-12-25
Private notes need one yes, and then they work by themselves for every project; if you already had them on, this update also sends the notes of projects you had not said yes to, so to keep one out, stop it or turn private notes off before you update.

### Changed
- **Private notes: one yes covers every project.** Turning private notes on, once on each device, is the only yes. Every project with notes syncs by itself, now and later, and a project you rename or move on GitHub keeps its notes and keeps syncing, with no question.
- **If private notes were already on, more is sent after this update.** The notes of projects you had not said yes to are sent too: to keep one out, stop it or turn private notes off before you update. Every project with notes then syncs by itself, without a further question. You can stop a project (Stop syncing) and start it again (Sync again), in its row in APAD menu → Private notes. A project you had already stopped stays stopped.
- **A note changed on two devices is kept as two files.** The note keeps its name with the version already on GitHub, and this device's version is saved beside it under the device's name, for example "next-steps (from Desk).md". Both versions stay in the history, nothing waits for a choice, and the sync goes on. Nothing on the page tells you this happened: a Claude session working in that project is told to join the two; you can also look for "(from" in the names.
- **The Private notes page shows a state, not things to answer.** One line says how things stand. The projects sit in a folded list. Files that are not sent are given by reason, with a count and at most three names.
- **Removed:** the question per project when private notes start for it, the question when a project's address changes, and the view that compared two versions of a note and let you choose one, the other or both, with Undo.

### After updating
- Nothing to do for projects that already sync. To stop one, use Stop syncing in its row on the Private notes page.
- A note that was still waiting for your choice is kept as two files at the next sync. If it was deleted on one device and changed on the other, the changed note stays.
- If the GitHub sign-in changed since you said yes to your projects, private notes are off after the update: turn them on again, once.

## APAD 2026-12-24
Your projects' private notes can be the same on all your devices, session names can be read in full on a phone, and Esc works again in Git Bash programs on Windows 11.

### Added
- **Private notes, the same on all your devices** (APAD menu → Private notes, off until you turn it on). Each project's working notes, in its folder `agent/private`, are kept in a private GitHub repository of your own and brought to your other devices, by themselves or when you press Sync now. APAD asks once for each project on each device, and sends nothing of a project before your yes; you can take it back at any time.
- When the same note was changed on two devices, both versions stay until you choose: one, the other or both, side by side, with Undo.
- While private notes are on, the Claude sessions you start are told to keep a project's working notes in that folder, which never gets into the project itself. Notes that look like they hold a password or key are not sent.

### Fixed
- **Names on a phone's start page.** The name of a closed session was cut off beside its two buttons; it now stands on its own line, with the buttons below.
- **On Windows, stopping something in APAD could end another program.** On a busy computer, Windows can give the number of a program that has just ended to a new one; when APAD closed a session or ended a program that hung, it could then end that new one. It now makes sure it is still the same program.
- On Windows 11 (24H2), Esc works again in a session whose command is a Git Bash program after the terminal changed its size.
- **Private notes:** a note with square brackets in its name could take another note along when it was sent, also one that is held back because it looks like it holds a password. Names are now taken exactly as they are.

### After updating
- Nothing to do.

## APAD 2026-12-23
Clearer first steps, quicker updates of your projects' rules files, and an undo that says why it stopped.

### Added
- **The usage strip shows how far you are into the window**, for example "1h 45m of 5h", next to when it resets (with a Claude Code that tells it).
- **A clear first step.** A portal without projects offers one button, "Create your first project", with a quiet link for a project you already have.

### Changed
- **Updating a project's rules files, and undoing that, is quicker**, above all on a slow or busy Windows computer.
- Plain words: "projects folders" instead of "roots", "Remote Control" instead of "RC".

### Fixed
- **"Undo last update" that stops half-way tells you what is in the way.** When another program held a file of APAD, or the drive was full, going back to the previous version could stop without a word. APAD now shows a notice and says on its Update page what stopped it and what to do; it finishes the undo at its next start.
- **The "Get started" list shows up reliably.** When APAD finished looking at Claude Code just as the page opened, the list of what is still missing could stay away until something else changed.
- On a very busy computer APAD no longer drops a page's connection before the page has sent its first request.

### After updating
- Nothing to do.

## APAD 2026-12-22
Updates of your projects' rules files no longer get stuck after an interruption, above all on Windows.

### Fixed
- **A rules update that was interrupted goes on right away.** When APAD or the computer was stopped in the middle of such an update, the project could stay "waiting" for up to three minutes, although nothing was running any more. APAD now recognises that and finishes the update, or puts the files back.
- An interrupted rules update no longer leaves a stray temporary file (its name ends in `.tmp`) in your project.

### After updating
- Nothing to do.

## APAD 2026-12-21
Code review works again on a portable APAD that signs in with its own token.

### Fixed
- **Code review works on a portable APAD.** When APAD signs in with the token in its settings (no Claude sign-in saved on the computer), the review Claude runs during project work could not sign in; it now uses APAD's token.

### After updating
- Nothing to do.

## APAD 2026-12-20
APAD keeps the rules files of your projects up to date by itself, can report its own faults to its developer when you allow it, and says plainly how an update ended.

### Added
- **Your projects' rules files stay up to date by themselves.** When APAD brings newer shared rules, it updates the copies of them in each project set up with the playbook. It writes only what you have not changed, keeps a backup, and in a Git project makes one commit of just those files. A line or file you edited is never overwritten: the project's row says *needs your choice*, and *Choose…* shows both texts. The result names every file, and *Undo* puts them back.
- APAD waits with such an update while you have unsaved changes in those files or Claude is in the middle of an answer. You can switch automatic updating off on the Playbook page of the APAD menu and use *Update rules* yourself.
- **Android's Linux terminal: no more questions about ports.** APAD menu → This computer → *Stop the questions* makes Android ask only about APAD's own page, not about every program that opens a port. It is off until you turn it on; *Allow the questions again* undoes it.
- **Problem reports, off until you turn them on.** When APAD keeps failing the same way, it can open a public report on GitHub so its developer can fix it. Turn it on in APAD menu → Problem reports, then choose *Ask me each time* (the default: you see each report and send it with a click), *Send automatically*, or *Not now*. Even in automatic mode, the first report is shown to you before it goes. Only an unchanged copy of a published release sends reports.
- A report holds the versions of APAD, of the program it runs on and of Claude Code, your kind of system, the kind of error with its message (cut down to APAD's own words), the place in APAD's own program where it happened, and roughly how often and since when. It never holds your files, folder, project, user or machine names, sessions or secrets. *Show what a report would hold* shows the title and text of any report before it goes; the text is in English.
- A report is a public GitHub issue under your GitHub name. Anyone can read it; you can edit it but not delete it. A problem that touches security goes to the developer privately instead, and only when you choose Send. Sending uses a GitHub sign-in that may open issues. Without one, *Open on GitHub* opens the form already filled in and you submit it yourself. Without a GitHub account, nothing is sent and the report stays on this computer.
- The Problem reports page in the APAD menu lists each problem with its state in plain words, and a Sent list with a link to each of your reports. *Stop reporting* stops everything and removes the reports waiting to be sent; issues already sent stay on GitHub.
- When a problem you reported is fixed in a newer version, its row says so and offers *Update*.

### Changed
- New colours: one dark theme with a new palette. Button outlines are easier to see, and lime is kept for the brand and for status.
- The result of an update comes first on the page and stays until you answer it: done, undone, or not updated. If it did not go in, APAD names the version that still runs, the reason (a folder your user may not change, or a file another program is using; on Windows usually with the program's name) and one thing to do, with *Retry*. It also tells you how many sessions were paused and how many you can resume.
- Before an update, APAD names the version and tells you when it is older than yours or the one you already have. If another version was made ready meanwhile, it says so and changes nothing until you choose.

### Fixed
- On a slow computer the Health page could end in a lost connection although the check was still running. It now gets its answer.
- An update that was cut off, for example by a power cut or by closing APAD too early, is put right at the next start, and the page no longer says *busy* when nothing is under way.
- After an update, APAD no longer offers the version it has just installed as ready to update again.
- An update cut off before it finishes keeps its downloaded copy, so *Retry* puts it in without downloading again.
- *Undo last update* says which version comes back and that APAD restarts again.
- When you come back to a session, its terminal redraws at the right size, also when the program in it is busy at that moment.
- On Windows, a session whose command is a Git Bash program no longer loses the first key you type after the terminal changes its size. Claude Code itself was not affected.

### After updating
- Projects set up with an older playbook get their rules files updated at the first start, as described above. To decide yourself, switch automatic updating off on the Playbook page.
- Problem reports stay off until you turn them on in APAD menu → Problem reports.

## APAD 2026-12-13
APAD now keeps your own copy of the pages Claude publishes, and reminds Claude to note where it stopped before a usage limit.

### Added
- Artifacts: when Claude publishes a claude.ai page or exports a Claude Doc in an APAD session, APAD keeps a copy on this computer and, once you have saved a GitHub token, also in your private GitHub repository `apad-private-notes`. APAD menu → Artifacts lists the copies, opens each one in APAD and links to it on GitHub; each copy says whether GitHub has it yet.
- When your plan's 5-hour or weekly usage reaches 85 % (and again at 95 %), Claude is told once to write down where it stopped and save its work, so the session can go on after the reset.

### Fixed
- Share APAD → Make the copy works again; it stopped with an error message.
- Windows: the usage strip and the done sound work again. They had stopped with the message "cannot execute binary file" if you used the same APAD folder on Linux and Windows.
- The usage strip shows your plan's limits again with the newest Claude Code (it said it could not read Claude Code's answer).
- Bring up to date now also updates a project's shared rules (its playbook), so the next check no longer says they are behind.

### After updating
- Nothing is required. To have artifact copies sent to GitHub as well, save a GitHub token in APAD menu → Sign-in & secrets; that page names the rights the token needs. Without one, the copies stay on this computer.
