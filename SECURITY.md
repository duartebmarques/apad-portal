# Security
Report a security problem privately: this repository's Security tab → Report a vulnerability. Do not open a public issue for it. Fixes go into the latest release.

## What APAD trusts
- Updates (release packages) and the Bun runtime are checked against the publisher's SHA-256 list, fetched from the same origin: that proves integrity, not who published them (no signature).
- The Python build APAD installs by itself at start (python.org's embeddable build on Windows, the python-build-standalone project's build on Linux) is checked against a SHA-256 from the same publisher before use; that proves integrity, not who published it.
- The Node.js build the status-line plugin needs, when the computer has none, comes from nodejs.org (the current LTS), is checked against its published `SHASUMS256.txt` before use and is installed for the current user only.
- The bundled playbook is fast-forwarded from its own repository.
- Claude Code's official installer and the `claude-hud` plugin come from their publishers, unpinned and unverified. APAD runs them by itself, as a visible task, on a computer without Claude Code or without a status line, and keeps the plugin at its newest version.
- New sessions start with Claude Code's Remote Control on, unless it is switched off in Settings.
- By default the portal listens on this computer only (`127.0.0.1`). A `bind` line in the settings file can widen that; the portal then serves plain HTTP, protected only by the access token.
- Every API call needs the access token, except `GET /api/alive` (the launcher's check: a process id and a hash of the folder path, no secrets).
- The GitHub token is sent only to GitHub: for downloads, update checks and the check whether projects are up to date.
