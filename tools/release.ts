// Making a release (D68, C12) — developer tooling only, never in the portal.
//   ./apad release [--dry-run] [--prerelease] [--major] [--bridge] [--notes FILE] [--out DIR]
//   ./apad release --edit-notes <tag> [--dry-run]   (published notes corrected: that version's section of CHANGELOG.md at HEAD)
// Notes for users (D122): the newest section of CHANGELOG.md at HEAD (or --notes FILE), judged by tools/release-notes.ts and
// the playbook's bin/notes-check, which also asks that somebody who did not write them passed exactly this text;
// a regular release is refused without a new one. A pre-release takes a new section under its first line. The download
// hint follows the notes below a marker line, for the Releases page only.
// --bridge (D102): the one release of a repository that moved (server/moved.json names origin's repository): the
// installs that take it ask the new repository from then on. Without it such a release is refused.
// --prerelease (D90): published as a GitHub pre-release — a version checked on Linux only, not yet on
// Windows; installs take it only when their settings say so, and it never is GitHub's "latest".
// Refuses unless this is a development checkout whose tree is clean, whose HEAD is on origin (as far as the last
// fetch knows: no network here) and whose HEAD tree carries the green record the selftest writes (server/devrecord.ts,
// the same record "Create my daily APAD" requires). Builds the package from HEAD's tracked files (git objects, never
// the working folder): exactly the install set (PROGRAM.files program entries; a link refuses the release) plus the
// generated report vocabulary server/report-vocab.txt (D123: never tracked; made here from the same files and the
// playbook at the commit HEAD points at, which must be here), the manifest with every sha256, `repo` from origin. The package is unpacked again into the scratch folder and that
// content passes the leak check, then `apad-<tag>.apadpkg`, `APAD-<tag>.zip` (D119: that same checked folder with its
// manifest, under one folder `APAD`, for people to download and unpack by hand) + `SHA256SUMS` (one line each) are written. --dry-run stops there and
// prints what it would publish; otherwise `gh release create <tag> <files> --repo <owner/name> --target <sha> …`.
// Before publishing: tools/workflow-check.ts --release (D103: HEAD's hosted runs green and warning-free, actions current).
// Tag (D136): v<major>.<minor>.<patch>, a pre-release v…-pre.<n>; the manifest's version is the same without the v. The
// number is made here (release-notes.ts nextVersion) from the published tags and the notes; --major only on the
// maintainer's word. One JSON line last.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { APAD_DIR, covered, kind, MANIFEST_NAME, programFiles, programList } from "../server/layout";
import { isGreen } from "../server/devrecord";
import { parseRepoLink } from "../server/integrate";
import { allReleaseTags, auth, latestTag, movedTo, pack, PAGE_ONLY, PKG_EXT, SUMS, unpack, type PkgFile } from "../server/release";
import { CHANGELOG, compose, GUIDE, newestSection, nextVersion, notesCheck, notesOfFile, notesProblems, numberSection, repeated, sectionProblems, withNotes } from "./release-notes";
import { zip } from "./zip";
import { quietNetSelf } from "../server/os";
import { remoteUrl } from "../server/notes";
import { testSwitch } from "../server/testswitch";
import { headSources, VERSION_RE, vocabText } from "../server/report-schema";
import * as Reports from "./reports-dev";
await quietNetSelf({ internet: true }); // D109: started directly, it moves into the private test network itself

const a = process.argv.slice(2), opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const dry = a.includes("--dry-run"), pre = a.includes("--prerelease"), notesFile = opt("--notes"), editTag = opt("--edit-notes");
const die = (msg: string): never => { console.error(`release: ${msg}`); console.log(JSON.stringify({ ok: false, error: msg })); process.exit(1); };
{ // an argument it does not know (a typo, --help) refuses before anything runs: it never publishes by surprise
  const flags = ["--dry-run", "--prerelease", "--major", "--bridge"], valued = ["--notes", "--out", "--playbook-unchecked", "--edit-notes"];
  for (let i = 0; i < a.length; i++) { if (valued.includes(a[i])) { if (a[i + 1] === undefined) die(`${a[i]} needs a value`); i++; } else if (!flags.includes(a[i])) die(`unknown argument ${JSON.stringify(a[i])}; usage: ./apad release [--dry-run] [--prerelease] [--major] [--bridge] [--notes FILE] [--out DIR] [--playbook-unchecked COMMIT] | --edit-notes TAG [--dry-run]`); }
  if (editTag !== undefined && a.some((x, i) => x !== "--dry-run" && x !== "--edit-notes" && a[i - 1] !== "--edit-notes")) die("--edit-notes takes a tag and --dry-run, nothing else");
}
const git = (...x: string[]) => { const r = Bun.spawnSync(["git", "-C", APAD_DIR, "-c", "core.quotepath=off", ...x], { stdout: "pipe", stderr: "pipe" }); return { code: r.exitCode, out: r.stdout.toString(), raw: r.stdout, err: r.stderr.toString() }; };

