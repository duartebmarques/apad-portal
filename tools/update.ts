// apad update [--check | --stash] — R10 "Update APAD" (run by the portal as a visible task session).
// Git checkout: fetch, list incoming commits, fast-forward APAD's own files only.
//  - local edits to APAD's own tracked files → explained; --stash sets them aside (named, recoverable) first
//  - APAD's branch has its own commits (diverged) → explained; the portal offers a session in the APAD folder
//  - the playbook is never detached or blocked on: local lessons (uncommitted / not pushed) → left exactly as
//    they are; a clean playbook on its branch → fast-forwarded on that branch
// Plain copy (or no git on this computer): updates come by copying a newer APAD folder.
// Machine-readable "STATE: …" lines for the portal. No shell: git is run with argument lists (R11).
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const APAD_DIR = resolve(import.meta.dir, "..");
const mode = process.argv[2] ?? "";
const say = (s: string) => console.log(s);
const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
const git = (...a: string[]) => { const r = Bun.spawnSync(["git", ...a], { cwd: APAD_DIR, env, stdout: "pipe", stderr: "pipe", windowsHide: true } as any); return { ok: r.exitCode === 0, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() }; };
const done = (code: number) => process.exit(code);
/** git's own reason, its first line without the "fatal:"/"error:" label, so a failure says why (the user can pass it on) */
const why = (err: string) => { const l = err.split("\n").map((x) => x.replace(/^(fatal|error|hint|warning):\s*/i, "").trim()).find(Boolean); return l ? ` (git says: ${l.slice(0, 200)})` : ""; };

if (!existsSync(join(APAD_DIR, ".git"))) {
  say("This APAD folder is a plain copy. Use Update from a folder…, or copy a newer APAD folder over this one without its playbook folder. Everything in the PERSONAL folder is yours and stays as it is.");
  say("STATE: plain-copy"); done(0);
}
if (!Bun.which("git")) {
  say("Git is not installed on this computer, so APAD cannot update itself here. Copy a newer APAD folder over this one (everything in its PERSONAL folder stays as it is), or install Git (APAD menu → Check APAD shows how).");
  say("STATE: no-git"); done(1);
}
say("Checking for updates…");
const f = git("fetch", "--quiet");
if (!f.ok) {
  say(/Permission denied|Read-only|unable to.*lock/.test(f.err) ? "APAD cannot write into its own git data (the .git folder is read-only or belongs to another user). Nothing was changed."
    : "The update server could not be reached (no internet connection, or the server is unavailable). Nothing was changed. Try again later.");
  say("STATE: fetch-failed"); done(1);
}
if (!git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}").ok) { say("This APAD folder does not follow an update source (no tracked branch). Nothing to update from."); say("STATE: no-upstream"); done(1); }
const behind = git("rev-list", "--count", "HEAD..@{u}").out, ahead = git("rev-list", "--count", "@{u}..HEAD").out;
const local = git("status", "--porcelain", "--untracked-files=no", "--ignore-submodules=all").out;
if (behind === "0") { say(`APAD is up to date (${git("rev-parse", "--short", "HEAD").out}).`); say("STATE: up-to-date"); done(0); }
say("Incoming changes:"); say(git("log", "--format=  %s", "HEAD..@{u}").out);
if (ahead !== "0") {
  say(`This APAD folder also has ${ahead} change(s) of its own that are not on the update server, so it cannot simply move forward. Nothing was changed. Open a session in the APAD folder (APAD menu → Update) and ask Claude to combine them.`);
  say("STATE: diverged"); done(1);
}
if (local) say("STATE: local-changes");
if (mode === "--check") { say("STATE: incoming"); done(0); }
if (local) {
  if (mode !== "--stash") {
    say("APAD's own files were changed in this folder:"); say(local.split("\n").map((l) => "  " + l.slice(3)).join("\n"));
    say('Nothing was changed. Use "Keep my changes aside and update" in APAD menu → Update to keep them safe and update.');
    done(1);
  }
  const d = new Date(), p2 = (n: number) => String(n).padStart(2, "0");
  const name = `APAD update ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const st = git("stash", "push", "--quiet", "--message", name);
  if (!st.ok) { say(`Your local changes could not be set aside${why(st.err)}. Nothing was changed.`); done(1); }
  say(`Your local changes were set aside as "${name}" (kept in this folder's git stash; a session in the APAD folder can bring them back).`);
}
const mg = git("merge", "--ff-only", "--quiet", "@{u}");
if (!mg.ok) { say(`The update could not be applied${why(mg.err)}. Nothing was changed.`); done(1); }
say(`APAD updated to ${git("rev-parse", "--short", "HEAD").out}.`);
const pb = "agentic-pipeline-playbook", pg = (...a: string[]) => git("-C", pb, ...a);
if (existsSync(join(APAD_DIR, pb, ".git"))) {
  const dirty = pg("status", "--porcelain").out, branch = pg("symbolic-ref", "--short", "-q", "HEAD").out;
  pg("fetch", "--quiet");
  const pahead = pg("rev-list", "--count", "@{u}..HEAD"), pa = pahead.ok ? pahead.out : "0";
  if (dirty || pa !== "0") say("The playbook has lessons of its own (not yet committed or not yet pushed) — it was left exactly as it is. To share them: Playbook entry in the rail → Playbook sync, or a session in the Playbook to commit and push.");
  else if (branch && pg("merge", "--ff-only", "--quiet", "@{u}").ok) say(`Playbook updated on its branch (${branch}, ${pg("rev-parse", "--short", "HEAD").out}).`);
  else say("The playbook was left as it is.");
} else if (existsSync(join(APAD_DIR, ".gitmodules"))) {
  // a local folder as the playbook's address only in a test run (APAD_TEST_FILE_SUBMODULES=1); a real one is https
  if (git(...(process.env.APAD_TEST_FILE_SUBMODULES === "1" ? ["-c", "protocol.file.allow=always"] : []), "submodule", "update", "--init", "--quiet").ok) say("Playbook fetched.");
}
say("Done — restart APAD (APAD menu → Restart) to use the new version.");
say("STATE: updated");
