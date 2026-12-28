// D123 Problem reports: the report format, the one owner of what a report may hold (SPEC D123 section 7). A report is
// built ONLY from the enumerated fields below, each value checked against its grammar; no field is copied from free
// text. The validator parses a body back and refuses anything else, so the same file checks a report before it leaves
// an install and again in the receiving workflow of APAD's and the playbook's repositories (the playbook's runs this file
// from APAD's). Node built-ins, server/redact.ts and server/flows.ts only.
//  vocabulary  generated, never tracked (vocabText): the words of APAD's own program code and of the playbook's bin/
//              tools, a fixed list of JavaScript engine and Python error words, the files a frame may name, the
//              playbook's files and rule ids. A release carries it as server/report-vocab.txt (made by ./apad release,
//              listed in the manifest); a development checkout makes it on demand (server/faults.ts reportVocab, cached
//              by HEAD commit in the state folder). Without one no report is built. A message keeps a word only from
//              the much smaller list of APAD's own error texts (template() has the rules); frames use the identifiers.
//  signature   v1- + 12 hex of sha256 over component|kind|errorClass|topFrame|message (agent reports:
//              component|agent-report|defect|where): every install and the workflow compute the same one.
//  formats     v1: the kinds with an error (KINDS), byte for byte as ever. v2 (SPEC D123 m): the kinds without one
//              (SEEN_KINDS), which name flows, steps and waits of server/flows.ts and sizes in steps; their signature
//              keeps the prefix `v1-`, which installed versions read.
// Same code on Linux and Windows (paths of either form are mapped; the vocabulary file is read with either line end).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { noFlows, parseFlows, tableIn, type Flows } from "./flows";
import { SECRET_SHAPES } from "./redact";

export const COMPONENTS = ["apad", "playbook"] as const;
export const KINDS = ["exception", "crash", "hook", "session-start", "client", "tool-crash", "update", "agent-report"] as const;
/** The kinds of format v2: seen without an error, or asked for by the user. */
export const SEEN_KINDS = ["stall", "repeat", "wait", "user-report"] as const;
/** What each of them may say it was noticed by. */
const SIGNS: Record<typeof SEEN_KINDS[number], readonly string[]> = { stall: ["loop-in-step", "loop-over-steps", "busy", "blocked", "memory", "frozen"], repeat: ["repeat"], wait: ["waiting"], "user-report": ["-"] };
export const WAIT_STATES = ["within", "over", "far-over"] as const, CHILDREN = ["git", "github-cli", "claude", "python", "shell", "bun", "other"] as const, CHILD_STATES = ["busy", "idle", "gone"] as const;
export const PROCESSOR = ["0-10", "10-50", "50-90", "90+"] as const, MEMORY = ["<0.5", "0.5-1", "1-3", "3+"] as const, LASTED = ["<2m", "2-10m", "10-60m", "1h+"] as const, ENDED = ["by-itself", "restarted", "not-known"] as const;
export const MAX_STEPS = 12, MAX_OPEN = 4;
export const DEFECTS = ["wrong-rule", "contradiction", "missing-route", "tool-bug", "host-bug"] as const;
/** errno values a report may name (SPEC D123 section 5); the attribution keeps faults with most of them local. */
export const ERRNOS = ["ENOSPC", "EDQUOT", "EACCES", "EPERM", "ENOENT", "EBUSY", "ENOTEMPTY", "EIO", "EROFS", "EEXIST", "ENOMEM", "EPIPE", "EMFILE",
  "ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ENETUNREACH", "EADDRINUSE",
  "ConnectionRefused", "ConnectionClosed", "FailedToOpenSocket", "UnableToConnect"] as const; // the last four: older Bun's fetch codes
export const OSES = ["linux", "windows", "macos"] as const, ARCHES = ["x64", "arm64"] as const;
export const COUNT_BUCKETS = ["1", "2-5", "6-20", "20+"] as const, DAY_BUCKETS = ["0", "1-7", "8-30", "30+"] as const;
/** A release's tag (D136): `v1.2.0`, a pre-release `v1.2.0-pre.1`; before 1.0.0 `v<commit date>-<short commit>`. */
export const TAG = "v(?:\\d{4}\\.\\d{2}\\.\\d{2}-[0-9a-f]{7}|[1-9]\\d{0,2}\\.(?:0|[1-9]\\d{0,3})\\.(?:0|[1-9]\\d{0,3})(?:-pre\\.[1-9]\\d{0,3})?)";
const NUMBER_RE = /^v?([1-9]\d{0,2})\.(\d{1,4})\.(\d{1,4})(?:-pre\.(\d{1,4}))?$/;
/** A version as people see it: a program manifest names a numbered one by its tag, "v1.2.0" (so that an install from
 *  before D136 knows the version it downloaded as the one it was offered). */
export const shown = (v: string) => (NUMBER_RE.test(v) ? v.replace(/^v/, "") : v);
/** Is this version (or tag) a version number, not a date version? */
export const numbered = (v: string) => NUMBER_RE.test(v);
/** Which of two release tags or versions is newer: > 0 = `a`, < 0 = `b`, 0 = the same, null = not decided (two date
 *  versions of one day). Numbers by the numbers, a pre-release below its release; every number is newer than every date
 *  version (none was made after 1.0.0); date versions by their day. */
export function versionOrder(a: string, b: string): number | null {
  const x = a.match(NUMBER_RE), y = b.match(NUMBER_RE);
  if (x && y) { for (let i = 1; i <= 4; i++) { const d = Number(x[i] ?? 1e9) - Number(y[i] ?? 1e9); if (d) return d; } return 0; }
  if (x || y) return x ? 1 : -1;
  const day = (v: string) => v.replace(/^v/, "").replace(/[-.]/g, "").slice(0, 8), d = day(a), e = day(b);
  return a === b ? 0 : d === e ? null : d > e ? 1 : -1;
}
/** The newest of these tags (two of one day: by their text), undefined = none. */
export const newestVersion = (vs: string[]): string | undefined => vs.filter((v) => VERSION_RE.test(v)).sort((a, b) => versionOrder(a, b) ?? (a < b ? -1 : 1)).pop();
export const VERSION_RE = new RegExp(`^${TAG}$`), TOOL_VERSION_RE = /^\d+\.\d+\.\d+$/, CLASS_RE = /^[A-Z][A-Za-z]{2,40}(Error|Exception)$/;
export const IDENT_RE = /^[A-Za-z_$][\w$]{0,60}$/, RULE_RE = /^[A-Z]{2,3}\d{1,3}$/, SIG_RE = /^v1-[0-9a-f]{12}$/;
export const MAX_FRAMES = 8, MAX_MESSAGE = 160;
/** Q2: a fault with any frame here, or an agent's report about one of these files, goes only as a private vulnerability report (`fns` absent = the whole file). The
 *  secrets form's handler is inline in main.ts `api` and is covered only through config.ts setConfigValues. */
