// D123 (n) A session hands over that the user wants to report a problem of APAD. Claude runs this program, by the line of
// prompts/report-ask.md that APAD gives every session it starts:
//   bun server/report-ask.ts --part <part> --what <what> [--flow <flow>] [--when now|earlier]
// Only names of the table (server/flows.ts) are taken, each once; anything else is refused with the choices, and without
// values it prints them. It writes one request into the session's fault folder (PLAYBOOK_FAULT_DIR), which the server
// collects (report-requests.ts); nothing is sent by it, and the user's yes is asked for on APAD's page. At most 3 an hour
// in a session. The same command line is allowed without a question by reportguard.ts, which reads it with parseAsk.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { renameOver, writeAtomic } from "./atomic";
import { FLOWS } from "./flows";
import { bunCommand } from "./hookcommand";

export const WHENS = ["now", "earlier"] as const;
export const ASKS_MAX = 3, ASKS_MS = 3600_000;
export interface Ask { part: string; what: string; flow?: string; when: (typeof WHENS)[number] }
/** What Claude is told to run; null = this folder's path cannot be written for every shell (Windows, a ' in it). */
export const askCommand = (): string | null => bunCommand(import.meta.path, []);

/** The lines every session gets about it (prompts/report-ask.md with the command filled in); "" = the file is not here. */
export function askInstructions(command = askCommand()): string {
  let t = ""; try { t = readFileSync(join(import.meta.dir, "..", "prompts", "report-ask.md"), "utf8").trim(); } catch { return ""; }
  return command ? t.replace("{{command}}", () => command) : t.replace(/run this: \{\{command\}\}\n.*\n/, "tell them to open APAD menu, Problem reports, \"Report a problem\"; it is posted only after their yes there.\n");
}

const list = (m: Map<string, unknown>) => [...m.keys()].join(", ");
/** The words after the program's name; an error names what may stand there and never repeats what stood there. */
export function parseAsk(argv: readonly string[]): Ask | { error: string } {
  const got: Record<string, string> = {}, OPTS = ["--part", "--what", "--flow", "--when"];
  for (let i = 0; i < argv.length; i += 2) {
    const o = OPTS.find((x) => x === argv[i]); if (!o) return { error: `Only ${OPTS.join(", ")} are taken, each with one name; no other words.` };
    if (o in got) return { error: `${o} was given twice.` };
    if (argv[i + 1] === undefined) return { error: `${o} needs a name.` };
    got[o] = argv[i + 1];
  }
  const { "--part": part, "--what": what, "--flow": flow, "--when": when = "now" } = got;
  if (part === undefined || !FLOWS.parts.has(part)) return { error: `--part: one of ${list(FLOWS.parts)}` };
  if (what === undefined || !FLOWS.whats.has(what)) return { error: `--what: one of ${list(FLOWS.whats)}` };
  if (flow !== undefined && FLOWS.flows.get(flow)?.part !== part) { const of = [...FLOWS.flows.values()].filter((f) => f.part === part).map((f) => f.name); return { error: of.length ? `--flow, for the part ${part}: one of ${of.join(", ")}, or leave it out` : `The part ${part} has no --flow: leave it out.` }; }
  const w = WHENS.find((x) => x === when); if (!w) return { error: `--when: one of ${WHENS.join(", ")}` };
  return { part, what, ...(flow !== undefined ? { flow } : {}), when: w };
}
/** Is `command` exactly the line above, with names of the table only? No quotes, no operators, nothing after it. */
export function isAskCommand(command: string, base = askCommand()): boolean {
  if (!base || !command.startsWith(base)) return false;
  const rest = command.slice(base.length); if (rest === "") return true;
  return /^( [a-z-]+)+$/.test(rest) && !("error" in parseAsk(rest.slice(1).split(" ")));
}

/** A request as the server reads it from the fault folder; null = it is none. */
export function readAsk(text: string): (Ask & { time: number }) | null {
  let j: any; try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== "object" || j.v !== 1 || j.source !== "ask" || typeof j.time !== "number" || !Number.isFinite(j.time)) return null;
  if ([j.part, j.what, j.when, j.flow ?? ""].some((x) => typeof x !== "string")) return null;
  const a = parseAsk(["--part", j.part, "--what", j.what, "--when", j.when, ...(j.flow !== undefined ? ["--flow", j.flow] : [])]);
  return "error" in a ? null : { ...a, time: j.time };
}
/** When this session handed a request over (`<usage dir>/<id>.asked`), within the last hour. */
export const askedFile = (usageDir: string, id: string) => join(usageDir, `${id}.asked`);
export function askedTimes(usageDir: string, id: string, now = Date.now()): number[] {
  try { const j = JSON.parse(readFileSync(askedFile(usageDir, id), "utf8")); return Array.isArray(j) ? j.filter((t) => typeof t === "number" && t <= now + 60_000 && now - t < ASKS_MS) : []; } catch { return []; }
}

const MENU = "The user can open APAD menu, Problem reports, \"Report a problem\" instead.";
/** The whole program: what it prints, and its exit code. */
export function run(argv: readonly string[], env: Record<string, string | undefined>, now = Date.now()): { code: number; text: string } {
  const choices = ["A problem of APAD itself, handed over for a report. Give one name for each:",
    "--part", ...[...FLOWS.parts].map(([n, t]) => `  ${n}: ${t}`), "--what", ...[...FLOWS.whats].map(([n, t]) => `  ${n}: ${t}`),
    "--when  now (the last half hour) or earlier (today); now if left out", "--flow  only if you know it; a wrong one is answered with the names of the part", "No other words are taken. Nothing is posted by this: the user sees the report on APAD's page and decides there."].join("\n");
  if (!argv.length) return { code: 0, text: choices };
  const a = parseAsk(argv); if ("error" in a) return { code: 2, text: `Nothing was handed over. ${a.error}` };
  const dir = env.PLAYBOOK_FAULT_DIR ?? "", id = basename(dir).replace(/\.faults$/, "");
  if (!/^[A-Za-z0-9-]{1,64}\.faults$/.test(basename(dir)) || env.APAD_USAGE_DIR !== dirname(dir)) return { code: 1, text: `Nothing was handed over: APAD did not start this session. ${MENU}` };
  try {
    const times = askedTimes(dirname(dir), id, now);
    if (times.length >= ASKS_MAX) return { code: 1, text: `Nothing was handed over: a session hands over at most ${ASKS_MAX} problems an hour. Those of before wait on APAD's page. ${MENU}` };
    if (!statSync(dir).isDirectory()) throw new Error("no folder");
    const name = `${now}-${process.pid}.json`, tmp = join(dir, `.${name}.tmp`);
    writeFileSync(tmp, JSON.stringify({ v: 1, source: "ask", ...a, time: now }), { mode: 0o600 }); renameOver(tmp, join(dir, name));
    writeAtomic(askedFile(dirname(dir), id), JSON.stringify([...times, now]));
  } catch { return { code: 1, text: `Nothing was handed over: APAD's folder for this session cannot be written. ${MENU}` }; }
  return { code: 0, text: "Handed over to APAD; nothing is posted by this. APAD's page now shows the user what comes of it: the whole report, which only their yes there posts (it waits 7 days), or that this problem is reported already. You cannot see which: tell the user to look on APAD's page, not that a report waits. A yes in this chat does not count, and there is nothing more for you to do." };
}
if (import.meta.main) { const r = run(process.argv.slice(2), process.env); console.log(r.text); process.exit(r.code); }
