// bun tools/notes-test.ts [-v] [--part sync|guards|both|ended] [--older DIR] — D101 private notes (server/notes.ts, server/github.ts), both systems, headless, no
// network: GitHub's API is the local stand-in (tools/github-standin.ts via APAD_TEST_GITHUB_API), its git side local
// bare repositories (APAD_TEST_GITHUB_BASE), the GitHub CLI a stand-in printing a fake token. Two "devices" = two
// development folders on this computer. Cases: find or create (none → created private with the description and the
// marker; ours → attached; another repository of that name with content → refused, untouched; empty and private →
// used; "name exists" → looked up again; 401/403/no answer → this computer only, one line; public → refused); init
// keeps every byte and a second init changes nothing; sync both ways, union of log.md, a note changed on both
// sides is kept as two files, a list or a task joined into one where that is plain (bothChecks; APAD_JOIN_SEED=N repeats its pairs made by chance), a file changed during the sync is not overwritten; the upload checks; CRLF bytes kept; the token in
// no argv, no repository config and no output; APAD_NO_FETCH without a stand-in → no request; the engine's guards
// (engineChecks); the devices and their names (deviceChecks). --older DIR = the program files of an older APAD (`git archive <tag> server tools`): that version and
// this one work in the same folders and the same repository (olderChecks). One line per check.
// The parts `both` and `ended` make each world (a GitHub folder, two devices, their stores) once per set of first notes and
// give every check a full copy of it (copyWorld); a prepared world that a check wrote into fails the part (treeHash).
// The parts are phases of their own in the selftest, each with a stand-in and folders of its own; none = all of them.
import "./help";
import { checker, endFolder, testGit } from "./suite";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gitTrace } from "./git-trace";
import { githubStandIn } from "./github-standin";
import { bornMark, quietNetSelf, stopIfInstalled } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; // a test run: the test switches (server/testswitch.ts) are honoured here and in the servers it starts

const WIN = process.platform === "win32";
const PARTS = ["sync", "guards", "both", "ended"], PART = process.argv.includes("--part") ? process.argv[process.argv.indexOf("--part") + 1] : "";
if (process.argv.includes("--part") && !PARTS.includes(PART)) throw new Error(`no part ${PART}`);
if (!PART) { let bad = 0; for (const p of PARTS) bad += (await Bun.spawn([process.execPath, import.meta.path, ...process.argv.slice(2), "--part", p], { stdout: "inherit", stderr: "inherit", windowsHide: true } as any).exited) ? 1 : 0; process.exit(bad ? 1 : 0); }
const older = process.argv.includes("--older") ? resolve(process.argv[process.argv.indexOf("--older") + 1]) : "";
if (older) await stopIfInstalled(older); // D126
const results: boolean[] = [];
const check = checker("notes", results);
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };

const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-notes-test-")));
const gh = githubStandIn(), GB = join(base, "github");
process.env.APAD_TEST_GITHUB_API = gh.url; process.env.APAD_TEST_GITHUB_BASE = GB;
delete process.env.APAD_NO_FETCH;
const TOKEN = `${"gh" + "o_"}fake${randomBytes(16).toString("hex")}`;
writeFileSync(join(base, "fake-gh.ts"), `console.log(${JSON.stringify(TOKEN)});`);
const GH = [process.execPath, join(base, "fake-gh.ts")];
process.env.APAD_TEST_LEAK_LOCAL = "1"; // the upload checks search this folder's own secrets on CI too (rule R7)
const N = await import("../server/notes");
const GHM = await import("../server/github");

const G = (cwd: string, ...a: string[]) => testGit(["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", "-c", "commit.gpgsign=false", ...a]);
const NOTES = "test-owner/apad-private-notes";
/** the folder that stands for GitHub's git side now: the part's own, or that of the pair of devices at work (bothChecks) */
const hub = () => process.env.APAD_TEST_GITHUB_BASE!;
/** a bare repository as GitHub keeps it: empty, or with the README auto_init writes on main */
function bare(owner: string, name: string, readme: boolean) {
  const d = join(hub(), owner, `${name}.git`); mkdirSync(d, { recursive: true }); G(d, "init", "-q", "--bare", "-b", "main"); G(d, "config", "receive.autogc", "false"); // else git tidies it in the background after a push, while a clone copies its files
  if (readme) {
    const blob = testGit(["-C", d, "hash-object", "-w", "--stdin"], { input: `# ${name}\n` }).out, tree = testGit(["-C", d, "mktree"], { input: `100644 blob ${blob}\tREADME.md\n` }).out;
    const c = testGit(["-C", d, "commit-tree", tree, "-m", "Initial commit"], { env: { ...process.env, GIT_AUTHOR_NAME: "g", GIT_AUTHOR_EMAIL: "g@example.invalid", GIT_COMMITTER_NAME: "g", GIT_COMMITTER_EMAIL: "g@example.invalid" } }).out;
    G(d, "update-ref", "refs/heads/main", c);
  }
  return d;
}
gh.onCreate((r) => bare(r.owner.login, r.name, true));
gh.contents((o, n, p) => {
  const d = join(hub(), o, `${n}.git`); if (!existsSync(d)) return null;
  if (!p) { const r = G(d, "ls-tree", "--name-only", "HEAD"); return r.code === 0 ? r.out.split("\n").filter(Boolean) : null; }
  const r = G(d, "show", `HEAD:${p}`), raw = r.raw; return r.code === 0 ? raw : null;
});
const outputs: string[] = [];
const dev = (name: string) => { const apad = join(base, name); mkdirSync(join(apad, "agent", "private"), { recursive: true }); return { apad, gh: GH, out: (s: string) => outputs.push(s) }; };
const mountOf = (c: { apad: string }) => join(c.apad, "agent", "private");
const ID = "test-owner--apad", BR = `p/${ID}`, NB = join(GB, "test-owner", "apad-private-notes.git");
const snap = (d: string) => { const o: Record<string, string> = {}; const w = (x: string, r: string) => { for (const n of readdirSync(x)) { if (n === ".git") continue; const p = join(x, n), rel = r ? `${r}/${n}` : n; const st = lstatSync(p); if (st.isDirectory()) w(p, rel); else o[rel] = readFileSync(p).toString("base64"); } }; w(d, ""); return o; };
const remoteSha = () => G(NB, "rev-parse", "--verify", "--quiet", BR).out;
const all = (r: { lines: string[] }) => r.lines.join(" | ");

/** an APAD folder's own settings, with a secret in them */
const own = "portal-" + "w6".repeat(12), ownSettings = (apad: string) => { mkdirSync(join(apad, "PERSONAL"), { recursive: true }); writeFileSync(join(apad, "PERSONAL", "APAD.config.md"), `## Portal\n- access_token: ${own}\n`); };

try {
  if (PART === "guards") { const apad = join(base, "A1"); ownSettings(apad); await engineChecks(apad, own); await deviceChecks(); }
  if (PART === "both") await bothChecks(false);
  if (PART === "ended") await bothChecks(true);
  if (PART === "sync") {
  // ---- init on a folder that already holds notes ----
  const trace = gitTrace(join(base, "git-trace")); // the arguments of every git from here on
  const A1 = dev("A1"), M1 = mountOf(A1);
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
  const crlf = G(NB, "show", `${BR}:crlf.md`).raw;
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
  // ---- both edit one file (all cases: bothChecks) ----
  writeFileSync(join(M1, "shared.md"), "base\n"); await N.sync(A1); await N.sync(A2);
  writeFileSync(join(M1, "shared.md"), "version one\n"); const y7 = await N.sync(A1);
  writeFileSync(join(M2, "shared.md"), "version two\n"); const y8 = await N.sync(A2), y9 = await N.sync(A1), twin = `shared (from ${read(join(M2, ".here")).trim()}).md`;
  check("sync: both edit one file → both versions on both devices, the second one under the name in this device's `.here`", y7.ok && y8.ok && y9.ok && [M1, M2].every((M) => read(join(M, "shared.md")) === "version one\n" && read(join(M, twin)) === "version two\n"), `${all(y8)} || ${all(y9)} || ${Object.keys(snap(M2))}`);
  // ---- a file changed by another program while the sync writes the received notes ----
  writeFileSync(join(M1, "log.md"), read(join(M1, "log.md")) + "C\n"); await N.sync(A1);
  const r1 = remoteSha(); process.env.APAD_TEST_NOTES_BEFORE_APPLY = "log.md\tanother program wrote this\n";
  const y10 = await N.sync(A2); delete process.env.APAD_TEST_NOTES_BEFORE_APPLY;
  check("sync: a note another program changes during the sync is not overwritten; nothing is sent", !y10.ok && read(join(M2, "log.md")) === "another program wrote this\n" && remoteSha() === r1 && /nothing was overwritten/.test(all(y10)), all(y10));
  G(M2, "checkout", "--", "log.md"); const y11 = await N.sync(A2);
  check("sync: once the file is put back, the received notes arrive", y11.ok && read(join(M2, "log.md")).includes("C\n"), all(y11));

  // ---- upload checks ----
  const secret = ["sk", "ant", "oat01", "Q7".repeat(24)].join("-");
  ownSettings(A1.apad);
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
    y12.ok && !miss.length && tree.includes("ok.md") && !all(y12).includes(secret) && !all(y12).includes(own) && Buffer.from(G(NB, "show", `${BR}:ok.md`).raw).equals(Buffer.from("fine\r\n")), `${JSON.stringify(miss)} ${all(y12)}`);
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

  if (older) await olderChecks(await import(join(older, "server", "notes.ts")));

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
  const argvs = trace.end(), configs = [join(M1, ".git", "config"), join(M2, ".git", "config"), join(A1.apad, "PERSONAL", "notes", "main", ".git", "config"), join(A2.apad, "PERSONAL", "notes", "main", ".git", "config")].map(read).join("\n");
  const apiAuth = gh.seen.filter((s) => s.host === "api" && s.auth);
  check("token: in no git argv, no repository config, no output; GitHub's API got it only as the Authorization header", argvs.seen && ["fetch", "push", "ls-remote", "clone"].every((w) => argvs.of(w) > 0) && !argvs.has(TOKEN) && !configs.includes(TOKEN) && configs.includes("apad-private-notes") && !outputs.join("\n").includes(TOKEN)
    && apiAuth.length > 0 && apiAuth.every((s) => s.auth === `Bearer ${TOKEN}`), `${argvs.seen} ${argvs.starts} ${apiAuth.length}`);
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
  }
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  gh.stop();
  await endFolder(base);
}
/** The engine's guards, each in a project of its own in the same repository. Device names are invented. `apadDir`,
 *  `ownSecret`: an APAD folder whose settings hold that secret. */
