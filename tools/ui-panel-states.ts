// The states of the side panel (drawer step 6), with the sample of the approved mockup, for ui-check-panel.ts and the tour: the page is the
// real one, but its events, its sessions' screens and three answers (projects, sessions, usage) come from here, so each state stands still.
//   page = await b.page(url, STAGE_INIT); await page.ev(staged("everyday"))
// In the page: __stage = what the answers hold, __push(message) = the server says something, __down(true) = APAD does not answer.
const J = JSON.stringify, MIN = 60e3;
/** 25 December 2026, 14:32 on the page's clock (a Friday), whatever the computer's is */
const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime(), NOW = at(25, 14, 32), RESET = at(25, 15, 40), ago = (m: number) => NOW - m * MIN;

export const STAGE_INIT = `(() => {
  const st = window.__stage = { projects: [], sessions: [], usage: {}, down: false, sent: [], posts: [], work: {}, talks: {}, tasks: {}, asked: [], made: 0 }, Real = window.WebSocket, live = new Set();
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
    if (/^\\/api\\/sessions\\/[^/]+\\/(seen|kill|end)$/.test(q) || (put && /^\\/api\\/sessions\\/[^/]+$/.test(q))) return ok({ ok: true }); if (q === "/api/info") { const r = await f(u, o); if (!r.ok) return r; const j = await r.json(); /* how the stand-in for Claude Code answered on this computer, which may be slow, is not what is looked at */ const claude = { ...j.claude, state: "ok", usable: true, reduced: [], signIn: { state: "machine" }, onboardingPending: false, configDirIssue: null }; return ok(st.info ? { ...j, claude, safety: j.safety && { ...j.safety, ask: [] }, ...st.info } : { ...j, claude }); }
    const of = new URLSearchParams(String(u).split("?")[1] || ""), at = of.get("path"); if (q === "/api/work") st.asked.push(String(u)); if (st.hold && (q === "/api/work" || q === "/api/conversations")) await st.hold;
    if (st.broken && (q === "/api/work" || q === "/api/conversations")) return new Response('{"error":"no"}', { status: 500, headers: { "content-type": "application/json" } });
    if (q === "/api/work" && at in st.work) return ok({ ...(of.get("task") ? { task: st.tasks[of.get("task")] } : { work: st.work[at] }), ...(st.state && { state: st.state }) }); if (q === "/api/work" && at.startsWith("/home/anna/")) return ok({ work: { line: "", empty: true, noted: false, waiting: [], planned: [], progress: [], done: [], notes: [] } });
    /* what the server answers to a press, staged: [status, answer], or nothing */ if (st.answer && put) { const a = await st.answer(q, JSON.parse(o.body || "{}")); if (a) return new Response(JSON.stringify(a[1]), { status: a[0], headers: { "content-type": "application/json" } }); }
    if (st.starts && put && q === "/api/sessions") { const b = JSON.parse(o.body), s = { ...st.starts, id: "new" + ++st.made + "-" + b.path.split("/").pop(), name: b.path.split("/").pop(), path: b.path, label: b.label || "", title: b.label || null, workTask: b.task || null, claudeSessionId: b.resumeId || null }; st.sessions = [...st.sessions, s]; window.__push({ type: "sessions", sessions: st.sessions }); return ok({ session: s }); }
    if (q === "/api/conversations" && at in st.talks) { const l = st.talks[at], from = Number(of.get("from")); return ok({ conversations: l.slice(from, from + 25), next: from + 25 < l.length ? from + 25 : null }); }
    if (q === "/api/conversations") return ok({ conversations: st.talk ? [{ id: "c0ffee00-0000-4000-8000-000000000001", title: st.talk, mtime: 0 }] : [], next: null });
    return f(u, o); };
})()`;

