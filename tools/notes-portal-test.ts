// bun tools/notes-portal-test.ts [-v] [--part answers|stops|itself|work|ends|starts] — D101 (g) private notes in the portal (server/notes-portal.ts, notes-job.ts), both
// systems, headless, no network: two servers of this checkout, each with a machine id, settings, projects folder and
// personal folder of its own ("Desk", "Pocket"), against the stand-in GitHub (tools/github-standin.ts) and local bare
// repositories. Shown here: with private notes on every project syncs without a call, and nothing of one after its stop,
// whichever APAD of the computer it was given in; a changed address goes on, another account stops; the project's own git never sees the notes; the
// token's places; the timer's decisions with given times; a round at work never holds the server up and can be ended.
// Waits end on events (D128). Invented names only. The parts are phases of their own in the selftest; none = all, one after
// the other. Each has its own servers, folders and stand-in, and every part but the first and `starts` begins with
// `ready()`. `starts` counts the git programs of a round (a number, never a time): it fails when one rises.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { notesFixture } from "./notes-fixture";
import { alive, OwnPids, until } from "./wait";
import { quietNetSelf } from "../server/os";
await quietNetSelf();
process.env.APAD_TEST = "1";

const PARTS = ["answers", "stops", "itself", "work", "ends", "starts"], PART = process.argv.includes("--part") ? process.argv[process.argv.indexOf("--part") + 1] : "";
if (process.argv.includes("--part") && !PARTS.includes(PART)) throw new Error(`no part ${PART}`);
if (!PART) { let bad = 0; for (const p of PARTS) bad += (await Bun.spawn([process.execPath, import.meta.path, ...process.argv.slice(2), "--part", p], { stdout: "inherit", stderr: "inherit", windowsHide: true } as any).exited) ? 1 : 0; process.exit(bad ? 1 : 0); }
const verbose = process.argv.includes("-v"), results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} notes-portal: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1800)}` : ""}`); };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-notes-portal-"))), J = JSON.stringify;
const { gh, GB, TOKEN, read, put, G, REPO, NB, branches, there, tip, answers, device, project, notesOf, row, show, synced, answer, close } = notesFixture(base);
process.env.APAD_TEST_GITHUB_API = gh.url; process.env.APAD_TEST_GITHUB_BASE = GB; delete process.env.APAD_NO_FETCH;
const { NotesPortal, due, judge, leftGroups } = await import("../server/notes-portal");
const N = await import("../server/notes"), D = await import("../server/notes-devices");


