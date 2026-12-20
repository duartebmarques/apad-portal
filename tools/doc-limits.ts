// SPEC D126: the limits of the files every session loads, so they stay short enough to be read and followed. One owner
// for the selftest (the working files) and the commit gate (the files of a commit). `read` gives a file's text, or null.
export const RULES_CAP = 2000, PRIVATE_RULES_CAP = 1000;
export const RULES = "agent/RULES.md", PRIVATE_RULES = "agent/private/RULES.md";

/** One line per problem, naming the file and what to do; never quotes a private line. */
export function docProblems(read: (rel: string) => string | null): string[] {
  const out: string[] = [], text = (rel: string) => read(rel)?.replace(/\r\n/g, "\n") ?? null;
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
  return out;
}