// ---- the mockup's sample ----
export interface P { name: string; path: string; root: string; colour: number; last: number | null; git: object | null; brain: boolean; claudeMd: boolean; conversations: number; refused: string }
const MADE = ["home-lab", "film-export", "recipe-box", "bike-log", "tax-letters", "garden-planner", "choir-website", "family-photo-archive-1987-to-2024", "model-railway-signal-controller", "podcast-cutter", "neighbourhood-tool-library", "weather-station", "allotment-water-schedule", "translation-of-grandmothers-diaries", "chess-openings", "old-blog"];
const COLOUR = [4, 1, 6, 2, 8, 5, 0, 7, 3, 9]; // near the mockup's: it draws from more hues than the product has
export const project = (name: string, last: number | null, like = name, root = "/home/anna/Projects"): P => ({ name, path: `${root}/${name}`, root, colour: COLOUR[Math.max(0, MADE.indexOf(like)) % 10], last, git: null, brain: true, claudeMd: true, conversations: 3, refused: "all" });
const few = () => [project("home-lab", ago(4)), project("film-export", ago(42)), project("recipe-box", at(24, 18)), project("bike-log", at(21, 9)), project("tax-letters", at(18, 9)), project("garden-planner", at(11, 9)), project("choir-website", at(2, 9))];
const many = () => [...few().slice(0, 3), project("family-photo-archive-1987-to-2024", at(24, 12)), project("bike-log", at(21, 9)), project("model-railway-signal-controller", at(21, 8)), project("podcast-cutter", at(19, 9)), project("tax-letters", at(18, 9)), project("neighbourhood-tool-library", at(14, 9)), project("garden-planner", at(11, 9)),
  project("weather-station", at(8, 9)), project("allotment-water-schedule", at(5, 9)), project("choir-website", at(2, 9)), project("translation-of-grandmothers-diaries", at(-9, 9)), project("chess-openings", at(-16, 9)), project("old-blog", at(-27, 9))];
let made = 0;
export const session = (p: string, title: string | null, turn: object | null, x: object = {}) => ({ id: `s${++made}-${p.slice(0, 8).replace(/\W/g, "-")}`, name: p, path: `/home/anna/Projects/${p}`, label: "", title, mode: "new", state: "live", running: true, startedAt: new Date(at(25, 9, 10)).toISOString(), endedAt: null, exitCode: null, turn, seenAt: null as number | null, failed: false, canResume: true, endRemoves: true, rc: null, leftOut: [], cols: 80, rows: 24, refused: "all", ...x });
const TURN = { at: NOW, what: null, since: null, from: null, text: null, choices: null, cut: false, error: null, until: null, reset: null };
export const asks = (min: number, ...text: string[]) => ({ ...TURN, s: "ask", what: "question", since: ago(min), text }), works = (min: number) => ({ ...TURN, s: "work", from: ago(min) });
export const done = (t: number, text: string[] | null = null) => ({ ...TURN, s: "done", at: t, text }), broke = (t: number, text: string | null, x: object = {}) => ({ ...TURN, s: "done", what: "error", error: "server_error", at: t, text: text ? [text] : null, ...x });
const gone = (p: string, title: string | null, t: number, x: object = {}) => session(p, title, null, { running: false, state: "ended", endedAt: new Date(t).toISOString(), exitCode: 0, ...x });
const seen = (p: string, title: string | null, t: number, x: object = {}) => session(p, title, done(t), { seenAt: t, ...x });
const disk = (min = 4) => session("home-lab", "Set up the two new disks", asks(min, "Which disk should I set up first?"), { claudeSessionId: uuid(101) }), subs = () => session("film-export", "Subtitles in two languages", works(1), { claudeSessionId: uuid(201) });
const tax = () => session("tax-letters", "Letter to the tax office", asks(11, "May I read the folder “Scans 2025”? The letter you mean is not in this project."));
const failed = () => session("bike-log", "Rides from the old watch", broke(at(25, 14, 12), "Claude could not be reached. Open the session to try again.")), result = (p: string, title: string, h: number, m: number) => session(p, title, done(at(25, h, m)));
export const usage = (five: number | null, more: object = {}, x: object = {}) => ({ billing: "subscription", now: NOW, sessions: {}, native: { state: "ok" }, account: five === null ? null : { at: NOW - MIN, from: "native", fiveHour: { pct: five, resetsAt: RESET }, sevenDay: { pct: 9, resetsAt: at(28, 9) }, models: [], ...more }, ...x });
const GONE = "settings.md line 4: projects folder not found: /media/stick/Projects — plug it in, or change it in APAD menu → Settings";
const LONG = "Compare the three ways to keep the photographs and write down which one costs least over ten years";

