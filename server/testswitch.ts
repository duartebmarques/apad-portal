// Test switches that redirect a token-bearing request or swap a program (APAD_TEST_GITHUB_API, APAD_TEST_GITHUB_BASE,
// APAD_TEST_GIT, APAD_TEST_CLAUDE_INSTALLER, APAD_TEST_WINDOW, APAD_TEST_PY_API, APAD_TEST_PY_BASE, APAD_TEST_PYTHON_DIRS), skip a check (APAD_TEST_SELFCHECK), force a fault (APAD_TEST_FAULT), name a stand-in GitHub CLI (APAD_TEST_GH), name the reports tools' repositories, vocabulary and git folder (APAD_TEST_REPORT_REPOS, APAD_TEST_REPORT_VOCAB, APAD_TEST_REPORT_GIT), shorten a time limit (APAD_TEST_HEALTH_LIMIT_MS), end the process between two steps of a rules update (APAD_TEST_RULES_CUT), write a file
// (APAD_TEST_NOTES_BEFORE_APPLY) or replace this computer's folders (APAD_TEST_COPY_PLACES, APAD_TEST_PORT_FILTER) are honoured only in a test run: APAD_TEST=1, which
// every test harness sets for itself and the servers it starts. Outside a test run they are ignored.
export const inTestRun = () => process.env.APAD_TEST === "1";
export const testSwitch = (name: string): string | undefined => (inTestRun() ? process.env[name] || undefined : undefined);