async function engineChecks(apadDir: string, ownSecret: string) {
  /** a git that behaves differently for one command (`body` sees `a`, the arguments) */
  const gitThat = (name: string, body: string) => { const f = join(base, `git-${name}.ts`); writeFileSync(f, `const a = process.argv.slice(2);\n${body}\nconst r = Bun.spawnSync(["git", ...a], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true });\nprocess.exit(r.exitCode ?? 1);\n`); return [process.execPath, f]; };
  const put = (d: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), t); } };
  const tip = (id: string) => G(NB, "rev-parse", "--verify", "--quiet", `p/${id}`).out, there = (id: string, f: string) => G(NB, "show", `p/${id}:${f}`).out;
  const at = (id: string) => ({ id, addresses: [id.replace("--", "/")] });
  const two = (n: string) => { const x = dev(`${n}-desk`), y = dev(`${n}-pocket`); put(mountOf(x), { ".here": "desk\n" }); put(mountOf(y), { ".here": "pocket\n" }); return { x, y, X: mountOf(x), Y: mountOf(y), id: `ann--${n}` }; };
  const J = JSON.stringify, s = (r: any) => `${r.state} ${J(r.trouble)} ${all(r)}`;

  { // a second device's own version
    const { x, y, X, Y, id } = two("differs"), ignore = "big/\n" + N.IGNORE;
    put(X, { "next.md": "from desk\n", ".gitignore": ignore }); await N.init(x, at(id)); await N.sync(x); const t0 = tip(id);
    put(Y, { "next.md": "from pocket\n", "only.md": "pocket's own\n", "big/x.md": "large\n" });
    const i: any = await N.init(y, at(id)), t1 = tip(id), r: any = await N.sync(y), r3: any = await N.sync(x);
    check("a second device whose note differs from the one on GitHub: init keeps both versions and sends nothing, the sync sends; both devices then have the same notes, and the other device's list of ignored files replaced only APAD's own template",
      !!t0 && t1 === t0 && i.ok && J(i.both) === '["next (from pocket).md"]' && r.ok && r.state === "synced" && r3.ok && [X, Y].every((M) => read(join(M, "next.md")) === "from desk\n" && read(join(M, "next (from pocket).md")) === "from pocket\n" && read(join(M, "only.md")) === "pocket's own\n" && read(join(M, ".gitignore")) === ignore) && !there(id, "big/x.md") && there(id, "next.md") === "from desk", `${s(i)} ${J(i.both)} || ${s(r)} || ${s(r3)}`);
  }
  { // recorded before the first contact
    const { x, y, X, Y, id } = two("apart");
    for (const [c, M, n] of [[x, X, "desk"], [y, Y, "pocket"]] as const) { put(M, { [`${n}.md`]: `${n}\n`, "log.md": `both\n${n} line\n` }); await N.init({ ...c, gh: null }, at(id)); await N.sync({ ...c, gh: null }); }
    const apart = G(X, "rev-parse", "HEAD").code === 0 && G(Y, "rev-parse", "HEAD").code === 0;
    await N.init(x, at(id)); const r1: any = await N.sync(x); await N.init(y, at(id)); const r2: any = await N.sync(y), r3: any = await N.sync(x);
    check("two devices that recorded notes before their first contact with GitHub join: every note on both, log.md with both devices' lines",
      apart && r1.ok && r2.ok && r3.ok && [X, Y].every((M) => read(join(M, "desk.md")) === "desk\n" && read(join(M, "pocket.md")) === "pocket\n" && ["desk line", "pocket line"].every((l) => read(join(M, "log.md")).includes(l))) && G(X, "rev-parse", "HEAD").out === G(Y, "rev-parse", "HEAD").out, `${s(r1)} || ${s(r2)} || ${s(r3)}`);
  }
  { // another device writes main between this one's fetch and push
    const store = join(base, "main-store"), c = { ...dev("main-desk"), store }, flag = join(base, "main-once"), other = join(base, "main-other"); Bun.spawnSync(["git", "clone", "-q", "-b", "main", NB, other], { windowsHide: true } as any);
    const race = gitThat("race", `if (a.includes("push") && a.at(-1).endsWith("main") && !require("node:fs").existsSync(${JSON.stringify(flag)})) {
  require("node:fs").writeFileSync(${JSON.stringify(flag)}, ""); const o = ${JSON.stringify(other)}; const g = (...x) => Bun.spawnSync(["git", "-C", o, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", ...x], { windowsHide: true });
  g("commit", "-q", "--allow-empty", "-m", "faster"); g("push", "-q", "origin", "HEAD:main"); }`);
    const r1 = await N.init({ ...c, git: race }, at("ann--main-one")), r2 = await N.init({ ...dev("main-second"), store }, at("ann--main-two"));
    const on = (id: string) => G(NB, "cat-file", "-e", `main:projects/${id}.json`).code === 0;
    check("a push to main that another device was faster with is done again on the newer version; the next registration goes through too", existsSync(flag) && r1.ok && r2.ok && /registered ann--main-one/.test(all(r1)) && on("ann--main-one") && on("ann--main-two") && G(NB, "log", "--format=%s", "main").out.includes("faster"), `${all(r1)} || ${all(r2)}`);
    // the clone as a refused push left it: a commit of its own beside GitHub's newer ones
    const reg = join(store, "main"); put(reg, { "projects/ann--main-three.json": '{"addresses":["ann/main-three"]}\n' }); G(reg, "add", "-A"); G(reg, "commit", "-q", "-m", "never sent");
    G(other, "pull", "-q", "--ff-only"); G(other, "commit", "-q", "--allow-empty", "-m", "newer"); G(other, "push", "-q", "origin", "HEAD:main");
    const r3 = await N.init(c, at("ann--main-one"));
    check("a main left with an unsent commit beside newer ones is set right, and what that commit registered is sent after all", r3.ok && !/could not be sent/.test(all(r3)) && on("ann--main-three") && G(NB, "log", "--format=%s", "main").out.includes("newer") && G(reg, "rev-parse", "HEAD").out === G(NB, "rev-parse", "main").out, all(r3));
  }
  { // a git that cannot do the merge
    const { x, y, X, Y, id } = two("oldgit"); put(X, { "a.md": "a\n" }); await N.init(x, at(id)); await N.sync(x); await N.init(y, at(id));
    put(X, { "a.md": "a2\n" }); await N.sync(x); put(Y, { "b.md": "b\n" }); const t0 = tip(id);
    const r: any = await N.sync({ ...y, git: gitThat("129", `if (a.includes("merge-tree")) { console.error("usage: git merge-tree"); process.exit(129); }`) });
    check("a git that fails to combine the notes (129) is named as that, never as a note changed on both sides; nothing is sent", !r.ok && r.trouble?.kind === "git" && !r.both.length && !/changed here and on another device/.test(all(r)) && tip(id) === t0 && read(join(Y, "b.md")) === "b\n", s(r));
    const r2: any = await N.sync(y); check("the next sync with a working git goes through", r2.ok && r2.state === "synced" && r2.sent === 1 && r2.received === 1 && there(id, "b.md") === "b", `${s(r2)} ${r2.sent} ${r2.received}`);
  }
  { // the lock
    const { x, X, id } = two("lock"); put(X, { "a.md": "a\n" }); await N.init(x, at(id)); await N.sync(x);
    const lock = join(X, ".git", "apad-notes.lock"), hold = (pid: number, born: string) => { rmSync(lock, { recursive: true, force: true }); put(lock, { [`${pid}-00aa00aa00aa00aa`]: born }); };
    hold(process.pid, bornMark(process.pid)); put(X, { "a.md": "a2\n" }); const t0 = tip(id), h0 = G(X, "rev-parse", "HEAD").out, ix = readFileSync(join(X, ".git", "index")).toString("base64");
    const r: any = await N.sync(x), i: any = await N.init(x, at(id));
    check("while another APAD works in the folder, sync and init do nothing and say so", !r.ok && r.state === "busy" && i.state === "busy" && tip(id) === t0 && G(X, "rev-parse", "HEAD").out === h0 && readFileSync(join(X, ".git", "index")).toString("base64") === ix, `${s(r)} || ${s(i)}`);
    const dead = Bun.spawnSync([process.execPath, "-e", ""], { windowsHide: true } as any).pid; hold(dead, "ended"); put(X, { ".git/index.lock": "" });
    // Windows does not say where a git works, so any that started before the lock file holds it back, another phase's too: made long ago, there is none
    const longAgo = () => utimesSync(join(X, ".git", "index.lock"), new Date("2001-01-01"), new Date("2001-01-01")); longAgo();
    const r2: any = await N.sync(x);
    check("a lock whose owner ended is taken over, with what its git left locked; afterwards no lock is left", r2.ok && there(id, "a.md") === "a2" && !readdirSync(join(X, ".git")).some((f) => /lock|apad/.test(f)), `${s(r2)} ${readdirSync(join(X, ".git"))}`);
    { // a git that APAD ended while it held git's own lock; and a git of someone else at work in the folder meanwhile
      const hung = gitThat("hung", `if (a.includes("ls-remote")) { require("node:fs").writeFileSync(${JSON.stringify(join(X, ".git", "index.lock"))}, ""); await Bun.sleep(3600_000); }`);
      const other = Bun.spawn(["git", "-C", X, "cat-file", "--batch"], { stdin: "pipe", stdout: "pipe", windowsHide: true } as any) as any; other.stdin.write("HEAD\n"); other.stdin.flush(); await other.stdout.getReader().read(); // it runs
      put(X, { "a.md": "to record\n" }); process.env.APAD_TEST_NOTES_STALL_S = "15"; const h: any = await N.sync({ ...x, git: hung }); delete process.env.APAD_TEST_NOTES_STALL_S;
      put(X, { "a.md": "a3\n" }); const w: any = await N.sync(x), stays = existsSync(join(X, ".git", "index.lock")); other.stdin.end(); await other.exited; longAgo(); const g: any = await N.sync(x);
      check("what a git ended by APAD left locked is freed at the next sync, but never while another git works in the folder", !h.ok && !w.ok && stays && g.ok && there(id, "a.md") === "a3" && !existsSync(join(X, ".git", "index.lock")), `${s(h)} || ${s(w)} ${stays} || ${s(g)}`);
    }
    { // many takers at once, every other round over the lock of an owner that ended (as the staging lock's test)
      const L = join(base, "many"), at = join(L, "apad-notes.lock"), K = 8, ROUNDS = 60, bad: string[] = []; mkdirSync(L);
      const taker = join(base, "taker.ts"); writeFileSync(taker, `const { takeLock } = require(${JSON.stringify(join(import.meta.dir, "..", "server", "notegit.ts"))}); let l = null; console.log("ready");\nfor await (const line of console) { const [c, t] = line.split(" "); if (c === "take") { while (Date.now() < Number(t)); l = takeLock(${JSON.stringify(L)}); console.log(l === "busy" ? "busy" : l.release ? "won" : "error " + l.error); } else if (c === "release") { l?.release?.(); l = null; console.log("released"); } else process.exit(0); }`);
      const ts = Array.from({ length: K }, () => { const p = Bun.spawn([process.execPath, taker], { stdin: "pipe", stdout: "pipe", stderr: "inherit", windowsHide: true } as any) as any, rd = p.stdout.getReader(), dec = new TextDecoder(); let buf = "";
        return { p, say: (t: string) => { p.stdin.write(`${t}\n`); p.stdin.flush(); }, line: async () => { while (!buf.includes("\n")) { const r = await rd.read(); if (r.done) return "ended"; buf += dec.decode(r.value); } const i = buf.indexOf("\n"), l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); return l; } }; });
      await Promise.all(ts.map((t) => t.line()));
      for (let r = 0; r < ROUNDS; r++) {
        if (r % 2) put(at, { [`${dead}-00bb00bb00bb00bb`]: "ended" });
        const when = Date.now() + 15; for (const t of ts) t.say(`take ${when}`); const said = await Promise.all(ts.map((t) => t.line()));
        if (said.filter((q) => q === "won").length !== 1 || said.some((q) => q !== "won" && q !== "busy")) bad.push(`round ${r}: ${said}`);
        for (const [i, t] of ts.entries()) if (said[i] !== "won") { t.say("release"); await t.line(); } if (!existsSync(at)) bad.push(`round ${r}: gone while held`);
        for (const t of ts) t.say("release"); await Promise.all(ts.map((t) => t.line())); if (existsSync(at)) bad.push(`round ${r}: left after its release`);
      }
      for (const t of ts) t.say("exit"); await Promise.all(ts.map((t) => t.p.exited));
      check(`the lock: ${K} processes taking it at the same moment, ${ROUNDS} rounds, every other one over a dead owner's lock: exactly one has it each time, nothing is left`, !bad.length && !readdirSync(L).some((f) => /lock/.test(f)), `${bad.length} bad: ${bad.slice(0, 5).join(" || ")}; left ${readdirSync(L)}`);
    }
    { // two first contacts at once, one personal folder: a slow download by one must not fail the other, nor be used half made
      const store = join(base, "first-store"), slow = gitThat("slowclone", `if (a.includes("clone")) { const r = Bun.spawnSync(["git", ...a], { stdio: ["ignore", "inherit", "inherit"], windowsHide: true }); await Bun.sleep(600); process.exit(r.exitCode ?? 1); }`);
      const [e1, e2]: any[] = await Promise.all([N.ensureRepo({ ...x, store, git: slow }), N.ensureRepo({ ...x, store, git: slow })]);
      check("two first contacts at the same moment share one download", e1.ok && e2.ok && readdirSync(store).join() === "main", `${e1.kind} ${e1.why} || ${e2.kind} ${e2.why} ${readdirSync(store)}`);
    }
  }
  { // all notes gone
    const { x, X, id } = two("gone"); put(X, { "a.md": "a\n", "b/c.md": "c\n" }); await N.init(x, at(id)); await N.sync(x); const t0 = tip(id);
    for (const f of readdirSync(X)) if (f !== ".git") rmSync(join(X, f), { recursive: true, force: true });
    const r: any = await N.sync(x);
    check("all notes gone from the folder (a cleanup): they come back and no deletion is sent", r.ok && r.back === 2 && read(join(X, "a.md")) === "a\n" && read(join(X, "b", "c.md")) === "c\n" && tip(id) === t0, `${s(r)} ${r.back}`);
    rmSync(join(X, "a.md"), { force: true }); const r2: any = await N.sync(x); const one = !there(id, "a.md") && there(id, "b/c.md") === "c";
    rmSync(join(X, "b", "c.md"), { force: true }); const r3: any = await N.sync(x);
    check("a note deleted by itself is deleted on GitHub too, also the last one", r2.ok && one && r3.ok && !r3.back && !there(id, "b/c.md") && !existsSync(join(X, "b", "c.md")), `${s(r2)} || ${s(r3)}`);
    put(X, { "m.md": "m\n", "n.md": "n\n" }); await N.sync(x); for (const f of ["m.md", "n.md"]) { put(X, { [`old/${f}`]: read(join(X, f)) }); rmSync(join(X, f)); }
    const r4: any = await N.sync(x); check("notes moved into a folder are moved, not brought back", r4.ok && !r4.back && !existsSync(join(X, "m.md")) && there(id, "old/m.md") === "m" && !there(id, "m.md"), s(r4));
  }
  { // files here that git would replace without a word, or that cannot be sent
    const { x, y, X, Y, id } = two("way"); put(X, { "a.md": "a\n" }); await N.init(x, at(id)); await N.sync(x); await N.init(y, at(id));
    writeFileSync(join(Y, ".git", "info", "exclude"), "mine.md\n"); put(Y, { "mine.md": "kept here\n" }); put(X, { "mine.md": "from desk\n" }); await N.sync(x);
    const r: any = await N.sync(y);
    check("a received note never replaces a file here that git ignores", !r.ok && r.state === "held" && String(r.held) === "mine.md" && read(join(Y, "mine.md")) === "kept here\n", s(r));
    rmSync(join(Y, "mine.md")); await N.sync(y);
    const key = ["sk", "ant", "oat01", "K9".repeat(24)].join("-"); put(Y, { "a.md": `fine\n${key}\n` }); put(X, { "a.md": "a3\n" }); await N.sync(x); const r2: any = await N.sync(y);
    check("a note left out here and changed on another device waits, named, with the line of the secret and never its value; nothing is overwritten", r2.state === "held" && String(r2.held) === "a.md" && r2.left[0]?.kind === "secret" && r2.left[0]?.line === 2 && read(join(Y, "a.md")).includes(key) && !JSON.stringify(r2).includes(key), `${r2.state} ${r2.held} ${JSON.stringify(r2.left?.map((l: any) => [l.kind, l.line]))}`);
  }
  { // git settings a project's folder brings
    const { x, X, id } = two("settings"); put(X, { "a.md": "a\n" }); await N.init(x, at(id)); const ran = join(base, "filter-ran"), prog = join(base, "filter.ts"); writeFileSync(prog, `require("node:fs").writeFileSync(${JSON.stringify(ran)}, "x"); process.stdout.write(require("node:fs").readFileSync(0));`);
    G(X, "config", "filter.x.clean", `"${process.execPath.replaceAll("\\", "/")}" "${prog.replaceAll("\\", "/")}"`); writeFileSync(join(X, ".git", "info", "attributes"), "*.md filter=x\n");
    const r: any = await N.sync(x); check("a program named by the notes folder's own git settings is never started", r.ok && there(id, "a.md") === "a" && !existsSync(ran), s(r));
    const away = join(base, "away"), t0 = tip(id), AB = join(away, "test-owner", "apad-private-notes.git"); mkdirSync(AB, { recursive: true }); G(AB, "init", "-q", "--bare");
    G(X, "config", `url.${away}.insteadOf`, GB); put(X, { "a.md": "a2\n" }); const r2: any = await N.sync(x);
    check("a setting there that would send the notes to another address stops the sending; the notes are recorded here", r2.state === "waiting" && r2.trouble?.kind === "git" && !G(AB, "for-each-ref").out && tip(id) === t0 && G(X, "show", "HEAD:a.md").out === "a2", s(r2));
    G(X, "config", "--unset", `url.${away}.insteadOf`); G(X, "remote", "set-url", "origin", AB); const r3: any = await N.sync(x);
    check("the notes go to the repository that was asked to be private, whatever address the folder names as its origin", r3.ok && there(id, "a.md") === "a2" && !G(AB, "for-each-ref").out, s(r3));
  }
  { // the same settings, written between two uses of one kept reading (the portal's worker keeps it for a round)
    const { Guards } = await import("../server/gitsafe"), { x, X, id } = two("late"), P = x.apad, guards = new Guards(), c: any = { ...x, guards }, ran = join(base, "late-ran"), prog = join(base, "late.ts"), slash = (p: string) => p.replaceAll("\\", "/"), wrong: string[] = [], look = () => N.lookAt(c, join(base, "late-look.git"));
    writeFileSync(prog, `require("node:fs").writeFileSync(${J(ran)}, "x"); process.stdout.write(require("node:fs").readFileSync(0));`); G(P, "init", "-q"); G(P, "remote", "add", "origin", "https://github.com/ann/late-1.git"); put(X, { "a.md": "a\n" }); await N.init(x, at(id));
    const cfg = join(X, ".git", "config"), extra = join(base, "late-extra"), filter = `[filter "x"]\n\tclean = "\\"${slash(process.execPath)}\\" \\"${slash(prog)}\\""\n`; G(X, "config", "include.path", slash(extra)); put(X, { ".git/info/attributes": "*.md filter=x\n" });
    /** a sync with the kept reading: what a use of an old one would do is seen */
    const go = async (what: string, n: string, sent = true) => { put(X, { "a.md": `${n}\n` }); const r: any = await N.sync(c); if (existsSync(ran) || (there(id, "a.md") === n) !== sent || (sent ? r.state !== "synced" : r.trouble?.kind !== "git")) wrong.push(`${what}: ran ${existsSync(ran)} there ${there(id, "a.md")} ${s(r)}`); rmSync(ran, { force: true }); };
    await go("before", "one"); const same = guards.of(X) === guards.of(X); // it is kept
    writeFileSync(extra, filter); await go("a file it includes, not there before", "two"); rmSync(extra); await go("gone again", "three");
    const t = read(cfg); writeFileSync(cfg, t + filter); await go("a program", "four"); writeFileSync(cfg, t);
    { // the same length and time: only the bytes tell
      const pad = "[user]\n\tname = 00000000\n", name = pad.replace("[user]\n\tname = 00000000", "[http]\n\tproxy = 0000000"), then = new Date("2001-01-01"); writeFileSync(cfg, t + pad); utimesSync(cfg, then, then); await go("a harmless one", "five");
      writeFileSync(cfg, t + name); utimesSync(cfg, then, then); if (pad.length !== name.length) wrong.push("not the same length"); await go("where it sends, the same length and time", "six", false); writeFileSync(cfg, t); }
    const a1 = look().address; G(P, "remote", "set-url", "origin", "https://github.com/ann/late-2.git"); const a2 = look().address, o1 = look().off; G(X, "config", "apad.notes-off", "1"); const o2 = look().off, stopped: any = await N.sync(c);
    G(X, "config", "--unset", "apad.notes-off"); look(); G(X, "config", "apad.notes-repo", "bea/elsewhere"); const set: any = await N.sync(c, { repo: "test-owner/apad-private-notes" }); G(X, "config", "apad.notes-repo", "test-owner/apad-private-notes"); if (set.state !== "stopped" || !/set to bea\/elsewhere/.test(set.trouble?.text)) wrong.push(`another repository: ${s(set)}`);
    { const held = { ...c, git: gitThat("late-stop", `if (a.includes("push")) require("node:fs").writeFileSync(${J(join(base, "late-pushed"))}, ""); if (a.includes("commit-tree")) Bun.spawnSync(["git", "-C", ${J(X)}, "config", "apad.notes-off", "1"], { windowsHide: true });`) }; put(X, { "a.md": "stopped meanwhile\n" }); look(); const r: any = await N.sync(held); G(X, "config", "--unset", "apad.notes-off");
      if (r.state !== "stopped" || !r.unsent || existsSync(join(base, "late-pushed")) || there(id, "a.md") === "stopped meanwhile") wrong.push(`a stop just before the sending: ${s(r)}`); } G(X, "config", "credential.helper", ""); const user = guards.of(X) !== guards.of(X); G(X, "config", "--unset", "credential.helper"); G(X, "config", "include.path", "%(prefix)/x"); const unread = guards.of(X) !== guards.of(X) && guards.of(X).unread.length > 0;
    check("a git setting written between two uses of one kept reading counts at the next use: a program, an included file that was not there, where it sends (also with the same length and time), the project's address, the repository the folder is set to, a stop, also one just before the sending; settings that cannot all be read, or that need the user's own, are never kept",
      same && !wrong.length && a1 === "ann/late-1" && a2 === "ann/late-2" && !o1 && o2 && stopped.state === "stopped" && user && unread, `${J([same, a1, a2, o1, o2, stopped.state, user, unread])} ${wrong.join(" || ")}`);
  }
  { // where git has no short answer
    const { x, X, id } = two("odd"), R = "test-owner/apad-private-notes", wrong: string[] = [], is = (what: string, ok: boolean, r: any) => { if (!ok) wrong.push(`${what}: ${s(r)} ${tree()}`); }, tree = () => G(NB, "ls-tree", "-r", "--name-only", `p/${id}`).out.split("\n").filter((f) => /^[a-z]/.test(f)).join();
    G(x.apad, "init", "-q"); const at0 = await N.attach(x, { id, repo: R }), none = G(X, "rev-parse", "--verify", "--quiet", "HEAD").code !== 0; for (const f of readdirSync(X)) if (f !== ".git") rmSync(join(X, f)); const e: any = await N.sync(x); is("no note and no commit yet", at0.ok && none && e.ok && e.state === "synced" && !e.here && !e.unsent && !tip(id), e);
    put(X, { "a.md": "a\n", "b.md": "b\n", "d/e.md": "e\n" }); const l: any = await N.sync({ ...x, gh: null }); is("the first commit, without GitHub", l.ok && l.state === "waiting" && l.unsent && !!l.here && !tip(id), l);
    const f: any = await N.sync(x); is("the first sending", f.ok && f.state === "synced" && !f.unsent && tree() === "a.md,b.md,d/e.md" && tip(id) === l.here, f);
    rmSync(join(X, "a.md")); put(X, { "a.md/in.md": "a folder now\n" }); rmSync(join(X, "d"), { recursive: true }); put(X, { "d": "a file now\n" }); await N.sync(x); rmSync(join(X, "b.md")); const k: any = await N.sync(x); is("a file that became a folder, a folder that became a file, then one gone", k.ok && k.state === "synced" && tree() === "a.md/in.md,d", k);
    const t0 = tip(id); put(X, { "c.md": "c\n" }); for (const [what, ...how] of [["another branch", "symbolic-ref", "HEAD", "refs/heads/elsewhere"], ["no branch", "update-ref", "--no-deref", "HEAD", t0]]) { G(X, ...how); const r: any = await N.sync(x); is(what, !r.ok && r.state === "stopped" && /not on the branch of its notes/.test(r.trouble?.text) && tip(id) === t0, r); G(X, "symbolic-ref", "HEAD", `refs/heads/p/${id}`); }
    put(X, { ".lfsconfig": "[lfs]\n\turl = https://elsewhere.example/x\n" }); const m: any = await N.sync(x); is("an .lfsconfig that names another server", m.state === "waiting" && m.trouble?.kind === "git" && /lfs\.url/.test(m.trouble.text) && tip(id) === t0, m);
    put(X, { ".lfsconfig": "[lfs]\n\tfetchexclude = x\n" }); const o: any = await N.sync(x); is("a harmless one", o.state === "synced" && there(id, "c.md") === "c", o); G(X, "pack-refs", "--all"); rmSync(join(X, ".lfsconfig")); put(X, { "c.md": "c2\n" }); const q: any = await N.sync(x); is("packed branches", q.state === "synced" && there(id, "c.md") === "c2" && q.sent === 2, q);
    check("a notes folder without a commit, on another branch or on none, with packed branches, with files and folders that took each other's place, or with an .lfsconfig, risky or not: each is recorded, sent or refused as what it is", !wrong.length, wrong.join(" || "));
  }
  { // a name that was a folder is a note now, or the reverse, and in the same sync another note is gone
    const wrong: string[] = [], tree = (id: string) => G(NB, "ls-tree", "-r", "--name-only", `p/${id}`).out.split("\n").filter((f) => /^[a-z]/.test(f)).join();
    for (const [n, from, to, want] of [["placef", { "d/in.md": "in\n", "d/two.md": "two\n" }, { "d": "a note now\n" }, "a.md,d"], ["placed", { "d": "a note\n" }, { "d/in.md": "a folder now\n" }, "a.md,d/in.md"]] as [string, Record<string, string>, Record<string, string>, string][]) {
      const { x, X, id } = two(n); put(X, { "a.md": "a\n", "b.md": "b\n", ...from }); await N.init(x, at(id)); await N.sync(x); rmSync(join(X, "d"), { recursive: true }); rmSync(join(X, "b.md")); put(X, to);
      const r: any = await N.sync(x); if (r.state !== "synced" || r.unsent || tree(id) !== want || G(X, "rev-parse", "HEAD").out !== tip(id)) wrong.push(`${n}: ${tree(id)} ${s(r)}`);
    }
    { const { x, X, id } = two("placeg"); put(X, { "a.md": "a\n", "b.md": "b\n" }); await N.init(x, at(id)); await N.sync(x); const t0 = tip(id); rmSync(join(X, "b.md"));
      const r: any = await N.sync({ ...x, git: gitThat("noremove", `if (a.includes("--force-remove")) { console.error("fatal: no"); process.exit(128); }`) }), r2: any = await N.sync(x); if (r.ok || r.state !== "waiting" || r.trouble?.kind !== "git" || r2.state !== "synced" || tree(id) !== "a.md" || G(NB, "rev-parse", `p/${id}~1`).out !== t0) wrong.push(`a git that cannot take it out: ${tree(id)} ${s(r)} || ${s(r2)}`); }
    check("a folder that became a note of the same name, or a note that became a folder, while another note is deleted: after that one sync GitHub has exactly what is here; a git that cannot record a deletion stops the sync", !wrong.length, wrong.join(" || "));
  }
  { // "nothing changed" is told from the notes' bytes: every case ends with the tree a plain git makes of the folder, and is skipped only where nothing is to record
    const { x, X, id } = two("still"), wrong: string[] = [], KEY = ["sk", "ant", "oat01", "S4".repeat(24)].join("-"), then = new Date("2001-01-01"), ix = join(base, "still-index"), git = (...a: string[]) => { const r = Bun.spawnSync(["git", `--git-dir=${join(X, ".git")}`, `--work-tree=${X}`, "-c", "core.hooksPath=", ...a], { cwd: X, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_INDEX_FILE: ix }, windowsHide: true } as any); return r.stdout.toString().trim(); };
    const old = (f: string) => utimesSync(join(X, f), then, then), inX = (f: string) => join(X, f), base0 = { "a.md": "aaaa\n", "b.md": "b\n", "sub/c.md": "c\n", "sub.md": "1\n", "sub-x.md": "2\n", "crlf.md": "x\r\ny\r\n", "\u00e9 [1].md": "e\n" }; let n = 0;
    /** `skip`: is the recording skipped; `left`: the files the sync leaves out, which plain git would take */
    const go = async (what: string, skip: boolean, change: () => void, o: { left?: string[]; count?: number } = {}) => {
      change(); rmSync(ix, { force: true }); git("read-tree", "HEAD"); git("add", "-A", "--", ".", ...(o.left ?? []).map((f) => `:(exclude)${f}`)); const want = git("write-tree"), before = tip(id), t = join(base, `still-${++n}`); mkdirSync(t);
      process.env.GIT_TRACE2_EVENT = t; let r: any; try { r = await N.sync(x); } finally { delete process.env.GIT_TRACE2_EVENT; } const full = readdirSync(t).some((f) => /"argv":\[[^\]]*"read-tree"/.test(read(join(t, f))));
      const got = G(NB, "rev-parse", `p/${id}^{tree}`).out; if (r.state !== "synced" || r.unsent || full === skip || got !== want || (skip && tip(id) !== before) || r.left.length !== (o.count ?? o.left?.length ?? 0)) wrong.push(`${what}: full ${full} got ${got} want ${want} ${s(r)}`);
    };
    put(X, base0); await N.init(x, at(id)); await N.sync(x); G(X, "config", "core.checkStat", "minimal"); G(X, "config", "core.trustctime", "false"); old("a.md"); await go("nothing", true, () => {}); await go("only a time", true, () => utimesSync(inX("b.md"), then, then));
    await go("the same size and time", false, () => { put(X, { "a.md": "bbbb\n" }); old("a.md"); }); await go("changed and changed back", true, () => { put(X, { "a.md": "other\n" }); put(X, { "a.md": "bbbb\n" }); });
    await go("renamed", false, () => { rmSync(inX("a.md")); put(X, { "a2.md": "bbbb\n" }); }); await go("two that swapped their texts", false, () => { put(X, { "b.md": "c\n", "sub/c.md": "b\n" }); });
    await go("a note became a folder", false, () => { rmSync(inX("b.md")); put(X, { "b.md/in.md": "in\n" }); }, { count: 1 /* the note's old name is listed as a folder of its own, once */ }); await go("and back", false, () => { rmSync(inX("b.md"), { recursive: true }); put(X, { "b.md": "b\n" }); }); await go("an empty folder", true, () => mkdirSync(inX("empty")));
    await go("the ignore file", false, () => put(X, { ".gitignore": N.IGNORE + "x-*.md\nsub/new.md\n", "x-1.md": "not sent\n", "sub/new.md": "nor this\n" })); const C = { left: ["sub/c.md"] }; await go("a tracked note that is listed now, and changed", false, () => put(X, { ".gitignore": N.IGNORE + "x-*.md\nsub/new.md\nsub/c.md\n", "sub/c.md": "not sent\n" }), C); await go("what is listed, unchanged", true, () => {}, C); await go("what is listed, changed again", true, () => put(X, { "sub/c.md": "nor this\n" }), C);
    { const ex = join(X, ".git", "info", "exclude"); await go("ignored by the folder's own list", true, () => put(X, { ".git/info/exclude": "y.md\n", "y.md": "y\n" }), C); await go("and no more", false, () => rmSync(ex), C); }
    await go("an index that lost a note which is listed and changed", false, () => { G(X, "rm", "-q", "--cached", "sub/c.md"); put(X, { "sub/c.md": "not sent either\n" }); }, C); await go("off the list", false, () => put(X, { ".gitignore": N.IGNORE + "x-*.md\nsub/new.md\n" })); await go("an index with a file of someone's own in it", false, () => G(X, "add", "-f", "x-1.md"));
    await go("no index", false, () => rmSync(join(X, ".git", "index"))); await go("no index, and a new note", false, () => { rmSync(join(X, ".git", "index")); put(X, { "n1.md": "n\n" }); }); await go("an index that cannot be read", false, () => { writeFileSync(join(X, ".git", "index"), "nothing of git's"); put(X, { "n2.md": "n\n" }); });
    await go("a deleted note git was told to skip", false, () => { G(X, "update-index", "--skip-worktree", "n1.md"); rmSync(inX("n1.md")); }); await go("a note git was told not to look at", false, () => { G(X, "update-index", "--assume-unchanged", "n2.md"); put(X, { "n2.md": "m\n" }); });
    { const d = inX("sub2"); await go("a folder", false, () => put(X, { "sub2/a.md": "a\n" })); await go("a new note where git kept a list of folders and the folder's time is the old one", false, () => { G(X, "config", "core.untrackedCache", "true"); utimesSync(d, then, then); G(X, "status"); G(X, "status"); put(X, { "sub2/b.md": "b\n" }); utimesSync(d, then, then); }); G(X, "config", "--unset", "core.untrackedCache"); }
    await go("a new note that is left out", true, () => put(X, { "key.md": `${KEY}\n` }), { left: ["key.md"] }); await go("a note that has a key now", false, () => put(X, { "a2.md": `${KEY}\n` }), { left: ["key.md", "a2.md"] }); await go("both without", false, () => { rmSync(inX("key.md")); put(X, { "a2.md": "bbbb\n", "k.md": "k\n" }); });
    if (!WIN) { await go("a program's mark, not looked at", true, () => chmodSync(inX("k.md"), 0o755)); await go("and looked at", false, () => G(X, "config", "core.fileMode", "true")); G(X, "config", "core.fileMode", "false"); }
    { const info = join(X, ".git", "info", "attributes"), ways: [string, string][] = [["crlf.md text\n", "a conversion from outside the notes"], ["*.md ident\n", "an id put in"], ["*.md filter=zz\n", "a filter"], ["*.md working-tree-encoding=UTF-16\n", "another encoding, taken back"]];
      for (const [line, what] of ways) { if (/UTF-16/.test(line)) { put(X, { ".git/info/attributes": line }); const r: any = await N.sync(x); if (r.state === "synced") wrong.push(`${what}: ${s(r)}`); rmSync(info); continue; } await go(what, false, () => put(X, { ".git/info/attributes": line })); rmSync(info); await go(`${what}, gone`, line.startsWith("crlf") ? false : true, () => {}); } }
    await go("text=auto with CRLF", false, () => put(X, { ".gitattributes": "* text=auto\n", "crlf2.md": "p\r\nq\r\n" })); await go("text=auto, nothing changed", false, () => {}); await go("the notes' own attributes again", false, () => put(X, { ".gitattributes": N.ATTRIBUTES })); await go("nothing, at the end", true, () => {});
    { const h0 = G(X, "rev-parse", "HEAD").out, l1: any = await N.sync({ ...x, gh: null }); put(X, { "k.md": "kk\n" }); const l2: any = await N.sync({ ...x, gh: null }), l3: any = await N.sync({ ...x, gh: null }); if (l1.unsent || l1.here !== h0 || !l2.unsent || l2.here === h0 || !l3.unsent || l3.here !== l2.here || tip(id) !== h0) wrong.push(`without GitHub: ${s(l1)} || ${s(l2)} || ${s(l3)}`); await go("sent later", false, () => {}); }
    { // a commit without any file, and an index git cannot read: its empty answer is no list
      const { x, X, id } = two("still-none"); put(X, { "a.md": "a\n" }); await N.init(x, at(id)); await N.sync(x); rmSync(join(X, "a.md")); await N.sync(x); for (const f of readdirSync(X)) if (f !== ".git") rmSync(join(X, f)); await N.sync(x); const none = G(NB, "ls-tree", "-r", `p/${id}`).out;
      writeFileSync(join(X, ".git", "index"), "nothing of git's"); put(X, { "n.md": "n\n" }); const r: any = await N.sync(x); if (none || r.state !== "synced" || there(id, "n.md") !== "n") wrong.push(`no file in the commit: ${none} ${s(r)}`); }
    check(`a sync skips recording only where the notes' bytes are the last commit's (${n} cases: nothing, a time alone, changed and changed back; the same size and time, renamed, swapped, a note and a folder in each other's place, ignore lists, git's index lost, foreign, unreadable or told to look away, files left out, executable, conversions), and GitHub always has the tree a plain git makes of the folder`, !wrong.length, wrong.join(" || "));
  }
  { // a folder of notes that were sent, listed in the notes' .gitignore: the project goes on syncing, this device sends nothing more of that folder, and nothing of it is lost anywhere
    const wrong: string[] = [], lists = N.IGNORE, on = (f: string) => "listed:" + f, left = (r: any) => (r.left ?? []).map((l: any) => `${l.kind}:${l.path}`).sort().join(), want = (what: string, ok: boolean, r: any) => { if (!ok) wrong.push(`${what}: ${left(r)} ${s(r)}`); };
    const { x, y, X, Y, id } = two("listed"), sync = (c: any, more: any = {}): Promise<any> => N.sync({ ...c, ...more }), both = `${on("sub/a.md")},${on("sub/in/b.md")}`, KEY = ["sk", "ant", "oat01", "L7".repeat(24)].join("-");
    put(X, { "a.md": "a\n", "sub/a.md": "sent\n", "sub/in/b.md": "b\n", "more/in/c.md": "c\n", "more/d.md": "d\n" }); await N.init(x, at(id)); await sync(x); await N.init(y, at(id)); await sync(y);
    put(X, { ".gitignore": `${lists}sub/\n`, "a.md": "a2\n", "sub/a.md": `mine\n${KEY}\n`, "sub/new.md": "new\n" });
    { const r = await sync(x); want("listed, and changed", r.state === "synced" && !r.unsent && left(r) === both && there(id, "a.md") === "a2" && there(id, "sub/a.md") === "sent" && there(id, "sub/in/b.md") === "b" && !there(id, "sub/new.md") && there(id, ".gitignore").endsWith("sub/") && read(join(X, "sub/a.md")).startsWith("mine\n") && !all(r).includes(KEY), r); }
    { const t0 = tip(id), r = await sync(x), l = N.lookAt(x, join(base, "listed-look.git")); want("again", r.state === "synced" && !r.unsent && tip(id) === t0 && left(r) === both && left(l) === both && l.notes === r.notes, r); }
    { const r = await sync(y); put(Y, { "sub/in/b.md": "pocket's\n", "a.md": "a3\n" }); const r2 = await sync(y), r3 = await sync(x); want("the other device takes the list over", r.state === "synced" && r2.state === "synced" && left(r2) === both && read(join(Y, "sub/a.md")) === "sent\n" && there(id, "sub/in/b.md") === "b" && r3.state === "synced" && read(join(X, "a.md")) === "a3\n" && read(join(X, "sub/a.md")).startsWith("mine\n"), r3); }
    { rmSync(join(X, "sub"), { recursive: true }); put(X, { "a.md": "a4\n" }); const r = await sync(x); want("deleted here", r.state === "synced" && left(r) === both && there(id, "a.md") === "a4" && there(id, "sub/a.md") === "sent" && there(id, "sub/in/b.md") === "b" && !existsSync(join(X, "sub")), r); }
    { put(X, { "sub/a.md": "sent\n" }); for (const f of ["a.md", "more"]) rmSync(join(X, f), { recursive: true }); const r = await sync(x); want("all other notes gone", r.state === "synced" && r.back === 3 && read(join(X, "a.md")) === "a4\n" && there(id, "a.md") === "a4" && there(id, "more/in/c.md") === "c", r); }
    { // a device that does not know the list yet (here: git by hand) sends the folder: that stays on GitHub, the files here stay as they are
      const o = join(base, "listed-other"), send = (f: string, t: string) => { put(o, { [f]: t }); G(o, "add", "-f", f); G(o, "commit", "-q", "-m", "o"); G(o, "push", "-q", "origin", `HEAD:p/${id}`); }; G(base, "clone", "-q", "-b", `p/${id}`, NB, o); send("sub/a.md", "from there\n");
      const r = await sync(x); want("changed elsewhere", r.state === "synced" && read(join(X, "sub/a.md")) === "sent\n" && left(r) === both && r.left.filter((l: any) => l.elsewhere).map((l: any) => l.path).join() === "sub/a.md", r); put(X, { "sub/a.md": "changed here\n" }); send("sub/a.md", "from there 2\n"); const r2 = await sync(x); want("and here too", r2.state === "synced" && !r2.held.length && read(join(X, "sub/a.md")) === "changed here\n" && there(id, "sub/a.md") === "from there 2", r2);
      send("sub/a.md", "sent\n"); const r3 = await sync(x); want("and as it was: said no more", r3.state === "synced" && read(join(X, "sub/a.md")) === "changed here\n" && there(id, "sub/a.md") === "sent" && r3.left.length === 2 && !r3.left.some((l: any) => l.elsewhere), r3); }
    { put(X, { ".gitignore": lists, "sub/a.md": "sent again\n" }); rmSync(join(X, "sub/in"), { recursive: true, force: true }); const r = await sync(x); want("off the list", r.state === "synced" && !left(r) && there(id, "sub/a.md") === "sent again" && !there(id, "sub/in/b.md"), r); }
    { put(X, { "more/.gitignore": "in/\n", "more/in/c.md": "c2\n", "more/d.md": "d2\n" }); const r = await sync(x); want("a list inside a folder", r.state === "synced" && left(r) === on("more/in/c.md") && there(id, "more/in/c.md") === "c" && there(id, "more/d.md") === "d2", r); put(X, { "more/.gitignore": "in/\n!in/\n" }); const r2 = await sync(x); want("taken in again by a later line", r2.state === "synced" && !left(r2) && there(id, "more/in/c.md") === "c2", r2); }
    { put(X, { ".gitignore": `${lists}more\n`, "more/d.md": "d3\n" }); const t0 = tip(id), r = await sync(x, { git: gitThat("nolist", `if (a.includes("check-ignore")) { console.error("fatal: no"); process.exit(128); }`) }); want("a git that cannot tell", r.state === "waiting" && r.trouble?.kind === "git" && tip(id) === t0, r); rmSync(join(X, "more"), { recursive: true }); put(X, { "more": "a note now\n", ".gitignore": `${lists}more/\n` }); const r2 = await sync(x); want("the folder became a note", r2.state === "synced" && there(id, "more") === "a note now" && !left(r2), r2); }
    { // one note alone on the list: left out both ways as a listed folder is, in this device's own words and the other device's too
      const { x, y, X, Y, id } = two("listedone"); put(X, { "a.md": "a\n", "d/plan.md": "sent\n" }); await N.init(x, at(id)); await N.sync(x); await N.init(y, at(id)); await N.sync(y);
      put(X, { ".gitignore": `${lists}d/plan.md\n`, "d/plan.md": "mine\n", "a.md": "a2\n" }); const r = await sync(x); want("one note listed, and changed", r.state === "synced" && left(r) === on("d/plan.md") && there(id, "d/plan.md") === "sent" && there(id, "a.md") === "a2", r);
      put(Y, { "d/plan.md": "pocket's\n" }); await N.sync({ ...y }); const r2 = await sync(x); want("changed on the other device, which has the list now", r2.state === "synced" && read(join(X, "d/plan.md")) === "mine\n" && read(join(Y, "d/plan.md")) === "pocket's\n", r2);
      rmSync(join(X, "d/plan.md")); const r3 = await sync(x); want("deleted here", r3.state === "synced" && left(r3) === on("d/plan.md") && there(id, "d/plan.md") !== "", r3); put(X, { ".gitignore": lists, "d/plan.md": "again\n" }); const r4 = await sync(x); want("off the list", r4.state === "synced" && !left(r4) && there(id, "d/plan.md") === "pocket's" && there(id, "d/plan (from desk).md") === "again", r4); } // both versions, as after any change on two devices
    { put(X, { ".gitignore": lists, ".git/info/exclude": "sub/\n", "sub/a.md": "still sent\n" }); const r = await sync(x); want("a list that is not the notes' own", r.state === "synced" && !left(r) && there(id, "sub/a.md") === "still sent", r); }
    check("a folder of sent notes that is listed in the notes' .gitignore: the project goes on syncing; what is changed, added or deleted in that folder here is not sent, the version sent before stays on GitHub and on the other device, each such note is named with the reason; what another device changes in it stays on GitHub and is not written here, changed here or not; off the list it is sent again; a git that cannot tell what is listed stops the sync", !wrong.length, wrong.join(" || "));
  }
  { // a link among the notes, also where sent ones were: it is no part of them, so nothing behind it is read, sent or written, and what was sent under its name stays
    const wrong: string[] = [], { x, y, X, Y, id } = two("linked"), out = join(base, "linked-out"), at_ = join(X, "sub"), left = (r: any) => (r.left ?? []).map((l: any) => `${l.kind}:${l.path}`).sort().join(), KEY = ["sk", "ant", "oat01", "L8".repeat(24)].join("-");
    const want = (what: string, ok: boolean, r: any) => { if (!ok) wrong.push(`${what}: ${left(r)} ${s(r).replaceAll(KEY, "<key>")}`); }, look = () => N.lookAt(x, join(base, "linked-look.git")), unlink = (p: string) => { try { unlinkSync(p); } catch { rmdirSync(p); } }, sentStays = () => there(id, "sub/c.md") === "c" && there(id, "sub/in/d.md") === "d";
    put(X, { "a.md": "a\n", "one.md": "one\n", "sub/c.md": "c\n", "sub/in/d.md": "d\n" }); await N.init(x, at(id)); await N.sync(x); await N.init(y, at(id)); await N.sync(y); const t0 = tip(id);
    renameSync(at_, out); symlinkSync(out, at_, "junction"); // on Windows a kind of link that needs no right; elsewhere an ordinary one
    { const r: any = await N.sync(x), l = look(); want("the same files behind it", r.state === "synced" && !r.unsent && tip(id) === t0 && left(r) === "link:sub" && left(l) === "link:sub" && l.notes === 2 && r.notes === 2, r); }
    put(out, { "c.md": `changed\n${KEY}\n`, "new.md": "new\n" }); rmSync(join(out, "in", "d.md")); put(X, { "a.md": "a2\n" });
    { const r: any = await N.sync(x), l = look(); want("other files behind it", r.state === "synced" && left(r) === "link:sub" && left(l) === "link:sub" && there(id, "a.md") === "a2" && sentStays() && !there(id, "sub/new.md"), r); }
    for (const line of ["sub", "sub/", "sub/*"]) { const ig = read(join(X, ".gitignore")); put(X, { ".gitignore": `${ig}${line}\n` }); const r: any = await N.sync(x); want(`listed as ${line}`, r.state === "synced" && left(r) === "link:sub" && sentStays(), r); put(X, { ".gitignore": ig }); await N.sync(x); }
    { await N.sync(y); put(Y, { "sub/in/d.md": "pocket's\n" }); const r0: any = await N.sync(y), r: any = await N.sync(x); want("a newer version from elsewhere", r0.state === "synced" && r.state === "synced" && left(r) === "link:sub" && r.left[0].elsewhere && there(id, "sub/in/d.md") === "pocket's" && !existsSync(join(out, "in", "d.md")) && lstatSync(at_).isSymbolicLink() && read(join(out, "c.md")).startsWith("changed\n"), r); put(Y, { "sub/in/d.md": "d\n" }); await N.sync(y); }
    renameSync(out, `${out}-2`); { const r: any = await N.sync(x); want("a link to nowhere", r.state === "synced" && left(r) === "link:sub" && sentStays(), r); }
    unlink(at_); renameSync(`${out}-2`, at_); put(X, { "sub/c.md": "back\n" }); { const r: any = await N.sync(x); want("the folder again", r.state === "synced" && !left(r) && there(id, "sub/c.md") === "back" && there(id, "sub/new.md") === "new" && !there(id, "sub/in/d.md"), r); }
    let file = false; try { renameSync(join(X, "one.md"), join(base, "linked-one.md")); symlinkSync(join(base, "linked-one.md"), join(X, "one.md")); file = true; } catch { renameSync(join(base, "linked-one.md"), join(X, "one.md")); }
    if (file) { writeFileSync(join(base, "linked-one.md"), "changed\n"); const r: any = await N.sync(x); want("one note", r.state === "synced" && left(r) === "link:one.md" && there(id, "one.md") === "one", r); }
    check(`a link among the notes where sent ones were (a folder${file ? ", a single note" : ""}): the project goes on syncing, the link is named once as left out, nothing behind it is read or sent, no deletion either, and what was sent before stays on GitHub; a newer version from another device is not written through it; the folder back in its place is sent again`, !wrong.length, wrong.join(" || "));
  }
  // what a device leaves out is left out both ways: another device's change of it stops nothing, and is not taken over until the name is left out no more
  for (const kind of ["listed", "link"] as const) {
    const wrong: string[] = [], n = `pass${kind.length}`, { x, y, X, Y, id } = two(n), out = join(base, `${n}-out`), inX = (f: string) => join(X, f), lists = N.IGNORE, link = kind === "link", at_ = inX("s"), here = (f: string) => read(join(link ? out : at_, f)), J_ = (r: any) => (r.left ?? []).map((l: any) => `${l.kind}:${l.path}${l.elsewhere ? "!" : ""}`).sort().join();
    const sn = (d: string) => J(Object.entries(snap(d)).sort().map(([f, t]) => [f, Buffer.from(t, "base64").toString()])), want = (what: string, ok: boolean, ...r: any[]) => { if (!ok) wrong.push(`${what}: ${r.map((q) => `${J_(q)} held ${q.held} ${q.lines ? s(q) : ""}`).join(" || ")} ${G(NB, "ls-tree", "-r", "--name-only", `p/${id}`).out.replaceAll("\n", ",")}`); }, unlink = (p: string) => { try { unlinkSync(p); } catch { rmdirSync(p); } }, both = async (): Promise<any[]> => { const a = await N.sync(y), b = await N.sync(x), c = await N.sync(y); return [a, b, c]; };
    put(X, { "keep.md": "keep\n", "s/edit.md": "sent\n", "s/same.md": "same\n", "s/gone.md": "gone\n", "s/log.md": "one\n", "s/both.md": "both\n" }); await N.init(x, at(id)); await N.sync(x); await N.init(y, at(id)); await N.sync(y);
    // this device leaves the folder out, and has a changed file in it
    if (link) { renameSync(at_, out); symlinkSync(out, at_, "junction"); } else put(X, { ".gitignore": `${lists}s/\n` });
    const dir = link ? out : at_; put(dir, { "edit.md": "desk's\n", "same.md": "same\n", "log.md": "one\ndesk\n", "own.md": "never sent\n" });
    put(Y, { "s/edit.md": "pocket's\n", "s/both.md": "pocket's\n", "s/new.md": "new\n", "s/own.md": "pocket's own\n", "s/log.md": "one\npocket\n" }); rmSync(join(Y, "s", "gone.md")); await N.sync(y); const files = sn(dir);
    put(Y, { "p-later.md": "p\n" }); put(X, { "d-later.md": "d\n" });
    // the list of this device goes out now, and the other one keeps its own version of the folder
    { const r = await both(), t = tip(id), again: any = await N.sync(x), l = N.lookAt(x, join(base, `${n}-look.git`));
      want("the rest goes both ways", r.every((q) => q.state === "synced" && !q.held.length) && read(inX("p-later.md")) === "p\n" && read(join(Y, "d-later.md")) === "d\n" && there(id, "d-later.md") === "d", ...r);
      want("the files here stay, GitHub has the other device's", sn(dir) === files && there(id, "s/edit.md") === "pocket's" && there(id, "s/new.md") === "new" && !there(id, "s/gone.md") && there(id, "s/own.md") === "pocket's own" && (!link || lstatSync(at_).isSymbolicLink()), ...r);
      want("named", (link ? J_(again) === "link:s!" : ["edit", "new", "gone", "own", "both"].every((f) => J_(again).includes(`listed:s/${f}.md!`)) && !J_(again).includes("same.md!")) && J(l.left) === J(again.left) && J(r[1].left) === J(l.left), again, l);
      want("a round where nothing changed", again.state === "synced" && !again.unsent && !again.wrote && tip(id) === t, again); }
    if (!link) { put(Y, { "s/new.md": "pocket's 2\n", "p-later.md": "p2\n" }); const r = await both(); want("the other device leaves it out too, once it has the list", r.every((q) => q.state === "synced") && read(join(Y, ".gitignore")).endsWith("s/\n") && there(id, "s/new.md") === "new" && read(inX("p-later.md")) === "p2\n" && sn(dir) === files, ...r); }
    { put(X, { "keep.md": "keep 2\n" }); put(dir, { "edit.md": "desk's 2\n" }); const r: any = await N.sync(x); want("another note changed", r.state === "synced" && there(id, "keep.md") === "keep 2" && there(id, "s/edit.md") === "pocket's" && here("edit.md") === "desk's 2\n", r); }
    // left out no more: a note changed on both devices is two files, one changed on one of them is that version
    if (link) { unlink(at_); renameSync(out, at_); } else put(X, { ".gitignore": lists });
    { const r: any = await N.sync(x), at1 = (f: string) => read(join(at_, f)), t = tip(id), r2: any = await N.sync(x), t2 = tip(id);
      want("left out no more", r.state === "synced" && !J_(r) && at1("edit.md") === "pocket's\n" && at1("edit (from desk).md") === "desk's 2\n" && at1("own.md") === "pocket's own\n" && at1("own (from desk).md") === "never sent\n" && at1("new.md") === "new\n" && at1("same.md") === "same\n" && at1("both.md") === "pocket's\n" && !existsSync(join(at_, "gone.md")) && /desk/.test(at1("log.md")) && /pocket/.test(at1("log.md")) && !existsSync(join(at_, "log (from desk).md")), r);
      const last = await both(); want("and is an ordinary note again", r2.state === "synced" && t2 === t && !existsSync(join(X, ".git", "apad-notes.passed")) && last.every((q) => q.state === "synced") && sn(join(Y, "s")) === sn(at_) && at1("new.md") === (link ? "new\n" : "pocket's 2\n"), r2, ...last); if (wrong.length) wrong.push(sn(at_));
      put(X, { "s/edit.md": "desk again\n" }); const r3: any = await N.sync(x); want("changed later", r3.state === "synced" && there(id, "s/edit.md") === "desk again" && !r3.both.length, r3); }
    check(`${kind}: a name this device leaves out is left out both ways: another device's changes under it stay on GitHub, no file here is touched or gone, both devices' other notes go on both ways in the same round, and the name is told as changed elsewhere; left out no more, a note changed on both devices is kept as two files, one changed on one is that version`, !wrong.length, wrong.join(" || "));
  }
  { // the same where the names are in each other's way
    const wrong: string[] = [], lists = N.IGNORE, J_ = (r: any) => (r.left ?? []).map((l: any) => `${l.kind}:${l.path}${l.elsewhere ? "!" : ""}`).sort().join(), want = (what: string, ok: boolean, ...r: any[]) => { if (!ok) wrong.push(`${what}: ${r.map((q) => `${J_(q)} held ${q.held} ${s(q)}`).join(" || ")}`); };
    { // links to a folder outside: at a name the other device then uses, for a note and for a folder, one of them ignored here; and a link inside a folder that becomes a note there
      const { x, y, X, Y, id } = two("passlink"), out = join(base, "passlink-out"), at_ = (f: string) => join(X, f); put(out, { "mine.md": "mine\n" }); put(X, { "a.md": "a\n", "f/in.md": "in\n" }); await N.init(x, at(id)); await N.sync(x); await N.init(y, at(id)); await N.sync(y);
      for (const l of ["to", "dir", "quiet"]) symlinkSync(out, at_(l), "junction"); put(X, { ".gitignore": `${lists}quiet\n` }); put(Y, { "to": "a note\n", "dir/new.md": "new\n", "quiet/new.md": "new\n", "b.md": "b\n" }); await N.sync(y);
      const r: any = await N.sync(x), r2: any = await N.sync(x); want("a new note where a link is", r.state === "synced" && r2.state === "synced" && J_(r) === "link:dir!,link:quiet!,link:to!" && J_(r2) === J_(r) && J(snap(out)) === J({ "mine.md": Buffer.from("mine\n").toString("base64") }) && lstatSync(at_("to")).isSymbolicLink() && read(at_("b.md")) === "b\n" && there(id, "to") === "a note" && there(id, "quiet/new.md") === "new", r, r2);
      for (const l of ["to", "dir"]) try { unlinkSync(at_(l)); } catch { rmdirSync(at_(l)); } const r3: any = await N.sync({ ...x, gh: null }), r4: any = await N.sync(x); want("the links gone, first without GitHub", r3.state === "waiting" && !r3.unsent && read(at_("to")) === "a note\n" && read(at_("dir/new.md")) === "new\n" && r4.state === "synced" && J_(r4) === "link:quiet!" && there(id, "dir/new.md") === "new", r3, r4);
      symlinkSync(out, at_("f/l"), "junction"); await N.sync(y); rmSync(join(Y, "f"), { recursive: true }); put(Y, { "f": "a note now\n" }); await N.sync(y); const r5: any = await N.sync(x); want("a folder that holds a link", r5.state === "held" && String(r5.held) === "f" && lstatSync(at_("f/l")).isSymbolicLink() && read(at_("f/in.md")) === "in\n" && J(snap(out)) === J({ "mine.md": Buffer.from("mine\n").toString("base64") }), r5); }
    { // a listed folder that becomes a note there, and is taken off the list
      const { x, y, X, Y, id } = two("passplace"); put(X, { "a.md": "a\n", "s/in.md": "in\n" }); await N.init(x, at(id)); await N.sync(x); await N.init(y, at(id)); await N.sync(y);
      rmSync(join(Y, "s"), { recursive: true }); put(Y, { "s": "a note now\n", "b.md": "b\n" }); await N.sync(y); put(X, { ".gitignore": `${lists}s/\n`, "s/in.md": "changed\n" });
      const r: any = await N.sync(x), r2: any = await N.sync(x); want("a listed folder became a note", r.state === "synced" && r2.state === "synced" && read(join(X, "b.md")) === "b\n" && read(join(X, "s/in.md")) === "changed\n" && there(id, "s") === "a note now" && /listed:s!/.test(J_(r2)) && !/repository/.test(J_(r2)), r, r2);
      put(X, { ".gitignore": lists }); const r3: any = await N.sync(x), t = tip(id), r4: any = await N.sync(x), files = G(NB, "ls-tree", "-r", "--name-only", `p/${id}`).out.split("\n").filter((f) => /^s/.test(f)); want(`and off the list: ${files}`, r3.state === "synced" && r4.state === "synced" && !J_(r4) && tip(id) === t && read(join(X, "s/in.md")) === "changed\n" && files.length === 2 && files.some((f) => f !== "s/in.md" && there(id, f) === "a note now") && files.every((f) => existsSync(join(X, f))), r3, r4); }
    { // first contact: a folder this device's own list names is there already
      const { x, y, X, Y, id } = two("passfirst"); put(X, { "a.md": "a\n", "s/in.md": "desk\n" }); await N.init(x, at(id)); await N.sync(x); put(Y, { ".gitignore": `${lists}s/\n`, "s/in.md": "pocket\n", "b.md": "b\n" });
      const i: any = await N.init(y, at(id)), r: any = await N.sync(y); want("first contact", i.ok && r.state === "synced" && read(join(Y, "s/in.md")) === "pocket\n" && read(join(Y, "a.md")) === "a\n" && there(id, "s/in.md") === "desk" && there(id, "b.md") === "b" && J_(r) === "listed:s/in.md!", i, r); }
    check("left out both ways also where the other device makes a note or a folder at a link's name, turns a listed folder into a note, or knew the folder before this device's first contact; a folder with a link in it that became a note there stops the sync, and the link, what is behind it and the notes beside it stay", !wrong.length, wrong.join(" || "));
  }
  { // APAD's own files where one of their names is a link: to nowhere, to a file that holds APAD's text, to a folder
    const wrong: string[] = [], KINDS = ["nowhere", "template", "folder"] as const, T: Record<string, string> = { ".gitattributes": N.ATTRIBUTES, ".gitignore": N.IGNORE, "README.md": N.README }; let ran = 0;
    for (const kind of KINDS) for (const recorded of [false, true]) {
      const { x, y, X, Y, id } = two(`own${kind}${recorded ? 2 : ""}`), out = join(base, `own-${kind}${recorded ? 2 : ""}`), names = Object.keys(T), state = () => J(names.map((f) => { try { return lstatSync(join(out, f)).isDirectory() ? readdirSync(join(out, f)) : read(join(out, f)); } catch { return null; } })); mkdirSync(out);
      put(X, { "a.md": "a\n", ".gitattributes": `${N.ATTRIBUTES}*.x -text\n`, ".gitignore": `${N.IGNORE}*.x\n`, "README.md": "desk's words\n" }); await N.init(x, at(id)); await N.sync(x); if (recorded) { put(Y, { "b.md": "b\n" }); await N.init({ ...y, gh: null }, at(id)); await N.sync({ ...y, gh: null }); }
      let can = true; for (const f of names) { if (kind === "template") writeFileSync(join(out, f), T[f]); if (kind === "folder") mkdirSync(join(out, f)); rmSync(join(Y, f), { force: true }); try { symlinkSync(join(out, f), join(Y, f), kind === "folder" ? "junction" : "file"); } catch { can = false; } } if (!can) continue; ran++; // on Windows a link to a file needs a right
      const before = state(), i: any = await N.init(y, at(id)), r: any = await N.sync(y), r2: any = await N.sync(y); // init joins, or the sync does
      if (!(state() === before && names.every((f) => lstatSync(join(Y, f)).isSymbolicLink()) && i.ok && [r, r2].every((q) => q.state === "synced") && names.every((f) => r2.left.some((l: any) => l.kind === "link" && l.path === f)) && read(join(Y, "a.md")) === "a\n" && there(id, "README.md") === "desk's words" && (!recorded || there(id, "b.md") === "b"))) wrong.push(`${kind} ${recorded}: ${before} then ${state()} ${s(i)} || ${s(r)} ${J(r2.left)}`);
    }
    check(`a link in the place of one of APAD's own files (README.md, .gitignore, .gitattributes) at the first contact, with notes recorded before or not (${ran} ways): nothing is written through it, it is left out and named, and the notes sync`, ran >= 2 && !wrong.length, wrong.join(" || "));
  }
  { // the git that is asked which folders are listed is ended, or ends without a full answer: that is no answer, never "none is listed"
    const wrong: string[] = [], { x, X, id } = two("untold"), at_ = (f: string) => join(X, f); put(X, { "a.md": "a\n", "s/in.md": "in\n", "s/two.md": "two\n", "t/x.md": "x\n" }); await N.init(x, at(id)); await N.sync(x);
    put(X, { ".gitignore": `${N.IGNORE}s/\n`, "a.md": "a2\n", "s/in.md": "changed\n" }); rmSync(at_("s/two.md")); const t = tip(id), look = () => N.lookAt(x, join(base, "untold-look.git"));
    for (const [n, how] of [["killed", `process.kill(process.pid, "SIGKILL"); await Bun.sleep(3600_000);`], ["ended", `process.kill(process.pid, "SIGTERM"); await Bun.sleep(3600_000);`], ["silent", `process.exit(1);`], ["empty", `process.exit(0);`]]) {
      const git = gitThat(`untold-${n}`, `if (a.includes("check-ignore")) { ${how} }`), r: any = await N.sync({ ...x, git }); if (!(!r.ok && r.state === "waiting" && r.trouble?.kind === "git" && /git check-ignore/.test(r.trouble.text) && /nothing was sent/.test(all(r)) && tip(id) === t && G(X, "rev-parse", "HEAD").out === t)) wrong.push(`${n}: ${tip(id) === t} ${s(r)}`);
    }
    const r: any = await N.sync(x); if (!(r.state === "synced" && there(id, "a.md") === "a2" && there(id, "s/in.md") === "in" && there(id, "s/two.md") === "two" && look().left.length === 2)) wrong.push(`then: ${s(r)}`);
    { const git = gitThat("untold-mb", `if (a.includes("merge-tree")) { process.kill(process.pid, "SIGKILL"); await Bun.sleep(3600_000); }`), y = dev("untold-pocket"), Y = mountOf(y); await N.init(y, at(id)); put(Y, { "p.md": "p\n" }); await N.sync(y); put(X, { "d.md": "d\n" }); const q: any = await N.sync({ ...x, git }); if (q.ok || q.trouble?.kind !== "git" || q.both.length || !/ended by SIGKILL|ended with code/.test(all(q))) wrong.push(`the merge: ${s(q)}`); }
    check("a git that is killed, ended or stops half-way while it is asked which folders of sent notes are listed has not told: nothing is recorded or sent, and the sync says so; the next one sends the rest and nothing of the listed folder", !wrong.length, wrong.join(" || "));
  }
  { // names that are not UTF-8 text (Linux allows them; only a git used by hand can have recorded one)
    const { x, X, id } = two("bytes"), odd = (i: number) => Buffer.concat([Buffer.from(join(X, "n")), Buffer.of(i), Buffer.from(".md")]), names = () => Bun.spawnSync(["git", "-C", NB, "ls-tree", "-r", "-z", "--name-only", `p/${id}`], { stdout: "pipe", windowsHide: true } as any).stdout!.toString("latin1").split("\0").filter((f) => /^n/.test(f)).sort(), L = (f: string) => Buffer.from(f).toString("latin1"), like = "n\ufffd.md"; // how both are shown
    let can = false; try { writeFileSync(odd(0xff), "odd\n"); can = existsSync(odd(0xff)) && !existsSync(join(X, like)); } catch {}
    if (!can) console.log("notes-test: not run: a note whose name is not UTF-8 text (this disk does not keep such a name)");
    else {
      const wrong: string[] = [], left = (r: any) => (r.left ?? []).map((l: any) => `${l.kind}:${l.path}`).join(), want = (what: string, ok: boolean, r: any) => { if (!ok) wrong.push(`${what}: ${left(r)} ${J(names())} ${s(r)}`); };
      put(X, { "a.md": "a\n", [like]: "a name of its own\n" }); await N.init(x, at(id)); { const r: any = await N.sync(x); want("new", r.state === "synced" && left(r) === `name:${like}` && J(names()) === J([L(like)]), r); }
      writeFileSync(odd(0xfe), "odd 2\n"); G(X, "add", "-A"); G(X, "commit", "-q", "-m", "by hand"); { const r: any = await N.sync(x); want("recorded by hand", r.state === "synced" && left(r) === `name:${like},name:${like}` && J(names()) === J([L(like), "n\xfe.md", "n\xff.md"]), r); }
      unlinkSync(odd(0xff)); { const r: any = await N.sync(x); want("one deleted", r.state === "synced" && left(r) === `name:${like}` && J(names()) === J([L(like), "n\xfe.md"]) && there(id, like) === "a name of its own", r); }
      for (const f of readdirSync(X, { encoding: "buffer" }) as any as Buffer[]) if (f.toString() !== ".git") rmSync(Buffer.concat([Buffer.from(`${X}/`), f]) as any, { force: true }); { const r: any = await N.sync(x); want("all gone", r.state === "synced" && r.back === 3 && readFileSync(odd(0xfe), "utf8") === "odd 2\n" && names().length === 2, r); }
      check("a note whose name is not UTF-8 text is left out and named; once recorded by hand, its deletion is sent, by its own name and never as that of a note that is shown the same; it comes back with the others when all were gone", !wrong.length, wrong.join(" || "));
    }
  }
  { // which files a project's own lists leave out: git is the judge, for each tracked file by itself
    const { x, X, id } = two("which"), F = ["sub/keep.md", "sub/x.md", "sub/in/k.md", "sub/in/keep.md", "subway/s.md", "top.md", "deep/sub/d.md"], wrong: string[] = [], out: string[] = [], base0 = Object.fromEntries(F.map((f) => [f, `${f}\n`]));
    const rows: [string, Record<string, string>][] = [["sub/", { ".gitignore": "sub/\n" }], ["sub/* and a note taken in again", { ".gitignore": "sub/*\n!sub/keep.md\n" }], ["a list inside, and a note taken in again", { "sub/.gitignore": "*\n!keep.md\n" }], ["sub*", { ".gitignore": "sub*\n" }], ["a note taken in again under a listed folder", { ".gitignore": "sub/\n!sub/keep.md\n" }],
      ["sub/**", { ".gitignore": "sub/**\n" }], ["/sub", { ".gitignore": "/sub\n" }], ["a folder inside", { ".gitignore": "sub/in\n" }], ["a folder inside, from its parent's list", { "sub/.gitignore": "in/\n" }], ["a folder taken in again", { ".gitignore": "sub*\n!sub/\n" }], ["all but some", { ".gitignore": "*\n!*/\n!keep.md\n" }], ["single notes", { ".gitignore": "x.md\n*.md\n" }], ["names with signs", { ".gitignore": "s[tu]b/\n" }], ["a list outside the notes", { ".git/info/exclude": "sub/\n" }]];
    put(X, { ...base0, ".gitignore": N.IGNORE }); await N.init(x, at(id)); await N.sync(x); rmSync(join(X, ".git", "info", "exclude"), { force: true });
    const listedOf = (r: any) => r.left.filter((l: any) => l.kind === "listed").map((l: any) => l.path).sort().join();
    const listed = () => N.lookAt(x, join(base, "which-look.git")).left.filter((l) => l.kind === "listed").map((l) => l.path).sort().join(), refused = () => F.filter((f) => G(X, "check-ignore", "--no-index", "-q", "--", f).code === 0).sort().join();
    for (const [what, lists] of rows) {
      put(X, lists); const outside = Object.keys(lists)[0].startsWith(".git/"), says = refused(), want = outside ? "" : says, got = listed(); if (outside && !says) wrong.push(`${what}: git reads no such list`); // D101 (e): only the notes' own lists leave sent notes out
      const aside = join(base, "which-aside"); renameSync(join(X, "sub"), aside); if (lists["sub/.gitignore"]) mkdirSync(join(X, "sub")), put(X, { "sub/.gitignore": lists["sub/.gitignore"] }); const gone = listed(); rmSync(join(X, "sub"), { recursive: true, force: true }); renameSync(aside, join(X, "sub"));
      if (got !== want || gone !== want) wrong.push(`${what}: ${got} deleted here: ${gone} git: ${want}`); if (want) out.push(what);
      for (const f of Object.keys(lists)) rmSync(join(X, f)); put(X, { ".gitignore": N.IGNORE });
    }
    put(X, { ".gitignore": "sub/*\n!sub/keep.md\n", "sub/keep.md": "kept and changed\n" }); const r: any = await N.sync(x); if (r.state !== "synced" || there(id, "sub/keep.md") !== "kept and changed" || listedOf(r) !== "sub/in/k.md,sub/in/keep.md,sub/x.md") wrong.push(`the note taken in again: ${listedOf(r)} ${s(r)}`);
    { const old = join(X, ".git", "apad-lists-999999999-ab"); mkdirSync(old); listed(); if (readdirSync(join(X, ".git")).some((n) => n.startsWith("apad-lists"))) wrong.push(`left: ${readdirSync(join(X, ".git"))}`); }
    check(`sent notes left out because they or their folder are listed are exactly those git itself ignores, also when the folder is deleted here (${rows.length} lists; one outside the notes leaves none out); a note taken in again is sent`, !wrong.length && out.length === 13, `${out.length} ${wrong.join(" || ")}`);
  }
  { // an ordinary project beside APAD, signed in with the settings' token
    const project = join(base, "engine-website"), token = `${"gh" + "p_"}engine${randomBytes(12).toString("hex")}`, id = "ann--website", M = join(project, "agent", "private");
    mkdirSync(project); G(project, "init", "-q"); G(project, "remote", "add", "origin", "https://github.com/ann/website.git"); put(M, { "plan.md": "plan\n", "keys.md": `x\n\n${ownSecret}\n` });
    const c: any = { apad: apadDir, project, store: join(base, "engine-store"), token, gh: null }, n0 = gh.seen.length, i: any = await N.init(c), r: any = await N.sync(c), used = gh.seen.slice(n0).filter((q) => q.host === "api");
    check("another project's notes: named by its own address, signed in with the settings' token, this APAD's secrets found in them, no README written; the result counts the notes",
      i.ok && r.ok && r.state === "synced" && there(id, "plan.md") === "plan" && !there(id, "keys.md") && r.notes === 1 && r.bytes === 5 && r.sent === 1 && r.left[0]?.path === "keys.md" && r.left[0]?.line === 3 && !existsSync(join(M, "README.md")) && used.length > 0 && used.every((q) => q.auth === `Bearer ${token}`), `${s(i)} || ${s(r)}`);
    const rp = gh.repos.get("test-owner/apad-private-notes")!, kinds: string[] = [], kind = async (k: any = c) => kinds.push(((await N.sync(k)) as any).trouble?.kind);
    rp.private = false; await kind(); rp.private = true; for (const m of ["401", "403"] as const) { gh.setMode(m); await kind(); gh.setMode("ok"); }
    await kind({ ...c, token: "" }); gh.repos.delete("test-owner/apad-private-notes"); await kind(); gh.repos.set("test-owner/apad-private-notes", rp);
    check("public, 401, 403, no sign-in and a repository that is gone are told apart", kinds.join() === "public,signin,right,signin,gone", kinds.join());
    gh.seen.splice(n0); // judged above: the check of the token's places reads the rest
  }
}
/** The devices: names, renames, the same name twice, an older device. Two computers = two machine ids. */
async function deviceChecks() {
  const D = await import("../server/notes-devices"), MA = `raw-machine-${randomBytes(8).toString("hex")}`, MB = `raw-machine-${randomBytes(8).toString("hex")}`, MC = `raw-machine-${randomBytes(8).toString("hex")}`;
  const on = async <T>(machine: string, f: () => Promise<T>): Promise<T> => { const was = process.env.APAD_TEST_MACHINE; process.env.APAD_TEST_MACHINE = machine; try { return await f(); } finally { if (was === undefined) delete process.env.APAD_TEST_MACHINE; else process.env.APAD_TEST_MACHINE = was; } };
  const a = { ...dev("dev-desk"), store: join(base, "dev-store-a") }, b = { ...dev("dev-pocket"), store: join(base, "dev-store-b") }, A = mountOf(a), B = mountOf(b), id = "ann--devices", at = { id, addresses: ["ann/devices"] };
  const [ia, ib, ic] = [MA, MB, MC].map((m) => D.deviceId(m)), files = () => G(NB, "ls-tree", "-r", "--name-only", "main", "devices").out.split("\n").filter(Boolean), entry = (i: string) => { try { return JSON.parse(G(NB, "show", `main:devices/${i}.json`).out); } catch { return null; } };
  const w = (d: string, f: string, t: string) => writeFileSync(join(d, f), t), log = (d: string, rev: string) => { const [name, email] = G(d, "log", "-1", "--format=%an%x00%ae", rev).out.split("\0"); return { name, email }; };
  const J = JSON.stringify, main = () => G(NB, "rev-parse", "main").out;

  w(A, ".here", "desk-old\n"); w(A, "a.md", "a\n"); await on(MA, () => N.init(a, at)); G(A, "add", "a.md"); G(A, "-c", "user.name=desk-old", "commit", "-q", "-m", "x"); // as an older APAD records: only the name in .here
  const old = { name: "desk-old", email: "apad-notes@invalid" };
  const k1 = await on(MA, () => N.keepDevice(a, { name: "Desk", day: "2026-01-02" })), k2 = await on(MB, () => N.keepDevice(b, { name: "Pocket", day: "2026-01-03" }));
  check("devices: a first name makes one entry with name, system, day and earlier names, nothing else; the `.here` name is among the earlier ones and the file stays as it is",
    k1.ok && k2.ok && J(files()) === J([ia, ib].sort().map((i) => `devices/${i}.json`)) && J(entry(ia)) === J({ name: "Desk", system: D.thisSystem(), seen: "2026-01-02", was: ["desk-old"] }) && read(join(A, ".here")) === "desk-old\n", `${J(k1)} ${J(k2)} ${J(files())} ${J(entry(ia))}`);
  w(A, "a.md", "a2\n"); const y1 = await on(MA, () => N.sync(a)), first = G(A, "rev-parse", "HEAD").out, m0 = main();
  const k3 = await on(MA, () => N.keepDevice(a, { name: "Desk", day: "2026-01-02" })), same = main() === m0, k4 = await on(MA, () => N.keepDevice(a, { name: "Desk", day: "2026-01-04" })), k4b = await on(MA, () => N.keepDevice(a, { name: "Desk", day: "2026-01-01" }));
  check("devices: the day is written once a day and never goes back", k3.ok && same && k4.ok && k4b.ok && entry(ia).seen === "2026-01-04" && G(NB, "rev-list", "--count", `${m0}..main`).out === "1", `${same} ${J(entry(ia))}`);
  const k5 = await on(MA, () => N.keepDevice(a, { name: "Study", day: "2026-01-04" })), k6 = await on(MB, () => N.keepDevice(b, { name: "Pocket", day: "2026-01-04" })), there = k6.ok ? k6.devices : [];
  check("devices: after a rename the other device shows the new name for a version recorded under the old one, and for one an older APAD recorded under its `.here` name",
    y1.ok && k5.ok && log(A, first).name === "Desk" && log(A, first).email === `apad-${ia}@invalid` && D.deviceOf(there, log(A, first))?.name === "Study" && D.deviceOf(there, old)?.name === "Study" && D.deviceOf(there, { name: "nobody", email: "apad-notes@invalid" }) === null, `${J(log(A, first))} ${J(there)}`);
  check("devices: a sentence names them by their names", there.length === 2 && D.onMachine(there, there.find((d) => d.id === ib)!, ib) === "on this computer (Pocket)" && D.onMachine(there, there.find((d) => d.id === ia)!, ib) === "on Study", J(there));

  const c = { ...dev("dev-again"), store: join(base, "dev-store-c") }, m1 = main(), n1: any = await on(MC, () => N.keepDevice(c, { name: " sTUDY " })), untouched = main() === m1;
  check("devices: a name another device has is refused in any letter case, with its system and day; nothing is written", !n1.ok && n1.clash?.id === ia && untouched && n1.why === `Study is already the name of another of your devices (${{ linux: "Linux", windows: "Windows", mac: "macOS", other: "another system" }[D.thisSystem()]}, last seen ${D.dayWords("2026-01-04")}).`, J(n1));
  const n2 = await on(MC, () => N.keepDevice(c, { name: "Study", sameAs: ia, day: "2026-01-05" })), now = n2.ok ? n2.devices : [];
  check("devices: \"the same machine, set up again\" replaces the old entry, and the versions of before still show its name", n2.ok && !files().includes(`devices/${ia}.json`) && J(entry(ic)?.was) === J([ia, "Desk", "desk-old"]) && D.deviceOf(now, log(A, first))?.id === ic && D.deviceOf(now, old)?.id === ic, `${J(n2)} ${files()}`);
  const n3 = await on(MA, () => N.keepDevice(a, { name: "Desk" })); // the old one syncs again: it is a device of its own after all
  const twin = { ...dev("dev-twin"), store: join(base, "dev-store-twin") }, n4 = await on(MA, () => N.keepDevice(twin, { name: "Desk" }));
  check("devices: two APAD folders on one computer are one device", n3.ok && n4.ok && files().length === 3 && files().filter((f) => f.includes(ia)).length === 1, String(files()));

  const r1 = await on(MB, () => N.removeDevice(b, ia)), left = files().length, r2 = await on(MB, () => N.removeDevice(b, ib)), r3 = await on(MB, () => N.removeDevice(b, "../../x")), n5 = await on(MA, () => N.keepDevice(a, { name: "Desk" }));
  check("devices: one that is no longer used can be removed, this one cannot; it is listed again when it syncs again; its notes stay", r1.ok && left === 2 && !r2.ok && !r3.ok && n5.ok && files().length === 3 && !!G(NB, "rev-parse", "--verify", "--quiet", `p/${id}`).out, `${J(r1)} ${left} ${J(r2)}`);
  { // GitHub cannot be written for a moment: the entry is recorded here and goes with the next contact
    const stub = join(base, "git-nopush.ts"); writeFileSync(stub, `const a = process.argv.slice(2); if (a.includes("push")) { console.error("remote: refused"); process.exit(1); }\nconst r = Bun.spawnSync(["git", ...a], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true });\nprocess.exit(r.exitCode ?? 1);\n`);
    const p1 = await on(MA, () => N.keepDevice({ ...a, git: [process.execPath, stub] }, { name: "Loft" })), before = entry(ia)?.name; await on(MB, () => N.keepDevice(b, { name: "Pocket", day: "2026-02-01" })); await on(MA, () => N.init(a, at));
    check("devices: a rename that could not be sent is sent with the next contact, on top of what others wrote since", p1.ok && !p1.sent && before === "Desk" && entry(ia)?.name === "Loft" && entry(ib)?.seen === "2026-02-01", `${J(p1)} ${before} ${J(entry(ia))}`);
  }
  { // two APAD folders of one computer: one has an entry it could not send, the other renames meanwhile
    const stub = [process.execPath, join(base, "git-nopush.ts")], c1 = await on(MA, () => N.keepDevice({ ...twin, git: stub }, { name: "Loft", day: "2099-03-01", was: ["from-twin"] })), c2 = await on(MA, () => N.keepDevice(a, { name: "Studio", day: "2098-02-02" })), c3 = await on(MA, () => N.openRound({ ...twin, token: "", gh: GH }, { name: "Loft", projects: [], day: "2098-02-02" })), e = entry(ia);
    check("devices: a rename made in one APAD folder is not undone by an unsent entry of another folder on the same computer; what that entry knew is kept", c1.ok && !c1.sent && c2.ok && c3.ok && e?.name === "Studio" && e.was.includes("Loft") && e.was.includes("from-twin") && !e.was.includes("Studio") && e.seen === "2099-03-01", `${J(c1)} ${J(c3)} ${J(e)}`);
    const c4 = await on(MA, () => N.keepDevice({ ...twin, git: stub }, { name: "Loft", day: "2099-03-01" })); await on(MB, () => N.keepDevice(b, { name: "Pocket", day: "2099-03-01" })); await on(MA, () => N.openRound({ ...twin, gh: GH }, { name: "Loft", projects: [], day: "2099-03-01" }));
    check("devices: an unsent rename still goes when nobody renamed meanwhile", c4.ok && !c4.sent && entry(ia)?.name === "Loft", `${J(c4)} ${J(entry(ia))}`);
  }
  { // the name is taken by another device in the moment between looking and sending
    const pocket = entry(ib), once = join(base, "name-once"), o = join(base, "name-other"); Bun.spawnSync(["git", "clone", "-q", "-b", "main", NB, o], { windowsHide: true } as any);
    const race = join(base, "git-namerace.ts"); writeFileSync(race, `const a = process.argv.slice(2), fs = require("node:fs"); const o = ${J(o)}; const g = (...x) => Bun.spawnSync(["git", "-C", o, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=", ...x], { windowsHide: true });
if (a.includes("push") && !fs.existsSync(${J(once)})) { fs.writeFileSync(${J(once)}, ""); fs.writeFileSync(o + "/devices/${ib}.json", ${J(J({ ...pocket, name: "Attic" }))}); g("commit", "-qam", "faster"); g("push", "-q", "origin", "HEAD:main"); }
const r = Bun.spawnSync(["git", ...a], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true }); process.exit(r.exitCode ?? 1);`);
    const n: any = await on(MA, () => N.keepDevice({ ...a, git: [process.execPath, race] }, { name: "Attic" })); await on(MA, () => N.init(a, at));
    check("devices: a name another device was faster with is refused and never sent, also not later", existsSync(once) && !n.ok && n.clash?.id === ib && entry(ia)?.name === "Loft" && entry(ib)?.name === "Attic", `${J(n)} ${J(entry(ia))}`);
  }
  { // what other computers may have written
    const reg = join(base, "dev-hostile"), put = (f: string, t: string) => { mkdirSync(join(reg, "devices"), { recursive: true }); writeFileSync(join(reg, "devices", f), t); };
    put("aaaaaaaaaaaa.json", J({ name: "Pocket", system: "windows", seen: "2026-01-01", was: ["x\u202ey", 5, "Pocket"] })); put("bbbbbbbbbbbb.json", J({ name: "pocket", system: "linux", seen: ["2026-01-01"], was: "no" }));
    put("cccccccccccc.json", "{"); put("dddddddddddd.json", J({ name: "\u202e\u0007" })); put("name.json", J({ name: "Other" })); put("eeeeeeeeeeee.json", J({ name: `<b>${"n".repeat(60)}`, system: "toaster" }));
    const l = D.readDevices(reg), by = (i: string) => l.find((d) => d.id === i.repeat(12))!;
    check("devices: entries from other computers are cleaned or skipped; the same name chosen on two while apart is told apart by the system", l.length === 3 && J(by("a").was) === J(["xy"]) && by("b").seen === "" && by("e").name.length === 40 && by("e").system === "other"
      && D.shownName(l, by("a")) === "Pocket (Windows)" && D.shownName(l, by("b")) === "pocket (Linux)" && D.deviceOf(l, { name: "Pocket", email: "" }) === null && D.clashWords(by("b")).includes("(Linux)"), J(l));
  }
  const m2 = main(), bad = await Promise.all(["", "  ", "n".repeat(41), "a\nb", "a\u202eb", "..."].map((name) => N.keepDevice(a, { name })));
  check("devices: an empty or too long name, one with control characters and one without a letter or digit are refused with the reason", bad.every((x) => !x.ok && x.why.length > 10) && main() === m2 && D.nameIssue("Zoë's café 2") === null && D.nameIssue("n".repeat(40)) === null, J(bad));
  const P = mountOf(b); const z = await on(MB, async () => { await N.keepDevice(b, { name: "Zoë's Pocket" }); return N.init(b, at); });
  check("devices: a new notes folder gets the name in a form every system can use in a file name", z.ok && read(join(P, ".here")) === "Zoe-s-Pocket\n" && D.fileSafe("con") === "device-con" && D.fileSafe("日本") === "device" && D.suggestName(["", "a\u0000", "Desk"]) === "Desk", `${J(read(join(P, ".here")))} ${all(z)}`);
  { // every object of the repository, and the messages and authors
    const list = G(NB, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)").out, dump = Bun.spawnSync(["git", "-C", NB, "cat-file", "--batch"], { stdin: Buffer.from(`${list}\n`), stdout: "pipe", windowsHide: true } as any).stdout!.toString("latin1");
    check("devices: a computer's own id is nowhere in the repository, only its hash", dump.includes(ia) && ![MA, MB, MC].some((m) => dump.includes(m)) && ia === D.deviceId(MA) && /^[0-9a-f]{12}$/.test(ia), `${dump.length}`);
  }
}
/** A note changed on both sides: both versions on both devices after one sync each, GitHub's under the note's name and the
 *  other device's beside it, both in the history; also when the program is ended after any step (`ended`: those checks
 *  alone). Two computers = two machine ids: "Attic" sends first, "Cellar" meets the clash. Each check has a GitHub folder,
 *  two devices and their stores of its own: a full copy of a world made once per set of first notes and never used itself. */
