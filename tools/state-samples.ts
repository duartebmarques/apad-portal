// The playbook's tests/state-samples.json (its copy in the fixture): where the state files of a project lie, as cases that the playbook's
// bin/state-folder and APAD's `lookUp` (server/place.ts) both have to answer alike. Its `about` says what each step means.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { testGit } from "./suite";

type Step = string | { git: string[] } | { write: string; text: string } | { folder: string } | { remove: string } | { move: string; to: string } | { link: string; to: string };
export interface Sample { name: string; needs?: string; make: Step[]; answers: { from: string; state: "private" | "project" | "absent" | "error"; folder?: string }[] }
export const STATE: { marker: string; pointer: string; parts: Record<string, Step[]>; samples: Sample[] } = JSON.parse(readFileSync(resolve(import.meta.dir, "..", "server", "fixtures", "playbook", "tests", "state-samples.json"), "utf8"));

/** Make a sample in a new folder of `base`; null = this system does not allow what it `needs`. `change`: another text for a file, null = leave it out. */
export function makeSample(base: string, s: Sample, change: (path: string, text: string) => string | null = (_, t) => t): string | null {
  const root = mkdtempSync(join(base, "state-")), at = (p: string) => join(root, ...p.split("/")), named = (t: string) => t.replaceAll("<root>", root.replace(/\\/g, "/"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: join(base, "none"), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  for (const step of s.make.flatMap((x) => (typeof x === "string" ? STATE.parts[x] : [x])) as Exclude<Step, string>[]) {
    if ("git" in step) { const r = testGit(step.git.map(named), { cwd: root, env }); if (r.code !== 0) throw new Error(`${s.name}: git ${step.git.join(" ")}: ${r.err}`); }
    else if ("write" in step) { const t = change(step.write, named(step.text)); if (t !== null) { mkdirSync(dirname(at(step.write)), { recursive: true }); writeFileSync(at(step.write), t); } }
    else if ("folder" in step) mkdirSync(at(step.folder), { recursive: true });
    else if ("remove" in step) rmSync(at(step.remove), { recursive: true });
    else if ("move" in step) { try { renameSync(at(step.move), at(step.to)); } catch { cpSync(at(step.move), at(step.to), { recursive: true }); rmSync(at(step.move), { recursive: true }); } }
    else if ("link" in step) { try { symlinkSync(at(step.to), at(step.link), s.needs === "file links" ? "file" : "junction"); } catch (e) { if (s.needs) return null; throw e; } }
    else throw new Error(`${s.name}: a step this test does not know: ${JSON.stringify(step)}`);
  }
  return root;
}
