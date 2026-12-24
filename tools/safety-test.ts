// bun tools/safety-test.ts [-v] — D138 one yes for what keeps the user's work safe (server/safety.ts; phase `safety`, both
// systems), headless, no network: the answers alone (all 16 mixes of answered and unanswered parts, what is said of a yes), then a
// real server against the stand-in GitHub and local bare repositories: a yes before there is a sign-in, a restart, the sign-in,
// everything off and on again, a reset of the settings, another account, a No and the yes after it, and a computer that sent
// copies of published pages before there was a switch. Waits end on events (D128). Invented names only.
import { checker } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { notesFixture, type Dev } from "./notes-fixture";
import { until } from "./wait";
import { quietNetSelf } from "../server/os";
import { PARTS, resultOf, Safety, type Part, type PartState, type Progress, type Sign } from "../server/safety";
await quietNetSelf();
process.env.APAD_TEST = "1";

const results: boolean[] = [], check = checker("safety", results), J = JSON.stringify;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-safety-")));
const { gh, GB, TOKEN, read, put, G, NB, there, device, project, notesOf, close } = notesFixture(base);
process.env.APAD_TEST_GITHUB_API = gh.url; process.env.APAD_TEST_GITHUB_BASE = GB; delete process.env.APAD_NO_FETCH;
const TOKEN2 = `${"gh" + "p_"}fake${randomBytes(16).toString("hex")}`; gh.setToken(TOKEN2, "bea");
const PB = join(import.meta.dir, "..", "agentic-pipeline-playbook"), FIX = join(import.meta.dir, "..", "server", "fixtures", "artifact-hook");

