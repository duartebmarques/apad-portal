// D124 for ./apad uicheck: a project's rules files kept current, driven in the browser as a user does, against a real
// server and projects made from the playbook's tests/fixtures/ages (the fixtures tools/project-update-test.ts uses):
//  automatic:  a project updated by itself at start shows the quiet "Rules updated (N files)" line; its Undo asks
//              once and puts the files back
//  choice:     a project whose edited line needs a choice: the chip, the one dialog (its groups), "Use the new text"
//              writes it (result card), "Keep mine" leaves it and the chip goes
//  waiting:    a file with uncommitted changes: its sentence in the dialog; once committed, Check now updates it
//  changed:    the plan changed after it was shown: 409, the plan shown again, nothing written
//  switch:     "Update rules files by themselves" off on the Playbook page: Check all now writes nothing
//  words:      the renamed labels, and the phone's start screen names the project
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { pythonArgv } from "../server/os";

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
  const theta = age("v4", "theta"); writeFileSync(join(theta, "CLAUDE.md"), Buffer.concat([readFileSync(join(theta, "CLAUDE.md")), Buffer.from([0xff, 0xfe, 0x0a])])); g(theta, "commit", "-qam", "not UTF-8");
  writeFileSync(fake, `const a = process.argv.slice(2);
if (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }
if (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings"); process.exit(0); }
setInterval(() => {}, 1000);
`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n- new_projects_root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n`);
  const env: Record<string, string> = { ...genv, APAD_TEST: "1", APAD_TEST_GH: "none", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_CONFIG_POLL_MS: "300" };
  for (const k of ["CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "GH_TOKEN", "GITHUB_TOKEN", "APAD_PLAYBOOK_DIR"]) delete env[k];
  const proc = Bun.spawn([process.execPath, join(APAD_DIR, "server", "main.ts"), "--config", cfg, "--state", st], { env, stdout: "pipe", stderr: "pipe", stdin: "ignore", windowsHide: true } as any);
  let log = ""; const dec = new TextDecoder(); for (const s of [proc.stdout, proc.stderr]) void (async () => { try { for await (const c of s as any) log = (log + dec.decode(c)).slice(-3000); } catch {} })();
  let base = "", tok = "";
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { authorization: "Bearer " + tok, "content-type": "application/json", origin: base }, body: body === undefined ? undefined : J(body) }); let x: any = null; try { x = await r.json(); } catch {} return { status: r.status, j: x }; };
  const until = async (f: () => Promise<boolean>, ms: number) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await f()) return true; } catch {} await Bun.sleep(250); } return false; };
  const entry = async (d: string) => { const n = d.split(/[\\/]/).pop(); return ((await call("GET", "/api/project-update")).j?.projects ?? []).find((e: any) => e.name === n); };
  const pages: Page[] = [];
  try {
    for (let i = 0; i < 300 && !existsSync(join(st, "url")) && proc.exitCode === null; i++) await Bun.sleep(100);
    if (!existsSync(join(st, "url"))) { check("rules files: the test server started", false, log.slice(-800)); return; }
    base = readFileSync(join(st, "url"), "utf8").trim().replace(/\/\?token=.*/, ""); tok = readFileSync(join(st, "token"), "utf8").trim();
    const settled = await until(async () => { const a = await entry(alpha), bt = await entry(beta), d = await entry(delta); return a?.state === "up-to-date" && !!a.last && bt?.state === "needs-you" && d?.state === "waiting" && (await entry(gamma))?.state === "needs-you" && (await entry(eps))?.state === "needs-you"; }, 90_000);
    check("rules files: at start the server updates what is safe by itself and lists the rest (alpha updated; beta, gamma, eps need a choice; delta waits)", settled, J((await call("GET", "/api/project-update")).j?.projects?.map((e: any) => [e.name, e.state])));
    const p = await b.page(`${base}/?token=${encodeURIComponent(tok)}`); pages.push(p);
    await p.waitFor(`document.getElementById('apad-menu') && !document.body.classList.contains('locked')`, 10000);
    const row = (n: string) => `[...document.querySelectorAll('#projects li.proj')].find((l)=>l.querySelector('.nm')&&l.querySelector('.nm').textContent===${J(n)})`;
    const rulesText = `document.getElementById('rules').textContent`;

    // automatic: the quiet line, its Undo
    const quiet = await p.waitFor(`(()=>{const l=${row("alpha")};const d=l&&l.querySelector('.rules-done');return !!d&&/Rules updated \\(\\d+ files?\\)/.test(d.textContent)&&!l.querySelector('.rules-due')&&!!l.querySelector('.tag')})()`, 15000);
    await shot(p, "rules-quiet-line");
    await p.ev(`(()=>{${row("alpha")}.querySelector('.rd-undo').click();return 1})()`);
    const asked = await p.waitFor(`document.getElementById('ask').open && /Undo the rules update of alpha/.test(document.getElementById('ask-text').textContent)`, 5000);
    await p.ev(`(()=>{document.getElementById('ask-yes').click();return 1})()`);
    const undone = await p.waitFor(`document.getElementById('rules').open && /, undone /.test(${rulesText})`, 30000);
    check("automatic update: the row shows a quiet \"Rules updated (N files)\" line with Undo; Undo asks once and puts the files back (in the project too)", quiet && asked && undone && txt(join(alpha, "CLAUDE.md")) === alpha0 && g(alpha, "status", "--porcelain") === "",
      J({ quiet, asked, undone, same: txt(join(alpha, "CLAUDE.md")) === alpha0, status: g(alpha, "status", "--porcelain") }));
    await p.ev(`(()=>{document.getElementById('rules').close();return 1})()`);

    // a choice: chip → dialog → Use the new text → result card
    const openChip = async (n: string) => { await p.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${row(n)}.querySelector('.rules-due').click();return 1})()`); return p.waitFor(`document.getElementById('rules').open && !!document.querySelector('#rules .rg-choice .ri-opts')`, 15000); };
    const chip = await p.waitFor(`(()=>{const l=${row("beta")};const c=l&&l.querySelector('.rules-due');return !!c&&/needs your choice/.test(c.textContent)&&!/set up/.test([...l.querySelectorAll('.tag')].map((t)=>t.textContent).join(' '))})()`, 10000);
    const dlg = await openChip("beta");
    const groups = await p.ev(`[...document.querySelectorAll('#rules .rg h3')].map((h)=>h.textContent).join('|')`);
    const shown = await p.ev(`(()=>{const t=${rulesText};return /Update rules for beta/.test(t)&&/Your line/.test(t)&&/BETA WORDS/.test(t)&&/The new text/.test(t)&&/Keep mine: your line stays as you wrote it; APAD does not ask again while it stays so, and the project then counts as up to date/.test(t)&&/This line tells sessions/.test(t)&&!/--take|update-project|bin\\//.test(t)})()`);
    await shot(p, "rules-dialog-choice");
    await p.ev(`(()=>{document.querySelector('#rules .ri-opts input[value=new]').click();document.getElementById('rules-go').click();return 1})()`);
    const cardText = `document.getElementById('rules-result').textContent`;
    const card = await p.waitFor(`!document.getElementById('rules-result').hidden && /Updated 1 file\\./.test(${cardText}) && /1 line of CLAUDE\\.md changed; you used the new text for 1 line/.test(${cardText}) && /APAD saved this as one commit on branch main of beta/.test(${cardText})`, 30000);
    await shot(p, "rules-result");
    const chipGone = await p.waitFor(`!${row("beta")}.querySelector('.rules-due')`, 10000);
    check("a choice: the row's amber chip \"needs your choice\" (no \"set up\" beside it) opens one dialog with Needs your choice (your line, the new text, what keeping yours loses); Use the new text writes it, the result card says Updated 1 file, what was done to whose text and that it is one commit on branch main of beta, the chip goes",
      chip && dlg && /Needs your choice \(1\)/.test(String(groups)) && shown === true && card && chipGone && !txt(join(beta, "CLAUDE.md")).includes("BETA WORDS") && g(beta, "status", "--porcelain") === "", J({ chip, dlg, groups, shown, card, chipGone, text: await p.ev(cardText) }));
    // Keep mine
    await openChip("gamma");
    await p.ev(`(()=>{document.getElementById('rules-go').click();return 1})()`);
    const kept = await p.waitFor(`/You kept your line: it stays as you wrote it, nothing was written/.test(${rulesText})`, 30000);
    const gammaOk = await until(async () => (await entry(gamma))?.state === "up-to-date", 10000);
    check("a choice: Keep mine (the default) leaves the line as written, says so, and the project reads up to date", kept && gammaOk && txt(join(gamma, "CLAUDE.md")).includes("GAMMA WORDS") && !(await p.ev(`!!${row("gamma")}.querySelector('.rules-due')`)), J({ kept, gammaOk }));

    // waiting: the sentence; committed, Check now updates it
    await p.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${row("delta")}.querySelector('.rules-due').click();return 1})()`);
    const wait = await p.waitFor(`document.getElementById('rules').open && /^CLAUDE\\.md in delta has a change that is not saved to the project's history yet, so APAD leaves it alone\\. The update follows by itself once that change is saved or taken back\\.$/.test(document.getElementById('rules-state').textContent) && !document.getElementById('rules-check').hidden && !document.getElementById('rules-check').classList.contains('primary') && document.getElementById('rules-go').hidden && !/commit|run again/i.test(document.getElementById('rules').innerText) && /waiting/.test(${row("delta")}.querySelector('.rd-chip').textContent)`, 15000);
    await shot(p, "rules-waiting");
    g(delta, "commit", "-qam", "committed now");
    await p.ev(`(()=>{document.getElementById('rules-check').click();return 1})()`);
    const cleared = await p.waitFor(`!document.getElementById('rules-result').hidden && /Updated/.test(document.getElementById('rules-result').textContent)`, 30000);
    check("waiting: a file with uncommitted changes: a grey \"waiting\" chip, one sentence that asks nothing of the user (no \"commit\", no \"run again\"), Check now as the only button; after the commit, Check now updates it", wait && cleared && (await entry(delta))?.state === "up-to-date" && g(delta, "status", "--porcelain") === "", J({ wait, cleared, e: (await entry(delta))?.state }));

    // a check that fails (a CLAUDE.md that is not text, for real): its cause in plain words, one action, Check now
    await p.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${row("theta")}.querySelector('.rules-due').click();return 1})()`);
    const cause = await p.waitFor(`document.getElementById('rules').open && document.getElementById('rules-err').textContent==="APAD could not check theta's rules files: its CLAUDE.md contains characters APAD cannot read. Open it in a text editor and save it again with the encoding UTF-8, or ask a session in theta to do that, then press Check now." && [...document.querySelectorAll('#rules-fail button')].map((b)=>b.textContent).join()==='Open folder' && !document.getElementById('rules-check').hidden && /could not check/.test(${row("theta")}.querySelector('.rd-chip').textContent)`, 15000);
    await shot(p, "rules-check-failed");
    writeFileSync(join(theta, "CLAUDE.md"), readFileSync(join(theta, "CLAUDE.md")).subarray(0, -3)); g(theta, "commit", "-qam", "text again");
    await p.ev(`(()=>{document.getElementById('rules-check').click();return 1})()`);
    const mended = await until(async () => (await entry(theta))?.state === "up-to-date", 30000);
    check("a check that fails names its cause (a CLAUDE.md that is not text) with one action, Open folder; once mended, Check now clears it", cause && mended, J({ cause, mended, err: await p.ev(`document.getElementById('rules-err').textContent`), e: await entry(theta) }));

    // changed since shown: 409, shown again, nothing written
    await openChip("eps");
    writeFileSync(join(eps, "CLAUDE.md"), txt(join(eps, "CLAUDE.md")).replace("EPS WORDS", "EPS OTHER WORDS")); g(eps, "commit", "-qam", "changed meanwhile");
    const h = g(eps, "rev-parse", "HEAD");
    await p.ev(`(()=>{document.querySelector('#rules .ri-opts input[value=new]').click();document.getElementById('rules-go').click();return 1})()`);
    const again = await p.waitFor(`!!document.querySelector('#rules .rules-again') && /changed since this was shown/.test(document.querySelector('#rules .rules-again').textContent) && /EPS OTHER WORDS/.test(${rulesText})`, 30000);
    await shot(p, "rules-changed");
    check("the plan changed after it was shown: the dialog shows it again with one sentence, nothing written", again && g(eps, "rev-parse", "HEAD") === h && txt(join(eps, "CLAUDE.md")).includes("EPS OTHER WORDS"), J({ again }));
    await p.ev(`(()=>{document.getElementById('rules').close();return 1})()`);

    // the switch off: nothing written by Check all now
    await p.ev(`(()=>{document.getElementById('apad-menu').click();return 1})()`); await Bun.sleep(400);
    await p.ev(`(()=>{document.querySelector('#menu .m-go[data-page=playbook]').click();return 1})()`);
    const lines = await p.waitFor(`/Need your choice: 1 project/.test(document.getElementById('pbm-rules').textContent) && /Up to date: \\d projects?/.test(document.getElementById('pbm-rules').textContent) && document.getElementById('pbm-auto').checked`, 10000);
    await p.ev(`(()=>{document.getElementById('pbm-auto').click();return 1})()`);
    const off = await until(async () => /- update_rules: no/.test(txt(cfg)) && (await call("GET", "/api/project-update")).j?.auto === false, 10000);
    const zeta = age("before-history", "zeta"), hz = g(zeta, "rev-parse", "HEAD"), z0 = txt(join(zeta, "CLAUDE.md"));
    await until(async () => ((await call("GET", "/api/projects")).j?.projects ?? []).some((x: any) => x.name === "zeta"), 10000);
    await p.ev(`(()=>{document.getElementById('pbm-check').click();return 1})()`);
    const answered = await p.waitFor(`/^Checked \\d+ projects: .*1 need your choice.*1 ready, automatic updating off/.test(document.getElementById('pbm-check-msg').textContent) && /automatic updating is off/i.test(${row("zeta")}.textContent)`, 60000);
    await shot(p, "rules-playbook-page");
    check("Update rules files by themselves off (Playbook page): saved in the settings; Check all now answers in the page's words and writes nothing; the row says automatic updating is off", lines && off && answered && g(zeta, "rev-parse", "HEAD") === hz && txt(join(zeta, "CLAUDE.md")) === z0 && (await entry(zeta))?.state === "can-update",
      J({ lines, off, answered, msg: await p.ev(`document.getElementById('pbm-check-msg').textContent`), z: (await entry(zeta))?.state }));
    // a failed "Get the newer playbook" (staged: GitHub has a newer playbook, local work clashes) shows its reason and its
    // follow-up on the Playbook page itself, not under the menu's backdrop
    await p.ev(`(()=>{const f=window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const q=String(u).split('?')[0];
      if(q==='/api/playbook/combine')return new Response(JSON.stringify({error:'clash',why:'a clash in notes.md: nothing was changed'}),{status:409,headers:{'content-type':'application/json'}});
      const r=await f(u,o);if(q!=='/api/playbook')return r;const j=await r.clone().json();j.notAuto='not brought in by itself because of your 1 unsaved change here';j.state={...(j.state||{}),behind:1,dirty:1};return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};
      window.dispatchEvent(new Event('focus'));return 1})()`);
    await p.ev(`(()=>{document.getElementById('pbm-maint-fold').open=true;return 1})()`);
    const card2 = await p.waitFor(`[...document.querySelectorAll('#pbm-maint button')].some((b)=>b.textContent==='Get the newer playbook')`, 10000);
    await p.ev(`(()=>{[...document.querySelectorAll('#pbm-maint button')].find((b)=>b.textContent==='Get the newer playbook').click();return 1})()`);
    const said = await p.waitFor(`(()=>{const m=document.getElementById('pbm-msg');const b=m.querySelector('button');if(m.hidden||!/The newer playbook was not taken: a clash in notes\\.md/.test(m.textContent)||!b||b.textContent!=='Combine them in a session…')return false;const r=b.getBoundingClientRect();const h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!h&&(h===b||b.contains(h))})()`, 10000);
    await shot(p, "rules-combine-failed");
    check("a failed \"Get the newer playbook\" shows its reason and \"Combine them in a session…\" on the Playbook page, on top and pressable (not under the menu's backdrop)", card2 && said, J({ card2, said, msg: await p.ev(`document.getElementById('pbm-msg').textContent`) }));
    await p.ev(`(()=>{if(window.__realFetch)window.fetch=window.__realFetch;document.getElementById('menu').close();return 1})()`);

    // the words: renamed labels; the phone's start screen names the project
    const words = await p.ev(`(()=>({add:document.getElementById('integrate-project').textContent, np:/It starts with the newest rules; APAD keeps them current and tells you only when a choice is yours\\./.test(document.getElementById('newproj').textContent), old:/\\+ existing|Bring up to date|Bring up to the playbook|stamp/i.test(document.getElementById('rail').textContent+document.getElementById('launch').textContent)}))()`) as any;
    await p.viewport(390, 844, 2, true); await Bun.sleep(600);
    const homeOk = await p.waitFor(`(()=>{const h=document.getElementById('home-pb');return !h.hidden&&getComputedStyle(h).display!=='none'&&/^(eps|zeta|eps and zeta) needs? (its|their) rules looked at/.test(h.textContent)&&!/thing/.test(h.textContent)})()`, 10000);
    await shot(p, "rules-home-phone");
    check("words: \"Add a project\", New project says it starts with the newest rules, no \"+ existing\"/\"Bring up to date\"/\"stamp\"; the phone's start screen names the projects, never \"N things\"", words?.add === "Add a project" && !!words.np && !words.old && homeOk,
      J({ words, home: await p.ev(`document.getElementById('home-pb').textContent`) }));
    await call("POST", "/api/project-update/auto", { on: true });
  } finally {
    for (const p of pages) { try { await p.close(); } catch {} }
    try { await call("POST", "/api/stop"); } catch {}
    for (let i = 0; i < 60 && proc.exitCode === null; i++) await Bun.sleep(100);
    if (proc.exitCode === null) proc.kill("SIGKILL");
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
