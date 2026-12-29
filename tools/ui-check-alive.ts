// D123 (p) for ./apad uicheck: the page of an APAD that stands still. Its connections stay open then, so only an answer that
// does not come tells it.
//  clock:   web/alive.js with a made-up clock: silence is said after its time and not before; an answer of any kind, also a
//           refusal, a slow one, another message of the server, a request that fails at once, a hidden page, a lost connection
//           and a computer that slept say nothing.
//  server:  a real server that is healthy, then caught in a loop, then goes on: the line with what to do on a wide screen and
//           on a phone, without the words of a lost connection, gone by itself with the first answer.
import "./help";
import { NO_AGENTS } from "./suite";
import { never, until } from "./wait";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { safetyAnswered } from "./safety-answered";
import { startTestServer } from "./test-server";
import { hidePanel, menuButton, openMenu, openMenuPage } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify, WEB = resolve(import.meta.dir, "..", "web");

/** The page's watch on a made-up clock: `step` seconds pass, one look each. */
function watch() {
  const make = new Function(`${readFileSync(join(WEB, "alive.js"), "utf8")}; return apadAlive;`)() as (o: object) => { tick(now: number): void; heard(): void };
  const said: string[] = [], open: { ok: () => void; no: () => void; signal: AbortSignal }[] = [], s = { on: true, gone: false, t: 1_000_000, asked: 0, how: "answers" as "answers" | "silent" | "fails" };
  const w = make({ on: () => s.on, gone: () => s.gone, silent: (since: number) => said.push(`silent ${Math.round((s.t - since) / 1000)}`), back: () => said.push("back"),
    ask: (signal: AbortSignal) => { s.asked++; return s.how === "answers" ? Promise.resolve() : s.how === "fails" ? Promise.reject(new TypeError("refused")) : new Promise<void>((ok, no) => open.push({ ok, no: () => no(new Error("over")), signal })); } });
  const step = async (n: number, ms = 1000) => { for (let i = 0; i < n; i++) { s.t += ms; w.tick(s.t); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); } };
  return { s, said, open, w, step };
}
async function clockChecks(check: Check) {
  const a = watch(); await a.step(600); const calm = a.s.asked; a.s.how = "silent"; while (a.s.asked === calm) await a.step(1); const at = a.s.asked; await a.step(28); const before = a.said.length; await a.step(4); const now = [...a.said]; await a.step(300); const once = a.said.length; a.open.at(-1)!.ok(); a.s.how = "answers"; await a.step(2);
  check("no answer, by the clock: a healthy APAD is asked about every half minute and nothing is said; one that stands still is said after half a minute of silence, not before, and once; its first answer takes it back", calm >= 18 && calm <= 20 && at === calm + 1 && before === 0 && /^silent (29|3[01])$/.test(now[0] ?? "") && now.length === 1 && once === 1 && a.said.join().endsWith("back") && a.said.length === 2, J([calm, at, before, now, once, a.said]));
  const quiet: Record<string, string[]> = {}, run = async (name: string, f: (x: ReturnType<typeof watch>) => Promise<void>) => { const x = watch(); await x.step(5); await f(x); quiet[name] = [...x.said]; };
  await run("a slow answer", async (x) => { x.s.how = "silent"; for (let i = 0; i < 6; i++) { await x.step(50); x.open.at(-1)?.ok(); await x.step(1); } });
  await run("another message meanwhile", async (x) => { x.s.how = "silent"; for (let i = 0; i < 20; i++) { await x.step(20); x.w.heard(); } });
  await run("a request that fails at once", async (x) => { x.s.how = "fails"; await x.step(300); });
  await run("slept, once and again", async (x) => { x.s.how = "silent"; for (let i = 0; i < 6; i++) { await x.step(50); await x.step(1, 3600_000); } });
  await run("the clock set back", async (x) => { x.s.how = "silent"; await x.step(50); await x.step(1, -600_000); await x.step(50); });
  await run("a hidden page", async (x) => { x.s.how = "silent"; await x.step(50); x.s.on = false; await x.step(600); x.s.on = true; await x.step(50); });
  await run("a lost connection", async (x) => { x.s.how = "silent"; await x.step(50); x.s.on = false; x.s.gone = true; await x.step(600); });
  const old = watch(); old.s.how = "silent"; await old.step(50); await old.step(1, 60_000); const over = old.open[0].signal.aborted; await old.step(40); const pending = old.open.filter((r) => !r.signal.aborted).length;
  check(`no answer, by the clock: nothing is said for ${Object.keys(quiet).join(", ")}; a computer that woke gets the whole time again, and no request of before is left open`, Object.values(quiet).every((x) => !x.length) && over && pending === 1, J([quiet, over, pending]));
  const h = watch(); h.s.how = "silent"; await h.step(70); h.s.on = false; await h.step(100); const kept = [...h.said]; h.s.on = true; await h.step(2); const again = h.open.length; h.s.on = false; h.s.gone = true; await h.step(3); h.s.on = true; h.s.gone = false; h.s.how = "answers"; await h.step(40);
  check("no answer, by the clock: said once, it stays while the page is out of sight, and is asked again as soon as it is seen; when the connection is lost the page's other words take over", kept.length === 1 && again >= 2 && h.said.length === 1, J([kept, again, h.said]));
}

