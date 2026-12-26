// bun tools/project-look-test.ts [-v] — D140 what the list of projects says beside git (server/projectlook.ts), both systems, headless,
// ~5 s: the colours and their file, the conversations of each project counted in the background, a list that waits for nothing,
// and a real server: a restart, another computer, a turn's end, the sessions' names. One line per check; selftest phase `project-look` reads them.
import "./help";
import { checker, NO_AGENTS } from "./suite";
import { renameOver } from "../server/atomic";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { quietNetSelf, WIN } from "../server/os";
import { Colours, HUES, ProjectLooks } from "../server/projectlook";
import { Projects, titleIn, transcriptDirName, transcriptPath } from "../server/projects";
import { key } from "../server/paths";
import { startTestServer } from "./test-server";
import { until } from "./wait";
await quietNetSelf(); // D109

const results: boolean[] = [], check = checker("project-look", results), J = JSON.stringify;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-project-look-test-"))), names = (n: number, p = "p") => Array.from({ length: n }, (_, i) => `${p}${i}`);
let srv: Awaited<ReturnType<typeof startTestServer>> | null = null;
const api = async (path: string, method = "GET", body?: unknown) => (await fetch(`${srv!.base}${path}`, { method, headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) })).json() as Promise<any>;
const stop = async () => { const s = srv; if (!s) return; try { for (const x of (await api("/api/sessions")).sessions) await api(`/api/sessions/${x.id}/kill`, "POST"); await api("/api/stop", "POST", {}); } catch {} srv = null; if (!await until(() => s.proc.exitCode !== null || s.proc.signalCode !== null, 10_000)) s.proc.kill("SIGKILL"); await s.proc.exited; };
/** One part's error ends that part alone. */
const part = async (name: string, f: () => Promise<void> | void) => { try { await f(); } catch (e) { check(`${name}: ran to the end`, false, String((e as Error).stack ?? e)); } };
const uuid = () => crypto.randomUUID(), talk = (home: string, at: string, cwd: string | null, more = "", id: string = uuid(), when = 0) => { const f = transcriptPath({ configDir: home } as any, at, id); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, `${J({ type: "mode" })}\n${more}${cwd === null ? "" : `${J({ type: "user", cwd, message: { role: "user", content: "x" } })}\n`}`); if (when) utimesSync(f, when, when); return { id, f }; };

