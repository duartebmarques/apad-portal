// D141 for ./apad uicheck, also alone (`bun tools/ui-check-panel.ts [--shots DIR]`, ~40 s): the side panel as its user has it: what needs
// the person first and in full, hostile texts as text, nothing drawn anew when nothing changed, the focus and an open dialog through a push,
// a result seen on one page gone on the other, no answer from APAD for short and for long, the search, the foot, the drawer by keyboard.
// Staged answers on the real page (tools/ui-panel-states.ts); two pages against a real server. `--shots`: each home state in three sizes.
import "./help";
import { NO_AGENTS } from "./suite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startTestServer } from "./test-server";
import type { launchBrowser, Page } from "./ui-shot";
import { asks, broke, done, HOMES, project, SCREEN, session, staged, STAGE_INIT, usage, works, type State } from "./ui-panel-states";
import { actNames, actsDialog, cards, endFind, findProject, headingOf, menuNews, moreStopped, panelHeadings, panelInView, panelAway, panelLost, pressAct, pressDots, projectNames, sessionById, sessionRows, sessionRow, thePanel, under, usageFoot, usageNear } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify;
export const PANEL_SIZES: [string, number, number, number, boolean][] = [["computer", 1280, 800, 1, false], ["phone", 390, 844, 2, true], ["phone-360", 360, 780, 2, true]];
/** A page whose answers are staged, with the notes of a first visit put away. */
export async function stagedPage(b: Awaited<ReturnType<typeof launchBrowser>>, url: string): Promise<Page> {
  const p = await b.page(url, STAGE_INIT); await p.waitFor("window.apad&&window.apad.refresh&&document.getElementById('login').hidden&&document.getElementById('topnote')", 15000); await p.ev(SCREEN);
  await p.ev(staged("nothing-going-on")); await p.ev(`(()=>{for(const s of ['#topnote button','#getstarted button[title^="Hide"]'])document.querySelector(s)?.click();return 1})()`); return p;
}

