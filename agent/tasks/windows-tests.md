# Task: a check that fails only on Windows is found before the push, or cannot be written
Goal: a red Windows check means a fault of the product; checks that were wrong themselves stop recurring.
Owner: coordinator
State: open
Constraints: no check is weakened or skipped on Windows; no longer limits (D128); no npm packages; the usual local run gets at most a minute longer; a real fault on Windows must still be found
Start from: tools/ui-check*.ts, tools/ui-shot.ts, tools/suite.ts, tools/wait.ts, tools/test-guard.ts, .github/workflows/pr.yml, agent/KNOWN_ISSUES.md
Done-when:
- each failed hosted run so far is put to a cause: the product, the check, the machine
- for each cause of wrong checks that came more than once there is a means that catches it on Linux before the push, or a helper that makes it impossible, not only a sentence
- each means was seen to catch a failure of the past, put back on purpose
- the lesson that fits other projects is in the playbook, this project's rule in agent/RULES.md

Log:
- 2026-12-25 the user: mistaken Windows tests are a recurring pattern.
- 2026-12-25 counted, 59 failed hosted runs: 38 on Windows only. Of these: a wrong check or test set-up 17, a fault of the product 13, a slow machine 3, unknown 5. Of 7 reds of layout checks 5 were faults of the product: text there is taller, not only wider.
- 2026-12-25 designed, five steps: 1 uicheck on Linux draws with a font of Windows' measures, in the one run; 2 one helper deletes test folders; 3 the selftest's temp path on Linux is as long as on Windows; 4 the selftest refuses new raw deletes; 5 the rule here and the lesson in the playbook. Steps 1 and 3 in work; 2 waits for the open branches.
- 2026-12-25 step 1 built: uicheck and its parts draw on Linux with Selawik 1.01 (`.github/fonts/`, in no package: `tools/` is packaged) and Windows' line height; `APAD_TEST_FONT=system` switches it off, the hosted Linux job does. Against hosted Windows (Edge 159, measured): reference text 444.8 x 17 px here, 443.6 x 17 there; heights equal at 14 sizes; weight 600 is 1.4 to 2.1 % wider, its digits 4 %. Three past states put back (the folded list, the station twice) fail with it and pass with the system's font. No added time. `FontFace` with bytes: MDN, Web/API/FontFace/FontFace; that it is ready at once is observed (Chrome 159), and checked at each start.
- 2026-12-25 found by the way, with both fonts: the start page cut a short project name beside a short session name; put right, with a check.
- 2026-12-25 phase `safety`, two hosted reds on Windows: the check wrote the request of a published page in two steps; read between them, the server took it for no publish, answered with nothing and deleted it (inferred for the hosted runs; the same two failures come when the gap is held open). The check now writes it whole, as the hook does. The same silent loss was a fault of the product where Windows refuses to open the request; mended with it (D120).
- 2026-12-26 one more class closed: a check that loads a page anew took the old page, which stands a moment longer, for the new one (the locked page on hosted Windows, once). `Page.reload` in tools/ui-shot.ts waits for the new one; all ten places use it and the selftest refuses another way.
