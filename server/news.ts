// What is new in each version (D122 g): the sections of the program's own CHANGELOG.md, for the Update page. The file is data:
// it is read up to a size, cut into plain pieces of text here, and the page makes elements of them with textContent.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { APAD_DIR } from "./layout";
import { installed } from "./release";
import { repoOf } from "./copy";

/** The most APAD reads and shows: a larger file is treated as none, a longer list or section is cut. */
export const NEWS_LIMITS = { file: 1024 * 1024, sections: 100, section: 20_000 };
/** A piece of a line: its text, and how it stands out: b(old), i(talic), c(ode). */
export type Bit = [text: string, mark?: "b" | "i" | "c"];
export interface Block { kind: "h" | "p" | "ul" | "ol"; /** the lines: one for h and p, each entry of a list */ lines: Bit[][] }
export interface News { /** null: the installed version, which has no number (a development copy) */ version: string | null; date: string; blocks: Block[] }

const MARKS = /\*\*(?=\S)(.+?)\*\*|(?<![\w*])\*([^*\s][^*]*)\*(?![\w*])|`([^`]+)`/g;
/** One line without Markdown's marks; a link keeps its words only. */
export function bits(line: string): Bit[] {
  const t = line.replace(/!?\[([^[\]]*)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, "$1"), out: Bit[] = []; let at = 0;
  for (const m of t.matchAll(MARKS)) {
    if (m.index > at) out.push([t.slice(at, m.index)]);
    out.push(m[1] !== undefined ? [m[1].replace(/[*`]/g, ""), "b"] : m[2] !== undefined ? [m[2].replace(/`/g, ""), "i"] : [m[3], "c"]);
    at = m.index + m[0].length;
  }
  if (at < t.length) out.push([t.slice(at)]);
  return out;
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
 *  number after the release was made, D136): it is that of the `running` version. */
export function sections(changelog: string, running: string | null): News[] {
  const text = changelog.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
  return text.split(/^## /m, NEWS_LIMITS.sections + 1).slice(1).map((s, i) => {
    const end = s.indexOf("\n"), head = (end < 0 ? s : s.slice(0, end)).trim().replace(/^APAD\s+/, ""), m = head.match(/^(.*\S)\s+\((\d{4}-\d{2}-\d{2})\)$/);
    return { version: !i && head === "next" ? running : (m?.[1] ?? head).slice(0, 80), date: m?.[2] ?? "", blocks: end < 0 ? [] : blocks(s.slice(end + 1, end + 1 + NEWS_LIMITS.section)) };
  });
}
/** What the Update page shows; no file, or one that holds no news (an odd one): no sections, only the Releases page ("" = not known). */
export function news(dir = APAD_DIR): { sections: News[]; releases: string } {
  const i = installed(dir), repo = i.repo || repoOf(dir); let text = "";
  try { const f = join(dir, "CHANGELOG.md"), s = statSync(f); if (s.isFile() && s.size <= NEWS_LIMITS.file) text = readFileSync(f, "utf8"); } catch {}
  return { sections: sections(text, i.version), releases: repo ? `https://github.com/${repo}/releases` : "" };
}
