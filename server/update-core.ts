// Update core, steps 1-2 and the portal's side of 3-4 (SPEC D60 update core). Delivery-independent: a
// candidate tree reaches PERSONAL/update/staging/ by "Update from a folder…" (the development folder with its green
// record, or any newer APAD folder) or by the latest GitHub release (server/release.ts, D68: unpacked into a temp
// folder, then staged from there like any folder); the swap itself is tools/swap.ts, run detached from PERSONAL/update/.
//  1 stage: byte copy of the source's program files (its manifest, or its program list) — never a rename, so no
//    mark of the web travels; then the mark is cleared anyway. Staging is never served.
//  2 verify: server/main.ts present; every hash equals the staged manifest (and the source's own manifest, when it
//    has one); leak-check --tree clean; nothing of PERSONAL/, runtime/ or the playbook inside.
//  3 apply / undo: journal, the staged (undo: current) swap.ts copied into PERSONAL/update/, spawned detached; the
//    caller stops the server as Restart does.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { APAD_DIR, kind, MANIFEST_NAME, programFiles, where } from "./layout";
import { numbered, shown, versionOrder } from "./report-schema";
import { manifest } from "./copy";
import { isGreen } from "./devrecord";
import { spawnDetached, WIN } from "./os";
import { leavesFolder, inside, key, real } from "./paths";
import { inFolder, repoGuardSync } from "./gitsafe";
import { fromError, noteFault, plainFault } from "./faults";
import type { Journal } from "../tools/swap";
import { limit, testSwitch } from "./testswitch";
import { flow } from "./recorder";
// the swapper's journal helpers, loaded on use: a server copied without tools/ still starts
const SW = () => require("../tools/swap") as typeof import("../tools/swap");
const upd = (dir: string) => join(dir, "PERSONAL", "update");
const readJournal = (dir: string) => SW().readJournal(dir), saveJournal = (dir: string, j: Journal) => SW().saveJournal(dir, j);

export const FORBIDDEN = /^(personal|runtime|agentic-pipeline-playbook|state|\.git)(\/|$)/i;
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
const readJson = (f: string) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const P = (root: string, rel: string) => join(root, ...rel.split("/"));
/** `id`: this staging's own identity (a version string can repeat: the same release staged again to repair files,
 *  two plain copies both "unknown"); the journal of the swap that applies it records it as `stagedId` */
export interface Staged { id?: string; version: string; source: string; at: string; changed: number; added: number; removed: number }

/** What the staged version is to the one this folder runs; null = cannot be told (no version or time on one side, or two
 *  versions of the same day without their times). */
export type Relation = "same" | "older" | "newer" | null;
export function relation(cur: { version?: string; commit?: string; committed?: string } | null, next: { version?: string; commit?: string; committed?: string } | null): Relation {
  const known = (v?: string) => (v && v !== "unknown" ? shown(v) : ""), a = known(cur?.version), b = known(next?.version);
  const other = numbered(a) && !!cur?.commit && !!next?.commit && cur.commit !== next.commit; // one number on two commits (a withdrawn build): the time decides
  if (a && a === b && !other) return "same";
  if (a !== b && numbered(a) && numbered(b)) return versionOrder(b, a)! < 0 ? "older" : "newer"; // D136
  const t = Date.parse(next?.committed ?? "") - Date.parse(cur?.committed ?? ""); if (t) return t < 0 ? "older" : "newer"; // NaN (a time is missing) and 0 say nothing
  const day = (v: string) => v.match(/^\d{4}-\d{2}-\d{2}(?= |$)/)?.[0] ?? "", d = day(a), e = day(b);
  return d && e && d !== e ? (e < d ? "older" : "newer") : null;
}

/** Why `src` cannot be the source of an update of `dir`, or null. A development checkout needs its green record. */
export function sourceProblem(src: string, dir = APAD_DIR): string | null {
  if (!src || !isAbsolute(src)) return "Choose the full path of a newer APAD folder.";
  if (!existsSync(src) || !statSync(src).isDirectory()) return "That folder does not exist.";
  if (!existsSync(join(src, "server", "main.ts")) || !existsSync(join(src, "PROGRAM.files"))) return "That folder is not an APAD folder (it has no APAD program in it).";
  const r = real(src) ?? src, d = real(dir) ?? dir;
  if (key(r) === key(d)) return "That is this APAD folder itself. Choose the newer APAD folder to take the program from.";
  if (inside(r, d) || inside(d, r)) return "Choose an APAD folder outside this one.";
  if (existsSync(join(src, ".git"))) {
    if (!Bun.which("git")) return "Git is not installed, so APAD cannot tell which version of that folder is tested.";
    const guard = repoGuardSync(src, undefined, undefined, "outside"); // R10-11: that folder's own git settings name no program that runs here
    const g = (...a: string[]) => { const x = Bun.spawnSync(inFolder("git", guard, src, a), { stdout: "pipe", stderr: "ignore", windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } } as any); return x.stdout.toString().trim(); };
    if (g("status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=all")) return "That development folder has changes that are not committed. Commit them and run the tests there, then try again.";
    if (!isGreen(resolve(src, g("rev-parse", "--git-common-dir")), g("rev-parse", "HEAD^{tree}"))) return "That version has not passed the tests yet. Run the tests in that development folder, then try again.";
  }
  return null;
}

