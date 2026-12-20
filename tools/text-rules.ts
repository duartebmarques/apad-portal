// The wording rules of user-facing text (SPEC R10, R11, D60), without reading any file: tools/text-lint.ts applies them to
// the program, tools/release-notes.ts to the notes, the commit gate (through tools/doc-limits.ts) to a commit's documents.
// a shell instruction aimed at the user
export const BAD: RegExp[] = [
  /\.\/apad\b/, /\bapad (start|stop|open|doctor|check-config|playbook|vendor-runtime|update|integrate|sticktest|selftest)\b/,
  /\bgit (config|submodule|clone|pull|fetch|commit|push)\b/, /\bcurl\s+-/, /\|\s*(ba)?sh\b/, /\bchmod\s/, /\bsudo\s/, /\bexport\s+[A-Z_]+=/,
  /\b(open|use|start) a terminal\b/i, /\bfrom (a|the) terminal\b/i,
  // hand-editing instructions: the Settings / Sign-in forms do that
  /\bedit (the|this|your) (config|file)\b/i, /\b(in|with) a text editor\b/i, /\bsection of the config\b/i, /\bsee the config(uration)? file\b/i, /\bby hand\b/i,
  /\b(open|edit|change)\b[^.]{0,30}\bAPAD\.config\.md\b[^.]{0,30}\b(line|value)\b/i, /\brun\s+`[^`]+`/i, /\btype\s+`(?!\/)[^`]+`/i,
  // R11: Windows-side shell instructions too
  /\bapad\.cmd\s+(start|stop|open|doctor|config|prepare|update|integrate)\b/i, /\b(Set-ExecutionPolicy|Unblock-File|icacls|reg add|winget install)\b/i, /\b(open|start) (a )?(PowerShell|Command Prompt|cmd)( window)?\b/i,
];
// D60: the owner's files live in the PERSONAL folder — no user text may send them to the old places (a root
// `state/`, "the state folder", an `APAD.config.md` next to the program)
export const LAYOUT: RegExp[] = [/(?<![A-Za-z]\/)\bstate\/(?!\/)/, /\bstate folder\b/i, /(?<!PERSONAL[\\/])\bAPAD\.config\.md\b(?! line)/];
/** Would this text be flagged? (selftest negative control) */
export const flags = (text: string) => BAD.some((re) => re.test(text));
/** Would this text be flagged for naming the old place of personal files? (selftest negative control) */
export const flagsLayout = (text: string) => LAYOUT.some((re) => re.test(text));
/** The front page's text for users: what stands above its developer section. */
export const readmeForUsers = (text: string) => text.split(/^## For developers/m)[0];
/** One line per problem of user-facing text; `allow` = the substrings that are fine in this file. */
export function textProblems(f: string, lines: string[], allow: string[] = [], layout = true): string[] {
  const hits: string[] = [];
  lines.forEach((l, i) => {
    let t = l; for (const a of allow) t = t.split(a).join("");
    for (const re of BAD) if (re.test(t)) { hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 140)}`); break; }
    if (layout) for (const re of LAYOUT) if (re.test(t)) { hits.push(`${f}:${i + 1}: names the old place of personal files: ${l.trim().slice(0, 120)}`); break; }
  });
  return hits;
}
