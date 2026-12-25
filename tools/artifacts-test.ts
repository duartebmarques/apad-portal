// bun tools/artifacts-test.ts [-v] — artifact copies (server/artifacts.ts), both systems, headless, no network:
// GitHub's API is the local stand-in (tools/github-standin.ts via APAD_TEST_GITHUB_API), its git side local bare
// repositories (APAD_TEST_GITHUB_BASE); the hook inputs are the recorded shapes in server/fixtures/artifact-hook/.
// Two "devices" = two personal folders on this computer. Cases: the repository created / found / another one with
// content refused; each tool kind to its path; edit_version applied and a missing old text refused; public → nothing
// sent; 401/403 → the portal place, no command; no sign-in → recorded here; APAD_NO_FETCH → the branch link; two
// devices → unsent commits replayed, pushed ones never rewritten; the publish_files checks; the token only in the
// Authorization header and git's environment; the account the pages go to (D137 g). One line per check.
import { checker, NO_AGENTS, testGit } from "./suite";
import { startTestServer } from "./test-server";
import { until } from "./wait";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { githubStandIn } from "./github-standin";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: started directly, it moves into the private test network itself
process.env.APAD_TEST = "1";

const results: boolean[] = [];
const check = checker("artifacts", results);
const FIX = join(import.meta.dir, "..", "server", "fixtures", "artifact-hook");
const fixture = (n: string) => JSON.parse(readFileSync(join(FIX, `${n}.json`), "utf8"));

const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-artifacts-test-")));
const gh = githubStandIn(), GB = join(base, "github");
process.env.APAD_TEST_GITHUB_API = gh.url; process.env.APAD_TEST_GITHUB_BASE = GB;
delete process.env.APAD_NO_FETCH;
const TOKEN = `${"gh" + "p_"}fake${randomBytes(16).toString("hex")}`;
const TOKEN2 = `${"gh" + "p_"}fake${randomBytes(16).toString("hex")}`; // another account's token
const REC = join(base, "git-argv.jsonl");
writeFileSync(join(base, "git-rec.ts"), `require("node:fs").appendFileSync(${JSON.stringify(REC)}, JSON.stringify(process.argv.slice(2)) + "\\n");
const r = Bun.spawnSync(["git", ...process.argv.slice(2)], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true });
process.exit(r.exitCode ?? 1);`);
const GITREC = [process.execPath, join(base, "git-rec.ts")];
process.env.APAD_TEST_LEAK_LOCAL = "1";
const A = await import("../server/artifacts"), { whoami } = await import("../server/github");
/** the guard of a copy whose account is not what a check is about */
const anyone = async (a: { token: string; from: "settings" | "gh" }) => { const m = await whoami(a); return m.ok ? { login: m.login } : { why: m.why, status: m.status }; };

const G = (cwd: string, ...a: string[]) => testGit(["-C", cwd, "-c", "core.hooksPath=", ...a]);
function bare(owner: string, name: string, readme: boolean) {
  const d = join(GB, owner, `${name}.git`); mkdirSync(d, { recursive: true }); G(d, "init", "-q", "--bare", "-b", "main");
  if (readme) {
    const blob = testGit(["-C", d, "hash-object", "-w", "--stdin"], { input: `# ${name}\n` }).out, tree = testGit(["-C", d, "mktree"], { input: `100644 blob ${blob}\tREADME.md\n` }).out;
    const c = testGit(["-C", d, "commit-tree", tree, "-m", "Initial commit"], { env: { ...process.env, GIT_AUTHOR_NAME: "g", GIT_AUTHOR_EMAIL: "g@example.invalid", GIT_COMMITTER_NAME: "g", GIT_COMMITTER_EMAIL: "g@example.invalid" } }).out;
    G(d, "update-ref", "refs/heads/main", c);
  }
  return d;
}
gh.onCreate((r) => bare(r.owner.login, r.name, true));
gh.contents((o, n, p) => {
  const d = join(GB, o, `${n}.git`); if (!existsSync(d)) return null;
  if (!p) { const r = G(d, "ls-tree", "--name-only", "HEAD"); return r.code === 0 ? r.out.split("\n").filter(Boolean) : null; }
  const r = G(d, "show", `HEAD:${p}`), raw = r.raw; return r.code === 0 ? raw : null;
});

const APAD = join(base, "apad"), LOGIN = join(base, "claude-login"), WORK = join(base, "work");
for (const d of [join(APAD, "PERSONAL"), LOGIN, WORK]) mkdirSync(d, { recursive: true });
const ORIGIN = "http://127.0.0.1:7777";
let tokenNow = TOKEN;
// git that fails one subcommand (exit 1, nothing written): every step's exit code must be read
writeFileSync(join(base, "git-fail.ts"), `const a = process.argv.slice(2), fail = (process.env.APAD_TEST_GIT_FAIL || "").split(",");
let i = 0; while (i < a.length && a[i].startsWith("-")) i += a[i] === "-C" || a[i] === "-c" ? 2 : 1;
if (fail.includes(a[i] ?? "")) process.exit(1);
const r = Bun.spawnSync(["git", ...a], { stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsHide: true });
process.exit(r.exitCode ?? 1);`);
const GITFAIL = [process.execPath, join(base, "git-fail.ts")];
const device = (name: string, rec: boolean | string[] = false) => new A.Artifacts({ apad: APAD, store: join(base, name, "notes"), token: () => tokenNow, may: anyone, gh: null, git: Array.isArray(rec) ? rec : rec ? GITREC : undefined,
  deny: () => [APAD, LOGIN], origin: () => ORIGIN });