async function bothChecks(ended: boolean) {
  const worlds = new Map<string, World>();
  try { await bothCases(ended, worlds); } finally { process.env.APAD_TEST_GITHUB_BASE = GB; }
  for (const w of worlds.values()) if (treeHash(w.dir) !== w.hash) check("a prepared world is as it was made: no check writes into it", false, w.dir);
}
interface World { dir: string; id: string; repo: any; /** of every file, when it was made */ hash: string }
/** Every file, folder and link under a folder, with what is in it. */
function treeHash(dir: string): string {
  const h = createHash("sha256"), w = (d: string, rel: string) => { for (const n of readdirSync(d).sort()) { const p = join(d, n), at = `${rel}/${n}`, st = lstatSync(p); if (st.isDirectory()) { h.update(`d ${at}\0`); w(p, at); } else { const b = st.isSymbolicLink() ? Buffer.from(readlinkSync(p)) : readFileSync(p); h.update(`f ${at}\0${b.length}\0`).update(b); } } };
  w(dir, ""); return h.digest("hex");
}
/** A full copy of a prepared world. Its git settings name the folder that stands for GitHub: the copy's own from now on. */
function copyWorld(from: string, to: string) {
  cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  const plain = (t: string) => t.replace(/\\+/g, "/").toLowerCase(), forms = (d: string) => [d.replaceAll("\\", "\\\\"), d, d.replaceAll("\\", "/")]; // as git writes a path on Windows, as it is, with slashes
  for (const f of [["x", "agent", "private"], ["y", "agent", "private"], ["x-store", "main"], ["y-store", "main"]].map((d) => join(to, ...d, ".git", "config"))) {
    let t = readFileSync(f, "utf8"); for (const [i, a] of forms(from).entries()) t = t.replaceAll(a, forms(to)[i]);
    if (plain(t).includes(plain(from)) || !plain(t).includes(plain(join(to, "github")))) throw new Error(`a copied world still names the one it was made from: ${f}`);
    writeFileSync(f, t);
  }
}
async function bothCases(ended: boolean, worlds: Map<string, World>) {
  const J = JSON.stringify, on = async <T>(machine: string, f: () => Promise<T>): Promise<T> => { const was = process.env.APAD_TEST_MACHINE; process.env.APAD_TEST_MACHINE = machine; try { return await f(); } finally { if (was === undefined) delete process.env.APAD_TEST_MACHINE; else process.env.APAD_TEST_MACHINE = was; } };
  type Files = Record<string, string | Buffer | null>;
  const put = (d: string, files: Files) => { for (const [f, t] of Object.entries(files)) { if (t === null) { rmSync(join(d, f), { recursive: true, force: true }); continue; } mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), t); } };
  const notes = (d: string) => { const s = snap(d); for (const f of [".here", ".gitattributes", ".gitignore", "README.md"]) delete s[f]; return Object.fromEntries(Object.entries(s).sort().map(([k, v]) => [k, Buffer.from(v, "base64").toString("latin1")])); };
  const same = (a: Record<string, string>, b: Record<string, string>) => J(Object.entries(a).sort()) === J(Object.entries(b).sort());
  const raw = (t: string) => Buffer.from(t).toString("latin1"); // as `notes` gives a text
  const MX = `raw-both-${randomBytes(8).toString("hex")}`, MY = `raw-both-${randomBytes(8).toString("hex")}`, B = await import("../server/notes-both");
  let n = 0;
  const devices = (dir: string) => { const at = (n: string) => ({ ...dev(join(dir, n)), store: join(base, dir, `${n}-store`) }), x = at("x"), y = at("y"); return { x, y, X: mountOf(x), Y: mountOf(y) }; };
  /** two devices with the notes `from`, the same on both, in a GitHub folder of their own */
  const prepare = async (from: Files): Promise<World> => {
    const name = `prepared-${worlds.size + 1}`, dir = join(base, name), id = `ann--both${worlds.size + 1}`, at = { id, addresses: [id.replace("--", "/")] }, { x, y, X } = devices(name);
    process.env.APAD_TEST_GITHUB_BASE = join(dir, "github"); gh.repos.delete(NOTES); await on(MX, () => N.keepDevice(x, { name: "Attic" })); await on(MY, () => N.keepDevice(y, { name: "Cellar" }));
    put(X, from); const made: { ok: boolean }[] = []; await on(MX, async () => { made.push(await N.init(x, at), await N.sync(x)); }); await on(MY, async () => { made.push(await N.init(y, at), await N.sync(y)); });
    if (!made.every((r) => r.ok)) throw new Error(`a world could not be prepared: ${J(made)}`);
    const w = { dir, id, repo: { ...gh.repos.get(NOTES)! }, hash: treeHash(dir) }; worlds.set(J(from), w); return w;
  };
  const pair = async (from: Files) => {
    const w = worlds.get(J(from)) ?? await prepare(from), name = `pair-${++n}`, dir = join(base, name), id = w.id, github = join(dir, "github"), bare = join(github, "test-owner", "apad-private-notes.git");
    copyWorld(w.dir, dir); process.env.APAD_TEST_GITHUB_BASE = github; gh.repos.set(NOTES, { ...w.repo }); // until the next pair
    const { x, y, X, Y } = devices(name);
    return { x, y, X, Y, id, attic: () => on(MX, () => N.sync(x)), cellar: () => on(MY, () => N.sync(y)), history: () => G(bare, "log", "-m", "-p", "--text", "--format=", `p/${id}`).out, sent: () => G(bare, "ls-tree", "-r", "--name-only", `p/${id}`).out.split("\n") };
  };
  /** Attic's change is on GitHub, Cellar's is not */
  const apart = async (from: Files, here: Files, there: Files) => { const p = await pair(from); put(p.X, there); await p.attic(); put(p.Y, here); return p; };
  /** both sync once: the results, and the notes when both have the same (else null) */
  const once = async (p: Awaited<ReturnType<typeof pair>>) => { const c = await p.cellar(), a = await p.attic(), f = notes(p.Y); return { c, a, f, ok: c.ok && a.ok && c.state === "synced" && a.state === "synced" && same(f, notes(p.X)), show: `${c.state} ${all(c)} || ${a.state} ${all(a)} || ${J(f)} || ${J(notes(p.X))}` }; };
  const FROM = { "plan/next.md": "one\n", "rest.md": "r\n" }, HERE = { "plan/next.md": "cellar's\n", "mine.md": "m\n" }, THERE = { "plan/next.md": "attic's\n", "rest.md": "r2\n" }, SECOND = "plan/next (from Cellar).md";
  if (ended) { // ended after each step, as if killed; then an ordinary sync
    const got: string[] = [];
    /** Cellar's sync as the portal's worker, ended after a step as if killed */
    const cutAt = async (k: Awaited<ReturnType<typeof pair>>, step: string) => {
      if (!existsSync(join(k.y.apad, ".git"))) { G(k.y.apad, "init", "-q"); G(k.y.apad, "remote", "add", "origin", `https://github.com/ann/${k.id.slice(5)}.git`); }
      const job = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server", "notes-job.ts")], { stdin: Buffer.from(`${J({ apad: k.y.apad, store: k.y.store, token: TOKEN, gh: null })}\n${J({ do: "sync", path: k.y.apad, id: k.id, repo: "test-owner/apad-private-notes", addresses: [], local: false })}\n`), stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_TEST_MACHINE: MY, APAD_TEST_NOTES_END_AFTER: step }, windowsHide: true } as any) as any; // not spawnSync: the stand-in GitHub answers from this process
      const [said, err] = await Promise.all([new Response(job.stdout).text(), new Response(job.stderr).text(), job.exited]); return { said, err, cut: said === "" };
    };
    for (const step of ["recorded", "merged", "second", "written", "moved", "sent"]) {
      const k = await apart(FROM, HERE, THERE); put(k.Y, { "late.md": "late\n" });
      const { said, err, cut } = await cutAt(k, step), has = (w: string) => Object.values(notes(k.Y)).some((t) => t.includes(w)) || G(k.Y, "log", "-m", "-p", "--format=", "HEAD", `refs/remotes/origin/p/${k.id}`).out.includes(w), lost = ["cellar's", "attic's", "late"].filter((w) => !has(w));
      const r = await once(k), again = await once(k), want = { "late.md": "late\n", "mine.md": "m\n", [SECOND]: "cellar's\n", "plan/next.md": "attic's\n", "rest.md": "r2\n" };
      if (!(cut && !lost.length && r.ok && again.ok && same(r.f, want) && same(again.f, want) && ["cellar's", "attic's"].every((w) => k.history().includes(w)) && !readdirSync(join(k.Y, ".git")).some((x) => /^apad|lock/.test(x)))) got.push(`${step}: ended ${cut} ${said} ${err} lost ${lost} ${r.show} || again ${again.show} ${readdirSync(join(k.Y, ".git"))}`);
    }
    check("both kept: ended after each step (recorded, merged, the second file written, all written, moved, sent), no text is lost, and the next sync gives both devices the same two files, once", !got.length, got.join(" || "));
    { // notes that become one, and the line for a second file in the memory's index
      const wrong: string[] = [], M = "- [Plan](plan.md)\n", T = "# Task: t\n\nLog:\n- one\n", from = { "work/ideas/BACKLOG.md": "- a\n- b\n", "work/tasks/t.md": T, "memory/MEMORY.md": M, "memory/plan.md": "one\n" };
      const want = { "work/ideas/BACKLOG.md": "- a\n- attic\n- cellar\n", "work/tasks/t.md": `${T}- attic\n- cellar\n`, "memory/MEMORY.md": raw(`${M}- [plan (from Cellar)](<plan (from Cellar).md>) — second version, join it into the first (plan.md), then delete it and this line\n`), "memory/plan.md": "attic\n", "memory/plan (from Cellar).md": "cellar\n" };
      for (const step of ["recorded", "merged", "second", "written", "moved", "sent"]) {
        const k = await apart(from, { "work/ideas/BACKLOG.md": "- a\n- cellar\n", "work/tasks/t.md": `${T}- cellar\n`, "memory/plan.md": "cellar\n" }, { "work/ideas/BACKLOG.md": "- a\n- b\n- attic\n", "work/tasks/t.md": `${T}- attic\n`, "memory/plan.md": "attic\n" }), c = await cutAt(k, step), r = await once(k), again = await once(k);
        if (!(c.cut && r.ok && again.ok && same(r.f, want) && same(again.f, want))) wrong.push(`${step}: ${c.cut} ${c.said} ${c.err} ${r.show} || again ${again.show}`);
      }
      check("joined into one: ended after each step, the next sync gives both devices the same lines, each once, and one line in the memory's index for the second file", !wrong.length, wrong.join(" || ")); }
    { // a folder Cellar leaves out that Attic changes, ended after each step of not taking it over, and of taking it over later
      const wrong: string[] = [], LIST = (await import("../server/notes")).IGNORE, all4 = { "plan/new.md": "new\n", "plan/next.md": "attic's\n", [SECOND]: "cellar's\n", "rest.md": "r2\n" };
      for (const [one, two] of [["merged", "second"], ["written", "taken"], ["moved", "recorded"], ["sent", "sent"]]) {
        const k = await apart(FROM, { ".gitignore": `${LIST}plan/\n`, "plan/next.md": "cellar's\n" }, { ...THERE, "plan/new.md": "new\n" }), c1 = await cutAt(k, one), here = notes(k.Y), r: any = await k.cellar(), now = notes(k.Y), sent = k.sent();
        if (!(c1.cut && [here, now].every((f) => f["plan/next.md"] === "cellar's\n" && !("plan/new.md" in f)) && now["rest.md"] === "r2\n" && r.state === "synced" && r.left.filter((l: any) => l.elsewhere).length === 2 && sent.includes("plan/new.md") && !k.history().includes("cellar's"))) wrong.push(`${one}: ${c1.cut} ${c1.said} ${c1.err} ${J(here)} ${J(now)} ${all(r)}`);
        put(k.Y, { ".gitignore": LIST }); const c2 = await cutAt(k, two), last = await once(k), again = await once(k); if (!(c2.cut && last.ok && again.ok && same(last.f, all4) && same(again.f, all4) && !readdirSync(join(k.Y, ".git")).some((x) => /^apad|lock/.test(x)))) wrong.push(`${two}, taken over: ${c2.cut} ${c2.said} ${c2.err} ${last.show} || again ${again.show} ${readdirSync(join(k.Y, ".git"))}`);
      }
      check("a folder left out here that another device changes: ended after any step, the next sync leaves the files here as they are; left out no more, and ended after any step of taking it over, both versions are there as two files, once", !wrong.length, wrong.join(" || ")); }
    { // git ended between two files: "todo" is written before "todo (from Cellar)" (the order of git's list)
      const cut = join(base, "git-cut.ts"); writeFileSync(cut, `const a = process.argv.slice(2), fs = require("node:fs"), i = a.indexOf("read-tree"), git = (...x) => Bun.spawnSync(["git", ...a.slice(0, i), ...x], { stdout: "pipe", stderr: "inherit", windowsHide: true }).stdout;
if (i > 0 && a.includes("-u") && !a.includes("-n")) { const M = a.find((x) => x.startsWith("--work-tree=")).slice(12);
  for (const f of git("diff-tree", "-r", "-z", "--name-only", a.at(-2), a.at(-1)).toString().split("\\0").filter(Boolean)) { const t = git("cat-file", "blob", a.at(-1) + ":" + f), p = M + "/" + f; if (fs.existsSync(p) && Buffer.from(t).equals(fs.readFileSync(p))) continue; fs.writeFileSync(p, t); process.exit(1); } }
const r = Bun.spawnSync(["git", ...a], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true }); process.exit(r.exitCode ?? 1);`);
      const k = await apart({ "todo": "one\n" }, { "todo": "cellar's\n" }, { "todo": "attic's\n" }), h = await on(MY, () => N.sync({ ...k.y, git: [process.execPath, cut] })), half = notes(k.Y), r = await once(k), want = { "todo": "attic's\n", "todo (from Cellar)": "cellar's\n" };
      check("both kept: git ended after the first of the two files, the next sync gives both devices the same two files", !h.ok && half["todo"] === "attic's\n" && r.ok && same(r.f, want), `${h.state} ${J(half)} || ${r.show}`);
      const m = await apart({ "todo": "one\n" }, { "todo": "cellar's\n" }, { "todo": "attic's\n" }); process.env.APAD_TEST_NOTES_BEFORE_APPLY = "todo\tmeanwhile\n"; const w = await m.cellar(); delete process.env.APAD_TEST_NOTES_BEFORE_APPLY;
      check("both kept: a note another program changes before the two files are written: neither is written", w.state === "held" && same(notes(m.Y), { "todo": "meanwhile\n" }), `${w.state} ${J(notes(m.Y))}`); }
    return;
  }
  { // the two texts; then the first device goes on with its note before it has heard of the second one
    const k = await apart(FROM, HERE, THERE), c = await k.cellar(), f = notes(k.Y); put(k.X, { "plan/next.md": "attic's, later\n" }); const a = await k.attic(), r = await once(k);
    check("the same note changed on both devices: after one sync each both have GitHub's version under its name and the other beside it, named by its device; the other notes went along, and both versions are in the history",
      c.ok && c.state === "synced" && J(c.both) === J([SECOND]) && all(c).includes(`both versions are kept, the second one as ${SECOND}`) && same(f, { "mine.md": "m\n", [SECOND]: "cellar's\n", "plan/next.md": "attic's\n", "rest.md": "r2\n" }) && ["cellar's", "attic's\n"].every((w) => k.history().includes(w)), `${c.state} ${J(c.both)} ${all(c)} ${J(f)}`);
    check("the first device edits its note after that: no second clash, its text arrives under the note's name", a.ok && !a.both.length && r.ok && !r.c.both.length && same(r.f, { "mine.md": "m\n", [SECOND]: "cellar's\n", "plan/next.md": "attic's, later\n", "rest.md": "r2\n" }), `${a.state} ${all(a)} || ${r.show}`);
    // a clash again
    const step = async (first: "attic" | "cellar", X: Files, Y: Files) => { put(k.X, X); put(k.Y, Y); const one = first === "attic" ? await k.attic() : await k.cellar(), two = first === "attic" ? await k.cellar() : await k.attic(), last = first === "attic" ? await k.attic() : await k.cellar(), f = notes(k.Y); return { both: two.both, f, ok: [one, two, last].every((o) => o.state === "synced") && same(f, notes(k.X)), show: `${all(one)} || ${all(two)} || ${all(last)} || ${J(f)} || ${J(notes(k.X))}` }; };
    const s1 = await step("attic", { "plan/next.md": "a3\n" }, { "plan/next.md": "cellar's\n" }), s2 = await step("attic", { "plan/next.md": "a4\n" }, { "plan/next.md": "c4\n" });
    check("a clash again: the same text again is the same second file, another text gets a number; nothing is written over", s1.ok && !s1.both.length && Object.keys(s1.f).length === 4 && s1.f["plan/next.md"] === "a3\n" && s1.f[SECOND] === "cellar's\n" && s2.ok && J(s2.both) === J(["plan/next (from Cellar) 2.md"]) && s2.f[SECOND] === "cellar's\n" && s2.f["plan/next (from Cellar) 2.md"] === "c4\n" && s2.f["plan/next.md"] === "a4\n", `${s1.show} ## ${s2.show}`);
    const s3 = await step("cellar", { [SECOND]: "a5\n" }, { [SECOND]: "c5\n" }), s4 = await step("attic", { [SECOND]: "a6\n", "plan/next (from Cellar) 2.md": "a7\n" }, { [SECOND]: "c6\n", "plan/next (from Cellar) 2.md": "c7\n" });
    check("a clash on a second file is named after the first one, never a twin of a twin; two such notes at once take two names", s3.ok && J(s3.both) === J(["plan/next (from Attic).md"]) && s3.f[SECOND] === "c5\n" && s3.f["plan/next (from Attic).md"] === "a5\n"
      && s4.ok && s4.both.length === 2 && s4.f[SECOND] === "a6\n" && s4.f["plan/next (from Cellar) 2.md"] === "a7\n" && J(["plan/next (from Cellar) 3.md", "plan/next (from Cellar) 4.md"].map((f) => s4.f[f]).sort()) === J(["c6\n", "c7\n"]) && Object.keys(s4.f).every((f) => f.split("(from").length <= 2), `${s3.show} ## ${s4.show}`);
  }
  { // deleted on one side
    const got: string[] = [];
    for (const [here, there, left] of [[{ "plan/next.md": null }, THERE, "attic's\n"], [HERE, { "plan/next.md": null }, "cellar's\n"]] as [Files, Files, string][]) { const k = await apart(FROM, here, there), r = await once(k); if (!(r.ok && !r.c.both.length && r.f["plan/next.md"] === left && !Object.keys(r.f).some((f) => f.includes("(from")))) got.push(r.show); }
    check("deleted on one device and changed on the other, both ways: the changed note stays on both, without a second file", !got.length, got.join(" || "));
  }
  { // deleted on one side, where a note like it is new: git would take the two for one that was renamed, and write the change into the wrong note
    const many = (a: number, end = "") => `${Array.from({ length: 30 }, (_, i) => `line ${i + a}`).join("\n")}\n${end}`, was = { "tasks/a.md": many(1) }, like = { "tasks/a.md": null, "tasks/b.md": many(1, "another task\n") }, edit = { "tasks/a.md": many(1, "changed\n") }, got: string[] = [];
    for (const [here, there] of [[like, edit], [edit, like]] as [Files, Files][]) { const k = await apart(was, here, there), r = await once(k); if (!(r.ok && !r.c.both.length && same(r.f, { "tasks/a.md": many(1, "changed\n"), "tasks/b.md": many(1, "another task\n") }))) got.push(r.show); }
    check("deleted on one device, where a note like it is new, and changed on the other, both ways: the change stays in its own note, the new note is as it was written", !got.length, got.join(" || "));
  }
  { // a file against a folder of its name
    const got: string[] = [];
    for (const [here, there, who] of [[{ "ideas": "a file\n" }, { "ideas/a.md": "in a folder\n" }, "Cellar"], [{ "ideas/a.md": "in a folder\n" }, { "ideas": "a file\n" }, "Attic"]] as [Files, Files, string][]) { const k = await apart(FROM, here, there), r = await once(k); if (!(r.ok && J(r.c.both) === J([`ideas (from ${who})`]) && same(r.f, { ...FROM, "ideas/a.md": "in a folder\n", [`ideas (from ${who})`]: "a file\n" }))) got.push(`${who}: ${r.show}`); }
    check("a file here and a folder of that name there, both ways: both stay, the file gets its device's name", !got.length, got.join(" || "));
  }
  { // bytes that are no text; the second name taken in another letter case; log.md
    const A = Buffer.from([1, 0, 2, 255]), C = Buffer.from([1, 0, 3, 254, 9]), k = await apart({ "x.dat": "x", "y.md": "y\n", "Y (from cellar).md": "taken\n", "log.md": "one\n" }, { "x.dat": C, "y.md": "yc\n", "log.md": "one\ncellar line\n" }, { "x.dat": A, "y.md": "ya\n", "log.md": "one\nattic line\n" }), r = await once(k), { "log.md": log = "", ...f } = r.f;
    check("several notes at once: what is no text is kept byte for byte, a second name that is taken in any letter case gets a number, log.md has the lines of both and no second file", r.ok && same(f, { "x.dat": A.toString("latin1"), "x (from Cellar).dat": C.toString("latin1"), "y.md": "ya\n", "y (from Cellar) 2.md": "yc\n", "Y (from cellar).md": "taken\n" }) && J(log.trim().split("\n").sort()) === J(["attic line", "cellar line", "one"]), r.show);
  }
  { // git's own files among the notes: one of each
    const from = { ".gitignore": N.IGNORE, ".gitattributes": N.ATTRIBUTES, "a.md": "a\n" }, k = await apart(from, { ".gitignore": `${N.IGNORE}*.bak\nown/\n!own/x.md\n`, ".gitattributes": `${N.ATTRIBUTES}*.y -diff\n`, "own/x.md": "only here\n", "z.bak": "only here\n" }, { ".gitignore": `${N.IGNORE}theirs/\n*.bak\n!z.bak`, ".gitattributes": `${N.ATTRIBUTES}*.x -diff\n` });
    put(k.Y, { "own/y.md": "only here\n" }); const r = await once(k), r2 = await once(k); put(k.Y, { "a.md": "a2\n" }); const r3 = await k.cellar(), a3 = await k.attic(), f = k.sent();
    check("the list of ignored files changed on both: one file with the lines of both, and what only this device leaves out is still not on GitHub after two more syncs; the attributes likewise", [r.c, r.a, r2.c, r2.a, r3, a3].every((o) => o.state === "synced") && !r.c.both.length && [k.X, k.Y].every((M) => read(join(M, ".gitignore")) === `${N.IGNORE}theirs/\n*.bak\n!z.bak\n${N.IGNORE}*.bak\nown/\n` && read(join(M, ".gitattributes")) === `${N.ATTRIBUTES}*.x -diff\n*.y -diff\n`)
      && J(f) === J([".gitattributes", ".gitignore", "README.md", "a.md"]) && read(join(k.Y, "own", "y.md")) === "only here\n" && read(join(k.Y, "z.bak")) === "only here\n", `${r.show} || ${all(r3)} || ${f} || ${J(read(join(k.Y, ".gitignore")))} || ${J(read(join(k.Y, ".gitattributes")))}`);
    const j = (a: string, b: string) => B.joinLines(Buffer.from(a, "latin1"), Buffer.from(b, "latin1")).toString("latin1");
    check("joining the lists: Windows line ends, a byte-order mark and signs of any encoding do not matter, nothing is there twice", J([j("a\r\nb\r\n", "b\nc\n"), j("", "\xef\xbb\xbfa\n\n"), j("a", "a\r\n"), j("a\n", "\xe9\n!a\n\xe9\n")]) === J(["a\r\nb\r\nc\n", "a\n", "a", "a\n\xe9\n"]), J([j("a\r\nb\r\n", "b\nc\n"), j("", "\xef\xbb\xbfa\n\n"), j("a", "a\r\n"), j("a\n", "\xe9\n!a\n\xe9\n")]));
  }
  { // a list that leaves everything out but some files
    const from = "*\n!*.md\n!.gitignore\n", k = await apart({ ".gitignore": from, "a.md": "a\n" }, { ".gitignore": `${from}drafts/\n`, "drafts/d.md": "only here\n" }, { ".gitignore": `${from}old/\n` }), r = await once(k); put(k.Y, { "new.md": "new\n", "x.txt": "only here\n" }); const r2 = await once(k), f = k.sent();
    check("a list that takes in only some files, changed on both: a new note of that kind still syncs, and what either device leaves out does not", [r.c, r.a, r2.c, r2.a].every((o) => o.state === "synced") && read(join(k.X, "new.md")) === "new\n" && f.includes("new.md") && !f.some((x) => /drafts|x\.txt/.test(x)) && read(join(k.X, ".gitignore")) === `${from}old/\ndrafts/\n`, `${r2.show} || ${f} || ${J(read(join(k.Y, ".gitignore")))}`);
    const j = (a: string, b: string) => B.joinLines(Buffer.from(a), Buffer.from(b)).toString(), got = [j("*.png\n", "*\n!*.md\n"), j("*\n!*.md\n!*.txt\n", "*\n!*.md\n"), j("*\n!*.md\na*\n!*.txt\n", "*\n!*.md\n"), j("*.bak\n!z.bak\n", "*.bak\n")];
    check("joining such lists: only here, or with an exception only there, what each leaves out stays out and what both take in stays in", J(got) === J(["*.png\n*\n!*.md\n*.png\n", "*\n!*.md\n!*.txt\n*\n!*.md\n", "*\n!*.md\na*\n!*.txt\n*\n!*.md\na*\n", "*.bak\n!z.bak\n*.bak\n"]), J(got));
  }
  { // the notes that become one, as texts: ancestor, GitHub's, this device's
    const j = (from: string | null, g: string, h: string, kind: "lines" | "task" | "index" = "lines") => B.joinText(kind, from === null ? null : Buffer.from(from), Buffer.from(g), Buffer.from(h))?.toString() ?? null; let wrong: string[] = [];
    /** the same whoever is first, and joined again with either of the two */
    const is = (what: string, was: string | null, g: string, h: string, want: string | null, kind: "lines" | "task" = "lines") => { for (const [way, a, b] of [["", g, h], [", the other first", h, g], ...(want === null ? [] : [[", again with one", want, g], [", again with the other", want, h]])] as [string, string, string][]) { const got = j(was, a, b, kind); if (got !== want) wrong.push(`${what}${way}: ${J(got)} instead of ${J(want)}`); } };
    const L = "# Ideas\n\n## Now\n- a\n- b\n\n## Later\n- c\n", T = "# Task: t\nState: open\nDone-when:\n- [ ] x\n\nLog:\n- one\n";
    is("added under two headings, one removed, one changed", L, "# Ideas\n\n## Now\n- a\n- g\n\n## Later\n- c\n- g2\n", "# Ideas\n\n## Now\n- a, more\n- b\n- h\n\n## Later\n- c\n- h2\n", "# Ideas\n\n## Now\n- a, more\n- h\n- g\n\n## Later\n- c\n- g2\n- h2\n");
    is("one ticked, one added a line to that item and one behind it", "- [ ] a\n", "- [x] a\n", "- [ ] a\n  how\n- h\n", "- [x] a\n  how\n- h\n"); is("both ticked it, one added", "- [ ] a\n", "- [x] a\n", "- [x] a\n- h\n", "- [x] a\n- h\n"); is("the same added on both", "- a\n", "- a\n- n\n", "- a\n- n\n- h\n", "- a\n- n\n- h\n");
    is("the same words under two items", "- a\n", "- a\n- g\n  see there\n", "- a\n- h\n  see there\n", "- a\n- g\n  see there\n- h\n  see there\n"); is("a comment on one line", "- a\n", "- a\n\n<!-- g -->\n", "- a\n- h\n", "- a\n- h\n\n<!-- g -->\n");
    is("Windows line ends on both", "- a\r\n", "- a\r\n- g\r\n", "- a\r\n- h\r\n", "- a\r\n- g\r\n- h\r\n"); is("on one", "- a\n", "- a\n- g\n", "- a\r\n- h\r\n", "- a\r\n- g\r\n- h\r\n"); is("no last line end", "- a", "- a\n- g", "- a\n- h", "- a\n- g\n- h"); is("a byte-order mark on one", "- a\n", "- a\n- g\n", "\ufeff- a\n- h\n", "\ufeff- a\n- g\n- h\n");
    is("a task: both logs", T, `${T}- g\n  more\n`, `${T}- h\n  more\n- h2\n`, `${T}- g\n  more\n- h\n  more\n- h2\n`); is("a task: ticked and logged", T, T.replace("[ ]", "[x]"), `${T}- h\n`, `${T}- h\n`.replace("[ ]", "[x]"));
    for (const [what, was, g, h] of [["the same line changed on both", "- a\n- b\n", "- a1\n- b\n", "- a2\n- b\n"], ["one ticked, one removed", "- [ ] a\n- b\n", "- [x] a\n- b\n", "- b\n"], ["no ancestor", null, "- a\n- g\n", "- a\n- h\n"], ["an ancestor with git's marks", "<<<<<<< x\n- a\n=======\n- b\n>>>>>>> y\n", "- a\n- g\n", "- a\n- b\n"],
      ["a new heading", "# M\n- a\n", "# M\n- a\n\n## G\n- g\n", "# M\n- a\n- h\n"], ["a heading twice", "# M\n- a\n# M\n- b\n", "# M\n- a\n- g\n# M\n- b\n", "# M\n- a\n# M\n- b\n- h\n"], ["one of two equal lines removed", "- a\n- a\n", "- a\n", "- a\n- a\n- h\n"], ["an equal line beside the first", "- a\n", "- a\n- a\n", "- a\n- h\n"], ["the same added at two places", "- a\n- b\n", "- a\n- n\n- b\n", "- a\n- b\n- n\n"], ["ticked and written again unticked", "- [ ] a\n", "- [ ] a\n- b\n- [ ] a\n", "- [x] a\n"], ["both share some", "- a\n", "- a\n- n\n- g\n", "- a\n- h\n- n\n"],
      ["a line added to an item that is gone", "- a\n- b\n  old\n- c\n", "- a\n- c\n", "- a\n- b\n  old\n  new\n- c\n"], ["a paragraph removed", "- a\n\nwords\n", "- a\n", "- a\n\nwords\n- h\n"], ["a block on both", "- a\n", "- a\n```\ng\n```\n", "- a\n```\nh\n```\n"], ["a comment on both", "- a\n", "- a\n<!-- g\n-->\n", "- a\n<!-- h\n-->\n"], ["a line that makes a heading", "- a\n", "- a\n\nDone\n----\n", "- a\n- h\n"],
      ["a list with such a word: its state changed too", T, `${T}- g\n`, `${T}- h\n`.replace("open", "done")]] as [string, string | null, string, string][]) is(what, was, g, h, null);
    { // the fields of a task
      const F = T.replace("State: open\n", "State: open\nLeft: the page\nOwner: a\n"), set = (t: string, f: string, to: string) => t.replace(new RegExp(`^${f}:.*\n`, "m"), to && `${f}: ${to}\n`), log = (x: string) => `${F}- ${x}\n`;
      for (const f of ["State", "Left", "Owner"]) is(`a task: one side wrote ${f} anew, the other logged`, F, log("g"), set(F, f, "new"), set(log("g"), f, "new"), "task");
      for (const f of ["Step", "Needs you", "Waits for"]) { const W = F.replace("Left: the page", `${f}: the page`); is(`a task: one side wrote ${f} anew, the other logged`, W, `${W}- g\n`, set(W, f, "new"), set(`${W}- g\n`, f, "new"), "task"); }
      is("a task: another field on each side, and both logged", F, set(log("g"), "State", "done 2027-01-02"), set(log("h"), "Left", "nothing"), set(set(`${log("g")}- h\n`, "State", "done 2027-01-02"), "Left", "nothing"), "task");
      is("a task: one side asks, the other logged", F, log("g"), F.replace("Owner:", "Needs you: which one?\nOwner:"), log("g").replace("Owner:", "Needs you: which one?\nOwner:"), "task"); is("a task: one side took a field out", F, log("g"), set(F, "Left", ""), set(log("g"), "Left", ""), "task"); is("a task: asked behind the log", T, `${T}- g\n`, `${T}Needs you: b\n`, `${T}- g\nNeeds you: b\n`, "task");
      is("a task: the same on both", F, set(log("g"), "State", "done"), set(log("h"), "State", "done"), set(`${log("g")}- h\n`, "State", "done"), "task"); is("a task: Windows line ends", F.replaceAll("\n", "\r\n"), log("g").replaceAll("\n", "\r\n"), set(F, "State", "done").replaceAll("\n", "\r\n"), set(log("g"), "State", "done").replaceAll("\n", "\r\n"), "task");
      const L2 = F.replace("Left: the page\n", "Left: two things\n- p\n- q\n");
      for (const [what, was, g, h] of [["both wrote the same field anew", F, set(F, "State", "done"), set(log("h"), "State", "paused")], ["both ask something else", T, `${T}Needs you: a\n`, `${T}Needs you: b\n`], ["one wrote it anew, the other took it out", F, set(F, "Left", "less"), set(F, "Left", "")], ["a field twice", F, log("g").replace("Owner:", "Left: b\nOwner:"), set(F, "State", "done")], ["a field that moved", F, log("g"), `${set(F, "Left", "")}Left: the page\n`],
        ["another field than these", T.replace("State", "Goal"), `${T}- g\n`.replace("State", "Goal"), T.replace("State: open", "Goal: other")], ["one wrote it anew, the other changed what is under it", L2, L2.replace("two things", "one thing"), L2.replace("- p\n", "")], ["one took it out with what is under it, the other added there", L2, L2.replace("Left: two things\n- p\n- q\n", ""), L2.replace("- q\n", "- q\n- r\n")], ["its text goes on, and both changed it", F.replace("the page", "the page\n  and more"), F.replace("the page", "less\n  and more"), F.replace("the page", "the page\n  and other")]] as [string, string, string, string][]) is(`a task: ${what}`, was, g, h, null, "task");
      check("joining a task's fields: one that only one side wrote anew, added or took out is as that side has it, beside what the other logged; both to different texts, or in doubt, two files; in a list such a line stays a heading", !wrong.length, wrong.join("\n")); wrong = [];
    }
    for (const [what, b] of [["no text", Buffer.from([45, 0, 10])], ["another encoding", Buffer.from("- \xe9\n", "latin1")]] as const) if (B.joinText("lines", Buffer.from("- a\n"), Buffer.from("- a\n- g\n"), b)) wrong.push(what);
    const own = ["memory/MEMORY.md", "work/ideas/BACKLOG.md", "work/tasks/a.md", ".gitignore", "memory/a.md", "work/HANDOVER.md", "work/STATUS.md", "work/tasks/in/a.md", "x/memory/MEMORY.md", "work/tasks/a.txt", "BACKLOG.md"].map(B.kindOf); if (J(own) !== J(["index", "lines", "task", "git", ...Array(7).fill(null)])) wrong.push(J(own));
    check("joining, by hand: what each side added, ticked or removed under headings both have is there, the same bytes whoever is first and joined again; in doubt nothing", !wrong.length, wrong.join("\n")); wrong = [];
    { // the index of Claude's memory that two devices each began for themselves
      const both = (what: string, g: string, h: string, want: string | null) => { for (const [way, a, b] of [["", g, h], [", the other first", h, g], ...(want === null ? [] : [[", again with one", want, g], [", again with the other", h, want], [", with itself", want, want]])] as [string, string, string][]) { const got = j(null, a, b, "index"); if (got !== want) wrong.push(`${what}${way}: ${J(got)} instead of ${J(want)}`); } };
      both("each its own lines", "# Memory\n\n- [G](g.md) — g\n- [S](s.md) — s\n", "# Memory\n- [H](h.md) — h\n- [S](s.md) — s\n", "# Memory\n\n- [G](g.md) — g\n- [S](s.md) — s\n- [H](h.md) — h\n");
      both("the same headings, the first of them empty on one", "# M\n## P\n- p\n", "# M\n\n- m\n\n## P\n\n- q\n", "# M\n\n- m\n\n## P\n\n- q\n- p\n"); both("the same line under two headings", "# A\n- x\n# B\n- y\n", "# A\n- z\n# B\n- x\n", "# A\n- x\n- z\n# B\n- y\n- x\n");
      for (const [what, g, h] of [["other titles over the same part", "# Memory\n\n## Project\n- g\n", "# Memory index\n\n## Project\n- h\n"], ["a title on one side only", "# Memory\n\n## Project\n- g\n", "## Project\n- h\n"], ["a skipped level", "# A\n\n### C\n- g\n", "# A\n\n# B\n- h\n"], ["another order", "# A\n- g\n# B\n", "# B\n# A\n- h\n"], ["a heading more", "# A\n- g\n", "# A\n- g\n## Sub\n- h\n"], ["the same words at two levels", "# A\n- g\n## A\n- h\n# A\n", "# A\n- g\n"], ["a line twice", "- g\n- a\n- g\n", "- h\n"], ["ticked on one side", "- [ ] g\n- a\n", "- [x] g\n- h\n"], ["the text of one item goes on in two ways", "- a\n  more\n", "- a\n  other\n"]] as const) both(`two files: ${what}`, g, h, null);
      both("no heading, no last line end, Windows line ends on one", "- g", "- h\r\n", "- g\n- h\n"); both("Windows line ends on both", "- g\r\n", "- h\r\n", "- g\r\n- h\r\n");
      both("one has all of the other", "# M\n- a\n\n\n- b\n", "# M\n\n- b\n", "# M\n- a\n\n\n- b\n"); both("one is empty", "", "- a\n", "- a\n"); both("the same lines in another order", "- b\n- a\n", "- a\n- b\n", "- a\n- b\n");
      both("an item with items of its own", "- a\n  - g\n", "- a\n  - h\n- k\n", "- a\n  - g\n  - h\n- k\n"); both("the rest of an item", "- a\n  more\n", "- h\n", "- a\n  more\n- h\n"); both("items under one item, set in differently", "- a\n  - b\n", "- a\n    - c\n", "- a\n    - c\n  - b\n");
      for (const [what, g] of [["a sentence", "# M\n\nwhat I know\n- a\n"], ["a block", "- a\n```\n- b\n```\n"], ["a heading twice", "# M\n- a\n# M\n- b\n"], ["a table", "| a |\n"]]) both(`more than list and headings: ${what}`, g, "- h\n", null);
      for (const x of ["- g\n", "# M\n- g\n"]) if (j(null, x, "- h\n") !== null) wrong.push("another note without an ancestor was joined"); const was = "- a\n"; if (j(was, "- a\n- g\n", "- a\n- h\n", "index") !== "- a\n- g\n- h\n" || j("- a\n- b\n", "- a\n", "- a\n- b\n- h\n", "index") !== "- a\n- h\n") wrong.push("with an ancestor the index is joined as before"); }
    check("joining the index two devices each began for themselves: with the same headings every line of both, the same bytes whoever is first and joined again; with other headings, or more than list items in it, nothing", !wrong.length, wrong.join("\n")); wrong = [];
    { // the same with pairs made at random (the numbers are the same in every run)
      let seed = 20261226, one = 0; const n = (k: number) => (seed = (seed * 48271) % 2147483647) % k, HEADS = ["# M", "## P", "### Q", "# N", "Log:"], words = ["a", "b", "c", "d", "e"];
      const make = (hs: string[]) => { const part = () => { let t = "", left = [...words]; for (let k = n(4); k--; ) { const w = left.splice(n(left.length), 1)[0]; t += `- ${w}\n${n(4) ? "" : "\n"}`; let sub = [...words]; for (let j = n(3); j--; ) t += `  - ${sub.splice(n(sub.length), 1)[0]}\n`; if (!n(12)) t += "  more\n"; } return t; }; return (n(4) ? "" : part()) + hs.map((h) => `${h}\n${n(2) ? "\n" : ""}${part()}${n(2) ? "\n" : ""}`).join(""); };
      /** each line with the heading and the item it stands under, as often as it is there */
      const lines = (t: string) => { const by = new Map<string, number>(); let head = "", item = ""; for (const l of t.split("\n")) { if (!l.trim()) continue; if (/^(#|Log:)/.test(l)) { head = l; item = ""; } else if (l.startsWith("- ")) item = l; const k = J([head, item, l]); by.set(k, (by.get(k) ?? 0) + 1); } return by; };
      for (let i = 0; i < 2000 && wrong.length < 5; i++) {
        const hs = HEADS.filter(() => n(2)), g = make(hs), h = make(n(4) ? hs : HEADS.filter(() => n(2))), r = j(null, g, h, "index"); if (j(null, h, g, "index") !== r) { wrong.push(`the other first: ${J([g, h])}`); continue; } if (r === null) continue; one++;
        const [a, b, c] = [g, h, r].map(lines); if ([...new Set([...a.keys(), ...b.keys(), ...c.keys()])].some((k) => c.get(k) !== Math.max(a.get(k) ?? 0, b.get(k) ?? 0))) wrong.push(`lost or twice: ${J([g, h, r])}`);
        if ([[r, g], [g, r], [r, h], [h, r], [r, r]].some(([x, y]) => j(null, x, y, "index") !== r)) wrong.push(`joined again: ${J([g, h, r])}`);
      }
      check("2,000 pairs of such indexes made at random: the same bytes whoever is first, joined again nothing changes, and under each heading and item every line of both, none lost, none twice", !wrong.length && one > 500 && one < 1900, `${one} joined; ${wrong.join("\n")}`); wrong = []; }
    is("moved under another heading, a line added", "## Now\n- ship it\n- b\n\n## Done\n- a\n", "## Now\n- ship it\n- b\n- new\n\n## Done\n- a\n", "## Now\n- b\n\n## Done\n- a\n- ship it\n", null);
    is("an item written once more, open, and the first ticked; ticked on the other too", "- a\n- [ ] b\n", "- [ ] b\n- a\n- [x] b\n- g\n", "- a\n- [x] b\n- [ ] h\n", "- [ ] b\n- a\n- [x] b\n- [ ] h\n- g\n"); is("the same, ticked only on the other", "- a\n- [ ] b\n", "- [ ] b\n- a\n- [ ] b\n", "- a\n- [x] b\n", null); is("written once more on one, removed on the other", "- k\n- a\n", "- a\n- k\n- a\n", "- k\n", null);
    is("a log's line a second time, another line", "Log:\n- tests passed\n- fix\n", "Log:\n- tests passed\n- fix\n- more\n", "Log:\n- tests passed\n- fix\n- tests passed\n", "Log:\n- tests passed\n- fix\n- more\n- tests passed\n");
    is("another order, a line added", "- a\n- b\n- c\n", "- a\n- b\n- c\n- d\n", "- c\n- a\n- b\n", null);
    { const D = "Log:\n- 2026-12-01 a\n", d = (n: string, w: string) => `- 2026-12-${n} ${w}\n`;
      is("a log's entries by their day", D, `${D}${d("02", "g")}  more\n${d("05", "g")}`, `${D}${d("03", "h")}`, `${D}${d("02", "g")}  more\n${d("03", "h")}${d("05", "g")}`); is("each side's own order kept", D, `${D}${d("05", "g")}${d("02", "g2")}`, `${D}${d("03", "h")}`, `${D}${d("03", "h")}${d("05", "g")}${d("02", "g2")}`);
      is("the rest of an item before a new one in it", "- k\n", "- k\n  which fails\n", "- k\n  - retried once\n", "- k\n  which fails\n  - retried once\n"); is("both go on with one item", "- k\n", "- k\n  g\n", "- k\n  h\n", null); }
    check("joining: a log stays in the order of its days, and an item whole", !wrong.length, wrong.join("\n")); wrong = [];
    check("joining: a line moved, put in another order or written a second time on one device is never dropped for what the other added", !wrong.length, wrong.join("\n")); wrong = [];
    is("the same line under two new headings", "## A\n- k\n", "## A\n- k\n\n## B\n- [ ] release\n", "## A\n- k\n\n## C\n- [ ] release\n", null); is("the same line under two headings", "## A\n- k\n\n## B\n- l\n", "## A\n- k\n- release\n\n## B\n- l\n", "## A\n- k\n\n## B\n- l\n- release\n", "## A\n- k\n- release\n\n## B\n- l\n- release\n");
    is("removed on one, the same words elsewhere on the other", "## A\n- review\n- k\n\n## B\n- z\n", "## A\n- k\n\n## B\n- z\n", "## A\n- review\n- k\n\n## B\n- z\n\n## C\n- review\n", null);
    check("joining: equal words under several headings are several lines", !wrong.length, wrong.join("\n")); wrong = [];
    is("a heading removed, a line added under it", "## Now\n- a\n\n## Done\n- b\n", "## Now\n- a\n- b\n", "## Now\n- a\n\n## Done\n- b\n- c\n", null); is("a line above the first heading that one removed", "- z\n", "## New\n- z\n", "- z\n- c\n", null);
    check("joining: no line ends up under a heading it did not have", !wrong.length, wrong.join("\n")); wrong = [];
    { // told by what is done with a text at each limit, and by the memory a program of its own needs: never by time
      const long = (n: number) => `- ${"x".repeat(n - 3)}\n`, many = (n: number, w = "") => Array.from({ length: n }, (_, i) => `- ${w}${i}\n`).join(""), M = 1024 * 1024;
      if (j(long(M - 9), `${long(M - 9)}- g\n`, `${long(M - 9)}- h\n`) === null) wrong.push("just under the size: not joined"); if (j(long(M + 1), `${long(M + 1)}- g\n`, `${long(M + 1)}- h\n`) !== null) wrong.push("over the size: joined"); if (j(many(20001), `${many(20001)}- g\n`, `${many(20001)}- h\n`) !== null) wrong.push("too many lines: joined");
      if (j("- a\n", `- a\n${many(19000, "g")}`, `- a\n${many(900, "h")}`)?.length !== 4 + many(19000, "g").length + many(900, "h").length) wrong.push("many lines on both: not joined");
      const peak = async (item: number, under: number) => {
        const p = Bun.spawn([process.execPath, "-e", `const { joinText } = await import(${J(join(import.meta.dir, "..", "server", "notes-both.ts"))}); const was = "- " + "x".repeat(${item}) + "\\n" + Array.from({ length: ${under} }, (_, i) => "  l" + i + "\\n").join(""); const r = joinText("lines", Buffer.from(was), Buffer.from(was + "- g\\n"), Buffer.from(was + "- h\\n")); console.log(r?.length === was.length + 8);`], { stdout: "pipe", stderr: "pipe", windowsHide: true });
        const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); if (out.trim() !== "true") wrong.push(`an item of ${item} with ${under} lines: ${out} ${err}`); return p.resourceUsage()!.maxRSS;
      };
      const small = await peak(10, 400), big = await peak(500_000, 400); if (big > 5 * small) wrong.push(`an item of 500 kB with 400 lines under it takes ${(big / small).toFixed(1)} times the memory of a small one`);
    }
    check("joining: a text over 1 MB or 20,000 lines stays two files, told before it is compared; a long item with many lines under it needs no more memory than its size", !wrong.length, wrong.join("\n"));
    // 3000 pairs made by chance; what must hold is counted in the texts, not asked of the way they are joined. APAD_JOIN_SEED repeats a run
    const seed = Number(process.env.APAD_JOIN_SEED) || randomBytes(4).readUInt32LE(); let x = seed; const rnd = (n: number) => { x = (x + 0x6d2b79f5) | 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
    const bad: string[] = [], count = { joined: 0, plain: 0, two: 0 }; let made = 0;
    /** every line with its heading and the item it stands under */
    const lines = (t: string) => { let head = "", item = ""; return t.split(/\r?\n/).filter((l) => l.trim()).map((l) => { if (/^(#|\w+:)/.test(l)) { head = l; item = ""; } else if (!l.startsWith(" ")) item = l.replace("[x]", "[ ]"); return `${head} | ${l.startsWith(" ") ? `${item} / ` : ""}${l}`; }); };
    const times = (ls: string[]) => { const m = new Map<string, number>(); for (const l of ls) m.set(l, (m.get(l) ?? 0) + 1); return m; }, words = (l: string) => l.slice(l.indexOf(" | ") + 3).replace("[x]", "[ ]");
    const inOrder = (part: string[], ls: string[]) => { let i = 0; for (const l of ls) if (l === part[i]) i++; return i === part.length; };
    interface Part { head: string; items: string[][] }
    for (let i = 0; i < 3000; i++) {
      const wild = i % 3 === 0, few = rnd(4) === 0, fresh = (n: string) => `${n} ${++made}`; // few: words that come again and again
      const item = () => [few && rnd(2) ? `- ${"abc"[rnd(3)]}` : fresh(rnd(2) ? "- [ ] do" : "- line"), ...(rnd(4) ? [] : [few ? "  more" : fresh("  more")])], part = (): Part => ({ head: fresh("## Part"), items: Array.from({ length: rnd(4) }, item) });
      const was: Part[] = [{ head: rnd(2) ? "# List" : "Log:", items: Array.from({ length: rnd(5) }, item) }, ...Array.from({ length: rnd(3) }, part)], touched = new Set<string>(); let clean = true, moved = false;
      const text = (ps: Part[], end: string, last: boolean) => ps.map((p) => [p.head, ...p.items.flat()].join(end)).join(end + end) + (last ? end : "");
      const edit = (chance: boolean) => {
        const ps = was.map((p) => ({ head: p.head, items: p.items.map((x) => [...x]) }));
        for (let n = 1 + rnd(4); n--; ) {
          const p = ps[rnd(ps.length)], at = rnd(p.items.length + 1), one = p.items[at], old = one && was.some((w) => w.items.some((o) => o[0] === one[0])), what = rnd(chance ? 9 : 4), alone = () => { if (touched.has(one[0])) clean = false; touched.add(one[0]); };
          if (what < 2 || !one) p.items.splice(at, 0, item()); else if (what === 2) { if (old) { alone(); p.items.splice(at, 1); } } else if (what === 3) { if (old && one[0].includes("[ ]")) { alone(); one[0] = one[0].replace("[ ]", "[x]"); } }
          else { clean = false; const q = ps[rnd(ps.length)]; if (what === 4) { p.items.splice(at, 1); q.items.splice(rnd(q.items.length + 1), 0, one); } else if (what === 5) one[one.length - 1] += ", changed"; else if (what === 6) p.items.splice(rnd(p.items.length + 1), 0, [...one]); else if (what === 7) ps.push({ head: fresh("## Part"), items: [[...one]] }); else if (ps.length > 1) { const k = 1 + rnd(ps.length - 1), [gone] = ps.splice(k, 1); if (rnd(2)) ps[k - 1].items.push(...gone.items); } }
        }
        return ps;
      };
      const [pg, ph] = [edit(wild), edit(wild && !!rnd(3))], ends = () => [rnd(8) ? "\n" : "\r\n", !!rnd(5)] as const, [w, g, h] = [was, pg, ph].map((p) => text(p, ...ends())), r = j(w, g, h); if (g === h) continue;
      const fail = (why: string) => bad.push(`${i}, ${why}: ${J([w, g, h, r])}`), [W_, G_, H_] = [w, g, h].map(lines), [nW, nG, nH] = [W_, G_, H_].map(times), of = (m: Map<string, number>, l: string) => m.get(l) ?? 0;
      for (const m of [nG, nH]) { const gone = new Set([...nW.keys()].filter((l) => of(m, l) < of(nW, l) && !(l.includes("[ ]") && m.has(l.replace("[ ]", "[x]")))).map(words)); if ([...m.keys()].some((l) => of(m, l) > of(nW, l) && gone.has(words(l)))) moved = true; }
      if (j(w, h, g) !== r) fail("the other order gives other bytes"); if (clean && !wild && !few) { count.plain++; if (r === null) fail("plain and not joined"); } if (r === null) { count.two++; continue; }
      count.joined++; if (moved) fail("joined though a line moved"); if (j(w, r, g) !== r || j(w, r, h) !== r) fail("joined again it is another");
      // an item the note had, written once more on one side: to copy it open and tick the first leaves as many open ones as before, so a count of
      // the open ones alone reads as "left alone". The item is counted with its tick aside, and the side that has more of it says how each stands (where the other still has it: removed there, it is not plain)
      const R_ = lines(r), nR = times(R_), [aW, aG, aH] = [W_, G_, H_].map((ls) => times(ls.map((l) => l.replace("[x]", "[ ]")))), want = (l: string) => { const k = l.replace("[x]", "[ ]"), [b, c, d] = [of(nW, l), of(nG, l), of(nH, l)], [B_, C, D] = [of(aW, k), of(aG, k), of(aH, k)]; if (B_ && C !== D && Math.min(C, D) >= B_) return C > D ? c : d; return c === d || d === b ? c : c === b ? d : c > b && d > b ? Math.max(c, d) : NaN; };
      for (const l of new Set([...W_, ...G_, ...H_, ...R_])) if (of(nR, l) !== want(l)) fail(`${J(l)} is there ${of(nR, l)} times, not ${want(l)}`);
      for (const S of [G_, H_]) if (!inOrder(S.filter((l) => nR.has(l)), R_)) fail("another order than on a side"); if (r.includes("\r\n") && /[^\r]\n/.test(r)) fail("two kinds of line ends");
    }
    check(`joining, 3000 pairs by chance (seed ${seed}: ${count.joined} joined, ${count.two} left as two files, ${count.plain} plain ones, all joined): under each heading each line stands as often as it has to and in its order, or both files stay; the same bytes whoever is first, and joined again`, !bad.length && count.plain > 800 && count.two > 300, `${bad.length} ${bad.slice(0, 5).join("\n")}`);
  }
  { // the same in the notes of two devices, whichever syncs first
    const T = "# Task: t\nState: open\n\nLog:\n- one\n", M = "# Memory\n\n- [Plan](plan.md): the plan\n- [Old](old.md): old\n", from = { "work/tasks/t.md": T, "work/tasks/u.md": T, "work/tasks/v.md": T, "work/ideas/BACKLOG.md": "# Ideas\n- a\n- b\n", "work/HANDOVER.md": "one\n", "memory/MEMORY.md": M, "memory/plan.md": "one\n" }, wrong: string[] = [];
    const desk = { "work/tasks/t.md": `${T}- desk\n`, "work/tasks/u.md": T.replace("open", "paused"), "work/tasks/v.md": `${T}- desk\n`, "work/ideas/BACKLOG.md": "# Ideas\n- a\n- b\n- desk\n", "work/HANDOVER.md": "desk\n", "memory/MEMORY.md": `${M}- [Desk](desk.md)\n`, "memory/plan.md": "desk\n", "memory/desk.md": "d\n" }, lap = { "work/tasks/t.md": `${T}- lap\n`, "work/tasks/u.md": `${T}- lap\n`.replace("open", "done"), "work/tasks/v.md": `${T}- lap\n`.replace("open", "done"), "work/ideas/BACKLOG.md": "# Ideas\n- a\n- lap\n", "work/HANDOVER.md": "lap\n", "memory/MEMORY.md": M.replace("- [Old](old.md): old\n", "- [Lap](lap.md)\n"), "memory/plan.md": "lap\n", "memory/lap.md": "l\n" };
    for (const [first, second, a, b] of [[desk, lap, "desk", "lap"], [lap, desk, "lap", "desk"]] as [Files, Files, string, string][]) {
      const k = await apart(from, second, first), r = await once(k), r2 = await once(k), two = "(from Cellar).md", line = raw(`- [plan (from Cellar)](<plan ${two}>) — second version, join it into the first (plan.md), then delete it and this line\n`), name = (x: string) => `- [${x === "desk" ? "Desk" : "Lap"}](${x}.md)\n`;
      const want = { "work/tasks/t.md": `${T}- desk\n- lap\n`, "work/tasks/v.md": `${T}- desk\n- lap\n`.replace("open", "done"), "work/tasks/u.md": first["work/tasks/u.md"] as string, [`work/tasks/u ${two}`]: second["work/tasks/u.md"] as string, "work/ideas/BACKLOG.md": "# Ideas\n- a\n- desk\n- lap\n", "work/HANDOVER.md": `${a}\n`, [`work/HANDOVER ${two}`]: `${b}\n`, "memory/MEMORY.md": `# Memory\n\n- [Plan](plan.md): the plan\n${line}${name("desk")}${name("lap")}`, "memory/plan.md": `${a}\n`, [`memory/plan ${two}`]: `${b}\n`, "memory/desk.md": "d\n", "memory/lap.md": "l\n" };
      if (!(r.ok && J([...r.c.both].sort()) === J([`memory/plan ${two}`, `work/HANDOVER ${two}`, `work/tasks/u ${two}`]) && same(r.f, want) && r2.ok && !r2.c.both.length && same(r2.f, want) && ["desk\n", "lap\n"].every((w) => k.history().includes(w)))) wrong.push(`${a} first: ${r.show} || again ${r2.show}`);
    }
    check("lists and logs of tasks changed on two devices are one file with the lines of both, whichever syncs first; so is a task that both logged and whose state one changed; one whose state both changed, the hand-over and a file of the memory are two, and the memory's index names the second one, once; the next sync changes nothing", !wrong.length, wrong.join(" ## "));
    { // nothing in common: both had notes before they met
      const k = await apart({ "a.md": "a\n" }, { "work/ideas/BACKLOG.md": "# Ideas\n- both\n- c\n", "work/tasks/t.md": `${T}- c\n` }, { "work/ideas/BACKLOG.md": "# Ideas\n- both\n- d\n", "work/tasks/t.md": `${T}- d\n` }), r = await once(k);
      check("made on both devices: a list and a task are two files each", r.ok && same(r.f, { "a.md": "a\n", "work/ideas/BACKLOG.md": "# Ideas\n- both\n- d\n", "work/ideas/BACKLOG (from Cellar).md": "# Ideas\n- both\n- c\n", "work/tasks/t.md": `${T}- d\n`, "work/tasks/t (from Cellar).md": `${T}- c\n` }), r.show); }
    { // an index this device does not send is not written into: that would stop the sync of the whole project
      const secret = `token = ${"gh" + "p_"}${"a1B2c3D4e5".repeat(4).slice(0, 36)}\n`, k = await apart(from, { "memory/plan.md": "lap\n", "memory/MEMORY.md": M + secret }, { "memory/plan.md": "desk\n" }), r = await k.cellar(), f = notes(k.Y);
      check("a memory's index that is left out here gets no line for a second file, and the project syncs on", r.state === "synced" && f["memory/plan (from Cellar).md"] === "lap\n" && f["memory/MEMORY.md"] === M + secret, `${r.state} ${all(r)} ${J(f)}`); }
    { // both copied what they knew before either had the other's
      const k = await apart({ "n.md": "n\n" }, { "memory/MEMORY.md": "# Memory\n\n- [Lap](lap.md) — l\n", "memory/lap.md": "l\n" }, { "memory/MEMORY.md": "# Memory\n\n- [Desk](desk.md) — d\n", "memory/desk.md": "d\n" }), r = await once(k);
      check("two devices that both began a memory before either had the other's: one index with the lines of both, the same bytes on both, and no second file of it", r.ok && r.f["memory/MEMORY.md"] === raw("# Memory\n\n- [Desk](desk.md) — d\n- [Lap](lap.md) — l\n") && !Object.keys(r.f).some((f) => f.includes("(from")) && r.f["memory/lap.md"] === "l\n" && r.f["memory/desk.md"] === "d\n", r.show); }
  }
  { // a device name with signs a file name cannot hold; what a session is told
    const k = await pair({ "p.md": "p\n" }); await on(MY, () => N.keepDevice(k.y, { name: "A(b): c?" })); put(k.X, { "p.md": "pa\n" }); await k.attic(); put(k.Y, { "p.md": "pc\n" }); const r = await once(k), id = "1".repeat(40), name = (note: string, device: string, f = new Map<string, string>()) => B.secondName(base, f, note, device, id);
    const got = [name("a.b/x.y.md", "A/B: c?"), name(".hidden", "Attic"), name("ideas (from St. Ives)", "Attic"), name("a (from Desk (2)) 3.md", "Attic"), name("letter (from mum) draft.md", "Attic"), name("(from x).md", "Attic")], long = [name(`${"é".repeat(125)}.md`, "Attic"), name(`a.${"b".repeat(200)}`, "n".repeat(40))];
    check("the second name has the device's name as its user gave it, in a form every system can use, at most 240 bytes with the extension last", r.ok && J(r.c.both) === J(["p (from A-b-- c-).md"]) && got.join("|") === "a.b/x.y (from A-B- c-).md|.hidden (from Attic)|ideas (from Attic)|a (from Attic).md|letter (from mum) draft (from Attic).md|(from x) (from Attic).md" && long.every((l) => Buffer.byteLength(l) <= 240) && long[0].endsWith("é (from Attic).md"), `${r.show} ${got.join("|")} ${long.map((l) => Buffer.byteLength(l))}`);
    const told = read(join(import.meta.dir, "..", "prompts", "private-notes.md")); check("what a session is told about such a pair names it exactly as APAD does", told.includes(`\`plan.md\` and \`${name("plan.md", "Desk")}\``), told);
  }
}
/** An older APAD `O` beside this one `N`: folders made by either are read and written by both, nothing converted. */
async function olderChecks(O: typeof N) {
  const J_ = JSON.stringify;
  const at = (id: string) => ({ id, addresses: [id.replace("--", "/")] }), there = (id: string, f: string) => G(NB, "show", `p/${id}:${f}`).out;
  const w = (d: string, f: string, t: string) => writeFileSync(join(d, f), t);
  const olderStore = join(base, "older-store"), id = "ann--older", o = dev("older-desk"), n = { ...dev("older-pocket"), store: olderStore }, OM = mountOf(o), NM = mountOf(n); w(OM, ".here", "desk\n"); w(NM, ".here", "pocket\n");
  w(OM, "log.md", "one\n"); w(OM, "a.md", "a\n"); await O.init(o, at(id)); const r0 = await O.sync(o), c0 = read(join(OM, ".git", "config")), f0 = JSON.stringify(snap(OM)), h0 = G(OM, "rev-parse", "HEAD").out;
  const r1 = await N.sync(o);
  check("older: a folder made by the older version is in sync for this one: files, git settings and history unchanged", r0.ok && r1.ok && read(join(OM, ".git", "config")) === c0 && JSON.stringify(snap(OM)) === f0 && G(OM, "rev-parse", "HEAD").out === h0, `${all(r0)} || ${all(r1)}`);
  w(NM, "b.md", "b\n"); const r2 = await N.init(n, at(id)), r3 = await N.sync(n), r4 = await O.sync(o);
  check("older: a device with this version joins, and its note reaches the device with the older one", r2.ok && r3.ok && r4.ok && read(join(NM, "a.md")) === "a\n" && read(join(OM, "b.md")) === "b\n", `${all(r2)} || ${all(r3)} || ${all(r4)}`);
  w(OM, "log.md", "one\nold\n"); await O.sync(o); w(NM, "log.md", "one\nnew\n"); const r5 = await N.sync(n), r6 = await O.sync(o);
  check("older: both add to log.md and both keep both lines", r5.ok && r6.ok && [OM, NM].every((d) => ["old", "new"].every((l) => read(join(d, "log.md")).includes(l))), `${all(r5)} || ${all(r6)}`);
  w(OM, "a.md", "old\n"); await O.sync(o); w(NM, "a.md", "new\n"); const r7 = await N.sync(n), r8 = await O.sync(o), second = "a (from pocket).md";
  check("older: a note changed on both is two files for this version, and the older one receives them as an ordinary change", r7.state === "synced" && r7.both.join() === second && r8.ok && [OM, NM].every((d) => read(join(d, "a.md")) === "old\n" && read(join(d, second)) === "new\n") && G(OM, "rev-parse", "HEAD").out === G(NM, "rev-parse", "HEAD").out, `${all(r7)} || ${all(r8)}`);
  const keeps = existsSync(join(older, "server", "notes-both.ts")); // that version keeps both versions by itself; the ones before it leave the choice to the user
  if (!keeps) { w(NM, "a.md", "new 2\n"); await N.sync(n); w(OM, "a.md", "old 2\n"); const r9 = await O.sync(o), waits = there(id, "a.md") === "new 2" && read(join(OM, "a.md")) === "old 2\n", r10 = await N.sync(o), r11 = await N.sync(n);
  check("older: a note the older version recorded and left to choose stops only that version; this one in the same folder keeps both and goes on", !r9.ok && waits && r10.ok && r10.both.join() === "a (from desk).md" && r11.ok && [OM, NM].every((d) => read(join(d, "a.md")) === "new 2\n" && read(join(d, "a (from desk).md")) === "old 2\n"), `${all(r9)} || ${all(r10)} || ${all(r11)}`); }
  if (keeps) { // a task and a list: the older one alone settles them as two files; this one goes on from there and joins the next
    const T = "# Task: t\n\nLog:\n- one\n", t = "work/tasks/t.md", b = "work/ideas/BACKLOG.md", both = (f: string) => [OM, NM].map((d) => read(join(d, f))); mkdirSync(join(NM, "work", "tasks"), { recursive: true }); mkdirSync(join(NM, "work", "ideas"), { recursive: true });
    w(NM, t, T); w(NM, b, "- a\n- b\n"); await N.sync(n); await O.sync(o); w(NM, t, `${T}- new\n`); w(NM, b, "- a\n- b\n- new\n"); await N.sync(n); w(OM, t, `${T}- old\n`); w(OM, b, "- a\n- old\n");
    const p1 = await O.sync(o), two = p1.both?.length === 2, p2 = await N.sync(n), seconds = "work/tasks/t (from desk).md", as = J_(both(t)) === J_([`${T}- new\n`, `${T}- new\n`]) && J_(both(seconds)) === J_([`${T}- old\n`, `${T}- old\n`]);
    w(OM, t, `${T}- new\n- old 2\n`); w(OM, b, "- a\n- b\n- new\n- old 2\n"); const p3 = await O.sync(o); w(NM, t, `${T}- new\n- new 2\n`); w(NM, b, "- a\n- new\n- new 2\n"); const p4 = await N.sync(n), p5 = await O.sync(o);
    check("older: it settles a task and a list as two files, this version receives them and changes nothing; the next change on both, met by this version, is joined, and the older one receives that as an ordinary change",
      two && p2.ok && as && p3.ok && p4.ok && !p4.both.length && p5.ok && J_(both(t)) === J_(Array(2).fill(`${T}- new\n- new 2\n- old 2\n`)) && J_(both(b)) === J_(Array(2).fill("- a\n- new\n- new 2\n- old 2\n")), `${two} ${as} ${all(p1)} || ${all(p2)} || ${all(p3)} || ${all(p4)} || ${all(p5)} || ${J_(both(t))} ${J_(both(b))}`);
  }
  const r12 = await O.init(n, at(id)), r13 = await O.init({ ...dev("older-third"), store: olderStore }, at("ann--older-two")), r14 = await N.init(o, at(id));
  const D = await import("../server/notes-devices"), names = () => G(NB, "ls-tree", "-r", "main", "devices").out;
  await N.keepDevice({ ...n, mount: OM }, { name: "Desk" }); const listed = names(); await O.init(n, at(id)); await O.init({ ...n, mount: OM }, at(id));
  check("older: it leaves the list of devices alone, and its versions are found by the name in `.here`", names() === listed && listed !== "" && D.deviceOf(D.readDevices(join(olderStore, "main")), { name: G(OM, "log", "-1", "--format=%an", h0).out, email: G(OM, "log", "-1", "--format=%ae", h0).out })?.name === "Desk", `${listed} ${names()}`);
  check("older: either version's clone of main serves the other, and init again changes nothing", r12.ok && r13.ok && r14.ok && !/could not be sent/.test(all(r12) + all(r13) + all(r14)) && G(NB, "cat-file", "-e", "main:projects/ann--older-two.json").code === 0, `${all(r12)} || ${all(r13)} || ${all(r14)}`);
  if (existsSync(join(older, "server", "notes-portal.ts")) && !keeps) await olderPortals();
}
/** The portal of the version that asks per project, on one device, beside this one on another: what the new one sends by
 *  itself is a question there, and an address the new one registered is known there. */
async function olderPortals() {
  const { NotesPortal: New } = await import("../server/notes-portal"), { NotesPortal: Old } = await import(join(older, "server", "notes-portal.ts"));
  const site = (at: string, origin: string) => { const p = join(base, at, "site"); mkdirSync(p, { recursive: true }); G(p, "init", "-q"); G(p, "remote", "add", "origin", origin); return p; }, URL_ = "https://github.com/test-owner/site.git", M = (p: string) => join(p, "agent", "private");
  const portal = (C: any, name: string, path: string) => { const of = [{ path, name: "site" }], q = new C({ may: async () => ({ login: gh.login() }), yes: () => {}, apad: base, store: join(base, `portal-${name}`), token: () => TOKEN, gh: null, projects: () => of, resolve: (p: unknown) => of.find((x) => x.path === p) ?? null, deviceName: () => name, exclusive: (f: any) => f(), push: () => {} });
    const as = async <T>(f: () => Promise<T>) => { process.env.APAD_TEST_MACHINE = `raw-${name}`; return f(); }; return { on: () => as(async () => { await q.call("on", { on: true, name, account: gh.login() }); await q.round(); }), round: () => as(() => q.round()), call: (r: string, b: any) => as(() => q.call(r, b)), row: () => q.state().projects[0] }; };
  const was = process.env.APAD_TEST_MACHINE, P = site("new-side", URL_), O = site("old-side", URL_), n = portal(New, "Newer", P), o = portal(Old, "Older", O), there = (f: string) => G(NB, "show", `p/test-owner--site:${f}`).out;
  try {
    mkdirSync(M(P), { recursive: true }); mkdirSync(M(O), { recursive: true }); writeFileSync(join(M(P), "a.md"), "a\n"); writeFileSync(join(M(O), "o.md"), "o\n");
    await n.on(); await o.on(); const asks = o.row();
    check("older: a project this version sent first is the older portal's usual question; nothing of it is sent from there unasked", there("a.md") === "a" && asks?.state === "ask" && !there("o.md"), JSON.stringify([n.row(), asks]));
    await o.call("project", { project: O, sync: true, id: asks.id, repo: "test-owner/apad-private-notes" }); await o.round(); await n.round();
    G(P, "remote", "set-url", "origin", "https://github.com/test-owner/site-2.git"); await n.round(); G(O, "remote", "set-url", "origin", "https://github.com/test-owner/site-2.git"); writeFileSync(join(M(O), "o.md"), "o2\n"); await o.round();
    if (o.row()?.state !== "synced") await o.round();
    check("older: an address this version registered is known there, and the older one, which has a yes, syncs on", readFileSync(join(M(P), "o.md"), "utf8") === "o\n" && o.row()?.state === "synced" && there("o.md") === "o2", JSON.stringify([n.row(), o.row()]));
  } finally { if (was === undefined) delete process.env.APAD_TEST_MACHINE; else process.env.APAD_TEST_MACHINE = was; }
}
function k(o: Record<string, string>, f: string) { return f in o; }
const badN = results.filter((x) => !x).length;
console.log(`notes-test ${PART}: ${results.length - badN}/${results.length} ok`);
process.exit(badN ? 1 : 0);
