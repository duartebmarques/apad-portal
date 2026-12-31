// SPEC D126: what the selftest asks of this checkout's documents, all in this one place, quick and without running
// anything: the limits of the files every session loads (so they stay short enough to be read and followed), the wording
// of the front page, the form of the newest release notes. The selftest runs it on the working files, the commit gate on
// the files of a commit, whose documents alone need no new selftest run. `read` gives a file's text, or null.
// A document judged anywhere else would slip past the gate: JUDGED lists them, and tools/rules-test.ts fails when the
// program's code reads a document of this checkout that is not listed.
import { changelogProblems, missingHeadings } from "./release-notes";
import { pictureTextProblems } from "./pictures";
import { docNameProblems, readmeForUsers, textProblems } from "./text-rules";

/** A document: text people and agents read, which no program of APAD runs. CHANGELOG.md is also shown by the program, as
 *  data (server/news.ts): its form is judged below, and no test may depend on its wording. prompts/ and the config example
 *  are Markdown the program uses, so they are code; so are agent/guards.json and agent/lessons.json, which the command check reads. */
export const isDoc = (path: string) => (/^(docs|agent)\//.test(path) && !/^agent\/(guards|lessons)\.json$/.test(path)) || /^(README|CHANGELOG|CONTRIBUTING|SECURITY|CLAUDE)\.md$/.test(path);
/** The documents docProblems judges. */
export const JUDGED = [/^README\.md$/, /^CHANGELOG\.md$/, /^SECURITY\.md$/, /^CLAUDE\.md$/, /^agent\/(private\/)?RULES\.md$/, /^agent\/TOOLS\.md$/, /^agent\/tools\/[\w-]+\.md$/, /^docs\/SPEC\.md$/, /^docs\/spec\/D\d+\.md$/];

export const RULES_CAP = 2000, PRIVATE_RULES_CAP = 1000, TOOL_LINE_CAP = 400, SPEC_LINE_CAP = 1500;
export const RULES = "agent/RULES.md", PRIVATE_RULES = "agent/private/RULES.md", TOOLS = "agent/TOOLS.md", SPEC = "docs/SPEC.md", SPEC_DIR = "docs/spec";

/** One line per problem, naming the file and what to do; never quotes a private line. */
export function docProblems(read: (rel: string) => string | null): string[] {
  const out: string[] = [], seen = new Map<string, string | null>();
  const text = (rel: string) => { if (!seen.has(rel)) seen.set(rel, read(rel)?.replace(/\r\n/g, "\n") ?? null); return seen.get(rel)!; };
  for (const [rel, cap] of [[RULES, RULES_CAP], [PRIVATE_RULES, PRIVATE_RULES_CAP]] as const) {
    const t = text(rel); if (t === null) { if (rel === RULES) out.push(`${rel} is missing`); continue; }
    const n = Buffer.byteLength(t); if (n > cap) out.push(`${rel} has ${n} bytes, the limit is ${cap}: shorten or replace a rule`);
  }
  // the playbook's tools and its template read the first line; every other line is one rule
  const rules = (text(RULES) ?? "").split("\n").filter(Boolean);
  if (rules.length && !/^# RULES — /.test(rules[0])) out.push(`${RULES}:1 is not the playbook's first line (\`# RULES — …\`)`);
  rules.slice(1).forEach((l, i) => { if (!/^- (allowed: \S|([A-Z]+\d+ )?WHEN .+ -> \S)/.test(l)) out.push(`${RULES}:${i + 2} is not \`- WHEN <situation> -> <action>.\` or \`- allowed: <action>\``); });
  // an import is a word of its own outside backticks
  const claude = (text("CLAUDE.md") ?? "").replace(/`[^`\n]*`/g, "");
  for (const rel of [RULES, PRIVATE_RULES]) if (!new RegExp(`(^|\\s)@${rel.replace(/[.]/g, "\\.")}(?=\\s|$)`, "m").test(claude)) out.push(`CLAUDE.md does not import @${rel}`);
  // the tool list: short lines, and each detail file a line names is there
  (text(TOOLS) ?? "").split("\n").forEach((l, i) => {
    const n = [...l].length; if (n > TOOL_LINE_CAP) out.push(`${TOOLS}:${i + 1} has ${n} characters, the limit is ${TOOL_LINE_CAP}: keep the constraint and the command, move the rest to agent/tools/<topic>.md and name that file`);
    for (const m of l.matchAll(/`(agent\/tools\/[\w-]+\.md)`/g)) if (text(m[1]) === null) out.push(`${TOOLS}:${i + 1} names ${m[1]}, which does not exist`);
  });
  // the front page: no command for users, no old place of personal files, its pictures with their texts, and the headings the download hint names
  const readme = text("README.md"); if (readme === null) out.push("README.md is missing");
  else { out.push(...textProblems("README.md", readmeForUsers(readme).split("\n")), ...pictureTextProblems(readme)); for (const h of missingHeadings(readme)) out.push(`README.md has no heading "${h}", which the release page names`); }
  // the spec: a line a search can print, each decision once, and a long one's file under the title its line gives
  const ids = new Map<string, number>();
  (text(SPEC) ?? "").split("\n").forEach((l, i) => {
    const n = [...l].length, d = l.match(/^- (D\d+) (.*)$/), at = `${SPEC}:${i + 1}`;
    if (n > SPEC_LINE_CAP) out.push(`${at} has ${n} characters, the limit is ${SPEC_LINE_CAP}: a longer decision gets its own file (${SPEC_DIR}/D<number>.md, one sentence per line) and one line here with its title and the link`);
    if (!d) return;
    if (ids.has(d[1])) out.push(`${at}: ${d[1]} is already in line ${ids.get(d[1])}`); ids.set(d[1], i + 1);
    const own = d[2].match(/^(.*) \[spec\/(D\d+)\.md\]\(spec\/\2\.md\)$/); if (!own) return;
    const file = text(`${SPEC_DIR}/${own[2]}.md`);
    if (own[2] !== d[1] || file === null) out.push(`${at} names spec/${own[2]}.md, which ${file === null ? "does not exist" : `is not ${d[1]}'s`}`);
    else if (file.split("\n")[0] !== `# ${d[1]} ${own[1]}`) out.push(`${SPEC_DIR}/${own[2]}.md:1 is not \`# ${d[1]} ${own[1]}\`, the title its line in ${SPEC} gives`);
  });
  const log = text("CHANGELOG.md"); out.push(...(log === null ? ["CHANGELOG.md is missing"] : changelogProblems(log)));
  // D142: Claude is named only where it is the fact
  for (const rel of ["README.md", "SECURITY.md", "CHANGELOG.md"]) out.push(...docNameProblems(rel, text(rel) ?? ""));
  return out;
}
