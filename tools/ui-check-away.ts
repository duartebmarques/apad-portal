// Nobody is here (D146), in the browser: the line under the bar, the project's row and page, Project settings, in the same words; the press that
// begins it and the one that ends it, an answer that says no, and a project without the checks of risky steps. First staged answers on the real
// page, then a real server with two worktrees of one repository. A part of ./apad uicheck; alone: bun tools/ui-check-away.ts [--shots DIR]
import "./help";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NO_AGENTS, testGit } from "./suite";
import { startTestServer } from "./test-server";
import { measure } from "./ui-check-notes";
import { PANEL_SIZES, stagedPage } from "./ui-check-panel";
import { AWAY, HOMES, staged, UNTIL, type State } from "./ui-panel-states";
import { actNames, AWAY_HERE, AWAY_PROJECT, AWAY_SETTINGS, awayHere, awayInRow, awayOnProject, awaySettings, barSays, closeProject, closeSmallMenu, GUARD_SETTINGS, guardSettings, openPageMenu, openProjectSettings, pageSays, panelAway, panelInView, panelLost, pressAct, pressPage, projectKnown, toList } from "./ui-panel";
import type { launchBrowser, Page } from "./ui-shot";
import { until } from "./wait";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify, SAYS = "You are away: questions are refused", HERE = "I'm here", GONE = "I'm away", WHOLE = `${SAYS} | ${HERE}`, NAME = "film-export", PATH = `/home/anna/Projects/${NAME}`;
const WHY = "That could not be saved (EACCES). Try again.", OFFERS = `While you are away, sessions of this project do not wait for an answer. What needs one is refused and named at the end. | ${GONE}`;
const LESS = "Only Claude Code's own questions come up here: the checks of risky steps are missing.", MISSING = "The checks of risky steps are missing.";
const SET_UP = { state: "not-set-up", why: "This project is not set up, so its sessions have no checks of risky steps.", press: "set-up" };
/** The project on whose page one is, without those checks; also for the tour. */
export const noChecks = (away: boolean, guard: object = SET_UP): State => { const s = HOMES["away-project"](); return { ...s, projects: s.projects.map((p) => (p.name === NAME ? { ...p, away: away ? AWAY : null, guard } : p)) }; };

/** One is away, and the open session and one started now have that much refused. */
const partly = (own: string, fresh: string, away: typeof AWAY | null = AWAY): State => { const s = HOMES["away"](); return { ...s, projects: s.projects.map((p) => (p.name === NAME ? { ...p, away, refused: fresh } : p)), sessions: s.sessions.map((x) => (x.name === NAME ? { ...x, away, refused: own } : x)) }; };

