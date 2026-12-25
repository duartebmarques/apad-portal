// D139 (e) for ./apad uicheck, also alone (`bun tools/ui-check-work.ts [--shots DIR]`, ~40 s): the Work page as its user
// sees it, against a real server with real git and sessions whose hooks said what they do:
//  ways in: the project's row and its dialog; Back and Escape
//  full:    what waits on top with its one tap to the session, then Planned, In progress, Done, each card in one place
//  plans:   the whole list, the user's own wishes first; Back returns to the board, not out of the page
//  small:   saved changes and a session only; nothing at all; parts that cannot be read; a project that is gone
//  long:    40 tasks with long titles: nothing wider than a phone of 360 px
//  live:    a session that changes shows without a reload, the focus stays; no request while nothing happens
//  gone:    loading, and an APAD that stopped answering: since when the page is old
//  task:    a card opens its task: the sentence, the orbit with the rocket and its smoke, what happened at a station, the
//           smaller tasks, every step in words; each state at each size, the flight, a frame's cost on a slow phone. The
//           server's answer for one task is staged in the form of D139 (d) (`workTasks`; the tour shows the same)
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

type Visit = { at: number; station: string; role: string | null; result: string | null; why: string | null; minutes: number | null; waited: number | null };
type Step = [string, string | null, string | null, number | null, { wait?: number; with?: boolean; role?: string }?];
export const LANE: Record<string, string> = { outcome: "product", design: "architect", mockup: "designer", backend: "backend", frontend: "frontend", docs: "docs", checks: "scripts", review: "reviewer", use: "qa", looks: "ux", words: "product", systems: "scripts", release: "release" };
/** Steps one after the other, the last one ending now; `with`: it began a minute after the one before began. */
function visitsOf(steps: Step[], end = Date.now()): Visit[] {
  let t = 0; const out: Visit[] = [];
  for (const [station, result, why, minutes, o] of steps) { const at = o?.with ? out.at(-1)!.at + 60e3 : t + (o?.wait ?? 0) * 60e3; out.push({ at, station, role: o?.role ?? LANE[station], result, why, minutes, waited: out.length && !o?.with ? o?.wait ?? 0 : null }); t = Math.max(t, at + (minutes ?? 5) * 60e3); }
  return out.map((v) => ({ ...v, at: v.at + end - t }));
}
/** One task as the server answers it (D139 d), in each state the page can show. */
export function workTasks(now = Date.now()) {
  const make = (title: string, text: string, state: string, steps: Step[], more: object = {}) => { const visits = visitsOf(steps, now), l = visits.at(-1);
    return { id: "watering-reminders", title, text, state, more: "Nobody forgets a bed on a hot day.", session: null as string | null, part: null as object | null, parts: [] as object[], visits, now: (l ? { station: l.station, state: "running", since: l.at } : null) as { station: string; state: string; since: number | null } | null, tries: 1 + visits.filter((v) => v.result === "fail").length, notes: [] as unknown[], ...more }; };
  const last = (steps: Step[], end = now) => visitsOf(steps, end).at(-1)!, begun: Step[] = [["outcome", "pass", "You asked for a reminder in the morning.", 6], ["design", "pass", "One message a day, not one for each bed.", 48], ["backend", "pass", "The list of beds that need water.", 95], ["checks", "pass", "All passed.", 8]];
  const waits: Step[] = [["outcome", "pass", "You asked for a reminder in the morning.", 6], ["mockup", "pass", "Two ways it could look.", 25]], halted: Step[] = [...begun, ["review", "stopped", null, 14]];
  const round = (i: number): Step[] => [["checks", "pass", null, 9], [["review", "use", "looks"][i % 3], "fail", `Point ${i + 1}: a bed in the shade was counted twice.`, 3 + i], [["backend", "frontend", "docs"][i % 3], "pass", "Counted once.", 12 + 9 * i]];
  return {
    running: make("Reminders for watering", "In review.", "progress", [...begun, ["review", "running", null, null]], { now: { station: "review", state: "running", since: now - 9 * 60e3 }, notes: [{ title: null, text: "One line of this task's record could not be read." }] }),
    waiting: make("Reminders for watering", "Choose how the reminder looks: a small bell, or a line above the plan.", "waiting", waits, { now: { station: "mockup", state: "waiting", since: now - 130 * 60e3 } }),
    between: make("Reminders for watering", "The automatic checks passed.", "progress", begun, { now: { station: "checks", state: "waiting", since: now - 12 * 60e3 } }),
    stopped: make("Reminders for watering", "Stopped during the review.", "progress", halted, { now: { station: "review", state: "stopped", since: last(halted, now - 100 * 60e3).at } }),
    done: make("Reminders for watering", "Added to the project.", "done", [...begun, ["review", "pass", "Nothing to change.", 5], ["use", "pass", "A dry week, tried on a copy.", 22], ["systems", "pass", "Runs on Linux and Windows.", 11, { wait: 40 }]], { now: { station: "systems", state: "done", since: now - 60 * 60e3 } }),
    twice: make("Reminders for watering", "Being built.", "progress", [["outcome", "pass", "You asked for a reminder in the morning.", 12], ["design", "pass", "One message a day.", 48], ["backend", "pass", "The list of beds.", 90], ["frontend", "pass", "The bell and its page.", 100], ["checks", "pass", "All passed.", 9], ["review", "fail", "The answer “later” was forgotten after a restart.", 3], ["backend", "pass", "It is kept now.", 68], ["checks", "pass", "All passed.", 11], ["looks", "fail", "On a small phone the bell covered the date.", 2], ["frontend", "running", null, 30]], { parts: [{ id: "bell", title: "The bell in the corner", state: "progress", text: "Being built." }, { id: "morning-list", title: "The list for the morning", state: "done", text: "Done." }] }),
    returns: make("Reminders for watering", "In the automatic checks.", "progress", [...begun.slice(0, 3), ...Array.from({ length: 14 }, (_, i) => round(i)).flat(), ["checks", "running", null, 4]]),
    unrecorded: make("Reminders for watering", "In progress, steps not recorded.", "progress", [], { now: null }),
    part: make("The bell in the corner", "Being built.", "progress", [["backend", "pass", "When it rings.", 20], ["frontend", "running", null, 6]], { id: "bell", part: { id: "watering-reminders", title: "Reminders for watering" }, more: null }),
    both: make("Reminders for watering", "Being built.", "progress", [...begun.slice(0, 2), ["backend", "running", null, 55], ["frontend", "running", null, 54, { with: true }]]),
    untimed: make("Reminders for watering", "In review.", "progress", [["outcome", "pass", null, null], ["backend", null, null, null], ["checks", "fail", "One check failed.", null], ["backend", "pass", null, 30], ["checks", "pass", null, 8], ["review", "running", null, 3]]),
    long: make("Let every list keep its order, its filter and its place when somebody comes back to it from another device, Eine-sehr-lange-zusammengesetzte-Aufgabenbezeichnung-ohne-ein-einziges-Leerzeichen", "In review.", "progress", [["outcome", "pass", "x".repeat(200), 5], ["design", "pass", "Word ".repeat(40).trim(), 700], ["backend", "pass", null, 9000], ["frontend", "pass", null, 599], ["checks", "pass", null, 599], ["review", "running", null, 125]], { part: { id: "house", title: "Move the photos of all past years into folders by year, month and place, and say which ones exist twice" }, parts: [{ id: "p1", title: "Eine-sehr-lange-zusammengesetzte-Aufgabenbezeichnung-ohne-ein-einziges-Leerzeichen-die-nicht-umbrechen-will", state: "waiting", text: "Choose one of these: ".repeat(9).trim() }] }),
    // every text of the server tries to be markup
    hostile: make('<img src=x onerror="window.__bad=1">', '<img src=x onerror="window.__bad=1">', "waiting", [["design", "pass", '</text><script>window.__bad=1</script>', 5, { role: '"><image href=x onerror="window.__bad=1"/>' }], ["__proto__", "pass", "x", 1], ["review", "fail", "<b onclick=alert(1)>x</b>", 3, { role: "<svg onload=window.__bad=1>" }], ["backend", "running", null, 2]], { now: { station: "backend", state: "waiting", since: now }, more: "<iframe src=//x>", part: { id: "\"><i>", title: "<i>up</i>" }, parts: [{ id: "<u>", title: "<u>down</u>", state: "progress", text: "<s>x</s>" }], notes: [{ title: "<b>x</b>", text: "<img src=x onerror='window.__bad=1'>" }] }),
  };
}
/** In the page: the server's answer for one task is `window.__task` (by id: `window.__tasks`), null = it is asked itself. */
export const STAND_IN = `(()=>{const f=window.fetch;window.__tasks={};window.fetch=(u,o)=>{const m=/^\\/api\\/work\\?.*&task=([^&]*)/.exec(String(u)),t=m&&(window.__tasks[decodeURIComponent(m[1])]||window.__task);return t?Promise.resolve(new Response(JSON.stringify(t.error?t:{task:t}),{status:t.error?500:200,headers:{'content-type':'application/json'}})):f(u,o)}})()`;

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
    const pg = p = await b.page(`${srv.base}/?token=${encodeURIComponent(srv.token)}`, `${STAND_IN};(()=>{const f=window.fetch;window.__asked=0;window.fetch=async(u,o)=>{if(String(u).startsWith('/api/work')){window.__asked++;if(window.__hold)await window.__hold}return f(u,o)}})()`);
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

    // ---- one task's page ----
    await taskChecks({ pg, check, shot, open, press, size, every, see });

    // ---- loading, and an APAD that is gone ----
    await close(); await pg.ev(`window.__hold=new Promise((r)=>{window.__go=r}); ${row("garden-planner")}.querySelector('.work-go').click(); 1`); const wait = await see(); const wW = await every("work-loading"); await pg.ev(`window.__go(); window.__hold=null; 1`); const came = await pg.waitFor(`document.querySelector('.work-cols')&&document.getElementById('work-loading').hidden`, 10000);
    check("Work: it says that it loads, then shows the board", wait.loading && !wait.line && !wait.err && came && !wW.length, J([wait, came, wW]));
    (proc as unknown as Bun.Subprocess).kill("SIGKILL"); await (proc as unknown as Bun.Subprocess).exited; const lost = await pg.waitFor(`document.body.classList.contains('offline')`, 10000), old = await see(), wO = await every("work-server-gone");
    check("Work: when APAD stops answering the page says so once and since when it is old, the board stays", lost && /^APAD is not answering\. This is how it stood at \d{1,2}:\d\d( [AP]M)?\.$/.test(old.off) && !old.err && old.cols.length === 3 && !wO.length, J([lost, old.off, old.err, wO]));
    const lone = await open("recipes"); await every("work-server-gone-first"); check("Work: opened while APAD does not answer: the reason and Try again", /APAD is not answering/.test(lone.err) && !lone.off && !lone.loading, J(lone));
  } catch (e) { check("Work: the page checks ran to the end", false, String((e as Error).stack ?? e)); }
  finally { await p?.close?.(); if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } }
}

