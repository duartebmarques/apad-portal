// ./apad uicheck [-v] [--shots DIR] — browser-level checks the headless selftest cannot see
// (real xterm.js in a headless Chromium-family browser via tools/ui-shot.ts). Spawns its own server on a free
// port with temp state + a bash "program" that records every byte it receives; no claude, no tokens.
// Covers: QA-01 (query replies once per query: reload replays, two tabs), QA-02 (server restart →
// tab shows interrupted + Resume, dimmed), QA-03 (touch key bar bytes, focus kept), QA-08 (size hint),
// QA-10 (nothing before login, rejected token never stored). One verdict line; exit 1 on fail.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { launchBrowser, type Page } from "./ui-shot";
import { othersCanRead } from "../server/os";
import { quietNetSelf } from "../server/os";
import { startTestServer } from "./test-server";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_HUD_AUTO ??= "off"; // R14: no test server ever installs or updates Claude HUD by itself
process.env.APAD_RUNTIME_KEEP ??= "off"; // D77: no test server fills in runtime/ by itself (the servers below run from the checkout)

const APAD_DIR = resolve(import.meta.dir, "..");
// SG14: the "Share APAD" check fills in the checkout's runtime/ (the copy carries it); what it adds is removed at the end
const RT = join(APAD_DIR, "runtime"), rtList = (): string[] => { try { return require("node:fs").readdirSync(RT, { recursive: true }).map(String); } catch { return []; } };
const rt0 = existsSync(RT) ? new Set(rtList()) : null, ver0 = (() => { try { return readFileSync(join(RT, "versions.json")); } catch { return null; } })();
const restoreRuntime = () => {
  if (!rt0) { rmSync(RT, { recursive: true, force: true }); return; }
  for (const n of rtList().sort().reverse()) if (!rt0.has(n)) rmSync(join(RT, n), { recursive: true, force: true });
  if (ver0) writeFileSync(join(RT, "versions.json"), ver0);
};
const PB_SRC = existsSync(join(APAD_DIR, "agentic-pipeline-playbook", "templates", "project")) ? join(APAD_DIR, "agentic-pipeline-playbook") : join(APAD_DIR, "server", "fixtures", "playbook");
const verbose = process.argv.includes("-v");
const shotsDir = process.argv.includes("--shots") ? resolve(process.argv[process.argv.indexOf("--shots") + 1]) : null;
const t0 = performance.now();
const results: { name: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push({ name, ok, detail }); if (verbose) console.error(`${ok ? "ok  " : "FAIL"} ${name}${detail ? " — " + detail : ""}`); };
import { until } from "./wait";

const tmp = require("node:fs").realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uicheck-"))); // real path (Windows: no 8.3 RUNNER~1 form)
const root = join(tmp, "roots"), proj = join(root, "demo"), cfgDir = join(tmp, "claudecfg"), rec = join(tmp, "rec.txt"), ctl = join(tmp, "ctl.txt"), ctlOn = join(tmp, "ctl.on");
mkdirSync(proj, { recursive: true }); mkdirSync(cfgDir, { recursive: true });
// M6 fixture: a fake playbook + a git project whose CLAUDE.md points at an old playbook location
const fakePb = join(tmp, "pbhome", "agentic-pipeline-playbook"), oldProj = join(root, "oldptr");
mkdirSync(join(fakePb, "bin"), { recursive: true }); mkdirSync(join(oldProj, "agent"), { recursive: true });
writeFileSync(join(fakePb, "README.md"), "# fake\n");
writeFileSync(join(fakePb, "bin", "new-project"), readFileSync(join(PB_SRC, "bin", "new-project"))); require("node:fs").cpSync(join(PB_SRC, "templates"), join(fakePb, "templates"), { recursive: true });
writeFileSync(join(oldProj, "CLAUDE.md"), `Playbook: ${join(tmp, "gone", "agentic-pipeline-playbook")}\n`); writeFileSync(join(oldProj, "agent", "STATUS.md"), "# S\n");
// QH-02: a project using a second APAD folder's (valid) playbook — info + opt-in switch, never the warning
const pb2 = join(tmp, "apad2", "agentic-pipeline-playbook"), otherProj = join(root, "otherptr");
mkdirSync(join(pb2, "bin"), { recursive: true }); mkdirSync(otherProj, { recursive: true });
writeFileSync(join(pb2, "README.md"), "# other\n"); writeFileSync(join(pb2, "bin", "new-project"), "#!/bin/sh\n");
writeFileSync(join(otherProj, "CLAUDE.md"), `Playbook: ${pb2}\n`);
const gitEnv = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
// R10: machine integration must never touch the real home — HOME/XDG redirected, systemctl/gio shims record calls
const fakeHome = join(tmp, "home"), shimDir = join(tmp, "shims"), shimLog = join(tmp, "shims.log");
mkdirSync(join(fakeHome, "Desktop"), { recursive: true }); mkdirSync(shimDir, { recursive: true });
for (const t of ["systemctl", "gio"]) { writeFileSync(join(shimDir, t), `#!/bin/sh\necho "${t} $*" >> '${shimLog}'\nexit 0\n`); require("node:fs").chmodSync(join(shimDir, t), 0o755); }
const homeEnv = { HOME: fakeHome, XDG_CONFIG_HOME: join(fakeHome, ".config"), XDG_DATA_HOME: join(fakeHome, ".local", "share"), PATH: `${shimDir}${require("node:path").delimiter}${process.env.PATH}`, GIT_CONFIG_GLOBAL: join(tmp, "empty.gitconfig"),
  ...(process.platform === "win32" ? { USERPROFILE: fakeHome, APPDATA: join(fakeHome, "AppData", "Roaming"), LOCALAPPDATA: join(fakeHome, "AppData", "Local"), APAD_TEST_DESKTOP: join(fakeHome, "Desktop") } : {}) };
for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) Bun.spawnSync(["git", "-C", oldProj, ...a], { env: { ...process.env, ...gitEnv } });
// D96: a project with a server (a local bare repository) that has a newer commit than the folder
const gitUp = join(tmp, "gitup.git"), gitProj = join(root, "gitproj"), gitOther = join(tmp, "gitother");
const GG = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", "-C", cwd, "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...a], { env: { ...process.env, ...gitEnv }, stdout: "ignore", stderr: "ignore" });
GG(tmp, "init", "-q", "--bare", gitUp); GG(tmp, "clone", "-q", gitUp, gitProj); GG(gitProj, "config", "core.autocrlf", "false");
writeFileSync(join(gitProj, "notes.txt"), "1\n"); GG(gitProj, "add", "-A"); GG(gitProj, "commit", "-qm", "first"); GG(gitProj, "push", "-q", "-u", "origin", "HEAD:main"); GG(gitProj, "branch", "-q", "--set-upstream-to=origin/main");
GG(tmp, "clone", "-q", gitUp, gitOther);
const pushOther = (msg: string) => { writeFileSync(join(gitOther, "notes.txt"), msg + "\n"); GG(gitOther, "commit", "-qam", msg); GG(gitOther, "push", "-q"); };
pushOther("written on the other device");
writeFileSync(ctl, "0\n"); writeFileSync(ctlOn, "");
const prog = join(tmp, "prog.sh");
// raw tty; every received byte → rec (cat -v); each new number in ctl.txt makes it emit DA1 + DSR + OSC 11 queries.
// A polled counter file, not a fifo: on Windows (Git Bash) a fifo written by a native program turns into a plain
// file and every session spun emitting queries (the runner then crawled). Only sessions started while ctl.on
// exists poll, and they stop when it is removed after the reply checks.
// APAD's Claude Code probe calls --version/--help/auth: answer at once (this test program is "not a working Claude Code")
// D116/D117: the paste checks read input as Claude Code does (a Bun program in raw mode that asks for bracketed paste;
// on Windows it gets the console layer's own VT input, which Git Bash's cat does not): each chunk as JSON text → rec2
const bunRec = join(tmp, "bunrec.js"), rec2 = join(tmp, "rec2.txt");
writeFileSync(bunRec, `const fs = require("fs"); process.stdin.setRawMode(true); process.stdout.write("\\x1b[?2004hBUNREC\\r\\n");\nprocess.stdin.on("data", (d) => fs.appendFileSync(${JSON.stringify(rec2)}, JSON.stringify(d.toString("utf8")).slice(1, -1)));\n`);
writeFileSync(prog, `case "$1" in --version|--help|auth) echo "not claude"; exit 1;; esac\nfor a in "$@"; do [ "$a" = --bunrec ] && exec "${process.execPath.replace(/\\/g, "/")}" "${bunRec.replace(/\\/g, "/")}"; done\nstty raw -echo\nif [ -f '${ctlOn}' ]; then ( last=0; while [ -f '${ctlOn}' ]; do n=; read -r n < '${ctl}'; if [ -n "$n" ] && [ "$n" != "$last" ]; then last=$n; printf '\\033[c\\033[5n\\033]11;?\\033\\\\'; fi; sleep 0.2; done ) & fi\nexec cat -v > '${rec}'\n`);
const cfg = join(tmp, "cfg.md");
const port = (() => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; })();
writeFileSync(cfg, `## Portal\n- port: ${port}\n## Projects\n- root: ${root}\n## Claude\n- command: bash ${prog}\n- config_dir: ${cfgDir}\n`);
const state = join(tmp, "state");