const RB = (owner = "test-owner") => join(GB, owner, "apad-private-notes.git");
const remote = (owner = "test-owner") => G(RB(owner), "rev-parse", "--verify", "--quiet", "refs/heads/artifacts").out;
const show = (path: string, owner = "test-owner") => G(RB(owner), "show", `artifacts:${path}`).out;
const FORBIDDEN = /`|\bgh |\.\/apad|\bgit /;
const answers: string[] = [];
const run = async (d: InstanceType<typeof A.Artifacts>, h: any) => { const p = A.readHook(h); if (!p) return { ok: false, text: "(not read)" } as any; const r = await d.copy(p); answers.push(r.text); return r; };
const tips: string[] = []; const keepTip = () => { const t = remote(); if (t && tips[tips.length - 1] !== t) tips.push(t); };
const FA = "artifacts/apad-shape-test-a--00000000", FB = "artifacts/apad-shape-test-b--00000000", FC = "docs/apad-shape-test-c--00000000";

try {
  // ---- reading the hook ----
  const err = { ...fixture("publish_version-create"), tool_response: [{ type: "text", text: "Error: the artifact could not be published" }] };
  const other = { ...fixture("publish_version-create"), tool_name: "mcp__other__list_files" };
  const pdf = fixture("doc-export"); { const t = JSON.parse(pdf.tool_response[0].text); t.data.format = "pdf"; pdf.tool_response[0].text = JSON.stringify(t); }
  check("hook input: the five recorded shapes are read (id, claude.ai link, versions); an error answer, another tool, a non-Markdown export → nothing to copy",
    ["publish_version-create", "publish_version-republish", "edit_version", "publish_files", "doc-export"].every((n) => { const p = A.readHook(fixture(n)); return !!p && /^https:\/\/claude\.ai\/artifact\//.test(p.url ?? "") && p.id.startsWith("00000000-"); })
      && A.readHook(fixture("doc-create")) === null && A.readHook(err) === null && A.readHook(other) === null && A.readHook(pdf) === null && A.readHook(null) === null,
    JSON.stringify(["publish_version-create", "doc-create"].map((n) => A.readHook(fixture(n))?.kind ?? null)));

  // ---- create: none → created private; each kind to its path ----
  const D1 = device("dev1", true);
  const r1 = await run(D1, fixture("publish_version-create")); keepTip();
  const made = gh.repos.get("test-owner/apad-private-notes"), c1 = remote();
  check("create: no repository yet → apad-private-notes created private; publish_version → artifacts/<title>--<id8>/index.html on branch artifacts; the answer pins that commit and gives the portal link",
    r1.ok && r1.sent && made?.private === true && show(`${FA}/index.html`).includes("<p>one</p>") && r1.text.includes(`https://github.com/test-owner/apad-private-notes/blob/${c1}/${FA}/index.html`)
      && r1.text.includes(`${ORIGIN}/#artifact=${c1}:${FA}`) && /only you and the people you add/.test(r1.text), r1.text);
  const idx = JSON.parse(show("index.json") || "{}").artifacts?.["00000000-0000-4000-8000-000000000003"];
  const msg = G(RB(), "log", "-1", "--format=%an <%ae>|%s", "artifacts").out;
  check("index.json names the copy (folder, title, claude.ai link, versions); the commit is APAD's, its message names only the title", idx?.folder === FA && idx.title === "APAD shape test A" && idx.url === "https://claude.ai/artifact/Link0001xxxxxxxxxxxxxx" && idx.versions === 1 && msg === "APAD <apad-artifacts@invalid>|artifact: apad-shape-test-a v1", `${JSON.stringify(idx)} ${msg}`);
  const r2 = await run(D1, fixture("publish_version-republish")); keepTip();
  const r3 = await run(D1, fixture("edit_version")); keepTip();
  check("republish → the same folder, the new page; edit_version → its edits applied to the copy (old text found once)", r2.sent && r3.sent && show(`${FA}/index.html`).includes("<p>three</p>") && !show(`${FA}/index.html`).includes("<p>two</p>") && G(RB(), "ls-tree", "--name-only", "artifacts", "artifacts/").out.split("\n").length === 1, `${r2.text} | ${r3.text} | ${show(`${FA}/index.html`)}`);
  const before = remote(), bad = fixture("edit_version"); bad.tool_input.edits = [{ old_text: "<p>not there</p>", new_text: "x" }];
  const r4 = await run(D1, bad);
  check("edit_version whose old text is not in the copy → no copy, said; nothing committed or sent", !r4.ok && /APAD made no copy of this artifact: the old text of edit 1 is not in APAD's copy/.test(r4.text) && remote() === before && D1.tip() === before, r4.text);
  const page = join(WORK, "index.html"), dot = join(WORK, "dot.png");
  writeFileSync(page, "<!DOCTYPE html><img src=dot.png>"); writeFileSync(dot, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2]));
  const files = fixture("publish_files"); files.tool_input.files = [{ as: "index.html", path: page }, { as: "dot.png", path: dot }];
  const r5 = await run(D1, files); keepTip();
  const pngBack = G(RB(), "show", `artifacts:${FB}/dot.png`).raw;
  check("publish_files → each file under its served name, bytes unchanged", r5.sent && show(`${FB}/index.html`) === "<!DOCTYPE html><img src=dot.png>" && Buffer.from(pngBack).equals(readFileSync(dot)), r5.text);
  const r6 = await run(D1, fixture("doc-export")); keepTip();
  check("a Claude Doc's Markdown export → docs/<title>--<id8>/doc.md", r6.sent && show(`${FC}/doc.md`) === "Test." && r6.text.includes(`/${FC}/doc.md`), r6.text);
  const list = D1.list();
  check("the list: every copy, newest first, with its title, entry file and GitHub link", list.length === 3 && list[0].folder === FC && list.find((x) => x.folder === FB)?.entry === "index.html" && list.every((x) => x.commit === remote() && x.sent === true && x.github?.startsWith("https://github.com/test-owner/apad-private-notes/blob/")), JSON.stringify(list));
  { // two copies, each sent: each GitHub link pins a commit whose tree holds that copy's folder at its newest version,
    // the commit that last changed the folder (the first copy's link does not move to the second copy's commit)
    gh.setLogin("o3-owner"); const D11 = device("dev11"), pB = fixture("publish_version-create");
    { const t = JSON.parse(pB.tool_response[0].text); t.slug = "33333333-0000-4000-8000-000000000011"; t.title = "Later copy"; pB.tool_response[0].text = JSON.stringify(t); }
    const rX = await run(D11, fixture("publish_version-create")), rY = await run(D11, pB), l11 = D11.list();
    gh.setLogin("test-owner");
    const R3 = RB("o3-owner"), bad11 = l11.filter((x) => {
      const c = /\/blob\/([0-9a-f]{40})\//.exec(x.github ?? "")?.[1] ?? "";
      return !x.sent || !c || G(R3, "ls-tree", "-d", "--name-only", c, "--", x.folder).out !== x.folder
        || G(R3, "rev-parse", `${c}:${x.folder}`).out !== G(R3, "rev-parse", `artifacts:${x.folder}`).out || c !== G(R3, "rev-list", "-1", "artifacts", "--", x.folder).out; });
    check("the list after two copies, each sent: every copy's GitHub link pins the commit that last changed its folder, and that commit's tree holds the folder at its newest version (git ls-tree on the repository)",
      rX.sent === true && rY.sent === true && l11.length === 2 && bad11.length === 0, JSON.stringify(l11.map((x) => [x.folder, x.sent, x.github]))); }
  check("read: a copy's file by its folder and name; `..`, absolute or backslash names → nothing", Buffer.from(D1.read(remote(), FB, "dot.png") ?? []).equals(readFileSync(dot)) && ["../index.json", "/etc/passwd", "a\\b", "", "x/../../index.json"].every((p) => D1.read(remote(), FB, p) === null), "");

  // ---- the publish_files checks ----
  const refused: string[] = [];
  const tryFiles = async (label: string, list: { as: string; path: string }[], re: RegExp) => {
    const f = fixture("publish_files"); f.tool_input.files = list; const t0 = D1.tip(), r = await run(D1, f), t1 = D1.tip();
    // a failure names which part did not hold: the answer, its text, or the branch tip (before → after; "" = not read)
    if (r.ok || !re.test(r.text) || t1 !== t0) refused.push(`${label}: ${r.text} [ok ${!!r.ok}, text ${re.test(r.text) ? "as expected" : "unexpected"}, tip ${t0.slice(0, 8) || '""'} → ${t1.slice(0, 8) || '""'}]`);
  };
  writeFileSync(join(APAD, "PERSONAL", "x.html"), "personal\n"); writeFileSync(join(LOGIN, "c.json"), "{}\n");
  await tryFiles("APAD folder", [{ as: "index.html", path: join(APAD, "PERSONAL", "x.html") }], /lies in an APAD folder or the Claude login folder/);
  await tryFiles("login folder", [{ as: "index.html", path: join(LOGIN, "c.json") }], /lies in an APAD folder or the Claude login folder/);
  let linked = false; try { symlinkSync(join(APAD, "PERSONAL", "x.html"), join(WORK, "link.html")); linked = true; } catch {}
  if (linked) await tryFiles("link", [{ as: "index.html", path: join(WORK, "link.html") }], /is a link/);
  await tryFiles("folder", [{ as: "index.html", path: WORK }], /not a regular file/);
  await tryFiles("relative path", [{ as: "index.html", path: "index.html" }], /not given by a full path/);
  const secret = ["sk", "ant", "oat01", "Q7".repeat(24)].join("-"); writeFileSync(join(WORK, "s.html"), `<p>${secret}</p>\n`);
  await tryFiles("secret", [{ as: "index.html", path: join(WORK, "s.html") }], /index\.html looks like it holds a secret \(line 1, rule R\d\)/);
  writeFileSync(join(WORK, "big.bin"), Buffer.alloc(A.MAX_FILE + 1));
  await tryFiles("oversize", [{ as: "big.bin", path: join(WORK, "big.bin") }], /big\.bin is over 32 MB/);
  for (const [as, re] of [["../x.html", /\. or \.\. part/], ["/x.html", /absolute name/], ["a\\b.html", /backslash/], ["ab:c.html", /Windows cannot hold/], ["c:x.html", /absolute name/], ["CON.html", /Windows cannot hold/], ["x./y.html", /Windows cannot hold/]] as const)
    await tryFiles(`name ${as}`, [{ as, path: page }], re);
  await tryFiles("case twins", [{ as: "a.html", path: page }, { as: "A.html", path: page }], /differ only by case/);
  for (const as of [".git/config", ".GIT/hooks/x", "sub/.git/HEAD", ".gitmodules", ".gitattributes", "GIT~1/config", ".g\u200cit/config"])
    await tryFiles(`git name ${JSON.stringify(as)}`, [{ as, path: page }], /a name kept for git's own use/);
  await tryFiles("file and folder of one name", [{ as: "a", path: page }, { as: "a/b.html", path: page }], /a is both a file and the folder of a\/b\.html/);
  await tryFiles("file over an existing copy's folder", [{ as: "index.html/x.html", path: page }], /index\.html is both a file and the folder of index\.html\/x\.html/);
  for (const unc of ["\\\\server\\share\\x.html", "//server/share/x.html", "\\\\?\\C:\\x.html"]) await tryFiles(`network path ${unc}`, [{ as: "index.html", path: unc }], /on a network share/);
  const hard = join(WORK, "hard.html"); let hardOk = false; try { linkSync(join(APAD, "PERSONAL", "x.html"), hard); hardOk = true; } catch {}
  if (hardOk) await tryFiles("hard link to a file in an APAD folder", [{ as: "index.html", path: hard }], /has more than one name \(a hard link\)/);
  const sp = fixture("publish_version-create"); sp.tool_input.content = `<p>${secret}</p>`; { const t0 = D1.tip(), r = await run(D1, sp); if (r.ok || !/looks like it holds a secret/.test(r.text) || D1.tip() !== t0) refused.push(`page secret: ${r.text}`); }
  check(`checks: a file in an APAD folder or the Claude login folder${linked ? ", a link" : ""}${hardOk ? ", a hard link" : ""}, a folder, a relative path, a network path, a secret (file and page), over 32 MB, .., absolute, backslash, Windows-unsafe names, git's own names (.git, .gitmodules, GIT~1, hidden characters), case twins, a file and a folder of one name → each refused with its reason, nothing recorded`, refused.length === 0, refused.join(" || "));
  rmSync(hard, { force: true });
  rmSync(join(WORK, "big.bin"));

  // ---- a second device: found by its marker; unsent commits replayed, pushed commits never rewritten ----
  const D2 = device("dev2");
  const p2 = fixture("publish_version-create"); { const t = JSON.parse(p2.tool_response[0].text); t.slug = "11111111-0000-4000-8000-000000000009"; t.title = "Second device"; p2.tool_response[0].text = JSON.stringify(t); }
  const s0 = gh.bodies.length, r7 = await run(D2, p2); keepTip();
  check("find: a second device finds the same repository by its marker (nothing created) and adds its copy beside the first device's", r7.sent && gh.bodies.length === s0 && show("artifacts/second-device--11111111/index.html").includes("<p>one</p>") && show(`${FB}/dot.png`) !== "", `${r7.text}${r7.detail ? ` [${r7.detail}]` : ""}`);
  process.env.APAD_NO_FETCH = "1"; const keepApi = process.env.APAD_TEST_GITHUB_API; delete process.env.APAD_TEST_GITHUB_API;
  const p3 = fixture("publish_version-republish"); p3.tool_input.content = "<p>offline edit</p>";
  const r8 = await run(D1, p3);
  process.env.APAD_TEST_GITHUB_API = keepApi; delete process.env.APAD_NO_FETCH;
  check("APAD_NO_FETCH → recorded here, nothing sent; the answer gives the branch link and the portal link", r8.ok && r8.sent === false && r8.text.includes(`https://github.com/test-owner/apad-private-notes/tree/artifacts/${FA}`) && r8.text.includes(`${ORIGIN}/#artifact=`) && D1.unsent() && remote() !== D1.tip(), r8.text);
  { const l8 = D1.list(), again = device("dev1").list(), a = l8.find((x) => x.folder === FA), bb = l8.find((x) => x.folder === FB), a2 = again.find((x) => x.folder === FA);
    check("the list per copy: one whose newest version is only here → not sent, its link the version GitHub has; an unchanged one → sent; the same after a restart (the repository known from the clone)",
      !!a && !a.sent && !!a.github && ((c) => !!c && c !== D1.tip() && G(RB(), "cat-file", "-e", `${c}:${FA}/index.html`).code === 0)(/\/blob\/([0-9a-f]{40})\//.exec(a.github)?.[1]) && !!bb?.sent && !!a2 && !a2.sent && a2.github === a.github && again.find((x) => x.folder === FB)?.sent === true, JSON.stringify({ a, bb: bb?.sent, a2 })); }
  const p4 = fixture("publish_version-create"); { const t = JSON.parse(p4.tool_response[0].text); t.slug = "22222222-0000-4000-8000-000000000010"; t.title = "Meanwhile"; p4.tool_response[0].text = JSON.stringify(t); }
  const r9 = await run(D2, p4); keepTip();
  const pushedBefore = remote(), mine = D1.tip();
  await D1.retry(); keepTip();
  const ix2 = JSON.parse(show("index.json") || "{}").artifacts ?? {};
  check("two devices: the first device's unsent copy is replayed on the other's newer tip (no merge, no force), its page wins, both index entries kept; every pushed tip descends from the one before",
    r9.sent && !D1.unsent() && G(RB(), "merge-base", "--is-ancestor", pushedBefore, remote()).code === 0 && remote() !== mine && show(`${FA}/index.html`) === "<p>offline edit</p>"
      && ["22222222-0000-4000-8000-000000000010", "11111111-0000-4000-8000-000000000009", "00000000-0000-4000-8000-000000000003"].every((k) => k in ix2)
      && tips.every((t, i) => i === 0 || G(RB(), "merge-base", "--is-ancestor", tips[i - 1], t).code === 0) && G(RB(), "rev-list", "--merges", "artifacts").out === "", JSON.stringify(tips));

  // ---- not sent: public, 401, 403, no sign-in ----
  made!.private = false; const t1 = remote(), r10 = await run(D1, p3); made!.private = true;
  check("public → nothing sent, the sentence", r10.ok && !r10.sent && r10.text.startsWith("Your apad-private-notes repository on GitHub is public, so APAD sent nothing. Make it private again on GitHub (the repository's Settings page).") && remote() === t1, r10.text);
  const says: Record<string, string> = {};
  for (const m of ["401", "403"] as const) { gh.setMode(m); says[m] = (await run(D1, p3)).text; gh.setMode("ok"); }
  check("401 / 403 → the APAD portal place (APAD menu → Sign-in & secrets) and what the token needs", /did not accept APAD's GitHub sign-in\. Check the GitHub token in the APAD portal \(APAD menu → Sign-in & secrets\)/.test(says["401"])
    && /APAD menu → Sign-in & secrets\) needs "Administration: write" once to create the private repository, and "Contents: write" on it/.test(says["403"]), JSON.stringify(says));
  tokenNow = ""; const D3 = device("dev3"), r11 = await run(D3, fixture("publish_version-create")); tokenNow = TOKEN;
  check("no sign-in → recorded on this computer only; the answer names APAD menu → Sign-in & secrets", r11.ok && !r11.sent && !!D3.tip() && r11.text.startsWith("No copy was sent to GitHub: APAD has no GitHub sign-in. Add a GitHub token in the APAD portal (APAD menu → Sign-in & secrets)"), r11.text);
  { const l3 = D3.list(); check("the list of a computer that never sent: each copy kept here only (no GitHub link, not sent)", l3.length === 1 && l3[0].github === null && l3[0].sent === false, JSON.stringify(l3)); }
  await D1.retry(); // what 401/403 left unsent goes now

  // ---- git steps that fail: no copy, and the answer never says one was made ----
  const gitFails: string[] = [];
  for (const step of ["hash-object", "update-index", "write-tree", "read-tree"]) {
    process.env.APAD_TEST_GIT_FAIL = step;
    const DF = device(`gitfail-${step}`, GITFAIL), r = await run(DF, fixture("publish_version-create"));
    if (r.ok || !/^APAD made no copy of this artifact: its copy could not be recorded on this computer \(the local repository refused it\)\.$/.test(r.text) || DF.tip() !== "") gitFails.push(`${step}: ${r.text} tip=${DF.tip()}`);
  }
  // a push git refuses without a word: the session gets the plain sentence; git's reason (step, code, time) is kept for the log
  process.env.APAD_TEST_GIT_FAIL = "push";
  const rP = await run(device("gitfail-push", GITFAIL), fixture("publish_version-create"));
  delete process.env.APAD_TEST_GIT_FAIL;
  check("a send that fails in git: the answer says GitHub could not be reached (no git words); the result keeps git's reason for the log (git push ended with code 1)",
    rP.ok && rP.sent === false && /^No copy was sent to GitHub yet: GitHub could not be reached\./.test(rP.text) && !/git push|code 1/.test(rP.text) && /^git push: git push ended with code 1 after \d+ s without saying why$/.test(rP.detail ?? ""), `${rP.text} [${rP.detail}]`);
  check("a failing git step (hash-object, read-tree, update-index, write-tree) → no copy, the answer says so, nothing recorded", gitFails.length === 0, gitFails.join(" || "));

  // ---- the interim answer's link survives the send's replay: it names the copy's newest version ----
  const acks: string[] = [], pA = A.readHook(fixture("publish_version-republish"))!; pA.content = "<p>ack link</p>";
  const rA = await D1.copy(pA, (t) => acks.push(t)); keepTip();
  const latestNow = await D1.latest(FA), viaLatest = Buffer.from(D1.read(latestNow, FA, "index.html") ?? []).toString();
  check("the interim answer links the portal view by `latest` (no commit that a replay could replace); latest → the commit holding the newest page; the final answer pins the sent commit",
    rA.sent === true && acks.length === 1 && acks[0].includes(`${ORIGIN}/#artifact=latest:${FA}`) && !/#artifact=[0-9a-f]{40}/.test(acks[0]) && latestNow === remote() && viaLatest === "<p>ack link</p>"
      && rA.text.includes(`#artifact=${remote()}:${FA}`) && (await D1.latest("artifacts/no-such--12345678")) === "", JSON.stringify({ acks, latestNow, rA: rA.text.slice(0, 300) }));

  // ---- a copy fetched for the view only from a repository that is still private ----
  const D5 = device("dev5"), want = remote();
  made!.private = false; const pubSeen = await D5.ensure(want, FA); made!.private = true;
  const fetchedWhilePublic = G(join(base, "dev5", "notes", "artifacts"), "cat-file", "-e", `${want}^{commit}`).code === 0;
  const privSeen = await D5.ensure(want, FA);
  check("view of a copy this computer lacks: a public repository → nothing fetched, not shown; private → fetched once and shown", !pubSeen && !fetchedWhilePublic && privSeen, JSON.stringify({ pubSeen, fetchedWhilePublic, privSeen }));

  // ---- the hand-off folder: oldest request first, too old dropped, half-written files of a killed hook swept ----
  const U = join(base, "usage"), SA = join(U, "b-sess.artifacts"), SB = join(U, "a-sess.artifacts"); mkdirSync(SA, { recursive: true }); mkdirSync(SB, { recursive: true });
  const now = Date.now(), order: string[] = [];
  const named = (title: string) => { const f = fixture("publish_version-create"); const t = JSON.parse(f.tool_response[0].text); t.title = title; f.tool_response[0].text = JSON.stringify(t); return JSON.stringify(f); };
  writeFileSync(join(SA, `${now - 3000}-1.req.json`), named("first")); writeFileSync(join(SB, `${now - 1000}-2.req.json`), named("second")); writeFileSync(join(SA, `${now - 2000}-3.req.json`), named("between"));
  writeFileSync(join(SB, `${now - A.REQ_MAX_MS - 60_000}-4.req.json`), named("too old"));
  const oldTmp = join(SA, `${now - 600_000}-5.tmp`), newTmp = join(SB, `${now}-6.tmp`), oldAnsTmp = join(SA, `${now - 600_000}-1.ans.json.tmp`);
  for (const f of [oldTmp, newTmp, oldAnsTmp]) writeFileSync(f, "{");
  for (const f of [oldTmp, oldAnsTmp]) utimesSync(f, (now - 600_000) / 1000, (now - 600_000) / 1000);
  const DP = device("dev-poll"); (DP as any).copy = (p: any) => { order.push(p.title); return Promise.resolve({ ok: true, text: "" }); };
  DP.poll(U, now); await Bun.sleep(300);
  const left = [...readdirSync(SA), ...readdirSync(SB)].sort();
  check(`hand-off: requests answered oldest first across sessions; one older than ${A.REQ_MAX_MS / 60_000} minutes dropped uncopied; a .tmp left by a killed hook swept after 2 minutes, a fresh one kept`,
    JSON.stringify(order) === '["first","between","second"]' && !left.some((n) => n.startsWith(`${now - A.REQ_MAX_MS - 60_000}-4`)) && !left.includes(`${now - 600_000}-5.tmp`) && !left.includes(`${now - 600_000}-1.ans.json.tmp`) && left.includes(`${now}-6.tmp`),
    JSON.stringify({ order, left }));

  // ---- the list reads index.json as untrusted (it may come from another computer) ----
  { const D6 = device("dev6"); await run(D6, fixture("publish_version-create"));
    const t6 = D6.tip(), raw = JSON.parse(Buffer.from((D6 as any).blob(t6, "index.json")).toString()), e6 = raw.artifacts["00000000-0000-4000-8000-000000000003"];
    raw.artifacts["00000000-0000-4000-8000-000000000003"] = { ...e6, url: "javascript:alert(1)", title: { x: 1 }, updated: 5, versions: "9", kind: "<b>" };
    raw.artifacts["not an id"] = { ...e6 };
    const ib = testGit(["-C", join(base, "dev6", "notes", "artifacts"), "hash-object", "-w", "--stdin"], { input: JSON.stringify(raw) }).out;
    const c6 = (D6 as any).commit(t6, { "index.json": ib }, [], "tampered"); G(join(base, "dev6", "notes", "artifacts"), "update-ref", "refs/heads/artifacts", c6);
    const l6 = D6.list(), t = l6.find((x) => x.id === "00000000-0000-4000-8000-000000000003");
    check("list: index.json fields re-checked (a non-claude.ai link, a title, date, version count or kind of the wrong type → left out or plain; an entry with a bad id → dropped)",
      !!t && t.url === null && t.title === "" && t.updated === "" && t.versions === null && t.kind === "artifact" && !l6.some((x) => x.id === "not an id"), JSON.stringify(t ?? l6)); }

  // ---- titles: control characters, bidi controls, runs of whitespace and length cleaned when recorded and when read ----
  { const D7 = device("dev7"), f = fixture("publish_version-create"), t = JSON.parse(f.tool_response[0].text);
    t.title = "A\u0000B\u001b[31m‮evil⁦ \n\t  C\u0085" + "x".repeat(600); f.tool_response[0].text = JSON.stringify(t);
    await run(D7, f);
    const t7 = D7.tip(), raw = JSON.parse(Buffer.from((D7 as any).blob(t7, "index.json")).toString()), id = "00000000-0000-4000-8000-000000000003", stored = raw.artifacts[id]?.title ?? "";
    raw.artifacts[id] = { ...raw.artifacts[id], title: "Z\u0007‏‭  y\r\n" + "\u{1F600}".repeat(400) };
    const ib = testGit(["-C", join(base, "dev7", "notes", "artifacts"), "hash-object", "-w", "--stdin"], { input: JSON.stringify(raw) }).out;
    const c7 = (D7 as any).commit(t7, { "index.json": ib }, [], "planted"); G(join(base, "dev7", "notes", "artifacts"), "update-ref", "refs/heads/artifacts", c7);
    const listed = D7.list().find((x) => x.id === id)?.title ?? "";
    const clean = (s: string) => !/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]|\s{2}/.test(s) && [...s].length <= 200;
    check("titles: control characters, bidi controls and whitespace runs dropped, at most 200 characters ending in … — in index.json when recorded, and in the list when index.json (from elsewhere) holds a raw one",
      clean(stored) && stored.startsWith("AB[31mevil C") && stored.endsWith("…") && clean(listed) && listed.startsWith("Z y \u{1F600}") && listed.endsWith("…") && !listed.includes("�"),
      JSON.stringify({ stored: stored.slice(0, 40), sl: [...stored].length, listed: listed.slice(0, 20), ll: [...listed].length })); }

  // ---- GitHub's tip and the repository it came from stay one pair (list() reads both) ----
  { // a computer that never sent: a view fetches GitHub's branch; its copies GitHub has get their link
    process.env.APAD_NO_FETCH = "1"; const keep = process.env.APAD_TEST_GITHUB_API; delete process.env.APAD_TEST_GITHUB_API;
    const D9 = device("dev9"); await run(D9, fixture("publish_version-create"));
    process.env.APAD_TEST_GITHUB_API = keep; delete process.env.APAD_NO_FETCH;
    await D9.latest("artifacts/no-such--12345678");
    const a9 = D9.list().find((x) => x.folder === FA);
    // another account: a fetch for a view (after a restart) moves `origin` with the branch it fetched
    gh.setLogin("o2-owner"); const D10 = device("dev10"); const r10b = await run(D10, fixture("publish_version-create"));
    // the same server lifetime: D1 sent with the first account's token; a token of the other account, then a fetch for a view
    tokenNow = TOKEN2; await D1.latest("artifacts/no-such--12345678"); const a1s = D1.list().find((x) => x.folder === FA); tokenNow = TOKEN;
    const D1b = device("dev1"); await D1b.latest("artifacts/no-such--12345678");
    const a1 = D1b.list().find((x) => x.folder === FA);
    gh.setLogin("test-owner");
    check("the list after a fetch for a view: a computer that never sent links the copies GitHub has; after a change of GitHub account the links name the account the branch was fetched from, in the same server lifetime and after a restart",
      !!a9?.github && a9.github.includes("/test-owner/apad-private-notes/blob/") && r10b.sent === true && !!a1?.github && a1.github.includes("/o2-owner/apad-private-notes/blob/") && !!a1s?.github && a1s.github.includes("/o2-owner/apad-private-notes/blob/"),
      JSON.stringify({ a9: a9?.github, a1s: a1s?.github, a1: a1?.github, r10: r10b.sent })); }

  // ---- another repository of that name ----
  gh.setLogin("o-content"); gh.repo("o-content", "apad-private-notes"); bare("o-content", "apad-private-notes", true);
  const hc = G(RB("o-content"), "rev-parse", "main").out, r12 = await run(device("dev4"), fixture("publish_version-create"));
  // a view's fetch first (it reads that repository, judges nothing), then a publish in the same server lifetime: still refused
  const DV = device("dev4v"); await DV.latest("artifacts/no-such--12345678"); const r12v = await run(DV, fixture("publish_version-create"));
  gh.setLogin("test-owner");
  check("a repository of that name with other content, fetched for a view first → the next publish is still refused, the repository untouched",
    !r12v.sent && /already exists on your GitHub account and holds other content/.test(r12v.text) && G(RB("o-content"), "rev-parse", "main").out === hc && !remote("o-content"), r12v.text);
  check("a repository of that name with other content → refused, untouched, nothing sent", !r12.sent && /already exists on your GitHub account and holds other content/.test(r12.text) && G(RB("o-content"), "rev-parse", "main").out === hc && !remote("o-content"), r12.text);

  // ---- the account the pages go to (D137 g) ----
  { // another sign-in right after the repository was made, or before the push: nothing is sent
    gh.setLogin("half"); let asked = 0, until_ = 0; const half = (n: string, k: number) => { asked = 0; until_ = k; return new A.Artifacts({ apad: APAD, store: join(base, n, "notes"), token: () => tokenNow, gh: null, deny: () => [], origin: () => ORIGIN, may: async () => (++asked > until_ ? { why: "changed", changed: true } : { login: "half" }) }); };
    const none = await run(half("half0", 1), fixture("publish_version-create")), unmade = !gh.repos.has("half/apad-private-notes"), made2 = await run(half("half1", 2), fixture("publish_version-create")), there = gh.repos.has("half/apad-private-notes"), full = half("half2", 99); await run(full, fixture("publish_version-create")); await run(half("half3", 99), fixture("publish_version-create")); const steps = asked, tip = remote("half"); // how often a computer asks that finds the repository made
    const D = half("half4", steps - 1), last = await run(D, fixture("publish_version-republish")); gh.setLogin("test-owner");
    check("another sign-in counts while a page is on its way: it stops before its next step (the repository, its first commit, the push), nothing is sent, and the answer says that it is kept here", !none.sent && unmade && !made2.sent && there && tip !== "" && !last.sent && remote("half") === tip && [none, made2, last].every((r) => r.ok && /sign-in to GitHub has just changed\. The copy is kept on this computer/.test(r.text)), JSON.stringify([none.text, unmade, made2.text, there, steps, last.text])); }
  { // the yes went to another account and nothing was sent since, also after a restart (a new Artifacts on the same folder)
    gh.setLogin("first"); let to = "first"; const on = () => new A.Artifacts({ apad: APAD, store: join(base, "moved", "notes"), token: () => tokenNow, gh: null, deny: () => [], origin: () => ORIGIN, goes: () => to, may: async () => ({ login: to }) }), look = (d: InstanceType<typeof A.Artifacts>) => d.list().map((a) => [a.sent, a.github?.split("/")[3] ?? null]);
    const D = on(); await run(D, fixture("publish_version-create")); const sent = look(D), was = remote("first"); gh.setLogin("second"); to = "second"; const yes = look(D), later = on(), anew = look(later); await later.retry(); const went = look(later); gh.setLogin("test-owner");
    check("a yes to another account when every page is on GitHub already: the list says of each that it is not on GitHub yet, with no link to the first account; the next start sends them all, and then it says so", JSON.stringify([sent, yes, anew, went]) === JSON.stringify([[[true, "first"]], [[false, null]], [[false, null]], [[true, "second"]]]) && remote("second") === was && remote("first") === was, JSON.stringify([sent, yes, anew, went])); }
  { // the server: pages went to one account, and a token of another one is saved
    const S = join(base, "two"), GH = githubStandIn(), ANN = ["fake", "ann", "page", "0123456789"].join("-"), BEA = ["fake", "bea", "page", "0123456789"].join("-"), cfg = join(S, "settings.md"), state = join(S, "state"), GB2 = join(S, "github"), prog = join(S, "prog.ts"); mkdirSync(join(S, "projects"), { recursive: true }); GH.setToken(ANN, "ann"); GH.setToken(BEA, "bea");
    const at = (o: string) => join(GB2, o, "apad-private-notes.git"), tip = (o: string) => (existsSync(at(o)) ? G(at(o), "rev-parse", "--verify", "--quiet", "refs/heads/artifacts").out : ""), page = (o: string) => (tip(o) ? G(at(o), "show", `artifacts:${FA}/index.html`).out : ""); GH.onCreate((r) => { mkdirSync(at(r.owner.login), { recursive: true }); G(at(r.owner.login), "init", "-q", "--bare", "-b", "main"); });
    writeFileSync(prog, `${NO_AGENTS}setInterval(() => {}, 1000);\n`); writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${join(S, "projects")}\n## Claude\n- command: "${process.execPath}" "${prog}"\n- config_dir: ${LOGIN}\n## GitHub\n- token: ${ANN}\n`);
    const srv = await startTestServer({ config: cfg, state, env: { ...process.env, APAD_TEST_GH: "none", APAD_TEST_GITHUB_API: GH.url, APAD_TEST_GITHUB_BASE: GB2, APAD_CONFIG_POLL_MS: "200", APAD_ARTIFACT_POLL_MS: "100", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    try {
      const api = async (path: string, body?: unknown) => { const r = await fetch(`${srv.base}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${srv.token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, ...(await r.json() as any) }; };
      let k = 0; const publish = async (name: string) => { const dir = join(state, "usage", "two.artifacts"), f = join(dir, `${Date.now()}-${++k}`); mkdirSync(dir, { recursive: true }); writeFileSync(`${f}.tmp`, JSON.stringify(fixture(name))); renameSync(`${f}.tmp`, `${f}.req.json`); await until(() => existsSync(`${f}.ans.json`), 30_000); return String(JSON.parse(readFileSync(`${f}.ans.json`, "utf8")).text); };
      const save = (value: string) => api("/api/secrets", { key: "github_token", value }), waits = async () => (await api("/api/secrets")).copies_wait, wrote = () => GH.seen.filter((x) => x.auth === `Bearer ${BEA}` && x.method !== "GET").length;
      const one = await publish("publish_version-create"), sent = page("ann").includes("<p>one</p>"), was = tip("ann"); await save(BEA); const two = await publish("publish_version-republish"), w = await waits();
      check("published pages went to one account and a token of another one is saved: no repository is made there, no page is sent, the session is told why with both names, and the page has the question", sent && one.includes("github.com/ann/") && !GH.repos.has("bea/apad-private-notes") && wrote() === 0 && tip("bea") === "" && tip("ann") === was && /^No copy was sent to GitHub\. You are signed in to GitHub as bea now\. The copies of published pages go to ann, so APAD has paused them\. If you send them to bea, all copies of published pages kept on this computer go there, the earlier ones too\. What is in ann stays there but is no longer updated\. .*The copy is kept on this computer/.test(two) && w?.was === "ann" && w.now === "bea", JSON.stringify([one, two, [...GH.repos.keys()], wrote(), w]));
      await save(ANN); const back = await until(() => page("ann").includes("<p>two</p>"), 30_000), quiet = await waits(); check("the first account's sign-in is back: the page that waited goes there by itself", back && quiet === null && !GH.repos.has("bea/apad-private-notes"), JSON.stringify([back, quiet]));
      await save(BEA); await until(async () => (await waits())?.now === "bea", 30_000); await publish("edit_version"); const annTip = tip("ann"), less = await api("/api/github/sign-in", { do: "copies", account: "bea", what: "private copies of your projects" }), held = less.status === 409 && less.what === "copies of published pages" && tip("bea") === "", yes = await api("/api/github/sign-in", { do: "copies", account: "bea", what: "copies of published pages" }), went = await until(() => page("bea").includes("<p>three</p>"), 30_000);
      check("a yes that did not name the pages is asked again; the yes to the other account by name: the page that waited goes there with every earlier version kept on this computer, as the question says, and so do the next ones, and what the first one has stays", held && yes.status === 200 && went && G(at("bea"), "log", "--format=%s", "artifacts").out.split("\n").length >= 3 && tip("ann") === annTip && (await publish("publish_version-republish")).includes("github.com/bea/") && await waits() === null, JSON.stringify([held, yes, went]));
      await save(ANN); const asks = await until(async () => (await waits())?.now === "ann", 30_000), none = !(await api("/api/artifacts")).artifacts.some((a: any) => !a.sent), old = tip("ann"); await api("/api/github/sign-in", { do: "copies", account: "ann", what: "copies of published pages" }); const all = await until(() => tip("ann") === tip("bea"), 30_000), listed = await until(async () => (await api("/api/artifacts")).artifacts.every((a: any) => a.sent && a.github.includes("github.com/ann/")), 10_000);
      check("a yes when no page waits, as all are in the account before it: they are sent at once, without a new page or a restart, and the list links to them there", asks && none && old !== tip("bea") && all && listed, JSON.stringify([asks, none, old, tip("ann"), tip("bea"), listed]));
    } finally { srv.proc.kill("SIGTERM"); await srv.proc.exited; }
    // the plain sign-in alone, and it is another account's than the one APAD worked with: a stand-in GitHub CLI, first on PATH too
    const T = ["plain", "bea", "token", "0123456789"].join("_"), bin = join(S, "bin"), WIN = process.platform === "win32", cli = join(bin, WIN ? "gh.cmd" : "gh"), st = join(S, "state2"), cfg2 = join(S, "settings2.md"); mkdirSync(bin); mkdirSync(st); GH.setToken(T, "bea");
    writeFileSync(cli, WIN ? `@echo off\r\necho ${T}\r\n` : `#!/bin/sh\necho '${T}'\n`, { mode: 0o755 }); writeFileSync(join(st, "github-account.json"), JSON.stringify({ login: "ann" })); writeFileSync(cfg2, readFileSync(cfg, "utf8").replace(/^- token: .*$/m, "- token:"));
    const env: Record<string, string> = { ...process.env as any }, path = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH"; for (const k of ["GH_TOKEN", "GITHUB_TOKEN"]) delete env[k]; const before = GH.repos.size;
    const srv2 = await startTestServer({ config: cfg2, state: st, env: { ...env, [path]: `${bin}${delimiter}${env[path]}`, APAD_TEST_GH: cli, APAD_TEST_GITHUB_API: GH.url, APAD_TEST_GITHUB_BASE: GB2, APAD_ARTIFACT_POLL_MS: "100", APAD_TEST_NO_OPEN: "1", APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" } });
    try {
      const dir = join(st, "usage", "plain.artifacts"), f = join(dir, `${Date.now()}-1`); mkdirSync(dir, { recursive: true }); writeFileSync(`${f}.tmp`, JSON.stringify(fixture("publish_version-create"))); renameSync(`${f}.tmp`, `${f}.req.json`); await until(() => existsSync(`${f}.ans.json`), 30_000); const said = String(JSON.parse(readFileSync(`${f}.ans.json`, "utf8")).text); answers.push(said);
      check("the plain sign-in is another account's and not used: the session is told which account is signed in and where to choose, not that there is no sign-in", said.startsWith("No copy was sent to GitHub. You are signed in to GitHub as bea now. APAD worked with ann, so it has paused everything") && said.includes("The copy is kept on this computer; the choice is on APAD's page (APAD menu → Sign-in & secrets).") && !/no GitHub sign-in|Add a GitHub token/.test(said) && GH.repos.size === before, said);
    } finally { srv2.proc.kill("SIGTERM"); await srv2.proc.exited; GH.stop(); }
  }

  // ---- the token; the words ----
  const argvs = readFileSync(REC, "utf8"), cfgs = ["dev1", "dev2"].flatMap((d) => [join(base, d, "notes", "artifacts", "config"), join(base, d, "notes", "main", ".git", "config")]).map((f) => { try { return readFileSync(f, "utf8"); } catch { return ""; } }).join("\n");
  const apiAuth = gh.seen.filter((s) => s.host === "api" && s.auth);
  check("token: in no git argv, no repository config, no answer; the API got it only as the Authorization header", argvs.length > 0 && !argvs.includes(TOKEN) && !cfgs.includes(TOKEN) && cfgs.includes("apad-private-notes") && !answers.join("\n").includes(TOKEN) && apiAuth.length > 0 && apiAuth.every((s) => s.auth === `Bearer ${TOKEN}` || s.auth === `Bearer ${TOKEN2}`) && !argvs.includes(TOKEN2) && !cfgs.includes(TOKEN2) && !answers.join("\n").includes(TOKEN2), `${argvs.length} ${apiAuth.length}`);
  const loud = answers.filter((t) => FORBIDDEN.test(t));
  check("no answer holds a command (no backtick, gh, ./apad or git followed by a space)", answers.length > 20 && loud.length === 0, loud.join(" || "));
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally {
  gh.stop();
  for (let i = 0; i < 10; i++) { try { rmSync(base, { recursive: true, force: true }); break; } catch { await Bun.sleep(300); } }
}
const badN = results.filter((x) => !x).length;
console.log(`artifacts: ${results.length - badN}/${results.length}`);
process.exit(badN ? 1 : 0);
