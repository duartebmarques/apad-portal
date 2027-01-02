// ./apad ui-tour [--out DIR] [--only desktop|phone|small] [--shots REGEX] [--pictures] — screenshots for the UX critic (playbook agents/ux/skills/screen-review.md).
// D76: also every dialog, every page of the APAD menu and each confirmation open, scrolled to the end (`-partNofM`).
// Headless (no window on the desktop, no model request): its own server on a free port with temp state, a stand-in
// Claude Code that answers `--version`, `--help`, `auth status` and `-p /usage` (D71) and shows a still screen as a
// session, seeded projects and sessions. Writes <screen>-<state>-<size>.png (desktop 1280×800, phone 390×844 DPR 2)
// and tour.txt (what each shot shows). `--pictures`: only the healthy sample state, and its two shots for the front page
// are written to .github/pictures (tools/pictures.ts); `--part work`: only the Work page (D139); `--text` prints the words on the healthy screens. On Windows the same run gives the Windows rendering (fonts, scaling).
import "./help";
import { safetyAnswered } from "./safety-answered";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { CONTRAST, GROUNDS } from "./contrast";
import { launchBrowser, type Page } from "./ui-shot";
import { shownOf } from "../server/news";
import { NOT_THE_PAGE } from "../server/reports-api";
import { COVERAGE_COLLECT, COVERAGE_INIT, COVERAGE_SCAN, coverageReport, type CovEntry } from "./ui-coverage";
import { quietNetSelf } from "../server/os";
import { startTestServer } from "./test-server";
import { runtimeBack } from "./runtime-back";
import { until } from "./wait";
import { HOMES, SCREEN, session, STAGE_INIT, staged, works } from "./ui-panel-states";
import { NOTES_FIX } from "../server/say";
import { LONG, safetyFor, stage, STATES, unstage, type NotesState } from "./ui-notes-states";
import { COMPUTER_ROWS, HEALTHY_ROWS, NOT_HEALTHY, PICTURE_CAP, PICTURE_DIR, PICTURES, SAMPLE_PROJECTS, SAMPLE_SCREEN } from "./pictures";
import { panelLost, barSays, openSession, pageSays, pressPage, openPageMenu, closeSmallMenu, pressPanelButton, panelIsOpen, openPanel, closePanel, showPanel, hidePanel, askAgain, sessionRows, under, openSessionRow, pressAct, pressNewProject, usageFoot, usageNear, openProjectSettings, PROJECT_DIALOG, projectDialogOpen, closeProject, menuButton, openMenu, MENU_ENTRIES, openMenuPage, ruleOf, undoRuleOf, seeRuleOf, undoAllRules, undoneSays, rulesNotices, openUsage, pressHaveOne, pressAddProject, ruleState, ruleButton, openRuleOf, openWork, projectRows, toList, EVENTS_INIT, showPast, hidePast } from "./ui-panel";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; // a test run: the test switches (server/testswitch.ts) are honoured here and in the servers it starts
process.env.APAD_HUD_AUTO ??= "off";

const APAD_DIR = resolve(import.meta.dir, "..");
const restoreRuntime = runtimeBack(APAD_DIR);
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uitour-")));
const out = resolve(arg("--out") ?? join(tmpdir(), `apad-ui-tour-${Date.now()}`));
const match = arg("--shots") ? new RegExp(arg("--shots")!) : null; // only the shots whose name fits, for iterating: what they show is set up all the same, and the coverage is not judged
const pictures = process.argv.includes("--pictures"), only = pictures ? undefined : arg("--only"); // both sizes for the pictures
mkdirSync(out, { recursive: true });
const WIN = process.platform === "win32", part = arg("--part");
if (part && part !== "work") { console.error("ui-tour: --part knows: work"); process.exit(2); }

// ---- fixture: projects, a missing root (a sidebar notice), the stand-in Claude Code ----
const root = join(tmp, "Projects"), cfgDir = join(tmp, "claudecfg"), scen = join(tmp, "usage.txt");
for (const n of ["apad", "website", "data-tools", "a-project-with-a-rather-long-folder-name", "notes-app"]) mkdirSync(join(root, n, "agent"), { recursive: true });
writeFileSync(join(root, "apad", "CLAUDE.md"), "# x\n"); writeFileSync(join(root, "apad", "agent", "STATUS.md"), "# S\n");
// D96: apad up to date with its server, data-tools 2 commits behind (the server is a local bare repository)
{ const G = (cwd: string, ...x: string[]) => { try { Bun.spawnSync(["git", "-C", cwd, "-c", "user.name=Sample User", "-c", "user.email=sample@example.invalid", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...x], { stdout: "ignore", stderr: "ignore" }); } catch {} };
  for (const n of ["apad", "data-tools"]) {
    const up = join(tmp, "servers", `${n}.git`), other = join(tmp, "servers", `${n}-other`); mkdirSync(join(tmp, "servers"), { recursive: true });
    G(tmp, "init", "-q", "--bare", up); writeFileSync(join(root, n, "README.md"), `# ${n}\n`); G(join(root, n), "init", "-q"); G(join(root, n), "config", "user.name", "Sample User"); G(join(root, n), "config", "user.email", "sample@example.invalid"); G(join(root, n), "add", "-A"); G(join(root, n), "commit", "-qm", "start");
    G(join(root, n), "remote", "add", "origin", up); G(join(root, n), "push", "-q", "-u", "origin", "HEAD:main"); G(join(root, n), "branch", "-q", "--set-upstream-to=origin/main");
    if (n === "data-tools") { G(tmp, "clone", "-q", up, other); for (const m of ["Update the README", "Add a changelog"]) { writeFileSync(join(other, "changes.txt"), m); G(other, "add", "-A"); G(other, "commit", "-qm", m); } G(other, "push", "-q"); }
  }
  G(join(root, "website"), "init", "-q"); writeFileSync(join(root, "website", "index.html"), "<h1>Hello</h1>\n"); G(join(root, "website"), "add", "-A"); G(join(root, "website"), "commit", "-qm", "start"); } // D132: a history only on this computer
