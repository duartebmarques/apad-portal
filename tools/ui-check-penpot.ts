// D135 for ./apad uicheck, also alone (`bun tools/ui-check-penpot.ts [--shots DIR]`, ~15 s): the mockups in Penpot as their
// user sees them, against a real server and a stand-in Penpot: the token entered once in Sign-in & secrets, which says what
// it opens and where the mockups go; then the project's line by itself, its way to Penpot, and why one waits.
import "./help";
import { NO_AGENTS } from "./suite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MOCKUPS } from "../server/penpot";
import { penpotStandIn } from "./penpot-standin";
import { startTestServer } from "./test-server";
import type { launchBrowser, Page } from "./ui-shot";
import { projectKnown, openProjectSettings, closeProject, openMenu, menuEntry, openMenuPage } from "./ui-panel";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify;

export async function penpotPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "penpot"), home = join(S, "home"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts"), at = join(root, "garden", ...MOCKUPS.split("/")), TOKEN = ["fake", "penpot", "page", "0123456789"].join("-"), pen = penpotStandIn(TOKEN);
  for (const d of [home, at, join(root, "plain")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(at, "beds.html"), `<!DOCTYPE html><meta charset="utf-8"><main id="stage"><h1>Beds</h1></main>`);
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings"); process.exit(0); }\nsetInterval(() => {}, 1000);\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n- config_dir: ${home}\n## Penpot\n- penpot_url: ${pen.url}\n`);
  let proc: Bun.Subprocess | null = null, p: Page | null = null;
  try {
    // USERPROFILE stays: Edge does not answer when it names a folder without the user's own AppData
    const srv = await startTestServer({ config: cfg, state: join(S, "state"), onProc: (x) => { proc = x; }, env: { ...process.env, HOME: home, APAD_TEST: "1", APAD_TEST_PENPOT_LIB: pen.lib, APAD_NO_FETCH: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    p = await b.page(`${srv.base}/?token=${encodeURIComponent(srv.token)}`); const pg = p, line = `document.getElementById('launch-mockups')`, text = async () => String(await pg.ev(`${line}.textContent`));
    const open = async (n: string) => { await pg.waitFor(projectKnown(n), 20000); await pg.ev(`(()=>{for(const d of document.querySelectorAll('dialog'))if(d.open)d.close();${openProjectSettings(n)};return 1})()`); };
    await open("garden"); await Bun.sleep(500); const none = await pg.ev(`${line}.hidden`), asked = pen.seen.length;
    await pg.ev(`(()=>{${closeProject};${menuEntry("signin")}||0;${openMenu};${openMenuPage("settings")};return 1})()`); await pg.waitFor(`document.getElementById('secret-penpot_token')`, 10000); await pg.ev(`${openMenuPage("signin")}; 1`);
    const row = String(await pg.ev(`document.querySelector('#secrets li[data-key="penpot_token"]').textContent`)); await pg.ev(`document.getElementById('secrets-more').open=true; document.getElementById('secret-penpot_token').scrollIntoView({block:'center'}); 1`); await shot(pg, "penpot-token");
    await pg.ev(`(()=>{const i=document.getElementById('secret-penpot_token');i.value=${J(TOKEN)};i.closest('li').querySelector('button').click();return 1})()`); const saved = await pg.waitFor(`/^Penpot token saved\\. APAD now puts the mockups/.test(document.getElementById('secrets-msg').textContent)`, 10000);
    check("mockups in Penpot: without a token no line and no request; the token's row says what it opens and where the mockups go; saving it is the whole setup", none === true && asked === 0 && /sent to design\.penpot\.app/.test(row) && /whole Penpot account/.test(row) && saved, J([none, asked, row, saved]));
    await open("garden"); const done = await pg.waitFor(`/^Mockups in Penpot: 1, open\\.$/.test(${line}.textContent)`, 60000), href = String(await pg.ev(`${line}.querySelector('a')?.href`)); await shot(pg, "penpot-line");
    check("mockups in Penpot: the project's line says how many are there, with the way to them, and offers nothing else", done && href.startsWith(`${pen.url}/#/dashboard/files?team-id=team-1&project-id=project-`) && (await pg.ev(`${line}.querySelectorAll('button').length`)) === 0, J([await text(), href, done ? "" : srv.log().slice(-900)]));
    await open("plain"); await Bun.sleep(500); check("mockups in Penpot: a project without mockups has no line", (await pg.ev(`${line}.hidden`)) === true, await text());
    pen.setMode(/get-profile/, "500"); writeFileSync(join(at, "tools.html"), `<main id="stage"><p>Tools</p></main>`); 
    // the dialog's own question is answered only after the news: that older answer must not take its place
    await pg.ev(`(()=>{const f=window.fetch;window.__late=[];window.fetch=async(u,x)=>{const a=await f(u,x);if(!String(u).includes('/api/penpot'))return a;const t=await a.text();return new Promise((go)=>window.__late.push(()=>{go(new Response(t,{status:a.status,headers:a.headers}));setTimeout(()=>window.__came=1,50)}))};return 1})()`);
    await open("garden"); const asks = await pg.waitFor(`window.__late.length>0`, 20000); await fetch(`${srv.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, body: J({ path: join(root, "garden") }) });
    const waits = await pg.waitFor(`/^Mockups in Penpot: 1, open\\. Penpot has a problem of its own just now\\. APAD tries again after the session's next answer\\.$/.test(${line}.textContent)`, 60000); await shot(pg, "penpot-waits"); check("mockups in Penpot: when one waits, the open dialog's line says why by itself", waits, await text());
    const before = await text(); await pg.ev(`window.__late.forEach((go)=>go()),1`); const came = await pg.waitFor(`window.__came===1`, 10000); check("mockups in Penpot: an answer that is older than the news and comes after it changes nothing", asks && came && await text() === before, J([asks, came, before, await text()]));
  } catch (e) { check("mockups in Penpot: the page checks ran to the end", false, String((e as Error).stack ?? e)); }
  finally { await p?.close?.(); if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } pen.stop(); }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, rmSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uipenpot-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try { await penpotPageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } }); }
  finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
