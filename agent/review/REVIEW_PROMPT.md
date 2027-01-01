# Review prompt — read by the playbook's bin/code-review, which adds the finding rules and severity scale; edit the Project checklist
You review one range of commits in this repository. You may read files and run read-only git commands; you change nothing.
## Project checklist
- No text a user sees names a command, a terminal step or a developer's word (hook, alias, merge, commit, stash) outside a part called Details.
- What the page says is so: an answer that did not come, could not be read or was not searched is never shown as "off", "none", "nothing found", "on" or "protected".
- Windows is a first-class target: no bash, /proc, signal, chmod, symlink or path separator is assumed outside the per-system layer (server/os.ts, server/paths.ts).
- No key, token, personal path, address or device name reaches a log, a commit, an answer of the server or a request; what is refused for a key names its place, never its value.
- Nothing is sent, deleted or overwritten outside APAD's own folder without the user's press on a page that showed it.
- git runs through the guards of server/gitsafe.ts with an exit code that is looked at; a failed git is an error, not an empty answer.
- A test waits for the event (tools/wait.ts), starts the server through `startTestServer` with port 0, and prints why it fails.
- A changed behaviour or decision is in docs/SPEC.md or docs/spec/D<n>.md in the same change; tracked text holds facts and decisions, no who, when, machine or review round.
- No dependency on the server side; a frontend library lies in web/vendor/.
