// The states of the Private notes page (D101) as the server gives them (GET /api/notes: the state object, the versions
// of one note), with invented names. Shared by tools/ui-check-notes.ts and the tour, which stage them in the page: the
// answers come from `stage()`, everything else reaches the test's own server.
export type NotesState = Record<string, any>;
const now = Date.now(), MIN = 60_000, H = 60 * MIN, D = 24 * H;
const iso = (ago: number) => new Date(now - ago).toISOString();
const day = (ago: number) => { const d = new Date(now - ago); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const LONG = "customer-portal-migration-from-the-old-billing-system-2024-archive-copy";
export const REPO = { name: "ann/apad-private-notes", url: "https://github.com/ann/apad-private-notes" };
const DESK = { id: "aaaaaaaaaaaa", name: "Desk", system: "linux", seen: day(0), me: true }, POCKET = { id: "bbbbbbbbbbbb", name: "Pocket", system: "linux", seen: day(3 * D), me: false }, TOWER = { id: "cccccccccccc", name: "Tower", system: "windows", seen: day(9 * D), me: false };
export const project = (name: string, o: NotesState = {}): NotesState => ({ project: `/sample/${name}`, name, id: `ann--${name}`, group: "in", state: "synced", text: "", notes: 2, bytes: 12_288, sent: iso(20 * MIN), received: iso(3 * H), left: [], choose: [], undo: null, others: [], ...o });
export const ask = (name: string, o: NotesState = {}) => project(name, { group: "needs", state: "ask", text: "waiting for your answer", sent: null, received: null, ...o });
const SYNCED = [project("apad", { notes: 6 }), project("data-tools", { notes: 3, sent: iso(2 * D) })];
const OUT = [project("notes-app", { group: "out", state: "out", notes: 1, sent: null, received: null })];
const base: NotesState = { available: true, on: true, signin: "settings", account: "ann", repo: REPO, every: 15, me: { id: DESK.id, name: "Desk", system: "linux" }, suggest: "Desk", devices: [DESK, POCKET, TOWER], running: false, last: iso(20 * MIN), trouble: null, projects: [...SYNCED, ...OUT] };
const off: NotesState = { ...base, on: false, me: { ...base.me, name: "" }, devices: [], last: null, projects: [] };
const trouble = (kind: string, text: string): NotesState => ({ ...base, trouble: { kind, text } });
const choose = (o: NotesState = {}) => project("website", { group: "needs", state: "choose", text: "The project's other notes wait until you choose.", choose: [{ note: "next-steps.md" }], others: [POCKET.id], ...o });
export const STATES = {
  unavailable: { ...off, available: false },
  off, nosignin: { ...off, signin: "none", account: null, repo: null },
  offagain: { ...base, on: false },
  on: base,
  empty: { ...base, projects: [], devices: [DESK] },
  ask: { ...base, projects: [ask("website", { others: [POCKET.id] }), ...SYNCED, ...OUT] },
  moved: { ...base, projects: [project("website", { group: "needs", state: "moved", id: "ann--website>ann--site", text: "website now has the address ann/site. Are these still the same notes?" }), ...SYNCED] },
  choose: { ...base, projects: [choose(), ...SYNCED] },
  undo: { ...base, projects: [project("website", { undo: { note: "next-steps.md", text: "Kept both, as two notes. Your other devices get this at their next sync." } }), ...SYNCED] },
  offline: { ...trouble("offline", "GitHub cannot be reached."), projects: [project("apad", { notes: 6, state: "waiting", text: "waiting to be sent" }), ...SYNCED.slice(1)] },
  public: trouble("public", "Syncing is stopped: your notes repository ann/apad-private-notes is public now."),
  right: trouble("right", "This GitHub sign-in may not write to ann/apad-private-notes."),
  signin: trouble("signin", "GitHub did not accept the sign-in."),
  gone: trouble("gone", "The repository ann/apad-private-notes was renamed or deleted."),
  taken: trouble("taken", "ann/apad-private-notes holds something else than your notes."),
  git: trouble("git", "The git on this machine (Desk) is too old for private notes."),
  left: { ...base, projects: [project("website", { left: [{ note: "keys.md", why: "line 4 looks like a password or key. Remove it and the note is sent." }] }), ...SYNCED, project("old-tools", { id: "", sent: null, received: null, group: "out", state: "cannot", text: "has no address on GitHub or another git site, so APAD cannot recognise it on your other devices" })] },
  many: { ...base, projects: [ask(LONG, { notes: 4 }), ask("mobile-client", { notes: 5 }), ...SYNCED, ...["billing-service", "design-system", "infra-scripts", "docs-site", "chat-bot", "photo-sorter", "home-dashboard"].map((n, i) => project(n, { notes: i + 1, sent: iso((i + 1) * D) })), project(`${LONG}-2`, { notes: 4 }), ...OUT, project("old-experiments", { group: "out", state: "out", notes: 1 })] },
  twins: { ...base, devices: [DESK, POCKET, { ...TOWER, name: "Pocket" }] },
} satisfies Record<string, NotesState>;
const HERE = "## Next steps\n- Fix the sign-up form check\n- Ship the export on Friday\n- Ask about the old data", OTHER = "## Next steps\n- Fix the sign-up form check\n- Export waits: two tests fail\n- Try the import again\n- Ask about the old data";
const v = (o: NotesState): NotesState => ({ version: "1".repeat(40), device: "Desk", time: iso(50 * MIN), text: HERE, deleted: false, bytes: HERE.length, ...o });
const w = (o: NotesState = {}): NotesState => v({ version: "2".repeat(40), device: "Pocket", time: iso(40 * MIN), text: OTHER, bytes: OTHER.length, ...o });
export const VERSIONS = {
  both: { here: v({}), other: w(), bothAs: "next-steps (from Pocket).md" },
  deleted: { here: v({}), other: w({ text: null, deleted: true, bytes: 0 }) },
  again: { here: v({}), other: w(), bothAs: "next-steps (from Pocket).md", again: true },
  binary: { here: v({ text: null, bytes: 245_760 }), other: w({ text: null, bytes: 300_000 }), bothAs: "next-steps (from Pocket).md" },
};
/** Page code: `/api/notes*` is answered from window.__notes: `state`, `versions`, and per route `on[<route>]` = one
 *  answer or a list of them ({ status, body, state } — `state` replaces the state first); without one a call answers the
 *  state. `hold` keeps answers back until `release()`; `fail` = no connection. Every call is kept in `calls`. */
export const stage = (state: NotesState, o: { versions?: NotesState; on?: Record<string, any>; fail?: boolean } = {}) => `(()=>{const f=window.__realFetch||window.fetch;window.__realFetch=f;
  const N=window.__notes={state:${JSON.stringify(state)},versions:${JSON.stringify(o.versions ?? VERSIONS.both)},on:${JSON.stringify(o.on ?? {})},fail:${!!o.fail},calls:[],hold:false,waiting:[]};
  N.release=()=>{N.hold=false;for(const go of N.waiting.splice(0))go()};
  window.fetch=async(u,q)=>{const [path,query]=String(u).split('?');if(path!=='/api/notes'&&!path.startsWith('/api/notes/'))return f(u,q);
    const route=path.slice(11),post=!!(q&&q.method==='POST');N.calls.push({route,post,query:query||'',body:post?JSON.parse(q.body):null});
    if(N.fail)throw new TypeError('Failed to fetch');if(N.hold)await new Promise((go)=>N.waiting.push(go));
    let a=N.on[route];if(Array.isArray(a))a=a.shift();if(a&&a.state)N.state=a.state;
    const body=a&&a.body?a.body:route==='versions'?N.versions:N.state;
    return new Response(JSON.stringify(body),{status:(a&&a.status)||200,headers:{'content-type':'application/json'}})};return 1})()`;
export const unstage = `(()=>{if(window.__realFetch)window.fetch=window.__realFetch;delete window.__notes;return 1})()`;
