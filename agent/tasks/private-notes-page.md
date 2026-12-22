# Private notes in the portal (D101, phase 2)
State: building
Goal: everyone can keep the private notes of their projects the same on all their devices from the APAD menu, without a command.
Request: a page "Private notes" in the APAD menu, grouped by project: what needs the user first, then what syncs, then what is left out; settings of a project in its own row, no settings page.
Constraints:
- A project's notes leave the computer only after the user has said yes for that project, in words that name the project and where the notes go. A new project never takes part by itself; one without an answer is listed as such.
- The repository is private, always: checked before each sending; not private = nothing is sent, and the page says so.
- Both sides changed the same note: both versions are kept until the user keeps one, the other or both; nothing is ever lost.
- Devices are called by their set names: "this machine (Desk)", "on Pocket"; never only "this computer" or "your phone". The private notes hold an inventory of the user's devices.
- Works on Windows and Linux; no command in any text; phone and desktop; the developer command keeps working.
- No test depends on time or load (D128).
Done when:
- off, no sign-in, on, empty, needs a choice, GitHub not reachable, repository no longer private, 14 projects: each state can be reached and is shown in the tour;
- sync by hand and by itself (never, 5, 15 minutes, 1 hour) works between two devices in a test with a stand-in for GitHub;
- every text that means a device shows its name; a rename shows everywhere, also on the other device after its next sync;
- the consent is asked once per project and can be taken back; taking it back sends nothing more and keeps the notes on this computer;
- whole selftest, uicheck and tour pass on both systems.