// ---- what a project's page shows: its board as the server tells it (server/work.ts), its past conversations ----
export const uuid = (n: number) => `c0ffee00-0000-4000-8000-${String(n).padStart(12, "0")}`, sum12 = (n: number) => `ab${String(n).padStart(10, "0")}`;
const BLANK = { kind: "task", id: null as string | null, title: "", text: "", more: null, state: "planned", at: null as number | null, day: false, session: null, by: null, steps: null };
export const card = (id: string, title: string, state = "planned", x: object = {}) => ({ ...BLANK, id, title, state, text: { planned: "Planned, not started.", done: "Done.", stopped: "Stopped during the review.", running: "Being built: the screens (Frontend).", progress: "In progress, steps not recorded." }[state] ?? "", sum: sum12(7), ...x });
export const wish = (n: number, title: string, by = "user") => ({ ...BLANK, kind: "idea", title, text: by === "user" ? "Asked for by you." : "Suggested by a session.", by, line: n, sum: sum12(n) });
type Card = ReturnType<typeof card> | ReturnType<typeof wish>;
export const board = (x: { waiting?: Card[]; progress?: Card[]; planned?: Card[]; done?: Card[]; notes?: object[]; noted?: boolean }) => ({ line: "", empty: false, noted: true, waiting: [], progress: [], planned: [], done: [], notes: [], ...x });
export interface Holds { board: ReturnType<typeof board>; talks: { id: string; title: string | null; mtime: number }[] }
const OLD: [string, number][] = [["A first look at the old files", at(17, 9)], ["Why is the list empty on Mondays?", at(11, 9)], ["Colours for the evening", at(2, 9)], ["Make the search faster", at(-2, 9)], ["Names for the parts", at(-5, 9)], ["A plan for the first version", at(-10, 9)], ["Move everything to the new folder", at(-11, 9)], ["Start", at(-12, 9)]];
/** `n` past sessions after the last one, the sample's titles over and over with a number from the second round on */
/** `from`: the first id; a conversation is in one project only */
export const talksOf = (last: string, when: number, n: number, from = 1) => [{ id: uuid(from), title: last, mtime: when }, ...Array.from({ length: n }, (_, i) => ({ id: uuid(from + i + 1), title: `${OLD[i % 8][0]}${i > 7 ? ` (${Math.floor(i / 8) + 1})` : ""}`, mtime: OLD[i % 8][1] - Math.floor(i / 8) * 30 * 86400e3 }))];
const tasks = (l: string[]) => l.map((t, i) => card(`plan-${i + 1}`, t)), over = (l: [string, number, string?][]) => l.map(([t, d, conv], i) => card(`ready-${i + 1}`, t, "done", { at: at(d, 0), day: true, ...(conv && { conv }) }));
const holdsOf = (name: string): Holds => ({
  "home-lab": { board: board({ planned: tasks(["Nightly copy to the second disk", "Mail me when a disk fails"]), done: over([["Quiet fans at night", 22, uuid(102)], ["Fixed address for the server", 17]]) }), talks: talksOf("Set up the two new disks", ago(4), 13, 101) },
  "film-export": { board: board({ planned: tasks(["Smaller files for the phone"]), done: over([["Export in 4K", 20], ["Chapters from markers", 12]]) }), talks: talksOf("Subtitles in two languages", ago(1), 5, 201) },
  "recipe-box": { board: board({ planned: [...tasks(["Scale a recipe to more people", "Photo for each recipe", "Import from a web page"]), wish(4, "Print on one page")], done: over([["Search by ingredient", 19, uuid(3)], ["Shopping list", 12], ["Dark colours", 2]]) }), talks: talksOf("Sort the shopping list by aisle", at(24, 18), 8) },
  "family-photo-archive-1987-to-2024": { board: board({ planned: tasks(["Find photographs that are in the archive twice and ask me before one of them is deleted", "Read the date from the back of the scanned prints"]), done: over([["First version", 2]]) }), talks: talksOf(LONG, at(24, 12), 111) },
  "letters-to-anna": { board: board({ noted: false }), talks: [] },
} as Record<string, Holds>)[name] ?? { board: board({ planned: tasks(["Check the page on a phone", "Write a short introduction"]), done: over([["First version", 2]]) }), talks: talksOf("Tidy up the first page", at(21, 9), 2) };
/** a project after weeks of use: something of every kind, more of each than stands there */
const BUSY: Holds = { board: board({
  waiting: [card("frost", "Warn when frost is coming", "waiting", { text: "Choose where the weather comes from: your town, or the phone's place." }), card("boxes", "Boxes for the herbs", "waiting", { text: "2 smaller tasks wait for you.", below: [{ id: "size", title: "How large the boxes are", text: "Choose 60 or 80 centimetres.", session: null }, { id: "wood", title: "Which wood lasts outside", text: "Oak or larch?", session: null }], belowCount: 2 })],
  progress: [card("print", "Print the plan of the garden on one page", "stopped", { text: "Stopped during the review." }), card("water", "Reminders for watering", "running")], planned: [card("photos", "A photo for each plant"), wish(2, "Use it on the phone in the garden, also without a connection"), wish(5, "Show last year's beds beside this year's"), wish(3, "Suggest which plants grow well side by side", "claude")],
  done: [...over([["Days left until harvest", 25, uuid(2)], ["A bed can be turned", 23], ["Rain counts as watering", 22], ["Each plant knows when it is ripe", 18], ["The list keeps its order", 12], ["Colours for each kind of plant", 8], ["First version", 2]]), card("mail", "Send the plan by mail", "off")] }), talks: talksOf("Which beds rest next year", at(25, 11), 40) };

