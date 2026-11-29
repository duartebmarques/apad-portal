# A refused playbook fetch on Windows may open a sign-in window
Goal: APAD's background git calls never open a window (D84), also when GitHub refuses the repository.
Why: D110 shows a refused fetch as a notice. On Windows, Git Credential Manager may answer a private or missing repository with its sign-in window; the playbook fetch (`server/playbook.ts playbookState`, 6 s limit) sets only `GIT_TERMINAL_PROMPT=0`.
To check on a real Windows machine: a playbook copy whose origin is a repository the user cannot read; does a window appear at each scan? If so, the fetch also gets `GCM_INTERACTIVE=never` (or `-c credential.interactive=false`), like the other network calls (compare `server/gitcheck.ts`, `server/notes.ts`).
Done when: no window appears, the D110 notice still shows, and a Windows run confirms it.
Log: —
