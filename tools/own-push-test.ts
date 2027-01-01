// bun tools/own-push-test.ts [-v] — D96 (g) work that this computer sent itself (server/gitcheck.ts), both systems, headless, ~10 s: real
// git in temporary repositories, a local one as the server: who made what a folder is behind of, what is said of it and what comes in by
// itself; then a real server with a session in the project. One line per check; selftest phase `own-push` reads them.
import "./help";
import { checker, NO_AGENTS, testGit } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quietNetSelf } from "../server/os";
import { GitChecker, type GitState } from "../server/gitcheck";
import { startTestServer } from "./test-server";
import { until } from "./wait";
await quietNetSelf(); // D109

const results: boolean[] = [], check = checker("own-push", results), J = JSON.stringify;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-own-push-test-")));
const G = (d: string, ...a: string[]) => testGit(["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", "-c", "protocol.file.allow=always", ...a]).out;
const gc = new GitChecker(() => "", "git", 120_000); // the stand-in server always answers: a hang guard
const ELSE = "made on another device or by somebody else", UNKNOWN = "It is not in this folder yet.";
const calm = (s: GitState) => s.short === "" && !s.problem && !s.fix && !s.canUpdate && !s.movedElsewhere && s.text.startsWith("Newer work that was sent from this computer ");
const brief = (s: GitState) => ({ state: s.state, from: s.from, behind: s.behind, dirty: s.dirty, canUpdate: s.canUpdate, short: s.short, fix: s.fix, problem: s.problem, moved: s.movedElsewhere, text: s.text });

let n = 0;
/** A server, the user's folder `a`, a second working folder `w` of it, another device's clone `far`. */
function world(o: { remote?: string; sub?: boolean } = {}) {
  const d = join(base, `w${n++}`), up = join(d, "up.git"), a = join(d, "a"), w = join(d, "second"), far = join(d, "far"), R = o.remote ?? "origin"; mkdirSync(d);
  G(d, "init", "-q", "--bare", "-b", "main", up); G(d, "clone", "-q", up, far); writeFileSync(join(far, "f.txt"), "0\n"); G(far, "add", "-A"); G(far, "commit", "-qm", "zero"); G(far, "push", "-q", "origin", "HEAD:main");
  G(d, "clone", "-q", "-o", R, up, a); G(a, "config", "core.autocrlf", "false"); G(a, "worktree", "add", "-q", "-b", "topic", w);
  const save = (at: string, file: string) => { writeFileSync(join(at, file), `${file}\n`); G(at, "add", "-A"); G(at, "commit", "-qm", file); };
  return { d, a, w, far, R, has: (f: string) => existsSync(join(a, f)), head: () => G(a, "rev-parse", "HEAD"),
    /** a session's work in the second folder, on top of the newest it knows */
    mine: (f: string) => { G(w, "reset", "-q", "--hard", `${R}/main`); save(w, f); G(w, "push", "-q", R, "HEAD:main"); },
    theirs: (f: string) => { G(far, "pull", "-q", "--ff-only"); save(far, f); G(far, "push", "-q", "origin", "HEAD:main"); }, fetch: () => G(a, "fetch", "-q", R) };
}
const look = async (w: { a: string }, fetch = true) => { const s = await gc.check(w.a, { fetch, anew: true }), was = structuredClone(s); return { was, now: await gc.follow(s) }; };
/** One part's error ends that part alone. */
const part = async (name: string, f: () => Promise<void>) => { try { await f(); } catch (e) { check(`${name}: ran to the end`, false, String((e as Error).stack ?? e)); } };
let srv: Awaited<ReturnType<typeof startTestServer>> | null = null, ws: WebSocket | null = null;
const api = async (path: string, method = "GET", body?: unknown) => (await fetch(`${srv!.base}${path}`, { method, headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) })).json() as Promise<any>;

