# Task: on a phone the button for fresh usage numbers stands at the right
Goal: branch `fix/usage-button-right` (one commit on main) passes the hosted Windows browser check and lands on main.
Owner: coordinator
State: open
Done-when:
- on Windows the strip check of `tools/ui-check-plain.ts` passes in every state, the 22 px font at 390 px included
- the button's sign and its text never overlap, whatever font the system gives the sign
- hosted checks of the pull request green; main fast-forwarded
Step: in the usage strip's refresh button on a phone the ↻ sign and the age text overlap on Windows at a 22 px font, 390 px, strip open (36 states of the strip check, for example "390-big22-three-16m-open: overlap: ↻ / 16m ago"); Linux passes. Make the layout independent of the glyph's metrics (the sign in a box of its own or drawn as an inline SVG; the text beside or under it), keep every other assertion of the check, and reproduce the failure first with the font stack Windows uses (`tools/ci-local.ts`, or a page style that gives the sign a wider font). Files: web/app.css, web/app.js, tools/ui-check-plain.ts.
Screens: the usage strip under a session on a phone, open and folded
Sizes: 390x844, 360x780 and 260 px wide, with the default, 18 px and 22 px font; Linux and Windows (Windows only through the hosted run); desktop 1280x800 unchanged
Log:
- 2026-12-24 the branch passed review, black-box test and the Linux checks; the hosted Windows browser check failed on both runner images, 232/233.
