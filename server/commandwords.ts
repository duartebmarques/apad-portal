// The words of a command as the shell that runs it would see them, without running anything: quotes, escapes, `;` `&&` `|`,
// here-documents, `$(…)`, variables set in the command itself or in the environment, loops over a written list. Used by the
// guard of the problem reports (postguard.ts), which judges a command by its words and not by a search in its text. Three
// shells (sh for bash, sh and zsh; ps for PowerShell; bat for Windows' cmd and its .cmd and .bat files) and the string literals of a program (`codeTokens`: Python, JavaScript,
// Ruby, Perl, PHP, near enough). What is known only when it runs stands as GAP in the word. No imports: a hook starts with
// it before every command.
export const GAP = "\u0000";
export interface Cmd {
  words: string[];
  /** assignments in front of the command */ vars: Record<string, string>;
  /** the text of a here-document or here-string */ input?: string;
  /** files read by `<`, and written by `>` */ reads: string[]; writes: string[];
  /** the command whose output it reads */ from?: Cmd;
}
export interface Scope { /** variables: the command's own over the environment */ get: (name: string) => string | undefined; set: (name: string, value: string) => void; /** `$1`, `$2`, `$@` */ args?: string[]; /** which value a written loop takes */ pick?: number; /** the longest written loop met */ loops?: number; depth?: number }
const DEPTH = 8, newCmd = (): Cmd => ({ words: [], vars: {}, reads: [], writes: [] });
/** What a plain `echo` or `printf %s` prints; undefined = not known. */
export function printed(c: Cmd): string | undefined {
  const n = c.words[0]?.replace(/^.*[\\/]/, "").toLowerCase();
  if (n === "echo" || n === "write-output" || n === "write-host") { let i = 1; while (/^-[neE]+$/.test(c.words[i] ?? "")) i++; return c.words.slice(i).join(" "); }
  if (n === "printf") return c.words.length > 2 ? (/^%[sb](\\n)?$/.test(c.words[1]) ? c.words.slice(2).join(" ") : c.words.slice(1).join(" ")) : c.words[1]?.replace(/\\n/g, "\n");
  if (n === "cat" && c.words.length === 1) return c.input ?? (c.from ? printed(c.from) : undefined);
  return undefined;
}

