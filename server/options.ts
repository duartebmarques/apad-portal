// The extra options a user or another session gives Claude Code, told apart from a first message among them.
/** How many words an option takes: none, one, one or none, or all up to the next option. */
export type Words = "none" | "one" | "may" | "many";
/** Flags that pick which conversation runs; APAD's own mode flags must not be combined with them. */
export const SESSION_FLAGS = new Set(["-c", "--continue", "-r", "--resume", "--session-id", "--fork-session", "--from-pr", "--teleport"]);
/** The spellings APAD takes for the owner's own denied tools (it merges their values into its own list). */
export const DISALLOWED = /^--disallowed-?tools$/i;
/** Their value is itself a task for Claude. */
const TASK_FLAGS = new Set(["--cloud", "--remote"]);

// Claude Code's --help, 2.1.358, and code.claude.com/docs/en/cli-reference (which names options the help does not)
const TAKES = new Map<string, Words>();
for (const [how, names] of [
  ["none", "-c --continue --fork-session --allow-account-switch --allow-dangerously-skip-permissions --ax-screen-reader --bare --bg --background --brief --chrome --no-chrome --dangerously-skip-permissions --desktop --disable-slash-commands --enable-auto-mode --exclude-dynamic-system-prompt-sections --forward-subagent-text --ide --include-hook-events --include-partial-messages --init --init-only --maintenance --no-session-persistence -p --print --replay-user-messages --restricted --safe-mode --strict-mcp-config --tmux --verbose -v --version -h --help"],
  ["one", "--session-id --advisor --agent --agents --append-subagent-system-prompt --append-subagent-system-prompt-file --append-system-prompt --append-system-prompt-file --autocompact --correlation-id --debug-file --effort --environment --fallback-model --input-format --json-schema --max-budget-usd --max-turns --metadata --model -n --name --output-format --permission-mode --permission-prompt-tool --permission-prompts --plugin-dir --plugin-url --ref --remote-control-session-name-prefix --setting-sources --settings --system-prompt --system-prompt-file --system-prompt-snapshot --teammate-mode"],
  ["may", "-r --resume --from-pr --teleport --cloud --remote -d --debug --prompt-suggestions --remote-control --rc -w --worktree"],
  ["many", "--add-dir --allowedTools --allowed-tools --betas --channels --dangerously-load-development-channels --file --mcp-config --tools"],
] as const) for (const n of names.split(" ")) TAKES.set(n, how);

/** The options a Claude Code's own help lists, with the words each takes: `--a <x>`, `--a [x]`, `-b, --a <x...>`, `--a`. */
export function optionWords(help: string): Map<string, Words> {
  const out = new Map<string, Words>();
  for (const l of help.split(/\r?\n/)) {
    const m = /^ {1,6}((?:-\w, )?--[\w-]+(?:, --[\w-]+)*)(?: ([<[])[^>\]]*?(\.\.\.)?[>\]])?(?: {2}|\s*$)/.exec(l); if (!m) continue;
    for (const n of m[1].split(", ")) out.set(n, !m[2] ? "none" : m[3] ? "many" : m[2] === "<" ? "one" : "may");
  }
  return out;
}

/** The extra options without a first message among them: what every start after the first one gets, so that Claude is never
 *  given the message again; `left` = what was left out, in words, without the text itself. `help` = optionWords of the
 *  installed Claude Code, for options newer than the table. An option neither knows keeps the words after it up to one with
 *  white space in it, which is taken for the message. When that is the very first word, it may as well be the option's
 *  value: both go, because the option alone would take APAD's next option as its value and turn the rest into a message. */
export function optionsOnly(extra: string[], help: ReadonlyMap<string, Words> = new Map()): { keep: string[]; left: string[] } {
  const keep: string[] = [], left = new Set<string>(), word = (i: number) => i < extra.length && (extra[i] === "-" || !extra[i].startsWith("-"));
  const name = (k: string) => (/^-[\w-]{1,60}$/.test(k) ? k : "--…"); // never a text
  for (let i = 0; i < extra.length;) {
    const at = i++, a = extra[at], k = a.split("=")[0];
    if (a === "--") { if (i < extra.length) left.add("the first message"); break; } // only text follows
    if (word(at)) { left.add("the first message"); continue; }
    if (a.includes("=")) { if (TASK_FLAGS.has(k)) left.add(name(k)); else if (!SESSION_FLAGS.has(k)) keep.push(a); continue; }
    const how = TAKES.get(k) ?? help.get(k);
    if (DISALLOWED.test(k)) while (i < extra.length && !extra[i].startsWith("-")) i++; // as takeDisallowed reads it
    else if (how === "one") i++; // Claude Code takes the next word whatever it looks like
    else if (how === "may") { if (word(i)) i++; }
    else if (how === "many") { i++; while (word(i)) i++; }
    else if (!how) {
      while (word(i) && !/\s/.test(extra[i])) i++;
      if (i === at + 1 && word(i)) { left.add(name(k)); while (word(i)) i++; continue; }
    }
    if (SESSION_FLAGS.has(k)) continue;
    if (TASK_FLAGS.has(k)) { left.add(name(k)); continue; }
    keep.push(...extra.slice(at, i));
  }
  return { keep, left: [...left] };
}
