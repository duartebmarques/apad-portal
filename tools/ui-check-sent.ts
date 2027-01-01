// Work that this computer sent itself (D96 g), in the browser: a real server, a project whose second working folder pushes, and another
// device's clone. Project settings have a quiet button beside the calm line and nothing on the page raises an alarm; pressed, it brings the
// work in, after a question while a session works there. A part of ./apad uicheck; alone: bun tools/ui-check-sent.ts [--shots DIR]
import "./help";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { NO_AGENTS, testGit } from "./suite";
import { startTestServer } from "./test-server";
import { measure } from "./ui-check-notes";
import { barSays, cardSays, closeProject, connected, EVENTS_INIT, menuButton, menuNews, openProjectSettings, pageSays, projectCare, projectKnown, settingsCare } from "./ui-panel";
import { until } from "./wait";

type Check = (name: string, ok: boolean, detail?: string) => void;
const J = JSON.stringify, SIZES = [["desktop", 1280, 800, false], ["phone", 390, 844, true], ["phone360", 360, 780, true]] as const;
const LINE = "Git: Newer work that was sent from this computer is not in this folder yet.", GET = "Get the newer version";

export async function sentPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "sent page"), home = join(S, "home"), root = join(S, "projects"), up = join(S, "up.git"), shop = join(root, "shop"), second = join(S, "second"), far = join(S, "far");
  let proc: Bun.Subprocess | null = null, p: Page | null = null;
  const g = (d: string, ...a: string[]) => testGit(["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", "-c", "protocol.file.allow=always", ...a]).out;
  const save = (d: string, f: string, text = `${f}\n`) => { writeFileSync(join(d, f), text); g(d, "add", "-A"); g(d, "commit", "-qm", f); g(d, "push", "-q", "origin", "HEAD:main"); };
  const mine = (f: string) => { g(second, "reset", "-q", "--hard", "origin/main"); save(second, f); }, has = (f: string) => existsSync(join(shop, f));
  try {
    for (const d of [home, root]) mkdirSync(d, { recursive: true });
    g(S, "init", "-q", "--bare", "-b", "main", up); g(S, "clone", "-q", up, far); save(far, "plan.txt", "one\n"); g(S, "clone", "-q", up, shop); g(shop, "config", "core.autocrlf", "false"); g(shop, "worktree", "add", "-q", "-b", "work", second);
    const fake = join(S, "fake-claude.ts"), cfg = join(S, "cfg.md"); writeFileSync(fake, `${NO_AGENTS}if (process.argv.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (process.argv[2] === "auth") { console.log('{"loggedIn":true}'); process.exit(0); }\nsetInterval(() => {}, 1000);\n`);
    writeFileSync(cfg, `## Portal\n- port: 0\n- remote_control: no\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n`);
    const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, APAD_TEST: "1", APAD_TEST_GH: "none", APAD_NO_FETCH: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" };
    for (const k of ["CLAUDE_CONFIG_DIR", "APAD_PLAYBOOK_DIR", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
    mine("one.txt");
    const srv = await startTestServer({ config: cfg, state: join(S, "state"), env, onProc: (x) => { proc = x; } }), q = p = await b.page(`${srv.base}/?token=${encodeURIComponent(srv.token)}`, EVENTS_INIT);
    const call = async (m: string, u: string, body?: unknown) => (await (await fetch(srv.base + u, { method: m, headers: { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) })).json()) as any;
    await q.waitFor(`${menuButton}&&!document.body.classList.contains('locked')&&${connected}&&${projectKnown("shop")}`, 20000);
    const path = (await call("GET", "/api/projects")).projects.find((x: any) => x.name === "shop").path, look = () => call("GET", `/api/git?force=1&path=${encodeURIComponent(path)}`);
    const size = async (w: number, h: number, mobile: boolean) => { await q.viewport(w, h, mobile ? 2 : 1, mobile); await q.waitFor(`innerWidth===${w}`); };
    const line = `document.getElementById('launch-gitstate')`, own = `${line}.querySelector('button')`, block = `document.querySelector('#launch-problems [data-k="fix:newer"]')`, T = `document.getElementById('launch-problems').innerText`;
    /** every place that tells of a project's git outside that line: "" = none does; the block of the safety checks is another matter */
    const loud = `[[...document.querySelectorAll('#launch .prob')].filter((e)=>e.checkVisibility()&&!e.querySelector('[data-k="gate:go"]')).length?'a block':'',document.getElementById('topnote').checkVisibility()?'a note: '+document.getElementById('topnote').innerText:'',${settingsCare},${cardSays},${menuNews},${barSays}].filter((x)=>/block|note|newer|server|git/i.test(x)).join(' ; ')`;
    const calm = async (said: string) => q.waitFor(`document.getElementById('launch').open&&!${line}.hidden&&${line}.querySelector('span').textContent===${J(said)}`, 20000);
    const open = async () => { await q.ev(`${closeProject};1`); const care = await q.ev(projectCare("shop")); await q.ev(`${openProjectSettings("shop")};1`); await look(); return care; };

    // ---- the line and its button, nothing else ----
    const care = await open(), there = await calm(LINE) && await q.waitFor(`!!${own}&&!document.querySelector('#launch .launch-looks')`, 20000);
    const quiet = await q.ev(`(()=>{const b=${own};if(!b)return 'no button';const e=document.createElement('i');e.style.background='var(--accent)';document.body.append(e);const lime=getComputedStyle(e).backgroundColor;e.remove();return [b.textContent,b.title,getComputedStyle(b).backgroundColor===lime?'leading':'quiet'].join('|')})()`), alarm = await q.ev(loud), bad: string[] = [];
    for (const [s, w, h, mobile] of SIZES) { await size(w, h, mobile); await q.ev(`${line}.scrollIntoView({block:'center'});1`); const m = String(await q.ev(measure("launch"))).split(" ; ").filter((x) => x && !/^words: git$/i.test(x) /* the line's own name */).join(" ; "); if (m) bad.push(`${s}: ${m}`); await shot(q, `sent-here-${s}`); } await size(1280, 800, false);
    check("Project settings, work that this computer sent itself: one calm line with a quiet button, and no block, no note, nothing in the project's row, the bar or the menu", there && quiet === `${GET}|Brings it into this folder. Nothing of yours is overwritten.|quiet` && care === "" && alarm === "", J({ there, quiet, care, alarm }));
    check("the same at 1280, 390 and 360 px: nothing wider than the screen or over another control, controls 44 px high on a phone, contrast 4.5:1", there && !bad.length, bad.join("\n"));

    // ---- pressed ----
    const press = () => q.ev(`(()=>{const b=${own};if(!b)return 0;b.focus();b.click();return 1})()`), focus = `(()=>{const a=document.activeElement;return document.getElementById('launch').contains(a)&&a.matches('button')&&a.checkVisibility()?a.textContent:''})()`, came = `/^Git: Up to date with origin\\/main/.test(${line}.textContent)&&!${own}`;
    await press(); const here = await until(() => has("one.txt"), 20000), done = await q.waitFor(came, 20000), at = await q.ev(focus), after = await q.ev(loud); await shot(q, "sent-here-came");
    check("pressed, the folder has the newer version, the line says up to date, and the focus stays on a button of the dialog", here && done && !!at && after === "", J({ here, done, at, after, line: await q.ev(`${line}.textContent`) }));

    // ---- a file git does not know is in the way ----
    mine("two.txt"); writeFileSync(join(shop, "two.txt"), "mine\n"); await open(); await calm(LINE); await press(); const no = await q.waitFor(`/^The newer version did not come in/.test(${T})&&!!${own}`, 20000), kept = has("two.txt") && readFileSync(join(shop, "two.txt"), "utf8") === "mine\n"; await shot(q, "sent-here-refused"); rmSync(join(shop, "two.txt"));
    check("where a file of the user's is in the way nothing is overwritten: the reason is said in the dialog, and the button stays", no && kept, J({ no, kept, says: await q.ev(T) }));

    // ---- while a session works there ----
    await q.ev(`${closeProject};1`); const id = (await call("POST", "/api/sessions", { path })).session.id; await q.waitFor(`window.apad.attachId(${J(id)})`, 20000); await look(); const menu = await q.ev(pageSays("Git")), bar = await q.ev(loud); await open(); await calm(LINE);
    await press(); const asks = await q.waitFor(`document.getElementById('ask').open&&document.getElementById('ask-title').textContent==='Get the newer version now?'&&/A session is working in this folder\\..*nothing of yours is overwritten\\./.test(document.getElementById('ask-text').textContent)`, 20000);
    await q.ev(`document.getElementById('ask-no').click();1`); const not = !has("two.txt") && await q.waitFor(`!document.getElementById('ask').open&&!!${own}`); await press(); await q.waitFor(`document.getElementById('ask').open`); await q.ev(`document.getElementById('ask-yes').click();1`); const yes = await until(() => has("two.txt"), 20000) && await q.waitFor(came, 20000), stays = await q.ev(focus);
    check("while a session works there: nothing in its bar or menu, the button asks first, No changes nothing, yes brings it in", menu === "" && bar === "" && asks && not && yes && !!stays, J({ menu, bar, asks, not, yes, stays })); await call("POST", `/api/sessions/${id}/kill`, {});

    // ---- changes here that are not saved ----
    mine("three.txt"); writeFileSync(join(shop, "plan.txt"), "mine\n"); await open(); const dirty = await calm(`${LINE} 1 file here has changes that are not saved in the project's history yet (new files are not counted). It can come in once they are saved.`), none = await q.ev(`!${own}&&!${block}`), still = await q.ev(loud); await shot(q, "sent-here-unsaved");
    check("with changes here that are not saved there is no button, and the line says when it can come in", dirty && none === true && still === "" && !has("three.txt"), J({ dirty, none, still, line: await q.ev(`${line}.textContent`) })); g(shop, "checkout", "-q", "--", "plan.txt");

    // ---- from elsewhere: as before ----
    g(shop, "merge", "-q", "--ff-only", "origin/main"); g(far, "pull", "-q", "--ff-only"); save(far, "four.txt"); await open(); const other = await q.waitFor(`/A newer version is on the project's server/.test(${T})&&!!${block}&&${block}.matches('.primary')&&!${own}&&${line}.hidden`, 20000); await shot(q, "sent-elsewhere");
    check("work from elsewhere is still said in a block with its leading button, and the line has none", other, J({ says: await q.ev(T), line: await q.ev(`${line}.textContent`) }));
  } catch (e) { check("the checks of work sent from this computer ran to the end", false, String((e as Error).stack ?? e).slice(0, 600)); }
  finally { await p?.close().catch(() => {}); if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uisent-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await sentPageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  process.exit(bad ? 1 : 0);
}
