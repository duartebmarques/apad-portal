# Task: no test server takes the user's port
Goal: a test can never start APAD's server on port 7717 or another port of 1024 and above, so no test run disturbs the running APAD or a phone's way to it.
Owner: coordinator
State: done
Base: e428b27
Design: `startTestServer` in `tools/test-server.ts` refuses before it starts anything, by a function of its own that gives the reason or nothing. The port is found as `server/main.ts` finds it: `--port` first, else `loadConfig(config).port` (7717 when the settings name none), and `--safe` counts too. 0 to 1023 pass (RU1). Settings whose port line is wrong still start without `--safe`, as such a server ends by itself and tests ask for that. The message names the settings file and says what to write (`port: 0` under `[portal]`, or `--port 0`). Tests that start the server another way (`BY_HAND` in the same file, the shell suites, copies of APAD) are looked at too; one that names no port gets one.
## Step 1: the refusal
Design: as above; build it with its check in `tools/ci-tools-test.ts`; mend each test the refusal finds.
Done-when:
- a check is red without the refusal: no settings file, settings without a port, 7717, `--port 7717`, `--safe` over a wrong port line are refused and nothing was started; 0 and 900 pass
- every suite that starts a server has run with it, or is named as not run
- nothing ever listens on 7717 for the proof: the refusal is asked as a function, or with a stand-in for the server
Start from: tools/test-server.ts; server/config.ts `loadConfig`; server/main.ts `applyOverrides`; tools/ci-tools-test.ts (part "a test tool's server")
## Step 2: inside or outside the private network
Design: on Android's Linux terminal `portProblem` asks where the test runs.
- Inside the private network: as now, 1024 and above refused, 0 and lower ports pass.
- Outside, in a program that never called `quietNetSelf()`: every start is refused, also with port 0, and the message names `./apad testnet`.
- Outside, because `quietNetSelf()` itself decided to run as it is (no namespaces, or the internet is needed and passt is missing): only 7717 is refused, as D109 promises. `quietNetSelf()` leaves a mark of that decision in its process; no environment variable a user could set does the same.
- D109 says these three cases.
Done-when: the check in `tools/ci-tools-test.ts` holds all three cases, the first two red without the change; phases ci-tools, orphans and the one of the private test network pass.
Start from: tools/test-server.ts `portProblem`; the file that defines `quietNetSelf`; tools/ci-tools-test.ts

Log:
- 2027-01-01 found by a trace of one cut-off of a phone: in the same seconds a draft of a test started a server whose settings named no port.
- 2027-01-01 built: `portProblem` in `tools/test-server.ts`, asked by `startTestServer` first. Deviation from the design: 1024 and above is refused on Android's Linux terminal only. Elsewhere `tools/test-port.ts` gives 20000-32000 and a free port of the system is at least 32768 (ports below 1024 need rights there), so the eight that write their port (ui-check, ui-check-update, ui-tour, hud, integrate, project-update, real-usage-check, the selftest itself) would be red on every hosted run, on Windows and on a plain Linux computer. 7717 is refused everywhere.
- 2027-01-01 check red twice: with the question left out of `startTestServer` (the stand-in started in each case), and with a function that refuses nothing. Green with it.
- 2027-01-01 found by reading and mended: `ci-tools` and `orphans` gave their stand-in servers no port (they listen on nothing). Looked at, each names a port: `launch-test`, `window-real-test`, `stick-test.sh`, `stick-launch.sh`, `stick-test.ts`, `stick-spaces.ts`, `program-intact-test`, `update-test`, `flow-test`, the selftest's own starts. `hud-real-test` has no port line and starts no server.
- 2027-01-01 run with the refusal on Android's Linux terminal, all green: ci-tools 33/33, orphans 12/12, hud 45/45, integrate 50/50, project-update 158, api-sweep, selftest phases qc, qd, qe, tok 52/52 (`--safe`, the last port). Not run yet: the other phases of the selftest, uicheck, ui-tour, launchtest, sticktest, program-intact-test, pty-probe, two-devices; also window-real-test (needs a desktop), real-claude-test and real-usage-check (the real Claude Code). Windows and hosted Linux: not run.
- 2027-01-01 Answer: changed, ports of 1024 and above are refused on Android's Linux terminal only, 7717 on every system, because elsewhere a test has no lower port to use.
- 2027-01-01 review of e428b27..4c94783: on Android's Linux terminal the refusal looks at the device, not at whether the test is inside the private network.
  Answer: changed (step 2). Starts past `startTestServer` (the launcher, a Restart after rewritten settings): Answer: kept, no such case exists, and D109 says what is guarded.
- 2027-01-01 step 2 built: `testNet()` in `server/os.ts` says where a program runs (elsewhere, inside, as it is, outside), the inside by the system's own setting and not by `APAD_QUIET_NET`; `portProblem` asks it. The mark is a variable of the module that only `quietNetSelf()` sets. Mended: `pty-probe` never called `quietNetSelf()` (now it does, and the selftest's list of such tools names it), and the two planted tests of `orphans` would have been refused where no namespaces can be made.
- 2027-01-01 red and green: with step 1's rule the cases "outside" and "as it is" are red, without the mark the new check "test network" is red; with the change ci-tools 34/34. The case "inside" cannot be red against step 1, which already refused the same there. Asked as a function with settings of port 0: refused outside the network, passes by `./apad testnet`.
- 2027-01-01 run on Android's Linux terminal, green: selftest phases ci-tools, orphans, personal (it holds "private test network"), leak 100/100; orphans alone 12/12; pty-probe (2 tries, "native raw"). Not run: the whole selftest, a system where the namespaces really cannot be made (a program path without `unshare` stands in), Windows, hosted Linux.
- 2027-01-01 Answer: changed, of the three cases of step 2 "outside" and "as it is" are the ones red without the change; "inside" was refused the same way before.
- 2027-01-01 second review (the whole range): pass, two low. The head of tools/test-server.ts says where 1024 counts. Answer: kept, the message's `./apad testnet` in a place without namespaces; its other remedy works there.
