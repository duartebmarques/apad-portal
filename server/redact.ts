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
/** What a start that failed says about itself in its log: the server's own reason (its last FAIL line), else the error a
 *  crash printed, else the last line (not when `others` write to that log too). One line, secrets masked; "" = it said nothing. */
export function startReason(log: string, others = false): string {
  const lines = String(log).replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = (re: RegExp) => lines.filter((l) => re.test(l)).pop();
  const own = last(/FAIL —/)?.replace(/^.*?FAIL — /, "").replace(/ — fix the file, or run .*$/, "");
  const line = own ?? last(/^(?:error|panic|[A-Z]\w*Error)\b[^:]*:/) ?? (others ? [] : lines).filter((l) => !/^(?:at |\d+ \||\^|Bun v\d)/.test(l)).pop() ?? "";
  const safe = maskUrls(redact(line)).replace(/\btoken=[^\s&"']+/g, "token=…");
  return safe.length > 300 ? `${safe.slice(0, 299)}…` : safe;
}
/** The last 4 characters of a secret, shown only when it has 12 or more (a shorter one would be shown nearly whole); else "". */
export const tail4 = (v: string | null | undefined) => (v && v.length >= 12 ? v.slice(-4) : "");
