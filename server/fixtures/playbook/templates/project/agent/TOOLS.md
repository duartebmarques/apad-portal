# TOOLS — every command or script agents run. One line each: `- <name> — <what it does> — <command in backticks> — <what it needs> — verified YYYY-MM-DD` (or `unverified: <reason>` instead)
- self-test — <fast check that changes nothing outside this folder; run before every commit> — `<command>` — <needs> — unverified: not run yet
- checks — <build and full tests; all pass before anything is called done> — `<command>` — <needs> — unverified: not run yet