## Log
- Design settled (below). Defaults taken: the yes is asked once per project on each device; projects without a git address stay left out with the reason; sessions are told to keep notes once private notes are on.
- Step 1 done (branch work/notes-engine). Differs from the design: the lock is a folder with its owner in it, not a file (a file can be seen before its owner is written, and not every file system has links); a sync fetches before it records (the other devices' ignore list must be known first); found besides: git replaces an ignored file with a received one without a word, now refused.
- Step 2 done (same branch). For step 3: `keepDevice` with the same name is the once-a-day "seen"; the caller passes the `.here` names of the attached folders as `was`; `onMachine`, `clashWords` and `suggestName` hold the wording. Not in step 1: `apad.notes-off`, ids of other hosts than GitHub, the project's ignore line (all step 3).
- Page contract (branch work/notes-page, `tools/ui-notes-states.ts` there and its Log): every POST answers the new state; 409 of `on` carries `sameAs`; times as ISO text; for "moved" the `id` changes whenever the address changes again.
- Five review points of steps 1 and 2 fixed, each with a check that failed before.
- Step 3 done (same branch), `available` false. Decided there: no skipping of unchanged projects (10,000 notes: about 5 s in the worker); a "moved" id is `<old>><new>`; an id of another host carries a hash of the address where joining could be read two ways; public, gone and taken wait for the user, a refused sign-in 1 hour or another token. For the page: `system` is `linux`, `windows`, `mac` or `other`.
- Five points of the deep review of steps 1 to 3 fixed, each with a check that failed before; the first (a note's name read as a pattern by git) is a commit of its own that also applies to `main`.
- Step 4 done (same branch), SPEC D101 (h). Decided there: after an undo of a choice already in the notes the project syncs on (the note stays as chosen), so the page's sentence "the project's other notes wait until then" is not true for it: `versions` says `again: true`; a file against a folder has no undo; a deletion's version id is ""; a choice is put into the notes at once, also without GitHub.
- Next: step 5's page against the real server (`again`), step 6, step 7.

## Design: Private notes in the portal (D101, phase 2)

### 0. Defects in today's code (step 1 fixes them first)
- D-a **A second device's own version wins unasked.** `init` attaches with `git reset` and keeps a differing local file, and "the next sync sends it": the other device's version is replaced without a choice. This breaks "both kept until chosen" (code reading).
- D-b **Notes recorded offline before the first contact never join.** The histories are unrelated, `git merge-tree` ends with code 128 [T], and `sync` reports any non-zero code as "the same note was changed" for ever. Code 1 = conflict; 128/129 = an error, or a git without `--write-tree`.
- D-c **`notes/main` can jam.** After a rejected push the local `main` stays ahead, and `merge --ff-only` then fails every time. Several devices writing there make it likely.
- D-d `sync` signs in with the GitHub CLI only (`signIn("")`), and the project folder and the APAD folder are one field (`Ctx.apad`).
- D-e `runGit` is synchronous. In the server, a round over 14 projects would freeze every terminal.

### 1. Where the notes live
**Choice: `<project>/agent/private/`, as today**, a git repository of its own on branch `p/<id>`.
- Why: sessions work in the project folder and can read it there; it is one engine and one layout with the developer command.
- Rejected: `PERSONAL/` (sessions are denied it); a folder beside the projects (outside the session's folder, breaks "self-contained"); a branch of the project (could be pushed with it).

**Out of the project's git**
- Before a yes APAD writes nothing. A session's first note comes with `agent/private/.gitignore` holding `*` (step 6): the project's git then shows nothing [T].
- That is not enough once the folder is a repository: the project's git lists it, and `git add -A` records it as an embedded repository [T].
- So the yes also allows one line, `/agent/private/`, in the project's local ignore list (`git rev-parse --git-path info/exclude`: never committed or pushed). It is skipped if `git check-ignore` already says ignored.
- Order: exclude line → `check-ignore` confirms → repository made → a `.gitignore` that is exactly `*` becomes `IGNORE`.
- Rejected: editing the project's `.gitignore` (a tracked user file).
- APAD writes no README in ordinary projects (today's names a command and a maintainer).

**"Has notes"** = `agent/private/` is a real folder (no link) with at least one file besides `.git*`, `.here` and `README.md`; or this project's id is registered on `main` with a branch (another device has notes).

**Listed but cannot sync, with the reason**
- The project's git already tracks something under `agent/private/`: "these notes are part of the project itself".
- No repository of its own, or no origin address: "has no address on GitHub or another git site, so APAD cannot recognise it on your other devices".
- An installed APAD's own folder is not listed (`checkWrite` allows only a development checkout).

**Id**: GitHub `owner--name` as today; another host `host--path--name`. Two projects with the same folder name must never merge, so a folder name is never an id.

### 2. Devices (the inventory)
**Where**: `devices/<device id>.json` on the repository's `main`, beside `projects/`. One file per device, written only by that device (or removed from the page), so two devices never edit one file.

**Entry**: `{"name":"Desk","system":"linux","seen":"2026-12-22","was":["desk-old"]}`.
- `seen` is a day, written at most once a day. `was` = earlier names and ids of the same machine. Nothing else.

**Id** = the first 12 hex digits of sha256("apad-notes:" + `machineId()`) (`server/os.ts` exists; `APAD_TEST_MACHINE` stands in for another machine).
- Never stored, so two APAD folders on one computer are one device, and an APAD folder carried to another computer becomes that computer.
- The raw machine id never leaves. Rejected: a random id in `PERSONAL/` (wrong in both cases).
- Limit: cloned virtual machines share an id.

**Case by case**
| Case | Behaviour |
|---|---|
| First name | Turning on shows "Name of this machine", filled from: its inventory entry, `device_name` of the settings, an attached folder's `.here`, the computer's name. The user confirms or changes it. 1 to 40 characters, no control characters |
| Showing names | "this machine (Desk)" and "on Pocket". Names are cleaned like artifact titles and escaped (they come from other computers) |
| Commits | author = name, e-mail `apad-<id>@invalid`; a version's device is found by id, then by a name in `name`/`was`, else the author name as written |
| Rename | changes the entry, the old name goes to `was`; old versions then show the new name. Note texts and file names are not rewritten |
| `.here` | stays as it is for ever: it is the file-safe name behind `handoff/<device>.md`, and rewriting it would orphan those files. Its value is added to `was`. New folders get the name in file-safe form |
| Same name twice | refused, any letter case: "Pocket is already the name of another of your devices (Linux, last seen Dec 19)". Choices: another name, or "It is the same machine, set up again" (old entry removed, its name and id go to `was`). Both chosen while apart: shown as "Pocket (Windows)" and "Pocket (Linux)" with a hint to rename |
| No longer used | "Remove from the list": its notes and versions stay. If it syncs again it reappears, and the page says so |
| Older APAD | keeps syncing; no entry is made; it shows by its `.here` name; it leaves `devices/` alone |

**Page**: a closed list "Your devices (3)" at the bottom: name, system, last seen; Rename on this machine, Remove on the others. The mockup has no place for it.

**Other pages**: not in this task. Artifact commits carry no device by decision (D120c), so names there are not nearly free. Worth its own small task.

### 3. Consent
**Two acts**
- *Turn on* (once per APAD): repository found or created, device named, sessions told where notes go. No note is sent.
- *Yes per project*: without one, the project stands under "Needs you" as "waiting for your answer". The mockup's "A new project takes part" goes.

**Turn-on text**: the mockup's lead, plus: "APAD uses the GitHub account in Sign-in & secrets (ann) and keeps the notes in the private repository ann/apad-private-notes, which it creates if you have none. This machine's name and its kind of system are saved there too. Claude sessions you start from now on are told to keep working notes in each project's folder agent/private. No project's notes are sent until you say yes to that project."

**Project text**
> **Sync the private notes of "website"?**
> APAD would send the 2 notes in this project's folder agent/private (12 KB) from this machine (Desk) to your private GitHub repository ann/apad-private-notes, and bring in the notes your other devices send for this project. Anyone you give access to that repository can read them.
> Notes that look like they hold a password or key are left out. So that the notes never get into the project itself, APAD adds one line to the project's own ignore list on this machine; that list is not shared.
> You can stop at any time here. Notes already sent stay in the repository until you delete them on GitHub.
> [Yes, sync website] [Leave it out]

If another device has notes: "Pocket already keeps 3 notes of this project there."

**Stored in two places; sending needs both to agree**
- `<store>/portal.json` (0600, atomic): `{v, on, every, projects:{<id>:{answer:"yes"|"no", at, repo}}, choices, undo}`.
- The notes folder's own git config: `apad.notes-id` (as today) and `apad.notes-off`, set when a yes is taken back. A second APAD folder, and the developer command, then stop too.

**Per device, not shared**: another device can hold other notes for the same address, and the yes names the machine. Rejected: a shared yes on `main` (the second device would send unasked). "Once per project" is read as once per project on each device (question 1).

| Event | Result |
|---|---|
| Second device | asks once there; earlier answers do not carry over |
| Taken back | a running sync of it is stopped before its next step, nothing more is sent, notes stay; the row says "Left out" |
| All turned off | answers are kept; the off page names the projects that will sync again |
| Folder renamed or moved | nothing changes: the answer is by id and the attachment moves with the folder |
| New clone, same address | asked: it is not attached |
| Origin changed | stops. "website now has the address ann/site. Are these still the same notes?" Yes = same id, new address added to `projects/<id>.json`; No = left out |
| Attached by the developer command | asked once before the timer touches it; the command itself keeps working |
| Other GitHub account | all stop, each asks again: the place named in the yes has changed |

### 4. State and API
One state object, built only in the server. The page renders it and derives nothing.
```
{ available, on, signin:"settings"|"cli"|"none", account, repo:{name,url}|null, every:0|5|15|60,
  me:{id,name,system}, suggest, devices:[{id,name,system,seen,me}], running, last,
  trouble:null|{kind:"offline"|"public"|"right"|"signin"|"gone"|"taken"|"git", text},
  projects:[{ project, name, id, group:"needs"|"in"|"out", state:"ask"|"moved"|"choose"|"synced"|"waiting"|"out"|"cannot",
    text, notes, bytes, sent, received, left:[{note,why}], choose:[{note}], undo:null|{note,text}, others:[deviceId] }] }
```
`project` = the listed path, as other calls use it; the page shows only the name (D76).

| Route | Body → answer |
|---|---|
| GET `/api/notes` | the state |
| POST `/api/notes/on` | `{on, name?, sameAs?}`; 409 on a name clash |
| POST `/api/notes/device` | `{name}` or `{remove:id}` |
| POST `/api/notes/every` | `{minutes}`: 0, 5, 15 or 60 only |
| POST `/api/notes/project` | `{project, sync, id, repo}`: `id` and `repo` as shown; differing now → 409, shown again |
| POST `/api/notes/sync` | also "Try again" and "Check again" |
| GET `/api/notes/versions` | `?project&note` → both texts, devices, times, version ids |
| POST `/api/notes/choose` | `{project, note, keep:"here"\|"other"\|"both", here, other}` |
| POST `/api/notes/undo` | `{project}` |

- Who may call: the common token and `originOk` gate in `server/main.ts`. `project` goes through `projects.resolve`; `note` must be one of the state's `choose` entries, never a free path.
- Errors `{error:"<plain sentence>"}` with 400, 403, 409 or 502. Broadcast `{type:"notes", notes:<state>}` on every change. The engine's `lines` never reach the page: they name commands.

### 5. Engine
- **A child process per round**: `server/notes-job.ts`. Job and token on stdin (never argv or environment), one JSON line per project back. Why: D-e, and it can be ended. Rejected: git calls in the server; a Bun Worker (more unknowns on Windows [U]).
- **Two queues**: mounts have their own, one round at a time, projects in order. Everything touching `notes/main` runs in the artifact queue (`serial` made public as `exclusive`), since both use that clone. Rejected: one queue for all (a slow round would hold up a session's artifact answer, which waits 20 s at most).
- **Timer**: a 30 s tick asks a pure function `due(state, now)`. Rounds run 5 s after start, when due, 1 minute after a session ends, and by hand. "Never" = by hand only. Default 15 minutes.
- **At stop**: no last sync. It would hold up Stop, an update or a shutdown on the network, and a detached one would keep program files open on Windows. What is unsent goes at the next start. A running round gets the 5 s sessions get, then is ended.
- **After an ended round**: the lock's next owner removes a leftover `index.lock` in the notes folder. Every earlier step leaves files or commits, never neither.
- **Two APAD folders on one computer**: a lock file in the notes folder's `.git` (pid + `bornMark`, judged by `stillRuns`). Busy = skipped this round; the developer command says so.
- **`main`**: fetch, reset to GitHub's, write own files, push; rejected → again, at most 3 times (fixes D-c).

| GitHub says | Result |
|---|---|
| No answer | recorded here, "waiting to be sent", next round tries again |
| Public | all stops, red, "Open on GitHub" and "Check again"; asked before every push, as today |
| 401 / 403 / push refused | "This GitHub sign-in may not write to …", the right named as in D120f, button to Sign-in & secrets; the timer waits 1 hour |
| 404 or 301 | "The repository was renamed or deleted": stops; a round never creates one, only a click does |

- A project folder may bring its own git settings: mount and project calls get `repoGuardSync`; the mount gets `core.symlinks=false`.
- **All notes gone here** (a cleanup in the project): deletions are not sent, the notes come back from the last commit. Single deletions sync normally.

### 6. Both changed
**Detection**: `merge-tree --write-tree -z --allow-unrelated-histories` with `merge.renames=false`; the version ids are read from the stage entries, never from messages (git speaks the user's language [T]). `log.md` and `*.log.md` still keep both sides' lines, also with unrelated histories [T].

**While undecided the project's sync stops, both ways.** This device's version is committed here (today it is not: SPEC and one test change), the other is in `refs/remotes/origin`. The row says "The project's other notes wait until you choose". Only the device that syncs second is asked.
- Rejected: syncing the rest meanwhile (it needs a half-merged state, and one version could overwrite the other elsewhere); an automatic second copy (the user asked to choose).

**Choosing**
- The page sends the two version ids it showed. The choice is kept in `portal.json` and counts only while both ids still match; else "This note changed again. Look at both versions once more."
- When every such note of the project has a choice, the merge commit is made and sent. Both versions stay in its parents.
- Both: this machine's keeps the name, the other becomes `next-steps (from Pocket).md`, with a number if taken and unfit characters replaced.
- Deleted on one side: the card says "Deleted on Pocket"; choices "Keep the note" and "Delete it". Not text: size and date instead of the text.
- A file against a folder of the same name: git renames one side [T]; offered as Keep both only.
- Times: here the file's own; the other "sent <time>" (the commit's time is all that is known).

**Undo**: the last choice of a project, until the note changes again. It reopens the compare page; the note stays as chosen until the new choice, which is written as a normal change. Rejected: taking back a sent commit (needs a forced push).

### 7. Size and secrets
- Never sent, as in `plan()` today: a line matching the leak guard's secret rules or this APAD's own secrets; a link; a repository inside; over 1 MB; a name Windows cannot hold; a twin by letter case. Images and archives are ignored by the default ignore file.
- Seen: "1 note is not sent" in the row; opened: "keys.md: line 4 looks like a password or key. Remove it and the note is sent." Never the value. An earlier, clean version already sent stays there.
- If such a note also changed on another device, the row says it waits for this one, not today's "changed while syncing".
- No limit per project: the consent shows count and size, and an existing notes folder holds about 9,800 tracked files. Rejected: a cap, which would stop it.
- The rules know shapes, not every password. The text says "look like", never "no secrets are sent".

### 8. Steps
Off state: `available` is false and all routes but GET answer 404 until step 7; tests set the switch `APAD_TEST_NOTES_PAGE`.

1. **Engine made safe** — backend. `server/notes.ts`, `notes-cli.ts`, `tools/notes-test.ts`.
   Token and project folder as inputs, structured result beside the lines, D-a to D-c, lock, all-gone guard, repoGuard.
   Check, each failing today: a second device with a differing note gets a conflict and GitHub's version is unchanged; two devices that recorded offline join; after a rejected push to `main` the next one works; a git answering 129 is not called a conflict; a held lock → nothing done.
2. **Devices** — backend, after 1. New `server/notes-devices.ts`, `tools/notes-test.ts`.
   Check: rename → an old commit shows the new name; an old `.here` commit resolves; same name refused; two stores with one machine id → one entry; the raw machine id is nowhere in the repository.
3. **Consent, state, rounds** — backend, after 2. New `server/notes-portal.ts`, `server/notes-job.ts`, `tools/notes-portal-test.ts`; `server/artifacts.ts` (`exclusive`), `main.ts`, selftest phase.
   Check, two servers and the stand-in: no yes → no branch on GitHub after a round; yes → the note arrives on the other; taken back → a changed note never arrives, by either APAD folder; new origin → stops; the project's `git status` is the same before and after; the token is in no argv, file or answer; public → nothing sent; `due()` tested with given times.
4. **Choose and undo** — backend, after 3. `notes.ts`, `notes-portal.ts`, tests.
   Check: here, other, both, delete against change, and undo, each ending the same on both devices with both texts in the history; an outdated id → 409, nothing changed.
5. **The page** — frontend, beside 1 to 4 once section 4 is agreed. `web/index.html`, `app.js`, `app.css`, new `tools/ui-check-notes.ts`, `ui-check.ts`, `ui-tour.ts`.
   Check: staged answers show all eight states of the done-when, plus ask, moved, devices and name clash, at desktop and phone size; Yes sends exactly the id and repository shown; a name holding HTML shows as text; no text says "this computer" or "your phone".
6. **Sessions are told** — backend, beside 4 and 5. New `prompts/private-notes.md`; `server/sessions.ts` takes a list of APAD prompts.
   Check: on → one append option holding both texts; off → as today.
7. **Switched on** — both, last. `available` true, `docs/SPEC.md` D101, `README.md`, `CHANGELOG.md`, the GitHub token's help text in `app.js`.
   Check: uicheck drives two real servers from turn-on to a choice; whole selftest, uicheck and tour on both systems; the real GitHub check below.

Parallel: 5 beside 1 → 2 → 3 → 4, and 6 any time after 3. `main.ts` is touched only by 3 and 7.

### 9. Risks
| Risk | Check |
|---|---|
| Notes leave without a yes | step 3: the stand-in's branch list after every unasked state |
| A note is lost in a merge, or when a round is ended | step 4 ends the job after each step (test switch), then compares all texts |
| Notes get into the project's git | step 3: `git add -A` in the project records nothing of the folder |
| The portal stalls, or a round over about 10,000 files is heavy [U] | step 3: a terminal answers while a stand-in git holds a round; measure one round, and only if heavy skip projects with nothing changed |
| Windows: open files, long names, job end | step 3 and 4 tests in the full Windows run |

**Only real GitHub can show**: creating with a settings token; the exact answers for a fine-grained token without the right; public and back; rename (301) and delete; push refused; two devices at once.
**How, without the user's notes**: a test switch `APAD_TEST_NOTES_REPO` (only under `APAD_TEST=1`) names `apad-private-notes-test`; APAD copies with `--state` in a temp folder, two machine ids and invented projects. The run lists the user's real repository's branch tips before and after: they must be equal.

**Not in this design**: projects without an address; notes of projects this machine does not have (not listed); deleting notes on GitHub; finding a renamed repository by itself; device names on other pages; turning off a second APAD folder on the same computer (each has its own switch, while a project's "no" counts for both).

### Questions for the user
1. Is the yes asked once per project **on each device**? Default: yes. The other way, one yes counts everywhere and a second device sends its notes for that project without asking. Needed before step 3.
2. May projects without a git address stay left out for now, with the reason shown? Default: yes.
3. With private notes on, may APAD tell each Claude session to keep working notes in `agent/private`? Default: yes, said on the turn-on page. Without it most projects would never have notes.
4. For the real GitHub check: may a throw-away private repository `apad-private-notes-test` be created on the account, then made public for a moment (invented text only) and deleted? Deleting may need one click by the user. Needed only for step 7.
