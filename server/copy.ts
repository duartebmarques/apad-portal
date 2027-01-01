// "Share APAD without my data" (SPEC D60, D77): a new APAD folder built from this one's program list, never by
// copying the folder as it is: exactly `programFiles(install)` + a generated program-manifest.json + both systems'
// runtimes (D77: every APAD folder starts on Linux and Windows, offline too). Never a personal file, never the
// playbook from the portal (only the developer option --playbook does, for sticktest). Copying APAD for yourself is a
// plain copy of the whole folder (no menu).
// The program part of the copy must pass `leak-check --tree` before success is reported (else the copy is removed).
// Same code on Linux and Windows; sticktest builds its copy with it.
//   bun server/copy.ts <target> [--bun] [--playbook] [--check]   one JSON line
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { newestVersion, numbered } from "./report-schema";
import { APAD_DIR, CONFIG_NAME, MANIFEST_NAME, MARKER, PERSONAL_NAME, programFiles, programList, where } from "./layout";
import { fsTypeOf, NO_PERMISSIONS_FS, run, syncedFolder, WIN } from "./os";
import { limit, testSwitch } from "./testswitch";
import { inside, key, real } from "./paths";
import { parseRepoLink } from "./integrate"; // a plain import: require() of it fails where the importing graph is async (Make a copy)

export interface CopyOpts { bun?: boolean; playbook?: boolean }
export interface CopyResult { ok: boolean; error?: string; warnings: string[]; files?: number; target?: string }

export const FAT_WARNING = "This drive cannot keep files private: anyone who plugs it in can read what this copy carries.";
export const SYNCED_WARNING = "This folder is synchronised to a cloud service; the copy would be uploaded there.";

const nearestExisting = (p: string) => { let c = resolve(p); while (!existsSync(c) && dirname(c) !== c) c = dirname(c); return c; };

/** Refusal (a plain sentence) or null; plus the warnings for the target. */
export function checkTarget(target: string, dir = APAD_DIR): { error: string | null; warnings: string[] } {
  const warnings: string[] = [];
  if (!target || !isAbsolute(target)) return { error: "Choose a full folder path for the copy.", warnings };
  const t = real(nearestExisting(target)) ?? resolve(target), full = join(t, resolve(target).slice(nearestExisting(target).length));
  const root = real(dir) ?? dir;
  if (key(full) === key(root) || inside(full, root)) return { error: "The copy cannot be inside this APAD folder. Choose a folder elsewhere.", warnings };
  if (inside(root, full)) return { error: "The copy cannot be a folder that contains this APAD folder. Choose an empty folder elsewhere.", warnings };
  if (existsSync(target) && (!statSync(target).isDirectory() || readdirSync(target).length)) return { error: "That folder is not empty. Choose a new or empty folder for the copy.", warnings };
  const fs = fsTypeOf(nearestExisting(target));
  if (fs && NO_PERMISSIONS_FS.has(fs)) warnings.push(FAT_WARNING);
  if (syncedFolder(target)) warnings.push(SYNCED_WARNING);
  return { error: null, warnings };
}

function copyFile(src: string, dst: string) {
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  if (!WIN) { try { chmodSync(dst, statSync(src).mode & 0o777); } catch {} }
}
function copyTree(src: string, dst: string, skip: (name: string) => boolean = () => false): number {
  let n = 0, st; try { st = lstatSync(src); } catch { return 0; }
  if (st.isSymbolicLink()) return 0; // never follow a link out of the folder
  if (!st.isDirectory()) { copyFile(src, dst); return 1; }
  mkdirSync(dst, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(src)) if (!skip(name)) n += copyTree(join(src, name), join(dst, name), skip);
  return n;
}
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");

/** The manifest of a copy: version (a development folder: its release's number at exactly that commit, else commit date + short hash), commit, its time, the GitHub repository
 *  its releases come from (D68: `owner/name` of the program's own origin; carried from the source's manifest when
 *  the source is no checkout), every program file. */
/** "owner/name" of a git checkout's origin on GitHub, else "". */
export function repoOf(dir: string): string {
  if (!existsSync(join(dir, ".git")) || !Bun.which("git")) return "";
  const o = Bun.spawnSync(["git", "-C", dir, "remote", "get-url", "origin"], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any).stdout.toString().trim();
  const l = o ? parseRepoLink(o) : null;
  return l && "owner" in l ? `${l.owner}/${l.repo}` : "";
}
export function manifest(dir: string, target: string, files: string[]) {
  let commit = "", version = "unknown", committed = "", repo = "";
  try { const m = JSON.parse(readFileSync(join(dir, MANIFEST_NAME), "utf8")); commit = m.commit ?? ""; version = m.version ?? version; committed = m.committed ?? ""; repo = m.repo ?? ""; } catch {}
  if (existsSync(join(dir, ".git")) && Bun.which("git")) {
    const r = Bun.spawnSync(["git", "-C", dir, "log", "-1", "--format=%H %cs %cI"], { stdout: "pipe", stderr: "ignore", windowsHide: true } as any);
    const [h, d, ci] = r.stdout.toString().trim().split(" "); if (h) { commit = h; version = `${d} ${h.slice(0, 7)}`; committed = ci ?? "";
      const g = (...a: string[]) => { const x = Bun.spawnSync(["git", "-C", dir, ...a], { stdout: "pipe", stderr: "ignore", windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } } as any); return x.exitCode === 0 ? x.stdout.toString().trim() : null; };
      const tag = newestVersion((g("tag", "--points-at", "HEAD", "--list", "v*") ?? "").split(/\r?\n/)); // D136: exactly a release's commit carries its number
      if (tag && numbered(tag) && g("status", "--porcelain", "--untracked-files=no", "--ignore-submodules=all") === "") version = tag; }
    repo = repoOf(dir);
  }
  const out: Record<string, { sha256: string; size: number; exec: boolean }> = {};
  for (const f of files) { const p = join(target, ...f.split("/")); out[f] = { sha256: sha(p), size: statSync(p).size, exec: !WIN && (statSync(p).mode & 0o111) !== 0 }; }
  return { version, commit, committed, repo, files: out };
}

