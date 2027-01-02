// The scratch repository of the commit gate's suites (tools/gate-test.ts, tools/dumb-agent-test.ts; SPEC D126): a small
// copy of this checkout with real git, the real hooks and the real selftest's own first and last part, its checks planted.
import { dropFolder } from "./suite";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const APAD_DIR = resolve(import.meta.dir, "..");

/** `src` = the repository, one commit on main, its hooks not configured yet; the caller removes `base`. */
export async function gateFixture() {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-gate-test-")));
  const MAIL = `gate-${process.pid}@example.invalid`; // one no file of the copy holds: the push check looks for the author's own address
  const home = join(base, "home"); mkdirSync(home);
  // every git and hook run: no personal git settings, this Bun, and none of the outer run's own test variables
  const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: join(base, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", APAD_HOOK_BUN: process.execPath, APAD_TEST: "1",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: MAIL, GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: MAIL, GIT_EDITOR: "true" };
  for (const k of ["APAD_SELFTEST_TMP", "GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "APAD_TEST_WRITE_TRACE"]) delete env[k];
  writeFileSync(env.GIT_CONFIG_GLOBAL, `[user]\n\tname = t\n\temail = ${MAIL}\n[commit]\n\tgpgsign = false\n[core]\n\tautocrlf = false\n[init]\n\tdefaultBranch = main\n`);
  const run = async (argv: string[], cwd: string, extra: Record<string, string> = {}, input = "") => {
    const p = Bun.spawn(argv, { cwd, env: { ...env, ...extra }, stdin: new TextEncoder().encode(input), stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
    const [o, e] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]);
    return { code: p.exitCode, out: o + e };
  };
  
  try {
    const src = join(base, "src"), G = (...a: string[]) => run(["git", ...a], src);
    for (const d of ["server", "tools"]) cpSync(join(APAD_DIR, d), join(src, d), { recursive: true, filter: (f) => !/[\\/](fixtures|report-vocab\.txt)$/.test(f) });
    for (const f of ["PROGRAM.files", ".gitignore", ".gitattributes", "README.md", "CHANGELOG.md"]) cpSync(join(APAD_DIR, f), join(src, f));
    mkdirSync(join(src, "agent")); writeFileSync(join(src, "agent", "STATUS.md"), "# STATUS\n"); cpSync(join(APAD_DIR, "agent", "RULES.md"), join(src, "agent", "RULES.md")); cpSync(join(APAD_DIR, "CLAUDE.md"), join(src, "CLAUDE.md")); mkdirSync(join(src, ".claude")); writeFileSync(join(src, ".claude", "settings.json"), "{}\n"); mkdirSync(join(src, "prompts")); writeFileSync(join(src, "prompts", "x.md"), "a prompt\n");
    { // the real selftest without its checks: planted ones, failing on request (PLANT: the phase `gate`; PLANT_IN: these phases, `outside` = no phase; PLANT_MUTE: phases without a check; PLANT_OTHER: phases that make another check than the planted one; PLANT_BROKE: this phase breaks off), and a secret in its output
      const f = join(src, "server", "selftest.ts"), t = readFileSync(f, "utf8"), was = "try { await run(); }";
      if (t.split(was).length !== 2) throw new Error("server/selftest.ts no longer holds its one run() call");
      writeFileSync(f, t.replace(was, `try { if (process.env.PLANT_KILL) { log("about to stop"); process.kill(process.pid, "SIGKILL"); } if (process.env.PLANT_EDIT) { mkdirSync(join(APAD_DIR, ".claude", "agents"), { recursive: true }); writeFileSync(join(APAD_DIR, ".claude", "agents", "x.md"), "x"); } const inp = (process.env.PLANT_IN ?? "").split(","), mute = (process.env.PLANT_MUTE ?? "").split(",");
  for (const p of ["leak", "rules", "qc", "qd"]) if ((!ONLY || ONLY.has(p)) && !mute.includes(p)) await inPhase.run(p, async () => process.env.PLANT_BROKE === p ? check(p + ": the phase ran to the end", false) : check(((process.env.PLANT_OTHER ?? "").split(",").includes(p) ? "another in " : "planted in ") + p + (process.env.PLANT_TIMED ? " in " + process.pid + ".5 ms" : ""), !inp.includes(p)));
  if (inp.includes("outside")) check("planted outside", false);
  if (process.env.PLANT_HOLD) { writeFileSync(process.env.PLANT_HOLD + ".here", ""); while (!existsSync(process.env.PLANT_HOLD)) await Bun.sleep(20); }
  if (process.env.PLANT_THROW) throw new Error("planted crash");
  if (!ONLY || ONLY.has("gate")) await inPhase.run("gate", async () => check("planted check", !process.env.PLANT, "detail of the planted check, key " + ["sk", "ant", "oat01", "Q7".repeat(24)].join("-"))); }`));
    }
    const selftest = (cwd: string, extra: Record<string, string> = {}, ...a: string[]) => run([process.execPath, join(cwd, "server", "selftest.ts"), ...a], cwd, extra);
    const edit = (rel: string, text: string, dir = src) => writeFileSync(join(dir, rel), text);
    const commits = async (cwd = src) => Number((await run(["git", "rev-list", "--count", "--all"], cwd)).out.trim()) || 0;
    const commit = async (msg: string, files: string[] = [], cwd = src) => { const n = await commits(cwd); if (!files.length) await run(["git", "add", "-A"], cwd); const r = await run(["git", "commit", "-q", "-m", msg, ...(files.length ? ["--", ...files] : [])], cwd); return { done: (await commits(cwd)) === n + 1 && r.code === 0, out: r.out }; };
    await G("init", "-q"); await G("add", "-A"); await G("-c", "core.hooksPath=", "commit", "-q", "-m", "base");
    return { base, env, run, src, G, selftest, edit, commits, commit };
  } catch (e) { await dropFolder(base); throw e; }
}