// ---------------- sh ----------------
const KEY = new Set(["if", "then", "elif", "else", "fi", "while", "until", "do", "done", "esac", "!", "{", "}", "time", "coproc", "function"]);
const SETS = new Set(["export", "declare", "typeset", "readonly", "local"]);
export function sh(text: string, s: Scope): Cmd[] {
  const out: Cmd[] = [], n = text.length, depth = s.depth ?? 0; let i = 0;
  if (depth > DEPTH) return out;
  /** The commands inside `$( … )`: parsed up to its bracket; gives what they print where that is plain. */
  const nested = (body: string): string => { const cs = sh(body, { ...s, depth: depth + 1 }); out.push(...cs); return cs.length === 1 ? printed(cs[0])?.replace(/\n+$/, "") ?? GAP : GAP; };
  /** The index after the bracket that closes the one before `from`; quotes inside are stepped over. */
  const closing = (from: number, o = "(", c = ")"): number => {
    let d = 1, k = from;
    for (; k < n; k++) { const ch = text[k];
      if (ch === "\\") k++;
      else if (ch === "'") { const e = text.indexOf("'", k + 1); k = e < 0 ? n : e; }
      else if (ch === '"') { for (k++; k < n && text[k] !== '"'; k++) { if (text[k] === "\\") k++; else if (text[k] === "$" && text[k + 1] === "(") k = closing(k + 2) - 1; } }
      else if (ch === "<" && text[k + 1] === "<" && text[k + 2] !== "<" && o === "(") { // a here-document inside: its text holds any sign
        const m = /^<<-?[ \t]*(['"]?)([\w.-]+)\1[^\n]*\n/.exec(text.slice(k, k + 400)); if (m) { const e = new RegExp(`^[ \\t]*${m[2].replace(/[.]/g, "\\.")}[ \\t]*$`, "m"), rest = text.slice(k + m[0].length), at = e.exec(rest); if (at) k += m[0].length + at.index + at[0].length - 1; }
      }
      else if (ch === o) d++; else if (ch === c && !--d) return k + 1; }
    return n + 1;
  };
  const value = (name: string): string => (/^\d$/.test(name) ? s.args?.[Number(name)] : name === "@" || name === "*" ? s.args?.slice(1).join(" ") : s.get(name)) ?? GAP;
  /** At a `$`: its value, and `i` after it. */
  const dollar = (): string => {
    const c = text[i + 1];
    if (c === "(") { const arith = text[i + 2] === "(", e = closing(i + 2), body = text.slice(i + 2, e - 1); i = e; return arith ? GAP : nested(body); }
    if (c === "{") { const e = closing(i + 2, "{", "}"), body = text.slice(i + 2, e - 1); i = e; const m = /^(\w+|[@*])(?:(:?-|:?=)([\s\S]*))?$/.exec(body); if (!m) return GAP; const v = value(m[1]); return v === GAP && m[2] ? m[3].replace(/^(['"])(.*)\1$/, "$2") : v; }
    const m = /^(?:[A-Za-z_]\w*|[0-9@*#?$!-])/.exec(text.slice(i + 1, i + 200)); if (!m) { i++; return "$"; }
    i += 1 + m[0].length; return value(m[0]);
  };
  const tick = (): string => { let e = i + 1; while (e < n && text[e] !== "`") e += text[e] === "\\" ? 2 : 1; const body = text.slice(i + 1, e).replace(/\\([`\\$])/g, "$1"); i = e + 1; return nested(body); };
  const double = (): string => { let w = ""; i++;
    while (i < n && text[i] !== '"') { const c = text[i];
      if (c === "\\") { if (/["\\$`]/.test(text[i + 1] ?? "")) w += text[i + 1]; else if (text[i + 1] !== "\n") w += text.slice(i, i + 2); i += 2; } else if (c === "$") w += dollar(); else if (c === "`") w += tick(); else { w += c; i++; } }
    i++; return w; };
  const ANSI: Record<string, string> = { n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"' };
  /** One word, or several where a variable without quotes holds spaces; `bare`: how much of its start stood there plainly. */
  const word = (): { parts: string[]; bare: number } => {
    const parts = [""]; let bare = -1; const add = (t: string) => { parts[parts.length - 1] += t; }, quoted = () => { if (bare < 0) bare = parts.length === 1 ? parts[0].length : 0; };
    while (i < n && !/[\s;&|<>()]/.test(text[i])) { const c = text[i];
      if (c === "\\") { quoted(); if (text[i + 1] !== "\n") add(text[i + 1] ?? ""); i += 2; }
      else if (c === "'") { quoted(); const e = text.indexOf("'", i + 1); add(text.slice(i + 1, e < 0 ? n : e)); i = (e < 0 ? n : e) + 1; }
      else if (c === '"') { quoted(); add(double()); }
      else if (c === "$" && text[i + 1] === "'") { quoted(); i += 2; let w = ""; while (i < n && text[i] !== "'") { if (text[i] === "\\") { const h = /^\\x([0-9a-fA-F]{1,2})/.exec(text.slice(i, i + 4)); if (h) { w += String.fromCharCode(parseInt(h[1], 16)); i += h[0].length; } else { w += ANSI[text[i + 1]] ?? text[i + 1] ?? ""; i += 2; } } else w += text[i++]; } i++; add(w); }
      else if (c === "$" && text[i + 1] === '"') { quoted(); i++; add(double()); }
      else if (c === "$" || c === "`") { quoted(); const v = c === "$" ? dollar() : tick(), [a, ...more] = v.split(/\s+/); add(a); parts.push(...more); }
      else if (c === "~" && parts.length === 1 && !parts[0] && /^~(?=[\/\s;&|)]|$)/.test(text.slice(i, i + 2))) { quoted(); add(s.get("HOME") ?? "~"); i++; }
      else { add(c); i++; } }
    return { parts, bare: bare < 0 ? parts[0].length : bare };
  };
  let cmd = newCmd(), docs: { cmd: Cmd; end: string; plain: boolean; tabs: boolean }[] = [];
  const end = (pipe = false) => {
    const c = cmd; cmd = newCmd();
    if (!c.words.length) { for (const [k, v] of Object.entries(c.vars)) s.set(k, v); if (!c.reads.length && !c.writes.length && c.input === undefined) { if (pipe) cmd.from = c.from; return; } }
    if (SETS.has(c.words[0])) for (const w of c.words.slice(1)) { const m = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(w); if (m) s.set(m[1], m[2]); }
    out.push(c); if (pipe) cmd.from = c;
  };
  while (i < n) {
    const c = text[i], two = text.slice(i, i + 2);
    if (c === "\\" && text[i + 1] === "\n") { i += 2; continue; }
    if (c === "\n") {
      i++;
      for (const d of docs) { // the here-documents of the line that ended
        const lines: string[] = [];
        while (i < n) { const e = text.indexOf("\n", i), l = text.slice(i, e < 0 ? n : e); i = e < 0 ? n : e + 1; const t = d.tabs ? l.replace(/^\t+/, "") : l; if (t === d.end) break; lines.push(t); }
        let body = lines.join("\n");
        if (!d.plain) body = body.replace(/\$\(([^()]*)\)|`([^`]*)`|\$\{(\w+)\}|\$([A-Za-z_]\w*)/g, (_m, a, b, v1, v2) => (a !== undefined || b !== undefined ? nested(a ?? b) : s.get(v1 ?? v2) ?? GAP));
        d.cmd.input = body;
      }
      docs = []; end(); continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (c === "#") { const e = text.indexOf("\n", i); i = e < 0 ? n : e; continue; }
    if (two === "&>" || /^\d*[<>]/.test(text.slice(i, i + 4))) {
      const m = /^(?:&>>?|\d*(?:<<<|<<-?|<>|<&|<\(|<|>>|>\||>&|>\(|>))/.exec(text.slice(i, i + 8))!; const op = m[0].replace(/^\d+/, ""); i += m[0].length;
      if (op === "<(" || op === ">(") { const e = closing(i); nested(text.slice(i, e - 1)); i = e; cmd.words.push(GAP); continue; }
      while (/[ \t]/.test(text[i] ?? "")) i++;
      const quotedEnd = /^['"\\]/.test(text[i] ?? ""), w = word().parts.join(" ");
      if (op === "<<" || op === "<<-") docs.push({ cmd, end: w, plain: quotedEnd, tabs: op === "<<-" });
      else if (op === "<<<") cmd.input = w; else if (op === "<" || op === "<>") cmd.reads.push(w); else if (!/^(\d+|-)$/.test(w)) cmd.writes.push(w);
      continue;
    }
    if (two === "&&" || two === "||" || two === ";;") { i += 2; end(); continue; }
    if (c === "|") { i += two === "|&" ? 2 : 1; end(true); continue; }
    if (/[;&()]/.test(c)) { i++; end(); continue; }
    const at = i, { parts, bare } = word(); if (i === at) { i++; continue; }
    const w = parts[0], set = /^([A-Za-z_]\w*)\+?=/.exec(w);
    if (!cmd.words.length && set && set[0].length <= bare) { cmd.vars[set[1]] = parts.join(" ").slice(set[0].length); continue; }
    if (!cmd.words.length && parts.length === 1 && bare === w.length) {
      if (KEY.has(w)) continue;
      if (w === "for" || w === "select") { // the values written there, one at each reading (`pick`)
        const m = /^[ \t]+(\w+)[ \t]+in\b/.exec(text.slice(i, i + 200)); if (!m) continue; i += m[0].length; const vals: string[] = [];
        while (i < n && !/[;\n]/.test(text[i])) { if (/\s/.test(text[i])) { i++; continue; } const b = i; vals.push(...word().parts); if (i === b) i++; }
        s.loops = Math.max(s.loops ?? 0, vals.length); if (vals.length) s.set(m[1], vals[Math.min(s.pick ?? 0, vals.length - 1)]); continue;
      }
    }
    cmd.words.push(...parts.filter((p, k) => p !== "" || (parts.length === 1 && k === 0)));
  }
  end(); return out;
}

// ---------------- PowerShell ----------------
export function ps(text: string, s: Scope): Cmd[] {
  const out: Cmd[] = [], n = text.length, depth = s.depth ?? 0, low = (k: string) => k.toLowerCase(); let i = 0;
  if (depth > DEPTH) return out;
  const get = (name: string) => { const m = /^env:(.*)$/i.exec(name); return (m ? s.get(m[1]) : s.get(`ps:${low(name)}`)) ?? GAP; };
  const nested = (body: string): string => { const cs = ps(body, { ...s, depth: depth + 1 }); out.push(...cs); return cs.length === 1 ? (cs[0].words.length === 1 ? cs[0].words[0] : printed(cs[0]) ?? GAP) : GAP; };
  const quoteEnd = (k: number): number => { const q = text[k]; for (k++; k < n; k++) { if (q === '"' && text[k] === "`") k++; else if (text[k] === q) { if (text[k + 1] === q) k++; else return k + 1; } } return n; };
  const closing = (k: number, o: string, c: string): number => { let d = 1; for (; k < n; k++) { const ch = text[k]; if (ch === "'" || ch === '"') k = quoteEnd(k) - 1; else if (ch === "`") k++; else if (ch === o) d++; else if (ch === c && !--d) return k + 1; } return n + 1; };
  const expand = (t: string) => t.replace(/\$\(([^()]*)\)|\$\{([^}]*)\}|\$((?:env:)?[A-Za-z_]\w*)/g, (_m, a, b, v) => (a !== undefined ? nested(a) : get(b ?? v)));
  const string = (): string => { // at a quote or a here-string
    const here = /^@(['"])[ \t]*\r?\n/.exec(text.slice(i, i + 20));
    if (here) { const e = new RegExp(`\\r?\\n${here[1]}@`).exec(text.slice(i + here[0].length - 1)), from = i + here[0].length, to = e ? from - 1 + e.index : n, body = to < from ? "" : text.slice(from, to); i = e ? to + e[0].length : n; return here[1] === '"' ? expand(body) : body; }
    const q = text[i], e = quoteEnd(i), body = text.slice(i + 1, e - 1); i = e;
    return q === "'" ? body.replace(/''/g, "'") : expand(body.replace(/`\$/g, "\u0001").replace(/""/g, '"').replace(/`([ntr"'`])/g, (_m, c) => ({ n: "\n", t: "\t", r: "\r" })[c as string] ?? c)).replace(/\u0001/g, "$");
  };
  const word = (): string => {
    let w = "";
    while (i < n && !/[\s;|)},]/.test(text[i])) { const c = text[i], two = text.slice(i, i + 2);
      if (c === "'" || c === '"' || /^@['"][ \t]*\r?\n/.test(text.slice(i, i + 20))) w += string();
      else if (c === "`") { if (!/^`\r?\n/.test(text.slice(i, i + 3))) w += text[i + 1] ?? ""; else if (text[i + 1] === "\r") i++; i += 2; }
      else if (two === "$(" || two === "@(" || c === "(") { const from = i + (c === "(" ? 1 : 2), e = closing(from, "(", ")"); w += nested(text.slice(from, e - 1)); i = e; }
      else if (c === "{") { const e = closing(i + 1, "{", "}"); nested(text.slice(i + 1, e - 1)); w += GAP; i = e; }
      else if (c === "$") { const m = /^\$(?:\{([^}]*)\}|((?:env:)?[A-Za-z_]\w*))/i.exec(text.slice(i, i + 200)); if (!m) { w += c; i++; continue; } w += get(m[1] ?? m[2]); i += m[0].length; }
      else if (c === "&" && (two === "&&" || w)) break;
      else { w += c; i++; } }
    return w;
  };
  let cmd = newCmd(), into: string | null = null;
  const end = (pipe = false) => { const c = cmd; cmd = newCmd(); if (into && c.words.length) { if (!pipe) { s.set(into, c.words.length === 1 ? c.words[0] : GAP); s.set(`${into}@`, c.words.length === 1 ? "" : JSON.stringify(c.words)); } } if (!pipe) into = null; if (!c.words.length && !c.writes.length) return; out.push(c); if (pipe) cmd.from = c; };
  while (i < n) {
    const c = text[i], two = text.slice(i, i + 2);
    if (c === "\n" || c === ";" || c === "}" || c === ")" || c === "{") { i++; end(); continue; }
    if (/[\s,]/.test(c)) { i++; continue; }
    if (two === "`\n" || two === "`\r") { i += two === "`\r" ? 3 : 2; continue; }
    if (two === "<#") { const e = text.indexOf("#>", i); i = e < 0 ? n : e + 2; continue; }
    if (c === "#") { const e = text.indexOf("\n", i); i = e < 0 ? n : e; continue; }
    if (two === "&&" || two === "||") { i += 2; end(); continue; }
    if (c === "|") { i++; end(true); continue; }
    if (c === "&" || (c === "." && !cmd.words.length && /\s/.test(text[i + 1] ?? ""))) { i++; if (c === ".") cmd.words.push("."); continue; } // the call operator, dot-sourcing
    const r = /^[\d*]?>>?(?:&\d)?/.exec(text.slice(i, i + 5)); if (r) { i += r[0].length; if (!r[0].includes("&")) { while (/[ \t]/.test(text[i] ?? "")) i++; cmd.writes.push(word()); } continue; }
    if (!cmd.words.length) {
      const set = /^\$((?:env:)?[A-Za-z_]\w*)[ \t]*=(?!=)[ \t]*/i.exec(text.slice(i, i + 200));
      if (set) { i += set[0].length; const env = /^env:(.*)$/i.exec(set[1]); into = env ? env[1] : `ps:${low(set[1])}`;
        if (text.slice(i, i + 2) === "@(") { const e = closing(i + 2, "(", ")"), cs = ps(text.slice(i + 2, e - 1), { ...s, depth: depth + 1 }); i = e; out.push(...cs); s.set(into, GAP); s.set(`${into}@`, JSON.stringify(cs.flatMap((x) => x.words))); into = null; continue; } // a list
        if (text.slice(i, i + 2) === "@{") { const e = closing(i + 2, "{", "}"), body = text.slice(i + 2, e - 1); i = e; for (const m of body.matchAll(/['"]?([A-Za-z][\w-]*)['"]?\s*=\s*(\$[\w:]+|'(?:[^']|'')*'|"[^"]*"|[^\s;'"]+)/g)) s.set(`${into}.${low(m[1])}`, expand(m[2].replace(/^(['"])([\s\S]*)\1$/, "$2"))); s.set(`${into}.`, [...body.matchAll(/['"]?([A-Za-z][\w-]*)['"]?\s*=/g)].map((m) => low(m[1])).join(" ")); into = null; }
        continue; }
    }
    const l = cmd.words.length ? /^[@$]([A-Za-z_]\w*)(?=[\s;|)}]|$)/.exec(text.slice(i, i + 200)) : null, items = l && s.get(`ps:${low(l[1])}@`); // a list given as the command's words
    if (l && items) { i += l[0].length; cmd.words.push(...JSON.parse(items)); continue; }
    if (c === "@") { // a table given as the command's options
      const m = /^@([A-Za-z_]\w*)/.exec(text.slice(i, i + 100)), keys = m && s.get(`ps:${low(m[1])}.`);
      if (m) { i += m[0].length; for (const k of (keys ?? "").split(" ").filter(Boolean)) cmd.words.push(`-${k}`, s.get(`ps:${low(m[1])}.${k}`) ?? GAP); continue; }
      if (two === "@{") { i = closing(i + 2, "{", "}"); cmd.words.push(GAP); continue; }
    }
    const at = i, w = word(); if (i === at) { i++; continue; }
    cmd.words.push(w);
  }
  end(); return out;
}

// ---------------- cmd ----------------
/** `^` takes a sign's meaning away, quotes stay with a word's text until it ends, `%NAME%` (any case) is put in before the rest is
 *  read. A variable set earlier on the same line counts already, as after `call` or in the next line. Brackets only part commands. */
export function bat(all: string, s: Scope): Cmd[] {
  const out: Cmd[] = [], loop = new Map<string, string>(), get = (n: string) => s.get(n.toUpperCase()) ?? s.get(n) ?? GAP; let cmd = newCmd(), filled = 0;
  const fill = (t: string) => t.replace(/%([\w()]+)%|!(\w+)!|%%?([A-Za-z])|%~?([1-9*])|%.+/, (as, a, b, v, n) => { if (++filled > 5000) throw new Error("this command is too large to judge"); return (a ?? b) !== undefined ? get(a ?? b) : v !== undefined ? loop.get(v) ?? as : n === "*" ? s.args?.slice(1).join(" ") ?? GAP : n ? s.args?.[Number(n)] ?? GAP : GAP; });
  const end = (pipe = false) => {
    const c = cmd; cmd = newCmd(); if (!c.words.length) return;
    if (/^set$/i.test(c.words[0])) { const m = /^(?:\/[ap]\s+)?([^=]+)=([\s\S]*)$/i.exec(c.words.slice(1).join(" ")); if (m) s.set(m[1].trim().toUpperCase(), m[2].trim()); }
    else { out.push(c); if (pipe) cmd.from = c; }
  };
  for (let text of all.replace(/\^\r?\n/g, "").split(/\r?\n/)) {
    let i = 0, plain = text.length; // what is left of the text once a value put in has been read: a value is not filled again
    const word = (): string => { let w = "", q = false;
      for (; i < text.length; i++) { const c = text[i];
        if ((c === "%" || c === "!") && text.length - i <= plain) { const m = /^(?:%[\w()]+%|!\w+!|%~\w*[A-Za-z0-9*]|%[^%\s:]+:[^%]*%|%%?[A-Za-z]|%[1-9*])/.exec(text.slice(i, i + 200)), v = m ? fill(m[0]) : ""; if (m && v !== m[0]) { const rest = text.slice(i + m[0].length); plain = rest.length; text = v + rest; i = -1; continue; } }
        if (c === '"') q = !q; else if (!q && /[\s&|<>()]/.test(c)) break; else if (c === "^" && !q) w += text[++i] ?? ""; else w += c; }
      return w; };
    while (i < text.length) {
      const c = text[i];
      if (c === "(" || c === ")") { i++; end(); continue; }
      if (/\s/.test(c) || (c === "@" && !cmd.words.length)) { i++; continue; }
      if (c === "&" || c === "|") { const two = text[i + 1] === c; i += two ? 2 : 1; end(c === "|" && !two); continue; }
      const r = /^\d?(?:>>?|<)(?:&\d)?/.exec(text.slice(i, i + 6)); if (r) { i += r[0].length; if (!r[0].includes("&")) { while (/[ \t]/.test(text[i] ?? "")) i++; (r[0].includes("<") ? cmd.reads : cmd.writes).push(word()); } continue; }
      if (!cmd.words.length) {
        const rest = text.slice(i, i + 2000); if (/^(?:rem\b|:)/i.test(rest)) break;
        const m = /^else\b|^if\s+(?:\/i\s+)?(?:not\s+)?(?:(?:exist|defined|errorlevel)\s+(?:"[^"]*"|\S+)|(?:"[^"]*"|[^\s"=]+)(?:\s*==\s*|\s+(?:equ|neq|lss|leq|gtr|geq)\s+)(?:"[^"]*"|\S+))/i.exec(rest); if (m) { i += m[0].length; continue; }
        const f = /^for\s+(?:\/\w+\s+(?:"[^"]*"\s+)?)*%%?([A-Za-z])\s+in\s*\(([^)]*)\)\s*do\b/i.exec(rest); if (f) { const v = f[2].split(/[\s,;]+/).filter(Boolean).map((x) => fill(x.replace(/["']/g, ""))); s.loops = Math.max(s.loops ?? 0, v.length); loop.set(f[1], v[Math.min(s.pick ?? 0, v.length - 1)] ?? GAP); i += f[0].length; continue; }
      }
      cmd.words.push(word()); if (!cmd.words[cmd.words.length - 1]) cmd.words.pop();
    }
    end();
  }
  return out;
}

// ---------------- the literals of a program ----------------
export interface Tok { t: "s" | "i" | "p"; v: string }
/** Strings (their text), names and signs; comments left out. A name put into a string (`{name}`, `${name}`, `#{name}`) and
 *  strings added to each other are put together where the name was given a plain string before; else GAP. */
export function codeTokens(code: string, lang: "py" | "js" | "rb" | "ps"): Tok[] {
  const raw: Tok[] = [], n = code.length, names = new Map<string, string>(); let i = 0;
  const fill = (t: string, how: "brace" | "dollar" | "none") => how === "none" ? t : t.replace(how === "brace" ? /[#$]?\{([^{}]*)\}/g : /\$\{([^{}]*)\}|\$([A-Za-z_]\w*)/g, (_m, a, b) => names.get(String(a ?? b).trim()) ?? GAP);
  /** Inside a JavaScript template at `${`: the index of the bracket that ends it. */
  const hole = (k: number): number => { let d = 0; for (; k < n; k++) { const c = code[k]; if (c === "{") d++; else if (c === "}" && !--d) return k; else if (c === "\\") k++; else if (c === "'" || c === '"') { for (k++; k < n && code[k] !== c && code[k] !== "\n"; k++) if (code[k] === "\\") k++; } else if (c === "`") { for (k++; k < n && code[k] !== "`"; k++) { if (code[k] === "\\") k++; else if (code[k] === "$" && code[k + 1] === "{") k = hole(k + 1); } } } return n; };
  while (i < n) {
    const c = code[i], two = code.slice(i, i + 2);
    if (/\s/.test(c)) { if (c === "\n") raw.push({ t: "p", v: "\n" }); i++; continue; }
    if ((lang !== "js" && c === "#") || (lang === "js" && two === "//")) { const e = code.indexOf("\n", i); i = e < 0 ? n : e; continue; }
    if (lang === "js" && two === "/*") { const e = code.indexOf("*/", i); i = e < 0 ? n : e + 2; continue; }
    if (lang === "js" && c === "/") { // a pattern, not a division: it may hold quotes
      const p = raw[raw.length - 1]; if (!p || (p.t === "p" ? /^[(,=:[!&|?{};\n>+]$/.test(p.v) : p.t === "i" && /^(return|typeof|case)$/.test(p.v))) { let k = i + 1, set = false; for (; k < n && code[k] !== "\n" && (set || code[k] !== "/"); k++) { if (code[k] === "\\") k++; else if (code[k] === "[") set = true; else if (code[k] === "]") set = false; } if (code[k] === "/") { i = k + 1; continue; } }
    }
    if (c === "'" || c === '"' || c === "`") {
      const three = code.slice(i, i + 3), q = lang === "py" && three === c.repeat(3) ? three : c, prev = raw[raw.length - 1], pre = lang === "py" && prev?.t === "i" && /^(f|r|b|u|rb|br|fr|rf)$/i.test(prev.v) && /\w/.test(code[i - 1] ?? "") ? raw.pop()!.v.toLowerCase() : "";
      let v = "", k = i + q.length; for (; k < n && !code.startsWith(q, k); k++) { if (code[k] === "\\" && lang !== "ps" && !pre.includes("r")) { const e = code[++k]; v += e === "n" ? "\n" : e === "t" ? "\t" : e === "\n" ? "" : e ?? ""; } else if (lang === "js" && c === "`" && code[k] === "$" && code[k + 1] === "{") { const e = hole(k + 1); v += code.slice(k, e + 1).replace(/[{}](?!$)/g, (b, at) => (at === 1 ? b : " ")); k = e; } else v += code[k]; }
      i = k + q.length; const how = lang === "py" ? (pre.includes("f") ? "brace" : "none") : lang === "js" ? (c === "`" ? "brace" : "none") : c === "'" ? "none" : lang === "rb" ? "brace" : "dollar";
      const v2 = fill(v, how), m = raw.length;
      // `name = "text"`: known from here on
      if (raw[m - 1]?.v === "=" && raw[m - 2]?.t === "i" && raw[m - 3]?.v !== "." && !v2.includes(GAP)) names.set(raw[m - 2].v, v2);
      raw.push({ t: "s", v: v2 }); continue;
    }
    const id = /^[A-Za-z_$][\w$]*/.exec(code.slice(i, i + 200)); if (id) { raw.push({ t: "i", v: id[0] }); i += id[0].length; continue; }
    const num = /^\d+/.exec(code.slice(i, i + 40))?.[0] ?? c; raw.push({ t: "p", v: num }); i += num.length;
  }
  const out: Tok[] = [];
  for (let k = 0; k < raw.length; k++) { // a + b
    const a = raw[k], known = (t?: Tok) => t?.t === "s" ? t.v : t?.t === "i" ? names.get(t.v) : undefined;
    if ((a.t === "s" || (a.t === "i" && names.has(a.v))) && raw[k + 1]?.v === "+" && (raw[k + 2]?.t === "s" || raw[k + 2]?.t === "i")) {
      let v = known(a)!; while (raw[k + 1]?.v === "+" && (raw[k + 2]?.t === "s" || raw[k + 2]?.t === "i")) { v += known(raw[k + 2]) ?? GAP; k += 2; }
      out.push({ t: "s", v }); const o = out.length - 1; if (out[o - 1]?.v === "=" && out[o - 2]?.t === "i" && !v.includes(GAP)) names.set(out[o - 2].v, v); continue;
    }
    // a name given on alone (`run(cmd)`): its text
    const before = raw[k - 1], after = raw[k + 1]; if (a.t === "i" && names.has(a.v) && /^[(,[]$/.test(before?.v ?? "") && /^[),\]]$/.test(after?.v ?? "")) { out.push({ t: "s", v: names.get(a.v)! }); continue; }
    out.push(a);
  }
  return out;
}
