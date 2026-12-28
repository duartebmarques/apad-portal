// D123 (p): a hook program of APAD's is a flow of its own program, which the server's recorder cannot see. It leaves a small
// file while it runs, `<usage dir>/<session>.hooks/<flow>-<its process number>` with the step it is at, and removes it at its
// end, however that comes. The server looks at these files (stalls.ts HookWatch): one whose program still runs after a
// minute of looks is a hook that does not end. Only names of the table and numbers; an error here changes nothing for the hook.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A hook begins, at the step `read` (the first of each of them in server/flows.ts); the answer names the next one. */
export function hookFlow(name: string, usageDir: string, id: string): { step(name: string): void } {
  const dir = join(usageDir, `${id}.hooks`), file = join(dir, `${name}-${process.pid}`), put = (s: string) => { try { writeFileSync(file, s, { mode: 0o600 }); } catch {} };
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id) || !usageDir) return { step() {} };
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch {}
  put("read"); process.on("exit", () => { try { rmSync(file, { force: true }); } catch {} });
  return { step: put };
}
