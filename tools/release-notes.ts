// Release notes for users (SPEC D122) — the release tool's (tools/release.ts) source and checks of the notes.
// The notes are the newest section of the tracked CHANGELOG.md, `## APAD next` (D136: not released yet; a released one:
// `## APAD <version> (<date>)`). How they are written, their sections, limits and words are the playbook's: its guide
// (GUIDE) and its bin/notes-check, which notesCheck() runs; the words of the team's work stand in agent/notes.json.
// Here stands only what APAD adds: what What is new can show, no command for users, no commit hash, no id of the spec.
// The checks give one plain sentence per problem, naming the file and the line.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { APAD_DIR } from "../server/layout";
import { pythonArgv } from "../server/os";
import { flags } from "./text-rules";
import { NOTES_MAX, PAGE_ONLY } from "../server/release";
import { sections } from "../server/news";
import { newestVersion, numbered, versionOrder } from "../server/report-schema";

export const CHANGELOG = "CHANGELOG.md";
export const GUIDE = "agentic-pipeline-playbook/agents/docs/skills/release-notes.md";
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

/** What APAD itself asks of a notes body (the section without its heading); `first` = the file line of the body's first line. */
export function notesProblems(body: string, file: string, first = 1): string[] {
  const out: string[] = [], size = published(body).length;
  if (size > NOTES_MAX) out.push(`${file} line ${first}: the notes are ${size} characters long; What is new shows the first ${NOTES_MAX}, so shorten them`);
  body.replace(/\r\n?/g, "\n").split("\n").forEach((l, j) => {
    if (!l.trim()) return;
    const at = `${file} line ${first + j}`;
    if (flags(l)) out.push(`${at}: tells the user to run a command; name the place in APAD instead`);
    const hex = l.match(HEX_RE); if (hex) out.push(`${at}: "${hex[0]}" looks like a commit hash; users know versions, not commits`);
    const id = l.match(ID_RE); if (id) out.push(`${at}: "${id[1]}" is an internal id; say what changed for the user`);
    if (l.includes(PAGE_ONLY)) out.push(`${at}: holds the release tool's own marker line`);
  });
  return out;
}
/** The notes as they are published: without the reasons for an exception, which are for a reader of the file (the hash of the notes counts them). */
export const published = (body: string) => body.replace(/\r\n?/g, "\n").replace(/^[ \t]*<!--\s*notes-check:.*-->[ \t]*\n?/gm, "").trim();

/** What the playbook's bin/notes-check says of the notes in `text`: of the section with this heading, else of the newest.
 *  `judged`: somebody who did not write them has to have passed exactly this text too. `why`: it could not be asked (no
 *  Python, an older playbook); then nothing is known, and each caller decides. `said`: exceptions, to be printed. */
export function notesCheck(text: string, o: { as: string; section?: string; judged?: boolean }, dir = APAD_DIR): { problems: string[]; said: string[]; why?: string } {
  const tool = join(dir, "agentic-pipeline-playbook", "bin", "notes-check"), none = (why: string) => ({ problems: [], said: [], why });
  if (!existsSync(tool)) return none("the playbook here has no bin/notes-check");
  const py = pythonArgv(); if (!py) return none("no Python was found on this computer");
  const r = Bun.spawnSync([...py, tool, "-", "--as", o.as, "--project", dir, "--json", ...(o.section ? ["--section", o.section] : []), ...(o.judged ? ["--judged"] : [])],
    { stdin: Buffer.from(text), stdout: "pipe", stderr: "pipe", timeout: 60000, windowsHide: true, env: { ...process.env, PYTHONUTF8: "1" } });
  let j: any = null; try { j = JSON.parse(r.stdout.toString()); } catch {}
  if (typeof j?.error === "string") return { problems: [`the notes cannot be judged: ${j.error}`], said: [] };
  if (!Array.isArray(j?.findings) || (r.exitCode === 0) !== (j.findings.length === 0)) return { problems: [`bin/notes-check gave no answer (exit ${r.exitCode}): ${(r.stderr.toString().trim() || r.stdout.toString().trim()).split("\n").pop()?.slice(0, 200)}`], said: [] };
  return { problems: j.findings.map((f: any) => `${o.as} line ${f.line}: ${f.seen}. Instead: ${f.instead}`), said: j.allowed.map((x: any) => `${o.as} line ${x.line}: an exception from "${x.rule}": ${x.reason}`) };
}

