// The arguments of every git a test's own process and the programs it starts run, from git's own trace (GIT_TRACE2_EVENT),
// with no program put in git's place: git writes one file per process into a folder, also for the git programs git starts
// itself (`git-remote-https`, `receive-pack`). Used by the checks that no token reaches a command line (D101:
// tools/notes-test.ts, tools/notes-portal-test.ts). By default git hides the password of an address it traces, which would
// blind such a check, so that is switched off, and end() proves it: a made-up password in an address must be in the trace.
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface Traced { /** how many git programs ran */ starts: number; /** the trace shows an address with its password, so it would show a token */ seen: boolean; /** is `text` anywhere in the trace? */ has: (text: string) => boolean; /** how many ran with this argument */ of: (word: string) => number; /** how many ran with this text in an argument (a folder: whose git it was) */ at: (text: string) => number }
/** Trace every git from now on into the new folder `dir`; end() stops that and reads it. */
export function gitTrace(dir: string): { end: () => Traced } {
  mkdirSync(dir, { recursive: true }); const was = [process.env.GIT_TRACE2_EVENT, process.env.GIT_TRACE2_REDACT], set = (k: string, v: string | undefined) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  process.env.GIT_TRACE2_EVENT = dir; process.env.GIT_TRACE2_REDACT = "0";
  return { end: () => {
    const word = randomBytes(12).toString("hex"); Bun.spawnSync(["git", "-C", dirname(dir), "check-ref-format", `https://x:${word}@example.invalid/x`], { stdout: "ignore", stderr: "ignore", env: process.env as any, windowsHide: true } as any); // reads nothing, asks nobody
    set("GIT_TRACE2_EVENT", was[0]); set("GIT_TRACE2_REDACT", was[1]);
    const texts = readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8")), argvs = texts.map((t): string[] => { for (const l of t.split("\n")) if (l.includes('"event":"start"')) try { return JSON.parse(l).argv; } catch {} return []; });
    return { starts: texts.length, seen: texts.some((t) => t.includes(`x:${word}@`)), has: (x) => texts.some((t) => t.includes(x)), of: (w) => argvs.filter((a) => a.includes(w)).length, at: (x) => argvs.filter((a) => a.some((w) => w.includes(x))).length };
  } };
}
