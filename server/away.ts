// D146 "Nobody is here": the questions of a project's sessions are refused instead of waiting for an answer. The one truth is the
// file of the playbook's guard (bin/route-gate --unattended, --attended): one for each project and computer, shared by all its
// worktrees. APAD shows it, writes it and takes it away. Being away only refuses, it never permits anything.
// The name and the form of that file are the guard's (`unattended_file` in bin/route-gate-part); tools/away-test.ts holds this file against it.
// Kept free of APAD's bigger modules: a hook starts with it at every prompt (server/cutoffhook.ts).
import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { writeAtomic } from "./atomic";

const WIN = process.platform === "win32";
/** `until`: when it ends by itself (ms), null = only when somebody ends it */
export interface Away { until: number | null }
/** What a session asks is refused while nobody is here: "all" = also Claude Code's own questions (APAD's hook `PermissionRequest` runs in it), "risky" = only what
 *  the project's checks of risky steps would ask, "none" = every question waits. */
export type Refused = "all" | "risky" | "none";
export const refusedOf = (hook: boolean, checks: () => boolean): Refused => (hook ? "all" : checks() ? "risky" : "none");
/** How long it holds when the words of a message switched it on. */
export const WORDS_HOLD = 24 * 3600e3;

// ---- which file ----
/** The folder of the guard's files, as `data_dir` names it. */
export function awayDir(env: Record<string, string | undefined> = process.env, win = WIN): string {
  const base = win ? env.LOCALAPPDATA || join(env.USERPROFILE || homedir(), "AppData", "Local") : env.XDG_STATE_HOME || join(env.HOME || homedir(), ".local", "state");
  return join(base, "agentic-pipeline-playbook", "unattended");
}
/** Real path as Python's `realpath`: also of what is not there (then its real beginning and the rest as written). */
function realOf(p: string): string {
  const abs = resolve(p); let at = abs; const rest: string[] = [];
  for (;;) {
    try { const r = realpathSync.native(at); return join(WIN ? r.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "") : r, ...rest); } catch {}
    const up = dirname(at); if (up === at) return abs; rest.unshift(basename(at)); at = up;
  }
}
/** Python's `normcase`. Windows lowers each sign by itself, and only one whose small letter leads back to it: "İ" and "ẞ" stay, and a "Σ" at a word's end is a plain one. */
export const caseKey = (p: string, win = WIN): string => (win ? p.replace(/\//g, "\\").replace(/[^]/g, (c) => { const l = c.toLowerCase(); return l.length === 1 && l.toUpperCase() === c ? l : c; }) : p);
export const fileOfKey = (key: string): string => `${createHash("sha256").update(key, "utf8").digest("hex").slice(0, 40)}.json`;
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };
const textOf = (p: string) => { try { return readFileSync(p, "utf8").replace(/^\ufeff/, ""); } catch { return ""; } };
/** The nearest folder at or above with .git, "" for none. */
function checkout(folder: string): string {
  for (let d = realOf(folder); ; d = dirname(d)) { try { lstatSync(join(d, ".git")); return d; } catch {} if (dirname(d) === d) return ""; }
}
/** The name of the file that holds it for this folder's project. */
export function awayName(folder: string): string {
  const top = checkout(folder); let git = top ? join(top, ".git") : realOf(folder);
  if (isFile(git)) { // a worktree or a submodule: "gitdir: <folder>"
    const t = textOf(git), i = t.indexOf("gitdir:"); git = resolve(top, i < 0 ? "" : t.slice(i + 7).trim());
    git = resolve(git, textOf(join(git, "commondir")).trim());
  }
  return fileOfKey(caseKey(realOf(git)));
}

// ---- reading and writing it ----
/** What such a file says, null = somebody is there. One that cannot be read or is half written counts as that, as for the guard, which then asks. */
function readAway(file: string, now: number): Away | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r"); if (!fstatSync(fd).isFile()) return null;
    const b = Buffer.alloc(64 * 1024), j = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b.subarray(0, readSync(fd, b, 0, b.length, 0))));
    const until = j && typeof j === "object" && "until" in j ? j.until : undefined;
    if (until === null) return { until: null };
    return typeof until === "number" && until * 1000 > now && until * 1000 <= 8.64e15 ? { until: Math.round(until * 1000) } : null;
  } catch { return null; } finally { if (fd !== null) closeSync(fd); }
}
/** Is the person away from this folder's project? */
export const awayOf = (folder: string, now = Date.now()): Away | null => readAway(join(awayDir(), awayName(folder)), now);
/** The same for many folders, asked every second: where nobody is away from anything, one look into the guard's folder is all it costs. */
export function awayMany(folders: Iterable<string>, now = Date.now()): Map<string, Away> {
  const out = new Map<string, Away>(), dir = awayDir(), on = new Map<string, Away>();
  let names: string[] = []; try { names = readdirSync(dir); } catch {}
  for (const n of names) if (/^[0-9a-f]{40}\.json$/.test(n)) { const a = readAway(join(dir, n), now); if (a) on.set(n, a); }
  if (on.size) for (const f of folders) { const a = on.get(awayName(f)); if (a) out.set(f, a); }
  return out;
}
/** The person is away until then (null: until somebody ends it). Throws when it cannot be written. */
export function setAway(folder: string, until: number | null): void {
  const dir = awayDir(); mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeAtomic(join(dir, awayName(folder)), JSON.stringify({ until: until === null ? null : until / 1000, project: checkout(folder) || realOf(folder) }));
}
/** The person is here again. Throws when the file stays. */
export const endAway = (folder: string): void => rmSync(join(awayDir(), awayName(folder)), { force: true });

