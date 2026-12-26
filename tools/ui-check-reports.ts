// D123 S5 + S10 for ./apad uicheck: the Problem reports page and the page's own errors, driven in the browser as a user
// does, against a real server whose GitHub is the local stand-in (tools/github-standin.ts; APAD_NO_FETCH is set, so
// nothing reaches the real one). The server's journal is seeded with faults of each kind (ready, security, waiting for
// a repeat, not APAD's) before it starts.
//  privacy: nothing reaches GitHub while reports are off, nor after Ask me each time until the user chose Send on a
//           shown text; the page asks /api/reports/send only from a shown preview's Send.
//  text:    the preview is word for word what the stand-in GitHub receives (an issue, and a private report);
//           a text that changed after it was shown (409 changed) is shown again with a note, and sent only after a
//           second Send.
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
import { originRepo } from "../server/reports";
import { safetyAnswered } from "./safety-answered";
import { startTestServer } from "./test-server";
import { menuButton, openMenu, openMenuPage } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
export const CONSENT = "When APAD or its playbook keeps failing in the same way, APAD can tell its developer by opening a public GitHub issue under your GitHub name. A report holds only the versions of APAD, Bun (the program APAD runs on) and Claude Code, your kind of system, the kind of error with its message (cut down to APAD's own words), the place in APAD's program it came from, and roughly how often and since when it happened: never your files, folder names, user or computer name, projects, sessions or secrets. Anyone can read these issues and see who opened them. GitHub does not let you delete an issue you opened, but you can edit it. A problem that touches security goes to the developer privately instead, and only when you choose Send. You see each report before it is sent unless you choose to send automatically, and you can stop at any time here.";

