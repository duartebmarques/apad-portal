# Installs that still ask the earlier, private program repository
Goal: every install made before publication reaches `apad-portal` releases, whoever its GitHub user is.
Why: D102 moves an install through a bridge release on the earlier repository. That repository is private, so an install whose GitHub user cannot read it never sees the bridge release and never learns of the move (the same failure D110 fixed for the playbook). Today it can only be reached by copying a newer program into it.
To find out: what such an install's update screen says (a refused check should read as refused, not as "up to date"/"offline"); whether the update check can try the moved address when the earlier one answers "not found"; what a user without terminal access can do (portal only).
Done when: such an install reaches the new repository or says plainly how to get there from the portal; tests in tools/release-test.ts; SPEC D102 updated.
Log: —
