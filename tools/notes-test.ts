// bun tools/notes-test.ts [-v] [--part sync|guards|choices|ended] [--older DIR] — D101 private notes (server/notes.ts, server/github.ts), both systems, headless, no
// network: GitHub's API is the local stand-in (tools/github-standin.ts via APAD_TEST_GITHUB_API), its git side local
// bare repositories (APAD_TEST_GITHUB_BASE), the GitHub CLI a stand-in printing a fake token. Two "devices" = two
// development folders on this computer. Cases: find or create (none → created private with the description and the
// marker; ours → attached; another repository of that name with content → refused, untouched; empty and private →
// used; "name exists" → looked up again; 401/403/no answer → this computer only, one line; public → refused); init
// keeps every byte and a second init changes nothing; sync both ways, union of log.md, a conflict stops with nothing
// changed or sent, a file changed during the sync is not overwritten; the upload checks; CRLF bytes kept; the token in
// no argv, no repository config and no output; APAD_NO_FETCH without a stand-in → no request; the engine's guards
// (engineChecks); the devices and their names (deviceChecks). --older DIR = the program files of an older APAD (`git archive <tag> server tools`): that version and
// this one work in the same folders and the same repository (olderChecks). One line per check.
// The parts are phases of their own in the selftest, each with a stand-in and folders of its own; none = all of them.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { githubStandIn } from "./github-standin";
import { bornMark, quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1"; // a test run: the test switches (server/testswitch.ts) are honoured here and in the servers it starts

const WIN = process.platform === "win32";
const PARTS = ["sync", "guards", "choices", "ended"], PART = process.argv.includes("--part") ? process.argv[process.argv.indexOf("--part") + 1] : "";
if (process.argv.includes("--part") && !PARTS.includes(PART)) throw new Error(`no part ${PART}`);
if (!PART) { let bad = 0; for (const p of PARTS) bad += (await Bun.spawn([process.execPath, import.meta.path, ...process.argv.slice(2), "--part", p], { stdout: "inherit", stderr: "inherit", windowsHide: true } as any).exited) ? 1 : 0; process.exit(bad ? 1 : 0); }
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

/** an APAD folder's own settings, with a secret in them */
const own = "portal-" + "w6".repeat(12), ownSettings = (apad: string) => { mkdirSync(join(apad, "PERSONAL"), { recursive: true }); writeFileSync(join(apad, "PERSONAL", "APAD.config.md"), `## Portal\n- access_token: ${own}\n`); };

try {
  if (PART === "guards") { const apad = join(base, "A1"); ownSettings(apad); await engineChecks(apad, own); await deviceChecks(); }
  if (PART === "choices") await choiceChecks(false);
  if (PART === "ended") await choiceChecks(true);
  if (PART === "sync") {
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
  check("sync: both edit one file → the sync stops and says so; this device's files unchanged, its version recorded here on the last commit; nothing sent",
    y7.ok && !y8.ok && /changed here and on another device \(shared\.md\)/.test(all(y8)) && /nothing was changed here and nothing was sent/.test(all(y8)) && remoteSha() === r0 && G(M2, "rev-parse", "HEAD~1").out === h2 && G(M2, "show", "HEAD:shared.md").out === "version two"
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

  const older = process.argv.indexOf("--older"); if (older > 0) await olderChecks(await import(join(resolve(process.argv[older + 1]), "server", "notes.ts")));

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
  }
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  gh.stop();
  for (let i = 0; i < 10; i++) { try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(300); } }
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
  const s = (r: any) => `${r.state} ${JSON.stringify(r.trouble)} ${all(r)}`;

  { // a second device's own version
    const { x, y, X, Y, id } = two("differs"), ignore = "big/\n" + N.IGNORE;
    put(X, { "next.md": "from desk\n", ".gitignore": ignore }); await N.init(x, at(id)); await N.sync(x); const t0 = tip(id);
    put(Y, { "next.md": "from pocket\n", "only.md": "pocket's own\n", "big/x.md": "large\n" });
    const i: any = await N.init(y, at(id)), r: any = await N.sync(y), blob = (d: string, rev: string) => G(d, "rev-parse", `${rev}:next.md`).out;
    check("a second device whose note differs from the one on GitHub is asked, by init and by sync: both versions named, GitHub's and this device's unchanged",
      !!t0 && tip(id) === t0 && there(id, "next.md") === "from desk" && read(join(Y, "next.md")) === "from pocket\n" && i.state === "choose" && !r.ok && r.state === "choose" && r.choose.length === 1 && r.choose[0].note === "next.md"
        && r.choose[0].here === blob(Y, "HEAD") && r.choose[0].other === blob(X, "HEAD") && r.choose[0].base === "", `${s(i)} || ${s(r)} ${JSON.stringify(r.choose)}`);
    put(Y, { "next.md": "from desk\n" }); const r2: any = await N.sync(y), r3: any = await N.sync(x);
    check("after the choice both devices have the same notes, and the version not kept stays in the history; the other device's list of ignored files replaced only APAD's own template",
      r2.ok && r2.state === "synced" && r3.ok && read(join(X, "only.md")) === "pocket's own\n" && read(join(Y, ".gitignore")) === ignore && !there(id, "big/x.md") && G(NB, "log", "-p", "--format=", `p/${id}`, "--", "next.md").out.includes("from pocket"), `${s(r2)} || ${s(r3)}`);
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
    check("a git that fails to combine the notes (129) is named as that, never as a note changed on both sides; nothing is sent", !r.ok && r.trouble?.kind === "git" && !r.choose?.length && !/changed here and on another device/.test(all(r)) && tip(id) === t0 && read(join(Y, "b.md")) === "b\n", s(r));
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
      process.env.APAD_TEST_NOTES_STALL_S = "15"; const h: any = await N.sync({ ...x, git: hung }); delete process.env.APAD_TEST_NOTES_STALL_S;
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
  check("devices: a sentence names them by their names", there.length === 2 && D.onMachine(there, there.find((d) => d.id === ib)!, ib) === "on this machine (Pocket)" && D.onMachine(there, there.find((d) => d.id === ia)!, ib) === "on Study", J(there));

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
/** A note changed on both sides, and what the user keeps: the same on both devices afterwards, both versions in the
 *  history; also when the program is ended after any step (`ended`: those checks alone). Two computers = two machine ids. */
async function choiceChecks(ended: boolean) {
  const J = JSON.stringify, on = async <T>(machine: string, f: () => Promise<T>): Promise<T> => { const was = process.env.APAD_TEST_MACHINE; process.env.APAD_TEST_MACHINE = machine; try { return await f(); } finally { if (was === undefined) delete process.env.APAD_TEST_MACHINE; else process.env.APAD_TEST_MACHINE = was; } };
  const put = (d: string, files: Record<string, string | Buffer | null>) => { for (const [f, t] of Object.entries(files)) { if (t === null) { rmSync(join(d, f), { recursive: true, force: true }); continue; } mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), t); } };
  const notes = (d: string) => { const s = snap(d); for (const f of [".here", ".gitattributes", ".gitignore", "README.md"]) delete s[f]; return Object.fromEntries(Object.entries(s).sort().map(([k, v]) => [k, Buffer.from(v, "base64").toString("latin1")])); };
  const MX = `raw-choice-${randomBytes(8).toString("hex")}`, MY = `raw-choice-${randomBytes(8).toString("hex")}`, sx = join(base, "choice-x"), sy = join(base, "choice-y");
  let n = 0;
  /** the first device ("Attic") sent `there`, the second ("Cellar", where the choice is made) has `here`; both began with `from` */
  const clash = async (from: Record<string, string | Buffer>, here: Record<string, string | Buffer | null>, there: Record<string, string | Buffer | null>) => {
    const k = ++n, x = { ...dev(`choice${k}-x`), store: sx }, y = { ...dev(`choice${k}-y`), store: sy }, X = mountOf(x), Y = mountOf(y), id = `ann--choice${k}`, at = { id, addresses: [`ann/choice${k}`] };
    if (k === 1) { await on(MX, () => N.keepDevice(x, { name: "Attic" })); await on(MY, () => N.keepDevice(y, { name: "Cellar" })); }
    put(X, from); await on(MX, async () => { await N.init(x, at); await N.sync(x); }); await on(MY, async () => { await N.init(y, at); await N.sync(y); });
    put(X, there); await on(MX, () => N.sync(x)); put(Y, here); const r = await on(MY, () => N.sync(y));
    const read_ = (note: string) => on(MY, () => N.versions(y, { note })), pick = (v: any, keep: any): any => ({ ...v.versions.choice, keep, as: v.versions.as, time: v.versions.here.time, from: v.versions.from });
    return { x, y, X, Y, id, r, versions: read_, pick, tip: () => G(NB, "rev-parse", `p/${id}`).out, settle: (choices: any[]) => on(MY, () => N.settle(y, { choices })), sync: (choices: any[] = []) => on(MY, () => N.sync(y, { choices })), other: () => on(MX, () => N.sync(x)), history: () => G(NB, "log", "-m", "-p", "--text", "--format=", `p/${id}`).out };
  };
  const base_ = { "plan/next.md": "one\n", "rest.md": "r\n" }, H = { "plan/next.md": "cellar's\n", "mine.md": "m\n" }, T = { "plan/next.md": "attic's\n", "rest.md": "r2\n" };
  if (!ended) {
  for (const [keep, want] of [["here", { "plan/next.md": "cellar's\n" }], ["other", { "plan/next.md": "attic's\n" }], ["both", { "plan/next (from Attic).md": "attic's\n", "plan/next.md": "cellar's\n" }]] as const) {
    const k = await clash(base_, H, T), v = await k.versions("plan/next.md"), t0 = k.tip(), s0 = J(notes(k.Y)), V = v.versions!, a = await k.settle([]), same = k.tip() === t0 && J(notes(k.Y)) === s0, b = await k.settle([k.pick(v, keep)]), c = await k.sync(), d = await k.other(), all_ = { "mine.md": "m\n", ...want, "rest.md": "r2\n" };
    check(`choose ${keep}: ${keep === "both" ? "the other device's version gets its name behind the note's" : "that version is the note"}; both devices end the same, the other notes with it, and both versions are in the history`,
      k.r.state === "choose" && V?.here.text === "cellar's\n" && V.other.text === "attic's\n" && V.from.name === "Attic" && !!V.from.time && !!V.here.time && V.as === "plan/next (from Attic).md" && a.state === "choose" && same && b.ok && c.state === "synced" && d.state === "synced" && J(notes(k.Y)) === J(Object.fromEntries(Object.entries(all_).sort())) && J(notes(k.X)) === J(notes(k.Y)) && ["cellar's", "attic's"].every((w) => k.history().includes(w)), `${J(V)} ${a.state} ${same} ${b.state} ${c.state} ${d.state} ${J(notes(k.Y))} ${J(notes(k.X))} ${all(b)}`);
  }
  { // deleted on one side
    const got: string[] = [];
    for (const [side, keep, left] of [["here", "here", ""], ["here", "other", "attic's\n"], ["other", "here", "cellar's\n"], ["other", "other", ""]] as const) {
      const k = await clash(base_, side === "here" ? { "plan/next.md": null } : H, side === "other" ? { "plan/next.md": null } : T), v = await k.versions("plan/next.md"), V = v.versions!, twice = await k.settle([k.pick(v, "both")]), b = await k.settle([k.pick(v, keep)]), c = await k.sync(), d = await k.other();
      const ok = V[side].deleted && V[side].version === "" && !V[side === "here" ? "other" : "here"].deleted && !V.as && V.from.name === "Attic" && twice.state === "choose" && b.ok && c.state === "synced" && d.state === "synced" && read(join(k.Y, "plan/next.md")) === left && J(notes(k.X)) === J(notes(k.Y)) && k.history().includes(side === "here" ? "attic's" : "cellar's");
      got.push(ok ? "ok" : `${side} ${keep}: ${J(V)} ${twice.state} ${b.state} ${all(b)} ${c.state} ${d.state} ${J(notes(k.Y))}`);
    }
    check("choose, deleted on one side: the note is kept or deleted on both devices, never kept twice; its text stays in the history", got.every((g) => g === "ok"), got.join(" || "));
  }
  { // a file against a folder of its name, both ways
    const got: string[] = [];
    for (const [here, there, who] of [[{ "ideas": "a file\n" }, { "ideas/a.md": "in a folder\n" }, "Cellar"], [{ "ideas/a.md": "in a folder\n" }, { "ideas": "a file\n" }, "Attic"]] as const) {
      const k = await clash(base_, here, there), v = await k.versions("ideas"), V = v.versions!, one = await k.settle([k.pick(v, "here")]), b = await k.settle([k.pick(v, "both")]), c = await k.sync(), d = await k.other(), all_ = notes(k.Y);
      got.push(k.r.state === "choose" && V?.choice.folder && V.as === `ideas (from ${who})` && !V.here.deleted && !V.other.deleted && one.state === "choose" && b.ok && c.state === "synced" && d.state === "synced" && all_[`ideas (from ${who})`] === "a file\n" && all_["ideas/a.md"] === "in a folder\n" && Object.keys(all_).length === 4 && J(notes(k.X)) === J(all_) ? "ok" : `${who} ${J(k.r.choose)} ${J(V)} ${one.state} ${b.state} ${all(b)} ${c.state} ${d.state} ${J(all_)}`);
    }
    check("choose, a file here and a folder of that name there (and the other way round): only both can be kept, the file gets its device's name", got.every((g) => g === "ok"), got.join(" || "));
  }
  { // not text; the second name taken; several notes, one still open
    const A = Buffer.from([1, 0, 2, 255]), B = Buffer.from([1, 0, 3, 254, 9]), k = await clash({ "x.dat": "x", "y.md": "y\n", "Y (from attic).md": "taken\n" }, { "x.dat": A, "y.md": "yc\n" }, { "x.dat": B, "y.md": "ya\n" });
    const vx = await k.versions("x.dat"), vy = await k.versions("y.md"), t0 = k.tip(), one = await k.sync([k.pick(vx, "both")]), wait = one.state === "choose" && k.tip() === t0, b = await k.sync([k.pick(vx, "both"), k.pick(vy, "both")]), d = await k.other(), f = notes(k.Y);
    check("choose: a version that is no text is told by its size and kept byte for byte; a second name that is taken in any letter case gets a number; nothing is sent while another note still needs a choice", vx.versions?.here.text === null && vx.versions.here.bytes === 4 && vx.versions.other.bytes === 5 && vy.versions?.as === "y (from Attic) 2.md" && wait && b.state === "synced" && d.state === "synced" && f["x.dat"] === A.toString("latin1") && f["x (from Attic).dat"] === B.toString("latin1") && f["y (from Attic) 2.md"] === "ya\n" && f["Y (from attic).md"] === "taken\n" && J(notes(k.X)) === J(f), `${J(vx.versions)} ${vy.versions?.as} ${one.state} ${b.state} ${d.state} ${J(f)}`);
  }
  { // a choice counts only for the versions that were shown
    const k = await clash(base_, H, T), v = await k.versions("plan/next.md"), p = k.pick(v, "other"); put(k.Y, { "plan/next.md": "cellar's, later\n" }); const a = await k.settle([p]), h = read(join(k.Y, "plan/next.md")); put(k.X, { "plan/next.md": "attic's, later\n" }); await k.other();
    const v2 = await k.versions("plan/next.md"), q = k.pick(v2, "other"), t0 = k.tip(), b = await k.sync([q]);
    check("a choice made for other versions than there are now changes nothing, whichever side changed meanwhile", a.state === "choose" && h === "cellar's, later\n" && v2.versions?.here.text === h && b.state === "choose" && k.tip() === t0 && read(join(k.Y, "plan/next.md")) === h && b.choose[0]?.other !== q.other, `${a.state} ${h} ${b.state} ${J(b.choose)}`);
  }
  { // the write of a new choice fails (here: the note became a folder): nothing of it stays behind
    const C = await import("../server/notes-choose"), M = join(base, "tmp-left"), w = (t: string) => Bun.spawnSync(["git", "-C", M, "hash-object", "-w", "--stdin"], { stdin: Buffer.from(t), stdout: "pipe", windowsHide: true } as any).stdout!.toString().trim(); mkdirSync(M); G(M, "init", "-q"); put(M, { "n.md": "b\n" });
    const a = w("a\n"), b = w("b\n"), f = join(base, "git-folder.ts"), note = join(M, "n.md"); writeFileSync(f, `const fs = require("node:fs"); fs.rmSync(${J(note)}, { force: true }); fs.mkdirSync(${J(join(note, "x"))}, { recursive: true }); process.stdout.write("a\\n");`);
    let said = "nothing"; try { C.rewrite({ git: [process.execPath, f] }, M, { note: "n.md", here: a, other: b, base: "", keep: "other", as: "", time: "", from: { name: "", email: "", time: "" } }, "here", ""); } catch (e) { said = (e as Error).message; }
    check("choose again: a note that cannot be written leaves no copy behind", said !== "nothing" && !existsSync(join(M, ".git", "apad-notes.tmp")), `${said} ${readdirSync(join(M, ".git"))}`);
  }
  check("choose: devices are named in the second name as their user named them, in a form every system can use", (await (async () => { const C = await import("../server/notes-choose"), f = new Map<string, string>(); return [C.secondName(base, f, "a.b/x.y.md", "A/B: c?", "1".repeat(40)), C.secondName(base, f, ".gitignore", "Attic", "1".repeat(40)), Buffer.byteLength(C.secondName(base, f, `${"é".repeat(125)}.md`, "Attic", "1".repeat(40))) <= 240]; })()).join("|") === "a.b/x.y (from A-B- c-).md|.gitignore (from Attic)|true");
  return; }
  { // ended after each step, as if killed; then an ordinary sync with the same choices
    const got: string[] = [];
    for (const step of ["recorded", "merged", "written", "moved", "sent"]) for (const keep of ["other", "both"] as const) {
      const k = await clash(base_, H, T), v = await k.versions("plan/next.md"), p = k.pick(v, keep); put(k.Y, { "late.md": "late\n" }); G(k.y.apad, "init", "-q"); G(k.y.apad, "remote", "add", "origin", `https://github.com/ann/${k.id.slice(5)}.git`);
      const job = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server", "notes-job.ts")], { stdin: Buffer.from(`${J({ apad: k.y.apad, store: sy, token: TOKEN, gh: null })}\n${J({ do: "sync", path: k.y.apad, id: k.id, repo: "test-owner/apad-private-notes", addresses: [], local: false, choices: [p] })}\n`), stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_TEST_MACHINE: MY, APAD_TEST_NOTES_END_AFTER: step }, windowsHide: true } as any) as any; // not spawnSync: the stand-in GitHub answers from this process
      const [said, err] = await Promise.all([new Response(job.stdout).text(), new Response(job.stderr).text(), job.exited]), ended = said === "", has = (w: string) => Object.values(notes(k.Y)).some((t) => t.includes(w)) || G(k.Y, "log", "-m", "-p", "--format=", "HEAD", `refs/remotes/origin/p/${k.id}`).out.includes(w), kept = ["cellar's", "attic's", "late"].filter((w) => !has(w));
      const b = await k.sync([p]), c = await k.sync(), d = await k.other(), f = notes(k.Y), want = { "late.md": "late\n", "mine.md": "m\n", ...(keep === "both" ? { "plan/next (from Attic).md": "attic's\n", "plan/next.md": "cellar's\n" } : { "plan/next.md": "attic's\n" }), "rest.md": "r2\n" };
      if (!(ended && !kept.length && b.ok && c.state === "synced" && d.state === "synced" && J(f) === J(want) && J(notes(k.X)) === J(f) && ["cellar's", "attic's"].every((w) => k.history().includes(w)) && !readdirSync(join(k.Y, ".git")).some((x) => /^apad|lock/.test(x)))) got.push(`${step} ${keep}: ended ${ended} ${said} ${err} lost ${kept} ${b.state} ${all(b)} ${c.state} ${d.state} ${J(f)} ${readdirSync(join(k.Y, ".git"))}`);
    }
    check("choose: ended after each step (recorded, merged, written, moved, sent), no text is lost, and the next sync brings both devices to what was chosen, once", !got.length, got.join(" || "));
  }
}
/** An older APAD `O` beside this one `N`: folders made by either are read and written by both, nothing converted. */
async function olderChecks(O: typeof N) {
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
  w(OM, "a.md", "old\n"); await O.sync(o); w(NM, "a.md", "new\n"); const r7: any = await N.sync(n), r8 = await O.sync(n), kept = there(id, "a.md") === "old" && read(join(NM, "a.md")) === "new\n";
  w(NM, "a.md", "old\n"); const r9 = await O.sync(n), r10 = await O.sync(o), r11 = await N.sync(o);
  check("older: a note this version recorded and left to choose stops the older version in the same folder too; after the choice both go on", r7.state === "choose" && !r8.ok && kept && r9.ok && r10.ok && r11.ok && G(OM, "rev-parse", "HEAD").out === G(NM, "rev-parse", "HEAD").out, `${all(r7)} || ${all(r8)} || ${all(r9)} || ${all(r10)}`);
  const r12 = await O.init(n, at(id)), r13 = await O.init({ ...dev("older-third"), store: olderStore }, at("ann--older-two")), r14 = await N.init(o, at(id));
  const D = await import("../server/notes-devices"), names = () => G(NB, "ls-tree", "-r", "main", "devices").out;
  await N.keepDevice({ ...n, mount: OM }, { name: "Desk" }); const listed = names(); await O.init(n, at(id)); await O.init({ ...n, mount: OM }, at(id));
  check("older: it leaves the list of devices alone, and its versions are found by the name in `.here`", names() === listed && listed !== "" && D.deviceOf(D.readDevices(join(olderStore, "main")), { name: G(OM, "log", "-1", "--format=%an", h0).out, email: G(OM, "log", "-1", "--format=%ae", h0).out })?.name === "Desk", `${listed} ${names()}`);
  check("older: either version's clone of main serves the other, and init again changes nothing", r12.ok && r13.ok && r14.ok && !/could not be sent/.test(all(r12) + all(r13) + all(r14)) && G(NB, "cat-file", "-e", "main:projects/ann--older-two.json").code === 0, `${all(r12)} || ${all(r13)} || ${all(r14)}`);
}
function k(o: Record<string, string>, f: string) { return f in o; }
const badN = results.filter((x) => !x).length;
console.log(`notes-test ${PART}: ${results.length - badN}/${results.length} ok`);
process.exit(badN ? 1 : 0);
