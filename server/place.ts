// D139 (g): where the record of a project's stages lies: in the main checkout's git folder, as the playbook's bin/record writes
// it, and as copies in the main checkout's private notes, `agent/private/work/record/<writer>/`, one folder for each device and
// copy of the project. The copies are how the record reaches the user's other devices: a sync of the notes (server/notes.ts) lays
// this one's there first, the Work page (server/work.ts) reads all of them. Each folder has one writer, so no copy is ever changed
// on two devices. Nothing is written or read through a link. Reads files only, starts no git.
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { deviceId } from "./notes-devices";
import { readSmallFile, replaceFile } from "./os";
import { key, nameProblem, real, samePath } from "./paths";
import { cut, RECORD_MAX, titleOf } from "./workrecord";

/** The git folder of a checkout: `.git` itself, or where a worktree's or submodule's `.git` file leads; null = none. */
export function findGitDir(p: string): string | null {
  const g = join(p, ".git");
  try {
    const st = statSync(g);
    if (st.isDirectory()) return g;
    const m = readFileSync(g, "utf8").match(/^gitdir:\s*(.+)$/m); // worktree / submodule
    return m ? resolve(dirname(g), m[1].trim()) : null;
  } catch { return null; }
}
/** The git folder a worktree shares with its repository (`gitDir` itself elsewhere): its settings and branches are there. */
export const commonDir = (gitDir: string) => (basename(dirname(gitDir)) === "worktrees" ? dirname(dirname(gitDir)) : gitDir);

/** The checkout whose private notes count for `dir`, and the git folder all its worktrees share, both as real paths. Of a
 *  worktree that is the checkout its repository lies in; one of a bare repository, and a submodule, count for themselves. */
export function placeOf(dir: string): { main: string; common: string } | null {
  const git = findGitDir(dir), common = git && real(commonDir(git)); if (!common) return null;
  const main = real(basename(common) === ".git" ? dirname(common) : dir); return main ? { main, common } : null;
}

const FILE = /^t-(.+)\.jsonl$/, SIGN = 5 * 60e3, KEEP = 14 * 24 * 3600e3, FIRST_CALL = 5 * 60e3, OPEN_MAX = 200;
const RECORD = ["agent", "private", "work", "record"];
/** A file of the notes that is a copy of a record, not a note somebody wrote; its first group: whose. */
export const COPY = /^work\/record\/([0-9a-f]{12})\//i; // a folder `Work` that was there first takes the copies on Windows
/** A folder itself, no link or junction on the way. */
export const itself = (p: string) => { try { if (!lstatSync(p).isDirectory()) return false; } catch { return false; } const r = real(p); return !!r && samePath(r, p); };
/** The text of a file itself, no link; Windows opens what a link leads to. */
const own = (p: string, max: number) => { try { const st = lstatSync(p); if (!st.isFile()) return null; const r = readSmallFile(p, max, st); return "bytes" in r ? r : null; } catch { return null; } };
const filesOf = (dir: string) => { try { return readdirSync(dir); } catch { return []; } };
/** Does this very checkout (no worktree of another) have a record? */
export function hasRecord(dir: string): boolean {
  const at = placeOf(dir), here = real(dir); return !!at && !!here && samePath(at.main, here) && itself(join(at.common, "pipeline")) && filesOf(join(at.common, "pipeline")).some((n) => FILE.test(n));
}

/** Whose copies in the notes are this checkout's own: the device, the checkout's place, and a number made once beside the record and one
 *  in the notes folder's `.git`. So a second clone, a moved one, and a git folder of either made anew in the same place each write a
 *  folder of their own, and no earlier copy is written over. "" = none yet. */