export const SECURITY_SITES: { file: string; fns?: string[] }[] = [
  { file: "server/main.ts", fns: ["tokenOk", "originOk", "hostOk", "serveView", "loadToken", "headerToken"] },
  { file: "server/artifacts.ts", fns: ["make", "check"] }, // ViewKeys
  { file: "tools/leak-check.ts" }, { file: "server/redact.ts" }, { file: "server/github.ts" },
  { file: "server/os.ts", fns: ["peerOf", "linuxPeer", "windowsPeer"] }, // which program asks for a post (D123 l)
  { file: "server/release.ts", fns: ["auth", "get"] }, { file: "server/config.ts", fns: ["setConfigValues"] },
];
/** Words of JavaScript engine (JavaScriptCore, V8) and Python error messages; written into the vocabulary's [engine]
 *  section. Only words: no names, no paths. */
export const ENGINE_WORDS = `a able about access accessed after already an and argument arguments array as assign assignment at attribute
  bad base be before body broken buffer but by call called calls can cannot circular class closed code connect connection
  constant constructor could data decode decoding defined denied device directory division does done during element empty end
  entry error errno evaluating exceeded exist exists expected expecting failed fetch file files find for found from function
  given got has have identifier immutable import in index initialization input instance int integer interrupted invalid is
  it item iterable iterator json key length limit list literal loaded local long many match maximum memory method missing module
  must name no non none not null number object of on only open operand operation or out parse parsed path permission point
  property properties range read reading reached readonly reference refused reset resolve response result root s self set
  size socket space stack status str string such support supported syntax that the this time timed timeout to token too type
  unable undefined unexpected unexpectedly unknown unpack unsupported url using value values was were with without write zero
  AbortError AggregateError AssertionError AttributeError BlockingIOError BrokenPipeError Cannot ConnectionError
  ConnectionRefusedError ConnectionResetError DOMException Errno EvalError Exception FileExistsError FileNotFoundError
  IndexError InterruptedError InvalidStateError IsADirectoryError JSON KeyError LookupError Maximum MemoryError
  ModuleNotFoundError NameError NoneType NotADirectoryError NotFoundError NotImplementedError OSError OverflowError Parse
  PermissionError RangeError RecursionError ReferenceError RuntimeError SyntaxError SystemError TimeoutError Traceback
  TypeError URIError Unable UnicodeDecodeError UnicodeError Unexpected ValueError ZeroDivisionError`.split(/\s+/).filter(Boolean);

// ---------------- the vocabulary ----------------
/** words: identifiers and words of APAD's code (frame functions, error classes); messages: the much smaller list a
 *  message may keep (the words of APAD's own error texts and the playbook tools' ERROR lines, the engine words, the
 *  error codes); files, places, rules: what a frame or an agent's `where` may name. */
export interface Vocab { words: Set<string>; messages: Set<string>; files: Set<string>; places: Set<string>; rules: Set<string>; /** the flows, waits, parts and kinds of trouble a v2 report may name */ flows: Flows; sections: Map<string, string[]> }
export const VOCAB_FILE = join(import.meta.dir, "report-vocab.txt");
/** The vocabulary file: `[section]` lines, then one entry per line (`#` lines are comments). */
export function parseVocab(text: string): Vocab {
  const sections = new Map<string, string[]>(); let cur: string[] | null = null;
  for (const l of text.split(/\r?\n/)) {
    if (!l || l.startsWith("#")) continue;
    const m = l.match(/^\[([a-z-]+)\]$/);
    if (m) { cur = []; sections.set(m[1], cur); continue; }
    if (cur) cur.push(l);
  }
  const of = (...n: string[]) => new Set(n.flatMap((x) => sections.get(x) ?? []));
  const messages = of("messages", "playbook-messages", "engine"); for (const e of ERRNOS) messages.add(e);
  return { words: of("words", "engine", "playbook-words"), messages, files: of("files", "playbook-files"), places: of("files", "playbook-places"), rules: of("rules"), flows: parseFlows(sections.get("flows") ?? []), sections };
}
let cached: Vocab | null = null;
export function loadVocab(file = VOCAB_FILE): Vocab { if (file !== VOCAB_FILE) return parseVocab(readFileSync(file, "utf8")); return (cached ??= parseVocab(readFileSync(file, "utf8"))); }

const WORD = /^[A-Za-z][A-Za-z0-9_]{1,40}$/;
/** Word tokens of a text: whole runs of letters, digits and _ that start with a letter, 2 to 41 characters (a longer
 *  run, a hash or a key, gives none). */
export function wordsOf(text: string): string[] { return (text.match(/[A-Za-z0-9_]+/g) ?? []).filter((w) => WORD.test(w)); }
const CODE_EXT = /\.(ts|js|mjs|cjs|html|sh|ps1|vbs|cmd)$/;
/** The files a frame may name: APAD's program code (with the libraries it ships), not its texts or data. */
export const isCodeFile = (rel: string) => CODE_EXT.test(rel) && !/\s/.test(rel); // a frame is one word in the body
const SCRIPTS = new Set(["apad", "Start APAD", "PROGRAM.files"]);
/** Whose words go into [words]: APAD's own code and data, not its prose (docs, *.md), not the shipped libraries. */
export const isWordSource = (rel: string) => !rel.startsWith("web/vendor/") && !rel.startsWith("docs/") && !rel.endsWith(".md") && rel !== "server/report-vocab.txt"
  && (CODE_EXT.test(rel) || /\.(json|txt|css|desktop)$/.test(rel) || SCRIPTS.has(rel));
