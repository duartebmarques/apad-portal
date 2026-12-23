// The states of the Private notes page (D101) as the server gives them (GET /api/notes), with invented names. Shared by
// tools/ui-check-notes.ts and the tour, which stage them in the page: the answers come from `stage()`, everything else reaches the test's own server.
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
const base: NotesState = { available: true, on: true, signin: "settings", account: "ann", repo: REPO, every: 15, me: { id: DESK.id, name: "Desk", system: "linux" }, suggest: "Desk", devices: [DESK, POCKET, TOWER], running: false, last: iso(20 * MIN), trouble: null, projects: [...SYNCED, ...OUT] };
const off: NotesState = { ...base, on: false, repo: null, me: { ...base.me, name: "" }, devices: [], last: null, projects: [] };
const trouble = (kind: string, text: string): NotesState => ({ ...base, trouble: { kind, text } });
/** private notes are on for ann, and `login` is signed in */
export const otherAccount = (login: string): NotesState => ({ ...base, trouble: { kind: "account", text: `APAD is signed in to GitHub as ${login}, but private notes are on for ann, so nothing is sent or received.`, account: login } });
export const STATES = {
  unavailable: { ...off, available: false },
  off, nosignin: { ...off, signin: "none", account: null },
  offagain: { ...base, on: false },
  on: base,
  empty: { ...base, projects: [], devices: [DESK] },
  waiting: { ...base, projects: [waits("website", { others: [POCKET.id], sent: null, received: null }), ...SYNCED, ...OUT] },
  account: otherAccount("bea"),
  offline: { ...trouble("offline", "GitHub cannot be reached."), projects: [waits("apad", { notes: 6 }), ...SYNCED.slice(1)] },
  public: trouble("public", "Syncing is stopped for now: your notes repository ann/apad-private-notes is public now."),
  right: trouble("right", "This GitHub sign-in may not write to ann/apad-private-notes."),
  signin: trouble("signin", "GitHub did not accept the sign-in."),
  gone: trouble("gone", "The repository ann/apad-private-notes was renamed or deleted."),
  taken: trouble("taken", "ann/apad-private-notes holds something else than your notes."),
  git: trouble("git", "A program that private notes need is too old on this machine (Desk)."),
  left: { ...base, projects: [project("website", { left: [{ kind: "secret", count: 2, fix: true, text: "2 files look like they hold a password or key. Take the password or key out of the note and it is sent.", names: ["keys.md, line 4", "setup/router.md, line 12"] },
    { kind: "repository", count: 544, fix: false, text: "544 folders are projects of their own and are not part of the notes.", names: ["tools/a", "tools/b", "tools/c"] }] }), ...SYNCED, project("old-tools", { id: "", sent: null, received: null, group: "out", state: "cannot", text: "only on this machine: the project has no online repository" })] },
  cannot: { ...base, projects: [...SYNCED, project("shared-notes", { group: "out", state: "cannot", sent: null, received: null, text: "only on this machine: its notes folder is a link or a file, not a folder of its own" }),
    project("open-notes", { group: "out", state: "cannot", sent: null, received: null, text: "not sent: the project's own rules would take these notes into the project" })] },
  many: { ...base, projects: [project(LONG, { notes: 4 }), project("mobile-client", { notes: 5 }), ...SYNCED, ...["billing-service", "design-system", "infra-scripts", "docs-site", "chat-bot", "photo-sorter", "home-dashboard"].map((n, i) => project(n, { notes: i + 1, sent: iso((i + 1) * D) })), project(`${LONG}-2`, { notes: 4 }), ...OUT, project("old-experiments", { group: "out", state: "out", notes: 1 })] },
  twins: { ...base, devices: [DESK, POCKET, { ...TOWER, name: "Pocket" }] },
} satisfies Record<string, NotesState>;
/** Page code: `/api/notes*` is answered from window.__notes: `state`, and per route `on[<route>]` = one
 *  answer or a list of them ({ status, body, state } — `state` replaces the state first); without one a call answers the
 *  state. `hold` keeps answers back until `release()`; `fail` = no connection. Every call is kept in `calls`. */
export const stage = (state: NotesState, o: { on?: Record<string, any>; fail?: boolean } = {}) => `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;
  const N=window.__notes={state:${JSON.stringify(state)},on:${JSON.stringify(o.on ?? {})},fail:${!!o.fail},calls:[],hold:false,waiting:[]};
  N.release=()=>{N.hold=false;for(const go of N.waiting.splice(0))go()};
  window.fetch=async(u,q)=>{const [path,query]=String(u).split('?');if(path!=='/api/notes'&&!path.startsWith('/api/notes/'))return f(u,q);
    const route=path.slice(11),post=!!(q&&q.method==='POST');N.calls.push({route,post,query:query||'',body:post?JSON.parse(q.body):null});
    if(N.fail)throw new TypeError('Failed to fetch');if(N.hold)await new Promise((go)=>N.waiting.push(go));
    let a=N.on[route];if(Array.isArray(a))a=a.shift();if(a&&a.state)N.state=a.state;
    const body=a&&a.body?a.body:N.state;
    return new Response(JSON.stringify(body),{status:(a&&a.status)||200,headers:{'content-type':'application/json'}})};return 1})()`;
export const unstage = `(()=>{if(window.__realFetch)window.fetch=window.__realFetch;delete window.__notes;return 1})()`;
