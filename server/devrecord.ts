// What a development checkout of APAD keeps about its own tests and its playbook, one definition for the selftest, the
// commit gate (tools/commit-gate.ts), the release tool, Create my daily APAD, Update from a folder and `playbook bump`.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

/** The green record (D60, D126): a file named by the exact tree a whole selftest passed on, in the common git folder:
 *  whichever checkout of the repository ran it, every checkout may commit and release that tree, and no other. */
export const greenFile = (commonGitDir: string, tree: string) => join(commonGitDir, "apad-selftest", "green", tree);
export const isGreen = (commonGitDir: string, tree: string) => /^[0-9a-f]{40,64}$/.test(tree) && existsSync(greenFile(commonGitDir, tree));

/** The copy of the playbook's own files that stands in for it where the submodule is not checked out (hosted runs). */
export const FIXTURE = "server/fixtures/playbook";
const BINS = ["new-project", "adoption-check", "stages", "update-project", "stamp-history", "lock", "route-gate", "gate"]; // adoption-check loads stages
/** Is this file of the playbook (`/` between folders) one the fixture holds a copy of? Its other files are stand-ins. */
export const inFixture = (rel: string) => rel.startsWith("templates/") || ["gate", "state"].some((s) => rel === `tests/${s}-samples.json`) || BINS.some((b) => rel === `bin/${b}`);
const filesOf = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).map((f) => f.replace(/\\/g, "/")).filter((f) => inFixture(f) && statSync(join(dir, f)).isFile());
/** The files that differ between the playbook folder and the fixture; [] = the same. */
export function fixtureDiff(playbook: string, fixture: string): string[] {
  const read = (d: string, f: string) => { try { return readFileSync(join(d, f)); } catch { return null; } };
  return [...new Set([...filesOf(playbook), ...filesOf(fixture)])].sort().filter((f) => { const a = read(playbook, f), b = read(fixture, f); return !a || !b || !a.equals(b); });
}
/** The fixture made that playbook folder's again; returns the files that changed. */
export function copyFixture(playbook: string, fixture: string): string[] {
  const diff = fixtureDiff(playbook, fixture);
  for (const f of diff) { const from = join(playbook, f), to = join(fixture, f); if (existsSync(from)) { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); } else rmSync(to); }
  return diff;
}
