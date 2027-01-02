// bun tools/update-test.ts [-v] [--part swap|finish|done|after|first] — the update core end to end (SPEC D60), both systems,
// headless. An install made by Make a copy… (program files + manifest) runs its server from a temp folder with a fake
// home and a Claude Code stand-in; newer APAD folders (also made by Make a copy…, then changed) are taken in through the
// portal's API exactly as "Update from a folder…" does: stage → verify → Restart to update → swap → start check.
// Cases: PERSONAL byte-identical; files the old manifest lists and the new one not are removed (and come back on
// Undo); Windows: source files carrying the mark of the web arrive without it; a new version whose server does not
// start → rolled back, the previous version runs again; a program file held by another program → rolled back,
// named, Retry works once it is free; an update cut off half-way → the next double-click puts it back; no old manifest
// → nothing deleted. D68: the latest GitHub release (a local stand-in for GitHub, the token from the settings) is
// found by Check for updates, downloaded, checked and staged by "Download ‹version›", put in place by Restart to
// update and undone again — the token only in the Authorization header to the API, in no log, answer or file.
// D144 (part first): with playbook_sync: auto a start asks GitHub by itself before any sync session opens; an offered
// release holds it until Later; nothing newer, or no answer, holds nothing.
// The parts run side by side in the selftest, each with an install of its own; without --part one after the other.
// Prints one line per check; exit 1 on any failure. Leaves no process or temp folder.
import "./help";
import { checker, endFolder } from "./suite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { githubStandIn, tagAfter } from "./github-standin";
import { shown } from "../server/report-schema";
import { testPort } from "./test-port";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; // a test run: the test switches (server/testswitch.ts) are honoured here and in the servers it starts

const WIN = process.platform === "win32";
const APAD_DIR = resolve(import.meta.dir, "..");
const results: boolean[] = [], pi = process.argv.indexOf("--part"), PART = pi > 0 ? process.argv[pi + 1] ?? "?" : "";
const check = checker("update", results);
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
import { CAP_MS, OwnPids, until } from "./wait";
import { bornMark } from "../server/os";
import { finished } from "./test-server";
const SWP = await import("./swap"), alive = SWP.alive; // alive as the product asks it
/** what a pid is at this moment, for a failed check's detail: an ended process's pid can be another program's by now */
const whoIs = (pid: number) => !pid ? "no pid" : alive(pid) ? `pid ${pid} alive: ${JSON.stringify(SWP.commandLine(pid)?.slice(0, 200) ?? "command line not readable")}` : `pid ${pid} gone`;
// a file another program just let go of can stay unreadable for a moment on Windows (EBUSY): read it again
const sha = (f: string) => { for (let t = Date.now(); ; Bun.sleepSync(200)) { try { return createHash("sha256").update(readFileSync(f)).digest("hex"); } catch (e) { if (!["EBUSY", "EPERM"].includes((e as any)?.code) || Date.now() - t > 15000) throw e; } } };
/** the argument that makes a stand-in process (a sleeper, a lock holder: never a server) look like the server of folder `d` */
const asServerOf = (d: string) => join(d, "server", "main.ts");
let heldNow = ""; // the program file another program holds without sharing: it cannot be read, so tree() leaves it out
const hasMark = (f: string) => WIN && existsSync(`${f}:Zone.Identifier`);

const { makeCopy } = await import("../server/copy");
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-update-")));
const A = join(base, "daily APAD"), home = join(base, "home"), projects = join(base, "projects"), lockFile = join(base, "held.txt");
const STATE = join(A, "PERSONAL", "state"), U = join(A, "PERSONAL", "update"), CFG_FILE = join(A, "PERSONAL", "APAD.config.md");
const pids = new OwnPids();
const ACCESS = `fake-update-test-token-${Date.now()}`; // the install's access_token: a secret APAD knows by its value only
const gh = githubStandIn(), GH_TOKEN = `fake-update-gh-token-${randomBytes(12).toString("hex")}`; // D68: GitHub, local
let holder: Bun.Subprocess | null = null;

/** every file of the folder outside PERSONAL/ and runtime/ → sha256 */
function tree(dir: string, rel = "", out: Record<string, string> = {}) {
  for (const n of readdirSync(join(dir, rel))) {
    const r = rel ? `${rel}/${n}` : n;
    if (!rel && /^(PERSONAL|runtime)$/i.test(n)) continue;
    const p = join(dir, ...r.split("/"));
    if (statSync(p).isDirectory()) tree(dir, r, out); else if (!(dir === A && r === heldNow)) out[r] = sha(p);
  }
  return out;
}
/** differing files; the manifest is APAD's own record of the install (compared by its version where it matters) */
const diff = (a: Record<string, string>, b: Record<string, string>, all = false) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== heldNow && a[k] !== b[k] && (all || k !== "program-manifest.json"));
const version = () => { try { return JSON.parse(read(join(A, "program-manifest.json"))).version; } catch { return null; } };
/** the running version as the user reads it: a release's number without its `v` */
const running = () => shown(String(version()));
function personalTree() { const out: Record<string, string> = {}; const w = (rel: string) => { for (const n of readdirSync(join(A, "PERSONAL", rel))) { const r = rel ? `${rel}/${n}` : n; if (!rel && /^(state|update|work|launch)$/.test(n)) continue; const p = join(A, "PERSONAL", ...r.split("/")); if (statSync(p).isDirectory()) w(r); else out[r] = sha(p); } }; w(""); return out; }
/** a newer APAD folder: made by Make a copy…, changed by `edit`, its manifest written again (as a newer copy's would be) */
function newer(name: string, version: string, edit: (d: string) => void): string {
  const d = join(base, name), r = makeCopy(d, {});
  if (!r.ok) throw new Error(`copy ${name}: ${r.error}`);
  edit(d);
  const mf = join(d, "program-manifest.json"), m = JSON.parse(read(mf));
  m.version = version;
  for (const f of Object.keys(m.files)) if (!existsSync(join(d, ...f.split("/")))) delete m.files[f];
  const walk = (rel: string) => { for (const n of readdirSync(join(d, rel))) { const r2 = rel ? `${rel}/${n}` : n; const p = join(d, ...r2.split("/")); if (statSync(p).isDirectory()) walk(r2); else if (r2 !== "program-manifest.json") m.files[r2] = { sha256: sha(p), size: statSync(p).size, exec: !WIN && (statSync(p).mode & 0o111) !== 0 }; } };
  walk(""); writeFileSync(mf, JSON.stringify(m, null, 1) + "\n");
  return d;
}

const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local"),
  XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"), XDG_STATE_HOME: join(home, ".local", "state"), XDG_CACHE_HOME: join(home, ".cache"),
  APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_HUD_AUTO: "off", APAD_RUNTIME_KEEP: "off", APAD_TEST_NO_OPEN: "1", APAD_TEST_SWAP_RETRY_MS: "1500", APAD_TEST_STAGE_WAIT_MS: "8000", APAD_TEST_SWAP_LOCKFILE: lockFile, APAD_TEST_SWAP_CUTFILE: join(base, "cut.txt"),
  APAD_TEST_GITHUB_API: gh.url, GH_TELEMETRY: "false", GH_CONFIG_DIR: join(home, "gh-not-signed-in") };
