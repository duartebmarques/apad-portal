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

/** `text` with every given value (4+ characters) and every secret shape replaced by "…".
 *  A login link keeps its `?token=` (also shorter tokens): `?token=…`. */
export function redact(text: string, values: (string | null | undefined)[] = []): string {
  let t = String(text);
  // longest first, so a value that contains another is hidden whole
  for (const v of [...new Set(values.filter((x): x is string => !!x && x.length >= 4))].sort((a, b) => b.length - a.length)) t = t.split(v).join("…");
  for (const s of SECRET_SHAPES) t = t.replace(s.re, (m) => (s.id === "R4" ? m.replace(/token=.*$/, "token=…") : "…"));
  return t.replace(/([?&#]token=)(?!…)[^\s&"']+/g, "$1…");
}

/** A user name and password inside an address (`https://user:pass@host`) never reach a log or a page. */
export const maskUrls = (t: string) => String(t).replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/]+@/gi, "$1…@"); // up to the last `@` before the path: a password may hold one
// ---- text of a log that a person reads: there a secret has no fixed shape, only a name beside it ----
const SEP = String.raw`(\\*["'${"`"}]?[ \t]*(?:=>|[:=]|%3D)[ \t]*)`; // also after a closing quote: "token": "x", {\"token\":\"x\"}
const VALUE = (bare: string) => String.raw`((\\+["'${"`"}])(?:(?!\4)[^\n])*|(["'${"`"}])(?:\\.|(?!\5)[^\\\n])*|${bare})`;
const WORD = "[\\w.-]{0,64}(?:password|passwd|passphrase|secret|token|credentials?|(?:api|access|private|signing|secret)[ _-]?key)(?:[_-]\\w{0,40}|\\d{1,4})?";
const HEADER = new RegExp(`\\b((?:proxy-)?authorization|(?:set-)?cookie)${SEP}${VALUE("[^\\n]+")}`, "gi"); // its whole value: a scheme and what follows, several cookies
const NAMED = new RegExp(`(${WORD})${SEP}${VALUE("\\S+")}`, "gi");
const ENV = new RegExp(`\\b([A-Z][A-Z0-9_]{0,64}_(?:KEY|PASS|PWD|AUTH))${SEP}${VALUE("\\S+")}`, "g");
const FLAG = new RegExp(`(--?${WORD})([ \\t]+)${VALUE("\\S+")}`, "gi");
/** words of a sentence about a secret ("token: not set"), which are not its value */
const PLAIN = /^(?:null|undefined|true|false|none|empty|unknown|no|not|is|was|has|must|cannot|could|too|missing|expected|required|invalid|denied|permission)$/i;
const hideValue = (all: string, name: string, sep: string, value: string, escaped?: string, quote?: string): string => {
  const q = escaped ?? quote ?? "", v = value.slice(q.length);
  if (/^…(?:[&\s]|$)/.test(v) || (v.length < 3 && !/[a-z0-9]/i.test(v)) || (!q && PLAIN.test(v.split(/\s/)[0].replace(/[.,;:!)]+$/, "")))) return all;
  return `${name}${sep}${q}…`;
};
/** The one way text of a log reaches a person (a dialog, a notification, a note in the portal): the known secret
 *  `values`, the secret shapes, and whatever is named or marked as a secret: `password=`, `"token": "…"`, `NAME_KEY=`,
 *  `Bearer …`, a login link, `user:pw@`. In doubt it hides too much; a plain sentence about a token stays readable. */
export function maskShown(text: string, values: (string | null | undefined)[] = []): string {
  return maskUrls(redact(text, values))
    .replace(/(\b[a-z][a-z0-9+.-]{0,30}:\/\/)[^\s@/:]*:(?!\d+\/)[^\s@]*@/gi, "$1…@") // a password with a `/` in it
    .replace(/(^|[\s"'`(=<,])[^\s:@/"'`(=<,]+:[^\s@/]+@(?=[a-z[]|\d{1,3}(?:\.\d{1,3}){3})/gim, "$1…@") // user:pw@host without a scheme
    .replace(/sk-ant-[\w-]+|\bsk-[\w-]{20,}|\b(?:gh[pousr]_|github_pat_)\w+/g, "…")
    .replace(/([?&#](?:code|state|key|sig|signature|auth|session|ticket|otp)=)[^\s&"']+/gi, "$1…")
    .replace(HEADER, hideValue).replace(NAMED, hideValue).replace(ENV, hideValue).replace(FLAG, hideValue)
    .replace(/\b(bearer:?[ \t]+)([^\s"'`,]+)/gi, (all, b, v) => (/^(?:[a-z]{1,7}|auth[a-z]*|…)[.:;)]*$/i.test(v) ? all : `${b}…`));
}

/** What a start that failed says about itself in its log: the server's own reason (its last FAIL line), else the error a
 *  crash printed, else the last line (not when `others` write to that log too). One line, secrets masked; "" = it said nothing. */
export function startReason(log: string, others = false, values: (string | null | undefined)[] = []): string {
  const lines = String(log).replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = (re: RegExp) => lines.filter((l) => re.test(l)).pop();
  const own = last(/FAIL —/)?.replace(/^.*?FAIL — /, "").replace(/ — fix the file, or run .*$/, "");
  const line = own ?? last(/^(?:error|panic|[A-Z]\w*Error)\b[^:]*:/) ?? (others ? [] : lines).filter((l) => !/^(?:at |\d+ \||\^|Bun v\d)/.test(l)).pop() ?? "";
  const safe = maskShown(line, values);
  return safe.length > 300 ? `${safe.slice(0, 299)}…` : safe;
}
/** The last 4 characters of a secret, shown only when it has 12 or more (a shorter one would be shown nearly whole); else "". */
export const tail4 = (v: string | null | undefined) => (v && v.length >= 12 ? v.slice(-4) : "");
