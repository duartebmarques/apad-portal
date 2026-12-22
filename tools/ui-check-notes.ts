// D101 for ./apad uicheck: the Private notes page of the APAD menu, driven in the browser as a user does. notesPageChecks:
// every answer of /api/notes is staged (tools/ui-notes-states.ts; the selftest holds the staged states against the server).
// notesDevicesChecks: two real servers and the stand-in GitHub, nothing staged. No network.
//  hidden:  no entry in the menu while the server says `available: false` (or has no such route).
//  states:  each state at desktop and phone size, measured: nothing wider than the screen, no two controls over each
//           other, every control named, 44 px high on a phone, text contrast 4.5:1, the words (devices by their names,
//           no command).
//  consent: the text word for word; Yes sends the id and repository that were shown, also when a newer state came in
//           meanwhile; a refusal (409) shows the new text again; Leave it out, Stop syncing.
//  steps:   turn on with the name clash, choose (here, other, both, delete), undo, devices, how often, Try again;
//           the focus after each; names that hold HTML stay text.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { ask, LONG, project, REPO, stage, STATES, unstage, VERSIONS, type NotesState } from "./ui-notes-states";
import { notesFixture, type Dev } from "./notes-fixture";
import { startTestServer } from "./test-server";
import { until } from "./wait";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify;
export const CONSENT = `Sync the private notes of "website"?|APAD would send the notes in this project's folder agent/private (now 2 notes, 12 KB) from this machine (Desk) to your private GitHub repository ann/apad-private-notes, now and whenever they change, and bring in the notes your other devices send for this project. Anyone you give access to that repository can read them.|Pocket already keeps notes of this project there.|Notes that look like they hold a password or key are left out. So that the notes never get into the project itself, APAD adds one line to the project's own ignore list on this machine; that list is not shared.|You can stop at any time here. Notes already sent stay in the repository until you delete them on GitHub.`;
export const TURN_ON = `APAD uses the GitHub account in Sign-in & secrets (ann) and keeps the notes in the private repository ann/apad-private-notes, which it creates if you have none. This machine's name and its kind of system are saved there too.|Claude sessions you start from now on are told to keep working notes in each project's folder agent/private.|No project's notes are sent until you say yes to that project.`;

