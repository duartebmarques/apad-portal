// ./apad agents [--project DIR] [--check] — SPEC D104 (developer command): the playbook's role profiles as agent types
// in `.claude/agents/`. Without --project: APAD's own checkout and its nested playbook; with it: the playbook that
// project points at. One line per role; --check writes nothing and exits 1 when something would change.
import { resolve } from "node:path";
import { APAD_DIR } from "./layout";
import { changed, describe, projectPlaybook, writeAgents } from "./agents";
import { playbookDir } from "./playbook";

const a = process.argv.slice(2);
const i = a.indexOf("--project"), check = a.includes("--check");
if (a.some((x, k) => x.startsWith("-") && x !== "--check" && x !== "--project" || x === "--project" && !a[k + 1])) { console.log("usage: ./apad agents [--project DIR] [--check]"); process.exit(2); }
const project = i >= 0 ? resolve(a[i + 1]) : APAD_DIR;
const pb = i >= 0 ? projectPlaybook(project) : playbookDir();
if (!pb) { console.log(`agents: ${project} has no playbook pointer (CLAUDE.md or agent/*.md): nothing written`); process.exit(0); }
const r = writeAgents(project, pb, check);
for (const l of r.lines) console.log(`agents: ${describe(l, check)}`);
if (r.note) console.log(`agents: ${r.note}`);
const n = changed(r).length;
console.log(`agents: ${!r.ok ? "FAIL" : check && n ? "OUT OF DATE" : "OK"} — ${r.lines.filter((l) => l.act !== "removed").length} role(s), ${n} ${check ? "to change" : "changed"}`);
process.exit(!r.ok || (check && n) ? 1 : 0);
