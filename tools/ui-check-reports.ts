// D123 S5 + S10 for ./apad uicheck: the Problem reports page and the page's own errors, driven in the browser as a user
// does, against a real server whose GitHub is the local stand-in (tools/github-standin.ts; APAD_NO_FETCH is set, so
// nothing reaches the real one). The server's journal is seeded with faults of each kind (ready, security, waiting for
// a repeat, not APAD's) before it starts.
//  privacy: nothing reaches GitHub while reports are off, nor after Ask me each time until the user opened a report to
//           post it (then only whose sign-in it is); the page asks /api/reports/send only from a shown report's one leading button.
//  text:    the preview is word for word what the stand-in GitHub receives (an issue, a comment, and a private report);
//           a text that changed after it was shown (409 changed) is shown again with a note, and posted only after a
//           second yes; a ticket that is over is renewed in silence only for exactly what is on screen.
//  request: D123 l and m: with reports off, "Report this one" and "Report a problem" lead to one report with its account,
//           repository and "Public"; no Enter but one pressed on the leading button itself posts; reports stay off.
//  list:    D123 l: the report in plain words is compared with its exact text for every kind of report, every flow, part and
//           value a report can hold: each line of the text has its entry, no value is left out, altered or shown like another.
//  table:   each case of a report that cannot simply be posted, in its words, at 1280, 390 and 360 (staged answers).
//  new:     what an install that turned reports on under an older text sees: what is new, first; a report that holds it has no
//           button that posts before the user agreed; a problem that stays here says why; each sign of the recorder in words.
//  page:    the consent text word for word with its three choices; Not now / Turn on; Escape closes a preview and
//           not the menu; Not this one; Stop reporting asks, then turns them off.
//  S10:     an error thrown by the page's own code is listed (GET /api/faults and the page's list); a stack from an
//           extension is never sent; at most 10 a minute leave the page; quoted text and a URL's query never do.
import "./help";
import { NO_AGENTS } from "./suite";
import { until } from "./wait";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { githubStandIn } from "./github-standin";
import { FaultJournal, places, reportVocab, type FaultRecord } from "../server/faults";
import { CONSENT_TEXT, NOT_ELIGIBLE, originRepo } from "../server/reports";
import { NOT_THE_PAGE } from "../server/reports-api";
import * as R from "../server/report-schema";
import { FLOWS } from "../server/flows";
import { safetyAnswered } from "./safety-answered";
import { startTestServer } from "./test-server";
import { menuButton, openMenu, openMenuPage } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
export const CONSENT = "When APAD or its playbook keeps failing in the same way, APAD can tell its developer by opening a public GitHub issue under your GitHub name. Only this: a title and a number for the problem, the same for everyone who has it; the versions of APAD, Bun (the program APAD runs on) and Claude Code, and your kind of system; what went wrong, the place in APAD's program it came from, and roughly how often, in how many sessions and since when it was seen; for an error: the kind of error and its message, cut down to APAD's own words; without an error: what APAD was doing, its last steps, what it waited for, how long, how much of the processor and memory it used, and whether the computer had slept; a fault a session found in APAD or its playbook; your answers, when you report a problem yourself; the names of your files, folders, projects or computer, or your user name on it; what is in your files and sessions; secrets, such as passwords and keys; Anyone can read these issues and see who opened them. GitHub does not let you delete an issue you opened, but you can edit it. A problem that touches security goes to the developer privately instead, and only when you say so. You see each report before it is sent unless you choose to send automatically, and you can stop at any time here.";

// in the page before its scripts: every call to /api/* (method, path, body of /api/faults), window.open recorded and
// never opened, and switches for the next answer: a Send refused as changed, a ticket the server does not know
const INIT = `(() => {
  const f = window.fetch; window.__calls = []; window.__opened = [];
  window.open = (u) => { window.__opened.push(String(u)); return null; };
  window.fetch = async (u, o) => {
    const path = String(u).split('?')[0]; if (path.startsWith('/api/')) window.__calls.push({ m: (o && o.method) || 'GET', p: path, b: path === '/api/faults' && o ? o.body : undefined });
    if (path === '/api/reports/preview' && window.__delayPreview) { const ms = window.__delayPreview; window.__delayPreview = 0; await new Promise((ok) => setTimeout(ok, ms)); }
    if (path === '/api/reports' && window.__holdList) await new Promise((ok) => { window.__letList = ok; });
    if (path === '/api/reports/send' && window.__tamperOnce) { window.__tamperOnce = false; return new Response(JSON.stringify({ error: 'changed', state: 'changed' }), { status: 409, headers: { 'content-type': 'application/json' } }); }
    const r = await f(u, o);
    if (path === '/api/reports/ticket' && window.__staleOnce && r.ok) { window.__staleOnce = false; const j = await r.clone().json(); j.ticket = '0'.repeat(64); return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }); }
    return r;
  };
})();`;

