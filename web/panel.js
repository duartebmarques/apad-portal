// D141: the side panel (a drawer on a phone): what needs the person first, then what Claude does, then the projects, the
// latest first; the bar above the page and the small menus. app.js gives the state and does what is pressed; this file only draws:
//   apadPanel(app) → { draw(), foot(), lost(since, words), place(s), show(on), isLost(), depth(), back() }
// Every text here comes from sessions, conversations and folders and may be anything: it reaches the page as text only.
// Nothing is made anew when nothing changed: a row keeps its element by its id, a text is set only where it differs, so
// the focus, a press under way and a screen reader's place stay.
"use strict";
window.apadPanel = (app) => {
  const $ = (id) => document.getElementById(id), MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const mk = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
  const button = (cls, ...kids) => { const b = mk("button", cls, ...kids); b.type = "button"; return b; };
  const drawn = (html) => { const t = document.createElement("template"); t.innerHTML = html; return t.content.firstChild; }; // our own signs, never a text from outside
  const GO = `<svg class="p-go" viewBox="0 0 20 16" aria-hidden="true"><path d="m13.5 3 5 5-5 5"/></svg>`, DOTS = `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/></svg>`;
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
  const HEAD = { asks: "Needs your answer", failed: "Stopped by an error", new: "New result", ready: "Ready to go on", held: "Paused", runs: "Claude is working", idle: "Open sessions" }; // what ended is history: below the projects, closed
  function placeOf(s) {
    const t = s.running ? s.turn : null, said = (t && t.text) || [];
    if (!s.running) { const end = Date.parse(s.endedAt || s.startedAt); return s.failed && (s.seenAt || 0) < end ? { is: "failed", at: end, says: ["Claude Code ended with an error. Open the session to see its last screen."] } : { is: "stopped", at: end }; }
    if (!t) return { is: "idle", at: Date.parse(s.startedAt) };
    if (t.s === "ask") { const from = t.since || t.at; return { is: "asks", at: from, lasts: true, says: [...(said.length ? said : ["Claude has a question for you. Open the session to read it."]), ...(t.cut ? ["Open the session to read all of it."] : [])] }; }
    if (t.s === "work") { return { is: "runs", at: t.from || t.at, lasts: true }; }
    if (t.what === "error" && t.until && !t.reset) return { is: "held", until: t.until, at: t.at, lasts: true, then: s.rc && s.rc.on ? "Then open it and tell Claude to go on." : "It may then wait for a word from you." }; // with Remote Control Claude Code does not go on by itself; without it that is not known
    const at = Math.max(t.at, t.reset || 0);
    if (t.s === "done" && (s.seenAt || 0) < at) return t.what === "error" && t.reset ? { is: "ready", at, says: said.length ? said : ["The limit has reset. Open the session and tell Claude to go on."] } : t.what === "error" ? { is: "failed", at, says: said.length ? said : ["Claude stopped because of an error. The session says which."] } : { is: "new", at, says: said.length ? said : null };
    if (t.s === "done" && t.beside) return { is: "runs", at, lasts: true, says: [t.beside === 1 ? "A background task is still running." : `${t.beside} background tasks are still running.`] }; // read, but not at rest: Claude may go on when they end
    return { is: "idle", at };
  }
  /** for the bar: what the open session asks, or that an error stopped it, seen or not; null = neither */
  const needs = (s) => { const { is } = placeOf({ ...s, seenAt: 0 }); return is === "asks" || is === "failed" ? { is, words: HEAD[is] } : null; };
  const SORT = { asks: (a, b) => a.at - b.at }; // who has waited longest stands first; elsewhere the newest

  const letters = (n) => { const w = String(n).split(/[-_.\s]+/).filter(Boolean); return (w.length > 1 ? [...w[0]][0] + [...w[1]][0] : [...(w[0] || n)].slice(0, 2).join("")).toUpperCase(); };
  const HUE = (c) => Math.round(160 + (c * 195) / 9); // the server's HUES (projectlook.ts)
  function tile(e, n, p) { cls(e, `p-tile${p ? "" : " grey"}`); text(e, letters(n)); const h = p ? String(HUE(p.colour || 0)) : ""; if (e.style.getPropertyValue("--h") !== h) e.style.setProperty("--h", h); }

  // ---- one entry: a bold first line that tells it apart, then what it asks or does ----
  const entries = new Map(), rows = new Map(), groups = new Map(); let made = 0;
  function entry(s) {
    let l = entries.get(s.id); if (l) return l;
    const when = mk("span", "p-when"), first = mk("span", "p-name"), line = mk("span", "p-one", when, first), tx = mk("span", "p-tx", line), t = mk("span", "p-tile"), main = button("p-main", t, tx), dots = button("p-dots", drawn(DOTS));
    t.setAttribute("aria-hidden", "true"); dots.setAttribute("aria-haspopup", "menu"); dots.setAttribute("aria-expanded", "false");
    main.onclick = () => app.open(s.id); dots.onclick = () => menuAt(dots, `s ${s.id}`, () => app.acts(s.id), l);
    l = mk("li", "", main, dots, mk("div", "p-answer")); l.dataset.sid = s.id; l._p = { when, first, line, tx, t, main, dots }; // .p-answer: the place where the choices of a question can be offered later
    entries.set(s.id, l); return l;
  }
  function drawEntry(s, at, many) {
    const l = entry(s), p = l._p, proj = app.project(s), title = s.title || (proj ? "New session" : ""), own = many || !proj, on = app.current() === s.id;
    // the first line is the project's name; where that does not tell it apart (several of one project, none in the list) its title, and for a
    // session that asks what it asks. A title may end after two lines; what Claude says never does
    const says = at.says || [], asked1 = own && (at.is === "asks" || !title) ? says[0] : "", lead = own ? asked1 || title || s.name : s.name;
    const named = !at.says || at.is === "runs", rest = [...(!own && named && title ? [{ t: title, cls: " two" }] : []), ...says.slice(asked1 ? 1 : 0).map((t) => ({ t, cls: "" })), ...(at.then ? [{ t: at.then, cls: "" }] : []), ...(own && lead !== s.name ? [{ t: s.name, cls: " of" }] : [])];
    cls(l, `p-now ${at.is}${on ? " on" : ""}${popped && popped.hold === l ? " hold" : ""}`); tile(p.t, s.name, proj);
    cls(p.line, `p-one${own && !asked1 ? " two" : ""}`); cls(p.first, own ? "p-lead" : "p-name"); name(p.first, lead); text(p.when, at.time);
    while (p.tx.children.length - 1 > rest.length) p.tx.lastChild.remove();
    while (p.tx.children.length - 1 < rest.length) p.tx.append(mk("span", "p-say"));
    rest.forEach(({ t, cls: c }, i) => { const e = p.tx.children[i + 1]; cls(e, `p-say${c}`); if (c === " of") name(e, t); else { e._name = undefined; text(e, t); } });
    attr(p.main, "aria-current", on ? "true" : null); const what = [...(!named && !(own && title) ? [] : [title]), ...says, at.then].filter(Boolean).join(" "); attr(p.main, "aria-label", `${s.name}${what ? `: ${what}` : ""}${/[.?!…]$/.test(what) ? "" : "."} ${headOf(at)}, ${at.time}`);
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

  // ---- a project: its name, when it was used last, and only where something is wrong a second line ----
  function row(p, twin) {
    let l = rows.get(p.path);
    if (!l) {
      const t = mk("span", "p-tile"), n = mk("span", "nm"), sub = mk("small"), r = mk("span", "p-r"), b = button("p-row", t, mk("span", "p-tx", n, sub), r, drawn(GO));
      t.setAttribute("aria-hidden", "true"); l = mk("li", "", b); l._p = { t, n, sub, r, b }; b.onclick = () => app.openProject(p.path); rows.set(p.path, l);
    }
    const { t, n, sub, r, b } = l._p, care = app.care(p), parts = String(p.path).split(/[\\/]+/).filter(Boolean), where = twin ? `in ${parts.at(-2) || p.path}` : "", when = p.last ? stamp(p.last) : "";
    tile(t, p.name, p); name(n, p.name); text(r, when); cls(sub, care ? "care" : ""); text(sub, care || where); hide(sub, !(care || where));
    attr(b, "aria-label", [p.name, where, care, when && `last used ${when}`].filter(Boolean).join(", ")); attr(l, "data-project", p.name);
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
    const had = document.activeElement, mine = scroll.contains(had), li = mine && had.closest("li[data-sid]"), lists = [...list.children];
    const was = li && { g: li.closest(".p-g"), i: [...li.parentNode.children].indexOf(li), after: lists.slice(lists.indexOf(li.closest(".p-g")) + 1), before: lists.slice(0, lists.indexOf(li.closest(".p-g"))).reverse() };
    const all = app.projects(), loaded = app.loaded(), names = new Map(); for (const p of all) names.set(p.name.toLowerCase(), (names.get(p.name.toLowerCase()) || 0) + 1);
    const rowOf = (p) => row(p, names.get(p.name.toLowerCase()) > 1), ses = app.sessions().map((s) => ({ s, at: placeOf(s) })), out = [];
    for (const x of ses) x.at.time = x.at.lasts ? lasts(x.at.at) : stamp(x.at.at);
    say(ses);
    for (const id of [...entries.keys()]) if (!ses.some((x) => x.s.id === id)) entries.delete(id);
    for (const path of [...rows.keys()]) if (!all.some((p) => p.path === path)) rows.delete(path);
    // the top: the search takes the place of the name and of New project; it is offered from nine projects on
    if (finding !== null && all.length < 9 && !finding) finding = null;
    hide($("panel-home"), finding !== null); hide($("panel-find"), finding === null); hide($("find-open"), all.length < 9); cls($("new-project"), loaded && !all.length ? "p-add none" : "p-add");
    if (finding !== null) {
      const q = finding.toLowerCase().trim(), hits = all.filter((p) => p.name.toLowerCase().includes(q) || (!!q && !!p.git && (p.git.branch || "").toLowerCase().includes(q))).sort(latest);
      if (hits.length) out.push(group("find", q ? `${hits.length} ${hits.length === 1 ? "project" : "projects"} found` : "All projects", "", hits.map(rowOf)));
      text(calm, hits.length ? "" : `No project has “${finding.trim()}” in its name.`); cls(calm, "p-calm");
    } else {
      for (const is of Object.keys(HEAD)) {
        const mine = ses.filter((x) => x.at.is === is).sort((a, b) => (SORT[is] || ((c, d) => d.at - c.at))(a.at, b.at) || a.s.id.localeCompare(b.s.id)); if (!mine.length) continue;
        const put = (key, head, l, more) => out.push(group(key, head, is, l.map((x) => drawEntry(x.s, x.at, ses.filter((y) => app.key(y.s.path) === app.key(x.s.path)).length > 1)), more));
        if (is === "held") for (const u of [...new Set(mine.map((x) => x.at.until))].sort((a, b) => a - b)) put(`held ${u}`, `Paused until ${until(u)}`, mine.filter((x) => x.at.until === u));
        else if (mine.length >= FOLDS[is]) { const on = whole.has(is); put(is, HEAD[is], on ? mine : mine.filter((x, i) => i < 3 || x.s.id === app.current()), [on ? "Show fewer" : `Show all ${mine.length}`, on, () => { if (!whole.delete(is)) whole.add(is); draw(); }]); }
        else put(is, is === "new" && mine.length > 1 ? "New results" : HEAD[is], mine);
      }
      if (all.length) out.push(group("projects", "Projects", "", [...all].sort(latest).map(rowOf))); // every one, also those with sessions above: who looks for a project looks here
      // sessions that ended: a project goes on best in a new session, these are for the rare time one is needed again
      const past = ses.filter((x) => x.at.is === "stopped").sort((a, b) => b.at.at - a.at.at || a.s.id.localeCompare(b.s.id)), on = whole.has("past");
      if (past.length) out.push(group("past", "History", "", on ? past.map((x) => drawEntry(x.s, x.at, past.filter((y) => app.key(y.s.path) === app.key(x.s.path)).length > 1)) : [], [on ? "Hide past sessions" : past.length === 1 ? "Show 1 past session" : `Show ${past.length} past sessions`, on, () => { if (!whole.delete("past")) whole.add("past"); draw(); }]));
      text(calm, loaded && !all.length ? "No projects yet." : ""); cls(calm, "p-calm phone");
    }
    hide(calm, !calm.textContent); order(list, out); for (const [k, g] of groups) if (!out.includes(g)) groups.delete(k);
    if (mine && document.activeElement !== had && had.isConnected) had.focus({ preventScroll: true }); // it moved under another heading
    if (mine && !had.isConnected) { const next = was && beside(was); if (next) next.focus(); else $("new-project").focus({ preventScroll: true }); } // its entry is gone
    below(); foot();
  }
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
    if (back && mine) (opener.isConnected && !opener.hidden ? opener : panel.querySelector("#panel-top button:not([hidden])")).focus({ preventScroll: true }); app.trail();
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
  function bar() {
    menuStill();
    const p = app.page(), asks = app.sessions().filter((s) => s.id !== app.current() && placeOf(s).is === "asks"), n = lostSince ? 0 : asks.length, u = narrow.matches && !lostSince ? app.usage() : {}, warn = p && !lostSince ? p.warn : [], state = !lostSince && !u.near && p ? p.state : null, says = lostSince ? lostSays : u.near ? (p ? u.main : u.sub) : state ? state.words : warn[0] || (p ? p.title : "");
    text(count, String(n)); hide(count, !n); attr(opener, "aria-label", `Open the side panel${n ? `; ${n === 1 ? `${asks[0].name} needs` : `${n} sessions need`} your answer` : ""}`);
    hide(who, !p && !u.near); hide(more, !p); text(who.querySelector(".b-one"), p ? p.name : u.main || ""); text(line, says); cls(line, lostSince ? "" : u.near ? "near" : state ? (state.is === "asks" ? "warn" : "bad") : warn.length ? "warn" : ""); hide(who.querySelector(".p-go"), !!p && !p.project);
    const off = !!lostSince || (!!p && !p.project); attr(who, "aria-disabled", off ? "true" : null); attr(who, "aria-label", p ? `${p.project ? `Open the project ${p.name}. ` : `${p.name}. `}${p.title ? `This session: ${p.title}` : ""}${says && says !== p.title ? `. ${says}` : ""}` : `Usage: ${u.main}. ${u.sub}`);
    const rest = warn.length > (u.near || state || !warn.length ? 0 : 1); more.classList.toggle("mark", rest); attr(more, "aria-label", `More about this session${rest ? "; something there needs a look" : ""}`); for (const b of [more, $("attach")]) attr(b, "aria-disabled", lostSince ? "true" : null);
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
  }
  for (const ev of ["click", "beforeinput"]) panel.addEventListener(ev, (e) => { if (lostSince) { e.preventDefault(); e.stopPropagation(); } }, true);

  // ---- the search ----
  function find(on) { finding = on ? "" : null; $("find").value = ""; draw(); if (on) $("find").focus(); else if (!$("find-open").hidden) $("find-open").focus(); }
  $("find-open").onclick = () => find(true); $("find-shut").onclick = () => find(false); $("find").addEventListener("input", () => { finding = $("find").value; draw(); scroll.scrollTop = 0; });
  $("new-project").onclick = () => app.newProject();

  // ---- a phone: the panel is a drawer over the page, which cannot be reached meanwhile ----
  const behind = ["bar", "main", "keys"].map($);
  const open = () => document.body.classList.contains("panel-open");
  narrow.addEventListener("change", () => bar());
  const settle = () => { const over = narrow.matches && open(); for (const e of behind) if (e.inert !== over) e.inert = over; attr(opener, "aria-expanded", String(open())); app.trail(); };
  function show(on, focus = false) { shut(false); if (open() !== on) document.body.classList.toggle("panel-open", on); settle(); if (focus && narrow.matches) (on ? panel.querySelector("button:not([hidden])") : opener).focus({ preventScroll: true }); }
  opener.onclick = () => show(!open(), true); $("panel-shut").onclick = () => show(false, true); narrow.addEventListener("change", settle);
  new MutationObserver(settle).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  // Escape acts only while the focus is in here: in the terminal it is Claude's
  panel.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; if (finding !== null) { e.preventDefault(); if (!lostSince) find(false); } else if (narrow.matches && open()) { e.preventDefault(); show(false, true); } });

  // the browser's Back on a phone: what lies over the page here, and the way out of the uppermost (app.js keeps the one trail)
  const depth = () => (narrow.matches ? Number(open()) + Number(!!popped) : 0), back = () => { if (popped) shut(); else show(false, true); };

  return { draw, foot, bar, lost, place: placeOf, needs, show, isLost: () => !!lostSince, depth, back };
};
