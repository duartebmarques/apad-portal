// D135: one HTML mockup as a Penpot file. A program of its own (`bun penpotmake.ts <file.html> <out.penpot> <title>
// <library> <work folder>`), started by server/penpot.ts: it opens the mockup in a headless browser, measures every
// element of every state at desktop and phone width, and builds the file with Penpot's own library. It knows no token and
// nothing is fetched: the browser gets the mockup's bytes and no other request passes. Writes <out> and <out>.map.json
// (shape id → element, for penpotread.ts); prints one line of JSON: { lost: [what could not be carried] } or { error, kind }.
// A mockup's page content is `#stage` (else the body without `#mk`, its bar); its states are the names in the page's
// `STATES`, each shown by `setState(name)`.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { bornMark, endBrowsers, endTogether, killTreeAsync, stillRuns } from "./os";
import { limit } from "./testswitch";

const BOARDS = [{ key: "desktop", name: "Desktop", w: 1280, h: 800, x: 0 }, { key: "phone", name: "Phone", w: 390, h: 844, x: 1400 }];
const MAX_STATES = 12, MAX_H = 6000, PAGE = "https://mockup.invalid/";
/** The fonts of the file: Google's Noto family, which Penpot has. */
const FONTS = { sans: ["gfont-noto-sans", "Noto Sans"], serif: ["gfont-noto-serif", "Noto Serif"], mono: ["gfont-noto-sans-mono", "Noto Sans Mono"] };

// ---- the browser: Chromium's own protocol over a pipe, so that no port is opened ----
const FLATPAKS = ["org.chromium.Chromium", "com.google.Chrome", "com.brave.Browser", "com.microsoft.Edge"];
/** Flatpak browsers start their sandbox through a wrapper (zypak) whose usual way, D-Bus calls in the browser's own process,
 *  once crashed it right at the start (a notification on the user's screen); its other way has no such calls there. */
