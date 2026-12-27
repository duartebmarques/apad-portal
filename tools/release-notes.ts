// Release notes for users (SPEC D122) — the release tool's (tools/release.ts) source and checks of the notes.
// The notes are the newest section of the tracked CHANGELOG.md, written for users:
//   ## APAD next                       (D136: not released yet; a released one: ## APAD <version> (<date>))
//   <one summary sentence>
//   ### Added / ### Changed / ### Fixed   (each optional, never empty; a fix says its result, not the fault: "A failed copy can be made again at once")
//   ### After updating                    (required; "Nothing to do." when so)
// The checks (form and wording) give one plain sentence per problem, naming the file and the line.
import { flags } from "./text-rules";
import { NOTES_MAX, PAGE_ONLY } from "../server/release";
import { sections } from "../server/news";
import { newestVersion, numbered, versionOrder } from "../server/report-schema";

export const CHANGELOG = "CHANGELOG.md";
export const SECTIONS = ["Added", "Changed", "Fixed", "After updating"];
/** Words of the team's work that users do not know; extended when a release note slips through (data, not rules). */
export const DEV_WORDS = ["selftest", "self-test", "submodule", "hook", "bun", "PTY", "stdout", "stderr", "argv", "CI", "regex", "refactor",
  "refactored", "lint", "linter", "uicheck", "sticktest", "repo", "env", "JSON", "TypeScript", "pr.yml", "ci.yml", "SPEC", "QA"];
// a whole word, also as a plural ("submodules", "PTYs") or a part joined by a hyphen ("hook-based"); never inside a word ("Bunny")
const DEV_RE = new RegExp(`(?<![\\w.])(${DEV_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?:e?s)?(?![\\w])`, "i");
// the ids this project's spec gives its decisions (D10-D999, D60a), its requirements R10-R15 and its review findings (QJ-12);
// shorter forms ("D1", "R2", "M1") are ordinary words in user text and pass
const ID_RE = /\b(D\d{2,3}[a-z]?|R1[0-5]|Q[A-Z]-\d{2,3})\b/;
const HEX_RE = /(?<![\w-])(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,40}(?![\w-])/i;

export interface Section { heading: string; body: string; line: number; bodyLine: number; text: string }
/** The newest section (`## ` heading) of a changelog: its heading, body (trimmed), the file line of the heading and
 *  of the body's first line (an empty section: of its heading). */
