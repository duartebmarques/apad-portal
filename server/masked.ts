// Claude Code's settings file when it is broken (the kind `apad:claude-settings`, server/fixes.ts). It can hold keys, and what a tool shows is
// on the screen, so no session looks at the file itself: APAD writes a masked twin of it into a folder of its own, and this file, started
// as a program, puts signs in or takes them out by line and column. In the twin only what is allowed stands as it is: line ends, the signs
// of JSON, and names that surely are names. All else is an "x" for each character, so line and column are those of the file. Whatever is
// not sure stays masked: from the first fault that leaves open what is a name and what a value, only names Claude Code itself knows are shown.
// Nothing here prints a value, a name, or the message of a parser or of the system.
//   bun masked.ts <id> look | back | fix <line> <column> <count> [comma quote text=… …]
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { writeAtomic } from "./atomic";
import { hashOf } from "./instructions";
import { protect } from "./os";
import { holdsKey, redact } from "./redact";

// ---- the file as characters ----
/** `chars`: whole characters; a byte that is no UTF-8 is one too (U+DC80 and up), so every byte comes back as it was. */
interface Text { chars: string[]; wide: boolean; mark: number[]; /** half a character at the end (UTF-16) */ tail: number[] }
/** A larger file gets no twin: APAD sets it aside itself (claudefiles.ts). */
export const MAX = 2 * 1024 * 1024;
const ENC = new TextEncoder(), DEC = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export function decode(b: Uint8Array): Text {
  if (b[0] === 0xff && b[1] === 0xfe) { const end = b.length - (b.length % 2); return { chars: [...Buffer.from(b.subarray(2, end)).toString("utf16le")], wide: true, mark: [0xff, 0xfe], tail: [...b.subarray(end)] }; }
  const at = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0, chars: string[] = [];
  for (let i = at; i < b.length;) {
    const c = b[i], n = c < 0x80 ? 1 : c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2; let ch = "";
    if (n === 1) ch = String.fromCharCode(c); else if (i + n <= b.length) try { const t = DEC.decode(b.subarray(i, i + n)); if ([...t].length === 1) ch = t; } catch {}
    chars.push(ch || String.fromCharCode(0xdc00 + c)); i += ch ? n : 1;
  }
  return { chars, wide: false, mark: [...b.subarray(0, at)], tail: [] };
}
export function encode(t: Text): Buffer {
  const parts: Uint8Array[] = [Buffer.from(t.mark)];
  if (t.wide) parts.push(Buffer.from(t.chars.join(""), "utf16le")); else for (const c of t.chars) { const u = c.length === 1 ? c.charCodeAt(0) : 0; parts.push(u >= 0xdc80 && u <= 0xdcff ? Buffer.from([u - 0xdc00]) : ENC.encode(c)); }
  return Buffer.concat([...parts, Buffer.from(t.tail)]);
}

// ---- what is wrong, and what may be shown ----
/** `at`: the character it is at; `what`: said to the session, never with a word of the file */
export interface Fault { at: number; what: string }
/** Names Claude Code knows: no secret, wherever they stand. */
const KNOWN = new Set(("$schema env permissions allow deny ask defaultMode additionalDirectories disableBypassPermissionsMode disableAutoMode hooks matcher type command args timeout prompt async url headers allowedEnvVars once shell statusMessage "
  + "statusLine padding refreshInterval subagentStatusLine model effortLevel fallbackModel availableModels modelOverrides enabledPlugins extraKnownMarketplaces source repo path ref package autoUpdate installLocation apiKeyHelper awsAuthRefresh awsCredentialExport otelHeadersHelper "
  + "cleanupPeriodDays includeCoAuthoredBy includeGitInstructions attribution commit pr outputStyle language theme tui editorMode verbose spinnerTipsEnabled spinnerVerbs alwaysThinkingEnabled autoMemoryEnabled autoMemoryDirectory autoUpdatesChannel agent worktree sandbox enabled "
  + "autoAllowBashIfSandboxed excludedCommands filesystem allowWrite denyWrite denyRead allowRead network allowedDomains deniedDomains allowUnixSockets allowLocalBinding disableAllHooks enableAllProjectMcpServers enabledMcpjsonServers disabledMcpjsonServers respectGitignore fileSuggestion "
  + "plansDirectory skipDangerousModePermissionPrompt skipAutoPermissionPrompt voiceEnabled remoteControlAtStartup PreToolUse PostToolUse PostToolUseFailure UserPromptSubmit Stop StopFailure SubagentStart SubagentStop SessionStart SessionEnd Notification PreCompact PostCompact PermissionRequest Setup").split(" "));
