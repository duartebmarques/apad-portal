// D139 (g): where the record of a project's stages lies: in the main checkout's git folder, as the playbook's bin/record writes
// it, and as copies in the main checkout's private notes, `agent/private/work/record/<writer>/`, one folder for each device and
// copy of the project. The copies are how the record reaches the user's other devices: a sync of the notes (server/notes.ts) lays
// this one's there first, the Work page (server/work.ts) reads all of them. Each folder has one writer, so no copy is ever changed
// on two devices. Nothing is written or read through a link. Reads files only, starts no git.
// Also where its state files lie (`lookUp`): the plan, the tasks and the list of plans, in the project or in its private notes.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { sender } from "./hide";
import { deviceId } from "./notes-devices";
import { readSmallFile, replaceFile } from "./os";
import { key, nameProblem, real, samePath } from "./paths";
import { cut, headingOf, lives, parseLive, RECORD_MAX, titleOf, type Alive } from "./workrecord";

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

// ---- the one look-up, the same as in the playbook's bin/state-folder; both are tested with its tests/state-samples.json ----
/** The first line of agent/private/work/README.md where the state lies there, and that of agent/STATUS.md once it has moved. */
export const STATE_MARK = "agent-work: 1", STATE_AWAY = "The plan and state of this project are kept in its maintainers' private notes (agent/private/work/, same file names).";
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };
/** The beginning of a file, "" when it cannot be read. */
function headText(p: string): string {
  if (!isFile(p)) return ""; let fd: number | null = null; // a pipe would hang the call
  try { fd = openSync(p, "r"); const b = Buffer.alloc(64 * 1024); return b.toString("utf8", 0, readSync(fd, b, 0, b.length, 0)).replace(/^\ufeff/, ""); } catch { return ""; } finally { if (fd !== null) closeSync(fd); }
}
/** Without the spaces at its ends; a second byte order mark is no space, though `trim` takes it for one. */
const firstLine = (p: string) => { const l = headText(p).split(/[\r\n\v\f\x1c-\x1e\x85\u2028\u2029]/, 1)[0]; return l.includes("\ufeff") ? "" : l.trim(); };
/** The top of the checkout that the real path `at` is in, `at` itself when it is in none. The notes are passed over: they belong to the project they lie in. */
function topOf(at: string): string {
  for (let d = at; ; ) {
    const g = join(d, ".git"), up = dirname(d);
    if (isFile(g) || isFile(join(g, "HEAD"))) { if (key(basename(d)) !== "private" || key(basename(up)) !== "agent") return d; at = d = dirname(up); continue; }
    if (up === d) return at; d = up;
  }
}
/** The checkout whose private notes count for the checkout `top` (a real path): of a worktree the one its repository lies in, else `top` itself.
 *  A `.git` file that came with somebody's folder may name any repository, so that one has to know the worktree; and a folder
 *  that came along does not speak for it: git keeps its worktrees in a place of their own. */
function mainCheckout(top: string): string {
  const m = /^gitdir: ([^\n]+)/.exec(headText(join(top, ".git"))); if (!m) return top; // the file of a worktree or a submodule
  const under = (d: string, p: string) => (isAbsolute(p) ? p : `${d}${sep}${p}`), own = under(top, m[1].trim()), says = (n: string) => headText(`${own}${sep}${n}`).trim(), to = says("commondir"), back = says("gitdir"); if (!to || !back) return top;
  const [mine, it, at, common] = [join(top, ".git"), under(own, back), own, under(own, to)].map(real); if (!mine || !it || !at || !common || !samePath(it, mine)) return top;
  return basename(common) === ".git" && samePath(dirname(at), join(common, "worktrees")) ? dirname(common) : top;
}
/** Where the state files of the project around `path` lie. "private": `at` is the `work` folder in the private notes of `main`, for every
 *  branch and worktree; "project": `at` is the checkout's own `agent`, there or not; "absent": they are in private notes that this computer
 *  does not have, which is told, never shown as an empty plan. null = no such folder. */