if (kind(APAD_DIR) !== "dev") die("only a development checkout makes a release");
if (!Bun.which("git")) die("git is not installed");
if (notesFile && !existsSync(resolve(notesFile))) die(`the notes file ${notesFile} does not exist`);
/** the changelog at `rev`; null = that commit has none. Any other git failure stops the release with git's reason:
 *  it is not "no notes" (CQ5) */
const changelogAt = (rev: string) => {
  const t = git("ls-tree", "--name-only", rev, "--", CHANGELOG); // locale-free: an empty answer = the commit has none
  const r = t.code === 0 && t.out.trim() === "" ? null : git("show", `${rev}:${CHANGELOG}`);
  if (!r) return null; if (t.code === 0 && r.code === 0) return r.out;
  const bad = t.code !== 0 ? t : r;
  return die(`${CHANGELOG} at ${rev} could not be read (git: ${bad.err.trim().split("\n")[0] || `exit ${bad.code}`}). Nothing was changed.`);
};
/** Refuses notes that break a rule, or that nobody but their author has passed; when that cannot be asked, a pre-release goes on and says so. */
const judged = (own: string[], text: string, as: string, section?: string) => {
  const c = notesCheck(text, { as, section, judged: true }), probs = [...own, ...c.problems];
  for (const l of c.said) console.error(`release: ${l}`);
  if (probs.length) die(`the notes cannot be published as they are:\n${probs.join("\n")}`);
  if (c.why && !pre) die(`the notes could not be checked, and no regular release goes out with unchecked notes: ${c.why}`);
  if (c.why) console.error(`release: the notes were not checked: ${c.why}`);
};
if (editTag !== undefined) await editNotes(editTag);
/** D122: the page of a release that is out gets the section CHANGELOG.md holds for it at HEAD. */
async function editNotes(tag: string): Promise<never> {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) die(`${JSON.stringify(tag)} is no tag of a regular release (v<major>.<minor>.<patch>)`);
  const link = parseRepoLink(git("remote", "get-url", "origin").out.trim()); if (!("owner" in link)) return die("origin is not a GitHub repository");
  if (git("status", "--porcelain", "--", CHANGELOG).out.trim()) die(`${CHANGELOG} has changes that are not committed: the page gets the section as it stands at HEAD`);
  const repo = `${(link as any).owner}/${(link as any).repo}`, log = (changelogAt("HEAD") ?? "").replace(/\r\n?/g, "\n"), at = log.search(new RegExp(`^## APAD ${tag.slice(1).replaceAll(".", "\\.")} \\(`, "m"));
  const sec = at < 0 ? null : newestSection(log.slice(at)); if (!sec) return die(`${CHANGELOG} at HEAD has no section of ${tag.slice(1)}`);
  judged(notesProblems(sec.body, CHANGELOG, sec.bodyLine + log.slice(0, at).split("\n").length - 1), log, CHANGELOG, sec.heading);
  const gh = Bun.which("gh"), envTok = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "", all = await allReleaseTags(repo, envTok ? { token: envTok, from: "settings" } : auth("", gh ? [gh] : null));
  if (!all.ok) return die(`the page of ${tag} could not be read, so nothing was changed: ${all.error}`);
  const i = all.tags.indexOf(tag); if (i < 0) die(`${tag} is not among the releases of ${repo}`);
  const old = all.bodies[i].replace(/\r\n?/g, "\n"), text = withNotes(old, sec.body); if (text === null) return die(`the page of ${tag} has no line ${PAGE_ONLY}, so what to keep below the notes cannot be told`);
  const done = (more: object): never => { console.log(JSON.stringify({ ok: true, dryRun: dry, tag, repo, ...more })); process.exit(0); };
  if (text.trim() === old.trim()) { console.error(`release: the page of ${tag} has these notes already`); done({ changed: false }); }
  if (dry) { console.error(`release (dry run): the page of ${tag} would read:\n${text.replace(/^/gm, "  | ")}`); done({ changed: true }); }
  if (!gh) return die("the GitHub CLI (gh) is not installed");
  const dir = mkdtempSync(join(tmpdir(), "apad-notes-")), file = join(dir, "NOTES.md"); writeFileSync(file, text);
  const r = Bun.spawnSync([gh, "release", "edit", tag, "--repo", repo, "--notes-file", file], { stdin: "inherit", stdout: "pipe", stderr: "inherit" }); rmSync(dir, { recursive: true, force: true });
  if (r.exitCode !== 0) die(`gh release edit failed (exit ${r.exitCode})`);
  return done({ changed: true });
}
if (git("status", "--porcelain", "--untracked-files=normal").out.trim()) die("the tree is not clean: commit or remove the changes first");
const commit = git("rev-parse", "HEAD").out.trim();
if (!git("branch", "-r", "--contains", "HEAD").out.split("\n").some((l) => l.trim().startsWith("origin/"))) die("HEAD is not on origin yet: push it first");
if (!isGreen(resolve(APAD_DIR, git("rev-parse", "--git-common-dir").out.trim()), git("rev-parse", "HEAD^{tree}").out.trim())) die("HEAD has not passed the selftest (no green record for its tree): run ./apad selftest first");
const link = parseRepoLink(git("remote", "get-url", "origin").out.trim());
if (!("owner" in link)) die("origin is not a GitHub repository");
const repo = `${(link as any).owner}/${(link as any).repo}`;
const moved = movedTo(repo, APAD_DIR);
if (moved !== repo && !a.includes("--bridge")) die(`server/moved.json sends the installs of ${repo} on to ${moved}: a release here moves every install that takes it. Release from ${moved} instead, or pass --bridge for the one planned bridge release (SPEC D102)`);
const committed = git("log", "-1", "--format=%cI", "HEAD").out.trim();

