// "Fix it" for ./apad uicheck, also alone (`bun tools/ui-check-fix.ts [--git] [--shots DIR]`, ~60 s; --git: the second part only): the page's one button (`fixPart` in web/app.js)
// against a real server (server/fixes.ts) with the stand-in Claude Code, at 1280, 390 and 360 px, in the place that has it so far, a project's
// private notes: a press, a second one, "Start again" once the session has stopped, and which of several is opened; then the message of a session
// that could not be given it, with Copy. That one is staged: it takes a script of one's own as the command on Windows. No network.
// Then a project's git (`fixGitChecks`): one press in each place that tells of it, Project settings, the open session's menu, the dialog of the rules
// files and the page Rules; one button where three lines tell of one problem; a refused step; the line that goes once it is solved.
import "./help";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { notesFixture } from "./notes-fixture";
import { turnFile } from "../server/turnmark";
import { GIT_FIX, NOTES_FIX } from "../server/say";
import { pythonArgv } from "../server/os";
import { NO_AGENTS } from "./suite";
import { githubStandIn } from "./github-standin";
import { startTestServer } from "./test-server";
import { until } from "./wait";
import { measure } from "./ui-check-notes";
import { closeSmallMenu, connected, EVENTS_INIT, IN_REACH, menuButton, notesPlaced, openMenu, openMenuPage, openProjectSettings, panelAway, pressPage, projectKnown, ruleOf } from "./ui-panel";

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

const CAPTION = "APAD solves it in a new session. It asks you before anything could be lost.", ABOVE = "The button above is for this too.", SOLVED = "This is solved already.";

/** A project's git, in every place that tells of it. `garden`: a merge left over, seen by git's line, the private copy and the rules files · `shop`:
 *  newer code that can simply be brought here · `mu`: on no branch, which only a refused save says */