/** What the drawing shows, as a person sees it: read once it stands still. */
const ORBIT = `(()=>{const s=document.getElementById('work-orbit'),w=document.getElementById('work'),t=(e)=>e&&e.getClientRects().length?e.innerText.replace(/\\s*\\n\\s*/g,' / ').trim():'',v=(e)=>e.getAttribute('display')!=='none',q=(c)=>t(w.querySelector(c));if(!s)return JSON.stringify({title:q('.work-line'),where:q('.work-where'),none:q('.work-none'),nodes:{},ways:{},rockets:[],say:'',steps:[],parts:[],kin:q('.work-kin'),notes:q('.work-notes'),flying:false});
  return JSON.stringify({title:q('.work-line'),where:q('.work-where'),none:q('.work-none'),kin:q('.work-kin'),notes:q('.work-notes'),say:q('.work-say'),flying:s.classList.contains('flying'),tall:s.classList.contains('tall'),
    nodes:Object.fromEntries([...s.querySelectorAll('.node')].map((g)=>[g.dataset.n,[g.getAttribute('class'),...[...g.querySelectorAll('text')].map((x)=>x.textContent)]])),
    ways:Object.fromEntries([...s.querySelectorAll('[data-way]')].map((g)=>[g.dataset.way,{size:g.dataset.size||null,red:g.classList.contains('red'),smoke:!!g.children[1].getAttribute('d'),line:!!g.children[3].getAttribute('d')}])),
    rockets:[...s.querySelectorAll('.rocket')].filter(v).map((g)=>({on:getComputedStyle(g.querySelector('.fire')).display!=='none',at:g.getAttribute('transform')})),
    steps:[...w.querySelectorAll('.work-steps li')].map(t),parts:[...w.querySelectorAll('.work-parts .work-card')].map(t)})})()`;
