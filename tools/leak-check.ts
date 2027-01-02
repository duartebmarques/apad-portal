// bun tools/leak-check.ts [-C DIR] [--tracked] [--staged] [--range A..B] [--tree DIR] [--message FILE] [--push [--remote-url URL]]
//                         [--notes DIR] [--require-terms] [-v]
// The leak guard (SPEC D60, D101): personal files and secrets must never reach git, GitHub, a copy or a
// package. Path rules P1-P10 (personal file names, key files), content rules R1-R9 (secret shapes, config lines,
// literal values, auth headers, quoted secret keys). One line per finding: `path:line RULE (value hidden)` — the value itself is never printed. Exit 1 on
// any finding. Runs in the selftest, the git hooks (tools/githooks), CI (pr.yml, leak.yml) and on every copy.
//   --tracked      every tracked file of the checkout (working-tree content)
//   --staged       the paths and blobs in the index (pre-commit)
//   --range A..B   every added line and every commit message of each commit in A..B, a merge commit against
//                  its first parent (git log -p shows merges no diff by default) (pre-push, CI); an
//                  invalid or all-zero A (new branch, force push) = --tracked plus the last 50 commits
//   --tree DIR     a folder's program part (never its PERSONAL/, runtime/ or .git/): copies, installs, staging
//   --push         pre-push: also search the git author e-mail; E1 the configured e-mail, H1 the old history
//   --message FILE a commit message (commit-msg hook): comment lines and everything below a scissors line left out
//   --remote-url U the remote being pushed to (pre-push passes it): H1 judges whether it is the old history's home
//   --notes DIR    the private notes folder (default: <dir>/agent/private, else the guard's own checkout's when <dir> is
//                  a worktree of the same repository, else <dir>/../agent/private for the nested playbook)
//   --require-terms  a missing terms.txt in the notes folder is a failure; the exempt list (below) is ignored
// Public-grade rules (SPEC D101): P11 the private notes folder as a path; T1 a private term (notes terms.txt, the
// playbook lint's format), T2 a line copied from the notes' log, rules, hand-offs, decisions or tools; G1 a session
// link; G2 a session trailer (messages); G3 a person next to a date; H1 old history pushed to a remote that is not its
// home (tools/old-history.txt); E2 a pushed commit's author or committer e-mail that is not a no-reply one (push;
// a no-reply author with another committer refused everywhere, otherwise as E1); E1 a configured e-mail that is not a no-reply one (push; refused where a notes folder
// is found, a warning elsewhere); N1 working narrative (how, when and by whom something was found or proven: a review
// round's label, a test machine, a bare month-day tag, an unpublished design document's section); T3 a commit hash of
// the private history (only with a notes folder that holds old-hashes.txt, one abbreviated hash of 7 hex per line: any
// 7-40 hex token whose first 7 characters are listed; tools/old-history.txt exempt). --staged judges T1-T3, G1-G3 and
// N1 on the lines a commit adds (an old line elsewhere never blocks it); --tracked on every line except the files of the
// optional exempt list tools/public-grade-pending.txt (one path per line: files whose existing lines are exempt from
// the wording rules; ignored with --require-terms); --tree only with --notes or --require-terms (an install's copy or
// update is judged for secrets only: a wording rule never blocks a user).
// False alarms: an R5/R6/R8/R9 value containing "fake" in a test file passes; anything else (an N1 or T3 match too:
// its matched text is the value) needs a line in tools/leak-allow.txt: `<sha256 of the value> <path> <reason>`. Files with a NUL byte are read as text too (QJ-06);
// a file over 20 MB is skipped and named in a note. Not covered by design: split, base64/hex-encoded, upper-cased or
// zero-width-obfuscated keys, and values shorter than a rule's minimum length.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { SECRET_SHAPES } from "../server/redact";
import { covered, MANIFEST_NAME, programList, type Entry } from "../server/layout";

export interface Finding { where: string; line: number; rule: string; label?: string }