export async function reportsPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; apadDir: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, APAD_DIR = o.apadDir, S = join(o.tmp, "reports"), home = join(S, "home"), st = join(S, "state"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts");
  for (const d of [home, st, join(root, "p1")]) mkdirSync(d, { recursive: true });
  const repo = originRepo(APAD_DIR, APAD_DIR);
  if (!repo) { check("problem reports page: this checkout's origin names its GitHub repository (a development checkout sends only for the owner of its origin)", false, "no GitHub origin"); return; }
  const v = reportVocab(APAD_DIR, st);
  if (!v) { check("problem reports page: this checkout has a report vocabulary", false, "none"); return; }
  const gh = githubStandIn(); gh.setLogin(repo.split("/")[0]);
  const TOKEN = ["fake", "reports", "page", "token", "0123456789abcdef"].join("-");
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);
if (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }
if (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings"); process.exit(0); }
setInterval(() => {}, 1000);
`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n## GitHub\n- artifact_copies: no\n- token: ${TOKEN}\n`); // nothing here is kept on GitHub: whose the token is need not be asked
  // the journal the server finds: a fault ready to send, one at a security site, one seen once, one of this computer
  const H = 3600_000, t = Date.now(), fr = (fn: string) => `${join(APAD_DIR, "server", "main.ts")}:${fn}`;
  const rec = (x: Partial<FaultRecord>): FaultRecord => ({ v: 1, source: "server", kind: "exception", errorClass: "TypeError", errno: "", message: "x is not a function", frames: [fr("api")], where: "", time: t, ...x });
  const j = new FaultJournal(st, places(), v), three = (r: FaultRecord) => { j.add(r, "run-a", t - 3 * H); j.add(r, "run-b", t - 2 * H); return j.add(r, "run-b", t - H); };
  const sigReady = three(rec({})), sigSec = three(rec({ errorClass: "RangeError", message: "bad token", frames: [fr("tokenOk")] }));
  const sigLink = three(rec({ errorClass: "EvalError", message: "bad call" }));
  // two faults whose issue already exists on the stand-in GitHub: one open (a thumbs-up there), one closed and not released yet
  const sigExist = three(rec({ errorClass: "URIError", message: "bad uri" })), sigFix = three(rec({ errorClass: "ReferenceError", message: "not defined" }));
  const sigWait = j.add(rec({ errorClass: "SyntaxError", message: "unexpected end", frames: [fr("newProject")] }), "run-a", t - H), sigEnv = three(rec({ errno: "ENOSPC", message: "no space left", frames: [fr("serveStatic")] }));
  // for the report the user asks for: one seen once; and one whose report turns up on GitHub between the look and the yes
  const sigOnce = j.add(rec({ errorClass: "AggregateError", message: "seen once", frames: [fr("serveStatic")] }), "run-a", t - H), sigMeet = three(rec({ errorClass: "TypeError", message: "met there", frames: [fr("newProject")] }));
  // what the recorder saw: APAD hung (ready to send), and one that stays on this computer
  const blank = { errorClass: "", message: "", frames: [] as string[] }, steps = [{ flow: "notes-round", step: "sync", times: 1 }];
  const sigHang = three(rec({ ...blank, kind: "stall", seen: { sign: "loop-in-step", flow: "notes-round", steps, ended: "restarted", lasted: 200_000 } })), sigStays = three(rec({ ...blank, kind: "repeat", seen: { sign: "repeat", flow: "git-check", steps } }));
  j.flush();
  const marker = (sig: string) => `<!-- apad-report v1 -->\n<!-- apad-sig: ${sig} -->\nreported earlier`;
  gh.issue(repo, "[report] earlier", marker(sigExist)); gh.issue(repo, "[report] earlier, fixed", marker(sigFix), { state: "closed", labels: ["fixed-unreleased"] });
  const env: Record<string, string> = { ...process.env as any, APAD_TEST: "1", APAD_TEST_GH: "none", APAD_TEST_GITHUB_API: gh.url, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1",
    APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" };
  if (!existsSync(join(APAD_DIR, "agentic-pipeline-playbook", "templates", "project"))) env.APAD_PLAYBOOK_DIR = join(APAD_DIR, "server", "fixtures", "playbook");
  for (const k of ["CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
  let proc: Bun.Subprocess | null = null, log = "";
  const pages: Page[] = [];
  let base = "", tok = "";
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { authorization: "Bearer " + tok, "content-type": "application/json", origin: base }, body: body === undefined ? undefined : JSON.stringify(body) }); let x: any = null; try { x = await r.json(); } catch {} return { status: r.status, j: x }; };
  try {
    safetyAnswered(st, cfg); // else its card asks GitHub whose the saved token is
    const s = await startTestServer({ config: cfg, state: st, env, onProc: (p) => { proc = p; }, onLog: (t) => { log = (log + t).slice(-3000); } }).catch((e) => e as Error);
    if (s instanceof Error) { check("problem reports page: the test server started", false, s.message); return; }
    base = s.base; tok = s.token;
    // the report names the Claude Code version once the server has looked at Claude Code: wait, so the text stays put
    await until(async () => !(!(await call("GET", "/api/claude")).j?.version));
    const p = await b.page(`${base}/?token=${encodeURIComponent(tok)}`, INIT); pages.push(p);
    await p.waitFor(`${menuButton} && !document.body.classList.contains('locked')`, 10000);
    const calls = async (path: string) => Number(await p.ev(`window.__calls.filter((c)=>c.p===${JSON.stringify(path)}).length`));
    const rowSel = (sig: string, cls: string) => `#reports-sec li[data-sig="${sig}"] .${cls}`;
    const clickIn = (sel: string) => p.ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;e.click();return true})()`);
    const ghCalls = () => gh.seen.filter((x) => x.host === "api").length, ghMore = () => gh.seen.filter((x) => x.host === "api" && x.path !== "/user").length; // (whose sign-in it is: asked when a report is opened to be posted)
    const text = async (sel: string) => String(await p.ev(`(document.querySelector(${JSON.stringify(sel)})||{}).textContent||''`)), one = (x: string) => x.replace(/\s+/g, " ").trim();
    const enter = (repeat = false) => p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", autoRepeat: repeat }).then(() => p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }));
    const posts = () => gh.seen.filter((x) => x.host === "api" && x.method === "POST").length;
    const fresh = await b.page(`${base}/?token=${encodeURIComponent(tok)}`, `${INIT}window.__holdList=true;`); pages.push(fresh); await fresh.waitFor(`${menuButton} && !document.body.classList.contains('locked')`, 10000);
    await fresh.ev(`(()=>{${openMenu};return 1})()`); await Bun.sleep(400); await fresh.ev(`(()=>{${openMenuPage("reports")};return 1})()`); await fresh.waitFor("window.__letList", 5000); const first1 = String(await fresh.ev(`document.getElementById('reports-sec').innerText.replace(/\\s+/g,' ')`));
    for (const [w, h, d, mob] of [[1280, 800, 1, false], [360, 740, 3, true]] as const) { await fresh.viewport(w, h, d, mob); await Bun.sleep(200); await shot(fresh, `page-loading-the-first-time-${w}`); }
    await fresh.ev("window.__holdList=false;window.__letList();1"); const cameIn = await fresh.waitFor(`document.querySelectorAll('#reports-sec li.rep-row').length === 11`, 8000); await fresh.close();
    check("problem reports page: while its list loads for the first time it says so and claims nothing of what was seen or sent; the list then comes by itself", /Loading…/.test(first1) && !/No problems|Nothing sent|Problem reports are/.test(first1) && cameIn, first1);
    await p.ev(`(()=>{${openMenu};return 1})()`); await Bun.sleep(400);
    await p.ev(`(()=>{${openMenuPage("reports")};return 1})()`);
    const listed = await p.waitFor(`document.querySelectorAll('#reports-sec li.rep-row').length === 11`, 8000);

    // ---- off: the consent card, rows to look at, nothing sendable, nothing to GitHub ----
    const off = JSON.parse(String(await p.ev(`JSON.stringify({ card: !document.getElementById('rep-optin').hidden, text: [...document.querySelectorAll('#rep-consent > dd')].map((d)=>{ const c = d.cloneNode(true); c.querySelectorAll('li').forEach((x)=>x.prepend(' '));c.querySelectorAll('li').forEach((x)=>x.append(';')); return c.textContent; }).join(' ').replace(/\\s+/g, ' ').trim(), dangling: [...document.querySelectorAll('#rep-consent > dd')].filter((d)=>/:\\s*$/.test(d.textContent)).length, labels: [...document.querySelectorAll('#rep-consent dt')].map((d)=>d.textContent), once: document.getElementById('rep-list-say').checkVisibility() && document.getElementById('rep-list-say').textContent, strong: [...document.querySelectorAll('#rep-consent strong')].map((d)=>d.textContent), badges: [...document.querySelectorAll('#reports-sec .rep-st')].map((b)=>b.textContent),
      buttons: [...document.querySelectorAll('#rep-optin button')].map((b)=>b.textContent+(b.classList.contains('primary')?'*':'')), sends: document.querySelectorAll('#reports-sec .rep-send, #reports-sec .rep-pv-send').length,
      shows: document.querySelectorAll('#reports-sec .rep-show').length, on: !document.getElementById('rep-on').hidden, stop: document.getElementById('rep-stop').getClientRects().length > 0 })`)));
    await shot(p, "reports-optin");
    await clickIn(rowSel(sigReady, "rep-show"));
    const pvOff = await p.waitFor(`document.querySelector('${rowSel(sigReady, "rep-pv-body")}')`, 5000);
    const shownOff = String(await p.ev(`document.querySelector('${rowSel(sigReady, "rep-pv-body")}').textContent`)), srvPv = (await call("GET", `/api/reports/preview?sig=${sigReady}`)).j;
    const offButtons = Number(await p.ev(`document.querySelectorAll('#reports-sec .rep-pv-send, #reports-sec .rep-pv-alt').length`));
    check("problem reports page, off (the default): the consent card shows the consent text word for word (in labelled groups, none ending in a dangling colon, public and under your GitHub name emphasised); that APAD sends none of these by itself stands once under the heading, and an entry has a word of its own only where it differs; with Ask me each time (the default, first) · Send automatically · Not now; every row can be looked at, none can be sent; its text is the server's; nothing reached GitHub",
      listed && off.card && off.text === CONSENT && off.dangling === 0 && off.labels.join('|') === "Public|In a report|Never in a report|Who can see it|Your control" && off.once === "APAD sends none of these by itself. You can open one and post it." && off.strong.join('|') === 'public|under your GitHub name' && off.badges.filter((t) => !/Not caused by APAD/.test(t)).every((t) => t === "" || t === "Stays on this computer") && off.badges.filter((t) => !t).length === 9 && off.buttons.join("|") === "Ask me each time*|Send automatically|Not now" && off.sends === 0 && off.shows === 11 && !off.on && !off.stop && pvOff && shownOff === srvPv?.body && offButtons === 0 && ghCalls() === 0 && (await calls("/api/reports/send")) === 0,
      JSON.stringify({ listed, off, pvOff, same: shownOff === srvPv?.body, offButtons, gh: gh.seen.map((x) => x.path) }));
    const noClose = !(await p.ev(`!!document.querySelector('#reports-sec .rep-pv-close')`)), hide = [await p.ev(`document.querySelector('${rowSel(sigReady, "rep-line")}').getAttribute('aria-expanded')`), /Hide/.test(await text(rowSel(sigReady, "rep-line")))];
    await clickIn(rowSel(sigReady, "rep-line")); await Bun.sleep(200);
    const closed = JSON.parse(String(await p.ev(`JSON.stringify({ pv: !!document.querySelector('#reports-sec .rep-pv'), focus: document.activeElement && document.activeElement.className })`)));
    check("problem reports page: the entry itself hides its report again, by its arrow alone (no word and no second button beside it), and keeps the focus", noClose && hide[0] === "true" && !hide[1] && !closed.pv && closed.focus === "rep-line rep-show", JSON.stringify({ noClose, hide, closed }));
    // a preview closed, or another row's opened, while it loads: its late answer is dropped (no error, no wrong text)
    const fA = await calls("/api/faults");
    await p.ev(`window.__delayPreview = 800; 1`); await clickIn(rowSel(sigReady, "rep-show")); await Bun.sleep(100); await clickIn(rowSel(sigReady, "rep-show")); await Bun.sleep(1300);
    const closedLate = JSON.parse(String(await p.ev(`JSON.stringify({ pv: !!document.querySelector('#reports-sec .rep-pv'), faults: window.__calls.filter((c)=>c.p==='/api/faults').length })`)));
    await p.ev(`window.__delayPreview = 800; 1`); await clickIn(rowSel(sigReady, "rep-show")); await Bun.sleep(100); await clickIn(rowSel(sigLink, "rep-show"));
    await p.waitFor(`document.querySelector('${rowSel(sigLink, "rep-pv-body")}')`, 5000); await Bun.sleep(1200);
    const other = JSON.parse(String(await p.ev(`JSON.stringify({ rows: [...document.querySelectorAll('#reports-sec .rep-pv')].map((b)=>b.closest('li').dataset.sig), body: (document.querySelector('${rowSel(sigLink, "rep-pv-body")}')||{}).textContent||'', faults: window.__calls.filter((c)=>c.p==='/api/faults').length })`)));
    // Copy where the browser gives no clipboard (plain http from another device): the fallback, said, no error
    // a real click (a user's gesture: the copy command needs one); the copy event records what was focused and selected
    await p.ev(`(()=>{Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true});window.__copied=null;document.addEventListener('copy',()=>{const a=document.activeElement;window.__copied={helper:!!(a&&a.classList.contains('rep-copy-helper')),inDialog:!!(a&&a.closest('dialog[open]')),text:a&&a.value!=null?a.value.slice(a.selectionStart,a.selectionEnd):''}},{capture:true,once:true});return 1})()`);
    const want = String(await p.ev(`document.querySelector('${rowSel(sigLink, "rep-pv-title")}').textContent + '\\n\\n' + document.querySelector('${rowSel(sigLink, "rep-pv-body")}').textContent`));
    const at = JSON.parse(String(await p.ev(`JSON.stringify((()=>{const e=document.querySelector('${rowSel(sigLink, "rep-pv-copy")}');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})())`)));
    for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
    await p.waitFor(`/Copied|did not allow copying/.test((document.querySelector('${rowSel(sigLink, "rep-pv-msg")}')||{}).textContent||'')`, 3000);
    const copied = JSON.parse(String(await p.ev(`JSON.stringify({ c: window.__copied, msg: (document.querySelector('${rowSel(sigLink, "rep-pv-msg")}')||{}).textContent||'', focus: document.activeElement && document.activeElement.className, helperLeft: !!document.querySelector('.rep-copy-helper') })`)));
    const copyMsg = !!copied.c && copied.c.helper && copied.c.inDialog && copied.c.text === want && copied.msg === "Copied." && copied.focus === "rep-pv-copy" && !copied.helperLeft;
    await Bun.sleep(300); const fB = await calls("/api/faults");
    await clickIn(rowSel(sigLink, "rep-line"));
    check("problem reports page: a preview closed while it loads stays closed and its late answer throws nothing; another row opened meanwhile keeps its own text; Copy without a clipboard copies through a helper field inside the open dialog (focused, holding exactly the title, a blank line and the body when the copy happens), then says Copied. and gives the focus back to Copy; no page error is recorded",
      !closedLate.pv && closedLate.faults === fA && other.rows.join() === sigLink && other.body.includes(sigLink) && !other.body.includes(sigReady) && copyMsg && fB === fA, JSON.stringify({ fA, fB, closedLate, other: { rows: other.rows, hasWait: other.body.includes(sigLink), hasReady: other.body.includes(sigReady) }, copyMsg, copied: { ...copied, c: copied.c && { ...copied.c, text: copied.c.text === want ? '(the title, a blank line and the body)' : copied.c.text.slice(0, 80) } } }));
    await p.ev(`(()=>{document.getElementById('rep-notnow').click();return 1})()`); await Bun.sleep(200);
    const nn = JSON.parse(String(await p.ev(`JSON.stringify({ card: !document.getElementById('rep-optin').hidden, line: !document.getElementById('rep-off').hidden, focus: document.activeElement && document.activeElement.id })`)));
    await shot(p, "reports-off");
    await p.ev(`(()=>{document.getElementById('rep-turnon').click();return 1})()`); await Bun.sleep(200);
    const back = JSON.parse(String(await p.ev(`JSON.stringify({ card: !document.getElementById('rep-optin').hidden, focus: document.activeElement && document.activeElement.id })`)));
    check("problem reports page: Not now keeps them off and leaves the way to turn them on (focus on it); Turn on shows the choice again (focus on Ask me each time)",
      !nn.card && nn.line && nn.focus === "rep-turnon" && back.card && back.focus === "rep-ask", JSON.stringify({ nn, back }));

    // ---- off, and the user asks for one report (D123 l): shown with everything the yes needs; no Enter but one on
    //      Post it itself posts; afterwards reports are still off ----
    const login = repo.split("/")[0];
    await clickIn(rowSel(sigOnce, "rep-show")); await p.waitFor(`document.querySelector('${rowSel(sigOnce, "rep-pv-ask")}')`, 5000);
    const askable = { yet: await text(rowSel(sigOnce, "rep-pv-yet")), button: await text(rowSel(sigOnce, "rep-pv-ask")), post: await p.ev(`!!document.querySelector('#reports-sec .rep-pv-send')`), gh: ghCalls() };
    await clickIn(rowSel(sigOnce, "rep-pv-ask"));
    const offered = await p.waitFor(`document.querySelector('${rowSel(sigOnce, "rep-pv-send")}') && document.activeElement && document.activeElement.classList.contains('rep-pv')`, 8000);
    const facts = one(await text(rowSel(sigOnce, "rep-facts"))), btn = JSON.parse(String(await p.ev(`JSON.stringify((()=>{const b=document.querySelector('${rowSel(sigOnce, "rep-pv-send")}'),g=(e)=>getComputedStyle(e).backgroundColor,q=document.querySelector('${rowSel(sigOnce, "rep-pv-quiet")}');return {t:b&&b.textContent,auto:!!b&&b.autofocus,alone:!!b&&[...b.closest('.rep-pv').querySelectorAll('button,a')].filter((e)=>g(e)===g(b)).length===1&&g(b)===g(document.getElementById('rep-ask')),far:!!b&&!!q&&q.getBoundingClientRect().top-b.getBoundingClientRect().bottom>=14,copy:!!document.querySelector('${rowSel(sigOnce, "rep-pv-copy")}')}})())`)));
    const onceT = await text(rowSel(sigOnce, "rep-pv-title")), onceB = await text(rowSel(sigOnce, "rep-pv-body"));
    await shot(p, "reports-one-while-off");
    check("one report while reports are off: a row offers Show me the report, says that nothing is posted by that, and gives no way to post yet; then the report is shown with who can read it (Public: anyone can read it), the repository, the account, that it cannot be deleted, that only this one is posted, and its whole title and text; the button says that it posts publicly and as whom, is the only one that stands out, in a row of its own, and does not have the focus; GitHub was asked only whose sign-in it is",
      askable.button === "Show me the report" && askable.yet === "Nothing is posted yet." && !askable.post && askable.gh === 0 && offered && /Public: anyone can read it/.test(facts) && facts.includes(`GitHub, as a new issue of ${repo}`) && facts.includes(`${login}, the GitHub account saved in Sign-in & secrets`) && /You cannot delete it/.test(facts) && /The developer may answer there; GitHub tells you/.test(facts) && await text(rowSel(sigOnce, "rep-pv-only")) === "Only this one is posted. Problem reports stay off." && btn.t === `Post publicly as ${login}` && !btn.auto && btn.alone && btn.far && !!onceT && onceB.includes(sigOnce) && ghMore() === 0,
      JSON.stringify({ askable, offered, facts, btn, onceT, more: ghMore() }));
    // Enter where the focus lands, Enter held down on the button itself, Enter once the menu is closed (as in the terminal)
    const sends0 = await calls("/api/reports/send");
    await enter(); await enter(true);
    await p.ev(`document.querySelector('${rowSel(sigOnce, "rep-pv-send")}').focus();1`); await enter(true); await Bun.sleep(150); const held = await calls("/api/reports/send");
    await p.ev(`document.getElementById('menu-close').click();1`); await p.waitFor(`!document.getElementById('menu').open`, 3000); await enter(); await Bun.sleep(150);
    const closedMenu = await calls("/api/reports/send"), nothing = posts();
    await p.ev(`(()=>{${openMenu};return 1})()`); await Bun.sleep(400); await p.ev(`(()=>{${openMenuPage("reports")};return 1})()`);
    const waits = await p.waitFor(`!document.getElementById('rep-wait').hidden && /^Review and post$/.test((document.querySelector('#rep-wait-list li[data-sig="${sigOnce}"] .rep-st')||{}).textContent||'') && document.querySelector('${rowSel(sigOnce, "rep-send")}')`, 8000);
    check("one report while off: an Enter where the report opened, one held down (also on the button that posts) and one after the menu was closed post nothing; the row then waits for the user's yes and can be opened again",
      sends0 === 0 && held === 0 && closedMenu === 0 && nothing === 0 && waits, JSON.stringify({ sends0, held, closedMenu, nothing, waits, badge: await text(rowSel(sigOnce, "rep-st")) }));
    await clickIn(rowSel(sigOnce, "rep-send")); await p.waitFor(`document.querySelector('${rowSel(sigOnce, "rep-pv-send")}')`, 8000);
    await p.ev(`document.querySelector('${rowSel(sigOnce, "rep-pv-send")}').focus();1`); await enter(); // pressed on that button itself: this is the yes
    const onceDone = await p.waitFor(`/^Issue #\\d+ \\(public\\)$/.test((document.querySelector('#rep-sent li[data-sig="${sigOnce}"] .rep-st')||{}).textContent||'')&&document.querySelectorAll('#reports-sec li[data-sig="${sigOnce}"]').length===1`, 10000);
    const onceIss = gh.issues.filter((i) => i.body.includes(sigOnce)), offAfter = (await call("GET", "/api/reports")).j;
    await shot(p, "reports-one-posted");
    check("one report while off: Enter on the button that posts posts exactly what was shown, once; reports are still off, nothing is confirmed for later ones, and the entry, now only under Sent from this computer, says so in a box of its own",
      await p.ev(`!!document.querySelector('#rep-sent li[data-sig="${sigOnce}"] .rep-after .rep-note')`) && onceDone && onceIss.length === 1 && onceIss[0].title === onceT && onceIss[0].body === onceB && offAfter?.mode === "off" && offAfter.firstSendConfirmed === false && /still off/.test(await text(rowSel(sigOnce, "rep-note"))) && await p.ev(`document.getElementById('rep-on').hidden`),
      JSON.stringify({ onceDone, n: onceIss.length, same: onceIss[0]?.body === onceB, mode: offAfter?.mode, conf: offAfter?.firstSendConfirmed, note: await text(rowSel(sigOnce, "rep-note")) }));

    // ---- Report a problem (D123 m): what APAD has no record of, in its own names; and one this computer caused ----
    await clickIn("#rep-new-go"); await p.waitFor(`!document.getElementById('rep-form').hidden && document.getElementById('rep-part').options.length > 5`, 5000);
    await clickIn("#rep-form-go"); const needs = await text("#rep-form-msg"), focus1 = await p.ev(`document.activeElement.id`);
    const pick = (id: string, v: string) => p.ev(`(()=>{const e=document.getElementById('${id}');e.value='${v}';e.dispatchEvent(new Event('change',{bubbles:true}));return e.value})()`);
    await pick("rep-part", "other"); const noFlow = await p.ev(`document.getElementById('rep-flow-row').hidden`);
    const half = await text("#rep-form-msg"); await pick("rep-part", "notes"); await pick("rep-what", "stuck"); const whole = await text("#rep-form-msg"); await pick("rep-flow", "notes-round"); await shot(p, "reports-form");
    const n0 = gh.issues.length; await clickIn("#rep-form-go");
    const own = await p.waitFor(`document.querySelector('#reports-sec .rep-pv-send') && document.activeElement && document.activeElement.classList.contains('rep-pv')`, 8000), sigOwn = String(await p.ev(`(document.querySelector('#reports-sec .rep-pv')||document.body).closest('li')?.dataset.sig||''`));
    await enter(); await Bun.sleep(150);
    const ownRow = one(await text(`#reports-sec li[data-sig="${sigOwn}"] .rep-t`)), ownFirst = await text(rowSel(sigOwn, "rep-pv-first")), ownB = await text(rowSel(sigOwn, "rep-pv-body")), kind = await p.ev(`!!document.querySelector('#reports-sec .rep-pv .rep-kind')`), n1 = gh.issues.length;
    await shot(p, "reports-own");
    await clickIn(rowSel(sigOwn, "rep-pv-send")); const ownDone = await p.waitFor(`document.querySelector('${rowSel(sigOwn, "rep-words")}')`, 10000), ownIss = gh.issues.filter((i) => i.body.includes(sigOwn)), more = await p.ev(`(()=>{const e=document.querySelector('#rep-sent li[data-sig="${sigOwn}"] .rep-after .rep-words');return e?e.textContent+"|"+e.querySelector("a").href:""})()`);
    check("Report a problem: asks for the part and what goes wrong first (the flow only where the part has some); then the report is shown with a title of its own kind and the plain word that APAD has no record; Enter posts nothing; its button posts exactly that, once, the line that asked for them goes with what was missing, and the entry then says, with a link, on which issue words of one's own can be added",
      more === `Want to say more? Write it on issue #${ownIss[0]?.number}; anyone can read it.|${ownIss[0]?.html_url}` && /Choose the part/.test(needs) && half === "Now choose what goes wrong." && whole === "" && focus1 === "rep-part" && noFlow === true && own && /^A problem you reported: It hangs/.test(ownRow) && /no record of this problem/.test(ownFirst) && !kind && n1 === n0 && ownDone && ownIss.length === 1 && ownIss[0].body === ownB && ownB.includes("| flow | notes-round |") && (await call("GET", "/api/reports")).j.mode === "off",
      JSON.stringify({ needs, half, whole, focus1, noFlow, own, ownRow, ownFirst, kind, n0, n1, ownDone, n: ownIss.length, body: ownB.slice(0, 500) }));
    await clickIn(rowSel(sigEnv, "rep-show")); await p.waitFor(`document.querySelector('${rowSel(sigEnv, "rep-pv-ask")}')`, 5000);
    const env1 = [await text(rowSel(sigEnv, "rep-pv-first")), await text(rowSel(sigEnv, "rep-pv-ask"))]; await clickIn(rowSel(sigEnv, "rep-pv-ask"));
    const env2 = await p.waitFor(`document.querySelector('${rowSel(sigEnv, "rep-pv-send")}')`, 8000), env3 = await text(rowSel(sigEnv, "rep-pv-first")), n2 = gh.issues.length;
    await clickIn(rowSel(sigEnv, "rep-one")); const env4 = await p.waitFor(`document.querySelector('${rowSel(sigEnv, "rep-undo")}')`, 5000); await clickIn(rowSel(sigEnv, "rep-undo")); const env5 = await p.waitFor(`/Not caused by APAD/.test((document.querySelector('${rowSel(sigEnv, "rep-st")}')||{}).textContent||'')`, 5000);
    check("a problem this computer caused: the cause stands first, before and after Show me the report; Don't send this one ends the request and can be undone, also while reports are off; nothing is posted",
      /your disk is full/.test(env1[0]) && env1[1] === "Show me the report" && env2 && /your disk is full/.test(env3) && env4 && env5 && n2 === n1 + 1 && gh.issues.length === n2, JSON.stringify({ env1, env2, env3, env4, env5, n1, n2 }));
    const base1 = { send: await calls("/api/reports/send"), posts: posts(), issues: gh.issues.length };

    // ---- Ask me each time: still nothing to GitHub; Send only on rows of APAD's that are ready ----
    await p.ev(`(()=>{document.getElementById('rep-ask').click();return 1})()`);
    const asked = await p.waitFor(`!document.getElementById('rep-on').hidden && document.getElementById('rep-mode-ask').checked && document.querySelector('${rowSel(sigReady, "rep-send")}')`, 5000);
    const ask = JSON.parse(String(await p.ev(`JSON.stringify({ focus: document.activeElement && document.activeElement.id, signin: document.getElementById('rep-signin').textContent, elig: document.getElementById('rep-elig').textContent,
      send: [...document.querySelectorAll('#reports-sec li.rep-row')].filter((l)=>l.querySelector('.rep-send')).map((l)=>l.dataset.sig), sec: (document.querySelector('#reports-sec li[data-sig="${sigSec}"] .rep-st')||{}).textContent || '',
      states: [...document.querySelectorAll('#reports-sec li.rep-row')].filter((l)=>l.querySelector('.rep-send')).map((l)=>(l.querySelector('.rep-st')||{}).textContent??''),
      envDismiss: !!document.querySelector('${rowSel(sigEnv, "rep-send")}') })`)));
    const mode = (await call("GET", "/api/reports")).j;
    await shot(p, "reports-ask");
    check("problem reports page: Ask me each time turns them on in ask mode (focus on its choice); the sign-in line names the saved token; Send… on the ready rows of APAD only (not the one seen once, not this computer's), whose state is Review and post; the security row says it goes privately; still nothing was posted",
      asked && mode?.mode === "ask" && ask.focus === "rep-mode-ask" && /posted under your GitHub account/.test(ask.signin) && !/token/i.test(ask.signin) && ask.send.length === 7 && ask.send.includes(sigHang) && !ask.send.includes(sigStays) && mode.consent.agreed === CONSENT_TEXT && ask.send.includes(sigLink) && ask.send.includes(sigReady) && ask.send.includes(sigSec)
        && ask.states.every((t: string) => /^Review and (post|send privately)$/.test(t)) && ask.sec === "Review and send privately" && !ask.envDismiss && posts() === base1.posts && (await calls("/api/reports/send")) === base1.send,
      JSON.stringify({ asked, mode: mode?.mode, ask }));

    // ---- Review and post shows the text first; one changed since it was shown is shown again; then its button posts exactly it ----
    await p.ev(`window.__tamperOnce = true; 1`);
    await clickIn(rowSel(sigReady, "rep-send"));
    const pv1 = await p.waitFor(`document.querySelector('${rowSel(sigReady, "rep-pv-send")}') && document.activeElement && document.activeElement.classList.contains('rep-pv')`, 5000);
    const before = { send: await calls("/api/reports/send"), posts: posts() };
    await shot(p, "reports-preview");
    await clickIn(rowSel(sigReady, "rep-pv-send"));
    const again = await p.waitFor(`/^Not posted: /.test((document.querySelector('${rowSel(sigReady, "rep-pv-msg")}')||{}).textContent||'') && document.querySelector('${rowSel(sigReady, "rep-pv-send")}')`, 8000);
    const changed = { send: await calls("/api/reports/send"), issues: gh.issues.length, focus: String(await p.ev(`document.activeElement && document.activeElement.className`)) };
    const nothingNew = [await text(rowSel(sigReady, "rep-pv-msg")), await p.ev(`document.querySelectorAll('#reports-sec .rep-other').length`)]; await shot(p, "reports-changed");
    check("problem reports page: Review and post only shows the text (nothing asked of /api/reports/send, nothing posted); its yes to a text that is no longer the one shown is refused (changed) and shown again; here it came out the same, which it says, with nothing marked; nothing posted",
      /word for word the same/.test(String(nothingNew[0])) && nothingNew[1] === 0 && pv1 && before.send === base1.send && before.posts === base1.posts && again && changed.send === base1.send + 1 && changed.issues === base1.issues, JSON.stringify({ pv1, before, again, changed, nothingNew }));
    const shownTitle = String(await p.ev(`document.querySelector('${rowSel(sigReady, "rep-pv-title")}').textContent`)), shownBody = String(await p.ev(`document.querySelector('${rowSel(sigReady, "rep-pv-body")}').textContent`));
    await clickIn(rowSel(sigReady, "rep-line")); await p.ev(`window.__staleOnce = true; 1`); await clickIn(rowSel(sigReady, "rep-send")); await p.waitFor(`document.querySelector('${rowSel(sigReady, "rep-pv-send")}')`, 8000); // a ticket that is over: the same text goes with a new one
    await clickIn(rowSel(sigReady, "rep-pv-send"));
    const done = await p.waitFor(`document.querySelector('#rep-sent li[data-sig="${sigReady}"] .rep-note')`, 10000);
    const iss = gh.issues.find((i) => i.repo === repo && i.body.includes(sigReady));
    const after = JSON.parse(String(await p.ev(`JSON.stringify({ link: (document.querySelector('#reports-sec li[data-sig="${sigReady}"] .rep-note a.rep-link')||{}).href || '', sent: ((document.querySelector('#rep-sent li .rep-line')||{}).innerText || '').replace(/\\s+/g, ' '), rows: document.querySelectorAll('#reports-sec li[data-sig="${sigReady}"]').length, note: (document.querySelector('#reports-sec li[data-sig="${sigReady}"] .rep-note')||{}).textContent || '', opened: window.__opened.length })`)));
    await shot(p, "reports-sent");
    check("problem reports page: Send sends exactly the text shown: the stand-in GitHub's new issue has that title and body; the entry stands only in the Sent list, with the problem's name, its issue and that it is public, and the sentence under it says where, with the only link there; no window opened; the token appears in no page answer",
      done && !!iss && iss.title === shownTitle && iss.body === shownBody && after.link === iss.html_url && after.sent.startsWith(`An error in APAD's server Issue #${iss.number} (public) `) && after.rows === 1 && after.note.split(`#${iss.number}`).length === 2 && after.opened === 0 && !String(await p.ev(`document.documentElement.outerHTML`)).includes(TOKEN),
      JSON.stringify({ done, iss: iss && { title: iss.title, n: iss.number }, shownTitle, sameBody: iss?.body === shownBody, after }));

    // ---- its report turned up on GitHub since it was shown: the comment is shown, and goes with a yes of its own ----
    await clickIn(rowSel(sigMeet, "rep-send")); await p.waitFor(`document.querySelector('${rowSel(sigMeet, "rep-pv-send")}')`, 8000);
    const met = gh.issue(repo, "[report] met", marker(sigMeet)); await clickIn(rowSel(sigMeet, "rep-pv-send"));
    const metShown = await p.waitFor(`/^Not posted: the same problem was found on GitHub meanwhile, so it would be added there as a comment/.test((document.querySelector('${rowSel(sigMeet, "rep-pv-msg")}')||{}).textContent||'') && /comment on issue/.test((document.querySelector('${rowSel(sigMeet, "rep-facts")}')||{}).textContent||'')`, 10000), metFacts = one(await text(rowSel(sigMeet, "rep-facts"))), metB = await text(rowSel(sigMeet, "rep-pv-body")), metNone = met.comments.length, metMarks = String(await p.ev(`[...document.querySelectorAll('${rowSel(sigMeet, "rep-pv")} .rep-other small')].map((e)=>e.textContent).join('|')`));
    await shot(p, "reports-comment");
    await clickIn(rowSel(sigMeet, "rep-pv-send")); const metDone = await p.waitFor(`/^Comment on #\\d+ \\(public\\)$/.test((document.querySelector('#rep-sent li[data-sig="${sigMeet}"] .rep-st')||{}).textContent||'')`, 10000);
    check("problem reports page: when the report turns out to exist on GitHub at the yes, nothing is posted; the reason is named, where it goes now is marked with where it would have gone, the exact comment is shown with its issue, and goes only after a second yes",
      metShown && /^Before: GitHub, as a new issue of .+\|Before: You cannot delete it/.test(metMarks) && metNone === 0 && metFacts.includes(`issue #${met.number}`) && metDone && met.comments.length === 1 && met.comments[0].body === metB, JSON.stringify({ metShown, metNone, metMarks, metFacts, metDone, n: met.comments.length }));

    // ---- a security row: a private report with exactly the text shown ----
    await clickIn(rowSel(sigSec, "rep-send"));
    await p.waitFor(`document.querySelector('${rowSel(sigSec, "rep-pv-send")}')`, 5000);
    const secAlt = await p.ev(`!!document.querySelector('${rowSel(sigSec, "rep-pv-alt")}')`), secTo = one(await text(rowSel(sigSec, "rep-facts"))) + "|" + await text(rowSel(sigSec, "rep-pv-send")), secBody = String(await p.ev(`document.querySelector('${rowSel(sigSec, "rep-pv-body")}').textContent`));
    await clickIn(rowSel(sigSec, "rep-pv-send"));
    const secDone = await p.waitFor(`/Sent privately/.test((document.querySelector('#reports-sec li[data-sig="${sigSec}"] .rep-note')||{}).textContent||'')`, 10000);
    const adv = gh.advisories.find((a: any) => String(a.description).includes(sigSec));
    check("problem reports page: the security row's text says it is private, without Open on GitHub instead; Send files a private report whose text is the one shown (no public issue)",
      /Private: only APAD's developer can read it/.test(secTo) && secTo.endsWith(`|Send privately as ${login}`) && secAlt === false && secDone && !!adv && adv.description === secBody && !gh.issues.some((i) => i.body.includes(sigSec)), JSON.stringify({ secTo, secDone, adv: !!adv, same: adv?.description === secBody }));

    // ---- Open on GitHub instead: first shows what that does, then opens GitHub's filled-in form (nothing posted) ----
    await clickIn(rowSel(sigLink, "rep-send"));
    await p.waitFor(`document.querySelector('${rowSel(sigLink, "rep-pv-alt")}')`, 5000);
    const l0 = await calls("/api/reports/send");
    await clickIn(rowSel(sigLink, "rep-pv-alt"));
    const linkPv = await p.waitFor(`/^Open GitHub to post it publicly$/.test((document.querySelector('${rowSel(sigLink, "rep-pv-send")}')||{}).textContent||'') && !document.querySelector('${rowSel(sigLink, "rep-pv-alt")}')`, 5000);
    const l1 = await calls("/api/reports/send"), linkBody = String(await p.ev(`(document.querySelector('${rowSel(sigLink, "rep-pv-body")}')||{}).textContent||''`)), issues0 = gh.issues.length;
    await clickIn(rowSel(sigLink, "rep-pv-send"));
    const linkDone = await p.waitFor(`window.__opened.length === 1 && document.querySelector('#reports-sec li[data-sig="${sigLink}"] a.rep-open')`, 8000);
    const openedUrl = String(await p.ev(`window.__opened[0] || ''`)), state = String(await p.ev(`(document.querySelector('#reports-sec li[data-sig="${sigLink}"] .rep-st')||{}).textContent||''`));
    let formBody = ""; try { formBody = new URL(openedUrl).searchParams.get("body") ?? ""; } catch {}
    check("problem reports page: Open on GitHub instead first shows that choice (nothing asked of /api/reports/send), then its button opens GitHub's new-issue form filled in with exactly the text shown, keeps the link in the row, and posts nothing",
      linkPv && l1 === l0 && openedUrl.startsWith(`https://github.com/${repo}/issues/new?`) && formBody === linkBody && linkDone && /opened/i.test(state) && gh.issues.length === issues0,
      JSON.stringify({ linkPv, l0, l1, linkDone, openedUrl: openedUrl.slice(0, 80), same: formBody === linkBody, state }));

    // ---- an issue already open: the link Send opens it (a thumbs-up there); afterwards the link path's text is
    //      that issue, with no text and no Send. The preview always carries the hash of what it shows (`show`). ----
    const pvApi0 = (await call("GET", `/api/reports/preview?sig=${sigExist}`)).j, pvLink0 = (await call("GET", `/api/reports/preview?sig=${sigExist}&path=link`)).j;
    await clickIn(rowSel(sigExist, "rep-send")); await p.waitFor(`document.querySelector('${rowSel(sigExist, "rep-pv-alt")}')`, 5000);
    await clickIn(rowSel(sigExist, "rep-pv-alt")); await p.waitFor(`/^Open GitHub to post it publicly$/.test((document.querySelector('${rowSel(sigExist, "rep-pv-send")}')||{}).textContent||'')`, 5000);
    await clickIn(rowSel(sigExist, "rep-pv-send"));
    const exOpened = await p.waitFor(`window.__opened.length === 2`, 8000), exUrl = String(await p.ev(`window.__opened[1] || ''`));
    const pvLink1 = (await call("GET", `/api/reports/preview?sig=${sigExist}&path=link`)).j, issuesExist = gh.issues.filter((i) => i.body.includes(sigExist)).length;
    await clickIn(rowSel(sigExist, "rep-line")); await p.waitFor(`document.querySelector('${rowSel(sigExist, "rep-pv")}') && !/Loading|Preparing/.test(document.querySelector('${rowSel(sigExist, "rep-pv")}').textContent)`, 5000);
    if (await p.ev(`!!document.querySelector('${rowSel(sigExist, "rep-pv-alt")}')`)) { await clickIn(rowSel(sigExist, "rep-pv-alt")); await p.waitFor(`document.querySelector('${rowSel(sigExist, "rep-pv-issue")}')`, 5000); }
    const exUi = JSON.parse(String(await p.ev(`JSON.stringify({ to: (document.querySelector('${rowSel(sigExist, "rep-pv-to")}')||{}).textContent||'', link: (document.querySelector('${rowSel(sigExist, "rep-pv-issue")}')||{}).textContent||'', href: (document.querySelector('${rowSel(sigExist, "rep-pv-issue")}')||{}).href||'', send: !!document.querySelector('${rowSel(sigExist, "rep-pv-send")}'), body: !!document.querySelector('${rowSel(sigExist, "rep-pv-body")}') })`)));
    await shot(p, "reports-existing");
    const exIss = gh.issues.find((i) => i.body.includes(sigExist) && i.title === "[report] earlier");
    check("problem reports page: an issue already open on GitHub: the link path's Send opens that issue and posts nothing; then the preview's show is existing (with its hash, as every preview: report, then existing) and the page shows no text and no Send, says someone already reported it and offers Open issue #n on GitHub",
      pvApi0?.show === "report" && typeof pvApi0?.hash === "string" && pvLink0?.show === "report" && exOpened && exUrl === exIss?.html_url && issuesExist === 1 && pvLink1?.show === "existing" && typeof pvLink1?.hash === "string"
        && /Someone already reported this/.test(exUi.to) && exUi.link === `Open issue #${exIss?.number} on GitHub` && exUi.href === exIss?.html_url && !exUi.send && !exUi.body,
      JSON.stringify({ pvApi0: pvApi0 && { show: pvApi0.show, hash: !!pvApi0.hash }, pvLink0: pvLink0?.show, exOpened, exUrl, issuesExist, pvLink1: pvLink1 && { show: pvLink1.show, hash: !!pvLink1.hash }, exUi }));
    await clickIn(rowSel(sigExist, "rep-line"));

    // ---- a closed issue whose fix is not released yet: the link Send says the fix is on its way, opens nothing ----
    await clickIn(rowSel(sigFix, "rep-send")); await p.waitFor(`document.querySelector('${rowSel(sigFix, "rep-pv-alt")}')`, 5000);
    await clickIn(rowSel(sigFix, "rep-pv-alt")); await p.waitFor(`/^Open GitHub to post it publicly$/.test((document.querySelector('${rowSel(sigFix, "rep-pv-send")}')||{}).textContent||'')`, 5000);
    await clickIn(rowSel(sigFix, "rep-pv-send"));
    const fixNote = await p.waitFor(`/already fixed/.test((document.querySelector('#reports-sec li[data-sig="${sigFix}"] .rep-note')||{}).textContent||'')`, 8000);
    const fixState = String(await p.ev(`(document.querySelector('#reports-sec li[data-sig="${sigFix}"] .rep-st')||{}).textContent||''`)), fixOpened = Number(await p.ev(`window.__opened.length`));
    check("problem reports page: a link Send that finds the issue closed and its fix not released yet says the problem is already fixed and the fix is on its way; nothing opens, nothing is posted",
      fixNote && fixOpened === 2 && /Fix on its way/.test(fixState) && gh.issues.filter((i) => i.body.includes(sigFix)).length === 1, JSON.stringify({ fixNote, fixState, fixOpened }));

    // ---- Escape closes a preview, not the menu; Not this one ----
    await clickIn(rowSel(sigWait, "rep-show"));
    await p.waitFor(`document.activeElement && document.activeElement.classList.contains('rep-pv')`, 5000);
    await p.key("Escape", { code: "Escape", vk: 27 }); await Bun.sleep(300);
    const esc = JSON.parse(String(await p.ev(`JSON.stringify({ pv: !!document.querySelector('#reports-sec .rep-pv'), menu: document.getElementById('menu').open, focus: document.activeElement && document.activeElement.className })`)));
    await clickIn(rowSel(sigWait, "rep-show")); await p.waitFor(`document.querySelector('${rowSel(sigWait, "rep-one")}')`, 5000);
    await clickIn(rowSel(sigWait, "rep-one"));
    const dismissed = await p.waitFor(`/not sent/i.test((document.querySelector('#reports-sec li[data-sig="${sigWait}"] .rep-st')||{}).textContent||'')`, 5000);
    check("problem reports page: Escape in a preview closes it and keeps the menu open (focus back on its button); Don't send this one (in the row's text) marks the row not sent",
      !esc.pv && esc.menu && esc.focus === "rep-line rep-show" && dismissed, JSON.stringify({ esc, dismissed }));

    // ---- a sent row: what was posted, word for word, with its issue; Undo of a choice ----
    await clickIn(rowSel(sigReady, "rep-show"));
    await p.waitFor(`document.querySelector('${rowSel(sigReady, "rep-pv-was")}')`, 5000);
    const was = JSON.parse(String(await p.ev(`JSON.stringify({  was: (document.querySelector('${rowSel(sigReady, "rep-pv-was")}')||{}).textContent||'', href: (document.querySelector('${rowSel(sigReady, "rep-pv-was-link")}')||{}).href||'', send: !!document.querySelector('${rowSel(sigReady, "rep-pv-send")}'), title: (document.querySelector('${rowSel(sigReady, "rep-pv-title")}')||{}).textContent, body: (document.querySelector('${rowSel(sigReady, "rep-pv-body")}')||{}).textContent, all: document.querySelector('${rowSel(sigReady, "rep-pv")}').innerText })`)));
    await shot(p, "reports-sent-open");
    await clickIn(rowSel(sigReady, "rep-line"));
    const label0 = await text(rowSel(sigReady, "rep-st"));
    const sentIss = gh.issues.find((i) => i.body.includes(sigReady) && i.title.startsWith("[report] apad"));
    check("problem reports page: a sent row opens under Sent from this computer; its view holds the text as it was posted, word for word, says when and as which issue (linked), promises nothing else, and has no Send",
      /^Issue #\d+ \(public\)$/.test(label0) && /^Posted publicly as issue #\d+, /.test(was.was) && !!sentIss && was.title === sentIss.title && was.body === sentIss.body && /What was posted/.test(was.all) && !/today's text|would send/.test(was.all) && was.was.includes(`issue #${sentIss.number}`) && was.href === sentIss.html_url && !was.send, JSON.stringify({ label0, was }));
    await clickIn(rowSel(sigWait, "rep-line")); // its choice was made a while ago: Undo stands in its report
    const undoShown = await p.waitFor(`document.querySelector('${rowSel(sigWait, "rep-undo")}')`, 3000);
    await clickIn(rowSel(sigWait, "rep-undo"));
    const undone = await p.waitFor(`document.querySelector('#reports-sec li[data-sig="${sigWait}"] .rep-note')`, 5000);
    const after2 = JSON.parse(String(await p.ev(`JSON.stringify({ note: (document.querySelector('#reports-sec li[data-sig="${sigWait}"] .rep-note')||{}).textContent||'', st: (document.querySelector('#reports-sec li[data-sig="${sigWait}"] .rep-st')||{}).textContent||'' })`)));
    check("problem reports page: a row not sent by choice offers Undo; Undo (its scope from dismissedBy) makes it sendable again: the row is no longer marked not sent",
      undoShown && undone && /^Undone: this problem/.test(after2.note) && !/not sent/.test(after2.st), JSON.stringify({ undoShown, undone, after2 }));

    // ---- S10: an error of the page's own code is listed; an extension's is never sent; at most 10 a minute ----
    const f0 = await calls("/api/faults");
    // the page's own code throws: a click whose handler (app.js) finds document.getElementById broken for a moment
    await p.ev(`(()=>{const g=document.getElementById;document.getElementById=null;try{document.querySelector('#rep-notnow').click()}finally{document.getElementById=g}return 1})()`);
    let client: any = null; for (let i = 0; i < 900 && !client; i++) { client = ((await call("GET", "/api/faults")).j?.faults ?? []).find((r: any) => r.kind === "client"); if (!client) await Bun.sleep(100); }
    await p.ev(`(()=>{document.getElementById('rep-retry').click();return 1})()`);
    const inList = await p.waitFor(`[...document.querySelectorAll('#reports-sec li.rep-row .rep-t')].some((e)=>/error in this page/.test(e.textContent))`, 5000);
    const f1 = await calls("/api/faults");
    const ext = `(()=>{const e=new Error('from an extension');e.stack='Error: from an extension\\n    at run (chrome-extension://abcdefgh/content.js:1:10)';window.dispatchEvent(new ErrorEvent('error',{error:e,message:e.message}));return 1})()`;
    await p.ev(ext); await Bun.sleep(300);
    const f2 = await calls("/api/faults");
    await p.ev(`(()=>{for(let i=0;i<15;i++){const e=new TypeError("bad 'my private words' at https://example.invalid/x?secret=1");e.stack='TypeError: bad\\n    at go (' + location.origin + '/app.js:' + (100 + i) + ':5)';window.dispatchEvent(new ErrorEvent('error',{error:e,message:e.message}))}return 1})()`); await Bun.sleep(500);
    const f3 = await calls("/api/faults"), bodies = JSON.parse(String(await p.ev(`JSON.stringify(window.__calls.filter((c)=>c.p==='/api/faults').map((c)=>c.b))`))) as string[];
    const last = (() => { try { return JSON.parse(bodies[bodies.length - 1]); } catch { return null; } })();
    check("page errors (S10): an error thrown by the page's own code goes to POST /api/faults and is listed (kind client, in web/app.js; a row in Problem reports); a stack from an extension is never sent; at most 10 leave the page in a minute; quoted text and a URL's query are never sent",
      f1 - f0 >= 1 && !!client && String(client.topFrame).startsWith("web/app.js") && inList && f2 === f1 && f3 - f0 === 10 && !!last && !/private words|secret=/.test(bodies.join("")) && /'…'/.test(last.message) && /https:\/\/example\.invalid\/x\b/.test(last.message),
      JSON.stringify({ f0, f1, f2, f3, client: client && { kind: client.kind, top: client.topFrame }, inList, last, page: await p.ev(`JSON.stringify({ href: location.pathname + location.hash, menu: document.getElementById("menu").open, ask: document.getElementById("ask").open, locked: document.body.classList.contains("locked"), stopped: !document.getElementById("stopped").hidden, calls: (window.__calls||[]).length })`) }));

    // ---- automatic mode's state line: without any sign-in it says each report needs the user; a row refused in one
    // repository (state signin) does not change it (the page's list answer is altered in the page: no sign-in to remove)
    await p.ev(`(()=>{ if (!window.__repFw) { window.__repFw = 1; const f0 = window.fetch; window.fetch = async (...a) => { const res = await f0(...a), u = String((a[0] && a[0].url) || a[0]);
      if (window.__repTweak && /\\/api\\/reports(\\?|$)/.test(u)) { const j = await res.clone().json(); window.__repTweak(j); return new Response(JSON.stringify(j), { status: res.status, headers: { "content-type": "application/json" } }); } return res; }; }
      window.__repTweak = (j) => { j.signin = { kind: "none" }; }; const el = document.getElementById('rep-mode-auto'); el.checked = true; el.dispatchEvent(new Event('change')); return 1; })()`);
    const autoNone = await p.waitFor(`/without a GitHub sign-in/.test(document.getElementById('rep-state').textContent)`, 5000);
    await p.ev(`(()=>{ window.__repTweak = (j) => { if (j.rows[0]) j.rows[0].state = "signin"; }; const el = document.getElementById('rep-mode-auto'); el.dispatchEvent(new Event('change')); return 1; })()`);
    const autoRow = await p.waitFor(`/sends them by itself/.test(document.getElementById('rep-state').textContent)`, 5000);
    await p.ev(`(()=>{ window.__repTweak = (j) => { j.signin.refused = true; for (const x of j.rows) x.state = "signin"; }; const el = document.getElementById('rep-mode-auto'); el.dispatchEvent(new Event('change')); return 1; })()`);
    const autoRefused = await p.waitFor(`/did not accept the saved sign-in/.test(document.getElementById('rep-state').textContent) && !/sends them by itself/.test(document.getElementById('rep-state').textContent) && /did not accept the saved sign-in/.test(document.getElementById('rep-signin').textContent) && !/posted under your GitHub account/.test(document.getElementById('rep-signin').textContent)`, 5000);
    await p.ev(`(()=>{ window.__repTweak = null; const el = document.getElementById('rep-mode-ask'); el.checked = true; el.dispatchEvent(new Event('change')); return 1; })()`);
    const backAsk = await p.waitFor(`document.getElementById('rep-state').textContent==='Problem reports are on.' && document.getElementById('rep-mode-ask').checked && /only when you say so/.test(document.getElementById('rep-on').textContent)`, 5000);
    check("problem reports page: automatic mode without any GitHub sign-in says each report still needs you to open it on GitHub; with a sign-in, one row refused in one repository leaves it saying APAD sends them by itself; a sign-in GitHub refused everywhere (signin.refused) says so in the state line and the account line",
      autoNone && autoRow && autoRefused && backAsk, JSON.stringify({ autoNone, autoRow, autoRefused, backAsk, text: await p.ev(`document.getElementById('rep-state').textContent`) }));

    // ---- reports turned on under an older text (as every install before this one): what is new comes first ----
    await call("POST", "/api/reports/mode", { mode: "off" }); await call("POST", "/api/reports/mode", { mode: "ask" }); const again1 = () => p.ev(`(()=>{document.getElementById('rep-retry').click();return 1})()`), CARD = `document.getElementById('rep-changed').checkVisibility()`;
    await again1(); const newCard = await p.waitFor(`${CARD}&&/^Waits: first read what is new$/.test((document.querySelector('${rowSel(sigHang, "rep-st")}')||{}).textContent||'')`, 8000), nPosts = posts();
    const card1 = JSON.parse(String(await p.ev(`JSON.stringify((()=>{const c=document.getElementById('rep-changed'),d=document.getElementById('rep-changed-all');d.open=true;return {text:c.innerText.replace(/\\s+/g,' '),whole:document.getElementById('rep-changed-text').textContent.replace(/\\s+/g,' ').trim()===document.getElementById('rep-consent').textContent.replace(/\\s+/g,' ').trim(),number:document.getElementById('rep-consent').dataset.text,first:c.getBoundingClientRect().top<document.getElementById('rep-new').getBoundingClientRect().top,ready:[...document.querySelectorAll('#rep-list .rep-st')].map((e)=>e.textContent)}})())`)));
    await clickIn("#rep-not-new"); const later = await p.waitFor(`!${CARD}&&document.getElementById('rep-later').checkVisibility()&&document.activeElement.id==='rep-later-open'`, 8000), laterIs = [(await call("GET", "/api/reports")).j.consent, await p.ev(`document.getElementById('nav-reports').className`), await text(rowSel(sigHang, "rep-st")), await p.ev(`[...document.querySelectorAll('#rep-list .rep-st')].some((e)=>/^Review and/.test(e.textContent))`)]; await shot(p, "reports-new-text-not-now");
    await again1(); await p.waitFor(`!document.getElementById('rep-later').hidden`, 8000); const calm = !(await p.ev(CARD)); await clickIn("#rep-later-open"); const reopened = await p.waitFor(`${CARD}&&document.activeElement.id==='rep-agree'`, 5000);
    check("new text: Not now folds the block to one line and takes the mark off the menu, also after the page is loaded again; nothing was agreed to, reports of errors go on, the new kinds wait; Read what is new brings it back", later && laterIs[0].agreed === 1 && laterIs[0].notNow === true && laterIs[1] === "" && laterIs[2] === "Waits: first read what is new" && laterIs[3] === true && calm && reopened, JSON.stringify({ later, laterIs, calm, reopened }));
    await clickIn(rowSel(sigHang, "rep-line")); const agreeFirst = await p.waitFor(`document.querySelector('${rowSel(sigHang, "rep-pv-agree")}')`, 8000), hang1 = one(await text(rowSel(sigHang, "rep-pv"))), noSend = !(await p.ev(`!!document.querySelector('#reports-sec .rep-pv-send, #reports-sec .rep-pv-alt')`)), once2 = !(await p.ev(CARD)), agreed1 = (await call("GET", "/api/reports")).j.consent;
    await shot(p, "reports-new-text-in-a-report"); await clickIn(rowSel(sigHang, "rep-pv-agree"));
    const then = await p.waitFor(`document.querySelector('${rowSel(sigHang, "rep-pv-send")}')`, 8000), hang2 = await text(rowSel(sigHang, "rep-pv-body")), srv2 = (await call("GET", `/api/reports/preview?sig=${sigHang}`)).j?.body, agreed2 = (await call("GET", "/api/reports")).j.consent, gone1 = !(await p.ev(CARD));
    check("new text: an install that turned reports on under an older one sees first what is new, with the whole text there; an entry of a new kind waits for it, the errors do not; its report has no button that posts, says what is new and goes on to the text once the user agreed; nothing was posted",
      newCard && /New in a report For a problem without an error message: which parts of APAD ran last, what APAD was waiting for/i.test(card1.text) && /You still see each one before it is posted/.test(card1.text) && card1.whole && card1.number === String(CONSENT_TEXT) && card1.first && card1.ready.some((t: string) => /^Review and/.test(t)) && agreeFirst && noSend && once2 && /New in a report/.test(hang1) && /APAD got stuck|One step of its work ran on without an end/.test(hang1) && agreed1.agreed === 1 && then && hang2 === srv2 && hang2.includes("| sign | loop-in-step |") && agreed2.agreed === CONSENT_TEXT && gone1 && posts() === nPosts,
      JSON.stringify({ newCard, card1, agreeFirst, noSend, once2, hang1: hang1.slice(0, 400), agreed1, then, same: hang2 === srv2, agreed2, gone1 }));
    await clickIn(rowSel(sigHang, "rep-line")); await call("POST", "/api/reports/mode", { mode: "off" }); await call("POST", "/api/reports/mode", { mode: "ask" }); await again1(); await p.waitFor(CARD, 8000); await clickIn("#rep-agree");
    const byCard = await p.waitFor(`!${CARD}&&/^You agreed/.test(document.getElementById('rep-msg').textContent)`, 8000), onCard = await p.ev(`document.activeElement.id`), agreed3 = (await call("GET", "/api/reports")).j.consent;
    await clickIn(rowSel(sigStays, "rep-line")); await p.waitFor(`/stays on this computer/.test((document.querySelector('${rowSel(sigStays, "rep-pv")}')||{}).textContent||'')`, 8000); const stays = one(await text(rowSel(sigStays, "rep-pv"))), staysBtn = await p.ev(`[...document.querySelectorAll('${rowSel(sigStays, "rep-pv")} button')].map((b)=>b.textContent).join('|')`); await clickIn(rowSel(sigStays, "rep-line"));
    check("new text: I agree on the card is enough too; a problem that stays on this computer says so and why, and offers nothing that sends it", byCard && onCard === "rep-mode-ask" && agreed3.agreed === CONSENT_TEXT && /It began the same work again and again.*stays on this computer in this version: APAD cannot yet tell well enough.*choose Report a problem/.test(stays) && staysBtn === "", JSON.stringify({ byCard, onCard, agreed3, stays, staysBtn }));

    // ---- Stop reporting: asked first, then off; the choice to turn them on again ----
    await p.ev(`(()=>{document.getElementById('rep-stop').click();return 1})()`);
    const asked2 = await p.waitFor(`document.getElementById('ask').open && /Stop reporting/.test(document.getElementById('ask-yes').textContent)`, 4000);
    await shot(p, "reports-stop");
    await p.ev(`(()=>{document.getElementById('ask-yes').click();return 1})()`);
    const stopped = await p.waitFor(`!document.getElementById('rep-off').hidden && document.activeElement && document.activeElement.id === 'rep-turnon'`, 5000);
    const m2 = (await call("GET", "/api/reports")).j;
    check("problem reports page: Stop reporting asks first, then turns them off (nothing sendable, focus on Turn on)", asked2 && stopped && m2?.mode === "off" && m2.rows.every((x: any) => !x.canSend), JSON.stringify({ asked2, stopped, mode: m2?.mode }));
    await p.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();return 1})()`); await reportsTableChecks({ p, repo: "sample-owner/apad-portal", own: repo, v, check, shot });
  } catch (e) { check("problem reports page: the checks ran to the end", false, `${(e as Error).message} ${log.slice(-400)}`); }
  finally {
    for (const p of pages) await p.close().catch(() => {});
    await call("POST", "/api/stop").catch(() => null);
    const pr = proc as Bun.Subprocess | null;
    await until(async () => !(pr?.exitCode === null));
    if (pr?.exitCode === null) pr.kill("SIGKILL");
    gh.stop();
  }
}

// Every kind of report, every value and every name a report can hold, as the server builds them (server/report-schema.ts)
function everyReport(v: R.Vocab): { name: string; title: string; body: string }[] {
  const pl = places(), out: { name: string; title: string; body: string }[] = [];
  const base = { component: "apad", version: "v2026.12.13-1a2b3c4", prerelease: false, os: "linux", arch: "x64", bun: "1.4.5", claudeCode: "2.1.328", count: 3, sessions: 2, firstSeenDays: 3 };
  const add = (name: string, x: Partial<R.Input> & { kind: string }) => { const b = R.build({ ...base, ...x } as R.Input, v, pl); out.push({ name, title: b.title, body: b.body }); };
  const err = { errorClass: "TypeError", errno: "", message: "x is not a function", frames: [`${join(import.meta.dir, "..", "server", "main.ts")}:api`, "somewhere"] };
  for (const kind of R.KINDS) if (kind !== "agent-report") add(kind, { kind, ...err });
  for (const errno of R.ERRNOS) add(`errno ${errno}`, { kind: "exception", ...err, errno }); add("no error", { kind: "exception" }); add("no word known", { kind: "exception", ...err, message: "Jane Doe" });
  for (const defect of R.DEFECTS) add(`defect ${defect}`, { kind: "agent-report", component: "playbook", defect, where: [...v.rules][0] ?? [...v.places][0] }); add("defect in a file", { kind: "agent-report", defect: "tool-bug", where: [...v.places][0] });
  add("another system", { kind: "exception", ...err, os: "windows", arch: "arm64", version: "dev", prerelease: true, bun: "?", claudeCode: "?", count: 1, sessions: 1, firstSeenDays: 0 }); add("a third", { kind: "exception", ...err, os: "macos", version: "v1.7.0", count: 9, sessions: 9, firstSeenDays: 20 }); add("often", { kind: "exception", ...err, count: 99, sessions: 99, firstSeenDays: 99 });
  const flows = [...v.flows.flows.values()], step = (f: typeof flows[number], times = 1) => ({ flow: f.name, step: f.steps[0], times }), f0 = flows[0], others = flows.slice(1, 5).map((f) => f.name);
  const full: R.Seen = { flow: f0.name, steps: [step(f0), step(flows[1], 4), step(flows[2], 9), step(f0, 99)], wait: { name: "git", state: "within" }, open: others, child: { name: "git", state: "busy" }, processor: 95, memory: 4, lasted: 700_000, ended: "by-itself", slept: false };
  for (const sign of ["loop-in-step", "loop-over-steps", "busy", "blocked", "memory", "frozen"]) add(`stall ${sign}`, { kind: "stall", ...(sign === "busy" ? { frames: err.frames } : {}), seen: { ...full, sign } });
  add("repeat", { kind: "repeat", seen: { ...full, sign: "repeat" } }); add("stall, little known", { kind: "stall", seen: { sign: "frozen" } });
  for (const w of v.flows.waits.values()) for (const state of w.limit ? ["over", "far-over"] : []) add(`wait ${w.name} ${state}`, { kind: "wait", seen: { ...full, sign: "waiting", wait: { name: w.name, state } } });
  for (const w of v.flows.waits.values()) add(`wait ${w.name} within`, { kind: "stall", seen: { ...full, sign: "blocked", wait: { name: w.name, state: "within" } } });
  for (const name of R.CHILDREN) for (const state of R.CHILD_STATES) add(`child ${name} ${state}`, { kind: "stall", seen: { ...full, sign: "blocked", child: { name, state } } });
  for (const [processor, memory, lasted] of [[5, 0.2, 1000], [20, 0.7, 200_000], [60, 2, 700_000], [99, 9, 9e6]]) add(`load ${processor}`, { kind: "stall", seen: { ...full, sign: "blocked", processor, memory, lasted } });
  for (const ended of R.ENDED) add(`ended ${ended}`, { kind: "stall", seen: { ...full, sign: "blocked", ended, slept: ended === "restarted" } });
  for (const f of flows) add(`asked ${f.name}`, { kind: "user-report", seen: { part: f.part, what: "stuck", flow: f.name } });
  for (const part of v.flows.parts.keys()) for (const what of v.flows.whats.keys()) if (part === "other" || what === "error" || (part === "page" && what === "showed-private")) add(`asked ${part} ${what}`, { kind: "user-report", component: part === "playbook" ? "playbook" : "apad", seen: { part, what } });
  const sig = "v1-0123456789ab", at = { ...base, count: 7 };
  for (const back of [false, true]) { out.push({ name: `comment${back ? ", back again" : ""}`, title: "", body: R.buildComment(sig, at, back) }); out.push({ name: `comment of the second form${back ? ", back again" : ""}`, title: "", body: R.buildComment(sig, at, back, { seen: full, v }) }); }
  // what this page does not know: a field, a value, a line, a table row that is not whole
  out.push({ name: "with lines this page does not know", title: "[report] of another version", body: `${out[0].body}| newField | something new |\n| count |  2 |\nA line of its own, <b>not markup</b>\n| os | plan9 |\n` });
  return out;
}
// What each field is called in the list; the check's own table, so that a name swapped in the page is noticed
const NAMES: Record<string, string> = { component: "Reported for", kind: "What it is", version: "Version of APAD", prerelease: "Test version of APAD", os: "Kind of system", arch: "Kind of processor", bun: "Version of Bun, which runs APAD", claudeCode: "Version of Claude Code",
  errorClass: "Kind of error", frames: "Place in the program", message: "Error message, cut down to words APAD knows", defect: "What a session found", where: "In which file or rule", sign: "How it showed", part: "Part of APAD", what: "What goes wrong", flow: "What APAD was doing",
  steps: "Its last steps, oldest first", wait: "What it waited for", open: "What else it was doing", child: "Program it had started", processor: "Use of the processor", memory: "Memory used", lasted: "How long it lasted", ended: "How it ended", slept: "Did the computer sleep before",
  count: "How often it was seen", sessions: "In how many sessions or starts", firstSeen: "First seen" };
// What each value is shown as, in the check's own words for the same reason; a value without words here has to stand as it is in the text
const PROG: Record<string, string> = { git: "Git", "github-cli": "GitHub's command line program", claude: "Claude Code", python: "Python", shell: "A command shell", bun: "Bun", other: "Another program" };
const waitWord = (n: string) => { const w = FLOWS.short.get(`wait ${n}`) || FLOWS.waits.get(n)!.what; return w[0].toUpperCase() + w.slice(1); }; // from the server's table: a new name has its words there
const PROG_IS: Record<string, string> = { within: "within its limit", over: "over its limit", "far-over": "far over its limit", busy: "busy", idle: "idle", gone: "gone" };
const WORDS: Record<string, Record<string, string>> = { component: { apad: "APAD", playbook: "The playbook, the rules sessions work by" }, prerelease: { yes: "Yes", no: "No" }, slept: { yes: "Yes", no: "No" }, version: { dev: "A copy for development" }, os: { linux: "Linux", windows: "Windows", macos: "macOS" }, arch: { x64: "64-bit", arm64: "64-bit ARM" },
  kind: { exception: "An error in APAD's program", crash: "APAD's program crashed", hook: "A signal from Claude Code failed", "session-start": "Claude Code stopped at once", client: "An error in this page", "tool-crash": "A playbook tool crashed", update: "An update had to be put back", "agent-report": "A session reported a fault", "session-end": "Claude Code ended on its own", "tool-usage": "A playbook tool was misused",
    "user-report": "A problem you reported", stall: "APAD hung or was overloaded", repeat: "APAD kept starting the same work", wait: "APAD waited without end" },
  defect: { "wrong-rule": "A rule is wrong", contradiction: "Two rules contradict each other", "missing-route": "No rule covers the case", "tool-bug": "A tool has a fault", "host-bug": "Claude Code has a fault" },
  sign: { "loop-in-step": "One step repeats without end", "loop-over-steps": "The same steps repeat without end", busy: "The processor is kept busy", blocked: "Something holds everything up", memory: "Too much memory is used", frozen: "It no longer answers", repeat: "The same starts again and again", waiting: "A wait went over its limit" },
  lasted: { "<2m": "Less than 2 minutes", "2-10m": "2 to 10 minutes", "10-60m": "10 to 60 minutes", "1h+": "An hour or more" }, ended: { "by-itself": "It ended by itself", restarted: "APAD was restarted", "not-known": "Nobody saw it" }, memory: { "<0.5": "Less than 0.5 GB" }, firstSeen: { "0": "Less than a day ago" },
  errorClass: { ENOSPC: "Your disk is full", EDQUOT: "Your disk is full", EACCES: "APAD was not allowed to use a file", EPERM: "APAD was not allowed to use a file", EROFS: "APAD was not allowed to use a file", ENOENT: "A file or folder was missing", EBUSY: "A file was in use or in the way", ENOTEMPTY: "A file was in use or in the way", EEXIST: "A file was in use or in the way", ENOMEM: "The computer ran out of memory", EMFILE: "Too many files were open",
    EADDRINUSE: "A network port was already in use", EIO: "The disk could not be read or written", ENOTFOUND: "The network could not be reached", ECONNRESET: "The network could not be reached", ECONNREFUSED: "The network could not be reached", ETIMEDOUT: "The network could not be reached", ENETUNREACH: "The network could not be reached", EPIPE: "The network could not be reached" } };
const flowWord = (n: string) => FLOWS.short.get(`flow ${n}`) || FLOWS.flows.get(n)?.purpose || n, times = (n: string) => `${n} ${n === "1" ? "time" : "times"}`;
const HEAD_OF_ROW = "An error in APAD's server";
function shownAs(key: string, raw: string): string {
  const pair = (word: (n: string) => string) => { const [a, b] = raw.split(" "); return `${word(a)}, ${PROG_IS[b]}`; }, bare = raw.replace(/`/g, "");
  switch (key) {
    case "kind": return `${HEAD_OF_ROW}\nPosted as: ${WORDS.kind[raw] ?? bare}`; // the staged entry's own name, and the word that is posted
    case "part": case "what": return FLOWS.short.get(`${key} ${raw}`) || (key === "part" ? FLOWS.parts : FLOWS.whats).get(raw) || raw;
    case "flow": return flowWord(raw); case "open": return raw.split(" ").map(flowWord).join("\n"); case "wait": return pair(waitWord); case "child": return pair((n) => PROG[n]); case "frames": return bare.split(" ").map((x) => (x === "<other>" ? "Somewhere else" : x)).join("\n");
    case "steps": return raw.split(", ").map((x) => { const m = /^(.+):(.+) x(.+)$/.exec(x)!; return `${flowWord(m[1])}: ${m[2]}, ${times(m[3])}`; }).join("\n"); case "message": return /[a-z0-9]/i.test(bare) ? bare : "Left out: none of its words are known to APAD";
    case "processor": return raw === "90+" ? "More than 90% of one core" : `${raw}% of one core`; case "count": return times(raw); case "memory": return WORDS.memory[raw] ?? `${raw} GB`; case "firstSeen": return WORDS.firstSeen[raw] ?? `${raw} days ago`; default: return WORDS[key]?.[raw] ?? bare;
  }
}
// Which words of the consent text cover a field: a field no word covers would make "holds only" false
const CONSENTED: Record<string, RegExp> = { version: /versions of APAD/, prerelease: /versions of APAD/, bun: /Bun/, claudeCode: /Claude Code/, os: /kind of system/, arch: /kind of system/, component: /APAD or its playbook/, kind: /what went wrong/, errorClass: /kind of error/, message: /its message/, frames: /place in APAD's program/, where: /place in APAD's program/,
  defect: /a fault a session found/, sign: /what APAD was doing/, flow: /what APAD was doing/, open: /what APAD was doing/, child: /what it waited for/, steps: /last steps/, wait: /what it waited for/, processor: /processor/, memory: /memory/, lasted: /how long/, ended: /how long/, slept: /slept/, part: /your answers/, what: /your answers/, count: /how often/, sessions: /how many sessions/, firstSeen: /since when/ };
