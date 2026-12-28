// tools/text-lint.ts — R10 guard: user-facing text must never tell the user to run a command in a terminal.
// Scans the portal (web/), helper prompts, README (minus its developer section), the config example, the
// double-click launcher's messages, and server strings that reach the portal. Exit 1 + one line per hit.
// D142: the same texts, those of every other server file and the documents name Claude only where it is the fact (nameStep).
// No text sends the person to a session to describe there what APAD knows (SENDS and its list SENT in tools/text-rules.ts).
// Allow-list: ALLOW below (file → substrings that are fine there, e.g. commands a helper runs itself).
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { BAD, docNameProblems, flags, flagsLayout, nameProblems, nameStep, readmeForUsers, sendProblems, textProblems, withoutComments, withoutSent } from "./text-rules";

const APAD_DIR = resolve(import.meta.dir, "..");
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
  // the words of `./apad notes …`, and the first lines of a notes folder, which its developers read
  "server/notes.ts": ["by \\`./apad notes sync\\`", "`./apad notes sync` sends and receives", "`./apad notes init`"],
  "server/artifacts.ts": ["detail: `git fetch: ${", "detail: `git push: ${"], // what the log says beside the plain `why`
  "server/runtimes.ts": ["apad.cmd\" : \"./apad\"} vendor-runtime", '"taken back by hand"'], // the selftest's own hint; a word in the runtime's record
  "server/os.ts": ['["icacls.exe"'], // a program's arguments
  "server/memory-secrets.ts": ["|py|sh|ps1|"], "server/report-schema.ts": ["|html|sh|ps1|"], // endings of file names
  "server/layout.ts": ["its ./apad commands run", "`git add`"], // comments in files that APAD writes
};
// server strings: lines that build portal-facing text (json errors / info / notices / doctor JSON details) and, since
// QJ-12, the lines the server prints too: they land in its log, which the portal shows (APAD menu → Log)
// Every file of the server, as a sentence comes to the page from any of them; not those whose words only the command line prints (cli.ts: its windows, below), nor what a guard answers to a session (reportguard.ts) or code without a sentence (recorder.ts)
const NOT_READ = new Set(["selftest.ts", "cli.ts", "agents-cli.ts", "config-cli.ts", "notes-cli.ts", "playbook-cli.ts", "reportguard.ts", "recorder.ts"]);
const SERVER_ALL = readdirSync(join(APAD_DIR, "server")).filter((n) => n.endsWith(".ts") && n !== "selftest.ts").map((n) => `server/${n}`);
const SERVER_FILES = SERVER_ALL.filter((f) => !NOT_READ.has(f.slice(7)));
const isServerUserText = (l: string) => !/^\s*(\/\/|\/\*\*|\*)/.test(l); // every non-comment line, printed ones included (argv arrays never match: their words are separately quoted)

// files whose lines are code/argv rather than prose for the user (their user texts are checked by the selftest)
const LAYOUT_SKIP = new Set(["server/sessions.ts", "server/layout.ts", "server/migrate.ts"]); // the two last know the old places by their work
const files: { f: string; lines: string[] }[] = [];
const add = (f: string, text: string) => files.push({ f, lines: text.split("\n") });
for (const n of readdirSync(join(APAD_DIR, "web"))) if (/\.(js|html)$/.test(n)) add(`web/${n}`, readFileSync(join(APAD_DIR, "web", n), "utf8"));
for (const n of readdirSync(join(APAD_DIR, "prompts"))) add(`prompts/${n}`, readFileSync(join(APAD_DIR, "prompts", n), "utf8"));
const readme = readFileSync(join(APAD_DIR, "README.md"), "utf8");
add("README.md", readmeForUsers(readme));
add("APAD.config.example.md", readFileSync(join(APAD_DIR, "APAD.config.example.md"), "utf8"));
// launcher messages shown graphically (gui …) in tools/open.sh
add("tools/open.sh", readFileSync(join(APAD_DIR, "tools", "open.sh"), "utf8").split("\n").filter((l) => /gui (info|error|question)|notify-send|why=/.test(l)).join("\n"));
// R11: the launcher's messages on both systems (server/cli.ts), the Windows bootstrap and launchers
add("server/cli.ts", readFileSync(join(APAD_DIR, "server", "cli.ts"), "utf8").split("\n").filter((l) => /box\(|notify\(|notifyAside[()]|why = |\? `APAD stopped|: "APAD stopped/.test(l)).join("\n"));
add("tools/bootstrap-bun.ps1", readFileSync(join(APAD_DIR, "tools", "bootstrap-bun.ps1"), "utf8").split("\n").filter((l) => /Box /.test(l)).join("\n"));
const src = (f: string) => withoutComments(readFileSync(join(APAD_DIR, f), "utf8"));
for (const f of SERVER_FILES) files.push({ f, lines: src(f) });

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
  hits.push(...textProblems(f, withoutSent(f, lines).lines, allow, !LAYOUT_SKIP.has(f)));
}
// D142: who the texts name. Every file of the server and the page: a sentence comes to the page from any of them. prompts/ speak to Claude Code itself
const pages = readdirSync(join(APAD_DIR, "web")).filter((n) => /\.js$/.test(n)).map((n) => `web/${n}`), named = [...pages, ...SERVER_ALL, "tools/update.ts"];
// this line is written into notes that exist already, and an apostrophe would break the command it stands in
for (const f of named) hits.push(...nameProblems(f, src(f), false, f === "server/say.ts" ? [/\bin the memory of Claude on one computer\b/g] : []));
for (const f of ["web/index.html", "tools/open.sh", "tools/bootstrap-bun.ps1"]) hits.push(...nameProblems(f, readFileSync(join(APAD_DIR, f), "utf8").replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, "")).split("\n").map((l) => (/^\s*#/.test(l) ? "" : l))));
// who sends the person to a session; server/say.ts speaks to the session itself
export const SENDERS = [...SERVER_ALL.filter((f) => f !== "server/say.ts"), ...pages, "web/index.html"].map((f) => ({ f, lines: src(f) }));
hits.push(...sendProblems(SENDERS));
hits.push(...docNameProblems("README.md", readme), ...docNameProblems("SECURITY.md", readFileSync(join(APAD_DIR, "SECURITY.md"), "utf8")),
  ...docNameProblems("CHANGELOG.md", readFileSync(join(APAD_DIR, "CHANGELOG.md"), "utf8")), ...docNameProblems("APAD.config.example.md", readFileSync(join(APAD_DIR, "APAD.config.example.md"), "utf8")));
if (import.meta.main) {
  for (const h of hits) console.log(h);
  console.log(hits.length ? `text-lint: FAIL — ${hits.length} problem(s) in user-facing text` : "text-lint: OK — no user-facing shell instructions, no old places of personal files, Claude named only where it is the fact, nobody sent to a session but from the listed places");
  process.exit(hits.length ? 1 : 0);
}
/** Would this server source line be flagged (it reaches the portal or the log)? (selftest negative control, QJ-12) */
export const flagsServerLine = (line: string, f = "server/main.ts") => { if (!isServerUserText(line)) return false; let t = line; for (const a of ALLOW[f] ?? []) t = t.split(a).join(""); return BAD.some((re) => re.test(t)); };
export { docNameProblems, flags, flagsLayout, hits, nameStep, withoutComments };
