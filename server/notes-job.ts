// D101 (g) The private notes' work for the portal, in a process of its own: git calls here are synchronous, and the
// server must go on answering its terminals. Started by server/notes-portal.ts, never by hand. The first line on stdin
// is the setting (the GitHub token among it: never in argv or the environment), then one job per line; each is answered
// with one JSON line on stdout. It ends when stdin does, so also when the server does. It may be ended at any moment:
// the engine's steps leave files or commits (server/notes.ts).
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { getRepo, NOTES_REPO, signIn, whoami } from "./github";
import { attach, chooseAgain, keepDevice, lookAt, openRound, removeDevice, settle, stopFolder, sync, versions, type Chosen, type Ctx, type Facts, type Keep } from "./notes";
import { stillLeft } from "./notes-choose";
import { readDevices, deviceOf, type Device } from "./notes-devices";
import { runGit } from "./notegit";

export interface Setting { apad: string; store: string; token: string; gh?: string[] | null; git?: string[] }
/** What the clone of `main` on this computer says, without asking GitHub. */
export interface Main { devices: Device[]; /** project id → its addresses */ projects: Record<string, string[]>; /** project id → devices that sent notes of it */ others: Record<string, string[]> }
/** A project the user said yes to, as that yes named it. */
export interface Folder { path: string; id: string; repo: string; /** the addresses the project may have */ addresses: string[] }
export type Job = { do: "look"; projects: { path: string; prev?: Facts; /** what choices left there: the answer's `gone` names those that are not so any more */ left?: Record<string, Record<string, string>> }[]; who: boolean }
  | { do: "open"; name: string; was: string[]; projects: { id: string; addresses: string[] }[] }
  | ({ do: "sync"; local: boolean; choices: Chosen[] } & Folder) | ({ do: "settle"; choices: Chosen[] } & Folder)
  | ({ do: "versions"; note: string; again?: Chosen } & Folder) | ({ do: "again"; was: Chosen; keep: Keep; as: string } & Folder)
  | { do: "attach"; path: string; id: string; repo: string } | { do: "stop"; path: string }
  | { do: "name"; name: string; sameAs?: string; was: string[]; create: boolean } | { do: "remove"; id: string };

function readMain(c: Ctx): Main {
  const reg = join(c.store!, "main"), g = (...a: string[]) => runGit(c, reg, a).out, devices = readDevices(reg), projects: Main["projects"] = {}, others: Main["others"] = {};
  for (const f of g("ls-files", "-z", "--", "projects").split("\0")) {
    const id = f.match(/^projects\/([a-z0-9][a-z0-9._-]*)\.json$/)?.[1]; if (!id) continue;
    try { const a = JSON.parse(readFileSync(join(reg, f), "utf8")).addresses; projects[id] = Array.isArray(a) ? a.filter((x: unknown) => typeof x === "string") : []; } catch {}
  }
  for (const ref of g("for-each-ref", "--format=%(refname)", "refs/remotes/origin/p/").split("\n").filter(Boolean)) {
    const by = new Set(g("log", "-n", "2000", "--no-merges", "--format=%an%x00%ae", ref).split("\n").filter(Boolean)), ids = new Set<string>();
    for (const a of by) { const [name, email] = a.split("\0"), d = deviceOf(devices, { name, email: email ?? "" }); if (d) ids.add(d.id); }
    others[ref.slice("refs/remotes/origin/p/".length)] = [...ids];
  }
  return { devices, projects, others };
}
async function run(s: Setting, j: Job): Promise<unknown> {
  const c: Ctx = { apad: s.apad, store: s.store, token: s.token, gh: s.gh, git: s.git, create: false }, at = (path: string): Ctx => ({ ...c, project: path });
  switch (j.do) {
    case "look": {
      const a = signIn(s.token, s.gh); let account: string | null = null, repo: string | null = null;
      if (a && j.who) { const me = await whoami(a); if (me.ok) { account = me.login; const r = await getRepo(a, me.login, NOTES_REPO); if (r.ok && r.repo?.private) repo = `${r.repo.owner}/${r.repo.name}`; } }
      const facts: Record<string, Facts> = {}; const gone: Record<string, string[]> = {};
      for (const p of j.projects) { facts[p.path] = lookAt(at(p.path), join(s.store, "look.git"), p.prev); const g = Object.keys(p.left ?? {}).filter((k) => !stillLeft(join(p.path, "agent", "private"), p.left![k])); if (g.length) gone[p.path] = g; }
      return { signin: s.token && a ? "settings" : a ? "cli" : "none", account, repo, main: readMain(c), facts, gone, host: hostname() };
    }
    case "open": {
      const v = runGit(c, s.store, ["--version"]), n = v.out.match(/(\d+)\.(\d+)/);
      if (v.code !== 0 || !n) return { ok: false, trouble: { kind: "git", text: "missing" } };
      if (Number(n[1]) < 2 || (Number(n[1]) === 2 && Number(n[2]) < 38)) return { ok: false, trouble: { kind: "git", text: "old" } }; // merge-tree --write-tree came with 2.38
      const r = await openRound(c, j); return { ...r, main: readMain(c) };
    }
    case "sync": case "settle": case "versions": case "again": { // looked at again right before: the project's address may have changed since
      const c2 = at(j.path), f = lookAt(c2, join(s.store, "look.git"), undefined, true); if (f.off) return { stopped: true };
      if (f.attached !== j.id || !f.address || (f.id !== j.id && !j.addresses.includes(f.address)) || f.tracked || f.foreign) return { moved: true };
      const { lines, ...r } = j.do === "sync" ? await sync(c2, j) : j.do === "settle" ? await settle(c2, j) : j.do === "versions" ? await versions(c2, j) : await chooseAgain(c2, j); return r; }
    case "attach": return attach(at(j.path), j);
    case "stop": return stopFolder(at(j.path));
    case "name": return { ...(await keepDevice({ ...c, create: j.create }, j)), main: readMain(c) };
    case "remove": return { ...(await removeDevice(c, j.id)), main: readMain(c) };
  }
}
if (import.meta.main) {
  let s: Setting | null = null;
  for await (const line of console) {
    if (!line.trim()) continue;
    const j = JSON.parse(line); if (!s) { s = j; continue; }
    let r: unknown; try { r = await run(s!, j); } catch (e) { r = { failed: (e as Error).message }; }
    process.stdout.write(JSON.stringify(r) + "\n");
  }
  process.exit(0);
}