mkdirSync(cfgDir, { recursive: true });
writeFileSync(join(cfgDir, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true }));
const fmt = (t: number, tz = "America/New_York") => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.month} ${p.day}, ${p.hour}${p.minute === "00" ? "" : ":" + p.minute}${String(p.dayPeriod).toLowerCase()} (${tz})`;
};
const usageText = (s: number, w: number, m: number) => { const n = Date.now();
  return `Current session: ${s}% used · 2h 48m of 5h · resets ${fmt(n + 2.2 * 3600e3)}\nCurrent week (all models): ${w}% used · day 4 of 7 · resets ${fmt(n + 3.4 * 86400e3)}\nCurrent week (Fable): ${m}% used · resets ${fmt(n + 1.1 * 86400e3)}\n`; };
const fake = join(tmp, "claude.ts");
const standIn = (draw: string) => `const a = process.argv.slice(2);
if (a.includes("--version")) { console.log("2.1.328 (Claude Code)"); process.exit(0); }
if (a[0] === "--help") { console.log("Options:\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt-file\\n  --remote-control [name]\\n  --append-system-prompt\\n  --allowedTools\\n  --disallowedTools\\n  --setting-sources\\n  --strict-mcp-config\\nCommands:\\n  setup-token\\n  auth\\n"); process.exit(0); }
if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
if (a[0] === "-p") { const t = require("node:fs").readFileSync(${JSON.stringify(scen)}, "utf8"); console.log(JSON.stringify({ type: "result", is_error: false, total_cost_usd: 0, result: t })); process.exit(0); }
// the conversation it was started with, as Claude Code reports it: an id of its own here would change the session's id whenever the status line comes
const given = (o) => { const i = a.indexOf(o), v = i >= 0 ? a[i + 1] : undefined; return v && !v.startsWith("-") ? v : null; };
{ const i = a.indexOf("--settings"); const c = i >= 0 ? JSON.parse(a[i + 1]).statusLine?.command : null; // the session's status line → the strip's session numbers
  if (c) Bun.spawnSync(process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", c] : ["sh", "-c", c], { stdin: new TextEncoder().encode(JSON.stringify({ session_id: given("--session-id") ?? given("--resume") ?? "00000000-0000-4000-8000-000000000001", model: { display_name: "Opus" }, context_window: { used_percentage: 23 }, cost: { total_cost_usd: 1.84 } })), stdout: "ignore" }); }
// like Claude Code: redrawn for the terminal's width whenever it changes (box fitted, text wrapped at word boundaries)
const wrap = (t, w, ind) => { const out = []; let l = ""; for (const x of t.split(" ")) { if (l && (l + " " + x).length > w) { out.push(l); l = ind + x; } else l = l ? l + " " + x : x; } out.push(l); return out; };
let lastCols = 0;
${draw}
draw(); try { process.on("SIGWINCH", draw); } catch {} setInterval(draw, 200);
for await (const _ of console) {}`;
writeFileSync(fake, standIn(`const draw = () => { const c = Math.max(20, process.stdout.columns || 80); if (c === lastCols) return; lastCols = c;
  const bw = Math.min(45, c - 1), title = " ✻ Welcome to Claude Code (stand-in)".slice(0, bw - 2);
  const body = [...wrap("> Summarise the open tasks in agent/STATUS.md", c - 1, "  "), "", ...wrap("● Three tasks are open: the usage meters, the rail header, and the release notes.", c - 1, "  "), "", "\\x1b[2m? for shortcuts\\x1b[0m"];
  process.stdout.write("\\x1b[2J\\x1b[H\\x1b[38;5;173m╭" + "─".repeat(bw - 2) + "╮\\r\\n│" + title.padEnd(bw - 2) + "│\\r\\n╰" + "─".repeat(bw - 2) + "╯\\x1b[0m\\r\\n\\r\\n" + body.join("\\r\\n") + "\\r\\n"); };`));
const port = (() => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; })();
const cfg = join(tmp, "cfg.md");
writeFileSync(cfg, `## Portal\n- port: ${port}\n## Projects\n- root: ${root}\n- root: ${join(tmp, "Old Projects", "moved-away-last-month", "no-longer-here")}\n## Claude\n- command: ${process.execPath} ${fake}\n- config_dir: ${cfgDir}\n`);
const home = join(tmp, "home"); mkdirSync(home, { recursive: true });
// the playbook of the tour: a copy with a history of its own (saved, nothing waiting in it) — never the live one, whose
// state of the moment (unsaved work, a newer version) would show in the shots; `pbPlain` is the same without history
const pbDir = join(tmp, "agentic-pipeline-playbook"), pbPlain = join(tmp, "plain", "agentic-pipeline-playbook");
for (const d of [pbDir, pbPlain]) cpSync(join(APAD_DIR, "agentic-pipeline-playbook"), d, { recursive: true, filter: (f) => !/[\\/]\.git([\\/]|$)/.test(f) });
{ const g = (...a: string[]) => { try { Bun.spawnSync(["git", "-C", pbDir, "-c", "user.name=Sample User", "-c", "user.email=sample@example.invalid", ...a], { stdout: "ignore", stderr: "ignore" }); } catch {} };
  g("init", "-q"); g("config", "user.name", "Sample User"); g("config", "user.email", "sample@example.invalid"); g("add", "-A"); g("commit", "-qm", "playbook"); }
mkdirSync(join(tmp, "drives", "USB STICK"), { recursive: true }); // a stand-in removable drive: never this computer's own in a shot
const env = { ...process.env, APAD_TEST_RC: "on", APAD_TEST_COPY_PLACES: join(tmp, "drives"), APAD_NO_FETCH: "1", APAD_TEST_GITHUB_API: "http://127.0.0.1:9", APAD_RUNTIME_KEEP: "off", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NATIVE_GAP_MS: "0", APAD_NATIVE_TICK_MS: "500",
  APAD_PLAYBOOK_DIR: pbDir, HOME: home, ...(WIN ? { USERPROFILE: home } : {}), GH_TELEMETRY: "false", GH_CONFIG_DIR: join(tmp, "gh"), GH_HOST: "github.invalid" } as Record<string, string>;
// no GitHub sign-in but the tour's own (D120's copies are sent only with one): never this computer's GitHub CLI login,
// which `gh auth token` finds by these variables, in its configuration folder (on Windows under %AppData%) or in the
// system's keyring for its default host (here a host that does not exist)
for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"]) delete env[k];

const procs: Bun.Subprocess[] = []; // every server this tour started, ended in `finally` whatever happens
async function startServer(state: string, more: Record<string, string> = {}, config = cfg) {
  // D95's one-time Remote Control note is shot once on its own ("home-remote-control-notice"), not over every screen
  mkdirSync(state, { recursive: true }); const rcSeen = join(state, "remote-control-notice-seen"); if (!existsSync(rcSeen)) writeFileSync(rcSeen, "tour\n"); safetyAnswered(state, config);
  const { proc, base, token } = await startTestServer({ config, state, env: { ...env, ...more }, onProc: (p) => procs.push(p) });
  const api = (p: string, o: RequestInit = {}) => fetch(base + p, { ...o, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } }).then((r) => r.json() as any);
  return { proc, base, token, api, url: `${base}/?token=${encodeURIComponent(token)}` };
}
const stop = async (s: { proc: Bun.Subprocess; api: (p: string, o?: RequestInit) => Promise<any> }) => { try { await s.api("/api/stop", { method: "POST" }); } catch {} await Promise.race([s.proc.exited, Bun.sleep(6000)]); s.proc.kill("SIGKILL"); };

/** The open session's Remote Control chip is lit; else a failure that says what the page shows, what the server says of the
 *  session, and which conversation Claude Code's own list (`<login folder>/sessions`) names as connected. */
async function chipLit(p: Page, s: { api: (p: string) => Promise<any> }, id: string, loginDir: string) {
  if (await p.waitFor(`${pageSays("Remote Control")}==='On: use it in the Claude app'`)) { await p.ev(`${closeSmallMenu}; 1`); return; }
  const page = await p.ev(`(()=>{return JSON.stringify({bar:${openSession},says:${pageSays("Remote Control")},session:document.getElementById('placeholder').hidden})})()`);
  const x = (await s.api("/api/sessions")).sessions.find((y: any) => y.id === id), file = join(loginDir, "sessions", "4242.json");
  throw new Error(`the Remote Control chip did not light up; the page: ${page}; the server: ${JSON.stringify(x && { state: x.state, claudeSessionId: x.claudeSessionId, rc: x.rc })}; Claude Code's list: ${existsSync(file) ? readFileSync(file, "utf8") : "no file"}`);
}

const notes: string[] = [], overflow: string[] = [], faint = new Map<string, string>(); // faint: too little contrast, and the first shot that shows it
let cov: { missing: CovEntry[]; text: string } | null = null;
const b0 = await launchBrowser(join(tmp, "browser"), { pictures: true });
const COUNT_INIT = `window.__open = 0; { const f = window.fetch; window.fetch = (...a) => { window.__open++; return f(...a).finally(() => { window.__open--; }); }; }`; // `still` waits for the page's own requests
const b = { page: (url: string, init = "") => b0.page(url, `${COUNT_INIT};${COVERAGE_INIT};${EVENTS_INIT};${init}`), close: () => b0.close() }; // every page traces where its controls come from (D99)
// D99: every control the page can show, and the shots each one was seen in (visible and enabled)
let covEntries: CovEntry[] = []; const covSeen = new Map<string, string[]>();
async function covNote(p: Page, shot: string) {
  await p.ev(COVERAGE_SCAN);
  if (!covEntries.length) covEntries = JSON.parse(String(await p.ev(`JSON.stringify(window.__cov ? window.__cov.entries : [])`) || "[]"));
  const keys = await p.ev(COVERAGE_COLLECT) as string[] | null;
  for (const k of Array.isArray(keys) ? keys : []) { const l = covSeen.get(k) ?? []; l.push(shot.replace(/\.png$/, "")); covSeen.set(k, l); }
}
let failed = "";
const sizes: [string, number, number, number, boolean][] = ([["desktop", 1280, 800, 1, false], ["phone", 390, 844, 2, true], ["small", 360, 780, 2, true]] as [string, number, number, number, boolean][]).filter(([n]) => (only ? n === only : n !== "small")); // small: a narrow phone, only when it is asked for
// the Get started list (here: only "Claude HUD is not installed", which the stand-in lacks) closed, as a user who has it never sees it
const hideGetStarted = async (p: Page) => { await Bun.sleep(1500); await p.ev(`(()=>{const g=document.getElementById('getstarted');const x=g&&!g.hidden&&g.querySelector('button[title^="Hide"]');if(x)x.click();return !!x})()`); };
const OVER_SEL = "'#panel *:not(svg *), #rest *, #bar *:not(svg *), #p-menu *, dialog[open] *'";
// a shot of the screen; with `scroller` (a selector, or one per size) the scrolling part is shot from its top to its end,
// one picture per screenful (`-part1of3`), so a critic sees every dialog completely (D76: every dialog is shown completely)
/** The page has done what it was told to: no request of it is open (COUNT_INIT; at most 30 s), and it has not changed for
 *  150 ms with no animation running (at most 1 s, as a page may count seconds for ever). Every step of the tour waits for
 *  this, not for a fixed time. */
const still = (p: Page) => p.ev(`new Promise((done) => { const t0 = performance.now(); let at = t0, free = 0; const o = new MutationObserver(() => { at = performance.now(); }); o.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const look = () => { const n = performance.now(); if (window.__open > 0 && n - t0 < 30000) { free = 0; at = n; } else free ||= n; const moving = document.getAnimations().some((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().endTime !== Infinity);
    if (free && ((n - at >= 150 && !moving) || n - free > 1000)) { o.disconnect(); done(1); } else setTimeout(look, 16); }; setTimeout(look, 16); })`);
async function shoot(p: Page, name: string, what: string, prep?: (p: Page, size: string) => Promise<void>, scroller?: string | ((size: string) => string)) {
  if (match && !match.test(name)) return;
  for (const [size, w, h, dpr, mobile] of sizes) {
    await p.viewport(w, h, dpr, mobile); await still(p);
    if (prep) await prep(p, size);
    await still(p);
    const sel = typeof scroller === "function" ? scroller(size) : scroller;
    const find = `[...document.querySelectorAll(${JSON.stringify(sel ?? "")})].find((x)=>x.getClientRects().length)`;
    const geo = sel ? await p.ev(`(()=>{const e=${find};if(!e)return null;e.scrollTop=0;return [e.scrollHeight,e.clientHeight]})()`) as [number, number] | null : null;
    const step = geo ? Math.max(80, geo[1] - 48) : 0, parts = geo && geo[0] > geo[1] + 4 ? Math.min(8, Math.ceil((geo[0] - geo[1]) / step) + 1) : 1;
    let f = "";
    for (let i = 0; i < parts; i++) {
      if (parts > 1) { await p.ev(`(()=>{const e=${find};e.scrollTop=${i * step};return 1})()`); await still(p); }
      f = `${name}${parts > 1 ? `-part${i + 1}of${parts}` : ""}-${size}.png`; await p.shot(join(out, f)); await covNote(p, f); for (const m of [CONTRAST, GROUNDS]) { const dim = await p.ev(m); if (!Array.isArray(dim)) faint.set(`not measured: ${dim}`, f); else for (const x of dim) if (!faint.has(x)) faint.set(x, f); } notes.push(`${f}: ${what}${parts > 1 ? ` (scrolled, part ${i + 1} of ${parts})` : ""}`);
    }
    if (geo) await p.ev(`(()=>{const e=${find};if(e)e.scrollTop=0;return 1})()`);
    await p.ev(`window.__vr = (e) => { let r = e.getBoundingClientRect().right; for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { if (getComputedStyle(a).overflowX !== "visible") r = Math.min(r, a.getBoundingClientRect().right); } return r; }; 1`); // the visible right edge (a clipping parent hides the rest)
    const over = await p.ev(`Math.max(document.documentElement.scrollWidth - ${w}, ...[...document.querySelectorAll(${OVER_SEL})].filter((e) => e.getClientRects().length).map((e) => Math.ceil(__vr(e) - ${w})))`); // nothing may run past the screen's edge (a phone browser widens its layout to fit content: compare with the device width)
    if (typeof over === "number" && over > 0) overflow.push(`${name}-${size} (+${over}px: ${await p.ev(`[...document.querySelectorAll(${OVER_SEL})].filter((e) => e.getClientRects().length && __vr(e) > ${w}).map((e) => (e.id || e.className || e.tagName) + ':' + (e.textContent || '').slice(0, 30)).slice(0, 3).join(' | ')`)})`);
  }
}
// ---- D76: every dialog, every page of the APAD menu, each confirmation open — scrolled to the end, both sizes ----
const J = JSON.stringify;
const TOUR_GH_TOKEN = "gh" + "p_tourSampleNotARealToken1234"; // a sample GitHub token (the tour never reaches GitHub)
const closeAll = `(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();${closeSmallMenu};${toList};${hidePanel};return 1})()`;
// the menu on one page (desktop: the list and the page; a phone: the page with Back); `adv` opens its Advanced and "Show …" parts
const menuAt = (page: string, adv = false, extra = "") => async (pg: Page) => {
  await pg.ev(closeAll); await pg.ev(`${openMenu}; 1`); await still(pg);
  await pg.waitFor(`!/Checking/.test(document.getElementById('health-sum').textContent)`, WIN ? 60000 : 20000); // the health list is done (it stays for a minute between openings)
  await pg.ev(COPY_RESET); // each shot starts from the copy form's defaults (choices otherwise stay between openings)
  await pg.ev(`(()=>{${openMenuPage(page)};for(const d of document.querySelectorAll('#menu details'))d.open=false;${adv ? `for(const d of document.querySelectorAll('#menu .m-page:not([hidden]) details:not(#upd-old *)'))d.open=true;` : ""}${extra};return 1})()`);
  await Bun.sleep(700);
};
const PAGES = "#menu .m-pages";
const USAGE = "#usage-box", usageOpen = async (pg: Page) => { await pg.ev(closeAll); await pg.ev(`${openUsage}; 1`); await still(pg); };
const COPY_RESET = `(()=>{document.getElementById('copy-target').value='';const m=document.getElementById('copy-msg');m.textContent='';m.className='dim';document.getElementById('copy-go').textContent='Make the copy';document.getElementById('copy-go').className='primary';document.getElementById('token-explain').hidden=true;return 1})()`;
const confirmOf = (page: string, click: string, adv = false) => async (pg: Page) => { await menuAt(page, adv)(pg); await pg.ev(`(()=>{const b=document.querySelector(${J(click)});if(b)b.click();return !!b})()`); await still(pg); };
// Artifacts: the list with copies (many, long titles), the rendered view (from the list and from a link), opening, an
// error. The copies are recorded as the server records a publish (this computer only); a sent copy's GitHub link is
// staged in the list's answer (a test run never reaches GitHub)
/** the word beside a page of the menu, which the tour's own server does not know of a staged state */
const sampleNav = (id: string, text: string, cls = "") => `(()=>{const e=document.getElementById(${J(id)});e.textContent=${J(text)};e.className=${J(cls)};e.closest('${MENU_ENTRIES}').hidden=false;return 1})()`;
async function artifactTour(p: Page, s: { api: (q: string, o?: RequestInit) => Promise<any> }) {
  const { Artifacts } = await import("../server/artifacts");
  const store = new Artifacts({ may: async () => ({ why: "no sign-in" }), on: () => true, apad: APAD_DIR, store: join(tmp, "notes"), token: () => "", gh: null, deny: () => [APAD_DIR], origin: () => "" });
  const page = (h: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${h}</title><style>body{font:16px system-ui,sans-serif;margin:0;color:#1d2430;background:#f6f4ef}header{background:#1d2430;color:#fff;padding:22px 24px}h1{margin:0;font-size:24px}main{padding:16px 24px;max-width:46em}li{margin:6px 0}</style></head><body><header><h1>${h}</h1></header><main>${body}</main></body></html>\n`;
  const titles = ["Release notes for the team", "Quarterly usage dashboard", "Onboarding checklist for new contributors to the data-tools project and its documentation site", "Sign-up form prototype", "Decision record: storage format", "Weekly status", "Bug triage board", "Design review notes"];
  let first: any = null;
  titles.forEach((t, i) => { const r = store.record({ kind: "version", id: `${(0xa1b2c3d0 + i).toString(16)}-0000-4000-8000-00000000000${i}`, title: t, url: null, versions: (i * 3) % 7 + 1,
    content: page(t, `<p>What changed this week, in short.</p><ul><li>The usage meters show the reset time.</li><li>The sidebar header fits on one line.</li><li>Release notes are written for each version.</li></ul>`) }); if (i === 0) first = r; });
  const gh = `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).split('?')[0]!=='/api/artifacts')return r;const j=await r.clone().json();for(const a of j.artifacts||[]){a.github='https://github.com/sample-user/apad-private-notes/blob/'+a.commit+'/'+a.folder+'/'+a.entry;a.sent=true}return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`;
  const unfake = `(()=>{if(window.__realFetch)window.fetch=window.__realFetch;return 1})()`;
  await p.ev(gh);
  await shoot(p, "menu-artifacts-list", "APAD menu → Published pages with 8 copies (one long title), newest first", menuAt("artifacts"), PAGES);
  const openRow = (title: string) => async (pg: Page) => { await menuAt("artifacts")(pg); await pg.waitFor(`document.querySelectorAll('#art-list .art-row').length > 0`, 5000); await pg.ev(`[...document.querySelectorAll('#art-list .art-row')].find((b)=>b.textContent.startsWith(${J(title)})).click(); 1`); await pg.waitFor(`!document.getElementById('artview-frame').hidden`, 8000); await still(pg); };
  await shoot(p, "artifact-view", "APAD menu → Published pages → a copy: the rendered page under the portal's bar (Back, title, Open on GitHub, Open in its own tab)", openRow(titles[0]));
  await shoot(p, "artifact-view-long", "the view of a copy with a long title", openRow(titles[2]));
  // an entry whose copy is gone (staged): the list says so, and its page offers the one on claude.ai
  const lost = `(()=>{const f=window.fetch;window.fetch=async(u,o)=>{const q=String(u).split('?')[0];if(q==='/api/artifacts/view')return new Response(JSON.stringify({error:'x',github:true}),{status:404,headers:{'content-type':'application/json'}});const r=await f(u,o);if(q!=='/api/artifacts')return r;const j=await r.clone().json(),a=j.artifacts.find((x)=>x.title==='Weekly status');Object.assign(a,{kept:false,github:null,sent:false,url:'https://claude.ai/public/artifacts/a1b2c3d5'});return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`;
  await p.ev(lost); await shoot(p, "menu-artifacts-lost", "APAD menu → Published pages when the copy of one entry is gone (staged): the entry says so", menuAt("artifacts"), PAGES);
  await shoot(p, "artifact-view-lost", "that entry opened: what is missing where, Try again, and the page itself on claude.ai", async (pg) => { await menuAt("artifacts")(pg); await pg.ev(`[...document.querySelectorAll('#art-list .art-row')].find((b)=>b.textContent.startsWith('Weekly status')).click(); 1`); await pg.waitFor(`!!document.querySelector('#artview-card.art-bad')`, 8000); await still(pg); });
  await p.ev(closeAll); await p.ev(unfake);
  await shoot(p, "artifact-view-loading", "the view while the copy is being opened (the server's answer held 6 s)", async (pg) => { await pg.ev(closeAll);
    await pg.ev(`(()=>{const f=window.fetch;window.fetch=(u,o)=>String(u).includes('/api/artifacts/view')?new Promise((r)=>setTimeout(()=>r(f(u,o)),6000)):f(u,o);setTimeout(()=>{window.fetch=f},800);location.hash='#artifact=${first.commit}:${first.folder}';return 1})()`); await still(pg); });
  await p.ev(closeAll); await Bun.sleep(6000);
  await shoot(p, "artifact-view-error", "a link to a copy this computer does not have and cannot get (offline): the view says why", async (pg) => { await pg.ev(closeAll);
    await pg.ev(`(()=>{document.getElementById('artview-msg-text').textContent='';document.getElementById('artview-msg-act').hidden=true;location.hash='#artifact=${"0".repeat(40)}:artifacts/weekly-status--deadbeef';return 1})()`); await pg.waitFor(`/is not on this computer/.test(document.getElementById('artview-msg').textContent)`, 20000); });
  const offNow = `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).split('?')[0]!=='/api/artifacts')return r;const j=await r.clone().json();j.on=false;return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`;
  await shoot(p, "menu-artifacts-off", "APAD menu → Published pages, copies to GitHub switched off (D138): they stay on this computer, with the way to send them too", async (pg) => { await pg.ev(closeAll); await pg.ev(offNow); await menuAt("artifacts")(pg); await pg.waitFor(`document.getElementById('art-on').checkVisibility()&&document.querySelectorAll('#art-list .art-row').length > 0`, 8000); await pg.ev(unfake); }, PAGES);
  await shoot(p, "menu-artifacts-hold", "APAD menu → Published pages, the yes was for another GitHub account (D138): copies stay on this computer until the user says which one", async (pg) => { await pg.ev(closeAll); const v = safetyFor("bea", { off: [] }).safety as any; for (const x of ["backup", "notes", "pages"]) v.parts[x].again = "ann"; await pg.ev(gh.replace("sample-user", "ann").replace("for(const a of j.artifacts||[]){", "for(const [i,a] of (j.artifacts||[]).entries()){if(i===0)continue;").replace("a.sent=true", "a.sent=i!==1")); await pg.ev(`window.apad.withInfo({safety:${J(v)}}); 0`); await menuAt("artifacts")(pg); await pg.waitFor(`document.getElementById('art-hold').checkVisibility()&&document.querySelectorAll('#art-list .art-row').length > 0`, 8000); await pg.ev(sampleNav("nav-notes", "on hold", "notes-warn")); }, PAGES);
  await p.ev(closeAll); await p.ev(unfake); await p.ev(`window.apad.withInfo({safety:null,githubWaits:null}); 0`);
  await shoot(p, "artifact-view-bad-link", "a link to a copy that was cut short (an incomplete commit id)", async (pg) => { await pg.ev(closeAll);
    await pg.ev(`(()=>{document.getElementById('artview-msg-text').textContent='';document.getElementById('artview-msg-act').hidden=true;location.hash='#artifact=abc:artifacts/weekly-status--deadbeef';return 1})()`); await still(pg); });
  await p.ev(closeAll);
  // without a GitHub sign-in (the token removed for these shots, saved again after): the list says the copies stay on
  // this computer, a link to a copy this computer lacks offers Sign-in & secrets, and the list can fail to load
  const ghToken = (value: string | null) => s.api("/api/secrets", { method: "POST", body: J({ key: "github_token", value }) });
  await ghToken(null);
  try {
  await shoot(p, "menu-artifacts-local", "APAD menu → Published pages with no GitHub sign-in: the copies stay on this computer (each marked so), with the way to Sign-in & secrets", async (pg) => { await menuAt("artifacts")(pg); await pg.waitFor(`!document.getElementById('art-nosend').hidden`, 8000); }, PAGES);
  await shoot(p, "artifact-view-error-local", "with no GitHub sign-in, a link to a copy this computer does not have: the view says why and offers Sign-in & secrets", async (pg) => { await pg.ev(closeAll);
    await pg.ev(`(()=>{document.getElementById('artview-msg-text').textContent='';document.getElementById('artview-msg-act').hidden=true;location.hash='#artifact=${"0".repeat(40)}:artifacts/weekly-status--deadbeef';return 1})()`); await pg.waitFor(`!document.getElementById('artview-msg-act').hidden`, 20000); });
  await p.ev(closeAll);
  // the list when APAD does not answer while it loads (stopped, or the connection dropped): the browser's network error
  const drop = `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=(u,o)=>String(u).split('?')[0]==='/api/artifacts'?Promise.reject(new TypeError('Failed to fetch')):f(u,o);return 1})()`;
  await shoot(p, "menu-artifacts-error", "APAD menu → Published pages, still with no GitHub sign-in, when APAD does not answer while the list loads (the connection dropped): the reason and Try again", async (pg) => {
    await pg.ev(drop); await menuAt("artifacts")(pg); await pg.waitFor(`!document.getElementById('art-err').hidden`, 8000); await pg.ev(unfake); }, PAGES);
  } finally { await p.ev(unfake); await p.ev(closeAll); await ghToken(TOUR_GH_TOKEN); } // a failed shot never leaves the later shots without the saved token
}
// D123 Problem reports: each state of the page, staged from the answers the server gives (a tour never reaches GitHub;
// a real send is the uicheck's). Loading comes first (the page has not loaded the list yet in this tour).
/** A report asked for in the session `id`, which the page shows: the server's answers staged, as in reportsTour. */
async function askedTour(p: Page, id: string) {
  const H = 3600_000, now = Date.now(), REPO = "sample-owner/apad-portal", S = "v1-0123456789ab", url = `https://github.com/${REPO}/issues/12`;
  const row = { sig: S, component: "apad", kind: "exception", frame: "server/usage.ts:read", count: 3, first: now - 30 * H, last: now - 600_000, state: "ready", stateText: "ready to send", why: "it came from APAD's own program", canSend: true, security: false, asked: true };
  const list = (requests: any[], x: any = {}, hints: any[] = []) => ({ mode: "off", firstSendConfirmed: false, signin: { kind: "settings" }, eligible: null, unchecked: { reason: "unconfirmed" }, rows: [{ ...row, ...x }], sent: [], requests, hints }), ask = { id: "0", session: id, at: now, part: "usage", what: "wrong-result", when: "now", sig: S, found: true };
  const body = ["<!-- apad-report v1 -->", `<!-- apad-sig: ${S} -->`, "**APAD problem report** (sent by APAD with the user's consent)", "| field | value |", "|---|---|", "| component | apad |", "| kind | exception |", "| version | v1.7.0 |", "| prerelease | no |", "| os | linux |", "| arch | x64 |", "| bun | 1.4.3 |", "| claudeCode | 2.1.328 |", "| errorClass | TypeError |", "| frames | `server/usage.ts:read` |", "| message | `x is not a function` |", "| count | 2-5 |", "| sessions | 2-5 |", "| firstSeen | 1-7 |"].join("\n");
  const offer = { repo: REPO, title: `[report] apad exception: TypeError in server/usage.ts:read (${S})`, body, hash: "0".repeat(64), path: "api", show: "report", private: false, public: true, asked: true, account: { login: "sample-user", from: "settings" }, ticket: "1".repeat(64), until: now + 600_000 };
  const stage = async (l: any, then = "", done = "true") => { await p.ev(`(()=>{const h=document.getElementById('rq-hide');if(h.checkVisibility())h.click();window.__asked=${J(l)};const f=window.__realFetch||window.fetch;window.__realFetch=f;const ok=(j)=>Promise.resolve(new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}}));
    window.fetch=(u,o)=>{const q=String(u).split('?')[0];if(q==='/api/reports')return ok(window.__asked);if(q==='/api/reports/ticket')return ok(${J(offer)});if(q==='/api/reports/request'){window.__asked={...window.__asked,requests:[]};return ok({ok:true})}if(q==='/api/reports/hint'){window.__asked={...window.__asked,hints:[]};return ok({closed:true})}return f(u,o)};return window.apad.reportAsked().then(()=>1)})()`); await still(p);
    if (then) { await p.ev(`(()=>{${then};return 1})()`); await p.waitFor(done, 5000); await still(p); } };
  const go = "document.getElementById('rq-go').click()", open = "document.querySelector('#rq .rep-pv-send,#rq .rep-pv-same,#rq .rq-ok')", same = { ...ask, same: true };
  try {
    await shoot(p, "session-report-line", "a report on APAD, asked for in this session, waits: one line above the terminal, on a page that was opened later or is too narrow for both", async () => stage(list([ask])));
    await shoot(p, "session-report-same", "joined with a problem APAD had recorded: first the question whether it is the same one, under the user's own words, with two equal answers", async () => stage(list([ask]), go, open), "#rq-open");
    await shoot(p, "session-report-open", "the report asked for in this session beside the terminal (a phone: over it, until Hide), after Yes, the same problem: it says that the user's own answers are not in the message, and keeps It is another problem", async () => stage(list([same]), go, open), "#rq-open");
    await shoot(p, "session-report-answer", "a report asked for in this session that needs no posting: the problem is fixed in a newer version", async () => { await stage(list([{ ...same, state: "fixed", text: "The fix for this problem is out: update APAD to get it. Nothing was sent." }], { state: "fixed", fixedIn: "v1.8.0", canSend: false, issue: { n: 12, url } }), go, open); });
    await p.ev(`document.querySelector('#rq .rq-ok').click();1`); await still(p);
    await shoot(p, "session-report-question", "after a turn that perhaps asked for a report and handed none over: one line that leads to APAD's own form and can be closed", async () => stage(list([], {}, [{ session: id, at: now }])));
  } finally { await stage(list([])); await p.ev(`(()=>{window.fetch=window.__realFetch;return 1})()`); }
}
async function reportsTour(p: Page) {
  const H = 3600_000, now = Date.now(), REPO = "sample-owner/apad-portal", iss = (n: number) => `https://github.com/${REPO}/issues/${n}`, HASH = "0".repeat(64);
  const row = (o: any) => ({ component: "apad", kind: "exception", count: 3, first: now - 30 * H, last: now - 2 * H, why: "it came from APAD's own program", canSend: false, security: false, ...o });
  const rows = (o: { sent?: boolean; can?: boolean; more?: boolean } = {}) => [
    row({ sig: "v1-0123456789ab", frame: "server/main.ts:api", count: 4, state: o.sent ? "sent" : "ready", stateText: o.sent ? "sent" : "ready to send", canSend: !o.sent && o.can !== false, ...(o.sent ? { issue: { n: 12, url: iss(12) } } : {}) }),
    row({ sig: "v1-1111111111aa", frame: "server/main.ts:tokenOk", kind: "crash", state: "ready", stateText: "ready to send", canSend: o.can !== false, security: true }),
    row({ sig: "v1-2222222222bb", component: "playbook", kind: "tool-crash", frame: "bin/lock:main", count: 1, state: "waiting", stateText: "waits until it happens again", why: "a playbook tool crashed" }),
    row({ sig: "v1-3333333333cc", frame: "server/projects.ts:scan", state: "environment", stateText: "not APAD's: this computer", why: "this computer answered ENOSPC" }),
    row({ sig: "v1-4444444444dd", kind: "client", frame: "web/app.js:renderReports", count: 2, state: "commented", stateText: "commented", issue: { n: 7, url: iss(7) } }),
    ...(o.more ? [
      row({ sig: "v1-5555555555ee", frame: "server/github.ts:api", state: "signin", stateText: "waiting for a GitHub sign-in", canSend: o.can !== false }),
      row({ sig: "v1-6666666666ff", kind: "hook", frame: "server/hookfault.ts:run", state: "fix-coming", stateText: "fix on its way", issue: { n: 9, url: iss(9) } }),
      row({ sig: "v1-777777777701", kind: "update", frame: "server/update.ts:apply", state: "fixed", stateText: "fixed in a newer version: Update", fixedIn: "v2026.12.20-9f8e7d6", issue: { n: 5, url: iss(5) } }),
      row({ sig: "v1-888888888802", kind: "session-end", frame: "-", state: "claude-code", stateText: "not APAD's: Claude Code", why: "Claude Code ended on its own" }),
      row({ sig: "v1-999999999903", kind: "agent-report", component: "playbook", frame: "bin/report-defect:main", state: "held", stateText: "held: not sure it is APAD's", why: "an agent reported it in one session so far" }),
      row({ sig: "v1-aaaaaaaaaa04", kind: "client", frame: "web/app.js:loadReports", count: 27, state: "dismissed", stateText: "not sent: you chose not to" }),
      row({ sig: "v1-bbbbbbbbbb05", frame: "server/artifacts.ts:record", state: "privacy", stateText: "held by the privacy check" }),
    ] : []),
  ];
  const sent = (all: boolean) => [...(all ? [{ sig: "v1-0123456789ab", kind: "exception", frame: "server/main.ts:api", what: "issue", n: 12, url: iss(12), date: new Date(now - 5 * 60_000).toISOString() }] : []), { sig: "v1-4444444444dd", kind: "client", frame: "web/app.js:renderReports", what: "comment", n: 7, url: iss(7) + "#issuecomment-1", date: new Date(now - 3 * 86400_000).toISOString() }];
  const base = { mode: "ask", firstSendConfirmed: false, signin: { kind: "settings" }, eligible: null, unchecked: { reason: "unconfirmed" }, rows: rows(), sent: sent(false) };
  const body = ["<!-- apad-report v1 -->", "<!-- apad-sig: v1-0123456789ab -->", "**APAD problem report** (sent by APAD with the user's consent)", "| field | value |", "|---|---|", "| component | apad |", "| kind | exception |", "| version | v2026.12.13-1a2b3c4 |",
    "| prerelease | no |", "| os | linux |", "| arch | x64 |", "| bun | 1.3.4 |", "| claudeCode | 2.1.328 |", "| errorClass | TypeError |", "| frames | `server/main.ts:api` |", "| message | `x is not a function` |", "| count | 2-5 |", "| sessions | 2-5 |", "| firstSeen | 1-7 |"].join("\n");
  const preview = (path: string, priv = false) => ({ repo: REPO, title: "[report] apad exception: TypeError in server/main.ts:api (v1-0123456789ab)", body, hash: HASH, path, show: "report", private: priv, public: !priv, asked: false, account: path === "link" ? null : { login: "sample-user", from: "settings" }, ticket: "1".repeat(64), until: now + 600_000, ...(path === "link" ? { linkUrl: `https://github.com/${REPO}/issues/new` } : {}) });
  // the fake: the list, the preview and a send answered from window.__rep; everything else reaches the tour's server
  const fake = (state: any, pv: any = preview("api"), mode = "ok") => p.ev(`(()=>{window.__rep=${J(state)};window.__repPv=${J(pv)};window.__repMode=${J(mode)};window.open=()=>null;const f=window.__realFetch||window.fetch;window.__realFetch=f;
    const ok=(j)=>new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}});
    window.fetch=(u,o)=>{const q=String(u).split('?')[0];if(!q.startsWith('/api/reports'))return f(u,o);
      if(window.__repMode==='fail')return Promise.reject(new TypeError('Failed to fetch'));if(window.__repMode==='hang')return new Promise(()=>{});
      if((q==='/api/reports/ticket'||q==='/api/reports/ask')&&window.__repPv.refused)return Promise.resolve(new Response(JSON.stringify({state:'program',program:'session',error:window.__repPv.refused}),{status:403,headers:{'content-type':'application/json'}}));
      if(q==='/api/reports')return Promise.resolve(ok(window.__rep));if(q==='/api/reports/preview'||q==='/api/reports/ticket')return Promise.resolve(ok(window.__repPv));if(q==='/api/reports/choices')return f(u,o);if(q==='/api/reports/ask')return Promise.resolve(ok({sig:'v1-0123456789ab'}));
      if(q==='/api/reports/send')return Promise.resolve(ok({state:'opened',text:'Opened on GitHub, filled in: check it there and choose Submit.',open:'https://github.com/${REPO}/issues/new'}));
      if(q==='/api/reports/mode'){window.__rep.mode=JSON.parse(o.body).mode;return Promise.resolve(ok({mode:window.__rep.mode}))}
      return Promise.resolve(ok({state:'dismissed'}))};return 1})()`);
  const unfake = `(()=>{if(window.__realFetch)window.fetch=window.__realFetch;return 1})()`;
  const at = (state: any, then = "", pv?: any) => async (pg: Page) => { await fake(state, pv); await menuAt("reports")(pg); await pg.waitFor(`document.querySelectorAll('#rep-list li').length > 0 && !/Loading/.test(document.getElementById('rep-list').textContent)`, 5000); if (then) { await pg.ev(`(()=>{${then};return 1})()`); await still(pg); } };
  const click = (sig: string, cls: string) => `document.querySelector('#reports-sec li.rep-row[data-sig="${sig}"] .${cls}').click()`;
  const later = (js: string, ms = 300) => `setTimeout(()=>{${js}},${ms})`;
  try {
    await shoot(p, "menu-reports-loading", "APAD menu → Problem reports while the list is asked for anew (the server's answer held): what was known when the page connected stands there meanwhile", async (pg) => { await fake(base, undefined, "hang"); await menuAt("reports")(pg); }, PAGES);
    await shoot(p, "menu-reports-empty", "Problem reports on first use: off, the choice to turn them on, nothing recorded and nothing sent yet", at({ ...base, mode: "off", rows: [], sent: [] }), PAGES);
    await shoot(p, "menu-reports-optin", "off (the default), with problems recorded: the consent in labelled groups and its two choices; each entry opens to be looked at, nothing is sent", at({ ...base, mode: "off" }), PAGES);
    await shoot(p, "menu-reports-off", "the same after Not now: off, with the way to turn them on again", at({ ...base, mode: "off" }, "document.getElementById('rep-notnow').click()"), PAGES);
    await shoot(p, "menu-reports-ask", "on, Turn on problem reports, nothing sent yet: the account line, rows of each kind (ready, a security one, one that waits until it happens again, not caused by APAD, one commented on)", at(base), PAGES);
    await shoot(p, "menu-reports-many", "on, with many problems of every state (waiting for a GitHub sign-in, fix on its way, fixed in a newer version, not caused by APAD, not sure, not sent, held back by the privacy check): those that need the user, the rest folded under Nothing to do", at({ ...base, firstSendConfirmed: true, eligible: true, rows: rows({ more: true }), sent: sent(true) }), PAGES);
    await shoot(p, "menu-reports-many-all", "the same with Nothing to do opened", at({ ...base, firstSendConfirmed: true, eligible: true, rows: rows({ more: true }), sent: sent(true) }, "document.getElementById('rep-rest').open=true"), PAGES);
    await shoot(p, "menu-reports-dismissed", "a problem the user chose not to send, opened: Undo", at({ ...base, firstSendConfirmed: true, eligible: true, rows: [rows({ more: true })[10]] }, click("v1-aaaaaaaaaa04", "rep-line")), PAGES);
    await shoot(p, "menu-reports-fixed", "a problem fixed in a newer version, opened: the way to the Update page", at({ ...base, firstSendConfirmed: true, eligible: true, rows: [rows({ more: true })[7]] }, click("v1-777777777701", "rep-line")), PAGES);
    await shoot(p, "menu-reports-preview", "a ready row's Review and post: who can read it, where it goes, under which name, that it stays; the report in plain words with its exact text behind Show the exact text; Post publicly as sample-user, and apart from it Open on GitHub instead, Don't send this one and Never send this kind of problem", at(base, click("v1-0123456789ab", "rep-send")), PAGES);
    await shoot(p, "menu-reports-preview-security", "the security row's Review and send privately: private, only APAD's developer sees it", at(base, click("v1-1111111111aa", "rep-send"), preview("api", true)), PAGES);
    await shoot(p, "menu-reports-preview-link", "with no GitHub sign-in: the complete message, and Open GitHub to post it publicly (the GitHub page filled in, submitted there)", at({ ...base, signin: { kind: "none" } }, click("v1-0123456789ab", "rep-send"), preview("link")), PAGES);
    await shoot(p, "menu-reports-preview-existing", "with no GitHub sign-in, a problem someone already reported in an open issue: no text, nothing sent, Open issue #12 on GitHub for a thumbs-up", at({ ...base, signin: { kind: "none" } }, click("v1-0123456789ab", "rep-send"), { repo: REPO, title: "", body: "", hash: HASH, path: "link", show: "existing", linkUrl: iss(12), private: false, existing: { n: 12, url: iss(12), seenAt: now } }), PAGES);
    await shoot(p, "menu-reports-opened", "after Open on GitHub: the row says it was opened there, with the link again", at({ ...base, signin: { kind: "none" } }, `${click("v1-0123456789ab", "rep-send")};${later("document.querySelector('#rep-list .rep-pv-send').click()")}`, preview("link")), PAGES);
    await shoot(p, "menu-reports-form", "Report a problem, while reports are off: the part of APAD, what goes wrong, what APAD was doing", at({ ...base, mode: "off" }, `document.getElementById('rep-new-go').click();${later("const s=(i,v)=>{const e=document.getElementById(i);e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}))};s('rep-part','notes');s('rep-what','stuck');s('rep-flow','notes-round')")}`), PAGES);
    const hung = { kind: "stall", frame: "-", why: "", about: { sign: "loop-in-step", part: "notes", flow: "notes-round" } }, older = { firstSendConfirmed: true, eligible: true, signin: { kind: "settings", login: "sample-user" }, consent: { text: 2, agreed: 1 } }, seenRows = [{ ...rows()[0], ...hung }, { ...rows()[1], security: false, kind: "wait", frame: "-", about: { sign: "waiting", part: "projects", flow: "git-check", wait: { name: "git", state: "over" } } }, { ...rows()[2], component: "apad", kind: "repeat", frame: "-", state: "local", stateText: "stays on this computer", about: { sign: "repeat", part: "projects", flow: "git-check" } }, { ...rows()[3], kind: "stall", frame: "-", state: "held", about: { sign: "memory" } }];
    await shoot(p, "menu-reports-new-text", "reports were turned on when a report was always about an error: first what a report can hold now, with the whole text opened, and I agree; what APAD's recorder saw waits for it", at({ ...base, ...older, rows: seenRows }, "document.getElementById('rep-changed-all').open=true"), PAGES);
    await shoot(p, "menu-reports-new-text-in-report", "the same, a report of such a problem opened: what is new and I agree come before the way to post it", at({ ...base, ...older, rows: seenRows }, click("v1-0123456789ab", "rep-line"), { ...preview("api"), account: null, ticket: undefined, cannot: { reason: "consent", text: "" } }), PAGES);
    await shoot(p, "menu-reports-new-text-not-now", "the same after Not now: one line that leads back to what is new", at({ ...base, ...older, consent: { ...older.consent, notNow: true }, rows: seenRows }), PAGES);
    await shoot(p, "menu-reports-private-copied", "a private report without a GitHub sign-in: its text was copied for GitHub's form, which opens empty; it can be copied again", at({ ...base, signin: { kind: "none" } }, `Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{}},configurable:true});${click("v1-1111111111aa", "rep-send")};${later("document.querySelector('#rep-list .rep-pv-send').click()")}`, { ...preview("link", true) }), PAGES);
    await shoot(p, "menu-reports-refused-private", "a private report opened in a browser that a session started: the text is copied and GitHub opened from here", at(base, click("v1-1111111111aa", "rep-send"), { ...preview("link", true), ticket: undefined, refused: NOT_THE_PAGE.session }), PAGES);
    await shoot(p, "menu-reports-stays-here", "a kind of problem that stays on this computer, opened: what happened and why it is not sent", at({ ...base, rows: seenRows }, click("v1-2222222222bb", "rep-line"), { ...preview("api"), account: undefined, ticket: undefined, show: "none", title: "", body: "" }), PAGES);
    const own = { kind: "user-report", why: "you asked for this report", about: { part: "notes", what: "stuck", flow: "notes-round" }, asked: true };
    await shoot(p, "menu-reports-own", "the report of a problem APAD has no record of, asked for by the user while reports are off: it stands first on the page, with the general explanation folded", at({ ...base, mode: "off", rows: [{ ...rows()[0], ...own }, ...rows({ can: false }).slice(1)] }, click("v1-0123456789ab", "rep-send"), { ...preview("api"), asked: true, title: "[report] apad user-report: notes stuck (v1-0123456789ab)", body: body.replace("| kind | exception |", "| kind | user-report |\n| part | notes |\n| what | stuck |\n| flow | notes-round |").replace(/\| (errorClass|frames|message) .*\n/g, "") }), PAGES);
    await shoot(p, "menu-reports-ask-one", "off, a listed problem opened to look at: Show me the report, to be posted or not", at({ ...base, mode: "off", rows: rows({ can: false }) }, click("v1-0123456789ab", "rep-show"), { ...preview("api"), account: undefined, ticket: undefined }), PAGES);
    await shoot(p, "menu-reports-cannot", "a report the user asked for that cannot be posted, since the program files differ from the release: the reason and the way to the Update page first, the text folded away, no button that posts", at({ ...base, mode: "off", eligible: false, notEligible: { reason: "modified", text: "This APAD's program files differ from the release, so it does not send reports." }, rows: [{ ...rows()[0], asked: true }] }, click("v1-0123456789ab", "rep-send"), { ...preview("api"), ticket: undefined, cannot: { reason: "notEligible", text: "This APAD's program files differ from the release, so it does not send reports." } }), PAGES);
    await shoot(p, "menu-reports-no-account", "a report that cannot be posted now, since GitHub does not say whose sign-in it is: the reason and Try again first, then the way to post it on GitHub oneself", at({ ...base, mode: "off", rows: [{ ...rows()[0], asked: true }] }, click("v1-0123456789ab", "rep-send"), { ...preview("api"), account: null, ticket: undefined, cannot: { reason: "account", text: "GitHub could not be reached, so APAD cannot say under which account the report would be posted. Try again; if your browser reaches GitHub, you can also post it there yourself." } }), PAGES);
    await shoot(p, "menu-reports-form-refused", "Report a problem in a browser that a session started: nothing was done, why, and the way to GitHub's empty form", at({ ...base, mode: "off" }, `window.__repPv.refused=${J(NOT_THE_PAGE.session)};document.getElementById('rep-new-go').click();${later("const s=(i,v)=>{const e=document.getElementById(i);e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}))};s('rep-part','notes');s('rep-what','stuck');document.getElementById('rep-form-go').click()")}`, preview("link")), PAGES);
    await shoot(p, "menu-reports-refused", "a report opened in a browser that a session started: nothing was done, why, and the report on GitHub instead", at(base, click("v1-0123456789ab", "rep-send"), { ...preview("link"), ticket: undefined, refused: NOT_THE_PAGE.session }), PAGES);
    await shoot(p, "menu-reports-sent", "after the first report was sent: it stands only under Sent from this computer, above the problems, with its issue", at({ ...base, firstSendConfirmed: true, signin: { kind: "settings", login: "sample-user" }, eligible: true, rows: rows({ sent: true }), sent: sent(true) }), PAGES);
    await shoot(p, "menu-reports-sent-open", "a sent row opened: the text as it was posted, word for word, with its issue", at({ ...base, firstSendConfirmed: true, signin: { kind: "settings", login: "sample-user" }, eligible: true, rows: rows({ sent: true }), sent: sent(true) }, click("v1-0123456789ab", "rep-show"), { ...preview("api"), show: "none", title: "", body: "", account: undefined, ticket: undefined, posted: { what: "issue", n: 12, url: iss(12), date: new Date(now - 5 * 60_000).toISOString(), title: preview("api").title, body } }), PAGES);
    await shoot(p, "menu-reports-signin", "GitHub did not accept the sign-in for opening issues: the row waits for a GitHub sign-in and offers to open it on GitHub", at({ ...base, firstSendConfirmed: true, eligible: true, rows: [rows({ more: true })[5], ...rows().slice(2)] }), PAGES);
    await shoot(p, "menu-reports-fix", "a problem whose fix is on its way, and one fixed in a newer version", at({ ...base, firstSendConfirmed: true, eligible: true, rows: [rows({ more: true })[6], rows({ more: true })[7], ...rows().slice(2, 4)] }), PAGES);
    await shoot(p, "menu-reports-noteligible", "an APAD whose program files differ from the release: the line says so and how to change it (the Update page); rows say held", at({ ...base, firstSendConfirmed: true, eligible: false, notEligible: { reason: "modified", text: "This APAD's program files differ from the release, so it does not send reports." }, rows: rows({ can: false }) }), PAGES);
    await shoot(p, "menu-reports-paused", "sending paused: until when, and that reports can be posted after that; rows say waiting until then", at({ ...base, firstSendConfirmed: true, eligible: true, pausedUntil: now + 20 * H, rows: rows({ can: false }) }), PAGES);
    await shoot(p, "menu-reports-error", "the list fails to load after it was shown: the notice at the top, the list dimmed as last loaded, Try again", at(base, "window.__repMode='fail';document.getElementById('rep-retry').click()"), PAGES);
    await shoot(p, "confirm-reports-stop", "Problem reports → Stop reporting: the confirmation", at(base, "document.getElementById('rep-stop').click()"));
  } finally { await p.ev(unfake); await p.ev(closeAll); }
}
// D101 Private notes: each state of the page, staged from the answers the server gives (a tour never reaches GitHub)
async function notesTour(p: Page) {
  const byKey = (k: string) => `[...document.querySelectorAll('#notes-body [data-k]')].find((e)=>e.dataset.k===${J(k)})`;
  const at = (st: NotesState, press: string[] = [], o: Parameters<typeof stage>[1] = {}) => async (pg: Page) => {
    const now = st.trouble?.account ?? (st.signin === "none" ? "" : "ann"), v = safetyFor(now, { off: [] }).safety as any; v.parts.notes = { on: !!st.on, answered: true, ...(st.want ? { wants: true } : {}), ...(st.trouble?.account ? { again: "ann" } : {}) }; // the menu's line of "Keep my work safe" fits the staged notes
    await pg.ev(closeAll); await pg.ev(stage(st, o)); await pg.ev(`window.apad.withInfo({githubWaits:null,safety:${J(v)}}); 0`); await pg.ev(`${openMenu}; 1`); await pg.waitFor(`!document.getElementById('nav-notes-go').hidden`); await menuAt("notes")(pg);
    for (const k of press) { await pg.waitFor(`${byKey(k)}`); await pg.ev(`(()=>{${byKey(k)}.click();return 1})()`); await still(pg); }
  };
  const W = "/sample/website", menu = "APAD menu → Private notes";
  const shots: [string, string, (pg: Page) => Promise<void>][] = [
    ["off", "off (first use): what private notes are, and Turn on", at(STATES.off)],
    ["turn-on", "Turn on pressed for the first time: the question that names what goes, where to and who can see it", at(STATES.off, ["on"])],
    ["wants", "a yes that waits for the GitHub sign-in: what is missing and the button (D138)", at(STATES.wants)],
    ["starting", "a yes at work: private notes are being turned on", at(STATES.starting)],
    ["stuck", "a yes that cannot go through, as the repository is public: what strangers can read and how to end it, as where private notes are on", at(STATES.stuck)],
    ["failed", "a yes that cannot go through for another reason: Try again", at(STATES.failed)],
    ["wants-moved", "a yes that waits, and APAD is signed in to GitHub as another account now: both accounts are named, with both choices (D138)", async (pg) => { const v = safetyFor("bea", { off: ["backup", "pages"] }).safety as any; v.parts.notes = { on: false, wants: true, answered: true, again: "ann" }; await at({ ...STATES.off, want: true, account: "bea" })(pg); await pg.ev(`window.apad.withInfo({safety:${J(v)}}); 0`); await pg.waitFor(`/Go back to ann/.test(document.getElementById('notes-body').textContent)`); }],
    ["wants-choose", "a yes that waits, and the plain sign-in to GitHub is another account's: the same choice as on the start page (D138)", async (pg) => { const v = safetyFor("", { off: [] }).safety as any; v.sign = "waits"; v.parts.notes = { on: false, wants: true, answered: true }; await at({ ...STATES.off, want: true, signin: "none", account: null })(pg); await pg.ev(`window.apad.withInfo({githubWaits:{was:"ann",now:"bea"},safety:${J(v)}}); 0`); await pg.waitFor(`/Keep copies in bea/.test(document.getElementById('notes-body').textContent)`); }],
    ["offagain", "turned off after use", at(STATES.offagain)],
    ["on", "on: one line says how many projects are in sync and how many are not sent; the list of projects is folded", at(STATES.on)],
    ["memory-out", "the switch Project memory is off: what sessions remember stays on this computer, and what is on GitHub already stays there (D101)", at(STATES.memoryout)],
    ["on-all", "on, every project in sync: the notes were the same here and on GitHub at the last sync", at({ ...STATES.on, projects: STATES.on.projects.slice(0, 2) })],
    ["pair", "a note changed on two devices: both versions are kept as two notes, the project is in sync and nothing is asked", at({ ...STATES.on, projects: [STATES.left.projects[0]].map((x) => ({ ...x, notes: 2, left: [] })) }, ["list", `row:${W}`])],
    ["syncing", "a sync is at work", at({ ...STATES.on, running: true })],
    ["on-list", "the list of projects opened: two sync, one is stopped", at(STATES.on, ["list"])],
    ["on-open", "a syncing project opened: when it was sent and received, Stop syncing", at(STATES.on, ["list", "row:/sample/apad"])],
    ["out-open", "a stopped project opened: Sync again", at(STATES.on, ["list", "row:/sample/notes-app"])],
    ["empty", "on, no project has notes yet", at(STATES.empty)],
    ["record", "a project without a note of its own: the record of its tasks goes, the list opened", at(STATES.record, ["list"])],
    ["record-open", "that project opened: Stop syncing", at(STATES.record, ["list", `row:${W}`])],
    ["waiting", "a change waits to be sent, the list opened", at(STATES.waiting, ["list"])],
    ["account", "signed in to GitHub as another account: nothing is sent; the way back to the first one, or turning on for it, as on the start page's card", at(STATES.account)],
    ["account-clash", "turning on for the other account, where another device has this computer's name", at(STATES.account, ["on-other"], { on: { on: { status: 409, state: { ...STATES.account, suggest: "Desk 2" }, body: { error: "Desk is already the name of another of your devices (Linux, last seen Dec 19).", sameAs: "bbbbbbbbbbbb" } } } })],
    ["offline", "GitHub cannot be reached: changes wait here, Try again", at(STATES.offline)],
    ["public", "the repository is public: everything stopped, what to do", at(STATES.public)],
    ["right", "the sign-in is not allowed to save to the repository", at(STATES.right)],
    ["signin", "GitHub did not accept the sign-in", at(STATES.signin)],
    ["gone", "the repository was renamed or deleted", at(STATES.gone)],
    ["taken", "the repository of that name holds something else", at(STATES.taken)],
    ["git", "a program that private notes need is too old", at(STATES.git)],
    ["left", "two files are not sent and folders are left out: the line says so, the list is folded", at(STATES.left)],
    ["left-open", "the project opened: one folded line per reason (2 files that can be put right, with the button that opens a session for them, 544 folders that are no notes); a project that cannot sync with its reason", at(STATES.left, ["list", `row:${W}`])],
    ["left-names", "the folders left out opened: at most three names and how many more", at(STATES.left, ["list", `row:${W}`, `left:${W}:repository`])],
    ["leftout-open", "nothing to put right, but a folder the notes leave out and a link: the line on top says that files are left out, the closed row names both kinds, the opened one says what happened and that nothing is lost, with Sync some of these…", at(STATES.leftout, ["list", `row:${W}`])],
    ["held", "two projects that wait as a whole: another device's version of a file that is left out here, and a sync that failed; each says that nothing is lost", at(STATES.held, ["list"])],
    ["held-open", "the project that waits as a whole, opened: one button solves it in a new session of that project", at(STATES.held, ["list", `row:${W}`])],
    ["failed-open", "the project whose last sync failed, opened: the same button", at(STATES.held, ["list", "row:/sample/apad"])],
    ["held-working", "the same project while the session that solves it runs: the button opens that one", async (pg) => { await at(STATES.held, ["list", `row:${W}`])(pg); // the page is told of such a session, as the server does
      await pg.ev(`window.__events.onmessage({data:${J(J({ type: "sessions", sessions: [session("website", null, works(1), { path: W, workTask: NOTES_FIX })] }))}}); 1`); await pg.waitFor(`/^Open the session/.test((${byKey(`fix:${W}`)}||{}).textContent||'')`); }],
    ["held-stopped", "the same project once that session has stopped and something is still left: the button opens it, and Start again opens a new one", async (pg) => { await at(STATES.held, ["list", `row:${W}`])(pg);
      await pg.ev(`window.__events.onmessage({data:${J(J({ type: "sessions", sessions: [session("website", null, { ...works(1), s: "done" }, { path: W, workTask: NOTES_FIX })] }))}}); 1`); await pg.waitFor(`/^Start again/.test((${byKey(`fix:${W}:again`)}||{}).textContent||'')`); }],
    ["cannot", "projects that cannot sync (a notes folder that is no ordinary folder; notes that would become part of the project), each with its reason and Fix it in its row", at(STATES.cannot, ["list"])],
    ["many", "14 projects: how many are in sync, no project's name", at(STATES.many)],
    ["many-list", "the list of 14 projects opened, two with a very long name, with a search field", at(STATES.many, ["list"])],
    ["many-open", "a project with a very long name opened", at(STATES.many, ["list", `row:/sample/${LONG}`])],
    ["devices", "Your devices opened: Rename on this computer, Remove on the others", at(STATES.on, ["devices"])],
    ["rename", "Rename on this computer; two of the other devices share a name", at(STATES.twins, ["devices", "rename"])],
    ["error", "APAD does not answer while the page loads: the error and Try again only", async (pg) => { await at(STATES.on)(pg); await pg.ev(`(()=>{window.__notes.fail=true;document.getElementById('nav-notes-go').click();return 1})()`); await pg.waitFor(`!document.getElementById('notes-err').hidden`); }],
  ];
  try {
    for (const [name, what, prep] of shots) { await shoot(p, `menu-notes-${name}`, `${menu}: ${what}`, prep, PAGES); if (name === "held-working" || name === "held-stopped") await p.ev(`window.apad.refresh().then(() => 1)`); } // the real sessions again
    const card = (st: NotesState, o: Parameters<typeof safetyFor>[1] = {}) => async (pg: Page) => { await at(st, ["on"], { safety: safetyFor("ann", o) })(pg); await pg.waitFor(`document.getElementById('safe').open`); };
    await shoot(p, "notes-card", `${menu} → Turn on private notes…: the card of "Keep my work safe", for the notes alone (D138)`, card(STATES.off));
    await shoot(p, "notes-card-again", `${menu}, turned off after use → Turn on private notes…: the card also says that what was made meanwhile is included and which project stays stopped`, card(STATES.offagain, { earlier: true, stopped: [{ name: "notes-app", path: "/sample/notes-app" }] }));
    await shoot(p, "confirm-notes-off", `${menu} → Turn off private notes: the confirmation`, at(STATES.on, ["off"]));
    await shoot(p, "confirm-notes-remove", `${menu} → Your devices → Remove: the confirmation`, at(STATES.on, ["devices", "remove:bbbbbbbbbbbb"]));
  } finally { await p.ev(closeAll); await p.ev(unstage); await p.ev(`window.apad.withInfo({githubWaits:null,safety:null}); 0`); await p.ev(`${openMenu}; 1`); await p.waitFor(`document.getElementById('nav-notes').textContent==='off'`); await p.ev(closeAll); }
}
async function dialogTour(p: Page, s: { api: (q: string, o?: RequestInit) => Promise<any> }) {
  await s.api("/api/secrets", { method: "POST", body: J({ key: "github_token", value: TOUR_GH_TOKEN }) }); // a saved key, for its Remove confirmation
  await shoot(p, "menu-checking", "APAD menu in the first seconds after opening: the health check is still running", async (pg) => { await pg.ev(closeAll); await pg.ev(`(()=>{const f=window.fetch;window.fetch=(u,o)=>String(u).includes('/api/health')?new Promise((r)=>setTimeout(()=>r(f(u,o)),6000)):f(u,o);document.getElementById('health-recheck').click();${openMenu};setTimeout(()=>{window.fetch=f},500);return 1})()`); await still(pg); }); // the check held for 6 s, so its running state is what the shot shows
  await shoot(p, "menu-open", "APAD menu opened from the sidebar, the health check done (a phone shows the list of sections first)", async (pg) => { await pg.ev(closeAll); await pg.ev(`${openMenu}; 1`); await pg.waitFor(`!/Checking/.test(document.getElementById('health-sum').textContent)`, WIN ? 60000 : 20000); }, (z) => (z === "phone" ? "#menu .m-nav" : PAGES));
  const pages: [string, string][] = [["health", "Check APAD"], ["update", "Update"], ["computer", "This computer"], ["copy", "Share APAD (a clean copy without your data)"], ["playbook", "Rules"], ["artifacts", "Published pages (no copies yet)"], ["settings", "Settings"], ["signin", "Sign-in & secrets"]];
  for (const [pg, what] of pages) {
    await shoot(p, `menu-${pg}`, `APAD menu → ${what}`, menuAt(pg), PAGES);
    if (await p.ev(`!!document.querySelector('#menu .m-page[data-page=${J(pg)}] details')`)) await shoot(p, `menu-${pg}-advanced`, `APAD menu → ${what}, with "Advanced" and every "Show …" part opened`, menuAt(pg, true), PAGES);
  }
  await artifactTour(p, s);
  await reportsTour(p);
  await notesTour(p);
  await shoot(p, "menu-update-checked", "APAD menu → Update after a click on Check for updates (this sample copy is offline on purpose)", async (pg) => { await menuAt("update")(pg); await pg.ev(`document.getElementById('upd-check').click(); 1`); await pg.waitFor(`document.getElementById('upd-check').textContent!=='Checking…'`, 20000); }, PAGES);
  await shoot(p, "menu-update-news", "APAD menu → Update: what is new in this version, and an earlier version opened", async (pg) => { await menuAt("update")(pg); await pg.waitFor(`document.querySelector('#upd-old details')`, 10000); await pg.ev(`document.querySelector('#upd-old details').open=true; 1`); }, PAGES);
  // D99: the Update states a development copy never reaches by itself, staged from the answers an installed APAD gets
  const fake = (routes: Record<string, any>) => `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;const R=${J(routes)};window.fetch=(u,o)=>{const k=String(u).replace(/^https?:\\/\\/[^/]+/,'').split('?')[0];return k in R?Promise.resolve(new Response(JSON.stringify(R[k]),{status:200,headers:{'content-type':'application/json'}})):f(u,o)};return 1})()`;
  const unfake = `(()=>{if(window.__realFetch)window.fetch=window.__realFetch;return 1})()`;
  const rel = { version: "2026-12-02 1a2b3c4", notes: "- Folder chooser: Up and drives in every list\n- Session rows say what their amount is", news: shownOf("Find your folders faster.\n\n### Changed\n- **Every list of folders goes up and to other drives.** Choose *Up* at its top.\n- **Session rows** say what their amount is. It is what the session used so far.\n") };
  await shoot(p, "menu-update-found", "APAD menu → Update in an installed APAD after Check for updates found a newer version (it can also go back to the version before)", async (pg) => {
    await pg.ev(fake({ "/api/update": { checkout: false, ok: true, release: { state: "available", ...rel }, text: `Version ${rel.version} is available.` }, "/api/update/core": { version: "2026-01-20 0a1b2c3", canUndo: true } }));
    await menuAt("update")(pg); await pg.ev(`document.getElementById('upd-check').click(); 1`); await pg.waitFor(`document.getElementById('upd-check').textContent!=='Checking…'`, 10000); }, PAGES);
  await shoot(p, "menu-update-staged", "APAD menu → Update → Advanced → Update from another APAD folder, once a newer version from there is ready", async (pg) => {
    await pg.ev(fake({ "/api/update/core": { version: "2026-01-20 0a1b2c3", staged: { version: rel.version, changed: 12, added: 2, removed: 0 } } }));
    await menuAt("update", true, "document.getElementById('upd-folder').click()")(pg); await still(pg); }, PAGES);
  { // D60: which version is ready, the question that names it, and an update's result above every other notice
    const V = "2026-12-01 0a1b2c3", core = (version: string, relation: string, n: [number, number, number]) => ({ "/api/update/core": { version: V, staged: { id: "tour", version, relation, changed: n[0], added: n[1], removed: n[2] }, last: null } });
    const older = core("2026-11-20 4d5e6f7", "older", [53, 0, 42]), same = core(V, "same", [2, 0, 0]), newer = core("2026-12-02 1a2b3c4", "newer", [12, 2, 0]);
    const formWith = (c: Record<string, unknown>, then = "") => async (pg: Page) => { await pg.ev(closeAll); await pg.ev(fake(c)); await menuAt("update", true, "document.getElementById('upd-folder').click()")(pg); await still(pg); if (then) { await pg.ev(then); await still(pg); } };
    const go = "document.getElementById('updf-go').click(); 1";
    await shoot(p, "menu-update-older", "the same form when the folder holds an older version than the one running", formWith(older), PAGES);
    await shoot(p, "menu-update-same", "the same form when the folder holds the version already running, two of whose program files differ here", formWith(same), PAGES);
    await shoot(p, "menu-update-same-files", "the same form when the folder holds exactly the version and files already running", formWith(core(V, "same", [0, 0, 0])), PAGES);
    await shoot(p, "confirm-update", "Restart to update: the question names the version", formWith(newer, go));
    await shoot(p, "confirm-update-older", "Restart to update with an older version ready: the question", formWith(older, go));
    await shoot(p, "confirm-update-same", "Restart to update with the running version ready again: the question", formWith(same, go));
    await shoot(p, "menu-update-not-answering", "Copy and check it while APAD does not answer (it is restarting)", formWith(newer, `(()=>{const f=window.fetch;window.fetch=(u,o)=>String(u).includes('/api/update/stage')?Promise.reject(new TypeError('Failed to fetch')):f(u,o);document.getElementById('updf-source').value='/media/usb/APAD';document.getElementById('updf-check').click();return 1})()`), PAGES);
    const ready = { id: "other", version: "2026-12-03 7f8e9d0", relation: "newer", changed: 3, added: 0, removed: 0 }, U = await import("../server/update-core"), { didNotStart, Locked, Unwritable, whyNot } = await import("./swap");
    const answer = (what: string) => async (pg: Page) => { await formWith(newer, go)(pg); await pg.ev(`(()=>{const f=window.fetch;window.fetch=(u,o)=>String(u).includes('/api/update/apply')?${what}:f(u,o);document.getElementById('ask-yes').click();return 1})()`); await still(pg); };
    await shoot(p, "update-refused-other", "another version was made ready while the question was open: nothing was changed, and one button goes on with the one that is ready now", answer(`Promise.resolve(new Response(JSON.stringify(${J({ error: U.OTHER_STAGED, staged: ready })}),{status:409,headers:{'content-type':'application/json'}}))`));
    const closeNote = `(()=>{const x=[...document.querySelectorAll('#updnote button')].pop();if(x)x.click();return 1})()`; await p.ev(closeNote);
    const info = await s.api("/api/info"), APADAT = WIN ? "C:\\Users\\sample\\Desktop\\APAD" : "/home/sample/Desktop/APAD", sep = WIN ? "\\" : "/";
    const withResult = (update: object, claude: object = {}) => async (pg: Page) => { await pg.ev(closeAll); await pg.ev(fake({ "/api/info": { ...info, update: { at: new Date().toISOString(), ...update }, claude: { ...info.claude, ...claude } } })); await pg.ev(`${askAgain}; 1`); await pg.waitFor(`!document.getElementById('updnote').hidden`, 5000); await still(pg); };
    const back = { kind: "update", state: "rolledback", version: "2026-12-02 1a2b3c4", fromVersion: V, file: "web/index.html", retry: true }, others = { usable: false, signIn: { state: "none" }, hud: { ...(info.claude?.hud ?? {}), state: "ok", running: false, reasons: [], text: "installed", installedNote: true } };
    const failedBy = (e: unknown, more: object = {}) => withResult({ ...back, error: whyNot(V, e) }, more);
    await shoot(p, "update-failed-readonly", "right after an update that could not be put in place, its folder read-only; another notice and the Get started list wait behind it", failedBy(new Unwritable("web/index.html", `${APADAT}${sep}web`, "folder"), others));
    await shoot(p, "update-failed-owner", "the same when the APAD folder belongs to another user of this computer", failedBy(new Unwritable("README.md", APADAT, "folder", "maria")));
    await shoot(p, "update-failed-inuse", "the same when another program holds a file and the system does not say which", failedBy(new Locked("web/index.html", `${APADAT}${sep}web${sep}index.html`)));
    await shoot(p, "update-failed-inuse-named", "the same when the system names the program", failedBy(new Locked("web/index.html", `${APADAT}${sep}web${sep}index.html`, "Notepad")));
    await shoot(p, "update-failed-nostart", "the same when the new version did not start", withResult({ ...back, error: didNotStart(V, { slow: false, said: "cannot listen on 192.168.1.20: no such address on this computer" }) }));
    await shoot(p, "update-failed-unknown", "the same for a reason APAD does not know", failedBy(new Error("odd")));
    await shoot(p, "menu-update-failed", "APAD menu → Update after OK on a failed update: it still says so, with Retry", async (pg) => { await pg.ev(closeAll); const st = newer["/api/update/core"].staged; await pg.ev(fake({ "/api/update/core": { version: V, staged: st, last: { state: "rolledback", version: st.version, fromVersion: V, stagedId: "tour", error: whyNot(V, new Locked("web/index.html", `${APADAT}${sep}web${sep}index.html`)) } } })); await menuAt("update")(pg); await still(pg); }, PAGES);
    await shoot(p, "update-unfinished", "an update that was cut off: Restart APAD puts the previous version back; the same sentence as on the Update page", withResult({ kind: "update", state: "swapping", version: "2026-12-02 1a2b3c4", fromVersion: V, stuck: true, error: U.INTERRUPTED }));
    await shoot(p, "update-done", "right after a finished update; another notice and the Get started list wait behind it", withResult({ kind: "update", state: "done", version: "2026-12-02 1a2b3c4", fromVersion: V, canUndo: true }, others));
    await shoot(p, "update-done-paused", "the same when the restart paused sessions", async (pg) => { const list = await s.api("/api/sessions"); list.sessions = list.sessions.map((x: any) => (x.running ? { ...x, running: false, state: "interrupted", canResume: true, endedAt: new Date(Date.now() + 60000).toISOString() } : x)); const at = { at: new Date().toISOString() };
      await pg.ev(closeAll); await pg.ev(fake({ "/api/sessions": list, "/api/info": { ...info, update: { ...at, kind: "update", state: "done", version: "2026-12-02 1a2b3c4", fromVersion: V, canUndo: true } } })); await pg.ev(`${askAgain}; 1`); await pg.waitFor(`/paused/.test(document.getElementById('updnote').textContent)`, 5000); });
    await shoot(p, "update-undone", "right after going back to the previous version", withResult({ kind: "undo", state: "undone", version: V, fromVersion: "2026-12-02 1a2b3c4" }));
    await p.ev(unfake); await p.ev(closeNote);
    await shoot(p, "update-waiting", "between the question and the result: APAD restarts, the page waits and comes back by itself", answer("Promise.resolve(new Response('{\"ok\":true}',{status:200,headers:{'content-type':'application/json'}}))"));
  }
  await p.ev(closeAll); await p.ev(unfake); await p.reload(`!document.body.classList.contains('locked') && ${menuButton}`, 10000); await hideGetStarted(p);
  await p.ev(`${askAgain}; 1`); await p.waitFor(`document.getElementById('updnote').hidden && document.getElementById('topnote').hidden`, 8000); await hideGetStarted(p);
  await p.ev(unfake);
  await shoot(p, "menu-health-log", "APAD menu → Check APAD → Advanced → Show the log", async (pg) => { await menuAt("health", true)(pg); await pg.ev(`document.getElementById('menu-log').click(); 1`); await pg.waitFor(`!document.getElementById('log-box').hidden`, 8000); await pg.ev(`document.getElementById('log-box').scrollIntoView({block:'end'}); 1`); }, PAGES);
  // every kind of fix Health can offer, on sample rows (the real failures are shot on their own: menu-health-broken)
  const fixRows = [{ ok: false, name: "claude", detail: `Claude Code was found at ${join(home, ".local", "bin", "claude")}, but APAD's command does not reach it`, fix: `claude-use:${join(home, ".local", "bin", "claude")}` },
    { ok: "warn", name: "first run", detail: "Claude Code will first show its theme and login-method screens in every session (fresh login folder)", fix: "claude-skip-onboarding" },
    { ok: "warn", name: "git id", detail: "no name and e-mail for saving playbook lessons yet: lessons, and the updates of projects' rules files, cannot be saved", fix: "form:git-identity:playbook" },
    { ok: "warn", name: "settings", detail: "a setting is not understood — change or remove it in APAD menu → Settings", fix: "form:settings" },
    { ok: "warn", name: "sign-in", detail: "API key from APAD's settings — pay per token, billed to that key (not your subscription)", fix: "form:secrets" },
    { ok: "warn", name: "features", detail: "Claude Code refuses an option APAD passes", fix: "helper-settings" },
    { ok: "warn", slow: true, name: "python", detail: "slow to answer. It is installed; nothing to install." }];
  const healthFake = `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(!String(u).includes('/api/health'))return r;const j=await r.clone().json();const add=${J(fixRows)};j.results=(j.results||[]).filter((x)=>!add.some((a)=>a.name===x.name)).concat(add);return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`;
  await shoot(p, "menu-health-fixes", "APAD menu → Check APAD with one sample row for each kind of fix it can offer (Claude Code found elsewhere, first-run screens, no name for commits, a setting, an API key, a refused option), and a slow program", async (pg) => {
    await pg.ev(healthFake); await menuAt("health")(pg); await pg.ev(`document.getElementById('health-recheck').click(); 1`); await pg.waitFor(`!/Checking/.test(document.getElementById('health-sum').textContent)`, WIN ? 60000 : 20000); }, PAGES);
  await shoot(p, "gitid-dialog", "Check APAD → Set name and e-mail… (the name and e-mail saved with lessons)", async (pg) => { await pg.ev(`(()=>{const b=[...document.querySelectorAll('#health button.fix')].find((x)=>/Set name/.test(x.textContent));if(b)b.click();return !!b})()`); await still(pg); await pg.ev(`document.getElementById('gitid').scrollIntoView({block:'end'}); 1`); await still(pg); });
  await p.ev(`(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();if(window.__realFetch)window.fetch=window.__realFetch;document.getElementById('health-recheck').click();return 1})()`); await still(p);
  await shoot(p, "menu-update-folder", "APAD menu → Update → Advanced → Update from another APAD folder…", menuAt("update", true, "document.getElementById('upd-folder').click()"), PAGES);
  await shoot(p, "menu-signin-token", "Sign-in & secrets → Signing in on another computer → Create a portable sign-in token… (its steps)", menuAt("signin", false, "document.getElementById('secrets-more').open=true;document.getElementById('token-new').click()"), PAGES);
  // D77: Health when this folder is not ready for the other system yet (offline) and still holds an old Claude Code copy
  // (two result lines added to the real answer, as a folder from before D77 on an offline computer gets them)
  await shoot(p, "menu-health-d77", "APAD menu → Check APAD on an offline computer, in an APAD folder from before D77: the other system's runtime is not there yet, and an old copy of Claude Code is", async (pg) => {
    await pg.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(!String(u).includes('/api/health'))return r;const j=await r.clone().json();j.results=(j.results||[]).filter((x)=>x.name!=='systems').concat([{ok:'warn',name:'systems',optional:true,detail:'55 MB still to fetch for ${WIN ? "Linux" : "Windows"}, by itself when online'},{ok:'warn',name:'old claude',detail:"This folder still holds an old copy of Claude Code (about 230 MB) that APAD no longer uses. Claude Code now comes from Anthropic's installer and updates itself; removing the copy frees that space",fix:'task:remove-old-claude'}]);return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};document.getElementById('health-recheck').click();return 1})()`);
    await menuAt("health")(pg); await pg.ev(`document.getElementById('health-recheck').click(); 1`); await pg.waitFor(`!/Checking/.test(document.getElementById('health-sum').textContent)`, WIN ? 60000 : 20000);
  }, PAGES);
  await shoot(p, "confirm-oldclaude", "APAD menu → Check APAD → Remove the old Claude Code copy… (the confirmation)", async (pg) => { await pg.ev(`(()=>{const b=document.querySelector('#health-sec li[data-check="old claude"] button.fix');if(b)b.click();return !!b})()`); await still(pg); });
  await p.ev(`(()=>{if(window.__realFetch){window.fetch=window.__realFetch;}document.getElementById('task-confirm').close();return 1})()`);
  const copyTo = join(tmp, "USB stick", "APAD");
  await shoot(p, "menu-copy-done", "Share APAD after Make the copy (a clean copy, both systems)", async (pg) => {
    rmSync(join(tmp, "USB stick"), { recursive: true, force: true }); await menuAt("copy")(pg);
    await pg.ev(`(()=>{const t=document.getElementById('copy-target');t.value=${J(copyTo)};document.getElementById('copy-go').click();return 1})()`);
    await pg.waitFor(`/ready|not made|could not|Choose/.test(document.getElementById('copy-msg').textContent)`, 90000);
    await pg.ev(`(()=>{const m=document.getElementById('copy-msg');m.scrollIntoView({block:'center'});return 1})()`);
  });
  // each confirmation, opened where it appears
  await shoot(p, "confirm-stop", "APAD menu → Stop APAD: the confirmation (one session is running)", confirmOf("health", "#menu-stop"));
  await shoot(p, "confirm-restart", "APAD menu → Restart APAD: the confirmation", confirmOf("health", "#menu-restart"));
  await p.ev(closeAll); await menuAt("health")(p);
  const fixes = JSON.parse(String(await p.ev(`JSON.stringify([...document.querySelectorAll('#health li, #health-opt li')].map((l)=>[l.dataset.check,l.querySelector('button.fix')&&l.querySelector('button.fix').textContent,l.querySelector('b')&&l.querySelector('b').textContent.replace(/^\\W+/,'')]).filter((x)=>x[1]))`) || "[]")) as [string, string, string][];
  let fixN = 0;
  for (const [check, label, row] of fixes) await shoot(p, `confirm-healthfix${++fixN}`, `APAD menu → Check APAD → the row "${row}" → its button "${label}" (what it opens)`, confirmOf("health", `#health-sec li[data-check=${J(check)}] button.fix`));
  const tasks = JSON.parse(String(await p.ev(`JSON.stringify([...document.querySelectorAll('#menu .m-page [data-task]')].filter((b)=>!b.hidden&&!/upd-(go|stash)/.test(b.id)).map((b)=>[b.closest('.m-page').dataset.page,b.dataset.task,b.textContent]))`) || "[]")) as [string, string, string][];
  for (const [pg, id, label] of tasks) await shoot(p, `confirm-task-${id}`, `APAD menu → ${pg} → Advanced → "${label}": its confirmation`, confirmOf(pg, `#menu [data-task=${J(id)}]`, true));
  await shoot(p, "confirm-task-details", "a task confirmation with \"Show details\" opened", async (q) => { await confirmOf("health", "#menu [data-task=doctor]", true)(q); await q.ev(`document.querySelector('#task-confirm details').open=true; 1`); });
  await shoot(p, "confirm-reset-settings", "APAD menu → Settings → Advanced → Reset all settings to defaults…: the confirmation", confirmOf("settings", "#settings-reset", true));
  await shoot(p, "confirm-remove-key", "APAD menu → Sign-in & secrets → Remove (a saved GitHub token): the confirmation", async (q) => { await menuAt("signin")(q); await q.waitFor(`[...document.querySelectorAll('#secrets li[data-key=github_token] button')].some((b)=>b.textContent==='Remove')`, 5000); await q.ev(`[...document.querySelectorAll('#secrets li[data-key=github_token] button')].find((b)=>b.textContent==='Remove').click(); 1`); await still(q); });
  await shoot(p, "playbook-repoint", "APAD menu → Rules → Advanced → Find project files that point to an old playbook…", async (q) => { await confirmOf("playbook", "#pbm-repoint", true)(q); await q.waitFor(`!/checking/.test(document.getElementById('repoint-msg').textContent)`, 10000); }, "#repoint");
  if (fixes.some(([c]) => c === "claude hud")) await shoot(p, "hud-dialog", "APAD menu → Check APAD → Set up Claude HUD…", async (q) => { await confirmOf("health", `#health-sec li[data-check="claude hud"] button.fix`)(q); await still(q); }, "#hud");
  // the other dialogs
  const proj = async (q: Page, sub = "") => { await q.ev(closeAll); await q.ev(`${openProjectSettings("data-tools")}; 1`); await still(q); if (sub) { await q.ev(sub); await still(q); } };
  if (!(await p.reload(`!document.body.classList.contains('locked') && ${projectRows}.length > 0`, 15000))) throw new Error("the page did not come back"); // without the answers that were staged before
  await shoot(p, "project-dialog", "Project settings, from the foot of a project's page: its folder, git, rules and a session with options", (q) => proj(q), PROJECT_DIALOG);
  await shoot(p, "project-dialog-advanced", "Project settings with Start a session with options and Show details opened", (q) => proj(q, `(()=>{for(const d of document.querySelectorAll('${PROJECT_DIALOG} details'))d.open=true;return 1})()`), PROJECT_DIALOG);
  await shoot(p, "project-dialog-not-set-up", "the dialog of a project without a history (git) that is not set up yet: Set it up, with the box for a history", async (q) => { await q.ev(closeAll); await q.ev(`${openProjectSettings("notes-app")}; 1`); await q.waitFor(`document.getElementById('launch-git').getClientRects().length > 0`, 5000); }, PROJECT_DIALOG);
  // D132: the answers about the private copies staged (a tour never reaches GitHub): the page's own render of each state
  const copyLine = (c: Record<string, unknown>) => async (q: Page) => { await q.ev(closeAll); await q.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=(u,o)=>String(u).startsWith('/api/backup?')?Promise.resolve(new Response(JSON.stringify({copy:{path:decodeURIComponent(String(u).split('path=')[1]),...${J(c)}}}),{status:200,headers:{'content-type':'application/json'}})):f(u,o);
    ${openProjectSettings("website")};return 1})()`); await q.waitFor(`!document.getElementById('launch-copy').hidden`, 5000); await q.ev(`window.fetch=window.__realFetch; 1`); };
  const at = new Date(); at.setHours(18, 2, 0, 0); const web = "https://github.com/sample-user/website";
  await shoot(p, "project-dialog-copy", "Project settings with private copies on: its copy is up to date, with the address and Stop copying", copyLine({ state: "ok", at: at.getTime(), url: web, branch: "main" }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-copy-found", "the same when the history holds what looks like a key: it waits, and why; a session can take it out, or it is sent as it is", copyLine({ state: "found", needs: true, fix: "apad:history", head: "1a2b3c4", why: "The history holds what looks like a key or a password file: config.ini (commit 1a2b3c4).", problem: { title: "The private copy is not being sent", text: "Something in this project's history looks like a password or key, and APAD sends none.", left: "the private copy is still not sent", detail: "Found: config.ini (commit 1a2b3c4)." } }), PROJECT_DIALOG);
  // "Fix it" where a project's git needs it: the state told as the server tells it
  const gitLine = (say: Record<string, unknown>, ...more: object[]) => async (q: Page) => { await q.ev(closeAll); await q.ev(`(()=>{${openProjectSettings("website")};return 1})()`); await q.waitFor(`document.getElementById("launch").open&&!/checking/.test(document.getElementById("launch-gitstate").textContent)`, 8000); await q.ev(`(()=>{for(const m of ${J([{ type: "git", git: { state: "diverged", canUpdate: false, fix: "apad:git", short: "x", submodules: [], reach: null, text: 'This project was changed here and on another device (2 saved changes here, 3 there). The two have to be put together.', problem: { title: "This project was changed here and on another device", text: "The two versions have to be put together. Both are kept.", left: "the two versions are still not put together", detail: 'This folder has 2 commits that are not on origin/main. origin/main has 3 commits that are not in this folder. The newest: "Opening hours" by Ann, 2 h ago.' }, ...say } }, ...more])}){const o=m.git||m.copy;o.path=${J(join(root, "website"))};if(m.type==='backup')m.path=o.path;window.__events.onmessage({data:JSON.stringify(m)})}return 1})()`); await q.waitFor(`!!document.querySelector('#launch .fix-part')`, 5000); };
  await shoot(p, "project-dialog-git-fix", "Project settings when the folder and its server both have new commits, which the private copy waits for too: one block for both", gitLine({}, { type: "backup", copy: { state: "waits", needs: true, fix: "apad:git", why: "The copy on GitHub holds work that this folder never had, so APAD sends nothing until the two are put together.", problem: { title: "The private copy is not being sent", text: "The copy on GitHub holds work that this folder does not have. The two have to be put together.", left: "the private copy is still not sent" } } }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-git-sent-here", "Project settings when newer work was sent from this computer itself, from another folder: one calm line and a quiet button, no block", async (q) => { await q.ev(closeAll); await q.ev(`(()=>{${openProjectSettings("website")};return 1})()`); await q.waitFor(`document.getElementById("launch").open&&!/checking/.test(document.getElementById("launch-gitstate").textContent)`, 8000);
    await q.ev(`window.__events.onmessage({data:${J(J({ type: "git", git: { path: join(root, "website"), at: 9e12, state: "behind", from: "here", behind: 2, ahead: 0, dirty: 0, canUpdate: false, short: "", submodules: [], reach: null, text: "Newer work that was sent from this computer is not in this folder yet." } }))}}); 1`); await q.waitFor(`!!document.querySelector('#launch-gitstate button')`, 5000); await q.ev(`document.getElementById('launch-gitstate').scrollIntoView({block:'center'}); 1`); }, PROJECT_DIALOG);
  await shoot(p, "project-dialog-copy-waits", "the same when GitHub cannot be reached: it waits and tries again by itself", copyLine({ state: "waits", why: "GitHub could not be reached (no internet connection?)." }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-copy-stopped", "the same after Stop copying: Copy again", copyLine({ state: "stopped", at: at.getTime(), url: web }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-copy-off", "the same with private copies switched off in Settings: when the last copy was made", copyLine({ state: "off", at: at.getTime(), url: web }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-copy-signin", "the same when there is no GitHub sign-in: the button to sign in", copyLine({ state: "waits", signin: true, why: "APAD needs your GitHub sign-in for this." }), PROJECT_DIALOG);
  // D135: the line about the mockups in Penpot, staged in the same way
  const mockupLine = (m: Record<string, unknown>) => async (q: Page) => { await q.ev(closeAll); await q.ev(`(()=>{const f=window.fetch;window.__f=f;window.fetch=(u,o)=>String(u).startsWith('/api/penpot?')?Promise.resolve(new Response(JSON.stringify({mockups:{url:'https://design.penpot.app/#/dashboard/files',...${J(m)}}}),{status:200,headers:{'content-type':'application/json'}})):f(u,o);
    ${openProjectSettings("website")};return 1})()`); await q.waitFor(`!document.getElementById('launch-mockups').hidden`, 5000); await q.ev(`window.fetch=window.__f; 1`); };
  await shoot(p, "project-dialog-mockups", "Project settings with a Penpot token saved: how many of its mockups are in the user's Penpot, and the way there", mockupLine({ n: 3, state: "ok" }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-mockups-waits", "the same when a new mockup waits because Penpot cannot be reached", mockupLine({ n: 3, state: "waits", why: "Penpot could not be reached. APAD tries again after the session's next answer." }), PROJECT_DIALOG);
  const gateLine = (v: Record<string, unknown>) => async (q: Page) => { await q.ev(closeAll); await q.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=(u,o)=>String(u).startsWith('/api/gate?')?Promise.resolve(new Response(JSON.stringify({gate:{path:decodeURIComponent(String(u).split('path=')[1]),...${J(v)}}}),{status:200,headers:{'content-type':'application/json'}})):f(u,o);
    ${openProjectSettings("website")};return 1})()`); await q.waitFor(`!document.getElementById('launch-gate').hidden`, 5000); }; // the answer stays until the last of these pictures: an open dialog asks again
  await shoot(p, "project-dialog-gate-passes", "Project settings with safety checks (D134): the project's test passes, and the switch", gateLine({ state: "on", test: "passes", at: at.getTime() }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-gate-fails", "the same when the last self-test failed and the work is kept on another branch", gateLine({ state: "on", test: "fails", fix: "apad:test", at: at.getTime(), branch: "unfinished-login", main: "main" }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-gate-changed", "the same when files changed after the run that passed", gateLine({ state: "on", test: "changed", at: at.getTime() }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-gate-partly", "the same after another program put its own hook in place of one of APAD's: partly protected, what is not checked, and Finish the protection", gateLine({ state: "partly", fixChecks: "apad:checks", missing: ["pre-push"], test: "passes", at: at.getTime() }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-gate-off", "the same with the safety checks off: not protected, on top, with what they give and the switch", gateLine({ state: "off" }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-gate-own", "a project with checks of its own: what APAD cannot tell, when they run, what a press gives, and Turn safety checks on", gateLine({ state: "own", has: { hooks: ["pre-commit", "pre-push"], path: ".githooks" } }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-gate-own-none-runs", "the same where none of the project's own checks runs", gateLine({ state: "own", has: { hooks: [], path: ".githooks" } }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-gate-own-name", "the same where only the name of the self-test is taken", gateLine({ state: "own", has: { hooks: [], alias: true } }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-gate-keys", "APAD's checks beside the project's own, while the one that looks for passwords and keys does not run yet", gateLine({ state: "partly", fixChecks: "apad:checks", missing: ["pre-commit"], test: "never" }), PROJECT_DIALOG);
  await shoot(p, "project-dialog-gate-idle", "the same while none of APAD's checks runs yet", gateLine({ state: "partly", idle: true, fixChecks: "apad:checks", missing: ["pre-commit", "pre-merge-commit", "pre-push"], test: "never" }), PROJECT_DIALOG);
  await p.ev(`if(window.__realFetch)window.fetch=window.__realFetch;1`);
  await shoot(p, "browse-dialog", "APAD menu → Share APAD → Browse… beside the folder field, the field holding a folder on the USB stick: the folder chooser there (the same one opens beside every folder field)", async (q) => { await menuAt("copy")(q); mkdirSync(join(tmp, "drives", "USB STICK", "Photos"), { recursive: true }); mkdirSync(join(tmp, "drives", "USB STICK", "Backups"), { recursive: true });
    await q.ev(`(()=>{document.getElementById('copy-target').value=${J(join(tmp, "drives", "USB STICK"))};document.querySelector('[data-browse=copy-target]').click();return 1})()`); await q.waitFor(`document.getElementById('browse').open && document.querySelectorAll('#browse-list li').length > 0`, 8000); }, "#browse-list");
  await shoot(p, "newproject-dialog", "the panel's New project", async (q) => { await q.ev(closeAll); await q.ev(`${pressNewProject}; 1`); await still(q); }, "#newproj");
  await shoot(p, "newproject-have-one", "New project → Add a project you already have: that dialog, with the way back to a new project", async (q) => { await q.ev(closeAll); await q.ev(`${pressNewProject}; 1`); await still(q); await q.ev(`${pressHaveOne}; 1`); await still(q); }, "#integ");
  await shoot(p, "newproject-dialog-named", "New project with a name typed: where it will be made, Create enabled", async (q) => { await q.ev(closeAll); await q.ev(`${pressNewProject}; 1`); await still(q); await q.ev(`(()=>{const i=document.getElementById('newproj-name');i.value='sample-project';i.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`); await still(q); }, "#newproj");
  await shoot(p, "integrate-dialog-github", "Add a project with \"A GitHub link\" chosen", async (q) => { await q.ev(closeAll); await q.ev(`${pressAddProject}; 1`); await still(q); await q.ev(`(()=>{const r=document.getElementById('integ-src-github');r.checked=true;r.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await still(q); }, "#integ");
  await shoot(p, "integrate-dialog", "New project's other way in: a project you already have, set up with the playbook", async (q) => { await q.ev(closeAll); await q.ev(`${pressAddProject}; 1`); await still(q); }, "#integ");
  const dots = async (q: Page, act = "") => { await q.ev(closeAll); if (await q.ev(`innerWidth < 720`)) { await q.ev(`${openPanel}; 1`); await still(q); } await q.ev(`document.querySelector('#panel-list .p-now:not(.stopped) .p-dots').click(); 1`); await still(q); if (act) { await q.ev(`${pressAct(act)}; 1`); await still(q); } };
  await shoot(p, "session-acts", "the dots of the running session: what can be done with it", (q) => dots(q));
  await shoot(p, "session-acts-stopped", "the dots of a session that stopped", async (q) => { await q.ev(closeAll); if (await q.ev(`innerWidth < 720`)) await q.ev(`${openPanel}; 1`); await q.ev(`${showPast};document.querySelector('#panel-list .p-now.stopped .p-dots').click(); 1`); await still(q); });
  await shoot(p, "confirm-close-session", "End session of the running session: the question in its place", (q) => dots(q, "End session"));
  await p.ev(closeAll);
}

// a healthy day: nothing to repair, nothing waiting, one session at work. Its shots are the front page's pictures, so the
// words on them are checked (NOT_HEALTHY, the run's folder), nothing is cut off in the two pictures, and Health has no row but passed ones
async function healthyTour() {
  const hHome = join(tmp, "healthy"), hRoot = join(hHome, "Projects"), hCfgDir = join(hHome, ".claude"), hFake = join(hHome, "claude.ts"), hCfg = join(hHome, "cfg.md");
  mkdirSync(join(hCfgDir, "sessions"), { recursive: true }); writeFileSync(join(hCfgDir, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true }));
  for (const n of SAMPLE_PROJECTS) { const d = join(hRoot, n); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "README.md"), `# ${n}\n`);
    for (const x of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "start"]]) Bun.spawnSync(["git", "-C", d, "-c", "user.name=Sample User", "-c", "user.email=sample@example.invalid", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...x], { stdout: "ignore", stderr: "ignore" }); }
  writeFileSync(hFake, standIn(SAMPLE_SCREEN)); writeFileSync(scen, usageText(34, 41, 28));
  writeFileSync(hCfg, `## Portal\n- port: ${port}\n## Projects\n- root: ${hRoot}\n## Claude\n- command: ${process.execPath} ${hFake}\n- config_dir: ${hCfgDir}\n`);
  const must = (ok: unknown, what: string) => { if (!ok) throw new Error(`the healthy sample state: ${what}`); };
  const s = await startServer(join(hHome, "run"), { APAD_TEST_HEALTH_LIMIT_MS: "600000" /* a slow computer is no finding */, HOME: hHome, ...(WIN ? { USERPROFILE: hHome } : {}) }, hCfg);
  const list = async () => (await s.api("/api/sessions")).sessions as any[], P = (n: string) => join(hRoot, n);
  // two sessions of earlier, closed by the user, each with its conversation where Claude Code keeps it: they can be resumed
  for (const [name, label] of [["recipes", "shopping list"], ["photos", "find duplicates"]]) {
    const x = (await s.api("/api/sessions", { method: "POST", body: J({ path: P(name), label }) })).session;
    await s.api(`/api/sessions/${x.id}/kill`, { method: "POST" }); const now = async () => (await list()).find((y) => y.id === x.id);
    must(await until(async () => (await now())?.state === "ended"), `the ${name} session did not close`);
    const id = (await now()).claudeSessionId, dir = join(hCfgDir, "projects", P(name).replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}.jsonl`), J({ type: "user", cwd: P(name), sessionId: id, message: { role: "user", content: label } }) + "\n");
    must(await until(async () => (await now())?.canResume), `the closed ${name} session cannot be resumed`);
  }
  const live = (await s.api("/api/sessions", { method: "POST", body: J({ path: P("garden-planner"), label: "harvest date", cols: 100, rows: 30 }) })).session;
  // Remote Control connected, in Claude Code's own list, under the id the session was started with
  must(await until(async () => { const x = (await list()).find((y) => y.id === live.id); if (x?.claudeSessionId) writeFileSync(join(hCfgDir, "sessions", "4242.json"), J({ pid: 4242, sessionId: x.claudeSessionId, bridgeSessionId: "session_01Healthy" })); return x?.rc?.link; }, 0, 500), "Remote Control is not connected");
  // Health: the server's own answer; only the rows about the computer the tour runs on may differ, and they are shown as fine
  const h = await s.api("/api/health"); must(h.results, `Check APAD gave no answer: ${h.error}`); const bad = (h.results as any[]).filter((r) => r.ok !== true && !COMPUTER_ROWS.includes(r.name));
  must(!bad.length, `Check APAD has a problem: ${bad.map((r) => `${r.name}: ${r.detail}`).join("; ")}`);
  const seen = new Set<string>(), results = (h.results as any[]).filter((r) => !seen.has(r.name) && seen.add(r.name)).map((r) => ({ ok: true, name: r.name, detail: HEALTHY_ROWS[r.name] ?? r.detail }));
  const p = await b.page(s.url, `{const f=window.fetch;window.fetch=(u,o)=>String(u).includes('/api/health')?Promise.resolve(new Response(${J(J({ ...h, problems: 0, results }))},{status:200,headers:{'content-type':'application/json'}})):f(u,o)}`);
  must(await p.waitFor(`document.body && !document.body.classList.contains('locked')`), "the page did not open");
  await p.ev(`fetch('/api/usage/refresh',{method:'POST',headers:{authorization:'Bearer '+${J(s.token)}}})`);
  must(await p.waitFor(`/^5-hour limit: |^Weekly limit: /.test(${usageFoot}) && !/not known/.test(${usageFoot})`), "no usage numbers");
  // what the page says, judged before anyone looks at the picture
  const judge = async (name: string) => {
    const r = JSON.parse(await p.ev(`(()=>{const on=(e)=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
      return JSON.stringify({text:document.body.innerText,notes:['notice','topnote','updnote','getstarted','banner'].filter((i)=>{const e=document.getElementById(i);return e&&on(e)}),
        cut:[...document.querySelectorAll('body *')].filter((e)=>on(e)&&(getComputedStyle(e).textOverflow==='ellipsis'&&e.scrollWidth>e.clientWidth+1 || getComputedStyle(e).webkitLineClamp!=='none' && e.scrollHeight>e.clientHeight+1)).map((e)=>(e.id||e.className||e.tagName)+': '+e.textContent.trim().slice(0,60)+' (+'+(e.scrollWidth-e.clientWidth)+'px)')})})()`) as string);
    const text = `${r.text}\n${await p.term()}`, word = NOT_HEALTHY.exec(text)?.[0] ?? (text.includes(basename(tmp)) ? "the run's own folder" : "");
    if (process.argv.includes("--text")) console.log(`--- ${name}\n${text}`);
    must(!word, `${name} shows "${word}"`); must(!r.notes.length, `${name} shows a notice (${r.notes.join(", ")})`); must(!r.cut.length || !Object.values(PICTURES).includes(`${name}.png`), `${name} cuts text off (${r.cut.join(" | ")})`);
  };
  const shot = async (name: string, what: string, prep?: (pg: Page) => Promise<void>, scroller?: string) => { await shoot(p, name, what, async (pg, size) => { if (prep) await prep(pg); await still(pg); await judge(`${name}-${size}`); }, scroller); };
  await shot("healthy-home", "a healthy day, no session open: one running, two to resume; no notice (the phone size is a front page picture)");
  await shot("healthy-health", "APAD menu → Check APAD with every check passed", menuAt("health"), PAGES);
  await p.ev(closeAll); await p.ev(`window.apad.attachId(${J(live.id)}); 0`);
  await chipLit(p, s, live.id, hCfgDir);
  await shot("healthy-session", "a healthy day, the running session open with a short invented conversation (the desktop size is a front page picture)", async (pg) => { must(await until(async () => /for shortcuts/.test(await pg.term())), "the conversation is not in the terminal"); });
  await p.close(); await stop(s);
  if (!pictures) return;
  mkdirSync(join(APAD_DIR, PICTURE_DIR), { recursive: true });
  for (const [f, from] of Object.entries(PICTURES)) { const n = readFileSync(join(out, from)).length; must(n <= PICTURE_CAP, `${f} has ${n} bytes, the limit is ${PICTURE_CAP}`); cpSync(join(out, from), join(APAD_DIR, PICTURE_DIR, f)); console.log(`${PICTURE_DIR}/${f}: ${n} bytes`); }
}
async function fullTour() {
  // 1) a normal day: usage fresh, a few sessions (one live, one closed by the user, one with a long label)
  writeFileSync(scen, usageText(34, 62, 81));
  const s = await startServer(join(tmp, "state1"));
  const P = (n: string) => join(root, n);
  const live = (await s.api("/api/sessions", { method: "POST", body: JSON.stringify({ path: P("apad"), cols: 100, rows: 30 }) })).session;
  const k = (await s.api("/api/sessions", { method: "POST", body: JSON.stringify({ path: P("website"), label: "login form validation for the sign-up page" }) })).session;
  await Bun.sleep(600); await s.api(`/api/sessions/${k.id}/kill`, { method: "POST" });
  const t = (await s.api("/api/sessions", { method: "POST", body: JSON.stringify({ path: P("data-tools") }) })).session;
  await Bun.sleep(600); await s.api(`/api/sessions/${t.id}/kill`, { method: "POST" });
  // D99: the data-tools session closed by the user CAN be resumed — its conversation is on disk where
  // Claude Code keeps it — and the project has an older conversation too; the website one has none (not resumable)
  { const tNow = (await s.api("/api/sessions")).sessions.find((x: any) => x.id === t.id);
    const tdir = join(cfgDir, "projects", P("data-tools").replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(tdir, { recursive: true });
    const conv = (id: string, prompt: string, ago: number) => { const f = join(tdir, `${id}.jsonl`);
      writeFileSync(f, [{ type: "user", cwd: P("data-tools"), sessionId: id, message: { role: "user", content: prompt } }, { type: "last-prompt", lastPrompt: prompt, sessionId: id }].map((x) => JSON.stringify(x)).join("\n") + "\n");
      const at = (Date.now() - ago) / 1000; utimesSync(f, at, at); };
    conv("00000000-0000-4000-8000-000000000002", "Add input validation to the form", 2 * 86400e3);
    for (let i = 1; i <= 26; i++) conv(`00000000-0000-4000-9000-0000000000${String(i).padStart(2, "0")}`, `Earlier talk ${i}`, (10 + i) * 86400e3); // more than one page of them
    if (tNow?.claudeSessionId) conv(tNow.claudeSessionId, "Rename the config keys", 20 * 60e3);
    if (!(await s.api("/api/sessions")).sessions.find((x: any) => x.id === t.id)?.canResume) throw new Error("the sample's closed data-tools session is not resumable"); }
  const p = await b.page(s.url);
  await p.waitFor(`document.body && !document.body.classList.contains('locked')`, 10000);
  await p.ev(`fetch('/api/usage/refresh',{method:'POST',headers:{authorization:'Bearer '+${JSON.stringify(s.token)}}})`);
  await hideGetStarted(p);
  await p.waitFor(`/81 % used/.test(${usageFoot})`, 8000);
  await shoot(p, "home-normal", "no session open; usage fresh (5h 34%, week 62%, Fable week 81%); 3 sessions (1 live; 2 closed by the user, of which data-tools can be resumed); a configured project folder that does not exist (the panel's card)");
  rmSync(join(tmp, "state1", "remote-control-notice-seen"), { force: true }); await p.reload();
  await p.waitFor(`/Remote Control/.test(document.getElementById('topnote').textContent)`, 10000); await hideGetStarted(p);
  await shoot(p, "home-remote-control-notice", "the one-time note after the update that made Remote Control the default (D95)");
  await p.ev(`[...document.querySelectorAll('#topnote button')].find(b=>b.textContent==='OK').click(); 0`); await p.waitFor(`document.getElementById('topnote').hidden`, 5000);
  await shoot(p, "home-notes-record", "the one-time line after the update for who had private notes on: they carry the record of tasks now, and how to stop it (D101)", async (q) => { await q.ev(`window.apad.withInfo({notesRecord:true}); 0`); await q.waitFor(`!!document.getElementById('record-line')?.checkVisibility()`, 5000); });
  await p.ev(`[...document.querySelectorAll('#topnote button')].find(b=>b.textContent==='OK').click(); 0`); await p.waitFor(`document.getElementById('topnote').hidden`, 5000);
  await shoot(p, "home-notes-memory", "the one line for who has private notes on: what sessions remember goes with them, with the way to leave it out (D101)", async (q) => { await q.ev(`window.apad.withInfo({notesMemory:true}); 0`); await q.waitFor(`!!document.getElementById('memory-line')?.checkVisibility()`, 5000); });
  await p.ev(`window.apad.withInfo({notesMemory:false}); 0`); await p.waitFor(`document.getElementById('topnote').hidden`, 5000);
  { // D138: one yes for all that keeps the user's work safe: the card, the result's lines, the page and a later yes (staged)
    const part = (on: boolean, more: object = {}) => ({ on, answered: on, ...more }), view = (o: object = {}) => J({ ask: ["gate", "backup", "pages", "notes"], parts: { gate: part(false, { some: true }), backup: part(false), pages: part(false), notes: part(false) }, login: "ann", sign: "ok", result: null, ...o });
    const all = { gate: part(true), backup: part(true), pages: part(true), notes: part(true) }, withSafety = (o: object) => `window.apad.withInfo({safety:${view(o)}}); 0`, note = (re: string) => `${re}.test(document.getElementById('topnote').textContent)`;
    await shoot(p, "home-safety-card", "the one question: what a yes switches on, what is made on GitHub and in which account (D138)", async (q) => { await q.ev(withSafety({})); await q.waitFor(note("/Keep my work safe/"), 5000); });
    await shoot(p, "home-safety-card-nosignin", "the one question where APAD has no GitHub sign-in: in the account signed in to next (D138)", async (q) => { await q.ev(withSafety({ sign: "none", login: "" })); await q.waitFor(note("/sign in to next/"), 5000); });
    await shoot(p, "home-safety-card-one", "the one question for one part that was never answered: what is made, its name and its account (D138)", async (q) => { await q.ev(withSafety({ ask: ["notes"], parts: { ...all, notes: part(false) } })); await q.waitFor(note("/named apad-private-notes/"), 5000); });
    const moved = { ask: ["backup", "pages", "notes"], login: "bea", parts: { gate: part(true), backup: part(true, { again: "ann" }), pages: part(true, { again: "ann" }), notes: part(true, { again: "ann" }) } };
    await shoot(p, "home-safety-card-moved", "all was on, and APAD is signed in to GitHub as another account now: both are named, with a way back; nothing is sent until the answer (D138)", async (q) => { await q.ev(withSafety(moved)); await q.waitFor(note("/changed from ann to bea/"), 5000); });
    await shoot(p, "home-safety-card-unknown", "all was on, and for which account is not known (D138)", async (q) => { await q.ev(withSafety({ ...moved, parts: { ...moved.parts, ...Object.fromEntries(["backup", "pages", "notes"].map((x) => [x, part(true, { again: "" })])) } })); await q.waitFor(note("/does not know which GitHub account/"), 5000); });
    for (const [name, what, result, re, more] of [["signin", "the yes is kept, the sign-in to GitHub is missing", { kind: "signin" }, "/Sign in to GitHub once/", { sign: "none", login: "" }], ["choose", "the sign-in is another account's: what happened, what would go there, and the two ways", { kind: "account" }, "/You are signed in to GitHub as bea, but APAD worked with ann/", { sign: "waits", login: "", now: "bea" }], ["working", "APAD makes the copies", { kind: "working" }, "/making the private copies now/", {}], ["offline", "GitHub cannot be reached", { kind: "offline" }, "/cannot be reached/", {}],
      ["notes", "strangers can read the private notes, the rest is on", { kind: "notes", cause: "public", why: "Syncing is stopped for now: your notes repository ann/apad-private-notes is public now.", copied: 3, on: ["gate", "backup", "pages", "notes"] }, "/Anyone can read your private notes/", {}], ["notes-other", "private notes need the user for another reason", { kind: "notes", cause: "right", why: "This GitHub sign-in is not allowed to save to ann/apad-private-notes.", copied: 3, on: ["gate", "backup", "pages", "notes"] }, "/Private notes need a look/", {}],
      ["failed", "the copies of published pages did not go: the reason, and Try again", { kind: "pages", why: "No copy was sent to GitHub: the copies here could not be combined with those on GitHub. They are kept on this computer.", copied: 3, on: ["gate", "backup", "pages", "notes"] }, "/could not be combined/", {}], ["left", "some projects still need the user: each is named, and its row opens its safety checks (D134)", { kind: "done", copied: 3, on: ["gate", "backup", "pages", "notes"], own: [{ name: "recipes", path: "/home/sample/projects/recipes" }, { name: "garden-planner", path: "/home/sample/projects/garden-planner" }], checked: 2 }, "/2 still need a look/", { gate: { settled: true, own: [{ name: "recipes", path: "/home/sample/projects/recipes" }, { name: "garden-planner", path: "/home/sample/projects/garden-planner" }], checked: 2 } }], ["done", "all well", { kind: "done", copied: 3, on: ["gate", "backup", "pages", "notes"] }, "/^Done: 3 projects/", {}]] as const)
      await shoot(p, `home-safety-${name}`, `after the yes: ${what} (D138)`, async (q) => { await q.ev(`window.apad.withInfo({githubWaits:${name === "choose" ? '{was:"ann",now:"bea"}' : "null"}}); 0`); await q.ev(withSafety({ ask: [], parts: all, ...more, result })); await q.waitFor(note(re), 5000); });
    await shoot(p, "menu-safety-choose", "APAD menu → Keep my work safe, the plain sign-in to GitHub is another account's: the same choice (D138)", async (q) => { await q.ev(`window.apad.withInfo({githubWaits:{was:"ann",now:"bea"},safety:${view({ ask: [], parts: all, sign: "waits", login: "", now: "bea" })}}); 0`); await menuAt("safety")(q); await q.waitFor(`!!document.querySelector('#safety-rows .acc-choice')`, 5000); await q.ev(sampleNav("nav-notes", "waiting until you choose the GitHub account", "notes-warn")); }, PAGES);
    await p.ev(closeAll); await p.ev(`window.apad.withInfo({githubWaits:null}); 0`);
    const offs = { gate: part(false, { answered: true, some: true }), backup: part(false, { answered: true }), pages: part(false, { answered: true }), notes: part(false, { answered: true }) }, answer = (o: object) => ({ on: { safety: { status: 200, body: { safety: JSON.parse(view({ ask: [], ...o })) } } }, safety: safetyFor("ann") });
    const hide = `(()=>{const b=[...document.querySelectorAll('#topnote button')].find((x)=>x.textContent==='Hide');if(b)b.click();return 1})()`; // the note stays until it is closed
    await shoot(p, "home-safety-nothanks", "after No thanks: where to change one's mind (D138)", async (q) => { await q.ev(hide); await q.ev(stage(STATES.off, answer({ parts: offs }))); await q.ev(withSafety({})); await q.waitFor(note("/Keep my work safe\\?/"), 5000); await q.ev(`[...document.querySelectorAll('#topnote button')].find((b)=>b.textContent==='No thanks').click(); 0`); await q.waitFor(note("/^Fine\\./"), 5000); });
    await p.ev(hide); await p.ev(unstage);
    await shoot(p, "menu-safety-hold", "APAD menu → Keep my work safe, signed in to GitHub as another account: what is on hold and why, with both choices (D138)", async (q) => { await q.ev(withSafety(moved)); await menuAt("safety")(q); await q.waitFor(`document.getElementById('nav-safety').textContent==='3 of 4 on hold'`, 5000); await q.ev(sampleNav("nav-notes", "on hold", "notes-warn")); }, PAGES);
    await shoot(p, "menu-signin-goback", "what follows Go back to ann: APAD menu → Sign-in & secrets, what happened and the sign-in as the first account (D138)", async (q) => { await q.ev(closeAll); await q.ev(withSafety(moved)); await q.waitFor(note("/changed from ann to bea/"), 5000); await q.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u)!=='/api/secrets')return r;const j=await r.clone().json();j.github_from='cli';return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`); await q.ev(`[...document.querySelectorAll('#topnote button')].find((b)=>b.textContent==='Go back to ann').click(); 0`); await q.waitFor(`document.getElementById('menu').open&&!!document.querySelector('#secrets .acc-choice')`, 8000); await still(q); await q.ev(sampleNav("nav-notes", "on hold", "notes-warn")); }, PAGES);
    await shoot(p, "menu-signin-token-goback", "the same with a saved token of the other account: also the way to use the plain sign-in instead (D138)", async (q) => { await q.ev(closeAll); await q.ev(withSafety(moved)); await q.waitFor(note("/changed from ann to bea/"), 5000); await q.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u)!=='/api/secrets')return r;const j=await r.clone().json();j.github_from='settings';return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`); await q.ev(`[...document.querySelectorAll('#topnote button')].find((b)=>b.textContent==='Go back to ann').click(); 0`); await q.waitFor(`document.getElementById('menu').open&&!!document.querySelector('#secrets .acc-choice')`, 8000); await still(q); await q.ev(sampleNav("nav-notes", "on hold", "notes-warn")); }, PAGES);
    await shoot(p, "project-dialog-account", "a project's dialog, on hold as another GitHub account is signed in: the same choice (D138)", async (q) => { await q.ev(closeAll); await q.ev(withSafety(moved)); await q.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=(u,o)=>String(u).startsWith('/api/backup?')?Promise.resolve(new Response(JSON.stringify({copy:{path:decodeURIComponent(String(u).split('path=')[1]),state:'waits',why:'Sample.'}}),{status:200,headers:{'content-type':'application/json'}})):f(u,o);${openProjectSettings("website")};return 1})()`); await q.waitFor(`!!document.querySelector('#launch-copy .acc-choice')`, 5000); await still(q); await q.ev(`window.fetch=window.__realFetch; 1`); }, PROJECT_DIALOG);
    const withNotes = (st: NotesState, word: string, cls: string) => async (q: Page) => { await q.ev(closeAll); await q.ev(stage(st, { safety: safetyFor("ann", { off: [] }) })); await q.ev(withSafety({ ask: [], parts: all })); await menuAt("safety")(q); await q.waitFor(`document.getElementById('nav-notes').textContent===${J(word)}&&document.getElementById('nav-notes').className===${J(cls)}&&!!document.getElementById('safe-notes-hold')`, 8000); };
    await shoot(p, "menu-safety-public", "APAD menu → Keep my work safe while strangers can read the notes repository: that part says so in red (D138)", withNotes(STATES.public, "stopped for now", "notes-bad"), PAGES);
    await shoot(p, "menu-safety-offline", "APAD menu → Keep my work safe while GitHub cannot be reached: everything waits by itself (D138)", withNotes(STATES.offline, "waiting for GitHub", ""), PAGES);
    await p.ev(closeAll); await p.ev(unstage);
    await shoot(p, "menu-safety-switched-off", "APAD menu → Keep my work safe, right after Published pages was switched off (D138)", async (q) => { await q.ev(closeAll); await q.ev(stage(STATES.off, answer({ parts: { ...all, pages: part(false, { answered: true }) } }))); await q.ev(withSafety({ ask: [], parts: all })); await menuAt("safety")(q); await q.waitFor(`document.getElementById('safe-pages')?.checked===true`, 5000); await q.ev(`document.getElementById('safe-pages').click(); 0`); await q.waitFor(`/stays there/.test(document.getElementById('safety-rows').textContent)`, 5000); await q.ev(sampleNav("nav-notes", "on")); }, PAGES);
    await p.ev(closeAll); await p.ev(unstage);
    await shoot(p, "safety-later-moved", "a later yes as a dialog, and the account became another one while it was read: nothing was done, both accounts are named, with the way back (D138)", async (q) => { const off1 = safetyFor("ann", { off: ["pages"] }), bea = safetyFor("bea", { off: ["pages"] }).safety; await q.ev(closeAll); await q.ev(stage(STATES.off, { safety: off1, on: { safety: { status: 409, body: { error: "APAD is signed in to GitHub as bea now. Read once more where the copies go.", account: "bea", safety: bea } } } })); await q.ev(`window.apad.withInfo({safety:${J(off1.safety)}}); 0`); await menuAt("safety")(q); await q.ev(`document.getElementById('safe-pages').click(); 0`); await q.waitFor(`document.getElementById('safe').open`, 5000); await q.ev(`document.getElementById('safe-yes').click(); 0`); await q.waitFor(`document.getElementById('safe-back').checkVisibility()`, 5000); });
    await p.ev(closeAll); await p.ev(unstage);
    await shoot(p, "menu-safety", "APAD menu → Keep my work safe: a switch for each part, two of four on (D138)", async (q) => { await q.ev(withSafety({ ask: [], parts: { ...all, notes: part(false, { answered: true }), pages: part(false, { answered: true }) } })); await menuAt("safety")(q); await q.waitFor(`document.getElementById('nav-safety').textContent==='2 of 4 on'`, 5000); }, PAGES);
    await shoot(p, "menu-safety-signin", "APAD menu → Keep my work safe, on without a GitHub sign-in: the page says so, with the button (D138)", async (q) => { await q.ev(withSafety({ ask: [], parts: all, sign: "none", login: "" })); await menuAt("safety")(q); await q.waitFor(`!!document.querySelector('#safety-rows .set-lacks')`, 5000); await q.ev(`document.getElementById('nav-notes').textContent='waiting for your GitHub sign-in'; 0`); /* the tour's own server has them off */ }, PAGES);
    await shoot(p, "safety-later-yes", "a later yes: the same card as a dialog, for one part (D138)", async (q) => { await q.ev(closeAll); await q.ev(stage(STATES.off, { safety: safetyFor("ann", { off: ["pages"] }) })); await q.ev(withSafety({ ask: [], parts: { ...all, pages: part(false, { answered: true }) } })); await menuAt("safety")(q); await q.waitFor(`!!document.getElementById('safe-pages')`, 5000); await q.ev(`document.getElementById('safe-pages').click(); 0`); await q.waitFor(`document.getElementById('safe').open`, 5000); });
    // a later yes for all that is off, with projects the user stopped (their names are buttons), and an answer that was not taken as the account is another one now
    const s2 = safetyFor("ann", { off: ["backup", "notes"], earlier: true, stopped: [{ name: "website", path: P("website") }, { name: "a-project-with-a-rather-long-folder-name", path: P("a-project-with-a-rather-long-folder-name") }] }), other = { status: 409, body: { error: "APAD is signed in to GitHub as bea now. Read once more where the copies go.", account: "bea", safety: { ...safetyFor("bea").safety, ask: ["gate", "backup", "pages", "notes"] } } };
    await shoot(p, "safety-later-stopped", "a later yes for the two parts that are off: what was made meanwhile is included, and which projects the user stopped stay stopped (D138)", async (q) => { await q.ev(closeAll); await q.ev(stage(STATES.offagain, { safety: s2 })); await q.ev(`window.apad.withInfo({safety:${J(s2.safety)}}); 0`); await menuAt("safety")(q); await q.ev(`[...document.querySelectorAll('#safety-rows button')].find((b)=>/^Turn on all that is off/.test(b.textContent)).click(); 0`); await q.waitFor(`document.getElementById('safe').open&&!!document.querySelector('#safe [data-stopped]')`, 5000); });
    await shoot(p, "home-safety-card-account", "the one question, answered for an account that is no longer the one in use: nothing was done, the card says so and names the account it is now (D138)", async (q) => { await q.ev(closeAll); await q.ev(stage(STATES.off, { safety: s2, on: { safety: other } })); await q.ev(withSafety({})); await q.waitFor(note("/GitHub account ann/"), 5000); await q.ev(`[...document.querySelectorAll('#topnote button')].find((b)=>b.textContent==='Yes, keep it safe').click(); 0`); await q.waitFor(note("/changed from ann to bea.*GitHub account bea/"), 5000); });
    await p.ev(closeAll); await p.ev(unstage); await p.ev(`window.apad.withInfo({safety:null}); 0`); }
  { const failing = (on: boolean) => `window.apad.setFails(${J(P("website"))},${on}); 1`, rail = (open: boolean) => `${panelIsOpen}!==${open}&&${pressPanelButton}; 1`;
    await shoot(p, "panel-self-test-fails", "the panel: a project whose last self-test failed says so in its row (D134)", async (q, size) => { await q.ev(failing(true)); if (size === "phone") await q.ev(rail(true)); await q.waitFor(`!!document.querySelector('#panel small.care:not([hidden])')`, 5000); await q.ev(`document.querySelector('#panel small.care:not([hidden])').scrollIntoView({block:'center'}); 1`); });
    await p.ev(rail(false)); await p.ev(failing(false)); }
  { const held = (on: boolean) => `(()=>{const p=${J(P("website"))};window.apad.setCopy(p,${on ? `{path:p,state:'found',needs:true,why:'The history holds what looks like a key.'}` : "null"});window.apad.withInfo({safety:${on ? `{ask:[],parts:{gate:{on:true},backup:{on:true},pages:{on:true},notes:{on:true}},login:'ann',sign:'ok',result:{kind:'held',copied:2,on:['backup'],held:[{name:'website',path:p}]}}` : "null"}});return 1})()`;
    await shoot(p, "home-private-copies-first", "after Keep them safe: the first round is over, one project waits for the user (its row in the panel says so, on a phone ☰ has the dot)", async (q) => { await q.ev(held(true)); await q.waitFor(`/projects have a private copy/.test(document.getElementById('topnote').textContent)`, 5000); });
    const wide = sizes.splice(0); sizes.push(...wide.filter(([n]) => n === "phone"));
    if (sizes.length) { await shoot(p, "panel-not-backed-up", "phone: the panel with \"Not backed up\" in that project's row", async (q) => { await q.ev(held(true)); await q.ev(`${openPanel}; document.querySelector('#panel small.care:not([hidden])').scrollIntoView({block:'center'}); 1`); }); await p.ev(`${closePanel}`); }
    sizes.splice(0, sizes.length, ...wide); await p.ev(held(false)); }
  if (sizes.some(([n]) => n === "phone")) { const keep = sizes.splice(0); sizes.push(...keep.filter(([n]) => n === "phone"));
    await shoot(p, "panel-open", "phone: the panel opened from ☰", async (pg) => { await pg.ev(`${openPanel}`); });
    sizes.splice(0, sizes.length, ...keep); }
  await p.ev(`${closePanel}`);
  await dialogTour(p, s);
  await p.ev(openSessionRow("apad"));
  await p.waitFor(`/Welcome to Claude Code/.test(document.querySelector('#term').textContent)`, 8000);
  await shoot(p, "usage-normal", "Usage (a press on the panel's foot) with a session open: each limit in words, when it resets, how old the numbers are, Ask again, and the session's model, context and cost", usageOpen, USAGE);
  await p.ev(closeAll);
  await shoot(p, "session-normal", "a live session open (Claude Code's screen in the terminal area); top bar: the Remote Control chip, asked for and not connected yet (D95)");
  await askedTour(p, live.id);
  await shoot(p, "session-github-code", "Sign in to GitHub while it waits (staged over this session): the code from the GitHub CLI, one button that copies it and opens GitHub, what to do then", async (q) => { await q.ev(`window.apad.showCode("W7KD-93QX"); 1`); });
  await p.ev(`window.apad.showCode(""); window.apad.attachId(${JSON.stringify(live.id)}); 0`); await still(p);
  // D92 select view: its bar, after All, after Copy
  const selOpen = async (q: Page) => { await q.ev(`(()=>{const v=document.getElementById('selview');if(!v||v.hidden)document.querySelector('#keys [data-k=select]').click();return 1})()`); await q.waitFor(`document.getElementById('selview') && !document.getElementById('selview').hidden`, 5000); };
  await shoot(p, "session-select", "the session's Select (key bar): its text as page text to select, with All, Copy and Done", selOpen);
  await shoot(p, "session-select-copied", "the select view after All, then Copy", async (q) => { await selOpen(q); await q.ev(`document.querySelector('#selview .sv-all').click(); 1`); await still(q); await q.ev(`document.querySelector('#selview .sv-copy').click(); 1`); await still(q); });
  await p.ev(`document.querySelector('#selview .sv-done')?.click(); 1`); await still(p);
  { const pl = await b0.page(s.base + "/", COVERAGE_INIT + "try{localStorage.removeItem('apad.token')}catch(e){}"); await pl.waitFor(`document.body && document.body.classList.contains('locked') && !!document.getElementById('login-token') && document.getElementById('login-token').getClientRects().length > 0`, 10000);
    await shoot(pl, "login", "the page opened without its login link (another device): it asks for the password or login link"); await pl.close(); }
  mkdirSync(join(cfgDir, "sessions"), { recursive: true }); const liveNow = (await s.api("/api/sessions")).sessions.find((x: any) => x.id === live.id); writeFileSync(join(cfgDir, "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId: liveNow?.claudeSessionId ?? live.claudeSessionId, bridgeSessionId: "session_01TourSample" }));
  await chipLit(p, s, live.id, cfgDir);
  await shoot(p, "session-rc-connected", "the same session once Remote Control is connected: the chip lit, a tap opens the session's claude.ai page (D95)");
  // D97: a second session of this APAD in the same project, and a Claude Code session on this computer that APAD did not start
  writeFileSync(join(cfgDir, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, cwd: P("apad"), kind: "interactive", sessionId: "terminal-one", startedAt: Date.now() - 50 * 60e3, status: "busy" }));
  const second = (await s.api("/api/sessions", { method: "POST", body: JSON.stringify({ path: P("apad"), label: "release notes" }) })).session;
  await p.ev(`window.apad.attachId(${JSON.stringify(live.id)}); 0`);
  if (!(await p.waitFor(`${barSays}==='2 other sessions work here'`, 15000))) throw new Error("the bar did not say who else is at work");
  await shoot(p, "session-parallel", "the same session while another session of this APAD and a Claude Code session started in a terminal work in the same project: the chip with the warning sign and 2 (D97)");
  await shoot(p, "session-parallel-note", "Others at work in the session's menu pressed: who else works on the project, with Open it (D97)", async (q) => { await q.ev(`${pressPage("Others at work")}; 0`); await still(q); });
  await p.ev(`[...document.querySelectorAll('#topnote button')].pop()?.click(); 0`);
  // a Playbook sync that was open already and cannot be told the places a suggestion marks: its message to copy (the answer staged once, over the open session)
  const openNow = (await s.api("/api/sessions")).sessions.find((x: any) => x.id === live.id), toCopy = { session: openNow, say: "The user wants to suggest the playbook's changes, and a search marked these places:\n- patterns/shop.md, line 4: the name of a project\n- patterns/shop.md, line 9: a file path\nShow the user each place and take out what should stay private." };
  await shoot(p, "session-message-to-copy", "\"Fix in a session\" when the Playbook sync is open already and cannot be told: its message, unfolded, to copy (staged over this session)", async (q) => {
    await q.ev(`(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(String(u)!=='/api/playbook/sync'||!o||o.method!=='POST')return f(u,o);window.fetch=f;return Promise.resolve(new Response(${J(J(toCopy))},{status:200,headers:{'content-type':'application/json'}}))};document.getElementById('pbm-sync').click();return 1})()`);
    if (!(await q.waitFor(`!!document.getElementById('say-text')&&/was open already: copy the message/.test(document.getElementById('topnote').textContent)`, 8000))) throw new Error("the note with the message to copy did not come");
    await q.ev(`document.getElementById('say-text').parentNode.open=true; 1`); });
  await p.ev(`[...document.querySelectorAll('#topnote button')].pop()?.click(); 0`);
  await shoot(p, "project-dialog-parallel", "Project settings when sessions already work in it: each named, Open it for this APAD's (D97); the git line (D96)", async (q) => {
    await q.ev(`${projectDialogOpen} || ${openProjectSettings("apad")}; 0`); await still(q); }, PROJECT_DIALOG);
  await p.ev(`${closeProject}; 0`);
  await s.api(`/api/sessions/${second.id}`, { method: "DELETE" }); rmSync(join(cfgDir, "sessions", `${process.pid}.json`), { force: true });
  await p.ev(`window.apad.attachId(${JSON.stringify(live.id)}); 0`);
  // 2) near the limits
  writeFileSync(scen, usageText(92, 97, 100));
  if (!(await until(async () => { if (await p.ev(usageNear) === true) return true; await s.api("/api/usage/refresh", { method: "POST" }); return false; }, 8000, 500))) throw new Error("the numbers near the limits did not come"); // asked until they are there: a question already under way brings the older ones
  await shoot(p, "session-nearlimit", "a session open; 5h 92%, week 97%, Fable week 100% (limit reached)");
  { const wide = sizes.splice(0); sizes.push(...wide.filter(([n]) => n === "phone"));
    await shoot(p, "session-menu", "the open session's own menu, behind the dots of the bar", async (q) => { await q.ev(`${openPageMenu}; 1`); await still(q); }); await p.ev(`${closeSmallMenu}; 1`);
    sizes.splice(0, sizes.length, ...wide); }
  await shoot(p, "usage-limits", "Usage (a press on the panel's foot): the 5-hour limit at 92%, the week at 97%, one model's week reached, and the open session's numbers", usageOpen, USAGE);
  await p.ev(closeAll);
  // offline: the server is gone (killed, not stopped from the menu) while the page stays open
  s.proc.kill("SIGKILL"); await s.proc.exited;
  await p.waitFor(`document.body.classList.contains('offline')`, 8000);
  await p.waitFor(panelLost, 20000); // after 3 s the panel and the bar say it
  await shoot(p, "session-offline", "the same session page after APAD stopped answering: the panel and the bar say since when (server gone, the page keeps trying to reconnect)");
  await shoot(p, "usage-offline", "Usage while APAD does not answer: the numbers in grey with their age, Ask again rests", usageOpen, USAGE);
  await p.close();
  // 3) stale: the last good numbers are 3 hours old and Claude Code's answer is no longer understood
  const st2 = join(tmp, "state2"); mkdirSync(st2, { recursive: true });
  const old = Date.now() - 3 * 3600e3;
  writeFileSync(join(st2, "usage-account.json"), JSON.stringify({ at: old, from: "native", fiveHour: { pct: 41, resetsAt: old + 1.5 * 3600e3 }, sevenDay: { pct: 70, resetsAt: old + 2 * 86400e3 }, models: [{ name: "Fable", pct: 88, resetsAt: old + 86400e3 }], modelsAt: old }));
  writeFileSync(scen, "Usage is shown on the web now.\n");
  const s2 = await startServer(st2);
  const p2 = await b.page(s2.url);
  await p2.waitFor(`document.body && !document.body.classList.contains('locked')`, 10000);
  await p2.ev(`fetch('/api/usage/refresh',{method:'POST',headers:{authorization:'Bearer '+${JSON.stringify(s2.token)}}})`);
  await hideGetStarted(p2); await Bun.sleep(1000);
  await shoot(p2, "home-stale", "usage last known 3 hours ago (the 5h window has reset since); Claude Code's answer was not understood");
  await shoot(p2, "usage-stale", "Usage with those numbers: grey, their age, why there are no newer ones, and what to do when it keeps failing", usageOpen, USAGE);
  await p2.close(); await stop(s2);
  // 3b) a playbook that came without its history (a plain copy): read-only, said as a warning with its way out
  { const sR = await startServer(join(tmp, "stateR"), { APAD_PLAYBOOK_DIR: pbPlain });
    const pR = await b.page(sR.url);
    await pR.waitFor(`document.body && !document.body.classList.contains('locked')`, 10000); await hideGetStarted(pR);
    await shoot(pR, "menu-playbook-readonly", "APAD menu → Rules when the playbook folder came without its history (a plain copy)", menuAt("playbook"), PAGES);
    await shoot(pR, "menu-health-readonly", "APAD menu → Check APAD in that same state", menuAt("health"), PAGES);
    await pR.close(); await stop(sR); }
  // 3c) D107 + D108: a playbook whose GitHub version moved on while it has a local commit and unsaved work, which this
  // computer may not push (a stand-in GitHub), and a project set up with an older playbook
  { const hub = join(tmp, "hub"), bare = join(hub, "keeper", "apad-playbook.git"), other = join(tmp, "pb-other"), pbL = join(tmp, "local", "agentic-pipeline-playbook");
    const G = (dir: string, ...a: string[]) => Bun.spawnSync(["git", "-C", dir, "-c", "user.name=Sample User", "-c", "user.email=sample@example.invalid", ...a], { stdout: "ignore", stderr: "ignore" });
    mkdirSync(join(hub, "keeper"), { recursive: true }); mkdirSync(join(tmp, "local"), { recursive: true });
    Bun.spawnSync(["git", "init", "-q", "--bare", "-b", "master", bare]);
    cpSync(pbDir, other, { recursive: true, filter: (f) => !/[\\/]\.git([\\/]|$)/.test(f) });
    G(other, "init", "-q", "-b", "master"); G(other, "add", "-A"); G(other, "commit", "-qm", "playbook"); G(other, "remote", "add", "origin", bare); G(other, "push", "-q", "origin", "master");
    Bun.spawnSync(["git", "clone", "-q", bare, pbL]); G(pbL, "config", "user.name", "Sample User"); G(pbL, "config", "user.email", "sample@example.invalid");
    writeFileSync(join(other, "NEWER.md"), "# A newer note\n"); G(other, "add", "-A"); G(other, "commit", "-qm", "docs: a newer note"); G(other, "push", "-q", "origin", "master");
    G(pbL, "fetch", "-q");
    writeFileSync(join(pbL, "LOCAL-LESSON.md"), "# A lesson learned on this computer\n"); G(pbL, "add", "-A"); G(pbL, "commit", "-qm", "docs: a lesson learned on this computer");
    writeFileSync(join(pbL, "UNSAVED.md"), "# Not saved yet\n");
    const root2 = join(tmp, "Projects2"), shop = join(root2, "shop-api"); mkdirSync(shop, { recursive: true });
    G(shop, "init", "-q", "-b", "main"); writeFileSync(join(shop, "README.md"), "# shop-api\n"); G(shop, "add", "-A"); G(shop, "commit", "-qm", "first");
    const { stamp } = await import("../server/playbook"); stamp(pbL, shop, true, true); G(shop, "add", "-A"); G(shop, "commit", "-qm", "playbook files");
    rmSync(join(shop, "agent", "KNOWN_ISSUES.md"), { force: true }); // a file a newer playbook stamps, missing here
    const cfg2 = join(tmp, "cfg2.md"); writeFileSync(cfg2, readFileSync(cfg, "utf8").replace(/- root: .*\n- root: .*\n/, `- root: ${root2}\n`));
    const { githubStandIn } = await import("./github-standin"); const gh = githubStandIn();
    gh.repo("keeper", "apad-playbook", { private: false, permissions: { push: false } }); gh.setLogin("sample-user");
    try {
      const sL = await startServer(join(tmp, "stateL"), { APAD_PLAYBOOK_DIR: pbL, APAD_TEST_GITHUB_BASE: hub, APAD_TEST_GITHUB_API: gh.url, APAD_TEST_GH: "none" /* else this computer's own sign-in to GitHub is used, and no picture shows the state without one */ }, cfg2);
      await Bun.sleep(1500); await sL.api("/api/playbook?fresh=1");
      const pL = await b.page(sL.url);
      await pL.waitFor(`document.body && !document.body.classList.contains('locked')`, 10000); await hideGetStarted(pL);
      const clickText = (t: string) => `(()=>{const b=[...document.querySelectorAll('#pbm-maint button')].find((x)=>x.textContent.trim()===${J(t)}&&x.getClientRects().length);if(b)b.click();return !!b})()`;
      const railOpen = async (pg: Page, size: string) => { await pg.ev(closeAll); if (size === "phone") await pg.ev(`${pressPanelButton}; 1`); await still(pg); };
      const pbPage = async (pg: Page) => { await menuAt("playbook", true)(pg); }; // its maintainers' fold open // D124: the playbook's own upkeep is on the page Rules
      const SUG = "#suggest .out-view, #suggest .out-code", sugThere = async (pg: Page) => { await pg.waitFor(`!!document.querySelector('#suggest .out-files')`, 15000); };
      await sL.api("/api/playbook?fresh=1"); await pL.reload(); await Bun.sleep(2500); await hideGetStarted(pL);
      await shoot(pL, "home-playbook-local-changes", "the start screen: GitHub has a newer version, the playbook has a local commit (this computer may not push) and unsaved work, and a project (shop-api) set up with an older playbook whose rules update waits", async (pg) => { await pg.ev(closeAll); });
      await shoot(pL, "home-playbook-panel", "the same state with the panel open (a phone: from ☰): Menu counts what waits; which project and why stands on the page Rules", railOpen);
      await shoot(pL, "menu-playbook-upkeep", "APAD menu → Rules in that state: the projects' rules, then the playbook itself with its upkeep (bring in the newer version, suggest to its maintainers)", pbPage, PAGES);
      await shoot(pL, "suggest-dialog", "after a click on \"Suggest to the playbook's maintainers…\" (on the page Rules): what would be sent, before anything is; unsaved work keeps Send off", async (pg) => { await pbPage(pg); await pg.ev(clickText("Suggest to the playbook's maintainers…")); await sugThere(pg); }, SUG);
      await shoot(pL, "menu-playbook-combine-failed", "Get the newer playbook when the local work clashes (the answer staged): the reason in one block with Fix it, on the page itself", async (pg) => { await pbPage(pg);
        await pg.ev(`(()=>{const f=window.fetch;window.fetch=(u,o)=>String(u).split('?')[0]==='/api/playbook/combine'?Promise.resolve(new Response(JSON.stringify({why:'a clash in notes.md: nothing was changed',sync:true}),{status:409,headers:{'content-type':'application/json'}})):f(u,o);window.__unclash=()=>{window.fetch=f};return 1})()`);
        await pg.ev(clickText("Get the newer playbook")); await pg.waitFor(`/did not come in/.test(document.getElementById('pbm-problem').textContent)`, 8000); await pg.ev(`window.__unclash(); document.getElementById('pbm-problem').scrollIntoView({ block: "center" }); 1`); });
      await shoot(pL, "home-playbook-combined", "after a click on \"Get the newer playbook\" (on the page Rules): the local commit and the unsaved work kept on top of GitHub's version", async (pg) => { await pbPage(pg); await pg.ev(clickText("Get the newer playbook")); await Bun.sleep(4000); });
      // the unsaved work saved: Send can be pressed; sent (a stand-in fork); sent again = the open suggestion is updated
      G(pbL, "add", "-A"); G(pbL, "commit", "-qm", "docs: a second lesson");
      gh.onFork((_f, to) => { const d = join(hub, to.owner.login); mkdirSync(d, { recursive: true }); Bun.spawnSync(["git", "clone", "-q", "--bare", bare, join(d, `${to.name}.git`)]); });
      G(pbL, "config", "remote.origin.receivepack", "false"); // taken here, where all is saved: with nothing unsaved APAD brings in the newer playbook by itself. Without a sign-in git itself is asked: refused, as GitHub does (the stand-in is a folder, which takes every push)
      await sL.api("/api/secrets", { method: "POST", body: J({ key: "github_token", value: null }) }); await sL.api("/api/playbook?fresh=1"); await pL.reload(); await Bun.sleep(2500); await hideGetStarted(pL); // the settings copied above hold the sample token
      await shoot(pL, "suggest-no-signin", "the suggestion dialog before any GitHub sign-in on this computer: one is needed, and what is written stays", async (pg) => { await pbPage(pg); await pg.ev(clickText("Suggest to the playbook's maintainers…")); await sugThere(pg); await pg.waitFor(`/Sending needs a sign-in to GitHub/.test(document.getElementById('suggest').innerText)`, 8000); }, SUG);
      G(pbL, "config", "--unset", "remote.origin.receivepack");
      await sL.api("/api/secrets", { method: "POST", body: J({ key: "github_token", value: TOUR_GH_TOKEN }) });
      await sL.api("/api/playbook?fresh=1"); await pL.reload(); await Bun.sleep(2500);
      const openSug = async (pg: Page) => { await pbPage(pg); await pg.ev(clickText("Suggest to the playbook's maintainers…") + "||" + clickText("Update the suggestion…")); await sugThere(pg); };
      const sugTitle = `(()=>{const e=document.getElementById('suggest-title-in');e.value='Two lessons from a small shop';e.dispatchEvent(new Event('input'));const t=document.getElementById('suggest-body');if(!window.__sugWords&&t.value){t.value='';t.dispatchEvent(new Event('input'))}return 1})()`, openTitled = async (pg: Page) => { await openSug(pg); await pg.ev(`window.__sugWords=false; 1`); await pg.ev(sugTitle); await pg.waitFor(`/^Everyone can read it/.test(document.querySelector('#suggest .out-foot p').textContent)`, 8000); };
      await shoot(pL, "suggest-no-title", "Send pressed without a title: the field says what is missing", async (pg) => { await openSug(pg); await pg.ev(`document.querySelector('#suggest .out-foot .primary').click(); 1`); });
      await shoot(pL, "suggest-ready", "the suggestion dialog with two saved local commits and a title: ready to send", openTitled, SUG);
      await shoot(pL, "suggest-file", "one of its files opened: its whole text, every line that is sent marked", async (pg, size) => { await openSug(pg, size); await pg.ev(`document.querySelector('#suggest .out-files button').click(); 1`); }, SUG);
      // what may be private (staged over the server's own answer): the finds, the one question, a find at its line, a key
      const sugFound = (what: string, value: string) => async (pg: Page, size: string) => { await pg.ev(`(()=>{const f=window.__sugFetch??=window.fetch;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u)!=='/api/playbook/suggest'||(o&&o.method))return r;const j=await r.json(),x=j.files.find((y)=>y.text&&y.lines.length);x.lines[0]={n:1,sign:'+',t:'Ex: ${value} hid its last button.'};const p={in:'file',path:x.path,line:1,from:4,to:${4 + value.length}};j.finds=[{what:'${what}',value:'${value}',places:[p]}];j.asks=['staged'];return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`); await openSug(pg, size); await pg.ev(`(()=>{window.__sugWords=true;const e=document.getElementById('suggest-body');e.value='Ask jonas@example.org about the second rule.\\njonas@example.org tried it in his shop.';e.dispatchEvent(new Event('input'));return 1})()`); await pg.waitFor(`/jonas@example.org/.test(document.getElementById('suggest-finds').innerText)`, 8000); await pg.ev(`window.fetch=window.__sugFetch; for (const d of document.querySelectorAll('#suggest details')) d.open = true; 1`); };
      const found = sugFound("project", "harbour-ledger"), sugPress = (label: string) => `[...document.querySelectorAll('#suggest button')].find((x)=>x.textContent.includes(${J(label)})).click(); 1`;
      await shoot(pL, "suggest-finds", "what may be private in it (staged), each leading to its place: Fix in a session leads, Send… asks first", found, SUG);
      await shoot(pL, "suggest-confirm", "after Send…: the one question for all of it", async (pg, size) => { await found(pg, size); await pg.ev(sugTitle); await pg.waitFor(`/^A session, the Playbook sync/.test(document.querySelector('#suggest .out-foot p').textContent)`, 8000); await pg.ev(sugPress("Send…")); await pg.waitFor(`!!document.querySelector('#suggest .out-ask')&&!document.querySelector('#suggest [data-held]')`, 8000); }, SUG);
      await shoot(pL, "suggest-find-in-file", "a find pressed: its file at its line, with the reason", async (pg, size) => { await found(pg, size); await pg.ev(sugPress("harbour-ledger")); }, SUG);
      // after weeks of work (staged): many places of one name, many files that are no text, a large picture
      const sugMany = async (pg: Page) => { await pg.ev(`(()=>{const f=window.__sugFetch??=window.fetch;window.fetch=async(u,o)=>{const w=String(u);if(w.startsWith('/api/playbook/suggest/file')){const c=document.createElement('canvas');c.width=1800;c.height=1200;const x=c.getContext('2d');for(let i=0;i<60;i++){x.fillStyle=i%2?'#345':'#567';x.fillRect(i*30,0,30,1200)}return new Response(await new Promise((r)=>c.toBlob(r)),{status:200})}
        const r=await f(u,o);if(w!=='/api/playbook/suggest'||(o&&o.method))return r;const j=await r.json();const lines=Array.from({length:40},(_,i)=>({n:i+1,sign:i>=12&&i<20?' ':'+',t:'- SH'+(i+1)+' WHEN a page changes -> look at it on a phone.'+(i%4?'':' Ex: harbour-ledger hid its last button.')}));
        const at=lines.filter((l)=>l.sign==='+'&&/harbour/.test(l.t)).map((l)=>({in:'file',path:'patterns/shop.md',line:l.n,from:l.t.indexOf('harbour'),to:l.t.indexOf('harbour')+14})),pics=Array.from({length:13},(_,i)=>'pictures/page-'+(i+1)+(i===1?'.bin':'.png'));
        j.files=[{path:'patterns/shop.md',kind:'changed',text:true,searched:'text',lines},...pics.map((path)=>({path,kind:'new',text:false,why:'no-text',searched:'bytes',bytes:48000,...(path.endsWith('.bin')?{strings:['Notes of the shop in spring','made with a drawing program']}:{picture:true,strings:['Drawn by hand']})}))];j.unsearched=[];j.finds=[{what:'project',value:'harbour-ledger',places:at},...pics.map((path)=>({what:'unread',value:path,places:[{in:'file',path,line:0,from:0,to:0,bytes:true}]}))];j.asks=['x'];return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};return 1})()`); await openSug(pg); await pg.ev(`for (const d of document.querySelectorAll('#suggest details')) d.open = true; 1`); };
      const sugManyOver = (then: string, ready = "true") => async (pg: Page) => { await sugMany(pg); await pg.ev(then); await pg.waitFor(ready, 8000); await pg.ev(`window.fetch=window.__sugFetch; 1`); };
      await shoot(pL, "suggest-many", "many places and files (staged): the first of them, and a button for the rest", sugManyOver("1"), SUG);
      await shoot(pL, "suggest-next-place", "a file with many places and several changes: the reason at one place, the place and the change shown with the one before and the next", sugManyOver(`document.querySelector('#suggest .out-finds details .out-row').click(); 1`), SUG);
      await shoot(pL, "suggest-picture", "a large picture, shown to fit, with its full size on a press", sugManyOver(`[...document.querySelectorAll('#suggest .out-files button')].find((x)=>/page-1\\.png/.test(x.textContent)).click(); 1`, `[...document.querySelectorAll('#suggest button')].some((x)=>x.textContent==='Full size')`), SUG);
      await shoot(pL, "suggest-no-text", "a file that is neither text nor a picture: what can be read in it, and it can be saved and looked at", sugManyOver(`[...document.querySelectorAll('#suggest .out-files button')].find((x)=>/page-2\\.bin/.test(x.textContent)).click(); 1`, `[...document.querySelectorAll('#suggest button')].some((x)=>x.textContent==='Save it to look at it')`), SUG);
      await shoot(pL, "suggest-refuses", "a key in it (staged): it cannot be sent", sugFound("key", "ghp_7f••••••••••••"), SUG);
      await shoot(pL, "suggest-sent", "after Send: the suggestion is on GitHub (a stand-in), with its link (the phone shot sends again after the desktop one: updated)", async (pg) => { await openTitled(pg); await pg.ev(`document.querySelector('#suggest .out-foot .primary').click(); 1`); await pg.waitFor(`/^Suggestion (sent|updated)/.test(document.getElementById('suggest').innerText)`, 30000); }, SUG);
      await shoot(pL, "suggest-open", "the dialog opened again while that suggestion is open: sending updates it", openSug, SUG);
      // two ends of a sending that a real one shows only now and then (staged once for each picture; then the page has the server's own answers again)
      const sugEnds = async (pg: Page, says: string) => { if (!(await pg.waitFor(`document.getElementById('suggest').innerText.includes(${J(says)})`, 15000))) throw new Error(`the suggestion dialog did not say "${says}"`); };
      await shoot(pL, "suggest-half-done", "GitHub did not answer after the files were there (staged): what is public already, where to see it, and Try again", async (pg) => { await openTitled(pg);
        await pg.ev(`(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(String(u)!=='/api/playbook/suggest'||!o||o.method!=='POST')return f(u,o);window.fetch=f;return Promise.resolve(new Response(${J(J({ ok: false, code: "part", why: "GitHub did not answer." }))},{status:502,headers:{'content-type':'application/json'}}))};document.querySelector('#suggest .out-foot .primary').click();return 1})()`);
        await sugEnds(pg, "It is only half done"); }, SUG);
      await shoot(pL, "suggest-sent-others", "another page sent it, with other files than this page shows (staged): none is listed, and a link leads to them on GitHub", async (pg) => { await pbPage(pg);
        await pg.ev(`(()=>{const f=window.fetch;window.fetch=async(u,o)=>{const w=String(u),json=(t)=>new Response(t,{status:200,headers:{'content-type':'application/json'}});if(w==='/api/job?id=staged'){window.fetch=f;return json(${J(J({ ok: true, url: "https://github.com/keeper/apad-playbook/pull/9", updated: false, title: "Two lessons from a small shop", body: "", tree: "0".repeat(40) }))})}const r=await f(u,o);if(w!=='/api/playbook/suggest'||(o&&o.method))return r;return json(JSON.stringify({...await r.json(),sending:'staged'}))};return 1})()`);
        await pg.ev(clickText("Suggest to the playbook's maintainers…") + "||" + clickText("Update the suggestion…")); await sugEnds(pg, "They are not the ones this page showed"); }, SUG);
      await pL.close(); await stop(sL);
    } finally { gh.stop(); } }
  // 3d) D124 rules files kept current: projects made from the playbook's age fixtures (alpha updated by itself, beta
  // needing a choice, delta waiting on uncommitted work, eps and zeta needing a choice too, so the sidebar names more
  // than two); then staged answers for what a real run shows only now and then (a failing check, a plan that changed)
  { const rootU = join(tmp, "ProjectsU"), ages = join(pbDir, "tests", "fixtures", "ages"), today = new Date().toISOString().slice(0, 10);
    const G = (dir: string, ...a: string[]) => Bun.spawnSync(["git", "-C", dir, "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...a], { stdout: "ignore", stderr: "ignore" });
    const lsR = (d: string): string[] => (require("node:fs").readdirSync(d, { recursive: true }) as string[]).map(String).filter((f) => require("node:fs").statSync(join(d, f)).isFile());
    const age = (name: string, dest: string, mine?: string) => {
      const d = join(rootU, dest); mkdirSync(d, { recursive: true });
      for (const f of lsR(join(ages, name))) { const q = join(d, f); mkdirSync(join(q, ".."), { recursive: true }); writeFileSync(q, readFileSync(join(ages, name, f), "utf8").split("{{PLAYBOOK}}").join(pbDir.split("\\").join("/")).split("{{TODAY}}").join(today)); }
      if (mine) writeFileSync(join(d, "CLAUDE.md"), readFileSync(join(d, "CLAUDE.md"), "utf8").replace("Playbook state: ", `Playbook state: ${mine} — `));
      G(d, "init", "-q"); G(d, "config", "user.name", "Sample User"); G(d, "config", "user.email", "sample@example.invalid"); G(d, "add", "-A"); G(d, "commit", "-qm", "the project as it was");
      return d; };
    if (existsSync(ages)) {
      const alpha = age("before-history", "alpha"); age("v4", "beta", "Our own words"); const delta = age("before-history", "delta"); age("v4", "eps", "Short"); const zeta = age("v4", "zeta", "Kept short");
      G(zeta, "switch", "-q", "-c", "feature/notes"); // a branch other than main (the result card names it)
      // a project without git (its update makes no commit)
      { const d = join(rootU, "nogit"); mkdirSync(d, { recursive: true }); for (const f of lsR(join(ages, "before-history"))) { const q = join(d, f); mkdirSync(join(q, ".."), { recursive: true }); writeFileSync(q, readFileSync(join(ages, "before-history", f), "utf8").split("{{PLAYBOOK}}").join(pbDir.split("\\").join("/")).split("{{TODAY}}").join(today)); } }
      writeFileSync(join(delta, "CLAUDE.md"), readFileSync(join(delta, "CLAUDE.md"), "utf8") + "A line not committed yet.\n");
      const cfgU = join(tmp, "cfgU.md"); writeFileSync(cfgU, readFileSync(cfg, "utf8").replace(/- root: .*\n- root: .*\n/, `- root: ${rootU}\n`));
      const sU = await startServer(join(tmp, "stateU"), {}, cfgU);
      const of = async (n: string) => ((await sU.api("/api/project-update")).projects ?? []).find((e: any) => e.name === n);
      for (let i = 0; i < 240; i++) { const a = await of("alpha"), d = await of("delta"), z = await of("zeta"), n = await of("nogit"); if (a?.state === "up-to-date" && a.last && n?.last && d?.state === "waiting" && z?.state === "needs-you") break; await Bun.sleep(250); }
      const pU = await b.page(sU.url);
      await pU.waitFor(`document.body && !document.body.classList.contains('locked') && ${ruleState("alpha")}==='ok'`, 20000); await hideGetStarted(pU);
      const rail = async (pg: Page, _size: string) => menuAt("playbook")(pg); // the projects' rules stand on their page
      const unfake = `(()=>{if(window.__realFetch)window.fetch=window.__realFetch;return 1})()`;
      // the list's answer changed in the page (a staged state), then shown as if it came from the server
      const stage = (patch: string) => `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);const q=String(u).split('?')[0];if(q==='/api/project-update/plan'){const j=await r.clone().json();if(j.entry){const w={projects:[j.entry]};(${patch})(w);}return new Response(JSON.stringify(j),{status:r.status,headers:{'content-type':'application/json'}})}if(q!=='/api/project-update')return r;const j=await r.clone().json();(${patch})(j);return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};window.dispatchEvent(new Event('focus'));return 1})()`;
      const staged = async (pg: Page, patch: string) => { await pg.ev(stage(patch)); await still(pg); };
      const errPatch = `(j)=>{const e=j.projects.find((x)=>x.name==='eps');if(!e)return;e.state='error';e.cause='unreadable';e.sentence="APAD could not check eps's rules files: its CLAUDE.md is saved in an older format, with characters that APAD cannot read.";e.fix="apad:rules";e.problem={title:"APAD cannot read the rules file CLAUDE.md",text:"It is saved in an older format, with characters that APAD does not understand.",left:"the rules file still cannot be read",detail:"CLAUDE.md is not saved as UTF-8."};}`;
      const sayPatch = (name: string, state: string, sentence: string | null, extra = "", cause: string | null = null) => `(j)=>{const e=j.projects.find((x)=>x.name===${J(name)});if(!e)return;e.state=${J(state)};e.cause=${J(cause)};e.unsaved=[];e.sentence=${J(sentence)};${extra}}`;
      // Rules: thirteen projects as after weeks of use (the two real ones that were updated, and eleven more staged beside them)
      const weeks = `(j)=>{const A=j.projects.find((x)=>x.name==='alpha');if(!A)return;const ago=(h)=>new Date(Date.now()-h*3600e3).toISOString(),f=(path,more)=>({path,action:'replace',reason:'',changes:1,...more});
        const add=(name,last,more)=>j.projects.push({...A,name,path:'/sample/'+name,state:'up-to-date',cause:null,sentence:null,held:false,last,...more}),L=(h,files,more)=>({...A.last,at:ago(h),undone:null,files,...more});
        add('bike-log',L(28,[f('CLAUDE.md',{changes:3})]));add('choir-website',L(28,[f('CLAUDE.md',{changes:3}),f('agent/check-self.py')]));add('film-export',L(75,[f('agent/TOOLS.md',{action:'add'}),f('CLAUDE.md')]));add('garden-planner-for-the-allotment',L(28,[f('CLAUDE.md',{changes:3})]));
        add('home-lab',{...L(28,[f('CLAUDE.md',{changes:3})]),undone:{at:ago(5),restored:['CLAUDE.md'],left:[],commit:'x'}},{state:'can-update',held:true});add('winter-plans',L(400,[f('CLAUDE.md')]));add('old-shop',L(60,[f('CLAUDE.md')]),{state:'error',cause:'gone',sentence:"APAD could not check old-shop's rules files: its folder is gone. If you moved it, choose its new place in Project folders."});add('recipe-box',null);add('tax-letters',null);add('weather-station',null)}`;
      const manyRules = async (pg: Page) => { await pg.ev(closeAll); await staged(pg, weeks); await menuAt("playbook")(pg); await pg.waitFor(`!!${ruleOf("film-export")}`, 10000); };
      const undoAnswers = (bad: string) => `(()=>{const f=window.fetch;window.fetch=async(u,o)=>{if(String(u).split('?')[0]!=='/api/project-update/undo')return f(u,o);const path=JSON.parse(o.body).path,name=path.split(/[\\\\/]/).pop();if(name===${J(bad)})return new Response(JSON.stringify({error:"The backup of that update is gone, so it cannot be undone."}),{status:409,headers:{'content-type':'application/json'}});
        const j=await (await f('/api/project-update',o&&{headers:o.headers})).json(),e=j.projects.find((x)=>x.path===path);e.last={...e.last,undone:{at:new Date().toISOString(),restored:e.last.files.map((x)=>x.path),left:[],commit:'x'}};e.state='can-update';e.held=true;return new Response(JSON.stringify({ok:true,entry:e}),{status:200,headers:{'content-type':'application/json'}})};return 1})()`;
      await shoot(pU, "menu-rules-weeks", "APAD menu → Rules after weeks of use (some projects staged): what waits for the user first, with what is asked; each project with what the last update did and its Undo; below the list Check all now and Undo all", manyRules, PAGES);
      await shoot(pU, "menu-rules-undo-all", "Undo all…: one question, for the updates of the last 7 days: it names the projects, and the one it leaves out because its folder is gone", async (pg) => { await manyRules(pg); await pg.ev(`${undoAllRules}; 1`); await still(pg); });
      await shoot(pU, "menu-rules-undone", "after Undo all (the answers staged, one refused): in how many of how many projects, and those that were not undone, with why", async (pg) => { await manyRules(pg); await pg.ev(undoAnswers("choir-website")); await pg.ev(`${undoAllRules};document.getElementById('ask-yes').click(); 1`); await pg.waitFor(`!!${undoneSays}`, 20000); }, PAGES);
      await shoot(pU, "menu-rules-row-open", "Rules → a project's words with the arrow (a real update): what its last update did, See what changed opened", async (pg) => { await manyRules(pg); await pg.ev(`${seeRuleOf("alpha")}; 1`); await still(pg); await pg.ev(`(()=>{const b=[...document.querySelectorAll('#rules-result button')].find((x)=>x.textContent==='See what changed');b.click();return 1})()`); await still(pg); }, "#rules");
      await shoot(pU, "menu-rules-choose", "Rules → Choose… on a project: your line, the new text, and what each answer does", async (pg) => { await manyRules(pg); await pg.ev(`[...${ruleOf("beta")}.querySelectorAll('button')].find((x)=>x.textContent==='Choose…').click(); 1`); await pg.waitFor(`!!document.querySelector('#rules .ri-opts')`, 15000); await still(pg); }, "#rules");
      await shoot(pU, "menu-rules-undo-one", "Undo of one project: the question", async (pg) => { await manyRules(pg); await pg.ev(`${undoRuleOf("film-export")}; 1`); await still(pg); });
      await shoot(pU, "menu-rules-undone-one", "after Undo of one project (the answer staged): one line, and its row says it", async (pg) => { await manyRules(pg); await pg.ev(undoAnswers("")); await pg.ev(`${undoRuleOf("film-export")}; 1`); await still(pg); await pg.ev(`document.getElementById('ask-yes').click(); 1`); await pg.waitFor(`!!${undoneSays}`, 20000); }, PAGES);
      await shoot(pU, "menu-rules-notices", "the page with the playbook's notices on top (staged): files that point to an old place, and the playbook's own update", async (pg) => { await manyRules(pg);
        await pg.ev(`(()=>{const f=window.fetch;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).split('?')[0]!=='/api/playbook')return r;const j=await r.clone().json();j.stale=[{project:'beta',file:'agent/TOOLS.md'},{project:'eps',file:'agent/TOOLS.md'}];j.updated={to:'2026-12-20',at:Date.now()-2*3600e3};return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};window.dispatchEvent(new Event('focus'));return 1})()`); await pg.waitFor(`!${rulesNotices}.hidden`, 10000); }, PAGES);
      await pU.ev(closeAll); await pU.ev(unfake); await pU.reload(`!document.body.classList.contains('locked') && ${ruleState("alpha")}==='ok'`, 20000); await hideGetStarted(pU);
      await shoot(pU, "rules-rows", "the page Rules: beta, eps and zeta need a choice (Choose…), delta waits for a change the user has not saved (Save…), alpha and nogit updated by themselves (Undo)", rail, PAGES);
      await shoot(pU, "rules-waiting-turn", "delta waiting while one of its sessions is in the middle of a turn (staged): one sentence, nothing to do, Check again only", async (pg, size) => { await rail(pg, size); await staged(pg, sayPatch("delta", "waiting", "A session in delta (Session 1) is in the middle of a turn. APAD updates this project by itself once it has finished. Nothing to do here.", "", "turn")); }, PAGES);
      await shoot(pU, "rules-waiting-merge", "delta waiting while a merge is in progress in it (staged, without its button): one sentence, nothing to do", async (pg, size) => { await rail(pg, size); await staged(pg, sayPatch("delta", "waiting", "Putting two versions together was started and not finished in delta. APAD updates this project by itself once that is finished or taken back.", "", "git")); }, PAGES);
      await shoot(pU, "rules-auto-failed", "eps after an automatic update that failed because the disk is full (staged): its row says the cause in one sentence, with Check again", async (pg, size) => { await rail(pg, size); await staged(pg, sayPatch("eps", "error", "APAD could not update CLAUDE.md in eps: the disk is full. Free some space, then press Check again.", "", "update")); }, PAGES);
      const openRow = async (pg: Page, size: string, _n: string, patch: string) => { await rail(pg, size); await staged(pg, patch);}; // a failure and a wait have no dialog of their own: the row says all
      await shoot(pU, "rules-check-failed", "eps whose check failed (staged): the cause in one sentence, Fix it, and Open folder beside it", (pg, size) => openRow(pg, size, "eps", errPatch), PAGES);
      await shoot(pU, "rules-waiting-identity", "delta waiting because git has no name and e-mail (staged): the sentence and Set name and e-mail…, which opens Check APAD's form", (pg, size) => openRow(pg, size, "delta", sayPatch("delta", "waiting", "Git has no name and e-mail on this computer yet, so APAD cannot record the update in the project's history. Set them once in Check APAD (Set name and e-mail…). APAD tries again by itself once they are set.", "", "identity")), PAGES);
      await shoot(pU, "rules-switch-off-rows", "automatic updating switched off (staged): zeta's row says so, with Update rules…", async (pg, size) => { await rail(pg, size); await staged(pg, sayPatch("zeta", "can-update", null, "j.auto=false;")); }, PAGES);
      await shoot(pU, "menu-playbook-switch-off", "APAD menu → Rules with automatic updating off (staged): the switch off and the line Ready, automatic updating is off", async (pg) => { await staged(pg, sayPatch("zeta", "can-update", null, "j.auto=false;")); await menuAt("playbook")(pg); }, PAGES);
      await pU.ev(`(()=>{if(window.__realFetch)window.fetch=window.__realFetch;window.dispatchEvent(new Event('focus'));return 1})()`); await still(pU);
      await shoot(pU, "project-dialog-rules-checking", "Check again in alpha's dialog while the check runs (the answer held): Checking…", async (pg) => { await pg.ev(closeAll); await pg.ev(`${openProjectSettings("alpha")}; 1`); await still(pg);
        await pg.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=(u,o)=>String(u).split('?')[0]==='/api/project-update/check'?new Promise(()=>{}):f(u,o);[...document.querySelectorAll('#launch-rules button')].find((x)=>x.textContent==='Check again').click();return 1})()`); await still(pg); }, PROJECT_DIALOG);
      await pU.ev(`(()=>{if(window.__realFetch)window.fetch=window.__realFetch;return 1})()`);
      await shoot(pU, "menu-playbook-check-error", "Check all now when one project could not be checked (the answer staged): the answer and the lines agree", async (pg) => { await menuAt("playbook")(pg);
        await pg.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(!/^\\/api\\/project-update(\\/check)?$/.test(String(u).split('?')[0]))return r;const j=await r.clone().json();(${errPatch})(j);return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};document.getElementById('pbm-check').click();return 1})()`);
        await pg.waitFor(`/^Checked/.test(document.getElementById('pbm-check-msg').textContent)`, 30000); }, PAGES);
      await pU.ev(`(()=>{if(window.__realFetch)window.fetch=window.__realFetch;window.dispatchEvent(new Event('focus'));return 1})()`); await still(pU);
      await shoot(pU, "rules-nogit-result", "nogit (no history: git) after its automatic update: the result card says there is no commit and Undo uses the restore point", async (pg, size) => { await rail(pg, size); await pg.ev(`${seeRuleOf("nogit")}; 1`); await still(pg); }, "#rules");
      await pU.ev(unfake); await pU.ev(`window.dispatchEvent(new Event('focus')); 1`); await still(pU);
      await shoot(pU, "rules-home-notice", "the start screen: the panel's Menu says that something waits; on a phone, where the panel is closed, a line on the start screen counts the projects", async (pg) => { await pg.ev(closeAll); });
      const launch = (n: string) => async (pg: Page) => { await pg.ev(closeAll); await pg.ev(`${openProjectSettings(n)}; 1`); await still(pg); };
      await shoot(pU, "project-dialog-rules-due", "beta's project dialog: its rules line (needs your choice, Choose…, Check again)", launch("beta"), PROJECT_DIALOG);
      await shoot(pU, "project-dialog-rules-updated", "alpha's project dialog after its automatic update: up to date, Rules updated (N files, by itself) with See what changed and Undo", launch("alpha"), PROJECT_DIALOG);
      await shoot(pU, "project-dialog-rules-checked", "alpha's dialog after Check again: the answer in a word", async (pg) => { await launch("alpha")(pg); await pg.ev(`[...document.querySelectorAll('#launch-rules button')].find((x)=>x.textContent==='Check again').click(); 1`); await pg.waitFor(`/Up to date|Updated/.test(document.querySelector('#launch-rules .lr-word').textContent)`, 15000); }, PROJECT_DIALOG);
      await shoot(pU, "project-dialog-rules-error", "eps's project dialog when its check fails (staged): the sentence, Fix it and Check again", async (pg) => { await pg.ev(closeAll); await staged(pg, errPatch); await launch("eps")(pg); }, PROJECT_DIALOG);
      await pU.ev(unfake); await pU.ev(`window.dispatchEvent(new Event('focus')); 1`); await still(pU);
      const dlg = (n: string, sub = "") => async (pg: Page, size: string) => { await rail(pg, size); await pg.ev(`window.dispatchEvent(new Event('focus')); 1`); // the server's state again (a staged result of the size before may still stand)
        if (!(await pg.waitFor(`!!${ruleButton(n)}`, 10000))) throw new Error(`${n}'s row has no button that opens its rules`);
        await pg.ev(`${openRuleOf(n)}; 1`); if (!(await pg.waitFor(`document.getElementById('rules').open && !/Reading what/.test(document.getElementById('rules-body').textContent)`, 15000))) throw new Error(`the rules dialog of ${n} did not open`); if (sub) { await pg.ev(sub); await still(pg); } };
      await shoot(pU, "rules-dialog", "Update rules for beta (Choose… in its row): Needs your choice (your line and the new text; Keep mine / Use the new text, each with what it does under it) and Kept as you wrote it, then Not now / Update rules", dlg("beta"), "#rules");
      await shoot(pU, "rules-waiting", "Update rules for delta: it waits for a file with uncommitted changes: the sentence, what Save my change does, then Not now / Check again / Save my change", dlg("delta"), "#rules");
      await shoot(pU, "project-dialog-rules-unsaved", "delta's project dialog: waiting for a change the user has not saved, with Save my change… and Check again", launch("delta"), PROJECT_DIALOG);
      const seen = async (pg: Page, js: string, what: string) => { if (!(await pg.waitFor(js, 10000))) throw new Error(`the tour could not show ${what}`); };
      const save = (answer: string) => `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{if(String(u).split('?')[0]!=='/api/project-update/save')return f(u,o);${answer}};document.getElementById('rules-go').click();return 1})()`;
      const reply = (status: number, body: string) => `return new Response(JSON.stringify(${body}),{status:${status},headers:{'content-type':'application/json'}})`;
      const cur = `const e=(await (await f('/api/project-update',{headers:o.headers})).json()).projects.find((x)=>x.name==='delta')`;
      await shoot(pU, "rules-save-busy", "Save my change pressed (the answer held): Saving…, the buttons off", async (pg, size) => { await dlg("delta")(pg, size); await pg.ev(save(`return new Promise(()=>{})`)); await still(pg); }, "#rules");
      await shoot(pU, "rules-save-refused", "Save my change refused because a session of the project is in the middle of a turn (staged): the reason in its place, Try again", async (pg, size) => { await dlg("delta")(pg, size); await pg.ev(save(reply(409, `{error:'Your change was not saved: a session in delta is in the middle of a turn and may still be changing files. Try again when it has finished.'}`))); await still(pg); }, "#rules");
      await shoot(pU, "rules-save-identity", "Save my change refused because git has no name and e-mail (staged): the reason and Set name and e-mail…", async (pg, size) => { await dlg("delta")(pg, size); await pg.ev(save(reply(409, `{cause:'identity',error:'Your change was not saved: git has no name and e-mail on this computer yet. Set them once in Check APAD (Set name and e-mail…), then save your change.'}`))); await still(pg); }, "#rules");
      await shoot(pU, "rules-save-changed", "Save my change after the files changed (staged 409): one sentence, the state shown again, nothing saved", async (pg, size) => { await dlg("delta")(pg, size); await pg.ev(save(`${cur};${reply(409, `{changed:true,project:e,error:'The files with changes are others than shown; they are shown again. Nothing was saved.'}`)}`)); await pg.waitFor(`!!document.querySelector('#rules .rules-again')`, 10000); }, "#rules");
      await shoot(pU, "rules-save-result", "Save my change done (the answer staged): what was saved and where, then the update that followed, with the sentence on the playbook's folder path (a project with a git server)", async (pg, size) => { await dlg("delta")(pg, size); await pg.ev(save(`${cur};const p='/home/sample/APAD/agentic-pipeline-playbook';Object.assign(e,{state:'up-to-date',cause:null,sentence:null,unsaved:[],last:{at:new Date().toISOString(),how:'automatic',backup:'x',commit:'0'.repeat(40),branch:'main',note:null,planHash:'x',pathNote:'CLAUDE.md names the playbook’s folder on this computer ('+p+'). This project has a copy on a git server, so others who get it see that path; on their computers it leads nowhere until an APAD there puts in its own.',files:[{path:'CLAUDE.md',action:'update',reason:'the \`Playbook state:\` line is missing from CLAUDE.md',changes:4,taken:0,existed:true,before:'a',after:'b'}]}});${reply(200, `{saved:{files:['CLAUDE.md'],branch:'main'},project:e}`)}`)); await seen(pg, `!document.getElementById('rules-result').hidden`, "the result of Save my change"); }, "#rules");
      await pU.ev(unfake); await pU.ev(`window.dispatchEvent(new Event('focus')); 1`); await still(pU);
      const merging = join(delta, ".git", "MERGE_HEAD"); writeFileSync(merging, "0".repeat(40) + "\n"); await sU.api("/api/project-update/check", { method: "POST", body: J({ path: delta }) }); await pU.ev(`window.dispatchEvent(new Event('focus')); 1`); await still(pU);
      await shoot(pU, "rules-row-checked", "Check again on a row: while a merge is in progress in it, delta's \"Checked just now.\" for a few seconds", async (pg, size) => { await rail(pg, size); await pg.ev(`${openRuleOf("delta")}; 1`); await pg.waitFor(`/Checked/.test((${ruleOf("delta")}.querySelector('.rd-word')||{}).textContent||'')`, 15000); });
      rmSync(merging, { force: true }); await sU.api("/api/project-update/check", { method: "POST", body: J({ path: delta }) }); await pU.ev(`window.dispatchEvent(new Event('focus')); 1`); await still(pU);
      await shoot(pU, "rules-path-note", "eps's plan (staged) when the project has a git server: the sentence on the playbook's folder path under Will change", async (pg, size) => { await rail(pg, size);
        await pg.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).split('?')[0]!=='/api/project-update/plan')return r;const j=await r.json();j.groups.change=[{id:'a',path:'CLAUDE.md',kind:'block-line',action:'add',reason:'the \`Playbook missing:\` line is missing from CLAUDE.md',safe:true,new:'Playbook missing: …'}];j.pathNote='CLAUDE.md will name the playbook’s folder on this computer (/home/sample/APAD/agentic-pipeline-playbook). This project has a copy on a git server, so others who get it see that path; on their computers it leads nowhere until an APAD there puts in its own.';return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};${openRuleOf("eps")};return 1})()`); await seen(pg, `!!document.querySelector('#rules .rg-path')`, "the path sentence"); }, "#rules");
      await shoot(pU, "rules-stale-path", "eps's choice when its own line names a folder that holds no playbook any more (staged): what Keep mine does without is said in full", async (pg, size) => { await pg.ev(unfake); await rail(pg, size);
        await pg.ev(`(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).split('?')[0]!=='/api/project-update/plan')return r;const j=await r.json(),i=j.groups.choice[0];Object.assign(i,{id:'CLAUDE.md#playbook-defaults',stalePath:'/old/playbook',yours:'Playbook (defaults): /old/playbook — our words',new:'Playbook (defaults): /home/sample/APAD/agentic-pipeline-playbook',reason:'You changed this line, and the folder it names (/old/playbook) holds no playbook any more; the new text names the right folder',loses:"the playbook's core rules: your line names the folder /old/playbook, which holds no playbook any more, so sessions here cannot load them"});return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})};${openRuleOf("eps")};return 1})()`); await seen(pg, `/old.playbook/.test(document.getElementById('rules-body').textContent)`, "the gone folder's choice"); }, "#rules");
      await shoot(pU, "menu-playbook-none", "APAD menu → Rules when no project of the list follows the playbook (staged)", async (pg) => { await pg.ev(unfake); await staged(pg, `(j)=>{j.projects=[]}`); await menuAt("playbook")(pg); }, PAGES);
      await shoot(pU, "rules-rows-waiting-only", "no project needs the user, one waits (staged): the menu's line says \"1 project waits for you\"", async (pg, size) => { await pg.ev(unfake); await rail(pg, size); await staged(pg, `(j)=>{for(const e of j.projects)if(e.name!=='delta'){e.state='up-to-date';e.sentence=null;e.cause=null}}`); }, PAGES);
      await pU.ev(unfake); await pU.ev(closeAll); await pU.ev(`window.dispatchEvent(new Event('focus')); 1`); await still(pU);
      await shoot(pU, "rules-quiet-what", "a click on alpha's words on the page: the result card of its automatic update (Updated …: N files · See what changed · Undo), See what changed open with one file's Show change open", async (pg, size) => {
        await rail(pg, size); await pg.ev(`${seeRuleOf("alpha")}; 1`); await still(pg);
        await pg.ev(`(()=>{const b=[...document.querySelectorAll('#rules-result button')].find((x)=>x.textContent==='See what changed');b.click();const d=document.querySelector('#rules .rr-files details');d.open=true;return 1})()`); await still(pg); }, "#rules");
      await shoot(pU, "rules-undo-confirm", "the Undo in alpha's row: it asks once and says what it puts back", async (pg, size) => { await rail(pg, size); await pg.ev(`${undoRuleOf("alpha")}; 1`); await still(pg); });
      await pU.ev(`document.getElementById('ask-no').click(); 1`);
      // Undo for real: alpha is offered again (held), its plan shows what will change
      await sU.api("/api/project-update/undo", { method: "POST", body: J({ path: join(rootU, "alpha") }) }); await pU.ev(`window.dispatchEvent(new Event('focus')); 1`); await still(pU);
      await shoot(pU, "rules-rows-undone", "the page after alpha's update was undone: it says it is not redone after the Undo, with Update rules…", rail, PAGES);
      await shoot(pU, "rules-dialog-change", "alpha after Undo (offered again, not made by itself): Will change, by file, one Show change open", async (pg, size) => { await dlg("alpha")(pg, size); await pg.ev(`(()=>{const d=[...document.querySelectorAll('#rules .rg-change details')];if(d[0])d[0].open=true;if(d[1])d[1].open=true;return 1})()`); await still(pg); }, "#rules");
      // staged: the plan changed after it was shown (409), a failing step, the result of Update
      const routes = (mode: string) => `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;window.fetch=async(u,o)=>{const p=String(u).split('?')[0];
        if(p==='/api/project-update/apply'&&${J(mode)}==='changed'){const pl=await (await f('/api/project-update/plan?path='+encodeURIComponent(JSON.parse(o.body).path),{headers:o.headers})).json();return new Response(JSON.stringify({error:'The update changed since it was shown; it is shown again.',changed:true,plan:pl}),{status:409,headers:{'content-type':'application/json'}})}
        if(p==='/api/project-update/apply'&&${J(mode)}==='result'){const pl=await (await f('/api/project-update/plan?path='+encodeURIComponent(JSON.parse(o.body).path),{headers:o.headers})).json();const e=pl.entry;e.state='up-to-date';e.sentence=null;e.last={at:new Date().toISOString(),how:'chosen',backup:'x',commit:'0'.repeat(40),branch:'feature/notes',note:null,planHash:'x',files:[{path:'CLAUDE.md',action:'update',reason:'you chose the new text of a line',changes:1,taken:1,existed:true,before:'a',after:'b'},{path:'agent/PIPELINE.md',action:'update',reason:'an untouched copy an older playbook wrote: the new template replaces it',changes:1,taken:0,existed:true,before:'a',after:'b'}]};return new Response(JSON.stringify({project:e}),{status:200,headers:{'content-type':'application/json'}})}
        if(p==='/api/project-update/plan'&&${J(mode)}==='fail')return Promise.reject(new TypeError('Failed to fetch'));
        if(p==='/api/project-update/plan'&&${J(mode)}==='suggest'){const j=await (await f(u,o)).json();for(const k of j.groups.kept)k.suggested=['Run the tests before every commit.','Keep the notes short.'];return new Response(JSON.stringify(j),{status:200,headers:{'content-type':'application/json'}})}
        return f(u,o)};return 1})()`;
      await shoot(pU, "rules-dialog-suggested", "Kept as you wrote it with the newer lines the user's copy lacks (staged), opened", async (pg, size) => { await pg.ev(routes("suggest")); await dlg("zeta", `(()=>{for(const d of document.querySelectorAll('#rules .rg-kept details'))d.open=true;return 1})()`)(pg, size); }, "#rules");
      await shoot(pU, "rules-changed", "Update rules pressed after the rules files changed (staged 409): one sentence, the new plan shown again, nothing written", async (pg, size) => { await pg.ev(routes("changed")); await dlg("zeta")(pg, size); await pg.ev(`document.getElementById('rules-go').click(); 1`); await pg.waitFor(`!!document.querySelector('#rules .rules-again')`, 10000); }, "#rules");
      await shoot(pU, "rules-result", "Update rules with Use the new text chosen (the answer staged): the result card Updated 2 files · See what changed · Undo", async (pg, size) => { await pg.ev(routes("result")); await dlg("zeta")(pg, size); await pg.ev(`(()=>{document.querySelector('#rules .ri-opts input[value=new]').click();document.getElementById('rules-go').click();return 1})()`); await pg.waitFor(`!document.getElementById('rules-result').hidden`, 10000); }, "#rules");
      await shoot(pU, "rules-error", "Update rules when APAD does not answer (staged): one sentence and Try again", async (pg, size) => { await pg.ev(routes("fail")); await dlg("eps")(pg, size); }, "#rules");
      await pU.ev(unfake); await pU.ev(closeAll);
      await shoot(pU, "menu-playbook-rules", "APAD menu → Rules: one line per state of the projects' rules files (names to open), Check all now and its answer in words, the switch Update rules files by themselves", async (pg) => { await menuAt("playbook")(pg); await pg.ev(`document.getElementById('pbm-check').click(); 1`); await pg.waitFor(`/^Checked/.test(document.getElementById('pbm-check-msg').textContent)`, 30000); }, PAGES);
      await shoot(pU, "integrate-dialog-setup", "Add a project with a folder that is set up with the playbook already: one sentence and the way to that project's rules", async (pg) => { await pg.ev(closeAll); await pg.ev(`${pressAddProject}; 1`); await still(pg);
        await pg.ev(`(()=>{document.getElementById('integ-path').value=${J(join(rootU, "beta"))};document.getElementById('integ-path').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('integ-go').click();return 1})()`); await pg.waitFor(`/already has APAD's rules/.test(document.getElementById('integ-error').textContent)`, 15000); }, "#integ");
      await pU.close(); await stop(sU);
    } else failed = "the tour's playbook has no tests/fixtures/ages (the playbook submodule is not checked out)";
  }
  // 4) never any data, the answer not understood
  const s3 = await startServer(join(tmp, "state3"));
  const p3 = await b.page(s3.url);
  await p3.waitFor(`document.body && !document.body.classList.contains('locked')`, 10000);
  await p3.ev(`fetch('/api/usage/refresh',{method:'POST',headers:{authorization:'Bearer '+${JSON.stringify(s3.token)}}})`);
  await hideGetStarted(p3); await Bun.sleep(1000);
  await shoot(p3, "home-unavailable", "first use: no usage numbers yet and Claude Code's answer was not understood");
  await shoot(p3, "usage-none", "Usage before the first numbers: why there are none, Ask again, what to do when it keeps failing", usageOpen, USAGE);
  await p3.close(); await stop(s3);
  // 5) D99: Health with real failures — Claude Code's command leads nowhere, its login folder does not exist
  { const cfgB = join(tmp, "cfg-broken.md");
    writeFileSync(cfgB, `## Portal\n- port: ${port}\n## Projects\n- root: ${root}\n## Claude\n- command: ${join(tmp, "no-claude-here", WIN ? "claude.exe" : "claude")}\n- config_dir: ${join(tmp, "no-login-folder")}\n`);
    const sB = await startServer(join(tmp, "stateB"), {}, cfgB); const pB = await b.page(sB.url);
    await pB.waitFor(`document.body && !document.body.classList.contains('locked')`, 10000); await still(pB);
    await shoot(pB, "home-broken", "Claude Code not reachable by APAD's command and its login folder missing: the home page");
    await shoot(pB, "menu-health-broken", "APAD menu → Check APAD in that state (real failures)", menuAt("health"), PAGES);
    await pB.close(); await stop(sB); }
  // 5b) D99: the Get started list (here: Claude Code's login folder is missing; the stand-in itself works), and the
  // chip it folds into while a session runs
  { const cfgG = join(tmp, "cfg-getstarted.md");
    writeFileSync(cfgG, `## Portal\n- port: ${port}\n## Projects\n- root: ${root}\n## Claude\n- command: ${process.execPath} ${fake}\n- config_dir: ${join(tmp, "no-login-folder")}\n`);
    const sG = await startServer(join(tmp, "stateG"), {}, cfgG); const pG = await b.page(sG.url);
    await pG.waitFor(`document.body && !document.body.classList.contains('locked') && !document.getElementById('getstarted').hidden`, 15000);
    await shoot(pG, "home-getstarted", "the Get started list (Claude Code's login folder is missing), before it is hidden with ×");
    const g = (await sG.api("/api/sessions", { method: "POST", body: J({ path: P("notes-app") }) })).session;
    await pG.waitFor(`${sessionRows}.length > 0`, 8000); await pG.ev(`window.apad.attachId(${J(g.id)}); 0`); await pG.waitFor(`/Welcome to Claude Code/.test(document.querySelector('#term').textContent)`, 8000);
    await pG.waitFor(`/^Claude|^Sign|^Install|^Choose/.test(${barSays})`, 8000);
    await shoot(pG, "session-getstarted-chip", "the same with a session open: the Get started list folded into a chip in the top bar");
    await pG.close(); await stop(sG); }
  // 6) D99: no projects at all (an empty projects folder), and a full home (many sessions)
  { const cfgE = join(tmp, "cfg-empty.md"), emptyRoot = join(tmp, "Empty Projects"); mkdirSync(emptyRoot, { recursive: true });
    writeFileSync(cfgE, `## Portal\n- port: ${port}\n## Projects\n- root: ${emptyRoot}\n## Claude\n- command: ${process.execPath} ${fake}\n- config_dir: ${cfgDir}\n`);
    const sE = await startServer(join(tmp, "stateE"), {}, cfgE); const pE = await b.page(sE.url);
    await pE.waitFor(`document.body && !document.body.classList.contains('locked')`, 10000); await hideGetStarted(pE);
    await shoot(pE, "home-noprojects", "a projects folder with no projects in it yet: the home page");
    await pE.close(); await stop(sE); }
  { const sF = await startServer(join(tmp, "stateF"));
    for (let i = 0; i < 10; i++) { const x = (await sF.api("/api/sessions", { method: "POST", body: J({ path: P(["apad", "data-tools", "notes-app", "website"][i % 4]), label: `sample session ${i + 1}` }) })).session; await Bun.sleep(150); await sF.api(`/api/sessions/${x.id}/kill`, { method: "POST" }); }
    const pF = await b.page(sF.url); await pF.waitFor(`document.body && !document.body.classList.contains('locked')`, 10000); await hideGetStarted(pF);
    await shoot(pF, "home-full", "ten sessions closed by the user: History, closed, with their number");
    await shoot(pF, "home-full-expanded", "the same with History opened (a phone: in the opened panel)", async (q) => { await q.ev(`(()=>{if(innerWidth<=720)${showPanel};${showPast};return 1})()`); await still(q); });
    await pF.close(); await stop(sF); }
  await workTour(); await panelTour();
}
/** D141: the side panel in each of its homes, staged with the mockup's sample (ui-panel-states.ts); its clock is that of the sample. */
async function panelTour() {
  if (match && ![...Object.keys(HOMES).map((n) => `home-${n}`), "project-dialog-no-checks", "project-dialog-away"].some((n) => match.test(n))) return;
  const s = await startServer(join(tmp, "stateP")), p = await b.page(s.url, STAGE_INIT); await p.waitFor(`window.apad&&window.apad.refresh&&!document.body.classList.contains('locked')`, 15000); await p.send("Emulation.setLocaleOverride", { locale: "en-GB" }); await p.reload(`window.apad&&!document.body.classList.contains('locked')`); await p.ev(SCREEN);
  for (const [n, make] of Object.entries(HOMES)) await shoot(p, `home-${n}`, `the side panel: ${make().what}`, async (q) => { await q.ev(hidePast); const r = await q.ev(staged(n)); if (r !== 1) throw new Error(`the panel's state ${n} could not be shown: ${r}`); await q.ev(`document.querySelector('#getstarted button[title^="Hide"]')?.click(); 1`); if (make().focus) { await q.ev(`document.getElementById('new-project').focus(); 1`); await q.key("Tab", { vk: 9 }); } });
  const { noChecks } = await import("./ui-check-away");
  for (const [n, what, away] of [["project-dialog-no-checks", "Project settings where the checks of risky steps are missing, with the press that mends it, and I'm away", false], ["project-dialog-away", "the same while the person is away: what is still refused", true]] as const) await shoot(p, n, what, async (q) => { await q.ev(staged(noChecks(away))); await q.ev(`document.getElementById('proj-settings').click(); document.getElementById('launch-guard').scrollIntoView({ block: 'start' }); 1`); }, PROJECT_DIALOG);
  await p.close(); await stop(s);
}
/** D139 (e): the Work page, against projects of its own whose sessions ask, work and rest. */
async function workTour() {
  const { STAND_IN, workProjects, workTasks } = await import("./ui-check-work"), at = join(tmp, "work"), wRoot = join(at, "Projects"), cfgW = join(at, "cfg.md"), st = join(at, "state"); mkdirSync(wRoot, { recursive: true }); workProjects(wRoot);
  writeFileSync(cfgW, `## Portal\n- port: ${port}\n## Projects\n- root: ${wRoot}\n## Claude\n- command: ${process.execPath} ${fake}\n- config_dir: ${cfgDir}\n`); writeFileSync(scen, usageText(34, 41, 28));
  const s = await startServer(st, { APAD_TEST_TURNS: "on" }, cfgW), min = 60e3;
  for (const [name, label, m, ago] of [["garden-planner", "sign-up page", { s: "ask", what: "question" }, 5], ["garden-planner", "rain and watering", { s: "work" }, 12], ["garden-planner", "", { s: "idle" }, 120], ["recipes", "bigger pictures", { s: "work" }, 3]] as [string, string, object, number][]) {
    const id = (await s.api("/api/sessions", { method: "POST", body: J({ path: join(wRoot, name), label }) })).session.id; mkdirSync(join(st, "usage"), { recursive: true }); writeFileSync(join(st, "usage", `${id}.turn`), J({ ...m, at: Date.now() - ago * min })); }
  const p = await b.page(s.url); await p.waitFor(`${under("APAD is working")}.length===2&&${under("Needs your answer")}.length===1`, 20000); await hideGetStarted(p);
  const body = "#work-scroll";
  const open = (n: string, then = "") => async (q: Page) => { await q.ev(closeAll); await q.ev(`${openWork(n)}; 1`); if (!await q.waitFor(`document.getElementById('work').open&&(document.querySelector('#work-body').childElementCount>0||!document.getElementById('work-err').hidden)`, 15000)) throw new Error(`the Work page of ${n} did not open`); if (then) { await q.ev(then); await still(q); } };
  await shoot(p, "work-dialog-entry", "Project settings with its Work entry", async (q) => { await q.ev(closeAll); await q.ev(`${openProjectSettings("garden-planner")}; 1`); });
  await shoot(p, "work-full", "a project's Work page: a session and a task wait for the user on top, then Planned, In progress, Done, Dropped", open("garden-planner"), body);
  await shoot(p, "work-smaller-waits", "a task whose smaller one waits: one card for the whole task, with the smaller one's question", open("balcony"), body);
  await s.api("/api/sessions", { method: "POST", body: J({ path: join(wRoot, "balcony"), label: "How large the boxes are", task: "box-size" }) });
  await shoot(p, "work-answered-in-session", "the same once a session was opened to answer it: that session has no card of its own", open("balcony"), body);
  await shoot(p, "work-planned", "See the whole list: every plan, the user's own wishes first, then what is ready to start, then what a session suggested", open("garden-planner", `document.querySelector('[data-wk=plans]').click(); 1`), body);
  await shoot(p, "work-small", "a small project with saved changes and one session, and no tasks", open("recipes"), body);
  await shoot(p, "work-empty", "a project with nothing yet", open("new-idea"), body);
  await shoot(p, "work-partly-unreadable", "a project where one task and the list of plans cannot be read", open("photos"), body);
  await shoot(p, "work-two-devices", "a project with two tasks and the list of plans changed on two devices: one box, one button", open("choir"), body);
  await shoot(p, "work-40-tasks", "40 tasks with long titles; the long columns start with 8", open("house-move"), body);
  // one task's page; the server's answer for it is staged (D139 d), so that each state is there
  await p.ev(`${STAND_IN}; 1`); const T = workTasks(), task = (t: object, then = "") => async (q: Page) => { await open("garden-planner")(q); await q.ev(`window.__task=${J(t)};document.querySelector('[data-wk="task watering-reminders"]').click(); 1`); if (!await q.waitFor(`document.querySelector('.work-where')&&!document.querySelector('#work-orbit.flying')`, 20000)) throw new Error("the task's page did not open"); if (then) { await q.ev(then); await still(q); } };
  for (const [name, what, t, then] of [["running", "a task in review: its way so far, the rocket with its engine on", T.running, ""], ["waiting", "a task that waits for the user", T.waiting, ""], ["stopped", "a task whose session ended in the middle of the review", T.stopped, ""], ["done", "a finished task: the rocket has landed", T.done, ""],
    ["sent-back-twice", "a task sent back twice, with its smaller tasks", T.twice, ""], ["station", "the same, the review chosen: what happened there", T.twice, `document.querySelector('[data-n=review]').scrollIntoView({block:'center'}); document.querySelector('[data-n=review]').dispatchEvent(new MouseEvent('click',{bubbles:true})); 1`], ["steps", "the same with every step so far opened", T.twice, `document.querySelector('.work-fold:not(.work-signs)').open=true; 1`],
    ["smaller-one", "a smaller task: what it is part of", T.part, ""], ["smaller-waits", "two smaller tasks wait: said under the head, and first in the list", { ...T.twice, below: [{ id: "bell", title: "The bell in the corner", text: "Left or right?", session: null }, { id: "sound", title: "The sound of the bell", text: "Choose a sound.", session: null }], parts: [{ id: "morning-list", title: "The list for the morning", state: "done", text: "Done." }, { id: "bell", title: "The bell in the corner", state: "waiting", text: "Left or right?" }, { id: "sound", title: "The sound of the bell", state: "waiting", text: "Choose a sound." }] }, ""], ["quiet", "a step without a sign: it may have stopped", T.quiet, ""], ["session", "a task whose session asks: one tap opens it", T.asks, ""], ["next", "between two steps: what comes next", T.between, ""], ["passed", "a finished task, a station chosen that the rocket only flew past", T.done, `document.querySelector('[data-n=release]').dispatchEvent(new MouseEvent('click',{bubbles:true})); 1`], ["not-recorded", "a task whose steps were never recorded", T.unrecorded, ""],
    ["one-silent", "two steps side by side, one of them without a sign", T.oneSilent, ""], ["answer-worked-on", "APAD is working on it in the session opened to answer it", T.working, ""]] as [string, string, object, string][]) await shoot(p, `work-task-${name}`, what, task(t, then), name === "station" ? undefined : body); // the station chosen: as the person sees it, scrolled to it
  const click = (e: string) => `document.querySelector('${e}').dispatchEvent(new MouseEvent('click',{bubbles:true}));`;
  for (const [name, what, then] of [["task-smaller-at-station", "the task with Frontend chosen: one line leads to its smaller tasks", click("[data-n=frontend]")], ["moves", "How a task moves, opened from a task", click("[data-wk=how]")], ["moves-station", "How a task moves, Backend opened: the smaller steps inside it", click("[data-wk=how]") + click("[data-n=backend]")],
    ["moves-deeper", "the same, a level deeper: a smaller task inside Backend, its checks opened", click("[data-wk=how]") + click("[data-n=backend]") + click("[data-wk=deeper]") + click("[data-n=checks]")]]) await shoot(p, `work-${name}`, what, task(T.twice, `${then} 1`), body);
  await p.ev(`window.__task=null; 1`);
  await shoot(p, "work-loading", "the page while APAD reads the project (its answer held back)", async (q) => { await q.ev(closeAll); await q.ev(`(()=>{const f=window.fetch;window.fetch=(u,o)=>String(u).startsWith('/api/work')?new Promise(()=>{}):f(u,o);${openWork("garden-planner")};window.fetch=f;return 1})()`); });
  await shoot(p, "work-error", "a project whose folder is gone since the page was opened (the server's answer, staged)", async (q) => { await q.ev(`(()=>{const f=window.__f||window.fetch;window.__f=f;window.fetch=(u,o)=>String(u).startsWith('/api/work')?Promise.resolve(new Response(JSON.stringify({error:'This folder is not one of the projects in your projects folders (APAD menu → Settings).'}),{status:403,headers:{'content-type':'application/json'}})):f(u,o);return 1})()`); await open("old-shop")(q); }, body); await p.ev(`window.fetch=window.__f; 1`); // staged until the pictures are taken: the page asks again as soon as something changes
  await open("garden-planner")(p); s.proc.kill("SIGKILL"); await s.proc.exited; await p.waitFor(`document.body.classList.contains('offline')`, 8000);
  await shoot(p, "work-server-gone", "the page after APAD stopped answering: since when it is old", undefined, body);
  await p.close();
}

