// Part of ./apad sticktest: proves the helper + playbook-sync pre-allow rules and commands work when the
// APAD folder path contains spaces. Run by tools/stick-test.sh with the copy's runtime/bun:
//   bun stick-spaces.ts <copy dir> <home dir> <port>
// Uses a fake `claude` that records its argv + cwd; prints "ok|FAIL <name>" lines; exit 1 on failure.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
process.env.APAD_HUD_AUTO ??= "off"; // R14: no test server ever installs or updates Claude HUD by itself

const [C, H, PORT] = process.argv.slice(2);
let fails = 0;
const check = (name: string, ok: boolean, detail = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? " — " + detail : ""}`); };
// inside the copy's PERSONAL folder (a path with spaces), never a root state/ (that would be an old folder, D60)
const fake = join(C, "PERSONAL", "test", "fake-claude.ts"), out = join(C, "PERSONAL", "test", "fake-out");
const STICK_TOKEN = ["sk", "ant", "oat01", "STICKFAKE9999"].join("-"); // assembled at run time: no token-shaped literal in the file
mkdirSync(out, { recursive: true });
writeFileSync(fake, `if (process.argv.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }
if (process.argv[2] === "--help") { console.log("Options:\\n  --settings\\n  --session-id\\n  -r, --resume\\n  -c, --continue\\n  --append-system-prompt[-file]\\n  --allowedTools\\n  --disallowedTools\\nCommands:\\n  setup-token\\n  auth"); process.exit(0); }
if (process.argv[2] === "auth") { console.log(JSON.stringify({ loggedIn: !!process.env.CLAUDE_CODE_OAUTH_TOKEN, authMethod: process.env.CLAUDE_CODE_OAUTH_TOKEN ? "oauth_token" : "none" })); process.exit(0); }
require("node:fs").writeFileSync(${JSON.stringify(out)} + "/" + process.pid + ".json", JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), umask: process.umask(), oauth: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? null, apiKey: process.env.ANTHROPIC_API_KEY ?? null, authToken: process.env.ANTHROPIC_AUTH_TOKEN ?? null }));\nfor await (const _ of console) {}\n`);
mkdirSync(join(H, "Projects", "demo", "agent"), { recursive: true });
writeFileSync(join(H, "Projects", "demo", "agent", "STATUS.md"), "# S\n");
writeFileSync(join(H, "Projects", "demo", "agent", "LEARNINGS.md"), "# L\n- x\n");
writeFileSync(join(C, "PERSONAL", "APAD.config.md"), `## Portal\n- port: ${PORT}\n## Projects\n- root: ~/Projects\n## Claude\n- command: "${process.execPath}" "${fake}"\n- oauth_token: ${STICK_TOKEN}\n`);
// inherited credentials in the server's environment must not reach sessions; the config's token must
const env = { HOME: H, PATH: "/usr/bin:/bin", LANG: "C.UTF-8", APAD_NO_FETCH: "1", ANTHROPIC_API_KEY: "fake-inherited-key-must-not-leak", CLAUDE_CODE_OAUTH_TOKEN: "fake-inherited-token-must-not-leak" };
const run = (argv: string[]) => { const r = Bun.spawnSync(argv, { cwd: C, env, stdout: "pipe", stderr: "pipe" }); return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() }; };
const st = run(["bash", join(C, "apad"), "start", "-d"]);
check("server starts from the spaced path with a quoted command", /started in background/.test(st.out), st.out.slice(0, 160));
const tok = readFileSync(join(C, "PERSONAL", "state", "token"), "utf8").trim();
const base = `http://127.0.0.1:${PORT}`, Hd = { authorization: `Bearer ${tok}`, "content-type": "application/json" };
const recorded = async (pid: number) => { for (let i = 0; i < 60; i++) { try { return JSON.parse(readFileSync(join(out, `${pid}.json`), "utf8")); } catch {} await Bun.sleep(50); } return null; };
try {
  const h = await (await fetch(`${base}/api/helper`, { method: "POST", headers: Hd, body: "{}" })).json() as any;
  const ha = await recorded(h.session?.pid);
  const ai = ha?.argv.indexOf("--allowedTools") ?? -1, di = ha?.argv.indexOf("--disallowedTools") ?? -1;
  const rules: string[] = ai >= 0 ? ha.argv.slice(ai + 1, di > ai ? di : undefined) : [];
  check("session started by `./apad start -d` keeps the user's umask (QC-10)", ha?.umask === process.umask(), `${ha?.umask} vs ${process.umask()}`);
  check("portable token from the copy's config reaches the session env; inherited credentials do not", ha?.oauth === STICK_TOKEN && ha?.apiKey === null && ha?.authToken === null
    && !ha.argv.some((a: string) => a.includes("STICKFAKE")), JSON.stringify({ o: ha?.oauth, k: ha?.apiKey }));
  const doc = Bun.spawnSync(["bash", join(C, "apad"), "doctor"], { cwd: C, env, stdout: "pipe" }).stdout.toString();
  check("doctor in a copy with a portable token: signed in via the token (no machine login needed)", /^ok   sign-in    portable sign-in token .*…9999\)/m.test(doc), doc.split("\n").find((l) => /sign-in/.test(l)) ?? "");
  const W = join(C, "PERSONAL", "work"); // D60: the helper works in PERSONAL/work, its ./apad is a shim there
  check("helper: cwd = the spaced copy's PERSONAL/work, every pre-allowed rule relative (./…), prompt file exists", ha?.cwd === W && rules.length === 5 && rules.every((r) => /\(\.\//.test(r))
    && existsSync(ha.argv[ha.argv.indexOf("--append-system-prompt-file") + 1]), JSON.stringify(ha));
  // the pre-allowed Bash rules, run exactly as spelled, from that cwd
  for (const r of rules.filter((x) => x.startsWith("Bash(") && !x.includes("*"))) {
    const cmd = r.slice(5, -1);
    const res = Bun.spawnSync(["sh", "-c", cmd], { cwd: W, env, stdout: "pipe", stderr: "pipe" });
    const text = res.stdout.toString();
    check(`helper rule runs as spelled: ${cmd}`, /check-config: (OK|FAIL)|doctor: |## Claude|## Portal|no settings saved/.test(text) && !text.includes("STICKFAKE"), text.slice(-160));
  }
  // playbook sync: rules with spaces + completion through the done file
  const s = await (await fetch(`${base}/api/playbook/sync`, { method: "POST", headers: Hd, body: "{}" })).json() as any;
  const sa = await recorded(s.session?.pid);
  const done = sa?.argv[0].match(/create the file (.+?) \(Write tool\)/)?.[1] ?? "";
  const si = sa?.argv.indexOf("--allowedTools") ?? -1, srules: string[] = si >= 0 ? sa.argv.slice(si + 1) : [];
  // D60: the done file is in the run's own temp folder; the PERSONAL guard names the spaced copy exactly
  check("sync: done-file rule names its path exactly; the PERSONAL guard names the spaced copy; no Bash rule with an absolute path", !!done && srules.includes(`Edit(/${done})`) && srules.includes(`Read(/${join(C, "PERSONAL")}/**)`)
    && !srules.some((r) => r.startsWith("Bash(") && /[ (]\//.test(r)), JSON.stringify(srules).slice(0, 600));
  writeFileSync(done, "nothing new\n");
  let pb: any = {};
  for (let i = 0; i < 40 && (pb = await (await fetch(`${base}/api/playbook`, { headers: Hd })).json()).changed?.length !== 0; i++) await Bun.sleep(100);
  check("sync: the done file records the markers", pb.changed?.length === 0, JSON.stringify(pb.changed));
} finally {
  run(["bash", join(C, "apad"), "stop"]);
}
process.exit(fails ? 1 : 0);
