# Task: every session's row in the side panel has one order
Goal: in a list of sessions of several projects the project's name stands first in every row, then the title, then what Claude says, so that no two rows differ in their order.
Owner: frontend
State: in progress
Done-when:
- under every heading and in History the first line is the project's name, also with several sessions of one project, a question, an error, a result, and no listed project
- what Claude asks stays whole; a title may end after two lines
- on a project's own page the title stands first; the spoken name has the order the eye sees
- a check over all staged states shows it, and is red against the old code; D141 (a) says the rule and its reason

Design (settled; D141 a): `drawEntry` in `web/panel.js` draws name, title, words in this order, `bare` (the project's page) without the name. What counted the sessions of a project and its styles go.
Screens: the side panel, its History, a project's page, at 1280, 390 and 360 wide (staged state `one-order`).

Log:
- cause: the title stood first when the project had more than one session, and the ones that had ended, closed under History, were counted too
- done: `web/panel.js`, `web/app.css` (`p-lead`, `of`, `many` are gone), D141 (a), the check "in every state each row of the lists …" in `tools/ui-check-panel.ts`, the staged state `one-order`; the older checks expect the new order
- seen red: the new check and four older ones against the old `web/panel.js` and `web/app.css`
- left: one run of the panel's checks to its end (the first was cut off by its time limit after 69 passed, none failed); a look at the pictures of `one-order`, `project-asking`, `long-texts` in three sizes; then review and the whole checks
- how to check: `bun tools/ui-check-panel.ts` (over three minutes on a small computer), with `--shots DIR` for the pictures
