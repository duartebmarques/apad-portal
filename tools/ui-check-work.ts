// D139 (e) for ./apad uicheck, also alone (`bun tools/ui-check-work.ts [--shots DIR]`, ~40 s): the Work page as its user
// sees it, against a real server with real git and sessions whose hooks said what they do:
//  ways in: the project's row and its dialog; Back and Escape
//  full:    what waits on top with its one tap to the session, then Planned, In progress, Done, each card in one place
//  plans:   the whole list, the user's own wishes first; Back returns to the board, not out of the page
//  small:   saved changes and a session only; nothing at all; parts that cannot be read; a project that is gone
//  long:    40 tasks with long titles: nothing wider than a phone of 360 px
//  live:    a session that changes shows without a reload, the focus stays; no request while nothing happens
//  gone:    loading, and an APAD that stopped answering: since when the page is old
import "./help";
import { NO_AGENTS, testGit } from "./suite";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { startTestServer } from "./test-server";
import type { launchBrowser, Page } from "./ui-shot";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify, H = 3600e3;
const SIZES: [string, number, number, boolean][] = [["desktop", 1280, 800, false], ["phone", 390, 844, true], ["phone360", 360, 780, true]];

/** Sample projects that look like a person's own; the tour shows the same. `git`: commits with their age in hours. */
export function workProjects(root: string) {
  const G = (d: string, at: number, ...a: string[]) => { const t = `${Math.round(at / 1000)} +0000`, r = testGit(a, { cwd: d, env: { ...process.env, GIT_AUTHOR_NAME: "Sample User", GIT_AUTHOR_EMAIL: "sample@example.invalid", GIT_COMMITTER_NAME: "Sample User", GIT_COMMITTER_EMAIL: "sample@example.invalid", GIT_AUTHOR_DATE: t, GIT_COMMITTER_DATE: t } }); if (r.code !== 0) throw new Error(`git ${a[0]}: ${r.err}`); };
  const put = (n: string, rel: string, text: string) => { const f = join(root, n, ...rel.split("/")); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
  const day = (ago: number) => { const d = new Date(Date.now() - ago * 24 * H); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const task = (n: string, id: string, title: string, state: string, goal: string, more = "") => put(n, `agent/tasks/${id}.md`, `# Task: ${title}\nGoal: ${goal}\nState: ${state}\n${more}`);
  const history = (n: string, commits: [string, number][]) => { const d = join(root, n); mkdirSync(d, { recursive: true }); G(d, Date.now(), "init", "-q", "-b", "main"); G(d, Date.now(), "config", "user.name", "Sample User"); G(d, Date.now(), "config", "user.email", "sample@example.invalid"); for (const [subject, ago] of commits) { G(d, Date.now() - ago * H, "add", "-A"); G(d, Date.now() - ago * H, "commit", "-q", "--allow-empty", "-m", subject); } };
  // a project with everything
  const N = "garden-planner";
  task(N, "watering-reminders", "Reminders for watering", "building", "nobody forgets a bed on a hot day", `Log:\n- ${day(1)} plan agreed\n- ${day(0)} the list of beds is ready\n`);
  task(N, "print-the-plan", "Print the plan of the garden on one page", "in review", "the plan can hang in the shed", `Log:\n- ${day(3)} begun\n`);
  task(N, "frost-warning", "Warn when frost is coming", "open", "tender plants come inside in time", `Needs you: choose where the weather comes from: your town, or the phone's place\nLog:\n- ${day(1)} two sources compared\n`);
  task(N, "plant-photos", "A photo for each plant", "open", "you recognise a plant that has no flowers yet");
  task(N, "harvest-days", "Days left until harvest", "done", "you see what is ripe next", `Log:\n- ${day(2)} finished\n`);
  task(N, "share-by-mail", "Send the plan by mail", "withdrawn", "neighbours see the plan", `Log:\n- ${day(6)} not needed: printing does it\n`);
  put(N, "agent/ideas/BACKLOG.md", ["# Ideas", "- [todo] [asked] Use it on the phone in the garden, also without a connection — the shed has no signal", "- [todo] [idea] Suggest which plants grow well side by side — fewer pests", "- [todo] [asked] Show last year's beds beside this year's — nothing is planted twice in the same place", "- [todo] [idea] Count the seeds that are left — you know what to buy", "- [done] [asked] Colours for each kind of plant", ""].join("\n"));
  history(N, [["feat: colours for each kind of plant", 120], ["fix: the list keeps its order after a change", 50], ["feat: each plant knows when it is ripe", 47], ["feat: a bed can be turned", 26], ["fix: rain counts as watering", 3]]);
  // saved changes only, nothing at all, a list and a task that cannot be read, 40 long ones, one that goes away
  put("recipes", "index.html", "<h1>Recipes</h1>\n"); history("recipes", [["first version", 200], ["search by ingredient", 28], ["fix: umlauts in the search", 5]]);
  mkdirSync(join(root, "new-idea"), { recursive: true });
  task("photos", "sort-by-day", "Sort the photos by day", "building", "a holiday is found again", `Log:\n- ${day(0)} begun\n`); put("photos", "agent/tasks/find-doubles.md", "a\0b"); put("photos", "agent/ideas/BACKLOG.md", `- [todo] x\n${"x".repeat(300 * 1024)}`);
  mkdirSync(join(root, "music", "agent"), { recursive: true }); mkdirSync(join(root, "..", "elsewhere"), { recursive: true }); symlinkSync(join(root, "..", "elsewhere"), join(root, "music", "agent", "tasks"), "junction");
  const LONG = ["Let every list keep its order, its filter and its place when somebody comes back to it from another device", "Eine-sehr-lange-zusammengesetzte-Aufgabenbezeichnung-ohne-ein-einziges-Leerzeichen-die-nicht-umbrechen-will", "Move the photos of all past years into folders by year, month and place, and say which ones exist twice"];
  for (let i = 1; i <= 40; i++) { const t = `${LONG[i % 3]} (${i})`; task("house-move", `task-${i}`, t, i % 3 === 0 ? "done" : "open", `${LONG[(i + 1) % 3]}`, i % 3 === 1 ? `Log:\n- ${day(i % 9)} begun\n` : i % 10 === 5 ? `Needs you: ${LONG[0]}\n` : ""); }
  put("old-shop", "readme.txt", "x"); put("tricks", "agent/tasks/html.md", "# Task: <img src=x onerror=\"window.__bad=1\"><b>bold</b>\nGoal: <script>window.__bad=1</script>\nState: building\nNeeds you: <img src=x onerror=\"window.__bad=1\">\n");
}

const PAGE = `(()=>{const q=(s,r=document)=>[...r.querySelectorAll(s)],w=document.getElementById('work'),t=(e)=>!e.getClientRects().length?'':e.innerText.replace(/\\s*\\n\\s*/g,' / ').trim();
  return JSON.stringify({open:w.open,title:t(document.getElementById('work-title')),line:q('.work-line',w).map(t)[0]||'',wait:q('.work-wait .work-card',w).map(t),cols:q('.work-cols > section',w).map((s)=>[t(s.querySelector('h4')),q('.work-card',s).map(t),q('.work-all',s).map(t)]),plans:q('.work-plans',w).map((s)=>[t(s.querySelector('h4')),q('li',s).map(t)]),notes:q('.work-notes li',w).map(t),err:t(document.getElementById('work-err')),off:t(document.getElementById('work-offline')),loading:!document.getElementById('work-loading').hidden,primary:q('.primary',w).filter((e)=>e.getClientRects().length).length})})()`;
type Seen = { open: boolean; title: string; line: string; wait: string[]; cols: [string, string[], string[]][]; plans: [string, string[]][]; notes: string[]; err: string; off: string; loading: boolean; primary: number };
/** What does not fit: wider than the screen, a text cut or beside its card, a control too small for a finger. */
const FIT = `(()=>{const w=document.getElementById('work'),s=document.getElementById('work-scroll'),bad=[];if(document.documentElement.scrollWidth>innerWidth||w.scrollWidth>w.clientWidth||s.scrollWidth>s.clientWidth)bad.push('wider: '+[s.scrollWidth,s.clientWidth]);
  for(const e of w.querySelectorAll('*')){const r=e.getBoundingClientRect();if(!r.width)continue;if(r.right>innerWidth+.5||r.left<-.5)bad.push('outside: '+e.tagName+' '+e.textContent.slice(0,40));if(e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).display!=='inline'&&e.clientWidth)bad.push('cut: '+(e.className||e.tagName)+' '+e.textContent.slice(0,40))}
  if(innerWidth<=720)for(const e of w.querySelectorAll('button')){const r=e.getBoundingClientRect();if(r.width&&(r.height<44||r.width<44))bad.push('small: '+e.textContent.slice(0,30)+' '+[r.width,r.height].map(Math.round))}
  return JSON.stringify([...new Set(bad)].slice(0,6))})()`;

export async function workPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "work"), home = join(S, "home"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts"), state = join(S, "state");
  for (const d of [home, root, join(state, "usage")]) mkdirSync(d, { recursive: true });
  workProjects(root);
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings\\n  --session-id"); process.exit(0); }\nconsole.log("Claude Code"); setInterval(() => {}, 1000);\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n- config_dir: ${home}\n`);
  writeFileSync(join(state, "remote-control-notice-seen"), "uicheck\n"); writeFileSync(join(home, ".claude.json"), J({ hasCompletedOnboarding: true }));
  let proc: Bun.Subprocess | null = null, p: Page | null = null;
  try {
    const srv = await startTestServer({ config: cfg, state, onProc: (x) => { proc = x; }, env: { ...process.env, HOME: home, APAD_TEST: "1", APAD_TEST_TURNS: "on", APAD_TEST_GH: "none", APAD_NO_FETCH: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    const make = async (name: string, label: string) => ((await (await fetch(`${srv.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, body: J({ path: join(root, name), label }) })).json()) as any).session.id as string;
    const turn = (id: string, m: object, ago = 0) => writeFileSync(join(state, "usage", `${id}.turn`), J({ ...m, at: Date.now() - ago }));
    const asks = await make("garden-planner", "sign-up page"), works = await make("garden-planner", "rain and watering"), plain = await make("garden-planner", ""), small = await make("recipes", "bigger pictures");
    turn(asks, { s: "ask", what: "question" }, 5 * 60e3); turn(works, { s: "work" }, 12 * 60e3); turn(plain, { s: "idle" }, 2 * H); turn(small, { s: "work" }, 3 * 60e3);
    const pg = p = await b.page(`${srv.base}/?token=${encodeURIComponent(srv.token)}`, `(()=>{const f=window.fetch;window.__asked=0;window.fetch=async(u,o)=>{if(String(u).startsWith('/api/work')){window.__asked++;if(window.__hold)await window.__hold}return f(u,o)}})()`);
    await pg.waitFor(`document.querySelectorAll('#projects li.proj').length===8&&document.querySelectorAll('#sessions .dot.turn-work').length===2&&document.querySelector('#sessions .turn-ask')`, 20000);
    const see = async () => JSON.parse(String(await pg.ev(PAGE))) as Seen, row = (n: string) => `[...document.querySelectorAll('#projects li.proj')].find((l)=>l.querySelector('.nm').textContent===${J(n)})`;
    const size = async (i: number) => { const [, w, h, phone] = SIZES[i]; await pg.viewport(w, h, phone ? 2 : 1, phone); await pg.waitFor(`innerWidth===${w}`, 5000); };
    // pressed as a person does: without that, Chrome closes dialogs opened one after the other with one Escape
    const press = (e: string) => pg.send("Runtime.evaluate", { expression: `${e}.click()`, userGesture: true });
    const close = () => pg.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();return 1})()`), ready = `document.getElementById('work').open&&(document.querySelector('#work-body').childElementCount>0||!document.getElementById('work-err').hidden)`;
    const open = async (n: string) => { await close(); await pg.ev(`${row(n)}.querySelector('.work-go').click(); 1`); await pg.waitFor(ready, 15000); return see(); };
    // the page at each size, a picture per screenful; what does not fit is returned
    const every = async (name: string) => { const bad: string[] = [];
      for (const [i, [z]] of SIZES.entries()) { await size(i); const l = JSON.parse(String(await pg.ev(FIT))) as string[]; if (l.length) bad.push(`${z}: ${l.join("; ")}`);
        const [all, one] = await pg.ev(`(()=>{const s=document.getElementById('work-scroll');s.scrollTop=0;return [s.scrollHeight,s.clientHeight]})()`) as number[], n = Math.min(4, Math.max(1, Math.ceil((all - one) / (one - 40)) + 1));
        for (let k = 0; k < n; k++) { await pg.ev(`document.getElementById('work-scroll').scrollTop=${k * (one - 40)}; 1`); await shot(pg, `${name}${n > 1 ? `-part${k + 1}` : ""}-${z}`); } }
      await size(0); return bad; };

    // ---- the ways in ----
    await shot(pg, "sidebar-entry-desktop");
    await pg.ev(`${row("garden-planner")}.querySelector('.item').click(); 1`); await pg.waitFor(`document.getElementById('launch').open`, 5000); await pg.waitFor(`!/loading/.test(document.getElementById('launch-convs').textContent)`, 5000); await shot(pg, "dialog-entry-desktop");
    for (const i of [1, 2]) { await size(i); await shot(pg, `dialog-entry-${SIZES[i][0]}`); await close(); await pg.ev(`document.body.classList.add('rail-open'); ${row("garden-planner")}.scrollIntoView({block:'center'}); 1`); await pg.waitFor(`document.getElementById('rail').getBoundingClientRect().left>=0`, 5000);
      const tight = await pg.ev(`JSON.stringify([...document.querySelectorAll('#projects li.proj')].flatMap((l)=>{const [a,b]=l.querySelectorAll(':scope > .act'),n=l.querySelector('.item'),R=(e)=>e.getBoundingClientRect();return R(a).height>=44&&R(a).width>=44&&R(n).right<=R(a).left+.5&&R(a).right<=R(b).left+.5&&R(b).right<=R(document.getElementById('rail')).right?[]:[l.textContent]}))`);
      await shot(pg, `sidebar-entry-${SIZES[i][0]}`); check(`Work: in the sidebar at ${SIZES[i][1]} px the entry stands between the project's name and +, large enough for a finger`, tight === "[]", String(tight)); await pg.ev(`document.body.classList.remove('rail-open'); ${row("garden-planner")}.querySelector('.item').click(); 1`); }
    await size(0); await pg.waitFor(`document.getElementById('launch').open`, 5000); await press(`document.getElementById('launch-work')`); const byDialog = await pg.waitFor(ready, 15000) && (await see()).title;
    await pg.key("Escape", { vk: 27 }); const backTo = await pg.waitFor(`!document.getElementById('work').open&&document.getElementById('launch').open`, 5000);
    const byRow = (await open("garden-planner")).title; await pg.click("#work-back"); const out = await pg.waitFor(`!document.querySelector('dialog[open]')`, 5000);
    check("Work: opens from the project's dialog and from its row; Escape and Back lead to where it was opened", byDialog === "Work in garden-planner" && backTo && byRow === byDialog && out, J([byDialog, backTo, byRow, out]));

    // ---- a full board ----
    const f = await open("garden-planner"), col = (s: Seen, n: string) => s.cols.find((c) => c[0] === n)?.[1] ?? [];
    check("Work: the first line is the server's sentence; what waits stands on top, the session first, each with what is needed", f.line === "2 tasks under way, Claude is working in 1 session, 2 wait for you." && f.wait.length === 2 && f.wait[0] === "sign-up page / Claude has a question for you · for 5 min / Open" && /^Warn when frost is coming \/ Choose where the weather comes from: your town, or the phone's place · noted yesterday$/.test(f.wait[1]), J([f.line, f.wait]));
    check("Work: the columns run Planned, In progress, Done; the user's own wishes come first; the button names the whole number", f.cols.map((c) => c[0]).join() === "Planned,In progress,Done" && col(f, "Planned").join("|") === "Use it on the phone in the garden, also without a connection|Show last year's beds beside this year's|A photo for each plant" && f.cols[0][2].join() === "All 5 planned", J(f.cols));
    check("Work: each card says since when, a commit and a finished task nothing more, one taken off the list that it was; what waits stands in one place only", col(f, "In progress")[0] === "rain and watering / Claude is working · for 12 min / Open" && col(f, "In progress").includes("Reminders for watering / In progress, steps not recorded · noted today") && col(f, "In progress").includes("Session / Open; Claude is not working · for 2 h / Open") && col(f, "Done")[0] === "Rain counts as watering / 3 h ago" && col(f, "Done").includes("Send the plan by mail / Taken off the list · 6 days ago") && !f.cols.some((c) => c[1].some((t) => /frost|sign-up page/.test(t))) && f.primary === 1, J(f.cols));
    const wide = await every("work-full"); check("Work, full: nothing cut, outside or too small for a finger at 1280, 390 and 360 px", !wide.length, J(wide));
    await size(1); const order = JSON.parse(String(await pg.ev(`JSON.stringify([...document.querySelectorAll('#work-body h4')].map((h)=>[h.textContent,Math.round(h.getBoundingClientRect().left),Math.round(h.getBoundingClientRect().top)]))`))) as [string, number, number][]; await size(0);
    check("Work: on a phone one list in the same order, what waits first", order.map((x) => x[0]).join() === "Waiting for you,Planned,In progress,Done" && new Set(order.map((x) => x[1])).size === 1 && order.every((x, i) => !i || x[2] > order[i - 1][2]), J(order));

    // ---- the whole list of plans ----
    await press(`document.querySelector('[data-wk=plans]')`); const all = await see(); const wideP = await every("work-planned");
    check("Work: the whole list has the user's own wishes first, then what is ready to start, then Claude's; each with what it brings", all.plans.map((x) => `${x[0]}:${x[1].length}`).join() === "You asked for:2,Ready to start:1,Suggested by Claude:2" && all.plans[0][1][0] === "Use it on the phone in the garden, also without a connection / The shed has no signal" && !all.cols.length && !wideP.length, J([all.plans, wideP]));
    await pg.key("Escape", { vk: 27 }); const again = await pg.waitFor(`document.getElementById('work').open&&document.querySelector('.work-cols')&&document.activeElement.dataset.wk==='plans'`, 5000);
    check("Work: from the list, Escape leads back to the board, to the button that opened it", again, J((await see()).cols.map((c) => c[0])));

    // ---- it follows what happens ----
    await pg.waitFor(`window.__asked>0`, 1000); await Bun.sleep(500); await pg.ev(`window.__asked=0;document.querySelector('[data-wk="col ${works}"]').focus();1`); await Bun.sleep(3000); const idle = await pg.ev(`window.__asked`);
    turn(works, { s: "done" }); const moved = await pg.waitFor(`/Claude has finished its answer/.test(document.getElementById('work-body').textContent)`, 15000), kept = await pg.ev(`document.activeElement.dataset.wk==='col ${works}'`);
    check("Work: a session that changes shows without a reload and the focus stays; while nothing happens nothing is asked", idle === 0 && moved && kept === true && (await see()).line === "2 tasks under way, 2 wait for you.", J([idle, moved, kept, (await see()).line]));
    turn(works, { s: "work" }, 12 * 60e3); await size(1); await pg.ev(`document.querySelector('.work-wait button').click(); 1`);
    const there = await pg.waitFor(`!document.querySelector('dialog[open]')&&/sign-up page/.test(document.getElementById('current').textContent)`, 8000); await size(0); check("Work: on a phone one tap on what waits opens that session", there, String(await pg.ev(`document.getElementById('current').textContent`)));

    // ---- small, empty, unreadable, gone, hostile ----
    const s = await open("recipes"), wS = await every("work-small"); check("Work: a project with saved changes and a session shows these two alone, no empty column, nothing to set up", s.line === "Claude is working in 1 session." && s.cols.map((c) => c[0]).join() === "In progress,Done" && /^Umlauts in the search \/ 5 h ago\|Search by ingredient \/ 28 h ago\|First version \/ 8 days ago$/.test(col(s, "Done").join("|")) && !s.wait.length && !s.notes.length && !wS.length, J([s, wS]));
    const e = await open("new-idea"), wE = await every("work-empty"); check("Work: a project with nothing at all says so in one line and shows nothing else", e.line === "Nothing here yet: what Claude plans, does and finishes in this project shows here." && !e.cols.length && !e.notes.length && !e.wait.length && !wE.length, J([e, wE]));
    const u = await open("photos"), wU = await every("work-partly-unreadable"); check("Work: a task and a list that cannot be read are a plain line each, the rest is there", col(u, "In progress").length === 1 && u.notes.join("|") === "Find doubles: This task could not be read: it is not a text file.|The list of plans: It is too large to show." && !wU.length, J([u, wU]));
    const m = await open("music"), wM = await every("work-unreadable"); check("Work: when nothing can be read the page says why", m.line === "Nothing can be shown here now." && m.notes.length === 1 && /link to another place/.test(m.notes[0]) && !m.cols.length && !wM.length, J([m, wM]));
    const h = await open("tricks"); check("Work: markup in a project's files stays text", /<img src=x/.test(h.wait[0] ?? "") && (await pg.ev(`!window.__bad&&!document.querySelector('#work-body img, #work-body script')`)) === true, J(h.wait));
    // gone while its row is still there: the question is held until the folder is away
    await close(); await pg.ev(`window.__hold=new Promise((r)=>{window.__go=r}); ${row("old-shop")}.querySelector('.work-go').click(); 1`); rmSync(join(root, "old-shop"), { recursive: true }); await pg.ev(`window.__go(); window.__hold=null; 1`); await pg.waitFor(ready, 15000); const g = await see(), wG = await every("work-error"); check("Work: a project that is gone: the reason and Try again, no board", /could not be read\. This folder is not one of the projects/.test(g.err) && /Try again$/.test(g.err) && !g.line && !g.loading && !wG.length, J([g, wG]));

    // ---- 40 long ones ----
    const l = await open("house-move"), wL = await every("work-40-tasks"), wait4 = l.wait.length; await pg.ev(`document.querySelector('[data-wk="more progress"]').click(); 1`); const more = await see(); await size(2); const wMore = JSON.parse(String(await pg.ev(FIT))); await size(0);
    await pg.ev(`document.querySelector('[data-wk=plans]').click(); 1`); const wPlans = await every("work-40-planned");
    check("Work: 40 tasks with long titles never scroll sideways, on the board, with every one shown and in the list of plans", !wL.length && !wMore.length && !wPlans.length && wait4 > 0, J([wL, wMore, wPlans, wait4]));
    check("Work: a long column starts with 8 and shows the rest on request", col(l, "In progress").length === 8 && l.cols[1][2][0] === `Show ${col(more, "In progress").length - 8} more` && more.cols[1][2][0] === "Show fewer", J([l.cols[1][2], col(more, "In progress").length]));

    // ---- loading, and an APAD that is gone ----
    await close(); await pg.ev(`window.__hold=new Promise((r)=>{window.__go=r}); ${row("garden-planner")}.querySelector('.work-go').click(); 1`); const wait = await see(); const wW = await every("work-loading"); await pg.ev(`window.__go(); window.__hold=null; 1`); const came = await pg.waitFor(`document.querySelector('.work-cols')&&document.getElementById('work-loading').hidden`, 10000);
    check("Work: it says that it loads, then shows the board", wait.loading && !wait.line && !wait.err && came && !wW.length, J([wait, came, wW]));
    (proc as unknown as Bun.Subprocess).kill("SIGKILL"); await (proc as unknown as Bun.Subprocess).exited; const lost = await pg.waitFor(`document.body.classList.contains('offline')`, 10000), old = await see(), wO = await every("work-server-gone");
    check("Work: when APAD stops answering the page says so once and since when it is old, the board stays", lost && /^APAD is not answering\. This is how it stood at \d{1,2}:\d\d( [AP]M)?\.$/.test(old.off) && !old.err && old.cols.length === 3 && !wO.length, J([lost, old.off, old.err, wO]));
    const lone = await open("recipes"); await every("work-server-gone-first"); check("Work: opened while APAD does not answer: the reason and Try again", /APAD is not answering/.test(lone.err) && !lone.off && !lone.loading, J(lone));
  } catch (e) { check("Work: the page checks ran to the end", false, String((e as Error).stack ?? e)); }
  finally { await p?.close?.(); if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uiwork-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try { await workPageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } }); }
  finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