export const ZYPAK = "--env=ZYPAK_ZYGOTE_STRATEGY_SPAWN=0";
/** The command of a Chromium-family browser on this computer that may write into `dir`; null = there is none. */
export function findBrowser(dir: string): string[] | null {
  if (process.env.APAD_BROWSER) return process.env.APAD_BROWSER.split(/\s+/).filter(Boolean);
  for (const c of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "brave-browser", "brave", "microsoft-edge", "microsoft-edge-stable"]) { const p = Bun.which(c); if (p) return [p]; }
  if (process.platform === "win32") for (const rel of [["Microsoft", "Edge", "Application", "msedge.exe"], ["Google", "Chrome", "Application", "chrome.exe"], ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"]])
    for (const b of [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]) if (b && existsSync(join(b, ...rel))) return [join(b, ...rel)];
  if (Bun.which("flatpak")) for (const id of FLATPAKS) if (Bun.spawnSync(["flatpak", "info", id], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any).exitCode === 0) return ["flatpak", "run", ZYPAK, `--filesystem=${dir}`, id];
  return null;
}
/** The browser is there: from now on a failure is the mockup's, before it this computer's. */
let ready = false;
const HANG = 15_000, slowly = <T>(p: Promise<T>, what: string): Promise<T> => { let t: Timer; return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(`its page hangs or crashed (${what})`)), limit(HANG)); })]).finally(() => clearTimeout(t)); };
let last = ""; // what the browser was asked last, for the log when it never answers
type Send = (method: string, params?: any) => Promise<any>;
let job: ReturnType<typeof endTogether> | undefined; // Windows: the browser and all it starts cannot outlive this program
/** `tied`: for a test, in place of the system's own list of what runs beside this program. */
export async function openBrowser(cmd: string[], profile: string, tied?: ReturnType<typeof endTogether>) {
  if (tied === undefined) { if (job === undefined) job = endTogether(); tied = job; }
  const p = spawn(cmd[0], [...cmd.slice(1), "--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars", "--disable-extensions", "--host-resolver-rules=MAP * ~NOTFOUND", "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true });
  const wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>(), heard = new Set<(m: any) => void>(); let n = 0, gone: Error | null = null, rest = Buffer.alloc(0);
  const end = (why: string) => { gone ??= new Error(why); for (const w of wait.values()) w.no(gone); wait.clear(); };
  p.on("error", (e) => end(`the browser did not start: ${e.message}`)); p.on("exit", (c) => end(`the browser ended (${c})`));
  const to = p.stdio[3] as any, from = p.stdio[4] as any; for (const s of [to, from]) s.on("error", () => end("the browser closed its line"));
  from.on("data", (d: Buffer) => {
    rest = Buffer.concat([rest, d]);
    for (let i = rest.indexOf(0); i >= 0; i = rest.indexOf(0)) {
      const m = JSON.parse(rest.toString("utf8", 0, i)), w = wait.get(m.id); rest = rest.subarray(i + 1);
      if (!m.id) { for (const f of heard) f(m); continue; } wait.delete(m.id);
      if (m.error) w?.no(new Error(m.error.message)); else w?.ok(m.result);
    }
  });
  const raw = (method: string, params: any = {}, sessionId?: string) => new Promise<any>((ok, no) => { if (gone) return no(gone); last = method; wait.set(++n, { ok, no }); to.write(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0"); });
  const slow = setTimeout(() => end("the browser started, but does not answer"), limit(30_000)); await raw("Browser.getVersion").finally(() => clearTimeout(slow)); ready = true;
  return {
    /** A page that holds `html` at this size; every other request of it is refused. */
    async page(html: string, b: (typeof BOARDS)[number]) {
      const { targetId } = await raw("Target.createTarget", { url: "about:blank" }), { sessionId } = await raw("Target.attachToTarget", { targetId, flatten: true });
      const send: Send = (m, q) => slowly(raw(m, q, sessionId), m); let loaded = () => {}; const load = new Promise<void>((r) => { loaded = r; }), refused = new Set<string>();
      const hear = (m: any) => {
        if (m.sessionId !== sessionId) return;
        if (m.method === "Page.loadEventFired") loaded();
        if (m.method === "Page.javascriptDialogOpening") void send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {});
        if (m.method !== "Fetch.requestPaused") return;
        const { requestId, request } = m.params, own = request.url === PAGE; if (!own && !request.url.endsWith("/favicon.ico")) refused.add(request.url);
        void (own ? send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "text/html; charset=utf-8" }], body: Buffer.from(html).toString("base64") }) : send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })).catch(() => {});
      };
      heard.add(hear);
      await send("Page.enable"); await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
      const size = (h: number) => send("Emulation.setDeviceMetricsOverride", { width: b.w, height: h, deviceScaleFactor: 1, mobile: false }); // as a phone, a page that names no width would be laid out 980 pixels wide
      await size(b.h); await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
      await send("Page.navigate", { url: PAGE }); await slowly(load, "loading");
      const ev = async (expression: string) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(`the mockup's page: ${String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split("\n")[0]}`); return r.result.value; };
      return { send, ev, size, refused, close: async () => { heard.delete(hear); await raw("Target.closeTarget", { targetId }); } };
    },
    /** It ends by itself, also with a page that hangs; ended hard in the middle of that, it could crash. */
    async close() {
      const over = () => p.exitCode !== null || p.signalCode !== null, wait = async (f: () => boolean, ms: number) => { for (const end = Date.now() + ms; !f() && Date.now() < end;) await Bun.sleep(30); };
      raw("Browser.close").catch(() => {}); await wait(over, 8000); if (p.pid && !over()) await killTreeAsync(p.pid);
      await endBrowsers(profile); // Flatpak: a page that does not end stays when the browser has ended
      if (!tied) return;
      await wait(() => !tied!.others().length, 2000); // Windows: its helpers can outlive it and hold the profile's files
      for (const id of tied.others()) try { process.kill(id); } catch {} await wait(() => !tied!.others().length, 10_000); // what is left then ends with this program
    },
  };
}

// ---- in the page ----
/** Shows the state, and only the page's own content; a page that scrolls inside `#stage` at its full height. Gives the height. */
async function show(state: string | null) {
  if (state !== null) (0, eval)("setState")(state); await document.fonts.ready; await new Promise((r) => setTimeout(r, 30));
  for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } }
  document.querySelector("#mk")?.setAttribute("style", "display:none!important");
  const stage = document.querySelector("#stage") as HTMLElement | null;
  for (let e: Element | null = stage; e && e !== document.body; e = e.parentElement) for (const s of e.parentElement!.children) if (s !== e && !/^(SCRIPT|STYLE)$/.test(s.tagName) && !s.querySelector(":modal") && !s.matches(":modal")) (s as HTMLElement).style.setProperty("display", "none", "important");
  if (stage && stage.scrollHeight > stage.clientHeight + 1 && getComputedStyle(stage).overflowY !== "visible") for (const [k, v] of [["height", "auto"], ["max-height", "none"], ["overflow", "visible"]]) stage.style.setProperty(k, v, "important");
  return Math.max(document.documentElement.scrollHeight, stage ? Math.ceil(stage.getBoundingClientRect().bottom + scrollY) : 0);
}
/** `::before` and `::after` as real elements: nothing else can be measured. */
function prepare() {
  const made: [Element, string, string, string][] = [];
  for (const el of document.body.querySelectorAll("*")) for (const p of ["::before", "::after"]) {
    const cs = getComputedStyle(el, p), text = cs.content.match(/^"((?:[^"\\]|\\.)*)"/); if (!text || cs.display === "none") continue;
    let css = ""; for (const k of cs) if (k !== "content") css += `${k}:${cs.getPropertyValue(k)};`; made.push([el, p, text[1].replace(/\\(.)/g, "$1"), css]);
  }
  const off = document.createElement("style"); off.textContent = "[data-gen]::before,[data-gen]::after{content:none!important}"; document.head.append(off);
  for (const [el, p, text, css] of made) { const s = document.createElement("span"); s.style.cssText = css; s.textContent = text; el.setAttribute("data-gen", ""); if (p === "::before") el.prepend(s); else el.append(s); }
}

