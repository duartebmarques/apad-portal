// D123 (o) The rest of the guard of the problem reports, beside the look before a tool: what the hooks of one turn leave each other,
// as small marks in the usage folder (<id>.refused, <id>.likely), and what comes of them.
//  refused  the guard refused a session's own post (reportguard.ts). A turn that would end so, with nothing handed over to
//           APAD, is held back once and told the right way (donehook.ts); never twice in a turn.
//  likely   the prompt names APAD and a word for reporting or a fault, in one of a few languages: Claude gets a line of
//           advice (cutoffhook.ts), and a turn that ends without a request lets the page ask (main.ts). Only a guess,
//           so nothing is held back for it. A mark holds a time, never a word of what was written.
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./atomic";
import { folderRepo } from "./postguard";
import { askCommand, askedTimes } from "./report-ask";

interface Mark { at: number; held?: true }
const file = (dir: string, id: string, what: "refused" | "likely") => join(dir, `${id}.${what}`);
const read = (f: string): Mark | null => { try { const j = JSON.parse(readFileSync(f, "utf8")); return typeof j?.at === "number" ? { at: j.at, ...(j.held === true ? { held: true as const } : {}) } : null; } catch { return null; } };
const gone = (f: string) => { try { rmSync(f, { force: true }); } catch {} };
/** A session's marks, for its end. */
export const reportMarks = (dir: string, id: string): string[] => [file(dir, id, "refused"), file(dir, id, "likely")];

export const HOW = (): string => { const c = askCommand(); return c ? `run this, it says how: ${c}` : "tell the user to open APAD menu, Problem reports, \"Report a problem\"."; };
/** An own post was refused just now. */
export function markRefused(dir: string, id: string, now = Date.now()): void { const f = file(dir, id, "refused"), was = read(f); try { writeAtomic(f, JSON.stringify({ ...was, at: now })); } catch {} }
/** At the turn's end: the words that hold it back, or null. Said only when it can be noted that it was said. */
export function holdBack(dir: string, id: string): string | null {
  const f = file(dir, id, "refused"), m = read(f); if (!m || m.held || askedTimes(dir, id).some((t) => t >= m.at)) return null;
  try { writeAtomic(f, JSON.stringify({ at: m.at, held: true })); } catch { return null; }
  return `APAD refused a post of this session to APAD's own GitHub issues, and nothing was handed over to APAD instead. If the user wants a problem of APAD reported, ${HOW()} If not, just finish; this is said once.`;
}

// a word for reporting, or for something that does not work; whole words, beginnings where a language bends them
const WORDS = ["report(ed|ing)?", "issue", "bugs?", "broken", "crash(ed|es|ing)?", "hangs?", "hung", "frozen", "freezes", "stuck", "fails?", "failed", "fault", "error", "problem", "does ?n[o']t work", "not working", "stopped working",
  "meld(e|en|et|ung)", "berichte(n)?", "fehler", "problem(e|en)?", "kaputt", "abgest[uü]rzt", "h[aä]ngt", "funktioniert nicht", "geht nicht",
  "report(a|ar|e|em)", "relat(a|ar|e|em|[oó]rio)", "problemas?", "erros?", "avariad[oa]", "bloqueou", "travou", "falh(a|ou)", "n[aã]o funciona", "reclama[rç]\\w*",
  "informa(r)?", "reporta(r)?", "err[oó]r(es)?", "fall(a|o|ó)", "roto", "se cuelga", "no funciona", "signale[rz]?", "probl[eè]mes?", "erreurs?", "panne", "plante", "bloqu[eé]e?", "ne (marche|fonctionne) pas",
  "segnala(re)?", "problemi?", "errore", "bloccato", "non funziona", "melden", "fout", "werkt niet", "vastgelopen", "zg[lł]o[sś]\\w*", "b[lł][aą]d", "nie dzia[lł]a"];
const LIKELY = new RegExp(`(?<![\\p{L}\\p{N}])(${WORDS.join("|")})(?![\\p{L}\\p{N}])|сообщ|ошибк|не работает|сломал|报告|報告|不具合|バグ|エラー|動かない|问题|錯誤|错误|버그|오류|신고`, "iu");
/** Does the user perhaps want a problem of APAD reported? Not in APAD's own repository, where such words are the work. */
export function likely(prompt: string, cwd: string, repos: readonly string[]): boolean {
  const p = prompt.slice(0, 4000).replace(/[’`´]/g, "'"); if (!/(?<![\p{Script=Latin}\p{N}\/\\.@_-])apad(?![\p{Script=Latin}\p{N}\/\\_-])/iu.test(p) || !LIKELY.test(p)) return false;
  const r = folderRepo(cwd); return !repos.some((x) => x.toLowerCase() === r);
}
/** At a prompt: a new turn begins, so what the last one left goes; the line for Claude, or "". */
export function atPrompt(dir: string, id: string, input: { prompt?: unknown; cwd?: unknown }, repos: readonly string[], now = Date.now()): string {
  gone(file(dir, id, "refused")); gone(file(dir, id, "likely"));
  if (typeof input.prompt !== "string" || !likely(input.prompt, typeof input.cwd === "string" ? input.cwd : ".", repos)) return "";
  try { writeAtomic(file(dir, id, "likely"), JSON.stringify({ at: now })); } catch {}
  return `APAD: should the user want a problem of APAD itself reported, ${HOW()} Never post such a report yourself; if they mean something else, ignore this line.`;
}
/** Once a turn ended (the server asks): was a request likely, and none came? */
export function unanswered(dir: string, id: string): boolean { const f = file(dir, id, "likely"), m = read(f); if (!m) return false; gone(f); return !askedTimes(dir, id).some((t) => t >= m.at); }

/** What the hooks are told on their command line, signs of [A-Za-z0-9_-] only: APAD's repositories, its port, and the settings
 *  file where the user keeps the password of the page in it. Without them (an older start) the names that never change. */
export interface GuardFacts { repos: string[]; port: number; key?: string }
export const packFacts = (f: GuardFacts): string => Buffer.from(JSON.stringify({ r: f.repos, p: f.port, ...(f.key ? { k: f.key } : {}) }), "utf8").toString("base64url");
export function readFacts(arg: string | undefined, moved: string): GuardFacts {
  try { const j = JSON.parse(Buffer.from(arg ?? "", "base64url").toString("utf8")); if (Array.isArray(j?.r) && j.r.every((x: unknown) => typeof x === "string") && typeof j.p === "number") return { repos: j.r, port: j.p, ...(typeof j.k === "string" ? { key: j.k } : {}) }; } catch {}
  try { return { repos: Object.entries(JSON.parse(readFileSync(moved, "utf8"))).flat() as string[], port: 0 }; } catch { return { repos: [], port: 0 }; }
}