export interface VocabSources {
  /** APAD's install set (relative paths) and a reader */
  apad: { files: string[]; read: (rel: string) => string | null };
  /** the playbook at the commit APAD points at; null = not present here (its sections are left out) */
  playbook: { files: string[]; read: (rel: string) => string | null } | null;
}
const LIT = /(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
const litWords = (lit: string) => wordsOf(lit.replace(/\$\{[^}]*\}|\{[^}]*\}/g, " ")); // no ${…} / {…} interpolation
/** The words of APAD's own error texts: the string literals right after `new …Error(` or `throw ` in a code file. */
export function errorTextWords(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/(?:\bnew\s+[A-Za-z_$]*(?:Error|Exception)\s*\(|\bthrow\s+)\s*(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) out.push(...litWords(m[2]));
  return out;
}
/** The words of a playbook tool's ERROR lines: the string literals on a line that says ERROR. */
export function errorLineWords(code: string): string[] {
  const out: string[] = [];
  for (const line of code.split(/\r?\n/)) if (line.includes("ERROR")) for (const m of line.matchAll(LIT)) out.push(...litWords(m[2]));
  return out;
}
/** The vocabulary text from its sources (deterministic: sorted, "\n" line ends; the same sources give the same bytes). */
export function vocabText(src: VocabSources): string {
  const sorted = (s: Iterable<string>) => [...new Set(s)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const words = new Set<string>(), messages = new Set<string>(), files: string[] = [];
  for (const f of src.apad.files) {
    if (isCodeFile(f)) files.push(f);
    if (!isWordSource(f)) continue;
    const t = src.apad.read(f); if (t === null || t.includes("\0")) continue;
    for (const w of wordsOf(t)) words.add(w);
    if (isCodeFile(f) && !f.startsWith("web/vendor/")) for (const w of errorTextWords(t)) messages.add(w); // code only: no json, css, txt or desktop words
  }
  const out = ["# APAD problem report vocabulary (SPEC D123): generated from APAD's program and its playbook, never edited or tracked.",
    "[words]", ...sorted(words), "[engine]", ...sorted(ENGINE_WORDS), "[files]", ...sorted(files), "[messages]", ...sorted(messages)];
  const table = tableIn(src.apad.files.includes("server/flows.ts") ? src.apad.read("server/flows.ts") ?? "" : ""); if (table.length) out.push("[flows]", ...table);
  if (src.playbook) {
    const pw = new Set<string>(), bin = src.playbook.files.filter((f) => /^bin\/[A-Za-z0-9_.-]+$/.test(f)), rules = new Set<string>();
    const pm = new Set<string>();
    for (const f of bin) { const t = src.playbook.read(f); if (t !== null && !t.includes("\0")) { for (const w of wordsOf(t)) pw.add(w); for (const w of errorLineWords(t)) pm.add(w); for (const w of errorTextWords(t)) pm.add(w); } }
    for (const f of src.playbook.files.filter((x) => x.endsWith(".md"))) for (const m of (src.playbook.read(f) ?? "").matchAll(/^- ([A-Z]{2,3}\d{1,3}) /gm)) rules.add(m[1]);
    out.push("[playbook-words]", ...sorted(pw), "[playbook-messages]", ...sorted(pm), "[playbook-files]", ...sorted(bin), "[playbook-places]", ...sorted(src.playbook.files), "[rules]", ...sorted(rules));
  }
  return out.join("\n") + "\n";
}
/** Is this a vocabulary a report can be built from (APAD's words and frame files present)? An empty one (none here)
 *  is not: building refuses rather than send a message it could not check. */
export const usable = (v: Vocab) => v.words.size > 0 && v.files.size > 0;
/** Sections of `fresh` that differ from `current` (a section absent from `fresh` is not compared: the playbook is not here). */
export function vocabDiff(current: string, fresh: string): string[] {
  const a = parseVocab(current).sections, b = parseVocab(fresh).sections, out: string[] = [];
  for (const [name, entries] of b) {
    const had = a.get(name) ?? [];
    if (had.join("\n") === entries.join("\n")) continue;
    const add = entries.filter((x) => !had.includes(x)), drop = had.filter((x) => !entries.includes(x));
    out.push(`[${name}]: ${add.length} new (${add.slice(0, 3).join(", ")}${add.length > 3 ? ", …" : ""}), ${drop.length} gone (${drop.slice(0, 3).join(", ")}${drop.length > 3 ? ", …" : ""})`);
  }
  return out;
}

// ---------------- the fields ----------------
/** `p` relative to `root` with "/" separators, or null when not inside. Either path form on either system; a drive or
 *  UNC root compares without case. A `file://` URL is read as its path. */
export function relTo(p: string, root: string): string | null {
  const norm = (x: string) => x.replace(/^file:\/\/\/?/, (m) => (/^[A-Za-z]:/.test(x.slice(m.length)) ? "" : "/")).replace(/\\/g, "/").replace(/\/+$/, "");
  const a = norm(p), r = norm(root);
  if (!r) return null;
  const win = /^[A-Za-z]:\//.test(r + "/") || r.startsWith("//");
  if (!(win ? a.toLowerCase().startsWith(r.toLowerCase() + "/") : a.startsWith(r + "/"))) return null;
  const rel = a.slice(r.length + 1);
  return rel.split("/").some((s) => s === ".." || s === "." || s === "") ? null : rel;
}
const REL_RE = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_. -]+)*$/;
export interface Places {
  apadDir: string; playbookDir: string;
  /** the text of an APAD program file (`bin/…` = the playbook's), by its relative path; null = not readable */
  text: (rel: string) => string | null;
}
/** The places of this install: APAD's folder and its playbook, read from disk. */
export function placesAt(apadDir: string, playbookDir = join(apadDir, "agentic-pipeline-playbook")): Places {
  const memo = new Map<string, string | null>();
  return { apadDir, playbookDir, text: (rel) => {
    if (!memo.has(rel)) { let t: string | null = null; try { t = readFileSync(rel.startsWith("bin/") ? join(playbookDir, ...rel.split("/")) : join(apadDir, ...rel.split("/")), "utf8"); } catch {} memo.set(rel, t); }
    return memo.get(rel)!;
  } };
}
/** A path (absolute, or relative already) as a file a report may name: an APAD program code file or a playbook
 *  `bin/` tool, relative; else null. */
export function mapFile(file: string, v: Vocab, pl: Places, set: "files" | "places" = "files"): string | null {
  const rel = relTo(file, pl.playbookDir) ?? relTo(file, pl.apadDir) ?? (REL_RE.test(file) ? file : null);
  // a playbook path goes in as the playbook's own (bin/x), whichever root it was found under
  const pb = rel !== null && relTo(file, pl.playbookDir) !== null ? rel : null;
  const r = pb ?? rel;
  return r !== null && v[set].has(r) && (pb === null || set === "places" || r.startsWith("bin/")) ? r : null;
}
/** One frame `<file>:<function>` as a report shows it: `<file>:<function>` with the function checked (an identifier
 *  that occurs in that file's own text), `<file>:<other>` when only the file passes, `<other>` when the file does not. */
export function mapFrame(frame: string, v: Vocab, pl: Places): string {
  const i = frame.lastIndexOf(":"), file = i > 0 ? frame.slice(0, i) : frame, fn = i > 0 ? frame.slice(i + 1) : "";
  const rel = mapFile(file, v, pl);
  if (rel === null) return "<other>";
  const t = pl.text(rel);
  return IDENT_RE.test(fn) && v.words.has(fn) && t !== null && new RegExp(`(^|[^\\w$])${fn.replace(/\$/g, "\\$")}($|[^\\w$])`).test(t) ? `${rel}:${fn}` : `${rel}:<other>`;
}
const PUNCT = new Set([..." .,:;=?+-"]);
/** Openers of a quoted, back-ticked or bracketed span and their closers. */
const SPAN: Record<string, string> = { "'": "'", '"': '"', "`": "`", "(": ")", "[": "]", "{": "}", "<": ">", "\u201c": "\u201d", "\u2018": "\u2019", "\u00ab": "\u00bb" };
const CLOSERS = new Set(Object.values(SPAN));
const LETTER = /[A-Za-z]/;
/** An apostrophe inside a word (don't, it's) is no quote. */
const apostrophe = (t: string, i: number) => (t[i] === "'" || t[i] === "\u2019") && LETTER.test(t[i - 1] ?? "") && LETTER.test(t[i + 1] ?? "");
/** Step 1: each quoted, back-ticked or bracketed span becomes "…" whole, its content never looked at; an unclosed one
 *  runs to the end of the line; a closer without its opener is "…" too. */
