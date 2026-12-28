// "Fix it" for ./apad uicheck, also alone (`bun tools/ui-check-fix.ts [--shots DIR]`, ~20 s): the page's one button (`fixPart` in web/app.js)
// against a real server (server/fixes.ts) with the stand-in Claude Code, at 1280, 390 and 360 px, in the place that has it so far, a project's
// private notes: a press, a second one, "Start again" once the session has stopped, and which of several is opened; then the message of a session
// that could not be given it, with Copy. That one is staged: it takes a script of one's own as the command on Windows. No network.
import "./help";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { notesFixture } from "./notes-fixture";
import { turnFile } from "../server/turnmark";
import { NOTES_FIX } from "../server/say";
import { until } from "./wait";
import { measure } from "./ui-check-notes";
import { connected, EVENTS_INIT, IN_REACH, menuButton, notesPlaced, openMenu, panelAway } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify, SIZES = [["desktop", 1280, 800, false], ["phone", 390, 844, true], ["phone360", 360, 780, true]] as const;
const OPEN = "A session for this is open already.", UNKNOWN = `${OPEN} If it has finished and something is still left, Start again opens a new one for that.`,
  STOPPED = "The session has stopped, and something is still left. Open it first, as it may wait for your answer. Start again opens a new session for what is left.";
const LOST = "This session started without its first message, because your Claude command is a script and Windows cannot pass it on. Copy the message, paste it into the session and press Enter.";

