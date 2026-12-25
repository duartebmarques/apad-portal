# Task: nothing a test starts outlives it
Goal: when a test tool ends in any way, killed from outside included, every program it started ends with it within seconds, on Linux and Windows.
Owner: coordinator
State: open
Done-when:
- a browser started by `launchBrowser` ends within 10 s after its test was ended by SIGKILL, by a time limit and by Ctrl+C (Windows: by ending the process); its temp profile is gone; a test shows each and fails on the old code
- the same for the servers `startTestServer` starts, and for a whole `ui-tour` or `ui-check` run ended from outside
- what a computer without the guard left behind before is found and ended by its own temp folder's name at the next test start, only when the test that owned it is gone; never the user's own browser, never one of a test that still runs
- the product: a server ended by SIGKILL while it makes a mockup or picture leaves no browser; a test shows it
- `./apad ui-tour --help` (and the other tools with a long run) prints the usage and starts nothing
- why `bin/strays` of the playbook printed "none" while such browsers ran is known and written in the report
Step: `launchBrowser` (`tools/ui-shot.ts`) starts the browser with `setsid`, so nothing ends it unless `close()` runs. Tie it to the life of the test: for example a small guard process that holds a pipe from the test and, when the pipe closes, ends the browser's whole tree (a Flatpak browser included, whose processes are not children of the command) and removes the profile; or the browser's own `--remote-debugging-pipe`, which `server/penpotmake.ts` uses and which ends it when the pipe closes. Choose the one that also holds on Windows and changes the callers least. Use one mechanism for browsers and test servers.
Start from: tools/ui-shot.ts (`launchBrowser`, `close`), tools/test-server.ts, server/penpotmake.ts, server/os.ts (`killTree`, `endTogether`), tools/ui-tour.ts, the selftest's own end-of-run cleanup in server/selftest.ts, the playbook's bin/strays (read only)
Log:
- 2026-12-25 found: 49 processes of two ended browser tests still ran, one set for almost four hours. The user: critical priority.
- 2026-12-25 the product has it too: under load a whole selftest found APAD's own mockup browser still running 60 s after its work (Flatpak browser, Linux); inferred: `close()` in `server/penpotmake.ts` ends only the outer program after 8 s.