export async function awayPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "away page"), home = join(S, "home"), root = join(S, "projects"), local = join(S, "local"), one = join(root, "garden"), two = join(root, "garden-two"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts");
  for (const d of [home, local, one]) mkdirSync(d, { recursive: true });
  const g = (d: string, ...a: string[]) => testGit(["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...a]); g(one, "init", "-q"); writeFileSync(join(one, "plan.txt"), "one\n"); g(one, "add", "-A"); g(one, "commit", "-qm", "one"); g(one, "worktree", "add", "-q", "-b", "two", two);
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.340 (Claude Code)"); process.exit(0); }\nif (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "--settings --session-id --resume --continue"); process.exit(0); }\nsetInterval(() => {}, 1000);\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n- remote_control: no\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n- config_dir: ${home}\n`);
  let proc: Bun.Subprocess | null = null; const pages: Page[] = [];
  try {
    // the mode's file stands in the computer's local data: here in a scratch folder, never the real one
    const srv = await startTestServer({ config: cfg, state: join(S, "state"), onProc: (x) => { proc = x; }, env: { ...process.env, HOME: home, USERPROFILE: home, XDG_STATE_HOME: local, LOCALAPPDATA: local, APAD_TEST: "1", APAD_TEST_GH: "none", APAD_NO_FETCH: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_HUD_AUTO: "off", GH_CONFIG_DIR: join(S, "gh") } });
    const p = await stagedPage(b, srv.url); pages.push(p);
    const json = async (e: string) => JSON.parse(String(await p.ev(`JSON.stringify(${e})`))), at = async (s: string | State) => { const r = await p.ev(staged(s)); if (r !== 1) throw new Error(`could not be staged: ${J(r).slice(0, 600)}`); };
    const size = async ([, w, h, dpr, mobile]: (typeof PANEL_SIZES)[number]) => { await p.viewport(w, h, dpr, mobile); await p.waitFor(`innerWidth===${w}`, 5000); };
    /** the server's answer to the next presses; the staged lists then hold it too, as the server's own would, unless `keep` */
    const answers = (status: number, body: object) => p.ev(`(()=>{const st=window.__stage;st.posts=[];st.answer=(q)=>/\\/projects\\/(away|guard)$/.test(q)?[${status},${J(body)}]:null;return 1})()`);
    const posts = () => json("window.__stage.posts.filter((x)=>/projects.(away|guard)$/.test(x[1])).map((x)=>[x[1],JSON.parse(x[2])])");
    const focus = `(()=>{const a=document.activeElement;return a.checkVisibility()?a.id||a.closest('[id]').id+' '+a.textContent:''})()`, press = (sel: string) => p.ev(`(()=>{const b=document.querySelector(${J(sel)});b.focus();b.click();return 1})()`), free = `(document.body.style.getPropertyValue('--away-h')==='0px')`;

    // ---- nobody is away, and the press at the open session ----
    await at("everyday"); const none = await json(`[${awayHere},${awayInRow(NAME)},/You are away/.test(document.body.innerText)]`); await p.ev(openPageMenu); const offered = (await json(actNames)).includes(GONE); await p.ev(closeSmallMenu);
    await answers(200, { ok: true, path: PATH, away: AWAY }); await p.ev(pressPage(GONE)); const on = await p.waitFor(`${awayHere}===${J(WHOLE)}&&${awayInRow(NAME)}===${J(SAYS)}`, 5000), sent = await posts(), spoken = await p.ev(`document.querySelector('#panel-list li[data-project="${NAME}"] button').getAttribute('aria-label')`), others = await json(`[...document.querySelectorAll('#panel-list li[data-project]')].filter((l)=>/You are away/.test(l.textContent)).length`), back = await p.ev(focus);
    await p.ev(openPageMenu); const again = (await json(actNames)).includes(GONE); await p.ev(closeSmallMenu);
    check("away: nobody is away: nothing says so, and the open session's menu offers I'm away; pressed, the line under the bar and the project's row say what the server answered, for that project alone; the focus is back at the dots, which offer it no more", J(none) === J(["", "", false]) && offered && on && J(sent) === J([["/api/projects/away", { path: PATH, on: true }]]) && String(spoken).includes(SAYS) && others === 1 && back === "bar-more" && !again, J({ none, offered, on, sent, spoken, others, back, again }));
    await p.ev(`window.__push({type:'projects'});1`); const old = await p.waitFor(`${awayInRow(NAME)}===''`, 5000); check("away: the server's list counts, also where it says the same as before the press", old, String(await p.ev(awayInRow(NAME))));
    const calm = await json(`(()=>{const l=document.getElementById('away-here'),c=(e)=>getComputedStyle(e).color,v=(n)=>{const i=document.createElement('i');i.style.color='var('+n+')';document.body.append(i);const t=c(i);i.remove();return t};return [[...l.querySelectorAll('p,button')].filter((e)=>e.checkVisibility()).every((e)=>![v('--warn'),v('--bad'),v('--accent')].includes(c(e))&&getComputedStyle(e).backgroundColor!==v('--accent')),l.getBoundingClientRect().bottom<=document.getElementById('term').getBoundingClientRect().top,l.getBoundingClientRect().top>=document.getElementById('bar').getBoundingClientRect().bottom-1]})()`);
    check("away: the line has neither amber, red nor lime, stands below the bar and covers nothing of the session", J(calm) === "[true,true,true]", J(calm));

    // ---- with an end, and the press that ends it ----
    await at("away-page"); const end = `${SAYS} until Sat`, ends = String(await p.ev(awayHere)); await p.ev("document.body.classList.add('panel-open');1"); const row = String(await p.ev(awayInRow(NAME)));
    await answers(200, { ok: true, path: PATH, away: null }); await press(AWAY_HERE); const off = await p.waitFor(`${awayHere}===''&&${awayInRow(NAME)}===''&&${free}`, 5000), sent2 = await posts(), at2 = await p.ev(focus);
    check("away with an end: the line says until when, the row only that one is away; I'm here ends it with one press, both are gone, the session has its room again and the focus stays in the bar", new RegExp(`^${end}.*8:00.* \\| ${HERE}$`).test(ends) && row === SAYS && off && J(sent2) === J([["/api/projects/away", { path: PATH, on: false }]]) && at2 === "bar-more", J({ ends, row, off, sent2, at2 }));
    await at("away-asked-before"); const both = await json(`[${barSays},${awayHere}]`); check("away while a question from before is open: the bar says that it needs the answer, the line that one is away", J(both) === J(["Needs your answer", WHOLE]), J(both));
    await at("away"); await p.ev("window.__down(true);1"); await p.waitFor(panelLost, 9000); await p.ev("window.__stage.posts=[];1"); await press(AWAY_HERE); const dead = await json(`[document.querySelector(${J(AWAY_HERE)}).getAttribute('aria-disabled'),window.__stage.posts.length]`); await p.ev("window.__down(false);1"); await p.waitFor(`!${panelLost}`, 9000);
    check("away while APAD does not answer: the press is off", J(dead) === J(["true", 0]), J(dead));

    // ---- a press that is not taken ----
    await at("away"); await answers(500, { error: WHY }); await press(AWAY_HERE); const no1 = await p.waitFor(`${awayHere}===${J(`${SAYS} | ${WHY} | ${HERE}`)}`, 5000), f1 = await p.ev(focus); await shot(p, "away-error-session");
    await at("away-project"); await answers(500, { error: WHY }); await press(AWAY_PROJECT); const no2 = await p.waitFor(`${awayOnProject}.includes(${J(`| ${WHY} | ${HERE}`)})`, 5000), f2 = await p.ev(focus), once = await json(`document.body.innerText.split(${J(WHY)}).length-1`); await shot(p, "away-error-project");
    await answers(200, { ok: true, path: PATH, away: null }); await press(AWAY_PROJECT); const ok2 = await p.waitFor(`${awayOnProject}===''`, 5000), f3 = await p.ev(`document.getElementById('panel').contains(document.activeElement)`);
    await at("everyday"); await answers(500, { error: WHY }); await p.ev(pressPage(GONE)); const note = `document.getElementById('topnote')`, no3 = await p.waitFor(`${note}.checkVisibility()&&${note}.textContent.startsWith(${J(WHY)})`, 5000) && await p.ev(awayHere) === ""; await answers(200, { ok: true, path: PATH, away: AWAY }); await p.ev(`[...${note}.querySelectorAll('button')].find((x)=>x.textContent===${J(GONE)}).click();1`); const ok3 = await p.waitFor(`${awayHere}===${J(WHOLE)}&&!${note}.textContent.includes(${J(WHY)})`, 5000);
    check("away: a press that is not taken says why in the server's words, once, where it was pressed; nothing else changes, the focus stays, and the same press works the next time", no1 && f1 === "away-here I'm here" && no2 && f2 === "proj-away I'm here" && once === 1 && ok2 && f3 === true && no3 && ok3, J({ no1, f1, no2, f2, once, ok2, f3, no3, ok3 }));

    // ---- a press that is not taken, and then the server says that it is so by other means ----
    const now = (away: typeof AWAY | null) => p.ev(`(()=>{const st=window.__stage,on=(l)=>l.map((x)=>x.name===${J(NAME)}?{...x,away:${J(away)}}:x);st.projects=on(st.projects);st.sessions=on(st.sessions);window.__push({type:'sessions',sessions:st.sessions});window.__push({type:'projects'});return 1})()`);
    await at("away-project"); await answers(500, { error: WHY }); await press(AWAY_PROJECT); const m1 = await p.waitFor(`${awayOnProject}.includes(${J(WHY)})`, 5000); await now(null); const m2 = await p.waitFor(`${awayOnProject}===''`, 5000); await now(AWAY); const m3 = await p.waitFor(`${awayOnProject}===${J(WHOLE)}`, 5000);
    await at("everyday"); await answers(500, { error: WHY }); await p.ev(pressPage(GONE)); const m4 = await p.waitFor(`${note}.textContent.startsWith(${J(WHY)})`, 5000); await now(AWAY); const m5 = await p.waitFor(`${awayHere}===${J(WHOLE)}&&!${note}.textContent.includes(${J(WHY)})`, 5000);
    check("away: the reason of a press that was not taken goes when the server says that it is so now, and does not come back", m1 && m2 && m3 && m4 && m5, J({ m1, m2, m3, m4, m5 }));

    // ---- Project settings ----
    const open = async (s: State) => { await at(s); await p.ev("document.getElementById('proj-settings').click();1"); await p.waitFor("document.getElementById('launch').open", 5000); };
    await open(noChecks(false)); const s1 = await json(`[${guardSettings},${awaySettings}]`); await answers(200, { ok: true, path: PATH, away: AWAY }); await press(AWAY_SETTINGS); const s2 = await p.waitFor(`${awaySettings}===${J(`${SAYS} | ${LESS} | ${HERE}`)}`, 5000), f4 = await p.ev(focus);
    await answers(500, { error: WHY }); await press(AWAY_SETTINGS); const s3 = await p.waitFor(`${awaySettings}===${J(`${SAYS} | ${LESS} | ${HERE} | ${WHY}`)}`, 5000); await answers(200, { ok: true, path: PATH, away: null }); await press(AWAY_SETTINGS); const s4 = await p.waitFor(`${awaySettings}===${J(OFFERS)}`, 5000), f5 = await p.ev(focus);
    check("Project settings: I'm away with what it does, and I'm here in its place; without the checks of risky steps it says what can come up there at all; an error stands below; the focus stays on the button", J(s1) === J([`${MISSING} | ${SET_UP.why} | Set it up…`, OFFERS]) && s2 && f4 === `launch-away ${HERE}` && s3 && s4 && f5 === `launch-away ${GONE}`, J({ s1, s2, f4, s3, s4, f5, now: await p.ev(awaySettings) }));
    const states: [object, string][] = [[{ state: "on", why: null, press: null }, ""], [{ state: "off", why: "APAD switches them on by itself at its next look, within a minute or two.", press: "switch-on" }, `${MISSING} | APAD switches them on by itself at its next look, within a minute or two. | Switch on`], [{ state: "off", why: "This project uses rules of its own, which APAD leaves alone.", press: null }, `${MISSING} | This project uses rules of its own, which APAD leaves alone.`],
      [{ state: "python", why: "The checks of risky steps need Python 3, which is not installed on this computer.", press: "python" }, `${MISSING} | The checks of risky steps need Python 3, which is not installed on this computer. | Check APAD…`], [{ state: "old", why: "An older copy.", press: null }, "The checks of risky steps do not work as they should. | An older copy."], [{ state: "unknown", why: "APAD cannot follow it.", press: null }, "APAD cannot tell whether risky steps are checked here. | APAD cannot follow it."]], odd: unknown[] = [];
    for (const [x, want] of states) { await open(noChecks(true, x)); const l = await json(`[${guardSettings},${awaySettings}]`), less = ["off", "python"].includes((x as any).state); if (l[0] !== want || l[1] !== [SAYS, ...(less ? [LESS] : []), HERE].join(" | ")) odd.push([x, l]); }
    check("Project settings: each state of the checks of risky steps has the server's sentence and the one press that helps, and none where they are on", !odd.length, J(odd));
    const OFF = { state: "off", why: "You undid the update that brings them, so APAD does not switch them on by itself.", press: "switch-on" }; await open(noChecks(true, OFF)); await answers(500, { error: "The checks of risky steps could not be switched on: the disk is full.", guard: OFF }); await press(GUARD_SETTINGS); const g1 = await p.waitFor(`${guardSettings}===${J(`${MISSING} | ${OFF.why} | Switch on | The checks of risky steps could not be switched on: the disk is full.`)}`, 5000), f6 = await p.ev(focus); await shot(p, "away-settings-error");
    await answers(200, { ok: true, path: PATH, guard: { state: "on", why: null, press: null } }); await press(GUARD_SETTINGS); const g2 = await p.waitFor(`${guardSettings}==='Risky steps are checked now.'&&${awaySettings}===${J(WHOLE)}`, 5000), sent3 = await posts(), f7 = await p.ev(`document.getElementById('launch').contains(document.activeElement)&&document.activeElement.checkVisibility()`);
    check("Project settings: Switch on says why it was not taken and keeps the focus; taken, it says so, and the words for who is away follow", g1 && f6 === "launch-guard Switch on" && g2 && J(sent3) === J([["/api/projects/guard", { path: PATH }]]) && f7 === true, J({ g1, f6, g2, sent3, f7, now: await p.ev(guardSettings) }));
    await open(noChecks(false)); await press(GUARD_SETTINGS); const wizard = await p.waitFor("document.getElementById('integ').open&&!document.getElementById('launch').open", 5000), which = await p.ev("document.getElementById('integ-path').value"); await p.ev("document.getElementById('integ').close();1");
    await open(noChecks(false, states[3][0])); await press(GUARD_SETTINGS); const health = await p.waitFor("document.getElementById('menu').open&&document.getElementById('health').checkVisibility()", 5000); await p.ev("document.getElementById('menu').close();1"); check("Project settings: Set it up opens the setting up of this project, Check APAD its page", wizard && which === PATH && health, J({ wizard, which, health }));

    // ---- where not every question is refused, no place says more than is so ----
    const wrong: unknown[] = [], RISKY = "While you are away, risky steps are refused and named at the end. Other questions may wait for your answer.", WAITS = "While you are away, questions of this project's sessions may wait for your answer.", MENU = "For the whole project. ";
    const ROW = { risky: "You are away: not all questions are refused", none: "You are away, but you may be asked" }, PROJECT = { risky: "You are away, but only risky steps are sure to be refused", none: "You are away, but questions here may wait for you" }, LINE = { risky: "You are away, but only risky steps are refused", none: "You are away, but this session's questions will wait" };
    const HERE_ALL = `${MENU}This session's questions are refused.`, HERE_RISKY = `${MENU}Only risky steps are refused here.`, HERE_NONE = `${MENU}This session's questions will wait.`;
    const cases: [string, string, string, string, string, string, string][] = [ // of the open session, of one started now; then the line, the project's row, its page and settings, its settings while one is there, the menu
      ["all", "all", SAYS, SAYS, SAYS, OFFERS.split(" | ")[0], HERE_ALL], ["all", "risky", SAYS, ROW.risky, PROJECT.risky, RISKY, HERE_ALL], ["risky", "risky", LINE.risky, ROW.risky, PROJECT.risky, RISKY, HERE_RISKY],
      ["none", "all", LINE.none, ROW.none, PROJECT.none, WAITS, HERE_NONE], ["none", "none", LINE.none, ROW.none, PROJECT.none, WAITS, HERE_NONE]];
    for (const [own, fresh, line, short, whole, offer, says] of cases) {
      await at(partly(own, fresh)); const l = await json(`[${awayHere},${awayInRow(NAME)}]`); await at({ ...partly(own, fresh), page: NAME }); const page = String(await p.ev(awayOnProject)); await p.ev("document.getElementById('proj-settings').click();1"); await p.waitFor("document.getElementById('launch').open", 5000); const set = String(await p.ev(awaySettings)); await p.ev("document.getElementById('launch').close();1");
      await at(partly(own, fresh, null)); const menu = String(await p.ev(pageSays(GONE))); await p.ev(closeSmallMenu); await open({ ...partly(own, fresh, null), page: NAME }); const before2 = String(await p.ev(awaySettings)); await p.ev("document.getElementById('launch').close();1");
      const is = [...l, page, set, menu, before2], want = [`${line} | ${HERE}`, short, `${whole} | ${HERE}`, `${whole} | ${HERE}`, says, `${offer} | ${GONE}`]; if (J(is) !== J(want)) wrong.push([own, fresh, is, want]);
    }
    await at(partly("none", "none", UNTIL)); const late = String(await p.ev(awayHere)); if (!/^You are away until Sat.*8:00.*, but this session's questions will wait \| I'm here$/.test(late)) wrong.push(late);
    check("away where a session's own questions, or all of them, still wait: the line under the bar, the project's row, its page, its settings and the menu say what is refused and what still waits", !wrong.length, J(wrong));

    // ---- each state at each size ----
    const bad: string[] = [], look = async (name: string, id: string) => { const m = String(await p.ev(measure(id))); if (m) bad.push(`${name}: ${m}`); await shot(p, `away-${name}`); };
    const rowLines = `(()=>{const e=[...document.querySelectorAll('#panel-list li[data-project="${NAME}"] small')].find((x)=>/away/.test(x.textContent));return Math.round(e.getBoundingClientRect().height/parseFloat(getComputedStyle(e).lineHeight))})()`, tall = (name: string, z: (typeof PANEL_SIZES)[number], n: number) => { if (n > (z[1] < 390 ? 3 : 2)) bad.push(`${name}: ${n} lines in the project's row`); };
    for (const z of PANEL_SIZES) {
      await size(z); for (const n of ["away", "away-page", "away-asked-before"]) { await at(n); if (z[4]) { await p.ev("document.body.classList.remove('panel-open');1"); await p.waitFor(panelAway, 5000); } await p.waitFor(`!${free}`, 5000); await look(`${n}-${z[0]}`, "away-here"); }
      for (const own of ["risky", "none"]) { await at({ ...partly(own, own, UNTIL), shut: true }); if (z[4]) { await p.ev("document.body.classList.remove('panel-open');1"); await p.waitFor(panelAway, 5000); } await p.waitFor(`!${free}`, 5000); await look(`${own}-${z[0]}`, "away-here"); await at({ ...partly(own, own, UNTIL), page: NAME }); await p.waitFor(panelInView, 5000); await look(`project-${own}-${z[0]}`, "proj-away"); await at(partly(own, own, UNTIL)); await p.waitFor(panelInView, 5000); tall(`list-${own}-${z[0]}`, z, await json(rowLines)); await shot(p, `away-list-${own}-${z[0]}`); }
      await at({ ...partly("none", "none", null), shut: true }); if (z[4]) await p.waitFor(panelAway, 5000); await p.ev(openPageMenu); await p.waitFor("[...document.querySelectorAll('[role=menu]')].every((m)=>!m.getAnimations().length)", 5000); await shot(p, `away-menu-${z[0]}`); await p.ev(closeSmallMenu);
      await at("away"); await p.waitFor(panelInView, 5000); tall(`list-${z[0]}`, z, await json(rowLines)); await shot(p, `away-list-${z[0]}`); await at("away-project"); await p.waitFor(panelInView, 5000); await look(`project-${z[0]}`, "proj-away");
      for (const away of [true, false]) { await open(noChecks(away)); await p.ev("document.getElementById('launch-guard').scrollIntoView({block:'start'});1"); await look(`settings-${away ? "away" : "here"}-${z[0]}`, "launch"); await p.ev("document.getElementById('launch').close();1"); }
    }
    check("away: each place at 1280, 390 and 360 px: nothing wider than the screen or over another control, controls 44 px high on a phone, contrast 4.5:1, a project's row says it in two lines at most (three at 360)", !bad.length, bad.join("\n")); await size(PANEL_SIZES[0]); await p.close(); pages.length = 0;

    // ---- a real server: two worktrees of one repository ----
    const q = await b.page(srv.url); pages.push(q); await q.waitFor(`document.getElementById('login').hidden&&${projectKnown("garden")}&&${projectKnown("garden-two")}`, 20000); const dir = join(local, "agentic-pipeline-playbook", "unattended"), files = () => (existsSync(dir) ? readdirSync(dir).length : 0);
    await q.ev(openProjectSettings("garden")); await q.waitFor(`${awaySettings}===${J(OFFERS)}`, 10000); const before = files(); await q.click(AWAY_SETTINGS); const r1 = await q.waitFor(`${awaySettings}.startsWith(${J(SAYS)})`, 10000); await q.ev(closeProject); const r2 = await q.waitFor(`${awayInRow("garden")}===${J(SAYS)}&&${awayInRow("garden-two")}===${J(SAYS)}`, 10000), kept = files();
    await q.ev(openProjectSettings("garden-two")); await q.ev("document.getElementById('launch').close();1"); const r3 = await q.waitFor(`${awayOnProject}===${J(WHOLE)}`, 10000); await q.click(AWAY_PROJECT); await q.waitFor(`${awayOnProject}===''`, 10000); await q.ev(toList); const r4 = await q.waitFor(`${awayInRow("garden")}===''&&${awayInRow("garden-two")}===''`, 10000) && await until(() => files() === 0, 5000);
    check("away with a real server: I'm away in one worktree's settings writes one file, and both worktrees say so; I'm here on the other one's page ends it for both", before === 0 && r1 && r2 && kept === 1 && r3 && !!r4, J({ before, r1, r2, kept, r3, r4 }));
  } catch (e) { check("the checks of who is away ran to the end", false, String((e as Error).stack ?? e).slice(0, 900)); }
  finally { for (const p of pages) await p.close().catch(() => {}); if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uiaway-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await awayPageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  process.exit(bad ? 1 : 0);
}
