// bun tools/notes-test.ts [-v] — D101 private notes (server/notes.ts, server/github.ts), both systems, headless, no
// network: GitHub's API is the local stand-in (tools/github-standin.ts via APAD_TEST_GITHUB_API), its git side local
// bare repositories (APAD_TEST_GITHUB_BASE), the GitHub CLI a stand-in printing a fake token. Two "devices" = two
// development folders on this computer. Cases: find or create (none → created private with the description and the
// marker; ours → attached; another repository of that name with content → refused, untouched; empty and private →
// used; "name exists" → looked up again; 401/403/no answer → this computer only, one line; public → refused); init
// keeps every byte and a second init changes nothing; sync both ways, union of log.md, a conflict stops with nothing
// changed or sent, a file changed during the sync is not overwritten; the upload checks; CRLF bytes kept; the token in
// no argv, no repository config and no output; APAD_NO_FETCH without a stand-in → no request. One line per check.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubStandIn } from "./github-standin";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; // a test run: the test switches (server/testswitch.ts) are honoured here and in the servers it starts

const WIN = process.platform === "win32";
const verbose = process.argv.includes("-v");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} notes: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1500)}` : ""}`); }; // one line: the selftest reads it line by line
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };

const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-notes-test-")));
const gh = githubStandIn(), GB = join(base, "github");
process.env.APAD_TEST_GITHUB_API = gh.url; process.env.APAD_TEST_GITHUB_BASE = GB;
delete process.env.APAD_NO_FETCH;
const TOKEN = `${"gh" + "o_"}fake${randomBytes(16).toString("hex")}`;
writeFileSync(join(base, "fake-gh.ts"), `console.log(${JSON.stringify(TOKEN)});`);
const GH = [process.execPath, join(base, "fake-gh.ts")];
const REC = join(base, "git-argv.jsonl");
writeFileSync(join(base, "git-rec.ts"), `require("node:fs").appendFileSync(${JSON.stringify(REC)}, JSON.stringify(process.argv.slice(2)) + "\\n");
const r = Bun.spawnSync(["git", ...process.argv.slice(2)], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true });
process.exit(r.exitCode ?? 1);`);
const GITREC = [process.execPath, join(base, "git-rec.ts")];
process.env.APAD_TEST_LEAK_LOCAL = "1"; // the upload checks search this folder's own secrets on CI too (rule R7)
const N = await import("../server/notes");
const GHM = await import("../server/github");

const G = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", "-c", "commit.gpgsign=false", ...a], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any); return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString() }; };
/** a bare repository as GitHub keeps it: empty, or with the README auto_init writes on main */
function bare(owner: string, name: string, readme: boolean) {
  const d = join(GB, owner, `${name}.git`); mkdirSync(d, { recursive: true }); G(d, "init", "-q", "--bare", "-b", "main");
  if (readme) {
    const blob = Bun.spawnSync(["git", "-C", d, "hash-object", "-w", "--stdin"], { stdin: Buffer.from(`# ${name}\n`), stdout: "pipe" }).stdout.toString().trim();
    const tree = Bun.spawnSync(["git", "-C", d, "mktree"], { stdin: Buffer.from(`100644 blob ${blob}\tREADME.md\n`), stdout: "pipe" }).stdout.toString().trim();
    const c = Bun.spawnSync(["git", "-C", d, "commit-tree", tree, "-m", "Initial commit"], { stdout: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "g", GIT_AUTHOR_EMAIL: "g@example.invalid", GIT_COMMITTER_NAME: "g", GIT_COMMITTER_EMAIL: "g@example.invalid" } }).stdout.toString().trim();
    G(d, "update-ref", "refs/heads/main", c);
  }
  return d;
}
gh.onCreate((r) => bare(r.owner.login, r.name, true));
gh.contents((o, n, p) => {
  const d = join(GB, o, `${n}.git`); if (!existsSync(d)) return null;
  if (!p) { const r = G(d, "ls-tree", "--name-only", "HEAD"); return r.code === 0 ? r.out.split("\n").filter(Boolean) : null; }
  const r = Bun.spawnSync(["git", "-C", d, "show", `HEAD:${p}`], { stdout: "pipe", stderr: "ignore" }); return r.exitCode === 0 ? new Uint8Array(r.stdout) : null;
});
const outputs: string[] = [];
const dev = (name: string, rec = false) => { const apad = join(base, name); mkdirSync(join(apad, "agent", "private"), { recursive: true }); return { apad, gh: GH, git: rec ? GITREC : undefined, out: (s: string) => outputs.push(s) }; };
const mountOf = (c: { apad: string }) => join(c.apad, "agent", "private");
const ID = "test-owner--apad", BR = `p/${ID}`, NB = join(GB, "test-owner", "apad-private-notes.git");
const snap = (d: string) => { const o: Record<string, string> = {}; const w = (x: string, r: string) => { for (const n of readdirSync(x)) { if (n === ".git") continue; const p = join(x, n), rel = r ? `${r}/${n}` : n; const st = lstatSync(p); if (st.isDirectory()) w(p, rel); else o[rel] = readFileSync(p).toString("base64"); } }; w(d, ""); return o; };
const remoteSha = () => G(NB, "rev-parse", "--verify", "--quiet", BR).out;
const all = (r: { lines: string[] }) => r.lines.join(" | ");