// the page's event socket, so a check can push a new state as the server does
const INIT = `(()=>{const W=window.WebSocket;window.WebSocket=class extends W{constructor(...a){super(...a);if(String(a[0]).includes('/ws/events'))window.__events=this}}})();`;
// what a user would trip over in the page on screen, as short sentences (none: "")
const MEASURE = `(()=>{const phone=innerWidth<=720,bad=[],sec=document.getElementById('notes-sec'),vis=(e)=>e.checkVisibility()&&e.id!=='notes-say';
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
  const w=/(this|your) (computer|phone|laptop)|\\\`|\\.\\/apad|\\b(git|gh|bun) [a-z]+ -|terminal|command|undefined|null|NaN|Invalid Date|\\[object/i.exec(words);if(w)bad.push('words: '+w[0]);
  return bad.join(' ; ')})()`;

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
    await pg.waitFor(`document.getElementById('apad-menu') && !document.body.classList.contains('locked') && window.__events && window.__events.readyState === 1`);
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
      await pg.ev(stage(st, x)); await pg.ev(`(()=>{document.getElementById('apad-menu').click();return 1})()`);
      if (st.available) { await pg.waitFor(`!document.getElementById('nav-notes-go').hidden`); await pg.ev(`(()=>{document.getElementById('nav-notes-go').click();return 1})()`); }
      await pg.waitFor(`window.__notes.calls.length >= ${st.available ? 2 : 1}`); if (st.available) { await push(st); await pg.waitFor(`document.querySelector('#notes-body [data-k]')`); }
    };
    const askYes = async () => { await pg.waitFor(`document.getElementById('ask').open`); const t = String(await pg.ev(`document.getElementById('ask-text').textContent`)); await pg.click("#ask-yes"); return t; };

    // ---- hidden until the server offers it ----
    await pg.ev(`(()=>{document.getElementById('apad-menu').click();return 1})()`); await pg.waitFor(`!document.getElementById('nav-notes-go').hidden`); // the server's own answer first
    await open(STATES.unavailable); await pg.waitFor(`document.getElementById('nav-notes-go').hidden`);
    const hid = await js(`[document.getElementById('nav-notes-go').getClientRects().length, document.getElementById('notes-sec').getClientRects().length]`);
    check("private notes page: no entry in the APAD menu while the server says it is not available", J(hid) === "[0,0]", J(hid));

    // ---- every state, both sizes, measured ----
    const steps: Record<string, () => Promise<unknown>> = {
      "turn-on": async () => { await open(STATES.off); await press("on"); await focusIs("on-top"); },
      clash: async () => { await open(STATES.off, { on: { on: { status: 409, body: { error: "Pocket is already the name of another of your devices (Linux, last seen Dec 19).", sameAs: "bbbbbbbbbbbb" } } } }); await press("on"); await press("on-yes"); await pg.waitFor(key("same")); },
      consent: async () => { await open(STATES.ask); await press("ask:/sample/website"); await focusIs("consent:/sample/website"); },
      compare: async () => { await open(STATES.choose); await press("cmp:/sample/website:next-steps.md"); await pg.waitFor(key("keep-both")); },
      "compare-deleted": async () => { await open(STATES.choose, { versions: VERSIONS.deleted }); await press("cmp:/sample/website:next-steps.md"); await pg.waitFor(key("keep-other")); },
      "compare-binary": async () => { await open(STATES.choose, { versions: VERSIONS.binary }); await press("cmp:/sample/website:next-steps.md"); await pg.waitFor(key("keep-other")); },
      "row-open": async () => { await open(STATES.left); await press("row:/sample/website"); await pg.waitFor(key("stop:/sample/website")); },
      devices: async () => { await open(STATES.twins); await press("devices"); await press("rename"); await focusIs("newname"); },
      "long-consent": async () => { await open(STATES.many); await press(`ask:/sample/${LONG}`); await focusIs(`consent:/sample/${LONG}`); },
    };
    const bad: string[] = [], said: Record<string, string> = {};
    for (const [size, w, h, dpr, mobile] of [["desktop", 1280, 800, 1, false], ["phone", 390, 844, 2, true]] as [string, number, number, number, boolean][]) {
      await pg.viewport(w, h, dpr, mobile); await pg.waitFor(`innerWidth === ${w}`);
      for (const [n, st] of Object.entries(STATES)) if (st.available) steps[n === "ask" || n === "choose" || n === "left" ? `${n}-list` : n] ??= () => open(st);
      for (const [n, go] of Object.entries(steps)) { await go(); said[n] = await text(); const m = String(await pg.ev(MEASURE)); if (m) bad.push(`${n}-${size}: ${m}`); if (["compare", "many"].includes(n)) await shot(pg, `notes-${n}-${size}`); }
    }
    check(`private notes page: ${Object.keys(steps).length} states at desktop and phone size: never wider than the screen, no control over another, each named and 44 px high on a phone, contrast 4.5:1, devices by their names, no command in a text`, bad.length === 0, bad.join("\n").slice(0, 3000));
    const has: [string, RegExp][] = [["nosignin", /needs a GitHub sign-in, and there is none on this machine \(Desk\)/], ["offagain", /again as soon as you turn it on: apad and data-tools\./], ["empty", /No project has notes yet/], ["ask-list", /website\n?2 notes · waiting for your answer/], ["moved", /now has the address ann\/site[^]*Yes, the same notes/], ["offline", /safe on this machine \(Desk\)/], ["public", /choose Private[^]*Stopped for now \(2\)/i], ["right", /which rights the GitHub token needs/], ["gone", /old name back/],
      ["left-list", /1 note is not sent[^]*old-tools[^]*has no address on GitHub/], ["row-open", /keys\.md: line 4 looks like a password or key/], ["compare", /on this machine \(Desk\) and on Pocket/], ["compare-deleted", /Deleted on Pocket\.[^]*Delete it/], ["compare-binary", /Not text[^]*240 KB/], ["devices", /Your devices \(3\)[^]*Desk \(this machine\)[^]*same name/], ["clash", /already the name of another[^]*It is the same machine, set up again/]];
    const lost = has.filter(([n, r]) => !r.test(said[n] ?? "")).map(([n]) => `${n}: ${(said[n] ?? "").replace(/\s+/g, " ").slice(0, 300)}`);
    check("private notes page: each state says what it is and what to do", lost.length === 0, lost.join("\n"));
    await pg.viewport(1280, 800, 1, false); await pg.waitFor(`innerWidth === 1280`);

    // ---- the consent ----
    await open(STATES.ask); await press("ask:/sample/website"); const onAsk = await focusIs("consent:/sample/website");
    const consent = String(await pg.ev(`[...document.querySelectorAll('.notes-consent > h5, .notes-consent > p')].map((e)=>e.textContent).join('|')`));
    check("private notes page: the consent word for word, opened by the user, the focus on its question", onAsk && consent === CONSENT, consent);
    const newer = { ...STATES.ask, repo: { name: "ann/other-place", url: "https://github.com/ann/other-place" }, projects: STATES.ask.projects.map((x: any) => (x.name === "website" ? { ...x, id: "ann--elsewhere", notes: 9 } : x)) };
    await push(newer);
    const still = String(await pg.ev(`document.querySelector('.notes-consent').textContent`)), kept = await focused();
    await pg.ev(`(()=>{window.__notes.on.project=[{status:409,body:{error:"The place these notes go to has changed. Read it once more."}},{state:${J({ ...STATES.on, projects: [project("website"), ...STATES.on.projects] })}}];return 1})()`);
    await press("yes:/sample/website"); await pg.waitFor(`/other-place/.test(document.querySelector('.notes-consent').textContent)`);
    const again = String(await pg.ev(`document.querySelector('.notes-consent').textContent`)), sent1 = (await posts("project"))[0];
    await press("yes:/sample/website"); const onRow = await focusIs("row:/sample/website"), sent2 = (await posts("project"))[1];
    check("private notes page: a newer state never changes the question under the user's finger; Yes sends exactly the project, id and repository shown; a refusal shows the question again with the new place and its reason; the next Yes sends that; the focus goes to the project's row",
      still.includes("ann/apad-private-notes") && !still.includes("other-place") && kept === "consent:/sample/website" && J(sent1) === J({ project: "/sample/website", sync: true, id: "ann--website", repo: REPO.name }) && /Read it once more/.test(again) && /9 notes/.test(again) && J(sent2) === J({ project: "/sample/website", sync: true, id: "ann--elsewhere", repo: "ann/other-place" }) && onRow, J({ still: still.slice(0, 300), kept, sent1, again: again.slice(0, 200), sent2, onRow }));
    await open(STATES.ask, { on: { project: { state: { ...STATES.on, projects: [project("website", { group: "out", state: "out" })] } } } });
    await press("ask:/sample/website"); await press("no:/sample/website"); const outRow = await focusIs("row:/sample/website"), no = (await posts("project"))[0];
    await press("row:/sample/website"); await press("again:/sample/website"); const asksAgain = await focusIs("consent:/sample/website"), n1 = (await posts("project")).length;
    check("private notes page: Leave it out sends no, the project stands under Left out, and syncing it later asks the same question first (nothing is sent before its Yes)", no?.sync === false && no?.id === "ann--website" && no?.repo === REPO.name && outRow && asksAgain && n1 === 1, J({ no, outRow, asksAgain, n1 }));
    await open(STATES.on, { on: { project: { state: { ...STATES.on, projects: [project("apad", { group: "out", state: "out" })] } } } });
    await press("row:/sample/apad"); await press("stop:/sample/apad"); const stopped = await focusIs("row:/sample/apad"), st = (await posts("project"))[0];
    await open(STATES.moved); await press("same:/sample/website"); await pg.waitFor(`window.__notes.calls.some((c)=>c.route==='project')`); const same = (await posts("project"))[0];
    check("private notes page: Stop syncing sends no and leaves the project under Left out; a changed address: Yes, the same notes sends yes with what was shown", st?.sync === false && st?.project === "/sample/apad" && stopped && J(same) === J({ project: "/sample/website", sync: true, id: "ann--website>ann--site", repo: REPO.name }), J({ st, stopped, same }));

    // ---- turning on, the name clash, turning off ----
    const clash = { status: 409, body: { error: "Pocket is already the name of another of your devices (Linux, last seen Dec 19).", sameAs: "bbbbbbbbbbbb" } };
    await open(STATES.off, { on: { on: [clash, { state: STATES.empty }] } });
    await press("on"); const onTop = await focusIs("on-top"), turnOn = String(await pg.ev(`[...document.querySelectorAll('#notes-body > p:not(.m-lead)')].map((e)=>e.textContent).join('|')`)), filled = await pg.ev(`${key("name")}.value`);
    await pg.ev(`(()=>{const i=${key("name")};i.focus();i.value='Pocket';i.dispatchEvent(new Event('input'));return 1})()`);
    await pg.key("Enter", { code: "Enter", vk: 13 }); const onName = (await pg.waitFor(key("same"))) && (await focusIs("name"));
    await press("same"); await pg.waitFor(`/No project has notes yet/.test(document.getElementById('notes-body').innerText)`); const ons = await posts("on"), top = await focusIs("top");
    check("private notes page: turning on says word for word what happens and asks this machine's name (filled in); a name already taken keeps the page, with the reason and It is the same machine, set up again, which names that device", onTop && turnOn === TURN_ON && filled === "Desk" && onName && J(ons) === J([{ on: true, name: "Pocket" }, { on: true, name: "Pocket", sameAs: "bbbbbbbbbbbb" }]) && top, J({ onTop, turnOn, filled, onName, ons, top }));
    await open(STATES.on, { on: { on: { state: STATES.offagain } } });
    await press("off"); const offText = await askYes(), offFocus = await focusIs("on"), offs = await posts("on");
    check("private notes page: turning off asks first, naming this machine, and says which projects will sync again", /on this machine \(Desk\)\?/.test(offText) && J(offs) === J([{ on: false }]) && offFocus && /apad and data-tools/.test(await text()), J({ offText, offs, offFocus }));

    // ---- choosing and undo ----
    const picks: string[] = [];
    for (const [k, keep, versions] of [["keep-here", "here", VERSIONS.both], ["keep-other", "other", VERSIONS.both], ["keep-both", "both", VERSIONS.both], ["keep-other", "other", VERSIONS.deleted]] as [string, string, NotesState][]) {
      await open(STATES.choose, { versions, on: { choose: { state: STATES.undo } } });
      await press("cmp:/sample/website:next-steps.md"); await pg.waitFor(key(k)); const buttons = String(await pg.ev(`[...document.querySelectorAll('.notes-vers button')].map((e)=>e.textContent).join('|')`)), marks = Number(await pg.ev(`document.querySelectorAll('.notes-ver mark').length`));
      await press(k); const at = await focusIs("undo:/sample/website"), c = (await posts("choose"))[0], want = { project: "/sample/website", note: "next-steps.md", keep, here: "1".repeat(40), other: "2".repeat(40) };
      if (!at || J(c) !== J(want) || buttons !== (versions === VERSIONS.deleted ? "Keep the note|Delete it" : "Keep this one|Keep this one") || (versions === VERSIONS.both) !== marks > 0) picks.push(J({ k, at, c, buttons, marks }));
    }
    check("private notes page: here, other, both and delete each send the choice with the two version ids shown; the lines that differ are marked; afterwards the focus is on Undo", picks.length === 0, picks.join("\n"));
    await pg.ev(`(()=>{window.__notes.on.undo={state:${J(STATES.choose)}};window.__notes.on.choose=[{status:409,body:{error:"This note changed again. Look at both versions once more."}}];return 1})()`);
    await press("undo:/sample/website"); await pg.waitFor(key("keep-here")); const reads0 = Number(await pg.ev(`window.__notes.calls.filter((c)=>c.route==='versions').length`));
    await press("keep-here"); await pg.waitFor(`/changed again/.test(document.getElementById('notes-body').innerText) && ${key("keep-here")}`);
    const reads1 = Number(await pg.ev(`window.__notes.calls.filter((c)=>c.route==='versions').length`)), atTop = await focused();
    await push(STATES.on); const left = await pg.waitFor(`${key("sync")}`);
    check("private notes page: Undo opens the comparison again; a note that changed meanwhile is loaded and shown again with the reason; one decided on another device closes the comparison", (await posts("undo")).length === 1 && reads1 === reads0 + 1 && atTop === "top" && left, J({ reads0, reads1, atTop, left }));

    await open(STATES.choose, { versions: VERSIONS.again }); await press("cmp:/sample/website:next-steps.md"); await pg.waitFor(key("keep-both")); const back = (await text()).replace(/\s+/g, " ");
    check("private notes page: a choice taken back: the page says that the note stays as it is, never that the other notes wait", /You took your choice back/.test(back) && !/other notes wait/.test(back), back.slice(0, 500));
    await open(STATES.on); await pg.ev(`(()=>{const s=${key("every")},r=s.parentNode;window.__gone=0;s.focus();new MutationObserver((l)=>{for(const m of l)for(const n of m.removedNodes)if(n===r||n===s)window.__gone++}).observe(document.getElementById('notes-body'),{childList:true,subtree:true});window.__s=s;return 1})()`);
    await push({ ...STATES.on, running: true, every: 60, last: null }); await pg.waitFor(`/Syncing/.test(document.querySelector('.notes-top').textContent)`);
    const list = await js(`[window.__gone, window.__s === ${key("every")}, window.__s.value, document.activeElement === window.__s]`);
    check("private notes page: a new state never takes the \"Sync by itself\" list away, so it stays open; it shows the new time", J(list) === J([0, true, "60", true]), J(list));

    const long = Array.from({ length: 80 }, (_, i) => `- line ${i}`).join("\n");
    await open(STATES.choose, { versions: { ...VERSIONS.both, other: { ...VERSIONS.both.other, text: long } } }); await press("cmp:/sample/website:next-steps.md"); await pg.waitFor(key("text-other"));
    await pg.ev(`(()=>{const e=${key("text-other")};e.focus();e.scrollTop=300;return 1})()`); await push({ ...STATES.choose, last: new Date().toISOString() });
    const reading = await js(`[document.activeElement.dataset.k, ${key("text-other")}.scrollTop]`);
    check("private notes page: a new state while the user reads a long version keeps the place in it and the focus", J(reading) === J(["text-other", 300]), J(reading));
    await open({ ...STATES.ask, projects: [ask("website", { notes: 0, bytes: 0 })] }); await press("ask:/sample/website"); await focusIs("consent:/sample/website");
    const noNotes = (await text()).replace(/\s+/g, " ");
    check("private notes page: the question for a project without notes on this machine says so, and that later ones are sent", noNotes.includes("agent/private (none yet) from this machine (Desk)") && noNotes.includes("as soon as there are some and whenever they change"), noNotes.slice(0, 600));

    // ---- devices, how often, trouble ----
    await open(STATES.on, { on: { device: [{ status: 409, body: { error: "Tower is already the name of another of your devices (Windows, last seen Dec 13)." } }, { state: { ...STATES.on, me: { ...STATES.on.me, name: "Bench" }, devices: STATES.on.devices.map((d: any) => (d.me ? { ...d, name: "Bench" } : d)) } }, {}] } });
    await press("devices"); await press("rename"); await focusIs("newname");
    const typed = async (v: string) => { await pg.ev(`(()=>{const i=${key("newname")};i.value=${J(v)};i.dispatchEvent(new Event('input'));return 1})()`); await press("save"); };
    await typed("Tower"); const refused = await pg.waitFor(`/already the name/.test(document.getElementById('notes-body').innerText) && document.activeElement === ${key("newname")}`);
    await typed("Bench"); const renamed = await focusIs("rename"), everywhere = (await text()).includes("The notes stay on this machine (Bench).");
    await press("remove:bbbbbbbbbbbb"); const rmText = await askYes(); await focusIs("devices"); const devs = await posts("device");
    check("private notes page: a taken name is refused beside the field, a new one shows everywhere, and Remove asks by the device's name", refused && renamed && everywhere && /^Remove Pocket/.test(rmText) && J(devs) === J([{ name: "Tower" }, { name: "Bench" }, { remove: "bbbbbbbbbbbb" }]), J({ refused, renamed, everywhere, rmText, devs }));
    await pg.ev(`(()=>{const s=${key("every")};s.focus();s.value='0';s.dispatchEvent(new Event('change'));return 1})()`); await pg.waitFor(`window.__notes.calls.some((c)=>c.route==='every')`); const every = await posts("every"), options = await js(`[...${key("every")}.options].map((x)=>x.textContent)`);
    await open(STATES.offline, { on: { sync: { state: STATES.on } } }); await pg.ev(`(()=>{window.__notes.hold=true;return 1})()`);
    await press("again"); await pg.waitFor(`/Checking/.test(${key("again")}.textContent)`); await pg.ev(`(()=>{${key("again")}.click();window.__notes.release();return 1})()`);
    const goes = await focusIs("top"), syncs = (await posts("sync")).length;
    check("private notes page: how often (never, 5, 15 minutes, 1 hour) is sent as minutes; Try again shows that it works, a second press adds no call, and the page says that syncing goes on", J(every) === J([{ minutes: 0 }]) && options.length === 4 && goes && syncs === 1 && /goes on/.test(String(await pg.ev(`document.getElementById('notes-say').textContent`))), J({ every, options, goes, syncs }));
    await open(STATES.on); await pg.ev(`(()=>{window.__notes.fail=true;return 1})()`); await press("sync"); const failed = await pg.waitFor(`/APAD may have stopped/.test(document.getElementById('notes-body').innerText)`);
    await pg.ev(`(()=>{document.querySelector('#menu .m-go[data-page=health]').click();document.getElementById('nav-notes-go').click();return 1})()`); const lostLine = await pg.waitFor(`!document.getElementById('notes-err').hidden`);
    await pg.ev(`(()=>{window.__notes.fail=false;document.getElementById('notes-retry').click();return 1})()`); const healed = await pg.waitFor(`document.getElementById('notes-err').hidden`);
    check("private notes page: APAD not answering is said beside the button, and at the top when the page loads, with Try again", failed && lostLine && healed, J({ failed, lostLine, healed }));

    // ---- names from elsewhere are text; the list keeps up while the user types; the keyboard reaches everything ----
    const evil = `<img src=x onerror="window.__evil=1"><b>x</b>`;
    await open({ ...STATES.on, devices: [STATES.on.devices[0], { ...STATES.on.devices[1], name: evil }], projects: [ask(evil, { others: ["bbbbbbbbbbbb"], left: [{ note: evil, why: evil }] }), project(`p${evil}`, { text: evil, undo: { note: evil, text: evil }, left: [{ note: evil, why: evil }] }), project("website", { group: "needs", state: "choose", choose: [{ note: evil }] })] }, { versions: { here: { ...VERSIONS.both.here, text: evil }, other: { ...VERSIONS.both.other, device: evil, text: `${evil}\n<script>1</script>` }, bothAs: evil } });
    const none = () => pg.ev(`!window.__evil && !document.querySelector('#notes-body img, #notes-body script, #notes-body b b, .notes-n b')`);
    await press("devices"); await press(`row:/sample/p${evil}`); await press(`ask:/sample/${evil}`); await focusIs(`consent:/sample/${evil}`); const clean1 = await none(), shows = (await text()).includes(evil);
    await press(`cmp:/sample/website:${evil}`); await pg.waitFor(key("keep-both")); const clean2 = await none();
    check("private notes page: project, note and device names that hold HTML are shown as text, everywhere", clean1 === true && clean2 === true && shows, J({ clean1, clean2, shows }));
    await open(STATES.many); await press("devices"); await press("row:/sample/apad"); await pg.ev(`(()=>{${key("find")}.focus();return 1})()`); await pg.type("docs"); await pg.waitFor(`document.querySelectorAll('#notes-body .notes-row').length === 1`);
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
 *  choice, its undo, a yes taken back and a rename, as a user does it. Nothing is staged here. */
