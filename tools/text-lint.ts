// tools/text-lint.ts — R10 guard: user-facing text must never tell the user to run a command in a terminal.
// Scans the portal (web/), helper prompts, README (minus its developer section), the config example, the
// double-click launcher's messages, and server strings that reach the portal. Exit 1 + one line per hit.
// Allow-list: ALLOW below (file → substrings that are fine there, e.g. commands a helper runs itself).
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const APAD_DIR = resolve(import.meta.dir, "..");
// a shell instruction aimed at the user
const BAD: RegExp[] = [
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
const LAYOUT: RegExp[] = [/(?<![A-Za-z]\/)\bstate\/(?!\/)/, /\bstate folder\b/i, /(?<!PERSONAL[\\/])\bAPAD\.config\.md\b(?! line)/];
// R11: words of the other system in texts that only one system shows
const WINDOWS_ONLY: RegExp[] = [/\bapp menu\b/i, /\bhome folder\b/i, /\bsoftware center\b/i, /\bterminal\b/i, /\bchmod\b/, /\bmounted\b/];
const LINUX_ONLY: RegExp[] = [/\bStart menu\b/, /\bExplorer\b/, /\bSmartScreen\b/, /\bPowerShell\b/];
const ALLOW: Record<string, string[]> = {
  // helpers run these themselves (pre-approved); they never ask the user to type them
  "prompts/setup.md": ["./apad doctor", "./apad check-config", "./apad config show", "./apad config set", "./apad config example", "run `./apad doctor`", "run `./apad check-config`", "Run `./apad config example`"],
  "prompts/playbook-sync.md": ["`git status`", "`git diff …`", "`git log …`", "`git add …`", "`git commit -m \"…\"`", "`git push`", "(no `git config`,", "git only here (status/diff/log/add/commit/push)",
    "run `python3 bin/playbook-lint --strict --require-private-terms`"],
  // the task registry shows the exact command before it runs — that is the transparency R10 asks for
  "server/tasks.ts": ["*"],
  // pre-approved tool rules for helper sessions (what the model may run), not text for the user
  "server/sessions.ts": ["Bash(git submodule *)", "Bash(git push)", "Bash(git push *)", "Bash(git config *)", "Bash(git commit *)", "Bash(./apad check-config)", "Bash(./apad doctor)", "Bash(./apad config show)", "Bash(./apad config set *)", "Bash(./apad config example)", "Bash(./apad config * --config*)"],
  "server/main.ts": ["Bash(git status)", "Bash(git diff)", "Bash(git diff *)", "Bash(git log *)", "Bash(git add *)", "Bash(git commit *)", "Bash(git push)",
    // the temp copy's name in a warning becomes the settings file's own name (no place named)
    'w.replace(/settings-check-\\d+\\.md/g, "APAD.config.md")'],
  // git commit message / refs log text, not portal text
  "server/playbook.ts": ["Updated by \`apad playbook repoint\`", "\"apad playbook repoint\"", "`apad playbook bump`"],
};
// server strings: lines that build portal-facing text (json errors / info / notices / doctor JSON details) and, since
// QJ-12, the lines the server prints too: they land in its log, which the portal shows (APAD menu → Log)
const SERVER_FILES = ["server/main.ts", "server/sessions.ts", "server/config.ts", "server/playbook.ts", "server/doctor.ts", "server/projects.ts", "server/usage.ts", "server/integration.ts", "server/release.ts"];
const isServerUserText = (l: string) => !/^\s*(\/\/|\/\*\*|\*)/.test(l); // every non-comment line, printed ones included (argv arrays never match: their words are separately quoted)

// files whose lines are code/argv rather than prose for the user (their user texts are checked by the selftest)
const LAYOUT_SKIP = new Set(["server/sessions.ts"]);
const files: { f: string; lines: string[] }[] = [];
const add = (f: string, text: string) => files.push({ f, lines: text.split("\n") });
for (const n of readdirSync(join(APAD_DIR, "web"))) if (/\.(js|html)$/.test(n)) add(`web/${n}`, readFileSync(join(APAD_DIR, "web", n), "utf8"));
for (const n of readdirSync(join(APAD_DIR, "prompts"))) add(`prompts/${n}`, readFileSync(join(APAD_DIR, "prompts", n), "utf8"));
const readme = readFileSync(join(APAD_DIR, "README.md"), "utf8");
add("README.md", readme.split(/^## For developers/m)[0]);
add("APAD.config.example.md", readFileSync(join(APAD_DIR, "APAD.config.example.md"), "utf8"));
// launcher messages shown graphically (gui …) in tools/open.sh
add("tools/open.sh", readFileSync(join(APAD_DIR, "tools", "open.sh"), "utf8").split("\n").filter((l) => /gui (info|error|question)|notify-send|why=/.test(l)).join("\n"));
// R11: the launcher's messages on both systems (server/cli.ts), the Windows bootstrap and launchers
add("server/cli.ts", readFileSync(join(APAD_DIR, "server", "cli.ts"), "utf8").split("\n").filter((l) => /gui\(|notify\(|why = /.test(l)).join("\n"));
add("tools/bootstrap-bun.ps1", readFileSync(join(APAD_DIR, "tools", "bootstrap-bun.ps1"), "utf8").split("\n").filter((l) => /Box /.test(l)).join("\n"));
for (const f of SERVER_FILES) add(f, readFileSync(join(APAD_DIR, f), "utf8").split("\n").map((l) => (isServerUserText(l) ? l : "")).join("\n"));

// Windows-only texts (the .vbs launchers, the Bun bootstrap, the Windows entry helper) speak Windows
const winTexts: { f: string; lines: string[] }[] = [];
const grab = (f: string, re: RegExp) => { try { winTexts.push({ f, lines: readFileSync(join(APAD_DIR, f), "utf8").split("\n").filter((l) => re.test(l)) }); } catch {} };
grab("tools/bootstrap-bun.ps1", /Box /); grab("Start APAD (Windows).vbs", /MsgBox|"[A-Z][a-z]+ /);
const ent = readFileSync(join(APAD_DIR, "server", "integration.ts"), "utf8"); const vb = ent.slice(ent.indexOf("const ENTRY_VBS"), ent.indexOf("`;", ent.indexOf("const ENTRY_VBS")));
winTexts.push({ f: "server/integration.ts (entry.vbs)", lines: vb.split("\n").filter((l) => /^m = /.test(l)) });
const linTexts = [{ f: "tools/open.sh", lines: files.find((x) => x.f === "tools/open.sh")!.lines }];
const osHits: string[] = [];
for (const { f, lines } of winTexts) lines.forEach((l) => { for (const re of WINDOWS_ONLY) if (re.test(l)) { osHits.push(`${f}: Linux words in a Windows text: ${l.trim().slice(0, 120)}`); break; } });
for (const { f, lines } of linTexts) lines.forEach((l) => { for (const re of LINUX_ONLY) if (re.test(l)) { osHits.push(`${f}: Windows words in a Linux text: ${l.trim().slice(0, 120)}`); break; } });

const hits: string[] = [...osHits];
for (const { f, lines } of files) {
  const allow = ALLOW[f] ?? [];
  if (allow.includes("*")) continue;
  lines.forEach((l, i) => {
    let t = l; for (const a of allow) t = t.split(a).join("");
    for (const re of BAD) if (re.test(t)) { hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 140)}`); break; }
    if (!LAYOUT_SKIP.has(f)) for (const re of LAYOUT) if (re.test(t)) { hits.push(`${f}:${i + 1}: names the old place of personal files: ${l.trim().slice(0, 120)}`); break; }
  });
}
if (import.meta.main) {
  for (const h of hits) console.log(h);
  console.log(hits.length ? `text-lint: FAIL — ${hits.length} problem(s) in user-facing text` : "text-lint: OK — no user-facing shell instructions, no old places of personal files");
  process.exit(hits.length ? 1 : 0);
}
/** Would this server source line be flagged (it reaches the portal or the log)? (selftest negative control, QJ-12) */
export const flagsServerLine = (line: string, f = "server/main.ts") => { if (!isServerUserText(line)) return false; let t = line; for (const a of ALLOW[f] ?? []) t = t.split(a).join(""); return BAD.some((re) => re.test(t)); };
/** Would this text be flagged? (selftest negative control) */
export const flags = (text: string) => BAD.some((re) => re.test(text));
/** Would this text be flagged for naming the old place of personal files? (selftest negative control) */
export const flagsLayout = (text: string) => LAYOUT.some((re) => re.test(text));
export { hits };
