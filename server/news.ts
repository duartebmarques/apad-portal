// What is new in each version (D122 g): the sections of the program's own CHANGELOG.md, for the Update page. The file is data:
// it is read up to a size, cut into plain pieces of text here, and the page makes elements of them with textContent.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { APAD_DIR } from "./layout";
import { dayOf, installed } from "./release";
import { repoOf } from "./copy";

/** The most APAD reads and shows: a larger file is treated as none, a longer list or section is cut. */
export const NEWS_LIMITS = { file: 1024 * 1024, sections: 100, section: 20_000 };
/** At a glance a part of more than `most` entries shows its first `shown`. */
export const GLANCE = { most: 4, shown: 3 };
/** A piece of a line: its text, and how it stands out: b(old), i(talic), c(ode). */
export type Bit = [text: string, mark?: "b" | "i" | "c"];
export interface Block { kind: "h" | "p" | "ul" | "ol"; /** the lines: one for h and p, each entry of a list */ lines: Bit[][] }
export interface News { /** null: the installed version, which has no number (a development copy) */ version: string | null; /** YYYY-MM-DD, "" = not known */ date: string; blocks: Block[]; /** the same at a glance: the first line, then the first sentences of each entry */ brief: Block[]; /** the brief leaves something out */ more: boolean; /** how many entries there are, when the brief leaves some out; else 0 */ all: number }

// a closing mark never follows a space: "*.md and *.ts" keeps its stars; each opening one looks no further than the next (a hostile file)
const SLANT = /(?<![\w*])\*(?=[^*\s])([^*]*[^*\s])\*(?![\w*])/g;
const MARKS = new RegExp(`\\*\\*(?=\\S)((?:[^*]|\\*(?!\\*))+)(?<=\\S)\\*\\*|${SLANT.source}|\`([^\`]+)\``, "g");
/** One line without Markdown's marks; a link keeps its words only. */
export function bits(line: string): Bit[] {
  const t = line.replace(/!?\[([^[\]]*)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, "$1"), out: Bit[] = []; let at = 0;
  for (const m of t.matchAll(MARKS)) {
    if (m.index > at) out.push([t.slice(at, m.index)]);
    out.push(m[1] !== undefined ? [m[1].replace(SLANT, "$1").replace(/`/g, ""), "b"] : m[2] !== undefined ? [m[2].replace(/`/g, ""), "i"] : [m[3], "c"]);
    at = m.index + m[0].length;
  }
  if (at < t.length) out.push([t.slice(at)]);
  return out;
}
/** An entry at a glance: its first sentence. A bold lead that stands alone ("**Follow a task.** Choose a task and …",
 *  "**News**: where …") is a title: it brings the first sentence that explains it. Never cut inside a sentence. */
export function lead(line: Bit[]): Bit[] {
  const text = line.map(([t]) => t).join(""), title = line[0]?.[1] === "b" ? line[0][0].length : 0;
  const m = /[.!?]["”)]?(?=\s+["“(]?[\p{Lu}\d])/u.exec(text.slice(title)), end = m ? title + m.index + m[0].length : text.length;
  const out: Bit[] = []; let at = 0;
  for (const [t, m] of line) { if (at >= end) break; const s = t.slice(0, end - at); out.push(m ? [s, m] : [s]); at += t.length; }
  return out;
}
/** Without a part that only says "Nothing to do.": it tells the reader nothing. */
const matters = (all: Block[]) => { const idle = (b?: Block) => b?.kind === "p" && /^Nothing to do\.?$/.test(b.lines[0].map(([t]) => t).join("").trim());
  return all.filter((b, i) => !(idle(b) && all[i - 1]?.kind === "h" && all[i + 1]?.kind !== "ul") && !(b.kind === "h" && idle(all[i + 1]) && all[i + 2]?.kind !== "ul")); };
/** A version's notes as the Update page shows them, of the program's own file or of a release on GitHub. */
export function shownOf(body: string): Pick<News, "blocks" | "brief" | "more" | "all"> {
  const all = matters(blocks(body.slice(0, NEWS_LIMITS.section)));
  let part = "", left = 0; const short = all.flatMap((b, i): Block[] => {
    if (b.kind === "h") { part = b.lines[0].map(([t]) => t).join(""); return [b]; }
    // a line that leads to a list stays whole: cut, the list would hang in the air
    if (!i || (b.kind === "p" && /^[uo]l$/.test(all[i + 1]?.kind ?? ""))) return [b];
    // what must be done after updating is never left out
    const lines = b.lines.length > GLANCE.most && part !== "After updating" ? b.lines.slice(0, GLANCE.shown) : b.lines; left += b.lines.length - lines.length;
    return [{ kind: b.kind, lines: lines.map(lead) }];
  });
  return { blocks: all, brief: short, more: JSON.stringify(short) !== JSON.stringify(all), all: left && all.reduce((n, b) => n + (/^[uo]l$/.test(b.kind) ? b.lines.length : 0), 0) };
}
function blocks(body: string): Block[] {
  const out: { kind: Block["kind"]; lines: string[] }[] = []; let open = false; // open: the next plain line goes on with the last one
  for (const raw of body.split("\n")) {
    const l = raw.trim(), last = out.at(-1); if (!l) { open = false; continue; }
    const h = l.match(/^#{1,6}\s+(.*)$/), li = l.match(/^([-*+]|\d{1,9}[.)])\s+(.*)$/);
    if (h) { out.push({ kind: "h", lines: [h[1]] }); open = false; }
    else if (li) { const kind = /\d/.test(li[1]) ? "ol" : "ul"; if (last?.kind === kind) last.lines.push(li[2]); else out.push({ kind, lines: [li[2]] }); open = true; }
    else if (open && last) last.lines[last.lines.length - 1] += ` ${l}`;
    else { out.push({ kind: "p", lines: [l] }); open = true; }
  }
  return out.map((b) => ({ kind: b.kind, lines: b.lines.map(bits) }));
}
/** Every section (`## ` heading) of a changelog, newest first. The newest may still be called "APAD next" (it gets its
 *  number and date after the release was made, D136): it is that of the `running` version, made on `made`. */
export function sections(changelog: string, running: string | null, made = ""): News[] {
  const text = changelog.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
  return text.split(/^## /m, NEWS_LIMITS.sections + 1).slice(1).map((s, i) => {
    const end = s.indexOf("\n"), head = (end < 0 ? s : s.slice(0, end)).trim().replace(/^APAD\s+/, ""), m = head.match(/^(.*\S)\s+\((\d{4}-\d{2}-\d{2})\)$/);
    const next = !i && head === "next";
    return { version: next ? running : (m?.[1] ?? head).slice(0, 80), date: next ? made : m?.[2] ?? "", ...shownOf(end < 0 ? "" : s.slice(end + 1)) };
  });
}
/** What the Update page shows; no file, or one that holds no news (an odd one): no sections, only the Releases page ("" = not known). */
export function news(dir = APAD_DIR): { sections: News[]; releases: string } {
  const i = installed(dir); let text = "";
  try { const f = join(dir, "CHANGELOG.md"), s = statSync(f); if (s.isFile() && s.size <= NEWS_LIMITS.file) text = readFileSync(f, "utf8"); } catch {}
  return { sections: sections(text, i.version, dayOf(i)), releases: releasesPage(dir) };
}
/** The repository's Releases page; "" = not known. */
export function releasesPage(dir = APAD_DIR): string { const repo = installed(dir).repo || repoOf(dir); return repo ? `https://github.com/${repo}/releases` : ""; }
