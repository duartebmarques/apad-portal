// The tour proves its own coverage (D99): every control the page can show must appear, visible and enabled, in at
// least one shot. The set of controls is read at run time from what the server serves — index.html (each control by
// its id, else by its attributes and text) and app.js (each place that makes one: `createElement("button")`, a call
// of a small helper that makes one such as `btn(…)`, or a `<button …>` inside a string) — so a control added to the
// page is required by the tour without anyone listing it. While the tour runs, each shot records the controls on
// screen and usable then (a control made by app.js is traced to its place by the stack at its creation).
// Plain browser code inside template strings: it runs in the page, on Linux and Windows alike.

// Controls that a tour cannot show carry their reason on themselves (D-1 of D124's step): `data-cov-except="why"` on
// the element in index.html (or in a `<button …>` string of app.js), and `covExcept("why", <the control>)` on the line
// of app.js that makes it. A reason here, matched against a control's key and label, is only for a control that
// cannot carry the mark; there is none today.
export const COVERAGE_EXCEPT: { match: RegExp; why: string }[] = [];
/** the reason marked on the source line that makes a control (null: none) */
export const markOf = (line: string): string | null => /covExcept\("((?:[^"\\]|\\.)*)"/.exec(line)?.[1] ?? null;

const ACT = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button]";

// injected before any page script: remember where app.js made each control
export const COVERAGE_INIT = `(() => {
  const ce = Document.prototype.createElement;
  Document.prototype.createElement = function (tag, o) {
    const el = ce.call(this, tag, o);
    if (/^(button|input|select|textarea|a|summary)$/i.test(String(tag))) el.__covStack = String(new Error().stack || "");
    return el;
  };
})();`;

