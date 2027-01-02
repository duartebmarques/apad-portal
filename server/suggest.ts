// D108 (b)-(d), D145: the playbook's own local changes, when this copy may not push to the playbook's GitHub repository:
// sent as ONE suggestion (a pull request from the user's fork), only after the user has seen what goes and confirmed.
// What goes is ONE new commit with the end state, made for it: none of the local commits, their messages, names,
// addresses or times. `look` says all of it, for the page and for the sending alike; `send` sends only what was shown.
// Who may push is asked of GitHub (the repository's `permissions.push` for the GitHub sign-in on this computer), never
// read from a name. The token goes only into the Authorization header of API calls and into the GIT_CONFIG_* env of
// the one push (integrate.ts gitEnv) — never argv, a log, an answer or a session. No hook runs here: outgoing.ts
// searches what goes, by the leak guard's rules for secrets too. Requests honour APAD_NO_FETCH; tests: APAD_TEST_GITHUB_API + APAD_TEST_GITHUB_BASE.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { api, reason, whoami, type Answer } from "./github";
import type { Auth } from "./release";
import { gitEnv, parseRepoLink, SAFE_GIT } from "./integrate";
import { folderRe, hideKey, isPicture, oneForm, personRe, readable, search, wholeWord, withoutHidden, type Find, type Key, type Known, type Part } from "./outgoing";
import { run, writeAtomic } from "./os";
import { keyRanges, maskUrls, redact } from "./redact";
import { limit, testSwitch } from "./testswitch";

/** The branch of the user's fork that carries the suggestion; one open suggestion per copy, updated in place. */
export const SUGGEST_BRANCH = "apad-suggestions";
export interface Upstream { owner: string; repo: string; branch: string }

/** What of git's own variables counts here: where its settings are and how it reaches GitHub. Any other one in APAD's
 *  environment (GIT_DIFF_OPTS, GIT_OBJECT_DIRECTORY, GIT_NAMESPACE …) would change what is shown or sent. */
const KEPT = /^GIT_(CONFIG_(GLOBAL|SYSTEM|NOSYSTEM|COUNT|KEY_\d+|VALUE_\d+)|TERMINAL_PROMPT|OPTIONAL_LOCKS|ASKPASS|EXEC_PATH|(SSH|SSL|HTTP|PROXY|LFS)(_\w+)?)$/i;
const envFor = (token?: string) => Object.fromEntries(Object.entries(gitEnv(token)).filter(([k]) => !/^GIT_/i.test(k) || KEPT.test(k)));
const g = (pb: string, argv: string[], env = envFor(), timeout = 15000) => run(["git", "-C", pb, ...argv], { env, timeout: limit(timeout) });

/** git for what goes out: no hook, no setting of this computer in the result (a signature, another encoding, tags or
 *  submodules sent along, commit names told while asking), and each object as it is, not a local stand-in for it. */
const OWN = [...SAFE_GIT, "-c", "i18n.commitEncoding=UTF-8", "-c", "diff.suppressBlankEmpty=false", "-c", "push.gpgSign=false", "-c", "push.negotiate=false", "-c", "push.pushOption="];
async function own(pb: string, argv: string[], o: { env?: Record<string, string>; input?: string; timeout?: number } = {}) {
  return run(["git", "-C", pb, ...OWN, ...argv], { env: { ...envFor(), ...o.env, GIT_NO_REPLACE_OBJECTS: "1" }, input: o.input, timeout: limit(o.timeout ?? 60000) });
}
async function must(pb: string, argv: string[], o: { env?: Record<string, string>; input?: string } = {}) {
  const r = await own(pb, argv, o); if (r.code !== 0) throw unread(pb, r, "the playbook's changes"); return r;
}
/** The error of a git that failed, for the page and the log: git's first line, without a key or a folder of this computer. */
function unread(pb: string, r: { code: number; out: string; err: string }, what: string): Error {
  const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } }, folders = [pb, homedir(), process.env.HOME ?? ""].flatMap((p) => [p, real(p)]).filter((p) => p.length > 1);
  return new Error(`git could not read ${what} (${gitSaid((r.err || r.out).trim().split("\n")[0], pb, "[a folder]", folders, [], 160) || `it ended with ${r.code}`})`);
}
/** Writes what APAD remembers of a sending; the system's own error would name the folder. */
const noted = (f: () => void) => { try { f(); } catch (e) { throw new Error(`what is known of the sending could not be written down on this computer (${(e as NodeJS.ErrnoException)?.code ?? "no reason given"})`); } };

/** A git answer that has to be there: one that failed is never taken for "nothing". */
const answered = (pb: string, r: { code: number; out: string; err: string }) => { if (r.code !== 0) throw unread(pb, r, "the playbook"); return r.out; };
/** The GitHub repository and branch the playbook follows (its upstream), or null when that is not on GitHub. `sure`: null only
 *  when git says so; when git did not answer it throws, as a page must not say "not on GitHub" then. */
export async function upstreamOf(pb: string, sure = false): Promise<Upstream | null> {
  const q = await g(pb, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], { ...envFor(), LC_ALL: "C" }), u = q.out.trim(); // origin/master
  if (sure && q.code !== 0 && !/no upstream configured|does not point to a branch|no such branch|not stored as a remote-tracking/i.test(q.err)) answered(pb, q);
  const slash = u.indexOf("/"); if (slash < 1) return null;
  const remote = u.slice(0, slash), branch = u.slice(slash + 1);
  const url = await g(pb, ["remote", "get-url", remote]).then((r) => (sure ? answered(pb, r) : r.out)).then((x) => x.trim());
  const base = testSwitch("APAD_TEST_GITHUB_BASE");
  if (base && url.startsWith(base)) { const [owner, repo] = relative(base, url).split(sep).join("/").replace(/\.git$/, "").split("/"); return owner && repo ? { owner, repo, branch } : null; }
  const l = parseRepoLink(url);
  return "error" in l ? null : { owner: l.owner, repo: l.repo, branch };
}

/** Why an answer of GitHub's says nothing: none came, it is an error, or it cannot be read. */
const unheard = (r: Answer, what: string) => (r.ok && r.status === 200 ? `GitHub's answer to ${what} could not be read.` : reason(r, what));
export type Right = "yes" | "no" | "unknown";
const rightCache = new Map<string, { at: number; right: Right; why: string }>();
/** May this computer push to the playbook's GitHub repository? With a GitHub sign-in: GitHub's answer for that account.
 *  Without one: whether git's own sign-in is accepted for a push (a dry run, nothing is sent). Kept 10 minutes. */
