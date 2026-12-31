# Changelog
What changed for people who use APAD, newest version first; earlier versions are on this repository's Releases page.

## APAD 1.8.2 (2026-12-31 12:59 UTC)
A problem report you open while the list is still loading now stays as it is.

### Fixed
- **Problem reports:** a report you open while the list is still loading stays as it is, and the keyboard keeps its place in the list.
- **An empty page:** when the network changes while APAD's page is loading, the page now loads itself again instead of staying empty.
- **Updates on Windows:** when an update brings a new version of the program APAD runs on, it is now put in place also while a virus scanner, for example, holds the file for a moment. Before, APAD could stay on the old one until a later start.

### After updating
Nothing to do.

## APAD 1.8.1 (2026-12-28 14:32 UTC)
A report about APAD is now posted only after you have seen it and pressed the button for it.

### Changed
- **Problem reports:** the choice *Send automatically* is gone. APAD shows you each report first, and posts nothing by itself.

### After updating
If you had chosen *Send automatically*, problem reports stay on, and APAD now asks you before each one.

## APAD 1.8.0 (2026-12-28 12:51 UTC)
Where APAD names a problem, one press now solves it, and reporting a problem with APAD is as easy as saying so.

### Added
- **Fix it:** a button beside each problem APAD finds in your projects, notes, private copies and settings. It opens a session that already knows what is wrong and solves it with you. Nothing is lost without your yes.
- **Report a problem with APAD:** tell any session in your own words, or choose *Report a problem* under *Problem reports*. APAD shows you every word, where it goes and under which name. It is posted only when you press the button there; a yes in the chat does not count.
- **Reports of what hangs:** when APAD gets stuck or waits without end, it notes what it was doing, so that the cause can be found. The note holds only names from APAD's own list, nothing of yours.
- **When APAD does not answer:** the page says so, and a double-click on APAD offers to restart it.

### Changed
- **Problems look the same everywhere:** what is wrong in plain words first, the details one press away.
- **Posting to APAD's page on GitHub:** sessions are kept from doing it themselves. This stops mistakes and shortcuts, not a program made to deceive under your own account.

### Fixed
- **Renamed or copied APAD folder:** the page also loads after you rename the folder while APAD runs, and a copied folder starts at the first double-click.
- **Notes changed on two devices:** a session deletes the second version only when nothing in it would be lost, or when you say so.

### After updating
If problem reports are on, APAD asks you once to agree to the new text on what a report can hold.

## APAD 1.7.0 (2026-12-27 23:29 UTC)
Before it finishes, a session now checks for servers it left running.

### Added
- **Forgotten servers:** a session may start a program that keeps running in the background, such as a test website. Before it finishes, it now checks once for those it left, and stops them or tells you why they stay.
- **From earlier sessions too:** a leftover server that nothing uses is stopped if it starts again by itself when needed. For any other, the session tells you and suggests stopping it.
- **On Windows** this so far covers only the server of adb, the Android tool.

### Changed
- **Your projects:** those that use APAD's rules get this with their next rules update. *Undo* on the page *Rules* takes back that whole update.

### Fixed
- **Finished notice and sound:** they come only when the session has really finished, not when a check sends it back to work.

### After updating
Nothing to do.

## APAD 1.6.0 (2026-12-27 05:52 UTC)
Each project has a page of its own, and APAD's names for things are simpler.

### Added
- **Project page:** press a project in the side panel to see its sessions, *To do*, *Done* and *History*.
- **Start**, on something to do, opens a session that says what it will do and waits for your yes.

### Changed
- **New session** comes first on a project's page: going on with an old session uses more of your limit.
- **Simpler names:** *Claude is working* is now *APAD is working*, *Rules for Claude* is *Rules*, and *Claude's memory* is *Project memory*. What they do is the same.

### Fixed
- **APAD menu:** *Private notes* no longer shows up or goes away wrongly when you open the menu twice in a row.
- **New sessions:** one you just started no longer disappears from the side panel for a moment.

### After updating
Nothing to do.

## APAD 1.5.1 (2026-12-27 04:05 UTC)
Warnings about other sessions come only when somebody else really works in your project.

### Changed
- **Update page:** each version shows the time it came out, not only the day.

### Fixed
- **Other sessions:** the note that another session works in your project no longer appears for helpers that one of your own sessions started.
- **Your open sessions:** a project now lists them calmly, with *Open it*, and no longer as a warning.
- **Background tasks:** a session whose background tasks still run stays under *Claude is working* and says so.

### After updating
Nothing to do.

