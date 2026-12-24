# templates — the project stamp
Contract for every stamper. Change the stamp by editing project/, never the stampers.
1. Create agent/{tasks,experiments,ideas,review} in the target.
2. Write every file under project/ to the same relative path only if nothing exists there. Copy bytes unchanged (UTF-8, LF) except placeholders.
3. Placeholders (no others exist): {{PLAYBOOK}} = absolute path of this playbook folder; {{TODAY}} = local date, YYYY-MM-DD.
4. Run `git init` unless `--no-git` or `--adopt` was given or <target>/.git exists; where it ran, name the branch main (`git symbolic-ref HEAD refs/heads/main`), copy gitignore to <target>/.gitignore if there is none and switch the commit gate on (`bin/gate install`, its header has the command).
5. Print a line per file, `new  <path>` or `skip <path>`, then `git init (<folder name>)` and the last line of `bin/gate` if step 4 ran. Exit 0; 2 = bad arguments; 3 = no project/.
6. A second run changes nothing (only `skip`, `already on` lines).
Adopt mode (`--adopt`, existing project): a project already set up with the playbook (a `Playbook (defaults):` line, a retired stamp line or a stamped state file) is handed to `bin/update-project <target> --apply` (it takes no choice: an edited block line stays the user's, and it prints how to take the new text), the one owner of the block merge for such a project (exact matches, code blocks, AGENTS.md, links, backups); its output and exit code are the run's. Otherwise, only if CLAUDE.md existed before:
7. The playbook block is every line of project/CLAUDE.md after its title, placeholders filled; each block line starts with `Playbook `.
8. There remove each line starting with `Playbook (defaults):`, `Playbook state:` or `Playbook missing:` and each retired stamp line, outside fenced code blocks; write the block where the first removed line stood, or after the last line if none was. Change no other line.
9. Print `merge CLAUDE.md` if the file changed, else `skip CLAUDE.md`.
10. Before writing, refuse (exit 4) a path of steps 1-2 that a link takes outside the target or nowhere. CLAUDE.md linked to a file inside: step 8 edits that file.
Retired stamp lines, each only exactly as written: "Session start: read `agent/STATUS.md`, `agent/README.md`, `agent/TOOLS.md`, open `agent/tasks/*.md`." and "Reusable lessons (rules, workflows, tools another project could use) go to the playbook."
11. Last, both modes: run `<playbook>/bin/route-gate --install <target>`.
Stamped files hold fill-in lines (`<…>`); setup is done when `python3 bin/adoption-check <target> --new` prints OK.