/** A tree of { kind: board|group|rect|text, name, path, x, y, w, h, … }; `shot` = to be photographed, and which part. */
function measure() {
  const lost: string[] = [], top: any[] = []; let shots = 0;
  const short = (s: string) => { const t = s.replace(/\s+/g, " ").replace(/\//g, "-").trim(); return t.length > 44 ? t.slice(0, 43) + "…" : t; };
  const pathOf = (el: Element): string => {
    if (el.id) return "#" + el.id; if (el === document.body || !el.parentElement) return "body";
    const same = [...el.parentElement.children].filter((c) => c.tagName === el.tagName);
    return `${pathOf(el.parentElement)} > ${el.tagName.toLowerCase()}${[...el.classList].map((c) => "." + c).join("")}${same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : ""}`;
  };
  const ink = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!; ink.canvas.width = ink.canvas.height = 1;
  const colour = (c: string) => { // any way CSS writes it, as the browser paints it
    const m = c.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/); let v = m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : [];
    if (!m) { ink.clearRect(0, 0, 1, 1); ink.fillStyle = c; ink.fillRect(0, 0, 1, 1); const d = ink.getImageData(0, 0, 1, 1).data; v = [d[0], d[1], d[2], d[3] / 255]; }
    return { color: "#" + v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, "0")).join(""), opacity: v[3] };
  };
  const own = (el: Node): string => { const f = [...el.childNodes].find((n) => n.textContent!.trim()); return !f ? "" : f.nodeType === 3 ? short(f.textContent!) : own(f); };
  const label = (el: any): string => {
    const t = el.tagName.toLowerCase(), said = el.getAttribute("aria-label") || el.getAttribute("alt"); if (said) return short(said);
    if (t === "button" || t === "a") return `${t === "a" ? "link" : t} "${own(el)}"`;
    if (/^(select|input|textarea)$/.test(t)) return `${t === "select" ? "choice" : "field"} "${short(el.labels?.[0]?.textContent || el.placeholder || el.id || el.type)}"`;
    if (/^h\d$/.test(t)) return `heading "${own(el)}"`; if (t === "li" || t === "tr") return `row "${own(el)}"`;
    return el.id || [...el.classList].join(" ") || t;
  };
  const isClear = (cs: CSSStyleDeclaration) => !colour(cs.backgroundColor).opacity && cs.backgroundImage === "none" && !["Top", "Right", "Bottom", "Left"].some((s) => parseFloat((cs as any)[`border${s}Width`]));
  const oneLine = (el: Element) => { const r = [...el.getClientRects()]; return r.length < 2 || Math.max(...r.map((q) => q.top)) < Math.min(...r.map((q) => q.bottom)); };
  /** Goes with the text around it; an inline element with a look of its own (a badge) stands alone where it is on one line. */
  const inText = (n: Node): boolean => n.nodeType === 3 || (n as Element).tagName === "BR" || (n instanceof HTMLElement && !/^(IMG|CANVAS|VIDEO|INPUT|SELECT|TEXTAREA)$/.test(n.tagName) && getComputedStyle(n).display === "inline" && (isClear(getComputedStyle(n)) || !oneLine(n)) && [...n.childNodes].every(inText));
  const fontOf = (f: string) => { const first = f.split(",").map((x) => x.trim().replace(/["']/g, "").toLowerCase()); for (const x of first) { if (/mono|consol|courier|menlo/.test(x)) return "mono"; if (/sans|system-ui|segoe|roboto|arial|helvetica|inter|ui-rounded/.test(x)) return "sans"; if (/serif|georgia|times|garamond|palatino|cambria/.test(x)) return "serif"; } return "sans"; };
  const styleOf = (cs: CSSStyleDeclaration) => ({ size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight), font: fontOf(cs.fontFamily), italic: cs.fontStyle !== "normal", ...colour(cs.color), transform: /^(uppercase|lowercase|capitalize)$/.test(cs.textTransform) ? cs.textTransform : "none", spacing: parseFloat(cs.letterSpacing) || 0, line: cs.textDecorationLine.includes("underline") ? "underline" : cs.textDecorationLine.includes("line-through") ? "line-through" : "none" });
  const textShape = (el: Element, nodes: Node[], i: number, clip: any, opacity: number) => {
    const cs = getComputedStyle(el), range = document.createRange(); range.setStartBefore(nodes[0]); range.setEndAfter(nodes[nodes.length - 1]);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5); if (!rects.length) return null;
    const keep = /^(pre|break)/.test(cs.whiteSpace), runs: any[] = [];
    const walk = (n: Node, s: any) => {
      if (n.nodeType === 3) keep ? n.textContent!.split("\n").forEach((t, k) => { if (k) runs.push({ ...s, text: "\n" }); if (t) runs.push({ ...s, text: t }); }) : runs.push({ ...s, text: n.textContent!.replace(/\s+/g, " ") });
      else if ((n as Element).tagName === "BR") runs.push({ ...s, text: "\n" }); else if (n.nodeType === 1 && getComputedStyle(n as Element).display !== "none") n.childNodes.forEach((c) => walk(c, styleOf(getComputedStyle(n as Element))));
    };
    nodes.forEach((n) => walk(n, styleOf(cs)));
    const after = (n: ChildNode | null) => !!n && (n.nodeType === 3 ? !!n.textContent!.trim() : n.nodeType === 1 && getComputedStyle(n as Element).display.startsWith("inline")); // the space beside it is seen
    if (!keep) { if (!after(nodes[0].previousSibling)) runs[0].text = runs[0].text.trimStart(); runs[runs.length - 1].text = runs[runs.length - 1].text.trimEnd(); }
    while (runs.length > 1 && runs[runs.length - 1].text === "\n") runs.pop();
    const lh = cs.lineHeight === "normal" ? rects[0].height : parseFloat(cs.lineHeight), at = rects[0].top + rects[0].height / 2 - lh / 2, bottom = Math.max(...rects.map((r) => r.top + r.height / 2));
    const lines = Math.max(1, Math.round((bottom + lh / 2 - at) / lh)), box = el.getBoundingClientRect(), left = box.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), right = box.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
    let x = Math.min(...rects.map((r) => r.left)), w = Math.max(...rects.map((r) => r.right)) - x;
    let align = /center/.test(cs.textAlign) ? "center" : /right|end/.test(cs.textAlign) ? "right" : "left";
    if (lines > 1) {
      const indent = align === "left" ? rects[0].left - left : 0; if (indent > 2) runs.unshift({ ...runs[0], text: " ".repeat(Math.round(indent / (runs[0].size * 0.26))) }); // it begins beside something on its first line
      x = left; w = right - left + 2;
    } else {
      if (cs.textOverflow === "ellipsis" && cs.overflowX !== "visible" && w > right - left + 1) { if (runs.length === 1) runs[0].text = runs[0].text.slice(0, Math.max(1, Math.floor(runs[0].text.length * (right - left) / w) - 1)).trimEnd() + "…"; w = right - left; }
      if (nodes[0].previousSibling || nodes[nodes.length - 1].nextSibling) align = "left"; // only a part of its line
      const slack = Math.max(6, w * 0.06); w += slack; if (align === "center") x -= slack / 2; if (align === "right") x -= slack; // room for another font's widths
    }
    const h = lines * lh; if (at >= clip.b || at + h <= clip.t || x >= clip.r || x + w <= clip.l) return null;
    return { kind: "text", path: `${pathOf(el)}::text${i ? i + 1 : ""}`, name: `text "${short(runs.map((r) => r.text).join(""))}"`, x, y: at, w, h, align, runs, lineHeight: lh / parseFloat(cs.fontSize), opacity };
  };
  const visit = (el: HTMLElement, clip: any, opacity: number): any[] => {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect(); if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return [];
    if (cs.display !== "contents" && r.width > 0 && r.height > 0 && (r.top >= clip.b || r.bottom <= clip.t || r.left >= clip.r || r.right <= clip.l)) return [];
    opacity *= Number(cs.opacity);
    const path = pathOf(el), name = label(el), geo = { x: r.left, y: r.top, w: r.width, h: r.height, opacity }, tag = el.tagName, type = (el as HTMLInputElement).type;
    if (el.matches(":modal") && !top.includes(el)) { top.push(el); return []; } // above everything, wherever it stands
    const mark = () => { if (!el.dataset.shot) el.dataset.shot = String(++shots); return el.dataset.shot; };
    const picture = (part: string, how: "whole" | "box" | "part", at: any = {}) => ({ kind: "rect", path: `${path}::${part}`, name: `picture of ${name}`, ...geo, fill: null, border: null, shadow: [], radius: [0, 0, 0, 0], ...at, shot: { el: mark(), how } });
    const m = cs.transform.match(/^matrix\(([^)]+)\)$/)?.[1].split(",").map(Number), turned = cs.transform !== "none" && (!m || Math.abs(m[0] - 1) + Math.abs(m[1]) + Math.abs(m[2]) + Math.abs(m[3] - 1) > 0.001);
    const drawnText = cs.webkitBackgroundClip === "text" || (cs as any).backgroundClip === "text";
    if (tag === "IFRAME" || tag === "VIDEO") lost.push(`${name}: only a still picture`);
    else if (turned && r.width) lost.push(`${name}: a picture, because it is rotated or scaled`); else if (drawnText) lost.push(`${name}: its text is a picture`);
    if (r.width && r.height && (turned || drawnText || /^(IMG|SVG|CANVAS|VIDEO|IFRAME|PROGRESS|METER|OBJECT)$/i.test(tag) || (tag === "INPUT" && /^(checkbox|radio|range|color|file|date|time|month|week|datetime-local)$/.test(type)))) return [picture("picture", "whole")];
    const sides = (["Top", "Right", "Bottom", "Left"] as const).map((s) => ({ s, w: parseFloat((cs as any)[`border${s}Width`]), look: (cs as any)[`border${s}Style`], ...colour((cs as any)[`border${s}Color`]) })).map((s) => (s.w && s.opacity && s.look !== "none" ? s : { ...s, w: 0 }));
    const same = (a: any, b: any) => a.w === b.w && a.color === b.color && a.look === b.look, base = sides.find((s) => s.w && sides.filter((t) => same(s, t)).length >= 3), odd = sides.filter((s) => s.w && !(base && same(s, base)));
    const radius = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map((c) => { const v = (cs as any)[`border${c}Radius`]; return Math.min(v.endsWith("%") ? (parseFloat(v) / 100) * r.width : parseFloat(v) || 0, r.height / 2, r.width / 2); });
    const shadow = cs.boxShadow === "none" ? [] : cs.boxShadow.split(/,(?![^(]*\))/).map((s) => { const px = s.replace(/^.*\)/, "").match(/-?[\d.]+(?=px)/g)!.map(Number); return { inset: / inset$/.test(s), x: px[0], y: px[1], blur: px[2], spread: px[3], ...colour(s.match(/(rgba?|color|oklch|oklab|lab|lch|color-mix)\([^)]*\)/)?.[0] ?? "#000") }; }).filter((s) => s.opacity);
    const fill = colour(cs.backgroundColor), look = { fill: fill.opacity ? fill : null, border: base ? { style: /^(dashed|dotted)$/.test(base.look) ? base.look : "solid", width: base.w, color: base.color, opacity: base.opacity } : null, radius, shadow };
    const bars = odd.map((s) => ({ kind: "rect", path: `${path}::line ${s.s.toLowerCase()}`, name: `${s.s.toLowerCase()} line of ${name}`, x: s.s === "Right" ? r.right - s.w : r.left, y: s.s === "Bottom" ? r.bottom - s.w : r.top, w: /Left|Right/.test(s.s) ? s.w : r.width, h: /Left|Right/.test(s.s) ? r.height : s.w, fill: { color: s.color, opacity: s.opacity }, border: null, shadow: [], radius: [0, 0, 0, 0], opacity }));
    const drawn = cs.backgroundImage !== "none" && r.width && r.height ? [picture("background", "box")] : [];
    const clips = !/^(SELECT|INPUT|TEXTAREA|BODY)$/.test(tag) && cs.overflowY !== "visible" && (radius[0] > 0 || el.scrollHeight > el.clientHeight + 1);
    const inner = cs.overflowY !== "visible" && tag !== "BODY" ? { l: Math.max(clip.l, r.left), t: Math.max(clip.t, r.top), r: Math.min(clip.r, r.right), b: Math.min(clip.b, r.bottom) } : clip;
    if (cs.overflowY !== "visible" && tag !== "BODY" && el.scrollHeight > el.clientHeight + 8 && /auto|scroll/.test(cs.overflowY)) lost.push(`${name}: only the part of it that shows without scrolling`);
    const kids: { z: number; n: any[] }[] = [], pad = parseFloat(cs.paddingLeft) + sides[3].w;
    if (tag === "SELECT" || tag === "INPUT" || tag === "TEXTAREA") {
      const f = el as any, text = tag === "SELECT" ? f.selectedOptions[0]?.text ?? "" : type === "password" ? "•".repeat(f.value.length) : f.value || f.placeholder, lh = parseFloat(cs.fontSize) * 1.4, area = tag === "TEXTAREA", s = { ...styleOf(cs), ...(f.value || tag === "SELECT" ? {} : colour(getComputedStyle(el, "::placeholder").color)) }, x = pad + (tag === "SELECT" ? 4 : 0);
      if (text) kids.push({ z: 0, n: [{ kind: "text", path: path + "::text", name: `text "${short(text)}"`, x: r.left + x, y: area ? r.top + parseFloat(cs.paddingTop) + sides[0].w : r.top + (r.height - lh) / 2, w: r.width - 2 * x + (tag === "SELECT" ? 0 : 2), h: area ? r.height : lh, align: /^(button|submit|reset)$/.test(type) ? "center" : "left", runs: text.split("\n").flatMap((t: string, k: number) => [...(k ? [{ ...s, text: "\n" }] : []), { ...s, text: t }]), lineHeight: 1.4, opacity }] });
      if (tag === "SELECT" && cs.appearance !== "none" && r.width > 40) kids.push({ z: 0, n: [picture("arrow", "part", { x: r.right - sides[1].w - 22, y: r.top + sides[0].w, w: 22, h: r.height - sides[0].w - sides[2].w, name: `arrow of ${name}` })] });
    } else {
      let run: Node[] = [], n = 0;
      const flush = () => { if (run.some((x) => x.textContent!.trim())) { const t = textShape(el, run, n++, inner, opacity); if (t) kids.push({ z: 0, n: [t] }); } run = []; };
      for (const c of el.childNodes) {
        if (c.nodeType !== 1 && c.nodeType !== 3) continue; if (inText(c)) { run.push(c); continue; } flush();
        const ks = getComputedStyle(c as Element), z = ks.position === "static" ? 0 : (parseInt(ks.zIndex) || 0) + (ks.zIndex.startsWith("-") ? 0 : 0.5); kids.push({ z, n: visit(c as HTMLElement, inner, opacity) });
      }
      flush();
      if (cs.display === "list-item" && cs.listStyleType !== "none" && r.height) { // the sign before it, which is no element
        const g = document.createRange(); g.selectNodeContents(el); const f = [...g.getClientRects()].find((q) => q.width > 0.5), inside = cs.listStylePosition === "inside", size = parseFloat(cs.fontSize);
        const x = inside ? r.left + pad : r.left - size * 2, w = (f?.left ?? r.left) - x; if (f && w > 3) kids.push({ z: 0, n: [picture("marker", "part", { x, y: f.top, w, h: f.height, name: `sign of ${name}` })] });
      }
    }
    const inside = kids.map((k, i) => ({ ...k, i })).sort((a, b) => a.z - b.z || a.i - b.i).flatMap((k) => k.n);
    if (clips) return [{ kind: "board", path, name, ...geo, ...look, children: [...drawn, ...bars, ...inside] }];
    if (drawn.length) (drawn[0] as any).radius = radius;
    const boxed = look.fill || look.border || (shadow.length && drawn.length) || bars.length;
    const box: any[] = !boxed ? [] : bars.length && radius.some((x) => x > 0) ? [{ kind: "board", path: path + "::box", name: `box of ${name}`, ...geo, ...look, children: bars }] : [{ kind: "rect", path: path + "::box", name: `box of ${name}`, ...geo, ...look }, ...bars];
    const parts = [...box, ...drawn, ...inside];
    return parts.length > 1 && (box.length || /^(BUTTON|A|LI|TR|NAV|SELECT|INPUT|TEXTAREA)$/.test(tag)) ? [{ kind: "group", path, name, ...geo, children: parts }] : parts;
  };
  const stage = (document.querySelector("#stage") ?? document.body) as HTMLElement, view = { l: 0, t: 0, r: innerWidth, b: innerHeight }, children = visit(stage, view, 1);
  for (const d of document.querySelectorAll<HTMLElement>(":modal")) {
    if (!top.includes(d)) top.push(d); const back = colour(getComputedStyle(d, "::backdrop").backgroundColor);
    if (back.opacity) children.push({ kind: "rect", path: pathOf(d) + "::backdrop", name: "shade behind the dialog", x: 0, y: 0, w: innerWidth, h: innerHeight, fill: back, border: null, shadow: [], radius: [0, 0, 0, 0], opacity: 1 }); children.push(...visit(d, view, 1));
  }
  return { fill: [document.body, document.documentElement].map((e) => colour(getComputedStyle(e).backgroundColor)).find((c) => c.opacity) ?? { color: "#ffffff", opacity: 1 }, children, lost };
}
/** Only what is to be photographed is painted: the element whole, its box without what is in it, or a sign it draws itself. */
const only = (s: { el: string; how: string }) => { const q = `[data-shot="${s.el}"]`; return `*,*::before,*::after{visibility:hidden!important;opacity:1!important;box-shadow:none!important}html,body{background:none!important}${q}{visibility:visible!important${s.how === "box" ? ";color:transparent!important;-webkit-text-fill-color:transparent!important;border-color:transparent!important" : s.how === "part" ? ";background:none!important;border-color:transparent!important" : ""}}${s.how === "whole" ? `${q} *{visibility:visible!important}` : ""}`; };

