// D60 update core for ./apad uicheck: an update as its user sees it, in the browser, against an installed copy (made by
// copy.ts) with a server of its own; the swaps and restarts are the real ones.
//  result:  a failed update's sentence with Retry, and a finished one with Undo, are there by themselves after the
//           restart, above any other notice and the Get started list, also in a page opened later, until OK.
//  confirm: the question names the version; another copy made ready while it is open is not put in.
//  form:    the same and an older version are named as that; a server that does not answer is said in plain words.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { makeCopy } from "../server/copy";
import { MANIFEST_NAME as MF, where } from "../server/layout";
import { alive, type Journal, readJournal, saveJournal, upd } from "./swap";
import { startTestServer } from "./test-server";
import { testPort } from "./test-port";

type Check = (name: string, ok: boolean, detail?: string) => void;
const HELD = "web/index.html", MARK = "<!-- ui-check-update: newer -->";

export async function updatePageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "update page"), A = join(S, "APAD"), B = join(S, "newer APAD"), home = join(S, "home"), root = join(S, "projects"), lock = join(S, "held.txt");
  for (const d of [home, root, join(S, "claudecfg")]) mkdirSync(d, { recursive: true });
  for (const d of [A, B]) { const r = makeCopy(d, {}); if (!r.ok) { check("update page: the test's two APAD folders are made", false, r.error); return; } }
  const list = (d: string) => JSON.parse(readFileSync(join(d, MF), "utf8")), save = (d: string, m: unknown) => writeFileSync(join(d, MF), JSON.stringify(m, null, 1) + "\n");
  const as = (d: string, version: string) => save(d, { ...list(d), version, committed: "" }); // the folder as that version
  as(A, "2026-01-10 aaaaaaa");
  const page = join(B, HELD), oldPage = readFileSync(page), newPage = Buffer.from(oldPage.toString("utf8") + MARK + "\n");
  const pageIs = (x: Buffer) => { writeFileSync(page, x); const m = list(B); m.files[HELD] = { ...m.files[HELD], sha256: createHash("sha256").update(x).digest("hex"), size: x.length }; save(B, m); };
  pageIs(newPage);
  const w = where(A), state = w.state, cfg = w.config, fake = join(S, "fake-claude.ts");
  writeFileSync(fake, `const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (a[0] === "auth") { console.log('{"loggedIn":false}'); process.exit(1); }\nsetInterval(() => {}, 1000);\n`); // not signed in: the Get started list shows
  for (const d of [state, dirname(cfg)]) mkdirSync(d, { recursive: true });
  const settings = `## Portal\n- port: ${testPort()}\n- access_token: ${["fake", "update", "page", "token", "0123456789abcdef"].join("-")}\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n- config_dir: ${join(S, "claudecfg")}\n`;
  writeFileSync(cfg, settings);
  const env: Record<string, string> = { ...process.env as any, APAD_TEST: "1", HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off",
    APAD_TEST_SWAP_LOCKFILE: lock, APAD_TEST_SWAP_RETRY_MS: "1500", APAD_CONFIG_POLL_MS: "300", GH_CONFIG_DIR: join(home, "gh") };
  for (const k of ["CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "APAD_PLAYBOOK_DIR", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
  const pidNow = () => { try { return Number(readFileSync(join(state, "apad.pid"), "utf8").trim().split(/\s/)[0]) || 0; } catch { return 0; } };
  const pages: Page[] = [], started = new Set<number>();
  // the new version's server answers a moment before the swapper records the update as done: this one starts in that moment
  const swapping = Bun.spawn([process.execPath, "-e", "await Bun.sleep(120000)", join(upd(A), "swap.ts"), A], { stdout: "ignore", stderr: "ignore", windowsHide: true } as any);
  const placed: Journal = { state: "placed", kind: "update", version: "2026-01-10 aaaaaaa", fromVersion: "2026-01-08 9999999", pid: 0, swapPid: swapping.pid, argv: [], bun: process.execPath, stateDir: state, steps: [], at: new Date().toISOString() };
  saveJournal(A, placed);
  try {
    const s = await startTestServer({ apad: A, config: cfg, state, env, onProc: (p) => started.add(p.pid) }).catch((e) => e as Error);
    if (s instanceof Error) { check("update page: the test server started", false, s.message); return; }
    const open = async () => { const p = await b.page(s.url); pages.push(p); await p.waitFor(`!document.body.classList.contains('locked') && document.getElementById('apad-menu')`, 15000); return p; };
    const stage = async (version: string) => { as(B, version); const r = await fetch(s.base + "/api/update/stage", { method: "POST", headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" }, body: JSON.stringify({ source: B }) }); if (!r.ok) throw new Error(`stage ${version}: ${await r.text()}`); };
    const text = async (p: Page, id: string) => String(await p.ev(`(()=>{const e=document.getElementById('${id}');return e&&e.getClientRects().length?e.innerText.replace(/\\s+/g,' ').trim():''})()`));
    const press = (p: Page, sel: string, label: string) => p.ev(`(()=>{const x=[...document.querySelectorAll('${sel}')].find((e)=>e.textContent==='${label}'&&e.getClientRects().length);if(x)x.click();return !!x})()`);
    // the result note with its buttons, whether anything lies over them, and what stands below it
    const seen = async (p: Page) => JSON.parse(String(await p.ev(`JSON.stringify((()=>{const g=(i)=>document.getElementById(i),n=g('updnote'),vis=(e)=>!!e&&e.getClientRects().length>0;if(!vis(n))return {text:''};
      const r=n.getBoundingClientRect(),under=['topnote','getstarted'].filter((i)=>vis(g(i)));return {text:n.querySelector('span').textContent,buttons:[...n.querySelectorAll('button')].map((x)=>x.textContent),
      free:[...n.querySelectorAll('button')].every((x)=>{const q=x.getBoundingClientRect();return n.contains(document.elementFromPoint(q.x+q.width/2,q.y+q.height/2))}),under,below:under.every((i)=>g(i).getBoundingClientRect().top>=r.bottom)}})())`))) as { text: string; buttons?: string[]; free?: boolean; under?: string[]; below?: boolean };
    const noteIs = (re: string) => `document.getElementById('updnote').getClientRects().length && ${re}.test(document.getElementById('updnote').textContent)`;
    const askIs = (re: string) => `document.getElementById('ask').open && ${re}.test(document.getElementById('ask-text').textContent)`;
    const form = (p: Page) => p.ev(`(()=>{const m=document.getElementById('menu');if(!m.open)document.getElementById('apad-menu').click();document.querySelector('#menu .m-go[data-page=update]').click();document.getElementById('upd-adv').open=true;document.getElementById('upd-folder').click();return 1})()`);
    const ready = async (p: Page, re: string) => { await form(p); await p.waitFor(`!document.getElementById('updf-ready').hidden && ${re}.test(document.getElementById('updf-ready-text').textContent)`, 8000); return text(p, "updf-ready-text"); };
    const p = await open(); // the look at Claude Code after a start ends with a message to every page, which would carry the result too: after it
    for (let i = 0; i < 100; i++) { const c = await (await fetch(s.base + "/api/claude", { headers: { authorization: `Bearer ${s.token}` } })).json().catch(() => ({})) as any; if (c.version) break; await Bun.sleep(200); }
    await Bun.sleep(2500);
    const early = await seen(p); saveJournal(A, { ...placed, state: "done" });
    const told = await p.waitFor(noteIs("/APAD was updated to version 2026-01-10 aaaaaaa/"), 10000);
    check("update page: a page that was open before the update was recorded as done is told the result by itself", early.text === "" && told, JSON.stringify({ early, told }));
    await press(p, "#updnote button", "OK"); await p.waitFor(`document.getElementById('updnote').hidden`, 8000); swapping.kill(); await swapping.exited;

    // ---- the form: an older version, the same one (with and without files to repair), a newer one; no answer ----
    const says: Record<string, string[]> = {};
    for (const [k, v] of [["older", "2026-01-09 bbbbbbb"], ["same", "2026-01-10 aaaaaaa"], ["newer", "2026-01-11 ccccccc"]]) {
      await stage(v); const line = await ready(p, `/^Version ${v}/`); await shot(p, `update-form-${k}`);
      await p.click("#updf-go"); await p.waitFor(askIs(`/${v}/`), 8000); const q = await text(p, "ask-text"); await p.click("#ask-no"); says[k] = [line, q];
    }
    pageIs(oldPage); await stage("2026-01-10 aaaaaaa"); const nothing = await ready(p, "/nothing to update/"); pageIs(newPage);
    check("update page: the version that is ready is named as an older one, as the one already running (with or without files to repair) or as a new one, in the form and in the question, which names it",
      /older than this APAD \(version 2026-01-10 aaaaaaa\)/.test(says.older[0]) && /^Version 2026-01-09 bbbbbbb is older than this APAD/.test(says.older[1]) && /the version this APAD already is, but some program files differ/.test(says.same[0]) && /2026-01-10 aaaaaaa is the version this APAD already is\. .*again\?/.test(says.same[1])
      && /^Version 2026-01-11 ccccccc is ready/.test(says.newer[0]) && /put version 2026-01-11 ccccccc in place\?/.test(says.newer[1]) && /nothing to update/.test(nothing), JSON.stringify({ ...says, nothing }));
    await p.ev(`(()=>{const f=window.fetch;window.__f=f;window.fetch=(u,o)=>String(u).includes('/api/update/stage')?Promise.reject(new TypeError('Failed to fetch')):f(u,o);document.getElementById('updf-source').value='x';document.getElementById('updf-check').click();return 1})()`);
    await p.waitFor(`!document.getElementById('updf-check').disabled && document.getElementById('updf-msg').textContent`, 8000); const msg = await text(p, "updf-msg"); await shot(p, "update-form-not-answering");
    check("update page: Copy and check it while APAD does not answer (it is restarting) says so in plain words, never the browser's own", /^APAD is not answering\./.test(msg) && !/fetch/i.test(msg), msg);
    await p.ev(`window.fetch=window.__f;1`);

    // ---- a failed update: there by itself, above every other notice, also in a page opened later ----
    await stage("2026-01-11 ccccccc"); writeFileSync(lock, HELD);
    await ready(p, "/ccccccc/"); await p.click("#updf-go"); await p.waitFor(askIs("/place\\?/"), 8000); await p.click("#ask-yes");
    const failed = await p.waitFor(noteIs("/in use by another program/"), 60000), first = await seen(p);
    const topSays = `document.getElementById('topnote').getClientRects().length && /settings have errors/.test(document.getElementById('topnote').textContent)`;
    writeFileSync(cfg, settings.replace(/- port: \d+/, "- port: not-a-port")); await p.waitFor(topSays, 15000); // another notice that stays: a mistake in the settings
    const with2 = await seen(p), q = await open(); await q.waitFor(topSays, 10000); await q.waitFor(`document.getElementById('getstarted').getClientRects().length`, 10000);
    const later = await seen(q); await shot(q, "update-failed-first");
    const good = (x: typeof first) => x.text === `${HELD} is in use by another program. Close it, then choose Retry.` && x.buttons?.join() === "Retry,OK" && x.free === true && x.below === true;
    check("update page: a failed update says why, with Retry, by itself after the restart, above the settings notice and the Get started list, also in a page opened later", failed && good(first) && good(with2) && with2.under!.includes("topnote") && good(later) && later.under!.join() === "topnote,getstarted", JSON.stringify({ failed, first, with2, later, top: await text(q, "topnote") }));
    writeFileSync(cfg, settings); rmSync(lock, { force: true }); await p.waitFor(`!(${topSays})`, 15000);

    // ---- another copy made ready while the question is open: refused; asked again, it is named and goes in ----
    await press(p, "#updnote button", "Retry"); const asked = await p.waitFor(askIs("/version 2026-01-11 ccccccc/"), 8000);
    await stage("2026-01-12 ddddddd"); const before = pidNow(); await p.click("#ask-yes");
    const refused = await p.waitFor(`/^The version that was ready has been replaced/.test(document.getElementById('topnote').textContent)`, 10000), still = pidNow() === before && readJournal(A)?.state === "rolledback"; await shot(p, "update-refused-other");
    const refusal = await text(p, "topnote");
    await press(p, "#topnote button", "Restart to update"); const named = await p.waitFor(askIs("/version 2026-01-12 ddddddd/"), 8000);
    check("update page: another version made ready while the question is open is not put in: refused in a sentence, and asked again by its name", asked && refused && still && named, JSON.stringify({ asked, refused, still, named, refusal }));
    await p.click("#ask-yes");
    const done = await p.waitFor(noteIs("/APAD was updated to version 2026-01-12 ddddddd/"), 60000), d1 = await seen(p), other = await q.waitFor(noteIs("/APAD was updated to version/"), 30000); await shot(p, "update-done");
    const fresh = await p.ev(`[...document.childNodes].some((n)=>n.nodeType===8&&'${MARK}'.includes(n.data))`);
    await press(p, "#updnote button", "OK"); const gone = await p.waitFor(`document.getElementById('updnote').hidden`, 8000), goneThere = await q.waitFor(`document.getElementById('updnote').hidden`, 8000);
    const r = await open(); await r.waitFor(`document.getElementById('getstarted').getClientRects().length`, 10000); const none = (await seen(r)).text === "";
    check("update page: a finished update says so with Undo, by itself, in every open page, on the new version's page; after one OK it is gone there and in a page opened later", done && d1.buttons?.join() === "OK,Undo last update" && d1.free === true && d1.below === true && other && fresh === true && gone && goneThere && none, JSON.stringify({ done, d1, other, fresh, gone, goneThere, none }));
  } catch (e) { check("update page: the checks ran to the end", false, String((e as Error).stack ?? e).slice(0, 600)); }
  finally {
    swapping.kill();
    for (const p of pages) await p.close().catch(() => {});
    started.add(pidNow()); const sw = readJournal(A)?.swapPid ?? 0;
    for (let i = 0; i < 100 && sw && alive(sw); i++) await Bun.sleep(100); // a finished swapper ends by itself
    started.add(pidNow());
    for (const pid of started) if (pid) { if (process.platform === "win32") Bun.spawnSync(["taskkill", "/PID", String(pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" }); else try { process.kill(pid, "SIGTERM"); } catch {} }
    for (let i = 0; i < 50 && [...started].some(alive); i++) await Bun.sleep(100);
  }
}
