// D145: what a text that leaves this computer holds that may be private. One search for every place that sends
// something others can read (first: a suggestion to the playbook, suggest.ts). It names each find with its place and
// decides nothing: the caller refuses on a key and asks about the rest. Keys by the rules of redact.ts (`holdsKey`)
// and of the leak guard (tools/leak-check.ts, secrets only); their value is never in an answer.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { holdsKey, KEY_FILES, keyRanges, MORE_KEY_FILES, TOKEN_FILES, type Range } from "./redact";
import { gitEnv } from "./integrate";
import { run } from "./os";
import { limit } from "./testswitch";
import { transcriptDirName } from "./projects";
import { findNotes, loadTerms, Scanner } from "../tools/leak-check";

export type What = "key" | "email" | "folder" | "project" | "word" | /** the user's name in git's settings */ "name" | /** the value beside a name that says password, secret, token or API key */ "password" | /** a file that is no plain text: only what reads as letters in it was searched, so the user is asked about the file itself (`value`: its name). Made by the caller, not by `search` */ "unread";
/** One line that leaves: of the title, the text or a file. Line 0 of a file is its name. `old`: public already, given only
 *  as the neighbour of a line that leaves: nothing is found in it alone. `bytes`: read out of a file that is no text
 *  (`readable`), from a run of that many signs; `line` only tells which of them follow each other. */
export interface Part { in: "title" | "text" | "file"; path?: string; line: number; t: string; old?: true; bytes?: number }
/** `from`, `to`: where the find stands in that line (as JavaScript counts: `t.slice(from, to)`). `till`: it goes on over the
 *  line's end, up to `to` in line `till.line`; then this `to` is the end of the first line. `bytes`: somewhere in a file that
 *  is no text, named once for the file (`line`, `from` and `to` are 0 and say nothing). */
export interface Place extends Range { in: Part["in"]; path?: string; line: number; till?: { line: number; to: number }; bytes?: true }
export interface Find { what: What; /** a key mostly hidden, all else as it stands there (a name or a word with one space for any gap) */ value: string; places: Place[] }
/** What is private on this computer, beside keys and e-mail addresses. `people`: the user's name as git has it; `words`, `patterns`: the private words as they are, and as rules. */
export interface Known { folders: string[]; names: string[]; people: string[]; words: string[]; patterns: RegExp[]; secrets: string[]; /** keys that were found in what goes with it */ found?: Key[] }
/** A key that was found, `v` as it is: never in an answer. `is` names the find it belongs to, `value` is how that one is shown. */
export interface Key { v: string; is: string; value: string }

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const WORD_BEFORE = "(?<![\\p{L}\\p{N}_])", WORD_AFTER = "(?![\\p{L}\\p{N}_])";
/** A letter with the signs that belong to it: one sign or several for the same letter (NFC, NFD). */
const LETTER = /[\u1100-\u1112][\u1161-\u1175][\u11a8-\u11c2]?|\P{M}\p{M}*|\p{M}+/gu;
/** `t` with each such letter in its short form. */
export const oneForm = (t: string) => (/[^\x00-\x7f]/.test(t) && t.normalize("NFC") !== t ? t.replace(LETTER, (x) => x.normalize("NFC")) : t);
/** Where place `i` of `oneForm(raw)` is in `raw`; `end`: as the end of a range. */
function placeIn(raw: string, i: number, end = false): number {
  if (oneForm(raw) === raw) return i; let was = 0, is = 0;
  for (const [x] of raw.matchAll(LETTER)) { const n = x.normalize("NFC").length; if (is + n > i || (end && is >= i)) return end && is < i ? was + x.length : was; is += n; was += x.length; }
  return was;
}
/** Signs that cannot be seen or that turn the order of the text round: the page tells of them (web/app.js OUT_UNSEEN); here also the two that join or part letters. */
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufffc\u{1d173}-\u{1d17a}\u{e0000}-\u{e01ef}]/gu;
export const withoutHidden = (t: string) => t.replace(HIDDEN, "");
/** `t` without its hidden signs, and the way back to where a piece of it stands in `t`; null where it has none. */
function bare(t: string): { t: string; back: (r: Range) => Range } | null {
  const gaps = [...t.matchAll(HIDDEN)].map((m) => ({ at: m.index!, n: m[0].length })); if (!gaps.length) return null;
  const real = (i: number) => { for (const g of gaps) { if (g.at > i) break; i += g.n; } return i; };
  return { t: withoutHidden(t), back: (r) => (r.to > r.from ? { from: real(r.from), to: real(r.to - 1) + 1 } : { from: 0, to: 0 }) };
}
/** `name` as a whole word in a text of `oneForm`, in any case, with any gap where it has a space: also a line end or a space that does not break. */
export const wholeWord = (name: string, anyCase = true) => new RegExp(`${WORD_BEFORE}${oneForm(name).trim().split(/\s+/).map(esc).join("\\s+")}${WORD_AFTER}`, anyCase ? "giu" : "gu");
/** A name of one word can be an ordinary word too ("will"): only in its own case. */
export const personRe = (name: string) => wholeWord(name, /\s/.test(name.trim()));

/** The playbook's private words: the list its own lint reads, and terms.txt of a private notes folder. A list that is
 *  there and cannot be read is an error: nothing may pass as searched that was not. */
