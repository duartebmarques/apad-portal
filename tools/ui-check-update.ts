// D60 update core for ./apad uicheck: an update as its user sees it, in the browser, against an installed copy (made by
// copy.ts) with a server of its own; the swaps and restarts are the real ones.
//  result:  a failed update's sentence with Retry, and a finished one with Undo, are there by themselves after the
//           restart, above any other notice and the Get started list, also in a page opened later, until OK.
//  confirm: the question names the version; another copy made ready while it is open is not put in.
//  offer:   (D144, an install of its own) a newer release at the top until it is answered: Later on every page, what it holds.
//  form:    the same and an older version are named as that; a server that does not answer is said in plain words.
import "./help";
import { NO_AGENTS } from "./suite";
import { killTree } from "../server/os";
import { OwnPids, until } from "./wait";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { makeCopy } from "../server/copy";
import { folderFiles, pack, tagFor } from "../server/release";
import { githubStandIn } from "./github-standin";
import { MANIFEST_NAME as MF, programFiles, where } from "../server/layout";
import { transcriptDirName } from "../server/projects";
import { alive, type Journal, Locked, readJournal, saveJournal, upd, whyNot } from "./swap";
import { startTestServer } from "./test-server";
import { testPort } from "./test-port";
import { menuButton, openMenu, openMenuPage, EVENTS_INIT, connected } from "./ui-panel";
const ENDED = 2_147_483_644; // the number of a swapper that has ended: no system gives this one out; that of a program just ended may be another's a moment later (Windows)

type Check = (name: string, ok: boolean, detail?: string) => void;
const HELD = "web/index.html", MARK = "<!-- ui-check-update: newer -->";

