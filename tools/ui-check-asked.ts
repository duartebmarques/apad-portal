// D123 (n) for ./apad uicheck: a report asked for in a session, on the pages (#rq in web/app.js). A real server, two real sessions
// of a stand-in Claude Code that runs APAD's own command and hooks as Claude Code does and notes each key it gets, and the
// stand-in GitHub. Alone: bun tools/ui-check-asked.ts [--shots <folder>].
//  arrives: the page that shows the session opens the report beside the terminal while the person types on: every key (Enter,
//           Space, Tab, Escape too) reaches the terminal, none the report, nothing is posted, the terminal is not covered. A
//           page with another session, one with none, a phone, and a page opened later get one line that leads there.
//  question: joined with a problem APAD had recorded, it asks first whether that is the same one, by the user's own words, with two equal
//           answers; "Yes" leads to what APAD recorded, which says that the user's answers are not in it, "No" to the answers alone.
//  answers: It is another problem gives the report with the answers alone; the post is exactly what was shown; then the request is gone
//           from every page and reports are still off; Don't send this one and its Undo; Hide, the line, put away, the menu.
//  staged:  the server's other answers (cannot be sent, refused, slow), in their words, at 1280, 390 and 360.
//  asks:    a turn that perhaps asked for a report leaves one line there, that can be closed and opens the form.
import "./help";
import { HOOK_ARGV, NO_AGENTS } from "./suite";
import { until } from "./wait";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { githubStandIn } from "./github-standin";
import { FaultJournal, places, reportVocab } from "../server/faults";
import { originRepo } from "../server/reports";
import { NOT_THE_PAGE } from "../server/reports-api";
import { askCommand } from "../server/report-ask";
import { safetyAnswered } from "./safety-answered";
import { startTestServer } from "./test-server";
import { cardPress, cardSays, hidePanel, menuButton, menuNews, openMenu, openMenuPage, showPanel } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify, WIN = process.platform === "win32";
// in the page before its scripts: the requests it makes, an answer held back or replaced once, nothing ever opened
const INIT = `(()=>{const f=window.fetch;window.__calls=[];window.__opened=[];window.open=(u)=>{window.__opened.push(String(u));return null};window.__stage={};
  window.fetch=async(u,o)=>{const p=String(u).split('?')[0],s=window.__stage[p];window.__calls.push(p);if(s&&s.hold)await new Promise((k)=>{s.let=k});if(s&&s.answer)return new Response(JSON.stringify(s.answer),{status:s.status||200,headers:{'content-type':'application/json'}});return f(u,o)}})();`;
const LINE = `(document.getElementById('rq-line').checkVisibility()?document.getElementById('rq-say').textContent+' | '+document.getElementById('rq-go').textContent:'')`;
const OPEN = `document.getElementById('rq-open').checkVisibility()`, READY = `(${OPEN}&&!!document.querySelector('#rq .rep-pv')&&!/Preparing/.test(document.getElementById('rq').textContent))`;
const SAYS = `document.getElementById('rq').innerText.replace(/\\s+/g,' ')`, TYPING = `document.activeElement===document.querySelector('.xterm-helper-textarea')`;
const press = (sel: string) => `(()=>{const e=document.querySelector(${J(sel)});if(!e||!e.checkVisibility())return false;e.click();return true})()`;

