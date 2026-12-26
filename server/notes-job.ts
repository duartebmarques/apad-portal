// D101 (g) The private notes' work for the portal, in a process of its own: git calls here are synchronous, and the
// server must go on answering its terminals. Started by server/notes-portal.ts, never by hand. The first line on stdin
// is the setting (the GitHub token among it: never in argv or the environment), then one job per line; each is answered
// with one JSON line on stdout. It ends when stdin does, so also when the server does. It may be ended at any moment:
// the engine's steps leave files or commits (server/notes.ts).
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { signIn, whoami } from "./github";
import { attach, factsAfter, keepDevice, lookAt, openRound, removeDevice, stopFolder, sync, tipsOf, walkSig, type Ctx, type Facts, type Registered, type Stopped } from "./notes";
import { readDevices, deviceOf, type Device } from "./notes-devices";
import { runGit } from "./notegit";
import { compared } from "./ghaccount";
import type { Lives } from "./place";
import { guardCli } from "./release";
import { Guards } from "./gitsafe";

export interface Setting { apad: string; store: string; token: string; gh?: string[] | null; git?: string[]; /** where the account the server compared is noted: only its sign-in is used */ state?: string }
/** What the clone of `main` on this computer says, without asking GitHub. */
export interface Main { devices: Device[]; /** project id → its addresses */ projects: Record<string, string[]>; /** project id → devices that sent notes of it */ others: Record<string, string[]>; /** project id → device → when it last recorded something of it that is on GitHub */ news?: Record<string, Record<string, string>>; /** the commit of `main` it was read at */ tip?: string; /** commit at the tip of a project's branch → who recorded notes up to it, and when last, as git gives them (never shown) */ authors?: Record<string, string[]> }
/** A project to sync: the id and the address it had when it was looked at, and the repository private notes are on for. */
export interface Folder { path: string; id: string; repo: string; address: string }
export type Job = { do: "look"; projects: { path: string; prev?: Facts }[]; who: boolean; /** what `main` says too */ main: boolean; authors?: Main["authors"] }
  | { do: "open"; name: string; was: string[]; projects: Registered[]; stopped?: Stopped; hold?: boolean; owner: string; /** the last answer's: a commit's history never changes, so a branch still at that commit is not read again */ authors?: Main["authors"] }
  | { do: "tips"; repo: string; owner: string }
  | ({ do: "sync"; local: boolean; /** GitHub's commit of it, from the round's `open` */ tip?: string; /** the sessions that live here */ who?: ReturnType<Lives> } & Folder)
  | { do: "attach"; path: string; id: string; repo: string; start: boolean } | { do: "stop"; path: string }
  | { do: "name"; name: string; sameAs?: string; was: string[]; create: boolean; owner?: string; authors?: Main["authors"] } | { do: "remove"; id: string; owner: string; authors?: Main["authors"] };

