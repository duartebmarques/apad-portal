// D138 for ./apad uicheck, also alone (`bun tools/ui-check-safety.ts [--shots DIR]`, ~10 s): the one question "Keep my work
// safe?" as its user sees it, against a real server and the stand-in GitHub:
//  account: the card named one account and APAD uses another one now (409): the card stays, says so and names the new one
//  no:      after "No thanks" nothing asks again, also after a reload: no card, no tag, no dot
//  back:    the quiet lines that stay, in a project's dialog and on the page Artifacts, open the same card for their part alone
//  choice:  on for one account, and another one signs in: each page has the same words, and one press is the yes
//  parts:   the yes to a sign-in that waits is for the parts its text named; why it was not taken is said on the page where it was pressed
//  dialog:  there too a changed account is said and the card drawn again; nothing is written before a yes to what was read
import "./help";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { notesFixture } from "./notes-fixture";
import { NO_AGENTS } from "./suite";
import type { launchBrowser, Page } from "./ui-shot";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify;

export async function safetyPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, base = join(o.tmp, "safety"); mkdirSync(base, { recursive: true });
  const F = notesFixture(base), real = join(import.meta.dir, "..", "agentic-pipeline-playbook"), PB = existsSync(join(real, "bin", "gate")) ? real : join(import.meta.dir, "..", "server", "fixtures", "playbook"), BEA = `${"gh" + "p_"}fake${randomBytes(16).toString("hex")}`; F.gh.setToken(BEA, "bea");
  let p: Page | null = null, p2: Page | null = null;
  try {
    const d = F.device("Desk"); F.project(d.root, "novel", null); writeFileSync(join(d.state, "remote-control-notice-seen"), "uicheck\n"); // its one-time note would stand in the card's place
    // a Claude Code that is signed in: the card comes only where the page is ready to work
    const fake = join(base, "fake-claude.ts"); writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) console.log("2.1.325 (Claude Code)"); else console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt-file\\n  --append-system-prompt\\n  --allowedTools\\n  --disallowedTools\\n  --setting-sources\\n  --strict-mcp-config\\nCommands:\\n  setup-token\\n  auth");\n`);
    writeFileSync(d.cfg, F.read(d.cfg).replace(/^- command: .*$/m, () => `- command: "${process.execPath}" "${fake}"`));
    await d.start({ APAD_TEST_BACKUP_MS: "300", APAD_TEST_GATE_MS: "300", APAD_PLAYBOOK_DIR: PB });
    const pg = p = await b.page(`${d.s.base}/?token=${encodeURIComponent(d.s.token)}`), note = `document.getElementById('topnote')`, safe = `document.getElementById('safe')`;
    const text = async (q: string) => String(await pg.ev(`${q}.textContent`)), press = (where: string, label: string) => pg.ev(`(()=>{const b=[...${where}.querySelectorAll('button')].find((x)=>x.textContent===${J(label)});if(b)b.click();return !!b})()`);
    const api = async (path: string, body?: unknown) => (await fetch(`${d.s.base}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${d.s.token}`, origin: d.s.base, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) })).json() as any;
    const answers = () => ["project_gate", "project_backup", "artifact_copies"].map((k) => new RegExp(`^- ${k}: ?(\\w*)$`, "m").exec(F.read(d.cfg))?.[1] ?? "").join(), portal = () => JSON.parse(F.read(join(d.store, "portal.json")) || "{}"), signIn = (value: string) => api("/api/secrets", { key: "github_token", value });

    // ---- the card, and an account that changed ----
    const card = (login: string) => pg.waitFor(`!${note}.hidden&&/^Keep my work safe\\?/.test(${note}.textContent)&&${note}.querySelectorAll('li').length===4&&${note}.textContent.includes(${J(`in your own GitHub account ${login}.`)})`, 20000), first = await card("ann"); await shot(pg, "safety-card"); if (!first) throw new Error(`no card: ${await text(note)}`);
    await signIn(BEA); const follows = await card("bea"); // the open page learns of the new sign-in by itself
    const s = (await api("/api/info")).safety; await pg.ev(`window.apad.withInfo({safety:${J({ ...s, login: "ann" })}}); 1`); await card("ann"); await press(note, "Yes, keep it safe"); // a page that is behind
    const again = await pg.waitFor(`/Your GitHub account changed from ann to bea\\. Nothing is sent to bea without your yes, and what is in ann stays there\\./.test(${note}.textContent)`, 10000) && await card("bea").catch(() => false), said = await text(note), labels = await pg.ev(`[...${note}.querySelectorAll('button')].map((x)=>x.textContent).join()`), untouched = answers() === ",," && !portal().want && !portal().declined; await shot(pg, "safety-card-account");
    check("keep my work safe: the card names the account and follows a new sign-in; a yes for another account than the one in use writes nothing, and the card stays, says why and names the account it is now", first && follows && untouched && labels === "Keep copies in bea,Go back to ann,No thanks" && !!again, J({ first, follows, again, labels, untouched, said, answers: answers() }));

    // ---- No thanks, and a reload ----
    await press(note, "No thanks"); const fine = await pg.waitFor(`${note}.textContent.startsWith('Fine. If you change your mind: APAD menu → Keep my work safe.')`, 10000), no = answers();
    await pg.ev(`window.__old=1;location.reload();1`); await pg.waitFor(`!window.__old&&document.querySelectorAll('#projects .item').length>0&&!document.getElementById('nav-safety-go').hidden`, 20000); await pg.ev(`window.apad.withInfo({}); 1`); // drawn once more with the projects there: only then would the card stand
    const quiet = JSON.parse(String(await pg.ev(`JSON.stringify([${note}.hidden||!/safe/i.test(${note}.textContent),document.querySelectorAll('.copy-due, .gate-due').length,document.body.classList.contains('has-notice'),document.getElementById('nav-safety').textContent])`)));
    check("keep my work safe: No thanks is kept for all four parts and says where to change it; after a reload nothing asks: no card, no tag, no dot, and the menu says off", fine && no === "new,no,no" && portal().declined === true && J(quiet) === J([true, 0, false, "off"]), J({ fine, no, quiet, portal: portal() }));

    // ---- the ways back ----
    const line = `document.getElementById('launch-copy')`, shown = `[document.getElementById('safe-title').textContent,${safe}.querySelector('#safe-text p').textContent].join('|')`, shut = () => pg.waitFor(`!${safe}.open`, 10000);
    await pg.ev(`[...document.querySelectorAll('#projects .item')].find((e)=>e.textContent.includes('novel')).click(); 1`); const only = await pg.waitFor(`!${line}.hidden&&/only on this computer/i.test(${line}.textContent)`, 20000); await press(line, "Keep a private copy…"); await pg.waitFor(`${safe}.open`, 10000); const byLine = await pg.ev(shown); await pg.click("#safe-no"); await shut();
    await pg.ev(`(()=>{document.getElementById('launch').close();document.getElementById('apad-menu').click();document.querySelector('.m-go[data-page=artifacts]').click();return 1})()`); const offered = await pg.waitFor(`document.getElementById('art-on').checkVisibility()&&!document.getElementById('art-nosend').checkVisibility()`, 10000); await shot(pg, "safety-artifacts");
    await pg.click("#art-on"); await pg.waitFor(`${safe}.open`, 10000); const byPage = await pg.ev(shown), names = /in your GitHub account bea\./.test(await text(`document.getElementById('safe-text')`)); await pg.click("#safe-no"); await shut(); const unchanged = answers() === no && portal().declined === true && await pg.ev(`document.getElementById('art-on').checkVisibility()`) === true;
    check("keep my work safe: after No thanks a project's dialog and the page Artifacts keep one quiet line; each opens the same card for its part alone, and Cancel changes nothing", only && offered && byLine === "Turn on private copies of projects?|A copy of each project that is only on this computer, kept current." && byPage === "Keep copies of published pages?|A copy of each page (Artifact) Claude publishes in an APAD session, earlier ones too." && names && unchanged, J({ only, offered, byLine, byPage, names, unchanged, line: await text(line) }));

    // ---- the dialog, and an account that changes while it is read ----
    await pg.click("#art-on"); await pg.waitFor(`${safe}.open`, 10000); await signIn(F.TOKEN); await pg.waitFor(`document.getElementById('nav-safety').textContent==='off'`); await pg.click("#safe-yes");
    const why = await pg.waitFor(`${safe}.open&&/^Your GitHub account changed from bea to ann\\./.test(document.getElementById('safe-err').textContent)&&document.getElementById('safe-yes').textContent==='Keep published pages in ann'&&document.getElementById('safe-back').textContent==='Go back to bea'&&/in your GitHub account ann\\./.test(document.getElementById('safe-text').textContent)`, 10000), waits = answers() === no; await shot(pg, "safety-dialog-account");
    await pg.click("#safe-yes"); await shut(); const on = await pg.waitFor(`!document.getElementById('art-off').checkVisibility()&&/in your private GitHub repository/.test(document.getElementById('art-lead').textContent)`, 10000), one = await pg.waitFor(`document.getElementById('nav-safety').textContent==='1 of 4 on'`, 10000);
    check("keep my work safe: the account changed while the card was read: the yes writes nothing, the card is drawn again with the new account; the yes to that one switches on the pages alone, and the page Artifacts says so", why && waits && on && one && answers() === "new,no,yes" && portal().declined === true, J({ why, waits, on, one, answers: answers(), err: await text(`document.getElementById('safe-err')`) }));

    // ---- on for one account, and another one signs in: one press on any page is the whole yes ----
    const choice = (where: string) => pg.ev(`(()=>{const e=${where};return [e.querySelector('p').textContent,...[...e.querySelectorAll('button')].map((b)=>b.textContent)].join('|')})()`), menu = (page: string) => pg.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();document.getElementById('apad-menu').click();document.querySelector('.m-go[data-page=${page}]').click();return 1})()`), hold = `document.getElementById('art-hold')`;
    await api("/api/safety", { answer: "yes", parts: ["backup", "notes"], account: "ann" }); await pg.waitFor(`document.getElementById('nav-safety').textContent==='3 of 4 on'`, 20000); await menu("artifacts"); await signIn(BEA); const held = await pg.waitFor(`${hold}.checkVisibility()`, 15000), WHAT = "Your GitHub account changed from ann to bea."; // the open page learns of it by itself
    const says = [await choice(hold)]; await menu("notes"); const nb = `document.querySelector('#notes-body .art-note')`; await pg.waitFor(`!!${nb}&&/Keep private notes in bea/.test(${nb}.textContent)`, 15000); says.push(String(await choice(nb))); const word = await pg.ev(`document.getElementById('nav-notes').textContent+'|'+document.getElementById('nav-notes').className`);
    await menu("safety"); await pg.waitFor(`!!document.querySelector('#safety-rows .acc-choice')`, 10000); says.push(String(await choice(`document.querySelector('#safety-rows .acc-choice')`))); await pg.ev(`document.getElementById('menu').close();[...document.querySelectorAll('#projects .item')].find((e)=>e.textContent.includes('novel')).click(); 1`); await pg.waitFor(`!!${line}.querySelector('.acc-choice')`, 20000); says.push(String(await choice(`${line}.querySelector('.acc-choice')`))); await shot(pg, "safety-project-account");
    await press(line, "Go back to ann"); const row = `document.querySelector('#secrets li[data-key=github_token]')`, way = await pg.waitFor(`${row}.checkVisibility()&&[...${row}.querySelectorAll('.acc-choice button')].map((b)=>b.textContent).join()==='Sign in as ann,Keep copies in bea,Use the sign-in instead'`, 10000); await shot(pg, "safety-go-back");
    const wanted = says.every((x) => String(x).startsWith(WHAT) && /without your yes, and what is in ann stays there\./.test(String(x))) && J(says.map((x) => String(x).split("|").slice(1, 3))) === J([["Keep published pages in bea", "Go back to ann"], ["Keep private notes in bea", "Go back to ann"], ["Keep copies in bea", "Go back to ann"], ["Keep copies in bea", "Go back to ann"]]);
    await menu("artifacts"); await pg.waitFor(`${hold}.checkVisibility()`, 10000); const n0 = F.gh.repos.has("bea/apad-private-notes"); await press(hold, "Keep published pages in bea"); const went = await pg.waitFor(`!${hold}.checkVisibility()`, 15000), asked = await pg.ev(`[...document.querySelectorAll('dialog[open]')].map((d)=>d.id).join()`), bound = JSON.parse(F.read(join(d.state, "safety.json"))).accounts;
    check("keep my work safe: another account signs in: Artifacts, Private notes, the menu page and a project's dialog say the same and name what their button does; Go back shows where to sign in as the first one; one press is the yes, for that page's part, with no further question", held && word === "on hold|notes-warn" && wanted && way && !n0 && went && asked === "menu" && bound.backup === "ann" && bound.pages === "bea" && bound.notes === "ann", J({ held, word, says, way, n0, went, asked, bound }));

    // ---- a sign-in that waits: staged in a page of its own that hears nothing more from the server; the sign-in is taken, the answer after it is not ----
    const WHY = "APAD could not save that in your settings.", q = p2 = await b.page(`${d.s.base}/?token=${encodeURIComponent(d.s.token)}`, `(()=>{const W=window.WebSocket;window.WebSocket=class extends W{constructor(...a){super(...a);if(String(a[0]).includes('/ws/events'))window.__events=this}}})();`);
    await q.waitFor(`document.querySelectorAll('#projects .item').length>0&&window.__events&&window.__events.readyState===1`, 20000);
    await q.ev(`(()=>{window.__events.onmessage=null;const f=window.fetch,answer=(status,x)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}});window.__sent=[];
      window.fetch=async(u,o)=>{const at=String(u).split('?')[0],post=o&&o.method==='POST';if(at==='/api/backup'&&!post)return answer(200,{copy:window.__copy});if(!post||!['/api/github/sign-in','/api/safety'].includes(at))return f(u,o);
        window.__sent.push([at,JSON.parse(o.body)]);if(at==='/api/safety')return answer(500,{error:${J(WHY)}});if(window.__down)return answer(502,{error:'GitHub could not be reached.'});window.apad.withInfo({githubWaits:null,safety:{...window.__safe,sign:'ok',login:'mia'}});return answer(200,{ok:true})};return 1})()`);
    const stage = (on: string[]) => q.ev(`(()=>{const part=(p)=>({on:${J(on)}.includes(p),answered:true});window.__sent=[];window.__safe={ask:[],parts:Object.fromEntries(['gate','backup','pages','notes'].map((p)=>[p,part(p)])),login:'',sign:'waits',now:'mia',result:null};window.apad.withInfo({githubNote:null,githubSaved:false,githubWaits:{was:'ann',now:'mia'},safety:window.__safe});return 1})()`);
    const go = (page: string) => q.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();document.getElementById('apad-menu').click();document.querySelector('.m-go[data-page=${page}]').click();return 1})()`), secret = `document.querySelector('#secrets li[data-key=github_token]')`, sentNow = () => q.ev(`JSON.stringify(window.__sent)`).then((x) => JSON.parse(String(x)));
    await stage(["backup"]); await go("signin"); const before = await q.waitFor(`/With your yes, this goes to mia: private copies of projects that have none yet\\.$/.test(${secret}.querySelector('.acc-choice p:nth-of-type(2)')?.textContent??'')`, 10000); await q.ev(`window.__yes=${secret}.querySelector('.acc-choice button');1`);
    await stage(["backup", "pages"]); const redrawn = await q.waitFor(`/all published pages/.test(${secret}.querySelector('.acc-choice')?.textContent??'')`, 10000); await q.ev(`window.__yes.click();1`); await q.waitFor(`window.__sent.length===2`, 10000); const stale = await sentNow();
    check("keep my work safe: a part switched on while the choice of a sign-in is open: the choice is drawn again and names it; a yes to the text from before is for the parts that text named", before && redrawn && J(stale) === J([["/api/github/sign-in", { do: "use", account: "mia", parts: ["backup"] }], ["/api/safety", { answer: "yes", parts: ["backup"], account: "mia" }]]), J({ before, redrawn, stale }));
    const told: Record<string, boolean> = {}, shows = (el: string, why = WHY) => q.waitFor(`(()=>{const e=${el};return !!e&&e.checkVisibility()&&e.textContent.split(${J(why)}).length===2})()`, 10000);
    const at: [string, string, string][] = [["signin", secret, `${secret}.querySelector('.acc-choice')`], ["artifacts", `document.getElementById('art-msg')`, hold], ["safety", `document.getElementById('safety-rows')`, `document.querySelector('#safety-rows .acc-choice')`]];
    for (const [page, where, box] of at) for (const down of [false, true]) {
      await stage(["backup", "pages"]); await q.ev(`window.__down=${down};1`); await go(page); await q.waitFor(`!!${box}&&/Keep copies in mia/.test(${box}.textContent)`, 10000); await q.ev(`${box}.querySelector('button').click();1`); const why = down ? "GitHub could not be reached." : WHY, once = await shows(where, why);
      await q.ev(`(()=>{const s=window.__safe;window.apad.withInfo({safety:{...s,parts:{...s.parts,notes:{on:true,answered:true}}}});return 1})()`); told[`${page}${down ? ", not taken" : ""}`] = once && await shows(where, why); /* drawn again */ if (!down) await shot(q, `safety-why-${page}`);
      await q.ev(`for(const x of ['health','${page}'])document.querySelector('.m-go[data-page='+x+']').click();1`); await q.waitFor(`!(${where}?.textContent??'').includes(${J(why)})`, 10000).then((ok) => { if (!ok) told[`${page}, left`] = false; });
    }
    await stage(["backup"]); await q.ev(`(()=>{window.__down=false;for(const d of document.querySelectorAll('dialog[open]'))d.close();const e=[...document.querySelectorAll('#projects .item')].find((e)=>e.textContent.includes('novel'));window.__copy={path:${J(join(d.root, "novel"))},state:'waits',needs:true,why:'x'};e.click();return 1})()`); await q.waitFor(`!!${line}.querySelector('.acc-choice')`, 10000); await q.ev(`${line}.querySelector('.acc-choice button').click();1`); told.launch = await shows(`document.getElementById('launch-err')`); await shot(q, "safety-why-launch");
    check("keep my work safe: a yes that is not taken, before or after the sign-in was, says why once on the page where it was pressed, also when that page is drawn again, and no longer when it was left", Object.values(told).every(Boolean) && Object.keys(told).length === 7, J(told));
  } catch (e) { check("keep my work safe: the page checks ran to the end", false, String((e as Error).stack ?? e)); }
  finally { await p?.close?.(); await p2?.close?.(); await F.close(); }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, rmSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uisafety-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null;
  const b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await safetyPageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); },
      shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
