# Repoint writes a home path into a tracked project file
Goal: the playbook repoint (D28, D75d) never commits a machine-specific path into a project's tracked files.
Seen: an automatic repoint ("Updated by APAD's playbook repoint (only these files): tools/agents-test.ts") rewrote a pointer in a test file of a managed project to a `~/…` path naming the installed APAD folder, and committed it. That path is true only on one machine (CLAUDE.md: no absolute host paths in tracked files).
To find out: which pointer kinds repoint rewrites outside `CLAUDE.md`; whether a test fixture's path should count as a pointer at all; whether a relative path (or leaving the file alone and saying so) is the right result.
Done when: repoint leaves such files unchanged or writes a path valid on every machine; a selftest check covers it; SPEC D28/D75 updated.
Log: —
