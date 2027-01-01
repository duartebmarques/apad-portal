// "Share APAD" fills in the checkout's runtime/ (the copy carries it): a test that presses it puts the folder back as it was.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Remembers runtime/ now; what it returns takes away only what came since (on Windows a file can be held for a moment). */
export function runtimeBack(apad: string): () => Promise<void> {
  const rt = join(apad, "runtime"), list = (): string[] => { try { return readdirSync(rt, { recursive: true }).map(String); } catch { return []; } };
  const had = existsSync(rt) ? new Set(list()) : null, file = join(rt, "versions.json"), versions = existsSync(file) ? readFileSync(file) : null;
  const back = () => {
    if (!had) { rmSync(rt, { recursive: true, force: true }); return; }
    for (const n of list().sort().reverse()) if (!had.has(n)) rmSync(join(rt, n), { recursive: true, force: true });
    if (versions) writeFileSync(file, versions);
  };
  return async () => { for (let i = 0; i < 10; i++) { try { back(); return; } catch { await Bun.sleep(500); } } };
}
