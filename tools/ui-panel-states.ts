// The states of the side panel (drawer step 6), with the sample of the approved mockup, for ui-check-panel.ts and the tour: the page is the
// real one, but its events, its sessions' screens and three answers (projects, sessions, usage) come from here, so each state stands still.
//   page = await b.page(url, STAGE_INIT); await page.ev(staged("everyday"))
// In the page: __stage = what the answers hold, __push(message) = the server says something, __down(true) = APAD does not answer.
const J = JSON.stringify, MIN = 60e3;
/** 25 December 2026, 14:32 on the page's clock (a Friday), whatever the computer's is */
const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime(), NOW = at(25, 14, 32), RESET = at(25, 15, 40), ago = (m: number) => NOW - m * MIN;

export const STAGE_INIT = `(() => {
  const st = window.__stage = { projects: [], sessions: [], usage: {}, down: false, sent: [], posts: [] }, Real = window.WebSocket, live = new Set();
  addEventListener("error", (e) => (st.errors = st.errors || []).push(String(e.error && e.error.stack || e.message))); addEventListener("unhandledrejection", (e) => (st.errors = st.errors || []).push(String(e.reason && e.reason.stack || e.reason)));
  class Fake extends EventTarget { constructor(url) { super(); this.url = url; this.readyState = 0; live.add(this);
      setTimeout(() => { if (st.down) return this.end(); this.readyState = 1; this.say("open", {}); if (url.includes("/ws/events")) this.data({ type: "hello", usage: st.usage, sessions: st.sessions, git: st.git || [], copies: [], jobs: [], foreign: st.foreign || [] });
        else { const s = st.sessions.find((x) => url.includes("/ws/" + x.id)); this.data({ type: "attached", running: !!s && s.running, responder: true, ...(st.size || { cols: 80, rows: 24 }) }); this.raw(st.screen ? st.screen(s) : ""); this.data({ type: "replayed" }); } }, 0); }
    say(n, o) { const e = Object.assign(new Event(n), o); if (this["on" + n]) this["on" + n](e); }
    data(m) { this.say("message", { data: JSON.stringify(m) }); } raw(t) { this.say("message", { data: new TextEncoder().encode(t).buffer }); }
    send(b) { const t = typeof b === "string" ? b : new TextDecoder().decode(b); st.sent.push(t); try { const m = JSON.parse(t); if (m.type === "resize") st.size = { cols: m.cols, rows: m.rows }; if (m.type === "resize") this.data({ type: "size", cols: m.cols, rows: m.rows }); } catch {} } close() { this.end(); }
    end() { if (this.readyState === 3) return; this.readyState = 3; live.delete(this); this.say("close", { code: 1006 }); } }
  window.WebSocket = Object.assign(function (u, p) { return /\\/ws\\//.test(u) ? new Fake(u) : new Real(u, p); }, { OPEN: 1, CONNECTING: 0, CLOSING: 2, CLOSED: 3 });
  window.__push = (m) => { for (const s of live) if (s.url.includes("/ws/events")) s.data(m); };
  window.__down = (on) => { st.down = on; if (on) for (const s of [...live]) s.end(); };
  const f = window.fetch; window.fetch = async (u, o) => { const q = String(u).split("?")[0], put = o && o.method && o.method !== "GET", ok = (j) => new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
    if (st.down) throw new TypeError("Failed to fetch"); if (put) st.posts.push([o.method, q, o.body || ""]);
    if (q === "/api/projects") return ok({ roots: ["/home/anna/Projects"], projects: st.projects }); if (q === "/api/sessions" && !put) return ok({ sessions: st.sessions }); if (q === "/api/usage") return ok(st.usage);
    if (/^\\/api\\/sessions\\/[^/]+\\/(seen|kill|end)$/.test(q) || (put && /^\\/api\\/sessions\\/[^/]+$/.test(q))) return ok({ ok: true }); if (st.info && q === "/api/info") { const r = await f(u, o), j = await r.json(); return ok({ ...j, claude: { ...j.claude, usable: true }, safety: j.safety && { ...j.safety, ask: [] }, ...st.info }); }
    if (q === "/api/conversations") return ok({ conversations: st.talk ? [{ id: "c0ffee00-0000-4000-8000-000000000001", title: st.talk, mtime: 0 }] : [], next: null });
    return f(u, o); };
})()`;

