// D145: what a text that leaves this computer holds that may be private. One search for every place that sends
// something others can read (first: a suggestion to the playbook, suggest.ts). It names each find with its place and
// decides nothing: the caller refuses on a key and asks about the rest. Keys by the rules of redact.ts (`holdsKey`)
// and of the leak guard (tools/leak-check.ts, secrets only); their value is never in an answer.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { holdsKey, KEY_FILES, keyRanges, type Range } from "./redact";
import { gitEnv } from "./integrate";
import { run } from "./os";
import { limit } from "./testswitch";
import { transcriptDirName } from "./projects";
import { findNotes, loadTerms, Scanner } from "../tools/leak-check";

export type What = "key" | "email" | "folder" | "project" | "word" | /** the user's name in git's settings */ "name";
/** One line that leaves: of the title, the text or a file. Line 0 of a file is its name. `old`: public already, given only
 *  as the neighbour of a line that leaves: nothing is found in it alone. */
export interface Part { in: "title" | "text" | "file"; path?: string; line: number; t: string; old?: true }
/** `from`, `to`: where the find stands in that line (as JavaScript counts: `t.slice(from, to)`). `till`: it goes on over the
 *  line's end, up to `to` in line `till.line`; then this `to` is the end of the first line. */
export interface Place extends Range { in: Part["in"]; path?: string; line: number; till?: { line: number; to: number } }
export interface Find { what: What; /** a key mostly hidden, all else as it stands there (a name or a word with one space for any gap) */ value: string; places: Place[] }
/** What is private on this computer, beside keys and e-mail addresses. `people`: the user's name as git has it; `words`, `patterns`: the private words as they are, and as rules. */
export interface Known { folders: string[]; names: string[]; people: string[]; words: string[]; patterns: RegExp[]; secrets: string[] }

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
/** `name` as a whole word in a text of `oneForm`, in any case, with any gap where it has a space: also a line end or a space that does not break. */
export const wholeWord = (name: string, anyCase = true) => new RegExp(`${WORD_BEFORE}${oneForm(name).trim().split(/\s+/).map(esc).join("\\s+")}${WORD_AFTER}`, anyCase ? "giu" : "gu");
/** A name of one word can be an ordinary word too ("will"): only in its own case. */
export const personRe = (name: string) => wholeWord(name, /\s/.test(name.trim()));

/** The playbook's private words: the list its own lint reads, and terms.txt of a private notes folder. A list that is
 *  there and cannot be read is an error: nothing may pass as searched that was not. */
