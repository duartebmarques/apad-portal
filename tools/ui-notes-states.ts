// The states of the Private notes page (D101) as the server gives them (GET /api/notes), with invented names. Shared by
// tools/ui-check-notes.ts and the tour, which stage them in the page: the answers come from `stage()`, everything else reaches the test's own server.
import { NOTES_FIX, NOTES_FOLDER, NOTES_OUT } from "../server/say";
export type NotesState = Record<string, any>;
const now = Date.now(), MIN = 60_000, H = 60 * MIN, D = 24 * H;
const iso = (ago: number) => new Date(now - ago).toISOString();
const day = (ago: number) => { const d = new Date(now - ago); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const LONG = "customer-portal-migration-from-the-old-billing-system-2024-archive-copy";
export const REPO = { name: "ann/apad-private-notes", url: "https://github.com/ann/apad-private-notes" };
const DESK = { id: "aaaaaaaaaaaa", name: "Desk", system: "linux", seen: day(0), me: true }, POCKET = { id: "bbbbbbbbbbbb", name: "Pocket", system: "linux", seen: day(3 * D), me: false }, TOWER = { id: "cccccccccccc", name: "Tower", system: "windows", seen: day(9 * D), me: false };
export const project = (name: string, o: NotesState = {}): NotesState => ({ project: `/sample/${name}`, name, id: `ann--${name}`, group: "in", state: "synced", text: "", notes: 2, bytes: 12_288, sent: iso(20 * MIN), received: iso(3 * H), left: [], others: [], ...o });
const waits = (name: string, o: NotesState = {}) => project(name, { state: "waiting", text: "waiting to be sent", ...o });
const SYNCED = [project("apad", { notes: 6 }), project("data-tools", { notes: 3, sent: iso(2 * D) })];
const OUT = [project("notes-app", { group: "out", state: "out", notes: 1, sent: null, received: null })];
const base: NotesState = { available: true, on: true, want: false, why: null, cause: null, next: null, signin: "settings", account: "ann", repo: REPO, every: 15, me: { id: DESK.id, name: "Desk", system: "linux" }, suggest: "Desk", devices: [DESK, POCKET, TOWER], running: false, last: iso(20 * MIN), memory: true, trouble: null, projects: [...SYNCED, ...OUT] };
const off: NotesState = { ...base, on: false, repo: null, me: { ...base.me, name: "" }, devices: [], last: null, projects: [] };
const trouble = (kind: string, text: string): NotesState => ({ ...base, trouble: { kind, text } });
/** private notes are on for ann, and `login` is signed in */
export const otherAccount = (login: string): NotesState => ({ ...base, trouble: { kind: "account", text: `APAD is signed in to GitHub as ${login}, but private notes are on for ann, so nothing is sent or received.`, account: login } });
export const STATES = {
  unavailable: { ...off, available: false },
  off,
  // a yes that waits (D138): for a sign-in, for its first round, and for what keeps it from going through
  wants: { ...off, want: true, signin: "none", account: null }, starting: { ...off, want: true },
  stuck: { ...off, want: true, why: "Syncing is stopped for now: your notes repository ann/apad-private-notes is public now.", cause: "public" }, failed: { ...off, want: true, why: "A step on this computer (Desk) failed: error: unable to write new index file.", next: iso(-H) },
  offagain: { ...base, on: false },
  on: base,
  memoryout: { ...base, memory: false },
  empty: { ...base, projects: [], devices: [DESK] },
  // a project without a note: only the record of its tasks goes
  record: { ...base, projects: [project("website", { notes: 0, bytes: 0, record: true }), ...SYNCED] },
  waiting: { ...base, projects: [waits("website", { others: [POCKET.id], sent: null, received: null }), ...SYNCED, ...OUT] },
  account: otherAccount("bea"),
  offline: { ...trouble("offline", "GitHub cannot be reached."), projects: [waits("apad", { notes: 6 }), ...SYNCED.slice(1)] },
  public: trouble("public", "Syncing is stopped for now: your notes repository ann/apad-private-notes is public now."),
  right: trouble("right", "This GitHub sign-in is not allowed to save to ann/apad-private-notes."),
  signin: trouble("signin", "GitHub did not accept the sign-in."),
  gone: trouble("gone", "The repository ann/apad-private-notes was renamed or deleted."),
  taken: trouble("taken", "ann/apad-private-notes holds something else than your notes."),
  git: trouble("git", "A program that private notes need is too old on this computer (Desk)."),
  left: { ...base, projects: [project("website", { fix: NOTES_FIX, left: [{ kind: "secret", count: 2, fix: true, text: "2 files look like they hold a password or key, so they are not sent; they stay on this computer.", names: ["keys.md, line 4", "setup/router.md, line 12"] },
    { kind: "repository", count: 544, fix: false, text: "544 folders are projects of their own, so they are not part of these notes and are not sent. They stay on this computer; there is nothing to do.", names: ["tools/a", "tools/b", "tools/c"] }] }), ...SYNCED, project("old-tools", { id: "", sent: null, received: null, group: "out", state: "cannot", text: "only on this computer: the project has no online repository; once it has one, its notes sync, and a private copy on GitHub, which the project's settings offer, is one" })] },
  // only what is no note, or what the user left out: nothing to put right, and the line on top still says so
  leftout: { ...base, projects: [project("website", { choose: NOTES_OUT, left: [{ kind: "listed", count: 4, fix: false, text: "4 files are left out because this project's notes are set to: they, or their folders, are on the list of files these notes leave out. What you change or delete there is not sent. Another device has added, changed or deleted something there (\"drafts/plan.md\"). Nothing is lost: that is on GitHub, and what you have here stays as it is.", names: ["drafts/plan.md", "drafts/b.md", "drafts/c.md"] },
    { kind: "link", count: 1, fix: false, text: "1 link (a pointer to a file or folder somewhere else) is not part of the notes: nothing behind it is read or sent. Nothing is lost: notes sent from there before stay on GitHub. It can sync once the real file or folder is in its place.", names: ["archive"] }] }), ...SYNCED] },
  // two projects that wait: another device's version of a file left out here, and a sync that failed
  held: { ...base, projects: [project("website", { fix: NOTES_FIX, state: "waiting", text: "not syncing for now", stuck: { why: "Another device deleted \"big.md\", and your copy here is not sent. Nothing is lost." }, left: [{ kind: "big", count: 1, fix: true, text: "1 file is too large to send (over 1 MB), so it is not sent; it stays on this computer.", names: ["big.md"] }] }),
    project("apad", { fix: NOTES_FIX, state: "waiting", notes: 6, text: "the last sync did not work", stuck: { why: "APAD tries again by itself.", message: "error: unable to write file log.md" } }), SYNCED[1]] },
  cannot: { ...base, projects: [...SYNCED, project("shared-notes", { group: "out", state: "cannot", fix: NOTES_FOLDER, sent: null, received: null, text: "only on this computer: its notes folder is not an ordinary folder; with a real folder in its place, its notes sync", problem: { title: "These notes do not sync", text: "Their folder is only a pointer to another place, so they stay on this computer.", left: "these notes still do not sync" } }),
    project("open-notes", { group: "out", state: "cannot", fix: NOTES_FOLDER, sent: null, received: null, text: "not sent: these notes would become part of the project itself, as its own ignore rules let them in", problem: { title: "These notes do not sync", text: "They would become part of the project itself and go wherever it goes, so APAD sends none of them.", left: "these notes still do not sync" } })] },
  many: { ...base, projects: [project(LONG, { notes: 4 }), project("mobile-client", { notes: 5 }), ...SYNCED, ...["billing-service", "design-system", "infra-scripts", "docs-site", "chat-bot", "photo-sorter", "home-dashboard"].map((n, i) => project(n, { notes: i + 1, sent: iso((i + 1) * D) })), project(`${LONG}-2`, { notes: 4 }), ...OUT, project("old-experiments", { group: "out", state: "out", notes: 1 })] },
  twins: { ...base, devices: [DESK, POCKET, { ...TOWER, name: "Pocket" }] },
} satisfies Record<string, NotesState>;
/** What `/api/safety` says of an APAD where only the notes are off (server/safety.ts): `login` is signed in, "" = nobody. */
export const safetyFor = (login: string, o: { off?: string[]; stopped?: { name: string; path: string }[]; earlier?: boolean } = {}) => {
  const off = o.off ?? ["notes"], none = { earlier: false, stopped: [] };
  return { safety: { ask: [], parts: Object.fromEntries(["gate", "backup", "pages", "notes"].map((p) => [p, { on: !off.includes(p), answered: true }])), login, sign: login ? "ok" : "none", result: null }, more: { gate: none, backup: none, pages: none, notes: { earlier: !!o.earlier, stopped: o.stopped ?? [] } } };
};
/** Page code: `/api/notes*` is answered from window.__notes: `state`, and per route `on[<route>]` = one
 *  answer or a list of them ({ status, body, state } — `state` replaces the state first); without one a call answers the
 *  state. A press of Fix it (`/api/fix`) is the route `fix`. With `safety` (`safetyFor()`) `/api/safety` is answered too, a yes from `on.safety` in the same way. `hold` keeps answers back until `release()`; `fail` = no connection. Every call is kept in `calls`. */
export const stage = (state: NotesState, o: { on?: Record<string, any>; fail?: boolean; safety?: ReturnType<typeof safetyFor> } = {}) => `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;
  const N=window.__notes={state:${JSON.stringify(state)},on:${JSON.stringify(o.on ?? {})},fail:${!!o.fail},safety:${JSON.stringify(o.safety ?? null)},calls:[],hold:false,waiting:[]};
  N.release=()=>{N.hold=false;for(const go of N.waiting.splice(0))go()};
  window.fetch=async(u,q)=>{const [path,query]=String(u).split('?'),safe=path==='/api/safety'&&N.safety,fix=path==='/api/fix';if(!safe&&!fix&&path!=='/api/notes'&&!path.startsWith('/api/notes/'))return f(u,q);
    const route=safe?'safety':fix?'fix':path.slice(11),post=!!(q&&q.method==='POST');N.calls.push({route,post,query:query||'',body:post?JSON.parse(q.body):null});
    if(N.fail)throw new TypeError('Failed to fetch');if(N.hold)await new Promise((go)=>N.waiting.push(go));
    let a=safe&&!post?null:N.on[route];if(Array.isArray(a))a=a.shift();if(a&&a.state)N.state=a.state;if(a&&a.body&&a.body.safety)N.safety={...N.safety,safety:a.body.safety};
    const body=a&&a.body?a.body:safe?(post?{safety:N.safety.safety}:N.safety):N.state;
    return new Response(JSON.stringify(body),{status:(a&&a.status)||200,headers:{'content-type':'application/json'}})};return 1})()`;
export const unstage = `(()=>{if(window.__realFetch)window.fetch=window.__realFetch;delete window.__notes;return 1})()`;