const NEXT_RE = /^## APAD next\s*$/;
/** What APAD itself asks of the newest section, heading included; `release`: about to be released, so it has no number yet.
 *  A released one is not judged again: its text is what was published. */
export const sectionProblems = (sec: Section, release = false): string[] => [...(NEXT_RE.test(sec.heading) || (!release && /^## APAD \d+\.\d+\.\d+ \(\d{4}-\d{2}-\d{2}\)\s*$/.test(sec.heading)) ? [] : [`${CHANGELOG} line ${sec.line}: the section heading must be "## APAD next"${release ? "" : ' (once released "## APAD <version> (<YYYY-MM-DD>)")'}`]), ...(release || NEXT_RE.test(sec.heading) ? notesProblems(sec.body, CHANGELOG, sec.bodyLine) : [])];
/** Marks that the Update page would show as they are, and versions it would show empty (D122 g). */
export const shownProblems = (text: string): string[] => sections(text, null).flatMap((s, i) => { const name = s.version ?? "APAD next", raw = s.blocks.flatMap((b) => b.lines).map((l) => l.filter(([, m]) => m !== "c").map(([t]) => t).join("")).find((l) => /\*\*|`|\]\(|^#/.test(l));
  return [...(i && !s.blocks.length ? [`${CHANGELOG}: the section ${name} is empty`] : []), ...(raw ? [`${CHANGELOG}: the section ${name} has a mark the Update page cannot draw, in "${raw.slice(0, 60)}"`] : [])]; });
/** Problems of the changelog as a document: it has a section, and the newest one, while it is not released, is fit to
 *  publish. `say` gets what is no problem: an exception, or that the playbook's check could not run. */
export function changelogProblems(text: string, say: (line: string) => void = () => {}): string[] {
  const sec = newestSection(text); if (!sec) return [`${CHANGELOG} has no section (a line starting with "## APAD ")`];
  const c = NEXT_RE.test(sec.heading) ? notesCheck(text, { as: CHANGELOG }) : { problems: [], said: [], why: undefined };
  c.said.forEach(say); if (c.why) say(`${CHANGELOG}: the newest notes were not checked by the playbook's rules: ${c.why}`);
  return [...sectionProblems(sec), ...c.problems, ...shownProblems(text)];
}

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
  const bullets = (t: string) => t.replace(/\r\n?/g, "\n").split(/^(?=### )/m).filter((x) => !/^### After updating\s*$/m.test(x)).join("").split("\n").filter((l) => /^[-*] /.test(l)).map((l) => l.trim()), had = new Set(bullets(last));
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
  [o.first, o.notes && published(o.notes), downloadHint(o.tag), o.made, o.machine?.length ? o.machine.join("\n") : ""].filter((x) => x).join("\n\n") + "\n";

/** D122: the release page `old` with other notes: what stands below the page-only marker (the hint, the version's line, the
 *  machine lines) stays. null: it has no such marker, so nobody can tell what to keep. */
export const withNotes = (old: string, notes: string) => { const at = old.indexOf(PAGE_ONLY); return at < 0 ? null : `${published(notes)}\n\n${old.slice(at)}`; };

/** The front page's headings the download hint sends readers to, and those of them the given front page lacks. */
export const hintHeadings = () => [...downloadHint("v0").matchAll(/\*([^*\n]+)\* on the front page/g)].map((m) => m[1]);
export function missingHeadings(readme: string): string[] {
  const heads = new Set(readme.split(/\r?\n/).filter((l) => /^#{2,3} /.test(l)).map((l) => l.replace(/^#+ /, "").trim()));
  return hintHeadings().filter((h) => !heads.has(h));
}
