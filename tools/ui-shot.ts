// tools/ui-shot.ts — headless-browser harness for checking the APAD UI (a Chromium-family browser over CDP).
//
// CLI:  ./apad ui-shot (= bun tools/ui-shot.ts) <url> <out-prefix> [--phone] [--wait-for JS] [--eval JS]... [--keep-profile]
//       → <out-prefix>-desktop.png (1280x800), with --phone also <out-prefix>-phone.png (390x844, DPR 2).
//       --eval runs JS in the page after load (awaited, value printed); --wait-for polls JS until truthy (10 s).
// Library:  const b = await launchBrowser(scratchDir); const p = await b.page(url); await p.shot(file); await b.close();
//
// Browser: $APAD_BROWSER (a command, e.g. "chromium"), else a Chromium-family browser on PATH, else (Windows) Edge or
// Chrome where they install, else a Chromium-family Flatpak (FLATPAK_IDS). The profile is a fresh dir under the given
// scratch dir (a Flatpak gets --filesystem for it: its /tmp is private). Everything started here is killed on close(), and
// without a close() when this process ends in any way (tools/test-guard.ts).
//
// Text of the screen checks (a program named ui-check*): on Linux their pages draw with the widths and heights of Windows'
// text (.github/fonts), so that a layout that fails only there fails here; APAD_TEST_FONT=system keeps the system's font
// (the hosted Linux job does). Not covered: monospace, signs the font lacks. Windows draws with its own; both print TEXT.
import "./help";
import { until } from "./wait";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { killChild, quietNetSelf } from "../server/os";
import { endNaming, tie } from "./test-guard";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const which = (c: string) => Bun.which(c) ?? "";
const FLATPAK_IDS = ["org.chromium.Chromium", "com.google.Chrome", "com.brave.Browser"];

export function browserCmd(profile: string, port: number, read: string[] = []): string[] {
  const flags = ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run",
    "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars", "about:blank"];
  if (process.env.APAD_BROWSER) return [...process.env.APAD_BROWSER.split(/\s+/).filter(Boolean), ...flags];
  for (const c of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "brave-browser", "brave", "microsoft-edge"]) if (which(c)) return [c, ...flags];
  if (process.platform === "win32") { // Windows: Edge is always there; Chrome if installed
    const pf = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean) as string[];
    for (const rel of [["Microsoft", "Edge", "Application", "msedge.exe"], ["Google", "Chrome", "Application", "chrome.exe"]])
      for (const b of pf) { const p = require("node:path").join(b, ...rel); if (require("node:fs").existsSync(p)) return [p, ...flags]; }
  }
  if (which("flatpak")) for (const id of FLATPAK_IDS)
    if (Bun.spawnSync(["flatpak", "info", id], { stdout: "ignore", stderr: "ignore" }).exitCode === 0) return ["flatpak", "run", "--env=ZYPAK_ZYGOTE_STRATEGY_SPAWN=0" /* see ZYPAK in server/penpotmake.ts */, `--filesystem=${profile}`, ...read.map((d) => `--filesystem=${resolve(d)}:ro`), id, ...flags]; // a Flatpak browser reads only the folders it is given (Chrome's gets no /tmp)
  throw new Error("no Chromium-family browser found (set APAD_BROWSER)");
}

const CHECKS = /^ui-check[\w-]*\.ts$/.test(basename(Bun.main)), FONTS = join(import.meta.dir, "..", ".github", "fonts");
/** The height of a line of Segoe UI, as Windows' Edge measures it at 1000 px: 1079 above the base line, 251 below. */
const ASCENT = "107.9%", DESCENT = "25.1%", TEXT = "Your work is copied to your own private GitHub repository every few minutes.";
/** The script that gives a page Windows' text, or "" where the system's own is used. From bytes, as the page's security
 *  policy refuses a font by address; such a font is ready at once, so no page is ever measured without it. */