function dropSpans(line: string): string {
  let out = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (SPAN[c] !== undefined && !apostrophe(line, i)) {
      const close = SPAN[c]; let depth = 1, j = i + 1;
      for (; j < line.length; j++) {
        if (line[j] === close && !apostrophe(line, j)) { if (--depth === 0) break; }
        else if (line[j] === c && close !== c) depth++;
      }
      out += "\u2026"; i = j; continue; // j = the closer, or the line's end
    }
    out += CLOSERS.has(c) && !apostrophe(line, i) ? "\u2026" : c;
  }
  return out;
}
/** Step 2: a run (no white space) holding a path separator becomes "…" together with the rest of the line, whatever
 *  leads into it (`open:/home/…`, `./x`, `~user/x`, `C:\Users\Jane Doe\…`); a run holding an @ (an e-mail address)
 *  becomes "…" alone. */
function dropPaths(line: string): string {
  const runs = line.split(/(\s+)/);
  for (let k = 0; k < runs.length; k++) {
    if (/[\\/]/.test(runs[k])) return runs.slice(0, k).join("") + "\u2026";
    if (runs[k].includes("@") || /[^\s.]\.[^\s.]/.test(runs[k])) runs[k] = "\u2026"; // an e-mail address; a dotted name (budget.xlsx, a.b.c)
  }
  return runs.join("");
}
/** Step 0: a token holding a secret's shape (server/redact.ts SECRET_SHAPES) becomes "…" whole, before anything else. */
function dropSecrets(text: string): string {
  let t = text;
  for (const sh of SECRET_SHAPES) t = t.replace(new RegExp(sh.re.source, "g"), "\u0000");
  return t.includes("\u0000") ? t.split(/(\s+)/).map((r) => (r.includes("\u0000") ? "\u2026" : r)).join("") : t;
}
/** The message as a report may carry it (SPEC D123 b), structural first: (1) quoted, back-ticked and bracketed spans
 *  go whole; (2) a path goes with the rest of its line, an e-mail address whole; then (3) a word of the vocabulary is
 *  kept, a digit run is N, the plain punctuation `.,:;=?+-` stays, every other word, character or symbol is "…"; runs
 *  of "…" and of white space are one; at most 160 characters (cut between tokens). Nothing inside a span or after a
 *  path is ever looked at, so a user's or folder's name never shows, even when it is a word of APAD's.
 *  `template(template(x)) === template(x)`. */
export function template(message: string, v: Vocab): string {
  const parts: string[] = [];
  const push = (t: string) => {
    if (t === " ") { if (parts.length && parts[parts.length - 1] !== " ") parts.push(t); return; }
    if (t === "\u2026" && parts[parts.length - 1] === "\u2026") return; // one "…" for a run of them (not across a space: a word after it stays apart)
    parts.push(t);
  };
  let text = dropSecrets(String(message ?? "")).split(/\r?\n/).map((l) => dropPaths(dropSpans(l))).join(" ");
  // a run of one symbol (the ----- of a key's first line, a ==== line) is one "…"
  text = text.replace(/([^A-Za-z0-9_\s])\1{2,}/gu, "\u2026");
  let first = true;
  for (const m of text.matchAll(/[A-Za-z0-9_]+|[\s\S]/gu)) {
    const t = m[0], at = m.index!;
    if (/^[A-Za-z0-9_]+$/.test(t)) {
      const isFirst = first; first = false;
      if (/^\d+$/.test(t) || t === "N") { push("N"); continue; }
      // (a) a value: right after "=", or right after a ":" that follows something (key:value, C:Users)
      const before = text[at - 1], value = before === "=" || (before === ":" && at >= 2 && !/\s/.test(text[at - 2]));
      // (b) a capitalised word (a name?) only as the message's first word, an error class or an error code
      const capOk = !/^[A-Z]/.test(t) || isFirst || CLASS_RE.test(t) || (ERRNOS as readonly string[]).includes(t);
      push(!value && capOk && WORD.test(t) && v.messages.has(t) ? t : "\u2026");
    }
    else if (/^\s$/u.test(t)) push(" ");
    else push(PUNCT.has(t) ? t : "\u2026");
  }
  while (parts[0] === " ") parts.shift();
  while (parts[parts.length - 1] === " ") parts.pop();
  let s = parts.join("");
  if (s.length > MAX_MESSAGE) { // cut between tokens, the rest marked
    let n = 0, k = 0; while (k < parts.length && n + parts[k].length <= MAX_MESSAGE - 2) n += parts[k++].length;
    const head = parts.slice(0, k); while (head[head.length - 1] === " " || head[head.length - 1] === "\u2026") head.pop();
    s = head.join("") + " \u2026";
  }
  return s;
}
/** The error class a report may name: an errno of the list, else a class name of the vocabulary, else Unknown. */
export function errorClassOf(errorClass: string, errno: string, v: Vocab): string {
  if ((ERRNOS as readonly string[]).includes(errno)) return errno;
  if ((ERRNOS as readonly string[]).includes(errorClass)) return errorClass; // already allow-listed
  return CLASS_RE.test(errorClass) && v.words.has(errorClass) ? errorClass : "Unknown";
}
export const countBucket = (n: number) => (n <= 1 ? "1" : n <= 5 ? "2-5" : n <= 20 ? "6-20" : "20+");
export const dayBucket = (d: number) => (d < 1 ? "0" : d <= 7 ? "1-7" : d <= 30 ? "8-30" : "30+");
export function signature(parts: string[]): string { return "v1-" + createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 12); }
/** Is any of these (mapped) frames at a security-relevant site (SPEC D123 section 9), or is the file an agent's report
 *  names (`where`: no function, so any listed file counts as a whole)? */
export function securitySite(frames: string[], where = ""): boolean {
  return SECURITY_SITES.some((s) => s.file === where) || frames.some((f) => { const i = f.lastIndexOf(":"), file = f.slice(0, i), fn = f.slice(i + 1); return SECURITY_SITES.some((s) => s.file === file && (!s.fns || s.fns.includes(fn))); });
}

