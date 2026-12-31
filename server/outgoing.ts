// D145: what a text that leaves this computer holds that may be private. One search for every place that sends
// something others can read (first: a suggestion to the playbook, suggest.ts). It names each find with its place and
// decides nothing: the caller refuses on a key and asks about the rest. Keys by the rules of redact.ts (`holdsKey`)
// and of the leak guard (tools/leak-check.ts, secrets only); their value is never in an answer.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { holdsKey, KEY_FILES, keyRanges, type Range } from "./redact";
import { findNotes, loadTerms, Scanner } from "../tools/leak-check";

export type What = "key" | "email" | "folder" | "project" | "word";
/** One line that leaves: of the title, the text or a file. Line 0 of a file is its name. */
export interface Part { in: "title" | "text" | "file"; path?: string; line: number; t: string }
/** `from`, `to`: where the find stands in that line (as JavaScript counts: `t.slice(from, to)`). */
export interface Place extends Range { in: Part["in"]; path?: string; line: number }
export interface Find { what: What; /** a key mostly hidden, all else as it stands there */ value: string; places: Place[] }
/** What is private on this computer, beside keys and e-mail addresses. */
export interface Known { folders: string[]; names: string[]; words: RegExp[]; secrets: string[] }

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const WORD_BEFORE = "(?<![\\p{L}\\p{N}_])", WORD_AFTER = "(?![\\p{L}\\p{N}_])";
/** `name` as a whole word, in any case. */
export const wholeWord = (name: string) => new RegExp(`${WORD_BEFORE}${esc(name)}${WORD_AFTER}`, "giu");

/** The playbook's private words: the list its own lint reads, and terms.txt of a private notes folder. A list that is
 *  there and cannot be read is an error: nothing may pass as searched that was not. */
function wordsOf(pb: string): RegExp[] {
  const base = process.platform === "win32" ? process.env.APPDATA || join(homedir(), "AppData", "Roaming") : process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), notes = findNotes(pb);
  const files = [process.env.PLAYBOOK_PRIVATE_TERMS || join(base, "agentic-pipeline-playbook", "private-terms.txt"), ...(notes ? [join(notes, "terms.txt")] : [])];
  return files.filter((f) => existsSync(f)).flatMap((f) => {
    let t: string; try { t = readFileSync(f, "utf8"); } catch { throw new Error(`the list of your private words (${basename(f)}) could not be read, so nothing can be searched for them`); }
    return loadTerms(t).map((x) => new RegExp(x.re.source, `${x.re.flags}g`));
  });
}
/** `folders`: the projects folders; `projects`: the listed projects, by name and folder. */
export function knownHere(o: { pb: string; folders: string[]; projects: { name: string; path: string }[]; secrets: (string | null | undefined)[] }): Known {
  const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } };
  const folders = [homedir(), process.env.HOME ?? "", ...o.folders, ...o.projects.map((p) => p.path)].flatMap((p) => [p, real(p)]).map((p) => p.replace(/[\\/]+$/, "")).filter((p) => p.length > 3);
  return { folders: [...new Set(folders)], names: [...new Set(o.projects.flatMap((p) => [p.name, basename(p.path)]).filter(Boolean))], words: wordsOf(o.pb), secrets: o.secrets.filter((x): x is string => !!x && x.length >= 8) };
}

/** A folder in each way it is written: with either separator, also doubled as in a settings file; a Windows drive also as
 *  Git Bash and WSL name it. The rest of the path belongs to the find. */
function folderRe(folder: string): RegExp {
  const drive = /^([A-Za-z]):/.exec(folder)?.[1], rest = folder.slice(drive ? 2 : 0).split(/[\\/]+/).filter(Boolean).map(esc).join("[\\\\/]{1,4}");
  return new RegExp(`${drive ? `(?:${WORD_BEFORE}${drive}:|(?:[\\\\/]mnt)?[\\\\/]${drive})` : ""}[\\\\/]{1,4}${rest}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])(?:[\\\\/][^\\s"'\`<>()\\[\\]{}|;,*]*)?`, drive ? "giu" : "gu");
}
/** `git@host:` is how git names a server, nobody's address. Begins only where no sign of an address stands before it: a long line costs its length. */
const EMAIL = /(?<![\p{L}\p{N}._%+'-])(?!git@)[\p{L}\p{N}_%+][\p{L}\p{N}._%+'-]{0,63}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}[\p{L}\p{N}-]{1,23}/giu;

