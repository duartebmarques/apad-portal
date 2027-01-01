// D141: the side panel (a drawer on a phone): what needs the person first, then what Claude does, then the projects, the
// latest first; a page for each project; the bar above the page and the small menus. app.js gives the state and does what is pressed;
// this file only draws:
//   apadPanel(app) → { draw(), foot(), lost(since, words), place(s), show(on), project(path), where(), again(w), isLost(), depth(), back() }
// Every text here comes from sessions, conversations and folders and may be anything: it reaches the page as text only.
// Nothing is made anew when nothing changed: a row keeps its element by its id, a text is set only where it differs, so
// the focus, a press under way and a screen reader's place stay.
"use strict";
window.apadPanel = (app) => {
  const $ = (id) => document.getElementById(id), MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const mk = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
  const button = (cls, ...kids) => { const b = mk("button", cls, ...kids); b.type = "button"; return b; };
  const drawn = (html) => { const t = document.createElement("template"); t.innerHTML = html; return t.content.firstChild; }; // our own signs, never a text from outside
  const GO = `<svg class="p-go" viewBox="0 0 20 16" aria-hidden="true"><path d="m13.5 3 5 5-5 5"/></svg>`, FOLD = GO.replace("m13.5 3 5 5-5 5", "m8.5 5.5 5 5 5-5"), DOTS = `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/></svg>`;
  const RING = `<svg class="p-ring" viewBox="0 0 26 26" aria-hidden="true"><circle class="bg" cx="13" cy="13" r="11"/><circle class="on" cx="13" cy="13" r="11" pathLength="100"/></svg>`;
  const narrow = matchMedia("(max-width: 720px)"), opener = $("panel-toggle");
  // ---- set only what differs ----
  const text = (e, t) => { if (e.textContent !== t) e.textContent = t; };
  const attr = (e, n, v) => { if (v === null || v === undefined) { if (e.hasAttribute(n)) e.removeAttribute(n); } else if (e.getAttribute(n) !== String(v)) e.setAttribute(n, v); };
  const cls = (e, v) => { if (e.className !== v) e.className = v; };
  const hide = (e, on) => { if (e.hidden !== on) e.hidden = on; };
  /** a name may break after _ and . as well as after - */
  const name = (e, t) => { if (e._name === t) return; e._name = t; const bits = t.split(/(?<=[_.])/); e.replaceChildren(...bits.flatMap((x, i) => (i ? [mk("wbr"), x] : [x]))); };
  /** `box` holds exactly these elements in this order; one that stands right is not touched */
  function order(box, els) {
    for (const e of [...box.children]) if (!els.includes(e)) e.remove();
    els.forEach((e, i) => { if (box.children[i] !== e) box.insertBefore(e, box.children[i] || null); });
  }

  // ---- times: "for 4 min" for what lasts, a clock or a day for what happened ----
  let lostSince = 0;
  const now = () => lostSince || app.now(); // what stands here while APAD does not answer is old: it does not count on
  const lasts = (t) => { const d = Math.max(0, now() - t); return `for ${d < HOUR ? `${Math.max(1, Math.floor(d / MIN))} min` : d < DAY ? `${Math.floor(d / HOUR)} h` : `${Math.floor(d / DAY)} day${d < 2 * DAY ? "" : "s"}`}`; };
  const dayOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  function stamp(t) {
    const days = Math.round((dayOf(now()) - dayOf(t)) / DAY), d = new Date(t);
    if (days <= 0) return app.clock(t);
    if (days < 6) return d.toLocaleDateString(undefined, { weekday: "short" });
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() === new Date(now()).getFullYear() ? {} : { year: "numeric" }) });
  }

  // ---- a session's place: under which heading, since when, what its second line says ----
  const HEAD = { asks: "Needs your answer", failed: "Stopped by an error", new: "New result", ready: "Ready to go on", held: "Paused", runs: "APAD is working", idle: "Open sessions" }; // what ended is history: below the projects, closed
  function placeOf(s) {
    const t = s.running ? s.turn : null, said = (t && t.text) || [];
    if (!s.running) { const end = Date.parse(s.endedAt || s.startedAt); return s.failed && (s.seenAt || 0) < end ? { is: "failed", at: end, says: ["Claude Code ended with an error. Open the session to see its last screen."] } : { is: "stopped", at: end }; }
    if (!t) return { is: "idle", at: Date.parse(s.startedAt) };
    if (t.s === "ask") { const from = t.since || t.at; return { is: "asks", at: from, lasts: true, says: [...(said.length ? said : ["The session has a question for you. Open it to read it."]), ...(t.cut ? ["Open the session to read all of it."] : [])] }; }
    if (t.s === "work") { return { is: "runs", at: t.from || t.at, lasts: true }; }
    if (t.what === "error" && t.until && !t.reset) return { is: "held", until: t.until, at: t.at, lasts: true, then: s.rc && s.rc.on ? "Then open the session and tell it to go on." : "It may then wait for a word from you." }; // with Remote Control Claude Code does not go on by itself; without it that is not known
    const at = Math.max(t.at, t.reset || 0);
    if (t.s === "done" && (s.seenAt || 0) < at) return t.what === "error" && t.reset ? { is: "ready", at, says: said.length ? said : ["The limit has reset. Open the session and tell it to go on."] } : t.what === "error" ? { is: "failed", at, says: said.length ? said : ["The work stopped because of an error. The session says which."] } : { is: "new", at, says: said.length ? said : null };
    if (t.s === "done" && t.beside) return { is: "runs", at, lasts: true, says: [t.beside === 1 ? "A background task is still running." : `${t.beside} background tasks are still running.`] }; // read, but not at rest: Claude may go on when they end
    return { is: "idle", at };
  }
  /** for the bar: what the open session asks, or that an error stopped it, seen or not; null = neither */
  const needs = (s) => { const { is } = placeOf({ ...s, seenAt: 0 }); return is === "asks" || is === "failed" ? { is, words: HEAD[is] } : null; };
  const SORT = { asks: (a, b) => a.at - b.at }; // who has waited longest stands first; elsewhere the newest

  const letters = (n) => { const w = String(n).split(/[-_.\s]+/).filter(Boolean); return (w.length > 1 ? [...w[0]][0] + [...w[1]][0] : [...(w[0] || n)].slice(0, 2).join("")).toUpperCase(); };
  const HUE = (c) => Math.round(160 + (c * 195) / 9); // the server's HUES (projectlook.ts)
  function tile(e, n, p) { cls(e, `p-tile${p ? "" : " grey"}`); text(e, letters(n)); const h = p ? String(HUE(p.colour || 0)) : ""; if (e.style.getPropertyValue("--h") !== h) e.style.setProperty("--h", h); }

  // ---- one entry: a bold first line, then its title and what it asks or does ----
  const entries = new Map(), rows = new Map(), groups = new Map(); let made = 0;
  function entry(s) {
    let l = entries.get(s.id); if (l) return l;
    const when = mk("span", "p-when"), first = mk("span", "p-name"), line = mk("span", "p-one", when, first), tx = mk("span", "p-tx", line), t = mk("span", "p-tile"), main = button("p-main", t, tx), dots = button("p-dots", drawn(DOTS));
    t.setAttribute("aria-hidden", "true"); dots.setAttribute("aria-haspopup", "menu"); dots.setAttribute("aria-expanded", "false");
    main.onclick = () => app.open(s.id); dots.onclick = () => menuAt(dots, `s ${s.id}`, () => app.acts(s.id, !!page), l);
    l = mk("li", "", main, dots, mk("div", "p-answer")); l.dataset.sid = s.id; l._p = { when, first, tx, t, main, dots }; // .p-answer: the place where the choices of a question can be offered later
    entries.set(s.id, l); return l;
  }
  /** One order in every list: the project's name, the title, what Claude says; `bare`: on the project's own page its name and tile are not
   *  repeated, the title stands first. A title may end after two lines; what Claude says never does */
  function drawEntry(s, at, bare) {
    const l = entry(s), p = l._p, proj = app.project(s), title = s.title || (proj ? "New session" : ""), on = app.current() === s.id, says = [...(at.says || []), ...(at.then ? [at.then] : [])];
    const rest = [...(!bare && title ? [{ t: title, cls: " two" }] : []), ...says.map((t) => ({ t, cls: "" }))];
    cls(l, `p-now ${at.is}${bare ? " bare" : ""}${on ? " on" : ""}${popped && popped.hold === l ? " hold" : ""}`); tile(p.t, s.name, proj); hide(p.t, !!bare);
    name(p.first, bare ? title || s.name : s.name); text(p.when, at.time);
    while (p.tx.children.length - 1 > rest.length) p.tx.lastChild.remove();
    while (p.tx.children.length - 1 < rest.length) p.tx.append(mk("span", "p-say"));
    rest.forEach(({ t, cls: c }, i) => { const e = p.tx.children[i + 1]; cls(e, `p-say${c}`); text(e, t); });
    const end = (t) => (/[.?!…]$/.test(t) ? t : `${t}.`), what = [title, ...says].filter(Boolean).map(end).join(" "); // spoken in the order the eye sees
    attr(p.main, "aria-current", on ? "true" : null); attr(p.main, "aria-label", `${what ? `${s.name}: ${what}` : end(s.name)} ${headOf(at)}, ${at.time}`);
    attr(p.dots, "aria-label", `More for ${s.name}${title ? `, ${title}` : ""}`);
    return l;
  }
  const headOf = (at) => (at.is === "held" ? `Paused until ${until(at.until)}` : HEAD[at.is] || "Ended");
  const until = (t) => app.clock(t, dayOf(t) > dayOf(now()) ? { weekday: "short" } : undefined);
  function group(key, head, kind, els, more) {
    let g = groups.get(key);
    if (!g) { const h = mk("h2"), ul = mk("ul"); h.id = `p-h-${++made}`; ul.setAttribute("aria-labelledby", h.id); g = mk("div", "p-g", h, ul); groups.set(key, g); }
    cls(g.children[0], kind); text(g.children[0], head); order(g.children[1], els);
    if (more && !g._more) { g._more = button("p-more"); g.append(g._more); } else if (!more && g._more) { g._more.remove(); g._more = null; }
    if (more) { text(g._more, more[0]); attr(g._more, "aria-expanded", more[1]); g._more.onclick = more[2]; }
    return g;
  }

  const folderOf = (p) => `in ${String(p.path).split(/[\\/]+/).filter(Boolean).at(-2) || p.path}`; // tells two of one name apart
  // ---- a project: its name, when it was used last, and only where something is wrong a second line ----
  function row(p, twin) {
    let l = rows.get(p.path);
    if (!l) {
      const t = mk("span", "p-tile"), n = mk("span", "nm"), sub = mk("small"), gone = mk("small"), r = mk("span", "p-r"), b = button("p-row", t, mk("span", "p-tx", n, sub), r, drawn(GO));
      t.setAttribute("aria-hidden", "true"); l = mk("li", "", b); l._p = { t, n, sub, gone, r, b }; b.onclick = () => project(p.path); rows.set(p.path, l);
    }
    const { t, n, sub, gone, r, b } = l._p, care = app.care(p), leave = app.away(p.path, p.away).says, where = twin ? folderOf(p) : "", when = p.last ? stamp(p.last) : "";
    tile(t, p.name, p); name(n, p.name); text(r, when); cls(sub, care ? "care" : ""); text(sub, care || where); hide(sub, !(care || where)); if (leave) { text(gone, leave); if (!gone.parentNode) n.parentNode.append(gone); } else gone.remove();
    attr(b, "aria-label", [p.name, where, care, leave, when && `last used ${when}`].filter(Boolean).join(", ")); attr(l, "data-project", p.name);
    return l;
  }
  const latest = (a, b) => (b.last || 0) - (a.last || 0) || a.name.localeCompare(b.name);

  // ---- the whole ----
  let finding = null, asked = null; const whole = new Set(), FOLDS = { idle: 6 }; // from how many on only three stand there; `whole`: the headings that show all
  const scroll = $("panel-scroll"), list = $("panel-list"), calm = $("panel-calm"), note = $("panel-lost");
  /** the entry in use has left: the one that took its place, else the one before; with its heading gone, the next list */
  function beside({ g, i, after, before }) {
    const own = g.isConnected ? g.querySelectorAll("li") : [], then = after.find((x) => x.isConnected), prior = before.find((x) => x.isConnected);
    const l = own.length ? own[Math.min(i, own.length - 1)] : then ? then.querySelector("li") : prior && prior.querySelector("li:last-child");
    return l && l.querySelector("button");
  }
  function draw() {
    const all = app.projects(), loaded = app.loaded(), at = page && all.find((p) => app.key(p.path) === app.key(page.path)); if (page && !at && loaded) { away(); app.trail(); } // its folder has gone
    const had = document.activeElement, mine = scroll.contains(had), li = mine && had.closest("li[data-sid]"), boxOf = (e) => e.closest(".p-g, #proj-past, #talks"), lists = li ? [...boxOf(li).parentNode.children] : [];
    const was = li && { g: boxOf(li), i: [...li.parentNode.children].indexOf(li), after: lists.slice(lists.indexOf(boxOf(li)) + 1), before: lists.slice(0, lists.indexOf(boxOf(li))).reverse() };
    const names = new Map(); for (const p of all) names.set(p.name.toLowerCase(), (names.get(p.name.toLowerCase()) || 0) + 1); const twin = (p) => names.get(p.name.toLowerCase()) > 1;
    const ses = app.sessions().map((s) => ({ s, at: placeOf(s) })); for (const x of ses) x.at.time = x.at.lasts ? lasts(x.at.at) : stamp(x.at.at);
    say(ses);
    for (const id of [...entries.keys()]) if (!ses.some((x) => x.s.id === id)) entries.delete(id);
    for (const path of [...rows.keys()]) if (!all.some((p) => p.path === path)) rows.delete(path);
    // the top: the way back on a project's page; the search takes the place of the name and of New project, and is offered from nine projects on
    if (finding !== null && all.length < 9 && !finding) finding = null;
    hide($("panel-up"), !page); hide($("panel-home"), !!page || finding !== null); hide($("panel-find"), !!page || finding === null); hide($("find-open"), all.length < 9); cls($("new-project"), loaded && !all.length ? "p-add none" : "p-add");
    hide(list, !!page); hide($("proj"), !page || page.past); hide($("talks"), !page || !page.past); hide($("proj-settings"), !page || page.past); if (panel.classList.contains("paged") !== !!page) panel.classList.toggle("paged", !!page); asksElsewhere(ses);
    const out = page ? (at ? drawProject(at, ses.filter((x) => app.project(x.s) && app.key(x.s.path) === app.key(at.path)), twin(at)) : []) : drawHome(all, loaded, ses, twin);
    if (page) text(calm, ""); hide(calm, !calm.textContent); order(list, page ? [] : out); order($("proj-now"), page ? out : []); for (const [k, g] of groups) if (!out.includes(g)) groups.delete(k);
    if (mine && document.activeElement !== had && had.isConnected) had.focus({ preventScroll: true }); // it moved under another heading
    if (mine && (!had.isConnected || !had.getClientRects().length) && document.activeElement !== had && !(asking && had.matches("#talks .p-more"))) { const next = was && beside(was); if (next) next.focus(); else first().focus({ preventScroll: true }); } // its entry is gone
    below(); foot();
  }
  /** the sessions under their headings: those of all projects, or (`bare`) of the one whose page this is */
  function headings(ses, bare) {
    const out = [];
    for (const is of Object.keys(HEAD)) {
      const mine = ses.filter((x) => x.at.is === is).sort((a, b) => (SORT[is] || ((c, d) => d.at - c.at))(a.at, b.at) || a.s.id.localeCompare(b.s.id)); if (!mine.length) continue;
      const put = (key, head, l, more) => out.push(group(key, head, is, l.map((x) => drawEntry(x.s, x.at, bare)), more)), fold = `${bare ? "one " : ""}${is}`;
      if (is === "held") for (const u of [...new Set(mine.map((x) => x.at.until))].sort((a, b) => a - b)) put(`held ${u}`, `Paused until ${until(u)}`, mine.filter((x) => x.at.until === u));
      else if (mine.length >= FOLDS[is]) { const on = whole.has(fold); put(is, HEAD[is], on ? mine : mine.filter((x, i) => i < 3 || x.s.id === app.current()), [on ? "Show fewer" : `Show all ${mine.length}`, on, () => { if (!whole.delete(fold)) whole.add(fold); draw(); }]); }
      else put(is, is === "new" && mine.length > 1 ? "New results" : HEAD[is], mine);
    }
    return out;
  }
  function drawHome(all, loaded, ses, twin) {
    const out = [], rowOf = (p) => row(p, twin(p));
    if (finding !== null) {
      const q = finding.toLowerCase().trim(), hits = all.filter((p) => p.name.toLowerCase().includes(q) || (!!q && !!p.git && (p.git.branch || "").toLowerCase().includes(q))).sort(latest);
      if (hits.length) out.push(group("find", q ? `${hits.length} ${hits.length === 1 ? "project" : "projects"} found` : "All projects", "", hits.map(rowOf)));
      text(calm, hits.length ? "" : `No project has “${finding.trim()}” in its name.`); cls(calm, "p-calm");
    } else {
      out.push(...headings(ses, false));
      if (all.length) out.push(group("projects", "Projects", "", [...all].sort(latest).map(rowOf))); // every one, also those with sessions above: who looks for a project looks here
      // sessions that ended: a project goes on best in a new session, these are for the rare time one is needed again
      const past = ses.filter((x) => x.at.is === "stopped").sort((a, b) => b.at.at - a.at.at || a.s.id.localeCompare(b.s.id)), on = whole.has("past");
      if (past.length) out.push(group("past", "History", "", on ? past.map((x) => drawEntry(x.s, x.at, false)) : [], [on ? "Hide past sessions" : past.length === 1 ? "Show 1 past session" : `Show ${past.length} past sessions`, on, () => { if (!whole.delete("past")) whole.add("past"); draw(); }]));
      text(calm, loaded && !all.length ? "No projects yet." : ""); cls(calm, "p-calm phone");
    }
    return out;
  }

  // ---- a project's page: its sessions, or where one was last; what is to do and done; its history, closed: opened, the newest of its
  // past sessions, and all on a page of their own. app.js asks the server for it (`work`, `talks`) and says what a press does ----
  const lines = new Map(), LISTED = 5, PAST = 3; let page = null, busy = "", asking = false; // `asking`: Show older was pressed, it gives the focus on itself; page: { path, past: the page of its past sessions is shown, history: they are open on its own page, tab, open: the to-do opened, top: how far its page was scrolled }
  /** what is pressed starts Claude: it says so until the session is there, and nothing else starts meanwhile */
  async function begin(key, run) { if (busy) return; busy = key; draw(); try { await run(); } finally { busy = ""; draw(); } }
  /** a line of a list: a past session, something done. `x`: { key, title, says: its day, name: the spoken one, run, starts } */
  function lineOf(x) {
    let l = lines.get(x.key); if (!l) { const n = mk("span", "nm"), r = mk("span", "p-r"), b = button("p-row", n, r, drawn(GO)); l = mk("li", "", b); l._p = { n, r, b }; lines.set(x.key, l); }
    const { n, r, b } = l._p; name(n, x.title); text(r, busy === x.key ? "Opening…" : x.says); attr(b, "aria-label", x.name); b.onclick = () => (x.starts ? begin(x.key, x.run) : x.run()); return l;
  }
  /** something to do: a press opens it in place, with what it is about and the one thing to do about it */
  function todo(x) {
    let l = lines.get(x.key); const on = page.open === x.key;
    if (!l) { const n = mk("span", "nm"), b = button("p-row", n, drawn(FOLD)), t = mk("p"), go = button("p-big"), how = mk("div", "p-how", t, go); how.id = `p-how-${++made}`; b.setAttribute("aria-controls", how.id); l = mk("li", "", b, how); l._p = { n, b, t, go, how }; lines.set(x.key, l); }
    const { n, b, t, go, how } = l._p; name(n, x.title); cls(l, on ? "open" : ""); attr(b, "aria-expanded", String(on)); hide(how, !on); text(t, x.says); cls(t, x.waits ? "need" : ""); text(go, busy === x.key ? "Opening…" : x.does); attr(go, "aria-label", busy === x.key ? null : `${x.does}: ${x.title}`);
    b.onclick = () => { page.open = on ? "" : x.key; draw(); if (!on) l.scrollIntoView({ block: "nearest" }); }; go.onclick = () => (x.starts ? begin(x.key, x.run) : x.run()); return l;
  }
  /** one of the two lists: the first five, then the way to all of the project's work */
  function listed(box, l, make, none, more, p) {
    if (!box._p) { const ul = mk("ul"), say = mk("p", "p-note"), all = button("p-more p-all", mk("span"), drawn(GO)); box.append(ul, say, all); box._p = { ul, say, all }; }
    const { ul, say, all } = box._p; order(ul, l.slice(0, LISTED).map(make)); text(say, none); hide(say, !none); hide(all, l.length <= LISTED && !more); text(all.firstChild, l.length > LISTED ? `Show all ${l.length}` : "See all work"); all.onclick = () => app.openWork(p.path);
  }
  /** a day in words, where the sentence has room for it */
  function dayWords(t) { const n = Math.round((dayOf(now()) - dayOf(t)) / DAY); return n <= 0 ? `today, ${app.clock(t)}` : n === 1 ? "yesterday" : n < 6 ? new Date(t).toLocaleDateString(undefined, { weekday: "long" }) : stamp(t); }
  function drawProject(p, ses, twin) {
    const w = app.work(p), T = app.talks(p), care = app.care(p), over = ses.filter((x) => x.at.is === "stopped"), own = ses.length > over.length, asks = ses.some((x) => x.at.is === "asks"),
      ended = own || !(T.known || T.failed) ? null : over.filter((x) => x.s.canResume).sort((a, b) => b.at.at - a.at.at)[0], talk = own ? null : T.list[0] || null, kept = !!ended && (!talk || ended.at.at > talk.at), // the last session: one that ended here and stands in APAD's own list, or a conversation
      top = kept ? { title: ended.s.title || "New session", at: ended.at.at } : talk, has = !own && (!!top || (!T.known && (p.conversations === null ? !!p.last : p.conversations > 0))), rest = top && !kept ? T.list.slice(1) : T.list, lead = $("proj-lead"), last = $("proj-last"), go = $("proj-continue"), fresh = $("proj-new");
    text($("proj-up").querySelector(".nm"), page.past ? p.name : "All projects"); tile($("proj").querySelector(".p-tile"), p.name, p); name($("proj-name"), p.name); text($("proj-where"), twin ? folderOf(p) : ""); hide($("proj-where"), !twin);
    { const e = $("proj-settings").querySelector("small"); text(e, care); hide(e, !care); }
    // where one was last; with a session of it in the list that stands there instead. A new session leads: an old one is read again as a whole, which costs far more
    const when = (top && top.at) || p.last; text(lead, has ? `Last session${when ? `, ${dayWords(when)}` : ""}` : p.last ? "There is no session to go on with. Start one and say what you want to do." : "No session yet. Start one and say what you want to make."); hide(lead, own);
    name(last, top ? top.title : "\u00a0"); hide(last, !has || (T.failed && !top)); // its place is kept until the name is there
    hide(go, !has); text(go, busy === "go on" ? "Opening…" : "Continue"); go.onclick = () => begin("go on", () => (kept ? app.resume(ended.s.id) : app.goOn(p, top ? top.id : null))); cls(fresh, `p-big${asks ? "" : " go"}`); /* its question comes first */ text(fresh, busy === "new" ? "Opening…" : "New session"); fresh.onclick = () => begin("new", () => app.startIn(p));
    { const e = $("proj-others"), t = app.others(p); text(e.firstChild, t); hide(e, !t); } // who works here without this APAD: said before another session starts; one's own stand above, each a press away
    { const e = $("proj-away"), mine = e.contains(document.activeElement); awayLine(e, app.away(p.path, p.away, "project")); if (mine && e.hidden) first().focus({ preventScroll: true }); }
    // to do and done, where the project keeps such notes
    const on = !!w && !!w.noted, tab = page.tab; hide($("proj-tabs"), !on); hide($("proj-todo"), !on || tab !== "todo"); hide($("proj-done"), !on || tab !== "done"); const wait = $("proj-wait"), says = !w ? "Reading what is to do here…" : w.failed ? "What is to do here could not be read. APAD tries again by itself." : ""; text(wait, says); cls(wait, `p-note${w ? "" : " late"}`); hide(wait, !says);
    if (on) {
      for (const [k, l] of [["todo", w.todo], ["done", w.done]]) { const b = $(`proj-tab-${k}`); text(b.querySelector("span"), String(l.length)); attr(b, "aria-selected", String(tab === k)); attr(b, "tabindex", tab === k ? "0" : "-1"); }
      if (page.open && !w.todo.slice(0, LISTED).some((x) => x.key === page.open)) page.open = "";
      listed($("proj-todo"), w.todo, todo, w.todo.length ? "" : w.unread ? "Not everything that is noted here could be read." : "Nothing is noted here.", w.more, p); listed($("proj-done"), w.done.map((x) => { const says = !x.at ? "" : x.day && dayOf(x.at) >= dayOf(now()) ? "today" : stamp(x.at); return { ...x, says: says === "today" ? "Today" : says, name: `${x.title}, done${says && ` ${says}`}. ${x.leads}` }; }), lineOf, w.done.length ? "" : "Nothing is finished yet.", w.more, p);
    }
    // its history: what ended in APAD's own list, with its last screen and its dots, and the conversations Claude Code keeps, the newest first
    const row1 = (c) => lineOf({ key: `talk ${c.id}`, title: c.title, says: stamp(c.at), name: `${c.title}, ${stamp(c.at)}. Go on with this session`, starts: true, run: () => app.goOn(p, c.id) }), past = $("proj-past"), left = !T.next ? rest.length : p.conversations === null ? null : Math.max(rest.length, p.conversations - T.shown - (talk && !kept ? 1 : 0)), n = left === null ? null : left + over.length, open = page.history, unfold = $("proj-past-more");
    const all = [...over.map((x) => ({ at: x.at.at, li: () => drawEntry(x.s, x.at, true) })), ...rest.map((c) => ({ at: c.at, li: () => row1(c) }))].sort((a, b) => b.at - a.at);
    hide(past, !all.length); text($("proj-past-h").querySelector("span"), n === null ? "" : String(n)); hide($("proj-all"), !open || (all.length <= PAST && !T.next)); $("proj-all").onclick = () => pastPage(true);
    text(unfold, `${open ? "Hide" : "Show"} past session${n === 1 ? "" : "s"}`); attr(unfold, "aria-expanded", String(open)); unfold.onclick = () => { page.history = !open; draw(); };
    const box = $("talks"), more = box.querySelector(".p-more") || button("p-more"), note = box.querySelector(".p-note"), say = T.failed ? "The past sessions could not be read. APAD tries again by itself." : ""; if (!more.isConnected) note.before(more);
    order(past.querySelector("ul"), page.past || !open ? [] : all.slice(0, PAST).map((x) => x.li())); order(box.querySelector("ul"), page.past ? all.map((x) => x.li()) : []); text($("proj-past-say"), say); hide($("proj-past-say"), !say); text(note, say); hide(note, !say);
    hide(more, !T.next); text(more, "Show older"); more.onclick = async () => { const had = new Set(box.querySelectorAll("li")); asking = true; try { await app.older(); } finally { asking = false; } if (page && page.past) { const l = box.querySelectorAll("li"); if (document.activeElement === document.body || document.activeElement === more) { const to = [...l].find((e) => !had.has(e)) || (more.hidden && l[l.length - 1]); if (to) to.querySelector("button").focus({ preventScroll: true }); } } };
    for (const [k, l] of lines) if (!l.isConnected) lines.delete(k);
    return page.past ? [] : headings(ses, true);
  }
  for (const k of ["todo", "done"]) $(`proj-tab-${k}`).onclick = () => { page.tab = k; draw(); };
  $("proj-tabs").addEventListener("keydown", (e) => { const to = { ArrowRight: 1, ArrowLeft: 1, Home: 0, End: 2 }[e.key]; if (to === undefined || lostSince) return; e.preventDefault(); page.tab = to === 0 ? "todo" : to === 2 ? "done" : page.tab === "todo" ? "done" : "todo"; draw(); $(`proj-tab-${page.tab}`).focus(); });
  $("proj-settings").onclick = $("proj-others").onclick = () => app.settings(page.path);
  /** D146: nobody answers, and the press that ends it: on a project's page and under the bar, in the same words. `x`: { says, no: why the press failed, busy, run } */
  function awayLine(box, x) {
    const [p, no] = box.querySelectorAll("p"), b = box.querySelector("button"); text(p, x.says); if (no) { text(no, x.no); hide(no, !x.no); }
    attr(b, "aria-disabled", x.busy || lostSince ? "true" : null); b.onclick = () => { if (!b.getAttribute("aria-disabled")) x.run(); }; hide(box, !x.says);
  }
  /** who asks elsewhere, above the page: one session is a press away, several are in the list */
  function asksElsewhere(ses) {
    const l = page && !lostSince ? ses.filter((x) => x.at.is === "asks" && !(app.project(x.s) && app.key(x.s.path) === app.key(page.path))) : [], n = [...new Set(l.map((x) => x.s.name))], b = $("proj-asks"); hide(b, !l.length); if (!l.length) return;
    name(b.querySelector(".nm"), n.length > 1 ? `${n.length} projects need your answer` : `${n[0]} needs your answer`); b.onclick = () => { if (l.length === 1) app.open(l[0].s.id); else home(); };
  }
  /** the first thing that can be pressed, wherever one is in the panel */
  const first = () => [...panel.querySelectorAll("button")].find((b) => b.getClientRects().length) || opener;
  /** a project's page; on a phone the drawer opens with it */
  function project(path) {
    shut(false); if (!page) scrolled = scroll.scrollTop; finding = null; page = { path, past: false, history: false, tab: "todo", open: "", top: 0 }; app.enter(path); draw(); scroll.scrollTop = 0; if (narrow.matches) show(true); $("proj-up").focus({ preventScroll: true }); below();
  }
  let scrolled = 0; const away = () => { page = null; app.enter(null); };
  /** back to the list, to where one was in it */
  function home(focus = true) {
    if (!page) return; shut(false); const path = page.path; away(); draw(); scroll.scrollTop = scrolled; below(); app.trail(); if (!focus) return;
    const l = rows.get(path), s = app.sessions().find((x) => app.project(x) && app.key(x.path) === app.key(path)), e = l && l.isConnected ? l : s && entries.get(s.id); (e && e.isConnected ? e.querySelector("button") : first()).focus({ preventScroll: true });
  }
  function pastPage(on) { shut(false); if (on) { page.top = scroll.scrollTop; page.history = true; } page.past = on; draw(); scroll.scrollTop = on ? 0 : page.top; below(); app.trail(); (on ? $("proj-up") : $("proj-all").hidden ? first() : $("proj-all")).focus({ preventScroll: true }); }
  const up = () => { if (page.past) pastPage(false); else home(); };
  $("proj-up").onclick = up;
  /** a new question is read out once, and nothing else */
  function say(ses) {
    const asks = ses.filter((x) => x.at.is === "asks"), ids = new Map(asks.map((x) => [x.s.id, x.at.at])), fresh = asked && asks.filter((x) => asked.get(x.s.id) !== x.at.at && x.s.id !== app.current()); asked = ids;
    if (fresh && fresh.length) { const n = [...new Set(fresh.map((x) => x.s.name))], e = $("panel-live"), t = `${n.length > 2 ? `${n.length} projects` : n.join(" and ")} ${n.length > 1 ? "need" : "needs"} your answer`; e.textContent = ""; e.textContent = t; }
  }
  // the lower edge fades only while there is more below
  function below() { const e = scroll, more = e.scrollHeight - e.clientHeight - e.scrollTop > 2; if (e.classList.contains("more-below") !== more) e.classList.toggle("more-below", more); const up = e.scrollTop > 2; if (e.classList.contains("more-above") !== up) e.classList.toggle("more-above", up); }
  scroll.addEventListener("scroll", below, { passive: true }); if (window.ResizeObserver) new ResizeObserver(below).observe(scroll);

  // ---- the foot: the tightest limit in words; near its end a card says it, above the row ----
  const use = $("u-all"), card = $("panel-limit"), menu = $("apad-menu"); use.append(drawn(RING)); card.append(drawn(RING));
  const ring = (box, pct) => { const r = box.querySelector(".p-ring"), on = r.lastChild; r.classList.toggle("none", pct === null); attr(on, "stroke-dasharray", pct === null || pct >= 100 ? null : `${Math.max(0, Math.round(pct))} 100`); };
  function foot() {
    const { main, sub, pct, near } = app.usage(), more = lostSince ? "" : app.news(); // no `main`: nothing to say yet; not connected: nothing to look at now
    hide(card, !near); hide(use, near || !main); const box = near ? card : use; text(box.querySelector("b"), main); text(box.querySelector("small"), sub); hide(box.querySelector("small"), !sub); ring(box, pct);
    attr(box, "aria-label", `Usage: ${main}${sub ? `. ${sub}` : ""}`); const small = menu.querySelector("small"); text(small, more); hide(small, !more); $("panel-foot").classList.toggle("two", !!more); bar();
  }
  use.onclick = card.onclick = () => app.openUsage(); menu.onclick = () => { app.askMenu(); menuAt(menu, "apad", app.menu, menu); };

  // ---- the small menus: what can be done with an entry, APAD's own, the open session's. `get` gives what stands in it:
  // { label, items: [{ label, sub, tone, last, end, wait, run, form }] }, or null when there is nothing left to do it with.
  // `wait`: the item stays and says "Opening…" until it is done; `form`: another step in the same place; `id`: what it is, where its label can change.
  // A menu is of what it was opened for (`of`): it stands still, and closes when something it offers does not fit any more ----
  const box = $("p-menu"), under = $("p-menu-under"), panel = $("panel"); let popped = null; // { opener, key, get, hold, at, of, label, items, form }
  function menuAt(opener, key, get, hold) {
    if (popped && popped.key === key) { shut(); return; } shut(false); const m = get(); if (!m) return;
    popped = { opener, key, get, hold, at: hold.getBoundingClientRect(), of: m.of, label: m.label, items: m.items, form: null }; attr(opener, "aria-expanded", "true"); if (panel.contains(opener)) { panel.classList.add("behind"); hold.classList.add("hold"); }
    hide(under, false); hide(box, false); menuDraw(); (box.querySelector("button") || box).focus({ preventScroll: true }); app.trail();
  }
  /** `back`: the focus returns to what opened it, or, where that is gone, to the first button of the panel */
  function shut(back = true) {
    if (!popped) return; const { opener, hold } = popped, mine = box.contains(document.activeElement); popped = null; hide(box, true); hide(under, true); box.replaceChildren(); panel.classList.remove("behind"); hold.classList.remove("hold"); attr(opener, "aria-expanded", "false");
    if (back && mine) (opener.isConnected && !opener.hidden ? opener : first()).focus({ preventScroll: true }); app.trail();
  }
  function menuDraw() {
    const m = popped; cls(box, m.items.some((x) => x.sub !== undefined) && !popped.form ? "big" : ""); attr(box, "role", popped.form ? "dialog" : "menu"); attr(box, "aria-label", m.label);
    if (popped.form) box.replaceChildren(popped.form.box);
    else box.replaceChildren(...m.items.map((x) => {
      const b = button([x.last ? "last" : "", x.end ? "end" : ""].filter(Boolean).join(" "), mk("span", "", x.label), ...(x.sub === undefined ? [] : [mk("small", x.tone || "", x.sub)])); b.setAttribute("role", "menuitem");
      b.onclick = async () => {
        if (b.getAttribute("aria-disabled")) return; if (x.form) { step(x.form); return; } if (!x.wait) { shut(); x.run(); return; }
        const mine = popped; for (const e of box.children) e.setAttribute("aria-disabled", "true"); b.firstChild.textContent = "Opening…"; await x.run(); if (popped === mine) shut();
      };
      return b;
    }));
    menuPlace();
  }
  const words = (f) => JSON.stringify([f.who, f.text]);
  /** the menu's place is taken by a question or a field: { key, title, who, text, value, no, yes, end, run(value) } */
  function step(f) {
    const no = button("p-btn", f.no), yes = button(`p-btn ${f.end ? "stop" : "go"}`, f.yes), form = mk("form", "p-ask"), title = mk(f.value === undefined ? "b" : "label", "", f.title), kids = [title]; let field = null;
    if (f.who) kids.push(mk("div", "p-of", ...f.who.filter(Boolean).map((t) => mk("span", "", t))));
    if (f.text) kids.push(mk("p", "", f.text));
    if (f.value !== undefined) { field = mk("textarea"); field.id = "p-name"; field.rows = 1; field.maxLength = 80; field.value = f.value; title.htmlFor = field.id; kids.push(field); field.addEventListener("input", () => { if (!CSS.supports("field-sizing", "content")) grow(field); menuPlace(); }); }
    form.append(...kids, mk("div", "p-pair", no, yes)); yes.type = "submit"; no.onclick = () => shut();
    form.onsubmit = (e) => { e.preventDefault(); const v = field && field.value.replace(/\s+/g, " ").trim(); shut(); f.run(v); };
    if (field) field.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
    popped.form = { key: f.key, words: words(f), box: form }; menuDraw(); if (field) { if (!CSS.supports("field-sizing", "content")) grow(field); field.focus({ preventScroll: true }); field.setSelectionRange(field.value.length, field.value.length); menuPlace(); } else no.focus({ preventScroll: true });
  }
  const grow = (e) => { e.style.height = "0"; e.style.height = `${e.scrollHeight}px`; };
  /** below what opened it, above it where there is no room; sideways by the panel's own place, also while it still slides in.
   *  By where that stood when the menu opened: a push may move the entry, never the menu */
  function menuPlace() {
    const inPanel = panel.contains(popped.opener), o = popped.at, p = { left: panel.offsetLeft, right: panel.offsetLeft + panel.offsetWidth }, h = box.offsetHeight, y = o.bottom + 4, foot = popped.opener === menu;
    const left = foot ? p.left + 8 : (inPanel ? p.right - 16 : o.right) - box.offsetWidth, top = y + h > innerHeight - 8 ? Math.max(8, o.top - h - 4) : y;
    if (box.style.left !== `${left}px`) box.style.left = `${left}px`; if (box.style.top !== `${top}px`) box.style.top = `${top}px`;
  }
  /** after a push: an entry that is gone or stands in another place, something offered here that cannot be done any more, or a question
   *  whose words no longer hold, closes it. A name being typed stays. What is new waits for the next time; the second lines follow, but
   *  only where that moves nothing */
  function menuStill() {
    if (!popped) return; const m = popped.get(), is = (x) => x.id || x.label, now1 = m && new Map(m.items.map((x) => [is(x), x]));
    const { form, hold } = popped, f = form && m && (m.items.find((x) => x.form && x.form.key === form.key) || {}).form, typing = !!form && !!form.box.querySelector("textarea");
    if (!m || !popped.opener.isConnected || m.of !== popped.of || (form ? !f || words(f) !== form.words : popped.items.some((x) => !now1.has(is(x))))) { shut(); return; }
    if (!typing && hold.dataset.sid && Math.abs(hold.getBoundingClientRect().top - popped.at.top) > 2) { const inside = box.contains(document.activeElement); shut(); if (inside) hold.scrollIntoView({ block: "nearest" }); return; }
    if (!popped.form) popped.items.forEach((x, i) => {
      const e = box.children[i].querySelector("small"), to = now1.get(is(x)); if (to.label !== x.label) return; // it does what it says
      if (e && to.sub !== undefined && e.textContent !== to.sub) { const was = e.textContent, tall = box.scrollHeight; text(e, to.sub); if (box.scrollHeight !== tall) { text(e, was); return; } }
      if (e) cls(e, to.tone || ""); x.run = to.run;
    });
  }
  under.onclick = () => shut(); addEventListener("resize", () => { if (popped) { popped.at = popped.hold.getBoundingClientRect(); menuPlace(); } });
  box.addEventListener("keydown", (e) => {
    if (!popped) return; // the field has taken it
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); shut(); return; } if (popped.form) { if (e.key === "Tab") { const l = [...box.querySelectorAll("textarea, button")], i = l.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1); e.preventDefault(); l.at(i % l.length).focus(); } return; }
    if (e.key === "Tab") { e.preventDefault(); shut(); return; }
    const l = [...box.children], i = l.indexOf(document.activeElement), k = { ArrowDown: i + 1, ArrowUp: i - 1 + l.length, Home: 0, End: l.length - 1 }[e.key]; if (k !== undefined) { e.preventDefault(); l[k % l.length].focus(); }
  });

  // ---- the bar above the page: the open session's project, below it its title or what needs a word; on a phone also how many
  // sessions ask and a limit near its end, as the panel is out of sight there ----
  const who = $("bar-who"), line = $("bar-say"), more = $("bar-more"), count = $("bar-asks"); let lostSays = "";
  const left = $("away-here"); new ResizeObserver(() => document.body.style.setProperty("--away-h", `${left.offsetHeight}px`)).observe(left);
  function bar() {
    menuStill();
    const p = app.page(), asks = app.sessions().filter((s) => s.id !== app.current() && placeOf(s).is === "asks"), n = lostSince ? 0 : asks.length, u = narrow.matches && !lostSince ? app.usage() : {}, warn = p && !lostSince ? p.warn : [], state = !lostSince && !u.near && p ? p.state : null, says = lostSince ? lostSays : u.near ? (p ? u.main : u.sub) : state ? state.words : warn[0] || (p ? p.title : "");
    text(count, String(n)); hide(count, !n); attr(opener, "aria-label", `Open the side panel${n ? `; ${n === 1 ? `${asks[0].name} needs` : `${n} sessions need`} your answer` : ""}`);
    hide(who, !p && !u.near); hide(more, !p); text(who.querySelector(".b-one"), p ? p.name : u.main || ""); text(line, says); cls(line, lostSince ? "" : u.near ? "near" : state ? (state.is === "asks" ? "warn" : "bad") : warn.length ? "warn" : ""); hide(who.querySelector(".p-go"), !!p && !p.project);
    const off = !!lostSince || (!!p && !p.project); attr(who, "aria-disabled", off ? "true" : null); attr(who, "aria-label", p ? `${p.project ? `Open the project ${p.name}. ` : `${p.name}. `}${p.title ? `This session: ${p.title}` : ""}${says && says !== p.title ? `. ${says}` : ""}` : `Usage: ${u.main}. ${u.sub}`);
    const rest = warn.length > (u.near || state || !warn.length ? 0 : 1); more.classList.toggle("mark", rest); attr(more, "aria-label", `More about this session${rest ? "; something there needs a look" : ""}`); for (const b of [more, $("attach")]) attr(b, "aria-disabled", lostSince ? "true" : null);
    const a = p && p.away, mine = left.contains(document.activeElement); awayLine(left, a || { says: "", no: "" }); if (document.body.classList.contains("away-line") !== !left.hidden) document.body.classList.toggle("away-line", !left.hidden);
    if (mine && left.hidden) more.focus({ preventScroll: true }); // the press is done: where "I'm away" is
  }
  who.onclick = () => { if (who.getAttribute("aria-disabled")) return; if (app.page()) app.openPage(); else app.openUsage(); };
  more.append(drawn(DOTS)); more.onclick = () => { if (!lostSince) menuAt(more, "page", app.pageMenu, more); };

  // ---- not connected: what stands here is old, nothing here can be pressed (the focus stays where it is) ----
  function lost(since, words = []) {
    lostSays = words[0] || ""; if (since) shut(); if (!!since !== !!lostSince) {
      if (since && $("notice").contains(document.activeElement)) menu.focus({ preventScroll: true }); // APAD's own notice goes meanwhile: nothing can be done about it now
      panel.classList.toggle("lost", !!since); lostSince = since; for (const b of [...panel.querySelectorAll("button, input"), ...$("keys").querySelectorAll("button:not([data-k=hide], [data-k=select])")]) attr(b, "aria-disabled", since ? "true" : null); draw();
    }
    hide(note, !since); if (since) { const l = words.map((t, i) => [i ? "p" : "b", t]); if (note.textContent !== words.join("")) note.replaceChildren(...l.map(([tag, t]) => mk(tag, "", t))); }
    below(); // the note takes room: there can be more below now
  }
  for (const ev of ["click", "beforeinput"]) panel.addEventListener(ev, (e) => { if (lostSince) { e.preventDefault(); e.stopPropagation(); } }, true);

  // ---- the search ----
  function find(on) { finding = on ? "" : null; $("find").value = ""; draw(); if (on) $("find").focus(); else if (!$("find-open").hidden) $("find-open").focus(); }
  $("find-open").onclick = () => find(true); $("find-shut").onclick = () => find(false); $("find").addEventListener("input", () => { finding = $("find").value; draw(); scroll.scrollTop = 0; });
  $("new-project").onclick = () => app.newProject();

  // ---- a phone: the panel is a drawer over the page, which cannot be reached meanwhile ----
  const behind = ["bar", "away-here", "main", "keys"].map($);
  const open = () => document.body.classList.contains("panel-open");
  narrow.addEventListener("change", () => bar());
  const settle = () => {
    if (page) app.enter(narrow.matches && !open() ? null : page.path); // out of sight nothing is asked for it
    const over = narrow.matches && open(); for (const e of behind) if (e.inert !== over) e.inert = over; attr(opener, "aria-expanded", String(open())); app.trail();
  };
  function show(on, focus = false) { shut(false); if (open() !== on) document.body.classList.toggle("panel-open", on); settle(); if (focus && narrow.matches) (on ? first() : opener).focus({ preventScroll: true }); }
  opener.onclick = () => { if (!open()) home(false); show(!open(), true); }; // the button leads to the list: what needs the person first
  $("panel-shut").onclick = () => show(false, true); narrow.addEventListener("change", settle);
  new MutationObserver(settle).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  // Escape acts only while the focus is in here: in the terminal it is Claude's
  panel.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; if (page) { e.preventDefault(); if (!lostSince) up(); } else if (finding !== null) { e.preventDefault(); if (!lostSince) find(false); } else if (narrow.matches && open()) { e.preventDefault(); show(false, true); } });

  // the browser's Back on a phone: what lies over the page here, and the way out of the uppermost (app.js keeps the one trail)
  const depth = () => (narrow.matches ? (open() ? 1 + Number(!!page) + Number(!!page && page.past) : 0) + Number(!!popped) : 0), back = () => { if (popped) shut(); else if (page) up(); else show(false, true); };
  /** on a phone: where one is in the panel, and back there once the page that lay over it is there again */
  const where = () => (narrow.matches && open() && page ? { path: page.path, past: page.past } : null), again = (w) => { if (!narrow.matches || !app.projects().some((p) => p.path === w.path)) return; project(w.path); if (w.past) pastPage(true); };

  /** who else works in a project has changed: a word of its page, or of the bar */
  const others = () => { if (page) draw(); else bar(); };

  return { draw, foot, bar, others, lost, place: placeOf, needs, show, project, where, again, isLost: () => !!lostSince, depth, back };
};