export function writerOf(at: { main: string; common: string }, make = false): string {
  const seeds: string[] = [];
  for (const f of [join(at.common, "pipeline", "apad-record"), join(at.main, "agent", "private", ".git", "apad-record")]) {
    let seed = own(f, 100)?.text.trim() ?? ""; if (!/^[0-9a-f]{12}$/.test(seed)) { if (!make) return ""; rmSync(f, { force: true }); writeFileSync(f, `${(seed = randomBytes(6).toString("hex"))}\n`, { flag: "wx" }); } seeds.push(seed);
  }
  return createHash("sha256").update(`apad-record:${deviceId()}:${key(at.main)}:${seeds.join(":")}`).digest("hex").slice(0, 12);
}
/** The runs that have not ended, with their last sign to 5 minutes: another device cannot see this one's sessions. */
function openRuns(live: string, tasks: Set<string>, now: number): Record<string, string> {
  if (!itself(live)) return {}; const out: [string, number][] = [];
  for (const run of filesOf(live)) {
    if (!/^[0-9a-f]{12}$/.test(run)) continue; const at = join(live, run); let t: number; try { t = lstatSync(at).mtimeMs; } catch { continue; } if (now - t > KEEP) continue;
    const r = own(at, 16 * 1024); let j: any = null; if (r) try { j = JSON.parse(r.text); } catch {}
    if (typeof j?.task !== "string" || !tasks.has(j.task) || j.left) continue; // `left`: it has ended, and its end is still to be written
    if (typeof j.agent !== "string" && !j.pid && now - t > FIRST_CALL) continue; // never made a call: perhaps it was refused
    out.push([run, Math.round(t / SIGN) * SIGN]);
  }
  return Object.fromEntries(out.sort((a, b) => b[1] - a[1]).slice(0, OPEN_MAX).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([run, t]) => [run, new Date(t).toISOString()]));
}
// written in the notes' own `.git` first: a write that is cut off leaves nothing among the notes
/** Lay copies of the project's record into its notes folder, each up to its last whole line, with the task's title behind it, and only when it differs.
 *  `holds`: does this text look as if it held a key? Such a line goes without its words. A file that another program holds open
 *  waits for the next time. Runs without a task stay here. Called with the notes folder's lock held. */
export function layRecord(project: string, holds: (line: string) => boolean, now = Date.now()): void {
  if (!hasRecord(project)) return; const at = placeOf(project)!, { main, common } = at, from = join(common, "pipeline"), low = new Set<string>();
  const names = filesOf(from).filter((n) => FILE.test(n) && !nameProblem(n)).sort().filter((n) => !low.has(n.toLowerCase()) && !!low.add(n.toLowerCase())); if (!names.length) return; // names every system can hold
  const mount = join(main, "agent", "private"); if (!itself(mount) || !itself(join(mount, ".git"))) return;
  let id: string, to = mount; try { id = writerOf(at, true); } catch { return; } // the notes themselves still sync
  for (const d of ["work", "record", id]) { to = join(to, d); try { mkdirSync(to); } catch {} if (!itself(to)) return; }
  const tmp = join(mount, ".git", "apad-record.tmp"), put = (n: string, bytes: Uint8Array) => { try { writeFileSync(tmp, bytes); replaceFile(tmp, join(to, n)); } catch { try { rmSync(tmp, { force: true }); } catch {} } };
  const there = (n: string) => { const r = own(join(to, n), 2 * RECORD_MAX); return r && Buffer.from(r.bytes); };
  const open = openRuns(join(from, "live"), new Set(names.map((n) => FILE.exec(n)![1])), now); // before the record: a run that ends meanwhile then has its end there
  for (const n of names) {
    const r = own(join(from, n), RECORD_MAX); if (!r) continue;
    const whole = Buffer.from(r.bytes.subarray(0, r.bytes.lastIndexOf(10) + 1)), was = there(n); if (!whole.length) continue;
    const title = titleLine(main, FILE.exec(n)![1], whole, was, holds, now); if (was?.equals(Buffer.concat([whole, title]))) continue;
    const fit = Buffer.concat([Buffer.from(whole.toString("latin1").split("\n").map((l) => (l && holds(Buffer.from(l, "latin1").toString("utf8")) ? bare(l, holds) : l)).filter((l, i, all) => l || i === all.length - 1).join("\n"), "latin1"), title]);
    if (!was?.equals(fit)) put(n, fit);
  }
  const said = Buffer.from(`${JSON.stringify({ v: 1, device: deviceId(), runs: open })}\n`); if (!there("open.json")?.equals(said)) put("open.json", said);
}
const TASK_MAX = 256 * 1024, lines = (b: Buffer) => b.toString("utf8").split("\n").filter(Boolean).reverse();
const saysTitle = (l = ""): { t: string; title: string } | null => { if (l.includes('"title"')) try { const e = JSON.parse(l); if (e.e === "title" && typeof e.title === "string") return e; } catch {} return null; };
/** The line behind a copy that says the task's title as this device's Work page shows it, where the record itself does not say it: that of the
 *  task file; once that file is gone, the one said last. Its time is when it was said first, so that no sync writes it anew.
 *  Looked through for keys whole, before it is cut. Empty = there is none, or it stays here. */