// in the page, once it has loaded: the controls it can show (window.__cov.entries) and how to trace app.js's ones
export const COVERAGE_SCAN = `(async () => {
  if (window.__cov) return window.__cov.entries.length;
  const [html, js] = await Promise.all([fetch(location.href).then((r) => r.text()), fetch("app.js").then((r) => r.text())]);
  const norm = (s) => String(s || "").replace(/\\s+/g, " ").trim();
  const entries = [];
  // index.html: by id; else tag + data-* (+ class) + its text, scoped by the nearest ancestor with an id
  const doc = new DOMParser().parseFromString(html, "text/html");
  const seenKey = new Map();
  for (const e of doc.querySelectorAll(${JSON.stringify(ACT)})) {
    const tag = e.tagName.toLowerCase();
    const label = norm(e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || e.getAttribute("placeholder") || e.name || e.type).slice(0, 60);
    const except = e.getAttribute("data-cov-except") || undefined;
    if (e.id) { entries.push({ key: "#" + e.id, kind: "html", id: e.id, label, except }); continue; }
    const data = [...e.attributes].filter((a) => a.name.startsWith("data-")).map((a) => "[" + a.name + "=" + JSON.stringify(a.value) + "]").join("");
    const scopeEl = e.parentElement && e.parentElement.closest("[id]"); const scope = scopeEl ? "#" + scopeEl.id : "";
    const sel = tag + data + (e.getAttribute("type") === "submit" ? "[type=submit]" : "");
    const text = data ? "" : norm(e.textContent).slice(0, 40);
    let key = "html:" + (scope ? scope + " " : "") + sel + (text ? " " + JSON.stringify(text) : "");
    const n = (seenKey.get(key) || 0) + 1; seenKey.set(key, n); const nth = n;
    if (n > 1) key += " (" + n + ")";
    entries.push({ key, kind: "html", scope, sel, text, nth, label, except });
  }
  // app.js
  const lines = js.split("\\n");
  const helperBody = new Set(), sites = new Map();
  const lineOf = (i) => js.slice(0, i).split("\\n").length;
  const indent = (l) => (/^ */.exec(l) || [""])[0].length;
  for (const m of js.matchAll(/createElement\\("(button|input|select|textarea|a|summary)"\\)/g)) {
    const L = lineOf(m.index);
    // a small helper that makes the control (defined on this line or the one above, called from two or more
    // places): each call of it is a place of its own
    let helper = null;
    for (const d of [L, L - 1]) {
      const t = lines[d - 1] || "";
      const h = /(?:^|[^\\w.])function\\s+(\\w+)\\s*\\(/.exec(t) || /(?:const|let)\\s+(\\w+)\\s*=\\s*\\([^)]*\\)\\s*=>/.exec(t);
      if (h && (d === L || !/createElement/.test(t))) { helper = { name: h[1], def: d, ind: indent(t) }; break; }
    }
    if (helper) {
      const calls = [];
      for (let k = helper.def; k < lines.length; k++) { // the helper's own block: until a line indented less
        const t = lines[k]; if (k > helper.def && t.trim() && indent(t) < helper.ind) break;
        if (new RegExp("(?:^|[^\\\\w.])" + helper.name + "\\\\(").test(t)) calls.push(k + 1);
      }
      if (calls.length >= 2) { for (let k = helper.def; k <= L; k++) helperBody.add(k); for (const c of calls) sites.set(c, (lines[c - 1] || "").trim()); continue; }
    }
    sites.set(L, (lines[L - 1] || "").trim());
  }
  for (const [L, t] of sites) {
    const h = /(?:btn|add|row)\\((.{0,90})/.exec(t), mk = /covExcept\\("((?:[^"\\\\]|\\\\.)*)"/.exec(t);
    entries.push({ key: "js:" + L, kind: "js", line: L, label: norm(h ? h[0] : t).slice(0, 90), except: mk ? mk[1] : undefined });
  }
  // <button …> and the like written inside app.js's strings
  for (const m of js.matchAll(/<(button|summary|a|input|select|textarea)\\b([^>]*)>([^<]{0,60})/g)) {
    const tag = m[1], at = m[2]; if (tag === "a" && !/href=/.test(at)) continue;
    const id = (/\\bid="([^"$]+)"/.exec(at) || [])[1];
    const cls = ((/\\bclass="([^"$ ]+)/.exec(at) || [])[1]) || "";
    const data = [...at.matchAll(/\\b(data-[\\w-]+)(?:="([^"]*)")?/g)].map((d) => d[2] != null && !d[2].includes("$") ? "[" + d[1] + "=" + JSON.stringify(d[2]) + "]" : "[" + d[1] + "]").join("");
    const sel = tag + (id ? "#" + id : "") + (cls ? "." + cls : "") + data;
    const text = !id && !cls && !data && !m[3].includes("$") ? norm(m[3]).slice(0, 40) : "";
    const key = "tpl:" + sel + (text ? " " + JSON.stringify(text) : "");
    const except = (/\\bdata-cov-except="([^"]+)"/.exec(at) || [])[1];
    if (!entries.some((x) => x.key === key)) entries.push({ key, kind: "tpl", sel, text, line: lineOf(m.index), label: norm(m[3]).slice(0, 60) || sel, except });
  }
  window.__cov = { entries, helperBody: [...helperBody], sites: [...sites.keys()] };
  return entries.length;
})()`;