/** The list against the text it was made from: each line in it, in order, nothing beside it. `seen`: what each value of each
 *  field was shown as, over all reports (two values never look the same). */
function listMatches(title: string, body: string, rows: [string, string[]][], seen: Map<string, Map<string, string>>): string[] {
  const bad: string[] = [], left = rows.map(([k, v]) => ({ k, v: v.join("\n"), used: false })), has = (t: string, x: string) => t.toLowerCase().includes(x.toLowerCase());
  const take = (what: string, ok: (r: { k: string; v: string }) => boolean) => { const r = left.find((x) => !x.used && ok(x)); if (r) r.used = true; else bad.push(`missing: ${what}`); return r; };
  if (title) take(`title ${title}`, (r) => r.k === "Title" && r.v === title);
  const none = left.find((r) => r.k === "Not known"), open: string[] = [], groups = new Map<string, string[]>(), part = (k: string, v: string) => { groups.set(k, [...(groups.get(k) ?? []), v]); };
  for (const l of body.replace(/\n$/, "").split("\n")) {
    const m = l.match(/^\| ([A-Za-z]+) \| (.+) \|$/), key = m?.[1] ?? "", raw = m?.[2] ?? "";
    if (m && NAMES[key] && raw === "-") { open.push(NAMES[key]); continue; }
    if (m && NAMES[key]) {
      const r = take(`${l} as "${shownAs(key, raw)}"`, (x) => x.k === NAMES[key] && x.v === shownAs(key, raw)); if (!r) continue;
      const of = seen.get(key) ?? seen.set(key, new Map()).get(key)!, before = key === "errorClass" ? undefined /* two codes may be one cause to a person */ : [...of].find(([v0, s0]) => (v0 === raw) !== (s0 === r.v));
      if (before) bad.push(`${key}: ${raw} is shown as "${r.v}", ${before[0]} as "${before[1]}"`); of.set(raw, r.v); continue;
    }
    const mark = l.match(/^<!-- (.+?)(?: (v\d+))?(?: sig=(.+))? -->$/), inner = l.replace(/^<!-- | -->$/g, "");
    if (l === "| field | value |") part("Layout", "Table lines, no content"); else if (l.startsWith("**APAD problem report**")) part("First line", l.replace(/\*\*/g, "")); else if (l === "|---|---|") continue; // one entry for the lines of the table
    else if (mark) part("Hidden marks", inner.startsWith("apad-sig: ") ? `The number of this problem, the same for everyone who has it: ${inner.slice(10)}` : inner.startsWith("apad-report-plus ") ? `An addition to the report of problem ${mark[3]}, form ${mark[2].slice(1)}` : `A report of APAD's, form ${mark[2]?.slice(1)}`);
    else if (l === "seen again after the fix") take(l, (r) => has(r.v, l)); else take(l, (r) => r.v === l && /^As it stands/.test(r.k));
  }
  for (const [k, l] of groups) take(`${k} ${l.join(" / ")}`, (r) => r.k === k && r.v === l.join("\n"));
  if (title && left[0]?.k !== "Title") bad.push("the title is not first"); if (left.at(-1)?.k !== "Layout") bad.push("the layout is not last");
  if (open.length) { if (none) none.used = true; if (none?.v !== open.join("; ")) bad.push(`not known: ${open.join("; ")} but shown ${none?.v}`); }
  for (const r of left) if (!r.used) bad.push(`not in the text: ${r.k} ${r.v}`);
  return bad;
}