export function newestSection(changelog: string): Section | null {
  const lines = changelog.replace(/\r\n?/g, "\n").split("\n");
  const start = lines.findIndex((l) => /^## /.test(l)); if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l)); if (end < 0) end = lines.length;
  let b = start + 1; while (b < end && !lines[b].trim()) b++;
  return { heading: lines[start], body: lines.slice(start + 1, end).join("\n").trim(), line: start + 1, bodyLine: (b < end ? b : start) + 1, text: lines.slice(start, end).join("\n").trim() };
}
/** A notes file given by hand: its own `## ` heading (if it starts with one) is left out, like a changelog section's. */
export function notesOfFile(text: string): { body: string; bodyLine: number } {
  const sec = newestSection(text), lines = text.replace(/\r\n?/g, "\n").split("\n"), first = lines.findIndex((l) => l.trim());
  if (sec && sec.line === first + 1 && !lines.slice(sec.line).some((l) => /^## /.test(l))) return { body: sec.body, bodyLine: sec.bodyLine };
  return { body: text.trim(), bodyLine: first < 0 ? 1 : first + 1 };
}

/** Problems of a notes body (the section without its heading); `first` = the file line of the body's first line. */
export function notesProblems(body: string, file: string, first = 1): string[] {
  const out: string[] = [], at = (i: number) => `${file} line ${first + i}`;
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  let i = lines.findIndex((l) => l.trim());
  if (i < 0) return [`${file} line ${first}: the notes are empty; write a summary sentence, the sections that apply (Added, Changed, Fixed) and After updating`];
  const size = body.trim().length;
  if (size > NOTES_MAX) out.push(`${at(i)}: the notes are ${size} characters long; What is new shows the first ${NOTES_MAX}, so shorten them`);
  const summary = lines[i].trim();
  if (/^(#|[-*+] |\d+\. )/.test(summary)) out.push(`${at(i)}: the notes start without a summary; their first line must be one sentence saying what this version brings`);
  else if (!/[.!]$/.test(summary) || /[.!?] +[A-Z]/.test(summary)) out.push(`${at(i)}: the summary must be one sentence ending with a full stop`);
  const seen: string[] = []; let current = "", lineCount = 0, headAt = -1;
  const close = () => { if (current && lineCount === 0) out.push(`${at(headAt)}: the section "${current}" is empty; write its lines or remove the heading`); };
  for (let j = i + 1; j < lines.length; j++) {
    const l = lines[j], h = l.match(/^#{1,6}\s+(.*?)\s*$/);
    if (h) {
      close();
      if (!/^### /.test(l) || !SECTIONS.includes(h[1])) { out.push(`${at(j)}: "${l.trim()}" is not one of the sections ### ${SECTIONS.join(", ### ")}`); current = ""; continue; }
      if (seen.includes(h[1])) out.push(`${at(j)}: the section "${h[1]}" appears twice`);
      else if (seen.length && SECTIONS.indexOf(h[1]) < SECTIONS.indexOf(seen[seen.length - 1])) out.push(`${at(j)}: the section "${h[1]}" is out of order (${SECTIONS.join(", ")})`);
      seen.push(h[1]); current = h[1]; lineCount = 0; headAt = j; continue;
    }
    if (!l.trim()) continue;
    if (!current) out.push(`${at(j)}: a line between the summary and the first section; the summary is one line, then the sections`);
    else lineCount++;
  }
  close();
  if (!seen.includes("After updating")) out.push(`${file} line ${first + lines.length - 1}: the notes have no "### After updating" section; say what a user must do after updating ("Nothing to do." when so)`);
  lines.forEach((l, j) => {
    if (!l.trim()) return;
    if (flags(l)) out.push(`${at(j)}: tells the user to run a command; name the place in APAD instead`);
    const hex = l.match(HEX_RE); if (hex) out.push(`${at(j)}: "${hex[0]}" looks like a commit hash; users know versions, not commits`);
    const dev = l.match(DEV_RE); if (dev) out.push(`${at(j)}: "${dev[1]}" is a word of the team's work; say what changed for the user`);
    const id = l.match(ID_RE); if (id) out.push(`${at(j)}: "${id[1]}" is an internal id; say what changed for the user`);
    if (l.includes(PAGE_ONLY)) out.push(`${at(j)}: holds the release tool's own marker line`);
  });
  return out;
}

/** Problems of the newest section, heading included; `release`: about to be released, so it has no number yet. */
export const sectionProblems = (sec: Section, release = false): string[] => [...(/^## APAD next\s*$/.test(sec.heading) || (!release && /^## APAD \d+\.\d+\.\d+ \(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2} UTC)?\)\s*$/.test(sec.heading)) ? [] : [`${CHANGELOG} line ${sec.line}: the section heading must be "## APAD next"${release ? "" : ' (once released "## APAD <version> (<YYYY-MM-DD>)")'}`]), ...notesProblems(sec.body, CHANGELOG, sec.bodyLine)];
/** Marks that the Update page would show as they are, and versions it would show empty (D122 g). */
export const shownProblems = (text: string): string[] => sections(text, null).flatMap((s, i) => { const name = s.version ?? "APAD next", raw = s.blocks.flatMap((b) => b.lines).map((l) => l.filter(([, m]) => m !== "c").map(([t]) => t).join("")).find((l) => /\*\*|`|\]\(|^#/.test(l));
  return [...(i && !s.blocks.length ? [`${CHANGELOG}: the section ${name} is empty`] : []), ...(raw ? [`${CHANGELOG}: the section ${name} has a mark the Update page cannot draw, in "${raw.slice(0, 60)}"`] : [])]; });
/** Problems of the changelog as a document: it has a section, and the newest one is fit to publish. */
export function changelogProblems(text: string): string[] { const sec = newestSection(text); return sec ? [...sectionProblems(sec), ...shownProblems(text)] : [`${CHANGELOG} has no section (a line starting with "## APAD ")`]; }

/** D136: the number of the release about to be made, from every `tag` ever used (those of another form are left out) and its
 *  notes: "### Added" there → the next minor version, else the next patch; `major` on the maintainer's word; the first
 *  is 1.0.0. A pre-release counts up below the release it leads to, and that release is never numbered below it. */
export function nextVersion(tags: string[], notes: string, o: { major?: boolean; pre?: boolean } = {}): string {
  const all = tags.filter(numbered).map((t) => t.replace(/^v/, "")), top = (xs: string[]) => newestVersion(xs.map((x) => `v${x}`))?.slice(1), last = top(all.filter((v) => !v.includes("-")));
  const [a, b, c] = (last ?? "0.0.0").split(".").map(Number);
  let next = !last ? "1.0.0" : o.major ? `${a + 1}.0.0` : /^### Added\s*$/m.test(notes) ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
  const led = top(all)?.split("-")[0]; if (led && versionOrder(led, next)! > 0) next = led;
  const pres = all.filter((v) => v.startsWith(`${next}-pre.`)).map((v) => Number(v.split("-pre.")[1]));
  return o.pre ? `${next}-pre.${Math.max(0, ...pres) + 1}` : next;
}

/** The bullets of a section that the section of the last release holds too (After updating aside). */
export function repeated(body: string, last: string): string[] {
  const bullets = (t: string) => t.replace(/\r\n?/g, "\n").split(/^### After updating\s*$/m)[0].split("\n").filter((l) => /^[-*] /.test(l)).map((l) => l.trim()), had = new Set(bullets(last));
  return bullets(body).filter((l) => had.has(l));
}
/** D136: the changelog once its newest section, `## APAD next`, is released. */
export const numberSection = (changelog: string, version: string, date: string) => changelog.replace(/^## APAD next[ \t]*(?=\r?$)/m, `## APAD ${version} (${date})`);

/** Below the notes on the Releases page only (What is new drops it, server/release.ts `plain()`): which file to take. */
export const downloadHint = (tag: string) => `${PAGE_ONLY}
APAD is an agentic development portal fueled by Claude Code: all your projects' sessions in one browser tab, a built-in playbook of agent roles and token-efficient rules, in one portable folder for Linux and Windows.

**Which file to download:** \`APAD-${tag}.zip\` is APAD itself: unpack it and follow *First start* on the front page. \`apad-${tag}.apadpkg\` is what an installed APAD downloads to update itself (APAD menu → Update APAD); \`SHA256SUMS\` holds the checksums of both. *Source code* is for developers and cannot update itself.`;

/** The text published as the release's notes: (a pre-release's first line,) the notes, then the hint, then `made` (the
 *  version with its date and commit, D136), then (D123 h)
 *  the machine lines of the problem reports it fixes or suppresses, below the page-only marker (What is new drops them;
 *  an install's update check reads them: server/release.ts reportLines). */
export const compose = (o: { tag: string; first?: string; notes?: string; made?: string; machine?: string[] }) =>
  [o.first, o.notes?.trim(), downloadHint(o.tag), o.made, o.machine?.length ? o.machine.join("\n") : ""].filter((x) => x).join("\n\n") + "\n";

/** The front page's headings the download hint sends readers to, and those of them the given front page lacks. */
export const hintHeadings = () => [...downloadHint("v0").matchAll(/\*([^*\n]+)\* on the front page/g)].map((m) => m[1]);
export function missingHeadings(readme: string): string[] {
  const heads = new Set(readme.split(/\r?\n/).filter((l) => /^#{2,3} /.test(l)).map((l) => l.replace(/^#+ /, "").trim()));
  return hintHeadings().filter((h) => !heads.has(h));
}