// ---- the mockup's sample ----
export interface P { name: string; path: string; root: string; colour: number; last: number | null; git: object | null; brain: boolean; claudeMd: boolean; conversations: number }
const MADE = ["home-lab", "film-export", "recipe-box", "bike-log", "tax-letters", "garden-planner", "choir-website", "family-photo-archive-1987-to-2024", "model-railway-signal-controller", "podcast-cutter", "neighbourhood-tool-library", "weather-station", "allotment-water-schedule", "translation-of-grandmothers-diaries", "chess-openings", "old-blog"];
const COLOUR = [4, 1, 6, 2, 8, 5, 0, 7, 3, 9]; // near the mockup's: it draws from more hues than the product has
export const project = (name: string, last: number | null, like = name, root = "/home/anna/Projects"): P => ({ name, path: `${root}/${name}`, root, colour: COLOUR[Math.max(0, MADE.indexOf(like)) % 10], last, git: null, brain: true, claudeMd: true, conversations: 3 });
const few = () => [project("home-lab", ago(4)), project("film-export", ago(42)), project("recipe-box", at(24, 18)), project("bike-log", at(21, 9)), project("tax-letters", at(18, 9)), project("garden-planner", at(11, 9)), project("choir-website", at(2, 9))];
const many = () => [...few().slice(0, 3), project("family-photo-archive-1987-to-2024", at(24, 12)), project("bike-log", at(21, 9)), project("model-railway-signal-controller", at(21, 8)), project("podcast-cutter", at(19, 9)), project("tax-letters", at(18, 9)), project("neighbourhood-tool-library", at(14, 9)), project("garden-planner", at(11, 9)),
  project("weather-station", at(8, 9)), project("allotment-water-schedule", at(5, 9)), project("choir-website", at(2, 9)), project("translation-of-grandmothers-diaries", at(-9, 9)), project("chess-openings", at(-16, 9)), project("old-blog", at(-27, 9))];
let made = 0;
export const session = (p: string, title: string | null, turn: object | null, x: object = {}) => ({ id: `s${++made}-${p.slice(0, 8).replace(/\W/g, "-")}`, name: p, path: `/home/anna/Projects/${p}`, label: "", title, mode: "new", state: "live", running: true, startedAt: new Date(at(25, 9, 10)).toISOString(), endedAt: null, exitCode: null, turn, seenAt: null as number | null, failed: false, canResume: true, endRemoves: true, rc: null, leftOut: [], cols: 80, rows: 24, ...x });
const TURN = { at: NOW, what: null, since: null, from: null, text: null, choices: null, cut: false, error: null, until: null, reset: null };
export const asks = (min: number, ...text: string[]) => ({ ...TURN, s: "ask", what: "question", since: ago(min), text }), works = (min: number) => ({ ...TURN, s: "work", from: ago(min) });
export const done = (t: number, text: string[] | null = null) => ({ ...TURN, s: "done", at: t, text }), broke = (t: number, text: string | null, x: object = {}) => ({ ...TURN, s: "done", what: "error", error: "server_error", at: t, text: text ? [text] : null, ...x });
const gone = (p: string, title: string | null, t: number, x: object = {}) => session(p, title, null, { running: false, state: "ended", endedAt: new Date(t).toISOString(), exitCode: 0, ...x });
const seen = (p: string, title: string | null, t: number, x: object = {}) => session(p, title, done(t), { seenAt: t, ...x });
const disk = (min = 4) => session("home-lab", "Set up the two new disks", asks(min, "Which disk should I set up first?")), subs = () => session("film-export", "Subtitles in two languages", works(1));
const tax = () => session("tax-letters", "Letter to the tax office", asks(11, "May I read the folder “Scans 2025”? The letter you mean is not in this project."));
const failed = () => session("bike-log", "Rides from the old watch", broke(at(25, 14, 12), "Claude could not be reached. Open the session to try again.")), result = (p: string, title: string, h: number, m: number) => session(p, title, done(at(25, h, m)));
export const usage = (five: number | null, more: object = {}, x: object = {}) => ({ billing: "subscription", now: NOW, sessions: {}, native: { state: "ok" }, account: five === null ? null : { at: NOW - MIN, from: "native", fiveHour: { pct: five, resetsAt: RESET }, sevenDay: { pct: 9, resetsAt: at(28, 9) }, models: [], ...more }, ...x });
const GONE = "settings.md line 4: projects folder not found: /media/stick/Projects — plug it in, or change it in APAD menu → Settings";
const LONG = "Compare the three ways to keep the photographs and write down which one costs least over ten years";