export async function notesDevicesChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, base = join(o.tmp, "notes-devices"); mkdirSync(base, { recursive: true });
  const F = notesFixture(base), pages: Page[] = [], bad: string[] = [], own: Record<string, RegExp> = { Desk: /this machine \((?!Desk\)|Attic\))/, Pocket: /this machine \((?!Pocket\))/ };
  try {
    const desk = F.device("Desk"), pocket = F.device("Pocket"), ID = "ann--website", web = F.project(desk.root, "website", "https://github.com/ann/website.git"), web2 = F.project(pocket.root, "website", "git@github.com:ann/website.git");
    F.put(F.notesOf(web), { "next-steps.md": "- first\n", ".gitignore": "*\n" });
    /** a device's page, with the menu's Private notes open */
    const page = async (d: Dev, w: number, h: number, mobile: boolean) => {
      await d.start(); const pg = await b.page(`${d.s.base}/?token=${encodeURIComponent(d.s.token)}`, INIT); pages.push(pg); await pg.viewport(w, h, mobile ? 2 : 1, mobile);
      await pg.waitFor(`document.getElementById('apad-menu') && !document.body.classList.contains('locked') && window.__events && window.__events.readyState === 1`);
      await pg.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();document.getElementById('apad-menu').click();return 1})()`);
      const nav = await pg.waitFor(`!document.getElementById('nav-notes-go').hidden && document.getElementById('nav-notes').textContent === 'off'`); await pg.ev(`(()=>{document.getElementById('nav-notes-go').click();return 1})()`);
      const key = (k: string) => `[...document.querySelectorAll('#notes-body [data-k]')].find((e)=>e.dataset.k===${J(k)})`, text = async () => String(await pg.ev(`document.getElementById('notes-body').innerText`)).replace(/\s+/g, " ");
      const look = async (at: string) => { const t = await text(), m = String(await pg.ev(MEASURE)), n = own[d.name].exec(t); if (m || n) bad.push(`${d.name}, ${at}: ${m} ${n ? n[0] : ""}`); return t; };
      const press = async (k: string) => { if (!(await pg.waitFor(`${key(k)} && ${key(k)}.getAttribute('aria-disabled') !== 'true'`))) throw new Error(`${d.name}: no ${k}: ${(await text()).slice(0, 900)}`); await pg.ev(`(()=>{const e=${key(k)};e.focus();e.click();return 1})()`); };
      const says = (re: RegExp) => pg.waitFor(`${re}.test(document.getElementById('notes-body').innerText.replace(/\\s+/g,' '))`), sync = async () => { await press("sync"); await pg.waitFor(`${key("sync")} && ${key("sync")}.getAttribute('aria-disabled') !== 'true' && !/Syncing/.test(document.querySelector('.notes-top').textContent)`); };
      return { pg, nav, key, text, look, press, says, sync, on: async () => { await press("on"); await pg.waitFor(key("name")); const name = String(await pg.ev(`${key("name")}.value`)), t = await look("turning on"); await press("on-yes"); const ok = await says(/Turn off private notes/); return { name, t, ok }; } };
    };
    const D = await page(desk, 1280, 800, false), a = await D.on(), a1 = await D.says(/Needs you \(1\) website 1 note · waiting for your answer/i), none = F.branches().length;
    await D.press(`ask:${web}`); await D.pg.waitFor(D.key(`yes:${web}`)); const a2 = await D.look("the question"), before = F.branches().length; await D.press(`yes:${web}`);
    const a3 = await until(() => F.there(ID, "next-steps.md") === "- first"), a4 = await D.says(/On\. Your notes are in step\..*Syncing \(1\)/i); await D.look("syncing");
    check("private notes, two devices: turned on with the name filled in, one project asks, nothing is on GitHub before its yes, and its note is after it", D.nav && a.name === "Desk" && a.ok && a1 && none === 0 && before === 0 && /from this machine \(Desk\) to your private GitHub repository ann\/apad-private-notes/.test(a2) && a3 && a4, J({ a, a1, none, before, a2: a2.slice(0, 900), a3, a4, now: (await D.text()).slice(0, 900) }));

    const P = await page(pocket, 390, 844, true), c = await P.on(), c1 = await P.says(/website 0 notes · waiting for your answer/); await P.press(`ask:${web2}`); await P.pg.waitFor(P.key(`yes:${web2}`)); const c2 = await P.look("the question"), quiet = F.read(join(F.notesOf(web2), "next-steps.md")); await P.press(`yes:${web2}`);
    const c3 = await until(() => F.read(join(F.notesOf(web2), "next-steps.md")) === "- first\n"), c4 = await P.says(/On\. Your notes are in step\./); await P.look("syncing");
    check("private notes, two devices: the other one asks for itself, names the device that has notes of the project, and gets them after its yes", c.name === "Pocket" && c.ok && c1 && /Desk already keeps notes of this project there\./.test(c2) && quiet === "" && c3 && c4, J({ c, c1, c2: c2.slice(0, 900), quiet, c3, c4, now: (await P.text()).slice(0, 900) }));

    F.put(F.notesOf(web), { "next-steps.md": "- from the desk\n" }); await D.sync(); F.put(F.notesOf(web2), { "next-steps.md": "- from the pocket\n" }); await P.sync();
    const cmp = `cmp:${web2}:next-steps.md`, d1 = await P.says(/Needs you \(1\) website.*other notes wait until you choose/i); await P.look("a note to choose"); await P.press(cmp); await P.pg.waitFor(P.key("keep-both")); const d2 = await P.look("comparing"); await shot(P.pg, "notes-devices-compare");
    await P.press("keep-other"); const d3 = await P.says(/Kept the version of Desk\. Your other devices get this at their next sync\./), d4 = F.read(join(F.notesOf(web2), "next-steps.md")); await P.look("chosen");
    check("private notes, two devices: the same note changed on both: both versions side by side under their devices' names; the one kept is the note", d1 && /changed on this machine \(Pocket\) and on Desk before they synced/.test(d2) && d2.includes("- from the desk") && d2.includes("- from the pocket") && d3 && d4 === "- from the desk\n", J({ d1, d2: d2.slice(0, 900), d3, d4 }));

    await P.press(`undo:${web2}`); await P.pg.waitFor(P.key("keep-both")); const e1 = await P.look("comparing again"); await P.press("keep-both"); const e2 = await P.says(/Kept both, as two notes\./); await P.sync(); await P.says(/Your notes are in step/); await D.sync();
    const two = (p: string) => [F.read(join(F.notesOf(p), "next-steps.md")), F.read(join(F.notesOf(p), "next-steps (from Desk).md"))], e3 = await until(() => J(two(web)) === J(["- from the pocket\n", "- from the desk\n"]));
    check("private notes, two devices: Undo compares again and says that the note stays as it is; both kept are two notes, on both devices", /You took your choice back/.test(e1) && !/other notes wait/.test(e1) && e2 && e3 && J(two(web2)) === J(two(web)), J({ e1: e1.slice(0, 600), e2, two: [two(web), two(web2)] }));

    await D.press("devices"); await D.press("rename"); await D.pg.waitFor(D.key("newname")); await D.pg.ev(`(()=>{const i=${D.key("newname")};i.value='Attic';i.dispatchEvent(new Event('input'));return 1})()`); await D.press("save"); const f1 = await D.says(/The notes stay on this machine \(Attic\)\./); await D.look("renamed");
    await P.sync(); await P.press("devices"); const f2 = await P.says(/Your devices \(2\).*Attic (Linux|Windows|macOS|another system)/), f3 = await P.look("the devices");
    check("private notes, two devices: a rename shows on the other one after its next sync, by the new name only", f1 && f2 && !/\bDesk\b/.test(f3), J({ f1, f2, f3: f3.slice(-700) }));

    await P.sync(); const t0 = F.tip(ID); await P.press(`row:${web2}`); await P.press(`stop:${web2}`); const g1 = await P.says(/Left out \(1\) website \d notes · not sent from this machine \(Pocket\)/i); F.put(F.notesOf(web2), { "next-steps.md": "- never sent\n" }); await P.sync(); await P.look("left out");
    check("private notes, two devices: a yes taken back: the project stands under Left out, a later change is not sent, the notes stay", g1 && t0 !== "" && F.tip(ID) === t0 && F.read(join(F.notesOf(web2), "next-steps.md")) === "- never sent\n", J({ g1, now: (await P.text()).slice(0, 700) }));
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