/** Steps 1 + 2. On any problem the staging folder is removed again. `from`: a source that is not a folder the user
 *  chose (D68: a release unpacked into a temp folder) — shown instead of the path, not remembered for next time. */
export const STILL_FINISHING = "The last update is still being finished. Try again in a moment.";
const SWAPPING = "An update is being put in place right now.", NOT_FINISHED = "The last update did not finish. Quit APAD and start it again: the previous version is put back then, and Retry is offered.";
/** An unfinished update or undo whose swapper has ended: why (as the swapper left it), else what helps. */
const unfinished = (j: Journal, general: string) => j.error ?? (j.kind === "undo" ? `${SW().goingBack(j)} Quit APAD and start it again: it finishes that then.` : general);
/** What an unfinished update means for a stage, apply or undo now: null = nothing in the way. The swapper's identity
 *  comes from the kept answer (never a blocking query in the server); the routes bring it up to date first (waitFinished). */
function blocked(dir: string, j: Journal | null): "swapping" | "interrupted" | "finishing" | null {
  if (!j) return null;
  if (SW().MID.includes(j.state)) return SW().swapperRuns(dir, j, false) ? "swapping" : "interrupted";
  return j.state === "done" && SW().swapperRuns(dir, j, false) ? "finishing" : null;
}
/** The swapper of a finished update still runs (it deletes the leftover staging): true once it has ended, waited for
 *  at most `ms`. The routes call this before stage(), apply() and undo(), which refuse while it runs. */