## APAD 1.5.0 (2026-12-27 02:26 UTC)
A private note that cannot be sent no longer leaves you stuck.

### Added
- **Fix it:** when a private note cannot be sent, for example because it is too large, press *Fix it* under *Private notes*. A new session in that project solves it and asks you before anything could be lost.

### After updating
Nothing to do.

## APAD 1.4.2 (2026-12-26 22:49 UTC)
New colours: dark blue in place of dark green and brown.

### Changed
- **New colours:** the page is dark blue, and what waits for you or failed has a clear amber or red edge.

### After updating
Nothing to do.

## APAD 1.4.1 (2026-12-26 20:35 UTC)
The side panel shows what is open first, then all your projects, then past sessions.

### Changed
- **Past sessions moved:** sessions that ended are now under *History*, below your projects. Press it when you need one again.
- **Simpler start page:** its button opens the project you used last, instead of continuing the old conversation. A new session uses less of your plan.
- **New names:** *Also open* is now *Open sessions*, *Stopped* is *History*.

### Fixed
- **Fixed project list:** a project with sessions was missing from it. Every project is now under *Projects*, the last used first.

### After updating
Nothing to do.

## APAD 1.4.0 (2026-12-26 18:21 UTC)
A new look: the side panel shows what needs you first, the menu moved, and three pages have new names.

### Added
- **Start page:** with no session open, it shows what needs you or where you were last.
- **Claude's memory sync:** with *Private notes* on, what Claude remembers about each project is copied to your private GitHub repository and your other devices. You are told 15 minutes before and can choose *Leave it out*. APAD holds back passwords, but cannot recognise every one.

### Changed
- **Menu moved:** it is now at the bottom of the side panel. Pages you need less are under *More*.
- **Git and Remote Control moved:** they are behind the dots at the top right.
- **Phone buttons moved:** attaching files and the row of keys are behind the dots at the top.
- **New names:** *Playbook* is now *Rules for Claude*, *Health* is *Check APAD*, *Artifacts* is *Published pages*.
- **Improved side panel:** what needs you is at the top, with Claude's question in full.
- **Simpler session actions:** the dots beside a session rename or end it. You can continue an ended session later.
- **Improved usage view:** the limit you are closest to is at the bottom of the side panel. Press it for all limits.
- **Improved rules updates:** see what the last update changed in each project, and take it back with *Undo*.
- **Improved New project:** it can also add a folder or GitHub link you already have.
- **New look:** green is your next step, amber waits for you, red did not work.

### Fixed
- **Fixed page reload:** after an update, other open pages kept the old version. This works from the next update on.
- **Fixed Undo:** it could take back a newer rules update than the one you were shown.
- **Fixed unfinished updates:** the notice now has *Restart APAD*, which brings the previous version back.
- **Also:** smaller fixes.

### After updating
Reload other open APAD pages once. If you use *Private notes*, update APAD on each device.

## APAD 1.3.0 (2026-12-26 03:36 UTC)
A session now says "finished" only when Claude really is, and with private notes on, the Work page shows your tasks from all your devices.

### Added
- **Your tasks, from all your devices.** With private notes on, the steps Claude took on one device show on the others after their next sync, each task as one way. A step that ran or is running elsewhere says so, for example *on Laptop*; if there is no recent sign of it, the page says that this device has not heard how it ended.
- **See what is new, and whether you are up to date.** APAD menu → Update shows whether you have the newest version, with one button for the next step, and the news of your version and earlier ones, also without a connection.

### Changed
- **"Finished" means finished.** While helpers that Claude started are still working, the session says *working* and the done sound waits, because Claude goes on by itself when they are done. With a team of agents the sound still comes each time Claude finishes replying.
- **Read it once, on any screen.** A result you have read on the computer is no longer marked as new on your phone, and the other way round.
- **Private notes now also copy the record of steps** of each project: task titles, which steps ran, how each ended, and one line on why. This includes projects without notes, which now appear in the list under *Private notes*. If private notes were already on, the start page tells you once, and no record is copied for 15 minutes unless you press *Sync now*. Steps recorded before your yes go along too, with their times and your devices' names. Stopping a project, or switching private notes off, stops sending and receiving its notes and its record together; the record has no switch of its own. What was already sent stays on GitHub until you delete it there.
- **Planned work is quicker to skim.** On the Work page a long plan shows only its first words; *See the whole list* has the rest.

