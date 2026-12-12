# Changelog
What changed for people who use APAD, newest version first; earlier versions are on this repository's Releases page.

## APAD 2026-12-12
APAD now keeps your own copy of the pages Claude publishes, and reminds Claude to note where it stopped before a usage limit.

### Added
- Artifacts: when Claude publishes a claude.ai page or exports a Claude Doc in an APAD session, APAD keeps a copy in your private GitHub repository `apad-private-notes`. APAD menu → Artifacts lists the copies, opens each one in APAD and links to it on GitHub; each copy says whether GitHub has it yet.
- When your plan's 5-hour or weekly usage reaches 85 % (and again at 95 %), Claude is told once to write down where it stopped and save its work, so the session can go on after the reset.

### Fixed
- Share APAD: Make the copy works again (it stopped with an error).
- Windows: the usage strip and the done sound work again in an APAD folder that holds the programs for both systems (they failed with "cannot execute binary file: Exec format error").
- Bring up to date also moves the project's bundled playbook to the version the project records, so the next check no longer says the playbook is behind.
- The usage strip shows your plan's limits again with the newest Claude Code (it said it could not read Claude Code's answer).

### After updating
- Nothing to do. To have artifact copies sent to GitHub, save a GitHub token in APAD menu → Sign-in & secrets (it must be allowed to create and write to your private repositories); without one, the copies stay on this computer.
