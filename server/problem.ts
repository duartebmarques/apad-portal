/** What the page's one problem block says (fixSpot in web/app.js): what is wrong, by its effect and in everyday words. */
export interface Problem {
  title: string;
  /** one sentence or two */ text: string;
  /** after a session that ended: "The session ended, and <left>." */ left: string;
  /** git's or the system's own words, names and numbers: folded */ detail?: string;
}
/** A step of git that was begun and not finished, in everyday words; the step itself stays for the fold. */
const STEPS: Record<string, [what: string, left: string]> = {
  merge: ["Putting two versions together", "the two versions are still not put together"], rebase: ["Moving changes onto a newer version", "the changes are still not moved"],
  "cherry-pick": ["Taking over a change from another version", "the change is still not taken over"], revert: ["Taking back an older change", "the older change is still not taken back"],
};
/** `op`: as "a merge" or "A merge" */
const stepOf = (op: string) => STEPS[op.replace(/^an? /i, "")] ?? ["A step in this project's history", "that step is still not finished"];
export const halfDone = (op: string) => `${stepOf(op)[0]} was started and not finished`;
/** "putting two versions together" */
export const stepName = (op: string) => stepOf(op)[0].replace(/^./, (c) => c.toLowerCase());
/** The same where something else waits for it: "half-way through putting two versions together". */
export const halfWay = (op: string) => `half-way through ${stepName(op)}`;
export const opProblem = (op: string, text: string): Problem => ({ title: `${halfDone(op)}`, text, left: stepOf(op)[1], detail: `Git calls this ${op.replace(/^A/, "a")}.` });
