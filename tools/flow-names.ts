// The names of flows and waits in the code against their table (server/flows.ts): a name used that is not in the table, a
// step its flow does not have, and a name of the table that nothing uses are each one line. NOT_YET lists the names whose
// marks are not written yet: it only gets shorter, and a name in it that is used is a line too. tools/report-test.ts runs it.
import type { Flows } from "../server/flows";
export const NOT_YET: { flows: string[]; waits: string[] } = { flows: [], waits: [] };
/** How a name is used: `flow("x")`, `every("x", …)`, `hookFlow("x", …)` in a hook, `waiting("x")`, and a step `<variable of the flow>.step("y")`,
 *  the variable (or what `every` hands to its function) having one name in the whole file, so that other functions may be handed it; the
 *  first step of a flow begins with it. */
const FLOW = /(?<![\w$."'`])(?:flow|every|hookFlow)\(\s*(["'`])([^"'`]*)\1/g, WAIT = /(?<![\w$."'`])waiting\(\s*(["'`])([^"'`]*)\1/g;
const MARKED = /\b([A-Za-z_$][\w$]*)\s*(?:\?\?)?=\s*(?:[\w.]+ \?\? )?(?:flow|hookFlow)\(\s*["'`]([^"'`]*)["'`]\s*[,)]/g, TIMED = /\bevery\(\s*["'`]([^"'`]*)["'`][^\n]*?,\s*(?:async\s*)?\(?([A-Za-z_$][\w$]*)\)?\s*=>/g, STEP = /\b([A-Za-z_$][\w$]*)\??\.step\(\s*(["'`])([^"'`]*)\2/g;
/** Ways past the recorder's marks (recorder.ts markStandstills): calls that stop the server while they last and that it would not see. */
const PAST: [RegExp, string][] = [[/import\s*\{[^}]*\b(?:spawnSync|sleepSync)\b[^}]*\}\s*from\s*["'](?:bun|node:child_process|child_process)["']/g, "use Bun.spawnSync and Bun.sleepSync, which the recorder marks, not an import of them"],
  [/\{[^}=]*\b(?:spawnSync|sleepSync)\b[^}=]*\}\s*=\s*Bun\b/g, "use Bun.spawnSync and Bun.sleepSync, which the recorder marks, not a copy of them"], [/\bAtomics\.wait\(/g, "use held.wait of server/atomic.ts, which the recorder marks"]];
/** `code`: the program's files, name → text. */
export function drift(t: Flows, code: Record<string, string>, notYet = NOT_YET): string[] {
  const out: string[] = [], used = new Set<string>(), waits = new Set<string>(), steps = new Set<string>();
  for (const [file, text] of Object.entries(code)) {
    const at = (i: number) => `${file}:${text.slice(0, i).split("\n").length}`, of = new Map([...[...text.matchAll(MARKED)].map((m) => [m[1], m[2]] as const), ...[...text.matchAll(TIMED)].map((m) => [m[2], m[1]] as const)]);
    for (const m of text.matchAll(FLOW)) { used.add(m[2]); steps.add(`${m[2]}:${t.flows.get(m[2])?.steps[0]}`); if (!t.flows.has(m[2])) out.push(`${at(m.index)}: the flow ${m[2]} is not in the table`); }
    for (const m of text.matchAll(WAIT)) { waits.add(m[2]); if (!t.waits.has(m[2])) out.push(`${at(m.index)}: the wait ${m[2]} is not in the table`); }
    for (const m of text.matchAll(STEP)) { const f = of.get(m[1]); if (!f) continue; steps.add(`${f}:${m[3]}`); if (t.flows.has(f) && !t.flows.get(f)!.steps.includes(m[3])) out.push(`${at(m.index)}: the flow ${f} has no step ${m[3]}`); }
    // the timers of the server say whose they are: `every`, or the name of the flow that begins further in
    if (file === "server/main.ts") for (const m of text.matchAll(/(?<![\w$.])setInterval\((?:\/\* flow: ([a-z-]+) \*\/)?/g)) { if (!m[1]) out.push(`${at(m.index)}: this timer has no name: use every("…"), or write setInterval(/* flow: … */ where the flow begins further in`); else if (!t.flows.has(m[1])) out.push(`${at(m.index)}: the flow ${m[1]} is not in the table`); }
    for (const [re, what] of PAST) if (file !== "server/atomic.ts" || !/Atomics/.test(re.source)) for (const m of text.matchAll(re)) out.push(`${at(m.index)}: ${what}`);
  }
  for (const f of t.flows.values()) {
    if (!used.has(f.name)) { if (!notYet.flows.includes(f.name)) out.push(`the flow ${f.name} is in the table and nothing uses it`); }
    else for (const s of f.steps) if (!steps.has(`${f.name}:${s}`)) out.push(`the step ${f.name}:${s} is in the table and nothing uses it`);
    if (!(f.file in code)) out.push(`the flow ${f.name} names a file that is not here: ${f.file}`);
  }
  for (const w of t.waits.keys()) if (!waits.has(w) && !notYet.waits.includes(w)) out.push(`the wait ${w} is in the table and nothing uses it`);
  for (const x of notYet.flows) if (used.has(x) || !t.flows.has(x)) out.push(`NOT_YET still lists the flow ${x}`);
  for (const x of notYet.waits) if (waits.has(x) || !t.waits.has(x)) out.push(`NOT_YET still lists the wait ${x}`);
  return out;
}