// in the page, at each shot: the keys of every control on screen and usable now
export const COVERAGE_COLLECT = `(() => {
  const C = window.__cov; if (!C) return [];
  const hb = new Set(C.helperBody), st = new Set(C.sites);
  const norm = (s) => String(s || "").replace(/\\s+/g, " ").trim();
  const modals = [...document.querySelectorAll("dialog:modal")]; // over the page; several can be open (a confirmation over the menu): hit-testing tells which is on top
  const shown = (e) => {
    if (!e.getClientRects().length || e.closest(".xterm")) return false;
    const cs = getComputedStyle(e); if (cs.visibility === "hidden" || +cs.opacity === 0) return false;
    if (modals.length && !modals.some((m) => m.contains(e))) return false;
    if (e.matches(":disabled") || e.getAttribute("aria-disabled") === "true" || e.closest("[inert]")) return false;
    const r = e.getBoundingClientRect(), x0 = Math.max(0, r.left), x1 = Math.min(innerWidth, r.right), y0 = Math.max(0, r.top), y1 = Math.min(innerHeight, r.bottom);
    if (x1 - x0 < 2 || y1 - y0 < 2) return false;
    return [[(x0 + x1) / 2, (y0 + y1) / 2], [x0 + 1, y0 + 1], [x1 - 1, y1 - 1], [x0 + 1, y1 - 1]].some(([x, y]) => { const h = document.elementFromPoint(x, y); return h && (h === e || e.contains(h) || (h.tagName === "LABEL" && h.contains(e)) || (h.tagName === "LABEL" && h.htmlFor && h.htmlFor === e.id)); });
  };
  const siteOf = (e) => { const s = e.__covStack; if (!s) return null;
    for (const m of s.matchAll(/app\\.js(?:\\?[^:]*)?:(\\d+):\\d+/g)) { const L = +m[1]; if (hb.has(L)) continue; if (st.has(L)) return "js:" + L; }
    return null; };
  const keys = new Set();
  const all = [...document.querySelectorAll(${JSON.stringify(ACT)})].filter(shown);
  for (const e of all) {
    const s = siteOf(e); if (s) { keys.add(s); continue; }
    if (e.__covStack) continue;
    if (e.id) keys.add("#" + e.id);
  }
  for (const x of C.entries) {
    if (x.kind === "js" || x.id) continue;
    const scope = x.scope ? document.querySelector(x.scope) : document;
    if (!scope) continue;
    let cand = [...scope.querySelectorAll(x.sel)].filter((e) => !e.__covStack && (!x.text || norm(e.textContent).startsWith(x.text)));
    if (x.kind === "html" && x.nth) cand = cand.slice(x.nth - 1, x.nth);
    if (cand.some((e) => all.includes(e))) keys.add(x.key);
  }
  return [...keys];
})()`;

export type CovEntry = { key: string; kind: string; label: string; line?: number; except?: string };
// what was never seen (and is not excepted), and the report: each control, where it was seen
export function coverageReport(entries: CovEntry[], seen: Map<string, string[]>) {
  const missing: CovEntry[] = [], lines: string[] = [];
  for (const e of entries) {
    const at = seen.get(e.key) ?? [];
    const ex = at.length ? null : e.except ? { why: e.except } : COVERAGE_EXCEPT.find((x) => x.match.test(e.key) || x.match.test(e.label));
    if (!at.length && !ex) missing.push(e);
    lines.push(`${e.key}${e.line ? ` (app.js:${e.line})` : ""} — ${e.label}: ${at.length ? `${at.length} shot${at.length > 1 ? "s" : ""}: ${at.slice(0, 6).join(", ")}${at.length > 6 ? ", …" : ""}` : ex ? `not shown by design: ${ex.why}` : "NEVER SHOWN"}`);
  }
  return { missing, text: lines.join("\n") + "\n" };
}

// bun tools/ui-coverage.ts <coverage.json>… : the tour's coverage check over tours that each took one size (hosted checks)
if (import.meta.main) {
  const fs = await import("node:fs"), files = process.argv.slice(2), entries = new Map<string, CovEntry>(), seen = new Map<string, string[]>(), empty: string[] = [];
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(f, "utf8")) as { entries: CovEntry[]; seen: [string, string[]][] };
    if (!j.entries.length) empty.push(f);
    for (const e of j.entries) entries.set(e.key, e);
    for (const [k, l] of j.seen) seen.set(k, [...(seen.get(k) ?? []), ...l]);
  }
  const all = [...entries.values()], miss = coverageReport(all, seen).missing, bad = files.length < 2 || empty.length > 0 || miss.length > 0;
  console.log(bad ? `ui-coverage: FAIL — ${files.length < 2 ? "needs the coverage.json of each size" : empty.length ? `no controls in ${empty.join(", ")}` : `${miss.length} never shown, visible and enabled: ${miss.map((e) => `${e.key}${e.line ? ` (app.js:${e.line})` : ""} "${e.label}"`).join("; ")} (add a shot, or an exception with its reason)`}` : `ui-coverage: OK — ${all.length} controls shown or excepted over ${files.length} tours`);
  process.exit(bad ? 1 : 0);
}
