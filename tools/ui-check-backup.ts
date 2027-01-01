// D132 for ./apad uicheck, also alone (`bun tools/ui-check-backup.ts [--shots DIR]`, ~10 s): the private copies as their
// user sees them, against a real server, the stand-in GitHub API and local bare repositories:
//  offer:  one note for all projects; "Keep them safe" is the only yes; the end of the first round is told once
//  tag:    a project that needs the user says "not backed up" on its row
//  amend:  a commit amended, or made outside a session: the line and git's own line say what is so
//  line:   the project's dialog says that its copy is up to date, with the time and the address
//  stop:   Stop and Start again, one press each
//  find:   a history with a key waits, naming the file; "only examples" sends it with one press
//  switch: No in Settings is kept, the line then says when the last copy was; Yes without a GitHub sign-in says so
import "./help";
import { NO_AGENTS } from "./suite";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { githubStandIn } from "./github-standin";
import { startTestServer } from "./test-server";
import type { launchBrowser, Page } from "./ui-shot";
import { until } from "./wait";
import { barName, toList, projectRows, projectKnown, openProjectSettings, projectDialog, projectDialogOpen, closeProject, projectTitle, openMenu, openMenuPage } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify;

export async function backupPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "backup"), home = join(S, "home"), root = join(S, "projects"), GB = join(S, "github"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts");
  for (const d of [home, root, GB]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Sample User\n\temail = sample@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n");
  const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, ".gitconfig") };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "APAD_NO_FETCH"]) delete env[k];
  const g = (d: string, ...a: string[]) => Bun.spawnSync(["git", "-C", d, ...a], { stdout: "pipe", stderr: "pipe", env, windowsHide: true } as any).stdout!.toString().trim();
  const project = (name: string, ...texts: string[]) => { const d = join(root, name); mkdirSync(d); g(d, "init", "-q"); for (const t of texts) { writeFileSync(join(d, "notes.txt"), t); g(d, "add", "-A"); g(d, "commit", "-qm", "work"); } return d; };
  const recipes = project("recipes", "1\n", "2\n", "3\n"), keys = project("keys", `${["gh", "p_", "A1b2C3d4E5".repeat(4)].join("")}\n`, "gone\n");
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt-file\\n  --append-system-prompt\\n  --allowedTools\\n  --disallowedTools\\n  --setting-sources\\n  --strict-mcp-config\\nCommands:\\n  setup-token\\n  auth"); process.exit(0); }\nrequire("node:fs").writeFileSync(${J(join(S, "argv.json"))}, JSON.stringify([process.cwd(), ...a]));\nsetInterval(() => {}, 1000);\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- project_gate: new\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n## GitHub\n- artifact_copies: no\n- token: ${["fake", "backup", "page", "token", "0123456789"].join("-")}\n`);
  const gh = githubStandIn(); gh.setLogin("sample-user"); const bare = (n: string) => join(GB, "sample-user", `${n}.git`); gh.onCreate((r) => { const d = bare(r.name); mkdirSync(d, { recursive: true }); g(d, "init", "-q", "--bare"); });
  // what the session that was opened last was started with: its folder, then its arguments
  const started = async () => { let a: string[] = []; await until(() => { a = JSON.parse(readFileSync(join(S, "argv.json"), "utf8")); return true; }, 0, 100, "the stand-in was started"); return a; };
  let proc: Bun.Subprocess | null = null, p: Page | null = null;
  try {
    mkdirSync(join(S, "notes"), { recursive: true }); writeFileSync(join(S, "notes", "portal.json"), J({ v: 1, on: false, declined: true, projects: {}, results: {} })); // answered already: private notes
    const srv = await startTestServer({ config: cfg, state: join(S, "state"), onProc: (x) => { proc = x; }, env: { ...env, APAD_TEST: "1", APAD_TEST_GH: "none", APAD_TEST_GITHUB_API: gh.url, APAD_TEST_GITHUB_BASE: GB, APAD_TEST_BACKUP_MS: "300", APAD_NO_FETCH: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    mkdirSync(join(S, "state"), { recursive: true }); writeFileSync(join(S, "state", "remote-control-notice-seen"), "uicheck\n"); // its one-time note would stand in this one's place
    p = await b.page(`${srv.base}/?token=${encodeURIComponent(srv.token)}`);
    const pg = p, open = async (n: string) => { await pg.ev(`(()=>{const d=${projectDialog};if(d.open)d.close();${openProjectSettings(n)};return 1})()`); };
    const note = `document.getElementById('topnote')`, line = `document.getElementById('launch-copy')`, top = `document.getElementById('launch-problems')`, press = (where: string, label: string) => pg.ev(`(()=>{const b=[...${where}.querySelectorAll('button')].find((x)=>x.textContent===${J(label)});if(b)b.click();return !!b})()`), text = async (q: string) => String(await pg.ev(`${q}.textContent`));
    const main = (n: string) => g(bare(n), "rev-parse", "main");
    const offered = await pg.waitFor(`!${note}.hidden&&/^Keep my work safe\\? Private copies of projects that are only on this computer, kept current\\./.test(${note}.textContent)&&${note}.querySelectorAll('li').length===0&&/in your GitHub account sample-user\\./.test(${note}.textContent)`, 20000); await shot(pg, "backup-offer"); const asked = gh.seen.filter((x) => x.path !== "/user").length;
    await press(note, "Yes, keep it safe"); const gone = await pg.waitFor(`${note}.hidden||!/Keep my work safe/.test(${note}.textContent)`, 10000); // the note of a quick first round may stand in its place already
    check("private copies: the one card lists only what was never answered and names the account, asks GitHub no more than whose the sign-in is before the yes, and goes with it", offered && gone && asked === 0 && /- project_backup: yes/.test(readFileSync(cfg, "utf8")), J([offered, gone, asked]));
    const told = await pg.waitFor(`!${note}.hidden&&${note}.textContent.startsWith('1 project has a private copy on GitHub. 1 waits for you: keys.')`, 20000);
    const tag = `${projectRows}.filter((l)=>l.querySelector('small.care:not([hidden])')).map((l)=>l.dataset.project+': '+l.querySelector('small.care').textContent).join()`, tagged = await pg.ev(tag); await shot(pg, "backup-note");
    await press(note, "Show"); const shown = await pg.waitFor(`${projectDialogOpen}&&${projectTitle}.textContent.includes('keys')&&/^Nothing is sent now/.test(${line}.textContent)&&${note}.hidden`, 10000);
    check("private copies: the first round's end is told once, with who waits; that project's row says \"Not backed up\"; the other has no such line; Show opens it at the line", told && tagged === "keys: Not backed up" && shown, J([told, tagged, shown, await text(note)]));
    await open("recipes"); const ok = await pg.waitFor(`!${line}.hidden&&/^Up to date, branch main \\(\\d/.test(${line}.textContent)&&${line}.querySelector('a')?.href==='https://github.com/sample-user/recipes'`, 20000), git = await pg.waitFor(`/Up to date with origin/.test(document.getElementById('launch-gitstate').textContent)`, 20000); await shot(pg, "backup-line");
    check("private copies: the project's dialog says that its copy is up to date, with the branch, the time and the address, and its git line agrees", ok && git && main("recipes") === g(recipes, "rev-parse", "HEAD") && !(await pg.ev(`document.getElementById('ask').open`)), await text(line));
    check("a project that has a history is not offered one (the box beside Set it up)", await pg.ev(`!document.getElementById('launch-brain').hidden&&getComputedStyle(document.getElementById('launch-git-wrap')).display==='none'`) === true);
    await press(line, "Stop copying"); const stopped = await pg.waitFor(`/Stopped for this project/.test(${line}.textContent)`, 10000); await shot(pg, "backup-stopped"); await press(line, "Copy again"); const again = await pg.waitFor(`/^Up to date/.test(${line}.textContent)`, 20000);
    check("private copies: Stop copying and Copy again, one press each", stopped && again, await text(line));
    // amended in the folder, outside any session: neither line says up to date until it is
    g(recipes, "commit", "-q", "--allow-empty", "--amend", "-m", "work, better"); const old = main("recipes"); await pg.ev(`(()=>{window.__said=[];new MutationObserver(()=>window.__said.push([${line}.textContent,document.getElementById('launch-gitstate').textContent,Date.now()])).observe(${projectDialog},{subtree:true,childList:true,characterData:true});return 1})()`);
    await open("recipes"); const am = await pg.waitFor(`/New commits are being sent/.test(window.__said.map((x)=>x[0]).join())&&/^Up to date, branch main/.test(${line}.textContent)&&/Up to date with origin/.test(document.getElementById('launch-gitstate').textContent)`, 20000); await shot(pg, "backup-amended");
    const kept = g(bare("recipes"), "for-each-ref", "--format=%(refname:short) %(objectname)").split("\n");
    check("private copies: after an amend outside a session, opening the dialog sends it; main on GitHub is the new version, the older one stays beside it, and the line says up to date again", am && main("recipes") === g(recipes, "rev-parse", "HEAD") && kept.length === 2 && kept[1].startsWith("main-before-") && kept[1].endsWith(old), J([am, kept, await pg.ev(`JSON.stringify(window.__said)`)]));
    await open("keys"); const found = await pg.waitFor(`/^Nothing is sent now; the reason stands above\\./.test(${line}.textContent)&&/^The private copy is not being sent/.test(${top}.innerText)&&/looks like a password or key/.test(${top}.innerText)&&!/commit/.test(${top}.innerText)&&/notes\\.txt \\(commit /.test(${top}.textContent)&&!${top}.querySelector('.launch-looks')`, 20000), none = !gh.repos.has("sample-user/keys"); await shot(pg, "backup-found");
    const loud = await pg.ev(`[...${top}.querySelectorAll('button'),...${line}.querySelectorAll('button')].map((b)=>b.textContent+(b.classList.contains('quiet')?' (quiet)':'')).join()`); await press(top, "Fix it"); const went = await pg.waitFor(`!${projectDialogOpen}&&${barName}==='keys'`, 20000), argv = await started();
    check("private copies: a history with a key: the first button, Fix it, has it taken out in a new session in that project whose first message names the file; sending it anyway and Stop copying are quiet", loud === "Fix it,Turn safety checks on,These are only examples: send anyway (quiet),Stop copying (quiet)" && went && argv[0] === keys && /^APAD keeps a private copy .* 'notes\.txt \(commit [0-9a-f]{7}\)'\. /.test(argv[1]) && /ask me, then make the safety copy named below, then take it out of the history of all branches and tags/.test(argv[1]) && /Until I answer only look/.test(argv[1]), J([loud, went, argv.slice(0, 2)]));
    await open("keys"); await pg.waitFor(`/^Nothing is sent now/.test(${line}.textContent)&&[...${top}.querySelectorAll('button')].some((b)=>b.textContent==='Open the session')`, 20000); await shot(pg, "backup-fixing"); await press(line, "These are only examples: send anyway"); const sure = await pg.waitFor(`document.getElementById('ask').open&&document.getElementById('ask-title').textContent==='Send the history as it is?'&&/notes\\.txt \\(commit /.test(document.getElementById('ask-text').textContent)`, 5000), before = !gh.repos.has("sample-user/keys"); await pg.ev(`document.getElementById('ask-yes').click();1`);
    const sent = await pg.waitFor(`/^Up to date/.test(${line}.textContent)&&!${top}.querySelector('.prob:not(.gate-box)')`, 20000); // the box of the safety checks, which are off here, stays
    check("private copies: a history with a key waits, naming the file; \"only examples\" asks once more, naming what is sent, and only then sends it, and the block of Fix it goes", found && none && sure && before && sent && (await pg.ev(`(${toList},${tag})`)) === "" && main("keys") === g(keys, "rev-parse", "HEAD"), J([found, none, sure, before, sent, await text(line), await text(top)]));
    await pg.ev(`(()=>{${closeProject};${openMenu};${openMenuPage("safety")};return 1})()`); const row = await pg.waitFor(`document.getElementById('safe-backup')?.checked===true`, 10000);
    const looks = () => srv.log().split("looked: copies").length, off0 = looks(); await pg.ev(`(()=>{const i=document.getElementById('safe-backup');i.checked=false;i.onchange();return 1})()`); const word = await pg.waitFor(`document.getElementById('safe-backup').closest('.set-row').querySelector('.set-ok').textContent==='Off. What is on GitHub stays there.'&&document.getElementById('nav-safety').textContent==='off'`, 10000); await shot(pg, "backup-switch");
    await pg.ev(`document.getElementById('menu').close(); 1`); await fetch(`${srv.base}/api/settings`, { method: "POST", headers: { authorization: `Bearer ${srv.token}`, origin: srv.base, "content-type": "application/json" }, body: J({ key: "done_sound", value: "yes" }) }); if (!await until(() => looks() > off0)) throw new Error("no look came"); // a look by itself, after the switch, is over
    await open("recipes"); const offLine = await pg.waitFor(`/Switched off, last copy .*\\d/.test(${line}.textContent)&&[...${line}.querySelectorAll('button')].map((b)=>b.textContent).join()==='Switch on again…'`, 10000); await shot(pg, "backup-off");
    check("private copies: switched off in \"Keep my work safe\" it stays off and nothing asks again; the line stays, with the last copy's time and the way back", row && word && offLine && /- project_backup: no/.test(readFileSync(cfg, "utf8")) && !/Keep my work safe/.test(await text(note)), J([row, offLine, await text(line)]));
    writeFileSync(cfg, readFileSync(cfg, "utf8").replace(/^- token: .*$/m, "- token:")); await pg.ev(`(()=>{${closeProject};${openMenu};${openMenuPage("safety")};return 1})()`); await pg.waitFor(`document.getElementById('safe-backup')`, 10000); await until(async () => (await (await fetch(`${srv.base}/api/info`, { headers: { authorization: `Bearer ${srv.token}` } })).json() as any).safety.sign === "none"); // the settings file was read
    await pg.ev(`(()=>{const i=document.getElementById('safe-backup');i.checked=true;i.onchange();return 1})()`); const dlg = await pg.waitFor(`document.getElementById('safe').open&&/in the GitHub account you sign in to next.*Work you made while this was off is sent too\\./.test(document.getElementById('safe-text').textContent)`, 10000); await shot(pg, "backup-again"); await pg.ev(`document.getElementById('safe-yes').click(); 1`);
    await pg.waitFor(`!document.getElementById('safe').open`, 10000); await pg.waitFor(`[...document.querySelectorAll('dialog[open]')].some((d)=>d.id!=='safe')`, 10000); /* the way to the sign-in, which the yes opens */ await pg.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${openMenu};${openMenuPage("safety")};return 1})()`);
    const lacks = await pg.waitFor(`(()=>{const l=document.querySelector('.set-lacks');return !!l&&/^APAD needs your GitHub sign-in for this\\. Sign in to GitHub…$/.test(l.textContent)})()`, 10000); await pg.ev(`document.querySelector('.set-lacks')?.scrollIntoView({block:'center'}); 1`); await shot(pg, "backup-signin");
    const g2 = project("later", "1\n"); void g2; await pg.ev(`document.getElementById('menu').close(); 1`); await pg.waitFor(projectKnown("later"), 35000); await open("later");
    const same = await pg.waitFor(`/Waits for you\\. APAD needs your GitHub sign-in for this\\./.test(${line}.textContent)&&[...${line}.querySelectorAll('button')].some((b)=>b.textContent==='Sign in to GitHub…')`, 20000);
    // a project that is listed before its history is there (a slow computer): its dialog never shows the project's before it, and gets its own line once there is one
    const early = join(root, "early"), look = () => pg.ev(`(()=>{window.dispatchEvent(new Event('focus'));return 1})()`); mkdirSync(early); await look(); await pg.waitFor(projectKnown("early"), 35000);
    await open("early"); const none2 = await pg.waitFor(`${projectDialogOpen}&&${line}.hidden&&${line}.textContent===''`, 5000); await Bun.sleep(500); const still = await pg.ev(`${line}.hidden&&${line}.textContent===''`);
    // the page looks between `git init` and the first commit: it sees the git folder and asks (only then does it ask again), but the server has no line yet
    const answered = `performance.getEntriesByType('resource').filter((e)=>e.name.includes('/api/backup?path=')).length`, n0 = await pg.ev(answered);
    g(early, "init", "-q"); await look(); const between = await pg.waitFor(`${answered}>${n0}`, 35000), empty = await pg.ev(`${line}.hidden&&${line}.textContent===''`);
    writeFileSync(join(early, "notes.txt"), "1\n"); g(early, "add", "-A"); g(early, "commit", "-qm", "work"); await look(); const own = await pg.waitFor(`!${line}.hidden&&/^Waits for you/.test(${line}.textContent)`, 35000);
    check("private copies: the dialog of a project listed before its history was made shows no other project's line, and its own one once it is there", none2 && still === true && between && empty === true && own, J([none2, still, between, empty, own, await text(line)]));
    check("private copies: switched on without a GitHub sign-in, the same card comes first, the page then says so with the button to sign in, and so does a project's line, without a tag", dlg && lacks && same && (await pg.ev(tag)) === "", J([dlg, lacks, same, await text(line)]));
  } catch (e) { check("private copies: the page checks ran to the end", false, String((e as Error).stack ?? e)); }
  finally { await p?.close?.(); if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } gh.stop(); }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, rmSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uibackup-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null;
  const b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await backupPageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); },
      shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