export async function pushRight(pb: string, a: Auth | null, up: Upstream | null): Promise<{ right: Right; why: string }> {
  if (!up) return { right: "unknown", why: "The playbook's own version is not on GitHub." };
  const k = `${pb}\0${up.owner}/${up.repo}\0${a ? a.from : "-"}`, hit = rightCache.get(k);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit;
  const put = (right: Right, why = "") => { const x = { at: Date.now(), right, why }; if (right !== "unknown") rightCache.set(k, x); return x; };
  if (a) {
    const r = await api("GET", `/repos/${up.owner}/${up.repo}`, a);
    if (r.ok && r.status === 200 && r.json) return put(r.json.permissions?.push === true ? "yes" : "no");
    if (r.ok && r.status === 404) return put("no");
    return put("unknown", unheard(r, `access to ${up.owner}/${up.repo}`));
  }
  if (process.env.APAD_NO_FETCH && !testSwitch("APAD_TEST_GITHUB_BASE")) return put("unknown", "Talking to GitHub is switched off (test run).");
  const d = await g(pb, ["push", "--dry-run", "--force", "--quiet", "--no-verify", "origin", `HEAD:refs/heads/${up.branch}`], { ...envFor(), GIT_ASKPASS: "", SSH_ASKPASS: "" }, 20000);
  return d.code === 0 ? put("yes") : put("no", "No GitHub sign-in on this computer can push to the playbook's repository.");
}

// ---- what a suggestion holds ----
export type Kind = "new" | "changed" | "removed" | "renamed";
/** What a name in the playbook is, where it is no plain file: a program (may be started), a link (its text is where it leads), another repository. */
export type Form = "file" | "program" | "link" | "repository";
/** `n`: the line's number in the new file, of a removed one ("-") in the old. `noEnd`: the file ends there without a line end. */
export interface Line { n: number; sign: " " | "+" | "-"; t: string; noEnd?: true }
export type File = { path: string; /** a key in its name is hidden there, so `path` is not the file's own name and it cannot be asked for by it */ keyInName?: true; from?: string; kind: Kind; /** only where it is not a plain file before and after */ form?: { was?: Form; is?: Form }; searched: Searched } & ({ text: true; lines: Line[]; /** why the version before is not shown: it was no plain text, or it is too large. Then every line counts as new */ before?: "no-text" | "too-large" }
  | { text: false; bytes: number; /** it is no plain text (UTF-8 without a NUL), or it (or all together) is too large to be shown, or there are too many files: then nothing is sent */ why: "no-text" | "too-large" | "too-many";
    /** what can be read in a file that is no plain text, run by run, a key hidden */ strings?: string[]; /** how many runs more there are than `strings` has room for */ more?: number; /** it is a picture that a browser shows */ picture?: true });
/** How the file was searched for what may be private: by its lines; by what can be read in its bytes, as it is no plain text; or not
 *  at all: too large or one of too many (then nothing is sent), taken out (nothing of it leaves), the same bytes as the public version. */
export type Searched = "text" | "bytes" | "too-large" | "too-many" | "taken-out" | "public";
const FORMS: Record<string, Form> = { "100755": "program", "120000": "link", "160000": "repository" };
const formOf = (mode: string): Form | undefined => (/^0+$/.test(mode) ? undefined : FORMS[mode] ?? "file");
/** Whole files or none: one that is over these is named (`left`), and then nothing is sent. */
const MAX = { text: 2 * 1024 * 1024, all: 8 * 1024 * 1024, bytes: 20 * 1024 * 1024, sum: 50 * 1024 * 1024, files: 1000 };

