// Named flows and waits: the one table of what APAD does by itself, step by step, and of what it waits for. A problem
// report without an error message (SPEC D123 m) names only what stands here, so nothing of a person's can be in it. No
// imports: a release's vocabulary carries the table as its section [flows], and the receiving side reads an older
// release's report with that release's table.
//   part | name | what a person would call it | short
//   what | name | what went wrong, in a person's words | short
//   flow | name | part | its steps in order | most starts in 10 minutes without a user's act ("-": no limit) | purpose | file | short
//   wait | name | limit in seconds ("-": it may last) | what is waited for | short
// `short`: the same in words that a phone's list shows whole, for the page only. It is no part of the vocabulary (tableIn).
// A flow stands at its first step as soon as it begins (server/recorder.ts).
// A name keeps its meaning for good: a changed flow gets a new name. tools/flow-names.ts compares the names with the code.
export const TABLE = `
part | start | Starting, stopping or restarting APAD | Starting, stopping, restarting
part | page | The page itself: how it looks, loads or reacts | The page itself
part | sessions | The sessions and their terminal | Sessions and their terminal
part | projects | The list of projects, their rules files and their state in git | Projects and their rules files
part | usage | The usage numbers and limits | Usage numbers and limits
part | notes | Private notes | Private notes
part | backup | Private copies of the projects | Private copies of projects
part | published | The copies of published pages | Copies of published pages
part | updates | Getting a new version of APAD | Updates of APAD
part | settings | Settings and sign-in | Settings and sign-in
part | reports | These problem reports | Problem reports
part | playbook | The rules the sessions work by | The rules sessions work by
part | other | Something else in APAD | Something else
what | error | It shows an error | It shows an error
what | stuck | It hangs: nothing happens any more | It hangs
what | slow | It is much too slow | It is much too slow
what | busy | It keeps the computer busy | It keeps the computer busy
what | wrong-result | It does something wrong | It does something wrong
what | missing | Something that should be there is not | Something is missing
what | looks-wrong | It looks wrong | It looks wrong
what | showed-private | It showed something private where it should not | It showed something private
flow | start | start | settings state listen window ready | 6 | Starts the server and shows that it is there | server/main.ts | Starting the server
flow | stop | start | asked sessions save end | 6 | Ends the sessions and the server | server/main.ts | Stopping
flow | restart | start | asked check hand-over listen | 6 | Puts a new server in the place of this one | server/main.ts | Restarting
flow | window | start | show wait act | 10 | The small window that says APAD runs | server/main.ts | Showing that APAD runs
flow | claude-probe | start | version sign-in abilities | 20 | Looks which Claude Code is here, whether it is signed in and what it can do | server/claude.ts | Looking for Claude Code
flow | request | page | received answer | - | Answers a request of the page | server/main.ts | Answering the page
flow | socket | page | open message close | - | Keeps an open page up to date and carries a terminal | server/main.ts | Keeping the page up to date
flow | session-start | sessions | command settings program | 20 | Starts Claude Code in a terminal | server/sessions.ts | Starting a session
flow | session-output | sessions | read keep show | - | Passes on what a terminal prints | server/sessions.ts | Showing a terminal's text
flow | session-end | sessions | ended collect tidy | 20 | Settles a session whose program ended | server/sessions.ts | Ending a session
flow | turns | sessions | look tell | 700 | Sees whether a session works, waits for an answer or is done | server/sessions.ts | Seeing whether a session waits
flow | away-look | sessions | look tell | 700 | Sees whether the user is away from a project, so that its questions are refused | server/away.ts | Seeing whether you are away
flow | remote | sessions | look | 130 | Sees whether a session is connected for use from another device | server/sessions.ts | Following Remote Control
flow | parallel-scan | sessions | ask compare tell | 15 | Finds sessions started outside this APAD | server/parallel.ts | Finding other sessions
flow | hook-done | sessions | read mark | - | Tells APAD that a turn has ended | server/donehook.ts | Hearing that a turn has ended
flow | hook-turn | sessions | read mark | - | Tells APAD that a session asks or was stopped | server/turnhook.ts | Hearing that a session asks
flow | hook-cutoff | sessions | read answer | - | Tells a session what changed since its model learned | server/cutoffhook.ts | Telling a session what is new
flow | hook-artifact | published | read hand-over wait answer | - | Hands a published page over for its copy | server/artifacthook.ts | Taking in a published page
flow | hook-notes | notes | read wait answer | - | Lets the first prompt wait for the private notes | server/notesstarthook.ts | Getting notes for a new session
flow | hook-tool | reports | read judge answer | - | Looks at what a session is about to run, for the guard of these reports | server/reportguard.ts | Looking at what a session runs
flow | usage | usage | look sum tell | 700 | Reads what the sessions used | server/usage.ts | Reading the usage
flow | usage-probe | usage | ask read | 15 | Asks Claude Code for the limits of the plan | server/usage-native.ts | Asking for the plan's limits
flow | settings-poll | settings | look read apply | 350 | Takes over a changed settings file | server/main.ts | Taking over changed settings
flow | projects-look | projects | list titles | 10 | Looks when each project was used last | server/projectlook.ts | Listing recent projects
flow | rules-scan | projects | list compare | 30 | Compares the projects' rules files with the current ones | server/projectupdate.ts | Comparing rules files
flow | rules-update | projects | claim apply settle | 40 | Brings a project's rules files up to date | server/projectupdate.ts | Updating a project's rules files
flow | gates | projects | look install | 5 | Puts the safety checks into the projects | server/projectgate.ts | Setting up safety checks
flow | git-check | projects | look fetch compare tell | 200 | Sees whether a project is up to date with its git server | server/gitcheck.ts | Checking the online copy
flow | playbook-scan | projects | fetch look tell | 30 | Looks whether there are newer rules | server/playbook.ts | Looking for newer rules
flow | work-look | projects | look tell | 700 | Reads the tasks of the project that is shown | server/work.ts | Reading a project's tasks
flow | penpot | projects | look ask send read | 60 | Puts a project's mockups into the user's Penpot and reads what changed there | server/penpot.ts | Mockups in Penpot
flow | fix | projects | look solve start | 20 | Looks at a problem the page names and starts the session that solves it | server/fixes.ts | Starting Fix it
flow | backup | backup | look account search push | 60 | Sends new commits to a project's private copy | server/backup.ts | Sending work to a private copy
flow | notes-round | notes | look open sync settle | 60 | Brings private notes in step with GitHub | server/notes-portal.ts | Syncing private notes
flow | notes-worker | notes | start job end | 80 | The separate program that works on the notes | server/notes-portal.ts | Working on the notes
flow | artifact-copy | published | take record send answer | 60 | Makes the copy of a published page | server/artifacts.ts | Copying a published page
flow | artifact-retry | published | look send | 5 | Sends the copies that could not be sent before | server/artifacts.ts | Sending copies that wait
flow | update | updates | look download check swap | 15 | Gets a new version and puts it in place | server/update-core.ts | Getting a new version
flow | runtime-keep | updates | look download check | 5 | Keeps the program APAD runs on ready for both systems | server/runtimes.ts | Keeping APAD's runtime ready
flow | faults-collect | reports | look keep | 80 | Collects the problems the sessions noted | server/faults.ts | Collecting problems
flow | reports-round | reports | search queue | 15 | Looks after the reports that wait | server/reports.ts | Looking after waiting reports
wait | git | 120 | git | Git
wait | github-cli | 30 | the GitHub command line program | GitHub's command line program
wait | claude | 60 | Claude Code answering a question of APAD's | Claude Code
wait | python | 120 | Python | Python
wait | other-program | 120 | another program APAD started | Another program
wait | github-answer | 30 | an answer from GitHub | An answer from GitHub
wait | notes-worker | 1800 | the separate program that works on the notes | The program for the notes
wait | server-start | 60 | the new server | The new server
wait | session-close | 30 | a session's program to end | A session's program to end
wait | file-lock | 60 | another program of APAD's to finish with a file | Another program of APAD's
wait | file-held | 10 | a file another program holds open | A file another program holds
wait | penpot-answer | 120 | an answer from the user's Penpot | An answer from Penpot
wait | window | - | an answer in APAD's own window | An answer in APAD's window
`;
export interface Flow { name: string; part: string; steps: string[]; /** 0 = no limit */ most: number; purpose: string; file: string }
export interface Wait { name: string; /** seconds; 0 = it may last */ limit: number; what: string }
export interface Flows { parts: Map<string, string>; whats: Map<string, string>; flows: Map<string, Flow>; waits: Map<string, Wait>; /** "part start" → its short words; empty for a vocabulary's table */ short: Map<string, string> }
export const noFlows = (): Flows => ({ parts: new Map(), whats: new Map(), flows: new Map(), waits: new Map(), short: new Map() });
/** One word of the table; also what a report may show of it. */
export const FLOW_NAME = /^[a-z]+(-[a-z]+)*$/;
/** How many cells a line has without its short words. */
const CELLS: Record<string, number> = { part: 3, what: 3, flow: 7, wait: 4 };
/** The table read. A line that is not whole throws where it is this program's own (`strict`) and is left out in the
 *  table of another release. */
