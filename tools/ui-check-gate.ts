// D134 for ./apad uicheck, also alone (`bun tools/ui-check-gate.ts [--shots DIR]`, ~10 s): the guardrails of projects as
// their user sees them, against a real server, real git and the playbook's own bin/gate:
//  offer:  one note for the projects that were there before; "Turn it on" is the only yes
//  line:   the project's dialog says how its self-test stands, and names the branch while the work is not on main
//  mark:   a self-test that failed is a tag on that project's row alone; a click opens the dialog
//  switch: off and on again, one press each; a project with hooks of its own has the words and no button
//  partly: another program's hook in place of one of ours: which part still works
//  settings: No there switches them off everywhere
import "./help";
import { NO_AGENTS } from "./suite";
import { measure } from "./ui-check-notes";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startTestServer } from "./test-server";
import type { launchBrowser, Page } from "./ui-shot";
import { barName, EVENTS_INIT, toList, projectRows, projectKnown, openProjectSettings, projectDialog, projectDialogOpen, closeProject, openMenu, openMenuPage } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify;

export async function gatePageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "gate"), home = join(S, "home"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts"), APAD = join(import.meta.dir, "..");
  const real = join(APAD, "agentic-pipeline-playbook"), pb = existsSync(join(real, "bin", "gate")) ? real : join(APAD, "server", "fixtures", "playbook");
  for (const d of [home, root]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Sample User\n\temail = sample@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n");
  const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, ".gitconfig") };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "CLAUDE_CONFIG_DIR", "APAD_GUI_LOG"]) delete env[k];
  const g = (d: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", d, ...a], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env, windowsHide: true } as any); return r.exitCode === 0; };
  const project = (name: string) => { const d = join(root, name); mkdirSync(join(d, "agent"), { recursive: true }); g(d, "init", "-q"); writeFileSync(join(d, "app.js"), "1\n"); writeFileSync(join(d, "agent", "TOOLS.md"), "- self-test — quick — `! grep -q broken app.js` — sh — verified\n"); g(d, "add", "-A"); g(d, "commit", "-qm", "work"); return d; };
  const shop = project("shop"); project("recipes"); const hooked = project("hooked"); writeFileSync(join(hooked, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 0\n");
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt-file\\n  --append-system-prompt\\n  --allowedTools\\n  --disallowedTools\\n  --setting-sources\\n  --strict-mcp-config\\nCommands:\\n  setup-token\\n  auth"); process.exit(0); }\nrequire("node:fs").writeFileSync(${J(join(S, "argv.json"))}, JSON.stringify([process.cwd(), ...a]));\nsetInterval(() => {}, 1000);\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## GitHub\n- project_backup: no\n- artifact_copies: no\n## Claude\n- command: "${process.execPath}" "${fake}"\n`);
  // what the session that was opened last was started with: its folder, then its arguments
  const started = async () => { for (let i = 0; i < 100; i++) { try { return JSON.parse(readFileSync(join(S, "argv.json"), "utf8")) as string[]; } catch { await Bun.sleep(100); } } return []; };
  let proc: Bun.Subprocess | null = null, p: Page | null = null;
  try {
    mkdirSync(join(S, "notes"), { recursive: true }); writeFileSync(join(S, "notes", "portal.json"), J({ v: 1, on: false, declined: true, projects: {}, results: {} })); // answered already: private notes
    const srv = await startTestServer({ config: cfg, state: join(S, "state"), onProc: (x) => { proc = x; }, env: { ...env, APAD_TEST: "1", APAD_PLAYBOOK_DIR: pb, APAD_TEST_GATE_MS: "300", APAD_NO_FETCH: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    mkdirSync(join(S, "state"), { recursive: true }); writeFileSync(join(S, "state", "remote-control-notice-seen"), "uicheck\n"); // its one-time note would stand in this one's place
    p = await b.page(`${srv.base}/?token=${encodeURIComponent(srv.token)}`, EVENTS_INIT);
    const pg = p, note = `document.getElementById('topnote')`, line = `document.getElementById('launch-gate')`, top = `document.getElementById('launch-problems')`, text = async (q: string) => String(await pg.ev(`${q}.textContent`));
    const open = (n: string) => pg.ev(`(()=>{const d=${projectDialog};if(d.open)d.close();${openProjectSettings(n)};return 1})()`), says = (re: RegExp) => pg.waitFor(`!${line}.hidden&&${re}.test(${line}.textContent)`, 20000), wrong = (re: RegExp) => pg.waitFor(`${re}.test(${top}.innerText.replace(/\\s+/g,' '))`, 20000);
    const press = (where: string, label: string) => pg.ev(`(()=>{const b=[...${where}.querySelectorAll('button')].find((x)=>x.textContent===${J(label)});if(b)b.click();return !!b})()`), tag = `${projectRows}.filter((l)=>l.querySelector('small.care:not([hidden])')).map((l)=>l.dataset.project+': '+l.querySelector('small.care').textContent).join()`;
    const offered = await pg.waitFor(`!${note}.hidden&&/^Keep my work safe\\? Safety checks: passwords and keys stay out of your projects' history, and changes are tested/.test(${note}.textContent)&&!/GitHub/.test(${note}.textContent)`, 20000); await shot(pg, "gate-offer");
    await press(note, "Yes, keep it safe"); const gone = await pg.waitFor(`/^Done: safety checks are on\\./.test(${note}.textContent)`, 10000); await shot(pg, "gate-answer"); await press(note, "OK"); await pg.waitFor(`${note}.hidden`, 5000); let on = false; for (let i = 0; i < 100 && !on; i++) { on = /state = on/.test(readFileSync(join(shop, ".git", "config"), "utf8")); if (!on) await Bun.sleep(200); }
    check("guardrails: the card asks for them alone where the rest is answered, without a word of GitHub; one press and they are on", offered && gone && on && /- project_gate: yes/.test(readFileSync(cfg, "utf8")), J([offered, gone, on]));
    await open("shop"); const never = await says(/^Self-test: never run\. Turn safety checks off$/); g(shop, "selftest"); await open("shop"); const passes = await says(/^Self-test: passes \(.*\d.*\)\. Turn safety checks off$/); await shot(pg, "gate-line");
    writeFileSync(join(shop, "app.js"), "broken\n"); await open("shop"); const changed = await says(/^Self-test: passed on .*, but files changed since\./);
    check("guardrails: the project's dialog says never run, passes with the time, and that files changed since", never && passes && changed, J([never, passes, changed, await text(line)]));
    g(shop, "selftest"); g(shop, "checkout", "-q", "-b", "unfinished-cart"); g(shop, "commit", "-qam", "half"); await pg.ev(`${closeProject}; window.dispatchEvent(new Event('focus')); 1`); const marked = await pg.waitFor(`${tag}==='shop: Its self-test fails'`, 35000); await shot(pg, "gate-mark");
    await pg.ev(`${openProjectSettings("shop")}; 1`); const fails = await wrong(/^The project's own test fails The newest work does not count as finished before it passes\. Details Fix it Opens a session that solves it\. Nothing is lost without your yes\.$/) && await says(/^Safety checks are on\. Turn safety checks off$/) && await pg.ev(`/on the branch unfinished-cart, not on main yet\\.$/.test(${top}.querySelector('details p').textContent)`) === true; await shot(pg, "gate-fails");
    check("guardrails: a self-test that failed is said in words in that project's row alone; a click opens the dialog, which names the branch the work is on", marked && fails, J([marked, fails, await pg.ev(tag), await text(line)]));
    const loud = await pg.ev(`[...${top}.querySelectorAll('button'),...${line}.querySelectorAll('button')].map((b)=>b.textContent+(b.classList.contains('quiet')?' (quiet)':'')).join()`); await press(top, "Fix it");
    const asked = await pg.waitFor(`!${projectDialogOpen}&&${barName}==='shop'`, 20000), argv = await started();
    check("guardrails: a self-test that failed: the first button, Fix it, has it solved in a new session in that project, told of the failed run and the branch; switching the guardrails off is the quiet one", loud === "Fix it,Turn safety checks off (quiet)" && asked && argv[0] === shop && /This project's self-test failed when it last ran/.test(argv[1]) && /unfinished-cart/.test(argv[1]), J([loud, asked, argv.slice(0, 2)]));
    // pressed again, the session is shown; repaired there, the end of its turn is enough for the open line
    const fixing = async () => ((await (await fetch(`${srv.base}/api/sessions`, { headers: { authorization: `Bearer ${srv.token}` } })).json()) as any).sessions.filter((s: any) => s.running && s.workTask === "apad:test"), mine = (await fixing())[0]; await open("shop"); const held = await wrong(/Open the session Start again A session for this is open already\./); await press(top, "Open the session"); const second = await pg.waitFor(`!${projectDialogOpen}`, 10000) && (await fixing()).length === 1;
    await open("shop"); await wrong(/Open the session/); writeFileSync(join(shop, "app.js"), "mended\n"); g(shop, "selftest"); writeFileSync(join(S, "state", "usage", `${mine?.id}.done`), `${Date.now()}\n`); const passed = await says(/^Self-test: passes/), none0 = await pg.ev(`!${top}.firstChild`), untagged = await pg.waitFor(`${tag}===''`, 20000); await shot(pg, "gate-mended");
    check("guardrails: a self-test that failed: a second press opens the running session; once the test passes, the end of that session's turn takes the button and the words in the row away while the dialog stays open", held && second && passed && none0 === true && untagged, J([held, second, passed, none0, untagged, await text(line)]));
    // what the dialog says and what the project's page behind it says come from two answers: news of the one asks for the other
    const news = (test: string) => pg.ev(`(()=>{if(!window.__f0){window.__f0=window.fetch;window.__lists=0;window.fetch=(u,q)=>{if(String(u)==='/api/projects')window.__lists++;return window.__f0(u,q)}}window.__lists=0;const e=window.__events;e.onmessage({data:${J(J({ type: "gate", path: shop, gate: { path: shop, state: "on", test: "@", at: 1.7e12 } }))}.replace('@',${J(test)})});return window.__lists})()`), asked2 = await news("fails"), same2 = await news("passes");
    check("guardrails: news that the self-test fails, where the project's page does not say so, has the page ask for the projects anew, and news that it knows does not", asked2 === 1 && same2 === 0, J([asked2, same2]));
    writeFileSync(join(shop, "app.js"), "broken\n"); g(shop, "selftest"); await open("shop"); await wrong(/^The project's own test fails/);
    await press(line, "Turn safety checks off"); const off = await says(/^Safety checks off: changes are not checked\. Turn on$/), clear = await pg.waitFor(`${toList}&&${tag}===''`, 10000); await shot(pg, "gate-off"); await press(line, "Turn on"); const again = await says(/^Self-test: never run\./);
    writeFileSync(join(root, "recipes", "agent", "TOOLS.md"), "- self-test — <what> — `<command>` — <needs>\n"); await open("recipes"); const bare = await says(/^Self-test: none yet\. Until there is one, the main branch takes any code\. Turn safety checks off$/);
    await open("hooked"); const own = await says(/^Safety checks off: this project has checks of its own\.$/);
    check("guardrails: off and on again, one press each, and off takes those words away; without a self-test the line says what that means; a project with hooks of its own is only told", off && clear && again && bare && own && !(await pg.ev(`document.getElementById('ask').open`)), J([off, clear, again, bare, own, await text(line)]));
    const push = join(shop, ".git", "hooks", "pre-push"); writeFileSync(push, "#!/bin/sh\nexit 0\n"); await open("shop"); const partly = await wrong(/^The safety checks work only in part Another program put its own check in the place of APAD's\. Details Fix it Opens a session/) && await pg.ev(`/keys are still refused; what is sent to a server is not checked\\./.test(${top}.querySelector('details').textContent)`) === true; await shot(pg, "gate-partly");
    // both at once: the self-test fails too. Each button stands under its own words, one is filled; the second one's session is another one
    await fetch(`${srv.base}/api/sessions/${mine?.id}/kill`, { method: "POST", headers: { authorization: `Bearer ${srv.token}` } }); g(shop, "selftest"); await open("shop"); const both = await wrong(/^The project's own test fails .*Fix it Opens a session that .*The safety checks work only in part .*Fix it$/) && await says(/^Safety checks are partly on\./), wide: string[] = [], filled = `[...${top}.querySelectorAll('.fix-part button')].map((x)=>getComputedStyle(x).backgroundColor===getComputedStyle(document.querySelector('#launch .fix-part .primary')).backgroundColor).join()`, once = await pg.ev(`[...${top}.querySelectorAll('.fix-said > span')].map((x)=>x.checkVisibility()).join()`), one = await pg.ev(filled);
    for (const [s, w, h, mobile] of [["desktop", 1280, 800, false], ["phone", 390, 844, true], ["phone360", 360, 780, true]] as const) { await pg.viewport(w, h, mobile ? 2 : 1, mobile); await pg.waitFor(`innerWidth===${w}`); await pg.ev(`document.getElementById('launch').scrollTop=0;1`); const m = String(await pg.ev(measure("launch"))); if (m) wide.push(`${s}: ${m}`); await shot(pg, `gate-checks-and-test-${s}`); } await pg.viewport(1280, 800, 1, false); await pg.waitFor(`innerWidth===1280`);
    const sessions = async () => ((await (await fetch(`${srv.base}/api/sessions`, { headers: { authorization: `Bearer ${srv.token}` } })).json()) as any).sessions.filter((s: any) => s.running && s.workTask === "apad:checks") as any[], spoken = await pg.ev(`[...${top}.querySelectorAll('.fix-part button')].map((x)=>x.getAttribute('aria-label')).join()`);
    await pg.ev(`[...${top}.querySelectorAll('.fix-part button')].at(-1).click();1`); const went = await pg.waitFor(`!${projectDialogOpen}&&${barName}==='shop'`, 20000); let told: string[] = []; for (let i = 0; i < 100 && !/another program put its own/.test(told[1] ?? ""); i++) { told = await started(); await Bun.sleep(100); } const first = await sessions();
    await open("shop"); const running = await wrong(/work only in part .*Open the session/); await pg.ev(`[...${top}.querySelectorAll('.prob')].find((x)=>/work only in part/.test(x.textContent)).querySelector('button').click();1`); const same = await pg.waitFor(`!${projectDialogOpen}`, 10000) && (await sessions()).length === 1;
    // solved as the message asks: the other program's hook starts APAD's check too
    await open("shop"); await wrong(/work only in part .*Open the session/); writeFileSync(push, "#!/bin/sh\nsh \"$(git rev-parse --git-common-dir)/commit-gate/pre-push\" \"$@\" || exit $?\nexit 0\n", { mode: 0o755 }); chmodSync(push, 0o755); writeFileSync(join(S, "state", "usage", `${first[0]?.id}.done`), `${Date.now()}\n`); const whole = await wrong(/^The project's own test fails (?!.*in part)/), left = await pg.ev(`${top}.querySelectorAll('.fix-part').length`);
    check("guardrails: another program's check in place of APAD's: Fix it, has the two joined by a new session in that project; beside a failed self-test it is a second block, one of the two is filled, and what a press does is said once; a second press opens the running session, and once both checks run the end of its turn takes the words and the button away", both && one === "true,false" && once === "true,false" && !wide.length && went && told[0] === shop && first.length === 1 && first[0].path === shop && running && same && whole && left === 1 && spoken === "Fix it: the self-test that failed,Fix it: the safety checks", J([both, one, once, wide, went, told.map((x) => x.slice(0, 200)), first.length, running, same, whole, left, spoken, await text(line)]));
    writeFileSync(push, "#!/bin/sh\nexit 0\n"); await open("shop"); await wrong(/work only in part/);
    await press(line, "Turn safety checks off"); const ours = await says(/^Safety checks off/), theirs = existsSync(push) && !existsSync(join(shop, ".git", "hooks", "pre-commit"));
    check("guardrails: another program's hook in place of one of APAD's: the fold says what still works, and the switch takes away APAD's alone", partly && ours && theirs, J([partly, ours, theirs, await text(line)]));
    await pg.ev(`(()=>{${closeProject};${openMenu};${openMenuPage("safety")};return 1})()`); const row = await pg.waitFor(`document.getElementById('safe-gate')?.checked===true`, 10000); await pg.ev(`document.getElementById('safe-gate').scrollIntoView({block:'center'}); 1`); await shot(pg, "gate-settings");
    await pg.ev(`(()=>{const i=document.getElementById('safe-gate');i.checked=false;i.onchange();return 1})()`); await pg.waitFor(`/^Off$/.test(document.getElementById('safe-gate').closest('.set-row').querySelector('.set-ok').textContent)`, 10000); let none = false; for (let i = 0; i < 100 && !none; i++) { none = !existsSync(join(root, "recipes", ".git", "hooks", "pre-commit")); if (!none) await Bun.sleep(200); }
    await pg.ev(`document.getElementById('menu').close(); 1`); await open("recipes"); const all = await says(/^Safety checks off: changes are not checked\. Turn on$/);
    check("guardrails: the switch in \"Keep my work safe\" takes them off in every project", row && none && all && /- project_gate: no/.test(readFileSync(cfg, "utf8")), J([row, none, all, await text(line)]));
  } catch (e) { check("guardrails: the page checks ran to the end", false, String((e as Error).stack ?? e)); }
  finally { await p?.close?.(); if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, rmSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uigate-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null;
  const b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await gatePageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); },
      shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