export interface State { what: string; projects: P[]; sessions: ReturnType<typeof session>[]; /** the session on the screen */ on?: number; usage?: object; find?: string; end?: boolean; lost?: boolean; info?: object; focus?: boolean;
  /** notifications were not offered yet */ offer?: boolean; /** the panel is shut (a phone) */ shut?: boolean; /** the small menu that is open: of the entry with these words, "apad", or "page" (the open session's) */ menu?: string; /** and the step taken in it */ step?: string;
  /** the project whose page is open, by its name; its history opened, or all of it on its page; the half of the switch, the to-do opened */ page?: string; history?: boolean; past?: boolean; tab?: "done"; task?: string;
  /** what a project holds instead of the sample's */ holds?: Record<string, Holds>; /** its answers are held back, or fail */ hold?: boolean; broken?: boolean;
  /** what git says of the projects, who else is at work, the last conversation of the project one was in last */ git?: object[]; foreign?: object[]; talk?: string }
const day = (x: Partial<State> = {}): Omit<State, "what"> => ({ projects: few(), sessions: [disk(), subs()], on: 1, ...x });
const atWork = () => { const s = subs(); return day({ sessions: [disk(), { ...s, rc: { on: true, link: "https://claude.ai/code/session_1", name: "Desk · film-export", own: false } }], usage: { ...usage(12), sessions: { [s.id]: { model: "Opus 5.6", ctxPct: 34, costUsd: 1.2 } } },
  foreign: [{ project: s.path, startedAt: new Date(ago(20)).toISOString(), status: "" }], git: [{ path: s.path, at: NOW, state: "behind", branch: "main", upstream: "origin/main", ahead: 0, behind: 3, dirty: 0, canUpdate: true, text: "origin/main has 3 newer commits not in this folder.", short: "↓3" }] }); };