export async function fixPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, base = join(o.tmp, "fix-page"); mkdirSync(base, { recursive: true });
  const F = notesFixture(base), bad: string[] = []; let pg: Page | null = null;
  try {
    const desk = F.device("Desk"), web = F.project(desk.root, "website", "https://github.com/ann/website.git"); F.put(F.notesOf(web), { "next.md": "x\n", "drafts/ground.html": "x".repeat(1_100_000) });
    await desk.start({ APAD_TEST_TURNS: "on" }); await desk.call("on", { on: true, name: "Desk", account: F.gh.login() }); await F.synced(desk);
    const p = pg = await b.page(`${desk.s.base}/?token=${encodeURIComponent(desk.s.token)}`, EVENTS_INIT); await p.waitFor(`${menuButton} && !document.body.classList.contains('locked') && ${connected}`);
    const head = { authorization: `Bearer ${desk.s.token}`, origin: desk.s.base, "content-type": "application/json" }, list = async () => ((await (await fetch(`${desk.s.base}/api/sessions`, { headers: head })).json()) as any).sessions as any[], ours = async () => (await list()).filter((s) => s.workTask === NOTES_FIX && s.running);
    const at = (k: string) => `[...document.querySelectorAll('#notes-body [data-k]')].find((e)=>e.dataset.k===${J(k)})`, FIX = `fix:${web}`, AGAIN = `${FIX}:again`, go = async (k: string) => { if (!(await p.waitFor(at(k)))) throw new Error(`no ${k}: ${String(await p.ev(`document.getElementById('notes-body').innerText`)).slice(0, 700)}`); await p.ev(`(()=>{const e=${at(k)};e.focus();e.click();return 1})()`); };
    const size = async (w: number, h: number, mobile: boolean) => { await p.viewport(w, h, mobile ? 2 : 1, mobile); await p.waitFor(`innerWidth===${w}`); };
    const notesPage = async () => { await p.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${openMenu};return 1})()`); await p.waitFor(`!document.getElementById('nav-notes-go').hidden`); await p.ev(`document.getElementById('nav-notes-go').click();1`); await p.waitFor(at("list")); if (!(await p.ev(`${at("list")}.parentElement.open`))) await go("list"); if ((await p.ev(`${at(`row:${web}`)}.getAttribute('aria-expanded')`)) !== "true") await go(`row:${web}`); await p.waitFor(at(FIX)); };
    /** the buttons of the place, and what stands below them */
    const part = `(()=>{const e=${at(FIX)};const a=e&&e.closest('.notes-act');return a?[...a.querySelectorAll('button')].map((x)=>x.textContent+(x.matches('.primary')?'*':'')).join('+')+'|'+a.lastElementChild.textContent:'none'})()`, isPart = async (want: string) => { if (await p.waitFor(`${part}===${J(want)}`, 15000)) return true; bad.push(`wanted ${want}, there is ${await p.ev(part)}`); return false; };
    const says = (id: string, s: string, more = {}) => writeFileSync(turnFile(join(desk.state, "usage"), id), J({ s, at: Date.now(), ...more }));
    /** the session on the page's screen: the menu is away and the page is a viewer of it */
    const onScreen = (id: string) => until(async () => (await p.ev(`!document.getElementById('menu').open`)) === true && (await list()).filter((s) => s.viewers > 0).map((s) => s.id).join() === id, 20000);
    const newest = async (n: number) => { await until(async () => (await ours()).length === n, 20000); return (await ours()).sort((x, y) => y.startedAt.localeCompare(x.startedAt))[0]?.id as string; };
    const looks = async (name: string) => { for (const [s, w, h, mobile] of SIZES) { await size(w, h, mobile); await p.waitFor(`(()=>{const e=${at(FIX)};e.scrollIntoView({block:'center'});return e.checkVisibility()})()`); const m = String(await p.ev(measure("notes-sec"))); if (m) bad.push(`${name}, ${s}: ${m}`);
      const box = JSON.parse(String(await p.ev(`JSON.stringify((()=>{const a=${at(FIX)}.closest('.notes-act'),r=[...a.querySelectorAll('button'),a.lastElementChild].map((e)=>e.getBoundingClientRect());return r.map((x)=>[x.left,x.top,x.right,x.bottom].map(Math.round))})())`))) as number[][], below = box.at(-1)!, btns = box.slice(0, -1); if (btns.some((x) => x[3] > below[1]) || btns[0][0] !== below[0]) bad.push(`${name}, ${s}: the words are not below the buttons, from their left edge: ${J(box)}`); await shot(p, `fix-${name}-${s}`); } await size(1280, 800, false); };

    // ---- a press, and a second one ----
    await notesPage(); const first = await isPart("Fix it*|A new session solves it. It may ask you something, and always asks before deleting the only copy of a file."); await looks("new"); await go(FIX);
    const a = await newest(1), shown = await onScreen(a); await notesPage(); const quiet = await isPart(`Open the session*+Start again|${UNKNOWN}`); await looks("unknown");
    says(a, "work"); const works = await isPart(`Open the session*|${OPEN}`); await looks("works"); says(a, "done"); await isPart(`Open the session*+Start again|${STOPPED}`); /* so that the next is seen to change it */ says(a, "ask", { what: "question", text: ["Which one?"] }); const asks = await isPart(`Open the session*|${OPEN}`);
    await size(390, 844, true); await go(FIX); const second = await onScreen(a) && (await ours()).length === 1; await size(1280, 800, false);
    check("Fix it: a press starts one session and shows it; while that works or asks something the one button opens it, and no second one is started", first && shown && works && asks && second, J({ first, shown, works, asks, second, bad }));
    // ---- stopped, and something is left ----
    await notesPage(); says(a, "done"); const over = await isPart(`Open the session*+Start again|${STOPPED}`), spoken = await p.ev(`[...${at(FIX)}.closest('.notes-act').querySelectorAll('button')].map((x)=>x.getAttribute('aria-label')).join()`); await looks("stopped"); await go(FIX); const back = await onScreen(a) && (await ours()).length === 1;
    await notesPage(); await go(AGAIN); const c = await newest(2), anew = c !== a && await onScreen(c); await notesPage(); says(c, "work"); const one = await isPart(`Open the session*|${OPEN}`); await go(FIX); const latest = await onScreen(c) && (await ours()).length === 2;
    check("Fix it: once the session has stopped and something is still left, Start again stands beside it without a press; it opens a new session, and from then on the page opens that one", quiet && over && spoken === "Open the session: website,Start again: website" && back && anew && one && latest, J({ quiet, over, spoken, back, anew, one, latest, bad }));
    // ---- pressed for a problem that is gone by then: said in the place, the button goes ----
    says(c, "done"); await notesPage(); await isPart(`Open the session*+Start again|${STOPPED}`); await p.ev(`(()=>{const f=window.fetch;window.fetch=async(u,q)=>{if(String(u)!=='/api/fix')return f(u,q);window.__sent=JSON.parse(q.body);await new Promise((go)=>{window.__go=go});window.fetch=f;return f(u,q)};return 1})()`); await go(AGAIN);
    const wait = await p.waitFor(`${at(AGAIN)}.textContent==='One moment…'&&${at(AGAIN)}.getAttribute('aria-disabled')==='true'&&typeof window.__go==='function'`); await go(AGAIN); rmSync(join(F.notesOf(web), "drafts/ground.html")); await p.ev(`window.__go();1`);
    const calm = await p.waitFor(`!${at(FIX)}&&/Nothing is left to fix\\./.test(document.getElementById('notes-body').innerText)&&document.activeElement.dataset.k===${J(`row:${web}`)}`, 15000), sent = await p.ev(`JSON.stringify([window.__sent.kind,window.__sent.project,window.__sent.again])`); await shot(p, "fix-solved-desktop");
    check("Fix it: Start again names the session the page saw, says that it is at work and is not sent twice; solved by then, nothing starts, the buttons go and the page says so", wait && calm && sent === J([NOTES_FIX, web, c]) && (await ours()).length === 2, J({ wait, calm, sent }));
    // ---- a message that could not be passed on ----
    F.put(F.notesOf(web), { "big-2.md": "x".repeat(1_100_000) }); for (const s of await ours()) await fetch(`${desk.s.base}/api/sessions/${s.id}/kill`, { method: "POST", headers: head, body: "{}" }); await until(async () => !(await ours()).length); await F.synced(desk); await notesPage();
    const say = `APAD keeps this project's private notes <b>in sync</b>. ${"One of them is 'drafts/a-file-with-a-long-name.md'. ".repeat(60)}The end.`;
    /** each answer tells of the session as a server does whose command is such a script */
    await p.ev(`(()=>{window.__say=${J(say)};const mark=(s)=>s.workTask===${J(NOTES_FIX)}&&s.running?{...s,unsaid:true,say:window.__say}:s,f=window.fetch;window.fetch=async(u,q)=>{const r=await f(u,q),w=String(u).split('?')[0];if(w!=='/api/fix'&&w!=='/api/sessions')return r;const j=await r.json();if(j.session)j.session=mark(j.session);if(j.sessions)j.sessions=j.sessions.map(mark);return new Response(JSON.stringify(j),{status:r.status,headers:{'content-type':'application/json'}})};
      const e=window.__events,h=e.onmessage;e.onmessage=(m)=>{if(typeof m.data==='string'){const j=JSON.parse(m.data);if(j.type==='sessions'){j.sessions=j.sessions.map(mark);return h.call(e,{data:JSON.stringify(j)})}}return h.call(e,m)};
      window.__copied=[];window.__may=true;Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(t)=>{if(!window.__may)throw new Error('no');window.__copied.push(t)}}});return 1})()`);
    await go(FIX); const d = await newest(1), note = `document.getElementById('topnote')`, up = await p.waitFor(`${note}.checkVisibility()&&!!document.getElementById('say-text')`), words = String(await p.ev(`${note}.querySelector('span').firstChild.data`)), text = String(await p.ev(`document.getElementById('say-text')?.textContent`)), btns = `[...${note}.querySelectorAll('button')].map((x)=>x.textContent).join()`, press = (t: string) => p.ev(`[...${note}.querySelectorAll('button')].find((x)=>x.textContent===${J(t)}).click();1`);
    for (const [s, w, h, mobile] of SIZES) { await size(w, h, mobile); await p.waitFor(`${notesPlaced}${mobile ? `&&${panelAway}` : ""}`); const m = [String(await p.ev(measure("topnote"))).replace(/(^| ; )words: command$/, "") /* "your Claude command": the setting's own name */, await p.ev(IN_REACH)].filter(Boolean).join(" ; "), tall = Number(await p.ev(`Math.round(${note}.getBoundingClientRect().height)`)); if (m || tall > h * 0.65) bad.push(`the message, ${s}: ${m} ${tall} high`); await shot(p, `fix-message-${s}`); } await size(1280, 800, false);
    const b0 = await p.ev(btns); await press("Copy"); const copied = await p.waitFor(`document.getElementById('say-done')?.textContent==='Copied.'&&document.activeElement.classList.contains('xterm-helper-textarea')`), got = await p.ev(`window.__copied.length===1&&window.__copied[0]===window.__say`); await shot(p, "fix-message-copied-desktop");
    // where the page has no clipboard: the browser's own copy, and where that is refused too, how to go on
    await p.ev(`(()=>{window.__may=false;window.__own='';document.execCommand=()=>{const a=document.activeElement;window.__own=a.value?.slice(a.selectionStart,a.selectionEnd);return window.__ok};window.__ok=true;return 1})()`); await press("Copy"); const own = await p.waitFor(`window.__own===window.__say&&document.getElementById('say-done')?.textContent==='Copied.'&&!document.querySelector('.rep-copy-helper')`);
    await p.ev(`window.__ok=false;1`); await press("Copy"); const refused = await p.waitFor(`/did not allow copying/.test(document.getElementById('say-done')?.textContent)&&document.activeElement.id==='say-text'`);
    check("Fix it: a session that could not be given its first message shows it whole, as text, with Copy, by the page's clipboard or the browser's own; refused, it says so and the message has the focus", up && words === LOST && text === say && b0 === "Copy,Hide" && copied && got === true && own && refused, J({ up, words, text: text.slice(0, 200), b0, copied, got, own, refused }));
    // it belongs to that session
    const beside = ((await (await fetch(`${desk.s.base}/api/sessions`, { method: "POST", headers: head, body: J({ path: web }) })).json()) as any).session.id; await p.waitFor(`window.apad.attachId(${J(beside)})`); const away = await p.waitFor(`!document.getElementById('say-text')`); await p.ev(`window.apad.attachId(${J(d)});1`); const again = await p.waitFor(`!!document.getElementById('say-text')`);
    await press("Hide"); const hid = await p.waitFor(`!document.getElementById('say-text')`); await notesPage(); const noNew = await isPart(`Open the session*|${OPEN}`); await go(FIX); const reopened = await p.waitFor(`!!document.getElementById('say-text')`);
    says(d, "work"); const done = await p.waitFor(`!document.getElementById('say-text')`, 15000); await p.ev(`window.apad.attachId(${J(beside)});window.apad.attachId(${J(d)});1`); const stays = await p.ev(`!document.getElementById('say-text')`);
    check("Fix it: that message is there with its session only, comes back with it, also after Hide, and is gone once the session has begun to work", away && again && hid && noNew && reopened && done && stays === true, J({ away, again, hid, noNew, reopened, done, stays, bad }));
  } catch (e) { check("Fix it: ran to the end", false, (e as Error).stack ?? String(e)); }
  finally { try { await pg?.close(); } catch {} await F.close(); }
  check("Fix it: at 1280, 390 and 360 px nothing is wider than the screen or over another control, every control is named and 44 px high on a phone, contrast 4.5:1, and the words stand below the buttons", !bad.length, bad.join("\n").slice(0, 3000));
}

// run on its own: bun tools/ui-check-fix.ts [--shots DIR]
if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  process.env.APAD_TEST = "1";
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uifix-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await fixPageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
