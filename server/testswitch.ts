// Test switches that redirect a token-bearing request or swap a program (APAD_TEST_GITHUB_API, APAD_TEST_GITHUB_BASE,
// APAD_TEST_GIT, APAD_TEST_CLAUDE_INSTALLER, APAD_TEST_WINDOW, APAD_TEST_PY_API, APAD_TEST_PY_BASE, APAD_TEST_PYTHON_DIRS), skip a check (APAD_TEST_SELFCHECK), force a fault (APAD_TEST_FAULT), name a stand-in GitHub CLI (APAD_TEST_GH), name the reports tools' repositories, vocabulary and git folder (APAD_TEST_REPORT_REPOS, APAD_TEST_REPORT_VOCAB, APAD_TEST_REPORT_GIT), shorten a time limit (APAD_TEST_HEALTH_LIMIT_MS, APAD_TEST_START_GUARD_MS), hold a server back before it serves while a file is there (APAD_TEST_START_HOLD), end the process between two steps of a rules update (APAD_TEST_RULES_CUT), write a file
// (APAD_TEST_NOTES_BEFORE_APPLY), end the notes' worker after a step (APAD_TEST_NOTES_END_AFTER), name another repository for the private notes (APAD_TEST_NOTES_REPO), write down what a session was sent (APAD_TEST_INPUT_TRACE), change a time (APAD_TEST_NOTES_TICK_MS, APAD_TEST_LIMIT_X, APAD_TEST_QUICK_FILE) or replace this computer's folders (APAD_TEST_COPY_PLACES, APAD_TEST_PORT_FILTER) are honoured only in a test run: APAD_TEST=1, which
// every test harness sets for itself and the servers it starts. Outside a test run they are ignored.
export const inTestRun = () => process.env.APAD_TEST === "1";
export const testSwitch = (name: string): string | undefined => (inTestRun() ? process.env[name] || undefined : undefined);
/** Every time limit APAD puts on a program or an answer goes through this. In a test run it is APAD_TEST_LIMIT_X times
 *  as long (the selftest sets 20): on a loaded computer a healthy program never runs into it, so no check depends on
 *  the load. A test of a limit itself has a stand-in that never answers, and sets 1. Outside a test run: unchanged. */
export const limit = (ms: number): number => ms * (Number(testSwitch("APAD_TEST_LIMIT_X")) || 1);
