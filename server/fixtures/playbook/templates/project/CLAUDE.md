# CLAUDE.md
Playbook (defaults): {{PLAYBOOK}} — core rules: @{{PLAYBOOK}}/CORE.md (not loaded? read it at session start): they route to every other rule file.
Playbook state: agent/ is this project's memory (each file's first line says what it holds); this project's rules, which override the playbook, load with this file: @agent/RULES.md
Playbook missing: if that folder does not exist, find the folder named agentic-pipeline-playbook that contains patterns/state-files.md, correct the path on the line that starts with "Playbook (defaults)", and tell the user.
