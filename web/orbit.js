// D139 (e): the way of a task through the pipeline, drawn as an orbit: one station for each role on a ring, in the order of
// the work, the coordinator in the middle. The task is a small rocket; its smoke is bigger where a step took longer and red
// on the way over the coordinator to a fix. Plain SVG, no library, no filters. The same function draws it without a task.
//   apadOrbit.chart(svg, { pick, tick, now }) → { show(task, fly), choose(station), fly(), end(), … }
//   `task` is the server's answer for one task (D139 d). Its texts are hostile data: they reach the page as text only
//   (textContent), and of the drawing only the role's name comes from it. A frame of the flight reads no layout.
"use strict";
window.apadOrbit = (() => {
  const own = (o, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);
  // a station: its name, its role, where a task there is, what it stopped during or waits for
  const STATION = {
    idea: ["Idea"], outcome: ["What you get", "Product", "Deciding what you get", "the plan of what you get"], design: ["Design", "Architect", "Being designed", "the design"],
    mockup: ["Mockup", "Designer", "Getting a mockup", "the mockup"], backend: ["Behind the screens", "Backend", "Being built", "the building"], frontend: ["Screens", "Frontend", "Being built", "the building"],
    docs: ["Write it down", "Docs", "Being written down", "the writing down"], checks: ["Checks OK?", "Scripts", "In the automatic checks", "the automatic checks"], review: ["Review OK?", "Reviewer", "In review", "the review"],
    use: ["Works in use?", "QA", "Being tried out", "the trial"], looks: ["Looks right?", "UX", "Its screens are being looked at", "the look at its screens"], words: ["Reads well?", "Product", "Its texts are being read", "the reading of its texts"],
    systems: ["Runs everywhere?", "Scripts", "Being checked on every system", "the checks on every system"], release: ["Ship it", "Release", "Being shipped", "the shipping"], done: ["Done"], hub: ["Coordinator"], you: ["You"],
  };
  // what who works there does, in one plain line
  const DOES = {
    outcome: "Product says what people should get, before anything is built.", design: "The architect decides how it will work and splits it into steps.", mockup: "The designer makes a picture of it that you can try.",
    backend: "Backend builds what works behind the screens: what is kept, counted and sent.", frontend: "Frontend builds what you see and press.", docs: "Docs writes down what was decided and what is new.",
    checks: "Scripts are programs: they check every part by themselves.", review: "The reviewer reads what changed and looks for mistakes.", use: "QA uses it as a person would, and tries to break it.",
    looks: "UX looks at pictures of each screen, on a computer and on a phone.", words: "Product reads the texts as a newcomer would.", systems: "Scripts run it on every system it is made for.", release: "Release packs the new version and publishes it.",
    hub: "The coordinator decides who does what, and sends each problem to whoever can fix it.", you: "Only what is yours to decide comes to you.",
  };
  // the smaller steps inside a station, each with who does it; one without a role is the task's own smaller tasks
  const INSIDE = {
    outcome: [["Who is it for?", "Product"], ["What do they see?", "Product"], ["How is it judged?", "Product"]], design: [["The ways it could go", "Architect"], ["The choice", "Architect"], ["Split into steps", "Architect"]],
    mockup: [["A mockup to try", "Designer"], ["Your answer", "You"]], backend: [["A test that fails first", "Backend"], ["The change", "Backend"], ["Smaller tasks, if it is big"], ["Tests of this change", "Backend"]],
    frontend: [["A test that fails first", "Frontend"], ["The change", "Frontend"], ["Smaller tasks, if it is big"], ["Pictures of each screen", "Frontend"]], docs: [["The decision", "Docs"], ["The release note", "Docs"]],
    checks: [["Checks without a screen", "Scripts"], ["Checks in a browser", "Scripts"], ["Pictures of every screen", "Scripts"]], review: [["Read what changed", "Reviewer"], ["Note what is wrong", "Reviewer"]],
    use: [["Take a copy", "QA"], ["Use it like a person", "QA"], ["Try to break it", "QA"]], looks: [["Pictures, computer and phone", "UX"], ["Note what is in the way", "UX"]], words: [["Read as a newcomer", "Product"], ["Name what is unclear", "Product"]],
    systems: [["Make it one change", "Coordinator"], ["Run on every system", "Scripts"], ["Add it", "Coordinator"]], release: [["A last short check", "Scripts"], ["Pack and publish", "Release"], ["Check the download", "Release"]],
    hub: [["Is it real?", "Coordinator"], ["Who can fix it?", "Coordinator"], ["Send it there", "Coordinator"]], you: [["Only what is yours to decide", "You"]],
  };
  // from teal over blue to pink: amber, red and green say how a task stands, never who works
  const HUE = { Product: "#7fd6f5", Architect: "#8fb8ff", Designer: "#ff9fdf", Backend: "#b5a8ff", Frontend: "#eca4ff", Docs: "#c9d3e2", Scripts: "#a3b1c6", Reviewer: "#d3a6ff", QA: "#6fdccb", UX: "#f7c6ee", Release: "#c0eff0" };
  const RING = ["idea", "outcome", "design", "mockup", "build", "docs", "checks", "review", "use", "looks", "words", "systems", "release", "done"], ASK = ["checks", "review", "use", "looks", "words", "systems"];
  const ROUND = ["idea>outcome", "outcome>design", "design>mockup", "mockup>backend", "mockup>frontend", "backend>docs", "frontend>docs", "docs>checks", "checks>review", "review>use", "use>looks", "looks>words", "words>systems", "systems>release", "release>done", "done>idea"];
  const SHORT = ["backend>frontend", "outcome>backend", "outcome>frontend", "design>backend", "design>frontend", "use>systems"], FAINT = new Set([...SHORT, "done>idea", "mockup>you", "you>hub", "hub>you"]);
  const ORDER = (k) => RING.indexOf(k === "backend" || k === "frontend" ? "build" : k);
  const VISITED = Object.keys(STATION).filter((k) => !["idea", "done", "hub", "you"].includes(k));

  // ---- words ----
  /** the station's own words, without the question mark where no question is asked */
  const nameOf = (k) => STATION[k][0].replace(/\?$/, "");
  const known = (m) => typeof m === "number" && isFinite(m) && m >= 0;
  /** minutes in words; short enough for a station */
  function spent(m) {
    if (!known(m)) return "time not recorded";
    if (m < 1) return "under 1 min"; m = Math.round(m); if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60); return h < 10 ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : h < 48 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
  }
  /** the role that was there as the record names it, else the station's own */
  function roleOf(v) {
    const r = typeof v.role === "string" ? v.role.trim() : "", mine = STATION[v.station][1]; if (!r) return mine;
    const name = [...Object.keys(HUE), "Coordinator", "You"].find((x) => x.toLowerCase() === r.toLowerCase()) || r[0].toUpperCase() + r.slice(1);
    return name.length > 14 ? `${name.slice(0, 13)}…` : name;
  }

  // ---- the form: where each station, way and label is, worked out once for each of the two shapes ----
  function layout(tall) {
    const cx = tall ? 192 : 680, cy = tall ? 484 : 322, rx = tall ? 129 : 565, ry = tall ? 424 : 252, ex = tall ? 0.42 : 1, W = tall ? 384 : 1360, H = tall ? 966 : 650, N = 1440;
    const ring = [], far = [0], n = {}, ways = {};
    for (let i = 0; i <= N; i++) { const a = Math.PI + i / N * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a); ring.push([cx + rx * Math.sign(c) * Math.abs(c) ** ex, cy + ry * Math.sign(s) * Math.abs(s) ** ex]); if (i) far.push(far[i - 1] + Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1])); }
    const at = (f) => { const i = Math.max(1, far.findIndex((v) => v >= f * far[N])), a = ring[(i - 1 + N) % N], b = ring[(i + 1) % N], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return { x: ring[i][0], y: ring[i][1], tx: (b[0] - a[0]) / l, ty: (b[1] - a[1]) / l }; };
    const w = tall ? 58 : 74, h = tall ? 33 : 35;
    RING.forEach((k, i) => {
      const u = at((i + 0.5) / RING.length), end = k === "idea" || k === "done";
      if (k === "build") { n.backend = { ...u, x: u.x - (tall ? 0 : 6), y: u.y - (tall ? 32 : 44), w, h }; n.frontend = { ...u, x: u.x + (tall ? 0 : 4), y: u.y + (tall ? 46 : 50), w, h }; }
      else n[k] = { ...u, w: end ? 36 : ASK.includes(k) ? w + (tall ? 6 : 8) : w, h: end ? 18 : ASK.includes(k) ? h + 4 : h }; // a question's station holds four lines
    });
    if (tall) { n.mockup.x -= 7; n.mockup.y -= 22; n.words.y += 17; n.backend.w = 67; n.backend.x += 8; n.frontend.x -= 28; for (const k of ["checks", "review", "use"]) n[k].x -= 5; } else n.backend.w = 78; // clear of their neighbours, and room for letters a tenth wider than here
    n.hub = { x: cx, y: cy + (tall ? 30 : 22), w: tall ? 52 : 72, h: tall ? 52 : 72, round: true }; n.you = { x: tall ? 140 : cx - 182, y: tall ? cy - 158 : cy - 34, w: 27, h: 27, round: true };
    /** a curve as its points 2 units apart, so that a frame of the flight only looks them up */
    const way = (q, a, b, c, d) => {
      const raw = [], pts = [[a[0], a[1]]]; let len = 0, next = 2;
      for (let i = 0; i <= 400; i++) { const t = i / 400, s = 1 - t; raw.push([0, 1].map((k) => s * s * s * a[k] + 3 * s * s * t * b[k] + 3 * s * t * t * c[k] + t * t * t * d[k])); }
      for (let i = 1; i < raw.length; i++) { const p = raw[i - 1], r = raw[i], l = Math.hypot(r[0] - p[0], r[1] - p[1]); while (l && len + l >= next) { const f = (next - len) / l; pts.push([p[0] + (r[0] - p[0]) * f, p[1] + (r[1] - p[1]) * f]); next += 2; } len += l; }
      const to = n[q.split(">")[1]], inside = (u) => (to.round ? Math.hypot(u[0] - to.x, u[1] - to.y) < to.w + 2 : Math.abs(u[0] - to.x) <= to.w + 2 && Math.abs(u[1] - to.y) <= to.h + 2);
      let cut = pts.length - 1; while (cut > 3 && inside(pts[cut])) cut--; // where its arrow ends
      ways[q] = { q, pts, len, cut, d: `M${a.map(one)}C${b.map(one)} ${c.map(one)} ${d.map(one)}` };
    };
    const go = (q) => { const [A, B] = q.split(">").map((k) => n[k]), d = Math.hypot(B.x - A.x, B.y - A.y) * 0.36; way(q, [A.x, A.y], [A.x + A.tx * d, A.y + A.ty * d], [B.x - B.tx * d, B.y - B.ty * d], [B.x, B.y]); };
    const bow = (q, k) => { const [A, B] = q.split(">").map((x) => n[x]), m = [(A.x + B.x) / 2 - (B.y - A.y) * k, (A.y + B.y) / 2 + (B.x - A.x) * k], third = (p, r) => p + (r - p) * 2 / 3; way(q, [A.x, A.y], [third(A.x, m[0]), third(A.y, m[1])], [third(B.x, m[0]), third(B.y, m[1])], [B.x, B.y]); };
    ROUND.forEach(go);
    const BOW = tall ? [0.5, 0.2, -0.16, 0.12, -0.12, 0.3] : [0.45, 0.44, 0.3, 0.5, 0.34, 0.34]; SHORT.forEach((q, i) => bow(q, BOW[i]));
    for (const k of ASK) bow(`${k}>hub`, tall ? -0.12 : -0.16);
    for (const [q, t, d] of [["hub>backend", -0.2, -0.3], ["hub>frontend", 0.16, 0.2], ["hub>docs", 0.24, 0.3], ["mockup>you", 0.1, -0.22], ["you>hub", 0.22, -0.3], ["hub>you", 0.22, -0.3]]) bow(q, tall ? t : d);
    if (tall) for (const [k, b, c, dy] of [["backend", [172, 330], [158, 118], 18], ["frontend", [222, 400], [196, 200], 10], ["docs", [258, 440], [236, 312], 12]]) { const h = n.hub, s = n[k]; way(`hub>${k}`, [h.x, h.y], b, c, [s.x - s.w, s.y + dy]); } // free of the stations below: they end at the left edge
    if (tall) { // around Screens, never behind it: it would look as if the task had been there
      way("backend>docs", [n.backend.x, n.backend.y], [374, n.backend.y + 30], [378, n.docs.y - 34], [n.docs.x, n.docs.y]);
      way("outcome>backend", [n.outcome.x, n.outcome.y], [150, n.outcome.y - 20], [150, n.backend.y + 10], [n.backend.x, n.backend.y]);
    }
    else { // the same across: past the mockup above it, the longer ones up between it and Screens
      const { outcome: o, design: d, backend: b, hub: h } = n;
      way("design>backend", [d.x, d.y], [d.x + 50, d.y - 105], [b.x - 160, b.y - 65], [b.x, b.y]); way("outcome>backend", [o.x, o.y], [o.x + 190, o.y + 130], [b.x - 170, b.y + 250], [b.x - 60, b.y]); way("hub>backend", [h.x, h.y], [h.x + 30, h.y - 160], [b.x - 105, b.y + 160], [b.x - 50, b.y]);
    }
    const drawn = Object.keys(ways); // the others are there only for a task that went that way
    for (const k of VISITED) for (const q of [`${k}>hub`, `hub>${k}`]) if (!ways[q]) bow(q, tall ? 0.14 : 0.2);

    // labels and the rocket's places stand where nothing else is
    const taken = Object.values(n).map((s) => [s.x - s.w - 2, s.y - s.h - 2, s.x + s.w + 2, s.y + s.h + 2]);
    const free = (b, also = []) => b[0] >= 2 && b[1] >= 2 && b[2] <= W - 2 && b[3] <= H - 2 && ![...taken, ...also].some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
    const labels = [], label = (text, kind, wide, spots) => { for (const [x, y] of spots) { const b = [x - wide / 2 - 4, y - 14, x + wide / 2 + 4, y + 6]; if (!free(b)) continue; taken.push(b); labels.push({ text, kind, x, y, box: b }); return; } };
    for (const k of ASK) { const p = ways[`${k}>hub`].pts, s = []; for (let i = 0; i < p.length; i++) for (const dx of tall ? [0, -12, 12] : [12, -12, 0]) s.push([p[i][0] + dx, p[i][1] + 4]); label("no", "no", 18, s); }
    const along = (q) => { const p = ways[q].pts, s = []; for (let i = 0; i < 40; i++) for (const dy of [4, -9, 17]) s.push([p[Math.round(p.length * (0.5 + (i % 2 ? -1 : 1) * i * 0.008))][0], p[Math.round(p.length * (0.5 + (i % 2 ? -1 : 1) * i * 0.008))][1] + dy]); return s; };
    if (!tall) { label("no new screen", "hint", 94, along("design>frontend")); label("no screen changed", "hint", 122, along("use>systems")); label("only what is yours to decide", "hint", 184, [[n.you.x - 8, n.you.y + 47], [n.you.x - 40, n.you.y + 47]]); }
    for (const q in ways) { const { pts, cut } = ways[q], v = pts[Math.max(0, cut - 3)]; ways[q].head = [v[0], v[1], 8]; } // its arrow's head lies in this circle
    const size = tall ? 1.3 : 1.6, spots = {}, parked = [], tips = drawn.map((q) => ways[q].head), bare = (b) => !tips.some(([x, y, r]) => x + r > b[0] && x - r < b[2] && y + r > b[1] && y - r < b[3]);
    for (const k in n) {
      if (k === "idea" || k === "hub") continue;
      const s = n[k], up = k === "done", [l, r, t, b] = up ? [10.5, 10.5, 15, 11] : [23, 15, 10.5, 10.5], c = [];
      for (const y of [s.y - s.h - b * size - 3, s.y + s.h + t * size + 3]) for (const dx of [0, 0.3, -0.3, 0.6, -0.6, ...(s.round ? [-0.9] : [])].map((f) => f * s.w)) c.push([s.x + dx + (l - r) / 2 * size, y]);
      for (const dy of [0, s.h * 0.6, -s.h * 0.6]) c.push([s.x - s.w - r * size - 3, s.y + dy], [s.x + s.w + l * size + 3, s.y + dy]);
      const box = ([x, y]) => [x - l * size, y - t * size, x + r * size, y + b * size], open = c.filter((p) => free(box(p), k === "frontend" ? parked : [])), best = open.find((p) => bare(box(p))) || open[0] || c[0]; // on the head of an arrow only where no other place is
      spots[k] = { x: best[0], y: best[1], deg: up ? -90 : 0 }; if (k === "backend") parked.push(box(best));
    }
    return { n, ways, drawn, labels, spots, size, box: tall ? `-4 0 ${W + 10} ${H}` : `0 -14 ${W} ${H + 14}` }; // the same margin on both sides, with room for the ring round a station in focus; above, for the smoke past the mockup
  }
  const forms = {}, form = (tall) => forms[tall] ||= layout(tall), one = (v) => +v.toFixed(1);

  // ---- which ways a task flew ----
  const NEXT = {}; for (const q of [...ROUND, ...SHORT]) if (q !== "done>idea") { const [a, b] = q.split(">"); (NEXT[a] ||= []).push(b); }
  /** the shortest way forward along the ring; null = there is none, it went back */
  const FORWARD = {}, forward = (a, b) => (`${a}>${b}` in FORWARD ? FORWARD[`${a}>${b}`] : (FORWARD[`${a}>${b}`] = shortest(a, b)));
  function shortest(a, b) {
    const from = { [a]: "" }, line = [a]; while (line.length) { const k = line.shift(); if (k === b) break; for (const m of NEXT[k] || []) if (!(m in from)) { from[m] = k; line.push(m); } }
    if (a === b || !(b in from)) return null;
    const out = []; for (let k = b; k !== a; k = from[k]) out.unshift(`${from[k]}>${k}`); return out;
  }
  /** One leg for each visit, and one without a visit to “You” or to “Done”, where the task went from there: the ways flown to it, from what ended before it began. What ran beside it is not before it
   *  (`beside`); a problem found goes over the coordinator to who fixes it (`fixes`: the visits that found one). */
  function legs(task) {
    const v = (Array.isArray(task.visits) ? task.visits : []).filter((x) => x && VISITED.includes(x.station)), out = [];
    const beside = (i, j) => v[i].result === "running" || (known(v[i].minutes) && Number.isFinite(v[i].at) && Number.isFinite(v[j].at) && v[i].at + v[i].minutes * 60e3 > v[j].at + 60e3); // a minute for the rounding
    v.forEach((x, j) => {
      const to = x.station, leg = { visit: x, to, ways: [], red: false, fixes: [], beside: [] }; let last = -1; out.push(leg);
      for (let i = 0; i < j; i++) if (beside(i, j)) leg.beside.push(i); else last = i;
      if (last < 0) { leg.ways = forward("idea", to); return; }
      const before = [last]; for (let i = last - 1; i >= 0; i--) if (beside(i, last)) before.unshift(i);
      leg.fixes = before.filter((i) => v[i].result === "fail"); leg.red = leg.fixes.length > 0;
      if (leg.red) leg.ways = [...new Set(leg.fixes.map((i) => `${v[i].station}>hub`)), `hub>${to}`];
      else if (!before.some((i) => v[i].station === to)) { const on = [...new Set(before.flatMap((i) => forward(v[i].station, to) || []))]; leg.ways = on.length ? on : [`${v[last].station}>hub`, `hub>${to}`]; }
    });
    const n = task.now, a = out.length && v[v.length - 1].station, on = (to, ways) => out.push({ visit: null, to, ways, red: false, fixes: [], beside: [] });
    if (a && (task.state === "waiting" || task.state === "working")) on("you", a === "mockup" ? ["mockup>you"] : [`${a}>hub`, "hub>you"]); else if (a && n && n.state === "done" && task.state !== "off") on("done", forward(a, "done"));
    return out;
  }

  // ---- smoke ----
  const ROCKETS = 6; // side by side at most
  const size = (m) => 3 + 13 * Math.min(1, Math.log(1 + m) / Math.log(301)), radius = (m) => 1.5 + size(m) * 0.9;
  const WHITE = ["#292e25", "#494d44", "#5d605a"], RED = ["#3b241d", "#6b3d30", "#834f40"], OVER = ["#271d17", "#40291f", "#4c332a"]; // quiet: the way behind is never louder than where the task is; OVER: half as red, for a problem that is fixed
  const ring = (x, y, r) => `M${one(x - r)} ${one(y)}a${one(r)} ${one(r)} 0 1 0 ${one(2 * r)} 0a${one(r)} ${one(r)} 0 1 0 ${one(-2 * r)} 0`;
  /** Puffs along a way up to `d`: their shade, their body, their light. `step`: the size that sets their places, so that a
   *  growing cloud swells where it is; while it flies the newest puffs are still small. `clear`: how far a point is from what
   *  must stay readable, labels and heads of arrows; a puff beside one is smaller, one that would be a crumb is left out. */
  function puffs({ q, pts }, d, R, step, flying, clear) {
    const seed = q.length * 7 + q.charCodeAt(0) + q.charCodeAt(q.length - 1) * 3, rnd = (i) => { const v = Math.sin(i * 127.1 + seed * 311.7) * 43758.5; return v - Math.floor(v); }; const l = []; let a = "", b = "", c = "";
    for (let i = 0, t = step * 0.2; t <= d; i++, t += step * 0.52) {
      const u = pts[Math.min(pts.length - 1, Math.round(t / 2))], g = flying ? Math.min(1, 0.3 + (d - t) / 90) : 1, k = rnd(i), x = u[0] + (rnd(i + 50) - 0.5) * R * 0.95, y = u[1] + (rnd(i + 90) - 0.5) * R * 0.95, room = (clear(x, y) - 1) / 1.42, z = Math.min(R * (0.62 + 0.62 * k * k) * g, room); if (room < Math.max(1, R * 0.5)) continue;
      l.push([i, x, y, z]);
    }
    l.forEach(([i, x, y, z], j) => { if (l.length > 1 && l[j - 1]?.[0] !== i - 1 && l[j + 1]?.[0] !== i + 1) return; a += ring(x, y + z * 0.1, z * 1.32); b += ring(x, y, z); if (i % 2) c += ring(x - z * 0.14, y - z * 0.24, z * 0.62); }); // one alone between two gaps is no smoke
    return [a, b, c];
  }
  const line = ({ pts }, d) => { let s = ""; for (let i = 0; i * 2 <= d && i < pts.length; i += 4) s += `${s ? "L" : "M"}${one(pts[i][0])} ${one(pts[i][1])}`; return s; };

  const S = (tag, at, ...kids) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in at) if (at[k] !== null) e.setAttribute(k, at[k]); e.append(...kids); return e; };
  function shape(k, { x, y, w, h }) {
    if (k === "hub") return [S("ellipse", { cx: x, cy: y, rx: w * 1.45, ry: h * 0.3, transform: `rotate(-14 ${x} ${y})`, class: "belt" }), S("circle", { class: "sh", cx: x, cy: y, r: w }), S("path", { d: `M${x - w * 0.78} ${y + w * 0.5}A${w * 0.93} ${w * 0.93} 0 0 0 ${x + w * 0.93} ${y}`, class: "dusk", "stroke-width": w * 0.13 })];
    if (k === "you") return [S("circle", { class: "sh", cx: x, cy: y, r: w })];
    if (!ASK.includes(k)) return [S("rect", { class: "sh", x: x - w, y: y - h, width: 2 * w, height: 2 * h, rx: h < 20 ? h : 16 }), h < 22 && S("rect", { class: "hit", x: x - w, y: y - 24, width: 2 * w, height: 48 })].filter(Boolean);
    const c = (sx, sy) => [`${x + sx * (w - 18)} ${y + sy * h}`, `${x + sx * (w - 12)} ${y + sy * h} ${x + sx * (w - 9)} ${y + sy * (h - 5)}`], side = (sx, sy) => `L${x + sx * (w - 1)} ${y + sy * 5}Q${x + sx * (w + 1)} ${y} ${x + sx * (w - 1)} ${y - sy * 5}L${x + sx * (w - 9)} ${y - sy * (h - 5)}Q${x + sx * (w - 12)} ${y - sy * h} ${x + sx * (w - 18)} ${y - sy * h}`; // six sides, soft corners
    return [S("path", { class: "sh", d: `M${c(-1, -1)[0]}H${x + w - 18}Q${c(1, -1)[1]}${side(1, -1)}H${x - w + 18}Q${c(-1, 1)[1]}${side(-1, 1)}Z` })];
  }
  /** round a station in focus: a ring that stands off from it, so that it is not taken for the one that says "now" */
  const ringed = (parts) => parts.flatMap((e) => { if (e.getAttribute("class") !== "sh") return [e]; const [a, b] = ["ring", "gap"].map((c) => { const x = e.cloneNode(); x.setAttribute("class", c); return x; }); return [a, b, e]; });
  function rocket() {
    const flame = S("g", { class: "fire" }, S("circle", { class: "pulse", r: 15 }), S("path", { class: "flame", d: "M-9-3.6C-17-3-20 0-23 0C-20 0-17 3-9 3.6Z" }), S("path", { class: "flame hot", d: "M-9-1.8C-13-1.6-15 0-16 0C-15 0-13 1.6-9 1.8Z" }));
    return S("g", { class: "rocket", "aria-hidden": "true" }, flame, S("path", { class: "fin", d: "M-5-5L-11-10.5L-9.5-3.5ZM-5 5L-11 10.5L-9.5 3.5Z" }), S("path", { fill: "#f2f5ec", d: "M15 0C10-6.5 0-7-9.5-4.5V4.5C0 7 10 6.5 15 0Z" }), S("path", { fill: "#b4baab", d: "M15 0C10 6.5 0 7-9.5 4.5V1.2C0 3 9 2.6 15 0Z" }), S("circle", { cx: 4, r: 2.7, fill: "#2f6fd6", stroke: "#131611" }));
  }

  /** One drawing in `svg`. o: pick(station) = one was chosen, tick() = time went on, now() = the server's clock */
  function chart(svg, o) {
    const calm = matchMedia("(prefers-reduced-motion: reduce)"), off = new AbortController(), now = o.now || Date.now;
    let task = null, came = 0, passed = new Set(), list = [], tall = null, L = null, at = 0, pos = 0, frame = 0, timer = 0, picked = "", put = null, keep = null;
    /** a step that runs, but gave no sign for long: each one of those side by side for itself */
    const silent = (v) => v.result === "running" && (!!v.quiet || (!!task.now && !!task.now.quiet && v.station === task.now.station)), works = (v) => v.result === "running" && !!task.now && task.now.state === "running" && !silent(v);
    /** left out because the change does not need it: only where the record names what it needs */
    const skipped = (k) => passed.has(k) && Array.isArray(task.due) && !task.due.includes(k) && ["design", "docs", "checks", "review", "use", "looks", "words", "release"].includes(k);
    /** no step that runs at this station gives signs */
    const mute = (k) => { const at_ = list.filter((l) => l.to === k && l.visit && l.visit.result === "running"); return at_.length ? at_.every((l) => silent(l.visit)) : !!task.now.quiet && k === task.now.station; };
    /** the minutes of a visit; one that runs goes on counting */
    function minutes(v) {
      if (!v) return null; if (!works(v)) return known(v.minutes) ? v.minutes : null;
      if (v.on && Number.isFinite(v.at)) return Math.max(0, (now() - v.at) / 60e3); // elsewhere, `minutes` ends at the last sign that came here: since it began
      const from = task.now.station === v.station && Number.isFinite(task.now.since) ? task.now.since : v.at; // both are the server's clock
      return known(v.minutes) ? v.minutes + (now() - came) / 60e3 : Number.isFinite(from) ? Math.max(0, (now() - from) / 60e3) : null;
    }

    // ---- what stays while the rocket flies ----
    function build() {
      L = form(tall); svg.replaceChildren(); svg.setAttribute("viewBox", L.box); svg.classList.toggle("tall", tall);
      const id = `${svg.id || "orbit"}-arrow`, wires = S("g"), smoke = S("g", { class: "smoke" }), arrows = S("g"), labels = S("g"), nodes = S("g"), rockets = S("g");
      svg.append(S("defs", {}, S("marker", { id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: "auto" }, S("path", { class: "tip", d: "M0 0L10 5L0 10Z" }))), wires, smoke, arrows, labels, nodes, rockets);
      put = { wires, smoke, arrows, rockets, id, ways: {}, nodes: {}, fleet: [], wired: new Set() };
      for (const q of L.drawn) wire(q);
      for (const l of L.labels) labels.append(S("rect", { class: "patch", x: one(l.box[0]), y: one(l.box[1]), width: one(l.box[2] - l.box[0]), height: one(l.box[3] - l.box[1]), rx: 5 }), S("text", { class: `way ${l.kind}`, x: one(l.x), y: one(l.y) }, l.text));
      for (const k of ["idea", ...VISITED, "done", "hub", "you"]) {
        const rows = [S("text", {}), S("text", { class: "who" }), S("text", { class: "sub" }), S("text", { class: "note" })], g = S("g", { class: "node", "data-n": k, tabindex: 0, role: "button" }, ...ringed(shape(k, L.n[k])), ...rows); nodes.append(g); put.nodes[k] = { g, rows };
      }
    }
    function wire(q, faint) {
      if (put.wired.has(q)) return; put.wired.add(q); const w = L.ways[q], u = w.pts[w.cut], v = w.pts[Math.max(0, w.cut - 3)], bad = !faint && q.endsWith(">hub") && q !== "you>hub";
      put.wires.append(S("path", { class: `wire${faint || FAINT.has(q) ? " faint" : ""}${bad ? " bad" : ""}`, d: w.d, "data-wire": q })); put.arrows.append(S("path", { class: "wire", d: `M${one(v[0])} ${one(v[1])}L${one(u[0])} ${one(u[1])}`, "marker-end": `url(#${put.id})` }));
    }
    /** the smoke of one way: what lies there and what the rocket adds now */
    function trail(q) {
      if (put.ways[q]) return put.ways[q]; wire(q);
      const set = () => ({ puffs: [0.5, 0.92, 0.72].map((a) => S("path", { "fill-opacity": a })), line: S("path", { class: "unknown" }), full: false }), lies = set(), adds = set(), g = S("g", { "data-way": q }, ...lies.puffs, lies.line, ...adds.puffs, adds.line); put.smoke.append(g);
      return put.ways[q] = { g, lies, adds, sum: 0, timed: false, flown: false, red: false, open: false, step: 0 };
    }
    /** how far a point is from the labels and from the heads of all arrows, those of this task's own ways too */
    function clearOf(x, y) {
      keep ||= { heads: [...new Set([...L.drawn, ...list.flatMap((l) => l.ways)])].map((q) => L.ways[q].head), boxes: L.labels.map((l) => l.box) }; let far = Infinity;
      for (const h of keep.heads) far = Math.min(far, Math.hypot(x - h[0], y - h[1]) - h[2]); for (const b of keep.boxes) far = Math.min(far, Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]))); return far;
    }
    function blow(q, set, d, m, shade, step, flying) { // m null = the time is not known
      const w = L.ways[q], p = m === null ? ["", "", ""] : puffs(w, d, radius(m), step, flying, clearOf); p.forEach((s, i) => { set.puffs[i].setAttribute("d", s); set.puffs[i].setAttribute("fill", shade[i]); });
      set.line.setAttribute("d", m === null ? line(w, d) : ""); set.line.classList.toggle("bad", shade !== WHITE);
    }
    const clear = (set) => { if (set.on) { for (const e of [...set.puffs, set.line]) e.setAttribute("d", ""); set.on = set.full = false; } };
    function lie(q) { const t = trail(q); if (!t.flown) return; const over = t.red && !t.open, m = !t.timed ? null : over ? 0 : t.sum; if (m !== null) { t.step ||= radius(m); t.g.dataset.size = size(m).toFixed(1); } t.g.classList.toggle("red", t.red); t.g.classList.toggle("over", over); blow(q, t.lies, L.ways[q].len, m, !t.red ? WHITE : over ? OVER : RED, t.step, false); t.lies.on = true; }

    // ---- stations ----
    function station(k, cls) {
      const { g, rows } = put.nodes[k], s = L.n[k], here = list.slice(0, at).filter((l) => l.to === k && l.visit).map((l) => l.visit), last = here[here.length - 1], role = last ? roleOf(last) : STATION[k][1];
      const hush = !!last && last.result === "running" && !!task.now && task.now.state === "running" && mute(k), times = hush ? [] : here.map(minutes).filter((m) => m !== null), often = here.length > 1 ? `${here.length}×` : "", time = here.length ? [times.length ? spent(times.reduce((a, m) => a + m, 0)) : often || hush ? "" : "not timed", often].filter(Boolean).join(" · ") : k === "hub" ? "sends it on" : "";
      const state = cls || (k === "done" || !last ? (passed.has(k) && !last ? "past" : "") : last.result === "pass" ? "ok" : last.result === "fail" ? "back" : last.result === "stopped" ? "halt" : "been");
      const texts = [STATION[k][0], role || "", time, { back: "found a problem", next: "next", unsure: "end not known", mute: "no sign", past: skipped(k) ? "skipped" : "passed by" }[state] || ""], shown = texts.filter(Boolean).length, high = shown < 4 ? 18 : s.h > 36 ? 16 : 15; let i = 0; // what a problem says stands in the middle of a six-sided one, where it is widest
      for (const r of [0, 1, 3, 2]) { const e = rows[r]; if (e.textContent !== texts[r]) e.textContent = texts[r]; if (!texts[r]) continue; e.setAttribute("x", one(s.x)); e.setAttribute("y", one(s.y + (shown > 3 ? 5.5 : 4.5) + (i++ - (shown - 1) / 2) * high)); } rows[2].classList.toggle("tight", tall && ASK.includes(k) && time.length > 14); rows[3].classList.toggle("tight", tall && texts[3].length > 13); if (role) rows[1].style.setProperty("--role", HUE[role] || "var(--fg2)");
      g.setAttribute("class", `node${state ? ` ${state}` : ""}${picked === k ? " pick" : ""}`); g.setAttribute("aria-pressed", String(picked === k));
      const said = here.length ? [here.length > 1 ? `${here.length} times` : "", times.length ? spent(times.reduce((a, m) => a + m, 0)) : hush ? "" : "time not recorded", { pass: "done", fail: "found a problem", running: cls === "wait" || cls === "mute" ? "" : "now", stopped: "stopped" }[last.result] ?? "result not recorded"] : [];
      g.setAttribute("aria-label", [nameOf(k), role, ...said, { wait: "waiting", mute: "no sign for a while", next: "next", past: skipped(k) ? "skipped" : "passed by" }[state] || ""].filter(Boolean).join(", "));
    }
    /** how a station stands once the rocket has arrived */
    const standing = (k) => (at < list.length || frame ? "" : stands(k));
    function stands(k) {
      const n = task && task.now; if (!n) return "";
      if (k === "done") return n.state === "done" && task.state !== "off" ? "ok" : ""; if (k === "you") return task.state === "waiting" ? "need" : task.state === "working" ? "cur" : ""; // `now` waits between two steps too
      if (n.state === "running" && (k === n.station || list.some((l) => l.to === k && l.visit && l.visit.result === "running"))) return mute(k) ? "mute" : "cur";
      if (n.state === "waiting") { if (task.state !== "waiting") return k === n.next ? "next" : ""; const l = list.findLast((x) => x.to === k && x.visit); return k === n.station && l && l.visit.result === "running" ? "wait" : ""; } // a step whose session asks waits too
      return k !== n.station ? "" : n.state === "stopped" ? "halt" : n.state === "unknown" ? "unsure" : "";
    }
    /** the rings drawn once the rocket has arrived: light for "now"; amber for "you" (it waits), and dashed for "mute" (no sign), "halt" (stopped) */
    function rings() {
      const out = new Set(); if (task) for (const k in STATION) { const s = stands(k), last = list.findLast((l) => l.to === k && l.visit); if (s === "cur") out.add("now"); else if (s === "need") out.add("you"); else if (s === "mute" || s === "halt") out.add(s); else if (!s && last && last.visit.result === "stopped") out.add("halt"); }
      return out;
    }
    const stations = () => { for (const k in put.nodes) station(k, standing(k)); };

    // ---- rockets: one, or one for each step that runs side by side ----
    function fleet(those) {
      const all = those.slice(0, ROCKETS);
      while (put.fleet.length < all.length) { const g = rocket(); put.fleet.push(g); put.rockets.append(g); }
      put.fleet.forEach((g, i) => { const r = all[i]; if (!r) { g.setAttribute("display", "none"); return; } g.removeAttribute("display"); g.setAttribute("transform", `translate(${one(r.x)} ${one(r.y)}) rotate(${one(r.deg)}) scale(${L.size})`); const c = `rocket${r.on ? " on" : ""}${r.still ? " still" : ""}`; if (g.getAttribute("class") !== c) g.setAttribute("class", c); });
    }
    const besides = (l) => [...new Set(l.beside.map((i) => list[i].to))].filter((k) => k !== l.to); // the stations at work beside it, each once
    function rest() {
      if (!task || !list.length) return fleet([]);
      const n = task.now || {}, end = list[list.length - 1], runs = n.state === "running" ? [...new Set(list.filter((l) => l.visit && l.visit.result === "running").map((l) => l.to))] : [];
      if (n.state === "running" && VISITED.includes(n.station) && !runs.includes(n.station)) runs.push(n.station);
      fleet((runs.length ? runs : [end.visit && VISITED.includes(n.station) ? n.station : end.to]).map((k) => ({ ...L.spots[k], on: task.state === "working" || (runs.length > 0 && !mute(k)), still: true })));
    }

    // ---- the flight: `at` legs lie there, `pos` is where the rocket is ----
    /** a problem on its way to a fix that has not ended: its smoke is red in full. The smoke of one that is fixed is thin (the smallest there is) and half as red */
    const fixing = (l) => l.red && (l.visit.result === "running" || (l.visit.result !== "pass" && l === list.findLast((x) => x.visit)));
    const blows = (l) => !!l.visit || l.to === "done", lasts = (l) => (l.visit ? minutes(l.visit) : 0); // the last stretch is no step: the smallest smoke; to “You” it only glides
    /** a leg lies there; `lay` false: its smoke is laid later, once for all legs of its way (`legsTo`) */
    function commit(l, lay = true) {
      for (const q of l.ways) for (const k of q.split(">")) if (k !== l.to && VISITED.includes(k) && !list.some((x) => x.visit && x.to === k)) passed.add(k);
      for (const k of VISITED) if (ORDER(k) < ORDER(l.to) && !list.some((x) => x.visit && x.to === k)) passed.add(k); // those a shorter way leads around too
      const m = lasts(l), on = blows(l); for (const q of l.ways) if (on) { const t = trail(q), first = !t.flown; t.flown = true; t.red ||= l.red; t.open ||= fixing(l); if (m !== null && (l.visit || first)) { t.sum += m; t.timed = true; } } else wire(q, true); at++; if (on) for (const q of l.ways) { const t = trail(q); t.step = 0; clear(t.adds); if (lay) lie(q); } }
    function legsTo(n) { const q = new Set(list.slice(at, n).filter(blows).flatMap((l) => l.ways)); while (at < n) commit(list[at], false); for (const w of q) lie(w); }
    function draw() {
      const upto = Math.min(list.length, Math.floor(pos)); while (at < upto) { const l = list[at]; commit(l); station(l.to, ""); }
      if (at >= list.length) return;
      const l = list[at], m = lasts(l), all = l.ways.reduce((a, q) => a + L.ways[q].len, 0); const s = l.ways.length && L.ways[l.ways[0]].pts[0]; let need = all * (pos - at), r = s ? { x: s[0], y: s[1], deg: 0 } : { ...L.spots[l.to] }; // no way: the same step once more
      for (const q of l.ways) {
        const w = L.ways[q], t = trail(q), d = Math.min(need, w.len); if (need <= 0) break; need -= w.len;
        const c = Math.min(w.pts.length - 1, Math.round(d / 2)), u = w.pts[c], v = w.pts[Math.max(0, c - 2)], x = w.pts[Math.min(w.pts.length - 1, c + 2)]; r = { x: u[0], y: u[1], deg: Math.atan2(x[1] - v[1], x[0] - v[0]) * 180 / Math.PI };
        if (t.adds.full || !blows(l)) continue; const red = l.red || t.red, over = red && !t.open && !fixing(l), all_ = m === null || (!l.visit && t.flown) ? (t.timed ? t.sum : null) : t.sum + m, sum = over && all_ !== null ? 0 : all_; blow(q, t.adds, d, sum, !red ? WHITE : over ? OVER : RED, sum === null ? 0 : radius(sum), d < w.len); t.adds.on = true; t.adds.full = d >= w.len;
      }
      fleet([{ ...r, on: blows(l) }, ...besides(l).map((k) => ({ ...L.spots[k], on: !mute(k), still: true }))]);
    }
    /** drawn anew up to `pos`, for new data or the other shape */
    function redraw() { keep = null; at = 0; passed = new Set(); for (const q in put.ways) { put.ways[q].g.remove(); } put.ways = {}; legsTo(Math.min(list.length, Math.floor(pos))); stations(); if (frame) draw(); else rest(); }
    function land() { cancelAnimationFrame(frame); frame = 0; svg.classList.remove("flying"); pos = list.length; legsTo(list.length); stations(); rest(); }
    function fly(from = 0) {
      cancelAnimationFrame(frame); frame = 0; if (calm.matches || !list.length || from >= list.length) { pos = list.length; redraw(); return; }
      let before = 0; pos = from; svg.classList.add("flying");
      const step = (t) => { const speed = list.length / Math.min(9000, 1200 + (list.length - 1) * 650); if (before) pos += (t - before) * speed; before = t; if (pos >= list.length) land(); else { draw(); frame = requestAnimationFrame(step); } };
      frame = requestAnimationFrame(step); redraw();
    }
    /** a step that runs: its cloud swells and its time goes on while one looks */
    function grow() {
      if (document.hidden || !task || !task.now || task.now.state !== "running") return; o.tick && o.tick(); if (frame) return; // without a sign only the words go on: for how long
      const sums = {}; for (const l of list) for (const q of l.visit ? l.ways : []) { const m = minutes(l.visit); if (m !== null) sums[q] = (sums[q] || 0) + m; }
      for (const l of list) if (l.visit && works(l.visit)) { station(l.to, standing(l.to)); for (const q of l.ways) { const t = trail(q); if (q in sums && Math.abs(radius(sums[q]) - radius(t.sum)) > 0.04) { t.sum = sums[q]; t.timed = true; lie(q); } } }
    }

    const choose = (k) => { if (frame) land(); picked = k; stations(); };
    const hit = (e) => { const g = e.target.closest("[data-n]"); if (g) o.pick(picked === g.dataset.n ? "" : g.dataset.n); };
    svg.addEventListener("click", hit, { signal: off.signal }); svg.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); hit(e); } }, { signal: off.signal });
    calm.addEventListener("change", () => { if (calm.matches && frame) land(); }, { signal: off.signal });
    const fit = (wide) => { const t = wide < 1000; if (!wide || t === tall) return false; tall = t; build(); redraw(); return true; }, seen = new ResizeObserver((e) => { if (fit(e[0].contentRect.width) && o.tick) o.tick(); }); // the other form: its stations stand elsewhere
    timer = setInterval(grow, 2000);
    return {
      /** Shows a task, null = the pipeline alone; `flying`: from its start, else only what came since the last answer. */
      show(t, flying) {
        const was = task && !flying ? list : []; task = t; came = now(); list = t ? legs(t) : []; let had = 0; /* what it flew already */ while (had < was.length && had < list.length && was[had].to === list[had].to && (was[had].visit || {}).at === (list[had].visit || {}).at) had++; const again = had && !frame; fit(svg.parentNode.clientWidth || innerWidth);
        if (!had || (again && list.length > had)) fly(had); else if (frame) { pos = Math.min(pos, list.length); redraw(); } else { pos = list.length; redraw(); }
        if (seen) seen.observe(svg.parentNode);
      },
      choose, fly: () => fly(), stop: () => { if (frame) land(); }, rings, silent, minutes, legs: () => list, passed: (k) => passed.has(k), skipped, unknown: () => list.some((l) => l.visit && minutes(l.visit) === null && l.ways.length > 0),
      end() { cancelAnimationFrame(frame); clearInterval(timer); seen.disconnect(); off.abort(); },
    };
  }
  return { chart, legs, size, spent, roleOf, nameOf, STATION, DOES, INSIDE, HUE };
})();
