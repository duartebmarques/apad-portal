// APAD web UI: thin chrome around an xterm.js terminal wired raw to a server PTY.
// Terminal bytes are never interpreted here: PTY output -> term.write, keyboard -> ws.send.
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  // Dialogs over dialogs, in the order they were opened: each one that another lies over is marked, for its look (app.css data-under)
  { const show = HTMLDialogElement.prototype.showModal, line = [], mark = () => { for (let i = line.length; i--; ) if (!line[i].open || !line[i].isConnected) { delete line[i].dataset.under; line.splice(i, 1); } line.forEach((d, i) => { if (i < line.length - 1) d.dataset.under = ""; else delete d.dataset.under; }); };
    HTMLDialogElement.prototype.showModal = function () { show.call(this); if (line.includes(this)) line.splice(line.indexOf(this), 1); line.push(this); mark(); }; document.addEventListener("close", mark, true); }
  // The browser says "closed" of a dialog only with its next frame. One that is open again by then is a new question: the late word is not about it
  document.addEventListener("close", (e) => { if (e.target instanceof HTMLDialogElement && e.target.open) e.stopImmediatePropagation(); }, true);
  const enc = new TextEncoder();
  /** Every time of day on the page, as the person's own language writes it; `day`: with it, the parts of the date (DAY: all of them) */
  const DAY = { year: "numeric", month: "short", day: "numeric" }, clock = (t, day) => new Date(t).toLocaleString(undefined, { ...day, hour: "numeric", minute: "2-digit" });

  // ---- token: ?token= once, then localStorage — stored only once the server accepted it ----
  let token = "", tokenSaved = false;
  try { token = localStorage.getItem("apad.token") || ""; tokenSaved = !!token; } catch {}
  const qs = new URLSearchParams(location.search);
  if (qs.get("token")) {
    token = qs.get("token");
    tokenSaved = false;
    qs.delete("token");
    history.replaceState(null, "", location.pathname + (qs.toString() ? "?" + qs : "") + location.hash);
  }

  /** Is the page surely on the computer that runs APAD, where a double-click opens it signed in? Decides the words of the locked page and nothing else */
  const onComputer = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && !matchMedia("(max-width: 720px), (pointer: coarse)").matches;
  function showLogin(msg) {
    const here = onComputer(); $("login-here").hidden = !here; $("login-lead").hidden = $("login-else").hidden = here;
    $("login").hidden = false;
    let changed = false; try { changed = localStorage.getItem("apad.tokenChanged") === "1"; } catch {}
    // QC-13: after a restart that changed the token, say so and where the new login URL is
    $("login-error").textContent = changed ? `The password for this page changed with the restart. ${here ? "Double-click APAD in the APAD folder, or type the new one" : "Type the new one"}.` : msg || "";
    $("login-token").focus();
  }
  $("login-form").addEventListener("submit", (e) => {
    e.preventDefault();
    token = $("login-token").value.trim();
    tokenSaved = false;
    refresh();
  });

  const NOT_ANSWERING = "APAD is not answering. If it is restarting, try again in a moment.";
  // work that can outlast one request: the server answers with its id, and this waits for the work's own answer (or its
  // error), also over a short loss of the connection
  const jobsSeen = new Set();
  async function jobEnd(id) {
    jobsSeen.add(id);
    for (let lost = 0; ;) {
      await new Promise((r) => setTimeout(r, 700));
      try { const b = await api("/api/job?id=" + id); if (!b.running) return b; lost = 0; }
      catch (e) { if (e.status || e.message === "unauthorized" || ++lost > 60) throw e; }
    }
  }
  let alive = null; // web/alive.js: hears whether APAD answers
  async function api(path, opts = {}) {
    const r = await fetch(path, { ...opts, headers: { "authorization": "Bearer " + token, "content-type": "application/json", ...(opts.headers || {}) } })
      .catch((e) => { throw e instanceof TypeError ? new TypeError(restarting ? restartText : NOT_ANSWERING) : e; }); // the browser's own words ("Failed to fetch") are never shown
    if (alive) alive.heard();
    if (r.status === 401) {
      try { if (tokenSaved) localStorage.removeItem("apad.token"); } catch {}
      tokenSaved = false;
      document.body.classList.add("locked");
      showLogin(token ? "That is not the password for this page." : "");
      throw new Error("unauthorized");
    }
    if (!tokenSaved) { try { localStorage.setItem("apad.token", token); localStorage.removeItem("apad.tokenChanged"); } catch {} tokenSaved = true; }
    if (document.body.classList.contains("locked")) { document.body.classList.remove("locked"); $("login").hidden = true; doFit(); }
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(body.error || r.statusText), { body, status: r.status });
    return r.status === 202 && body.job ? jobEnd(body.job) : body;
  }

  // ---- D123 S10 (G8): this page's own errors go to APAD's local fault list (POST /api/faults; the server keeps only
  // frames of the portal's own files). Only when a frame is on this page's own origin (not an extension's); only the
  // stack frames and the first line of the message, URLs without their query and quoted text blanked, so no page
  // text or user input; at most 10 a minute; it never throws and never reports its own failure ----
  {
    const times = []; let busy = false;
    const noQuery = (s) => s.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`()]*/gi, (u) => u.replace(/[?#][^:]*(?=(:\d+){1,2}$)|[?#].*$/, ""));
    const clean = (s, n) => noQuery(String(s)).replace(/(["'`])(?:(?!\1)[^\n]){0,400}\1/g, "$1…$1").slice(0, n);
    const report = (err, msg) => {
      if (busy) return; busy = true;
      try {
        if (!token) return;
        const stack = err && typeof err.stack === "string" ? err.stack : "";
        // frame lines only (Chrome `    at f (url:1:2)`, Firefox and Safari `f@url:1:2`): a stack's first line repeats the message
        const frames = stack.split("\n").filter((l) => /^\s*at\s.*:\d+:\d+\)?\s*$/.test(l) || /^[^\s@]*@\S+:\d+:\d+\s*$/.test(l)).slice(0, 30).map((l) => noQuery(l.trim()).slice(0, 400));
        if (!frames.some((l) => l.includes(location.origin + "/"))) return;
        const now = Date.now(); while (times.length && now - times[0] > 60000) times.shift();
        if (times.length >= 10) return;
        times.push(now);
        const name = err && typeof err.name === "string" && /^[A-Za-z]{1,60}$/.test(err.name) ? err.name : undefined;
        const message = clean(String((err && typeof err.message === "string" && err.message) || msg || "").split("\n")[0], 300) || "(no message)";
        window.fetch("/api/faults", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ message, stack: frames.join("\n"), ...(name ? { name } : {}) }) }).catch(() => {});
      } catch {} finally { busy = false; }
    };
    window.addEventListener("error", (e) => report(e.error, e.message));
    window.addEventListener("unhandledrejection", (e) => report(e.reason, ""));
  }

  // ---- terminal ----
  const pageGround = () => { const c = getComputedStyle(document.documentElement).getPropertyValue("--page").trim(); return { background: c, cursorAccent: c }; };
  const term = new Terminal({
    allowProposedApi: true, // unicode11
    cursorBlink: false,
    fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace',
    fontSize: matchMedia("(max-width: 720px)").matches ? 12 : 14,
    scrollback: 10000,
    theme: {
      ...pageGround(), foreground: "#d6dde6", cursor: "#d6dde6", // D3a: the page it lies on; content colours unchanged but brightBlack, which was too dark to read
      selectionBackground: "#2c3a50", selectionForeground: "#eef2f7",
      black: "#1c2128", red: "#ff7b72", green: "#3fb950", yellow: "#d29922", blue: "#58a6ff",
      magenta: "#bc8cff", cyan: "#39c5cf", white: "#b1bac4",
      brightBlack: "#8a97a8", brightRed: "#ffa198", brightGreen: "#56d364", brightYellow: "#e3b341",
      brightBlue: "#79c0ff", brightMagenta: "#d2a8ff", brightCyan: "#56d4dd", brightWhite: "#f0f6fc",
    },
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new Unicode11Addon.Unicode11Addon());
  term.unicode.activeVersion = "11";
  term.loadAddon(new WebLinksAddon.WebLinksAddon((_e, uri) => window.open(uri, "_blank", "noopener,noreferrer")));
  term.open($("term"));
  // Renderer: DOM by default. The WebGL renderer (addon 0.19) can paint blank or garbled at devicePixelRatio 2 in
  // a headless Chromium-family browser, so it is opt-in: ?renderer=webgl (remembered; ?renderer=dom reverts).
  let renderer = "dom";
  try { renderer = qs.get("renderer") || localStorage.getItem("apad.renderer") || "dom"; localStorage.setItem("apad.renderer", renderer); } catch {}
  if (renderer === "webgl") {
    try {
      const gl = new WebglAddon.WebglAddon();
      gl.onContextLoss(() => gl.dispose());
      term.loadAddon(gl);
    } catch { /* DOM renderer fallback */ }
  }
  matchMedia("(max-width: 720px)").addEventListener("change", () => { term.options.theme = { ...term.options.theme, ...pageGround() }; }); // a phone's page has another ground
  window.apad = { term }; // console/debug handle

  let ws = null, current = null, wantOpen = false, retry = null;

  const send = (bytes) => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(bytes); };

  // ---- terminal query replies (QA-01) ----
  // xterm.js answers queries (DA, DSR/CPR, DECRQM, OSC colour, DECRQSS, size reports) by "typing" the
  // reply. Replies must reach the program exactly once per query: never for queries inside a replay
  // (asked long ago), and only from the one viewer the server names responder (several tabs).
  let replaying = false, responder = true, replayed = null; // replayed: the connection whose session stands in the terminal
  const suppress = () => replaying || !responder;
  const P = term.parser;
  for (const id of [{ final: "c" }, { prefix: ">", final: "c" }, { prefix: "=", final: "c" }, { final: "n" }, { prefix: "?", final: "n" },
    { intermediates: "$", final: "p" }, { prefix: "?", intermediates: "$", final: "p" }])
    P.registerCsiHandler(id, () => suppress());
  P.registerCsiHandler({ final: "t" }, (params) => suppress() && [11, 13, 14, 15, 16, 18, 19, 20, 21].includes(+params[0]));
  for (const n of [4, 10, 11, 12]) P.registerOscHandler(n, (data) => suppress() && data.includes("?"));
  P.registerDcsHandler({ intermediates: "$", final: "q" }, () => suppress());
  const sendSize = () => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows })); };

  term.onData((d) => send(enc.encode(ctrlArmed && d.length === 1 ? ctrlOf(d) : d)));
  // onBinary: non-UTF-8 bytes (e.g. some mouse reports) arrive as a binary string, one char per byte
  term.onBinary((d) => { const b = new Uint8Array(d.length); for (let i = 0; i < d.length; i++) b[i] = d.charCodeAt(i) & 255; send(b); });
  term.onResize(() => { sendSize(); sizeHint(); });
  // Shift+Enter: xterm.js sends plain CR; send ESC CR (what `claude /terminal-setup` configures) so
  // Claude Code inserts a newline as it does in a set-up host terminal. Everything else passes untouched.
  // D116: Ctrl+V (Ctrl+Shift+V too) pastes like the browser's own Paste. xterm.js turns it into the ^V byte and
  // cancels the browser's paste, so the program got ^V instead of the text (Claude Code then reads its own computer's
  // clipboard: slowly on Windows, and a different clipboard from a phone or another computer). The key is left to the
  // browser; its paste event goes through xterm.js's paste (bracketed when the program asked). A paste with no text
  // (an image) still sends ^V, so Claude Code's own image paste works. On macOS Ctrl+V stays ^V (Cmd+V pastes).
  const macKeys = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  let pasteKeyAt = -1e9;
  term.attachCustomKeyEventHandler((e) => {
    if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.type === "keydown") send(enc.encode("\x1b\r"));
      return false;
    }
    if (!macKeys && e.ctrlKey && !e.altKey && !e.metaKey && (e.code === "KeyV" || e.key === "v" || e.key === "V")) {
      if (e.type === "keydown") { const at = pasteKeyAt = performance.now(); setTimeout(() => { if (pasteKeyAt === at) { pasteKeyAt = -1e9; send(enc.encode("\x16")); } }, 400); } // no paste event came: ^V as before
      return false; // not handled by xterm.js and not cancelled: the browser fires its paste event
    }
    return true;
  });
  // Windows' console layer drops the bracketed-paste marks before the program reads them, so a pasted line break there
  // would be Enter (Claude Code sends the first line): the portal types text itself, line breaks as Claude Code's
  // new-line key (ESC CR, as Shift+Enter). Elsewhere xterm.js pastes (marked when the program asked).
  const winPaste = () => knownOs === "windows";
  const pasteText = (t) => { if (!t) return; if (winPaste()) send(enc.encode(t.replace(/\r\n|\r|\n/g, "\x1b\r"))); else term.paste(t); };
  $("term").addEventListener("paste", (e) => {
    const cd = e.clipboardData, t = cd && cd.getData("text/plain"), byKey = performance.now() - pasteKeyAt < 1000;
    pasteKeyAt = -1e9;
    if (t) { if (winPaste()) { e.preventDefault(); e.stopPropagation(); pasteText(t); } return; } // else xterm.js pastes it
    const files = filesOf(cd);
    if (files.length) { e.preventDefault(); e.stopPropagation(); attachFiles(files); return; }
    if (!byKey) return;
    e.preventDefault(); e.stopPropagation();
    send(enc.encode("\x16"));
  }, true);
  // D117: files pasted, dropped on the terminal or picked with Attach go to the server, which keeps them a day in a
  // private temporary folder under their own names; their paths are pasted into the session as a terminal does for a
  // dropped file. Claude Code attaches a pasted image path as [Image #N] and reads any other file when it needs it.
  // (Claude Code's own ^V reads only the clipboard of the computer that runs APAD.)
  function filesOf(dt) {
    if (!dt) return [];
    const out = [...(dt.files || [])];
    if (!out.length) for (const i of dt.items || []) if (i.kind === "file") { const f = i.getAsFile(); if (f) out.push(f); }
    return out;
  }
  async function attachFiles(files) {
    const sid = current && current.id; if (!sid || !files.length) return;
    topnote(esc(files.length === 1 ? "Attaching the file…" : `Attaching ${files.length} files…`));
    const paths = [];
    try {
      for (const f of files) {
        const r = await api(`/api/paste-file?id=${encodeURIComponent(sid)}&name=${encodeURIComponent(f.name || "")}`, { method: "POST", headers: { "content-type": f.type || "application/octet-stream" }, body: f });
        paths.push(/\s/.test(r.path) ? `"${r.path}"` : r.path);
      }
      topnote("");
    } catch (err) { if (err.message !== "unauthorized") topnote(esc("The file could not be attached: " + err.message), [{ label: "OK", quiet: true, run: () => topnote("") }], "bad"); }
    if (!paths.length || !current || current.id !== sid) return;
    const text = paths.join(" ") + " ";
    send(enc.encode(winPaste() ? text : "\x1b[200~" + text + "\x1b[201~")); // marked: Claude Code attaches only a pasted image path
    term.focus();
  }
  $("term").addEventListener("dragover", (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
  $("term").addEventListener("drop", (e) => { const f = filesOf(e.dataTransfer); if (f.length) { e.preventDefault(); attachFiles(f); } });
  const pickFiles = () => { if (!panel.isLost()) $("attach-file").click(); }; $("attach").onclick = pickFiles; // on a phone it stands behind the dots
  $("attach-file").onchange = () => { const f = [...$("attach-file").files]; $("attach-file").value = ""; attachFiles(f); };

  // ---- touch scrolling (D89) ----
  // xterm.js 6.0 has no touch scrolling of its own (a finger drag over the terminal did nothing). A drag
  // means what the wheel means: the screen history when the terminal keeps one; when the program takes
  // the mouse or draws full-screen, wheel events through xterm.js, which reports them (or sends arrow
  // keys) exactly as for a real wheel — nothing here decides what the program gets.
  (() => {
    const el = $("term");
    let tid = null, x = 0, y = 0, startY = 0, lastT = 0, acc = 0, v = 0, moved = false, raf = 0;
    const screen = () => el.querySelector(".xterm-screen");
    const cellH = () => { const s = screen(); return (s && s.clientHeight / term.rows) || 17; };
    const scrollPx = (px) => { // px > 0: the finger went down = towards older lines
      acc += px / cellH();
      let n = Math.trunc(acc); if (!n) return; acc -= n;
      if (term.modes.mouseTrackingMode === "none" && term.buffer.active.type !== "alternate") { term.scrollLines(-n); return; }
      const s = screen(); if (!s) return;
      const dir = n > 0 ? -1 : 1; n = Math.min(Math.abs(n), 30);
      while (n--) s.dispatchEvent(new WheelEvent("wheel", { deltaY: dir, deltaMode: 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    };
    const stop = () => { if (raf) cancelAnimationFrame(raf); raf = 0; v = 0; };
    const find = (list) => { for (const t of list) if (t.identifier === tid) return t; return null; };
    let hold = 0; const noHold = () => { clearTimeout(hold); hold = 0; }; // D92: press and hold = select + copy
    el.addEventListener("contextmenu", (e) => { if (matchMedia("(pointer: coarse)").matches) e.preventDefault(); });
    el.addEventListener("touchstart", (e) => {
      stop();
      if (e.touches.length !== 1) { tid = null; noHold(); return; }
      const t = e.touches[0]; tid = t.identifier; x = t.clientX; y = startY = t.clientY; lastT = e.timeStamp; acc = 0; moved = false;
      noHold(); hold = setTimeout(() => { hold = 0; if (tid !== null && !moved) { tid = null; openSelect({ x, y }); } }, 550);
    }, { passive: true });
    el.addEventListener("touchmove", (e) => {
      const t = tid === null ? null : find(e.touches); if (!t) return;
      if (e.touches.length !== 1) { tid = null; noHold(); return; } // a second finger: pinch, not a scroll
      if (!moved && Math.abs(t.clientY - startY) < 8 && Math.abs(t.clientX - x) < 8) return; // still a tap or a hold (focus, soft keyboard)
      noHold(); // the finger moved: a scroll, not a hold
      if (e.cancelable) e.preventDefault();
      const dy = t.clientY - y, dt = Math.max(1, e.timeStamp - lastT);
      if (!moved) { moved = true; v = 0; } else v = 0.6 * (dy / dt) + 0.4 * v;
      x = t.clientX; y = t.clientY; lastT = e.timeStamp;
      scrollPx(dy);
    }, { passive: false });
    const end = (e) => {
      noHold();
      if (tid === null || find(e.touches)) return;
      tid = null;
      if (!moved || e.type === "touchcancel" || e.timeStamp - lastT > 80 || Math.abs(v) < 0.3) { v = 0; return; }
      let prev = performance.now(); // a flick keeps going and slows down
      const step = (now) => {
        const dt = Math.min(50, now - prev); prev = now;
        scrollPx(v * dt); v *= Math.exp(-dt / 325);
        raf = Math.abs(v) > 0.03 ? requestAnimationFrame(step) : 0;
      };
      raf = requestAnimationFrame(step);
    };
    el.addEventListener("touchend", end, { passive: true });
    el.addEventListener("touchcancel", end, { passive: true });
  })();

  // ---- phone keyboards (D91) ----
  // Android on-screen keyboards send no key presses for letters: they rewrite the current word in
  // xterm.js's hidden text box at every letter, suggestion and autocorrection. xterm.js 6.0 guesses keystrokes
  // from those rewrites and sends pieces twice or out of order ("sometimes ometimes"). On Android APAD keeps the
  // books itself instead: what the box held when it last sent, and on every change exactly the backspaces and
  // new characters that turn the old text into the new. Real key presses (Enter, Backspace on an empty box, a
  // hardware keyboard, paste) stay with xterm.js. ?ime=apad / ?ime=xterm switch it (remembered), for tests.
  let imeReset = () => {};
  (() => {
    let pref = qs.get("ime"); try { if (pref) localStorage.setItem("apad.ime", pref); else pref = localStorage.getItem("apad.ime"); } catch {}
    window.apad.imeOwn = pref ? pref === "apad" : /Android/i.test(navigator.userAgent);
    const ta = term.textarea; if (!ta) return;
    let sent = "";
    const on = (e) => window.apad.imeOwn && e.target === ta;
    const reset = () => { ta.value = ""; sent = ""; };
    const sync = () => {
      const v = ta.value; if (v === sent) return;
      let i = 0; const n = Math.min(v.length, sent.length);
      while (i < n && v[i] === sent[i]) i++;
      if (i > 0 && /[\ud800-\udbff]/.test(v[i - 1])) i--; // never split a character made of two code units
      const gone = [...sent.slice(i)].length, add = v.slice(i);
      sent = v;
      const out = "\x7f".repeat(gone) + add.replace(/\r?\n/g, "\r");
      if (out) term.input(out, true); // through onData, as typed keys go (sticky Ctrl too)
      if (add.includes("\n") || (sent.length > 4000 && !composing)) reset();
    };
    let composing = false;
    const box = $("term");
    for (const t of ["compositionstart", "compositionupdate", "compositionend"]) box.addEventListener(t, (e) => {
      if (!on(e)) return;
      e.stopPropagation(); // capture phase at the parent: xterm.js's own composition handling never runs
      composing = t !== "compositionend"; if (!composing) sync();
    }, true);
    box.addEventListener("input", (e) => { if (!on(e)) return; e.stopPropagation(); sync(); }, true);
    box.addEventListener("keydown", (e) => {
      if (!on(e)) return;
      if (e.keyCode === 229 || e.isComposing) { e.stopPropagation(); return; } // the keyboard is editing the box: the input event follows
      sync(); // a real key: what the box gained first, then the key itself through xterm.js, then a fresh box
      setTimeout(() => { if (!composing) reset(); }, 0);
    }, true);
    ta.addEventListener("blur", () => { sent = ""; }); // xterm.js empties the box on blur
    imeReset = () => { if (window.apad.imeOwn) { sync(); reset(); } };
  })();

  // ---- select + copy (D92) ----
  // xterm.js 6.0 selects only with a mouse drag (and only with Shift while the program takes the mouse, as Claude
  // Code does), so a phone could not select at all. "Select" (key bar) or a press-and-hold on the terminal shows the
  // session's text as plain page text at the same place, where the phone's own handles and Copy menu work.
  // A snapshot: the session keeps running behind it; Done (or Esc) goes back.
  function openSelect(at) {
    const b = term.buffer.active; if (!b) return;
    let v = $("selview");
    if (!v) {
      v = document.createElement("div"); v.id = "selview"; v.hidden = true;
      v.innerHTML = '<div class="sv-bar"><span></span><button type="button" class="sv-all">All</button><button type="button" class="sv-copy primary">Copy</button><button type="button" class="sv-done">Done</button></div><pre tabindex="-1"></pre>';
      $("main").append(v);
      const pre = v.querySelector("pre");
      v.querySelector(".sv-done").onclick = closeSelect;
      v.querySelector(".sv-all").onclick = () => { const r = document.createRange(); r.selectNodeContents(pre); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
      v.querySelector(".sv-copy").onclick = () => copySelection();
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !v.hidden) closeSelect(); }); // focus stays where it was
    }
    // a press-and-hold: the terminal cell under the finger, taken BEFORE anything opens or moves
    const scr = term.element.querySelector(".xterm-screen"), sr = scr.getBoundingClientRect(), cellH = scr.clientHeight / term.rows, cellW = sr.width / term.cols;
    const cell = at ? { row: b.viewportY + Math.floor((at.y - sr.top) / cellH), col: Math.floor((at.x - sr.left) / cellW) } : null;
    selWasFocused = document.activeElement === term.textarea;
    const pre = v.querySelector("pre"), lines = [], wrapped = [];
    for (let i = 0; i < b.length; i++) { const l = b.getLine(i); lines.push(l ? l.translateToString(true) : ""); wrapped.push(!!(l && l.isWrapped)); }
    while (lines.length > b.viewportY + term.rows && !lines[lines.length - 1]) { lines.pop(); wrapped.pop(); }
    selRows = { lines, wrapped }; selHay = null;
    const sid = current && current.id; // D94: the session's own text, for what is copied (asked once per opening)
    if (sid) api("/api/session-text?id=" + encodeURIComponent(sid)).then((r) => { if (current && current.id === sid && !$("selview").hidden) selHay = hayOf(r.texts || []); }).catch(() => {});
    const cs = getComputedStyle(term.element.querySelector(".xterm-rows") || term.element);
    // the text sits exactly where the terminal's does (the bar is at the bottom), so nothing moves under the finger
    const tb = $("term"), bar = v.querySelector(".sv-bar");
    pre.style.padding = `${tb.offsetTop + (sr.top - tb.getBoundingClientRect().top)}px 0 0 ${tb.offsetLeft + (sr.left - tb.getBoundingClientRect().left)}px`;
    pre.style.fontFamily = term.options.fontFamily; pre.style.fontSize = term.options.fontSize + "px"; pre.style.lineHeight = cellH + "px"; pre.style.letterSpacing = cs.letterSpacing;
    pre.textContent = lines.join("\n");
    // the key bar's Copy does the copying (it is on screen anyway); the view has its own only when the bar is hidden
    const barShown = getComputedStyle($("keys")).display !== "none";
    v.querySelector(".sv-copy").hidden = barShown;
    v.querySelector(".sv-bar span").textContent = barShown ? "Select text, then Copy below" : "Select text, then Copy";
    $("keys").querySelector('[data-k="select"]').classList.add("on");
    v.classList.remove("bar-top"); v.hidden = false; document.body.classList.add("selecting");
    // a word held where the bar would sit (the terminal's last rows) must not end up behind it: the bar goes to the top then
    const barTop = !!at && at.y > bar.getBoundingClientRect().top - cellH;
    v.classList.toggle("bar-top", barTop);
    if (barTop) pre.style.paddingTop = parseFloat(pre.style.paddingTop) + bar.offsetHeight + "px"; // the first lines stay reachable below it
    pre.style.paddingBottom = bar.offsetHeight + "px"; // room to scroll: the last lines above a bottom bar, the same place under a top one
    pre.scrollTop = b.viewportY * cellH + (barTop ? bar.offsetHeight : 0);
    if (cell && cell.row >= 0 && cell.row < lines.length && cell.col >= 0) { // start with the word in that cell
      const line = lines[cell.row], col = Math.min(cell.col, Math.max(0, line.length - 1));
      if (line && /\S/.test(line[col] ?? "")) {
        let a = col, z = col + 1;
        while (a > 0 && /\S/.test(line[a - 1])) a--;
        while (z < line.length && /\S/.test(line[z])) z++;
        let off = 0; for (let i = 0; i < cell.row; i++) off += lines[i].length + 1;
        const node = pre.firstChild, r = document.createRange();
        if (node) { r.setStart(node, off + a); r.setEnd(node, off + z); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
      }
    }
  }
  let selWasFocused = false;
  // ---- D94: what Copy puts on the clipboard (the key bar's Copy and the phone's own Copy alike) ----
  // The view shows one line per terminal row. A row the terminal itself wrapped joins the next with nothing (exact).
  // Claude Code breaks its own lines (real line breaks, indented), so those are taken from the session's transcript:
  // the selection is looked up there ignoring spaces, line breaks and markdown marks, and the original text (its true
  // spaces and line breaks) is copied. Rows not found there stay as they are: never a guess.
  let selRows = null, selHay = null;
  const IGN = /[\s`*_#>●⎿❯✻│─•·⏺]/;
  function squash(t) { let q = ""; const map = []; for (let i = 0; i < t.length; i++) if (!IGN.test(t[i])) { q += t[i]; map.push(i); } return { q, map }; }
  function hayOf(texts) { const all = texts.join("\u0001"), sq = squash(all); return { all, ...sq }; }
  /** The original text behind rows `rows` (joined), or null when they are not one piece of one message. */
  function fromTranscript(rows) {
    const want = squash(rows.join("\n")).q;
    if (!selHay || !want) return null;
    // R10-06: every place it occurs; places that would give different text (the same words once on two lines,
    // once on one) make it ambiguous → not mended (copied as shown)
    let res = null;
    for (let at = selHay.q.indexOf(want), n = 0; at >= 0 && n < 50; at = selHay.q.indexOf(want, at + 1), n++) {
      const t = originalAt(at, want.length, rows); if (t === null) continue;
      if (res !== null && t !== res) return null;
      res = t;
    }
    return res;
  }
  function originalAt(at, len, rows) {
    let a = selHay.map[at]; const z = selHay.map[at + len - 1] + 1, all = selHay.all;
    if (all.slice(a, z).includes("\u0001")) return null;
    if (/^\s/.test(rows[0])) { let b = a; while (b > 0 && /[ \t]/.test(all[b - 1])) b--; if (b === 0 || all[b - 1] === "\n" || all[b - 1] === "\u0001") a = b; } // the row's own indentation was selected: the true one (only at a line's start)
    let fence = (all.slice(Math.max(0, all.lastIndexOf("\u0001", a) + 1), a).match(/^\s*```/gm) || []).length % 2 === 1;
    const out = [];
    for (const line of all.slice(a, z).split("\n")) {
      if (/^\s*```[\w+.-]*\s*$/.test(line)) { fence = !fence; continue; } // the screen shows no fences
      out.push(fence ? line : line.replace(/\*\*/g, "").replace(/`([^`\n]+)`/g, "$1"));
    }
    return out.join("\n");
  }
  /** The view's selection as it should be copied ("" = nothing selected in the view). */
  function selectedText() {
    const v = $("selview"), pre = v && v.querySelector("pre"), s = getSelection();
    if (!pre || v.hidden || !s || !s.rangeCount || !pre.contains(s.anchorNode)) return "";
    const r = s.getRangeAt(0), raw = s.toString(); if (!raw) return "";
    if (!selRows || !raw.includes("\n")) return raw;
    const pr = document.createRange(); pr.selectNodeContents(pre); pr.setEnd(r.startContainer, r.startOffset);
    let row = (pr.toString().match(/\n/g) || []).length;
    const rows = []; // logical rows: the terminal's own wraps joined
    raw.split("\n").forEach((t, i) => { if (i && selRows.wrapped[row + i]) rows[rows.length - 1] += t; else rows.push(t); });
    const out = [];
    for (let i = 0; i < rows.length;) { // the longest run of rows that is one piece of one message, else the row as it is
      if (!/\S/.test(rows[i])) { out.push(rows[i]); i++; continue; } // a blank row stays (between messages too)
      let j = i, best = null;
      // a blank row never ends a run (R10-09: the blank row between two messages was swallowed)
      for (let k = i; k < rows.length; k++) { if (!/\S/.test(rows[k])) continue; const t = fromTranscript(rows.slice(i, k + 1)); if (t === null) break; best = t; j = k; }
      // a row alone is taken as written (without the screen's glyphs) only when it is long enough not to be found by chance
      if (best === null || (j === i && squash(rows[i]).q.length < 12)) { out.push(rows[i]); i++; } else { out.push(best); i = j + 1; }
    }
    const t = out.join("\n");
    return squash(t).q === squash(rows.join("\n")).q ? t : rows.join("\n"); // the same characters as selected, or no change
  }
  document.addEventListener("copy", (e) => { // the phone's own Copy menu, Ctrl+C, the browser's copy command
    const t = selectedText(); if (!t || !e.clipboardData) return;
    e.clipboardData.setData("text/plain", t); e.preventDefault();
  });
  /** Copy what is selected in the view and close it; nothing selected: say so (key bar: just close). */
  async function copySelection(fromBar = false) {
    const v = $("selview"), pre = v && v.querySelector("pre"); if (!pre) return;
    const t = selectedText();
    const say = (m) => { v.querySelector(".sv-bar span").textContent = m; };
    if (!t) { if (fromBar) closeSelect(); else say("Select some text first (press and hold a word), or All"); return; }
    try { await navigator.clipboard.writeText(t); } catch { if (!document.execCommand("copy")) { say("This browser did not allow copying: use its own Copy"); return; } }
    closeSelect();
    const k = $("keys").querySelector('[data-k="select"]'), was = k.textContent; // a short ✓ where the finger is
    k.innerHTML = ic("tick"); k.title = `Copied ${t.length} characters`; setTimeout(() => { k.textContent = was; k.title = "Select and copy text (or press and hold on the terminal)"; }, 1500);
  }
  function closeSelect() { const v = $("selview"); if (!v || v.hidden) return; v.hidden = true; document.body.classList.remove("selecting"); $("keys").querySelector('[data-k="select"]').classList.remove("on"); getSelection().removeAllRanges(); if (selWasFocused) term.focus(); }
  window.apad.openSelect = openSelect; window.apad.closeSelect = closeSelect;
  window.apad.attachId = (id) => { const s = lastSessions.find((x) => x.id === id); if (s) attach(s); return !!s; }; window.apad.terminalReady = () => !!ws && replayed === ws; // tests

  // ---- touch key bar (QA-03): sends exactly the bytes the hardware key would ----
  let ctrlArmed = false;
  function ctrlOf(d) {
    setCtrl(false);
    const c = d.charCodeAt(0);
    if (/[a-z]/i.test(d)) return String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31);
    const map = { "@": 0, " ": 0, "[": 27, "\\": 28, "]": 29, "^": 30, "_": 31, "?": 127, "2": 0, "3": 27, "4": 28, "5": 29, "6": 30, "7": 31, "8": 127 };
    return d in map ? String.fromCharCode(map[d]) : String.fromCharCode(c);
  }
  function setCtrl(on) { ctrlArmed = on; $("key-ctrl").classList.toggle("on", on); $("key-ctrl").setAttribute("aria-pressed", String(on)); }
  const ARROW = { up: "A", down: "B", right: "C", left: "D" };
  function barKey(k) {
    imeReset(); // the keyboard's word is done: a key from the bar starts a fresh one
    if (k === "ctrl") { setCtrl(!ctrlArmed); return; }
    if (k === "paste") {
      setCtrl(false);
      const done = (t) => pasteText(t); // as a real paste
      const text = () => { if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(done, () => done(prompt("Paste text"))); else done(prompt("Paste text")); };
      // D117: an image on the clipboard is attached (its path), text pasted as text
      if (navigator.clipboard && navigator.clipboard.read) navigator.clipboard.read().then(async (items) => {
        for (const it of items) { if (it.types.includes("text/plain")) break; const ty = it.types.find((x) => /^image\//.test(x)); if (ty) { const b = await it.getType(ty); attachFiles([new File([b], "pasted." + ty.split("/")[1], { type: ty })]); return; } }
        text();
      }, text);
      else text();
      return;
    }
    if (k === "hide") { setKeysPref(false); return; }
    if (k === "select") { setCtrl(false); const v = $("selview"); if (v && !v.hidden) copySelection(true); else openSelect(); return; }
    let b;
    if (ARROW[k]) b = ctrlArmed ? `\x1b[1;5${ARROW[k]}` : (term.modes.applicationCursorKeysMode ? "\x1bO" : "\x1b[") + ARROW[k];
    else b = { esc: "\x1b", tab: "\t", stab: "\x1b[Z", enter: "\r" }[k];
    setCtrl(false);
    if (b) send(enc.encode(b));
  }
  // pointerdown default = focus change → would steal focus from xterm and close the soft keyboard
  $("keys").addEventListener("pointerdown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
  $("keys").addEventListener("mousedown", (e) => e.preventDefault());
  $("keys").addEventListener("click", (e) => { const b = e.target.closest("button[data-k]"); if (b && !b.getAttribute("aria-disabled")) barKey(b.dataset.k); });
  const autoKeys = () => matchMedia("(pointer: coarse), (max-width: 720px)").matches;
  function setKeysPref(on) { try { localStorage.setItem("apad.keys", on ? "1" : "0"); } catch {} applyKeys(); }
  function applyKeys() {
    let pref = null; try { pref = localStorage.getItem("apad.keys"); } catch {}
    const show = pref === null ? autoKeys() : pref === "1";
    document.body.classList.toggle("keys-on", show);
    doFit();
  }
  matchMedia("(pointer: coarse), (max-width: 720px)").addEventListener("change", applyKeys);

  let fitTimer = null;
  const doFit = () => { clearTimeout(fitTimer); fitTimer = setTimeout(() => { try { fit.fit(); } catch {} }, 30); };
  new ResizeObserver(doFit).observe($("main"));
  applyKeys();

  // ---- banner (ended / interrupted / reconnecting) ----
  /** `bad`: APAD itself does not answer, in the red it is said in everywhere */
  function banner(text, action, bad) {
    const b = $("banner"); b.classList.toggle("n-bad", !!bad);
    b.replaceChildren();
    if (!text) { b.hidden = true; return; }
    const span = document.createElement("span"); span.textContent = text; b.append(span);
    if (action) b.append(btn("banner-act", esc(action.label), action.label, action.run));
    b.hidden = false;
  }
  // QC-13: a human reason where it can be known (the code stays in the row tooltip)
  function exitReason(s) { // the server words it (QC-13): closed by you / stopped (SIGTERM) / finished / exited with code N
    return `ended — ${s.endReason || (s.exitCode == null ? "ended" : `exited with code ${s.exitCode}`)}`;
  }
  const START_OK = "Solved. Claude Code can start again.";
  /** a new session where this one ended; null = it was in no project of the list */
  const startAgain = (s) => { const p = s && projOf(s.path); return p ? { label: "New session", run: () => { startSolved = null; renderGetStarted(); startSession(p); } } : null; };
  const endLooked = new Set(), endFile = new Set(); // sessions that ended at once: what Claude Code can read was looked at since; it could not read a file of its own
  function endedBanner(s) {
    if (s && s.mode === "task") { // QE-05/09/14: tasks are worded as tasks, failures offer "check again"
      if (s.running) { banner(`task running: ${s.name}`, { label: "Cancel task", run: async () => { try { await api(`/api/sessions/${s.id}/kill`, { method: "POST" }); } catch {} } }); return; }
      const ok = s.exitCode === 0 && !s.closedByUser && s.endReason === "finished";
      // QG-16: an installer that "succeeds" without leaving a working Claude Code says so, with the next step
      const noClaude = ok && s.taskId === "install-claude" && info.claude && !["ok", "rejects-flags"].includes(info.claude.state);
      banner(noClaude ? `The installer finished, but APAD still cannot use Claude Code (${info.claude.detail || info.claude.state}). Open APAD menu → Check APAD: it shows where Claude Code was installed, and "Use this one" if APAD can see it.` : ok ? `task finished: ${s.name}` : `task ${s.endReason === "closed by you" ? "cancelled" : "failed"}: ${s.name}${s.endReason && s.endReason !== "closed by you" ? ` (${s.endReason})` : ""}`,
        { label: "Check again", run: () => { openMenu(); } });
      return;
    }
    if (!s || s.running) { banner(""); return; }
    if (s.quickExit && s.state === "ended" && !(s.reached && s.canResume)) { // R12: Claude Code stopped right away (after a message had reached it, Resume goes on with the conversation)
      // QG-15: point to Health only when Health has something to say; otherwise say what APAD knows
      if (!endLooked.has(s.id)) { endLooked.add(s.id); api("/api/claude?fresh=1").then((x) => { setInfo({ ...info, claude: x }); if (current && current.id === s.id) endedBanner(current); }).catch(() => {}); } // what keeps it from starting can have come since APAD looked
      const c = info.claude || {}, healthSays = c.state !== "ok" || (c.reduced || []).length || c.settingsIssue || c.configDirIssue || c.statusLineBlocked;
      // the start page says it, with its button; here only where that cannot be shown, or was put away once it was solved
      if (startSolved) { banner(""); return; }
      if (!c.settingsFix && endFile.has(s.id)) { banner(START_OK, startAgain(s)); return; }
      if (c.settingsFix) { endFile.add(s.id); getStartedDismissed = ""; renderGetStarted(); banner($("getstarted").hidden ? "Claude Code cannot read one of its files, so this session ended." : "", { label: "Open Check APAD", run: () => openMenu("health") }); return; }
      banner(`Claude Code stopped right away${s.reduced ? " (even without APAD's extras)" : ""} (${exitReason(s)}) — its last output is above.${healthSays ? " APAD menu → Check APAD shows what is wrong." : ""}`,
        s.reduced ? { label: "Check APAD", run: () => openMenu() } : { label: "Retry without APAD's extras", run: async () => { try { fit.fit(); const r = await api(`/api/sessions/${s.id}/retry-reduced`, { method: "POST", body: JSON.stringify({ cols: term.cols, rows: term.rows }) }); attach(r.session); } catch (e) { alert(e.message); } } });
      return;
    }
    const what = s.state === "interrupted" ? "interrupted (APAD restarted)" : `${exitReason(s)}`;
    banner(`session ${what}${s.hasScreen === false ? " — no saved screen" : ""}${!s.canResume && s.resumeWhy ? ` — ${s.resumeWhy}` : ""}`,
      s.canResume ? { label: "Resume", run: () => resumeSession(s) } : null);
  }

  const sessionTitle = (s) => s.label || s.name;
  // ---- the bar above the page (web/panel.js draws it): the open session, what needs a word about it, and its menu (D95-D97) ----
  const gitOdd = (g) => g.state === "behind" || g.state === "diverged" || !!g.reach || !!g.movedElsewhere;
  /** a project's git state in a few words; the menu's line leads to the whole sentence */
  const gitWords = (g) => (g.state === "diverged" ? "New work here and on its server: to be combined" : g.state === "behind" ? "A newer version is on its server" : g.reach ? "Its server did not answer" : g.state === "up-to-date" ? "Up to date with its server" : g.state === "ahead" ? "Saved here, not sent to its server yet" : g.state === "busy" ? "Something is in progress" : "Cannot be compared with a server");
  const pageGit = () => { const g = current && current.running ? gitStates.get(pkey(current.path)) : null; return g && g.short ? g : null; };
  const pageOthers = () => (current && current.running && current.mode !== "task" ? othersFor(current.path, current.id) : { here: [], machine: [], moved: null, n: 0 });
  const othersWords = (o) => { const n = o.here.length + o.machine.length; return n === 1 ? "Another session works here" : n ? `${n} other sessions work here` : "Someone else works on this"; };
  /** at work here without this APAD: one's own sessions stand in the panel, and need no word in the bar */
  const strangers = (o) => o.machine.length > 0 || !!o.moved;
  /** what stands in the bar: null = no session is open; `warn`: what needs a word, the weightiest first */
  function pageNow() {
    const s = current; if (!s) return null; const p = s.mode !== "task" && !!projOf(s.path), g = pageGit(), o = pageOthers(), stuck = !(info.claude && info.claude.usable); // "works in part" is the lightest word, "sign in again" the weightiest
    return { name: s.name, title: s.title || (p ? "New session" : ""), project: p, state: panel.needs(s), away: s.mode === "task" ? null : awayAt(s.path, s.away, "session", s.running && s.refused), warn: [stuck ? gsWaits : "", strangers(o) ? othersWords(o) : "", g && gitOdd(g) && (!g.movedElsewhere || g.state === "behind" || g.state === "diverged") ? gitWords(g) : "", stuck ? "" : gsWaits].filter(Boolean) };
  }
  /** the open session's own numbers first, then Remote Control, git and who else is at work: a line says it, a press says more or does it */
  function pageMenu() {
    const s = current; if (!s) return null; const su = usage && usage.sessions[s.id], rc = s.running ? s.rc : null, g = pageGit(), o = pageOthers();
    const cost = su && su.costUsd != null ? `${money(su.costUsd)}${usage.billing === "api" ? " on your API key" : ", not billed"}` : "";
    const phone = matchMedia("(max-width: 720px)").matches, on = document.body.classList.contains("keys-on"), keys = { id: "keys", label: on ? "Hide the keys" : "Show the keys", sub: "Esc, Tab, arrows and more", run: () => setKeysPref(!on) };
    return { label: "This session", of: s.id, items: [
      ...(phone && s.running ? [{ label: "Attach files", sub: "Pictures or any other file, for this session", run: pickFiles }] : []), ...(phone ? [keys] : []),
      { label: (su && su.model) || "Model not known yet", sub: su && (su.ctxPct != null || cost) ? [su.ctxPct == null ? "" : `Context ${pct(su.ctxPct).replace("%", " %")} full`, cost].filter(Boolean).join(" · ") : "Context and cost come with the first answer", run: openUsageBox },
      ...(s.running && s.mode !== "task" && !s.away ? [{ label: "I'm away", sub: `For the whole project. ${AWAY_HERE[s.refused] || AWAY_HERE.none}`, run: () => sayAway(s.path, true, "session") }] : []),
      ...(gsWaits ? [{ label: "Get started", sub: gsWaits, tone: "warn", run: () => { gsOpen = true; renderGetStarted(); } }] : []),
      ...(o.n ? [{ label: "Others at work", sub: othersWords(o), tone: strangers(o) ? "warn" : "", run: othersNote }] : []),
      ...(g ? [{ label: "Git", sub: gitWords(g), tone: gitOdd(g) ? "warn" : "", run: () => { fixFresh("note", g.path); gitNote(g); } }] : []),
      ...(rc ? [{ label: "Remote Control", sub: !rc.on ? "Off for this session" : rc.link ? "On: use it in the Claude app" : "Asked for, not connected yet", run: () => rcSay(rc) }] : []), ...(phone ? [] : [keys]) ] };
  }
  // ---- D146: nobody is here: the questions of a project's sessions are refused. The server says where (`away` of a project and of a session);
  // one press ends it, the other begins it, and the page shows what the server answered. Other folders of the same project follow with its next word ----
  let awayBusy = false, awayNo = { path: "", at: "", text: "", on: false }; const AWAY_OK = awayNo; // `at`: where the press was that failed: its reason stands there alone
  // What is refused the server says too (`refused`): "all", "risky" = only what the checks of risky steps would ask, "none". Of a project: the least of a session started now and of those open there
  const AWAY_LESS = ["none", "risky", "all"], awayLeast = (path) => { const l = [projOf(path), ...lastSessions.filter((s) => (s.running || !projOf(path)) && s.mode !== "task" && pkey(s.path) === pkey(path))].filter(Boolean).map((x) => AWAY_LESS.indexOf(x.refused)); return AWAY_LESS[l.length ? Math.max(0, Math.min(...l)) : 0]; }; // not known = nothing is promised
  const AWAY_HERE = { all: "This session's questions are refused.", risky: "Only risky steps are refused here.", none: "This session's questions will wait." };
  /** after "You are away": of the open session, of a project (one of its sessions can have more refused than the least), and short, for a project's row: two lines on a phone, its end stands on the project's page */
  const AWAY_SAYS = { session: { risky: ", but only risky steps are refused", none: ", but this session's questions will wait" }, project: { risky: ", but only risky steps are sure to be refused", none: ", but questions here may wait for you" }, row: { risky: ": not all questions are refused", none: ", but you may be asked" } };
  const awaySays = (a, refused, where) => { if (!a) return ""; const end = where === "row" ? "" : awayEnd(a); return refused === "all" ? `You are away: questions are refused${end}` : `You are away${end}${AWAY_SAYS[where][refused] || AWAY_SAYS[where].none}`; };
  const awayEnd = (a) => { if (a.until == null) return ""; const days = Math.round((new Date(a.until).setHours(0, 0, 0, 0) - new Date(now()).setHours(0, 0, 0, 0)) / 86400e3); return ` until ${clock(a.until, days < 1 ? undefined : days < 7 ? { weekday: "short" } : { month: "short", day: "numeric" })}`; };
  /** why the press there failed, until what it was to change is so by other means: an end time passed, another page, the person's own words */
  const awayWhy = (path, at, away) => { if (awayNo.at !== at || awayNo.path !== pkey(path)) return ""; if (awayNo.on === !!away) awayNo = AWAY_OK; return awayNo.text; };
  /** for web/panel.js: the words where somebody is away ("" = nobody is), why a press there failed, and the press. `at`: under the bar ("session"), on the project's page ("project"), or nothing: in its row */
  const awayAt = (path, away, at, own) => ({ says: awaySays(away, own || (away && awayLeast(path)), own ? "session" : at ? "project" : "row"), no: awayWhy(path, at, away), busy: awayBusy, run: () => sayAway(path, false, at) });
  const awayDraw = () => { panel.draw(); if ($("launch").open && launchProject) renderLaunchAway(launchProject); };
  async function sayAway(path, on, at) {
    if (awayBusy) return; awayBusy = true; awayNo = AWAY_OK; awayDraw();
    try {
      const r = await api("/api/projects/away", { method: "POST", body: JSON.stringify({ path, on }) }), same = (x) => [path, r.path].some((y) => pkey(x) === pkey(y));
      for (const x of [...lastProjects.projects, ...lastSessions, ...(current ? [current] : [])]) if (same(x.path)) x.away = r.away; projectsAnew();
    } catch (e) { if (e.message === "unauthorized") {} else if (at === "session" && on) actionTopnote(esc(e.message), [{ label: "I'm away", run: () => { setInfo(info); sayAway(path, on, at); } }]), actionNote.away = pkey(path); /* the menu it was pressed in is shut */ else awayNo = { path: pkey(path), at, text: e.message, on }; }
    awayBusy = false; awayDraw();
  }
  function rcSay(rc) {
    if (rc.on && rc.link) { if (/^https:\/\//.test(rc.link)) window.open(rc.link, "_blank", "noopener"); return; }
    const more = rc.own ? "Remote Control: chosen by this session's own options" : rc.on ? `Remote Control was asked for, as "${rc.name}", and is not connected (yet); Claude Code says why in the session` : `Remote Control is off for this session: ${rc.why}`;
    actionTopnote(`${esc(more)}.`, rc.on ? [] : [{ label: "Settings", run: () => openMenu("settings") }]);
  }
  function othersNote() {
    const s = current; if (!s) return; const o = othersFor(s.path, s.id), L = othersLines(o), first = L.find((x) => x.open); if (!L.length) return;
    actionTopnote(L.map((x) => esc(x.text)).join("<br>"), [...(first ? [{ label: "Open it", run: () => attach(first.open) }] : []), ...(o.moved && (gitStates.get(pkey(s.path)) || {}).canUpdate ? [{ label: "Get the newer version", run: () => gitUpdate(s.path) }] : [])]);
  }
  // D96: each project's git state (pushed by the server), the chip for the open session's project, the launch dialog's line
  const gitStates = new Map();
  const pkey = (p) => String(p || "").replace(/[\\/]+$/, "");
  function setGit(g) { if (!g || !g.path) return; gitStates.set(pkey(g.path), g); renderParallel(); if (actionNote && actionNote.git === pkey(g.path)) gitNote(g); if ($("launch").open && launchProject && pkey(launchProject.path) === pkey(g.path)) { launchLooks.delete("git"); renderLaunchGit(g); } }
  /** git's line as a note: with each news of that project it is said anew; a problem in it as the block it has everywhere */
  function gitNote(g, no = "") { const e = rulesOf(g.path), p = g.problem || (g.state === "unknown" && e && e.fix === GIT_FIX && e.problem); actionTopnote(p ? "" : esc(no || g.text), gitActions(g, p && (no ? { ...p, title: NO_NEWER, text: no } : p), e)); actionNote.git = pkey(g.path); }
  const NO_NEWER = "The newer version did not come in", NEWER_SAYS = "Brings it into this folder. Nothing of yours is overwritten.";
  /** newer work that only has to be brought here: the block with that button */
  const newerEl = (p, run) => { const b = nBtn("Get the newer version", { k: "fix:newer", main: true }, run); b.classList.add("banner-act"); return probEl(p, [], nEl("div", "prob-act", nAct(b, NEWER_SAYS))); };
  function gitActions(g, p, e) {
    const a = [], kind = g.fix || (g.state === "unknown" && e && e.fix), spot = () => fixSpot("note", g.path, kind, { problem: p || {} });
    if (kind || spot()) a.push({ el: spot }); // where git cannot read the folder at all, only the rules files' check says why
    else if (g.canUpdate) a.push({ el: () => newerEl(p || {}, () => { actionNote = null; gitUpdate(g.path); }) });
    a.push({ label: "Check again", quiet: true, run: () => gitRecheck(g.path) }); return a;
  }
  async function gitRecheck(path) { // the fresh answer arrives as a `git` event (the bar and its menu change)
    try { const r = await api("/api/git?force=1&path=" + encodeURIComponent(path)); if (r.git) setGit(r.git); if (r.git && !r.checking) gitNote(r.git); else actionTopnote(r.checking ? "Asking the project's server again… the session's menu (its dots) shows the answer." : "", []); }
    catch (e) { if (e.message !== "unauthorized") actionTopnote(esc(e.message)); } }
  const notDone = (t) => t.replace(/^Not done: /, "").replace(/^./, (c) => c.toUpperCase()); // the block's title says it
  let launchGitSaid = null; // {path, text, at}: why Get the newer version did not go in Project settings, until there is newer word of that project's git
  /** `there`: pressed in Project settings. While they are open on this project, the question and a refusal stand there: a note behind the dialog cannot be pressed */
  async function gitUpdate(path, confirm = false, there = false) {
    const here = () => there && $("launch").open && launchProject && pkey(launchProject.path) === pkey(path); launchGitSaid = null; if (here()) renderLaunchGit(launchGitView);
    try {
      const r = await api("/api/git/update", { method: "POST", body: JSON.stringify({ path, confirm }) });
      if (r.git) setGit(r.git); lookAgain(); if (!here()) actionTopnote("The newer version is here. " + esc(r.git ? r.git.text : ""), []);
    } catch (e) {
      if (e.message === "unauthorized") return;
      if (e.body && e.body.confirm) { if (await ask(e.body.confirm, "Get the newer version now")) await gitUpdate(path, true, there); return; }
      const g = e.body && e.body.git; if (g) setGit(g);
      if (here()) { launchGitSaid = { path, text: notDone(e.message), at: launchGitView && launchGitView.at }; renderLaunchGit(launchGitView); } else if (g && g.fix) gitNote(g, notDone(e.message)); else actionTopnote(esc(e.message));
    }
  }
  const ONLY_HERE = "This project's history is only on this computer (no git server is set up for it)."; let launchGitView = null, onlyHere = false;
  function renderLaunchGit(g) { keepFocus($("launch"), () => { drawLaunchGit(g); launchFixes(); }); }
  /** Project settings: all that is wrong there, one block each, on top; git's stands for whatever waits for it too. The lines below tell only of the rest, in an order that stays */
  let launchLooks = new Set(); const launchSeen = new Set(); // what is still being looked at; the problems this opening of the dialog has shown
  function launchFixes() {
    const box = $("launch-problems"), p = launchProject; if (!p) { box.replaceChildren(); return; }
    if (launchGate && launchGate.gone && pkey(launchGate.path) === pkey(p.path)) { const c = launchCopy && pkey(launchCopy.path) === pkey(p.path) && launchCopy.at && launchCopy.url, a = c && nEl("a", "s-link", "Open the private copy on GitHub"); if (a) { a.href = c; a.target = "_blank"; a.rel = "noopener noreferrer"; } // nothing else of it still holds
      box.replaceChildren(probEl({ sign: "warn", title: "The folder of this project is gone.", text: `It was deleted, moved or renamed.${a ? " What was sent to its private copy is still to be found there." : ""} Put it back where it was, and the project is here again.`, detail: `It was ${p.path}` }, [], a && nEl("div", "prob-act", a))); return; }
    const mine = (v) => (v && pkey(v.path) === pkey(p.path) ? v : {}), g = mine(launchGitView), c = mine(launchCopy), v = mine(launchGate), e = rulesOf(p.path) || {}, out = [], put = (place, kind, problem, of, good, below = false) => { const x = fixSpot(place, p.path, kind, { problem, below }), done = !x && !kind && good && launchSeen.has(of); if (kind) launchSeen.add(of); if (x) out.push(x); else if (done) out.push(nEl("p", "notes-calm", `Solved. ${FIX_DONE[of]}`)); }; // good: looked at, and nothing is wrong any more
    // git's: from the check itself, else from the first of the others that names it
    const newer = g.canUpdate && !g.fix, from = [g.fix && g, e.fix === GIT_FIX && e, !newer && c.fix === GIT_FIX && c].find(Boolean), no = launchGitSaid && launchGitSaid.path === g.path && launchGitSaid.at === g.at && launchGitSaid.text;
    const wait = [c.fix === GIT_FIX && from !== c && "the private copy", e.fix === GIT_FIX && from !== e && "the rules files"].filter(Boolean), waits = wait.length ? ` ${wait.join(" and ").replace(/^./, (x) => x.toUpperCase())} ${wait.join() === "the private copy" ? "waits" : "wait"} for this too.` : "";
    const say = (q) => ({ ...q, ...(no && { title: NO_NEWER }), text: `${no || q.text}${waits}` });
    if (newer && !from) out.push(newerEl(say(g.problem || {}), () => gitUpdate(g.path, false, true)));
    put("launch-git", from && GIT_FIX, from && say(from.problem || {}), GIT_FIX, /^(up-to-date|ahead)$/.test(g.state) && !no);
    if (no && !newer && !from) out.push(probEl({ title: NO_NEWER, text: no }));
    put("launch-copy", c.fix === HISTORY_FIX && c.fix, c.problem, HISTORY_FIX, /^(ok|working)$/.test(c.state));
    // the project's test and APAD's checks: with something wrong in both, one box with two entries, what protects first, and the promise once below them
    const two = !!v.fix && !!v.fixChecks, from2 = out.length, s = v.state && !v.early ? gateSays(v) : {};
    if (v.fixChecks) put(FIX_CHECKS, v.fixChecks, { sign: s.sign, title: s.head, text: [s.text, ...s.next].filter(Boolean).join(" "), detail: s.detail, left: s.left, go: "Finish the protection" }, "apad:checks", false, two); else { if (s.box) out.push(gateTop(v)); put(FIX_CHECKS, "", undefined, "apad:checks", v.state === "on"); }
    put("launch-gate", v.fix, { sign: "warn", title: "The project's test fails.", text: "The newest work does not count as finished before it passes.", left: "the test still fails", go: "Fix the test", detail: [v.at && `It failed on ${clock(v.at, DAY)}.`, v.branch && `The newest work is on the branch ${v.branch}, not on ${v.main} yet.`].filter(Boolean).join(" ") }, "apad:test", v.test === "passes", two);
    if (two) out.push(nEl("div", `${PROB} prob-two`, ...out.splice(from2), nEl("p", "dim fix-said", FIX_SAYS)));
    put("launch-rules", e.fix !== GIT_FIX && e.fix, e.problem, "apad:rules", !e.fix && e.state && e.state !== "error");
    if (launchLooks.size) { const l = nEl("p", "dim launch-looks", "Looking for problems…"); l.setAttribute("role", "status"); out.push(l); }
    box.replaceChildren(...out);
  }
  const FIX_CHECKS = "launch-gate-checks", HISTORY_FIX = "apad:history";
  function drawLaunchGit(g) {
    const el = $("launch-gitstate");
    if (!g || !g.text || g.state === "not-git") { el.hidden = true; return; }
    // the line of the private copy below says already that the project is only here
    launchGitView = g; const text = g.fix || g.canUpdate ? "" : onlyHere ? g.text.replace(ONLY_HERE, "").trim() : g.text; el.hidden = !text; // a problem stands in its block above
    el.replaceChildren(); const t = document.createElement("span"); t.textContent = "Git: " + text; el.append(t);
    // work that this computer sent itself is no problem (D96 g): a quiet button beside its line, no block
    if (g.state === "behind" && g.from === "here" && !g.dirty) { const b = nBtn("Get the newer version", { k: "fix:newer", cls: "banner-act quiet" }, () => gitUpdate(g.path, false, true)), acts = nEl("span", "ln-acts", b); b.title = NEWER_SAYS; el.append(" ", acts); }
  }
  // D132: the project's private copy on GitHub, kept by APAD itself: one line, and a button only where the user decides.
  // What needs the user stands in words in the project's row too
  const copies = new Map(); let copyShow = false; // the dialog was opened for this line
  const copyOf = (p) => copies.get(pkey(p.path));
  function setCopy(path, c) {
    const k = pkey(path), was = copies.get(k); if (c) copies.set(k, c); else copies.delete(k);
    if (!!(c && c.needs) !== !!(was && was.needs)) panel.draw();
    if ($("launch").open && launchProject && pkey(launchProject.path) === k) { copyNews++; renderCopy(c); }
  }
  let copyNews = 0; // an answer asked for before the last news of it is older than what stands there
  const loadCopy = (p) => { const n = ++copyNews; return api("/api/backup?path=" + encodeURIComponent(p.path)).then((r) => { if (launchProject === p && copyNews === n) renderCopy(r.copy); }).catch(() => {}); };
  function openCopy(p) { copyShow = true; openLaunch(p); }
  const signInGitHub = () => info.githubSaved ? btn("banner-act", USE_SIGN_IN, "Removes the saved GitHub token; APAD then uses your sign-in to GitHub", useSignIn) : btn("banner-act", "Sign in to GitHub…", "Opens the sign-in to GitHub", () => { if ($("launch").open) $("launch").close(); goGitHub(); });
  // a saved token that is refused, or lacks a right: the plain sign-in takes its place (another account: asked first)
  const USE_SIGN_IN = "Use the sign-in instead";
  async function useSignIn(account = "", parts = [], fail) { // `account`, `parts`: what the yes was given for, as its text named them; `fail`: says why not where it was pressed; true = APAD works with the plain sign-in now
    const to = typeof account === "string" ? account : "";
    try { await api("/api/github/sign-in", { method: "POST", body: JSON.stringify({ do: "use", account: to, parts }) }); if (!to || !parts.length) actionTopnote(to ? `Done: APAD now works with ${esc(to)} on GitHub.` : "Done: APAD now uses your sign-in to GitHub.", []); if ($("menu").open) loadSecrets(); return true; }
    catch (e) {
      if (e.message === "unauthorized") return false;
      if (e.body && e.body.none) { if ($("launch").open) $("launch").close(); goGitHub(); }
      else if (e.body && e.body.confirm) { const { confirm, account: now, parts: named } = e.body; if (await ask(confirm, keepIn(named, now))) return useAccount(now, named, fail); }
      else if (fail) fail(e.message); else actionTopnote(esc(e.message), []);
      return false;
    }
  }
  // ---- a choice between two GitHub accounts: the same words and the same buttons on each page. The text says what happened, that
  // nothing goes meanwhile and what would go; the button is the yes itself, for the account it names, which the server compares ----
  const HUB = ["backup", "notes", "pages"], hubOn = () => (info.safety ? HUB.filter(safeOn) : []);
  /** What pressing the button does */
  const keepIn = (parts, login) => { const l = parts.filter((p) => p !== "gate"); return !l.length ? `Switch APAD to ${login}` : `Keep ${l.length > 1 || l[0] === "backup" ? "copies" : l[0] === "notes" ? "private notes" : "published pages"} in ${login}`; };
  /** What the yes sends there: a project's copy stays where it is, but notes and pages go whole, the earlier ones too. `was` "" = the first
   *  account is not known (copies in several): those the chosen one has already go on as well, and only what is in another one stands still */
  const goesTo = (parts, login, was = "") => { const l = HUB.filter((p) => parts.includes(p)).map((p) => ({ backup: `private copies of projects that have none yet${was ? "" : `; new work in projects whose private copy is in ${esc(login)} already`}`, notes: "the private notes of your projects, what sessions remember about them that is in those notes, and the record of their tasks", pages: "all published pages kept on this computer" }[p])); return l.length ? `With your yes, this goes to ${esc(login)}: ${l.join("; ")}. ${leftIn(was)}` : ""; };
  const leftIn = (was) => `What is in ${was ? esc(was) : "another account"} is then no longer updated.`;
  /** The choice as it is now, or null. `only`: the parts a page is about; a sign-in that waits is chosen for all of them */
  function accountChoice(only = HUB) {
    const w = info.githubWaits, s = info.safety;
    if (w && w.now) {
      const now = w.now, parts = hubOn(), n = info.githubNote, dead = n && n.kind === "ask";
      const what = dead ? `GitHub no longer accepts the saved token${w.was ? ` of ${esc(w.was)}` : ""}, and you are signed in as ${esc(now)}.` : w.was ? `You are signed in to GitHub as ${esc(now)}, but APAD worked with ${esc(w.was)}.` : `You are signed in to GitHub as ${esc(now)}, and APAD cannot tell which account it worked with before.`;
      return { now, back: w.was || "", html: `${what} Nothing is sent to ${esc(now)} without your yes, and what ${w.was ? `is in ${esc(w.was)} stays there` : "was sent before stays where it is"}.`, goes: goesTo(parts, now, w.was), yes: keepIn(parts, now), run: (fail) => useAccount(now, parts, fail) };
    }
    const held = s ? HUB.filter((p) => only.includes(p) && s.parts[p].again !== undefined) : []; if (!held.length || !s.login) return null;
    const now = s.login, m = safeMoved(held); return m && { now, back: m.back, html: m.html, goes: goesTo(held, now, m.back), yes: keepIn(held, now), run: (fail) => safeAnswer("yes", held, now, fail) };
  }
  /** Does something that is on send nothing until the user chooses the account? */
  const heldBack = () => !!(info && info.safety) && hubOn().length > 0 && !!accountChoice();
  /** The yes to a sign-in that waits: APAD works with it, and `parts`, those its text named, go on there */
  async function useAccount(login, parts, fail) { return await useSignIn(login, parts, fail) && (!parts.length || safeAnswer("yes", parts, login, fail)); }
  let goesBack = false; // Go back was pressed: the sign-in as that account comes first there
  const backTo = (login) => (login ? { label: `Go back to ${login}`, run: () => { goesBack = true; if ($("launch").open) $("launch").close(); openMenu("signin"); } } : { label: "Sign in with another account", run: () => { if ($("launch").open) $("launch").close(); goGitHub(); } });
  let yesBad = ""; // why the last yes on this page of the menu was not taken: said there until the page is left, also when it is drawn again
  const yesErr = () => { const e = nEl("p", "err", yesBad); e.setAttribute("role", "alert"); return e; };
  /** The choice as a part of a page; `did`: after the yes, with why it was not taken, which the page says: this part may be gone by then */
  function choiceEl(c, did) {
    const d = nEl("div", "acc-choice"), t = nEl("p", ""), back = backTo(c.back), row = nEl("div", "row"); t.innerHTML = c.html; d.append(t); if (c.goes) { const g = nEl("p", ""); g.innerHTML = c.goes; d.append(" ", g); }
    const yes = btn("banner-act", esc(c.yes), "Your yes, for this account", async () => { yes.disabled = true; let why = ""; await c.run((m, other) => { if (!other) why = m; }); yes.disabled = false; did(why); });
    row.append(yes, " ", btn("banner-act quiet", esc(back.label), c.back ? "Opens Sign-in & secrets, where you sign in as this account again" : "Opens the sign-in to GitHub", back.run)); d.append(" ", row); return d;
  }
  /** what the page says of a saved token and the sign-in beside it; null = nothing */
  function githubNote() {
    const n = info.githubNote; if (!n) return null;
    // the answer names the question it is for; where another one waits by now, that one is not answered by it and is shown
    const seen = async () => { let now; try { now = (await api("/api/github/sign-in", { method: "POST", body: JSON.stringify({ do: "seen", kind: n.kind, was: n.was, account: n.now }) })).info; } catch {} if (!now && info.githubNote === n) info.githubNote = null; setInfo(now || info); }, use = (label) => ({ label, run: () => useSignIn() });
    if (n.kind === "over") return [`GitHub no longer accepts the saved token, so APAD now uses your sign-in to GitHub (${esc(n.now)}).`, [use("Remove it"), { label: "OK", quiet: true, run: seen }]];
    if (n.kind === "unsure") return [`The sign-in to GitHub changed, and APAD could not ask GitHub whose it is. Until it knows, nothing is sent; it tries again by itself.`, [{ label: "OK", quiet: true, run: seen }]];
    if (n.kind === "ask" || n.kind === "switch") return choiceNote({ label: "Not now", quiet: true, run: seen });
    return [`You are signed in to GitHub as ${esc(n.now)}. APAD still uses the saved token${n.was && n.was.toLowerCase() !== n.now.toLowerCase() ? ` of ${esc(n.was)}, another account` : ""}.`, [use(USE_SIGN_IN), { label: "Keep the token", quiet: true, run: seen }]];
  }
  /** the choice between two accounts as a note on the start page: topnote's arguments; `not`: the button that leaves it open */
  function choiceNote(not) { const c = accountChoice(); return c && [safeNote(`<p class="safe-moved">${c.html}</p>${c.goes ? ` <p>${c.goes}</p>` : ""}`), [{ label: c.yes, run: () => c.run() }, { ...backTo(c.back), quiet: true }, not], "warn", "Which GitHub account?"]; }
  // the one GitHub sign-in; without the GitHub tools: getting them (Windows), else the page with the other way
  /** `as`: the account to sign in as, where it is to be a certain one */
  async function goGitHub(as) { if (!info.ghCli && !tasks.length) await loadTasks(); if (info.ghCli) confirmTask("gh-login", typeof as === "string" ? as : ""); else if (tasks.some((t) => t.id === "install-gh")) confirmTask("install-gh"); else openMenu("signin"); }
  let launchCopy = null;
  function renderCopy(c) { keepFocus($("launch"), () => { launchCopy = c; drawCopy(c); launchFixes(); }); }
  function drawCopy(c) {
    const el = $("launch-copy"); el.hidden = !c; el.replaceChildren(); if (!c) { onlyHere = false; return; }
    const last = c.at ? `, last copy ${clock(c.at, DAY)}` : "";
    const word = { ok: `up to date, branch ${c.branch} (${clock(c.at)}).`, working: c.url ? "new commits are being sent." : "being made.", stopped: `stopped for this project${last}.`, off: `switched off${last}.` }[c.state] || (c.needs || c.signin ? "waits for you." : "waits, APAD tries again by itself.");
    const only = c.state === "off" && !c.at, above = !!c.fix && !!c.problem, pick = c.state === "waits" && accountChoice(["backup"]) ? accountChoice() : null; if (only !== onlyHere) { onlyHere = only; if (launchGitView && pkey(launchGitView.path) === pkey(c.path)) renderLaunchGit(launchGitView); }
    if (pick) { el.append("Waits for you. ", choiceEl(pick, (why) => { $("launch-err").textContent = why; if (!why && launchProject) loadCopy(launchProject); })); return; }
    const acts = nEl("span", "ln-acts"); // the buttons, on a line of their own
    if (only) el.append("Only on this computer."); else if (above) el.append(`Nothing is sent now; the reason stands above.${c.at ? ` Last copy: ${clock(c.at, DAY)}.` : ""}${c.state === "found" ? " If what was found are only examples, you can send it as it is." : ""}`); else el.append(`${word[0].toUpperCase()}${word.slice(1)}${c.why ? ` ${c.why}` : ""}${c.unsearched ? ` ${c.unsearched === 1 ? "One file over 20 MB was" : `${c.unsearched} files over 20 MB were`} not searched for keys.` : ""}`);
    const act = (body) => async () => { try { const r = await api("/api/backup", { method: "POST", body: JSON.stringify({ path: c.path, ...body }) }); setCopy(c.path, r.copy); } catch (e) { if (e.message !== "unauthorized") $("launch-err").textContent = e.message; } };
    if (c.url) { const a = document.createElement("a"); a.href = c.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = c.url.replace("https://", ""); el.append(" ", a); }
    if (c.signin) acts.append(" ", signInGitHub());
    if (c.state === "found") acts.append(" ", btn("banner-act quiet", "These are only examples: send anyway", "Asks once more and says what is sent", async () => { if (await ask(`Send the history as it is?\nAll saved changes of ${launchProject ? launchProject.name : "this project"} go to your private repository on GitHub, with what looks like a password or key in them. ${c.problem && c.problem.detail ? `${c.problem.detail} ` : ""}You and everybody you give access to it can read them there. A real password that was sent once has to be replaced.`, "Send it as it is", true)) await act({ do: "send", head: c.head })(); }));
    if (c.state === "off") acts.append(" ", btn("banner-act quiet", c.at ? "Switch on again…" : "Keep a private copy…", "Says first what is made on GitHub; it counts for all your projects", async () => { const p = launchProject; if (await safeLater(["backup"]) && launchProject === p) loadCopy(p); }));
    if (c.state === "stopped") acts.append(" ", btn("banner-act quiet", "Copy again", "APAD keeps the private copy current again", act({ do: "start" })));
    else if (c.state !== "off") acts.append(" ", btn("banner-act quiet", "Stop copying", "No more is sent from this project; what is on GitHub stays there", act({ do: "stop" })));
    if (acts.children.length) el.append(" ", acts);
    if (copyShow) { copyShow = false; el.scrollIntoView({ block: "center" }); }
  }
  const ASKS = "Opens a session in this project for this";
  // D134: the project's guardrails and how its self-test stands: one line in its dialog, and the switch. A self-test that
  // failed is a tag on the project's row too
  let launchGate = null, gateNews = 0, gateShown = 0, gateAsks = 0, gateShow = false; // the requests are numbered: one older than what stands there is dropped; gateShow: the dialog was opened for this line
  const gateOf = (path, r) => (r.gone ? { path, gone: true } : r.gate);
  /** An open dialog asks again with the page's regular look and whenever the window is looked at. An answer that changes nothing is not drawn: it would be spoken anew. `keep`: why a press failed stays */
  const loadGate = (p, keep = false) => { const n = ++gateNews; gateAsks++; return api("/api/gate?path=" + encodeURIComponent(p.path)).then((r) => {
    const v = gateOf(p.path, r); gateTag(p.path, v); if (launchProject !== p || n < gateShown) return; gateShown = n;
    if (JSON.stringify(v) === JSON.stringify(launchGate)) return; if (!keep) fixFresh(GATE_SWITCH, p.path); renderGate(v); }).catch(() => {}).finally(() => { gateAsks--; }); };
  function openGate(p) { openLaunch(p); gateShow = true; }
  /** the project's row and page say of a failed self-test too: asked for anew when they say something else */
  const gateTag = (path, v) => { const p = projOf(path); if (p && p.git && v && v.test && !!p.git.fails !== (v.test === "fails")) api("/api/projects").then(setProjects).catch(() => {}); };
  function setGate(path, v) { gateTag(path, v); if ($("launch").open && launchProject && pkey(launchProject.path) === pkey(path)) { gateShown = ++gateNews; renderGate(v); } }
  function renderGate(v) { keepFocus($("launch"), () => { launchGate = v; drawGate(v && v.early ? null : v); launchFixes(); }); const at = document.activeElement; if (v && v.gone && $("launch").open && !($("launch").contains(at) && at.checkVisibility())) $("launch-cancel").focus({ preventScroll: true }); // what held the focus is not shown any more
    if (gateShow && v && !v.early) { gateShow = false; (!v.gone && !gateSays(v).box ? $("launch-gate") : $("launch-problems")).scrollIntoView({ block: "center" }); } }
  /** The line of the checks: one of four words with its sign, one line on the effect, one on the next step, the cause in Details. With something to press that protects, all this stands in the box on top (`gateTop`) and here the word alone */
  function drawGate(v) {
    const el = $("launch-gate"); el.hidden = !v; el.replaceChildren(); $("launch").classList.toggle("is-gone", !!(v && v.gone)); if (!v || v.gone) return;
    const s = gateSays(v), ui = fixUi(GATE_SWITCH, v.path), say = (...l) => l.filter(Boolean).forEach((x) => { if (el.hasChildNodes()) el.append(" "); el.append(x); });
    say(nEl("b", "ln-head", signEl(s.sign), s.head)); if (!s.box) say(...[s.text, s.test, ...s.next].filter(Boolean).map((t) => nEl("span", "ln-say", t)), moreEl(s.detail, ui));
    if (s.go === "off" || (!s.box && s.go)) say(...gateActs(v, s, ui));
  }
  /** the box on top where nothing protects, or nobody can tell, and a press helps; the one with a session of its own for the rest (`apad:checks`) is drawn with the project's other problems */
  function gateTop(v) {
    const s = gateSays(v), ui = fixUi(GATE_SWITCH, v.path), look = s.go ? null : fixSpot("launch-look", v.path, LOOK_FIX, { problem: { sign: s.sign, title: s.head, text: [ui.err && ui.err.text, s.text].filter(Boolean).join(" "), ...LOOKS } });
    if (look) { look.classList.add("gate-box"); return look; }
    return nEl("div", `${PROB} gate-box`, ...probHead({ sign: s.sign, title: s.head, text: s.text, detail: s.detail }, s.next.map((t) => nEl("p", "", t)), ui), ...gateActs(v, s, ui));
  }
  /** the switch, why it was refused, and what is left to do then */
  function gateActs(v, s, ui) {
    const on = s.go === "on", both = v.of ? "for all its folders" : "", text = s.go === "again" ? "Check again" : both ? `Turn ${s.go} ${both}` : on ? SWITCH_ON : SWITCH_OFF, busy = s.go === "again" ? "Checking…" : on ? "Turning on…" : "Turning off…";
    const does = s.go !== "off" ? "" : v.state === "partly" ? "Takes out the safety checks; the project's own stay as they are" : "Changes in this project are no longer checked for keys and untested work"; // what turning on gives stands above it
    const go = nBtn(text, { k: "gate:go", ui, main: on, post: true, wait: busy, label: !ui.busy && does && `${text}. ${does}`, cls: on ? "banner-act" : "banner-act quiet" }, () => (s.go === "again" ? gateAgain(v) : switchGate(v, on, s.own))); go.title = does;
    const word = nEl("span", "ln-wide", go.textContent); word.dataset.wide = text.length > busy.length ? text : busy; go.replaceChildren(word); // while it works the button stays as wide as it was
    const twice = !!ui.err && ui.no > 1, look = (twice || (s.open && s.go === "off")) && fixSpot("launch-look", v.path, LOOK_FIX, { row: true, quiet: true, problem: LOOKS }); if (look) look.classList.add("ln-look");
    const err = ui.err && nEl("span", "ln-err", twice ? ui.err.text.replace(/ APAD could not find out why\. Try again\.$/, "") : ui.err.text); if (err) err.setAttribute("role", "alert");
    return s.open && !twice ? [look, nEl("span", "ln-acts", go), err] : [nEl("span", "ln-acts", go), err, look];
  }
  /** a drive that could run no checks is looked at anew */
  async function gateAgain(v) { const p = launchProject, ui = fixUi(GATE_SWITCH, v.path), draw = () => { if ($("launch").open && launchProject === p) gateDraw(() => renderGate(launchGate)); }; ui.busy = "gate:go"; draw(); await loadGate(p); ui.busy = null; draw(); }
  /** draws anew; the switch keeps the focus wherever it stands then */
  function gateDraw(go) { const at = () => document.activeElement?.dataset?.k === "gate:go", had = at(); go(); if (had && !at()) ($("launch").querySelector('[data-k="gate:go"]') || $("launch-cancel")).focus({ preventScroll: true }); }
  const SWITCH_ON = "Turn safety checks on", SWITCH_OFF = "Turn safety checks off", LOOKS = { go: "Let a session look at it", says: "Opens a session that finds out how things stand. It asks you before it changes anything.", left: "how the checks stand is still open" }, LOOK_FIX = "apad:checks-look", signEl = (name) => { const s = nEl("span", `sign is-${name}`); s.innerHTML = ic(name, true); return s; };
  /** The switch of one project. `add`: APAD's checks go beside the project's own; where those are in the way, the same press goes on to the session that joins them */
  async function switchGate(v, on, add) {
    const p = launchProject, ui = fixUi(GATE_SWITCH, v.path), here = () => $("launch").open && launchProject && pkey(launchProject.path) === pkey(p.path);
    const again = () => { if (here()) gateDraw(() => renderGate(launchGate)); };
    ui.busy = "gate:go"; ui.err = null; again(); let r = null, bad = null;
    try { r = await api("/api/gate", { method: "POST", body: JSON.stringify({ path: v.path, on }) }); } catch (e) { bad = e; }
    ui.busy = null; if (bad && bad.message === "unauthorized") return again();
    const now = r || (bad.body && "gate" in bad.body ? bad.body : null); if (bad && !(now && now.gone)) ui.err = { text: bad.message }; /* gone: the top says that itself */ if (!bad || ui.noOf !== on) ui.no = 0; ui.noOf = on; if (bad && bad.status) ui.no++; // refused the same way, not unanswered
    if (!now) { again(); if (here()) loadGate(p, true); return; } // refused or cut off on its way: what is so now is asked for
    if (r) fixFresh(FIX_CHECKS, p.path); gateDraw(() => setGate(p.path, gateOf(p.path, now) || (bad ? { path: p.path, state: "unknown", unread: true } : null))); api("/api/projects").then(setProjects).catch(() => {});
    if (bad) return;
    if (add && r.gate && r.gate.fixChecks && here()) { const at = (k) => $("launch-problems").querySelector(`[data-k="fix:apad:checks${k}"]`); (at(":again") || at(""))?.click(); } // one that has ended was told of what was so then
  }
  const GATE_SWITCH = "launch-gate-switch", RUNS = { "pre-commit": "before a change is saved", "pre-merge-commit": "before a merge is saved", "pre-push": "before changes are sent" }, bigFirst = (t) => t.replace(/^./, (c) => c.toUpperCase());
  /** What holds and what does not. The main branch is promised only where nothing is open; `test` "none": the project has none, so nothing is said about it */
  const KEYS = "Passwords and keys are kept out", ALL_OPEN = "Passwords and keys can get into what is saved", WAY = "Another tool in this project is in the way. A session can solve it and asks you first.";
  /** What the page says of a project's checks: the word and its sign, `text` the effect, `next` what to do, `detail` the cause with files and names; `box`: it stands on top; `go`: the button (on, off, again); `own`: the project has checks of its own; `open`: on, but a way past the test is left */
  function gateSays(v) {
    const has = v.has, never = v.never || [], missing = v.missing || [], tested = v.test !== "none", own = v.state === "own" || (v.state === "off" && !!has && !v.why), on = v.state === "on" || v.state === "partly", base = (v.of || "").split(/[\\/]/).filter(Boolean).pop();
    const no = (h) => missing.includes(h) || never.includes(h), loose = v.loose && tested, shares = v.of && `The folder ${base} has the same checks as this one.`, hooks = has ? has.hooks : [], out = (o) => ({ test: "", ...o, next: (o.next || []).filter(Boolean), detail: [...(o.detail || []), v.of && `These checks are those of the folder ${v.of}, which this project belongs to.`,
      (v.left || []).length && `These files of the project still hold lines that start the safety checks, which do nothing while those are off: ${v.left.join(", ")}.`].filter(Boolean).join("\n") });
    const cause = [never.includes("pre-merge-commit") && "The tool that starts this project's checks cannot start one before a merge is saved.", never.includes("pre-push") && "The tool that starts this project's checks cannot start one before changes are sent.", loose && `This project has a merge setting of its own, by which the main branch can move without a check${on && !no("pre-push") ? "; what is sent to a server is checked" : ""}.`];
    if (v.state === "unknown") return out({ sign: "ask", head: "APAD cannot tell.", text: v.unread ? "APAD could not read how the safety checks stand here." : "The history of this folder lies in another place, where APAD does not look.", box: true });
    if (on) {
      const keys = v.idle || missing.includes("pre-commit"), merges = no("pre-merge-commit"), held = tested ? (merges || loose ? "Work can reach the main branch without the project's test." : "") : merges ? "What is joined from another version is not searched for them." : "";
      const gap = held || (no("pre-push") ? "What is sent to a server is not checked." : missing.includes("selftest") ? "APAD cannot see whether the project's test passes." : ""), when = v.at ? clock(v.at, DAY) : "";
      const says = { passes: `passes (${when}).`, changed: `passed on ${when}, but files changed since.`, never: "not run yet. A session runs it before new work goes to the main branch." }[v.test]; // none: there is no line about it; fails: the box on top says it
      const test = [says && `The project's test: ${says}`, v.branch && !v.fix && `The latest work is on the branch ${v.branch}, not on ${v.main} yet.`].filter(Boolean).join(" "), taken = missing.filter((m) => RUNS[m]);
      if (keys) return out({ sign: "warn", head: "Not protected.", text: `${ALL_OPEN}${tested ? ", and untested work into the main branch" : ""}.`, next: [WAY, shares], box: true, go: "off", detail: [`Something else runs ${andList((taken.length ? taken : ["pre-commit"]).map((m) => `${RUNS[m]} (${m})`))}.`, missing.includes("selftest") && NAMED, ...cause, test], left: v.idle ? "the safety checks still do not run" : "passwords and keys are still not kept out" });
      if (missing.length) return out({ sign: "warn", head: "Partly protected.", text: `${KEYS}. ${gap}`, next: [WAY, shares], box: true, go: "off", detail: [taken.length && `Something else runs ${andList(taken.map((m) => `${RUNS[m]} (${m})`))}.`, missing.includes("selftest") && NAMED, ...cause, test], left: "one step is still left" });
      return gap ? out({ sign: "warn", head: "Partly protected.", text: `${KEYS}. ${gap}`, test, next: [shares], open: true, go: "off", detail: cause }) : out({ sign: "tick", head: "Protected.", text: `${KEYS} of what is saved${tested ? ", and the main branch takes only what passed the project's test" : ""}.`, test, next: [shares], go: "off" });
    }
    const open = { sign: "warn", head: "Not protected.", text: `${ALL_OPEN}, and untested work into the main branch.`, box: true, go: "on", own }, gives = never.length || v.loose ? "Safety checks keep passwords and keys out of what is saved." : "Safety checks keep passwords and keys out, and untested work where the project has a test.", ALIAS = has && has.alias && !has.path && !hooks.length;
    if (v.drive) return out({ ...open, go: "again", next: ["This drive cannot run safety checks. What helps: keep the project on this computer's own drive.", shares], detail: [`The reason: ${v.why}.`] });
    if (v.why) return out({ ...open, next: ["A part of the safety checks is gone. Turn them on again to put it back.", shares], detail: [`The reason: ${v.why}.`] });
    const next = [gives, own && (ALIAS ? "Your own tools stay. One of them is in the way, so a session opens and asks you first." : "Your own checks stay; if both cannot run, you are asked first."), shares], sent = hooks.includes("pre-push"), saved = hooks.includes("pre-commit") ? "work is saved" : hooks.includes("pre-merge-commit") ? "some work is saved" : "";
    const detail = [hooks.length ? `In the folder ${has.path || ".git/hooks"}: ${hooks.map((h) => `${h} (${RUNS[h]})`).join(", ")}.` : has && !ALIAS && `This project has checks of its own, but none of them runs${has.path ? `. Their place is the folder ${has.path}` : ""}.`, has && has.alias && NAMED, ...cause];
    if (!own) return out({ ...open, next: [gives, shares], detail: cause });
    if (has && !hooks.length) return out({ ...open, next, detail });
    return out({ sign: "ask", head: "APAD cannot tell.", text: has ? `Your own checks run before ${saved ? `${saved}${sent ? " and sent" : ""}` : "work is sent"}. APAD does not know whether they keep passwords and keys out.` : "This project has checks of its own, and APAD could not read when they run.", next, detail, go: "on", own });
  }
  const NAMED = "In git's settings the name selftest stands for something else here, so new runs of the project's test are not recorded.";
  // D135: the project's mockups in the user's Penpot: how many, the way there, and why one waits
  let penNews = 0; // as copyNews
  const loadMockups = (p) => { const n = ++penNews; return api("/api/penpot?path=" + encodeURIComponent(p.path)).then((r) => { if (launchProject === p && penNews === n) renderMockups(r.mockups); }).catch(() => {}); };
  function renderMockups(m) {
    const el = $("launch-mockups"); el.hidden = !m; if (!m) return; el.replaceChildren(`Mockups in Penpot: ${m.n || (m.state === "ok" ? "none yet" : "none")}`);
    if (m.n && m.url) { const a = document.createElement("a"); a.href = m.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = "open"; el.append(", ", a); }
    el.append(m.state === "working" ? ". APAD is bringing them up to date." : m.why ? `. ${m.why}` : ".");
  }
  // ---- D138: one yes for all that keeps the user's work safe; its page in the menu changes each part ----
  const REMEMBERED = " what sessions remember about them,"; // one constant: safeSay cuts out exactly these words
  const SAFE_UI = [ // in the order the page shows them: [part, name, one line of help, what the card says after the name, the same where the title names the part]
    ["backup", "Private copies of projects", "For projects that are only on this computer.", " that are only on this computer, kept current.", "A copy of each project that is only on this computer, kept current."],
    ["notes", "Private notes", "The working notes of your projects," + REMEMBERED + " and the record of tasks, the same on each computer where you turn this on.", ": the working notes of all your projects," + REMEMBERED + " and a record of their tasks (titles, which steps ran, how each ended, and one line on why), the same on each computer where you turn this on. Steps recorded before your yes go along too, with their times and your devices' names.", "The working notes of all your projects," + REMEMBERED + " and a record of their tasks (titles, which steps ran, how each ended, and one line on why), the same on each computer where you turn this on. Steps recorded before your yes go along too, with their times and your devices' names."],
    ["pages", "Published pages", "A copy of each page an APAD session publishes on claude.ai.", ": a copy of each page an APAD session publishes on claude.ai, earlier ones too.", "A copy of each page an APAD session publishes on claude.ai, earlier ones too."],
    ["gate", "Safety checks", "Passwords and keys stay out of your projects' history, and changes are tested before they count as finished, where a project has a test.", ": passwords and keys stay out of your projects' history, and changes are tested before they count as finished, where a project has a test.", ""],
  ];
  /** Claude's memory is not named where the user left it out (D101 m): a yes then leaves it out as well */
  const safeSay = (t) => (info.notesMemoryOut ? t.replace(REMEMBERED, "") : t);
  const SAFE_TITLE = { backup: "Turn on private copies of projects?", notes: "Turn on private notes?", pages: "Keep copies of published pages?" };
  const safeOn = (p) => { const x = info.safety.parts[p]; return x.on || !!x.wants; };
  /** GitHub does not answer, as far as this page knows */
  const hubAway = () => { const n = notes || nLast, r = info.safety && info.safety.result; return !!(r && r.kind === "offline") || !!n && (n.on ? !!n.trouble && n.trouble.kind === "offline" : !!n.want && n.cause === "offline"); };
  /** Why a part that is switched on sends nothing now: [a few words, does it need the user at once]; null = nothing holds it */
  function safeHold(p) {
    const s = info.safety, n = notes || nLast; if (p === "gate" || !safeOn(p)) return null;
    if (s.parts[p].again !== undefined) return ["on hold"];
    if (s.unnamed) return ["waiting for GitHub"];
    if (s.sign !== "ok") return [s.sign === "none" ? N_NOSIGN : N_CHOOSE];
    if (p === "notes" && n) { const t = n.on ? n.trouble && n.trouble.kind : n.want && n.cause; if (t === "public") return ["stopped: anyone can read them on GitHub", true]; if (n.on ? nHalted(n) : n.want && n.why && t !== "offline") return n.on ? [N_STOPPED, true] : nIdle(n)[1] === "notes-bad" ? [nIdle(n)[0], true] : [nIdle(n)[0]]; }
    return hubAway() ? ["waiting for GitHub"] : null;
  }
  /** the parts to ask about: only where the page is ready to work and there is something to keep safe */
  const safeAsk = () => (info.safety && info.claude && info.claude.usable && lastProjects.projects.length ? SAFE_UI.map(([p]) => p).filter((p) => info.safety.ask.includes(p)) : []);
  const andList = (l) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
  /** The account is not the one these parts had their yes for, or not the one the page named (`was`): the words for it, the same on
   *  each page, and the account to go back to. null = nothing changed. */
  function safeMoved(parts, was = "", to = info.safety ? info.safety.login : "") {
    const p = info.safety ? info.safety.parts : {}, hub = parts.filter((x) => x !== "gate"), again = hub.map((x) => p[x] && p[x].again).filter((x) => x !== undefined);
    const from = [...new Map([was, ...again].filter((x) => x && x.toLowerCase() !== to.toLowerCase()).map((x) => [x.toLowerCase(), x])).values()], names = esc(andList(from)), now = esc(to);
    if (!from.length && !again.includes("")) return null;
    // another part may have its yes for the new account already: then not "nothing"
    const some = ["backup", "notes", "pages"].some((x) => !hub.includes(x) && p[x] && (p[x].on || p[x].wants) && p[x].again === undefined);
    const what = !some ? "Nothing is" : hub.length > 1 ? "What is listed here is not" : hub[0] === "backup" ? "Private copies of projects are not" : hub[0] === "notes" ? "Private notes are not" : "Published pages are not";
    const not = to ? `${what} sent to ${now} without your yes` : `${what} sent now`;
    return from.length ? { html: `${to ? `Your GitHub account changed from ${names} to ${now}.` : `APAD is no longer signed in to GitHub as ${names}.`} ${not}, and what is in ${names} stays there.`, back: from[0] }
      : { html: `APAD does not know which GitHub account your yes was for. ${not}, and what was sent before stays where it is.`, back: "" };
  }
  /** the same words for the first yes and a later one; `more`: what is particular to a later one, whose title names a single part */
  function safeText(parts, more) {
    const s = info.safety, hub = parts.filter((p) => p !== "gate"), one = parts.length === 1 && SAFE_UI.find(([p]) => p === parts[0]), own = one ? "your" : "your own";
    const acc = s.login ? `in ${own} GitHub account <b>${esc(s.login)}</b>` : s.sign === "none" ? "in the GitHub account you sign in to next (a free one is enough)" : s.sign === "waits" ? "in the GitHub account you choose for APAD" : `in ${own} GitHub account`;
    const stopped = !more ? [] : [...new Map(parts.flatMap((p) => more[p].stopped).map((x) => [x.path, x])).values()], out = [];
    if (one) {
      out.push(safeSay(more ? one[4] : `<b>${one[1]}</b>${one[3]}`));
      if (hub.length) out.push(parts[0] === "backup" ? `APAD makes a private online folder (a "repository") for each project, ${acc}. Only you and people you add can open them.` : `APAD keeps them in one private online folder (a "repository") named apad-private-notes, ${acc}. Only you and people you add can open it.`);
    } else out.push(`With your yes, APAD keeps private copies of your work ${acc}. Only you, and people you add, can open them.`, `<ul class="safe-list">${SAFE_UI.filter(([p]) => parts.includes(p)).map((x) => `<li><b>${x[1]}</b>${safeSay(x[3])}</li>`).join("")}</ul>`);
    if (more && parts.some((p) => more[p].earlier)) out.push("Work you made while this was off is sent too.");
    if (stopped.length) out.push(`${stopped.length === 1 ? "This stays off because you stopped it:" : "These stay off because you stopped them:"}`, `<ul class="safe-stopped">${stopped.map((x) => `<li><span>${esc(x.name)}</span><button type="button" data-stopped="${esc(x.path)}" aria-label="Open project ${esc(x.name)}">Open project</button></li>`).join("")}</ul>`);
    out.push(`${parts.includes("notes") ? "APAD cannot spot every password in a note. " : ""}You can switch ${one ? "it" : "each part"} off later${hub.length ? "; what was sent stays until you delete it on GitHub" : ""}.`);
    return out.map((x) => (x.startsWith("<ul") ? x : `<p>${x}</p>`)).join(" ");
  }
  /** Send an answer; true = kept. A yes that needs GitHub goes on to the sign-in where there is none. `account`: the one the text named; null = it
   *  named none, the same yes once more: the server takes it only for the account it was given for. `named`: its text said what the notes carry. */
  async function safeAnswer(answer, parts, account = "", fail, named = false) {
    try {
      const r = await api("/api/safety", { method: "POST", body: JSON.stringify({ answer, parts, ...(account === null ? {} : { account }) }) }); setInfo({ ...info, safety: r.safety });
      if (named && answer === "yes" && parts.includes("notes")) api("/api/notes/told", { method: "POST", body: JSON.stringify({ card: true, memory: !info.notesMemoryOut }) }).catch(() => {}); // not kept: the line on the start page says it
      if (answer === "yes" && r.safety.sign === "none" && parts.some((p) => p !== "gate")) { if ($("menu").open) $("menu").close(); if ($("launch").open) $("launch").close(); goGitHub(); }
      return true;
    } catch (e) {
      if (e.message === "unauthorized") return false; if (e.body && e.body.safety) setInfo({ ...info, safety: e.body.safety });
      if (fail) fail(e.message, !!e.body && typeof e.body.account === "string"); else actionTopnote(esc(e.message), []); return false; // true: the account is another one now
    }
  }
  /** A later yes: the card as a dialog, for these parts; true = said and kept. Guardrails alone need no words: nothing leaves the computer.
   *  `fail`: says why the card cannot come, on the page that asked. */
  async function safeLater(parts, fail) {
    if (!parts.some((p) => p !== "gate")) return safeAnswer("yes", parts, "", fail);
    let more; try { const r = await api("/api/safety"); more = r.more; info.safety = r.safety; } catch (e) { if (e.message !== "unauthorized") { if (fail) fail(artWhy(e)); else actionTopnote(esc(artWhy(e)), []); } return false; }
    return new Promise((done) => {
      let account = ""; // the one the text names: the yes is for that one, whatever this page learned meanwhile
      let was = ""; // that account, once the server said that it is another one now
      const d = $("safe"), back = $("safe-back"), draw = (why = "") => {
        account = info.safety.login; const m = safeMoved(parts, was), b = m && backTo(m.back); $("safe-title").textContent = m && account ? `${keepIn(parts, account)}?` : parts.length === 1 ? SAFE_TITLE[parts[0]] : "Keep my work safe?";
        $("safe-err").innerHTML = m ? m.html : esc(why); $("safe-err").className = m ? "safe-moved" : "err"; $("safe-yes").textContent = m && account ? keepIn(parts, account) : "Yes, turn on";
        back.hidden = !b; back.textContent = b ? b.label : ""; back.onclick = () => { end(false); b.run(); };
        $("safe-text").innerHTML = safeText(parts, more); for (const b of d.querySelectorAll("[data-stopped]")) b.onclick = () => { const p = lastProjects.projects.find((x) => pkey(x.path) === pkey(b.dataset.stopped)); if (!p) return; end(false); if ($("menu").open) $("menu").close(); if ($("launch").open) $("launch").close(); openLaunch(p); }; };
      const end = (v) => { d.onclose = null; if (d.open) d.close(); done(v); };
      draw(); d.onclose = () => end(false); $("safe-no").onclick = () => end(false);
      $("safe-yes").onclick = async () => { $("safe-yes").disabled = true; const ok = await safeAnswer("yes", parts, account, (why, other) => { was = other ? account : ""; draw(why); }, true); $("safe-yes").disabled = false; if (ok) end(true); };
      d.showModal(); $("safe-yes").focus();
    });
  }
  let safeWhy = "", safeWas = ""; // why the last answer on the start page's card was not taken, or the account it named, which is another one now: said on the card, which is drawn again as things are now
  async function safeCard(answer, parts, account, named) { safeWhy = safeWas = ""; return safeAnswer(answer, parts, account, (why, other) => { if (other && account) safeWas = account; else safeWhy = why; setInfo(info); }, named); }
  const safeNote = (html) => `<span class="safe-n">${html}</span>`;
  /** the question on the start page: topnote's arguments */
  function safeQuestion(parts) {
    const account = info.safety.login, m = safeMoved(parts, safeWas), said = m ? m.html : esc(safeWhy), back = m && backTo(m.back), again = (p) => info.safety.parts[p].again !== undefined, had = parts.some(again), all = m && account && parts.every(again); // all of it was on: then only what changed is said
    return [safeNote(`${said ? `<p class="${m ? "safe-moved" : "safe-why"}" role="alert">${said}</p> ` : ""}${all ? `<p>${goesTo(parts, account, m.back)}</p>` : `${safeText(parts)}${had && m && account ? ` <p>${!m.back && parts.includes("backup") ? `New work in projects whose private copy is in ${esc(account)} already goes there too. ` : ""}${leftIn(m.back)}</p>` : ""}`}`), [{ label: m && account ? keepIn(parts, account) : "Yes, keep it safe", run: () => safeCard("yes", parts, account, !all) }, ...(back ? [{ ...back, quiet: true }] : []),
      { label: had ? "Turn off" : "No thanks", quiet: true, run: async () => { if (await safeCard("no", parts, account)) actionTopnote(safeNote("Fine. If you change your mind: <b>APAD menu → Keep my work safe</b>."), []); } }], m ? "warn" : undefined, m && account ? `${keepIn(parts, account)}?` : "Keep my work safe?"];
  }
  let safeRead = ""; // the result whose button was pressed, while the server is told: what it says meanwhile still holds that one, and does not bring it back
  /** the yes for all projects, as the card and the page Keep my work safe say it: in how many the checks are on, and those that still need the user, a row each */
  const gateLeft = (own, n) => `${n ? `on in ${n} ${n === 1 ? "project" : "projects"}` : "not on in any project yet"}. ${own.length === 1 ? "1 still needs" : `${own.length} still need`} a look:<ul class="safe-stopped">${own.map((x) => `<li><button type="button" class="safe-row" data-own="${esc(x.path)}" title="${esc(x.name)}" aria-label="${esc(x.name)}: open its safety checks"><span>${esc(x.name)}</span>${ic("go")}</button></li>`).join("")}</ul>`;
  /** Does the yes for all projects still need the user in one of them? Then nothing says that all is on, whatever the card is about. */
  const gateNamed = () => { const s = info.safety; return !!(s && (s.gate && s.gate.own.length || s.result && (s.result.own || []).length)); };
  const gateRow = (e) => { const b = e.target.closest("[data-own]"), p = b && projOf(b.dataset.own); if (p) { $("menu").close(); openGate(p); } }; // the card stays for the next one
  /** what the start page says of the last yes: topnote's arguments, or null */
  function safeResult() {
    const r = info.safety && info.safety.result; if (!r || JSON.stringify(r) === safeRead) return null;
    const seen = async () => { safeRead = JSON.stringify(r); setInfo(info); let now; try { now = (await api("/api/safety", { method: "POST", body: JSON.stringify({ answer: "seen" }) })).safety; } catch {} safeRead = ""; setInfo({ ...info, safety: now || { ...info.safety, result: null } }); }, ok = { label: "OK", quiet: true, run: seen };
    const n = r.copied || 0, copies = n ? `${n === 1 ? "1 project has" : `${n} projects have`} a private copy on GitHub` : "", rest = ["notes", "pages", "gate"].filter((p) => (r.on || []).includes(p) && !(p === "gate" && (r.own || []).length)).map((p) => ({ notes: "private notes", pages: "published pages", gate: "safety checks" }[p]));
    const list = rest.length > 1 ? `${rest.slice(0, -1).join(", ")} and ${rest[rest.length - 1]}` : rest[0] || "", good = [copies, list && `${list} are on`, !n && (r.on || []).includes("backup") && "private copies are on"].filter(Boolean).join("; ");
    const own = r.own || [], alone = own.length && r.kind === "done" && !good, left = own.length ? gateLeft(own, r.checked || 0) : "", were = left && safeNote(alone ? bigFirst(left) : ` Safety checks: ${left}`);
    if (r.kind === "signin") return [`Sign in to GitHub once and APAD starts.${were}`, [{ label: "Sign in to GitHub…", run: goGitHub }, { label: "Later", quiet: true, run: seen }], "warn", "Almost done"];
    if (r.kind === "account") { const c = choiceNote({ label: "Later", quiet: true, run: seen }); return c ? [c[0] + were, ...c.slice(1)] : [`Your yes is kept. APAD could not ask GitHub whose the sign-in is, and tries again by itself.${were}`, [ok]]; }
    if (r.kind === "offline") return [`GitHub cannot be reached right now. APAD keeps trying${own.length ? "" : "; you need do nothing"}.${were}`, [ok]];
    if (r.kind === "working") return [`${r.part === "gate" ? "APAD is turning the safety checks on in your projects now." : "APAD is making the private copies now."}${were}`, [ok]];
    if (r.kind === "held") { const p = lastProjects.projects.find((x) => pkey(x.path) === pkey(r.held[0].path)), h = r.held.length; return [`${good ? `${esc(good[0].toUpperCase() + good.slice(1))}. ` : ""}${h} ${h === 1 ? "waits" : "wait"} for you: ${esc(r.held.slice(0, 3).map((x) => x.name).join(", "))}${h > 3 ? ` and ${h - 3} more` : ""}.${were}`, [...(p ? [{ label: "Show", run: () => { seen(); openCopy(p); } }] : []), { ...ok, quiet: !!p }]]; }
    const rest3 = !gateNamed() && SAFE_UI.map(([p]) => p).filter((p) => p !== "notes").every((p) => safeOn(p) && !safeHold(p)) ? " Everything else is on." : good ? ` ${esc(good[0].toUpperCase() + good.slice(1))}.` : "";
    if (r.kind === "notes" && r.cause === "public") return [`${info.safety.parts.notes.on ? "Anyone can read your private notes on GitHub now. APAD has stopped sending them." : "Anyone can read what is in your notes repository on GitHub now. APAD sends nothing there."}${rest3}${were}`, [{ label: "Fix this", run: () => { seen(); openMenu("notes"); } }, { label: "Later", quiet: true, run: seen }], "bad"];
    if (r.kind === "notes" && !r.cause) return [`Private notes are not on yet. ${esc(r.why)} APAD tries again by itself.${rest3}${were}`, [ok, { label: "Open Private notes", quiet: true, run: () => { seen(); openMenu("notes"); } }], "warn"];
    if (r.kind === "notes") return [`Private notes need a look: ${esc(r.why)}${rest3}${were}`, [{ label: "Open Private notes", run: () => { seen(); openMenu("notes"); } }, ok], "warn"];
    if (r.kind === "pages") return [`<b>Published pages.</b> ${esc(r.why)}${were}`, [{ label: "Try again", run: () => safeAnswer("yes", ["pages"], null) }, ok], "warn"];
    return own.length ? [`${good ? `Done: ${esc(good)}.` : ""}${were}`, [ok], undefined, alone ? "Safety checks" : undefined] : [`Done: ${esc(good)}.`, [{ label: "OK", run: seen }]];
  }
  for (const id of ["topnote", "safety-rows"]) $(id).addEventListener("click", gateRow);
  /** The page "Keep my work safe", and the line under its entry in the menu */
  let safeDrawn = "";
  function renderSafety() {
    const s = info.safety, nav = $("nav-safety"); $("nav-safety-go").hidden = !s; if (!s) return;
    const g = s.gate, on = SAFE_UI.filter(([p]) => safeOn(p)).map(([p]) => p), hub = on.some((p) => p !== "gate"), off = SAFE_UI.map(([p]) => p).filter((p) => !on.includes(p)), held = on.filter((p) => s.parts[p].again !== undefined);
    const holds = on.map(safeHold).filter(Boolean), need = holds.filter((h) => h[1]), away = hubAway();
    const named = on.includes("gate") && gateNamed(), sure = on.length - (named ? 1 : 0);
    const c = hub ? accountChoice() : null; // the card then says it once; the menu only that it needs the user
    nav.textContent = held.length ? `${held.length} of 4 on hold` : need.length ? `${need.length} of 4 need${need.length === 1 ? "s" : ""} a look` : [sure === 4 ? "all on" : sure ? `${sure} of 4 on` : named ? "" : "off", holds.length && (s.sign !== "ok" || away) ? (c ? "needs a look" : holds[0][0] === N_NOSIGN ? "needs a sign-in" : holds[0][0]) : heldBack() || named ? "needs a look" : ""].filter(Boolean).join(", ");
    nav.className = need.length && !held.length ? "notes-bad" : held.length || s.sign !== "ok" && holds.length || heldBack() ? "notes-warn" : ""; // the panel's Menu counts what is marked here nNavWord();
    const now = JSON.stringify([s, info.githubSaved, info.githubWaits, SAFE_UI.map(([p]) => safeHold(p)), away, info.notesMemoryOut]); if (now === safeDrawn) return; safeDrawn = now; const had = document.activeElement && document.activeElement.id, box = $("safety-rows"), at = box.querySelector(".safe-stopped")?.scrollTop; box.replaceChildren();
    const err = (why) => { if (!why) return; const e = document.createElement("p"); e.className = "err"; e.setAttribute("role", "alert"); e.textContent = why; box.append(e); };
    const again = async (parts) => { let why = ""; await safeLater(parts, (m) => { why = m; }); safeDrawn = ""; renderSafety(); err(why); };
    if (c) { const l = choiceEl(c, (why) => { yesBad = why; safeDrawn = ""; renderSafety(); }); l.classList.add("art-note"); l.setAttribute("role", "status"); l.id = "safe-choice"; box.append(l); } // the switches stay as they are; nothing goes until the user says which account
    else if (hub && s.sign !== "ok") { const l = document.createElement("p"); l.className = "set-lacks"; l.setAttribute("role", "status"); l.append(nEl("span", "", "APAD needs your GitHub sign-in for this."), " ", signInGitHub()); box.append(l); }
    else if (hub && away) { const l = nEl("p", "art-note", "GitHub cannot be reached right now. APAD keeps trying; you need do nothing."); l.setAttribute("role", "status"); box.append(l); }
    else if (hub && s.login) { const l = document.createElement("p"); l.className = "safe-where"; l.append("Kept in your GitHub account ", nEl("b", "", s.login), "."); box.append(l); }
    if (yesBad) box.append(yesErr());
    for (const [p, name, help] of SAFE_UI) {
      const x = s.parts[p], row = setRow(`safe-${p}`, name, safeSay(help), "yes", safeOn(p), async (want) => {
        let why = ""; const ok = want ? await safeLater([p], (m) => { why = m; }) : await safeAnswer("off", [p], "", (m) => { why = m; }); if (why) throw new Error(why);
        safeDrawn = ""; renderSafety(); const said = $(`safe-${p}`).closest(".set-row").querySelector(".set-ok"); if (safeHold(p)) return ""; said.textContent = !ok || (want && p === "gate" && info.safety.gate && (!info.safety.gate.settled || info.safety.gate.own.length)) ? "" : want ? "On" : p === "gate" ? "Off" : "Off. What is on GitHub stays there."; said.classList.toggle("off", !want); return said.textContent;
      });
      const hold = safeHold(p); if (hold && c && (hold[0] === N_CHOOSE || x.again !== undefined)) { row.classList.add("wait", "asked"); row.querySelector("input").setAttribute("aria-describedby", `safe-${p}-help safe-choice`); } else if (hold) { const w = row.querySelector(".set-ok"); w.textContent = hold[0]; w.id = `safe-${p}-hold`; w.className = `set-ok wait${hold[1] ? " bad" : ""}`; row.classList.add("wait"); row.querySelector("input").setAttribute("aria-describedby", `safe-${p}-help safe-${p}-hold`); }
      if (p === "gate" && x.some && !x.on) { const m = document.createElement("div"); m.className = "set-act"; m.append(nEl("small", "", "On only in the projects made with APAD."), btn("banner-act quiet", "Turn off there too", "Safety checks: off in every project", async () => { await safeAnswer("off", ["gate"]); renderSafety(); })); row.append(m); }
      if (p === "gate" && g && (!g.settled || g.own.length)) { const m = nEl("div", "set-act"), l = nEl("div", "gate-left"); l.innerHTML = g.settled ? bigFirst(gateLeft(g.own, g.checked)) : "APAD is looking at your projects now."; m.append(l); row.append(m); }
      if (p === "notes") { const m = document.createElement("div"); m.className = "set-act"; m.append(btn("banner-act quiet", "Open Private notes", "The page Private notes", () => menuGo("notes"))); row.append(m); }
      box.append(row);
    }
    if (off.length) { const r = document.createElement("div"), b = btn(held.length ? "" : "primary", off.length === 1 ? "Turn on what is off…" : `Turn on all that is off…`, "Says first what is made on GitHub", () => again(off)); b.id = "safe-rest"; r.className = "row"; r.append(b); box.append(r); }
    if (had && had.startsWith("safe-") && $(had)) $(had).focus(); const l = box.querySelector(".safe-stopped"); if (l && at) l.scrollTop = at; goesOn(box);
  }
  // D97/D98: other sessions on the same project — this APAD's own, Claude Code sessions on this computer it did not
  // start, and another device or person (the project's git server moved, not by a push from here)
  let foreignSessions = [];
  const agoText = (t) => { const m = Math.round((Date.now() - new Date(t).getTime()) / 60000); return !isFinite(m) ? "" : m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  function othersFor(path, exceptId) {
    const here = lastSessions.filter((s) => s.running && s.mode !== "task" && s.id !== exceptId && pkey(s.path) === pkey(path));
    const machine = foreignSessions.filter((f) => pkey(f.project) === pkey(path));
    const g = gitStates.get(pkey(path)), moved = g && g.movedElsewhere ? { ...g.movedElsewhere, up: g.upstream || "its server" } : null;
    return { here, machine, moved, n: here.length + machine.length + (moved ? 1 : 0) };
  }
  function othersLines(o) {
    const L = [];
    for (const s of o.here) L.push({ text: `Another session in this APAD is working in this project: "${sessionTitle(s)}" (started ${agoText(s.startedAt)}).`, open: s });
    for (const f of o.machine) L.push({ text: `A Claude Code session that this APAD did not start is working in this project on this computer (started ${f.startedAt ? agoText(f.startedAt) : "earlier"}${f.status ? `, ${f.status}` : ""}). APAD can neither show nor stop it.` });
    if (o.moved) L.push({ text: `${plural(o.moved.count, "new saved change")} by ${o.moved.author} arrived on the project's server while a session was open here (the newest: "${o.moved.subject}", ${agoText(o.moved.at)}), not sent from this computer — another device or person is working on this project.` });
    return L;
  }
  function renderParallel() {
    panel.others();
    if ($("launch").open && launchProject) { renderLaunchOthers(launchProject); renderLaunchAway(launchProject); } // an open session may wait where a new one would not
  }
  /** D146 in the project's dialog: I'm away with what it does, or that one is away with the way back; then, where the checks of risky steps are missing, what still holds */
  const AWAY_DOES = { all: "While you are away, sessions of this project do not wait for an answer. What needs one is refused and named at the end.", risky: "While you are away, risky steps are refused and named at the end. Other questions may wait for your answer.", none: "While you are away, questions of this project's sessions may wait for your answer." };
  function renderLaunchAway(p) {
    const x = projOf(p.path) || p, el = $("launch-away"), ui = { busy: awayBusy ? "away" : null }, a = x.away, refused = awayLeast(p.path), says = awaySays(a, refused, "project"), no = awayWhy(p.path, "settings", a), less = a && x.guard && ["off", "not-set-up", "python"].includes(x.guard.state);
    const key = JSON.stringify([p.path, says, refused, no, less, awayBusy]); if (el._as === key) return; el._as = key; // drawn anew it would be spoken anew
    const go = nBtn(a ? "I'm here" : "I'm away", { k: "away", ui, post: true, cls: "banner-act quiet" }, () => sayAway(p.path, !a, "settings")), had = el.contains(document.activeElement);
    el.replaceChildren(...[a ? nEl("b", "away-head", says) : nEl("span", "ln-say", AWAY_DOES[refused]),
      less && nEl("span", "ln-say", "Only Claude Code's own questions come up here: the checks of risky steps are missing."), nEl("span", "ln-acts", go), no && nEl("span", "ln-err", no)].filter(Boolean));
    if (no) el.lastChild.setAttribute("role", "alert"); if (had) go.focus({ preventScroll: true });
  }
  /** D146 (i): the checks of risky steps, where they are missing or old: the server's sentence and the press that mends it */
  const GUARD = "launch-guard", GUARD_DO = { "switch-on": "Switch on", "set-up": "Set it up…", python: "Check APAD…" };
  function renderLaunchGuard(p) {
    const el = $("launch-guard"), g = (projOf(p.path) || p).guard, ui = fixUi(GUARD, p.path), had = el.contains(document.activeElement), on = !!g && g.state === "on"; el.hidden = !g || (on && !ui.came); const key = JSON.stringify([p.path, g, ui]); if (el._as === key) return; el._as = key; if (el.hidden) { el.replaceChildren(); if (had) $("launch-cancel").focus({ preventScroll: true }); return; }
    const head = on ? "Risky steps are checked now." : g.state === "old" ? "The checks of risky steps do not work as they should." : g.state === "unknown" ? "APAD cannot tell whether risky steps are checked here." : "The checks of risky steps are missing.", run = { "switch-on": () => guardOn(p), "set-up": () => { $("launch").close(); openInteg(p.path); }, python: shutFor(() => openMenu("health")) }[g.press];
    const go = run && nBtn(GUARD_DO[g.press], { k: "guard", ui, post: true, wait: "Switching on…", cls: "banner-act quiet" }, run), err = ui.err && ui.err.text !== g.why && nEl("span", "ln-err", ui.err.text); if (err) err.setAttribute("role", "alert");
    el.replaceChildren(...[nEl("b", "ln-head", on ? signEl("tick") : g.press ? signEl("warn") : null, head), g.why && nEl("span", "ln-say", g.why), go && nEl("span", "ln-acts", go), err].filter(Boolean)); if (had) (go || $("launch-cancel")).focus({ preventScroll: true });
  }
  async function guardOn(p) {
    const ui = fixUi(GUARD, p.path), draw = () => { if ($("launch").open && launchProject === p) { renderLaunchGuard(p); renderLaunchAway(p); } }; ui.busy = "guard"; ui.err = null; draw(); let now = null;
    try { now = (await api("/api/projects/guard", { method: "POST", body: JSON.stringify({ path: p.path }) })).guard; ui.came = true; } catch (e) { now = e.body && e.body.guard; if (e.message !== "unauthorized") ui.err = { text: e.message }; }
    const x = projOf(p.path) || p; if (now) x.guard = now; ui.busy = null; projectsAnew(); draw();
  }
  /** The project's dialog: one's own open sessions are the normal case, a calm line each that leads there; only who works here without this APAD is a warning. */
  function renderLaunchOthers(p) {
    const el = $("launch-others"), o = othersFor(p.path, null), line = (cls, text, ...more) => { const r = document.createElement("p"); r.className = cls; const s = document.createElement("span"); s.textContent = text; r.append(s, ...more); return r; };
    el.hidden = !o.n; el.replaceChildren(...othersLines({ ...o, here: [] }).map((x) => { const r = line("warn-line", x.text); r.insertAdjacentHTML("afterbegin", `${ic("warn", 1)} `); return r; }),
      ...o.here.map((s) => line("open-line", `Open now: ${s.label || s.title || "a new session"}, started ${agoText(s.startedAt)}`, btn("banner-act quiet", "Open it", "Show this session", () => { $("launch").close(); attach(s); }))));
  }
  function setCurrentTitle() {
    if (!current || !current.running) showCode(""); // also where the last of its output came after its end
    document.body.classList.toggle("has-session", !!current); termRests(); // with no session it is not seen: Tab goes past it
    if (document.body.classList.contains("session-runs") !== !!(current && current.running)) { document.body.classList.toggle("session-runs"); doFit(); } // the keys act on a session that runs, no other
    renderParallel();
  }

  const unsaidTold = new Set(), leftTold = new Set();
  /** The message of a session that Fix it opened and that could not be passed on: to copy, on each return to it until the session has it */
  const sayNote = (s, done = "") => copyNote(s, s.say, "This session started without its first message, because your Claude command is a script and Windows cannot pass it on. Copy the message, paste it into the session and press Enter.", done);
  /** The places a suggestion marks, for a Playbook sync that was open already and that APAD cannot tell. */
  const findsNote = (s, say) => copyNote(s, say, "This Playbook sync was open already: copy the message that tells it the marked places, paste it into the session and press Enter.");
  function copyNote(s, say, why, done = "") {
    const was = $("say-text"), open = !!was && was.textContent === say && was.parentNode.open;
    actionTopnote(`${esc(why)}<details${open ? " open" : ""}><summary>Show the message</summary><pre id="say-text" tabindex="0" aria-label="The message">${esc(say)}</pre></details><b id="say-done" role="status">${esc(done)}</b>`, [{ label: "Copy", quiet: done === "Copied.", run: async () => {
      const ok = await repPut(say, $("topnote")); if (actionNote || !current || current.id !== s.id) return; // another note, or another session, came meanwhile
      copyNote(s, say, why, ok ? "Copied." : "This browser did not allow copying: use its own Copy"); if (!ok) { $("say-text").parentNode.open = true; return $("say-text").focus(); }
      if (matchMedia("(pointer: coarse)").matches) $("topnote").querySelector("button").focus(); else term.focus(); /* ready to paste; on a phone it would bring up the keyboard */ } }]);
    actionNote.of = s.id; if (done === "Copied.") { actionNote.hide = true; topnote(actionNote.html, actionNoteButtons()); } // copied: the next step is the session, so Hide leads
  }
  /** that note goes with its session: another one is shown (`id`), or it has a message now */
  function dropSay(id) { if (actionNote && actionNote.of && actionNote.of !== id) { actionNote = null; setInfo(info); } }
  function attach(s) {
    detach();
    dropSay(s.id);
    if (s.say && s.running && !s.turn) sayNote(s);
    else if (s.unsaid && !s.say && !unsaidTold.has(s.id)) { unsaidTold.add(s.id); actionTopnote("This session started without its first message, because your Claude command is a script and Windows cannot pass it on. Type what you want it to do.", []); }
    if (s.running && (s.leftOut || []).length && !leftTold.has(s.id)) { leftTold.add(s.id); const o = s.leftOut.filter((x) => x.startsWith("-"));
      actionTopnote(`${s.leftOut.length > o.length ? "This session goes on without sending its first message again." : ""}${o.length ? ` APAD left out ${o.map(esc).join(", ")}: the text after it may be a first message, which must not be sent twice. To keep such an option, start a session with it written as --option=value.` : ""}`.trim(), []); }
    closeSelect(); showCode(""); current = s; if (sugOver === s.id) { if (actionNote && actionNote.of === s.id) topnote(actionNote.html, actionNoteButtons()); else if (!actionNote) backNote(s); } gsOpen = false; try { renderGetStarted(); } catch {}
    wantOpen = true;
    $("placeholder").hidden = true;
    setCurrentTitle();
    panel.show(false);
    banner("");
    connect();
    drawSessions();
    renderUsage();
    rqDraw();
    term.focus();
  }

  // ---- D137 (g) the sign-in to GitHub: the GitHub CLI prints a code and waits. The page shows that code large, with one
  // button; the address is fixed here. Without such a code on the screen the terminal stands as it is ----
  const GH_DEVICE = "https://github.com/login/device", GH_SAY = "Enter the code there, then come back; APAD goes on by itself.";
  const ghSignIn = () => !!current && current.taskId === "gh-login";
  /** the code in the CLI's own sentence, as the terminal shows it (its wrapped rows joined); "" = none */
  function codeOnScreen() {
    const b = term.buffer.active; let t = "";
    for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) t += (l.isWrapped ? "" : "\n") + l.translateToString(!(b.getLine(i + 1) || {}).isWrapped); }
    return (/one-time code: ([A-Z0-9]{4}-[A-Z0-9]{4})(?![\w-])/.exec(t) || [])[1] || "";
  }
  function showCode(code) {
    const on = !!code && ghSignIn() && current.running, was = $("gh-code-is").textContent;
    $("gh-code").hidden = !on; if (!on) { $("gh-code-is").textContent = ""; return; }
    if (was !== code) { $("gh-code-is").textContent = code; $("gh-code-say").textContent = GH_SAY; $("gh-code-go").focus(); }
  }
  $("gh-code-go").onclick = () => { // both begin within the click: a browser allows a copy and a new tab only there
    const copied = navigator.clipboard ? navigator.clipboard.writeText($("gh-code-is").textContent) : Promise.reject(new Error("no clipboard"));
    window.open(GH_DEVICE, "_blank", "noopener,noreferrer");
    copied.then(() => { $("gh-code-say").textContent = `Copied. ${GH_SAY}`; }, () => { $("gh-code-say").textContent = `This browser did not allow copying: type the code. ${GH_SAY}`; });
  };

  $("gh-code-stop").onclick = async () => { // the waiting ends on the server too, and its session goes: back to where a sign-in can be started again
    const s = current; $("gh-code-stop").disabled = true;
    try { await api(`/api/sessions/${s.id}`, { method: "DELETE" }); if (current && current.id === s.id) clearCurrent(); } catch (e) { if (e.message !== "unauthorized") $("gh-code-say").textContent = e.message; }
    $("gh-code-stop").disabled = false;
  };

  function connect() {
    if (!current) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const sock = new WebSocket(`${proto}//${location.host}/ws/${current.id}?token=${encodeURIComponent(token)}`);
    sock.binaryType = "arraybuffer";
    ws = sock;
    let gotAttached = false;
    // Watchdog: an open socket that never says "attached" must not look like a working terminal.
    const dog = setTimeout(() => { if (ws === sock && !gotAttached) { stale(true); banner("session not responding — retrying…"); sock.close(); } }, 4000);
    sock.onopen = () => { fit.fit(); sendSize(); };
    sock.onmessage = (ev) => {
      if (ws !== sock) return; alive.heard();
      if (typeof ev.data !== "string") { term.write(new Uint8Array(ev.data), ghSignIn() ? () => showCode(codeOnScreen()) : undefined); return; }
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === "attached") {
        if (current && current.mode === "task" && m.running) endedBanner(current);
        gotAttached = true; clearTimeout(dog);
        replaying = true; responder = !!m.responder;
        term.reset(); stale(!m.running); ptySize = { cols: m.cols, rows: m.rows }; sizeHint();
        if (m.running) banner("");
      } // scrollback replay follows, then "replayed"
      else if (m.type === "replayed") term.write("", () => { if (ws === sock) { replaying = false; replayed = sock; } });
      else if (m.type === "role") responder = !!m.responder;
      else if (m.type === "size") { ptySize = { cols: m.cols, rows: m.rows }; sizeHint(); }
      else if (m.type === "exit") { wantOpen = false; stale(true); if (current) { current.state = m.state; current.exitCode = m.code; current.running = false; setCurrentTitle(); endedBanner(current); } try { renderGetStarted(); } catch {} } // QG-16: the folded chip unfolds once nothing runs
    };
    sock.onclose = (e) => {
      clearTimeout(dog);
      if (ws !== sock) return;
      ws = null;
      if (!wantOpen) return;
      // QA-02: a dead connection never looks live — dim the terminal and say so
      stale(true);
      banner(e.code === 4404 ? "session no longer exists" : "APAD is not answering. This page keeps trying.", undefined, e.code !== 4404);
      clearTimeout(retry);
      if (e.code === 4404) { wantOpen = false; return; }
      retry = setTimeout(async () => {
        // after a server restart the session may be gone (dismissed / other state dir): stop retrying
        try {
          const was = told.sessions, se = await api("/api/sessions");
          if (was === told.sessions) setSessions(se.sessions); // fresh state (e.g. interrupted + resumable) before reattaching
          if (current && !se.sessions.some((x) => x.id === current.id)) { wantOpen = false; banner("session no longer exists (APAD restarted)"); return; }
        } catch {}
        if (wantOpen) connect();
      }, 1500);
    };
  }

  // dim the terminal whenever it is not a live, connected session
  function stale(on) { $("term").classList.toggle("stale", !!on); }

  // ---- size hint (QA-08): last resize wins; a viewer sized differently can take the size back ----
  let ptySize = null;
  function sizeHint() {
    const h = $("size-hint");
    const off = !ptySize || !current || !current.running || (ptySize.cols === term.cols && ptySize.rows === term.rows);
    h.hidden = off;
    if (!off) $("size-text").textContent = "Another screen set this session's size";
  }
  $("size-fit").onclick = () => { fit.fit(); sendSize(); term.focus(); };

  function detach() {
    wantOpen = false;
    clearTimeout(retry);
    if (ws) { const s = ws; ws = null; s.close(); }
  }

  function clearCurrent() {
    closeSelect(); showCode(""); detach(); current = null; if (actionNote && actionNote.stays) dropSay(); term.reset(); stale(false); ptySize = null; sizeHint();
    $("placeholder").hidden = false; gsWaits = ""; setCurrentTitle(); banner(""); try { renderGetStarted(); } catch {} drawSessions(); renderUsage(); rqDraw();
  }

  // ---- helpers ----
  function li(cls) { const l = document.createElement("li"); if (cls) l.className = cls; return l; }
  function btn(cls, html, title, onclick) {
    const b = document.createElement("button"); b.type = "button"; b.className = cls; b.innerHTML = html;
    if (title) { b.title = title; b.setAttribute("aria-label", title); }
    b.onclick = onclick; return b;
  }
  /** a drawn sign of the set in index.html; `s`: small, beside text */
  const ic = (name, s) => `<svg class="ic${s ? " s" : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (n) => (n == null ? "–" : `${Math.round(n)}%`);
  const level = (n) => (n == null ? "" : n >= 100 ? " bad" : n >= 75 ? " warn" : ""); // red only when reached
  /** how a limit stands, the same at the foot and in the dialog Usage: its colour, and the sign beside the number */
  const limitSign = (n) => ({ cls: level(n), flag: n >= 75 ? `<span class="m-flag" aria-hidden="true">!</span>` : "" });
  function dur(ms) {
    if (ms <= 0) return "now";
    const m = Math.round(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 1) return `${d}d ${h % 24}h`;
    if (h >= 1) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
    return `${Math.max(1, m)}m`;
  }
  // compact (QB-07): <$0.01 · $0.42 · $12.30 · $123 · $1.2k · $12k
  const money = (n) => (n == null || !isFinite(n) || n < 0 ? "–" : n > 0 && n < 0.01 ? "<$0.01" : n < 100 ? `$${n.toFixed(2)}` : n < 1000 ? `$${Math.round(n)}` : n < 10000 ? `$${(n / 1000).toFixed(1)}k` : `$${Math.round(n / 1000)}k`);

  // ---- usage: the tightest limit in words at the panel's foot, every limit in the dialog Usage ----
  let usage = null, clockSkew = 0;
  const now = () => Date.now() + clockSkew;

  const SPAN = { "5h": 5 * 3600e3, week: 7 * 86400e3 }; // how long each window is
  // D74d: numbers come often; what they show is replaced only when the markup changed, so the element under the mouse stays put
  const htmlSink = (el) => ({ classList: el.classList, set innerHTML(v) { if (el._apadHtml !== v) { el.innerHTML = v; el._apadHtml = v; } } });
  function usageNow() {
    const a = usage && usage.account, nat = (usage && usage.native) || {}, noplan = nat.state === "noplan"; // D74b: this sign-in has no plan view — said plainly, not an error to retry
    const why = noplan ? "this sign-in doesn't report plan usage" : nat.state === "unavailable" ? "couldn't read Claude Code's answer" : nat.state === "failed" ? (/did not answer/.test(nat.why || "") ? "Claude Code did not answer" : "couldn't ask Claude Code") : "";
    return { a, nat, noplan, why, api: usage && usage.billing === "api", busy: nat.state === "running", offline: document.body.classList.contains("offline") };
  }
  /** no numbers can come at all, and why */
  const usageBlocked = (nat) => (info.claude && (info.claude.statusLineBlocked || (info.claude.missingCaps || []).includes("settings") || info.claude.state === "rejects-flags") && nat.state !== "ok"
    ? info.claude.statusLineBlocked || (info.claude.state === "rejects-flags" ? "the Claude command does not accept APAD's options" : "this Claude Code is too old to report it to APAD") : "");
  /** The limits whose number says something (one that cannot be right, or of a window that is over, does not), as [name, window]; and `reached`,
   *  the one that counts when some are at 100 %: that of the account before a model's (Claude can go on with another), and of several the latest reset */
  function limitsNow() {
    const { a } = usageNow(), all = !a ? [] : [["5-hour limit", a.fiveHour, SPAN["5h"]], ["weekly limit", a.sevenDay, SPAN.week], ...(a.models || []).map((m) => [`limit for the model ${m.name}`, m, SPAN.week])];
    const known = all.filter(([, x, span]) => x && x.pct >= 0 && x.pct <= 1000 && !(x.resetsAt && (x.resetsAt <= now() || x.resetsAt - now() > span * 1.1)));
    const full = known.filter(([, x]) => x.pct >= 100), whole = full.filter(([, x]) => !x.name), end = ([, x]) => x.resetsAt || Infinity;
    return { known, reached: (whole.length ? whole : full).reduce((p, q) => (!p || end(q) > end(p) ? q : p), null) };
  }
  const resetWhen = (x) => (x.resetsAt ? clock(x.resetsAt, x.resetsAt - now() > 20 * 3600e3 ? { weekday: "short" } : undefined) : "");
  /** the panel's foot: `main` and `sub` = its two lines ("" = nothing to say before the first session), `pct` = its ring (null = none), `near` = the card above the foot says it */
  function footUsage() {
    const { a, api, busy, noplan, offline, nat } = usageNow(), { known, reached } = limitsNow();
    if (!known.length && !lastSessions.length && !lastProjects.projects.some((p) => p.last)) return { main: "", sub: "", pct: null };
    if (api && !a) return { main: "No plan limits", sub: "Paid with your API key", pct: null };
    if (!known.length) return { main: "5-hour limit: not known", sub: !a && usageBlocked(nat) ? "Claude Code cannot tell" : a || busy || (!noplan && (nat.state === "idle" || !nat.state)) ? "Asking Claude Code…" : "Sessions work as usual", pct: null };
    const [name, x] = reached || known.sort((p, q) => q[1].pct - p[1].pct)[0], age = now() - a.at, old = age > 3600e3, pct = Math.round(x.pct), left = x.resetsAt ? x.resetsAt - now() : null, big = name.replace(/^./, (c) => c.toUpperCase()), at = resetWhen(x);
    if (x.pct >= 100 ? at || !old : x.pct >= 90 && !old && !offline) return x.pct >= 100
      ? { near: true, pct: 100, main: `${big} reached`, sub: `${x.name ? `Claude can go on with another model: type /model in the session. ${x.name} is back` : "Claude can work again"} ${at ? `from ${at}` : "after the reset"}.${x.name ? "" : " Your sessions stay as they are."}` }
      : { near: true, pct, main: `${pct} % of your ${name} used`, sub: `At 100 % ${x.name ? `${x.name} stops` : "Claude pauses"}${at ? ` until ${at}` : ""}.` };
    return { main: `${x.name ? `Model ${x.name}` : big}: ${pct} % used`, sub: offline ? "" : old ? `As of ${dur(age).split(" ")[0].replace(/(\d)([a-z])/, "$1 $2")} ago` : at ? `Resets ${left > 20 * 3600e3 ? "" : "at "}${at}` : "", pct };
  }
  function openUsageBox() { if (!$("usage-box").open) $("usage-box").showModal(); drawUsageBox(); }
  function renderUsage() { panel.foot(); drawUsageBox(); }
  // ---- the dialog Usage: the same numbers whole, each limit in words, with the age, Ask again, the help and this
  // session. The panel's foot opens it; it is drawn while it is open, and only what changed ----
  function limitRow(name, x, span, old) {
    const left = x && x.resetsAt ? x.resetsAt - now() : null, bar = (n) => `<span class="m-bar"><i style="width:${n > 0 ? Math.min(100, Math.max(2, n)) : 0}%"></i></span>`;
    const row = (says, more, n = 0, cls = "") => `<li class="ul${cls}"><p><b>${esc(name)}</b> <span class="ul-n">${says}</span></p>${bar(n)}${more ? `<small>${more}</small>` : ""}</li>`;
    if (!x) return row("not reported", "");
    if (left !== null && left <= 0) return row("reset", `It started again ${clock(x.resetsAt, { weekday: "short" })}. The new number comes with the next answer.`);
    if (!(x.pct >= 0 && x.pct <= 1000) || (left !== null && left > span * 1.1)) return row("not known", "Claude Code gave a number that cannot be right.");
    const at = resetWhen(x), into = !old && x.into && now() - x.into.at < 15 * 60e3 ? `. Now at ${esc(x.into.text)}` : "", { cls, flag } = limitSign(x.pct), kind = cls + (old ? " old" : "");
    const { reached } = limitsNow(), other = reached && reached[1] !== x && !reached[1].name; // while a later limit holds, the reset of this one alone frees nothing
    if (x.pct >= 100 && other) return row(`${flag}limit reached`, `${at ? `Resets ${left > 20 * 3600e3 ? "" : "at "}${at}, in ${dur(left)}. ` : ""}Claude can work again ${reached[1].resetsAt ? `from ${resetWhen(reached[1])}` : "later"}, when the ${reached[0]} has reset${x.name ? "" : " too"}.`, x.pct, kind);
    if (x.pct >= 100) return row(`${flag}limit reached`, `${x.name ? `Type /model in the session to go on with another model. ${esc(x.name)} is back` : "Claude can work again"}${at ? ` from ${at}, in ${dur(left)}` : " after the reset"}.`, x.pct, kind);
    return row(`${flag}${Math.round(x.pct)}% used`, at ? `Resets ${left > 20 * 3600e3 ? "" : "at "}${at}, in ${dur(left)}${into}${x.pct >= 90 && !old ? `. At 100% ${x.name ? `${esc(x.name)} stops` : "Claude pauses"} until then` : ""}.` : "", x.pct, kind);
  }
  function drawUsageBox() {
    if (!$("usage-box").open) return;
    const { a, nat, api, busy, noplan, why, offline } = usageNow(), blocked = !a && usageBlocked(nat), age = a ? now() - a.at : 0, old = !!a && (age > 3600e3 || offline), text = (id, t) => { if ($(id).textContent !== t) $(id).textContent = t; $(id).hidden = !t; };
    htmlSink($("usage-limits")).innerHTML = a ? limitRow("5-hour limit", a.fiveHour, SPAN["5h"], old) + limitRow("Weekly limit, all models", a.sevenDay, SPAN.week, old) + (a.models || []).map((m) => limitRow(`Weekly limit, ${m.name}`, m, SPAN.week, old)).join("") : "";
    text("usage-say", api && !a ? "This APAD pays with an API key, so there are no plan limits. What a session costs stands below." : blocked ? `No numbers of your plan: ${blocked}.` : a ? "" : noplan ? "This sign-in does not report plan usage. The limits show here once a Claude Code session on this computer reports them. Sessions work as usual."
      : busy ? "" : nat.state === "idle" || !nat.state ? "Asking Claude Code for the numbers…" : "No numbers yet. Sessions work as usual.");
    const from = a && why && a.from !== "native" ? `From ${a.from === "machine" ? "a Claude Code session" : "an APAD session"}` : "Updated", since = age < 60000 ? "just now" : `${dur(age)} ago`;
    text("usage-age", offline ? `${a ? `Numbers from ${since}. ` : ""}APAD is not answering.` : busy ? "Asking Claude Code…" : a ? `${from} ${since}${why && !noplan ? `: ${why}` : ""}` : why && !noplan ? `${why.replace(/^./, (x) => x.toUpperCase())}.` : "");
    const again = $("usage-again"); again.parentNode.hidden = api && !a || !!blocked; again.disabled = offline; again.setAttribute("aria-disabled", String(busy || offline)); again.className = offline ? "" : busy ? "busy" : !a || why || age > 15 * 60e3 ? "primary" : ""; // the next step only where the numbers are missing or old
    const fails = !!why && !busy && !noplan && !offline && !blocked, f = $("usage-fails"); f.hidden = !fails;
    if (fails && !f.children.length) f.append(nEl("span", "", "If it keeps failing:"), btn("", "Check APAD", "APAD menu → Check APAD: checks Claude Code and its sign-in", () => { $("usage-box").close(); openMenu("health"); }), btn("", "Open Update", "APAD menu → Update: a newer Claude Code may need a newer APAD", () => { $("usage-box").close(); openMenu("update"); }));
    const su = current && usage && usage.sessions[current.id], s = $("usage-session"); s.hidden = !current; if (!current) return;
    const line = (n, v, help) => `<p><b>${n}</b> <span class="ul-n">${v}</span></p><small>${help}</small>`, none = !su || (su.model == null && su.ctxPct == null && su.costUsd == null);
    htmlSink(s).innerHTML = `<h3>The open session${current.running ? "" : `, ${current.state === "interrupted" ? "interrupted" : "ended"}: its last numbers`}</h3>${none ? "<small>No numbers yet. They come with the first answer.</small>"
      : line("Model", esc(su.model || "not known"), "Type /model in the session to change it.") + line("Context", su.ctxPct == null ? "not known" : `${pct(su.ctxPct)} used`, "How much of the room for one conversation is filled. Claude Code shortens it by itself when it is full.")
        + line("Cost", money(su.costUsd), usage.billing === "api" ? "Real spend: it is billed to your API key." : "What it would cost over Claude's API. Not billed: your plan covers it.")}`;
  }

  // ---- the sessions ----
  let lastSessions = [];
  /** How often the server told every page how its sessions and the usage are: an answer asked for before the last time is older than what the page shows. */
  const told = { sessions: 0, usage: 0 };
  let releaseAsked = ""; // D68: the release check of the portal opening, once per page and start of APAD (its startedAt)
  let updateOffered = ""; const seenEnded = new Set();
  let endsSeen = null;
  function setSessions(list) {
    const ends = list.map((s) => `${s.id} ${s.running} ${s.turn && s.turn.s === "done" ? s.turn.at : ""}`).join(); // a session started or ended, or a turn did
    const moved = endsSeen !== null && endsSeen !== ends; if (moved) lookAgain(); endsSeen = ends;
    if (actionNote && actionNote.of && !actionNote.stays && list.some((s) => s.id === actionNote.of && ((actionNote.after ? s.turn && s.turn.s === "work" && s.turn.at > actionNote.after /* it went on since, and has it */ : actionNote.works ? s.turn && s.turn.s !== "work" : s.turn) || !s.running))) { const s = list.find((x) => x.id === actionNote.of); dropSay(); if (s.id === sugOver && current && current.id === s.id) backNote(s); }
    if (actionNote && actionNote.away && list.some((s) => s.away && pkey(s.path) === actionNote.away)) { actionNote = null; setInfo(info); } // D146: I'm away was not taken, and now it is so
    const had = !!current && lastSessions.some((s) => s.id === current.id); const fixers = nFixers(); lastSessions = list; if (fixers !== nFixers()) { if (notes) nDraw(); drawFixes(); } if (info.update) renderUpdateNote(); // how many the restart paused
    // R10: a finished "Update APAD" task → offer the restart right away
    const upd = list.find((s) => s.taskId === "update" && s.state === "ended" && s.exitCode === 0 && (!info.startedAt || s.endedAt > info.startedAt)); // QE-10: not after the restart
    for (const s of list) if (s.mode === "task" && !s.running && !seenEnded.has(s.id)) {
      seenEnded.add(s.id); if ($("menu").open) loadHealth(); // QE-05: health refreshes when a fix ends
      // E2E-21: a token task that ended before printing its token leaves a dead sign-in page in the browser — say so
      if (s.tokenTask === "unfinished" && (!info.startedAt || s.endedAt > info.startedAt)) actionTopnote("The token task ended before a token was printed, so the sign-in page in your browser is no longer valid — close it. Start again to get a new one.", [{ label: "Start again", run: () => $("token-go").click() }]);
    }
    if (upd && updateOffered !== upd.id) { updateOffered = upd.id; topnote("APAD was updated — restart it to use the new version.", [{ label: "Restart APAD", run: restartApad }, { label: "Later", quiet: true, run: () => topnote("") }]); }
    if (current) {
      const fresh = list.find((s) => s.id === current.id);
      const again = !fresh && list.find((s) => s.retryOf === current.id); // R10-01: started again without Remote Control
      if (again) attach(again); else if (!fresh && had) clearCurrent(); // ended or hidden on another page
      if (fresh) { const was = current.running; current = fresh; setCurrentTitle(); if (!fresh.running) endedBanner(fresh); if (was !== fresh.running) try { renderGetStarted(); } catch {} }
    }
    drawSessions();
    tell.check(); offerTell();
    renderParallel(); askWork(); if (moved) askTalks();
  }

  async function resumeSession(s) {
    try {
      fit.fit();
      const r = await api(`/api/sessions/${s.id}/resume`, { method: "POST", body: JSON.stringify({ cols: term.cols, rows: term.rows }) });
      attach(r.session);
    } catch (e) { if (e.message !== "unauthorized") alert(e.message); }
  }

  // ---- D131 what each session is doing: Claude Code's own hooks say it (server/turnmark.ts), pushed with the sessions ----
  // A finished turn counts until its session was on screen, on any page: the server keeps what was seen (`seenAt`).
  const looking = () => !document.hidden && document.hasFocus();
  const TURN_ASK = { permission: "needs your permission", question: "has a question for you", plan: "has a plan to approve" };
  /** null, or { kind: "work" | "ask" | "done", text }: what a session's row says */
  function turnOf(s) {
    const t = s.running && s.turn; if (!t) return null;
    if (t.s === "work") return { kind: "work", text: "working" };
    if (t.s === "ask") return { kind: "ask", text: TURN_ASK[t.what] || TURN_ASK.question };
    if (t.s === "done" && (s.seenAt || 0) < t.at) return { kind: "done", text: t.what === "error" ? "stopped by an error" : "finished" };
    return null;
  }
  const waits = (s) => { const t = turnOf(s); return !!t && t.kind !== "work"; };
  function seeTurn() {
    const s = current && looking() && lastSessions.find((x) => x.id === current.id), t = s && s.turn;
    const at = !s ? 0 : !s.running ? (s.failed && Date.parse(s.endedAt)) || 0 : t && t.s === "done" ? Math.max(t.at, t.reset || 0) : 0; // a result, an error, a limit that has reset, an end with an error
    if (!at || (s.seenAt || 0) >= at) return false;
    s.seenAt = at; // here at once; the other pages hear it from the server. Lost on the way: the next push says "not seen", and it is sent again
    api(`/api/sessions/${s.id}/seen`, { method: "POST", body: JSON.stringify({ at: s.seenAt }) }).catch(() => {});
    return true;
  }
  const seeNow = () => { if (seeTurn()) drawSessions(); };
  addEventListener("focus", seeNow); document.addEventListener("visibilitychange", seeNow);
  // Notifications: this browser's own permission and its own switch. A phone's browser has no such call for a page.
  const tell = (() => {
    const N = () => window.Notification, KEY = "apad.tellme", told = new Map(); let first = true;
    const on = () => { try { return !!N() && N().permission === "granted" && localStorage.getItem(KEY) === "yes"; } catch { return false; } };
    const can = !!N() && isSecureContext && !matchMedia("(pointer: coarse)").matches;
    const st = { can, on, shown: 0, blocked: () => can && N().permission === "denied" };
    st.set = async (yes) => {
      if (yes && N().permission !== "granted") await N().requestPermission();
      try { localStorage.setItem(KEY, yes ? "yes" : "no"); } catch {}
      return on();
    };
    /** offered once, until it was answered here or in Settings */
    st.offer = () => { try { return can && N().permission === "default" && !localStorage.getItem(KEY); } catch { return false; } };
    st.check = () => {
      for (const s of lastSessions) {
        const t = turnOf(s), key = t && t.kind !== "work" ? `${s.turn.s}${s.turn.what || ""}${s.turn.s === "done" ? s.turn.at : ""}` : "";
        const was = told.get(s.id) || ""; told.set(s.id, key);
        if (first || !key || key === was || (looking() && current && current.id === s.id)) continue;
        if (t.kind === "ask" && info.doneSound !== false) doneSound.play(); // a finished turn has its own signal (D111)
        if (!on()) continue;
        try {
          const n = new (N())(s.name, { body: `${s.label ? `${s.label}\n` : ""}${t.kind === "done" && t.text === "finished" ? "Finished, and waits for you" : t.kind === "done" ? "Stopped by an error" : `The session ${t.text}`}.`, tag: `apad-${s.id}`, icon: "apad.svg" });
          n.onclick = () => { window.focus(); n.close(); const x = lastSessions.find((y) => y.id === s.id); if (x && !(current && current.id === x.id)) attach(x); };
          st.shown++;
        } catch {}
      }
      first = false;
    };
    return st;
  })();
  window.apad.tell = tell; window.apad.showCode = (code) => { current = { ...current, taskId: "gh-login" }; showCode(code); }; window.apad.goGitHub = goGitHub; window.apad.withInfo = (x) => setInfo({ ...info, ...x }); window.apad.setCopy = setCopy; window.apad.setUsage = setUsage; window.apad.setFails = (path, on) => { for (const p of lastProjects.projects) if (pkey(p.path) === pkey(path)) p.git = { ...p.git, fails: on || undefined }; panel.draw(); }; window.apad.refresh = refresh; window.apad.leave = () => clearCurrent(); // tests
  /** the first time a session tells what it does: one notice in the panel, answered once */
  let tellOffered = false;
  function offerTell() {
    if (tellOffered || !tell.offer() || !lastSessions.some((s) => s.running && s.turn)) return; tellOffered = true; showNotice();
  }

  // ---- the side panel (web/panel.js) ----
  const panel = window.apadPanel({
    sessions: () => lastSessions, projects: () => lastProjects.projects, loaded: () => lastProjects !== NOT_ASKED, current: () => (current ? current.id : null), now, clock, key: pkey,
    project: (s) => (s.mode === "task" ? null : projOf(s.path)), care: (p) => [copyOf(p) && copyOf(p).needs && "Not backed up", p.git && p.git.fails && "Its test fails"].filter(Boolean).join(". "),
    open: (id) => { const s = lastSessions.find((x) => x.id === id); if (s) attach(s); }, acts: entryActs, menu: apadMenu, askMenu, trail: () => workTrail(),
    enter: enterProject, work: projWork, talks: projTalks, older: () => askTalks(true), goOn, resume: (id) => { const s = lastSessions.find((x) => x.id === id); if (s) return resumeSession(s); }, others: (p) => { const o = othersFor(p.path, null); return strangers(o) ? othersWords({ ...o, here: [] }) : ""; }, away: awayAt, startIn: (p) => startSession(p), openWork: (path) => { const p = projOf(path); if (p) openWork(p); }, settings: (path) => { const p = projOf(path); if (p) openLaunch(p); },
    usage: footUsage, news: menuNews, openUsage: openUsageBox, page: pageNow, pageMenu, openPage: () => { const p = current && projOf(current.path); if (p) panel.project(p.path); }, newProject: () => newProject(),
  });
  function drawSessions() { seeTurn(); const n = lastSessions.filter(waits).length; document.title = n ? `(${n}) APAD` : "APAD"; panel.draw(); renderHome(); }

  // what can be done with a session, behind the dots of its entry (web/panel.js draws it)
  const entryDo = async (path, opts) => { try { await api(path, opts); return true; } catch (e) { if (e.message !== "unauthorized") alert(e.message); return false; } };
  const hideSession = async (s) => { if (await entryDo(`/api/sessions/${s.id}`, { method: "DELETE" }) && current && current.id === s.id) clearCurrent(); };
  async function endSession(s) { // one that can be continued leaves the list on the server too, and the page with it
    if (!await entryDo(`/api/sessions/${s.id}/end`, { method: "POST" })) return;
    try { const was = told.sessions, l = (await api("/api/sessions")).sessions; if (was === told.sessions) setSessions(l); } catch {}
  }
  const rename = (s, name) => { if (name !== (s.title || "")) entryDo(`/api/sessions/${s.id}`, { method: "PATCH", body: JSON.stringify({ label: name }) }); };
  /** `there`: on the project's own page nothing leads to it */
  function entryActs(id, there) {
    const s = lastSessions.find((x) => x.id === id); if (!s) return null; const p = s.mode === "task" ? null : projOf(s.path), over = lastSessions.filter((x) => panel.place(x).is === "stopped" && (!there || (x.mode !== "task" && pkey(x.path) === pkey(s.path)))), title = s.title || ""; // `over`: what stands under History where one is, not what an error stopped unseen
    const ends = s.mode === "task" ? "The task stops where it is." : ["helper", "sync", "fix"].includes(s.mode) ? "Its work stops."
      : s.endRemoves ? `Its work stops. You can continue it later from the project's History${s.label ? ", under the conversation's own title, not your name" : ""}.`
      : `Its work stops. It moves to History, ${s.turn || s.reached ? "where you can continue it" : "with its last screen"}.`; // the server knows which (D141 h)
    return { label: `${s.name}${title && title !== s.name ? `, ${title}` : ""}`, items: [
      ...(!s.running && s.canResume ? [{ label: "Continue", wait: true, run: () => resumeSession(s) }] : []),
      { label: "Rename", form: { key: `name ${id}`, title: "Name of this session", value: title, no: "Cancel", yes: "Save", run: (name) => rename(s, name) } },
      ...(p && !there ? [{ label: "Open the project", run: () => panel.project(p.path) }] : []), ...(p ? [{ label: "New session in this project", wait: true, run: () => startSession(p) }] : []),
      ...(s.running ? [{ label: "End session", last: true, end: true, form: { key: `end ${id}`, title: "End this session?", who: [s.name, title === s.name ? "" : title || (p ? "New session" : "")], text: ends, no: "Keep it", yes: "End it", end: true, run: () => endSession(s) } }]
        : [{ label: "Hide from this list", last: true, run: () => hideSession(s) }, ...(over.length > 1 && over.includes(s) ? [{ id: "all", label: `Hide all ${over.length} past sessions`, run: async () => { for (const x of over) if (lastSessions.some((y) => y.id === x.id)) await hideSession(x); } }] : [])]) ] };
  }
  // the panel's Menu: the four pages that are used most, each with its state in the words of the whole list, and More with the rest
  const MENU_FIRST = ["playbook", "settings", "update", "health"], MENU_REST = "computer";
  function apadMenu() {
    const go = (page) => { const b = document.querySelector(`#menu .m-go[data-page="${page}"]`), e = b.querySelector("small"); return { page, name: b.querySelector(".m-n").textContent, says: e.textContent.replace(/^./, (c) => c.toUpperCase()), marked: /notes-(warn|bad)/.test(e.className) }; };
    const rest = [...document.querySelectorAll("#menu .m-go:not([hidden])")].map((b) => b.dataset.page).filter((x) => !MENU_FIRST.includes(x)).map(go).filter((x) => x.marked);
    return { label: "APAD", items: [...MENU_FIRST.map(go).map((x) => ({ label: x.name, sub: x.says, tone: x.marked ? "warn" : x.page === "update" && updateReady() ? "news" : "", run: () => openMenu(x.page) })),
      { label: "More", sub: !rest.length ? "Sign-in, safe copies, stop APAD" : rest.length === 1 && !/needs? you/i.test(rest[0].says) ? `${rest[0].name}: ${rest[0].says}` : `Look at ${rest.map((x) => x.name).join(" and ")}`, tone: rest.length ? "warn" : "", run: () => openMenu() }] };
  }
  /** its words are asked for when it opens; what comes back changes them in place */
  function askMenu() { if (Date.now() - healthAt > 60000) loadHealth(); if (!info.devFolder) loadUpdateCore(); loadNotes(true); }

  // ---- the projects ----
  const NOT_ASKED = { roots: [], projects: [] }; let lastProjects = NOT_ASKED;
  async function startSession(p, opts = {}) {
    try {
      fit.fit();
      const r = await api("/api/sessions", { method: "POST", body: JSON.stringify({ path: p.path, cols: term.cols, rows: term.rows, ...opts }) });
      attach(r.session);
    } catch (e) { if (e.message !== "unauthorized") alert(e.message); }
  }

  // the page with no session open: one sentence, one button. What asks comes first, what an error stopped next; else where one was last
  let lastTalk = { key: "", title: "", id: "" }, restGoes = () => {};
  function restNow() {
    if (lastProjects === NOT_ASKED) return null;
    if (panel.isLost() && matchMedia("(max-width: 720px)").matches) return { head: lostWords[0], say: lostWords.slice(1).join(" ") };
    const at = lastSessions.map((s) => ({ s, p: panel.place(s) })), of = (is) => at.filter((x) => x.p.is === is).sort((a, b) => a.p.at - b.p.at)[0], first = of("asks") || of("failed") || of("ready");
    if (first) return { head: first.p.is === "asks" ? `${first.s.name} needs your answer` : first.p.is === "ready" ? `${first.s.name} is ready to go on` : `${first.s.name}: stopped by an error`, say: first.p.says.join("\n"), does: "Open", go: () => attach(first.s) };
    const p = lastProjects.projects.slice().sort((a, b) => (b.last || 0) - (a.last || 0) || a.name.localeCompare(b.name))[0];
    if (!p) return { head: "Start with your first project", say: "A project is a folder that APAD works in. Make one, and its first session opens.", does: "New project", go: () => newProject(), have: true };
    const own = lastSessions.filter((s) => s.mode !== "task" && pkey(s.path) === pkey(p.path) && (s.running || s.canResume)).sort((a, b) => Number(b.running) - Number(a.running) || b.startedAt.localeCompare(a.startedAt))[0];
    if (!own) askTalk(p); const talk = own || (lastTalk.id && lastTalk.key.startsWith(`${p.path} `) ? lastTalk : null), was = `Last time you were in ${p.name}`, title = talk && talk.title;
    if (!talk) return { head: "No session waits for you", say: p.last ? `${was}.` : `No session yet. Start one in ${p.name}, or choose another project.`, does: "New session there", go: () => startSession(p) };
    return { head: "No session waits for you", say: title ? `${was}: ${title}${/[.?!…]$/.test(title) ? "" : "."}` : `${was}.`, does: own && own.running ? "Open" : "Open project", go: () => (own && own.running ? attach(own) : panel.project(p.path)) }; // never resumed by itself: a new session costs less than an old conversation read again
  }
  /** the last conversation of the project one was in last, asked for once for each time it changed */
  async function askTalk(p) {
    const key = `${p.path} ${p.last || 0}`; if (lastTalk.key === key || current) return; const old = lastTalk; lastTalk = { key, title: "", id: "", ...(old.key.startsWith(`${p.path} `) ? { title: old.title, id: old.id } : {}) };
    try { const c = (await api(`/api/conversations?path=${encodeURIComponent(p.path)}&from=0`)).conversations[0]; if (lastTalk.key === key) { lastTalk = { key, title: (c && c.title) || "", id: (c && c.id) || "" }; renderHome(); } } catch {}
  }
  function renderHome() {
    if (current) return; const x = restNow(), text = (id, t) => { if ($(id).textContent !== t) $(id).textContent = t; }, go = $("rest-go"); $("rest").hidden = !x; if (!x) return;
    text("rest-title", x.head); text("rest-say", x.say); go.hidden = !x.does || panel.isLost(); text("rest-go", x.does || ""); $("rest-have").hidden = !x.have || panel.isLost(); restGoes = x.go; // not connected: nothing here can be done
    go.classList.toggle("primary", !(info.claude && info.claude.usable === false)); // Claude Code missing or not signed in: the Get started list above is what comes first
  }
  $("rest-go").onclick = async () => { const b = $("rest-go"); if (b.getAttribute("aria-disabled")) return; b.setAttribute("aria-disabled", "true"); try { await restGoes(); } finally { b.removeAttribute("aria-disabled"); } };

  // a page that shows the same as before is not drawn again: `changed(what, answer)` = is it another answer than the last one
  const shownAs = {};
  const changed = (what, v) => { const t = JSON.stringify(v); return shownAs[what] !== t && (shownAs[what] = t, true); };
  /** after a change in the list at hand: drawn as an answer of the server, so that the next one is compared with it; a list that has not come yet stays one that has not come */
  const projectsAnew = () => { if (lastProjects !== NOT_ASKED) setProjects({ ...lastProjects }); };
  function setProjects(pr) {
    // its history may be made while its dialog is open, first the branch and later a commit: asked again until there is a line
    const p = $("launch").open && launchProject, now = p && $("launch-copy").hidden && pr.projects.find((x) => x.path === p.path);
    if (now && now.git) { p.git = p.git || now.git; if (info.projectBackup) loadCopy(p); }
    const none = !lastProjects.projects.length; lastProjects = pr; if (workWas) workAgain(pr.projects); if (none && pr.projects.length) setInfo(info); talksLook(); if (!changed("projects", pr)) return; panel.draw(); renderHome(); if ($("launch").open && launchProject) { renderLaunchGuard(launchProject); renderLaunchAway(launchProject); }
  }
  // QB-01, QC-02: what stands in a visible page stays current. `fresh` (the server looks into the folders now): when the
  // user comes back to the page, after a turn's end and after the user's own step; the timer only asks what the server knows
  function lookAgain(fresh = true) {
    if (document.hidden || !$("login").hidden) return;
    const q = fresh ? "?fresh=1" : "";
    api("/api/projects" + q).then(setProjects).catch(() => {}); api("/api/playbook" + q).then(setPlaybook).catch(() => {}); loadRules();
    if ($("launch").open && launchProject && (fresh || !gateAsks)) loadGate(launchProject); // what an open dialog says of the checks may have changed in another page, or by git
  }
  setInterval(() => lookAgain(false), 15000);
  for (const [on, ev] of [[document, "visibilitychange"], [window, "focus"]]) on.addEventListener(ev, () => lookAgain());

  // ---- D139 (e) the Work page of one project: a sentence, what waits for the user, the columns in the order of the work,
  // and the whole list of plans. Every text comes from the project's files: shown as text, never as HTML. Asked again when
  // a session changes (setSessions) and when the page is looked at again; `more`: the long lists shown whole ----
  const wEl = (tag, cls, ...kids) => nEl(tag, cls, ...kids.filter(Boolean)); // what a card lacks is left out
  const WORK_PLANS = 3, WORK_ROWS = 8;
  // path: the pages opened one from the other, the last one is shown: a task ({ id, title, one: the server's answer }) or "How a
  // task moves" ({ how, title, from: the station whose smaller task this is }). Each keeps where one was on it (top, pick, wk)
  let work = null; // { p, board, at, err, gone, plans, more, busy, again, drawn, top, wk, path, view }
  let workAway = null; // the same, left for a session that was opened from it: the browser's Back leads to it again
  const workNew = (p) => ({ p, board: null, at: 0, err: "", gone: false, plans: false, more: new Set(), busy: false, again: false, drawn: "", top: 0, wk: "", path: [], view: null });
  function openWork(p) { const w = workNew(p); w.panel = panel.where(); workOpen(w); drawWork(); workFocus(); workTrail(); askWork(); }
  /** the focus where the reading begins, the page's first line, or on `e`. A ring shows there only while the keyboard is used (`keys`) */
  const workFocus = (e) => (e || $("work-body").querySelector(".work-line") || $("work-title")).focus({ preventScroll: true });
  document.addEventListener("keydown", (e) => { if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) $("work").classList.add("keys"); }, true); document.addEventListener("pointerdown", () => $("work").classList.remove("keys"), true);
  const workLine = (e) => { e.tabIndex = -1; e.dataset.wk = "line"; return e; };
  function workOpen(w) {
    if (work) leaveTask();
    workAway = null; work = w; w.drawn = ""; for (const at of ["work", "work-two"]) fixFresh(at, w.p.path); $("work-body").replaceChildren(); $("work-title").textContent = `Work in ${w.p.name}`;
    if (!$("work").open) $("work").showModal();
    workShown();
  }
  /** back on the page one left for a session, or that a reload of the browser's page closed */
  function workReturn(w) {
    for (const t of w.path) t.back = true; // one that is gone by now: the board
    workOpen(w); if (w.path.length) { showTask(); return; }
    w.err = ""; drawWork();
    $("work-scroll").scrollTop = w.top; workFocus([...$("work-body").querySelectorAll("[data-wk]")].find((x) => x.dataset.wk === w.wk)); workTrail(); askWork();
  }
  /** tells the server which project this page shows: it looks for changes there for as long (D139 d); a new connection knows nothing */
  function workShown() { if (events && events.readyState === WebSocket.OPEN) events.send(JSON.stringify({ type: "work", path: work ? work.p.path : projOn ? proj.path : "" })); }
  async function askWork() {
    const w = work; if (!w) { askBoard(); return; } if (w.path.length && w.path.at(-1).how) return; // that page asks nothing
    if (w.busy) { w.again = true; return; } // one question at a time; what changed meanwhile is asked for once more
    w.busy = true; const t = w.path.at(-1); let err = "", gone = false;
    try {
      const a = await api("/api/work?path=" + encodeURIComponent(w.p.path) + (t ? "&task=" + encodeURIComponent(t.id) : ""));
      w.from = a.from || null; w.state = a.state; if (!t) w.board = a.work; else if (a.task) t.one = a.task; else throw new Error("APAD's answer does not hold this task."); if (t) t.back = false;
      (t || w).at = Date.now();
    } catch (e) { if (e.message === "unauthorized") { if (work === w) $("work").close(); return; } err = e.message; gone = e.status === 403; if (e.status === 404 && t && t.back && work === w && w.path.at(-1) === t) { w.busy = w.again = false; leaveTask(); w.path = []; w.plans = false; $("work-body").replaceChildren(); drawWork(); workFocus(); workTrail(); askWork(); return; } }
    w.busy = false; if (work !== w) return;
    if (gone) { leaveTask(); w.board = null; w.path = []; w.plans = false; w.gone = true; w.err = err; $("work-body").replaceChildren(); drawWork(); if (!$("work").contains(document.activeElement)) workFocus(); workTrail(); return; } // nothing of it stands any more: neither the board nor a task
    w.gone = false;
    if (w.path.at(-1) === t) { w.err = err; drawWork(); } else w.again = true; // another page is open by now
    if (w.again) { w.again = false; askWork(); }
  }
  /** since when a card is as it is, in words; "" = not known */
  function workWhen(c) {
    if (c.at === null || c.byFile) return ""; // the time of a file is not the day it was done
    const d = new Date(c.at), days = Math.round((new Date(now()).setHours(0, 0, 0, 0) - new Date(c.at).setHours(0, 0, 0, 0)) / 86400e3), ses = c.kind === "session" || c.state === "working", noted = c.kind === "task" && !ses && c.state !== "done" && c.state !== "off" ? "noted " : "";
    const date = d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
    if (days > 14 || days < 0) return noted + date;
    if (c.day) return noted + (days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);
    if (days > 0 && now() - c.at > 12 * 3600e3) return days === 1 ? `${ses ? "since " : noted}yesterday` : ses ? `for ${days} days` : `${noted}${days} days ago`; // last night's is still "3 h ago"
    const ago = agoText(c.at); return ses && ago !== "just now" ? `for ${ago.replace(/ ago$/, "")}` : noted + ago;
  }
  /** what goes on with the time alone, in place: how long ago on the board's cards; on a task's page all that it tells of times */
  const workAges = () => { workFrom(); if (work.path.length) { if (work.view && !work.path.at(-1).how) taskTold(); return; } for (const e of $("work-body").querySelectorAll(".work-at")) { const t = workWhen(e._card); if (e.textContent !== t) e.textContent = t; } };
  /** the one line for when steps of other devices may be missing here (`from`, D101 j); "" = nothing says so */
  function workBehind(f) {
    if (!f) return ""; if (f.stopped) return "This project does not sync on this computer: steps from your other devices may be missing.";
    const names = (l) => nNames(l.map((d) => d.name || "another device")), on = f.devices.filter((d) => !d.stopped), off = f.devices.filter((d) => d.stopped);
    const said = [f.asOf && on.length && `Not heard from ${on.length > 1 ? "your other devices" : names(on)} since ${artWhen(f.asOf)}`, off.length && `${f.asOf && on.length ? "this" : "This"} project does not sync on ${names(off)}`].filter(Boolean).join(", and ");
    return said && `${said}: newer steps may be missing.`;
  }
  function workFrom() { const w = work, t = w.path.at(-1), e = $("work-from"), say = (t ? !t.how && t.one : w.board) ? workBehind(w.from) : ""; e.hidden = !say; if (e.textContent !== say) e.textContent = say; }
  /** `say`: the card's sentence too; a heading that says the same already needs none. What opens has the chevron, and nothing else has.
   *  `first`: its place among what waits for the user, from 0; each of those has its button below its text, the first one the page's most visible */
  function workCard(c, say, first) {
    const waits = first !== undefined, name = c.kind === "session" && c.title === work.p.name ? "Unnamed session" : c.title, when = workWhen(c), at = when && wEl("span", "work-at", when); if (at) at._card = c;
    const one = /^[^.!?]*\.$/.test(c.text) ? c.text.slice(0, -1) : c.text; // one sentence with a time after it needs no full stop
    const small = (say || at) && wEl("small", "", say && wEl("span", c.state === "waiting" ? "work-need" : "", one), say && at && (c.text === "Idle." ? " " : " · "), at), text = wEl("span", "work-t", wEl("b", "", name), small);
    if (c.kind === "task" && c.id) { // the task's own page, and beside it what answers its question, or the session that has it
      const go = btn("work-in", "", "", () => openTask(c)), to = waits && workNeed(c), open = to && btn("work-open", "", to.tip, to.run);
      if (open) { open.textContent = to.say; open.setAttribute("aria-label", to.name); if (!to.list) open.dataset.live = ""; open.dataset.wk = `answer ${c.id}`; open.classList.toggle("primary", first === 0); }
      go.dataset.wk = `task ${c.id}`; go.append(text); return wEl("div", `work-card work-task${to ? " work-ask" : ""}`, go, open);
    }
    if (!c.session) return wEl("div", "work-card", text);
    const b = btn(waits ? "work-card work-ask" : "work-in", "", "", () => workSession(c.session)); b.dataset.wk = `${waits ? "wait" : "col"} ${c.session}`; b.dataset.live = ""; b.append(text);
    if (!waits) return wEl("div", "work-card work-task", b); b.append(wEl("span", `work-open${first === 0 ? " primary" : ""}`, ANSWER_THERE)); return b;
  }
  const workGone = () => document.body.classList.contains("offline"), workShut = () => { $("work").close(); if ($("launch").open) $("launch").close(); };
  /** closed for a session: the browser's Back returns to where one was */
  function workLeave() {
    const w = work, a = document.activeElement; if (!w.path.length) { w.top = $("work-scroll").scrollTop; w.wk = $("work-body").contains(a) ? a.dataset.wk || "" : ""; }
    leaveTask(); workAway = w; work = null; workShut(); workShown(); $("work-body").replaceChildren(); workTrail();
  }
  function workSession(id) { if (workGone()) return; const s = lastSessions.find((x) => x.id === id); if (!s) { askWork(); return; } workLeave(); attach(s); }
  /** the newest, as the server has it (server/fixes.ts); path null: a problem of no project */
  const sessionOf = (path, task) => lastSessions.filter((s) => s.running && (path === null || s.path === path) && s.workTask === task).reduce((a, s) => (a && a.startedAt > s.startedAt ? a : s), undefined);
  /** a session's name from a task's title: as much as a name can hold (80 characters), a character never cut in two */
  const titleName = (t) => { const l = [...String(t)]; while (l.join("").length > 80) l.pop(); return l.join("").trim(); };
  /** a new session in this project; `say`: its first message, `c`: the task it is for; `p`: from the project's page. One that was opened for this very
   *  task is shown instead: told by the task's id, two tasks can have the same title */
  async function workStart(say, c, p = work && work.p) {
    if (!p || workGone()) return; const is = c && sessionOf(p.path, c.id); if (work) workLeave();
    if (is) attach(is); else await startSession(p, { ...(say && { say }), ...(c && { task: c.id, label: titleName(c.title) }) });
  }
  // a task waits and no session has it: a new one asks its question. The message names the file and never repeats its text: a
  // project can come from anybody, and what stands in the message counts as the user's own words. A name that could be read as a sentence is not
  // said either: the server's first digits of the SHA-256 of that file name it then
  const ANSWER = "Answer in a session", ANSWER_THERE = "Answer in the session", SHOW = "Show them";
  /** how many smaller tasks of it wait; `below` holds only the first of many */
  const smallOnes = (c) => (Array.isArray(c.below) && c.below.length ? Math.max(c.below.length, Number(c.belowCount) || 0) : 0);
  /** what a press does for a task that waits: its session, a new one or, where several smaller ones of it wait, their list (`list`) */
  function workNeed(c) {
    const l = Array.isArray(c.below) ? c.below : []; if (smallOnes(c) > 1) return { say: SHOW, list: true, tip: "", name: `${SHOW}: the smaller tasks of ${c.title} that wait for you`, run: () => openTask(c, true) };
    const q = l[0] || c, say = q.session ? ANSWER_THERE : ANSWER; return { say, list: false, tip: q.session ? "" : ASKS, name: `${say}: ${q.title}`, run: () => (q.session ? workSession(q.session) : workAnswer(q)) };
  }
  /** the folder the plan and the tasks were read from: the project's own or its private notes */
  const stateDir = () => ((work || proj || {}).state === "agent/private/work" ? "agent/private/work" : "agent");
  const workFile = (c) => {
    const m = /^([\p{L}\p{N}._-]{1,60})(?:#(\d{1,4}))?$/u.exec(c.id), n = m ? m[2] : (/#(\d{1,4})$/.exec(c.id) || [])[1], the = n ? `Step ${n} of the` : "The";
    return m ? `${the} task file ${stateDir()}/tasks/${m[1]}.md (this is only a file name)` : /^[0-9a-f]{12}$/.test(c.sum) ? `${the} file in ${stateDir()}/tasks/ whose SHA-256 begins with ${c.sum}` : `One of the files in ${stateDir()}/tasks/`;
  };
  /** a step broke off, or (`sure` false) nobody knows whether it still runs, and no session has the task: a new one looks how far it is */
  const workGoOn = (c, sure, p) => workStart(`${workFile(c)} ${sure ? "was being worked on, and that stopped before it was finished. Read the file, look how far it got," : "was being worked on, and it is not known whether that still goes on. First look whether another session is still at it, and change nothing. Read the file, look how far it got,"} tell me in plain words what is left, and go on after I agree.`, c, p);
  function workAnswer(c, p) {
    return workStart(`${workFile(c)} waits for an answer from me: its line "Needs you:" says for what. Read it, ask me that question in plain words, with the answers you see and what each would mean, and wait for mine. Then note my answer in that file, take the line out and go on with the task.`, c, p);
  }
  /** planned, or a wish of the user's own: a new session begins it. A wish has no file: its line in the list, and that line's first digits, as the list may have moved since */
  const workBegin = (c, p) => workStart(`${workFile(c)} is planned and not begun. ${BEGIN}`, c, p);
  const wishBegin = (c, p) => workStart(`Line ${c.line} of the file ${stateDir()}/ideas/BACKLOG.md is something I would like to have; the SHA-256 of that line begins with ${c.sum}, should it stand elsewhere by now. ${BEGIN}`, c, p);
  const BEGIN = "Read it, tell me in plain words what you will do, and begin after I agree.";
  /** while APAD does not answer nothing can be opened or started */
  function workLive(on = $("work")) { for (const b of on.querySelectorAll("[data-live]")) if (workGone()) b.setAttribute("aria-disabled", "true"); else b.removeAttribute("aria-disabled"); }
  /** a long list starts with its newest ones; `max` null = all of it */
  function workRows(id, list, max, say, first) {
    const w = work, all = w.more.has(id), box = wEl("div", "work-rows", ...(all ? list : list.slice(0, max)).map((c, i) => workCard(c, say(c), first ? i : undefined)));
    if (list.length > max) { const b = btn("work-all", "", "", () => { if (all) w.more.delete(id); else w.more.add(id); drawWork(); }); b.dataset.wk = `more ${id}`; b.setAttribute("aria-expanded", String(all)); b.textContent = all ? "Show fewer" : `Show ${list.length - max} more`; box.append(b); }
    return box;
  }
  /** What two devices changed, with the one button for all of it, whether both versions could be read or not. `draw`: the words, without what each line would repeat */
  function twoBox(notes, path, draw) {
    const l = notes.filter((n) => n.fix === TWO_FIX); return fixSpot("work-two", path, l.length ? TWO_FIX : "", { problem: { title: "Changed on two devices", left: "both versions are still there" }, kids: draw(l.map((n) => ({ ...n, text: n.text.replace(/^Changed on two devices\. ?/, "").replace(/ ?Both versions are kept\.$/, "") }))) });
  }
  function workPlans(on) {
    const w = work, s = $("work-scroll"); if (on) w.top = s.scrollTop;
    w.plans = on; drawWork(); s.scrollTop = on ? 0 : w.top;
    workFocus(!on && $("work-body").querySelector("[data-wk=plans]")); workTrail();
  }
  const oneList = matchMedia("(max-width: 720px)"); oneList.addEventListener("change", () => { if (work && $("work").open) drawWork(); });
  function drawWork() {
    const w = work, t = w.path.at(-1), b = w.board, has = t ? t.how || t.one : b, body = $("work-body"), from = w.path.at(-2);
    $("work-loading").hidden = !!has || !!w.err; $("work-err").hidden = !w.err; const cut = w.err === NOT_ANSWERING; $("work-err-head").hidden = !cut; $("work-err-text").textContent = w.err && w.gone ? "This project is not here any more: its folder was moved, renamed or deleted, or it is in none of the projects folders in Settings." : w.err ? `${cut ? "This page keeps trying. " : ""}${t ? "This task" : "The work of this project"} could not be read${cut ? " yet." : `. ${w.err}`}` : ""; $("work-err").classList.toggle("over", !!has); $("work-settings").hidden = !w.gone;
    $("work-offline").hidden = !has || !!(t && t.how); $("work-offline-text").textContent = has ? `This page keeps trying. What you see is how it stood at ${clock((t || w).at)}.` : "";
    workFrom(); $("work-back").setAttribute("aria-label", from ? `Back to ${from.title}` : t ? `Back to ${w.plans ? "the list of plans" : "the board"}` : w.plans ? "Back to the board" : "Back");
    if (t) { if (t.how) drawHow(t); else drawTask(t); return; }
    const sign = JSON.stringify([b, w.plans, [...w.more], oneList.matches]); if (w.drawn === sign) { workAges(); return; } w.drawn = sign;
    const had = body.contains(document.activeElement) && document.activeElement.dataset.wk, top = $("work-scroll").scrollTop; body.replaceChildren();
    if (!b) return;
    // the user's own wishes first, in the column and in the list
    const mine = b.planned.filter((c) => c.by === "user"), tasks = b.planned.filter((c) => c.by === null), ideas = b.planned.filter((c) => c.by === "claude"), plans = [...mine, ...tasks, ...ideas], open = (l) => l.filter((c) => c.state !== "waiting"); // what waits stands in its strip
    if (w.plans) {
      body.append(workLine(wEl("h3", "work-line", "Planned")));
      for (const [head, l] of [["You asked for", mine], ["Ready to start", tasks], ["Suggested", ideas]]) if (l.length) body.append(wEl("section", "work-plans", wEl("h4", "", `${head} (${l.length})`),
        wEl("ul", "", ...l.map((c) => wEl("li", "", ...planRow(c))))));
      if (!plans.length) body.append(wEl("p", "dim", "Nothing is planned any more."));
    } else {
      const act = (text, cls, title, run) => { const x = btn(`work-open${cls}`, "", title, run); x.textContent = text; x.dataset.live = ""; x.dataset.wk = `do ${text}`; return x; }, lost = b.notes.filter((n) => !n.left && n.fix !== TWO_FIX), left = b.notes.filter((n) => n.left && n.fix !== TWO_FIX), noteList = (l) => l.map((n) => wEl("li", "", n.title && wEl("b", "", `${n.title}${n.text ? ": " : ""}`), n.text));
      body.append(workLine(wEl("h3", "work-line", ...b.line.split(/(?<=\.) /).flatMap((s, i) => [...(i ? [" "] : []), wEl("span", "", s)])))); // a line breaks between two sentences first
      if (b.empty) body.append(wEl("div", "work-begin", wEl("p", "", "To begin, start a session and say what you would like to have."), act("Start a session", " primary", "", () => workStart())));
      const two = twoBox(b.notes, w.p.path, (l) => [wEl("ul", "", ...noteList(l)), wEl("p", "prob-kept", "Both versions are kept.")]);
      const some = b.planned.length + b.progress.length + b.done.length > 0, spot = fixSpot("work", w.p.path, (lost.find((n) => n.fix) || {}).fix, { problem: { title: some ? `${plural(lost.length, "thing")} could not be shown` : "The tasks cannot be shown", left: `${lost.length === 1 ? "it" : "they"} still cannot be shown` }, kids: lost.length ? [wEl("ul", "", ...noteList(lost)), some && wEl("p", "", "Everything else is here.")].filter(Boolean) : [] });
      for (const e of [spot, two]) if (e) body.append(e); // what is wrong stands together, before what waits for an answer
      if (b.waiting.length) body.append(wEl("section", "work-wait", wEl("h4", "", "Waiting for you"), workRows("waiting", b.waiting, 6, () => true, true)));
      const cols = [], counted = /; \d+ planned\.$/.test(b.line); // a number that the first line has said stands in no heading
      if (open(plans).length) { const l = open(plans).slice(0, WORK_PLANS), box = wEl("div", "work-rows", ...l.map((c) => workCard(c, false)));
        if (plans.length > l.length || plans.some((c) => c.more)) { const all = btn("work-all", "", "", () => workPlans(true)); all.dataset.wk = "plans"; all.textContent = plans.length === 1 ? "More about it" : "See the whole list"; box.append(all); }
        cols.push([["Planned", counted ? 0 : open(plans).length, box]]); }
      if (open(b.progress).length) cols.push([["In progress", 0, workRows("progress", open(b.progress), WORK_ROWS, (c) => !/^In progress\b/.test(c.text))]]);
      if (oneList.matches) cols.reverse(); // one below the other: what goes on now before what comes later
      const off = b.done.filter((c) => c.state === "off"), done = open(b.done).filter((c) => c.state !== "off"), last = []; // what was dropped was not done
      if (done.length) last.push(["Done", done.length, workRows("done", done, WORK_ROWS, () => false), "work-over"]); if (off.length) last.push(["Dropped, not done", off.length, workRows("off", off, WORK_PLANS, () => false), "work-over"]); if (last.length) cols.push(last);
      if (cols.length) { const grid = wEl("div", "work-cols", ...cols.map((col) => wEl("div", "", ...col.map(([head, n, box, cls]) => wEl("section", cls || "", wEl("h4", "", n ? `${head} (${n})` : head), box))))); grid.style.setProperty("--n", cols.length); body.append(grid); }
      if (left.length) body.append(wEl("ul", "work-notes", ...noteList(left)));
    }
    workLive(); $("work-scroll").scrollTop = top;
    if (had) workFocus([...body.querySelectorAll("[data-wk]")].find((x) => x.dataset.wk === had) || (/^fix:/.test(had) && body.querySelector(".fix-part [data-k]")));
  }
  /** a line of the whole list: what it brings below its title; a task opens its page, a wish has none */
  const planRow = (c) => {
    const kids = [wEl("b", "", c.title), c.more && wEl("small", "", c.more), c.state === "waiting" && wEl("small", "work-need", "Waits for you")]; if (c.kind !== "task" || !c.id) return kids;
    const b = btn("work-in", "", "", () => openTask(c)); b.dataset.wk = `task ${c.id}`; b.append(wEl("span", "work-t", ...kids)); return [wEl("div", "work-card work-task", b)];
  };

  // ---- D139 (e) one task's page: where it is and who has it, its way as an orbit (web/orbit.js), what happened at the
  // station chosen, its smaller tasks, every step in words ----
  const STATION = apadOrbit.STATION, RESULT = { pass: "done", fail: "found a problem", running: "now", stopped: "stopped" }, TRY = ["", "", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
  /** `list`: opened at its smaller tasks */
  function openTask(c, list) {
    const w = work, s = $("work-scroll"); if (!w.path.length) w.top = s.scrollTop;
    const i = w.path.findIndex((t) => t.id === c.id); leaveTask(); // one that is open already below: back to it
    if (i >= 0) w.path.length = i + 1; else w.path.push({ id: c.id, title: c.title, one: null, at: 0, list });
    showTask();
  }
  function openHow(from) { leaveTask(); work.path.push({ how: true, id: null, title: HOW, from }); showTask(); }
  function leaveTask() {
    const w = work, t = w.path.at(-1), a = document.activeElement; if (t && w.view) { t.top = $("work-scroll").scrollTop; t.pick = w.view.pick; t.wk = $("work-body").contains(a) ? a.dataset.wk || "" : ""; t.seen = true; }
    if (w.view && w.view.map) w.view.map.end(); w.view = null; w.drawn = "";
  }
  function showTask() {
    const t = work.path.at(-1); work.err = ""; $("work-body").replaceChildren(); drawWork();
    const back = work.view && t.seen, at = back && t.wk && [...$("work-body").querySelectorAll("[data-wk]")].find((x) => x.dataset.wk === t.wk); $("work-scroll").scrollTop = back ? t.top : 0; workFocus(at); workTrail(); askWork();
  }
  function workBack() {
    const w = work; leaveTask(); const was = w.path.pop(); if (!was) { if (w.plans) workPlans(false); return; }
    if (w.path.length) { showTask(); return; }
    w.err = ""; $("work-body").replaceChildren(); drawWork(); $("work-scroll").scrollTop = w.top;
    workFocus([...$("work-body").querySelectorAll("[data-wk]")].find((x) => x.dataset.wk === `task ${was.id}`)); workTrail(); askWork();
  }
  // the browser's own Back (a phone's too): one entry for each page deep. What is open decides, the entries only follow it
  let workAt = (history.state && history.state.work) || 0, workGoing = 0; // the entry the browser is at; a step of ours that has not arrived: the timer that gives it up
  // The one trail: on a phone the panel and a small menu are pages of it too. The Work page lies over the panel, the panel over a session that was opened from the Work page
  const workUpper = () => !!work && $("work").open, pagesOf = (w) => 1 + Number(w.plans) + w.path.length, below = () => (workUpper() ? panel.depth() : 0);
  const workDeep = () => panel.depth() + (workUpper() ? pagesOf(work) : workAway ? pagesOf(workAway) + 1 : 0), workUp = () => { if (!workUpper()) panel.back(); else if (workIn()) workBack(); else $("work").close(); };
  function workTrail() {
    if (workGoing) return; const deep = workDeep(); if (workAt === deep && deep) try { history.replaceState(workNote(deep), ""); } catch {} // refused like the steps below; the entry keeps what it says
    while (workAt < deep) { try { history.pushState(workNote(workAt + 1), ""); } catch { return; } if (((history.state && history.state.work) || 0) === workAt) return; workAt++; } // a browser leaves out steps beyond 200 in 10 s without a word: one counted all the same, and the way back would lead out of APAD
    // the way back can be left out the same way, or refused with an error (Safari): it is given up after a second, so that the next Back counts again
    if (workAt > deep) { workGoing = setTimeout(() => { workGoing = 0; }, 1000); try { history.go(deep - workAt); } catch { clearTimeout(workGoing); workGoing = 0; } }
  }
  /** what the entry of page `k` holds: enough to open it again after a reload (`at`), and whether it is a session opened from there (`away`) */
  function workNote(k) {
    const w = workUpper() ? work : workAway; k -= below(); if (!w || k < 1) return { work: k + below() }; const n = k - 1 - Number(w.plans); return { work: k + below(), away: w === workAway && k > pagesOf(w), at: { path: w.p.path, plans: w.plans && k > 1, pages: w.path.slice(0, Math.max(0, n)).map((t) => (t.how ? { how: true, from: t.from } : { id: t.id, title: t.title })) } };
  }
  let workWas = history.state && history.state.work && history.state.at ? history.state : null; // the page was loaded again while the Work page was open, or a session opened from it
  /** once the projects are known: back to where one was; a project that is gone leads to the start page */
  function workAgain(projects) {
    const s = workWas; workWas = null; if (!s || work || workAway) return; const p = projects.find((x) => x.path === s.at.path); if (!p) { workTrail(); return; }
    const w = workNew(p); w.plans = !!s.at.plans; w.path = (Array.isArray(s.at.pages) ? s.at.pages : []).flatMap((t) => (t && t.how ? [{ how: true, id: null, title: HOW, from: Object.hasOwn(STATION, t.from) ? t.from : null }] : t && typeof t.id === "string" ? [{ id: t.id, title: String(t.title), one: null, at: 0, back: true }] : []));
    if (s.away) { workAway = w; workTrail(); } else workReturn(w);
  }
  addEventListener("popstate", (e) => { const ours = workGoing, was = workAt, deep = workDeep(); clearTimeout(ours); workAt = (e.state && e.state.work) || 0; workGoing = -1; let under = null;
    const at = was > deep && workAt < was ? Math.min(workAt, Math.max(0, deep - 1)) : workAt; // entries of pages long closed were still there: Back closes the page that is open all the same
    if (!ours && workAway && !workUpper()) { if (at <= pagesOf(workAway)) while (panel.depth()) panel.back(); if (at && at <= pagesOf(workAway)) { under = workAway.panel; workReturn(workAway); } else if (!at) workAway = null; } if (!ours) while (workDeep() > at) workUp(); if (under && workUpper()) panel.again(under); /* the project's page it was opened from lies below it again */ workGoing = 0; workTrail(); }); // Forward leads nowhere: it is taken back
  /** a moment as day and time of day */
  const workSince = (t) => { const d = new Date(t), days = Math.round((new Date(now()).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400e3); return `${days === 0 ? "today" : days === 1 ? "yesterday" : `${d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })},`} ${clock(t)}`; };
  const workMoment = (t) => { const s = workSince(t); return /^today /.test(s) ? s.replace("today", "at") : /^yesterday /.test(s) ? s.replace("yesterday", "yesterday at") : `on ${s}`; };
  const orbitFor = (t) => Number.isFinite(t) ? apadOrbit.spent(Math.max(0, now() - t) / 60e3) : "";
  /** where the task is and who has it. What the server says stands for itself where the record does not say it better */
  function taskWhere(one) {
    const n = one.now, st = n && Object.hasOwn(STATION, n.station) ? STATION[n.station] : null, text = String(one.text || ""), visits = Array.isArray(one.visits) ? one.visits : [], whole = (t) => wEl("span", "work-at", t), rounds = one.tries > 1 ? whole(`${TRY[one.tries] || `${one.tries}th`} round`) : "", since = n && orbitFor(n.since) && whole(`for ${orbitFor(n.since)}`), there = n && n.on && whole(`on ${n.on}`); // another device works on it
    const rest = text.replace(/\.$/, "").replace(/, steps not recorded$/, ""), /* the line in the drawing's place says that */ dots = (...l) => l.filter(Boolean).flatMap((x, i) => (i ? [" · ", x] : [x])), who = (list) => [...new Set(list)].flatMap((r, i) => { const e = wEl("b", "work-role", r); e.style.setProperty("--role", apadOrbit.HUE[r] || "inherit"); return i ? [" and ", e] : [e]; });
    if (one.state === "waiting") return dots(wEl("b", "need", "Waits for you"), rest, since);
    if (one.state === "working") return dots(wEl("b", "now", rest), since);
    if (n && n.quiet && one.state !== "off") return [wEl("b", "need", `It may have stopped: no sign for ${orbitFor(n.sign) || "more than 15 min"}.`)]; // never "for 3 h", as if it went on
    if (!n || !st || !st[1] || one.state === "off") return dots(n && n.state === "done" && one.state !== "off" ? wEl("b", "ok", rest || "Done") : rest, n && n.byFile && Number.isFinite(n.since) && whole(`its file was changed ${workSince(n.since)}`));
    const last = visits.filter((v) => v && v.station === n.station).at(-1), at = who([...visits.filter((v) => v && v.result === "running" && !v.quiet && Object.hasOwn(STATION, v.station) && STATION[v.station][1]), ...(last ? [last] : [{ station: n.station }])].map(apadOrbit.roleOf));
    if (n.state === "done") { const all = visits.map((v) => v && v.minutes); return dots(wEl("b", "ok", "Done"), Number.isFinite(n.since) && whole(workSince(n.since)), !one.cut && all.every((m) => Number.isFinite(m)) && whole(`${apadOrbit.spent(all.reduce((a, m) => a + m, 0))} in all`)); }
    if (n.state === "waiting") return dots(rest, `waiting${Object.hasOwn(STATION, n.next) ? ` for ${STATION[n.next][3]}` : ""}${Number.isFinite(n.since) ? ` for ${orbitFor(n.since)}` : ""}`, rounds); // between two steps
    if (n.state === "unknown") return dots(rest, rounds); // the work may still go on: only what the server says
    if (n.state === "stopped") return dots(wEl("b", "need", `Stopped${Number.isFinite(n.since) ? ` ${workMoment(n.since)}` : ""} during ${st[3]}`), wEl("span", "", ...at), last && last.why, rounds);
    const fix = / is fixing what [^:]* found(?=[:.]|$)/.exec(rest), cut = fix ? fix.index + fix[0].length : rest.length; // the server says who fixes what: its reason stands beside it
    if (fix) return dots(wEl("span", "", wEl("b", "now", rest.slice(0, cut)), rest.slice(cut)), since, rounds);
    return dots(wEl("b", "now", st[2]), wEl("span", "", ...at), there, since, rounds);
  }
  /** the steps without a sign beside one that works: the head names each of them in a line of its own */
  const taskSilent = (one) => (one.now && one.now.state === "running" && !one.now.quiet && one.state !== "off" && Array.isArray(one.visits) ? one.visits.filter((v) => v && v.result === "running" && v.quiet && Object.hasOwn(STATION, v.station) && STATION[v.station][1]) : []);
  /** the session its button opens: where a step may have stopped, that step's */
  const taskSession = (one) => { const l = taskSilent(one); return l.length ? (l.find((v) => v.session) || {}).session || null : one.session; };
  function drawTask(t) {
    const w = work, body = $("work-body"), one = t.one; if (!one) return;
    let v = w.view; const fresh = !v;
    if (fresh) {
      v = w.view = { pick: "", parts: "", map: null, el: {} }; const E = v.el;
      E.title = workLine(wEl("h3", "work-line")); E.where = wEl("p", "work-where"); E.now = wEl("div", "work-now", E.where); E.small = wEl("div", "work-small", wEl("span", "need"), btn("work-open", "", "", () => { const to = workNeed({ title: t.title, below: t.one.below, belowCount: t.one.belowCount }); if (to.list) toParts(); else to.run(); }));E.act = wEl("div", "work-act"); E.key = wEl("p", "dim work-key"); E.signs = wEl("details", "work-fold work-signs", wEl("summary", "", "What the signs mean"), E.key); E.more = wEl("p", "dim work-more"); E.kin = wEl("div", "work-kin"); E.two = wEl("div", "work-pair"); E.notes = wEl("ul", "work-notes"); E.map = wEl("div", "work-map"); E.say = wEl("div", "work-say"); E.say.setAttribute("role", "status"); E.none = wEl("p", "dim", "The steps of this task are not recorded, so there is no way to draw."); E.none.classList.add("work-none"); E.parts = wEl("section", "work-parts"); E.steps = wEl("ol", "work-steps");
      E.again = btn("work-all work-again", "", "", () => { pickStation(""); v.map.fly(); }); E.again.textContent = "Replay"; E.again.setAttribute("aria-label", "Replay the way of this task"); if (!matchMedia("(prefers-reduced-motion: reduce)").matches) E.now.append(E.again);
      E.session = btn("work-open primary", "", "", () => workSession(taskSession(t.one))); E.session.dataset.live = ""; E.session.dataset.wk = "session";
      E.answer = btn("work-open primary", "", ASKS, () => workAnswer({ id: t.id, title: t.title, sum: t.one.sum })); E.answer.textContent = ANSWER; E.answer.dataset.live = ""; E.answer.dataset.wk = "answer";
      E.goon = btn("work-open primary", "", ASKS, () => workGoOn({ id: t.id, title: t.title, sum: t.one.sum }, !!t.one.now && t.one.now.state === "stopped")); E.goon.dataset.live = ""; E.goon.dataset.wk = "go on";
      E.how = btn("work-all", "", "", () => openHow(null)); E.how.textContent = HOW; E.how.dataset.wk = "how"; E.again.dataset.wk = "again";
      E.fold = wEl("details", "work-fold", wEl("summary", "", "Every step so far"), E.steps); E.fold.addEventListener("toggle", taskSteps);
      body.replaceChildren(E.title, E.now, E.act, E.small, E.two, E.kin, E.more, E.none, E.map, E.say, E.signs, wEl("div", "work-kin", E.how), E.parts, E.fold, E.notes);
    }
    const E = v.el, legs = apadOrbit.legs(one); t.title = one.title || t.title; E.title.textContent = t.title; E.more.textContent = one.more ? `What it is for: ${one.more}` : ""; E.more.hidden = !one.more;
    E.none.hidden = legs.length > 0; for (const e of [E.signs, E.map, E.say, E.fold, E.again]) e.hidden = !legs.length;
    const asks = one.state === "waiting", halted = !asks && !!one.now && one.now.state === "stopped" && one.state !== "off", quiet = taskSilent(one).length > 0 || (!asks && !!one.now && !!one.now.quiet && one.state !== "off"), unsure = quiet || (!asks && !!one.now && one.now.state === "unknown" && !one.now.on && one.state !== "off"); // how a step on another device ended no session here can say
    E.session.textContent = asks ? ANSWER_THERE : quiet ? "Look into the session" : "Open the session"; E.goon.textContent = halted ? "Go on in a session" : quiet ? "Open a session" : "Ask how it ended"; const main = taskSession(one) ? E.session : asks ? E.answer : halted || unsure ? E.goon : null; if (E.act.firstChild !== main) { const at = E.act.contains(document.activeElement); E.act.replaceChildren(...(main ? [main] : [])); if (at) workFocus(main); } E.act.hidden = !main;
    const need = Array.isArray(one.below) ? one.below : [], [said, press] = E.small.children; for (const b of [E.session, E.answer, E.goon]) b.classList.toggle("primary", asks || !need.length); /* what waits for the user is the one green button */ if (!need.length && press === document.activeElement) workFocus(); E.small.hidden = !need.length;
    if (need.length) { // its smaller tasks that wait
      const n = smallOnes(one), to = workNeed({ title: t.title, below: need, belowCount: n }), text = n === 1 ? `1 smaller task waits for you: ${need[0].text}` : `${n} smaller tasks wait for you`; if (said.textContent !== text) said.textContent = text;
      press.textContent = to.say; press.title = to.tip; press.setAttribute("aria-label", to.name); press.dataset.wk = "small"; press.classList.toggle("primary", !asks); if (to.list) { delete press.dataset.live; press.removeAttribute("aria-disabled"); } else press.dataset.live = "";
    }
    const kin = JSON.stringify([one.part]);
    if (v.kin !== kin) { v.kin = kin; const up = one.part && btn("work-all", "", "", () => openTask(one.part)); if (up) { up.textContent = `Part of: ${one.part.title}`; up.dataset.wk = "up"; } E.kin.replaceChildren(...(up ? [up] : [])); E.kin.hidden = !up; }
    const parts = JSON.stringify(one.parts || []);
    if (v.parts !== parts) {
      const had = E.parts.contains(document.activeElement) && document.activeElement.dataset.wk; v.parts = parts; const l = Array.isArray(one.parts) ? one.parts : []; E.parts.hidden = !l.length;
      E.parts.replaceChildren(wEl("h4", "", "Smaller tasks"), partRows(one)); if (had) workFocus([...E.parts.querySelectorAll("[data-wk]")].find((x) => x.dataset.wk === had));
    }
    const told = Array.isArray(one.notes) ? one.notes : [], notes = told.filter((n) => n.fix !== TWO_FIX), two = JSON.stringify(told.filter((n) => n.fix === TWO_FIX));
    if (v.two !== two || two === "[]") { const at = E.two.contains(document.activeElement); v.two = two; keepFocus(E.two, () => { const box = twoBox(told, w.p.path, (l) => [...l.map((n) => n.text && wEl("p", "", n.text)).filter(Boolean), wEl("p", "prob-kept", "Both versions are kept.")]); E.two.replaceChildren(...(box ? [box] : [])); E.two.hidden = !box; }); if (at && !E.two.contains(document.activeElement)) workFocus(); }
    E.notes.replaceChildren(...notes.map((n) => wEl("li", "", n.title && wEl("b", "", `${n.title}${n.text ? ": " : ""}`), n.text))); E.notes.hidden = !notes.length;
    if (legs.length) {
      if (!v.map) {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.id = "work-orbit"; svg.setAttribute("role", "group"); svg.setAttribute("aria-label", "The way of this task from station to station. “Every step so far” below tells it as a list."); E.map.append(svg);
        v.map = apadOrbit.chart(svg, { pick: pickStation, tick: taskTold, now });
      }
      v.map.show(one, fresh); if (fresh && t.seen) v.map.stop(); // come back to: it stands as it was left
    }
    if (fresh && t.pick && v.map) { v.pick = t.pick; v.map.choose(t.pick); }
    taskTold(); workLive(); if (t.list) { t.list = false; toParts(); }
  }
  /** the smaller tasks of a task, what waits for the user first */
  function partRows(one) {
    const asks = (c) => Number(c.state === "waiting"), list = [...(Array.isArray(one.parts) ? one.parts : [])].sort((a, b) => asks(b) - asks(a));
    return wEl("div", "work-rows", ...list.map((c) => workCard({ kind: "task", at: null, session: null, ...c }, true, c.state === "waiting" ? 1 : undefined)));
  }
  /** to the list of the smaller tasks, the first one in focus */
  function toParts() { const list = work.view.el.parts, b = list.querySelector("button"); if (!b) return; list.scrollIntoView({ block: "start" }); b.focus({ preventScroll: true }); }

  // ---- "How a task moves": the same drawing without a task. A station opens to the smaller steps inside it, a smaller task
  // among them to the whole drawing again, a page deeper ----
  const HOW = "How a task moves", stationName = apadOrbit.nameOf, stationDoes = (k) => Object.hasOwn(apadOrbit.DOES, k) && wEl("div", "work-does", apadOrbit.DOES[k]);
  function drawHow(t) {
    const w = work; if (w.view) return; const v = w.view = { pick: t.pick || "", map: null, el: {} }, E = v.el, svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), level = w.path.filter((x) => x.how).length;
    E.map = wEl("div", "work-map", svg); E.say = wEl("div", "work-say"); E.say.setAttribute("role", "status");
    svg.id = "work-orbit"; svg.setAttribute("role", "group"); svg.setAttribute("aria-label", "The stations of a task, in the order of the work. Choose one to get the smaller steps inside it as a list.");
    $("work-body").replaceChildren(...[workLine(wEl("h3", "work-line", HOW)), t.from && wEl("p", "work-where", `A smaller task inside “${stationName(t.from)}” · level ${level}`),
      wEl("p", "dim work-more", `${t.from ? "It goes the same way as the whole task. " : "Every station has its own role. "}A no goes to the coordinator, who sends the task to whoever can fix it. Dotted ways are only for some tasks. Choose a station to see the smaller steps inside it.`), E.map, E.say].filter(Boolean));
    v.map = apadOrbit.chart(svg, { pick: pickStation, tick: taskTold, now }); v.map.show(null); v.map.choose(v.pick); howTold(v);
  }
  function howTold(v) {
    const k = v.pick, steps = apadOrbit.INSIDE[k];
    const list = steps && wEl("ol", "work-inside", ...steps.map(([step, who]) => { if (!who) { const b = btn("work-all", "", "The whole drawing again, for a smaller task", () => openHow(k)); b.textContent = step; b.dataset.wk = "deeper"; return wEl("li", "", b); }
      const r = wEl("small", "work-role", who); r.style.setProperty("--role", apadOrbit.HUE[who] || "inherit"); return wEl("li", "", wEl("span", "", step, r)); })); if (list) list.setAttribute("role", "list"); // without its numbers some screen readers no longer call it one
    sayBox(v, k && `Inside “${stationName(k)}”`, !k ? [] : [stationDoes(k), list || wEl("div", "dim", k === "idea" ? "Here a task begins: with a wish of yours, or an idea from a session." : "Here a task ends, and the next idea can begin.")].filter(Boolean));
  }
  /** what a station tells: its head with Close, and below it `say` */
  function sayBox(v, head, say) {
    const E = v.el.say; E.classList.toggle("chosen", !!v.pick); if (!E.childElementCount) { v.told = wEl("div", "work-told"); v.head = wEl("h4", ""); const x = btn("work-all", "", "", shutStation); x.textContent = "Close"; v.bar = wEl("div", "work-sayhead", v.head, x); E.append(v.bar, v.told); }
    v.bar.hidden = !v.pick; if (v.head.textContent !== head) v.head.textContent = head; setKids(v.told, say);
  }
  function shutStation() { const g = $("work-orbit").querySelector(`[data-n="${work.view.pick}"]`); pickStation(""); g.focus({ preventScroll: true }); }
  function pickStation(k) { const v = work.view; v.pick = k; v.map.choose(k); taskTold(); if (!k) return;
    const at = $("work-orbit").querySelector(`[data-n="${k}"] .sh`).getBoundingClientRect(), under = at.bottom + 12 - v.el.say.getBoundingClientRect().top; if (under > 0 && at.top < innerHeight) $("work-scroll").scrollTop += under; } // what it tells never lies over the station itself
  const setKids = (e, kids) => { const n = wEl("div", "", ...kids); workLive(n); if (e.innerHTML === n.innerHTML) return; const at = e.contains(document.activeElement) && document.activeElement.dataset.wk; e.replaceChildren(...n.childNodes); const to = at && [...e.querySelectorAll("[data-wk]")].find((x) => x.dataset.wk === at); if (to) to.focus({ preventScroll: true }); }; // what says the same stays, and so does the focus
  /** all that goes on with the time: where it is, the station chosen, the steps */
  function taskTold() {
    const w = work, v = w && w.view, t = w && w.path.at(-1); if (v && t && t.how) { howTold(v); return; } if (!v || !t || !t.one) return;
    setKids(v.el.where, [...taskWhere(t.one), ...taskSilent(t.one).map((x) => wEl("b", "need work-beside", `${apadOrbit.roleOf(x)} may have stopped: no sign for ${orbitFor(x.sign) || "more than 15 min"}.`))]); if (!v.map) return;
    const k = v.pick, legs = v.map.legs(), seen = legs.filter((l) => l.visit), told = (l, head) => wEl("div", "", wEl("b", resultLook(l.visit), `${head}${resultWord(l.visit)}`), ` · ${apadOrbit.spent(v.map.minutes(l.visit))}`, l.visit.why && ` · ${l.visit.why}`);
    let say = [], head = "";
    if (k) {
      const s = STATION[k], here = seen.filter((l) => l.to === k); head = [stationName(k), s[1]].filter(Boolean).join(" · ");
      if (k === "hub") say = seen.flatMap((l) => l.fixes.map((i) => wEl("div", "", `${apadOrbit.roleOf(seen[i].visit)} found a problem${seen[i].visit.why ? `: ${seen[i].visit.why.replace(/\.$/, "")}` : ""}. Sent to ${apadOrbit.roleOf(l.visit)}.`)));
      else if (k === "you") say = t.one.state === "waiting" || t.one.state === "working" ? [wEl("div", t.one.state === "waiting" ? "need" : "now", t.one.text)] : [];
      else if (k === "idea") say = seen.length && Number.isFinite(seen[0].visit.at) ? [wEl("div", "", `Taken up ${new Date(seen[0].visit.at).toLocaleDateString([], { month: "short", day: "numeric" })}, ${clock(seen[0].visit.at)}.`)] : [];
      else if (k === "done") say = legs.at(-1).to !== "done" ? [] : [wEl("div", "", t.one.text || "Done.")];
      else {
        const times = here.map((l) => v.map.minutes(l.visit)), bad = here.filter((l) => l.visit.result === "fail").length, sum = here.length > 1 && [`${here.length} visits`, !t.one.cut && times.every((m) => m !== null) && `${apadOrbit.spent(times.reduce((a, m) => a + m, 0))} in all`, bad && `${bad} ${bad === 1 ? "problem" : "problems"} found`].filter(Boolean).join(", ");
        say = [sum && wEl("div", "", sum), ...here.map((l, i) => told(l, here.length > 1 ? `${i + 1}. ` : ""))].filter(Boolean);
      }
      if (!say.length) say = [wEl("div", "dim", k === "hub" ? "No problem was sent on here." : k === "you" ? "Nothing waits for you here." : k === "done" ? "Not there yet." : passedBy(t.one, k, v.map.passed(k)))];
      const does = stationDoes(k); if (does) say.unshift(does);
      if ((k === "backend" || k === "frontend") && Array.isArray(t.one.parts) && t.one.parts.length) { const b = btn("work-all", "", "", toParts); b.textContent = `${plural(t.one.parts.length, "smaller task")}, below`; b.dataset.wk = "parts"; say.push(wEl("div", "", b)); } // both build them
    }
    const lastAt = new Map(seen.map((l) => [l.to, l.visit.result])), red = [...lastAt.values()].includes("fail"), rings = v.map.rings(), dashed = [rings.has("halt") && "stopped", rings.has("mute") && "no sign for a while"].filter(Boolean).join(", or "), key = ["The rocket is where the task is; bigger clouds mean a longer step.", "Green: done.", rings.has("now") && "Light ring: now.", rings.has("you") && "Amber: it waits for you.", dashed && `Amber, dashed: ${dashed}.`, seen.some((l) => l.red) && "Red smoke: a problem on its way to whoever fixes it; thin and faint once it is fixed.", red && "Red station: a problem was found there.", v.map.unknown() && "A dashed line: its time is not recorded.", "Dotted ways are only for some tasks.", "Choose a station to see more."].filter(Boolean).join(" ");
    if (v.el.key.textContent !== key) v.el.key.textContent = key;
    sayBox(v, head, say); taskSteps();
  }
  /** why there is nothing to tell of a station: only here it says whether the record names that the change does not need it */
  function passedBy(one, k, by) {
    if (one.now && one.now.next === k) return "This comes next."; if (!by) return "This task has not been here.";
    return work.view.map.skipped(k) ? "Skipped: this change does not need it." : "Skipped: no stop recorded here.";
  }
  const resultLook = (x) => ({ pass: "ok", fail: "bad", running: work.view.map.silent(x) ? "need" : "now", stopped: "need" }[x.result] || "dim"); // amber only for what waits or stopped
  const resultWord = (x) => (work.view.map.silent(x) ? "no sign for a while" : x.on ? (x.result ? `${RESULT[x.result]}, on ${x.on}` : `ran ${x.on === "this computer" ? "in another copy of this project" : `on ${x.on}`}; ending not known here`) : RESULT[x.result] || "result not recorded");
  function taskSteps() {
    const v = work && work.view; if (!v || !v.map || !v.el.fold.open) return;
    setKids(v.el.steps, v.map.legs().filter((l) => l.visit).map((l) => { const x = l.visit, wait = Number.isFinite(x.waited) && x.waited >= 15 ? `began ${apadOrbit.spent(x.waited)} after the step before` : "";
      return wEl("li", "", wEl("span", resultLook(x), `${stationName(l.to)} · ${apadOrbit.roleOf(x)}: ${resultWord(x)}`), wEl("small", "", [apadOrbit.spent(v.map.minutes(x)), x.why, wait].filter(Boolean).join(" · "))); }));
  }
  // ---- a project's page (web/panel.js draws it, D141 l): its board and its past conversations, asked for while the page is in sight ----
  let proj = null, projOn = false; // { path, board, failed, busy, again; list: past conversations or null, next: where older ones begin or null, lost, reading, stale, key }
  function enterProject(path) {
    if (path === (projOn ? proj.path : null)) return; projOn = !!path;
    if (path && !(proj && proj.path === path)) proj = { path, board: null, failed: false, busy: false, again: false, list: null, next: null, lost: false, reading: false, stale: false, key: "" };
    workShown(); if (projOn) { askBoard(); askTalks(); }
  }
  async function askBoard() {
    const a = proj; if (!projOn || work || !lastProjects.projects.some((p) => p.path === a.path)) return; if (a.busy) { a.again = true; return; }
    a.busy = true; try { const r = await api("/api/work?path=" + encodeURIComponent(a.path)); a.board = r.work; a.state = r.state; a.failed = false; } catch (e) { if (e.message !== "unauthorized") a.failed = true; }
    a.busy = false; if (proj === a) panel.draw(); if (a.again) { a.again = false; if (proj === a) askBoard(); }
  }
  const talksKey = (path) => { const p = projOf(path); return p ? `${p.last || 0} ${p.conversations}` : ""; }, talksLook = () => { if (projOn && proj.failed) askBoard(); if (projOn && !proj.reading && (proj.lost || proj.key !== talksKey(proj.path))) askTalks(); }; // with each list of projects: what could not be read is tried again
  /** the newest page of the past conversations, or (`older`) the next one. An answer can hold none of this project's: its folder at Claude Code can be shared with another path */
  async function askTalks(older = false) {
    const a = proj; if (!projOn || !projOf(a.path) || (older && a.next === null)) return; if (a.reading) {
      if (!older) { a.stale = true; return; } if (a.reads || a.wants) return; // one press, one page
      a.wants = true; await a.reading; a.wants = false; return proj === a ? askTalks(true) : undefined; } // pressed while the newest are read again: its turn comes
    let done; a.reading = new Promise((ok) => { done = ok; }); a.reads = older; a.key = talksKey(a.path); let from = older ? a.next : 0; const got = [];
    try {
      do { const r = await api(`/api/conversations?path=${encodeURIComponent(a.path)}&from=${from}`); got.push(...r.conversations); from = r.next; } while (!got.length && from !== null);
      const old = a.list || [], both = older ? [old, got] : [got, from === null ? [] : old], ids = new Set(both[0].map((c) => c.id)); // what came first counts: a new one moves the others on by a place
      if (older || a.list === null || from === null) a.next = from; a.list = [...both[0], ...both[1].filter((c) => !ids.has(c.id))]; a.lost = false;
    } catch (e) { if (e.message !== "unauthorized") a.lost = true; }
    a.reading = false; done(); if (proj === a) panel.draw(); if (a.stale) { a.stale = false; if (proj === a) await askTalks(); }
  }
  /** its past conversations without those of a session in the list (`shown`: how many of these were left out) */
  function projTalks(p) {
    const a = proj && proj.path === p.path ? proj : null, own = new Set(lastSessions.filter((s) => s.mode !== "task" && pkey(s.path) === pkey(p.path)).map((s) => s.claudeSessionId)), all = (a && a.list) || [], list = all.filter((c) => !own.has(c.id));
    return { known: !!(a && a.list), failed: !!(a && a.lost), list: list.map((c) => ({ id: c.id, title: c.title || "Unnamed session", at: c.mtime })), shown: all.length - list.length, next: !!a && a.next !== null };
  }
  /** goes on with a conversation: in its session where one has it, else in a new one; without an id the newest */
  function goOn(p, id) {
    const s = id && lastSessions.find((x) => x.mode !== "task" && x.claudeSessionId === id); if (s && s.running) { attach(s); return; } if (s && s.canResume) return resumeSession(s);
    return startSession(p, id ? { mode: "resume", resumeId: id } : { mode: "continue" });
  }
  /** To do and Done. To do: what waits for the user, then what was begun, then what is planned, then the user's own wishes; not what an open session has, as that stands
   *  above, and not what Claude suggests. null = not known yet; `more`: the Work page has something that neither list says; `unread`: and some of it could not be read; `failed`: APAD could not ask just now, what was known before still stands */
  function projWork(p) {
    const b = proj && proj.path === p.path && proj.board; if (!b) return proj && proj.path === p.path && proj.failed ? { failed: true } : null;
    const own = lastSessions.filter((s) => s.running && pkey(s.path) === pkey(p.path)), held = (c) => own.some((s) => s.workTask === c.id || s.id === c.session), task = (c) => c.kind === "task" && !!c.id, out = [], page = (c, list) => { openWork(p); openTask(c, list); };
    const add = (c, x) => out.push({ key: `task ${c.id}`, title: c.title, starts: true, ...x });
    for (const c of b.waiting.filter(task)) { // one that waits only as smaller ones of it do stands for these
      const below = Array.isArray(c.below) ? c.below : [], l = (below.length ? below : [c]).filter((x) => !held(x)); if (!l.length) continue;
      if (smallOnes(c) > 1 && l.length > 1) add(c, { says: c.text, waits: true, does: SHOW, starts: false, run: () => page(c, true) }); else add(c, { says: below.length ? l[0].text : c.text, waits: true, does: "Answer", run: () => workAnswer(l[0], p) });
    }
    const begun = b.progress.filter((c) => task(c) && c.state !== "waiting" && !held(c)), now1 = (c) => c.state === "running" || c.state === "working";
    for (const c of begun.filter((x) => !now1(x))) add(c, { says: c.text, does: "Go on", run: () => workGoOn(c, c.state === "stopped", p) });
    for (const c of begun.filter(now1)) add(c, { says: c.text, does: "Show it", starts: false, run: () => page(c) }); // a step of it runs somewhere: nothing to start
    for (const c of b.planned.filter((x) => task(x) && x.state === "planned" && !held(x))) add(c, { says: IN_NEW, does: "Start", run: () => workBegin(c, p) });
    for (const i of b.planned.filter((x) => x.kind === "idea" && x.by === "user" && Number.isInteger(x.line) && /^[0-9a-f]{12}$/.test(x.sum))) { const c = { ...i, id: `idea ${i.sum}` }; if (!held(c)) add(c, { says: IN_NEW, does: "Start", run: () => wishBegin(c, p) }); }
    const done = b.done.filter((c) => task(c) && c.state === "done").map((c) => ({ key: `done ${c.id}`, title: c.title, at: c.byFile ? null : c.at, day: c.day, starts: !!c.conv, leads: c.conv ? "Go on with its session" : "Its page in this project's work", run: () => (c.conv ? goOn(p, c.conv) : page(c)) }));
    return { failed: proj.failed, noted: b.noted, todo: out, done, more: b.notes.length > 0 || b.planned.some((c) => c.by === "claude") || b.done.some((c) => c.state === "off"), unread: b.notes.some((n) => !n.left) };
  }
  const IN_NEW = "Starts a new session for this.";
  $("launch-work").onclick = () => openWork(launchProject);
  const workIn = () => work && (work.plans || work.path.length > 0);
  $("work-back").onclick = workUp;
  $("work-body").addEventListener("click", (e) => { const b = e.target.closest("button[data-wk]"); if (b && document.activeElement !== b) b.focus({ preventScroll: true }); }, true); // Safari gives a pressed button no focus: Back returns to it
  $("work-retry").onclick = () => { workFocus(); work.err = ""; drawWork(); askWork(); };
  $("work-settings").onclick = () => { workShut(); openMenu("settings"); };
  /** Escape first closes what a chosen station tells */
  const workPanel = () => !!(work && work.view && work.view.pick) && (shutStation(), true);
  document.addEventListener("keydown", (e) => { const d = e.target.closest && e.target.closest("dialog"); if (e.key === "Escape" && $("work").open && (!d || d === $("work"))) { e.preventDefault(); if (!workPanel()) workUp(); } }); // `closedby` none: Escape is taken here, a phone's Back goes to the browser's entries (popstate)
  $("work").addEventListener("cancel", (e) => { if (workPanel()) e.preventDefault(); else if (workIn()) { e.preventDefault(); workBack(); } }); // a browser that does not know `closedby`
  $("work").addEventListener("close", () => { workTrail(); if ($("work").open || !work) return; leaveTask(); work = null; workShown(); askBoard(); $("work-body").replaceChildren(); }); // the event comes late: the page may be open again
  for (const [on, ev] of [[document, "visibilitychange"], [window, "focus"]]) on.addEventListener(ev, () => { if (!document.hidden) { askWork(); askTalks(); } });

  // ---- Project settings: where its files are, git, its copies and rules, and a session started with options ----
  let launchProject = null;
  async function openLaunch(p) {
    gateShow = false; launchProject = p; launchGitSaid = null; for (const id of ["launch-git", "launch-copy", "launch-gate", FIX_CHECKS, GATE_SWITCH, "launch-look", "launch-rules"]) fixFresh(id, p.path); fixUi(GATE_SWITCH, p.path).no = 0;
    $("launch-name").textContent = p.name;
    const rootName = p.root ? String(p.root).replace(/[\\/]+$/, "").split(/[\\/]/).pop() : ""; // D76: no full path on screen (it is in the tooltip)
    $("launch-path").textContent = `${rootName ? `In ${rootName}` : "Project"}${p.git && p.git.branch ? ` · branch ${p.git.branch}` : ""}`; $("launch-path").title = p.path; $("launch-adv").open = false;
    $("launch-folder").textContent = p.path; // D88: where the files are, in words, and one click to open it
    $("launch-open-folder").onclick = async () => { try { await api("/api/projects/open", { method: "POST", body: JSON.stringify({ path: p.path }) }); } catch (e) { if (e.message !== "unauthorized") $("launch-err").textContent = e.message; } };
    $("launch-args").value = ""; $("launch-label").value = ""; $("launch-err").textContent = "";
    previewLaunch();
    renderLaunchOthers(p); // D97: who else works on this project, before a second session starts
    launchSeen.clear(); launchLooks = new Set(["copy", "gate"]); const looked = (what) => () => { if (launchProject === p && launchLooks.delete(what)) keepFocus($("launch"), launchFixes); };
    renderCopy(copyOf(p)); loadCopy(p).finally(looked("copy")); // D132; asked for every project: the row may be older than its history
    renderGate(p.git && p.git.fails ? { path: p.path, test: "fails", fix: "apad:test", early: true } : null); loadGate(p).finally(looked("gate")); // D134; its row knows already that the self-test fails
    renderMockups(null); loadMockups(p); // D135
    fixFresh(GUARD, p.path); fixUi(GUARD, p.path).came = false; awayNo = AWAY_OK; renderLaunchGuard(p); renderLaunchAway(p); // D146
    { const g = gitStates.get(pkey(p.path)); renderLaunchGit(g || null); // D96: what is known now, then a fresh answer (asked once a minute at most)
      if (p.git && info && info.gitCheck !== false) { launchLooks.add("git"); launchFixes();
        api("/api/git?path=" + encodeURIComponent(p.path)).then((r) => { const now = gitStates.get(pkey(p.path)); if (r.git) { if (!now || !(now.at > r.git.at)) setGit(r.git); } else if (r.moved && launchProject === p) { gitStates.delete(pkey(p.path)); $("launch-gitstate").hidden = true; } else if (!r.checking) renderLaunchGit(null); if (!r.checking && !r.moved) looked("git")(); }).catch(() => { if (!g) renderLaunchGit(null); looked("git")(); });
        // R10-05: the answer comes as an event; a server that never answers is said, not "checking…" forever
        setTimeout(() => { if ($("launch").open && launchProject === p && !gitStates.has(pkey(p.path))) { $("launch-gitstate").hidden = false; $("launch-gitstate").textContent = "Git: its server has not answered yet; APAD keeps trying in the background."; looked("git")(); } }, 20000); } }
    $("launch-brain").hidden = !!p.brain; $("launch-addbrain").hidden = false; $("launch-brain-msg").textContent = "";
    $("launch-brain-text").textContent = "This project is not set up yet: it has no place where sessions keep its status and lessons.";
    if (!p.brain) brainPreview(p);
    $("launch-git-wrap").hidden = !!p.git; $("launch-git").checked = false;
    launchRulesWord = { path: "", text: "" }; renderLaunchRules(p); // D124
    $("launch").showModal();
  }
  async function launch() {
    const p = launchProject;
    const opts = { path: p.path, mode: "new", args: $("launch-args").value, label: $("launch-label").value, cols: term.cols, rows: term.rows };
    try {
      fit.fit(); opts.cols = term.cols; opts.rows = term.rows;
      const r = await api("/api/sessions", { method: "POST", body: JSON.stringify(opts) });
      $("launch").close();
      attach(r.session);
    } catch (e) { if (e.message !== "unauthorized") $("launch-err").textContent = e.message; } // QB-02: inline, dialog stays open
  }
  // QB-02: the exact command line, shown before anything runs (positional words = Claude's initial prompt)
  let launchRefused = false; const launchButtons = () => { $("launch-new").disabled = launchRefused; };
  let previewTimer = null;
  function previewLaunch() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      const p = launchProject; if (!p) return;
      try {
        const r = await api("/api/sessions/preview", { method: "POST", body: JSON.stringify({ path: p.path, mode: "new", args: $("launch-args").value }) });
        $("launch-cmd").textContent = r.short || r.line; $("launch-cmd").title = r.line; $("launch-err").textContent = "";
        launchRefused = false; launchButtons();
      } catch (e) {
        $("launch-cmd").textContent = ""; $("launch-err").textContent = e.message;
        launchRefused = true; launchButtons();
      }
    }, 200);
  }
  $("launch-args").addEventListener("input", previewLaunch);
  $("launch-new").onclick = () => launch();
  $("launch-cancel").onclick = () => $("launch").close();

  // ---- settings helper, first launch, restart notice (M4) ----
  let info = {}, autoHelperTried = false, knownOs = "";
  async function openHelper() {
    try { fit.fit(); const r = await api("/api/helper", { method: "POST", body: JSON.stringify({ cols: term.cols, rows: term.rows }) }); attach(r.session); }
    catch (e) { if (e.message !== "unauthorized") alert(e.message); }
  }
  $("settings-ai").onclick = () => { $("menu").close(); openHelper(); };
  // E2E-07: a note asked for by the user's own action (a task's next step) outranks older pending notices until answered
  let actionNote = null;
  // sugOver: the session that "Fix in a session" opened from the suggestion. Its notes lead back there, and stand above its text, not over it
  let sugOver = ""; const sugWaits = () => !!(actionNote && sugOver && current && current.id === sugOver);
  const actionNoteButtons = () => { const back = sugWaits(), works = actionNote.works && !back; return actionNote.short && !back ? [] : [...actionNote.actions.map((a) => ({ ...a, run: () => { actionNote = null; a.run(); } })), ...(back ? [{ label: "Back to the suggestion", quiet: actionNote.actions.length > 0 && !actionNote.hide, run: () => { actionNote = null; sugOver = ""; setInfo(info); void openSuggest(); } }] : []),
    { label: works ? "Got it" : "Hide", quiet: !actionNote.hide || back, run: () => { if (back) sugOver = ""; actionNote = works ? { ...actionNote, html: "APAD is working on it. If it needs you, it asks here.", actions: [], short: true } : null; setInfo(info); } }]; }; // one short line stays for as long as the session works
  function backNote(s) { actionTopnote("Your suggestion waits for this session, the Playbook sync. Its title and text stay as you wrote them.", []); actionNote.of = s.id; actionNote.stays = true; }
  function actionTopnote(html, actions) { actionNote = { html, actions: actions || [] }; topnote(html, actionNoteButtons()); }
  // D144: a newer version waits for an answer, and a playbook sync waits with it: {later: its version, html, actions, why, got: downloaded from this page}. Another
  // note may stand in its place; it is there again after that one. Only an answer takes it away: Later, on any page, or the update
  let offer = null, laters = 0; // laters: how often this page heard of a Later, so that no older answer brings the offer back
  const offerNote = () => [offer.html + (offer.why ? ` ${esc(offer.why)}` : ""), [...offer.actions, { label: "Later", quiet: true, run: offerLater }]];
  function setOffer(version, html, actions, got) { offer = { later: version, html, actions, got }; setInfo(info); }
  function dropOffer(version) { laters++; if (offer && offer.later === version) { offer = null; setInfo(info); } }
  async function offerLater() {
    const o = offer; if (!o) return;
    try { await api("/api/update/later", { method: "POST", body: JSON.stringify({ version: o.later }) }); dropOffer(o.later); }
    catch (e) { if (e.message !== "unauthorized" && offer === o) { o.why = `Later did not work. ${e.message}`; setInfo(info); } }
  }
  function topnote(html, actions, kind, head) { keepFocus($("topnote"), () => note($("topnote"), html, actions, kind, head)); }
  function note(n, html, actions, kind, head) { // kind: "bad" (it failed) or "warn" (the person is needed) sets the ground, `head` says what it is (D3a)
    if (!html && !(actions || []).some((a) => a.el)) { n.hidden = true; n.replaceChildren(); placeNotes(); return; }
    const at = n.querySelector(".safe-stopped")?.scrollTop;
    n.innerHTML = `${head ? `<b class="un-h">${esc(head)}</b> ` : ""}${html ? `<span>${html}</span>` : ""}`; // without words: the block of a problem says it (`el`)
    n.className = kind ? "n-" + kind : "";
    for (const a of actions || []) n.append(a.el ? a.el() : btn("banner-act" + (a.quiet ? " quiet" : ""), esc(a.label), a.label, a.run));
    n.hidden = false; const list = n.querySelector(".safe-stopped"); if (list && at) list.scrollTop = at; goesOn(n);
    placeNotes();
  }
  /** a list that is longer than its place shows that it goes on, until its end is seen */
  const goesOn = (n) => { for (const l of n.querySelectorAll(".safe-stopped")) l.classList.toggle("goes-on", l.scrollTop + l.clientHeight < l.scrollHeight - 2); };
  for (const n of [$("topnote"), $("safety-rows")]) { n.addEventListener("scroll", () => goesOn(n), true); new ResizeObserver(() => goesOn(n)).observe(n); }
  // D60 update core: the result of the last update / undo, in a place of its own until it is answered; the other notices
  // and the Get started list wait behind it. `updOwn`: what this page itself has to say about an update asked here (it
  // is on its way, or it was not started)
  let updOwn = null, updShown = "";
  const toSettings = (why) => (/APAD menu → Settings/.test(why || "") ? [{ label: "Open Settings", run: () => openMenu("settings") }] : []); // a reason that only a setting ends
  const updNoteUp = () => !!(updOwn || info.update);
  // the server's sentence says "then choose Retry"; where no Retry is offered (another copy, or none, is ready) it says so
  const updWhy = (t, retry) => (retry ? t || "" : String(t || "").replace(/, then choose Retry\./, ", then update again."));
  // a restart repairs an unfinished update too (D130), so in the portal the note and the Update page give that one advice
  const updRestart = (t) => String(t || "").replace(/([Qq])uit APAD and start it again/, (_, q) => `${q === "Q" ? "C" : "c"}hoose Restart APAD`);
  /** a version in a sentence: one named by its day is said by that day */
  const updDay = (v) => { const m = /^(\d{4})-(\d\d)-(\d\d)\b/.exec(v || ""); return !m ? (updName(v) ? `version ${v}` : "the version before") : `the version of ${new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString(undefined, { day: "numeric", month: "long", ...(+m[1] === new Date().getFullYear() ? {} : { year: "numeric" }) })}`; };
  /** What an update or a going back that did not finish needs, one sentence for the note and the Update page. `t`: what the server says stands in the way, "" when nothing does */
  const updStuck = (t, from) => `${t ? updRestart(t).replace(/^Going back to .+? did not finish\. /, "") : `Restart APAD to go back to ${updDay(from)}.`} Your settings, sessions and projects are untouched.`;
  function renderUpdateNote() {
    const u = info.update, n = $("updnote"); let x = updOwn;
    if (!x && u) {
      const ok = { label: "OK", quiet: u.state === "rolledback", run: async () => { try { await api("/api/update/seen", { method: "POST" }); } catch {} info.update = null; setInfo(info); releaseAuto(); } };
      const cutList = lastSessions.filter((s) => s.state === "interrupted" && Date.parse(s.endedAt) >= Date.parse(u.at)), cut = cutList.length, can = cutList.filter((s) => s.canResume).length;
      // "resume" only where the list offers it: a session without a conversation yet has nothing to go on with
      const paused = !cut ? "" : ` ${cut} session${cut > 1 ? "s were" : " was"} ${can ? "paused" : "closed"}; ` + (!can ? `${cut > 1 ? "they" : "it"} had no conversation yet.` : can === cut ? `resume ${cut > 1 ? "them" : "it"} from the list of sessions.` : `${can} of them can be resumed from the list of sessions.`);
      if (u.stuck) x = { head: u.kind === "undo" ? "Going back did not finish" : "Update did not finish", kind: "bad", html: esc(updStuck(/^The last update was interrupted\./.test(u.error) ? "" : u.error, u.fromVersion)) + paused, actions: [{ label: "Restart APAD", run: restartApad }, { ...ok, label: "Later", quiet: true }] };
      else if (u.state === "done") x = { head: "Update done", kind: "ok", html: `APAD is now version ${esc(u.version)}.${paused}`, actions: [ok, ...(u.canUndo ? [{ label: updBack(u), quiet: true, run: () => updateCoreGo("undo") }] : [])] };
      else if (u.state === "undone") x = { head: "Went back", kind: "ok", html: `APAD is back on version ${esc(u.version)}. Nothing else was changed.${paused}`, actions: [ok] };
      else x = { head: "Update not installed", kind: "bad", html: esc(updWhy(u.error, u.retry) || "The previous version still runs; nothing of yours was changed.") + paused, actions: [...toSettings(u.error), ...(u.retry ? [{ label: "Retry", quiet: !!toSettings(u.error).length, run: () => updateCoreGo("apply") }] : []), ok] };
    }
    const key = x ? JSON.stringify([x, u && u.at]) : ""; if (key === updShown) return; updShown = key; // a session's news does not redraw it under a finger
    if (x) note(n, x.html, x.actions, x.kind, x.head); else note(n, "");
  }
  // ---- R12: Get started checklist (Claude Code installed → signed in → settings), live, re-checks itself ----
  const gsKey = (c) => JSON.stringify([c.state, (c.signIn || {}).state, c.reduced, c.settingsIssue]);
  function renderGetStarted() { keepFocus($("getstarted"), drawGetStarted); }
  function drawGetStarted() {
    const g = $("getstarted"), c = info.claude || {}; gsWaits = "";
    if (updNoteUp()) { g.hidden = true; placeNotes(); return; }
    const show = c.state && (!c.usable || (c.onboardingPending && ["token", "api_key"].includes((c.signIn || {}).state)) || (c.reduced || []).length || c.configDirIssue || c.settingsFix || startSolved);
    if (startSolved && !c.settingsFix) startSolved.gone = true; else if (startSolved && startSolved.gone) startSolved = null; // broken anew
    if (!show || (!startSolved && getStartedDismissed === gsKey(c))) { g.hidden = true; return; }
    g.replaceChildren();
    const h = document.createElement("b"); g.append(h);
    const ul = document.createElement("ol"); g.append(ul); g.classList.remove("gs-stop");
    // only what is still to do; the list is called by its first line
    let gsTitle = c.usable && (c.reduced || []).length ? "Claude Code works in part" : "";
    const step = (title, text, actions) => { gsTitle = gsTitle || title; const l = li("gs-todo"); const t = document.createElement("span"); t.textContent = text; l.append(t); for (const a of actions || []) l.append(btn("fix", esc(a[0]), a[0], a[1])); ul.append(l); };
    const installed = c.state === "ok" || c.state === "rejects-flags", hide = () => btn("act", ic("x"), "Hide (comes back when something changes)", () => { if (startSolved) { startSolved = null; setInfo(info); if (current) endedBanner(current); return; } getStartedDismissed = gsKey(c); g.hidden = true; });
    // a file of Claude Code's own that it cannot read, or what a press here came to: the block first, with its title. Where no session can start for it, nothing else stands here
    if (startSolved) { // what the press came to, alone, with the next step; what else is to do comes when it is put away
      const [said, detail] = startSolved.text.split("\n"), p = nTop(nEl("p", "notes-calm", said), "fix:said"), go = startAgain(current); p.setAttribute("role", "status"); h.remove(); ul.remove(); if (current) banner("");
      const b = go && nBtn(go.label, { k: "fix:new", main: true }, go.run); if (b) b.classList.add("banner-act"); g.append(nEl("div", "gs-solved", ...[p, moreEl(detail, startSolved), b].filter(Boolean)), hide()); return showGetStarted(g, said);
    }
    const f = c.settingsFix || {}, file = claudeFile(c.settingsIssue), spot = fixSpot("start", null, f.fix, { own: f.own, problem: file, solved: (text) => { startSolved = { text }; setInfo(info); } });
    const alone = (title) => { h.remove(); ul.remove(); g.append(spot, hide()); g.classList.toggle("gs-stop", !!f.fix); gsTitle = title; };
    if (spot && noStart()) { alone(file.title); return showGetStarted(g, gsTitle); }
    if (spot) { const l = li("gs-todo gs-file"); l.append(spot); ul.append(l); }
    // QG-16: one click → the confirmation with the exact command, in view
    const install = ["Install Claude Code…", () => confirmTask("install-claude")];
    if (c.state === "rejects-flags") step("Claude Code works in part", "The command that starts Claude Code does not take APAD's options, so sessions start without them.", [["Settings", () => openMenu("settings")]]);
    else if (installed) {}
    else if (c.state === "missing" && (c.candidates || []).length) step("Install Claude Code", `${c.detail}.`, [[`Use ${c.candidates[0]}`, async () => { try { await api("/api/claude/use", { method: "POST", body: JSON.stringify({ path: c.candidates[0] }) }); } catch (e) { alert(e.message); } }], install]);
    else if (c.installing) step("Installing Claude Code", "Installing Claude Code (Anthropic's official installer)…", [["Watch", () => { const s = lastSessions.find((x) => x.taskId === "install-claude" && x.running); if (s) attach(s); }]]); // E2E-09
    else if (c.state === "hangs") step("Claude Code is slow to answer.", "It is installed. Wait a moment, then choose Check again.", [["Check again", () => { api("/api/claude?fresh=1").catch((e) => alert(e.message)); }]]); // there, so nothing to install; the answer comes with the live updates
    else step(c.state === "missing" ? "Install Claude Code" : "Claude Code does not start", c.state === "missing" ? "Claude Code is not installed yet." : `${c.detail}.`, [c.state === "missing" ? install : ["Reinstall Claude Code…", install[1]]]);
    const si = c.signIn || {};
    // QG-01: a sign-in state that cannot be read must not trap the user: "I am signed in — continue" (remembered here
    // until Claude Code answers clearly again)
    let assumed = false; try { assumed = si.state === "unknown" && localStorage.getItem("apad-assume-signed-in") === "1"; if (si.state !== "unknown") localStorage.removeItem("apad-assume-signed-in"); } catch {}
    const signedIn = ["machine", "token", "api_key"].includes(si.state) || assumed;
    const signIn = [["Sign in…", () => confirmTask("claude-login")], ["Other ways…", () => openKeys()]];
    if (!signedIn && c.state !== "hangs") step(si.state === "expired" ? "Sign in again" : "Sign in to Claude", !installed ? "Then sign in to Claude." : si.state === "expired" ? "Your Claude sign-in has run out." : si.state === "none" ? "You are not signed in to Claude yet." : `APAD could not check the sign-in (${si.note || "Claude Code gave no clear answer"}).`,
      !installed ? [] : si.state === "unknown" ? [...signIn, ["I am signed in", () => { try { localStorage.setItem("apad-assume-signed-in", "1"); } catch {} renderGetStarted(); }]] : signIn);
    if (c.onboardingPending && ["token", "api_key"].includes(si.state)) step("Skip Claude's first questions", "Claude Code would ask for a theme and a sign-in in every session, although you are signed in.", [["Skip them", async () => { if (!(await ask("Skip Claude Code's first questions? APAD notes in Claude Code's own settings that they were answered, and keeps a copy of that file.", "Skip them"))) return;
        try { const r = await api("/api/claude/skip-onboarding", { method: "POST" }); if (await ask(`Undo it again? Claude's first questions are skipped now.${r.backup ? " A backup was kept." : " (The file did not exist before.)"}`, "Undo")) { const u = await api("/api/claude/skip-onboarding/undo", { method: "POST" }); alert(`Restored: ${u.restored}`); } } catch (e) { if (!skipRefused(e)) alert(e.message); } }]]);
    if (c.configDirIssue) step("Claude's sign-in is missing", / does not exist$/.test(c.configDirIssue) ? "The folder where Claude keeps its sign-in is gone." : `${c.configDirIssue.replace(/^t/, "T")}.`, [[/ does not exist$/.test(c.configDirIssue) ? "Make a new one" : "Try again", async () => { try { await api("/api/claude/config-dir", { method: "POST" }); } catch (e) { alert(e.message); } }], ["Settings", () => openMenu("settings")]]);
    if (info.firstLaunch) step("Choose your project folders", "Choose where your projects are.", [["Settings", () => openMenu("settings")]]);
    if (spot && !gsTitle) { alone(file.title); return showGetStarted(g, gsTitle); }
    h.textContent = gsTitle = gsTitle || "Claude Code works in part";
    for (const r of c.reduced || []) { const l = li("gs-note"); l.textContent = "• " + r; ul.append(l); }
    if (installed && (c.reduced || []).length) { const l = li("gs-note"); l.append(covExcept("only when the installed Claude Code lacks options APAD uses (a reduced Claude Code)", btn("fix", "Update Claude Code…", "Update Claude Code", () => confirmTask("install-claude")))); ul.append(l); }
    if (!ul.children.length) { g.hidden = true; placeNotes(); return; }
    g.append(hide()); showGetStarted(g, gsTitle);
  }
  function showGetStarted(g, gsTitle) {
    // QG-01/QG-16: never over a running session — it folds into a line of the page's bar and its menu (the terminal keeps every row)
    if (current && current.running && !gsOpen) {
      g.hidden = true;
      gsWaits = gsTitle; panel.bar();
      return;
    }
    g.hidden = false;
    placeNotes();
  }
  /** the file is broken where Claude Code notes its first questions: the state gets the problem with its button, here and in Check APAD, from a fresh look */
  /** what the block says of a file of Claude Code's own that it cannot read; `t`: the server's sentence, whose first half is the title */
  const claudeFile = (t) => { const m = /^(Claude Code cannot read its own \w+ file), so (.+)$/s.exec(t || ""); return { title: m ? m[1] : "Claude Code cannot read one of its files", text: m ? m[2].replace(/^./, (c) => c.toUpperCase()) : t || "", left: "the file still cannot be read",
    does: m && /record file/.test(m[1]) ? `${FIX_OWN} Your projects and past sessions stay. Claude Code asks its first questions again, and for each folder whether you trust it; it may ask you to sign in. Connections to other programs that you added (MCP servers) have to be added again.` : m ? `${FIX_OWN} Claude Code then starts without your settings, until you put them into a new file.` : "" }; };
  /** Claude Code cannot read the file without which no session starts: that alone stands on the start page */
  const noStart = () => { const c = info.claude || {}; return !!c.settingsFix && /no session can start/.test(c.settingsIssue || ""); };
  const skipRefused = (e) => { if (!(e.body && e.body.fix)) return false; setInfo({ ...info, claude: { ...info.claude, settingsIssue: e.message, settingsFix: { fix: e.body.fix, own: e.body.own } } }); return true; };
  let gsOpen = false, gsWaits = ""; // gsWaits: what is still to do, while the list is folded into the bar
  /** the update's result, the top note and Get started, one under the other (placed again when one changes its height) */
  /** no key goes to a terminal that is not seen: none is open, or a report lies over it on a narrow screen (.rq-open) */
  function termRests() { $("term").inert = !current || (document.body.classList.contains("rq-open") && matchMedia("(max-width: 1179.9px)").matches); }
  function placeNotes() { // the page under the notes starts below them. What keeps every session from starting stands first; the list scrolls in itself before it goes over what the page says at the bottom
    let y = 6; const b = $("banner"), room = $("main").clientHeight - (b.hidden ? 0 : b.offsetHeight + 20) - 8, notes = ["lost-here", "updnote", "topnote"]; $("getstarted").style.maxHeight = "none";
    for (const id of noStart() || startSolved ? ["lost-here", "getstarted", ...notes.slice(1)] : [...notes, "getstarted"]) { const n = $(id); n.style.top = y + "px"; if (id === "getstarted") n.style.maxHeight = `${Math.max(room - y, 160)}px`; if (n.offsetHeight) y += n.offsetHeight + 8; }
    $("main").style.setProperty("--notes-h", y > 6 ? y + "px" : "0px");
    const above = (sugWaits() || (actionNote && actionNote.works && current && current.id === actionNote.of)) && !$("topnote").hidden ? y : 0; if (above !== noteRoom) { noteRoom = above; $("main").classList.toggle("note-above", !!above); doFit(); } } // the note of a session that Fix it or the suggestion opened stands above its text, not on it
  let noteRoom = 0;
  { const r = new ResizeObserver(placeNotes); for (const id of ["lost-here", "updnote", "topnote", "getstarted", "banner", "main"]) r.observe($(id)); }
  let getStartedDismissed = "", startSolved = null; // {text, gone, more}: a press on the start page put Claude Code's file right
  function setInfo(i) {
    const backed = info && info.projectBackup; info = i || {}; if (news && news.failed) drawNews(); // the way to the Releases page comes with it
    if (info.os) knownOs = info.os; else info.os = knownOs; // a pushed update may carry no system name: keep the one we know (D76)
    if ($("dev-chip").hidden === !!info.devFolder) $("dev-chip").hidden = !info.devFolder; $("daily-box").hidden = !info.devFolder; // D60
    if (info.os === "windows") { // R11: Windows words for Windows users
      $("int-menu-label").textContent = "Add APAD to the Start menu and the desktop";
      $("stopped-how").innerHTML = "To start it again, double-click <b>Start APAD (Windows)</b> in the APAD folder (or the APAD shortcut in your Start menu, if you added one).";
    }
    { const c = info.claude || {}; if (changed("claude-settings", [c.settingsIssue, c.settingsFix]) || (healthFix && c.state && !c.settingsFix)) { /* Check APAD looks by itself and can know of it first */ if ($("menu").open && menuPage === "health") loadHealth(true); else healthAt = 0; if (current && (endFile.has(current.id) || endLooked.has(current.id))) endedBanner(current); } }
    renderGetStarted(); renderHome(); renderSafety(); choiceMoved(); if (backed !== info.projectBackup && $("launch").open && launchProject) loadCopy(launchProject);
    renderUpdateNote();
    showNotice();
    if (restarting) topnote(restartText); // nothing else counts until a server answers
    else if (updNoteUp()) {
      if (actionNote) topnote(actionNote.html, actionNoteButtons()); else topnote("");
    } else if (info.restartFailed) {
      topnote(esc(info.restartFailed.replace(/^APAD could not restart[.:]\s*(.)/, (_, x) => x.toUpperCase())), toSettings(info.restartFailed), "bad", "APAD could not restart");
    } else if (info.safe) {
      // QC-11: safe mode — defaults, loopback, generated token; repair the file with the helper
      topnote(info.configErrors && info.configErrors.length
        ? `On ${esc(info.address || "")}: your settings have errors (${esc(info.configErrors.join("; "))}); running with defaults (valid port kept) on this computer only.`
        : "Your settings are valid now; restart to use them.",
        info.configErrors && info.configErrors.length ? [{ label: "Open Settings", run: () => openMenu("settings") }, { label: "Settings helper", quiet: true, run: openHelper }] : [{ label: "Restart APAD", run: restartApad }], "warn", "Safe mode");
    } else if (info.configErrors && info.configErrors.length) {
      topnote(`APAD still runs with the previous settings. ${esc(info.configErrors.join("; "))}`, [{ label: "Open Settings", run: () => openMenu("settings") }, { label: "Settings helper", quiet: true, run: openHelper }], "bad", "Your settings have errors");
    } else if (info.restartNeeded && info.restartNeeded.length) {
      topnote(`Settings changed: ${esc(info.restartNeeded.map((k) => ({ access_token: "the password for this page", bind: "who can open this page" }[k] || `the ${k}`)).join(", "))}.`, [{ label: "Restart APAD", run: restartApad }], "warn", "A restart is needed");
    } else if (actionNote) {
      topnote(actionNote.html, actionNoteButtons());
    } else if (offer) {
      topnote(...offerNote());
    } else if (noStart() || startSolved) {
      topnote(""); // news waits until sessions can start, and that is read
    } else if (githubNote()) {
      topnote(...githubNote());
    } else if (info.claude && info.claude.hud && info.claude.hud.running && !hudBannerHidden) {
      topnote("Installing Claude HUD (the status bar that shows your usage) for your Claude Code…", [{ label: "Watch", run: watchHud }, { label: "Hide", quiet: true, run: () => { hudBannerHidden = true; setInfo(info); } }]);
    } else if (info.claude && info.claude.hud && info.claude.hud.installedNote && info.claude.hud.state === "ok") {
      const seen = async () => { try { await api("/api/hud/seen", { method: "POST" }); } catch {} info.claude.hud.installedNote = false; setInfo(info); };
      topnote("APAD installed Claude HUD, the status bar that shows your usage. New sessions show it.", [{ label: "OK", run: seen }, { label: "Undo", quiet: true, run: async () => { await seen(); hudAction("undo"); } }]);
    } else if (info.migration && info.migration.length) {
      // D60: an old folder's personal files were moved into PERSONAL by the launcher — said once, until OK
      topnote(info.migration.map(esc).join("<br>"), [{ label: "OK", run: async () => { try { await api("/api/migration/seen", { method: "POST" }); } catch {} info.migration = null; setInfo(info); } }]);
    } else if (info.firstLaunch && !(info.claude && info.claude.usable)) {
      topnote(""); // R12: Claude Code missing/unusable → the Get started checklist is what the user sees
    } else if (info.firstLaunch) {
      topnote("First launch: the Settings helper sets up your settings with you. Claude Code first asks whether you trust the folder it works in (its own folder inside your PERSONAL folder) — choose <b>Yes, I trust this folder</b> to continue (it is Claude's own safety check).", [{ label: "Skip — keep defaults", quiet: true, run: async () => {
        try { await api("/api/setup/skip", { method: "POST" }); } catch {}
        // what "defaults" means, and where to change it later
        info.firstLaunch = false; // answered: the note below stays until it is closed, whatever the server tells meanwhile
        actionTopnote("Using defaults: projects from ~/Projects, this computer only (127.0.0.1), your existing Claude login (no API key). Change any of it later in <b>APAD menu → Settings</b>.", []);
      } }]);
      const live = lastSessions.find((s) => s.mode === "helper" && s.running);
      if (!autoHelperTried) { autoHelperTried = true; if (live) attach(live); else openHelper(); }
    } else if (info.rcNotice) { // D95, once: what switching it on by default means, and where to turn it off
      const seen = async () => { try { await api("/api/remote-control/seen", { method: "POST" }); } catch {} info.rcNotice = false; setInfo(info); };
      topnote("New: sessions now start with <b>Remote Control</b>, so you can also see and use them in the Claude app and at claude.ai/code on your other devices signed in to your Claude account. This page itself stays on this computer.",
        [{ label: "OK", run: seen }, { label: "Turn it off…", quiet: true, run: async () => { await seen(); openMenu("settings"); } }]);
    } else if (safeAsk().some((p) => info.safety.parts[p].again !== undefined)) { // the account changed: nothing goes until this is answered, so it comes before how an earlier yes went
      topnote(...safeQuestion(safeAsk()));
    } else if (safeResult()) { // D138: how the yes went, the first that is so
      const [said, ...rest] = safeResult(); topnote(safeNote(said), ...rest);
    } else if (info.notesRecord || recordLine) { // D101, once: who said yes before the notes carried the record
      topnote("<span id=\"record-line\">Private notes now also carry a record of your projects' tasks: titles, which steps ran, how each ended, one line on why. It goes to your private GitHub repository, which only you and people you add can open. None of it is sent until 15 minutes after this line appeared, unless you press Sync now. To stop a project or turn private notes off (notes and record together): <b>APAD menu → Private notes</b>. What was sent stays on GitHub until you delete it there.</span>",
        [{ label: "OK", run: () => { recordLine = info.notesRecord = false; setInfo(info); } }, { label: "Open Private notes", quiet: true, run: () => { recordLine = info.notesRecord = false; setInfo(info); openMenu("notes"); } }]); recordShown();
    } else if (info.notesMemory) { // D101 (m), until it is answered: Claude's memory goes with the notes
      const answer = async (a, after) => { try { await api("/api/notes/memory", { method: "POST", body: JSON.stringify({ answer: a }) }); info.notesMemory = false; if (after) actionTopnote(after, []); else setInfo(info); } catch (e) { actionTopnote(`APAD could not save that: ${esc(e.message)}`, []); } };
      const n = memoryCounts(); if (!memoryFiles) loadMemory();
      topnote(`<span id="memory-line">What sessions remember about each project now goes with your private notes, so it is known on all your devices: the next session in a project copies it there, and it goes to your private GitHub repository.${n ? ` <b>${n.go ? `${nCount(n.go, "file")} would be copied` : "Nothing would be copied so far"}${n.stay ? `; ${nCount(n.stay, "file")} ${n.stay === 1 ? "stays" : "stay"} on this computer` : ""}.</b>` : ""} APAD holds back what looks like a password or key, but it cannot recognise every one: See them lists the files. Nothing is copied or sent until 15 minutes after this line appeared, unless you press OK or Sync now.</span>`,
        [{ label: "OK", run: () => answer("ok") }, { label: "See them", quiet: true, run: () => { openMenu("notes"); loadMemory("memory"); } }, { label: "Leave it out", quiet: true, run: () => answer("out", "Project memory is left out of your private notes: from now on this computer copies nothing of it, and what is changed, added or deleted in it is not sent. What was recorded in your notes before stays in their history and goes where your notes go, also to another GitHub account if you say yes to it. What your other devices send still arrives in your notes here, where new sessions do not look by themselves. Sessions you start from now on keep what they remember on this computer only; one that is open now goes on as it is until it ends, and what it notes is not sent.") }]); memoryShown();
    } else if (safeAsk().length) { // D138, once: the one yes for all that was never answered
      topnote(...safeQuestion(safeAsk()));
    } else if (info.githubWaits && heldBack()) { // after "Not now": the question went away, what it was about did not
      topnote("Nothing is sent to GitHub: APAD waits until you choose the GitHub account.", [{ label: "Choose…", quiet: true, run: () => openMenu("safety") }]);
    } else topnote("");
  }
  /** The line about the record is on the screen: that is told to APAD, which copies no record before. It stays on this page until it is answered. */
  let recordLine = false, recordTells = false;
  const lineSeen = (id) => { const e = $(id); if (!e || document.visibilityState !== "visible") return false; const r = e.getBoundingClientRect(); return !!r.width && $("topnote").contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }; // not under a dialog, or a phone's list of projects
  async function recordShown() {
    if (recordTells || !info.notesRecord || !lineSeen("record-line")) return;
    recordTells = recordLine = true; try { await api("/api/notes/told", { method: "POST", body: "{}" }); info.notesRecord = false; } catch {} recordTells = false; // not kept: told again with the next change
  }
  /** The files that line is about, as the server names them (GET /api/notes/memory); null = not read yet: until then the line does not count as shown. */
  let memoryFiles = null, memoryReads = false;
  async function loadMemory(focus) {
    if (memoryReads) return; memoryReads = true; let l = null; try { l = (await api("/api/notes/memory")).projects.filter((p) => Array.isArray(p.go) && Array.isArray(p.stay)); } catch {} memoryReads = false;
    if (l) { memoryFiles = l; if (info.notesMemory) setInfo(info); } if (menuPage === "notes") nDraw(focus); // not read: asked again with the next change, or See them
  }
  const memoryCounts = () => memoryFiles && { go: memoryFiles.reduce((n, p) => n + p.go.length, 0), stay: memoryFiles.reduce((n, p) => n + p.stay.length, 0) };
  /** The same for the line about Claude's memory: 15 minutes from then on new sessions keep it in the notes. */
  let memoryTells = false;
  async function memoryShown() {
    if (memoryTells || !memoryFiles || !lineSeen("memory-line")) return; memoryTells = true; try { await api("/api/notes/memory", { method: "POST", body: JSON.stringify({ answer: "told" }) }); } catch { memoryTells = false; }
  }
  const linesSeen = () => { if ($("record-line")) requestAnimationFrame(recordShown); if ($("memory-line")) requestAnimationFrame(memoryShown); };
  for (const on of ["visibilitychange", "close", "transitionend", "click"]) document.addEventListener(on, linesSeen, true);
  new MutationObserver(linesSeen).observe(document.body, { attributes: true, attributeFilter: ["class"] }); // the panel went: with motion switched off no transition ends
  /** Another account, a part switched on or off, or an answer: what is open and speaks of it is drawn again */
  let choiceWas = "null|null";
  function choiceMoved() {
    const now = `${JSON.stringify(info.githubWaits || null)}|${JSON.stringify(info.safety ? [info.safety.login, info.safety.sign, HUB.map((p) => [safeOn(p), info.safety.parts[p].again ?? null])] : null)}`; if (now === choiceWas) return; choiceWas = now;
    if ($("launch").open && launchProject) loadCopy(launchProject);
    if (!$("menu").open) return; loadSecrets(); if (menuPage === "artifacts") loadArtifacts(); else if (menuPage === "notes") nDraw();
  }
  // D130: a restart under way, asked here or on another page. `restarting`: since when this page waits for it;
  // `serverGone`: has the old server stopped answering? (also for an update, D60)
  let restarting = 0, serverGone = false, restartText = "";
  async function restartApad() {
    const live = lastSessions.filter((s) => s.running).length;
    if (!(await ask(`Restart APAD now?${live ? ` ${live} running session${live > 1 ? "s" : ""} will pause; you can resume ${live > 1 ? "them" : "it"} afterwards.` : ""}`, "Restart APAD"))) return;
    try { restartUnderWay(await api("/api/restart", { method: "POST" })); }
    catch (e) { if (e.message !== "unauthorized" && !restarting) topnote(esc(e.message), [{ label: "OK", quiet: true, run: () => setInfo(info) }], "bad", "APAD did not restart"); } // QC-01: refused → portal keeps running
  }
  /** Every open page says the same and waits the same way. `r`: the answer to the page that asked, or what the server
   *  tells every page right before it goes, whichever comes first. */
  function restartUnderWay(r) {
    if (restarting) return;
    restarting = Date.now();
    if (r.tokenChanged) { try { localStorage.setItem("apad.tokenChanged", "1"); } catch {} }
    for (const d of document.querySelectorAll("dialog[open]")) d.close(); // what stands in one is about a server that goes: its questions would only fail
    const target = new URL(r.url);
    if (target.hostname === "127.0.0.1") target.hostname = location.hostname; // the server names its own computer; the page keeps the name it was opened with (localhost, another device)
    const moved = r.moved && target.host !== location.host;
    restartText = moved ? "APAD is restarting and opens at its new address." : "APAD is restarting. This page comes back by itself; on a slow computer that can take a few minutes.";
    topnote(restartText);
    if (moved) { setTimeout(() => { location.href = target.href; }, 2500); return; } // another address cannot be asked from this page: it is opened after a moment
    loadWhenBack(r.pid);
  }
  /** The page is loaded again when a server answers after the old one went (the new one, or the old one put back, which
   *  says why), never before: the browser's own error page would stay. Another process number than `old` shows it too,
   *  but not alone: Windows can give the new server the number the old one left. */
  function loadWhenBack(old) {
    const back = async () => { const p = await alivePid(); if (p && (serverGone || p !== old)) location.reload(); else { if (!p) serverGone = true; setTimeout(back, 500); } };
    setTimeout(back, 500);
  }

  // ---- new project (M5) ----
  $("rest-have").onclick = () => { if (!panel.isLost()) openInteg(""); };
  function newProject() {
    const sel = $("newproj-root"); sel.replaceChildren();
    for (const r of info.newProjectsRoots || []) { const o = document.createElement("option"); o.value = r; o.textContent = r; sel.append(o); }
    $("newproj-root-wrap").hidden = (info.newProjectsRoots || []).length < 2;
    integKept = false; $("newproj-name").value = ""; $("newproj-create").disabled = true; newprojWhere();
    $("newproj-error").textContent = info.playbook === false
      ? "The folder with APAD's rules is missing. APAD menu → Check APAD shows how to get it back."
      : !(info.newProjectsRoots || []).length ? "There is no folder for new projects in your settings (APAD menu → Settings → Where new projects go)." : "";
    $("newproj").showModal();
    $("newproj-name").focus();
  }
  // D88: the folder the project will be made in, said in full before it is made
  function newprojWhere() {
    const root = $("newproj-root").value || (info.newProjectsRoots || [])[0] || "", n = $("newproj-name").value.trim();
    const sep = root.includes("\\") ? "\\" : "/";
    $("newproj-where").textContent = root ? `It will be made in: ${root.replace(/[\\/]+$/, "")}${sep}${n || "‹name›"}` : "";
  }
  $("newproj-root").addEventListener("change", newprojWhere);
  $("newproj-cancel").onclick = () => $("newproj").close();
  $("newproj-have").onclick = () => { $("newproj").close(); openInteg("", integKept); $("integ-new").hidden = false; };
  $("integ-new").onclick = () => { integKept = true; $("integ").close(); $("newproj").showModal(); $("newproj-name").focus(); }; // as it was left: what was typed stays
  // QC-14: the rules, checked as you type (the server checks the same)
  const projNameError = (n) => !n ? "" : !/^[A-Za-z0-9]/.test(n) ? "must start with a letter or digit" : /[^A-Za-z0-9._-]/.test(n) ? "only letters, digits, '.', '_' and '-' (no spaces or slashes)"
    : n.length > 64 ? "at most 64 characters" : n.endsWith(".") ? "must not end with '.'" : n.endsWith(".git") ? "must not end with .git" : (lastProjects.projects || []).some((p) => p.name === n && p.root === ($("newproj-root").value || (info.newProjectsRoots || [])[0])) ? "a project with that name already exists" : "";
  $("newproj-name").addEventListener("input", () => {
    const n = $("newproj-name").value.trim(), e = projNameError(n); newprojWhere();
    $("newproj-error").textContent = e; $("newproj-create").disabled = !n || !!e; $("newproj-create").title = !n ? "Type a name first" : e ? "The name needs a change (see above)" : "";
  });
  $("newproj-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("newproj-error").textContent = "";
    try {
      fit.fit();
      const r = await api("/api/projects", { method: "POST", body: JSON.stringify({ name: $("newproj-name").value.trim(), root: $("newproj-root").value || undefined, cols: term.cols, rows: term.rows }) });
      $("newproj").close();
      api("/api/projects").then(setProjects).catch(() => {});
      attach(r.session);
    } catch (err) {
      if (err.message !== "unauthorized") $("newproj-error").textContent = err.message;
      api("/api/projects").then(setProjects).catch(() => {}); // the project may have been made (its session did not start)
    }
  });

  // ---- R15 Integrate a project: plain steps as a visible task, then the AI helper session in the project ----
  let integAddRoot = false, integBusy = false, integKept = false; // busy: an add is being asked for; kept: left for a new project
  const integSrc = () => ($("integ-src-github").checked ? "github" : "local");
  const integGoLabel = () => "Add project";
  const integReady = () => { const none = !$(integSrc() === "github" ? "integ-link" : "integ-path").value.trim(); $("integ-go").disabled = none || integBusy; $("integ-go").title = !none ? "" : integSrc() === "github" ? "Paste a link first" : "Choose a folder first"; }; // as Create: nothing to press before there is something to add
  function integMode() {
    $("integ-local").hidden = integSrc() !== "local"; $("integ-github").hidden = integSrc() !== "github";
    integAddRoot = false; $("integ-ask").hidden = true; $("integ-go").textContent = integGoLabel(); $("integ-error").textContent = ""; integReady();
  }
  // first set-up only (D124): a project set up already keeps its rules files current by itself, from its own chip
  function openInteg(path, kept) { // kept: as it was left, what was chosen stays
    const dl = $("integ-projects"); dl.replaceChildren();
    for (const p of lastProjects.projects || []) { const o = document.createElement("option"); o.value = p.path; o.label = p.name; dl.append(o); }
    const sel = $("integ-root"); sel.replaceChildren();
    for (const r of info.newProjectsRoots || []) { const o = document.createElement("option"); o.value = r; o.textContent = r; sel.append(o); }
    $("integ-root-wrap").hidden = (info.newProjectsRoots || []).length < 2;
    if (!kept) { $("integ-src-local").checked = true; $("integ-path").value = path || ""; $("integ-link").value = ""; $("integ-dest").textContent = ""; $("integ-untrusted").checked = false; integMode(); integSetUp(null); }
    $("integ-new").hidden = true;
    if (info.playbook === false) $("integ-error").textContent = "The folder with APAD's rules is missing. APAD menu → Check APAD shows how to get it back.";
    if (!$("integ").open) { for (const [k, u] of fixUis) if (k.startsWith("integ ")) u.err = null; $("integ").showModal(); }
    loadInteg();
  }
  $("launch-integrate").onclick = () => { const p = launchProject; $("launch").close(); openInteg(p ? p.path : ""); };
  $("integ-cancel").onclick = () => $("integ").close();
  for (const id of ["integ-src-local", "integ-src-github"]) $(id).addEventListener("change", integMode);
  $("integ-path").addEventListener("input", () => { integAddRoot = false; $("integ-ask").hidden = true; $("integ-go").textContent = integGoLabel(); integReady(); });
  let linkTimer = null;
  $("integ-link").addEventListener("input", () => { // checked as you type (the server checks the same again)
    integReady();
    clearTimeout(linkTimer);
    linkTimer = setTimeout(async () => {
      const v = $("integ-link").value.trim(); $("integ-dest").textContent = ""; $("integ-error").textContent = "";
      if (!v) return;
      try { const r = await api("/api/integrate/link", { method: "POST", body: JSON.stringify({ link: v, root: $("integ-root").value || undefined }) }); $("integ-dest").textContent = `${r.owner}/${r.repo} → ${r.dest || "no free folder name"}`; }
      catch (e) { if (e.message !== "unauthorized") $("integ-error").textContent = e.message; }
    }, 250);
  });
  $("integ-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("integ-error").textContent = "";
    const b = integSrc() === "github" ? { source: "github", link: $("integ-link").value.trim(), root: $("integ-root").value || undefined }
      : { source: "local", path: $("integ-path").value.trim(), untrusted: $("integ-untrusted").checked, addRoot: integAddRoot };
    if (integBusy) return;
    integBusy = true; $("integ-go").disabled = true; // one request at a time: also while what is in the fields is changed
    try {
      fit.fit();
      const r = await api("/api/integrate", { method: "POST", body: JSON.stringify({ ...b, cols: term.cols, rows: term.rows }) });
      integMode(); attach(r.session); loadInteg();
    } catch (err) {
      if (err.message === "unauthorized") return;
      if (err.body && err.body.setUp) { integSetUp(b.path); return; }
      if (err.body && err.body.needsRoot) { // asked first: a folder outside the project folders
        integAddRoot = true; $("integ-ask").hidden = false; $("integ-go").textContent = "Add the folder and the project";
        $("integ-ask").textContent = `${err.body.needsRoot.folder} is not in your project folders. APAD can add its folder ${err.body.needsRoot.parent} to your project folders, so this project (and the other folders in it) appear in the list.`;
      } else { $("integ-error").classList.remove("info"); $("integ-error").textContent = err.message; }
    } finally { integBusy = false; integReady(); }
  });
  // a folder set up with the playbook already: no second set-up; its rules files are kept current from its own line
  function integSetUp(path) {
    const el = $("integ-error"); el.classList.toggle("info", !!path); if (!path) return; // a fact, not a failure
    const p = (lastProjects.projects || []).find((x) => pkey(x.path) === pkey(path)), e = rulesOf(path);
    el.textContent = `${p ? p.name : "This folder"} already has APAD's rules. APAD keeps its rules files current by itself; ${e && CAT[rulesCat(e)].need ? "what needs a look is in Update rules." : "its Project settings show their state."}`;
    if (p) el.append(" ", btn("banner-act quiet", e && CAT[rulesCat(e)].need ? "Update rules…" : "Project settings", e && CAT[rulesCat(e)].need ? `Update rules for ${p.name}` : `The settings of ${p.name}`, () => { $("integ").close(); if (e && CAT[rulesCat(e)].need) openRules(p.path); else openLaunch(p); }));
  }
  async function integAct(path, body) {
    try { fit.fit(); const r = await api(path, { method: "POST", body: JSON.stringify({ ...body, cols: term.cols, rows: term.rows }) }); if (r.session) { $("integ").close(); attach(r.session); } loadInteg(); }
    catch (e) { if (e.message !== "unauthorized") $("integ-error").textContent = e.message; }
  }
  // what the check found, in plain words with the button that does the rest; the tool's own line stays under Details
  function checkSaid(x) {
    const c = x.steps && x.steps.check, m = c && /(\d+)\/(\d+) checks/.exec(c.line || "");
    if (!c) return "";
    if (c.ok) return "APAD's rules are set up.";
    if (!m) return "APAD could not check how far the set-up is. Press Check again.";
    if (x.setUp) return "Some of its rules files are not complete. APAD menu → Rules shows what needs a look.";
    const go = !x.helper ? "Start the set-up helper" : x.helper.running ? "Open the helper" : x.helper.canResume ? "Continue the helper" : "New helper session";
    return `The set-up is not finished (${m[1]} of ${m[2]} checks pass). Press ${go}: a session does the rest, together with you.`;
  }
  /** the names are free now: the project is added once more as it was, and the entry that stopped goes */
  async function integAgain(x) {
    try { fit.fit(); const r = await api("/api/integrate", { method: "POST", body: JSON.stringify({ source: "local", path: x.again, untrusted: !!x.untrusted, cols: term.cols, rows: term.rows }) }); $("integ").close(); attach(r.session); await api("/api/integrate/forget", { method: "POST", body: JSON.stringify({ id: x.id }) }); }
    catch (e) { if (e.message !== "unauthorized") { $("integ-error").classList.remove("info"); $("integ-error").textContent = e.message; } }
  }
  let integGen = 0;
  async function loadInteg() {
    const gen = ++integGen; let r; try { r = await api("/api/integrations"); } catch { return; } if (gen !== integGen) return; // a newer answer is on its way
    api("/api/projects").then(setProjects).catch(() => {}); // a downloaded project is listed now
    keepFocus($("integ"), () => drawInteg(r));
  }
  /** the first sentence of a text as the block's own, the rest folded */
  const oneFirst = (t) => { const i = t.indexOf(". ") + 1; return i ? { text: t.slice(0, i), detail: t.slice(i + 1) } : { text: t }; };
  function drawInteg(r) {
    const ul = $("integ-list"); ul.replaceChildren(); $("integ-list-h").hidden = ul.hidden = !r.integrations.length;
    for (const x of r.integrations) {
      const l = li("integ"), s = x.steps || {}, free = !!x.again && !x.fix && x.listed && !x.untrusted; // free: looked at just now, nothing stands in the way any more
      const fixed = fixSpot("integ", x.workDir, x.fix, { of: x.name, problem: { title: "Could not be set up", ...oneFirst((x.error || "").replace(/ Rename or move that (file|folder), then add the project again\./, "")), left: "the name is still taken" } }), state = x.fix || free ? "" : x.done ? "done" : x.helper && x.helper.running ? "helper running" : x.state === "failed" ? "stopped" : x.state === "preparing" ? "preparing…" : x.setUp ? "set up" : "ready for the helper";
      const lines = [s.clone && (s.clone.ok ? "downloaded" : s.clone.message), s.protect && !x.fix && s.protect.note, s.stamp && !(x.state === "failed" && x.error && (free || x.error.startsWith(s.stamp.note))) && (s.stamp.ok ? `rules files added${s.stamp.committed ? " (a restore point was saved)" : ""}${s.stamp.note ? " — " + s.stamp.note : ""}` : s.stamp.note),
        checkSaid(x), x.state === "failed" && (free ? (fixed ? "" : "Solved. You can add it again.") : x.fix ? "" : x.error)].filter(Boolean);
      l.innerHTML = `<b>${esc(x.name)}</b>${state && ` <span class="tag">${esc(state)}</span>`}${x.untrusted ? ' <span class="tag" title="its own Claude settings, hooks and tools stay switched off">untrusted</span>' : ""}<br><small class="dim">${esc(x.workDir)}</small>` + lines.map((t) => `<br><small>${esc(t)}</small>`).join("") + (s.check && (s.check.line || s.check.why) ? `<details class="int-own"><summary data-cov-except="only once a folder was added here and checked">Details</summary><small>${esc(s.check.line || s.check.why)}</small></details>` : "");
      const row = document.createElement("div"); row.className = "row";
      const add = (label, run, primary) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label; if (primary) b.className = "primary"; b.onclick = run; row.append(b); return b; };
      if (x.task && x.task.running) covExcept("only for a project brought in by the set-up helper (a record of a real helper run)", add("Watch", () => { const t = lastSessions.find((q) => q.id === x.task.id); if (t) { $("integ").close(); attach(t); } }, true));
      if (x.state === "ready" && x.helper && x.helper.running) covExcept("only for a project brought in by the set-up helper (a record of a real helper run)", add("Open the helper", () => { const t = lastSessions.find((q) => q.id === x.helper.id); if (t) { $("integ").close(); attach(t); } }, true));
      else if (x.state === "ready" && x.helper && x.helper.canResume) covExcept("only for a project brought in by the set-up helper (a record of a real helper run)", add("Continue the helper", () => integAct(`/api/sessions/${x.helper.id}/resume`, {}), !x.done));
      if (x.state === "ready" && !x.setUp && !(x.helper && x.helper.running)) covExcept("only for a project brought in by the set-up helper (a record of a real helper run)", add(x.helper ? "New helper session" : "Start the set-up helper", () => integAct("/api/integrate/helper", { id: x.id }), !x.helper && !x.done));
      if (x.state === "ready") covExcept("only for a project brought in by the set-up helper (a record of a real helper run)", add("Check again", () => integAct("/api/integrate/check", { id: x.id })));
      if (x.again && !x.fix) covExcept("only for a project brought in by the set-up helper (a record of a real helper run)", nKey(add("Add it again", () => integAgain(x), free), `fix:again:${x.id}`));
      if (!(x.task && x.task.running)) covExcept("only for a project brought in by the set-up helper (a record of a real helper run)", add("Remove from this list", () => integAct("/api/integrate/forget", { id: x.id })));
      if (fixed) l.append(fixed); l.append(row); ul.append(l);
    }
  }

  // ---- D124 rules files kept current: each project's state (GET /api/project-update, then the `project-update`
  // event), the row's chip and its quiet "Rules updated" line, the project dialog's line, Check again (one project or
  // all), the one "Update rules for <project>" dialog with its result card and Undo, the page Rules's lines and
  // its switch. Every failure is one plain sentence and one button; a wait needs nothing from the user; nothing here
  // opens a session. One state per project everywhere (rulesCat); the last update is history, on a line of its own.
  // A control the tour cannot show carries its reason on itself (D99): the coverage tool reads `covExcept("…"` on
  // the line that makes it, and `data-cov-except` in index.html.
  function covExcept(why, el) { if (el) el.dataset.covExcept = why; return el; }
  let rulesAuto = true, rulesLoaded = false;
  const rulesBy = new Map(); // pkey(path) → the server's entry
  const rulesOf = (path) => rulesBy.get(pkey(path)) || null;
  // the one state of a project, from which the chip, the dialog's line, the notices, the page Rules and Check all now's
  // answer are all made (so they agree, and the page's counts add up)
  function rulesCat(e) {
    if (!e) return null;
    if (e.state === "needs-you") return "choice";
    if (e.state === "can-update") return e.held ? "undone" : rulesAuto ? "auto" : "off";
    if (e.state === "waiting" && e.cause === "unsaved") return "unsaved";
    return { waiting: "waiting", error: "error", updating: "updating", "up-to-date": "ok" }[e.state] || "other";
  }
  // need: the user is needed (in the notices); amber only for a choice, red for a failure, the others are calm
  const CAT = {
    choice: { chip: "need your choice", cls: "need", need: true, line: "Need your choice", word: "Needs your choice" },
    off: { chip: "an update is ready", cls: "ready", need: true, line: "Update ready, automatic updating is off", word: "Update ready (automatic updating is off)" },
    error: { chip: "could not be checked", cls: "bad", need: true, line: "Could not be checked or updated", word: "Could not check" },
    undone: { chip: "not redone after your Undo", cls: "calm", line: "Not redone after your Undo", word: "Not redone after your Undo" },
    unsaved: { chip: "waiting for you", cls: "wait", line: "Waiting for a change you have not saved", word: "Waiting for a change you have not saved" },
    waiting: { chip: "waiting", cls: "wait", line: "Waiting, goes on by itself", word: "Waiting" },
    auto: { chip: "will update by themselves", cls: "calm", line: "Will update by itself", word: "Will update by itself" },
    updating: { chip: "updating now", cls: "calm", line: "Updating now", word: "Updating" },
    ok: { line: "Up to date", word: "Up to date" },
    other: { line: "Use other rules", word: "Uses other rules" },
  };
  // the chip in Project settings goes on from "Rules files: "; that of a failure says which step failed: the check, or an update
  const updFailed = (e) => e.state === "error" && e.cause === "update";
  // a wait that ends by itself only when an update follows by itself (not held after an Undo, no problem that Fix it solves, automatic updating on)
  const byItself = (e) => rulesAuto && !e.held && !e.fix;
  const lineOf = (c, es) => (c === "waiting" && !es.every(byItself) ? "Waiting" : CAT[c].line);
  const WAIT_FOR = { git: "a merge or rebase is in progress", turn: "a session is in the middle of a turn", lock: "another update is running", identity: "git has no name and e-mail yet", stopped: "an update that was cut off is being put right", history: "git is in use by another program" };
  const chipOf = (e) => (updFailed(e) ? "could not be updated" : CAT[rulesCat(e)].chip);
  const CAT_ORDER = ["choice", "error", "off", "unsaved", "undone", "waiting", "auto", "updating", "ok", "other"];
  const rulesNeed = () => [...rulesBy.values()].filter((e) => CAT[rulesCat(e)].need || e.fix || undoLeft().some((b) => pkey(b.path) === pkey(e.path))).sort((a, b) => a.name.localeCompare(b.name));
  const RULES_DAY = 86400e3;
  /** there is an update to take back, and a folder to put its files in */
  const hasUndo = (e) => !!e.last && !e.last.undone && (e.last.files || []).length > 0, noFolder = (e) => e.cause === "gone", undoable = (e) => hasUndo(e) && !noFolder(e);
  // the path of a file or folder shortened in its middle (the name stays readable), the whole of it in the tooltip
  const midTrunc = (s, n = 44) => { s = String(s || ""); if (s.length <= n) return s; const k = Math.floor((n - 1) / 2); return s.slice(0, k) + "…" + s.slice(s.length - (n - 1 - k)); };
  const plural = (n, w, ws = w + "s") => `${n} ${n === 1 ? w : ws}`;
  const filesN = (n) => plural(n, "file");
  function setRules(r) {
    if (!r || !Array.isArray(r.projects)) return;
    rulesAuto = r.auto !== false; rulesLoaded = true; rulesBy.clear();
    for (const e of r.projects) rulesBy.set(pkey(e.path), e);
    if (changed("rules", [...rulesBy.values()])) rulesChanged();
  }
  function setRule(e) { if (!e || !e.path) return; if (e.state === "not-set-up") rulesBy.delete(pkey(e.path)); else rulesBy.set(pkey(e.path), e); shownAs.rules = JSON.stringify([...rulesBy.values()]); rulesChanged(); }
  function rulesChanged() {
    renderPbRules(); renderPbTag();
    if ($("launch").open && launchProject) renderLaunchRules(launchProject);
    // the dialog follows a change of state that happened meanwhile (a wait that ended, an update made elsewhere)
    if ($("rules").open && rulesView.path && rulesView.mode === "plan" && !rulesView.busy) { const e = rulesOf(rulesView.path); if (e && rulesView.state && stateKey(e) !== rulesView.state && e.state !== "updating") openRules(e.path); }
  }
  function loadRules() { if ($("login").hidden) return api("/api/project-update").then(setRules).catch(() => {}); }
  // the reason under the chip: the server's sentence, else a line for the state
  function rulesWhy(e) {
    const c = rulesCat(e);
    if (c === "off") return "Automatic updating is off.";
    if (c === "undone") return "You undid the last update; Update rules does it again.";
    return e.sentence || e.consequence || "";
  }
  const projOf = (path) => (lastProjects.projects || []).find((x) => pkey(x.path) === pkey(path)) || null;
  // one word for a check's answer (Up to date / Updated / Needs your choice / Waiting: why …)
  function rulesWord(before, e) {
    if (!e) return "Could not check";
    if (e.last && !e.last.undone && (!before || !before.last || before.last.at !== e.last.at)) return "Updated";
    const c = rulesCat(e);
    if (c === "waiting") return WAIT_FOR[e.cause] ? `Waiting: ${WAIT_FOR[e.cause]}` : "Waiting";
    return updFailed(e) ? "Could not update" : CAT[c].word;
  }
  const plainFail = (e) => e.message || "APAD could not do that."; // no answer at all: api() words it
  async function rulesCheck(path) {
    const before = rulesOf(path);
    const r = await api("/api/project-update/check", { method: "POST", body: JSON.stringify({ path }) });
    setRule(r.project); return rulesWord(before, r.project);
  }
  // the one action that fits the cause: git's name and e-mail (the Health form), a folder gone (Settings), else none
  const shutFor = (f) => () => { for (const d of ["rules", "launch"]) if ($(d).open) $(d).close(); return f(); };
  const GITID_ACTION = { label: "Set name and e-mail…", title: "The Check APAD page's form for the name and e-mail saved with every change", run: shutFor(() => openGitIdForProjects()) };
  function rulesAction(e) {
    if (e.cause === "identity") return GITID_ACTION;
    if (e.cause === "gone") return { label: "Project folders…", title: "APAD menu → Settings: the folders APAD lists projects from", run: shutFor(() => openMenu("settings")) };
    if (e.cause === "python") return { label: "Check APAD…", title: "APAD menu → Check APAD: what is missing on this computer, and how to get it", run: shutFor(() => openMenu("health")) };
    if (e.cause === "unreadable") return { label: "Open folder", title: "Opens the project's folder in your file manager", run: async () => { try { await api("/api/projects/open", { method: "POST", body: JSON.stringify({ path: e.path }) }); } catch {} } };
    return null;
  }
  async function openGitIdForProjects() { await openMenu("health"); showGitId("projects"); }

  // what a row that needs the user offers: the way into the one dialog, named after what is done there
  const ROW_DO = { choice: "Choose…", unsaved: "Save…", off: "Update rules…", undone: "Update rules…" };
  // Check again on the other marked rows, under the chip's reason; its answer stands there for a few seconds. A row where
  // all is well has no mark: its check is in the project's dialog
  const CHECKED = "Checked just now.", rowWord = new Map(); // pkey(path) → "checking" or the answer
  function rowCheck(p, e, list) {
    const acts = (...x) => { const d = document.createElement("div"); d.className = "rd-acts"; d.append(...x); return d; };
    const todo = ROW_DO[rulesCat(e)];
    if (todo) { const b = btn("rd-now", todo, `Opens ${p.name}'s rules files: what would change, before anything is written`, () => openRules(p.path)); b.setAttribute("aria-label", `${p.name}: ${todo}`); return acts(b); }
    const w = rowWord.get(pkey(p.path)), busy = w === "checking";
    const b = btn("rd-now", busy ? "checking…" : "Check again", `Checks ${p.name}'s rules files again now`, () => rowCheckNow(p, list));
    b.dataset.rowcheck = pkey(p.path); b.disabled = busy; b.setAttribute("aria-label", `${p.name}: Check again`);
    const word = Object.assign(document.createElement("span"), { className: "rd-word", textContent: busy || !w ? "" : w }); word.setAttribute("role", "status");
    return acts(word, b);
  }
  const rowFocus = (k, list) => { const b = [...document.querySelectorAll(`${list} [data-rowcheck]`)].find((x) => x.dataset.rowcheck === k); if (b) b.focus({ preventScroll: true }); };
  async function rowCheckNow(p, list) {
    const k = pkey(p.path), draw = () => renderPbRules();
    rowWord.set(k, "checking"); draw();
    let w; try { const x = await rulesCheck(p.path); w = x === "Updated" ? "" : CHECKED; } catch (x) { if (x.message === "unauthorized") { rowWord.delete(k); return; } w = plainFail(x); }
    if (w) rowWord.set(k, w); else rowWord.delete(k);
    draw(); if (document.activeElement === document.body || document.activeElement === $("menu")) rowFocus(k, list); // the button was off while it checked, which drops its focus
    setTimeout(() => { if (rowWord.get(k) === w) { rowWord.delete(k); draw(); } }, 8000);
  }

  // the project dialog: one line on its rules files (one state), Check again, the way into the one dialog; the last
  // update on a line of its own, as history
  function renderLaunchRules(p) { keepFocus($("launch"), () => { drawLaunchRules(p); launchFixes(); }); }
  function drawLaunchRules(p) {
    const el = $("launch-rules"), e = rulesOf(p.path);
    $("launch-integrate-wrap").hidden = !!e; // set up already: the integration is for a first set-up only
    if (!e) { el.hidden = true; return; }
    const c = rulesCat(e), k = CAT[c];
    const held = el.contains(document.activeElement) && document.activeElement; // drawn anew at each news of the rules: the button in use keeps the focus
    el.hidden = false; el.replaceChildren(); el.className = "lr-" + (k.cls || "ok");
    const t = document.createElement("p"); t.className = "lr-text";
    const word = document.createElement("span"); word.className = "lr-word"; word.setAttribute("role", "status"); word.textContent = launchRulesWord.path === p.path ? launchRulesWord.text : "";
    const row = document.createElement("div"); row.className = "row";
    const check = (label) => btn("lr-check", label, "Checks this project's rules files again now", async (ev) => {
      const b = ev.currentTarget; b.disabled = true; word.textContent = "Checking…";
      try { launchRulesWord = { path: p.path, text: await rulesCheck(p.path) }; } catch (x) { if (x.message === "unauthorized") return; launchRulesWord = { path: p.path, text: plainFail(x) }; }
      if ($("launch").open && launchProject === p) { renderLaunchRules(p); el.querySelector(".lr-check")?.focus(); } // it was off while it checked, which drops its focus
    });
    if (e.fix) { t.textContent = "Rules files: they wait for the problem above."; row.append(check("Check again")); }
    else if (c === "ok") { t.textContent = `Rules files: up to date${e.checkedAt ? ` (checked ${agoText(e.checkedAt)})` : ""}.`; row.append(check("Check again")); }
    else if (c === "other") t.textContent = e.sentence || "";
    else {
      t.innerHTML = `<span class="rd-chip rd-${k.cls}">Rules files: ${chipOf(e)}.</span>${c === "choice" || c === "undone" ? "" : ` ${esc(rulesWhy(e).replace(/^./, (x) => x.toUpperCase()))}`}`;
      if (c === "choice" || c === "off" || c === "undone") row.append(btn("lr-go", ROW_DO[c], "Shows what would change, and asks what needs your choice", () => openRules(p.path)));
      if (c === "unsaved") row.append(btn("lr-go", `${saveLabel(e)}…`, "Shows what it saves first, and asks once", () => openRules(p.path)));
      const a = rulesAction(e); if (a) row.append(covExcept("only where the rules files could not be checked and no session can solve it (its folder is gone)", btn("lr-go", a.label, a.title, a.run)));
      if (c !== "updating") row.append(check("Check again"));
    }
    el.append(t);
    if (row.children.length) { row.append(word); el.append(row); }
    const l = e.last;
    if (l && (l.files || []).length && Date.now() - new Date(l.at).getTime() < 7 * RULES_DAY) {
      const h = document.createElement("div"); h.className = "lr-last row";
      const u = document.createElement("span");
      u.textContent = l.undone ? `Last update: ${agoText(l.at)}, undone ${agoText(l.undone.at)}.` : `Last update: ${agoText(l.at)}, ${filesN(l.files.length)}${l.how === "automatic" ? ", by itself" : ""}.`;
      h.append(u);
      if (!l.undone) h.append(btn("lr-hist", "See what changed", "Each file the update changed, before and after", () => openRules(p.path, "last")));
      if (undoable(e)) h.append(btn("lr-hist", "Undo", "Puts the rules files back as they were before this update (asks first)", () => rulesUndo(e)));
      el.append(h);
    }
    if (held) { const same = [...el.querySelectorAll("button")].filter((b) => b.className === held.className); (same.find((b) => b.textContent === held.textContent) || same[0])?.focus(); }
  }
  let launchRulesWord = { path: "", text: "" };

  // ---- the one dialog: what changes (a summary, then grouped), what needs your choice, what is kept ----
  let rulesView = { path: "", mode: "plan", hash: "", plan: null, busy: false, take: null };
  // the tool's reason in plain words: no command options, tool names or file paths of the playbook
  const REASON_WORDS = [[/a retired stamp line, exactly as a playbook version wrote it \(the block holds what it said\): removed: .*$/, "an old line that is no longer needed is removed (the new lines say the same)"],
    [/an untouched copy an older playbook wrote: the new template replaces it/, "your copy is exactly as APAD wrote it before: the current version replaces it"],
    [/^the routing hook is off.*$/, "three checks are added: which rules to read before a step, when a helper has finished and, before a session finishes, whether it left a server running"],
    [/^the routing hook does not see a helper end or the end of a turn.*$/, "two checks are added: when a helper has finished and, before a session finishes, whether it left a server running"], [/^a server a session leaves running is not told to it.*$/, ""],
    [/^the routing hook does not see a helper end.*$/, "an entry is added so that the end of each helper a session starts is recorded"],
    [/^the routing hook does not see the end of a turn.*$/, "a check is added: before a session finishes, whether it left a server running"],
    [/(?:, so (?:bin\/route-gate|APAD) does not change it)? and the routing hook does not see .*$/, ", so sessions here miss some of APAD's checks until the file is repaired"],
    [/^\S+ does not point to the playbook.*$/, "a line is added that makes sessions load the rules"], [/^the `([^`]+?):?` line is missing from \S+$/, "the “$1” line is added"],
    [/(?:, so bin\/route-gate does not change it)? and the routing hook stays off: fix the file, then run again$/, ", so sessions here are not told which rule file to read before a step"],
    [/so the routing hook is not switched on here/, "so sessions here are not told which rule file to read before a step"], [/the routing hook stays off/, "sessions here are not told which rule file to read before a step"],
    [/read by the playbook's bin\/code-review, which/, "read by the code review, which"], [/^make it a file, then run again$/, ""], [/\s*\(uncommitted changes in this file: .*\)$/, ""], [/:? ?[^:]*\brun again\)?$/, ""], [/\bstamp(ed)?\b/g, "set-up"], [/\btemplate\b/g, "current version"]];
  const plainReason = (s) => String(s || "").split("; ").map((r) => { r = r.replace(/\s*\((?:bin|patterns)\/[^)]*\)/g, "").replace(/:?\s*--take \S+ [^;]*/g, ""); for (const [re, w] of REASON_WORDS) r = r.replace(re, w); return r.replace(/\s+/g, " ").trim(); }).filter(Boolean).join("; ");
  // what a line of the playbook's block does, in one sentence (so a choice can be decided)
  const LINE_DOES = { "playbook-defaults": "This line makes sessions here load the rules.", "playbook-state": "This line tells sessions that agent/ is the project's memory and that agent/RULES.md holds its own rules.",
    "playbook-missing": "This line tells sessions what to do when the folder with the rules cannot be found." };
  const lineDoes = (i) => LINE_DOES[String(i.id).split("#")[1]] || (i.path === ".claude/settings.local.json" ? "This file holds the project's own Claude Code settings." : "This line is one of the few APAD keeps in your instructions file.");
  function rulesOneFail(text, label, run, extra) {
    $("rules-err").textContent = text; $("rules-fail").hidden = false;
    for (const b of $("rules-fail").querySelectorAll("button")) b.remove();
    if (extra) $("rules-fail").append(btn("", extra.label, extra.title, extra.run));
    else if (label) $("rules-fail").append(btn("", label, label, run));
  }
  function rulesButtons(o) { // `again`: what the leading button does where that is not the plan's own step
    rulesView.again = o.again || null;
    $("rules-close").textContent = o.close || "Not now";
    $("rules-go").hidden = !o.go; if (o.go) $("rules-go").textContent = o.go;
    $("rules-check").hidden = !o.check; if (o.check) $("rules-check").textContent = o.check;
  }
  function rulesHead(e, done = false) { // done: the result card follows, which says the rest
    const c = rulesCat(e);
    $("rules-title").textContent = `${done || c === "ok" ? "Rules of" : "Update rules for"} ${e.name}`;
    $("rules-what").hidden = done;
    $("rules-what").textContent = "APAD's working rules for a project." + (c !== "ok" && c !== "other" && c !== "error" ? " This project's rules files came from an older version of it." : "");
    const st = $("rules-state"); st.className = c === "unsaved" || c === "off" ? "" : "dim";
    st.textContent = c === "ok" ? (done ? "" : "Its rules files are up to date.") : c === "choice" || c === "off" || c === "undone" ? [c === "choice" ? "" : rulesWhy(e), e.consequence && e.consequence !== e.sentence ? e.consequence : ""].filter(Boolean).join(" ") : c === "error" || e.fix ? "" : e.sentence || ""; // a failure is said once, in its own box with its action
    st.hidden = !st.textContent;
  }
  // The dialog as it was when a request began: an answer is shown only in that one, still open (`gone`: closed, or on
  // another project meanwhile; then the answer is on the project's row).
  /** A step was refused for a reason that a press solves: the block says why, and what the step would have done is no longer said. Below stay the step itself and Close; solved, one line says that it can go on.
   *  `o`: { title, left, go: its button's words, solved: "Solved. You can …", again } */
  function rulesRefused(path, x, o) {
    rulesUnstuck(); fixFresh("rules", path); $("rules-fail").hidden = true; for (const e of $("rules-body").querySelectorAll(".rg-save, .fix-part, .rules-again")) e.remove(); const at = nEl("div", "rules-stuck");
    at.append(fixSpot("rules", path, x.body.fix, { once: true, problem: { title: o.title, text: notSaid(plainFail(x), (rulesOf(path) || {}).name), left: o.left }, solved: () => { at.replaceChildren(nTop(nEl("p", "notes-calm", o.solved), "fix:said")); at.firstChild.setAttribute("role", "status"); rulesButtons({ close: "Not now", go: o.go, again: o.again }); $("rules-go").focus(); } }));
    $("rules-body").append(at); rulesButtons({ close: "Close", go: "Try again", again: o.again }); at.scrollIntoView({ block: "nearest" });
  }
  const rulesUnstuck = () => { for (const e of document.querySelectorAll("#rules .rules-stuck")) e.remove(); }, notSaid = (t, name) => { const s = t.replace(/^Your change was not saved: /, ""); return name && s.startsWith(`${name} `) ? s : s.replace(/^./, (c) => c.toUpperCase()); }; // the title says it; a project keeps its name as it is
  const goneFrom = (view) => () => rulesView !== view || !$("rules").open;
  // answers true when the dialog is still on this project when its plan (or why there is none) is shown
  async function openRules(path, mode = "plan") {
    const e = rulesOf(path); if (!e) return false;
    rulesView = { path, mode, hash: "", plan: null, busy: false, take: null };
    $("rules-go").disabled = $("rules-check").disabled = false; // another project's step may still run
    $("rules-fail").hidden = true; $("rules-result").hidden = true; $("rules-body").replaceChildren();
    rulesHead(e);
    if (!$("rules").open) { fixFresh("rules", path); if ($("launch").open) $("launch").close(); $("rules").showModal(); }
    if (mode === "last") { rulesLast(e); return true; }
    const gone = goneFrom(rulesView);
    rulesButtons({ close: "Close" });
    const wait = document.createElement("p"); wait.className = "dim"; wait.textContent = "Reading what would change…"; $("rules-body").append(wait);
    try { const r = await api("/api/project-update/plan?path=" + encodeURIComponent(path)); if (gone()) return false; rulesPlan(r); return true; }
    catch (x) { if (x.message === "unauthorized" || gone()) return false; wait.remove(); rulesOneFail(plainFail(x), "Try again", () => openRules(path)); return true; }
  }
  const stateKey = (e) => JSON.stringify([e.state, e.cause, e.unsaved]);
  const saveLabel = (e) => ((e.unsaved || []).length > 1 ? "Save my changes" : "Save my change");
  const preOf = (cls, label, text) => { const d = document.createElement("div"); d.className = "rx " + cls; const s = document.createElement("small"); s.textContent = label; const p = document.createElement("pre"); p.textContent = text; d.append(s, p); return d; };
  const para = (cls, text) => Object.assign(document.createElement("p"), { className: cls, textContent: text });
  function rulesGroup(title, n, cls) {
    const g = document.createElement("section"); g.className = "rg " + cls;
    const h = document.createElement("h3"); h.textContent = `${title} (${n})`; g.append(h);
    const ul = document.createElement("ul"); g.append(ul); $("rules-body").append(g); return ul;
  }
  // the files an update adds, each with what it is for: the same list before the update and after it
  function addedList(files) {
    const u = document.createElement("ul"); u.className = "ri-sub";
    for (const f of files) { const x = document.createElement("li"); x.innerHTML = `<b>${esc(midTrunc(f.path, 40))}</b> <span class="dim">${esc(plainReason(f.reason).replace(/^\S+ is missing(?: \((.*)\))?$/, "$1"))}</span>`; u.append(x); }
    return u;
  }
  const isInstr = (path) => /^(CLAUDE|AGENTS)\.md$/.test(path);
  // one sentence on top of Will change: what kind of change, how much, and the effect that matters
  function changeSummary(items) {
    const adds = items.filter((i) => i.kind === "file" && i.action === "add").length, repl = items.filter((i) => i.kind === "file" && i.action === "replace").length;
    const lines = items.filter((i) => i.kind !== "file" && i.kind !== "hook"), linePaths = [...new Set(lines.map((i) => i.path))];
    const parts = [];
    if (adds) parts.push(`${plural(adds, "notes file")} for agents ${adds === 1 ? "is" : "are"} added`);
    if (repl) parts.push(`${plural(repl, "untouched older file")} ${repl === 1 ? "is" : "are"} replaced by the current version`);
    for (const p of linePaths) { const n = lines.filter((i) => i.path === p).length; parts.push(`${plural(n, "line")} that APAD keeps in ${p} change${n === 1 ? "s" : ""}`); }
    const hook = items.find((i) => i.kind === "hook");
    if (hook) { // the tool names only what is missing; with nothing named, all three are added
      const r = hook.reason || "", some = /does not see/.test(r), does = [];
      if (!some) does.push("sessions here are told which rule file to read before a step");
      if (!some || /helper end/.test(r)) does.push("the end of each helper a session starts is recorded");
      if (!some || /the end of a turn/.test(r)) does.push("a session checks for servers it left running before it finishes");
      parts.push(...does);
    }
    if (lines.some((i) => /core rules/.test(i.reason || ""))) parts.push("sessions start loading the rules");
    return parts.length ? parts.join(", ").replace(/^./, (c) => c.toUpperCase()) + ". Nothing you wrote is changed." : "";
  }
  function rulesPlan(r, note) {
    const e = r.entry; setRule(e); rulesHead(e);
    const c = rulesCat(e);
    rulesView.plan = r; rulesView.hash = e.hash || ""; rulesView.mode = "plan"; rulesView.state = stateKey(e);
    const body = $("rules-body"); body.replaceChildren(); $("rules-fail").hidden = true; $("rules-result").hidden = true;
    if (note) body.append(para("warn rules-again", note));
    const fix = fixSpot("rules", e.path, e.fix, { problem: e.problem }); if (fix) body.append(fix);
    if (c === "unsaved") { // the one wait only the user ends: what Save my change does, then its button
      const many = e.unsaved.length > 1;
      const box = document.createElement("section"); box.className = "rg rg-save";
      const ul = document.createElement("ul"); ul.className = "ri-sub";
      // the sentence above names up to three files; with more, all of them are named here: each one shown is saved
      for (const t of [...(e.unsaved.length > 3 ? [`Saves ${e.unsaved.join(", ")}.`] : []), `${many ? "Your changes are" : "Your change is"} saved in ${e.name}'s history.`,
        "Nothing else is saved with it, and nothing is sent anywhere."]) ul.append(Object.assign(document.createElement("li"), { textContent: t }));
      box.append(ul); body.append(box);
      rulesButtons({ close: "Not now", check: "Check again", go: saveLabel(e) }); return;
    }
    if (c === "waiting") { // the other waits need nothing from the user, except git's name and e-mail
      const a = rulesAction(e); if (a) { const row = document.createElement("div"); row.className = "row"; row.append(covExcept("only where a project that is open here begins to wait for git's name meanwhile", btn("", a.label, a.title, a.run))); body.append(row); }
      rulesButtons({ close: "Close", check: "Check again" }); return;
    }
    // a failure: its cause and what to do, the one action that fits, and Check again (the only thing that tries again)
    if (c === "error") {
      rulesButtons({ close: "Close", check: "Check again" }); const a = rulesAction(e); if (!e.fix) rulesOneFail(e.sentence || "APAD could not check this project's rules files.", "", null, a);
      else if (a) body.append(nEl("div", "row", covExcept("only where the rules files could not be checked and no session can solve it (its folder is gone)", btn("", a.label, a.title, a.run)))); return; }
    const G = r.groups || { change: [], kept: [], choice: [] };
    const choices = G.choice.filter((i) => i.action === "choice" && !i.dirty);
    if (G.change.length) {
      const ul = rulesGroup("Will change", new Set(G.change.map((i) => i.path)).size, "rg-change");
      const sum = changeSummary(G.change); if (sum) ul.before(para("rg-sum", sum));
      if (r.pathNote) ul.before(para("rg-sum rg-path", r.pathNote));
      const adds = G.change.filter((i) => i.kind === "file" && i.action === "add");
      if (adds.length) { // the new files, one collapsed entry
        const l = li("ri"), d = document.createElement("details"); d.className = "ri-show"; const s = document.createElement("summary"); s.textContent = `${plural(adds.length, "new file")} of the current rules`;
        d.append(s, addedList(adds)); l.append(d); ul.append(l);
      }
      // the rest by file: each file named once, one Show change for all its changes
      for (const path of [...new Set(G.change.filter((i) => !adds.includes(i)).map((i) => i.path))]) {
        const its = G.change.filter((i) => i.path === path && !adds.includes(i));
        const l = li("ri"); const h = document.createElement("div"); h.className = "ri-head";
        h.append(Object.assign(document.createElement("b"), { className: "ri-path", textContent: midTrunc(path, 40), title: path }));
        if (its.length === 1) h.append(" ", Object.assign(document.createElement("span"), { className: "ri-why", textContent: plainReason(its[0].reason) }));
        l.append(h);
        const d = document.createElement("details"); d.className = "ri-show"; const s = document.createElement("summary"); s.textContent = "Show change"; d.append(s);
        for (const i of its) {
          if (i.kind === "file" && i.action === "replace") d.append(para("dim", "Your copy is exactly as APAD wrote it before (nothing of yours is in it); the current version takes its place."));
          else if (i.kind === "hook") d.append(para("dim", "Only this is added to this project's Claude Code settings; the settings already there stay."));
          if (i.removed || i.yours) d.append(preOf("rx-old", "Removed", i.removed || i.yours));
          if (i.new) d.append(preOf("rx-new", "Added", i.new));
        }
        l.append(d); ul.append(l);
      }
    }
    if (G.choice.length) {
      const ul = rulesGroup("Needs your choice", G.choice.length, "rg-choice");
      G.choice.forEach((i, k) => {
        const l = li("ri"); const h = document.createElement("div"); h.className = "ri-head";
        h.append(Object.assign(document.createElement("b"), { className: "ri-path", textContent: `${midTrunc(i.path, 40)}${i.line ? `, line ${i.line}` : ""}`, title: i.path }), " ",
          Object.assign(document.createElement("span"), { className: "ri-why", textContent: i.action === "choice" ? `${i.reason}. ${lineDoes(i)}` : plainReason(i.reason) }));
        l.append(h);
        if (i.action === "choice" && !i.dirty) {
          l.append(preOf("rx-neutral", "Your line", i.yours || "(no such line yet)"), preOf("rx-neutral", "The new text", i.new || ""));
          // what each answer does, under it; a line that names a gone folder loses the rules themselves: the whole of it is said
          const lose = i.stalePath ? String(i.loses || "") : String(i.loses || "").replace(/: .*$/s, "");
          const opts = document.createElement("div"); opts.className = "ri-opts"; opts.setAttribute("role", "radiogroup"); opts.setAttribute("aria-label", `${i.path}: your choice`);
          for (const [v, label, does] of [["mine", "Keep mine", `Your line stays exactly as you wrote it, and the project counts as up to date. APAD asks again only when you change that line.${lose ? ` You do without: ${lose}.` : ""}`],
            ["new", "Use the new text", `${i.yours ? "Your line is replaced; it stays in the restore point, and Undo brings it back." : "The line is added; Undo takes it out again."}`]]) {
            const lab = document.createElement("label"); lab.className = "ri-opt"; const inp = document.createElement("input"); inp.type = "radio"; inp.name = `rules-c${k}`; inp.value = v; inp.dataset.id = i.id; inp.checked = v === "mine";
            const t = document.createElement("span"); t.append(Object.assign(document.createElement("b"), { textContent: label }), Object.assign(document.createElement("small"), { textContent: does }));
            lab.append(inp, t); opts.append(lab);
          }
          l.append(opts);
        } else l.append(para("dim", "APAD leaves this as it is; it does not stop the other changes."));
        ul.append(l);
      });
    }
    if (G.kept.length) {
      const ul = rulesGroup("Kept as you wrote it", G.kept.length, "rg-kept");
      for (const i of G.kept) {
        const l = li("ri"); const h = document.createElement("div"); h.className = "ri-head";
        h.append(Object.assign(document.createElement("b"), { className: "ri-path", textContent: midTrunc(i.path, 40), title: i.path }), " ",
          Object.assign(document.createElement("span"), { className: "ri-why", textContent: i.action === "choice" ? "You changed this line before and chose to keep it." : i.kind === "file" ? "" : plainReason(i.reason) }));
        l.append(h);
        if ((i.suggested || []).length) { const d = document.createElement("details"); d.className = "ri-show"; const s = document.createElement("summary"); s.textContent = `Show them: ${plural(i.suggested.length, "newer line")} your copy does not have`; d.append(s, para("dim", "Suggestions only: the current version has these lines and your copy does not. Copy any you want into your file; APAD never adds them."), preOf("rx-neutral", "In the current version", i.suggested.join("\n"))); l.append(d); }
        ul.append(l);
      }
    }
    const writes = G.change.length > 0 || choices.length > 0;
    if (!writes) { if (c !== "other") body.append(para("dim", "Nothing to change: its rules files are up to date.")); rulesButtons({ close: "Close", check: "Check again" }); return; }
    rulesButtons({ close: "Not now", go: "Update rules", check: choices.length ? "Check again" : "" });
  }
  async function rulesCheckIn() {
    const view = rulesView, path = view.path, gone = goneFrom(view); $("rules-fail").hidden = true;
    $("rules-check").disabled = true; $("rules-check").textContent = "Checking…"; view.busy = true;
    try { const w = await rulesCheck(path); if (gone()) return; const e = rulesOf(path); if (w === "Updated") { rulesLast(e, true); return; } if (await openRules(path)) $("rules-body").prepend(Object.assign(para("dim rules-word", `Checked: ${w}.`), { role: "status" })); }
    catch (x) { if (x.message !== "unauthorized" && !gone()) rulesOneFail(plainFail(x), "Try again", rulesCheckIn); }
    finally { view.busy = false; if (rulesView === view) { $("rules-check").disabled = false; if ($("rules-check").textContent === "Checking…") $("rules-check").textContent = "Check again"; } }
  }
  $("rules-check").onclick = rulesCheckIn;
  $("rules-close").onclick = () => $("rules").close();
  $("rules-go").onclick = async () => {
    if (rulesView.again) { rulesView.again(); return; }
    rulesUnstuck();
    if (rulesView.mode !== "plan") return;
    const path = rulesView.path, before = rulesOf(path);
    if (before && rulesCat(before) === "unsaved") { rulesSave(before); return; }
    const all = [...$("rules-body").querySelectorAll('.ri-opts input[value="new"]')], take = all.filter((x) => x.checked).map((x) => x.dataset.id);
    const view = rulesView, gone = goneFrom(view);
    view.busy = true; $("rules-go").disabled = true; $("rules-fail").hidden = true; $("rules-go").textContent = "Updating…";
    try {
      const r = await api("/api/project-update/apply", { method: "POST", body: JSON.stringify({ path, hash: rulesView.hash, take }) });
      setRule(r.project); if (gone()) return;
      const e = r.project, l = e.last;
      rulesView.take = { taken: take.length, kept: all.length - take.length };
      if (l && !l.undone && (!before || !before.last || before.last.at !== l.at)) rulesLast(e, true);
      else { rulesView.mode = "done"; $("rules-body").replaceChildren(); rulesHead(e); $("rules-body").append(para("rules-ok", `You kept your line${rulesView.take.kept === 1 ? "" : "s"}: ${rulesView.take.kept === 1 ? "it stays" : "they stay"} as you wrote ${rulesView.take.kept === 1 ? "it" : "them"}, nothing was written, and APAD does not ask again while ${rulesView.take.kept === 1 ? "it stays" : "they stay"} the same.`)); rulesButtons({ close: "Close" }); }
    } catch (x) {
      if (x.message === "unauthorized" || gone()) return;
      if (x.body && x.body.changed && x.body.plan) rulesPlan(x.body.plan, "The rules files changed since this was shown, so nothing was written. Here is what would change now.");
      else if (x.body && x.body.fix) rulesRefused(path, x, { title: "The rules were not updated", left: "the rules are still not updated", go: "Update rules", solved: "Solved. You can update the rules now.", again: () => { rulesView.again = null; $("rules-go").click(); } });
      else rulesOneFail(plainFail(x), "Try again", () => { $("rules-go").click(); });
    } finally { view.busy = false; if (rulesView === view) { $("rules-go").disabled = false; if ($("rules-go").textContent === "Updating…") $("rules-go").textContent = "Update rules";
      // the pressed button rested or left: the focus stays in the dialog
      if ($("rules").open && !$("rules").contains(document.activeElement)) $($("rules-go").hidden ? "rules-close" : "rules-go").focus(); } }
  };
  // Save my change: exactly the files shown, then whatever the project's state is after it (the update made, a choice, a wait)
  async function rulesSave(e) {
    const go = $("rules-go"), label = saveLabel(e), view = rulesView, gone = goneFrom(view); view.busy = true; go.disabled = true; $("rules-check").disabled = true; $("rules-fail").hidden = true; rulesUnstuck(); go.textContent = "Saving…";
    const say = (t, cls) => $("rules-body").prepend(Object.assign(para(cls, t), { role: "status" }));
    try {
      const r = await api("/api/project-update/save", { method: "POST", body: JSON.stringify({ path: e.path, files: e.unsaved }) }), n = r.project, l = n.last;
      setRule(n); if (gone()) return;
      const said = `Saved your change${r.saved.files.length > 1 ? "s" : ""} to ${r.saved.files.join(", ")} on branch ${r.saved.branch}.`;
      if (l && !l.undone && (!e.last || e.last.at !== l.at)) { rulesView.take = null; rulesLast(n, true); } else if (!(await openRules(e.path))) return;
      say(said, "rules-ok rules-saved");
    } catch (x) {
      if (x.message === "unauthorized") return;
      if (x.body && x.body.changed && x.body.project) setRule(x.body.project);
      if (gone()) return;
      if (x.body && x.body.changed && x.body.project) { if (await openRules(e.path)) say(x.message, "rules-again"); }
      else if (x.body && x.body.fix) rulesRefused(e.path, x, { title: "Your change was not saved", left: "your change is still not saved", go: label, solved: `Solved. You can save your change${e.unsaved.length > 1 ? "s" : ""} now.`, again: () => rulesSave(rulesOf(e.path) || e) });
      else rulesOneFail(plainFail(x), "Try again", () => rulesSave(rulesOf(e.path) || e), x.body && x.body.cause === "identity" ? GITID_ACTION : null);
    } finally { view.busy = false; if (rulesView === view) { go.disabled = false; $("rules-check").disabled = false; if (go.textContent === "Saving…") go.textContent = label; } }
  }
  // what an update did, in words: files added, lines of the instructions file changed, untouched files replaced, and what
  // happened to the user's own text (from the record; an older record without the numbers claims nothing about it)
  function doneSummary(l, kept) {
    const add = l.files.filter((f) => f.action === "add").length, known = l.files.every((f) => f.changes != null), taken = l.files.reduce((n, f) => n + (f.taken || 0), 0);
    const parts = add ? [`${filesN(add)} added`] : [];
    for (const f of l.files) if (f.action !== "add") {
      const n = (f.changes || 0) - (f.taken || 0); // the lines that were APAD's own before; one the user gave up is said apart
      if (!isInstr(f.path)) parts.push(f.path === ".claude/settings.local.json" ? `APAD's entries added to ${f.path}` : `${f.path} replaced by the current version`);
      else if (!f.changes) parts.push(`${f.path} changed`); else if (n > 0) parts.push(`${plural(n, "line")} that APAD keeps in ${f.path} changed`);
    }
    const inst = l.files.filter((f) => f.taken).map((f) => f.path).join(", ");
    const own = taken ? `you used the new text for ${plural(taken, "line")} of ${inst} (yours ${taken === 1 ? "is" : "are"} in the restore point)${kept ? `, and kept ${plural(kept, "line")} of yours as you wrote ${kept === 1 ? "it" : "them"}` : ""}`
      : [kept ? `you kept your line${kept === 1 ? "" : "s"}` : "", known ? "your own text was not changed" : ""].filter(Boolean).join("; ");
    return `${[parts.join(", "), own].filter(Boolean).join("; ")}.`.replace(/^./, (c) => c.toUpperCase());
  }
  // the result card: Updated N files · what was done · where it was recorded · See what changed · Undo
  function rulesLast(e, fresh = false) {
    rulesView.mode = "last"; rulesHead(e, true);
    const l = e.last, box = $("rules-result"); $("rules-body").replaceChildren(); $("rules-fail").hidden = true; box.replaceChildren(); box.hidden = false;
    rulesButtons({ close: "Close" });
    if (!l || !(l.files || []).length) { box.textContent = "No update of its rules files to show."; return; }
    const head = l.undone ? `Last update: ${agoText(l.at)}, undone ${agoText(l.undone.at)}: ${filesN(l.undone.restored.length)} put back${l.undone.commit ? ", recorded as a new commit" : ""}.`
      : fresh ? `Updated ${filesN(l.files.length)}.` : `Last update: ${agoText(l.at)}${l.how === "automatic" ? ", by itself" : ""}: ${filesN(l.files.length)}.`;
    box.append(para("rr-head", head));
    if (l.undone) { if (l.undone.left.length) box.append(para("dim", `${l.undone.left.join(", ")} stayed as you changed ${l.undone.left.length === 1 ? "it" : "them"} later.`)); }
    else {
      box.append(para("rr-what", doneSummary(l, fresh && rulesView.take ? rulesView.take.kept : 0)));
      const pj = projOf(e.path);
      if (l.pathNote) box.append(para("rr-path", l.pathNote));
      box.append(para("dim", l.commit ? `APAD saved this as one commit ${l.branch ? `on branch ${l.branch} of ${e.name}` : `in ${e.name}'s history`}.` : l.note ? `A restore point was saved first. ${l.note}` : pj && !pj.git ? `${e.name} keeps no history (git), so there is no commit; Undo uses the restore point.` : "A restore point was saved first."));
    }
    const list = document.createElement("ul"); list.className = "rr-files";
    const row = document.createElement("div"); row.className = "row";
    const see = btn("", "See what changed", "Each file, before and after", () => { list.hidden = !list.hidden; see.setAttribute("aria-expanded", String(!list.hidden)); });
    list.hidden = true; see.setAttribute("aria-expanded", "false");
    const added = l.files.filter((f) => f.action === "add");
    if (added.length) { const it = li("ri"); it.append(Object.assign(document.createElement("b"), { className: "ri-path", textContent: plural(added.length, "new file") }), addedList(added)); list.append(it); }
    for (const f of l.files) {
      if (f.action === "add") continue;
      const it = li("ri"); const hd = document.createElement("div"); hd.className = "ri-head";
      hd.append(Object.assign(document.createElement("b"), { className: "ri-path", textContent: midTrunc(f.path, 40), title: f.path }), " ", Object.assign(document.createElement("span"), { className: "ri-why", textContent: f.changes > 1 ? "" : plainReason(f.reason) || "updated" }));
      it.append(hd);
      const d = document.createElement("details"); d.className = "ri-show"; const s = document.createElement("summary"); s.textContent = "Show change"; d.append(s);
      d.addEventListener("toggle", async () => {
        if (!d.open || d.dataset.loaded) return; d.dataset.loaded = "1";
        try { const c = await api(`/api/project-update/file?path=${encodeURIComponent(e.path)}&file=${encodeURIComponent(f.path)}`);
          if (c.changedSince) d.append(para("dim", "Changed again since this update."));
          d.append(preOf("rx-old", "Before", c.before == null ? "(not text, or too large to show)" : c.before === "" ? "(the file did not exist)" : c.before), preOf("rx-new", "After the update", c.after == null ? "(not text, or too large to show)" : c.after)); }
        catch (x) { if (x.message !== "unauthorized") d.append(para("err", plainFail(x))); delete d.dataset.loaded; }
      });
      it.append(d); list.append(it);
    }
    row.append(see);
    if (undoable(e)) row.append(btn("", "Undo", "Puts the rules files back as they were before this update (asks first)", () => rulesUndo(e)));
    box.append(row, list);
  }
  function undoAsk(e) {
    const l = e.last, n = l.files.length, git = !!l.commit;
    return ask(`Undo the rules update of ${e.name}?\nAPAD puts back ${n === 1 ? `the file ${l.files[0].path}` : `the ${n} files it changed`} as ${n === 1 ? "it was" : "they were"} before (${l.files.map((f) => f.path).slice(0, 4).join(", ")}${n > 4 ? ", …" : ""})${git ? " and records that as a new commit in the project's history (nothing is removed from it)" : ""}. A file you changed since then stays as you have it. APAD then does not make this update again by itself.`, "Undo the update", false, true);
  }
  async function rulesUndo(e) {
    const at = e.last && e.last.at; if (!at || !(await undoAsk(e))) return;
    // asked from the row: the answer opens the dialog; asked from the dialog: it is shown there while that one is open
    const was = $("rules").open, view = rulesView, gone = () => ($("rules").open ? !was || rulesView !== view : was);
    try {
      const r = await api("/api/project-update/undo", { method: "POST", body: JSON.stringify({ path: e.path, at }) });
      setRule(r.entry); if (gone()) return;
      if (!$("rules").open) { $("rules").showModal(); rulesView = { path: e.path, mode: "last", hash: "", plan: null, busy: false, take: null }; }
      rulesLast(r.entry);
    } catch (x) {
      if (x.message === "unauthorized" || gone()) return;
      if (!$("rules").open) { rulesView = { path: e.path, mode: "last", hash: "", plan: null, busy: false, take: null }; rulesHead(e); $("rules-body").replaceChildren(); $("rules-result").hidden = true; rulesButtons({ close: "Close" }); $("rules").showModal(); }
      const again = () => rulesUndo(rulesOf(e.path) || e);
      if (x.body && x.body.fix) rulesCheck(e.path).catch(() => {}); // the project's own state says it too
      if (x.body && x.body.fix) rulesRefused(e.path, x, { title: "The update was not undone", left: "the update is still not undone", go: "Undo the update", solved: "Solved. You can undo the update now.", again }); else rulesOneFail(plainFail(x), "Try again", again);
    }
  }

  // ---- the page Rules: the projects under their state (the same states as the rows; the counts add up), each
  // with what is asked, what the last update did and its Undo; Check all now; Undo all; the switch ----
  // Undo all is for the updates of the last week; older ones have the Undo in their row
  const undoWeek = () => [...rulesBy.values()].filter((e) => hasUndo(e) && Date.now() - Date.parse(e.last.at) < 7 * RULES_DAY).sort((a, b) => a.name.localeCompare(b.name));
  let undoing = null, undoSaid = null, undoSeen = false; // {path, i, of} while it runs; its answer {of, one, bad: [{name, text}]}, kept until the page has shown it
  function lastSaid(l) {
    if (!l || !(l.files || []).length) return "";
    if (l.undone) return `Undone ${agoText(l.undone.at)}.${l.undone.left.length ? ` ${l.undone.left.join(", ")} stayed as you changed ${l.undone.left.length === 1 ? "it" : "them"} later.` : ""}`;
    // short: the whole of it is one press away (doneSummary, in the result card)
    const add = l.files.filter((f) => f.action === "add").length, own = l.files.filter((f) => f.action !== "add" && isInstr(f.path)), other = l.files.length - add - own.length;
    return `Updated ${agoText(l.at)}: ${[add ? `${filesN(add)} added` : "", other ? `${add ? other : filesN(other)} replaced` : "", ...own.map((f) => (f.changes ? `${plural(f.changes, "line")} of ${f.path} changed` : `${f.path} changed`))].filter(Boolean).join(", ")}.`;
  }
  /** One after the other; one that fails does not stop the others. `at`: the update the question was about; the server
   *  refuses when it is another one by then, when the project is being updated or a session is in a turn. `out`: left out. */
  async function undoRun(es, out = []) {
    if (undoing) return;
    for (const e of es) fixFresh("undone", e.path); const bad = out.map((e) => ({ name: e.name, text: "its folder is gone." })), ask = es.map((e) => ({ path: e.path, name: e.name, at: e.last.at })), stayed = []; let one = null, lost = false;
    for (const [i, { path, name, at }] of ask.entries()) {
      if (lost) { bad.push({ name, text: "not asked, because APAD stopped answering." }); continue; }
      undoing = { path, i: i + 1, of: ask.length }; renderPbRules();
      try { const r = await api("/api/project-update/undo", { method: "POST", body: JSON.stringify({ path, at }) }), u = (r.entry.last || {}).undone || { restored: [] }; setRule(r.entry); one = { name, n: u.restored.length }; if ((u.left || []).length) stayed.push({ name, files: u.left.join(", ") }); }
      catch (x) { if (x.message === "unauthorized") { undoing = null; return; } lost = !x.status; bad.push({ name, path, fix: (x.body || {}).fix, unknown: lost, part: x.status >= 500, text: lost ? "not known, because APAD stopped answering. Start APAD again; then this page shows whether it was undone." : plainFail(x) }); }
    }
    const stuck = bad.filter((b) => b.fix); if (stuck.length) await Promise.all(stuck.map((b) => rulesCheck(b.path).catch(() => {}))); // what kept it back is a problem of the project too: the counts and the list below know of it
    undoing = null; undoSeen = false; undoSaid = { of: ask.length + out.length, one, bad, stayed };
    renderPbRules(); renderPbTag(); if (menuPage === "playbook" && $("menu").open && !document.querySelector("dialog#rules[open], dialog#ask[open]")) { $("pbm-undone").focus({ preventScroll: true }); $("pbm-undone").scrollIntoView({ block: "nearest" }); }
  }
  const undoOne = async (e) => { if (await undoAsk(e)) undoRun([e]); };
  $("pbm-undo").onclick = async () => {
    const all = undoWeek(), es = all.filter(undoable), out = all.filter(noFolder); if (!es.length) return;
    if (await ask(`Undo the last rules update in ${plural(es.length, "project")}?\nUpdates of the last 7 days: ${nNames(es.map((e) => e.name))}. APAD puts the changed files back and records that in the history of each project that has one. A file you changed since then stays as you have it. APAD does not make these updates again by itself.${out.length ? ` Left out, because ${out.length === 1 ? "its folder is" : "their folders are"} gone: ${nNames(out.map((e) => e.name))}.` : ""}`, "Undo all", false, true)) undoRun(es, out);
  };
  function renderUndone() {
    const box = $("pbm-undone"), all = $("pbm-undo"), x = undoSaid, many = undoing && undoing.of > 1;
    all.hidden = undoWeek().filter(undoable).length < 2 && !many; all.disabled = !!undoing; all.textContent = many ? `Undoing ${undoing.i} of ${undoing.of}…` : "Undo all…";
    box.hidden = !!undoing || !x; if (box.hidden) { box.replaceChildren(); delete box.dataset.said; return; }
    if ($("menu").open && menuPage === "playbook") undoSeen = true;
    const good = x.of - x.bad.length, unknown = x.bad.some((b) => b.unknown), list = (rows) => nEl("ul", "", ...rows.map(([name, text]) => nEl("li", "", nEl("b", "", name), `: ${text}`)));
    // each reason once, with the projects it stopped; where a press solves it, each of them has its button at the right, and what that does is said once
    const why = new Map(); for (const b of x.bad.filter((b) => b.fix)) why.set(b.text, [...(why.get(b.text) || []), b]);
    const plain = x.bad.filter((b) => !b.fix), stuck = [...why].flatMap(([text, l], i) => [nEl("p", "", l.length > 1 ? text.replace(/^This project is /, "These projects are ") : text), nEl("ul", "undone-rows", ...l.map((b) => nEl("li", "", nEl("b", "", b.name))))]).concat(why.size ? [nEl("p", "undone-says", fixSaid())] : []), bads = x.bad.length ? [...(plain.length ? [list(plain.map((b) => [b.name, b.text]))] : []), ...stuck] : null;
    // only what is known is said: "nothing" only where APAD refused each one or never asked
    const head = !good ? (unknown ? (x.of === 1 ? "Not known whether it was undone." : "Not known whether anything was undone.") : x.bad.some((b) => b.part) ? "Not undone:" : "Nothing was undone.")
      : x.of === 1 ? (x.one.n ? `Undone: ${x.one.name}, ${filesN(x.one.n)} put back.` : `No file of ${x.one.name} was put back.`)
      : x.bad.length ? `Undone in ${good} of ${x.of} projects. ${unknown ? "Not undone, or not known" : "Not undone"}:` : `Undone in all ${x.of} projects.`;
    const kids = [nEl("p", "", nEl("b", "", head)), ...(bads || []), // the others say it in their rows
      ...(x.stayed.length ? [nEl("p", "", "Not put back, because you changed them since the update:"), list(x.stayed.map((s) => [s.name, s.files]))] : [])].filter(Boolean);
    box.className = `art-note${!x.bad.length && !x.stayed.length ? " notes-good" : why.size ? " prob" : good ? "" : " art-bad"}`;
    const said = kids.map((k) => k.textContent).join("\n"); if (box.dataset.said === said) return; // a new node is read out again
    [...why.values()].flat().forEach((b, i) => { const row = kids.flatMap((k) => [...(k.matches(".undone-rows") ? k.children : [])])[i], fix = fixSpot("undone", b.path, b.fix, { once: true, of: b.name, row: true, problem: { left: "the update is still not undone" } }); if (fix) row.append(fix); }); // with its button, which draws itself anew and is not read out as news
    box.dataset.said = said; box.replaceChildren(...kids);
  }
  /** a check or an update that failed, and no session can help: the same block, with the button that fits the cause */
  function rowFailed(e, kids, acts) {
    const say = (e.sentence || "").replace(/^APAD could not (?:check|update) .*?'s rules files(?:, and nothing was changed)?: /s, "").replace(/^./, (c) => c.toUpperCase());
    return probEl({ title: `${e.name}: the rules files could not be ${updFailed(e) ? "updated" : "checked"}`, text: say }, kids, nEl("div", "prob-act", nRow(...acts)));
  }
  /** a row's button for its problem: solved here, or its session shown */
  const ruleFix = (e, kids, beside) => fixSpot("rules-row", e.path, e.fix, { of: e.name, kids, beside, problem: { ...e.problem, title: `${e.name}: ${(e.problem || {}).title || "something is wrong"}` } });
  /** the projects whose refused undo stands above with its button: their problem is not said a second time */
  const undoLeft = () => ((!undoing && undoSaid) || { bad: [] }).bad.filter((b) => b.fix);
  const undoStuck = () => new Set(undoLeft().filter((b) => (rulesOf(b.path) || {}).fix).map((b) => pkey(b.path)));
  function ruleRow(e, c) {
    const l = li("pr-p"), last = lastSaid(e.last), why = c === "waiting" || c === "unsaved" ? rulesWhy(e) : c === "choice" ? `${plural(e.counts.choice, "line or file differs", "lines or files differ")} from APAD's rules. Keep yours, or take the new text?` : "", busy = undoing && undoing.path === e.path, key = (b, k) => { b.dataset.k = `${k}:${pkey(e.path)}`; return b; };
    const undo = () => { const b = key(btn("pr-undo plain", busy ? "Undoing…" : "Undo", `${e.name}: put the rules files back as they were before this update (asks first)`, () => undoOne(e)), "undo"); b.disabled = !!undoing; return b; };
    if (e.fix || c === "error") { // a problem: the block it has everywhere; what the last update did opens from its words
      const see = last && key(btn("pr-see", "", `${e.name}: see what the last update changed`, () => openRules(e.path, "last")), "see"); if (see) see.append(nEl("span", "pr-last pr-name", last));
      const a = rulesAction(e), now = [...rowCheck(e, e, "#pbm-rules").children]; for (const x of now) if (x.localName === "button") key(x, "do");
      l.className = "pr-p pr-prob"; l.dataset.name = e.name; const more = [...now.reverse(), a && key(btn("", esc(a.label), a.title, a.run), "fix"), undoable(e) && undo()].filter(Boolean), kids = see ? [see] : [];
      if (e.fix) l.append(ruleFix(e, kids, more)); else { const spot = fixSpot("rules-row", e.path, "", { of: e.name }); if (a) more.sort((x, y) => (y.dataset.k || "").startsWith("fix:") - (x.dataset.k || "").startsWith("fix:")); const lead = more.find((b) => b.localName === "button"); if (lead) lead.classList.add("primary"); l.append(...[spot, rowFailed(e, kids, more)].filter(Boolean)); }
      return l;
    }
    const words = [nEl("span", "pr-name", e.name), why ? nEl("span", "pr-why", why) : null, last ? nEl("span", "pr-last", last) : null];
    if (last) { const b = key(btn("pr-see", "", `${e.name}: see what the last update changed`, () => openRules(e.path, "last")), "see"); b.append(...words.filter(Boolean)); l.append(b); } else l.append(nEl("div", "pr-see", ...words)); // what the last update changed opens from its words
    const acts = nEl("div", "pr-acts"), spot = fixSpot("rules-row", e.path, "", { of: e.name }), a = c === "waiting" ? rulesAction(e) : null;
    if (spot) l.append(spot); // what the last press came to
    if (a) acts.append(key(btn("", esc(a.label), a.title, a.run), "fix"));
    if (ROW_DO[c] || c === "waiting") for (const x of [...rowCheck(e, e, "#pbm-rules").children]) { if (x.localName === "button") key(x, "do"); acts.append(x); }
    if (CAT[c].need) acts.querySelector("button").classList.add("primary"); // only the first on the page is filled (app.css)
    if (undoable(e)) acts.append(undo());
    if (acts.children.length) l.append(acts);
    return l;
  }
  function renderPbRules() {
    const ul = $("pbm-rules"); if (!ul) return; const had = ul.contains(document.activeElement) ? document.activeElement.dataset.k : "";
    ul.replaceChildren(); renderUndone(); drawRules(ul); if (had) { const b = [...ul.querySelectorAll("[data-k]")].find((x) => x.dataset.k === had); if (b) b.focus({ preventScroll: true }); }
  }
  function drawRules(ul) {
    $("pbm-auto").checked = rulesAuto;
    if (!rulesLoaded) { ul.append(Object.assign(li("empty"), { textContent: "checking…" })); return; }
    const all = [...rulesBy.values()]; $("pbm-all").hidden = !all.length;
    if (!all.length) { const l = li("empty"); l.append(nEl("p", "", "No project uses these rules yet. A new project has them from the start."), nEl("div", "row", btn("", "Add a project…", "Brings in a project you already have", () => { $("menu").close(); openInteg(""); }))); ul.append(l); return; }
    const above = undoStuck(), byName = (a, b) => a.name.localeCompare(b.name), broken = (e) => e.fix || rulesCat(e) === "error", wrong = all.filter((e) => broken(e) && !above.has(pkey(e.path))).sort(byName);
    if (wrong.length) { const l = li("pr-wrong pr-need"); l.append(nEl("span", "pr-n", `Something is wrong (${wrong.length})`), nEl("ul", "pr-list", ...wrong.map((e) => ruleRow(e, rulesCat(e))))); ul.append(l); }
    for (const c of CAT_ORDER) {
      const es = all.filter((e) => !broken(e) && rulesCat(e) === c).sort((a, b) => a.name.localeCompare(b.name)); if (!es.length) continue;
      const l = li("pr-" + c + (CAT[c].need ? " pr-need" : "")); l.append(Object.assign(document.createElement("span"), { className: "pr-n", textContent: `${lineOf(c, es)} (${es.length})` }));
      // where nothing was done and nothing is to do the names alone say it
      const quiet = es.filter((e) => ["ok", "other", "auto", "updating"].includes(c) && !lastSaid(e.last)), rows = es.filter((e) => !quiet.includes(e));
      if (rows.length) l.append(nEl("ul", "pr-list", ...rows.map((e) => ruleRow(e, c))));
      if (quiet.length) l.append(nEl("p", "pr-who dim", `${rows.length ? "No update yet: " : ""}${quiet.map((e) => e.name).join(", ")}`));
      ul.append(l);
    }
  }
  $("pbm-check").onclick = async () => {
    const msg = $("pbm-check-msg"), before = new Map([...rulesBy.entries()]);
    $("pbm-check").disabled = true; $("pbm-check").textContent = "Checking…"; msg.textContent = "checking every project…";
    try {
      const r = await api("/api/project-update/check", { method: "POST", body: JSON.stringify({}) });
      setRules(r);
      const upd = r.projects.filter((e) => rulesWord(before.get(pkey(e.path)), e) === "Updated").length;
      msg.textContent = `${CHECKED}${upd ? ` ${plural(upd, "project")} updated.` : ""}`; // the lines above hold the counts
    } catch (x) { if (x.message !== "unauthorized") msg.textContent = plainFail(x); }
    finally { $("pbm-check").disabled = false; $("pbm-check").textContent = "Check all now"; }
  };
  $("pbm-auto").onchange = async () => {
    const on = $("pbm-auto").checked, msg = $("pbm-auto-msg");
    try { const r = await api("/api/project-update/auto", { method: "POST", body: JSON.stringify({ on }) }); rulesAuto = r.auto; msg.textContent = r.auto ? "On." : "Off."; loadRules(); }
    catch (x) { if (x.message === "unauthorized") return; $("pbm-auto").checked = !on; msg.textContent = plainFail(x); }
  };

  // ---- playbook (M6): its page, sync, stale-pointer notice + repoint preview ----
  let pb = {};
  let pbNo = null; // why the newer playbook did not come in, where a session can solve it: { why, of: the state it was said of }
  const pbStand = () => JSON.stringify([(pb.state || {}).state, (pb.state || {}).dirty, (pb.state || {}).ahead, (pb.state || {}).behind, pb.sync]);
  function setPlaybook(p) {
    pb = p || {}; if (pbNo && pbNo.of !== pbStand()) pbNo = null;
    const minute = pb.updated || (pb.state && pb.state.fetchedAt) ? Math.floor(Date.now() / 60000) : 0; // the ages it shows
    if (!changed("playbook", { ...pb, at: minute, no: pbNo })) return;
    renderPbTag();
    // QH-02: pointers at another APAD folder's (valid) playbook — one calm info line, switching is opt-in
    const others = pb.other || [], maint = [];
    // U5: one group per notice (its words, then its buttons), so each button sits with what it is for; the playbook's
    // own upkeep (combining versions, suggestions to its maintainers) stands under its fold
    let grp = null, parts = maint;
    const line = (txt, cls = "") => { grp = document.createElement("div"); grp.className = "pb-item" + (cls ? " " + cls : ""); const t = document.createElement("p"); t.textContent = txt; grp.append(t); parts.push(grp); return t; };
    const add = (b) => { if (grp) grp.append(b); else parts.push(b); };
    const act = add;
    // D75: the playbook keeps itself current; a short note when it did, the plain reason when it could not
    const upd = () => { if (pb.updated) line(`APAD has newer rules since ${dur(Date.now() - pb.updated.at)} ago (${pb.updated.to}).`, "pb-upd"); };
    if (pb.notAuto && !pbNo) line(/playbook/i.test(pb.notAuto) ? `${pb.notAuto}.` : `Playbook: ${pb.notAuto}.`, "pb-why");
    // D108: newer versions not taken because of local work → combine without a model; what clashes, the session of the leading button combines with you (`sync` of the state)
    const pst = pb.state || {};
    if (pb.notAuto && !pbNo && pst.behind) {
      if (pst.dirty) act(btn("banner-act quiet", "Get the newer playbook", "Takes GitHub's newer version and puts your changes back on top; a copy of the current state is kept, and a clash changes nothing", () => combinePlaybook()));
    }
    // D108: local commits this computer may not push → offered as one suggestion to the playbook's maintainers
    const push = pb.push;
    if (push && push.right === "no" && pst.ahead) {
      const nc = `${pst.ahead} change${pst.ahead === 1 ? "" : "s"}`;
      line(push.half ? `${SUG_HALF}. ${sugHalf(push.half, push.open)}` : push.open ? `Your suggestion to the playbook's maintainers is open (${nc}); sending again updates it.` : `The playbook has ${nc} saved here but not shared yet: this computer cannot put ${pst.ahead === 1 ? "it" : "them"} on GitHub itself.`, "pb-local");
      act(btn("banner-act quiet", push.open ? "Update the suggestion…" : "Suggest to the playbook's maintainers…", "Shows what would be sent to the playbook's maintainers, publicly on GitHub; nothing is sent until you press Send", openSuggest));
    }
    { const m = $("pbm-maint"); m.replaceChildren(...maint); m.hidden = !maint.length; }
    const other = () => { if (!others.length) return; // a line of the user's own instructions is left alone: it works
      const np = new Set(others.filter((o) => o.project).map((o) => o.project)).size, og = others.some((o) => !o.project);
      const who = [np ? `${np} project${np > 1 ? "s" : ""}` : "", og ? "your global Claude instructions" : ""].filter(Boolean).join(" and ");
      // D75d: which copy is used is the path in each project's own CLAUDE.md; this folder's playbook is not involved
      // named by the folder, never by its path (D76): the APAD folder the rules lie in; the whole path is the tooltip
      const paths = [...new Set(others.map((o) => o.target))], name = (t) => { const d = t.split(/[\\/]+/).filter(Boolean); return (d.at(-1) === "agentic-pipeline-playbook" && d.at(-2)) || d.at(-1) || t; };
      line(`${who} use${np === 1 && !og ? "s" : ""} the rules of another APAD folder (${[...new Set(paths.map(name))].join(", ")}), not this folder's. That works as it is: that copy keeps itself up to date, and lessons from ${np === 1 && !og ? "it" : "them"} go there.`).title = paths.join("\n");
      if (np) add(covExcept("only when projects use another APAD folder's playbook", btn("banner-act quiet", "Switch to this folder&#39;s rules…", "Shows each file that would change first; nothing is written until you confirm", () => openRepoint(true)))); };
    const calm = () => { parts = []; grp = null; upd(); other(); return parts; };
    renderPbPage();
    pbCalm = calm; drawPbNotices();
  }
  // ---- what the page Rules says on top: an old place in projects' files, one in the user's own instructions, and what is only news ----
  let pbCalm = () => []; const insUi = { busy: null, err: null };
  function drawPbNotices() {
    const box = $("pbm-notices"), in_ = box.contains(document.activeElement), np = new Set((pb.stale || []).map((x) => x.project)).size;
    keepFocus(box, () => {
      const l = [np ? nEl("div", "art-note", nEl("p", "", `${plural(np, "project")} ${np === 1 ? "looks for its" : "look for their"} rules in an old place. Sessions do not find them there.`), nEl("div", "row", covExcept("only when project files point to an old playbook location", btn("banner-act", "Show and correct…", "Shows each file and its new text first; nothing is written until you confirm", openRepoint)))) : null, ...insBoxes(), ...pbCalm()].filter(Boolean);
      box.replaceChildren(...l); box.hidden = !l.length;
    });
    if (in_ && !box.contains(document.activeElement)) [$("pbm-check"), $("pbm-auto")].find((x) => x.checkVisibility())?.focus({ preventScroll: true }); // the last notice went with the press
  }
  /** The user's own instructions for all projects, the one file of theirs that APAD changes: the lines that name an old place are one problem with one button, each with its new text under Details
   *  (server/instructions.ts); then that it is done, with Undo, and where the file as it was lies */
  function insBoxes() {
    const c = pb.globalChanged, lines = pb.global || []; if (insUi.busy && !(insUi.busy === "fix:ins:all" ? lines.length : c && insUi.busy.endsWith(`:${c.id}`))) insUi.busy = null; // what was pressed is done: the server's news can come before its answer, and the next button works at once
    const k = (x) => `fix:ins:${x}`, it = lines.length === 1 ? "this line" : "these lines", err = insUi.err, press = (text, what, o, body) => nBtn(text, { k: k(what), ui: insUi, post: true, wait: "One moment…", ...o }, () => insPost(k(what), body)), out = [];
    const said = (cls, text) => { const p = nTop(nEl("p", cls, text), k("said")); p.setAttribute("role", "alert"); return p; };
    if (err && err.gone) out.push(nBox("ins-gone", said("", err.text), moreEl(err.detail, insUi), nRow(nBtn("OK", { k: k("ok"), cls: "plain", label: "OK, hide this" }, () => { insUi.err = null; drawPbNotices(); }))));
    else if (err && !lines.length) out.push(nBox("art-bad", said("", err.text)));
    if (c) { const n = c.lines.map((l) => l.line), many = n.length > 1;
      out.push(nBox("notes-good ins-done", nEl("p", "", "Solved. Sessions find the rules again."), moreEl(`APAD changed ${many ? `lines ${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : `line ${n[0]}`} of your own Claude instructions, ${c.file}. The file as it was before is kept here: ${c.copy}`, insUi), nRow(press("Undo", `undo:${c.id}`, { label: "Undo the change in your own Claude instructions" }, { do: "undo", id: c.id }), press("OK", `ok:${c.id}`, { cls: "plain", label: "OK, hide this" }, { do: "seen", id: c.id })))); }
    if (lines.length) { const more = nEl("details", "prob-more", nEl("summary", "", "Details"), nEl("p", "", lines[0].file), ...lines.map((x) => nEl("div", "ins-line", ...insShow(x)))); more.open = !!insUi.old; more.ontoggle = () => { if (more.isConnected) insUi.old = more.open; };
      const go = press("Fix it", "all", { main: true, label: "Fix it: your own Claude instructions" }, { do: "change", hash: lines[0].hash, lines: lines.map(({ line, fix }) => ({ line, fix })) }); go.classList.add("banner-act");
      out.push(nEl("div", `${PROB} ins`, ...probHead({ title: "Your own Claude instructions look for the rules in an old place", text: "Sessions do not find them there." }, [more]), nEl("div", "prob-act", ...[err && !err.gone && said("prob-err", err.text), nAct(go, `APAD changes only ${it}, keeps a copy, and you can undo it.`)].filter(Boolean)))); }
    return out.map((e) => covExcept("only when the user's own Claude instructions name a folder with rules that is gone", e));
  }
  /** a line now and with its new text; what differs stands out */
  function insShow({ line, text, fix }) {
    let a = 0, z = 0; const least = Math.min(text.length, fix.length); while (a < least && text[a] === fix[a]) a++; while (z < least - a && text.at(-1 - z) === fix.at(-1 - z)) z++;
    return [[`Line ${line} now`, text], ["What APAD writes instead", fix]].map(([label, x]) => nEl("div", "rx", nEl("small", "", label), nEl("pre", "", x.slice(0, a), nEl("b", "", x.slice(a, x.length - z)), x.slice(x.length - z))));
  }
  async function insPost(k, body) {
    insUi.busy = k; insUi.err = null; drawPbNotices(); let r = null;
    try { r = await api("/api/playbook/instructions", { method: "POST", body: JSON.stringify(body) }); } catch (e) { r = e.body; if (e.message !== "unauthorized") insUi.err = { text: e.message, gone: !!(r && r.gone), detail: r && r.detail }; }
    if (insUi.busy === k) { insUi.busy = null; if (r && r.playbook) setPlaybook(r.playbook); } // else the page has newer news than this answer
    drawPbNotices(); // drawn also when nothing else is new
    if (insUi.err) document.querySelector('#pbm-notices [data-k="fix:ins:said"]')?.focus(); // what the press came to
  }
  let repointAdopt = false;
  // ---- D108: local playbook changes — combine with the newer versions; suggest them when this computer may not push ----
  // shown where its button is: the page Rules in the menu (a banner would lie under the menu's backdrop)
  function pbSay(text, action) {
    const m = $("pbm-msg"); m.replaceChildren(); m.hidden = !text; if (!text) return;
    m.append(document.createTextNode(text));
    if (action) m.append(" ", covExcept("only after a step of the playbook was refused for a reason that has a button of its own", btn("banner-act quiet", action.label, action.label, action.run)));
    m.scrollIntoView({ block: "nearest" });
    if (!$("menu").open) banner(text, action); // started elsewhere (no page on screen): the page's own banner
  }
  async function combinePlaybook(end) {
    pbSay("Getting the newer playbook…");
    try {
      const r = await (end || api("/api/playbook/combine", { method: "POST", body: "{}" }));
      if (r.playbook) setPlaybook(r.playbook);
      pbSay(r.to ? `Playbook updated to ${r.to}.` : "The playbook is already up to date.");
    } catch (e) {
      if (e.body && e.body.playbook) setPlaybook(e.body.playbook);
      const why = (e.body && (e.body.why || e.body.error)) || e.message;
      if (e.body && e.body.sync) { pbSay(""); pbNo = { why: `${why.replace(/^./, (c) => c.toUpperCase())}.`, of: pbStand() }; setPlaybook(pb); $("pbm-problem").querySelector("button")?.focus(); $("pbm-problem").scrollIntoView({ block: "nearest" }); }
      else pbSay(`The newer playbook was not taken: ${why}.`);
    }
  }
  /** a problem of the playbook that its session solves: the block, whose button opens that one */
  const pbBlock = (title, text, run) => { const b = nBtn("Fix it", { k: "fix:playbook", ui: insUi, main: true, label: "Fix it: the playbook" }, run); b.classList.add("banner-act"); return probEl({ title, text }, [], nEl("div", "prob-act", nAct(b, fixSaid()))); };
  /** What the block on the page Rules says of the playbook's own state: [title, text, the same as a second sentence] */
  const PB_WRONG = { left: ["Work on the playbook is not finished", "It was begun or set aside.", "Work on it was begun or set aside, and is not finished."], uncommitted: ["New lessons are not saved", "They are in the playbook's files on this computer, and not in its history yet.", "New lessons are not saved either."], unpushed: ["Lessons are not shared", "They are saved on this computer, and not on GitHub yet.", "Saved lessons are not shared either."] };
  // ---- D145: what leaves this computer for others to read. A part of its own for every place that sends such a thing (first: a suggestion to the playbook):
  // what in it may be private (server/outgoing.ts finds it), the list of its files, the whole text of one. Each is drawn from what it is given; none keeps, asks or sends anything ----
  const OUT_WHAT = { key: "A key", email: "An e-mail address", folder: "A folder of this computer", name: "Your name", project: "The name of one of your projects", word: "A word on your private list", password: "Maybe a password or another secret", unread: "A file that cannot be read as text" }, OUT_EXACT = ["key", "folder", "password"];
  /** whose key it is, as far as its first signs tell */
  const OUT_KEYS = [[/^(gh[a-z]_|github)/, "A key for GitHub"], [/^glpat/, "A key for GitLab"], [/^sk-ant/, "A key for Anthropic"], [/^sk-/, "A key for OpenAI"], [/^[sr]k_l/, "A key for Stripe"], [/^(AKIA|ASIA)/, "A key for Amazon (AWS)"], [/^AIza/, "A key for Google"], [/^xox/, "A key for Slack"], [/^npm_/, "A key for npm"], [/^hf_/, "A key for Hugging Face"], [/^AGE-/, "A key for age"], [/^(----|PuTTY-|Private-Lines)/, "A private key"]];
  const outWhat = (f) => (f.what === "key" && (OUT_KEYS.find(([re]) => re.test(f.value)) || [])[1]) || OUT_WHAT[f.what] || "Maybe private";
  const OUT_KIND = { new: "New", changed: "Changed", removed: "Removed", renamed: "Renamed" }, OUT_FORM = { file: "a plain file", program: "a program that can be started", link: "a link: its text is the place it leads to", repository: "a pointer to another repository" };
  const outPlaces = (finds) => finds.reduce((n, f) => n + f.places.length, 0), outSize = (n) => (n < 1024 ? plural(n, "byte") : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
  const outAt = (p) => (p.in === "title" ? "In the title" : p.in === "text" ? `In your text, line ${p.line}` : p.bytes ? `Somewhere in ${outSays(p.path)}` : p.line ? `${outSays(p.path)}, line ${p.line}` : `In the name of ${outSays(p.path)}`);
  /** a hidden key is as long as the key was: a short row of dots says the same */
  const outShort = (t) => t.replace(/\u2022{7,}/g, "\u2022".repeat(6));
  /** Signs that cannot be seen, or that turn the order of the text round: said in words, in a file's view (`code`) with their number, so that nothing goes unseen. In a name (`name`) also a line end and a tab. U+FE0F directly after an emoji belongs to it. */
  const OUT_UNSEEN = /(?:[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0e\ufeff\uffa0\ufffc\u{1d173}-\u{1d17a}\u{e0000}-\u{e01ef}]|(?<!\p{Extended_Pictographic})\ufe0f(?!\u20e3))+/gu, OUT_UNSEEN_NAME = new RegExp(OUT_UNSEEN.source.replace("-\\u0008\\u000b", ""), "gu");
  const outUnseen = (x, code) => { const l = [...x]; return `[${l.length > 1 ? `${l.length} hidden characters` : "hidden character"}${code ? ` ${l.map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`).join(" ")}` : ""}]`; };
  function outText(t, name, code) { const out = []; let at = 0; for (const m of t.matchAll(name ? OUT_UNSEEN_NAME : OUT_UNSEEN)) { out.push(t.slice(at, m.index), nEl("span", "out-unseen", outUnseen(m[0], code))); at = m.index + m[0].length; } out.push(t.slice(at)); return out; }
  /** a name as plain words, its unseen signs told too; in the file's view with their numbers. Two functions: `.map` gives a second argument of its own */
  const outSays = (t) => outShort(t).replace(OUT_UNSEEN_NAME, (x) => outUnseen(x));
  const outSaysCode = (t) => outShort(t).replace(OUT_UNSEEN_NAME, (x) => outUnseen(x, true));
  /** the last part of a path stands out; it breaks only where it must */
  const outPath = (tag, cls, whole, code) => { const path = outShort(whole), i = path.lastIndexOf("/") + 1; return nEl(tag, cls, i ? nEl("span", "out-dir", ...outText(path.slice(0, i), true, code)) : null, ...outText(path.slice(i), true, code)); };
  /** Finds of one kind and value are one row, also when one stands in the title and one in a file. */
  function outRows(finds) {
    const rows = new Map(); for (const f of finds) { const k = `${f.what}\0${f.what === "unread" ? "" /* one row for all of them */ : OUT_EXACT.includes(f.what) ? f.value : f.value.toLowerCase()}`, had = rows.get(k); if (had) had.places = [...had.places, ...f.places]; else rows.set(k, { ...f, k }); }
    return [...rows.values()].sort((a, b) => Number(b.what === "key") - Number(a.what === "key"));
  }
  /** What a place marks in line `n`, which is `len` signs long; null = nothing. A find may go on over the end of its line (`till`). */
  function outMark(p, n, len) {
    const end = p.till ? p.till.line : p.line; if (n < p.line || n > end) return null;
    return { what: p.what, value: p.value, from: n === p.line ? p.from : 0, to: n === end ? (p.till ? p.till.to : p.to) : len };
  }
  /** The text round a find, on one row. */
  function outSnip(t, m) {
    const text = t.replace(/\r$/, ""), near = m.from > 30 ? text.indexOf(" ", m.from - 26) + 1 : 0, a = near > 0 && near <= m.from ? near : Math.max(0, m.from - 26), far = text.length > m.to + 50 ? text.lastIndexOf(" ", m.to + 44) : text.length, z = far > m.to ? far : Math.min(text.length, m.to + 44), cut = { ...m, from: m.from - a, to: m.to - a };
    return nEl("small", "out-snip", a ? "… " : "", ...outMarked(text.slice(a, z), [cut]), z < text.length ? " …" : "");
  }
  /** The first `most` of a long list, and a button for the rest. `all`: a Set that the caller keeps. `spare`: so many more are shown without a button, which would take their row */
  function outCut(rows, most, key, words, all, spare = 1) {
    if (rows.length <= most + spare || all.has(key)) return rows;
    const li = nEl("li", ""), b = nBtn(`Show all ${rows.length} ${words}`, { k: `all:${key}`, cls: "out-more" }, () => { all.add(key); const ul = li.parentNode, next = rows[most]; li.replaceWith(...rows.slice(most)); (ul && next.querySelector("button, summary"))?.focus(); });
    li.append(b); return [...rows.slice(0, most), li];
  }
  /** Each find with the way to its place and the text of its line; one with several places unfolds them. `unfolded`: a Set that the caller keeps; `go(place)`; `line(place)`: the text it stands in. */
  function outFinds(finds, { unfolded, go, line }) {
    const to = (p, label, ...kids) => { const b = nBtn("", { k: `out:${label}`, cls: "out-row" }, () => go(p)); b.append(...kids.filter(Boolean)); return b; };
    const fold = (f, words, rows) => { const d = nEl("details", "", nKey(nEl("summary", "", nEl("span", "", ...words)), `out:${f.k}`), nEl("ul", "", ...rows)); d.open = unfolded.has(`open:${f.k}`); d.ontoggle = () => { if (d.isConnected) unfolded[d.open ? "add" : "delete"](`open:${f.k}`); }; return nEl("li", "", d); };
    /** files that can be searched only for what reads as letters in them */
    const unread = (f) => { const l = f.places, one = (p, i, ...kids) => nEl("li", "", to(p, `${f.k}:${i}`, ...kids)); return l.length === 1 ? one(l[0], 0, nEl("span", "", OUT_WHAT.unread), nEl("small", "", outSays(l[0].path))) : fold(f, [`${l.length} files that cannot be read as text`], outCut(l.map((p, i) => one(p, i, outPath("span", "", p.path))), 5, f.k, "files", unfolded)); };
    const rows = outRows(finds).map((f) => {
      if (f.what === "unread") return unread(f);
      const kind = outWhat(f), what = [`${kind}: `, nEl("code", "", ...outText(outShort(f.value), true))], at = new Map(); for (const p of f.places) { const l = outAt(p), had = at.get(l); if (had) had.n++; else at.set(l, { p, n: 1 }); }
      const say = ([l, x]) => (x.n > 1 ? `${l}, ${x.n} times` : l), spots = [...at], snip = (p) => { const t = p.in === "file" && !p.line ? null : line(p); return typeof t === "string" ? outSnip(t, outMark({ ...p, what: f.what, value: f.value }, p.line, t.length)) : null; };
      if (spots.length === 1) { const near = snip(spots[0][1].p); return nEl("li", "", to(spots[0][1].p, `${f.k}:0`, nEl("span", "", ...(near ? [kind] /* its value stands in its line below */ : what)), nEl("small", "", say(spots[0])), near)); }
      // the name of a file with several places stands once, above them
      const of = ([, x]) => (x.p.in === "file" ? x.p.path : ""), n = new Map(); for (const x of spots) n.set(of(x), (n.get(of(x)) || 0) + 1);
      const places = spots.map((x, i) => { const p = x[1].p, many = of(x) && n.get(of(x)) > 1; return nEl("li", "", many && (!i || of(spots[i - 1]) !== of(x)) ? outPath("span", "out-of", p.path) : null, to(p, `${f.k}:${i}`, nEl("span", "", say([many ? (p.bytes ? "Somewhere in it" : p.line ? `Line ${p.line}` : "In its name") : x[0], x[1]])), snip(p))); });
      return fold(f, [...what, `, in ${f.places.length} places`], outCut(places, 5, f.k, "places", unfolded));
    });
    return nEl("ul", "out-finds", ...outCut(rows, 6, finds.some((f) => f.what === "key") ? "keys" : "finds", "finds", unfolded));
  }
  function outCount(f) {
    if (f.why === "too-many") return f.kind === "removed" ? "taken out" : "not searched"; if (!f.text) return `${outSize(f.bytes)}${f.why === "too-large" ? ", too large to show" : f.kind === "removed" ? ", taken out" : f.searched === "public" ? ", the same as before" : f.picture ? ", picture" : ", no plain text"}`;
    const a = f.lines.filter((l) => l.sign === "+").length, d = f.lines.filter((l) => l.sign === "-").length;
    if (f.kind === "new") return a ? plural(a, "line") : "empty"; if (f.kind === "removed") return d ? (d === 1 ? "its 1 line taken out" : `all ${d} lines taken out`) : "was empty";
    return [a && `${plural(a, "line")} added`, d && `${d} taken out`].filter(Boolean).join(", ") || (f.kind === "renamed" ? "only its name" : "only its kind");
  }
  /** Every file, each opens as a whole; of more than ten the first ten. `seen`: the paths opened already; `marks`: false from the moment of sending; `unfolded`: as in `outFinds`. Amber is only for a place to check in a file not opened yet. */
  function outFiles(files, finds, { seen, marks, go, unfolded }) {
    return nEl("ul", "out-files", ...outCut(files.map((f) => {
      const mine = finds.flatMap((x) => x.places.filter((p) => p.in === "file" && p.path === f.path).map(() => x.what)), key = mine.includes("key"), n = mine.filter((x) => x !== "unread").length;
      const b = nBtn("", { k: `file:${f.path}`, cls: "out-row" }, () => go(f.path));
      b.append(...[nEl("span", "out-kind", OUT_KIND[f.kind]), outPath("span", "out-path", f.path), seen.has(f.path) ? nEl("span", "out-read", "Opened") : null, marks && n ? nEl("small", key ? "out-bad" : seen.has(f.path) ? "" : "out-warn", key ? "a key in it" : `${plural(n, "place")} to check`) : nEl("small", "", f.picture ? "picture" : outCount(f))].filter(Boolean)); return nEl("li", "", b);
    }), 10, "files", "files", unfolded, 0));
  }
  /** `value`: how a key is shown where the text itself still holds it whole */
  const outMarked = (t, marks, code) => { const out = []; let at = 0; for (const m of [...marks].sort((a, b) => a.from - b.from)) { if (m.from < at) continue; const v = t.slice(m.from, m.to), e = nEl("mark", m.what === "key" ? "out-bad" : "", ...outText(m.what === "key" ? outShort(v.includes("\u2022") || !m.value ? v : m.value) : v, false, code)); e.dataset.at = m.from; out.push(...outText(t.slice(at, m.from), false, code), e); at = m.to; } out.push(...outText(t.slice(at), false, code)); return out; };
  /** "Place 7 of 13" with the one before and the next; `stops`: "change" or "place" each, "2 of 5: a change" where there are both. `at` -1: none is shown yet; `go(i)` shows one */
  function outStep(stops, at, go) {
    const n = stops.length, one = stops.every((x) => x === stops[0]) ? stops[0] : "", word = one || "change or place", say = nEl("span", ""), by = (d, name) => { const b = nBtn("", { k: `out:step:${name}`, cls: `out-arrow${d < 0 ? " out-prev" : ""}`, label: `${name} ${word}` }, () => { at += d; go(at); draw(); if (b.disabled) (d < 0 ? next : prev).focus(); }); return b; }, prev = by(-1, "Previous"), next = by(1, "Next");
    const draw = () => { say.textContent = at < 0 ? `${plural(n, word)} to check` : one ? `${one.replace(/^./, (c) => c.toUpperCase())} ${at + 1} of ${n}` : `${at + 1} of ${n}: ${stops[at] === "place" ? "a place to check" : "a change"}`; prev.disabled = at < 1; next.disabled = at >= n - 1; }; draw(); say.setAttribute("role", "status"); return nKey(nEl("div", "out-steps", say, prev, next), "out:step");
  }
  /** One file as a whole: [head, its text, foot]. `at`: the place to show (a find's), else its first change; `picture(element)` fills in what a file without text shows; `next(path)`, `back()`; `fix`: what "Fix in a session" does, where something in the file asks for it. */
  function outFile(files, path, finds, { at, marks, back, backText, next, picture, fix }) {
    const i = files.findIndex((f) => f.path === path), f = files[i], all = marks ? finds.flatMap((x) => x.places.filter((p) => p.in === "file" && p.path === path).map((p) => ({ ...p, what: x.what, value: x.value }))) : [], mine = all.filter((p) => !p.bytes), inBytes = all.filter((p) => p.bytes && p.what !== "unread"), withKey = all.some((p) => p.what === "key");
    const why = (p) => nEl("p", `out-why${p.what === "key" ? " out-bad" : ""}`, p.what === "key" ? `${outWhat(p)}. APAD hides most of it here.` : `${outWhat(p)}. Everyone could read it.`), whys = (l) => [...new Map(l.map((p) => [outWhat(p), p])).values()].map(why);
    const whyBytes = (p) => nEl("p", `out-why${p.what === "key" ? " out-bad" : ""}`, `${outWhat(p)}: `, nEl("code", "", outShort(p.value)), `. It stands somewhere in this file. `, p.what === "key" ? `APAD gives you no copy of the file to save. A session takes it out with you. If others may have seen the key already, make a new one where it came from.` : "Everyone could read it.");
    const rowOf = new Map(); if (f.text) f.lines.forEach((l, n) => { if (l.sign !== "-") rowOf.set(l.n, n); });
    const places = mine.filter((p) => p.line && rowOf.has(p.line)).sort((a, b) => a.line - b.line || a.from - b.from), here = (l) => mine.map((p) => p.line && l.sign !== "-" && outMark(p, l.n, l.t.length)).filter(Boolean);
    const home = nBtn("", { k: "out:back", cls: "back" }, back); home.innerHTML = ic("back"); home.append(backText); const inName = mine.filter((p) => !p.line), form = f.form || {};
    const rows = [], starts = [], body = nEl("div", "out-code"); body.tabIndex = 0; body.setAttribute("role", "region"); body.setAttribute("aria-label", `The text of ${outSaysCode(path)}`);
    const same = (s) => f.lines.filter((l) => l.sign === s).map((l) => l.t.replace(/\r$/, "")).join("\n"), ends = f.text && f.kind !== "new" && f.kind !== "removed" && f.lines.some((l) => l.sign === "+") && same("+") === same("-"); // only how its lines end differs
    if (f.text) f.lines.forEach((l, n) => {
      if (l.sign !== " " && (!n || f.lines[n - 1].sign === " ")) starts.push(n);
      const r = nEl("div", `out-line${l.sign === "+" ? " add" : l.sign === "-" ? " del" : ""}`, nEl("span", "", String(l.n)), nEl("b", "", l.sign === "+" ? "+" : l.sign === "-" ? "−" : ""), nEl("pre", "", ...outMarked(l.t.replace(/\r$/, ""), here(l), true), l.noEnd ? nEl("i", "", " (no line end after this)") : null));
      rows.push(r); body.append(r);
    });
    if (!f.text) { const own = nEl("div", ""); body.append(...inBytes.map(whyBytes), own, ...outStrings(f, inBytes)); picture(own, f, inBytes.some((p) => p.what === "key")); } else if (!f.lines.length) body.append(nEl("p", "out-plain", "This file is empty: only its name is sent."));
    const to = (e) => { body.scrollTop += e.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 4; };
    const show = (n, group) => { for (const r of rows) r.classList.remove("now"); for (const m of body.querySelectorAll("mark.here")) m.classList.remove("here"); for (let m = n; m < rows.length && (m === n || (group && f.lines[m].sign !== " ")); m++) rows[m].classList.add("now"); to(rows[n]); };
    // one way through the changes and the marked places, in the order of the text. A change that begins with a place is that place; a file that is new or taken out as a whole is no change to stop at beside its places
    const placed = new Set(places.map((p) => rowOf.get(p.line))), stops = [...(places.length && (f.kind === "new" || f.kind === "removed") ? [] : starts.filter((n) => !placed.has(n)).map((n) => ({ row: n }))), ...places.map((p) => ({ row: rowOf.get(p.line), p }))].sort((a, b) => a.row - b.row);
    // why it may be private stands once: below the place that is shown, else below the first. A line longer than the view has it at the view's end
    const target = at && at.line && rowOf.has(at.line) ? rowOf.get(at.line) : -1, exact = target < 0 ? -1 : stops.findIndex((x) => x.p && x.p.line === at.line && x.p.from === at.from);
    let cur = exact >= 0 ? exact : target >= 0 ? stops.findLastIndex((x) => x.row <= target) : stops.some((x) => !x.p) ? 0 : -1, told = [];
    const explain = () => { for (const e of told) e.remove(); const on = cur >= 0 && stops[cur].p, p = on || places[0], i = p ? rowOf.get(p.line) : -1; told = p ? [why(p)] : []; if (p) { rows[i].after(...told); told[0].classList.toggle("out-far", !!on && rows[i].offsetHeight > body.clientHeight / 2 && body.clientHeight > 0); } }; explain();
    const showStop = () => { const { row, p } = stops[cur]; show(row, !p); explain(); if (!p) return; const m = [...rows[row].querySelectorAll("mark")].findLast((x) => Number(x.dataset.at) <= p.from); if (m) { m.classList.add("here"); to(m); } };
    const step = (stops.length > 1 || (stops.length === 1 && stops[0].p && cur < 0)) && outStep(stops.map((x) => (x.p ? "place" : "change")), cur, (n) => { cur = n; showStop(); }), mend = fix && nBtn("Fix in a session", { k: "out:fix", cls: "out-fix" }, fix);
    const moved = f.text && f.lines.some((l) => l.sign !== " "), key = !f.text ? "" : f.before ? `The version before ${f.before === "too-large" ? "is too large to be shown" : "was no plain text"}, so every line counts as new.` : ends ? "Only the way the lines end changes: each of these lines stands here twice and reads the same." : f.kind === "new" ? (f.lines.length && !withKey ? "Every line is sent." : "") : f.kind === "removed" ? "The text is public already." : moved ? "+ added, − taken out. Grey lines stay as they are and are public already." : "Every line is public already.";
    const kind = form.is && form.is !== "file" ? `It is ${OUT_FORM[form.is]}.` : form.was && form.is ? `It was ${OUT_FORM[form.was]} and becomes a plain file.` : "", title = outPath("h2", "", path, true); title.id = "out-name"; if (inName.length) title.replaceChildren(...outMarked(path, inName, true));
    const by = (text, d) => { const b = nBtn(text, { k: `out:${text}` }, () => next(files[i + d].path)); b.disabled = !files[i + d]; return b; };
    return { parts: [nEl("div", "out-head", home, title, nEl("p", "dim", [`${OUT_KIND[f.kind]}${f.from ? ` from ${outSaysCode(f.from)}` : ""}, ${outCount(f)}.`, kind, key, withKey && "Nothing is sent while this key is in the file."].filter(Boolean).join(" ")), ...whys(inName), step || mend ? nEl("div", "out-key", step || null, mend || null) : null), body, files.length > 1 ? nEl("div", "out-foot", nEl("p", "", `File ${i + 1} of ${files.length}`), by("Previous file", -1), by("Next file", 1)) : null].filter(Boolean),
      shown: () => { const m = at && at.bytes && body.querySelector(".out-strings mark"); if (target >= 0 && exact < 0) show(target); else if (cur >= 0 && (exact >= 0 || stops.length > 1 || f.kind === "changed" || f.kind === "renamed")) showStop(); else if (m) to(m); else if (starts.length && (starts.length > 1 || f.kind === "changed" || f.kind === "renamed")) show(starts[0], true); home.focus({ preventScroll: true }); } };
  }
  /** What can be read in a file that is no text, the finds in it marked; of a picture it is folded, unless something was found there. */
  function outStrings(f, finds) {
    if (!f.strings) return []; const t = f.strings.join("\n"), esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), marks = finds.flatMap((p) => [...t.matchAll(new RegExp(esc(p.value), OUT_EXACT.includes(p.what) ? "gu" : "giu"))].map((m) => ({ what: p.what, from: m.index, to: m.index + m[0].length })));
    const rest = f.more ? nEl("p", "out-plain", `${plural(f.more, "more piece")} of text ${f.more === 1 ? "has" : "have"} no room here.`) : null; if (!t && !rest) return [nEl("p", "out-plain", "Nothing in it reads as text.")];
    const pre = nEl("pre", "", ...outMarked(t, marks, true)), title = f.picture ? "What reads as text inside the picture's file" : "What reads as text in it"; if (!f.picture) return [nEl("div", "out-strings", nEl("b", "", title), pre, rest)];
    const d = nEl("details", "out-strings", nKey(nEl("summary", "", title), "out:strings"), pre, rest); d.open = finds.length > 0; return [d];
  }

  // ---- D108 (d), D145: the suggestion to the playbook's maintainers. Its views: the list of all that is sent, and one file. sug = null: it was never opened ----
  // r: the server's answer · title, body: as they stand in the fields · words: the finds in these two, `of` the texts they were looked for in · asking: the one question stands, asked: the marks of the finds it shows, more: others were found since it was asked first
  // yes: the marks that Send as it is stood for, which hold for Try again · failed: { title, say: [...], more: what is folded below, where: it may be public already, look: the page on GitHub that tells } · said: [...], above, after a new look · noTitle: Send was pressed without one · sending, waits: another page sends · sent: { url, updated, at } · at: the open file, { path, place } · seen, unfolded: what was opened · was: what the foot asked last
  let sug = null, sugGen = 0, sugKept = null; // sugKept: the title and the text that the user wrote, over closing it, and in this tab over loading the page again
  const sugKeep = (v) => { sugKept = v; try { if (v) sessionStorage.setItem("apad.suggest", JSON.stringify(v)); else sessionStorage.removeItem("apad.suggest"); } catch {} };
  try { const v = JSON.parse(sessionStorage.getItem("apad.suggest")); if (v && typeof v.title === "string" && typeof v.body === "string") sugKept = v; } catch {}
  const sugFinds = () => [...sug.words.finds, ...sug.r.finds], sugOf = () => JSON.stringify([sug.title, sug.body]), sugIsKey = (f) => f.what === "key", sugMarks = () => [...sug.r.asks, ...sug.words.asks];
  /** the finds of the files' views: a key that only the title or the text shows to be one stands there too */
  const sugInFiles = () => [...sug.r.finds, ...sug.words.finds.filter((f) => f.places.some((p) => p.in === "file"))];
  /** n: marked places, files: those that are no text */
  const sugCount = (l) => { const files = outPlaces(l.filter((f) => f.what === "unread")); return { n: outPlaces(l) - files, files }; };
  const sugDay = (at) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long", ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  const sugLink = (text, url) => { const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener"; a.textContent = text; return a; };
  const SUG_PUBLIC = "Everyone can read it then; you can withdraw it, but copies others made stay.";
  /** the user said yes to all that is found, and it is tried again */
  const sugSettled = () => !!sug.failed && sugMarks().every((m) => sug.yes.includes(m));
  /** from the moment of sending nothing asks to look at a file: it may be public already */
  const sugGone = () => !!(sug.sending || sug.sent || (sug.failed && sug.failed.where && sugSettled()));
  /** the files in the order of the list: a key first, then other places to check, then those that are no text */
  const sugFiles = () => { const rank = new Map(); for (const f of sugInFiles()) for (const p of f.places) if (p.in === "file") rank.set(p.path, Math.min(rank.get(p.path) ?? 3, sugIsKey(f) ? 0 : f.what === "unread" ? 2 : 1)); return sug.r.files.map((f) => [f, rank.get(f.path) ?? 3]).sort((a, b) => a[1] - b[1]).map(([f]) => f); };
  const sugShow = (...kids) => $("suggest").replaceChildren(...kids);
  async function openSuggest() {
    if (sug && sug.sending) { if (!$("suggest").open) $("suggest").showModal(); sugList(); return; }
    await sugLoad();
  }
  /** `said`: why it is looked at anew; then the files that are others than before are named, unless it `ended` on another page */
  async function sugLoad(said = "", ended = false) {
    const old = said && sug && sug.r, read = old ? sug.seen : new Set(), gen = ++sugGen; sug = { r: null, err: "", title: "", body: "", words: { of: "", finds: [], asks: [], why: "" }, asking: false, asked: [], yes: [], more: false, noTitle: false, failed: null, said: null, sending: false, waits: false, sent: null, at: null, seen: new Set(), unfolded: new Set(), was: "" };
    if (!$("suggest").open) $("suggest").showModal(); sugList();
    let r = null, err = ""; try { r = await api("/api/playbook/suggest"); } catch (e) { err = e.message; } if (gen !== sugGen) return;
    sug.err = err; sug.r = r; if (r) {
      if (said) { const had = new Map(old ? old.files.map((f) => [f.path, JSON.stringify(f)]) : []), now = new Map(r.files.map((f) => [f.path, JSON.stringify(f)])), other = [...now].filter(([p, x]) => had.get(p) !== x).map(([p]) => p), gone = [...had.keys()].filter((p) => !now.has(p)); // what was read and is the same stays read
        for (const p of read) if (now.has(p) && now.get(p) === had.get(p)) sug.seen.add(p);
        sug.said = ended || !old || !(other.length || gone.length) ? [said] : ["Nothing was sent. ", ...(other.length ? ["Changed or new since you looked: ", ...sugNames(other, ".")] : []), ...(gone.length ? [` No longer in it: ${nNames(gone.map(outSays))}.`] : [])]; }
      sug.title = sugKept ? sugKept.title : ""; sug.body = sugKept ? sugKept.body : ""; await sugCheck(); if (gen !== sugGen) return; }
    if (r && r.sending) return sugWait(r.sending); sugList();
  }
  /** Another page sends it, or this one did before it was loaded again: this page waits for that answer too. */
  async function sugWait(job) {
    const gen = sugGen, s = sug; s.sending = s.waits = true; s.asking = false; sugList(); let r = null, e = null; try { r = await jobEnd(job); } catch (x) { e = x; } if (gen !== sugGen) return;
    if (r) { // the same view as after an own sending; words of this page that were not sent stay for the next one
      s.sending = s.waits = false; if (sugKept && sugKept.title.trim() === r.title && sugKept.body.trimEnd() === r.body) sugKeep(null); Object.assign(s, { title: r.title, body: r.body }); sugDone({ ...r, others: !!r.tree && r.tree !== s.r.tree }); return; // `others`: this page does not have the files that were sent
    }
    s.sending = s.waits = false; const b = e.body || {}; sugLeft(b); if (e.message === "unauthorized") return sugList();
    if (!b.code || SUG_ENDS.includes(b.code)) return sugFail(b.code, b.why || (e.status === 404 ? "APAD was started again before this was finished." : e.message), b.detail);
    await sugLoad(b.code === "key" || b.code === "ask" ? "The sending that was under way ended, and nothing was sent: something in it may be private." : `The sending that was under way ended, and nothing was sent. ${b.why}`, true);
  }
  /** What is public of an unfinished sending, as a failed answer says it: newer than what this page was told. An answer that was lost says nothing of it. */
  const sugLeft = (b) => { if (b.half !== undefined) sug.r.half = b.half; };
  /** It is sent, by this page or another one. */
  function sugDone(r) { sug.sent = { ...r, at: Date.now() }; sugOver = ""; if (actionNote && actionNote.stays) { actionNote = null; setInfo(info); } if (!$("suggest").open) pbSay(r.updated ? "Suggestion updated." : "Suggestion sent."); sugList(); }
  /** the answers that end a sending; any other one is about what would be sent, which is shown anew then */
  const SUG_ENDS = ["not-sent", "no-answer", "text", "part", "unknown"];
  /** It did not go as it should: said once, with the next step. Without a `code` nobody knows whether it was sent. `detail`: what git said, folded. */
  function sugFail(code, why, detail) {
    const s = sug, r = s.r, git = detail ? [sugDetail(detail)] : [];
    const kept = s.title.trim() || s.body.trim() ? "Your title and text are still here." : "The title and the text are not on this page: write them again first."; // sent from another page
    if (code === "part") s.failed = { title: "It is only half done", where: true, say: [`${why} The files are public already. Press Try again to finish it. ${kept}`, sugWhere()], more: [...git, sugAway(true)] };
    else if (code && code !== "unknown") s.failed = { title: "It was not sent", say: [`${why} ${kept} Press Try again${code === "text" ? " after you changed them" : "; if it happens again, try later"}.`], more: git };
    else s.failed = { title: "APAD does not know whether it was sent", where: true, look: r.open || (r.to && `${r.to.url}/pulls`), say: [`${why} ${r.half === "are" ? "The files of a sending before this one are public already. " : ""}Look on GitHub before you try again. ${kept}`, sugWhere()], more: [...git, sugAway(r.half === "are")] };
    if (!$("suggest").open) pbSay(`${s.failed.title}. ${why}${r.half && !s.failed.where ? ` ${SUG_BEFORE}. ${sugHalf(r.half, r.open)}` : ""}`); if (!s.at) sugList();
  }

  /** Files by their names, each leads to its view; of many the first ten and a button. A sign after a name stays on its line. */
  function sugNames(paths, end = "") {
    const one = (p, after) => nEl("span", "out-name", nBtn(outSays(p), { k: `name:${p}`, cls: "out-link" }, () => sugFile(p)), after), list = (l, last) => l.flatMap((p, i) => [one(p, i < l.length - 1 ? "," : last), " "]); if (paths.length <= 11) return list(paths, end);
    const rest = nEl("span", "", nBtn(`and ${paths.length - 10} more`, { k: "names:all", cls: "out-link" }, () => { rest.replaceChildren(...list(paths.slice(10), end)); rest.querySelector("button").focus(); }), end); return [...list(paths.slice(0, 10), ","), rest];
  }
  /** One or two files by their names; from three on their number, which leads to the first of them in the list, where each is marked. */
  const sugThese = (paths, noun) => (paths.length < 3 ? sugNames(paths, ".") : [nBtn(`${paths.length} ${noun}`, { k: `these:${noun}`, cls: "out-link" }, () => { const find = (k) => [...$("suggest").querySelectorAll(".out-files button")].find((x) => x.dataset.k === k); if (!find(`file:${paths[0]}`)) find("all:files").click(); const b = find(`file:${paths[0]}`); b.scrollIntoView({ block: "center" }); b.focus({ preventScroll: true }); }), "."]);
  // the title and the text are searched while they are typed. An answer counts only for the texts it was asked about
  let sugTimer = 0;
  async function sugCheck() {
    clearTimeout(sugTimer); const s = sug, of = sugOf(); if (s.words.of === of && !s.words.lost) return;
    let w; try { w = await api("/api/playbook/suggest/check", { method: "POST", body: JSON.stringify({ title: s.title, body: s.body }) }); } catch { w = { finds: [], asks: [], why: null, lost: true }; }
    if (s === sug && of === sugOf()) { s.words = { ...w, of }; if (!w.lost && !w.why && !w.finds.some(sugIsKey)) sugKeep(sugKept); } // what was not searched, or holds a key, is not kept in the browser
  }
  function sugTyped() { sugUnseen(); sugKept = { title: sug.title, body: sug.body }; sug.asking = false; if (sug.noTitle && sugTitled()) { sug.noTitle = false; sugTitleWhy(); } clearTimeout(sugTimer); sugTimer = setTimeout(async () => { const s = sug; await sugCheck(); if (s === sug) sugNote(); }, 350); sugNote(); }
  const sugGo = (p) => { if (p.in === "file") return sugFile(p.path, p); const e = $(p.in === "title" ? "suggest-title-in" : "suggest-body"), start = p.in === "title" ? 0 : e.value.split("\n").slice(0, p.line - 1).reduce((n, l) => n + l.length + 1, 0); e.focus(); e.setSelectionRange(start + p.from, start + p.to); e.classList.add("out-spot"); for (const x of ["input", "keydown", "pointerdown"]) e.addEventListener(x, () => e.classList.remove("out-spot"), { once: true }); e.scrollIntoView({ block: "center" }); };
  const sugFix = () => { $("suggest").close(); void openPbSync(true); }, sugClose = () => $("suggest").close();
  // the server refuses a title without a sign that can be seen
  const sugTitled = () => /[\p{L}\p{N}\p{P}\p{S}]/u.test(sug.title), sugLine = (p) => {
    const [title, body] = JSON.parse(sug.words.of || '["",""]'), f = p.in === "file" && sug.r.files.find((x) => x.path === p.path), l = f && f.text && f.lines.find((x) => x.sign !== "-" && x.n === p.line), t = p.in === "title" ? title : p.in === "text" ? body.split("\n")[p.line - 1] : l ? l.t : null; if (typeof t !== "string") return null;
    // a key that was typed stands there whole: hidden here, as long as it was, so that each place stays where it is
    let out = t; for (const k of sug.words.finds.filter(sugIsKey)) for (const q of k.places) { const end = q.till ? q.till.line : q.line; if (q.in !== p.in || q.path !== p.path || p.line < q.line || p.line > end) continue; const from = p.line === q.line ? q.from : 0, to = p.line === end ? (q.till ? q.till.to : q.to) : t.length; out = out.slice(0, from) + k.value.replace(/\u2022+$/, "").slice(0, to - from).padEnd(to - from, "\u2022") + out.slice(to); }
    return out; };
  /** What cannot be seen in a field is told below it, with a button that takes it out. */
  function sugUnseen() {
    for (const k of ["title", "body"]) { const e = $(`suggest-${k}-unseen`); if (!e) return; const t = sug[k], l = t.split("\n").filter((x) => x.search(OUT_UNSEEN) >= 0), n = [...t.matchAll(OUT_UNSEEN)].reduce((a, m) => a + [...m[0]].length, 0);
      e.replaceChildren(...(n ? [`${n === 1 ? "A hidden character stands" : `${n} hidden characters stand`} in the ${k === "title" ? "title" : "text"}. Nobody sees ${n === 1 ? "it, and it" : "them, and they"} can make words read otherwise than they look.`, ...l.slice(0, 3).map((x) => { const m = [...x.matchAll(OUT_UNSEEN)][0]; return outSnip(x, { from: m.index, to: m.index + m[0].length, what: "" }); }), l.length > 3 ? `and ${plural(l.length - 3, "more line")} ` : "",
        sug.sending ? "" : nBtn(n === 1 ? "Take it out" : "Take them out", { k: `unseen:${k}`, cls: "out-more" }, () => { const f = $(k === "title" ? "suggest-title-in" : "suggest-body"); f.value = sug[k] = sug[k].replace(/[\u0085\u2028\u2029]/g, " ").replace(OUT_UNSEEN, ""); f.focus(); sugTyped(); })].filter(Boolean) : [])); }
  }
  function sugTitleWhy() { const w = $("suggest-title-why"), e = $("suggest-title-in"); if (!w) return; w.textContent = sug.noTitle ? "Write a title first. It is what the maintainers see in their list." : ""; if (sug.noTitle) { e.setAttribute("aria-invalid", "true"); e.focus(); e.scrollIntoView({ block: "center" }); } else e.removeAttribute("aria-invalid"); }
  /** Something else stands at the top: what the search found is one line then, which unfolds. */
  const sugBusy = () => !!(sug.failed || sug.r.half || sug.said || (sug.r.stop && sug.r.stop.code !== "no-sign-in"));
  /** The last sending was not finished (`half`): what is public of it, and what is missing. */
  const SUG_HALF = "The last sending was not finished", SUG_BEFORE = "A sending before this one was not finished", sugHalf = (half, open) => (open ? `Its files ${half === "are" ? "are" : "may be"} on your suggestion already, but its title and text ${half === "are" ? "could not be" : "were not"} changed.` : `Its files ${half === "are" ? "are" : "may be"} on your public copy already, but the playbook has not been told.`);
  /** What the search found, and the foot: drawn anew while the user types, so nothing else of the view moves. */
  function sugNote() {
    const box = $("suggest-finds"); if (!box || !sug.r) return; const s = sug, r = s.r, finds = sugFinds(), stop = r.stop && r.stop.code, lost = !!s.words.lost, why = s.words.why, quiet = sugBusy();
    const gone = sugGone(), keys = finds.filter(sugIsKey), rest = finds.filter((f) => !sugIsKey(f)), { n, files } = sugCount(rest), list = (l) => outFinds(l, { unfolded: s.unfolded, go: sugGo, line: sugLine });
    const places = (also) => [n && (n === 1 ? `One ${also ? "other " : ""}place may be private` : `${n} ${also ? "other " : ""}places may be private`), files && `${n ? (files === 1 ? "one file" : `${files} files`) : files === 1 ? "One file" : `${files} files`} cannot be read as text`].filter(Boolean).join(", and ");
    const keyBox = () => nBox("art-bad", nEl("b", "", `This cannot be sent: there ${keys.length > 1 ? "are keys" : "is a key"} in it`), nEl("p", "", "Whoever reads a key can use it, so APAD never sends one. Take it out first; everything stays on this computer until then."), keys.some((f) => /^----/.test(f.value)) ? nEl("p", "", "The line that begins a private key counts as one, also in an example or a sentence. Write it without its dashes there.") : null, list(keys));
    const restBox = () => nBox("", nEl("b", "", places(keys.length)), nEl("p", "", `Everyone could read ${n + files === 1 ? "it. Press it to look at it" : "them. Press one to look at it"}.${files ? " APAD searched what it could read, and cannot know what else such a file holds or what a picture shows." : ""}`), list(rest));
    // what nobody searched is said in every state before the sending; "nothing found" only of what was
    const not = ["too-much", "too-many"].includes(stop) ? [] : r.unsearched, looked = r.stop && r.stop.searched !== undefined ? r.stop.searched : r.files.filter((f) => f.searched === "text" || f.searched === "bytes").length, part = r.unsearched.length ? `${looked} of ${r.files.length} files searched` : "", half = lost || why;
    const yet = $("suggest-not-yet"); if (yet) yet.hidden = quiet || s.sending || !!r.stop || keys.length > 0; // where a box says it
    if (changed("sugFinds", { finds, lost, why: !!why, quiet, gone, of: finds.some((f) => f.places.some((p) => p.in !== "file")) && s.words.of, own: sugGen })) keepFocus(box, () => {
      if (gone) return box.replaceChildren(); let found = [];
      if (!finds.length) found = part ? (looked ? [nEl("p", "out-note", `${part}, nothing found.`)] : []) : [half ? nEl("p", "out-note", "Nothing was found in the files.") : nEl("p", "out-note", "Nothing found. A search can miss something, so read what is sent. Searched for keys, passwords, addresses, folders, names and your private words.")];
      else if (quiet) { const d = nEl("details", "out-fold", nKey(nEl("summary", "", nEl("span", "", [keys.length && (keys.length > 1 ? "There are keys in it" : "There is a key in it"), (n || files) && places(keys.length)].filter(Boolean).join(". "))), "out:fold"), list(finds)); d.open = s.unfolded.has("fold"); d.ontoggle = () => { if (d.isConnected) s.unfolded[d.open ? "add" : "delete"]("fold"); }; found = [d]; }
      else found = [keys.length ? keyBox() : null, rest.length ? restBox() : null];
      box.replaceChildren(...[...found, finds.length && part ? nEl("p", "out-note", `${part}.`) : null, lost ? nEl("p", "out-note", "The title and the text could not be searched just now. They are searched again before they are sent.") : why ? nEl("p", "out-note", "The title and the text were not searched.") : null,
        not.length ? nEl("p", "out-note out-eyes", "Too large or too many to be searched: ", ...sugThese(not, "files")) : null].filter(Boolean));
    });
    sugFoot();
  }
  /** What stands below: one sentence and the buttons, the leading one last. `asks`: it is the question, with its own two buttons alone. */
  function sugNow() {
    const s = sug, r = s.r, close = ["Close", sugClose], fix = ["Fix in a session", sugFix, true];
    if (s.sent) return { say: "", btns: [close] }; if (!r) return { say: "", btns: s.err ? [close, ["Try again", () => sugLoad(), true]] : [close] };
    if (s.sending) return { say: "Closing this does not stop the sending.", btns: [close] };
    const finds = sugSettled() ? [] : sugFinds(), { n, files } = sugCount(finds), code = r.stop && r.stop.code, keys = finds.filter(sugIsKey), inFiles = (l) => l.some((f) => f.places.some((p) => p.in === "file"));
    if (code === "none") return { say: "", btns: [close] };
    if (r.stop && r.stop.sync) return { say: "", btns: [close, code === "unsaved" ? ["Save in a session", sugFix, true] : fix] }; // the box says why
    // what stands in the user's own title and text no session can change: the button leads there
    const here = (l) => ["Show the place", () => sugGo(l.flatMap((f) => f.places).find((p) => p.in !== "file")), true], mine = " Your title and text you change here yourself.";
    if (keys.length) return inFiles(keys) ? { say: `A session, the Playbook sync, takes ${keys.length > 1 ? "the keys" : "the key"} out with you.${mine}`, btns: [close, fix] } : { say: "The key is in your title or text: take it out there.", btns: [close, here(keys)] };
    if (code === "no-sign-in") return { say: "", btns: [close, ["Sign in to GitHub…", () => { sugClose(); void goGitHub(); }, true]] };
    if (code === "no-answer") return { say: "", btns: [close, ["Try again", () => sugLoad(), true]] }; if (r.stop) return { say: "", btns: [close] };
    if (r.right === "yes") return { say: "This computer may change the shared playbook itself: the Playbook sync sends these changes there.", btns: [close] };
    const why = s.words.why, titled = sugTitled(), missing = () => { s.noTitle = true; sugFoot(); sugTitleWhy(); }, lead = inFiles(finds) ? fix : here(finds);
    // the question: "Go back" covers the places of the buttons before it, so that a second press there sends nothing; "Send as it is" stands where none was
    if (s.asking && n + files) { const what = [n && (n === 1 ? "the marked place" : `the ${n} marked places`), files && (files === 1 ? "a file that cannot be read as text" : `${files} files that cannot be read as text`)].filter(Boolean).join(" and ");
      return { asks: true, say: `${s.more ? "More was found since. " : ""}Send it with ${what}? ${SUG_PUBLIC}`, btns: [["Send as it is", sugSend], ["Go back", () => { s.asking = s.more = false; sugFoot(); $("suggest").querySelector('.out-foot .out-send')?.focus(); }, true]] }; }
    // it may be there already: a look comes before another try
    const look = s.failed && s.failed.look; if (look) return { say: why || "", btns: [close, ["Try again", why ? null : !titled ? missing : n + files ? sugAsk : sugSend], ["Look on GitHub", () => window.open(look, "_blank", "noopener,noreferrer"), true]] };
    if (n + files) return { say: why || (inFiles(finds) ? `A session, the Playbook sync, takes them out with you.${mine}` : "You change your title and text here yourself."), btns: [close, [s.failed ? "Try again" : "Send…", why ? null : !titled ? missing : sugAsk], lead] };
    const send = s.failed ? "Try again" : r.open ? "Send the update" : "Send"; if (why) return { say: why, btns: [close, [send, null, true]] }; if (!titled) return { say: s.noTitle ? "" : "A title is still missing.", btns: [close, [send, missing, true]] };
    return { say: s.failed && s.failed.where ? "" : SUG_PUBLIC, btns: [close, [send, sugSend, true]] };
  }
  /** The one question, for exactly the finds that stand there: what was typed last is searched first. */
  async function sugAsk() {
    const s = sug; if (s.looks) return; s.looks = true; await sugCheck(); s.looks = false; if (s !== sug || s.sending || s.at) return;
    if (!s.words.why && s.words.of === sugOf() && sugFinds().length && !sugFinds().some(sugIsKey)) { s.asking = true; s.asked = sugMarks(); } sugNote(); if (s.asking) sugBack();
  }
  const sugBack = () => $("suggest").querySelector('.out-foot [data-k="sug:Go back"]')?.focus();
  function sugFoot() {
    const foot = $("suggest").querySelector(".out-foot"), s = sug; if (!foot || s.at) return; const { say, btns, asks } = sugNow();
    // the buttons changed under a finger that just pressed: for a moment none of them does anything
    const mode = s.sending ? "sending" : s.asking ? "asking" : ""; if (mode && mode !== s.was) { clearTimeout(s.hold); s.hold = setTimeout(() => { s.hold = 0; if (sug === s) for (const b of $("suggest").querySelectorAll("[data-held]")) { delete b.dataset.held; b.removeAttribute("aria-disabled"); } }, 700); } s.was = mode;
    foot._go = btns.map((b) => b[1]); const now = JSON.stringify([say, !!asks, btns.map(([t, go, main]) => [t, !!go, !!main])]); if (foot._now === now) return; foot._now = now;
    const p = foot.querySelector("p"); p.id = "suggest-foot"; if (p.textContent !== say) p.textContent = say; foot.classList.toggle("out-three", btns.length === 3); foot.classList.toggle("out-ask", !!asks);
    const had = foot.contains(document.activeElement), made = btns.map(([t, go, main], i) => { const b = nBtn(t, { k: `sug:${t}`, main, cls: btns.length === 3 && i === 1 ? "out-send" : "" }, () => { if (!s.hold) foot._go[i](); }); b.disabled = !go; if (s.hold) { b.dataset.held = ""; b.setAttribute("aria-disabled", "true"); } if (asks) b.setAttribute("aria-describedby", p.id); return b; });
    keepFocus(foot, () => foot.replaceChildren(p, ...made));
    if (had && !foot.contains(document.activeElement)) foot.querySelector("button")?.focus({ preventScroll: true });
  }
  /** The view of all that is sent. `from`: the file whose view was closed */
  function sugList(from = "") {
    const s = sug, r = s.r; s.at = null; shownAs.sugFinds = ""; const h = nEl("h2", "", s.sent ? (s.sent.updated ? "Suggestion updated" : "Suggestion sent") : "Suggest your changes to the playbook"); h.id = "suggest-title"; h.tabIndex = -1; $("suggest").setAttribute("aria-labelledby", h.id);
    const foot = nEl("div", "out-foot", nEl("p", "")); foot.firstChild.setAttribute("role", "status"); const top = nEl("div", "out-top", h), view = nEl("div", "out-view"), none = !!r && !s.sending && !s.sent && r.stop && r.stop.code === "none"; $("suggest").classList.toggle("out-short", !r || none);
    const lead = (...kids) => view.append(nEl("p", "out-lead", ...kids)), note = (cls, title, ...kids) => { const box = nBox(cls, nEl("b", "", title), nEl("p", "", ...kids)); view.append(box); return box; };
    if (!r && !s.err) view.append(nEl("p", "out-lead out-busy", "Looking at everything that would be sent…")); else if (!r) note("art-bad", "This could not be shown", `Looking at it sends nothing. ${s.err.replace(/^APAD could not do that: (.*?)\.? Try again; if it keeps happening.*$/, "What went wrong: $1.").replace(/\.?$/, ".")} Press Try again. If it happens again, restart APAD (APAD menu), then open this once more.`);
    else if (none) lead("There is nothing to suggest: everything in your playbook is already in the shared one. New lessons can be suggested here.");
    // an unfinished sending is said whatever else there is to say: as the box, or below it
    const half = r && r.half && !s.sent && !s.sending && !(s.failed && s.failed.where) ? sugHalf(r.half, r.open) : "", halfNote = (finish) => { const box = note("art-bad suggest-half", SUG_HALF, `${half}${finish} `, sugWhere()); box.append(...[sugAway(r.half === "are")].filter(Boolean)); };
    if (half && none) halfNote("");
    if (r && !none) {
      const yet = nEl("span", "", r.half ? "" : "Nothing is sent yet."); yet.id = "suggest-not-yet";
      const files = plural(r.files.length, "file"), who = r.who, toFiles = nBtn(files, { k: "sug:files", cls: "out-link" }, () => { $("suggest-files").scrollIntoView({ block: "start" }); view.querySelector(".out-files button")?.focus({ preventScroll: true }); });
      if (s.sent) { lead("The playbook's maintainers can see it now and decide whether to take it. Your changes go on working here either way."); lead(sugLink("Open it on GitHub", s.sent.url), " to read an answer, or to withdraw it."); }
      else lead(nEl("b", "", "The title, the text and ", toFiles, " are published on GitHub, where anyone can read them"), who ? `, under your account name ${who.name}.` : ", under the name of your GitHub account.", " The playbook's maintainers then decide whether to take it. ", yet);
      if (!s.sent) {
        // one box at the top: what is going on or went wrong; else what was found has its place there
        const stop = r.stop && r.stop.code !== "no-sign-in" ? r.stop : null;
        if (s.waits) note("notes-good out-sending out-busy", "It is being sent", "Another page of APAD began this, or this one before it was loaded again. Wait here: this page says how it ended.");
        else if (s.sending) note("notes-good out-sending out-busy", "Sending…", "Making the copy in your account can take a minute.");
        else if (s.failed) { const box = note("art-bad suggest-failed", s.failed.title, ...s.failed.say); box.append(...s.failed.more.filter(Boolean)); } else if (s.said) note("", "Look at it again", ...s.said);
        else if (stop && stop.code === "unsaved") { const names = (r.unsaved || []).map(outSays); note("", `${plural(r.dirty, "change")} ${r.dirty === 1 ? "is" : "are"} not saved yet`, `${names.length ? `${nNames(names.slice(0, 10), names.length)} ${names.length === 1 ? "has" : "have"} newer changes that are not in this list. ` : "Newer changes are not in this list. "}They have to be saved before anything can be sent.`); }
        else if (stop && stop.code === "too-many") note("", "Too many files for one suggestion", `There are ${stop.count} files in it, and at most ${stop.most} can go at once. A session takes some of them out with you, to be sent later.`);
        else if (stop && stop.code === "too-much") note("", "Too large to be sent", ...sugNames(r.left), `${r.left.length === 1 ? "is" : "are"} too large to be shown here as a whole, and APAD sends nothing that you cannot read first. A session makes ${r.left.length === 1 ? "it" : "them"} smaller or takes ${r.left.length === 1 ? "it" : "them"} out with you.`);
        else if (stop && stop.code === "elsewhere") { const box = note("", "This cannot be sent yet", `${stop.why} A session shows you that setting and asks before it changes it.`); if (stop.detail) box.append(sugDetail(stop.detail)); }
        else if (stop) note(stop.code === "no-answer" ? "art-bad" : "", "This cannot be sent yet", stop.code === "no-answer" ? `${stop.why.replace(/\.?$/, ".")} Press Try again in a moment.` : stop.why);
        else if (r.stop) note("", "Sending needs a sign-in to GitHub", "What you write here stays while you sign in, and signing in sends none of it.");
        else if (half) halfNote(r.open ? " Sending it again finishes it." : " Send finishes it.");
        if (half && (s.failed || s.said || r.stop)) view.append(...[nEl("p", "out-note", `${s.failed ? SUG_BEFORE : SUG_HALF}. ${half}`), sugAway(r.half === "are")].filter(Boolean));
        const box = nEl("div", ""); box.id = "suggest-finds"; view.append(box);
        if (r.open && !half && !s.sending && !(s.failed && s.failed.where)) view.append(nEl("p", "out-note", r.openAt ? `This replaces the suggestion you sent on ${sugDay(r.openAt)}. ` : "This replaces the suggestion that is open. ", sugLink("The earlier one", r.open), " stays readable on GitHub."));
      }
      view.append(nEl("h3", "", s.sent ? "What was sent: title and text" : "Your words"));
      if (s.sent) view.append(nEl("p", "out-said out-title", ...outText(s.title.trim())), nEl("p", "out-said", ...outText(s.body.trimEnd())));
      else for (const [id, k, text, tag, hint] of [["suggest-title-in", "title", "Title", "input", "For example: Rules for testing on phones"], ["suggest-body", "body", "What it changes and why", "textarea", "What is new, and what it is good for. Write for people who do not know you or your projects."]]) {
        const l = nEl("label", "", text), e = document.createElement(tag); l.htmlFor = e.id = id; if (tag === "input") { e.type = "text"; e.autocomplete = "off"; } e.value = s[k]; e.placeholder = hint; e.readOnly = s.sending; e.disabled = !!r.stop && r.stop.code === "elsewhere"; e.oninput = () => { s[k] = e.value; sugTyped(); }; view.append(l, e);
        if (tag === "input") { const w = nEl("p", "out-missing"); w.id = "suggest-title-why"; w.setAttribute("role", "status"); e.setAttribute("aria-describedby", w.id); view.append(w); }
        const u = nEl("p", "out-hidden"); u.id = `suggest-${k}-unseen`; u.setAttribute("role", "status"); view.append(u);
      }
      const facts = nEl("dl", "out-facts"), fact = (k, v, more) => facts.append(nEl("dt", "", k), nEl("dd", "", v, more ? nEl("small", "", more) : null)), web = (u) => u.replace(/^https:\/\//, ""), there = s.sent || (r.copy && r.copy.there);
      if (who) fact("Your name", who.name, "The name of your GitHub account. Its page may show more about you."); else fact("Your name", "The name of your GitHub account. Its page may show more about you."); if (who) fact("Address", who.address, "GitHub makes it so that your own e-mail address is not shown."); else fact("Address", "One that GitHub makes for your account, so that your own is not shown.");
      fact("Time", s.sent ? `${new Date(s.sent.at).toLocaleString(undefined, { timeZone: "UTC", dateStyle: "long", timeStyle: "short" })}` : "The moment it is sent", "In world time (UTC), so it does not show where you are.");
      fact("Goes to", r.to ? sugLink(web(r.to.url), r.to.url) : "Not known", "The page of the playbook's maintainers."); const whole = "public copy of the whole playbook with these changes. GitHub needs it to pass them on."; if (!r.copy) fact("Copy in your account", `A ${whole}`); else fact("Copy in your account", there ? sugLink(web(r.copy.url), r.copy.url) : web(r.copy.url), `${there ? "A" : "Made when it is sent: a"} ${whole}`);
      view.append(nEl("h3", "", "What else is public"), facts, nEl("p", "out-all", nEl("b", "", s.sent ? "Nothing else was sent." : "Nothing else is sent."), " No conversation, no file of your projects, no earlier version of these changes."));
      if (s.sent && s.sent.others) view.append(nEl("h3", "", "The files"), nEl("p", "dim", "They are not the ones this page showed. ", sugLink("See them on GitHub", `${s.sent.url}/files`), "."));
      else { const list = sugFiles(), head = nEl("h3", "", files); head.id = "suggest-files"; if (from && list.findIndex((f) => f.path === from) > 9) s.unfolded.add("files");
      view.append(head, nEl("p", "dim", `Press a file to read all of it, with every line that is added or taken out.${sugGone() ? "" : " APAD cannot know what else is private to you: open whatever you are unsure about."}`), outFiles(list, sugInFiles(), { seen: s.seen, marks: !sugGone(), unfolded: s.unfolded, go: (path) => sugFile(path) })); }
    }
    sugShow(top, view, foot); if (r && !none && !s.sent) sugUnseen(); sugNote(); sugFoot(); if (s.noTitle) sugTitleWhy();
    const row = from && [...view.querySelectorAll(".out-files button")].find((b) => b.dataset.k === `file:${from}`); if (row) { row.focus({ preventScroll: true }); row.scrollIntoView({ block: "center" }); } else h.focus({ preventScroll: true });
  }
  function sugFile(path, place) {
    const s = sug; s.at = { path }; s.seen.add(path); $("suggest").classList.remove("out-short");
    const gone = sugGone(), finds = sugInFiles(), f = s.r.files.find((x) => x.path === path), asks = f.why === "too-many" || s.r.left.includes(path) || finds.some((x) => x.places.some((p) => p.in === "file" && p.path === path));
    const v = outFile(sugFiles(), path, finds, { at: place, marks: !gone, back: () => sugList(path), backText: s.sent ? "Everything that was sent" : "Everything that is sent", next: (p) => sugFile(p), picture: sugPicture, fix: !gone && asks ? sugFix : null });
    sugShow(...v.parts); $("suggest").setAttribute("aria-labelledby", "out-name"); v.shown();
  }
  /** A file without text: the picture as it is sent; any other one can be saved and looked at, but not where a key was found in it (`key`). One with a key in its name is not asked for: the page does not know its name. */
  async function sugPicture(box, f, key) {
    const say = (...kids) => box.replaceChildren(nEl("p", "out-plain", ...kids)); if (sug.r.left.includes(f.path)) return say("This file is too large to be shown whole, so nothing is sent while it is among the changes. A session makes it smaller or takes it out with you.");
    if (f.why === "too-many") return say("There are too many files, so this one was not looked at, and nothing is sent.");
    if (f.kind === "removed") return say("This is no plain text. It is public already, and it is taken out.");
    if (f.keyInName) return say(f.kind === "changed" ? "The name of this file holds a key, so the file is not shown here. The name is public already: make a new key where it came from." : "The name of this file holds a key, so the file is not shown here, and nothing is sent until it has another name. A session renames it with you.");
    const image = { png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp", avif: "avif", bmp: "bmp", ico: "x-icon" }[f.path.split(".").at(-1).toLowerCase()] || (f.picture && "png"), what = f.searched === "public" ? "What is in this file is public already and stays the same." : f.picture ? (sugGone() ? "" : "APAD cannot see what a picture shows: look for anything private in it yourself.") : `This is no plain text (UTF-8), and no picture that APAD knows, so APAD cannot say all that is in it.${sugGone() ? "" : " If you do not know either, a session leaves the file out with you."}`; if (what) say(what); else box.replaceChildren();
    if (key && !image) return;
    let b; try { const a = await fetch(`/api/playbook/suggest/file?${new URLSearchParams({ tree: sug.r.tree, path: f.path })}`, { headers: { authorization: `Bearer ${token}` } }); if (!a.ok) throw new Error((await a.json()).error); b = await a.blob(); } catch (e) { say(what, ` It could not be read just now. ${e instanceof TypeError ? NOT_ANSWERING : e.message}`); return; }
    const save = () => { const u = URL.createObjectURL(b), a = covExcept("never on the page: it only starts the saving", document.createElement("a")); a.href = u; a.download = f.path.split("/").at(-1); a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); };
    const keep = key ? nEl("span", "") : nEl("div", "out-plain", nBtn("Save it to look at it", { k: "out:save" }, save)); if (!image) { box.append(keep); return; }
    const rd = new FileReader(); rd.onload = () => { const img = nEl("img", "out-picture"); img.alt = `The picture ${outSays(f.path)}, as it is sent`; img.onerror = () => img.replaceWith(keep); img.src = rd.result; box.append(img);
      // a large picture is shown to fit; its details can be read at its full size
      img.onload = () => { if (img.naturalWidth <= img.clientWidth + 1) return; const size = nBtn("Full size", { k: "out:size" }, () => { const full = img.classList.toggle("full"); size.textContent = full ? "Fit to width" : "Full size"; }); img.before(nEl("div", "out-plain", size)); }; }; rd.readAsDataURL(new Blob([b], { type: `image/${image}` }));
  }
  /** words that only whoever set the computer up needs */
  const sugDetail = (t) => nEl("details", "out-away", nKey(nEl("summary", "", "Details"), "out:detail"), nEl("p", "", t));
  const sugOne = () => (sug.r.openAt ? `your suggestion of ${sugDay(sug.r.openAt)}` : "your open suggestion");
  /** Where the user sees what is public. */
  function sugWhere() { const r = sug.r, all = r.open ? sugLink(sugOne(), r.open) : r.to && sugLink("the suggestions", `${r.to.url}/pulls`), copy = r.copy && sugLink("your copy", r.copy.url); return all ? nEl("span", "out-step", "See ", all, copy ? " and " : "", copy || "", " on GitHub.") : null; }
  /** How the copy goes away, folded: first what that does to a suggestion. `sure`: the copy is there */
  function sugAway(sure) {
    const r = sug.r; return r.copy ? nEl("details", "out-away", nKey(nEl("summary", "", "If you do not want the copy there"), "out:away"), nEl("p", "", `${r.open ? `Deleting the copy can also close ${sugOne()}, and it cannot be changed any more then.` : "Deleting the copy can also close a suggestion that was opened from it."} What was sent can stay readable on GitHub all the same. ${sure ? "To delete it" : "If the copy is there, to delete it"}: open it, choose Settings, and at the very bottom Delete this repository.`)) : null;
  }
  async function sugSend() {
    const s = sug; if (s.sending) return; const asked = s.asking ? s.asked : s.yes, failed = s.failed; s.yes = asked; s.sending = true; s.failed = null; s.said = null; s.asking = s.more = false; sugList();
    // what was typed last is searched before it is sent; the server searches it again. The yes holds only for the finds the question showed: others are asked about
    await sugCheck(); const over = () => { s.sending = false; }, again = () => { s.asking = true; s.asked = sugMarks(); s.more = asked.length > 0; }, open1 = () => { sugList(); if (s.asking) sugBack(); };
    if (s.words.why || sugFinds().some(sugIsKey) || sugMarks().some((m) => !asked.includes(m))) { over(); s.failed = failed; if (!s.words.why && !sugFinds().some(sugIsKey)) again(); if (!s.at) open1(); return; }
    let r = null, e = null; try { r = await api("/api/playbook/suggest", { method: "POST", body: JSON.stringify({ title: s.title, body: s.body, seen: s.r.seen, asked }) }); } catch (x) { e = x; }
    over(); if (e && e.message === "unauthorized") { sugList(); return; } if (e && e.body && e.body.sending) { if (sug === s) void sugWait(e.body.sending); return; } const b = (e && e.body) || {}, code = b.code, why = b.why || (e && e.message), open = $("suggest").open;
    if (!r && s === sug) sugLeft(b); if (r) { sugKeep(null); sugDone(r); return; }
    if (code === "ask" || code === "key") { const mine = (f) => f.places[0].in === "file"; s.r.finds = b.finds.filter(mine); s.r.asks = b.asks || []; s.words = { of: sugOf(), finds: b.finds.filter((f) => !mine(f)), asks: [], why: "" }; if (code === "ask") again(); if (!open) pbSay(why); if (!s.at) open1(); return; }
    if (!code || SUG_ENDS.includes(code)) return sugFail(code, why, b.detail);
    if (open) void sugLoad(code === "changed" ? why : ""); else { sug = null; pbSay(why); } // something else is so than was shown: all of it is shown anew
  }
  // back out of a file is the step before closing, also by the Escape key or a phone's own Back
  { const step = (e) => { if (sug && sug.at) { e.preventDefault(); sugList(sug.at.path); } }; $("suggest").addEventListener("cancel", step); $("suggest").addEventListener("keydown", (e) => { if (e.key === "Escape") step(e); }); } // the key by itself: a browser heeds a refused "cancel" only after a press on the page
  async function openRepoint(adopt) {
    repointAdopt = adopt === true;
    $("repoint-why").hidden = false; $("repoint-why").textContent = repointAdopt ? "These files use the rules of another APAD folder (that works as it is). Switching makes them use this folder's rules instead." : "These files look for the rules in an old place.";
    $("repoint-go").textContent = repointAdopt ? "Switch these files" : "Update these files";
    $("repoint-target").textContent = pb.target || "";
    const ul = $("repoint-list"); ul.replaceChildren(); $("repoint-msg").textContent = "checking…";
    $("repoint-go").disabled = true;
    $("repoint").showModal();
    try {
      const r = await api("/api/playbook/repoint", { method: "POST", body: JSON.stringify({ dryRun: true, adopt: repointAdopt }) });
      renderRepoint(r);
      const n = r.files.filter((f) => f.status !== "skipped").length;
      $("repoint-msg").textContent = n ? `${n} file${n > 1 ? "s" : ""} will change.` : r.files.length ? "Nothing here that APAD can change by itself; the list says what to do." : `Every project file names the right place.${(r.global.stale || []).length ? "" : " Nothing to do."}`;
      $("repoint-go").disabled = !n; $("repoint-go").hidden = !n; $("repoint-note").hidden = !n; $("repoint-why").hidden = !n && !r.files.length; $("repoint-list").hidden = !$("repoint-list").children.length;
    } catch (e) { $("repoint-msg").textContent = e.message; }
  }
  // one renderer for preview and result: each file with its outcome + reason (QC-04)
  function renderRepoint(r) {
    const ul = $("repoint-list"); ul.replaceChildren();
    const word = { "would-change": "will change", changed: "changed", skipped: "skipped" };
    for (const f of r.files) { const l = li(f.status); l.textContent = `${word[f.status] || f.status}: ${f.project}/${f.file}${f.reason ? " — " + f.reason : ""} · ${f.changes.map((c) => `L${c.line} ${c.from} → ${c.to}`).join("; ")}`; ul.append(l); }
    for (const c of r.commits || []) { const l = li("changed"); l.textContent = `committed: ${c.project} ${c.commit} (only these files)`; ul.append(l); }
    for (const [l, says] of [[r.global.stale, "name an old place too. Fix it on the page Rules puts that right."], [repointAdopt ? r.global.other || [] : [], "use the rules of that APAD folder too. That works, and APAD leaves them as they are."]]) if (l.length) { const e = li("manual"); e.textContent = `Your own Claude instructions ${says}`; ul.append(e); }
  }
  $("repoint-go").onclick = async () => {
    $("repoint-go").disabled = true;
    try {
      const r = await api("/api/playbook/repoint", { method: "POST", body: JSON.stringify({ dryRun: false, adopt: repointAdopt }) });
      renderRepoint(r);
      $("repoint-msg").textContent = `Done: ${r.files.filter((f) => f.status === "changed").length} file(s) changed${r.commits.length ? `; recorded in the history of ${[...new Set(r.commits.map((c) => c.project))].join(", ")}` : ""}${r.files.some((f) => f.status === "skipped") ? `; ${r.files.filter((f) => f.status === "skipped").length} skipped (reasons above)` : ""}.`;
    } catch (e) { $("repoint-msg").textContent = e.message; }
  };
  $("repoint-cancel").onclick = () => $("repoint").close();
  const openSpecial = (path, more) => async () => {
    try { fit.fit(); const r = await api(path, { method: "POST", body: JSON.stringify({ cols: term.cols, rows: term.rows, ...more }) }); if (more && more.finds) sugOver = r.session.id; attach(r.session);
      if (r.told) { actionTopnote("This Playbook sync was open already. APAD hands it the marked places with your next message: ask it to take them out.", []); actionNote.of = r.session.id; actionNote.after = r.session.turn.at; topnote(actionNote.html, actionNoteButtons()); } else if (r.say) findsNote(r.session, r.say); }
    catch (e) { if (e.message === "unauthorized") return; if (e.body && /^task:/.test(e.body.fix || "")) { if (await ask(`${e.message} Update Claude Code?`, "Update Claude Code…")) confirmTask(e.body.fix.slice(5)); } else alert(e.message); }
  };
  /** the session that is told what is not saved, shared or finished in the playbook, and solves it with the person */
  const openPbSync = (finds) => { if ($("menu").open) $("menu").close(); return openSpecial("/api/playbook/sync", finds === true ? { finds: true } : null)(); }; // `finds`: it is told of what may be private in a suggestion too
  // D76: the page Rules says the state in plain words; sessions only on a button press
  const PB_WORDS = { clean: "Up to date: every lesson is saved and shared.", uncommitted: "Has new lessons that are not saved yet.",
    unpushed: "Has saved lessons that are not shared yet (not on GitHub).", behind: "A newer version exists; APAD brings it in by itself when nothing of yours is in the way.",
    "no-git": "Read-only: this copy of the playbook came without its history, so its lessons can be read and followed, but new ones cannot be saved or shared from here. To change that, update APAD (APAD menu → Update), or copy a whole APAD folder that has the full playbook.", missing: "The playbook folder is missing. APAD menu → Check APAD shows how to get it back." };
  // one name per state, the same in the menu's list and on the page; one primary action that matches the text
  const PB_TAG = { "no-git": "read-only", clean: "up to date", uncommitted: "unsaved changes", unpushed: "not shared yet", behind: "newer exists", missing: "missing" };
  // the menu's line says what matters to everyone (the projects' rules); the playbook's own
  // upkeep (unsaved, not shared, lessons waiting) is for its maintainers, on the page Rules under its fold (D124)
  function renderPbTag() {
    // counted is only what waits for the person; what goes on by itself, and what they took back, is not
    const st = pb.state ? pb.state.state : pb.scanning ? "…" : "?", due = rulesNeed(), need = due.length, all = [...rulesBy.values()], n = (f) => all.filter(f).length, yours = n((e) => rulesCat(e) === "unsaved" || e.cause === "identity"), later = n((e) => rulesCat(e) === "waiting"), undone = n((e) => rulesCat(e) === "undone"), held = yours || later || undone;
    const rules = !rulesLoaded ? "checking…" : !all.length ? "for every project" : need ? `${plural(need, "project")} need${need === 1 ? "s" : ""} a look` : yours ? `${plural(yours, "project")} wait${yours === 1 ? "s" : ""} for you` : later ? `${plural(later, "project")} to update later` : undone ? `undone by you in ${plural(undone, "project")}` : "up to date in all projects", text = st === "missing" || st === "no-git" ? PB_TAG[st] : rules;
    const old = !need && st !== "missing" && ((pb.stale || []).length || (pb.global || []).length); // an old address in a project's files: its notice stands on top of the page
    $("nav-playbook").textContent = old ? "an old address to repair" : st === "no-git" ? rules : text; $("nav-playbook").className = st === "missing" ? "notes-bad" : rulesLoaded && need || old ? "notes-warn" : ""; // the page changes files: only the playbook's lessons are read-only
  }
  function renderPbPage() {
    const st = pb.state ? pb.state.state : pb.scanning ? "…" : "?", n = (pb.changed || []).length;
    const left = !!pb.sync && (st === "clean" || st === "behind"), only = st === "unpushed" && pb.push && pb.push.right === "no", lead = !!pb.sync && !only; // left: a step begun or work set aside, which the counts do not show · only: from this computer it goes out as a suggestion, whose button stands below
    const wrong = lead ? PB_WRONG[left ? "left" : st] : null, words = wrong ? "" : PB_WORDS[st] || (st === "…" || st === "?" ? "Checking…" : `State: ${st}.`);
    const canCollect = st !== "no-git" && st !== "missing", own = st === "uncommitted" || st === "unpushed" || left; // its own work comes first
    const held = n && pb.held ? " APAD collects them after you update or choose Later." : ""; // D144
    const many = `${n} project${n > 1 ? "s have" : " has"} new lessons`;
    $("pbm-state").textContent = !canCollect ? words
      : n && st === "clean" && !left ? (held ? `${many}.${held} The button below collects them now.` : `${many} to collect (button below). Everything else is saved in the playbook and shared with your other projects.`)
      : n && own ? `${words} ${many} to collect as well.${held}`.trim() : n ? `${words} ${many} to collect.${held}` : words;
    $("pbm-state").className = "m-state " + (st === "clean" && !n && !left ? "h-sum-ok" : st === "missing" ? "h-sum-bad" : own && words ? "h-sum-warn" : ""); // lessons to collect are no problem
    const half = pb.push && pb.push.right === "no" && pb.push.half && pb.state.ahead; $("pbm-maint-left").textContent = half ? " · the last sending was not finished" : left ? " · work not finished" : st === "uncommitted" ? " · new lessons are not saved" : st === "unpushed" ? " · lessons are not shared" : ""; // seen without opening the fold
    $("pbm-state").hidden = !$("pbm-state").textContent; $("pbm-sync").hidden = !canCollect || !!wrong;
    keepFocus($("pbm-problem"), () => $("pbm-problem").replaceChildren(...(pbNo ? [pbBlock("The newer playbook did not come in", `${pbNo.why}${wrong ? ` ${wrong[2]}` : ""}`, openPbSync)] : wrong ? [pbBlock(wrong[0], `${wrong[1]}${st === "unpushed" && pb.state.behind ? " A newer playbook is there too; the two are put together first." : ""}`, openPbSync)] : [])));
    renderPbTag();
    $("pbm-hint").textContent = canCollect && !wrong ? "Both open a session you can watch." : "It opens a session you can watch.";
    $("pbm-sync").textContent = n ? `Collect ${n} project${n > 1 ? "s'" : "'s"} new lessons` : "Collect new lessons now";
    $("pbm-bump").hidden = !info.devFolder;
    renderPbRules();
  }
  $("pbm-open").onclick = () => { $("menu").close(); openSpecial("/api/playbook/session")(); };
  document.querySelector('#menu .m-go[data-page="playbook"]').addEventListener("click", () => loadRules());
  $("pbm-sync").onclick = () => openPbSync();
  $("pbm-repoint").onclick = () => openRepoint(false);
  async function brainPreview(p) {
    $("launch-append-wrap").hidden = true; $("launch-append").checked = false; $("launch-block").textContent = "";
    try {
      const r = await api("/api/projects/brain/preview", { method: "POST", body: JSON.stringify({ path: p.path }) });
      if (r.hasClaudeMd && r.block) { $("launch-block").textContent = r.block; $("launch-append-wrap").hidden = false; }
    } catch {}
  }
  $("launch-addbrain").onclick = async () => {
    const p = launchProject;
    $("launch-brain-msg").textContent = "setting it up…";
    try {
      const r = await api("/api/projects/brain", { method: "POST", body: JSON.stringify({ path: p.path, git: $("launch-git").checked, appendClaudeMd: $("launch-append").checked }) });
      $("launch-brain-text").textContent = "Set up: sessions in this project now keep its status and lessons."; // QC-07: the dialog no longer claims there is none
      $("launch-append-wrap").hidden = true; $("launch-git-wrap").hidden = true;
      $("launch-brain-msg").textContent = r.output.split("\n").join(" · ");
      $("launch-addbrain").hidden = true;
    } catch (e) { $("launch-brain-msg").textContent = e.message; }
  };

  // ---- APAD menu (R10, D76): one page per user goal (Health, Update, This computer, Copy, Playbook, Settings, Sign-in);
  // a list on the left (a phone: the list, then the page with Back); developer and rare things under "Advanced" ----
  let tasks = [], pendingTask = null, menuPage = "health";
  function menuGo(page) {
    menuPage = page || "health"; yesBad = ""; for (const e of document.querySelectorAll("#secrets-first .err")) e.remove();
    if (menuPage === "playbook") { $("pbm-check-msg").textContent = ""; if (undoSeen) undoSaid = null; } // the answers of an earlier Check all now or Undo
    for (const sec of document.querySelectorAll("#menu .m-page")) sec.hidden = sec.dataset.page !== menuPage;
    for (const b of document.querySelectorAll("#menu .m-go")) { const on = b.dataset.page === menuPage; b.classList.toggle("on", on); if (on) { b.setAttribute("aria-current", "page"); b.scrollIntoView({ block: "nearest" }); } else b.removeAttribute("aria-current"); }
    $("menu").classList.add("m-paged"); // a phone shows the page (Back returns to the list)
    const b = document.querySelector(`#menu .m-go[data-page="${menuPage}"] .m-n`); $("menu-where").textContent = b ? b.textContent : "";
    const pg = document.querySelector(`#menu .m-page[data-page="${menuPage}"]`); if (pg) pg.scrollTop = 0;
    const pages = document.querySelector("#menu .m-pages"); if (pages) pages.scrollTop = 0;
    if (menuPage === "playbook") { insUi.err = null; if (pbNo) { pbNo = null; setPlaybook(pb); } drawPbNotices(); renderPbPage(); }
    if (menuPage !== "signin") goesBack = false;
    if (menuPage === "artifacts") loadArtifacts();
    if (menuPage === "update") loadNews();
    if (menuPage === "safety") { safeDrawn = ""; renderSafety(); }
    if (menuPage === "notes") { nReset(); loadNotes(); }
    if (menuPage === "reports") { repCardOff = repCardAsked = repNewOpen = false; repPv = null; repNote = null; repKeep.clear(); $("rep-rest").open = false; repFormOpen(false); rqAt = null; rqDraw(); loadReports(); }
  }
  for (const b of document.querySelectorAll("#menu .m-go")) b.onclick = () => menuGo(b.dataset.page);
  $("menu-back").onclick = () => { $("menu").classList.remove("m-paged"); $("menu-where").textContent = ""; const b = document.querySelector(`#menu .m-go[data-page="${menuPage}"]`); if (b) b.focus(); };
  async function openMenu(page) {
    if (restarting) return; // the note says it: nothing in there can be asked now
    if (!$("menu").open) $("menu").showModal();
    $("gitid").hidden = true; $("upd-text").hidden = true; $("upd-go").hidden = true; $("upd-stash").hidden = true; $("upd-session").hidden = true; drawUpd();
    menuGo(page || MENU_REST); if (!page) $("menu").classList.remove("m-paged"); // More: a phone starts at the list
    if (fixUi("health", null).err) { fixFresh("health", null); healthAt = 0; }
    if (Date.now() - healthAt > 60000) loadHealth(); loadIntegration(); loadSecrets(); loadSettings(); loadPersonal(); copyUi(); loadPlaces(); if (page !== "notes") loadNotes(true); if (!info.devFolder) loadUpdateCore(); $("upd-adv").hidden = !!info.devFolder;
    await loadTasks();
  }
  async function loadTasks() { try { tasks = (await api("/api/tasks")).tasks; } catch {} }
  // a short, plain message for a dialog — a proper focused modal, never the browser's own box
  // The question is its title: the sentence that ends at the first "?" (what is said before it stands first below), or up to a line's end where the question holds a name (which may have a sign of its own)
  function ask(text, yes = "OK", danger = false, neutral = false) {
    return new Promise((done) => {
      const at = text.includes("\n") ? text.indexOf("\n") : text.indexOf("?") + 1 || text.length, from = text.includes("\n") ? 0 : text.lastIndexOf(". ", at) + 1, rest = `${text.slice(0, from)}${text.slice(at)}`.trim();
      const d = $("ask"); $("ask-title").textContent = text.slice(from, at).trim(); $("ask-text").textContent = rest; $("ask-text").hidden = !rest; $("ask-yes").textContent = yes; $("ask-yes").className = neutral ? "" : danger ? "danger" : "primary";
      const end = (v) => { d.onclose = null; if (d.open) d.close(); done(v); };
      $("ask-yes").onclick = () => end(true); $("ask-no").onclick = () => end(false); d.onclose = () => end(false);
      d.showModal(); (danger ? $("ask-no") : $("ask-yes")).focus();
    });
  }
  // D60: what a copy of the whole folder would carry (counts only)
  let personalParts = {};
  async function loadPersonal() { try { const r = await api("/api/personal"); $("personal-statement").textContent = r.text; personalParts = r.parts || {}; } catch (e) { $("personal-statement").textContent = ""; } copyUi(); }
  // ---- D82 folder chooser: a browser cannot browse this computer's folders, but APAD runs on it and can list them ----
  let browseDone = null, browseAt = null;
  async function browseTo(path, drives) {
    const ul = $("browse-list"); $("browse-msg").textContent = "";
    let r; try { r = await api("/api/browse?" + (drives ? "drives=1&path=" : "path=" + encodeURIComponent(path || ""))); } catch (e) { $("browse-msg").textContent = e.message; return false; }
    browseAt = r; ul.replaceChildren();
    // where you are: the folder names from the top down (the full path is the tooltip)
    const parts = r.path ? r.path.split(/[\\/]+/).filter(Boolean) : [];
    $("browse-where").textContent = r.path ? "In: " + (parts.length > 3 ? "… › " : "") + parts.slice(-3).join(" › ") : "This computer"; $("browse-where").title = r.path || "";
    const row = (label, cls, go) => { const l = document.createElement("li"), b = document.createElement("button"); b.type = "button"; b.className = "b-row " + cls; b.textContent = label; b.onclick = go; l.append(b); ul.append(l); };
    if (r.parent !== null && r.parent !== undefined) row("Up one folder", "b-up", () => browseTo(r.parent, r.parent === ""));
    if (r.path && r.home && r.path !== r.home) row("My home folder", "b-up", () => browseTo(r.home));
    for (const d of r.dirs) row(d.name, "b-dir", () => browseTo(d.path));
    if (!r.dirs.length) { const l = document.createElement("li"); l.className = "empty"; l.textContent = "no folders in here"; ul.append(l); }
    if (r.more) $("browse-msg").textContent = `${r.more} more folders are not listed; type the folder's name into the field instead.`;
    $("browse-ok").disabled = !r.path; ul.scrollTop = 0; return true;
  }
  function browseFolder(start) { return new Promise((res) => { browseDone = res; const d = $("browse"); if (!d.open) d.showModal(); browseNear(start || ""); }); }
  /** opens at `path`; where that is not there (any more), at the nearest folder above it that is */
  async function browseNear(path) {
    browseAt = null; $("browse-list").replaceChildren(); $("browse-where").textContent = ""; $("browse-ok").disabled = true;
    for (let at = path; ; ) {
      if (await browseTo(at)) { if (at !== path) $("browse-msg").textContent = "That folder cannot be opened. This is the nearest one that can."; return; }
      const up = at.replace(/[\\/]+$/, "").replace(/[^\\/]+$/, ""); if (!up || up === at || !$("browse").open) { if (at) await browseTo(""); return; } at = up;
    }
  }
  $("browse-cancel").onclick = () => { $("browse").close(); };
  $("browse").addEventListener("close", () => { if (browseDone) { const f = browseDone; browseDone = null; f(null); } });
  $("browse-ok").onclick = () => { const f = browseDone, r = browseAt; browseDone = null; $("browse").close(); if (f) f(r && r.path ? r : null); };
  // a Browse… button beside a folder field: data-browse = the field; data-browse-add = a folder name added to the choice; a
  // field of several lines gets the choice as one more line
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-browse]"); if (!b) return;
    const inp = $(b.dataset.browse); if (!inp) return;
    const cur = inp.tagName === "TEXTAREA" ? "" : inp.value.trim();
    const r = await browseFolder(/^([A-Za-z]:[\\/]|\/)/.test(cur) ? cur : ""); if (!r) return;
    const sep = r.sep || "/", chosen = b.dataset.browseAdd ? r.path.replace(/[\\/]+$/, "") + sep + b.dataset.browseAdd : r.path;
    if (inp.tagName === "TEXTAREA") inp.value = (inp.value.trim() ? inp.value.replace(/\s+$/, "") + "\n" : "") + chosen; else inp.value = chosen;
    inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true })); inp.focus();
  });

  // ---- Settings (non-secret keys) ----
  // [key, label (at most five words), one line of help, kind, rare]. A switch or a choice is saved as it is changed; a text
  // has its Save. A switch's kind is what it writes when it is not at its default: "yes", "auto", or "no" (on by default)
  const SETTING_UI = [
    ["root", "Project folders", "APAD lists every folder in these as a project. One per line.", "multi"], ["new_projects_root", "Where new projects go", "Blank: the first project folder.", "multi"],
    ["done_sound", "Sound when a session waits", "Also when it has finished. Tap the page once, so that the browser allows sound.", "no"],
    ["remote_control", "Remote Control for new sessions", "Use them in the Claude app and at claude.ai/code too, on your other devices.", "no"],
    ["playbook_sync", "Collect new lessons by itself", "What sessions learn goes into the playbook. Off: only when you start it.", "auto"],
    ["port", "Port", "The number in this page's address.", "text", 1], ["bind", "Who can open this page", "The address APAD answers on.", [["", "This computer"], ["127.0.0.1", "This computer (127.0.0.1)"], ["::1", "This computer (::1)"]], 1],
    ["command", "Claude Code command", "What starts Claude Code.", "text", 1], ["config_dir", "Claude sign-in folder", "Where Claude Code keeps its sign-in. Blank: the usual place.", "text", 1],
    ["user", "GitHub user name", "Only if it is not the one you signed in with.", "text", 1],
    ["scrollback_bytes", "Screen history per session", "In bytes.", "text", 1], ["playbook_sync_min_hours", "Hours between collecting lessons", "When it goes by itself, at most this often.", "text", 1],
    ["update_prereleases", "Offer early versions", "They were checked on Linux, not yet on Windows.", "yes", 1],
    ["penpot_url", "Address of your Penpot", "For mockups, with a Penpot token in Sign-in & secrets. Blank: design.penpot.app.", "text", 1],
    ["device_name", "This computer's name", "In Remote Control's list of sessions. Blank: its own name.", "text", 1],
    ["project_git_check", "Look for newer code", "When a session starts, on the project's git server. It only reads.", "no", 1],
    ["parallel_check", "Warn about other sessions", "When somebody else works on the same project, here or elsewhere.", "no", 1],
  ];
  /** A row: a switch stands before its label, everything else under it. `save(value)` answers with the word that says so, or throws. */
  function setRow(id, label, help, kind, value, save) {
    const row = document.createElement("div"), lab = document.createElement("label"), ok = document.createElement("span"), small = document.createElement("small"), sw = typeof kind === "string" && kind !== "text" && kind !== "multi";
    row.className = "set-row" + (sw ? " set-sw" : ""); lab.htmlFor = id; lab.textContent = label; small.textContent = help; small.id = `${id}-help`; ok.className = "set-ok"; ok.setAttribute("role", "status");
    const inp = document.createElement(sw || kind === "text" ? "input" : kind === "multi" ? "textarea" : "select"); inp.id = id; inp.setAttribute("aria-describedby", small.id);
    if (sw) { inp.type = "checkbox"; inp.checked = value; } else if (kind === "text") inp.type = "text"; else if (kind !== "multi") for (const [v, t] of kind) inp.append(new Option(t, v));
    if (!sw) inp.value = value; if (kind === "multi") inp.rows = Math.min(10, Math.max(1, value.split("\n").reduce((n, v) => n + Math.ceil((v.length + 1) / (innerWidth < 720 ? 34 : 70)), 0)));
    let was = sw ? value : inp.value;
    const go = async () => {
      const now = sw ? inp.checked : inp.value;
      try { ok.textContent = await save(now); ok.className = /^Off/.test(ok.textContent) ? "set-ok off" : "set-ok"; was = now; }
      catch (e) { if (e.message === "unauthorized") return; ok.textContent = `Not saved: ${e.message}`; ok.className = "set-ok err"; if (sw) inp.checked = was; else if (Array.isArray(kind)) inp.value = was; }
    };
    const field = document.createElement("div"); field.className = "set-field"; field.append(inp);
    if (kind === "text" || kind === "multi") field.append(btn("fix", "Save", "Save: " + label, go)); else inp.onchange = go;
    row.append(...(sw ? [inp, lab, ok, small] : [lab, ok, small, field])); return row;
  }
  /** D131: a setting of this browser, not of APAD: its permission is the browser's */
  function tellRow() {
    const BLOCKED = "The browser blocks them. Allow them with the icon beside the address, then switch this on again.";
    const row = setRow("set-tellme", "Notification when a session waits", "While you are elsewhere. For this browser only; it asks once.", "yes", tell.on(), async (want) => {
      const is = await tell.set(want); if (want && !is) throw new Error(tell.blocked() ? BLOCKED : "the browser did not allow it."); return "✓ Saved"; });
    if (tell.blocked()) row.querySelector(".set-ok").textContent = BLOCKED; return row;
  }
  let settingsTouched = 0; // the rows of an earlier opening stand until the answer is there: who is at work in one of them keeps it
  for (const ev of ["input", "change"]) $("settings-form").addEventListener(ev, () => { settingsTouched++; }, true);
  async function loadSettings() {
    const box = $("settings-form"), at = settingsTouched;
    let r; try { r = await api("/api/settings"); if (box.children.length && at !== settingsTouched) return; } catch (e) { $("settings-msg").textContent = e.message; return; }
    const more = document.createElement("details"); more.className = "set-more"; more.open = !!box.querySelector("details[open]"); more.innerHTML = "<summary>More settings</summary>"; box.replaceChildren();
    for (const [k, label, help, kind, rare] of SETTING_UI) {
      const vals = r.values[k] || [], last = vals[vals.length - 1] || "", sw = ["yes", "no", "auto"].includes(kind);
      const row = setRow("set-" + k, label, help, kind, sw ? (kind === "no" ? last !== "no" : last === kind) : kind === "multi" ? vals.join("\n") : last, async (v) => {
        // a default is written as nothing
        const values = sw ? (v === (kind !== "no") ? [kind] : []) : kind === "multi" ? v.split("\n").map((x) => x.trim()).filter(Boolean) : [v.trim()].filter(Boolean);
        const s = await api("/api/settings", { method: "POST", body: JSON.stringify({ key: k, values }) });
        return `✓ Saved${s.restartNeeded ? ". Restart APAD to use it" : ""}${s.warnings && s.warnings.length ? `. ${s.warnings.map(plainDetail).join("; ")}` : ""}`;
      });
      const inp = row.querySelector("input, select, textarea");
      if (!vals.length && (kind === "text" || kind === "multi")) inp.placeholder = k === "root" ? (r.effective.roots || []).join(", ") + " (default)" : k === "port" ? `${r.effective.port} (default)` : k === "command" ? "claude (default)" : "";
      if (k === "root" || k === "new_projects_root" || k === "config_dir") { const bb = btn("fix browse-btn", "Browse…", "Choose a folder on this computer", () => {}); bb.dataset.browse = inp.id; inp.after(bb); }
      (rare ? more : box).append(row);
      if (k === "done_sound" && tell.can) box.append(tellRow());
    }
    box.append(more);
  }
  $("settings-reset").onclick = async () => {
    if (!(await ask("Reset all settings to their defaults? A dated backup of your current settings is kept, and your sign-in and keys stay.", "Reset settings", true))) return;
    try { const r = await api("/api/settings/reset", { method: "POST" }); $("settings-msg").textContent = `Settings reset to defaults${r.backup ? ` (backup: ${r.backup})` : ""}.`; loadSettings(); }
    catch (e) { $("settings-msg").textContent = e.message; }
  };
  $("menu-link").onclick = async () => {
    try { const r = await api("/api/login-link"); await navigator.clipboard.writeText(r.url).then(() => { $("link-msg").textContent = "Login link copied: paste it into another browser on this computer. It holds the password for this page, so do not share it."; }, () => { $("link-msg").textContent = `Login link (it holds the password for this page, so do not share it): ${r.url}`; }); }
    catch (e) { $("link-msg").textContent = e.message; }
  };
  async function loadLog() { try { const r = await api("/api/log"); $("log-text").textContent = r.text; $("log-box").hidden = false; $("log-text").scrollTop = 1e9; } catch (e) { $("link-msg").textContent = e.message; } }
  $("menu-log").onclick = loadLog; $("log-refresh").onclick = loadLog;
  $("log-copy").onclick = () => navigator.clipboard.writeText($("log-text").textContent).catch(() => {});
  $("upd-session").onclick = async () => { try { fit.fit(); const r = await api("/api/apad-session", { method: "POST", body: JSON.stringify({ cols: term.cols, rows: term.rows }) }); $("menu").close(); attach(r.session); } catch (e) { alert(e.message); } };
  // ---- Sign-in & secrets (write-only) ----
  const SECRET_LABEL = { github_token: "GitHub", oauth_token: "Portable sign-in token", api_key: "Claude API key", penpot_token: "Penpot token", access_token: "Password for this page" };
  const SECRET_WHY = { oauth_token: "Signs in to your Claude plan on any computer a copy of this APAD folder runs on. To make one, use Create a portable sign-in token… below.", api_key: "Only if you pay Claude per use instead of a plan (billed for each request).",
    github_token: "One sign-in for private copies of your projects, private notes, copies of published pages, and private GitHub projects you add.",
    github_other: "A GitHub token instead, for example where a browser cannot sign in. APAD then uses it for everything. Notes and copies of published pages are kept in your private GitHub repository apad-private-notes, which APAD creates, private, the first time. A fine-grained token needs \"Contents: Read and write\", and \"Administration: Read and write\" to create repositories; a classic token needs \"repo\".",
    penpot_token: "Every mockup made in your projects then appears in your Penpot by itself, and the next session learns what you change there. The mockups, with their texts and pictures, are sent to design.penpot.app, or to your own Penpot (Settings → More settings). The token opens your whole Penpot account to APAD; a separate account limits that. In Penpot: Your account → Access tokens.", access_token: "Your own password to open APAD in a browser; without it APAD makes one. Restart APAD after a change." };
  const SECRET_NAME = { ...SECRET_LABEL, github_token: "GitHub token" }; // in a sentence
  const SECRET_GONE = { oauth_token: "This APAD then signs in the way this computer does; a copy on another computer has to sign in there.", api_key: "Sessions then use your Claude plan again.",
    github_token: "APAD then uses the plain sign-in to GitHub, if there is one. Without it, private projects cannot be downloaded, private notes do not sync, and copies stay on this computer.",
    penpot_token: "Mockups then stay on this computer; what is in your Penpot stays there.", access_token: "APAD makes its own password again (after a restart); double-click APAD to open the page." };
  const openKeys = () => { $("secrets-more").open = true; openMenu("signin"); }; // for a key other than GitHub's
  async function loadSecrets() {
    const first = $("secrets-first"), rest = $("secrets-rest");
    try {
      const r = await api("/api/secrets"); first.replaceChildren(); rest.replaceChildren(); // emptied only now: two loads at once draw one list
      for (const k of Object.keys(SECRET_LABEL)) {
        const l = li("secret"); l.dataset.key = k;
        const st = document.createElement("span"); st.className = "s-label";
        st.innerHTML = `<b>${esc(SECRET_LABEL[k])}</b>: ${r[k].set ? (r[k].last4 ? `set (…${esc(r[k].last4)})` : "set") : "not set"}<br><small>${esc(SECRET_WHY[k])}</small>`;
        const inp = document.createElement("input"); inp.type = "password"; inp.autocomplete = "off"; inp.placeholder = k === "access_token" ? (r[k].set ? "type a new password…" : "type a password…") : r[k].set ? "replace…" : "paste…"; inp.id = "secret-" + k;
        const field = [inp, btn("fix", "Save", "Save " + SECRET_NAME[k], () => saveSecret(k, inp.value))];
        if (r[k].set) field.push(btn("fix", "Remove", "Remove " + SECRET_NAME[k], async () => { if (await ask(`Remove the ${SECRET_NAME[k]}? ${SECRET_GONE[k]}`, "Remove it", true)) saveSecret(k, null); }));
        if (k !== "github_token") l.append(st, ...field);
        else { // one sign-in first; a token of one's own is the other way
          const other = document.createElement("details"), why = document.createElement("small"), row = document.createElement("div"); other.className = "s-other"; other.open = !info.ghCli && !tasks.some((t) => t.id === "install-gh");
          other.innerHTML = `<summary>Other ways${r[k].set ? ": a token is saved" : ""}</summary>`; why.textContent = SECRET_WHY.github_other; row.className = "row"; row.append(...field); other.append(why, row);
          st.querySelector("b").nextSibling.textContent = r.github_from ? `: signed in${r.github_from === "settings" ? ` with a token${r[k].last4 ? ` (…${r[k].last4})` : ""}` : ""}` : r.github_waits ? (r.github_waits.now ? `: signed in as ${r.github_waits.now}, not used` : ": not known whose the sign-in is") : ": not signed in";
          const c = accountChoice(), as = c && c.back ? `Sign in as ${c.back}` : c ? "Sign in with another account" : r.github_from ? "Sign in again…" : "Sign in to GitHub…"; // back to the first account: signed in as that one, everything goes on by itself
          if (c) {
            const d = choiceEl(c, (why) => { yesBad = why; loadSecrets(); }), row = d.querySelector(".row"), yes = row.querySelector("button"), sign = btn("banner-act", esc(as), "Opens the sign-in to GitHub", () => goGitHub(c.back)); (goesBack ? yes : sign).classList.add("quiet"); if (r.github_from) st.querySelector("b").nextSibling.textContent += ` as ${c.now}`;
            row.replaceChildren(...(goesBack ? [sign, yes] : [yes, sign]), ...(r.github_from === "settings" ? [btn("banner-act quiet", USE_SIGN_IN, "Removes the saved token; APAD then uses your sign-in to GitHub", () => useSignIn())] : [])); d.classList.add("art-note"); l.append(st, d, other);
          }
          else l.append(st, r.github_from === "settings" ? btn("fix", USE_SIGN_IN, "Removes the saved token; APAD then uses your sign-in to GitHub", () => useSignIn()) : btn(r.github_from ? "fix" : "fix primary", as, "Opens the sign-in to GitHub", goGitHub), other);
        }
        if (k === "github_token" && yesBad) l.append(yesErr());
        (k === "github_token" ? first : rest).append(l);
      }
      // folded, unless one of them is what the user has to put right
      const inside = [...rest.children].map((l) => ({ oauth_token: "Claude", api_key: "Claude", penpot_token: "Penpot" }[l.dataset.key] || SECRET_LABEL[l.dataset.key].replace(/^P/, "p"))), si = ((info.claude || {}).signIn || {}).state;
      $("secrets-more").querySelector("summary").textContent = `Other keys: ${[...new Set(inside)].join(", ")}`; // so that who looks for one of them finds it
      if (r.penpot_refused || ((r.oauth_token.set || r.api_key.set) && (si === "expired" || si === "none"))) $("secrets-more").open = true;
    } catch (e) { $("secrets-msg").textContent = e.message; }
  }
  async function saveSecret(key, value) {
    if (value !== null && !String(value).trim()) return;
    try {
      const r = await api("/api/secrets", { method: "POST", body: JSON.stringify({ key, value }) });
      $("secrets-msg").textContent = `${SECRET_NAME[key]} ${r.set ? "saved" : "removed"}.${r.restartNeeded ? " Restart APAD to use it." : key !== "penpot_token" ? " New sessions use it." : r.set ? " APAD now puts the mockups of your projects there." : ""}`;
      loadSecrets(); loadHealth();
    } catch (e) { if (e.message !== "unauthorized") { $("secrets-msg").textContent = e.message; if (info.devFolder) { $("daily-box").hidden = false; menuGo("computer"); $("daily-box").scrollIntoView({ block: "nearest" }); } } }
  }
  // ---- Artifacts: the copies of what Claude published (kept in the private repository) — the list in the APAD menu and
  // the rendered view. The page runs in a sandboxed frame from /v/<key>/ (an opaque origin: no portal storage, no token,
  // its calls to the portal refused); a link `#artifact=<commit>:<folder>` opens it after the usual login (the commit
  // `latest`: the copy's newest version, the link given while the copy was still being sent) ----
  const ART_COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/, ART_FOLDER = /^(artifacts|docs)\/[a-z0-9-]{1,50}--[0-9a-f]{8,32}$/;
  // today: the time; this year: day and time; else the day with its year
  const artWhen = (iso) => { const d = new Date(iso); if (isNaN(d)) return "date unknown"; const n = new Date();
    if (d.toDateString() === n.toDateString()) return `today ${clock(d)}`;
    return d.getFullYear() === n.getFullYear() ? clock(d, { month: "short", day: "numeric" }) : d.toLocaleDateString(undefined, { dateStyle: "medium" }); };
  const artName = (folder) => String(folder).replace(/^.*\/|--[0-9a-f]+$/g, "").replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) || "Published page";
  // from the list: the server's link (the version GitHub has); from a link that names a commit (sent when the link was
  // given): the GitHub file of that very commit
  const artGithub = (a, fromMenu) => { const g = a.github; if (!g) return ""; const m = /^(https:\/\/github\.com\/[^/]+\/[^/]+)\/blob\/[0-9a-f]+\/(.+)$/.exec(g); return !fromMenu && m && ART_COMMIT.test(a.commit || "") ? `${m[1]}/blob/${a.commit}/${m[2]}` : g; };
  // a failed call in plain words: no answer at all (APAD stopped, the network dropped) or the server's own sentence
  const artWhy = (e) => (e instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(e.message) ? NO_ANSWER : e.message), NO_ANSWER = "APAD is not answering.";
  /** why a page of the menu shows nothing: an APAD that does not answer is said first, as everywhere */
  const notLoaded = (what, e) => { const why = artWhy(e), l = [`${what} could not be loaded.`, why]; return (why === NO_ANSWER ? l.reverse() : l).join(" "); };
  let artFromMenu = false, artGen = 0, artPending = null, artListGen = 0;
  async function loadArtifacts() {
    const ul = $("art-list"), msg = $("art-msg"), wait = li("empty"), gen = ++artListGen; // only the newest load fills the list
    msg.textContent = yesBad; msg.className = yesBad ? "err" : "dim"; wait.textContent = "loading…"; ul.replaceChildren(wait); $("art-err").hidden = true;
    let r;
    try { r = await api("/api/artifacts"); } catch (e) {
      if (gen !== artListGen) return; ul.replaceChildren();
      if (e.message !== "unauthorized") { $("art-err-text").textContent = notLoaded("The list", e); $("art-err").hidden = false; }
      return;
    }
    if (gen !== artListGen) return;
    const list = r.artifacts, off = r.on === false, pick = off ? null : accountChoice(["pages"]), send = !off && !pick && r.github !== false;
    $("art-lead").textContent = send ? "When an APAD session publishes a page on claude.ai, APAD keeps a copy in your private GitHub repository (only you and the people you add can open it). Open one to see it here."
      : "When an APAD session publishes a page on claude.ai, APAD keeps a copy on this computer. Open one to see it here.";
    $("art-nosend").hidden = send || off || !!pick; $("art-off").hidden = !off || !!info.safe; if (info.safe) $("art-lead").textContent += " APAD runs in safe mode, because your settings have errors: until you put them right, nothing is sent to GitHub.";
    $("art-hold").hidden = !pick; $("art-hold").replaceChildren(...(pick ? [choiceEl(pick, (why) => { yesBad = why; loadArtifacts(); })] : []));
    $("art-unsent").hidden = !send || !list.some((a) => !a.sent);
    ul.replaceChildren();
    if (!list.length) { const l = li("empty"); l.textContent = "No copies yet. When an APAD session publishes a page on claude.ai, its copy shows up here."; ul.append(l); return; }
    for (const a of list) {
      const l = li("art"), b = document.createElement("button"); b.type = "button"; b.className = "art-row";
      const v = a.versions == null ? "versions unknown" : `${a.versions} ${a.versions === 1 ? "version" : "versions"}`;
      // a copy GitHub lacks gets a badge (with a sign-in: sent later; without: kept here, said once above the list)
      const there = pick && a.github ? (/^https:\/\/github\.com\/([^/]+)\//.exec(a.github) || [])[1] || "" : ""; // the first account has it too
      const badge = there ? `<span class="art-badge local">${a.sent ? "Also in" : "An older version is in"} ${esc(there)}</span>` : a.sent ? "" : !send && a.github ? `<span class="art-badge local">Newest version on this computer only</span>` : !send ? `<span class="art-badge local">On this computer only</span>` : a.github ? `<span class="art-badge">Newest version not on GitHub yet</span>` : `<span class="art-badge">Not on GitHub yet</span>`;
      b.innerHTML = `<span class="art-t">${esc(a.title || artName(a.folder))}</span><small>${a.kind === "doc" ? "Doc · " : ""}${v} · ${esc(artWhen(a.updated))}</small>${a.kept === false ? `<span class="art-badge">The copy is gone</span>` : badge}`;
      b.setAttribute("aria-label", `Open ${a.title || artName(a.folder)}${a.kept === false ? " (the copy is gone)" : there ? ` (${a.sent ? "also" : "an older version"} in ${there})` : a.sent ? "" : !send ? " (on this computer only)" : " (not on GitHub yet)"}`);
      b.onclick = () => openArtifact(a, true);
      l.append(b); ul.append(l);
    }
  }
  $("art-retry").onclick = () => loadArtifacts();
  $("art-signin").onclick = goGitHub;
  $("art-on").onclick = async () => { if (await safeLater(["pages"], (why) => { $("art-msg").textContent = why; $("art-msg").className = "err"; })) loadArtifacts(); };

  // ---- Private notes (D101): the notes of each project, the same on all the user's devices. The server builds one state
  // object (GET /api/notes, and `notes` messages); this page draws it and keeps only what is open. Project, note and
  // device names come from other computers: they are only ever set as text, never as HTML. Each redraw puts the focus
  // back on the control that had it (`data-k`) ----
  let nLast = null; // what the menu's line was told while the page itself is not loaded
  let notes = null, nSeq = 0, nLost = false; // nLost: the page could not be loaded, so nothing of an earlier state is shown
  // open: which project's row is unfolded · list, devices: whether those parts are unfolded · left: lines of files not sent, that the user unfolded or folded (true, false)
  // calm: { k: the project whose Fix it found nothing left to solve, sent: when it was last sent before that }
  // every, remembers: what was just chosen, until the server answers
  // err: { k, text, calm } beside the control it came from (`calm`: nothing failed, so no red box) · busy: the control at work · clash: { id, name, free } the name asked for is that other device's, `free` is one no device has
  const N_CLOSED = () => ({ open: null, q: "", err: null, clash: null, name: null, rename: null, list: false, devices: false, left: new Map(), calm: null, every: null, remembers: null });
  const nUi = { ...N_CLOSED(), busy: null };
  const nReset = () => { Object.assign(nUi, N_CLOSED()); $("notes-say").textContent = ""; nDraw(); };
  const nEl = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter((x) => x !== null && x !== undefined && x !== "")); return e; };
  const nKey = (e, k) => { e.dataset.k = k; return e; };
  // o: k = its name for the focus, main = the one first action, post = it calls the server, wait = its words meanwhile, label = more words for a screen reader, ui = the place's own busy and err (none: this page's)
  const nBtn = (text, o, go) => { const b = document.createElement("button"); b.type = "button"; const ui = o.ui || nUi; b.textContent = ui.busy === o.k && o.wait ? o.wait : text; b.className = `${o.main ? "primary" : ""} ${o.cls || ""}`.trim(); b.dataset.k = o.k;
    if (o.label) b.setAttribute("aria-label", o.label);
    if (o.post && ui.busy) b.setAttribute("aria-disabled", "true"); // not `disabled`: that would drop the focus
    b.onclick = () => { if (!(o.post && ui.busy)) go(); };
    return b; };
  const nRow = (...kids) => nEl("div", "row", ...kids);
  const nBox = (cls, ...kids) => nEl("div", `art-note ${cls}`.trim(), ...kids);
  const nErr = (k, ui = nUi) => (ui.err && ui.err.k === k ? (ui.err.calm ? nEl("p", "notes-calm", ui.err.text) : nBox("art-bad notes-problem", nEl("p", "", ui.err.text))) : null);
  const nSay = (t) => { $("notes-say").textContent = t; };
  const nCount = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const nSystem = (s) => ({ linux: "Linux", windows: "Windows", mac: "macOS" }[s] || "another system");
  // devices by their set names: "this machine (Desk)", "Pocket"; two of one name also by their system
  const nMe = () => { const n = notes.me && notes.me.name || notes.suggest; return n ? `this computer (${n})` : "this computer"; };
  const nTwin = (d) => notes.devices.some((x) => x.id !== d.id && x.name.toLowerCase() === d.name.toLowerCase());
  const nDevice = (id) => { const d = notes.devices.find((x) => x.id === id); return !d ? "another device" : nTwin(d) ? `${d.name} (${nSystem(d.system)})` : d.name; };
  // the first names of `count`: "a, b, c and 541 more" ("a; b" where a name has a comma of its own)
  const nNames = (l, count = l.length) => { const more = count - l.length, all = more > 0 ? [...l, `${more} more`] : l, sep = l.some((x) => x.includes(",")) ? "; " : ", "; return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(sep)} and ${all[all.length - 1]}`; };
  // `seen` is a day without a time: read as this place's day, not as midnight in London
  const nDay = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ""); if (!m) return "unknown"; const d = new Date(+m[1], m[2] - 1, +m[3]), n = new Date();
    return d.toDateString() === n.toDateString() ? "today" : d.toLocaleDateString(undefined, d.getFullYear() === n.getFullYear() ? { month: "short", day: "numeric" } : { dateStyle: "medium" }); };
  const N_LEAD = "Private notes are each project's working notes, what sessions remember about it, and the record of its tasks (task titles, which steps ran, how each ended and why): they never go into the project itself, and APAD keeps them the same on your devices through a private GitHub repository.";
  const N_EVERY = [[5, "every 5 minutes"], [15, "every 15 minutes"], [60, "every hour"], [0, "never"]];

  // nav: the menu was opened on another page, only its line is needed (while off, the server then looks at nothing)
  let nNavAsked = 0; // the menu opened twice: only the answer to the newest question says how it is
  async function loadNotes(nav) {
    const seq = nSeq, asked = nav ? ++nNavAsked : 0, late = () => nav && asked !== nNavAsked;
    try {
      const r = await api(nav ? "/api/notes?nav=1" : "/api/notes"); if (nav && menuPage === "notes") return;
      if (seq !== nSeq || late()) return;
      if (nav && !r.on) { nFound(); notes = null; nLast = r; $("nav-notes-go").hidden = !r.available; renderSafety(); nNavWord(); } else nSet(r);
    } catch (e) {
      if (e.message === "unauthorized" || (nav && menuPage === "notes") || seq !== nSeq || late()) return;
      if (e.status === 404) { nFound(); notes = { available: false, projects: [], devices: [] }; return nDraw(); } // an APAD without this page
      $("notes-err-text").textContent = notLoaded("The page", e); $("notes-err").hidden = false; nLost = true; nDraw();
    }
  }
  $("notes-retry").onclick = () => loadNotes();
  /** what the Work page's line follows, of each project */
  const nBehind = () => (notes ? JSON.stringify(notes.projects.map((p) => [p.project, p.group, p.asOf, p.stoppedOn])) : "");
  const nFound = () => { const was = nLost; nLost = false; $("notes-err").hidden = true; return was; };
  function nSet(s) {
    nSeq++;
    if (!s || !Array.isArray(s.projects)) return;
    if (!nFound() && JSON.stringify(s) === JSON.stringify(notes)) return;
    const was = notes; notes = s; nLast = null;
    const t = (s.trouble && s.trouble.text) || s.why, onPage = menuPage === "notes" && $("menu").open;
    if (onPage && t && !(was && ((was.trouble && was.trouble.text) || was.why) === t)) nSay(t);
    if (onPage && was && was.want && s.on && !t) nSay("Private notes are on.");
    if ((was && was.trouble && was.trouble.account) !== (s.trouble && s.trouble.account)) nUi.clash = nUi.name = null; // the question it belonged to is gone
    nDraw();
  }
  // one call at a time; the answer is the new state (or it is read again); a refusal stands beside the control `k`
  async function nPost(path, body, k, then, failed) {
    if (nUi.busy) return;
    nUi.busy = k; nUi.err = null; nDraw();
    let bad = null;
    try { const r = await api(`/api/notes/${path}`, { method: "POST", body: JSON.stringify(body) }); nUi.busy = null; if (Array.isArray(r.projects)) nSet(r); else await loadNotes(); }
    catch (e) { bad = e; nUi.busy = null; }
    if (!bad) return then ? then() : nDraw(k);
    if (bad.message === "unauthorized") { nUi.every = nUi.remembers = null; return nDraw(); }
    nUi.err = { k, text: artWhy(bad) }; nSay(nUi.err.text);
    if (failed) await failed(bad); else nDraw(k);
  }

  const N_NOSIGN = "waiting for your GitHub sign-in", N_CHOOSE = "waiting until you choose the GitHub account", nOther = () => !!(info.githubWaits && info.githubWaits.now), nHeld = () => !!info.safety && info.safety.parts.notes.again !== undefined;
  /** the menu's word while they are not on, and its colour: off, or a yes that waits (D138). What APAD tries again by itself does not need the user */
  const nIdle = (n) => (!n.want ? ["off", ""] : nHeld() ? ["on hold", "notes-warn"] : nOther() ? ["needs a look", "notes-warn"] : n.signin === "none" ? [N_NOSIGN, "notes-warn"] : !n.why ? ["starting", ""] : n.cause === "offline" ? ["waiting for GitHub", "notes-warn"] : n.cause && n.cause !== "git" ? ["needs a look", "notes-bad"] : ["trying again", "notes-warn"]);
  const N_STOPPED = "stopped for now", nHalted = (n = notes) => !!n.trouble && n.trouble.kind !== "offline"; // a trouble that stops everything
  function nNavWord() {
    const n = notes || nLast, s = $("nav-notes"); if (!n || !n.available || nLost) return; const t = n.on && n.trouble;
    const inn = (n.projects || []).filter((p) => p.group === "in"), kept = inn.reduce((k, p) => k + nLeftOut(p), 0), wait = inn.filter((p) => p.state === "waiting").length, stuck = (n.projects || []).filter((p) => p.stuck || nBad(p)).length; // the worst first
    [s.textContent, s.className] = info.safe && (n.on || n.want) ? ["paused in safe mode", "notes-warn"] : !n.on ? nIdle(n) : !t ? (stuck ? [`${nCount(stuck, "project")} not syncing`, "notes-warn"] : kept ? [`${nCount(kept, "file")} not sent`, "notes-warn"] : wait ? [`${nCount(wait, "project")} waiting to sync`, ""] : ["on", ""]) : t.kind === "offline" ? ["waiting for GitHub", ""] : t.kind === "account" ? ["on hold", "notes-warn"] : [N_STOPPED, "notes-bad"];
  }
  function nNav() { renderSafety(); // its switch says when they are stopped
    const s = $("nav-notes");
    if (nLost) { s.textContent = "could not be loaded"; s.className = ""; return; }
    $("nav-notes-go").hidden = !(notes && notes.available); nNavWord();
  }
  /** Draws the page; `focus` = the control to go to, else the focus stays where it was. */
  let nComposing = false; // a word being put together (Japanese, a dead key): a redraw would cut it off, so it waits for its end
  $("notes-body").addEventListener("compositionstart", () => { nComposing = true; });
  $("notes-body").addEventListener("compositionend", () => { nComposing = false; setTimeout(() => nDraw()); });
  function nDraw(focus) {
    nNav();
    if (nComposing && !focus && $("notes-body").contains(document.activeElement)) return;
    nComposing = false;
    const box = $("notes-body"), pages = document.querySelector("#menu .m-pages"), a = document.activeElement, had = box.contains(a), k = focus || (had && a.dataset.k), y = pages.scrollTop;
    const at = had && !focus && typeof a.selectionStart === "number" ? [a.selectionStart, a.selectionEnd] : null;
    const next = (nLost ? [] : !notes ? [nEl("p", "dim", "Loading…")] : !notes.available ? [nEl("p", "dim", "Private notes are not part of this APAD yet.")] : !notes.on ? nOff() : nMain()).filter(Boolean);
    if (nUi.err && nUi.err.k === "want" && !next.some((e) => e.matches(".notes-problem") || e.querySelector(".notes-problem"))) next.splice(1, 0, nErr("want")); // the button is gone, as the account was taken: why the yes was not is still said
    if (info.safe && notes && notes.available) next.splice(1, 0, nEl("p", "art-note", "APAD runs in safe mode, because your settings have errors: until you put them right, no notes are sent or received, and projects may be missing here."));
    const i = next.indexOf(nEveryRow);
    // the "Sync by itself" row stays where it is: taken out and put back, its open list would close under the user's finger
    if (i >= 0 && nEveryRow.parentNode === box) { for (const c of [...box.childNodes]) if (c !== nEveryRow) c.remove(); nEveryRow.before(...next.slice(0, i)); nEveryRow.after(...next.slice(i + 1)); } else box.replaceChildren(...next);
    pages.scrollTop = y;
    if (!k || menuPage !== "notes") return;
    const e = [...box.querySelectorAll("[data-k]")].find((x) => x.dataset.k === k) || box.querySelector("[data-k=top]");
    if (e) { e.focus({ preventScroll: !focus }); if (at && e.setSelectionRange) e.setSelectionRange(at[0], at[1]); if (focus) e.scrollIntoView({ block: "nearest" }); }
  }
  const nTop = (e, k = "top") => { e.tabIndex = -1; return nKey(e, k); }; // a place the focus can be put, not a stop of the Tab key
  const nGoSignin = () => { goesBack = !!accountChoice(["notes"]); loadSecrets(); menuGo("signin"); const b = document.querySelector('#menu .m-go[data-page="signin"]'); (b.getClientRects().length ? b : $("menu-back")).focus(); };
  const nSignin = (k, main) => nBtn("Open Sign-in & secrets", { k, main }, nGoSignin);

  // ---- off, and turning on ----
  function nNameField(k, value, changed, enter) {
    const i = document.createElement("input"); i.type = "text"; i.maxLength = 40; i.value = value; i.id = `notes-${k}`; i.autocomplete = "off"; i.spellcheck = false; nKey(i, k);
    if (nUi.err && nUi.err.k === k) i.setAttribute("aria-invalid", "true");
    i.oninput = () => changed(i.value); i.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); enter(); } };
    const l = nEl("label", "", "Name of this computer"); l.htmlFor = i.id; return nEl("div", "notes-name", l, i);
  }
  // turning on, from the control `k`. It carries the account the page names: signed in as another one meanwhile, the
  // server refuses, and the page shows the new account and asks again
  const N_REPO = "apad-private-notes", nMyName = () => nUi.name ?? ((notes.me && notes.me.name) || notes.suggest || "");
  function nTurnOn(k, account, same) {
    const n = same ? same.name : nMyName().trim(); if (!n) { nUi.err = { k: "name", text: "Give this computer a name." }; nSay(nUi.err.text); return nDraw("name"); }
    nPost("on", { on: true, name: n, account: account || "", ...(same ? { sameAs: same.id } : {}) }, k, () => { nReset(); nSay("Private notes are on."); nDraw("top"); }, async (e) => {
      const other = e.status === 409 && e.body && typeof e.body.account === "string", clash = e.status === 409 && !other ? { id: e.body && e.body.sameAs, name: n } : null;
      if (other || clash) await loadNotes(); // where the notes would go now, or a name that is free
      nUi.clash = clash; if (clash) { clash.free = notes.suggest; nUi.name = notes.suggest || n; nUi.err = { k: "clash", text: artWhy(e) }; }
      nDraw(nUi.clash ? "name" : k);
    });
  }
  const nName = (k, account) => [nErr("clash"), nUi.clash && nUi.clash.free ? nEl("p", "", `This computer will be called ${nUi.clash.free}. You can change that.`) : null, nNameField("name", nMyName(), (v) => { nUi.name = v; }, () => nTurnOn(k, account)), nErr("name")];
  const nSame = (k, account) => (nUi.clash && nUi.clash.id ? nBtn("It is the same computer, set up again", { k: "same", post: true }, () => nTurnOn(k, account, nUi.clash)) : null);
  /** Off: turning on is the one card of "Keep my work safe", for the notes alone (D138); a yes that waits says for what. */
  function nOff() {
    const lead = nTop(nEl("p", "m-lead", N_LEAD));
    if (!notes.want) return [lead, nErr("on"), nRow(nBtn("Turn on private notes…", { k: "on", main: true }, async () => {
      nUi.err = null; await safeLater(["notes"], (why) => { nUi.err = { k: "on", text: why }; }); nDraw("on"); }))];
    const pub = notes.cause === "public", pick = accountChoice(["notes"]);
    if (pick) return [lead, nBox("", ...nChoice(pick, "want", async () => { nUi.err = null; nUi.busy = "want"; nDraw(); await pick.run((why, other) => { if (!other) nUi.err = { k: "want", text: why }; }); nUi.busy = null; nDraw("want"); }))];
    if (notes.signin === "none") return [lead, nBox("", nEl("p", "", "Your yes is kept. Private notes start by themselves once APAD has your GitHub sign-in."), nRow(nBtn("Sign in to GitHub…", { k: "signin", main: true }, () => goGitHub())))];
    if (!notes.why) return [lead, nEl("p", "", "Your yes is kept. APAD is turning private notes on.")];
    return [lead, nBox(nIdle(notes)[1] === "notes-bad" ? "art-bad" : "", nEl("p", "", nEl("b", "", notes.why)), nEl("p", "", pub ? N_HELP.public() : `Your yes is kept, and APAD tries again by itself${notes.next ? ` at about ${clock(notes.next)}` : ""}.`), nErr("want"), nRow(pub ? nGithub("Open the repository on GitHub", "primary") : null, nBtn(pub ? "Check again" : "Try again", { k: "want", main: !pub, post: true, wait: pub ? "Checking…" : "Trying…" }, async () => {
      nUi.err = null; nUi.busy = "want"; nDraw(); let no = false; await safeAnswer("yes", ["notes"], null, () => { no = true; }); nUi.busy = null; nDraw("want");
      if (no) { await safeLater(["notes"], (why) => { nUi.err = { k: "want", text: why }; }); nDraw("want"); } })))]; // not taken, for example as the account is another one now: the card says where the notes would go
  }

  // ---- on: one line that says how it stands, and the projects in a folded list ----
  /** the choice between two accounts, in this page's own controls; `on`: the yes; its words are escaped where they are made */
  const nHtml = (tag, html) => { const e = nEl(tag, ""); e.innerHTML = html; return e; };
  const nChoice = (c, k, on, ...more) => [nEl("p", "", nHtml("b", c.html)), c.goes ? nHtml("p", c.goes) : null, nErr(k), nRow(nBtn(c.yes, { k, main: true, post: true, wait: "One moment…" }, on), nBtn(backTo(c.back).label, { k: "t-signin" }, c.back ? nGoSignin : () => goGitHub()), ...more)].filter(Boolean);
  const N_HELP = {
    offline: () => `Changes wait on ${nMe()} and are sent when GitHub answers again; APAD keeps trying. Check the internet connection if this stays.`,
    public: () => "Nothing is being sent. Notes already in it can be read by anyone until you make it private again. On GitHub, open the repository's Settings, then \"Change visibility\", and choose Private. Then check again here.",
    right: () => "Nothing is being sent; your notes stay where they are. Sign in to GitHub again in Sign-in & secrets; for a saved token, choose Use the sign-in instead there.",
    signin: () => "Nothing is being sent; your notes stay where they are. Sign in to GitHub again in Sign-in & secrets.",
    gone: () => "Nothing is being sent; your notes stay where they are. If you renamed it, give it its old name back on GitHub and check again. If you deleted it, APAD can make a new private one.",
    taken: () => "Nothing is being sent. APAD leaves that repository alone. Rename it on GitHub, then check again.",
    git: () => "Nothing is being sent; your notes stay where they are. Check APAD in the APAD menu says how to put this right.",
  };
  function nTrouble() {
    const t = notes.trouble; if (!t) return null;
    const again = (text, main) => nBtn(text, { k: "again", main, post: true, wait: "Checking…" }, () => nPost("sync", {}, "again", () => { nSay(notes.trouble ? notes.trouble.text : "Syncing goes on."); nDraw(notes.trouble ? "again" : "top"); }));
    if (t.kind === "signin" && nOther()) { const c = accountChoice(["notes"]); return nBox("", ...nChoice(c, "want", async () => { nUi.err = null; nUi.busy = "want"; nDraw(); await c.run((why, other) => { if (!other) nUi.err = { k: "want", text: why }; }); nUi.busy = null; nDraw("want"); })); }
    if (t.kind === "account") {
      const to = t.account, c = { ...safeMoved(["notes"], notes.account || "", to), goes: goesTo(["notes"], to, notes.account || ""), yes: keepIn(["notes"], to) }, on = () => nTurnOn("on-other", to);
      // asked for the other account, and this computer's name is taken there: that question alone, until it is answered or left
      if (nUi.clash) return nBox("", nEl("p", "", nEl("b", "", `To keep private notes in ${to}, this computer needs another name.`)), ...nName("on-other", to).filter(Boolean), ...[nErr("on-other")].filter(Boolean), nRow(nBtn(c.yes, { k: "on-other", main: true, post: true, wait: "One moment…" }, on), nSame("on-other", to), nBtn("Cancel", { k: "clash-no" }, () => { nReset(); nDraw("on-other"); })));
      return nBox("", ...[nErr("again")].filter(Boolean), ...nChoice(c, "on-other", on, again("Check again")));
    }
    const kids = [nEl("p", "", nEl("b", "", t.text)), N_HELP[t.kind] ? nEl("p", "", N_HELP[t.kind](t)) : null, nErr("again")];
    if (t.kind === "offline") kids.push(nRow(again("Try again")));
    else if (t.kind === "right" || t.kind === "signin") kids.push(nRow(nSignin("t-signin", true), again("Check again")));
    else if (t.kind === "gone") { const to = notes.account || ""; kids.push(nErr("make"), nRow(again("Check again", true), nBtn("Make a new private repository", { k: "make", post: true, wait: "Making it…" }, () => nPost("on", { on: true, name: notes.me.name, account: to }, "make", () => nDraw("top"), async (e) => { if (e.body && typeof e.body.account === "string") await loadNotes(); nDraw("make"); })))); }
    else if (t.kind === "git") kids.push(nRow(nBtn("Check APAD", { k: "health", main: true }, () => { menuGo("health"); $("health-recheck").focus(); }), again("Check again")));
    else kids.push(nRow(nGithub("Open the repository on GitHub", "primary"), again("Check again")));
    return nBox(t.kind === "offline" ? "" : "art-bad", ...kids.filter(Boolean));
  }
  function nGithub(text, cls) {
    const url = (notes.repo && notes.repo.url) || (notes.cause === "public" && notes.account ? `https://github.com/${encodeURIComponent(notes.account)}/${N_REPO}` : ""); if (!/^https:\/\//.test(url)) return null; // a yes that waits has no repository of its own yet
    const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = text; a.className = `notes-a ${cls || ""}`.trim(); return nKey(a, "github");
  }
  /** what waits to be sent, and since when; "" = nothing does. `some`: the words for so many projects */
  function nWaits(some = (n) => nCount(n, "project")) {
    const l = notes.projects.filter((p) => p.group === "in" && p.waits && !p.stuck).map((p) => p.waits).sort(); return l.length ? `${some(l.length)} ${l.length === 1 ? "has" : "have"} changes waiting to be sent, ${l.length === 1 ? "" : "the oldest "}since ${artWhen(l[0])}.` : "";
  }
  /** the newest sync that worked: a project's own can be newer than the last one of all */
  const nLastSync = () => [notes.last, ...notes.projects.flatMap((p) => (p.group === "in" ? [p.sent, p.received] : []))].filter(Boolean).sort().at(-1);
  const nIs = (n) => (n === 1 ? "is" : "are");
  /** How the notes stood at the last sync: one line with its time (another device may have sent more since), and a line of its own
   *  for each thing that differs. Those that do not sync open their part of the list. */
  function nStands() {
    const all = notes.projects, inn = all.filter((p) => p.group === "in"), bad = all.filter(nBad).length, stuck = inn.filter((p) => p.stuck).length, sends = inn.filter((p) => p.waits && !p.stuck).length, waits = inn.filter((p) => p.state === "waiting" && !p.waits && !p.stuck).length, same = inn.length - waits - sends - stuck, out = all.length - inn.length - bad, fix = inn.reduce((n, p) => n + nLeftOut(p), 0), other = inn.some((p) => p.left.some((g) => !g.fix));
    if (!all.length) return []; // the box below says it
    const last = nLastSync(), see = (k, text, is, warn) => { const p = all.find(is); return p ? nBtn(text, { k, cls: `notes-out${warn ? " notes-warn" : ""}` }, () => { nUi.list = true; nUi.q = ""; nUi.open = nBad(p) ? null : p.project; nDraw(`row:${p.project}`); }) : null; }; // opens the first project it is about
    const left = [fix ? see("left", `${nCount(fix, "file")} ${nIs(fix)} not sent`, (p) => nLeftOut(p) > 0, true) : null, other ? see("left-other", `Some ${fix ? "other " : ""}files or folders are left out`, (p) => p.left.some((g) => !g.fix)) : null];
    let named = false; const some = (n) => { const t = named ? `${n}` : nCount(n, "project"); named = true; return t; }; // "project" is said once
    return [same ? `${some(same)} in sync${last ? `, ${artWhen(last)}` : ""}` : "", stuck ? see("stuck", `${some(stuck)} ${nIs(stuck)} not syncing for now`, (p) => p.stuck, true) : "", bad ? see("bad", `${some(bad)} ${nIs(bad)} not syncing`, nBad, true) : "", nWaits(some), waits ? see("waits", `${some(waits)} ${nIs(waits)} still waiting to sync`, (p) => p.state === "waiting" && !p.waits && !p.stuck) : "",
      out ? nBtn(`${some(out)} not syncing on this computer`, { k: "out", cls: "notes-out" }, () => { nUi.list = true; nUi.q = ""; nDraw("list-out"); }) : "", ...left].filter(Boolean);
  }
  function nHead() {
    const t = notes.trouble, runs = notes.running || nUi.busy === "sync", lines = nHalted() ? [] : runs ? ["Syncing…"] : t ? [nWaits()].filter(Boolean) : nStands(), last = nLastSync(), said = lines.some((l) => typeof l === "string" && / in sync, /.test(l));
    return nEl("div", "notes-top", nTop(nEl("div", "notes-stands", ...lines.map((l) => nEl("p", "", l)), said ? null : nEl("p", "", nEl("small", "", last ? `Last sync: ${artWhen(last)}` : "Not synced yet")))),
      t || runs ? null : nBtn("Sync now", { k: "sync", cls: "notes-small", post: true }, () => nPost("sync", {}, "sync", () => { nSay(notes.trouble ? notes.trouble.text : notes.running ? "Syncing." : "Synced."); nDraw("sync"); })));
  }
  let nEveryRow = null;
  function nEvery() {
    if (!nEveryRow) {
      const s = document.createElement("select"), l = nEl("label", "", "Sync by itself"); s.id = "notes-every"; nKey(s, "every"); l.htmlFor = s.id;
      for (const [v, t] of N_EVERY) s.add(new Option(t, v));
      s.onchange = () => { if (nUi.busy) { s.value = String(notes.every); return; } nUi.every = Number(s.value); nPost("every", { minutes: nUi.every }, "every", () => { nUi.every = null; nDraw("every"); }, () => { nUi.every = null; nDraw("every"); }); };
      nEveryRow = nEl("div", "notes-every", l, s);
    }
    const s = nEveryRow.lastChild, v = String(nUi.every ?? notes.every); if (s.value !== v) s.value = v;
    return nEveryRow;
  }
  // files not sent: one line per reason; up to three names stand open below it, more are folded. A closed row counts them by kind; only what the user can put right stands out
  const nLeftOut = (p) => p.left.reduce((n, g) => n + (g.fix ? g.count : 0), 0);
  const N_LEFT = { listed: (n) => (n === 1 ? "1 file is left out" : `${n} files are left out`), "memory-out": (n) => `${nCount(n, "file")} of project memory left out`, repository: (n) => `${nCount(n, "folder")} ${nIs(n)} left out`, link: (n) => `${nCount(n, "link")} ${nIs(n)} left out` };
  const nLeftLine = (p) => { const n = nLeftOut(p); return [n ? nEl("span", "notes-warn", `${nCount(n, "file")} ${nIs(n)} not sent`) : null, ...p.left.map((g) => (!g.fix && N_LEFT[g.kind] ? N_LEFT[g.kind](g.count) : null))]; };
  const nLeft = (p, groups) => (groups.length ? nEl("div", "notes-left", ...groups.map((g) => { const k = `left:${p.project}:${g.kind}`; if (!g.names.length) return nEl("p", "notes-line", g.text);
    return nFold(k, g.text, g.fix ? "notes-fix" : "", nUi.left.get(k) ?? g.count <= 3, (open) => { nUi.left.set(k, open); }, nEl("p", "", nNames(g.names, g.count))); })) : null);
  /** Why nothing of a project syncs; git's or the system's own words last */
  const nStuck = (p) => (p.stuck ? { title: `Nothing of ${p.name} syncs now`, text: `${p.stuck.why}${p.stuck.message && p.fix && !sessionOf(p.project, p.fix) ? " If it keeps failing, press Fix it." : ""}`, left: "it still does not sync", ...(p.stuck.message && { detail: `Error: ${p.stuck.message.replace(/^(error|fatal): */i, "")}` }) } : null);
  /** The one reason why files are not sent: the reason as the title, what holds for them as the text. A sentence that has no such two halves gives none */
  const nReason = (g) => { const m = /^(.+?), so (?:(?:it is|they are) not sent; |(?:that was|those were) not copied into these notes\. )(.+)$/s.exec(g.text); return m && { title: m[1], text: m[2].replace(/^./, (c) => c.toUpperCase()) }; };
  const nMore = new Map(); // the fold of a project's block, as the user has it
  /** The block of a project whose notes a press can put right: files that are not sent, all of it, or a notes folder that APAD leaves alone */
  function nProblem(p) {
    if (!p.fix) return [nLeft(p, p.left.filter((g) => g.fix)), ...nFix(p)]; const n = nLeftOut(p), held = p.left.filter((g) => g.fix), other = p.problem || nStuck(p), one = !other && held.length === 1 && nReason(held[0]);
    const say = other || { title: `${nCount(n, "file")} ${nIs(n)} not sent`, ...(one || {}), left: `${nCount(n, "file")} ${nIs(n)} still not sent` }, ui = nMore.get(p.project) || nMore.set(p.project, {}).get(p.project), st = fixState(p.project, p.fix, say.left);
    const files = one ? held[0].names.length > 0 && nEl("p", "prob-files", nNames(held[0].names, held[0].count)) : nLeft(p, held.map((g) => ({ ...g, text: g.text.replace(/, so (it is|they are) not sent; /, "; ") }))); // the title says that
    return [nEl("div", probCls(st), ...probHead(say, files ? [files] : [], ui, st), nEl("div", "prob-act", ...nFix(p, say.left, say.title).filter(Boolean)))];
  }
  /** A button with what it does below it */
  const nAct = (b, text, cls = "") => nEl("div", `notes-act ${cls}`.trim(), b, ...[text].flat().map((t) => (t instanceof Node ? t : nEl("span", "dim", t))));
  const nFixers = () => lastSessions.filter((s) => s.running && s.workTask).map((s) => `${s.id} ${s.path} ${s.workTask} ${s.turn ? s.turn.s : !!s.turns}`).sort().join("\n");
  // ---- "Fix it": the one button for a problem that the server names (server/fixes.ts), in every place that shows one ----
  /** How the session of a problem stands. `left`: what is still so when it has ended */
  const fixSince = (is) => clock(is.turn ? is.turn.at : is.startedAt, new Date(is.turn ? is.turn.at : is.startedAt).toDateString() === new Date().toDateString() ? undefined : DAY);
  function fixStands(is, left) { // t: "works" = nothing for the person to do, "asks" = it waits for them, "over"
    const t = is.turn && is.turn.s; if (t === "ask") return { t: "asks", text: "The session has a question for you." }; if (is.unsaid && !t) return { t: "asks", text: "The session waits for its first message. Open it to copy that." };
    if (t === "work" || (!t && is.turns)) return { t: "works", text: `APAD is working on it, since ${fixSince(is)}.` };
    return { t: "over", text: t ? `${is.turn.what === "error" ? "The session stopped because of an error" : "The session ended"}, and ${left}.` // without `t` and `turns`: an older Claude Code, which never says what it does
      : "A session for this is open already." };
  }
  /** the same for a problem's block, which says it below its title; null = no session */
  const fixState = (project, kind, left) => { const is = kind && sessionOf(project, kind); return is ? fixStands(is, left) : null; };
  const stateEl = (st) => st && nEl("p", `prob-state is-${st.t}`, st.text), probCls = (st) => `${PROB}${st && st.t === "works" ? " prob-works" : ""}`;
  const fixErr = (k, ui) => { if (!ui.err || ui.err.k !== k) return null; const p = nEl("p", ui.err.calm ? "notes-calm" : "prob-err", ui.err.text); if (!ui.err.calm) p.setAttribute("role", "alert"); return p; };
  /** no session can start: the page that says why and removes the cause */
  const toHealth = () => { for (const d of ["rules", "integ", "hud"]) if ($(d).open) $(d).close(); if (work) workShut(); else if ($("launch").open) $("launch").close(); openMenu("health"); };
  /** Its elements: a new session told by the server, the one that is at it already, or, once that has stopped, a new one for what is left.
   *  kind: `fix` of the state · name: the project's, spoken with each button · says: what a press does, a line or several (`fixSays`) · blocked: a block, which says itself how the session stands · beside: more buttons, in a row of their own below what the press does · title: what the block is called, for the words above its new session · left: what is still so once a session has ended · ui: { busy, err, calm } of the place, as nUi · redraw(focus): draws the place anew ·
   *  k: its name for the focus · go: the words of the first button · quiet: it does not lead · choice: its words where nothing is wrong and a press only asks what the user wants; it is a quiet one · refused(error, button): after the place has loaded its state anew, what to say of it beside the button, { text, calm }, or, with the button gone, where to go, { focus } */
  function fixPart({ kind, project, name, says, left, ui, redraw, refused, k = `fix:${project}`, choice = "", go = "Fix it", quiet = !!choice, blocked = false, beside = [], title = "" }) {
    const is = sessionOf(project, kind), show = fixShow, way = ui.err && ui.err.k === k && ui.err.check ? covExcept("only after a press while no session can start on this computer", nBtn("Open Check APAD", { k: `${k}:check`, main: true }, toHealth)) : null; // nothing starts before what it shows is put right: that button leads
    const press = (text, at, o, again) => nBtn(text, { k: at, ui, post: true, wait: "One moment…", label: `${text}: ${name}`, ...o }, async () => {
      ui.busy = at; ui.err = ui.calm = null; redraw(); let r = null, bad = null, why = null;
      try { fit.fit(); r = await api("/api/fix", { method: "POST", body: JSON.stringify({ kind, project, cols: term.cols, rows: term.rows, ...(again && { again }) }) }); } catch (e) { bad = e; }
      if (bad && bad.message !== "unauthorized") { why = await refused(bad, text); if (bad.body && bad.body.check) why = { ...why, text: bad.body.why || why.text, check: true }; }
      ui.busy = null; if (r && r.session) { redraw(at); return show(r.session, r.created && !choice, title, r.note); }
      if (r) why = { calm: true, done: true, text: r.done }; // APAD did it itself, without a session: the button is done with until the place is drawn anew
      if (why && why.text) ui.err = { k, ...why }; redraw(why ? why.focus || at : undefined); });
    const row = (...l) => { l = [way, ...l].filter(Boolean); return l.length > 1 ? nRow(...l) : l[0]; }, more = beside.length ? nRow(...beside) : null;
    if (!is) return [fixErr(k, ui), nAct(row(press(choice || go, k, { main: !quiet && !way })), way ? [] : says), more];
    const st = fixStands(is, left), open = nBtn("Open the session", { k, main: !quiet && !way && st.t !== "works", label: `Open the session: ${name}` }, () => show(is)), said = blocked ? [] : [st.text];
    if (st.t !== "over") return [fixErr(k, ui), nAct(row(open), said), more];
    return [fixErr(k, ui), nAct(row(open, press("Start again", `${k}:again`, {}, is.id)), [...said, ...(way ? [] : [nEl("span", "dim", FIX_AGAIN), ...fixAsks(kind)])]), more];
  }
  /** The one look of a problem, everywhere: what is wrong as its title, one sentence, `kids` (lines of what it is about), the exact words folded, and below them `acts`, its button with what a press does.
   *  `ui.more`: the fold as the user has it */
  function probHead(p, kids = [], ui = {}, st = null) { // `st`: how its session stands (`fixState`)
    return [p.title && nEl("b", `prob-t${p.sign ? " ln-head" : ""}`, p.sign && signEl(p.sign), p.title), p.text && nEl("p", "prob-s", p.text), stateEl(st), ...kids, moreEl(p.detail, ui)].filter(Boolean);
  }
  function moreEl(detail, ui = {}) { const more = detail && nEl("details", "prob-more", nEl("summary", "", "Details"), nEl("p", "", detail)); if (more) { more.open = !!ui.more; more.ontoggle = () => { if (more.isConnected) ui.more = more.open; }; } return more || null; }
  const PROB = "art-note prob", probEl = (p, kids, ...acts) => nEl("div", PROB, ...probHead(p, kids), ...acts.filter(Boolean));
  /** its session comes on the screen: what stands before it goes */
  function fixShow(s, fresh, title = "", note = "") { // note: the server's own words for a session of this kind
    if (work) { if (workGone()) return; workLeave(); } for (const d of ["rules", "launch", "integ", "hud", "menu"]) if ($(d).open) $(d).close();
    if (actionNote && actionNote.git) { actionNote = null; setInfo(info); } attach(s);
    if (fresh && !actionNote) { actionTopnote(`${note ? esc(note) : `${title ? `<b class="un-h">${esc(title)}</b> ` : ""}APAD is working on it. It asks here if it needs you.`} The long text below is APAD's instruction to the session; you need not read it.`, []); actionNote.of = s.id; actionNote.works = true; topnote(actionNote.html, actionNoteButtons()); } // above its first message, which is for the session
  }
  // Every place but private notes: the element with the button beside the line that names the problem. It draws itself anew when a session of Fix it
  // begins, stops or ends; the place only says which problem is there. Each place of a project has its own words on what the last press came to
  const GIT_FIX = "apad:git", TWO_FIX = "apad:two", FIX_WHAT = { [GIT_FIX]: "the project's git history", "apad:test": "the project's test", "apad:history": "what keeps the private copy back", "apad:board": "what could not be shown", [TWO_FIX]: "what was changed on two devices", "apad:rules": "the rules files", "apad:checks": "the safety checks", "apad:checks-look": "the safety checks", "apad:claude-settings": "Claude Code's own files", "apad:stamp": "the names that keep the project from being set up" }; // spoken with the button: several can stand on a page
  const FIX_SAYS = "Opens a session that solves it. Nothing is lost without your yes.", FIX_AGAIN = "Start again opens a new session for what is still left.", FIX_OWN = "APAD puts the file aside and keeps it."; // `own` of the state: no session can help there
  /** directly below each button that opens a session, and nowhere else: the promise, and what is different in a session of this kind, as the server words it (`fixAsks` of the configuration) */
  const fixSaid = () => nEl("span", "dim fix-said", FIX_SAYS), fixAsks = (kind) => { const t = info.fixAsks && Object.hasOwn(info.fixAsks, kind) && info.fixAsks[kind]; return t ? [nEl("span", "dim fix-asks", t)] : []; }, fixSays = (kind) => [fixSaid(), ...fixAsks(kind)];
  /** What holds once a press found the problem solved */
  const FIX_DONE = { [GIT_FIX]: "Nothing half-done is left in the project's history.", "apad:test": "The project's test no longer fails.", "apad:history": "Nothing in the history keeps the private copy back.", "apad:board": "The tasks can be shown again.", [TWO_FIX]: "There is one version of everything again.", "apad:rules": "APAD can use the rules files again.", "apad:checks": "Nothing stands in the way of the safety checks any more.", "apad:checks-look": "APAD can tell again how the safety checks stand.", "apad:claude-settings": "Claude Code can read its own files.", "apad:stamp": "You can add it again." };
  const fixUis = new Map(), fixUi = (place, path) => { const k = `${place} ${pkey(path)}`; if (!fixUis.has(k)) fixUis.set(k, { busy: null, err: null }); return fixUis.get(k); };
  /** the place is opened: what an earlier press came to is not said again */
  const fixFresh = (place, path) => { fixUi(place, path).err = null; };
  /** kind: `fix` of the state, without one only that the last press found the problem solved is said · problem: { title, text, left, detail } as the server has it (server/problem.ts), or the place's own words · kids: more lines of the block, as `probHead` ·
   *  once: with that said, the button goes too · solved(what is said): draws the place instead of saying that · of: the project, spoken with the button where several stand below each other · own: APAD does it itself, without a session ·
   *  below: the promise stands once below several blocks · beside: more buttons in its row · row: only the button, for a list that says once what is wrong and what a press does · quiet: it does not lead · path null: of no project. null = nothing to show */
  function fixSpot(place, path, kind, { problem = {}, kids = [], once = false, solved = null, of = "", own = false, row = false, quiet = false, below = false, beside = [] } = {}) {
    const ui = fixUi(place, path), calm = ui.err && ui.err.calm; if (kind && calm && ui.err.gone) ui.err = null; /* the problem is back */ if (kind && ui.err) ui.err.done = false;
    if (!kind && !calm) return null; if (!kind) ui.err.gone = true;
    const e = nEl("div", "fix-part"); e._fix = { kind: kind || "", path, ui, once, solved, of, own, row, quiet, below, beside, problem, place, work: /^work/.test(place) && `work-lost${place === "work-two" ? " work-two" : ""}` }; if (kind && !row) e.append(...probHead(problem, kids, ui)); e.append(nEl("div", "prob-act")); fillFix(e); return e;
  }
  function fillFix(e) {
    const { kind, path, ui, once, solved, of, own, row, quiet, below, beside, problem, place } = e._fix, over = ui.err && ui.err.calm && (once || !kind || ui.err.done), left = problem.left || "the problem is still there", st = row ? null : fixState(path, kind, left);
    if (over && solved) { const { text } = ui.err; ui.err = null; solved(text); return; }
    e.className = `fix-part ${row ? "fix-row" : over ? "" : `${probCls(st)} ${e._fix.work || ""}`}`.trim(); e.classList.toggle("fix-new", !over && !sessionOf(path, kind)); // not pressed yet: a list says below it what a press does
    if (over) { const [said, detail] = ui.err.text.split("\n") /* the second line: names and places, folded */, p = nKey(nEl("p", "notes-calm", said), "fix:said"); p.tabIndex = -1; e.replaceChildren(...[p, moreEl(detail, ui), beside.length && nRow(...beside)].filter(Boolean)); return; }
    if (!row) { e.querySelector(":scope > .prob-state")?.remove(); if (st) { const t = e.querySelector(":scope > .prob-s") || e.querySelector(":scope > .prob-t") /* the reason first */; if (t) t.after(stateEl(st)); else e.prepend(stateEl(st)); } }
    for (const k of e.querySelectorAll(".prob-kept")) k.hidden = !!st && st.t === "over"; // that is said by then
    const parts = fixPart({ kind, project: path, name: `${FIX_WHAT[kind] || "this problem"}${of && `, ${of}`}`, k: `fix:${kind}${row ? `:${pkey(path)}` : ""}`, ui, redraw: drawFixes, says: own ? [problem.does || FIX_OWN] : problem.says ? [nEl("span", "dim fix-said", problem.says)] : below || place === "undone" ? fixAsks(kind) /* the promise stands once below them all */ : fixSays(kind), left, blocked: !row, beside, title: problem.title, go: problem.go, quiet,
      refused: async (x) => (x.body && x.body.solved ? { calm: true, done: true /* what is wrong is no longer said beside it */, text: `Solved. ${FIX_DONE[kind] || "Nothing is left to do here."}` } : { text: x.message }) }).filter(Boolean);
    e.lastElementChild.replaceChildren(...parts);
    for (const b of e.querySelectorAll("button")) { b.classList.add("banner-act", ...(b.matches(".primary") ? [] : ["quiet"])); if (e._fix.work) { b.dataset.wk = b.dataset.k; if (!ui.busy) b.dataset.live = ""; } } // the Work page keeps the focus by the one, and by the other nothing is pressed there while APAD does not answer
    if (e._fix.work) workLive(e);
  }
  const drawFixes = () => { for (const e of document.querySelectorAll(".fix-part")) keepFocus(e, () => fillFix(e)); };
  /** draws a part anew; a button of Fix it that is in use keeps the focus, and where it is gone, what stands in its place has it */
  function keepFocus(el, draw) {
    const a = document.activeElement, k = el.contains(a) && /^fix:/.test(a.dataset.k || "") && a.dataset.k, other = !k && el.contains(a) && a.localName === "button" && a.textContent; draw();
    if (other && !a.isConnected) [...el.querySelectorAll("button")].find((b) => b.textContent === other && b.checkVisibility())?.focus({ preventScroll: true }); // any other button in use: the one with its words
    if (!k || el.contains(document.activeElement)) return;
    const l = [...el.querySelectorAll('[data-k^="fix:"]')], d = el.closest("dialog"); (l.find((x) => x.dataset.k === k) || l[0] || (d && d.querySelector(".row.end button")))?.focus({ preventScroll: true });
  }
  /** for all that keeps this project's notes from being sent */
  const nFix = (p, left, title) => (!p.fix ? [nUi.calm && nUi.calm.k === p.project && !nUi.calm.text ? nEl("p", "notes-calm", nCalm(p)) : null] : fixPart({ kind: p.fix, project: p.project, name: p.name, ui: nUi, redraw: nDraw,
    says: fixSays(p.fix), left, title, blocked: true, refused: async (e, button) => {
      if (e.status === 409) await loadNotes(); // solved meanwhile, or something else is wrong now: the page shows how it is
      const now = e.body && e.body.solved && notes.projects.find((x) => x.project === p.project); let why = null;
      if (!now) why = { text: artWhy(e) }; else if (now.fix) why = { calm: true, text: `${nLeftOut(now) ? "The list of files has changed" : "The problem has changed"}. Check it, then press ${button}.` };
      else { nUi.calm = { k: p.project, sent: p.sent }; if (now.group === "in") nSay(nCalm(now)); return { focus: `row:${p.project}` }; }
      nSay(why.text); return why; } }));
  /** What is left out by choice: a new session shows it and asks what of it shall sync again. The line may stay after that */
  const N_CHOICE = ["listed", "link"], nChoose = (p) => (!p.choose ? [nUi.calm && nUi.calm.k === p.project && nUi.calm.text ? nEl("p", "notes-calm", nUi.calm.text) : null] : fixPart({ kind: p.choose, project: p.project, name: p.name, ui: nUi, redraw: nDraw, k: `choose:${p.project}`, choice: "Sync some of these…", left: "some of it is still left out",
    says: "A new session shows you what is left out and asks which of it shall sync again. Nothing changes before you answer.", refused: async (e) => {
      if (e.status === 409) await loadNotes(); const now = e.body && e.body.solved && notes.projects.find((x) => x.project === p.project); if (!now || now.choose) { nSay(artWhy(e)); return { text: artWhy(e) }; }
      nUi.calm = { k: p.project, text: "Solved. Nothing is left out here any more." }; nSay(nUi.calm.text); return { focus: `row:${p.project}` }; } }));
  /** Fix it found nothing to put right. "Sent" is only said once a sync has sent the project since: until then the mended files are still only here */
  const nCalm = (p) => (p.group === "out" ? "Solved. Nothing keeps these notes from syncing." : p.stuck ? `Fix it cannot solve this. ${notes.trouble ? `${notes.trouble.text} ` : ""}What to do stands at the top of this page.`
    : p.state === "synced" && p.sent !== nUi.calm.sent ? `Solved. All files are sent${p.left.length ? ", except what is left out" : ""}.` : "Solved. The next sync sends what has changed.");
  /** A folded part that a redraw leaves as the user has it. */
  function nFold(k, title, cls, open, keep, ...kids) {
    const d = nEl("details", cls, nKey(nEl("summary", "", title), k), ...kids); d.open = open; d.ontoggle = () => { if (d.isConnected) keep(d.open); }; d.firstChild.onclick = () => keep(!d.open); return d; // at the press: `toggle` comes later, and a redraw before it would fold it up again
  }
  const nMeta = (...parts) => { const m = nEl("span", "notes-meta"); parts.filter(Boolean).forEach((x, i) => m.append(...(i ? [" · "] : []), x)); return m; };
  /** a project's state with its reason: "waiting to be sent" alone says none */
  const nWhy = (p) => (p.text !== "waiting to be sent" ? p.text : `${p.waits ? `waiting since ${artWhen(p.waits)}` : "waiting"}: ${nHalted() ? "syncing is stopped for now" : notes.trouble ? "GitHub cannot be reached" : notes.running ? "syncing now" : notes.every ? "the next sync sends it" : "Sync now sends it"}`);
  /** nothing of it syncs, and a press can end that: a problem, not a project that the user stopped */
  const nBad = (p) => p.state === "cannot" && !!p.fix;
  function nProject(p) {
    const k = p.project, open = nUi.open === k, out = p.group === "out", l = nEl("li", "");
    const when = p.sent ? `sent ${artWhen(p.sent)}` : p.received ? `received ${artWhen(p.received)}` : "";
    const meta = nMeta(!p.notes && p.record ? "the record of its tasks" : `${nCount(p.notes, "note")}${out && p.record ? " and the record of its tasks" : ""}`, p.text ? nEl("span", p.state === "waiting" || p.fix ? "notes-warn" : "", nBad(p) ? "not syncing" : nWhy(p)) : out ? `stopped on ${nMe()}` : when, ...(out ? [] : nLeftLine(p)));
    if (p.state === "cannot") { l.append(nTop(nEl("div", "notes-n", p.name), `row:${k}`), meta, ...nProblem(p).filter(Boolean)); return l; } // only a reason, and the button where a session can end it: nothing to open
    const chev = nEl("span", "notes-chev"); chev.innerHTML = ic(open ? "down" : "go"); chev.setAttribute("aria-hidden", "true");
    const b = nBtn("", { k: `row:${k}`, cls: "notes-row" }, () => { nUi.open = open ? null : k; nUi.calm = null; nDraw(`row:${k}`); });
    b.append(nEl("span", "notes-l", nEl("span", "notes-n", p.name), meta), chev); b.setAttribute("aria-expanded", String(open)); l.append(b);
    if (!open) return l;
    const inRow = p.text ? "" : p.sent ? "sent" : p.received ? "received" : ""; // the time the row says already
    const act = (sync, at, said) => nPost("project", { project: k, sync }, at, () => { nUi.open = null; nSay(said); nDraw(`row:${k}`); });
    l.append(nEl("div", "notes-det", ...(out ? [nErr(`again:${k}`), nRow(nBtn("Sync again", { k: `again:${k}`, post: true, wait: "Starting…", label: `Sync again: ${p.name}` }, () => act(true, `again:${k}`, `${p.name} syncs again.`)))]
      : [...nProblem(p), nEl("div", "notes-when", inRow === "sent" ? null : nEl("p", "dim", `Sent: ${p.sent ? artWhen(p.sent) : "nothing yet"}`), inRow === "received" ? null : nEl("p", "dim", `Received: ${p.received ? artWhen(p.received) : "nothing yet"}`)), nLeft(p, p.left.filter((g) => !g.fix && !N_CHOICE.includes(g.kind))), nLeft(p, p.left.filter((g) => !g.fix && N_CHOICE.includes(g.kind))), ...nChoose(p), nErr(`stop:${k}`),
        nAct(nBtn("Stop syncing", { k: `stop:${k}`, post: true, wait: "Stopping…", label: `Stop syncing ${p.name}` }, () => act(false, `stop:${k}`, `${p.name} is stopped. Nothing more of it is sent or received.`)), `Stops sending and receiving this project's notes and the record of its tasks on ${nMe()}. Nothing here is deleted.`, "notes-stop")])));
    return l;
  }
  function nProjects() {
    const all = notes.projects; if (!all.length) return nBox("notes-good", nEl("p", "", nEl("b", "", "No project has notes yet.")), nEl("p", "", "There is nothing to do: when a session writes a first private note in a project, it syncs by itself."));
    const q = all.length > 8 ? nUi.q.trim().toLowerCase() : "", hit = all.filter((p) => p.name.toLowerCase().includes(q)), of = (l, g) => l.filter((p) => !p.fix && p.group === g), wrong = hit.filter((p) => p.fix), stopped = nHalted();
    const group = (title, list, k) => (list.length ? [k ? nTop(nEl("h4", "notes-g", `${title} (${list.length})`), k) : nEl("h4", "notes-g", `${title} (${list.length})`), nEl("ul", "notes-list", ...list.map(nProject))] : []);
    let find = null;
    if (all.length > 8) { find = document.createElement("input"); find.type = "search"; find.id = "notes-find"; find.placeholder = "find a project"; find.setAttribute("aria-label", "find a project"); find.value = nUi.q; find.oninput = () => { nUi.q = find.value; nDraw(); }; nKey(find, "find"); }
    return nFold("list", `Projects (${all.length})`, "adv", nUi.list, (open) => { nUi.list = open; }, find, ...group("Something is wrong", wrong, "list-fix"), ...group(stopped ? "Stopped for now" : "Syncing", of(hit, "in")), ...group("Not syncing", of(hit, "out"), "list-out"), hit.length ? null : nEl("p", "dim", "No project has that in its name."));
  }
  /** (m) The switch: Claude's memory goes with the notes, or is left out. The answer comes back with the page's state, which draws it anew */
  function nRemembers() {
    const on = nUi.remembers ?? notes.memory !== false, row = setRow("notes-remembers", "Project memory", notes.memory !== false ? "What sessions remember about each project goes with its notes, so new sessions on your other devices know it too." : `New sessions keep what they remember on this computer only. ${N_STAYS}`, "yes", on, async (want) => {
      if (nUi.busy) { nDraw(); return ""; }
      nUi.remembers = want;
      await nPost("memory", { answer: want ? "ok" : "out" }, "remembers", () => { nUi.remembers = null; nSay(want ? "Project memory goes with your private notes." : `Project memory is left out. ${N_STAYS}`); nDraw("remembers"); }, () => { nUi.remembers = null; nDraw("remembers"); }); return ""; });
    nKey(row.querySelector("input"), "remembers"); if (notes.memory === false && !on) { const w = row.querySelector(".set-ok"); w.textContent = "Off"; w.className = "set-ok off"; }
    return row;
  }
  const N_STAYS = "What is on GitHub already stays there.";
  /** (m) Until the start page's line is answered: the files of Claude's memory by name, those that would be copied and those that stay */
  function nMemory() {
    const n = info.notesMemory && memoryCounts(); if (!n) return [];
    const list = (title, items) => (items.length ? [nEl("p", "", nEl("b", "", title)), nEl("ul", "notes-list", ...items.map(([name, text]) => nEl("li", "", nEl("div", "notes-n", name), nMeta(text))))] : []);
    const comes = (p) => p.go.map((f) => (p.cut && f === "MEMORY.md" ? `${f} (without the lines that look like they hold a password or key)` : f));
    return [nTop(nEl("h4", "notes-g", "Project memory"), "memory"), nEl("p", "", "APAD holds back what looks like a password or key, but it cannot recognise every one, so look through the names. Your answer is asked for on the start page: OK, or Leave it out."),
      ...(n.go || n.stay ? [] : [nEl("p", "dim", "There is nothing to copy so far.")]), ...list(`Would be copied (${n.go})`, memoryFiles.filter((p) => p.go.length).map((p) => [p.name, nNames(comes(p))])),
      ...list(`Stay on this computer (${n.stay})`, memoryFiles.filter((p) => p.stay.length).map((p) => [p.name, `${nNames(p.stay)}: ${p.doubt ? "Claude Code's folder for this project may also hold what belongs to another one" : p.stay.length === 1 ? "looks like it holds a password or key" : "look like they hold a password or key"}`]))];
  }
  function nMain() {
    return [nEl("p", "m-lead", "Each project's working notes, what sessions remember about it, and the record of its tasks (task titles, which steps ran, how each ended and why), the same on all your devices. They never become part of the project itself."), nTrouble(), nHead(), nErr("sync"), ...(nHalted() ? [] : [nEvery(), nErr("every")]), nRemembers(), nErr("remembers"), ...nMemory(), nProjects(),
      nDevices(), nEl("div", "notes-end", notes.trouble && ["gone", "public", "taken", "account"].includes(notes.trouble.kind) ? null : nGithub(`${notes.repo ? notes.repo.name : ""} on GitHub`), nErr("off"),
        nRow(nBtn("Turn off private notes", { k: "off", post: true, wait: "Turning off…" }, async () => {
          if (await ask(`Turn off private notes on ${nMe()}?\nThe notes stay here. They are no longer sent or received. Projects you stopped stay stopped. Your other devices and the GitHub repository are not changed.`, "Turn off")) nPost("on", { on: false }, "off", () => { nReset(); nSay("Private notes are off."); nDraw("on"); }); else nDraw("off");
        }), nEl("span", "dim", `Stops sending and receiving notes on ${nMe()}. The notes stay here.`)))];
  }
  function nDevices() {
    const d = nFold("devices", `Your devices (${notes.devices.length})`, "adv", nUi.devices, (open) => { nUi.devices = open; });
    d.append(nEl("ul", "notes-list", ...notes.devices.map((x) => {
      const l = nEl("li", "notes-dev", nEl("div", "", nEl("div", "notes-n", x.me ? `${x.name} (this computer)` : x.name), nMeta(nSystem(x.system), `last seen ${nDay(x.seen)}`)));
      if (!x.me) l.append(nBtn("Remove", { k: `remove:${x.id}`, post: true, label: `Remove ${nDevice(x.id)} from the list` }, async () => {
        if (await ask(`Remove ${nDevice(x.id)} from the list?\nIts notes and versions stay. If it syncs again, it is listed again.`, "Remove")) nPost("device", { remove: x.id }, `remove:${x.id}`, () => { nSay(`${x.name} is removed from the list.`); nDraw("devices"); }); else nDraw(`remove:${x.id}`);
      }));
      else if (nUi.rename === null) l.append(nBtn("Rename", { k: "rename", label: `Rename this computer (${x.name})` }, () => { nUi.rename = x.name; nDraw("newname"); }));
      else {
        const save = () => { const n = nUi.rename.trim(); if (!n) { nUi.err = { k: "newname", text: "Give this computer a name." }; nSay(nUi.err.text); return nDraw("newname"); } nPost("device", { name: n }, "newname", () => { nUi.rename = null; nSay(`This computer is now called ${notes.me.name}.`); nDraw("rename"); }); };
        l.append(nEl("div", "notes-wide", nNameField("newname", nUi.rename, (v) => { nUi.rename = v; }, save), nErr("newname"), nRow(nBtn("Save", { k: "save", main: true, post: true }, save), nBtn("Cancel", { k: "keep" }, () => { nUi.rename = null; nUi.err = null; nDraw("rename"); }))));
      }
      const e = nErr(`remove:${x.id}`); if (e) l.append(e);
      return l;
    })));
    if (notes.devices.some(nTwin)) d.append(nEl("p", "dim", "Two of your devices have the same name."));
    return d;
  }

  // ---- D123 Problem reports (S5): the consent card, the mode, the faults kept on this computer with their state, the
  // exact text of a report, the Sent list, a report the user asks for. A report opened to be posted comes with a ticket for
  // exactly what is shown (text, repository, account); only its one leading button hands that in, and what changed meanwhile is
  // shown again and asked again. Rows speak plain words: no file or function names, no error codes. A report is read as a list made
  // from its exact text (repRead: every line of it, no value left out); that text itself is one click away ----
  const REP_KIND = { exception: "An error in APAD's program", crash: "APAD's program crashed", hook: "A signal from Claude Code failed", "session-start": "Claude Code stopped at once",
    client: "An error in this page", "tool-crash": "A playbook tool crashed", update: "An update had to be put back", "agent-report": "A session reported a fault",
    "session-end": "Claude Code ended on its own", "tool-usage": "A playbook tool was misused", "user-report": "A problem you reported",
    stall: "APAD hung or was overloaded", repeat: "APAD kept starting the same work", wait: "APAD waited without end" };
  // what APAD's recorder saw (D123 p), by its sign: a title, what happened, and for one that is not sure to be APAD's fault why it stays here
  const REP_SEEN = {
    "loop-in-step": ["APAD got stuck", "One step of its work ran on without an end. Meanwhile APAD gave no answer.", "It went on by itself, and on a slow computer honest work can look like this. So it stays on this computer, unless you report it."],
    "loop-over-steps": ["APAD went round in circles", "It did the same few steps over and over without an end. Meanwhile APAD gave no answer.", "It went on by itself, and on a slow computer honest work can look like this. So it stays on this computer, unless you report it."],
    waiting: ["APAD waited without end", "It waited much longer than it ever should."],
    repeat: ["APAD kept starting the same work", "It began the same work again and again, and nothing came of it."],
    busy: ["APAD kept the computer busy", "For some minutes it used much of the processor, and nothing came of it."],
    blocked: ["APAD stood still", "For a while it did nothing at all and gave no answer.", "This computer can be the cause as well, for example a drive that does not respond. So it stays on this computer, unless you report it."],
    memory: ["APAD used very much memory", "It used more than 3 GB.", "APAD cannot tell what the memory was used for. So it stays on this computer, unless you report it."],
    frozen: ["APAD had to be restarted", "It gave no answer, and you chose to restart it.", "So it stays on this computer, unless you report it."] };
  const REP_LOCAL = "This kind of problem stays on this computer in this version: APAD cannot yet tell well enough when it is a fault and when it is honest work. If it troubles you, choose Report a problem at the top of this page.";
  const repLow = (t) => (/^[A-Z][a-z]*[A-Z]/.test(t) ? t /* GitHub, APAD */ : t.charAt(0).toLowerCase() + t.slice(1)), repSeen = (x) => (x.about && REP_SEEN[x.about.sign]) || null;
  /** an entry the recorder made, in sentences: what happened, on what, and why it stays here */
  function repSeenSays(x) {
    const s = repSeen(x), a = x.about, w = a.wait && repWait(a.wait.name), f = a.flow && repWord("flows", a.flow), low = (t) => t.replace(/^(An?|The) /, (m) => m.toLowerCase());
    const did = a.sign === "frozen" ? (f ? ` Last thing seen: ${repLow(f)}.` : " APAD could not see what it was doing before.") : f ? ` What it was doing: ${repLow(f)}.` : "";
    return `${w ? `It waited for ${low(w)}, much longer than it ever should.` : s[1]}${did}${x.state === "local" ? ` ${REP_LOCAL}` : x.state === "held" && s[2] ? ` ${s[2]}` : ""}`;
  }
  // the text the user agreed to when reports were turned on says nothing of these kinds (they all name what APAD was doing); the page's own text has the number `repText`
  const repText = () => Number($("rep-consent").dataset.text), repOld = (r) => !!r && !!r.consent && r.mode !== "off" && r.consent.agreed < r.consent.text, repUntold = (x, r) => !!x.about && repOld(r);
  // what this computer answered, in plain words (the codes of SPEC D123's list; anything else: a general sentence)
  const REP_ERRNO = [[/ENOSPC|EDQUOT/, "your disk is full"], [/EACCES|EPERM|EROFS/, "APAD was not allowed to use a file"], [/ENOENT/, "a file or folder was missing"], [/EBUSY|ENOTEMPTY|EEXIST/, "a file was in use or in the way"],
    [/ENOMEM/, "the computer ran out of memory"], [/EMFILE/, "too many files were open"], [/EADDRINUSE/, "a network port was already in use"], [/EIO/, "the disk could not be read or written"],
    [/ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EPIPE|Connection|Socket|UnableToConnect/, "the network could not be reached"], [/HTTP/, "GitHub refused the sign-in"], [/in time/, "something did not answer in time"]];
  const repCause = (why) => { for (const [re, t] of REP_ERRNO) if (re.test(why || "")) return t; return /asked|chosen/.test(why || "") ? "it came from a folder or value that was chosen" : ""; };
  const REP_DONE = ["sent", "commented", "private", "fixed", "fix-coming", "suppressed", "dismissed"];
  let rep = null, repGen = 0, repCardOff = false, repCardAsked = false, repPv = null, repNote = null, repBusy = false, repStale = false, repChoices = null;
  let repDrawn = false, repAsked = 0, repTaken = 0, repLate = null, rqs = [], rqHints = [], rqAt = null; // `rqs`: what sessions asked for; `rqAt`: the one whose report is open beside its session
  const repKeep = new Set(); // rows the user did something with since the page was opened: they stay in sight, with what came of it
  // a row the server says is not APAD's, or not sure whose: listed, never sendable from here
  const repNotOurs = (x) => ["local", "claude-code", "environment", "misuse"].includes(x.state) || (x.state === "held" && x.reason !== "no-manifest");
  // a name of the table (server/flows.ts) in its short words, which fit a phone's list, else in its long ones
  const repWord = (list, name) => { const c = ((repChoices && repChoices[list]) || []).find((x) => x.name === name); return c ? c.short || c.text : ""; };
  /** what APAD waited for, by its name in that table */
  const repWait = (name) => repWord("waits", name).replace(/^./, (c) => c.toUpperCase());
  /** the user's own words for a report they asked for: what goes wrong, and with which part */
  const repSaid = (q) => repWord("whats", q.what) || "Something is wrong", repPart = (q) => [repWord("parts", q.part), q.flow && repLow(repWord("flows", q.flow))].filter(Boolean).join(", ");
  // a session's request that APAD joined with a problem it had recorded: whether it is the same one is the user's to say, before the report
  const repJoined = (sig, dock) => { const open = (q) => !!q && q.sig === sig && q.found && !q.same; return dock ? (open(rqAt) ? rqAt : null) : rqs.find(open) || null; };
  // the user may ask for this one: nothing was done or decided about it yet, and APAD can make a report of it
  const repAskable = (x) => !!rep && rep.eligible !== false && !["session-end", "tool-usage"].includes(x.kind) && ["waiting", "ready", "held", "environment", "claude-code", "misuse"].includes(x.state);
  // the part of APAD a row's top frame is in, in plain words (a small fixed map; no file or function names); "" where the title names it
  const REP_PLACE = [[/^web\//, "this page"], [/^server\/(reports|faults|report-)/, "problem reports"], [/^server\/(update|release|swap)|^tools\/swap/, "updates"], [/^server\/(github|notes)/, "the connection to GitHub"],
    [/^server\/(playbook|integrate)/, "the playbook part"], [/^server\/(pty|session|hook|cutoff|statusline)/, "sessions"], [/^server\/(projects|newproject)/, "projects"], [/^server\/artifacts/, "artifact copies"],
    [/^server\/(hud)/, "Claude HUD"], [/^server\/(config|secrets)/, "settings"], [/^server\//, "APAD's server"], [/^bin\//, "a playbook tool"]];
  const repPlace = (x) => { if (x.about) return ""; if (["client", "tool-crash", "tool-usage"].includes(x.kind)) return ""; for (const [re, t] of REP_PLACE) if (re.test(x.frame || "")) return t; return ""; };
  // what it is, and where in APAD: two errors in two places are told apart by their titles
  const repTitle = (x) => { if (repSeen(x)) return repSeen(x)[0]; const w = x.about && repWord("whats", x.about.what), at = repPlace(x); return w ? `${REP_KIND["user-report"]}: ${w}` : at && x.kind === "exception" ? `An error in ${at}` : at && x.kind === "crash" ? `A crash in ${at}` : REP_KIND[x.kind] || REP_KIND.exception; };
  /** a report in the sent list by its own record: its problem may have left the list of problems */
  const repSentName = (t) => (t.kind ? repTitle({ kind: t.kind, frame: t.frame, about: t.about }) : "A problem reported earlier");
  const repSentAs = (t) => (t.what === "private" ? "Private report" : t.what === "comment" ? `Comment on #${t.n} (public)` : `Issue #${t.n} (public)`);
  const repHttps = (u) => typeof u === "string" && /^https:\/\//.test(u);
  const repIssue = (x, label) => x.issue && repHttps(x.issue.url) ? `<a class="rep-link" href="${esc(x.issue.url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : "";
  const repWhen = (t) => artWhen(new Date(t));
  // the row's state word (plain text: the whole row is one button): what the state means now, in agreement with the lines at the top (off, not eligible, paused)
  const REP_READY = "ready to send", REP_WAITS = "waits for your yes"; // what the heading above, or the row's own word, says already
  function repBadge(x, r) {
    const on = r.mode === "ask", n = x.issue && x.issue.n, open = ["waiting", "ready", "signin", "queued", "opened"].includes(x.state) || (x.state === "held" && x.reason === "no-manifest");
    if (x.kind === "user-report" && x.state === "waiting") return ["", "not posted"]; // its 7 days are over
    if (x.again && x.canSend) return [" warn", "not posted: review it again"]; // a yes was given, and APAD ended before it could go
    if (x.asked && x.canSend && x.state !== "opened" && x.state !== "queued" && r.eligible !== false) return [" warn", REP_WAITS];
    if (open && !on && x.state !== "opened") return ["", ""]; // nothing of these is sent: said once, under the heading
    if (open && r.eligible === false) return [" warn", "held: this copy does not send"];
    if (open && x.canSend && repUntold(x, r)) return [" warn", "waits: first read what is new"];
    if (open && x.state !== "waiting" && r.pausedUntil) return [" warn", `waiting until ${repWhen(r.pausedUntil)}`];
    switch (x.state) {
      case "sent": return [" ok", `Sent: issue #${n} (public)`];
      case "commented": return [" ok", `Comment on #${n} (public)`];
      case "private": return [" ok", "Sent privately (security)"];
      case "fix-coming": return x.fixedIn ? [" warn", `Fixed in ${x.fixedIn}: update APAD`] : [" ok", n ? `Fix on its way (issue #${n})` : "Fix on its way"];
      case "fixed": return [" warn", `Fixed in ${x.fixedIn || "a newer version"}: update APAD`];
      case "environment": return ["", "Not caused by APAD (this computer)"];
      case "claude-code": return ["", "Not caused by APAD (Claude Code)"];
      case "misuse": return ["", "Not caused by APAD (tool misused)"];
      case "suppressed": return ["", "Not caused by APAD (says its developer)"];
      case "held": return x.reason === "no-manifest" ? [" warn", "held: this copy could not be checked yet"] : ["", "held: not sure it comes from APAD"];
      case "local": return ["", "stays on this computer"];
      case "privacy": return ["", "not sent: it might show something private"];
      case "signin": return [" warn", "waiting for a GitHub sign-in"];
      case "ready": return ["", x.canSend ? REP_READY : "not posted"]; // (nothing goes by itself)
      case "waiting": return ["", x.stateText || "waits until it happens again"];
      default: return ["", x.stateText || x.state];
    }
  }
  // while a report is open, its state word says what can be done with it now, not what the list knew before
  const repFixed = (d) => !!d.cannot && d.cannot.reason === "nothing" && /fix is on its way/.test(d.cannot.text);
  function repOpenState(p, x) {
    const d = p && p.data; if (p && p.refused) return [" warn", "cannot be posted from here"]; if (!d) return null;
    if (!p.send) return rep.eligible === false && !REP_DONE.includes(x.state) && d.show !== "none" ? [" warn", "cannot be posted now"] : null;
    if (d.show === "existing") return [" ok", "already reported"];
    if (d.cannot && d.cannot.reason === "consent") return [" warn", "first read what is new"];
    if (d.cannot) return d.cannot.reason === "nothing" ? [" ok", repFixed(d) ? "fix on its way" : "already reported"] : ["off", "notReady"].includes(d.cannot.reason) ? null : [" warn", "cannot be posted now"];
    return null;
  }
  // the panel's first sentence where the state needs a cause or an action (never a code or a file name)
  function repWhy(x) {
    if (repSeen(x)) return repSeenSays(x);
    if (x.again) return "You said yes to this one, but APAD was restarted before it could be posted. Nothing was posted: read it, then choose again.";
    if ((x.state === "held" && x.reason !== "no-manifest") || x.state === "privacy") return "Nothing for you to do: APAD does not send this.";
    if (x.state === "signin") return "GitHub did not accept the sign-in, so this one is posted on GitHub itself.";
    if (x.security && !x.about) return "It touches APAD's security, so it goes only to APAD's developer.";
    return "";
  }
  /** an answer of GET /api/reports; one that was asked for before the newest one here is dropped */
  function repTook(n, r, keep) { if (n < repTaken) return; repTaken = n; rqs = r.requests || []; rqHints = r.hints || []; if (keep) repLate = r; else { rep = r; repLate = null; } }
  /** nothing on the page can be pressed while no APAD answers, but what stands in the notice */
  const repRest = (on) => { for (const e of $("reports-sec").children) if (e.id !== "rep-err") e.inert = on; };
  async function loadReports(focus) {
    const gen = ++repGen, n = ++repAsked, pv = repPv;
    if (!repDrawn) { $("rep-loading").hidden = false; $("reports-sec").classList.add("rep-loading"); }
    let r;
    try { [r] = await Promise.all([api("/api/reports"), repChoices || api("/api/reports/choices").then((c) => { repChoices = c; }, () => {})]); } catch (e) { // (without the words a row has its general title)
      if (gen !== repGen || e.message === "unauthorized") return;
      $("rep-err-text").textContent = `${notLoaded("The list", e)}${repDrawn ? " What is shown below is as it was last loaded." : ""}`; $("rep-err").hidden = false;
      const dead = artWhy(e) === NO_ANSWER; $("rep-err-how").hidden = !dead; $("rep-err-how").textContent = `If trying again does not help: ${repLow(restartHow())}`;
      repStale = true; $("reports-sec").classList.add("rep-stale"); repRest(dead); $("rep-loading").hidden = true; return;
    }
    if (gen !== repGen) return;
    // a report was opened while this loaded: nothing moves under it, the list follows once it is closed; but what the user chose (on or off, agreed or not) is never shown as it was before
    const chose = (x) => JSON.stringify([x.mode, x.consent]), held = !!repPv && repPv !== pv && !!rep && chose(r) === chose(rep);
    repTook(n, r, held); repStale = false; repRest(false); $("reports-sec").classList.remove("rep-stale", "rep-loading"); $("rep-loading").hidden = true; $("rep-err").hidden = true;
    if (held) { rqDraw(true); return; }
    const back = focus ? null : repStood(); renderReports(focus); if (back) back();
  }
  /** the keyboard's place in the list, to be taken again in the list drawn anew: the same control of the same entry, else the entry */
  function repStood() {
    const e = document.activeElement, row = e && e.closest("#reports-sec .rep-row"); if (!row) return null;
    const sig = row.dataset.sig, cls = e.classList[0], href = e.href;
    return () => {
      const l = sig ? [...$("reports-sec").querySelectorAll(".rep-row")].find((x) => x.dataset.sig === sig) : null;
      const t = l ? (cls && l.querySelector(`.${cls}`)) || l.querySelector(".rep-line") : href ? [...$("reports-sec").querySelectorAll(".rep-row a")].find((x) => x.href === href) : null;
      if (t) { if (t.closest("#rep-rest")) $("rep-rest").open = true; t.focus({ preventScroll: true }); }
    };
  }
  /** the user can press this one to its yes now; `repWaits`: and asked for it, so it stands first on the page. These are what is counted, there as in the menu and the line */
  const repSends = (x, r) => x.canSend && r.eligible !== false && (x.asked || x.again || (r.mode === "ask" && !repNotOurs(x)));
  /** the newest record of a report sent for `x`, which then stands under "Sent from this computer" and nowhere else; null = there is something to post for it (again) */
  const repSentOf = (x, r) => (["sent", "commented", "private", "fix-coming", "fixed", "suppressed"].includes(x.state) && r.sent.find((t) => t.sig === x.sig)) || null;
  const repWaits = (x, r) => (!!x.asked || !!x.again) && !!repSends(x, r), repWaiting = () => { const r = repLate || rep; return r ? r.rows.filter((x) => repWaits(x, r)) : []; };
  function renderReports(focus) {
    const r = rep; if (!r) return; repDrawn = true;
    const on = r.mode === "ask", s = r.signin || {};
    const sends = (x) => repSends(x, r);
    // the general explanation steps back while one report is the matter: one that waits, one that is open or was just dealt with, the form
    const waits = (x) => repWaits(x, r) || (!!repPv && !repPv.dock && !!repPv.over && repPv.sig === x.sig) /* it stays where it was opened until its OK */, fold = repCardOff || (!repCardAsked && (!!repPv || repKeep.size > 0 || !$("rep-form").hidden || r.rows.some(waits)));
    $("rep-later").hidden = !repOld(r) || !r.consent.notNow || repNewOpen; $("rep-changed").hidden = !repOld(r) || (r.consent.notNow && !repNewOpen) || !!(repPv && repPv.data && repPv.data.cannot && repPv.data.cannot.reason === "consent"); /* (said in the open report then) */ if (repOld(r) && !$("rep-changed-text").firstChild) $("rep-changed-text").append(...[...$("rep-consent").cloneNode(true).childNodes]);
    $("rep-optin").hidden = on || fold; $("rep-off").hidden = on || !fold; $("rep-on").hidden = !on;
    if (on) {
      const REFUSED = "GitHub did not accept the saved sign-in: each report needs you to open it on GitHub, or sign in again in Sign-in & secrets.";
      $("rep-signin").textContent = s.refused ? REFUSED : s.kind === "settings" ? `Reports are posted under your GitHub account (${s.login || "the one saved in Sign-in & secrets"}).`
        : s.kind === "cli" ? `Reports are posted under your GitHub account (${s.login || "the one this computer is signed in to GitHub with"}).`
        : "Reports are posted under your GitHub account: there is no GitHub sign-in here, so each report opens on GitHub in your browser, already filled in, for you to post there.";
      const u = r.unchecked || {};
      $("rep-elig").hidden = r.eligible !== null && r.eligible !== undefined;
      $("rep-elig").textContent = u.reason === "unreachable" && u.text ? u.text : u.reason === "backoff" ? (u.text || "APAD checks that this is an unchanged copy when GitHub can be reached again; reports wait until then.") : "APAD checks that this is an unchanged copy before the first report is sent.";
      const ne = r.eligible === false, why = (r.notEligible && r.notEligible.text) || "This APAD does not send reports.", upd = ne && ["modified", "no-manifest"].includes(r.notEligible && r.notEligible.reason);
      $("rep-noteligible").hidden = !ne; $("rep-ne-text").textContent = ne ? `${why}${upd ? " Update APAD from the Update page to send reports." : ""}` : ""; $("rep-ne-update").hidden = !upd;
      $("rep-paused").hidden = !r.pausedUntil || ne;
      if (r.pausedUntil) $("rep-paused").textContent = `Sending is paused until ${repWhen(r.pausedUntil)}: many different problems appeared at once, or GitHub asked APAD to wait. Reports wait here until then, and you can post them after that.`;
    }
    // first what waits for the user's yes, then what they can do something about, then the rest (folded away, if there is anything else)
    const ul = $("rep-list"), waiting = r.rows.filter(waits), gone = new Map(r.rows.filter((x) => !waits(x)).map((x) => [repSentOf(x, r), x]).filter(([t]) => t)), moved = new Set(gone.values()), other = r.rows.filter((x) => !waits(x) && !moved.has(x)), needs = other.filter((x) => sends(x) || (x.canSend && repUntold(x, r)) || x.state === "fixed" || repKeep.has(x.sig)), split = needs.length > 0 && needs.length < other.length, rest = split ? other.filter((x) => !needs.includes(x)) : [];
    repTwice = new Set(r.rows.map(repTitle).filter((t, i, l) => l.indexOf(t) !== i));
    for (const [id, rows] of [["rep-wait-list", waiting], ["rep-list", split ? needs : other], ["rep-rest-list", rest]]) $(id).replaceChildren(...rows.map((x) => repRow(x, r, on, sends(x))));
    $("rep-list-say").textContent = other.some(repAskable) ? "APAD posts none of these unless you open one and post it." : "APAD posts none of these."; $("rep-list-say").hidden = on || !other.some((x) => !repBadge(x, r)[1]); $("rep-wait").hidden = !waiting.length; $("rep-rest").hidden = !rest.length; $("rep-rest-h").textContent = `Nothing to do (${rest.length})`;
    if (!other.length) { const l = li("empty"); l.textContent = waiting.length || moved.size ? "No other problems recorded on this computer." : "No problems recorded on this computer. When APAD or its playbook fails, it is listed here."; ul.append(l); }
    const sl = $("rep-sent"); sl.replaceChildren();
    if (!r.sent.length) { const l = li("empty"); l.textContent = "Nothing sent from this computer yet."; sl.append(l); }
    for (const t of r.sent) {
      if (gone.has(t)) { sl.append(repRow(gone.get(t), r, on, false, t)); continue; } // it opens here, with its text
      const l = li("rep-row"), x = r.rows.find((y) => y.sig === t.sig), link = repHttps(t.url), when = artWhen(t.date); // an older one, or its problem is no longer listed: the way to it on GitHub
      l.innerHTML = `<${link ? `a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer"` : "div"} class="rep-line rep-sent-link"><span class="rep-t">${esc(x ? repTitle(x) : repSentName(t))}</span><span class="rep-st">${esc(repSentAs(t))}</span><span class="rep-d">${esc(when.charAt(0).toUpperCase() + when.slice(1))}${link ? " · opens on GitHub" : ""}</span></${link ? "a" : "div"}>`;
      sl.append(l);
    }
    $("rep-sent-h").textContent = r.sent.length ? `Sent from this computer (${r.sent.length})` : "Sent from this computer";
    rqDraw();
    if (repLate && !repPv && !repBusy && $("rep-form").hidden) { rep = repLate; repLate = null; renderReports(focus); loadReports(); return; } // came while a report was open here: drawn at once, then asked anew
    if (focus) { const row = rqMay() ? repRowOf(focus.sig) : null, t = row && (row.querySelector(focus.sel) || row.querySelector(".rep-line")); if (t) { if (row.closest("#rep-rest")) $("rep-rest").open = true; t.focus(); } else if (focus.el) focus.el.focus(); }
  }
  let repTwice = new Set(); // titles that more than one entry has: those say the error's message too
  const repRowOf = (sig) => $(repPv && repPv.dock ? "rq-body" : "reports-sec").querySelector(`.rep-row[data-sig="${sig}"]`);
  // one entry: the row itself opens and hides its report. Title, state and one line on where and when, in every state. `t`: its record of what was sent
  function repRow(x, r, on, send, t) {
    const l = li("rep-row"); l.dataset.sig = x.sig;
    const open = !!repPv && !repPv.dock && repPv.sig === x.sig, ask = send && repJoined(x.sig), badge = repBadge(x, r), act = badge[0] === " warn", [cls, word] = t ? (act ? badge : ["", repSentAs(t)]) : ask ? [" warn", "first a question"] : !open && repNote && repNote.sig === x.sig && repNote.sent ? [" ok", "posted"] /* where, says the sentence under it */ : (open && repOpenState(repPv, x)) || badge, state = send && (word === REP_READY || word === REP_WAITS) ? (x.security ? "Review and send privately" : "Review and post") : word;
    const own = x.about && !repSeen(x), says = t ? "" : ask ? repPart(ask) : own ? repPart(x.about) : repTwice.has(repTitle(x)) && /[a-z]/i.test(x.says || "") ? `“${x.says}”` : ""; // what tells it from others of its name
    const about = t ? [act ? repSentAs(t) : "", artWhen(t.date), act ? "" : x.state === "fix-coming" ? "its fix is on its way" : x.state === "suppressed" ? "not APAD's, says its developer" : ""] : ask ? [repWhen(ask.at)] : own ? [repWhen(x.last)] : [`seen ${x.count} ${x.count === 1 ? "time" : "times"}`, `last ${repWhen(x.last)}`], d = about.filter(Boolean).join(" · "), up = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    l.innerHTML = `<button type="button" class="rep-line ${send ? "rep-send" : "rep-show"}" aria-expanded="${open}"><span class="rep-t">${esc(ask ? `${REP_KIND["user-report"]}: ${repSaid(ask)}` : repTitle(x))}</span><span class="rep-st${send && !cls ? " todo" : cls}">${esc(up(state))}</span><span class="rep-d">${says ? `<span class="rep-says">${esc(up(says))}</span><span class="rep-dot"> · </span><span class="rep-seen">${esc(d)}</span>` : esc(up(d))}</span></button>`;
    repUnder(l, x, on, open, repNote); return l;
  }
  /** a problem the user reported in answers alone: where words of their own go, once it is public */
  const repMore = (x) => (x.about && !repSeen(x) && ["sent", "commented"].includes(x.state) && x.issue && repHttps(x.issue.url) ? `<p class="rep-words">Want to say more? Write it on ${repIssue(x, `issue #${x.issue.n}`)}; anyone can read it.</p>` : "");
  /** what stands under an entry's title, in the list and in the panel beside a session: what came of the last act, the report */
  function repUnder(l, x, on, open, note) {
    if (note && note.sig === x.sig) {
      const b = document.createElement("div"), m = document.createElement("p"), row = document.createElement("div"); b.className = "rep-after"; row.className = "row"; b.append(m);
      m.className = note.err ? "rep-note err" : "rep-note"; m.setAttribute("role", "status"); m.textContent = note.text; if (note.warn) m.classList.add("rep-warn");
      if (note.sent && x.issue && repHttps(x.issue.url)) m.innerHTML = esc(note.text).replace(`issue #${x.issue.n}`, (t) => repIssue(x, t)); // the sentence leads there itself
      if (repMore(x)) b.insertAdjacentHTML("beforeend", repMore(x));
      if (repHttps(note.open)) row.innerHTML = `<a class="rep-open notes-a primary" href="${esc(note.open)}" target="_blank" rel="noopener noreferrer">Open it on GitHub</a>`;
      if (note.copy) { const c = btn("rep-note-copy", "", "Copies the report again", async () => { c.textContent = (await repPut(note.copy, l)) ? "Copied" : "This browser did not allow copying"; }); c.textContent = "Copy the text again"; row.append(c); }
      if (x.state === "dismissed" && !open && !rqAt) row.insertAdjacentHTML("beforeend", `<button type="button" class="rep-undo">Undo</button>`);
      if (row.firstChild) b.append(row); l.append(b);
    }
    if (open) l.append(repPvBox(x, (x.asked || x.again || (on && !repNotOurs(x))) && !REP_DONE.includes(x.state), ["sent", "commented", "private", "fix-coming", "fixed"].includes(x.state)));
  }
  // ---- the exact text of a report as a list in plain words ----
  // Each line of the text gives one entry, in its order: a name for the field, and its value in plain words. A field that says "-" is
  // named under "Not known"; the lines of the layout stand last, in one entry. A line, field or value this page does not know is
  // shown as it stands: nothing is dropped. tools/ui-check-reports.ts compares the list with the text
  const REP_SIGN = { "loop-in-step": "One step repeats without end", "loop-over-steps": "The same steps repeat without end", busy: "The processor is kept busy", blocked: "Something holds everything up", memory: "Too much memory is used", frozen: "It no longer answers", repeat: "The same starts again and again", waiting: "A wait went over its limit" };
  const REP_DEFECT = { "wrong-rule": "A rule is wrong", contradiction: "Two rules contradict each other", "missing-route": "No rule covers the case", "tool-bug": "A tool has a fault", "host-bug": "Claude Code has a fault" };
  const REP_PROG = { git: "Git", "github-cli": "GitHub's command line program", claude: "Claude Code", python: "Python", shell: "A command shell", bun: "Bun", other: "Another program" }; // a program APAD had started; what it waited for has its words in the server's table
  const REP_STATE = { within: "within its limit", over: "over its limit", "far-over": "far over its limit", busy: "busy", idle: "idle", gone: "gone" };
  const repSay = (words, raw) => words || raw; // the text's own word only where the page has none: the codes stand in the exact text
  const repPair = (word) => (v) => { const [a, b] = v.split(" "), w = word(a); return repSay(w && REP_STATE[b] ? `${w}, ${REP_STATE[b]}` : "", v); };
  const REP_FIELD = {
    component: ["Reported for", (v) => repSay({ apad: "APAD", playbook: "The playbook, the rules sessions work by" }[v], v)], kind: ["What it is", (v) => repSay(REP_KIND[v], v)],
    version: ["Version of APAD", (v) => repSay(v === "dev" ? "A copy for development" : "", v)], prerelease: ["Test version of APAD", (v) => repSay({ yes: "Yes", no: "No" }[v], v)],
    os: ["Kind of system", (v) => repSay({ linux: "Linux", windows: "Windows", macos: "macOS" }[v], v)], arch: ["Kind of processor", (v) => repSay({ x64: "64-bit", arm64: "64-bit ARM" }[v], v)],
    bun: ["Version of Bun, which runs APAD", (v) => v], claudeCode: ["Version of Claude Code", (v) => v], errorClass: ["Kind of error", (v) => repSay(/^E[A-Z]+$/.test(v) ? repCause(v).replace(/^./, (c) => c.toUpperCase()) : "", v)],
    frames: ["Place in the program", (v) => (/^`[^`]+`( `[^`]+`)*$/.test(v) ? v.slice(1, -1).split("` `").map((f) => (f === "<other>" ? "Somewhere else" : f)) : v)], message: ["Error message, cut down to words APAD knows", (v) => (/[A-Za-z0-9]/.test(v) ? v.replace(/^`([^`]+)`$/, "$1") : "Left out: none of its words are known to APAD")],
    defect: ["What a session found", (v) => repSay(REP_DEFECT[v], v)], where: ["In which file or rule", (v) => v], sign: ["How it showed", (v) => repSay(REP_SIGN[v], v)],
    part: ["Part of APAD", (v) => repSay(repWord("parts", v), v)], what: ["What goes wrong", (v) => repSay(repWord("whats", v), v)], flow: ["What APAD was doing", (v) => repSay(repWord("flows", v), v)],
    steps: ["Its last steps, oldest first", (v) => v.split(", ").map((t) => { const m = t.match(/^([a-z-]+):([a-z-]+) x(\S+)$/); return m ? `${repSay(repWord("flows", m[1]), m[1])}: ${m[2]}, ${m[3]} ${m[3] === "1" ? "time" : "times"}` : t; })],
    wait: ["What it waited for", repPair(repWait)], open: ["What else it was doing", (v) => v.split(" ").map((n) => repSay(repWord("flows", n), n))], child: ["Program it had started", repPair((n) => REP_PROG[n])],
    processor: ["Use of the processor", (v) => (v === "90+" ? "More than 90% of one core" : `${v}% of one core`)], memory: ["Memory used", (v) => repSay(v === "<0.5" ? "Less than 0.5 GB" : `${v} GB`, v)], lasted: ["How long it lasted", (v) => repSay({ "<2m": "Less than 2 minutes", "2-10m": "2 to 10 minutes", "10-60m": "10 to 60 minutes", "1h+": "An hour or more" }[v], v)],
    ended: ["How it ended", (v) => repSay({ "by-itself": "It ended by itself", restarted: "APAD was restarted", "not-known": "Nobody saw it" }[v], v)], slept: ["Did the computer sleep before", (v) => repSay({ yes: "Yes", no: "No" }[v], v)],
    count: ["How often it was seen", (v) => `${v} ${v === "1" ? "time" : "times"}`], sessions: ["In how many sessions or starts", (v) => v], firstSeen: ["First seen", (v) => (v === "0" ? "Less than a day ago" : `${v} days ago`)] };
  const REP_GROUP = { version: 1, prerelease: 1, os: 1, arch: 1, bun: 1, claudeCode: 1, count: 2, sessions: 2, firstSeen: 2 }, REP_GROUPS = ["The problem", "Versions and system", "How often"];
  /** {title, groups, marks}: the most public line, the rest in groups, and what is there for APAD and the layout; each entry [name, value | values, as it
   *  stands?]. `name`: what the page calls the problem; the word that is posted stands beside it where it is another one */
  function repRead(title, body, name) {
    const groups = [[], [], []], rows = groups[0], marks = [], none = [], hidden = []; let m, lines = false;
    const ls = String(body).split("\n"); if (ls[ls.length - 1] === "") ls.pop();
    for (const l of ls) {
      if ((m = l.match(/^\| ([A-Za-z]+) \| (.+) \|$/)) && Object.hasOwn(REP_FIELD, m[1])) { if (m[2] === "-") none.push(REP_FIELD[m[1]][0]); else { const v = REP_FIELD[m[1]][1](m[2]); groups[REP_GROUP[m[1]] || 0].push([REP_FIELD[m[1]][0], m[1] === "kind" && name && v !== name && !name.startsWith(`${v}: `) ? [name, `Posted as: ${v}`] : v]); } }
      else if (l === "seen again after the fix") rows.push(["Back again", "Seen again after the fix"]);
      else if (l === "**APAD problem report** (sent by APAD with the user's consent)") marks.push(["First line", "APAD problem report (sent by APAD with the user's consent)"]);
      else if (l === "| field | value |" || l === "|---|---|") lines = true;
      else if ((m = l.match(/^<!-- apad-report v(\d+) -->$/))) hidden.push(`A report of APAD's, form ${m[1]}`);
      else if ((m = l.match(/^<!-- apad-sig: (v1-[0-9a-f]{12}) -->$/))) hidden.push(`The number of this problem, the same for everyone who has it: ${m[1]}`);
      else if ((m = l.match(/^<!-- apad-report-plus v(\d+) sig=(v1-[0-9a-f]{12}) -->$/))) hidden.push(`An addition to the report of problem ${m[2]}, form ${m[1]}`);
      else rows.push(["As it stands in the text", l || "(an empty line)", true]);
    }
    if (none.length) rows.push(["Not known", none.join("; ")]);
    if (hidden.length) marks.push(["Hidden marks", hidden]); if (lines) marks.push(["Layout", "Table lines, no content"]);
    return { title: title ? [["Title", title]] : [], groups: groups.map((l, i) => [REP_GROUPS[i], l]).filter(([, l]) => l.length), marks };
  }
  /** `was`: the entries as they were shown before; one that is another now is marked, with its old value */
  const repList = (rows, cls, was) => `<dl class="rep-read ${cls}">${rows.map(([k, v, raw], i) => { const before = was && !raw && k !== "Not known" ? repBefore(was, k, [v].flat().join(", ")) : null; return `<div${before === null ? "" : ` class="rep-other"`}><dt>${esc(k)}</dt><dd${raw ? ` class="rep-raw"` : ""}>${[v].flat().map((t) => `<span>${esc(t)}</span>`).join("")}${before === null ? "" : `<small>Before: ${esc(before)}</small>`}</dd></div>`; }).join("")}</dl>`;
  /** what the entry `k` said before, or null where it says the same now */
  const repBefore = (was, k, now) => { const old = was.find((x) => x[0] === k), t = old ? [old[1]].flat().join(", ") : "not known"; return t === now ? null : t; };
  /** why what would be posted (`b`) is no longer what was shown (`a`): each reason that holds; none = it is word for word the same */
  function repWhyOther(a, b) {
    const who = (d) => (d.account ? d.account.login : ""), at = (d) => (d.comment ? d.comment.n : 0), field = (d) => new Map([...String(d.body).matchAll(/^\| ([A-Za-z]+) \| (.+) \|$/gm)].map((m) => [m[1], m[2]])), out = [];
    if (a.path !== b.path) out.push(b.path === "link" ? "it can only be posted on GitHub itself now" : "APAD can post it itself now"); else if (who(a) !== who(b)) out.push("the GitHub account is another one now");
    if (a.repo !== b.repo) out.push("it goes to another repository now");
    if (a.show !== b.show || at(a) !== at(b)) out.push(b.comment ? "the same problem was found on GitHub meanwhile, so it would be added there as a comment" : b.show === "report" ? "the issue it belonged to is gone, so it would be a new one" : "nothing of it is to be posted any more");
    else if (a.body !== b.body || a.title !== b.title) { const x = field(a), y = field(b); out.push(["count", "sessions", "firstSeen", "steps", "lasted"].some((k) => x.get(k) !== y.get(k)) ? "the problem happened again" : "its text is another one now"); }
    return out;
  }
  const repOtherSays = (a, b) => { const l = repWhyOther(a, b); return l.length ? `Not posted: ${l.join(", and ")}. What is new is marked. Read it, then choose again.` : "Not posted: APAD had to make the report again. It is word for word the same. Choose again."; };
  // A report on screen. Only to look at: one sentence on where it would go. Opened to be posted: who can read it, where it
  // goes, under which name and what follows, as the ticket has them; then the list made from its exact text, that text behind
  // "Show the exact text", and the one leading button, which says what it does and as whom. That one stands apart from the
  // quiet ones after it, is never given the focus, and is deaf to a held-down Enter. What cannot be posted now says first why
  // and what helps; its text is folded away
  /** who can read it, where it goes, under which name and what follows; without an account of APAD's the browser's own decides */
  function repFacts(d, c) {
    const repo = repOut(`https://github.com/${d.repo}`, "rep-pv-repo", d.repo), issue = c && repOut(repHttps(c.url) ? c.url : "#", "rep-pv-c", `issue #${c.n}`);
    return [["Who can read it", d.private ? "<strong>Private</strong>: only APAD's developer can read it." : "<strong>Public</strong>: anyone can read it, and see who posted it."],
      ["Where it goes", d.private ? `GitHub, as a private security report to ${repo}` : c ? `GitHub, as a comment on ${issue} of ${repo}, ${c.regression ? "saying that the problem is back after its fix" : "where this problem is already reported"}` : `GitHub, as a new issue of ${repo}`],
      ["Under which name", d.account ? `<strong class="rep-pv-who">${esc(d.account.login)}</strong>, ${d.account.from === "cli" ? "the GitHub account this computer is signed in with" : "the GitHub account saved in Sign-in & secrets"}` : "You post it there, with the account your browser is signed in with."],
      ["Afterwards", `${d.private ? "APAD cannot take it back once it is sent." : c ? "APAD cannot take it back once it is posted." : "You cannot delete it. GitHub lets you change its text or close it."} The developer may answer there; GitHub tells you.`]];
  }
  const repOut = (href, cls, text) => `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
  const repComment = (d) => ((d.show === "comment" || d.show === "regression") && d.comment && Number.isInteger(d.comment.n) ? { ...d.comment, regression: d.show === "regression" } : null);
  /** before the report of a session's request: is what the user said the problem APAD had recorded? Both answers weigh the same */
  function repAskSame(box, x, p) {
    const q = p.q, t = repTitle(x), at = new Date(x.last), when = at.toDateString() === new Date().toDateString() ? `at ${clock(at)}` : `on ${artWhen(at)}`, cause = x.about ? "" : repCause(x.why), busy = repBusy ? " disabled" : "";
    box.setAttribute("aria-label", "One question before the report");
    box.innerHTML = `${p.msg ? `<p class="rep-pv-msg top${p.err ? " err" : ""}" role="status">${esc(p.msg)}</p>` : ""}<p>You said: <strong>${esc(repLow(repSaid(q)))}</strong>${repPart(q) ? ` (${esc(repPart(q))})` : ""}.</p>
      <p>${/^(An error|A crash) /.test(t) ? `APAD recorded <strong>${esc(repLow(t))}</strong> ${esc(when)}.` : `APAD recorded ${esc(when)}: <strong>${esc(t)}</strong>.`}${repSeen(x) ? ` ${esc(repSeenSays({ ...x, state: "" }))}` : cause ? ` This computer seems to be the cause: ${esc(cause)}.` : ""}</p>
      <p class="rep-pv-q"><strong>Is it the same problem?</strong></p><div class="rep-pv-two"><button type="button" class="rep-pv-same"${busy}>Yes, the same problem</button><button type="button" class="rep-pv-none"${busy}>No, another problem</button></div>
      <p class="rep-pv-l">Yes: the report is about what APAD recorded. No: the report holds only your answers. You see it before anything is posted.</p>`;
    return box;
  }
  function repPvBox(x, dismissable, already) {
    const p = repPv, d = p.data, box = document.createElement("div"); box.className = "rep-pv"; box.tabIndex = -1; box.setAttribute("role", "group"); box.setAttribute("aria-label", "The report");
    if (p.q) return repAskSame(box, x, p);
    // the variant follows the server's `show`: report, comment, regression, existing (an open issue: no text), none
    const ex = d && d.show === "existing" && d.existing && Number.isInteger(d.existing.n) && repHttps(d.existing.url) ? d.existing : null, nothing = d && !ex && (d.show === "none" || d.show === "existing" || (!d.title && !d.body));
    const askable = !!d && !ex && !d.ticket && !p.refused && repAskable(x) && (!p.send || (d.cannot && ["off", "notReady"].includes(d.cannot.reason)));
    const off = rep.mode === "off", c = d && repComment(d);
    // why it cannot be posted, and what puts that right
    const barred = !!d && !ex && !nothing && !askable && !already && !p.refused && (d.cannot ? d.cannot.text : rep.eligible === false && !p.send ? (rep.notEligible && rep.notEligible.text) || "This APAD does not send reports." : "");
    const update = barred && (!d.cannot || d.cannot.reason === "notEligible") && rep.eligible === false && ["modified", "no-manifest"].includes(rep.notEligible && rep.notEligible.reason), again = barred && !!d.cannot && ["account", "backoff", "held"].includes(d.cannot.reason);
    const agree = !!d && !!d.cannot && d.cannot.reason === "consent"; // it holds more than the user agreed to: what is new, and their word on it, come first
    const sendable = !!d && p.send && !p.refused && !!d.ticket && !ex && !nothing && !already, alt = !!d && p.send && !p.refused && !p.link && !d.private && !ex && !nothing && d.path === "api" && (d.ticket || (d.cannot && ["account", "backoff"].includes(d.cannot.reason)));
    const self = !!barred && alt; // APAD cannot post it now, the user can: that way has its facts and the text before it as well
    const busy = repBusy ? " disabled" : "", top = p.top || p.refused, says = (cls) => `<p class="rep-pv-msg${cls}${p.err ? " err" : ""}" role="status">${esc(p.msg || "")}</p>`;
    let h = top ? says(" top") : "";
    const asked = (p.dock && rqAt && rqAt.sig === x.sig ? rqAt : null) || rqs.find((q) => q.sig === x.sig), joined = asked && asked.found ? asked : null; // a session's request; `joined`: answered with a problem APAD had recorded
    if (d) {
      // a row already dealt with: what was posted, word for word, where APAD still has that; else only where it is
      const sent = already ? d.posted : null, issue = x.issue && repHttps(x.issue.url) ? repIssue(x, `issue #${x.issue.n}`).replace("rep-link", "rep-link rep-pv-was-link") : "", on = sent ? `, ${esc(repWhen(sent.date))}` : "";
      const was = !already ? "" : x.state === "fixed" || x.fixedIn ? `The fix for this problem is out, in ${esc(x.fixedIn || "a newer version")} of APAD.` : x.state === "private" ? `Sent privately to APAD's developer${on}.` : x.state === "commented" ? `Posted as a public comment${issue ? ` on ${issue}` : ""}${on}.`
        : x.state === "fix-coming" ? `This problem is fixed already${issue ? ` (${issue})` : ""}. The update with the fix is not out yet; the Update page offers it when it is.` : `Posted publicly${issue ? ` as ${issue}` : ""}${on}.`;
      const cause = already || x.about ? "" : repCause(x.why), first = already ? "" : cause ? `This computer seems to be the cause: ${cause}. Putting that right may be all it needs.` : x.about && !repSeen(x) ? "APAD has no record of this problem. The message holds your answers, the versions, your kind of system and the counts below." : repWhy(x);
      const to = ex ? `Someone already reported this (issue #${ex.n}). Nothing is sent from your computer. Open the issue and add a thumbs-up to say you have it too.`
        : nothing && (x.state === "local" || (x.state === "held" && repSeen(x) && askable)) ? "" // what was just said says it
        : nothing ? (askable ? "APAD does not ask you about this one. You can look at its report, and post it if you want." : d.cannot ? (repFixed(d) ? "This problem is reported and fixed already. The update with the fix is not out yet; the Update page offers it when it is. Nothing is posted." : `${d.cannot.reason === "nothing" ? "Nothing is posted: this problem is known already. " : ""}${d.cannot.text}`) : x.issue ? `Nothing more is sent for this problem now; its report is issue #${x.issue.n} on GitHub.` : "Nothing would be sent for this problem now.")
        : d.private ? "Private: only APAD's developer would see this. It would go to GitHub as a private security report, never as a public issue."
        : c && c.regression ? `This would be added as a public comment to issue #${c.n}, under your GitHub account, saying the problem is back in this version after its fix.`
        : c ? `This would be added as a public comment to issue #${c.n}, which already reports this problem, under your GitHub account.`
        : "This would open a public issue on GitHub under your GitHub account. Anyone could read it.";
      // what the user must know before the yes (only of a report opened to be posted); after a refusal of "changed" with what is new marked
      const facts = (sendable || p.refused || self) && !ex && !nothing, old = p.was || null, rows = !facts ? [] : repFacts(self ? { ...d, account: null } : d, c), oldRows = old && repFacts(old, repComment(old)), same = old && old.show === d.show ? repRead(repComment(old) ? "" : old.title, old.body, repTitle(x)) : null, sameAll = same && [...same.title, ...same.groups.flatMap(([, l]) => l), ...same.marks];
      const plain = (html) => { const e = document.createElement("i"); e.innerHTML = html; return e.textContent; };
      const how = !facts || d.path !== "link" ? "" : d.private ? `GitHub's private report form opens empty: ${p.byHand ? "paste the text you copied there." : "the button copies the text, and you paste it there."}` : "GitHub opens with this text filled in; check it there and choose Submit.";
      const text = (t, head, whole) => { const r = repRead(repComment(t) ? "" : t.title, t.body, repTitle(x)), list = (l, cls = "") => repList(l, cls, sameAll); return `<h5>${head}</h5>${whole ? `<p class="rep-pv-whole">${whole}</p>` : ""}${r.title.length ? list(r.title, "title") : ""}${r.groups.map(([h, l]) => `<h6>${h}</h6>${list(l)}`).join("")}<h6 class="quiet">Also in it</h6>${list(r.marks, "marks")}`
        + `<details class="rep-pv-exact"${p.exact ? " open" : ""}><summary>Show the exact text</summary>${repComment(t) || !t.title ? "" /* a comment has no title */ : `<p class="rep-pv-l">Title</p><pre class="rep-pv-title" tabindex="0">${esc(t.title)}</pre><p class="rep-pv-l">Text</p>`}<pre class="rep-pv-body" tabindex="0">${esc(t.body)}</pre></details><button type="button" class="rep-pv-copy">Copy the text</button>`; };
      const verb = d.private ? "sent" : "posted";
      h += (was ? `<p class="rep-pv-was">${was}</p>${repMore(x)}` : "")
        + (barred && !agree ? `<p class="rep-pv-cannot">${self ? "APAD cannot post it now." : "It cannot be posted now."} ${esc(barred)}${update ? " Update APAD, then it can be posted." : ""}</p>${again || update ? `<div class="row">${again ? `<button type="button" class="rep-pv-again primary"${busy}>Try again</button>` : ""}${update ? `<button type="button" class="rep-update primary">Open the Update page</button>` : ""}</div>` : ""}` : "")
        + (first ? `<p class="rep-pv-first">${esc(first)}</p>` : "")
        + (agree ? `<div class="rep-pv-new"><p class="rep-pv-cannot">Before it can be posted: a report can hold more than when you turned problem reports on.</p>${$("rep-changed-what").innerHTML}<p>${esc($("rep-changed-never").textContent)}</p><button type="button" class="rep-pv-agree primary"${busy}>I agree, go on to the report</button></div>` : "")
        + (joined && !already ? `<div class="rep-pv-rq"><p>You said that this is your problem (${esc(repLow(repSaid(joined)))}). <strong>Your own answers are not in the message</strong>: it is about what APAD recorded.</p><button type="button" class="rep-pv-none"${busy}>It is another problem</button></div>` : "") // after the cause, which is said first
        + (self ? `<h5>Or post it on GitHub yourself</h5><p class="rep-pv-self">Read it first. “Open on GitHub instead” stands at the end of this report.</p>` : "")
        + (facts ? `<dl class="rep-facts${d.private ? " private" : ""}">${rows.map(([k, v], i) => { const b = oldRows && plain(oldRows[i][1]) !== plain(v) ? plain(oldRows[i][1]) : ""; return `<dt>${k}</dt><dd${b ? ` class="rep-other"` : ""}>${v}${b ? `<small>Before: ${esc(b)}</small>` : ""}</dd>`; }).join("")}</dl>` : barred || was || !to ? "" : `<p class="rep-pv-to">${esc(to)}</p>`)
        + ((sendable || self) && off ? `<p class="rep-pv-only">Only this one is ${verb}. Problem reports stay off.</p>` : "") + (how ? `<p class="rep-pv-how">${esc(how)}</p>` : "")
        + (sent && sent.body ? text({ title: sent.title, body: sent.body, ...(sent.what === "comment" ? { show: "comment", comment: { n: sent.n || 0 } } : {}) }, sent.what === "private" ? "What was sent" : "What was posted", "Word for word as APAD sent it; on GitHub it may have been changed since.")
          : already || ex || nothing ? "" : barred && !self ? `<details class="rep-pv-fold"${p.fold ? " open" : ""}><summary data-cov-except="only for a report that cannot be posted from this device, or not now">Show the text</summary>${text(d, "What the report holds")}</details>` : text(d, facts ? `What is ${verb}` : "What the report holds", facts ? `This is the complete message, in plain words. Nothing else is ${verb}.` : ""));
    }
    const over = !!p.over && !ex; if (over) h += `<div class="row"><button type="button" class="rep-pv-ok" data-cov-except="only when nothing is left to do for an opened report (sent or solved meanwhile)"${busy}>OK</button></div>`; // nothing is to be done: read, and away
    if (!top) h += says("");
    // the one that leads, in a row of its own
    const byHand = p.byHand ? "Open GitHub to send it privately" : "Copy the text and open GitHub"; // GitHub's private form cannot be filled in from here
    h += sendable ? `<div class="rep-pv-lead"><button type="button" class="rep-pv-send primary"${busy}>${esc(d.path === "link" ? (d.private ? byHand : "Open GitHub to post it publicly") : d.private ? `Send privately as ${d.account.login}` : c ? `Post comment publicly as ${d.account.login}` : `Post publicly as ${d.account.login}`)}</button></div>`
      : p.refused && repHttps(p.form) && !ex ? `<div class="rep-pv-lead">${d && d.private ? `<button type="button" class="rep-pv-form primary"${busy}>${byHand}</button>` : repOut(p.form, "rep-pv-form", "Open GitHub to post it publicly")}</div>`
      : ex ? `<div class="rep-pv-lead">${repOut(ex.url, "rep-pv-issue", `Open issue #${ex.n} on GitHub`)}</div>`
      : (x.state === "fixed" || (x.state === "fix-coming" && x.fixedIn)) && d && !update ? `<div class="rep-pv-lead"><button type="button" class="rep-update primary">Open the Update page</button></div>` : "";
    const quiet = (askable ? `<button type="button" class="rep-pv-ask"${busy}>Show me the report</button><span class="rep-pv-yet">Nothing is posted yet.</span>` : "") + (alt ? `<button type="button" class="rep-pv-alt"${busy}>Open on GitHub instead</button>` : "")
      + (dismissable && d && !ex && !(d.cannot && d.cannot.reason === "nothing") ? `<button type="button" class="rep-one"${busy}>Don't send this one</button>${x.about || x.asked ? "" : `<button type="button" class="rep-kind"${busy}>Never send this kind of problem</button>`}` : "")
      + (x.state === "dismissed" && d ? `<button type="button" class="rep-undo"${busy}>Undo: it may be sent again</button>` : "");
    box.innerHTML = h + (quiet ? `<div class="rep-pv-quiet">${quiet}</div>` : "");
    for (const [cls, k] of [["rep-pv-exact", "exact"], ["rep-pv-fold", "fold"]]) { const e = box.querySelector(`.${cls}`); if (e) e.ontoggle = () => { p[k] = e.open; }; }
    return box;
  }
  // what is shown: only to look at (nothing is asked of GitHub), or to be posted (the ticket; GitHub says whose sign-in it is)
  const repLook = (sig, link) => api(`/api/reports/preview?sig=${encodeURIComponent(sig)}${link ? "&path=link" : ""}`);
  const repTicket = (sig, link) => api("/api/reports/ticket", { method: "POST", body: JSON.stringify({ sig, ...(link ? { path: "link" } : {}) }) });
  const repSame = (a, b) => ["title", "body", "repo", "path", "show", "private"].every((k) => a[k] === b[k]) && (a.account && a.account.login) === (b.account && b.account.login) && (a.comment && a.comment.n) === (b.comment && b.comment.n);
  // APAD could not take this browser for the user's own (403): nothing was done; the text stays to be read, and GitHub's form is the way left
  const repBad = (e) => (repRefused(e) ? "rep-warn" : "err"); // not an error: it has to be pressed elsewhere
  const repRefused = (e) => e.status === 403 && !!e.body && e.body.state === "program";
  async function repForm(p) { p.refused = true; try { const d = await repLook(p.sig, true); p.data = d; p.form = d.linkUrl || ""; } catch { p.form = ""; } }
  // `dock`: in the panel beside the session (a report that is open there stays there); `quiet`: it opened by itself, so it never takes the keyboard
  async function repPreview(sig, send, link, dock = !!repPv && repPv.sig === sig && !!repPv.dock, quiet = false) {
    const has = (r) => !!r && r.rows.some((x) => x.sig === sig); if (repLate && (has(repLate) || !has(rep))) { rep = repLate; repLate = null; } // it opens from the newest list that knows it
    const me = { sig, data: null, send, link: !!link, dock, quiet, at: 0, msg: send ? "Preparing the report… The first one can take a few seconds." : "Loading…" }; repPv = me; repNote = null;
    const row = send || dock ? repJoined(sig, dock) : null; if (row) { me.q = row; me.msg = ""; me.at = performance.now(); renderReports(); repShow(sig); return; } // first the question
    renderReports(); let data = null, msg = "", err = false;
    try { data = await (send ? repTicket(sig, link) : repLook(sig, link)); } catch (e) { if (e.message === "unauthorized") return; msg = artWhy(e); err = true; if (repRefused(e)) { await repForm(me); data = me.data; } }
    if (repPv !== me) return; // closed, or another preview opened, while this one loaded: its answer is dropped
    me.data = data; me.msg = msg; me.err = err && !me.refused; me.at = performance.now();
    me.over = !!data && !!data.cannot && data.cannot.reason === "nothing"; // reported or fixed already: nothing waits for the user any more
    if (me.over || (data && data.cannot && data.cannot.reason === "notEligible" && rep && rep.eligible !== false)) { await loadReports(); if (repPv !== me) return; } // it was found out just now: the list knows why, and what helps
    renderReports(); repShow(sig);
  }
  function repShow(sig) { if (!rqMay()) return; const l = repRowOf(sig), box = l && l.querySelector(".rep-pv"); if (box) { if (l.closest("#rep-rest")) $("rep-rest").open = true; box.focus({ preventScroll: true }); if (repPv.dock) $("rq-open").scrollTop = 0; else box.closest("li").scrollIntoView({ block: "start" }); } }
  /** the user read what is new in a report and agrees; `sig`: from inside that report, which then goes on to its text */
  async function repAgree(sig) {
    if (repBusy) return; const p = repPv, box = $("rep-msg"); repBusy = true; $("rep-agree").disabled = true; box.textContent = ""; box.className = "dim"; if (p) renderReports();
    let bad = "", cls = ""; try { await api("/api/reports/consent", { method: "POST", body: JSON.stringify({ text: repText() }) }); } catch (e) { if (e.message !== "unauthorized") { bad = artWhy(e); cls = repBad(e); } }
    repBusy = false; $("rep-agree").disabled = false;
    if (sig) { if (bad) { if (repPv === p) { p.msg = bad; p.err = cls === "err"; p.top = true; renderReports({ sig, sel: ".rep-pv" }); } return; } await loadReports(); if (repPv === p) await repPreview(sig, true, p.link); return; }
    if (bad) { box.textContent = bad; box.className = cls; $("rep-msg").scrollIntoView({ block: "nearest" }); renderReports(); return; }
    box.textContent = "You agreed: problems without an error message can be reported now too."; await loadReports({ el: $("rep-state") });
  }
  /** it appeared by itself, under a press that was meant for the page before */
  const repEarly = (p) => p.quiet && performance.now() - p.at < 1000;
  // "Show me the report": the user asks for a report of a problem in the list; then its text is shown, to be posted or not
  async function repAsk(sig) {
    const p = repPv; if (!p || p.sig !== sig || repBusy) return;
    repBusy = true; p.msg = "Loading…"; p.err = false; renderReports();
    try { await api("/api/reports/ask", { method: "POST", body: JSON.stringify({ sig }) }); }
    catch (e) { repBusy = false; if (e.message === "unauthorized" || repPv !== p) return; p.msg = artWhy(e); p.err = !repRefused(e); if (!p.err) await repForm(p); renderReports({ sig, sel: ".rep-pv" }); return; }
    repBusy = false; await loadReports();
    if (repPv === p) await repPreview(sig, true); else renderReports();
  }
  /** the text into the clipboard: where the browser offers it (not on plain http from another device), else by its copy command; false = not allowed */
  async function repPut(t, box) {
    try { await navigator.clipboard.writeText(t); return true; } catch {}
    // the helper field sits inside `box`: the menu is a modal dialog, so anything outside it is inert and could neither take the focus nor hold the selection
    let ok = false;
    if (box) try { const a = covExcept("never shown: the hidden helper field the Problem reports page's Copy uses where the browser gives no clipboard", document.createElement("textarea")); a.className = "rep-copy-helper"; a.value = t; a.setAttribute("readonly", ""); a.setAttribute("aria-hidden", "true"); a.tabIndex = -1;
      a.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;"; box.append(a); a.focus(); a.select();
      ok = document.activeElement === a && a.selectionStart === 0 && a.selectionEnd === t.length && document.execCommand("copy"); a.remove(); } catch {}
    return ok;
  }
  const repWhole = (d) => (d.comment ? d.body : `${d.title}\n\n${d.body}`);
  /** before GitHub's private form, which opens empty: the text is copied; where the browser refuses, it is shown to be marked, and the next press goes on */
  async function repCopied(p, sig) {
    if (p.byHand) return true;
    const l = repRowOf(sig); if (await repPut(repWhole(p.data), l && l.querySelector(".rep-pv"))) return true;
    if (repPv === p) { p.byHand = p.exact = true; p.msg = "This browser did not allow copying. Mark the text above and copy it yourself, then press “Open GitHub to send it privately”."; p.err = p.top = false; renderReports({ sig, sel: ".rep-pv-body" }); } return false;
  }
  /** a browser APAD does not take for the user's own, and a report that goes privately */
  async function repOpenForm(p, sig) { if (repBusy || !(await repCopied(p, sig)) || repPv !== p) return; window.open(p.form, "_blank", "noopener,noreferrer"); p.msg = `${p.byHand ? "" : "Copied: "}${p.byHand ? "Paste" : "paste"} it into GitHub's private report form.`; p.err = false; p.top = false; renderReports({ sig, sel: ".rep-pv-form" }); }
  async function repSend(sig) {
    const p = repPv; if (!p || p.sig !== sig || !p.data || !p.send || !p.data.ticket || repBusy) return; // only what is on screen, and only once
    if (repEarly(p)) return; p.quiet = false;
    const hand = p.data.private && p.data.path === "link"; if (hand) { repBusy = true; const ok = await repCopied(p, sig); repBusy = false; if (!ok || repPv !== p) { renderReports({ sig, sel: ".rep-pv-body" }); return; } }
    const send = () => api("/api/reports/send", { method: "POST", body: JSON.stringify({ ticket: p.data.ticket }) });
    repBusy = true; p.was = null; p.msg = p.data.path === "link" ? "Opening…" : p.data.private ? "Sending…" : "Posting…"; p.err = p.top = false; repKeep.add(sig); renderReports();
    try {
      let r;
      try { r = await send(); } catch (e) {
        if (!(e.status === 409 && e.body && e.body.state === "ticket")) throw e;
        // the ticket is over (10 minutes, a restart, an earlier try): the yes just given holds for exactly what is on screen, so a new one is used only when it stands for the same
        const d = await repTicket(sig, p.link); if (!d.ticket || !repSame(d, p.data)) { p.next = d; throw Object.assign(new Error(""), { body: { state: "changed" } }); }
        p.data = d; r = await send();
      }
      if (repHttps(r.open)) window.open(r.open, "_blank", "noopener,noreferrer");
      if (repPv === p) repPv = null; repNote = { sig, text: (r.state === "fix-coming" && !r.open ? "This problem is already fixed: the fix is on its way in a coming version of APAD. Nothing was sent." : r.text) + (rep && rep.mode === "off" && !r.open ? " Problem reports are still off." : ""), ...(r.open && p.data.private ? { copy: repWhole(p.data), ...(hand && !p.byHand ? { text: "Copied: paste it into GitHub's private report form, and send it there." } : {}) } : {}), open: r.open, sent: ["sent", "commented"].includes(r.state) };
    } catch (e) {
      if (e.message === "unauthorized") { repBusy = false; return; }
      const st = e.body && e.body.state;
      if (st === "changed") {
        // no longer what was shown (the problem happened again, an issue was found or is gone, another account): show it again
        try { const old = p.data; p.data = p.next || await repTicket(sig, p.link); p.was = p.data.ticket ? old : null; p.msg = p.data.ticket ? repOtherSays(old, p.data) : "Not posted: what would be posted is no longer what was shown."; p.err = false; p.top = true; }
        catch (e2) { p.data = null; p.msg = artWhy(e2); p.err = !repRefused(e2); if (!p.err) await repForm(p); }
        p.next = null;
      } else if (st === "queued") { if (repPv === p) repPv = null; repNote = { sig, text: artWhy(e) }; } // the yes is taken and waits for GitHub
      else { p.msg = artWhy(e); p.err = !repRefused(e); if (!p.err) await repForm(p); }
    }
    repBusy = false;
    await loadReports({ sig, sel: repPv ? ".rep-pv" : ".rep-line" }); if (!repPv && rqMay()) { const l = repRowOf(sig); if (l) l.scrollIntoView({ block: "nearest" }); } // what came of it stands under the entry
    if (repPv && (repPv.top || repPv.refused)) repShow(sig); // what changed is said at its top
  }
  // "Report a problem": what the user saw, in the names APAD knows (never words of their own); then its text is shown
  const repOptions = (sel, first, kind, list) => { sel.replaceChildren(new Option(first, "")); for (const c of list) sel.add(new Option(repWord(kind, c.name), c.name)); };
  function repFlows() { const l = ((repChoices && repChoices.flows) || []).filter((f) => f.part === $("rep-part").value); repOptions($("rep-flow"), "I don't know", "flows", l); $("rep-flow-row").hidden = !l.length; }
  const repFormMsg = (t, err, gh) => { const repo = gh && repChoices && repChoices.repo; $("rep-form-gh").hidden = $("rep-form-gh-a").hidden = !repo; $("rep-form-go").classList.toggle("primary", !repo); /* the way that works leads */ if (repo) $("rep-form-gh-a").href = `https://github.com/${repo}/${$("rep-what").value === "showed-private" ? "security/advisories" : "issues"}/new`; $("rep-form-msg").textContent = t; $("rep-form-msg").className = gh ? "rep-warn" : err ? "err" : "dim"; };
  function repFormOpen(open) { repMissing = false; $("rep-form").hidden = !open; $("rep-new").hidden = open; repPrivate(); repFormMsg(""); if (rep) renderReports(); }
  /** what was missing is there: the line that asked for it goes */
  const repChosen = () => { const part = !!$("rep-part").value, what = !!$("rep-what").value; if (repMissing) { repMissing = !(part && what); repFormMsg(repMissing ? (part ? "Now choose what goes wrong." : "Now choose the part of APAD.") : "", repMissing); } }; let repMissing = false;
  const repPrivate = () => { $("rep-what-private").hidden = $("rep-what").value !== "showed-private"; };
  async function repFormStart() {
    if (!repChoices) try { repChoices = await api("/api/reports/choices"); } catch (e) { if (e.message !== "unauthorized") { $("rep-msg").textContent = notLoaded("The form", e); $("rep-msg").className = "err"; } return; }
    $("rep-msg").textContent = "";
    if (!repChoices.parts.length) { const m = $("rep-msg"), b = covExcept("only while a file of this APAD is missing", btn("rep-msg-update", "", "Leads to the Update page", () => menuGo("update"))); b.textContent = "Open the Update page"; m.className = "rep-warn"; m.replaceChildren("A file of APAD is missing, so it cannot make a report. Update APAD to bring it back. ", b); return; }
    repOptions($("rep-part"), "Choose…", "parts", repChoices.parts); repOptions($("rep-what"), "Choose…", "whats", repChoices.whats); repFlows(); repFormOpen(true); $("rep-part").focus();
  }
  async function repFormGo() {
    if (repBusy) return;
    const part = $("rep-part").value, what = $("rep-what").value, flow = $("rep-flow").value;
    repMissing = !part || !what; if (repMissing) { repFormMsg(part ? "Choose what goes wrong first." : what ? "Choose the part of APAD first." : "Choose the part of APAD and what goes wrong first.", true); $(part ? "rep-what" : "rep-part").focus(); return; }
    repBusy = true; $("rep-form-go").disabled = true; repFormMsg("Loading…"); let sig = "";
    try { sig = (await api("/api/reports/ask", { method: "POST", body: JSON.stringify({ part, what, ...(flow ? { flow } : {}) }) })).sig; }
    catch (e) { if (e.message !== "unauthorized") repFormMsg(artWhy(e), !repRefused(e), repRefused(e)); }
    repBusy = false; $("rep-form-go").disabled = false; if (!sig) return;
    repFormOpen(false); await loadReports(); await repPreview(sig, true);
  }
  async function repDismiss(x, scope) {
    if (scope === "kind" && !(await ask(`Never send reports of this kind of problem ("${repTitle(x)}")?\nThey stay listed here, marked as not sent.`, "Never send this kind of problem"))) return;
    repKeep.add(x.sig);
    try { await api("/api/reports/dismiss", { method: "POST", body: JSON.stringify({ sig: x.sig, scope }) }); if (repPv && repPv.sig === x.sig) repPv = null; repNote = { sig: x.sig, text: scope === "kind" ? "Reports of this kind of problem are never sent." : "This one is never sent." }; }
    catch (e) { if (e.message === "unauthorized") return; repNote = { sig: x.sig, text: artWhy(e), err: true }; }
    await loadReports({ sig: x.sig, sel: ".rep-line" });
  }
  // Undo of "Don't send this one" / "Never send this kind of problem": the server's answer decides (an APAD whose server
  // cannot undo says so, and nothing changes)
  async function repUndo(x) {
    let r = null; repKeep.add(x.sig); if (repPv && repPv.sig === x.sig) repPv = null;
    try {
      const scope = x.dismissedBy === "kind" ? "kind" : "one"; // the choice that keeps it unsent ("kind" wins; then "one")
      r = await api("/api/reports/dismiss", { method: "POST", body: JSON.stringify({ sig: x.sig, scope, undo: true }) });
      repNote = r && r.state && r.state !== "dismissed" ? { sig: x.sig, text: scope === "kind" ? "Undone: problems of this kind can be sent again." : "Undone: this problem can be sent again." }
        : { sig: x.sig, text: "It is still not sent: another choice of yours also covers it. Undo again to lift that one too." };
    } catch (e) { if (e.message === "unauthorized") return; repNote = { sig: x.sig, text: e.body && e.body.state === "suppressed" ? "APAD's developer decided this is not APAD's, so it stays unsent." : e.status === 400 ? "This APAD cannot undo that choice." : artWhy(e), err: true }; }
    await loadReports({ sig: x.sig, sel: ".rep-line" });
  }
  /** `consent`: chosen on the card that shows the whole text, which is then what the user agreed to */
  async function repMode(mode, focusEl, consent) {
    $("rep-msg").textContent = ""; $("rep-msg").className = "dim";
    try { await api("/api/reports/mode", { method: "POST", body: JSON.stringify({ mode, ...(consent ? { consent: repText() } : {}) }) }); }
    catch (e) { if (e.message === "unauthorized") return; $("rep-msg").textContent = artWhy(e); $("rep-msg").className = repBad(e); }
    if (mode === "off") { repCardOff = true; repPv = null; }
    await loadReports({ el: focusEl ? focusEl() : null });
  }
  /** OK under a report that needs nothing any more: it goes from the reports asked for, and with it the request of a session */
  async function repOver(x) {
    if (repBusy) return; if (rqAt) { repPv = null; await rqEnd(); return; }
    const q = rqs.find((y) => y.sig === x.sig); if (q && !(await rqTell(q, "close"))) return;
    repPv = null; repNote = null; await loadReports({ el: $("rep-new-go") });
  }
  function repClick(e) {
    const b = e.target.closest("button"), l = b && b.closest(".rep-row"); if (!l || !rep) return;
    const x = rep.rows.find((y) => y.sig === l.dataset.sig) || (rqAt && rqAt.sig === l.dataset.sig ? rqRow(rqAt) : null); if (!x) return;
    const open = repPv && repPv.sig === x.sig;
    if (b.classList.contains("rep-show") || b.classList.contains("rep-send")) { if (open) { repPv = null; renderReports({ sig: x.sig, sel: ".rep-line" }); } else repPreview(x.sig, b.classList.contains("rep-send")); }
    else if (b.classList.contains("rep-update")) { if ($("menu").open) menuGo("update"); else openMenu("update"); }
    else if (b.classList.contains("rep-pv-agree")) repAgree(x.sig);
    else if (b.classList.contains("rep-pv-same")) rqSame(x.sig);
    else if (b.classList.contains("rep-pv-none")) rqNone(x.sig);
    else if (b.classList.contains("rep-pv-form")) repOpenForm(repPv, x.sig);
    else if (b.classList.contains("rq-ok")) rqEnd();
    else if (b.classList.contains("rep-pv-ok")) repOver(x);
    else if (b.classList.contains("rep-undo")) repUndo(x);
    else if (b.classList.contains("rep-one")) repDismiss(x, "one");
    else if (b.classList.contains("rep-kind")) repDismiss(x, "kind");
    else if (b.classList.contains("rep-pv-copy") && repPv && repPv.data) repCopy(repPv, x.sig, b);
    else if (b.classList.contains("rep-pv-ask")) repAsk(x.sig);
    else if (b.classList.contains("rep-pv-send")) repSend(x.sig);
    else if (b.classList.contains("rep-pv-alt")) repPreview(x.sig, true, true);
    else if (b.classList.contains("rep-pv-again")) repPreview(x.sig, true, repPv && repPv.link);
  }
  $("reports-sec").addEventListener("click", repClick); $("rq-body").addEventListener("click", repClick);
  // Copy the text: said either way, as the terminal's Copy does
  async function repCopy(p, sig, btn) {
    const x = rep && rep.rows.find((y) => y.sig === sig), d = p.data, sent = x && REP_DONE.includes(x.state) && d.posted, ok = await repPut(sent ? (sent.what === "comment" ? sent.body : repWhole(sent)) : repWhole(d), btn && btn.closest(".rep-pv")); // a report already sent: what was sent
    if (repPv !== p) return;
    if (!ok) p.exact = true; // there it can be marked and copied
    p.msg = ok ? "Copied." : "This browser did not allow copying: use its own Copy"; p.err = !ok; p.top = false; renderReports({ sig, sel: ".rep-pv-copy" });
  }
  // a held-down Enter repeats: it was pressed for something else, so it never presses the button that posts
  for (const id of ["reports-sec", "rq-body"]) $(id).addEventListener("keydown", (e) => { if (e.key === "Enter" && e.repeat && e.target.closest(".rep-pv-send")) e.preventDefault(); });
  // Escape closes an open preview (and only that), as it would close a dialog
  $("reports-sec").addEventListener("keydown", (e) => { if (e.key === "Escape" && repPv && e.target.closest(".rep-pv")) { e.preventDefault(); e.stopPropagation(); const sig = repPv.sig; repPv = null; renderReports({ sig, sel: ".rep-line" }); } });
  // ---- D123 (n) a report asked for in a session, in the page that shows it (#rq). The server tells the page of the request: the
  // page that shows that session opens the report beside the terminal, where the screen is wide enough for both; every other page,
  // a narrow one and one opened later get one line that leads there. It never takes the keyboard by itself: what is typed goes on to
  // the terminal, and only a press on the report's own button posts. One report is open at a time, here or on the menu's page ----
  const RQ_WIDE = matchMedia("(min-width: 1180px)"), rqAway = new Set(); // `rqAway`: the lines the user put away in this page
  /** the report here may take the focus: the user's keyboard is in it already, or nowhere (it stood on a button that is drawn anew) */
  const rqMay = () => !(repPv ? repPv.dock : rqAt) || (!(repPv && repPv.quiet) && (document.activeElement === document.body || $("rq").contains(document.activeElement)));
  const rqWhat = (q) => { const w = repWord("whats", q.what); return w ? `: ${w.charAt(0).toLowerCase()}${w.slice(1)}` : ""; };
  /** the request's entry of the list, or what the request itself says */
  const rqRow = (q) => (rep && q.sig && rep.rows.find((x) => x.sig === q.sig)) || { sig: q.sig, kind: "user-report", about: { part: q.part, what: q.what }, last: q.at, state: q.state || "ready", asked: true };
  const rqBack = () => { if (current && !matchMedia("(pointer: coarse)").matches) term.focus(); }; // (a phone would open its keyboard)
  /** what waits here now, by the server's list; `id`: a request it just told of */
  async function rqLoad(id) {
    const n = ++repAsked; let r;
    try { r = await api("/api/reports"); if (((r.requests || []).length || (r.hints || []).length) && !repChoices) await api("/api/reports/choices").then((c) => { repChoices = c; }, () => {}); } catch { return; }
    const onPage = $("menu").open && menuPage === "reports", busy = !!repPv || repBusy || !$("rep-form").hidden || !!rqAt;
    repTook(n, r, busy); if (onPage && !busy) renderReports();
    const same = rqAt && rqs.find((x) => x.id === rqAt.id);
    if (rqAt && !repBusy && !rqAt.note && !repNote && !same) { if (repLate) { rep = repLate; repLate = null; } rqAt.note = rqElsewhere(rqAt.sig); repPv = null; rqDraw(); return; } // nothing here is to be posted any more
    if (same && !repBusy && !rqAt.note && !repNote && (same.sig !== rqAt.sig || !!same.same !== !!rqAt.same)) { await rqOpen(same, true); return; } // the question was answered on another page
    const q = id && !busy && current && RQ_WIDE.matches && !document.querySelector("dialog[open]") && rqs.find((x) => x.id === id && x.session === current.id);
    if (q) await rqOpen(q, true); else rqDraw(true);
  }
  /** what came of a request on another page: is it public now? */
  function rqElsewhere(sig) {
    const x = rep && rep.rows.find((y) => y.sig === sig), n = x && x.issue && x.issue.n, st = x && x.state;
    return { sig, sent: true, text: st === "sent" ? `Posted publicly${n ? ` as issue #${n}` : ""}, on another page of APAD.` : st === "commented" ? `Posted as a public comment${n ? ` on issue #${n}` : ""}, on another page of APAD.` : st === "private" ? "Sent privately to APAD's developer, on another page of APAD."
      : st === "queued" ? "You said yes on another page of APAD. It is posted publicly once GitHub can be reached." : st === "opened" ? "Opened on GitHub from another page of APAD. It is public only once it is submitted there." : "Not sent: you chose not to, on another page of APAD." };
  }
  async function rqOpen(q, quiet) {
    if (repLate) { rep = repLate; repLate = null; }
    rqAt = { ...q, note: null, err: "" }; repPv = null; repNote = null; rqAway.delete(q.id); if (!quiet) panel.show(false); // a phone's list of projects would lie over it
    if (q.state && q.text && !(q.found && !q.same)) rqDraw(); // it cannot be sent: the server says why
    else { const p = repPreview(q.sig, true, false, true, quiet); if (!quiet) $("rq").focus({ preventScroll: true }); await p; return; }
    if (!quiet) $("rq").focus({ preventScroll: true });
  }
  /** back to the line, or, where the matter is settled, to nothing */
  function rqShut() { rqAt = null; if (repPv && repPv.dock) repPv = null; repNote = null; if (rep) renderReports(); else rqDraw(); rqBack(); }
  /** the user's word on a request: "same", "none" = it is another problem, "close" = the answer was read */
  async function rqTell(q, act) {
    repBusy = true; if (rqAt) rqAt.err = ""; renderReports(); let a = null;
    try { a = await api("/api/reports/request", { method: "POST", body: JSON.stringify({ id: q.id, act }) }); }
    catch (e) {
      repBusy = false; if (e.message === "unauthorized") return null;
      if (repPv && repPv.sig === q.sig) { repPv.msg = artWhy(e); repPv.err = !repRefused(e); repPv.top = true; } else if (rqAt) { rqAt.err = artWhy(e); rqAt.errIs = repBad(e); }
      renderReports({ sig: q.sig, sel: ".rep-pv" }); return null;
    }
    repBusy = false; return a;
  }
  const rqFor = (sig) => { const l = rqs.filter((x) => x.sig === sig && x.found); return (rqAt && l.find((x) => x.id === rqAt.id)) || (repPv && repPv.q && l.find((x) => x.id === repPv.q.id)) || l[0]; };
  /** "Yes, the same problem": then comes the report of what APAD recorded */
  async function rqSame(sig) {
    const q = rqFor(sig), here = !!rqAt; if (!q || repBusy || (repPv && repEarly(repPv))) return;
    const a = await rqTell(q, "same"); if (!a) return;
    const n = a.request || { ...q, same: true }; repPv = null; if (here) rqAt = { ...n, note: null, err: "" }; await loadReports();
    if (here) await rqOpen(n, false); else await repPreview(sig, !n.state, false, false);
  }
  async function rqNone(sig) {
    const q = rqFor(sig), here = !!rqAt; if (!q || repBusy || (repPv && repEarly(repPv))) return;
    const a = await rqTell(q, "none"); if (!a) return;
    const n = a.request; repPv = null; rqAt = here && n ? { ...n, note: null, err: "" } : null; await loadReports();
    if (n && here) await rqOpen(n, false); else if (n && n.sig) await repPreview(n.sig, !n.state, false, false);
  }
  async function rqEnd() {
    const q = rqAt; if (!q || repBusy) return; if (q.note) { rqShut(); return; }
    if (rqs.some((x) => x.id === q.id) && !(await rqTell(q, "close"))) return;
    rqAt = null; await loadReports(); rqBack();
  }
  /** the one line: this session's request, others', or the question after a turn that perhaps asked for a report */
  function rqLine() {
    const here = current && current.id, left = rqs.filter((q) => !rqAway.has(q.id)).reverse(), mine = left.filter((x) => x.session === here), q = mine.find((x) => !x.state) || mine[0], waiting = repWaiting(), can = left.filter((x, i) => !x.state && waiting.some((w) => w.sig === x.sig) && left.findIndex((y) => y.sig === x.sig) === i), also = (o) => left.filter((x) => x.id === o.id || (o.sig && x.sig === o.sig)), put = (l) => () => { for (const x of l) rqAway.add(x.id); rqDraw(); rqBack(); };
    if (q) return { key: q.id, say: q.state ? "There is an answer to the report on APAD you asked for." : `The report on APAD you asked for is ready${rqWhat(q)}. Nothing is posted yet.`, go: q.state ? "Show it" : "Review", run: () => rqOpen(q, false), away: put(also(q)) };
    if (here && rqHints.some((h) => h.session === here)) return { hint: true, say: "Report a problem with APAD?", go: "Open the form", run: async () => { rqUnhint(here); openMenu("reports"); await repFormStart(); }, away: () => { rqUnhint(here); rqBack(); } };
    if (can.length > 1) return { key: can.map((x) => x.id).join(), say: `${waiting.length} reports on APAD that you asked for are ready. Nothing is posted yet.`, go: "Show them", run: () => openMenu("reports"), away: put(can.flatMap(also)) };
    if (left.length) { const o = can[0] || left[0], s = lastSessions.find((x) => x.id === o.session);
      return { key: o.id, say: o.state ? `${s ? `${s.name}: there` : "There"} is an answer to the report on APAD you asked for${rqWhat(o)}.` : `${s ? `${s.name}: the` : "The"} report on APAD you asked for is ready${rqWhat(o)}. Nothing is posted yet.`, go: o.state ? "Show it" : "Review", away: put(also(o)),
        run: s ? () => { attach(s); return rqOpen(o, false); } : async () => { openMenu("reports"); await loadReports(); if (o.sig) await repPreview(o.sig, !o.state || (o.found && !o.same)); } }; }
    return null;
  }
  function rqUnhint(session) { rqHints = rqHints.filter((h) => h.session !== session); rqDraw(); api("/api/reports/hint", { method: "POST", body: JSON.stringify({ session }) }).catch(() => {}); }
  /** `keep`: nothing of the report that is open here changed, so it is left as it stands */
  function rqDraw(keep) {
    if (rqAt && (!current || rqAt.session !== current.id)) { rqAt = null; if (repPv && repPv.dock) repPv = null; } // another session is shown
    const box = $("rq"), body = $("rq-body"), in_ = box.contains(document.activeElement), open = !!repPv && repPv.dock;
    if (rqAt && !open && repNote && repNote.sig === rqAt.sig) rqAt.note = repNote;
    if (rqAt && !open && !rqAt.note && !(rqAt.state && rqAt.text)) rqAt = null; // its report was opened elsewhere
    const line = rqAt ? null : rqLine(), was = document.body.classList.contains("rq-open");
    box.hidden = !rqAt && !line; document.body.classList.toggle("rq-open", !!rqAt); document.body.classList.toggle("rq-line", !!line);
    $("rq-line").hidden = !line; $("rq-open").hidden = !rqAt;
    if (line) { if ($("rq-say").textContent !== line.say) $("rq-say").textContent = line.say; $("rq-go").textContent = line.go; $("rq-go").onclick = line.run; $("rq-away").onclick = line.away; $("rq-away").title = line.hint ? "Close this line" : "Put this line away. The report stays under Menu, Problem reports"; $("rq-away").setAttribute("aria-label", $("rq-away").title); }
    if (!rqAt) body.replaceChildren(); else if (!(keep && was && body.firstChild)) {
      const q = rqAt, x = rqRow(q), ask = open && repPv.q, l = document.createElement("div"); l.className = "rep-row"; l.dataset.sig = q.sig;
      const d = ask ? "" : open || !q.note ? (x.about && !repSeen(x) ? repPart(x.about) : `Seen ${x.count} ${x.count === 1 ? "time" : "times"}, last ${repWhen(x.last)}`) : "";
      l.innerHTML = `${ask ? "" /* "You said" says it */ : `<h3 class="rep-t">${esc(repTitle(x))}</h3>`}${d ? `<p class="rq-d">${esc(d)}</p>` : ""}`;
      if (open || q.note) repUnder(l, x, true, open, q.note || repNote);
      else l.insertAdjacentHTML("beforeend", `<div class="rep-pv"><p class="rq-text">${esc(q.text)}</p>${x.issue ? `<p>${repIssue(x, `Open issue #${x.issue.n}`)}</p>` : ""}${q.err ? `<p class="rep-pv-msg ${q.errIs === "err" ? "err" : "top"}" role="status">${esc(q.err)}</p>` : ""}</div>`);
      if (!open) l.insertAdjacentHTML("beforeend", `<div class="row rq-end">${!q.note && ["fixed", "none"].includes(q.state) ? `<button type="button" class="rep-update primary">Open the Update page</button>` : ""}${q.note && x.state === "dismissed" ? `<button type="button" class="rep-undo">Undo</button>` : ""}<button type="button" class="rq-ok"${repBusy ? " disabled" : ""}>OK</button>${q.found && !q.note ? `<button type="button" class="rep-pv-none"${repBusy ? " disabled" : ""}>It is another problem</button>` : ""}</div>`);
      $("rq-hide").hidden = !open; $("rq-sub").textContent = ask ? "You asked for it in this session. One question first; nothing is posted by the answer." : open ? "You asked for it in this session. Nothing is posted until you press the button that says so." : "You asked for it in this session.";
      const at = $("rq-open").scrollTop; body.replaceChildren(l); $("rq-open").scrollTop = was ? at : 0;
    }
    if (in_ && !box.hidden && !box.contains(document.activeElement)) (body.querySelector(".rep-pv") || box).focus({ preventScroll: true }); // the user's place, not the terminal's
    termRests();
    const wait = repWaiting().length, news = (!wait && rqs.length > 0) || repOld(repLate || rep) && !(repLate || rep).consent.notNow; $("nav-reports").textContent = wait ? `${wait} ${wait === 1 ? "waits" : "wait"} for you` : news ? "something new to read" : "problems seen, reports sent"; $("nav-reports").className = wait || news ? "notes-warn" : "";
    showNotice();
  }
  new ResizeObserver(() => { document.body.style.setProperty("--rq-h", `${$("rq").offsetHeight}px`); }).observe($("rq"));
  $("rq-hide").onclick = rqShut; $("rq").addEventListener("keydown", (e) => { if (e.key === "Escape" && rqAt && !repBusy) { e.preventDefault(); e.stopPropagation(); if (repPv) rqShut(); else rqEnd(); } });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && (rqs.length || rqHints.length)) rqLoad(); }); // settled on another page meanwhile
  for (const m of [matchMedia("(max-width: 720px)"), RQ_WIDE]) m.addEventListener("change", () => rqDraw(true));
  window.apad.reportAsked = rqLoad; // tests
  $("rep-new-go").onclick = repFormStart; $("rep-form-go").onclick = repFormGo; $("rep-part").onchange = () => { repFlows(); repChosen(); }; $("rep-what").onchange = () => { repPrivate(); repChosen(); };
  $("rep-form-close").onclick = () => { repFormOpen(false); $("rep-new-go").focus(); };
  $("rep-form").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); $("rep-form-close").click(); } });
  $("rep-ask").onclick = () => repMode("ask", () => $("rep-state"), true); $("rep-agree").onclick = () => repAgree();
  let repNewOpen = false; $("rep-later-open").onclick = () => { repNewOpen = true; renderReports({ el: $("rep-agree") }); };
  $("rep-not-new").onclick = async () => {
    if (repBusy) return; const box = $("rep-msg"); box.textContent = ""; repNewOpen = false;
    try { await api("/api/reports/consent", { method: "POST", body: JSON.stringify({ text: repText(), not: true }) }); } catch (e) { if (e.message === "unauthorized") return; box.textContent = artWhy(e); box.className = repBad(e); }
    await loadReports({ el: $("rep-later-open") });
  };
  $("rep-notnow").onclick = () => { repCardOff = true; renderReports({ el: $("rep-turnon") }); };
  $("rep-turnon").onclick = () => { repCardOff = false; repCardAsked = true; renderReports({ el: $("rep-ask") }); };
  const repStop = async (btn) => { if (await ask("Stop problem reports? Nothing more is sent, and reports waiting to be sent are removed. Issues already sent stay on GitHub. The list here stays.", "Stop reporting", true)) repMode("off", () => $("rep-turnon")); else btn.focus(); };
  $("rep-stop").onclick = () => repStop($("rep-stop"));
  $("rep-ne-update").onclick = () => menuGo("update");
  $("rep-retry").onclick = () => loadReports();
  // the view's message area: one sentence, optionally the Sign-in & secrets button
  /** `act`: the button that helps: signin, again (Try again), list (all copies) */
  const artSay = (text, err = false, act = "", url = "") => { const m = $("artview-msg"); $("artview-card").className = err ? "art-note art-bad" : ""; $("artview-msg-text").textContent = text; $("artview-msg-act").hidden = !act && !url; $("artview-claude").hidden = !url; $("artview-claude").href = url || "#"; for (const k of ["signin", "again", "list"]) $(`artview-${k}`).hidden = k !== act; m.hidden = !text; };
  async function openArtifact(a, fromMenu) {
    $("artview-again").onclick = () => openArtifact(a, fromMenu); const name = a.title || (ART_FOLDER.test(a.folder || "") ? artName(a.folder) : "Published page"), gen = ++artGen, d = $("artview"), f = $("artview-frame"), gh = artGithub(a, fromMenu);
    artFromMenu = fromMenu;
    $("artview-title").textContent = name; // the list's title; a link this computer has no title for: what its folder is called
    f.hidden = true; f.onload = null; f.removeAttribute("src"); $("artview-tab").hidden = true; $("artview-tab").removeAttribute("href"); $("artview-note").hidden = true;
    $("artview-gh").hidden = !gh; if (gh) $("artview-gh").href = gh;
    artSay("Loading…");
    if (!d.open) d.showModal();
    $("artview-back").focus();
    if (!(ART_COMMIT.test(a.commit || "") || a.commit === "latest") || !ART_FOLDER.test(a.folder || "")) { $("artview-title").textContent = "Published page"; artSay("This link to a published page is cut short. Open the page from the list.", true, "list"); return; }
    try {
      const r = await api("/api/artifacts/view", { method: "POST", body: JSON.stringify({ commit: a.commit, folder: a.folder }) });
      if (gen !== artGen || !d.open) return;
      $("artview-tab").href = r.path; $("artview-tab").hidden = false;
      $("artview-note").textContent = `${gh ? "Open on GitHub: your private repository, only you and the people you add can open it. " : ""}Open in its own tab: the link works for one hour.`; $("artview-note").hidden = false;
      if (r.size === 0) { artSay("This copy is empty: the published page had no content.", true); return; }
      // the frame is shown once its page has loaded (until then: Loading…); the page's own content is out of the portal's reach
      f.onload = () => { if (gen !== artGen || !f.getAttribute("src")) return; f.hidden = false; artSay(""); };
      f.src = r.path;
    } catch (e) {
      if (gen !== artGen) return;
      if (e.message === "unauthorized") { artPending = a; d.close(); return; } // the login comes first; the copy opens after it
      const url = /^https:\/\/claude\.ai\//.test(a.url || "") ? a.url : "", sign = e.status === 404 && !!e.body && e.body.github === false, off = !!info.safety && info.safety.parts.pages.on === false; // the page itself is still on claude.ai, unless it was deleted there
      if (e.status === 404) { artSay(`“${name}” is not on this computer, and ${sign ? "without a GitHub sign-in APAD cannot look for it on GitHub" : "APAD could not get it from your private GitHub repository"}.${off ? " Copies on GitHub are switched off." : ""}`, true, sign ? "signin" : "again", url); return; }
      artSay(`“${name}” could not be opened. ${artWhy(e)}`, true, "again", url);
    }
  }
  $("artview-list").onclick = () => { $("artview").close(); openMenu("artifacts"); }; $("artview-signin").onclick = () => { $("artview").close(); openMenu("signin"); };
  // closing stops the page (its scripts end with the frame's document)
  $("artview").addEventListener("close", () => { artGen++; const f = $("artview-frame"); f.removeAttribute("src"); f.hidden = true; });
  $("artview-back").onclick = () => { const back = !artFromMenu; $("artview").close(); if (back) openMenu("artifacts"); };
  function artFromHash() {
    const m = /^#artifact=([^:]*):(.*)$/.exec(location.hash); if (!m) return false;
    history.replaceState(null, "", location.pathname + location.search); // the link is used once; a reload does not reopen it
    let folder = m[2]; try { folder = decodeURIComponent(folder); } catch {}
    artPending = { commit: m[1].toLowerCase(), folder };
    return true;
  }
  async function openPending() {
    const a = artPending; if (!a) return; artPending = null;
    let known = null;
    try { known = (await api("/api/artifacts")).artifacts.find((x) => x.folder === a.folder) || null; } catch (e) { if (e.message === "unauthorized") { artPending = a; return; } }
    openArtifact({ ...a, title: known ? known.title : "", github: known ? known.github : null, url: known ? known.url : null }, false);
  }
  artFromHash();
  addEventListener("hashchange", () => { if (artFromHash() && token) openPending(); });
  // D60: Create my daily APAD (development folder only)
  $("daily-tests").onclick = async () => { // E2E-02: the tests as a visible task, never a command for the user
    try { fit.fit(); const r = await api("/api/tasks/selftest", { method: "POST", body: JSON.stringify({ cols: term.cols, rows: term.rows }) }); $("menu").close(); attach(r.session);
      actionTopnote("APAD's own tests are running. When the last line says PASS, open the APAD menu and press Create my daily APAD again.", [{ label: "Open the APAD menu", run: () => { openMenu(); setInfo(info); } }]);
    } catch (e) { if (e.message !== "unauthorized") $("daily-msg").textContent = e.message; }
  };
  $("daily-go").onclick = async () => {
    $("daily-msg").textContent = "Checking…"; $("daily-go").disabled = true;
    try {
      const body = { target: $("daily-target").value };
      const c = await api("/api/daily", { method: "POST", body: JSON.stringify({ ...body, check: true }) });
      if (!(await ask(`Create the daily APAD in ${c.target} and move your settings, sign-in and sessions there?\nThis APAD stops while they move.${c.warnings.length ? " " + c.warnings.join(" ") : ""}`, "Create my daily APAD"))) { $("daily-msg").textContent = ""; return; }
      const r = await api("/api/daily", { method: "POST", body: JSON.stringify(body) });
      $("daily-msg").textContent = `Your daily APAD is being set up in ${r.target}. This page stops working in a moment; the daily APAD opens in a new tab by itself.`;
    } catch (e) { $("daily-msg").textContent = e.message; $("daily-tests").hidden = !e.body?.runTests; } finally { $("daily-go").disabled = false; }
  };
  // D77: Share APAD without my data — a clean copy (program + both runtimes, never PERSONAL); copying for yourself is a
  // plain copy of the folder. How a copy signs in on another computer is told in Sign-in & secrets.
  function copyUi() {
    const sec = personalParts.secrets || [], tok = sec.includes("Claude sign-in token"), key = sec.includes("Claude API key");
    $("copy-signin-text").textContent = tok ? "A copy of this folder signs in there by itself: it holds your portable sign-in token." : key ? "A copy of this folder uses your Claude API key there (billed per use)."
      : personalParts.claudeLogin ? "A copy of this folder signs in there by itself: your Claude sign-in is kept in this APAD folder." : "A copy of this folder asks you to sign in once there (a browser page). With a portable sign-in token it signs in by itself.";
    $("token-new").hidden = tok || key; if (!$("copy-msg").classList.contains("m-done")) { $("copy-go").textContent = "Make the copy"; $("copy-go").className = "primary"; }
  }
  async function loadPlaces() { // removable drives, one click each (the field stays editable)
    const row = $("copy-places"); row.replaceChildren(); let r; try { r = await api("/api/copy/places"); } catch { row.hidden = true; return; }
    for (const pl of r.places || []) row.append(btn("fix", `Use the drive “${esc(pl.label)}”`, "Puts the copy in a folder named APAD on this drive", () => { $("copy-target").value = pl.path; $("copy-target").dispatchEvent(new Event("change")); }));
    row.hidden = !(r.places || []).length;
  }
  const lastPart = (t) => String(t).replace(/[\\/]+$/, "").split(/[\\/]/).pop() || t;
  $("copy-target").onchange = async () => { const v = $("copy-target").value.trim(); $("copy-where").textContent = ""; if (!v) return;
    try { const r = await api("/api/copy", { method: "POST", body: JSON.stringify({ target: v, check: true }) }); $("copy-where").textContent = r.warnings.join(" "); } catch (e) { $("copy-where").textContent = e.message; } };
  $("copy-go").onclick = () => copyGo();
  async function copyGo(end) {
    if (!end && !$("copy-target").value.trim()) { $("copy-msg").textContent = "Choose a folder for the copy first."; $("copy-target").focus(); return; }
    $("copy-msg").className = "dim"; $("copy-msg").textContent = "Making the copy…"; $("copy-go").disabled = true;
    try {
      const r = await (end || api("/api/copy", { method: "POST", body: JSON.stringify({ target: $("copy-target").value.trim() }) }));
      const parts = String(r.target).replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean), where2 = parts.slice(-2).join(" › ");
      $("copy-msg").className = "m-done"; $("copy-msg").innerHTML = `<b>The copy is ready</b> in ${esc(where2)} (${esc(r.files)} files).<br>It holds APAD only, nothing of yours. ${(() => { const miss = r.warnings.map((w) => /^The runtime for (\S+) is not in this APAD folder yet/.exec(w)).filter(Boolean).map((m) => m[1]); return miss.length ? `It starts on ${["Linux", "Windows"].filter((x) => !miss.includes(x)).join(" and ") || "neither system yet"}; on ${esc(miss.join(" and "))} it needs internet the first time it starts there.` : "It starts on Linux and Windows."; })()}<br>Next: give the folder to the other person. They double-click APAD (Linux) or Start APAD (Windows) in it and sign in with their own Claude account. On a USB stick, eject it in your file manager before you unplug it.${r.warnings.filter((w) => !/^The runtime for \S+ is not in this APAD folder yet/.test(w)).length ? "<br>" + esc(r.warnings.filter((w) => !/^The runtime for \S+ is not in this APAD folder yet/.test(w)).join(" ")) : ""}<div class="row"><button type="button" id="copy-open">Open the folder</button></div>`;
      $("copy-open").onclick = async () => { try { await api("/api/copy/open", { method: "POST" }); } catch (e) { $("copy-where").textContent = e.message; } };
      $("copy-places").hidden = true;
      $("copy-msg").title = r.target; $("copy-go").textContent = "Make another copy"; $("copy-go").className = ""; $("copy-msg").scrollIntoView({ block: "nearest" });
    } catch (e) { $("copy-msg").className = "err"; $("copy-msg").textContent = e.message; } finally { $("copy-go").disabled = false; }
  }
  $("token-new").onclick = () => { $("token-explain").hidden = false; $("token-new").hidden = true; $("token-go").focus(); };
  $("token-cancel").onclick = () => { $("token-explain").hidden = true; copyUi(); };
  $("token-save").onclick = async () => { const v = $("token-paste").value.trim(); if (!v) { $("token-msg").textContent = "Paste the token first."; return; }
    try { await api("/api/secrets", { method: "POST", body: JSON.stringify({ key: "oauth_token", value: v }) }); $("token-paste").value = ""; $("token-msg").textContent = "✓ Saved. A copy of this folder now signs in by itself."; loadSecrets(); await loadPersonal(); }
    catch (e) { if (e.message !== "unauthorized") $("token-msg").textContent = e.message; } };
  $("token-go").onclick = async () => {
    // a visible task session (Claude Code's own setup-token); the token is pasted by the user — never scraped
    try { fit.fit(); const r = await api("/api/tasks/setup-token", { method: "POST", body: JSON.stringify({ cols: term.cols, rows: term.rows }) }); $("menu").close(); attach(r.session);
      actionTopnote("Finish the sign-in page in your browser (press Authorize). It works only while this session runs — leave it running. If the page then shows a code instead of coming back here, copy the code, paste it into this terminal and press Enter. When the token is printed, copy it, then paste it in APAD menu → Sign-in &amp; secrets → Portable sign-in token.", [{ label: "Open Sign-in & secrets", run: () => { openMenu("signin").then(() => setTimeout(() => { const i = $("secret-oauth_token"); if (i) i.focus(); }, 300)); setInfo(info); } }]);
    } catch (e) { if (e.message !== "unauthorized") alert(e.message); }
  };
  $("menu-close").onclick = () => $("menu").close();
  // D76: plain names for the checks; problems first with their fix, the passed ones folded away; long paths shortened
  const HEALTH_NAME = { apad: "This APAD", bun: "APAD's runtime", claude: "Claude Code", features: "Claude Code features", "sign-in": "Claude sign-in", "first run": "Claude Code first start", "claude cfg": "Claude Code's own files",
    usage: "Plan usage", "login dir": "Folder of Claude's sign-in", "claude hud": "Claude HUD", git: "Git", gh: "GitHub tools", python: "Python", playbook: "Playbook", "git id": "Your name on saved work",
    config: "Settings", projects: "Projects folder", state: "Saved sessions", secrets: "Privacy of your secrets", systems: "Use this folder on another system", "old claude": "Old Claude Code copy", "problem reports": "Problem reports" };
  const pathTail = (m) => "…" + (m.match(/[\\/][^\\/]+[\\/]?$/) || [m])[0];
  const shortPaths = (t) => String(t).replace(/\((?:[A-Za-z]:[\\/]|~?\/)[^)]*\)/g, (m) => "(" + pathTail(m.slice(1, -1)) + ")").replace(/(?:[A-Za-z]:[\\/]|~?\/)[^\s,;:()"']*(?:[\\/][^\s,;:()"']+)+/g, pathTail);
  // a settings problem as one plain sentence: no file name, no line number, no "change it in the menu you are in"
  const plainDetail = (t) => shortPaths(String(t).replace(/^.*?\.md: (?:\S*\.md )?line \d+: /, "").replace(/ — change or remove it in APAD menu → Settings$/, "").replace(/^the /, "The "));
  // D79 Health → Advanced: which Bun runs, what the folder carries for each system, what waits for the next start
  function runtimeLine(rt) {
    const el = $("health-rt"); if (!rt || !rt.running) { el.hidden = true; return; }
    const t = [`APAD's runtime (the program APAD itself runs on, called Bun): version ${rt.running} is running.`];
    const vv = (x) => (x === "?" ? "a copy (its version is not noted yet)" : "version " + x);
    if (rt.linux && rt.windows) t.push(rt.linux === rt.windows && rt.linux !== "?" ? `This folder carries version ${rt.linux} for Linux and for Windows.` : `This folder carries ${vv(rt.linux)} for Linux and ${vv(rt.windows)} for Windows.`);
    else t.push(`This folder carries ${rt.linux ? vv(rt.linux) + " for Linux" : rt.windows ? vv(rt.windows) + " for Windows" : "no runtime of its own yet"}.`);
    if (rt.next) t.push(`Version ${rt.next} is downloaded and checked; APAD switches to it the next time it starts.`);
    else if (rt.rejected && rt.rejected === rt.pinned) t.push(`Version ${rt.rejected} did not pass APAD's own check on this computer, so APAD stays on ${rt.running}. Nothing to do: a later APAD update brings another one.`);
    else if (rt.pinned && rt.pinned !== rt.running) t.push(`This APAD was tested with version ${rt.pinned}; it gets it by itself when this computer is online, and uses it from the start after that.`);
    if (rt.previous) t.push(`The version before (${rt.previous}) is kept in this folder: if a newer one ever fails to start, APAD goes back to it by itself.`);
    el.textContent = t.join(" "); el.hidden = false;
  }
  let healthAt = 0; // the list stays between openings for a minute (a check takes seconds, on Windows longer)
  let healthGen = 0;
  let healthFix = false; // the list names a file of Claude Code's own
  /** `quiet`: the list stands until the answer is there */
  async function loadHealth(quiet = false) {
    const gen = ++healthGen; // a second check started meanwhile (Check again, a reopening) owns the list
    const ul = $("health"), okUl = $("health-ok"), inFix = () => ul.contains(document.activeElement) && /^fix:/.test(document.activeElement.dataset.k || ""); let had = false;
    if (!quiet) { ul.replaceChildren(); okUl.replaceChildren(); }
    $("health-recheck").disabled = !quiet; /* disabled, it would lose the focus */ $("health-sum").textContent = "Checking… (a few seconds)"; $("health-sum").className = "m-lead h-busy"; $("nav-health").textContent = "checking…"; $("nav-health").className = ""; $("health-ok-box").hidden = $("health-opt-box").hidden = $("health-again").hidden = true;
    try {
      const r = await api("/api/health");
      if (gen !== healthGen) return;
      had = inFix(); ul.replaceChildren(); okUl.replaceChildren();
      const optUl = $("health-opt"), needs = []; optUl.replaceChildren(); let bad = 0, warn = 0, ok = 0, slow = 0, idle = 0, stops = 0, settings = false;
      for (const x of [...unsaved().map((u) => ({ name: "state", ok: false, detail: u.why, says: u })), ...r.results]) {
        const l = li("h-" + (x.ok === true ? "ok" : x.optional ? "opt" : x.ok === "warn" ? "warn" : "fail")); l.dataset.check = x.name;
        const gone = /^folder:(.+)/.exec(x.fix || "");
        const t = document.createElement("span"); const name = gone ? missingText(gone[1]) : x.says ? x.says.head : HEALTH_NAME[x.name] || x.name;
        const det = gone ? missingWhere(gone[1]) : x.says ? x.says.more : plainDetail(x.detail).replace(new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " (is )?", "i"), ""); // D100: "Git git version 2.55" read "Git Git version"
        t.innerHTML = `<b>${x.ok === true ? "✓ " : x.optional ? "" : x.ok === "warn" ? "! " : "✗ "}${esc(name)}${gone || x.says ? "" : ":"}${x.slow ? " slow to answer." : ""}</b> <span class="h-d">${esc(x.slow ? det.replace(/^slow to answer\. /, "") : det)}</span>`; t.title = x.detail; l.append(t);
        if (/^apad:/.test(x.fix || "") && x.ok !== true) { settings = true; l.replaceChildren(fixSpot("health", null, x.fix, { own: x.own, problem: claudeFile(x.detail) })); }
        else if (x.fix && x.ok !== true) {
          const ix = x.fix.indexOf(":"), kind = ix < 0 ? x.fix : x.fix.slice(0, ix), rest = ix < 0 ? "" : x.fix.slice(ix + 1), [a, b] = rest.split(":");
          if (kind === "folder") l.append(btn("fix", FOLDER_DO, "Choose the folder that holds your projects", () => chooseFolder(rest)));
          else if (kind === "claude-use") l.append(btn("fix", "Use this one", "Use the Claude Code found at " + rest, async () => { try { await api("/api/claude/use", { method: "POST", body: JSON.stringify({ path: rest }) }); setTimeout(loadHealth, 3000); } catch (e) { alert(e.message); } }));
          else if (kind === "claude-skip-onboarding") l.append(btn("fix", "Skip them", "A copy of Claude Code's settings file is kept", async () => { if (!(await ask("Skip Claude Code's first questions? APAD notes in Claude Code's own settings that they were answered, and keeps a copy of that file.", "Skip them"))) return; try { await api("/api/claude/skip-onboarding", { method: "POST" }); loadHealth(); } catch (e) { if (!skipRefused(e)) alert(e.message); } }));
          else if (kind === "claude-config-dir") l.append(btn("fix", "Make a new one", "Makes the folder where Claude keeps its sign-in", async () => { try { await api("/api/claude/config-dir", { method: "POST" }); loadHealth(); } catch (e) { alert(e.message); } }));
          else if (kind === "hud") l.append(btn("fix", "Set up Claude HUD…", "Claude HUD: see what APAD would change, then let it", () => openHud()));
          else if (kind === "helper-settings" || kind === "helper" || rest === "settings") l.append(btn("fix", "Go to Settings", "Open Settings", () => menuGo("settings")));
          else if (kind === "task") { const tk = tasks.find((q) => q.id === a); l.append(btn("fix", tk ? esc(tk.action || tk.title) + "…" : "Fix…", tk ? tk.title : "Fix: " + a, () => confirmTask(a))); }
          else if (kind === "form" && a === "git-identity") l.append(btn("fix", "Set name and e-mail…", "Set the name and e-mail for commits", () => showGitId(b)));
          else if (kind === "form" && a === "update") l.append(btn("fix", "Go to Update", "Open Update", () => menuGo("update")));
          else if (kind === "form" && a === "secrets") l.append(btn("fix", "Go to Sign-in & secrets", "Open Sign-in & secrets", () => openKeys()));
        }
        if (x.slow) { slow++; l.dataset.slow = "1"; }
        if (x.ok === true) { ok++; okUl.append(l); } else if (x.optional) optUl.append(l); else { if (x.slow) {} else if (x.ok === false && l.querySelector(".prob")) stops++; else if (x.ok === false) bad++; else if (l.querySelector(".fix, .fix-part")) warn++; else idle++; /* nothing to press: said in its line, and not counted */ needs.push([l.querySelector(".prob") ? 0 : x.slow ? 3 : x.ok === false ? 1 : 2, l]); }
      }
      ul.append(...needs.sort((a, b) => a[0] - b[0]).map(([, l]) => l)); // the block first, then what does not work, then what is to be looked at
      healthFix = settings; if (!settings) { const said = fixSpot("health", null, ""); if (said) { const l = li("h-ok"); l.append(said); ul.prepend(l); } } // the line is gone, what the press came to is not
      runtimeLine(r.runtime);
      const n = bad + warn + stops, tone = bad ? "h-sum-bad" : warn || slow || stops ? "h-sum-warn" : "h-sum-ok"; // what is optional never counts: green when all that is needed works
      const late = !slow ? "" : `${slow === 1 ? "1 program is" : `${slow} programs are`} slow to answer. Nothing to install: choose Check again in a moment.`; // every slow row counts here, an optional one too, and none as "does not work"
      $("health-again").hidden = !slow;
      $("health-sum").textContent = !n ? late || (idle ? "What APAD could check works." : "Everything needed works.") : `${stops ? `No session can start now${bad || warn ? ". " : ""}` : ""}${[bad && (bad === 1 ? "1 thing does not work" : `${bad} things do not work`), warn && (bad ? `${warn} to look at` : `${plural(warn, "thing")} to look at`)].filter(Boolean).join(", ")}.` + ((!bad || [...ul.children].every((l) => l.dataset.slow || !l.matches(".h-fail") || l.querySelector(".fix, .fix-part"))) ? (n === 1 ? (stops ? "" : " It has a button to fix it.") : " Each has a button to fix it.") : "") + (late && " " + late);
      $("health-sum").className = "m-lead " + tone; $("health-opt-box").hidden = !optUl.children.length;
      $("nav-health").textContent = [n && `${plural(n, "thing")} to check`, slow && `${slow} slow to answer`].filter(Boolean).join(", ") || "all is well";
      $("nav-health").className = bad ? "notes-bad" : warn || stops ? "notes-warn" : ""; healthAt = Date.now();
      $("health-ok-sum").textContent = `Show the ${ok} check${ok === 1 ? "" : "s"} that passed`; $("health-ok-box").hidden = !ok;
    } catch (e) { ul.replaceChildren(); const l = li("h-fail"); l.textContent = e.message; ul.append(l); $("health-sum").textContent = "The health check could not run."; }
    finally { if (gen === healthGen) { $("health-recheck").disabled = false; if (had) (ul.querySelector('[data-k^="fix:"]') || $("health-recheck")).focus({ preventScroll: true }); } } // D100: no second run while one runs
  }
  $("health-recheck").onclick = $("health-again-go").onclick = () => { fixFresh("health", null); loadHealth(); };
  // a task (a fixed command run as a visible session): a focused modal says what it does; the command only under "Show details"
  async function confirmTask(id, as = "") {
    if (!tasks.length) await loadTasks();
    const t = tasks.find((x) => x.id === id); if (!t) return;
    pendingTask = t;
    $("task-title").textContent = t.title; $("task-desc").textContent = t.description + (as ? ` Sign in there as ${as}.` : ""); $("task-line").textContent = t.line; // exactly what will run
    $("task-run").textContent = t.action || "Start"; $("task-run").className = /^remove-/.test(t.id) ? "primary danger" : "primary"; /* a deletion looks like every other deletion */ $("task-confirm").querySelector("details").open = false;
    if (!$("task-confirm").open) $("task-confirm").showModal();
    $("task-run").focus();
  }
  $("task-cancel").onclick = () => { $("task-confirm").close(); pendingTask = null; };
  $("task-run").onclick = async () => {
    if (!pendingTask) return;
    try { fit.fit(); const r = await api(`/api/tasks/${pendingTask.id}`, { method: "POST", body: JSON.stringify({ cols: term.cols, rows: term.rows }) }); $("task-confirm").close(); if ($("menu").open) $("menu").close(); attach(r.session); }
    catch (e) { if (e.message !== "unauthorized") $("task-desc").textContent = e.message; }
  };
  for (const b of document.querySelectorAll("#menu [data-task]")) b.addEventListener("click", () => confirmTask(b.dataset.task));
  let gitScope = "playbook";
  function showGitId(scope) {
    // the box is set anew each time: ticked only for the projects' sake (a form opened before leaves nothing behind)
    const projects = scope === "projects"; gitScope = projects ? "playbook" : scope || "playbook"; $("gitid-global").checked = projects;
    $("gitid-scope").textContent = projects ? "Name and e-mail saved with every change on this computer, also in your projects (the rules updates record themselves with them)." : gitScope === "playbook" ? "Name and e-mail for commits in the playbook (this repository only, unless you tick the box)." : "Name and e-mail for commits in the APAD folder.";
    $("gitid").hidden = false; $("gitid-msg").textContent = ""; $("gitid-name").focus();
  }
  $("gitid-cancel").onclick = () => { $("gitid").hidden = true; };
  $("gitid").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/git-identity", { method: "POST", body: JSON.stringify({ scope: $("gitid-global").checked ? "global" : gitScope, name: $("gitid-name").value, email: $("gitid-email").value }) });
      $("gitid").hidden = true; loadHealth();
      if ($("gitid-global").checked) api("/api/project-update/check", { method: "POST", body: "{}" }).then(setRules).catch(() => {}); // projects that waited for it go on at once
    } catch (err) { if (err.message !== "unauthorized") $("gitid-msg").textContent = err.message; }
  });
  $("menu-restart").onclick = () => restartApad();
  $("menu-stop").onclick = async () => {
    const live = lastSessions.filter((s) => s.running).length;
    if (!(await ask(`Stop APAD?${live ? ` ${live} running session${live > 1 ? "s" : ""} will pause; you can resume ${live > 1 ? "them" : "it"} after the next start.` : ""} After this it can be started again only at the computer that runs APAD: ${$("stopped-how").textContent.replace(/^To start it again, /, "")}`, "Stop APAD", true))) return;
    try { await api("/api/stop", { method: "POST" }); } catch {}
    $("menu").close(); stoppedOnPurpose = true; detach();
    $("stopped").hidden = false;
  };
  let stoppedOnPurpose = false;
  async function loadIntegration() {
    try {
      const r = await api("/api/integration");
      $("int-autostart").checked = r.autostart; $("int-menu").checked = r.menu;
      $("int-kind").textContent = r.autostartKind === "startup" ? "when you sign in to Windows; it waits in the background" : "when you log in; it waits in the background, ready for the browser";
      $("int-msg").replaceChildren();
      if (r.moved || r.broken) {
        const t = document.createElement("span");
        t.textContent = r.moved ? `This APAD folder moved (it was at ${r.moved.from}); its start/menu entries still point there. ` : "Some APAD entries on this computer are missing. ";
        $("int-msg").append(t, covExcept("only when this computer's APAD entries point to another APAD folder", btn("fix", "Repair", "Point the entries at this folder", async () => { try { await api("/api/integration", { method: "POST", body: JSON.stringify({ repair: true }) }); } catch (e) { alert(e.message); } loadIntegration(); })));
      }
    } catch {}
  }
  for (const [id, feature] of [["int-autostart", "autostart"], ["int-menu", "menu"]]) {
    $(id).addEventListener("change", async () => {
      try { await api("/api/integration", { method: "POST", body: JSON.stringify({ feature, on: $(id).checked }) }); $("int-msg").textContent = $(id).checked ? "Added." : "Removed."; }
      catch (e) { $("int-msg").textContent = e.message; $(id).checked = !$(id).checked; }
    });
  }
  // ---- R14 Claude HUD: dialog (changes listed before anything happens), Watch, Undo ----
  let hudBannerHidden = false, hudShown = null;
  function watchHud() { const t = lastSessions.find((s) => s.mode === "task" && s.taskId === "hud" && s.running); if (t) attach(t); }
  async function hudAction(what, body) {
    try { const r = await api(`/api/hud/${what}`, { method: "POST", body: JSON.stringify(body || {}) }); if ($("hud").open) $("hud").close(); if (r.session) { const t = lastSessions.find((s) => s.id === r.session.id) || r.session; attach(t); } else refresh(); }
    catch (e) { if (e.message !== "unauthorized") { $("hud-msg").textContent = e.message; if (/situation changed/.test(e.message)) openHud(); } }
  }
  async function openHud() {
    let h; try { h = await api("/api/hud"); } catch (e) { alert(e.message); return; }
    hudShown = h; $("hud-msg").textContent = ""; $("hud-text").textContent = h.fix ? "" : h.text || ""; $("hud-text").hidden = !!h.fix;
    const changes = h.state === "adjust" || (h.state === "blocked" && h.reasons.includes("choice")) || (h.state === "blocked" && h.changes.length) || h.state === "install" ? h.changes : [];
    $("hud-changes").replaceChildren(...changes.map((t) => { const l = li(); l.textContent = t; return l; })); $("hud-changes-box").hidden = !changes.length;
    fixFresh("hud", null); $("hud-fix").replaceChildren(...[fixSpot("hud", null, h.fix, { own: (((info.claude || {}).settingsFix) || {}).own, problem: { ...claudeFile((info.claude || {}).settingsIssue), title: "Claude HUD is not set up", text: h.text || "" } })].filter(Boolean));
    const choiceOff = h.state === "blocked" && h.reasons[0] === "choice";
    $("hud-go").hidden = !changes.length || h.running;
    $("hud-go").textContent = h.state === "adjust" || (h.state === "blocked" && h.reasons.includes("choice") && !choiceOff) ? "Adjust now" : h.state === "install" || choiceOff ? "Install Claude HUD" : "Try again";
    $("hud-leave").hidden = h.state !== "adjust"; $("hud-undo").hidden = !h.undo;
    if (!$("hud").open) $("hud").showModal();
  }
  $("hud-close").onclick = () => $("hud").close();
  $("hud-leave").onclick = () => hudAction("leave");
  $("hud-undo").onclick = async () => { if (await ask("Undo the last Claude HUD change? APAD puts back what it changed.", "Undo the change")) hudAction("undo"); };
  $("hud-go").onclick = () => { const h = hudShown; if (!h) return; const adjust = h.state === "adjust" || (h.state === "blocked" && h.reasons.includes("choice") && h.reasons[0] !== "choice"); hudAction(adjust ? "adjust" : "install", adjust ? { plan: h.plan } : {}); };
  // D60 update core: Update from a folder… → the new version is copied and checked → Restart to update; Go back
  // The question names the version and says when it is the running or an older one; the staged copy it named goes along,
  // and the server refuses when another one is ready by then.
  const verName = (v) => (v && v !== "unknown" ? `version ${v}` : "");
  const nothingToDo = (s) => s.relation === "same" && !(s.changed + s.added + s.removed);
  const goLabel = (s) => (s.relation === "older" ? "Put the older version in" : s.relation === "same" ? "Repair program files" : "Restart to update");
  let updating = 0; // since when this page waits for the server an update or undo starts
  const alivePid = async () => { try { const r = await fetch("/api/alive", { cache: "no-store" }); return r.ok ? (await r.json()).pid : 0; } catch { return 0; } };
  // it was not started: why, and the one button that goes on with what is ready now
  function updateFailed(what, e) {
    if (e.message === "unauthorized") return;
    const s = e.body && e.body.staged, v = s && esc(verName(s.version) || "another version");
    const now = s ? ` Now ${v} is ready${s.relation === "older" ? ", which is older than this APAD" : s.relation === "same" ? ", the one this APAD already is" : ""}. APAD restarts to put it in.` : "";
    const clear = () => { updOwn = null; setInfo(info); };
    // `id`: another copy of the same version reads the same, but its button must be drawn anew
    updOwn = { head: what === "undo" ? "Going back not started" : "Update not started", kind: "warn", id: s ? s.id : "", html: esc(e.message) + now, actions: [...(s ? [{ label: s.relation === "older" || s.relation === "same" ? goLabel(s) : `Update to ${verName(s.version) || "that version"}`, run: () => sendUpdate("apply", s.id, verName(s.version)) }] : []), { label: s ? "Not now" : "OK", quiet: !!s, run: clear }] };
    $("menu").close(); loadUpdateCore(); setInfo(info);
  }
  let updSending = false; // a second press while the server still checks the copy asks nothing again
  async function sendUpdate(what, id, to) {
    if (updSending) return; updSending = true;
    const old = await alivePid();
    try { await api(`/api/update/${what}`, { method: "POST", body: JSON.stringify({ id }) }); } catch (e) { updateFailed(what, e); return; } finally { updSending = false; }
    updating = Date.now(); info.update = null; offer = null;
    updOwn = { head: what === "undo" ? "Going back" : "Updating APAD", kind: "busy", html: `APAD restarts to put ${esc(to || "the new version")} ${what === "undo" ? "back" : "in place"}. This page comes back by itself; that can take a few minutes.`, actions: [] };
    $("menu").close(); setInfo(info);
    loadWhenBack(old);
  }
  async function updateCoreGo(what) {
    const live = lastSessions.filter((s) => s.running).length;
    let c; try { c = await api("/api/update/core"); } catch (e) { updateFailed(what, e); return; }
    const s = c.staged, undo = what === "undo", to = undo ? c.last && verName(c.last.fromVersion) : s && verName(s.version);
    const q = undo ? `${updBack(c.last)}? APAD restarts.`
      : !s ? "" // nothing is ready any more: the server says why, without a question first
      : s.relation === "older" ? `${to ? `Version ${s.version}` : "The version that is ready"} is older than this APAD (${verName(c.version) || "no version number"}). Restart APAD now to go back to the older version?`
      : s.relation === "same" ? `Restart APAD now to put its program files in again? That repairs them. Version ${s.version} is the version this APAD already is.`
      : `Restart APAD now to update to ${to || "the new version"}?`;
    if (q && !(await ask(`${q}${live ? ` ${live} running session${live > 1 ? "s" : ""} will pause; you can resume ${live > 1 ? "them" : "it"} afterwards.` : ""}`, undo ? updBack(c.last) : goLabel(s)))) return;
    await sendUpdate(what, undo ? c.last && c.last.at : s ? s.id : undefined, to);
  }
  function stagedText({ staged: s, version }) {
    const files = `${s.changed} changed, ${s.added} new, ${s.removed} removed files`;
    if (s.relation === "same") return s.changed + s.added + s.removed ? `Version ${s.version} is the version this APAD already is, but some program files differ (${files}). Choose Repair program files to put them right.`
      : `Version ${s.version} is the version this APAD already is, with the same program files: there is nothing to update.`;
    if (s.relation === "older") return `Version ${s.version} is older than this APAD (version ${version}). Choose Put the older version in to go back to it (${files}).`;
    return `Version ${s.version} is ready (${files}). Restart to update.`;
  }
  let updCore = null, updAsked = null, updTrouble = null, updAsks = false; // what this copy says about its updates; GitHub's last answer ({at, newest}); why the last check or download came to nothing ({load, text}); a check runs
  const updName = (v) => (v && v !== "unknown" ? v : ""), updBack = (l) => `Go back to ${updName(l && l.fromVersion) || "the previous version"}`; // one name for it everywhere
  const agoWords = (ms) => { const m = Math.floor(ms / 60000), say = (n, w) => `${n} ${w}${n === 1 ? "" : "s"} ago`; return m < 1 ? "just now" : m < 60 ? say(m, "minute") : m < 1440 ? say(Math.floor(m / 60), "hour") : say(Math.floor(m / 1440), "day"); };
  /** The states of the Update page, the first that holds: what the top line says (`time`: with the time of the check), the menu's
   *  line, `why` (a trouble), what counts for the decision (`also`), and `lead`: the one filled button (`calm`: not filled, it cannot
   *  work now). `check`: Check for updates is there, `ask`: and leads, since nothing is known. `still`: nothing else is offered now. */
  function updState() {
    const c = updCore || {}, s = c.staged, l = c.last || {}, v = updNext && updNext.version, mine = c.version ? `, you have ${c.version}` : "", from = updName(l.fromVersion) || "the previous version", x = updTrouble, off = !!x && !!x.offline;
    const go = !!s && !nothingToDo(s) && (!v || s.version === v), rolled = l.state === "rolledback", retry = rolled && go && s.id === (l.stagedId || undefined); // an older copy that is ready is offered under Advanced only
    const last = `The ${updName(l.version) ? `update to ${l.version}` : "last update"}`, not = `${last} was not installed`, menu = rolled ? "the last update was not installed" : "", apply = () => updateCoreGo("apply"), also = updNext ? updNext.also : "";
    const reason = !x ? "" : off ? "This computer has no connection to GitHub. Connect it, then try again." : x.text, why = x ? (x.load || (!v && !go && !rolled) ? reason : `Could not check again. ${reason}`) : rolled ? `${not}. ${updWhy(l.error, false)}` : "";
    if (c.interrupted) { const back = l.kind === "undo";
      return { key: "interrupted", say: back ? `Going back to ${updName(l.version) || "the previous version"} did not finish` : `${last} did not finish`, menu: "the last update did not finish", still: true, lead: ["Restart APAD", restartApad], why: updStuck(l.error || back ? c.interrupted : "", l.fromVersion) }; }
    if (releaseRuns) return { key: "downloading", say: v ? `${v} is out${mine}` : "A new version is out", menu: "downloading…", still: true, news: true, rests: true, also, lead: [`Downloading${updNext && updNext.size ? ` ${(updNext.size / 1e6).toFixed(1)} MB` : ""}…`] };
    if (c.busy) return { key: "busy", say: "The last update is being finished", menu: "being finished", still: true, note: "This takes a moment." };
    if (retry) return { key: "rolledback", say: not, menu, why: x ? why : updWhy(l.error, true), check: true, lead: ["Retry", apply] };
    if (go) return { key: "ready", say: s.relation === "same" ? "Some program files need a repair" : `${s.version || "Another version"} is ready${mine}`, menu: menu || (s.relation === "same" ? "program files need a repair" : "ready to restart"), why, check: true, lead: [goLabel(s), apply], also, note: "Your settings and sign-in stay as they are." };
    if (v) return { key: x && x.load ? "failed" : "out", say: x && x.load ? `${v} was not downloaded${mine}` : `${v} is out${mine}`, time: !x || !x.load, menu: menu || "a new version is out", why, check: true, calm: off, lead: ["Download", () => releaseNote()], also, note: x ? "" : "Downloading changes nothing yet." };
    if (rolled) return { key: "rolledback", say: not, menu, why: x ? why : updWhy(l.error, false), check: true, ask: !off };
    if (x) return { key: "offline", say: `Could not check for updates${mine}`, time: true, menu: menu || "could not check", why, check: true };
    const own = !updCore && !info.devFolder ? "" : c.version ? `This APAD is version ${c.version}` : info.devFolder ? "This is a development copy" : "This APAD has no version number";
    if (updAsked && updAsked.newest) return { key: "newest", say: `You have the newest version${c.version ? `, ${c.version}` : ""}`, time: true, menu: "up to date", check: true };
    return { key: info.devFolder ? "development" : "unknown", say: own, time: true, menu: info.devFolder ? "a development copy" : updAsked ? `checked ${agoWords(Date.now() - updAsked.at)}` : "", check: true, ask: !updAsked };
  }
  /** Whatever changed a state calls this: a check, GitHub's answer on an open page, a download from here or from the note at the top. */
  function drawUpd() {
    const st = updState(), lead = $("upd-lead"), check = $("upd-check"), git = ["upd-go", "upd-stash", "upd-session"].some((i) => !$(i).hidden), at = updAsked ? updAsked.at : updTrouble && updTrouble.at;
    const time = st.time && at ? `${updTrouble ? "Last answer from GitHub" : "Checked"} ${agoWords(Date.now() - at)}` : "";
    $("update-sec").dataset.state = st.key; if ($("upd-say").textContent !== `${st.say} ${time}`) $("upd-say").replaceChildren(newsMk("b", st.say), " ", newsMk("span", time)); /* read out only when it changed */ $("nav-update").textContent = st.menu || (updCore && updCore.version ? `version ${updCore.version}` : "not checked yet"); $("nav-update").className = /^the last update/.test(st.menu || "") ? "notes-bad" : "";
    $("upd-why").textContent = st.why || ""; $("upd-why").hidden = !st.why;
    lead.hidden = !st.lead; if (st.lead) { lead.textContent = st.lead[0]; lead.onclick = st.rests ? null : st.lead[1]; lead.setAttribute("aria-disabled", String(!!st.rests)); lead.className = st.rests ? "busy" : st.calm ? "" : "primary"; } // not `disabled`: the keyboard keeps its place
    check.hidden = !st.check; check.textContent = updAsks ? "Checking…" : "Check for updates"; check.setAttribute("aria-disabled", String(updAsks)); check.className = updAsks ? "busy" : st.ask && !git ? "primary" : "";
    $("upd-also").textContent = st.also || ""; $("upd-also").hidden = !st.also; $("upd-note").textContent = st.note || ""; $("upd-note").hidden = !st.note;
    $("upd-undo").hidden = !!st.still || !updCore || !updCore.canUndo; updHides = !!st.still && !st.news; drawNews();
  }
  let updBusy = 0, updWait = false;
  const updAgain = () => { clearTimeout(updBusy); if (updWait && (!$("updf-form").hidden || ($("menu").open && menuPage === "update"))) updBusy = setTimeout(loadUpdateCore, 2000); };
  async function loadUpdateCore() {
    try {
      const c = await api("/api/update/core");
      if (c.source && !$("updf-source").value) $("updf-source").value = c.source;
      $("updf-ready").hidden = !c.staged; if (c.staged) $("updf-ready-text").textContent = stagedText(c);
      $("upd-undo").textContent = updBack(c.last);
      const go = c.staged && !nothingToDo(c.staged); $("updf-go").hidden = !go; if (go) $("updf-go").textContent = goLabel(c.staged);
      updCore = c; drawUpd();
      // nothing can be staged until a start puts the previous version back, or while a finished update still tidies up
      const FIN = "The last update is still being finished. Try again in a moment.", off = c.interrupted || (c.busy ? FIN : "");
      $("updf-check").disabled = !!off; if (off) $("updf-msg").textContent = off; else if ($("updf-msg").textContent === FIN) $("updf-msg").textContent = "";
      // busy ends by itself: asked again until it has, while the page is open
      updWait = !!c.busy; updAgain();
    } catch (e) { if (e.message !== "unauthorized") updAgain(); } // one failed question is not the last
  }
  $("upd-folder").onclick = () => { $("updf-form").hidden = false; $("updf-msg").textContent = ""; loadUpdateCore(); $("updf-form").scrollIntoView({ block: "nearest" }); };
  const updfMsg = (t, warn) => { $("updf-msg").textContent = t; $("updf-msg").className = warn ? "n-warn" : ""; };
  $("updf-cancel").onclick = () => { $("updf-form").hidden = true; };
  $("updf-check").onclick = async () => {
    updfMsg("Copying and checking the new version…"); $("updf-check").disabled = true; $("updf-ready").hidden = true;
    try { const r = await api("/api/update/stage", { method: "POST", body: JSON.stringify({ source: $("updf-source").value }) }); updfMsg(""); await loadUpdateCore(); }
    catch (e) { updfMsg(e.message, true); loadUpdateCore(); $("updf-msg").scrollIntoView({ block: "nearest" }); } finally { $("updf-check").disabled = false; }
  };
  $("updf-go").onclick = () => updateCoreGo("apply");
  $("upd-undo").onclick = () => updateCoreGo("undo");
  // D122 g: what is new, from the program's own file, and in a version that waits, from its release: pieces of text, never HTML.
  // Each version at a glance first; the button at its end puts the whole text in the same place.
  let news = null, newsDrawn = "", updNext = null, updHides = false; // updHides: no newer version is shown now
  // updNext: the newer version GitHub offers, {version, date, size, news, notes, also}
  async function loadNews(again) {
    if (!news || news.failed) try { news = await api("/api/update/news"); } catch (e) { if (e.message === "unauthorized") return; news = { sections: [], releases: "", failed: true }; } // asked again by Try again, and when the page is opened the next time
    if (again) newsDrawn = "";
    drawNews();
  }
  const newsMk = (tag, ...inside) => { const e = document.createElement(tag); e.append(...inside); return e; };
  const newsLine = (bits) => bits.map(([t, m]) => (m ? newsMk({ b: "b", i: "i", c: "code" }[m], t) : t));
  const newsAs = (cls, e) => { e.className = cls; return e; };
  /** a version's moment, in this device's time; of an older one only the day may be known */
  const newsDay = (d) => { if (d.includes("T")) return new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); const [y, m, day] = d.split("-").map(Number); return new Date(y, m - 1, day).toLocaleDateString(undefined, { dateStyle: "medium" }); };
  const newsButton = (label, run) => { const b = newsMk("button", label); b.type = "button"; b.onclick = run; return b; };
  function newsBody(blocks) {
    return blocks.map((b) => (b.kind === "h" ? newsMk("h5", ...newsLine(b.lines[0])) : b.kind === "p" ? newsMk("p", ...newsLine(b.lines[0]))
      : Object.assign(newsAs("plain", newsMk(b.kind, ...b.lines.map((x) => newsMk("li", ...newsLine(x))))), b.start ? { start: b.start } : {})));
  }
  const newsFirst = (s) => (s.blocks[0] && s.blocks[0].kind === "p" ? 1 : 0); // its one line that sums it up
  // `row`: that line stands in the closed row already. What a press adds stands where the button was, below what was there
  function newsOf(s, name, row) {
    const first = newsFirst(s), out = [...(row ? [] : newsBody(s.brief.slice(0, first))), newsAs("news-rest", newsMk("div", ...newsBody(s.brief.slice(first)))) ], after = s.after.length ? [newsAs("news-rest", newsMk("div", ...newsBody(s.after)))] : [];
    if (!s.all) return [...out, ...after];
    const rest = newsAs("news-rest", newsMk("div", ...newsBody(s.rest))), say = () => { b.textContent = rest.hidden ? `Show all ${s.all}` : "Show less"; b.setAttribute("aria-label", `${b.textContent}: ${name}`); b.setAttribute("aria-expanded", String(!rest.hidden)); };
    const b = newsButton("", () => { const y = b.getBoundingClientRect().top; rest.hidden = !rest.hidden; say(); if (rest.hidden) b.closest(".m-pages").scrollTop += b.getBoundingClientRect().top - y; }); // folded: the button stays under the finger
    b.className = "news-all"; rest.hidden = true; say(); return [...out, rest, newsAs("news-row", newsMk("div", b)), ...after];
  }
  const NEWS_LATEST = 5; // earlier versions that stand by themselves; the others are behind one row
  function drawNews() {
    if (!news) return; const next = updHides ? null : updNext, link = news.releases || (news.failed && info.releases) || "", key = JSON.stringify([link, next, news.failed, news.sections.length]); if (key === newsDrawn) return; newsDrawn = key; // what is open stays open
    const [now, ...rest] = news.sections, old = next && now ? news.sections : rest, out = [], below = [], byDate = (v) => /^\d{4}-\d{2}-\d{2}/.test(v || "");
    const date = (s) => (s.date && !byDate(s.version) ? [newsAs("news-date", newsMk("span", newsDay(s.date)))] : []); // a version named by its date says it already
    const part = (title, dated, ...inside) => { const e = newsMk("section", newsAs("news-head", newsMk("div", newsMk("h4", title), ...dated)), ...inside); out.push(e); return e; };
    const fold = (s) => newsMk("details", newsMk("summary", newsMk("b", /^\d{4}-\d{2}-\d{2}$/.test(s.version || "") ? newsDay(s.version) : s.version || "This version"), ...(s === now && s.version ? [", yours"] : []), ...date(s), ...(newsFirst(s) ? [newsAs("news-sum", newsMk("span", ...newsLine(s.blocks[0].lines[0])))] : [])), ...newsOf(s, s.version || "this version", true));
    if (next) part(`New in ${next.version}`, date(next), ...(next.news && next.news.blocks.length ? newsOf(next.news, next.version) : [newsAs("news-notes", newsMk("div", next.notes || "This release has no notes on what changed."))])).className = "news-next";
    else if (now) part(`What is new in ${now.version || "this version"}`, date(now), ...newsOf(now, now.version || "this version"));
    if (old.length) {
      const some = old.length > NEWS_LATEST + 1 ? NEWS_LATEST : old.length, list = old.slice(0, some).map(fold);
      if (some < old.length) list.push(newsAs("news-older", newsMk("details", newsMk("summary", `${old.length - some} older versions`), ...old.slice(some).map(fold))));
      part("Earlier versions", [], ...list).id = "news-old"; below.push(out.pop());
    }
    if (news.failed) part("What is new", [], newsMk("p", "APAD could not read what is new just now."), newsAs("news-row", newsMk("div", newsButton("Try again", async (e) => {
      const b = e.currentTarget, had = document.activeElement === b; if (b.getAttribute("aria-disabled") === "true") return; b.setAttribute("aria-disabled", "true"); b.textContent = "Trying again…";
      await loadNews(true); if (!had) return; const to = document.querySelector(news.failed ? "#upd-news button" : "#upd-news h4"); if (!news.failed) to.tabIndex = -1; to.focus({ preventScroll: true }); // its place in the page is kept
    })))); else if (!out.length) part("What is new", [], newsMk("p", "The list of changes is missing from this copy."));
    if (link) { const a = newsMk("a", "All versions on GitHub"); a.href = link; a.target = "_blank"; a.rel = "noopener noreferrer"; a.className = "notes-a"; below.push(a); }
    $("upd-news").replaceChildren(...out); $("upd-old").replaceChildren(...below);
  }
  // D68: an install asks GitHub for its latest release; a newer one's notes stand on top of the news
  function setNext(r) {
    const n = r.release && r.release.state === "available" ? r.release : null, said = n ? `Version ${n.version} is available.` : ""; if (r.core) updCore = r.core;
    if (r.ok) { updTrouble = null; updAsked = { at: r.at || Date.now(), newest: !n && !!r.release }; updNext = n && { version: n.version, date: n.date, size: n.size, news: n.news, notes: n.notes, also: String(r.text || "").startsWith(said) ? String(r.text).slice(said.length).trim() : "" }; } // also: a pre-release, a reported problem it fixes
    else if (!r.skipped) updTrouble = { offline: !!r.offline, at: r.lastAt, text: String(r.text) };
    drawUpd();
  }
  $("upd-check").onclick = async () => {
    if (updAsks) return; updAsks = true; $("upd-text").hidden = true; drawUpd();
    try { const r = await api("/api/update"), text = String(r.text).replace(/^Checking for updates…\s*/, "");
      $("upd-go").hidden = !r.incoming || r.localChanges || r.diverged; $("upd-stash").hidden = !r.localChanges || r.diverged; $("upd-session").hidden = !r.diverged;
      if (r.checkout && r.ok) { $("upd-text").textContent = text; $("upd-text").hidden = false; } setNext({ ...r, text, skipped: false }); offerRelease(r); } // git's own lines stand in a box
    catch (e) { updTrouble = { text: e.message }; }
    updAsks = false; drawUpd();
  };
  // offered on the page, and what a page opened meanwhile shows
  let releaseRuns = false;
  async function releaseNote(end) {
    if (releaseRuns) return; releaseRuns = true; updTrouble = null; drawUpd(); const before = offer; offer = null; let next = null;
    actionTopnote("Downloading and checking the new version…", []); const mine = actionNote, over = () => { if (actionNote === mine) actionNote = null; }; // kept over a new state of the page
    try { const x = await (end || api("/api/update/release", { method: "POST" })); over(); setOffer(x.staged.version, esc(x.text), [{ label: "Restart to update", run: () => updateCoreGo("apply") }], true);
      // a newer one was published since the check: its news, or none, never the button of the older one
      if (x.staged && updNext && x.staged.version !== updNext.version) { updNext = null; try { setNext(next = await api("/api/update")); } catch {} } }
    catch (e) { over(); if (e.message === "unauthorized") offer = before; else {
      if (!updNext) try { setNext(await api("/api/update?auto=1")); } catch {} // a page opened during the download may not know its version yet
      if (updNext) setOffer(updNext.version, `Getting version ${esc(updNext.version)} did not work. ${esc(e.message)}`, [{ label: "Try again", run: () => releaseNote() }], true); else actionTopnote(esc(e.message), []);
      updTrouble = { load: true, offline: !!(e.body && e.body.offline), text: e.message }; } }
    await loadUpdateCore(); releaseRuns = false; drawUpd(); if (next) offerRelease(next);
  }
  // work that was started before this page was opened (or by another one): shown until it ends, then its result
  const JOBS = { release: releaseNote, copy: copyGo, combine: combinePlaybook,
    suggest: (end) => { pbSay("Sending your suggestion…"); end.then((r) => pbSay(r.updated ? "Suggestion updated." : "Suggestion sent."), (e) => pbSay((e.body && (e.body.why || e.body.error)) || e.message)); } };
  function followJobs(list) { for (const j of list || []) if (!jobsSeen.has(j.id) && JOBS[j.kind]) JOBS[j.kind](jobEnd(j.id)); }
  // D118: the portal opening asks (the server asks GitHub afresh after each start, then keeps the answer an hour) and the
  // page asks again every hour while open; a newer release is offered on the page until it is answered (D144)
  async function releaseAuto() {
    const heard = laters;
    try { const r = await api("/api/update?auto=1"); if (heard !== laters) return releaseAuto(); /* a Later came meanwhile */ setNext(r); offerRelease(r); } catch {}
  }
  function offerRelease(r) {
    const v = r.release && r.release.state === "available" ? r.release.version : "";
    if (r.ok && r.release && !v) { if (offer) { offer = null; setInfo(info); } return; } // nothing newer is there (this APAD was updated from another page): nothing to offer
    if (v && r.release.later) { if (offer && !offer.got) dropOffer(offer.later); return; } // put off, maybe while this page had no connection; an offer of an older one goes too
    if (!v || (r.core && r.core.interrupted) || (offer && offer.later === v) || updNoteUp() || releaseRuns) return; // asked again once the update's result is answered
    if (r.core && r.core.staged && r.core.staged.version === v) { setOffer(v, `Version ${esc(v)} of APAD is downloaded and checked. Restart to update.`, [{ label: "Restart to update", run: () => updateCoreGo("apply") }]); return; }
    setOffer(v, `Version ${esc(v)} of APAD is available.${r.release.fixesReported ? " It fixes a problem APAD reported." : ""}`, [{ label: "Download", run: () => releaseNote() }, { label: "What is new", quiet: true, run: () => openMenu("update") }]);
  }

  // ---- data + events channel ----
  // D130 (d) a page asks at each connection which page the server gives now, so it need not have heard that APAD went. Of
  // another version it is loaded again there and then, and at no other moment; where a field the person changed is in view it
  // is never loaded by itself: a note says it, with the button. Of the same version it stays as it is, with the session it shows
  let pageCode = "", olderNote = null; const touched = new Set();
  document.addEventListener("input", (e) => { if (!e.target.closest("#term")) touched.add(e.target); }, true); // what the program fills in sends no such event
  const inUse = () => { for (const e of touched) if (!e.isConnected || !e.checkVisibility()) touched.delete(e); return touched.size > 0 || ($("integ").open && !!$("newproj-name").value) /* the way back to New project keeps its name */; };
  const olderPage = (code) => { pageCode = pageCode || code; return !!code && code !== pageCode && !restarting && !updating; };
  function sayOlder(older) {
    if (older) { actionTopnote("APAD was updated. This page still shows the version before.", [{ label: "Load this page again", run: () => location.reload() }]); olderNote = actionNote; }
    else if (olderNote) { if (actionNote === olderNote) actionNote = null; olderNote = null; }
  }
  async function refresh() {
    if (!token) { showLogin(); return; }
    try {
      const was = { ...told }, [pr, se, us, info] = await Promise.all([api("/api/projects"), api("/api/sessions"), api("/api/usage"), api("/api/info")]);
      const older = olderPage(info.pageCode); if (older && !inUse()) { location.reload(); return; }
      sayOlder(older); setInfo(info);
      api("/api/playbook").then(setPlaybook).catch(() => {});
      loadRules(); // D124
      $("stopped").hidden = true; // APAD was started again (double-click): the page is live again
      setProjects(pr);
      if (was.usage === told.usage) setUsage(us);
      if (was.sessions === told.sessions) setSessions(se.sessions);
      openPending(); // an artifact link this page was opened with
      if (!events) openEvents();
      if ((offer || releaseAsked !== info.startedAt) && !info.devFolder) { if (!releaseAsked) setInterval(releaseAuto, 3600e3); releaseAsked = info.startedAt; releaseAuto(); } // D68, D118; an APAD started anew offers again (D144)
    } catch (e) {
      // server down (e.g. restarting): keep trying so the events channel comes back (QA-02); 401 shows login
      if (e.message !== "unauthorized" && !events) { clearTimeout(eventsRetry); eventsRetry = setTimeout(refresh, 2500); }
    }
  }
  // D71: Ask again asks Claude Code for fresh ones (`/usage`, no model request)
  function askUsage() { if (usage && usage.native && usage.native.state === "running") return; usage && (usage.native = { ...(usage.native || {}), state: "running" }); renderUsage(); api("/api/usage/refresh", { method: "POST" }).then(setUsage).catch(() => {}); }
  $("usage-again").onclick = () => { if ($("usage-again").getAttribute("aria-disabled") !== "true") askUsage(); };
  $("usage-close").onclick = () => $("usage-box").close();
  function setUsage(u) { usage = u; if (u.now) clockSkew = u.now - Date.now(); renderUsage(); }

  // ---- D111 done sound: a session's Claude Code finished its turn (its Stop hook, pushed as "done") → a short
  // fanfare, C5 E5 G5 C6, made here (no sound file). Browsers let a page play sound only after the user has
  // touched it: the first tap or key unlocks it; before that, or when the browser refuses, nothing plays.
  const doneSound = (() => {
    const AC = window.AudioContext || window.webkitAudioContext;
    const RATE = 44100, NOTES = [[523.25, 0.13], [659.25, 0.13], [783.99, 0.13], [1046.5, 0.45]];
    /** mono samples: per note sum over k=1..3 of sin(2π·f·k·t)/k · 0.28 · min(1, i/400) · (1 − i/n)^0.6, clipped */
    function samples() {
      const out = [];
      for (const [f, d] of NOTES) {
        const n = Math.floor(RATE * d);
        for (let i = 0; i < n; i++) {
          const t = i / RATE, env = Math.min(1, i / 400) * Math.pow(1 - i / n, 0.6);
          let v = 0; for (let k = 1; k <= 3; k++) v += Math.sin(2 * Math.PI * f * k * t) / k;
          out.push(Math.max(-1, Math.min(1, v * 0.28 * env)));
        }
      }
      return out;
    }
    let ctx = null, buf = null, rest = null, until = 0;
    const st = { played: 0, samples, state: () => (ctx ? ctx.state : "none") };
    // D114: a running context holds an audio stream open (the sound device stays awake and the computer looks as if it
    // plays sound), so it is suspended shortly after each tap and each fanfare; a page touched once may resume it later
    // Looked at again until it sleeps: the end of a sound may never be told, and a context may start long after it was asked to.
    const doze = () => { clearTimeout(rest); rest = setTimeout(() => { if (ctx && ctx.state === "running") { ctx.suspend().catch(() => {}); until = performance.now() + 1000; doze(); } }, Math.max(0, until - performance.now())); };
    const sleepSoon = (ms) => { until = Math.max(until, performance.now() + ms); doze(); };
    function unlock() {
      if (!AC) return;
      try {
        if (!ctx) { ctx = new AC(); ctx.onstatechange = () => { if (ctx.state === "running") sleepSoon(500); }; const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0); } // a silent sample: what some phones need to count the tap
        if (ctx.state !== "running") ctx.resume().catch(() => {});
        sleepSoon(2000);
      } catch {}
    }
    for (const ev of ["pointerdown", "keydown", "touchend"]) document.addEventListener(ev, unlock, { capture: true, passive: true });
    st.play = () => {
      if (!ctx) return; // never touched: the browser would refuse anyway
      const go = () => {
        if (ctx.state !== "running") return;
        try {
          if (!buf) { const a = samples(); buf = ctx.createBuffer(1, a.length, RATE); buf.getChannelData(0).set(a); }
          const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination);
          const end = until = performance.now() + buf.duration * 1000 + 3000; // told of its end or not
          s.onended = () => { if (until === end) until = 0; sleepSoon(500); };
          s.start(); st.played++; doze();
        } catch {}
      };
      if (ctx.state === "running") go(); else ctx.resume().then(go, () => {});
    };
    return st;
  })();
  window.apad.doneSound = doneSound; // tests

  let events = null, eventsRetry = null, projTimer = null, integTimer = null;
  function openEvents() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const sock = new WebSocket(`${proto}//${location.host}/ws/events?token=${encodeURIComponent(token)}`);
    events = sock;
    sock.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      alive.heard();
      if (m.type === "hello" || m.type === "sessions") told.sessions++;
      if (m.type === "hello" || m.type === "usage") told.usage++;
      if (m.type === "hello") { setUsage(m.usage); setSessions(m.sessions); gitStates.clear(); for (const g of m.git || []) setGit(g); copies.clear(); for (const c of m.copies || []) copies.set(pkey(c.path), c); followJobs(m.jobs); panel.draw(); foreignSessions = m.foreign || []; renderParallel(); if (work || projOn) workShown(); if ($("launch").open && launchProject) loadMockups(launchProject); /* what was told of them before this connection */ rqLoad(); }
      else if (m.type === "git") setGit(m.git);
      else if (m.type === "backup") setCopy(m.path, m.copy); // D132
      else if (m.type === "gate") setGate(m.path, m.gate); // D134
      else if (m.type === "integrations") { if ($("integ").open) loadInteg(); }
      else if (m.type === "work") { if (work ? pkey(work.p.path) === pkey(m.path) : projOn && pkey(proj.path) === pkey(m.path)) askWork(); } // D139
      else if (m.type === "penpot") { if ($("launch").open && launchProject && pkey(launchProject.path) === pkey(m.path)) { penNews++; renderMockups(m.mockups); } } // D135
      else if (m.type === "parallel") { foreignSessions = m.foreign || []; renderParallel(); }
      else if (m.type === "sessions") { setSessions(m.sessions); if ($("integ").open) { clearTimeout(integTimer); integTimer = setTimeout(loadInteg, 300); } }
      else if (m.type === "usage") setUsage(m.usage);
      else if (m.type === "done") { if (info.doneSound !== false) doneSound.play(); }
      else if (m.type === "config") setInfo(m.info);
      else if (m.type === "report-request") rqLoad(m.over ? "" : m.id); // D123 (n)
      else if (m.type === "report-hint") rqLoad();
      else if (m.type === "restarting") { restartUnderWay(m); sock.close(); } // closing it is the answer: this page knows
      else if (m.type === "playbook") setPlaybook(m.playbook);
      else if (m.type === "update-later") dropOffer(m.version); // D144
      else if (m.type === "notes") { const was = nBehind(); nSet(m.notes); if (nBehind() !== was) askWork(); } // the Work page says how old it is
      else if (m.type === "project-update") setRule(m.project); // D124: one project's rules state changed
      else if (m.type === "projects") { clearTimeout(projTimer); projTimer = setTimeout(() => api("/api/projects").then(setProjects).catch(() => {}), 200); }
    };
    sock.onclose = () => {
      if (events !== sock) return;
      events = null; if (restarting || updating) serverGone = true;
      document.body.classList.add("offline"); renderUsage(); workLive(); if (!goneAt) { goneAt = now(); lostSoon = setTimeout(sayLost, 3000); }
      clearTimeout(eventsRetry);
      if (!restarting) eventsRetry = setTimeout(() => refresh(), 2000); // a restart: the page is loaded again when a server answers
    };
    sock.onopen = answersAgain;
  }
  function answersAgain() { if (panel.isLost()) $("gone-say").textContent = "APAD answers again."; document.body.classList.remove("offline"); clearTimeout(lostSoon); goneAt = 0; panel.lost(0); $("lost-here").hidden = true; placeNotes(); renderHome(); renderUsage(); workLive(); askWork(); askTalks(); }

  // the panel, the bar and the page with no session say it only where the connection stays away: a loss of less than 3 s is not shown
  let goneAt = 0, lostSoon = null, lostWords = [];
  function sayLost() {
    if (!goneAt || stoppedOnPurpose) return;
    // a restart or an update takes its time and comes back by itself; a quarter of an hour (an update: three minutes) without any server is a hang
    const soon = (!!restarting && Date.now() - restarting < 900000) || (!!updating && Date.now() - updating < 180000); if (soon) lostSoon = setTimeout(sayLost, 5000); else if (restarting) topnote("");
    lostWords = soon ? ["APAD is starting again", "This page goes on by itself."] : [`Not connected since ${clock(goneAt)}`, onComputer() ? "If APAD was closed, double-click it to start it again." : `Is this ${matchMedia("(max-width: 720px) and (pointer: coarse)").matches ? "phone" : "device"} online, and APAD running on the computer?`, "It tries again by itself."];
    sayGone(goneAt, false); // (the bar or the page says it: D141 k)
  }
  /** what helps when APAD does not answer, by the device this page is on */
  function restartHow() { return onComputer() ? "Double-click APAD and choose Restart APAD." : `If this ${matchMedia("(max-width: 720px) and (pointer: coarse)").matches ? "phone" : "device"} is online, double-click APAD on the computer and choose Restart APAD.`; }
  /** `note`: a phone's bar holds the heading alone, so what to do stands in the session as well */
  function sayGone(since, note) {
    panel.lost(since, lostWords); renderHome(); $("lost-here").hidden = !note; $("lost-here").innerHTML = `<b class="un-h">${esc(lostWords[0])}</b> <span>${esc(lostWords.slice(1).join(" "))}</span>`; placeNotes();
    const heard = lostWords.join(". ").replace(/([.?])\./g, "$1"); if ($("gone-say").textContent !== heard) $("gone-say").textContent = heard;
  }
  // D123 (p): still connected, and no answer: APAD stands still. A lost connection, a restart and an update are told above
  alive = apadAlive({ ask: (signal) => fetch("/api/alive", { cache: "no-store", signal }), on: () => !document.hidden && !!events && events.readyState === 1 && !restarting && !updating && !stoppedOnPurpose, gone: () => !events || !!restarting || !!updating,
    silent: (since) => {
      document.body.classList.add("offline"); renderUsage(); workLive();
      lostWords = ["APAD does not answer", `Nothing came from it since ${clock(since)}. ${restartHow()}`, "Its running sessions stop then; you can resume them. If it answers again before, this page goes on by itself."];
      sayGone(since, true);
    }, back: answersAgain });
  setInterval(() => alive.tick(Date.now()), 1000); window.apad.alive = alive; // tests
  // ---- APAD's own notices: one at a time above the panel's foot, in the neutral grey of a limit, one line and one button. First a state that
  // cannot be saved, then a projects folder that is gone, then the offer of notifications; the first stays until it is solved, the others can be
  // put away. Whatever else is wrong stands in the menu's words and on the page Check APAD ----
  /** the session list cannot be written: in words, and `short` for the foot */
  const unsaved = () => (info.stateWarnings || []).filter((w) => /cannot write/.test(w)).map((why) => ({ why, ...(/ENOSPC|EDQUOT/.test(why)
    ? { head: "The disk is full.", more: "APAD cannot remember your sessions until there is space.", short: "Disk full" }
    : { head: "APAD cannot write to its own folder.", more: "It cannot remember your sessions until it can.", short: "Check APAD" }) }));
  const foldersGone = () => (info.warnings || []).map((w) => (/: projects folder not found: (.+) — /.exec(w) || [])[1]).filter(Boolean);
  let foldersKey = ""; const putAway = () => { try { return localStorage.getItem("apad.notice") === foldersKey; } catch { return false; } };
  function showNotice() {
    // the menu's line: a folder that is gone, or something else in them; that Claude Code is missing is Check APAD's to say, and a folder APAD will make is no fault
    const off = (info.warnings || []).filter((w) => !/: command `.*` not found| does not exist yet — APAD makes it /.test(w)), gone = foldersGone(); foldersKey = JSON.stringify(gone);
    $("nav-settings").textContent = !off.length ? "project folders, notifications" : off.every((w) => /: projects folder not found: /.test(w)) ? `${plural(off.length, "folder")} not found` : `${plural(off.length, "thing")} to check`; $("nav-settings").className = off.length ? "notes-warn" : "";
    const [bad] = unsaved(), [lost] = putAway() ? [] : gone, narrow = matchMedia("(max-width: 720px)").matches, n = $("notice"), OK = [{ label: "OK", quiet: true, run: () => topnote("") }];
    let asked = null; const x = bad ? { says: `${bad.head} ${bad.more}`, does: "Check APAD", tip: "What works and what does not", run: () => { healthAt = 0; openMenu("health"); } }
      : lost ? { says: `${missingText(lost)} ${missingWhere(lost)}`, whole: lost, does: FOLDER_DO, tip: "Choose the folder that holds your projects", run: () => chooseFolder(lost), away: ["Hide this until it changes", () => { try { localStorage.setItem("apad.notice", foldersKey); } catch {} showNotice(); }] }
      : narrow && !rqAt && (asked = rqLine()) && !asked.hint ? { says: asked.say, does: asked.go, key: asked.key, tip: "The report APAD prepared; nothing is posted until you say so", run: asked.run, away: ["Put this away", asked.away] } // a phone's list of projects lies over the line
      : tellOffered && tell.offer() ? { says: "APAD can tell you when a session asks you something.", does: "Notify me", tip: "A notification of this browser, while you are elsewhere", away: ["Not now", async () => { await tell.set(false); showNotice(); }],
        run: async () => { const yes = await tell.set(true); showNotice(); topnote(yes ? "This browser now shows a notification when a session waits for you while you are elsewhere. Switch it off in APAD menu → Settings." : "The browser did not allow notifications. The side panel and this tab's title still show which session waits for you.", OK); } }
      : null;
    panel.foot(); if (!changed("notice", x && [x.says, x.does, x.key || ""])) return; n.hidden = !x; if (!x) { n.replaceChildren(); return; }
    const p = nEl("p", "", x.says), c = nEl("div", "p-card", p, btn("n-fix", x.does, x.tip, x.run)); if (x.whole) p.title = x.whole; if (x.away) c.append(btn("act", ic("x"), ...x.away)); n.replaceChildren(c);
  }
  // a projects folder that is gone: one wording and one button wherever it shows (the server's: "projects folder not found: …")
  const FOLDER_DO = "Choose the folder…", missingText = (path) => `APAD cannot find your folder ${lastPart(path)}.`, missingWhere = (path) => `It was in ${String(path).replace(/[\\/]+$/, "").replace(/[\\/][^\\/]*$/, "") || "/"}.`;
  async function chooseFolder(missing) {
    const r = await browseFolder(""); if (!r) return;
    try {
      const { values } = await api("/api/settings"), roots = (values.root || []).map((x) => (x === missing ? r.path : x));
      await api("/api/settings", { method: "POST", body: JSON.stringify({ key: "root", values: [...new Set(roots.includes(r.path) ? roots : [...roots, r.path])] }) });
      actionTopnote(esc(`Your projects now come from ${lastPart(r.path)}.`), []); healthAt = 0; if ($("menu").open) { loadHealth(); loadSettings(); }
    } catch (e) { if (e.message !== "unauthorized") alert(e.message); }
  }
  const updateReady = () => !!((updNext && !updHides) || (updCore && updCore.staged));
  /** the second line of the panel's Menu, only when something other than a question waits: the thing by its name, never a number (that would read as questions) */
  function menuNews() {
    const [bad] = unsaved(), marked = ["bad", "warn"].map((c) => document.querySelector(`#menu .m-go:not([hidden]) small.notes-${c}`)).find(Boolean), page = marked && marked.closest(".m-go");
    return bad ? bad.short : foldersGone().length ? "Folder not found" : page ? (page.dataset.page === "settings" ? "Check Settings" : page.querySelector(".m-n").textContent) : updateReady() ? "Update ready" : "";
  }
  new MutationObserver(() => panel.foot()).observe(document.querySelector("#menu .m-nav"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden"] });
  setInterval(() => { if (!document.hidden) { panel.draw(); renderUsage(); if (work) workAges(); } }, 30000); // the times it shows
  if (workAt && !workWas) workTrail(); // loaded again while the panel stood open on a phone: it is shut now
  refresh();
  window.apad.up = true; // the whole of this file ran (again.js)
})();