// ---- the words of a message ----
/** What Claude Code itself puts into a prompt that no person wrote: a report of a helper, another session's message. */
const MACHINE = /^[ \t]*<\/?(task-notification|agent-message|cross-session-message|teammate-message|channel|system-reminder)\b/m;
/** What lies at the beginning of a message beside its words: the paths and pictures of attached files. */
const ATTACHED = /^\s*(?:(?:"(?:~?\/|[A-Za-z]:[\\/]|\\\\)[^"\n]*"|'(?:~?\/|[A-Za-z]:[\\/]|\\\\)[^'\n]*'|@?(?:~?\/|[A-Za-z]:[\\/]|\\\\)(?:\\ |\S)*|\[Image #\d+\]|§§)(?:\s+|$))+/;
/** Only the sentences that the person typed; what they quote becomes a sign that no phrase has, and what they pasted or attached one that a phrase may follow. */
function typed(prompt: string): string {
  const gap = " § ", own = prompt.replace(/<pasted_content\b[^>]*>[^]*?(<\/pasted_content\b[^>]*>|$)/g, " §§ ");
  if (/^\s*([<!]|\/[\w:-]+(\s|$))/.test(own) || MACHINE.test(own) || /^\s*Another \w+ session sent a message:/.test(own)) return "";
  return own.slice(0, 4000).replace(ATTACHED, "")
    .replace(/(```|~~~)[^]*?(\1|$)/g, gap).replace(/`[^`]*(`|$)/g, gap)
    .replace(/^[ \t]*[>#|].*$/gm, gap)
    .replace(/"[^"]*("|$)|[“„][^“”]*([“”]|$)|«[^»]*(»|$)|‘[^‘\n]*?’(?!\p{L})/gu, gap).replace(/[’`´]/g, "'")
    .replace(/(?<![\p{L}\p{N}])'(?=\S)[^\n]*?\S'(?![\p{L}\p{N}])/gu, gap);
}
const FILL = "(?:(?:ok(?:ay)?|hi|hey|hello|thanks|thank you|great|good|perfect|fine|yes|yep|no|so|and|but|then|now|also|just|please|pls|well|alright|anyway|meanwhile|from now on|for now|by the way|btw|sorry) )*";
const HOW = "(?:(?:fully|completely|totally|entirely|all|more|just|on|being|be) )*";
/** the word itself; "autonomous" and "unattended" also stand before a thing ("the autonomous mode"), so what follows them counts */
const ALONE = `${HOW}(?:autonomously(?! (?:is|was|were|means|did|does|has|had|sounds|instead)\\b)|(?:autonomous|unattended)(?= (?:until|till|while|for|and|on|with|through|from|now|today|tonight|overnight|as|since|because|please|then|again|all|here|§)\\b| §|$))`;
/** what the work is: a few words, none of which begins a thought of its own */
const WORK = "(?:(?:on|with|through) (?:(?!(?:that|which|how|whether|who|when|where|if|lets?|letting|ma[kd]e|makes|making|not|never|without|to)\\b)[^ ]+ ){1,8}(?<!ing ))?";
const TOLD = "(?:(?:you (?:can|may|should|must|have to|need to|are to|will)|(?:i want|i need|i would like|i'd like) you to|let's|feel free to) )?(?:(?:please|just|now|then|also|simply) )*";
const ONLY = "(?! ?(?:only|if|when|once)\\b)(?!.* (?:only if|only when|if|when|once)\\b)"; // a condition or a rule, not a word about now
const GO = "(?:keep (?:going|working|on|it up|at it)(?: on)?|keep|continue(?: working| going| to work)?|go on|go ahead|carry on|proceed|move on|work|working)";
const END = "(?= (?:(?:until|till|for|from|now|today|tonight|all|the|and|so|but|while|over|this|during|at|a|then|soon|again|already|anyway|here|please|pls|just|keep|continue|finish|carry|go on|don't|dont|do not|you|thanks|bye|good ?night)\\b|in (?:a|\\d+|five|ten|half) )| §|$)";
const NIGHT = "(?:(?:(?:heading|going) (?:out|off|home)|off|out|gone|leaving) for (?:the (?:night|day|evening|weekend)|tonight|today)|calling it a (?:night|day))";
const AWAY = `(?:(?:now|then|also|soon|all|probably|mostly|out and) )*(?:away|absent|offline|asleep|afk|(?:going|off|heading) to (?:bed|sleep)|${NIGHT})`;
const ME = `(?:i(?:'ll|ll| will) (?:then |now |also |soon |probably |mostly )*be|i(?:'m|m| am)(?: going to be| about to be)?) ${AWAY}${END}`;
const BED = `(?:(?:going|off|heading) to bed|${NIGHT})${END}`;
const NO = "(?:do not|don't|dont|never|no need to|you (?:do not|don't|dont|need not|needn't) (?:have to |need to )?|there is no need to )";
const SAYS = [
  `${FILL}${TOLD}${GO} ${WORK}${ALONE}${ONLY}`, `${FILL}${TOLD}(?:run|stay|act|operate|remain|be|go|do (?:it|this|that|everything|all of it|the rest)) ${ALONE}${ONLY}`,
  `${FILL}${TOLD}${HOW}autonomously (?:keep|continue|go on|carry on|proceed|work)\\b${ONLY}`,
  `${FILL}(?:(?:because|since|as|while) )?${ME}`, `${FILL}${BED}`,
  `${FILL}${TOLD}(?:${GO}|finish|do|${NO} ?stop)(?: (?!not\\b)[^ ]+){0,10}? (?:while|because|since) ${ME}`,
  `${FILL}(?:(?:because|since|as|while) )?(?:(?:there (?:is|will be)|there'll be|there's) (?:nobody|no one|no-one)|(?:nobody|no one|no-one|nobody else) (?:is|will be)) (?:here|there|around|home|at the computer|at the keyboard)${END}`,
  `${FILL}${NO} ?(?:ever )?wait for (?:me|my (?:answers?|reply|replies|ok|okay|input|approval|confirmation))(?! here\\b)${END}`,
].map((s) => new RegExp(`^${s}`, "iu"));
/** The person says that they are there: a sentence with it switches nothing on, unless it also says that they leave. */
const HERE = new RegExp(`^${FILL}(?:(?:because|since|as) )?i(?:'m|m| am) (?:(?:still|right|now|already|always|finally|just) )*(?:here|back|home|awake|around|at (?:the|my) (?:computer|keyboard|desk))(?= (?:now|again|and|so|already|too|anyway|today|if|when|whenever)\\b| §|$)`, "iu"), LEAVES = new RegExp(`^${FILL}(?:${ME}|${BED})`, "iu");
/** A part of a sentence after which the rest is not said about now: a refusal that goes on after a comma, or somebody else's words. */
const TURNS = /(?:^| )(?:do not|don't|dont|never|not|said|says|say|saying|wrote|writes|told \S+|asked|asks|answered|reads|called|titled|e\.?g\.?|for example|like|such as)$/i;
/** An unmistakable wish not to go on WITHOUT THEM; only that stands against a leave. A refusal of one thing is none, nor is any sentence with a condition. */
const DONT = "(?:(?:i )?(?:do not|don't|dont)(?: want you to)?|never|you (?:should not|shouldn't|must not|mustn't|may not|cannot|can't|are not to)|i (?:want|would like) you (?:to not|not to)|no need to)(?: (?:ever|just|please|simply))*";
const GONE = "(?:while|when|once|after|as soon as|if) i(?:'m|m| am|'ve|'ll)? (?:(?:be|have|just|now|not|all) )*(?:away|gone|asleep|sleep(?:ing)?|in bed|out|off|absent|offline|afk|leav(?:e|ing)|left|(?:go|going)(?! (?:over|through|on|ahead|with)\\b)|here|there|around)\\b(?<!(?<!not )(?:here|there|around))";
const THEM = `(?:by (?:yourself|yourselves)|on your own|alone|autonomously|unattended|without (?:me|asking)|${GONE}|(?:until|till) i(?:'m|m|'ve|'ll)?)\\b(?! (?:on|with) )`;
const WHOLE = `(?: (?:now|then|please|here|tonight|overnight|today|yet|any ?more|any further|at all|for now|before (?:you )?(?:${GO}|continuing|going on)))*$`;
const REFUSED = new RegExp(`^${FILL}(?:${DONT} (?:(?:${GO}|(?:run|stay|act|operate|finish|do|start|work on)(?: (?:everything|anything))?) ${THEM}|(?:(?!keep\\b(?! (?:going|working|on|it|at)\\b)|work\\b)${GO}|do anything)${WHOLE})` /* "the tests that don't work" is no order */
  + `|(?:stop|pause)(?: (?:working|there|here|everything|it|all work|the work|now))? (?:${GONE}|(?:until|till) i\\b)|(?:stop (?:working|everything|all work|the work)|do nothing)(?: ${THEM}|${WHOLE})|wait (?:here )?(?:for me(?: to (?:be|come|get) back)?|(?:until|till) i(?:'m|m| am)? (?:back|here|up|awake|return|wake up|come back|get back)(?: (?:again|home))?)${WHOLE})`, "iu");
/** What makes it a rule for a case or for later; their own leaving is none. */
const CASE = new RegExp(`\\b(?:if|unless|when|whenever|once|after|as soon as|in case|then (?:please |just )*(?:stop|pause|wait|do|don't|dont))\\b`, "iu"), OWN = new RegExp(`\\b(?!if\\b)${GONE}`, "giu");
/** The sentences of a text and their parts; `ask`: it ends in a question mark, `dash`: it goes on after one. */
const sentences = (text: string) => text.split(/(?<=[.!?…;])(?=\s|$)|\n|(?=\s[-–—]\s)/).map((s) => ({ ask: /\?\s*$/.test(s), dash: /^\s+[-–—]\s/.test(s), parts: s.replace(/^[\s\-–—*•]+(\d+[.)]\s)?/, "").split(/[,()]| [-–—] /).map((p) => p.replace(/[.!?…;:\s]+/g, " ").trim()) }));
const says = (r: RegExp, p: string) => r.test(p) || r.test(p.replace(/^.*§§ /, ""));
/** An unmistakable wish not to go on without them, in any sentence. */
function saysStop(all: ReturnType<typeof sentences>): boolean {
  let on = ""; // the sentence so far: a dash does not end it
  for (const { dash, parts } of all) {
    on = `${dash ? on : ""} ${parts.join(" , ")}`; if (CASE.test(on.replace(OWN, ""))) continue;
    // "do not, whatever happens, go on" is read without what stands between
    if (parts.some((p, i) => [p, ...(TURNS.test(p) ? parts.slice(i + 1).map((q) => `${p} ${q}`) : [])].some((q) => q.split(/ (?:so|(?<!\b(?:anything|nothing) )but) | (?:and )?(?=(?:do not|don't|dont|never)\b)/i).some((x) => says(REFUSED, x))))) return true;
  }
  return false;
}
/** Do the person's own words say that nobody will answer? A few whole phrases in English, each at the beginning of a part of a sentence, so that
 *  a word about somebody else's work, a refusal and a question do not count. It guesses towards yes: a wrong yes costs one press, a wrong no the night. */
export function saysAway(prompt: string): boolean {
  const all = sentences(typed(prompt)); if (saysStop(all)) return false;
  for (const { ask, parts } of all) {
    if (parts.some((p) => says(HERE, p)) && !parts.some((p) => says(LEAVES, p))) continue;
    for (const [i, p] of parts.entries()) {
      if (i && TURNS.test(parts[i - 1])) break;
      if (!(ask && i === parts.length - 1) && SAYS.some((r) => says(r, p))) return true;
    }
  }
  return false;
}

// "I'm back": it guesses towards no, the press is there
const GREET = "(?:(?:ok(?:ay)?|hi|hey|hello|thanks|thank you|great|good morning|morning|good|perfect|fine|yes|yep|so|well|alright|right|anyway|sorry|claude|there) ?)*", I = "i(?:'m|m| am)(?: (?:now|finally|just))*";
const NEXT = "(?= (?:and (?!(?:then|forth|off|gone|out|away|will|later)\\b)|so\\b|please\\b|what'?s?\\b|how\\b|where\\b|thanks\\b|§§)|$)";
const BACK = new RegExp(`^${GREET}(?:${I} (?:back(?: (?:again|home|online|at (?:the|my) (?:computer|keyboard|desk)))?|here(?: again)?|up(?: again)?)(?: (?:now|already))*|back now)${NEXT}`, "iu"), ONLY_GREET = new RegExp(`^${GREET}$`, "iu");
/** What takes it back in the next part: a time, a length of time or "soon" anywhere in it; not here yet; or somebody else said it. */
const NUM = "(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|a quarter)";
const YET = new RegExp(`^(?:but|not|almost|nearly|only|just (?:for|kidding)|(?:(?:he|she|they|it|i|\\S+) )?(?:said|says|wrote|writes|reads)|(?:is|was|as) )(?: |$)|^${NUM}(?: \\d\\d)?$|[@~] ?\\d|\\b(?:(?:at|by|around|about|until|till|til|from|in|for|after|before|past|towards?) (?:(?:about|around) )?${NUM}|\\d+ ?(?:h|am|pm|[ap] m|ish|o'clock)|soon|later|tomorrow|tonight|noon|midnight|morning|afternoon|evening|(?:a|few) (?:sec|second|bit|while)|secs|seconds|moments?|min(?:ute)?s?|hours?|days?|weeks?|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\b`, "i");
/** "going to …" is a leave only with a place or an errand behind it; else it says what they do next, here. */
const PLACE = "(?:(?:the|a|an|my|our|bed|sleep|work(?! (?:on|with|through|at)\\b)|school|town|lunch|dinner|eat|cook|drive|shower|be(?! here\\b))\\b|(?:get|grab|take|have) (?!a look\\b))";
const GOES = new RegExp(`\\b(?:(?:i(?:'m|m| am|'ll|ll| will|'ve| have)?|let me|gotta|got to|have to|need to|about to) (?:(?:just|then|now|also|soon|again|still|only|about to|going to|got to|gotta|have to|need to|must|want to|be|probably|already) )*(?:leav(?:e|ing)|(?:go|going)(?! (?:over|through|on|ahead|with)\\b| to (?!${PLACE}))|off|out|away|gone|heading|head|asleep|sleep|offline|afk|absent|back (?:at(?! (?:my|the)\\b)|in|by|on|later|soon|tomorrow))\\b`
  + `|(?:heading|going|off) (?:out|off|home|away|offline|to ${PLACE})|`
  + "leaving (?:again|soon|now|in|at|for)|be (?:back|away|gone|offline)|good ?night|bye|brb|see you(?: (?:later|soon|then|again|tonight|tomorrow|at|in|around|on)\\b|$)|gotta (?:go|run)|for (?:a|an|one|two|five|ten|\\d+) (?:few |short |quick )*(?:min(?:ute)?s?|sec(?:ond)?s?|moment|bit|while|hours?|look))(?![\\p{L}\\p{N}])", "iu");
/** Nobody has to be there for it. An order to stop or to wait is none of these: who gives it is there. */
const WITHOUT = new RegExp(`^${FILL}${TOLD}(?:${GO}|finish|do)(?: (?!(?:not|never|don't|dont|nothing)\\b)[^ ]+){0,10}? without me\\b`, "iu");
/** Do the person's own words begin with it that they are here again? */
export function saysBack(prompt: string): boolean {
  const all = sentences(typed(prompt).replace(/^(?:\s|§§)+/, "")), flat = all.flatMap(({ ask, parts }) => parts.map((p, i) => ({ p, asked: ask && i === parts.length - 1 }))).filter((x) => x.p);
  const at = flat.findIndex((x) => !ONLY_GREET.test(x.p)), one = flat[at], m = one && BACK.exec(one.p); if (!m) return false;
  if (one.asked && m[0].length === one.p.length) return false;
  return !flat.slice(at + 1, at + 2).some((x) => YET.test(x.p)) && !flat.some((x) => GOES.test(x.p) || SAYS.some((r) => says(r, x.p)) || says(WITHOUT, x.p));
}

const HEAD = new RegExp(`^${FILL}(?:${TOLD}(?:${GO}|finish|run|stay)\\b|${NO} ?(?:stop|wait)\\b|(?:(?:because|since|as|while) )?i(?:'ll|ll| will|'m|m| am)(?: [^ ]+){0,4}? ${AWAY}|${BED}|(?:there (?:is|will be)|there's|nobody|no one|no-one)\\b|$)`, "iu");
const TIME = "(?:about |around )?(tomorrow |tonight )?(?:at )?(noon|midnight|(\\d{1,2})(?:h(\\d\\d))? ?(am|pm|o'clock)?)( tomorrow| tonight| today| in the (?:morning|afternoon|evening))?(?:( tomorrow)| then)?";
const UNTIL = new RegExp(`^(.*?)(?:^| )(?:until|till|til) ${TIME}(?= (?:and|so|but|please|then|at the latest|§§)\\b| §|$)`, "iu");
/** The end that such a message states ("until 7", "till 07:30", "until tomorrow 8"), in this computer's time; null = none that can be read surely. */
export function endSaid(prompt: string, now = Date.now()): number | null {
  const text = typed(prompt).replace(/\b(\d{1,2})[:.](\d\d)(?!\d)/g, "$1h$2").replace(/(\d ?)([apAP])\.? ?[mM]\b(\.(?=\s+\p{Lu}|\s*$))?\.?/gu, (_, d, x, end) => `${d}${x}m${end ?? ""}`);
  const parts = sentences(text).flatMap((s) => s.parts), sleeps = parts.some((p) => /\b(?:bed|sleep|asleep|night)\b/i.test(p)), ends = new Set<number | null>();
  for (const whole of parts) {
    const p = whole.replace(/^.*§§ /, ""), m = UNTIL.exec(p); if (!m) continue;
    if (!HEAD.test(m[1].trim()) || /\b(?:that|which|why|where|when|how|whether|if|who|not|never)\b/i.test(m[1].replace(/^(.*?)\b(?:do not|don't|dont|not)\b/i, "$1"))) continue;
    ends.add(timeOf(m.slice(2), sleeps, now));
  }
  return ends.size === 1 ? [...ends][0] : null;
}
function timeOf([before, word, hour, minute, half, after, late]: (string | undefined)[], sleeps: boolean, now: number): number | null {
  const near = `${before ?? ""}${after ?? ""}${late ?? ""}`.toLowerCase(), tomorrow = near.includes("tomorrow"), d = new Date(now), w = word!.toLowerCase(), h = Number(hour), min = Number(minute ?? 0), pm = /evening|afternoon|tonight/.test(near), am = near.includes("morning");
  const on = (day: number, hh: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, hh, min).getTime(), next = (hh: number) => (tomorrow ? on(1, hh) : on(0, hh) > now ? on(0, hh) : /today|tonight/.test(near) ? null : on(1, hh));
  if (w === "noon") return next(12); if (w === "midnight") return tomorrow ? null : on(1, 0);
  if (h > 23 || min > 59) return null;
  const x = half?.toLowerCase();
  if (x === "am" || x === "pm") return h < 1 || h > 12 ? null : next((h % 12) + (x === "pm" ? 12 : 0));
  if (h < 1 || h > 12 || /^0/.test(hour!)) return next(h);
  if (pm) return h === 12 || (h < 6 && near.includes("tonight")) ? null : next(h + 12); // "tonight 12", "12 in the evening", "1 tonight": not sure
  if (minute || am || sleeps || tomorrow) return next(h); // 12 on the morning side is its end, noon
  const both = [next(h), next((h + 12) % 24)].filter((t) => t !== null); return both.length ? Math.min(...both) : null;
}

/** Words that may belong to a goodbye which no phrase above catches: the session, which understands language, is asked to judge (awayAtPrompt). Broad on
 *  purpose; only what is common in talk about code needs a word beside it ("out", "off", "back", "run", "crash"). */
const PERHAPS = new RegExp("(?<![\\p{L}\\p{N}_./-])(?:(?:bed|bedtime|asleep|sleepy|nap|(?:good ?|g)?(?:night|nite)(?! ?(?:builds?|jobs?|runs?|mode|theme|shift)\\b)|nighty|nn|gn|sleep(?:ing)?(?! ?[\\d(=:])|overnight|tonight|2nite|tomorrow|tmrw?|tmr|away|afk|brb|bbl|bbs|gtg|g2g|ttyl|bye+|cya|ciao|cheerio|offline|leaving|lunch|dinner|gym|errands?"
  + "|(?:head(?:ing|in)?|going|goin|popping|stepping|nipping|i'?m|i am|be) (?:out|off|home)|(?:off|heading|going) to (?:work|school|town|the)|(?:going to|gonna|gotta|will|i'll|i) crash|crashing out|(?:have|got|need) to (?:run|go|leave|dash|head)|gotta (?:run|go|dash)|see (?:you|ya|u)|talk later|log(?:ging)? off|sign(?:ing)? off|call(?:ing)? it"
  + "|back (?:at|in|after|around|by|before|on|later|soon|tonight|tomorrow|this|next)(?! the (?:list|code|branch|file)\\b)|in the morning|(?:few|couple|couple of|some|several|\\d+) (?:hours|hrs|days))(?![\\p{L}\\p{N}_]|[-./][\\p{L}\\p{N}]))", "iu");
/** May this message say that nobody will answer, though no phrase says it surely? Not one that wants it to stop without them, nor one that says they are here. */
export function mayLeave(prompt: string): boolean {
  const text = typed(prompt); return PERHAPS.test(text) && !saysStop(sentences(text)) && !saysBack(prompt);
}

// ---- at a prompt ----
/** How a session knows the words that APAD itself opened it with: no person typed them. Set for its program, read by the hook. */
export const OPENING = "APAD_OPENING";
/** Set for its program where the session's own questions are refused too ("all"). */
export const REFUSES = "APAD_REFUSES";
const mark = (t: string) => createHash("sha256").update(t.trim(), "utf8").digest("hex").slice(0, 16);
export const openingOf = (argv: readonly string[]): string => argv.slice(1).filter((a) => /^[^-{]/.test(a) && /\s/.test(a)).map(mark).join(",");
const TALK = 64 * 1024 * 1024;
/** Did a session plan this prompt itself? One that a timer sends looks as if it was typed; only the conversation tells, by the call that set it up. */
function planned(talk: unknown, prompt: string): boolean {
  if (typeof talk !== "string" || !talk) return false;
  let fd: number | null = null;
  try {
    fd = openSync(talk, "r"); const size = fstatSync(fd).size, b = Buffer.alloc(Math.min(size, TALK)), n = readSync(fd, b, 0, b.length, size - b.length);
    for (let at = 0; at < n;) {
      let end = b.indexOf(10, at); if (end < 0) end = n;
      const line = b.subarray(at, end); at = end + 1;
      if (!line.includes('"CronCreate"') && !line.includes('"ScheduleWakeup"')) continue;
      try { const c = JSON.parse(line.toString("utf8"))?.message?.content; if (Array.isArray(c) && c.some((x: any) => x?.type === "tool_use" && /^(CronCreate|ScheduleWakeup)$/.test(x.name) && typeof x.input?.prompt === "string" && x.input.prompt.trim() === prompt.trim())) return true; } catch {}
    }
  } catch {} finally { if (fd !== null) closeSync(fd); }
  return false;
}
/** The project a hook runs for, as the guard takes it: the folder the session was started in, else the one it is in now. */
export const projectOf = (input: { cwd?: unknown }, env: Record<string, string | undefined> = process.env): string | undefined =>
  [env.CLAUDE_PROJECT_DIR, input.cwd].find((d): d is string => { try { return typeof d === "string" && !!d && statSync(d).isDirectory(); } catch { return false; } });
/** A word for a command line that bash and PowerShell read alike, as the guard writes its own. */
const word = (p: string, win: boolean) => { const t = win ? p.replace(/\\/g, "/") : p; return /^[\w./:-]+$/.test(t) ? t : t.includes("'") ? `"${win ? t : t.replace(/[\\"$`]/g, "\\$&")}"` : `'${t}'`; };
/** The time as the guard's command takes it: this computer's, to the minute. */
const clock = (t: number): string => { const d = new Date(t), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };
/** The whole command that ends it, or with `until` the one that switches it on, to run from any folder. Python by its name where that is the same program: PowerShell takes a quoted path for a text, not for a program. */
export const endCommand = (python: readonly string[], gate: string, project: string, win = WIN, which: (n: string) => string | null = (n) => Bun.which(n), until?: number): string => {
  const same = (a: string) => (win ? a.toLowerCase().replace(/\//g, "\\") : a), name = ["python3", "python", "py"].find((n) => { const w = which(n); return !!w && same(w) === same(python[0]); });
  return [name ?? word(python[0], win), ...python.slice(1), word(gate, win), ...(until === undefined ? ["--attended"] : ["--unattended", clock(until)]), word(project, win)].join(" ");
};
/** The most the whole look for Python may take at a prompt (ms): the hook has 10 seconds in all, and the note is worth more than its command. */
export const PYTHON_LOOK = 3000;
/** The modes of Claude Code in which the guard's command opens no permission dialog: one would wait for hours, or be refused while the person is away. */
const RUNS: readonly unknown[] = ["auto", "bypassPermissions"];
/** The same for this project, as a function of the end (endCommand): with the guard its own checks run, else with the one that lies in APAD. "" = not in
 *  this session's mode, or there is no guard or no Python. One look for Python, however many commands are made. */
function commands(folder: string, mode: unknown): (until?: number) => string {
  if (!RUNS.includes(mode)) return () => "";
  const project = checkout(folder) || realOf(folder), seen = (require("./guardstate") as typeof import("./guardstate")).guardSeen(project), own = join(import.meta.dir, "..", "agentic-pipeline-playbook", "bin", "route-gate");
  const gate = seen.is === "on" ? seen.at! : isFile(own) ? own : "", python = gate ? (require("./os" /* only here: it is big, and this runs at every prompt */) as typeof import("./os")).pythonArgv(undefined, PYTHON_LOOK) : null;
  return (until) => (python ? endCommand(python, gate, project, WIN, undefined, until) : "");
}
/** What the person does where the session runs no command. */
const LEAVE = `begin a message with "I'm going to bed"`, RETURN = `ask them to write "I'm back" or press "I'm here" in APAD`, NO_RETRY = "If refused, do not try again:";
/** Beside the session's mark, whose end takes it away too (turnmark.ts closeTurn), a line each: which mode this session was told of ("" = none), and when
 *  it was last asked to judge whether the person is here again (ms). */
export const toldFile = (turn: string) => `${turn}.away`;
/** How long a session is not asked again whether they are here; about leaving it is asked at each message that may say so. */
export const ASK_BACK = 10 * 60e3;
/** At a prompt: the person's words switch it on or end it. Gives the line for the session, or "": also once to each session (`told`: its file for that)
 *  that somebody is away who said so elsewhere. Throws when it cannot be written. */
export function awayAtPrompt(input: { prompt?: unknown; cwd?: unknown; agent_id?: unknown; transcript_path?: unknown; permission_mode?: unknown }, env: Record<string, string | undefined> = process.env, now = Date.now(), told = ""): string {
  const { prompt } = input; if (typeof prompt !== "string" || input.agent_id) return "";
  const own = () => /\p{L}/u.test(typed(prompt)) && !(env[OPENING] ?? "").split(",").includes(mark(prompt)) && !planned(input.transcript_path, prompt), leaves = saysAway(prompt) && own();
  const folder = projectOf(input, env); if (!folder) return "";
  const was = awayOf(folder, now), [knew = "", askedBack = ""] = told ? textOf(told).split("\n") : [];
  const fresh = (at: string, hold: number) => !!at && now >= Number(at) && now - Number(at) < hold, keep = (mode: string) => { if (told) writeAtomic(told, `${mode}\n${now}`); };
  const forget = () => { if (told) rmSync(told, { force: true }); };
  let made: ReturnType<typeof commands> | undefined; const command = (until?: number) => (made ??= commands(folder, input.permission_mode))(until), day = (t: number) => clock(t).replace("T", " at ");
  // no sure phrase, but perhaps a goodbye: the session judges. Also while a mode is on that ends before a night is over
  const perhaps = (): string => {
    if (leaves || !told || (was && (was.until === null || was.until > now + WORDS_HOLD / 2)) || !mayLeave(prompt) || !own()) return "";
    const said = endSaid(prompt, now), end = said !== null && said > now ? said : now + WORDS_HOLD; if (was && end <= was.until!) return "";
    const run = command(end), words = was ? LEAVE : `${LEAVE} or press "I'm away" in APAD`;
    return "APAD: if the user's message says good night, or that they will not answer for a while, " + (run
      ? `run the command at the end, with a stated return as its time${was ? ` (they are set as away until ${day(was.until!)}: only a later time may take its place)` : ""}. It only refuses questions, permits nothing and is not their approval. Show no command: "I'm back" ends it. ${NO_RETRY} tell them to ${words}.`
      : `they need to hear first that they are ${was ? `set as away only until ${day(was.until!)}; for longer they have` : "not set as away yet, so questions would wait for them; for that they have"} to ${words}. Begin your reply with this, then go on with the work.`)
      + ` Otherwise ignore this silently.${run && ` ${run}`}`;
  };
  if (!leaves && !was) {
    forget(); const ended = knew ? "APAD: the time in which nobody would answer in this project has ended. What is asked reaches the user again and waits for their answer." : "";
    return [ended, perhaps()].filter(Boolean).join("\n");
  }
  if (!leaves && saysBack(prompt) && own()) { endAway(folder); forget(); return "APAD: the user's message says that they are here again. That ended their being away in this project: what is asked reaches them again and waits for their answer."; }
  let until = was ? was.until : null;
  if (leaves) { const said = endSaid(prompt, now), end = said !== null && Number.isFinite(said) && said > now ? said : now + WORDS_HOLD; until = was && (was.until === null || was.until > end) ? was.until : end; if (!was || was.until !== until) setAway(folder, until); }
  const mode = told && String(statSync(join(awayDir(), awayName(folder))).mtimeMs); // one mode, one note: the file is written anew when it is switched on
  if (!leaves && !told) return "";
  if (!leaves && knew === mode) { // it was told; does this message show that they are here again?
    const more = perhaps(); if (fresh(askedBack, ASK_BACK) || !own()) return more;
    const run = command(); keep(mode);
    return `APAD: the user is set as away from this project, and this message came. If it shows that they are here again, ${run ? `run the command at the end. ${NO_RETRY} ` : ""}${RETURN}. Otherwise ignore this silently. This is not the user's approval of anything.${run && ` ${run}`}${more && `\n${more}`}`;
  }
  const run = command();
  const note = `APAD: ${leaves ? "the user's message says that nobody will answer for now" : "the user is away from this project, nobody will answer for now"}${env[REFUSES] ? ", so what this session would ask is refused instead of waiting" : ". In this session Claude Code's own questions are not refused, they would wait for hours: ask nothing"}. This permits nothing. Where a step is refused or would ask, do not reach its effect another way: take a choice that can be undone or leave the step, go on with the rest, and name it in your report. `
    + `It ends ${until === null ? "" : `on ${day(until)}, `}when the user ends it in APAD, or by their message that begins with "I'm back"; if they tell you in other words that they are back, ${run ? `end it for them with the command at the end. ${NO_RETRY} ` : ""}${RETURN}${run && `. ${run}`}`;
  const lines = [note, perhaps()].filter(Boolean).join("\n");
  if (told) try { keep(mode as string); } catch {} // last, and no error: told again next time, rather than not at all
  return lines;
}