export async function waitFinished(dir = APAD_DIR, ms = Number(testSwitch("APAD_TEST_STAGE_WAIT_MS")) || limit(30_000)): Promise<boolean> {
  for (const end = Date.now() + ms; ;) {
    await SW().settle(dir);
    if (blocked(dir, readJournal(dir)) !== "finishing") return true;
    if (Date.now() >= end) return false; await Bun.sleep(200);
  }
}
export async function stage(src: string, dir = APAD_DIR, o: { from?: string } = {}): Promise<{ ok: boolean; error?: string; staged?: Staged }> {
  // the refusals that need nothing written come first: a development folder gets no update folder from asking
  if (kind(dir) === "dev") return { ok: false, error: "This is the development folder: it is updated with git (Check for updates). Update from a folder… is for your daily APAD." };
  src = resolve(src);
  const bad = sourceProblem(src, dir); if (bad) return { ok: false, error: bad };
  const no = () => { const why = blocked(dir, readJournal(dir)); return why && { ok: false, error: why === "finishing" ? STILL_FINISHING : why === "swapping" ? `${SWAPPING} Wait until APAD has restarted.` : unfinished(readJournal(dir)!, INTERRUPTED) }; };
  const before = no(); if (before) return before;
  const l = await SW().takeStageLockAsync(dir);
  if ("held" in l) return { ok: false, error: STILL_FINISHING };
  if ("error" in l) { noteFault(fromError(l.error, "update")); return { ok: false, error: `APAD could not write in its own update folder (${l.error.message.split("\n")[0]}), so the new version was not copied. Nothing was changed.` }; }
  try { return no() ?? stageLocked(src, dir, o); } finally { l.release(); } // asked again: an update may have begun while the lock was waited for
}
function stageLocked(src: string, dir: string, o: { from?: string }): { ok: boolean; error?: string; staged?: Staged } {
  const U = upd(dir), S = join(U, "staging");
  const fail = (error: string) => { rmSync(S, { recursive: true, force: true }); rmSync(join(U, "staged.json"), { force: true }); return { ok: false, error }; };
  let files: string[]; try { files = programFiles(src, "install"); } catch (e) { return { ok: false, error: `That APAD folder's program list cannot be read (${(e as Error).message}).` }; }
  const odd = files.find((f) => FORBIDDEN.test(f) || f.split("/").includes("..")); if (odd) return { ok: false, error: `That folder's program list names ${odd}, which is never part of the program. Nothing was changed.` };
  if (!files.includes("server/main.ts")) return { ok: false, error: "That folder's program has no server. Nothing was changed." };
  const out = files.find((f) => leavesFolder(src, f)); // QJ-05: a program file that is a link out of the source would bring in a file from anywhere
  if (out) return { ok: false, error: `In that folder ${out} is a link to a place outside it, so it is not part of that APAD's program. Nothing was changed.` };
  const own = readJson(join(src, MANIFEST_NAME)); // a plain copy or install carries its manifest: its hashes must match
  try {
    rmSync(S, { recursive: true, force: true }); mkdirSync(S, { recursive: true, mode: 0o700 });
    for (const f of files) { const d = P(S, f); mkdirSync(dirname(d), { recursive: true }); writeFileSync(d, readFileSync(P(src, f))); clearMark(d); }
    const m = manifest(src, S, files);
    if (!existsSync(join(src, ".git")) && own?.files) {
      const off = files.find((f) => own.files[f]?.sha256 !== m.files[f].sha256);
      if (off) return fail(`That folder's files do not match its own list (${off} differs): it may be incomplete. Copy it again, then retry.`);
      if (own.version) m.version = own.version; if (own.commit) m.commit = own.commit;
      for (const f of files) if (own.files[f]?.exec === true) m.files[f].exec = true; // the staged bytes carry no mode: the list's exec bit travels (swap.ts sets it)
    }
    writeFileSync(join(S, MANIFEST_NAME), JSON.stringify(m, null, 1) + "\n");
    const v = verify(dir); if (v) { if (v.startsWith("The copied file")) noteFault(plainFault("update", v)); return fail(v); } // D123 G10: the copy just made does not match its own list
  } catch (e) { noteFault(fromError(e, "update")); return fail(`The new version could not be copied (${(e as Error).message.split("\n")[0]}). Nothing was changed.`); }
  const cur = readJson(join(dir, MANIFEST_NAME))?.files ?? null, next = readJson(join(S, MANIFEST_NAME)).files;
  let changed = 0, added = 0, removed = 0;
  for (const f of Object.keys(next)) { const p = P(dir, f); if (!existsSync(p)) added++; else if (sha(p) !== next[f].sha256) changed++; }
  if (cur) for (const f of Object.keys(cur)) if (!next[f] && existsSync(P(dir, f))) removed++;
  const st: Staged = { id: randomBytes(8).toString("hex"), version: shown(String(readJson(join(S, MANIFEST_NAME)).version)), source: o.from ?? src, at: new Date().toISOString(), changed, added, removed };
  writeFileSync(join(U, "staged.json"), JSON.stringify(st, null, 1) + "\n", { mode: 0o600 });
  if (!o.from) writeFileSync(join(U, "source.txt"), src + "\n", { mode: 0o600 }); // remembered for next time (not secret)
  return { ok: true, staged: st };
}

