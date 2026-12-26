// What is new in each version (D122 g): the sections of the program's own CHANGELOG.md, for the Update page. The file is data:
// it is read up to a size, cut into plain pieces of text here, and the page makes elements of them with textContent.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { APAD_DIR } from "./layout";
import { dayOf, installed } from "./release";
import { repoOf } from "./copy";

/** The most APAD reads and shows: a larger file is treated as none, a longer list or section is cut. */
export const NEWS_LIMITS = { file: 1024 * 1024, sections: 100, section: 20_000 };
/** At a glance a version of more than `most` entries shows its first `shown`. */
export const GLANCE = { most: 6, shown: 5 };
/** A piece of a line: its text, and how it stands out: b(old), i(talic), c(ode). */
export type Bit = [text: string, mark?: "b" | "i" | "c"];
export interface Block { kind: "h" | "p" | "ul" | "ol"; /** the lines: one for h and p, each entry of a list */ lines: Bit[][] }
export interface News { /** null: the installed version, which has no number (a development copy) */ version: string | null; /** YYYY-MM-DD, "" = not known */ date: string; blocks: Block[]; /** the same in three: what is shown at a glance (whole sentences, never a part of an entry), what follows on a press, and what is to do after updating, always shown */ brief: Block[]; rest: Block[]; after: Block[]; /** how many entries there are, when `rest` holds some; else 0 */ all: number }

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
/** Without a part that only says "Nothing to do.": it tells the reader nothing. */
const matters = (all: Block[]) => { const idle = (b?: Block) => b?.kind === "p" && /^Nothing to do\.?$/.test(b.lines[0].map(([t]) => t).join("").trim());
  return all.filter((b, i) => !(idle(b) && all[i - 1]?.kind === "h" && all[i + 1]?.kind !== "ul") && !(b.kind === "h" && idle(all[i + 1]) && all[i + 2]?.kind !== "ul")); };
/** A version's notes as the Update page shows them, of the program's own file or of a release on GitHub. */
export function shownOf(body: string): Pick<News, "blocks" | "brief" | "rest" | "after" | "all"> {
  const all = matters(blocks(body.slice(0, NEWS_LIMITS.section))), from = all.findIndex((b) => b.kind === "h" && b.lines[0].map(([t]) => t).join("") === "After updating");
  // it stands first (D122); in the versions before that, last
  const next = all.findIndex((b, i) => i > from && b.kind === "h"), to = from < 0 ? 0 : next < 0 ? all.length : next;
  const news = from < 0 ? all : [...all.slice(0, from), ...all.slice(to)], after = from < 0 ? [] : all.slice(from, to), entries = (b: Block) => (/^[uo]l$/.test(b.kind) ? b.lines.length : 0), n = news.reduce((sum, b) => sum + entries(b), 0);
  if (n <= GLANCE.most) return { blocks: all, brief: news, rest: [], after, all: 0 };
  const brief: Block[] = [], rest: Block[] = []; let room = GLANCE.shown; // in the file's order, so that the rest follows below what was there
  for (const b of news) {
    if (!room) { rest.push(b); continue; }
    const k = entries(b); brief.push(k > room ? { kind: b.kind, lines: b.lines.slice(0, room) } : b); if (k > room) rest.push({ kind: b.kind, lines: b.lines.slice(room), ...(b.kind === "ol" && { start: room + 1 }) }); room -= Math.min(k, room); // `start`: numbered on
  }
  return { blocks: all, brief, rest, after, all: n };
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
  const text = changelog.replace(/\r\n?/g, "\n").replace(/^[ \t]*<!--.*-->[ \t]*\n/gm, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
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