const MAX_TEXT = 20 * 1024 * 1024; // QJ-06: generous; a bigger file is named in a note, never silently passed
const PATH_RULES: [string, RegExp][] = [
  // QJ-06: the personal folder and the old state folder at any depth (a copy of APAD inside a subfolder), not only the root
  ["P1", /(^|\/)personal(\/|$)|(^|\/)personal\.not-a-folder/i],
  ["P2", /(^|\/)apad\.config(?!\.example\.md$)[^/]*$/i],
  ["P3", /(^|\/)state(\/|$)|(^|\/)state\.not-a-folder/i],
  ["P4", /\.apad-tmp$|\.backup-\d|(^|\/)backups\//i],
  ["P5", /^runtime\//i],
  ["P6", /(^|\/)(\.credentials|\.claude|settings\.local)\.json$/i],
  ["P7", /(^|\/)(server|apad)\.log$|\.pid$/i],
  ["P9", /(^|\/)\.env(\.(?!example$)[^/]+)?$/i], // QJ-06: .env, .env.local, … (never .env.example)
  ["P10", /(^|\/)(id_(rsa|dsa|ecdsa|ed25519)(_sk)?|[^/]+\.(pem|key))$/i], // QJ-06: private key files (not the .pub half)
];
const R5 = /^\s*[-*+]\s*(?:oauth_token|api_key|access_token|penpot_token|token)\s*:\s*(\S{8,})/i;
const R6 = /(?:CLAUDE_CODE_OAUTH_TOKEN|PLAYBOOK_REVIEW_SIGNIN_TOKEN|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|GH_TOKEN|GITHUB_TOKEN)\s*[=:]\s*['"]?([^\s'"$]{20,})/g;
// QJ-06: an HTTP auth header with its value (20+), and APAD's secret keys in JSON / quoted form (`"api_key": "…"`, 8+)
const R8 = /\bauthorization["'`]?\s*[:=]\s*["'`]?Bearer\s+([A-Za-z0-9._~+/-]{20,}=*)/gi;
const R9 = /(?:["']?\b(?:oauth_token|api_key|access_token|github_token|penpot_token)\b["']?|["']token["'])\s*[:=]\s*["']([^"'\s$`{}]{8,})["']/gi;
export const PUBLIC_HINT = "move this line to agent/private/, or reword it without the private detail";
const P11 = /(^|\/)agent\/private(\/|$)/i;
const G1 = /claude\.ai\/code\/session_[A-Za-z0-9]{20,}/g;
const G2 = /^Claude-Session:/i;
const G3 = /\b(owner|user)\b[^\n]{0,40}?\b(20\d\d-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/gi;
// N1, working narrative. Written with a bracketed letter each, so this file's own lines do not match it.
const N1 = new RegExp(["fo[u]nd in use", "fo[u]nd in a hand test", "fo[u]nd on the [^.;]{0,40}?test machine", "\\(se[e]n:", "\\(wa[s]:", "VM-pro[v]en",
  "the te[s]t machine", "went to the mai[n]tainer", "sign-o[f]f", "\\b(QA|UX|critic)[ -]?(ro[u]nd|r) ?\\d+", "\\bro[u]nd \\d+\\b", "desi[g]n §",
  "\\((fo[u]nd )?\\d\\d-\\d\\d[):,]", "pro[v]en \\d\\d-\\d\\d"].join("|"), "gi");
const HEX = /\b[0-9a-f]{7,40}\b/gi;
const OLD_HISTORY_FILE = /^tools\/old-history\.txt$/;
const VENDOR = /^web\/vendor\//;
const E1 = /@users\.noreply\.github\.com$|[@.]invalid$/i;
const TEST_FILE = /^(server\/selftest\.ts|tools\/[^/]*-test\.[^/]+|tools\/stick-[^/]+|tools\/ui-check\.ts|server\/fixtures\/.*)$/;
const EXAMPLE = /(^|\/)APAD\.config\.example\.md$/;
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const git = (dir: string, args: string[]) => { const r = Bun.spawnSync(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any); return { ok: r.exitCode === 0, out: r.stdout.toString(), buf: r.stdout as Buffer }; };
const CI = !!(process.env.CI || process.env.GITHUB_ACTIONS) && !process.env.APAD_TEST_LEAK_LOCAL; // the rule tests run R7 on CI too

/** Literal values searched on this computer only (R7): the folder's current secrets and portal token (20+
 *  characters); on pre-push the git author e-mail. Never stored. The home folder path: homeForms(). */
export function localValues(dir: string, push = false): string[] {
  if (CI) return [];
  const vals = new Set<string>();
  const bases = [dir, ...(existsSync(join(dir, "..", "server", "main.ts")) ? [resolve(dir, "..")] : [])]; // the nested playbook: its APAD folder
  for (const b of bases) {
    for (const f of [join(b, "APAD.config.md"), join(b, "PERSONAL", "APAD.config.md")]) {
      let t = ""; try { t = readFileSync(f, "utf8"); } catch { continue; }
      for (const l of t.split(/\r?\n/)) {
        const m = l.match(/^\s*[-*+]\s+(?:oauth_token|api_key|access_token|penpot_token|token)\s*:\s*(.+?)\s*$/i);
        const v = m?.[1].replace(/^([`"'])(.*)\1$/, "$2") ?? "";
        if (v.length >= 20) vals.add(v);
      }
    }
    for (const f of [join(b, "state", "token"), join(b, "PERSONAL", "state", "token")]) { try { const v = readFileSync(f, "utf8").trim(); if (v.length >= 20) vals.add(v); } catch {} }
  }
  if (push) { const e = git(dir, ["config", "user.email"]).out.trim(); if (e) vals.add(e); }
  return [...vals];
}

/** R7's home folder path (this computer only): in its own and in the `/` form, with or without a trailing separator
 *  (QJ-06) — but not as the start of a longer name (`/home/ann` never matches `/home/anna`). */
export function homeForms(): RegExp[] {
  if (CI) return [];
  const h = homedir().replace(/[\\/]+$/, "");
  if (!h || h.length <= 3) return [];
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...new Set([h, h.split("\\").join("/")])].map((f) => new RegExp(esc(f) + "(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])", sep === "\\" ? "gi" : "g"));
}

function loadAllow(dir: string): Set<string> {
  const s = new Set<string>();
  for (const f of [join(dir, "tools", "leak-allow.txt"), join(import.meta.dir, "leak-allow.txt")]) {
    let t = ""; try { t = readFileSync(f, "utf8"); } catch { continue; }
    for (const l of t.split(/\r?\n/)) { const m = l.match(/^([0-9a-f]{64})\s+(\S+)/); if (m) s.add(`${m[1]} ${m[2]}`); }
  }
  return s;
}

export interface Term { n: number; re: RegExp }
export interface Notes { dir: string; terms: Term[] | null; lines: Set<string>; hashes: Set<string> }
const squash = (l: string) => l.trim().replace(/\s+/g, " ");
/** A terms file in the playbook lint's format: a plain line = a whole word, any case; `re:` a pattern, any case; `#` comments. */
const pattern = (p: string) => { try { return new RegExp(p, "iu"); } catch { return new RegExp(p, "i"); } };
export function loadTerms(text: string): Term[] {
  const out: Term[] = [];
  text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((raw, i) => {
    const s = raw.trim(); if (!s || s.startsWith("#")) return;
    try {
      out.push({ n: i + 1, re: s.startsWith("re:") ? pattern(s.slice(3)) : new RegExp(`(?<![\\p{L}\\p{N}_])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "iu") });
    } catch { out.push({ n: i + 1, re: /(?!)/ }); } // an invalid pattern matches nothing (the playbook lint names it)
  });
  return out;
}
/** T2's lines: 40+ characters (trimmed, spaces collapsed) of the notes that do not quote the product. */
function noteLines(dir: string): Set<string> {
  const s = new Set<string>();
  const add = (f: string) => { let t = ""; try { t = readFileSync(f, "utf8"); } catch { return; } for (const l of t.split(/\r?\n/)) { const q = squash(l); if (q.length >= 40) s.add(q); } };
  const walk = (d: string) => { let names: string[] = []; try { names = readdirSync(d); } catch { return; } for (const n of names) { const p = join(d, n); let st; try { st = statSync(p); } catch { continue; } if (st.isDirectory()) walk(p); else if (st.size <= 4 * 1024 * 1024) add(p); } };
  add(join(dir, "log.md")); add(join(dir, "RULES.md"));
  for (const sub of ["handoff", "decisions", "tools"]) walk(join(dir, sub));
  return s;
}
export function loadNotes(dir: string): Notes {
  let terms: Term[] | null = null;
  try { terms = loadTerms(readFileSync(join(dir, "terms.txt"), "utf8")); } catch {}
  const hashes = new Set<string>(); // T3: old-hashes.txt, one abbreviated commit hash per line
  try { for (const l of readFileSync(join(dir, "old-hashes.txt"), "utf8").split(/\r?\n/)) { const h = l.trim().toLowerCase(); if (/^[0-9a-f]{7,40}$/.test(h)) hashes.add(h.slice(0, 7)); } } catch {}
  return { dir, terms, lines: noteLines(dir), hashes };
}
/** The notes folder for a checked folder (see the header), or null. */
export function findNotes(dir: string, given?: string): string | null {
  if (given !== undefined) return given && existsSync(given) ? resolve(given) : null;
  const own = join(dir, "agent", "private");
  if (existsSync(own)) return own;
  const mine = resolve(import.meta.dir, "..");
  const common = (d: string) => { const r = git(d, ["rev-parse", "--path-format=absolute", "--git-common-dir"]); return r.ok ? r.out.trim().toLowerCase() : ""; };
  const c = common(dir);
  if (c && c === common(mine) && existsSync(join(mine, "agent", "private"))) return join(mine, "agent", "private");
  const up = join(dir, "..", "agent", "private");
  if (existsSync(join(dir, "..", "server", "main.ts")) && existsSync(up)) return resolve(up);
  return null;
}
/** `owner/name` of a GitHub remote address, lower case, or "". */
export function remoteRepo(url: string): string {
  const m = url.trim().match(/github\.com[:/]+([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : "";
}
export function oldHistory(file = join(import.meta.dir, "old-history.txt")): { roots: string[]; homes: string[] } {
  let t = ""; try { t = readFileSync(file, "utf8"); } catch {}
  const roots: string[] = [], homes: string[] = [];
  for (const l of t.split(/\r?\n/)) { const m = l.trim().match(/^(root|home)\s+(\S+)$/); if (m) (m[1] === "root" ? roots : homes).push(m[2].toLowerCase()); }
  return { roots, homes };
}

export class Scanner {
  findings: Finding[] = [];
  files = 0;
  allow: Set<string>;
  homes: RegExp[];
  /** Public-grade rules (D101): off = secrets only (an install's copy or update). `pending` = files whose existing lines are exempt from the wording rules. */
  pub = true; notesF: Notes | null = null; pending = new Set<string>(); pendingSeen = new Set<string>();
  constructor(public dir: string, public values: string[] = [], homes?: RegExp[]) { this.allow = loadAllow(dir); this.homes = homes ?? homeForms(); }
  /** Gets each value found, which no finding holds: for a caller that hides it where it stands (server/outgoing.ts). */
  onValue: ((rule: string, value: string) => void) | null = null;
  private hit(where: string, line: number, rule: string, path: string, value: string | null, label?: string) {
    if (value !== null && this.allow.has(`${sha(value)} ${path}`)) return;
    if (value !== null) this.onValue?.(rule, value);
    this.findings.push({ where, line, rule, ...(label ? { label } : {}) });
  }
  /** T1-T3, G1, G3, N1 on one line (G2 too for a commit message). The term itself is never printed: its line number in terms.txt. */
  pubLine(text: string, n: number, path: string, where = path, message = false) {
    if (!this.pub) return;
    if (this.pending.has(path)) { this.pendingSeen.add(path); return; }
    if (VENDOR.test(path)) return; // third-party code as published upstream: judged for secrets only
    if (text.length > 100_000) text = text.slice(0, 100_000) + " " + text.slice(-100_000);
    const nf = this.notesF;
    if (nf?.terms) for (const t of nf.terms) if (t.re.test(text)) this.hit(where, n, "T1", path, null, `private term #${t.n}`);
    if (nf && nf.lines.size) { const q = squash(text); if (q.length >= 40 && nf.lines.has(q)) this.hit(where, n, "T2", path, null, "a line of the private notes"); }
    for (const _ of text.matchAll(G1)) this.hit(where, n, "G1", path, null);
    if (message && G2.test(text)) this.hit(where, n, "G2", path, null);
    for (const _ of text.matchAll(G3)) this.hit(where, n, "G3", path, null);
    for (const m of text.matchAll(N1)) this.hit(where, n, "N1", path, m[0], "working narrative");
    if (nf?.hashes.size && !OLD_HISTORY_FILE.test(path)) for (const m of text.matchAll(HEX)) if (nf.hashes.has(m[0].slice(0, 7).toLowerCase())) this.hit(where, n, "T3", path, m[0], "a commit of the private history");
  }
  /** P8's list: what may exist in the checked folder (PROGRAM.files entries, or an install's manifest). */
  program: { entries: Entry[]; manifest: Set<string> | null } | null = null;
  /** P1-P8 on a path relative to the checked folder (`/` separators). */
  path(rel: string, where = rel) {
    for (const [id, re] of PATH_RULES) if (re.test(rel)) { this.hit(where, 0, id, rel, null); return; }
    if (P11.test(rel)) { this.hit(where, 0, "P11", rel, null); return; }
    const p = this.program;
    if (p && (p.manifest ? !p.manifest.has(rel) : !covered(rel, p.entries))) this.hit(where, 0, "P8", rel, null);
  }
  private useList(root: string, manifest: boolean) {
    const entries = programList(root);
    let m: Set<string> | null = null;
    if (manifest && existsSync(join(root, MANIFEST_NAME))) { try { m = new Set([MANIFEST_NAME, ...Object.keys(JSON.parse(readFileSync(join(root, MANIFEST_NAME), "utf8")).files ?? {})]); } catch { m = new Set(); } }
    this.program = entries.length || m ? { entries, manifest: m } : null;
  }
  /** R1-R7 on one line. `path` decides the test-file and example exemptions. */
  line(text: string, n: number, path: string, where = path) {
    if (text.length > 100_000) text = text.slice(0, 100_000) + " " + text.slice(-100_000); // minified vendor files: bounded work
    for (const s of SECRET_SHAPES) for (const m of text.matchAll(new RegExp(s.re.source, "g"))) this.hit(where, n, s.id, path, m[0]);
    if (!EXAMPLE.test(path)) { const m = text.match(R5); if (m && !(TEST_FILE.test(path) && /fake/i.test(m[1]))) this.hit(where, n, "R5", path, m[1]); }
    for (const [id, re] of [["R6", R6], ["R8", R8], ["R9", R9]] as const) for (const m of text.matchAll(re)) if (!(TEST_FILE.test(path) && /fake/i.test(m[1]))) this.hit(where, n, id, path, m[1]);
    for (const v of this.values) if (text.includes(v)) this.hit(where, n, "R7", path, v);
    for (const re of this.homes) for (const m of text.matchAll(re)) this.hit(where, n, "R7", path, m[0]);
  }
  text(content: Buffer | string, path: string, where = path, pub = true) {
    const buf = typeof content === "string" ? Buffer.from(content) : content;
    // QJ-06: a NUL byte does not make a file safe (read as text all the same); only a very large one is skipped, and said
    if (buf.length > MAX_TEXT) { this.skipped.push(`${where} (${Math.round(buf.length / 1048576)} MB, over the 20 MB limit) was not searched for secrets`); return; }
    this.files++;
    buf.toString("utf8").split(/\r?\n/).forEach((l, i) => { this.line(l, i + 1, path, where); if (pub) this.pubLine(l, i + 1, path, where); });
  }
  /** A commit message (commit-msg hook): `#` lines and everything below git's scissors line are not part of it. */
  message(text: string) {
    const lines = text.split(/\r?\n/), cut = lines.findIndex((l) => /^# -+ >8 -+$/.test(l));
    (cut >= 0 ? lines.slice(0, cut) : lines).forEach((l, i) => { if (l.startsWith("#")) return; this.line(l, i + 1, "(commit message)"); this.pubLine(l, i + 1, "(commit message)", "(commit message)", true); });
    this.files++;
  }
  /** Push mode: H1 (a pushed tip that descends from the old history, to a remote that is not its home) and T1 on each
   *  pushed commit's author and committer e-mail. */
  pushed(tip: string, remoteUrl: string | undefined, revs: string[]) {
    const { roots, homes } = oldHistory(process.env.APAD_TEST_OLD_HISTORY || undefined), repo = remoteRepo(remoteUrl ?? "");
    if (!homes.includes(repo)) for (const r of roots) {
      if (!git(this.dir, ["cat-file", "-e", `${r}^{commit}`]).ok) continue; // absent from this clone: not its history
      if (git(this.dir, ["merge-base", "--is-ancestor", r, tip]).ok) { this.hit(`push to ${repo || "a remote that is not on GitHub"}`, 0, "H1", "(push)", null, "the private history may only go to its own repository"); break; }
    }
    const nf = this.notesF; if (!nf?.terms || !this.pub) return;
    const r = git(this.dir, ["log", "--format=%H %ae %ce", ...revs]); if (!r.ok) return;
    for (const l of r.out.split("\n").filter(Boolean)) { const [h, ...mails] = l.split(" "); for (const m of mails) for (const t of nf.terms) if (t.re.test(m)) this.hit(`${h.slice(0, 8)} (author e-mail)`, 0, "T1", "(commit)", null, `private term #${t.n}`); }
  }

  tracked() {
    this.useList(this.dir, false);
    const r = git(this.dir, ["ls-files", "-z", "-s"]);
    if (!r.ok) { this.notes.push("--tracked: not a git checkout — nothing tracked to check"); return; }
    for (const e of r.out.split("\0").filter(Boolean)) {
      const [meta, rel] = e.split("\t"); if (!rel) continue;
      this.path(rel);
      if (meta.startsWith("160000")) continue; // a submodule (the playbook): checked by its own hook
      let buf: Buffer; try { buf = readFileSync(join(this.dir, rel)); } catch { continue; }
      this.text(buf, rel);
    }
  }
  staged() {
    this.useList(this.dir, false);
    const r = git(this.dir, ["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR", "--no-renames"]);
    if (!r.ok) { this.notes.push("--staged: not a git checkout"); return; }
    for (const rel of r.out.split("\0").filter(Boolean)) {
      this.path(rel);
      const ls = git(this.dir, ["ls-files", "-s", "--", rel]).out;
      if (ls.startsWith("160000")) continue;
      const b = Bun.spawnSync(["git", "-C", this.dir, "show", `:${rel}`], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
      if (b.exitCode === 0) this.text(b.stdout as Buffer, rel, rel, false);
    }
    // D101: the public-grade rules judge what this commit adds (an old line elsewhere in the file never blocks it)
    const d = git(this.dir, ["diff", "--cached", "--no-color", "--no-ext-diff", "--no-textconv", "--text", "--no-renames", "-U0", "--diff-filter=ACMR", "--ignore-submodules=all"]);
    const pending = this.pending; this.pending = new Set(); // added lines are judged whatever the pending list says
    if (d.ok) this.addedLines(d.out, (l, n, path) => this.pubLine(l, n, path));
    this.pending = pending;
  }
  private addedLines(diff: string, each: (line: string, n: number, path: string) => void, onPath?: (path: string) => void) {
    let path: string | null = null, n = 0;
    for (const l of diff.split("\n")) {
      if (l.startsWith("+++ ")) { path = l === "+++ /dev/null" ? null : l.slice(6); if (path && onPath) onPath(path); continue; }
      if (l.startsWith("@@")) { n = Number(l.match(/\+(\d+)/)?.[1] ?? 0); continue; }
      if (path && l.startsWith("+")) { each(l.slice(1).replace(/\r$/, ""), n, path); n++; }
    }
  }
  range(spec: string) {
    const [a, b0] = spec.includes("..") ? spec.split(/\.\.\.?/) : ["", spec];
    const b = b0 || "HEAD";
    const valid = (x: string) => !!x && !/^0+$/.test(x) && git(this.dir, ["rev-parse", "--verify", "--quiet", `${x}^{commit}`]).ok;
    let revs: string[];
    if (valid(a) && valid(b)) revs = [`${a}..${b}`];
    else { this.notes.push(`--range ${spec}: no usable start (new branch or rewritten history) — every tracked file plus the last 50 commits`); this.tracked(); revs = ["-50", valid(b) ? b : "HEAD"]; }
    this.program = null; // P8 judges today's tree (--tracked); older commits may predate today's list
    const r = git(this.dir, ["log", "--no-color", "--no-ext-diff", "--no-textconv", "--text", "--no-renames", "-U0", "-p", "--diff-merges=first-parent", "--format=%x01%H%n%B%x02", ...revs]);
    if (!r.ok) { this.notes.push(`--range ${spec}: git log failed`); this.findings.push({ where: `range ${spec}`, line: 0, rule: "unreadable" }); return; }
    this.lastRevs = revs;
    for (const chunk of r.out.split("\x01").filter(Boolean)) {
      const nl = chunk.indexOf("\n"), sh = chunk.slice(0, nl).slice(0, 8), end = chunk.indexOf("\x02");
      chunk.slice(nl + 1, end).split(/\r?\n/).forEach((l, i) => { this.line(l, i + 1, "(commit message)", `${sh} (commit message)`); this.pubLine(l, i + 1, "(commit message)", `${sh} (commit message)`, true); });
      const pending = this.pending; this.pending = new Set(); // added lines are judged whatever the pending list says
      this.addedLines(chunk.slice(end + 1), (l, n, path) => { this.line(l, n, path, `${sh} ${path}`); this.pubLine(l, n, path, `${sh} ${path}`); }, (path) => this.path(path, `${sh} ${path}`));
      this.pending = pending;
      this.files++;
    }
  }
  /** A folder's program part: PERSONAL/, runtime/ (the binaries, E1) and .git/ are never part of it. */
  tree(root: string) {
    this.useList(root, true);
    const walk = (d: string) => {
      let names: string[] = []; try { names = readdirSync(d); } catch { return; }
      for (const n of names) {
        const p = join(d, n), rel = relative(root, p).split(sep).join("/");
        if (/^(personal|runtime|\.git)$/i.test(rel) || (n === ".git" && d !== root)) continue; // a nested repository's .git (the playbook) too
        let st; try { st = statSync(p); } catch { continue; }
        if (st.isDirectory()) { if (n !== ".git") walk(p); continue; }
        this.path(rel);
        try { this.text(readFileSync(p), rel); } catch {}
      }
    };
    walk(root);
  }
  notes: string[] = [];
  skipped: string[] = [];
  lastRevs: string[] = [];
}
/** tools/public-grade-pending.txt of a folder (optional): the files whose existing lines are exempt from the wording rules. */
export function loadPending(dir: string): Set<string> {
  const s = new Set<string>(); let t = ""; try { t = readFileSync(join(dir, "tools", "public-grade-pending.txt"), "utf8"); } catch { return s; }
  for (const l of t.split(/\r?\n/)) { const p = l.trim(); if (p && !p.startsWith("#")) s.add(p); }
  return s;
}

if (import.meta.main) {
  const a = process.argv.slice(2);
  const opt = (k: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const dir = resolve(opt("-C") ?? (git(process.cwd(), ["rev-parse", "--show-toplevel"]).out.trim() || process.cwd()));
  const push = a.includes("--push"), strict = a.includes("--require-terms"), verbose = a.includes("-v");
  const s = new Scanner(dir, localValues(dir, push));
  const nd = findNotes(dir, opt("--notes") !== undefined ? resolve(opt("--notes")!) : undefined);
  s.notesF = nd ? loadNotes(nd) : null;
  if (!strict) s.pending = loadPending(dir);
  const pre: Finding[] = [];
  if (!nd) { s.notes.push("no private notes folder found: T1 and T2 skipped (generic rules only)"); if (strict) pre.push({ where: "(notes)", line: 0, rule: "T1", label: "--require-terms: no private notes folder" }); }
  else if (!s.notesF!.terms) { s.notes.push(`no terms.txt in the private notes folder: T1 skipped`); if (strict) pre.push({ where: "(notes)", line: 0, rule: "T1", label: "--require-terms: the notes folder has no terms.txt" }); }
  const modes: string[] = [];
  if (a.includes("--tracked")) { modes.push("tracked"); s.tracked(); }
  if (a.includes("--staged")) { modes.push("staged"); s.staged(); }
  if (opt("--range") !== undefined) { modes.push("range"); s.range(opt("--range")!); }
  if (opt("--message")) { modes.push("message"); let t = ""; try { t = readFileSync(opt("--message")!, "utf8"); } catch { pre.push({ where: "(commit message)", line: 0, rule: "unreadable" }); } s.message(t); }
  if (opt("--tree")) {
    modes.push("tree"); const root = resolve(opt("--tree")!);
    const keep = s.pending; s.pub = opt("--notes") !== undefined || strict; if (!strict) s.pending = loadPending(root);
    s.tree(root); s.pub = true; s.pending = keep;
  }
  if (!modes.length) { console.log("usage: bun tools/leak-check.ts [-C DIR] [--tracked] [--staged] [--range A..B] [--tree DIR] [--message FILE] [--push [--remote-url URL]] [--notes DIR] [--require-terms] [-v]"); process.exit(2); }
  if (push) {
    const e = git(dir, ["config", "user.email"]).out.trim();
    // E1 refuses on the maintainer's machines (a notes folder found); elsewhere (a contributor, a user's own playbook) it warns
    if (!E1.test(e) && nd) pre.push({ where: "(git config user.email)", line: 0, rule: "E1", label: "not a no-reply address: it would be published with every commit" });
    else if (e && !E1.test(e)) console.log("leak-check: warning — your git author e-mail is not a noreply address; it is published with every commit you push");
    const spec = opt("--range") ?? "HEAD", tip = spec.includes("..") ? spec.split(/\.\.\.?/)[1] || "HEAD" : spec;
    if (git(dir, ["rev-parse", "--verify", "--quiet", `${tip}^{commit}`]).ok) {
      const revs = s.lastRevs.length ? s.lastRevs : [tip];
      s.pushed(tip, opt("--remote-url"), revs);
      // E2: the addresses stamped on the pushed commits themselves (made on any computer, by any tool), not only this
      // clone's setting. A commit whose author is a no-reply address and whose committer is not is a slip: refused
      // everywhere; any other address that is not a no-reply one is refused where E1 refuses and warned about elsewhere
      const lg = git(dir, ["log", "--format=%H %ae %ce", ...revs, "--not", "--remotes"]); // already published: nothing to refuse any more
      for (const l of lg.ok ? lg.out.split("\n").filter(Boolean) : []) {
        const [h, ae, ce] = l.split(" ");
        for (const [who, m] of [["author", ae], ["committer", ce]] as const) {
          if (!m || E1.test(m)) continue;
          if (nd || (who === "committer" && E1.test(ae ?? ""))) pre.push({ where: `${h.slice(0, 8)} (${who} e-mail)`, line: 0, rule: "E2", label: "not a no-reply address: it would be published with this commit (rewrite it before pushing)" });
          else console.log(`leak-check: warning — commit ${h.slice(0, 8)} carries a ${who} e-mail that is not a noreply address; it is published with it`);
        }
      }
    }
  }
  s.findings.unshift(...pre);
  if (verbose) for (const n of s.notes) console.log(`leak-check: ${n}`);
  if (s.pendingSeen.size) console.log(`leak-check: note — ${s.pendingSeen.size} file(s) listed in tools/public-grade-pending.txt were judged for secrets only (their existing lines are exempt from the wording rules)`);
  for (const n of s.skipped) console.log(`leak-check: note — ${n}`); // always shown: a skipped file is never a silent pass
  const seen = new Set<string>();
  for (const f of s.findings) { const l = `${f.where}${f.line ? `:${f.line}` : ""} ${f.rule} (${f.label ?? "value hidden"})`; if (!seen.has(l)) { seen.add(l); console.log(l); } }
  if (s.findings.length) {
    console.log(`leak-check: FAIL — ${seen.size} finding(s) (${modes.join(", ")}); rules: docs/SPEC.md D60, D101`);
    if (s.findings.some((f) => /^(P11|T[123]|G[123]|N1)$/.test(f.rule))) console.log(`leak-check: ${PUBLIC_HINT}`);
    if (CI && s.findings.some((f) => /^R\d/.test(f.rule))) console.log("A secret reached GitHub. Replace it now in APAD menu → Sign-in & secrets.");
    process.exit(1);
  }
  console.log(`leak-check: PASS — ${s.files} file(s) / commit(s) checked (${modes.join(", ")})`);
}