type Orbit = { title: string; where: string; none: string; kin: string; notes: string; say: string; flying: boolean; tall: boolean; nodes: Record<string, string[]>; ways: Record<string, { size: string | null; red: boolean; smoke: boolean; line: boolean }>; rockets: { on: boolean; at: string }[]; steps: string[]; parts: string[] };
/** Each label of the drawing: inside it, inside its own station, and under no other label, station or rocket. */
const LABELS = `(()=>{const s=document.getElementById('work-orbit');if(!s)return '[]';const R=(e)=>e.getBoundingClientRect(),v=s.getBoundingClientRect(),bad=[],over=(a,b,m=0)=>a.left<b.right-m&&a.right>b.left+m&&a.top<b.bottom-m&&a.bottom>b.top+m;
  const texts=[...s.querySelectorAll('text')].filter((e)=>e.textContent).map((e)=>({e,r:R(e),n:e.closest('.node')})),shapes=[...s.querySelectorAll('.node')].map((g)=>({g,r:R(g.querySelector('.sh'))})),rockets=[...s.querySelectorAll('.rocket')].filter((g)=>g.getAttribute('display')!=='none').map((g)=>({r:R(g.querySelector('path:nth-of-type(2)')),f:R(g.querySelector('.fin'))}));
  for(const t of texts){const say=t.e.textContent;if(t.r.left<v.left||t.r.right>v.right||t.r.top<v.top||t.r.bottom>v.bottom)bad.push('outside: '+say);if(t.r.left<0||t.r.right>innerWidth)bad.push('cut: '+say);if(parseFloat(getComputedStyle(t.e).fontSize)*v.width/s.viewBox.baseVal.width<11)bad.push('small: '+say);
    for(const o of shapes)if(o.g===t.n){const m=/Q/.test(o.g.querySelector('.sh').getAttribute('d')||'')&&t.e.matches('.sub')?7*v.width/s.viewBox.baseVal.width:1;if(t.r.left<o.r.left+m||t.r.right>o.r.right-m||t.r.top<o.r.top-1||t.r.bottom>o.r.bottom+1)bad.push('wider than its station: '+say)}else if(over(t.r,o.r,1))bad.push('under a station: '+say+' / '+o.g.dataset.n);
    for(const o of texts)if(o!==t&&over(t.r,o.r,2))bad.push('two labels: '+say+' / '+o.e.textContent);for(const o of rockets)if(over(t.r,o.r,1)||over(t.r,o.f,1))bad.push('under the rocket: '+say)}
  for(const a of shapes)if(a.r.left<v.left||a.r.right>v.right||a.r.top<v.top||a.r.bottom>v.bottom)bad.push('station outside: '+a.g.dataset.n);
  for(const a of shapes)for(const b of shapes)if(a!==b&&over(a.r,b.r,1))bad.push('two stations: '+a.g.dataset.n+' / '+b.g.dataset.n);return JSON.stringify([...new Set(bad)].slice(0,8))})()`;

