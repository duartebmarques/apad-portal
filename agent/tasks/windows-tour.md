# Task: the screenshot tour passes on GitHub's Windows machines
Goal: the tour (`./apad ui-tour`) runs on hosted Windows in `pr.yml`, a size per machine, and is green there, so the release gate needs no tour in a local Windows machine.
Owner: backend
State: in progress
User outcome: none on screen; a release no longer waits for a tour run by hand on a Windows machine.
Constraints:
- find the cause by evidence before changing anything (RU4): the failing run's output and pictures first.
- fix the cause: no longer wait, no retry, no skipped state on Windows (CO16, RU12).
- the tour on Linux and in a local Windows machine stays green.
- a product defect found on the way is fixed in the product, with a selftest or uicheck check that fails without the fix.
Done-when:
- the cause of "the healthy sample state: the Remote Control chip did not light up" on hosted Windows is stated as proven, inferred or unknown, with what shows it
- both hosted Windows tour jobs (desktop, phone) are green twice in a row on the pull request, with every other job green
- SPEC D129 and `agent/TOOLS.md` say what the release gate is after the change
Start from: pull request 56, branch `ci/windows-tour` (one commit over an older main: rebase it first); `.github/workflows/pr.yml`; `tools/ui-tour.ts` (the healthy sample state, the wait on `rc-chip`); `web/app.js` and the server's Remote Control state behind that chip. Known: the server says connected, the page does not show it within 90 s; the same tour passes on hosted Linux and in a local Windows 10 machine.
Step: rebase the branch on main; read the failing run's output and pictures; reproduce or narrow the cause with added detail in the tour's own failure text (what the page knows of Remote Control when the wait ends); fix the cause; push to the topic branch and read the hosted result, until the Done-when holds.
Base: 9ee719e
Report: agent/private/review/windows-tour-backend.md
Log:
- cause, proven: the tour's stand-in Claude Code named a fixed conversation id in its status line; on hosted Windows that line came after the sample state had marked the launch id as connected, the server followed the new id and dropped the link. Shown by the failure text on hosted Windows (the server and Claude Code's list name different ids) and by the same failure on Linux with the status line delayed; with the fix that delay passes. No product defect: the real Claude Code reports the id it was started with (inferred, not run here).
- the fix: the stand-in reports the id it was started with; no wait, retry or state changed.