/** nobody is here (D146): a project's row, its page and its sessions say so */
export const AWAY = { until: null as number | null }, UNTIL = { until: at(26, 8) };
const left = (a: typeof AWAY, x: Partial<State> = {}) => { const d = day(x), name = "film-export"; return { ...d, projects: d.projects.map((p) => (p.name === name ? { ...p, away: a } : p)), sessions: d.sessions.map((s) => (s.name === name ? { ...s, away: a } : s)) }; };
const calm = (x: Partial<State> = {}) => day({ sessions: [subs()], on: 0, page: "recipe-box", ...x }), started = () => session("recipe-box", "Photo for each recipe", works(1), { label: "Photo for each recipe", workTask: "plan-2" });
/** Each home of the mockup under its own name, then those it does not draw */
export const HOMES: Record<string, () => State> = {
  "everyday": () => ({ what: "an ordinary day", ...day() }),
  "everything-at-once": () => ({ what: "a question, an error, a result and two that work, twelve projects", projects: many().filter((p) => !["chess-openings", "old-blog", "weather-station", "allotment-water-schedule"].includes(p.name)), on: 3, sessions: [disk(), failed(), result("recipe-box", "Sort the shopping list by aisle", 14, 20), subs(), session("family-photo-archive-1987-to-2024", "Find the duplicates", works(38))] }),
  "first-use-panel": () => ({ what: "no project yet", projects: [], sessions: [], usage: usage(null) }),
  "nothing-going-on": () => ({ what: "projects, no session", projects: few(), sessions: [] }),
  "two-questions": () => ({ what: "two questions at once, the longer wait first", ...day({ sessions: [tax(), disk(), subs()], on: 2 }) }),
  "several-sessions": () => ({ what: "several sessions in one project: the title below its name tells them apart", ...day({ sessions: [disk(), subs(), session("home-lab", "Move the photographs", works(2)), session("home-lab", "Quiet fans at night", works(26)), seen("home-lab", "Fixed address for the server", at(25, 9, 10))], on: 2 }) }),
  "one-order": () => ({ what: "several sessions of one project beside projects with one, a long question, an error, a result, what ended: every row has one order", ...day({ sessions: [
    session("tax-letters", "Letter to the tax office", asks(11, "Should the old letters go after ten years, or do you want to keep the ones that name the house for as long as it is yours? The second way needs a folder of its own, and somebody has to read about 300 letters once to sort them.")),
    session("film-export", "Chapters from markers", works(5)), subs(), session("home-lab", "Move the photographs", works(2)), failed(), result("recipe-box", "Sort the shopping list by aisle", 14, 20), seen("garden-planner", "Which beds rest next year", at(25, 11)), seen("garden-planner", "Rows for the beans", at(25, 10)), gone("home-lab", "Quiet fans at night", at(24, 20)), gone("home-lab", "Fixed address for the server", at(24, 19)), gone("choir-website", null, at(22, 20), { canResume: false })], on: 2 }) }),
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
  // a project's page
  "project": () => ({ what: "a project's page: where one was last, what is to do, its history closed", ...calm() }),
  "project-history-open": () => ({ what: "the same, its history opened: the newest three and the way to all", ...calm({ history: true, end: true }) }),
  "project-item-open": () => ({ what: "the same, something to do opened: one button", ...calm({ task: "Photo for each recipe" }) }),
  "project-another-asks": () => ({ what: "the same while another project asks", ...day({ page: "recipe-box" }) }),
  "project-done-list": () => ({ what: "the same, what is done", ...calm({ tab: "done" }) }),
  "to-do-started": () => ({ what: "after Start: the session on the screen", ...calm({ sessions: [started(), subs()], on: 0, page: undefined, shut: true }) }),
  "to-do-started-project": () => ({ what: "after Start: the project's page has the session, and it is not to do any more", ...calm({ sessions: [started(), subs()] }) }),
  "project-asking": () => ({ what: "the page of a project that asks", ...day({ page: "home-lab" }) }),
  "project-several-sessions": () => ({ ...HOMES["several-sessions"](), what: "the page of a project with several sessions", page: "home-lab" }),
  "project-long-texts": () => ({ ...HOMES["long-texts"](), what: "a project's page with a long name and long texts", page: "family-photo-archive-1987-to-2024" }),
  "project-new": () => ({ what: "the page of a project just made", ...day({ projects: [project("letters-to-anna", null, "weather-station"), ...few()], page: "letters-to-anna" }) }),
  "past-sessions": () => ({ what: "a project's history, all of it", ...calm({ past: true }) }),
  // not in the mockup
  "project-weeks-of-use": () => ({ what: "a project's page after weeks of use: more to do than stands there, a session that works and four that ended, a copy or self-test that needs care", ...day({ projects: [{ ...project("garden-planner", ago(3)), git: { main: true, branch: "main", dirty: false, fails: true } }, project("garden-planner", at(3, 9), "podcast-cutter", "/home/anna/Old projects"), ...few().filter((p) => p.name !== "garden-planner")], holds: { "garden-planner": BUSY }, page: "garden-planner", on: 1,
    sessions: [disk(), session("garden-planner", "Rain and watering", works(12)), gone("garden-planner", "Rows for the beans", at(25, 11, 15)), gone("garden-planner", "Seeds that are left", at(24, 20)), gone("garden-planner", "Colours for the beds", at(23, 20)), gone("garden-planner", "A plan for the winter", at(22, 20))] }) }),
  "project-weeks-of-use-end": () => ({ ...HOMES["project-weeks-of-use"](), what: "the same, its end, the history opened: sessions that ended in APAD and older ones", end: true, history: true }),
  "project-ended-here": () => ({ what: "the last session ended in APAD's own list: it is the last session, and stands in the history with its last screen", ...calm({ sessions: [subs(), gone("recipe-box", "Weigh in grams", at(25, 13, 5))], on: 0, history: true, end: true }) }),
  "project-others-work": () => ({ what: "somebody works in the project without this APAD: said in amber above New session", ...calm({ foreign: [{ project: "/home/anna/Projects/recipe-box", startedAt: new Date(ago(20)).toISOString(), status: "" }] }) }),
  "project-background": () => ({ what: "two sessions of the project: one read, whose background task still runs, stands as working; one at rest", ...calm({ sessions: [subs(), seen("recipe-box", "Sort the shopping list by aisle", at(25, 14, 20), { turn: { ...done(at(25, 14, 20)), beside: 1 } }), seen("recipe-box", "Weigh in grams", at(25, 13, 5))], on: 0 }) }),
  "project-waits": () => ({ what: "a task that waits for the user, opened: its question and Answer", ...calm({ page: "garden-planner", holds: { "garden-planner": BUSY }, task: "Warn when frost" }) }),
  "project-busy-done": () => ({ what: "more done than stands there", ...calm({ page: "garden-planner", holds: { "garden-planner": BUSY }, tab: "done" }) }),
  "project-nothing-noted": () => ({ what: "a project with notes in which nothing is open", ...calm({ page: "bike-log", holds: { "bike-log": { board: board({}), talks: talksOf("Rides from the old watch", at(21, 9), 1) } } }) }),
  "project-loading": () => ({ what: "a project's page while APAD reads what is to do and its past sessions", ...calm({ hold: true }) }),
  "project-unread": () => ({ what: "what is to do and the past sessions could not be read", ...calm({ page: "tax-letters", broken: true }) }),
  "project-lost": () => ({ what: "APAD does not answer while a project's page is open", ...calm({ lost: true }) }),
  "project-menu": () => ({ what: "the menu of a session on its project's page", ...day({ page: "home-lab", menu: "Which disk" }) }),
  "past-sessions-many": () => ({ what: "27 past sessions: the end of the first page, with Show older", ...calm({ page: "bike-log", past: true, end: true, holds: { "bike-log": { ...holdsOf("bike-log"), talks: talksOf("Rides from the old watch", at(21, 9), 27) } } }) }),
  "page-asks": () => ({ what: "no session open while one asks: its question and the way there", ...day({ on: undefined, shut: true }) }),
  "page-limit": () => ({ what: "a limit near its end, on a phone with the panel shut", ...day({ usage: usage(92), shut: true }) }),
  "page-limit-no-session": () => ({ what: "the same with no session open", projects: few(), sessions: [], usage: usage(92), shut: true }),
  "page-lost-no-session": () => ({ what: "APAD does not answer and no session is open", projects: few(), sessions: [], lost: true, shut: true }),
  "page-warning": () => ({ what: "somebody else works in the project: the bar says so", ...atWork(), shut: true }),
  "away": () => ({ what: "the person is away until they say otherwise: the project's row and its open session say so, and one press ends it", ...left(AWAY) }),
  "away-page": () => ({ what: "away until a time, on a phone: the line under the bar, and a session of another project that asks", ...left(UNTIL, { shut: true }) }),
  "away-project": () => ({ what: "the page of a project whose person is away until a time", ...left(UNTIL, { page: "film-export" }) }),
  "away-asked-before": () => ({ what: "away, and a question from before is still open: both are said", ...left(AWAY, { sessions: [disk(), session("film-export", "Subtitles in two languages", asks(9, "Which language comes first?"))], shut: true }) }),
  "page-menu": () => ({ what: "the open session's own menu: its numbers, who else is at work, git, Remote Control", ...atWork(), shut: true, menu: "page" }),
  "weeks-of-use": () => ({ what: "a plain question at a turn's end, a session of no listed project, a limit that has reset, five that stopped, two folders of one name, a weekly limit that is tighter", projects: [...many(), project("recipe-box", at(3, 9), "podcast-cutter", "/home/anna/Old projects")], on: 1, usage: usage(12, { sevenDay: { pct: 71, resetsAt: at(28, 9) } }),
    sessions: [session("film-export", "Chapters from markers", done(at(25, 14, 25), ["Both languages are in the file now. Shall I also write the chapters into it, or do you want to look at them first?"])), subs(), seen("Settings helper", null, at(25, 11), { mode: "settings", path: "/opt/apad" }), session("tax-letters", "Letter to the tax office", broke(at(25, 13), "The limit has reset. Open the session and tell it to go on.", { until: at(25, 13), reset: at(25, 13, 5) })),
      gone("home-lab", "Quiet fans at night", at(25, 11, 15)), gone("home-lab", "Fixed address for the server", at(24, 20)), gone("bike-log", "Rides from the old watch", at(23, 20)), gone("choir-website", null, at(22, 20), { canResume: false }), gone("garden-planner", "Which beds rest next year", at(12, 20))] }),
  "folder-gone": () => ({ what: "a projects folder is gone: the one notice, neutral, with where it was", ...day({ info: { warnings: [GONE], stateWarnings: [] } }) }),
  "limit-over": () => ({ what: "the limit has reset, a session waits for a word: Ready to go on", ...day({ sessions: [disk(), session("film-export", "Subtitles in two languages", broke(at(25, 13), "The limit has reset. Open the session and tell it to go on.", { until: at(25, 13), reset: at(25, 13, 5) })), session("recipe-box", "Sort the shopping list by aisle", works(3))], on: 2 }) }),
  "notify-offer": () => ({ what: "notifications are offered, once, in the panel", ...day({ offer: true }) }),
  "two-limits": () => ({ what: "two limits are reached: the later reset counts", ...day({ usage: usage(100, { sevenDay: { pct: 100, resetsAt: at(28, 9) } }) }) }),
  "model-limit-lost": () => ({ what: "APAD does not answer while the limit of one model is reached", ...day({ usage: usage(12, { models: [{ name: "Fable", pct: 100, resetsAt: at(28, 9) }] }), lost: true }) }),
  "things-wait": () => ({ what: "the state cannot be saved and a projects folder is gone: one notice, the weightier one", ...day({ info: { warnings: [GONE], stateWarnings: ["cannot write session state in /opt/apad/x (ENOSPC) — sessions will not survive a restart"] } }) }),
};
/** Staged in the page: the answers hold the state, the page asks for them again and opens its session */
export function staged(name: string | State): string {
  const s0 = typeof name === "string" ? HOMES[name]() : name, held = s0.page ? Object.fromEntries(s0.projects.map((p) => [p.path, s0.holds?.[p.name] ?? holdsOf(p.name)])) : {}, s = { ...s0, holds: undefined, projects: s0.projects.map((p) => (held[p.path] ? { ...p, conversations: held[p.path].talks.length } : p)) }, on = s.on === undefined ? "" : s.sessions[s.on].id;
  return `(async () => { const st = window.__stage, s = ${J({ ...s, usage: s.usage ?? usage(12) })}, wait = (f) => new Promise((ok) => { const t = setInterval(() => { if (f()) { clearInterval(t); ok(1); } }, 20); setTimeout(() => { clearInterval(t); ok(0); }, 8000); }), past = () => [...document.querySelectorAll('#panel-list .p-g')].find((e) => e.querySelector('h2').textContent === 'History')?.querySelector('.p-more');
    if (!document.getElementById("p-menu").hidden) document.getElementById("p-menu-under").click(); for (const d of document.querySelectorAll("dialog[open]")) d.close(); if (st.release) st.release(); st.hold = st.release = null; st.broken = false; st.starts = null; st.answer = null; if (st.down) { window.__down(false); await window.apad.refresh(); await wait(() => !document.getElementById("panel").classList.contains("lost")); } for (let i = 0, b = document.getElementById("proj-up"); i < 2 && b.getClientRects().length; i++) b.click(); st.work = ${J(Object.fromEntries(Object.entries(held).map(([k, v]) => [k, v.board])))}; st.talks = ${J(Object.fromEntries(Object.entries(held).map(([k, v]) => [k, v.talks])))}; if (!document.getElementById("panel-find").hidden) document.getElementById("find-shut").click(); try { localStorage.removeItem("apad.notice"); if (s.offer) localStorage.removeItem("apad.tellme"); else localStorage.setItem("apad.tellme", "no"); } catch {}
    st.projects = s.projects; st.sessions = s.sessions; st.usage = s.usage; for (const g of st.git || []) window.__push({ type: "git", git: { ...g, state: "no-remote", short: "", canUpdate: false } }); st.git = s.git; st.foreign = s.foreign; st.talk = s.talk ?? (s.projects.length ? "Set up the two new disks" : ""); st.info = s.info || { warnings: [], stateWarnings: [] }; await window.apad.refresh(); await wait(() => s.sessions.length ? s.sessions.some((x) => document.querySelector('#panel [data-sid="' + x.id + '"]')) || !!past() : !document.querySelector("#panel .p-now"));
    // the session to open, or whose menu it is, may have ended: then it is in History, which is closed
    const target = () => (!${J(on)} || document.querySelector('#panel [data-sid="${on}"]')) && (!s.menu || s.menu === "apad" || s.menu === "page" || s.page || [...document.querySelectorAll("#panel-list li.p-now")].some((e) => e.textContent.includes(s.menu))); if (!target() && past()) { past().click(); await wait(() => !!target()); }
    if (${J(on)}) { document.querySelector('#panel [data-sid="${on}"] .p-main').click(); await wait(() => document.getElementById("placeholder").hidden); } else window.apad.leave();
    for (const g of st.git || []) window.__push({ type: "git", git: g }); window.__push({ type: "parallel", foreign: st.foreign || [] }); document.body.classList.toggle("panel-open", !s.shut); const sc = document.getElementById("panel-scroll"); sc.scrollTop = 0; if (document.activeElement) document.activeElement.blur();
    if (s.find !== undefined) { document.getElementById("find-open").click(); const f = document.getElementById("find"); f.value = s.find; f.dispatchEvent(new Event("input")); }
    if (s.page) { const $ = (id) => document.getElementById(id); if (s.hold) st.hold = new Promise((ok) => { st.release = ok; }); st.broken = !!s.broken; st.asked = [];
      const r = [...document.querySelectorAll("#panel-list li[data-project]")].find((e) => e.dataset.project === s.page); if (r) r.querySelector("button").click(); else { [...document.querySelectorAll("#panel-list li.p-now")].find((e) => [...e.querySelectorAll(".p-name, .p-say")].some((x) => x.textContent === s.page)).querySelector(".p-dots").click(); [...document.querySelectorAll("#p-menu button")].find((e) => e.textContent === "Open the project").click(); }
      if (!s.hold) await wait(() => (s.broken ? /could not/.test($("proj-wait").textContent) : $("proj-wait").hidden) && ($("proj-last").hidden || $("proj-last").textContent.trim())); if (s.tab) $("proj-tab-" + s.tab).click(); if (s.task) [...document.querySelectorAll("#proj-todo .p-row")].find((e) => e.textContent.includes(s.task)).click(); if (s.history || s.past) $("proj-past-more").click(); if (s.past) $("proj-all").click(); sc.scrollTop = 0; if (document.activeElement) document.activeElement.blur(); }
    if (s.lost) { window.__down(true); await wait(() => document.getElementById("panel").classList.contains("lost")); } if (s.end) sc.scrollTop = 1e6; await wait(() => document.getElementById("placeholder").hidden || !document.getElementById("rest").hidden);
    if (s.menu) { const l = [...document.querySelectorAll("#panel-list li.p-now, #proj-now li.p-now")].find((e) => e.textContent.includes(s.menu)), b = s.menu === "apad" ? document.getElementById("apad-menu") : s.menu === "page" ? document.getElementById("bar-more") : l.querySelector(".p-dots"); b.scrollIntoView({ block: "nearest" }); b.click(); if (s.step) [...document.querySelectorAll("#p-menu button")].find((e) => e.textContent === s.step).click(); if (s.step !== "Rename") document.activeElement.blur(); } // a finger sees no focus ring
    return 1; })().catch((e) => [String(e && e.stack), ...(window.__stage.errors || [])].join(" | "))`;
}
/** what the mockup's terminal shows, near enough */
export const SCREEN = `window.__stage.screen = (s) => ["> " + (s && s.title || ""), "", "● I'll read how the export writes its tracks first.", "", "● Read export/tracks.ts", "  ⎿ 184 lines", "", "● Update export/subtitles.ts", "  ⎿ 46 lines added, 3 removed", "", "● Both languages are written to the file now.", "  Next I check that the player lists them."].join("\\r\\n"); 1`;
