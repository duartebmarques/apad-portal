// bun tools/own-push-test.ts [-v] — D96 (g) work that this computer sent itself (server/gitcheck.ts), both systems, headless, ~10 s: real
// git in temporary repositories, a local one as the server: who made what a folder is behind of, what is said of it, that APAD's own checks
// change nothing there, and the button; then a real server with a session in the project. One line per check; selftest phase `own-push` reads them.
import "./help";
import { checker, NO_AGENTS, testGit } from "./suite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quietNetSelf } from "../server/os";
import { GitChecker, source, type GitState } from "../server/gitcheck";
import { startTestServer } from "./test-server";
import { until } from "./wait";
await quietNetSelf(); // D109

const results: boolean[] = [], check = checker("own-push", results), J = JSON.stringify;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-own-push-test-")));
const G = (d: string, ...a: string[]) => testGit(["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", "-c", "protocol.file.allow=always", ...a]).out;
const gc = new GitChecker(() => "", "git", 120_000); // the stand-in server always answers: a hang guard
const ELSE = "made on another device or by somebody else", UNKNOWN = "It is not in this folder yet.";
const OWN = "Newer work that was sent from this computer is not in this folder yet.", SAVE = " It can come in once they are saved.";
const calm = (s: GitState) => s.state === "behind" && s.from === "here" && s.short === "" && !s.problem && !s.fix && !s.canUpdate && !s.movedElsewhere && s.text.startsWith(OWN) && s.text.includes(SAVE) === s.dirty > 0;
/** All that a check must leave as it is: the folder's version and the record of its moves, the index's bytes, every file. */
const snap = (d: string) => J([G(d, "rev-parse", "HEAD"), ...["HEAD", "logs/HEAD", "index"].map((f) => readFileSync(join(d, ".git", ...f.split("/"))).toString("base64")), readdirSync(d).filter((f) => f !== ".git").sort().map((f) => [f, readFileSync(join(d, f), "utf8")])]);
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
const look = (w: { a: string }, fetch = true) => gc.check(w.a, { fetch, anew: true });
/** One part's error ends that part alone. */
const part = async (name: string, f: () => Promise<void>) => { try { await f(); } catch (e) { check(`${name}: ran to the end`, false, String((e as Error).stack ?? e)); } };
let srv: Awaited<ReturnType<typeof startTestServer>> | null = null, ws: WebSocket | null = null;
const api = async (path: string, method = "GET", body?: unknown) => (await fetch(`${srv!.base}${path}`, { method, headers: { authorization: `Bearer ${srv!.token}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}) })).json() as Promise<any>;

try {
  await part("clean", async () => {
    const w = world(), from = w.head(); w.mine("one.txt"); w.mine("two.txt"); const was = snap(w.a), s = await gc.markMoved(await look(w), from), t = await look(w), same = snap(w.a) === was, pressed = await gc.fastForward(w.a);
    check("work sent from a second folder of the project: known as this computer's, one calm line, and a check changes nothing in the folder; asked for, it comes in", [s, t].every((x) => calm(x) && x.behind === 2 && x.text === OWN) && same && pressed === null && gc.get(w.a)?.state === "up-to-date" && w.has("two.txt") && G(w.a, "symbolic-ref", "--short", "HEAD") === "main", [brief(s), brief(t), same, pressed]);
  });
  await part("dirty", async () => {
    const w = world(); w.mine("one.txt"); writeFileSync(join(w.a, "f.txt"), "mine\n"); const was = snap(w.a), s = await look(w), asked = await gc.fastForward(w.a), same = snap(w.a) === was; G(w.a, "checkout", "-q", "--", "f.txt"); const then = await look(w, false);
    check("the same with changes here that are not saved: nothing is touched, asked for or not, and the line says when it can come in", calm(s) && same && /never risks them/.test(asked ?? "") && calm(then) && then.text === OWN, [brief(s), same, asked, brief(then)]);
  });
  await part("in the way", async () => {
    const w = world(); w.mine("one.txt"); writeFileSync(join(w.a, "one.txt"), "a file git does not know\n"); await look(w); const was = snap(w.a), asked = await gc.fastForward(w.a), same = snap(w.a) === was, s = gc.get(w.a)!;
    check("git itself refuses it (a file it does not know would be overwritten): the file stays, the reason is said, still no alarm", /^git did not bring it up to date: /.test(asked ?? "") && same && calm(s), [asked, same, brief(s)]);
  });
  await part("server out of reach", async () => {
    const w = world(); w.mine("one.txt"); await look(w); G(w.a, "remote", "set-url", "origin", join(w.d, "gone.git")); const s = await look(w);
    check("the server cannot be asked: that comes first in the line, and there is no alarm", !!s.reach && s.from === "here" && s.short === "" && !s.problem && !s.canUpdate && !s.text.startsWith("Newer") && s.text.endsWith(OWN.replace("N", "n")), brief(s));
  });
  await part("another clone", async () => {
    const w = world(); w.theirs("far.txt"); const was = snap(w.a), s = await look(w), same = snap(w.a) === was, pressed = await gc.fastForward(w.a);
    check("sent by another clone: said as such, with the button, which brings it in", s.from === "elsewhere" && s.canUpdate && s.short === "↓1" && !!s.problem?.text.includes(ELSE) && same && pressed === null && w.has("far.txt"), [brief(s), same, pressed]);
  });
  await part("mixed", async () => {
    const x = world(); x.theirs("far.txt"); x.fetch(); x.mine("one.txt"); const a = await look(x);
    const y = world(); y.mine("one.txt"); y.theirs("far.txt"); const b = await look(y);
    check("work of both, in either order: the button stays, and only a part is said to be from elsewhere", [a, b].every((s) => s.from === "mixed" && s.behind === 2 && s.canUpdate && !!s.problem?.text.startsWith("Part of it was ")), [brief(a), brief(b)]);
    const z = world(); z.theirs("far.txt"); z.fetch(); G(z.a, "merge", "-q", "--ff-only", "origin/main"); z.mine("one.txt"); const c = await look(z);
    check("somebody else's work that the folder has already does not count", calm(c) && c.behind === 1, brief(c));
  });
  await part("no log", async () => {
    const w = world(); G(w.a, "config", "core.logAllRefUpdates", "false"); w.mine("one.txt"); const from = w.head(), s = structuredClone(await look(w)), moved = await gc.markMoved(await look(w), from);
    check("git keeps no log: the button stays, and nobody is named as who made it", s.from === "unknown" && s.canUpdate && s.short === "↓1" && s.problem?.text === UNKNOWN && !moved.movedElsewhere, [brief(s), brief(moved)]);
    const v = world(); v.theirs("a.txt"); v.fetch(); v.mine("one.txt"); const f = join(v.a, ".git", "logs", "refs", "remotes", "origin", "main"); writeFileSync(f, `${readFileSync(f, "utf8").trimEnd().split("\n").at(-1)}\n`); const u = await look(v);
    check("a log that no longer reaches back to the folder's version proves nothing", u.from === "unknown" && u.canUpdate && u.problem?.text === UNKNOWN, brief(u));
  });
  await part("moved on", async () => {
    const w = world(); w.mine("one.txt"); const s = await look(w); w.mine("two.txt"); const from = await source(async (...a) => ({ code: testGit(["-C", w.a, ...a]).code ?? 1, out: testGit(["-C", w.a, ...a]).out }), s.gitDir, s.tip);
    check("a push that falls into the middle of a check: what was looked at is still known as this computer's", from === "here" && G(w.a, "rev-parse", "origin/main") !== s.tip, from);
  });
  await part("a fetch between", async () => {
    const w = world(); w.mine("one.txt"); w.fetch(); G(w.d, "-C", w.far, "pull", "-q"); G(w.far, "push", "-q", "origin", "HEAD:refs/heads/other"); w.fetch(); w.mine("two.txt"); w.fetch(); const s = await look(w);
    check("a fetch in between that brings nothing new to this branch changes nothing", calm(s) && s.behind === 2, brief(s));
  });
  await part("remote name", async () => {
    const w = world({ remote: "team/server" }); w.mine("one.txt"); const a = await look(w), v = world(); v.mine("first.txt"); G(v.a, "remote", "rename", "origin", "home"); v.R = "home"; G(v.w, "reset", "-q", "--hard", "home/main"); writeFileSync(join(v.w, "two.txt"), "2\n"); G(v.w, "add", "-A"); G(v.w, "commit", "-qm", "two"); G(v.w, "push", "-q", "home", "HEAD:main"); const b = await look(v);
    check("a server under another name, one with a slash and a renamed one", a.upstream === "team/server/main" && calm(a) && b.upstream === "home/main" && calm(b) && b.behind === 2, [brief(a), brief(b)]);
  });
  await part("locks", async () => {
    const out: unknown[] = []; let ok = true;
    for (const f of ["index.lock", "HEAD.lock", "refs/heads/main.lock", "packed-refs.lock"]) {
      const w = world(), lock = join(w.a, ".git", ...f.split("/")); w.mine("one.txt"); await look(w); writeFileSync(lock, ""); const was = snap(w.a), asked = await gc.fastForward(w.a), same = snap(w.a) === was && existsSync(lock);
      rmSync(lock); const then = await gc.fastForward(w.a), good = /^Not done: another program is changing /.test(asked ?? "") && same && then === null && w.has("one.txt"); ok &&= good; out.push([f, good, asked, same, then]);
    }
    check("another git holds a lock of the folder, its branch or its refs: the button touches no file and says why; it works once the lock is gone", ok, out);
  });
  await part("together", async () => {
    const w = world(); w.mine("one.txt"); await look(w); const all = await Promise.all([1, 2, 3].map(() => gc.fastForward(w.a))), merges = readFileSync(join(w.a, ".git", "logs", "HEAD"), "utf8").split("\n").filter((l) => /\tmerge /.test(l)).length;
    check("the button pressed several times at once: brought in once, and each is told that it is there", all.every((x) => x === null) && w.has("one.txt") && merges === 1, [all, merges]);
  });
  await part("the version looked at", async () => {
    const w = world(); w.theirs("far.txt"); const own = new GitChecker(() => "", "git", 120_000), real = own.check.bind(own); let late = false; await own.check(w.a, { fetch: true });
    own.check = async (...a) => { const s = structuredClone(await real(...a)); if (!late) { late = true; w.theirs("late.txt"); w.fetch(); } return s; }; const why = await own.fastForward(w.a);
    check("something newer arrives between the look and the merge: only the version that was looked at comes in", why === null && late && w.has("far.txt") && !w.has("late.txt"), [why, late]);
  });
  await part("half-way and both sides", async () => {
    const w = world(); w.mine("one.txt"); writeFileSync(join(w.a, ".git", "MERGE_HEAD"), `${w.head()}\n`); const busy = await look(w); rmSync(join(w.a, ".git", "MERGE_HEAD"));
    writeFileSync(join(w.a, "here.txt"), "h\n"); G(w.a, "add", "-A"); G(w.a, "commit", "-qm", "here"); const both = await look(w);
    check("a step that stands half-way, and work on both sides, are said as before and nothing comes in", busy.state === "busy" && !!busy.fix && both.state === "diverged" && !!both.fix && both.problem?.title === "This project was changed here and on another device" && !w.has("one.txt"), [brief(busy), brief(both)]);
  });
  await part("a real server", async () => {
    const w = world(), root = join(w.d, "projects"), q = join(root, "shop"), home = join(w.d, "home"), state = join(w.d, "state"), cfg = join(w.d, "cfg.md"), prog = join(w.d, "claude.ts"); for (const x of [root, home]) mkdirSync(x);
    G(w.w, "worktree", "list"); G(w.d, "clone", "-q", join(w.d, "up.git"), q); G(q, "config", "core.autocrlf", "false"); const second = join(w.d, "session"); G(q, "worktree", "add", "-q", "-b", "work", second);
    const send = (f: string) => { writeFileSync(join(second, f), `${f}\n`); G(second, "add", "-A"); G(second, "commit", "-qm", f); G(second, "push", "-q", "origin", "HEAD:main"); };
    writeFileSync(prog, `${NO_AGENTS}setInterval(() => {}, 1000);\n`); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${home}\n`);
    srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_GIT_POLL_MS: "300" } });
    const told: GitState[] = []; ws = new WebSocket(`${srv.base.replace("http", "ws")}/ws/events`, { headers: { authorization: `Bearer ${srv.token}` } } as any); ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.type === "git") told.push(m.git); };
    send("one.txt"); await until(() => ws!.readyState === 1); const path = (await api("/api/projects")).projects.find((x: any) => x.name === "shop").path, was = snap(q), ask = async () => { const n = told.length; await api(`/api/git?force=1&path=${encodeURIComponent(path)}`); return until(() => told.length > n); };
    // sent before the session starts: a fetch that falls between a push's two steps, the server's branch and the record here, would count as the one who brought it
    await api("/api/sessions", "POST", { path }); const start = await until(() => told.at(-1)?.behind === 1), dialog = await ask() && await ask(), same = snap(q) === was;
    writeFileSync(join(q, "f.txt"), "mine\n"); const mine = snap(q), dirty = await until(() => told.at(-1)?.dirty === 1) && await ask(), kept = snap(q) === mine; G(q, "checkout", "-q", "--", "f.txt"); const clean = await until(() => told.at(-1)?.dirty === 0), still = !existsSync(join(q, "one.txt")); // told by the check that comes every few minutes
    const loud = told.filter((g) => !calm(g)), saw = [start, dialog, same, dirty, kept, clean, still];
    check("a server with a session in the project: of what its second folder sends the pages are told calmly, and no check of APAD's changes the folder's version, its index or a file", saw.every(Boolean) && !loud.length, [saw, loud.map(brief), told.map(brief).slice(-4), srv.log().slice(-800)]);
    const q1 = await api("/api/git/update", "POST", { path }), q2 = await api("/api/git/update", "POST", { path, confirm: true });
    check("asked for over the page's own address, it asks first as a session works there, then brings it in", q1.error === "confirm" && q2.ok === true && q2.git?.state === "up-to-date" && existsSync(join(q, "one.txt")), [q1, q2]);
  });
} finally {
  try { ws?.close(); } catch {}
  const s = srv; if (s) { try { for (const x of (await api("/api/sessions")).sessions) await api(`/api/sessions/${x.id}/kill`, "POST"); await api("/api/stop", "POST", {}); } catch {} if (!await until(() => s.proc.exitCode !== null || s.proc.signalCode !== null, 10_000)) s.proc.kill("SIGKILL"); await s.proc.exited; }
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
const bad = results.filter((x) => !x).length;
console.log(`own-push-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