/** Build the copy. Never touches this folder; on any failure the half-made copy is removed. */
export function makeCopy(target: string, o: CopyOpts = {}, dir = APAD_DIR): CopyResult {
  const c = checkTarget(target, dir);
  if (c.error) return { ok: false, error: c.error, warnings: c.warnings };
  const made = !existsSync(target);
  const fail = (error: string): CopyResult => { try { if (made) rmSync(target, { recursive: true, force: true }); else for (const n of readdirSync(target)) rmSync(join(target, n), { recursive: true, force: true }); } catch {} return { ok: false, error, warnings: c.warnings }; };
  try {
    mkdirSync(target, { recursive: true });
    const files = programFiles(dir, "install");
    for (const f of files) copyFile(join(dir, ...f.split("/")), join(target, ...f.split("/")));
    writeFileSync(join(target, MANIFEST_NAME), JSON.stringify(manifest(dir, target, files), null, 1) + "\n");
    for (const hold = testSwitch("APAD_TEST_COPY_HOLD"); hold && existsSync(hold);) Bun.sleepSync(50); // tests: a slow drive
    // the program part (exactly the manifest) must be clean before anything else is added and the copy counts as made
    const lc = Bun.spawnSync([process.execPath, join(dir, "tools", "leak-check.ts"), "--tree", target], { stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
    if (lc.exitCode !== 0) return fail(`The copy was not made: the leak check found something that must not travel (${lc.stdout.toString().trim().split("\n").filter((l) => /RULE|P\d|R\d/.test(l)).slice(0, 3).join("; ") || "see Check APAD"}).`);
    let n = files.length;
    if (o.bun) { // D77: both systems' runtimes as this folder has them (this system's from the running Bun when missing)
      const R = require("./runtimes") as typeof import("./runtimes"), rt = join(dir, "runtime");
      for (const sys of [R.THIS, R.OTHER]) {
        const b = R.fileOf(sys), src = existsSync(join(rt, b)) ? join(rt, b) : sys === R.THIS ? process.execPath : null;
        if (!src) { c.warnings.push(`The runtime for ${R.SYS_NAME(sys)} is not in this APAD folder yet; the copy gets it by itself the first time it starts there with internet.`); continue; }
        copyFile(src, join(target, "runtime", b)); if (!WIN) chmodSync(join(target, "runtime", b), 0o755); n++;
      }
      const v = Object.fromEntries(Object.entries(R.versions(dir)).filter(([k]) => k === "bun" || k === "bun.exe")); if (!existsSync(join(rt, R.fileOf(R.THIS)))) v[R.fileOf(R.THIS)] = Bun.version;
      writeFileSync(join(target, "runtime", "versions.json"), JSON.stringify(v, null, 1) + "\n");
    }
    if (o.playbook) for (const e of programList(dir).filter((x) => x.tag === "exc")) n += copyTree(join(dir, e.path), join(target, e.path), (x) => x === ".git");
    return { ok: true, warnings: c.warnings, files: n, target };
  } catch (e) { return fail(`The copy could not be made (${(e as Error).message.split("\n")[0]}).`); }
}

/** makeCopy as a program of its own: it copies and reads some hundred MB, and the server that asks for it goes on
 *  serving its sessions meanwhile. */
export async function copyApart(target: string): Promise<CopyResult> {
  const r = await run([process.execPath, join(APAD_DIR, "server", "copy.ts"), target, "--bun"], { cwd: APAD_DIR, env: process.env, timeout: limit(60 * 60_000) });
  try { return JSON.parse(r.out.trim().split("\n").pop()!); }
  catch { return { ok: false, error: `The copy could not be made (${r.killed ? "it did not finish within an hour" : r.err.trim().split("\n").pop()?.slice(0, 200) || `its program ended with code ${r.code}`}).`, warnings: [] }; }
}

if (import.meta.main) {
  const a = process.argv.slice(2), t = a.find((x) => !x.startsWith("--"));
  if (!t) { console.log("usage: bun server/copy.ts <target> [--bun] [--playbook] [--check]"); process.exit(2); }
  const target = resolve(t);
  if (a.some((x) => ["--with-personal", "--sessions", "--no-playbook"].includes(x))) { console.log(JSON.stringify({ ok: false, error: "A copy never carries your settings, sign-in or sessions (D77). To move APAD with them, copy the whole folder.", warnings: [] })); process.exit(2); }
  if (a.includes("--check")) { const c = checkTarget(target); console.log(JSON.stringify(c)); process.exit(c.error ? 1 : 0); }
  const r = makeCopy(target, { bun: a.includes("--bun"), playbook: a.includes("--playbook") });
  console.log(JSON.stringify(r)); process.exit(r.ok ? 0 : 1);
}