try {
  await part("clean", async () => {
    const w = world(); w.mine("one.txt"); w.mine("two.txt"); const { was, now } = await look(w);
    check("work sent from a second folder of the project: known as this computer's, calm, and it comes into the clean folder by itself", was.state === "behind" && was.behind === 2 && was.from === "here" && calm(was) && now.state === "up-to-date" && w.has("two.txt") && G(w.a, "symbolic-ref", "--short", "HEAD") === "main", [brief(was), brief(now)]);
  });
  await part("dirty", async () => {
    const w = world(); w.mine("one.txt"); writeFileSync(join(w.a, "f.txt"), "mine\n"); const h = w.head(), { was, now } = await look(w), kept = readFileSync(join(w.a, "f.txt"), "utf8") === "mine\n" && w.head() === h;
    const asked = await gc.fastForward(w.a); G(w.a, "checkout", "-q", "--", "f.txt"); const then = (await look(w, false)).now;
    check("the same with changes here that are not saved: nothing is touched, one calm line says when it comes; once they are gone it comes", calm(was) && calm(now) && /comes into this folder once the changes here are saved\./.test(now.text) && kept && /never risks them/.test(asked ?? "") && then.state === "up-to-date" && w.has("one.txt"), [brief(now), kept, asked, brief(then)]);
  });
  await part("in the way", async () => {
    const w = world(); w.mine("one.txt"); writeFileSync(join(w.a, "one.txt"), "a file git does not know\n"); const { now } = await look(w), kept = readFileSync(join(w.a, "one.txt"), "utf8") === "a file git does not know\n";
    rmSync(join(w.a, "one.txt")); const then = (await look(w, false)).now;
    check("git itself refuses it (a file it does not know would be overwritten): the file stays, still no alarm, and the next look brings it in", calm(now) && now.state === "behind" && /as soon as nothing here is in the way\./.test(now.text) && kept && then.state === "up-to-date", [brief(now), kept, brief(then)]);
  });
  await part("another clone", async () => {
    const w = world(); w.theirs("far.txt"); const h = w.head(), { was, now } = await look(w), stays = w.head() === h, by = await gc.fastForward(w.a, true), pressed = await gc.fastForward(w.a);
    check("sent by another clone: said as such, with the button, and never brought in by itself; the button brings it in", was.from === "elsewhere" && now.canUpdate && now.short === "↓1" && !!now.problem?.text.includes(ELSE) && stays && !!by && pressed === null && w.has("far.txt"), [brief(now), stays, by, pressed]);
  });
  await part("mixed", async () => {
    const x = world(); x.theirs("far.txt"); x.fetch(); x.mine("one.txt"); const a = await look(x), xs = !x.has("one.txt");
    const y = world(); y.mine("one.txt"); y.theirs("far.txt"); const b = await look(y), ys = !y.has("one.txt");
    check("work of both, in either order: nothing comes by itself, the button stays, and only a part is said to be from elsewhere", [a.now, b.now].every((s) => s.from === "mixed" && s.behind === 2 && s.canUpdate && !!s.problem?.text.startsWith("Part of it was ")) && xs && ys, [brief(a.now), brief(b.now), xs, ys]);
    const z = world(); z.theirs("far.txt"); z.fetch(); G(z.a, "merge", "-q", "--ff-only", "origin/main"); z.mine("one.txt"); const c = await look(z);
    check("somebody else's work that the folder has already does not count", c.was.from === "here" && c.now.state === "up-to-date" && z.has("one.txt"), [brief(c.was), brief(c.now)]);
  });
  await part("no log", async () => {
    const w = world(); G(w.a, "config", "core.logAllRefUpdates", "false"); w.mine("one.txt"); const from = G(w.a, "rev-parse", "HEAD"), { was, now } = await look(w), moved = await gc.markMoved(now, from);
    check("git keeps no log: the folder is left alone, the button stays, and nobody is named as who made it", was.from === "unknown" && now.canUpdate && now.short === "↓1" && now.problem?.text === UNKNOWN && !moved.movedElsewhere && !w.has("one.txt"), [brief(now), brief(moved)]);
    const v = world(); v.theirs("a.txt"); v.fetch(); v.mine("one.txt"); const f = join(v.a, ".git", "logs", "refs", "remotes", "origin", "main"); writeFileSync(f, `${readFileSync(f, "utf8").trimEnd().split("\n").at(-1)}\n`); const s = (await look(v)).now;
    check("a log that no longer reaches back to the folder's version proves nothing", s.from === "unknown" && s.canUpdate && s.problem?.text === UNKNOWN && !v.has("one.txt"), brief(s));
  });
  await part("a fetch between", async () => {
    const w = world(); w.mine("one.txt"); w.fetch(); G(w.d, "-C", w.far, "pull", "-q"); G(w.far, "push", "-q", "origin", "HEAD:refs/heads/other"); w.fetch(); w.mine("two.txt"); w.fetch(); const { was, now } = await look(w);
    check("a fetch in between that brings nothing new to this branch changes nothing", was.from === "here" && was.behind === 2 && now.state === "up-to-date", [brief(was), brief(now)]);
  });
  await part("remote name", async () => {
    const w = world({ remote: "team/server" }); w.mine("one.txt"); const a = await look(w), v = world(); v.mine("first.txt"); G(v.a, "remote", "rename", "origin", "home"); v.R = "home"; G(v.w, "reset", "-q", "--hard", "home/main"); writeFileSync(join(v.w, "two.txt"), "2\n"); G(v.w, "add", "-A"); G(v.w, "commit", "-qm", "two"); G(v.w, "push", "-q", "home", "HEAD:main"); const b = await look(v);
    check("a server under another name, one with a slash and a renamed one", a.was.upstream === "team/server/main" && a.was.from === "here" && a.now.state === "up-to-date" && b.was.upstream === "home/main" && b.was.from === "here" && b.was.behind === 2 && b.now.state === "up-to-date", [brief(a.was), brief(a.now), brief(b.was), brief(b.now)]);
  });
  await part("locks", async () => {
    const out: unknown[] = []; let ok = true;
    for (const f of ["index.lock", "HEAD.lock", "refs/heads/main.lock", "packed-refs.lock"]) {
      const w = world(), lock = join(w.a, ".git", ...f.split("/")); w.mine("one.txt"); const s = await gc.check(w.a, { fetch: true }); writeFileSync(lock, ""); const h = w.head(), now = await gc.follow(s), still = !w.has("one.txt") && w.head() === h && existsSync(lock);
      rmSync(lock); const then = (await look(w, false)).now, good = calm(now) && still && then.state === "up-to-date"; ok &&= good; out.push([f, good, brief(now), still, brief(then)]);
    }
    check("another git holds a lock of the folder, its branch or its refs: no file is touched and no alarm; it comes once the lock is gone", ok, out);
  });
  await part("together", async () => {
    const w = world(); w.mine("one.txt"); const s = await gc.check(w.a, { fetch: true }), [x, y, z] = await Promise.all([gc.follow(s), gc.fastForward(w.a), gc.follow(s)]), merges = readFileSync(join(w.a, ".git", "logs", "HEAD"), "utf8").split("\n").filter((l) => /\tmerge /.test(l)).length;
    check("several at once, the button among them: brought in once, and each is told that it is there", x.state === "up-to-date" && y === null && z.state === "up-to-date" && merges === 1, [brief(x), y, brief(z), merges]);
  });
  await part("half-way and both sides", async () => {
    const w = world(); w.mine("one.txt"); writeFileSync(join(w.a, ".git", "MERGE_HEAD"), `${w.head()}\n`); const busy = (await look(w)).now; rmSync(join(w.a, ".git", "MERGE_HEAD"));
    writeFileSync(join(w.a, "here.txt"), "h\n"); G(w.a, "add", "-A"); G(w.a, "commit", "-qm", "here"); const both = (await look(w)).now;
    check("a step that stands half-way, and work on both sides, are said as before and nothing comes in", busy.state === "busy" && !!busy.fix && both.state === "diverged" && !!both.fix && both.problem?.title === "This project was changed here and on another device" && !w.has("one.txt"), [brief(busy), brief(both)]);
  });
  await part("a real server", async () => {
    const w = world(), root = join(w.d, "projects"), q = join(root, "shop"), home = join(w.d, "home"), state = join(w.d, "state"), cfg = join(w.d, "cfg.md"), prog = join(w.d, "claude.ts"); for (const x of [root, home]) mkdirSync(x);
    G(w.w, "worktree", "list"); G(w.d, "clone", "-q", join(w.d, "up.git"), q); G(q, "config", "core.autocrlf", "false"); const second = join(w.d, "session"); G(q, "worktree", "add", "-q", "-b", "work", second);
    const send = (f: string) => { writeFileSync(join(second, f), `${f}\n`); G(second, "add", "-A"); G(second, "commit", "-qm", f); G(second, "push", "-q", "origin", "HEAD:main"); };
    writeFileSync(prog, `${NO_AGENTS}setInterval(() => {}, 1000);\n`); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${home}\n`);
    srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_GIT_POLL_MS: "300" } });
    const told: GitState[] = []; ws = new WebSocket(`${srv.base.replace("http", "ws")}/ws/events`, { headers: { authorization: `Bearer ${srv.token}` } } as any); ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.type === "git") told.push(m.git); };
    await until(() => ws!.readyState === 1); const path = (await api("/api/projects")).projects.find((x: any) => x.name === "shop").path; await api("/api/sessions", "POST", { path }); const first = await until(() => told.some((g) => g.state === "up-to-date"));
    send("one.txt"); const came = await until(() => existsSync(join(q, "one.txt")) && told.at(-1)?.behind === 0);
    writeFileSync(join(q, "f.txt"), "mine\n"); await until(() => told.at(-1)?.dirty === 1); send("two.txt"); const waits = await until(() => told.some((g) => g.behind === 1 && g.dirty === 1)), kept = !existsSync(join(q, "two.txt")) && readFileSync(join(q, "f.txt"), "utf8") === "mine\n"; G(q, "checkout", "-q", "--", "f.txt"); const then = await until(() => existsSync(join(q, "two.txt")) && told.at(-1)?.behind === 0);
    const loud = told.filter((g) => g.problem || g.fix || g.canUpdate || g.movedElsewhere || g.short.includes("↓"));
    check("a server with a session in the project: what its second folder sends comes in by itself, waits for changes that are not saved, and no page is ever told of a problem", first && came && waits && kept && then && !loud.length, [first, came, waits, kept, then, loud.map(brief), told.map(brief).slice(-4), srv.log().slice(-800)]);
  });
} finally {
  try { ws?.close(); } catch {}
  const s = srv; if (s) { try { for (const x of (await api("/api/sessions")).sessions) await api(`/api/sessions/${x.id}/kill`, "POST"); await api("/api/stop", "POST", {}); } catch {} if (!await until(() => s.proc.exitCode !== null || s.proc.signalCode !== null, 10_000)) s.proc.kill("SIGKILL"); await s.proc.exited; }
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
const bad = results.filter((x) => !x).length;
console.log(`own-push-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