// ---------------- building ----------------
export type Component = typeof COMPONENTS[number];
export type SeenKind = typeof SEEN_KINDS[number];
export type Kind = typeof KINDS[number] | SeenKind;
export const isSeen = (kind: string): kind is SeenKind => (SEEN_KINDS as readonly string[]).includes(kind);
/** What was seen of a fault without an error: names of server/flows.ts and plain numbers; absent = not known. */
export interface Seen {
  sign?: string; part?: string; what?: string; flow?: string;
  /** the last steps, oldest first, and how often each came in a row */
  steps?: { flow: string; step: string; times: number }[];
  wait?: { name: string; state: string }; /** other flows that were open */ open?: string[]; child?: { name: string; state: string };
  /** percent of one core; GB; ms */
  processor?: number; memory?: number; lasted?: number; ended?: string; /** the computer slept in the hour before */ slept?: boolean;
}
/** The fields of one report, each already allow-listed. */
export interface Fields {
  component: Component; kind: Kind; version: string; prerelease: "yes" | "no"; os: string; arch: string; bun: string; claudeCode: string;
  errorClass?: string; frames?: string[]; message?: string; defect?: string; where?: string;
  sign?: string; part?: string; what?: string; flow?: string; steps?: string[]; wait?: string; open?: string[]; child?: string; processor?: string; memory?: string; lasted?: string; ended?: string; slept?: string;
  count: string; sessions: string; firstSeen: string;
}
/** What a report is built from: a fault as the journal keeps it plus this install's facts. */
export interface Input {
  component: string; kind: string; version: string; prerelease: boolean; os: string; arch: string; bun: string; claudeCode: string;
  errorClass?: string; errno?: string; frames?: string[]; message?: string; defect?: string; where?: string; seen?: Seen;
  count: number; sessions: number; firstSeenDays: number;
}
const ORDER_FAULT = ["component", "kind", "version", "prerelease", "os", "arch", "bun", "claudeCode", "errorClass", "frames", "message", "count", "sessions", "firstSeen"] as const;
const ORDER_AGENT = ["component", "kind", "version", "prerelease", "os", "arch", "bun", "claudeCode", "defect", "where", "count", "sessions", "firstSeen"] as const;
const ORDER_SEEN = ["component", "kind", "version", "prerelease", "os", "arch", "bun", "claudeCode", "sign", "part", "what", "flow", "steps", "wait", "open", "child", "processor", "memory", "lasted", "ended", "slept", "frames", "count", "sessions", "firstSeen"] as const;
const ORDER_PLUS = ["version", "prerelease", "os", "arch", "count"] as const;
/** A later reporter's comment of a v2 kind says what was seen there too: each case adds evidence. */
const ORDER_PLUS_SEEN = ["version", "prerelease", "os", "arch", "steps", "wait", "processor", "lasted", "count"] as const;
const orderOf = (kind: string | undefined) => (kind === "agent-report" ? ORDER_AGENT : isSeen(kind ?? "") ? ORDER_SEEN : ORDER_FAULT);
/** The first line of a report of each format. */
export const MARKS = ["<!-- apad-report v1 -->", "<!-- apad-report v2 -->"] as const;
export const HEAD = ["<!-- apad-report v1 -->", "**APAD problem report** (sent by APAD with the user's consent)", "| field | value |", "|---|---|"];
const one = <T extends string>(what: string, v: string, list: readonly T[]): T => { if (!list.includes(v as T)) throw new Error(`report field ${what}: ${JSON.stringify(String(v).slice(0, 40))} is not one of ${list.join(", ")}`); return v as T; };
/** The `where` of an agent's report: a program or playbook file, or a rule id the playbook has; else refused. */
export function mapWhere(where: string, v: Vocab, pl: Places): string | null {
  if (RULE_RE.test(where)) return v.rules.has(where) ? where : null;
  return mapFile(where, v, pl, "places");
}
/** Every field allow-listed from `inp`; throws (naming the field) when a value that cannot be replaced is wrong. */
export function fieldsOf(inp: Input, v: Vocab, pl: Places): Fields {
  const kind = one("kind", inp.kind, [...KINDS, ...SEEN_KINDS]);
  const version = inp.version === "dev" || VERSION_RE.test(inp.version) ? inp.version : (() => { throw new Error("report field version: not a release tag or dev"); })();
  const f: Fields = { component: one("component", inp.component, COMPONENTS), kind, version, prerelease: inp.prerelease ? "yes" : "no", os: one("os", inp.os, OSES), arch: one("arch", inp.arch, ARCHES),
    bun: TOOL_VERSION_RE.test(inp.bun) ? inp.bun : "unknown", claudeCode: TOOL_VERSION_RE.test(inp.claudeCode) ? inp.claudeCode : "unknown",
    count: countBucket(inp.count), sessions: countBucket(inp.sessions), firstSeen: dayBucket(inp.firstSeenDays) };
  if (kind === "agent-report") {
    f.defect = one("defect", inp.defect ?? "", DEFECTS);
    const w = mapWhere(inp.where ?? "", v, pl); if (w === null) throw new Error("report field where: not a file of APAD or the playbook, nor a rule id the playbook has");
    f.where = w;
  } else if (isSeen(kind)) {
    Object.assign(f, seenCells(inp.seen ?? {})); f.frames = (inp.frames ?? []).slice(0, MAX_FRAMES).map((x) => mapFrame(x, v, pl));
    if (kind !== "user-report" && !f.part) f.part = v.flows.flows.get(f.flow!)?.part ?? "-";
    for (const k of ORDER_SEEN) if (value(k, cell(k, f), v) === null) throw new Error(`report field ${k}: not one of the names and steps a report may hold`);
    const wrong = together(f, v); if (wrong) throw new Error(`report: ${wrong}`);
  } else {
    f.errorClass = errorClassOf(inp.errorClass ?? "", inp.errno ?? "", v);
    f.frames = (inp.frames ?? []).slice(0, MAX_FRAMES).map((x) => mapFrame(x, v, pl));
    f.message = template(inp.message ?? "", v);
  }
  return f;
}
const sizes = <T extends string>(n: number | undefined, at: number[], names: readonly T[]): string => (n === undefined || !Number.isFinite(n) || n < 0 ? "-" : names[at.filter((x) => n >= x).length]);
/** What was seen, as the cells of a report; a name is taken as it is and judged afterwards (value, together). */
function seenCells(s: Seen) {
  return { sign: s.sign ?? "-", part: s.part ?? "", what: s.what ?? "-", flow: s.flow ?? "-", steps: (s.steps ?? []).slice(-MAX_STEPS).map((x) => `${x.flow}:${x.step} x${countBucket(x.times)}`), wait: s.wait ? `${s.wait.name} ${s.wait.state}` : "-",
    open: (s.open ?? []).slice(0, MAX_OPEN), child: s.child ? `${s.child.name} ${s.child.state}` : "-", processor: sizes(s.processor, [10, 50, 90], PROCESSOR), memory: sizes(s.memory, [0.5, 1, 3], MEMORY),
    lasted: sizes(s.lasted, [120_000, 600_000, 3600_000], LASTED), ended: s.ended ?? "-", slept: s.slept === undefined ? "-" : s.slept ? "yes" : "no" };
}
/** What the fields of a v2 report must say together; null = nothing is wrong. */
function together(f: Fields, v: Vocab): string | null {
  const flow = v.flows.flows.get(f.flow!), last = f.steps![f.steps!.length - 1], [wait, state] = f.wait!.split(" "), user = f.kind === "user-report";
  if (!SIGNS[f.kind as SeenKind].includes(f.sign!)) return `the sign ${f.sign} does not belong to the kind ${f.kind}`;
  if (user !== (f.what !== "-") || (user && f.part === "-")) return "part and what are said by the user's report, and what by no other";
  if ((f.component === "playbook") !== (user && f.part === "playbook")) return "only the user's report about the playbook goes to the playbook";
  if (flow ? f.part !== flow.part : !user && f.part !== "-") return "the part is not the flow's";
  if (!flow && f.sign === "repeat") return `the sign ${f.sign} needs its flow`; // (a loop after a wait may be nobody's that is known)
  if (flow && f.sign === "loop-in-step" && !last?.startsWith(`${f.flow}:`)) return "the last step is not the flow's";
  if (f.sign === "waiting" && (f.wait === "-" || state === "within")) return "a wait that is reported is over its limit";
  if (f.wait !== "-" && state !== "within" && !v.flows.waits.get(wait)?.limit) return "this wait has no limit";
  if (f.frames!.length && f.sign !== "busy") return "only a busy server has frames";
  if (f.open!.includes(f.flow!)) return "the flow is not one of the others that were open";
  return null;
}
/** Of the frames of a busy server the innermost one in APAD's own program: what tells one such fault from another. */
export const ownFrame = (frames: readonly string[] = []): string => frames.find((x) => /^(server|web|tools)\//.test(x) && !x.startsWith("web/vendor/")) ?? "-";
/** The part of the signature that names what it is: never how long, how busy or in which order, which would make many
 *  faults of one. */
const seenPlace = (f: Fields) => (f.sign === "loop-in-step" ? (f.flow === "-" ? "-" : f.steps!.at(-1)!.split(" ")[0]) : f.sign === "waiting" ? f.wait!.split(" ")[0] : f.sign === "busy" ? ownFrame(f.frames) : "-");
const seenSig = (f: Fields) => (f.kind === "user-report" ? [f.component, f.kind, f.part!, f.what!, f.flow!] : [f.component, f.kind, f.flow!, f.sign!, seenPlace(f)]);
const seenName = (f: Fields) => {
  const at = f.flow === "-" ? "" : ` in ${f.flow}`, place = seenPlace(f); if (f.kind === "user-report") return `${f.what} in ${f.part}${f.flow === "-" ? "" : `, ${f.flow}`}`;
  return f.sign === "waiting" ? `waiting for ${place}${at}` : f.sign === "loop-in-step" && place !== "-" ? `loop-in-step in ${place}` : `${f.sign}${at}${f.sign === "busy" && place !== "-" ? ` at ${place}` : ""}`;
};
/** May this report only go privately: a place that guards secrets, or something private that showed? */
export const privateOnly = (f: Pick<Fields, "frames" | "where" | "what">) => securitySite(f.frames ?? [], f.where ?? "") || f.what === "showed-private";
/** What was seen, checked, with its signature; null = a name that is not in the table, or what does not fit together. Made
 *  anew from the fields a report has, each a number or a name: nothing else of what was handed in is kept. `frames`: mapped ones. */
export function seenOf(kind: SeenKind, s: Seen, v: Vocab, frames: string[] = []): { component: Component; seen: Seen; sig: string } | null {
  const user = kind === "user-report", n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : undefined), t = (x: unknown) => (x === undefined ? undefined : typeof x === "string" ? x : "?");
  try {
    const steps = s.steps?.slice(-MAX_STEPS).map((x) => ({ flow: t(x.flow)!, step: t(x.step)!, times: n(x.times) ?? 1 })), pair = (x?: { name: string; state: string }) => x && { name: t(x.name)!, state: t(x.state)! };
    const all: Seen = user ? { part: t(s.part), what: t(s.what), flow: t(s.flow) } : { sign: t(s.sign), part: v.flows.flows.get(t(s.flow) ?? "")?.part, flow: t(s.flow), steps, wait: pair(s.wait), open: s.open?.map((x) => t(x)!).slice(0, MAX_OPEN), child: pair(s.child),
      processor: n(s.processor), memory: n(s.memory), lasted: n(s.lasted), ended: t(s.ended), slept: typeof s.slept === "boolean" ? s.slept : undefined };
    const seen = Object.fromEntries(Object.entries(all).filter(([, x]) => x !== undefined)) as Seen, f = { component: user && seen.part === "playbook" ? "playbook" : "apad", kind, frames, ...seenCells(seen) } as unknown as Fields;
    if (!user) f.part ||= "-";
    if (SEEN_ROWS.some((k) => value(k, cell(k, f), v) === null) || together(f, v)) return null;
    return { component: f.component, seen, sig: sigOf(f) };
  } catch { return null; }
}
const SEEN_ROWS = ["sign", "part", "what", "flow", "steps", "wait", "open", "child", "processor", "memory", "lasted", "ended", "slept"] as const;
export const topFrame = (f: Pick<Fields, "frames">) => f.frames?.[0] ?? "-";
export const sigOf = (f: Fields) => (f.kind === "agent-report" ? signature([f.component, "agent-report", f.defect!, f.where!]) : isSeen(f.kind) ? signature(seenSig(f)) : signature([f.component, f.kind, f.errorClass!, topFrame(f), f.message!]));
export const titleOf = (f: Fields, sig = sigOf(f)) => (f.kind === "agent-report" ? `[report] ${f.component} agent-report: ${f.defect} in ${f.where} (${sig})` : isSeen(f.kind) ? `[report] ${f.component} ${f.kind}: ${seenName(f)} (${sig})` : `[report] ${f.component} ${f.kind}: ${f.errorClass} in ${topFrame(f)} (${sig})`);
const cell = (k: string, f: Fields): string => {
  if (k === "frames") return f.frames!.length ? f.frames!.map((x) => `\`${x}\``).join(" ") : "-";
  if (k === "steps") return f.steps!.join(", ") || "-";
  if (k === "open") return f.open!.join(" ") || "-";
  if (k === "message") return f.message ? `\`${f.message}\`` : "-";
  return String((f as any)[k]);
};
/** The issue: title and body (SPEC D123 section 7 grammar). */
export function build(inp: Input, v: Vocab, pl: Places): { title: string; body: string; sig: string; fields: Fields } {
  if (!usable(v)) throw new Error("report: there is no report vocabulary here, so no report is built");
  const f = fieldsOf(inp, v, pl), sig = sigOf(f);
  const body = [isSeen(f.kind) ? MARKS[1] : HEAD[0], `<!-- apad-sig: ${sig} -->`, ...HEAD.slice(1), ...orderOf(f.kind).map((k) => `| ${k} | ${cell(k, f)} |`)].join("\n") + "\n";
  return { title: titleOf(f, sig), body, sig, fields: f };
}
/** A later reporter's comment (one per install and signature); `regression` = seen again after the fix; `seen` (with the
 *  vocabulary): for a report of a v2 kind. */