function wordsOf(pb: string): { words: string[]; patterns: RegExp[] } {
  const base = process.platform === "win32" ? process.env.APPDATA || join(homedir(), "AppData", "Roaming") : process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), notes = findNotes(pb);
  const files = [process.env.PLAYBOOK_PRIVATE_TERMS || join(base, "agentic-pipeline-playbook", "private-terms.txt"), ...(notes ? [join(notes, "terms.txt")] : [])];
  const lines = files.flatMap((f) => {
    let t: string; try { t = readFileSync(f, "utf8"); } catch (e) { if (["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) return []; throw new Error(`the list of your private words (${basename(f)}) could not be read, so nothing can be searched for them`); }
    return t.replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  }), rule = (l: string) => l.startsWith("re:");
  return { words: lines.filter((l) => !rule(l)), patterns: loadTerms(lines.filter(rule).join("\n")).map((x) => new RegExp(x.re.source, `${x.re.flags}g`)) };
}
/** The names git would write into a commit here. Without git there are none, and nothing can be sent. */
async function peopleOf(pb: string): Promise<string[]> {
  const r = await run(["git", ...(existsSync(pb) ? ["-C", pb] : []), "config", "-z", "--get-regexp", "^(user|author|committer)\\.name$"], { env: gitEnv(), timeout: limit(15000) });
  if (r.code !== 0 && r.code !== 1 && r.code !== 127) throw new Error("the name that git has for you could not be read, so nothing can be searched for it");
  const all = [...r.out.split("\0").map((x) => x.slice(x.indexOf("\n") + 1)), process.env.GIT_AUTHOR_NAME ?? "", process.env.GIT_COMMITTER_NAME ?? ""].map((x) => x.trim());
  return [...new Set(all.filter((x) => x.length >= (/[^\x00-\x7f]/.test(x) ? 2 : 3)))];
}
/** `folders`: the projects folders; `projects`: the listed projects, by name and folder. */
export async function knownHere(o: { pb: string; folders: string[]; projects: { name: string; path: string }[]; secrets: (string | null | undefined)[] }): Promise<Known> {
  const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } };
  const folders = [homedir(), process.env.HOME ?? "", ...o.folders, ...o.projects.map((p) => p.path)].flatMap((p) => [p, real(p)]).map((p) => p.replace(/[\\/]+$/, "")).filter((p) => p.length > 3);
  return { folders: [...new Set(folders)], names: [...new Set(o.projects.flatMap((p) => [p.name, basename(p.path)]).filter((n) => n.trim()))], people: await peopleOf(o.pb), ...wordsOf(o.pb), secrets: o.secrets.filter((x): x is string => !!x && x.length >= 8) };
}

/** A folder in each way it is written: with either separator, also doubled as in a settings file; a Windows drive also as
 *  Git Bash and WSL name it. The rest of the path belongs to the find. */
export function folderRe(folder: string): RegExp {
  const drive = /^([A-Za-z]):/.exec(folder)?.[1], rest = folder.slice(drive ? 2 : 0).split(/[\\/]+/).filter(Boolean).map(esc).join("[\\\\/]{1,4}");
  return new RegExp(`${drive ? `(?:${WORD_BEFORE}${drive}:|(?:[\\\\/]mnt)?[\\\\/]${drive})` : ""}[\\\\/]{1,4}${rest}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])(?:[\\\\/][^\\s"'\`<>()\\[\\]{}|;,*]*)?`, drive ? "giu" : "gu");
}
/** A folder as Claude Code names it in its own (`-home-ana-notes`): every sign but letters and digits a dash. What follows
 *  cannot be told from the rest of its path. A name of one part (`-root`) is an ordinary word elsewhere: only after a separator. */
function dashedRe(folder: string): RegExp {
  const d = transcriptDirName(folder), win = /^[A-Za-z]:/.test(folder), one = !/[A-Za-z0-9]-+[A-Za-z0-9]/.test(d);
  return new RegExp(`${one ? "(?<=[\\\\/])" : "(?<![\\p{L}\\p{N}_-])"}${esc(d)}(?![\\p{L}\\p{N}])[A-Za-z0-9-]*`, win ? "giu" : "gu");
}
/** `git@host:` is how git names a server, nobody's address. Begins after any sign that an address
 *  cannot begin with, also one that can stand inside it (a quote, a dash, a dot); so a long line costs its length, at most 64 times. */
