// "Fix it" for a project's history (git): what is wrong there at this moment, from the three that name such a problem: the check against the
// server (gitcheck.ts), the rules files (projectupdate.ts), the private copy (backup.ts). One set of facts for all of them, as two sessions
// must not combine in one folder. null = none of the three has anything left; what cannot be told now is an error, never "solved".
import type { Changes, GitState } from "./gitcheck";
import { gitOperation, type Entry } from "./projectupdate";
import type { CopyView } from "./backup";
import { GIT_FIX, type GitFacts } from "./say";

export interface GitSources {
  /** a new look, the server asked where the user lets APAD ask it */ check: (path: string) => Promise<GitState>;
  changes: (path: string) => Promise<Changes | null>;
  /** the rules files' state as last seen, and as it is now */ rules: (path: string) => Entry | null; rulesNow: (path: string) => Promise<Entry | null>;
  /** files whose staged changes keep the Undo of a rules update from working */ undoHeld: (path: string) => Promise<string[]>;
  copy: (path: string) => CopyView | null;
}
const UNKNOWN = "APAD could not read this project's git state just now. Try again in a moment.";

export async function gitFacts(path: string, d: GitSources): Promise<GitFacts | null> {
  const s = await d.check(path); if (s.state === "not-git" || s.state === "no-git") return null;
  // an answer that git gave is kept while the project's files are the same: whose folder it is, or a setting, is not among them
  let e = d.rules(path); if (e?.fix === GIT_FIX) e = await d.rulesNow(path);
  const unread = e?.cause !== "git-read" ? "" : /belongs to another user/.test(e.sentence ?? "") ? "owner" : (e.sentence ?? "").replace(/^.*?rules files: /s, "") || "it gave no reason";
  const c = await d.changes(path); if (!unread && (!c || s.state === "unknown")) throw Object.assign(new Error(UNKNOWN), { status: 409 });
  const copy = d.copy(path), op = gitOperation(path)?.replace(/^A/, "a") ?? null, changed = c?.changed ?? [];
  // the copy's line is as old as its last round: with all of the server's commits here, it only has to look again
  const theirs = copy?.fix === GIT_FIX && !(s.upstream && !s.reach && s.fetchedAt && s.behind === 0);
  const f: GitFacts = { branch: s.branch, upstream: s.upstream, ahead: s.ahead, behind: s.behind, op, conflicts: c?.conflicts ?? [], changed, staged: c?.staged ?? 0, fresh: c?.fresh ?? 0,
    own: !!copy && copy.state !== "stopped" && copy.state !== "off", theirs, loose: s.state === "detached" && (changed.length > 0 || !!e?.unsaved.length), held: unread ? [] : await d.undoHeld(path), unread };
  return f.op || f.conflicts.length || s.state === "diverged" || (f.behind && f.changed.length) || f.theirs || f.loose || f.held.length || f.unread ? f : null;
}