export function buildComment(sig: string, inp: Pick<Input, "version" | "prerelease" | "os" | "arch" | "count">, regression = false, seen?: { seen: Seen; v: Vocab }): string {
  if (!SIG_RE.test(sig)) throw new Error("report comment: not a report signature");
  const version = inp.version === "dev" || VERSION_RE.test(inp.version) ? inp.version : (() => { throw new Error("report field version: not a release tag or dev"); })();
  const f: Record<string, string> = { version, prerelease: inp.prerelease ? "yes" : "no", os: one("os", inp.os, OSES), arch: one("arch", inp.arch, ARCHES), count: countBucket(inp.count) };
  const order = seen ? ORDER_PLUS_SEEN : ORDER_PLUS;
  if (seen) { const c = seenCells(seen.seen) as unknown as Fields; for (const k of ["steps", "wait", "processor", "lasted"] as const) { f[k] = cell(k, c); if (value(k, f[k], seen.v) === null) throw new Error(`report field ${k}: not one of the names and steps a report may hold`); } }
  return [`<!-- apad-report-plus ${seen ? "v2" : "v1"} sig=${sig} -->`, HEAD[2], HEAD[3], ...order.map((k) => `| ${k} | ${f[k]} |`), ...(regression ? ["seen again after the fix"] : [])].join("\n") + "\n";
}