// ---- the notes for users (D122): the newest section of CHANGELOG.md at HEAD, or --notes FILE; judged before packaging ----
let notesBody = "", notesFrom = "", notCompared = ""; // notCompared: refuses a real release after the hosted checks (D103) are asked
if (notesFile) {
  const text = readFileSync(resolve(notesFile), "utf8"), nf = notesOfFile(text); judged(notesProblems(nf.body, notesFile, nf.bodyLine), text, notesFile);
  notesBody = nf.body; notesFrom = notesFile;
} else {
  const cl = changelogAt("HEAD"), sec = cl === null ? null : newestSection(cl);
  // a heading with a number is the last release's: nothing is written for the next one yet
  const released = sec?.heading.match(/^## APAD (\d+\.\d+\.\d+) \(/)?.[1];
  const missing = cl === null ? `there is no ${CHANGELOG} at HEAD` : !sec ? `${CHANGELOG} has no section (a line starting with "## APAD ")` : released ? `the newest section of ${CHANGELOG} (line ${sec.line}) is that of ${released}, which is released` : "";
  // the newest section is new unless its body equals (spaces aside) the newest section's body at the last regular release's
  // tag: a section whose only change is its heading's date is not new
  let fresh = !!sec;
  const say = (m: string) => console.error(`release${dry ? " (dry run)" : ""}: ${m}`);
  const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
  if (sec && process.env.APAD_NO_FETCH && !process.env.APAD_TEST_GITHUB_API) say("the notes were not compared with the last regular release (APAD_NO_FETCH: GitHub is not asked)");
  else if (sec) {
    const gh = Bun.which("gh"), envTok = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
    const lt = await latestTag(repo, envTok ? { token: envTok, from: "settings" } : auth("", gh ? [gh] : null));
    if (!lt.ok) { notCompared = `GitHub could not tell the last regular release, so the notes could not be compared with it: ${lt.error}`; say(notCompared); }
    else if (!lt.tag) say(`GitHub shows no regular release of ${repo} (none yet, or a private repository asked without a sign-in): the notes were not compared with one`);
    else {
      // the tag is looked for here first, then fetched from origin once (not in a test run)
      if (git("rev-parse", "-q", "--verify", `refs/tags/${lt.tag}`).code !== 0 && !process.env.APAD_NO_FETCH) git("fetch", "-q", "origin", `refs/tags/${lt.tag}:refs/tags/${lt.tag}`);
      const was = git("rev-parse", "-q", "--verify", `refs/tags/${lt.tag}`).code === 0 ? changelogAt(`refs/tags/${lt.tag}`) : undefined;
      if (was === undefined) { notCompared = `the tag ${lt.tag} of the last regular release is not in this checkout and could not be fetched, so the notes could not be compared with it`; say(notCompared); }
      else if (was === null) say(`${lt.tag} has no ${CHANGELOG}: the notes were not compared with it`);
      else {
        const old = newestSection(was); if (old && same(old.body, sec.body)) fresh = false;
        const again = old && fresh ? repeated(sec.body, old.body) : [];
        if (again.length) die(`the newest section of ${CHANGELOG} (line ${sec.line}) repeats what ${lt.tag} already told its users. Give that release's text its own section below ("## APAD <version> (<date>)") and leave only what is new under "## APAD next". Repeated:\n${again.map((l) => l.slice(0, 120)).join("\n")}`);
      }
      if (!fresh && !pre) die(`notes for users are needed: the newest section of ${CHANGELOG} (line ${sec.line}) is the one already published with ${lt.tag}. Write a new section at the top of ${CHANGELOG}: "## APAD next", written as ${GUIDE} says`);
    }
  }
  if (sec && notCompared && pre) { // GitHub gave no answer: a pre-release takes the section unless a release tag in this checkout already has it
    const tags = git("tag", "--list", "v*").out.split("\n").filter((t) => VERSION_RE.test(t));
    const had = tags.find((t) => { const old = newestSection(changelogAt(`refs/tags/${t}`) ?? ""); return !!old && same(old.body, sec.body); });
    fresh = !had;
    say(had ? `the newest section of ${CHANGELOG} is already in ${had}: the pre-release keeps its one line` : `none of the ${tags.length} release tags in this checkout has the newest section of ${CHANGELOG}: the pre-release takes it`);
  }
  if (released) fresh = false;
  if (missing && !pre) die(`notes for users are needed: ${missing}. Write a section at the top of ${CHANGELOG}: "## APAD next", written as ${GUIDE} says`);
  if (sec && fresh) {
    judged(sectionProblems(sec, true), cl!, CHANGELOG);
    notesBody = sec.body; notesFrom = `${CHANGELOG} line ${sec.line}`;
  }
}

// ---- D136 the number: a number once used is never used again, so every tag counts: this checkout's, origin's, and the
// releases' (a draft or a withdrawn one too) ----
async function usedTags(): Promise<{ tags: string[]; unread: string }> {
  const tags = git("tag", "--list", "v*").out.split("\n").filter(Boolean), base = testSwitch("APAD_TEST_GITHUB_BASE");
  if (process.env.APAD_NO_FETCH && (!process.env.APAD_TEST_GITHUB_API || !base)) return { tags, unread: "GitHub is not asked (APAD_NO_FETCH)" };
  const ls = git("ls-remote", "--tags", "--refs", base ? remoteUrl(repo.split("/")[0], repo.split("/")[1]) : "origin");
  if (ls.code !== 0) return { tags, unread: `the tags of origin could not be read (git: ${ls.err.trim().split("\n")[0] || `exit ${ls.code}`})` };
  tags.push(...ls.out.split("\n").filter(Boolean).map((l) => l.split("refs/tags/")[1]));
  const envTok = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "", gh = Bun.which("gh");
  const pt = await allReleaseTags(repo, envTok ? { token: envTok, from: "settings" } : auth("", gh ? [gh] : null));
  return pt.ok ? { tags: [...tags, ...pt.tags], unread: "" } : { tags, unread: pt.error };
}
const used = await usedTags(), uncertain = (why: string) => `the version number is not certain, not every number used so far is known: ${why}`;
if (used.unread) console.error(`release${dry ? " (dry run)" : ""}: ${uncertain(used.unread)}`);
const version = nextVersion(used.tags, notesBody, { major: a.includes("--major"), pre }), tag = `v${version}`;
const PRE_LINE = `APAD ${version} — pre-release: checked on Linux only, not yet on Windows`;

// ---- HEAD's tracked program files, from git objects ----
const entries = programList(APAD_DIR).filter((e) => e.tag === "program");
const tree = git("ls-tree", "-r", "-z", "--full-tree", "HEAD").out.split("\0").filter(Boolean).map((l) => { const [meta, path] = l.split("\t"); const [mode, type, oid] = meta.split(" "); return { mode, type, oid, path }; });
const want = tree.filter((t) => covered(t.path, entries));
const link1 = want.find((t) => t.mode === "120000"); if (link1) die(`${link1.path} is a link: a package carries plain files only`);
const blobs = want.filter((t) => t.type === "blob");
const batch = Bun.spawnSync(["git", "-C", APAD_DIR, "cat-file", "--batch"], { stdin: Buffer.from(blobs.map((b) => b.oid).join("\n") + "\n"), stdout: "pipe", stderr: "pipe" });
if (batch.exitCode !== 0) die("git could not read HEAD's files");
const buf = batch.stdout, files: PkgFile[] = [];
let off = 0;
for (const b of blobs) { // "<oid> blob <size>\n<bytes>\n" per object, in request order
  const nl = buf.indexOf(10, off), head = buf.subarray(off, nl).toString().split(" "), size = Number(head[2]);
  if (head[0] !== b.oid || head[1] !== "blob") die(`git gave something else for ${b.path}`);
  files.push({ path: b.path, data: buf.subarray(nl + 1, nl + 1 + size), exec: b.mode === "100755" });
  off = nl + 1 + size + 1;
}
// the install set as the rest of APAD sees it (a clean tree: the working files are HEAD's)
const install = programFiles(APAD_DIR, "install"), names = files.map((f) => f.path).sort();
if (JSON.stringify(install) !== JSON.stringify(names)) die(`HEAD's files differ from the install set (${[...install.filter((f) => !names.includes(f)), ...names.filter((f) => !install.includes(f))].slice(0, 5).join(", ")})`);
// D123 the report vocabulary, generated from those files and the playbook at HEAD's pointer; an install without it builds no reports
const VOCAB = "server/report-vocab.txt";
if (names.includes(VOCAB)) die(`${VOCAB} is tracked: it is generated by the release, never committed`);
const vsrc = headSources(APAD_DIR, (rel) => !!covered(rel, entries));
if (!vsrc.playbook) die("the playbook at the commit HEAD points at is not here (agentic-pipeline-playbook: run git submodule update), so the report vocabulary cannot be made");
files.push({ path: VOCAB, data: Buffer.from(vocabText(vsrc)), exec: false });

// ---- the package, checked as it will be unpacked ----
const { pkg, manifest } = pack(files, { version: tag, commit, committed, repo });
const out = opt("--out") ? resolve(opt("--out")!) : mkdtempSync(join(tmpdir(), "apad-release-"));
mkdirSync(out, { recursive: true });
const chk = join(out, "unpacked");
rmSync(chk, { recursive: true, force: true });
const u = unpack(pkg, chk); if (!u.ok) die(u.error);
const lc = Bun.spawnSync([process.execPath, join(APAD_DIR, "tools", "leak-check.ts"), "--tree", chk], { stdout: "pipe", stderr: "pipe" });
if (lc.exitCode !== 0) { rmSync(chk, { recursive: true, force: true }); if (!opt("--out")) rmSync(out, { recursive: true, force: true }); die(`the package did not pass the leak check:\n${lc.stdout.toString().trim()}`); } // QK-07: no copy of a secret-shaped file stays behind
// The real Claude Code, each check with a switch of its own (a computer without Claude Code, the tests): D74e its `/usage`,
// asked by the unpacked package as a double-click-started copy asks it (own sign-in and a portable token), and its own
// first-run screens in a session (they wait on the internet: not in the selftest). A failed one stops the release.
for (const [file, what, off, ...args] of [["real-usage-check.ts", "installed-copy usage check", "APAD_RELEASE_USAGE_CHECK", chk], ["real-claude-test.ts", "check of Claude Code's first-run screens", "APAD_RELEASE_SCREENS_CHECK"]]) {
  if (process.env[off] === "off") { console.error(`release: skipped: the ${what} (${off}=off)`); continue; }
  const uc = Bun.spawnSync([process.execPath, join(APAD_DIR, "tools", file), ...args], { stdout: "pipe", stderr: "pipe", timeout: 400000 });
  const said = uc.stdout.toString().trim();
  if (said) console.error(said);
  if (uc.exitCode !== 0) { rmSync(chk, { recursive: true, force: true }); if (!opt("--out")) rmSync(out, { recursive: true, force: true }); die(`the ${what} failed (${off}=off skips it, e.g. without Claude Code here):\n${said}`); }
}
const pkgName = `apad-${tag}${PKG_EXT}`, pkgPath = join(out, pkgName), sumsPath = join(out, SUMS);
const hash = createHash("sha256").update(pkg).digest("hex");
// D119 the zip holds the checked folder's bytes: every listed file (its exec bit from the list) and the manifest
const zipName = `APAD-${tag}.zip`, zipPath = join(out, zipName);
const zipped = zip([...Object.entries(u.manifest.files).map(([path, f]) => ({ path, data: readFileSync(join(chk, ...path.split("/"))), exec: f.exec === true })),
  { path: MANIFEST_NAME, data: readFileSync(join(chk, MANIFEST_NAME)), exec: false }], "APAD", new Date(committed));
const zipHash = createHash("sha256").update(zipped).digest("hex");
writeFileSync(pkgPath, pkg); writeFileSync(zipPath, zipped); writeFileSync(sumsPath, `${hash}  ${pkgName}\n${zipHash}  ${zipName}\n`);
rmSync(chk, { recursive: true, force: true });

// ---- D123 h: the problem reports this release fixes (closed fixed-unreleased, the fix commit in HEAD's history or in the
// playbook at HEAD's pointer) and those closed as not APAD's since the last regular release: machine lines in the notes ----
let reportFixes: Reports.Fixed[] = [], reportSuppressed: string[] = [], reportsNot = "";
if (process.env.APAD_NO_FETCH && !process.env.APAD_TEST_GITHUB_API) console.error(`release${dry ? " (dry run)" : ""}: the problem reports were not looked up (APAD_NO_FETCH: GitHub is not asked)`);
else {
  const envTok = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "", gh0 = Bun.which("gh");
  const ra = envTok ? { token: envTok, from: "settings" as const } : auth("", gh0 ? [gh0] : null);
  const fx = await Reports.fixedForRelease(commit, pre, ra), since = await Reports.lastReleaseAt(repo, ra);
  const sp = since.ok ? await Reports.suppressedSince(since.v, ra) : since;
  if (!fx.ok) reportsNot = fx.error; else if (!sp.ok) reportsNot = sp.error;
  else { reportFixes = fx.v.fixed; reportSuppressed = sp.v; for (const k of fx.v.skipped) console.error(`release${dry ? " (dry run)" : ""}: report left out: ${k}`); }
  if (reportsNot) console.error(`release${dry ? " (dry run)" : ""}: the problem reports could not be looked up: ${reportsNot}`);
}
const machine = Reports.machineLines(reportFixes, reportSuppressed);
const notesText = compose({ tag, first: pre ? PRE_LINE : undefined, notes: notesBody, made: `Version ${version}, made ${committed.slice(0, 10)} from commit ${commit.slice(0, 7)}.`, machine }), notesPath = join(out, "NOTES.md");
writeFileSync(notesPath, notesText);
const notes = ["--notes-file", notesPath];
const argv = ["release", "create", tag, pkgPath, zipPath, sumsPath, "--repo", repo, "--target", commit, "--title", `APAD ${version}${pre ? " (pre-release)" : ""}`, ...notes, pre ? "--prerelease" : "--latest"];
const summary: Record<string, unknown> = { reports: { fixes: reportFixes.map((f) => `${f.repo}#${f.n} ${f.sig}`), suppressed: reportSuppressed }, ok: true, dryRun: dry, prerelease: pre, tag, version, commit, repo, files: Object.keys(manifest.files).length, bytes: pkg.length, sha256: hash, package: pkgPath, zip: zipPath, zipSha256: zipHash, sums: sumsPath, notes: notesPath, notesFrom: notesFrom || null, gh: argv };
if (dry) {
  console.error(`release (dry run): would publish ${tag}${pre ? " as a pre-release" : ""} of ${repo} at ${commit.slice(0, 7)} — ${summary.files} files, ${(pkg.length / 1024).toFixed(0)} KB, sha256 ${hash}`);
  console.error(`release (dry run): the notes it would publish (${notesFrom || "no notes section: the pre-release line only"}):\n${notesText.replace(/^/gm, "  | ")}`);
  console.error(`release (dry run): What is new in the portal hides the line ${PAGE_ONLY} and everything below it (the download hint, the report lines): only the Releases page shows them`);
  for (const f of reportFixes) console.error(`release (dry run): would mark ${f.repo}#${f.n} (${f.sig}) "Released in ${tag}${pre ? " (pre-release)" : ""}" and label it released`);
  console.error(`release (dry run): would run: gh ${argv.map((x) => (/\s/.test(x) ? JSON.stringify(x) : x)).join(" ")}`);
  console.log(JSON.stringify(summary)); process.exit(0);
}
// D103: the hosted checks of HEAD are green and warning-free and every action is on its current major (a test run,
// APAD_NO_FETCH without a stand-in, skips the asking, as it skips every other network step)
{
  const wc = Bun.spawnSync([process.execPath, join(APAD_DIR, "tools", "workflow-check.ts"), "--release", ...(opt("--playbook-unchecked") ? ["--playbook-unchecked", opt("--playbook-unchecked")!] : [])], { stdout: "pipe", stderr: "pipe", timeout: 180000 });
  const said = (wc.stdout.toString() + wc.stderr.toString()).trim();
  if (wc.exitCode !== 0) die(`the hosted checks are not ready for a release (tools/workflow-check.ts --release):\n${said}`);
  for (const l of said.split("\n")) if (l.startsWith("workflow-check: WARNING")) console.error(`release: ${l.slice(16)}`);
}
{ // the packaging took its time: asked again right before publishing
  const now = await usedTags(); if (used.unread || now.unread) die(uncertain(used.unread || now.unread));
  if (now.tags.includes(tag)) die(`the tag ${tag} was made meanwhile, and a version number is never used twice. Nothing was published; run the release again`);
}
if (notCompared && !pre) die(notCompared); // a pre-release was compared with the release tags of this checkout instead
if (reportsNot) die(`the problem reports could not be looked up, so the release would not tell installs which of them it fixes: ${reportsNot}`);
const gh = Bun.which("gh"); if (!gh) die("the GitHub CLI (gh) is not installed");
const r = Bun.spawnSync([gh, ...argv], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
if (r.exitCode !== 0) die(`gh release create failed (exit ${r.exitCode}); the package stays in ${out}`);
if (reportFixes.length) { // D123 h: each fixed report says where its fix came out (installs read that comment for the regression check)
  const envTok = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
  const m = await Reports.markReleased(reportFixes, tag, pre, envTok ? { token: envTok, from: "settings" } : auth("", [gh]));
  for (const l of m.lines) console.error(`release: ${l}`);
  for (const l of m.failed) console.error(`release: WARNING — not marked released: ${l} (the release is published; mark it by hand: a "Released in ${tag}${pre ? " (pre-release)" : ""}" comment and the released label)`);
  summary.reportsMarked = m.failed.length === 0;
}
if (!pre && notesFrom.startsWith(CHANGELOG)) { // D136: published, so its section has a number now; for the next commit
  const f = join(APAD_DIR, CHANGELOG); writeFileSync(f, numberSection(readFileSync(f, "utf8"), version, committed.slice(0, 10)));
  console.error(`release: ${CHANGELOG} now names its newest section ${version}: commit that line`);
}
console.log(JSON.stringify(summary));
