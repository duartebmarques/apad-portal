# Task: release notes that are short and clear, and cannot skip the guide
Goal: the notes of every release are short and clear to a person who uses the product, because the way to write them cannot be skipped.
Owner: coordinator
State: open
Waits for: other-computer — the playbook's half was saved only there
Done-when:
- the playbook's guide for release notes passed its reviewer stage and is on its master
- writing, committing and releasing each refuse notes that were not written by the guide

Log:
- 2026-12-27 on the list again: begun on the branches docs/release-notes-guide (playbook) and feat/notes-guard (here), neither reviewed nor pushed; the design lies in the private notes.
- 2027-01-02 correction: origin/feat/notes-guard holds a pushed wip commit (b67c308), so it is pushed; origin/docs/release-notes holds one commit ahead of main (c5a99ef). No local or remote branch named docs/release-notes-guide exists in the playbook clone. None is reviewed; the task stays open.
- 2027-01-02 waits for another computer: the playbook's half (`bin/notes-check` and the guide) was never pushed. APAD's half conflicts with main in four files and runs only with it.