export async function fixGitChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "fix-git"), home = join(S, "home"), root = join(S, "projects"), state = join(S, "state"), GB = join(S, "github"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts");
  const PB = join(import.meta.dir, "..", "agentic-pipeline-playbook"), AGE = join(PB, "tests", "fixtures", "ages", "before-history"), bad: string[] = [];
  if (!existsSync(AGE) || !pythonArgv()) { check("Fix it, git: the playbook and Python 3 are there", false); return; }
  for (const d of [home, root, state, GB, join(S, "notes")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Sample User\n\temail = sample@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[merge]\n\tconflictstyle = merge\n");
  const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, ".gitconfig") };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "APAD_NO_FETCH", "APAD_PLAYBOOK_DIR", "PLAYBOOK_FAULT_DIR"]) delete env[k];
  const g = (d: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", d, ...a], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env, windowsHide: true } as any); return { ok: r.exitCode === 0, out: r.stdout!.toString().trim() }; };
  const today = new Date().toISOString().slice(0, 10), pb = PB.split("\\").join("/"), put = (d: string, f: string, t: string) => writeFileSync(join(d, f), t);
  const repo = (d: string) => { g(d, "init", "-q"); g(d, "add", "-A"); g(d, "commit", "-qm", "the project as it was"); return d; };
  /** a project with rules files of an older version and a change of the user's in one of them: its update waits */
  const ruled = (name: string) => { const d = join(root, name); cpSync(AGE, d, { recursive: true }); for (const f of (readdirSync(d, { recursive: true }) as string[]).map((f) => join(d, String(f)))) if (statSync(f).isFile()) writeFileSync(f, readFileSync(f, "utf8").split("{{PLAYBOOK}}").join(pb).split("{{TODAY}}").join(today)); put(d, "plan.txt", "one\n"); repo(d); put(d, "CLAUDE.md", `${readFileSync(join(d, "CLAUDE.md"), "utf8")}A line not committed yet.\n`); return d; };
  const garden = ruled("garden"), mu = ruled("mu"), shop = join(root, "shop"); mkdirSync(shop); put(shop, "plan.txt", "one\n"); repo(shop);
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings"); process.exit(0); }\nrequire("node:fs").writeFileSync(${J(join(S, "argv.json"))}, JSON.stringify([process.cwd(), ...a]));\nsetInterval(() => {}, 1000);\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- project_gate: new\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n## GitHub\n- artifact_copies: no\n- token: ${["fake", "fix", "page", "token", "0123456789"].join("-")}\n`);
  const gh = githubStandIn(), bare = (n: string) => join(GB, "sample-user", `${n}.git`); gh.setLogin("sample-user"); gh.onCreate((r) => { const d = bare(r.name); mkdirSync(d, { recursive: true }); g(d, "init", "-q", "--bare"); });
  /** another device sends a commit to the project's private copy */
  const other = (n: string, f: string, t: string) => { const w = join(S, `other-${n}`); if (!existsSync(w)) g(S, "clone", "-q", bare(n), w); g(w, "pull", "-q"); put(w, f, t); g(w, "add", "-A"); return g(w, "commit", "-qm", "from the other device").ok && g(w, "push", "-q", "origin", "HEAD:main").ok; };
  let proc: Bun.Subprocess | null = null, pg: Page | null = null;
  try {
    writeFileSync(join(S, "notes", "portal.json"), J({ v: 1, on: false, declined: true, projects: {}, results: {} })); writeFileSync(join(state, "remote-control-notice-seen"), "uicheck\n");
    const srv = await startTestServer({ config: cfg, state, onProc: (x) => { proc = x; }, env: { ...env, APAD_TEST: "1", APAD_TEST_GH: "none", APAD_TEST_GITHUB_API: gh.url, APAD_TEST_GITHUB_BASE: GB, APAD_TEST_BACKUP_MS: "300", APAD_TEST_TURNS: "on", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    const p = pg = await b.page(`${srv.base}/?token=${encodeURIComponent(srv.token)}`, EVENTS_INIT); await p.waitFor(`${menuButton} && !document.body.classList.contains('locked') && ${connected}`);
    const head = { authorization: `Bearer ${srv.token}`, origin: srv.base, "content-type": "application/json" }, call = async (m: string, u: string, body?: unknown) => (await (await fetch(srv.base + u, { method: m, headers: head, ...(body ? { body: J(body) } : {}) })).json()) as any;
    const list = async (at?: string) => ((await call("GET", "/api/sessions")).sessions as any[]).filter((s) => s.running && s.workTask === GIT_FIX && (!at || s.path === at));
    const says = (id: string, s: string) => writeFileSync(turnFile(join(state, "usage"), id), J({ s, at: Date.now() }));
    const size = async (w: number, h: number, mobile: boolean) => { await p.viewport(w, h, mobile ? 2 : 1, mobile); await p.waitFor(`innerWidth===${w}`); };
    const shut = `(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();return 1})()`, settings = async (n: string) => { await p.ev(shut); await p.ev(`${openProjectSettings(n)};1`); await p.waitFor(`document.getElementById('launch').open`); };
    /** the buttons of Fix it in there (* = the one filled), and what stands below them */
    const part = (id: string) => `[...document.querySelectorAll('#${id} .fix-part')].filter((e)=>e.checkVisibility()).map((e)=>[...e.querySelectorAll('button')].map((x)=>x.textContent+(getComputedStyle(x).backgroundColor===window.__lime?'*':'')).join('+')+'|'+(e.querySelector('.notes-act')||e).lastElementChild?.textContent).join(' // ')`;
    await p.ev(`(()=>{const e=document.createElement('i');e.style.background='var(--accent)';document.body.append(e);window.__lime=getComputedStyle(e).backgroundColor;e.remove();return 1})()`);
    const is = async (id: string, want: string, why: string) => { if (await p.waitFor(`(${part(id)})===${J(want)}`, 20000)) return true; bad.push(`${why}: wanted ${want}, there is ${await p.ev(part(id))}`); return false; };
    const press = (id: string, t: string) => p.ev(`(()=>{const e=[...document.querySelectorAll('#${id} .fix-part button')].find((x)=>x.checkVisibility()&&x.textContent===${J(t)});if(!e)return 0;e.focus();e.click();return 1})()`);
    const onScreen = (id: string) => until(async () => (await p.ev(`!document.querySelector('dialog[open]')`)) === true && ((await call("GET", "/api/sessions")).sessions as any[]).filter((s) => s.viewers > 0).map((s) => s.id).join() === id, 20000);
    const looks = async (id: string, name: string) => { for (const [s, w, h, mobile] of SIZES) { await size(w, h, mobile); if (id === "topnote") await p.waitFor(notesPlaced); await p.ev(`document.querySelector('#${id} .fix-part').scrollIntoView({block:'center'});1`); const m = String(await p.ev(measure(id))).split(" ; ").filter((x) => x && !/^words: git$/i.test(x) /* the line's own name */).join(" ; "); if (m) bad.push(`${name}, ${s}: ${m}`); await shot(p, `fix-git-${name}-${s}`); } await size(1280, 800, false); };
    /** APAD asks the project's server at most once a minute by itself: now */
    const look = (d: string) => call("GET", `/api/git?force=1&path=${encodeURIComponent(d)}`);
    const line = (id: string) => p.ev(`document.getElementById('${id}').innerText`), FIX = `Fix it*|${CAPTION}`;

    // ---- one problem that three lines tell of: one button ----
    await p.waitFor(projectKnown("garden"), 20000); await until(async () => !!(await call("GET", "/api/info")).safety?.login); await call("POST", "/api/safety", { answer: "yes", parts: ["backup"], account: "sample-user" }); const copied = await until(async () => [garden, shop, mu].every((d) => g(bare(d.split(/[\\/]/).pop()!), "rev-parse", "main").out === g(d, "rev-parse", "HEAD").out && g(d, "rev-parse", "@{u}").ok), 60000); if (!copied) throw new Error(`no private copies: ${J(await call("GET", `/api/backup?path=${encodeURIComponent(garden)}`))}`);
    const sent = other("garden", "plan.txt", "from there\n"); put(garden, "plan.txt", "from here\n"); g(garden, "commit", "-qm", "from here", "plan.txt"); await settings("garden"); await look(garden);
    const both = await p.waitFor(`/both have new commits/.test(document.getElementById('launch-gitstate').textContent)&&/waits/.test(document.getElementById('launch-copy').textContent)`, 40000);
    const one = await is("launch", FIX, "commits on both sides"), copyToo = await p.waitFor(`document.querySelector('#launch-copy .fix-at').textContent===${J(ABOVE)}`, 20000); await looks("launch", "settings-both");
    g(garden, "merge", "-q", "origin/main"); const left = existsSync(join(garden, ".git", "MERGE_HEAD")); await call("POST", "/api/project-update/check", { path: garden }); await settings("garden"); await look(garden);
    const merge = await p.waitFor(`/merge is in progress/i.test(document.getElementById('launch-gitstate').textContent)`, 40000), still = await is("launch", FIX, "a merge left over"), rulesToo = await p.waitFor(`document.querySelector('#launch-rules .fix-at').textContent===${J(ABOVE)}`, 20000), spoken = await p.ev(`document.querySelector('#launch .fix-part button').getAttribute('aria-label')`); await looks("launch", "settings-merge");
    check("Fix it, git: Project settings has one button for commits on both sides and for a merge left over, at git's own line; the private copy and the rules files, which tell of the same, point to it", copied && sent && both && one && copyToo && left && merge && still && rulesToo && spoken === "Fix it: the project's git history", J({ copied, sent, both, one, copyToo, left, merge, still, rulesToo, spoken, git: await line("launch-gitstate"), copy: await line("launch-copy"), rules: await line("launch-rules"), bad }));
    // ---- a press there, and the same session in each other place ----
    await press("launch", "Fix it"); await until(async () => (await list()).length === 1, 30000); const a = (await list())[0], shown = !!a && await onScreen(a.id); let argv: string[] = []; await until(() => { try { argv = JSON.parse(readFileSync(join(S, "argv.json"), "utf8")); return argv[0] === garden; } catch { return false; } });
    says(a.id, "work"); await settings("garden"); const works = await is("launch", `Open the session*|${OPEN}`, "at work"); await looks("launch", "settings-works"); says(a.id, "done"); const over = await is("launch", `Open the session*+Start again|${STOPPED}`, "stopped"); await looks("launch", "settings-stopped");
    await press("launch", "Open the session"); const back = await onScreen(a.id) && (await list()).length === 1;
    check("Fix it, git: a press in Project settings closes them and shows one session of that project, told of the merge; from then on the button opens it", shown && a.path === garden && argv.some((x) => /was begun here and is not finished/.test(x)) && works && over && back, J({ shown, at: a?.path, argv: argv.map((x) => x.slice(0, 160)), works, over, back, bad }));
    await p.ev(`${pressPage("Git")};1`); const note = await is("topnote", `Open the session*+Start again|${STOPPED}`, "the session's menu"); await p.ev(`${closeSmallMenu};1`); await looks("topnote", "menu"); await press("topnote", "Start again"); await until(async () => (await list()).length === 2, 30000);
    const c = (await list()).find((s) => s.id !== a.id), anew = !!c && await onScreen(c.id), gone = await p.waitFor(`!document.querySelector('#topnote .fix-part')`); says(c.id, "work");
    await p.ev(`(()=>{${shut};${openMenu};${openMenuPage("playbook")};return 1})()`); const way = await p.waitFor(`[...(${ruleOf("garden")}?.querySelectorAll('button')??[])].some((x)=>x.textContent==='Fix it…')`, 20000); await p.ev(`${ruleOf("garden")}.scrollIntoView({block:'center'});1`); await shot(p, "fix-git-rules-page-desktop"); await p.ev(`[...${ruleOf("garden")}.querySelectorAll('button')].find((x)=>x.textContent==='Fix it…').click();1`);
    const dlg = await is("rules", `Open the session*|${OPEN}`, "the rules files' dialog"); await looks("rules", "rules"); await press("rules", "Open the session"); const third = !!c && await onScreen(c.id) && (await list()).length === 2;
    check("Fix it, git: the open session's menu, Git, has the same button in its note, which goes with the press; so has the dialog of the rules files, which the page Rules leads to", note && anew && gone && way && dlg && third, J({ note, anew, gone, way, dlg, third, bad }));
    // ---- solved: the lines go by themselves ----
    await settings("garden"); await is("launch", `Open the session*|${OPEN}`, "before it is solved"); await p.ev(`document.querySelector('#launch .fix-part button').focus();1`); put(garden, "plan.txt", "from both\n"); g(garden, "add", "plan.txt"); const merged = g(garden, "commit", "-qm", "both").ok; says(c.id, "done"); writeFileSync(join(state, "usage", `${c.id}.done`), `${Date.now()}\n`); // as the hook marks the end of a turn
    const away = await p.waitFor(`!document.querySelector('#launch .fix-part')&&!/${ABOVE.slice(0, 16)}/.test(document.getElementById('launch').innerText)`, 40000), focus = await p.ev(`document.getElementById('launch').contains(document.activeElement)&&document.activeElement.tagName`); await shot(p, "fix-git-solved-desktop");
    check("Fix it, git: once the merge is done, the end of the session's turn takes the button and the words that point to it away, without a reload, and the focus stays in the dialog", merged && away && focus === "BUTTON", J({ merged, away, focus, git: await line("launch-gitstate"), copy: await line("launch-copy"), rules: await line("launch-rules") }));
    // ---- newer code that can simply be brought here: that button does it, also for the copy ----
    const sent2 = other("shop", "plan.txt", "two\n"); await settings("shop"); await look(shop); const newer = await p.waitFor(`!!document.querySelector('#launch-gitstate > .banner-act')&&/newer commit/.test(document.getElementById('launch-gitstate').textContent)`, 40000), start = await call("POST", "/api/backup", { path: shop, do: "start" }), copy2 = await p.waitFor(`/never had/.test(document.getElementById('launch-copy').textContent)&&document.querySelector('#launch-copy .fix-at').textContent===${J(ABOVE)}`, 20000), none = await p.ev(`document.querySelectorAll('#launch .fix-part').length===0`); await shot(p, "fix-git-newer-desktop");
    await p.ev(`document.querySelector('#launch-gitstate > .banner-act').click();1`); const here = await until(() => readFileSync(join(shop, "plan.txt"), "utf8") === "two\n", 20000), all2 = await p.waitFor(`/up to date/.test(document.getElementById('launch-copy').textContent)&&!document.querySelector('#launch-copy .fix-at').textContent`, 20000);
    check("Fix it, git: newer code that can simply be brought here has its own button and none of Fix it; the private copy, which waits for the same, points to it, and goes on once it is here", sent2 && newer && copy2 && none === true && here && all2, J({ sent2, newer, start, copy2, none, here, all2, git: await line("launch-gitstate"), copy: await line("launch-copy") }));
    // ---- a refused step names a problem that no line does ----
    g(mu, "checkout", "-q", "--detach"); await p.ev(`(()=>{${shut};${openMenu};${openMenuPage("playbook")};return 1})()`); await p.waitFor(`!!${ruleOf("mu")}?.querySelector('.rd-now')`, 20000); await p.ev(`${ruleOf("mu")}.querySelector('.rd-now').click();1`); await p.waitFor(`!document.getElementById('rules-go').hidden`, 20000); await p.ev(`document.getElementById('rules-go').click();1`);
    const refused = await is("rules", FIX, "a refused save") && await p.ev(`/on no branch/.test(document.getElementById('rules-err').textContent)&&getComputedStyle(document.getElementById('rules-go')).backgroundColor!==window.__lime`); await looks("rules", "refused");
    g(mu, "checkout", "-q", "main"); await press("rules", "Fix it"); const calm = await p.waitFor(`document.querySelector('#rules .fix-part')?.innerText===${J(SOLVED)}&&document.activeElement.dataset.k==='fix:said'`, 30000), nobody = !(await list(mu)).length; await shot(p, "fix-git-refused-solved-desktop"); await p.ev(`document.getElementById('rules').close();${ruleOf("mu")}.querySelector('.rd-now').click();1`); await p.waitFor(`!document.getElementById('rules-go').hidden`, 20000); const fresh = await p.ev(`![...document.querySelectorAll('#rules .fix-part')].some((e)=>e.checkVisibility())&&getComputedStyle(document.getElementById('rules-go')).backgroundColor===window.__lime`);
    g(mu, "checkout", "-q", "--detach"); await p.ev(`document.getElementById('rules-go').click();1`); await is("rules", FIX, "refused again"); g(mu, "checkout", "-q", "main");
    await p.ev(`[...document.querySelectorAll('#rules-fail button')].find((x)=>x.textContent==='Try again').click();1`); const saved = await until(() => g(mu, "log", "-3", "--format=%H", "--", "CLAUDE.md").out.split("\n").length > 1, 30000);
    check("Fix it, git: a save that APAD refuses has the button beside the reason; solved by the time of the press, nothing starts, the page says so in its place with the focus on it, and Try again saves; opened anew, the dialog says nothing of the earlier press", refused === true && calm && nobody && fresh === true && saved, J({ refused, calm, nobody, fresh, saved, bad }));
  } catch (e) { check("Fix it, git: ran to the end", false, `${(e as Error).stack ?? e}\n${bad.join("\n")}`); }
  finally { try { await pg?.close(); } catch {} if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } gh.stop(); }
  check("Fix it, git: at 1280, 390 and 360 px nothing is wider than the screen or over another control, every control is named and 44 px high on a phone, contrast 4.5:1, and one button is filled", !bad.length, bad.join("\n").slice(0, 3000));
}

// run on its own: bun tools/ui-check-fix.ts [--git] [--shots DIR]
if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  process.env.APAD_TEST = "1";
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uifix-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    const o = { b, tmp, check: (n: string, ok: boolean, d?: string) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p: Page, n: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } };
    if (!process.argv.includes("--git")) await fixPageChecks(o); await fixGitChecks(o);
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