### Fixed
- **The terminal stays in its place.** For a moment after a change of size its scrollbar could lie over the key bar or the usage numbers, and take a tap meant for them.
- **On Windows, the Update page no longer stays on "Updating APAD…"** after the new version has already started.
- **After an update that was cut off half-way, Restart APAD is now enough:** it puts the previous version back, without quitting and starting APAD.
- **A task's way shows its last checks too,** and a step no longer stays red after the problem is solved. This holds for work done from now on.
- **On Windows, pages Claude publishes are no longer left without their copy** when another program, such as a virus scanner, is in the way for a moment. APAD makes the copy as soon as it can, and says so if it cannot.
- **Project names on the start page are no longer cut off** when the session has a short name too.

### After updating
There is nothing to set up.
- **If you use private notes on several devices,** update APAD on each of them.
- **On Windows, if the page still says "Updating APAD…" after a few minutes** (this can happen one last time, because your old version runs the update), close it and open APAD again.

## APAD 1.2.0 (2026-12-25 08:55 UTC)
See at a glance what Claude is doing in each project and what waits for you, and keep your work safe with a single yes.

### Added
- **Work** shows what is planned, in progress and done in a project, with what waits for you on top and a button to answer it. Open it with *Work* beside the project in the list on the left, or in the project's dialog.
- **Follow a task on its way.** Where Claude's steps were recorded, choose a task and a small rocket flies from step to step: bigger clouds mean a step took longer, red ones that a problem was sent back to be fixed. Steps from before this update were not recorded, so earlier tasks show less.
- **"Keep my work safe?"** One question on the start page now covers private copies of projects that are only on this computer, private notes, copies of the pages Claude publishes, and safety checks that keep passwords and keys out of your projects' history. It lists only what you have not answered yet and says which GitHub account the copies go to; if you are not signed in to GitHub, your yes is kept until you are.
- **APAD menu → Keep my work safe** has a switch for each part, so you can change your mind at any time. Switching a part off leaves the copies already on GitHub where they are.

### Changed
- **Pages Claude publishes** are copied to GitHub only after your yes. If APAD already sent such copies from this computer, it goes on.
- **Each yes counts for one GitHub account**, now for private notes too. When another account is signed in, APAD sends nothing there until you agree; a yes for published pages sends all those kept on this computer, the earlier ones too.
- **On a phone**, the button for fresh usage numbers is back at the right of your limits, so the usage takes less room. It is there too when the usage is folded to one line.
- **Private notes** no longer ask you to name this computer first. It gets a name by itself, which you can change on the page *Private notes* under *Your devices*.
- **The switches for private copies and safety checks** (until now "guardrails") moved from Settings to *Keep my work safe*. *Reset settings* keeps your answers.
- **The next update of a project's rules files** also adds to that project's Claude Code settings, so that Claude is told which rules to read before a step and Work can show when a step ended. Your own entries stay, and *Undo* takes the new ones out again.

### Fixed
- **Health said "not installed" about a program you have**, for example on a busy computer. It now says that the program is slow to answer and offers *Check again*.
- **A question could close by itself**, or an opened list fold up again, on a slow computer.
- **APAD could stop by itself**, rarely, when you switched off private notes or stopped a project's notes while they were being sent. Nothing was lost, but APAD had to be started again.
- **"resume" stood beside sessions that were already running** and looked like a button. It is gone.
- **Hidden browser programs kept running** and used memory after a mockup was drawn for Penpot, on Linux with Chrome, Chromium, Brave or Edge from Flatpak. They now end with the drawing.

### After updating
There is nothing to set up. APAD may ask you up to two things on the start page:
- **"Keep my work safe?"**, if you have not answered every part yet. *Yes, keep it safe* switches on the parts it lists; *No thanks* leaves them off, and you can switch them on later in the APAD menu.
- **Which GitHub account your copies belong to**, if APAD cannot tell or another account is signed in now. Until you answer, the copies concerned wait.

## APAD 1.1.1 (2026-12-25 04:20 UTC)
If you use one GitHub account with APAD, there is nothing to do; if you saved the token of a second one, private copies may have gone there without your yes, and now APAD asks first.

### Fixed
- **Private copies of your projects, and of the pages Claude publishes, went to a second GitHub account** as soon as you saved its token in *Sign-in & secrets*. The notes of 1.1.0 said APAD would ask first; for a saved token it did not. Now the copies wait, and APAD names both accounts and asks. If you say yes to the second one, new project copies go there, and so do all copies of published pages kept on this computer, the earlier ones too. If you sign in with the first account again, the copies go on there by themselves.

