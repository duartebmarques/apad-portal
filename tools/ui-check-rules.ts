// D124 for ./apad uicheck: a project's rules files kept current, driven in the browser as a user does, against a real
// server and projects made from the playbook's tests/fixtures/ages (the fixtures tools/project-update-test.ts uses):
//  automatic:  a project updated by itself at start shows the quiet "Rules updated (N files)" line; its Undo asks
//              once and puts the files back
//  choice:     a project whose edited line needs a choice: the chip, the one dialog (its groups), "Use the new text"
//              writes it (result card), "Keep mine" leaves it and the chip goes
//  waiting:    a file with uncommitted changes: its sentence in the dialog; once committed, Check again updates it
//  saving:     "Save my change": what it commits is said first; a refusal in its place; then one commit of that file and
//              the update at once; saved elsewhere meanwhile: shown again
//  row:        Check again on the row itself, up to date or waiting
//  colours:    amber only for a choice, a failure red with its cause and Check again, an update ready plain (staged)
//  identity:   "Set name and e-mail…" ticks the box for every repository, a later form opens without it
//  path:       a project with a git server: the sentence on the playbook's path before and after the update
//  changed:    the plan changed after it was shown: 409, the plan shown again, nothing written
//  switch:     "Update rules files by themselves" off on the page Rules: Check all now writes nothing
//  words:      the renamed labels, and the phone's start screen
import "./help";
import { NO_AGENTS } from "./suite";
import { measure } from "./ui-check-notes";
import { until as wait } from "./wait";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { pythonArgv } from "../server/os";
import { startTestServer } from "./test-server";
import { menuNews, thePanel, openProjectSettings, projectDialog, closeProject, menuButton, openMenu, openMenuPage, openRulesPage, rulesHeadings, ruleOf, ruleSays, undoRuleOf, seeRuleOf, undoAllButton, undoAllRules, undoneSays, rulesNotices, askAgain, ruleState, ruleWhy, ruleButton, openRuleOf } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify;

