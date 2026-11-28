# CLAUDE.md
Playbook (defaults): {{PLAYBOOK}} — at session start read its README.md and follow it; it holds the core rules and routes to every other rule file.
Playbook state: agent/ is this project's memory (each file's first line says what it holds); agent/RULES.md holds this project's rules, which override the playbook.
Playbook missing: if that folder does not exist, find the folder named agentic-pipeline-playbook that contains patterns/state-files.md, correct the path on the line that starts with "Playbook (defaults)", and tell the user.
