// ./apad playbook status | repoint [--dry-run] [--adopt] | mark <run id>   [--config FILE] [--state DIR]
import { existsSync } from "node:fs";
import { join } from "node:path";
import { APAD_DIR, loadConfig, resolvePath } from "./config";
import { where } from "./layout";
import { playbookMissingMsg, bump, markRun, changedProjects, loadSync, playbookState, preferredPath, repoint, saveSync, scanPointers, globalPointers, playbookDir, fingerprint } from "./playbook";

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const cfg = loadConfig(opt("--config") ? resolvePath(opt("--config")!, process.cwd()) : undefined);
const STATE = opt("--state") ? resolvePath(opt("--state")!, process.cwd()) : where().state; // D60
const home = (p: string) => (process.env.HOME && p.startsWith(process.env.HOME + "/") ? "~" + p.slice(process.env.HOME.length) : p);
const cmd = args[0];

if (cmd === "fetch") { // the playbook that belongs to this APAD checkout (R11: no shell)
  if (!existsSync(join(APAD_DIR, ".git"))) { console.log("This APAD folder is a plain copy: copy the agentic-pipeline-playbook folder from the original APAD folder into it."); process.exit(1); }
  if (!Bun.which("git")) { console.log("Git is not installed on this computer, so the playbook cannot be fetched from here. Copy the agentic-pipeline-playbook folder from another APAD folder into this one (APAD menu → Check APAD shows how to add Git)."); process.exit(1); }
  const r = Bun.spawnSync(["git", "-C", APAD_DIR, "submodule", "update", "--init", "--recursive"], { stdout: "inherit", stderr: "inherit", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  process.exit(r.exitCode ?? 1);
}
if (cmd === "status") {
  const st = await playbookState(true);
  if (!st.present) { console.log(`playbook: MISSING — ${playbookMissingMsg()}`); process.exit(1); }
  if (st.state === "no-git") console.log(`playbook: ${home(st.path)} — not a git repository (a plain copy: lessons cannot be committed or pushed; ahead/behind unknown)`);
  const sync = st.ahead === null ? (st.offline ? "offline (fetch failed)" : "no upstream") : `ahead ${st.ahead}, behind ${st.behind}${st.offline ? " (offline: as of last fetch)" : ""}`;
  if (st.state !== "no-git") console.log(`playbook: ${home(st.path)} — ${st.state}; branch ${st.branch ?? "?"}; ${st.dirty} uncommitted; ${sync}`);
  if (st.identity === false) console.log(`MISSING          git identity in the playbook repo — commits (yours and the sync session's) will fail: git -C '${st.path}' config user.name "…" && git -C '${st.path}' config user.email "…"`);
  let stale = 0;
  const others = new Map<string, number>(); // QH-02: another APAD folder's playbook → info, not a problem
  for (const p of await scanPointers(cfg)) {
    const byState = (s: string) => p.pointers.filter((x) => x.state === s);
    stale += byState("stale").length;
    for (const x of byState("other")) others.set(x.resolved, (others.get(x.resolved) ?? 0) + 1);
    const tag = byState("stale").length ? "STALE" : byState("other").length ? "ok (other APAD)" : byState("ok-symlink").length ? "ok (via symlink)" : "ok";
    console.log(`${tag.padEnd(16)} ${p.name}: ${[...new Set(p.pointers.map((x) => `${x.file}:${x.line} ${x.text}${x.state === "stale" ? " ✗" : x.state === "ok-symlink" ? " ↪" : x.state === "other" ? " ⇢" : ""}`))].join(", ")}`);
  }
  const g = globalPointers(cfg);
  for (const s of g.stale) console.log(`STALE (global)   ${home(g.file)}:${s.line} — not edited by APAD; change it to: ${s.fix.trim()}`);
  for (const s of g.other) others.set(s.target, (others.get(s.target) ?? 0) + 1);
  for (const [t, n] of others) console.log(`info             ${n} pointer(s) use the playbook of another APAD folder at ${home(t)} — fine as it is; to switch them to this folder's playbook: ./apad playbook repoint --adopt --dry-run`);
  const ch = await changedProjects(cfg, loadSync(STATE));
  console.log(`learnings: ${ch.length} project(s) changed since the last playbook sync${ch.length ? ": " + ch.map((c) => c.name).join(", ") : ""}`);
  console.log(stale + g.stale.length ? `playbook status: ${stale} stale project pointer(s)${g.stale.length ? ` + ${g.stale.length} in the global config` : ""} — ./apad playbook repoint --dry-run` : "playbook status: OK — all pointers resolve to the current location");
  process.exit(0);
}

if (cmd === "repoint") {
  const dry = args.includes("--dry-run");
  const r = await repoint(cfg, dry, playbookDir(), args.includes("--adopt"));
  for (const f of r.files) console.log(`${f.status.padEnd(12)} ${f.project}/${f.file}${f.reason ? ` (${f.reason})` : ""}: ${f.changes.map((c) => `L${c.line} ${c.from} → ${c.to}`).join("; ")}`);
  for (const c of r.commits) console.log(`committed    ${c.project} ${c.commit} (only the repointed files)`);
  for (const s of [...r.global.stale, ...(args.includes("--adopt") ? r.global.other : [])]) console.log(`manual       ${home(r.global.file)}:${s.line} (global config, never edited): ${s.fix.trim()}`);
  const n = r.files.filter((f) => f.status !== "skipped").length, sk = r.files.filter((f) => f.status === "skipped").length;
  console.log(`playbook repoint: ${dry ? "dry run — " : ""}${n} file(s) ${dry ? "would change" : "changed"}${sk ? `, ${sk} skipped` : ""}; target ${preferredPath()}`);
  process.exit(0);
}

if (cmd === "mark") {
  // called by the Playbook sync session when it is done: the fingerprints captured at its start become the markers
  const run = args[1];
  const s = loadSync(STATE);
  if (!run || !s.pending?.[run]) { console.log(`playbook mark: FAIL — unknown run ${run ?? "(none)"}`); process.exit(1); }
  const n = markRun(s, run);
  saveSync(STATE, s);
  console.log(`playbook mark: OK — ${n} project(s) marked as synced`);
  process.exit(0);
}
if (cmd === "bump") {
  const at = args.indexOf("--unchecked"), said = at < 0 ? "" : args[at + 1] ?? ""; if (at >= 0 && !said) { console.log("playbook bump: FAIL — --unchecked needs the commit it is for"); process.exit(2); }
  const r = await bump(undefined, said);
  console.log(`playbook bump: ${r.ok ? "OK" : "FAIL"} — ${r.msg}`);
  process.exit(r.ok ? 0 : 1);
}
void fingerprint;
console.log("usage: ./apad playbook status | repoint [--dry-run] [--adopt] | mark <run id> | bump [--unchecked <commit>]"); process.exit(2);
