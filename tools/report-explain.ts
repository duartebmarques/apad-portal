// SPEC D123 (g, m) What `./apad reports show` prints beside a report without an error: what the table of server/flows.ts says of
// its flow, steps and wait at the reported version, against what was seen, and where to look first. For a developer who did not
// see the fault. It reads only the validated fields of the report and APAD's own table, and asks nothing.
import type { Flow, Flows } from "../server/flows";
import { farAfter, overAfter } from "../server/flow-judge";
import { ownFrame, type Fields } from "../server/report-schema";

/** Who marks a wait, where the flow does not say it: the place whose call did not end. */
const MARKED_BY: Record<string, string> = {
  git: "run() of server/os.ts, or a Bun.spawnSync", "github-cli": "run() of server/os.ts, or a Bun.spawnSync", claude: "run() of server/os.ts, or a Bun.spawnSync", python: "run() of server/os.ts, or a Bun.spawnSync", "other-program": "run() of server/os.ts, or a Bun.spawnSync",
  "github-answer": "api() of server/github.ts", "notes-worker": "the worker's start in server/notes-portal.ts", "server-start": "shutdown() of server/main.ts, once the new server was started", "session-close": "Session.kill() of server/sessions.ts", "penpot-answer": "send() of server/penpot.ts",
  "file-lock": "a Bun.sleepSync that is called again and again, for a lock that is never given back", "file-held": "held.wait of server/atomic.ts, for a file another program holds open",
};
export const markedBy = (wait: string): string => MARKED_BY[wait] ?? `a call of waiting("${wait}") in server/`;
const LASTED: Record<string, string> = { "<2m": "less than 2 minutes", "2-10m": "2 to 10 minutes", "10-60m": "10 to 60 minutes", "1h+": "more than an hour" };
const CHILD: Record<string, string> = {
  idle: "still ran and did nothing: it waited itself (a question nobody sees, the network, a lock), and the time limit did not end it", busy: "still ran and was working: too much work, or a loop of its own, and the time limit did not end it",
  gone: "had ended already: APAD missed its end (an exit not awaited, or an output that something it started still holds open)",
};
const stepsOf = (f: Fields) => f.steps!.map((x) => { const m = x.match(/^([a-z-]+):([a-z-]+) x(.+)$/)!; return { flow: m[1], step: m[2], times: m[3] }; });
/** The code of a step: from its mark to the next one. */
function code(f: Flow, step: string): string {
  const i = f.steps.indexOf(step), next = f.steps[i + 1], from = i === 0 ? `flow("${f.name}")` : `step("${step}")`;
  return `${f.file}, what runs from ${from} to ${next ? `step("${next}")` : "the flow's end"}`;
}
/** The steps in a row, in words; a round that goes on to the end is said once, from the flow's first step where it has it. */
function inWords(l: { step: string; times: string }[], first: string): string {
  const w = l.map((x) => `${x.step}${x.times === "1" ? "" : ` x${x.times}`}`), n = w.length, round = w.findIndex((_, i) => i > 0 && 2 * i <= n && w.every((x, k) => k < i || x === w[k - i])); if (round < 1) return w.join(" > ");
  const one = w.slice(0, round), at = Math.max(0, l.slice(0, round).findIndex((x) => x.step === first)); return `${[...one.slice(at), ...one.slice(0, at)].join(" > ")}, again and again`;
}
/** The lines, or none for a report that has an error. `from` = whose table it is, in words. */
export function explain(f: Fields, t: Flows, from: string): string[] {
  if (!f.sign) return [];
  const flow = t.flows.get(f.flow!), steps = stepsOf(f), last = steps.at(-1), out: string[] = [`what the table says (server/flows.ts, ${from}), against what was seen:`], say = (k: string, v: string) => out.push(`  ${k}: ${v}`);
  const about = (x: Flow) => `${x.name}: ${x.purpose} (${x.file})`;
  if (f.kind === "user-report") { say("the user says", `${t.whats.get(f.what!)}; part: ${t.parts.get(f.part!)}`); if (flow) { say("flow", about(flow)); say("expected", flow.steps.join(" > ")); } say("look first", flow ? `${flow.file}, the flow ${flow.name}` : `the flows of the part ${f.part}: ${[...t.flows.values()].filter((x) => x.part === f.part).map((x) => `${x.name} (${x.file})`).join(", ") || "none"}`); return out; }
  if (flow) {
    say("flow", about(flow)); say("expected", `${flow.steps.join(" > ")}${flow.most ? `, begun at most ${flow.most} times in 10 minutes without the user` : ""}`);
    const mine = steps.filter((x) => x.flow === flow.name), never = flow.steps.filter((x) => !mine.some((y) => y.step === x));
    say("seen", mine.length ? `${inWords(mine, flow.steps[0])}${never.length ? `; not among the last steps: ${never.join(", ")}` : ""}` : "none of its steps among the last ones");
  }
  const others = [...new Set(steps.filter((x) => x.flow !== flow?.name).map((x) => x.flow))], open = f.open!.filter((x) => !others.includes(x)), lasted = LASTED[f.lasted!] ? `, for ${LASTED[f.lasted!]}` : "";
  if (others.length || (flow && open.length)) say(flow ? "beside it" : "seen", [others.length ? `${flow ? "among the last steps" : "last"} ${others.join(", ")}` : "", open.length ? `open ${open.join(", ")}` : ""].filter(Boolean).join("; "));
  if (f.sign === "loop-in-step" && flow && last) {
    say("what happened", `an endless loop inside the step ${last.step}${lasted}: a processor core was busy, no further step was marked, and the code never waited for anything, so APAD answered nobody`);
    say("look first", `${code(flow, last.step)}: a loop without an await whose end never comes (an index that does not move on, a condition that stays true)`);
  } else if (f.sign === "loop-in-step") {
    say("what happened", `an endless loop${lasted} in code that had waited for something after its last step, so whose it is was not known`);
    const cand = [...new Set([...steps.map((x) => x.flow).reverse(), ...f.open!])].map((n) => t.flows.get(n)!);
    say("look first", cand.length ? `loops without an await, after an await, in the flows seen last or open: ${cand.map((x) => { const s = steps.findLast((y) => y.flow === x.name); return `${x.name}${s ? ` at ${s.step}` : ""} (${x.file})`; }).join(", ")}` : "code that no flow of the table covers: what is not marked with flow() or every()");
  } else if (f.sign === "loop-over-steps") {
    const round = flow ? [...new Set(steps.filter((x) => x.flow === flow.name).map((x) => x.step))] : [];
    say("what happened", `an endless loop that goes through steps again and again${lasted}, without ever waiting, so APAD answered nobody`);
    say("look first", flow ? `${flow.file}, the loop around ${round.length ? round.map((x) => (x === flow.steps[0] ? `flow("${flow.name}")` : `step("${x}")`)).join(" and ") : `the marks of ${flow.name}`}: what should end it, and what puts it back` : "the loop around the last steps");
  } else if (f.sign === "waiting") {
    const [name, state] = f.wait!.split(" "), w = t.waits.get(name)!, [child, how] = f.child!.split(" "), at = flow && steps.findLast((x) => x.flow === flow.name)?.step;
    say("wait", `${name === w.what ? name : `${name}, for ${w.what}`}: limit ${w.limit} s (a caller may allow more); seen: more than ${state === "far-over" ? farAfter(w.limit) : overAfter(w.limit)} s${lasted}, so the limit itself did not work`);
    if (CHILD[how]) say("its program", `${child} ${CHILD[how]}`);
    say("what happened", at ? `the flow stood at the step ${at} and waited for what never came` : flow ? "the flow waited for what never came" : "something waited for what never came; the wait does not say whose it was");
    const whose = flow ? [] : f.open!.map((n) => { const x = t.flows.get(n)!, s = steps.findLast((y) => y.flow === n)?.step; return s ? `${n} at ${s} (${code(x, s)})` : `${n} (${x.file})`; });
    const marks = `the one who marks this wait: ${markedBy(name)}${f.child === "-" ? "" : ", how it sees the end and keeps the limit"}`;
    const there = whose.length ? `the flow${whose.length > 1 ? "s" : ""} open then: ${whose.join("; ")}: which ${w.what} is waited for there` : flow ? `${at ? code(flow, at) : flow.file}: which ${w.what} it waits for` : "";
    say("look first", (how === "gone" ? [marks, there] : [there, marks]).filter(Boolean).join(". Then ")); // (an end that was missed is missed where the wait is marked)
  } else if (f.sign === "repeat" && flow) {
    const mine = steps.filter((x) => x.flow === flow.name), far = flow.steps.findLast((x) => mine.some((y) => y.step === x)) ?? flow.steps[0], next = flow.steps[flow.steps.indexOf(far) + 1];
    const left = flow.steps.slice(0, flow.steps.indexOf(far)).filter((x) => !mine.some((y) => y.step === x)), before = flow.steps.slice(0, flow.steps.indexOf(left[0])).at(-1);
    say("what happened", `it began more than ${flow.most} times in 10 minutes, nothing came of any of them (each ended as "same" or "failed"), and it was not the user's own act`);
    say("look first", `who begins it: the callers of the code around flow("${flow.name}") in ${flow.file} (a timer, an event, or its own end that begins it again)${others.length ? `; ${others.join(" and ")} ran in between and may be what sets it off` : ""}. Then why nothing comes of it: ${left.length ? `it goes${before ? ` from ${before}` : ""} to ${far} without ${left.join(" and ")}, so what ${before ? `${before} meets` : "it meets first"} stops it` : next ? `it gets as far as ${far} and not to ${next}` : `it reaches its last step ${far} and ends as "same" or "failed" there`}`);
  } else if (f.sign === "busy") {
    const own = ownFrame(f.frames); say("what happened", `a processor core was busy for minutes while nothing was asked, shown or got done${lasted}`); say("look first", own !== "-" ? `${own}, and who calls it: ${f.frames!.filter((x) => x !== own && x !== "<other>").join(" < ") || "not seen"}` : "no function of APAD's own was seen; the last steps say what ran");
  } else say("what happened", f.sign === "blocked" ? "APAD stood still without work and without a wait it knows (a dead network drive, a fault below APAD)" : f.sign === "memory" ? "APAD held more than 3 GB; the last steps say what ran" : "APAD gave no answer and nothing more is known");
  if (f.slept === "yes") say("also", "the computer slept in the hour before: a timer, a connection or a time that was measured across that sleep may be behind it");
  return out;
}
