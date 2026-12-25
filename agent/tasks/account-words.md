# Task: the account question says the truth with copies in two accounts, and an old page hides no new question
Goal: two small faults of the account question (D138) are gone before 1.2.0.
Owner: coordinator
State: done
Done-when:
- with copies in two accounts the text names the chosen account's existing copies too and says that what is in another account is no longer updated; a check fails without it
- "Not now" names the account its text named; the server ignores one that is not what waits now; a check fails without it
- the selftest and uicheck pass; the hosted checks are green

Log:
- 2026-12-25 found in the reviews of 1.1.1 and of D138, both of them low: nothing goes to a wrong account.
- 2026-12-25 Step 1 built, with checks in ui-check-safety, safety-test: the text for a first account that is not known; "Not now", "No thanks" and "Turn off" name the question they answer. The yes compared its account already.

## Step 1: both faults
Step: web/app.js `goesTo` and `leftIn`; `{do:"seen"}` in server/main.ts and `answered()` in server/ghaccount.ts, with the page's part.
Start from: docs/spec/D138.md, tools/ui-check-safety.ts, tools/ui-check-backup.ts