/** Does a text that stands where a name stands look like nothing else? */
export function plainName(t: string): boolean {
  if (KNOWN.has(t)) return true; if (!/^[A-Za-z_$][\w$.@/ -]{0,47}$/.test(t) || holdsKey(t) || redact(t) !== t) return false;
  const words = t.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [], letters = words.join("").length;
  return (t.match(/\d/g)?.length ?? 0) <= 4 && words.every((w) => w.length <= 16) && (letters < 12 || letters / words.length >= 3); // a random run changes its kind of sign all the time
}
const WS = /[ \t\n\r]/, SIGN = /[{}[\],:]/, WORD: Record<string, string> = { "{": "open-curly", "}": "close-curly", "[": "open-square", "]": "close-square" };
/** Reads as JSON does, on over a fault that leaves no doubt; the first other one ends what is sure. `twin`: the text to show. */
export function read(c: string[]): { faults: Fault[]; twin: string[] } {
  const n = c.length, faults: Fault[] = [], nl = (i: number) => c[i] === "\n" || (c[i] === "\r" && c[i + 1] === "\n"), twin = c.map((ch, i) => (nl(i) ? ch : "x"));
  const show = (from: number, to = from + 1) => { for (let i = from; i < to; i++) twin[i] = c[i]; }, bad = (at: number, what: string) => faults.push({ at, what });
  const eol = (i: number) => { while (i < n && !nl(i)) i++; return i; };
  /** The commas and brackets a text in quotes ends with: a quote that is missing has taken them in. */
  const tail = (from: number, to: number) => { let i = to; while (i > from && (SIGN.test(c[i - 1]) || c[i - 1] === " ")) i--; show(i, to); return i; };
  /** What is in doubt, line by line: quotes, the signs beside them or at the line's ends, and the names Claude Code knows. */
  const doubt = (from: number) => {
    for (let a = from; a < n; a = eol(a) + (c[eol(a)] === "\r" ? 2 : 1)) {
      const b = eol(a), q: number[] = []; for (let i = a; i < b; i++) { if (c[i] === "\\") i++; else if (c[i] === '"') { q.push(i); show(i); } }
      if (!q.length && c.slice(a, b).some((x) => !SIGN.test(x) && !WS.test(x))) continue; // perhaps the middle of a value
      const edge = (i: number, by: number) => { let j = i + by; while (j >= a && j < b && (SIGN.test(c[j]) || WS.test(c[j])) && c[j - 1] !== "\\") j += by; return j < a || j >= b || q.includes(j); };
      for (let i = a; i < b; i++) if ((SIGN.test(c[i]) || WS.test(c[i])) && c[i - 1] !== "\\" && (edge(i, -1) || edge(i, 1))) show(i);
      for (let k = 0; k + 1 < q.length; k++) { let j = q[k + 1] + 1; while (j < b && WS.test(c[j])) j++; if (c[j] === ":" && KNOWN.has(c.slice(q[k] + 1, q[k + 1]).join(""))) show(q[k], q[k + 1]); }
    }
    return { faults, twin };
  };
  if (c.every((ch) => WS.test(ch))) { show(0, n); return { faults, twin }; } // Claude Code takes an empty file
  type Want = "value" | "item" | "first" | "name" | "names" | "colon" | "after" | "end";
  const WANT: Record<Want, string> = { value: "a value", item: "a value", first: "a value or close-square", name: "a name in quotes", names: "a name in quotes or close-curly", colon: "a colon", after: "a comma or a closing bracket", end: "nothing more" };
  const open: string[] = []; let want: Want = "value", i = 0, last = -1, comma = -1, text: [number, number] | null = null; // last: where the token before ended; text: it was one in quotes
  const done = () => { want = open.length ? "after" : "end"; };
  for (;;) {
    while (i < n && WS.test(c[i])) show(i++);
    if (i >= n) { if (want !== "end") bad(n, `the file ends too early. Still open, in the order to close them: ${open.length ? open.toReversed().map((b) => WORD[b === "{" ? "}" : "]"]).join(" ") : "the whole"}${want === "after" ? "" : `; before that ${WANT[want]} is missing`}`); return { faults, twin }; }
    const ch = c[i], was = text; text = null;
    if (ch === "/" && c[i + 1] === "/") { bad(i, `a comment of ${eol(i) - i} characters, to the end of the line, which JSON does not know`); show(i, i + 2); i = eol(i); text = was; continue; }
    if (ch === "/" && c[i + 1] === "*") { let e = i + 2; while (e < n && !(c[e] === "*" && c[e + 1] === "/")) e++; bad(i, e < n ? `a comment of ${e + 2 - i} characters between slash-star and star-slash, which JSON does not know` : "a comment that never ends"); show(i, i + 2); if (e >= n) return { faults, twin }; show(e, e + 2); i = e + 2; text = was; continue; }
    if (!open.length && want === "value" && ch !== "{") { bad(i, "the whole must stand in curly brackets, and something else stands first"); return doubt(i); }
    if (ch === '"') {
      let e = i + 1, odd = -1, control = -1; while (e < n && c[e] !== '"' && !/[\n\r]/.test(c[e])) { if (c[e] === "\\") { if (odd < 0 && !(/^["\\/bfnrt]$/.test(c[e + 1] ?? "") || (c[e + 1] === "u" && /^[0-9a-fA-F]{4}$/.test(c.slice(e + 2, e + 6).join(""))))) odd = e; e += e + 1 < n && !/[\n\r]/.test(c[e + 1]) ? 2 : 1; } else { if (control < 0 && c[e] < " ") control = e; e++; } }
      if (e >= n || c[e] !== '"') { show(i); const t = tail(i + 1, e); bad(i, `a text in quotes begins here and is not closed in its line, of which ${e - i - 1} characters follow${t < e ? `; before the closing signs at its end, at column ${col(c, t)}, a quote may be missing` : ""}`); return doubt(e); }
      let j = e + 1; while (j < n && WS.test(c[j])) j++; const named = want === "name" || want === "names", anew = c.slice(last, i).includes("\n");
      if (want === "after" && anew && (open.at(-1) === "[" || c[j] === ":")) { bad(last, "a comma is missing"); want = open.at(-1) === "[" ? "item" : "name"; continue; }
      if (want === "value" || want === "item" || want === "first" || named) {
        if (odd >= 0) bad(odd, "a backslash with a sign after it that JSON does not know together: a backslash that is meant as one must stand twice"); if (control >= 0) bad(control, "a tab or another invisible sign inside a text in quotes");
        show(i); show(e); if (named && c[j] === ":" && odd < 0 && control < 0 && plainName(c.slice(i + 1, e).join(""))) show(i, e);
        text = [i + 1, e]; last = i = e + 1; if (named) want = "colon"; else done(); continue;
      }
    } else if (ch === "{" || ch === "[") {
      if (want === "after" && open.at(-1) === "[" && c.slice(last, i).includes("\n")) { bad(last, "a comma is missing"); want = "item"; }
      if (want === "value" || want === "item" || want === "first") { show(i); open.push(ch); want = ch === "{" ? "names" : "first"; last = ++i; continue; }
    } else if (ch === "}" || ch === "]") {
      if (open.at(-1) === (ch === "}" ? "{" : "[") && ["after", "names", "first", "name", "item"].includes(want)) { if (want === "name" || want === "item") bad(comma, "a comma too many"); show(i); open.pop(); last = ++i; done(); continue; }
    } else if (ch === ",") {
      if (want === "after") { show(i); comma = i; want = open.at(-1) === "{" ? "name" : "item"; last = ++i; continue; }
      if (want === "name" || want === "item") { show(i); bad(i, "a comma too many"); last = ++i; continue; }
    } else if (ch === ":") { if (want === "colon") { show(i); want = "value"; last = ++i; continue; } }
    else if (want === "value" || want === "item" || want === "first") {
      let e = i; while (e < n && !WS.test(c[e]) && !SIGN.test(c[e]) && c[e] !== '"' && c[e] !== "/") e++;
      if (/^(true|false|null|-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?)$/.test(c.slice(i, e).join(""))) { last = i = e; done(); continue; }
    }
    bad(i, `${SIGN.test(ch) ? "a sign" : ch === '"' ? "a text in quotes" : ch === "'" ? "a single quote" : "something without quotes"} where ${WANT[want]} should stand${was && !SIGN.test(ch) ? "; a quote may be missing in the text before it" : ""}`);
    if (was && !SIGN.test(ch)) tail(...was); return doubt(i);
  }
}

// ---- places ----
const col = (c: string[], i: number) => { const a = c.lastIndexOf("\n", i - 1); return i - (i ? a : -1); };
export const placeAt = (c: string[], i: number) => { let line = 1; for (let k = 0; k < i; k++) if (c[k] === "\n") line++; return { line, column: col(c, i) }; };
const say = (c: string[], f: Fault) => { const p = placeAt(c, f.at); return `line ${p.line}, column ${p.column}: ${f.what}`; };
/** What stands there now: the first faults with their places, or that it is valid. */
export function state(t: Text, most = 5): string {
  const { faults } = read(t.chars); if (!faults.length) return t.tail.length ? "The file is not valid: it ends in the middle of a character." : "The file is valid now.";
  return `The file is not valid yet. ${Math.min(faults.length, most) > 1 ? "Faults" : "Fault"}: ${faults.slice(0, most).map((f) => say(t.chars, f)).join("; ")}.${faults.length > most ? " There are more after that." : ""}`;
}

// ---- the repair ----
const SIGNS: Record<string, string> = { comma: ",", colon: ":", quote: '"', "open-curly": "{", "close-curly": "}", "open-square": "[", "close-square": "]", backslash: "\\", space: " ", "line-break": "\\n" };
const HOW = `newline, ${Object.keys(SIGNS).join(", ")}, and 'text=...' for words inside quotes`;
/** The new characters, or why not. A line end counts as one character, also the one of Windows. */
export function change(c: string[], line: number, column: number, count: number, signs: string[]): { chars: string[]; out: number; put: number } | string {
  let a = 0; for (let l = 1; l < line; l++) { const e = c.indexOf("\n", a); if (e < 0) return `The file has only ${l} lines.`; a = e + 1; }
  let b = c.indexOf("\n", a); if (b < 0) b = c.length; if (c[b - 1] === "\r" && b < c.length && b > a) b--;
  if (column > b - a + 1) return `Line ${line} has only ${b - a} characters; the place after its last one is column ${b - a + 1}.`;
  const at = a + column - 1; let end = at; for (let k = 0; k < count; k++) { if (end >= c.length) return `Only ${k} characters follow there.`; end += c[end] === "\r" && c[end + 1] === "\n" ? 2 : 1; }
  const eol = c.some((ch, i) => ch === "\n" && c[i - 1] === "\r") ? "\r\n" : "\n", put: string[] = [];
  for (const s of signs) { const x = s === "newline" ? eol : Object.hasOwn(SIGNS, s) ? SIGNS[s] : s.startsWith("text=") ? JSON.stringify(s.slice(5)).slice(1, -1) : null; if (x === null) return `One of the signs has a name this program does not know. It knows: ${HOW}.`; put.push(...x); }
  if (!count && !put.length) return "Nothing to take out and nothing to put in."; return { chars: [...c.slice(0, at), ...put, ...c.slice(end)], out: count, put: put.length };
}

// ---- the twin ----
/** What the server notes for the program, where no session can write. `hash`: of the bytes the twin was made from */
interface Job { file: string; folder: string; command: string; hash: string; copy?: string; /** of what the program itself wrote last */ wrote?: string; /** something else wrote in between, so the copy lacks more than the repair */ mixed?: boolean }
/** `file`: Claude Code's settings file; `folder`: where the twin is */
export interface Masked { id: string; file: string; folder: string }
export const TWIN = "settings-masked.txt", HOWTO = "HOW.txt";
const jobAt = (dir: string, id: string) => join(dir, `${id}.json`), isId = (id: string) => /^[a-z0-9]{12}$/.test(id);
const fail = (error: string) => Object.assign(new Error(error), { status: 409 });
const howto = (command: string) => [`APAD's program for the settings file. Beside this text lies ${TWIN}: read it with the read tool.`, `In it every sign of a value is an x; line and column are those of the file. Lines and columns count from 1.`, ``,
  `To take signs out or put signs in (one run does one thing):`, `${command} fix LINE COLUMN COUNT SIGNS`, `COUNT: how many characters to take out there, from that one on; 0 = none.`, `SIGNS: what to put in there, by name, with spaces between; none = nothing. The names: ${HOW}.`, ``,
  `Put a quote and a comma in at line 3, column 20:`, `${command} fix 3 20 0 quote comma`, `Take the one character at line 7, column 5 out:`, `${command} fix 7 5 1`, ``, `What is still wrong:`, `${command} look`, `All as it was before the first change (not when something else changed the file since; then nothing is written):`, `${command} back`, ``].join("\n");
/** The twin of the file as it is now. */
function write(dir: string, id: string, j: Job, most?: number): string {
  const b = readFileSync(j.file); if (b.length > MAX) throw fail("The settings file is larger than 2 MB, so APAD makes no masked copy of it."); const t = decode(b), put = (name: string, x: string) => writeAtomic(join(j.folder, name), x);
  put(TWIN, read(t.chars).twin.join("")); put(HOWTO, howto(j.command)); writeAtomic(jobAt(dir, id), JSON.stringify({ ...j, hash: hashOf(b) })); return state(t, most);
}
/** Gone with what the session could see; the copy beside the file stays. */
const gone = (dir: string, id: string, folder: string) => { if (basename(folder).startsWith("apad-masked-")) rmSync(folder, { recursive: true, force: true }); rmSync(jobAt(dir, id), { force: true }); };
export class Twins {
  /** `dir`: APAD's own folder for the notes of the program; `command`: how a session starts it (null = this folder's path cannot be written so) */
  constructor(private dir: string, private command: (id: string) => string | null) {}
  /** A twin in a new folder that only this user can open. */
  make(file: string): Masked & { state: string } {
    const id = randomBytes(6).toString("hex"), command = this.command(id); if (!command) throw fail("APAD's folder has a sign in its path that Claude Code's commands cannot hold, so APAD cannot help a session with this file.");
    let folder = ""; try { mkdirSync(this.dir, { recursive: true, mode: 0o700 }); folder = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-masked-"))); if (!protect(folder, true)) throw fail("rights"); return { id, file, folder, state: write(this.dir, id, { file, folder, command, hash: "" }, 1) }; }
    catch (e) { if (folder) gone(this.dir, id, folder); throw (e as any)?.status && (e as Error).message !== "rights" ? e : fail(`APAD could not make a masked copy of the settings file (${String((e as any)?.code ?? "its folder could not be closed to others")}). Nothing was changed.`); }
  }
  /** The same again for a session that is started once more: its message names this folder. */
  again(m: Masked) { const command = this.command(m.id); if (!command || !isId(m.id) || existsSync(jobAt(this.dir, m.id))) return; mkdirSync(m.folder, { recursive: true, mode: 0o700 }); protect(m.folder, true); write(this.dir, m.id, { file: m.file, folder: m.folder, command, hash: "" }); }
  drop(m: Masked) { gone(this.dir, m.id, m.folder); }
  /** What a server left that was ended in the middle. */
  sweep() { let l: string[] = []; try { l = readdirSync(this.dir); } catch {} for (const n of l) try { const id = n.replace(/\.json$/, ""); if (isId(id)) gone(this.dir, id, (JSON.parse(readFileSync(join(this.dir, n), "utf8")) as Job).folder); } catch {} }
}
/** What a session's settings allow and refuse beside the usual (Claude Code's form of a path): `closed`, the file and its copies, never, by its tools and the commands it knows, whatever is wrong with the file; the twin is read without a question. */
export const maskedRules = (closed: string | undefined, m: Masked | undefined, form: (p: string) => string) => { let at = closed; if (closed) try { at = realpathSync.native(closed); } catch {}
  return { allow: m ? [`Read(${form(m.folder)}/**)`] : [], deny: [...[...new Set([closed, at])].flatMap((f) => (f ? [`Read(${form(f)}*)`, `Edit(${form(f)}*)`] : [])), ...(m ? [`Edit(${form(m.folder)}/**)`] : [])] }; };

/** One run of the program: what it prints, and whether it did what was asked. */
export function run(dir: string, [id = "", what = "", ...a]: string[]): { ok: boolean; text: string } {
  const no = (text: string) => ({ ok: false, text }); if (!isId(id) || !existsSync(jobAt(dir, id))) return no("This repair is over, or the number is wrong. Start again from APAD.");
  try {
    const j = JSON.parse(readFileSync(jobAt(dir, id), "utf8")) as Job, bytes = readFileSync(j.file), at = realpathSync(j.file);
    const put = (b: Buffer, x: Partial<Job> = {}) => { if (!readFileSync(at).equals(bytes)) throw fail("changed"); writeAtomic(at, b, statSync(at).mode & 0o777); const now = { ...j, ...x, wrote: hashOf(b) }; writeAtomic(jobAt(dir, id), JSON.stringify(now)); return write(dir, id, now); };
    if (what === "look" && !a.length) return { ok: true, text: `${write(dir, id, j)} The masked copy is new.` };
    const first = j.copy && existsSync(j.copy) ? readFileSync(j.copy) : null, others = !!j.copy && !first?.equals(bytes) && (!!j.mixed || hashOf(bytes) !== j.wrote); // since the repair began; no look lifts it, only the file as it was then
    if (what === "back" && !a.length) return !j.copy ? no("Nothing was changed yet.") : !first ? no(`The file from before the first change, ${basename(j.copy)}, is no longer there, so nothing was written.`)
      : others ? no(`Something else changed the file since the first change, and putting it back would lose that, so nothing was written. Both are there: the file as it is now, and beside it as ${basename(j.copy)} the one from before the first change. Tell the user.`)
      : { ok: true, text: `The file is again as it was before the first change. ${put(first)}` };
    const [line, column, count] = a.slice(0, 3).map((x) => (/^\d{1,7}$/.test(x) ? Number(x) : NaN)); if (what !== "fix" || a.length < 3 || !(line > 0 && column > 0 && count >= 0)) return no(`Not understood; nothing was changed. How to say it stands in ${HOWTO} beside the masked copy.`);
    if (hashOf(bytes) !== j.hash) return no(`The file was changed by something else meanwhile, so nothing was written. ${write(dir, id, j)} The masked copy is new: read it again.`);
    const t = decode(bytes), r = change(t.chars, line, column, count, a.slice(3)); if (typeof r === "string") return no(`${r} Nothing was changed.`);
    let copy = j.copy; if (!copy) {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-"); let k = 1; do copy = `${at}.apad-copy-${stamp}${k > 1 ? `-${k}` : ""}`; while (existsSync(copy) && k++);
      writeFileSync(copy, "", { mode: 0o600, flag: "wx" }); if (!protect(copy, false)) { rmSync(copy); return no("The copy of the file could not be closed to others, so nothing was changed."); } writeFileSync(copy, bytes); if (!readFileSync(copy).equals(bytes)) return no("The file could not be copied first, so nothing was changed.");
    }
    const now = put(encode({ ...t, chars: r.chars }), { copy, mixed: others || undefined });
    return { ok: true, text: `Done at line ${line}, column ${column}: ${r.out} taken out, ${r.put} put in; every other character and the file's rights are as before. ${now} The file as it was lies beside it as ${basename(copy)}. The masked copy is new.` };
  } catch (e) { return no((e as Error).message === "changed" ? "The file was changed by something else just now, so nothing was written. Look again." : `This did not work (${/^E[A-Z]+$/.test(String((e as any)?.code)) ? (e as any).code : "unknown reason"}).`); }
}
if (import.meta.main) { // the same place as the hook programs' (server/turnhook.ts)
  const root = resolve(import.meta.dir, ".."), ps = join(root, "PERSONAL", "state"), usage = process.env.APAD_USAGE_DIR || join(!existsSync(ps) && existsSync(join(root, "state")) ? join(root, "state") : ps, "usage");
  const r = run(join(dirname(usage), "masked"), process.argv.slice(2)); console.log(r.text); process.exit(r.ok ? 0 : 1);
}