export async function alivePageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; apadDir: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o; await clockChecks(check);
  const S = join(o.tmp, "alive"), home = join(S, "home"), st = join(S, "state"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts"), hold = join(S, "hold");
  for (const d of [home, st, join(root, "greenhouse")]) mkdirSync(d, { recursive: true });
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);
if (a.includes("--version")) { console.log("2.1.340 (Claude Code)"); process.exit(0); }
if (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings"); process.exit(0); }
process.stdout.write("> The watering plan for next week, please\\r\\n"); setInterval(() => {}, 1000);
`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n`); writeFileSync(hold, "");
  const env: Record<string, string> = { ...process.env as any, APAD_TEST: "1", APAD_TEST_GH: "none", APAD_TEST_FAULT: "loop", APAD_TEST_STALL_HOLD: hold, APAD_TEST_LOOK_MS: "50", APAD_TEST_LOOK_SHARE: `${hold}.share`, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" };
  if (!existsSync(join(o.apadDir, "agentic-pipeline-playbook", "templates", "project"))) env.APAD_PLAYBOOK_DIR = join(o.apadDir, "server", "fixtures", "playbook");
  for (const k of ["CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "APAD_USAGE_DIR", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
  let proc: Bun.Subprocess | null = null; const pages: Page[] = [];
  try {
    safetyAnswered(st, cfg); writeFileSync(join(st, "remote-control-notice-seen"), "seen\n");
    const s = await startTestServer({ config: cfg, state: st, env, onProc: (p) => { proc = p; } }), call = async (m: string, path: string, body?: unknown) => (await (await fetch(s.base + path, { method: m, headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" }, body: body === undefined ? undefined : J(body) })).json().catch(() => null)) as any;
    const id = (await call("POST", "/api/sessions", { path: join(root, "greenhouse") })).session.id as string;
    const page = async (w: number, h: number, d: number, mobile: boolean) => { const p = await b.page(`${s.base}/?token=${encodeURIComponent(s.token)}`); pages.push(p); await p.viewport(w, h, d, mobile); await p.waitFor(`${menuButton} && !document.body.classList.contains('locked')`, 10000); await p.waitFor(`window.apad.attachId(${J(id)})`, 10000); if (mobile) await p.ev(`(()=>{${hidePanel};return 1})()`); await p.ev(`(()=>{window.apad.alive.pace(300,2500);window.__asks=0;const f=window.fetch;window.fetch=(u,o)=>{if(String(u)==='/api/alive')window.__asks++;return f(u,o)};return 1})()`); return p; };
    const SAID = `[document.getElementById('panel-lost').hidden?'':document.getElementById('panel-lost').innerText.replace(/\\s+/g,' ').trim(),document.getElementById('bar-say').textContent,document.getElementById('gone-say').textContent,document.body.classList.contains('offline')]`, said = async (p: Page) => JSON.parse(String(await p.ev(`JSON.stringify(${SAID})`))) as [string, string, string, boolean];
    // a page is asked for only while it is in sight, and a browser shows one at a time: each in its turn
    const wide = await page(1280, 800, 1, false); await wide.send("Page.bringToFront"); await wide.waitFor(`window.__asks>=4`, 20000); const well = await said(wide);
    const phone = await page(390, 844, 2, true);
    writeFileSync(`${hold}.share`, "99"); writeFileSync(`${hold}.go`, ""); await wide.send("Page.bringToFront");
    const stuck = await wide.waitFor(`/^APAD does not answer/.test(document.getElementById('panel-lost').innerText)`, 30000), w1 = await said(wide); await shot(wide, "apad-does-not-answer-1280");
    await phone.send("Page.bringToFront"); const stuckPhone = await phone.waitFor(`/^APAD does not answer/.test(document.getElementById('bar-say').textContent)`, 30000), p1 = await said(phone), cut: unknown[] = [], here: unknown[] = [], HERE = `(()=>{const e=document.getElementById('lost-here'),r=e.getBoundingClientRect(),b=document.getElementById('bar-who').getBoundingClientRect();return e.checkVisibility()&&r.top>=b.bottom-1&&r.left>=0&&r.right<=innerWidth?e.innerText.replace(/\\s+/g,' ').trim():''})()`, wideHere = await wide.ev(HERE);
    for (const [w, h, d] of [[390, 844, 2], [360, 740, 3]] as const) { await phone.viewport(w, h, d, true); await Bun.sleep(200); if (w === 360) await shot(phone, `apad-does-not-answer-${w}`); here.push(await phone.ev(HERE)); const m = JSON.parse(String(await phone.ev(`JSON.stringify((()=>{const e=document.getElementById('bar-say');return [e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight]})())`))); if (m[0] > 1 || m[1] > 1) cut.push([w, m]); }
    await phone.ev(`document.body.classList.add('panel-open');1`); await Bun.sleep(400); await shot(phone, "apad-does-not-answer-list-of-projects-360");
    rmSync(`${hold}.share`); rmSync(hold); const freed = await phone.waitFor(`!document.body.classList.contains('offline')&&document.getElementById('panel-lost').hidden`, 30000); await wide.send("Page.bringToFront"); const back = await wide.waitFor(`!document.body.classList.contains('offline')&&document.getElementById('panel-lost').hidden`, 30000), w2 = await said(wide), hereAfter = await phone.ev(HERE);
    check("an APAD caught in a loop, its connections open: while it is healthy the page says nothing; then it says that APAD does not answer and what to do (on a phone in the bar, whole, under the title of the session with what to do, and in the list of projects), a screen reader hears it, and nothing speaks of a lost connection; with the first answer it is gone by itself",
      well[0] === "" && !well[3] && stuck && /^APAD does not answer ?Nothing came from it since .+\. Double-click APAD and choose Restart APAD\. ?Its running sessions stop then; you can resume them\. If it answers again before, this page goes on by itself\.$/.test(w1[0]) && w1[3] && /^APAD does not answer\. Nothing came/.test(w1[2]) && !/Not connected/.test(J([w1, p1])) && stuckPhone && /If this device is online, double-click APAD on the computer|If this phone is online, double-click APAD on the computer/.test(p1[2]) && !cut.length && here.length === 2 && here.every((x) => /^APAD does not answer Nothing came from it since .+ double-click APAD on the computer and choose Restart APAD\./.test(String(x))) && wideHere === "" && hereAfter === "" && freed && back && w2[0] === "" && w2[2] === "APAD answers again.", J({ well, stuck, w1, stuckPhone, p1, cut, here, wideHere, hereAfter, freed, back, w2 }));
    // that hang, as the page shows it: its summary and its message are about the same work of APAD's
    await until(async () => (await call("GET", "/api/reports")).rows.length > 0); const row = (await call("GET", "/api/reports")).rows[0];
    await wide.ev(`(()=>{${openMenu};return 1})()`); await Bun.sleep(300); await wide.ev(`(()=>{${openMenuPage("reports")};return 1})()`); await wide.waitFor(`document.querySelector('#rep-list .rep-line')`, 8000);
    await wide.ev(`document.querySelector('#rep-list .rep-line').click();1`); await wide.waitFor(`document.querySelector('#rep-list .rep-pv-ask')`, 8000); await shot(wide, "a-real-hang-looked-at-1280"); await wide.ev(`document.querySelector('#rep-list .rep-pv-ask').click();1`); const shown = await wide.waitFor(`document.querySelector('#reports-sec .rep-read')`, 15000);
    const hang = JSON.parse(String(await wide.ev(`(()=>{const l=document.querySelector('#reports-sec .rep-read').closest('li'),of=(k)=>{const d=[...l.querySelectorAll('.rep-read > div')].find((x)=>x.querySelector('dt').textContent===k);return d?[...d.querySelectorAll('dd > span')].map((x)=>x.textContent):[]};for(const d of l.querySelectorAll('.rep-pv-fold'))d.open=true;return JSON.stringify({title:l.querySelector('.rep-t').textContent,says:l.querySelector('.rep-pv-first').textContent,flow:of('What APAD was doing'),steps:of('Its last steps, oldest first'),sign:of('How it showed'),body:l.querySelector('.rep-pv-body').textContent})})()`))); await shot(wide, "a-real-hang-its-report-1280");
    check("the report of that hang: the entry's title and summary and the message name the same flow, step and sign, those of the loop that was planted", shown && row.count === 1 && row.about.flow === "notes-round" && hang.title === "APAD got stuck" && /What it was doing: syncing private notes\./.test(hang.says) && hang.flow.join() === "Syncing private notes" && /^Syncing private notes: sync, /.test(hang.steps.at(-1)) && hang.sign.join() === "One step repeats without end" && /\| flow \| notes-round \|/.test(hang.body), J({ row, hang }));
    const again: unknown[] = []; await wide.send("Network.enable");
    for (const f of ["app.js", "app.css"]) {
      await wide.send("Network.setBlockedURLs", { urls: [`*/${f}`] }); const lost = await wide.reload(); await wide.ev("window.__old=1");
      await wide.send("Network.setBlockedURLs", { urls: [] }); again.push(lost && await wide.waitFor(`!window.__old&&window.apad&&!document.body.classList.contains('locked')`));
    }
    await wide.send("Network.setBlockedURLs", { urls: ["*/addon-webgl.js"] }); await wide.reload("window.apad?.up"); await wide.ev("window.__old=1"); const stays = await never(async () => (await wide.ev("window.__old")) !== 1, 4000);
    check("a page that did not get its styles, or a script it needs, loads itself again; one that started without a script it can do without stays", again.every(Boolean) && stays, J([again, stays]));
  } catch (e) { check("an APAD that does not answer: the checks ran to the end", false, String((e as Error).stack ?? e)); }
  finally { rmSync(hold, { force: true }); for (const p of pages) await p.close().catch(() => {}); const pr = proc as Bun.Subprocess | null; if (pr) { pr.kill("SIGTERM"); await until(() => pr.exitCode !== null || pr.signalCode !== null); if (pr.exitCode === null && pr.signalCode === null) pr.kill("SIGKILL"); } }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uialive-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null;
  const b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await alivePageChecks({ b, tmp, apadDir: resolve(import.meta.dir, ".."), check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); },
      shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