try {
  const desk = device("Desk"), pocket = device("Pocket"), URL_ = "https://github.com/ann/website.git";
  const web = project(desk.root, "website", URL_), plain = project(desk.root, "plain", null), part = project(desk.root, "part", "https://github.com/ann/part.git"), forge = project(desk.root, "forge", "https://forge.example.org/team/sub/forge.git"); project(desk.root, "empty", "https://github.com/ann/empty.git");
  put(notesOf(web), { "next.md": "first\n", ".gitignore": "*\n" }); put(notesOf(plain), { "a.md": "a\n" }); put(notesOf(part), { "a.md": "a\n" }); G(part, "add", "-A"); G(part, "commit", "-q", "-m", "notes in the project"); put(notesOf(forge), { "f.md": "f\n" });

  const web2 = project(pocket.root, "site-copy", "git@github.com:ann/website.git");
  const SECOND = "next (from Tablet).md";
  /** both devices on ("Desk", "Tablet"), the website's notes the same on both */
  const ready = async () => {
    await desk.start(); await desk.call("on", { on: true, name: "Desk" }); await synced(desk);
    put(notesOf(web2), { "from-pocket.md": "p\n" }); await pocket.start(); await pocket.call("on", { on: true, name: "Tablet" }); const a = await synced(pocket), b = await synced(desk);
    if (row(a, "site-copy")?.state !== "synced" || row(b, "website")?.state !== "synced" || read(join(notesOf(web), "from-pocket.md")) !== "p\n" || read(join(notesOf(web2), "next.md")) !== "first\n") throw new Error(`not ready: ${show(a)} ${show(b)}`);
  };
  // another APAD folder of the first computer, in this process
  process.env.APAD_TEST_MACHINE = desk.machine;
  const list = [{ path: web, name: "website" }], other = (store: string, git?: string[], available = true, when = () => true, of = list) => new NotesPortal({ apad: base, store: join(base, store), token: () => TOKEN, gh: null, get git() { return when() ? git : undefined; }, projects: () => of, resolve: (p) => of.find((x) => x.path === p) ?? null, deviceName: () => "", exclusive: (f) => f(), push: () => {}, available });
  if (PART === "answers") {
  // ---- not available ----
  { const q = other("closed", undefined, false), a0 = await q.get(), a1 = await q.call("on", { on: true, name: "Desk" }), a2 = await q.call("sync", {});
    check("a server that does not offer private notes says so, answers every other call with 404 and asks GitHub nothing", a0.available === false && a1.status === 404 && a2.status === 404 && gh.repos.size === 0 && !existsSync(join(base, "closed")), `${J(a0)} ${J(a1)}`); }

  // ---- off, then on ----
  /** the instructions a session the user starts in the website's folder gets */
  const told = async () => { const f = join(base, "Desk", "session.json"); rmSync(f, { force: true }); const r = await fetch(`${desk.s.base}/api/sessions`, { method: "POST", headers: { authorization: `Bearer ${desk.s.token}`, origin: desk.s.base, "content-type": "application/json" }, body: J({ path: web, mode: "new" }) }); await until(() => { JSON.parse(read(f)); return true; });
    const a: string[] = JSON.parse(read(f) || "[]"), n = a.filter((x) => /^--append-system-prompt/.test(x)).length, t = read(a[a.indexOf("--append-system-prompt-file") + 1]); return { status: r.status, n, notes: t.includes(NOTES_TEXT), copies: t.includes(COPY_TEXT) }; };
  const NOTES_TEXT = read(join(import.meta.dir, "..", "prompts", "private-notes.md")), COPY_TEXT = read(join(import.meta.dir, "..", "prompts", "artifact-copy.md"));
  await desk.start(); const s0 = gh.seen.length, nav = await (await fetch(`${desk.s.base}/api/notes?nav=1`, { headers: { authorization: `Bearer ${desk.s.token}` } })).json(), quiet0 = gh.seen.length === s0, off0 = await told(); 
  check("off: opening the menu asks GitHub nothing and reads no project", nav.available === true && nav.on === false && nav.projects.length === 0 && quiet0, J(nav));
  const b0 = await desk.call(""), noTok = await fetch(`${desk.s.base}/api/notes`), noTok2 = await fetch(`${desk.s.base}/api/notes/on`, { method: "POST", body: "{}" });
  check("off: the sign-in, its account and a name for this machine are there, nothing is made; without the portal's token there is no answer", b0.j.available && !b0.j.on && b0.j.signin === "settings" && b0.j.account === "ann" && b0.j.repo === null && b0.j.suggest === "Desk" && gh.repos.size === 0 && noTok.status === 401 && noTok2.status === 401, `${J(b0.j).slice(0, 600)} ${noTok.status}`);
  const b1 = await desk.call("on", { on: true, name: "a\u202eb" }), b2 = await desk.call("project", { project: web, sync: true }), b3 = await desk.call("on", { on: true, name: "Desk" }), status0 = G(web, "status", "--porcelain").out;
  check("on: a name that cannot be is refused with the reason, a project cannot be started before; then the repository is made private and this machine is listed", b1.status === 400 && b2.status === 409 && b3.status === 200 && b3.j.on && b3.j.repo.name === REPO && b3.j.me.name === "Desk" && b3.j.devices.length === 1 && b3.j.devices[0].me && gh.bodies.length === 1 && gh.bodies[0].private === true, `${show(b1)} ${show(b2)} ${show(b3)}`);
  const on0 = await told(), offAgain = await (async () => { await desk.call("on", { on: false }); const t = await told(); await desk.call("on", { on: true, name: "Desk" }); return t; })();
  check("a session started while private notes are on is told where to keep notes, in the one option with APAD's other text; while off it is not, before and after", NOTES_TEXT.length > 500 && J(on0) === J({ status: 201, n: 1, notes: true, copies: true }) && [off0, offAgain].every((x) => J(x) === J({ status: 201, n: 1, notes: false, copies: true })), J([off0, on0, offAgain]));
  const c0 = await synced(desk), excluded = () => read(join(web, ".git", "info", "exclude")).split("\n").filter((l) => l === "/agent/private/").length; G(web, "add", "-A"); const staged = G(web, "diff", "--cached", "--name-only").out;
  check("on is the yes for every project: after a round, without a call for any, the notes of each project with an address are on GitHub; one without an address and one whose own git keeps the notes are listed with the reason", J(branches()) === '["p/ann--website","p/forge.example.org--team--sub--forge"]' && there("ann--website", "next.md") === "first" && c0.j.last !== null && !c0.j.trouble && row(c0, "website")?.state === "synced" && row(c0, "website").group === "in" && !!row(c0, "website").sent && row(c0, "website").notes === 1 && row(c0, "website").bytes === 6 && row(c0, "website").id === "ann--website" && row(c0, "forge")?.state === "synced"
    && row(c0, "plain")?.state === "cannot" && /^only on this machine: the project has no online repository$/.test(row(c0, "plain").text) && row(c0, "part")?.state === "cannot" && /^not sent: these notes are part of the project itself/.test(row(c0, "part").text) && !row(c0, "empty") && !existsSync(join(notesOf(plain), ".git")) && !existsSync(join(notesOf(part), ".git")), show(c0));
  check("the project's git status is the same before and after, adding everything there adds no note, and a first note's `*` ignore file became the notes' own", status0 === "" && G(web, "status", "--porcelain").out === "" && staged === "" && excluded() === 1 && read(join(notesOf(web), ".gitignore")) === N.IGNORE && !existsSync(join(notesOf(web), "README.md")), `status ${J(status0)} staged ${J(staged)} ${excluded()}`);

  { // a portal that has looked at nothing yet, as right after a start with "Sync by itself" at never
    const mine = project(desk.root, "own-repo", "https://github.com/ann/own-repo.git"), store = join(base, "fresh"); put(notesOf(mine), { "a.md": "a\n" }); G(notesOf(mine), "init", "-q", "-b", "main"); G(notesOf(mine), "add", "-A"); G(notesOf(mine), "commit", "-q", "-m", "the user's own");
    put(store, { "portal.json": J({ v: 1, on: true, every: 0, repo: REPO, projects: {} }) }); const q = other("fresh"), says = [web, part, mine].map((x) => q.told(x)); put(store, { "portal.json": J({ v: 1, on: false, every: 0, projects: {} }) });
    check("before any look at the projects, a session is told only where `agent/private` can hold notes: not where the project's own git keeps it, nor where it is the user's own repository; off: nowhere", J(says) === "[true,false,false]" && !other("fresh").told(web), J(says)); rmSync(mine, { recursive: true, force: true }); }

  const d1 = await desk.call("project", { project: base, sync: true }), d2 = await answer(desk, row(c0, "part"), true), d3 = await answer(desk, row(c0, "part"), false), d4 = await desk.call("project", { project: web });
  check("a folder that is no project, a project that cannot sync and a call without a yes or no are refused with a reason", d1.status === 403 && d2.status === 409 && d3.status === 409 && d4.status === 400 && [d1, d2, d3, d4].every((r) => r.j.error.length > 20), [d1, d2, d3, d4].map(show).join(" "));

  // ---- the second device ----
  const early = project(pocket.root, "empty-copy", "git@github.com:ann/empty.git"), empty = join(desk.root, "empty"); await pocket.start();
  const f1 = await pocket.call("on", { on: true, name: "desk" }), f2 = await pocket.call("on", { on: true, name: "Pocket" }), f3 = await synced(pocket), r3 = row(f3, "site-copy");
  check("a second device: a name another has is refused and says which device it is; once on, the notes of its projects arrive without a call, and each names the device that has them", f1.status === 409 && f1.j.sameAs === D.deviceId(desk.machine) && f2.status === 200 && r3?.state === "synced" && r3.id === "ann--website" && J(r3.others) === J([D.deviceId(desk.machine)]) && read(join(notesOf(web2), "next.md")) === "first\n" && G(web2, "status", "--porcelain").out === "" && !row(f3, "empty-copy"), `${show(f1)} ${show(f2)} ${show(f3)}`);
  put(notesOf(web2), { "from-pocket.md": "p\n" }); const g2 = await synced(pocket), g3 = await synced(desk);
  check("a note written there arrives here", row(g2, "site-copy")?.state === "synced" && read(join(notesOf(web), "from-pocket.md")) === "p\n" && !!row(g3, "website")?.received && g3.j.devices.length === 2, `${show(g2)} ${show(g3)}`);
  const clean = G(empty, "status", "--porcelain").out; put(notesOf(empty), { "idea.md": "the first\n" }); const g4 = await synced(desk), clean2 = G(empty, "status", "--porcelain").out, g5 = await synced(pocket);
  check("the first note of a new project is on the second device after one round of each, without a call for it, and the project's own git status is unchanged", read(join(notesOf(early), "idea.md")) === "the first\n" && clean === "" && clean2 === "" && row(g4, "empty")?.state === "synced" && row(g5, "empty-copy")?.state === "synced" && !!row(g5, "empty-copy").received, `${show(g4)} ${show(g5)} ${J(clean2)}`);
  const h1 = await pocket.call("device", { name: "Tablet" }), h2 = await synced(desk), h3 = await desk.call("device", { name: "tablet" });
  check("a rename shows on the other device after its next sync; its name is refused there", h1.status === 200 && h1.j.me.name === "Tablet" && h2.j.devices.some((x: any) => x.name === "Tablet" && !x.me) && h3.status === 409, `${J(h2.j.devices)} ${show(h3)}`);

  // ---- the same note changed on both, and a round whose work is ended half-way ----
  put(notesOf(web), { "next.md": "desk's\n" }); await synced(desk); await pocket.stop(); put(notesOf(web2), { "next.md": "tablet's\n" }); await pocket.start({ APAD_TEST_NOTES_END_AFTER: "written" }); await synced(pocket); const half = tip("ann--website") !== "" && !there("ann--website", SECOND); await pocket.stop(); await pocket.start();
  const i1 = await synced(pocket), i2 = await synced(desk), both = [web, web2].map((p) => [read(join(notesOf(p), "next.md")), read(join(notesOf(p), SECOND))]);
  check("the same note changed on both devices: nobody is asked, both have both versions as two files and show the project as synced; also when the work was ended half-way", half && J(both) === J([["desk's\n", "tablet's\n"], ["desk's\n", "tablet's\n"]]) && row(i1, "site-copy")?.state === "synced" && row(i2, "website")?.state === "synced" && G(NB, "log", "-m", "-p", "--format=", "p/ann--website").out.includes("tablet's"), `${half} ${J(both)} ${show(i1)} ${show(i2)}`);
  { const gone = [await pocket.call(`versions?project=${encodeURIComponent(web2)}&note=next.md`), await pocket.call("choose", { project: web2 }), await pocket.call("undo", { project: web2 })]; check("there is no call for choosing between versions any more", gone.every((r) => r.status === 404), J(gone)); }

  // ---- an install with the answers of the version that asked per project (v2026.12.23) ----
  { const at = join(base, "Earlier"), was = (n: string, address = n) => { const p = project(at, n, `https://github.com/ann/${address}.git`); put(notesOf(p), { "n.md": `${n}\n` }); return { path: p, name: n }; }, of = [was("said-yes"), was("said-no"), was("not-asked"), was("renamed", "old-name")], say = (answer: string, n: string) => ({ answer, at: "", repo: REPO, addresses: answer === "yes" ? [`ann/${n}`] : [] });
    for (const [i, id] of [[0, "said-yes"], [3, "old-name"]] as const) { const r = await N.attach({ apad: base, project: of[i].path, store: join(base, "earlier"), token: TOKEN, gh: null }, { id: `ann--${id}`, repo: REPO }); if (!r.ok) throw new Error(r.why); } G(of[3].path, "remote", "set-url", "origin", "https://github.com/ann/renamed.git");
    const kept = { v: 1, on: true, every: 0, name: "Desk", account: "ann", repo: REPO, last: null, projects: { "ann--said-yes": say("yes", "said-yes"), "ann--said-no": say("no", "said-no"), "ann--old-name": say("yes", "old-name") }, results: {} }; put(join(base, "earlier"), { "portal.json": J(kept) });
    const q = other("earlier", undefined, true, undefined, of), s0 = (await q.get()).projects.map((p) => [p.name, p.state, p.text]); await q.round(); const s1 = q.state(), now = branches().filter((b) => /said|asked|name/.test(b));
    check("an install with answers per project: before the first round each waits to be sent, after it all but the no are on GitHub, without a call", J(s0) === J([["said-yes", "waiting", "waiting to be sent"], ["said-no", "out", ""], ["not-asked", "waiting", "waiting to be sent"], ["renamed", "waiting", "waiting to be sent"]]) && J(now) === '["p/ann--not-asked","p/ann--old-name","p/ann--said-yes"]' && s1.projects.every((p) => p.state === (p.name === "said-no" ? "out" : "synced")) && there("ann--old-name", "n.md") === "renamed", `${J(s0)} ${J(now)} ${J(s1.projects.map((p) => [p.name, p.state, p.text]))}`);
    const mark = G(notesOf(of[1].path), "config", "apad.notes-off").out, clean = G(of[1].path, "status", "--porcelain").out; G(of[1].path, "remote", "set-url", "origin", "https://github.com/ann/said-no-2.git"); await q.round(); put(join(base, "earlier-2"), { "portal.json": J({ ...kept, projects: {} }) }); const q2 = other("earlier-2", undefined, true, undefined, of); await q2.round();
    check("its no is marked in the folder by the round: it holds after the address changed and in another APAD folder of the computer that knows no answer", mark === "1" && clean === "" && !branches().some((b) => b.includes("said-no")) && [q, q2].every((x) => x.state().projects.find((p) => p.name === "said-no")?.state === "out") && q2.state().last !== null, `${mark} ${clean} ${branches()}`);
    put(join(base, "earlier-3"), { "portal.json": J({ ...kept, account: "bea", repo: "bea/apad-private-notes" }) }); const s3 = other("earlier-3", undefined, true, undefined, of).state();
    const other3 = () => other("earlier-3", undefined, true, undefined, of), B = "bea/apad-private-notes", BB = join(GB, "bea", "apad-private-notes.git"), sentTo = () => G(BB, "for-each-ref", "--format=%(refname)").out; gh.setLogin("bea"); gh.repo("bea", "apad-private-notes"); mkdirSync(BB, { recursive: true }); G(BB, "init", "-q", "--bare", "-b", "main");
    const q3 = other3(); await q3.get(); await q3.round(); const s4 = q3.state(), none = sentTo(), told3 = q3.told(of[0].path), r3 = await q3.call("on", { on: true, name: "Desk", account: "bea" }); await q3.round(); const s5 = q3.state(), s6 = other3().state(); gh.setLogin("ann");
    check("kept yeses that all name another repository than the stored one: private notes are off and nothing is sent, until they are turned on once, which names the account and then holds after a restart; what was stopped stays stopped", !s3.on && !s4.on && !s4.trouble && s4.account === "bea" && none === "" && !told3 && r3.status === 200 && s5.on && s5.repo?.name === B && sentTo().includes("p/ann--said-yes") && !sentTo().includes("said-no") && s6.on && s6.repo?.name === B, J([s3.on, s4.on, s4.account, none, told3, r3.status, s5.repo, sentTo(), s6.on]));
    put(join(base, "earlier-4"), { "portal.json": J({ ...kept, account: "bea", repo: B, projects: { ...kept.projects, "ann--said-yes": { ...say("yes", "said-yes"), repo: "Bea/apad-private-notes" } } }) }); const s7 = other("earlier-4", undefined, true, undefined, of).state();
    check("one kept yes that names the stored repository is enough: it stands", s7.on && s7.repo?.name === B && s7.account === "bea", J([s7.on, s7.repo, s7.account])); }
  // ---- agent/private is a link ----
  { const p = project(join(base, "Linked"), "site-linked", "https://github.com/ann/website.git"), away = join(base, "linked-to"); mkdirSync(away); mkdirSync(join(p, "agent")); symlinkSync(away, notesOf(p), "junction"); const at = (d: string) => J(readdirSync(d)), ex = () => read(join(p, ".git", "info", "exclude")), ex0 = ex();
    put(join(base, "linked"), { "portal.json": J({ v: 1, on: true, every: 0, name: "Desk", account: "ann", repo: REPO, last: null, projects: {}, results: {} }) }); const q = other("linked", undefined, true, undefined, [{ path: p, name: "site-linked" }]); await q.round(); const l = q.state().projects[0], no_ = await q.call("project", { project: p, sync: false });
    check("a notes folder that is a link: nothing is written through it, by a round or by a stop, and its row says that it cannot sync and why", l?.state === "cannot" && l.group === "out" && /^only on this machine: its notes folder is not an ordinary folder$/.test(l.text) && at(away) === "[]" && ex() === ex0 && no_.status === 409 && q.state().projects[0]?.state === "cannot", `${J(l)} ${at(away)} ${J(no_)}`); }
  }
  if (PART === "stops") {
  await ready();
  // ---- a stop ----
  const k0 = await desk.call(""), k1 = await answer(desk, row(k0, "website"), false), t2 = tip("ann--website"); put(notesOf(web), { "next.md": "after the no\n" }); const k2 = await synced(desk);
  // another APAD folder of the same computer with private notes on, the same project; and the developer command
  mkdirSync(join(base, "second")); writeFileSync(join(base, "second", "portal.json"), J({ v: 1, on: true, every: 15, name: "Desk", account: "ann", repo: REPO, last: null, projects: {}, results: {} }));
  const second = other("second"); await second.round(); const s2 = await second.get(), k3 = s2.projects[0], k4 = await N.sync({ apad: base, project: web, store: join(base, "second"), token: TOKEN, gh: null });
  check("a stop: nothing more of it is sent, by this APAD, by another APAD folder of the computer that has private notes on, or by the developer command; the notes stay", k1.status === 200 && row(k1, "website")?.state === "out" && row(k2, "website")?.state === "out" && k3?.state === "out" && !s2.trouble && s2.last !== null && !k4.ok && tip("ann--website") === t2 && t2 !== "" && read(join(notesOf(web), "next.md")) === "after the no\n", `${show(k1)} ${show(k2)} ${J(k3)} ${k4.lines}`);
  const k5 = await desk.call("on", { on: false }), k6 = await desk.call("sync", {}), k7 = await desk.call("on", { on: true, name: "Desk" });
  check("off and on again: a stop is kept", k5.j.on === false && k6.status === 409 && k7.j.on && row(k7, "website")?.state === "out" && tip("ann--website") === t2, `${show(k5)} ${show(k7)}`);
  await answer(desk, row(k7, "website"), true); const again = await until(() => there("ann--website", "next.md") === "after the no"); await synced(desk);
  check("\"Sync again\" goes on where it stopped", again, there("ann--website", "next.md"));

  { // stopped before a round set its folder up
    const p = project(desk.root, "draft", "https://github.com/ann/draft.git"); put(notesOf(p), { "d.md": "d\n" }); const n1 = await answer(desk, { project: p }, false), mark = G(notesOf(p), "config", "apad.notes-off").out, clean = G(p, "status", "--porcelain").out; list.push({ path: p, name: "draft" }); await synced(desk); await second.round();
    G(p, "remote", "set-url", "origin", "https://github.com/ann/draft-2.git"); const n2 = await synced(desk); await second.round(); const quiet = !branches().some((b) => b.includes("draft")), elsewhere = second.state().projects.find((x) => x.name === "draft")?.state;
    const n3 = await answer(desk, { project: p }, true), sent = await until(() => there("ann--draft-2", "d.md") === "d"); await synced(desk); list.pop();
    check("a stop of a project no round set up yet holds against rounds, another APAD folder of the computer and a changed address; \"Sync again\" sends it", n1.status === 200 && row(n1, "draft")?.state === "out" && mark === "1" && clean === "" && row(n2, "draft")?.state === "out" && quiet && elsewhere === "out" && n3.status === 200 && sent, `${show(n1)} ${mark} ${J(clean)} ${show(n2)} ${quiet} ${elsewhere} ${show(n3)}`);
    const direct = await N.stopFolder({ apad: base, project: p }), a1 = await N.attach({ apad: base, project: p }, { id: "ann--draft-2", repo: REPO }), a2 = await N.attach({ apad: base, project: p }, { id: "ann--draft-2", repo: REPO, start: true });
    check("setting a stopped folder up never takes its mark away; only the user's start does", direct.ok && !a1.ok && a1.stopped === true && a2.ok && G(notesOf(p), "config", "apad.notes-off").out === "", J([direct, a1, a2])); }

  // ---- another address ----
  const names = branches().length; G(web, "remote", "set-url", "origin", "https://github.com/ann/site.git"); put(notesOf(web), { "next.md": "after the move\n" }); const l1 = await synced(desk), moved = there("ann--website", "next.md");
  G(web, "remote", "set-url", "origin", "https://github.com/ann/site2.git"); const l2 = await synced(desk), clone = project(pocket.root, "newname", "https://github.com/ann/site2.git"); put(notesOf(clone), { "own.md": "written here first\n" }); const l3 = await synced(pocket);
  check("the project's address changed, twice: it syncs on under its old id without a question, and every address is registered", moved === "after the move" && [l1, l2].every((l) => row(l, "website")?.state === "synced" && row(l, "website").id === "ann--website") && branches().length === names && J(JSON.parse(G(NB, "show", "main:projects/ann--website.json").out).addresses) === '["ann/site","ann/site2","ann/website"]', `${show(l1)} ${show(l2)} ${branches()}`);
  check("another device knows the project by its new address, also with a first note of its own there: one project on GitHub, not two", row(l3, "newname")?.id === "ann--website" && row(l3, "newname").state === "synced" && read(join(notesOf(clone), "next.md")) === "after the move\n" && there("ann--website", "own.md") === "written here first" && !G(NB, "ls-tree", "--name-only", "main", "projects/").out.includes("site2"), `${show(l3)} ${G(NB, "ls-tree", "--name-only", "main", "projects/").out}`); await synced(desk);

  // ---- what GitHub may say ----
  const rp = gh.repos.get(REPO)!, t4 = tip("ann--website"); put(notesOf(web), { "next.md": "while GitHub says no\n" }); const said: Record<string, any> = {};
  rp.private = false; said.public = await synced(desk); rp.private = true; for (const m of ["401", "403", "500"] as const) { gh.setMode(m); said[`h${m}`] = await synced(desk); gh.setMode("ok"); }
  gh.repos.delete(REPO); const made = gh.bodies.length; said.gone = await synced(desk); gh.repos.set(REPO, rp); rp.description = "mine"; const real = G(NB, "rev-parse", "main").out;
  check("public, 401, 403, no answer and a repository that is gone: each is said as what it is, nothing is sent, and a round never makes a repository", J(Object.values(said).map((r: any) => r.j.trouble?.kind)) === '["public","signin","right","offline","gone"]' && tip("ann--website") === t4 && gh.bodies.length === made && Object.values(said).every((r: any) => !/`|\.\/apad|this computer/.test(r.j.trouble?.text ?? "`")) && !!real, J(Object.values(said).map((r: any) => r.j.trouble)));
  check("while GitHub does not answer, the change is recorded here and waits", row(said.h500, "website")?.state === "waiting" && row(said.h500, "website")?.text === "waiting to be sent" && G(notesOf(web), "show", "HEAD:next.md").out === "while GitHub says no", show(said.h500));
  gh.setLogin("bea"); gh.repo("bea", "apad-private-notes"); { const d = join(GB, "bea", "apad-private-notes.git"); mkdirSync(d, { recursive: true }); G(d, "init", "-q", "--bare", "-b", "main"); }
  const BB = join(GB, "bea", "apad-private-notes.git"), refs = () => G(BB, "for-each-ref", "--format=%(refname)").out, o1 = await synced(desk), renamed = await desk.call("device", { name: "Elsewhere" }), bea = refs(); await answer(desk, { project: forge }, false);
  check("signed in as another GitHub account: that is said, with both names; nothing at all is written to its repository, no project, no device, also not by a rename", o1.j.on && o1.j.trouble?.kind === "account" && /as bea, but private notes are on for ann,/.test(o1.j.trouble.text) && o1.j.repo.name === REPO && o1.j.account === "ann" && renamed.status === 502 && bea === "" && tip("ann--website") === t4, `${show(o1)} ${show(renamed)} ${bea}`);
  gh.setLogin("ann"); const o2 = await synced(desk), marker = JSON.parse(G(NB, "show", "main:apad-notes.json").out).repo_id;
  check("back with the first account it goes on by itself", !o2.j.trouble && marker === rp.id && there("ann--website", "next.md") === "while GitHub says no" && row(o2, "website")?.state === "synced", show(o2));
  { const made = gh.bodies.length, on = (account: string) => desk.call("on", { on: true, name: "Desk", account }), where = (r: any) => [r.j.on, r.j.repo?.name ?? null, r.j.account, r.j.trouble?.account ?? null];
    gh.setLogin("bea"); const x1 = await on("ann"), y1 = await desk.call(""); gh.setLogin("ann"); const x2 = await on("bea"), y2 = await synced(desk);
    await desk.call("on", { on: false }); gh.setLogin("bea"); const x3 = await on("ann"), y3 = await desk.call(""), x4 = await on(""), y4 = await desk.call("");
    check("turning on carries the account the page showed: signed in as another one it is refused with that one's name, nothing is made or written there, and the state names it from then on, on or off; a page that could name none is refused too",
      [x1, x3, x4].every((x) => x.status === 409 && x.j.account === "bea" && /as bea now/.test(x.j.error)) && x2.status === 409 && x2.j.account === "ann" && J(where(y1)) === J([true, REPO, "ann", "bea"]) && J(where(y2)) === J([true, REPO, "ann", null])
        && [y3, y4].every((y) => !y.j.on && y.j.account === "bea" && !y.j.trouble) && refs() === "" && gh.bodies.length === made, J([x1, x2, x3, x4].map((x) => [x.status, x.j.error, x.j.account]).concat([y1, y2, y3, y4].map(where)).concat([refs(), gh.bodies.length - made] as any))); }
  const t5 = tip("ann--website"), o3 = await desk.call("on", { on: true, name: "Desk", account: "Bea" }), o3b = row(o3, "website"), o4 = await synced(desk);
  check("turned on for the other account, every project goes there, what was stopped stays stopped, and the first account's repository is not touched", o3.status === 200 && o3.j.repo.name === "bea/apad-private-notes" && o3b?.state === "waiting" && !o3b.sent && row(o4, "website")?.state === "synced" && row(o4, "forge")?.state === "out" && G(BB, "show", "p/ann--website:next.md").out === "while GitHub says no" && !branches(BB).some((b) => b.includes("forge")) && !G(BB, "ls-tree", "--name-only", "main", "projects/").out.includes("forge") && tip("ann--website") === t5, `${show(o3)} ${show(o4)} ${refs()}`);
  }
  if (PART === "itself") {
  await ready();
  // ---- by itself ----
  const p1 = await desk.call("every", { minutes: 7 }), p2 = await desk.call("every", { minutes: 5 }); await desk.stop(); put(notesOf(web), { "next.md": "by itself\n" }); await desk.start();
  const p3 = await until(() => there("ann--website", "next.md") === "by itself"); check("after a start a round runs by itself; only the four times can be chosen", p1.status === 400 && p2.j.every === 5 && p3, `${show(p1)} ${there("ann--website", "next.md")}`);
  await until(async () => !(await desk.call("")).j.running); const p4 = await desk.call("");
  check("answers, times and names are still there after a restart", p4.j.on && p4.j.every === 5 && p4.j.me.name === "Desk" && row(p4, "website")?.state === "synced" && !!row(p4, "website")?.sent, show(p4));
  // ---- a folder that another APAD of this computer set to another repository, or that is not on its branch ----
  G(notesOf(web), "config", "apad.notes-repo", "bea/apad-private-notes"); put(notesOf(web), { "next.md": "set elsewhere\n" }); const u1 = await synced(desk);
  check("a folder set to another repository is set to this one by the round, and its notes are sent", row(u1, "website")?.state === "synced" && there("ann--website", "next.md") === "set elsewhere" && G(notesOf(web), "config", "apad.notes-repo").out === REPO, show(u1));
  await synced(desk); G(notesOf(web), "symbolic-ref", "HEAD", "refs/heads/elsewhere"); const u4 = row(await synced(desk), "website"); G(notesOf(web), "symbolic-ref", "HEAD", "refs/heads/p/ann--website"); const u5 = row(await synced(desk), "website");
  check("a sync that did nothing is shown as waiting with the reason, never as synced", u4?.state === "waiting" && /not on the branch/.test(u4.text) && u5?.state === "synced", `${J(u4)} ${J(u5)}`);
  // ---- agent/private is a repository of the user's own ----
  const own = project(desk.root, "own-repo", "https://github.com/ann/own-repo.git"); put(notesOf(own), { "mine.md": "mine\n" }); G(notesOf(own), "init", "-q"); G(notesOf(own), "add", "-A"); G(notesOf(own), "commit", "-q", "-m", "mine"); const u6 = row(await synced(desk), "own-repo");
  check("a project whose agent/private is a git repository of something else is listed with that reason", u6?.state === "cannot" && u6.group === "out" && /^not sent: its notes folder already belongs to something else/.test(u6.text), J(u6));
  { // one without a commit, of the user's own; and one APAD was ended in while it made it
    const at = join(base, "Fresh"), empty = project(at, "own-empty", "https://github.com/ann/own-empty.git"), begun = project(at, "begun", "https://github.com/ann/begun.git"), of = [{ path: empty, name: "own-empty" }, { path: begun, name: "begun" }], X = "https://example.invalid/mine.git"; for (const p of [empty, begun]) put(notesOf(p), { "n.md": "n\n" });
    G(notesOf(empty), "init", "-q", "-b", "main"); G(notesOf(empty), "remote", "add", "origin", X); mkdirSync(join(notesOf(begun), ".git")); const cfg = () => read(join(notesOf(empty), ".git", "config")), c0 = cfg(), files = () => J(readdirSync(notesOf(empty)).sort()), f0 = files();
    put(join(base, "fresh-2"), { "portal.json": J({ v: 1, on: true, every: 0, name: "Desk", account: "ann", repo: REPO, last: null, projects: {}, results: {} }) }); const q = other("fresh-2", undefined, true, undefined, of); await q.round(); const r = q.state().projects, n = await q.call("project", { project: empty, sync: false }), a = await N.attach({ apad: base, project: empty }, { id: "ann--own-empty", repo: REPO }), s = N.stopFolder({ apad: base, project: empty });
    check("a repository of the user's own in agent/private is left as it is, also one without a commit: not set up, not marked by a stop, its origin kept; one that APAD was ended in while making it is finished", r[0]?.state === "cannot" && r[0].text === u6?.text && n.status === 409 && !a.ok && s.ok && cfg() === c0 && files() === f0 && !branches().includes("p/ann--own-empty") && r[1]?.state === "synced" && there("ann--begun", "n.md") === "n", `${J(r.map((x) => [x.name, x.state, x.text]))} ${J([n.status, a, s])} ${cfg()} ${files()}`); }
  { // a project whose own rules take the notes in
    const p = project(join(base, "Rules"), "rules", "https://github.com/ann/rules.git"); put(p, { ".gitignore": "!agent/private/\n" }); put(notesOf(p), { "n.md": "n\n" }); put(join(base, "rules"), { "portal.json": J({ v: 1, on: true, every: 0, name: "Desk", account: "ann", repo: REPO, last: null, projects: {}, results: {} }) });
    const q = other("rules", undefined, true, undefined, [{ path: p, name: "rules" }]), lines = () => read(join(p, ".git", "info", "exclude")).split("\n").filter((l) => l === "/agent/private/").length; await q.round(); const one = lines(), said = [q.told(p)]; const r = q.state().projects[0]; await q.round(); await q.round(); const r2 = q.state().projects[0], stop = await q.call("project", { project: p, sync: false }), start = await q.call("project", { project: p, sync: true }); await q.round();
    check("a project whose own rules undo the ignore line: after one round it cannot sync and says why, no longer waiting; the line is written once, however many rounds and stops follow, and nothing is sent", one === 1 && lines() === 1 && [r, r2].every((x) => x?.state === "cannot" && x.group === "out" && x.text === "not sent: these notes would become part of the project itself") && [stop, start].every((x) => x.status === 409) && !branches().includes("p/ann--rules") && !existsSync(join(notesOf(p), ".git")), `${one} ${lines()} ${J([r, r2, stop, start])}`);
    put(p, { ".gitignore": "" }); await q.round(); const r3 = q.state().projects[0]; check("without those rules the project syncs by itself with the next round", r3?.state === "synced" && there("ann--rules", "n.md") === "n", J(r3));
    said.push(q.told(p)); put(p, { ".gitignore": "!agent/private/\n" }); said.push(q.told(p)); check("a session is not told to keep notes in a project whose own rules would take them in, also one that synced before; without those rules it is", J(said) === "[false,true,false]", J(said)); }
  const c = { on: true, every: 15, running: false, ended: 0, started: 1_000_000, sessionEnded: 0, trouble: null }, M = 60_000, e = { ...c, ended: 1_000_000 };
  check("the timer: 5 s after a start, then every n minutes, 1 minute after a session ended; never when off, set to never or at work; a refused sign-in or another account waits 1 hour, a public, gone or taken repository waits for the user",
    J([due(c, 1_004_999), due(c, 1_005_000), due(e, 1_000_000 + 15 * M - 1), due(e, 1_000_000 + 15 * M), due({ ...e, sessionEnded: 1_000_000 }, 1_000_000 + M - 1), due({ ...e, sessionEnded: 1_000_000 }, 1_000_000 + M), due({ ...e, on: false }, 9e9), due({ ...e, every: 0 }, 9e9), due({ ...c, every: 0 }, 9e9), due({ ...e, running: true }, 9e9),
      due({ ...e, trouble: "right" }, 1_000_000 + 59 * M), due({ ...e, trouble: "signin" }, 1_000_000 + 60 * M), due({ ...e, trouble: "account" }, 1_000_000 + 59 * M), due({ ...e, trouble: "public" }, 9e9), due({ ...e, trouble: "gone" }, 9e9), due({ ...e, trouble: "offline" }, 1_000_000 + 15 * M)]) === J([false, true, false, true, false, true, false, false, false, false, false, true, false, false, false, true]));

  // ---- the switch for the check on the real GitHub ----
  { const third = device("Bench"), p = project(third.root, "sample", "https://github.com/ann/sample.git"), TB = join(GB, "ann", "apad-private-notes-test.git"), tips = () => G(NB, "for-each-ref").out, before = tips(); put(notesOf(p), { "t.md": "invented\n" });
    await third.start({ APAD_TEST_NOTES_REPO: "apad-private-notes-test" }); const r1 = await third.call("on", { on: true, name: "Bench" }), r2 = await synced(third);
    const names = (env: Record<string, string>) => Bun.spawnSync([process.execPath, "-e", `const g = await import(${J(join(import.meta.dir, "..", "server", "github.ts"))}); console.log(g.NOTES_REPO, JSON.stringify(await g.api("GET", "/user", null)));`], { stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_NO_FETCH: "", ...env } as any, windowsHide: true } as any).stdout!.toString().trim(), T = { APAD_TEST_NOTES_REPO: "apad-private-notes-test" };
    const said = [names({ ...T, APAD_TEST: "", APAD_NO_FETCH: "1" }), names({ APAD_TEST_NOTES_REPO: "elsewhere", APAD_TEST_GITHUB_API: "https://api.github.invalid" })];
    check("a test run can name another notes repository, and only one with that beginning: everything goes there, the user's own is not touched; without the switch a test run asks only a stand-in, and outside a test run the switch counts for nothing", r1.status === 200 && r1.j.repo.name === "ann/apad-private-notes-test" && r2.status === 200 && G(TB, "show", "p/ann--sample:t.md").out === "invented" && tips() === before && before !== "" && said.every((x) => x.startsWith("apad-private-notes {") && x.includes("switched off")), `${show(r1)} ${show(r2)} ${J(said)}`);
    await third.stop(); }
  // ---- the states the page is tested with are what this server gives ----
  { const S = await import("./ui-notes-states"), DESK = "aaaaaaaaaaaa", me = D.deviceId(), sorted = (x: any): any => (Array.isArray(x) ? x.map(sorted) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
    /** the engine's list behind the groups of a row: the names shown, and as many more as counted */
    const behind = (g: any) => Array.from({ length: g.count }, (_, i) => { const m = (g.names[i] ?? `more-${i}`).match(/^(.*?)(?:, line (\d+))?$/)!; return { path: m[1] + (g.kind === "repository" ? "/" : ""), why: "", kind: g.kind, ...(m[2] ? { line: Number(m[2]) } : {}) }; }), RAW: Record<string, string> = { signin: "HTTP 401", git: "old", account: "bea" }, wrong: string[] = [];
    /** the server with what lies behind a staged state: its folders, stops, last results; never the texts */
    const serverOf = (st: any) => {
      const projects: any[] = st.projects, q: any = new NotesPortal({ apad: base, store: join(base, "staged"), token: () => TOKEN, gh: null, projects: () => projects.map((p) => ({ path: p.project, name: p.name })), resolve: (x) => projects.map((p) => ({ path: p.project, name: p.name })).find((p) => p.path === x) ?? null, deviceName: () => st.suggest, exclusive: (f) => f(), push: () => {}, available: st.available });
      const repo = st.repo?.name ?? null; q.s = { v: 1, on: st.on, every: st.every, name: "", account: st.on ? st.account : null, repo: st.on ? repo : null, last: st.last, projects: {}, results: {} }; q.seenAccount = st.account; q.seenRepo = repo; q.signin = st.signin; q.lookedAt = Date.now(); q.trouble = st.trouble ? { kind: st.trouble.kind, text: RAW[st.trouble.kind] ?? "" } : null;
      if (!st.on && projects.length) q.s.repo = repo;
      q.main = { devices: st.devices.map((d: any) => ({ id: d.id === DESK ? me : d.id, name: d.name, system: d.system, seen: d.seen, was: [] })), projects: {}, others: {} };
      for (const p of projects) {
        const as = p.id, yes = p.group === "in", left = p.left.flatMap(behind);
        q.facts[p.project] = { own: true, address: as.replace("--", "/"), id: as, folder: true, attached: yes ? as : "", repo: yes ? repo : "", off: false, foreign: false, tracked: false, link: /not an ordinary folder/.test(p.text), taken: /would become part/.test(p.text), here: "", has: true, notes: p.notes, bytes: p.bytes, left, sig: "" };
        if (p.state === "out") q.s.projects[as] = { answer: "no", at: "", repo, addresses: [] };
        q.main.others[as] = p.others;
        q.s.results[p.project] = { id: as, state: "synced", unsent: p.state === "waiting", sent: p.sent, received: p.received, held: [], back: 0, why: "" };
      }
      return q;
    };
    for (const [n, st] of Object.entries(S.STATES) as [string, any][]) { const got = JSON.parse(J(serverOf(st).state()).replaceAll(me, DESK)); got.me.system = st.me.system; if (J(sorted(got)) !== J(sorted(st))) wrong.push(`${n}: ${Object.keys({ ...got, ...st }).filter((k) => J(sorted(got[k])) !== J(sorted(st[k]))).map((k) => `${k} ${J(got[k])} staged ${J(st[k])}`).join("; ").slice(0, 700)}`); }
    check(`the ${Object.keys(S.STATES).length} states the page is tested with are, field by field and word for word, what this server gives`, !wrong.length, wrong.join(" || "));
    const on = (...names: string[]) => names.map((name, i) => ({ id: String(i).repeat(12), name, system: "linux" as const, seen: "", was: [] })), sug = (...names: string[]) => serverOf({ ...S.STATES.off, devices: on(...names) }).state().suggest, long = D.freeName(on("a".repeat(D.NAME_MAX)), "", "a".repeat(D.NAME_MAX));
    check("the name proposed for this machine is one no other device has, and one that can be a name", J([sug(), sug("Pocket"), sug("desk"), sug("Desk", "DESK 2")]) === J(["Desk", "Desk", "Desk 2", "Desk 3"]) && long.length === D.NAME_MAX && long.endsWith(" 2") && D.nameIssue(long) === null && D.freeName(on("Desk"), "000000000000", "Desk") === "Desk", J([sug("desk"), sug("Desk", "DESK 2"), long])); }
  // ---- files that are not sent ----
  { const KINDS = ["secret", "name", "case", "big", "unreadable", "repository", "link"] as const, of = (kind: any, n: number) => Array.from({ length: n }, (_, i) => ({ kind, path: `${kind}-${i}${kind === "repository" ? "/" : ""}`, why: "never shown", ...(kind === "secret" ? { line: i + 4 } : {}) }));
    const two = leftGroups([...of("repository", 544), ...of("secret", 2)]), one = leftGroups(KINDS.toReversed().flatMap((k) => of(k, 1))), three = leftGroups(KINDS.flatMap((k) => of(k, 3)));
    check("files that are not sent are one entry per reason, those to put right first, with the count and at most three names", J(two) === J([{ kind: "secret", count: 2, fix: true, text: "2 files look like they hold a password or key. Take the password or key out of the note and it is sent.", names: ["secret-0, line 4", "secret-1, line 5"] }, { kind: "repository", count: 544, fix: false, text: "544 folders are projects of their own and are not part of the notes.", names: ["repository-0", "repository-1", "repository-2"] }]) && leftGroups([]).length === 0
      && [one, three].every((g) => J(g.map((x) => x.kind)) === J(KINDS) && J(g.filter((x) => !x.fix).map((x) => x.kind)) === '["repository","link"]') && three.every((g) => g.count === 3 && g.names.length === 3), `${J(two)} ${J(one)}`);
    check("each reason in its words, for one and for several", J(one.map((g) => g.text)) === J(["1 file looks like it holds a password or key. Take the password or key out of the note and it is sent.", "1 file has a name that does not work on Windows. Rename it and it is sent.", "1 file's name differs from another's only in capital letters. Rename one of them.", "1 file is larger than 1 MB.", "1 file could not be read.", "1 folder is a project of its own and is not part of the notes.", "1 link to another place is not part of the notes."])
      && J(three.map((g) => g.text)) === J(["3 files look like they hold a password or key. Take the password or key out of the note and it is sent.", "3 files have names that do not work on Windows. Rename them and they are sent.", "3 files have names that differ from others only in capital letters. Rename them.", "3 files are larger than 1 MB.", "3 files could not be read.", "3 folders are projects of their own and are not part of the notes.", "3 links to other places are not part of the notes."]), J([one, three].map((x) => x.map((g) => g.text))));
    const key = ["sk", "ant", "oat01", "K9".repeat(24)].join("-"), repos = ["r1", "r2", "r3", "r4"]; put(notesOf(web), { "keys.md": `x\n${key}\n` }); for (const r of repos) { put(join(notesOf(web), "tools", r), { "a.txt": "a\n" }); G(join(notesOf(web), "tools", r), "init", "-q"); G(join(notesOf(web), "tools", r), "add", "-A"); G(join(notesOf(web), "tools", r), "commit", "-q", "-m", "a"); }
    const st = await synced(desk), g = row(st, "website")?.left; check("a project's real files that are not sent reach the page as groups, never the secret itself", J(g?.map((x: any) => [x.kind, x.count, x.names])) === J([["secret", 1, ["keys.md, line 2"]], ["repository", 4, ["tools/r1", "tools/r2", "tools/r3"]]]) && !J(st.j).includes(key) && !there("ann--website", "keys.md"), J(g)); }
  // ---- addresses and ids ----
  const id = (u: string) => N.addressOf(u)?.id ?? null;
  check("an address gives the same id on every device, never one another project has, and never a sign-in; a folder or a name only this computer knows gives none",
    J(["https://github.com/Ann/Web.git", "git@github.com:ann/web", "ssh://git@ssh.github.com:443/ann/web.git"].map(id)) === J(Array(3).fill("ann--web")) && id("https://notgithub.com/ann/web") === "notgithub.com--ann--web" && id("https://u:secret@forge.example.org/g/x.git") === id("git@forge.example.org:g/x.git") && id("https://forge.example.org/a--b/c") !== id("https://forge.example.org/a/b--c")
      && !J(N.addressOf("https://u:secret@forge.example.org/g/x.git")).includes("secret") && ["/srv/x.git", "C:\\a\\b", "C:/a/b", "file:///x", "git@work:ann/web", "../x", "https://localhost/a/b", ""].every((u) => id(u) === null) && id("https://github.com/ann/x.lock") !== "ann--x.lock", J(["https://forge.example.org/a--b/c", "https://github.com/ann/x.lock"].map(id)));
  { const long = `https://github.com/${"o".repeat(39)}/${"n".repeat(99)}`, a = id(`${long}x`), b = id(`${long}y`), at = join(base, "long"); const p = project(at, "long", `${long}x`), r = await N.attach({ apad: base, project: p, store: join(base, "long-store") }, { id: a!, repo: REPO });
    check("a long owner and name on GitHub give an id that can be used, never one another project has; a short one stays as it is", !!a && a.length <= 100 && a !== b && r.ok && id(`https://github.com/${"o".repeat(38)}/${"n".repeat(60)}`) === `${"o".repeat(38)}--${"n".repeat(60)}`, `${a} ${b} ${J(r)}`); }
  check("judged: a project syncs unless it is stopped, here or in its folder, whatever address, repository or earlier yes its folder has; its folder's own id stands; one that cannot sync says so before a stop", (() => { const f: any = { own: true, address: "ann/x", id: "ann--x", folder: true, attached: "", off: false, foreign: false, tracked: false, repo: "", here: "", has: true, notes: 1, bytes: 1, left: [], sig: "" }, m = { projects: {}, others: {} }, s = { projects: { "ann--no": { answer: "no" as const, at: "", repo: REPO, addresses: [] } } }, st = (g: any, main: any = m) => { const j = judge({ path: "", name: "x" }, { ...f, ...g }, s, main); return j && `${j.state} ${j.id} ${j.yes}`; };
    return J([st({}), st({ attached: "ann--old", repo: "bea/apad-private-notes" }), st({ off: true }), st({ attached: "ann--no" }), st({ attached: "ann--no", foreign: true }), st({ address: "", id: "" }), st({ has: false }), st({ has: false }, { projects: {}, others: { "ann--x": [] } }), st({}, { projects: { "ann--first": ["ann/x"] }, others: {} })])
      === J(["synced ann--x true", "synced ann--old true", "out ann--x false", "out ann--no false", "cannot ann--no false", "cannot  false", null, "synced ann--x true", "synced ann--first true"]); })());
  }
  if (PART === "work" || PART === "ends") {
  await ready();
  await desk.stop(); await pocket.stop();
  // ---- a round at work: the server goes on, and a stop ends it at once ----
  { const gits = new OwnPids(), held = join(base, "held"), HOLD = join(base, "hold.json"), HELD = join(base, "hold.pid"), REC = join(base, "argv.jsonl"), stub = join(base, "git-held.ts"), web3 = project(desk.root, "second-site", "https://github.com/ann/second.git"); put(notesOf(web3), { "s.md": "s\n" }); list.push({ path: web3, name: "second-site" });
    writeFileSync(stub, `const a = process.argv.slice(2), fs = require("node:fs"); fs.appendFileSync(${J(REC)}, JSON.stringify(a) + "\\n");\ntry { const h = JSON.parse(fs.readFileSync(${J(HOLD)}, "utf8")); if (a.includes(h.word) && a[1].includes(h.at || "website")) { fs.writeFileSync(${J(HELD)}, String(process.pid)); await Bun.sleep(3600_000); } } catch {}\nif (a.includes("push") && String(a.at(-1)).endsWith("p/ann--website") && !fs.existsSync(${J(held + ".open")})) { fs.writeFileSync(${J(held)}, String(process.pid)); await Bun.sleep(3600_000); }\nconst r = Bun.spawnSync(["git", ...a], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true }); process.exit(r.exitCode ?? 1);`);
    const q = other("third", [process.execPath, stub], true, () => PART === "work" || existsSync(HOLD)); // "ends" uses the stand-in git only where it holds one (a program more per call)
    const q0 = await q.call("on", { on: true, name: "Desk" }); await q.round(); const one = (n: string) => q.state().projects.find((x) => x.name === n)!;
    if (PART === "work") {
    put(notesOf(web), { "next.md": "never sent\n" }); put(web3, { "agent/private/s.md": "s2\n" }); const t5 = tip("ann--website"), q1 = await q.call("project", { project: web, sync: true });
    const at = await until(() => existsSync(held)); let ticks = 0; const tick = setInterval(() => ticks++, 1); await Bun.sleep(50); clearInterval(tick); const pid = Number(read(held)); gits.add(pid); const during = q.state(), q2 = await q.call("project", { project: web, sync: false }); await until(() => !q.state().running);
    const gone = pid > 0 && await until(() => !alive(pid));
    check("while git holds a round the server answers; a stop ends that project's work at once, with its git, and the other projects go on", q0.status === 200 && q1.status === 200 && at && ticks > 3 && during.running && q2.status === 200 && gone && one("website").state === "out" && tip("ann--website") === t5 && await until(() => there("ann--second", "s.md") === "s2"), `on ${q0.status} yes ${q1.status} stop ${q2.status} held ${at} ticks ${ticks} running-during ${during.running} git-ended ${gone} state ${one("website").state} tip-unchanged ${tip("ann--website") === t5} second ${there("ann--second", "s.md")} ${show({ j: q2.body })}`);
    writeFileSync(held + ".open", ""); const q3 = await q.call("project", { project: web, sync: true }); const on = await until(() => there("ann--website", "next.md") === "never sent"); await q.round();
    check("what an ended round left is taken up once it is started again", q3.status === 200 && on && one("website").state === "synced", J(one("website")));
    await q.stop(); const all = [read(REC), ...answers, read(join(desk.store, "portal.json")), read(join(base, "third", "portal.json")), J(q.state()), desk.s.log(), pocket.s.log(), ...[web, web2, web3].map((p) => read(join(notesOf(p), ".git", "config"))), ...["Desk", "Pocket"].map((n) => read(join(base, n, "personal", "notes", "main", ".git", "config")))];
    check("the token is in no program's arguments, no answer, no kept answer, no log and no repository's settings", read(REC).includes("push") && all.every((t) => !t.includes(TOKEN) && !t.includes(Buffer.from(`x-access-token:${TOKEN}`).toString("base64"))), String(all.findIndex((t) => t.includes(TOKEN))));
    } else {
    await q.call("project", { project: web, sync: true }); await q.round(); writeFileSync(held + ".open", "");
    // ---- a stop, off and the server's end stop the work on a note changed on both ----
    await q.call("every", { minutes: 0 }); await pocket.start(); await synced(pocket);
    const yes = () => q.call("project", { project: web, sync: true }), noTo = () => q.call("project", { project: web, sync: false });
    const ended = async (pid: number) => { const ok = pid > 0 && await until(() => !alive(pid)); gits.end(); return ok; };
    const holdAt = (word: string, at = "website") => { rmSync(HELD, { force: true }); writeFileSync(HOLD, J({ word, at })); }, isHeld = async () => { const ok = await until(() => read(HELD) !== ""); rmSync(HOLD, { force: true }); gits.add(Number(read(HELD))); return ok; };
    const acts: [string, () => Promise<unknown>, () => Promise<unknown>][] = [["no", noTo, yes], ["off", () => q.call("on", { on: false }), () => q.call("on", { on: true, name: "Desk" })], ["stop", async () => { const s = q.stop(); await q.end(); await s; }, async () => { q.resume(); }]];
    const wrong: string[] = [], files = () => J(readdirSync(notesOf(web)).filter((f) => /^next/.test(f)).sort().map((f) => [f, read(join(notesOf(web), f))]));
    for (const [i, [name, act, back]] of acts.entries()) {
      put(notesOf(web2), { "next.md": `tablet's ${name}\n` }); await synced(pocket); put(notesOf(web), { "next.md": `mine ${name}\n` }); const f0 = files(), t0 = tip("ann--website"); holdAt("merge-tree"); const r = q.round(), at1 = await isHeld(), pid = Number(read(HELD)); await act(); const gone = await ended(pid); await r;
      const stays = files() === f0 && tip("ann--website") === t0; await back(); await q.round(); await q.round(); await synced(pocket); const second = `next (from Desk)${i ? ` ${i + 1}` : ""}.md`, ok = [web, web2].every((p) => read(join(notesOf(p), "next.md")) === `tablet's ${name}\n` && read(join(notesOf(p), second)) === `mine ${name}\n`);
      if (!(at1 && gone && stays && ok && one("website").state === "synced")) wrong.push(`${name}: held ${at1} ended ${gone} stays ${stays} both ${ok} ${files()} ${J(one("website"))}`);
    }
    check("work on a note changed on both is ended at once by a stop, by turning off and by the server's stop, with its git, and no file changed; the next round after it keeps both versions", !wrong.length, wrong.join(" || "));
    await noTo(); holdAt("--unset-all"); const y1 = yes(), at3 = await isHeld(), pid3 = Number(read(HELD)); await noTo(); const gone3 = await ended(pid3); const y2 = await y1;
    check("a stop while the start before it still sets the folder up ends that too, and stands", at3 && gone3 && y2.status === 409 && one("website").state === "out" && G(notesOf(web), "config", "apad.notes-off").out === "1", `${at3} ${gone3} ${J(y2.body).slice(0, 200)} ${J(one("website"))}`);
    { const p = project(desk.root, "third-site", "https://github.com/ann/third.git"); put(notesOf(p), { "t.md": "t\n" }); list.push({ path: p, name: "third-site" }); holdAt("symbolic-ref", "third-site"); const r = q.round(), at = await isHeld(), pid = Number(read(HELD)), n = await q.call("project", { project: p, sync: false }), gone = await ended(pid); await r; await q.round();
      check("a stop while a round sets the project's folder up ends that, and stands", at && gone && n.status === 200 && one("third-site").state === "out" && G(notesOf(p), "config", "apad.notes-off").out === "1" && !branches().includes("p/ann--third"), `${at} ${gone} ${J(n.body).slice(0, 200)} ${J(one("third-site"))} ${branches()}`); list.pop(); }
    // ---- a choice left open by the version that asked for one (v2026.12.23) ----
    await yes(); await q.round(); await q.round(); await q.stop(); put(notesOf(web2), { "next.md": "tablet's last\n" }); await synced(pocket); put(notesOf(web), { "next.md": "mine last\n" });
    { const k = JSON.parse(read(join(base, "third", "portal.json"))), c = { note: "next.md", here: "1".repeat(40), other: "2".repeat(40), base: "", keep: "other", as: "", time: "", from: { name: "Tablet", email: "", time: "" } }; Object.assign(k.results[web], { state: "choose", unsent: true, choose: ["next.md"], choices: [c], undo: c, open: { ...c, next: { keep: "here", as: "" } } }); put(join(base, "fourth"), { "portal.json": J(k) }); }
    const old = other("fourth"), s0 = (await old.get()).projects.find((x) => x.name === "website"); await old.round(); await synced(pocket); const s1 = old.state().projects.find((x) => x.name === "website"), kept = JSON.parse(read(join(base, "fourth", "portal.json"))).results[web];
    check("answers kept by the version that asked which one to keep are read: an open choice is waiting, the next round keeps both, and nothing of the choice stays", s0?.state === "waiting" && s0.text === "waiting to be sent" && s1?.state === "synced" && [web, web2].every((p) => read(join(notesOf(p), "next.md")) === "tablet's last\n" && read(join(notesOf(p), "next (from Desk) 4.md")) === "mine last\n") && ["choose", "choices", "undo", "open"].every((x) => !(x in kept)), `${J(s0)} ${J(s1)} ${J(kept)} ${files()}`); await old.stop();
    }
    await q.stop();
  }
  }
  // ---- how many git programs a round starts (each start is slow on Windows): a number, never a time ----
  if (PART === "starts") {
    /** what a round may start: per project where nothing changed, where one note changed here, where one is received; and once per round */
    const MOST = { same: 55, changed: 65, received: 62, round: 19 };
    let n = 0; const at = join(base, "Starts"), make = (i: number) => { const p = project(at, `p${i}`, `https://github.com/ann/p${i}.git`); put(notesOf(p), { "a.md": "a\n", "b.md": "b\n", "sub/c.md": "c\n" }); return { path: p, name: `p${i}` }; }, of = [make(1)];
    const far = project(join(base, "Far"), "p1", "https://github.com/ann/p1.git"), q = other("starts", undefined, true, undefined, of), away = other("away", undefined, true, undefined, [{ path: far, name: "p1" }]);
    /** the git programs APAD itself starts in a round: git writes one file per process, one started by git carries its starter's name in its own */
    const starts = async () => {
      const t = join(base, `starts-${++n}`); mkdirSync(t); process.env.GIT_TRACE2_EVENT = t; try { await q.round(); } finally { delete process.env.GIT_TRACE2_EVENT; }
      return readdirSync(t).map((f) => read(join(t, f)).split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((ev) => !ev[0].sid.includes("/")).sort((a, b) => (ev(a) < ev(b) ? -1 : 1)).map((e) => { const a: string[] = e.find((x) => x.event === "start")?.argv ?? []; return a.slice(1).filter((v, i, all) => !/^-[cC]$/.test(v) && !/^-[cC]$/.test(all[i - 1] ?? "") && !/^--(git-dir|work-tree)=/.test(v)).join(" ").replaceAll(base, "").slice(0, 60); });
    }, ev = (e: any[]) => e.find((x) => x.event === "start")?.time ?? "", fine = () => q.state().projects.length === of.length && q.state().projects.every((p) => p.state === "synced") && !q.state().trouble;
    const on = [await q.call("on", { on: true, name: "Desk" }), await away.call("on", { on: true, name: "Desk" })]; await q.round(); await away.round(); await q.round(); // the last: a round after nothing more arrives
    const one = await starts(), ok1 = fine(); of.push(make(2), make(3)); await q.round(); await q.round(); const three = await starts(), ok3 = fine() && branches().length === 3;
    put(notesOf(of[0].path), { "a.md": "changed here\n" }); const c = await starts(), okC = fine() && there("ann--p1", "a.md") === "changed here"; await q.round();
    put(notesOf(far), { "b.md": "changed there\n" }); await away.round(); const g = await starts(), okG = fine() && read(join(notesOf(of[0].path), "b.md")) === "changed there\n";
    const same = (three.length - one.length) / 2, round = one.length - same, changed = c.length - three.length + same, received = g.length - three.length + same, all = { same, changed, received, round };
    check(`a round starts at most ${MOST.same} git programs for a project in which nothing changed, ${MOST.changed} where a note changed, ${MOST.received} where one is received, and ${MOST.round} once (now ${same}, ${changed}, ${received} and ${round})`,
      on.every((r) => r.status === 200) && ok1 && ok3 && okC && okG && same > 5 && round > 5 && (Object.keys(MOST) as (keyof typeof MOST)[]).every((k) => all[k] <= MOST[k]), `${J([ok1, ok3, okC, okG, all])} ${J(one)}`);
    if (verbose) console.log(J({ one, three, changed: c, received: g }, null, 1));
  }
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  await close(); for (let i = 0; i < 20; i++) { try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(300); } }
}
const bad = results.filter((x) => !x).length;
console.log(`notes-portal-test ${PART}: ${results.length - bad}/${results.length} ok`);
process.exit(bad ? 1 : 0);
void readdirSync;