export interface State { what: string; projects: P[]; sessions: ReturnType<typeof session>[]; /** the session on the screen */ on?: number; usage?: object; find?: string; end?: boolean; lost?: boolean; info?: object; focus?: boolean;
  /** notifications were not offered yet */ offer?: boolean; /** the panel is shut (a phone) */ shut?: boolean; /** the small menu that is open: of the entry with these words, "apad", or "page" (the open session's) */ menu?: string; /** and the step taken in it */ step?: string;
  /** what git says of the projects, who else is at work, the last conversation of the project one was in last */ git?: object[]; foreign?: object[]; talk?: string }
const day = (x: Partial<State> = {}): Omit<State, "what"> => ({ projects: few(), sessions: [disk(), subs()], on: 1, ...x });
const atWork = () => { const s = subs(); return day({ sessions: [disk(), { ...s, rc: { on: true, link: "https://claude.ai/code/session_1", name: "Desk · film-export", own: false } }], usage: { ...usage(12), sessions: { [s.id]: { model: "Opus 5.6", ctxPct: 34, costUsd: 1.2 } } },
  foreign: [{ project: s.path, startedAt: new Date(ago(20)).toISOString(), status: "" }], git: [{ path: s.path, at: NOW, state: "behind", branch: "main", upstream: "origin/main", ahead: 0, behind: 3, dirty: 0, canUpdate: true, text: "origin/main has 3 newer commits not in this folder.", short: "↓3" }] }); };
