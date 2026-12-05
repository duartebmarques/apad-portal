// D101 Private notes, phase 1: the project's `agent/private/` folder (the mount) is a git repository of its own, on
// branch `p/<id>` of the maintainer's private notes repository (GitHub, found or created by server/github.ts); the
// repository's `main` holds the marker (`apad-notes.json`) and one `projects/<id>.json` per project, cloned into
// the personal folder's `notes/main/`. Nothing here is ever part of the project's tracked text (D101b).
//  init  find or create the repository; make the mount a repository IN PLACE (its files kept byte for byte, nothing
//        overwritten); write the mount's .gitattributes, .gitignore, README.md and .here only when missing.
//  sync  the repository still private (else stop) → upload checks (a secret, a link, a nested repository, a file over
//        1 MB, a name Windows cannot hold or two names differing only by case: left out, named with the reason) →
//        commit as this device → fetch → merge (union for log files) → push. A merge conflict stops the sync: nothing
//        is changed here and nothing is sent (phase 1; keeping both versions is phase 2). A file changed by another
//        program while the sync runs is never overwritten: the sync stops instead.
// git runs through server/notegit.ts (the token only as a github.com header in this one process's environment, never
// in argv or a repository's config; no prompts, no hooks, windowsHide). Same code on Linux and Windows.
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { runGit, runGitNet } from "./notegit";
import { nameProblem } from "./paths";
import { testSwitch } from "./testswitch";
import { MARKER, NOTES_REPO, findOrCreate, signIn, stillPrivate, whoami, type Found, type Repo } from "./github";
import type { Auth } from "./release";
export { LOCAL_MAX_MS, NET_MAX_MS, NET_STALL_S } from "./notegit";
import { localValues, Scanner } from "../tools/leak-check";

export const MAX_NOTE = 1024 * 1024;
export const ATTRIBUTES = "* -text\nlog.md merge=union\n*.log.md merge=union\n";
// the default ignore file (a folder of large or generated files is added to it by hand before the first sync; nested
// repositories, links and big files are left out by the upload checks whatever it says)
export const IGNORE = ["/.here", "*.bundle", "*.png", "*.jpg", "*.jpeg", "*.webp", "*.gif", "*.zip", "*.pyc", "__pycache__/"].join("\n") + "\n";
export const README = `# Private notes for this project. Never committed to the project; synced between the maintainer's devices by \`./apad notes sync\`.
handoff/<device>.md   what is in flight on that device. Write only this device's (its name: .here). Read all at start.
decisions/            decisions, with date and device. *-sources.log.md: one line per item.
log.md                history, one line per entry, newest last. Append only.
tools/<device>.md     commands, paths and accounts that exist only on that device.
RULES.md              rules that hold only on the maintainer's machines.
review/ tasks/ design-notes/   reports, finished task logs, designs.
terms.txt             words that must not appear in tracked files (one per line; re: for a pattern).
No password, token or key in any file here.
`;

export interface Ctx {
  apad: string;                 // the APAD development folder
  mount?: string;               // default <apad>/agent/private
  store?: string;               // default <apad>/PERSONAL/notes
  git?: string[];               // the git program (tests: a recorder)
  gh?: string[] | null;         // the GitHub CLI (tests: a stand-in); undefined = the real one
  out?: (line: string) => void;
}
export interface Result { ok: boolean; lines: string[] }
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const mountOf = (c: Ctx) => c.mount ?? join(c.apad, "agent", "private");
const storeOf = (c: Ctx) => c.store ?? join(c.apad, "PERSONAL", "notes");
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
/** The address git uses: GitHub's plain https address (no token in it); tests: a folder of bare repositories. */
export const remoteUrl = (owner: string, name: string) => testSwitch("APAD_TEST_GITHUB_BASE") ? join(testSwitch("APAD_TEST_GITHUB_BASE")!, owner, `${name}.git`) : `https://github.com/${owner}/${name}.git`;

/** This device's name: the mount's `.here` (never synced), else the computer's name. */
export function deviceName(mount: string): string {
  const h = read(join(mount, ".here")).trim();
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(h)) return h;
  return (hostname().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "device").slice(0, 64);
}
const author = (device: string) => ({ GIT_AUTHOR_NAME: device, GIT_AUTHOR_EMAIL: "apad-notes@invalid", GIT_COMMITTER_NAME: device, GIT_COMMITTER_EMAIL: "apad-notes@invalid" });