export async function askedPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; apadDir: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, APAD_DIR = o.apadDir, S = join(o.tmp, "asked"), home = join(S, "home"), st = join(S, "state"), root = join(S, "projects"), jobs = join(S, "jobs"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts");
  for (const d of [home, st, jobs, join(root, "greenhouse"), join(root, "tide-tables")]) mkdirSync(d, { recursive: true });
  const repo = originRepo(APAD_DIR, APAD_DIR), v = reportVocab(APAD_DIR, st), cmd = askCommand();
  if (!repo || !v || !cmd) { check("a report asked for in a session: this checkout can make reports", false, J([repo, !!v, cmd])); return; }
  const gh = githubStandIn(); gh.setLogin(repo.split("/")[0]);
  writeFileSync(fake, `${NO_AGENTS}${HOOK_ARGV}const a = process.argv.slice(2), fs = require("node:fs"), path = require("node:path"), dir = ${J(jobs)}, WIN = process.platform === "win32", here = path.basename(process.cwd());
if (a.includes("--version")) { console.log("2.1.340 (Claude Code)"); process.exit(0); }
if (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Options:\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt-file\\n  --append-system-prompt\\n  --allowedTools\\n  --disallowedTools\\n  --setting-sources\\n  --remote-control [name]\\nCommands:\\n  setup-token\\n  auth"); process.exit(0); }
const at = a.indexOf("--settings"), st = at < 0 ? {} : JSON.parse(a[at + 1].startsWith("{") ? a[at + 1] : fs.readFileSync(a[at + 1], "utf8")), line = path.join(dir, here + ".typed");
const run = (h, input) => { const r = Bun.spawnSync(hookArgv(h), { stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", windowsHide: true }); return { code: r.exitCode, out: r.stdout.toString().trim() }; };
let typed = "", cols = 0; const wrap = (t, w) => { const out = []; let l = ""; for (const x of t.split(" ")) { if (l && (l + " " + x).length > w) { out.push(l); l = "  " + x; } else l = l ? l + " " + x : x; } out.push(l); return out; };
const draw = () => { cols = Math.max(20, process.stdout.columns || 80); process.stdout.write("\\x1b[2J\\x1b[H" + [...wrap("> The watering plan for next week, please", cols - 1), "", ...wrap("\\u25cf I read the four beds and the forecast. Beds one and three need water on Monday and Thursday, bed two only once, and bed four can wait until the rain on Friday.", cols - 1), "", ...wrap("\\u25cf Now I write the plan down and compare it with last week.", cols - 1), "", "\\u2500".repeat(cols - 1), "> " + typed.replace(/[^ -~]/g, "").slice(-(cols - 4))].join("\\r\\n")); };
draw(); process.stdin.setRawMode?.(true); process.stdin.on("data", (d) => { fs.appendFileSync(line, d); typed += d.toString().replace(/\\r/g, " "); draw(); }); fs.writeFileSync(path.join(dir, here + ".up"), "1");
setInterval(() => { if ((process.stdout.columns || 80) !== cols) draw(); for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".job"))) { let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { continue; } if (j.in !== here) continue; fs.rmSync(path.join(dir, f));
  const r = j.event ? (st.hooks?.[j.event] ?? []).flatMap((g) => g.hooks).map((h) => run(h, JSON.stringify({ hook_event_name: j.event, cwd: process.cwd(), ...j.input }))) : run({ command: j.command }, ""); const o = path.join(dir, f.replace(/job$/, "out")); fs.writeFileSync(o + ".tmp", JSON.stringify(r)); fs.renameSync(o + ".tmp", o); } }, 50);
`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n## GitHub\n- artifact_copies: no\n- token: ${["fake", "asked", "page", "token", "0123456789abcdef"].join("-")}\n`);
  // what APAD had recorded: one problem of the notes, some minutes ago
  const jn = new FaultJournal(st, places(), v), fn = [...readFileSync(join(APAD_DIR, "server", "notes.ts"), "utf8").matchAll(/function ([A-Za-z_$][\w$]*)/g)].map((m) => m[1]).find((f) => v.words.has(f))!;
  const known = jn.add({ v: 1, source: "server", kind: "exception", errorClass: "TypeError", errno: "", message: "x is not a function", frames: [`${join(APAD_DIR, "server", "notes.ts")}:${fn}`], where: "", time: Date.now() - 300_000 }, "run-a", Date.now() - 300_000); jn.flush();
  const env: Record<string, string> = { ...process.env as any, APAD_TEST: "1", APAD_TEST_GH: "none", APAD_TEST_GITHUB_API: gh.url, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_FAULT_POLL_MS: "200",
    APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" };
  if (!existsSync(join(APAD_DIR, "agentic-pipeline-playbook", "templates", "project"))) env.APAD_PLAYBOOK_DIR = join(APAD_DIR, "server", "fixtures", "playbook");
  for (const k of ["CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "APAD_USAGE_DIR", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
  let proc: Bun.Subprocess | null = null, log = "", base = "", tok = "", k = 0; const pages: Page[] = [];
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { authorization: "Bearer " + tok, "content-type": "application/json", origin: base }, body: body === undefined ? undefined : J(body) }); return { status: r.status, j: await r.json().catch(() => null) as any }; };
  const read = (f: string) => { try { return readFileSync(join(jobs, f), "utf8"); } catch { return ""; } }, typed = (where: string) => read(`${where}.typed`);
  const does = async (where: string, x: object) => { const id = `j${k++}`; writeFileSync(join(jobs, `${id}.tmp`), J({ in: where, ...x })); renameSync(join(jobs, `${id}.tmp`), join(jobs, `${id}.job`)); await until(() => !!read(`${id}.out`)); return JSON.parse(read(`${id}.out`) || "null"); };
  const asks = async (where: string, part: string, what: string) => { const r = await does(where, { command: `${cmd} --part ${part} --what ${what}` }); if (r?.code !== 0) throw new Error(`the command handed nothing over: ${J(r)}`); };
  const requests = async () => (await call("GET", "/api/reports")).j.requests as any[], posts = () => gh.seen.filter((x) => x.host === "api" && x.method === "POST");
  const page = async (id: string, w = 1280, h = 800, dpr = 1, mobile = false) => {
    const p = await b.page(`${base}/?token=${encodeURIComponent(tok)}`, INIT); pages.push(p); await p.viewport(w, h, dpr, mobile); if (mobile) await p.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await p.waitFor(`${menuButton} && !document.body.classList.contains('locked')`, 10000); if (id) { await p.waitFor(`window.apad.attachId(${J(id)})`, 10000); await p.waitFor("window.apad.terminalReady()", 10000); } await p.ev(`(()=>{${hidePanel};return 1})()`); return p;
  };
  const json = async (p: Page, js: string) => JSON.parse(String(await p.ev(`JSON.stringify(${js})`)));
  const keys = async (p: Page) => { await p.type("go on\n"); await p.key(" ", { code: "Space", vk: 32, text: " " }); await p.key("Tab", { vk: 9 }); await p.key("Escape", { vk: 27 }); await p.key("Enter", { vk: 13, text: "\r" }); };
  /** the terminal and what stands beside or above it do not lie on each other, and nothing is cut off or too small for a finger */
  const LAYOUT = `(()=>{const r=(id)=>document.getElementById(id).getBoundingClientRect(),q=r('rq'),t=r('term'),o=document.getElementById('rq'),seen=(e)=>e.checkVisibility();
    return {cover:${OPEN}&&innerWidth<1180?0:Math.max(0,Math.min(q.right,t.right)-Math.max(q.left,t.left))*Math.max(0,Math.min(q.bottom,t.bottom)-Math.max(q.top,t.top)),term:[Math.round(t.width),Math.round(t.height)],
    wide:[...o.querySelectorAll('*')].filter((e)=>seen(e)&&(e.getBoundingClientRect().right>Math.min(innerWidth,q.right)+0.5||(e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).display!=='inline'))).map((e)=>e.id||e.className||e.tagName),
    small:innerWidth>720?[]:[...o.querySelectorAll('button,summary,.rep-pv-lead > a')].filter((e)=>seen(e)&&e.getBoundingClientRect().height<43.5).map((e)=>e.id||e.textContent)}})()`;
  const layout: string[] = [], laid = async (p: Page, name: string) => { await Bun.sleep(150); const m = await json(p, LAYOUT); if (m.cover || m.wide.length || m.small.length || m.term[1] < 200) layout.push(`${name}: ${J(m)}`); return m; };
  /** the report over a phone's session, whole: on a screen long enough for it */
  const whole = async (q: Page, name: string, w = 360) => {
    let h = 740; await q.viewport(w, h, 3, true); await Bun.sleep(200);
    for (let i = 0; i < 4; i++) { const more = Number(await q.ev(`(()=>{const e=document.getElementById('rq-open');return e.scrollHeight-e.clientHeight})()`)); if (more <= 0) break; h += more + 4; await q.viewport(w, h, 3, true); await Bun.sleep(150); }
    await shot(q, `${name}-${w}`); await q.viewport(w, 740, 3, true); await Bun.sleep(150);
  };
  /** over the session: none of the terminal's keys to be seen or hit, no key that goes to it */
  const OVER = `(()=>{const k=document.getElementById('keys'),r=k.getBoundingClientRect(),hit=document.elementFromPoint(innerWidth/2,innerHeight-20),t=document.getElementById('term').getBoundingClientRect();return {keys:getComputedStyle(k).display!=='none'&&k.checkVisibility({checkVisibilityCSS:true}),hit:!!hit&&!!hit.closest('#rq'),inert:document.getElementById('term').inert,term:[Math.round(t.width),Math.round(t.height)],hides:[...document.querySelectorAll('button')].filter((b)=>b.textContent.trim()==='Hide'&&b.checkVisibility({checkVisibilityCSS:true})).length}})()`;
  try {
    safetyAnswered(st, cfg); writeFileSync(join(st, "remote-control-notice-seen"), "seen\n"); // no other note over the terminals
    const s = await startTestServer({ config: cfg, state: st, env, onProc: (p) => { proc = p; }, onLog: (t) => { log = (log + t).slice(-3000); } }).catch((e) => e as Error);
    if (s instanceof Error) { check("a report asked for in a session: the test server started", false, s.message); return; }
    base = s.base; tok = s.token; await until(async () => !!(await call("GET", "/api/claude")).j?.version);
    const A = (await call("POST", "/api/sessions", { path: join(root, "greenhouse") })).j.session.id as string, B = (await call("POST", "/api/sessions", { path: join(root, "tide-tables") })).j.session.id as string;
    await until(() => !!read("greenhouse.up") && !!read("tide-tables.up"));

    // ---- it arrives, while the person types ----
    const p = await page(A), other = await page(B), none = await page(""), phone = await page(A, 390, 844, 2, true);
    const before = await json(p, LAYOUT); await shot(p, "session-before-a-request-1280");
    await p.send("Page.bringToFront"); await p.ev("window.apad.term.focus();1"); await p.type("yes "); // as a person in the middle of a sentence
    // whoever presses the leading button the moment it appears meant the page before
    await p.ev(`(()=>{window.__early=0;new MutationObserver(()=>{const e=document.querySelector('#rq .rep-pv-same');if(e&&!window.__early){window.__early=1;e.click()}}).observe(document.getElementById('rq-body'),{childList:true,subtree:true});return 1})()`);
    await asks("greenhouse", "notes", "stuck");
    const came = await p.waitFor(READY, 15000), hold = await p.ev(TYPING); await keys(p); await until(() => /yes go on\r \t\x1b\r/.test(typed("greenhouse")));
    const at1 = await json(p, `{says:${SAYS},typing:${TYPING},open:${OPEN},send:window.__calls.filter((c)=>c==='/api/reports/send').length,early:window.__early,cols:window.apad.term.cols,title:document.querySelectorAll('#rq .rep-t').length,first:document.querySelector('#rq-body').innerText.trim().split('\\n')[0],lead:document.querySelectorAll('#rq .rep-pv-send, #rq .rep-pv-lead').length,ticket:window.__calls.filter((c)=>c==='/api/reports/ticket').length,two:[...document.querySelectorAll('#rq .rep-pv-two button')].map((b)=>{const s=getComputedStyle(b),r=b.getBoundingClientRect();return [b.textContent,s.backgroundColor,s.fontWeight,Math.round(r.width),Math.round(r.height)]})}`), m1 = await laid(p, "open at 1280");
    check("a report asked for in a session opens beside its terminal in the page that shows it: the keyboard stays with the terminal, every key typed (letters, Enter, Space, Tab, Escape) reaches the session and none the report, a press at the moment it appears posts nothing, and the terminal is made narrower, not covered",
      came && hold === true && at1.typing && at1.open && /yes go on\r \t\x1b\r/.test(typed("greenhouse")) && at1.send === 0 && at1.early === 1 && !posts().length && m1.cover === 0 && m1.term[0] < before.term[0] - 300 && m1.term[0] > 400, J({ came, hold, at1, typed: typed("greenhouse"), m1, before }));
    const r1 = (await requests())[0];
    const eq = at1.two.length === 2 && J(at1.two[0].slice(1)) === J(at1.two[1].slice(1));
    check("joined with a problem APAD had recorded it asks first, by the user's own words and without a heading that repeats them, whether that is the same one: what they said, what APAD recorded and when, two answers of the same look and size; no report and no button that posts stands there yet, and GitHub was not asked",
      r1?.sig === known && r1.found && !r1.same && at1.title === 0 && at1.first === "You said: it hangs (Private notes)." && /You said: it hangs \(Private notes\)\. APAD recorded an error in the connection to GitHub (at|on) .+ Is it the same problem\? Yes, the same problem No, another problem/.test(at1.says) && eq && at1.lead === 0 && at1.ticket === 0 && !/Who can read it/.test(at1.says), J({ r1, at1 }));
    await shot(p, "session-question-arrived-1280");
    // the same question on a phone, open while it is answered on the other page
    await phone.send("Page.bringToFront"); await phone.waitFor(`/Review$/.test(${LINE})`, 10000); await phone.ev(press("#rq-go")); const askPhone = await phone.waitFor(`${OPEN}&&!!document.querySelector('#rq .rep-pv-same')`, 8000);
    for (const [w, h, d] of [[360, 740, 3], [390, 844, 2]] as const) { await phone.viewport(w, h, d, true); await Bun.sleep(200); await laid(phone, `the question at ${w}`); if (w === 360) await whole(phone, "session-question-opened"); }
    await p.send("Page.bringToFront"); const yes = async (q: Page) => { await q.ev(press("#rq .rep-pv-same")); return q.waitFor(`${READY}&&!!document.querySelector('#rq .rep-pv-send')`, 10000); };
    await Bun.sleep(1000); const said = await yes(p), rs = (await requests())[0], as = await json(p, `{says:${SAYS},title:document.querySelector('#rq .rep-t').textContent,btn:(document.querySelector('#rq .rep-pv-send')||{}).textContent,in:document.getElementById('rq').contains(document.activeElement),on:document.activeElement.className}`);
    check("Yes, the same problem: the report of what APAD recorded comes, says plainly that the user's own answers are not in the message, and keeps the way back; nothing is posted by the answer, which the server keeps", said && rs?.same === true && as.title === "An error in the connection to GitHub" && /You said that this is your problem \(it hangs\)\. Your own answers are not in the message/.test(as.says) && /It is another problem/.test(as.says) && /Nothing is posted until you press the button that says so/.test(as.says) && /^Post publicly as /.test(as.btn) && as.in && !/send/.test(as.on) && !posts().length, J({ said, rs, as }));
    const told = await phone.waitFor(`/Your own answers are not in the message/.test(${SAYS})&&!document.querySelector('#rq .rep-pv-same')`, 10000), stays = await phone.ev(`!!document.querySelector('#rq .rep-pv-send')`); await phone.ev(press("#rq-hide"));
    check("the question open on a phone goes by itself once it is answered on another page, and the report stands there", askPhone && told && stays === true, J({ askPhone, told, stays })); await p.send("Page.bringToFront");
    await laid(p, "the same, at 1280"); await shot(p, "session-report-arrived-1280"); await p.viewport(1280, 1900); await Bun.sleep(300); await shot(p, "session-report-arrived-whole-1280"); await p.viewport(1280, 800); await Bun.sleep(200);

    // ---- everywhere else one line ----
    for (const [q, n] of [[other, "session-of-another-project-line-1280"], [none, "no-session-line-1280"], [phone, "a phone's line"]] as const) { await q.send("Page.bringToFront"); await q.waitFor(`${LINE}!==''`, 10000); await laid(q, n); if (q !== phone) await shot(q, n); }
    const lines = [await other.ev(LINE), await none.ev(LINE), await phone.ev(LINE)], stay = [await other.ev(TYPING), await phone.ev(OPEN)];
    await phone.ev("window.apad.term.focus();1"); const len = typed("greenhouse").length; await phone.type("ok\n"); await until(() => typed("greenhouse").length >= len + 3);
    check("a page with another session, one with none and a phone get one line that leads there; the line takes no keyboard and covers nothing, and on a phone the session goes on",
      lines[0] === "greenhouse: the report on APAD you asked for is ready: it hangs. Nothing is posted yet. | Review" && lines[1] === lines[0] && /^The report on APAD you asked for is ready: it hangs\. Nothing is posted yet\. \| Review$/.test(String(lines[2])) && stay[0] === true && stay[1] === false && typed("greenhouse").endsWith("ok\r"), J({ lines, stay }));
    await phone.ev(`(()=>{${showPanel};return 1})()`); await Bun.sleep(450); const card = String(await phone.ev(cardSays)); await phone.viewport(360, 740, 3, true); await Bun.sleep(200); await shot(phone, "list-of-projects-notice-360"); await phone.ev(`(()=>{${hidePanel};return 1})()`); await Bun.sleep(500); await laid(phone, "line at 360"); await shot(phone, "session-line-360");
    const free = await json(phone, OVER); await phone.ev(`(()=>{${showPanel};${cardPress};return 1})()`); const lies: any[] = [], byCard = await phone.waitFor(`${READY}&&document.getElementById('rq-hide').getBoundingClientRect().top>60&&document.getElementById('rq').contains(document.activeElement)&&!document.body.classList.contains('panel-open')`, 10000);
    for (const [w, h, d] of [[360, 740, 3], [390, 844, 2]] as const) { await phone.viewport(w, h, d, true); await Bun.sleep(200); await laid(phone, `open at ${w}`); if (w === 360) { lies.push(await json(phone, OVER)); await whole(phone, "session-report-opened"); } }
    // a key pressed there, as with a keyboard at the phone: Tab, then letters, reach nothing of the session
    const len2 = typed("greenhouse").length; await phone.ev("window.apad.term.focus();1"); await phone.type("x"); await phone.key("Tab", { vk: 9 }); await phone.type("y");
    await phone.viewport(360, 740, 3, true); await phone.ev(press("#rq-hide")); await Bun.sleep(200); const hid = await json(phone, `[${OPEN},${LINE}]`); lies.push(await json(phone, OVER)); await phone.ev("window.apad.term.focus();1"); await phone.type("z"); await until(() => typed("greenhouse").length > len2);
    check("a phone's report lies over the session: the terminal's keys are gone while it is open, one button says Hide, no key reaches the session; Hide brings the keys, the typing and the terminal's size back", free.keys && !free.inert && !lies[0].keys && lies[0].hit && lies[0].inert && lies[0].hides === 1 && lies[1].keys && !lies[1].inert && typed("greenhouse").slice(len2) === "z" && J(lies[1].term) === J(free.term), J({ free, lies, typed: typed("greenhouse").slice(len2) }));
    check("a phone's list of projects says it too, and leads to the report over the session; Hide brings the session and the line back", /is ready/.test(card) && / \| Review$/.test(card) && byCard && !hid[0] && /Review$/.test(hid[1]), J({ card, byCard, hid }));

    // ---- It is another problem, then the post; the same report is open on another page meanwhile ----
    await p.send("Page.bringToFront"); await p.ev(press("#rq .rep-pv-none")); const plain = await p.waitFor(`${READY}&&/no record of this problem/.test(${SAYS})`, 10000), r2 = (await requests())[0];
    const at2 = await json(p, `{says:${SAYS},in:document.getElementById('rq').contains(document.activeElement),on:document.activeElement.className}`); await p.key("Enter", { vk: 13, text: "\r" });
    check("It is another problem: the report then holds only the user's answers, and does not offer it again; nothing is posted by it, and Enter where the keyboard now stands does nothing", plain && r2.sig !== known && !r2.found && !/It is another problem/.test(at2.says) && /A problem you reported: It hangs/.test(at2.says) && at2.in && !/send/.test(at2.on) && !posts().length, J({ plain, r2, at2 })); await shot(p, "session-report-with-the-answers-alone-1280");
    const shown = await json(p, `[document.querySelector('#rq .rep-pv-title').textContent,document.querySelector('#rq .rep-pv-body').textContent]`);
    await phone.send("Page.bringToFront"); const renewed = await phone.waitFor(`/Review$/.test(${LINE})`, 8000); await phone.ev(press("#rq-go")); const twice = await phone.waitFor(`${READY}&&/no record of this problem/.test(${SAYS})&&!!document.querySelector('#rq .rep-pv-send')`, 10000);
    await p.send("Page.bringToFront"); await p.waitFor(`document.querySelector('#rq .rep-pv-send')`, 5000); await p.ev(press("#rq .rep-pv-send")); const done = await p.waitFor(`document.querySelector('#rq .rep-note')&&document.querySelector('#rq .rq-ok')`, 10000), at3 = await json(p, `{says:${SAYS},link:(document.querySelector('#rq .rep-note a')||{}).textContent,in:document.getElementById('rq').contains(document.activeElement)}`), sent = posts().filter((x) => /\/issues$/.test(x.path)), list = (await call("GET", "/api/reports")).j;
    check("the button posts once and exactly what was shown; the panel says so with the way to the issue, reports stay off, and the request is gone", done && sent.length === 1 && J([JSON.parse((sent[0] as any).body).title, JSON.parse((sent[0] as any).body).body]) === J(shown) && /Posted publicly as issue #\d+/.test(at3.says) && /still off/.test(at3.says) && at3.link === "issue #" + /issue #(\d+)/.exec(at3.says)![1] && at3.in && list.mode === "off" && !list.requests.length, J({ done, at3, sent: sent.length, shown, body: (sent[0] as any)?.body, left: list.requests })); await laid(p, "posted"); await shot(p, "session-report-posted-1280");
    await p.ev(press("#rq .rq-ok")); const back = await p.waitFor(`document.getElementById('rq').hidden&&${TYPING}`, 5000);
    // told by the server: nobody looks at these pages
    const cleared = await other.waitFor(`document.getElementById('rq').hidden`, 8000) && await none.waitFor(`document.getElementById('rq').hidden`, 8000), dealt = await phone.waitFor(`/Posted publicly as issue #\\d+, on another page of APAD\\. Want to say more\\? Write it on issue #\\d+; anyone can read it\\. OK$/.test(${SAYS})&&!!document.querySelector('#rq .rep-note a')&&!document.querySelector('#rq .rep-pv')`, 8000), dealtSays = await phone.ev(SAYS);
    await phone.send("Page.bringToFront"); await laid(phone, "dealt with elsewhere"); await whole(phone, "session-report-dealt-with-on-another-page"); await phone.viewport(390, 844, 2, true); await phone.ev(press("#rq .rq-ok")); const freed = await phone.waitFor(`document.getElementById('rq').hidden`, 5000);
    check("OK gives the page back to the session and the keyboard to its terminal; the server tells the other pages: their line is gone without anybody looking, and one where the same report was open offers no post any more and says whether it is public, with the way there", back && renewed && twice && cleared && dealt && freed, J({ back, renewed, twice, cleared, dealt, dealtSays, freed }));

    // ---- a page opened later; Hide, put away, the menu; the user's no and its undo ----
    await other.close(); await asks("tide-tables", "usage", "wrong-result"); await until(async () => (await requests()).length === 1);
    const late = await page(B); await late.send("Page.bringToFront"); await late.waitFor(`${LINE}!==''`, 10000); const l1 = await json(late, `[${LINE},${OPEN},${TYPING}]`); await shot(late, "page-opened-later-line-1280"); await laid(late, "opened later");
    await none.ev(press("#rq-go")); const led = await none.waitFor(`${READY}&&/It does something wrong/.test(${SAYS})&&document.getElementById('rq').contains(document.activeElement)`, 10000), from = await none.ev(`document.body.classList.contains('has-session')`);
    check("one made while no page showed that session is there at the next opening, as the line; from a page without a session Show it opens the session and its report", /^The report on APAD you asked for is ready: it does something wrong\. .* \| Review$/.test(l1[0]) && !l1[1] && led && from === true, J({ l1, led, from }));
    await none.ev(press("#rq-hide")); const h1 = await json(none, `[${LINE},${TYPING}]`); await none.ev(press("#rq-away")); const h2 = await json(none, `[document.getElementById('rq').hidden,document.getElementById('nav-reports').textContent,${menuNews},${TYPING}]`);
    await none.ev(`(()=>{${openMenu};return 1})()`); await none.ev(`(()=>{${openMenuPage("reports")};return 1})()`); const inMenu = await none.waitFor(`!document.getElementById('rep-wait').hidden&&document.querySelectorAll('#rep-wait-list li').length===1`, 8000); await shot(none, "menu-page-with-the-request-1280");
    check("Hide leaves the line, the line can be put away, and the report then waits on the menu's page, which the menu names; the keyboard goes back to the terminal each time", / \| Review$/.test(h1[0]) && h1[1] === true && h2[0] === true && h2[1] === "1 waits for you" && h2[2] === "Problem reports" && h2[3] === true && inMenu, J({ h1, h2, inMenu }));
    // the page's list comes late (held back here): what the user did meanwhile stands
    const holdList = `window.__stage['/api/reports']={hold:true};1`, letList = async () => { await none.waitFor(`!!(window.__stage['/api/reports']||{}).let`, 8000); await none.ev(`(()=>{const s=window.__stage['/api/reports'],d=document.getElementById('rep-list');delete window.__stage['/api/reports'];window.__drawn=0;new MutationObserver(()=>{window.__drawn=1}).observe(d,{childList:true});s.let();return 1})()`); };
    const again = async () => { await none.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();return 1})()`); await none.ev(holdList); await none.ev(`(()=>{${openMenu};return 1})()`); await none.ev(`(()=>{${openMenuPage("reports")};return 1})()`); };
    await again(); await none.ev(`document.querySelector('#rep-wait-list .rep-line').focus();window.__row=document.activeElement;1`); await letList(); const redrawn = await none.waitFor(`window.__drawn===1&&!window.__row.isConnected`, 8000), place = await json(none, `[document.activeElement.className,!!document.activeElement.closest('#rep-wait-list')]`);
    check("the menu's page draws its list anew when it comes: the keyboard stays on the entry it was on", redrawn && /rep-line/.test(place[0]) && place[1], J({ redrawn, place }));
    await again(); await none.ev(`document.querySelector('#rep-wait-list .rep-line').click();1`); await none.waitFor(`document.querySelector('#rep-wait-list .rep-pv-send')`, 8000); await none.ev(`(()=>{const e=document.querySelector('#rep-wait-list .rep-pv-send');e.focus();window.__send=e;return 1})()`);
    // the answer held back knows one report more, so that it can be told from the list on the page
    const fresh = (await call("GET", "/api/reports")).j, one = fresh.rows.find((x: any) => x.sig === fresh.requests[0].sig), more = { ...fresh, rows: [...fresh.rows, { ...one, sig: "v1-00000000000a" }] }, twoRows = `document.querySelectorAll('#rep-wait-list li').length===2`, onRow = `(document.activeElement.classList.contains('rep-line')&&document.activeElement.closest('.rep-row').dataset.sig===${J(one.sig)})`;
    await none.waitFor(`!!(window.__stage['/api/reports']||{}).let`, 8000); await none.ev(`window.__stage['/api/reports'].answer=${J(more)};1`); await letList();
    const heard = await none.waitFor(`document.getElementById('nav-reports').textContent==='2 wait for you'`, 8000), late0 = await json(none, `[window.__send.isConnected,document.activeElement===window.__send,window.__drawn,${twoRows}]`);
    await none.ev(holdList); await none.ev(`document.querySelector('#rep-wait-list .rep-line').click();1`); const follows = await none.waitFor(twoRows, 8000), stood = await none.ev(onRow); await letList(); const settled = await none.waitFor(`document.querySelectorAll('#rep-wait-list li').length===1`, 8000), stands = await none.ev(onRow);
    check("a list that comes after a report was opened leaves that report as it stands, the same button under the pointer and the keyboard; closing it shows that list at once, then the newest, with the keyboard on its entry throughout", heard && J(late0) === J([true, true, 0, false]) && follows && stood === true && settled && stands === true, J({ heard, late0, follows, stood, settled, stands }));
    await again(); await none.ev(`document.querySelector('#rep-wait-list .rep-line').click();1`); await none.waitFor(`document.querySelector('#rep-wait-list .rep-pv-send')`, 8000); const modes = `[document.getElementById('rep-on').hidden,/Problem reports stay off/.test(document.getElementById('rep-wait-list').textContent),!!document.querySelector('#rep-wait-list .rep-pv-send')]`, off0 = await json(none, modes);
    await none.ev(`window.__stage['/api/reports'].answer=${J({ ...fresh, mode: "ask" })};1`); await letList(); const turned = await none.waitFor(`!document.getElementById('rep-on').hidden`, 8000), on0 = await json(none, modes);
    check("a list that comes after a report was opened and says that reports were turned on meanwhile is shown at once: neither the page nor the open report says they are off", fresh.mode === "off" && J(off0) === J([true, true, true]) && turned && J(on0) === J([false, false, true]), J({ mode: fresh.mode, off0, turned, on0 }));
    await again(); await letList(); await none.waitFor(`document.getElementById('rep-on').hidden`, 8000);
    // open on the menu's page: a request that comes now moves nothing there
    await none.ev(`document.querySelector('#rep-wait-list .rep-line').click();1`); await none.waitFor(`document.querySelector('#rep-wait-list .rep-pv-send')`, 8000); await none.ev(`document.querySelector('#rep-wait-list .rep-pv-send').focus();1`); const top = `[document.querySelector('#rep-wait-list .rep-pv-send').getBoundingClientRect().top,document.querySelectorAll('#reports-sec li.rep-row').length,document.activeElement.className]`, was = await json(none, top);
    await asks("tide-tables", "page", "slow"); await none.waitFor(`document.getElementById('nav-reports').textContent==='2 wait for you'`, 10000); const moved = await json(none, top);
    await none.ev(`document.querySelector('#rep-wait-list .rep-line').click();1`); const both = await none.waitFor(`document.querySelectorAll('#rep-wait-list li').length===2`, 8000);
    check("a request that comes while a report is open on the menu's page moves nothing under the pointer; it is listed once that report is closed", J(was) === J(moved) && /rep-pv-send/.test(was[2]) && both, J({ was, moved, both }));
    await none.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();return 1})()`);
    await late.send("Page.bringToFront"); await late.waitFor(READY, 10000); const nth = await late.ev(SAYS); await late.waitFor(`document.querySelector('#rq .rep-one')`, 5000); await late.ev(press("#rq .rep-one")); const no = await late.waitFor(`/This one is never sent/.test(${SAYS})&&!document.querySelector('#rq .rep-pv')`, 8000), left = (await requests()).length; await shot(late, "session-report-declined-1280"); await late.ev(press("#rq .rep-undo")); const undone = await late.waitFor(`/Undone: this problem can be sent again/.test(${SAYS})`, 8000);
    await late.ev(press("#rq .rq-ok")); const next = await late.waitFor(`/it does something wrong/.test(${LINE})`, 8000);
    check("a second request opens in its session's page as the first did; Don't send this one ends it, with Undo, and the one before has its line again", /It is much too slow/.test(String(nth)) && no && left === 1 && undone && next, J({ nth, no, left, undone, next }));

    // ---- the server's other answers, staged ----
    await late.ev(press("#rq-go")); await late.waitFor(READY, 8000); await late.ev(press("#rq-hide"));
    const real = (await call("GET", "/api/reports")).j, req = real.requests[0], sid = req.sig, iss = `https://github.com/${repo}/issues/12`, words: string[] = [];
    const say = async (w: number, name: string, stage: any, want: RegExp, not: RegExp | null, then = "", after = "") => {
      const mobile = w < 720; await late.viewport(w, mobile ? (w === 390 ? 844 : 740) : 800, w === 390 ? 2 : mobile ? 3 : 1, mobile); await late.ev(`window.__stage=${J(stage)};window.apad.reportAsked();1`); await Bun.sleep(250); await late.ev(press("#rq-go"));
      let ok = await late.waitFor(`${want}.test(${SAYS})`, 6000); if (then) { await late.ev(then); } if (after) ok = await late.waitFor(after, 6000) && ok;
      const got = String(await late.ev(SAYS)); if (!ok || (not && not.test(got))) words.push(`${name} at ${w}: ${got.slice(0, 500)}`); await laid(late, `${name} at ${w}`); if (w === 1280) await shot(late, `session-report-${name}-${w}`); else if (w === 360) await whole(late, `session-report-${name}`);
      await late.ev(`window.__stage={};1`); await late.ev(press("#rq-hide")); if (await late.ev(OPEN)) { await late.ev(`window.__stage={'/api/reports/request':{answer:{ok:true}}};1`); await late.ev(press("#rq .rq-ok")); await late.waitFor(`!${OPEN}`, 5000); await late.ev(`window.__stage={};1`); }
    };
    const with_ = (x: any, row: any = {}) => ({ "/api/reports": { answer: { ...real, requests: [{ ...req, ...x }], rows: real.rows.map((y: any) => (y.sig === sid ? { ...y, ...row } : y)) } } });
    const seenNow = (await call("GET", `/api/reports/preview?sig=${sid}`)).j, offer = (x: any = {}) => ({ "/api/reports/ticket": { answer: { ...seenNow, public: true, asked: true, account: { login: "sample-user", from: "cli" }, ticket: "1".repeat(64), until: Date.now() + 600_000, ...x } } });
    const then = (list: any, act: string) => `window.__stage['/api/reports'].answer=${J(list)};${press(act)}`, over = (row: any) => ({ ...with_({}, row)["/api/reports"].answer, requests: [] });
    for (const w of [1280, 390, 360]) {
      await say(w, "one-question-first", { ...with_({ found: true }, { kind: "exception", about: undefined, frame: "server/github.ts:api" }), ...offer() }, /^(?!.*It does something wrong You).*You said: it does something wrong.*Is it the same problem\? Yes, the same problem No, another problem/, /Post publicly|Who can read it/);
      await say(w, "posted", { ...with_({}), ...offer(), "/api/reports/send": { answer: { state: "sent", text: "Posted publicly as issue #12. The developer may answer there; GitHub tells you." } } }, /Post publicly as sample-user/, null, then(over({ state: "sent", canSend: false, issue: { n: 12, url: iss } }), "#rq .rep-pv-send"), `/Posted publicly as issue #12\\. The developer/.test(${SAYS})&&(document.querySelector('#rq .rep-note a')||{}).href===${J(iss)}&&/Write it on issue #12; anyone can read it/.test(${SAYS})&&${SAYS}.split('#12').length===3`);
      await say(w, "declined", { ...with_({}), ...offer(), "/api/reports/dismiss": { answer: { state: "dismissed" } } }, /Don't send this one/, null, then(over({ state: "dismissed", dismissedBy: "one", canSend: false }), "#rq .rep-one"), `/This one is never sent\\. Undo OK$/.test(${SAYS})&&new Set([...document.querySelectorAll('#rq .rq-end button')].map((b)=>Math.round(b.getBoundingClientRect().top)+' '+Math.round(b.getBoundingClientRect().height))).size===1`);
      await say(w, "no-connection-to-github", { ...with_({}), ...offer({ account: null, ticket: undefined, cannot: { reason: "account", text: "GitHub could not be reached, so APAD cannot say under which account the report would be posted. Try again; if your browser reaches GitHub, you can also post it there yourself." } }) }, /APAD cannot post it now\. GitHub could not be reached.*Try again.*Or post it on GitHub yourself.*the account your browser is signed in with.*Open on GitHub instead/, /Post publicly/);
      await say(w, "no-signin", { ...with_({}), ...offer({ path: "link", account: null, linkUrl: iss }) }, /the account your browser is signed in with.*GitHub opens with this text filled in.*Open GitHub to post it publicly/, /Post publicly as/);
      await say(w, "already-commented", with_({ found: true, same: true, state: "commented", text: "Your comment is on issue #12 already." }, { state: "commented", issue: { n: 12, url: iss } }), /Your comment is on issue #12 already\. Open issue #12 .*OK It is another problem/, /Post publicly|Hide/);
      await say(w, "fixed-in-a-newer-version", with_({ found: true, same: true, state: "fixed", text: "The fix for this problem is out: update APAD to get it. Nothing was sent." }, { state: "fixed", fixedIn: "v1.8.0" }), /The fix for this problem is out: update APAD to get it\. Nothing was sent\. Open the Update page OK/, /Post publicly/);
      await say(w, "no-list-of-names", with_({ sig: "", state: "none", text: "A file of APAD is missing, so it cannot make a report. Update APAD to bring it back." }), /Update APAD to bring it back\. Open the Update page OK/, /Post publicly|It is another problem/);
      await say(w, "this-computer", with_({ found: true, same: true }, { kind: "exception", about: undefined, state: "environment", why: "this computer answered ENOSPC" }), /This computer seems to be the cause: your disk is full.*answers are not in the message.*It is another problem.*Post publicly/, null);
      await say(w, "it-is-another-problem-refused", { ...with_({ found: true, same: true }, { kind: "exception", about: undefined }), "/api/reports/request": { answer: { error: NOT_THE_PAGE.session, state: "program", program: "session" }, status: 403 } }, /It is another problem.*Post publicly/, null, press("#rq .rep-pv-none"), `/Not done: this must be pressed in your own browser/.test(${SAYS})&&document.querySelector('#rq .rep-pv-msg').className==='rep-pv-msg top'`);
      await say(w, "being-prepared", { ...with_({}), "/api/reports/ticket": { hold: true } }, /Preparing the report… The first one can take a few seconds\./, /Post publicly/, `setTimeout(()=>1,0);1`);
    }
    await late.viewport(1280, 800);
    check("what cannot be sent says why, with the way on (the issue, the Update page, It is another problem) and OK, never a button that posts; a problem of this computer says so first; a refused It is another problem says why; while the report is being prepared it says that this can take a few seconds", !words.length, words.join(" | "));

    // ---- several at once: two of them the same problem, one reported already ----
    const r0 = real.rows.find((y: any) => y.sig === sid), some = [["sessions", "stuck", "session-output"], ["notes", "stuck", "notes-round"], ["usage", "wrong-result", undefined]].map(([part, what, flow], i) => ({ ...r0, about: { part, what, flow }, sig: `v1-00000000000${i + 1}`, asked: true, canSend: true, state: "ready" })), done0 = { ...r0, sig: "v1-000000000009", asked: undefined, canSend: false, state: "sent", issue: { n: 12, url: iss } };
    const reqs = ["v1-000000000001", "v1-000000000001", "v1-000000000002", "v1-000000000003", "v1-000000000009"].map((sig, i) => ({ ...req, id: `${i}`, session: "elsewhere", sig, ...(i === 4 ? { state: "sent", text: "This one was already reported from here." } : {}) })), counts: unknown[] = [];
    const told_ = async (requests: any[], rows: any[]) => { await late.ev(`window.__stage=${J({ "/api/reports": { answer: { ...real, hints: [], requests, rows, sent: rows.includes(done0) ? [{ sig: done0.sig, kind: done0.kind, about: done0.about, what: "issue", n: 12, url: iss, date: new Date().toISOString() }, ...real.sent] : real.sent } } })};window.apad.reportAsked().then(()=>1)`); return json(late, `[${LINE},document.getElementById('nav-reports').textContent]`); };
    counts.push(await told_(reqs, [...some, done0]), await told_(reqs.slice(0, 2), [some[0]]), await told_([reqs[4]], [done0])); await told_(reqs, [...some, done0]); await shot(late, "several-reports-line-1280"); await late.ev(press("#rq-go")); await late.waitFor(`document.querySelectorAll('#rep-wait-list li').length>0`, 8000); counts.push(await json(late, `[document.querySelectorAll('#rep-wait-list li').length,document.getElementById('nav-reports').textContent]`)); const apart1 = await json(late, `[...document.querySelectorAll('#rep-wait-list .rep-line')].map((e)=>e.querySelector('.rep-t').textContent+' | '+e.querySelector('.rep-d').textContent.replace(/ · [^·]+$/,''))`); await shot(late, "several-reports-on-the-page-1280"); await late.viewport(360, 740, 3, true); await Bun.sleep(300); await shot(late, "several-reports-on-the-page-360"); await late.viewport(1280, 800);
    await late.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();window.__stage={};return window.apad.reportAsked().then(()=>1)})()`);
    check("several requests: the line, the menu and the list name one number, of the reports the user can act on; the same problem asked for twice is one, and one reported already is told of by itself, not counted; two of the same words are told apart by the part of APAD and what it was doing", new Set(apart1).size === 3 && J(counts) === J([["3 reports on APAD that you asked for are ready. Nothing is posted yet. | Show them", "3 wait for you"], ["The report on APAD you asked for is ready: it does something wrong. Nothing is posted yet. | Review", "1 waits for you"], ["There is an answer to the report on APAD you asked for: it does something wrong. | Show it", "something new to read"], [3, "3 wait for you"]]), J([counts, apart1]));

    // ---- a turn that perhaps asked for a report ----
    await does("greenhouse", { event: "UserPromptSubmit", input: { prompt: "APAD hangs, please report that" } }); await does("greenhouse", { event: "Stop", input: { stop_hook_active: false, last_assistant_message: "Done." } });
    await p.send("Page.bringToFront"); await p.ev("window.apad.term.focus();1"); const hint = await p.waitFor(`${LINE}==='Report a problem with APAD? | Open the form'`, 15000), hk = await p.ev(TYPING), apart = await late.ev(LINE); await laid(p, "hint"); await shot(p, "session-line-after-a-likely-request-1280");
    await phone.send("Page.bringToFront"); /* a page nobody sees measures its line late */ await phone.waitFor(`/Report a problem with APAD/.test(${LINE})`, 10000); for (const [w, h, d] of [[390, 844, 2], [360, 740, 3]] as const) { await phone.viewport(w, h, d, true); await Bun.sleep(200); await laid(phone, `hint at ${w}`); if (w === 360) await shot(phone, `session-line-after-a-likely-request-${w}`); }
    await p.send("Page.bringToFront");
    await p.ev(press("#rq-go")); const form = await p.waitFor(`document.getElementById('menu').open&&!document.getElementById('rep-form').hidden&&!/Report a problem with/.test(${LINE})`, 8000), kept = (await call("GET", "/api/reports")).j.hints.length;
    await p.ev(`document.getElementById('menu').close();1`);
    await does("greenhouse", { event: "UserPromptSubmit", input: { prompt: "APAD hangs, please report that" } }); await does("greenhouse", { event: "Stop", input: { stop_hook_active: false, last_assistant_message: "Done." } }); await p.waitFor(`/Report a problem with APAD/.test(${LINE})`, 15000); await p.ev(press("#rq-away")); const shut = await p.waitFor(`!/Report a problem with/.test(${LINE})`, 5000); await until(async () => !(await call("GET", "/api/reports")).j.hints.length);
    check("a turn that perhaps asked for a report and handed none over leaves one line in the page that shows it, and only there; it takes no keyboard, opens APAD's own form, and is gone for good once used or closed", hint && hk === true && !/Report a problem with/.test(String(apart)) && form && kept === 0 && shut, J({ hint, hk, apart, form, kept, shut }));

    await p.ev(`(()=>{${openMenu};return 1})()`); await p.ev(`(()=>{${openMenuPage("health")};return 1})()`); const health = await p.waitFor(`(document.querySelector('#menu li[data-check="problem reports"] b')||{}).textContent==='\u2713 Problem reports:'`, 20000); await p.ev(`(()=>{const d=document.querySelector('#menu li[data-check="problem reports"]').closest('details');if(d)d.open=true;return 1})()`); await shot(p, "check-apad-problem-reports-1280");
    check("Check APAD names the row on the guard of the reports: Problem reports", health, String(await p.ev(`document.querySelector('#menu .m-page[data-page="health"]').textContent`)).slice(-600));
    check("the panel, the line and the terminal never lie on each other, nothing is cut off, and on a phone every button is at least 44 high (1280, 390, 360)", !layout.length, layout.join(" | "));
  } catch (e) { check("a report asked for in a session: the checks ran to the end", false, `${(e as Error).stack} ${log.slice(-400)}`); }
  finally {
    for (const p of pages) await p.close().catch(() => {});
    await call("POST", "/api/stop").catch(() => null); const pr = proc as Bun.Subprocess | null; await until(() => pr?.exitCode !== null); if (pr?.exitCode === null) pr.kill("SIGKILL"); gh.stop();
  }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uiasked-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null;
  const b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await askedPageChecks({ b, tmp, apadDir: resolve(import.meta.dir, ".."), check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); },
      shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