export async function updatePageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "update page"), A = join(S, "APAD"), B = join(S, "newer APAD"), home = join(S, "home"), claudecfg = join(S, "claudecfg"), root = join(S, "projects"), lock = join(S, "held.txt"), hold = join(S, "hold");
  for (const d of [home, root, join(S, "claudecfg"), join(root, "demo")]) mkdirSync(d, { recursive: true });
  for (const d of [A, B]) { const r = makeCopy(d, {}); if (!r.ok) { check("update page: the test's two APAD folders are made", false, r.error); return; } }
  const list = (d: string) => JSON.parse(readFileSync(join(d, MF), "utf8")), save = (d: string, m: unknown) => writeFileSync(join(d, MF), JSON.stringify(m, null, 1) + "\n");
  const as = (d: string, version: string) => save(d, { ...list(d), version, committed: "" }); // the folder as that version
  as(A, "2026-01-10 aaaaaaa");
  const page = join(B, HELD), oldPage = readFileSync(page), newPage = Buffer.from(oldPage.toString("utf8") + MARK + "\n");
  const pageIs = (x: Buffer) => { writeFileSync(page, x); const m = list(B); m.files[HELD] = { ...m.files[HELD], sha256: createHash("sha256").update(x).digest("hex"), size: x.length }; save(B, m); };
  pageIs(newPage);
  const w = where(A), state = w.state, cfg = w.config, fake = join(S, "fake-claude.ts");
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (a[0] === "auth") { console.log('{"loggedIn":false}'); process.exit(1); }\nsetInterval(() => {}, 1000);\n`); // not signed in: the Get started list shows
  for (const d of [state, dirname(cfg)]) mkdirSync(d, { recursive: true });
  const settings = `## Portal\n- port: ${testPort()}\n- access_token: ${["fake", "update", "page", "token", "0123456789abcdef"].join("-")}\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n- config_dir: ${join(S, "claudecfg")}\n`;
  writeFileSync(cfg, settings);
  const env: Record<string, string> = { ...process.env as any, APAD_TEST: "1", HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off",
    APAD_TEST_SWAP_LOCKFILE: lock, APAD_TEST_SWAP_RETRY_MS: "1500", APAD_CONFIG_POLL_MS: "300", APAD_TEST_START_HOLD: hold, GH_TELEMETRY: "false", GH_CONFIG_DIR: join(home, "gh") };
  for (const k of ["CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "APAD_PLAYBOOK_DIR", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
  const pidNow = () => { try { return Number(readFileSync(join(state, "apad.pid"), "utf8").trim().split(/\s/)[0]) || 0; } catch { return 0; } };
  const pages: Page[] = [], started = new OwnPids();
  // the new version's server answers a moment before the swapper records the update as done: this one starts in that moment
  const swapping = Bun.spawn([process.execPath, "-e", "await Bun.sleep(3600_000)", join(upd(A), "swap.ts"), A], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any);
  const placed: Journal = { state: "placed", kind: "update", version: "2026-01-10 aaaaaaa", fromVersion: "2026-01-08 9999999", pid: 0, swapPid: swapping.pid, argv: [], bun: process.execPath, stateDir: state, steps: [], at: new Date().toISOString() };
  saveJournal(A, placed);
  try {
    const s = await startTestServer({ apad: A, config: cfg, state, env, onProc: (p) => started.add(p.pid) }).catch((e) => e as Error);
    if (s instanceof Error) { check("update page: the test server started", false, s.message); return; }
    const open = async () => { const p = await b.page(s.url, EVENTS_INIT); pages.push(p); await p.waitFor(`!document.body.classList.contains('locked') && ${menuButton} && ${connected}`, 15000); return p; };
    const stage = async (version: string) => { as(B, version); const r = await fetch(s.base + "/api/update/stage", { method: "POST", headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" }, body: JSON.stringify({ source: B }) }); if (!r.ok) throw new Error(`stage ${version}: ${await r.text()}`); };
    const text = async (p: Page, id: string) => String(await p.ev(`(()=>{const e=document.getElementById('${id}');return e&&e.getClientRects().length?e.innerText.replace(/\\s+/g,' ').trim():''})()`));
    const press = (p: Page, sel: string, label: string) => p.ev(`(()=>{const x=[...document.querySelectorAll('${sel}')].find((e)=>e.textContent==='${label}'&&e.getClientRects().length);if(x)x.click();return !!x})()`);
    // the result note with its buttons, whether anything lies over them, and what stands below it
    const seen = async (p: Page) => JSON.parse(String(await p.ev(`JSON.stringify((()=>{const g=(i)=>document.getElementById(i),n=g('updnote'),vis=(e)=>!!e&&e.getClientRects().length>0;if(!vis(n))return {text:''};
      const r=n.getBoundingClientRect(),under=['topnote','getstarted'].filter((i)=>vis(g(i)));return {text:n.querySelector('span').textContent,buttons:[...n.querySelectorAll('button')].map((x)=>x.textContent),
      free:[...n.querySelectorAll('button')].every((x)=>{const q=x.getBoundingClientRect();return n.contains(document.elementFromPoint(q.x+q.width/2,q.y+q.height/2))}),under,below:under.every((i)=>g(i).getBoundingClientRect().top>=r.bottom)}})())`))) as { text: string; buttons?: string[]; free?: boolean; under?: string[]; below?: boolean };
    const noteIs = (re: string) => `document.getElementById('updnote').getClientRects().length && ${re}.test(document.getElementById('updnote').textContent)`;
    const askIs = (re: string) => `document.getElementById('ask').open && ${re}.test((document.getElementById('ask-title').textContent+' '+document.getElementById('ask-text').textContent))`;
    const form = (p: Page) => p.ev(`(()=>{const m=document.getElementById('menu');if(!m.open)${openMenu};${openMenuPage("update")};document.getElementById('upd-adv').open=true;document.getElementById('upd-folder').click();return 1})()`);
    const ready = async (p: Page, re: string) => { await form(p); await p.waitFor(`!document.getElementById('updf-ready').hidden && ${re}.test(document.getElementById('updf-ready-text').textContent)`, 8000); return text(p, "updf-ready-text"); };
    const looked = () => until(async () => !!((await (await fetch(s.base + "/api/claude", { headers: { authorization: `Bearer ${s.token}` } })).json()) as any).version, 0, 200); // the server's look at Claude Code has ended
    const p = await open(); // the look at Claude Code after a start ends with a message to every page, which would carry the result too: after it
    await looked();
    await Bun.sleep(2500);
    const early = await seen(p);
    writeFileSync(join(upd(A), "journal.json"), "{"); await Bun.sleep(1500); // as on Windows while the swapper replaces it: there, but not readable for a moment
    saveJournal(A, { ...placed, state: "done" });
    const told = await p.waitFor(noteIs("/APAD is now version 2026-01-10 aaaaaaa/"), 10000);
    check("update page: a page that was open before the update was recorded as done is told the result by itself, also when the record could not be read for a moment", early.text === "" && told, JSON.stringify({ early, told }));
    await press(p, "#updnote button", "OK"); await p.waitFor(`document.getElementById('updnote').hidden`, 8000); swapping.kill(); await swapping.exited;

    // ---- the form: an older version, the same one (with and without files to repair), a newer one; no answer ----
    const says: Record<string, string[]> = {};
    for (const [k, v] of [["older", "2026-01-09 bbbbbbb"], ["same", "2026-01-10 aaaaaaa"], ["newer", "2026-01-11 ccccccc"]]) {
      await stage(v); const line = await ready(p, `/^Version ${v}/`), go = [await text(p, "updf-go"), await text(p, "upd-lead")].join("|"); await shot(p, `update-form-${k}`);
      await p.click("#updf-go"); await p.waitFor(askIs(`/${v}/`), 8000); const q = `${await text(p, "ask-title")} ${await text(p, "ask-text")}`; await p.click("#ask-no"); says[k] = [line, q, go];
    }
    pageIs(oldPage); await stage("2026-01-10 aaaaaaa"); const nothing = await ready(p, "/nothing to update/"), noGo = [await text(p, "updf-go"), await text(p, "upd-lead")].join("|"); pageIs(newPage);
    check("update page: the version that is ready is named as an older one, as the one already running (with or without files to repair) or as a new one, in the form, on its button (none when there is nothing to do) and in the question, which names it",
      /older than this APAD \(version 2026-01-10 aaaaaaa\)/.test(says.older[0]) && /^Restart APAD now to go back to the older version\? Version 2026-01-09 bbbbbbb is older than this APAD/.test(says.older[1]) && /the version this APAD already is, but some program files differ/.test(says.same[0]) && /in again\? That repairs them\. Version 2026-01-10 aaaaaaa is the version this APAD already is\.$/.test(says.same[1])
      && /^Version 2026-01-11 ccccccc is ready/.test(says.newer[0]) && /update to version 2026-01-11 ccccccc\?/.test(says.newer[1]) && /nothing to update/.test(nothing)
      && noGo === "|" && says.older[2] === "Put the older version in|Put the older version in" && says.same[2] === "Repair program files|Repair program files" && says.newer[2] === "Restart to update|Restart to update", JSON.stringify({ ...says, nothing, noGo }));
    await p.ev(`(()=>{const f=window.fetch;window.__f=f;window.fetch=(u,o)=>String(u).includes('/api/update/stage')?Promise.reject(new TypeError('Failed to fetch')):f(u,o);document.getElementById('updf-source').value='x';document.getElementById('updf-check').click();return 1})()`);
    await p.waitFor(`!document.getElementById('updf-check').disabled && document.getElementById('updf-msg').textContent`, 8000); const msg = await text(p, "updf-msg"), near = await p.ev(`(()=>{const m=document.getElementById('updf-msg'),c=document.getElementById('updf-check'),a=m.getBoundingClientRect(),b=c.getBoundingClientRect();return a.top>=b.bottom&&a.top-b.bottom<40&&getComputedStyle(m).fontSize==='14px'&&m.className==='n-warn'})()`); await shot(p, "update-form-not-answering");
    check("update page: Copy and check it while APAD does not answer (it is restarting) says so in plain words right under the button, never the browser's own", near === true && /^APAD is not answering\./.test(msg) && !/fetch/i.test(msg), msg);
    await p.ev(`window.fetch=window.__f;1`);

    // ---- a failed update: there by itself, above every other notice, also in a page opened later ----
    await stage("2026-01-11 ccccccc"); writeFileSync(lock, HELD);
    const made = await fetch(s.base + "/api/sessions", { method: "POST", headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" }, body: JSON.stringify({ path: join(root, "demo") }) }); // a session the restart pauses
    const mine = (await made.json() as any).session, talk = join(claudecfg, "projects", transcriptDirName(join(root, "demo")), `${mine.claudeSessionId}.jsonl`); mkdirSync(dirname(talk), { recursive: true }); writeFileSync(talk, "{}\n"); // with a conversation to resume
    const bare = await fetch(s.base + "/api/sessions", { method: "POST", headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" }, body: JSON.stringify({ path: join(root, "demo") }) }); // and one without
    await ready(p, "/ccccccc/"); await p.click("#updf-go"); await p.waitFor(askIs("/ccccccc\\?/"), 8000); await p.click("#ask-yes");
    const waits = await p.waitFor(noteIs("/Updating APAD.*version 2026-01-11 ccccccc in place.*comes back by itself/"), 4000); await shot(p, "update-waiting");
    const failed = await p.waitFor(noteIs("/Update not installed/"), 60000); await p.waitFor(noteIs("/2 sessions were paused/"), 8000); const first = await seen(p);
    const topSays = `document.getElementById('topnote').getClientRects().length && /settings have errors/.test(document.getElementById('topnote').textContent)`, listUp = `document.getElementById('getstarted').getClientRects().length`;
    writeFileSync(cfg, settings.replace(/- port: \d+/, "- port: not-a-port")); await until(async () => !!((await (await fetch(s.base + "/api/info", { headers: { authorization: `Bearer ${s.token}` } })).json()) as any).configErrors?.length, 0, 200); // another notice that stays: a mistake in the settings
    await looked(); await Bun.sleep(1000); const with2 = await seen(p), q = await open(); await q.waitFor(noteIs("/Update not installed/"), 10000); await Bun.sleep(1000);
    const later = await seen(q); await shot(q, "update-failed-first");
    const WHY = `${whyNot("2026-01-10 aaaaaaa", new Locked(HELD, join(A, "web", "index.html")))} 2 sessions were paused; 1 of them can be resumed from the list of sessions.`;
    const good = (x: typeof first) => x.text === WHY && x.buttons?.join() === "Retry,OK" && x.free === true && x.under!.length === 0;
    check("update page: while APAD restarts the page says so; a failed update then says what is so now, why, what to do and how many sessions were paused and can be resumed, with Retry, by itself, and stands alone while another notice and the Get started list wait, also in a page opened later", made.ok && bare.ok && waits && failed && good(first) && good(with2) && good(later), JSON.stringify({ session: made.status, waits, failed, first, with2, later }));
    await q.viewport(390, 844, 2, true); await Bun.sleep(400);
    const phone = JSON.parse(String(await q.ev(`JSON.stringify((()=>{const n=document.getElementById('updnote').getBoundingClientRect(),h=document.getElementById('rest-title').getBoundingClientRect();return [Math.round(n.left-h.left),Math.round(n.left-(innerWidth-n.right)),h.top>=n.bottom,n.width>=innerWidth-40]})())`))); await shot(q, "update-failed-phone"); await q.viewport(1280, 800);
    check("update page: on a phone the result takes the page's width, between the same margins, and the heading of the page with no session starts under it", JSON.stringify(phone) === "[0,0,true,true]", JSON.stringify(phone));
    await press(p, "#updnote button", "OK"); const waited = await p.waitFor(`${topSays} && ${listUp}`, 10000);
    writeFileSync(cfg, settings); rmSync(lock, { force: true }); await p.waitFor(`!(${topSays})`, 15000);
    await p.ev(`(()=>{${openMenu};${openMenuPage("update")};return 1})()`);
    const kept = await p.waitFor(`document.getElementById('upd-lead').textContent==='Retry' && document.querySelector('#upd-say b').textContent==='The update to 2026-01-11 ccccccc was not installed' && /^.*, then choose Retry\\. Version 2026-01-10 aaaaaaa still runs; nothing of yours was changed\\.$/.test(document.getElementById('upd-why').textContent) && /not installed/.test(document.getElementById('nav-update').textContent)`, 8000); await shot(p, "update-page-after-ok");
    check("update page: after OK the notices that waited are there, and the Update page still says that the last update did not go in, with Retry", waited && kept, JSON.stringify({ waited, kept }));

    // ---- another copy made ready while the question is open: refused, named, and one button goes on with it ----
    await p.click("#upd-lead"); const asked = await p.waitFor(askIs("/version 2026-01-11 ccccccc/"), 8000);
    await stage("2026-01-12 ddddddd"); const before = pidNow(); await p.click("#ask-yes");
    const refused = await p.waitFor(noteIs("/Update not started.*has been replaced in the meantime, so nothing was changed\\. Now version 2026-01-12 ddddddd is ready/"), 10000), still = pidNow() === before && readJournal(A)?.state === "rolledback"; await shot(p, "update-refused-other");
    const refusal = await seen(p), TO = "Update to version 2026-01-12 ddddddd";
    // the same version made ready once more: the same words, another copy; the button must ask for that one the next time
    await form(p); await p.waitFor(`!document.getElementById('upd-why').hidden && document.getElementById('upd-lead').textContent==='Restart to update'`, 8000);
    const noRetry = await p.ev(`document.getElementById('upd-lead').textContent!=='Retry' && !/choose Retry/.test(document.getElementById('upd-why').textContent)`);
    check("update page: with another copy ready than the one that did not go in, the Update page offers no Retry and does not name it", noRetry === true, await text(p, "upd-why"));
    await p.ev(`document.getElementById('menu').close(),1`); await stage("2026-01-12 ddddddd"); await p.ev(`window.__old=document.querySelector('#updnote button');1`); await press(p, "#updnote button", TO);
    const anew = await p.waitFor(`document.querySelector('#updnote button') && document.querySelector('#updnote button')!==window.__old`, 10000);
    // pressed twice at once: one request, and no "not started" over the one that is on its way
    // Windows can give the new server the process number the old one left: this page is told one number by every server
    await q.ev(`(()=>{${openMenu};return 1})()`);
    const t = await open(); await t.ev(`(()=>{const n=document.getElementById('newproj-name');document.getElementById('newproj').showModal();n.value='half a name';n.dispatchEvent(new Event('input'));return 1})()`);
    await p.ev(`(()=>{const f=window.fetch;window.__n=0;window.__before=1;window.fetch=(u,o)=>{if(String(u).includes('/api/update/apply'))window.__n++;return f(u,o).then((r)=>String(u).includes('/api/alive')&&r.ok?new Response('{"pid":7}'):r)};const b=document.querySelector('#updnote button');b.click();b.click();return 1})()`);
    const going = await p.waitFor(noteIs("/Updating APAD/"), 10000), sent = await p.ev("window.__n");
    check("update page: the button of a refused update asks for the copy that is ready now, also when the same version was made ready again, and a double press sends one request", anew && going && sent === 1, JSON.stringify({ anew, going, sent }));
    const reloaded = await p.waitFor(`!window.__before && !!document.getElementById('apad-menu')`, 60000);
    check("update page: a new server that answers with the number the old one had is still told as the new one: the page that asked is loaded again", reloaded, await text(p, "updnote"));
    const done = await p.waitFor(noteIs("/APAD is now version 2026-01-12 ddddddd/"), 60000), d1 = await seen(p), other = await q.waitFor(noteIs("/APAD is now version/"), 30000); await shot(p, "update-done");
    check("update page: another version made ready while the question is open is not put in: refused in a sentence that names it, and one button puts it in without asking again", asked && refused && still && done, JSON.stringify({ asked, refused, still, done, refusal }));
    const isNew = `[...document.childNodes].some((n)=>n.nodeType===8&&'${MARK}'.includes(n.data))`, fresh = await p.ev(isNew);
    // every other page asks at its next connection which page the server gives (D130 d): one with only the menu open is loaded again; one with something typed never by itself, it says so
    const OLDER = "APAD was updated. This page still shows the version before.", others = await q.waitFor(isNew, 30000), noteSaid = await t.waitFor(`${connected} && document.getElementById('topnote').textContent.startsWith(${JSON.stringify(OLDER)})`, 30000);
    const typed = await t.ev(`document.getElementById('newproj').open && document.getElementById('newproj-name').value === 'half a name' && !(${isNew})`);
    // the same page still stands when its button is pressed: one loaded again by the closing, however late, has neither the mark nor the button
    await t.ev(`window.__same=1`); await t.ev(`document.getElementById('newproj').close(); 1`); await t.waitFor(`!document.getElementById('newproj').open`, 5000); await fetch(s.base + "/api/info", { headers: { authorization: `Bearer ${s.token}` } });
    const stays = await t.ev(`window.__same===1&&!(${isNew})`), pressed = await press(t, "#topnote button", "Load this page again"); const then = await t.waitFor(isNew, 15000);
    check("update page: every other open page has the new version's page too, by itself, also with the menu open; one with something typed keeps it, is not loaded again when the dialog closes, and says so with a button that does it", others && noteSaid && typed === true && stays === true && pressed === true && then, JSON.stringify({ others, noteSaid, typed, stays, pressed, then }));
    await press(p, "#updnote button", "OK"); const gone = await p.waitFor(`document.getElementById('updnote').hidden`, 8000), goneThere = await q.waitFor(`document.getElementById('updnote').hidden`, 8000);
    const r = await open(); await r.waitFor(listUp, 10000); const none = (await seen(r)).text === "";
    check("update page: a finished update says so with the way back, which names its version, by itself, in every open page, on the new version's page; after one OK it is gone there and in a page opened later", d1.buttons?.join() === "OK,Go back to 2026-01-10 aaaaaaa" && d1.free === true && other && fresh === true && gone && goneThere && none, JSON.stringify({ d1, other, fresh, gone, goneThere, none }));
    await p.ev(`(()=>{${openMenu};${openMenuPage("update")};return 1})()`); await p.waitFor(`document.getElementById('upd-undo').getClientRects().length`, 8000); await p.click("#upd-undo");
    const undoAsked = await p.waitFor(askIs("/^Go back to 2026-01-10 aaaaaaa\\? APAD restarts\\./"), 8000); await p.click("#ask-yes"); const undone = await p.waitFor(noteIs("/Went back.*back on version 2026-01-10 aaaaaaa/"), 60000);
    check("update page: going back says that APAD restarts and which version comes back, and it does", undoAsked && undone, JSON.stringify({ undoAsked, undone, note: await seen(p) }));
    // an undo that a held file stopped half-way (its swapper has ended): the reason, until OK; the menu keeps it
    await until(async () => !(alive(readJournal(A)?.swapPid ?? 0)));
    const HALF = "Going back to version 2026-01-10 aaaaaaa did not finish. Another program is using a file of APAD. Close other programs that may use this folder, or restart the computer, then quit APAD and start it again: it finishes that then.", ended = readJournal(A)!;
    saveJournal(A, { ...ended, state: "undoing", error: HALF, seen: false, at: new Date(Date.now() - 300_000).toISOString(), swapPid: ENDED });
    const WANT = `${HALF.replace(/^Going .*? did not finish\. /, "").replace("quit APAD and start it again", "choose Restart APAD")} Your settings, sessions and projects are untouched.`;
    const h = await open(), half = await h.waitFor(noteIs("/Going back did not finish/"), 10000), hn = await seen(h); await shot(h, "undo-half-way"); await press(h, "#updnote button", "Later"); const hid = await h.waitFor(`document.getElementById('updnote').hidden`, 8000);
    await h.ev(`(()=>{${openMenu};${openMenuPage("update")};return 1})()`); await h.waitFor(`document.getElementById('upd-why').getClientRects().length`, 8000);
    const menuSays = await text(h, "upd-why"), nav = await text(h, "nav-update"), file = readJournal(A); await shot(h, "undo-half-way-menu"); saveJournal(A, ended);
    check("update page: an undo stopped half-way says so with what is in the way and what helps, in the page's own sentence, with Restart APAD as its button; after Later the update page still says it, without Retry", half && hn.text.includes(WANT) && hn.buttons?.join() === "Restart APAD,Later" && hn.free === true && hid && menuSays === WANT && await h.ev(`document.querySelector('#upd-say b').textContent==='Going back to 2026-01-10 aaaaaaa did not finish'&&document.getElementById('upd-lead').textContent==='Restart APAD'`) === true, JSON.stringify({ half, hn, hid, menuSays, nav, file /* overwritten by the server meanwhile? */, was: ended.state }));
    // ---- Restart APAD on a slow computer: every open page stays, says so, and is loaded again only when a server answers (D130) ----
    { await fetch(s.base + "/api/update/seen", { method: "POST", headers: { authorization: `Bearer ${s.token}` } }); // the update's result is answered: a notice behind it would wait
    const r = await open(), q = await open(), both = [r, q], before = pidNow(); writeFileSync(hold, "");
    // the pages' own long waits run fast here (15 s of "not answering" become 0.15 s) and are counted, so the check waits for them and not for the time
    const mark = (x: Page) => x.ev(`(()=>{window.__before=1;window.__long=0;const st=window.setTimeout;window.setTimeout=(f,ms,...a)=>ms>=5000?st((...x)=>{window.__long++;f(...x)},ms/100,...a):st(f,ms,...a);return 1})()`);
    const health = (x: Page) => x.ev(`(()=>{try{${openMenu}}catch{}return document.getElementById('menu').open})()`);
    const restart = async (x: Page) => { await x.ev(`document.getElementById('menu-restart').click()`); await x.waitFor(`document.getElementById('ask').open`, 8000); await x.click("#ask-yes"); };
    const NOT = "/not answering|could not run/", shows = (x: Page) => x.ev(`document.body.innerText.replace(/\\s+/g,' ')`).then(String);
    const loaded = (x: Page) => x.waitFor(`!window.__before && !document.body.classList.contains('locked') && !!${menuButton} && ${connected}`, 15000);
    for (const x of both) { await mark(x); await health(x); }
    await restart(r); // the other page only hears of it
    const gone = await until(async () => !(await fetch(s.base + "/api/alive").then((x) => x.ok, () => false)));
    const waits = [] as { kept: boolean; says: string; same: boolean; menu: unknown; stale: boolean }[];
    for (const [i, x] of both.entries()) {
      const kept = await until(async () => (await x.ev(`window.__long>=3||${NOT}.test(document.getElementById('topnote').textContent)`).catch(() => false)) === true);
      const menu = [await x.ev(`document.getElementById('menu').open`), await health(x)]; // it was open; and it is not opened over the note
      waits.push({ kept, says: await text(x, "topnote"), same: (await x.ev(`window.__before===1`)) === true, menu, stale: /not answering|could not run/.test(await shows(x)) }); await shot(x, `restart-waiting${i ? "-other-page" : ""}`);
    }
    rmSync(hold); const again = [await loaded(r), await loaded(q)], now = pidNow();
    check("restart page: while the new server is slow to come up every open page, not only the one that asked, stays and says that APAD is restarting and comes back by itself, however long it takes; the APAD menu that was open goes, and nothing says that APAD is not answering; each is loaded again by itself when APAD answers",
      gone && waits.every((w) => w.kept && w.same && /^APAD is restarting\. This page comes back by itself/.test(w.says) && !w.stale && JSON.stringify(w.menu) === "[false,false]") && again.every(Boolean) && now !== before, JSON.stringify({ gone, waits, again, before, now }));
    // a new server that ends with a plain last line: every page is loaded again on the old server and says that reason and what to do
    const main = join(A, "server", "main.ts"), real = readFileSync(main); writeFileSync(main, 'console.log("plain: the drive stopped answering"); process.exit(2);\n');
    for (const x of both) { await x.waitFor(`document.getElementById('topnote').hidden || document.getElementById('topnote').textContent`, 8000); await mark(x); }
    await restart(q); const back = [await loaded(r), await loaded(q)], FAILED = "APAD could not restart It left this message: plain: the drive stopped answering APAD is running again on the previous settings; sessions were interrupted and can be resumed. Choose Restart APAD again. If it fails again, restart the computer.";
    for (const x of both) await x.waitFor(`/could not restart/.test(document.getElementById('topnote').textContent)`, 15000);
    const notes = [await text(r, "topnote"), await text(q, "topnote")]; writeFileSync(main, real); await shot(r, "restart-failed");
    check("restart page: a restart whose new server ends: every open page comes back on the old one and says the new server's last line, that APAD is running again, and what to do next", back.every(Boolean) && notes.every((n) => n === FAILED) && pidNow() === now, JSON.stringify({ back, notes, now, pid: pidNow() })); }
  } catch (e) { check("update page: the checks ran to the end", false, String((e as Error).stack ?? e).slice(0, 600)); }
  finally {
    swapping.kill();
    for (const p of pages) await p.close().catch(() => {});
    started.add(pidNow()); const sw = readJournal(A)?.swapPid ?? 0;
    await until(async () => !(sw && alive(sw))); // a finished swapper ends by itself
    started.add(pidNow());
    if (process.platform === "win32") for (const pid of started.running()) killTree(pid, true); else started.end("SIGTERM");
    await until(async () => !started.running().length);
  }
}

/** D144: the offer of a newer version has one answer beside the update itself, Later, on every open page; what waits for it is said.
 *  An install with `playbook_sync: auto` and lessons to collect, against the stand-in GitHub. */
export async function offerPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "offer page"), A = join(S, "APAD"), home = join(S, "home"), root = join(S, "projects"), pb = join(S, "playbook"), temp = join(S, "tmp"), gh = githubStandIn(), pages: Page[] = []; let proc: Bun.Subprocess | null = null;
  try {
    for (const d of [home, temp, join(S, "claudecfg")]) mkdirSync(d, { recursive: true });
    const names = ["garden", "choir-website", "family-tree", "invoices-and-receipts-of-the-workshop", "holiday"];
    for (const n of names) { mkdirSync(join(root, n, "agent"), { recursive: true }); writeFileSync(join(root, n, "agent", "STATUS.md"), "# STATUS\n"); writeFileSync(join(root, n, "agent", "LEARNINGS.md"), "# LEARNINGS\n- one\n"); }
    cpSync(join(import.meta.dir, "..", "server", "fixtures", "playbook"), pb, { recursive: true });
    for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) { const r = Bun.spawnSync(["git", "-C", pb, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { stdout: "pipe", stderr: "pipe" }); if (r.exitCode) throw new Error(`git ${a[0]}: ${r.stderr}`); }
    const made = makeCopy(A, {}); if (!made.ok) throw new Error(made.error);
    const mf = join(A, MF); writeFileSync(mf, JSON.stringify({ ...JSON.parse(readFileSync(mf, "utf8")), repo: "test-owner/APAD", committed: "2026-01-01T00:00:00Z" }));
    const V = "2099-01-01 abcdef1", at = "2099-01-01T00:00:00Z", commit = "abcdef1".padEnd(40, "0"), tag = tagFor(at, commit), { pkg } = pack(folderFiles(A, programFiles(A, "install")), { version: V, commit, committed: at, repo: "test-owner/APAD" }), name = `apad-${tag}.apadpkg`;
    const publish = (sum: string) => gh.publish(tag, "- The list of projects is quicker.", [{ name, data: pkg }, { name: "SHA256SUMS", data: Buffer.from(`${sum}  ${name}\n`) }]);
    publish("0".repeat(64)); // the first download does not match its checksum
    const cfg = where(A).config, fake = join(S, "fake-claude.ts"); mkdirSync(dirname(cfg), { recursive: true });
    writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt-file\\n  --append-system-prompt\\n  --allowedTools\\n  --disallowedTools\\n  --setting-sources\\n  --strict-mcp-config\\n  --remote-control [name]\\nCommands:\\n  setup-token\\n  auth"); process.exit(0); }\nsetInterval(() => {}, 1000);\n`);
    writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n- config_dir: ${join(S, "claudecfg")}\n## Playbook\n- playbook_sync: auto\n- playbook_sync_min_hours: 0.000001\n`); // a second sync may open at once
    const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp, APAD_TEST: "1", APAD_TEST_GITHUB_API: gh.url, APAD_TEST_GH: "none", APAD_PLAYBOOK_DIR: pb, APAD_NO_FETCH: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" };
    for (const k of ["CLAUDE_CONFIG_DIR", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
    const s = await startTestServer({ apad: A, config: cfg, state: where(A).state, env, onProc: (p) => { proc = p; } });
    const api = async (path: string, body?: unknown) => (await fetch(s.base + path, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as any;
    const syncs = async () => ((await api("/api/sessions")).sessions as any[]).filter((x) => x.mode === "sync" && x.running).length;
    const open = async (init = "") => { const p = await b.page(s.url, EVENTS_INIT + init); pages.push(p); await p.waitFor(`!document.body.classList.contains('locked') && ${menuButton} && ${connected}`, 15000); return p; };
    const N = `document.getElementById('topnote')`, note = async (p: Page) => JSON.parse(String(await p.ev(`JSON.stringify(${N}.getClientRects().length?[${N}.querySelector('span')?.textContent,...[...${N}.querySelectorAll('button')].map((x)=>x.textContent)]:[])`))) as string[];
    const says = (p: Page, re: string) => p.waitFor(`${N}.getClientRects().length>0&&${re}.test(${N}.textContent)`, 20000), offers = (x: string[]) => x.includes("Later") || (x[0] ?? "").includes(V); // what waited behind the offer may stand there after it
    const unoffered = (p: Page) => p.waitFor(`!(${N}.getClientRects().length&&${N}.textContent.includes(${JSON.stringify(V)}))`, 20000);
    const press = (p: Page, label: string) => p.ev(`(()=>{const x=[...${N}.querySelectorAll('button')].find((e)=>e.textContent==='${label}');if(x)x.click();return !!x})()`);
    const closeMenu = (p: Page) => p.ev(`document.getElementById('menu').close(),1`), J = JSON.stringify, is = (x: unknown, y: unknown) => J(x) === J(y);
    const rules = (p: Page) => p.ev(`(()=>{const m=document.getElementById('menu');if(!m.open)${openMenu};${openMenuPage("playbook")};document.getElementById('pbm-maint-fold').open=true;document.getElementById('pbm-state').scrollIntoView({block:'center'});return 1})()`);
    const HELD_LINE = "5 projects have new lessons. APAD collects them after you update or choose Later. The button below collects them now.", line = (p: Page) => p.ev(`document.getElementById('pbm-state').textContent`).then(String);
    // a picture shows what moves at its end; a page behind another never gets there by itself
    const pic = async (x: Page, n: string) => { await x.ev(`document.getAnimations().forEach((a)=>{if(a.effect.getTiming().iterations!==Infinity)a.finish()}),1`); await shot(x, n); };
    const both = async (n: string) => { await pic(p, `${n}-desktop`); await pic(q, `${n}-phone`); };

    await until(async () => !!(await api("/api/claude")).version, 0, 200); await api("/api/remote-control/seen", {}); // its look at Claude Code has ended, and the one-time notice is read: nothing else stands at the top
    for (const n of names.slice(0, 3)) await api("/api/sessions", { path: join(root, n) });
    const p = await open(), q = await open(); await q.viewport(390, 844, 2, true);
    const AVAIL = [`Version ${V} of APAD is available.`, "Download", "What is new", "Later"];
    await says(p, "/is available/"); await says(q, "/is available/"); const first = [await note(p), await note(q)]; await both("update-offer-available");
    await press(p, "What is new"); const news = await p.waitFor(`document.getElementById('menu').open&&document.getElementById('update-sec').getClientRects().length>0`, 8000), under = await note(p); await closeMenu(p); const kept = await note(p);
    check("offer: a newer version is offered with Later and no Hide, on a wide screen and a phone; What is new shows the news and leaves the offer there (D144)", first.every((x) => is(x, AVAIL)) && news && is(under, AVAIL) && is(kept, AVAIL), J({ first, news, under, kept }));

    await rules(p); await rules(q); const told = await p.waitFor(`document.getElementById('pbm-state').textContent===${J(HELD_LINE)}`, 20000) && await q.waitFor(`document.getElementById('pbm-state').textContent===${J(HELD_LINE)}`, 20000), said = await line(p); await both("rules-lessons-held");
    check("offer: while nobody answers it no sync session opens, and the page Rules says at the lessons what they wait for (D144)", told && said === HELD_LINE && await syncs() === 0, J({ told, said, syncs: await syncs() }));
    await closeMenu(p); await closeMenu(q);

    // the same offer through a download that fails, one that works, and a question answered with no; the other page keeps its own
    await press(p, "Download"); const fails = await says(p, "/Try again/"), bad = await note(p); await pic(p, "update-offer-download-failed-desktop"); await p.viewport(390, 844, 2, true); await pic(p, "update-offer-download-failed-phone"); await p.viewport(1280, 800);
    check("offer: a download that failed says why, with Try again and Later and no Hide (D144)", fails && bad[0].startsWith(`Getting version ${V} did not work. The downloaded package does not match`) && is(bad.slice(1), ["Try again", "Later"]), J(bad));
    publish(createHash("sha256").update(pkg).digest("hex")); await press(p, "Try again"); const READY = [`Version ${V} is ready. Restart to update.`, "Restart to update", "Later"], ready = await says(p, "/is ready/"), got = await note(p);
    await pic(p, "update-offer-downloaded-desktop"); await p.viewport(390, 844, 2, true); await pic(p, "update-offer-downloaded-phone"); await p.viewport(1280, 800);
    await press(p, "Restart to update"); const asked = await p.waitFor(`document.getElementById('ask').open`, 8000); await p.click("#ask-no"); await p.waitFor(`!document.getElementById('ask').open`, 8000); const after = await note(p);
    check("offer: a downloaded version is offered with Restart to update and Later; the question answered with no leaves the offer there (D144)", ready && is(got, READY) && asked && is(after, READY) && is(await note(q), AVAIL), J({ ready, got, asked, after, other: await note(q) }));

    // another note in its place, then the offer again
    await p.ev(`window.apad.withInfo({configErrors:['a mistake']}),1`); const covered = await note(p); await p.ev(`window.apad.withInfo({configErrors:[]}),1`); const back = await note(p);
    check("offer: another notice stands in its place while it lasts, then the offer is there again (D144)", !covered.includes("Later") && is(back, READY), J({ covered, back }));

    // Later without an answer from APAD: said, and the offer stays
    await q.ev(`(()=>{const f=window.fetch;window.__f=f;window.fetch=(u,x)=>String(u).includes('/api/update/later')?Promise.reject(new TypeError('Failed to fetch')):f(u,x);return 1})()`);
    await press(q, "Later"); const why = await says(q, "/Later did not work/"), refused = await note(q); await pic(q, "update-offer-later-failed-phone"); await q.ev(`window.fetch=window.__f,1`);
    check("offer: a Later that APAD did not hear says why and keeps the offer (D144)", why && is(refused, [`${AVAIL[0]} Later did not work. APAD is not answering. If it is restarting, try again in a moment.`, ...AVAIL.slice(1)]) && await syncs() === 0, J(refused));

    // a page whose answer about the release is older than the Later, which it gets only afterwards
    const r = await open(`(()=>{const f=window.fetch;let n=0;window.fetch=async(u,x)=>{const a=await f(u,x);if(String(u).includes('/api/update?auto=1')&&!n++){window.__old=1;await new Promise((go)=>{window.__go=go})}return a}})();`); await r.waitFor(`window.__old===1`, 20000);
    await rules(p); await p.waitFor(`document.getElementById('pbm-state').textContent===${J(HELD_LINE)}`, 8000);
    await press(q, "Later"); const gone = [await unoffered(q), await unoffered(p)], opens = await until(async () => await syncs() === 1), free = await p.waitFor(`!document.getElementById('pbm-state').textContent.includes('Later')&&/new lessons to collect/.test(document.getElementById('pbm-state').textContent)`, 20000); await pic(p, "rules-lessons-answered-desktop");
    check("offer: Later on one page takes the offer away on the other too, the sync session opens by itself, and the page Rules no longer says that the lessons wait (D144)", gone.every(Boolean) && opens && free, J({ gone, notes: [await note(p), await note(q)], opens, free, line: await line(p) }));
    // the page has worked the answer in: the menu's line for the update says so
    const KNOWS = `document.getElementById('nav-update').textContent==='ready to restart'`;
    await r.ev(`window.__go(),1`); const known = await r.waitFor(KNOWS, 20000), old = await note(r), t = await open(), knownToo = await t.waitFor(KNOWS, 20000), none = await note(t);
    await t.ev(`(()=>{${openMenu};${openMenuPage("update")};return 1})()`); const lead = await t.waitFor(`document.getElementById('upd-lead').textContent==='Restart to update'&&document.getElementById('upd-lead').getClientRects().length>0`, 8000);
    check("offer: a page opened after Later, or one that gets an older answer after it, offers nothing at the top; its Update page still has the version (D144)", known && !offers(old) && knownToo && !offers(none) && lead, J({ known, old, knownToo, none, lead }));

    // GitHub no longer has a newer version, as in a page that stayed open while APAD was updated: both kinds of offer go, an error leaves them
    const V2 = "2099-02-02 abcdef2", at2 = "2099-02-02T00:00:00Z", commit2 = "abcdef2".padEnd(40, "0"), tag2 = tagFor(at2, commit2), pkg2 = pack(folderFiles(A, programFiles(A, "install")), { version: V2, commit: commit2, committed: at2, repo: "test-owner/APAD" }).pkg, name2 = `apad-${tag2}.apadpkg`;
    const newer = () => gh.publish(tag2, "- The list of projects is quicker.", [{ name: name2, data: pkg2 }, { name: "SHA256SUMS", data: Buffer.from(`${createHash("sha256").update(pkg2).digest("hex")}  ${name2}\n`) }]);
    const ask = (x: Page) => x.ev(`document.getElementById('upd-check').onclick().then(()=>document.getElementById('upd-why').textContent)`).then(String); // over once the page has worked the answer in
    const ofV2 = async () => [await note(p), await note(q)].map((x) => (x[0] ?? "").includes(V2) && x.includes("Later"));
    await closeMenu(p); newer(); await ask(p); await ask(q); await press(p, "Download"); const twoKinds = await says(p, "/is ready/") && (await note(q)).includes("Download");
    gh.fail("GET", /\/releases\/latest$/, 500, undefined, 99); const failed = [await ask(p), await ask(q)], stay = await ofV2(); gh.unfail();
    gh.publish("v2020.01.01-abcdef0", "- Old.", []); await ask(p); await ask(q); const left = [await note(p), await note(q)]; await both("update-offer-nothing-newer");
    check("offer: once GitHub says that nothing newer is there the offer goes, downloaded or not; a check that fails leaves it (D144)", twoKinds && failed.every((x) => x.startsWith("Could not check again.")) && stay.every(Boolean) && !left.some((x) => offers(x) || (x[0] ?? "").includes(V2)), J({ twoKinds, failed, stay, left }));

    // an update that did not finish: the page offers nothing, so nothing names an offer to answer; the sync waits for the restart, or for Later on that note
    newer(); await api("/api/update"); for (const x of (await api("/api/sessions")).sessions) if (x.mode === "sync" && x.running) await api(`/api/sessions/${x.id}/kill`, {});
    await until(async () => await syncs() === 0); const heldBy = (await api("/api/playbook/rescan", {})).held;
    saveJournal(A, { state: "swapping", kind: "update", version: V2, fromVersion: "2026-01-01 abcdef0", pid: 0, swapPid: ENDED, argv: [], bun: process.execPath, stateDir: where(A).state, steps: [], at: new Date(Date.now() - 300_000).toISOString() });
    const stuck = (await api("/api/playbook/rescan", {})).held ?? "", u = await open(), U = `document.getElementById('updnote')`, shown = await u.waitFor(`${U}.getClientRects().length>0&&/did not finish/.test(${U}.textContent)`, 20000);
    await pic(u, "update-unfinished-desktop"); await rules(u); await u.waitFor(`/new lessons to collect/.test(document.getElementById('pbm-state').textContent)`, 20000); const plain = await line(u); await pic(u, "rules-lessons-unfinished-desktop");
    await u.viewport(390, 844, 2, true); await rules(u); await pic(u, "rules-lessons-unfinished-phone"); await closeMenu(u); await pic(u, "update-unfinished-phone");
    check("offer: after an update that did not finish the sync still waits, and neither the server nor the page Rules names an offer that the page does not show (D144)", heldBy === V2 && !stuck && shown && !offers(await note(u)) && !/after you update/.test(plain) && await syncs() === 0, J({ heldBy, stuck, shown, note: await note(u), plain, syncs: await syncs() }));
    const pressed = await u.ev(`(()=>{const x=[...${U}.querySelectorAll('button')].find((e)=>e.textContent==='Later');if(x)x.click();return !!x})()`), let2 = await until(async () => await syncs() === 1, 20000), away = await u.waitFor(`!${U}.getClientRects().length`, 8000); await pic(u, "update-unfinished-later-phone");
    gh.publish("v2099.03.03-abcdef3", "- Newer still.", []); const next = (await api("/api/update")).release; // found after the Later: with no offer on the page it must not hold either
    check("offer: Later on the note of an unfinished update lets the sync session open, and a version found after it holds none (D144)", pressed === true && let2 && away && next.state === "available" && next.later === true, J({ pressed, let2, away, next: { state: next.state, later: next.later }, journal: next.later ? undefined : (await api("/api/update/core")) }));
  } catch (e) { check("offer: the checks ran to the end", false, String((e as Error).stack ?? e).slice(0, 600)); }
  finally {
    for (const p of pages) await p.close().catch(() => {});
    if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } gh.stop();
  }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uiupd-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    const all: Parameters<typeof updatePageChecks>[0] = { b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } };
    if (!process.argv.includes("--offer")) await updatePageChecks(all); await offerPageChecks(all);
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