try {
  await part("colours", () => {
    const f = join(base, "c1.json"), read = () => JSON.parse(readFileSync(f, "utf8")).projects as [string, number, number][], c = new Colours(f), one: number[] = []; for (let i = 0; i < 10; i++) one.push(c.of(names(i + 1)).at(-1)!);
    const far = one.slice(1).map((x, i) => { const d = Math.abs(HUES[x] - HUES[one[i]]); return Math.min(d, 360 - d); }), more = c.of(names(20)), uses = HUES.map((_, i) => more.filter((x) => x === i).length);
    check("ten projects get ten colours, however they come, none near amber, olive or brown; ten more use each of them once more", new Set(one).size === 10 && new Set(new Colours(join(base, "c2.json")).of(names(10))).size === 10 && HUES.length === 10 && HUES.every((h) => h >= 150 && h < 360) && uses.every((n) => n === 2) && far[0] > 150, [one, HUES, far, uses]);
    // the colours in the sources themselves, also of the pages no browser check opens: the launcher's page, the expired view, the icon (tools/contrast.ts GROUNDS measures the drawn ones)
    const muddy = (t: string) => [...t.matchAll(/(?:#|%23)([0-9a-f]{6}|[0-9a-f]{3})\b/gi)].map((m) => m[1].toLowerCase()).filter((h) => { const [r, g, b] = (h.length === 3 ? [...h].map((x) => x + x) : h.match(/../g)!).map((x) => parseInt(x, 16)), x = Math.max(r, g, b), n = Math.min(r, g, b), d = x - n; if (d < 3 || (x + n) / 510 >= 0.35) return false; const u = 60 * (x === r ? ((g - b) / d + 6) % 6 : x === g ? (b - r) / d + 2 : (r - g) / d + 4); return u >= 15 && u <= 130; });
    const TEXT = ["0a0f05", "241803"], left = ["web/app.css", "web/app.js", "web/orbit.js", "web/panel.js", "web/index.html", "web/apad.svg", "server/main.ts", "server/os.ts", "tools/open.sh"].flatMap((x) => muddy(readFileSync(join(import.meta.dir, "..", x), "utf8")).filter((h) => !TEXT.includes(h)).map((h) => `${x}: #${h}`)); // TEXT: the letters on lime and on amber, no ground
    check("no brown, olive or muddy dark colour in the page's files, the pages the server writes and the launcher's; a planted brown and olive are found, a blue and the lime are not", !left.length && J(muddy("#3b2b10 #0a0c09 #182234 #a3e635")) === J(["3b2b10", "0a0c09"]), left);
    const again = new Colours(f), same = again.of(names(20).reverse()).reverse(), upper = again.of(["P3", "Caf\u00e9"]), nfd = again.of(["p3", "cafe\u0301"]);
    check("kept in their file, whatever the order, the capitals or the way an accent is written; a renamed project gets one of its own", J(same) === J(more) && J(upper) === J(nfd) && upper[0] === more[3] && read().length === 21, [same, more, upper, nfd]);
    rmSync(f); again.of(names(5)); const quiet = !existsSync(f); again.of(["p1", "new"]); check("the file is written only when a project is new; one that is not listed keeps its entry", quiet && read().length === 22 && J(new Colours(f).of(names(20))) === J(more), [quiet, read().length]);
    const lone = new Colours(join(base, "c3.json")); lone.of(names(10)); const gone = lone.of(["p0", "p1", "x1", "x2", "x3", "x4", "x5", "x6", "x7", "x8"]); const f4 = join(base, "c4.json"); writeFileSync(f4, J({ version: 1, projects: [...names(8, "x").map((n, i) => [n, i + 2, 1]), ...names(9, "y").map((n, i) => [n, 9 - i, 1]), ["z", 0, 1], ["zz", 0, 1]] })); const rare = new Colours(f4).of(["fresh"])[0];
    check("projects that are gone take no colour from those listed now; between two that none of these has, the one fewer had before", new Set(gone).size === 10 && rare === 1, [gone, rare]);
    const broken: Record<string, string> = { half: '{"version":1,"projects":[["a"', list: "[]", none: "null", odd: J({ projects: [["a", 99, 1], ["b", -1, 1], ["c", 1.5, 1], [5, 1, 1], null, "x", ["ok", 7, "x"]] }), empty: "" }, got = Object.entries(broken).map(([n, t]) => { const at = join(base, `b-${n}.json`); writeFileSync(at, t); const x = new Colours(at).of(["ok", ...names(9)]); return new Set(x).size === 10 && x.every((v) => Number.isInteger(v) && v >= 0 && v < 10) && (n !== "odd" || x[0] === 7) && JSON.parse(readFileSync(at, "utf8")).projects.length === 10; });
    const nowhere = new Colours(join(base, "no", "such", "folder.json")).of(names(3)); check("a broken file is begun again, what is right in it stays; a folder that cannot be written costs no answer", got.every(Boolean) && new Set(nowhere).size === 3, [got, nowhere]);
    const f5 = join(base, "c5.json"); writeFileSync(f5, J({ version: 1, projects: names(500).map((n, i) => [n, i % 10, i === 7 ? 1 : 1000 + i]) })); const full = new Colours(f5); full.of(["fresh"]); const kept = new Map((JSON.parse(readFileSync(f5, "utf8")).projects as [string, number][]).map((x) => [x[0], x[1]])), many = new Colours(join(base, "c6.json")), all = many.of(names(600)); rmSync(join(base, "c6.json")); const twice = many.of(names(600));
    check("500 are kept, the one not seen for longest goes; more than that listed at once all keep theirs", kept.size === 500 && !kept.has("p7") && kept.has("p0") && kept.has("fresh") && J(all) === J(twice) && !existsSync(join(base, "c6.json")), [kept.size, kept.has("p7")]);
  });
  await part("looks", async () => {
    const home = join(base, "home1"), root = join(base, "r1"), a = join(root, "a b"), b = join(root, "a-b"), never = join(root, "never"), young = join(root, "young"); for (const d of [a, b, never, young]) mkdirSync(d, { recursive: true });
    const old = talk(home, a, a, "", uuid(), 1_700_000_000), newest = talk(home, a, `${a}${sep}` /* the same folder, spelled otherwise, as Windows does */, `${J({ type: "x", pad: "y".repeat(20_000) })}\n`, uuid(), 1_700_000_500), deep = talk(home, a, a, `${J({ type: "x", pad: "y".repeat(80_000) })}\n`, uuid(), 1_700_009_000), theirs = talk(home, b, b, "", uuid(), 1_700_001_000), y = talk(home, young, null);
    const dir = join(home, "projects", transcriptDirName(a)); writeFileSync(join(dir, "notes.jsonl"), J({ cwd: a })); mkdirSync(join(dir, `${uuid()}.jsonl`)); if (!WIN) symlinkSync(old.f, join(dir, `${uuid()}.jsonl`));
    // the last uses as sessions.used() gives them: by key(), here from a second spelling of each folder, so that plain text misses on every system
    let told = 0; const looks = new ProjectLooks(() => home), seen = (p: string) => { const k = looks.of(p); return k && `${k.ids.size} ${k.last}`; }; looks.onChange = () => { told++; }; let ready = (p: string) => until(() => looks.of(p) !== null);
    const P = new Projects({ roots: [root] } as any, { colours: new Colours(join(base, "l.json")), looks, used: () => new Map([[never, 5000], [a, 6000]].map(([p, at]) => [key(`${p}/`), at as number])) }), row = (n: string) => { const x = P.list().projects.find((q) => q.name === n)!; return `${x.last} ${x.conversations}`; };
    const first = row("a b"); looks.all([a, b, never, young]); await Promise.all([a, b, never, young].map(ready)); await until(() => told > 0); /* the word that something changed comes after the counts */ const now = [row("a b"), row("a-b"), row("never"), row("young")];
    check("a list answers before anything was counted, and soon says how many conversations each project has and when it was used last; one of another project in a folder of the same name, a link, a folder and a file of another name count for nothing", first === "6000 null" && now[0] === "1700000500000 2" && now[1] === "1700001000000 1" && now[2] === "5000 0" && now[3] === "null 0" && told > 0, [first, now, told]);
    const reads = looks.reads, id = talk(home, a, a, "", uuid(), 1_700_002_000).id; for (let i = 0; i < 50; i++) P.list(); await Bun.sleep(50); const still = row("a b"), none = looks.reads === reads && still === now[0]; // the new one is not looked for by a list
    looks.soon(a); const came = await until(() => seen(a) === "3 1700002000000"), once = looks.reads - reads; check("50 lists read no conversation; a look reads only the new one, once", none && came && once === 1, [none, still, seen(a), once]);
    appendFileSync(y.f, `${J({ cwd: young })}\n`); looks.soon(young); const begun = await until(() => looks.of(young)?.ids.size === 1); rmSync(newest.f); const had = looks.has(a, newest.id), has = [looks.has(a, old.id), looks.has(a, theirs.id), looks.has(b, theirs.id), looks.has(a, deep.id), looks.has(a, id), looks.has(a, "../x")]; looks.soon(a); const less = await until(() => looks.of(a)?.ids.size === 2);
    check("a conversation that only later says where it is, is counted then; one that was deleted is not there any more, at once", begun && !had && J(has) === J([true, false, true, false, true, false]) && less, [begun, had, has, seen(a)]);
    const t0 = told; for (const p of [a, b]) looks.soon(p); looks.soon(a); await until(() => !(looks as any).running.size && !(looks as any).waiting.size); const silent = told === t0; looks.all([b]); check("a look that finds nothing new tells nobody; what is no longer listed is forgotten", silent && !(looks as any).known.has(a), [told, t0]);
  });
  await part("names", () => {
    const l = (...x: object[]) => x.map((v) => J(v)).join("\n"), t = [l({ lastPrompt: "p" }), l({ aiTitle: "ai" }, { lastPrompt: "p" }), l({ customTitle: "mine" }, { aiTitle: "ai" }), "", '{"lastPrompt":'].map((x) => { const r = titleIn(x); return r ? `${r.text}${r.prompt ? " (prompt)" : ""}` : "-"; });
    check("a conversation's name: the one given to it, else Claude's own, else the last prompt", t.join() === "p (prompt),ai,mine,-,-", t);
  });
  await part("server", async () => {
    const home = join(base, "home2"), root = join(base, "projects"), state = join(base, "state"), cfg = join(base, "c.md"), prog = join(base, "prog.ts"), KEY = `ghp_${"a1B2".repeat(9)}`; for (const n of names(10, "web-")) mkdirSync(join(root, n), { recursive: true });
    writeFileSync(prog, `${NO_AGENTS}setInterval(() => {}, 1000);\n`); const config = (r: string) => writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${r}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${home}\n`); config(root);
    const start = async () => { srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST: "1", APAD_TEST_TURNS: "on", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } }); };
    const list = async () => (await api("/api/projects")).projects as any[], colours = async () => J((await list()).map((p) => [p.name, p.colour])), p0 = join(root, "web-0"); talk(home, p0, p0, "", uuid(), 1_700_000_000);
    await start(); const before = await colours(), counted = await until(async () => (await list())[0].conversations === 1), row = (await list())[0], other = (await list())[1];
    check("the server's list: ten projects, ten colours, the conversations and the last use of each, none for one that was never used", new Set(JSON.parse(before).map((x: any) => x[1])).size === 10 && counted && row.last === 1_700_000_000_000 && other.last === null && other.conversations === 0, [before, row, other]);
    // a session: its name comes with the end of a turn, never with a key in it; one the user gave stands before it
    const s = (await api("/api/sessions", "POST", { path: p0 })).session, me = async () => (await api("/api/sessions")).sessions.find((x: any) => x.id === s.id), used = (await list())[0].last, done = () => writeFileSync(join(state, "usage", `${s.id}.done`), `${Date.now()}\n`);
    const f = talk(home, p0, p0, `${J({ lastPrompt: `Use\n${KEY} for <b>it</b>` })}\n`, s.claudeSessionId).f; done(); const named = await until(async () => (await me()).title !== null), t1 = (await me()).title, two = await until(async () => (await list())[0].conversations === 2), past = (await api(`/api/conversations?path=${encodeURIComponent(p0)}`)).conversations.map((c: any) => c.title);
    appendFileSync(f, `${J({ aiTitle: "Mend the gate" })}\n`); done(); await until(async () => (await me()).title === "Mend the gate"); const t2 = (await me()).title; appendFileSync(f, `${J({ x: "y".repeat(300_000) })}\n${J({ lastPrompt: "go on" })}\n${J({ customTitle: 7 })}\n`); talk(home, p0, p0); done(); await until(async () => (await list())[0].conversations === 3); const t3 = (await me()).title;
    { // a key that stands where a name is cut: hidden first, in a session's name and in the list of past conversations alike
      const p2 = join(root, "web-2"), long = `${"word ".repeat(20)}${KEY} and more`, c = (await api("/api/sessions", "POST", { path: p2 })).session, its = async () => (await api("/api/sessions")).sessions.find((x: any) => x.id === c.id).title;
      talk(home, p2, p2, `${J({ lastPrompt: long })}\n`, c.claudeSessionId); writeFileSync(join(state, "usage", `${c.id}.done`), `${Date.now()}\n`); await until(async () => (await its()) !== null);
      const live = await its(), old = (await api(`/api/conversations?path=${encodeURIComponent(p2)}`)).conversations[0].title; await api(`/api/sessions/${c.id}`, "DELETE");
      check("a key is hidden before a name is cut, in a session's name and in the earlier sessions alike: no half of it shows", [live, old].every((t) => typeof t === "string" && t.startsWith("word word") && t.length <= 120 && !t.includes("ghp_")) && live === old, [live, old]); }
    await api(`/api/sessions/${s.id}`, "PATCH", { label: "Mine" }); const t4 = (await me()).title; await api(`/api/sessions/${s.id}`, "PATCH", { label: "" }); const t5 = (await me()).title;
    check("a session is called as its conversation once a turn has ended, on one line and with a key hidden; its real name stays when a long answer pushes it out of sight; the user's own stands before it, and without that the other is back", s.title === null && named && !t1.includes("ghp_") && /^Use … for <b>it<\/b>$/.test(t1) && t2 === "Mend the gate" && t3 === t2 && t4 === "Mine" && t5 === t2, [s.title, t1, t2, t3, t4, t5]);
    check("a key in a conversation's name is hidden in the list of the project's conversations too", past.some((t: string) => /^Use … for <b>it<\/b>$/.test(t)) && !J(past).includes(KEY), past);
    check("a session started in a project is its last use, and its conversation is counted at the turn's end", used >= Date.parse(s.startedAt) && two, [used, s.startedAt]);
    await stop(); const moved = join(base, "elsewhere"); renameOver(root, moved); config(moved);
    // other colours than a new start would give, so that only the file can have them
    const keep = join(state, "projects.json"), j = JSON.parse(readFileSync(keep, "utf8")); writeFileSync(keep, J({ ...j, projects: j.projects.map((x: any) => [x[0], 9 - x[1], x[2]]) })); const mine = J(JSON.parse(before).map((x: any) => [x[0], 9 - x[1]]));
    await start(); const after = await colours(), title = await until(async () => (await me())?.title === "go on" || (await me())?.title === "Mend the gate");
    check("after a restart, with the projects at another path, each has its colour still, and an ended session its name", after === mine && title, [mine, after, await me()]);
    await stop(); const mark = join(state, "install.json"); writeFileSync(mark, J({ ...JSON.parse(readFileSync(mark, "utf8")), machine: "another computer" })); await start(); const there = await colours(), archived = readdirSync(state).some((n) => n.startsWith("foreign-")), none = (await api("/api/sessions")).sessions.length;
    check("on another computer that uses this folder the projects keep their colours, while the sessions of the first are put away", there === mine && archived && none === 0, [there, archived, none]);
    await stop(); writeFileSync(join(state, "projects.json"), '{"projects":[["web-0"'); await start(); const anew = JSON.parse(await colours()); check("with a broken file the server starts, and gives ten colours anew", new Set(anew.map((x: any) => x[1])).size === 10, anew);
  });
} finally { await stop(); rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
const bad = results.filter((x) => !x).length;
console.log(bad ? `FAILED ${bad} of ${results.length}` : `PASS ${results.length}`); process.exit(bad ? 1 : 0);
