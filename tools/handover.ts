// Create my daily APAD — the handover (SPEC D60). Imports node:* only: a copy of this file runs from the NEW
// folder's PERSONAL/update/, never from the development folder it empties.
//   bun <daily>/PERSONAL/update/handover.ts <daily APAD folder>
// Reads <daily>/PERSONAL/update/handover.json {from, wanted: {autostart, menu}, pid, done[]}; waits until the
// development folder's server (pid) is gone; moves the owner's files from <from>/PERSONAL into <daily>/PERSONAL —
// APAD.config.md, state/, claude/, backups/ — one item at a time, journaled in done[] (same drive: one rename; another
// drive: copy, verify every file's sha256, then delete the source last); sets state/install.json's path to the daily
// folder (else its install check would take the state for a copied one); starts the daily APAD, which turns the
// wanted machine integration back on and opens the browser. Interrupted → the daily APAD's next start finishes it.
// Test hooks: APAD_TEST_HANDOVER_CRASH=<item> exits after moving that item; APAD_TEST_HANDOVER_XDEV=1 copies instead
// of renaming (the other-drive path).
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";

export const ITEMS = ["APAD.config.md", "state", "claude", "backups"];
export interface Handover { from: string; wanted: { autostart: boolean; menu: boolean }; pid: number; done: string[]; finished?: boolean }
const file = (daily: string) => join(daily, "PERSONAL", "update", "handover.json");
export function readHandover(daily: string): Handover | null { try { return JSON.parse(readFileSync(file(daily), "utf8")); } catch { return null; } }
function save(daily: string, h: Handover) { const f = file(daily), t = `${f}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(h, null, 1) + "\n", { mode: 0o600 }); renameSync(t, f); }
const alive = (pid: number) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return (e as any)?.code === "EPERM"; } };
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");

function copyVerified(src: string, dst: string) {
  const st = lstatSync(src);
  if (st.isSymbolicLink()) return;
  if (st.isDirectory()) { mkdirSync(dst, { recursive: true, mode: 0o700 }); for (const n of readdirSync(src)) copyVerified(join(src, n), join(dst, n)); return; }
  mkdirSync(dirname(dst), { recursive: true, mode: 0o700 }); copyFileSync(src, dst);
  if (sha(src) !== sha(dst)) throw new Error(`copy of ${src} does not match`);
}
/** One item: rename when possible (same drive), else copy + verify, then remove the source. Never overwrites. */
function moveItem(src: string, dst: string) {
  if (existsSync(dst)) throw new Error(`${dst} exists already`);
  if (!process.env.APAD_TEST_HANDOVER_XDEV) {
    for (let t = Date.now(); ;) {
      try { renameSync(src, dst); return; }
      catch (e) { const c = (e as any)?.code; if (c === "EXDEV") break; if (!["EPERM", "EBUSY", "EACCES"].includes(c) || Date.now() - t > 10000) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200); }
    }
  }
  const tmp = `${dst}.handover-tmp`; rmSync(tmp, { recursive: true, force: true });
  copyVerified(src, tmp); renameSync(tmp, dst); rmSync(src, { recursive: true, force: true }); // the source goes last
}

/** Move what is left; returns true when everything is in the daily folder. Safe to run again. */
export async function runHandover(daily: string, waitMs = 60000): Promise<boolean> {
  const h = readHandover(daily); if (!h || h.finished) return !!h;
  for (const t = Date.now(); alive(h.pid) && Date.now() - t < waitMs;) await Bun.sleep(200);
  if (alive(h.pid)) return false; // the development server still runs: nothing moves while it can write
  const from = join(h.from, "PERSONAL"), to = join(daily, "PERSONAL");
  for (const it of ITEMS) {
    if (h.done.includes(it)) continue;
    if (existsSync(join(from, it))) moveItem(join(from, it), join(to, it));
    h.done.push(it); save(daily, h);
    if (process.env.APAD_TEST_HANDOVER_CRASH === it) process.exit(97);
  }
  // the state now belongs to this folder: its install check must not archive it as a copy's
  const inst = join(to, "state", "install.json");
  try { const j = JSON.parse(readFileSync(inst, "utf8")); j.path = resolve(daily); writeFileSync(inst, JSON.stringify(j) + "\n", { mode: 0o600 }); } catch {}
  h.finished = true; save(daily, h);
  return true;
}

if (import.meta.main) {
  const daily = resolve(process.argv[2] ?? join(import.meta.dir, "..", ".."));
  const ok = await runHandover(daily);
  if (ok) { // the daily APAD starts (double-click path: opens the browser), then takes the wanted integration back
    const h = readHandover(daily)!, bun = process.execPath, cli = join(daily, "server", "cli.ts");
    const run = (a: string[]) => new Promise<void>((res) => { const c = spawn(bun, a, { cwd: daily, stdio: "ignore", windowsHide: true, detached: false }); c.on("exit", () => res()); c.on("error", () => res()); });
    await run([cli, "open"]);
    for (const f of ["autostart", "menu"] as const) if (h.wanted[f]) await run([join(daily, "server", "integration.ts"), f, "on"]);
  }
  process.exit(ok ? 0 : 1);
}