function titleLine(main: string, task: string, whole: Buffer, was: Buffer | null, holds: (l: string) => boolean, now: number): Buffer {
  const none = Buffer.alloc(0), dir = join(main, "agent", "tasks"), before = saysTitle(was ? lines(was)[0] : ""), file = itself(dir) ? own(join(dir, `${task}.md`), TASK_MAX) : null;
  const full = !file ? before?.title ?? "" : file.text.includes("\0") ? "" : titleOf(file.text), title = cut(full); if (!title || holds(full)) return none;
  let noted: string | undefined; for (const l of lines(whole)) if ((noted = saysTitle(l)?.title) !== undefined) break; if (noted === title) return none;
  const t = before?.title === title && Date.parse(before.t) <= now ? before.t : `${new Date(now).toISOString().slice(0, 19)}Z`, line = JSON.stringify({ v: 1, t, e: "title", task, title }), out = Buffer.from(`${line}\n`);
  return holds(line) || whole.length + out.length > RECORD_MAX ? none : out;
}
/** A line without what somebody wrote in it; "" = nothing of it can go. */
function bare(line: string, holds: (l: string) => boolean): string {
  try { const { why, title, ...e } = JSON.parse(line), l = JSON.stringify(e); return e.e === "title" || holds(l) ? "" : l; } catch { return ""; }
}

/** The copies of other devices, and of other clones on this one, in the notes of `dir`'s main checkout; the newest first. Nothing there, as in a project without private notes: none. */
export function copiesOf(dir: string): { id: string; at: string }[] {
  const place = placeOf(dir); if (!place) return []; const at = join(place.main, ...RECORD); if (!itself(at)) return [];
  const mine = writerOf(place), time = (p: string) => { try { return lstatSync(p).mtimeMs; } catch { return 0; } };
  return filesOf(at).filter((n) => /^[0-9a-f]{12}$/.test(n) && n !== mine && itself(join(at, n))).map((id) => ({ id, at: join(at, id), t: time(join(at, id)) })).sort((a, b) => b.t - a.t || (a.id < b.id ? -1 : 1)).map(({ id, at }) => ({ id, at }));
}
/** What a copy's open.json says: whose it is, and the last sign of each run that had not ended. */
export function parseOpen(text: string): { device: string; runs: Map<string, number> } {
  let j: any = null; try { j = JSON.parse(text); } catch {}
  const runs = Object.entries(j?.runs && typeof j.runs === "object" ? j.runs : {}).slice(0, OPEN_MAX).flatMap(([run, t]) => { const at = typeof t === "string" ? Date.parse(t) : NaN; return /^[0-9a-f]{12}$/.test(run) && Number.isFinite(at) ? [[run, at] as const] : []; });
  return { device: typeof j?.device === "string" && /^[0-9a-f]{12}$/.test(j.device) ? j.device : "", runs: new Map(runs) };
}
