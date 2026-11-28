# Standing maintainer rulings for reviewers' findings
Input of the finding triage (playbook `agents/coordinator/skills/finding-triage.md`, SPEC D99): a finding that only asks to undo one of these is `ruled`, citing the line. Only the maintainer adds, changes or lifts a line.

- RU1 The exact command line is shown only under "Show details" (with a line saying what it is for); no command line or full path elsewhere on the APAD menu's pages (SPEC D76c, D81e).
- RU2 Session rows keep their amount ("$1.84"). At most rephrase it; a hint that it is API-equivalent and not billed is allowed; removing it is not.
- RU3 A closed session is reached by a click on it (its last screen, with Resume when the conversation can be continued); the sidebar row (↻) and the home row (Resume) offer it too. This path is intended; a finding that it is missing is checked against a resumable sample first.
- RU4 Fresh critic passes are bounded: at most two, then the open mediums go to the maintainer with a judgement; no further passes to reach zero findings (SPEC D82).
- RU5 A project's dialog shows its folder in full with Open folder, and New project names the folder it will make; the APAD menu pages keep full paths in tooltips (SPEC D88, narrowing D76).
- RU6 No user-facing text may tell the user to run a command in a terminal; every way to start, stop, repair, configure or update is a click (SPEC R10).
- RU7 Usage is shown as tokens and limit %; money only as "API-equivalent, not billed" on a subscription.
- RU8 Sessions start with Remote Control on by default, with a one-time note and a setting to switch it off (SPEC D95).