export function lookUp(path: string): { kind: "private" | "project" | "absent"; at: string; top: string; main: string } | null {
  const here = real(path); try { if (!here || !statSync(here).isDirectory()) return null; } catch { return null; }
  const top = topOf(here), main = mainCheckout(top); let at = main;
  if (["agent", "private", "work"].every((n) => itself(at = join(at, n)))) { const f = join(at, "README.md"); try { if (lstatSync(f).isFile() && firstLine(f) === STATE_MARK) return { kind: "private", at, top, main }; } catch {} }
  at = join(top, "agent"); return firstLine(join(at, "STATUS.md")) === STATE_AWAY ? { kind: "absent", at: "", top, main } : { kind: "project", at, top, main };
}
/** The top of the main checkout that `path` belongs to; null = no such folder, or in no checkout. */
export function checkoutOf(path: string): string | null {
  const here = real(path), top = here && topOf(here); return top && existsSync(join(top, ".git")) ? mainCheckout(top) : null;
}
/** The main checkout of a worktree, for its private notes; null = `dir` is none, or that repository does not know it. */
export function mainOf(dir: string): string | null {
  const here = real(dir), main = here && mainCheckout(here); return main && !samePath(main, here) ? main : null;
}
/** The folders whose private notes sync, for the listed projects. Where the state lies in the notes, a worktree has none of its own: its main
 *  checkout's count, also when only the worktree is listed. A notes folder that is in the worktree all the same still syncs too. */
export function noteHomes(listed: { path: string; name: string }[]): { path: string; name: string }[] {
  const out = new Map<string, { path: string; name: string }>(), add = (p: { path: string; name: string }) => { if (!out.has(key(p.path))) out.set(key(p.path), p); };
  for (const p of listed) {
    const main = mainOf(p.path); if (!main || lookUp(p.path)?.kind !== "private") { add(p); continue; }
    if (itself(join(p.path, "agent", "private"))) add(p); add(listed.find((x) => samePath(x.path, main)) ?? { path: main, name: basename(main) });
  }
  return [...out.values()];
}

const FILE = /^t-(.+)\.jsonl$/, SIGN = 5 * 60e3, KEEP = 14 * 24 * 3600e3, OPEN_MAX = 200;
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
/** The sessions that live on this computer, and whether that is all of them (server/work.ts `Who`); asked only where a run is open. */
export type Lives = () => { alive: Alive[]; sure: boolean };
const begins = new Map<string, number>(); // when a run began never changes
/** When a run began, as its record says; null = it does not. */
function beganAt(from: string, task: string, run: string): number | null {
  const was = begins.get(run); if (was !== undefined) return was;
  for (const l of own(join(from, `t-${task}.jsonl`), RECORD_MAX)?.text.split("\n") ?? []) if (l.includes(run)) try {
    const e = JSON.parse(l), t = Date.parse(e.t); if (e.run !== run || e.e !== "start" || !Number.isFinite(t)) continue; if (begins.size >= 1000) begins.clear(); begins.set(run, t); return t;
  } catch {}
  return null;
}
/** The runs without an end in the record, as this device's own Work page sees them (`lives`), because no other device can see its sessions: `runs`, those that go
 *  on, with their last sign to 5 minutes; `stopped`, those nobody works on any more, with their last sign. One of which nothing is known is in neither.
 *  Without `who` (the CLI's sync) each counts as going on. */
function openRuns(from: string, tasks: Set<string>, now: number, who?: Lives): { runs: Record<string, string>; stopped?: Record<string, string> } {
  const live = join(from, "live"); if (!itself(live)) return { runs: {} }; const out: { run: string; t: number; over: boolean }[] = []; let is: ReturnType<Lives> | null = null;
  for (const run of filesOf(live)) {
    if (!/^[0-9a-f]{12}$/.test(run)) continue; const at = join(live, run); let t: number; try { t = lstatSync(at).mtimeMs; } catch { continue; } if (now - t > KEEP) continue;
    const r = own(at, 16 * 1024); let j: any = null; if (r) try { j = JSON.parse(r.text); } catch {}
    if (typeof j?.task !== "string" || !tasks.has(j.task) || j.left) continue; // `left`: it has ended, and its end is still to be written
    is ??= who?.() ?? { alive: [], sure: false }; const how = lives({ at: t, ...parseLive(j) }, { sid: typeof j.sid === "string" ? j.sid : null, script: (j.role || j.stage) === "scripts", at: beganAt(from, j.task, run) ?? t }, is.alive, is.sure, now);
    if (how === "never" || (who && how === null)) continue; const over = !!who && how === "stopped"; out.push({ run, t: over ? Math.floor(t / 1000) * 1000 : Math.round(t / SIGN) * SIGN, over });
  }
  const list = out.sort((a, b) => b.t - a.t).slice(0, OPEN_MAX).sort((a, b) => (a.run < b.run ? -1 : 1)), of = (over: boolean) => Object.fromEntries(list.filter((x) => x.over === over).map((x) => [x.run, new Date(x.t).toISOString()])), stopped = of(true);
  return { runs: of(false), ...(Object.keys(stopped).length ? { stopped } : {}) };
}
/** Changes when what a sync would copy of this checkout's record does: the files' sizes and times, and the open runs. "" = no record. */
export function recordMark(project: string, now = Date.now(), who?: Lives): string {
  if (!hasRecord(project)) return ""; const from = join(placeOf(project)!.common, "pipeline"), names = filesOf(from).filter((n) => FILE.test(n)).sort();
  return `${names.map((n) => { try { const s = lstatSync(join(from, n)); return `${n}\0${s.size}\0${s.mtimeMs}`; } catch { return n; } }).join("\n")}\n${JSON.stringify(openRuns(from, new Set(names.map((n) => FILE.exec(n)![1])), now, who))}`;
}
// written in the notes' own `.git` first: a write that is cut off leaves nothing among the notes
/** Lay copies of the project's record into its notes folder, each up to its last whole line, with the task's title behind it, and only when it differs.
 *  `holds`: does this line hold what the leak guard finds? `secrets`: the saved ones. A text that the Work page would hide, and
 *  one that `holds`, never goes (server/hide.ts). A file that another program holds open waits for the next time. Runs without a
 *  task stay here, and so does the whole record of a task whose short name looks like a key. Called with the notes folder's lock held. */
