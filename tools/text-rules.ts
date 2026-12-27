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

// D142: APAD's own things carry no AI's name; Claude is named only where it is the fact (docs/spec/D142.md). Three steps, in this order:
/** 1. Wrong everywhere: the old names, and texts in which Claude stands for a session. */
const NAME_WRONG = /\b(?:rules for Claude|Claude is working|Claude is at work|(?:ask|tell|may) Claude|Claude sessions?|Claude['’]s (?:own )?memory|by Claude)\b(?! Code| HUD)/i;
/** 2. A session is "a session"; the three places where the program is the fact. Documents that first say what a session is are left out of this step. */
const CC_SESSION = /\bClaude Code sessions?\b/;
const CC_SESSION_OK = [/\bClaude Code session that this APAD did not start\b/g, /\bClaude Code sessions? on this computer\b/g, /\? "a Claude Code session" : "an APAD session"/g];
/** 3. What Claude may be called by; the name left over after these is a mistake. */
const NAME_OK = [/\bClaude Code\b/g, /\bClaude HUD\b/g, /\bClaude app\b/g, /\bClaude Docs?\b/g, /\bClaude(?:['’]s)? API\b/g,
  /\bClaude(?:['’]s)? (?:portable )?(?:sign-in|login|account|plan|command|settings|instructions|messages)\b/g, /\bin to Claude\b/g, /\bClaude keeps its sign-in\b/g, /\bClaude is not signed in\b/g,
  /\bClaude could not be reached\b/g, /\buse Claude as you\b/g, /\bpay Claude per use\b/g, /\bClaude['’]s first questions\b/g, /\bClaude['’]s (?:own )?safety check\b/g,
  /\bClaude can work again\b/g, /\bClaude can go on with another model\b/g, /\bClaude pauses\b/g, /"Claude"/g, /^## Claude\b/g, /\bGitHub, Claude, password\b/g, /\bClaude or GitHub sign-in\b/g];
/** Which of the three steps a text fails; 0 = none. `docs`: a document that says what a session is; `ok`: more names that are fine there. */
export function nameStep(text: string, docs = false, ok: RegExp[] = []): 0 | 1 | 2 | 3 {
  let t = text; for (const re of ok) t = t.replace(re, "");
  if (NAME_WRONG.test(t)) return 1;
  for (const re of CC_SESSION_OK) t = t.replace(re, "");
  if (!docs && CC_SESSION.test(t)) return 2;
  for (const re of NAME_OK) t = t.replace(re, "");
  return /\bClaude\b/.test(t) ? 3 : 0;
}
const NAME_SAYS = ["", "an old name, or Claude where the session or APAD is meant", "\"a session\", not \"a Claude Code session\"", "names Claude where it is not the fact (D142)"];
/** One line per text that names Claude where it should not. */
export const nameProblems = (f: string, lines: string[], docs = false, ok: RegExp[] = []): string[] =>
  lines.flatMap((l, i) => { const n = nameStep(l, docs, ok); return n ? [`${f}:${i + 1}: ${NAME_SAYS[n]}: ${l.slice(Math.max(0, l.search(/\bClaude\b/) - 50)).trim().slice(0, 140)}`] : []; });
/** A source line without its comments: a sign inside quotes begins none. */
export function withoutComments(source: string): string[] {
  let block = false;
  return source.split("\n").map((l) => {
    if (!block && /^\s*(\/\/|\*)/.test(l)) return "";
    let out = "", quote = "";
    for (let i = 0; i < l.length; i++) {
      if (block) { if (l.startsWith("*/", i)) { block = false; i++; } continue; }
      if (quote) { out += l[i]; if (l[i] === "\\") out += l[++i] ?? ""; else if (l[i] === quote) quote = ""; continue; }
      if (l.startsWith("/*", i) && (i === 0 || /[\s,;(){}[\]|]/.test(l[i - 1]))) { block = true; i++; continue; }
      if (l.startsWith("// ", i) && (i === 0 || /\s/.test(l[i - 1]))) break;
      if (l[i] === '"' || l[i] === "`") quote = l[i];
      out += l[i];
    }
    return out;
  });
}
/** The documents a user reads: of the changelog only what is not released yet (what is released stays as it was), where the line that tells the new names holds the old ones. */
export function docNameProblems(f: string, text: string): string[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (f !== "CHANGELOG.md") return nameProblems(f, lines, true);
  let next = false; return nameProblems(f, lines.map((l) => { if (/^## /.test(l)) next = /^## APAD next\s*$/.test(l); return next && !l.startsWith("- **Simpler names:**") ? l : ""; }));
}

// No text may send the person to a session to describe there what APAD knows already: the button "Fix it" stands there, and its session
// is told the facts (server/fixes.ts). A problem worded without any of these words is not found: that is for the reviewer.
const SESSION = String.raw`(?:(?:new|open|running|playbook|Claude|Claude Code) )*session\b`;
const SENDS: RegExp[] = [
  new RegExp(String.raw`(?<!\b(?:not|never|\w+n['’]t) )\b(?:ask|tell|let|have|get) (?:(?:a|an|the|your|another|any|that|this) (?:${SESSION}|AI\b|assistant\b)|Claude\b(?! (?:Code )?(?:HUD|app)\b)|APAD\b|AI\b)`, "i"),
  new RegExp(String.raw`\b(?:a|an|the|another|any|your|one) ${SESSION}(?! (?:that|you)\b)[^.;:"\`]{0,60}?\b(?:can|could|will|does (?:it|that|this)|(?:solves|repairs|mends|saves) (?:it|them|that|this|\$\{))`, "i"),
  /\bopen the playbook and (?:ask|tell|say)\b/i,
  new RegExp(String.raw`\b(?:open|start|use|begin) (?:a|an|another|one) ${SESSION} (?:and|in|there|here|to|for)\b`, "i"),
];
/** Does this text send the person to a session? Tags inside a sentence do not hide it. */
export const sends = (text: string) => { const t = text.replace(/<\/?[a-z][^<>]*>/gi, ""); return SENDS.some((re) => re.test(t)); };
/** What takes the place of such a text: a kind of server/fixes.ts, a session or an action that is there already ("playbook", "update"), APAD's own change of one line ("instructions"). */
type Todo = "git" | "two" | "rules" | "board" | "notes-out" | "notes-folder" | "claude-settings" | "instructions" | "playbook" | "update";
/** One place: its file and its words as they stand in the source. `todo`: it gets its button; `why`: it stays, for this reason. */
export type Sent = { file: string; text: string } & ({ todo: Todo } | { why: string });
/** Every text that sends the person to a session today. An entry covers one place and must match, so the list only gets shorter; at the end no `todo` is left. */
export const SENT: Sent[] = [
  { file: "server/gitcheck.ts", text: "ask a session in this project to combine them", todo: "git" },
  { file: "server/gitcheck.ts", text: "Commit them (or ask a session to)", todo: "git" },
  { file: "server/backup.ts", text: "A session in this project can bring the two together.", todo: "git" },
  { file: "server/projectupdate.ts", text: "Ask a session in ${p.name} to look at that", todo: "git" },
  { file: "server/projectupdate.ts", text: "Ask a session in ${p.name} to run a git status and mend what it reports", todo: "git" },
  { file: "server/projectupdate.ts", text: "Switch it to a branch first (a session there can do that)", todo: "git" },
  { file: "server/projectupdate.ts", text: "Settle it first (a session there can do that)", todo: "git" },
  { file: "server/projectupdate.ts", text: "Open it in a text editor and save it again with the encoding UTF-8, or ask a session in ${p.name} to do that", todo: "rules" },
  { file: "server/work.ts", text: "ask a session of this project to join them into one", todo: "two" },
  { file: "server/notes-portal.ts", text: "ask a session in this project to take it off that list", todo: "notes-out" },
  { file: "server/notes-portal.ts", text: "ask a session in this project to take them off that list", todo: "notes-out" },
  { file: "server/notes-portal.ts", text: "a session in this project can say what they are", todo: "notes-folder" },
  { file: "server/notes-portal.ts", text: "a session in this project can change that", todo: "notes-folder" },
  { file: "server/claude.ts", text: "a session can repair it if you ask", todo: "claude-settings" },
  { file: "server/main.ts", text: "open a session in the Playbook (APAD menu → Rules)", todo: "update" },
  { file: "server/playbook.ts", text: "(a playbook session can finish it)", todo: "playbook" },
  { file: "server/playbook.ts", text: "a playbook session can bring it back", todo: "playbook" },
  { file: "server/playbook.ts", text: "a playbook session can combine them with you", todo: "playbook" },
  { file: "server/playbook.ts", text: "a playbook session can combine them with you", todo: "playbook" }, // the same words at a second place
  { file: "server/suggest.ts", text: "(a playbook session does it)", todo: "playbook" },
  { file: "web/app.js", text: "a playbook session saves ${r.dirty === 1 ? \"it\" : \"them\"} with you", todo: "playbook" },
  { file: "web/app.js", text: "Open the playbook and ask the session to save them.", todo: "playbook" },
  { file: "web/app.js", text: "Open the playbook and ask the session to share them.", todo: "playbook" },
  { file: "web/app.js", text: "Open the playbook and ask the session to combine them.", todo: "playbook" },
  { file: "web/app.js", text: "a session can make that change for you", todo: "instructions" },
  { file: "web/app.js", text: "A session can find out why and put it right with you.", todo: "board" }, // its button stands there, not yet of the shared way
  { file: "web/app.js", text: "To begin, start a session and say what you would like to have.", why: "no problem: a project without any work yet, and the button that starts the session stands beside it" },
  { file: "web/app.js", text: "A new session solves it.", why: "the words below the button Fix it itself" },
  { file: "web/index.html", text: "Open a session in the APAD folder", why: "a button's own words, in a development folder only" },
];
/** A file's lines without the listed places, and the entries for it that match nothing. */
export function withoutSent(f: string, lines: string[], sent: Sent[] = SENT): { lines: string[]; stale: Sent[] } {
  const out = [...lines], stale: Sent[] = [];
  for (const e of sent) { if (e.file !== f) continue; const i = out.findIndex((l) => l.includes(e.text)); if (i < 0) stale.push(e); else out[i] = out[i].replace(e.text, () => ""); }
  return { lines: out, stale };
}
/** One line per text that sends the person to a session and is not listed, and per entry of the list that has no place (any more) or needs none. */
export function sendProblems(files: { f: string; lines: string[] }[], sent: Sent[] = SENT): string[] {
  const idle = (e: Sent, why: string) => `tools/text-rules.ts: SENT has an entry ${why}: ${e.file}: ${e.text}`;
  return [...sent.filter((e) => !files.some((x) => x.f === e.file)).map((e) => idle(e, "for a file that is not read")), ...sent.filter((e) => !sends(e.text)).map((e) => idle(e, "that sends nobody to a session")),
    ...files.flatMap(({ f, lines }) => { const r = withoutSent(f, lines, sent); return [...r.stale.map((e) => idle(e, "that matches nothing, take it off")),
      ...r.lines.flatMap((l, i) => (sends(l) ? [`${f}:${i + 1}: sends the person to a session: give it the button Fix it (server/fixes.ts): ${lines[i].trim().slice(0, 140)}`] : []))]; })];
}