type Tools = { pg: Page; check: Check; shot: (p: Page, name: string) => Promise<void>; open: (n: string) => Promise<Seen>; press: (e: string) => Promise<unknown>; size: (i: number) => Promise<void>; every: (name: string) => Promise<string[]>; see: () => Promise<Seen> };
async function taskChecks({ pg, check, shot, open, press, size, every, see }: Tools) {
  const card = (id: string) => `document.querySelector('[data-wk="task ${id}"]')`, look = async () => JSON.parse(String(await pg.ev(ORBIT))) as Orbit, still = () => pg.waitFor(`!document.querySelector('#work-orbit.flying')`, 15000), motion = (v: string) => pg.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: v }] });
  const stage = async (t: object) => { await pg.ev(`window.__task=${J(t)}; 1`); }, back = async () => { await pg.ev(`for(let i=0;i<9&&document.querySelector('.work-where');i++)document.getElementById('work-back').click(); 1`); };
  /** a task's page, opened from its card; the answer for it is `t` */
  const task = async (t: object, fly = false) => { await back(); await stage(t); await press(card("watering-reminders")); if (!await pg.waitFor(`document.querySelector('.work-where')&&document.querySelector('.work-where').textContent`, 8000)) throw new Error("the task's page did not open"); if (!fly) await still(); return look(); };
  await size(0); await open("garden-planner"); await motion("reduce"); let T = workTasks();
  const wrong: string[] = [], fits = async (name: string) => { const bad = await every(name); for (const [i, [z]] of SIZES.entries()) { await size(i); await pg.waitFor(`document.getElementById('work-orbit')===null||document.getElementById('work-orbit').classList.contains('tall')===${i > 0}`, 3000); const l = JSON.parse(String(await pg.ev(LABELS))) as string[]; if (l.length) bad.push(`${z}: ${l.join("; ")}`); } await size(0); if (bad.length) wrong.push(`${name}: ${bad.join(" | ")}`); };

  // ---- each state, still ----
  const cards = await pg.ev(`JSON.stringify([...document.querySelectorAll('.work-cols .work-in, .work-wait .work-in')].map((b)=>b.dataset.wk).sort())`);
  const r = await task(T.running); await fits("task-running");
  check("Task: every task on the board opens its page: its title, where it is, who has it and since when", cards === J(["task frost-warning", "task harvest-days", "task plant-photos", "task print-the-plan", "task share-by-mail", "task watering-reminders"]) && r.title === "Reminders for watering" && r.where === "In review · Reviewer · for 9 min" && !r.none && r.notes === "One line of this task's record could not be read.", J([cards, r.title, r.where, r.notes]));
  check("Task: each station names its role, its time in words; the engine runs at the station where the task is", r.nodes.review?.join("|") === "node cur|Review OK?|Reviewer|9 min" && r.nodes.backend?.join("|") === "node ok|Inner works|Backend|1 h 35 min" && r.nodes.mockup?.join("|") === "node|Mockup|Designer|" && Object.keys(r.nodes).length === 17 && r.rockets.length === 1 && r.rockets[0].on, J([r.nodes, r.rockets]));
  check("Task: the smoke lies on the way flown, past the mockup; the longer the step, the bigger it is; none is red without a problem", Object.keys(r.ways).sort().join() === "backend>docs,checks>review,design>backend,docs>checks,idea>outcome,outcome>design" && r.ways["design>backend"].size === (3 + 13 * Math.log(96) / Math.log(301)).toFixed(1) && r.ways["idea>outcome"].size === (3 + 13 * Math.log(7) / Math.log(301)).toFixed(1) && Object.values(r.ways).every((w) => w.smoke && !w.line && !w.red), J(r.ways));
  const sizes = await pg.ev(`JSON.stringify([1,30,300,3000].map((m)=>+apadOrbit.size(m).toFixed(1)))`), drawn = async (m: number) => { const t = structuredClone(T.running); t.visits = t.visits.slice(0, 1); t.visits[0].minutes = m; t.now = { station: "outcome", state: "stopped", since: Date.now() }; await task(t); return Number(await pg.ev(`Math.max(...[...document.querySelector('[data-way="idea>outcome"]').children[1].getAttribute('d').matchAll(/a([\\d.]+)/g)].map((m)=>+m[1]))`)); };
  const puff = [await drawn(1), await drawn(30), await drawn(300)]; check("Task: the puffs of 1 minute, 30 minutes and 5 hours are as big as decided, and drawn so", sizes === "[4.6,10.8,16,16]" && puff.every((p, i) => { const R = 1.5 + 0.9 * [4.6, 10.8, 16][i]; return p <= R * 1.25 && p >= R * 0.85; }), J([sizes, puff]));

  const w = await task(T.waiting); await fits("task-waiting"); check("Task: one that waits for the user says what is needed; the engine is off, “You” is lit", w.where === "Waits for you · Choose how the reminder looks: a small bell, or a line above the plan · for 2 h 10 min" && w.rockets.length === 1 && !w.rockets[0].on && w.nodes.you[0] === "node cur" && w.nodes.mockup[0] === "node wait", J([w.where, w.rockets, w.nodes.you, w.nodes.mockup]));
  const bt = await task(T.between); await fits("task-between-steps"); check("Task: between two steps the engine is off and nothing says that it waits for the user", bt.where === "The automatic checks passed · for 12 min" && !bt.rockets[0].on && bt.nodes.you[0] === "node" && bt.nodes.checks[0] === "node wait", J([bt.where, bt.rockets, bt.nodes.you, bt.nodes.checks]));
  const h = await task(T.stopped); await fits("task-stopped"); check("Task: a stopped one says during what and since when, never that it runs; the engine is off", /^Stopped during the review since (\w+ \d+, )?\d{1,2}:\d\d( [AP]M)? · Reviewer$/.test(h.where) && !h.rockets[0].on && h.nodes.review[0] === "node halt" && !Object.values(h.nodes).some((n) => /cur/.test(n[0])), J([h.where, h.rockets, h.nodes.review]));
  const d = await task(T.done); await fits("task-done"); check("Task: a finished one has landed at Done, nose up, engine off", d.where === "Done · Added to the project" && !d.rockets[0].on && /rotate\(-90\)/.test(d.rockets[0].at) && d.nodes.done[0] === "node ok" && !("release>done" in d.ways), J([d.where, d.rockets, d.nodes.done, Object.keys(d.ways)]));
  const two = await task(T.twice); await fits("task-sent-back-twice");
  check("Task: each no goes over the coordinator to the role that fixed it, in red; nothing else is red", Object.entries(two.ways).filter(([, x]) => x.red).map(([q]) => q).sort().join() === "hub>backend,hub>frontend,looks>hub,review>hub" && two.where.startsWith("Found a problem, fixing it · Frontend · for 30 min · third try") && two.nodes.backend[3] === "2 h 38 min · 2×" && two.nodes.review[0] === "node back" && two.nodes.checks[3] === "20 min · 2×", J([two.where, two.ways, two.nodes]));
  await press(`document.querySelector('.work-fold summary')`); await pg.waitFor(`document.querySelectorAll('.work-steps li').length>0`, 3000); const steps = (await look()).steps; check("Task: every step so far, in words and as a list, each return with its reason", steps.length === 10 && steps[5] === "Review OK · Reviewer: found a problem / 3 min · The answer “later” was forgotten after a restart." && steps[8].startsWith("Looks right · UX: found a problem / 2 min · On a small phone"), J(steps)); await fits("task-steps-open");
  // a station, by mouse and by keyboard; the coordinator tells where each no went
  const pick = async (k: string) => { await pg.ev(`document.querySelector('[data-n=${k}]').dispatchEvent(new MouseEvent('click',{bubbles:true})); 1`); return (await look()).say; };
  const atReview = await pick("review"), atHub = await pick("hub"), never = await pick("docs"); await fits("task-station-chosen");
  check("Task: a station chosen says what happened there each time; the coordinator where each no went; one the task never saw says so", atReview === "Review OK · Reviewer / Close / found a problem · 3 min · The answer “later” was forgotten after a restart." && /Reviewer found a problem: The answer “later” was forgotten after a restart\. Sent to Backend\. \/ UX found a problem: On a small phone the bell covered the date\. Sent to Frontend\.$/.test(atHub) && /This task has not been here\.$/.test(never), J([atReview, atHub, never]));
  await pg.ev(`document.querySelector('[data-n=checks]').focus(); 1`); await pg.key("Enter", { vk: 13, text: "\r" }); const byKey = await look(), keyFocus = await pg.ev(`document.activeElement.dataset.n==='checks'&&document.activeElement.getAttribute('aria-pressed')`); await pg.key("Enter", { vk: 13, text: "\r" }); const closed = (await look()).say;
  const names = await pg.ev(`JSON.stringify([...document.querySelectorAll('#work-orbit .node')].map((g)=>[g.getAttribute('role'),g.tabIndex,g.getAttribute('aria-label')]))`);
  check("Task: every station is reached and chosen by keyboard, the focus stays on it, and it has a name that says what happened", /1\. done · 9 min · All passed\. \/ 2\. done · 11 min/.test(byKey.say) && keyFocus === "true" && /^The rocket is where the task is now/.test(closed) && String(names).includes('"Checks OK, Scripts, 2 times, 20 min, done"') && (JSON.parse(String(names)) as [string, number][]).every((x) => x[0] === "button" && x[1] === 0), J([byKey.say, keyFocus, closed, names]));
  // smaller tasks: down, up, and back the way one came
  await pg.ev(`window.__tasks={bell:${J(T.part)}}; 1`); await press(card("bell")); await pg.waitFor(`/The bell/.test(document.querySelector('.work-line').textContent)&&document.getElementById('work-orbit')`, 5000); await still(); const small = await look(); await fits("task-smaller-one");
  await pg.key("Escape", { vk: 27 }); const upAgain = await pg.waitFor(`document.querySelector('.work-line').textContent==='Reminders for watering'&&document.getElementById('work').open`, 5000); await pg.key("Escape", { vk: 27 }); const board = await pg.waitFor(`document.querySelector('.work-cols')&&document.activeElement.dataset.wk==='task watering-reminders'`, 5000);
  check("Task: its smaller tasks open their own page, which names what it is part of; Back leads up again and then to the board, to the card", two.parts.join("|") === "The bell in the corner / Being built|The list for the morning / Done" && small.title === "The bell in the corner" && /Part of: Reminders for watering/.test(small.kin) && upAgain && board, J([two.parts, small.title, small.kin, upAgain, board]));
  const fourteen = await task(T.returns); await fits("task-14-returns"); check("Task: 14 returns stay readable: the times and the number of visits in words, the count of tries", / · 15th try$/.test(fourteen.where) && fourteen.nodes.checks[3] === "2 h 10 min · 15×" && Object.keys(fourteen.ways).length < 20, J([fourteen.where, fourteen.nodes.checks, Object.keys(fourteen.ways).length]));
  const none = await task(T.unrecorded); await fits("task-never-recorded"); check("Task: one never recorded shows its sentence and that its steps are not recorded, no empty drawing", none.where === "In progress, steps not recorded" && /not recorded/.test(none.none) && (await pg.ev(`!document.getElementById('work-orbit')&&!document.querySelector('.work-fold').getClientRects().length`)) === true, J(none));
  const both = await task(T.both); await fits("task-side-by-side"); check("Task: two steps side by side both show, each with its rocket and its own way there", both.rockets.length === 2 && both.rockets.every((x) => x.on) && both.nodes.backend[0] === "node cur" && both.nodes.frontend[0] === "node cur" && both.ways["design>backend"]?.smoke && both.ways["design>frontend"]?.smoke && !("backend>frontend" in both.ways) && /^Being built · Backend and Frontend/.test(both.where), J([both.where, both.rockets, both.ways]));
  const un = await task(T.untimed); await fits("task-time-unknown"); check("Task: a step of unknown time is a thin dashed line and says so; one without a result is “not recorded”, never passed", un.ways["idea>outcome"].line && !un.ways["idea>outcome"].smoke && un.nodes.outcome[3] === "not timed" && un.ways["checks>hub"].red && /dashed line/.test(un.say) && /1\. result not recorded · time not recorded/.test(await pick("backend")), J([un.ways, un.nodes.outcome, un.say]));
  await task(T.long); await fits("task-long-title");
  const bad = await task(T.hostile); await pg.ev(`document.querySelector('.work-fold').open=true; 1`); await Bun.sleep(300); const clean = await pg.ev(`!window.__bad&&!document.querySelector('#work-body :is(img,script,iframe,image,i,u,s,svg svg)')&&!document.querySelector('#work-body [onload],#work-body [onerror],#work-body [onclick]')`);
  check("Task: markup in any text of the server stays text, in the page and in the drawing", clean === true && bad.title.startsWith("<img src=x") && bad.nodes.review[2] === "<svg onload=w…", J([clean, bad.title, bad.nodes.review]));
  check("Task: nothing is cut, covered, too small or wider than the screen in any state at 1280, 390 and 360 px", !wrong.length, wrong.join("\n"));

  // ---- it moves ----
  T = workTasks(); const t0 = await pg.ev(`performance.now()`) as number; const calm = await task(T.twice, true), calmMs = await pg.ev(`performance.now()`) as number - t0, anim = await pg.ev(`document.getAnimations().filter((a)=>a.effect.target.closest&&a.effect.target.closest('#work-orbit')).length`);
  check("Task: with motion switched off the final picture stands at once and nothing moves", !calm.flying && calm.nodes.frontend[0] === "node cur" && anim === 0 && (await pg.ev(`!document.querySelector('.work-again')`)) === true, J([calm.flying, calm.nodes.frontend, anim, Math.round(calmMs)]));
  await motion("no-preference"); const start = await task(T.twice, true); const landed = await pg.waitFor(`!document.querySelector('#work-orbit.flying')`, 9500), after = await look(), same = J(after.ways) === J(two.ways);
  check("Task: opened, the way flies in, in at most 9 s, and ends as the still picture", start.flying && landed && same && after.rockets[0].on, J([start.flying, landed, same]));
  const moving = await every("task-with-motion"); check("Task: “Fly again” fits at every size", !moving.length, J(moving));
  await size(1); await pg.ev(`document.querySelector('[data-n=words]').scrollIntoView({block:'end'}); 1`); await pick("words"); const over = await pg.ev(`document.querySelector('[data-n=words] .sh').getBoundingClientRect().bottom<document.querySelector('.work-say').getBoundingClientRect().top`); await shot(pg, "task-station-low-phone"); await pick("words"); await size(0);
  check("Task: on a phone what a station tells is in sight and never covers the station", over === true, String(over));
  await press(`document.querySelector('.work-again')`); await pg.waitFor(`document.querySelector('#work-orbit.flying')`, 2000); await Bun.sleep(600); const flown = await look(); await pick("design"); const ended = await look(); check("Task: “Fly again” starts it anew; choosing a station ends the flight at the final picture", flown.flying && Object.keys(flown.ways).length < Object.keys(two.ways).length && !ended.flying && J(ended.ways) === J(two.ways), J([flown.flying, Object.keys(flown.ways), ended.flying]));
  // the flight in three moments, at each size
  for (const [i, [z]] of SIZES.entries()) { await size(i); await pick("design"); await pg.ev(`document.querySelector('.work-map').scrollIntoView({block:'start'}); 1`); await press(`document.querySelector('.work-again')`);
    for (const [n, q] of [["early", "outcome>design"], ["middle", "review>hub"], ["late", "looks>hub"]]) { await pg.waitFor(`document.querySelector('[data-way="${q}"]')`, 10000); await Bun.sleep(150); await shot(pg, `flight-${n}-${z}`); } await still(); }
  await size(0);
  // while one looks: the time and the smoke of the step that runs go on; a new step is flown on from there, no reload
  const live = structuredClone(T.running); live.now!.since = Date.now() - 20e3; live.visits.at(-1)!.at = live.now!.since!; await task(live); const s0 = Number((await look()).ways["checks>review"].size); const grew = await pg.waitFor(`+document.querySelector('[data-way="checks>review"]').dataset.size>${s0}`, 30000);
  const next = structuredClone(live); Object.assign(next.visits.at(-1)!, { result: "fail", why: "A bed was missing.", minutes: 1 }); next.visits.push({ at: Date.now(), station: "backend", role: "backend", result: "running", why: null, minutes: 0, waited: 0 }); next.now = { station: "backend", state: "running", since: Date.now() }; next.tries = 2;
  await stage(next); await pg.ev(`window.dispatchEvent(new Event('focus')); 1`); const goes = await pg.waitFor(`document.querySelector('#work-orbit.flying')`, 5000), kept = Object.keys((await look()).ways).length; await still(); const on = await look();
  check("Task: a step that runs swells its smoke while one looks; when the next one starts the rocket flies on from there without a reload", grew && goes && kept >= 6 && on.ways["review>hub"]?.red && on.ways["hub>backend"]?.red && /^Found a problem, fixing it · Backend · for under 1 min · second try$/.test(on.where), J([s0, grew, goes, kept, on.where, on.ways]));
  // a frame of the flight with 14 returns, on a processor at a sixth of its speed
  await size(1); await task(T.returns); await pg.send("Emulation.setCPUThrottlingRate", { rate: 6 }); await pg.ev(`(()=>{const r=window.requestAnimationFrame;window.__f=[];window.__raf=r;window.requestAnimationFrame=(f)=>r((t)=>{const a=performance.now();f(t);window.__f.push(performance.now()-a)});const G=Element.prototype.getBoundingClientRect;window.__reads=0;for(const k of ['getBoundingClientRect','getClientRects']){const o=Element.prototype[k];Element.prototype[k]=function(){if(this.closest('#work-orbit'))window.__reads++;return o.call(this)}}return 1})()`);
  await press(`document.querySelector('.work-again')`); await pg.waitFor(`document.querySelector('#work-orbit.flying')`, 5000); await pg.waitFor(`!document.querySelector('#work-orbit.flying')`, 30000); await pg.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const f = JSON.parse(String(await pg.ev(`(()=>{window.requestAnimationFrame=window.__raf;const l=window.__f.sort((a,b)=>a-b);return JSON.stringify([l.length,l[l.length>>1],l[Math.floor(l.length*.95)],l.at(-1),window.__reads])})()`))) as number[]; await size(0);
  console.log(`     a frame with 14 returns at a sixth of the speed: median ${f[1].toFixed(1)} ms, 95 of 100 under ${f[2].toFixed(1)} ms, longest ${f[3].toFixed(1)} ms, ${f[0]} frames`);
  check("Task: a flight with 14 returns stays smooth on a slow phone: a frame's work under 16 ms, no layout read in it", f[0] > 20 && f[1] < 16 && f[4] === 0, J(f));

  // ---- loading and an answer that fails ----
  await back(); await pg.ev(`window.__task={error:'The record of this project could not be read.'}; window.__tasks={}; window.__hold=new Promise((r)=>{window.__go=r}); 1`); await press(card("watering-reminders")); const loading = await see(); await every("task-loading"); await pg.ev(`window.__go(); window.__hold=null; 1`); await pg.waitFor(`!document.getElementById('work-err').hidden`, 8000); const err = await see(); await every("task-error");
  check("Task: it says that it loads; an answer that does not come gives the reason and Try again", loading.loading && /^This task could not be read\. The record of this project could not be read\..*Try again$/.test(err.err) && !err.loading, J([loading.loading, err.err]));
  await back(); await pg.ev(`window.__task=null; 1`);
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uiwork-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try { await workPageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } }); }
  finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
