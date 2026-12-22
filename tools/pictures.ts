// The pictures of the front page (SPEC D99 (g)): where they are, what they may weigh, and the healthy sample state they
// show. tools/ui-tour.ts builds that state in every run and shoots it; `--pictures` writes the two files below.
// Everything shown is invented: projects, conversation, numbers. The files are in `.github/`, which is tracked and never
// part of a package (PROGRAM.files: `dev`). tools/rules-test.ts checks them on this checkout.
export const PICTURE_DIR = ".github/pictures";
/** file name → the tour's shot it is a copy of */
export const PICTURES: Record<string, string> = { "portal-desktop.png": "healthy-session-desktop.png", "portal-phone.png": "healthy-home-phone.png" };
export const PICTURE_CAP = 200_000; // bytes each: the front page stays quick to open
export const PICTURE_NOTE = "sample data"; // the front page says so in the line under them

/** What the front page's text says of its pictures, one line per problem (tools/doc-limits.ts, so the commit gate too). */
export function pictureTextProblems(readme: string): string[] {
  const out: string[] = [], imgs = [...readme.matchAll(/<img\s[^>]*>/g)].map((m) => ({ at: m.index!, src: /\ssrc="([^"]*)"/.exec(m[0])?.[1] ?? "", alt: /\salt="([^"]*)"/.exec(m[0])?.[1] ?? "" }));
  const want = Object.keys(PICTURES).map((f) => `${PICTURE_DIR}/${f}`);
  for (const rel of want) {
    const img = imgs.find((i) => i.src === rel);
    if (!img) out.push(`README.md does not show ${rel}`);
    else if (img.alt.length < 40) out.push(`README.md: ${rel} needs an alt text that says what is seen`);
  }
  for (const i of imgs) if (!want.includes(i.src)) out.push(`README.md shows ${i.src || "a picture without src"}, which tools/pictures.ts does not list`);
  if (imgs.length && !readme.slice(imgs[imgs.length - 1].at).split("\n").slice(0, 6).join("\n").includes(PICTURE_NOTE)) out.push(`README.md does not say under the pictures that they show ${PICTURE_NOTE}`);
  return out;
}
/** The files themselves. `bytes`: a picture's content, or null; `names`: everything in PICTURE_DIR. */
export function pictureFileProblems(bytes: (name: string) => Uint8Array | null, names: string[]): string[] {
  const out: string[] = [];
  for (const f of Object.keys(PICTURES)) {
    const b = bytes(f);
    if (!b) { out.push(`${PICTURE_DIR}/${f} is missing: make it with ui-tour --pictures`); continue; }
    if (b.length > PICTURE_CAP) out.push(`${PICTURE_DIR}/${f} has ${b.length} bytes, the limit is ${PICTURE_CAP}`);
    if (Buffer.from(b.subarray(0, 8)).toString("latin1") !== "\x89PNG\r\n\x1a\n") out.push(`${PICTURE_DIR}/${f} is not a PNG file`);
  }
  for (const n of names) if (!(n in PICTURES)) out.push(`${PICTURE_DIR}/${n} is not a picture of the front page: remove it`);
  return out;
}

// ---- the healthy sample state ----
export const SAMPLE_PROJECTS = ["budget", "garden-planner", "photos", "recipes", "weather"];
/** Words that must not be on a healthy screen (its text and the terminal's), besides the run's own temporary folder. */
export const NOT_HEALTHY = /stand-in|\bsample\b|\bfake\b|\btour\b|example\.invalid|Check your settings|not found|not installed|not signed in|offline|\/tmp\/|\\Temp\\/i;

/** What the terminal shows, as the body of the tour's stand-in program: `draw()`, called at the start and on every new
 *  width; `wrap` and `lastCols` are the stand-in's. An invented conversation, laid out like Claude Code's. */
export const SAMPLE_SCREEN = String.raw`
const draw = () => { const c = Math.max(20, process.stdout.columns || 80); if (c === lastCols) return; lastCols = c;
  const E = "\x1b[", dim = (t) => E + "2m" + t + E + "0m", col = (n, t) => E + "38;5;" + n + "m" + t + E + "0m", bold = (t) => E + "1m" + t + E + "0m";
  const say = (t) => wrap(t, c - 3, "").map((l, i) => (i ? "  " : "● ") + l), tool = (n, a) => col(114, "●") + " " + bold(n) + "(" + a + ")", res = (t) => dim("  ⎿  " + t);
  const bw = Math.min(58, c - 1), row = (t) => col(173, "│") + (" " + t).slice(0, bw - 2).padEnd(bw - 2) + col(173, "│");
  const code = (n, sign, t) => { const l = ("     " + n + " " + sign + " " + t).slice(0, c - 1); return sign === "+" ? E + "48;5;22m" + l.padEnd(Math.min(c - 1, 72)) + E + "0m" : dim(l); };
  const out = [col(173, "╭" + "─".repeat(bw - 2) + "╮"), row("✻ Welcome to Claude Code"), row(""), row("  ~/Projects/garden-planner"), col(173, "╰" + "─".repeat(bw - 2) + "╯"), "",
    ...wrap("> Show in the plant list how many days are left until harvest", c - 2, "  "), "",
    ...say("I'll look at how the list is built first."), "",
    tool("Read", "src/plant-list.ts"), res("Read 64 lines"), "",
    tool("Update", "src/plant-list.ts"), res("Added 2 lines"),
    code(27, " ", "const cells = [plant.name, plant.bed];"), code(28, "+", "const days = daysUntil(plant.harvest);"), code(29, "+", "cells.push(days > 0 ? days + ' days' : 'ready');"), "",
    tool("Bash", "bun test"), res("14 pass, 0 fail"), "",
    ...say("Done. Each plant now shows the days left until harvest, and \"ready\" once the date has come. All 14 tests pass."), "",
    dim("─".repeat(c - 1)), "> ", dim("─".repeat(c - 1)), dim("  ? for shortcuts")];
  process.stdout.write(E + "2J" + E + "H" + out.join("\r\n") + E + "2A\r" + E + "2C"); };`;

/** Health rows that tell of the computer the tour runs on (a hosted runner has no GitHub sign-in, a checkout no
 *  runtime/): these may be anything and are shown as below. Every other row must be fine by itself. */
export const COMPUTER_ROWS = ["systems", "claude hud", "gh", "python", "git id", "secrets"];
/** The text of the rows as a computer in daily use gives it; the tour's own paths would show otherwise. */
export const HEALTHY_ROWS: Record<string, string> = {
  bun: "1.3.4 (this folder's own: runtime/bun)", systems: "Ready for Linux and Windows: a copy of this folder starts on either, also without internet",
  claude: "Claude Code 2.1.328 (~/.local/bin/claude)", "sign-in": "this computer's Claude login (subscription)", "claude hud": "Claude HUD is installed and set up the standard way. It shows in every Claude session, in APAD and in your own terminal.",
  git: "git version 2.52.0", gh: "logged in", python: "Python 3.13.7", "git id": "set for saving playbook lessons", config: "your settings are valid",
  projects: `~/Projects (${SAMPLE_PROJECTS.length} projects)`, secrets: "only you can open APAD's private folder (settings, sign-in, sessions)",
};
