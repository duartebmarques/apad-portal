// bun tools/notes-portal-test.ts [-v] — D101 (g) private notes in the portal (server/notes-portal.ts, notes-job.ts), both
// systems, headless, no network: two servers of this checkout, each with a machine id, settings, projects folder and
// personal folder of its own ("Desk", "Pocket"), against the stand-in GitHub (tools/github-standin.ts) and local bare
// repositories. Shown here: nothing of a project reaches GitHub without its yes, and nothing after a no, whichever APAD
// of the computer it was given in; a changed address or account stops; the project's own git never sees the notes; the
// token's places; the timer's decisions with given times; a round at work never holds the server up and can be ended.
// Waits end on events (D128). Invented names only.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubStandIn } from "./github-standin";
import { startTestServer, type TestServer } from "./test-server";
import { CAP_MS, until } from "./wait";
import { quietNetSelf } from "../server/os";
await quietNetSelf();
process.env.APAD_TEST = "1";

const verbose = process.argv.includes("-v"), results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} notes-portal: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1800)}` : ""}`); };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-notes-portal-"))), J = JSON.stringify;
const gh = githubStandIn(), GB = join(base, "github"), TOKEN = `${"gh" + "p_"}fake${randomBytes(16).toString("hex")}`;
process.env.APAD_TEST_GITHUB_API = gh.url; process.env.APAD_TEST_GITHUB_BASE = GB; delete process.env.APAD_NO_FETCH;
const { NotesPortal, due, judge } = await import("../server/notes-portal");
const N = await import("../server/notes"), D = await import("../server/notes-devices");

const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const put = (d: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), t); } };
const G = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", "-c", "commit.gpgsign=false", ...a], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any); return { code: r.exitCode, out: r.stdout!.toString().trim() }; };
gh.setLogin("ann");
gh.onCreate((r) => { const d = join(GB, r.owner.login, `${r.name}.git`), w = join(base, `seed-${r.owner.login}`); mkdirSync(d, { recursive: true }); G(d, "init", "-q", "--bare", "-b", "main"); mkdirSync(w); G(w, "init", "-q", "-b", "main"); put(w, { "README.md": "x\n" }); G(w, "add", "-A"); G(w, "commit", "-q", "-m", "Initial commit"); G(w, "push", "-q", d, "main"); });
gh.contents((o, n, p) => { const d = join(GB, o, `${n}.git`); if (!existsSync(d)) return null; if (!p) { const r = G(d, "ls-tree", "--name-only", "HEAD"); return r.code === 0 ? r.out.split("\n").filter(Boolean) : null; }
  const r = Bun.spawnSync(["git", "-C", d, "show", `HEAD:${p}`], { stdout: "pipe", stderr: "ignore" }); return r.exitCode === 0 ? new Uint8Array(r.stdout) : null; });
const REPO = "ann/apad-private-notes", NB = join(GB, "ann", "apad-private-notes.git");
const branches = (d = NB) => (existsSync(d) ? G(d, "for-each-ref", "--format=%(refname:short)", "refs/heads/p/").out.split("\n").filter(Boolean) : []);
const there = (id: string, f: string) => G(NB, "show", `p/${id}:${f}`).out, tip = (id: string) => G(NB, "rev-parse", "--verify", "--quiet", `p/${id}`).out;