const windowsText = ((): string => {
  if (!CHECKS || process.platform !== "linux" || process.env.APAD_TEST_FONT === "system" || !existsSync(FONTS)) return ""; // a package carries no fonts
  const face = (file: string, weight: number) => [readFileSync(join(FONTS, file)).toString("base64"), weight];
  return `(()=>{if(window!==top)return;for(const [b,weight] of ${JSON.stringify([face("selawk.woff2", 400), face("selawksb.woff2", 600), face("selawkb.woff2", 700)])}){
    const f=new FontFace("Windows text",Uint8Array.from(atob(b),(c)=>c.charCodeAt(0)).buffer,{weight:String(weight),ascentOverride:"${ASCENT}",descentOverride:"${DESCENT}",lineGapOverride:"0%"});
    if(f.status!=="loaded")throw new Error("the test font was not ready at once: "+f.status);document.fonts.add(f)}
    const s=new CSSStyleSheet();s.replaceSync('body{font-family:"Windows text",system-ui,"Segoe UI",sans-serif!important}');document.adoptedStyleSheets=[...document.adoptedStyleSheets,s]})()`;
})();

async function freePort(): Promise<number> {
  const s = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const p = s.port; s.stop(true); return p;
}

/** Every `Page.waitFor` that gave up. It waits until what is awaited is there, so giving up is a failure also where the
 *  result is thrown away: the run ends red (uicheck names them in a check of its own). */
export const gaveUp: string[] = [];
process.on("exit", () => { if (gaveUp.length) process.exitCode = 1; }); // also after a part's own process.exit(0)

export interface Page {
  send(method: string, params?: any): Promise<any>;
  ev(expr: string): Promise<any>;
  shot(file: string): Promise<void>;
  waitFor(expr: string, ms?: number): Promise<boolean>;
  viewport(w: number, h: number, dpr?: number, mobile?: boolean): Promise<void>;
  key(key: string, o?: { code?: string; vk?: number; mod?: number; text?: string }): Promise<void>;
  type(s: string): Promise<void>;
  click(selector: string): Promise<boolean>;
  term(): Promise<string>; // APAD: xterm buffer text via window.apad.term
  close(): Promise<void>;
}

