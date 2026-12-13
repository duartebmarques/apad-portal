// D123 G3: a hook program's crash record. The hook programs (artifacthook, cutoffhook, donehook, statusline) catch
// what they did not expect, write ONE record into the session's fault folder `<usage dir>/<id>.faults/` and exit 0 as
// before; the server collects the folder (server/faults.ts collectFaultDir) and removes it with the session. The
// record format is server/faults.ts's (parseRecord checks it where it enters). Written as `.<ms>-<pid>.json.tmp` and renamed
// to `<ms>-<pid>.json` (no file is replaced; on Windows a rename refused for a moment is tried again). Never throws.
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { framesOf } from "./fault-frames";
import { testSwitch } from "./testswitch";

/** Test switch APAD_TEST_FAULT=hook (test runs only): the hook program throws where its work starts. */
export function hookTestFault(): void { if (testSwitch("APAD_TEST_FAULT") === "hook") throw new TypeError("test fault switch: forced hook exception"); }

/** Record `e` as a hook crash of session `id`. */
export function hookFault(usageDir: string, id: string, e: unknown): void {
  try {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id) || !usageDir) return;
    const err = e as any, now = Date.now();
    const rec = { v: 1, source: "hook", kind: "hook", errorClass: err instanceof Error ? String(err.name !== "Error" ? err.name : err.constructor?.name ?? "Error").slice(0, 100) : "Unknown",
      errno: typeof err?.code === "string" ? err.code.slice(0, 40) : "", message: String(err?.message ?? err ?? "").split("\n")[0].slice(0, 500),
      frames: framesOf(String(err?.stack ?? "")).slice(0, 12).map((f) => f.slice(0, 400)), where: "", time: now };
    const dir = join(usageDir, `${id}.faults`), name = `${now}-${process.pid}.json`, tmp = join(dir, `.${name}.tmp`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
    for (let i = 0; ; i++) {
      try { renameSync(tmp, join(dir, name)); return; }
      catch (x) { if (process.platform !== "win32" || i >= 10 || !["EPERM", "EBUSY", "EACCES"].includes((x as any)?.code)) { rmSync(tmp, { force: true }); return; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); }
    }
  } catch {}
}