// ---- the devices ----
interface Dev { name: string; root: string; store: string; machine: string; cfg: string; state: string; s: TestServer; call: (route: string, body?: unknown) => Promise<{ status: number; j: any }>; start: (extra?: Record<string, string>) => Promise<void>; stop: () => Promise<void> }
const procs: any[] = [], answers: string[] = [];
function device(name: string): Dev {
  const at = join(base, name), root = join(at, "projects"), personal = join(at, "personal"), state = join(personal, "state"), cfg = join(at, "settings.md"), machine = `raw-${name}-${randomBytes(8).toString("hex")}`, home = join(at, "home");
  for (const d of [root, state, home]) mkdirSync(d, { recursive: true });
  const fake = join(at, "claude.ts"); writeFileSync(fake, `if (process.argv.includes("--version")) console.log("2.1.325 (Claude Code)"); else console.log('{"loggedIn":true}');\n`);
  writeFileSync(cfg, `## Portal\n- port: 0\n- device_name: ${name}\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n## GitHub\n- token: ${TOKEN}\n`);
  const env: Record<string, string> = { ...process.env as any, APAD_TEST_GH: "none", APAD_TEST_MACHINE: machine, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_TEST_WRITE_TRACE: "" };
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_CONFIG_DIR", "APAD_GUI_LOG", "PLAYBOOK_FAULT_DIR", "APAD_PLAYBOOK_DIR"]) delete env[k];
  const d: Dev = { name, root, machine, cfg, state, store: join(personal, "notes"), s: null as any,
    call: async (route, body) => { const r = await fetch(`${d.s.base}/api/notes${route ? `/${route}` : ""}`, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${d.s.token}`, origin: d.s.base, "content-type": "application/json" }, ...(body === undefined ? {} : { body: J(body) }), signal: AbortSignal.timeout(CAP_MS) }), t = await r.text(); answers.push(t); return { status: r.status, j: JSON.parse(t) }; },
    start: async (extra = { APAD_TEST_NOTES_PAGE: "1" }) => { d.s = await startTestServer({ config: cfg, state, env: { ...env, ...extra }, onProc: (p) => procs.push(p) }); },
    stop: async () => { d.s.proc.kill("SIGTERM"); await d.s.proc.exited; } };
  return d;
}
/** a project: a repository with one commit and an address (none = no address) */
const project = (root: string, name: string, origin: string | null) => { const p = join(root, name); put(p, { "code.txt": "code\n" }); G(p, "init", "-q", "-b", "main"); G(p, "add", "-A"); G(p, "commit", "-q", "-m", "first"); if (origin) G(p, "remote", "add", "origin", origin); return p; };
const notesOf = (p: string) => join(p, "agent", "private");
const row = (r: { j: any }, name: string) => r.j.projects?.find((x: any) => x.name === name), show = (r: { status?: number; j: any }) => `${r.status} ${J(r.j.error ?? { t: r.j.trouble, run: r.j.running, p: r.j.projects?.map((x: any) => [x.name, x.state, x.id, x.notes, x.text]) })}`;
/** a round to its end, and the state after it */
const synced = async (d: Dev) => { const r = await d.call("sync", {}); await until(async () => !(await d.call("")).j.running); return d.call(""); };
const answer = (d: Dev, r: any, sync: boolean, repo = REPO) => d.call("project", { project: r.project, sync, id: r.id, repo });

try {
  const desk = device("Desk"), pocket = device("Pocket"), URL_ = "https://github.com/ann/website.git";
  const web = project(desk.root, "website", URL_), plain = project(desk.root, "plain", null), part = project(desk.root, "part", "https://github.com/ann/part.git"), forge = project(desk.root, "forge", "https://forge.example.org/team/sub/forge.git"); project(desk.root, "empty", "https://github.com/ann/empty.git");
  put(notesOf(web), { "next.md": "first\n", ".gitignore": "*\n" }); put(notesOf(plain), { "a.md": "a\n" }); put(notesOf(part), { "a.md": "a\n" }); G(part, "add", "-A"); G(part, "commit", "-q", "-m", "notes in the project"); put(notesOf(forge), { "f.md": "f\n" });

  // ---- not switched on ----
  await desk.start({}); const a0 = await desk.call(""), a1 = await desk.call("on", { on: true, name: "Desk" }), a2 = await desk.call("sync", {}); await desk.stop();
  check("until the page is switched on, the state says it is not available, every other call answers 404 and nothing is asked of GitHub", a0.status === 200 && a0.j.available === false && a1.status === 404 && a2.status === 404 && gh.repos.size === 0 && !existsSync(desk.store + "/portal.json"), `${show(a0)} ${show(a1)}`);

  // ---- off, then on ----
  await desk.start(); const b0 = await desk.call(""), noTok = await fetch(`${desk.s.base}/api/notes`), noTok2 = await fetch(`${desk.s.base}/api/notes/on`, { method: "POST", body: "{}" });
  check("off: the sign-in, its account and a name for this machine are there, nothing is made; without the portal's token there is no answer", b0.j.available && !b0.j.on && b0.j.signin === "settings" && b0.j.account === "ann" && b0.j.repo === null && b0.j.suggest === "Desk" && gh.repos.size === 0 && noTok.status === 401 && noTok2.status === 401, `${J(b0.j).slice(0, 600)} ${noTok.status}`);
  const b1 = await desk.call("on", { on: true, name: "a\u202eb" }), b2 = await desk.call("project", { project: web, sync: true, id: "ann--website", repo: REPO }), b3 = await desk.call("on", { on: true, name: "Desk" }), status0 = G(web, "status", "--porcelain").out;
  check("on: a name that cannot be is refused with the reason, a project cannot be answered before; then the repository is made private and this machine is listed", b1.status === 400 && b2.status === 409 && b3.status === 200 && b3.j.on && b3.j.repo.name === REPO && b3.j.me.name === "Desk" && b3.j.devices.length === 1 && b3.j.devices[0].me && gh.bodies.length === 1 && gh.bodies[0].private === true, `${show(b1)} ${show(b2)} ${show(b3)}`);
  const c0 = await synced(desk);
  check("no yes, no branch: after a round nothing of any project is on GitHub, and each says how it stands", branches().length === 0 && c0.j.last !== null && !c0.j.trouble && row(c0, "website")?.state === "ask" && row(c0, "website")?.notes === 1 && row(c0, "website")?.bytes === 6 && row(c0, "website")?.id === "ann--website" && row(c0, "forge")?.id === "forge.example.org--team--sub--forge"
    && row(c0, "plain")?.state === "cannot" && /has no address/.test(row(c0, "plain").text) && row(c0, "part")?.state === "cannot" && /part of the project itself/.test(row(c0, "part").text) && !row(c0, "empty") && !existsSync(join(notesOf(web), ".git")), show(c0));

  // ---- the yes ----
  const w0 = row(c0, "website"), d1 = await desk.call("project", { project: web, sync: true, id: "ann--other", repo: REPO }), d2 = await answer(desk, w0, true, "ann/elsewhere"), d3 = await desk.call("project", { project: base, sync: true, id: w0.id, repo: REPO }), d4 = await answer(desk, row(c0, "part"), true), quiet = branches().length === 0;
  check("a yes counts only for what the page showed: another id, another repository, a folder that is no project or one that cannot sync are refused, and nothing is sent", d1.status === 409 && d2.status === 409 && d3.status === 403 && d4.status === 409 && quiet, [d1, d2, d3, d4].map(show).join(" "));
  const e1 = await answer(desk, w0, true), sent = await until(() => there("ann--website", "next.md") === "first"), e2 = await synced(desk);
  G(web, "add", "-A"); const staged = G(web, "diff", "--cached", "--name-only").out;
  check("a yes: that project's notes arrive on GitHub, no other's; the project's git status is the same before and after, and adding everything there adds no note", e1.status === 200 && sent && J(branches()) === '["p/ann--website"]' && row(e2, "website")?.state === "synced" && !!row(e2, "website")?.sent && status0 === "" && G(web, "status", "--porcelain").out === "" && staged === ""
    && read(join(web, ".git", "info", "exclude")).split("\n").filter((l) => l === "/agent/private/").length === 1 && read(join(notesOf(web), ".gitignore")) === N.IGNORE && !existsSync(join(notesOf(web), "README.md")), `${show(e1)} ${show(e2)} status ${J(status0)} staged ${J(staged)}`);

  // ---- the second device ----
  const web2 = project(pocket.root, "site-copy", "git@github.com:ann/website.git"); await pocket.start();
  const f1 = await pocket.call("on", { on: true, name: "desk" }), f2 = await pocket.call("on", { on: true, name: "Pocket" }), f3 = await synced(pocket), r3 = row(f3, "site-copy");
  check("a second device: a name another has is refused and says which device it is; the project asks there once more and names the device that has notes; nothing came yet", f1.status === 409 && f1.j.sameAs === D.deviceId(desk.machine) && f2.status === 200 && r3?.state === "ask" && r3.id === "ann--website" && J(r3.others) === J([D.deviceId(desk.machine)]) && !existsSync(notesOf(web2)), `${show(f1)} ${show(f2)} ${J(r3)}`);
  const got = async () => { await answer(pocket, r3, true); return until(() => read(join(notesOf(web2), "next.md")) === "first\n"); }, g1 = await got(); await synced(pocket);
  put(notesOf(web2), { "from-pocket.md": "p\n" }); const g2 = await synced(pocket), g3 = await synced(desk);
  check("after its yes the notes arrive there, and one written there arrives here", g1 && row(g2, "site-copy")?.state === "synced" && read(join(notesOf(web), "from-pocket.md")) === "p\n" && !!row(g3, "website")?.received && g3.j.devices.length === 2, `${show(g2)} ${show(g3)}`);
  const h1 = await pocket.call("device", { name: "Tablet" }), h2 = await synced(desk), h3 = await desk.call("device", { name: "tablet" });
  check("a rename shows on the other device after its next sync; its name is refused there", h1.status === 200 && h1.j.me.name === "Tablet" && h2.j.devices.some((x: any) => x.name === "Tablet" && !x.me) && h3.status === 409, `${J(h2.j.devices)} ${show(h3)}`);

  // ---- both changed ----
  put(notesOf(web), { "next.md": "desk's\n" }); await synced(desk); put(notesOf(web2), { "next.md": "tablet's\n" }); const i1 = await synced(pocket), t1 = tip("ann--website");
  check("the same note changed on both: the project needs the user, both versions stay", row(i1, "site-copy")?.state === "choose" && row(i1, "site-copy").group === "needs" && J(row(i1, "site-copy").choose) === '[{"note":"next.md"}]' && there("ann--website", "next.md") === "desk's" && read(join(notesOf(web2), "next.md")) === "tablet's\n", show(i1));
  // ---- choosing: the page's calls ----
  { const P = web2, V = (note = "next.md") => pocket.call(`versions?project=${encodeURIComponent(P)}&note=${encodeURIComponent(note)}`), pick = (v: any, keep: string, note = "next.md") => pocket.call("choose", { project: P, note, keep, here: v.j.here.version, other: v.j.other.version }), r_ = (r: any) => row(r, "site-copy"), undo = () => pocket.call("undo", { project: P }), at = (f: string) => read(join(notesOf(P), f)), text = (r: any) => r.j.error ?? "", SECOND = "next (from Desk).md";
    const v1 = await V(), bad = [await V("../../code.txt"), await V("from-pocket.md"), await pocket.call("choose", { project: P, note: "next.md", keep: "all", here: v1.j.here.version, other: v1.j.other.version }), await pocket.call("choose", { project: P, note: "next.md", keep: "here", here: "../x", other: "" }), await pocket.call("choose", { project: base, note: "next.md", keep: "here", here: "", other: "" }), await undo()];
    check("versions: both texts with their devices and times, and the name a second note would get; a note that needs no choice, another keep, no ids and a folder that is no project are refused", v1.status === 200 && J(Object.keys(v1.j.here)) === '["version","device","time","text","deleted","bytes"]' && v1.j.here.text === "tablet's\n" && v1.j.here.device === "Tablet" && v1.j.other.text === "desk's\n" && v1.j.other.device === "Desk" && !v1.j.other.deleted && v1.j.other.bytes === 7 && [v1.j.here.time, v1.j.other.time].every((t: string) => new Date(t).toISOString() === t) && v1.j.bothAs === SECOND && !("only" in v1.j) && J(bad.map((b) => b.status)) === "[409,409,400,400,403,409]", `${J(v1.j)} ${J(bad.map((b) => [b.status, text(b)]))}`);
    put(notesOf(P), { "next.md": "tablet's, later\n" }); const c1 = await pick(v1, "other"), v2 = await V();
    check("choose: a version that changed since it was shown is refused (409) and nothing is changed; read again, it is the newer one", c1.status === 409 && /changed again/.test(text(c1)) && at("next.md") === "tablet's, later\n" && tip("ann--website") === t1 && v2.j.here.text === "tablet's, later\n", `${show(c1)} ${J(v2.j.here)}`);
    const c2 = await pick(v2, "other"), c2r = r_(c2), sent = await until(() => tip("ann--website") !== t1), c2b = await synced(pocket), c2d = await synced(desk);
    check("choose the other version: it is the note at once, the row says what was done and offers to take it back; sent, and the same on the other device", c2.status === 200 && c2r?.choose.length === 0 && c2r.state !== "choose" && J(c2r.undo) === J({ note: "next.md", text: "Kept the version of Desk. Your other devices get this at their next sync." }) && sent && at("next.md") === "desk's\n" && r_(c2b)?.state === "synced" && row(c2d, "website")?.state === "synced" && read(join(notesOf(web), "next.md")) === "desk's\n" && G(NB, "log", "-m", "-p", "--format=", "p/ann--website").out.includes("tablet's, later"), `${show(c2)} ${J(c2r)} ${show(c2b)} ${show(c2d)}`);
    const u1 = await undo(), v3 = await V(), stays = at("next.md"), s1 = r_(await synced(pocket)), old = await pick(v1, "here"), c3 = await pick(v3, "both"), s2 = r_(await synced(pocket)), d2 = await synced(desk);
    check("undo: the note stays as it is and needs the user again, with the same two versions; another choice is written and sent as an ordinary change", u1.status === 200 && r_(u1)?.state === "choose" && r_(u1).group === "needs" && r_(u1).undo === null && /took your choice back/.test(r_(u1).text) && v3.j.again === true && v3.j.here.text === "tablet's, later\n" && v3.j.here.time === v2.j.here.time && v3.j.other.version === v2.j.other.version && v3.j.other.device === "Desk" && v3.j.bothAs === SECOND && stays === "desk's\n" && s1?.state === "choose" && old.status === 409
      && c3.status === 200 && /^Kept both, as two notes\./.test(r_(c3).undo?.text ?? "") && at("next.md") === "tablet's, later\n" && at(SECOND) === "desk's\n" && s2?.state === "synced" && !!d2 && read(join(notesOf(web), SECOND)) === "desk's\n" && read(join(notesOf(web), "next.md")) === "tablet's, later\n", `${J(r_(u1))} ${J(v3.j)} ${J(s1)} ${show(old)} ${show(c3)} ${J(s2)}`);
    const u2 = await undo(), v4 = await V(); await pocket.stop(); await pocket.start(); const v5 = await V(), c4 = await pick(v5, "here"), s3 = r_(await synced(pocket)), gone = !existsSync(join(notesOf(P), SECOND)) && !there("ann--website", SECOND);
    check("a choice taken back is still open after a restart; from both to one, the second note goes", u2.status === 200 && J(v4.j) === J(v5.j) && c4.status === 200 && gone && s3?.state === "synced" && /^Kept the version of this machine \(Tablet\)\./.test(s3.undo?.text ?? ""), `${show(u2)} ${J(v5.j)} ${show(c4)} ${J(s3)}`);
    put(notesOf(P), { "next.md": "written since\n" }); const u3 = await undo(), s4 = r_(await synced(pocket));
    check("a note that changed since the choice: it cannot be taken back any more, and that is not offered", u3.status === 409 && /changed since/.test(text(u3)) && s4?.undo === null && s4.state === "synced" && at("next.md") === "written since\n", `${show(u3)} ${J(s4)}`);
    // two notes at once, one of them deleted on the other device
    await synced(desk); rmSync(join(notesOf(web), "next.md")); put(notesOf(web), { "from-pocket.md": "desk's too\n" }); await synced(desk); put(notesOf(P), { "next.md": "kept\n", "from-pocket.md": "mine\n" }); const s5 = r_(await synced(pocket)), t7 = tip("ann--website"), v6 = await V(), twice = await pick(v6, "both"), c5 = await pick(v6, "here"), a1 = r_(await synced(pocket)), held = tip("ann--website") === t7;
    gh.setMode("500"); const off_ = r_(await synced(pocket)); gh.setMode("ok"); const u4 = await undo(), c6 = await pick(await V(), "here"), v7 = await V("from-pocket.md"), c7 = await pick(v7, "other", "from-pocket.md"); const s6 = r_(await synced(pocket)), d3 = await synced(desk);
    check("two notes: a choice is kept and can be taken back until the last one is made, also while GitHub does not answer; then all go at once; a note deleted on the other device can be kept", s5?.choose.length === 2 && v6.j.other.deleted === true && v6.j.other.text === null && !("bothAs" in v6.j) && twice.status === 400 && c5.status === 200 && a1?.state === "choose" && J(a1.choose) === '[{"note":"from-pocket.md"}]' && /^Kept the note\. It counts once/.test(a1.undo?.text ?? "") && held && off_?.state === "choose" && J(off_.choose) === J(a1.choose) && r_(u4)?.choose.length === 2 && c6.status === 200 && c7.status === 200 && s6?.state === "synced"
      && at("next.md") === "kept\n" && at("from-pocket.md") === "desk's too\n" && !!d3 && read(join(notesOf(web), "next.md")) === "kept\n", `${J(s5)} ${J(v6.j)} ${show(twice)} ${J(a1)} ${J(off_)} ${show(u4)} ${show(c7)} ${J(s6)}`);
    // a choice, and one after an undo, whose work is ended half-way
    put(notesOf(web), { "next.md": "d8\n" }); await synced(desk); put(notesOf(P), { "next.md": "t8\n" }); await synced(pocket); await pocket.stop(); await pocket.start({ APAD_TEST_NOTES_PAGE: "1", APAD_TEST_NOTES_END_AFTER: "written" }); const e1 = await pick(await V(), "other"); await pocket.stop(); await pocket.start(); const s7 = r_(await synced(pocket)), n7 = at("next.md");
    await undo(); await pocket.stop(); await pocket.start({ APAD_TEST_NOTES_PAGE: "1", APAD_TEST_NOTES_END_AFTER: "rewritten" }); const e2 = await pick(await V(), "both"), half = [at("next.md"), at(SECOND)]; await pocket.stop(); await pocket.start(); const s8 = r_(await synced(pocket)); await synced(desk);
    check("a choice whose work is ended half-way is kept, and the next sync finishes it; no text is lost", e1.status === 502 && /next sync goes on/.test(text(e1)) && s7?.state === "synced" && n7 === "d8\n" && e2.status === 502 && J(half) === J(["d8\n", "d8\n"]) && s8?.state === "synced" && at("next.md") === "t8\n" && at(SECOND) === "d8\n" && read(join(notesOf(web), "next.md")) === "t8\n" && read(join(notesOf(web), SECOND)) === "d8\n", `${show(e1)} ${J(s7)} ${n7} ${show(e2)} ${J(half)} ${J(s8)}`);
    rmSync(join(notesOf(P), SECOND)); put(notesOf(P), { "next.md": "desk's\n" }); await synced(pocket); await synced(desk);
  }

  // ---- the no ----
  const k0 = await desk.call(""), k1 = await answer(desk, row(k0, "website"), false), t2 = tip("ann--website"); put(notesOf(web), { "next.md": "after the no\n" }); const k2 = await synced(desk);
  // another APAD folder of the same computer: its own answers, the same project; and the developer command
  process.env.APAD_TEST_MACHINE = desk.machine;
  const list = [{ path: web, name: "website" }], other = (store: string, git?: string[]) => new NotesPortal({ apad: base, store: join(base, store), token: () => TOKEN, gh: null, git, projects: () => list, resolve: (p) => list.find((x) => x.path === p) ?? null, deviceName: () => "", exclusive: (f) => f(), push: () => {}, available: true });
  mkdirSync(join(base, "second")); writeFileSync(join(base, "second", "portal.json"), J({ v: 1, on: true, every: 15, name: "Desk", account: "ann", repo: REPO, last: null, projects: { "ann--website": { answer: "yes", at: "", repo: REPO, addresses: [] } }, results: {} }));
  const second = other("second"); await second.round(); const s2 = await second.get(), k3 = s2.projects[0], k4 = await N.sync({ apad: base, project: web, store: join(base, "second"), token: TOKEN, gh: null });
  check("a no: nothing more of it is sent, by this APAD, by another APAD folder of the computer that had a yes, or by the developer command; the notes stay", k1.status === 200 && row(k1, "website")?.state === "out" && row(k2, "website")?.state === "out" && k3?.state === "out" && !s2.trouble && s2.last !== null && !k4.ok && tip("ann--website") === t2 && t2 !== "" && read(join(notesOf(web), "next.md")) === "after the no\n", `${show(k1)} ${show(k2)} ${J(k3)} ${k4.lines}`);
  const k5 = await desk.call("on", { on: false }), k6 = await desk.call("sync", {}), k7 = await desk.call("on", { on: true, name: "Desk" });
  check("off and on again: the answers are kept", k5.j.on === false && k6.status === 409 && k7.j.on && row(k7, "website")?.state === "out" && tip("ann--website") === t2, `${show(k5)} ${show(k7)}`);
  await answer(desk, row(k7, "website"), true); const again = await until(() => there("ann--website", "next.md") === "after the no"); await synced(desk);
  check("a new yes goes on where it stopped", again, there("ann--website", "next.md"));

  // ---- another address ----
  G(web, "remote", "set-url", "origin", "https://github.com/ann/site.git"); put(notesOf(web), { "next.md": "after the move\n" }); const t3 = tip("ann--website"), l1 = await synced(desk), m1 = row(l1, "website"), still = tip("ann--website") === t3 && branches().length === 1;
  G(web, "remote", "set-url", "origin", "https://github.com/ann/site2.git"); const l2 = await synced(desk), m2 = row(l2, "website"), l3 = await answer(desk, m1, true), still2 = tip("ann--website") === t3;
  check("the project's address changed: it stops and asks, naming the new one; an answer to an address that changed again is refused", m1?.state === "moved" && m1.group === "needs" && /now has the address ann\/site\./.test(m1.text) && still && m2?.state === "moved" && m2.id !== m1.id && l3.status === 409 && still2, `${J(m1)} ${J(m2)} ${show(l3)}`);
  const l4 = await answer(desk, m2, true), moved = await until(() => there("ann--website", "next.md") === "after the move"); await synced(desk);
  const clone = project(pocket.root, "newname", "https://github.com/ann/site2.git"), l5 = await synced(pocket);
  check("\"the same notes\": it syncs on under its old id, the address is registered, and another device knows the project by the new address", l4.status === 200 && moved && branches().length === 1 && J(JSON.parse(G(NB, "show", "main:projects/ann--website.json").out).addresses) === '["ann/site2","ann/website"]' && row(l5, "newname")?.id === "ann--website" && row(l5, "newname")?.state === "ask" && !!clone, `${show(l4)} ${show(l5)}`);

  // ---- what GitHub may say ----
  const rp = gh.repos.get(REPO)!, t4 = tip("ann--website"); put(notesOf(web), { "next.md": "while GitHub says no\n" }); const said: Record<string, any> = {};
  rp.private = false; said.public = await synced(desk); rp.private = true; for (const m of ["401", "403", "500"] as const) { gh.setMode(m); said[`h${m}`] = await synced(desk); gh.setMode("ok"); }
  gh.repos.delete(REPO); const made = gh.bodies.length; said.gone = await synced(desk); gh.repos.set(REPO, rp); rp.description = "mine"; const real = G(NB, "rev-parse", "main").out;
  check("public, 401, 403, no answer and a repository that is gone: each is said as what it is, nothing is sent, and a round never makes a repository", J(Object.values(said).map((r: any) => r.j.trouble?.kind)) === '["public","signin","right","offline","gone"]' && tip("ann--website") === t4 && gh.bodies.length === made && Object.values(said).every((r: any) => !/`|\.\/apad|this computer/.test(r.j.trouble?.text ?? "`")) && !!real, J(Object.values(said).map((r: any) => r.j.trouble)));
  check("while GitHub does not answer, the change is recorded here and waits", row(said.h500, "website")?.state === "waiting" && row(said.h500, "website")?.text === "waiting to be sent" && G(notesOf(web), "show", "HEAD:next.md").out === "while GitHub says no", show(said.h500));
  gh.setLogin("bea"); gh.repo("bea", "apad-private-notes"); { const d = join(GB, "bea", "apad-private-notes.git"); mkdirSync(d, { recursive: true }); G(d, "init", "-q", "--bare", "-b", "main"); }
  const o1 = await synced(desk), bea = branches(join(GB, "bea", "apad-private-notes.git")); gh.setLogin("ann");
  check("another GitHub account: every yes named the other repository, so the project asks again and nothing is sent there", row(o1, "website")?.state === "ask" && o1.j.repo.name === "bea/apad-private-notes" && bea.length === 0 && tip("ann--website") === t4, `${show(o1)} ${bea}`);
  const o2 = await synced(desk), marker = JSON.parse(G(NB, "show", "main:apad-notes.json").out).repo_id, o3 = await until(() => there("ann--website", "next.md") === "while GitHub says no");
  check("back with the first account, its yes counts again; its repository was not touched by the other one", o2.j.repo.name === REPO && marker === rp.id && o3 && row(o2, "website")?.state === "synced", show(o2));

  // ---- by itself ----
  const p1 = await desk.call("every", { minutes: 7 }), p2 = await desk.call("every", { minutes: 5 }); await desk.stop(); put(notesOf(web), { "next.md": "by itself\n" }); await desk.start();
  const p3 = await until(() => there("ann--website", "next.md") === "by itself"); check("after a start a round runs by itself; only the four times can be chosen", p1.status === 400 && p2.j.every === 5 && p3, `${show(p1)} ${there("ann--website", "next.md")}`);
  await until(async () => !(await desk.call("")).j.running); const p4 = await desk.call("");
  check("answers, times and names are still there after a restart", p4.j.on && p4.j.every === 5 && p4.j.me.name === "Desk" && row(p4, "website")?.state === "synced" && !!row(p4, "website")?.sent, show(p4));
  // ---- a folder that another APAD of this computer set to another repository, or that is not on its branch ----
  G(notesOf(web), "config", "apad.notes-repo", "bea/apad-private-notes"); put(notesOf(web), { "next.md": "set elsewhere\n" }); const t6 = tip("ann--website"), u1 = await synced(desk), u1b = row(u1, "website"), u2 = await answer(desk, u1b, true); const u3 = await until(() => there("ann--website", "next.md") === "set elsewhere");
  check("a folder set to another repository since the yes is not shown as synced: the project asks again, nothing is sent; the new yes sets it", u1b?.state === "ask" && t6 !== "" && u2.status === 200 && u3, `${show(u1)} ${show(u2)}`);
  await synced(desk); G(notesOf(web), "symbolic-ref", "HEAD", "refs/heads/elsewhere"); const u4 = row(await synced(desk), "website"); G(notesOf(web), "symbolic-ref", "HEAD", "refs/heads/p/ann--website"); const u5 = row(await synced(desk), "website");
  check("a sync that did nothing is shown as waiting with the reason, never as synced", u4?.state === "waiting" && /not on the branch/.test(u4.text) && u5?.state === "synced", `${J(u4)} ${J(u5)}`);
  // ---- agent/private is a repository of the user's own ----
  const own = project(desk.root, "own-repo", "https://github.com/ann/own-repo.git"); put(notesOf(own), { "mine.md": "mine\n" }); G(notesOf(own), "init", "-q"); G(notesOf(own), "add", "-A"); G(notesOf(own), "commit", "-q", "-m", "mine"); const u6 = row(await synced(desk), "own-repo");
  check("a project whose agent/private is a git repository of something else is listed with that reason", u6?.state === "cannot" && u6.group === "out" && /already a git repository of something else/.test(u6.text), J(u6));
  await desk.stop(); await pocket.stop();
  const c = { on: true, every: 15, running: false, ended: 0, started: 1_000_000, sessionEnded: 0, trouble: null }, M = 60_000, e = { ...c, ended: 1_000_000 };
  check("the timer: 5 s after a start, then every n minutes, 1 minute after a session ended; never when off, set to never or at work; a refused sign-in waits 1 hour, a public, gone or taken repository waits for the user",
    J([due(c, 1_004_999), due(c, 1_005_000), due(e, 1_000_000 + 15 * M - 1), due(e, 1_000_000 + 15 * M), due({ ...e, sessionEnded: 1_000_000 }, 1_000_000 + M - 1), due({ ...e, sessionEnded: 1_000_000 }, 1_000_000 + M), due({ ...e, on: false }, 9e9), due({ ...e, every: 0 }, 9e9), due({ ...c, every: 0 }, 9e9), due({ ...e, running: true }, 9e9),
      due({ ...e, trouble: "right" }, 1_000_000 + 59 * M), due({ ...e, trouble: "signin" }, 1_000_000 + 60 * M), due({ ...e, trouble: "public" }, 9e9), due({ ...e, trouble: "gone" }, 9e9), due({ ...e, trouble: "offline" }, 1_000_000 + 15 * M)]) === J([false, true, false, true, false, true, false, false, false, false, false, true, false, false, true]));

  // ---- a round at work: the server goes on, and a no ends it at once ----
  { const held = join(base, "held"), REC = join(base, "argv.jsonl"), stub = join(base, "git-held.ts"), web3 = project(desk.root, "second-site", "https://github.com/ann/second.git"); put(notesOf(web3), { "s.md": "s\n" }); list.push({ path: web3, name: "second-site" });
    writeFileSync(stub, `const a = process.argv.slice(2), fs = require("node:fs"); fs.appendFileSync(${J(REC)}, JSON.stringify(a) + "\\n");\nif (a.includes("push") && String(a.at(-1)).endsWith("p/ann--website") && !fs.existsSync(${J(held + ".open")})) { fs.writeFileSync(${J(held)}, String(process.pid)); await Bun.sleep(3600_000); }\nconst r = Bun.spawnSync(["git", ...a], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true }); process.exit(r.exitCode ?? 1);`);
    const q = other("third", [process.execPath, stub]); const q0 = await q.call("on", { on: true, name: "Desk" }); await q.round(); const one = (n: string) => q.state().projects.find((x) => x.name === n)!;
    for (const n of ["second-site"]) await q.call("project", { project: one(n).project, sync: true, id: one(n).id, repo: REPO }); await q.round();
    put(notesOf(web), { "next.md": "never sent\n" }); put(web3, { "agent/private/s.md": "s2\n" }); const t5 = tip("ann--website"), q1 = await q.call("project", { project: web, sync: true, id: one("website").id, repo: REPO });
    const at = await until(() => existsSync(held)); let ticks = 0; const tick = setInterval(() => ticks++, 1); await Bun.sleep(50); clearInterval(tick); const during = q.state(), q2 = await q.call("project", { project: web, sync: false, id: one("website").id, repo: REPO }); await until(() => !q.state().running);
    const pid = Number(read(held)), gone = await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
    check("while git holds a round the server answers; a no ends that project's work at once, with its git, and the other projects go on", q0.status === 200 && q1.status === 200 && at && ticks > 3 && during.running && q2.status === 200 && gone && one("website").state === "out" && tip("ann--website") === t5 && await until(() => there("ann--second", "s.md") === "s2"), `${show({ j: q0.body })} ${show({ j: q1.body })} at ${at} ticks ${ticks} ${J(q2.body).slice(0, 300)} ${there("ann--second", "s.md")}`);
    writeFileSync(held + ".open", ""); const q3 = await q.call("project", { project: web, sync: true, id: one("website").id, repo: REPO }); const on = await until(() => there("ann--website", "next.md") === "never sent"); await q.round();
    check("what an ended round left is taken up by the next yes", q3.status === 200 && on && one("website").state === "synced", J(one("website")));
    await q.stop(); const all = [read(REC), ...answers, read(join(desk.store, "portal.json")), read(join(base, "third", "portal.json")), J(q.state()), desk.s.log(), pocket.s.log(), ...[web, web2, web3].map((p) => read(join(notesOf(p), ".git", "config"))), ...["Desk", "Pocket"].map((n) => read(join(base, n, "personal", "notes", "main", ".git", "config")))];
    check("the token is in no program's arguments, no answer, no kept answer, no log and no repository's settings", read(REC).includes("push") && all.every((t) => !t.includes(TOKEN) && !t.includes(Buffer.from(`x-access-token:${TOKEN}`).toString("base64"))), String(all.findIndex((t) => t.includes(TOKEN))));
  }
  // ---- addresses and ids ----
  const id = (u: string) => N.addressOf(u)?.id ?? null;
  check("an address gives the same id on every device, never one another project has, and never a sign-in; a folder or a name only this computer knows gives none",
    J(["https://github.com/Ann/Web.git", "git@github.com:ann/web", "ssh://git@ssh.github.com:443/ann/web.git"].map(id)) === J(Array(3).fill("ann--web")) && id("https://notgithub.com/ann/web") === "notgithub.com--ann--web" && id("https://u:secret@forge.example.org/g/x.git") === id("git@forge.example.org:g/x.git") && id("https://forge.example.org/a--b/c") !== id("https://forge.example.org/a/b--c")
      && !J(N.addressOf("https://u:secret@forge.example.org/g/x.git")).includes("secret") && ["/srv/x.git", "C:\\a\\b", "C:/a/b", "file:///x", "git@work:ann/web", "../x", "https://localhost/a/b", ""].every((u) => id(u) === null) && id("https://github.com/ann/x.lock") !== "ann--x.lock", J(["https://forge.example.org/a--b/c", "https://github.com/ann/x.lock"].map(id)));
  { const long = `https://github.com/${"o".repeat(39)}/${"n".repeat(99)}`, a = id(`${long}x`), b = id(`${long}y`), at = join(base, "long"); const p = project(at, "long", `${long}x`), r = await N.attach({ apad: base, project: p, store: join(base, "long-store") }, { id: a!, repo: REPO });
    check("a long owner and name on GitHub give an id that can be used, never one another project has; a short one stays as it is", !!a && a.length <= 100 && a !== b && r.ok && id(`https://github.com/${"o".repeat(38)}/${"n".repeat(60)}`) === `${"o".repeat(38)}--${"n".repeat(60)}`, `${a} ${b} ${J(r)}`); }
  check("judged: a yes without a folder set up for it (a new clone) asks; a yes for another repository asks", (() => { const f: any = { own: true, address: "ann/x", id: "ann--x", folder: true, attached: "", off: false, foreign: false, tracked: false, repo: REPO, here: "", has: true, notes: 1, bytes: 1, left: [], sig: "" }, m = { projects: {}, others: {} }, s = (repo: string) => ({ repo: REPO, projects: { "ann--x": { answer: "yes" as const, at: "", repo, addresses: ["ann/x"] } } }), st = (g: any, r = REPO) => judge({ path: "", name: "x" }, g, s(r), m)?.state;
    return st(f) === "ask" && st({ ...f, attached: "ann--x" }) === "synced" && st({ ...f, attached: "ann--x", repo: "" }) === "ask" && st({ ...f, attached: "ann--x" }, "bea/apad-private-notes") === "ask" && st({ ...f, attached: "ann--x", off: true }) === "out" && judge({ path: "", name: "x" }, { ...f, has: false }, s(REPO), m) === null; })());
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  for (const p of procs) try { if (p.exitCode === null) { p.kill("SIGKILL"); await p.exited; } } catch {}
  gh.stop(); for (let i = 0; i < 20; i++) { try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(300); } }
}
const bad = results.filter((x) => !x).length;
console.log(`notes-portal-test: ${results.length - bad}/${results.length} ok`);
process.exit(bad ? 1 : 0);
void readdirSync;
