# Changelog
What changed for people who use APAD, newest version first; earlier versions are on this repository's Releases page.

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