const PEM = /^-----BEGIN /;
/** A key as it may be shown: its first signs, the rest as dots, as long as it was. */
export const hideKey = (v: string) => { if (PEM.test(v)) return v; const n = Math.min(6, Math.floor(v.length / 4)); return v.slice(0, n) + "•".repeat(v.length - n); };
const crosses = (a: Range, b: Range) => a.from < b.to && b.from < a.to;

/** Everything found in `parts`, equal values as one find, keys first. `shown` gives the lines that hold a key, with it hidden.
 *  Only text is searched here: a caller names the files that are none. */
export async function search(parts: Part[], known: Known, dir: string): Promise<{ finds: Find[]; shown: Map<Part, string> }> {
  const finds = new Map<string, Find>(), shown = new Map<Part, string>(), withKey = new Set<string>(), byFile = new Map<string, Part[]>();
  const add = (what: What, p: Part, r: Range) => {
    const own = p.t.slice(r.from, r.to), k = `${what}\0${what === "key" || what === "folder" ? own : own.toLowerCase()}`, f = finds.get(k) ?? { what, value: what === "key" && p.line ? hideKey(own) : own, places: [] };
    f.places.push({ in: p.in, ...(p.path === undefined ? {} : { path: p.path }), line: p.line, ...r }); finds.set(k, f);
  };
  const guard = new Scanner(dir, known.secrets, []); guard.pub = false; // the leak guard's rules for secrets
  const flagged = (f: () => void) => { guard.findings.length = 0; f(); return guard.findings.map((x) => x.rule); };
  const longest = (a: string[]) => [...a].sort((x, y) => y.length - x.length);
  const rules: [What, RegExp[]][] = [["email", [EMAIL]], ["folder", longest(known.folders).map(folderRe)], ["project", longest(known.names).map(wholeWord)], ["word", known.words]];
  let t = performance.now(), pem = "";
  for (const p of parts) {
    if (performance.now() - t > 30) { await Bun.sleep(0); t = performance.now(); } // the open sessions go on meanwhile
    const of = p.path ?? "", id = `${p.in}\0${of}`, whole = { from: 0, to: p.t.length }; let keys: Range[] = [];
    if (p.in === "file" && !p.line) { if (KEY_FILES.test(of) || flagged(() => guard.path(of)).some((r) => /^P(2|6|9|10)$/.test(r))) keys = [whole]; }
    else {
      if (p.in === "file") { const l = byFile.get(id); if (l) l.push(p); else byFile.set(id, [p]); }
      if (pem === id) { shown.set(p, hideKey(p.t)); if (/-----END /.test(p.t)) pem = ""; continue; } // the lines of a private key
      keys = keyRanges(p.t, of);
      for (const s of known.secrets) for (let i = p.t.indexOf(s); i >= 0; i = p.t.indexOf(s, i + s.length)) keys.push({ from: i, to: i + s.length });
      if (!keys.length && (holdsKey(p.t, of) || flagged(() => guard.line(p.t, p.line, of)).length)) keys = [whole]; // a rule that does not say where
      keys.sort((a, b) => a.from - b.from || b.to - a.to);
      keys = keys.reduce<Range[]>((a, r) => { const l = a.at(-1); if (l && r.from < l.to) l.to = Math.max(l.to, r.to); else a.push({ ...r }); return a; }, []);
    }
    let line = p.t;
    for (const r of keys) { add("key", p, r); withKey.add(id); if (p.line) line = line.slice(0, r.from) + hideKey(p.t.slice(r.from, r.to)) + line.slice(r.to); if (PEM.test(p.t.slice(r.from)) && !/-----END /.test(p.t)) pem = id; }
    if (line !== p.t) shown.set(p, line);
    const had = [...keys]; // one spot is named once: a key before all else, a folder before the project in it
    for (const [what, res] of rules) for (const re of res) for (const m of p.t.matchAll(re)) {
      const r = { from: m.index!, to: m.index! + (what === "folder" ? m[0].replace(/[.:!?\\/]+$/, "") : m[0]).length };
      if (r.to > r.from && !had.some((x) => crosses(x, r))) { had.push(r); add(what, p, r); }
    }
  }
  // a key that only the whole file shows (a sign-in file with its value on the next line)
  for (const [id, ps] of byFile) if (!withKey.has(id) && holdsKey(ps.map((p) => p.t).join("\n"), ps[0].path)) {
    const at = ps.find((p) => /_auth|_password|\bpassword/i.test(p.t)) ?? ps[0]; add("key", at, { from: 0, to: at.t.length }); for (const p of ps) shown.set(p, hideKey(p.t));
  }
  return { finds: [...finds.values()].sort((a, b) => Number(b.what === "key") - Number(a.what === "key")), shown };
}
