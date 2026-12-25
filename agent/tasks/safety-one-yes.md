# Task: one question for all safety parts (D138), for 1.2.0
Goal: branch `feat/safety-one-yes` passes every due stage and lands on main.
Owner: coordinator
State: done
Done-when:
- the whole selftest and uicheck pass on the branch's head; the tour covers every control
- a second review of the account guard passes (nothing is sent to an account other than the one a yes named)
- the screen findings of the first pass are answered; a second screen review has no HIGH
- rebased on main, squashed, hosted checks green, the short Windows check passed

Log:
- 2026-12-24 built: backend, card, menu page, notes page on the card, page checks, tour shots. First review failed (a yes kept no account); fixed with one guard before every send and an account per part in safety.json; the author's selftest passed, the whole uicheck is open.

## Step 1: screens
Step: Findings in the private notes' review folder (`safety-ux-1.md`); in short: a notes repository that became public uses the text and buttons of the "public" state everywhere; the account-changed card names the old and the new account and a way back; the four parts carry one name each across card, menu, dialog; the card leads with where the copies go and that they are private; the later-yes dialog is titled by its part and lists stopped projects as rows; ticks of parts that wait for a sign-in say so; the menu switches show a part that holds as holding. Files: web/app.js, web/app.css, web/index.html, tools/ui-tour.ts, tools/ui-check-safety.ts.
Screens: the start page's safety card in each state, Keep my work safe (menu page), Private notes, the later-yes dialog, Artifacts switched off
Sizes: desktop 1280x800, phone 390x844 and 360x780; Linux here, Windows through the hosted run