try {
  // ---- init on a folder that already holds notes ----
  const A1 = dev("A1", true), M1 = mountOf(A1);
  mkdirSync(join(M1, "handoff"), { recursive: true });
  writeFileSync(join(M1, "log.md"), "one\n"); writeFileSync(join(M1, "handoff", "dev.md"), "in flight\n"); writeFileSync(join(M1, "crlf.md"), "a\r\nb\r\n"); writeFileSync(join(M1, "README.md"), "my own readme\n");
  const before = snap(M1);
  const i1 = await N.init(A1, { id: ID, addresses: ["test-owner/APAD", "test-owner/apad-portal"] });
  const after = snap(M1), body = gh.bodies[0] ?? {};
  const reg = JSON.parse(G(NB, "show", "main:apad-notes.json").out || "{}"), proj = JSON.parse(G(NB, "show", `main:projects/${ID}.json`).out || "{}");
  const created = gh.repos.get("test-owner/apad-private-notes");
  check("init: none → created private, with the description, no issues, wiki or projects; the marker names its id; the project's addresses registered on main",
    i1.ok && /created the private repository test-owner\/apad-private-notes/.test(all(i1)) && body.name === "apad-private-notes" && body.private === true && body.auto_init === true && body.description === GHM.NOTES_DESC
      && body.has_issues === false && body.has_wiki === false && body.has_projects === false && reg.apad_private_notes === 1 && reg.repo_id === created?.id && JSON.stringify(proj.addresses) === '["test-owner/apad","test-owner/apad-portal"]', `${all(i1)} ${JSON.stringify(body)} ${JSON.stringify(reg)}`);
  check("init: every file already in the folder kept byte for byte (README.md too); only the missing ones written; the folder is a repository on p/<id>",
    Object.entries(before).every(([k, v]) => after[k] === v) && [".gitattributes", ".gitignore", ".here"].every((f) => k(after, f)) && G(M1, "symbolic-ref", "--short", "HEAD").out === BR
      && read(join(M1, ".gitattributes")) === N.ATTRIBUTES && G(M1, "config", "core.autocrlf").out === "false", JSON.stringify(Object.keys(after)));
  const cfg1 = read(join(M1, ".git", "config")), main1 = G(NB, "rev-parse", "main").out, s1 = snap(M1);
  const i1b = await N.init(A1, { id: ID, addresses: ["test-owner/apad"] });
  check("init again: nothing changes (files, the folder's git settings, the repository's main)", i1b.ok && /found the notes repository/.test(all(i1b)) && JSON.stringify(snap(M1)) === JSON.stringify(s1) && read(join(M1, ".git", "config")) === cfg1 && G(NB, "rev-parse", "main").out === main1, all(i1b));

  // ---- first sync, a second device ----
  const y1 = await N.sync(A1);
  const crlf = Bun.spawnSync(["git", "-C", NB, "show", `${BR}:crlf.md`], { stdout: "pipe" }).stdout;
  check("sync: the notes reach the repository on p/<id>; bytes with CRLF arrive unchanged; .here (the device's name) is not sent", y1.ok && !!remoteSha() && Buffer.from(crlf).equals(Buffer.from("a\r\nb\r\n")) && G(NB, "cat-file", "-e", `${BR}:.here`).code !== 0 && G(NB, "cat-file", "-e", `${BR}:handoff/dev.md`).code === 0, all(y1));
  const A2 = dev("A2"), M2 = mountOf(A2); writeFileSync(join(M2, "mine.md"), "second device\n");
  const i2 = await N.init(A2, { id: ID, addresses: ["test-owner/apad"] });
  check("init on a second device: the repository is found by its marker and attached; the notes already there arrive; its own file is kept", i2.ok && /found the notes repository/.test(all(i2)) && read(join(M2, "log.md")) === "one\n" && read(join(M2, "handoff", "dev.md")) === "in flight\n" && read(join(M2, "mine.md")) === "second device\n", all(i2));
  mkdirSync(join(M2, "handoff"), { recursive: true }); writeFileSync(join(M2, "handoff", "b.md"), "from b\n");
  const y2 = await N.sync(A2), y3 = await N.sync(A1);
  check("sync: a change there arrives here, and its new file reaches the first device", y2.ok && y3.ok && read(join(M1, "handoff", "b.md")) === "from b\n" && read(join(M1, "mine.md")) === "second device\n", `${all(y2)} || ${all(y3)}`);
  writeFileSync(join(M1, "log.md"), "one\nA\n"); const y4 = await N.sync(A1);
  writeFileSync(join(M2, "log.md"), "one\nB\n"); const y5 = await N.sync(A2), y6 = await N.sync(A1);
  check("sync: both devices append to log.md → both lines on both", y4.ok && y5.ok && y6.ok && ["A", "B"].every((x) => read(join(M1, "log.md")).includes(`${x}\n`) && read(join(M2, "log.md")).includes(`${x}\n`)), `y4 ${all(y4)} || y5 ${all(y5)} || y6 ${all(y6)} || here ${JSON.stringify(read(join(M1, "log.md")))} there ${JSON.stringify(read(join(M2, "log.md")))}`);
  { // a same-size edit whose time stamp says nothing changed (a program that keeps a file's time, or a clock tick too
    // coarse to tell): git's quick stat check alone would miss it. Forced here: equal size, the old time put back, and
    // git told to compare as little as it can (Windows keeps no change time either)
    const f = join(M1, "same.md"); writeFileSync(f, "xxxx\n"); const s0 = await N.sync(A1); const st0 = statSync(f);
    G(M1, "config", "core.checkStat", "minimal"); G(M1, "config", "core.trustctime", "false");
    writeFileSync(f, "yyyy\n"); utimesSync(f, st0.atime, st0.mtime);
    const s1 = await N.sync(A1);
    G(M1, "config", "--unset", "core.checkStat"); G(M1, "config", "--unset", "core.trustctime");
    check("sync: an edit of the same size with its old time stamp put back is still sent (the content decides, not the file's time)", s0.ok && s1.ok && G(NB, "show", `${BR}:same.md`).out.trim() === "yyyy", `${all(s1)} remote ${JSON.stringify(G(NB, "show", `${BR}:same.md`).out)}`);
    await N.sync(A2);
  }
  { // git that ends without a word (killed, or a program that could not start): the reason still says what happened
    const quiet = join(base, "git-quiet.ts");
    writeFileSync(quiet, `if (process.argv.includes("fetch")) process.exit(7);\nconst r = Bun.spawnSync(["git", ...process.argv.slice(2)], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true });\nprocess.exit(r.exitCode ?? 1);\n`);
    writeFileSync(join(M2, "quiet.md"), "q\n"); await N.sync(A2);
    const q = await N.sync({ ...A1, git: [process.execPath, quiet] });
    check("sync: a git download that ends without saying why is named with what happened (git fetch ended with code 7 …), never an empty reason", /could not be downloaded \(git fetch ended with code 7 after \d+ s without saying why\)/.test(all(q)), all(q));
    // a download that hangs without a word (any transport, a local folder too) is ended by the stall limit
    const hang = join(base, "git-hang.ts");
    writeFileSync(hang, `if (process.argv.includes("fetch")) { await Bun.sleep(3600_000); process.exit(0); }\nconst r = Bun.spawnSync(["git", ...process.argv.slice(2)], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true });\nprocess.exit(r.exitCode ?? 1);\n`);
    writeFileSync(join(M2, "quiet.md"), "q2\n"); await N.sync(A2);
    process.env.APAD_TEST_NOTES_STALL_S = "15";
    const h = await N.sync({ ...A1, git: [process.execPath, hang] }); delete process.env.APAD_TEST_NOTES_STALL_S;
    check("sync: a git download that shows no progress is ended after the stall limit, with that reason (no sync waits for ever)", /could not be downloaded \(git fetch showed no progress for 15 s and was ended\)/.test(all(h)), all(h));
    await N.sync(A1);
  }
  // ---- a conflict: both edit one file ----
  writeFileSync(join(M1, "shared.md"), "base\n"); await N.sync(A1); await N.sync(A2);
  writeFileSync(join(M1, "shared.md"), "version one\n"); const y7 = await N.sync(A1);
  const r0 = remoteSha(), h2 = G(M2, "rev-parse", "HEAD").out, s2 = snap(M2);
  writeFileSync(join(M2, "shared.md"), "version two\n"); const s2b = snap(M2);
  const y8 = await N.sync(A2);
  check("sync: both edit one file → the sync stops and says so; this device's files, branch and index unchanged; nothing sent",
    y7.ok && !y8.ok && /changed here and on another device \(shared\.md\)/.test(all(y8)) && /nothing was changed here and nothing was sent/.test(all(y8)) && remoteSha() === r0 && G(M2, "rev-parse", "HEAD").out === h2
      && JSON.stringify(snap(M2)) === JSON.stringify(s2b) && G(M2, "diff", "--cached", "--quiet").code === 0 && s2["shared.md"] !== s2b["shared.md"], all(y8));
  writeFileSync(join(M2, "shared.md"), "version one\n"); const y9 = await N.sync(A2);
  check("sync: after keeping one version, the next sync goes through", y9.ok, all(y9));
  // ---- a file changed by another program while the sync writes the received notes ----
  writeFileSync(join(M1, "log.md"), read(join(M1, "log.md")) + "C\n"); await N.sync(A1);
  const r1 = remoteSha(); process.env.APAD_TEST_NOTES_BEFORE_APPLY = "log.md\tanother program wrote this\n";
  const y10 = await N.sync(A2); delete process.env.APAD_TEST_NOTES_BEFORE_APPLY;
  check("sync: a note another program changes during the sync is not overwritten; nothing is sent", !y10.ok && read(join(M2, "log.md")) === "another program wrote this\n" && remoteSha() === r1 && /nothing was overwritten/.test(all(y10)), all(y10));
  G(M2, "checkout", "--", "log.md"); const y11 = await N.sync(A2);
  check("sync: once the file is put back, the received notes arrive", y11.ok && read(join(M2, "log.md")).includes("C\n"), all(y11));

  // ---- upload checks ----
  const secret = ["sk", "ant", "oat01", "Q7".repeat(24)].join("-"), own = "portal-" + "w6".repeat(12);
  mkdirSync(join(A1.apad, "PERSONAL"), { recursive: true }); writeFileSync(join(A1.apad, "PERSONAL", "APAD.config.md"), `## Portal\n- access_token: ${own}\n`);
  writeFileSync(join(M1, "s1.md"), `key ${secret}\n`); writeFileSync(join(M1, "s2.md"), `the portal's ${own}\n`);
  writeFileSync(join(M1, "big.md"), Buffer.alloc(2 * 1024 * 1024, 0x61)); writeFileSync(join(M1, "ok.md"), "fine\r\n");
  mkdirSync(join(M1, "nested")); G(join(M1, "nested"), "init", "-q"); writeFileSync(join(M1, "nested", "x.md"), "x\n");
  let linkMade = false; try { symlinkSync(join(M1, "ok.md"), join(M1, "link.md")); linkMade = true; } catch {}
  if (!WIN) { writeFileSync(join(M1, "a:b.md"), "x\n"); writeFileSync(join(M1, "A.md"), "x\n"); writeFileSync(join(M1, "a.md"), "y\n"); }
  const y12 = await N.sync(A1), tree = G(NB, "ls-tree", "-r", "--name-only", BR).out.split("\n");
  const wantOut: [string, RegExp][] = [["s1.md", /looks like a secret/], ["s2.md", /looks like a secret/], ["big.md", /over 1 MB/], ["nested/", /git repository of its own/],
    ...(linkMade ? [["link.md", /a link/]] as [string, RegExp][] : []), ...(!WIN ? [["a:b.md", /Windows cannot hold/], ["a.md", /only by case/]] as [string, RegExp][] : [])];
  const miss = wantOut.filter(([f, re]) => !all(y12).split(" | ").some((l) => l.includes(`left out — ${f}:`) && re.test(l)) || tree.includes(f.replace(/\/$/, "/x.md")));
  check(`upload checks: a secret-shaped line, this folder's own secret, a 2 MB file, a nested repository${linkMade ? ", a link" : ""}${WIN ? "" : ", a name Windows cannot hold, two names differing by case"} → each left out and named; the rest is sent (CRLF kept)`,
    y12.ok && !miss.length && tree.includes("ok.md") && !all(y12).includes(secret) && !all(y12).includes(own) && Buffer.from(Bun.spawnSync(["git", "-C", NB, "show", `${BR}:ok.md`], { stdout: "pipe" }).stdout).equals(Buffer.from("fine\r\n")), `${JSON.stringify(miss)} ${all(y12)}`);
  { // a note's name is that name, never a pattern: `plan[12].md` also matches `plan1.md`, which is left out
    const sha = remoteSha(), key = ["sk", "ant", "oat01", "Q7".repeat(24)].join("-"); writeFileSync(join(M1, "plan[12].md"), "fine\n"); writeFileSync(join(M1, "plan1.md"), `${key}\n`); writeFileSync(join(M1, "old[12].md"), "o\n"); writeFileSync(join(M1, "old1.md"), "stays\n");
    const p1 = await N.sync(A1), t1 = G(NB, "ls-tree", "-r", "--name-only", BR).out.split("\n"), rec = G(M1, "ls-tree", "-r", "--name-only", "HEAD").out.split("\n");
    check("a note with brackets in its name is sent alone: a left-out note that the name would match as a pattern is neither sent nor recorded", p1.ok && remoteSha() !== sha && t1.includes("plan[12].md") && !t1.includes("plan1.md") && !rec.includes("plan1.md") && /left out — plan1\.md: looks like a secret/.test(all(p1)), `${t1} ${all(p1).replaceAll(key, "<key>")}`);
    rmSync(join(M1, "old[12].md")); await N.sync(A1); const t2 = G(NB, "ls-tree", "-r", "--name-only", BR).out.split("\n");
    check("deleting a note with brackets in its name deletes only that one on GitHub", !t2.includes("old[12].md") && t2.includes("old1.md"), String(t2));
    for (const f of ["plan[12].md", "plan1.md", "old1.md"]) rmSync(join(M1, f));
  }
  const st = N.status(A1);
  check("status: names the branch, the repository and each file left out", st.ok && /branch p\/test-owner--apad, repository test-owner\/apad-private-notes/.test(st.lines.join("\n")) && /left out — big\.md/.test(st.lines.join("\n")), st.lines.join(" | "));
  for (const f of ["s1.md", "s2.md", "big.md", "link.md", "a:b.md", "A.md", "a.md"]) rmSync(join(M1, f), { force: true }); rmSync(join(M1, "nested"), { recursive: true, force: true });

  // ---- public → nothing sent ----
  created!.private = false; writeFileSync(join(M1, "p.md"), "p\n"); const r2 = remoteSha(), y13 = await N.sync(A1); created!.private = true;
  check("sync: a repository that became public → stopped, nothing sent", !y13.ok && /no longer private/.test(all(y13)) && remoteSha() === r2, all(y13));
  // ---- APAD_NO_FETCH without a stand-in: no request at all ----
  { const prev = process.env.APAD_TEST_GITHUB_API; delete process.env.APAD_TEST_GITHUB_API; process.env.APAD_NO_FETCH = "1"; const n0 = gh.seen.length;
    const y14 = await N.sync(A1); delete process.env.APAD_NO_FETCH; process.env.APAD_TEST_GITHUB_API = prev;
    check("a test run (APAD_NO_FETCH, no stand-in) asks GitHub nothing; the notes are recorded here only", y14.ok && gh.seen.length === n0 && /this computer only/.test(all(y14)) && remoteSha() === r2, all(y14)); }

  // ---- find or create: the other answers ----
  const fresh = async (login: string, setup: () => void) => { gh.setLogin(login); setup(); const c = dev(`F-${login}`); const r = await N.init(c, { id: `${login}--x`, addresses: [`${login}/x`] }); return { r, c }; };
  const f1 = await fresh("o-content", () => { gh.repo("o-content", "apad-private-notes"); bare("o-content", "apad-private-notes", true); });
  const fh = G(join(GB, "o-content", "apad-private-notes.git"), "rev-parse", "main").out;
  check("find: a repository of that name without the marker and with content → refused, untouched, not attached", !f1.r.ok && /holds other content/.test(all(f1.r)) && G(join(GB, "o-content", "apad-private-notes.git"), "rev-parse", "main").out === fh && G(mountOf(f1.c), "remote").out === "", all(f1.r));
  const f2 = await fresh("o-empty", () => { gh.repo("o-empty", "apad-private-notes"); bare("o-empty", "apad-private-notes", false); });
  check("find: an empty private repository of that name → used (marker written)", f2.r.ok && /using the empty private repository/.test(all(f2.r)) && JSON.parse(G(join(GB, "o-empty", "apad-private-notes.git"), "show", "main:apad-notes.json").out || "{}").repo_id === gh.repos.get("o-empty/apad-private-notes")?.id, all(f2.r));
  gh.setMode("422"); const f3 = await fresh("o-race", () => {}); gh.setMode("ok");
  check("create: \"name exists\" (422) → looked up again and attached", f3.r.ok && /using the empty private repository o-race\/apad-private-notes|found the notes repository/.test(all(f3.r)), all(f3.r));
  const f4 = await fresh("o-public", () => { gh.repo("o-public", "apad-private-notes", { private: false }); bare("o-public", "apad-private-notes", true); });
  check("find: a public repository of that name → refused", !f4.r.ok && /is public/.test(all(f4.r)), all(f4.r));
  const one: Record<string, string> = {};
  for (const m of ["401", "403"] as const) { gh.setMode(m); const f = await fresh(`o-${m}`, () => {}); gh.setMode("ok"); const gl = f.r.lines.filter((l) => /GitHub/.test(l)); one[m] = `${f.r.ok} ${gl.length} ${gl.join(" ")}`; }
  { const prev = process.env.APAD_TEST_GITHUB_API; process.env.APAD_TEST_GITHUB_API = (() => { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); const u = `http://127.0.0.1:${s.port}`; s.stop(true); return u; })();
    const f = await fresh("o-offline", () => {}); process.env.APAD_TEST_GITHUB_API = prev; const gl = f.r.lines.filter((l) => /GitHub/.test(l)); one.offline = `${f.r.ok} ${gl.length} ${gl.join(" ")}`; }
  check("401, 403, no answer → the notes stay on this computer, said in one plain line", /^true 1 .*did not accept/.test(one["401"]) && /^true 1 .*refused/.test(one["403"]) && /^true 1 .*could not be reached/.test(one.offline) && Object.values(one).every((x) => /this computer only/.test(x)), JSON.stringify(one));

  // ---- the token ----
  const argvs = read(REC), configs = [join(M1, ".git", "config"), join(M2, ".git", "config"), join(A1.apad, "PERSONAL", "notes", "main", ".git", "config"), join(A2.apad, "PERSONAL", "notes", "main", ".git", "config")].map(read).join("\n");
  const apiAuth = gh.seen.filter((s) => s.host === "api" && s.auth);
  check("token: in no git argv, no repository config, no output; GitHub's API got it only as the Authorization header", argvs.length > 0 && !argvs.includes(TOKEN) && !configs.includes(TOKEN) && configs.includes("apad-private-notes") && !outputs.join("\n").includes(TOKEN)
    && apiAuth.length > 0 && apiAuth.every((s) => s.auth === `Bearer ${TOKEN}`), `${argvs.length} ${apiAuth.length}`);
  // ---- the shared repository layer: the settings' token is the sign-in when given (no GitHub CLI needed) ----
  {
    gh.setLogin("test-owner");
    const STOKEN = `${"gh" + "p_"}settings${randomBytes(12).toString("hex")}`, n0 = gh.seen.length;
    const S = { apad: join(base, "S1"), gh: null };
    const none = await N.ensureRepo(S), e = await N.ensureRepo(S, { token: STOKEN });
    const used = gh.seen.slice(n0).filter((s) => s.host === "api");
    check("ensureRepo: no settings token and no GitHub CLI → none; the settings' token alone → the same repository found (ours), marker already there (nothing sent), the token used as the API's Authorization",
      !none.ok && none.kind === "none" && e.ok && e.found === "ours" && e.full === "test-owner/apad-private-notes" && e.sent === null && used.length > 0 && used.every((s) => s.auth === `Bearer ${STOKEN}`),
      `${JSON.stringify(none)} ${e.ok} ${(e as any).found} ${(e as any).full} ${JSON.stringify((e as any).sent)} ${used.length}`);
  }
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  gh.stop();
  for (let i = 0; i < 10; i++) { try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(300); } }
}
function k(o: Record<string, string>, f: string) { return f in o; }
const badN = results.filter((x) => !x).length;
console.log(`notes-test: ${results.length - badN}/${results.length} ok`);
process.exit(badN ? 1 : 0);