// ---------------- validating ----------------
export type Checked<T> = { ok: true; fields: T; sig: string } | { ok: false; error: string };
const lines = (text: string) => { const l = String(text ?? "").replace(/\r\n/g, "\n").split("\n"); if (l[l.length - 1] === "") l.pop(); return l; };
function rows(ls: string[], order: readonly string[]): Record<string, string> | string {
  if (ls.length !== order.length) return `${ls.length} table rows where ${order.length} belong`;
  const out: Record<string, string> = {};
  for (let i = 0; i < order.length; i++) {
    const m = ls[i].match(/^\| ([A-Za-z]+) \| (.+) \|$/);
    if (!m || m[1] !== order[i]) return `row ${i + 1} is not the ${order[i]} row`;
    out[m[1]] = m[2];
  }
  return out;
}
/** A field value back from its cell; null = outside its grammar. */
function value(k: string, c: string, v: Vocab): string | string[] | null {
  const inList = (list: readonly string[]) => (list.includes(c) ? c : null);
  switch (k) {
    case "component": return inList(COMPONENTS); case "kind": return inList([...KINDS, ...SEEN_KINDS]); case "prerelease": return inList(["yes", "no"]);
    case "os": return inList(OSES); case "arch": return inList(ARCHES); case "defect": return inList(DEFECTS);
    case "count": case "sessions": return inList(COUNT_BUCKETS); case "firstSeen": return inList(DAY_BUCKETS);
    case "version": return c === "dev" || VERSION_RE.test(c) ? c : null;
    case "bun": case "claudeCode": return c === "unknown" || TOOL_VERSION_RE.test(c) ? c : null;
    case "errorClass": return c === "Unknown" || (ERRNOS as readonly string[]).includes(c) || (CLASS_RE.test(c) && v.words.has(c)) ? c : null;
    case "where": return (RULE_RE.test(c) ? v.rules.has(c) : v.places.has(c)) ? c : null;
    case "message": {
      if (c === "-") return "";
      const m = c.match(/^`([^`]+)`$/);
      return m && m[1].length <= MAX_MESSAGE && template(m[1], v) === m[1] ? m[1] : null;
    }
    case "sign": return inList(["-", ...Object.values(SIGNS).flat()]); case "part": return c === "-" || v.flows.parts.has(c) ? c : null; case "what": return c === "-" || v.flows.whats.has(c) ? c : null; case "flow": return c === "-" || v.flows.flows.has(c) ? c : null;
    case "processor": return inList(["-", ...PROCESSOR]); case "memory": return inList(["-", ...MEMORY]); case "lasted": return inList(["-", ...LASTED]); case "ended": return inList(["-", ...ENDED]); case "slept": return inList(["-", "yes", "no"]);
    case "wait": { const [n, st, more] = c.split(" "); return c === "-" || (v.flows.waits.has(n) && (WAIT_STATES as readonly string[]).includes(st) && more === undefined) ? c : null; }
    case "child": { const [n, st, more] = c.split(" "); return c === "-" || ((CHILDREN as readonly string[]).includes(n) && (CHILD_STATES as readonly string[]).includes(st) && more === undefined) ? c : null; }
    case "open": { const l = c === "-" ? [] : c.split(" "); return l.length <= MAX_OPEN && l.every((x) => v.flows.flows.has(x)) && new Set(l).size === l.length ? l : null; }
    case "steps": {
      const l = c === "-" ? [] : c.split(", ");
      return l.length <= MAX_STEPS && l.every((x) => { const m = x.match(/^([a-z-]+):([a-z-]+) x(.+)$/); return !!m && !!v.flows.flows.get(m[1])?.steps.includes(m[2]) && (COUNT_BUCKETS as readonly string[]).includes(m[3]); }) ? l : null;
    }
    case "frames": {
      if (c === "-") return [];
      const fs = c.split(" ");
      if (fs.length > MAX_FRAMES) return null;
      const out: string[] = [];
      for (const x of fs) {
        const m = x.match(/^`([^`]+)`$/); if (!m) return null;
        const f = m[1]; if (f === "<other>") { out.push(f); continue; }
        const i = f.lastIndexOf(":"), file = f.slice(0, i), fn = f.slice(i + 1);
        if (i <= 0 || !v.files.has(file) || !(fn === "<other>" || (IDENT_RE.test(fn) && v.words.has(fn)))) return null;
        out.push(f);
      }
      return out;
    }
  }
  return null;
}
/** An issue body back into its fields, or why it is not one APAD made. Nothing beyond the grammar is accepted. */
export function validate(body: string, v: Vocab): Checked<Fields> {
  if (!usable(v)) return { ok: false, error: "there is no report vocabulary to check it against" };
  const ls = lines(body);
  const format = MARKS.indexOf(ls[0] as typeof MARKS[number]); if (format < 0) return { ok: false, error: "no report marker on the first line" };
  const s = (ls[1] ?? "").match(/^<!-- apad-sig: (v1-[0-9a-f]{12}) -->$/); if (!s) return { ok: false, error: "no signature line" };
  for (let i = 1; i < HEAD.length; i++) if (ls[i + 1] !== HEAD[i]) return { ok: false, error: `line ${i + 2} is not the report's own` };
  const kind = (ls[HEAD.length + 2] ?? "").match(/^\| kind \| (.+) \|$/)?.[1];
  if (isSeen(kind ?? "") !== (format === 1)) return { ok: false, error: "the kind does not belong to this format" };
  const r = rows(ls.slice(HEAD.length + 1), orderOf(kind));
  if (typeof r === "string") return { ok: false, error: r };
  const f: any = {};
  for (const [k, c] of Object.entries(r)) { const x = value(k, c, v); if (x === null) return { ok: false, error: `the ${k} value is outside its grammar` }; f[k] = x; }
  if (format === 1) { const wrong = together(f as Fields, v); if (wrong) return { ok: false, error: wrong }; }
  const sig = sigOf(f as Fields);
  if (sig !== s[1]) return { ok: false, error: "the signature does not match the fields" };
  return { ok: true, fields: f as Fields, sig };
}
/** A title back against its body's fields. */
export const validTitle = (title: string, f: Fields) => title === titleOf(f);
/** A later reporter's comment back into its fields (and whether it says seen again after the fix); `format` = the
 *  report's it is about. One of a v2 report names flows, so it needs the vocabulary. */