// in the page before its scripts: every call to /api/* (method, path, body of /api/faults), window.open recorded and
// never opened, and a switch that changes the hash of the next preview (the text "shown" then differs from the server's)
const INIT = `(() => {
  const f = window.fetch; window.__calls = []; window.__opened = [];
  window.open = (u) => { window.__opened.push(String(u)); return null; };
  window.fetch = async (u, o) => {
    const path = String(u).split('?')[0]; if (path.startsWith('/api/')) window.__calls.push({ m: (o && o.method) || 'GET', p: path, b: path === '/api/faults' && o ? o.body : undefined });
    if (path === '/api/reports/preview' && window.__delayPreview) { const ms = window.__delayPreview; window.__delayPreview = 0; await new Promise((ok) => setTimeout(ok, ms)); }
    const r = await f(u, o);
    if (path === '/api/reports/preview' && window.__tamperOnce && r.ok) { window.__tamperOnce = false; const j = await r.clone().json(); j.hash = '0'.repeat(64); return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }); }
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
    const rowSel = (sig: string, cls: string) => `#rep-list li[data-sig="${sig}"] .${cls}`;
    const clickIn = (sel: string) => p.ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;e.click();return true})()`);
    const ghCalls = () => gh.seen.filter((x) => x.host === "api").length;
    await p.ev(`(()=>{${openMenu};return 1})()`); await Bun.sleep(400);
    await p.ev(`(()=>{${openMenuPage("reports")};return 1})()`);
    const listed = await p.waitFor(`document.querySelectorAll('#rep-list li.rep-row').length === 7`, 8000);

    // ---- off: the consent card, rows to look at, nothing sendable, nothing to GitHub ----
    const off = JSON.parse(String(await p.ev(`JSON.stringify({ card: !document.getElementById('rep-optin').hidden, text: [...document.querySelectorAll('#rep-consent > dd')].map((d)=>{ const c = d.cloneNode(true); c.querySelectorAll('dt').forEach((x)=>x.remove()); return c.textContent; }).join(' ').replace(/\\s+/g, ' ').trim(), dangling: [...document.querySelectorAll('#rep-consent > dd')].filter((d)=>/:\\s*$/.test(d.textContent)).length, labels: [...document.querySelectorAll('#rep-consent dt')].map((d)=>d.textContent), strong: [...document.querySelectorAll('#rep-consent strong')].map((d)=>d.textContent), badges: [...document.querySelectorAll('#rep-list .rep-st')].map((b)=>b.textContent),
      buttons: [...document.querySelectorAll('#rep-optin button')].map((b)=>b.textContent+(b.classList.contains('primary')?'*':'')), sends: document.querySelectorAll('#rep-list .rep-send, #rep-list .rep-pv-send').length,
      shows: document.querySelectorAll('#rep-list .rep-show').length, on: !document.getElementById('rep-on').hidden, stop: document.getElementById('rep-stop').getClientRects().length > 0 })`)));
    await shot(p, "reports-optin");
    await clickIn(rowSel(sigReady, "rep-show"));
    const pvOff = await p.waitFor(`document.querySelector('${rowSel(sigReady, "rep-pv-body")}')`, 5000);
    const shownOff = String(await p.ev(`document.querySelector('${rowSel(sigReady, "rep-pv-body")}').textContent`)), srvPv = (await call("GET", `/api/reports/preview?sig=${sigReady}`)).j;
    const offButtons = Number(await p.ev(`document.querySelectorAll('#rep-list .rep-pv-send, #rep-list .rep-pv-alt').length`));
    check("problem reports page, off (the default): the consent card shows the consent text word for word (in labelled groups, none ending in a dangling colon, public and under your GitHub name emphasised); rows say nothing is sent and offer only a look at what a report would hold with Ask me each time (the default, first) · Send automatically · Not now; every row can be looked at, none can be sent; its text is the server's; nothing reached GitHub",
      listed && off.card && off.text === CONSENT && off.dangling === 0 && off.labels.length >= 4 && off.strong.join('|') === 'public|under your GitHub name' && off.badges.filter((t) => !/Not caused by APAD/.test(t)).every((t) => /nothing is sent/.test(t)) && !off.badges.some((t) => /ready to send/.test(t)) && off.buttons.join("|") === "Ask me each time*|Send automatically|Not now" && off.sends === 0 && off.shows === 7 && !off.on && !off.stop && pvOff && shownOff === srvPv?.body && offButtons === 0 && ghCalls() === 0 && (await calls("/api/reports/send")) === 0,
      JSON.stringify({ listed, off, pvOff, same: shownOff === srvPv?.body, offButtons, gh: gh.seen.map((x) => x.path) }));
    await clickIn(rowSel(sigReady, "rep-pv-close")); await Bun.sleep(200);
    const closed = JSON.parse(String(await p.ev(`JSON.stringify({ pv: !!document.querySelector('#rep-list .rep-pv'), focus: document.activeElement && document.activeElement.className })`)));
    check("problem reports page: Close hides the text again and puts the focus back on its row's button", !closed.pv && closed.focus === "rep-show", JSON.stringify(closed));
    // a preview closed, or another row's opened, while it loads: its late answer is dropped (no error, no wrong text)
    const fA = await calls("/api/faults");
    await p.ev(`window.__delayPreview = 800; 1`); await clickIn(rowSel(sigReady, "rep-show")); await Bun.sleep(100); await clickIn(rowSel(sigReady, "rep-show")); await Bun.sleep(1300);
    const closedLate = JSON.parse(String(await p.ev(`JSON.stringify({ pv: !!document.querySelector('#rep-list .rep-pv'), faults: window.__calls.filter((c)=>c.p==='/api/faults').length })`)));
    await p.ev(`window.__delayPreview = 800; 1`); await clickIn(rowSel(sigReady, "rep-show")); await Bun.sleep(100); await clickIn(rowSel(sigLink, "rep-show"));
    await p.waitFor(`document.querySelector('${rowSel(sigLink, "rep-pv-body")}')`, 5000); await Bun.sleep(1200);
    const other = JSON.parse(String(await p.ev(`JSON.stringify({ rows: [...document.querySelectorAll('#rep-list .rep-pv')].map((b)=>b.closest('li').dataset.sig), body: (document.querySelector('${rowSel(sigLink, "rep-pv-body")}')||{}).textContent||'', faults: window.__calls.filter((c)=>c.p==='/api/faults').length })`)));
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
    await clickIn(rowSel(sigLink, "rep-pv-close"));
    check("problem reports page: a preview closed while it loads stays closed and its late answer throws nothing; another row opened meanwhile keeps its own text; Copy without a clipboard copies through a helper field inside the open dialog (focused, holding exactly the title, a blank line and the body when the copy happens), then says Copied. and gives the focus back to Copy; no page error is recorded",
      !closedLate.pv && closedLate.faults === fA && other.rows.join() === sigLink && other.body.includes(sigLink) && !other.body.includes(sigReady) && copyMsg && fB === fA, JSON.stringify({ fA, fB, closedLate, other: { rows: other.rows, hasWait: other.body.includes(sigLink), hasReady: other.body.includes(sigReady) }, copyMsg, copied: { ...copied, c: copied.c && { ...copied.c, text: copied.c.text === want ? '(the title, a blank line and the body)' : copied.c.text.slice(0, 80) } } }));
    await p.ev(`(()=>{document.getElementById('rep-notnow').click();return 1})()`); await Bun.sleep(200);
    const nn = JSON.parse(String(await p.ev(`JSON.stringify({ card: !document.getElementById('rep-optin').hidden, line: !document.getElementById('rep-off').hidden, focus: document.activeElement && document.activeElement.id })`)));
    await shot(p, "reports-off");
    await p.ev(`(()=>{document.getElementById('rep-turnon').click();return 1})()`); await Bun.sleep(200);
    const back = JSON.parse(String(await p.ev(`JSON.stringify({ card: !document.getElementById('rep-optin').hidden, focus: document.activeElement && document.activeElement.id })`)));
    check("problem reports page: Not now keeps them off and leaves the way to turn them on (focus on it); Turn on shows the choice again (focus on Ask me each time)",
      !nn.card && nn.line && nn.focus === "rep-turnon" && back.card && back.focus === "rep-ask", JSON.stringify({ nn, back }));

    // ---- Ask me each time: still nothing to GitHub; Send only on rows of APAD's that are ready ----
    await p.ev(`(()=>{document.getElementById('rep-ask').click();return 1})()`);
    const asked = await p.waitFor(`!document.getElementById('rep-on').hidden && document.getElementById('rep-mode-ask').checked && document.querySelector('${rowSel(sigReady, "rep-send")}')`, 5000);
    const ask = JSON.parse(String(await p.ev(`JSON.stringify({ focus: document.activeElement && document.activeElement.id, signin: document.getElementById('rep-signin').textContent, elig: document.getElementById('rep-elig').textContent,
      send: [...document.querySelectorAll('#rep-list li.rep-row')].filter((l)=>l.querySelector('.rep-send')).map((l)=>l.dataset.sig), sec: (document.querySelector('#rep-list li[data-sig="${sigSec}"] .rep-why')||{}).textContent || '',
      states: [...document.querySelectorAll('#rep-list li.rep-row')].filter((l)=>l.querySelector('.rep-send')).map((l)=>(l.querySelector('.rep-st')||{}).textContent??''),
      envDismiss: !!document.querySelector('${rowSel(sigEnv, "rep-send")}') })`)));
    const mode = (await call("GET", "/api/reports")).j;
    await shot(p, "reports-ask");
    check("problem reports page: Ask me each time turns them on in ask mode (focus on its choice); the sign-in line names the saved token; eligibility is not checked yet; Send… on the ready rows of APAD only (not the one seen once, not this computer's), whose button says it without a second “ready to send”; the security row says it goes privately; still nothing reached GitHub",
      asked && mode?.mode === "ask" && ask.focus === "rep-mode-ask" && /posted under your GitHub account/.test(ask.signin) && !/token/i.test(ask.signin) && /unchanged copy/.test(ask.elig) && ask.send.length === 5 && ask.send.includes(sigLink) && ask.send.includes(sigReady) && ask.send.includes(sigSec)
        && ask.states.every((t: string) => t === "") && /Private/.test(ask.sec) && !ask.envDismiss && ghCalls() === 0 && (await calls("/api/reports/send")) === 0,
      JSON.stringify({ asked, mode: mode?.mode, ask }));

    // ---- Send… shows the text first; a text changed since it was shown is shown again; then Send sends exactly it ----
    await p.ev(`window.__tamperOnce = true; 1`);
    await clickIn(rowSel(sigReady, "rep-send"));
    const pv1 = await p.waitFor(`document.querySelector('${rowSel(sigReady, "rep-pv-send")}') && document.activeElement && document.activeElement.classList.contains('rep-pv')`, 5000);
    const before = { send: await calls("/api/reports/send"), gh: ghCalls() };
    await shot(p, "reports-preview");
    await clickIn(rowSel(sigReady, "rep-pv-send"));
    const again = await p.waitFor(`/changed since it was shown/.test((document.querySelector('${rowSel(sigReady, "rep-pv-msg")}')||{}).textContent||'') && document.querySelector('${rowSel(sigReady, "rep-pv-send")}')`, 8000);
    const changed = { send: await calls("/api/reports/send"), issues: gh.issues.length, focus: String(await p.ev(`document.activeElement && document.activeElement.className`)) };
    await shot(p, "reports-changed");
    check("problem reports page: Send… only shows the text (nothing asked of /api/reports/send, nothing to GitHub); Send with a text that is no longer the one shown is refused (changed) and the new text is shown with a note, nothing sent",
      pv1 && before.send === 0 && before.gh === 0 && again && changed.send === 1 && changed.issues === 2 /* the two seeded */, JSON.stringify({ pv1, before, again, changed }));
    const shownTitle = String(await p.ev(`document.querySelector('${rowSel(sigReady, "rep-pv-title")}').textContent`)), shownBody = String(await p.ev(`document.querySelector('${rowSel(sigReady, "rep-pv-body")}').textContent`));
    await clickIn(rowSel(sigReady, "rep-pv-send"));
    const done = await p.waitFor(`/^Sent: issue #/.test((document.querySelector('#rep-list li[data-sig="${sigReady}"] .rep-st')||{}).textContent||'') && document.querySelector('#rep-sent a.rep-sent-link')`, 10000);
    const iss = gh.issues.find((i) => i.repo === repo && i.body.includes(sigReady));
    const after = JSON.parse(String(await p.ev(`JSON.stringify({ link: (document.querySelector('#rep-list li[data-sig="${sigReady}"] a.rep-link')||{}).href || '', sent: (document.querySelector('#rep-sent a.rep-sent-link')||{}).textContent || '', note: (document.querySelector('#rep-list li[data-sig="${sigReady}"] .rep-note')||{}).textContent || '', opened: window.__opened.length })`)));
    await shot(p, "reports-sent");
    check("problem reports page: Send sends exactly the text shown: the stand-in GitHub's new issue has that title and body; the row says sent with the issue's link, the Sent list has it; no window opened; the token appears in no page answer",
      done && !!iss && iss.title === shownTitle && iss.body === shownBody && after.link === iss.html_url && after.sent === `Issue #${iss.number} (public)` && after.opened === 0 && !String(await p.ev(`document.documentElement.outerHTML`)).includes(TOKEN),
      JSON.stringify({ done, iss: iss && { title: iss.title, n: iss.number }, shownTitle, sameBody: iss?.body === shownBody, after }));

    // ---- a security row: a private report with exactly the text shown ----
    await clickIn(rowSel(sigSec, "rep-send"));
    await p.waitFor(`document.querySelector('${rowSel(sigSec, "rep-pv-send")}')`, 5000);
    const secAlt = await p.ev(`!!document.querySelector('${rowSel(sigSec, "rep-pv-alt")}')`), secTo = String(await p.ev(`document.querySelector('${rowSel(sigSec, "rep-pv-to")}').textContent`)), secBody = String(await p.ev(`document.querySelector('${rowSel(sigSec, "rep-pv-body")}').textContent`));
    await clickIn(rowSel(sigSec, "rep-pv-send"));
    const secDone = await p.waitFor(`/Sent privately/.test((document.querySelector('#rep-list li[data-sig="${sigSec}"] .rep-st')||{}).textContent||'')`, 10000);
    const adv = gh.advisories.find((a: any) => String(a.description).includes(sigSec));
    check("problem reports page: the security row's text says it is private, without Open on GitHub instead; Send files a private report whose text is the one shown (no public issue)",
      /^Private: only APAD's developer sees this/.test(secTo) && secAlt === false && secDone && !!adv && adv.description === secBody && !gh.issues.some((i) => i.body.includes(sigSec)), JSON.stringify({ secTo, secDone, adv: !!adv, same: adv?.description === secBody }));

    // ---- Open on GitHub instead: first shows what that does, then opens GitHub's filled-in form (nothing posted) ----
    await clickIn(rowSel(sigLink, "rep-send"));
    await p.waitFor(`document.querySelector('${rowSel(sigLink, "rep-pv-alt")}')`, 5000);
    const l0 = await calls("/api/reports/send");
    await clickIn(rowSel(sigLink, "rep-pv-alt"));
    const linkPv = await p.waitFor(`/^Open on GitHub$/.test((document.querySelector('${rowSel(sigLink, "rep-pv-send")}')||{}).textContent||'') && !document.querySelector('${rowSel(sigLink, "rep-pv-alt")}')`, 5000);
    const l1 = await calls("/api/reports/send"), linkBody = String(await p.ev(`(document.querySelector('${rowSel(sigLink, "rep-pv-body")}')||{}).textContent||''`)), issues0 = gh.issues.length;
    await clickIn(rowSel(sigLink, "rep-pv-send"));
    const linkDone = await p.waitFor(`window.__opened.length === 1 && document.querySelector('#rep-list li[data-sig="${sigLink}"] a.rep-open')`, 8000);
    const openedUrl = String(await p.ev(`window.__opened[0] || ''`)), state = String(await p.ev(`(document.querySelector('#rep-list li[data-sig="${sigLink}"] .rep-st')||{}).textContent||''`));
    let formBody = ""; try { formBody = new URL(openedUrl).searchParams.get("body") ?? ""; } catch {}
    check("problem reports page: Open on GitHub instead first shows that choice (nothing asked of /api/reports/send), then its button opens GitHub's new-issue form filled in with exactly the text shown, keeps the link in the row, and posts nothing",
      linkPv && l1 === l0 && openedUrl.startsWith(`https://github.com/${repo}/issues/new?`) && formBody === linkBody && linkDone && /opened/.test(state) && gh.issues.length === issues0,
      JSON.stringify({ linkPv, l0, l1, linkDone, openedUrl: openedUrl.slice(0, 80), same: formBody === linkBody, state }));

    // ---- an issue already open: the link Send opens it (a thumbs-up there); afterwards the link path's text is
    //      that issue, with no text and no Send. The preview always carries the hash of what it shows (`show`). ----
    const pvApi0 = (await call("GET", `/api/reports/preview?sig=${sigExist}`)).j, pvLink0 = (await call("GET", `/api/reports/preview?sig=${sigExist}&path=link`)).j;
    await clickIn(rowSel(sigExist, "rep-send")); await p.waitFor(`document.querySelector('${rowSel(sigExist, "rep-pv-alt")}')`, 5000);
    await clickIn(rowSel(sigExist, "rep-pv-alt")); await p.waitFor(`/^Open on GitHub$/.test((document.querySelector('${rowSel(sigExist, "rep-pv-send")}')||{}).textContent||'')`, 5000);
    await clickIn(rowSel(sigExist, "rep-pv-send"));
    const exOpened = await p.waitFor(`window.__opened.length === 2`, 8000), exUrl = String(await p.ev(`window.__opened[1] || ''`));
    const pvLink1 = (await call("GET", `/api/reports/preview?sig=${sigExist}&path=link`)).j, issuesExist = gh.issues.filter((i) => i.body.includes(sigExist)).length;
    await clickIn(`#rep-list li[data-sig="${sigExist}"] .row button`); await p.waitFor(`document.querySelector('${rowSel(sigExist, "rep-pv")}') && !/Loading/.test(document.querySelector('${rowSel(sigExist, "rep-pv")}').textContent)`, 5000);
    if (await p.ev(`!!document.querySelector('${rowSel(sigExist, "rep-pv-alt")}')`)) { await clickIn(rowSel(sigExist, "rep-pv-alt")); await p.waitFor(`document.querySelector('${rowSel(sigExist, "rep-pv-issue")}')`, 5000); }
    const exUi = JSON.parse(String(await p.ev(`JSON.stringify({ to: (document.querySelector('${rowSel(sigExist, "rep-pv-to")}')||{}).textContent||'', link: (document.querySelector('${rowSel(sigExist, "rep-pv-issue")}')||{}).textContent||'', href: (document.querySelector('${rowSel(sigExist, "rep-pv-issue")}')||{}).href||'', send: !!document.querySelector('${rowSel(sigExist, "rep-pv-send")}'), body: !!document.querySelector('${rowSel(sigExist, "rep-pv-body")}') })`)));
    await shot(p, "reports-existing");
    const exIss = gh.issues.find((i) => i.body.includes(sigExist) && i.title === "[report] earlier");
    check("problem reports page: an issue already open on GitHub: the link path's Send opens that issue and posts nothing; then the preview's show is existing (with its hash, as every preview: report, then existing) and the page shows no text and no Send, says someone already reported it and offers Open issue #n on GitHub",
      pvApi0?.show === "report" && typeof pvApi0?.hash === "string" && pvLink0?.show === "report" && exOpened && exUrl === exIss?.html_url && issuesExist === 1 && pvLink1?.show === "existing" && typeof pvLink1?.hash === "string"
        && /Someone already reported this/.test(exUi.to) && exUi.link === `Open issue #${exIss?.number} on GitHub` && exUi.href === exIss?.html_url && !exUi.send && !exUi.body,
      JSON.stringify({ pvApi0: pvApi0 && { show: pvApi0.show, hash: !!pvApi0.hash }, pvLink0: pvLink0?.show, exOpened, exUrl, issuesExist, pvLink1: pvLink1 && { show: pvLink1.show, hash: !!pvLink1.hash }, exUi }));
    await clickIn(rowSel(sigExist, "rep-pv-close"));

    // ---- a closed issue whose fix is not released yet: the link Send says the fix is on its way, opens nothing ----
    await clickIn(rowSel(sigFix, "rep-send")); await p.waitFor(`document.querySelector('${rowSel(sigFix, "rep-pv-alt")}')`, 5000);
    await clickIn(rowSel(sigFix, "rep-pv-alt")); await p.waitFor(`/^Open on GitHub$/.test((document.querySelector('${rowSel(sigFix, "rep-pv-send")}')||{}).textContent||'')`, 5000);
    await clickIn(rowSel(sigFix, "rep-pv-send"));
    const fixNote = await p.waitFor(`/already fixed/.test((document.querySelector('#rep-list li[data-sig="${sigFix}"] .rep-note')||{}).textContent||'')`, 8000);
    const fixState = String(await p.ev(`(document.querySelector('#rep-list li[data-sig="${sigFix}"] .rep-st')||{}).textContent||''`)), fixOpened = Number(await p.ev(`window.__opened.length`));
    check("problem reports page: a link Send that finds the issue closed and its fix not released yet says the problem is already fixed and the fix is on its way; nothing opens, nothing is posted",
      fixNote && fixOpened === 2 && /Fix on its way/.test(fixState) && gh.issues.filter((i) => i.body.includes(sigFix)).length === 1, JSON.stringify({ fixNote, fixState, fixOpened }));

    // ---- Escape closes a preview, not the menu; Not this one ----
    await clickIn(rowSel(sigWait, "rep-show"));
    await p.waitFor(`document.activeElement && document.activeElement.classList.contains('rep-pv')`, 5000);
    await p.key("Escape", { code: "Escape", vk: 27 }); await Bun.sleep(300);
    const esc = JSON.parse(String(await p.ev(`JSON.stringify({ pv: !!document.querySelector('#rep-list .rep-pv'), menu: document.getElementById('menu').open, focus: document.activeElement && document.activeElement.className })`)));
    await clickIn(rowSel(sigWait, "rep-show")); await p.waitFor(`document.querySelector('${rowSel(sigWait, "rep-one")}')`, 5000);
    await clickIn(rowSel(sigWait, "rep-one"));
    const dismissed = await p.waitFor(`/not sent/.test((document.querySelector('#rep-list li[data-sig="${sigWait}"] .rep-st')||{}).textContent||'')`, 5000);
    check("problem reports page: Escape in a preview closes it and keeps the menu open (focus back on its button); Don't send this one (in the row's text) marks the row not sent",
      !esc.pv && esc.menu && esc.focus === "rep-show" && dismissed, JSON.stringify({ esc, dismissed }));

    // ---- a sent row: today's text, said to be so, with the issue that holds what was sent; Undo of a choice ----
    await clickIn(rowSel(sigReady, "rep-show"));
    await p.waitFor(`document.querySelector('${rowSel(sigReady, "rep-pv-was")}')`, 5000);
    const was = JSON.parse(String(await p.ev(`JSON.stringify({ label: (document.querySelector('${rowSel(sigReady, "rep-show")}')||{}).textContent||'', was: (document.querySelector('${rowSel(sigReady, "rep-pv-was")}')||{}).textContent||'', href: (document.querySelector('${rowSel(sigReady, "rep-pv-was-link")}')||{}).href||'', send: !!document.querySelector('${rowSel(sigReady, "rep-pv-send")}') })`)));
    await shot(p, "reports-sent-open");
    await clickIn(rowSel(sigReady, "rep-pv-close"));
    const label0 = String(await p.ev(`(document.querySelector('${rowSel(sigReady, "rep-show")}')||{}).textContent||''`));
    const sentIss = gh.issues.find((i) => i.body.includes(sigReady) && i.title.startsWith("[report] apad"));
    check("problem reports page: a sent row offers Show what a report holds now; its view says it is today's text and that the sent report is issue #n (linked), with no Send",
      label0 === "Show what a report holds now" && /would send for this problem today/.test(was.was) && !!sentIss && was.was.includes(`issue #${sentIss.number}`) && was.href === sentIss.html_url && !was.send, JSON.stringify({ label0, was }));
    const undoShown = await p.waitFor(`document.querySelector('${rowSel(sigWait, "rep-undo")}')`, 3000);
    await clickIn(rowSel(sigWait, "rep-undo"));
    const undone = await p.waitFor(`document.querySelector('#rep-list li[data-sig="${sigWait}"] .rep-note')`, 5000);
    const after2 = JSON.parse(String(await p.ev(`JSON.stringify({ note: (document.querySelector('#rep-list li[data-sig="${sigWait}"] .rep-note')||{}).textContent||'', st: (document.querySelector('#rep-list li[data-sig="${sigWait}"] .rep-st')||{}).textContent||'' })`)));
    check("problem reports page: a row not sent by choice offers Undo; Undo (its scope from dismissedBy) makes it sendable again: the row is no longer marked not sent",
      undoShown && undone && /^Undone: this problem/.test(after2.note) && !/not sent/.test(after2.st), JSON.stringify({ undoShown, undone, after2 }));

    // ---- S10: an error of the page's own code is listed; an extension's is never sent; at most 10 a minute ----
    const f0 = await calls("/api/faults");
    // the page's own code throws: a click whose handler (app.js) finds document.getElementById broken for a moment
    await p.ev(`(()=>{const g=document.getElementById;document.getElementById=null;try{document.querySelector('#rep-notnow').click()}finally{document.getElementById=g}return 1})()`);
    let client: any = null; for (let i = 0; i < 900 && !client; i++) { client = ((await call("GET", "/api/faults")).j?.faults ?? []).find((r: any) => r.kind === "client"); if (!client) await Bun.sleep(100); }
    await p.ev(`(()=>{document.getElementById('rep-retry').click();return 1})()`);
    const inList = await p.waitFor(`[...document.querySelectorAll('#rep-list li.rep-row .rep-t')].some((e)=>/error in this page/.test(e.textContent))`, 5000);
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
    const backAsk = await p.waitFor(`document.getElementById('rep-state').textContent==='Problem reports are on.' && document.getElementById('rep-mode-ask').checked && /only when you choose Send/.test(document.getElementById('rep-on').textContent)`, 5000);
    check("problem reports page: automatic mode without any GitHub sign-in says each report still needs you to open it on GitHub; with a sign-in, one row refused in one repository leaves it saying APAD sends them by itself; a sign-in GitHub refused everywhere (signin.refused) says so in the state line and the account line",
      autoNone && autoRow && autoRefused && backAsk, JSON.stringify({ autoNone, autoRow, autoRefused, backAsk, text: await p.ev(`document.getElementById('rep-state').textContent`) }));

    // ---- Stop reporting: asked first, then off; the choice to turn them on again ----
    await p.ev(`(()=>{document.getElementById('rep-stop').click();return 1})()`);
    const asked2 = await p.waitFor(`document.getElementById('ask').open && /Stop reporting/.test(document.getElementById('ask-yes').textContent)`, 4000);
    await shot(p, "reports-stop");
    await p.ev(`(()=>{document.getElementById('ask-yes').click();return 1})()`);
    const stopped = await p.waitFor(`!document.getElementById('rep-off').hidden && document.activeElement && document.activeElement.id === 'rep-turnon'`, 5000);
    const m2 = (await call("GET", "/api/reports")).j;
    check("problem reports page: Stop reporting asks first, then turns them off (nothing sendable, focus on Turn on)", asked2 && stopped && m2?.mode === "off" && m2.rows.every((x: any) => !x.canSend), JSON.stringify({ asked2, stopped, mode: m2?.mode }));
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
