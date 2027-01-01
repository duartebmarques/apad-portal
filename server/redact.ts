// One definition of what a secret looks like (SPEC D60): the server's log/API redaction and
// tools/leak-check.ts use the same shapes. No imports: the leak check and the git hooks load it on their own.

/** Shapes of real credentials. Test fakes are shorter than R1's 40 characters on purpose. */
export const SECRET_SHAPES: { id: string; what: string; re: RegExp }[] = [
  { id: "R1", what: "Anthropic key or token", re: /sk-ant-(?:api|oat|admin|sid)\d{2}-[A-Za-z0-9_-]{40,}/g },
  { id: "R2", what: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{70,}\b/g },
  // QJ-06: also "ENCRYPTED PRIVATE KEY" and PGP's "PGP PRIVATE KEY BLOCK"
  { id: "R3", what: "private key", re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g },
  // QJ-06: also after `#token=` and URL-encoded (`%3Ftoken=`, `%26token=`, a link inside another link)
  { id: "R4", what: "login link with its token", re: /(?:[?&#]|%3[Ff]|%26)token=[A-Za-z0-9_-]{32,}/g },
];

// ---- keys in a project's history (D132, D134) ----
// The playbook's bin/gate, which must work without APAD, has the same rules in awk: its tests/gate-samples.json goes
// through both (tools/project-gate-test.ts).
/** Files that hold a key by their name. */
export const KEY_FILES = /(^|\/)([^/]*\.env|\.env\.(?!(example|sample|template)$)[^/]+|\.envrc|\.git-credentials|[^/]+\.(pem|key|p12)|id_(rsa|dsa|ecdsa|ed25519)|credentials\.json)$/i;
/** `.npmrc` and `.netrc` hold more than keys: only with one in them. */
export const TOKEN_FILES = /(^|\/)\.(npmrc|netrc)$/i, TOKEN_LINE = /(_authToken|_auth|_password)\s*=\s*[^\s$]|\bpassword\s+\S/i;
/** Keys by their form, beside SECRET_SHAPES: OpenAI, Stripe, AWS, Google, Slack, GitLab. */
const KEY_SHAPES = /\bsk-(?:[A-Za-z0-9]{32,}|(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,})|\b[sr]k_live_[A-Za-z0-9]{16,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[A-Za-z0-9_-]{35}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bglpat-[A-Za-z0-9_-]{20,}/;
/** An address with a password in it: not a placeholder, this computer or an example; a known default, or the user name
 *  again, is none only at a host whose name has no dot (a container, a local network). */
const LOGIN = /\b[a-z][a-z0-9+.-]{0,20}:\/\/([^\s\/:@"'`<>]{0,100}):([^\s\/@"'`<>]{1,200})@([^\s\/:"'`<>]{1,200})/gi, SHOWN = /^(pass(word|wd)?|pwd|secret|token|changeme|example|your.*|x+|\*+|\.+|[$%{[(].*)$/i, COMMON = /^(root|guest|postgres|test)$/i, NOWHERE = /^(localhost|127\.\d+\.\d+\.\d+|\[.*|(.*\.)?example\.(com|org|net))$/i;
/** Where a piece of text stands in its line. */
export interface Range { from: number; to: number }
function* logins(t: string): Generator<Range> { for (const m of t.matchAll(LOGIN)) if (!SHOWN.test(m[2]) && !NOWHERE.test(m[3]) && (m[3].includes(".") || (m[1].toLowerCase() !== m[2].toLowerCase() && !COMMON.test(m[2])))) { const from = m.index! + m[0].indexOf("://") + 4 + m[1].length; yield { from, to: from + m[2].length }; } }
const hasLogin = (t: string) => !logins(t).next().done;
/** A value given to a password, secret, key or token, quoted (in YAML and settings files also not), that looks like one:
 *  8 or more characters with letters and digits, but no name of words, placeholder, rule for a form or hash method. In SQL
 *  also `PASSWORD '…'`. Not in tests, examples, texts and lock files (whole parts of the path). */
const ASSIGN = /(?:password|passwd|pwd|secret(?:[_-]?key(?:[_-]?base)?)?|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)["'`]?\]?[ \t]*(?::=|=>|=|:)[ \t]*|(?:password|identified)(?:[ \t]+by)?[ \t]+/gi;
const NO_ASSIGN = /(^|[^a-z])(tests?|testing|testdata|conftest|specs?|fixtures?|mocks?|examples?|samples?)([^a-z]|$)|\.(md|txt|lock)$|[.-]lock\./i, NO_ASSIGN_CAMEL = /[a-z0-9](Test|Spec|Mock|Fixture|Example|Sample)s?([^a-z]|$)/;
const PLAIN_FILE = /\.(ya?ml|ini|cfg|conf|properties|env)$|(^|\/)\.env/i, UNREAL = /example|change[-_]?me|^your|xxx|dummy|placeholder|sample|fake|^django-insecure-|^(test|demo|pass|secret)[a-z]*[^a-z]*$/i;
const NAME = /^[a-z][A-Za-z]*:|^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$|^[a-z]+([A-Z][a-z]*)*[0-9]*([._/-]([a-z]+([A-Z][a-z]*)*[0-9]*|[0-9]+))+$/, METHOD = /^(argon2|bcrypt|scrypt|pbkdf2|sha[-_]?[0-9]|md5|hmac|aes[-_]?[0-9]|rsa[-_]?[0-9])/i;
/** `signs`: the secret key of a web framework is made of any signs. */
const looksReal = (v: string, quoted: boolean, signs: boolean) => v.length >= 8 && /[A-Za-z]/.test(v) && /[0-9]/.test(v) && !(signs && v.length >= 32 ? /[ \t\\]|:\/\/|[$#]\{|\{\{|^</ : /[ \t<>{}()\[\]\\|]|:\/\/|^[$%@#&*/.]/).test(v) && !UNREAL.test(v) && !NAME.test(v)
  && !(/^[a-z]+([A-Z][a-z]*)+[0-9]*$/.test(v) && /password|secret|key|token/i.test(v)) && !METHOD.test(v) && (quoted || !/^[a-z0-9]+([-./_][a-z0-9]+)+$/.test(v));
function* assigned(line: string, plain: boolean): Generator<Range> {
  if (line.length >= 2000) return;
  for (const m of line.matchAll(ASSIGN)) {
    const at = m.index! + m[0].length, rest = line.slice(at), q = rest[0], signs = /^secret[_-]?key/i.test(m[0]); if (!/[=:]/.test(m[0]) && q !== "'") continue;
    if (q === '"' || q === "'" || q === "`") { const end = rest.indexOf(q, 1); if (end > 0 && looksReal(rest.slice(1, end), true, signs)) yield { from: at + 1, to: at + end }; }
    else if (plain) { const v = rest.replace(/[ \t]+#.*/, "").replace(/[ \t\r]+$/, ""); if (looksReal(v, false, signs)) yield { from: at, to: at + v.length }; }
  }
}
const hasAssigned = (line: string, plain: boolean) => !assigned(line, plain).next().done;
/** Does a file's text hold a key that SECRET_SHAPES does not know? */
export const holdsKey = (text: string, path = "") => KEY_SHAPES.test(text) || hasLogin(text) || (!NO_ASSIGN.test(path) && !NO_ASSIGN_CAMEL.test(path) && text.search(ASSIGN) >= 0 && text.split("\n").some((l) => hasAssigned(l, PLAIN_FILE.test(path)))) || (TOKEN_FILES.test(path) && TOKEN_LINE.test(text));

/** More keys of a fixed form, for what others can read (outgoing.ts) alone: npm, Hugging Face, a signed login (JWT), age;
 *  and the marks that begin a private key beside SECRET_SHAPES' own: SSH2, PuTTY's file and the part of it that is private.
 *  `holdsKey` does not know them, as it decides like the playbook's bin/gate. */
const MORE_SHAPES = /\bnpm_[A-Za-z0-9]{36,}|\bhf_[A-Za-z0-9]{30,}|\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|\bAGE-SECRET-KEY-(?:PQ-)?1[A-Z0-9]{30,}|---- BEGIN SSH2 (?:[A-Z0-9]+ )*PRIVATE KEY ----|\bPuTTY-User-Key-File-\d+:|\bPrivate-Lines:(?=\s*\d)/;
/** Like KEY_FILES and for the same reader alone: PuTTY's private key. */
export const MORE_KEY_FILES = /\.ppk$/i;
/** `Authorization: Basic` and its value: a user name and a password, only written another way. */
const BASIC = /\bauthorization["'`]?[ \t]*[:=][ \t]*["'`]?basic[ \t]+([A-Za-z0-9+\/_-]{8,}={0,2})/gi;
/** The secret half of an AWS key: 40 signs without a form of their own, so only with its name beside it. AWS's own example is none. */
const AWS_SECRET = /secret[_-]?access[_-]?key["'`\\\]]{0,4}[ \t]*(?::=|=>|[=:>]|(?=[ \t"'`]))[ \t]*["'`\\]{0,3}([A-Za-z0-9\/+]{40})(?![A-Za-z0-9\/+=])/gi, realAws = (v: string) => /[a-z]/.test(v) && /[A-Z]/.test(v) && !/EXAMPLEKEY$/.test(v);
const realBasic = (v: string) => { const t = Buffer.from(v, "base64").toString("latin1"), at = t.indexOf(":"); return at >= 0 && /^[\x20-\x7e\xa0-\xff]+$/.test(t) ? !SHOWN.test(t.slice(at + 1)) : v.length >= 16 && /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v); };
/** A key beside a `_` is one too: `see_ghp_…_old.md`. */
const beside = (re: RegExp) => new RegExp(re.source.replace(/\\b(?=\||$)/g, "(?![A-Za-z0-9])").replace(/\\b/g, "(?<![A-Za-z0-9])"), "g");
const FORMS = [KEY_SHAPES, MORE_SHAPES].map(beside), SHAPES = SECRET_SHAPES.map((s) => ({ id: s.id, re: beside(s.re) }));

/** Where the keys stand in one line, by SECRET_SHAPES, the rules of `holdsKey` and the forms above: for whoever hides them there. */
export function keyRanges(line: string, path = ""): Range[] {
  const out: Range[] = [];
  for (const s of SHAPES) for (const m of line.matchAll(s.re)) out.push({ from: m.index! + (s.id === "R4" ? m[0].indexOf("token=") + 6 : 0), to: m.index! + m[0].length });
  for (const re of FORMS) for (const m of line.matchAll(re)) out.push({ from: m.index!, to: m.index! + m[0].length });
  for (const m of line.matchAll(BASIC)) if (realBasic(m[1])) out.push({ from: m.index! + m[0].length - m[1].length, to: m.index! + m[0].length });
  for (const m of line.matchAll(AWS_SECRET)) if (realAws(m[1])) out.push({ from: m.index! + m[0].length - m[1].length, to: m.index! + m[0].length });
  out.push(...logins(line)); if (!NO_ASSIGN.test(path) && !NO_ASSIGN_CAMEL.test(path)) out.push(...assigned(line, PLAIN_FILE.test(path)));
  return out;
}

/** A private key's first line, hidden: its mark stays, so whoever shows the log later still knows that a key follows. */
const PEM_CUT = "-----BEGIN …-----";

/** `text` with every given value (4+ characters) and every secret shape replaced by "…".
 *  A login link keeps its `?token=` (also shorter tokens): `?token=…`. */
export function redact(text: string, values: (string | null | undefined)[] = []): string {
  let t = String(text);
  // longest first, so a value that contains another is hidden whole
  for (const v of [...new Set(values.filter((x): x is string => !!x && x.length >= 4))].sort((a, b) => b.length - a.length)) t = t.split(v).join("…");
  for (const s of SECRET_SHAPES) t = t.replace(s.re, (m) => (s.id === "R4" ? m.replace(/token=.*$/, "token=…") : s.id === "R3" ? PEM_CUT : "…"));
  return t.replace(/([?&#]token=)(?!…)[^\s&"']+/g, "$1…");
}

/** A user name and password inside an address (`https://user:pass@host`) never reach a log or a page. */
export const maskUrls = (t: string) => String(t).replace(/(:\/\/)[^\s/]+@/g, "$1…@"); // up to the last `@` before the path: a password may hold one

// ---- text of a log that a person reads (SPEC D130) ----
// There a secret has no fixed shape, only a name beside it. Decided:
//  - in doubt it hides too much: a word after a key name goes even when it is an ordinary word ("password: at least 32"
//    loses "at", "unknown key: colour" loses "colour"). Only the words of PLAIN and one or two signs stay.
//  - this is for what a person might show someone else; the log file itself stays as it was written.
// The cost grows with the length of the text and never faster, whatever the text is:
//  - a line is cut to MAX_LINE first, so no pattern below ever sees more;
//  - a pattern either has only counted repeats before its last part, or its one uncounted run can begin at a single place
//    (after "://", or where no character of the run stands before it), so no text is walked again from every position;
//  - values and `user:pw@` are found by code that only moves forward.
const MAX_LINE = 2000;
const STRONG = "password|passwd|passphrase|secret|token|credentials?|(?:api|access|private|signing|secret)[ _-]?key", ANY = `(?:${STRONG})s?`, MORE = "(?:[_-]\\w{0,40}|\\d{1,4})?";
/** A name and its separator, also after a closing quote ("token": "x", {\"token\":\"x\"}). m[1]: a header, whose whole value goes (a scheme and what follows, several cookies). */
const NAMED = new RegExp(`(?:\\b((?:proxy-)?authorization|(?:set-)?cookie)|${ANY}${MORE}|(?<![a-z0-9])(?:pwd|pass|key)\\d{0,4}|(?<=_)auth)\\\\{0,4}["'\`]?[ \\t]{0,20}(?:=>|:=|={1,3}|:|%3D)`, "gi");
const FLAG = new RegExp(`(?<![\\w-])--?[\\w.-]{0,40}?${ANY}${MORE}(?=[ \\t])()`, "gi"); // --api-token x
const QUERY = /([?&#](?:code|state|key|sig|signature|auth|session|ticket|otp|pwd|pass)=)[^\s&"']+/gi;
const TOKENS = [
  /sk-ant-[\w-]+/g,
  /(?<![A-Za-z0-9])(?:sk-[\w-]{20,}|xox[a-z]-[\w-]{8,}|glpat-[\w-]{8,}|npm_[A-Za-z0-9]{16,}|(?:gh[pousr]_|github_pat_)\w+|AKIA[A-Z0-9]{16})/g,
  /(?<![\w-])eyJ[\w-]{5,}\.[\w-]{2,}(?:\.[\w-]*)?/g, // a JWT
];
const SCHEME = /\b(bearer|basic)(:?[ \t]{1,20})([^\s"'`,]+)/gi;
/** words of a sentence about a secret ("token: not set"), which are not its value */
const PLAIN = /^(?:null|undefined|true|false|none|empty|unknown|no|not|is|was|has|must|cannot|could|too|missing|expected|required|invalid|denied|permission)[.,;:!)]{0,3}(?:\s|$)/i;

/** The value that starts at `s`: quoted, a header's whole line, one of a query, or one word. null = nothing to hide. */
function valueAt(line: string, s: number, whole: boolean, query: boolean): { from: number; to: number } | null {
  const open = /^(?:\\{1,8}["'`]|["'`])/.exec(line.slice(s, s + 9))?.[0] ?? "", from = s + open.length, head = line.slice(from, from + 25);
  if (!head || /^…(?:[&\s"'`\\]|$)/.test(head) || /^[^\sa-z0-9]{1,2}(?:[\s"'`\\]|$)/i.test(head) || (!open && PLAIN.test(head))) return null;
  let to = from;
  if (open.length > 1) to = line.indexOf(open, from);
  else if (open) { while (to < line.length && line[to] !== open) to += line[to] === "\\" ? 2 : 1; }
  else if (whole) to = line.length;
  else { const end = query ? /[&\s"']|%26/g : /\s/g; end.lastIndex = from; to = end.exec(line)?.index ?? line.length; }
  return to === from ? null : { from, to: to < 0 ? line.length : Math.min(to, line.length) };
}
/** Does the name around `i` stand in an address's query (also an encoded one)? */
function inQuery(line: string, i: number): boolean {
  let j = i; while (j > 0 && i - j < 64 && /[\w.-]/.test(line[j - 1])) j--;
  return /[?&#]/.test(line[j - 1] ?? "") || (line[j - 1] === "%" && /^(?:3F|26)/i.test(line.slice(j, j + 2)));
}
interface Next { value: "" | "word" | "line" } // the line before ended with a name and its separator: the value stands on this one
/** `tokens: 1,234` counts them, it names none */
const COUNT = /^\d[\d.,]{0,15}[;)\]}]{0,3}$/;
function hideValues(line: string, names: RegExp, next: Next): string {
  let out = "", at = 0; names.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = names.exec(line));) {
    let s = m.index + m[0].length; while (line[s] === " " || line[s] === "\t") s++;
    if (/[:>=]$/.test(m[0]) && (s >= line.length || /^[|>][+-]?$/.test(line.slice(s, s + 3)))) { next.value = m[1] ? "line" : "word"; break; }
    const v = valueAt(line, s, !!m[1], inQuery(line, m.index));
    if (v && !(/tokens/i.test(m[0]) && COUNT.test(line.slice(v.from, v.to)))) { out += `${line.slice(at, v.from)}…`; at = v.to; }
    names.lastIndex = v ? v.to : s;
  }
  return out + line.slice(at);
}
/** `user:pw@host` in one word, with or without a scheme, also with a `/` in the password after a scheme */
function hideUser(w: string): string {
  let at = w.lastIndexOf("@"); while (at > 0 && !/^(?:[a-z[]|\d{1,3}(?:\.\d{1,3}){3})/i.test(w.slice(at + 1, at + 17))) at = w.lastIndexOf("@", at - 1);
  if (at <= 0) return w;
  const scheme = w.indexOf("://");
  if (scheme >= 0 && scheme < at) {
    const s = scheme + 3, c = w.indexOf(":", s), slash = w.indexOf("/", s);
    return c < 0 || c > at || w[s] === "[" || (slash >= 0 && slash < c) || /^\d{1,5}\//.test(w.slice(c + 1, c + 7)) ? w : `${w.slice(0, s)}…${w.slice(at)}`;
  }
  const slash = w.lastIndexOf("/", at);
  for (let i = 0, user = 0; i < at; i++) {
    if (/["'`(=<,\\]/.test(w[i])) user = i + 1;
    else if (w[i] === ":" && i > user && slash < user) return `${w.slice(0, user)}…${w.slice(at)}`;
  }
  return w;
}
function maskLine(line: string, values: (string | null | undefined)[], next: Next): string {
  if (line.length > MAX_LINE) { // cut between two words where there is one near: half a secret is not recognised
    let i = MAX_LINE; while (i > MAX_LINE - 200 && !/\s/.test(line[i - 1])) i--;
    line = `${line.slice(0, i)}…`;
  }
  let t = redact(line, values);
  if (next.value && t.trim()) {
    const v = valueAt(t, /^[\s>|*-]*/.exec(t)![0].length, next.value === "line", false); next.value = "";
    if (v) t = `${t.slice(0, v.from)}…${t.slice(v.to)}`;
  }
  t = maskUrls(t).replace(/\S+/g, (w) => (w.includes("@") ? hideUser(w) : w));
  for (const re of TOKENS) t = t.replace(re, "…");
  t = hideValues(hideValues(t.replace(QUERY, "$1…"), NAMED, next), FLAG, next);
  t = t.replace(SCHEME, (all, name, gap, v) => ((/^bearer$/i.test(name) ? /^(?:[a-z]{1,7}|auth[a-z]*|…)[.:;)]{0,3}$/i.test(v) : !/[a-z][A-Z]|\d|=$/.test(/^[\w+/-]{6,}={0,2}/.exec(v)?.[0] ?? "")) ? all : `${name}${gap}…`));
  return t.replace(/[\w-]{32,}/g, (r) => (/[a-z]/.test(r) && /[A-Z]/.test(r) && /\d/.test(r) ? "…" : r)); // a random run; a commit id has no capitals
}
/** Keys in their own block: all between BEGIN and END goes; without an END, the rest of the line and what follows as
 *  long as it is only base64. */
function hideBlocks(lines: string[]): string[] {
  const B = "-----BEGIN", E = "-----END", ahead: string[] = []; // the first mark on line i or after it
  for (let i = lines.length - 1; i >= 0; i--) { const b = lines[i].indexOf(B), e = lines[i].indexOf(E); ahead[i] = b < 0 && e < 0 ? ahead[i + 1] ?? "" : e < 0 || (b >= 0 && b < e) ? B : E; }
  let open: "" | "end" | "base64" = "";
  const after = (l: string, e: number) => { const c = l.indexOf("-----", e + E.length); return c < 0 ? l.length : c + 5; };
  return lines.map((l, i) => {
    let out = "", at = 0;
    if (open === "end") { const e = l.indexOf(E); if (e < 0) return "…"; out = "…"; at = after(l, e); open = ""; }
    else if (open) { const t = l.trim(); if (!t) return l; if (/^[\w+/=-]+$/.test(t) || /^(?:Proc-Type|DEK-Info|Version|Comment):/.test(t)) return "…"; open = ""; }
    for (let b: number; (b = l.indexOf(B, at)) >= 0;) {
      out += `${l.slice(at, b)}…`; const e = l.indexOf(E, b);
      if (e < 0) { open = ahead[i + 1] === E ? "end" : "base64"; return out; }
      at = after(l, e);
    }
    return out + l.slice(at);
  });
}
const linesOf = (text: string) => String(text).replace(/\x1b\[[0-9;]{0,20}m/g, "").split(/\r\n|\n|\r/);
function maskLines(lines: string[], values: (string | null | undefined)[]): string[] { const next: Next = { value: "" }; return hideBlocks(lines).map((l) => maskLine(l, values, next)); }
/** The one way text of a log reaches a person (a dialog, a notification, a note in the portal, Show log): the known
 *  secret `values`, the shapes of known tokens and keys, random runs, and whatever a name beside it marks as a secret.
 *  The limit: a bare token with no name is hidden only as a run of 32+ base64url characters with a small letter, a capital
 *  and a digit, so that a path, a commit id and a checksum stay readable (the text is the person's own log, on their computer). */
export const maskShown = (text: string, values: (string | null | undefined)[] = []): string => maskLines(linesOf(text), values).join("\n");
/** The last `n` lines of a log, masked with the lines before them in view (a key may begin there). */
export const shownTail = (log: string, n: number, values: (string | null | undefined)[] = []): string => maskLines(linesOf(log).slice(-(n + 200)), values).slice(-n).join("\n");

/** What a start that failed says about itself in its log, picked the same way for the start dialog, the restart note and
 *  the update note: the server's own reason (its last FAIL line), else the error a crash printed, else the last line.
 *  `own`: what another process wrote there meanwhile, never the reason. One line, masked; "" = it said nothing. */
export function startReason(log: string, values: (string | null | undefined)[] = [], own: string[] = []): string {
  const not = new Set(own.flatMap(linesOf).map((l) => l.trim()));
  const lines = maskLines(linesOf(log).filter((l) => !not.has(l.trim())), values).map((l) => l.trim()).filter((l) => l && l !== "…");
  const last = (re: RegExp) => lines.filter((l) => re.test(l)).pop();
  const fail = last(/FAIL —/)?.replace(/^.*?FAIL — /, "").replace(/ — fix the file, or run .*$/, "");
  const line = fail ?? last(/^(?:error|panic|[A-Z]\w*Error)\b[^:]*:/) ?? lines.filter((l) => !/^(?:at |\d+ \||\^|Bun v\d)/.test(l)).pop() ?? "";
  return line.length > 300 ? `${line.slice(0, 299)}…` : line;
}
/** The last 4 characters of a secret, shown only when it has 12 or more (a shorter one would be shown nearly whole); else "". */
export const tail4 = (v: string | null | undefined) => (v && v.length >= 12 ? v.slice(-4) : "");
