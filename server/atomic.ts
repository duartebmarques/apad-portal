// A file is replaced in one step: written beside its place, then renamed over it, so that a reader sees the old text or the
// new one and a full disk leaves the old one. Windows refuses the rename while another program (a reader, the virus
// scanner, the search indexer) briefly holds the target open: tried again for up to ~2 s. No imports of APAD's own: the
// hook programs start with it many times a minute. The server uses both through os.ts, which also guards the program folder.
import { chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";

const WIN = process.platform === "win32"; let n = 0;
/** One short wait for a file that another program holds open. The server's recorder puts its own in place, so that it knows of it. */
export const held = { wait: (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } };
export function renameOver(tmp: string, dst: string): void {
  for (let i = 0; ; i++) {
    try { renameSync(tmp, dst); return; }
    catch (e) { const c = (e as any)?.code; if (!WIN || i >= 20 || !["EPERM", "EBUSY", "EACCES"].includes(c)) throw e; held.wait(100); }
  }
}
/** `mode`: who may read it (only the owner unless told; Windows: the folder's rights). A write that fails throws and leaves nothing behind. */
export function writeAtomic(file: string, data: string | Uint8Array, mode = 0o600): void {
  const t = `${file}.${process.pid}-${++n}.tmp`;
  try { writeFileSync(t, data, { mode }); if (!WIN) chmodSync(t, mode); renameOver(t, file); } catch (e) { try { rmSync(t, { force: true }); } catch {} throw e; }
}