/** Step 2 on the staging folder; null = good. */
export function verify(dir = APAD_DIR): string | null {
  const S = join(upd(dir), "staging"), m = readJson(join(S, MANIFEST_NAME));
  if (!m?.files) return "The new version has no file list.";
  if (!existsSync(join(S, "server", "main.ts"))) return "The new version has no server.";
  for (const n of readdirSync(S)) if (FORBIDDEN.test(n)) return `The new version carries ${n}, which never belongs to the program.`;
  for (const [f, e] of Object.entries<any>(m.files)) if (!existsSync(P(S, f)) || sha(P(S, f)) !== e.sha256) return `The copied file ${f} does not match; nothing was changed. Try again.`;
  const lc = Bun.spawnSync([process.execPath, join(APAD_DIR, "tools", "leak-check.ts"), "--tree", S], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
  if (lc.exitCode !== 0) return "The new version did not pass the leak check (it carries something that must not travel), so it was not used.";
  return null;
}

/** Windows: a downloaded file's "came from the internet" mark (an alternate stream); bytes written here have none, removed anyway. */
export function clearMark(f: string) { if (WIN) try { unlinkSync(`${f}:Zone.Identifier`); } catch {} }

/** an update in mid-swap whose swapper has ended: only the next start puts the previous version back (recover) */
/** What each start does first, for a restart from the portal: this server goes, and no swapper runs. */
export const recover = (dir = APAD_DIR) => SW().recover(dir);
export const INTERRUPTED = "The last update was interrupted. Start APAD again: it puts the previous version back first.";
export function status(dir = APAD_DIR) {
  const U = upd(dir), j = readJournal(dir), staged = readJson(join(U, "staged.json")) as Staged | null;
  const cur = readJson(join(dir, MANIFEST_NAME)), version = cur?.version ? shown(cur.version) : null, why = blocked(dir, j), next = staged && readJson(join(U, "staging", MANIFEST_NAME));
  let source = ""; try { source = readFileSync(join(U, "source.txt"), "utf8").trim(); } catch {}
  return {
    version, source, staged: staged && next && !leftover(staged, j, version) ? { ...staged, version: shown(staged.version), relation: relation(cur, next) } : null,
    last: j ? { kind: j.kind, state: j.state, version: shown(j.version), fromVersion: shown(j.fromVersion), error: j.error ?? null, file: j.file ?? null, seen: !!j.seen, at: j.at, cause: j.cause ?? null, errno: j.errno ?? null, detail: j.detail ?? null, stagedId: j.stagedId ?? null } : null,
    canUndo: !!j && j.kind === "update" && j.state === "done" && existsSync(join(U, "previous")),
    // I5 (D60): busy only while a swapper runs (or is still being started); one that died leaves it to the next start
    // also while a finished update's swapper still deletes the leftover staging: nothing can be staged meanwhile
    busy: why === "swapping" || why === "finishing",
    // the same journal with no swapper: nothing can be staged until a start has put the previous version back
    interrupted: why === "interrupted" ? unfinished(j!, INTERRUPTED) : null,
    unread: !j && existsSync(join(U, "journal.json")), // there, but not readable at this moment
  };
}
/** I3 (D60): the copy a finished swap put in is never offered again (its delete after `done` may have been cut off or
 *  failed; the next stage removes it). By identity (I6: anything staged after it is a new offer, whatever its version
 *  says); a record without an id, written by an update core before ids, by its version: the one the journal says is
 *  done and this folder runs. */
function leftover(staged: Staged, j: Journal | null, running: string | null): boolean {
  if (!j || j.kind !== "update" || j.state !== "done") return false;
  return staged.id ? j.stagedId === staged.id : shown(staged.version) === shown(j.version) && shown(staged.version) === running;
}
export function markSeen(dir = APAD_DIR) { const j = readJournal(dir); if (j && !j.seen && (!SW().MID.includes(j.state) || blocked(dir, j) === "interrupted")) { j.seen = true; saveJournal(dir, j); } }

function launch(dir: string, j: Journal, swapSrc: string): void {
  const U = upd(dir); mkdirSync(U, { recursive: true, mode: 0o700 });
  saveJournal(dir, j);
  copyFileSync(swapSrc, join(U, "swap.ts"));
  spawnDetached([process.execPath, join(U, "swap.ts"), dir], join(U, "swap.log"), process.env, U);
}
const base = (argv: string[], pid: number, dir: string) => ({ pid, argv: argv.filter((a) => a !== "--daemon" && a !== "--safe"), bun: process.execPath, stateDir: where(dir).state, at: new Date().toISOString(), steps: [] });

export const OTHER_STAGED = "The version that was ready has been replaced in the meantime, so nothing was changed.";
const OLD_PAGE = "This page is older than the APAD that runs now, so nothing was changed. Reload the page, then try again.";
const refusal = (dir: string) => { const j = readJournal(dir), b = blocked(dir, j); return b && { swapping: SWAPPING, interrupted: unfinished(j!, NOT_FINISHED), finishing: STILL_FINISHING }[b]; };
/** Step 3: the staged version goes in after this server stops (the caller stops it as Restart does). `id` = the staged
 *  copy the user was shown and confirmed: another one staged meanwhile is not put in (an older core's has none). */
export function apply(argv: string[], pid: number, dir = APAD_DIR, id?: string): string | null {
  const why = refusal(dir); if (why) return why;
  const s = status(dir);
  if (!s.staged) return "There is no new version ready. Choose Update from a folder… first.";
  if (s.staged.id !== id) return id ? OTHER_STAGED : OLD_PAGE;
  const v = verify(dir); if (v) return v;
  const updateFlow = flow("update"); updateFlow.step("swap"); try { launch(dir, { ...base(argv, pid, dir), state: "swapping", kind: "update", version: s.staged.version, fromVersion: s.version ?? "unknown", stagedId: s.staged.id }, join(upd(dir), "staging", "tools", "swap.ts")); } finally { updateFlow.end(); }
  return null;
}
/** Undo last update: the previous files go back after this server stops. `id` = the update the user was asked about (its journal's time). */
export function undo(argv: string[], pid: number, dir = APAD_DIR, id?: string): string | null {
  const why = refusal(dir); if (why) return why;
  const j = readJournal(dir);
  if (!j || !status(dir).canUndo) return "There is no version to go back to.";
  if (j.at !== id) return id ? "Another update went in since this page asked, so nothing was changed. Choose Go back again to see which version comes back." : OLD_PAGE;
  launch(dir, { ...base(argv, pid, dir), state: "undoing", kind: "undo", steps: j.steps, version: shown(j.fromVersion), fromVersion: shown(j.version) }, join(dir, "tools", "swap.ts"));
  return null;
}
