# APAD config
Your own copy lives in the PERSONAL folder inside APAD (`PERSONAL/APAD.config.md`, never committed); the portal's **Settings helper** session or APAD menu → Settings fill it in. Everything in PERSONAL/ is yours: updates replace the program around it and never touch it.
Format: `- key: value` bullets under headings. Blank value = default. Lines starting with `>` or plain prose are notes and are ignored. Relative paths resolve from the APAD folder; `~` = home.

## Portal
- bind: 127.0.0.1
- port: 7717
- access_token:
- scrollback_bytes:
- device_name:
- done_sound:
> access_token blank = one is generated on first start and kept in the PERSONAL folder; one written here needs 16+ characters.
> scrollback_bytes = per-session replay buffer for reattach (default 2097152 = 2 MiB).
> bind: keep 127.0.0.1 (this computer only; `localhost` means the same). Remote access is deliberately not set up yet; any other address exposes a shell to the network over plain HTTP, protected only by the access_token.
> device_name = how this computer is named in Remote Control's session list (blank = this computer's own name).
> done_sound blank = yes: when a session finishes its turn, or one you are not looking at needs an answer, every open APAD page plays a short fanfare (also on a phone). Browsers allow sound only after you have tapped or typed on the page once. no = silent.

## Projects
- root: ~/Projects
- new_projects_root: ~/Projects
- project_git_check:
- parallel_check:
- project_gate:
> Repeat `- root:` for every folder that holds projects. Each direct sub-folder is listed as a project.
> project_git_check blank = yes: when a session starts, APAD compares the project with its git server and says when newer work is there; what was made elsewhere comes in only when you press the button. What this computer sent itself, from a second folder of the project, APAD brings in by itself, and only into a folder without unsaved changes. no = never ask the server, and nothing comes in by itself.
> parallel_check blank = yes: APAD warns when another Claude Code session on this computer, or another device through the project's git server, is working on the same project.
> project_gate: yes = also the projects you already have get guardrails: a commit with a key or password in it is refused, and the main branch takes only code that passed the project's self-test. new = only projects made with APAD, which have them from the start (blank = the same, and the start page asks once about the others). no = in no project: APAD switches them off wherever they are on. A project with commit checks of its own is left alone, and each project's dialog switches them off or on.

## Claude
- command: claude
- api_key:
- oauth_token:
- config_dir:
- remote_control:
> command = Claude Code itself, or a wrapper script that passes Claude Code's flags through (APAD adds --settings, --session-id, --resume …). Other programs will not work.
> api_key blank = use the machine's existing Claude login (subscription). Setting a key means pay-per-token billing.
> oauth_token = a portable sign-in for a USB copy: a one-year token from "Create a portable sign-in token" (APAD menu). It uses your subscription (not billed per token) and only makes model requests. Anyone holding this folder can use your plan until the token expires — how to revoke it early is not documented. Never set it together with api_key. Set secrets only in APAD menu → Sign-in & secrets.
> config_dir = keep Claude's login/settings inside this folder (e.g. `PERSONAL/claude`) so they travel with a USB copy. Inside the APAD folder it must be in PERSONAL/.
> remote_control blank = yes: every session APAD starts can also be seen and driven from claude.ai/code and the Claude app on your other devices signed in to the same Claude account (the portal itself stays on this computer). It needs this computer's claude.ai sign-in, not the portable token or an API key. no = sessions stay on this computer only.

## Playbook
- playbook_sync: notify
- playbook_sync_min_hours: 12
- update_rules:
> Projects distil their own lessons into the playbook as they work. The Playbook sync session is a safety net that harvests what they missed.
> notify = the rail shows "N projects have new learnings" and you start the sync; auto = APAD opens the sync session itself (visibly, in the rail) at most once per playbook_sync_min_hours, only when something changed.
> update_rules blank = yes: when a project's rules files (its CLAUDE.md block and agent/ files) fall behind the playbook, APAD makes the changes that cannot touch your own text by itself, with a backup, one commit of only those files and an Undo; what you changed is never rewritten and waits for your choice. no = APAD only says that an update is due.

## Penpot
- penpot_url:
- penpot_token:
> penpot_token = with a token of your Penpot account, APAD puts every mockup made in your projects there by itself, and tells the next session what you change in it. Blank = off, and nothing is sent. Set it only in APAD menu → Sign-in & secrets.
> penpot_url blank = https://design.penpot.app; the address of your own Penpot otherwise.

## GitHub
- user:
- token:
- project_backup:
- artifact_copies:
> token blank = use the machine's `gh`/git credentials.
> project_backup: yes = APAD keeps a private copy of each project that has no git server of its own in your GitHub account, and keeps it current by itself. Blank = no, and the start page asks once.
> artifact_copies: yes = the claude.ai pages your sessions publish (artifacts) are also copied to your private repository apad-private-notes on GitHub. no = their copies stay on this computer. Blank = no, and the start page asks once; where such copies were sent before this setting existed, that goes on.
> Both have their switch in APAD menu → Keep my work safe, as project_gate has. A yes is for one GitHub account, so a yes written here that nothing was sent for yet is asked about once more on the start page.