export function layRecord(project: string, holds: (line: string) => boolean, now = Date.now(), secrets: string[] = [], who?: Lives): void {
  if (!hasRecord(project)) return; const at = placeOf(project)!, { main, common } = at, from = join(common, "pipeline"), low = new Set<string>();
  const names = filesOf(from).filter((n) => FILE.test(n) && !nameProblem(n)).sort().filter((n) => !low.has(n.toLowerCase()) && !!low.add(n.toLowerCase())); if (!names.length) return; // names every system can hold
  const mount = join(main, "agent", "private"); if (!itself(mount) || !itself(join(mount, ".git"))) return;
  let id: string, to = mount; try { id = writerOf(at, true); } catch { return; } // the notes themselves still sync
  for (const d of ["work", "record", id]) { to = join(to, d); try { mkdirSync(to); } catch {} if (!itself(to)) return; }
  const tmp = join(mount, ".git", "apad-record.tmp"), put = (n: string, bytes: Uint8Array) => { try { writeFileSync(tmp, bytes); replaceFile(tmp, join(to, n)); } catch { try { rmSync(tmp, { force: true }); } catch {} } };
  const there = (n: string) => { const r = own(join(to, n), 2 * RECORD_MAX); return r && Buffer.from(r.bytes); };
  const open = openRuns(from, new Set(names.map((n) => FILE.exec(n)![1])), now, who); // before the record: a run that ends meanwhile then has its end there
  const may = sender(secrets), judged = new Map<string, boolean>(), sends = (t: string) => { let v = judged.get(t); if (v === undefined) judged.set(t, (v = may.text(t))); return v; };
  for (const n of names) {
    const task = FILE.exec(n)![1]; if (!may.name(task)) continue;
    const r = own(join(from, n), RECORD_MAX); if (!r) continue;
    const whole = Buffer.from(r.bytes.subarray(0, r.bytes.lastIndexOf(10) + 1)), was = there(n); if (!whole.length) continue;
    const title = titleLine(main, task, whole, was, holds, sends, now); if (title && was?.equals(Buffer.concat([whole, title]))) continue;
    const fit = Buffer.concat([Buffer.from(whole.toString("utf8").split("\n").map((l) => l && screened(l, holds, sends, !title)).filter((l, i, all) => l || i === all.length - 1).join("\n")), title ?? Buffer.alloc(0)]);
    if (!was?.equals(fit)) put(n, fit);
  }
  const said = Buffer.from(`${JSON.stringify({ v: 1, device: deviceId(), ...open })}\n`); if (!there("open.json")?.equals(said)) put("open.json", said);
}
const TASK_MAX = 256 * 1024, lines = (b: Buffer) => b.toString("utf8").split("\n").filter(Boolean).reverse();
const saysTitle = (l = ""): { t: string; title: string } | null => { if (l.includes('"title"')) try { const e = JSON.parse(l); if (e.e === "title" && typeof e.title === "string") return e; } catch {} return null; };
/** The line behind a copy that says the task's title as this device's Work page shows it, where the record itself does not say it: that of the
 *  task file; once that file is gone, the one said last. Its time is when it was said first, so that no sync writes it anew.
 *  Judged whole, before it is cut, and as the heading the page reads. Empty = there is none to add; null = it may not be said, and
 *  then no earlier title of this record goes either: the task's short name stands. */
