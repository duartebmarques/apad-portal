// D101 for ./apad uicheck: the Private notes page of the APAD menu, driven in the browser as a user does. notesPageChecks:
// every answer of /api/notes is staged (tools/ui-notes-states.ts; the selftest holds the staged states against the server).
// notesDevicesChecks: two real servers and the stand-in GitHub, nothing staged. No network.
//  hidden:  no entry in the menu while the server says `available: false` (or has no such route).
//  states:  each state at desktop and phone size, measured: nothing wider than the screen, no two controls over each
//           other, every control named, 44 px high on a phone, text contrast 4.5:1, the words (devices by their names,
//           no command, no developer word).
//  words:   the card's text for the notes, the status line, the summary of the folded list, the files not sent, word for word; no
//           project's name and no question before the list is opened.
//  sends:   changes that wait to be sent, and since when; one time for the last sync.
//  steps:   turn on with the card of "Keep my work safe" (D138), also signed in as another account than the one it named, and a
//           yes that waits; turn on for another account with the name clash, stop and sync again, devices, how
//           often, each trouble's buttons; the focus after each; what is folded open stays open; names that hold HTML stay text.
import "./help";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { LONG, otherAccount, project, safetyFor, stage, STATES, unstage, type NotesState } from "./ui-notes-states";
import { notesFixture, type Dev } from "./notes-fixture";
import { startTestServer } from "./test-server";
import { until } from "./wait";
import { showPanel, hidePanel, panelInView, panelAway, inProjects, menuButton, openMenu, openMenuPage } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify;
/** the card of "Keep my work safe" for the notes alone, word for word */
const CARD = (account: string) => `Turn on private notes?|Claude's working notes of all your projects, and a record of their tasks (titles, which steps ran, how each ended, and one line on why), the same on each computer where you turn this on. Steps recorded before your yes go along too, with their times and your devices' names. APAD keeps them in one private online folder (a "repository") named apad-private-notes, in your GitHub account ${account}. Only you and people you add can open it. You can switch it off later; what was sent stays until you delete it on GitHub.`;
export const OTHER = "With your yes, this goes to bea: the private notes of your projects and the record of their tasks. What is in ann is then no longer updated.";
const REPOS = "544 folders are projects of their own, so they are not part of these notes and are not sent. They stay on this computer; there is nothing to do.", SECRETS = "2 files look like they hold a password or key, so they are not sent; they stay on this computer. Take the password or key out of the note and it is sent.";

// the page's event socket, so a check can push a new state as the server does
const INIT = `(()=>{const W=window.WebSocket;window.WebSocket=class extends W{constructor(...a){super(...a);if(String(a[0]).includes('/ws/events'))window.__events=this}}})();`;
// what a user would trip over in the page on screen, as short sentences (none: "")
const measure = (id: string) => `(()=>{const phone=innerWidth<=720,bad=[],sec=document.getElementById('${id}'),vis=(e)=>e.checkVisibility()&&e.id!=='notes-say';
  const name=(e)=>(e.getAttribute('aria-label')||e.textContent||(e.labels&&e.labels[0]?e.labels[0].textContent:'')||'').trim();
  const all=[...sec.querySelectorAll('*')].filter(vis),wide=Math.max(document.documentElement.scrollWidth,...all.map((e)=>Math.ceil(e.getBoundingClientRect().right)));
  if(wide>innerWidth)bad.push('wider than the screen: '+wide);if(sec.scrollWidth>sec.clientWidth+1)bad.push('page part wider than its column');
  const pages=document.querySelector('#menu .m-pages');if(pages.scrollWidth>pages.clientWidth+1)bad.push('sideways scroll');
  const ctl=all.filter((e)=>e.matches('button,a,input,select,summary'));
  for(const c of ctl){const r=c.getBoundingClientRect();if(phone&&r.height<44)bad.push('low control '+Math.round(r.height)+': '+name(c));if(!name(c))bad.push('no name: '+c.outerHTML.slice(0,80));}
  for(let i=0;i<ctl.length;i++)for(let k=i+1;k<ctl.length;k++){const a=ctl[i].getBoundingClientRect(),b=ctl[k].getBoundingClientRect();if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)bad.push('over each other: '+name(ctl[i])+' / '+name(ctl[k]));}
  const rgb=(s)=>{const m=s.match(/[\\d.]+/g).map(Number);return [m[0],m[1],m[2],m.length>3?m[3]:1]},mix=(f,b)=>[0,1,2].map((i)=>f[i]*f[3]+b[i]*(1-f[3])).concat(1);
  const lum=(c)=>{const f=(v)=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)};return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])};
  const back=(e)=>{const l=[];for(let a=e;a;a=a.parentElement){const c=rgb(getComputedStyle(a).backgroundColor);if(c[3]>0){l.push(c);if(c[3]===1)break}}return l.reverse().reduce((b,c)=>mix(c,b),[7,11,18,1])};
  for(const e of all){if(![...e.childNodes].some((n)=>n.nodeType===3&&n.data.trim()))continue;const b=back(e),x=lum(mix(rgb(getComputedStyle(e).color),b)),y=lum(b),q=(Math.max(x,y)+.05)/(Math.min(x,y)+.05);if(q<4.5)bad.push('contrast '+q.toFixed(1)+': '+e.textContent.slice(0,40));}
  const words=sec.innerText+' '+[...sec.querySelectorAll('[aria-label]')].map((e)=>e.getAttribute('aria-label')).join(' ')+' '+document.getElementById('nav-notes').textContent;
  const w=/(this|your) (machine|phone|laptop)|your computer|\\\`|\\.\\/apad|\\b(git|gh|bun) [a-z]+ -|terminal|command|\\bgit\\b|\\baddress\\b|ignore list|agent\\/private|undefined|null|NaN|Invalid Date|\\[object/i.exec(words);if(w)bad.push('words: '+w[0]);
  return bad.join(' ; ')})()`, MEASURE = measure("notes-sec");