/** Each home of the mockup under its own name, then those it does not draw */
export const HOMES: Record<string, () => State> = {
  "everyday": () => ({ what: "an ordinary day", ...day() }),
  "everything-at-once": () => ({ what: "a question, an error, a result and two that work, twelve projects", projects: many().filter((p) => !["chess-openings", "old-blog", "weather-station", "allotment-water-schedule"].includes(p.name)), on: 3, sessions: [disk(), failed(), result("recipe-box", "Sort the shopping list by aisle", 14, 20), subs(), session("family-photo-archive-1987-to-2024", "Find the duplicates", works(38))] }),
  "first-use-panel": () => ({ what: "no project yet", projects: [], sessions: [], usage: usage(null) }),
  "nothing-going-on": () => ({ what: "projects, no session", projects: few(), sessions: [] }),
  "two-questions": () => ({ what: "two questions at once, the longer wait first", ...day({ sessions: [tax(), disk(), subs()], on: 2 }) }),
  "several-sessions": () => ({ what: "several sessions in one project: what tells them apart stands first", ...day({ sessions: [disk(), subs(), session("home-lab", "Move the photographs", works(2)), session("home-lab", "Quiet fans at night", works(26)), seen("home-lab", "Fixed address for the server", at(25, 9, 10))], on: 2 }) }),
  "new-result": () => ({ what: "finished, a new result", ...day({ sessions: [result("recipe-box", "Sort the shopping list by aisle", 14, 20), subs()], on: 1 }) }),
  "several-results": () => ({ what: "three new results", ...day({ sessions: [result("recipe-box", "Sort the shopping list by aisle", 14, 20), result("garden-planner", "Which beds rest next year", 13, 48), result("home-lab", "Quiet fans at night", 11, 15), subs()], on: 3 }) }),
  "failed-session": () => ({ what: "a session stopped by an error", ...day({ sessions: [failed(), result("recipe-box", "Sort the shopping list by aisle", 14, 20), subs()], on: 2 }) }),
  "connection-lost": () => ({ what: "APAD does not answer", ...day({ lost: true }) }),
  "many-projects": () => ({ what: "sixteen projects, with the search", ...day({ projects: many() }) }),
  "find-in-use": () => ({ what: "the search in use", ...day({ projects: many(), find: "le" }) }),
  "find-no-match": () => ({ what: "the search without a match", ...day({ projects: many(), find: "boat" }) }),
  "many-projects-end": () => ({ what: "sixteen projects, the end of the list", ...day({ projects: many(), end: true }) }),
  "long-texts": () => { const l = many(); l[0] = project("home-lab-backup-monitoring-and-alerts", ago(4), "home-lab"); l[1] = project("holiday_film_export_with_subtitles_and_chapters", ago(42), "film-export");
    return { what: "long names, titles and a long question", projects: l, on: 1, sessions: [session(l[0].name, "Clean up the old backups", asks(4, "Should the old backups be deleted after thirty days, or do you want to keep one of each month? The second way needs about 400 GB more on the big disk, and there are 610 GB free on it now.")), session(l[1].name, LONG, works(65))] }; },
  "usage-near-limit": () => ({ what: "92 % of the 5-hour limit", ...day({ usage: usage(92) }) }),
  "usage-limit-reached": () => ({ what: "the limit is reached, a session waits for its reset", ...day({ usage: usage(100), sessions: [disk(), session("film-export", "Subtitles in two languages", broke(ago(1), null, { until: RESET }))] }) }),
  "usage-unknown": () => ({ what: "the numbers are not known", ...day({ usage: usage(null, {}, { native: { state: "failed", why: "no answer" } }) }) }),
  "keyboard-focus": () => ({ what: "reached with the keyboard", ...day({ focus: true }) }),
  "after-an-hour": () => ({ what: "the phone after an hour: the bar says that one session asks", ...day({ sessions: [disk(60), seen("film-export", "Subtitles in two languages", at(25, 14, 46))], on: 1, shut: true }) }),
  "session-asking": () => ({ what: "the session on the screen asks", ...day({ on: 0, shut: true }) }),
  "session-long-title": () => ({ ...HOMES["long-texts"](), what: "a session with a long name and title", shut: true }),
  "connection-lost-page": () => ({ what: "APAD does not answer: the bar says it, the session looks old", ...day({ lost: true, shut: true }) }),
  "first-use": () => ({ what: "no project yet: one thing to do", projects: [], sessions: [], usage: usage(null), shut: true }),
  "nothing-going-on-page": () => ({ what: "no session: where one was last, and one button", projects: few(), sessions: [], shut: true }),
  "menu-running": () => ({ what: "the menu of a session that works", ...day({ menu: "Subtitles in two" }) }),
  "menu-asking": () => ({ what: "the menu of a session that asks", ...day({ menu: "Which disk" }) }),
  "menu-finished": () => ({ what: "the menu of a session that stopped", ...day({ sessions: [gone("recipe-box", "Sort the shopping list by aisle", at(25, 13, 5)), subs()], menu: "Sort the shopping" }) }),
  "menu-rename": () => ({ what: "a session renamed in place", ...day({ menu: "Subtitles in two", step: "Rename" }) }),
  "menu-rename-long": () => ({ ...HOMES["long-texts"](), what: "a long title renamed in place", menu: "holiday_film", step: "Rename" }),
  "menu-end": () => ({ what: "the question before a session ends", ...day({ menu: "Subtitles in two", step: "End session" }) }),
  "menu-near-the-end": () => ({ ...HOMES["several-sessions"](), what: "the menu of an entry near the lower edge", menu: "Fixed address" }),
  "menu-of-apad": () => ({ what: "Menu at the foot", ...day({ menu: "apad" }) }),
  // not in the mockup
  "page-asks": () => ({ what: "no session open while one asks: its question and the way there", ...day({ on: undefined, shut: true }) }),
  "page-limit": () => ({ what: "a limit near its end, on a phone with the panel shut", ...day({ usage: usage(92), shut: true }) }),
  "page-limit-no-session": () => ({ what: "the same with no session open", projects: few(), sessions: [], usage: usage(92), shut: true }),
  "page-lost-no-session": () => ({ what: "APAD does not answer and no session is open", projects: few(), sessions: [], lost: true, shut: true }),
  "page-warning": () => ({ what: "somebody else works in the project: the bar says so", ...atWork(), shut: true }),
  "page-menu": () => ({ what: "the open session's own menu: its numbers, who else is at work, git, Remote Control", ...atWork(), shut: true, menu: "page" }),
  "weeks-of-use": () => ({ what: "a plain question at a turn's end, a session of no listed project, a limit that has reset, five that stopped, two folders of one name, a weekly limit that is tighter", projects: [...many(), project("recipe-box", at(3, 9), "podcast-cutter", "/home/anna/Old projects")], on: 1, usage: usage(12, { sevenDay: { pct: 71, resetsAt: at(28, 9) } }),
    sessions: [session("film-export", "Chapters from markers", done(at(25, 14, 25), ["Both languages are in the file now. Shall I also write the chapters into it, or do you want to look at them first?"])), subs(), seen("Settings helper", null, at(25, 11), { mode: "settings", path: "/opt/apad" }), session("tax-letters", "Letter to the tax office", broke(at(25, 13), "The limit has reset. Open the session and tell Claude to go on.", { until: at(25, 13), reset: at(25, 13, 5) })),
      gone("home-lab", "Quiet fans at night", at(25, 11, 15)), gone("home-lab", "Fixed address for the server", at(24, 20)), gone("bike-log", "Rides from the old watch", at(23, 20)), gone("choir-website", null, at(22, 20), { canResume: false }), gone("garden-planner", "Which beds rest next year", at(12, 20))] }),
  "folder-gone": () => ({ what: "a projects folder is gone: the one notice, neutral, with where it was", ...day({ info: { warnings: [GONE], stateWarnings: [] } }) }),
  "limit-over": () => ({ what: "the limit has reset, a session waits for a word: Ready to go on", ...day({ sessions: [disk(), session("film-export", "Subtitles in two languages", broke(at(25, 13), "The limit has reset. Open the session and tell Claude to go on.", { until: at(25, 13), reset: at(25, 13, 5) })), session("recipe-box", "Sort the shopping list by aisle", works(3))], on: 2 }) }),
  "notify-offer": () => ({ what: "notifications are offered, once, in the panel", ...day({ offer: true }) }),
  "two-limits": () => ({ what: "two limits are reached: the later reset counts", ...day({ usage: usage(100, { sevenDay: { pct: 100, resetsAt: at(28, 9) } }) }) }),
  "model-limit-lost": () => ({ what: "APAD does not answer while the limit of one model is reached", ...day({ usage: usage(12, { models: [{ name: "Fable", pct: 100, resetsAt: at(28, 9) }] }), lost: true }) }),
  "things-wait": () => ({ what: "the state cannot be saved and a projects folder is gone: one notice, the weightier one", ...day({ info: { warnings: [GONE], stateWarnings: ["cannot write session state in /opt/apad/x (ENOSPC) — sessions will not survive a restart"] } }) }),
};
/** Staged in the page: the answers hold the state, the page asks for them again and opens its session */
export function staged(name: string | State): string {
  const s = typeof name === "string" ? HOMES[name]() : name, on = s.on === undefined ? "" : s.sessions[s.on].id;
  return `(async () => { const st = window.__stage, s = ${J({ ...s, usage: s.usage ?? usage(12) })}, wait = (f) => new Promise((ok) => { const t = setInterval(() => { if (f()) { clearInterval(t); ok(1); } }, 20); setTimeout(() => { clearInterval(t); ok(0); }, 8000); }), past = () => [...document.querySelectorAll('#panel-list .p-g')].find((e) => e.querySelector('h2').textContent === 'History')?.querySelector('.p-more');
    if (!document.getElementById("p-menu").hidden) document.getElementById("p-menu-under").click(); for (const d of document.querySelectorAll("dialog[open]")) d.close(); if (st.down) { window.__down(false); await window.apad.refresh(); await wait(() => !document.getElementById("panel").classList.contains("lost")); } if (!document.getElementById("panel-find").hidden) document.getElementById("find-shut").click(); try { localStorage.removeItem("apad.notice"); if (s.offer) localStorage.removeItem("apad.tellme"); else localStorage.setItem("apad.tellme", "no"); } catch {}
    st.projects = s.projects; st.sessions = s.sessions; st.usage = s.usage; for (const g of st.git || []) window.__push({ type: "git", git: { ...g, state: "no-remote", short: "", canUpdate: false } }); st.git = s.git; st.foreign = s.foreign; st.talk = s.talk ?? (s.projects.length ? "Set up the two new disks" : ""); st.info = s.info || { warnings: [], stateWarnings: [] }; await window.apad.refresh(); await wait(() => s.sessions.length ? s.sessions.some((x) => document.querySelector('#panel [data-sid="' + x.id + '"]')) || !!past() : !document.querySelector("#panel .p-now"));
    // the session to open, or whose menu it is, may have ended: then it is in History, which is closed
    const target = () => (!${J(on)} || document.querySelector('#panel [data-sid="${on}"]')) && (!s.menu || s.menu === "apad" || s.menu === "page" || [...document.querySelectorAll("#panel-list li.p-now")].some((e) => e.textContent.includes(s.menu))); if (!target() && past()) { past().click(); await wait(() => !!target()); }
    if (${J(on)}) { document.querySelector('#panel [data-sid="${on}"] .p-main').click(); await wait(() => document.getElementById("placeholder").hidden); } else window.apad.leave();
    for (const g of st.git || []) window.__push({ type: "git", git: g }); window.__push({ type: "parallel", foreign: st.foreign || [] }); document.body.classList.toggle("panel-open", !s.shut); const sc = document.getElementById("panel-scroll"); sc.scrollTop = 0; if (document.activeElement) document.activeElement.blur();
    if (s.find !== undefined) { document.getElementById("find-open").click(); const f = document.getElementById("find"); f.value = s.find; f.dispatchEvent(new Event("input")); }
    if (s.lost) { window.__down(true); await wait(() => document.getElementById("panel").classList.contains("lost")); } if (s.end) sc.scrollTop = 1e6; await wait(() => document.getElementById("placeholder").hidden || !document.getElementById("rest").hidden);
    if (s.menu) { const l = [...document.querySelectorAll("#panel-list li.p-now")].find((e) => e.textContent.includes(s.menu)), b = s.menu === "apad" ? document.getElementById("apad-menu") : s.menu === "page" ? document.getElementById("bar-more") : l.querySelector(".p-dots"); b.scrollIntoView({ block: "nearest" }); b.click(); if (s.step) [...document.querySelectorAll("#p-menu button")].find((e) => e.textContent === s.step).click(); if (s.step !== "Rename") document.activeElement.blur(); } // a finger sees no focus ring
    return 1; })().catch((e) => [String(e && e.stack), ...(window.__stage.errors || [])].join(" | "))`;
}
/** what the mockup's terminal shows, near enough */
export const SCREEN = `window.__stage.screen = (s) => ["> " + (s && s.title || ""), "", "● I'll read how the export writes its tracks first.", "", "● Read export/tracks.ts", "  ⎿ 184 lines", "", "● Update export/subtitles.ts", "  ⎿ 46 lines added, 3 removed", "", "● Both languages are written to the file now.", "  Next I check that the player lists them."].join("\\r\\n"); 1`;
