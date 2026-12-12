# PIPELINE — stages a change is due for, by path (`pattern -> stage, stage`; <playbook>/agents/PIPELINE.md)
- `server/` -> reviewer, qa
- `web/` -> reviewer, qa, ux
- `prompts/` -> reviewer, qa
- `tools/` -> reviewer
- `apad` -> reviewer, qa
- `apad.cmd` -> reviewer, qa
- `*.vbs` -> reviewer, qa
- `/APAD.desktop` -> reviewer, qa
# `?` in the next line stands for the space of "Start APAD" (a pattern holds no space)
- `/Start?APAD` -> reviewer, qa
- `PROGRAM.files` -> reviewer, release
- `docs/` -> docs
- `/README.md` -> docs, product
- `/CHANGELOG.md` -> docs, product
- `.github/` -> release