for (const k of ["DISPLAY", "WAYLAND_DISPLAY", "CLAUDE_CONFIG_DIR", "APAD_PLAYBOOK_DIR", "APAD_TEST_WRITE_TRACE", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
const cli = (...a: string[]) => { const t0 = Date.now(), r = Bun.spawnSync([process.execPath, join(A, "server", "cli.ts"), ...a], { cwd: base, env, stdout: "pipe", stderr: "pipe", timeout: CAP_MS }); return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString(), ms: Date.now() - t0 }; };
const pidNow = () => Number(read(join(STATE, "apad.pid")).trim().split(/\s/)[0]) || 0;
/** the server of this moment, to be told from the next one: its number alone does not (Windows can give the new server the number the old one just left) */
interface Server { pid: number; mark: string }
const serverNow = (pid = pidNow()): Server => ({ pid, mark: pid ? bornMark(pid) : "" });
const another = (now: Server, old: Server) => !!now.pid && (now.pid !== old.pid || (!!now.mark && !!old.mark && now.mark !== old.mark));
const replaced = (old: Server) => { const n = serverNow(); return another(n, old) && alive(n.pid); };
const api = async (p: string, method = "GET", b?: unknown, ms = CAP_MS) => {
  const u = read(join(STATE, "url")).trim(), tok = decodeURIComponent(u.split("token=")[1] ?? "");
  const r = await fetch(u.replace(/\/\?.*$/, "") + p, { method, headers: { "x-apad-token": tok, "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b), signal: AbortSignal.timeout(ms) });
  return { ...await finished(r, { "x-apad-token": tok }), text: "" };
};
/** a route's answer for a failed check's detail: its status and error text (else its body) */
const said = (r: { status: number; j: any }) => `${r.status} ${JSON.stringify(r.j?.error ?? r.j ?? null).slice(0, 300)}`;
/** the swapper the journal names, at this moment: its pid and whether it still runs (I6: does a stage race its finish?) */
const swapper = () => { const j = journal(), p = Number(j?.swapPid) || 0; return p ? `swapper ${p} ${alive(p) ? "alive" : "gone"} (journal ${j?.state})` : `no swapper recorded (journal ${j?.state ?? "none"})`; };
/** /api/update/core once it is not busy any more, or after 20 s as it is: whose a live pid is, the server learns a moment
 *  after it is first asked (Windows' process table), and says busy until then */
const coreSettled = async () => { let c = await api("/api/update/core"); await until(async () => !(c = await api("/api/update/core")).j.busy, 20000); return c; };
const page = async () => { const u = read(join(STATE, "url")).trim(); try { return await (await fetch(u.replace(/\?.*$/, ""), { signal: AbortSignal.timeout(CAP_MS) })).text(); } catch { return ""; } };
/** the page the server serves holds `mark` — asked until it does (a loaded computer may answer a single 5 s try late) */
const pageHas = (mark: string) => until(async () => (await page()).includes(mark), WIN ? 45000 : 20000);
const journal = () => { try { return JSON.parse(read(join(U, "journal.json"))); } catch { return null; } };
/** Restart to update as the page does it: with the id of the staged copy it shows */
const applyNow = async () => api("/api/update/apply", "POST", { id: (await api("/api/update/core")).j.staged?.id });
/** press a button that restarts: wait for the swap to finish and the server (a new pid) to answer */
let lastApply: unknown = null; // the answer of the last apply/undo, named in a failed check's detail
async function restartVia(path: string, want: string): Promise<boolean> {
  const before = serverNow(), atBefore = journal()?.at, r = path.endsWith("apply") ? await applyNow() : await api(path, "POST", { id: (await api("/api/update/core")).j.last?.at }); lastApply = { status: r.status, j: r.j };
  if (r.status !== 200) return false;
  // The condition: the journal says `want`, and a new server process answers. It ends at once on another outcome (this
  // swap ended as something else and its swapper is gone); the bound is only a ceiling: the swapper's own limits are
  // 60 s for the old server to end, 10 s per held file and 120 s for the new server to answer.
  const otherEnd = () => { const j = journal(); return !!j && j.at !== atBefore && j.state !== want && ["done", "undone", "rolledback"].includes(j.state) && !SWP.swapperRuns(A, j); };
  const t0 = Date.now(); let ok = false, lacks = "", unanswered = 0;
  await until(async () => { if (otherEnd()) return true; return (ok = await (async () => { const j = journal(); if (!j || j.state !== want) { lacks = `journal ${j?.state}`; return false; } if (!replaced(before)) { lacks = `no new server: now ${JSON.stringify(serverNow())}, before ${JSON.stringify(before)}`; return false; }
    try { const s = (await api("/api/info", "GET", undefined, CAP_MS / 4)).status; lacks = `status ${s}`; return s === 200; } catch (e) { unanswered++; lacks = `no answer at ${read(join(STATE, "url")).trim().replace(/\?.*/, "")}: ${(e as Error).name} ${(e as Error).message}`; return false; } })()); }, WIN ? 200000 : 60000);
  // not there in time: how long it waited, where the swapper was, and what it and the new server wrote
  if (!ok) { const j = journal(); lastApply = { ...(lastApply as object), waitedMs: Date.now() - t0, lacks, unanswered, journal: j?.state, steps: j?.steps?.length, swapper: swapper(), pid: pidNow(), swapLog: read(join(U, "swap.log")).slice(-400), serverLog: read(join(STATE, "server.log")).replace(/token=[^\s"]+/g, "token=…").slice(-400) }; }
  pids.add(pidNow()); return ok;
}

/** An update and its Undo, from a folder and from GitHub; what refuses it, stops it half-way or fails after it. */
async function swapCases() {
  { const again = cli("start", "-d"); check("a start while APAD runs says so, without a path inside its folder", again.code === 0 && /^apad: already running \(pid \d+\)\s*$/.test(again.out), `${again.code} ${again.out.replace(/token=[^\s"]+/g, "token=…")}`); }
  const P0 = personalTree(), T0 = tree(A);

  // ---- newer versions ----
  const MARK = "<!-- update-test: version B -->";
  const B = newer("newer B", "test-B", (d) => {
    writeFileSync(join(d, "web", "index.html"), read(join(d, "web", "index.html")) + MARK + "\n");
    writeFileSync(join(d, "docs", "added-by-b.txt"), "new in B\n");
    rmSync(join(d, "README.md"));
    if (WIN) for (const f of ["web/index.html", "server/main.ts", "Start APAD (Windows).vbs"]) writeFileSync(join(d, ...f.split("/")) + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\n");
  });
  const C = newer("broken C", "test-C", (d) => writeFileSync(join(d, "server", "main.ts"), 'console.log("reading the settings");console.error("apad: FAIL — test: the fake address http://someone:fakepw@127.0.0.1/?token=fake-1 with password=fake-2 cannot be used; refused " + ' + JSON.stringify([ACCESS.slice(0, 10), ACCESS.slice(10)]) + '.join(""));process.exit(3);\n')); // in two halves: a file that held it whole would be refused at the stage
  if (WIN) check("windows: the source files carry the mark of the web (the case is real)", hasMark(join(B, "server", "main.ts")));

  // ---- refusals ----
  const r1 = await api("/api/update/stage", "POST", { source: home }), r2 = await api("/api/update/stage", "POST", { source: A });
  check("a folder that is not an APAD folder, and this folder itself, are refused in plain words", r1.status === 400 && /not an APAD folder/.test(r1.j.error) && r2.status === 400 && /this APAD folder itself/.test(r2.j.error), `${said(r1)} | ${said(r2)}`);
  const D = newer("tampered D", "test-D", () => {}); writeFileSync(join(D, "web", "app.css"), read(join(D, "web", "app.css")) + "/* changed after its list was made */\n");
  const r4 = await api("/api/update/stage", "POST", { source: D });
  check("a folder whose files do not match its own list is refused, nothing staged", r4.status === 400 && /do not match its own list \(web\/app\.css differs\)/.test(r4.j.error) && !existsSync(join(U, "staging")), said(r4));
  if (!WIN) { // QJ-05: a program file that is a link to a file outside the source is never brought in
    const secret = join(home, "outside-the-source.txt"); writeFileSync(secret, "not part of any APAD\n");
    const E = newer("linked E", "test-E", (d) => { rmSync(join(d, "docs", "SPEC.md")); require("node:fs").symlinkSync(secret, join(d, "docs", "SPEC.md")); });
    const r5 = await api("/api/update/stage", "POST", { source: E });
    check("a folder with a program file that is a link to a place outside it is refused, nothing staged", r5.status === 400 && /docs\/SPEC\.md is a link to a place outside/.test(r5.j.error) && !existsSync(join(U, "staging")), said(r5));
  }
  const r3 = await api("/api/update/apply", "POST");
  check("Restart to update without a staged version is refused", r3.status === 409, said(r3));

  // ---- stage + verify ----
  const s1 = await api("/api/update/stage", "POST", { source: B });
  check("stage: the new version is copied and checked; the portal says it is ready", s1.status === 200 && s1.j.text === "Version test-B is ready. Restart to update." && s1.j.staged.added === 2 && s1.j.staged.removed === 1 && s1.j.staged.changed >= 1, `${s1.status} ${JSON.stringify(s1.j)}`);
  { // the page shows one staged copy; another one is staged before its Restart to update arrives
    const shown = s1.j.staged.id, again = await api("/api/update/stage", "POST", { source: B }), none = journal(), p0 = pidNow();
    const other = await api("/api/update/apply", "POST", { id: shown }), bare = await api("/api/update/apply", "POST");
    check("Restart to update for a staged copy that is no longer the one ready (or that names none) is refused in plain words, and nothing is started", again.status === 200 && again.j.staged.id !== shown && other.status === 409 && /^The version that was ready has been replaced in the meantime, so nothing was changed\.$/.test(other.j.error) && other.j.staged?.id === again.j.staged.id && bare.status === 409 && /Reload the page/.test(bare.j.error)
      && JSON.stringify(journal()) === JSON.stringify(none) && pidNow() === p0, `${said(other)} | ${said(bare)} | journal ${journal()?.state ?? "none"}`);
  }
  { // what the staged version is to the running one, from the two lists of program files
    const R = (await import("../server/update-core")).relation, d = (version: string, committed = "") => ({ version, committed });
    const got = [R(d("2026-01-02 aaaaaaa"), d("2026-01-02 aaaaaaa")), R(d("2026-01-02 aaaaaaa"), d("2026-01-01 bbbbbbb")), R(d("2026-01-02 aaaaaaa"), d("2026-01-03 bbbbbbb")), R(d("2026-01-02 a", "2026-01-02T10:00:00Z"), d("2026-01-02 b", "2026-01-02T09:00:00Z")), R(d("2026-01-02 a"), d("2026-01-02 b")), R(d("unknown"), d("unknown")), R(null, d("2026-01-02 a")),
      R(d("1.2.0", "2026-01-02T10:00:00Z"), d("1.10.0", "2026-01-01T10:00:00Z")), R(d("1.3.0"), d("1.3.0-pre.2")), R(d("1.2.0"), d("1.2.0")), R(d("2026-01-02 a", "2026-01-02T10:00:00Z"), d("1.0.0", "2026-01-03T10:00:00Z")), R(d("1.0.0", "2026-01-03T10:00:00Z"), d("2026-01-02 a", "2026-01-02T10:00:00Z")),
      R(d("v1.0.0"), d("1.0.0")), ...["2026-01-02", "2026-01-04"].map((x) => R({ ...d("v1.0.0", "2026-01-03T10:00:00Z"), commit: "a" }, { ...d("v1.0.0", `${x}T10:00:00Z`), commit: "b" }))]; // D136
    check("the staged version against the running one: same, older, newer, older within a day by its time, and not told when it is not known", JSON.stringify(got) === JSON.stringify(["same", "older", "newer", "older", null, null, null, "newer", "older", "same", "newer", "older", "same", "older", "newer"]), JSON.stringify(got));
  }
  check("stage: nothing of the install changed yet", diff(T0, tree(A)).length === 0, diff(T0, tree(A)).join(", "));
  if (WIN) check("windows: the staged files carry no mark of the web (byte copy)", !["web/index.html", "server/main.ts", "Start APAD (Windows).vbs"].some((f) => hasMark(join(U, "staging", ...f.split("/")))));

  // ---- swap ----
  const ok1 = await restartVia("/api/update/apply", "done");
  const T1 = tree(A);
  check("swap: the new version runs after Restart to update", ok1 && await pageHas(MARK), read(join(U, "swap.log")).slice(-500) + " | " + JSON.stringify(journal())?.slice(0, 300));
  check("swap: a file the old manifest lists and the new one not is removed (kept for Undo); a new file is added", !existsSync(join(A, "README.md")) && existsSync(join(U, "previous", "README.md")) && existsSync(join(A, "docs", "added-by-b.txt")));
  check("swap: the program files equal the new version exactly; the manifest names it", diff(T1, tree(B)).length === 0 && version() === "test-B", diff(T1, tree(B)).join(", ") + " " + version());
  { const n = await api("/api/update/news"); check("swap: an install from before the program carried its CHANGELOG.md has it after the update, and the Update page's news come from it (D122 g)", !T0["CHANGELOG.md"] && !!T1["CHANGELOG.md"] && n.status === 200 && n.j.sections.length > 1, `${n.status} ${JSON.stringify([n.j.releases, n.j.sections?.length, !!T0["CHANGELOG.md"], !!T1["CHANGELOG.md"]])}`); }
  check("swap: everything in PERSONAL is byte-identical", diff(P0, personalTree()).length === 0, diff(P0, personalTree()).join(", "));
  { // I3: once done, the version just installed is never offered as staged, while the staged copy may still be deleted
    await until(async () => (await api("/api/update/core")).j.busy === false, WIN ? 60000 : 20000); // busy while the finished swapper still deletes the leftover
    const info = (await api("/api/info")).j, core = (await api("/api/update/core")).j, staged = existsSync(join(U, "staging"));
    check("swap: the portal reports the update once and offers nothing as staged", !core.staged && info.update?.state === "done" && core.canUndo === true && !core.busy,
      JSON.stringify({ staging: staged ? readdirSync(join(U, "staging")).length + " entries" : "gone", staged: core.staged ?? null, update: info.update ?? null, canUndo: core.canUndo, busy: core.busy, journal: journal()?.state }) + " swap.log: " + read(join(U, "swap.log")));
    check("swap: the staged copy is deleted", await until(() => !existsSync(join(U, "staging")) && !existsSync(join(U, "staged.json")), WIN ? 30000 : 10000), existsSync(join(U, "staging")) ? `${readdirSync(join(U, "staging")).length} entries left; swap.log: ${read(join(U, "swap.log")).slice(-300)}` : "staged.json left");
  }
  if (WIN) check("windows: the installed files carry no mark of the web", !["web/index.html", "server/main.ts", "Start APAD (Windows).vbs"].some((f) => hasMark(join(A, ...f.split("/")))));
  else check("linux: the launcher keeps its exec bit", (statSync(join(A, "apad")).mode & 0o111) !== 0);
  await api("/api/update/seen", "POST");
  { const i = await api("/api/info"); check("the update note is said once (OK)", !i.j.update, `${i.status} ${JSON.stringify(i.j.update ?? null)}`); }

  // ---- undo ----
  { const j0 = journal(), p0 = pidNow(), other = await api("/api/update/undo", "POST", { id: "2020-01-01T00:00:00.000Z" }), bare = await api("/api/update/undo", "POST");
    check("Undo asked about another update than the last one (or about none) is refused in plain words, and nothing is started", other.status === 409 && /^Another update went in since this page asked, so nothing was changed\./.test(other.j.error) && bare.status === 409 && /Reload the page/.test(bare.j.error) && JSON.stringify(journal()) === JSON.stringify(j0) && pidNow() === p0, `${said(other)} | ${said(bare)}`); }
  const ok2 = await restartVia("/api/update/undo", "undone");
  { const n = await api("/api/update/news"); check("undo to a version without CHANGELOG.md: the file is gone again, and the Update page is left with the Releases page (D122 g)", !existsSync(join(A, "CHANGELOG.md")) && n.status === 200 && n.j.sections.length === 0 && !!n.j.releases, `${n.status} ${JSON.stringify(n.j).slice(0, 200)}`); }
  check("undo: the previous version is back, byte for byte (removed file back, added file gone, its manifest too)", ok2 && diff(T0, tree(A), true).length === 0 && !(await page()).includes(MARK), diff(T0, tree(A)).join(", "));
  { const c = await api("/api/update/core"); check("undo: PERSONAL still byte-identical; no second undo offered", diff(P0, personalTree()).length === 0 && c.j.canUndo === false, `${diff(P0, personalTree()).join(", ")} | core ${c.status} canUndo ${c.j.canUndo} ${JSON.stringify(c.j.error ?? null)}`); }

  // ---- D68: the latest GitHub release → Check for updates → Download → Restart to update → Undo ----
  {
    const R = await import("../server/release"), { programFiles } = await import("../server/layout");
    const GMARK = "<!-- update-test: a GitHub release -->";
    const tag = tagAfter(version()), num = tag.slice(1); // newer than this checkout, also when it stands on a release's tag
    const G = newer("release G", num, (d) => writeFileSync(join(d, "web", "index.html"), read(join(d, "web", "index.html")) + GMARK + "\n"));
    const commit = "abcdef1".padEnd(40, "0");
    const { pkg } = R.pack(R.folderFiles(G, programFiles(G, "install")), { version: tag, commit, committed: "2099-01-01T00:00:00Z", repo: "test-owner/APAD" });
    gh.publish(tag, "Shown as plain text: <b>not bold</b>.", [{ name: `apad-${tag}.apadpkg`, data: pkg }, { name: "SHA256SUMS", data: Buffer.from(`${createHash("sha256").update(pkg).digest("hex")}  apad-${tag}.apadpkg\n`) }], { published: "2099-01-02T03:04:05Z" });
    const said: unknown[] = [];
    const a1 = await api("/api/update?auto=1"); said.push(a1.j);
    check("github: the page opening is offered the newer release (D118), not only Check for updates", a1.status === 200 && a1.j.release?.state === "available" && a1.j.release.version === num, JSON.stringify(a1.j));
    { const kept = await api("/api/update?auto=1"), told = [a1, kept].map((x) => [x.j.release?.date, x.j.release?.size, x.j.at]); check("github: the page is told the day and time of the newer release, the size of its package and when GitHub was asked, also from the answer that is kept", told.every((x) => x[0] === "2099-01-02T03:04:05Z" && x[1] === pkg.length && Math.abs(Date.now() - x[2]) < 3600e3) && Math.abs(told[0][2] - told[1][2]) < 60e3, JSON.stringify(told)); }
    const c1 = await api("/api/update"); said.push(c1.j);
    check("github: Check for updates finds the newer release — its version and notes (plain text)", c1.status === 200 && c1.j.checkout === false && c1.j.release?.state === "available" && c1.j.text === `Version ${num} is available.` && c1.j.release.notes === "Shown as plain text: <b>not bold</b>.", JSON.stringify(c1.j));
    const d1 = await api("/api/update/release", "POST"); said.push(d1.j);
    check("github: Download → hash checked, staged by the update core; nothing of the install changed yet", d1.status === 200 && d1.j.text === `Version ${num} is ready. Restart to update.` && (await api("/api/update/core")).j.staged?.source === `GitHub release ${tag}` && diff(T0, tree(A)).length === 0, `${d1.status} ${JSON.stringify(d1.j)}`);
    const okG = await restartVia("/api/update/apply", "done");
    check("github: Restart to update puts the release in place; the portal serves it", okG && await pageHas(GMARK) && version() === tag && (await api("/api/update/core")).j.version === num && (await api("/api/info")).j.update?.version === num && diff(P0, personalTree()).length === 0, JSON.stringify(journal())?.slice(0, 300));
    const a2 = await api("/api/update?auto=1"); said.push(a2.j);
    check("github: after the restart the page opening asks afresh: up to date, nothing offered (D118)", a2.j.release?.state === "current", JSON.stringify(a2.j));
    const c2 = await api("/api/update"); said.push(c2.j);
    check("github: afterwards the same release is up to date, nothing offered", c2.j.release?.state === "current" && /up to date/.test(c2.j.text), JSON.stringify(c2.j));
    await api("/api/update/seen", "POST");
    const okU = await restartVia("/api/update/undo", "undone");
    check("github: Undo last update brings the previous version back, byte for byte", okU && diff(T0, tree(A), true).length === 0 && !(await page()).includes(GMARK), JSON.stringify({ okU, apply: lastApply, diff: diff(T0, tree(A), true) }));
    const seenApi = gh.seen.filter((x) => x.host === "api"), seenObj = gh.seen.filter((x) => x.host === "objects");
    const cfgFile = join(A, "PERSONAL", "APAD.config.md"), inFiles: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (p === cfgFile) continue; if (statSync(p).isDirectory()) walk(p); else if (readFileSync(p).includes(GH_TOKEN)) inFiles.push(p.slice(base.length)); } }; walk(base);
    check("github: the token only in the Authorization header to the API — not to the storage host, in no log, answer or file but the settings",
      seenApi.length >= 3 && seenApi.every((x) => x.auth === `Bearer ${GH_TOKEN}`) && seenObj.length === 2 && seenObj.every((x) => x.auth === null) && !JSON.stringify(said).includes(GH_TOKEN) && inFiles.length === 0, JSON.stringify({ inFiles, seen: gh.seen.slice(0, 6) }));
  }

  // ---- a new version whose server does not start → rolled back ----
  const s2 = await api("/api/update/stage", "POST", { source: C });
  const ok3 = s2.status === 200 && await restartVia("/api/update/apply", "rolledback");
  const info3 = (await api("/api/info")).j.update;
  check("a failing new server: rolled back, the previous version runs again, the portal says so with the reason that server gave, secrets masked (D130)", ok3 && diff(T0, tree(A), true).length === 0 && info3?.error === SWP.notUpdated(running(), "The new version did not start. It left this message:\ntest: the fake address http://…@127.0.0.1/?token=… with password=… cannot be used; refused …\n", "Restart the computer").replace("\n ", "\n") && !/fakepw|fake-\d/.test(read(join(U, "journal.json"))) && !read(join(U, "journal.json")).includes(ACCESS) && info3.error.endsWith(`, then choose Retry. Version ${running()} still runs; nothing of yours was changed.`), JSON.stringify([said(s2), lastApply, info3, diff(T0, tree(A))]));
  check("a new version that said nothing, and one that ran into the limit: the text claims no more than that (D130)", SWP.didNotStart("1", { slow: false, said: "" }) === "The new version did not start. Restart the computer, then choose Retry. Version 1 still runs; nothing of yours was changed." && SWP.didNotStart("1", { slow: true, said: "" }).startsWith("The new version was still not ready after 2 minutes, so it was stopped. Wait until the computer is less busy, then choose Retry. Version 1 still runs"), SWP.didNotStart("1", { slow: true, said: "" }));
  { const net = SWP.didNotStart("1", { slow: false, said: 'cannot listen on 192.168.1.20: no such address on this computer — choose "this computer" in APAD menu → Settings' }), port = SWP.didNotStart("1", { slow: false, said: "port 7717 on 127.0.0.1 is already in use (another APAD or program?) — choose another port in APAD menu → Settings" });
    check("a new version that did not start because of a setting: the text names the setting and never says to restart the computer", /In APAD menu → Settings → More settings, set "Who can open this page" to this computer, then choose Retry\./.test(net) && /Put that right in APAD menu → Settings, then choose Retry\./.test(port) && ![net, port].some((x) => /[Rr]estart the computer/.test(x)), net + port); }
  check("after a rollback the staged version is still there (Retry possible) and PERSONAL is untouched", existsSync(join(U, "staging", "server", "main.ts")) && diff(P0, personalTree()).length === 0);

  // ---- a program file held by another program → rolled back, named; Retry once it is free ----
  await api("/api/update/stage", "POST", { source: B });
  const held = "web/index.html";
  if (WIN) { // a real lock: opened with no sharing, as an editor or a virus scanner may do
    // The holder says when it holds the file (it retries the open, and holds for as long as this test lives); probing by
    // renaming the file away and back would leave gaps in which a holder finds no file.
    holder = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", `$f=$null; for ($i=0; $i -lt 600 -and -not $f; $i++) { try { $f=[IO.File]::Open($env:F,'Open','Read','None') } catch { Start-Sleep -Milliseconds 100 } }; if ($f) { [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); Start-Sleep 900; $f.Close() }`], { env: { ...process.env, F: join(A, "web", "index.html") }, stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
    const said = await Promise.race([(async () => { let t = ""; for await (const c of holder!.stdout as ReadableStream<Uint8Array>) { t += new TextDecoder().decode(c); if (t.includes("held")) return true; } return false; })(), Bun.sleep(90000).then(() => false)]);
    let locked = false; try { require("node:fs").renameSync(join(A, held), join(A, held) + ".probe"); require("node:fs").renameSync(join(A, held) + ".probe", join(A, held)); } catch { locked = true; }
    check("a held program file (test setup): the other program holds it before the update is applied", said && locked, JSON.stringify({ said, locked }));
    heldNow = held;
  } else writeFileSync(lockFile, held);
  const ok4 = await restartVia("/api/update/apply", "rolledback");
  const info4 = (await api("/api/info")).j.update;
  const by4 = WIN ? info4?.error?.match(/^(.+) is using a file of APAD/)?.[1] : null; // Windows names the program that holds it: the test's PowerShell
  check("a held program file: rolled back; the program that holds it where the system tells it, else the folder in full, one next step", ok4 && info4?.file === held && (!WIN || /powershell/i.test(by4 ?? "")) && info4?.error === SWP.whyNot(running(), new SWP.Locked(held, join(A, "web", "index.html"), by4)) && info4.error.includes(join(A, "web")) === !by4 && diff(T0, tree(A), true).length === 0, JSON.stringify([info4, diff(T0, tree(A))]));
  if (holder) { holder.kill(); await holder.exited; holder = null; heldNow = ""; } else rmSync(lockFile, { force: true });
  const ok5 = await restartVia("/api/update/apply", "done");
  check("Retry once the file is free: the update goes in", ok5 && diff(tree(B), tree(A)).length === 0, JSON.stringify({ ok5, diff: diff(tree(B), tree(A)), apply: lastApply, journal: journal(), pid: pidNow() }));

  // ---- a folder the user may not write in → rolled back, with that reason and not "in use"; Retry once it is writable ----
  if (WIN || process.getuid!() !== 0) { // root may write everywhere
    const back = await restartVia("/api/update/undo", "undone"); await api("/api/update/stage", "POST", { source: B });
    const web = join(A, "web"), TW = tree(A), acl = (...a: string[]) => Bun.spawnSync(["icacls", web, ...a], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any).exitCode === 0;
    const lock = () => (WIN ? acl("/deny", "*S-1-1-0:(OI)(CI)(WD,AD,DE,DC)") : (chmodSync(web, 0o555), true)), free = () => (WIN ? acl("/remove:d", "*S-1-1-0") : (chmodSync(web, 0o755), true));
    // a session whose backup/restore privileges are enabled (an elevated remote one) is refused by no folder: as in launch-test
    const bound = !WIN || !/SeRestorePrivilege\s.*Enabled/.test(Bun.spawnSync(["whoami.exe", "/priv"], { stdout: "pipe", windowsHide: true } as any).stdout.toString()), set = bound && lock();
    if (!bound) { await restartVia("/api/update/apply", "done"); console.log("ok   update: skip: this session holds backup rights (an elevated remote one), so no folder refuses it; the folder the user may not write in is not tested here"); }
    else {
      let okR = false, note: any = null, freed = false;
      try { okR = await restartVia("/api/update/apply", "rolledback"); note = (await api("/api/info")).j.update; } finally { freed = free(); }
      const want = `Your user may not change the folder ${web}. Find that folder in ${WIN ? "File Explorer" : "your file manager"}, open its properties and allow your user to change that folder and everything in it, then choose Retry. Version ${running()} still runs; nothing of yours was changed.`;
      check("a folder of the program the user may not write in: rolled back, the file named with that reason (never \"in use\"), Retry offered", back && set && okR && note?.file === held && note?.error === want && note.retry === true && note.cause === "environment" && diff(TW, tree(A), true).length === 0, JSON.stringify({ back, set, okR, note, apply: okR ? null : lastApply, diff: diff(TW, tree(A), true) }));
      const okW = await restartVia("/api/update/apply", "done");
      check("Retry once the folder is writable: the update goes in", freed && okW && diff(tree(B), tree(A)).length === 0, JSON.stringify({ freed, okW, apply: okW ? null : lastApply }));
    }
    // the same codes stand for both on Windows: the evidence decides
    const SWo = await import("./swap"), f = join(A, held), err = (code: string) => Object.assign(new Error("test"), { code });
    const o = [SWo.obstacle(err("EBUSY"), f, held), SWo.obstacle(err("EPERM"), f, held), SWo.obstacle(err("ENOSPC"), f, held)];
    check("an error code alone is no reason: busy = in use; refused, though the folder and the file can be written = in use on Windows, the error itself elsewhere; another code stays itself",
      o[0] instanceof SWo.Locked && (WIN ? o[1] instanceof SWo.Locked : (o[1] as any).code === "EPERM") && (o[2] as any).code === "ENOSPC" && !readdirSync(web).some((n) => n.startsWith(".apad-write-test")), o.map(String).join(" | "));
  }

  { // the sentences of the other reasons: another user's folder (named when the system has a name), a full drive, an unknown one
    const U2 = (o?: string) => SWP.whyNot("1", new SWP.Unwritable("a/b", "/x/a", "folder", o)), code = (c?: string) => SWP.whyNot("1", Object.assign(new Error("boom /x/secret"), c ? { code: c } : {})), all = [U2(), U2("ana"), U2("root"), U2(""), code("ENOSPC"), code("EIO"), code()];
    check("why an update did not go in: every sentence says what to do first, Retry, then what is so now; another user by name and what to ask for; a full drive; an unknown reason without the raw error", all.every((t) => t.endsWith(", then choose Retry. Version 1 still runs; nothing of yours was changed.") && !/boom|secret/.test(t))
      && /another user of this computer, ana, .*Ask ana or an administrator of this computer to allow your user to change that folder/.test(all[1]) && /administrator \(root\).*Ask an administrator/.test(all[2]) && /belongs to another user, .*Ask an administrator/.test(all[3]) && /drive APAD is on is full/.test(all[4]) && all.slice(5).every((t) => /does not know why/.test(t)), all.join(" | ")); }

  // ---- another server of this folder still running (its own pid file, not the pid handed over) → nothing changes ----
  { const fs = require("node:fs"), d = join(base, "busy folder"), st = join(d, "PERSONAL", "state"); fs.mkdirSync(join(d, "PERSONAL", "update"), { recursive: true }); fs.mkdirSync(st, { recursive: true });
    const live = Bun.spawn([process.execPath, "-e", "await Bun.sleep(3600_000)", asServerOf(d)], { stdout: "ignore", stderr: "ignore" }); await until(() => !!SWP.commandLine(live.pid)?.includes("Bun.sleep(3600_000)")); /* its own command line: just after the fork it still shows this process's */ writeFileSync(join(st, "apad.pid"), `${live.pid}\n`);
    writeFileSync(join(d, "PERSONAL", "update", "journal.json"), JSON.stringify({ state: "swapping", kind: "update", version: "new", fromVersion: "old", pid: 2_147_483_644 /* no system gives this number out; that of a program just ended may be another's a moment later (Windows) */, argv: [], bun: process.execPath, stateDir: st, steps: [], at: new Date().toISOString() }));
    const prev = process.env.APAD_TEST_SWAP_RETRY_MS; process.env.APAD_TEST_SWAP_RETRY_MS = "600";
    const rc = await (await import("./swap")).run(d); process.env.APAD_TEST_SWAP_RETRY_MS = prev ?? ""; if (!prev) delete process.env.APAD_TEST_SWAP_RETRY_MS;
    const jj = JSON.parse(read(join(d, "PERSONAL", "update", "journal.json"))); live.kill(); await live.exited;
    check("the swap waits for the folder's own server too: one still running → nothing changed, said plainly (its pid file kept)", rc === 1 && jj.state === "rolledback" && /Another APAD of this folder was still running/.test(jj.error) && read(join(st, "apad.pid")).trim() === String(live.pid), JSON.stringify(jj)); }

  // ---- cut off half-way → the next double-click / start puts it back ----
  { // an undo that a held file stops half-way: the portal says why until it is answered, and the next start finishes it
    writeFileSync(lockFile, "web/index.html"); const p0 = serverNow();
    const r = await api("/api/update/undo", "POST", { id: (await api("/api/update/core")).j.last?.at });
    const core = async () => { try { return (await api("/api/update/core")).j; } catch { return null; } };
    const up = await until(async () => { return replaced(p0) && !!(await core())?.interrupted; }, WIN ? 200000 : 60000); pids.add(pidNow());
    const c = await core(), u = (await api("/api/info")).j.update, again = await api("/api/update/undo", "POST", { id: c?.last?.at });
    await api("/api/update/seen", "POST"); const after = (await api("/api/info")).j.update, still = (await core())?.interrupted;
    const WHY = /^Going back to .+ did not finish\. Another program is using a file of APAD in the folder .+ then quit APAD and start it again: it finishes that then\.$/;
    check("an undo stopped half-way by a held file: the portal says what is in the way and what helps, a second Undo gets the same answer, OK hides the notice while the menu keeps the reason",
      r.status === 200 && up && WHY.test(c?.interrupted ?? "") && u?.stuck === true && u.kind === "undo" && u.error === c.interrupted && again.j.error === c.interrupted && after === null && still === c.interrupted && journal()?.state === "undoing",
      JSON.stringify({ r: said(r), up, core: c?.interrupted, note: u, again: said(again), after, journal: journal()?.state, log: read(join(U, "swap.log")).slice(-300) }));
    rmSync(lockFile, { force: true }); cli("stop"); await until(() => !pidNow(), 15000); cli("start", "-d"); pids.add(pidNow());
  }
  const ok6 = journal()?.state === "undone" && !journal()?.error && (await api("/api/update/core")).j.interrupted === null;
  await api("/api/update/stage", "POST", { source: B });
  cli("stop"); await until(() => !pidNow(), 10000);
  const SW = await import("./swap");
  const j: any = { state: "swapping", kind: "update", version: "test-B", fromVersion: "x", pid: 0, argv: [], bun: process.execPath, stateDir: STATE, steps: [], at: new Date(Date.now() - 120_000).toISOString() }; // not just being started
  SW.saveJournal(A, j); SW.place(A, j); j.state = "swapping"; SW.saveJournal(A, j); // all files placed, then the swapper "died"
  const mid = diff(T0, tree(A)).length;
  { // a program file held while the start puts the update back: said in one sentence, retried, left for the next start
    writeFileSync(lockFile, "web/index.html");
    const sh = cli("start", "-d"); pids.add(pidNow()); const jh = journal()?.state;
    rmSync(lockFile, { force: true }); cli("stop"); await until(() => !pidNow(), 15000);
    check("a held file while the start puts an interrupted update back: the start says so in one sentence, the update stays recoverable for the next start",
      sh.out.includes(`The last update was cut off, and the previous version could not be put back yet. Another program is using a file of APAD in the folder ${join(A, "web")}. Close other programs that may use this folder, or restart the computer, then start APAD again.`) && jh === "swapping",
      JSON.stringify({ said: sh.out.replace(/token=[^\s"]+/g, "token=…").slice(-400), journal: jh, ms: sh.ms }));
  }
  const st2 = cli("start", "-d"); pids.add(pidNow());
  check("an update cut off half-way is put back by the next start before anything runs", ok6 && mid > 0 && st2.code === 0 && diff(T0, tree(A), true).length === 0 && journal()?.state === "rolledback", JSON.stringify([ok6, mid, st2.out.slice(-300), diff(T0, tree(A)), journal()?.state, ok6 ? null : lastApply]));
  { // the same from the portal: Restart APAD on the Update page (a restart starts the server without the launcher)
    const p0 = serverNow(), cut2 = { ...j, steps: [], at: new Date(Date.now() - 120_000).toISOString(), state: "swapping" }; delete cut2.error; SW.saveJournal(A, cut2); SW.place(A, cut2); cut2.state = "swapping"; SW.saveJournal(A, cut2);
    const half = diff(T0, tree(A)).length, told = (await api("/api/update/core")).j.interrupted, r = await api("/api/restart", "POST"), up = await until(async () => { try { return replaced(p0) && (await api("/api/update/core")).status === 200; } catch { return false; } }, WIN ? 200000 : 60000); pids.add(pidNow());
    const c = up ? (await api("/api/update/core")).j : {}; check("an update cut off half-way is put back by Restart APAD in the portal too, before the new server runs", half > 0 && !!told && r.status === 200 && up && diff(T0, tree(A), true).length === 0 && journal()?.state === "rolledback" && c.interrupted === null && c.last?.state === "rolledback", JSON.stringify([half, told, r.status, up, diff(T0, tree(A)).slice(0, 5), journal()?.state, c.interrupted]));
  }
  { // the repair itself fails in the restart (its record cannot be written: a folder has the name of its temporary file): APAD starts again all the same, and the next restart repairs
    const go = async () => { const p0 = serverNow(), r = await api("/api/restart", "POST"), up = await until(async () => { try { return replaced(p0) && (await api("/api/update/core")).status === 200; } catch { return false; } }, WIN ? 200000 : 60000); pids.add(pidNow()); return r.status === 200 && up; };
    const cut3 = { ...j, steps: [], at: new Date(Date.now() - 120_000).toISOString(), state: "swapping" }; delete cut3.error; SW.saveJournal(A, cut3); SW.place(A, cut3); cut3.state = "swapping"; SW.saveJournal(A, cut3); const inWay = join(U, `journal.json.${pidNow()}.tmp`); mkdirSync(inWay);
    const first = await go(), left = journal()?.state; rmSync(inWay, { recursive: true, force: true }); const second = await go();
    check("a restart whose repair of an unfinished update fails starts APAD all the same, and the next one repairs", first && left === "swapping" && second && journal()?.state === "rolledback" && diff(T0, tree(A), true).length === 0, JSON.stringify([first, left, second, journal()?.state]));
  }

  // ---- no old manifest → nothing is deleted ----
  rmSync(join(A, "program-manifest.json"));
  const stage7 = await api("/api/update/stage", "POST", { source: B });
  const ok7 = await restartVia("/api/update/apply", "done");
  check("no old manifest: the update goes in but removes nothing", ok7 && existsSync(join(A, "README.md")) && await pageHas(MARK), JSON.stringify({ ok7, stage: { status: stage7.status, j: stage7.j }, apply: lastApply, journal: journal(), log: read(join(U, "swap.log")).slice(-300) }));
}
// what the parts after the first share: two versions to go back and forth between, and the file that plants a cut or a delay
const cutFile = join(base, "cut.txt");
let both: { X: string; Y: string } | null = null;
const versions = () => both ??= { X: newer("newer X", "test-X", (d) => writeFileSync(join(d, "docs", "added-by-x.txt"), "new in X\n")), Y: newer("newer Y", "test-Y", (d) => writeFileSync(join(d, "docs", "added-by-y.txt"), "new in Y\n")) };
const swapGone = () => until(() => { const j = journal(); return !!j?.swapPid && !SWP.swapperRuns(A, j); }, WIN ? 150000 : 60000);
// ---- the finish sequence walked (SPEC D60): every step made to fail, and the swapper cut off right after every
// step (and right after the new server answered), each followed by a fresh start of APAD. Invariants: I1 an update
// whose new server answered is not put back by a later step's failure or cut, except one not recorded as done;
// I2 a version put back has its staged copy offered for Retry; I3 the running version is never offered as staged;
// I4 the swapper's every exit leaves the journal saying what happened; I5 no "busy" with a dead swapper.
async function finishCases() {
  const { X, Y } = versions();
  { const n = serverNow(), sameNumber = { pid: n.pid, mark: `${n.mark}0` }; // the waits below: a new server with the number the old one had is a new one
    check("a new server that got the number of the one before counts as new, the same server does not", !!n.mark && replaced(sameNumber) && !replaced(n) && replaced({ pid: n.pid + 1, mark: n.mark }), JSON.stringify(n)); }
  // cut:alive-now: the same cut, but the swapper takes 15 s to end and the restart follows at once (recover waits for it)
  const cases = [...SWP.FINISH.map((st) => `fail:${st}`), "cut:alive", "cut:alive-now", ...SWP.FINISH.map((st) => `cut:${st}`)];
  const bad: string[] = [];
  for (const c of cases) {
    const before = version(), next = before === "test-X" ? Y : X, want = before === "test-X" ? "test-Y" : "test-X";
    const cutsSaid = () => read(join(U, "swap.log")).split("the test cut it after alive").length - 1, cuts0 = cutsSaid(); // the swapper says so just before its exit
    const now = c === "cut:alive-now", atStage = swapper(), sg = await api("/api/update/stage", "POST", { source: next }); writeFileSync(cutFile, now ? "cut:alive linger" : c);
    // a planted cut is waited out (a user's restart comes later), except in cut:alive-now: there only until the swapper says it ends
    const ap = await applyNow(), apWho = ap.status === 200 ? "" : ` (swapper ${whoIs(Number(journal()?.swapPid) || 0)})`; const gone = now ? await until(() => cutsSaid() > cuts0, WIN ? 150000 : 60000) : await swapGone();
    const jAfter = journal()?.state; let busyDead = false, busyWho = ""; try { busyDead = (await (now ? api("/api/update/core") : coreSettled())).j.busy === true; if (busyDead && !now) busyWho = whoIs(Number(journal()?.swapPid) || 0); } catch {}
    rmSync(cutFile, { force: true }); cli("stop"); await until(() => !pidNow(), 15000);
    const sp = Number(journal()?.swapPid) || 0, spAlive = alive(sp); // what the start's recover() will see
    const st = cli("start", "-d"); pids.add(pidNow());
    const core = (await coreSettled()).j, v = version();
    const rolled = c === "fail:done" || c === "cut:alive" || c === "cut:alive-now"; // not recorded as done: put back (I2 then applies)
    const why: string[] = [];
    if (sg.status !== 200 || ap.status !== 200 || !gone || st.code !== 0) why.push(`setup stage ${said(sg)} at the stage call ${atStage}; apply ${said(ap)}${apWho} gone ${gone} start ${st.code}`);
    if (!rolled && (v !== want || core.last?.state !== "done")) why.push(`I1: ${v} / ${core.last?.state}`);
    if (rolled && (v !== before || core.last?.state !== "rolledback" || core.staged?.version !== want)) why.push(`I2: ${v} / ${core.last?.state} / staged ${core.staged?.version ?? "none"}`);
    if (core.staged && core.staged.version === v) why.push(`I3: ${v} offered as staged`);
    if (!["done", "rolledback", "placed"].includes(jAfter ?? "") || (c === "fail:done" && jAfter !== "rolledback")) why.push(`I4: journal ${jAfter} after the swapper`);
    if ((busyDead && !now) || core.busy) why.push(`I5: busy ${busyDead}/${core.busy} (${busyWho || whoIs(Number(journal()?.swapPid) || 0)})`); // cut:alive-now asks while its swapper still ends: busy is right then
    if (rolled) { const ok = await restartVia("/api/update/apply", "done"); if (!ok || version() !== want) why.push(`Retry: ${ok} ${version()} ${JSON.stringify(lastApply)}`); }
    if (why.length) bad.push(`${c}: ${why.join("; ")} | the start said ${JSON.stringify(st.out.trim().replace(/token=[^\s"]+/g, "token=…").slice(-300))} (swapper ${sp || "none"} ${spAlive ? "alive" : "gone"} just before it) | swap.log ${JSON.stringify(read(join(U, "swap.log")).slice(-400))}`);
  }
  check(`finish sequence: each of its ${SWP.FINISH.length} steps failing, and a cut after each (and after the new server answered), keep I1-I5 at the next start (${cases.length} cases)`, bad.length === 0, bad.join(" || "));
}
async function doneCases() {
  const { X, Y } = versions();
  // the worst moment: a stage issued the instant the journal says done, the finished swapper's deletions delayed
  // (`slowclean:<s>`). It ends with the new staging complete or a plain refusal, never with one deleted under it. The stage waits 8 s here (APAD_TEST_STAGE_WAIT_MS; 30 s for users).
  { const worst: string[] = [];
    const lockHolder = async () => { // another process that takes the staging lock, its command line naming this folder's server
      const f = join(base, "lock-holder.ts");
      writeFileSync(f, `const u = require(${JSON.stringify(join(import.meta.dir, "swap.ts"))}).takeStageLock(${JSON.stringify(A)}).release;\nconsole.log(u ? "held" : "refused"); await Bun.stdin.text(); u?.();\n`);
      const p = Bun.spawn([process.execPath, f, asServerOf(A)], { stdin: "pipe", stdout: "pipe", stderr: "inherit", windowsHide: true } as any) as any;
      const first = await p.stdout.getReader().read(), held = new TextDecoder().decode(first.value).startsWith("held");
      return { held, end: async () => { p.stdin.end(); await p.exited; } };
    };
    const atDone = async (secs: number) => { // an update applied; back at the instant it is recorded done
      const next = version() === "test-X" ? Y : X; const sg = await api("/api/update/stage", "POST", { source: next }); writeFileSync(cutFile, `slowclean:${secs}`);
      const old = journal()?.at, ap = await applyNow();
      const done = await until(() => { const j = journal(); return j?.state === "done" && j.at !== old; }, WIN ? 200000 : 60000);
      if (sg.status !== 200 || ap.status !== 200 || !done) worst.push(`setup (${secs} s): stage ${said(sg)} apply ${said(ap)} done ${done} ${swapper()}`);
      return version() === "test-X" ? Y : X; // what to stage now
    };
    { const src = await atDone(3), at = swapper(), t = Date.now(), r = await api("/api/update/stage", "POST", { source: src }), ms = Date.now() - t; await swapGone();
      const c = (await api("/api/update/core")).j, S = join(U, "staging"), off = existsSync(S) ? diff(tree(src), tree(S)) : ["no staging folder"];
      if (r.status !== 200 || c.staged?.id !== r.j.staged?.id || off.length) worst.push(`3 s: stage ${said(r)} after ${ms} ms (at the call ${at}); offered ${JSON.stringify(c.staged ?? null)}; differing ${off.slice(0, 5).join(", ")}`); }
    { const src = await atDone(20), at = swapper(), busy = (await api("/api/update/core")).j.busy, r = await api("/api/update/stage", "POST", { source: src });
      if (r.status !== 400 || r.j.error !== "The last update is still being finished. Try again in a moment." || busy !== true) worst.push(`20 s: stage ${said(r)} busy ${busy} (at the call ${at})`); await swapGone(); }
    { await atDone(5); const h = await lockHolder(), S = join(U, "staging"); await swapGone(); // the lock held as a running stage holds it (by an APAD server): the swapper leaves the folder alone
      const kept = existsSync(join(S, "program-manifest.json")), says = read(join(U, "swap.log")).includes("left for the next stage (a new version is being staged)"); await h.end();
      if (!h.held || !kept || !says) worst.push(`lock: taken ${h.held} staging kept ${kept} said ${says}`); }
    rmSync(cutFile, { force: true });
    check("a stage the instant an update is recorded done, while its swapper still has the leftover staging to delete: complete once that is over, refused in plain words when it takes longer than the stage waits (busy meanwhile), and a held staging lock keeps the swapper off the folder", worst.length === 0, worst.join(" || ") + ` | swap.log ${JSON.stringify(read(join(U, "swap.log")).slice(-400))}`);
  }
}
async function afterCases() {
  const { X, Y } = versions();
  // a start while a healthy swap is half-way through the files (it is held there: `holdswap`): it waits for it and
  // uses the server the swap started; one that takes longer than the start waits is left alone, said in plain words. The swap goes on
  // once the start is seen to wait, or has given up: no time of the one is measured against the other's
  { const worst: string[] = [];
    const HOLD = `${cutFile}.hold`, WAITING = `${cutFile}.waiting`;
    for (const [gives, wait] of [[false, 60000], [true, 2000]] as const) {
      const next = version() === "test-X" ? Y : X, want = version() === "test-X" ? "test-Y" : "test-X", was = journal()?.at, sg = await api("/api/update/stage", "POST", { source: next }); rmSync(WAITING, { force: true }); writeFileSync(HOLD, ""); writeFileSync(cutFile, "holdswap");
      const ap = await applyNow(), half = await until(() => { const j = journal(); return !!j && j.at !== was && j.state === "swapping" && j.steps.length > 0; }, WIN ? 150000 : 30000);
      env.APAD_TEST_RECOVER_WAIT_MS = String(wait); const s = Bun.spawn([process.execPath, join(A, "server", "cli.ts"), "start", "-d"], { cwd: base, env, stdout: "pipe", stderr: "pipe", windowsHide: true } as any) as any;
      const waits = await until(() => existsSync(WAITING) || s.exitCode !== null) && existsSync(WAITING); if (!gives) rmSync(HOLD, { force: true });
      const out = (await new Response(s.stdout).text()) + (await new Response(s.stderr).text()), code = await s.exited, atEnd = journal()?.state; delete env.APAD_TEST_RECOVER_WAIT_MS; rmSync(HOLD, { force: true });
      const done = await until(() => journal()?.state === "done", WIN ? 200000 : 60000); await swapGone(); rmSync(cutFile, { force: true }); pids.add(pidNow());
      const up = await until(async () => { try { return (await api("/api/info")).status === 200; } catch { return false; } }, 30000), c = up ? (await coreSettled()).j : { last: journal() };
      const told = waits && !gives ? code === 0 && /already running/.test(out) : waits && code === 1 && atEnd === "swapping" && out.includes(SWP.STILL_SWAPPING);
      if (sg.status !== 200 || ap.status !== 200 || !half || !told || !done || !up || version() !== want || c.last?.state !== "done") worst.push(`the start waits ${wait} ms (seen to wait ${waits}): stage ${said(sg)} apply ${said(ap)} half-way ${half}; start ${code} ${JSON.stringify(out.replace(/token=[^\s"]+/g, "token=…").slice(-300))} journal then ${atEnd}; done ${done} up ${up} ${version()} (wanted ${want}) ${c.last?.state} ${c.last?.error ?? ""}`);
      if (!done || !up) { cli("stop"); cli("start", "-d"); pids.add(pidNow()); }
    }
    check("a start while an update is half-way through the files: it waits, and the new version's own server is used; when that takes too long it starts nothing and says so; both end as the new version", worst.length === 0, worst.join(" || "));
  }
  // a freed pid is another program's a moment later (Windows hands them out again soon): a journal naming it holds
  // nothing up (every state and asker, and the staging lock: tools/update-states-test.ts). The real swapper's `busy` is above (20 s).
  { const other = Bun.spawn([process.execPath, "-e", "await Bun.sleep(600000)"], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true } as any), wrong: string[] = [], next = version() === "test-X" ? Y : X;
    try {
      const jf = join(U, "journal.json"), keep = journal(), put = (o: object) => writeFileSync(jf, JSON.stringify({ ...keep, ...o }, null, 1) + "\n"), core = async () => (await coreSettled()).j;
      if (keep?.state !== "done") wrong.push(`setup: journal ${keep?.state}`);
      put({ state: "placed", swapPid: other.pid }); const c0 = await core(); if (c0.busy !== false || !c0.interrupted) wrong.push(`mid-swap journal: busy ${c0.busy} interrupted ${c0.interrupted}`);
      put({ swapPid: other.pid }); const c1 = await core(); if (c1.busy !== false) wrong.push(`done journal: busy ${c1.busy}`);
      const s1 = await api("/api/update/stage", "POST", { source: next }); if (s1.status !== 200) wrong.push(`done journal: stage ${said(s1)}`);
      put({ swapPid: other.pid }); const ok = await restartVia("/api/update/apply", "done"); if (!ok) wrong.push(`apply: ${JSON.stringify(lastApply)}`);
      if (!alive(other.pid)) wrong.push("setup: the unrelated process ended early");
      if (wrong.length) wrong.push(whoIs(other.pid)); else await swapGone();
    } finally { other.kill(); await other.exited; }
    check("a finished swapper's pid that another program has by now: not busy, a stage is taken, Restart to update goes in; a mid-swap journal with it reads as interrupted", wrong.length === 0, wrong.join(" || "));
  }
  // I6: what is staged after a finished update is a new offer, whatever its version string says
  const i6: string[] = [];
  const offerAndApply = async (label: string, src: string, mark: string) => {
    const atStage = swapper(), sg = await api("/api/update/stage", "POST", { source: src }), core = (await api("/api/update/core")).j, ok = sg.status === 200 && await restartVia("/api/update/apply", "done");
    const has = existsSync(join(A, "docs", mark));
    if (!(sg.status === 200 && core.staged?.id && core.staged.id === sg.j.staged?.id && ok && has)) i6.push(`${label}: stage ${said(sg)} at the stage call ${atStage}; offered ${JSON.stringify(core.staged ?? null)} applied ${ok} file ${has} apply ${JSON.stringify(lastApply)} swap.log ${JSON.stringify(read(join(U, "swap.log")).slice(-300))}`);
  };
  const cur = version() === "test-X" ? X : Y; writeFileSync(join(A, "docs", "added-by-" + (cur === X ? "x" : "y") + ".txt"), "damaged\n");
  await offerAndApply("the installed release staged again (to repair a damaged file)", cur, "added-by-" + (cur === X ? "x" : "y") + ".txt");
  if (read(join(A, "docs", "added-by-" + (cur === X ? "x" : "y") + ".txt")) !== `new in ${cur === X ? "X" : "Y"}\n`) i6.push("the repaired file was not put back");
  const U1 = newer("plain one", "unknown", (d) => writeFileSync(join(d, "docs", "plain-one.txt"), "one\n")), U2 = newer("plain two", "unknown", (d) => writeFileSync(join(d, "docs", "plain-two.txt"), "two\n"));
  await offerAndApply("a plain copy reading \"unknown\"", U1, "plain-one.txt");
  await offerAndApply("a second plain copy also reading \"unknown\"", U2, "plain-two.txt");
  // I3 on the first update into this version: the previous release's update core writes staged.json without `id`
  // and a journal without `stagedId`; a finish cut off before its deletes must still not offer the installed copy
  { const nextO = version() === "test-X" ? Y : X; const sO = await api("/api/update/stage", "POST", { source: nextO }); writeFileSync(cutFile, "cut:done");
    const okO = await restartVia("/api/update/apply", "done"); const cutO = await swapGone(); rmSync(cutFile, { force: true });
    const sj = JSON.parse(read(join(U, "staged.json")) || "{}"); delete sj.id; writeFileSync(join(U, "staged.json"), JSON.stringify(sj, null, 1) + "\n");
    const jj = journal(); delete jj.stagedId; writeFileSync(join(U, "journal.json"), JSON.stringify(jj, null, 1) + "\n");
    const coreO = (await api("/api/update/core")).j;
    if (!(sO.status === 200 && okO && cutO && existsSync(join(U, "staging")) && sj.version === version() && !coreO.staged)) i6.push(`I3 with an old record: stage ${said(sO)} apply ${JSON.stringify(lastApply)} applied ${okO} cut ${cutO} staging ${existsSync(join(U, "staging"))} record ${sj.version} running ${version()} offered ${JSON.stringify(coreO.staged ?? null)}`); }
  { // a journal in mid-swap whose swapper has ended (the next start puts it back): stage says so, the portal is told
    const keep = read(join(U, "journal.json")), jj = JSON.parse(keep), dead = 2_147_483_644 /* as above: nobody has it */;
    writeFileSync(join(U, "journal.json"), JSON.stringify({ ...jj, state: "placed", swapPid: dead }, null, 1) + "\n");
    const si = await api("/api/update/stage", "POST", { source: X }), ci = await api("/api/update/core");
    writeFileSync(join(U, "journal.json"), keep);
    check("an interrupted update (journal in mid-swap, its swapper ended): stage answers that a start puts the previous version back; the portal is told (interrupted), nothing busy",
      si.status === 400 && si.j.error === "The last update was interrupted. Start APAD again: it puts the previous version back first." && ci.j.interrupted === si.j.error && ci.j.busy === false, `${said(si)} | core ${ci.status} ${JSON.stringify({ interrupted: ci.j.interrupted, busy: ci.j.busy })}`);
  }
  check("I6: a copy staged after a finished update is offered and applied even with the same version string (the installed release staged again to repair a file; two plain copies both \"unknown\"); I3 also for a record without an id (written by the previous release)", i6.length === 0, i6.join(" || "));
}

/** D144: the update of APAD comes before the sync sessions it opens by itself */
async function firstCases() {
  const pb = join(base, "playbook"), P = join(projects, "one", "agent");
  const git = (...a: string[]) => { const r = Bun.spawnSync(["git", "-C", pb, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { stdout: "pipe", stderr: "pipe" }); if (r.exitCode) throw new Error(`git ${a[0]}: ${r.stderr}`); };
  mkdirSync(join(pb, "patterns"), { recursive: true }); mkdirSync(P, { recursive: true });
  for (const [f, t] of [["CORE.md", "# core\n"], ["patterns/state-files.md", "# state files\n"], ["README.md", "# playbook\n"]]) writeFileSync(join(pb, ...f.split("/")), t);
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "init");
  writeFileSync(join(P, "STATUS.md"), "# STATUS\n"); writeFileSync(join(P, "LEARNINGS.md"), "# LEARNINGS\n- one\n");
  const temp = join(base, "tmp"); mkdirSync(temp); // a sync's digest folder goes with the test's own
  Object.assign(env, { APAD_PLAYBOOK_DIR: pb, TMPDIR: temp, TEMP: temp, TMP: temp });
  const cfgText = read(CFG_FILE);
  /** a start with nothing remembered of an earlier sync or check; GitHub does not answer before `answer()` */
  const begin = async (auto = true) => {
    cli("stop"); for (const f of [join(STATE, "playbook-sync.json"), join(U, "release-check.json")]) rmSync(f, { force: true });
    writeFileSync(CFG_FILE, cfgText + (auto ? "## Playbook\n- playbook_sync: auto\n" : ""));
    let answer = () => {}; gh.silent(new Promise<void>((r) => { answer = r; })); gh.seen.length = 0;
    const st = cli("start", "-d"); pids.add(pidNow()); if (st.code !== 0) throw new Error(`the install did not start: ${st.out}`);
    return answer;
  };
  const asked = () => gh.seen.filter((x) => /\/releases/.test(x.path)).length;
  const open = async () => ((await api("/api/sessions")).j.sessions as any[]).filter((x) => x.mode === "sync" && x.running).length;
  /** a whole scan begun after this moment has ended (the first call may join one under way): what it saw, and the sync sessions after it */
  const scanned = async () => { await api("/api/playbook/rescan", "POST"); const r = await api("/api/playbook/rescan", "POST"); return { mode: r.j.mode, playbook: r.j.state?.present, changed: r.j.changed?.length, open: await open() }; };
  /** for a failed check's detail: the sync sessions there are, and what the server said last */
  const logged = async () => [((await api("/api/sessions")).j.sessions as any[]).map((x) => `${x.mode} ${x.state} ${x.exitCode ?? ""}`).join(", "), ...read(join(STATE, "server.log")).split("\n").filter((l) => l && !l.startsWith("rules update")).slice(-6)];
  const holds = (x: { mode: string; playbook: boolean; changed: number; open: number }) => x.mode === "auto" && x.playbook === true && x.changed === 1 && x.open === 0;

  const tag = tagAfter(version()), num = tag.slice(1), pkg = Buffer.from("not a package");
  gh.publish(tag, "newer", [{ name: `apad-${tag}.apadpkg`, data: pkg }, { name: "SHA256SUMS", data: Buffer.from(`${createHash("sha256").update(pkg).digest("hex")}  apad-${tag}.apadpkg\n`) }], { published: "2099-01-02T03:04:05Z" });
  { const answer = await begin(), byItself = await until(async () => asked() > 0), before = await scanned();
    check("first: a start asks GitHub without a page; no sync session opens before the answer (D144)", byItself && holds(before), JSON.stringify({ byItself, before }));
    const shared = api("/api/update?auto=1"); answer(); const offer = await shared, n = asked(), after = await scanned();
    check("first: a page that opens meanwhile is offered the newer release from the same request; while nobody answers it no sync session opens (D144)", offer.j.release?.state === "available" && offer.j.release.version === num && !offer.j.release.later && n === 1 && holds(after), JSON.stringify({ offer: offer.j.release, n, after }));
    const no = [await api("/api/update/later", "POST", {}), await api("/api/update/later", "POST", { version: " " })], still = await open();
    check("first: Later without a version is refused and changes nothing (D144)", no.every((r) => r.status === 400 && !!r.j.error) && still === 0, JSON.stringify({ no: no.map(said), still }));
    const late = await api("/api/update/later", "POST", { version: num }), opens = await until(async () => await open() === 1), again = await api("/api/update?auto=1");
    check("first: after Later the sync session opens by itself, and the release is known as put off (D144)", late.status === 200 && opens && again.j.release?.state === "available" && again.j.release.later === true, JSON.stringify({ late: said(late), opens, again: again.j.release, log: await logged() })); }
  { const answer = await begin(); answer(); const r = (await api("/api/update?auto=1")).j.release, next = await scanned();
    check("first: Later holds until the next start: then the release is offered again and holds the sync again (D144)", r?.state === "available" && !r.later && holds(next), JSON.stringify({ r, next })); }
  for (const [mode, what] of [["none", "nothing newer: the sync session opens once GitHub has answered, not before"], ["500", "GitHub fails: the sync session opens once the check has ended, not before"]] as const) {
    gh.setMode(mode); const answer = await begin(), byItself = await until(async () => asked() > 0), before = await scanned(); answer(); const opens = await until(async () => await open() === 1);
    check(`first: ${what} (D144)`, byItself && holds(before) && opens, JSON.stringify({ byItself, before, opens, log: await logged() })); }
  gh.setMode("ok");
  { const answer = await begin(false), s = await scanned(), n = asked(); answer(); check("first: with playbook_sync: notify the start asks GitHub nothing (D144)", n === 0 && s.mode === "notify", JSON.stringify({ n, s })); }
}

try {
  // ---- the daily APAD: a program-only copy + personal files of its own; a fake home and a Claude Code stand-in ----
  const made = makeCopy(A, {}); if (!made.ok) throw new Error(`install copy: ${made.error}`);
  { const f = join(A, "program-manifest.json"), m = JSON.parse(read(f)); m.repo = "test-owner/APAD"; m.committed ||= "2026-01-01T00:00:00Z"; writeFileSync(f, JSON.stringify(m, null, 1) + "\n"); } // D68: where its releases are
  { // D122 g: an install from before the program carried its CHANGELOG.md
    const list = join(A, "PROGRAM.files"), mf = join(A, "program-manifest.json"), m = JSON.parse(read(mf)); writeFileSync(list, read(list).replace(/^CHANGELOG\.md$/m, "dev CHANGELOG.md")); rmSync(join(A, "CHANGELOG.md"));
    delete m.files["CHANGELOG.md"]; m.files["PROGRAM.files"] = { ...m.files["PROGRAM.files"], sha256: sha(list), size: statSync(list).size }; writeFileSync(mf, JSON.stringify(m, null, 1) + "\n"); }
  mkdirSync(join(A, "PERSONAL", "claude"), { recursive: true }); mkdirSync(projects, { recursive: true }); mkdirSync(home, { recursive: true });
  const fake = join(base, "fake-claude.ts");
  writeFileSync(fake, `const a = process.argv.slice(2);\nif (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }\nif (a[0] === "auth") { console.log('{"loggedIn":true}'); process.exit(0); }\nconsole.log("FAKE READY"); for await (const _ of console) {}\n`);
  const port = testPort();
  writeFileSync(join(A, "PERSONAL", "APAD.config.md"), `## Portal\n- port: ${port}\n- access_token: ${ACCESS}\n## Projects\n- root: ${projects}\n## Claude\n- command: "${process.execPath}" "${fake}"\n- config_dir: PERSONAL/claude\n## GitHub\n- token: ${GH_TOKEN}\n`);
  writeFileSync(join(A, "PERSONAL", "claude", "settings.json"), '{"fake": true}\n');
  const st = cli("start", "-d"); pids.add(pidNow());
  // the server's own log and the start's time name why (a port, a held file, the runtime, a slow start)
  if (st.code !== 0) throw new Error(`the install did not start (${st.ms} ms): ${st.out} | server.log: ${read(join(STATE, "server.log")).slice(-1500) || "(empty)"}`);
  const PARTS: Record<string, () => Promise<void>> = { swap: swapCases, finish: finishCases, done: doneCases, after: afterCases, first: firstCases };
  if (PART && !PARTS[PART]) throw new Error(`--part needs one of ${Object.keys(PARTS).join(", ")}`);
  for (const [n, f] of Object.entries(PARTS)) if (!PART || n === PART) await f();
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  try { gh.stop(); } catch {}
  try { holder?.kill(); } catch {}
  try { cli("stop"); } catch {}
  { const p = pidNow(); if (p && SWP.commandLine(p)?.includes("main.ts")) pids.add(p); } pids.end(); // the pid file may be an ended server's
  await Bun.sleep(300);
  // APAD_TEST_KEEP_DIR (tools/repeat-run.ts): a failed run keeps its server logs, journal and records, bounded
  if (results.some((x) => !x)) try { (await import("./keep-tree")).keepForFailure(base, "update-test"); } catch {}
  await endFolder(base);
}
const bad = results.filter((x) => !x).length;
console.log(`update-test: ${results.length - bad}/${results.length} ok`);
process.exit(bad ? 1 : 0);