// ---- the file ----
/** Set once the file is written: a browser that ends slowly takes nothing from it any more. */
let done: { lost: string[]; shapes: number } | null = null;
async function make(htmlFile: string, out: string, title: string, library: string, work: string) {
  const browser = findBrowser(work); if (!browser) return { error: "no browser", kind: "browser" };
  const html = readFileSync(htmlFile, "utf8"), penpot = await import(pathToFileURL(library).href), ctx = penpot.createBuildContext(), shapes: Record<string, any> = {}, lost = new Set<string>();
  const r2 = (n: number) => Math.round(n * 100) / 100, uuid = (s: string) => { const h = createHash("sha1").update(s).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
  mkdirSync(work, { recursive: true }); const profile = mkdtempSync(join(work, "browser-")), b = await openBrowser(browser, profile);
  try {
    let p = await b.page(html, BOARDS[0]);
    const named: unknown = await p.ev(`typeof STATES!=='undefined'&&typeof setState==='function'?[...STATES].map((s)=>String((Array.isArray(s)?s[0]:s?.name??s?.value)??s)):[]`); await p.close();
    const all = [...new Set(Array.isArray(named) ? named.map(String) : [])], states: (string | null)[] = all.length ? all.slice(0, MAX_STATES) : [null]; if (all.length > MAX_STATES) lost.add(`the states after the first ${MAX_STATES}`);
    ctx.addFile({ name: title });
    for (const state of states) {
      ctx.addPage({ name: state ?? "Mockup" });
      for (const board of BOARDS) {
        p = await b.page(html, board); const where = state === null ? board.key : `${state}, ${board.key}`;
        let h = Math.max(board.h, Math.min(MAX_H, Number(await p.ev(`(${show})(${JSON.stringify(state)})`)) || 0)); if (h >= MAX_H) lost.add(`${where}: what lies below ${MAX_H} pixels`);
        if (h > board.h) { await p.size(h); await p.ev(`new Promise((r)=>{const t=Date.now(),f=()=>innerHeight===${h}||Date.now()-t>3000?r(1):setTimeout(f,20);f()})`); } // its bar at the bottom comes to the bottom
        await p.send("Emulation.setScriptExecutionDisabled", { value: true }); // from here on the page's own code changes nothing any more
        await p.ev(`(${prepare})()`); const tree = await p.ev(`(${measure})()`); for (const l of tree.lost) lost.add(l);
        const pictures = new Map<any, any>(), flat = (n: any): any[] => [n, ...(n.children ?? []).flatMap(flat)];
        for (const n of tree.children.flatMap(flat)) if (n.shot) {
          await p.ev(`(()=>{const s=document.createElement('style');s.id='only-shot';s.textContent=${JSON.stringify(only(n.shot))};document.head.append(s)})()`);
          const scale = n.w * n.h > 2e6 ? 1 : 2, shot = await p.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: n.y + n.h > h, clip: { x: n.x, y: n.y, width: n.w, height: n.h, scale } }); await p.ev("document.querySelector('#only-shot').remove()");
          pictures.set(n, ctx.getMediaAsImage(ctx.addFileMedia({ name: `${n.name}.png`, width: Math.max(1, Math.round(n.w * scale)), height: Math.max(1, Math.round(n.h * scale)) }, new Blob([Buffer.from(shot.data, "base64")], { type: "image/png" }))));
        }
        if (p.refused.size) lost.add(`${p.refused.size === 1 ? "a file" : `${p.refused.size} files`} the mockup loads from elsewhere (a mockup is one file)`);
        const add = (n: any, parent: string | null) => {
          let path = `${state}|${board.key}|${n.path}`; while (shapes[uuid(`${title}|${path}`)]) path += "~"; // the same id twice in the page
          const id = uuid(`${title}|${path}`), x = r2(n.x + board.x), y = r2(n.y), width = Math.max(0.5, r2(n.w)), height = Math.max(0.5, r2(n.h)), common: any = { id, name: n.name, x, y, width, height, ...(n.opacity < 1 ? { opacity: n.opacity } : {}) };
          const look = () => ({ fills: n.shot ? [{ fillOpacity: 1, fillImage: { ...pictures.get(n), keepAspectRatio: false } }] : n.fill ? [{ fillColor: n.fill.color, fillOpacity: n.fill.opacity }] : [], strokes: n.border ? [{ strokeStyle: n.border.style, strokeAlignment: "inner", strokeWidth: n.border.width, strokeColor: n.border.color, strokeOpacity: n.border.opacity }] : [], r1: n.radius[0], r2: n.radius[1], r3: n.radius[2], r4: n.radius[3],
            ...(n.shadow?.length ? { shadow: n.shadow.map((s: any, i: number) => ({ id: uuid(`${id}|shadow${i}`), style: s.inset ? "inner-shadow" : "drop-shadow", offsetX: s.x, offsetY: s.y, blur: s.blur, spread: s.spread, hidden: false, color: { color: s.color, opacity: s.opacity } })) } : {}) });
          const uniq = (f: (r: any) => string) => [...new Set(n.runs.filter((r: any) => r.text && r.text !== "\n").map(f))];
          shapes[id] = { board: where, kind: n.kind, name: n.name, element: n.path, parent, x, y, width, height, ...(n.runs ? { text: n.runs.map((r: any) => r.text).join(""), colors: uniq((r) => r.color), sizes: uniq((r) => String(r.size)), weights: uniq((r) => String(r.weight)) } : { colors: n.shot ? ["picture or gradient"] : n.fill ? [n.fill.color] : [], border: n.border?.color ?? null, radius: n.radius }) };
          if (n.kind === "rect") ctx.addRect({ ...common, ...look() });
          else if (n.kind === "text") {
            const style = (r: any) => { const [fontId, fontFamily] = (FONTS as any)[r.font], it = r.italic && r.font !== "mono"; return { fontId, fontFamily, fontVariantId: r.weight === 400 ? (it ? "italic" : "regular") : `${r.weight}${it ? "italic" : ""}`, fontSize: String(r.size), fontWeight: String(r.weight), fontStyle: it ? "italic" : "normal", lineHeight: String(r2(n.lineHeight)), letterSpacing: String(r2(r.spacing)), textTransform: r.transform, textDecoration: r.line, fills: [{ fillColor: r.color, fillOpacity: r.opacity }] }; };
            const paras: any[][] = [[]]; for (const r of n.runs) r.text === "\n" ? paras.push([]) : paras[paras.length - 1].push(r);
            ctx.addText({ ...common, growType: "fixed", content: { type: "root", verticalAlign: "top", children: [{ type: "paragraph-set", children: paras.map((rs) => ({ type: "paragraph", textAlign: n.align, textDirection: "ltr", ...style(rs[0] ?? n.runs[0]), children: (rs.length ? rs : [{ ...n.runs[0], text: "" }]).map((r) => ({ text: r.text, ...style(r) })) })) }] } });
          } else if (n.kind === "group") { ctx.addGroup(common); n.children.forEach((c: any) => add(c, id)); ctx.closeGroup(); }
          else { ctx.addBoard({ ...common, ...look(), showContent: false }); n.children.forEach((c: any) => add(c, id)); ctx.closeBoard(); }
        };
        add({ kind: "board", path: "board", name: `${board.name} ${board.w}`, x: 0, y: 0, w: board.w, h, opacity: 1, fill: tree.fill, border: null, radius: [0, 0, 0, 0], children: tree.children }, null);
        await p.close();
      }
      ctx.closePage?.();
    }
    ctx.closeFile(); writeFileSync(out, await penpot.exportAsBytes(ctx)); writeFileSync(`${out}.map.json`, JSON.stringify({ shapes })); done = { lost: [...lost], shapes: Object.keys(shapes).length };
  } finally { await b.close(); for (let i = 0; i < 10; i++) try { rmSync(profile, { recursive: true, force: true }); break; } catch { await Bun.sleep(300); } } // Windows: held for a moment; what stays, penpot.ts clears away
  return done!;
}

if (import.meta.main) {
  const [html, out, title, library, work] = process.argv.slice(2); let ends = false;
  const end = async (code: number) => { if (ends) return; ends = true; await endBrowsers(work).catch(() => {}); process.exit(code); }; // never without its browser
  { const parent = process.ppid, mark = bornMark(parent); setInterval(() => { if (!stillRuns(parent, mark)) void end(4); }, 1000).unref?.(); } // APAD ended hard: nobody waits for this any more
  process.on("SIGTERM", () => void end(4)); // APAD ends
  setTimeout(() => { console.log(JSON.stringify(done ?? { error: `drawing it took too long (${last})`, kind: ready ? "mockup" : "again" })); void end(0); }, limit(60_000)).unref?.();
  const r = await make(html, out, title, library, work).catch((e) => done ?? ({ error: String((e as Error)?.message ?? e).split("\n")[0].slice(0, 300), kind: ready ? "mockup" : "again" }));
  if (!ends) { console.log(JSON.stringify(r)); await end(0); } // else its answer is given
}