interface Sides { head: string; base: string; baseTree: string; tree: string }
/** This computer's state and the newest one it shares with GitHub; null = git says that they share none (its repository moved). */
async function sidesOf(pb: string): Promise<Sides | null> {
  const id = async (x: string) => (await must(pb, ["rev-parse", "--verify", x])).out.trim();
  const head = await id("HEAD"), m = await own(pb, ["merge-base", "@{u}", head]), base = m.out.trim(); if (m.code === 1 && !base) return null; if (m.code !== 0 || !base) throw unread(pb, m, "what the playbook shares with GitHub");
  return { head, base, baseTree: await id(`${base}^{tree}`), tree: await id(`${head}^{tree}`) };
}
/** The contents of these objects, read by one git. */
async function contentsOf(pb: string, ids: string[]): Promise<Map<string, Buffer>> {
  const got = new Map<string, Buffer>(); if (!ids.length) return got;
  const raw = Buffer.from((await must(pb, ["cat-file", "--batch"], { input: ids.join("\n") + "\n" })).raw); let at = 0;
  for (const id of ids) { const nl = raw.indexOf(10, at), size = Number(raw.toString("latin1", at, nl).split(" ")[2]); if (nl < 0 || !Number.isInteger(size)) throw new Error("git could not read the playbook's changes"); got.set(id, raw.subarray(nl + 1, nl + 1 + size)); at = nl + 2 + size; }
  return got;
}
/** A file's text: UTF-8 without a NUL. Anything else is null, no plain text: what its bytes say depends on who reads them, so a search of one reading would miss the others. */
const asText = (b: Buffer): string | null => { if (b.includes(0)) return null; try { return new TextDecoder("UTF-8", { fatal: true, ignoreBOM: true }).decode(b); } catch { return null; } };
/** A name's bytes as text. One that is not UTF-8 has its other bytes by their number, and is no name that can be sent. */
function nameOf(bytes: Buffer): { name: string; whole: boolean } {
  const t = bytes.toString(); if (Buffer.from(t).equals(bytes)) return { name: t, whole: true };
  let name = ""; for (let i = 0; i < bytes.length;) { let n = 1; while (n <= 4 && !Buffer.from(bytes.subarray(i, i + n).toString()).equals(bytes.subarray(i, i + n))) n++; if (n > 4 || i + n > bytes.length) { name += `[0x${bytes[i].toString(16).toUpperCase().padStart(2, "0")}]`; i++; } else { name += bytes.subarray(i, i + n).toString(); i += n; } }
  return { name, whole: false };
}
const linesOf = (t: string, sign: Line["sign"]): Line[] => { if (!t) return []; const l = t.split("\n"), whole = l.at(-1) === ""; if (whole) l.pop(); return l.map((x, i) => ({ n: i + 1, sign, t: x, ...(!whole && i === l.length - 1 ? { noEnd: true as const } : {}) })); };
/** Both versions of a file as one list of lines, nothing left out. `was`, `is`: git's names of these texts. */
async function bothOf(pb: string, was: string, is: string, a: string, b: string): Promise<Line[]> {
  if (a === b) return linesOf(b, " ");
  const all = a.split("\n").length + b.split("\n").length;
  const d = (await must(pb, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--text", `-U${all}`, was, is])).out, at = d.search(/^@@ /m), out: Line[] = []; let o = 0, n = 0;
  if (at >= 0) for (const l of d.slice(d.indexOf("\n", at) + 1).replace(/\n$/, "").split("\n")) {
    const sign = l[0] as Line["sign"] | "\\"; if (sign === "\\") { out.at(-1)!.noEnd = true; continue; }
    if (sign !== "+") o++; if (sign !== "-") n++; out.push({ n: sign === "-" ? o : n, sign, t: l.slice(1) });
  }
  const side = (not: string) => out.filter((l) => l.sign !== not).map((l) => l.t + (l.noEnd ? "" : "\n")).join("");
  if (side("-") !== b || side("+") !== a) throw new Error("git did not show a changed file as a whole"); // what is shown is what is sent
  return out;
}
/** `unnamed`: names that go and that are no text, as far as they can be shown. `inBytes`: what can be read in a file that is no plain text. */
async function filesOf(pb: string, s: Sides, known: Known): Promise<{ files: File[]; left: string[]; unnamed: string[]; inBytes: Map<File, Part[]> }> {
  const out = (await must(pb, ["diff-tree", "-r", "-z", "-M", "--raw", "--no-abbrev", "--ignore-submodules=none", s.baseTree, s.tree])).raw, raw = Buffer.from(out).toString("latin1").split("\0"), unnamed: string[] = [], rows: { was: string; is: string; a: string; b: string; kind: Kind; path: string; from?: string }[] = [];
  for (let i = 0; i + 1 < raw.length;) {
    const [was, is, a, b, st] = raw[i++].slice(1).split(" "), one = nameOf(Buffer.from(raw[i++], "latin1")), two = /^[RC]/.test(st) ? nameOf(Buffer.from(raw[i++], "latin1")) : one, first = one.name, path = two.name; if (!two.whole && st !== "D") unnamed.push(path);
    rows.push({ was, is, a, b, path, kind: st === "A" ? "new" : st === "D" ? "removed" : st[0] === "R" ? "renamed" : "changed", ...(path === first ? {} : { from: first }) });
  }
  const real = (mode: string) => !/^0+$/.test(mode) && mode !== "160000", mine = rows.slice(0, MAX.files), ids = [...new Set(mine.flatMap((r) => [...(real(r.was) ? [r.a] : []), ...(real(r.is) ? [r.b] : [])]))];
  const size = new Map<string, number>(); if (ids.length) for (const l of (await must(pb, ["cat-file", "--batch-check"], { input: ids.join("\n") + "\n" })).out.trim().split("\n")) { const [id, , n] = l.split(" "); size.set(id, Number(n)); }
  // the new side decides what a file is and whether it can be sent; the old one is public, and is left out where it is too large for a text
  let total = 0; const reads = mine.map((r) => {
    const n = real(r.is) ? size.get(r.b)! : 0, whole = n <= MAX.bytes && total + n <= MAX.sum; if (whole) total += n;
    return [...(real(r.is) && whole ? [r.b] : []), ...(real(r.was) && size.get(r.a)! <= MAX.text && n <= MAX.text ? [r.a] : [])];
  });
  const files: File[] = [], left: string[] = [], inBytes = new Map<File, Part[]>(); let sum = 0, old = 0, got = new Map<string, Buffer>(), upTo = 0;
  for (const [i, r] of rows.entries()) {
    if (i === upTo) { // the next files that are read together: never more at once than one file may have, and its old side
      const ids = new Set<string>(); let n = 0; do { for (const id of reads[upTo] ?? []) if (!ids.has(id)) { ids.add(id); n += size.get(id)!; } upTo++; } while (upTo < mine.length && n + reads[upTo].reduce((a, id) => a + size.get(id)!, 0) <= MAX.bytes);
      got = new Map(); got = await contentsOf(pb, [...ids]); await Bun.sleep(0);
    }
    const was = formOf(r.was), is = formOf(r.is), plain = (f?: Form) => !f || f === "file";
    const of = { path: r.path, ...(r.from ? { from: r.from } : {}), kind: r.kind, ...(plain(was) && plain(is) ? {} : { form: { ...(was ? { was } : {}), ...(is ? { is } : {}) } }) };
    if (i >= MAX.files) { files.push({ ...of, text: false, bytes: 0, why: "too-many", searched: is ? "too-many" : "taken-out" }); continue; }
    const side = (f: Form | undefined, id: string): Buffer | null => (f === "repository" ? Buffer.from(`Subproject commit ${id}\n`) : reads[i].includes(id) ? got.get(id)! : null);
    const x = was ? side(was, r.a) : null, y = is ? side(is, r.b) : null, bytes = (is ? y : x)?.length ?? size.get(is ? r.b : r.a) ?? 0, a = x && asText(x), b = y && asText(y), fits = x !== null && old + x.length <= MAX.all; // the old side
    if (!is) { // taken out: nothing of it leaves
      if (a === null || !fits) { files.push({ ...of, text: false, bytes, why: x && a === null ? "no-text" : "too-large", searched: "taken-out" }); continue; }
      old += x!.length; files.push({ ...of, text: true, lines: linesOf(a, "-"), searched: "taken-out" }); continue;
    }
    if (!y || (b !== null && (y.length > MAX.text || sum + y.length > MAX.all))) { left.push(r.path); files.push({ ...of, text: false, bytes, why: "too-large", searched: "too-large" }); continue; }
    if (b === null) { // what the public version's bytes have too is public, as a line that stays is. One too large for a text is read here, alone
      const before = x ?? (was && size.get(r.a)! <= MAX.bytes ? (await contentsOf(pb, [r.a])).get(r.a)! : null), had = new Set(before ? readable(r.path, before, known).map((p) => p.t) : []), f: File = { ...of, text: false, bytes, why: "no-text", searched: r.a === r.b ? "public" : "bytes", ...(isPicture(y) ? { picture: true as const } : {}) };
      files.push(f); inBytes.set(f, readable(r.path, y, known).map((p) => (had.has(p.t) ? { ...p, old: true as const } : p))); continue;
    }
    sum += y.length; const before = !was ? undefined : x && a === null ? "no-text" : !fits ? "too-large" : undefined; if (was && !before) old += x!.length;
    files.push({ ...of, text: true, lines: !was || before ? linesOf(b, "+") : was === "repository" || is === "repository" ? [...linesOf(a!, "-"), ...linesOf(b, "+")] : await bothOf(pb, r.a, r.b, a!, b), ...(before ? { before } : {}), searched: "text" });
  }
  return { files, left, unnamed, inBytes };
}
/** Of these names those that stand in `parts` and that the public playbook does not have yet (it tells nothing new then). */
async function privateNames(pb: string, base: string, names: string[], re: (n: string) => RegExp, parts: Part[]): Promise<string[]> {
  const text = parts.map((p) => p.t).join("\n"), bare = withoutHidden(text), all = oneForm(bare === text ? text : `${text}\n${bare}`), low = all.toLowerCase(), hit = names.filter((n) => low.includes(oneForm(n).trim().split(/\s+/)[0].toLowerCase()) && re(n).test(all)); if (!hit.length) return [];
  const g1 = await own(pb, ["grep", "-I", "-i", "-h", "-F", "--no-color", ...hit.flatMap((n) => ["-e", n]), base]); if (g1.code > 1) throw new Error("git could not search the public playbook");
  const there = oneForm(`${g1.out.split("\n").join("\0")}\0${(await must(pb, ["ls-tree", "-r", "-z", "--name-only", base])).out}`);
  return hit.filter((n) => !re(n).test(there));
}
/** What may be private in `parts` (outgoing.ts). */
const searchIn = async (pb: string, base: string | null, known: Known, parts: Part[]) => search(parts, base ? { ...known, names: await privateNames(pb, base, known.names, wholeWord, parts), people: await privateNames(pb, base, known.people, personRe, parts) } : known, pb);
const wordParts = (title: string, body: string): Part[] => [{ in: "title", line: 1, t: title }, ...body.split("\n").map((t, i): Part => ({ in: "text", line: i + 1, t }))];

// ---- where it goes ----
/** Only a GitHub pull request page is ever shown as a link (a stand-in's in a test run). */
const isPrUrl = (u: unknown): u is string => typeof u === "string" && (/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/pull\/\d+$/.test(u) || (!!testSwitch("APAD_TEST_GITHUB_API") && /^http:\/\/127\.0\.0\.1:\d+\/[^\s]+\/pull\/\d+$/.test(u)));
const sentFile = (state: string) => join(state, "playbook-suggestion.json");
interface Open { url: string; at: number | null; number: number }
/** The suggestion that is open on GitHub from this account, whichever computer sent it. While GitHub does not say (`silent`: why), the
 *  one sent from here; then nobody knows whether there is another one, and nothing may be sent over it. */
async function openOne(state: string, up: Upstream, a: Auth | null, login: string | null): Promise<{ open: Open | null; silent?: string }> {
  const s = loadSent(state), here = s && { url: s.url, at: s.at, number: Number(/\/pull\/(\d+)$/.exec(s.url)?.[1]) || 0 }; if (!a || !login) return { open: here };
  const r = await api("GET", `/repos/${up.owner}/${up.repo}/pulls?state=open&head=${encodeURIComponent(`${login}:${SUGGEST_BRANCH}`)}`, a);
  const list = r.ok && r.status === 200 && Array.isArray(r.json) ? r.json : null, p = list?.find((x: any) => isPrUrl(x?.html_url) && Number(x.number) > 0);
  if (!list || (list.length && !p)) return { open: here, silent: unheard(r, "the question about your open suggestion") };
  if (!p) { forgetSent(state); return { open: null }; }
  return { open: { url: p.html_url, at: here?.url === p.html_url ? here!.at : Date.parse(p.created_at) || null, number: Number(p.number) } };
}
export function forgetSent(state: string) { try { rmSync(sentFile(state), { force: true }); } catch {} }
export function loadSent(state: string): { url: string; at: number } | null { try { const j = JSON.parse(readFileSync(sentFile(state), "utf8")); return typeof j?.url === "string" ? j : null; } catch { return null; } }
const saveSent = (state: string, v: { url: string; at: number }) => noted(() => { mkdirSync(state, { recursive: true }); writeAtomic(sentFile(state), JSON.stringify(v)); });

// A sending that began and whose suggestion does not stand yet. Kept from before the push until it does, over a restart too: the files may be public meanwhile
const begunFile = (state: string) => join(state, "playbook-sending.json");
/** `commits`: what was pushed or tried, newest last; `open`: the suggestion it was to replace; `there`: one of them was seen on the copy */
interface Begun { login: string; open: string | null; commits: string[]; there?: true }
function loadBegun(state: string): Begun | null { try { const j = JSON.parse(readFileSync(begunFile(state), "utf8")); return typeof j?.login === "string" && Array.isArray(j.commits) ? j : null; } catch { return null; } }
const keepBegun = (state: string, b: Begun | null) => noted(() => { if (!b) return rmSync(begunFile(state), { force: true }); mkdirSync(state, { recursive: true }); writeAtomic(begunFile(state), JSON.stringify(b)); });
/** a push is under way: what is remembered of it is no leftover yet */
let pushing = false;
/** The files of a sending that was not finished are on the public copy ("are"), or may be. */
export type Half = "are" | "may";
/** What is known of it without asking GitHub, for the page Rules and with an answer that failed. `login`: of this account alone */
export const halfKnown = (state: string, login = ""): Half | null => { const b = pushing ? null : loadBegun(state); return b && (!login || b.login === login) ? (b.there ? "are" : "may") : null; };
/** The same, asked of GitHub: is one of these commits the end of the copy's branch? Where GitHub says no, it is forgotten; where it says nothing, it may be. `open`: the open suggestion, undefined = GitHub did not say. */
async function halfOf(state: string, a: Auth | null, login: string, copy: Copy | null, open: string | null | undefined): Promise<Half | null> {
  const b = pushing ? null : loadBegun(state); if (!b || (login && b.login !== login)) return null; if (!a || !copy || open === undefined) return halfKnown(state);
  const r = copy.there ? await api("GET", `/repos/${login}/${copy.name}/git/ref/heads/${SUGGEST_BRANCH}`, a) : null; if (pushing) return null; // it began meanwhile
  if (JSON.stringify(loadBegun(state)) !== JSON.stringify(b)) return halfKnown(state, login); // or ended: what was read before is old
  if (r && !(r.ok && (r.status === 200 ? typeof r.json?.object?.sha === "string" : [404, 409].includes(r.status)))) return halfKnown(state);
  if (!r || r.status !== 200 || !b.commits.includes(r.json?.object?.sha) || open !== b.open) { keepBegun(state, null); return null; } // gone from there, or its suggestion stands
  keepBegun(state, { ...b, there: true }); return "are";
}

export interface Copy { name: string; url: string; there: boolean }
const copyFile = (state: string) => join(state, "playbook-copy.json"), page = (owner: string, repo: string) => `https://github.com/${owner}/${repo}`;
const same = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
/** The account's public copy (fork) of the playbook, or the name it will get: the playbook's own, or the next free one
 *  where the account has another repository of that name. A name GitHub gave otherwise is remembered. */
async function copyOf(state: string, up: Upstream, a: Auth, login: string): Promise<{ ok: true; copy: Copy } | { ok: false; why: string }> {
  const of = `${up.owner}/${up.repo}`; let was = ""; try { const j = JSON.parse(readFileSync(copyFile(state), "utf8")); if (same(j?.of, of) && same(j?.owner, login) && REPO.test(j.name)) was = j.name; } catch {}
  for (const name of [...(was ? [was] : []), up.repo, `${up.repo}-1`, `${up.repo}-2`]) {
    const r = await api("GET", `/repos/${login}/${name}`, a), copy = { name, url: page(login, name) };
    if (!r.ok || ![200, 301, 404].includes(r.status) || (r.status === 200 && !r.json)) return { ok: false, why: unheard(r, "the question about your copy of the playbook") };
    if (r.status === 200 && r.json?.fork === true && (same(r.json.parent?.full_name, of) || same(r.json.source?.full_name, of))) return { ok: true, copy: { ...copy, there: true } };
    if (r.status !== 200) return { ok: true, copy: { ...copy, there: false } };
  }
  return { ok: false, why: `Your GitHub account has other repositories named ${up.repo}, so GitHub has no name for your copy of the playbook.` };
}
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

/** Where git would really send what is meant for `dest`: a setting of the user's (`url.*.insteadOf`, `pushInsteadOf`, a remote
 *  of that name) can lead it elsewhere. By git's own rules: the longest beginning counts, one for pushing before the other. */
async function goesTo(pb: string, dest: string): Promise<{ to: string; ssh: string }> {
  const r = await own(pb, ["config", "-z", "--get-regexp", "^(url\\..*\\.(insteadof|pushinsteadof)|remote\\..*\\.(url|pushurl|vcs)|core\\.sshcommand)$"]); if (r.code !== 0 && r.code !== 1) throw new Error("git's settings could not be read, so it is not known where it would send this");
  const set = r.out.split("\0").filter(Boolean).map((x) => { const nl = x.indexOf("\n"), k = nl < 0 ? x : x.slice(0, nl), a = k.indexOf("."), z = k.lastIndexOf("."); return { kind: `${k.slice(0, a)}.${k.slice(z + 1)}`, of: k.slice(a + 1, z), v: nl < 0 ? "" : x.slice(nl + 1) }; });
  const led = (u: string, kind: string) => { const by = set.filter((s) => s.kind === kind && s.v && u.startsWith(s.v)).reduce<(typeof set)[number] | null>((a, s) => (a && a.v.length >= s.v.length ? a : s), null); return by && by.of + u.slice(by.v.length); };
  const mine = (kind: string) => set.find((s) => s.kind === kind && s.of === dest)?.v, push = mine("remote.pushurl"), url = mine("remote.url") ?? dest;
  return { to: mine("remote.vcs") !== undefined ? "another program" : push !== undefined ? led(push, "url.insteadof") ?? push : led(url, "url.pushinsteadof") ?? led(url, "url.insteadof") ?? url, ssh: set.findLast((s) => s.kind === "core.sshcommand")?.v ?? "" };
}
/** Is `to` the repository `dest`, perhaps on another way (https, ssh)? */
export function sameTarget(dest: string, to: string): boolean {
  if (to === dest) return true;
  const repo = (u: string) => { const l = parseRepoLink(u.replace(/^(https:\/\/)[^@/]*@/i, "$1").replace(/^ssh:\/\/git@(?:ssh\.github\.com:443|github\.com:22)\//i, "ssh://git@github.com/")); return "error" in l ? null : `${l.owner}/${l.repo}`.toLowerCase(); }, a = repo(dest);
  if (a) return a === repo(to);
  const folder = (u: string) => { try { return resolve(/^file:/i.test(u) ? fileURLToPath(u) : u); } catch { return u; } };
  return !!testSwitch("APAD_TEST_GITHUB_BASE") && folder(dest) === folder(to);
}
const addressOf = (login: string, name: string) => { const base = testSwitch("APAD_TEST_GITHUB_BASE"); return base ? join(base, login, `${name}.git`) : `https://github.com/${login}/${name}.git`; };

// ---- the preview and the sending ----
/** Why nothing can be sent now. `sync`: the Playbook sync puts it right with the user. */
export interface Stop { code: "no-github" | "no-base" | "unsaved" | "none" | "bad-name" | "too-many" | "too-much" | "no-sign-in" | "no-answer" | "elsewhere"; why: string; sync?: true; /** `too-many`: how many files there are, how many can go, and in how many something was looked for */ count?: number; most?: number; searched?: number; /** `elsewhere`: where it would go, for whoever set this computer up */ detail?: string }
export interface Preview {
  /** names all that is shown: `send` gets it back and sends nothing when it is no longer true */ seen: string;
  /** the content alone */ base: string | null; tree: string | null;
  files: File[]; /** the mark of `finds`: `send` gets the marks of all that the user was asked about */ asks: string[]; /** files too large to be shown whole: nothing is sent */ left: string[]; /** files that go and were not searched at all (`searched` of each says how or why not) */ unsearched: string[]; finds: Find[];
  who: { name: string; address: string; zone: string } | null; to: { name: string; url: string } | null; copy: Copy | null;
  open: string | null; /** when that one was sent */ openAt: number | null; /** the last sending was not finished: its files are, or may be, on the public copy */ half?: Half;
  dirty: number; /** the names of what is not saved, a key in one hidden */ unsaved: string[]; signedIn: boolean; right: Right; why: string; stop: Stop | null;
}
const ZONE = "+0000";
/** Names exactly these finds, with all their places: the user's one yes is for them and for no other. */
const marks = (finds: Find[]) => (finds.length ? [createHash("sha256").update(JSON.stringify(finds)).digest("hex")] : []);
/** The files that would go and what in them may be private; asks nobody but git. `keys`, `idOf`: as in `search`, never for an answer. */
async function contentOf(pb: string, sides: Sides | null, known: Known): Promise<{ files: File[]; left: string[]; unnamed: string[]; finds: Find[]; keys: Key[]; idOf: Map<Find, string> }> {
  const { files, left, unnamed, inBytes } = sides ? await filesOf(pb, sides, known) : { files: [], left: [], unnamed: [], inBytes: new Map<File, Part[]>() };
  // searched: what is new here. A line taken out, a line that stays and the name of a file that was there are public already
  const lines = new Map<Part, Line>(), parts: Part[] = [];
  for (const f of files) {
    if (f.kind === "new" || f.kind === "renamed") parts.push({ in: "file", path: f.path, line: 0, t: f.path });
    if (f.text) for (const l of f.lines) if (l.sign !== "-") { const p: Part = { in: "file", path: f.path, line: l.n, t: l.t, ...(l.sign === " " ? { old: true as const } : {}) }; parts.push(p); lines.set(p, l); }
    for (const p of inBytes.get(f) ?? []) parts.push(p);
  }
  const { finds, shown: hidden, hide, keys, idOf } = await searchIn(pb, sides?.base ?? null, known, parts); for (const [p, t] of hidden) { const l = lines.get(p); if (l) l.t = t; }
  if (finds.some((f) => f.what === "key")) for (const f of files) if (f.text) for (const l of f.lines) if (l.sign !== "+") l.t = hide(l.t); // a key that was there already, or moved
  let room = MAX.all; for (const [f, runs] of inBytes) if (!f.text) { // the parts of one run follow each other by their line
    const all: string[][] = []; let was = -1; for (const p of runs) { const t = hidden.get(p) ?? (p.old ? hide(p.t, true) : p.t); if (p.line === was + 1) all.at(-1)!.push(t); else all.push([t]); was = p.line; }
    let own = MAX.text; f.strings = []; for (const x of all) { const t = x.join("\n"); if (t.length > own || t.length > room) { f.more = (f.more ?? 0) + 1; continue; } own -= t.length; room -= t.length; f.strings.push(t); }
  }
  // a key in a name: hidden wherever the name stands; two names that then look alike are told apart
  const names = new Map<string, string>(), used = new Set<string>(); for (const f of files) { const n = hide(f.path, true); let one = n; for (let i = 2; used.has(one); i++) one = `${n} (${i})`; used.add(one); names.set(f.path, one); }
  const shownAs = (p: string) => names.get(p) ?? p;
  for (const f of files) { if (hide(f.path, true) !== f.path) f.keyInName = true; f.path = shownAs(f.path); if (f.from !== undefined) f.from = hide(f.from, true); } for (const f of finds) for (const p of f.places) if (p.path !== undefined) p.path = shownAs(p.path);
  for (const f of files) if (f.searched === "bytes") finds.push({ what: "unread", value: f.path, places: [{ in: "file", path: f.path, line: 0, from: 0, to: 0, bytes: true }] });
  return { files, left: left.map(shownAs), unnamed: unnamed.map(shownAs), finds, keys, idOf };
}
/** The keys in the files of the content that was looked at last, so that each letter typed does not read them all again. */
let keysThere: { of: string; keys: Key[] } | null = null;
const contentId = (pb: string, s: Sides) => `${pb}\0${s.base}\0${s.tree}`;
/** The finds in the title and the text. A key counts wherever its value stands: one that the files have is found here too,
 *  and one that only shows here is named at its places in the files. */
async function wordFinds(pb: string, sides: Sides | null, known: Known, title: string, body: string): Promise<Find[]> {
  if (sides && keysThere?.of !== contentId(pb, sides)) keysThere = { of: contentId(pb, sides), keys: (await contentOf(pb, sides, known)).keys };
  const there = sides ? keysThere!.keys : [], { finds, keys, idOf } = await searchIn(pb, sides?.base ?? null, { ...known, found: there }, wordParts(title, body)), had = new Set(there.map((k) => k.v)), mine = keys.filter((k) => !had.has(k.v)); if (!sides || !mine.length) return finds;
  const c = await contentOf(pb, sides, { ...known, found: mine }); for (const f of finds) if (f.what === "key") for (const o of c.finds) if (c.idOf.get(o) === idOf.get(f)) f.places.push(...o.places);
  return finds;
}
const NOUN: Record<Find["what"], string> = { key: "a key", email: "an e-mail address", folder: "a folder of this computer", project: "the name of one of the user's projects", word: "a word on the user's private list", name: "the user's name in git's settings", password: "what looks like a password or another secret", unread: "a file that is no plain text (UTF-8), so nobody can say for sure what is in it" };
/** The finds in the files, the names that cannot be sent and the files that are too large, for the session that puts them right: by their place, never by their value. */
export async function findsTold(pb: string, known: Known): Promise<string> {
  const up = await upstreamOf(pb, true), { files, finds, unnamed, left } = await contentOf(pb, up ? await sidesOf(pb) : null, known), many = files.length, led = aimed?.pb === pb ? (await goesTo(pb, aimed.aim)).to : "", away = aimed && led && !sameTarget(aimed.aim, led) ? ` The user is about to send the saved changes as a suggestion, and a git setting of this computer (url.<address>.insteadOf or pushInsteadOf, or a remote's pushurl) leads the push to ${maskUrls(led)} instead of ${aimed.url}, so APAD sends nothing. Show the user the setting, where it is set and what it is good for, and change it only when they say how.` : "", all = finds.flatMap((f) => f.places.map((p) => `${NOUN[f.what]}: ${JSON.stringify(p.path)}, ${f.what === "unread" ? "the file itself" : p.bytes ? "somewhere in the file, which is no plain text" : p.line ? `line ${p.line}` : "its name"}`)), MOST = 60;
  return away + (unnamed.length ? ` The user is about to send the saved changes as a suggestion, and these file names are not UTF-8, so they cannot be sent (a byte stands there as [0x…]): ${unnamed.slice(0, MOST).map((n) => JSON.stringify(n)).join(", ")}. Ask the user for other names, rename the files and commit.` : "") + (many > MAX.files ? ` The user is about to send the saved changes as a suggestion, and these are ${many} files, more than the ${MAX.files} that one suggestion can hold. Ask the user which of them belong in it, take the others out and commit.` : "") + (left.length ? ` The user is about to send the saved changes as a suggestion, and these files are too large for it (at most ${MAX.text / 1024 ** 2} MB for a text, ${MAX.bytes / 1024 ** 2} MB for any other file, ${MAX.all / 1024 ** 2} MB of text, ${MAX.sum / 1024 ** 2} MB and ${MAX.files} files in all): ${left.slice(0, MOST).map((n) => JSON.stringify(n)).join(", ")}${left.length > MOST ? ` and ${left.length - MOST} more` : ""}. Ask the user whether each shall be made smaller, split or taken out, do it and commit.` : "") + (all.length ? ` The user is about to send the saved changes as a suggestion, and APAD found ${all.length} place(s) in them that may be private (as of the last commit): ${all.slice(0, MOST).join("; ")}${all.length > MOST ? `; and ${all.length - MOST} more, mostly like these` : ""}. Do this before anything else: show the user each place, ask what shall stand there instead, change it and commit. Never repeat a key or a password in your words.` : "");
}
/** The bytes of a file that is no text, as they would be sent; null = `tree` does not hold it, as git says. */
export async function bytesOf(pb: string, tree: string, path: string): Promise<Uint8Array | null> {
  if (!/^[0-9a-f]{40,64}$/.test(tree) || !path || /[\0\n]/.test(path)) return null;
  const size = await own(pb, ["cat-file", "-s", `${tree}:${path}`], { env: { LC_ALL: "C" } }); if (size.code !== 0 && !/does not exist in|exists on disk, but not in|invalid object name/i.test(size.err)) throw unread(pb, size, "this file"); if (size.code !== 0 || Number(size.out) > MAX.bytes) return null;
  const r = await must(pb, ["cat-file", "blob", `${tree}:${path}`]); return asText(Buffer.from(r.raw)) === null ? r.raw : null; // a text is shown by its lines, with a key in it hidden
}
/** The names in `git status --porcelain -z`; a renamed one has its old name as an entry of its own after it. */
function unsavedIn(out: string, known: Known): string[] {
  const l = out.split("\0").filter(Boolean), names: string[] = []; for (let i = 0; i < l.length; i++) { names.push(l[i].slice(3)); if (/^[RC]|^.[RC]/.test(l[i])) i++; }
  const own = [...known.secrets].sort((a, b) => b.length - a.length); // as in `redact`: the longest first
  // all by its place, so nothing may change the length before the last step: a known value whole, then each key in what the name was
  return names.map((n) => redact(keyRanges(n, n).reduce((t, r) => t.slice(0, r.from) + hideKey(t.slice(r.from, r.to)) + t.slice(r.to), own.reduce((t, v) => t.split(v).join("•".repeat(v.length)), n))));
}
/** Where the last look would have sent it, so that the session of the page's button can be told of a setting that leads elsewhere. */
let aimed: { pb: string; aim: string; url: string } | null = null;
interface Looked { shown: Preview; sides: Sides | null; up: Upstream | null; login: string; number: number }
async function look(pb: string, a: Auth | null, state: string, known: Known): Promise<Looked> {
  const up = await upstreamOf(pb, true), sides = up ? await sidesOf(pb) : null, unsaved = unsavedIn(answered(pb, await g(pb, ["status", "--porcelain", "-z"])), known), dirty = unsaved.length;
  const { files, left, unnamed, finds, keys } = await contentOf(pb, sides, known); if (sides) keysThere = { of: contentId(pb, sides), keys };
  let who: Preview["who"] = null, copy: Copy | null = null, login = "", silent = "";
  if (a && up) {
    const me = await whoami(a);
    if (!me.ok) silent = me.why; else if (!me.id) silent = "GitHub did not say the number of your account, which its address for you is made of.";
    else { login = me.login; who = { name: login, address: `${me.id}+${login}@users.noreply.github.com`, zone: ZONE }; const c = await copyOf(state, up, a, login); if (c.ok) copy = c.copy; else silent = c.why; }
  }
  const aim = copy && addressOf(login, copy.name), led = aim ? (await goesTo(pb, aim)).to : ""; aimed = aim ? { pb, aim, url: copy!.url } : null;
  const { open, silent: noOpen } = up ? await openOne(state, up, a, login || null) : { open: null, silent: undefined }; silent ||= noOpen ?? "";
  const half = await halfOf(state, a, login, copy, noOpen ? undefined : open?.url ?? null), pr = await pushRight(pb, a, up), to = up && { name: `${up.owner}/${up.repo}`, url: page(up.owner, up.repo) };
  const stop: Stop | null = !up ? { code: "no-github", why: "The playbook's own version is not on GitHub, so there is nowhere to send a suggestion." }
    : !sides ? { code: "no-base", why: "The playbook here and the one on GitHub have nothing in common yet. Get the newer playbook first.", sync: true }
    : unnamed.length ? { code: "bad-name", why: `The name of a file is not plain text, so it cannot be shown as it is, and nothing is sent: ${unnamed.slice(0, 5).join(", ")}${unnamed.length > 5 ? ` and ${unnamed.length - 5} more` : ""}. Give it another name and save the changes.`, sync: true }
    : dirty ? { code: "unsaved", why: "The playbook has unsaved changes. They have to be saved first, then they can be sent.", sync: true }
    : !files.length ? { code: "none", why: "There are no changes saved here but not shared yet to suggest." }
    : files.length > MAX.files ? { code: "too-many", why: `These are ${files.length} files, and one suggestion can hold at most ${MAX.files}, so it is not sent. Take some of them out, then save the changes.`, sync: true, count: files.length, most: MAX.files, searched: files.filter((f) => f.searched === "text" || f.searched === "bytes").length }
    : left.length ? { code: "too-much", why: `This is too large to be shown whole, so it is not sent: ${left.slice(0, 5).join(", ")}${left.length > 5 ? ` and ${left.length - 5} more` : ""}. Make it smaller or take it out, then save the changes.`, sync: true }
    : !a ? { code: "no-sign-in", why: "Sending a suggestion needs a GitHub sign-in: enter a GitHub token in APAD menu → Sign-in & secrets." }
    : silent ? { code: "no-answer", why: silent }
    : aim && !sameTarget(aim, led) ? { code: "elsewhere", why: "A setting of this computer would send this to another place than the one shown here, so nothing is sent.", detail: `It would go to ${maskUrls(led)} instead of ${copy!.url}. For whoever set this computer up: git's setting insteadOf does that.`, sync: true } : null;
  const seen = createHash("sha256").update(JSON.stringify([sides?.base, sides?.tree, who, to, copy?.url, open?.url])).digest("hex");
  return { sides, up, login, number: open?.number ?? 0, shown: { seen, base: sides?.base ?? null, tree: sides?.tree ?? null, files, left, unsearched: files.filter((f) => f.searched === "too-large" || f.searched === "too-many").map((f) => f.path), finds, asks: marks(finds), who, to, copy,
    open: open?.url ?? null, openAt: open?.at ?? null, ...(half ? { half } : {}), dirty, unsaved, signedIn: !!a, right: pr.right, why: pr.why, stop } };
}
/** All that a suggestion would send but its title and text, and what of it may be private. Changes nothing. */
export const preview = async (pb: string, a: Auth | null, state: string, known: Known): Promise<Preview> => (await look(pb, a, state, known)).shown;

/** What GitHub or git would not take as it is written: said, never changed. */
function textProblem(title: string, body: string): string | null {
  if (title.trim().length > 200) return `The title is too long: ${title.trim().length} of at most 200 characters.`;
  if (/[\r\n]/.test(title.trim())) return "The title has to be one line.";
  if (body.length > 20000) return `The text is too long: ${body.length} of at most 20000 characters.`;
  return /\0/.test(title + body) ? "The title or the text holds a character that GitHub does not take." : null;
}
/** The finds in the title and the text alone, while they are typed. */
export async function checkText(pb: string, title: string, body: string, known: Known): Promise<{ finds: Find[]; asks: string[]; why: string | null }> {
  const why = textProblem(title, body); if (why) return { finds: [], asks: [], why };
  const finds = await wordFinds(pb, (await upstreamOf(pb, true)) ? await sidesOf(pb) : null, known, title, body);
  return { finds, asks: marks(finds), why: null };
}

/** The one commit that goes: the end state on top of what GitHub has, under the account's name and GitHub's address for
 *  it, in world time. It is only an object here: no branch moves. Returns its name. */
export async function build(pb: string, s: { base: string; tree: string }, who: { name: string; address: string }, message: string): Promise<string> {
  const date = `${Math.floor(Date.now() / 1000)} ${ZONE}`;
  return (await must(pb, ["commit-tree", "--no-gpg-sign", s.tree, "-p", s.base, "-F", "-"], { input: message, env: { GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.address, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: who.name, GIT_COMMITTER_EMAIL: who.address, GIT_COMMITTER_DATE: date } })).out.trim();
}

export interface Text { title: string; body: string; /** of the preview the user looked at */ seen?: string; /** the marks (`asks`) of the finds the user was asked about and wants sent */ asked?: string[] }
export type Sent = { ok: true; url: string; updated: boolean; /** when it was sent: each page shows this, not its own clock */ at: number; /** what was sent, for a page that waited for another one's sending */ title: string; body: string; tree: string; /** the open suggestion that this one took the place of; it stays readable in its history on GitHub */ replaces: { url: string; at: number | null } | null }
  | { ok: false; why: string; /** `key`: refused, `ask`: send again with `asked` · `part`: the files are on GitHub already, the rest failed · `unknown`: they may be there */ code: Stop["code"] | "text" | "changed" | "key" | "ask" | "not-sent" | "part" | "unknown"; /** what git or a setting says, for whoever wants to know */ detail?: string; sync?: true; finds?: Find[]; asks?: string[]; /** what is public of a sending that was not finished, this one or one before it, as it is known now */ half?: Half | null };
/** Why git could not push, in plain words; `sure`: nothing arrived. What it says else can also come after the files did. */
function pushFailed(t: string): { why: string; sure: boolean } {
  if (/could not resolve|failed to connect|couldn't connect|connection refused|network is unreachable/i.test(t)) return { why: "GitHub could not be reached.", sure: true };
  if (/authentication failed|could not read (username|password)|permission (to \S+ )?denied|returned error: 40[13]/i.test(t)) return { why: "GitHub did not accept your sign-in for your copy of the playbook. Look at it in APAD menu → Sign-in & secrets.", sure: true };
  if (/\[(remote )?rejected\]/i.test(t)) return { why: "GitHub refused the files.", sure: true };
  return { why: "The sending to GitHub broke off.", sure: false };
}
/** What git said, without a key or a folder of this computer, cut only between words, at `most` signs. `dest`: the copy as git was given it, `url`: as the user knows it. */
export function gitSaid(t: string, dest: string, url: string, folders: string[], secrets: string[], most = 600): string {
  let x = t.split(dest).join(url); for (const f of [tmpdir(), ...folders].sort((a, b) => b.length - a.length)) x = x.split(f).join("[a folder]").replace(folderRe(f), (m) => `[a folder]${m.endsWith(":") ? ":" : ""}`); // git and ssh write a Windows folder in other ways too
  x = redact(maskUrls(x), secrets).replace(/\[a folder\][^\s'":]*|(?<![\w:/.~\]-])(?:file:\/{2,3})?(?:[A-Za-z]:)?(?:[\\/][^\s\\/'":]+){2,}[\\/]?/g, "[a folder]").replace(/[\u0000-\u001f\u007f]+(?:\[[0-9;]*[A-Za-z])?|\s+/g, " ").trim();
  return x.length > most ? `${x.slice(0, most).replace(/\s+\S*$/, "")} …` : x;
}
/** Make the commit, the fork (once), push that commit alone to the fork's suggestion branch, open the pull request or
 *  update the open one. Only what the user saw (`seen`), and what is found in it only when the user was asked. */
export async function send(pb: string, a: Auth | null, state: string, text: Text, known: Known): Promise<Sent> {
  const by = { login: "" }, r = await sendIt(pb, a, state, text, known, by); return r.ok ? r : { ...r, half: halfKnown(state, by.login) };
}
async function sendIt(pb: string, a: Auth | null, state: string, text: Text, known: Known, by: { login: string }): Promise<Sent> {
  const title = text.title.trim(), body = text.body.trimEnd(), bad = !/[\p{L}\p{N}\p{P}\p{S}]/u.test(title) ? "Give the suggestion a title." : textProblem(text.title, text.body); if (bad) return { ok: false, code: "text", why: bad };
  const { shown: s, sides, up, login, number } = await look(pb, a, state, known); by.login = login; if (s.stop) return { ok: false, ...s.stop };
  if (!a || !up || !s.who || !s.copy || !s.base || !s.tree) return { ok: false, code: "not-sent", why: "APAD could not find out what would be sent. Nothing was sent." };
  if (text.seen !== s.seen) return { ok: false, code: "changed", why: "What would be sent changed since it was shown. Look at it again, then press Send." };
  const words = await wordFinds(pb, sides, known, text.title, text.body), asks = [...marks(words), ...s.asks], finds = [...words, ...s.finds].sort((x, y) => Number(y.what === "key") - Number(x.what === "key"));
  if (finds.some((f) => f.what === "key")) return { ok: false, code: "key", why: "There is a key in it. Whoever reads a key can use it, so APAD never sends one. Nothing was sent.", finds };
  if (asks.some((x) => !text.asked?.includes(x))) return { ok: false, code: "ask", why: "Some of it may be private. Nothing was sent.", finds, asks }; // also when others are found by now than the user was asked about
  const commit = await build(pb, { base: s.base, tree: s.tree }, s.who, `${title}\n${body ? `\n${body}\n` : ""}`);
  // the fork: GitHub answers 202 and makes it in the background; an existing fork is returned as it is
  const f = await api("POST", `/repos/${up.owner}/${up.repo}/forks`, a, { name: s.copy.name, default_branch_only: true });
  if (!(f.ok && (f.status === 202 || f.status === 200))) return { ok: false, code: "not-sent", why: reason(f, `a copy (fork) of ${up.owner}/${up.repo} for your account`) };
  const name = String(f.json?.name ?? ""); if (!same(f.json?.owner?.login, login) || !REPO.test(name)) return { ok: false, code: "not-sent", why: "GitHub answered with an unexpected copy name. Nothing was sent." };
  if (!same(name, s.copy.name)) { // only where the user saw that it goes
    noted(() => { mkdirSync(state, { recursive: true }); writeAtomic(copyFile(state), JSON.stringify({ of: `${up.owner}/${up.repo}`, owner: login, name })); });
    return { ok: false, code: "changed", why: `Your copy of the playbook on GitHub has another name than was shown: ${page(login, name)}. Nothing was sent. Look at it again, then press Send.` };
  }
  for (let i = 0; i < 30; i++) { const r = await api("GET", `/repos/${login}/${name}`, a); if (r.ok && r.status === 200) break; await Bun.sleep(2000); }
  const base = testSwitch("APAD_TEST_GITHUB_BASE"), dest = addressOf(login, name), way = await goesTo(pb, dest);
  if (!sameTarget(dest, way.to)) return { ok: false, code: "elsewhere", why: "A setting of this computer would send this to another place than was shown. Nothing was sent." }; // set since it was shown
  const proto = base ? ["-c", "protocol.allow=never", "-c", "protocol.file.allow=always"] : ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.ssh.allow=always"], ssh = way.ssh || process.env.GIT_SSH || process.env.GIT_SSH_COMMAND ? {} : { GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=8" }; // ssh asks nobody
  const was = loadBegun(state), before = was?.login === login ? was : null; keepBegun(state, { login, open: s.open, commits: [...(before?.commits ?? []), commit].slice(-20), ...(before?.there ? { there: true } : {}) });
  pushing = true; const push = await own(pb, [...proto, "push", "--force", "--quiet", "--no-follow-tags", "--recurse-submodules=no", dest, `${commit}:refs/heads/${SUGGEST_BRANCH}`], { env: { ...envFor(a.token), ...ssh, LC_ALL: "C", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never" }, timeout: 120000 }).finally(() => { pushing = false; });
  if (push.code !== 0) {
    const said = (push.err || push.out).trim(), { why, sure } = pushFailed(said), detail = said && gitSaid(said, dest, page(login, name), [pb, ...known.folders], [a.token, Buffer.from(`x-access-token:${a.token}`).toString("base64"), ...known.secrets]), more = detail ? { detail } : {};
    if (sure) keepBegun(state, was); const half = sure ? null : await halfOf(state, a, login, { ...s.copy, name, there: true }, s.open);
    return !half ? { ok: false, code: "not-sent", why: why, ...more } : half === "are" ? { ok: false, code: "part", why: `${why} Your files are on your copy on GitHub, but the suggestion was not opened.`, ...more } : { ok: false, code: "unknown", why: `${why} Your files may have arrived before.`, ...more };
  }
  keepBegun(state, { ...loadBegun(state)!, there: true });
  if (s.open && number) { // the title and text the user gave replace the earlier ones
    const ed = await api("PATCH", `/repos/${up.owner}/${up.repo}/pulls/${number}`, a, { title, body });
    saveSent(state, { url: s.open, at: Date.now() }); const done = ed.ok && ed.status === 200; if (done) keepBegun(state, null);
    return done ? { ok: true, url: s.open, updated: true, at: Date.now(), title, body, tree: s.tree, replaces: { url: s.open, at: s.openAt } } : { ok: false, code: "part", why: `Your changes are on your suggestion, but its title and text could not be changed: ${reason(ed, "changing the suggestion")}` };
  }
  const pr = await api("POST", `/repos/${up.owner}/${up.repo}/pulls`, a, { title, body, head: `${login}:${SUGGEST_BRANCH}`, base: up.branch, maintainer_can_modify: true });
  if (!(pr.ok && pr.status === 201 && isPrUrl(pr.json?.html_url))) return { ok: false, code: "part", why: `Your changes are on your copy on GitHub, but the suggestion could not be opened: ${reason(pr, "opening the suggestion (pull request)")}` };
  saveSent(state, { url: pr.json.html_url, at: Date.now() }); keepBegun(state, null);
  return { ok: true, url: pr.json.html_url, updated: false, at: Date.now(), title, body, tree: s.tree, replaces: null };
}