export function parseFlows(lines: readonly string[], strict = false): Flows {
  const out = noFlows();
  for (const l of lines) {
    if (!l.trim()) continue;
    const all = l.split("|").map((x) => x.trim()), n = CELLS[all[0]], short = n && all.length === n + 1 && all[n] ? all.splice(n)[0] : "", [kind, name = "", ...c] = all, num = (x: string | undefined) => (x === "-" ? 0 : /^[1-9]\d{0,5}$/.test(x ?? "") ? Number(x) : NaN);
    const map = { part: out.parts, what: out.whats, flow: out.flows, wait: out.waits }[kind] as Map<string, unknown> | undefined;
    let v: unknown;
    if ((kind === "part" || kind === "what") && c.length === 1 && c[0]) v = c[0];
    if (kind === "wait" && c.length === 2 && !Number.isNaN(num(c[0])) && c[1]) v = { name, limit: num(c[0]), what: c[1] };
    if (kind === "flow" && c.length === 5) {
      const steps = c[1].split(" "), most = num(c[2]);
      if (out.parts.has(c[0]) && steps.length <= 8 && steps.every((s) => FLOW_NAME.test(s) && s.length <= 20) && new Set(steps).size === steps.length && !Number.isNaN(most) && c[3] && c[4]) v = { name, part: c[0], steps, most, purpose: c[3], file: c[4] };
    }
    if (map && v !== undefined && FLOW_NAME.test(name) && name.length <= 20 && !map.has(name)) { map.set(name, v); if (short) out.short.set(`${kind} ${name}`, short); }
    else if (strict) throw new Error(`flows: this line of the table is not whole, or names something twice: ${l.trim()}`);
  }
  return out;
}
/** The table's lines in the text of a release's own copy of this file (its vocabulary is made from its files), without the short words. */
export function tableIn(source: string): string[] {
  const m = source.replace(/\r\n/g, "\n").match(/^export const TABLE = `\n([^`]*)`;$/m);
  return m ? m[1].split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const c = l.split("|"), n = CELLS[c[0].trim()]; return n && c.length > n ? c.slice(0, n).join("|").trimEnd() : l; }) : [];
}
export const FLOWS: Flows = parseFlows(TABLE.split("\n"), true);