function titleLine(main: string, task: string, whole: Buffer, was: Buffer | null, holds: (l: string) => boolean, sends: (t: string) => boolean, now: number): Buffer | null {
  const none = Buffer.alloc(0), state = lookUp(main), dir = join(state?.kind === "private" ? state.at : join(main, "agent"), "tasks"), before = saysTitle(was ? lines(was)[0] : ""), file = itself(dir) ? own(join(dir, `${task}.md`), TASK_MAX) : null;
  const read = file && !file.text.includes("\0") ? file.text : null, full = !file ? before?.title ?? "" : read === null ? "" : titleOf(read), title = cut(full); if (!title) return none;
  if (holds(full) || !sends(full) || (read !== null && !sends(headingOf(read)))) return null;
  let noted: string | undefined; for (const l of lines(whole)) if ((noted = saysTitle(l)?.title) !== undefined) break; if (noted === title) return none;
  const t = before?.title === title && Date.parse(before.t) <= now ? before.t : `${new Date(now).toISOString().slice(0, 19)}Z`, line = JSON.stringify({ v: 1, t, e: "title", task, title }), out = Buffer.from(`${line}\n`);
  return holds(line) || whole.length + out.length > RECORD_MAX ? none : out;
}
/** The ids a line holds, by their form: a commit's would look like a key. */
const IDS: Record<string, RegExp> = { head: /^[0-9a-f]{40,64}$/, run: /^[0-9a-f]{12}$/, sid: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, t: /^[0-9TZ:-]{20}$/, from: /^[0-9TZ:-]{20}$/, to: /^[0-9TZ:-]{20}$/ };
/** A line of the record as it may go: every text in it is judged. A reason goes without its words; a line with another text that
 *  may not go stays here, as does one that cannot be read. `untitled`: no title goes. "" = nothing of it goes. */
function screened(line: string, holds: (l: string) => boolean, sends: (t: string) => boolean, untitled: boolean): string {
  let e: any; try { e = JSON.parse(line); } catch {} if (!e || typeof e !== "object" || Array.isArray(e) || (untitled && e.e === "title")) return "";
  let changed = false;
  for (const [k, v] of Object.entries(e)) {
    const all = Array.isArray(v) ? v : [v]; if (all.every((x) => typeof x === "number" || typeof x === "boolean" || x === null || (typeof x === "string" && (!x || !!IDS[k]?.test(x) || sends(x))))) continue;
    if (k !== "why") return ""; delete e.why; changed = true;
  }
  const out = changed ? JSON.stringify(e) : line; if (!holds(out)) return out;
  const { why, title, ...rest } = e, l = JSON.stringify(rest); return e.e === "title" || holds(l) ? "" : l;
}

/** The copies of other devices, and of other clones on this one, in the notes of `dir`'s main checkout; the newest first. Nothing there, as in a project without private notes: none. */
export function copiesOf(dir: string): { id: string; at: string }[] {
  const git = placeOf(dir), here = real(dir); if (!git || !here) return []; const place = { ...git, main: mainCheckout(here) }, at = join(place.main, ...RECORD); if (!itself(at)) return [];
  const mine = writerOf(place), time = (p: string) => { try { return lstatSync(p).mtimeMs; } catch { return 0; } };
  return filesOf(at).filter((n) => /^[0-9a-f]{12}$/.test(n) && n !== mine && itself(join(at, n))).map((id) => ({ id, at: join(at, id), t: time(join(at, id)) })).sort((a, b) => b.t - a.t || (a.id < b.id ? -1 : 1)).map(({ id, at }) => ({ id, at }));
}
/** What a copy's open.json says: whose it is, and the last sign of each run without an end: one that went on, and one that stopped (an earlier APAD names none). */
export function parseOpen(text: string): { device: string; runs: Map<string, number>; stopped: Map<string, number> } {
  let j: any = null; try { j = JSON.parse(text); } catch {}
  const signs = (of: any) => new Map(Object.entries(of && typeof of === "object" ? of : {}).slice(0, OPEN_MAX).flatMap(([run, t]) => { const at = typeof t === "string" ? Date.parse(t) : NaN; return /^[0-9a-f]{12}$/.test(run) && Number.isFinite(at) ? [[run, at] as const] : []; }));
  return { device: typeof j?.device === "string" && /^[0-9a-f]{12}$/.test(j.device) ? j.device : "", runs: signs(j?.runs), stopped: signs(j?.stopped) };
}