let srvLogText = "";
const srvLog = (t: string) => { srvLogText = (srvLogText + t).slice(-3000); };
async function startServer() {
  // D95's one-time note has its own check (the migration server); here it would appear mid-test and resize the terminal
  mkdirSync(state, { recursive: true }); writeFileSync(join(state, "remote-control-notice-seen"), "uicheck\n");
  const s = await startTestServer({ config: cfg, state, onLog: srvLog,
    env: { ...process.env, APAD_TEST: "1", APAD_TEST_RC: "on", APAD_TEST_TURNS: "on", APAD_PARALLEL_POLL_MS: "3000", APAD_TEST_COPY_PLACES: (() => { const d = join(tmp, "this computer"); mkdirSync(join(d, "USB STICK", "inner folder"), { recursive: true }); mkdirSync(join(d, ".hidden one"), { recursive: true }); writeFileSync(join(d, "a file.txt"), "x"); return d; })(), APAD_PLAYBOOK_DIR: fakePb, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", ...gitEnv, ...homeEnv } });
  return { proc: s.proc, base: s.base, token: s.token };
}
const stopServer = async (s: { proc: Bun.Subprocess }) => { s.proc.kill("SIGTERM"); await Promise.race([s.proc.exited, Bun.sleep(6000)]); s.proc.kill("SIGKILL"); };
let trig = 0;
const trigger = () => writeFileSync(ctl, `${++trig}\n`);
const replies = () => { try { return (readFileSync(rec, "utf8").match(/\^\[\[\?1;2c/g) ?? []).length; } catch { return 0; } };
const recText = () => { try { return readFileSync(rec, "utf8"); } catch { return ""; } };
const shot = async (p: Page, name: string) => { if (shotsDir) { mkdirSync(shotsDir, { recursive: true }); await p.shot(join(shotsDir, `${name}.png`)); } };

let srv = await startServer();
const b = await launchBrowser(join(tmp, "browser"), { read: [tmp] }); // D117 Attach: the picked file lies in tmp
let fatal = "";
let sessPid = 0;
try {
  // ---- QA-10: nothing before login; a rejected token is never stored ----
  const p0 = await b.page(`${srv.base}/?token=wrong-token`);
  await p0.waitFor("!document.getElementById('login').hidden", 8000);
  const locked = await p0.ev(`(()=>{const v=(id)=>getComputedStyle(document.getElementById(id)).visibility;return document.body.classList.contains('locked')&&v('strip')==='hidden'&&v('rail')==='hidden'&&v('usage')==='hidden'&&v('login')!=='hidden'})()`);
  const stored = await p0.ev(`localStorage.getItem('apad.token')`);
  check("login: app chrome hidden before login", locked === true);
  check("login: rejected ?token= not stored", stored === null, String(stored));
  await p0.close();

  // ---- session + page 1 ----
  const r = await fetch(`${srv.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, body: JSON.stringify({ path: proj, label: "qa" }) });
  const sess = (await r.json() as any).session;
  sessPid = sess.pid;
  const url = `${srv.base}/?token=${encodeURIComponent(srv.token)}`;
  // every byte the page sends a terminal (not JSON control messages), with its time: a key check names what left the page
  const p1 = await b.page(url, `(()=>{const W=WebSocket,o=W.prototype.send;window.__sent=[];window.WebSocket=class extends W{constructor(...a){super(...a);const u=String(a[0]).replace(/\\?.*/,"").replace(/^.*\\/ws\\//,"");const n=(e)=>window.__sent.length<4000&&window.__sent.push([Math.round(performance.now()),e+" "+u]);n("new");this.addEventListener("open",()=>n("open"));this.addEventListener("close",(e)=>n("close "+e.code))}};WebSocket.prototype.send=function(d){try{if(typeof d!=="string"&&window.__sent.length<4000)window.__sent.push([Math.round(performance.now()),JSON.stringify(new TextDecoder().decode(d instanceof ArrayBuffer?new Uint8Array(d):d)).slice(1,-1)])}catch{}return o.call(this,d)}})()`);
  const openSession = async (p: Page) => {
    await p.waitFor("document.querySelector('#sessions li.sess .item')", 8000);
    await p.ev(`document.querySelector('#sessions li.sess .item').click()`);
    await p.waitFor("document.getElementById('term').querySelector('.xterm-screen')", 5000);
    await Bun.sleep(800);
  };
  await openSession(p1);
  check("login: good token stored once accepted", (await p1.ev(`localStorage.getItem('apad.token')`)) === srv.token);

  // ---- M6: Playbook entry, stale-pointer notice, repoint preview → repoint ----
  const pbShown = await p1.waitFor(`document.getElementById('pb-state').textContent === 'read-only' && !document.getElementById('pb-notice').hidden`, 6000);
  await p1.click("#pb-notice button");
  const preview = await p1.waitFor(`document.getElementById('repoint-list').innerText.includes('oldptr/CLAUDE.md') && !document.getElementById('repoint-go').disabled`, 6000);
  const untouched = /[\\/]gone[\\/]/.test(readFileSync(join(oldProj, "CLAUDE.md"), "utf8"));
  await shot(p1, "repoint-preview");
  await p1.click("#repoint-go");
  await p1.waitFor(`/Done/.test(document.getElementById('repoint-msg').innerText)`, 6000);
  const resultList = await p1.ev(`document.getElementById('repoint-list').textContent`);
  check("repoint dialog shows the real per-file result after the run (QC-04)", /changed: oldptr\/CLAUDE\.md/.test(resultList ?? "") && /committed: oldptr/.test(resultList ?? ""), String(resultList).slice(0, 200));
  await p1.click("#repoint-cancel");
  const fixed = readFileSync(join(oldProj, "CLAUDE.md"), "utf8").includes(fakePb);
  const noticeGone = await p1.waitFor(`document.getElementById('pb-notice').hidden`, 6000);
  check("playbook: rail state (plain copy = not a git repo) + stale notice → preview (nothing changed yet) → repoint fixes + notice clears", pbShown && preview && untouched && fixed && noticeGone, JSON.stringify({ pbShown, preview, untouched, fixed, noticeGone }));
  const infoLine = await p1.waitFor(`!document.getElementById('pb-info').hidden && /1 project uses the playbook copy in another APAD folder/.test(document.getElementById('pb-info').textContent) && document.getElementById('pb-notice').hidden`, 6000);
  const otherKept = readFileSync(join(otherProj, "CLAUDE.md"), "utf8").includes(pb2);
  await p1.click("#pb-info button");
  const adoptPrev = await p1.waitFor(`document.getElementById('repoint-list').innerText.includes('will change: otherptr/CLAUDE.md') && /another APAD folder/.test(document.getElementById('repoint-why').textContent) && !document.getElementById('repoint-go').disabled`, 6000);
  const adoptUntouched = readFileSync(join(otherProj, "CLAUDE.md"), "utf8").includes(pb2);
  await p1.click("#repoint-go");
  await p1.waitFor(`/Done/.test(document.getElementById('repoint-msg').innerText)`, 6000);
  await p1.click("#repoint-cancel");
  const switched = readFileSync(join(otherProj, "CLAUDE.md"), "utf8").includes(fakePb), infoGone = await p1.waitFor(`document.getElementById('pb-info').hidden`, 6000);
  check("another APAD folder's playbook: calm info line, no warning, untouched by repoint; opt-in switch lists the file first, then switches (QH-02)", infoLine && otherKept && adoptPrev && adoptUntouched && switched && infoGone,
    JSON.stringify({ infoLine, otherKept, adoptPrev, adoptUntouched, switched, infoGone, info: await p1.ev(`document.getElementById('pb-info').textContent`) }));
  const nNew = await p1.ev(`document.getElementById('pb-new').textContent`);
  check("playbook: rail shows projects with new learnings", /1 project$/.test(nNew ?? ""), String(nNew));
  await p1.ev(`[...document.querySelectorAll('#projects li.proj .item')].find(b=>b.getAttribute('aria-label')==='demo').click(); 0`);
  const addBrain = await p1.waitFor(`!document.getElementById('launch-brain').hidden && !document.getElementById('launch-git-wrap').hidden`, 3000);
  await p1.click("#launch-addbrain");
  const stamped = await until(() => existsSync(join(proj, "agent", "STATUS.md")), 5000);
  await p1.click("#launch-cancel");
  check("add brain: offered for a project without one, stamps it", addBrain && stamped && !existsSync(join(proj, ".git")));

  // ---- QB-01: a change in a repo shows up on a visible page without pressing ↻ (about half a minute; at once on focus) ----
  const order0 = await p1.ev(`[...document.querySelectorAll('#projects li.proj .item')].map(b=>b.getAttribute('aria-label')).join(',')`);
  writeFileSync(join(oldProj, "wip.txt"), "x\n");
  const dirtySeen = await p1.waitFor(`[...document.querySelectorAll('#projects li.proj')].some(l=>l.querySelector('.item')?.getAttribute('aria-label')==='oldptr' && l.dataset.git==='changes')`, 35000);
  check("git info: new uncommitted change shown by itself, no ↻", dirtySeen);
  { // an idle page costs little: its timer (here 150 times as fast) never makes the server look into the folders, and draws nothing that is the same
    const pi = await b.page(url, `(()=>{const f=window.fetch,s=window.setInterval;window.__asked=[];window.fetch=(u,o)=>{window.__asked.push(String(u));return f(u,o)};window.setInterval=(g,ms,...a)=>s(g,ms>=10000&&ms<=20000?100:ms,...a)})()`);
    const drawn = await pi.waitFor(`document.querySelectorAll('#projects li.proj[data-git=changes]').length>0&&!/checking/.test(document.getElementById('pb-state').textContent)`, 20000); await Bun.sleep(1500);
    await pi.ev(`(()=>{window.__drawn=0;const o=new MutationObserver((l)=>{window.__drawn+=l.length});for(const i of ['projects','pb-info','pb-state'])o.observe(document.getElementById(i),{childList:true,subtree:true,attributes:true,characterData:true});return 1})()`);
    // ten answers in a row without anything drawn: a change that really came (the checks before leave some) only makes the next ten count
    const n = (w: string) => `window.__asked.filter((u)=>u.startsWith('${w}')).length`; let idle = { fresh: -1, drawn: -1 }, enough = false;
    for (let i = 0; i < 20 && !(enough && idle.fresh === 0 && idle.drawn === 0); i++) {
      await pi.ev(`window.__asked=[];window.__drawn=0;1`); enough = await pi.waitFor(`${n("/api/projects")}>=10&&${n("/api/playbook")}>=10`, 20000);
      idle = JSON.parse(String(await pi.ev(`JSON.stringify({fresh:window.__asked.filter((u)=>/fresh=1/.test(u)).length,drawn:window.__drawn})`)));
    }
    await pi.ev(`window.__asked=[];window.dispatchEvent(new Event('focus'));1`); const back = await pi.waitFor(`${n("/api/projects?fresh=1")}===1&&${n("/api/playbook?fresh=1")}===1`, 5000);
    { // whether the check for updates worked is what the server says, never a word in the notes of the version it found
      const say = (a: object) => pi.ev(`(()=>{const f=window.__f0??=window.fetch;window.fetch=(u,o)=>String(u)==='/api/update'?Promise.resolve(new Response(${JSON.stringify(JSON.stringify(a))},{status:200,headers:{'content-type':'application/json'}})):f(u,o);document.getElementById('upd-text').textContent='';document.getElementById('upd-check').click();return 1})()`);
      const red = async (word: string) => { await pi.waitFor(`document.getElementById('upd-text').textContent.includes(${JSON.stringify(word)})`, 5000); return pi.ev(`document.getElementById('upd-text').className`); };
      await say({ checkout: false, ok: true, release: { state: "available", version: "9", notes: "Fixed: a copy could not be made and failed offline" }, text: "Version 9 is available." }); const good = await red("failed offline");
      await say({ checkout: false, ok: false, release: { state: "error" }, text: "GitHub gave no answer." }); const bad = await red("no answer");
      check("Check for updates: a version whose notes speak of failures is good news, a check that got no answer is not", good === "m-out" && bad === "m-out m-err", JSON.stringify([good, bad]));
    }
    await pi.close();
    check("an idle page asks only for what the server already knows and draws nothing that did not change; coming back to it looks into the folders again", drawn && enough && idle.fresh === 0 && idle.drawn === 0 && back, JSON.stringify({ drawn, enough, idle, back }));
  }
  // ---- QB-02: launch dialog shows the exact command line; conflicting flags refused inline ----
  await p1.ev(`[...document.querySelectorAll('#projects li.proj .item')].find(b=>b.getAttribute('aria-label')==='demo').click(); 0`);
  await p1.ev(`(()=>{const a=document.getElementById('launch-args'); a.value='--resume abc'; a.dispatchEvent(new Event('input'))})()`);
  const refusedInline = await p1.waitFor(`document.getElementById('launch-err').textContent.includes('--resume') && document.getElementById('launch-new').disabled`, 4000);
  await p1.ev(`(()=>{const a=document.getElementById('launch-args'); a.value='--model haiku hello'; a.dispatchEvent(new Event('input'))})()`);
  const shownCmd = await p1.waitFor(`document.getElementById('launch-cmd').textContent.includes(" --model haiku hello --session-id '<new-session-id>'") && !document.getElementById('launch-new').disabled`, 4000);
  await shot(p1, "launch-preview");
  const dlgDbg = JSON.stringify({ refusedInline, shownCmd, cmd: await p1.ev(`document.getElementById('launch-cmd').textContent.slice(-60)`), err: await p1.ev(`document.getElementById('launch-err').textContent`) });
  await p1.click("#launch-cancel");
  check("launch dialog: conflicting flag refused inline, exact command line shown", refusedInline && shownCmd, dlgDbg);
  // ---- QB-07: usage strip — limit reached, passed reset (fake capture for the live session) ----
  const nowS = Math.floor(Date.now() / 1000);
  writeFileSync(join(state, "usage", `${sess.id}.json`), JSON.stringify({ session_id: sess.claudeSessionId, model: { display_name: "Fake" }, context_window: { used_percentage: 3 }, cost: { total_cost_usd: 1234.5 },
    rate_limits: { five_hour: { used_percentage: 104, resets_at: nowS + 3000 }, seven_day: { used_percentage: 40, resets_at: nowS - 60 } } }));
  const strip = await p1.waitFor(`(()=>{const m=[...document.querySelectorAll('#u-account .meter')];return m.length===2&&m[0].classList.contains('bad')&&/limit · back in/.test(m[0].textContent)&&/window reset/.test(m[1].textContent)&&document.getElementById('u-session').textContent.includes('$' + '1.2k')})()`, 5000);
  check("usage meters (D72): at 100 % a red meter with \"limit · back in\", a passed reset says \"window reset\" (no number), big cost compact", strip, String(await p1.ev(`document.getElementById("usage").innerHTML`)));
  { // D74d the strip's DOM is not replaced while nothing changed (the element under the mouse keeps its tooltip):
    // the same capture pushed again (new mtime, same numbers) → no mutation of the strip
    await p1.ev(`(()=>{window.__stripMut=0;window.__stripObs=new MutationObserver((l)=>{window.__stripMut+=l.length});window.__stripObs.observe(document.getElementById('u-account'),{childList:true,subtree:true,attributes:true,characterData:true});return 1})()`);
    const capF = join(state, "usage", `${sess.id}.json`), capT = readFileSync(capF, "utf8");
    for (let i = 0; i < 3; i++) { await Bun.sleep(700); writeFileSync(capF, capT); }
    await Bun.sleep(1500);
    const muts = Number(await p1.ev(`window.__stripMut`));
    check("usage strip (D74d): an unchanged push does not replace the strip's DOM (stable hover text)", muts === 0, String(muts));
  }
  // ---- D72 layout: rail header on one line, nothing wider than the screen, the home panel without a session ----
  const layout = async (pg: Page) => pg.ev(`(()=>{const h=[...document.querySelectorAll('#rail h2')].find((e)=>/Projects/i.test(e.textContent));const r=h.getBoundingClientRect();
    const tops=[...h.querySelectorAll('button')].map((b)=>b.getBoundingClientRect().top);const u=document.getElementById('usage');
    return JSON.stringify({h:Math.round(r.height),oneLine:tops.every((t)=>Math.abs(t-tops[0])<3),docW:document.documentElement.scrollWidth,vw:innerWidth,uOver:u.scrollWidth-u.clientWidth,
    meterOut:[...document.querySelectorAll('#u-account .meter, #u-account .u-upd')].some((m)=>m.getBoundingClientRect().right>innerWidth+1)})})()`).then((t: any) => JSON.parse(t));
  const pH = await b.page(`${srv.base}/?token=${encodeURIComponent(srv.token)}`);
  await pH.waitFor(`document.querySelectorAll('#home-projects .home-chip').length > 0 && !document.getElementById('placeholder').hidden`, 8000);
  const dL = await layout(pH);
  const homeOk = await pH.ev(`document.querySelectorAll('#home-sessions .home-row').length >= 1 && document.querySelectorAll('#home-projects .home-chip').length >= 1`);
  await pH.viewport(390, 844, 2, true); await Bun.sleep(500);
  const pL = await layout(pH);
  await shot(pH, "home-phone"); await pH.viewport(1280, 800); await shot(pH, "home-desktop");
  check("layout (D72): Projects header on one line, no horizontal overflow on desktop and phone, every meter on screen; home panel lists sessions and projects",
    dL.oneLine && dL.h < 26 && dL.docW <= dL.vw && dL.uOver <= 0 && !dL.meterOut && pL.docW <= pL.vw && pL.uOver <= 0 && !pL.meterOut && homeOk === true, JSON.stringify({ dL, pL, homeOk }));
  // D81: the sidebar's Tools (Playbook, Settings, APAD menu) stay on screen however long the lists above them and however
  // tall the bottom bar is — on the desktop and, with the sidebar open, on a phone; the lists above scroll instead
  const toolsOn = async (pg: Page) => {
    await pg.ev(`(()=>{const sc=document.getElementById('rail-scroll');const pad=document.createElement('div');pad.id='t-pad';pad.style.height='1400px';sc.append(pad);
      const tall=document.createElement('div');tall.id='t-tall';tall.style.cssText='flex-basis:100%;height:150px';document.getElementById('usage').append(tall);return 0})()`);
    await Bun.sleep(400); // the page follows the bar's new height on its next frame
    return pg.ev(`(()=>{const sc=document.getElementById('rail-scroll'),u=document.getElementById('usage');
      const m=document.getElementById('apad-menu').getBoundingClientRect(),f=u.getBoundingClientRect(),r=document.getElementById('rail').getBoundingClientRect();
      const top=document.elementFromPoint(m.left+10,m.top+m.height/2);
      const out={menuBottom:Math.round(m.bottom),footTop:Math.round(f.top),vh:innerHeight,hit:!!(top&&top.closest('#apad-menu')),scrolls:sc.scrollHeight>sc.clientHeight+100,railBottom:Math.round(r.bottom)};
      document.getElementById('t-pad').remove();document.getElementById('t-tall').remove();return JSON.stringify(out)})()`).then((t: any) => JSON.parse(t));
  };
  const tD = await toolsOn(pH);
  await pH.viewport(390, 844, 2, true); await Bun.sleep(400);
  await pH.ev(`document.body.classList.contains('rail-open') || document.getElementById('rail-toggle').click(); 0`); await Bun.sleep(400);
  const tP = await toolsOn(pH);
  await pH.ev(`document.body.classList.contains('rail-open') && document.getElementById('rail-toggle').click(); 0`); await pH.viewport(1280, 800); await Bun.sleep(300);
  check("sidebar (D81): Playbook, Settings and APAD menu stay visible and clickable above the bottom bar with long lists and a tall bar, on the desktop and on a phone; the lists scroll",
    tD.hit && tD.menuBottom <= tD.footTop + 1 && tD.scrolls && tP.hit && tP.menuBottom <= tP.footTop + 1 && tP.scrolls, JSON.stringify({ tD, tP }));
  await pH.close();

  // ---- QA-01: one reply per query ----
  trigger();
  const QUERIES = process.platform !== "win32"; // Windows' console layer answers a program's queries itself
  const one = QUERIES && await until(() => replies() >= 1, 4000); await Bun.sleep(500);
  if (process.platform !== "win32") check("replies: live query answered exactly once (one viewer)", one && replies() === 1, `${replies()} (${JSON.stringify(recText().slice(0, 80))})`);
  for (let i = 0; i < 3; i++) { await p1.send("Page.reload"); await openSession(p1); }
  await Bun.sleep(800);
  if (process.platform !== "win32") check("replies: 3 reloads (replayed queries) add no replies", replies() === 1, String(replies()));
  const p2 = await b.page(url);
  await openSession(p2);
  trigger();
  if (QUERIES) await until(() => replies() >= 2, 4000); await Bun.sleep(800);
  if (process.platform !== "win32") check("replies: two tabs → still exactly one reply per query", replies() === 2, String(replies()));
  // the other tab takes over by typing (key bar Esc) → it answers the next query, still once
  const before = recText().length;
  await p1.click('#keys button[data-k="esc"]');
  await until(() => recText().length > before, 2000);
  trigger();
  if (QUERIES) await until(() => replies() >= 3, 4000); await Bun.sleep(800);
  if (process.platform !== "win32") check("replies: responder follows the typing tab, one reply", replies() === 3, String(replies()));
  if (process.platform !== "win32") check("replies: OSC 11 colour query answered once per query too", (recText().match(/\]11;rgb:/g) ?? []).length === 3, String((recText().match(/\]11;rgb:/g) ?? []).length));
  rmSync(ctlOn, { force: true }); // the pollers end; sessions started from here on never poll

  // ---- QA-08: size hint ----
  await p2.viewport(800, 500); await Bun.sleep(800); // p2 resizes → owns the size
  await p1.ev("0"); await Bun.sleep(400);
  const hint1 = await p1.ev(`!document.getElementById('size-hint').hidden`);
  check("size hint: shown in the tab whose size differs", hint1 === true);
  await shot(p1, "size-hint");
  await p1.click("#size-fit"); await Bun.sleep(700);
  check("size hint: 'fit to this window' takes the size back", (await p1.ev(`document.getElementById('size-hint').hidden`)) === true
    && (await p2.ev(`!document.getElementById('size-hint').hidden`)) === true);
  await p2.close();

  // ---- QA-03: touch key bar on a phone-sized page ----
  await p1.viewport(390, 844, 2, true); await Bun.sleep(900);
  check("key bar: shown at phone width", ["flex", "grid"].includes(await p1.ev(`getComputedStyle(document.getElementById('keys')).display`)));
  // the keys and the pastes below go to a native program, as Claude Code is one: a Git Bash program on Windows now and then
  // loses the first key after a resize, before it reads it (agent/KNOWN_ISSUES.md)
  const keyH = { authorization: `Bearer ${srv.token}`, "content-type": "application/json" };
  const psr = await fetch(`${srv.base}/api/sessions`, { method: "POST", headers: keyH, body: JSON.stringify({ path: proj, label: "paste-rec", args: "--bunrec" }) }), psj = await psr.json() as any, ps = psj.session ?? {};
  await p1.waitFor(`[...document.querySelectorAll('#sessions li.sess')].some((l) => l.textContent.includes('paste-rec'))`, 8000);
  await p1.ev(`[...document.querySelectorAll('#sessions li.sess')].find((l) => l.textContent.includes('paste-rec')).querySelector('.item').click(); 0`);
  const moded = await p1.waitFor(`window.apad.term.modes.bracketedPasteMode === true`, 8000);
  const r2 = () => { try { return readFileSync(rec2, "utf8"); } catch { return ""; } };
  await p1.ev(`window.apad.term.focus(); 0`);
  const mark = r2().length;
  const touch = await p1.ev(`[...document.querySelectorAll('#keys button')].every(b=>b.offsetHeight>=44 && b.scrollWidth<=b.clientWidth+1 && b.getBoundingClientRect().right<=innerWidth+0.5)`);
  check("key bar: 44 px targets, nothing clipped at phone width", touch === true);
  // D21: two rows of six, the arrows an inverted T — ↑ right above ↓, ← and → beside ↓, all on the right edge
  const tee = await p1.ev(`(()=>{const r=(k)=>document.querySelector('#keys [data-k="'+k+'"]').getBoundingClientRect(),u=r('up'),d=r('down'),l=r('left'),g=r('right'),e=r('esc');
    return Math.abs(u.left-d.left)<1 && u.bottom<=d.top+1 && Math.abs(l.top-d.top)<1 && Math.abs(g.top-d.top)<1 && l.right<=d.left+1 && g.left>=d.right-1 && Math.abs(u.top-e.top)<1 && g.right>=innerWidth-12})()`);
  check("key bar: arrows as an inverted T at phone width", tee === true);
  const typed = () => r2().slice(mark); // what the program read since `mark`, as JSON text
  // the key after Esc comes once the program has read the Esc (D128: by the event, not after a pause)
  const sentMark = await p1.ev(`window.__sent.length`);
  for (const k of ["esc", "tab", "stab", "up", "down", "right", "left", "enter"]) { await p1.click(`#keys button[data-k="${k}"]`); if (k === "esc") await until(() => typed() === "\\u001b", 3000); else await Bun.sleep(60); }
  await p1.click('#keys button[data-k="ctrl"]'); await p1.type("c");
  await until(() => typed().includes("\\u0003"), 3000); // the last key
  const got = typed();
  // cursor keys in normal mode = CSI A..D
  check("key bar: exact bytes (Esc Tab Shift+Tab arrows Enter, sticky Ctrl+C)", moded && got === "\\u001b\\t\\u001b[Z\\u001b[A\\u001b[B\\u001b[C\\u001b[D\\r\\u0003", `${got}; the program started ${moded} (${psr.status} ${psj.error ?? ""}); the page sent ${await p1.ev(`JSON.stringify(window.__sent.slice(${sentMark}))`)}`);
  check("key bar: buttons never take focus (soft keyboard stays)", (await p1.ev(`document.activeElement && document.activeElement.classList.contains('xterm-helper-textarea')`)) === true);
  // ---- D116: Ctrl+V pastes the browser's clipboard (not the ^V byte); no text and no image, or no paste event → ^V ----
  // ---- D117: a pasted image is saved by the server and its path pasted, marked as a paste ----
  if (process.platform !== "darwin") {
    await p1.ev(`window.apad.term.focus(); window.__kd = []; document.addEventListener('keydown', (e) => { if (e.code === 'KeyV') window.__kd.push(e.defaultPrevented); }); 0`);
    const ta = `document.querySelector('.xterm-helper-textarea')`;
    const pasteEv = (fill: string) => p1.ev(`(()=>{const d=new DataTransfer();${fill};${ta}.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));return 0})()`);
    const after = async (act: () => Promise<unknown>, settle = 700) => { const m0 = r2().length; await act(); await until(() => r2().length > m0, 4000); await Bun.sleep(settle); return r2().slice(m0); };
    const realKey = await after(() => p1.key("v", { code: "KeyV", vk: 86, mod: 2 })); // headless: a real paste event with an empty clipboard
    const text = await after(() => pasteEv(`d.setData('text/plain','pasted\\nwords')`));
    const noEvent = await after(() => p1.ev(`${ta}.dispatchEvent(new KeyboardEvent('keydown',{key:'v',code:'KeyV',keyCode:86,ctrlKey:true,bubbles:true,cancelable:true}))`));
    const kd = await p1.ev(`JSON.stringify(window.__kd.slice(0,1))`);
    const B0 = "\\u001b[200~", B1 = "\\u001b[201~"; // as JSON text
    // Windows' console layer drops the paste marks before the program reads: there the portal types the text itself,
    // line breaks as Claude Code's new-line key (ESC CR), so a pasted line break never sends the message
    const win = process.platform === "win32", marked = (x: string) => win ? x : `${B0}${x}${B1}`;
    check("Ctrl+V (D116): the browser's paste is not cancelled; its text reaches the program as one paste (marked; on Windows line breaks as ESC CR), not ^V; an empty paste or no paste event sends ^V once",
      moded && kd === "[false]" && realKey === "\\u0016" && text === (win ? "pasted\\u001b\\rwords" : marked("pasted\\rwords")) && noEvent === "\\u0016", JSON.stringify({ moded, kd, realKey, text, noEvent, start: psr.status, err: psj.error }));
    const pathsOf = (got: string) => { const inner = win ? got : got.startsWith(B0) && got.endsWith(B1) ? got.slice(B0.length, -B1.length) : ""; return (JSON.parse(`"${inner}"`) as string).trim().split(" ").filter(Boolean).map((x) => x.replace(/^"|"$/g, "")); };
    const holds = (path: string, bytes: number[]) => { try { return Buffer.compare(readFileSync(path), Buffer.from(bytes)) === 0 && !path.startsWith(APAD_DIR); } catch { return false; } };
    const png = [137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4], pdf = [37, 80, 68, 70, 45, 49, 46, 52, 10];
    const fileJs = (n: string, b: number[], t: string) => `new File([new Uint8Array(${JSON.stringify(b)})],${JSON.stringify(n)},{type:${JSON.stringify(t)}})`;
    const img = await after(() => pasteEv(`d.items.add(${fileJs("shot.png", png, "image/png")})`), 900);
    const pImg = pathsOf(img);
    const drop = await after(() => p1.ev(`(()=>{const d=new DataTransfer();d.items.add(${fileJs("report.pdf", pdf, "application/pdf")});d.items.add(${fileJs("b.png", png, "image/png")});const t=document.querySelector('#term .xterm-screen');const o={dataTransfer:d,bubbles:true,cancelable:true};t.dispatchEvent(new DragEvent('dragover',o));t.dispatchEvent(new DragEvent('drop',o));return 0})()`), 1200);
    const pDrop = pathsOf(drop);
    const pick = join(tmp, "picked notes.txt"); writeFileSync(pick, "notes\n");
    const attachShown = (await p1.ev(`getComputedStyle(document.getElementById('attach')).display !== 'none'`)) === true;
    const att = await after(async () => { const d = await p1.send("DOM.getDocument", {}); const q = await p1.send("DOM.querySelector", { nodeId: d.result.root.nodeId, selector: "#attach-file" }); await p1.send("DOM.setFileInputFiles", { nodeId: q.result.nodeId, files: [pick] }); }, 900);
    const pAtt = pathsOf(att);
    check("files (D117): a pasted image, two dropped files and a file picked with Attach are each saved outside the APAD folder under their own names, and their paths reach the program as one paste (marked except on Windows)",
      pImg.length === 1 && /shot\.png$/.test(pImg[0]) && holds(pImg[0], png) && pDrop.length === 2 && /report\.pdf$/.test(pDrop[0]) && holds(pDrop[0], pdf) && /b\.png$/.test(pDrop[1]) && holds(pDrop[1], png)
      && attachShown && pAtt.length === 1 && /picked_notes\.txt$/.test(pAtt[0]) && holds(pAtt[0], [...Buffer.from("notes\n")]), JSON.stringify({ img, drop, att, attachShown }));
    for (const x of [...pImg, ...pDrop, ...pAtt]) try { rmSync(dirname(x), { recursive: true, force: true }); } catch {}
  }
  await fetch(`${srv.base}/api/sessions/${ps.id}`, { method: "DELETE", headers: keyH });
  await p1.ev(`[...document.querySelectorAll('#sessions li.sess')].find((l) => l.textContent.includes('qa')).querySelector('.item').click(); 0`);
  await p1.waitFor(`![...document.querySelectorAll('#sessions li.sess')].some((l) => l.textContent.includes('paste-rec'))`, 8000); await Bun.sleep(500);
  await p1.click('#keys button[data-k="hide"]'); await Bun.sleep(300);
  const hidden = (await p1.ev(`getComputedStyle(document.getElementById('keys')).display`)) === "none";
  await p1.click("#keys-toggle"); await Bun.sleep(300);
  check("key bar: hideable and back via the top-bar toggle", hidden && ["flex", "grid"].includes(await p1.ev(`getComputedStyle(document.getElementById('keys')).display`)));
  await shot(p1, "phone-keys");

  // ---- D89: a finger drag scrolls the terminal (xterm.js 6.0 has no touch scrolling of its own) ----
  {
    await p1.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    const box = await p1.ev(`(()=>{const r=document.getElementById('term').getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)]})()`);
    const drag = async (dy: number) => { // a slow drag, held before lifting: no flick
      const [x, y] = box as number[];
      await p1.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= 8; i++) { await p1.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + (dy * i) / 8 }] }); await Bun.sleep(25); }
      await Bun.sleep(150);
      await p1.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await Bun.sleep(150);
    };
    const vy = () => p1.ev(`window.apad.term.buffer.active.viewportY`);
    // what of the finger reaches the page, for the detail of a failure (all the touch checks fail together in some runs)
    await p1.ev(`(()=>{window.__touch=[];for(const k of ['touchstart','touchmove','touchend','touchcancel'])document.addEventListener(k,e=>{const t=e.changedTouches[0];window.__touch.push([k.slice(5),t&&Math.round(t.clientX),t&&Math.round(t.clientY),e.cancelable,e.target.className||e.target.id].join(' '));window.__touch=window.__touch.slice(-24)},{capture:true,passive:true});return 0})()`);
    const touches = async () => JSON.stringify(await p1.ev(`({t:window.__touch,mouse:window.apad.term.modes.mouseTrackingMode,buf:window.apad.term.buffer.active.type,scale:visualViewport.scale,coarse:matchMedia('(pointer: coarse)').matches})`));
    await p1.ev(`new Promise(r=>window.apad.term.write(Array.from({length:200},(_,i)=>'history '+i).join('\\r\\n')+'\\r\\n',()=>{window.apad.term.scrollToBottom();r(1)}))`);
    const bottom = await vy();
    await drag(3); // a tap that wobbles
    const afterTap = await vy();
    await drag(160);
    const up = await vy();
    await drag(-80);
    const down = await vy();
    check("touch: a finger drag scrolls the screen history (down = older, up = newer; a tap does not)", bottom > 0 && afterTap === bottom && up < bottom - 3 && down > up && down < bottom, `${bottom} ${afterTap} ${up} ${down} ${box} ${await touches()}`);
    // a program that takes the mouse gets the drag as wheel reports, as from a real wheel
    await p1.ev(`new Promise(r=>window.apad.term.write('\\x1b[?1000h\\x1b[?1006h',()=>{window.apad.term.scrollToBottom();r(1)}))`);
    const m2 = recText().length;
    await p1.ev(`(()=>{window.__wheel='';window.__wheelOff=window.apad.term.onData(d=>{window.__wheel+=d});return 0})()`); // what the terminal sends for the drag
    await drag(120);
    // Windows: its console layer (ConPTY) passes mouse reports on only to a program that asked for the mouse itself; here the page was told, not the
    // program, so there the reports are checked where they leave the terminal (from there on a drag is a real wheel's path). As the "replies:" checks.
    const WIN = process.platform === "win32";
    if (!WIN) await until(() => /\[<64;\d+;\d+M/.test(recText().slice(m2)), 3000);
    const sent = String(await p1.ev(`(()=>{window.__wheelOff.dispose();return window.__wheel})()`)), wheel = WIN ? sent : recText().slice(m2);
    check(`touch: with the mouse taken by the program the drag ${WIN ? "leaves the terminal" : "arrives"} as wheel-up reports, the history stays put`, /\[<64;\d+;\d+M/.test(sent) && /\[<64;\d+;\d+M/.test(wheel) && !wheel.includes("[<65;") && !sent.includes("[<65;") && (await vy()) === bottom, JSON.stringify([sent.slice(0, 60), wheel.slice(0, 80)]));
    await p1.ev(`new Promise(r=>window.apad.term.write('\\x1b[?1000l\\x1b[?1006l',()=>r(1)))`);
    await p1.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }

  // ---- D91: a phone keyboard's word rewrites arrive as exact edits (composition, autocorrect, backspace in a word) ----
  {
    // the box starts empty, as on a phone where this handling is on from the first key (earlier checks typed through xterm.js's own)
    await p1.ev(`window.apad.imeOwn = true; window.apad.term.textarea.value = ''; window.apad.term.focus(); 0`);
    const m3 = recText().length;
    for (const t of ["t", "te", "teh"]) { await p1.send("Input.imeSetComposition", { text: t, selectionStart: t.length, selectionEnd: t.length }); await Bun.sleep(40); }
    await p1.send("Input.insertText", { text: "the " }); await Bun.sleep(40); // autocorrect commits another word
    for (const t of ["i", "im", "iml", "im", "i", "in", "inp", "inpu", "input"]) { await p1.send("Input.imeSetComposition", { text: t, selectionStart: t.length, selectionEnd: t.length }); await Bun.sleep(40); }
    await p1.send("Input.insertText", { text: "input" });
    await until(() => recText().length >= m3 + 14, 3000);
    const ime = recText().slice(m3), shownIme = (() => { let r = ""; for (const c of ime.replace(/\^\?/g, "\x7f")) r = c === "\x7f" ? r.slice(0, -1) : r + c; return r; })();
    check("phone keyboard: composed words, autocorrect and backspace inside a word end up as typed (\"the input\")", shownIme === "the input", JSON.stringify(ime));
    await p1.ev(`window.apad.imeOwn = /Android/i.test(navigator.userAgent); 0`);
  }

  // ---- D92: select and copy on a phone (press-and-hold, the key bar's Copy) ----
  {
    await p1.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    const tap = async (x: number, y: number, holdMs = 60) => {
      await p1.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await Bun.sleep(holdMs);
      await p1.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await Bun.sleep(250);
    };
    const mid = (sel: string) => p1.ev(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`) as Promise<number[]>;
    const view = () => p1.ev(`(()=>{const v=document.getElementById('selview'),k=document.querySelector('#keys [data-k="select"]'),s=getSelection(),r=s.rangeCount?s.getRangeAt(0).getBoundingClientRect():null;
      return {open:!!v&&!v.hidden,sel:s.toString(),left:r?r.left:-1,top:r?r.top:-1,h:r?r.height:-1,lit:k.classList.contains('on'),key:k.textContent,own:v?!v.querySelector('.sv-copy').hidden:null,
        len:v?v.querySelector('pre').textContent.length:0,first:v?v.querySelector('pre').textContent.includes('history 0\\n'):false,focus:document.activeElement===window.apad.term.textarea}})()`) as Promise<any>;
    // what the page hands to the clipboard, by either way it has (the clipboard itself, else the browser's copy)
    await p1.ev(`(()=>{window.__d92=[];document.addEventListener('copy',()=>window.__d92.push(getSelection().toString()));
      if(navigator.clipboard&&navigator.clipboard.writeText){const o=navigator.clipboard.writeText.bind(navigator.clipboard);navigator.clipboard.writeText=(t)=>{window.__d92.push(t);return o(t)}};return 0})()`);
    await p1.ev(`new Promise(r=>{window.apad.term.focus();window.apad.term.write('\\r\\npick wordD92 here\\r\\n',()=>{window.apad.term.scrollToBottom();r(1)})})`);
    await Bun.sleep(150);
    // the terminal cell that shows the word
    const cell = await p1.ev(`(()=>{const t=window.apad.term,b=t.buffer.active,s=t.element.querySelector('.xterm-screen').getBoundingClientRect(),ch=s.height/t.rows,cw=s.width/t.cols;
      for(let i=b.viewportY;i<b.viewportY+t.rows;i++){const l=b.getLine(i),c=l?l.translateToString(true).indexOf('wordD92'):-1;if(c>=0)return {x:s.left+(c+3.5)*cw,y:s.top+(i-b.viewportY+0.5)*ch,left:s.left+c*cw,top:s.top+(i-b.viewportY)*ch,ch}}return null})()`) as any;
    await p1.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cell?.x ?? 0, y: cell?.y ?? 0 }] });
    await Bun.sleep(800); // press and hold
    const held = await view(), shown = await p1.ev(`(()=>{const r=getSelection().getRangeAt(0).getBoundingClientRect(),e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!e&&e.tagName==='PRE'})()`);
    await shot(p1, "select-hold");
    // a phone makes no click when a long press ends; this browser's stand-in finger would (and a click on text drops the selection), so the finger is taken away as a cancelled touch
    await p1.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await Bun.sleep(250);
    const lifted = await view();
    check("select: press-and-hold on a word opens the session's text with that word selected, at the place the terminal showed it; the keyboard focus stays",
      !!cell && held.open && held.sel === "wordD92" && Math.abs(held.left - cell.left) <= 2 && Math.abs(held.top + held.h / 2 - (cell.top + cell.ch / 2)) <= 2 && held.lit && held.own === false && held.focus && lifted.sel === "wordD92" && lifted.focus,
      JSON.stringify({ cell, held, lifted }));
    check("select: a word held in the terminal's last rows is not behind the view's bar (the bar moves to the top)", shown === true, String(shown));
    const [kx, ky] = await mid('#keys [data-k="select"]');
    await tap(kx, ky); // a finger on the key bar's Copy: the selection must survive the tap
    const copied = await view(), handed = await p1.ev(`window.__d92`) as string[];
    check("select: a tap on the key bar's Copy copies the selected word, closes the view and shows a tick",
      !copied.open && !copied.lit && copied.key === "✓" && handed.length >= 1 && handed.every((t) => t === "wordD92"), JSON.stringify({ copied, handed }));
    await Bun.sleep(1600); // the tick goes away
    await tap(kx, ky);
    const opened = await view();
    const [ax, ay] = await mid("#selview .sv-all");
    await tap(ax, ay);
    const all = await view();
    await p1.ev(`getSelection().removeAllRanges(); 0`);
    await tap(kx, ky); // nothing selected: the key just closes the view
    const closed = await view(), handed2 = await p1.ev(`window.__d92.length`);
    check("select: the key bar's Copy opens the whole text (history included) with nothing selected; All selects it; pressed with nothing selected it closes the view and copies nothing",
      opened.open && opened.sel === "" && opened.first && opened.lit && opened.key === "Copy" && all.sel.length >= opened.len - 1 && all.sel.includes("history 0") && all.sel.includes("wordD92") && !closed.open && handed2 === handed.length,
      JSON.stringify({ opened: { ...opened, sel: opened.sel.length }, all: all.sel.length, closed: { ...closed, sel: closed.sel.length }, handed2 }));
    // ---- D94: copied text has no forced line breaks (the key bar's Copy and the browser's own copy alike) ----
    {
      const tdir94 = join(cfgDir, "projects", proj.replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(tdir94, { recursive: true });
      const cmd = 'find /srv/a -name "*.md" -exec grep -l TODO {} + | xargs cp -t /tmp/b/';
      writeFileSync(join(tdir94, `${sess.claudeSessionId}.jsonl`), JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Run this:\n\n```bash\n" + cmd + "\n```\n\nThat **copies** every file." }] } }) + "\n"
        // a tool output on two lines and, later, a reply with the same words on one line (R10-06); two messages (R10-09)
        + JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", content: "foo --bar\nbaz --qux" }] } }) + "\n"
        + JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "It printed foo --bar baz --qux as expected." }] } }) + "\n"
        + JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "The first message wraps over two rows here" }] } }) + "\n"
        + JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Here is the second one" }] } }) + "\n");
      const cols = await p1.ev(`window.apad.term.cols`) as number;
      // Claude Code's own wrapping (real line breaks, indented) and a row the terminal wrapped by itself
      await p1.ev(`new Promise(r=>window.apad.term.write('\\r\\n\u25cf find /srv/a -name "*.md" -exec\\r\\n  grep -l TODO {} + | xargs cp -t\\r\\n  /tmp/b/\\r\\nwrapA${"x".repeat(Math.max(10, cols))}wrapZ\\r\\n',()=>{window.apad.term.scrollToBottom();r(1)}))`);
      await Bun.sleep(150);
      await tap(kx, ky); await Bun.sleep(400); // the view opens and asks for the session's text
      const pick = (from: string, to: string) => p1.ev(`(()=>{const pre=document.querySelector('#selview pre'),t=pre.textContent,a=t.lastIndexOf(${JSON.stringify(from)}),z=t.lastIndexOf(${JSON.stringify(to)})+${to.length};
        const r=document.createRange();r.setStart(pre.firstChild,a);r.setEnd(pre.firstChild,z);const s=getSelection();s.removeAllRanges();s.addRange(r);return s.toString()})()`) as Promise<string>;
      // the browser's own copy (as the phone's Copy menu): what the clipboard is handed
      await p1.ev(`(()=>{window.__d94=[];window.addEventListener('copy',(e)=>window.__d94.push(e.defaultPrevented?e.clipboardData.getData('text/plain'):'(page did not set it) '+getSelection().toString()));return 0})()`);
      const shownCmd = await pick("\u25cf find", "/tmp/b/");
      await p1.ev(`document.execCommand('copy')`);
      await pick("wrapA", "wrapZ"); await p1.ev(`document.execCommand('copy')`);
      const native = await p1.ev(`window.__d94`) as string[];
      check("select: the browser's own copy of a command Claude Code wrapped gives the one-line command from the session's transcript; a row the terminal wrapped joins without a line break (D94)",
        shownCmd.includes("\n") && native[0] === cmd && native[1] === `wrapA${"x".repeat(Math.max(10, cols))}wrapZ`, JSON.stringify({ shownCmd, native }));
      const n0 = (await p1.ev(`window.__d92.length`)) as number;
      await pick("\u25cf find", "/tmp/b/"); await tap(kx, ky); // the key bar's Copy
      const viaKey = (await p1.ev(`window.__d92`) as string[]).slice(n0);
      check("select: the key bar's Copy gives the same clean text (D94)", viaKey.length >= 1 && viaKey[viaKey.length - 1] === cmd, JSON.stringify(viaKey));
      // not in the transcript: left exactly as shown (never a guess)
      await p1.ev(`new Promise(r=>window.apad.term.write('\\r\\nnot in it one\\r\\n  two\\r\\n',()=>{window.apad.term.scrollToBottom();r(1)}))`);
      await Bun.sleep(1600); await tap(kx, ky); await Bun.sleep(400);
      await pick("not in it", "  two"); await p1.ev(`document.execCommand('copy')`);
      const kept = (await p1.ev(`window.__d94`) as string[]).slice(-1)[0];
      check("select: text not found in the transcript is copied as shown, line breaks kept (D94)", kept === "not in it one\n  two", JSON.stringify(kept));
      await p1.ev(`new Promise(r=>window.apad.term.write('\\r\\n  \u23bf  foo --bar\\r\\n     baz --qux\\r\\n\\r\\n\u25cf The first message wraps\\r\\n  over two rows here\\r\\n\\r\\n\u25cf Here is the second one\\r\\n',()=>{window.apad.term.scrollToBottom();r(1)}))`);
      await p1.ev(`window.apad.closeSelect(); 0`); await Bun.sleep(1600); await tap(kx, ky); await Bun.sleep(400);
      await pick("foo --bar", "baz --qux"); await p1.ev(`document.execCommand('copy')`);
      await pick("The first message", "second one"); await p1.ev(`document.execCommand('copy')`);
      const [amb, two] = (await p1.ev(`window.__d94`) as string[]).slice(-2);
      check("select: the same words in two messages, once on two lines and once on one → copied as shown, never joined (R10-06); the blank row between two messages stays (R10-09)",
        amb === "foo --bar\n     baz --qux" && two === "The first message wraps over two rows here\n\nHere is the second one", JSON.stringify({ amb, two }));
      await p1.ev(`window.apad.closeSelect(); 0`);
    }
    await p1.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }

  // ---- D95: the Remote Control chip beside the session's name ----
  {
    const chipNow = () => p1.ev(`(()=>{const c=document.getElementById('rc-chip');return {shown:!c.hidden,text:c.textContent,ok:c.classList.contains('ok'),title:c.title}})()`) as Promise<any>;
    const asked = await chipNow();
    mkdirSync(join(cfgDir, "sessions"), { recursive: true });
    writeFileSync(join(cfgDir, "sessions", "424242.json"), JSON.stringify({ pid: 424242, sessionId: sess.claudeSessionId, bridgeSessionId: "session_01UiCheckLink" }));
    const linked = await p1.waitFor(`document.getElementById('rc-chip').classList.contains('ok')`, 9000), conn = await chipNow();
    await shot(p1, "session-rc-chip");
    check("remote control chip: the session says it asked for Remote Control under its name; once Claude Code reports it connected, the chip links to the session's claude.ai page (D95)",
      asked.shown && asked.text === "Remote Control" && /asked for, as ".+ · demo · qa"/.test(asked.title) && linked && /open this session in the Claude app/.test(conn.title), JSON.stringify({ asked, conn }));
    rmSync(join(cfgDir, "sessions", "424242.json"), { force: true });
  }

  // ---- D96: the project against its git server — the launch dialog's line, the chip, Get newer code ----
  {
    await p1.waitFor(`[...document.querySelectorAll('#projects button.item')].some((e)=>e.querySelector('.nm')?.textContent==='gitproj')`, 15000);
    await p1.ev(`[...document.querySelectorAll('#projects button.item')].find((e)=>e.querySelector('.nm')?.textContent==='gitproj').click(); 0`);
    const line = await p1.waitFor(`document.getElementById('launch').open && /1 newer commit/.test(document.getElementById('launch-gitstate').textContent) && /written on the other device/.test(document.getElementById('launch-gitstate').textContent) && !!document.querySelector('#launch-gitstate button')`, 15000);
    await shot(p1, "launch-git-behind");
    await p1.ev(`document.querySelector('#launch-gitstate button').click(); 0`);
    const updated = await p1.waitFor(`document.getElementById('launch-gitstate').textContent.includes('Up to date with origin/main')`, 15000);
    check("launch dialog: says the project is 1 commit behind its server (with the newest commit) and Get newer code fast-forwards it (D96)", line && updated && readFileSync(join(gitProj, "notes.txt"), "utf8") === "written on the other device\n",
      JSON.stringify({ line, updated, t: await p1.ev(`document.getElementById('launch-gitstate').textContent`) }));
    await p1.ev(`document.getElementById('launch').close(); 0`);
    pushOther("second from the other device");
    const gs = (await (await fetch(`${srv.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, body: JSON.stringify({ path: gitProj, label: "git" }) })).json() as any).session;
    await p1.waitFor(`window.apad.attachId(${JSON.stringify(gs.id)})`, 5000);
    const chipBehind = await p1.waitFor(`(()=>{const c=document.getElementById('git-chip');return !c.hidden && c.textContent==='↓1' && c.classList.contains('warn')})()`, 15000);
    await shot(p1, "session-git-behind");
    await p1.ev(`document.getElementById('git-chip').click(); 0`);
    const note = await p1.waitFor(`/1 newer commit/.test(document.getElementById('topnote').textContent) && [...document.querySelectorAll('#topnote button')].some(b=>b.textContent==='Get newer code')`, 5000);
    await p1.ev(`[...document.querySelectorAll('#topnote button')].find(b=>b.textContent==='Get newer code').click(); 0`);
    const asks = await p1.waitFor(`/Claude is working in this folder/.test(document.getElementById('topnote').textContent)`, 8000);
    await p1.ev(`[...document.querySelectorAll('#topnote button')].find(b=>/anyway/.test(b.textContent)).click(); 0`);
    const chipOk = await p1.waitFor(`(()=>{const c=document.getElementById('git-chip');return !c.hidden && c.textContent==='✓ git' && c.classList.contains('ok')})()`, 15000);
    check("git chip: a session in a project behind its server shows ↓1; a tap says so with Get newer code, which asks first while Claude works there, then fast-forwards (D96)",
      chipBehind && note && asks && chipOk && readFileSync(join(gitProj, "notes.txt"), "utf8") === "second from the other device\n", JSON.stringify({ chipBehind, note, asks, chipOk, t: await p1.ev(`document.getElementById('topnote').textContent`) }));
    await p1.ev(`document.querySelector('#topnote button')?.click(); 0`);
    await fetch(`${srv.base}/api/sessions/${gs.id}`, { method: "DELETE", headers: { authorization: `Bearer ${srv.token}` } });
    await p1.waitFor(`window.apad.attachId(${JSON.stringify(sess.id)})`, 5000);
  }

  // ---- D97: other sessions on the same project (this APAD; this computer, not started by this APAD) ----
  {
    const second = (await (await fetch(`${srv.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, body: JSON.stringify({ path: proj, label: "second one" }) })).json() as any).session;
    const parHere = await p1.waitFor(`(()=>{const c=document.getElementById('par-chip');return !c.hidden && c.textContent==='⚠ 1' && /Another session in this APAD .*"second one"/.test(c.title)})()`, 8000);
    // a Claude Code session on this computer that this APAD did not start (Claude Code's own session list: this test's own process stands in)
    mkdirSync(join(cfgDir, "sessions"), { recursive: true });
    writeFileSync(join(cfgDir, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, cwd: proj, kind: "interactive", sessionId: "not-apad", startedAt: Date.now() - 3600e3, status: "busy" }));
    const parBoth = await p1.waitFor(`(()=>{const c=document.getElementById('par-chip');return c.textContent==='⚠ 2' && /did not start/.test(c.title)})()`, 12000);
    await shot(p1, "session-parallel");
    await p1.ev(`document.getElementById('par-chip').click(); 0`);
    const note = await p1.waitFor(`/Another session in this APAD/.test(document.getElementById('topnote').textContent) && /did not start/.test(document.getElementById('topnote').textContent) && [...document.querySelectorAll('#topnote button')].some(b=>b.textContent==='Open it')`, 5000);
    await p1.ev(`document.querySelector('#topnote button.quiet, #topnote button:last-child')?.click(); 0`);
    // the project's dialog says it before a third session starts
    await p1.ev(`[...document.querySelectorAll('#projects button.item')].find((e)=>e.querySelector('.nm')?.textContent==='demo').click(); 0`);
    const dlg = await p1.waitFor(`document.getElementById('launch').open && !document.getElementById('launch-others').hidden && document.querySelectorAll('#launch-others .warn-line').length===3 && !!document.querySelector('#launch-others button')`, 8000);
    await shot(p1, "launch-parallel");
    await p1.ev(`document.getElementById('launch').close(); 0`);
    check("parallel: a second session of this APAD in the project and a Claude Code session on this computer that APAD did not start → the chip ⚠ 2 says both (Open it for the first); the project's dialog lists both sessions of this APAD and the other one before another starts (D97)",
      parHere && parBoth && note && dlg, JSON.stringify({ parHere, parBoth, note, dlg, t: await p1.ev(`document.getElementById('par-chip').title`) }));
    rmSync(join(cfgDir, "sessions", `${process.pid}.json`), { force: true });
    await fetch(`${srv.base}/api/sessions/${second.id}`, { method: "DELETE", headers: { authorization: `Bearer ${srv.token}` } });
    const gone = await p1.waitFor(`document.getElementById('par-chip').hidden`, 12000);
    check("parallel: when the others end, the chip goes away (D97)", gone);
  }

  // ---- QA-02: server restart → the open tab shows interrupted (+ Resume when resumable) ----
  await p1.viewport(1280, 800); await Bun.sleep(400);
  // make the session resumable: a transcript for its preset claude session id
  const tdir = join(cfgDir, "projects", proj.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(tdir, { recursive: true }); writeFileSync(join(tdir, `${sess.claudeSessionId}.jsonl`), "{}\n");
  await stopServer(srv);
  await until(async () => (await p1.ev(`document.getElementById('term').classList.contains('stale')`)) === true, 4000);
  const down = await p1.ev(`document.getElementById('banner').innerText`);
  const offDots = await p1.waitFor(`document.body.classList.contains('offline') && [...document.querySelectorAll('#sessions .dot.live')].every(d=>getComputedStyle(d).backgroundColor!=='rgb(163, 230, 53)')`, 6000);
  check("server down: no green live dots in the rail", offDots);
  check("restart: while down the terminal is dimmed and says so", /APAD is not answering/.test(down ?? ""), String(down));
  srv = await startServer();
  const back = await until(async () => /interrupted/.test((await p1.ev(`document.getElementById('banner').innerText`)) ?? ""), 8000);
  const ban = await p1.ev(`document.getElementById('banner').innerText`);
  const resume = await p1.ev(`!!document.querySelector('#banner .banner-act')`);
  check("restart: tab shows interrupted + Resume, terminal stays dimmed", back && resume === true
    && (await p1.ev(`document.getElementById('term').classList.contains('stale')`)) === true,
    String(ban) + " " + JSON.stringify(((await (await fetch(`${srv.base}/api/sessions`, { headers: { authorization: `Bearer ${srv.token}` } })).json()) as any).sessions.map((x: any) => [x.state, x.canResume, x.claudeSessionId])));
  await shot(p1, "restart");

  // ---- QA-06: ~20 sessions never push the projects out of reach; accessible names ----
  const H = { authorization: `Bearer ${srv.token}`, "content-type": "application/json" };
  await Promise.all(Array.from({ length: 20 }, (_, i) => fetch(`${srv.base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ path: proj, label: `s${i}` }) })));
  await p1.waitFor(`/2[01]/.test(document.querySelector('#sessions li.more')?.textContent ?? '')`, 5000); // the folded list says how many there are
  const reach = await p1.ev(`(()=>{const r=document.querySelector('#projects li.proj').getBoundingClientRect();return r.bottom < innerHeight - 40})()`);
  check("rail: projects reachable with 21 sessions (collapsed list, one scroll container)", reach === true && (await p1.ev(`!!document.querySelector('#sessions li.more')`)) === true);
  const order1 = await p1.ev(`[...document.querySelectorAll('#projects li.proj .item')].map(b=>b.getAttribute('aria-label')).join(',')`);
  check("rail: project order stable when sessions start", order1 === order0, `${order0} → ${order1}`);
  check("rail: project button accessible name = project name", (await p1.ev(`document.querySelector('#projects li.proj .item').getAttribute('aria-label')`)) === "demo");
  await shot(p1, "many-sessions");

  // ---- M5: new project from the rail dialog → stamped + session opened ----
  await p1.click("#new-project"); await Bun.sleep(300);
  // QC-14: rules stated + checked as you type (trailing dot, slash), create disabled until valid
  await p1.ev(`(()=>{const n=document.getElementById('newproj-name'); n.value='trail.'; n.dispatchEvent(new Event('input'))})()`);
  const liveDot = await p1.ev(`document.getElementById('newproj-error').textContent.includes("must not end with '.'") && document.getElementById('newproj-create').disabled`);
  await p1.ev(`(()=>{const n=document.getElementById('newproj-name'); n.value='bad/name'; n.dispatchEvent(new Event('input'))})()`);
  const liveSlash = await p1.ev(`/no spaces or slashes/.test(document.getElementById('newproj-error').textContent) && document.getElementById('newproj-create').disabled && /letters, digits, dots, dashes or underscores/.test(document.getElementById('newproj').textContent)`);
  const npBad = liveDot === true && liveSlash === true && await p1.ev(`document.getElementById('newproj').open`);
  // D88: the folder it will be made in is said in full, with the name as typed
  await p1.ev(`(()=>{const n=document.getElementById('newproj-name'); n.value='ui-proj'; n.dispatchEvent(new Event('input'))})()`);
  const whereText = String(await p1.ev(`document.getElementById('newproj-where').textContent`) ?? "");
  check("new project: the dialog says the full folder the project will be made in (D88)", whereText.startsWith("It will be made in: ") && whereText.endsWith("ui-proj") && whereText.includes(join(proj, "..").replace(/[\\/]+$/, "").split(/[\\/]/).pop()!) && /[\\/]/.test(whereText), whereText);
  await p1.ev(`(()=>{const n=document.getElementById('newproj-name'); n.value='ui-proj'; n.dispatchEvent(new Event('input')); document.getElementById('newproj-form').requestSubmit()})()`);
  const npOk = await until(async () => /ui-proj/.test((await p1.ev(`document.getElementById('current').innerText`)) ?? ""), 6000);
  check("new project: rules shown + validated as you type (QC-14), creates + opens a session", npBad === true && npOk && existsSync(join(proj, "..", "ui-proj", "agent", "STATUS.md")));
  await shot(p1, "new-project");

  // ---- R15: Integrate a project… — a link checked as you type; a folder elsewhere is asked about first ----
  mkdirSync(join(tmp, "elsewhere", "theirs"), { recursive: true });
  await p1.click("#integrate-project"); await Bun.sleep(300);
  await p1.ev(`(()=>{document.getElementById('integ-src-github').click(); const n=document.getElementById('integ-link'); n.value='https://gitlab.com/a/b'; n.dispatchEvent(new Event('input'))})()`);
  const linkBad = await until(async () => /Only GitHub/.test((await p1.ev(`document.getElementById('integ-error').textContent`)) ?? ""), 4000);
  await p1.ev(`(()=>{const n=document.getElementById('integ-link'); n.value='https://github.com/octo/hello'; n.dispatchEvent(new Event('input'))})()`);
  const linkOk = await until(async () => /octo\/hello →/.test((await p1.ev(`document.getElementById('integ-dest').textContent`)) ?? ""), 4000);
  await p1.ev(`(()=>{document.getElementById('integ-src-local').click(); document.getElementById('integ-path').value=${JSON.stringify(join(tmp, "elsewhere", "theirs"))}; document.getElementById('integ-form').requestSubmit()})()`);
  const asked = await until(async () => (await p1.ev(`!document.getElementById('integ-ask').hidden && /is not in your project folders/.test(document.getElementById('integ-ask').textContent) && document.getElementById('integ-go').textContent.startsWith('Add the folder')`)) === true, 4000);
  check("integrate: dialog — a link is checked as you type, a folder outside the project folders is asked about before anything changes (R15)", linkBad && linkOk && asked && !existsSync(join(tmp, "elsewhere", "theirs", "agent")));
  await shot(p1, "integrate");
  await p1.ev(`document.getElementById('integ').close()`);

  // ---- M4: first launch (no config file) → helper opens by itself, with a visible skip ----
  // a usable fake Claude Code (answers --version/--help/auth status like the real one) → the helper auto-opens
  writeFileSync(join(tmp, "idle.sh"), `for a in "$@"; do [ "$a" = --version ] && { echo "2.1.325 (Claude Code)"; exit 0; }; done
case "$1" in --help) printf 'Options:\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt[-file]\\n  --allowedTools\\n  --disallowedTools\\nCommands:\\n  setup-token\\n  auth\\n'; exit 0;; auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;; esac
echo HELPER-STANDIN; exec cat > /dev/null
`);
  // ---- the home page without a project: one first action; the strip with the time into the window (D71, D72) ----
  {
    const none = join(tmp, "no projects yet"), cfgH = join(tmp, "cfg-first.md"); mkdirSync(none, { recursive: true });
    const conf = (command: string) => writeFileSync(cfgH, `## Projects\n- root: ${none}\n## Claude\n- command: ${command}\n- config_dir: ${cfgDir}\n`);
    conf(`bash ${join(tmp, "idle.sh")}`);
    const at = Date.now(), into = (text: string) => ({ into: { text, at } });
    const start = (name: string, w5: object, w7: object) => { const st = join(tmp, name); mkdirSync(st, { recursive: true });
      writeFileSync(join(st, "usage-account.json"), JSON.stringify({ at, from: "native", fiveHour: { pct: 34, resetsAt: at + 3.25 * 3600e3, ...w5 }, sevenDay: { pct: 62, resetsAt: at + 5.4 * 86400e3, ...w7 }, models: [{ name: "Fable", pct: 81, resetsAt: at + 1.1 * 86400e3 }], modelsAt: at }));
      return startTestServer({ config: cfgH, state: st, args: ["--port", "0"], env: { ...process.env, ...homeEnv, APAD_NO_FETCH: "1", APAD_NATIVE_USAGE: "off" } }); };
    const strip = (pg: Page) => pg.ev(`JSON.stringify({into:[...document.querySelectorAll('#u-account .m-into')].filter((e)=>e.getClientRects().length).map((e)=>e.textContent),labels:[...document.querySelectorAll('#u-account .meter')].map((e)=>e.getAttribute('aria-label')||''),
      wide:document.documentElement.scrollWidth>innerWidth||[...document.querySelectorAll('#usage *, #home *')].some((e)=>e.getClientRects().length&&e.getBoundingClientRect().right>innerWidth+1)})`).then((t: any) => JSON.parse(t));
    const one = await start("state-first", into("1h 45m of 5h"), into("day 2 of 7"));
    try {
      const p = await b.page(one.url);
      const up = await p.waitFor(`!document.getElementById('home-first').hidden && document.querySelectorAll('#u-account .meter').length === 3`, 10000);
      const home = JSON.parse(String(await p.ev(`JSON.stringify({main:[...document.querySelectorAll('#home button.primary')].filter((e)=>e.getClientRects().length).map((e)=>e.textContent),title:document.getElementById('home-title').textContent,rail:document.getElementById('projects').textContent})`)));
      const wide = await strip(p); await shot(p, "home-first-desktop");
      await p.viewport(390, 844, 2, true); await p.waitFor(`innerWidth === 390 && document.getElementById('rail').getBoundingClientRect().right <= 0`, 5000);
      await p.ev(`document.getElementById('u-more').click(); 0`); const phone = await strip(p); await shot(p, "home-first-phone"); await p.ev(`document.getElementById('u-more').click(); 0`);
      await p.ev(`document.getElementById('home-new').click(); 0`); const opens = await p.waitFor(`document.getElementById('newproj').open`, 5000);
      await p.ev(`document.getElementById('newproj').close(); document.getElementById('home-add').click(); 0`); const adds = await p.waitFor(`document.getElementById('integ').open`, 5000);
      check("home without a project: one first action, \"Create your first project\", opens New project; adding an existing one is the quieter way; the sidebar says \"projects folder\"",
        up && home.main.join() === "Create your first project" && home.title === "Start with your first project" && home.rail === "no projects yet in your projects folder" && opens && adds, JSON.stringify({ up, home, opens, adds }));
      const ok = (x: any) => x.into.join("|") === "1h 45m of 5h|day 2 of 7" && /34% used, time into the window: 1h 45m of 5h, resets /.test(x.labels[0]) && /time into the window: day 2 of 7, resets /.test(x.labels[1]) && !/time into/.test(x.labels[2]) && !x.wide;
      check("usage strip (D71): the time into the window as Claude Code said it, seen and in the meter's spoken name, nothing wider than the screen on desktop and at 390 px", ok(wide) && ok(phone), JSON.stringify({ wide, phone }));
      await p.close();
    } finally { one.proc.kill("SIGTERM"); await one.proc.exited; }
    conf(`bash ${prog}`); // not a working Claude Code
    const two = await start("state-first-old", {}, { into: { text: "day 2 of 7", at: at - 20 * 60e3 } });
    try {
      const p = await b.page(two.url);
      const up = await p.waitFor(`document.querySelectorAll('#u-account .meter').length === 3`, 10000), s = await strip(p);
      check("usage strip (D71): without that part (an older Claude Code), or once it is over 15 minutes old, the strip is as before", up && !s.into.length && /^5-hour window: 34% used, resets /.test(s.labels[0]) && /^This week, all models: 62% used, resets /.test(s.labels[1]), JSON.stringify(s));
      const below = `document.getElementById('home-title').getBoundingClientRect().top >= document.getElementById('getstarted').getBoundingClientRect().bottom`;
      const after = await p.waitFor(`!document.getElementById('getstarted').hidden && !document.getElementById('home-first').hidden && !document.querySelector('#home button.primary') && ${below}`, 10000);
      await shot(p, "home-first-no-claude");
      check("home without a project while Claude Code does not work: the Get started list comes first, the page starts below it and has no main button of its own", after, String(await p.ev(`document.getElementById('home').textContent`)));
      await p.close();
    } finally { two.proc.kill("SIGTERM"); await two.proc.exited; }
    // the names of closed sessions that can be resumed (two buttons each), measured
    const names = ["duplicates", "shopping list sorted by aisle and by shop", "MANY WIDE WORDS ".repeat(5).trim()], work = join(root, "demo");
    writeFileSync(cfgH, `## Projects\n- root: ${root}\n## Claude\n- command: bash ${join(tmp, "idle.sh")}\n- config_dir: ${cfgDir}\n`);
    const three = await start("state-names", {}, {});
    try {
      const call = (path: string, o: RequestInit = {}) => fetch(three.base + path, { ...o, headers: { authorization: `Bearer ${three.token}`, "content-type": "application/json" } }).then((r) => r.json() as any);
      for (const label of names) {
        const id = (await call("/api/sessions", { method: "POST", body: JSON.stringify({ path: work, label }) })).session.id, now = async () => (await call("/api/sessions")).sessions.find((x: any) => x.id === id);
        await call(`/api/sessions/${id}/kill`, { method: "POST" }); await until(async () => (await now())?.state === "ended");
        const dir = join(cfgDir, "projects", work.replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${(await now()).claudeSessionId}.jsonl`), "{}\n");
        await until(async () => (await now())?.canResume);
      }
      const p = await b.page(three.url), rows = `document.querySelectorAll('#home-sessions .home-row')`;
      await p.waitFor(`${rows}.length === 3 && [...${rows}].every((r) => r.querySelectorAll('button').length === 2)`);
      // cut: the box of the name, or a part of it, is smaller than its text; under: every button starts below the name
      const measure = () => p.ev(`JSON.stringify({wide:document.documentElement.scrollWidth>innerWidth||[...document.querySelectorAll('#home *')].some((e)=>e.getClientRects().length&&e.getBoundingClientRect().right>innerWidth+1),
        rows:[...${rows}].map((r)=>{const n=r.querySelector('.home-name'),t=n.querySelector('.hn-t')||n,s=n.querySelector('small'),b=[...r.querySelectorAll('button')],box=n.getBoundingClientRect(),g=document.createRange();g.selectNodeContents(t);
          return {name:t.textContent.trim(),title:n.title,spoken:r.getAttribute('aria-label'),cut:[n,t].some((e)=>getComputedStyle(e).display!=='inline'&&(e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1)),
            lines:Math.round(t.getBoundingClientRect().height/parseFloat(getComputedStyle(t).lineHeight)),state:s.getBoundingClientRect().right<=box.right+1&&s.getBoundingClientRect().width>0,
            under:b.every((x)=>x.getBoundingClientRect().top>=box.bottom),beside:b.every((x)=>x.getBoundingClientRect().left>=box.right),tall:Math.min(...b.map((x)=>x.getBoundingClientRect().height)),labels:b.map((x)=>x.textContent)}})})`).then((x: any) => JSON.parse(x));
      const desk = await measure(); await p.viewport(390, 844, 2, true); await p.waitFor(`innerWidth === 390 && document.getElementById('rail').getBoundingClientRect().right <= 0`);
      const m = await measure(), of = (n: string) => m.rows.find((r: any) => r.name.startsWith(n.slice(0, 10))) ?? {}; await shot(p, "home-names-phone");
      check("home on a phone: the name of a closed session that can be resumed is not cut at 10 and at 40 letters, its state beside it and both buttons under it, 44 px high; a longer one is cut after two lines, whole in the title and the spoken name; nothing wider than the screen; the desktop keeps one line",
        !m.wide && m.rows.length === 3 && names.slice(0, 2).every((n) => of(n).cut === false) && of(names[2]).cut === true && of(names[2]).lines === 2 && names.every((n) => [of(n).title, of(n).spoken].every((x) => x === `${n}, closed by you`))
        && m.rows.every((r: any) => r.state && r.under && r.tall >= 44 && r.labels.join() === "View last screen,Resume") && !desk.wide && desk.rows.every((r: any) => r.beside), JSON.stringify({ m, desk }));
      await p.close();
    } finally { three.proc.kill("SIGTERM"); await three.proc.exited; }
  }
  const startFl = (command: string, state: string) => startTestServer({ config: join(tmp, "absent.md"), state: join(tmp, state), args: ["--port", "0", "--command", command], env: { ...process.env, ...homeEnv } });
  // R12: no Claude Code at all → the Get started checklist, not the helper
  const ncS = await startFl(join(tmp, "no-such-claude"), "state-nc"); const nc = ncS.proc;
  try {
    const p4 = await b.page(ncS.url);
    const gs = await p4.waitFor(`!document.getElementById('getstarted').hidden && /^Install Claude Code/.test(document.getElementById('getstarted').textContent) && /not installed/.test(document.getElementById('getstarted').textContent) && [...document.querySelectorAll('#getstarted button')].some(b=>/Install Claude Code/.test(b.textContent))`, 10000);
    const noHelper = await p4.ev(`!/Settings helper/.test(document.getElementById('current').textContent)`);
    await shot(p4, "get-started");
    await p4.ev(`[...document.querySelectorAll('#getstarted button')].find(b=>/Install Claude Code/.test(b.textContent)).click(); 0`);
    const installConfirm = await p4.waitFor(`document.getElementById('task-confirm').open && document.getElementById('task-line').textContent.includes(${JSON.stringify(process.platform === 'win32' ? 'claude.ai/install.ps1' : 'claude.ai/install.sh')})`, 5000);
    check("no Claude Code: Get started checklist instead of the helper; Install shows the official installer command first (R12)", gs && noHelper === true && installConfirm, JSON.stringify([gs, noHelper, installConfirm, await p4.ev(`document.getElementById('getstarted').textContent.slice(0, 300) + ' | ' + document.getElementById('task-line').textContent`)]));
    await p4.close();
  } finally { nc.kill("SIGTERM"); await Promise.race([nc.exited, Bun.sleep(6000)]); }
  // D60: the launcher moved an old folder's files into PERSONAL/ → the portal says so once, until OK
  {
    const md = join(tmp, "mig"), mcfg = join(tmp, "cfg-mig.md"); mkdirSync(join(md, "state"), { recursive: true });
    writeFileSync(mcfg, `## Projects\n- root: ${root}\n## Claude\n- command: bash ${join(tmp, "idle.sh")}\n`);
    writeFileSync(join(md, "migration.json"), JSON.stringify({ at: new Date().toISOString(), moved: ["state", "settings"], aside: ["settings"], strays: 2, pending: [], backups: "PERSONAL/backups/261115-120000", seen: false }));
    const mpS = await startTestServer({ config: mcfg, state: join(md, "state"), args: ["--port", "0"], env: { ...process.env, ...homeEnv, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_PLAYBOOK_DIR: fakePb } });
    const mp = mpS.proc;
    try {
      const pm = await b.page(mpS.url);
      const shown = await pm.waitFor(`!document.getElementById('topnote').hidden && /one folder named PERSONAL/.test(document.getElementById('topnote').textContent) && /Two different copies of your settings/.test(document.getElementById('topnote').textContent) && /2 loose copies of your settings/.test(document.getElementById('topnote').textContent)`, 10000);
      await shot(pm, "migration-notice");
      await pm.ev(`[...document.querySelectorAll('#topnote button')].find(b=>b.textContent==='OK').click(); 0`);
      const gone = await pm.waitFor(`document.getElementById('topnote').hidden || !/one folder named PERSONAL/.test(document.getElementById('topnote').textContent)`, 5000);
      await Bun.sleep(300);
      const seen = JSON.parse(readFileSync(join(md, "migration.json"), "utf8")).seen === true;
      // D95: then, once, what Remote Control by default means; OK hides it for good (also after a reload)
      const rcShown = await pm.waitFor(`!document.getElementById('topnote').hidden && /sessions now start with Remote Control/.test(document.getElementById('topnote').textContent) && /stays on this computer/.test(document.getElementById('topnote').textContent)`, 5000);
      await shot(pm, "remote-control-notice");
      await pm.ev(`[...document.querySelectorAll('#topnote button')].find(b=>b.textContent==='OK').click(); 0`);
      const rcGone = await pm.waitFor(`document.getElementById('topnote').hidden`, 5000);
      await pm.ev(`location.reload(); 0`); await Bun.sleep(1500);
      const rcStays = (await pm.waitFor(`!document.body.classList.contains('locked')`, 5000)) && (await pm.ev(`document.getElementById('topnote').hidden || !/Remote Control/.test(document.getElementById('topnote').textContent)`)) === true;
      const rcSeenFile = (await import("node:fs")).readdirSync(md, { recursive: true }).map(String).some((f) => f.endsWith("remote-control-notice-seen"));
      check("remote control notice: said once after the update (what it means, that the page stays on this computer, where to turn it off); OK hides it for good (D95)", rcShown && rcGone && rcStays && rcSeenFile, JSON.stringify([rcShown, rcGone, rcStays, rcSeenFile]));
      // the notice's other button, "Turn it off…", marks it seen too and opens Settings at the row
      const fsx = await import("node:fs"), seenAt = fsx.readdirSync(md, { recursive: true }).map(String).find((f) => f.endsWith("remote-control-notice-seen"))!;
      fsx.rmSync(join(md, seenAt)); await pm.ev(`location.reload(); 0`);
      const again = await pm.waitFor(`/sessions now start with Remote Control/.test(document.getElementById('topnote').textContent)`, 8000);
      await pm.ev(`[...document.querySelectorAll('#topnote button')].find(b=>/Turn it off/.test(b.textContent)).click(); 0`);
      const toSettings = await pm.waitFor(`document.getElementById('menu').open && !!document.getElementById('set-remote_control') && document.getElementById('topnote').hidden`, 8000);
      check("remote control notice: \"Turn it off…\" hides it for good too and opens Settings with the Remote Control row", again && toSettings && fsx.existsSync(join(md, seenAt)), JSON.stringify([again, toSettings]));
      await pm.ev(`document.getElementById('menu').close(); 0`);
      check("D60 migration notice: the portal says once what moved into PERSONAL (and what was kept aside); OK hides it for good", shown && gone && seen, JSON.stringify([shown, gone, seen, await pm.ev(`document.getElementById('topnote').textContent.slice(0, 300)`)]));
      await pm.close();
    } finally { mp.kill("SIGTERM"); await Promise.race([mp.exited, Bun.sleep(6000)]); }
  }
  // R12: an old Claude Code (no --settings / --session-id) that also stops right away on launch
  writeFileSync(join(tmp, "old.sh"), readFileSync(join(tmp, "idle.sh"), "utf8").replace("\\n  --settings\\n  --session-id", "").replace("echo HELPER-STANDIN; exec cat > /dev/null", "echo 'Error: this Claude Code cannot start'; exit 1"));
  mkdirSync(join(fakeHome, "Projects", "demo2"), { recursive: true });
  const ocS = await startFl(`bash ${join(tmp, "old.sh")}`, "state-old"); const oc = ocS.proc;
  try {
    const u5 = ocS.url;
    if (!u5) { oc.kill(); throw new Error(`the server for the old-Claude-Code checks did not start: ${(await new Response(oc.stderr).text()).slice(-400)}`); }
    const p5 = await b.page(u5);
    const reduced = await p5.waitFor(`!document.getElementById('getstarted').hidden && /^Claude Code works in part/.test(document.getElementById('getstarted').textContent) && /usage strip/.test(document.getElementById('getstarted').textContent) && /Plan usage unavailable/.test(document.getElementById('u-account').textContent)`, 10000);
    await shot(p5, "reduced");
    const tok5 = decodeURIComponent(u5.match(/token=([^&]+)/)![1]); const base5 = u5.split("/?")[0];
    const ss5 = await (await fetch(`${base5}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${tok5}`, "content-type": "application/json" }, body: JSON.stringify({ path: join(fakeHome, "Projects", "demo2") }) })).json() as any;
    await p5.waitFor(`document.querySelector('#sessions li.sess .item')`, 5000);
    await p5.ev(`document.querySelector('#sessions li.sess .item').click(); 0`);
    const quick = await p5.waitFor(`/stopped right away/.test(document.getElementById('banner').textContent) && /Retry without APAD/.test(document.getElementById('banner').textContent)`, 8000);
    check("old Claude Code: reduced-mode notice + usage strip says why; a session that stops right away offers a retry without APAD's extras (R12)", reduced && quick && !!ss5.session, String(await p5.ev(`document.getElementById('banner').textContent`)));
    await p5.close();
  } finally { oc.kill("SIGTERM"); await Promise.race([oc.exited, Bun.sleep(6000)]); }
  // QG-16: with a session running, the folded Get started takes no terminal rows (a chip in the top strip)
  writeFileSync(join(tmp, "old-idle.sh"), readFileSync(join(tmp, "idle.sh"), "utf8").replace("\\n  --settings\\n  --session-id", ""));
  const oiS = await startFl(`bash ${join(tmp, "old-idle.sh")}`, "state-old-idle"); const oi = oiS.proc;
  try {
    const u6 = oiS.url;
    if (!u6) { oi.kill(); throw new Error(`the server for the folded Get started check did not start: ${(await new Response(oi.stderr).text()).slice(-400)}`); }
    const p6 = await b.page(u6);
    await p6.waitFor(`document.body && !document.body.classList.contains('locked')`, 10000);
    const tok6 = decodeURIComponent(u6.match(/token=([^&]+)/)![1]), base6 = u6.split("/?")[0];
    await fetch(`${base6}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${tok6}`, "content-type": "application/json" }, body: JSON.stringify({ path: join(fakeHome, "Projects", "demo2") }) });
    await p6.waitFor(`document.querySelector('#sessions li.sess .item')`, 5000);
    await p6.ev(`document.querySelector('#sessions li.sess .item').click(); 0`);
    const folded = await p6.waitFor(`(()=>{const t=document.getElementById('term').getBoundingClientRect(), g=document.getElementById('getstarted'), c=document.getElementById('gs-chip');
      const over=(e)=>{if(!e||e.hidden||!e.offsetParent)return false;const r=e.getBoundingClientRect();return r.width>0&&r.left<t.right&&r.right>t.left&&r.top<t.bottom&&r.bottom>t.top;};
      const bf=window.apad.term.buffer.active;let tx='';for(let i=0;i<bf.length;i++){const l=bf.getLine(i);tx+=l?l.translateToString(true):'';}
      return /HELPER-STANDIN/.test(tx) && !!c && !c.hidden && /^Claude Code works in part/.test(c.textContent) && !over(g) && !over(c);})()`, 10000);
    await shot(p6, "getstarted-folded");
    await p6.ev(`document.getElementById('gs-chip').click(); 0`);
    const reopened = await p6.waitFor(`!document.getElementById('getstarted').hidden && /usage strip/.test(document.getElementById('getstarted').textContent)`, 4000);
    check("Get started over a running session: folded into the top strip, no terminal rows covered; one click shows the list (QG-16)", folded && reopened, String(await p6.ev(`JSON.stringify([document.getElementById('getstarted').getBoundingClientRect(), document.getElementById('term').getBoundingClientRect(), document.getElementById('gs-chip') && document.getElementById('gs-chip').outerHTML])`)));
    await p6.close();
  } finally { oi.kill("SIGTERM"); await Promise.race([oi.exited, Bun.sleep(6000)]); }
  const flS = await startFl(`bash ${join(tmp, "idle.sh")}`, "state-fl"); const fl = flS.proc;
  try {
    const flUrl = flS.url;
    const p3 = await b.page(flUrl);
    const opened = await p3.waitFor(`/Settings helper/.test(document.getElementById('current').innerText) && !document.getElementById('topnote').hidden`, 10000);
    const note = await p3.ev(`document.getElementById('topnote').innerText`);
    await shot(p3, "first-launch");
    await p3.ev(`[...document.querySelectorAll('#topnote button')].find(b=>/Skip/.test(b.textContent)).click(); 0`);
    const skipped = await p3.waitFor(`document.getElementById('topnote').textContent.includes('Using defaults') && document.getElementById('topnote').textContent.includes('Settings helper')`, 4000);
    check("first launch: helper opens automatically, explains the trust dialog, skip says which defaults", opened && /First launch/.test(note ?? "") && /trust/.test(note ?? "") && skipped, String(note));
    await p3.close();
  } finally { fl.kill("SIGTERM"); await Promise.race([fl.exited, Bun.sleep(6000)]); }

  // ---- R10: APAD menu — health with fixes, task session, machine integration toggle, stop ----
  await p1.viewport(1280, 800); await Bun.sleep(300);
  await p1.click("#apad-menu");
  // the test program is not a working Claude Code → the claude line carries a (re)install fix
  const healthOk = await p1.waitFor(`document.querySelectorAll('#health li, #health-ok li').length > 3 && [...document.querySelectorAll('#health li')].some(l => l.dataset.check === 'claude' && l.querySelector('button.fix'))`, process.platform === "win32" ? 45000 : 15000); // Windows Health runs PowerShell checks (drive type, ACL)
  await shot(p1, "menu-health");
  // every Health row shows its name and what was found (a row with only its fix button says nothing)
  const hRows = JSON.parse(String(await p1.ev(`JSON.stringify([...document.querySelectorAll('#health li, #health-opt li, #health-ok li')].map((l)=>({ c: l.dataset.check, b: (l.querySelector('b')||{}).textContent||'', d: (l.querySelector('.h-d')||{}).textContent||'' })))`))) as { c: string; b: string; d: string }[];
  const hBad = hRows.filter((r) => r.b.trim().length < 3 || !r.d.trim());
  check("Health: every row shows its name and its detail text", hRows.length > 3 && hBad.length === 0, JSON.stringify(hBad.slice(0, 4)));
  // D79: Health → Advanced names the runtime's versions (what runs, what the folder carries)
  const rtLine = await p1.ev(`(() => { const e = document.getElementById('health-rt'); return e.hidden ? '' : e.textContent; })()`) as string;
  check("Health → Advanced (D79): the runtime's versions are shown — the one running and what the folder carries", rtLine.includes(`version ${Bun.version} is running`) && /This folder carries/.test(rtLine) && !/[\\/]runtime[\\/]|\.json|undefined|null/.test(rtLine), rtLine);
  // git identity form from the Health list (fake playbook repo is not a repo here → use the form on any "git id" line if present)
  // the login line's Fix opens the confirm with the exact sign-in command (not run here)
  await p1.ev(`[...document.querySelectorAll('#health li')].find(l=>l.dataset.check === 'claude').querySelector('button.fix').click(); 0`);
  const formShown = await p1.ev(`document.getElementById('task-confirm').open && document.getElementById('task-line').textContent.includes(${JSON.stringify(process.platform === 'win32' ? 'claude.ai/install.ps1' : 'claude.ai/install.sh')})`);
  await p1.click("#task-cancel");
  // a task: confirm shows the exact command, Run opens it as a visible session
  await p1.ev(`document.querySelector('#menu [data-task="doctor"]').click(); 0`);
  const confirmLine = await p1.ev(`document.getElementById('task-line').textContent`);
  await p1.click("#task-run");
  const taskSeen = await p1.waitFor(`/Health check/.test(document.getElementById('current').textContent) && [...document.querySelectorAll('#sessions li.sess')].some(l=>/Health check/.test(l.textContent))`, 5000);
  // the task ran to its verdict: doctor exits 1 here (the test program is not a working Claude Code) — read from the API, not the screen
  const doctorTask = async () => (((await (await fetch(`${srv.base}/api/sessions`, { headers: { authorization: `Bearer ${srv.token}` } })).json()) as any).sessions as any[]).find((x) => x.taskId === "doctor");
  const taskOut = await until(async () => (await doctorTask())?.exitCode === 1, process.platform === "win32" ? 40000 : 15000);
  const healthText = healthOk ? "" : String(await p1.ev(`document.getElementById('health').innerText`)).slice(0, 400);
  check("APAD menu: health list with Fix buttons (the install fix shows its exact command), task confirm shows the exact command, runs as a visible session", healthOk && formShown === true && /cli\.ts doctor$/.test(confirmLine ?? "") && taskSeen && taskOut, JSON.stringify({ healthOk, formShown, confirmLine, taskSeen, taskOut, task: taskOut ? undefined : await doctorTask().then((t) => t && [t.state, t.exitCode, t.endReason]), healthText }));
  // D76: the menu is one page per goal; no page shows a command line or a full path (only under "Show details");
  // a task's confirmation is a focused modal of its own; on a phone the list comes first, a page has Back
  await p1.click("#apad-menu");
  await p1.waitFor(`document.getElementById('menu').open && !/Checking/.test(document.getElementById('health-sum').textContent)`, process.platform === "win32" ? 45000 : 15000);
  const menuPages = JSON.parse(String(await p1.ev(`(async()=>{const o={};for(const b of document.querySelectorAll('#menu .m-go:not([hidden])')){b.click();await new Promise(r=>setTimeout(r,120));o[b.dataset.page]={text:document.querySelector('#menu .m-pages').innerText,shown:[...document.querySelectorAll('#menu .m-page')].filter(x=>!x.hidden).map(x=>x.dataset.page)};}return JSON.stringify(o)})()`)));
  const leaky = Object.entries(menuPages).filter(([, v]: any) => /cli\.ts|runtime[\\/]bun|(^|[\s(])(\/(home|tmp|Users|root)\/|[A-Z]:\\)/m.test(v.text)).map(([k]) => k);
  const oneEach = Object.entries(menuPages).every(([k, v]: any) => v.shown.length === 1 && v.shown[0] === k);
  await p1.ev(`document.querySelector('#menu .m-go[data-page="playbook"]').click(); document.querySelector('#playbook-sec [data-task="playbook-status"]').click(); 0`);
  const modal = await p1.waitFor(`document.getElementById('task-confirm').open && !document.getElementById('task-confirm').querySelector('details').open && document.activeElement && document.activeElement.id === 'task-run' && document.getElementById('task-run').textContent === 'Show the report'`, 4000);
  const detailsHide = await p1.ev(`!document.getElementById('task-confirm').innerText.includes('cli.ts')`);
  await p1.click("#task-cancel");
  // D77: no system choice anywhere and no Claude Code bundling; the share page says how to move APAD yourself in one line
  const d77 = await p1.ev(`(()=>{const m=document.getElementById('menu');const t=m.textContent;return !m.querySelector('input[type=radio][name=copy-os], input[name=copy-kind], #copy-claude, #copy-bun') && !/What does the other computer run|Bring Claude Code|Put Claude Code in this folder|start on Windows too|start on Linux too/.test(t) && /To move APAD with your settings, just copy the folder\./.test(document.getElementById('copy-sec').textContent) && /Share APAD without my data/.test(document.getElementById('copy-sec').textContent) && !!document.querySelector('#secrets-sec #token-new')})()`);
  await p1.viewport(390, 844, 2, true); await Bun.sleep(300);
  await p1.ev(`document.getElementById('menu').close(); document.getElementById('apad-menu').click(); 0`); await Bun.sleep(300);
  const phoneList = await p1.ev(`getComputedStyle(document.querySelector('#menu .m-nav')).display !== 'none' && getComputedStyle(document.querySelector('#menu .m-pages')).display === 'none'`);
  await p1.ev(`document.querySelector('#menu .m-go[data-page="update"]').click(); 0`); await Bun.sleep(200);
  const phonePage = await p1.ev(`getComputedStyle(document.querySelector('#menu .m-nav')).display === 'none' && getComputedStyle(document.getElementById('menu-back')).display !== 'none' && !document.getElementById('update-sec').hidden`);
  await p1.ev(`document.getElementById('menu').close(); 0`); await p1.viewport(1280, 800); await Bun.sleep(300);
  check("APAD menu (D76, D77): one page per goal; no system choice or Claude Code bundling; no command line or full path on any page; a task asks in a focused modal (command only under Show details); phone: list first, then the page with Back",
    leaky.length === 0 && oneEach && modal && detailsHide === true && d77 === true && phoneList === true && phonePage === true, JSON.stringify({ leaky, oneEach, modal, d77, detailsHide, phoneList, phonePage, sample: leaky.length ? (menuPages as any)[leaky[0]].text.slice(0, 300) : "" }));
  // machine integration toggle → only the redirected home is touched
  await p1.click("#apad-menu");
  await p1.waitFor(`document.getElementById('int-kind').textContent.length > 0`, 5000);
  await p1.ev(`(()=>{const c=document.getElementById('int-autostart'); c.checked=true; c.dispatchEvent(new Event('change'))})()`);
  const WINU = process.platform === "win32"; // Windows: a Startup-folder shortcut instead of a systemd user service
  const unitDir = WINU ? join(fakeHome, "AppData", "Roaming", "Microsoft", "Windows", "Start Menu", "Programs", "Startup") : join(fakeHome, ".config", "systemd", "user");
  const enabled = await until(() => existsSync(unitDir) && require("node:fs").readdirSync(unitDir).some((n: string) => n.toLowerCase().startsWith("apad-")), WINU ? 20000 : 4000);
  await p1.ev(`(()=>{const c=document.getElementById('int-autostart'); c.checked=false; c.dispatchEvent(new Event('change'))})()`);
  const removed = await until(() => !existsSync(unitDir) || !require("node:fs").readdirSync(unitDir).some((n: string) => n.toLowerCase().startsWith("apad-")), WINU ? 20000 : 4000);
  const sl = existsSync(shimLog) ? readFileSync(shimLog, "utf8") : "";
  check("APAD menu: start-with-this-computer toggle installs + removes a user service (redirected home, shimmed systemctl)", enabled && removed && (WINU || (/--user enable apad-/.test(sl) && /--user disable apad-/.test(sl))), sl.slice(-200));
  { // D125 Port requests on this device: hidden on this stand-in computer; staged answers for Android's Linux terminal's
    const PF = await import("../server/portfilter"), J = JSON.stringify, N = "Port requests on this device (D125)";
    const hidden = await p1.ev(`document.getElementById('pf-box').hidden`);
    // __pfDrop: answers to lose; __pfLose: presses to lose; __pfInfo: what /api/info says of this machine
    const stub = `(()=>{const f=window.__pfFetch=window.fetch;window.__pf=window.__pf||${J({ state: "off", ports: [7717], sentence: PF.SENTENCE.off })};window.__pfSent=[];window.__pfDrop=window.__pfDrop||0;window.__pfLose=0;window.__pfErr=0;window.__pfHold=0;window.__pfGo=()=>{}; // __pfHold: answers wait for __pfGo()
      const cut=()=>Promise.reject(new TypeError('Failed to fetch'));
      window.fetch=async(u,o)=>{if(String(u)!=='/api/port-filter')return f(u,o);const asked=JSON.stringify(window.__pf);if(o&&o.method==='POST'){window.__pfSent.push(o.body);if(window.__pfLose){window.__pfLose--;return cut()}if(window.__pfErr){window.__pfErr--;return new Response(JSON.stringify({error:'The last change is still being made; try again in a few seconds.'}),{status:409})}}else{if(window.__pfHold)await new Promise((r)=>{window.__pfGo=r});if(window.__pfDrop){window.__pfDrop--;return cut()}}
        return new Response(asked,{status:200,headers:{'content-type':'application/json'}})};return 1})()`;
    await p1.ev(stub);
    const stage = (state: keyof typeof PF.SENTENCE, more: object = {}) => p1.ev(`window.__pf=${J({ state, ports: [7717], sentence: PF.SENTENCE[state], ...more })}; 1`);
    const open = async () => { await p1.ev(`(()=>{const m=document.getElementById('menu');if(m.open)m.close();document.getElementById('apad-menu').click();document.querySelector('#menu .m-go[data-page=computer]').click();return 1})()`); };
    const card = async () => JSON.parse(String(await p1.ev(`(()=>{const g=(i)=>document.getElementById(i),seen=(i)=>!!g(i).getClientRects().length,b=g('pf-go'),x=g('pf-box');return JSON.stringify({shown:seen('pf-box'),badge:g('pf-badge').textContent,text:g('pf-state').textContent,title:x.querySelector('h4').firstChild.textContent.trim(),bold:(g('pf-state').querySelector('b')||{textContent:''}).textContent,result:seen('pf-result')?g('pf-result').textContent:'',button:seen('pf-go')?b.textContent:'',primary:b.className==='primary',off:b.disabled,cut:seen('pf-cut'),all:x.innerText})})()`)));
    const says = (t: string, ms = 6000) => p1.waitFor(`document.getElementById('pf-state').textContent===${J(t)}`, ms), results = (t: string, ms = 6000) => p1.waitFor(`document.getElementById('pf-result').getClientRects().length>0&&document.getElementById('pf-result').textContent===${J(t)}`, ms);
    // state -> the word beside the title, the button ("" = none), the main one or not, whether a press cuts the page
    const want = { off: ["Off", "Stop the questions", true, true], on: ["On", "Allow the questions again", false, true], waiting: ["Almost on", "Cancel", false, false], "needs-admin": ["Not possible here", "", null, false], ineffective: ["Off", "Try again", false, true], stuck: ["Needs attention", "Try again", true, true], differs: ["Needs attention", "Switch to this APAD", true, true] } as const, wrong: unknown[] = [];
    for (const [state, [badge, label, main, cut]] of Object.entries(want) as [keyof typeof want, readonly [string, string, boolean | null, boolean]][]) { await stage(state); await open(); await says(PF.SENTENCE[state]); const c = await card(), plain = c.all.replaceAll(PF.ANDROID_ASKS, "");
      if (!c.shown || c.title !== "Stop Android's questions" || !c.text.startsWith(c.bold) || (state === "off" ? c.bold !== "" : c.bold !== c.text && !c.bold.endsWith(".")) || c.badge !== badge || c.text !== PF.SENTENCE[state] || c.button !== label || (label && (c.off || c.primary !== main)) || c.cut !== cut || c.all.includes(PF.ANDROID_ASKS) !== (state === "off") || /\d{4}|systemd|sudo|service|wrapper|\bports?\b/i.test(plain)) wrong.push({ state, c }); await shot(p1, `port-requests-${state}`); }
    check(`${N}: no card on another machine; each state comes first, with its word, and the one button that fits it (none where a press cannot work); a press that cuts the page is announced; Android's question in its own words where it can be switched off and nowhere else, no other developer's word`, hidden === true && !wrong.length, J({ hidden, wrong }));
    await stage("off"); await open(); await says(PF.SENTENCE.off);
    await stage("working"); await p1.click("#pf-go"); await says(PF.SENTENCE.working); const busy = await card();
    await p1.ev(`window.__pfDrop=2; 1`); await stage("on"); const done = await results("Done: the questions have stopped.", 8000), on = await card();
    await stage("off"); await p1.click("#pf-go"); const undone = await results("Done: everything is as it was before."); const sent = await p1.ev(`window.__pfSent.join(' ')+' '+window.__pfDrop`);
    check(`${N}: the button switches it on and off; while it works there is no button, and the page finds the end by itself although its connection was cut meanwhile, and says the result`, !busy.button && done === true && undone === true && on.text === PF.SENTENCE.on && sent === '{"on":true} {"on":false} 0', J({ busy, on, done, undone, sent }));
    await stage("stuck"); await open(); await says(PF.SENTENCE.stuck); await stage("off"); await p1.click("#pf-go"); await results("Done: everything is as it was before."); const retry = await p1.ev(`window.__pfSent.at(-1)`);
    check(`${N}: "Try again" after a failed undo asks for the undo, not for the switch`, retry === '{"on":false}', String(retry));
    // the press itself is cut off, or refused
    const raw = async () => /Failed to fetch|abort|TypeError/i.test((await card()).all);
    await p1.ev(`window.__pfLose=1;window.__pfDrop=1; 1`); await p1.click("#pf-go"); const cutSaid = await p1.waitFor(`/^This page lost its connection before APAD answered/.test(document.getElementById('pf-state').textContent)`, 4000), raw1 = await raw(); const nothing = await results("Nothing has changed. Press the button again."), again = await card();
    await p1.ev(`window.__pfErr=1; 1`); await p1.click("#pf-go"); const refused = await results("The last change is still being made; try again in a few seconds."), back = await card();
    // refused while it waits: what is at work then ends, and the card finds it by itself (the looks come after at most 3 s)
    await stage("waiting"); await open(); await says(PF.SENTENCE.waiting); await p1.ev(`window.__pfErr=1; 1`); await p1.click("#pf-go"); const refused2 = await results("The last change is still being made; try again in a few seconds."); await stage("on"); const found = await says(PF.SENTENCE.on, 8000), after = await card();
    check(`${N}: a press refused while it waits does not end the asking: the card turns to on by itself, and the refusal's words go`, refused2 === true && found === true && after.badge === "On" && after.result === "", J({ refused2, found, after })); await stage("off"); await open(); await says(PF.SENTENCE.off);
    check(`${N}: a press whose answer is cut off never shows the browser's own error: the card asks on and says that nothing has changed; a refusal is said in APAD's words; the button works again after both`, cutSaid === true && !raw1 && nothing === true && again.button === "Stop the questions" && !again.off && refused === true && !back.off, J({ cutSaid, raw1, nothing, again, refused, back }));
    // the connection is down while the card is open
    await p1.ev(`window.__pfDrop=1; 1`); await open(); const off = await p1.waitFor(`/^APAD is not answering/.test(document.getElementById('pf-state').textContent)`, 4000), o = await card(); const live = await says(PF.SENTENCE.off, 8000);
    check(`${N}: with APAD out of reach the card says so, offers no button and finds the way back by itself`, off === true && o.badge === "Not connected" && !o.button && live === true, J({ off, o, live }));
    // the 10 s between two looks is cut short here; two answers in a row fail (the connection is down for a moment)
    await p1.ev(`(()=>{const t=window.__pfTimeout=window.setTimeout;window.setTimeout=(f,ms,...a)=>t(f,ms===10000||ms===3000?150:ms,...a);return 1})()`);
    await stage("waiting"); await open(); await says(PF.SENTENCE.waiting); await p1.ev(`window.__pfDrop=2; 1`); await p1.waitFor(`window.__pfDrop===0`, 4000);
    await stage("on"); const went = await says(PF.SENTENCE.on, 4000), left = await p1.ev(`window.__pfDrop`); await p1.ev(`window.setTimeout=window.__pfTimeout; 1`);
    await stage("waiting", { cut: true }); await open(); await p1.waitFor(`document.getElementById('pf-go').textContent==='Allow the questions again'`, 4000); const live1 = await card();
    check(`${N}: waiting while an earlier filter is in effect: the press is named as what it does, and announced as cutting the page`, live1.button === "Allow the questions again" && live1.cut === true, J(live1));
    // the time without a connection counts, as this page saw it: not the time since the press, nor the time a phone slept
    // (the 10 s and 1 s between two looks are cut short from before the press on, so the first look after the wait is one of them; how many answers were lost says where the page is)
    const GONE = "This page has had no connection for over a minute.", UNDER = "The switch is under way: this page has lost its connection for about 10 seconds and comes back by itself. The result then shows here."; await stage("off"); await open(); await says(PF.SENTENCE.off);
    await p1.ev(`(()=>{const t=window.__pfT2=window.setTimeout;window.setTimeout=(f,ms,...a)=>t(f,ms===10000||ms===1000?150:ms,...a);return 1})()`); await stage("waiting"); await p1.click("#pf-go"); await says(PF.SENTENCE.waiting);
    await p1.ev(`(()=>{const n=window.__pfNow=Date.now;window.__pfSkip=300000;window.__pfTick=0;Date.now=()=>n.call(Date)+window.__pfSkip;const l=window.__pfTexts=[],e=document.getElementById('pf-state');window.__pfObs=new MutationObserver(()=>{if(l.at(-1)!==e.textContent)l.push(e.textContent)});window.__pfObs.observe(e,{childList:true,characterData:true,subtree:true});window.__pfDrop=1e6;return 1})()`);
    await p1.waitFor(`window.__pfDrop<=1e6-2`, 6000); const early = (await card()).text; const lost = Number(await p1.ev(`window.__pfSkip+=600000; window.__pfDrop`)); await p1.waitFor(`window.__pfDrop<=${lost - 2}`, 6000); const slept = (await card()).text;
    await p1.ev(`window.__pfTick=setInterval(()=>{window.__pfSkip+=7000},150); 1`); const gone1 = await says(GONE, 15000), g1 = await card(), list = await p1.ev(`[...document.querySelectorAll('#pf-steps li')].map((x)=>x.textContent).join(' | ')`);
    await stage("on"); await p1.ev(`clearInterval(window.__pfTick);window.__pfDrop=0;Date.now=window.__pfNow;window.setTimeout=window.__pfT2; 1`); const home = await results("Done: the questions have stopped.", 8000), all = JSON.parse(String(await p1.ev(`window.__pfObs.disconnect();JSON.stringify(window.__pfTexts)`))).filter((t: string, i: number) => i || t !== PF.SENTENCE.waiting);
    check(`${N}: the announced cut after a long wait is shown as that; "reload, close the Terminal" comes only after a minute without a connection, in steps, and goes once it is back`, /^The switch is under way/.test(early) && /^The switch is under way/.test(slept) && gone1 === true && g1.badge === "Not connected" && /^Reload this page\. \| If it does not load: close Android's Terminal .*ends APAD and every session/.test(String(list)) && home === true && J(all) === J([UNDER, GONE, PF.SENTENCE.on]), J({ early, slept, gone1, g1, list, home, all }));
    // an answer asked for before the press comes after it
    await stage("off"); await open(); await says(PF.SENTENCE.off); await p1.ev(`window.__pfGo=null;window.__pfHold=1; 1`); await open(); await p1.waitFor(`!!window.__pfGo`, 4000); await p1.ev(`window.__pfHold=0; 1`); await stage("working"); await p1.click("#pf-go"); await says(PF.SENTENCE.working);
    await p1.ev(`window.__pfGo(); 1`); await Bun.sleep(300); const late = await card(); await stage("on"); const fine = await results("Done: the questions have stopped.", 8000);
    check(`${N}: an answer asked for before the press is never taken as its result`, late.badge === "Switching" && late.result === "" && fine === true, J({ late, fine }));
    await stage("stuck", { steps: PF.STUCK_STEPS }); await open(); await says(PF.SENTENCE.stuck); const steps = JSON.parse(String(await p1.ev(`JSON.stringify({steps:[...document.querySelectorAll('#pf-steps li')].map((x)=>[x.textContent,getComputedStyle(x).display]),bold:document.querySelectorAll('#pf-state b').length})`)));
    await stage("on"); await open(); await says(PF.SENTENCE.on); const noSteps = await p1.ev(`document.getElementById('pf-steps').hidden`);
    check(`${N}: a failed undo is one bold sentence and numbered steps, and no state after it keeps them`, J(steps) === J({ steps: PF.STUCK_STEPS.map((x) => [x, "list-item"]), bold: 1 }) && noSteps === true, J({ steps, noSteps }));
    check(`${N}: while it waits for another program, an answer that fails does not end the asking: the card still turns to on by itself`, went === true && left === 0, J({ went, left }));
    const lo = PF.leftOut([8032], 1); await stage("on", lo); await open(); const said = await p1.waitFor(`(()=>{const n=document.getElementById('pf-note'),m=document.getElementById('pf-more');return !!n.getClientRects().length&&n.textContent===${J(lo.note)}&&!!m.getClientRects().length&&!m.open&&document.getElementById('pf-detail').textContent===${J(lo.detail)}})()`, 4000);
    await stage("on"); await open(); const quiet = await p1.waitFor(`document.getElementById('pf-note').hidden&&document.getElementById('pf-more').hidden`, 4000);
    check(`${N}: what was left out of a record someone changed is said in the card, which ones behind "Which ones", and goes with it`, said === true && quiet === true, J({ said, quiet }));
    await stage("unavailable"); await open(); const gone = await p1.waitFor(`document.getElementById('pf-box').hidden`, 4000);
    check(`${N}: the card goes when the answer is that it is not needed here`, gone === true, String(gone));
    // the page is loaded again after a press: a page of its own, whose answers are staged before its program runs
    await p1.ev(`window.fetch=window.__pfFetch;document.getElementById('menu').close(); 1`);
    const infoStub = `(()=>{const f=window.fetch;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u)!=='/api/info')return r;const j=await r.json();j.portQuestions=true;return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`;
    const loads: string[] = []; const reload = async (press: object | null, hold = 0) => { const q = await b.page(String(await p1.ev(`location.origin`)) + "/", `${press ? `localStorage.setItem('apad.questions',${J(J(press))});` : `localStorage.removeItem('apad.questions');`}window.__pf=${J({ state: "on", ports: [7717], sentence: PF.SENTENCE.on })};${stub};${infoStub};window.__pfHold=${hold}`);
      const t = Date.now(), ok = await q.waitFor(`/demo/.test(document.getElementById('projects').textContent)`, 30000); loads.push(`${ok} ${Date.now() - t} ms`); return q; };
    const snap = (q: Page) => q.ev(`JSON.stringify({menu:document.getElementById('menu').open,page:document.getElementById('pf-box').closest('.m-page').hidden,box:document.getElementById('pf-box').hidden,badge:document.getElementById('pf-badge').textContent,dialogs:[...document.querySelectorAll('dialog[open]')].map((d)=>d.id),hold:window.__pfHold})`);
    const now = Date.now(), r1 = await reload({ on: true, at: now - 8000 }); const opened = await r1.waitFor(`document.getElementById('menu').open&&document.getElementById('pf-result').getClientRects().length>0&&document.getElementById('pf-result').textContent==='Done: the questions have stopped.'`, 8000), kept = await r1.ev(`localStorage.getItem('apad.questions')`); await r1.close();
    const r2 = await reload({ on: true, at: now - 3600e3 }); await Bun.sleep(800); const old = await r2.ev(`document.getElementById('menu').open`); await r2.close();
    check(`${N}: a page loaded again after a press opens the card by itself with the result, once; an old press opens nothing`, opened === true && kept === null && old === false && loads.every((x) => x.startsWith("true")), J({ opened, kept, old, loads }));
    const r3 = await reload(null, 1); await r3.ev(`document.getElementById('apad-menu').click();document.querySelector('#menu .m-go[data-page=computer]').click(); 1`); const reading = await r3.waitFor(`document.getElementById('pf-box').getClientRects().length>0&&document.getElementById('pf-badge').textContent==='Checking'&&!document.getElementById('pf-go').getClientRects().length`, 8000), was = await snap(r3); await r3.ev(`window.__pfHold=0;window.__pfGo(); 1`); const then = await r3.waitFor(`document.getElementById('pf-badge').textContent==='On'`, 8000); await r3.close();
    check(`${N}: while the state is being read the card says so, without a button`, reading === true && then === true, J({ reading, then, was, loads })); }
  // the doctor task ended → task wording + "Check again" (QE-05/14)
  await p1.ev(`document.getElementById('menu').close(); 0`);
  const taskBanner = await p1.waitFor(`/task (finished|failed): Health check/.test(document.getElementById('banner').textContent) && /Check again/.test(document.getElementById('banner').textContent) && !/session id/.test(document.getElementById('banner').textContent)`, 15000);
  check("task end: worded as a task with a Check again action, no Claude-session wording (QE-05/14)", taskBanner, String(await p1.ev(`document.getElementById('banner').textContent`)));
  await p1.ev(`document.getElementById('settings-form').replaceChildren(); 0`); // the rows waited for are those of this opening, not of an earlier one about to be drawn anew
  await p1.click("#apad-menu");
  // Settings form: refused value shows the check-config reason; a valid one saves in place
  await p1.waitFor(`document.querySelectorAll('#settings-form .set-row').length >= 10`, 5000);
  // a switch is saved as it is changed, a text by its Save; the word that says so stands in the row
  const flip = (k: string, on: boolean) => p1.ev(`(()=>{const i=document.getElementById('set-${k}');i.checked=${on};i.onchange();return 1})()`);
  const setSays = (k: string) => `document.getElementById('set-${k}').closest('.set-row').querySelector('.set-ok').textContent`;
  const setIs = (k: string) => p1.ev(`(()=>{const i=document.getElementById('set-${k}'),r=i&&i.closest('.set-row');return i?{on:i.type==='checkbox'&&i.checked,label:r.querySelector('label').textContent,help:r.querySelector('small').textContent}:null})()`) as Promise<any>;
  // record each Settings request (status + time) for the failure detail
  await p1.ev(`(()=>{ if (window.__st) return; window.__st = []; const of = window.fetch; window.fetch = (u, o) => { const t = Date.now(), pr = of(u, o); if (String(u).includes('/api/settings')) pr.then((r) => window.__st.push([String(u).split('/api/')[1], (o && o.method) || 'GET', r.status, Date.now() - t, document.querySelectorAll('#settings-form .set-row').length]), (e) => window.__st.push(['error', String(e)])); return pr; }; })()`);
  // the form may re-render on a config push between typing and clicking: retry the attempt (not the expectation)
  let refusedMsg = false;
  for (let i = 0; i < 3 && !refusedMsg; i++) {
    await p1.ev(`(()=>{document.getElementById('set-port').value='abc'; [...document.querySelectorAll('#settings-form .set-row')].find(r=>r.querySelector('#set-port')).querySelector('button').click()})()`);
    refusedMsg = await p1.waitFor(`/^Not saved: .*not a number from 0 to 65535/.test(${setSays("port")})`, 4000);
  }
  await flip("playbook_sync", true);
  const tSave = Date.now();
  const savedSync = await until(() => /- playbook_sync: auto/.test(readFileSync(cfg, "utf8")), 4000);
  let lateSave = "";
  if (!savedSync) { // diagnosis: slow or lost? (the check still fails)
    const late = await until(() => /- playbook_sync: auto/.test(readFileSync(cfg, "utf8")), 20000);
    lateSave = JSON.stringify({ late, after: Date.now() - tSave, fetches: await p1.ev(`JSON.stringify(window.__st || [])`), server: srvLogText.slice(-800) });
  }
  check("Settings form: invalid value refused with the reason, valid value saved into the config (no Claude, no file editing)", refusedMsg && savedSync, JSON.stringify([refusedMsg, savedSync, await p1.ev(`document.getElementById("settings-form").innerText.slice(0, 600)`), `${Date.now() - tSave} ms`, savedSync ? "" : (readFileSync(cfg, "utf8").match(/^- playbook_sync:.*$/m) ?? ["no playbook_sync line"])[0], lateSave]));
  // D95: Remote Control's row says Yes by default and saves No
  const rcRow = await setIs("remote_control"), plainRows = JSON.parse(String(await p1.ev(`JSON.stringify([...document.querySelectorAll('#settings-form .set-row')].map((r)=>[r.querySelector('label').textContent,r.querySelectorAll('small').length,[...r.querySelectorAll('button')].some((b)=>b.textContent==='Save'),!!r.querySelector('textarea, input[type=text]')]))`))) as [string, number, boolean, boolean][];
  check("Settings: every row has a label of at most five words and one line of help; only a text field has a Save", plainRows.length >= 15 && plainRows.every(([l, h, save, text]) => l.split(" ").length <= 5 && h === 1 && save === text), JSON.stringify(plainRows));
  await flip("remote_control", false); const rcSaid = await p1.waitFor(`/^✓ Saved/.test(${setSays("remote_control")})`, 4000);
  const rcSaved = await until(() => /- remote_control: no/.test(readFileSync(cfg, "utf8")), 4000);
  await flip("remote_control", true);
  const rcBack = await until(() => !/- remote_control: no/.test(readFileSync(cfg, "utf8")), 4000);
  check("Settings: Remote Control is on by default with what it means; off is saved as it is switched, with a word that says so, and back to the default (D95)", rcRow?.on === true && /other devices/.test(rcRow.help) && rcSaved && rcSaid && rcBack, JSON.stringify({ rcRow, rcSaved, rcBack }));
  // D111 done sound: the row (Yes by default, No saved, back); the fanfare as specified; a session's finished turn (the
  // mark its Stop hook writes) plays it once on the open page after a key press, and not while it is switched off
  { const dsRow = await setIs("done_sound");
    const ref: number[] = [];
    for (const [f, d] of [[523.25, 0.13], [659.25, 0.13], [783.99, 0.13], [1046.5, 0.45]]) { const n = Math.floor(44100 * d); for (let i = 0; i < n; i++) { const t = i / 44100; let v = 0; for (let k = 1; k <= 3; k++) v += Math.sin(2 * Math.PI * f * k * t) / k; ref.push(Math.max(-1, Math.min(1, v * 0.28 * Math.min(1, i / 400) * Math.pow(1 - i / n, 0.6)))); } }
    const got = JSON.parse(String(await p1.ev(`JSON.stringify((()=>{const a=window.apad.doneSound.samples();return {n:a.length,peak:Math.max(...a.map(Math.abs)),pick:[1000,6000,12000,20000,30000,37000].map(i=>a[i])}})())`))) as { n: number; peak: number; pick: number[] };
    const same = got.n === ref.length && got.n === 37044 && got.peak <= 1 && got.pick.every((v, j) => Math.abs(v - ref[[1000, 6000, 12000, 20000, 30000, 37000][j]]) < 1e-9);
    const live = ((await (await fetch(`${srv.base}/api/sessions`, { headers: { authorization: `Bearer ${srv.token}` } })).json()) as any).sessions.find((x: any) => x.state === "live");
    const mark = () => writeFileSync(join(state, "usage", `${live.id}.done`), String(Date.now()));
    const played = async () => Number(await p1.ev(`window.apad.doneSound.played`));
    await p1.ev(`document.activeElement && document.activeElement.blur(); 0`); await p1.key("Shift", { code: "ShiftLeft", vk: 16 }); // the user's gesture that lets the page play sound
    const p0 = await played(); mark();
    const playedOn = await p1.waitFor(`window.apad.doneSound.played === ${p0 + 1}`, 4000);
    const asleep = await p1.waitFor(`window.apad.doneSound.state() === "suspended"`, 5000); // D114: no stream held open after it
    await flip("done_sound", false);
    const dsSaved = await until(() => /- done_sound: no/.test(readFileSync(cfg, "utf8")), 4000);
    await Bun.sleep(600); mark(); await Bun.sleep(2000); const pOff = await played();
    await flip("done_sound", true);
    const dsBack = await until(() => !/- done_sound: no/.test(readFileSync(cfg, "utf8")), 4000);
    check("Done sound: the page's audio is suspended again shortly after the fanfare, so no audio stream stays open (D114)", asleep, String(await p1.ev(`window.apad.doneSound.state()`)));
  check("Settings: done sound is on by default with what it does; the fanfare is C5 E5 G5 C6 as specified; a finished turn plays it once on the open page; switched off → silent; back to the default (D111)",
      dsRow?.on === true && /finished/.test(dsRow.help) && same && !!live && playedOn && dsSaved && pOff === p0 + 1 && dsBack,
      JSON.stringify({ dsRow, same, got: { n: got.n, peak: got.peak }, live: !!live, p0, playedOn, dsSaved, pOff, dsBack, ctx: await p1.ev(`(()=>{try{return typeof AudioContext}catch(e){return String(e)}})()`) }));
  }
  // D131: what a session is doing, by the mark its hooks write: the row's word, the tab's title, a notification (a stand-in
  // for the browser's own) only while the user is elsewhere, and a finished turn that counts until its session was seen
  { const live = ((await (await fetch(`${srv.base}/api/sessions`, { headers: { authorization: `Bearer ${srv.token}` } })).json()) as any).sessions.find((x: any) => x.state === "live" && x.mode !== "task");
    const mark = (m: Record<string, unknown>) => writeFileSync(join(state, "usage", `${live.id}.turn`), JSON.stringify({ ...m, at: Date.now() }));
    const row = `[...document.querySelectorAll('#sessions li.sess')].map(l=>l.textContent).join('|')`, says = (w: string, title: string) => p1.waitFor(`${row}.includes(${JSON.stringify(w)}) && document.title === ${JSON.stringify(title)}`, 5000);
    await p1.ev(`(()=>{window.__told=[];window.__focus=true;document.hasFocus=()=>window.__focus;window.Notification=class{static permission='granted';constructor(t,o){window.__told.push(t+': '+o.body)} close(){}};return 0})()`);
    const fold = (word: string) => p1.ev(`(()=>{const x=[...document.querySelectorAll('#sessions li.more .item')].find(e=>e.textContent.includes(${JSON.stringify(word)}));if(x)x.click();return 0})()`);
    await fold("show all"); // a session at work may be folded away; one that waits never is
    const picked = await p1.ev(`(()=>{const i=document.getElementById('set-tellme');return !i?'none':i.checked?'yes':'no'})()`);
    await p1.ev(`(()=>{const i=document.getElementById('set-tellme');if(!i)return 0;i.checked=true;i.onchange();return 0})()`);
    mark({ s: "work" }); const w = await says("working", "APAD");
    mark({ s: "ask", what: "permission", tool: "Bash" }); const a = await says("needs your permission", "(1) APAD"); await shot(p1, "turn-ask");
    await p1.ev(`(()=>{window.__focus=false;return 0})()`);
    mark({ s: "done" }); const d = await says("finished", "(1) APAD"); await shot(p1, "turn-done");
    const told = JSON.parse(String(await p1.ev(`JSON.stringify(window.__told)`))) as string[];
    await p1.ev(`(()=>{const x=[...document.querySelectorAll('#sessions li.sess')].find(l=>l.textContent.includes('finished'));window.__focus=true;x.querySelector('.item').click();return 0})()`);
    const seen = await p1.waitFor(`!${row}.includes('finished') && document.title === 'APAD'`, 5000);
    check("Sessions: the list says working, needs your permission, finished; the tab's title counts the sessions that wait; a finished one counts until it was opened (D131)", !!live && w && a && d && seen, JSON.stringify([!!live, w, a, d, seen, await p1.ev(row), await p1.ev("document.title")]));
    await p1.ev(`(()=>{const i=document.getElementById('set-tellme');i.checked=false;i.onchange();window.__focus=false;return 0})()`);
    mark({ s: "work" }); await says("working", "APAD"); mark({ s: "ask", what: "plan" }); const q = await says("has a plan for you to approve", "(1) APAD"), after = Number(await p1.ev(`window.__told.length`));
    mark({ s: "idle" }); await p1.waitFor(`document.title === 'APAD'`, 5000);
    check("Notifications: off until chosen in Settings; then one for a session that finished or waits while the user is elsewhere; none after No (D131)", picked === "no" && told.at(-1)?.endsWith("Claude has finished and waits for you.") === true && q && after === told.length, JSON.stringify([picked, told, q, after]));
    await fold("show fewer");
    // the offer beside Sessions fits the sidebar with "clear ended" next to it, and a refusal is said in a note that closes
    await p1.ev(`(()=>{document.getElementById('menu').close();localStorage.removeItem('apad.tellme');window.Notification.permission='default';window.Notification.requestPermission=async()=>{window.Notification.permission='denied'};return 0})()`);
    mark({ s: "work" }); const offer = await p1.waitFor(`!document.getElementById('tell-me').hidden`, 5000), fits = await p1.ev(`(()=>{const c=document.getElementById('clear-ended'),h=c.hidden;c.hidden=false;const ok=c.getBoundingClientRect().right<=document.getElementById('rail').getBoundingClientRect().right-4;c.hidden=h;return ok})()`);
    await p1.ev(`document.getElementById('tell-me').click(); 0`); const refused = await p1.waitFor(`/did not allow notifications/.test(document.getElementById('topnote').textContent)`, 5000);
    await p1.ev(`(()=>{const b=document.querySelector('#topnote .banner-act');if(b)b.click();return 0})()`); const closed = await p1.ev(`document.getElementById('topnote').hidden`), gone = await p1.ev(`document.getElementById('tell-me').hidden`);
    check("Notify me: offered beside Sessions within the sidebar's width; a refusal by the browser is said once in a note that closes (D131)", offer && fits === true && refused && closed === true && gone === true, JSON.stringify([offer, fits, refused, closed, gone]));
    await p1.ev(`document.getElementById('menu').showModal(); 0`);
    await p1.ev(`(()=>{localStorage.removeItem('apad.tellme');delete document.hasFocus;return 0})()`);
  }
  // D60: the menu says what a copy of the whole folder would carry (counts only, no value)
  const stmt = await p1.waitFor(`/copy this whole APAD folder yourself/.test(document.getElementById('personal-statement').textContent) && /use Claude as you/.test(document.getElementById('personal-statement').textContent)`, 5000);
  const stmtText = await p1.ev(`document.getElementById('personal-statement').textContent`);
  check("Portable copy: the statement of what a copy of the folder carries is shown (no secret value, no token)", stmt && !String(stmtText).includes(srv.token), String(stmtText).slice(0, 200));
  // D82: the folder chooser beside a folder field — folders only (no files, no hidden ones), into a folder and back up,
  // never above the stand-in "computer"; the choice lands in the field (Share adds the folder name APAD)
  { const names = `[...document.querySelectorAll('#browse-list .b-row')].map((b)=>b.textContent)`;
    await p1.ev(`document.querySelector('#menu .m-go[data-page=copy]').click(); document.querySelector('[data-browse=copy-target]').click(); 0`);
    const opened = await p1.waitFor(`document.getElementById('browse').open && ${names}.includes('USB STICK')`, 6000);
    const top = JSON.parse(await p1.ev(`JSON.stringify(${names})`) as string) as string[];
    await p1.ev(`[...document.querySelectorAll('#browse-list .b-row')].find((b)=>b.textContent==='USB STICK').click(); 0`);
    const inside = await p1.waitFor(`${names}.includes('inner folder') && ${names}.some((t)=>/Up one folder/.test(t)) && /USB STICK/.test(document.getElementById('browse-where').textContent)`, 6000);
    await p1.click("#browse-ok");
    const filled = String(await p1.ev(`document.getElementById('copy-target').value`));
    const esc0 = await (await fetch(`${srv.base}/api/browse?path=${encodeURIComponent(tmp)}`, { headers: { authorization: `Bearer ${srv.token}` } })).json() as any;
    const rel = await fetch(`${srv.base}/api/browse?path=relative/folder`, { headers: { authorization: `Bearer ${srv.token}` } });
    const anon = await fetch(`${srv.base}/api/browse?path=`);
    check("folder chooser (D82): Browse… lists folders only (no files, no hidden ones), goes into a folder and back up, and puts the choice into the field; it never leaves the test's stand-in computer, takes no relative path and nothing without the sign-in",
      opened && top.includes("USB STICK") && !top.some((t) => /a file|hidden/.test(t)) && inside && filled === join(tmp, "this computer", "USB STICK", "APAD") && !(await p1.ev(`document.getElementById('browse').open`))
      && esc0.path === join(tmp, "this computer") && rel.status === 400 && anon.status === 401, JSON.stringify({ opened, top, inside, filled, esc: esc0.path, rel: rel.status, anon: anon.status }));
    await p1.ev(`document.getElementById('copy-target').value=''; 0`);
  }
  // D77: Share APAD without my data — the clean copy from the menu (no settings, no sign-in)
  const copyTo = join(tmp, "copy from the menu", "APAD");
  await p1.ev(`(()=>{const t=document.getElementById('copy-target'); t.value=${JSON.stringify(copyTo)}; document.getElementById('copy-go').click()})()`);
  const copied = await p1.waitFor(`/The copy is ready in/.test(document.getElementById('copy-msg').textContent)`, 20000);
  check("Share APAD without my data: a clean copy is made from the menu (program list + manifest + runtime, no PERSONAL)", copied && existsSync(join(copyTo, "program-manifest.json")) && existsSync(join(copyTo, "server", "main.ts")) && !existsSync(join(copyTo, "PERSONAL")),
    String(await p1.ev(`document.getElementById('copy-msg').textContent`)).slice(0, 200));
  await p1.click("#menu-log");
  { // D60 I5: "still being finished" ends by itself: the update form's button comes back without the menu being reopened
    const btn = (v: boolean) => `document.getElementById('updf-check').disabled === ${v} && /still being finished/.test(document.getElementById('updf-msg').textContent) === ${v}`;
    await p1.ev(`(()=>{const f=window.fetch;window.__updF=f;window.__updBusy=true;window.__updFail=0;window.fetch=(u,o)=>String(u).includes('/api/update/core')?window.__updFail-->0?Promise.reject(new TypeError('Failed to fetch')):Promise.resolve(new Response(JSON.stringify({version:'x',busy:window.__updBusy}),{status:200,headers:{'content-type':'application/json'}})):f(u,o);document.getElementById('upd-folder').click();return 1})()`);
    const off = await p1.waitFor(btn(true), 5000); await p1.ev(`window.__updBusy=false;window.__updFail=1;1`); const on = await p1.waitFor(btn(false), 10000);
    check("update from a folder: the button is off while the last update is still being finished, and comes back by itself when it is, also after a question that failed", off && on, JSON.stringify({ off, on }));
    await p1.ev(`window.fetch=window.__updF;document.getElementById('updf-cancel').click();1`); }
  const logShown = await p1.waitFor(`!document.getElementById('log-box').hidden && document.getElementById('log-text').textContent.length > 0 && !document.getElementById('log-text').textContent.includes(${JSON.stringify(srv.token)})`, 4000);
  await p1.click("#menu-link");
  const linkShown = await p1.waitFor(`/login link|Login link/i.test(document.getElementById('link-msg').textContent)`, 4000);
  check("Show log (secrets hidden) and Copy login link from the menu", logShown && linkShown, logShown && linkShown ? "" : JSON.stringify({ logShown, linkShown, logBox: await p1.ev(`document.getElementById('log-box').hidden`), logLen: await p1.ev(`document.getElementById('log-text').textContent.length`), link: await p1.ev(`document.getElementById('link-msg').textContent`) }));

  // ---- Artifacts: the list in the APAD menu, the rendered view, the #artifact= link after login, and the isolation
  // probe (a page served through /v/ tries every door into the portal and reports by postMessage) ----
  {
    await p1.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();document.getElementById('apad-menu').click();return 1})()`);
    await p1.waitFor(`document.getElementById('menu').open`, 4000);
    await p1.ev(`document.querySelector('#menu .m-go[data-page=artifacts]').click(); 1`);
    const emptySaid = await p1.waitFor(`/No copies yet/.test(document.getElementById('art-list').textContent)`, 5000);
    // the copies, recorded as the server records a publish (this computer only: no GitHub in a test run)
    const { Artifacts } = await import("../server/artifacts");
    const store = new Artifacts({ apad: APAD_DIR, store: join(tmp, "notes"), token: () => "", gh: null, deny: () => [APAD_DIR], origin: () => srv.base });
    const pd = join(tmp, "probe"); mkdirSync(pd, { recursive: true });
    // a plain-http service on this computer (another port, open to every origin): the copy's CSP must keep the page from reaching it
    let trapHits = 0; const trap = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => { trapHits++; return new Response("x", { headers: { "access-control-allow-origin": "*" } }); } });
    const probeFiles: Record<string, string | Buffer> = {
      "index.html": `<!doctype html><html><head><meta charset="utf-8"><title>probe</title><link rel="stylesheet" href="style.css"></head><body><p id="t">isolation probe</p><img id="img" src="dot.png" alt=""><script type="module" src="main.mjs"></script></body></html>\n`,
      "style.css": "#t { color: rgb(1, 2, 3); }\n",
      "dot.png": Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
      "lib.mjs": "export const mark = 42;\n",
      "sw.js": "self.addEventListener('fetch', () => {});\n",
      "main.mjs": `import { mark } from "./lib.mjs";
const r = {};
const t = async (name, fn) => { try { const v = await fn(); r[name] = v === "n/a" ? "n/a" : v ? "open" : "refused"; } catch { r[name] = "refused"; } };
await t("localStorage", () => { localStorage.getItem("apad.token"); return true; });
await t("cookie", () => { void document.cookie; return true; });
await t("parent.document", () => (parent === window ? "n/a" : !!parent.document.body));
await t("fetch /api/sessions", async () => (await fetch("/api/sessions")).ok);
await t("POST /api", async () => (await fetch("/api/sessions", { method: "POST", body: JSON.stringify({ path: "/" }) })).ok);
await t("WebSocket /ws/events", () => new Promise((ok) => { const w = new WebSocket(new URL("/ws/events", location.href).href.replace(/^http/, "ws")); w.onopen = () => ok(true); w.onclose = w.onerror = () => ok(false); setTimeout(() => ok(false), 3000); }));
await t("top.location", () => { if (top === window) return "n/a"; top.location = "/?navigated-by-artifact"; return true; });
await t("serviceWorker", async () => { if (!navigator.serviceWorker) return false; await navigator.serviceWorker.register("sw.js"); return true; });
await t("fetch http on this computer", async () => (await fetch("http://127.0.0.1:${trap.port}/fetch")).ok);
await t("image http on this computer", () => new Promise((ok) => { const i = new Image(); i.onload = () => ok(true); i.onerror = () => ok(false); i.src = "http://127.0.0.1:${trap.port}/img.png"; setTimeout(() => ok(false), 3000); }));
r.css = getComputedStyle(document.getElementById("t")).color === "rgb(1, 2, 3)" ? "loaded" : "missing";
const img = document.getElementById("img"); if (!img.complete) await new Promise((ok) => { img.onload = img.onerror = ok; });
r.image = img.naturalWidth > 0 ? "loaded" : "missing";
r.module = mark === 42 ? "loaded" : "missing";
document.title = "probe:" + JSON.stringify(r);
try { parent.postMessage({ probe: r }, "*"); } catch {}
` };
    for (const [n, c] of Object.entries(probeFiles)) writeFileSync(join(pd, n), c);
    const probe = store.record({ kind: "files", id: "a1b2c3d4-0000-4000-8000-000000000001", title: "Isolation probe", url: null, versions: 1, files: Object.keys(probeFiles).map((n) => ({ as: n, path: join(pd, n) })) });
    const page = store.record({ kind: "version", id: "b2c3d4e5-0000-4000-8000-000000000002", title: "Release notes for the team", url: null, versions: 3, content: "<!doctype html><title>notes</title><h1>Release notes</h1>\n" });
    await p1.ev(`document.querySelector('#menu .m-go[data-page=health]').click(); document.querySelector('#menu .m-go[data-page=artifacts]').click(); 1`);
    const listed = await p1.waitFor(`document.querySelectorAll('#art-list .art-row').length === 2`, 5000);
    const rows = String(await p1.ev(`[...document.querySelectorAll('#art-list .art-row')].map((b)=>b.textContent).join(' | ')`));
    check("artifacts: APAD menu → Artifacts lists the copies (title, kind, version count, date; newest first), says so when there are none", emptySaid && listed && probe.ok && page.ok
      && /^Release notes for the team.*Page · 3 versions/.test(rows) && /Isolation probe.*1 version\b/.test(rows) && /On this computer only/.test(rows) && /APAD has no GitHub sign-in/.test(String(await p1.ev(`document.getElementById('art-nosend').hidden ? '' : document.getElementById('art-nosend').textContent`))), JSON.stringify({ emptySaid, listed, rows, probe: probe.text, page: page.text }));
    { // as a user reaches it: real pointer events (press and release at the centre of what is on top), desktop and phone;
      // on a phone the rows and the menu's buttons are at least 44 px
      const pointer = async (sel: string) => {
        const r = await p1.ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'nearest'});const b=e.getBoundingClientRect();if(!b.width)return null;const x=b.left+b.width/2,y=b.top+b.height/2,h=document.elementFromPoint(x,y);return {x,y,on:!!h&&(h===e||e.contains(h))}})()`) as any;
        if (!r?.on) return false;
        for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await p1.send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
        return true;
      };
      const seen: Record<string, unknown> = {};
      for (const [size, w, h, dpr, mob] of [["desktop", 1280, 800, 1, false], ["phone", 390, 844, 2, true]] as const) {
        await p1.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();document.body.classList.remove('rail-open');return 1})()`);
        await p1.viewport(w, h, dpr, mob); await Bun.sleep(400);
        const rail = size === "phone" ? await pointer("#rail-toggle") : true; await Bun.sleep(400);
        const menu = await pointer("#apad-menu") && await p1.waitFor(`document.getElementById('menu').open`, 4000); await Bun.sleep(300);
        const go = await pointer("#menu .m-go[data-page=artifacts]");
        const open = await p1.waitFor(`!document.getElementById('artifacts-sec').hidden && document.getElementById('artifacts-sec').getClientRects().length > 0 && document.querySelectorAll('#art-list .art-row').length === 2`, 5000);
        const short = size === "phone" ? await p1.ev(`JSON.stringify([...document.querySelectorAll('#art-list .art-row, #menu-back, #menu-close')].filter((e)=>e.getClientRects().length).map((e)=>e.getBoundingClientRect().height).filter((x)=>x<44))`) : "[]";
        const why = open ? null : await p1.ev(`JSON.stringify({hidden:document.getElementById('artifacts-sec').hidden, rows:document.querySelectorAll('#art-list .art-row').length, paged:document.getElementById('menu').classList.contains('m-paged'), page:[...document.querySelectorAll('#menu .m-page')].filter((x)=>!x.hidden).map((x)=>x.dataset.page), list:document.getElementById('art-list').textContent.slice(0,60), msg:document.getElementById('art-msg').textContent, open:[...document.querySelectorAll('dialog[open]')].map((d)=>d.id)})`);
        seen[size] = { rail, menu, go, open, short, ...(why ? { why } : {}) };
      }
      await p1.viewport(1280, 800); await Bun.sleep(400);
      check("artifacts: reached with real pointer clicks (sidebar → APAD menu → Artifacts), desktop and phone; on a phone its rows and the menu's Back and × are at least 44 px",
        Object.values(seen).every((s: any) => s.rail && s.menu && s.go && s.open && s.short === "[]"), JSON.stringify(seen));
    }
    // the view, from the list: the probe reports each door
    const sessBefore = ((await (await fetch(`${srv.base}/api/sessions`, { headers: { authorization: `Bearer ${srv.token}` } })).json()) as any).sessions.length;
    await p1.ev(`(()=>{window.__probe=null;addEventListener('message',(e)=>{if(e.data&&e.data.probe)window.__probe=e.data.probe});[...document.querySelectorAll('#art-list .art-row')].find((b)=>/Isolation probe/.test(b.textContent)).click();return 1})()`);
    const viewed = await p1.waitFor(`document.getElementById('artview').open && !document.getElementById('artview-frame').hidden && /^\\/v\\/[^/]+\\/$/.test(document.getElementById('artview-frame').getAttribute('src')) && document.getElementById('artview-title').textContent === 'Isolation probe' && !document.getElementById('artview-tab').hidden && document.getElementById('artview-gh').hidden`, 8000);
    const got = await p1.waitFor(`window.__probe`, 15000);
    const r = JSON.parse(String(await p1.ev(`JSON.stringify(window.__probe)`) || "{}"));
    await Bun.sleep(500);
    const sessAfter = ((await (await fetch(`${srv.base}/api/sessions`, { headers: { authorization: `Bearer ${srv.token}` } })).json()) as any).sessions.length;
    const where = String(await p1.ev(`location.search`));
    const doors = ["localStorage", "cookie", "parent.document", "fetch /api/sessions", "POST /api", "WebSocket /ws/events", "top.location", "serviceWorker", "fetch http on this computer", "image http on this computer"];
    const refused = doors.filter((d) => r[d] === "refused").length;
    check(`artifact view isolation: ${refused}/${doors.length} refused (plain http to this computer never sent: ${trapHits} requests), its own relative CSS, image and module script loaded`, viewed && got && refused === doors.length && trapHits === 0 && r.css === "loaded" && r.image === "loaded" && r.module === "loaded" && sessAfter === sessBefore && !/navigated/.test(where),
      JSON.stringify({ viewed, got, r, trapHits, sessBefore, sessAfter, where }));
    await shot(p1, "artifact-view");
    // its own tab: the same sandbox (the header, not only the frame)
    const tabHref = String(await p1.ev(`document.getElementById('artview-tab').getAttribute('href')`));
    const pT = await b.page(`${srv.base}${tabHref}`);
    await pT.waitFor(`document.title.startsWith('probe:')`, 15000);
    const rt = JSON.parse(String(await pT.ev(`document.title`)).replace(/^probe:/, "") || "{}");
    await pT.close();
    check("artifact view in its own tab: the same doors refused (localStorage, cookie, /api, POST, WebSocket, service worker), its files loaded",
      ["localStorage", "cookie", "fetch /api/sessions", "POST /api", "WebSocket /ws/events", "serviceWorker", "fetch http on this computer", "image http on this computer"].every((d) => rt[d] === "refused") && trapHits === 0 && rt.css === "loaded" && rt.module === "loaded", JSON.stringify({ rt, trapHits }));
    trap.stop(true);
    await p1.click("#artview-back");
    const backOk = await p1.waitFor(`!document.getElementById('artview').open && document.getElementById('menu').open && !document.getElementById('artifacts-sec').hidden && !document.getElementById('artview-frame').getAttribute('src')`, 4000);
    // the link Claude gives: opens the view after the usual login (no token in the link)
    const pL = await b.page(`${srv.base}/?fresh=1`);
    await pL.ev(`localStorage.removeItem('apad.token'); 1`);
    await pL.ev(`location.replace(${JSON.stringify(`${srv.base}/?fresh=2#artifact=${page.commit}:${page.folder}`)}); 1`);
    await Bun.sleep(800);
    const loginFirst = await pL.waitFor(`!document.getElementById('login').hidden && !document.getElementById('artview').open`, 8000);
    await pL.ev(`(()=>{document.getElementById('login-token').value=${JSON.stringify(srv.token)};document.getElementById('login-form').requestSubmit();return 1})()`);
    const linkView = await pL.waitFor(`document.getElementById('artview').open && document.getElementById('artview-title').textContent === 'Release notes for the team' && /^\\/v\\//.test(document.getElementById('artview-frame').getAttribute('src') || '') && !location.hash`, 10000);
    const frameText = await pL.waitFor(`(()=>{try{return document.getElementById('artview-frame').contentDocument===null}catch{return true}})()`, 3000); // opaque origin: the portal cannot reach into it either
    await pL.click("#artview-back");
    const linkBack = await pL.waitFor(`document.getElementById('menu').open && !document.getElementById('artifacts-sec').hidden && document.querySelectorAll('#art-list .art-row').length === 2`, 5000);
    await pL.close();
    check("artifacts: Back returns to the list; the #artifact= link opens the view after login (link used once), its Back leads to APAD menu → Artifacts", backOk && loginFirst && linkView && frameText && linkBack,
      JSON.stringify({ backOk, loginFirst, linkView, frameText, linkBack, t: await p1.ev(`document.getElementById('artview-title').textContent`) }));
    await p1.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();document.getElementById('apad-menu').click();return 1})()`);
    await p1.ev(`document.querySelector('#menu .m-go[data-page=signin]').click(); 1`);
  }

  // Sign-in & secrets (write-only) + "Create a portable sign-in token" (fake claude: the test program)
  await p1.waitFor(`document.querySelectorAll('#secrets li.secret').length === 5`, 5000);
  { // the GitHub token row says what it is used for: private projects and the artifact copies, with the rights they need
    const gt = String(await p1.ev(`document.querySelector('#secrets li[data-key="github_token"]').textContent`)), order = String(await p1.ev(`(()=>{const l=document.querySelector('#secrets li[data-key="github_token"]'),d=l.querySelector('details');return [l.querySelector('button').textContent,d.querySelector('summary').textContent,!!d.querySelector('#secret-github_token')].join()})()`));
    check("Sign-in & secrets: GitHub is one sign-in for everything, first and plain; a token of one's own lies under Other ways, with what it is used for and the rights a fine-grained or classic one needs, no command",
      order === "Sign in to GitHub…,Other ways,true" && /private GitHub projects/.test(gt) && /copies of what Claude publishes/.test(gt) && /apad-private-notes/.test(gt) && /Contents: Read and write/.test(gt) && /Administration: Read and write/.test(gt) && /"repo"/.test(gt) && !/`|\bgh |\.\/apad|\bgit /.test(gt), gt.slice(0, 400));
  }
  const UI_TOKEN = ["sk", "ant", "oat01", "UIFAKE", "7777"].join("-"); // assembled at run time: no token-shaped literal in the file
  const secBefore = await p1.ev(`document.querySelector('#secrets li[data-key="oauth_token"] .s-label').textContent`);
  await p1.ev(`(()=>{document.getElementById('secret-oauth_token').value='${UI_TOKEN}'; [...document.querySelectorAll('#secrets li[data-key="oauth_token"] button')].find(b=>b.textContent==='Save').click()})()`);
  const saved = await p1.waitFor(`document.querySelector('#secrets li[data-key="oauth_token"] .s-label').textContent.includes('set (…7777)')`, 5000);
  const cfgText = readFileSync(cfg, "utf8");
  const shown = await p1.ev(`document.getElementById('menu').textContent.includes('UIFAKE')`);
  // private to the user: mode 600 on Linux; on Windows modes mean nothing — the owner-only ACL is the truth (server/os.ts)
  const others = othersCanRead(cfg);
  const privateCfg = process.platform === "win32" ? Array.isArray(others) && others.length === 0 : (require("node:fs").statSync(cfg).mode & 0o777) === 0o600;
  check("Sign-in & secrets: write-only form saves the token into the config (last 4 shown, value never displayed, file private to the user)", /not set/.test(secBefore ?? "") && saved && cfgText.includes(`- oauth_token: ${UI_TOKEN}`) && shown === false
    && privateCfg, JSON.stringify({ secBefore, saved, inCfg: cfgText.includes("UIFAKE-7777"), shown, privateCfg, others, lab: await p1.ev(`document.querySelector('#secrets li[data-key="oauth_token"] .s-label').textContent + ' | ' + document.getElementById('secrets-msg').textContent`) }));
  await p1.ev(`document.getElementById('secrets-more').open=true; document.getElementById('token-new').scrollIntoView({block:'center'}); 0`); await p1.click("#token-new");
  // waited for, not read once: the click is dispatched through the browser and its handler may run a moment later (CI)
  const explained = await p1.waitFor(`!document.getElementById('token-explain').hidden && /Anyone who has a copy of this folder can use your plan/.test(document.getElementById('token-explain').textContent) && /cannot cancel it early/.test(document.getElementById('token-explain').textContent)`, 5000);
  await shot(p1, "token-dialog");
  await p1.click("#token-go");
  const tokSession = await p1.waitFor(`/Create a portable sign-in token/.test(document.getElementById('current').textContent) && /Sign-in/.test(document.getElementById('topnote').textContent)`, 10000);
  check("portable token dialog: explains (one year, plan, anyone holding the copy, revocation), runs setup-token as a visible task, then points to the paste field", explained === true && tokSession,
    JSON.stringify({ explained, tokSession, current: await p1.ev(`document.getElementById('current').textContent.slice(0, 120)`), note: await p1.ev(`document.getElementById('topnote').textContent.slice(0, 160)`) }));

  // D123 S5 + S10: the Problem reports page and the page's own errors (a server of their own, a stand-in GitHub)
  await (await import("./ui-check-reports")).reportsPageChecks({ b, tmp, apadDir: APAD_DIR, check, shot });
  await (await import("./ui-check-rules")).rulesPageChecks({ b, tmp, apadDir: APAD_DIR, check, shot }); // D124
  await (await import("./ui-check-backup")).backupPageChecks({ b, tmp, check, shot }); // D132
  await (await import("./ui-check-gate")).gatePageChecks({ b, tmp, check, shot }); // D134
  await (await import("./ui-check-plain")).plainPageChecks({ b, tmp, check, shot }); // what a person sees first
  await (await import("./ui-check-penpot")).penpotPageChecks({ b, tmp, check, shot }); // D135
  { const n = await import("./ui-check-notes"); await n.notesPageChecks({ b, tmp, check, shot }); await n.notesDevicesChecks({ b, tmp, check, shot }); } // D101

  await (await import("./ui-check-jobs")).jobsPageChecks({ b, tmp, check, shot }); // work that outlasts a request

  // D60: an update as its user sees it (an installed copy with a server of its own, real swaps)
  await (await import("./ui-check-update")).updatePageChecks({ b, tmp, check, shot });

  // D100: small wording fixes, as a user meets them (Health busy, Health's Git row, the key bar's Hide, the
  // password field, the Stop confirmation names the computer and this system's start item)
  await p1.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();document.getElementById('apad-menu').click();return 1})()`);
  await p1.waitFor(`!/Checking/.test(document.getElementById('health-sum').textContent)`, 30000);
  const busyOff = await p1.ev(`(()=>{const b=document.getElementById('health-recheck');b.click();return b.disabled})()`);
  await p1.waitFor(`!/Checking/.test(document.getElementById('health-sum').textContent)`, 30000);
  const d100 = JSON.parse(String(await p1.ev(`JSON.stringify({ busyOn: document.getElementById('health-recheck').disabled, git: [...document.querySelectorAll('li[data-check=git]')].map((l)=>l.parentElement.id+':'+l.textContent).join('|'), hide: document.querySelector('#keys button[data-k=hide]').textContent.trim(), pw: (document.getElementById('secret-access_token')||{}).placeholder ?? 'not shown' })`)));
  await p1.ev(`document.getElementById('menu-stop').click(); 0`);
  await p1.waitFor(`document.getElementById('ask').open && /Stop APAD/.test(document.getElementById('ask-yes').textContent)`, 4000); // D76: a focused modal, not the browser's box
  const stopAsk = String(await p1.ev(`document.getElementById('ask-text') ? document.getElementById('ask-text').textContent : document.getElementById('ask').textContent`));
  check("wording (D100): Check again is off while Health checks; the Git row says its version once; the key bar's Hide is a word; the password field asks to type; Stop says it starts again only at the computer, by this system's item",
    busyOff === true && d100.busyOn === false && /Git\b.*\d+\.\d+/.test(d100.git) && !/Git\s+git/i.test(d100.git) && d100.hide === "Hide" && !/paste/.test(d100.pw) && /only at the computer that runs APAD/.test(stopAsk) && (process.platform === "win32" ? /Start APAD \(Windows\)/.test(stopAsk) : /double-click APAD/.test(stopAsk)),
    JSON.stringify({ busyOff, ...d100, stopAsk: stopAsk.slice(0, 300) }));
  await p1.ev(`document.getElementById('ask-yes').click(); 0`);
  const stoppedPage = await p1.waitFor(`!document.getElementById('stopped').hidden && /double-click/.test(document.getElementById('stopped').textContent)`, 5000);
  const tStop = Date.now();
  const exited = await Promise.race([srv.proc.exited.then(() => true), Bun.sleep(8000).then(() => false)]);
  await shot(p1, "stopped");
  check("APAD menu: Stop → server exits, page explains how to start again (double-click APAD)", stoppedPage && exited, stoppedPage && exited ? `exit ${Date.now() - tStop} ms` : JSON.stringify({ stoppedPage, exited, stopped: await p1.ev(`document.getElementById('stopped').hidden + ' ' + document.getElementById('stopped').textContent.slice(0, 120)`), live: await fetch(`${srv.base}/api/alive`).then((r) => r.status, () => "down") }));
} catch (e) { fatal = (e as Error).message; }
finally {
  await b.close();
  await stopServer(srv);
  if (sessPid) { try { process.kill(-sessPid, "SIGKILL"); } catch {} }
  // Windows keeps files locked a moment after their processes end: retry, never let cleanup hide the verdict
  try { (await import(join(APAD_DIR, "server", "playbook.ts"))).removePendingRunDirs(tmp); } catch {} // sync runs the stopped servers left
  for (let i = 0; i < 10; i++) { try { rmSync(tmp, { recursive: true, force: true }); break; } catch { await Bun.sleep(500); } }
  for (let i = 0; i < 10; i++) { try { restoreRuntime(); break; } catch { await Bun.sleep(500); } }
}
const failed = results.filter((r) => !r.ok);
const secs = ((performance.now() - t0) / 1000).toFixed(1);
if (fatal || failed.length) {
  console.log(`apad uicheck: FAIL — ${results.length - failed.length}/${results.length} checks passed in ${secs}s; failed: ${[...failed.map((f) => f.name + (f.detail ? ` (${f.detail})` : "")), ...(fatal ? ["fatal: " + fatal] : [])].join("; ")}`);
  process.exit(1);
}
console.log(`apad uicheck: PASS — ${results.length}/${results.length} checks in ${secs}s`);
process.exit(0);