/** `o.read`: folders the browser must be able to read (files given to a file field); only a Flatpak browser needs them. */
export async function launchBrowser(scratch: string, o: { read?: string[] } = {}) {
  mkdirSync(scratch, { recursive: true });
  const profile = mkdtempSync(join(resolve(scratch), "ui-shot-profile-"));
  const port = await freePort();
  tie("browser", profile);
  // setsid: own process group, so close() can take the whole browser tree down by pgid
  // Windows: no process groups — close() ends the tree with taskkill /T
  const proc = Bun.spawn(process.platform === "win32" ? browserCmd(profile, port, o.read) : ["setsid", ...browserCmd(profile, port, o.read)], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  if (!(await until(async () => (await fetch(`${base}/json/version`)).ok, 20000, 150, "the browser answers"))) throw new Error("the test browser did not start");
  const pages: Page[] = [];
  const browser = {
    async page(url: string, init?: string): Promise<Page> { // init: a script run in the page before its own scripts
      const t: any = await (await fetch(`${base}/json/new?about:blank`, { method: "PUT" })).json();
      const ws = new WebSocket(t.webSocketDebuggerUrl);
      await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
      let id = 0;
      const pend = new Map<number, (d: any) => void>();
      ws.onmessage = (m) => { const d = JSON.parse(m.data as string); if (d.id && pend.has(d.id)) { pend.get(d.id)!(d); pend.delete(d.id); } };
      const send = (method: string, params: any = {}) => new Promise<any>((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
      const ev = async (expr: string) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description ?? null; };
      const key: Page["key"] = async (k, o = {}) => {
        const base = { key: k, code: o.code ?? k, windowsVirtualKeyCode: o.vk ?? 0, modifiers: o.mod ?? 0 };
        await send("Input.dispatchKeyEvent", { type: "keyDown", ...base, text: o.text });
        await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
      };
      const p: Page = {
        send, ev, key,
        async shot(file) { const r = await send("Page.captureScreenshot", { format: "png" }); await Bun.write(file, Buffer.from(r.result.data, "base64")); },
        // a throwing/syntax-error expression counts as false (ev() would return the error text, which is truthy)
        async waitFor(expr, ms = 10000) { const ok = await until(async () => (await ev(`(()=>{try{return !!(${expr})}catch(e){return false}})()`)) === true, ms, 100, expr); if (!ok) gaveUp.push(expr.replace(/\s+/g, " ").slice(0, 200)); return ok; },
        async viewport(w, h, dpr = 1, mobile = false) { await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile }); },
        async type(s) { for (const ch of s) { if (ch === "\n") await key("Enter", { vk: 13, text: "\r" }); else await key(ch, { code: "", text: ch }); } },
        async click(sel) { return !!(await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;e.click();return true})()`)); },
        term: () => ev(`(()=>{const t=window.apad&&window.apad.term;if(!t)return '';const b=t.buffer.active;const o=[];for(let i=0;i<b.length;i++){const l=b.getLine(i);o.push(l?l.translateToString(true):'')}return o.join('\\n')})()`),
        async close() { try { await fetch(`${base}/json/close/${t.id}`); } catch {} ws.close(); },
      };
      await send("Page.enable"); await send("Runtime.enable");
      await p.viewport(1280, 800);
      if (windowsText) await send("Page.addScriptToEvaluateOnNewDocument", { source: windowsText });
      if (init) await send("Page.addScriptToEvaluateOnNewDocument", { source: init });
      await send("Page.navigate", { url });
      pages.push(p);
      return p;
    },
    async close() {
      for (const p of pages) await p.close().catch(() => {});
      for (const s of ["SIGTERM", "SIGKILL"] as const) {
        if (process.platform === "win32") killChild(proc);
        else try { process.kill(-proc.pid, s); } catch {}
        if (await Promise.race([proc.exited.then(() => true), Bun.sleep(3000).then(() => false)])) break;
      }
      await Bun.sleep(300);
      if (process.platform === "win32") killChild(proc);
      else { try { process.kill(-proc.pid, "SIGKILL"); } catch {} await endNaming([{ kind: "browser", path: profile }]); } // a Flatpak's pages run outside that group
      for (let i = 0; i < 10; i++) { try { rmSync(profile, { recursive: true, force: true }); break; } catch { await Bun.sleep(500); } } // Windows: files stay locked briefly
    },
    pid: proc.pid, profile,
  };
  if (CHECKS) { // the size of one text, on every system: what these pages draw with, to compare with another run's
    const p = await browser.page("about:blank"), size = /^[\d.]+ x [\d.]+ px$/; let said = "";
    await until(async () => size.test(said = String(await p.ev(`(()=>{const e=document.createElement("span");e.style.cssText='position:absolute;white-space:nowrap;font-size:13px;line-height:normal${windowsText ? "" : `;font-family:system-ui,"Segoe UI",sans-serif`}';e.textContent=${JSON.stringify(TEXT)};document.body.append(e);${windowsText ? `if(!getComputedStyle(e).fontFamily.startsWith('"Windows text"')||[...document.fonts].filter((f)=>f.family.includes("Windows text")&&f.status==="loaded").length!==3)return "the page does not have the test font";` : ""}const r=e.getBoundingClientRect();return r.width.toFixed(1)+" x "+r.height.toFixed(1)+" px"})()`))), 10000, 100, "the browser measures a text");
    await p.close(); pages.splice(pages.indexOf(p), 1);
    if (!size.test(said)) { await browser.close(); throw new Error(`the text of the test browser could not be measured: ${said}`); }
    console.error(`text: ${windowsText ? "Windows' measures" : "the system's font"}; ${TEXT.length} letters at 13 px are ${said}`);
  }
  return browser;
}

if (import.meta.main) {
  const a = process.argv.slice(2);
  const pos = a.filter((x, i) => !x.startsWith("--") && !["--eval", "--wait-for"].includes(a[i - 1]));
  const [url, out] = pos;
  if (!url || !out) { console.error("usage: bun tools/ui-shot.ts <url> <out-prefix> [--phone] [--wait-for JS] [--eval JS]..."); process.exit(2); }
  const evals = a.flatMap((x, i) => (x === "--eval" ? [a[i + 1]] : []));
  const waitFor = a[a.indexOf("--wait-for") + 1] && a.includes("--wait-for") ? a[a.indexOf("--wait-for") + 1] : "document.readyState === 'complete'";
  const b = await launchBrowser(join(resolve(out, ".."), ".ui-shot"));
  try {
    const p = await b.page(url);
    const shoot = async (name: string) => {
      if (!(await p.waitFor(waitFor))) console.error(`ui-shot: wait-for timed out (${name})`);
      for (const e of evals) console.log(`eval ${name}: ${JSON.stringify(await p.ev(e))}`);
      await Bun.sleep(500);
      await p.shot(`${out}-${name}.png`);
      console.log(`ui-shot: wrote ${out}-${name}.png`);
    };
    await shoot("desktop");
    if (a.includes("--phone")) { await p.viewport(390, 844, 2, true); await p.send("Page.reload"); await Bun.sleep(800); await shoot("phone"); }
  } finally { await b.close(); }
}