/** The project's id and addresses from its git origin: `owner--name` (lower case) and `owner/name`. */
export function projectOf(apad: string, c: Ctx): { id: string; address: string } | null {
  const u = runGit(c, apad, ["remote", "get-url", "origin"]).out.trim();
  const m = u.match(/github\.com[:/]+([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i);
  return m ? { id: `${m[1]}--${m[2]}`.toLowerCase(), address: `${m[1]}/${m[2]}`.toLowerCase() } : null;
}

const writeIfMissing = (f: string, text: string, made: string[], name: string) => { if (!existsSync(f)) { writeFileSync(f, text); made.push(name); } };

// ---------------- the repository ----------------
export type Ensured = { ok: true; found: "ours" | "created" | "adopted"; a: Auth; repo: Repo; full: string; url: string; reg: string; sent: { ok: boolean; why: string } | null }
  | { ok: false; kind: "clone"; why: string; found: "ours" | "created" | "adopted"; a: Auth; repo: Repo; full: string; url: string }
  | { ok: false; kind: "none" | "local" | "refused"; why: string; status?: number };
/** The private repository (D101): signed in with the settings' GitHub token, else the GitHub CLI's (github.signIn);
 *  found by name and marker or created private (github.findOrCreate); its `main` cloned into the personal folder's
 *  `notes/main/` and the marker kept there. `register` adds files to the same commit on `main` (notes: a project's
 *  entry). kind none = no sign-in, local = GitHub not reached or refused the sign-in, refused = a repository of that
 *  name that is public or not ours (left untouched), clone = found but not downloaded. */
export async function ensureRepo(c: Ctx, o: { token?: string; device?: string; register?: (reg: string) => { files: Record<string, string>; message: string } } = {}): Promise<Ensured> {
  const a = signIn(o.token ?? "", c.gh);
  if (!a) return { ok: false, kind: "none", why: "no GitHub sign-in on this computer" };
  const me = await whoami(a);
  if (!me.ok) return { ok: false, kind: "local", why: me.why, status: me.status };
  const f: Found = await findOrCreate(a, me.login);
  if (f.state === "local" || f.state === "refused") return { ok: false, kind: f.state, why: f.why, status: f.status };
  const repo = f.repo, full = `${repo.owner}/${repo.name}`, url = remoteUrl(repo.owner, repo.name), found = f.state;
  const reg = join(storeOf(c), "main"); mkdirSync(storeOf(c), { recursive: true });
  if (!existsSync(join(reg, ".git"))) {
    const cl = await runGitNet(c, storeOf(c), ["clone", "-q", "--no-checkout", url, "main"], { token: a.token });
    if (cl.code !== 0) return { ok: false, kind: "clone", why: cl.why, found, a, repo, full, url };
    for (const [k, v] of [["core.autocrlf", "false"], ["core.longpaths", "true"]]) runGit(c, reg, ["config", k, v]);
    const has = runGit(c, reg, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"]).code === 0;
    if (has) runGit(c, reg, ["checkout", "-q", "-B", "main", "origin/main"]); else runGit(c, reg, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  } else {
    await runGitNet(c, reg, ["fetch", "-q", "origin"], { token: a.token });
    if (runGit(c, reg, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"]).code === 0) runGit(c, reg, ["merge", "-q", "--ff-only", "origin/main"]);
  }
  const files: Record<string, string> = { [MARKER]: JSON.stringify({ apad_private_notes: 1, repo_id: repo.id }) + "\n" };
  const r = o.register?.(reg);
  Object.assign(files, r?.files ?? {});
  for (const [rel, text] of Object.entries(files)) { const p = join(reg, ...rel.split("/")); mkdirSync(dirname(p), { recursive: true }); if (read(p) !== text) writeFileSync(p, text); }
  runGit(c, reg, ["add", "--", ...Object.keys(files)]);
  let sent: { ok: boolean; why: string } | null = null;
  if (runGit(c, reg, ["diff", "--cached", "--quiet"]).code !== 0) {
    runGit(c, reg, ["commit", "-q", "-m", r?.message ?? "notes: marker"], { env: author(o.device ?? deviceName(mountOf(c))) });
    const pu = await runGitNet(c, reg, ["push", "-q", "origin", "main"], { token: a.token });
    sent = { ok: pu.code === 0, why: pu.why };
  }
  return { ok: true, found, a, repo, full, url, reg, sent };
}

// ---------------- init ----------------
export async function init(c: Ctx, o: { id?: string; addresses?: string[] } = {}): Promise<Result> {
  const lines: string[] = [], say = (s: string) => { lines.push(s); c.out?.(s); };
  const M = mountOf(c);
  const p = projectOf(c.apad, c);
  const id = (o.id ?? p?.id ?? "").toLowerCase();
  if (!ID_RE.test(id)) { say(`notes: no project id — give one with --id (lower-case letters, digits, . _ -), e.g. owner--name`); return { ok: false, lines }; }
  const addresses = [...new Set([...(o.addresses ?? []), ...(o.addresses?.length ? [] : p ? [p.address] : [])].map((x) => x.toLowerCase()))].sort();
  if (addresses.some((x) => !REPO_RE.test(x))) { say("notes: an --address must be owner/name"); return { ok: false, lines }; }
  mkdirSync(M, { recursive: true });
  // the mount, in place: a repository of its own on p/<id>; existing files are never touched
  const branch = `p/${id}`;
  if (!existsSync(join(M, ".git"))) {
    const r = runGit(c, M, ["init", "-q"]); if (r.code !== 0) { say(`notes: git could not make the notes folder a repository (${r.why})`); return { ok: false, lines }; }
    runGit(c, M, ["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
    say(`notes: the notes folder is now a git repository of its own (branch ${branch}); its files were not changed`);
  } else {
    const cur = runGit(c, M, ["symbolic-ref", "--short", "HEAD"]).out.trim();
    if (cur !== branch) { say(`notes: the notes folder is already attached as ${cur || "a detached state"}, not ${branch}; nothing was changed`); return { ok: false, lines }; }
  }
  for (const [k, v] of [["core.autocrlf", "false"], ["core.fileMode", "false"], ["core.longpaths", "true"], ["apad.notes-id", id]]) runGit(c, M, ["config", k, v]);
  // the mount's own files, only where missing — after the notes of another device arrived (theirs win over a template)
  const defaults = () => {
    const made: string[] = [];
    writeIfMissing(join(M, ".gitattributes"), ATTRIBUTES, made, ".gitattributes"); writeIfMissing(join(M, ".gitignore"), IGNORE, made, ".gitignore");
    writeIfMissing(join(M, "README.md"), README, made, "README.md"); writeIfMissing(join(M, ".here"), deviceName(M) + "\n", made, ".here");
    if (made.length) say(`notes: written (they were missing): ${made.join(", ")}`);
    return { ok: true, lines };
  };
  // the ignore file first: nothing it leaves out may be looked at by a later step
  if (!existsSync(join(M, ".gitignore"))) { writeFileSync(join(M, ".gitignore"), IGNORE); say("notes: written (it was missing): .gitignore"); }
  // GitHub
  const e = await ensureRepo(c, { register: (reg) => {
    let prev: any = {}; try { prev = JSON.parse(read(join(reg, "projects", `${id}.json`))); } catch {}
    return { files: { [`projects/${id}.json`]: JSON.stringify({ addresses: [...new Set([...(Array.isArray(prev.addresses) ? prev.addresses : []), ...addresses])].sort() }, null, 1) + "\n" }, message: `notes: register ${id}` };
  } });
  if (!e.ok && e.kind === "none") { say("notes: no GitHub sign-in on this computer (GitHub CLI) — the notes stay on this computer only for now"); return defaults(); }
  if (!e.ok && e.kind === "local") { say(`notes: ${e.why} The notes stay on this computer only for now.`); return defaults(); }
  if (!e.ok && e.kind === "refused") { say(`notes: ${e.why}`); return { ok: false, lines }; }
  const { a, full, url } = e as Exclude<Ensured, { kind: "none" | "local" | "refused" }>;
  say(`notes: ${e.found === "created" ? "created the private repository" : e.found === "adopted" ? "using the empty private repository" : "found the notes repository"} ${full}`);
  runGit(c, M, ["config", "apad.notes-repo", full]);
  if (runGit(c, M, ["remote", "get-url", "origin"]).code === 0) runGit(c, M, ["remote", "set-url", "origin", url]); else runGit(c, M, ["remote", "add", "origin", url]);
  if (!e.ok) { say(`notes: the repository could not be downloaded (${e.why}); the notes stay on this computer only for now`); return defaults(); }
  if (e.sent) say(e.sent.ok ? `notes: registered ${id} (${addresses.join(", ")}) in ${full}` : `notes: the registration could not be sent (${e.sent.why}); run init again later`);
  // this project's branch already on GitHub (another device): take its history; local files stay as they are, files
  // only there are added; a file that differs is kept as it is here (the next sync sends it)
  const ls = await runGitNet(c, M, ["ls-remote", "--heads", "origin", branch], { token: a.token });
  if (ls.code === 0 && ls.out.trim() && runGit(c, M, ["rev-parse", "--verify", "--quiet", "HEAD"]).code !== 0) {
    const fe = await runGitNet(c, M, ["fetch", "-q", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { token: a.token });
    if (fe.code === 0) {
      runGit(c, M, ["reset", "-q", `refs/remotes/origin/${branch}`]);
      const gone = runGit(c, M, ["ls-files", "-z", "--deleted"]).out;
      if (gone) runGit(c, M, ["checkout", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: gone });
      say(`notes: attached to the notes already on GitHub (${branch}); files only there were added, none here was changed`);
    }
  }
  defaults();
  say("notes: ready — `./apad notes sync` sends and receives");
  return { ok: true, lines };
}

// ---------------- upload checks ----------------
export interface Plan { send: string[]; gone: string[]; left: { path: string; why: string }[] }
/** What a sync would send: every file git sees (not ignored), each one judged; tracked files that are gone. */
export function plan(c: Ctx): Plan {
  const M = mountOf(c), out: Plan = { send: [], gone: [], left: [] };
  const all = runGit(c, M, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).out.split("\0").filter(Boolean);
  const deleted = new Set(runGit(c, M, ["ls-files", "-z", "--deleted"]).out.split("\0").filter(Boolean));
  const sc = new Scanner(c.apad, localValues(c.apad), []); // the guard's secret rules R1-R9 and this folder's secrets by value (not its home path: notes may name it)
  const seenCase = new Map<string, string>();
  for (const rel of [...new Set(all)].sort()) {
    if (deleted.has(rel)) { out.gone.push(rel); continue; }
    const left = (why: string) => out.left.push({ path: rel, why });
    if (rel.endsWith("/")) { left("a folder that is a git repository of its own"); continue; }
    const bad = rel.split("/").map((s) => nameProblem(s)).find(Boolean);
    if (bad) { left(`a name Windows cannot hold (${bad})`); continue; }
    const low = rel.toLowerCase();
    if (seenCase.has(low)) { left(`differs from ${seenCase.get(low)} only by case (Windows keeps one of them)`); continue; }
    seenCase.set(low, rel);
    const p = join(M, ...rel.split("/"));
    let st; try { st = lstatSync(p); } catch { left("could not be read"); continue; }
    if (st.isSymbolicLink()) { left("a link"); continue; }
    if (st.isDirectory()) { left("a folder that is a git repository of its own"); continue; }
    if (!st.isFile()) { left("not a regular file"); continue; }
    if (st.size > MAX_NOTE) { left(`over 1 MB (${(st.size / 1048576).toFixed(1)} MB)`); continue; }
    const before = sc.findings.length;
    try { readFileSync(p).toString("utf8").split(/\r?\n/).forEach((l, i) => sc.line(l, i + 1, rel)); } catch { left("could not be read"); continue; }
    if (sc.findings.length > before) { const f = sc.findings[before]; left(`looks like a secret (line ${f.line}, rule ${f.rule}); read it and remove the secret`); continue; }
    out.send.push(rel);
  }
  return out;
}

// ---------------- status ----------------
export function status(c: Ctx): Result {
  const M = mountOf(c), lines: string[] = [];
  if (!existsSync(join(M, ".git"))) return { ok: false, lines: ["notes: the notes folder is not set up — `./apad notes init`"] };
  const br = runGit(c, M, ["symbolic-ref", "--short", "HEAD"]).out.trim(), repo = runGit(c, M, ["config", "apad.notes-repo"]).out.trim();
  const pl = plan(c);
  const hasHead = runGit(c, M, ["rev-parse", "--verify", "--quiet", "HEAD"]).code === 0; // read only: nothing is staged
  const inHead = new Set(hasHead ? runGit(c, M, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]).out.split("\0").filter(Boolean) : []);
  const differ = new Set(hasHead ? runGit(c, M, ["diff", "-z", "--name-only", "HEAD"]).out.split("\0").filter(Boolean) : []);
  const changed = pl.send.filter((f) => !inHead.has(f) || differ.has(f));
  lines.push(`notes: ${M} — branch ${br}, ${repo ? `repository ${repo}` : "this computer only"}, device ${deviceName(M)}`);
  lines.push(`notes: ${pl.send.length} file(s) would be kept in sync, ${changed.length + pl.gone.length} changed since the last sync, ${pl.left.length} left out`);
  for (const l of pl.left) lines.push(`notes: left out — ${l.path}: ${l.why}`);
  return { ok: true, lines };
}

// ---------------- sync ----------------
export async function sync(c: Ctx, o: { local?: boolean } = {}): Promise<Result> {
  const lines: string[] = [], say = (s: string) => { lines.push(s); c.out?.(s); };
  const M = mountOf(c);
  if (!existsSync(join(M, ".git"))) { say("notes: the notes folder is not set up — `./apad notes init`"); return { ok: false, lines }; }
  const branch = runGit(c, M, ["symbolic-ref", "--short", "HEAD"]).out.trim();
  if (!/^p\/[a-z0-9][a-z0-9._-]*$/.test(branch)) { say("notes: the notes folder is not on a notes branch (p/<id>); nothing was done"); return { ok: false, lines }; }
  const full = runGit(c, M, ["config", "apad.notes-repo"]).out.trim();
  // 1. still private? (else nothing is sent; no answer = this computer only)
  let a: Auth | null = null, why = "";
  if (o.local) why = "--local";
  else if (!REPO_RE.test(full)) why = "no notes repository is attached (`./apad notes init`)";
  else {
    a = signIn("", c.gh);
    if (!a) why = "no GitHub sign-in on this computer";
    else {
      const [ow, nm] = full.split("/"), pv = await stillPrivate(a, ow, nm);
      if (!pv.ok) { why = pv.why; a = null; }
      else if (!pv.private) { say(`notes: ${full} is no longer private, so nothing was sent. Make it private again on GitHub, then sync.`); return { ok: false, lines }; }
    }
  }
  // 2. upload checks, 3. commit as this device (an object first; the branch moves only when the rest allows it)
  const pl = plan(c);
  for (const l of pl.left) say(`notes: left out — ${l.path}: ${l.why}`);
  const headOld = runGit(c, M, ["rev-parse", "--verify", "--quiet", "HEAD"]).out.trim();
  const resetIndex = () => runGit(c, M, headOld ? ["read-tree", headOld] : ["read-tree", "--empty"]);
  // the index starts from the last commit without any file times: `git add` then reads every note's content, so an
  // edit git's quick check would call unchanged (same size, the old time stamp kept or a coarse clock) is still sent
  resetIndex();
  if (pl.send.length) { const ad = runGit(c, M, ["add", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: pl.send.join("\0") + "\0" }); if (ad.code !== 0) { resetIndex(); say(`notes: git could not record the notes (${ad.why}); nothing was sent`); return { ok: false, lines }; } }
  if (pl.gone.length) runGit(c, M, ["rm", "-q", "--cached", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: pl.gone.join("\0") + "\0" });
  const tree = runGit(c, M, ["write-tree"]).out.trim();
  const device = deviceName(M), env = author(device);
  let C = headOld;
  if (!headOld || runGit(c, M, ["rev-parse", `${headOld}^{tree}`]).out.trim() !== tree) {
    C = runGit(c, M, ["commit-tree", tree, ...(headOld ? ["-p", headOld] : []), "-m", `notes: ${device} ${new Date().toISOString().slice(0, 16)}Z`], { env }).out.trim();
    if (!C) { resetIndex(); say("notes: git could not record the notes; nothing was sent"); return { ok: false, lines }; }
  }
  const local = () => { if (C !== headOld) runGit(c, M, ["update-ref", "HEAD", C, ...(headOld ? [headOld] : [])]); say(`notes: ${C !== headOld ? "changes recorded" : "nothing new"} on this computer only — not sent (${why})`); return { ok: true, lines }; };
  if (why) return local();
  // 4. fetch
  const tk = a!.token, ls = await runGitNet(c, M, ["ls-remote", "--heads", "origin", branch], { token: tk });
  if (ls.code !== 0) { why = `GitHub could not be reached: ${ls.why}`; return local(); }
  let R = "";
  if (ls.out.trim()) {
    const fe = await runGitNet(c, M, ["fetch", "-q", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { token: tk });
    if (fe.code !== 0) { why = `the notes on GitHub could not be downloaded (${fe.why})`; return local(); }
    R = runGit(c, M, ["rev-parse", `refs/remotes/origin/${branch}`]).out.trim();
  }
  // 5. merge, decided before anything here changes
  const anc = (x: string, y: string) => runGit(c, M, ["merge-base", "--is-ancestor", x, y]).code === 0;
  let Mg = C, received = false;
  if (R && C && R !== C && !anc(R, C)) {
    if (anc(C, R)) { Mg = R; received = true; }
    else {
      const mt = runGit(c, M, ["merge-tree", "--write-tree", "--name-only", "--messages", C, R]);
      if (mt.code !== 0) {
        resetIndex();
        const files = mt.out.split(/\r?\n\r?\n/)[0].split(/\r?\n/).slice(1).filter(Boolean);
        say(`notes: the same note was changed here and on another device (${files.join(", ") || "see git"}); nothing was changed here and nothing was sent. Keep one version of it, then sync again.`);
        return { ok: false, lines };
      }
      Mg = runGit(c, M, ["commit-tree", mt.out.split(/\r?\n/)[0].trim(), "-p", C, "-p", R, "-m", `notes: ${device} merge`], { env }).out.trim();
      received = true;
    }
  } else if (R && !C) { Mg = R; received = true; }
  // 6. record here: the branch takes C, then the received notes are written — git refuses to overwrite a file that
  //    changed since it was read (another program writing a note just now): the sync stops, nothing is sent
  if (C && C !== headOld) runGit(c, M, ["update-ref", "HEAD", C, ...(headOld ? [headOld] : [])]);
  if (Mg !== C) {
    const before = testSwitch("APAD_TEST_NOTES_BEFORE_APPLY"); if (before) { const [f, t] = before.split("\t"); writeFileSync(join(M, f), t); }
    const rt = runGit(c, M, C ? ["read-tree", "-m", "-u", C, Mg] : ["read-tree", "-m", "-u", Mg]);
    if (rt.code !== 0) { say(`notes: a note changed while syncing (or a file here is in the way of one from the other device), so nothing was overwritten and nothing was sent. Your changes are recorded here; sync again. (${rt.why})`); return { ok: false, lines }; }
    runGit(c, M, ["update-ref", "HEAD", Mg]);
  }
  // 7. push
  if (Mg && Mg !== R) {
    const pu = await runGitNet(c, M, ["push", "-q", "origin", `${Mg}:refs/heads/${branch}`], { token: tk });
    if (pu.code !== 0) { say(`notes: the notes could not be sent (${pu.why}); they are recorded here — sync again`); return { ok: false, lines }; }
    runGit(c, M, ["update-ref", `refs/remotes/origin/${branch}`, Mg]);
  }
  const sent = Mg !== R && !!Mg, n = pl.send.length;
  say(`notes: in sync with ${full} — ${sent ? "sent" : "nothing to send"}${received ? ", received the other device's notes" : ""} (${n} file(s) kept in sync, ${pl.left.length} left out)`);
  return { ok: true, lines };
}

export { NOTES_REPO };