function wordsOf(pb: string): { words: string[]; patterns: RegExp[] } {
  const base = process.platform === "win32" ? process.env.APPDATA || join(homedir(), "AppData", "Roaming") : process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), notes = findNotes(pb);
  const files = [process.env.PLAYBOOK_PRIVATE_TERMS || join(base, "agentic-pipeline-playbook", "private-terms.txt"), ...(notes ? [join(notes, "terms.txt")] : [])];
  const lines = files.filter((f) => existsSync(f)).flatMap((f) => {
    let t: string; try { t = readFileSync(f, "utf8"); } catch { throw new Error(`the list of your private words (${basename(f)}) could not be read, so nothing can be searched for them`); }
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
function folderRe(folder: string): RegExp {
  const drive = /^([A-Za-z]):/.exec(folder)?.[1], rest = folder.slice(drive ? 2 : 0).split(/[\\/]+/).filter(Boolean).map(esc).join("[\\\\/]{1,4}");
  return new RegExp(`${drive ? `(?:${WORD_BEFORE}${drive}:|(?:[\\\\/]mnt)?[\\\\/]${drive})` : ""}[\\\\/]{1,4}${rest}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])(?:[\\\\/][^\\s"'\`<>()\\[\\]{}|;,*]*)?`, drive ? "giu" : "gu");
}
/** A folder as Claude Code names it in its own (`-home-ana-notes`): every sign but letters and digits a dash. What follows
 *  cannot be told from the rest of its path. A name of one part (`-root`) is an ordinary word elsewhere: only after a separator. */
function dashedRe(folder: string): RegExp {
  const d = transcriptDirName(folder), win = /^[A-Za-z]:/.test(folder), one = !/[A-Za-z0-9]-+[A-Za-z0-9]/.test(d);
  return new RegExp(`${one ? "(?<=[\\\\/])" : "(?<![\\p{L}\\p{N}_-])"}${esc(d)}(?![\\p{L}\\p{N}])[A-Za-z0-9-]*`, win ? "giu" : "gu");
}
/** `git@host:` is how git names a server, nobody's address. Begins only where no sign of an address stands before it: a long line costs its length. */
const EMAIL = /(?<![\p{L}\p{N}._%+'-])(?!git@)[\p{L}\p{N}_%+][\p{L}\p{N}._%+'-]{0,63}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}[\p{L}\p{N}-]{1,23}/giu;

const PEM = /^-----BEGIN /;
/** A key as it may be shown: its first signs, the rest as dots, as long as it was. */
export const hideKey = (v: string) => { if (PEM.test(v)) return v; const n = Math.min(6, Math.floor(v.length / 4)); return v.slice(0, n) + "•".repeat(v.length - n); };
const crosses = (a: Range, b: Range) => a.from < b.to && b.from < a.to;

/** Everything found in `parts`, equal values as one find, keys first, then by where they stand. `shown` gives the lines that hold a key, with it hidden;
 *  `hide` does so with the same keys in any other text that is shown with them, in a name (`path`) with every key.
 *  Only text is searched here: a caller names the files that are none. The lines of one text stand together, in their order. */
export async function search(parts: Part[], known: Known, dir: string): Promise<{ finds: Find[]; shown: Map<Part, string>; hide: (t: string, path?: true) => string }> {
  const finds = new Map<string, Find>(), shown = new Map<Part, string>(), withKey = new Set<string>(), byFile = new Map<string, Part[]>(), had = new Map<Part, Range[]>(), raw = new Set<string>(), nr = new Map(parts.map((p, i) => [p, i])), first = new Map<Find, number>();
  const add = (what: What, p: Part, r: Range, value = p.t.slice(r.from, r.to), till?: Place["till"], is = value) => {
    const k = `${what}\0${what === "key" || what === "folder" ? is : is.toLowerCase()}`, f = finds.get(k) ?? { what, value, places: [] }; if (!finds.has(k)) first.set(f, nr.get(p)! + r.from / 1e9);
    f.places.push({ in: p.in, ...(p.path === undefined ? {} : { path: p.path }), line: p.line, from: r.from, to: r.to, ...(till ? { till } : {}) }); finds.set(k, f);
  };
  const guard = new Scanner(dir, known.secrets, []); guard.pub = false; // the leak guard's rules for secrets
  const flagged = (f: () => void) => { guard.findings.length = 0; f(); return guard.findings.map((x) => x.rule); };
  /** Where the keys stand in a line or a name. */
  const keysIn = (t: string, line: number, of: string): Range[] => {
    let keys = keyRanges(t, of);
    for (const s of known.secrets) for (let i = t.indexOf(s); i >= 0; i = t.indexOf(s, i + s.length)) keys.push({ from: i, to: i + s.length });
    if (!keys.length && (holdsKey(t, of) || flagged(() => guard.line(t, line, of)).length)) keys = [{ from: 0, to: t.length }]; // a rule that does not say where
    keys.sort((a, b) => a.from - b.from || b.to - a.to);
    return keys.reduce<Range[]>((a, r) => { const l = a.at(-1); if (l && r.from < l.to) l.to = Math.max(l.to, r.to); else a.push({ ...r }); return a; }, []);
  };
  const hidden = (t: string, keys: Range[]) => keys.reduce((l, r) => l.slice(0, r.from) + hideKey(t.slice(r.from, r.to)) + l.slice(r.to), t);
  const longest = (a: string[]) => [...a].sort((x, y) => y.length - x.length), free = (p: Part, r: Range) => r.to > r.from && !had.get(p)?.some((x) => crosses(x, r)), take = (p: Part, r: Range) => { const l = had.get(p); if (l) l.push(r); else had.set(p, [r]); };
  let t = performance.now(), pem = ""; const rest = async () => { if (performance.now() - t > 30) { await Bun.sleep(0); t = performance.now(); } }; // the open sessions go on meanwhile
  const rules: [What, RegExp[]][] = [["email", [EMAIL]], ["folder", longest(known.folders).flatMap((f) => [folderRe(f), dashedRe(f)])]], texts = new Map<string, Part[]>();
  for (const p of parts) {
    await rest(); const of = p.path ?? "", id = `${p.in}\0${of}`, whole = { from: 0, to: p.t.length }, text = `${id}\0${p.in === "file" && !p.line ? "name" : ""}`;
    const l = texts.get(text); if (l) l.push(p); else texts.set(text, [p]); if (p.old) continue;
    if (p.in === "file" && p.line) { const f = byFile.get(id); if (f) f.push(p); else byFile.set(id, [p]); }
    if (p.line && pem === id) { shown.set(p, hideKey(p.t)); take(p, whole); if (/-----END /.test(p.t)) pem = ""; continue; } // the lines of a private key
    const keys = keysIn(p.t, p.line, of);
    for (const r of keys) { const v = p.t.slice(r.from, r.to); take(p, r); add("key", p, r, hideKey(v), undefined, v); if (p.line) withKey.add(id); if (!PEM.test(p.t.slice(r.from))) { if (v.length >= 8) raw.add(v); } else if (p.line && !/-----END /.test(p.t)) pem = id; }
    if (keys.length) shown.set(p, hidden(p.t, keys));
    else if (p.in === "file" && !p.line && (KEY_FILES.test(of) || flagged(() => guard.path(of)).some((r) => /^P(2|6|9|10)$/.test(r)))) { take(p, whole); add("key", p, whole); } // the name of a file that holds keys: no secret itself
    // one spot is named once: a key before all else, a folder before the project in it
    for (const [what, res] of rules) for (const re of res) for (const m of p.t.matchAll(re)) {
      const r = { from: m.index!, to: m.index! + (what === "folder" ? m[0].replace(/[.:!?\\/]+$/, "") : m[0]).length };
      if (free(p, r)) { take(p, r); add(what, p, r); }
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
        const spots = on.map((x, i): Range => ({ from: i ? 0 : from, to: a + i === b ? to : x.t.length })); if (on.every((x) => x.old) || !on.every((x, i) => x.t === "" || !had.get(x)?.some((h) => crosses(h, spots[i])))) continue;
        on.forEach((x, i) => take(x, spots[i])); add(what, p, spots[0], m[0].replace(/\s+/g, " "), a === b ? undefined : { line: q.line, to });
      }
    }
    for (const p of ps) if (!p.old) for (const re of known.patterns) {
      await rest(); const same = oneForm(p.t).replace(/\s/g, " ");
      for (const m of p.t.matchAll(re)) { const r = { from: m.index!, to: m.index! + m[0].length }; if (free(p, r)) { take(p, r); add("word", p, r); } }
      if (same !== p.t) for (const m of same.matchAll(re)) { const r = { from: placeIn(p.t, m.index!), to: placeIn(p.t, m.index! + m[0].length, true) }; if (free(p, r)) { take(p, r); add("word", p, r, m[0]); } }
    }
  }
  // a key that only the whole file shows (a sign-in file with its value on the next line)
  for (const [id, ps] of byFile) if (!withKey.has(id) && holdsKey(ps.map((p) => p.t).join("\n"), ps[0].path)) {
    const at = ps.find((p) => /_auth|_password|\bpassword/i.test(p.t)) ?? ps[0]; add("key", at, { from: 0, to: at.t.length }, hideKey(at.t), undefined, at.t); for (const p of ps) shown.set(p, hideKey(p.t));
  }
  const again = raw.size ? new RegExp(longest([...raw]).map(esc).join("|"), "g") : null, hide = (x: string, path?: true) => { const y = path ? hidden(x, keysIn(x, 0, x)) : x; return again ? y.replace(again, hideKey) : y; };
  return { finds: [...finds.values()].sort((a, b) => Number(b.what === "key") - Number(a.what === "key") || first.get(a)! - first.get(b)!), shown, hide };
}