export async function panelPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void>; homes?: boolean }) {
  const { b, check, shot } = o, S = join(o.tmp, "panel"), home = join(S, "home"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts"), state = join(S, "state");
  for (const d of [home, join(root, "garden"), join(root, "novel")]) mkdirSync(d, { recursive: true });
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.340 (Claude Code)"); process.exit(0); }\nif (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "--settings --session-id --resume --continue --append-system-prompt-file --allowedTools"); process.exit(0); }\nsetInterval(() => {}, 1000);\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n- config_dir: ${home}\n`);
  let proc: Bun.Subprocess | null = null; const pages: Page[] = [];
  try {
    const srv = await startTestServer({ config: cfg, state, onProc: (x) => { proc = x; }, env: { ...process.env, HOME: home, APAD_TEST: "1", APAD_NO_FETCH: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_HUD_AUTO: "off", GH_CONFIG_DIR: join(S, "gh") } });
    const p = await stagedPage(b, srv.url); pages.push(p); const json = async (e: string) => JSON.parse(String(await p.ev(`JSON.stringify(${e})`)));
    const at = async (s: string | State) => { const r = await p.ev(staged(s)); if (r !== 1) throw new Error(`the state ${typeof s === "string" ? s : s.what} could not be staged: ${r} ${await p.ev("String(window.__stage)")}`); };
    const push = (m: object) => p.ev(`(()=>{window.__push(${J(m)});return 1})()`), base = HOMES["everyday"]();
    const wide = () => p.viewport(1280, 800), narrow = async (w = 360) => { await p.viewport(w, 780, 2, true); await p.waitFor(`innerWidth===${w}`, 5000); };

    // ---- what stands where ----
    await at("everything-at-once"); const heads = await json(panelHeadings), first = await json(under("Needs your answer"));
    check("panel: what needs the person stands first, then errors, results, what works, and the projects without a session, the latest used first", J(heads) === J(["Needs your answer", "Stopped by an error", "New result", "Claude is working", "Other projects"]) && first[0].startsWith("home-lab | Which disk should I set up first? | for 4 min") && (await json(projectNames))[0] === "model-railway-signal-controller", J([heads, first, await json(projectNames)]));
    await at("weeks-of-use"); const plain = await json(under("New result")), stopped = async () => (await json(under("Stopped"))).length, few = await stopped(), more = await p.ev(`${moreStopped}?.textContent`); await p.ev(`${moreStopped}.click(); 1`); const allOf = await stopped(); await p.ev(`${moreStopped}.click(); 1`);
    check("panel: a turn that ended with a plain question stands under New result with the whole question; of those that stopped three stand there, and one press shows all", /^Both languages are in the file now\. Shall I also write .* first\? \| film-export/.test(plain[0]) && few === 3 && more === "Show all 5" && allOf === 5 && await stopped() === 3, J([plain, few, more, allOf]));
    check("panel: a session of no listed project shows its title; two projects of one name say in which folder they lie; the tightest limit stands at the foot", (await json(under("Also open")))[0].startsWith("Settings helper |") && (await json(`[...document.querySelectorAll('#panel-list li[data-project="recipe-box"] small')].map((e)=>e.textContent)`)).join() === "in Projects,in Old projects" && /^Weekly limit: 71 % used \| Resets Mon/.test(String(await p.ev(usageFoot))), J([await json(under("Also open")), await p.ev(usageFoot)]));

    const sick = project("home-lab", 5); await at({ ...base, what: "a self-test that fails", projects: [{ ...sick, git: { main: true, branch: "main", dirty: false, fails: true } }, ...base.projects.slice(1)] }); const care = await json(`[...document.querySelectorAll('#panel-list li[data-project="home-lab"] small')].map((e)=>e.textContent)`), seat = await json(under("Needs your answer"));
    check("panel: a project whose self-test fails says so in its row, which stands there beside its session too", care.join() === "Its self-test fails" && seat.length === 1, J([care, seat]));

    // ---- (1) a long question, whole, on the smallest phone ----
    const Q = ("Should the old backups go after thirty days, or do you want to keep one of each month for as long as there is room on the big disk? ".repeat(12)).slice(0, 1499) + "?", two = "And which of the two disks do I begin with, the one of 4 TB or that of 2 TB?";
    await narrow(); await at({ ...base, what: "a long question", sessions: [session("home-lab", "Clean up", asks(4, Q, two)), session("film-export", "Subtitles", works(1))] });
    const cut = await json(`(()=>{const l=${sessionRow("Should the old")},R=(e)=>e.getBoundingClientRect(),says=[...l.querySelectorAll('.p-say')];return {texts:says.map((e)=>e.textContent),cut:says.filter((e)=>e.scrollHeight>e.clientHeight+1||e.scrollWidth>e.clientWidth+1||R(e).right>R(${thePanel}).right-12||getComputedStyle(e).webkitLineClamp!=='none').length,tall:l.offsetHeight,scrolls:document.getElementById('panel-scroll').scrollHeight>R(l).height}})()`); await shot(p, "panel-long-question");
    check("panel (1): two questions, one of 1,500 characters, stand whole at 360 px, each on its own line", J(cut.texts) === J([Q, two]) && cut.cut === 0 && cut.tall > 600 && cut.scrolls, J({ ...cut, texts: cut.texts.map((t: string) => t.length) }));
    const touch = await json(`[...${thePanel}.querySelectorAll('button')].filter((e)=>e.getClientRects().length).map((e)=>[e.id||e.className,Math.round(e.offsetWidth),Math.round(e.offsetHeight)]).filter(([,w,h])=>w<44||h<44)`), over = await p.ev(`Math.max(...[...${thePanel}.querySelectorAll('*')].filter((e)=>e.getClientRects().length&&!e.closest('svg')).map((e)=>e.getBoundingClientRect().right-${thePanel}.getBoundingClientRect().right))`);
    check("panel: on a phone each button is large enough for a finger, and nothing passes the panel's edge", touch.length === 0 && Number(over) <= 0, J([touch, over]));

    // ---- (2) hostile texts ----
    const evil = `<img src=x onerror="window.__hit=1">`; await p.ev("window.__hit=0;1"); await at({ ...base, what: "hostile texts", projects: [project(`a${evil}`, 1), project("home-lab", 2)], sessions: [session(`b${evil}`, `t${evil}`, asks(1, `q${evil}`)), session("home-lab", `u${evil}`, works(1)), session("home-lab", `v${evil}`, broke(5, `w${evil}`)), session("Settings helper", `x${evil}`, null, { path: "/opt/apad" })], on: 1 });
    await p.ev(`${pressDots("q<img")}; 1`); await p.waitFor(`${actsDialog}.open`, 3000); const shown = String(await p.ev(`${thePanel}.innerText+${actsDialog}.innerText`)); await p.ev(`${actsDialog}.close(); 1`); await p.ev(findProject(`z${evil}`)); const miss = String(await p.ev(`${thePanel}.innerText`)); await p.ev(`${endFind}; 1`); await Bun.sleep(300);
    check("panel (2): a question, a title, an error, a project's name and a search with an image in them are shown as text and make no element", ["a", "b", "q", "u", "w", "x"].every((c) => shown.includes(`${c}${evil}`)) && miss.includes(`“z${evil}”`) && await p.ev(`document.querySelectorAll('#panel img, #entry img').length===0&&!window.__hit`) === true, shown.slice(0, 700));

    // ---- (3) pushes that change nothing ----
    await wide(); await at("everything-at-once"); await Bun.sleep(300);
    await p.ev(`(()=>{window.__mut=[];new MutationObserver((l)=>{for(const m of l)window.__mut.push((m.target.nodeType===3?m.target.parentNode:m.target).closest('#panel-foot')?'foot':(m.type+' '+(m.attributeName||'')+' '+(m.target.id||m.target.className||m.target.nodeName)))}).observe(${thePanel},{subtree:true,childList:true,attributes:true,characterData:true});return 1})()`);
    await p.ev(`(()=>{const st=window.__stage;for(let i=0;i<10;i++){window.__push({type:'sessions',sessions:JSON.parse(JSON.stringify(st.sessions))});window.__push({type:'usage',usage:JSON.parse(JSON.stringify(st.usage))})}return 1})()`); await p.ev("window.apad.refresh()"); await Bun.sleep(400); const still = await json("window.__mut");
    await push({ type: "usage", usage: usage(13) }); await p.waitFor(`${usageFoot}.includes('13 %')`, 3000); const foot = await json("[...new Set(window.__mut)]");
    check("panel (3): ten equal pushes and an equal answer change nothing in the panel, and new usage numbers touch the foot only", still.length === 0 && J(foot) === J(["foot"]), J([still.length, [...new Set(still)].slice(0, 8), foot]));

    // ---- (4) the focus and an open dialog ----
    const S4 = [session("home-lab", "Set up the two new disks", works(3)), session("film-export", "Subtitles in two languages", works(1))], next = [{ ...S4[0], turn: asks(0, "Which one first?") }, S4[1]];
    await at({ ...base, what: "focus", sessions: S4, on: 1 }); await p.ev(`(()=>{const e=${sessionById(S4[0].id)}.querySelector('.p-main');window.__el=e;e.focus();return 1})()`);
    await p.ev(`(()=>{window.__stage.sessions=${J(next)};window.__push({type:'sessions',sessions:window.__stage.sessions});return 1})()`); await p.waitFor(`${headingOf("Which one first?")}==='Needs your answer'`, 3000); const held = await p.ev(`document.activeElement===window.__el&&window.__el.isConnected`), said = await p.ev(`document.getElementById('panel-live').textContent`);
    await p.ev(`${pressDots("Which one first?")}; 1`); await p.waitFor(`${actsDialog}.open`, 3000); await push({ type: "sessions", sessions: next }); await push({ type: "usage", usage: usage(14) }); const stays = await p.ev(`${actsDialog}.open`), names = await json(actNames); await push({ type: "sessions", sessions: [next[1]] }); const shut = await p.waitFor(`!${actsDialog}.open&&!${sessionRow("Which one")}`, 3000);
    check("panel (4): the entry in use keeps the focus while it moves under another heading; the new question is read out once; what the dots opened stays through a push and closes when its session goes", held === true && said === "home-lab needs your answer" && stays === true && shut && J(names) === J(["Rename", "Open the project", "New session in this project", "End session"]), J([held, said, stays, shut, names]));
    // what the dots offer does what it says
    await at("weeks-of-use"); await p.ev(`window.__stage.posts=[];window.confirm=()=>true;1`); await p.ev(`${pressDots("Quiet fans at night")}; 1`); const over4 = await json(actNames); await p.ev(`${pressAct("Hide from this list")}; 1`); const hid = await p.waitFor(`window.__stage.posts.some(([m,q])=>m==='DELETE'&&/^\\/api\\/sessions\\/s\\d+-home-lab$/.test(q))`, 3000);
    check("panel: a session that stopped offers Continue first, and hiding it or all of them", J(over4) === J(["Continue", "Rename", "Open the project", "New session in this project", "Hide from this list", "Hide all 5 stopped"]) && hid, J([over4, await json("window.__stage.posts")])); await p.ev(`document.querySelectorAll('dialog[open]').forEach((d)=>d.close()); 1`);

    // ---- (7) no answer from APAD ----
    await at("everyday"); await p.ev(`(()=>{const e=${sessionRow("Which disk")}.querySelector('.p-main');window.__el=e;e.focus();window.__was=false;window.__iv=setInterval(()=>{if(${panelLost})window.__was=true},30);window.__down(true);return 1})()`); await Bun.sleep(1200); await p.ev("window.__down(false);1"); const back = await p.waitFor(`!document.body.classList.contains('offline')`, 9000); await Bun.sleep(200); const short = await p.ev("window.__was"); await p.ev("clearInterval(window.__iv);1");
    await p.ev("window.__down(true);1"); const long = await p.waitFor(panelLost, 9000), words = String(await p.ev("document.getElementById('panel-lost').innerText")); await shot(p, "panel-lost"); await p.ev("window.__stage.posts=[];1");
    const dead = await p.ev(`(()=>{const at=document.activeElement===window.__el;for(const b of ${thePanel}.querySelectorAll('button'))b.click();return at&&!document.querySelector('dialog[open]')&&[...${thePanel}.querySelectorAll('button')].every((b)=>b.getAttribute('aria-disabled')==='true')})()`); await p.ev("window.__down(false);1"); const again = await p.waitFor(`!${panelLost}&&document.getElementById('panel-lost').hidden`, 9000), live = await p.ev(`[...${thePanel}.querySelectorAll('button')].every((b)=>!b.hasAttribute('aria-disabled'))`);
    check("panel (7): a loss of the connection for a second is not shown; a longer one is said with what to do, nothing there can be pressed and the focus stays; when APAD answers all is back", back && short === false && long && /^Not connected since .*\n+If APAD was closed, double-click it to start it again\.\n+It tries again by itself\.$/.test(words.trim()) && dead === true && again && live === true, J([back, short, long, words, dead, again, live]));

    // ---- the foot ----
    const foots: string[] = []; for (const [u, near] of [[usage(92), true], [usage(100), true], [usage(12, { sevenDay: { pct: 95, resetsAt: Number(usage(1).now) + 5 * 86400e3 } }), true], [usage(12, { at: Number(usage(1).now) - 2 * 3600e3 }), false], [usage(null, {}, { native: { state: "failed" } }), false], [{ ...usage(null), billing: "api" }, false]] as [any, boolean][]) { await push({ type: "usage", usage: u }); foots.push(`${await p.ev(usageFoot)}${await p.ev(usageNear) === near ? "" : " (in the wrong place)"}`); }
    check("panel: the foot says the tightest limit in words, near its end as a card with what happens, old numbers with their age, and unknown as unknown",
      /^92 % of your 5-hour limit used \| At 100 % Claude pauses until 3:40.PM\.$/.test(foots[0]) && /^5-hour limit reached \| Claude can work again from 3:40.PM\. Your sessions stay as they are\.$/.test(foots[1]) && /^95 % of your weekly limit used \| At 100 % Claude pauses until Wed/.test(foots[2]) && foots[3] === "5-hour limit: 12 % used | As of 2 h ago" && foots[4] === "5-hour limit: not known | Sessions work as usual" && foots[5] === "No plan limits | Paid with your API key", J(foots));
    await at("things-wait"); const waits = await json(`${cards}.map((c)=>c.innerText.replace(/\\n+/g,' | '))`), menu = await p.ev(menuNews); await narrow(); const fits = await p.ev(`(()=>{const r=(e)=>e.getBoundingClientRect(),m=r(document.getElementById('apad-menu')),u=r(document.getElementById('u-all'));return m.right<=u.left+.5&&u.right<=r(${thePanel}).right&&m.height<=60})()`); await shot(p, "panel-things-wait");
    check("panel: a state that cannot be saved and a projects folder that is gone are cards above the foot with their buttons; Menu says in a second line how much waits, and both fit a narrow phone", waits.length === 2 && /^Session state not saved \| .*Open Health$/.test(waits[0]) && /^Projects folder not found \| Projects \| Choose the folder…/.test(waits[1]) && menu === "1 thing needs you" && fits === true, J([waits, menu, fits]));
    await p.ev(`document.querySelector('#notice .act').click(); 1`); const away = (await json(`${cards}.length`)) === 1; await wide(); check("panel: the card of the folder can be put away, the other one stays", away);

    // ---- the search, by keyboard; the drawer on a phone ----
    await at("nothing-going-on"); const none = await p.ev(`document.getElementById('find-open').hidden`); await at("many-projects"); await p.ev(`document.getElementById('find-open').focus(); 1`); await p.key("Enter", { vk: 13, text: "\r" }); await p.type("le"); const hits = await json(under("3 projects found")), box = await p.ev(`document.activeElement.id`); await p.key("Escape", { vk: 27 }); const out = await p.ev(`document.activeElement.id==='find-open'&&${sessionRows}.length===2`);
    check("panel: from nine projects on there is a search; it is used and left with the keyboard alone", none === true && hits.length === 3 && box === "find" && out === true, J([none, hits, box, out]));
    await narrow(390); await p.ev(`document.body.classList.remove('panel-open'); 1`); await p.waitFor(panelAway, 3000); const label = await p.ev(`document.getElementById('panel-toggle').getAttribute('aria-label')`); await p.ev(`document.getElementById('panel-toggle').focus(); 1`); await p.key("Enter", { vk: 13, text: "\r" }); await p.waitFor(panelInView, 3000);
    const open = await json(`[${thePanel}.contains(document.activeElement),document.getElementById('main').inert,document.getElementById('strip').inert]`); await p.key("Escape", { vk: 27 }); const closed = await p.waitFor(`${panelAway}&&document.activeElement.id==='panel-toggle'&&!document.getElementById('main').inert`, 3000); await p.ev(`document.getElementById('panel-toggle').click(); 1`); await p.waitFor(panelInView, 3000); await p.ev(`document.elementFromPoint(380,400).click(); 1`); const tapped = await p.waitFor(panelAway, 3000);
    check("panel: on a phone the button of the bar says who asks and opens the drawer, the page behind it cannot be reached, and Escape or a tap beside it closes it", label === "Open the side panel; home-lab needs your answer" && open.every(Boolean) && closed && tapped, J([label, open, closed, tapped])); await wide();

    if (o.homes) for (const [size, w, h, dpr, mobile] of PANEL_SIZES) { await p.viewport(w, h, dpr, mobile); for (const n of Object.keys(HOMES)) { await at(n); if (HOMES[n]().focus) { await p.ev(`document.getElementById('new-project').focus();1`); await p.key("Tab", { vk: 9 }); } await Bun.sleep(400); await shot(p, `${n}-${size}`); } }
    await p.ev("window.apad.leave();1");

    // ---- (5) two pages of one APAD, a real server ----
    const made = (await (await fetch(`${srv.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, body: J({ path: join(root, "garden"), label: "Water plan" }) })).json() as any).session;
    const real = async () => { const q = await b.page(srv.url); pages.push(q); await q.waitFor(`!!${sessionById(made.id)}`, 15000); await q.ev(`(()=>{document.hasFocus=()=>true;Object.defineProperty(document,'hidden',{get:()=>false,configurable:true});return 1})()`); return q; };
    const p1 = await real(), p2 = await real(), mark = (m: object) => writeFileSync(join(state, "usage", `${made.id}.turn`), J({ ...m, at: Date.now() }));
    mark({ s: "ask", what: "question", text: ["Water <b>daily</b>?"] }); const both = await Promise.all([p1, p2].map((q) => q.waitFor(`${headingOf("Water <b>daily</b>?")}==='Needs your answer'`, 8000)));
    mark({ s: "done", text: ["Shall I also plan the winter?"] }); const fresh = await Promise.all([p1, p2].map((q) => q.waitFor(`${headingOf("plan the winter")}==='New result'`, 8000))); await p1.ev(`${sessionById(made.id)}.querySelector('.p-main').click(); 1`); const gone = await Promise.all([p1, p2].map((q) => q.waitFor(`${headingOf("Water plan")}==='Also open'`, 8000)));
    check("panel (5): what a session asks stands on two pages at once in Claude's words; a result opened on one is no longer new on the other", [...both, ...fresh, ...gone].every(Boolean), J([both, fresh, gone, await p2.ev(`${thePanel}.innerText`)]));
  } catch (e) { check("panel: the page checks ran to the end", false, String((e as Error).stack ?? e)); }
  finally { for (const q of pages) await q.close(); if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, rmSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uipanel-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try { await panelPageChecks({ b, tmp, homes: !!shots, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } }); }
  finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