try {
  // ---- the answers alone ----
  let n = 0;
  const alone = (answered: Part[], sign: Sign = { state: "ok", login: "ann" }, broken: Part[] = []) => {
    const kept: Record<string, string> = Object.fromEntries(answered.map((p) => [p, "before"])), state = join(base, `alone-${++n}`); mkdirSync(state); let applied = 0;
    const parts = () => Object.fromEntries(PARTS.map((p) => [p, { on: kept[p] === "yes", answered: p in kept }])) as Record<Part, PartState>;
    const at: Progress = { backup: { settled: false, copied: 0, held: [], offline: false }, notes: { settled: false }, pages: { settled: true } };
    const make = () => new Safety({ state, parts, sign: () => sign, ready: async () => {}, set: (p, a) => { if (broken.includes(p)) throw new Error("no room"); kept[p] = a; }, apply: () => { applied++; }, progress: () => at });
    return { s: make(), make, kept, at, applied: () => applied, sign };
  };
  { const wrong: string[] = [];
    for (let m = 0; m < 16; m++) for (const answer of ["yes", "no"] as const) {
      const had = PARTS.filter((_, i) => m & (1 << i)), a = alone(had), ask = a.s.view().ask; if (J(ask) !== J(PARTS.filter((p) => !had.includes(p)))) wrong.push(`${m}: asks ${ask}`);
      if (!ask.length) continue; const r = await a.s.answer({ answer, parts: ask, account: "Ann" });
      if (r.status !== 200 || a.s.view().ask.length || PARTS.some((p) => a.kept[p] !== (had.includes(p) ? "before" : answer))) wrong.push(`${m} ${answer}: ${J(a.kept)}`); }
    check("all 16 mixes of answered and unanswered parts: only the unanswered are asked about, and Yes or No thanks changes those and no other", !wrong.length, wrong); }
  { const a = alone(["backup"]); a.kept.backup = "yes"; await a.s.answer({ answer: "no", parts: ["backup", "pages"] }); const stale = J(a.kept); await a.s.answer({ answer: "off", parts: ["backup"] });
    const bad = await Promise.all([{}, { answer: "yes" }, { answer: "yes", parts: [] }, { answer: "yes", parts: ["all"] }, { answer: "Yes", parts: ["gate"] }, { answer: "yes", parts: ["gate"], account: 1 }].map((b) => a.s.answer(b)));
    check("No thanks from a page that is behind does not switch off what another page switched on; the switch does; anything else is refused", stale === J({ backup: "yes", pages: "no" }) && a.kept.backup === "off" && bad.every((r) => r.status === 400) && !("gate" in a.kept), [stale, a.kept, bad]); }
  { const a = alone([]), r = await a.s.answer({ answer: "yes", parts: [...PARTS], account: "bea" }), r2 = await a.s.answer({ answer: "yes", parts: [...PARTS] }), none = J(a.kept), g = await a.s.answer({ answer: "yes", parts: ["gate"] });
    check("a yes that names another account than the one in use, or none: 409, nothing is written and the page learns the account; guardrails need none", r.status === 409 && r.body.account === "ann" && r2.status === 409 && none === "{}" && g.status === 200 && J(a.kept) === J({ gate: "yes" }), [r, r2, a.kept]); }
  { const a = alone([], undefined, ["backup"]), r = await a.s.answer({ answer: "yes", parts: [...PARTS], account: "ann" }), v = a.s.view();
    check("one answer that cannot be saved stops no other, is said, and stays open", r.status === 500 && J(r.body.failed) === J(["backup"]) && J(v.ask) === J(["backup"]) && a.kept.notes === "yes" && a.applied() === 1, [r.status, r.body.error, a.kept]); }
  { const on = (l: Part[], wants: Part[] = []) => Object.fromEntries(PARTS.map((p) => [p, { on: l.includes(p), answered: true, wants: wants.includes(p) }])) as Record<Part, PartState>, all = [...PARTS], held = [{ name: "novel", path: "/p" }];
    const at = (o: any = {}): Progress => ({ backup: { settled: true, copied: 3, held: [], offline: false, ...o.backup }, notes: { settled: true, ...o.notes }, pages: { settled: true, ...o.pages } }), k = (...a: Parameters<typeof resultOf>) => resultOf(...a)?.kind ?? null;
    const got = [k(all, on(["gate", "backup", "pages"], ["notes"]), "none", at()), k(all, on(all), "waits", at()), k(all, on(all), "ok", at({ notes: { problem: "x", offline: true } })), k(all, on(all), "ok", at({ backup: { settled: false } })), k(all, on(all), "ok", at({ backup: { held }, notes: { problem: "x" } })), k(all, on(all), "ok", at({ notes: { settled: false, problem: "x" } })), k(all, on(all), "ok", at({ pages: { settled: false, problem: "x" } })), k(all, on(all), "ok", at({ pages: { settled: false } })), k(all, on(all), "ok", at()), k(["gate"], on(["gate"]), "none", at()), k(all, on([]), "ok", at())];
    check("what is said of a yes is the first that is so: no sign-in, another account, offline, at work, a project that waits, notes, pages, all well; guardrails alone need no sign-in; nothing on, nothing said", J(got) === J(["signin", "account", "offline", "working", "held", "notes", "pages", "working", "done", "done", null]) && J(resultOf(all, on(["gate", "backup"]), "ok", at())) === J({ kind: "done", copied: 3, on: ["gate", "backup"] }), got); }
  { const a = alone([], { state: "none", login: "" }); await a.s.answer({ answer: "yes", parts: [...PARTS], account: "" }); const first = a.s.view().result?.kind; await a.s.answer({ answer: "seen" }); const later = a.s.view().result, again = a.make(); const back = again.view().result?.kind;
    Object.assign(a.sign, { state: "ok", login: "ann" }); a.at.backup.settled = a.at.notes.settled = true; const done = again.view().result?.kind; await again.answer({ answer: "seen" });
    check("\"Later\" at the missing sign-in holds until the next start; once all is on that is said once, also over a restart", first === "signin" && later === null && back === "signin" && done === "done" && again.view().result === null && a.make().view().result === null, [first, later, back, done]); }

  // ---- a real server: the yes comes before the sign-in ----
  const env = { APAD_TEST_BACKUP_MS: "150", APAD_TEST_GATE_MS: "150", APAD_TEST_NOTES_TICK_MS: "300", APAD_PLAYBOOK_DIR: PB, APAD_ARTIFACT_POLL_MS: "100", APAD_CONFIG_POLL_MS: "200" };
  const api = async (d: Dev, path: string, body?: unknown) => { const r = await fetch(`${d.s.base}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${d.s.token}`, origin: d.s.base, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) }); return { status: r.status, j: await r.json() as any }; };
  const safe = async (d: Dev) => (await api(d, "/api/info")).j.safety, say = (d: Dev, answer: string, parts: readonly Part[], account = "") => api(d, "/api/safety", { answer, parts, account });
  const settings = (d: Dev) => ["project_gate", "project_backup", "artifact_copies"].map((k) => new RegExp(`^- ${k}: ?(\\w*)$`, "m").exec(read(d.cfg))?.[1] ?? "").join();
  let pub = 0; /** Claude publishes a page in a session: the hook's hand-off; the answer to the session */
  const publish = async (d: Dev, text: string) => { const f = JSON.parse(readFileSync(join(FIX, "publish_version-create.json"), "utf8")); f.tool_input.content = `<p>${text}</p>`; const at = join(d.state, "usage", "s.artifacts"), id = `${Date.now()}-${++pub}`; mkdirSync(at, { recursive: true }); writeFileSync(join(at, `${id}.req.json`), J(f)); await until(() => existsSync(join(at, `${id}.ans.json`)), 20_000); return JSON.parse(read(join(at, `${id}.ans.json`)) || "{}").text ?? ""; };
  const page = (owner = "ann") => !existsSync(join(GB, owner, "apad-private-notes.git")) ? "" : G(join(GB, owner, "apad-private-notes.git"), "show", "artifacts:artifacts/apad-shape-test-a--00000000/index.html").out, copyOf = (name: string) => G(join(GB, "ann", `${name}.git`), "rev-parse", "--verify", "--quiet", "refs/heads/main").out, head = (p: string) => G(p, "rev-parse", "HEAD").out;
  const desk = device("Desk"), novel = project(desk.root, "novel", null); put(notesOf(novel), { "next.md": "first\n" }); writeFileSync(desk.cfg, read(desk.cfg).replace(TOKEN, ""));
  await desk.start(env); const n0 = gh.seen.length, v0 = await safe(desk), said0 = await publish(desk, "one"), k0 = settings(desk), w0 = await say(desk, "yes", PARTS, "bea");
  check("nothing answered, no sign-in: all four are asked about, a published page stays here, a yes for an account that is not in use writes nothing, and GitHub is asked nothing", J(v0.ask) === J(PARTS) && v0.sign === "none" && v0.login === "" && /on this computer only/.test(said0) && w0.status === 409 && settings(desk) === k0 && k0 === ",," && !existsSync(join(desk.store, "portal.json")) && gh.seen.length === n0, [v0, said0, w0.status, k0, gh.seen.length - n0]);
  const y = await say(desk, "yes", PARTS), gated = await until(async () => (await api(desk, `/api/gate?path=${encodeURIComponent(novel)}`)).j.gate?.state === "on", 30_000), v1 = await safe(desk);
  check("the yes without a sign-in is kept for all four: guardrails are on at once, the rest waits, nothing is asked any more, and the page says what is missing", y.status === 200 && gated && !v1.ask.length && v1.result?.kind === "signin" && v1.parts.notes.wants && !v1.parts.notes.on && settings(desk) === "yes,yes,yes" && gh.seen.length === n0, [y, gated, v1, settings(desk)]);
  await desk.stop(); await desk.start(env); await api(desk, "/api/secrets", { key: "github_token", value: TOKEN });
  const all = await until(async () => (await safe(desk)).result?.kind === "done" && there("ann--novel", "next.md") === "first", 60_000), v2 = await safe(desk), port = JSON.parse(read(join(desk.store, "portal.json")));
  check("after a restart and the sign-in everything goes on by itself: the private copy, then the notes of that same project, the page made before; one repository each, both private", all && J(v2.result) === J({ kind: "done", copied: 1, on: [...PARTS] }) && copyOf("novel") === head(novel) && page() === "<p>one</p>" && gh.bodies.length === 2 && gh.bodies.every((b: any) => b.private === true) && port.on && !port.want && port.name === "Desk" && v2.login === "ann", [v2, copyOf("novel"), page(), gh.bodies.map((b: any) => b.name), port]);
  await api(desk, "/api/safety", { answer: "seen" }); check("the end is told once", (await safe(desk)).result === null, "");

  // ---- off, and on again ----
  const off = await say(desk, "off", PARTS), v3 = await safe(desk); await until(async () => !(await api(desk, "/api/notes")).j.running); const at0 = [copyOf("novel"), page(), G(NB, "rev-parse", "p/ann--novel").out], w = () => gh.seen.filter((x) => x.method && x.method !== "GET").length, writes = w();
  put(notesOf(novel), { "next.md": "second\n" }); G(novel, "commit", "-q", "--allow-empty", "-m", "while off"); const said1 = await publish(desk, "two"); await desk.stop(); await desk.start(env); await Bun.sleep(700); // a time in which the rounds of a server that is on have long begun
  const v4 = await safe(desk);
  check("off: it counts at once and as an answer, also after a restart; nothing more goes, and nothing is asked", off.status === 200 && PARTS.every((p) => !v3.parts[p].on) && !v4.ask.length && !v4.result && settings(desk) === "no,no,no" && /on this computer only/.test(said1) && w() === writes && J([copyOf("novel"), page(), G(NB, "rev-parse", "p/ann--novel").out]) === J(at0), [off.status, v3.parts, v4, settings(desk)]);
  const more = (await api(desk, "/api/safety")).j.more, on = await say(desk, "yes", PARTS, "ann"), again = await until(async () => (await safe(desk)).result?.kind === "done" && there("ann--novel", "next.md") === "second" && copyOf("novel") === head(novel) && page() === "<p>two</p>", 60_000);
  check("on again ends as the first yes: what was made meanwhile goes, to the same repositories", on.status === 200 && more.backup.earlier && more.notes.earlier && more.pages.earlier && again && gh.bodies.length === 2, [on, more, await safe(desk), there("ann--novel", "next.md"), page()]);

  // ---- a project the user stopped, a reset, another account ----
  await api(desk, "/api/safety", { answer: "seen" }); await api(desk, "/api/backup", { path: novel, do: "stop" }); await desk.call("project", { project: novel, sync: false }); await say(desk, "off", ["backup", "pages", "notes"]); const stopped = (await api(desk, "/api/safety")).j.more;
  await say(desk, "yes", ["backup", "notes"], "ann"); await until(async () => (await safe(desk)).result?.kind === "done", 60_000); const row = (await desk.call("")).j.projects.find((x: any) => x.name === "novel"), line = (await api(desk, `/api/backup?path=${encodeURIComponent(novel)}`)).j.copy;
  check("a project the user stopped is named before a later yes, and stays stopped after it", J([stopped.backup.stopped, stopped.notes.stopped].map((l) => l.map((x: any) => x.name))) === J([["novel"], ["novel"]]) && row?.state === "out" && line?.state === "stopped", [stopped, row, line]);
  await say(desk, "off", ["backup"]); const reset = await api(desk, "/api/settings/reset", { confirm: true }), kept = settings(desk);
  check("\"Reset settings\" keeps the answers", reset.status === 200 && kept === "yes,no,no" && JSON.parse(read(join(desk.store, "portal.json"))).on === true, [reset, kept]);
  await say(desk, "off", ["notes"]); await api(desk, "/api/secrets", { key: "github_token", value: TOKEN2 }); await until(async () => (await safe(desk)).login !== "ann"); const c = await say(desk, "yes", ["pages", "notes"], "ann"), same = settings(desk) === kept && !gh.repos.has("bea/apad-private-notes") && !JSON.parse(read(join(desk.store, "portal.json"))).want;
  gh.setLogin("bea"); const c2 = await say(desk, "yes", ["pages"], c.j.account), said2 = await publish(desk, "three"), there2 = page("bea") === "<p>three</p>" && page() === "<p>two</p>" && /bea\/apad-private-notes/.test(said2);
  check("the sign-in became another account's: the yes that names the first one is refused and writes nothing; the yes that names the new one goes there", c.status === 409 && c.j.account === "bea" && same && c2.status === 200 && there2, [c, same, c2, said2, page("bea"), page()]); gh.setLogin("ann");
  await desk.stop();

  // ---- No thanks, and the yes after it ----
  const pocket = device("Pocket"), poems = project(pocket.root, "poems", null); await pocket.start(env); await until(async () => (await safe(pocket)).login === "ann"); const b0 = gh.bodies.length, no = await say(pocket, "no", PARTS), s0 = settings(pocket); await pocket.stop(); await pocket.start(env); const v5 = await safe(pocket), l5 = (await api(pocket, `/api/backup?path=${encodeURIComponent(poems)}`)).j.copy;
  check("No thanks: a lasting No for each part, nothing asks again after a restart, and the project's line says that it is only here", no.status === 200 && s0 === "new,no,no" && !v5.ask.length && !v5.result && v5.parts.gate.some && PARTS.every((p) => !v5.parts[p].on) && l5?.state === "off" && !l5.at && gh.bodies.length === b0, [no.status, s0, v5, l5]);
  await say(pocket, "yes", ["backup"], "ann"); const late = await until(async () => copyOf("poems") === head(poems) && (await safe(pocket)).result?.kind === "done", 60_000), v6 = await safe(pocket);
  check("a later yes to one part does the same as the first, and leaves the others off", late && J(v6.result) === J({ kind: "done", copied: 1, on: ["backup"] }) && !v6.parts.notes.on && !v6.parts.pages.on && settings(pocket) === "new,yes,no", [v6, settings(pocket)]);

  // ---- published pages were sent before there was a switch ----
  await say(pocket, "yes", ["pages"], "ann"); await publish(pocket, "three"); await until(() => page() === "<p>three</p>", 60_000); await pocket.stop(); writeFileSync(pocket.cfg, read(pocket.cfg).replace(/^- artifact_copies:.*\n/m, "")); await pocket.start(env); const v7 = await safe(pocket), went = await publish(pocket, "four");
  check("a computer that already sends its published pages and was never asked goes on, and is not asked", v7.parts.pages.on && !v7.ask.includes("pages") && /private GitHub repository ann\/apad-private-notes/.test(went) && page() === "<p>four</p>", [v7, went]);
  await pocket.stop(); writeFileSync(pocket.cfg, `${read(pocket.cfg)}\n## Portal\n- bind: nowhere\n`); const m0 = gh.seen.length; await pocket.start(env, ["--safe"]); const mode = (await api(pocket, "/api/info")).j, r8 = await say(pocket, "yes", ["pages"]), t8 = await publish(pocket, "five");
  check("safe mode, where the answers cannot be read: nothing is asked, nothing is sent, and an answer is refused with the reason", mode.safe === true && mode.safety === null && r8.status === 409 && /safe mode/.test(r8.j.error) && /on this computer only/.test(t8) && page() === "<p>four</p>" && gh.seen.length === m0, [mode.safe, r8, t8, gh.seen.length - m0]);
} catch (e) { check("ran to the end", false, String((e as Error).stack ?? e)); }
finally { await close(); rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
const bad = results.filter((x) => !x).length;
console.log(`safety: ${bad ? "FAIL" : "OK"} — ${results.length - bad}/${results.length}`);
process.exit(bad ? 1 : 0);