const EMAIL = /(?<![\p{L}\p{N}_%+])(?!git@)[\p{L}\p{N}_%+][\p{L}\p{N}._%+'-]{0,63}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}[\p{L}\p{N}-]{1,23}/giu;

/** Where a value that is secret begins: after a name that holds one of these words and what gives it the value (`gives`; after "is": `is`),
 *  after an option with such a name and a space (`long`), after `-p` (`short`), after the user's name of curl's `-u` (`user`). */
const SECRET = new RegExp([
  "(?<![\\w-])--[\\w-]{0,40}(?:pass(?:word|wd|phrase)?|pwd|secret|token|api-?key)(?<long>[ \\t]+)(?!-)",
  "(?:pass|pwd|secret|token|api[_ -]?key)[\\w-]{0,60}(?: (?:access )?key)?(?:\\\\*[\"'`])?\\]?(?:(?:\\*\\*|__)?(?<gives>\\s*(?:\\??:\\s*[A-Za-z]\\w{0,30}\\s*=(?=\\s*[\"'`])|=>|:=|:(?!:)|[?+]?=(?!=*[\\s\"'`])|[?+]?=(?!=)))(?:(?:\\*\\*|__)(?=\\s))?\\s*|(?<is>\\s+is\\s+))",
  "(?<![\\w-])-p(?<short>[ \\t]*)",
  "(?<![\\w-])(?:-[a-z]{0,5}u|--(?:proxy-)?user)[ \\t=]*[\"']?[^\\s:\"'/]{0,64}(?<user>:)",
].join("|"), "gi");
/** All that stands there instead of a value, always as the whole of it: words in `<>`, signs that leave it out, a variable, a command. */
const HOLDER = /^(?:<[\p{L} _-]+>|…+|\.{3,}|\*{3,}|x{3,}|\$(?:(?:env|script|global|local|private|using):)?\w+|\$?\{\{\s*[\p{L}_$][\w.$\s|-]*\}\}|%\w+%|\$\([^]*\))$/iu;
/** The begin of a value without quotes that may hold white space: `<your password>`, `{{ x }}`, `${X:-a b}`, `$(a b)`. */
const WIDE = /^(?:<[\p{L} _-]+>|\$?\{\{[^{}]*\}\}|\$\{[^{}]*\}|\$\([^()]*(?:\([^()]*\)[^()]*)*\)|)\S*/u;
/** A name in code: letters alone, or names with a dot or the like between them, each with one digit at most, at its end. `JOINED`: more
 *  than one plain word. */
const CODE_NAME = /^(?:[\p{L}_$]+|[\p{L}_$]+\d?(?:(?:[?!]?\.|->|::)[\p{L}_$]+\d?)+)[!?]?$/u, JOINED = /[_$.>:]|^\p{Ll}+\p{Lu}/u;
/** Is the whole of it a placeholder? A variable with a value for the case that it is empty is one when that value is short or a placeholder. */
function isHolder(v: string): boolean {
  if (HOLDER.test(v)) return true;
  const inner = /^\$\{([^]*)\}$/.exec(v)?.[1]; if (inner === undefined) return false;
  const [, op, other = ""] = /^[!#]?[\w.$@*[\]]+(?::?([-=?+])([^]*))?$/.exec(inner) ?? [, null]; return op === null ? CODE_NAME.test(inner) || isCode(inner, inner) : op === undefined || op === "?" || other.length < 8 || isHolder(other);
}
/** Is this, without quotes round it, a call or a place in a list (`read(file)`, `env["X"]`) or the begin of a list of values?
 *  `rest`: the line from there on. A name with a digit before a letter, a sign that no such code has, or a letter right after the bracket is none. */
function isCode(v: string, rest: string): boolean {
  if (/^[[{(]+[bfru]?["'`]/.test(v)) return true;
  const [open, name] = /^((?:[\w$.:]|->|\?\.)+)[([]/.exec(v) ?? []; if (!open || /\d[a-z]/i.test(name) || /[#!@%^~*]/.test(v.slice(open.length))) return false;
  const after = rest.slice(open.length), end = /[)\]]+/.exec(after); return end ? !/^[\p{L}\p{N}#!@%^~*]/u.test(after.slice(end.index + end[0].length)) : /^$|[[({,+]$/.test(after.trim());
}
/** Words of a sentence or a name made of words: letters alone, each word in one case. */
const WORDS = /^(?:\p{Lu}?\p{Ll}+|\p{Lu}+)(?:[\s\-_./'’,:;]+(?:\p{Lu}?\p{Ll}+|\p{Lu}+))*[.!?]?$/u;
/** The quote that ends a value: no letter, digit or second quote follows it, else it stands inside. `n`: the backslashes before
 *  the one that began it; where there were some, the end has no more of them. Gives the end of the value in `s`, or -1. */
function quoteEnd(s: string, q: string, n: number): number {
  const m = n ? new RegExp(`(?<!\\\\)\\\\{0,${n}}${q}(?![\\p{L}\\p{N}])`, "u").exec(s) : new RegExp(`^${q}(?!${q})|(?<!\\\\)(?:\\\\\\\\)*${q}(?![${q}\\p{L}\\p{N}])`, "u").exec(s);
  return !m ? -1 : n ? m.index : m.index + m[0].length - 1;
}
/** A value without quotes, without the signs of the text round it: a stop, a quote, a bracket that was not opened in it. */
function unwrapped(v: string): string {
  for (let c = v.at(-1); c; c = v.at(-1)) {
    const open = { ")": "(", "]": "[", "}": "{" }[c]; if (open ? v.split(open).length >= v.split(c).length : !/["'`.:,;]/.test(c)) break;
    v = v.slice(0, -1);
  }
  return v;
}
/** Is what follows `-p` a password? Most programs mean something else by it, a folder or a port. So it is one after a program that takes
 *  one there, and else with letters and digits in it that are no path, port or version. `mysql -p name` names a database. */
function afterP(before: string, v: string, tight: boolean): boolean {
  const said = before.split(/[|;&]/).at(-1)!; if (/\bsshpass(?:\s+-\w+)*\s+$|\blogin\b/.test(said) || (tight && /\b(?:mysql|mariadb|7z|rar\b)/.test(said))) return true;
  return /\p{L}/u.test(v) && /\d/.test(v) && !/[/=:]|^[a-z]+-?\d+(?:\.\w+)*$/i.test(v);
}
/** Where the value of a password or the like stands: up to its closing quote, or up to white space where none began it (or up to the
 *  end of the quotes that the whole stands in). Each one of 8 signs or more, but placeholders, code without quotes and a sentence. */
function* secretRanges(t: string): Generator<Range> {
  const open: Record<string, boolean> = { '"': false, "'": false, "`": false }; let seen = 0, last = 0; // which quotes are open at `seen`; the one in "don't" is none · the end of the value found before
  for (const m of t.matchAll(SECRET)) {
    if (m.index! < last) continue; // it stands in that value
    const bold = /^\*\*(?=[^\s*].*\*\*)/.test(t.slice(m.index! + m[0].length, m.index! + m[0].length + 400)) ? 2 : 0, at = m.index! + m[0].length + bold, { gives, is, short, user } = m.groups!, before = t.slice(Math.max(0, m.index! - 1000), m.index!); for (; seen < at; seen++) if (t[seen] in open && !(t[seen] === "'" && /^\p{L}'\p{L}$/u.test(t.slice(seen - 1, seen + 2)))) open[t[seen]] = !open[t[seen]];
    const [began = "", q = ""] = /^\\*(["'`])/.exec(t.slice(at, at + 9)) ?? [], from = at + began.length, near = t.slice(from, from + 4096);
    if (q && open[q] && /^[\s+|,;)&%.]/.test(near)) continue; // it ends a text there: `"token: " + name`
    const end = q ? quoteEnd(near, q, began.length - 1) : -1; let v = near.slice(0, Math.max(end, 0));
    if (end < 0) { v = WIDE.exec(near)![0]; const out = [...v].findIndex((c) => open[c]); if (out >= 0) v = [...v].slice(0, out).join("").replace(/\\+$/, ""); if (Object.values(open).some(Boolean)) v = v.split(/\\[nrt](?![\p{L}\p{N}])/u)[0]; v = unwrapped(bold ? v.split("**")[0] : v); }
    if (v.length < 8 || isHolder(v) || (short !== undefined && !afterP(before, v, !short)) || (user && !/\bcurl\b|^\s*$/.test(before))) continue;
    const rest = near.slice(v.length), tight = gives === "=" && at === m.index! + m[0].trimEnd().length;
    if (is) { if (end < 0 ? WORDS.test(v) : /\s/.test(v)) continue; }
    else if (!q && gives) { // code, or the words of a sentence
      if (isCode(v, near)) continue;
      const alone = /^\s*(?:#.*|\/\/.*)?$/.test(rest), ends = alone || /^(?:\s*[}\]]|[,;]\s*(?:$|["']?[\w-]+["']?\s*[:=]))/.test(rest);
      const shell = tight && before.split("(").length <= before.split(")").length; // `X=value`, not `f(x=value)`
      const name = v.replace(/^[(!]+(?=[\p{L}_$])/u, ""); if (CODE_NAME.test(name) ? (JOINED.test(name) ? !shell || v[0] === "$" : !shell && !alone) || v === "undefined" : WORDS.test(v) && !tight && !ends) continue;
    }
    yield { from, to: last = from + v.length };
  }
}

/** The mark that begins a private key: PEM and PGP, SSH2, PuTTY's file or the private part of it (`PEM` by its first signs, `MARK` as a whole); what ends one. */
const PEM = /^(?:-----BEGIN |---- BEGIN SSH2 |PuTTY-User-Key-File-|Private-Lines:)/, MARK = /^(?:-----BEGIN [A-Z0-9 ]{0,60}-----|---- BEGIN [A-Z0-9 ]{0,60} ----|PuTTY-User-Key-File-\d+:|Private-Lines:)/;
const PEM_END = /-----END [A-Z0-9 ]{0,60}-----|---- END [A-Z0-9 ]{0,60} ----|Private-(?:MAC|Hash):\s*[0-9a-f]*/, ENDS = /(?:-----END |---- END |Private-(?:MAC|Hash):)(?!.*-----BEGIN )/;
/** A key as it may be shown: its first signs, the rest as dots, as long as it was; of a private key its mark. */
export const hideKey = (v: string) => { const n = PEM.test(v) ? MARK.exec(v)?.[0].length ?? 11 : Math.min(6, Math.floor(v.length / 4)); return v.slice(0, n) + "•".repeat(v.length - n); };
const dots = (v: string) => "•".repeat(v.length);
/** A line without the quotes, comment signs and line ends that code or a text puts round it. */
const unquoted = (line: string) => line.replace(/\\+[nr]/g, " ").replace(/^[\s"'`>#*|\/-]+|[\s"'`,;|+\\]+$/g, "");
/** Is this line after a public mark of a private key part of a key? Base64 in letters of both cases and digits: 40 signs of it anywhere, or 16
 *  that are all of the line (the first line of a key, `MII…`, also without a digit). `next`: the line before was part of one, so this can be its short last one: alone, or 16 signs up to a `=` anywhere. */
function isBody(line: string, next: boolean): boolean {
  const mixed = (v: string) => /[a-z]/.test(v) && /[A-Z]/.test(v) && /[\d+]/.test(v); if (line.match(/[A-Za-z0-9+\/]{40,}/g)?.some(mixed)) return true; if (next && line.match(/[A-Za-z0-9+\/]{14,}={1,2}/g)?.some(mixed)) return true; if (line.length > 200) return false;
  const v = unquoted(line); if (!/^=?[A-Za-z0-9+\/]+={0,2}$/.test(v)) return false;
  return next || (v.length >= 16 && (mixed(v) || /^M[CGHI].*[a-z]/.test(v)) && !/your|example|xxxx/i.test(v));
}
/** The value in a sign-in file (`.npmrc`, `.netrc`), on its line or on the next. */
const SIGN_IN = /(?:_authToken|_auth|_password)[ \t]*=[ \t]*([^\s$]\S*)|\bpassword[ \t]+(\S+)/gi, SIGN_IN_OVER = /(?:_authToken|_auth|_password)\s*=\s*([^\s$]\S*)|\bpassword\s+(\S+)/gi;
/** A shorter value is an ordinary word elsewhere: only its own place is named. From 8 signs on also inside other signs. */
const LEAST = 4;
/** An open private key while the lines are read. `old`: its mark is public already, so each new line that is part of a key is a find itself;
 *  `next`: the line before was part of it, and no short last one; `off`: how many lines since then have nothing to do with a key. */
type Block = { id: string; is: string; value: string; old?: { next: boolean; off: number } };
/** The lines before the key itself in PEM, PGP, SSH2 and PuTTY's file. */
const HEADER = /(?<![\w-])(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset|MessageID|Subject|Encryption|Key-Derivation|Argon2-\w+|Public-Lines|[Xx]-[\w-]+):/;
/** Reads the next line, new or public, after a public mark: is it part of a key, and is the block over with it? A mark that a sentence only
 *  mentions has no end: over after the third line that is no part, header, placeholder or blank one, and where something public begins. */
function after(b: NonNullable<Block["old"]>, line: string): { part: boolean; over: boolean } {
  const part = isBody(line.split(/-{4,5} ?(?:BEGIN|END) /)[0], b.next), v = unquoted(line);
  b.next = part && v.length >= 14; // a line of 16 can begin with `/` or end in `+`, which `unquoted` takes off
  if (part) b.off = 0; else if (v && !HEADER.test(line) && !isHolder(v)) b.off++;
  return { part, over: b.off >= 3 || /-{4,5} ?BEGIN (?!.*PRIVATE KEY)/.test(line) };
}
const crosses = (a: Range, b: Range) => a.from < b.to && b.from < a.to;

// ---- a file that is no text ----
const RUN = 6, READABLE = 16;
/** Which bytes are a sign: of 8 bits all but the controls, of UTF-16 the first half of a Latin letter. */
const SIGN = new Uint8Array(256).map((_, c) => Number(c > 31 ? c !== 127 : c === 9 || c === 10 || c === 13)), LATIN = SIGN.map((x, c) => Number(!!x && (c < 128 || c > 159)));
/** What can be read in the bytes of a file that is no text, as parts for `search`: runs of signs as UTF-8 or Windows-1252, and
 *  as UTF-16 both ways, from any byte on. What is packed, or drawn in a picture, cannot be read so. Loops, no patterns:
 *  a pattern gives up on a run of some million signs, and finds nothing then. */
export function readable(path: string, b: Buffer, known: Known): Part[] {
  const parts: Part[] = []; let line = 1;
  const put = (run: string, signs = run.length) => { for (const t of run.split("\n")) parts.push({ in: "file", path, line: line++, t, bytes: signs }); line++; }; // a gap: the next run does not follow this one
  for (let i = 0; i < b.length; i++) {
    const from = i; let high = 0; while (i < b.length && SIGN[b[i]]) if (b[i++] > 127) high++;
    if (i - from < RUN) continue; if (!high) { put(b.toString("latin1", from, i)); continue; }
    const t = b.toString("utf8", from, i); if (!t.includes("\ufffd")) { put(t); continue; }
    if (high <= (i - from) * 0.25) put(new TextDecoder("windows-1252").decode(b.subarray(from, i))); else for (const x of t.split(/\ufffd+/)) if (Buffer.byteLength(x) >= RUN) put(x);
  }
  // UTF-16 in Latin letters. Either way reads the other one's text too, all but a sign at its end: only the longer of two that cross counts
  const mark = (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff) ? 2 : 0, wide = (sign: 0 | 1) => { const out: (Range & { sign: 0 | 1 })[] = []; for (let i = mark; i + 1 < b.length;) { const from = i; while (i + 1 < b.length && b[i + 1 - sign] === 0 && LATIN[b[i + sign]]) i += 2; if (i - from >= 8) out.push({ from, to: i, sign }); if (i === from) i++; } return out; };
  const text = (x: Range & { sign: 0 | 1 }) => { const c = Buffer.from(b.subarray(x.from, x.to)); return (x.sign ? c.swap16() : c).toString("utf16le"); }, all = [...wide(0), ...wide(1)].sort((x, y) => x.from - y.from || y.to - x.to); let last: (typeof all)[number] | null = null;
  for (const x of all) { if (last && crosses(last, x)) { if (x.to - x.from > last.to - last.from) last = x; continue; } if (last) put(text(last), Infinity); last = x; } if (last) put(text(last), Infinity);
  // in other letters only what is known: these bytes are nearly all a letter of some kind
  const far = /[^\x00-\xff]/, words = [...new Set([...[...known.names, ...known.people, ...known.words].map((n) => n.trim().split(/\s+/)), ...known.folders.map((f) => f.split(/[\\/]+/))].map((w) => w.find((x) => far.test(x))).filter((x): x is string => !!x).map((x) => oneForm(x).toLowerCase()))];
  for (const w of words) for (const first of new Set([w, w.toUpperCase()].flatMap((x) => [x[0], x.normalize("NFD")[0]]))) for (const le of [true, false]) {
    const cut = (from: number, to: number) => { const c = Buffer.from(b.subarray(from, to - ((to - from) % 2))); return (le ? c : c.swap16()).toString("utf16le"); }, sign = Buffer.from(first, "utf16le"); if (!le) sign.swap16();
    let until = 0; for (let i = b.indexOf(sign); i >= 0; i = b.indexOf(sign, i + 1)) if (i >= until && oneForm(cut(i, Math.min(b.length, i + w.length * 8))).toLowerCase().startsWith(w)) { until = i + 600; put(cut(Math.max(i % 2, i - 600), Math.min(b.length, i + w.length * 8 + 600)), Infinity); }
  }
  return parts;
}

/** Is it a picture that a browser shows, by its first bytes: PNG, JPEG, GIF, WebP? */
export const isPicture = (b: Buffer) => /^(?:\x89PNG\r\n\x1a\n|\xff\xd8\xff|GIF8[79]a|RIFF[^]{4}WEBP)/.test(b.toString("latin1", 0, 12));

/** Everything found in `parts`, equal values as one find, keys first, then by where they stand. `shown` gives the lines that hold a key, with it hidden;
 *  `hide` does so with the same keys in any other text that is shown with them, in a name (`path`) with every key. `keys`, `idOf`: the
 *  values of the keys and which find is whose, for a second search of what goes with it; never for an answer.
 *  The lines of one text stand together, in their order. */
export async function search(given: Part[], known: Known, dir: string): Promise<{ finds: Find[]; shown: Map<Part, string>; hide: (t: string, path?: true) => string; keys: Key[]; idOf: Map<Find, string> }> {
  // a text with hidden signs is searched without them too, and so first: what such a sign cuts in two is found as a whole. Each place is told as it is in the text itself
  const copies = new Map<Part, { of: Part; back: (r: Range) => Range }>(), idOfText = (p: Part) => `${p.in}\0${p.path ?? ""}${copies.has(p) ? "\0bare" : ""}`, textOf = (p: Part) => `${idOfText(p)}\0${p.in === "file" && !p.line ? "name" : ""}`, itself = (p: Part) => copies.get(p)?.of ?? p, real = (p: Part, r: Range) => copies.get(p)?.back(r) ?? r;
  { const without = new Map(given.flatMap((p) => { const c = bare(p.t); return c ? [[p, c] as const] : []; })), some = new Set([...without.keys()].map(textOf)); if (some.size) for (const p of given) if (some.has(textOf(p))) { const c = without.get(p); copies.set({ ...p, t: c?.t ?? p.t }, { of: p, back: c?.back ?? ((r) => r) }); } }
  const parts = [...copies.keys(), ...given], finds = new Map<string, Find>(), idOf = new Map<Find, string>(), shown = new Map<Part, string>(), signIns = new Map<string, Part[]>(), had = new Map<Part, Range[]>(), keysOf = new Map<Part, Range[]>(), raw = new Map<string, Key>((known.found ?? []).map((k) => [k.v, k])), bodies = new Set((known.found ?? []).filter((k) => PEM.test(k.value) && !PEM.test(k.v)).map((k) => k.v)), nr = new Map(given.map((p, i) => [p, i])), order = new Map<Place, number>();
  const add = (what: What, p: Part, r: Range, value = p.t.slice(r.from, r.to), till?: Place["till"], is = value) => {
    const k = `${what}\0${what === "key" || what === "folder" || what === "password" ? is : is.toLowerCase()}`, f = finds.get(k) ?? { what, value, places: [] }; finds.set(k, f); idOf.set(f, k);
    if (p.bytes && f.places.some((x) => x.bytes && x.path === p.path)) return; const o = real(p, r);
    const at: Place = { in: p.in, ...(p.path === undefined ? {} : { path: p.path }), ...(p.bytes ? { line: 0, from: 0, to: 0, bytes: true as const } : { line: p.line, from: o.from, to: o.to, ...(till ? { till } : {}) }) };
    order.set(at, nr.get(itself(p))! + o.from / 1e9); f.places.push(at);
  };
  const guard = new Scanner(dir, known.secrets, []); guard.pub = false; // the leak guard's rules for secrets
  const flagged = (f: () => void) => { guard.findings.length = 0; f(); return guard.findings.map((x) => x.rule); };
  /** Where the keys stand in a line or a name. */
  const keysIn = (t: string, line: number, of: string): Range[] => {
    // a private key from its mark to its end, or as far as the line goes
    let keys = keyRanges(t, of).map((r) => { if (!PEM.test(t.slice(r.from, r.from + 60))) return r; const on = t.slice(r.to), end = PEM_END.exec(on); return { from: r.from, to: end ? r.to + end.index + end[0].length : /[A-Za-z0-9+\/=]{16}/.test(on) ? t.length : r.to }; });
    const every = (s: string) => { for (let i = t.indexOf(s); i >= 0; i = t.indexOf(s, i + s.length)) keys.push({ from: i, to: i + s.length }); }; for (const s of known.secrets) every(s);
    const values = new Set<string>(); guard.onValue = (rule, v) => { if (!/^R[1-4]$/.test(rule) && v) values.add(v); };
    const rules = flagged(() => { for (let i = 0; ; i += 90_000) { guard.line(i || t.length > 100_000 ? t.slice(i, i + 100_000) : t, line, of); if (i + 100_000 >= t.length) break; } }); guard.onValue = null; values.forEach(every); // the guard leaves out the middle of a longer line
    if (TOKEN_FILES.test(of)) for (const m of t.matchAll(SIGN_IN)) { const v = m[1] ?? m[2], from = m.index! + m[0].length - v.length; keys.push({ from, to: from + v.length }); }
    if (!keys.length && (holdsKey(t, of) || rules.length)) keys = [{ from: 0, to: t.length }]; // a rule that does not say where
    keys = keys.filter((r) => !isHolder(t.slice(r.from, r.to))); // the guard takes a quoted placeholder for one
    keys.sort((a, b) => a.from - b.from || b.to - a.to);
    return keys.reduce<Range[]>((a, r) => { const l = a.at(-1); if (l && r.from < l.to) l.to = Math.max(l.to, r.to); else a.push({ ...r }); return a; }, []);
  };
  /** A key as it is shown; of a private key's lines not even the first signs, wherever they stand. */
  const mask = (v: string) => (!PEM.test(v) && [...bodies].some((b) => b.includes(v) || v.includes(b)) ? dots(v) : hideKey(v));
  const hidden = (t: string, keys: Range[]) => keys.reduce((l, r) => l.slice(0, r.from) + mask(t.slice(r.from, r.to)) + l.slice(r.to), t);
  const longest = (a: string[]) => [...a].sort((x, y) => y.length - x.length), into = (m: Map<Part, Range[]>, p: Part, r: Range) => { const l = m.get(itself(p)); if (l) l.push(real(p, r)); else m.set(itself(p), [real(p, r)]); }, take = (p: Part, r: Range) => into(had, p, r), free = (p: Part, r: Range) => { const o = real(p, r); return o.to > o.from && !had.get(itself(p))?.some((x) => crosses(x, o)); };
  /** In bytes a few letters stand side by side by chance too: only in a longer run, or when the find itself is long enough; what is `known` can be shorter than what only has a form. */
  const sure = (p: Part, v: string, known = false) => !p.bytes || (p.bytes >= READABLE && v.length > 1) || (known ? Buffer.byteLength(v) >= 6 : v.length >= 10);
  let t = performance.now(), pem: Block | null = null; const rest = async () => { if (performance.now() - t > 30) { await Bun.sleep(0); t = performance.now(); } }; // the open sessions go on meanwhile
  const key = (p: Part, r: Range) => {
    if (!free(p, r)) return; // the same text without its hidden signs had it
    const v = p.t.slice(r.from, r.to), value = hideKey(v), k = { is: v, value }; take(p, r); add("key", p, r, value, undefined, v); into(keysOf, p, r);
    if (!PEM.test(v)) { if (v.length >= LEAST && !bodies.has(v)) raw.set(v, { v, ...k }); return; }
    if (value !== v) raw.set(v, { v, ...k }); body(v, k); if (p.line && !PEM_END.test(v)) pem = { id: idOfText(p), ...k };
  };
  /** The lines of a private key, each long enough to be told from anything else. */
  const body = (t: string, k: { is: string; value: string }) => { for (const [v] of t.replace(/\\+[nr]/g, " ").matchAll(/[A-Za-z0-9+\/=]{40,}/g)) { bodies.add(v); raw.set(v, { v, is: k.is, value: k.value }); } };
  // first every key, then every other place where its value stands, then the rest
  const texts = new Map<string, Part[]>();
  for (const p of parts) {
    await rest(); const of = p.path ?? "", id = idOfText(p), text = textOf(p);
    const l = texts.get(text); if (l) l.push(p); else texts.set(text, [p]);
    if (p.line && TOKEN_FILES.test(of)) { const f = signIns.get(id); if (f) f.push(p); else signIns.set(id, [p]); }
    const on = pem as Block | null, inside = !!p.line && on?.id === id, { part, over } = inside && on!.old ? after(on!.old, p.t) : { part: inside, over: false }; if (inside && (over || ENDS.test(p.t))) pem = null;
    if (p.old) { // public itself, but it tells what the new lines after it are
      if (!p.line || !/-BEGIN |- BEGIN SSH2|PuTTY-User|Private-Lines/.test(p.t)) continue;
      const v = keysIn(p.t, p.line, of).map((r) => p.t.slice(r.from, r.to)).findLast((x) => PEM.test(x) && !PEM_END.test(x)); if (v) pem = { id, is: v, value: hideKey(v), old: { next: false, off: 0 } }; continue;
    }
    if (part) { // a line of a private key; any other one there, a placeholder or a word about the key, is searched as everywhere
      const whole = { from: 0, to: p.t.length }; if (on!.old && free(p, whole)) add("key", p, whole, on!.value, undefined, on!.is); shown.set(itself(p), dots(itself(p).t)); take(p, whole); body(p.t, on!); continue;
    }
    for (const r of keysIn(p.t, p.line, of)) key(p, r);
  }
  // in a sign-in file the value can stand on the line after its name, and that one can be public already
  for (const ps of signIns.values()) { const all = ps.map((p) => p.t).join("\n"); let i = 0, start = 0; for (const m of all.matchAll(SIGN_IN_OVER)) {
    const v = m[1] ?? m[2], from = m.index! + m[0].length - v.length; while (from > start + ps[i].t.length) start += ps[i++].t.length + 1;
    if (!ps[i].old && !isHolder(v)) key(ps[i], { from: from - start, to: from - start + v.length });
  } }
  const again = raw.size ? new RegExp(longest([...raw.keys()]).map((v) => (v.length < 8 ? `${WORD_BEFORE}${esc(v)}${WORD_AFTER}` : esc(v))).join("|"), "gu") : null;
  const by = (re: RegExp) => (t: string): Range[] => [...t.matchAll(re)].map((m) => ({ from: m.index!, to: m.index! + m[0].length }));
  const rules: [What, ((t: string) => Iterable<Range>)[]][] = [["email", [by(EMAIL)]], ["folder", longest(known.folders).flatMap((f) => [folderRe(f), dashedRe(f)]).map(by)], ["password", [secretRanges]]];
  for (const p of parts) {
    if (p.old) continue; await rest(); const of = p.path ?? "", whole = { from: 0, to: p.t.length };
    if (again) for (const m of p.t.matchAll(again)) { const r = { from: m.index!, to: m.index! + m[0].length }, k = raw.get(m[0])!; if (free(p, r)) { take(p, r); add("key", p, r, k.value, undefined, k.is); into(keysOf, p, r); } }
    const keys = copies.has(p) ? undefined : keysOf.get(p)?.sort((a, b) => a.from - b.from);
    if (keys) { if (!shown.has(p)) shown.set(p, hidden(p.t, keys)); }
    else if (!copies.has(p) && p.in === "file" && !p.line && (KEY_FILES.test(of) || MORE_KEY_FILES.test(of) || flagged(() => guard.path(of)).some((r) => /^P(2|6|9|10)$/.test(r)))) { take(p, whole); add("key", p, whole); } // the name of a file that holds keys: no secret itself
    // one spot is named once: a key before all else, a folder before the project in it
    for (const [what, res] of rules) for (const at of res) for (const { from, to } of at(p.t)) {
      const r = { from, to: what === "folder" ? from + p.t.slice(from, to).replace(/[.:!?\\/]+$/, "").length : to };
      if (free(p, r) && sure(p, p.t.slice(r.from, r.to), what === "folder")) { take(p, r); add(what, p, r); }
    }
  }
  // names and words: in a text as a whole, as they may go on over the end of a line; a file's name is a text of its own
  const phrases: [What, string, RegExp][] = [...longest(known.names).map((n): [What, string, RegExp] => ["project", n, wholeWord(n)]), ...longest(known.people).map((n): [What, string, RegExp] => ["name", n, personRe(n)]), ...longest(known.words).map((n): [What, string, RegExp] => ["word", n, wholeWord(n)])];
  for (const ps of texts.values()) {
    const starts: number[] = []; let all = ""; for (const [i, p] of ps.entries()) { if (i) all += p.line === ps[i - 1].line + 1 ? "\n" : "\n\0\n"; starts.push(all.length); all += oneForm(p.t); }
    const low = all.toLowerCase(), lineAt = (i: number) => { let a = 0, b = starts.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (starts[m] <= i) a = m; else b = m - 1; } return a; };
    for (const [what, n, re] of phrases) {
      await rest(); if (!low.includes(oneForm(n).trim().split(/\s+/)[0].toLowerCase())) continue;
      for (const m of all.matchAll(re)) {
        const a = lineAt(m.index!), b = lineAt(m.index! + m[0].length - 1), p = ps[a], q = ps[b], from = placeIn(p.t, m.index! - starts[a]), to = placeIn(q.t, m.index! + m[0].length - starts[b], true), on = ps.slice(a, b + 1);
        const spots = on.map((x, i): Range => ({ from: i ? 0 : from, to: a + i === b ? to : x.t.length })); if (on.every((x) => x.old) || !on.every((x, i) => x.t === "" || spots[i].to <= spots[i].from || free(x, spots[i])) || !sure(p, m[0], true)) continue;
        on.forEach((x, i) => take(x, spots[i])); add(what, p, spots[0], m[0].replace(/\s+/g, " "), a === b ? undefined : { line: q.line, to: real(q, { from: 0, to }).to });
      }
    }
    for (const p of ps) if (!p.old) for (const re of known.patterns) {
      await rest(); const same = oneForm(p.t).replace(/\s/g, " ");
      for (const m of p.t.matchAll(re)) { const r = { from: m.index!, to: m.index! + m[0].length }; if (free(p, r) && sure(p, m[0])) { take(p, r); add("word", p, r); } }
      if (same !== p.t) for (const m of same.matchAll(re)) { const r = { from: placeIn(p.t, m.index!), to: placeIn(p.t, m.index! + m[0].length, true) }; if (free(p, r) && sure(p, m[0])) { take(p, r); add("word", p, r, m[0]); } }
    }
  }
  const other = (x: string): Range[] => (again ? [...x.matchAll(again)].map((m) => ({ from: m.index!, to: m.index! + m[0].length })) : []), hide = (x: string, path?: true) => { let y = x; const c = bare(x), each = (at: (t: string) => Range[]) => { if (c) y = hidden(y, at(c.t).map(c.back)); y = hidden(y, at(y)); }; if (path) each((t) => keysIn(t, 0, x)); each(other); return y; };
  const all = [...finds.values()], keys = [...raw.values()].map((k) => (PEM.test(k.value) ? k : { ...k, value: mask(k.v) })); // a key can be known as a line of a private key only after it was found
  for (const f of all) if (f.what === "key" && f.value.includes("•") && !PEM.test(f.value)) f.value = mask(idOf.get(f)!.slice("key\0".length));
  for (const f of all) f.places.sort((a, b) => order.get(a)! - order.get(b)!);
  return { finds: all.sort((a, b) => Number(b.what === "key") - Number(a.what === "key") || order.get(a.places[0])! - order.get(b.places[0])!), shown, hide, keys, idOf };
}