export function validateComment(body: string, v?: Vocab): Checked<Record<string, string> & { regression: boolean }> & { format?: 1 | 2 } {
  const ls = lines(body);
  const s = (ls[0] ?? "").match(/^<!-- apad-report-plus v([12]) sig=(v1-[0-9a-f]{12}) -->$/); if (!s) return { ok: false, error: "no report comment marker" };
  const order: readonly string[] = s[1] === "2" ? ORDER_PLUS_SEEN : ORDER_PLUS;
  if (ls[1] !== HEAD[2] || ls[2] !== HEAD[3]) return { ok: false, error: "no table head" };
  const n = 3 + order.length, regression = ls.length === n + 1;
  if (ls.length !== n && !regression) return { ok: false, error: `${ls.length} lines where ${n} (or ${n + 1} with the regression line) belong` };
  if (regression && ls[n] !== "seen again after the fix") return { ok: false, error: "a line after the table that is not the regression line" };
  const r = rows(ls.slice(3, n), order);
  if (typeof r === "string") return { ok: false, error: r };
  const empty: Vocab = { words: new Set(), messages: new Set(), files: new Set(), places: new Set(), rules: new Set(), flows: v?.flows ?? noFlows(), sections: new Map() };
  for (const [k, c] of Object.entries(r)) if (value(k, c, empty) === null) return { ok: false, error: `the ${k} value is outside its grammar` };
  return { ok: true, fields: { ...r, regression }, sig: s[2], format: s[1] === "2" ? 2 : 1 };
}

// ---------------- generating the vocabulary (APAD's checkout and the release tool only) ----------------
/** The sources of a development checkout: APAD's install set, and the playbook at the commit APAD's index points at
 *  (read from git, so a playbook checked out at another commit gives the same text); null playbook = not here. */
export async function checkoutSources(apadDir: string): Promise<VocabSources> {
  const L = await import("./layout");
  const entries = L.programList(apadDir).filter((e) => e.tag === "program");
  return headSources(apadDir, (rel) => !!L.covered(rel, entries));
}
const gitOut = (dir: string, a: string[], input?: string) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "core.quotepath=off", ...a], { stdin: input === undefined ? "ignore" : Buffer.from(input), stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
  return r.exitCode === 0 ? (r.stdout as Buffer) : null;
};
/** The texts of `revs` (`<commit>:<path>`) in one `git cat-file --batch`; a missing one is left out. */
function batchRead(dir: string, revs: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!revs.length) return out;
  const buf = gitOut(dir, ["cat-file", "--batch"], revs.join("\n") + "\n");
  if (!buf) return out;
  let off = 0;
  for (const rev of revs) { // "<oid> blob <size>\n<bytes>\n", or "<rev> missing\n"
    const nl = buf.indexOf(10, off); if (nl < 0) break;
    const head = buf.subarray(off, nl).toString().split(" ");
    if (head[1] !== "blob") { off = nl + 1; continue; }
    const size = Number(head[2]); out.set(rev, buf.subarray(nl + 1, nl + 1 + size).toString("utf8")); off = nl + 1 + size + 1;
  }
  return out;
}
/** The sources of a development checkout as committed at HEAD (never the working folder, so uncommitted text cannot
 *  enter): APAD's tracked files that `keep` takes (its install set), and the playbook at the commit HEAD points at,
 *  read from the playbook's own repository; playbook null = not here. `rev`: another commit instead of HEAD (the
 *  receiving workflow checks a report against the vocabulary of the release it names). */
export function headSources(apadDir: string, keep: (rel: string) => boolean, rev = "HEAD"): VocabSources {
  const tree = (gitOut(apadDir, ["ls-tree", "-r", "-z", "--full-tree", rev])?.toString() ?? "").split("\0").filter(Boolean)
    .map((l) => { const [meta, path] = l.split("\t"); const [mode, type] = meta.split(" "); return { mode, type, oid: meta.split(" ")[2], path }; });
  const files = tree.filter((t) => t.type === "blob" && keep(t.path)).map((t) => t.path).sort();
  const texts = batchRead(apadDir, files.map((f) => `${rev}:${f}`));
  const apad = { files, read: (rel: string) => texts.get(`${rev}:${rel}`) ?? null };
  const ptr = tree.find((t) => t.mode === "160000" && t.path === "agentic-pipeline-playbook")?.oid;
  const pbDir = join(apadDir, "agentic-pipeline-playbook");
  const list = ptr ? gitOut(pbDir, ["ls-tree", "-r", "-z", "--name-only", ptr]) : null;
  if (!ptr || list === null) return { apad, playbook: null };
  const pfiles = list.toString().split("\0").filter(Boolean);
  const ptexts = batchRead(pbDir, pfiles.filter((f) => /^bin\/[^/]+$/.test(f) || f.endsWith(".md")).map((f) => `${ptr}:${f}`));
  return { apad, playbook: { files: pfiles, read: (rel) => ptexts.get(`${ptr}:${rel}`) ?? null } };
}

if (import.meta.main) {
  const a = process.argv.slice(2), apadDir = join(import.meta.dir, "..");
  if (a[0] === "--vocab" && a.length === 1) { // prints it; the program part is never written (./apad release packages it)
    const src = await checkoutSources(apadDir);
    if (!src.playbook) { console.error("report-schema: ERROR — the playbook at the commit APAD points at is not here (agentic-pipeline-playbook), so its part of the vocabulary cannot be made"); process.exit(2); }
    process.stdout.write(vocabText(src));
  } else { console.error("usage: bun server/report-schema.ts --vocab   (prints the report vocabulary of this checkout)"); process.exit(2); }
}