export async function notesPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "notes-page"), home = join(S, "home"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts");
  for (const d of [home, join(S, "state"), join(root, "website")]) mkdirSync(d, { recursive: true });
  writeFileSync(fake, `const a = process.argv.slice(2);\nif (a.includes("--version")) console.log("2.1.325 (Claude Code)"); else console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings");\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n`);
  const env: Record<string, string> = { ...process.env as any, APAD_TEST: "1", APAD_TEST_GH: "none", HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" };
  for (const k of ["CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
  let proc: Bun.Subprocess | null = null, p: Page | null = null, base = "", tok = "";
  try {
    const s = await startTestServer({ config: cfg, state: join(S, "state"), env, onProc: (x) => { proc = x; } }).catch((e) => e as Error);
    if (s instanceof Error) { check("private notes page: the test server started", false, s.message); return; }
    base = s.base; tok = s.token;
    const pg = p = await b.page(`${base}/?token=${encodeURIComponent(tok)}`, INIT);
    await pg.waitFor(`${menuButton} && !document.body.classList.contains('locked') && window.__events && window.__events.readyState === 1`);
    const js = async (x: string) => JSON.parse(String(await pg.ev(`JSON.stringify(${x})`)) || "null");
    const key = (k: string) => `[...document.querySelectorAll('#notes-body [data-k]')].find((e)=>e.dataset.k===${J(k)})`;
    const press = async (k: string) => { if (!(await pg.waitFor(`${key(k)} && ${key(k)}.getAttribute('aria-disabled') !== 'true'`))) return false; await pg.ev(`(()=>{const e=${key(k)};e.focus();e.click();return 1})()`); return true; };
    const focused = () => pg.ev(`(document.activeElement && document.activeElement.dataset.k) || (document.activeElement && document.activeElement.id) || ''`);
    const focusIs = (k: string) => pg.waitFor(`document.activeElement && document.activeElement.dataset.k === ${J(k)}`);
    const text = () => pg.ev(`document.getElementById('notes-body').innerText`).then(String);
    const posts = async (route: string) => ((await js(`window.__notes.calls.filter((c)=>c.post&&c.route===${J(route)}).map((c)=>c.body)`)) ?? []) as any[];
    const push = (st: NotesState) => pg.ev(`(()=>{window.__notes.state=${J(st)};window.__events.onmessage({data:${J(J({ type: "notes", notes: st }))}});return 1})()`);
    const open = async (st: NotesState, x: Parameters<typeof stage>[1] = {}) => {
      await pg.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();return 1})()`);
      await pg.ev(stage(st, x)); await pg.ev(`(()=>{${openMenu};return 1})()`);
      if (st.available) { await pg.waitFor(`!document.getElementById('nav-notes-go').hidden`); await pg.ev(`(()=>{document.getElementById('nav-notes-go').click();return 1})()`); }
      await pg.waitFor(`window.__notes.calls.length >= ${st.available ? 2 : 1}`); if (st.available) { await push(st); await pg.waitFor(`document.querySelector('#notes-body [data-k]')`); }
    };
    // the card of "Keep my work safe", as the dialog a later yes is
    const cardOpen = () => pg.waitFor(`document.getElementById('safe').open`), cardShut = () => pg.waitFor(`!document.getElementById('safe').open`), cardText = async () => String(await pg.ev(`document.getElementById('safe-title').textContent+'|'+document.getElementById('safe-text').textContent`)), notesOnly = (login = "ann", o: Parameters<typeof safetyFor>[1] = {}) => ({ safety: safetyFor(login, o) });
    const askYes = async () => { await pg.waitFor(`document.getElementById('ask').open`); const t = String(await pg.ev(`(document.getElementById('ask-title').textContent+' '+document.getElementById('ask-text').textContent)`)); await pg.click("#ask-yes"); return t; };

    // ---- hidden until the server offers it ----
    await pg.ev(`(()=>{${openMenu};return 1})()`); await pg.waitFor(`!document.getElementById('nav-notes-go').hidden`); // the server's own answer first
    await open(STATES.unavailable); await pg.waitFor(`document.getElementById('nav-notes-go').hidden`);
    const hid = await js(`[document.getElementById('nav-notes-go').getClientRects().length, document.getElementById('notes-sec').getClientRects().length]`);
    check("private notes page: no entry in the APAD menu while the server says it is not available", J(hid) === "[0,0]", J(hid));

    // ---- every state, both sizes, measured ----
    const CLASH = { status: 409, body: { error: "Pocket is already the name of another of your devices (Linux, last seen Dec 19).", sameAs: "bbbbbbbbbbbb" } }, DESK2 = (st: NotesState) => ({ ...CLASH, body: { ...CLASH.body, error: CLASH.body.error.replace("Pocket", "Desk") }, state: { ...st, suggest: "Desk 2" } });
    const loadFails = async () => { await open(STATES.on); await pg.ev(`(()=>{window.__notes.fail=true;document.getElementById('nav-notes-go').click();return 1})()`); await pg.waitFor(`!document.getElementById('notes-err').hidden`); };
    const card: string[] = [];
    const steps: Record<string, () => Promise<unknown>> = {
      "turn-on": async () => { await open(STATES.off, notesOnly()); await press("on"); await cardOpen(); card.push(String(await pg.ev(measure("safe")))); },
      "row-open": async () => { await open(STATES.left); await press("list"); await press("row:/sample/website"); await press("left:/sample/website:secret"); await press("left:/sample/website:repository"); },
      "leftout-open": async () => { await open(STATES.leftout); await press("list"); await press("row:/sample/website"); await press("left:/sample/website:listed"); await press("left:/sample/website:link"); },
      "held-open": async () => { await open(STATES.held); await press("list"); await press("row:/sample/website"); await pg.waitFor(key("left:/sample/website:big")); },
      "record-open": async () => { await open(STATES.record); await press("list"); },
      "out-open": async () => { await open(STATES.on); await press("list"); await press("row:/sample/notes-app"); await pg.waitFor(key("again:/sample/notes-app")); },
      "many-open": async () => { await open(STATES.many); await press("list"); await press(`row:/sample/${LONG}`); await pg.waitFor(key(`stop:/sample/${LONG}`)); },
      "account-clash": async () => { await open(STATES.account, { on: { on: DESK2(STATES.account) } }); await press("on-other"); await pg.waitFor(key("same")); },
      moved: async () => { await open({ ...STATES.off, want: true, account: "bea", why: "x" }); const v = safetyFor("bea").safety; await pg.ev(`window.apad.withInfo({safety:${J({ ...v, ask: ["notes"], parts: { ...v.parts, backup: { on: false, answered: true }, pages: { on: false, answered: true }, notes: { on: false, wants: true, answered: true, again: "ann" } } })}});window.__events.onmessage({data:${J(J({ type: "notes", notes: { ...STATES.off, want: true, account: "bea", why: "y" } }))}});1`); await pg.waitFor(`/Go back to ann/.test(document.getElementById('notes-body').innerText)`); },
      "cannot-open": async () => { await open(STATES.cannot); await press("list"); }, "load-error": loadFails,
      devices: async () => { await open(STATES.twins); await press("devices"); await press("rename"); await focusIs("newname"); },
    };
    const bad: string[] = [], said: Record<string, string> = {};
    for (const [size, w, h, dpr, mobile] of [["desktop", 1280, 800, 1, false], ["phone", 390, 844, 2, true]] as [string, number, number, number, boolean][]) {
      await pg.viewport(w, h, dpr, mobile); await pg.waitFor(`innerWidth === ${w}`);
      for (const [n, st] of Object.entries(STATES)) if (st.available) steps[n] ??= () => open(st);
      for (const [n, go] of Object.entries(steps)) { await go(); said[n] = await text(); const m = String(await pg.ev(MEASURE)); if (n === "moved") await pg.ev(`window.apad.withInfo({safety:${J(safetyFor("ann").safety)}}); 1`); if (m) bad.push(`${n}-${size}: ${m}`); if (["account", "many", "row-open", "left", "leftout", "leftout-open", "held", "held-open", "cannot-open", "on", "record-open"].includes(n)) await shot(pg, `notes-${n}-${size}`); }
    }
    check(`private notes page: ${Object.keys(steps).length} states at desktop and phone size: never wider than the screen, no control over another, each named and 44 px high on a phone, contrast 4.5:1, devices by their names, no command in a text; the same for the card that turns them on`, bad.length === 0 && card.length === 2 && !card.join(""), [...bad, ...card].join("\n").slice(0, 3000));
    const has: [string, RegExp][] = [["record-open", /website\s+the record of its tasks · sent /], ["wants", /Your yes is kept\. Private notes start by themselves once APAD has your GitHub sign-in\.\s+Sign in to GitHub…/], ["starting", /Your yes is kept\. APAD is turning private notes on\./], ["stuck", /is public now\.\s+Nothing is being sent\. Notes already in it can be read by anyone until you make it private again\.[^]*Open the repository on GitHub\s+Check again/], ["failed", /A step on this computer \(Desk\) failed: error: unable to write new index file\.\s+Your yes is kept, and APAD tries again by itself at about \d[^.]*\.\s+Try again/], ["moved", /Your GitHub account changed from ann to bea\. Nothing is sent to bea without your yes, and what is in ann stays there\.\s+With your yes, this goes to bea: the private notes of your projects and the record of their tasks\. What is in ann is then no longer updated\.\s+Keep private notes in bea\s+Go back to ann/], ["empty", /No project has notes yet\.\s+There is nothing to do: when a Claude session writes a first private note in a project, it syncs by itself\./], ["offline", /Changes wait on this computer \(Desk\) and are sent when GitHub answers again/], ["public", /choose Private[^]*Projects \(3\)/], ["right", /Sign in to GitHub again in Sign-in & secrets; for a saved token, choose Use the sign-in instead there/], ["gone", /old name back/],
      ["account", /Your GitHub account changed from ann to bea\. Private notes are not sent to bea without your yes, and what is in ann stays there\.[^]*Keep private notes in bea[^]*Go back to ann[^]*Check again/], ["account-clash", /To keep private notes in bea, this computer needs another name\.\s+Desk is already the name of another[^]*This computer will be called Desk 2\. You can change that\.[^]*Keep private notes in bea\s+It is the same computer, set up again\s+Cancel/],
      ["row-open", /website\s+2 notes · sent [^]*2 files are not sent[^]*old-tools[^]*only on this computer: the project has no online repository; once it has one, its notes sync/], ["leftout-open", /website\s+2 notes · sent [^]* · 4 files are left out · 1 link is left out[^]*4 files are left out because this project's notes are set to[^]*Another device has added, changed or deleted something there \("drafts\/plan\.md"\)\. Nothing is lost[^]*1 link \(a pointer to a file or folder somewhere else\) is not part of the notes[^]*archive/],
      ["held-open", /2 notes · Nothing of this project syncs for now, in either direction\.[^]*Rename it here, or move it out of the notes, and the next sync goes on\.\s*· 1 file is not sent[^]*1 file is larger than 1 MB, so it is not sent[^]*6 notes · The last sync of this project did not work\. Nothing is lost[^]*The message was: error: unable to write file log\.md/], ["out-open", /stopped on this computer \(Desk\)[^]*Sync again/], ["devices", /Your devices \(3\)[^]*Desk \(this computer\)[^]*Two of your devices have the same name\.\s*$/m],
      ["cannot-open", /Not syncing \(2\)[^]*shared-notes\s+2 notes · only on this computer: its notes folder is not an ordinary folder; with a real folder in its place, its notes sync[^]*open-notes\s+2 notes · not sent: these notes would become part of the project itself; a Claude session in this project can change that/i]];
    const lost = has.filter(([n, r]) => !r.test(said[n] ?? "")).map(([n]) => `${n}: ${(said[n] ?? "").replace(/\s+/g, " ").slice(0, 300)}`);
    check("private notes page: each state says what it is and what to do", lost.length === 0, lost.join("\n"));
    await pg.viewport(1280, 800, 1, false); await pg.waitFor(`innerWidth === 1280`);

    // ---- a state, not a list of things to do ----
    const line = () => pg.ev(`[...document.querySelectorAll('.notes-stands p')].filter((e)=>!e.querySelector('small')).map((e)=>e.textContent.replace(/in sync, [^]+/,'in sync, WHEN')).join('|')`).then(String), menu = () => pg.ev(`document.getElementById('nav-notes').textContent`).then(String), hue = () => pg.ev(`document.getElementById('nav-notes').className.replace('notes-','')`).then(String), sum = () => pg.ev(`(${key("list")}||{textContent:''}).textContent`).then(String);
    const two = STATES.left.projects[0], one = { ...two, left: [{ kind: "big", count: 1, fix: true, text: "1 file is larger than 1 MB.", names: ["big.md"] }] }, onlyRepos = { ...two, left: two.left.filter((g: any) => !g.fix) };
    const SAFE = "2 projects in sync, WHEN", ONE = "1 project in sync, WHEN", OUT1 = `${SAFE}|1 not syncing on this computer`, HALT = "stopped for now", stands: [string, NotesState, string, string, string][] = [
      ["off", STATES.offagain, "", "off", ""], ["a yes waits for the sign-in", STATES.wants, "", "waiting for your GitHub sign-in", ""], ["a yes at work", STATES.starting, "", "starting", ""], ["a yes that cannot go through", STATES.stuck, "", "needs you", ""], ["a yes that APAD tries again", STATES.failed, "", "trying again", ""], ["on", STATES.on, OUT1, "on", "Projects (3)"], ["all in sync", { ...STATES.on, projects: STATES.on.projects.slice(0, 2) }, SAFE, "on", "Projects (2)"], ["cannot", STATES.cannot, `${SAFE}|2 not syncing on this computer`, "on", "Projects (4)"],
      ["all wait", { ...STATES.on, projects: STATES.offline.projects.slice(0, 1) }, `1 project is still waiting to sync`, "1 project waiting to sync", "Projects (1)"], ["stopped, asked again", { ...STATES.public, running: true }, "", HALT, `Projects (3)`], ["empty", STATES.empty, "", "on", ""], ["waiting", STATES.waiting, `${SAFE}|1 is still waiting to sync|1 not syncing on this computer`, "1 project waiting to sync", "Projects (4)"],
      ["two wait", { ...STATES.on, projects: [STATES.waiting.projects[0], STATES.offline.projects[0], STATES.on.projects[1]] }, `${ONE}|2 are still waiting to sync`, "2 projects waiting to sync", "Projects (3)"],
      ["none syncs", { ...STATES.on, projects: STATES.on.projects.filter((p: any) => p.group === "out") }, "1 project not syncing on this computer", "on", "Projects (1)"], ["syncing", { ...STATES.on, running: true }, "Syncing…", "on", "Projects (3)"],
      ["left", STATES.left, `3 projects in sync, WHEN|1 not syncing on this computer|2 files are not sent|Some other files or folders are left out`, "2 files not sent", "Projects (4)"], ["one left", { ...STATES.on, projects: [one] }, `${ONE}|1 file is not sent`, "1 file not sent", "Projects (1)"], ["only repositories", { ...STATES.on, projects: [onlyRepos] }, `${ONE}|Some files or folders are left out`, "on", "Projects (1)"],
      ["left out", STATES.leftout, `3 projects in sync, WHEN|Some files or folders are left out`, "on", "Projects (3)"], ["held", STATES.held, `${ONE}|2 are still waiting to sync|1 file is not sent`, "1 file not sent", "Projects (3)"],
      ["many", STATES.many, "12 projects in sync, WHEN|2 not syncing on this computer", "on", "Projects (14)"], ["offline", STATES.offline, "", "waiting for GitHub", "Projects (2)"], ...["account", "public", "right", "signin", "gone", "taken", "git"].map((k): [string, NotesState, string, string, string] => [k, (STATES as any)[k], "", k === "account" ? "on hold" : HALT, `Projects (3)`])];
    const off: string[] = [];
    for (const [n, st, l, m, z] of stands) { await open(st); const got = [st.on ? await line() : "", await menu(), await sum()]; const c = await hue(), want = ({ off: "", on: "", starting: "", "waiting for GitHub": "", "1 project waiting to sync": "", "2 projects waiting to sync": "", "stopped for now": "bad", "needs you": "bad" } as Record<string, string>)[m] ?? "warn"; if (J(got) !== J([l, m, z]) || c !== want) off.push(`${n}: ${J(got)} ${c}`); }
    check("private notes page: one line says how many projects are in sync and when, and what differs stands on a line of its own, true in each state; the menu says off, on, how many files are not sent, how many projects wait, waiting for GitHub or stopped for now; the folded list says how many projects there are, no more", !off.length, off.join("\n"));
    // what is not sent stands in amber and opens the list at its project; a row that waits says why, where APAD knows it
    const goTo = (k: string) => pg.ev(`${key(k)}.click(); 1`), openRow = () => pg.ev(`(()=>{const r=document.querySelector('#notes-body .notes-row[aria-expanded=true]');return r&&r.getClientRects().length&&document.activeElement===r?r.querySelector('.notes-n').textContent:''})()`).then(String), why: string[] = [];
    await open(STATES.left); const amber = await pg.ev(`getComputedStyle(${key("left")}).color==='rgb(255, 184, 77)'&&getComputedStyle(${key("left-other")}).color!=='rgb(255, 184, 77)'`); await goTo("left"); why.push(await openRow()); await shot(pg, "notes-left-opened");
    const wait1 = (o: object, p: object = {}) => ({ ...STATES.on, projects: [project("website", { state: "waiting", text: "waiting to be sent", ...p })], ...o }), rowOf = async (st: NotesState) => { await open(st); await pg.ev(`(()=>{const d=${key("list")}.parentElement;d.open=true;return 1})()`); return String(await pg.ev(`document.querySelector('#notes-body .notes-row .notes-meta').textContent`)).replace(/^.*?(?=waiting)/, "").replace(/since .*?:(?= [a-z])/, "since WHEN:"); };
    await open(wait1({})); await goTo("waits"); why.push(await openRow());
    why.push(await rowOf(wait1({})), await rowOf(wait1({ every: 0 })), await rowOf(wait1({}, { waits: new Date(Date.now() - 9 * 60e3).toISOString() })), await rowOf(wait1({ trouble: STATES.offline.trouble })));
    check("private notes page: what is not sent stands in amber; it and what waits open the list at the project they are about; a row that waits says why", amber === true && J(why) === J(["website", "website", "waiting: the next sync sends it", "waiting: Sync now sends it", "waiting since WHEN: the next sync sends it", "waiting: GitHub cannot be reached"]), J([amber, why]));
    // a change that waits is said, with since when, also while GitHub cannot be reached; one time for the last sync, the newest
    const T0 = Date.now(), ago = (min: number) => new Date(T0 - min * 60e3).toISOString(), when = (x: string) => pg.ev(`(()=>{const d=new Date(${J(x)}),n=new Date(),t={hour:'numeric',minute:'2-digit'};return d.toDateString()===n.toDateString()?'today '+d.toLocaleTimeString(undefined,t):d.toLocaleString(undefined,{month:'short',day:'numeric',...t})})()`).then(String), unsent = (name: string, min: number) => project(name, { state: "waiting", text: "waiting to be sent", waits: ago(min) }), synced = STATES.on.projects.slice(0, 2);
    const sends: Record<string, [NotesState, string]> = { "sends": [{ ...STATES.on, projects: [unsent("website", 7), ...synced] }, `${SAFE}|1 has changes waiting to be sent, since ${await when(ago(7))}.`], "sends-alone": [{ ...STATES.on, projects: [unsent("website", 7)] }, `1 project has changes waiting to be sent, since ${await when(ago(7))}.`], "sends-two": [{ ...STATES.on, projects: [unsent("website", 7), unsent("apad", 95), STATES.offline.projects[0]] }, `2 projects have changes waiting to be sent, the oldest since ${await when(ago(95))}.|1 is still waiting to sync`],
      "sends-offline": [{ ...STATES.offline, projects: [unsent("website", 7), ...synced] }, `1 project has changes waiting to be sent, since ${await when(ago(7))}.`] }, unsaid: string[] = [];
    for (const [n, [st, want]] of Object.entries(sends)) { await open(st); const l = await line(), all = await text(); if (l !== want || /the same here and on GitHub/.test(all) || /GitHub cannot be reached\./.test(all) !== (n === "sends-offline")) unsaid.push(`${n}: ${l}`);
      for (const [size, w, h, mobile] of [["desktop", 1280, 800, false], ["phone", 390, 844, true], ["phone360", 360, 780, true]] as const) { await pg.viewport(w, h, mobile ? 2 : 1, mobile); await pg.waitFor(`innerWidth===${w}`); const m = String(await pg.ev(MEASURE)); if (m) unsaid.push(`${n}, ${size}: ${m}`); await shot(pg, `notes-${n}-${size}`); } await pg.viewport(1280, 800, 1, false); await pg.waitFor(`innerWidth===1280`); }
    check("private notes page: while changes wait to be sent the page never says that all is the same: it says that they wait and since when, without a press, also beside “GitHub cannot be reached”", !unsaid.length, unsaid.join("\n"));
    const last = async (st: NotesState) => { await open(st); return [...(await text()).matchAll(/(?:Last sync: |in sync, )([^\n]*)/g)].map((m) => m[1]); }, newer = await last({ ...STATES.on, last: ago(200), projects: [{ ...synced[0], sent: ago(90), received: ago(130) }, synced[1]].map((p) => ({ ...p, ...(p === synced[1] ? { sent: ago(300), received: ago(300) } : {}) })) }), older = await last({ ...STATES.on, last: ago(30), projects: [{ ...synced[0], sent: ago(90), received: ago(130) }] });
    check("private notes page: one time for the last sync, the newest: that of one project where it is newer", J([newer, older]) === J([[await when(ago(90))], [await when(ago(30))]]), J([newer, older]));
    await open(STATES.empty); const once = (await text()).split("No project has notes yet.").length - 1, lead = String(await pg.ev(`document.querySelector('#notes-body .m-lead').textContent`));
    check("private notes page: with no notes yet the page says so once; its first line says what private notes are", once === 1 && lead === "Each project's working notes, what Claude remembers about it (unless you left that out), and the record of its tasks (task titles, which steps ran, how each ended and why), the same on all your devices. They never become part of the project itself.", J({ once, lead }));
    // what is offered in each state: the main button, Sync now, how often, the link to the repository
    const offers: Record<string, string> = {}, colours = () => js(`(()=>{const l=[...document.querySelectorAll('#notes-body li')].filter((e)=>/shared-notes|open-notes/.test(e.textContent));return [l.length,l.some((e)=>e.querySelector('.notes-warn, .notes-bad, button')),!!document.querySelector('#notes-body .art-note')]})()`);
    for (const [n, st] of [...Object.entries(STATES).filter(([, x]) => x.available && x.on), ["syncing", { ...STATES.on, running: true }]] as [string, NotesState][]) { await open(st); offers[n] = String(await pg.ev(`(()=>{const B=[...document.querySelectorAll('#notes-body button, #notes-body a')].filter((e)=>e.checkVisibility()),s=B.find((e)=>e.dataset.k==='sync');return [B.filter((e)=>e.classList.contains('primary')).map((e)=>e.textContent).join(','),s?'sync':'',document.getElementById('notes-every')?'every':'',document.querySelector('.notes-end a')?'link':''].join('|')})()`)); }
    const fine = "|sync|every|link", want_: Record<string, string> = { offline: "||every|link", syncing: "||every|link", account: "Keep private notes in bea|||", public: "Open the repository on GitHub|||", taken: "Open the repository on GitHub|||", gone: "Check again|||", right: "Open Sign-in & secrets|||link", signin: "Open Sign-in & secrets|||link", git: "Open Health|||link" }, not = Object.entries(offers).filter(([n, x]) => x !== (want_[n] ?? fine)).map(([n, x]) => `${n}: ${x}`);
    check("private notes page: Sync now is a plain button, not there while a round runs; a trouble that stops everything hides how often; the link to the repository is not beside a box about a public, foreign, missing or other account's repository; no main button where nothing is to be done", !not.length, not.join("\n"));
    await open(STATES.cannot); await press("list"); await pg.waitFor(`${key("list")}.parentNode.open`); const calm = await colours();
    check("private notes page: projects that cannot sync give their reason, with no warning colour and nothing to press", J(calm) === J([2, false, false]), J(calm));
    await open(STATES.many); const closed = await text(), names = STATES.many.projects.map((p: any) => p.name), shut = await pg.ev(`!${key("list")}.parentNode.open && !document.querySelector('#notes-body details[open]')`), buttons = await js(`[...document.querySelectorAll('#notes-body button')].filter((e)=>e.checkVisibility()).map((e)=>e.textContent)`);
    check("private notes page: with 14 projects there is no question and no project's name until the list is opened; the buttons are Sync now and Turn off", shut === true && !names.some((n: string) => closed.split(/\s+/).includes(n)) && !/\?|needs? you|answer/i.test(closed) && J(buttons) === J(["2 not syncing on this computer", "Sync now", "Turn off private notes"]), J({ shut, buttons, closed }));
    await press("out"); const led = await pg.waitFor(`${key("list")}.parentNode.open && document.activeElement.dataset.k==='list-out' && /^Not syncing/.test(document.activeElement.textContent) && (()=>{const r=document.activeElement.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()`, 5000);
    check("private notes page: the line of those that do not sync opens them: the list unfolds and stands at \"Not syncing\"", led, String(await pg.ev(`document.activeElement.outerHTML`)).slice(0, 200)); await open(STATES.many);
    await press("list"); await pg.waitFor(`${key("list")}.parentNode.open && ${key("row:/sample/apad")}`); const opened = await text(); await push({ ...STATES.many, last: new Date().toISOString() }); const held = await js(`[${key("list")}.parentNode.open, document.activeElement.dataset.k]`);
    check("private notes page: opened, the list has every project and a search field, and stays open with the focus over a new state", names.every((n: string) => opened.includes(n)) && /Syncing \(12\)[^]*Not syncing \(2\)/i.test(opened) && J(held) === J([true, "list"]) && !!(await pg.ev(`!!${key("find")}`)), J({ held, opened: opened.slice(0, 900) }));

    // ---- files not sent: one folded line per reason ----
    await open(STATES.left); await press("list"); const rowLine = String(await pg.ev(`${key("row:/sample/website")}.textContent`)); const standsOut = String(await pg.ev(`[...${key("row:/sample/website")}.querySelectorAll('.notes-warn')].map((e)=>e.textContent).join('|')`)); await press("row:/sample/website"); await pg.waitFor(key("left:/sample/website:repository"));
    const lines = await js(`[...document.querySelectorAll('.notes-left details')].map((d)=>[d.open,d.querySelector('summary').textContent,d.className])`), hidden = await text();
    await press("left:/sample/website:repository"); await press("left:/sample/website:secret"); await pg.waitFor(`document.querySelectorAll('.notes-left details[open]').length === 2`); await push({ ...STATES.left, last: new Date().toISOString() });
    const inside = await js(`[...document.querySelectorAll('.notes-left details')].map((d)=>[d.open,d.querySelector('p').innerText])`), at = await focused();
    check("private notes page: 546 files not sent are two folded lines, one per reason; the closed row names both kinds, only the two files a user can put right stand out; opened, at most three names and how many more; open lines stay open over a new state", /2 files are not sent/.test(rowLine) && /544 folders are left out/.test(rowLine) && standsOut === "2 files are not sent"
      && J(lines) === J([[false, SECRETS, "notes-fix"], [false, REPOS, ""]]) && !/keys\.md|tools\/a/.test(hidden) && J(inside) === J([[true, "keys.md, line 4 and setup/router.md, line 12"], [true, "tools/a, tools/b, tools/c and 541 more"]]) && at === "left:/sample/website:secret", J({ rowLine, standsOut, lines, inside, at }));
    await open({ ...STATES.on, projects: [onlyRepos] }); await press("list"); const quiet = String(await pg.ev(`${key("row:/sample/website")}.textContent`)), loud = await pg.ev(`${key("row:/sample/website")}.querySelectorAll('.notes-warn').length`);
    check("private notes page: folders that are repositories of their own are named in the closed row, never as a warning", /544 folders are left out/.test(quiet) && !/not sent/.test(quiet) && loud === 0, J({ quiet, loud }));
    await open({ ...STATES.leftout, projects: [{ ...STATES.leftout.projects[0], left: STATES.leftout.projects[0].left.map((g: any) => ({ ...g, count: 1 })) }] }); await press("list"); const few = String(await pg.ev(`${key("row:/sample/website")}.textContent`));
    check("private notes page: a closed row names a file that is left out and a link", / · 1 file is left out · 1 link is left out/.test(few), few);

    // ---- an opened row says each time once; the captions say what the buttons would do ----
    await open(STATES.on); await press("list"); await press("row:/sample/apad"); await pg.waitFor(key("stop:/sample/apad")); const det = String(await pg.ev(`${key("row:/sample/apad")}.closest('li').innerText`)).replace(/\s+/g, " ");
    await open(STATES.waiting); await press("list"); await press("row:/sample/website"); await pg.waitFor(key("stop:/sample/website")); const wait_ = String(await pg.ev(`${key("row:/sample/website")}.closest('li').innerText`)).replace(/\s+/g, " ");
    check("private notes page: an opened project says when it was sent once, and what Stop syncing would do", (det.match(/sent /gi) ?? []).length === 1 && /Received: /.test(det) && det.endsWith("Stop syncing Stops sending and receiving this project's notes and the record of its tasks on this computer (Desk). Nothing here is deleted.") && /Sent: nothing yet Received: nothing yet/.test(wait_), J({ det, wait_ }));

    await open({ ...STATES.on, projects: [project("website", { group: "out", state: "out", notes: 1, record: true }), STATES.on.projects[1]] }); await press("list"); const offRow = String(await pg.ev(`${key("row:/sample/website")}.textContent`));
    check("private notes page: a stopped project's row names its notes and the record of its tasks", offRow.includes("1 note and the record of its tasks · stopped on this computer (Desk)"), offRow); await shot(pg, "notes-stopped-row");

    // ---- stop one project, start it again ----
    const outApad = { ...STATES.on, projects: [project("apad", { group: "out", state: "out" }), STATES.on.projects[1]] };
    await open(STATES.on, { on: { project: [{ state: outApad }, { status: 409, body: { error: "This project was stopped meanwhile." } }, { state: STATES.on }] } });
    await press("list"); await press("row:/sample/apad"); await press("stop:/sample/apad"); const stopped = (await focusIs("row:/sample/apad")) && (await pg.waitFor(`/Not syncing \\(1\\)\\s+apad/i.test(document.getElementById('notes-body').innerText)`));
    await press("row:/sample/apad"); await press("again:/sample/apad"); const beside = await pg.waitFor(`document.querySelector('.notes-det .notes-problem') && /stopped meanwhile/.test(document.querySelector('.notes-det .notes-problem').textContent)`);
    await press("again:/sample/apad"); const goesOn = (await pg.waitFor(`/Syncing \\(2\\)\\s+apad/i.test(document.getElementById('notes-body').innerText)`)) && (await focusIs("row:/sample/apad")), sent = await posts("project");
    check("private notes page: Stop syncing and Sync again act at once, one call each, without a question; a refusal stands beside the button; the focus stays on the project's row", stopped && beside && goesOn && J(sent) === J([{ project: "/sample/apad", sync: false }, { project: "/sample/apad", sync: true }, { project: "/sample/apad", sync: true }]), J({ stopped, beside, goesOn, sent }));

    // ---- turning on is the card of "Keep my work safe"; a yes that waits; turning off ----
    const says = (re: string) => pg.waitFor(`${re}.test(document.getElementById('notes-body').innerText)`), yes = (more: object = {}) => ({ status: 200, body: { safety: { ...safetyFor("ann", { off: [] }).safety, ...more } } });
    await open(STATES.off, { ...notesOnly(), on: { safety: yes() } }); await press("on"); await cardOpen(); const own = await cardText(), form = await pg.ev(`document.querySelectorAll('#notes-body input').length`), title = await pg.ev(`document.getElementById('safe-title').textContent`);
    await pg.click("#safe-no"); await cardShut(); const back = (await focusIs("on")) && (await posts("safety")).length === 0 && !(await posts("on")).length;
    await press("on"); await cardOpen(); await pg.click("#safe-yes"); await cardShut(); await push(STATES.starting); const starts = await says("/APAD is turning private notes on/"); await push(STATES.empty); const isOn = await says("/No project has notes yet/"), told = await pg.waitFor(`document.getElementById('notes-say').textContent === 'Private notes are on.'`), sent1 = await posts("safety");
    check("private notes page: turning on opens the card of \"Keep my work safe\" for the notes alone, word for word, with no form of the page's own; Cancel changes nothing and gives the focus back; the yes is one call that names the account, the page then says that they start, and that they are on", own === CARD("ann") && form === 0 && title === "Turn on private notes?" && back && starts && isOn && told && J(sent1) === J([{ answer: "yes", parts: ["notes"], account: "ann" }]) && !(await posts("on")).length, J({ own, form, title, back, starts, isOn, told, sent1 }));
    await open(STATES.wants); const lacks = await says("/once APAD has your GitHub sign-in/"), way = await js(`[...document.querySelectorAll('#notes-body button')].map((e)=>e.textContent)`); await push(STATES.empty); const after = await says("/No project has notes yet/");
    await open(STATES.stuck, { ...notesOnly(), on: { safety: [yes(), { status: 409, body: { error: "APAD is signed in to GitHub as bea now. Read once more where the copies go.", account: "bea", safety: safetyFor("bea").safety } }] } }); await pg.ev(`window.apad.withInfo({safety:${J(safetyFor("ann").safety)}}); 1`);
    await press("want"); await pg.waitFor(`window.__notes.calls.filter((c)=>c.route==='safety'&&c.post).length === 1`); const quietly = (await focusIs("want")) && !(await pg.ev(`document.getElementById('safe').open`)); await press("want"); await cardOpen(); const asksBea = await cardText(); await pg.click("#safe-no"); await cardShut();
    check("private notes page: a yes that waits for the sign-in says so with the button, and goes on when it is there; one that cannot go through says why and can be tried again without a question, unless the account is another one now: then the card comes and names it", lacks && J(way) === J(["Sign in to GitHub…"]) && after && quietly && asksBea === CARD("bea") && J((await posts("safety")).map((x) => "account" in x)) === J([false, false]) /* the text named no account: the server compares */, J({ lacks, way, after, quietly, asksBea, sent: await posts("safety") }));
    await open(STATES.on, { on: { on: { state: STATES.offagain } }, ...notesOnly("ann", { earlier: true, stopped: [{ name: "notes-app", path: "/sample/notes-app" }] }) });
    await press("off"); const offText = await askYes(), offFocus = await focusIs("on"), offs = await posts("on"); await press("on"); await cardOpen(); const still = (await cardText()).includes(" Work you made while this was off is sent too. This stays off because you stopped it: notes-appOpen project "); await pg.click("#safe-no"); await cardShut();
    check("private notes page: turning off asks first, naming this computer; the card to turn on again says that what was made meanwhile is included and which project stays stopped", offText === "Turn off private notes on this computer (Desk)? The notes stay here. They are no longer sent or received. Projects you stopped stay stopped. Your other devices and the GitHub repository are not changed." && J(offs) === J([{ on: false }]) && offFocus && still, J({ offText, offs, offFocus, still }));

    // ---- what the browser says late (a slow computer): a redraw or a new question came first ----
    await open(STATES.left); await pg.waitFor(key("list")); const kept = await pg.ev(`(()=>{const at=(k)=>[...document.querySelectorAll('#notes-body [data-k]')].find((e)=>e.dataset.k===k);at('list').click();at('row:/sample/website').click();return at('list').closest('details').open})()`);
    await open(STATES.off, notesOnly()); await press("on"); await cardOpen(); const stays = await pg.ev(`(()=>{const d=document.getElementById('safe');d.dispatchEvent(new Event('close'));return d.open})()`); await pg.click("#safe-no"); await cardShut();
    check("private notes page: the list stays open when the page is drawn again right after the press; a card opened again stays when the browser's word of the earlier closing comes late", kept === true && stays === true, J({ kept, stays }));

    // ---- another GitHub account ----
    const now = (login: string) => ({ status: 409, body: { error: `APAD is signed in to GitHub as ${login} now. Read once more where the notes go.`, account: login } });
    await open(STATES.off, { ...notesOnly(), on: { safety: [{ status: 409, body: { error: "APAD is signed in to GitHub as bea now. Read once more where the copies go.", account: "bea", safety: safetyFor("bea").safety } }, yes({ login: "bea" })] } }); await press("on"); await cardOpen(); await pg.ev(`window.apad.withInfo({safety:${J(safetyFor("cleo").safety)}}); 1`); // learned meanwhile: the yes is still for the account that was read
    await pg.click("#safe-yes"); const asksNew = await pg.waitFor(`/changed from ann to bea\\./.test(document.getElementById('safe-err').textContent) && document.getElementById('safe').open`), reads = await cardText(), saw = await pg.ev(`JSON.stringify([document.getElementById('safe').open,document.getElementById('safe-err').textContent,document.getElementById('safe-title').textContent])`); await pg.click("#safe-yes"); await cardShut(); const accs = (await posts("safety")).map((x) => x.account);
    check("private notes page: signed in as another account than the one the card named, the card stays, says so and is drawn again with the new account; each yes sends the account that was read", asksNew && reads === CARD("bea").replace(/^[^|]*/, "Keep private notes in bea?") && J(accs) === J(["ann", "bea"]), J({ asksNew, saw, reads, accs }));
    await open(STATES.account, { on: { on: [{ ...now("cleo"), state: otherAccount("cleo") }, CLASH, { state: { ...STATES.empty, account: "cleo" } }] } });
    const help = String(await pg.ev(`document.querySelectorAll('#notes-body .art-note p')[1].textContent`)), unasked = await pg.ev(`!${key("name")}`); await press("on-other"); const cleo = await pg.waitFor(`/Keep private notes in cleo/.test(${key("on-other")}.textContent) && /this goes to cleo: the private notes/.test(document.getElementById('notes-body').innerText)`);
    await press("on-other"); const named = (await pg.waitFor(key("same"))) && (await focusIs("name")); await pg.ev(`(()=>{const i=${key("name")};i.value='Bench';i.dispatchEvent(new Event('input'));return 1})()`); await press("on-other"); const done = await pg.waitFor(`/No project has notes yet/.test(document.getElementById('notes-body').innerText)`), turned = await posts("on");
    check("private notes page: signed in as another account, the page says word for word what goes to that account; turning on for it sends the account shown, and the name of this computer is asked only once it is taken there", help === OTHER && unasked === true && cleo && named && done && J(turned) === J([{ on: true, name: "Desk", account: "bea" }, { on: true, name: "Desk", account: "cleo" }, { on: true, name: "Bench", account: "cleo" }]), J({ help, unasked, cleo, named, done, turned }));
    // a sign-in that waits: it is taken, the yes after it is not
    await open(STATES.signin, { on: { safety: { status: 500, body: { error: "APAD could not save that in your settings." } } }, ...notesOnly() }); const infoOf = (more: object) => `window.apad.withInfo(${J({ githubNote: null, ...more })})`, W = safetyFor("", { off: ["backup", "pages"] }).safety, taken = { ...W, login: "mia", sign: "ok" };
    await pg.ev(`(()=>{const f=window.fetch;window.fetch=async(u,q)=>{if(String(u)!=='/api/github/sign-in')return f(u,q);window.__use=JSON.parse(q.body);${infoOf({ githubWaits: null, safety: taken })};window.__events.onmessage({data:${J(J({ type: "notes", notes: STATES.on }))}});return new Response('{"ok":true}',{status:200})};${infoOf({ githubWaits: { was: "ann", now: "mia" }, safety: { ...W, sign: "waits", now: "mia" } })};return 1})()`);
    await press("want"); const notTaken = await says("/APAD could not save that in your settings\\./"), use = await js(`window.__use`), yeses = await posts("safety"); await push({ ...STATES.on, running: true }); const stillSaid = await says("/APAD could not save that in your settings\\./");
    check("private notes page: the yes to a sign-in that waits names the parts its text named; the sign-in is taken and the yes is not: the page says why, also when it is drawn again", notTaken && stillSaid && J(use) === J({ do: "use", account: "mia", parts: ["notes"] }) && J(yeses) === J([{ answer: "yes", parts: ["notes"], account: "mia" }]), J({ notTaken, stillSaid, use, yeses }));
    await pg.ev(`${infoOf({ githubWaits: null, safety: safetyFor("ann").safety })}; 1`);
    await open(STATES.gone); await press("make"); await pg.waitFor(`window.__notes.calls.some((c)=>c.route==='on')`); const make = await posts("on");
    check("private notes page: a new repository for a deleted one is made for the account shown", J(make) === J([{ on: true, name: "Desk", account: "ann" }]), J(make));

    await open(STATES.on); await pg.ev(`(()=>{const s=${key("every")},r=s.parentNode;window.__gone=0;s.focus();new MutationObserver((l)=>{for(const m of l)for(const n of m.removedNodes)if(n===r||n===s)window.__gone++}).observe(document.getElementById('notes-body'),{childList:true,subtree:true});window.__s=s;return 1})()`);
    await push({ ...STATES.on, running: true, every: 60, last: null }); await pg.waitFor(`/Syncing/.test(document.querySelector('.notes-top').textContent)`);
    const list = await js(`[window.__gone, window.__s === ${key("every")}, window.__s.value, document.activeElement === window.__s]`);
    check("private notes page: a new state never takes the \"Sync by itself\" list away, so it stays open; it shows the new time", J(list) === J([0, true, "60", true]), J(list));

    // ---- devices, how often, trouble ----
    await open(STATES.on, { on: { device: [{ status: 409, body: { error: "Tower is already the name of another of your devices (Windows, last seen Dec 13)." } }, { state: { ...STATES.on, me: { ...STATES.on.me, name: "Bench" }, devices: STATES.on.devices.map((d: any) => (d.me ? { ...d, name: "Bench" } : d)) } }, {}] } });
    await press("devices"); await press("rename"); await focusIs("newname");
    const typed = async (v: string) => { await pg.ev(`(()=>{const i=${key("newname")};i.value=${J(v)};i.dispatchEvent(new Event('input'));return 1})()`); await press("save"); };
    await typed("Tower"); const refused = await pg.waitFor(`/already the name/.test(document.getElementById('notes-body').innerText) && document.activeElement === ${key("newname")}`);
    await typed("Bench"); const renamed = await focusIs("rename"), everywhere = (await text()).includes("Stops sending and receiving notes on this computer (Bench). The notes stay here.");
    await press("remove:bbbbbbbbbbbb"); const rmText = await askYes(); await focusIs("devices"); const devs = await posts("device");
    check("private notes page: a taken name is refused beside the field, a new one shows everywhere, and Remove asks by the device's name", refused && renamed && everywhere && /^Remove Pocket/.test(rmText) && J(devs) === J([{ name: "Tower" }, { name: "Bench" }, { remove: "bbbbbbbbbbbb" }]), J({ refused, renamed, everywhere, rmText, devs }));
    await pg.ev(`(()=>{const s=${key("every")};s.focus();s.value='0';s.dispatchEvent(new Event('change'));return 1})()`); await pg.waitFor(`window.__notes.calls.some((c)=>c.route==='every')`); const every = await posts("every"), options = await js(`[...${key("every")}.options].map((x)=>x.textContent)`);
    await open(STATES.offline, { on: { sync: { state: STATES.on } } }); await pg.ev(`(()=>{window.__notes.hold=true;return 1})()`);
    await press("again"); await pg.waitFor(`/Checking/.test(${key("again")}.textContent)`); await pg.ev(`(()=>{${key("again")}.click();window.__notes.release();return 1})()`);
    const goes = await focusIs("top"), syncs = (await posts("sync")).length;
    check("private notes page: how often (never, 5, 15 minutes, 1 hour) is sent as minutes; Try again shows that it works, a second press adds no call, and the page says that syncing goes on", J(every) === J([{ minutes: 0 }]) && options.length === 4 && goes && syncs === 1 && /goes on/.test(String(await pg.ev(`document.getElementById('notes-say').textContent`))), J({ every, options, goes, syncs }));
    await open(STATES.on); await pg.ev(`(()=>{window.__notes.fail=true;return 1})()`); await press("sync"); const failed = await pg.waitFor(`/APAD is not answering\\./.test(document.getElementById('notes-body').innerText)`);
    await pg.ev(`(()=>{${openMenuPage("health")};document.getElementById('nav-notes-go').click();return 1})()`); const lostLine = await pg.waitFor(`!document.getElementById('notes-err').hidden`);
    await pg.ev(`(()=>{window.__notes.fail=false;document.getElementById('notes-retry').click();return 1})()`); const healed = await pg.waitFor(`document.getElementById('notes-err').hidden`);
    const again_ = [await line(), await menu()]; await loadFails(); const bare = await js(`[document.getElementById('notes-body').childElementCount, document.getElementById('nav-notes').textContent, document.getElementById('notes-err').innerText.replace(/\\s+/g,' ')]`);
    await push(STATES.on); const pushed = [await line(), await menu(), await pg.ev(`document.getElementById('notes-err').hidden`)];
    check("private notes page: APAD not answering is said beside the button, and at the top when the page loads, with Try again", failed && lostLine && healed, J({ failed, lostLine, healed }));
    check("private notes page: a page that could not be loaded shows the error and Try again only, nothing of an earlier state, and the menu does not say on; the next answer or message brings the same state back", J(bare) === J([0, "could not be loaded", "APAD is not answering. The page could not be loaded. Try again"]) && J(again_) === J([OUT1, "on"]) && J(pushed) === J([OUT1, "on", true]), J({ bare, again_, pushed }));

    // ---- names from elsewhere are text; the list keeps up while the user types; the keyboard reaches everything ----
    const evil = `<img src=x onerror="window.__evil=1"><b>x</b>`;
    await open({ ...STATES.on, devices: [STATES.on.devices[0], { ...STATES.on.devices[1], name: evil }], projects: [project(`p${evil}`, { state: "waiting", text: evil, left: [{ kind: "big", count: 5, fix: true, text: "5 files are larger than 1 MB.", names: [evil, "b.md", "c.md"] }] }), project(evil, { group: "out", state: "cannot", text: evil })] });
    await press("devices"); await press("list"); await press(`row:/sample/p${evil}`); await press(`left:/sample/p${evil}:big`); await pg.waitFor(`document.querySelector('.notes-left details[open]')`);
    const clean = await pg.ev(`!window.__evil && !document.querySelector('#notes-body img, #notes-body script, #notes-body b b, .notes-n b, .notes-left b')`), shows = (await text()).split(evil).length - 1;
    check("private notes page: project, file and device names that hold HTML are shown as text, everywhere", clean === true && shows >= 6, J({ clean, shows }));
    await open(STATES.many); await press("devices"); await press("list"); await press("row:/sample/apad"); await pg.ev(`(()=>{${key("find")}.focus();return 1})()`); await pg.type("docs"); await pg.waitFor(`document.querySelectorAll('#notes-body .notes-row').length === 1`);
    await push({ ...STATES.many, last: new Date().toISOString() }); const typing = await js(`[document.activeElement.id, document.activeElement.value, document.activeElement.selectionStart, document.querySelectorAll('#notes-body .notes-row').length]`);
    await pg.ev(`(()=>{const e=${key("find")};e.value='';e.dispatchEvent(new Event('input'));${key("find")}.focus();window.__find=${key("find")};return 1})()`);
    await pg.send("Input.imeSetComposition", { text: "do", selectionStart: 2, selectionEnd: 2 }); await push({ ...STATES.many, last: null });
    const whole = await pg.ev(`window.__find === document.activeElement && window.__find.isConnected && window.__find.value === 'do'`); await pg.send("Input.insertText", { text: "docs" });
    const composed = await pg.waitFor(`${key("find")}.value === 'docs' && document.querySelectorAll('#notes-body .notes-row').length === 1`);
    check("private notes page: a word composed in the search field (an input method) is not cut off by a redraw; the list follows when it is done", whole === true && composed, J({ whole, composed }));
    await pg.ev(`(()=>{const e=${key("find")};e.value='';e.dispatchEvent(new Event('input'));${key("top")}.focus();return 1})()`);
    const want = Number(await pg.ev(`[...document.querySelectorAll('#notes-body button, #notes-body a, #notes-body input, #notes-body select, #notes-body summary')].filter((e)=>e.checkVisibility()).length`)), seen = new Set<string>();
    for (let i = 0; i < want + 4; i++) { await pg.key("Tab", { code: "Tab", vk: 9 }); const k = String(await pg.ev(`document.activeElement.closest('#notes-body') ? document.activeElement.dataset.k : ''`)); if (k) seen.add(k); }
    check("private notes page: a new state while the user types in the search keeps the text, the cursor and the list; Tab reaches every control", J(typing) === J(["notes-find", "docs", 4, 1]) && seen.size === want, J({ typing, want, seen: seen.size }));
    await pg.ev(unstage);
  } finally {
    if (p) { try { await p.close(); } catch {} }
    try { await fetch(`${base}/api/stop`, { method: "POST", headers: { authorization: `Bearer ${tok}`, origin: base } }); } catch {}
    const pr = proc as Bun.Subprocess | null;
    await until(() => !(pr && pr.exitCode === null)); if (pr && pr.exitCode === null) pr.kill("SIGKILL");
  }
}

/** Two real servers, "Desk" and "Pocket", each with a page of its own, against the stand-in GitHub: from turning on to a
 *  note changed on both, a rename, a stop and its end, as a user does it. Nothing is staged here. */
export async function notesDevicesChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, base = join(o.tmp, "notes-devices"); mkdirSync(base, { recursive: true });
  const F = notesFixture(base), pages: Page[] = [], bad: string[] = [], own: Record<string, RegExp> = { Desk: /this computer \((?!Desk\)|Attic\))/, Pocket: /this computer \((?!Pocket\))/ };
  try {
    const desk = F.device("Desk"), pocket = F.device("Pocket"), ID = "ann--website", web = F.project(desk.root, "website", "https://github.com/ann/website.git"), web2 = F.project(pocket.root, "website", "git@github.com:ann/website.git");
    F.put(F.notesOf(web), { "next-steps.md": "- first\n", ".gitignore": "*\n" });
    /** a device's page, with the menu's Private notes open */
    const page = async (d: Dev, w: number, h: number, mobile: boolean) => {
      await d.start(); const pg = await b.page(`${d.s.base}/?token=${encodeURIComponent(d.s.token)}`, INIT); pages.push(pg); await pg.viewport(w, h, mobile ? 2 : 1, mobile);
      await pg.waitFor(`${menuButton} && !document.body.classList.contains('locked') && window.__events && window.__events.readyState === 1`);
      await pg.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${openMenu};return 1})()`);
      const nav = await pg.waitFor(`!document.getElementById('nav-notes-go').hidden && document.getElementById('nav-notes').textContent === 'off'`); await pg.ev(`(()=>{document.getElementById('nav-notes-go').click();return 1})()`);
      const key = (k: string) => `[...document.querySelectorAll('#notes-body [data-k]')].find((e)=>e.dataset.k===${J(k)})`, text = async () => String(await pg.ev(`document.getElementById('notes-body').innerText`)).replace(/\s+/g, " ");
      const look = async (at: string) => { const t = await text(), m = String(await pg.ev(MEASURE)), n = own[d.name].exec(t); if (m || n) bad.push(`${d.name}, ${at}: ${m} ${n ? n[0] : ""}`); return t; };
      const press = async (k: string) => { if (!(await pg.waitFor(`${key(k)} && ${key(k)}.getAttribute('aria-disabled') !== 'true'`))) throw new Error(`${d.name}: no ${k}: ${(await text()).slice(0, 900)}`); await pg.ev(`(()=>{const e=${key(k)};e.focus();e.click();return 1})()`); };
      const says = (re: RegExp) => pg.waitFor(`${re}.test(document.getElementById('notes-body').innerText.replace(/\\s+/g,' '))`), sync = async () => { await press("sync"); await pg.waitFor(`${key("sync")} && ${key("sync")}.getAttribute('aria-disabled') !== 'true' && !/Syncing/.test(document.querySelector('.notes-top').textContent)`); };
      return { pg, nav, key, text, look, press, says, sync, on: async () => { await look("off"); await press("on"); await pg.waitFor(`document.getElementById('safe').open`); const t = String(await pg.ev(`document.getElementById('safe-text').textContent`)), m = String(await pg.ev(measure("safe"))); if (m) bad.push(`${d.name}, the card: ${m}`); await pg.click("#safe-yes"); const ok = await says(/Turn off private notes/), name = /notes on this computer \((.+?)\)/.exec(await text())?.[1] ?? ""; return { name, t, ok }; } };
    };
    const SAFE = /(?:\d+ projects?) in sync, /;
    const D = await page(desk, 1280, 800, false), a = await D.on(), a1 = await until(() => F.there(ID, "next-steps.md") === "- first"), a2 = await D.says(SAFE), a3 = await D.says(/Projects \(1\)/); await D.look("syncing");
    check("private notes, two devices: turned on with one yes to the card, which names the account, the computer has its name and the project's note is on GitHub without another click", D.nav && a.name === "Desk" && a.ok && /named apad-private-notes, in your GitHub account ann\./.test(a.t) && a1 && a2 && a3, J({ a, a1, a2, a3, now: (await D.text()).slice(0, 900) }));

    const P = await page(pocket, 390, 844, true), c = await P.on(), c1 = await until(() => F.read(join(F.notesOf(web2), "next-steps.md")) === "- first\n"), c2 = await P.says(SAFE); await P.look("syncing");
    check("private notes, two devices: the other one gets the note by being turned on, no more", c.name === "Pocket" && c.ok && c1 && c2, J({ c, c1, c2, now: (await P.text()).slice(0, 900) }));

    F.put(F.notesOf(web), { "next-steps.md": "- from the desk\n" }); await D.sync(); F.put(F.notesOf(web2), { "next-steps.md": "- from the pocket\n" }); await P.sync(); const d1 = await P.says(SAFE); await D.sync();
    const pair = (p: string) => [F.read(join(F.notesOf(p), "next-steps.md")), F.read(join(F.notesOf(p), "next-steps (from Pocket).md"))], d2 = await until(() => [web, web2].every((p) => J(pair(p)) === J(["- from the desk\n", "- from the pocket\n"]))); await P.press("list"); const d3 = await P.says(/website 2 notes · sent/); await P.look("a note changed on both"); await shot(P.pg, "notes-devices-pair");
    check("private notes, two devices: the same note changed on both: after one sync each both versions are on both, the page says the notes are the same and asks nothing", d1 && d2 && d3, J({ d1, d2, d3, pairs: [pair(web), pair(web2)], now: (await P.text()).slice(0, 900) }));

    await D.press("devices"); await D.press("rename"); await D.pg.waitFor(D.key("newname")); await D.pg.ev(`(()=>{const i=${D.key("newname")};i.value='Attic';i.dispatchEvent(new Event('input'));return 1})()`); await D.press("save"); const f1 = await D.says(/Stops sending and receiving notes on this computer \(Attic\)\./); await D.look("renamed");
    await P.sync(); await P.press("devices"); const f2 = await P.says(/Your devices \(2\).*Attic (Linux|Windows|macOS|another system)/), f3 = await P.look("the devices");
    check("private notes, two devices: a rename shows on the other one after its next sync, by the new name only", f1 && f2 && !/\bDesk\b/.test(f3), J({ f1, f2, f3: f3.slice(-700) }));

    await P.sync(); const t0 = F.tip(ID); await P.press(`row:${web2}`); await P.press(`stop:${web2}`); const g1 = await P.says(/Not syncing \(1\) website \d notes · stopped on this computer \(Pocket\)/i); F.put(F.notesOf(web2), { "next-steps.md": "- after the stop\n" }); await P.sync(); await P.look("stopped"); const t1 = F.tip(ID);
    await P.press(`row:${web2}`); await P.press(`again:${web2}`); const g2 = await until(() => F.there(ID, "next-steps.md") === "- after the stop"), g3 = await P.says(SAFE); await P.look("synced again");
    check("private notes, two devices: a stopped project stands under Not syncing and a later change is not sent; Sync again sends it", g1 && t0 !== "" && t1 === t0 && g2 && g3, J({ g1, same: t1 === t0, g2, g3, now: (await P.text()).slice(0, 700) }));
    { // the first device as an update finds it: a yes from before the notes carried the record of tasks
      const kept = () => JSON.parse(F.read(join(desk.store, "portal.json"))), byCard = [desk, pocket].map((d) => JSON.parse(F.read(join(d.store, "portal.json"))).recordTold); await D.pg.close(); pages.splice(pages.indexOf(D.pg), 1); await desk.stop(); const { recordTold: _, ...was } = kept(); F.put(desk.store, { "portal.json": J(was) }); F.put(desk.state, { "remote-control-notice-seen": "x\n" });
      F.put(web, { ".git/pipeline/t-water.jsonl": `${J({ v: 1, t: `${new Date(Date.now() - 3600e3).toISOString().slice(0, 19)}Z`, e: "start", run: "0".repeat(12), task: "water", stage: "qa", role: "qa" })}\n` }); const laid = () => existsSync(join(F.notesOf(web), "work"));
      await desk.start(); const pg = await b.page(`${desk.s.base}/?token=${encodeURIComponent(desk.s.token)}`, `${INIT}Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__seen||'hidden'});`); pages.push(pg);
      await pg.waitFor(`/^Done: private notes are on/.test(document.getElementById('topnote').textContent)`, 20000); // how the yes went comes first. Its OK is held on its way, and the server tells the page of something else meanwhile: that says nothing of the OK yet
      await pg.ev(`(()=>{const f=window.fetch;window.fetch=(u,x)=>String(u).includes('/api/safety')&&x&&/"seen"/.test(x.body)?new Promise((go)=>{window.__send=()=>{window.fetch=f;go(f(u,x))}}):f(u,x);[...document.querySelectorAll('#topnote button')].find((x)=>x.textContent==='OK').click();return 1})()`);
      const info = await (await fetch(`${desk.s.base}/api/info`, { headers: { authorization: `Bearer ${desk.s.token}` } })).json() as any, before = info.safety?.result?.kind; await pg.ev(`(()=>{window.__events.onmessage({data:${J(J({ type: "config", info }))}});return 1})()`); const over = await pg.ev(`!/^Done:/.test(document.getElementById('topnote').textContent)`); await pg.ev(`window.__send();1`);
      const shown = `!!document.getElementById('record-line')&&document.getElementById('record-line').checkVisibility()`, line = await pg.waitFor(shown, 20000), words = String(await pg.ev(`document.getElementById('topnote').querySelector('span').textContent`)); await F.synced(desk); const unseen = [kept().recordTold ?? false, laid()];
      for (const [size, w, h, mobile] of [["desktop", 1280, 800, false], ["phone360", 360, 780, true], ["phone", 390, 844, true]] as const) { await pg.viewport(w, h, mobile ? 2 : 1, mobile); await pg.waitFor(`innerWidth===${w}${mobile ? `&&${panelAway}` : ""}`); const m = String(await pg.ev(measure("topnote"))); if (m) bad.push(`the line about the record, ${size}: ${m}`); await shot(pg, `notes-record-line-${size}`); }
      // a phone's list of projects lies over it: still not seen
      await pg.ev(`${showPanel};1`); await pg.waitFor(`${panelInView}`, 5000); await pg.ev(`window.__seen='visible';document.dispatchEvent(new Event('visibilitychange'));new Promise((go)=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(()=>go(1)))))`); await desk.call(""); const under = kept().recordTold ?? false;
      await pg.ev(`${hidePanel};1`); const told = await until(() => kept().recordTold === true), notYet = !laid() && kept().recordFrom > Date.now(); await F.synced(desk); const goes = laid(), stays = await pg.ev(shown); await pg.ev(`[...document.querySelectorAll('#topnote button')].find((x)=>x.textContent==='OK').click();1`); const gone = await pg.waitFor(`!document.getElementById('record-line')`, 5000);
      await pg.reload(`document.querySelectorAll('${inProjects(".item")}').length>0`, 20000); await pg.ev(`window.__seen='visible';1`); const again = await pg.ev(shown);
      check("private notes, two devices: who said yes before the notes carried the record of tasks is told in one line with the way to stop it; until that is on the screen no record is copied, and not at that moment either; Sync now copies it; the line stays until OK and does not come back. A yes to the card, which names the record, needs no such line",
        J(byCard) === "[true,true]" && before === "done" && over === true && line && words === "Private notes now also carry a record of your projects' tasks: titles, which steps ran, how each ended, one line on why. It goes to your private GitHub repository, which only you and people you add can open. None of it is sent until 15 minutes after this line appeared, unless you press Sync now. To stop a project or turn private notes off (notes and record together): APAD menu → Private notes. What was sent stays on GitHub until you delete it there." && J(unseen) === "[false,false]" && under === false && told && notYet && goes && stays === true && gone && again === false && /and a record of their tasks \(titles, which steps ran, how each ended, and one line on why\)/.test(a.t), J({ byCard, before, over, line, words, unseen, under, told, notYet, goes, stays, gone, again }));
      { // the same for Claude's memory (this stand-in for Claude Code names no version, so the server does not ask by itself)
        const mem = `!!document.getElementById('memory-line')&&document.getElementById('memory-line').checkVisibility()`, press = (t: string) => pg.ev(`[...document.querySelectorAll('#topnote button')].find((x)=>x.textContent===${J(t)}).click();1`), show = () => pg.ev(`window.__seen='hidden';window.apad.withInfo({notesMemory:true});1`), was = kept().memory;
        await show(); const up = await pg.waitFor(mem, 5000), hidden = kept().memory; for (const [size, w, h, mobile] of [["desktop", 1280, 800, false], ["phone", 390, 844, true]] as const) { await pg.viewport(w, h, mobile ? 2 : 1, mobile); await pg.waitFor(`innerWidth===${w}${mobile ? `&&${panelAway}` : ""}`); const m = String(await pg.ev(measure("topnote"))); if (m) bad.push(`the line about Claude's memory, ${size}: ${m}`); await shot(pg, `notes-memory-line-${size}`); }
        await pg.ev(`window.__seen='visible';document.dispatchEvent(new Event('visibilitychange'));1`); const seen = await until(() => kept().memory === "told"), stays = await pg.ev(mem); await press("OK"); const ok = await until(() => kept().memory === "ok"), gone = await pg.waitFor(`!(${mem})`, 5000);
        await show(); await pg.waitFor(mem, 5000); await press("Leave it out"); const out = await until(() => kept().memory === "out"), told = await pg.waitFor(`/^Claude's memory is left out of your private notes\\./.test(document.getElementById('topnote').textContent)`, 5000);
        check("private notes, two devices: one line tells that Claude's memory goes with the notes; it counts as told once it is on the screen, stays until it is answered, and Leave it out is kept and said", !was && up && !hidden && seen && stays === true && ok && gone && out && told, J({ was, up, hidden, seen, stays, ok, gone, out, told })); } }
  } catch (e) { check("private notes, two devices: ran to the end", false, (e as Error).stack ?? String(e)); }
  finally { for (const p of pages) try { await p.close(); } catch {} await F.close(); }
  check("private notes, two devices: at every step each device is called by its name, nothing is wider than its screen or over another control, and no text names a command", bad.length === 0, bad.join("\n").slice(0, 3000));
}

// run on its own: bun tools/ui-check-notes.ts [--shots DIR] [--devices] (the same checks uicheck runs; --devices: only the two servers)
if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot");
  const { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, rmSync, realpathSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { resolve } = await import("node:path");
  process.env.APAD_TEST = "1";
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uinotes-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null;
  const b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    const o = { b, tmp, check: (n: string, ok: boolean, d?: string) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); },
      shot: async (p: Page, n: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } };
    if (!process.argv.includes("--devices")) await notesPageChecks(o);
    await notesDevicesChecks(o);
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