export async function rulesPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; apadDir: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, APAD_DIR = o.apadDir, S = join(o.tmp, "rules"), home = join(S, "home"), st = join(S, "state"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts");
  const PB = join(APAD_DIR, "agentic-pipeline-playbook"), AGES = join(PB, "tests", "fixtures", "ages");
  if (!existsSync(join(PB, "bin", "update-project")) || !existsSync(AGES)) { check("rules files: the playbook (with its tests/fixtures/ages) is checked out", false, "missing: the playbook submodule"); return; }
  if (!pythonArgv()) { check("rules files: Python 3 is installed (the playbook's tool needs it)", false, "not found"); return; }
  for (const d of [home, st, root]) mkdirSync(d, { recursive: true });
  // git's name and e-mail for every project (the update records itself in the project's history)
  writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Sample User\n\temail = sample@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n");
  const genv: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, ".gitconfig") };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]) delete genv[k];
  const g = (d: string, ...a: string[]) => Bun.spawnSync(["git", "-C", d, ...a], { stdout: "pipe", stderr: "pipe", env: genv }).stdout.toString().trim();
  const txt = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
  const today = new Date().toISOString().slice(0, 10), pbPath = PB.split("\\").join("/");
  const files = (d: string): string[] => (readdirSync(d, { recursive: true }) as string[]).map(String).filter((f) => statSync(join(d, f)).isFile());
  const age = (name: string, dest: string, mine?: string) => {
    const d = join(root, dest); mkdirSync(d, { recursive: true });
    for (const f of files(join(AGES, name))) { const q = join(d, f); mkdirSync(join(q, ".."), { recursive: true }); writeFileSync(q, txt(join(AGES, name, f)).split("{{PLAYBOOK}}").join(pbPath).split("{{TODAY}}").join(today)); }
    if (mine) writeFileSync(join(d, "CLAUDE.md"), txt(join(d, "CLAUDE.md")).replace("Playbook state: ", `Playbook state: ${mine} — `));
    g(d, "init", "-q"); g(d, "add", "-A"); g(d, "commit", "-qm", "the project as it was");
    return d;
  };
  const alpha = age("before-history", "alpha"), alpha0 = txt(join(alpha, "CLAUDE.md"));
  const beta = age("v4", "beta", "BETA WORDS"), gamma = age("v4", "gamma", "GAMMA WORDS"), eps = age("v4", "eps", "EPS WORDS");
  const delta = age("before-history", "delta"); writeFileSync(join(delta, "CLAUDE.md"), txt(join(delta, "CLAUDE.md")) + "A line not committed yet.\n");
  const lambda = age("before-history", "lambda"), mu = age("before-history", "mu"), nu = age("before-history", "nu");
  for (const d of [lambda, mu, nu]) writeFileSync(join(d, "CLAUDE.md"), txt(join(d, "CLAUDE.md")) + "A line not committed yet.\n");
  writeFileSync(join(mu, "notes.txt"), "other work\n"); // not named by the wait: Save my change leaves it alone
  const theta = age("v4", "theta"); writeFileSync(join(theta, "CLAUDE.md"), Buffer.concat([readFileSync(join(theta, "CLAUDE.md")), Buffer.from([0xff, 0xfe, 0x0a])])); g(theta, "commit", "-qam", "not UTF-8");
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);
if (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }
if (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings"); process.exit(0); }
setInterval(() => {}, 1000);
`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n- new_projects_root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n`);
  const env: Record<string, string> = { ...genv, APAD_TEST: "1", APAD_TEST_GH: "none", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_CONFIG_POLL_MS: "300" };
  for (const k of ["CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "GH_TOKEN", "GITHUB_TOKEN", "APAD_PLAYBOOK_DIR"]) delete env[k];
  let log = "", proc: Bun.Subprocess | null = null;
  let base = "", tok = "";
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { authorization: "Bearer " + tok, "content-type": "application/json", origin: base }, body: body === undefined ? undefined : J(body) }); let x: any = null; try { x = await r.json(); } catch {} return { status: r.status, j: x }; };
  const until = (f: () => Promise<boolean>, ms: number) => wait(async () => { try { return await f(); } catch { return false; } }, ms); // a page or server between two states may refuse
  const entry = async (d: string) => { const n = d.split(/[\\/]/).pop(); return ((await call("GET", "/api/project-update")).j?.projects ?? []).find((e: any) => e.name === n); };
  const pages: Page[] = [];
  try {
    const srv = await startTestServer({ config: cfg, state: st, env, onProc: (x) => { proc = x; }, onLog: (t) => { log = (log + t).slice(-3000); } }).catch((e) => e as Error);
    if (srv instanceof Error) { check("rules files: the test server started", false, srv.message); return; }
    base = srv.base; tok = srv.token;
    const settled = await until(async () => { const a = await entry(alpha), bt = await entry(beta), d = await entry(delta); return a?.state === "up-to-date" && !!a.last && bt?.state === "needs-you" && d?.state === "waiting" && (await entry(gamma))?.state === "needs-you" && (await entry(eps))?.state === "needs-you" && (await Promise.all([lambda, mu, nu].map(entry))).every((e) => e?.cause === "unsaved") && (await entry(theta))?.state === "error"; }, 90_000);
    check("rules files: at start the server updates what is safe by itself and lists the rest (alpha updated; beta, gamma, eps need a choice; delta waits)", settled, J((await call("GET", "/api/project-update")).j?.projects?.map((e: any) => [e.name, e.state])));
    const p = await b.page(`${base}/?token=${encodeURIComponent(tok)}`); pages.push(p);
    await p.waitFor(`${menuButton} && !document.body.classList.contains('locked')`, 10000);
    const rulesText = `document.getElementById('rules').textContent`;

    // automatic: what it did stands on the page Rules, not in the panel; its Undo
    const quiet = await p.waitFor(`${ruleState("alpha")}==='ok'&&/^Updated (just now|\\d+ min ago): /.test(${ruleSays("alpha")})&&!/rules/i.test(${thePanel}.innerText.replace(${menuNews},''))`, 15000); // Menu's second line names that page for the other projects, which wait for a choice
    await shot(p, "rules-quiet-line");
    await p.ev(`${undoRuleOf("alpha")}; 1`);
    const asked = await p.waitFor(`document.getElementById('ask').open && /Undo the rules update of alpha/.test((document.getElementById('ask-title').textContent+' '+document.getElementById('ask-text').textContent))`, 5000);
    await p.ev(`(()=>{document.getElementById('ask-yes').click();return 1})()`);
    const undone = await p.waitFor(`/^Undone: alpha, \\d+ files? put back\\.$/.test(${undoneSays}) && /^Undone just now/.test(${ruleSays("alpha")})`, 30000);
    check("automatic update: the page Rules says what it did, with Undo, and the panel says nothing of it; Undo asks once and puts the files back (in the project too)", quiet && asked && undone && txt(join(alpha, "CLAUDE.md")) === alpha0 && g(alpha, "status", "--porcelain") === "",
      J({ quiet, asked, undone, same: txt(join(alpha, "CLAUDE.md")) === alpha0, status: g(alpha, "status", "--porcelain") }));

    // a choice: its button → dialog → Use the new text → result card
    const openChip = async (n: string) => { await p.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${openRuleOf(n)};return 1})()`); return p.waitFor(`document.getElementById('rules').open && !!document.querySelector('#rules .rg-choice .ri-opts')`, 15000); };
    const chip = await p.waitFor(`${ruleState("beta")}==='choice'&&${ruleButton("beta")}.textContent==='Choose…'`, 10000);
    await p.ev(`${openRuleOf("beta")}; 1`);
    const dlg = await p.waitFor(`document.getElementById('rules').open && !!document.querySelector('#rules .rg-choice .ri-opts')`, 15000);
    const groups = await p.ev(`[...document.querySelectorAll('#rules .rg h3')].map((h)=>h.textContent).join('|')`);
    const shown = await p.ev(`(()=>{const t=${rulesText};return /Update rules for beta/.test(t)&&/Your line/.test(t)&&/BETA WORDS/.test(t)&&/The new text/.test(t)&&document.querySelectorAll('#rules .rg-choice .rx').length===2&&!/needs? your choice\\./.test(t)&&/Your line stays exactly as you wrote it, and the project counts as up to date\\. APAD asks again only when you change that line\\./.test(document.querySelector('#rules .ri-opt:has(input[value=mine])').textContent)&&/Your line is replaced; it stays in the restore point/.test(document.querySelector('#rules .ri-opt:has(input[value=new])').textContent)&&/This line tells sessions/.test(t)&&!/--take|update-project|bin\\//.test(t)})()`);
    await shot(p, "rules-dialog-choice");
    await p.ev(`(()=>{document.querySelector('#rules .ri-opts input[value=new]').click();document.getElementById('rules-go').click();return 1})()`);
    const cardText = `document.getElementById('rules-result').textContent`;
    const card = await p.waitFor(`!document.getElementById('rules-result').hidden && /Updated 1 file\\./.test(${cardText}) && document.getElementById('rules-title').textContent==='Rules of beta' && !document.getElementById('rules-state').getClientRects().length && /\\.You used the new text for 1 line of CLAUDE\\.md \\(yours is in the restore point\\)\\./.test(${cardText}) && /APAD saved this as one commit on branch main of beta/.test(${cardText})`, 30000);
    await shot(p, "rules-result");
    const chipGone = await p.waitFor(`${ruleState("beta")}==='ok'`, 10000);
    check("a choice: the page Rules has the project under \"Need your choice\", and its Choose… opens one dialog with Needs your choice (your line, the new text, what keeping yours loses); Use the new text writes it, the result card says Updated 1 file, what was done to whose text and that it is one commit on branch main of beta, the project stands under up to date",
      chip && dlg && /Needs your choice \(1\)/.test(String(groups)) && shown === true && card && chipGone && !txt(join(beta, "CLAUDE.md")).includes("BETA WORDS") && g(beta, "status", "--porcelain") === "", J({ chip, dlg, groups, shown, card, chipGone, text: await p.ev(cardText) }));
    // Keep mine
    await openChip("gamma");
    await p.ev(`(()=>{document.getElementById('rules-go').click();return 1})()`);
    const kept = await p.waitFor(`/You kept your line: it stays as you wrote it, nothing was written/.test(${rulesText})`, 30000);
    const gammaOk = await until(async () => (await entry(gamma))?.state === "up-to-date", 10000);
    check("a choice: Keep mine (the default) leaves the line as written, says so, and the project reads up to date", kept && gammaOk && txt(join(gamma, "CLAUDE.md")).includes("GAMMA WORDS") && await p.waitFor(`${ruleState("gamma")}==='ok'`, 5000), J({ kept, gammaOk }));

    // waiting: the sentence; committed, Check again updates it
    await p.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${openRuleOf("delta")};return 1})()`);
    const wait = await p.waitFor(`document.getElementById('rules').open && /^CLAUDE\\.md in delta has a change that is not saved to the project's history yet, so APAD leaves it alone\\. The update follows by itself once that change is saved or taken back\\.$/.test(document.getElementById('rules-state').textContent) && !document.getElementById('rules-check').hidden && !document.getElementById('rules-check').classList.contains('primary') && document.getElementById('rules-go').textContent==='Save my change' && !/run again|Nothing to do/i.test(document.getElementById('rules').innerText) && ${ruleState("delta")}==='unsaved'`, 15000);
    await shot(p, "rules-waiting");
    g(delta, "commit", "-qam", "committed now");
    await p.ev(`(()=>{document.getElementById('rules-check').click();return 1})()`);
    const cleared = await p.waitFor(`!document.getElementById('rules-result').hidden && /Updated/.test(document.getElementById('rules-result').textContent)`, 30000);
    check("waiting: a file with uncommitted changes: it waits for the user's change, one sentence that says what ends it, Save my change and Check again; after a commit made elsewhere, Check again updates it", wait && cleared && (await entry(delta))?.state === "up-to-date" && g(delta, "status", "--porcelain") === "", J({ wait, cleared, e: (await entry(delta))?.state }));

    // Save my change: what it will commit, a refusal in its place (no branch), then the commit of that file alone and the update
    const closeAll = `for(const d of document.querySelectorAll('dialog[open]'))d.close();`, dlgText = `document.getElementById('rules').innerText`;
    const openWait = async (n: string) => { await p.ev(`(()=>{${closeAll}${openRuleOf(n)};return 1})()`); return p.waitFor(`document.getElementById('rules').open && !!document.querySelector('#rules .rg-save') && document.getElementById('rules-go').textContent==='Save my change'`, 15000); };
    const hm = g(mu, "rev-parse", "HEAD"); g(mu, "checkout", "-q", "--detach");
    const offered = await openWait("mu"); const what = String(await p.ev(`document.querySelector('#rules .rg-save').innerText`)), which = String(await p.ev(`document.getElementById('rules-state').textContent`));
    await shot(p, "rules-save-change");
    await p.ev(`(()=>{document.getElementById('rules-go').click();return 1})()`);
    const refused = await p.waitFor(`/Your change was not saved\\s+mu is showing an earlier state of the project\\. A change saved now would not become part of the newest one\\./.test(${dlgText}) && !document.querySelector('#rules .rg-save') && document.getElementById('rules-go').textContent==='Try again' && !document.getElementById('rules-go').disabled`, 30000), hr = g(mu, "rev-parse", "HEAD");
    await shot(p, "rules-save-refused");
    g(mu, "checkout", "-q", "main");
    await p.ev(`(()=>{document.getElementById('rules-go').click();return 1})()`);
    const savedOk = await p.waitFor(`!document.getElementById('rules-result').hidden && /Updated \\d+ files?\\./.test(document.getElementById('rules-result').textContent) && /^Saved your change to CLAUDE\\.md on branch main\\.$/.test((document.querySelector('#rules .rules-saved')||{}).textContent||'')`, 60000);
    await shot(p, "rules-save-result");
    const mine = g(mu, "show", "--name-only", "--format=", "HEAD~1");
    check("Save my change: the dialog says which file it saves, in the history, nothing else with it and nothing sent; a refusal stands there with Try again and changes nothing; then one commit of that file alone, the update at once, and both are said; other work stays as it was",
      offered && /^CLAUDE\.md in mu has a change/.test(which) && /^\s*Your change is saved in mu's history\./.test(what) && /nothing is sent anywhere/.test(what) && refused && hr === hm && savedOk && mine === "CLAUDE.md" && g(mu, "rev-parse", "HEAD~2") === hm && txt(join(mu, "CLAUDE.md")).includes("A line not committed yet.") && g(mu, "status", "--porcelain") === "?? notes.txt",
      J({ offered, what, which, refused, savedOk, mine, log: g(mu, "log", "--oneline"), st: g(mu, "status", "--porcelain"), text: await p.ev(dlgText) }));
    // saved elsewhere while the dialog was open: shown again, nothing more saved
    const openNu = await openWait("nu"); g(nu, "commit", "-qam", "saved elsewhere"); const hn = g(nu, "rev-parse", "HEAD");
    await p.ev(`(()=>{document.getElementById('rules-go').click();return 1})()`);
    const shownAgain = await p.waitFor(`/^The files with changes are others than shown; they are shown again\\. Nothing was saved\\.$/.test((document.querySelector('#rules .rules-again')||{}).textContent||'') && !document.querySelector('#rules .rg-save') && document.getElementById('rules-go').textContent==='Update rules'`, 30000);
    check("Save my change after the change was saved elsewhere: the new state is shown with one sentence, nothing is committed", openNu && shownAgain && g(nu, "rev-parse", "HEAD") === hn, J({ openNu, shownAgain, text: await p.ev(dlgText) }));
    await call("POST", "/api/project-update/check", { path: nu }); // its update is made now, not at some later scan (the switch is off by then)
    // Check again: up to date (in the project's dialog; the row has no mark), and waiting (on the row, under the reason)
    await p.ev(`(()=>{${closeAll}return 1})()`);
    // the dialog moved on to another project while a save runs: its answer does not take that dialog over
    await openWait("lambda");
    await p.ev(`(()=>{const f=window.fetch;window.fetch=async(u,o)=>{if(String(u)!=='/api/project-update/save')return f(u,o);window.fetch=f;await new Promise((r)=>{window.__answer=r});const e=(await (await f('/api/project-update',{headers:o.headers})).json()).projects.find((x)=>x.name==='lambda');return new Response(JSON.stringify({error:'shown again',changed:true,project:e}),{status:409,headers:{'content-type':'application/json'}})};document.getElementById('rules-go').click();return 1})()`);
    const busy = await p.ev(`document.getElementById('rules-go').disabled && document.getElementById('rules-go').textContent==='Saving…'`), onEps = await openChip("eps");
    await p.ev(`(()=>{window.__answer();return 1})()`); await Bun.sleep(1200);
    const stays = await p.ev(`document.getElementById('rules-title').textContent==='Update rules for eps' && !document.querySelector('#rules .rules-again') && !document.getElementById('rules-go').disabled && document.getElementById('rules-go').textContent==='Update rules'`);
    check("the dialog opened for another project while Save my change runs stays on that project, its buttons usable", busy === true && onEps && stays === true, J({ busy, onEps, stays, t: await p.ev(dlgText) })); await p.ev(`(()=>{${closeAll}return 1})()`);
    const at0 = (await entry(gamma))?.checkedAt; await Bun.sleep(20);
    const rl = `document.getElementById('launch-rules')`, okTag = await p.ev(`(()=>{if(${ruleState("gamma")}!=='ok'||${ruleButton("gamma")})return false;${openProjectSettings("gamma")};const b=${rl}.querySelector('.lr-check');if(!b||!/^Rules files: up to date/.test(${rl}.textContent))return false;b.focus();b.click();return true})()`);
    const okSaid = await p.waitFor(`${rl}.querySelector('.lr-word')?.textContent==='Up to date'&&document.activeElement===${rl}.querySelector('.lr-check')`, 30000), at1 = (await entry(gamma))?.checkedAt;
    // news of the rules draws the line anew: the button in use keeps the focus
    await p.ev(`window.__was=document.activeElement;1`); await call("POST", "/api/project-update/check", { path: gamma }); const held = await p.waitFor(`!window.__was.isConnected&&document.activeElement===${rl}.querySelector('.lr-check')`, 30000);
    await p.ev(`(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(String(u)!=='/api/project-update/check')return f(u,o);window.fetch=f;return Promise.reject(new TypeError('Failed to fetch'))};${rl}.querySelector('.lr-check').click();return 1})()`);
    const notSaid = await p.waitFor(`/APAD is not answering/.test(${rl}.querySelector('.lr-word')?.textContent??'')`, 10000); await p.ev(`${closeProject}; 1`);
    // a wait the user has no choice in: a merge in progress (the marker git writes), gone before the commit below
    const merging = join(lambda, ".git", "MERGE_HEAD"), saves = await p.ev(`${ruleButton("lambda")}.textContent`);
    writeFileSync(merging, g(lambda, "rev-parse", "HEAD") + "\n"); await call("POST", "/api/project-update/check", { path: lambda }); await p.ev(`window.dispatchEvent(new Event('focus'))`);
    await p.waitFor(`${ruleState("lambda")}==='wrong' && ${ruleButton("lambda")}.textContent==='Check again'`, 15000);
    const still = await p.ev(`(()=>{const b=${ruleButton("lambda")};if(!b||b.textContent!=='Check again')return false;b.click();return true})()`) && await p.waitFor(`/Checked just now/.test((${ruleOf("lambda")}.querySelector('.rd-word')||{}).textContent||'')`, 30000);
    await shot(p, "rules-row-check");
    rmSync(merging, { force: true }); g(lambda, "commit", "-qam", "committed now");
    await p.ev(`${ruleButton("lambda")}.click(); 1`);
    const rowUpd = await p.waitFor(`${ruleState("lambda")}==='ok' && /^Updated just now/.test(${ruleSays("lambda")})`, 60000);
    check("Check again: a project whose rules are up to date has no button on the page, and its own dialog checks (the answer there, the focus kept, also when news of the rules draws the line anew; APAD not answering is said), in the row still waiting for a merge (\"Checked just now.\"), and once that has ended and the change is saved it brings the update; a row waiting for the user's change offers Save… instead", saves === "Save…" && okTag === true && okSaid && held && notSaid && !!at1 && at1 !== at0 && still && rowUpd, J({ saves, okTag, okSaid, held, notSaid, at0, at1, still, rowUpd, e: (await entry(lambda))?.state }));

    // a check that fails (a CLAUDE.md that is not text, for real): its cause in plain words, one action, Check again
    const cause = await p.waitFor(`${ruleState("theta")}==='wrong' && [...${ruleOf("theta")}.querySelectorAll('.prob-t, .prob-s')].map((x)=>x.textContent).join('|')==="theta: APAD cannot read the rules file CLAUDE.md|It is saved in an older format, with characters that APAD does not understand." && /not saved as UTF-8/.test(${ruleOf("theta")}.querySelector('.prob details').textContent) && [...${ruleOf("theta")}.querySelectorAll('.prob-act button')].map((b)=>b.textContent).join()==='Fix it,Check again,Open folder' && ${ruleOf("theta")}.closest('#pbm-rules > li')===document.querySelector('#pbm-rules > li') && ${ruleOf("theta")}.querySelector('.fix-said').textContent===${J("Opens a session that solves it. Nothing is lost without your yes.")}`, 15000);
    await shot(p, "rules-check-failed");
    // Fix it, in its row and in the dialog: a session in that project; the same one from Project settings; mended, the end of its turn is enough
    const CAPTION = "Opens a session that solves it. Nothing is lost without your yes.", btnsOf = (q: string) => `[...document.querySelectorAll('${q}')].filter((x)=>x.checkVisibility()).map((x)=>x.textContent+(getComputedStyle(x).backgroundColor===window.__lime?'*':'')).join()`, sizes: string[] = [], fixers = async () => ((await call("GET", "/api/sessions")).j.sessions as any[]).filter((s) => s.running && s.workTask === "apad:rules"), closed = () => p.waitFor(`!document.querySelector('dialog[open]')`, 20000);
    const looks = async (id: string, name: string) => { for (const [s, w, h, mobile] of [["desktop", 1280, 800, false], ["phone", 390, 844, true], ["phone360", 360, 780, true]] as const) { await p.viewport(w, h, mobile ? 2 : 1, mobile); await p.waitFor(`innerWidth===${w}`); await p.ev(`document.querySelector('#${id} .fix-part').scrollIntoView({block:'center'});1`); const m = String(await p.ev(measure(id))).split(" ; ").filter((x) => x && !/^words: (git|command|address)$|^low control 42: For the playbook's maintainers/i.test(x) /* the line's own name; there before */).join(" ; "); if (m) sizes.push(`${name}, ${s}: ${m}`); await shot(p, `rules-${name}-${s}`); } await p.viewport(1280, 800, 1, false); await p.waitFor(`innerWidth===1280`); };
    await p.ev(`(()=>{const e=document.createElement('i');e.style.background='var(--accent)';document.body.append(e);window.__lime=getComputedStyle(e).backgroundColor;e.remove();return 1})()`); await p.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${openMenu};${openRulesPage};return 1})()`); await p.waitFor(`!!${ruleOf("theta")}?.checkVisibility()`, 10000); await looks("menu", "page-problem"); await p.ev(`document.querySelector('#pbm-rules .prob summary').click();1`); await looks("menu", "page-problem-details");
    const seenAs = await p.ev(btnsOf("#playbook-sec button")), offers = /^Fix it\*,Check again,Open folder(,|$)/.test(String(seenAs)) && !String(seenAs).includes("*", 7); // one filled on the whole page: the problem's, not the choice below it
    await p.ev(`${ruleOf("theta")}.querySelector('.fix-part button').click();1`); const away = await closed(); await until(async () => (await fixers()).length === 1, 20000); const mender = (await fixers())[0];
    await p.ev(`${openProjectSettings("theta")};1`); const own = `[...document.querySelectorAll('#launch-problems .prob')].find((x)=>/cannot read the rules file CLAUDE\\.md/.test(x.querySelector('.prob-t')?.textContent))`; /* its own block: the box of the safety checks, which are off here, stands above it and has the one filled button */ const there = await p.waitFor(`!document.querySelector('#launch .launch-looks')&&/^Turn safety checks on\\*,Open the session(,[^*]*)?$/.test(${btnsOf("#launch-problems button")})&&!!${own}&&${btnsOf("#launch-rules button")}==='Check again'`, 20000); await looks("launch", "unreadable-settings"); await p.ev(`[...${own}.querySelectorAll('button')].find((x)=>x.textContent==='Open the session').click();1`); const same = await closed() && (await fixers()).length === 1;
    writeFileSync(join(theta, "CLAUDE.md"), readFileSync(join(theta, "CLAUDE.md")).subarray(0, -3)); g(theta, "commit", "-qam", "text again"); await p.ev(`(()=>{${openMenu};${openRulesPage};return 1})()`); await p.waitFor(`!!${ruleOf("theta")}`, 10000); const before0 = await p.ev(ruleState("theta")); mkdirSync(join(st, "usage"), { recursive: true }); writeFileSync(join(st, "usage", `${mender?.id}.done`), `${Date.now()}\n`);
    const mended = await p.waitFor(`${ruleState("theta")}!=='error'&&![...document.querySelectorAll('#pbm-rules button')].some((b)=>/^(Fix it|Open the session)$/.test(b.textContent))`, 40000) && await until(async () => (await entry(theta))?.state === "up-to-date", 10000);
    // the dialog open on a project, and a problem comes: the block stands in it
    await openChip("eps"); const midway = join(eps, ".git", "MERGE_HEAD"); writeFileSync(midway, g(eps, "rev-parse", "HEAD") + "\n"); await call("POST", "/api/project-update/check", { path: eps });
    const inDialog = await p.waitFor(`/^Putting two versions together was started and not finished/.test(document.querySelector('#rules-body .prob')?.innerText)&&document.querySelector('#rules-body .prob .fix-said').textContent===${J(CAPTION)}&&${btnsOf("#rules-body button")}==='Fix it*'&&document.getElementById('rules-fail').hidden`, 30000); await looks("rules", "dialog-problem"); rmSync(midway, { force: true }); await call("POST", "/api/project-update/check", { path: eps }); await p.ev(`document.getElementById('rules').close();1`); await p.waitFor(`${ruleState("eps")}==='choice'`, 30000);
    check("a check that fails names its cause (a CLAUDE.md that is not text): the page Rules has it on top as the block a problem has everywhere, the project in its title, with the one filled button of the page; the press has one session of that project mend the file; Check again and Open folder are quiet beside it; an open dialog that a problem reaches shows the block too; Project settings has the same button, below the box of the safety checks, and opens that session; mended, the end of its turn clears the row without Check again", cause && offers && away && mender?.path === theta && there && same && before0 === "wrong" && mended && !sizes.length && inDialog, J({ inDialog, cause, offers, seenAs, away, at: mender?.path, there, same, before0, mended, sizes, err: await p.ev(ruleWhy("theta")), e: await entry(theta) }));
    await fetch(`${base}/api/sessions/${mender?.id}/kill`, { method: "POST", headers: { authorization: "Bearer " + tok, origin: base } });

    // changed since shown: 409, shown again, nothing written
    await openChip("eps");
    writeFileSync(join(eps, "CLAUDE.md"), txt(join(eps, "CLAUDE.md")).replace("EPS WORDS", "EPS OTHER WORDS")); g(eps, "commit", "-qam", "changed meanwhile");
    const h = g(eps, "rev-parse", "HEAD");
    await p.ev(`(()=>{document.querySelector('#rules .ri-opts input[value=new]').click();document.getElementById('rules-go').click();return 1})()`);
    const again = await p.waitFor(`!!document.querySelector('#rules .rules-again') && /changed since this was shown/.test(document.querySelector('#rules .rules-again').textContent) && /EPS OTHER WORDS/.test(${rulesText})`, 30000);
    await shot(p, "rules-changed");
    check("the plan changed after it was shown: the dialog shows it again with one sentence, nothing written", again && g(eps, "rev-parse", "HEAD") === h && txt(join(eps, "CLAUDE.md")).includes("EPS OTHER WORDS"), J({ again }));
    await p.ev(`(()=>{document.getElementById('rules').close();return 1})()`);

    // colours and causes (staged states): amber only for a choice, a failure red with its cause and Check again, an update ready plain
    const fake2 = (patch: string) => p.ev(`(()=>{const f=window.__rf||window.fetch;window.__rf=f;window.fetch=async(u,o)=>{const q=String(u).split('?')[0],r=await f(u,o);if(q!=='/api/project-update'&&q!=='/api/project-update/plan')return r;const j=await r.clone().json(),w=j.entry?{projects:[j.entry]}:j;(${patch})(w);return new Response(JSON.stringify(j),{status:r.status,headers:{'content-type':'application/json'}})};window.dispatchEvent(new Event('focus'));return 1})()`);
    const real = () => p.ev(`(()=>{if(window.__rf)window.fetch=window.__rf;window.dispatchEvent(new Event('focus'));return 1})()`);
    const AMBER = "rgb(255, 184, 77)", RED = "rgb(255, 82, 87)";
    const headCol = (n: string) => `getComputedStyle(${ruleOf(n)}?.closest('#pbm-rules > li').querySelector('.pr-n')??document.body).color`;
    const amberChoice = await p.ev(`${headCol("eps")}===${J(AMBER)}`);
    await fake2(`(w)=>{for(const e of w.projects){if(e.name==='eps'){e.state='error';e.cause='update';e.sentence="APAD could not update CLAUDE.md in eps: the disk is full. Free some space, then press Check again."}if(e.name==='gamma')e.state='can-update'}w.auto=false}`);
    const red = await p.waitFor(`${ruleState("eps")}==='wrong' && !!${ruleOf("eps")}.querySelector('.prob') && ${ruleOf("eps")}.querySelector('.prob-t').textContent==='eps: the rules files could not be updated' && /the disk is full\\. Free some space, then press Check again\\.$/.test(${ruleOf("eps")}.querySelector('.prob-s').textContent) && ![${J(AMBER)},${J(RED)}].includes(${headCol("eps")}) && ${ruleState("gamma")}==='off' && ![${J(AMBER)},${J(RED)}].includes(${headCol("gamma")})`, 15000);
    await shot(p, "rules-row-failed");
    const failRow = await p.ev(`${ruleButton("eps")}.textContent==='Check again'`);
    check("amber only for \"needs your choice\": a failed update is the block that every problem has, names its cause and offers Check again; an update ready is plain", amberChoice === true && red && failRow === true, J({ amberChoice, red, failRow, row: await p.ev(`${ruleOf("eps")}?.textContent`), eps: await p.ev(headCol("eps")), gamma: await p.ev(headCol("gamma")) }));
    // the hook's change in plain words: the summary and the line name what is added here, no more (the reasons are the tool's own)
    const unseen = "the routing hook does not see ", stepOpen = "its step would stay open in the record of stages (bin/record)", untold = "a server a session leaves running is not told to it (bin/strays)";
    const hookWords: [string, string, string][] = [
      ["the routing hook is off: sessions here are not sent to the rule file a step needs (bin/route-gate)", "Sessions here are told which rule file to read before a step, the end of each helper a session starts is recorded, a session checks for servers it left running before it finishes.", "three checks are added: which rules to read before a step, when a helper has finished and, before a session finishes, whether it left a server running"],
      [`${unseen}a helper end or the end of a turn: ${stepOpen}; ${untold}`, "The end of each helper a session starts is recorded, a session checks for servers it left running before it finishes.", "two checks are added: when a helper has finished and, before a session finishes, whether it left a server running"],
      [`${unseen}the end of a turn: ${untold}`, "A session checks for servers it left running before it finishes.", "a check is added: before a session finishes, whether it left a server running"],
    ];
    await p.ev(`(()=>{const f=window.fetch;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).split('?')[0]!=='/api/project-update/plan')return r;const j=await r.clone().json();j.groups={change:[{id:'hook',path:'.claude/settings.local.json',kind:'hook',action:'add',reason:window.__why}],kept:[],choice:[]};return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`);
    for (const [why, sum, line] of hookWords) {
      await p.ev(`(()=>{window.__why=${J(why)};${closeAll}${openRuleOf("gamma")};return 1})()`);
      const said = await p.waitFor(`document.getElementById('rules').open && document.getElementById('rules-body').textContent.includes(${J(sum + " Nothing you wrote is changed.")}) && document.querySelector('#rules .ri-why')?.textContent===${J(line)}`, 15000);
      await shot(p, `rules-hook-${hookWords.findIndex((w) => w[0] === why)}`);
      check(`the hook's change names what is added, no more: ${line.split(":")[0]}, "${why.slice(0, 60)}"`, said, J(await p.ev(`document.getElementById('rules-body').textContent.slice(0,500)`)));
    }
    await p.ev(`(()=>{${closeAll}return 1})()`);
    // git's name and e-mail from a waiting project: the box is ticked for every repository, and only then
    await fake2(`(w)=>{for(const e of w.projects)if(e.name==='gamma'){e.state='waiting';e.cause='identity';e.sentence='Git has no name and e-mail on this computer yet.'}else if(e.name!=='alpha'){e.state='up-to-date';e.sentence=null;e.cause=null}}`);
    await p.ev(`(()=>{const f=window.fetch;window.fetch=async(u,o)=>String(u)!=='/api/health'?f(u,o):new Response(JSON.stringify({results:[{name:'git id',ok:'warn',detail:'no name and e-mail',fix:'form:git-identity:playbook'}]}),{status:200,headers:{'content-type':'application/json'}});${closeAll}return 1})()`);
    const tagW = await p.waitFor(`document.getElementById('nav-playbook').textContent==='1 project waits for you' && ${ruleState("gamma")}==='waiting'`, 15000);
    await p.ev(`[...${ruleOf("gamma")}.querySelectorAll('button')].find((b)=>b.textContent==='Set name and e-mail…').click(); 1`);
    const ticked = await p.waitFor(`document.getElementById('menu').open && !document.getElementById('gitid').hidden && document.getElementById('gitid-global').checked && /also in your projects/.test(document.getElementById('gitid-scope').textContent)`, 15000);
    await p.ev(`(()=>{document.getElementById('gitid-cancel').click();document.getElementById('health-recheck').click();return 1})()`); // the page keeps an answer for a minute: the staged one is asked for
    await p.waitFor(`[...document.querySelectorAll('#health button.fix')].some((b)=>/Set name/.test(b.textContent))`, 15000);
    await p.ev(`(()=>{[...document.querySelectorAll('#health button.fix')].find((b)=>/Set name/.test(b.textContent)).click();return 1})()`);
    const unticked = await p.ev(`!document.getElementById('gitid').hidden && !document.getElementById('gitid-global').checked && /this repository only, unless you tick the box/.test(document.getElementById('gitid-scope').textContent)`);
    check("\"Set name and e-mail…\" from a waiting project ticks \"every git repository\"; the playbook's own form opened later has the box empty again", ticked && unticked === true, J({ ticked, unticked }));
    check("the menu's line counts what waits for the user, not what the user took back", tagW, J({ tag: await p.ev(`document.getElementById('nav-playbook').textContent`) }));
    await fake2(`(w)=>{w.projects=[]}`); await p.ev(`(()=>{${openMenuPage("playbook")};return 1})()`);
    const none = await p.waitFor(`/^No project uses these rules yet\\. A new project has them from the start\\.Add a project…$/.test(document.getElementById('pbm-rules').textContent) && document.getElementById('nav-playbook').textContent==='for every project' && !document.getElementById('pbm-check').getClientRects().length`, 15000);
    check("the page Rules with no project to keep current: the page says so, the menu whom they are for, with the way to add one and nothing to check", none, J({ t: await p.ev(`document.getElementById('pbm-rules').textContent`) }));
    await p.ev(`document.querySelector('#pbm-rules .empty button').click(); 1`); check("Rules with no project: Add a project… opens that dialog", await p.waitFor(`document.getElementById('integ').open && !document.getElementById('menu').open`, 5000)); await p.ev(`document.getElementById('integ').close(); 1`);
    await p.ev(`(()=>{${closeAll}return 1})()`); await real(); await p.waitFor(`${ruleState("eps")}==='choice'`, 15000);

    // the switch off: nothing written by Check all now
    await p.ev(`(()=>{${openMenu};return 1})()`); await Bun.sleep(400);
    await p.ev(`(()=>{${openMenuPage("playbook")};return 1})()`);
    const lines = await p.waitFor(`/Need your choice \\(1\\)/.test(document.getElementById('pbm-rules').textContent) && /Up to date \\(\\d\\)/.test(document.getElementById('pbm-rules').textContent) && document.getElementById('pbm-auto').checked`, 10000);
    await p.ev(`(()=>{document.getElementById('pbm-auto').click();return 1})()`);
    const off = await until(async () => /- update_rules: no/.test(txt(cfg)) && (await call("GET", "/api/project-update")).j?.auto === false, 10000);
    const zeta = age("before-history", "zeta"), hz = g(zeta, "rev-parse", "HEAD"), z0 = txt(join(zeta, "CLAUDE.md"));
    await until(async () => ((await call("GET", "/api/projects")).j?.projects ?? []).some((x: any) => x.name === "zeta"), 10000);
    await p.ev(`(()=>{document.getElementById('pbm-check').click();return 1})()`);
    const answered = await p.waitFor(`document.getElementById('pbm-check-msg').textContent==='Checked just now.' && /Need your choice \\(1\\)/.test(document.getElementById('pbm-rules').textContent) && /Update ready, automatic updating is off \\(1\\)/.test(document.getElementById('pbm-rules').textContent) && ${ruleState("zeta")}==='off'`, 60000);
    await shot(p, "rules-playbook-page");
    check("Update rules files by themselves off (Rules): saved in the settings; Check all now brings the page's lines up to date and writes nothing; the row says automatic updating is off", lines && off && answered && g(zeta, "rev-parse", "HEAD") === hz && txt(join(zeta, "CLAUDE.md")) === z0 && (await entry(zeta))?.state === "can-update",
      J({ lines, off, answered, msg: await p.ev(`document.getElementById('pbm-check-msg').textContent+' | '+document.getElementById('pbm-rules').textContent`), z: (await entry(zeta))?.state }));
    const fresh = await p.ev(`(()=>{${openMenuPage("health")};${openMenuPage("playbook")};return document.getElementById('pbm-check-msg').textContent===''})()`);
    check("the page Rules opened again does not show the answer of an earlier Check all now", fresh === true);
    // a failed "Get the newer playbook" (staged: GitHub has a newer playbook, local work clashes) shows its reason and its
    // follow-up on the page Rules itself, not under the menu's backdrop
    await p.ev(`(()=>{const f=window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const q=String(u).split('?')[0];
      if(q==='/api/playbook/combine')return new Response(JSON.stringify({error:'clash',why:'a clash in notes.md: nothing was changed',sync:true}),{status:409,headers:{'content-type':'application/json'}});
      const r=await f(u,o);if(q!=='/api/playbook')return r;const j=await r.clone().json();j.notAuto='not brought in by itself because of your 1 unsaved change here';j.state={...(j.state||{}),behind:1,dirty:1};return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};
      window.dispatchEvent(new Event('focus'));return 1})()`);
    await p.ev(`(()=>{document.getElementById('pbm-maint-fold').open=true;return 1})()`);
    const card2 = await p.waitFor(`[...document.querySelectorAll('#pbm-maint button')].some((b)=>b.textContent==='Get the newer playbook')`, 10000);
    await p.ev(`(()=>{[...document.querySelectorAll('#pbm-maint button')].find((b)=>b.textContent==='Get the newer playbook').click();return 1})()`);
    const said = await p.waitFor(`(()=>{const m=document.getElementById('pbm-problem');const b=m.querySelector('button');if(!/^The newer playbook did not come in\\s+A clash in notes\\.md: nothing was changed\\./.test(m.innerText.trim())||!b||b.textContent!=='Fix it'||document.querySelectorAll('#pbm-problem .prob').length!==1)return false;const r=b.getBoundingClientRect();const h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!h&&(h===b||b.contains(h))})()`, 10000);
    await shot(p, "rules-combine-failed");
    check("a failed \"Get the newer playbook\" shows its reason in one block with Fix it on the page Rules, on top and pressable (not under the menu's backdrop)", card2 && said, J({ card2, said, msg: await p.ev(`document.getElementById('pbm-problem').textContent`) }));
    await p.ev(`(()=>{if(window.__realFetch)window.fetch=window.__realFetch;document.getElementById('menu').close();return 1})()`);

    // the words: renamed labels; the phone's start screen names the project
    const words = await p.ev(`(()=>({add:document.getElementById('newproj-have').textContent, np:/its newest rules, .* APAD keeps the rules current and tells you only when a choice is yours\\./.test(document.getElementById('newproj').textContent), old:/\\+ existing|Bring up to date|Bring up to the playbook|stamp/i.test(${thePanel}.textContent+${projectDialog}.textContent)}))()`) as any;
    await p.viewport(390, 844, 2, true); await Bun.sleep(600);
    const homeOk = await p.waitFor(`${menuNews}==='Rules'`, 10000);
    await shot(p, "rules-home-phone");
    check("words: New project leads to \"Add a project you already have\" and says it starts with the newest rules, no \"+ existing\"/\"Bring up to date\"/\"stamp\"; the panel's Menu names the page where something waits", words?.add === "Add a project you already have" && !!words.np && !words.old && homeOk,
      J({ words, says: await p.ev(menuNews) }));
    // a phone: the choice's answers stay in view above one row of buttons
    const foot = await openChip("eps") && await p.ev(`(()=>{const b=document.getElementById('rules-btns').getBoundingClientRect(),bs=[...document.querySelectorAll('#rules-btns button')].filter((x)=>x.getClientRects().length).map((x)=>x.getBoundingClientRect());return {h:Math.round(b.height),n:bs.length,row:new Set(bs.map((x)=>Math.round(x.top))).size,tap:bs.every((x)=>x.height>=44),inside:bs.every((x)=>x.left>=0&&x.right<=innerWidth)}})()`) as any;
    await shot(p, "rules-dialog-choice-phone");
    check("on a phone the rules dialog's buttons take one row (under 72 px, each 44 px high) instead of a quarter of the screen", !!foot && foot.h < 72 && foot.row === 1 && foot.n >= 2 && foot.tap && foot.inside, J(foot));
    await p.viewport(1280, 800, 1, false); await Bun.sleep(400);
    // a project with a git server: which file names this computer's folder, before the update and on its result card
    g(zeta, "remote", "add", "origin", "https://example.invalid/zeta.git"); await call("POST", "/api/project-update/check", { path: zeta });
    await p.ev(`(()=>{${closeAll}${openRuleOf("zeta")};return 1})()`);
    const pathSaid = await p.waitFor(`/will name the folder of APAD's rules on this computer/.test((document.querySelector('#rules .rg-change .rg-path')||{}).textContent||'') && /lines? that APAD keeps in CLAUDE\\.md changes?/.test(document.querySelector('#rules .rg-sum').textContent)`, 15000);
    await shot(p, "rules-path-note");
    await p.ev(`document.getElementById('rules-go').focus(); 1`); await p.key("Enter", { vk: 13, text: "\r" });
    const pathDone = await p.waitFor(`/names? the folder of APAD's rules on this computer/.test((document.querySelector('#rules-result .rr-path')||{}).textContent||'') && /lines? that APAD keeps in CLAUDE\\.md changed; your own text was not changed\\./.test(document.querySelector('#rules-result .rr-what').textContent)`, 60000);
    await shot(p, "rules-path-result");
    check("a project with a git server: the dialog and the result card say which files name this computer's playbook folder; the card counts \"lines that APAD keeps in CLAUDE.md\"", pathSaid && pathDone, J({ pathSaid, pathDone, text: await p.ev(dlgText) }));
    const kept5 = await p.waitFor(`document.getElementById('rules').contains(document.activeElement)&&document.activeElement.id==='rules-close'`, 5000);
    check("rules dialog by keyboard: after Update rules the focus stays in the dialog, on Close", kept5, String(await p.ev(`document.activeElement.id||document.activeElement.localName`)));
    await call("POST", "/api/project-update/auto", { on: true });

    // the page Rules: what the last update did in each project, its Undo, and Undo all, where one fails
    const list = async () => ((await call("GET", "/api/project-update")).j?.projects ?? []).filter((e: any) => e.last && !e.last.undone && e.last.files.length).map((e: any) => e.name).sort() as string[], page = async () => { await p.ev(`(()=>{${closeAll}${openMenu};${openRulesPage};return 1})()`); };
    const before = await list(), single = "lambda"; await page();
    const told = await p.waitFor(`/^Updated .+: \\d+ files? added, /.test(${ruleSays(single)}) && !${undoAllButton}.hidden && ${J(before)}.every((n)=>[...document.querySelectorAll('#pbm-rules .pr-p')].some((l)=>l.querySelector('.pr-name').textContent===n&&l.querySelector('.pr-undo')))`, 10000); await shot(p, "rules-page");
    await p.ev(`${seeRuleOf(single)}; 1`); const seen = await p.waitFor(`document.getElementById('rules').open && /Last update: /.test(document.getElementById('rules-result').textContent) && document.getElementById('menu').open`, 5000); await p.ev(`document.getElementById('rules').close(); 1`);
    check("Rules: each project says what its last update did and has an Undo; its words open what changed, and the page is still there behind it", before.length >= 4 && before.includes(single) && told && seen, J({ before, told, seen, heads: await p.ev(rulesHeadings), says: await p.ev(ruleSays(single)) }));
    await p.ev(`${undoRuleOf(single)}; 1`); const one = await p.waitFor(`document.getElementById('ask').open && document.getElementById('ask-title').textContent==='Undo the rules update of lambda?'`, 5000); await p.ev(`document.getElementById('ask-yes').click(); 1`);
    const oneDone = await p.waitFor(`/^Undone: lambda, \\d+ files? put back\\.$/.test(${undoneSays}) && /^Undone just now/.test(${ruleSays(single)}) && !${ruleOf(single)}.querySelector('.pr-undo') && !document.getElementById('rules').open && document.activeElement.id==='pbm-undone'`, 30000);
    check("Rules: Undo of one project asks once, puts the files back and answers on the page", one && oneDone && (await entry(lambda))?.last?.undone !== undefined, J({ one, oneDone, says: await p.ev(undoneSays) }));
    // refused for a reason that a session can end: the button stands with the reason, and its session is told of the project's git; real for one project, staged for two
    { const merge = join(beta, ".git", "MERGE_HEAD"), at = join(st, "usage"), UND = "#pbm-undone", say = `document.querySelector('${UND}')`, list_ = async () => ((await call("GET", "/api/sessions")).j.sessions as any[]).filter((s) => s.running && s.workTask === "apad:git"), had = await list();
      writeFileSync(merge, g(beta, "rev-parse", "HEAD") + "\n"); await p.ev(`(()=>{const f=window.fetch;window.__looked=[];window.__f9=f;window.fetch=(u,o)=>{if(String(u)==='/api/project-update/check')window.__looked.push(JSON.parse(o.body).path);return f(u,o)};return 1})()`); await p.ev(`${undoRuleOf("beta")}; 1`); await p.waitFor(`document.getElementById('ask').open`, 5000); await p.ev(`document.getElementById('ask-yes').click(); 1`); const no = await p.waitFor(`/^Nothing was undone\\.\\s*This project is half-way through putting two versions together\\. Finish that, then undo\\.\\s*beta\\s*Fix it\\s*Opens a session that solves it\\. Nothing is lost without your yes\\.$/.test(${say}.innerText.trim())&&!${ruleOf("beta")}&&!document.getElementById('pbm-rules').innerText.split(/\\W+/).includes('beta')&&document.getElementById('nav-playbook').textContent==='2 projects need a look'`, 30000), words = await p.ev(`${say}.innerText`), looked = await p.ev(`JSON.stringify(window.__looked)`) === J([beta]); await p.ev(`window.fetch=window.__f9;1`); for (const [z, w, h, mobile] of [["phone", 390, 844, true], ["phone360", 360, 780, true], ["desktop", 1280, 800, false]] as const) { await p.viewport(w, h, mobile ? 2 : 1, mobile); await p.waitFor(`innerWidth===${w}`); await p.ev(`${say}.scrollIntoView({block:'start'});1`); await shot(p, `rules-undo-refused-${z}`); }
      await p.ev(`${say}.querySelector('.fix-part button').click();1`); const went = await p.waitFor(`!document.querySelector('dialog[open]')`, 20000), s = (await list_())[0]; await page(); rmSync(merge, { force: true }); mkdirSync(at, { recursive: true }); writeFileSync(join(at, `${s?.id}.done`), `${Date.now()}\n`); await fetch(`${base}/api/sessions/${s?.id}/kill`, { method: "POST", headers: { authorization: "Bearer " + tok, origin: base } }); await call("POST", "/api/project-update/check", { path: beta });
      check("Rules: an undo refused for a problem that a session can solve has Fix it beside the reason, and what a press does below it; the menu counts that project, as APAD looks at it at once, and no list calls it up to date; it starts one session in that project, and nothing was undone", no && looked && went && s?.path === beta && J(await list()) === J(had), J({ no, looked, words, went, at: s?.path, now: await list(), had }));
      await p.ev(`(()=>{const f=window.__u=window.fetch;window.fetch=async(u,o)=>String(u).split('?')[0]==='/api/project-update/undo'?new Response(JSON.stringify({error:'This project is half-way through putting two versions together. Finish that, then undo.',fix:'apad:git'}),{status:409,headers:{'content-type':'application/json'}}):f(u,o);return 1})()`); await p.waitFor(`!${undoAllButton}.hidden&&!${undoAllButton}.disabled`, 10000); await p.ev(`${undoAllRules}; 1`); await p.waitFor(`document.getElementById('ask').open`, 5000); await p.ev(`document.getElementById('ask-yes').click(); 1`);
      const many = await p.waitFor(`${say}.querySelectorAll('li').length===${had.length}&&${say}.innerText.split('These projects are half-way through putting two versions together. Finish that, then undo.').length===2&&[...${say}.querySelectorAll('li')].every((l)=>l.querySelector('.fix-part button').textContent==='Fix it')`, 20000), lime = await p.ev(`[...document.querySelectorAll('#playbook-sec button')].filter((e)=>e.checkVisibility()&&getComputedStyle(e).backgroundColor===window.__lime).map((e)=>e.getAttribute('aria-label')||e.textContent).join()`), wide: string[] = [], counts = await p.ev(`Number(document.getElementById('nav-playbook').textContent.split(' ')[0])>=${had.length}&&${say}.querySelector('.undone-says').previousElementSibling.matches('.undone-rows')`) === true;
      for (const [z, w, h, mobile] of [["desktop", 1280, 800, false], ["phone", 390, 844, true], ["phone360", 360, 780, true]] as const) { await p.viewport(w, h, mobile ? 2 : 1, mobile); await p.waitFor(`innerWidth===${w}`); await p.ev(`${say}.scrollIntoView({block:'start'});1`); const m = String(await p.ev(measure("pbm-undone"))).split(" ; ").filter((x) => x && !/^words: git$/i.test(x) /* spoken with the button */).join(" ; "); if (m) wide.push(`${z}: ${m}`); await shot(p, `rules-undo-all-refused-${z}`); } await p.viewport(1280, 800, 1, false); await p.waitFor(`innerWidth===1280`);
      check("Rules: Undo all says once why, and once what a press does, directly below the last button, gives each project its button, and the menu counts them all; on the whole page one is filled, the first; nothing is wider than the screen", many && String(await p.ev(`${say}.innerText`)).split("Opens a session that solves it").length === 2 && counts && lime === "Fix it: the project's git history, beta" && !wide.length, J({ many, counts, lime, wide, words: await p.ev(`${say}.innerText`) })); await p.ev(`window.fetch=window.__u;1`); await page(); }
    // the open question first, then what the last update did, both on a row that opens it; the first that waits has the one leading button, Undo is quiet; the two buttons for all stand below the list
    const asks = String(await p.ev(`(()=>{const l=${ruleOf("eps")},b=[...l.querySelectorAll('button')],bg=(e)=>getComputedStyle(e).backgroundColor,all=document.getElementById('pbm-check').getBoundingClientRect();return JSON.stringify({said:[...l.querySelectorAll('.pr-see > span')].map((e)=>e.className),why:l.querySelector('.pr-why').textContent,opens:l.querySelector('.pr-see').localName,first:document.querySelector('#pbm-rules button.primary')===b[1],undo:l.querySelector('.pr-undo')?bg(l.querySelector('.pr-undo')):'none',below:all.top>=document.getElementById('pbm-rules').getBoundingClientRect().bottom,word:/playbook/i.test([...document.querySelectorAll('#playbook-sec > :not(#pbm-maint-fold)')].map((e)=>e.innerText).join(' '))})})()`)), ask1 = JSON.parse(asks);
    check("Rules: a project that needs a choice says first what is asked, then what the last update did; its button leads, Undo is quiet, the buttons for all stand below the list, and the word playbook stands in its maintainers' part only", /^1 line or file differs from APAD's rules\. Keep yours, or take the new text\?$/.test(ask1.why) && ask1.said[1] === "pr-why" && (ask1.said.length === 2 || ask1.said[2] === "pr-last" && ask1.opens === "button") && ask1.first && ["none", "rgba(0, 0, 0, 0)"].includes(ask1.undo) && ask1.below && !ask1.word, asks);
    // Undo all, staged besides the real ones: an update older than a week is not in it, a project whose folder is gone is left out and named
    const fakes = `window.__f=window.fetch;window.__undo=[];window.fetch=async(u,o)=>{const q=String(u).split('?')[0];if(q==='/api/project-update/undo')window.__undo.push(JSON.parse(o.body));const r=await window.__f(u,o);if(q!=='/api/project-update')return r;const j=await r.clone().json(),A=j.projects.find((x)=>x.name==='delta'),at=(d)=>new Date(Date.now()-d*864e5).toISOString();j.projects.push({...A,name:'last-season',path:'/s/last-season',last:{...A.last,at:at(8)}},{...A,name:'old-shop',path:'/s/old-shop',state:'error',cause:'gone',sentence:'Its folder is gone.',last:{...A.last,at:at(2)}});return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})}`;
    // the backup of delta's update is gone: that one cannot be undone
    const rest = await list(), backups = join(S, "backups", "project-updates"), shownAt = Object.fromEntries((((await call("GET", "/api/project-update")).j?.projects ?? []) as any[]).filter((e) => e.last).map((e) => [e.path, e.last.at])); for (const d of readdirSync(backups).filter((x) => x.startsWith("delta-"))) rmSync(join(backups, d), { recursive: true, force: true });
    await p.ev(`(()=>{${fakes};window.dispatchEvent(new Event('focus'));return 1})()`); const noUndo = await p.waitFor(`!!${ruleOf("old-shop")} && !${ruleOf("old-shop")}.querySelector('.pr-undo') && !!${ruleOf("last-season")}.querySelector('.pr-undo')`, 10000);
    await p.ev(`${undoAllRules}; 1`); const allAsked = await p.waitFor(`document.getElementById('ask').open && document.getElementById('ask-title').textContent===${J(`Undo the last rules update in ${rest.length} projects?`)} && ${J(rest)}.every((n)=>document.getElementById('ask-text').textContent.includes(n)) && /^Updates of the last 7 days: /.test(document.getElementById('ask-text').textContent) && /Left out, because its folder is gone: old-shop\\.$/.test(document.getElementById('ask-text').textContent) && !/last-season/.test(document.getElementById('ask-text').textContent)`, 5000); await shot(p, "rules-undo-all-ask");
    // the menu closed while it runs, and opened again after: the answer is still there
    const untouched = (await list()).length === rest.length; await p.ev(`document.getElementById('ask-yes').click(); document.getElementById('menu').close(); 1`); await until(async () => J(await list()) === J(["delta"]), 90000); await p.waitFor(`!document.getElementById('pbm-undo').disabled`, 30000); await p.ev(`(()=>{${openMenu};${openRulesPage};return 1})()`);
    const allDone = await p.waitFor(`${undoneSays}.startsWith(${J(`Undone in ${rest.length - 1} of ${rest.length + 1} projects. Not undone:`)})`, 30000), lines2 = String(await p.ev(undoneSays)).split("\n").map((x) => x.trim()).filter(Boolean); await shot(p, "rules-undone-all");
    const named = lines2.length === 3 && lines2[1] === "old-shop: its folder is gone." && lines2[2] === "delta: The backup of that update is gone, so it cannot be undone.", sent = await p.ev(`JSON.stringify(window.__undo)`).then((x) => JSON.parse(String(x))) as { path: string; at: string }[];
    check("Rules: Undo all asks once, for the updates of the last 7 days, and names the projects and what it leaves out; it undoes them one after the other, each for the update that was shown, says in how many of how many, and names only what was not undone, with why; the answer waits for a menu that was closed meanwhile", rest.length >= 3 && rest.includes("delta") && noUndo && allAsked && untouched && allDone && named && sent.length === rest.length && sent.every((x) => shownAt[x.path] === x.at) && J(await list()) === J(["delta"]) && txt(join(beta, "CLAUDE.md")).includes("BETA WORDS") && g(beta, "status", "--porcelain") === "" && await p.ev(`${undoAllButton}.hidden`) === true, J({ rest, noUndo, allAsked, untouched, allDone, lines2, sent, shownAt, left: await list() }));
    await p.ev(`(()=>{window.fetch=window.__f;${openMenuPage("health")};${openRulesPage};return 1})()`); check("Rules: an answer that was seen is gone the next time", await p.waitFor(`${undoneSays}===''`, 5000));
    // what Undo answers, staged: a file the person changed stays; APAD stops answering; a part was not put back
    await p.ev(`(()=>{const f=window.__f=window.fetch,J=(x,s=200)=>new Response(JSON.stringify(x),{status:s,headers:{'content-type':'application/json'}});let two;window.fetch=async(u,o)=>{const q=String(u).split('?')[0];if(q==='/api/project-update/undo'){const path=JSON.parse(o.body).path;if(path==='/s/stage-a')return J({entry:{...two[0],last:{...two[0].last,undone:{at:new Date().toISOString(),restored:[],left:['CLAUDE.md'],commit:null,note:null}}}});if(window.__b==='part')return J({error:'APAD could not put back one file (the others are back as they were).'},500);throw new TypeError('Failed to fetch')}const r=await f(u,o);if(q!=='/api/project-update')return r;const j=await r.clone().json(),A=j.projects.find((x)=>x.name==='delta');two=['stage-a','stage-b'].map((name)=>({...A,name,path:'/s/'+name,last:{...A.last,at:new Date().toISOString(),undone:undefined}}));return J({...j,projects:two})};window.__again=()=>{window.__row=${ruleOf("stage-b")};window.dispatchEvent(new Event('focus'))};return 1})()`);
    const staged = async () => { await p.ev(`(()=>{window.dispatchEvent(new Event('focus'));return 1})()`); return p.waitFor(`!!${ruleOf("stage-a")}&&!!${ruleOf("stage-a")}.querySelector('.pr-undo')&&!!${ruleOf("stage-b")}.querySelector('.pr-undo')`, 10000); };
    const answer = async (press: string) => { await p.ev(`(()=>{${openMenuPage("health")};${openRulesPage};return 1})()`); await staged(); await p.ev(`${press}; 1`); await p.waitFor(`document.getElementById('ask').open`, 5000); await p.ev(`document.getElementById('ask-yes').click(); 1`); await p.waitFor(`${undoneSays}!==''`, 10000); return String(await p.ev(`${undoneSays}+'|'+document.getElementById('pbm-undone').className`)).replace(/\n+/g, "\n"); };
    const both = await answer(undoAllRules);
    check("Rules: the answer of Undo all names the file that stayed because the person changed it, and says of a project APAD stopped answering for that it is not known, with what to do; not green", /^Undone in 1 of 2 projects\. Not undone, or not known:\nstage-b: not known, because APAD stopped answering\. Start APAD again; then this page shows whether it was undone\.\nNot put back, because you changed them since the update:\nstage-a: CLAUDE\.md\|art-note$/.test(both), J(both));
    const lost = await answer(undoRuleOf("stage-b")), zero = await answer(undoRuleOf("stage-a"));
    await p.ev(`window.__b='part'; 1`); const part = await answer(undoRuleOf("stage-b"));
    check("Rules: one Undo says \"nothing\" only where that is known: not after APAD stopped answering, nor where the others were put back", lost.startsWith("Not known whether it was undone.\n") && part.startsWith("Not undone:\n"), J([lost, part]));
    check("Rules: an Undo that could put no file back says so, not green, and names the file", /^No file of stage-a was put back\.\nNot put back, because you changed them since the update:\nstage-a: CLAUDE\.md\|art-note$/.test(zero), J(zero));
    await p.ev(`window.__said=document.getElementById('pbm-undone').firstElementChild; window.__again(); 1`); const drawn = await p.waitFor(`!window.__row.isConnected`, 10000);
    check("Rules: the answer is not built anew when the page is drawn again, so it is not read out again", drawn && await p.ev(`window.__said===document.getElementById('pbm-undone').firstElementChild`) === true);
    // a playbook without its history: only its lessons are read-only, not this page
    await p.ev(`(()=>{const f=window.fetch;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).split('?')[0]!=='/api/playbook')return r;const j=await r.clone().json();if(j.state)j.state.state='no-git';return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};${askAgain};return 1})()`);
    const ro = await p.waitFor(`/^Read-only: /.test(document.getElementById('pbm-state').textContent)`, 10000), line = String(await p.ev(`document.getElementById('nav-playbook').textContent`));
    check("APAD menu: Rules is not called read-only for a playbook without its history; it says the projects' state", ro && !/read-only/i.test(line) && line !== "", J([ro, line]));
    await p.ev(`(()=>{window.fetch=window.__f;${askAgain};${openMenuPage("health")};${openRulesPage};return 1})()`);
    // a phone of 360 px, a project whose folder is gone, with two buttons and no Undo: none leaves the screen or lies on another
    await call("POST", "/api/project-update/check", { path: gamma }); await p.viewport(360, 780, 2, true); await p.waitFor(`innerWidth===360`, 5000);
    await p.ev(`(()=>{const f=window.fetch;window.__f=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).split('?')[0]!=='/api/project-update')return r;const j=await r.clone().json(),e=j.projects.find((x)=>x.name==='delta');Object.assign(e,{state:'error',cause:'gone',sentence:"APAD could not check delta's rules files: its folder is gone."});return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};window.dispatchEvent(new Event('focus'));return 1})()`);
    const three = await p.waitFor(`${ruleOf("delta")}.querySelectorAll('.prob-act button').length===2 && !${ruleOf("delta")}.querySelector('.pr-undo')`, 10000), out = String(await p.ev(`(()=>{const R=[...document.querySelectorAll('#playbook-sec button, #playbook-sec .pr-see, #playbook-sec .pr-n')].filter((e)=>e.getClientRects().length).map((e)=>[e.textContent.trim().slice(0,30),e.getBoundingClientRect()]);const w=R.filter(([,r])=>r.left<0||r.right>innerWidth-8).map(([t])=>t);for(const [i,[t,a]] of R.entries())for(const [u,b] of R.slice(i+1))if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1)w.push(t+' lies on '+u);return w.join('; ')})()`)); await shot(p, "rules-page-360");
    const under = await p.ev(`[...document.querySelectorAll('#pbm-rules .pr-p')].filter((l)=>l.querySelector('.pr-acts,.prob-act')).every((l)=>l.querySelector('.pr-acts,.prob-act').getBoundingClientRect().top>=l.querySelector('.pr-see').getBoundingClientRect().bottom-1)`);
    check("Rules at 360 px: every button stands whole on the screen, none on another, a row's buttons always below its words", three && !out && under === true, J([three, out, under]));
    await p.ev(`(()=>{window.fetch=window.__f;return 1})()`); await p.viewport(1280, 800, 1, false); await p.waitFor(`innerWidth===1280`, 5000);
    // the playbook's notices stand on top of the page, and the menu says that something is there
    await p.ev(`(()=>{const f=window.fetch;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).split('?')[0]!=='/api/playbook')return r;const j=await r.clone().json();j.stale=[{project:'zeta',file:'a'},{project:'zeta',file:'b'},{project:'eps',file:'c'}];j.other=[{project:'zeta',target:'/home/someone/APAD-two/agentic-pipeline-playbook'}];j.updated={to:'2026-12-20',at:Date.now()-7200e3};return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};window.dispatchEvent(new Event('focus'));return 1})()`);
    const top = await p.waitFor(`(()=>{const n=${rulesNotices};return !n.hidden&&/2 projects look for their rules in an old place\\. Sessions do not find them there\\.\\s*Show and correct…/.test(n.innerText)&&/APAD has newer rules since 2h ago \\(2026-12-20\\)/.test(n.innerText)&&/1 project uses the rules of another APAD folder/.test(n.innerText)&&n.getBoundingClientRect().top>=document.querySelector('#playbook-sec .m-lead').getBoundingClientRect().bottom&&n.getBoundingClientRect().bottom<=document.getElementById('pbm-rules').getBoundingClientRect().top})()`, 15000);
    check("Rules: what the playbook has to say (an old address, another folder's playbook, its own update) stands above the projects, below what the page is for", top, String(await p.ev(`${rulesNotices}.innerText`)));
    const pageText = String(await p.ev(`document.querySelector('#menu .m-pages').innerText`)), tip = String(await p.ev(`[...${rulesNotices}.querySelectorAll('p[title]')].map((e)=>e.title).join('|')`));
    check("Rules: another APAD folder is named, its full path only in the tooltip; no full path in the page's text", /another APAD folder \(APAD-two\), not this folder's/.test(pageText) && !/cli\.ts|runtime[\\/]bun|(^|[\s(])(\/(home|tmp|Users|root)\/|[A-Z]:\\)/m.test(pageText) && tip === "/home/someone/APAD-two/agentic-pipeline-playbook", J([pageText.slice(0, 600), tip]));
  } finally {
    for (const p of pages) { try { await p.close(); } catch {} }
    try { await call("POST", "/api/stop"); } catch {}
    const pr = proc as Bun.Subprocess | null;
    await wait(() => !(pr && pr.exitCode === null));
    if (pr && pr.exitCode === null) pr.kill("SIGKILL");
  }
}

// run on its own: bun tools/ui-check-rules.ts [--shots DIR] (the same checks uicheck runs)
if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot");
  const { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, rmSync, realpathSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { resolve } = await import("node:path");
  process.env.APAD_TEST = "1";
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uirules-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null;
  const b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await rulesPageChecks({ b, tmp, apadDir: resolve(import.meta.dir, ".."), check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); },
      shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