function readMain(c: Ctx, known: Main["authors"] = {}): Main {
  const reg = join(c.store!, "main"), g = (...a: string[]) => runGit(c, reg, a).out, devices = readDevices(reg), projects: Main["projects"] = {}, others: Main["others"] = {}, authors: NonNullable<Main["authors"]> = {}, news: NonNullable<Main["news"]> = {}; let main = "";
  for (const f of g("ls-files", "-z", "--", "projects").split("\0")) {
    const id = f.match(/^projects\/([a-z0-9][a-z0-9._-]*)\.json$/)?.[1]; if (!id) continue;
    try { const a = JSON.parse(readFileSync(join(reg, f), "utf8")).addresses; projects[id] = Array.isArray(a) ? a.filter((x: unknown) => typeof x === "string") : []; } catch {}
  }
  for (const l of g("for-each-ref", "--format=%(objectname) %(refname)", "refs/remotes/origin/main", "refs/remotes/origin/p/").split("\n").filter(Boolean)) {
    const [tip, ref] = l.split(" "), id = ref.slice("refs/remotes/origin/p/".length), of: Record<string, string> = {}; if (ref === "refs/remotes/origin/main") { main = tip; continue; } let by = known[tip];
    if (!by) { const r = runGit(c, reg, ["log", "-n", "2000", "--no-merges", "--format=%an%x00%ae%x00%ct", tip]), last = new Map<string, string>(); for (const a of r.out.split("\n").filter(Boolean)) { const who = a.slice(0, a.lastIndexOf("\0")), was = last.get(who); if (!was || Number(a.slice(who.length + 1)) > Number(was.slice(who.length + 1))) last.set(who, a); } by = [...last.values()]; if (r.code === 0) authors[tip] = by; } else authors[tip] = by;
    for (const a of by) { // the devices' names as they are now
      const [name, email, ct] = a.split("\0"), d = deviceOf(devices, { name, email: email ?? "" }), t = new Date(Math.min(Number(ct) * 1000 || 0, Date.now())).toISOString(); if (d && !(of[d.id] > t)) of[d.id] = t; }
    others[id] = Object.keys(of); news[id] = of;
  }
  return { devices, projects, others, news, tip: main, authors };
}
const guards = new Guards(); // as long as this process
async function run(s: Setting, j: Job): Promise<unknown> {
  const c: Ctx = { apad: s.apad, store: s.store, token: s.token, gh: s.gh, git: s.git, create: false, guards }, at = (path: string): Ctx => ({ ...c, project: path });
  switch (j.do) {
    case "look": {
      const a = signIn(s.token, s.gh); let account: string | null = null;
      if (a && j.who) { const me = await whoami(a); if (me.ok) account = me.login; } // no more is asked while private notes are off (D138)
      const facts: Record<string, Facts> = {};
      for (const p of j.projects) facts[p.path] = lookAt(at(p.path), join(s.store, "look.git"), p.prev);
      return { signin: s.token && a ? "settings" : a ? "cli" : "none", account, main: j.main ? readMain(c, j.authors) : undefined, facts, host: hostname() };
    }
    case "open": {
      const v = runGit(c, s.store, ["--version"]), n = v.out.match(/(\d+)\.(\d+)/);
      if (v.code !== 0 || !n) return { ok: false, trouble: { kind: "git", text: "missing" } };
      if (Number(n[1]) < 2 || (Number(n[1]) === 2 && Number(n[2]) < 38)) return { ok: false, trouble: { kind: "git", text: "old" } }; // merge-tree --write-tree came with 2.38
      const r = await openRound({ ...c, owner: j.owner }, j); return { ...r, main: readMain(c, j.authors) };
    }
    case "tips": { const t = await tipsOf({ ...c, owner: j.owner }, j.repo); return t === "none" ? { silent: true, none: true } : t ?? { silent: true }; }
    case "sync": { // looked at again right before: the project may have changed since
      // the readings of both folders' settings from the look at the round's start: while they still hold after the sync, the address and
      // the stop mark (both are git settings) are what the look below said, and the round need not look again
      const M = join(j.path, "agent", "private"), had = [j.path, M].map((d) => guards.last(d));
      const c2 = at(j.path), f = lookAt(c2, join(s.store, "look.git"), undefined, true); if (f.off) return { stopped: true };
      if (!f.address || f.tracked || f.taken || f.foreign || (f.attached ? f.attached !== j.id : f.address !== j.address)) return { moved: true };
      if (!f.attached || f.repo.toLowerCase() !== j.repo.toLowerCase()) { had.fill(null); // not set up yet, or for another repository
        if (j.local) return { later: true }; // without GitHub it is not known whether the project has another id there
        const a = await attach(c2, { id: j.id, repo: j.repo }); if (!a.ok) return a.stopped ? { stopped: true } : { why: a.why };
      }
      let files = { sig: "", has: false }; const { lines, ...r } = await sync(c2, { ...j, laid: () => { files = walkSig(M); } }), facts = factsAfter(f, files, r);
      return facts && guards.holds(j.path, had[0]) && guards.holds(M, had[1]) ? { ...r, facts } : r; }
    case "attach": return attach(at(j.path), j);
    case "stop": return stopFolder(at(j.path));
    case "name": return { ...(await keepDevice({ ...c, create: j.create, owner: j.owner }, j)), main: readMain(c, j.authors) };
    case "remove": return { ...(await removeDevice({ ...c, owner: j.owner }, j.id)), main: readMain(c, j.authors) };
  }
}
if (import.meta.main) {
  let s: Setting | null = null;
  for await (const line of console) {
    if (!line.trim()) continue;
    const j = JSON.parse(line); if (!s) { s = j; if (s!.state) guardCli(compared(s!.state)); continue; }
    let r: unknown; try { r = await run(s!, j); } catch (e) { r = { failed: (e as Error).message }; }
    process.stdout.write(JSON.stringify(r) + "\n");
  }
  process.exit(0);
}