try {
  if (part) await workTour(); else { await healthyTour(); if (!pictures) await fullTour(); }
  if (overflow.length) failed = `page wider than the screen: ${overflow.join(", ")}`;
  if (faint.size) { failed = [failed, `too little contrast (text 4.5:1, the edge of a field 3:1) or a brown ground, ${faint.size}: ${[...faint].slice(0, 40).map(([x, f]) => `${x} in ${f}`).join("; ")}`].filter(Boolean).join("; "); }
  cov = coverageReport(covEntries, covSeen);
  if (!covEntries.length) failed = "coverage: no controls found in the served page";
  else if (failed) {} else if (cov.missing.length && !only && !match && !pictures && !part) failed = `${cov.missing.length} control${cov.missing.length > 1 ? "s" : ""} the page can show never appear, visible and enabled, in a shot: ${cov.missing.map((e) => `${e.key}${e.line ? ` (app.js:${e.line})` : ""} "${e.label}"`).join("; ")} (see coverage.txt; add a shot, or an exception with its reason in tools/ui-coverage.ts)`;
} catch (e) { failed = (e as Error).message; cov ??= coverageReport(covEntries, covSeen); }
finally { await b.close(); for (const p of procs) if (p.exitCode === null) p.kill("SIGKILL"); await restoreRuntime(); }
writeFileSync(join(out, "tour.txt"), notes.join("\n") + "\n");
writeFileSync(join(out, "coverage.json"), JSON.stringify({ entries: covEntries, seen: [...covSeen] })); // one size of two: `bun tools/ui-coverage.ts <coverage.json>…` judges them together
if (cov) { writeFileSync(join(out, "coverage.txt"), cov.text); if (process.argv.includes("--coverage")) process.stdout.write(cov.text); }
rmSync(tmp, { recursive: true, force: true });
const covLine = cov && covEntries.length ? `, controls ${covEntries.length - cov.missing.length}/${covEntries.length} shown or excepted${only || match || pictures ? ` (${match ? "some shots" : only ? "one size" : "the healthy state"} only: not enforced)` : ""}` : "";
console.log(failed ? `apad ui-tour: FAIL — ${failed} (${notes.length} shots in ${out}${covLine})` : `apad ui-tour: ${notes.length} shots in ${out}${covLine}`);
process.exit(failed ? 1 : 0);