### After updating
**Only if you had saved the token of a second GitHub account in APAD:** look in that account on GitHub for copies you do not want there: your projects, and the repository *apad-private-notes*, which holds the published pages. Delete those on GitHub, but keep *apad-private-notes* if you keep private notes in that account: they are in it too. Your projects on this computer stay as they are. Please look yourself: APAD cannot tell whether pages went to the wrong account, so it will not ask about them, and new pages go on going there while you stay signed in with that account.

**Everybody else:** nothing to do. APAD may ask once which account your project copies belong to. It does so when it cannot tell: no copy was made yet, copies are in more than one account, or another account is signed in now.

## APAD 1.1.0 (2026-12-24 15:12 UTC)
APAD is easier to read and quicker to act on: the start page shows which sessions wait for you, a problem comes with one button that solves it, and a phone has room for the session again.

### Added
- **Ask Claude to fix it.** When a project's test fails, or a key in its history holds back its private copy, one button opens a session there that starts with the request. Claude asks before it changes the history.
- **"2 sessions wait for you"** on the start page. Sessions that need your answer stand first, there and in the list on the left, then those that have finished.
- **A projects folder that is gone** is put right in one step: *Choose the folder…*, pick it, done.
- **One sign-in to GitHub for everything**, now also for private projects you add: APAD shows the code large, and one button copies it and opens GitHub. A token of your own still works (*Other ways*). When the sign-in becomes another account's, APAD sends nothing with it until you say so.

### Changed
- **Settings are short.** Each has a few words and one line of help. Switches and choices are saved as you change them; only texts have a Save button.
- **Health marks only what does not work.** What is optional is grey and no longer counts.
- **On a phone** the bar at the top is higher and shows the project and the session's name, and the usage can be folded to one line with the arrow beside it; that phone remembers it.
- **Sessions on the left** all read the same way: the project in bold with the session's name; what it is doing; time, context and cost. The start page uses the same order. Ended ones are folded into one line.
- **Settings has one place**: APAD menu → Settings. The second entry for it on the left is gone.
- A project names its branch only when it is not the main one.
- *Restart APAD* and *Stop APAD* always stay in view in the APAD menu.
- Plainer words: "this computer", "password for this page", "APAD is not answering".
- **On an Android phone, *Stop Android's questions* is gone:** with it on, the phone could be refused on APAD's page. This version turns it off by itself. If the phone is refused on APAD's page, open the Terminal app's settings, then Security, Port control, and switch on APAD's port (7717).
- The button *Choose in Claude Code…* is gone; the project's dialog lists its past conversations, and *Show older* brings all of them.

### Fixed
- **A session started with a first message** got it again at each *Resume*. It no longer does, older sessions included.
- **On Windows, sessions did not start when Claude Code was installed with npm.** Now they do, also with a start script of your own. Where Windows cannot start such a script, APAD says why and what to choose instead.
- An update that could not start because of a setting now names the setting instead of telling you to restart the computer.
- The page you see when you are signed out no longer sends you to a menu you cannot reach from there.
- Guardrails and private copies missed a web framework's `SECRET_KEY` written into the code. It is now refused like any other key.
- **Mockups in Penpot on a busy Windows computer** could stop with "Something went wrong" after the first one. They no longer do, and no hidden browser is left running.
- The line about its private copy could be missing in a project's dialog that was open before the project's first commit. It now appears by itself.

### After updating
Nothing to do. If you had *Stop Android's questions* on, Android's questions come back the next time you close and open its Terminal.

## APAD 1.0.0 (2026-12-24 03:19 UTC)
Your projects can now guard themselves against keys and broken code, mockups that Claude makes can appear in your Penpot by themselves, and an open APAD page costs your computer much less while nothing happens.

### Added
- **Guardrails for your projects, by themselves.** In each project you make with APAD, a commit with a key or a password in it is refused, and the main branch takes only code that passed the project's own test. Claude reads why and solves it; unfinished work is saved on another branch. A project's dialog says how that test stands, and a project whose test failed is marked in the project list. For the projects you already have, APAD asks once. A project with commit checks of its own is left alone, and one click in its dialog switches the guardrails of a project off (*Settings*: of all projects).
- **Your mockups in Penpot, by themselves.** Penpot is a free design tool. Save a token of your Penpot account once in APAD menu → Sign-in & secrets, and every mockup made in your projects appears there after Claude's turn, with texts and boxes you can change, each state at desktop and phone width. The next session learns what you changed. A new version never overwrites your changes: your version stays beside it under a name of its own. The project's dialog says how many mockups are there, with a link. Your own Penpot works too (Settings → More settings). Without a token nothing is sent. It needs Chrome, Chromium, Brave or Edge on this computer.
- A new project starts with a list of files that never belong in its history (installed packages, logs, `.env`), and on the branch `main`.

