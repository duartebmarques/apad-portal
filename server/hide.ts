// The one judgement of a free text of a project: does it look like a password or key? The Work page (server/work.ts) hides what
// does, and the copy of the record that goes into the private notes (server/place.ts) never takes it.
import { plainText } from "./paths";
import { holdsKey, maskShown, redact } from "./redact";
import { cut } from "./turnmark";
import { COLOUR, cut as shorten } from "./workrecord";

const HIDDEN = "(hidden: it looks like a password or key)";

// What looks like a key is hidden in the text as the file or git has it. Only then is the text cut, split or changed: a key in
// two halves, with other signs in it, or without the name that stood before it is not recognised.
export type Mask = (t: string) => string;
/** The saved secrets, each also as plainText leaves it. */
export const savedForms = (values: string[]) => [...new Set([...values, ...values.map(plainText)])].filter((v) => v.length >= 4); // shorter: redact takes it for no secret
/** One whole text of the project on one line, with what looks like a key hidden. */
export const hider = (all: string[]): Mask => (t) => { const one = maskShown(redact(plainText(t.replace(COLOUR, "")), all), all); return holdsKey(one) ? HIDDEN : one; };
/** A conversation's name as a page shows it, from the whole of what Claude Code recorded: what looks like a key is hidden
 *  first, only then is it cut (half a key is not recognised). null = nothing to say. */
export const shownTitle = (whole: string, hide: Mask): string | null =>
  shorten(hide(cut(whole.replace(COLOUR, "").replace(/\s+/g, " ").trim(), 2000)), 120) || null;
/** A file's name: as any text, but words and numbers joined by `-` or `_` are no random run, however long, unless one of the
 *  `saved` secrets is in it. */
export function hideName(n: string, hide: Mask, saved: string[]): string {
  const p = plainText(n), m = hide(p), low = p.toLowerCase(); if (m === p || saved.some((v) => p.includes(v))) return m;
  return p.split(/[-_]+/).every((w) => /^(\p{Lu}?\p{Ll}*|\p{Lu}+)\d{0,5}\p{Ll}{0,2}$/u.test(w)) && !holdsKey(p) && hide(low) === low && m === "…" ? p : m;
}

// The playbook's bin/record has its own rule for what it notes (its KEY, wider than the page's; it must work without APAD).
// Here it is as written there, piece by piece: tools/work-test.ts compares the two.
export const RECORD_KEY = [
  String.raw`sk-ant-|PRIVATE KEY|(?<![A-Za-z0-9])[sr]k[-_][\w-]{16}|(AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{20}|xox[a-z]-`,
  String.raw`|glpat-|gh[pousr]_\w{16}|github_pat_|://[^\s/@]*:[^\s/]*@`,
  String.raw`|(?i:token|passw(or)?d|pwd|secret([_-]?key)?|api[_-]?key|private[_-]?key)[\"'${"`"}]?\]?\s*(:=|=>|=|:)\s*\S`,
  String.raw`|(?i:bearer|basic)\s+[\w.~+/=-]{16}|(hf|npm)_\w{16}|(?i:[_-]pass)\s*[=:]\s*\S|[0-9a-fA-F]{32}`,
  String.raw`|(?<!\S)(-u|--user)[\s=]*[^\s:]+:\S|(?i:passw(or)?d|pwd|passphrase)\s+(is|was)\s+(?!(not|never)\b)\S`,
  String.raw`|(?=[\w-]*[a-z])(?=[\w-]*[A-Z])(?=[\w-]*\d)[\w-]{32}`,
].join("");
/** Python's `(?i:…)`, which not every engine here knows, written out letter by letter. */
function spelled(py: string): string {
  let out = "", depth = 0, set = false;
  for (let i = 0; i < py.length; i++) {
    const c = py[i];
    if (c === "\\") { out += c + py[++i]; continue; }
    if (!depth && py.startsWith("(?i:", i)) { out += "(?:"; depth = 1; i += 3; continue; }
    if (set) set = c !== "]";
    else if (c === "[") set = true;
    else if (depth && c === "(") depth++;
    else if (depth && c === ")") depth--;
    else if (depth && /[a-z]/i.test(c)) { out += `[${c.toLowerCase()}${c.toUpperCase()}]`; continue; }
    out += c;
  }
  return out;
}
const NOTED = new RegExp(spelled(RECORD_KEY));
const RECORD_LOOK = 500; // as far as bin/record looks: a text goes cut to less, and its rule costs the square of a long run
const noted = (t: string) => NOTED.test(t.slice(0, RECORD_LOOK));

/** May this free text leave the device? Not when the page would hide anything of it, or bin/record would leave it out. */
export function sender(secrets: string[]) {
  const saved = savedForms(secrets), hide = hider(saved), plain = (t: string) => plainText(t.replace(COLOUR, ""));
  return {
    text: (t: string) => { const p = plain(t); return hide(t) === p && !noted(p); },
    /** a task's short name, as the name of its file */
    name: (n: string) => hideName(n, hide, saved) === plainText(n) && !noted(n),
  };
}