// Each case of the table of a report the user asks for (D123 l), in its own words: the answers are staged in the page (the
// server's own are proved in tools/report-guard-test.ts), the page is the real one. At each size: nothing is cut off or
// wider than the screen, and on a phone every button can be hit. The pictures say what they show in their names:
// panel-<state> the report, whole; page-<state>; form-<state>.
const SIZES = [[1280, 800, 1, false], [390, 844, 2, true], [360, 740, 3, true]] as const;
export async function reportsTableChecks(o: { p: Page; repo: string; /** the repository this server reports to, which its choices name */ own: string; v: R.Vocab; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { p, repo, v, check, shot } = o, J = (x: unknown) => JSON.stringify(x), H = 3600_000, now = Date.now(), iss = (n: number) => `https://github.com/${repo}/issues/${n}`, S = "v1-0123456789ab";
  const row = (x: any = {}) => ({ sig: S, component: "apad", kind: "exception", frame: "server/main.ts:api", count: 3, first: now - 30 * H, last: now - 2 * H, state: "ready", stateText: "ready to send", why: "it came from APAD's own program", canSend: true, security: false, asked: true, ...x });
  const seven = { count: 7 }; // the count the samples of a comment are made of
  const plain = (sig: string, x: any = {}) => row({ sig, asked: undefined, ...x });
  const list = (x: any = {}, r: any = {}, more: any[] = []) => ({ mode: "off", consent: { text: CONSENT_TEXT, agreed: x.mode && x.mode !== "off" ? CONSENT_TEXT : 0 }, firstSendConfirmed: false, signin: { kind: "settings" }, eligible: null, unchecked: { reason: "unconfirmed" }, rows: [...more, row(r)], sent: [], ...x });
  const made = everyReport(v), of = (name: string) => made.find((x) => x.name === name)!;
  const offer = (x: any = {}) => ({ repo, title: of("exception").title, body: of("exception").body, hash: "0".repeat(64), path: "api", show: "report", private: false, public: true, asked: true, account: { login: "sample-user", from: "cli" }, ticket: "1".repeat(64), until: now + 600_000, ...x });
  const cannot = (reason: string, text: string, x: any = {}) => offer({ ticket: undefined, until: undefined, cannot: { reason, text }, ...x });
  const text = (name: string) => ({ title: of(name).title, body: of(name).body });
  const about = { kind: "user-report", about: { part: "sessions", what: "stuck", flow: "session-output" }, why: "you asked for this report" };
  /** an entry the recorder made */
  const about0 = (sign: string, more: any = {}) => ({ sign, part: "notes", flow: "notes-round", steps: [{ flow: "request", step: "answer", times: 3 }, { flow: "notes-round", step: "look", times: 1 }, { flow: "notes-round", step: "sync", times: sign === "loop-in-step" ? 1 : 40 }], ended: "by-itself", lasted: 95_000, processor: 98, slept: false, ...more });
  /** the report of that entry, as the server makes it from the same record: picture and message are about one thing */
  const told = (sign: string, more: any = {}) => { const seen = JSON.parse(J(about0(sign, more))), kind = sign === "repeat" ? "repeat" : sign === "waiting" ? "wait" : "stall", x = R.build({ component: "apad", kind, version: "v2026.12.13-1a2b3c4", prerelease: false, os: "linux", arch: "x64", bun: "1.4.5", claudeCode: "2.1.328", count: 3, sessions: 2, firstSeenDays: 0, seen }, v, places()); return { title: x.title, body: x.body }; };
  const saw = (sign: string, more: any = {}) => ({ kind: sign === "repeat" ? "repeat" : sign === "waiting" ? "wait" : "stall", frame: "-", about: JSON.parse(J(about0(sign, more))), why: "" }), NONE = offer({ ticket: undefined, show: "none", title: "", body: "" });
  const older = (mode: string) => ({ mode, firstSendConfirmed: true, eligible: true, signin: { kind: "cli", login: "sample-user" }, consent: { text: CONSENT_TEXT, agreed: 1 } });
  const differ = { eligible: false, notEligible: { reason: "modified", text: NOT_ELIGIBLE.modified } }, off = [plain("v1-00000000000a", { canSend: false, frame: "server/update.ts:apply", count: 1 }), plain("v1-00000000000b", { canSend: false, kind: "client", frame: "web/app.js:x" })];
  const YES = /^Review and (post|send privately)$/, POST = "Post publicly as sample-user";
  /** `badge`: the entry's state word while its report is open; `go`: what is done after it opened, with the answer to the Send (or "hang") and the list after it */
  type Case = { name: string; /** false: the browser lets nothing be copied */ clip?: boolean; list: any; listAfter?: any; answer: any; /** the answer where the entry is only looked at */ look?: any; status?: number; badge: RegExp; want: RegExp[]; not?: RegExp[]; button: string | null; /** what the menu says of the page then */ nav?: RegExp; /** its OK puts it away */ ok?: true; link?: string; also?: string[]; go?: { send: any; status?: number; answer?: any; until: string } };
  const cases: Case[] = [
    { name: "off", list: list({}, {}, off), answer: offer(), badge: YES, want: [/Public: anyone can read it/, /sample-user, the GitHub account this computer is signed in with/, /You cannot delete it/, /The developer may answer there; GitHub tells you/, /complete message, in plain words/, /Nothing else is posted\. ?Title ?\[report\] apad exception: .*The problem ?Reported for.*What it is ?An error in APAD's server ?Posted as: An error in APAD's program.*Versions and system ?Version of APAD.*How often ?How often it was seen.*Also in it ?First line.*Hidden marks.*Table lines, no content ?Show the exact text/, /Only this one is posted\. Problem reports stay off/], button: POST, also: ["Open on GitHub instead", "Don't send this one"] },
    { name: "long-account-name", list: list(), answer: offer({ account: { login: "a-name-as-long-as-github-lets-one-be-39ch", from: "cli" } }), badge: YES, want: [/a-name-as-long-as-github-lets-one-be-39ch, the GitHub account/], button: "Post publicly as a-name-as-long-as-github-lets-one-be-39ch" },
    { name: "automatic-mode", list: list({ mode: "auto", firstSendConfirmed: true, eligible: true, signin: { kind: "cli", login: "sample-user" } }), answer: offer(), badge: YES, want: [/Public: anyone can read it/, /APAD sends them by itself/], not: [/stay off/], button: POST },
    { name: "no-signin", list: list({ signin: { kind: "none" } }), answer: offer({ path: "link", account: null, linkUrl: iss(0) }), badge: YES, want: [/You post it there, with the account your browser is signed in with/, /choose Submit/, /Public: anyone can read it/], button: "Open GitHub to post it publicly" },
    { name: "comment", list: list({}, seven), answer: offer({ title: "Comment on #12", body: of("comment").body, show: "comment", comment: { n: 12, url: iss(12), regression: false } }), badge: YES, want: [/as a comment on issue #12 of/, /already reported/], not: [/You cannot delete it/, /Title/], button: "Post comment publicly as sample-user" },
    { name: "existing", list: list({ signin: { kind: "none" } }), answer: offer({ path: "link", show: "existing", title: "", body: "", account: null, existing: { n: 12, url: iss(12), seenAt: now } }), badge: /^Already reported$/, want: [/Someone already reported this/, /thumbs-up/], not: [/Don't send this one/, /waits for your yes/], button: null, link: iss(12) },
    { name: "fix-coming", list: list({}, { issue: { n: 12, url: iss(12) } }), listAfter: list({}, { asked: undefined, state: "fix-coming", canSend: false, issue: { n: 12, url: iss(12) } }), answer: cannot("nothing", "#12 is closed; its fix is on its way.", { show: "none", title: "", body: "" }), badge: /^Fix on its way$/, want: [/fixed already \(issue #12\)\. The update with the fix is not out yet; the Update page offers it when it is/], not: [/complete message/, /Don't send this one/, /waits for your yes/], button: null, also: ["OK"], nav: /^problems seen/, ok: true, link: iss(12) },
    { name: "no-record", list: list({}, about), answer: offer(text("asked session-output")), badge: YES, want: [/A problem you reported: It hangs/, /Sessions and their terminal/, /no record of this problem\. The message holds your answers, the versions, your kind of system and the counts below/], not: [/seen 3 times/i, /says only/], button: POST },
    { name: "yes-given-before-a-restart", list: list({}, { asked: undefined, again: true, stateText: "you said yes to this one, but APAD was restarted before it could be sent: look at it again" }), answer: offer(), badge: /^Not posted: review it again$/, want: [/You said yes to this one, but APAD was restarted before it could be posted\. Nothing was posted/], button: POST, also: ["Don't send this one"] },
    { name: "long-hang-report", list: list({}, saw("loop-in-step")), answer: offer(told("loop-in-step")), badge: YES, want: [/APAD got stuck/, /One step of its work ran on without an end\. Meanwhile APAD gave no answer\. What it was doing: syncing private notes\./, /What APAD was doing ?Syncing private notes/, /One step repeats without end/, /Its last steps/, /Seen 3 times/, /What it is ?APAD got stuck ?Posted as: APAD hung or was overloaded/], not: [/no record of this problem/, /asked for/i, /stays on this computer/], button: POST },
    ...([[false, "question-before-the-report"], [true, "it-is-the-same-problem"]] as const).map(([same, name]): Case => ({ name, list: list({ requests: [{ id: "11111111-1111-4111-8111-111111111111", session: "s-1", at: now - 60_000, part: "notes", what: "stuck", when: "now", sig: S, found: true, ...(same ? { same } : {}) }] }, { frame: "server/github.ts:api" }), answer: offer(), badge: same ? YES : /^First a question$/, button: same ? POST : null,
      want: same ? [/An error in the connection to GitHub/, /You said that this is your problem \(it hangs\)\. Your own answers are not in the message: it is about what APAD recorded/, /complete message/] : [/A problem you reported: It hangs/, /You said: it hangs \(Private notes\)\./, /APAD recorded an error in the connection to GitHub (at|on) .+\. ?Is it the same problem\?/, /No: the report holds only your answers/], not: same ? [/Is it the same problem/] : [/Who can read it/, /complete message/, /says more/], also: same ? ["It is another problem"] : ["Yes, the same problem", "No, another problem"] })),
    { name: "went-in-circles", list: list({}, saw("loop-over-steps")), answer: offer(told("loop-over-steps")), badge: YES, want: [/APAD went round in circles/, /the same few steps over and over/], button: POST },
    { name: "waited-for-github", list: list({}, saw("waiting", { wait: { name: "github-answer", state: "far-over" } })), answer: offer(told("waiting", { wait: { name: "github-answer", state: "far-over" }, lasted: 700_000, processor: 2 })), badge: YES, want: [/APAD waited without end/, /It waited for an answer from GitHub, much longer than it ever should/, /What it is ?APAD waited without end ?How it showed/], not: [/Posted as/], button: POST },
    { name: "first-read-what-is-new", list: list(older("ask"), saw("waiting", { wait: { name: "git", state: "over" } })), answer: cannot("consent", "read what is new first", { ...told("waiting", { wait: { name: "git", state: "over" } }), account: null }), badge: /^First read what is new$/, want: [/Before it can be posted: a report can hold more than when you turned problem reports on/, /New in a report ?For a problem without an error message/, /It waited for Git, much longer/, /Show the text/], not: [/Who can read it/, /It cannot be posted now/], button: null, also: ["I agree, go on to the report", "Don't send this one"] },
    ...([["busy", "stays-here-busy", /much of the processor, and nothing came of it/], ["repeat", "stays-here-same-work-again", /began the same work again and again/]] as const).map(([sign, name, says]): Case => ({ name, list: list({}, { ...saw(sign), asked: undefined, state: "local", canSend: false }), answer: {}, look: NONE, badge: /^Stays on this computer$/, want: [says, /stays on this computer in this version: APAD cannot yet tell well enough when it is a fault/, /choose Report a problem at the top of this page/], not: [/Show me the report/, /Don't send this one/, /Nothing would be sent/], button: null })),
    ...([["blocked", "not-sure-stood-still", /a drive that does not respond/], ["memory", "not-sure-much-memory", /more than 3 GB/], ["frozen", "not-sure-restarted-by-the-user", /you chose to restart it\. APAD could not see what it was doing before\./], ["loop-in-step", "not-sure-went-on-by-itself", /It went on by itself, and on a slow computer/]] as const).map(([sign, name, says]): Case => ({ name, list: list({ mode: "ask", eligible: true }, { ...saw(sign, sign === "frozen" ? { flow: undefined, part: undefined, steps: undefined, lasted: undefined, processor: undefined, slept: undefined, ended: "restarted" } : sign === "memory" ? { memory: 3.4, lasted: undefined, processor: undefined } : {}), asked: undefined, state: "held", canSend: false }), answer: {}, look: NONE, badge: /^Held: not sure it comes from APAD$/, want: [says, /So it stays on this computer, unless you report it/], not: [/in this version/, /does not report this by itself/, /What it was doing: .*could not see what/], button: null, also: ["Show me the report"] })),
    { name: "this-computer", list: list({}, { why: "this computer answered ENOSPC" }), answer: offer(text("errno ENOSPC")), badge: YES, want: [/This computer seems to be the cause: your disk is full/], button: POST },
    { name: "private", list: list({}, { ...about, about: { part: "page", what: "showed-private" }, security: true }), answer: offer({ ...text("asked page showed-private"), private: true, public: false }), badge: YES, want: [/Private: only APAD's developer can read it/, /Only this one is sent/], not: [/Public/, /touches APAD's security/, /Open on GitHub instead/], button: "Send privately as sample-user" },
    { name: "private-no-signin", list: list({ signin: { kind: "none" } }, { security: true }), answer: offer({ path: "link", account: null, private: true, public: false, linkUrl: iss(0) }), badge: YES, want: [/private report form opens empty: the button copies the text, and you paste it there/, /touches APAD's security/], not: [/Public:/], button: "Copy the text and open GitHub" },
    { name: "changed-files", list: list(), listAfter: list(differ, { canSend: false }), answer: cannot("notEligible", NOT_ELIGIBLE.modified), badge: /^Cannot be posted now$/, want: [/^.{0,160}It cannot be posted now\. This APAD's program files differ from the release/, /Update APAD, then it can be posted/, /Show the text/], not: [/Who can read it/], button: null, also: ["Open the Update page"] },
    { name: "changed-files-only-looked-at", list: list(differ, { canSend: false }), answer: {}, badge: /^Cannot be posted now$/, want: [/It cannot be posted now\. This APAD's program files differ from the release/, /Show the text/], button: null, also: ["Open the Update page"] },
    { name: "no-account", list: list(), answer: cannot("account", "GitHub could not be reached, so APAD cannot say under which account the report would be posted. Try again; if your browser reaches GitHub, you can also post it there yourself.", { account: null }), badge: /^Cannot be posted now$/, want: [/APAD cannot post it now\..*cannot say under which account.*Or post it on GitHub yourself ?Read it first\. “Open on GitHub instead” stands at the end of this report\..*Public: anyone can read it.*as a new issue of.*the account your browser is signed in with.*You cannot delete it.*complete message/], not: [/Show the text/], button: null, also: ["Try again", "Open on GitHub instead"] },
    { name: "refused-program", list: list(), answer: { error: NOT_THE_PAGE.session, state: "program", program: "session" }, status: 403, badge: /^Cannot be posted from here$/, want: [/^.{0,120}Not done: this must be pressed in your own browser\./, /open it yourself and come back; or post the report on GitHub yourself/, /Who can read it.*Where it goes.*Under which name.*Afterwards/, /complete message/], not: [/Show me the report/], button: null, link: iss(0), also: ["Open GitHub to post it publicly"] },
    { name: "posting", list: list(), answer: offer(), badge: YES, want: [/Posting…/], button: POST, go: { send: "hang", until: "/Posting…/.test(l.textContent)" } },
    { name: "posted", list: list(), listAfter: list({ sent: [{ sig: S, what: "issue", n: 31, url: iss(31), date: new Date(now).toISOString() }] }, { state: "sent", canSend: false, issue: { n: 31, url: iss(31) } }), answer: offer(), badge: /^Issue #31 \(public\)$/, want: [/Posted publicly as issue #31\. The developer may answer there; GitHub tells you\. Problem reports are still off\./], button: null, link: iss(31), go: { send: { state: "sent", text: "Posted publicly as issue #31. The developer may answer there; GitHub tells you." }, until: "!l.querySelector('.rep-pv')&&l.querySelector('.rep-note')" } },
    { name: "posting-failed", list: list(), answer: offer(), badge: YES, want: [/GitHub could not be reached\. Nothing was sent, and nothing is queued/, /complete message/], button: POST, go: { send: { error: "GitHub could not be reached. Nothing was sent, and nothing is queued since problem reports are off." }, status: 503, until: "l.querySelector('.rep-pv-msg.err')" } },
    { name: "text-changed-meanwhile", list: list(), answer: offer(), badge: YES, want: [/^.{0,160}Not posted: the problem happened again\. What is new is marked/, /How often it was seen.{0,20}Before: 2-5 times/, /First seen.{0,40}Before: /, /complete message/], button: POST, go: { send: { error: "changed", state: "changed" }, status: 409, answer: offer(text("often")), until: "l.querySelector('.rep-pv-msg.top')" } },
    { name: "another-account-meanwhile", list: list(), answer: offer(), badge: YES, want: [/Not posted: the GitHub account is another one now\. What is new is marked/, /other-user, the GitHub account this computer is signed in with ?Before: sample-user, the GitHub account/], not: [/Before: \d/, /Before: GitHub/], button: "Post publicly as other-user", go: { send: { error: "changed", state: "changed" }, status: 409, answer: offer({ account: { login: "other-user", from: "cli" } }), until: "l.querySelector('.rep-pv-msg.top')" } },
    { name: "found-on-github-meanwhile", list: list({}, seven), answer: offer(), badge: YES, want: [/Not posted: the same problem was found on GitHub meanwhile, so it would be added there as a comment\./, /as a comment on issue #12 .*Before: GitHub, as a new issue of/], button: "Post comment publicly as sample-user", go: { send: { error: "changed", state: "changed" }, status: 409, answer: offer({ title: "Comment on #12", body: of("comment").body, show: "comment", comment: { n: 12, url: iss(12), regression: false } }), until: "l.querySelector('.rep-pv-msg.top')" } },
    { name: "private-copied", list: list({ signin: { kind: "none" } }, { security: true }), listAfter: list({ signin: { kind: "none" } }, { security: true, state: "opened", stateText: "opened on GitHub: submit it there" }), answer: offer({ path: "link", account: null, private: true, public: false, linkUrl: iss(0) }), badge: /^Opened on GitHub/, want: [/Copied: paste it into GitHub's private report form, and send it there\. ?Open it on GitHub ?Copy the text again/], button: null, link: iss(0), go: { send: { state: "opened", text: "Paste the report shown into GitHub's private report form.", open: iss(0) }, until: "!l.querySelector('.rep-pv')&&l.querySelector('.rep-note')&&window.__clip.includes('apad-sig')" } },
    { name: "private-copying-refused", clip: false, list: list({ signin: { kind: "none" } }, { security: true }), answer: offer({ path: "link", account: null, private: true, public: false, linkUrl: iss(0) }), badge: YES, want: [/did not allow copying\. Mark the text above and copy it yourself, then press “Open GitHub to send it privately”/, /paste the text you copied there/], button: "Open GitHub to send it privately", go: { send: "hang", until: "/did not allow copying/.test(l.textContent)&&l.querySelector('.rep-pv-exact').open" } },
    { name: "no-account-comment", list: list({}, seven), answer: cannot("account", "GitHub could not be reached, so APAD cannot say under which account the report would be posted.", { account: null, title: "Comment on #12", body: of("comment").body, show: "comment", comment: { n: 12, url: iss(12), regression: false } }), badge: /^Cannot be posted now$/, want: [/Or post it on GitHub yourself.*issue #12 of/], button: null, also: ["Try again", "Open on GitHub instead"] },
    ...([["sent-with-its-text", "issue", /Posted publicly as issue #31, .*What was posted.*Word for word as APAD sent it/], ["commented-with-its-text", "comment", /Posted as a public comment on issue #31, .*What was posted/], ["sent-text-not-kept", "", /Posted publicly as issue #31\./]] as const).map(([name, what, says]): Case => ({ name, list: list({ mode: "ask", eligible: true, firstSendConfirmed: true, sent: [{ sig: S, what: what || "issue", n: 31, url: iss(31), date: new Date(now - H).toISOString() }] }, { ...(what === "comment" ? seven : {}), asked: undefined, state: what === "comment" ? "commented" : "sent", canSend: false, issue: { n: 31, url: iss(31) } }), answer: {}, look: { ...NONE, ...(what ? { posted: { what, n: 31, url: iss(31), date: new Date(now - H).toISOString(), ...(what === "comment" ? { title: "Comment on #31", body: of("comment").body } : text("exception")) } } : {}) }, badge: what === "comment" ? /^Comment on #31 \(public\)$/ : /^Issue #31 \(public\)$/, want: [says], not: [/would send/, /today's text/, /Don't send this one/, ...(what ? [] : [/What was posted/, /Show the exact text/, /Word for word/])], button: null, link: iss(31) })),
    { name: "fix-is-out", list: list({ mode: "ask", eligible: true }, { asked: undefined, state: "fix-coming", fixedIn: "v1.8.0", canSend: false, issue: { n: 12, url: iss(12) } }), answer: {}, look: NONE, badge: /^Fixed in v1\.8\.0: update APAD$/, want: [/The fix for this problem is out, in v1\.8\.0 of APAD\./], not: [/on its way/, /not out yet/], button: null, also: ["Open the Update page"] },
    { name: "opened-on-github", list: list({ signin: { kind: "none" } }), listAfter: list({ signin: { kind: "none" } }, { state: "opened", stateText: "opened on GitHub: not seen there yet" }), answer: offer({ path: "link", account: null, linkUrl: iss(0) }), badge: /^Opened on GitHub/, want: [/choose Submit there/], button: null, link: iss(0), go: { send: { state: "opened", text: "GitHub opens with the report filled in: choose Submit there.", open: iss(0) }, until: "!l.querySelector('.rep-pv')&&l.querySelector('.rep-note')" } },
  ];
  await p.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const q=String(u).split('?')[0],a=(j,s=200)=>new Response(JSON.stringify(j),{status:s,headers:{'content-type':'application/json'}});
    if(!q.startsWith('/api/reports')||q==='/api/reports/choices')return f(u,o);if(q==='/api/reports'){if(window.__tList==='fail')throw new TypeError('Failed to fetch');return a(window.__tList)}
    if(q==='/api/reports/ticket'){if(window.__tAfter&&!window.__tSend)window.__tList=window.__tAfter;return a(window.__tAnswer,window.__tStatus)}if(q==='/api/reports/preview')return a(window.__tLook);if(q==='/api/reports/ask'&&window.__tAsk)return a(window.__tAsk,403);
    if(q==='/api/reports/send'){const s=window.__tSend;if(s.send==='hang')return new Promise((ok)=>{window.__tLet=()=>ok(a({error:'ended by the check'},500))});if(window.__tAfter)window.__tList=window.__tAfter;if(s.answer)window.__tAnswer=s.answer;return a(s.send,s.status||200)}return a({error:'not staged'},500)};return 1})()`);
  const L = `#reports-sec li.rep-row[data-sig="${S}"]`, page = async (l: any) => { await p.ev(`document.getElementById('rep-changed-all').open=false;window.__tList=${J(l)};window.__tAfter=null;window.__tSend=null;window.__tAsk=null;1`); await p.ev(`(()=>{if(!document.getElementById('menu').open){${openMenu}};return 1})()`); await p.ev(`(()=>{${openMenuPage("reports")};return 1})()`); };
  const wrong: string[] = [], layout: string[] = [];
  // one picture of the whole view, on a screen long enough for it; 390 looks as 360 does and is only measured
  const both = async (name: string, [w, h, dpr, mobile]: typeof SIZES[number]) => {
    if (w === 390) return; let tall: number = h;
    for (let i = 0; i < 4; i++) { const more = Number(await p.ev(`(()=>{const e=document.querySelector('#menu .m-pages');return e.scrollHeight-e.clientHeight})()`)); if (more <= 0) break; tall += more + 8; await p.viewport(w, tall, dpr, mobile); if (!mobile) await p.ev(`document.getElementById('menu').style.height='${tall - 24}px';1`); }
    if (tall > h) await p.ev(`document.querySelector('#menu .m-pages').scrollTop=0;1`); await shot(p, `${name}-${w}`); if (tall > h) { await p.ev(`document.getElementById('menu').style.height='';1`); await p.viewport(w, h, dpr, mobile); }
  };
  const MEASURE = `const pg=document.querySelector('#menu .m-pages'),seen=(e)=>e.getClientRects().length&&(!e.checkVisibility||e.checkVisibility());
    const wide=(l)=>[...l.querySelectorAll('*')].filter((e)=>seen(e)&&(e.getBoundingClientRect().right>innerWidth+0.5||(!e.classList.contains("rep-says")&&e.scrollWidth>e.clientWidth+(e.querySelector(".rep-line")?13:1)&&getComputedStyle(e).display!=='inline'))).map((e)=>e.className||e.tagName);
    const small=(l)=>[...l.querySelectorAll('button,summary,select,.rep-pv-lead > a')].filter((e)=>seen(e)&&e.getBoundingClientRect().height<43.5).map((e)=>e.id||e.textContent.slice(0,40));`;
  // ---- the list against the text, for every report there can be ----
  try {
    await p.viewport(1280, 800); await page(list()); await p.waitFor(`document.querySelector('${L} .rep-line')`, 5000);
    const bad: string[] = [], seen = new Map<string, Map<string, string>>(), keys = new Set<string>();
    for (const r of made) {
      const got = JSON.parse(String(await p.ev(`(async()=>{window.__tStatus=200;window.__tAnswer=${J(offer(r.title ? { title: r.title, body: r.body } : { title: "Comment on #12", body: r.body, show: "comment", comment: { n: 12, url: iss(12), regression: false } }))};
        const q=(c)=>document.querySelector('${L} '+c);q('.rep-line').click();for(let i=0;i<400&&!q('.rep-read');i++)await new Promise((k)=>setTimeout(k,5));
        const rows=[...document.querySelectorAll('${L} .rep-read > div')].filter((e)=>e.checkVisibility()).map((e)=>[e.querySelector('dt').textContent,[...e.querySelectorAll('dd > span')].map((x)=>x.textContent)]);
        const ex=q('.rep-pv-exact'),hid=!q('.rep-pv-body').checkVisibility({contentVisibilityAuto:true})||!ex.open;ex.querySelector('summary').click();
        const out={rows,hid,open:ex.open,title:q('.rep-pv-title')?q('.rep-pv-title').textContent:'',body:q('.rep-pv-body').textContent,dim:q('.rep-read.title')?getComputedStyle(q('.rep-read.title dd')).color!==getComputedStyle(q('.rep-read:not(.title):not(.marks) dd')).color:false,under:!!(q('.rep-read.marks').compareDocumentPosition(ex)&4),b:!!q('.rep-read b')};q('.rep-line').click();return JSON.stringify(out)})()`)));
      const b = listMatches(r.title, r.body, got.rows, seen); if (got.title !== r.title || got.body !== r.body) b.push("the exact text is another"); if (!got.hid || !got.open || !got.under) b.push(`the exact text is not behind its button, under the list: ${J([got.hid, got.open, got.under])}`); if (got.dim) b.push("the title is weaker than the rest"); if (got.b) b.push("a line of the text became markup");
      for (const m of r.body.matchAll(/^\| ([A-Za-z]+) \| .+ \|$/gm)) if (NAMES[m[1]]) keys.add(m[1]);
      if (b.length) bad.push(`${r.name}: ${b.slice(0, 3).join(" / ")}`);
    }
    check(`the report in plain words holds each line of its exact text, no value left out, altered or shown like another, for every kind of report, every flow, part and value (${made.length} reports); a line it does not know is shown as it stands; the exact title and text stand under it behind Show the exact text`,
      made.length > 100 && keys.size === Object.keys(NAMES).length && !bad.length, `${made.length} reports, ${keys.size} fields; ${bad.length} wrong: ${bad.slice(0, 6).join(" | ")}`);
    const consent = String(await p.ev(`document.getElementById('rep-consent').textContent.replace(/\\s+/g,' ')`)), uncovered = [...keys].filter((k) => !CONSENTED[k]?.test(consent));
    check("the consent text names all that any kind of report can hold (holds only …)", !uncovered.length && !/projects, sessions/.test(consent), uncovered.join(", "));

    for (const size of SIZES) {
      const [w, h, dpr, mobile] = size; await p.viewport(w, h, dpr, mobile);
      for (const c of cases) {
        await page(c.list);
        await p.ev(`Object.defineProperty(navigator,'clipboard',{value:{writeText:async(t)=>{if(${c.clip === false})throw new Error('no');window.__clip=t}},configurable:true});window.__exec=window.__exec||document.execCommand.bind(document);document.execCommand=(...a)=>${c.clip === false}?false:window.__exec(...a);window.__tAfter=${J(c.listAfter ?? null)};window.__tSend=${J(c.go ?? null)};window.__tAnswer=${J(c.answer)};window.__tStatus=${c.status ?? 200};window.__tLook=${J(c.look ?? offer({ ticket: undefined, path: "link", account: undefined, linkUrl: iss(0) }))};1`);
        await p.waitFor(`document.querySelector('${L} .rep-line')`, 5000); const first = await p.ev(`(()=>{const w=document.getElementById('rep-wait'),n=document.getElementById('rep-new');return !w.hidden&&w.getBoundingClientRect().top<n.getBoundingClientRect().top&&document.getElementById('rep-optin').hidden})()`); await p.ev(`document.querySelector('${L} .rep-line').click();1`);
        let there = await p.waitFor(`(()=>{const b=document.querySelector('${L} .rep-pv');return !!b&&!/Loading|Preparing/.test(b.textContent)&&document.activeElement===b})()`, 5000);
        if (c.go) { await p.ev(`document.querySelector('${L} .rep-pv-send').click();1`); there = there && await p.waitFor(`(()=>{const l=document.querySelector('${L}');return ${c.go.until}})()`, 5000); }
        const got = JSON.parse(String(await p.ev(`JSON.stringify((()=>{${MEASURE}const l=document.querySelector('${L}'),b=l.querySelector('.rep-pv'),s=l.querySelector('.rep-pv-send'),t=(b||l).textContent+' '+l.textContent+' '+document.getElementById('rep-state').textContent;
          return {text:t.replace(/\\s+/g,' '),badge:l.querySelector('.rep-st').textContent,button:s?s.textContent:null,all:[...l.querySelectorAll('button:not(.rep-line),.rep-pv-lead a')].map((e)=>e.textContent),links:[...l.querySelectorAll('a')].map((a)=>a.getAttribute('href')),nav:document.getElementById('nav-reports').textContent,say:document.getElementById('rep-list-say').checkVisibility()?document.getElementById('rep-list-say').textContent:'',edges:[...new Set([...l.querySelectorAll('.rep-facts dd,.rep-read dd')].filter(seen).map((e)=>Math.round(e.getBoundingClientRect().left)))],lead:b?b.querySelectorAll('.primary,.rep-pv-lead > *').length:0,wide:wide(l),small:small(l),card:!document.getElementById('rep-optin').hidden,page:pg.scrollWidth>pg.clientWidth+1}})())`)));
        if (w === 1280) { const miss = [...c.want.filter((x) => !x.test(got.text)).map(String), ...(c.not ?? []).filter((x) => x.test(got.text)).map((x) => `has ${x}`), ...(c.badge.test(got.badge) ? [] : [`state ${got.badge}`]), ...(got.button !== c.button ? [`button ${got.button}`] : []), ...(c.also ?? []).filter((x) => !got.all.includes(x)).map((x) => `no ${x}`), ...(got.all.includes("Close") ? ["Close"] : []), ...(got.card ? ["the general explanation is open beside it"] : []), ...(/You can open one/.test(got.say) && (c.list.eligible === false || c.list.rows.every((x: any) => x.state === "local")) ? ["offers to post what cannot be"] : []), ...(got.edges.length > 1 ? [`values at ${got.edges}`] : []), ...(c.nav && !c.nav.test(got.nav) ? [`menu ${got.nav}`] : []), ...(got.lead > 1 ? [`${got.lead} leading`] : []), ...(c.link && !got.links.includes(c.link) ? [`no link ${c.link}`] : []), ...(first || !c.list.rows.at(-1).canSend || !c.list.rows.at(-1).asked ? [] : ["not first on the page"]), ...(there ? [] : ["not shown"])]; if (miss.length) wrong.push(`${c.name}: ${miss.join(", ")} in ${got.text.slice(0, 900)}`); }
        if (!there || got.wide.length || got.page || (mobile && got.small.length)) layout.push(`${c.name} at ${w}: ${J({ there, wide: got.wide, page: got.page, small: got.small })}`);
        if (c.go) await p.ev(`document.querySelector('${L} ${c.go.send === "hang" || c.name === "posting-failed" ? ".rep-pv-lead" : ".rep-line"}').scrollIntoView({block:'${c.go.send === "hang" || c.name === "posting-failed" ? "end" : "start"}'});1`);
        await both(`panel-${c.name}`, size);
        if (c.name === "off" || c.name === "changed-files") {
          await p.ev(`(()=>{for(const d of document.querySelectorAll('${L} .rep-pv details'))d.open=true;return 1})()`); const o2 = JSON.parse(String(await p.ev(`JSON.stringify((()=>{${MEASURE}const l=document.querySelector('${L}');return {wide:wide(l),small:small(l)}})())`)));
          if (o2.wide.length || (mobile && o2.small.length)) layout.push(`${c.name}, exact text open, at ${w}: ${J(o2)}`); await both(`panel-${c.name}-exact-text-open`, size);
        }
        if (c.ok) { await p.ev(`document.querySelector('${L} .rep-pv-ok').click();1`); if (!(await p.waitFor(`document.getElementById('rep-wait').hidden&&!document.querySelector('#reports-sec .rep-pv')`, 5000))) wrong.push(`${c.name} at ${w}: its OK does not put it away: ${await p.ev(`document.getElementById("reports-sec").innerText.slice(0,600)`)}`); }
        if (c.go?.send === "hang" && c.clip !== false) { await p.ev(`window.__tLet();1`); await p.waitFor(`document.querySelector('${L} .rep-pv-msg.err')`, 5000); }
      }
      // ---- the page itself ----
      const many = [plain("v1-000000000001", { state: "environment", canSend: false, why: "this computer answered ENOSPC", frame: "server/projects.ts:scan" }), plain("v1-000000000002", { count: 4 }), plain("v1-000000000003", { kind: "crash", frame: "server/sessions.ts:x", state: "commented", canSend: false, issue: { n: 7, url: iss(7) } }), plain("v1-000000000004", { frame: "server/github.ts:api", state: "signin" }),
        plain("v1-000000000005", { kind: "hook", state: "fix-coming", canSend: false, issue: { n: 9, url: iss(9) } }), plain("v1-000000000006", { kind: "update", state: "fixed", fixedIn: "v1.8.0", canSend: false }), plain("v1-000000000007", { kind: "session-end", state: "claude-code", canSend: false }), plain("v1-000000000008", { kind: "agent-report", state: "held", canSend: false }),
        plain("v1-000000000009", { kind: "client", count: 27, state: "dismissed", stateText: "not sent: you chose not to", canSend: false }), plain("v1-00000000000a", { frame: "server/update.ts:x", state: "waiting", stateText: "", count: 1, canSend: false }), plain("v1-00000000000b", { frame: "server/artifacts.ts:x", state: "privacy", canSend: false }), plain("v1-00000000000c", { kind: "stall", security: true })];
      const recorded = [["loop-in-step", {}], ["loop-over-steps", {}], ["waiting", { wait: { name: "git", state: "over" } }], ["repeat", null], ["busy", null], ["blocked", {}], ["memory", {}], ["frozen", {}]].map(([sign, m]: any, i) => plain(`v1-0000000000${20 + i}`, { ...saw(sign, m ?? {}), count: i + 1, ...(i < 3 ? {} : { canSend: false, state: m ? "held" : "local" }) }));
      const old1 = { sig: "v1-0000000000ff", what: "issue", n: 4, url: iss(4), date: new Date(now - 700 * H).toISOString() }, named = { sig: "v1-0000000000fe", kind: "stall", frame: "-", about: { sign: "loop-in-step" }, what: "issue", n: 6, url: iss(6), date: new Date(now - 200 * H).toISOString() }; // one sent by a version that kept no name, and one whose problem has left the list
      const on = { firstSendConfirmed: true, eligible: true, signin: { kind: "cli", login: "sample-user" }, rows: many, sent: [{ sig: "v1-000000000005", kind: "hook", frame: "-", what: "issue", n: 9, url: iss(9), date: new Date(now - H).toISOString() }, { sig: "v1-000000000003", kind: "crash", frame: "server/sessions.ts:x", what: "comment", n: 7, url: iss(7), date: new Date(now - 90 * H).toISOString() }, named, old1] };
      const pages: [string, any, string?][] = [["off", list({ rows: off })], ["on-ask-each-time", list({ ...on, mode: "ask", rows: off.map((x) => ({ ...x, canSend: true })) })], ["many-of-one-name", list({ ...on, mode: "ask", rows: ["x is not a function", "cannot read … of undefined", "unexpected end of the file while the list of projects was read", "… …"].map((says, i) => plain(`v1-0000000000${30 + i}`, { says, count: i + 2, ...(i === 1 ? { state: "waiting", stateText: "waits until it also happens after a restart", canSend: false } : {}) })) })], ["on-send-automatically", list({ ...on, mode: "auto", rows: off })], ["on-asks-again-after-a-restart", list({ ...on, mode: "ask", autoEnded: true, rows: off.map((x, i) => ({ ...x, canSend: i > 0 })) })], ["reports-can-hold-more-not-now", list({ ...on, ...older("ask"), consent: { text: CONSENT_TEXT, agreed: 1, notNow: true }, rows: recorded })], ["many-problems", list({ ...on, mode: "ask" })], ["many-problems-nothing-to-do-open", list({ ...on, mode: "ask" }), "document.getElementById('rep-rest').open=true"], ["reports-can-hold-more-ask-each-time", list({ ...on, ...older("ask"), rows: recorded })], ["reports-can-hold-more-send-automatically", list({ ...on, ...older("auto"), rows: recorded })], ["reports-can-hold-more-whole-text-open", list({ ...on, ...older("ask"), rows: recorded }), "document.getElementById('rep-changed-all').open=true"], ["what-the-recorder-saw", list({ ...on, mode: "ask", rows: recorded })], ["what-the-recorder-saw-while-off", list({ rows: recorded.map((x) => ({ ...x, canSend: false })) })], ["loading-failed", list({ ...on, mode: "ask" }), "window.__tList='fail';document.getElementById('rep-retry').click()"]];
      for (const [name, l, then] of pages) {
        await page(l); await p.waitFor(`document.querySelectorAll('#reports-sec li.rep-row[data-sig]').length===${l.rows.length}`, 5000);
        if (then) { await p.ev(`(()=>{${then};return 1})()`); if (name === "loading-failed") await p.waitFor(`!document.getElementById('rep-err').hidden`, 5000); }
        const m = JSON.parse(String(await p.ev(`JSON.stringify((()=>{${MEASURE}const s=document.getElementById('reports-sec'),v=[...s.querySelectorAll('.rep-line')].filter((e)=>e.checkVisibility());return {wide:wide(s).filter((x)=>x!=='rep-form'&&!(x==='rep-d'&&document.querySelector('#reports-sec li[data-sig="v1-000000000030"]'))),page:pg.scrollWidth>pg.clientWidth+1,heights:[...new Set(v.map((e)=>Math.round(e.getBoundingClientRect().height)))],titles:v.filter((e)=>e.parentElement.dataset.sig).map((e)=>e.querySelector('.rep-t').textContent),sent:[...document.querySelectorAll('#rep-sent .rep-line')].map((e)=>[...e.children].map((x)=>x.textContent).join(' | ')),twice:s.querySelectorAll('li[data-sig]').length-new Set([...s.querySelectorAll('li[data-sig]')].map((e)=>e.dataset.sig)).size,live:[...s.querySelectorAll('button,input,select,a[href]')].filter((e)=>e.checkVisibility()&&!e.closest('[inert]')).map((e)=>e.id),err:document.getElementById('rep-err').innerText,needs:document.querySelectorAll('#rep-list .rep-line').length,news:document.getElementById('rep-changed').checkVisibility(),how:document.getElementById('rep-changed-how').textContent,states:[...document.querySelectorAll('#rep-list .rep-st')].map((e)=>e.textContent),every:[...document.querySelectorAll('#reports-sec .rep-st')].map((e)=>e.textContent),rest:document.getElementById('rep-rest-h').textContent,mode:document.getElementById('rep-mode-auto').checked}})())`)));
        if (m.wide.length || m.page || (m.heights.length !== 1 && !(mobile && name === "many-of-one-name"))) layout.push(`page ${name} at ${w}: ${J(m)}`);
        if (w === 1280 && name === "many-problems" && (m.needs !== 4 || m.rest !== "Nothing to do (6)" || m.twice || !/^A signal from Claude Code failed \| Issue #9 \(public\) \| .+ · its fix is on its way$/i.test(m.sent[0]) || !/^A crash in sessions \| Comment on #7 \(public\) \| /.test(m.sent[1]) || !/^APAD got stuck \| Issue #6 \(public\) \| .+ · opens on GitHub$/.test(m.sent[2]) || !/^A problem reported earlier \| Issue #4 \(public\) \| .+ · opens on GitHub$/.test(m.sent[3]) || new Set(m.titles).size !== m.titles.length)) wrong.push(`page ${name}: ${J(m)}`);
        if (w === 1280 && recorded === l.rows && (new Set(m.titles).size !== (l.mode === "off" ? 8 : 3) || (l.consent.agreed === 1 && !l.consent.notNow) !== m.news || (m.news && !(l.mode === "auto" ? /without asking, except those you ask for yourself/ : /still see each one before/).test(m.how)) || (m.news && !m.states.every((t: string) => /^Waits: first read what is new$/.test(t))))) wrong.push(`page ${name}: ${J(m)}`);
        if (name === "loading-failed" && (m.live.join() !== "rep-retry" || !(mobile ? /If trying again does not help: if this .+ is online, double-click APAD on the computer and choose Restart APAD\./ : /If trying again does not help: double-click APAD and choose Restart APAD\./).test(m.err))) wrong.push(`page ${name} at ${w}: can still be pressed: ${m.live}; says ${m.err}`);
        if (name === "many-of-one-name") { const cut = String(await p.ev(`[...document.querySelectorAll('#reports-sec .rep-d')].filter((e)=>{const s=e.querySelector('.rep-seen'),m=e.querySelector('.rep-says');if(!s)return false;const a=s.getBoundingClientRect(),b=e.getBoundingClientRect();return a.right>b.right+0.5||a.bottom>b.bottom+0.5||a.width<1||(innerWidth<721&&m.scrollHeight>m.clientHeight+1)}).map((e)=>e.textContent).join(' / ')`)); if (cut) wrong.push(`page ${name} at ${w}: how often and when, or the message, is cut off: ${cut}`); }
        if (w === 1280 && name === "many-of-one-name") { const d = JSON.parse(String(await p.ev(`JSON.stringify([...document.querySelectorAll('#reports-sec [data-sig] .rep-line')].map((e)=>e.querySelector('.rep-d').textContent))`))) as string[]; if (new Set(m.titles).size !== 1 || new Set(d).size !== 4 || !/^“X is not a function” · seen 2 times/i.test(d[0]) || d.some((t) => /…\s*…/.test(t))) wrong.push(`page ${name}: entries of one name cannot be told apart: ${J(d)}`); }
        if (w === 1280 && l.mode === "ask" && m.every.some((t: string) => /ready to send/i.test(t))) wrong.push(`page ${name}: something is ready to go by itself although each is asked for: ${J(m.every)}`);
        if (w === 1280 && name.startsWith("many-problems-") && !(m.every.includes("Waits until it happens again") && m.every.includes("Not sent: it might show something private"))) wrong.push(`page ${name}: what waits or is held does not say what for: ${J(m.every)}`);
        if (w === 1280 && name.startsWith("many-problems-") && new Set(m.titles).size !== many.length) wrong.push(`page ${name}, two entries with one title: ${J(m.titles)}`);
        if (w === 1280 && l.mode === "ask" && /APAD was restarted since you chose Send automatically, so it asks you before each report/.test(String(await p.ev(`document.getElementById('rep-state').textContent`))) !== !!l.autoEnded) wrong.push(`page ${name}: what it says of a restart since Send automatically was chosen`);
        await both(`page-${name}`, size);
      }
      // ---- the form: every answer readable whole once chosen; what goes privately says so; refused, the way to GitHub ----
      await page(list({ rows: off })); await p.waitFor(`document.querySelector('#rep-list .rep-line')`, 5000);
      await p.ev(`document.getElementById('rep-new-go').click();1`); await p.waitFor(`!document.getElementById('rep-form').hidden`, 5000); await both("form-empty", size);
      const PICK = `const s=(i,v)=>{const e=document.getElementById(i);e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}));return e.value===v};`;
      const form = JSON.parse(String(await p.ev(`JSON.stringify((()=>{${MEASURE}${PICK}const f=document.getElementById('rep-form'),b=f.getBoundingClientRect(),c=document.createElement('canvas').getContext('2d'),cut=[],git=[];let n=0;
        const fit=(id)=>{const e=document.getElementById(id),st=getComputedStyle(e);c.font=st.fontWeight+' '+st.fontSize+' '+st.fontFamily;const room=e.clientWidth-parseFloat(st.paddingLeft)-parseFloat(st.paddingRight)-(st.appearance==='none'?0:20);for(const o of e.options){n++;if(c.measureText(o.text).width>room)cut.push(o.text);if(/\\bgit\\b/i.test(o.text))git.push(o.text)}};
        fit('rep-part');fit('rep-what');for(const o of [...document.getElementById('rep-part').options])if(o.value){s('rep-part',o.value);if(!document.getElementById('rep-flow-row').hidden)fit('rep-flow')}
        s('rep-part','projects');s('rep-what','stuck');const no=document.getElementById('rep-what-private').hidden;s('rep-flow','git-check');
        return {n,cut,git,no,card:document.getElementById('rep-optin').hidden,out:[...f.querySelectorAll('*')].filter((e)=>seen(e)&&e.tagName!=='OPTION'&&e.getBoundingClientRect().right>Math.min(b.right,innerWidth)+0.5).map((e)=>e.id||e.tagName),small:small(f)}})())`)));
      if (form.n < 55 || form.cut.length || form.git.length || !form.no || !form.card || form.out.length || (mobile && form.small.length)) layout.push(`form at ${w}: ${J(form)}`);
      await both("form-filled", size);
      const priv = await p.ev(`(()=>{${PICK}s('rep-what','showed-private');const e=document.getElementById('rep-what-private');return !e.hidden&&/goes privately to APAD's developer/.test(e.textContent)})()`); if (!priv) wrong.push("the form does not say that this one goes privately"); await both("form-goes-privately", size);
      await p.ev(`(()=>{${PICK}s('rep-what','stuck');window.__tAsk=${J({ error: NOT_THE_PAGE.session, state: "program", program: "session" })};document.getElementById('rep-form-go').click();return 1})()`);
      const gh = await p.waitFor(`!document.getElementById('rep-form-gh').hidden&&/^Not done: /.test(document.getElementById('rep-form-msg').textContent)&&document.getElementById('rep-form-msg').className==='rep-warn'&&document.getElementById('rep-form-gh-a').href===${J(`https://github.com/${o.own}/issues/new`)}`, 5000); if (!gh) wrong.push(`the refused form gives no way to GitHub's: ${await p.ev(`document.getElementById('rep-form').textContent`)}`);
      const lead = JSON.parse(String(await p.ev(`JSON.stringify((()=>{${MEASURE}const f=document.getElementById('rep-form');return {lead:[...f.querySelectorAll('.primary')].filter(seen).map((e)=>e.textContent),small:small(f),wide:wide(f),short:[...f.querySelectorAll('.row a')].filter((e)=>seen(e)&&e.getBoundingClientRect().height<${mobile ? 43.5 : 31.5}).length}})())`))); if (lead.lead.join() !== "Open GitHub's empty form") wrong.push(`the refused form at ${w} is led by ${lead.lead}`); if (lead.wide.length || (mobile && lead.small.length) || lead.short) layout.push(`refused form at ${w}: ${J(lead)}`); await both("form-refused", size);
      await p.ev(`window.__tAsk=null;document.getElementById('rep-form-close').click();document.getElementById('rep-new-go').click();1`); const back1 = await p.waitFor(`document.getElementById('rep-form-gh-a').hidden&&document.getElementById('rep-form-go').classList.contains('primary')`, 5000); if (!back1) wrong.push("the form opened again still leads to GitHub's"); await p.ev(`document.getElementById('rep-form-close').click();1`);
    }
  } finally { await p.ev(`(()=>{if(window.__realFetch)window.fetch=window.__realFetch;return 1})()`); await p.viewport(1280, 800); }
  check(`a report the user asks for: each case in its own words, state and buttons, first on the page, with one button that leads (${cases.map((c) => c.name).join(", ")}); many problems: those that need the user first, the rest folded away, no two titles the same; the form says what goes privately and, refused, leads to GitHub's`, !wrong.length, wrong.join(" | "));
  check(`a report the user asks for: at ${SIZES.map((s) => s[0]).join(", ")} no word or button of the report, the page or the form is cut off or wider than the screen, every answer of the form is readable whole, entries have one height, and on a phone every button and choice is at least 44 high`, !layout.length, layout.join(" | "));
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, rmSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uireports-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null;
  const b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await reportsPageChecks({ b, tmp, apadDir: resolve(import.meta.dir, ".."), check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); },
      shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