### Changed
- **An open page is quieter.** It used to look through all your projects every few seconds. Now it does so when you come back to it, when Claude finishes a turn and after what you do yourself; a change made elsewhere shows within about half a minute.
- **Long work goes on by itself.** Downloading an update, making a copy of APAD, sending a playbook suggestion and getting the newer playbook may take as long as they need. A page you open meanwhile shows that it runs, and then the result.
- **Versions have a number**, starting with 1.0.0: the higher number is always the newer version. *Health* in the APAD menu also says the day yours was made.
- **Private notes: a single note on the list of what to leave out is now left out**, as a listed folder is, also when it was sent before. What was sent stays on GitHub, and the Private notes page names the note.
- The log keeps its newest megabyte instead of growing for good.

### Fixed
- **Sessions no longer stand still while APAD makes a copy of itself** (Share APAD).
- **A server that never answers can no longer stop APAD's checks of the playbook** until the next restart.
- **Check for updates showed a new version in red** when its notes spoke of something that had failed.
- A project's dialog could show the line about the private copy of the project opened before it.
- On Windows, a virus scanner that held a file for a moment could cost a done sound or a session's state.

### After updating
Nothing to do.

## APAD 2026-12-27
Projects that exist only on this computer can now have private copies on GitHub that APAD keeps current by itself.

### Added
- **Private copies of your projects on GitHub, by themselves.** If you have projects whose history is only on this computer, APAD offers once to keep a private copy of each in your GitHub account. Say yes and there is nothing more to do: APAD makes the copies and sends new commits after each session's turn. Projects with a git server of their own are left alone. When something in a history looks like a key or a password file, that project waits for you, marked "not backed up" in the list of projects. A project's dialog shows how its copy stands and has a Stop; the switch for all is in APAD menu → Settings.

### Fixed
- A project that already has a history (git) was still offered one in its dialog, beside *Set it up*.

### After updating
Nothing to do.

## APAD 2026-12-26
You now see at a glance which session is working and which one waits for you, APAD waits for a slow start instead of giving up, and private notes sync with much less work.

### Added
- **See which session needs you.** The list of sessions now says what each one is doing: working, needs your permission, has a question for you, has a plan for you to approve, finished. The browser tab shows how many wait for you, for example "(2) APAD", and the short sound also plays when a session you are not looking at needs an answer.
- **Notifications, if you want them.** Choose "notify me" beside Sessions, or Settings, and this browser tells you when a session finishes or needs an answer while you are elsewhere; a click opens it. This needs Claude Code 2.1.335 or newer.

### Changed
- **Syncing private notes does much less work.** When nothing has changed, a sync starts at most a third of the programs it started before; this counts most with many projects on a slow computer.
- **The Private notes page says more exactly how things stand**: what is left out, why, and what you can do.

### Fixed
- **Starting on a slow computer or drive.** A double-click could say "APAD could not start" while APAD was still starting. It now waits up to 2 minutes, tells you that APAD is starting, and then opens your browser.
- **Restarting on a slow computer or drive** no longer leaves the browser on an error page. Every open APAD page says that APAD is restarting and comes back by itself.
- **A failed start says why**, when there is a reason to give, and what to do next. Passwords, keys and sign-in links that APAD recognizes are hidden there.
- **A link in place of a folder could delete its notes on GitHub**, and then on your other devices, when the place it led to was gone. Now nothing behind a link is read, sent or deleted. Earlier versions of deleted notes stay in the history of your notes repository on GitHub.
- **Leaving out a folder of notes that were already sent stopped the project's sync.** Now the rest syncs; what was sent stays on GitHub, and your files here are not touched.
- **Two rare slips with deleted notes:** one could stay on GitHub for one more sync, and on Linux deleting a note with an unreadable name could delete a note whose name looked the same.
- **Projects from someone else can no longer start their own programs through git.** APAD switches off the programs that a project names in its git settings before it looks into the project. It missed some that were written in unusual ways or stood in a repository inside the project; this took a project prepared that way. Such a program is now switched off, or APAD does not use git for that step and names the setting.
- **A session could be stopped with a long error message when it only looked up a web page.** The playbook's reminder to read its rules before starting a helper no longer counts that as one.
- **Your own git sign-in could be missed** in a project with sign-in settings of its own. APAD now takes yours exactly as git does.

### After updating
- Nothing to do, unless you had put a link in place of a folder of notes: then check that its notes are still there.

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
