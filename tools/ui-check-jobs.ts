// Work that outlasts one request (server/main.ts startJob), in the browser: an installed copy with a server of its own
// that cuts silent connections after a moment (APAD_TEST_IDLE_S), and a stand-in GitHub that holds the package back
// longer than that. The page that asked for the download and one opened meanwhile both say that it runs, and both show its
// result. A part of ./apad uicheck; alone: bun tools/ui-check-jobs.ts [--shots DIR]
import "./help";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { launchBrowser, Page } from "./ui-shot";
import { makeCopy } from "../server/copy";
import { MANIFEST_NAME, programFiles, where } from "../server/layout";
import { folderFiles, pack, tagFor } from "../server/release";
import { githubStandIn } from "./github-standin";
import { startTestServer } from "./test-server";

type Check = (name: string, ok: boolean, detail?: string) => void;
export async function jobsPageChecks(o: { b: Awaited<ReturnType<typeof launchBrowser>>; tmp: string; check: Check; shot: (p: Page, name: string) => Promise<void> }) {
  const { b, check, shot } = o, S = join(o.tmp, "jobs page"), A = join(S, "APAD"), home = join(S, "home"), root = join(S, "projects"), gh = githubStandIn(), pages: Page[] = []; let proc: Bun.Subprocess | null = null, letGo = () => {};
  try {
    for (const d of [home, root]) mkdirSync(d, { recursive: true });
    const made = makeCopy(A, {}); if (!made.ok) throw new Error(made.error);
    const mf = join(A, MANIFEST_NAME); writeFileSync(mf, JSON.stringify({ ...JSON.parse(readFileSync(mf, "utf8")), repo: "test-owner/APAD", committed: "2026-01-01T00:00:00Z" }));
    const at = "2099-01-01T00:00:00Z", commit = "abcdef1".padEnd(40, "0"), tag = tagFor(at, commit), { pkg } = pack(folderFiles(A, programFiles(A, "install")), { version: "2099-01-01 abcdef1", commit, committed: at, repo: "test-owner/APAD" }), name = `apad-${tag}.apadpkg`;
    gh.publish(tag, "New.", [{ name, data: pkg }, { name: "SHA256SUMS", data: Buffer.from(`${createHash("sha256").update(pkg).digest("hex")}  ${name}\n`) }]);
    gh.hold(new Promise<void>((r) => { letGo = r; }));
    const cfg = where(A).config, fake = join(S, "fake-claude.ts"); mkdirSync(join(cfg, ".."), { recursive: true });
    writeFileSync(fake, `if (process.argv.includes("--version")) console.log("2.1.325 (Claude Code)"); else if (process.argv[2] === "auth") console.log('{"loggedIn":true}');\n`);
    writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n`);
    const env: Record<string, string> = { ...process.env as any, HOME: home, USERPROFILE: home, APAD_TEST: "1", APAD_TEST_IDLE_S: "2", APAD_TEST_GITHUB_API: gh.url, APAD_TEST_GH: "none", APAD_NO_FETCH: "1", APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off" };
    for (const k of ["CLAUDE_CONFIG_DIR", "APAD_PLAYBOOK_DIR", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
    const s = await startTestServer({ apad: A, config: cfg, state: where(A).state, env, onProc: (p) => { proc = p; } });
    const open = async () => { const p = await b.page(s.url); pages.push(p); return p; }, note = `document.getElementById('topnote')`, says = (p: Page, re: string, ms = 20000) => p.waitFor(`!${note}.hidden&&${re}.test(${note}.textContent)`, ms);
    const p = await open(), offered = await says(p, "/^Version 2099-01-01 abcdef1 of APAD is available/"), pressed = await p.ev(`(()=>{const x=[...${note}.querySelectorAll('button')].find((e)=>e.textContent==='Download 2099-01-01 abcdef1');if(x)x.click();return !!x})()`);
    const runs = await says(p, "/^Downloading and checking the new version/"), q = await open(), also = await says(q, "/^Downloading and checking the new version/"); await shot(q, "job-seen-by-a-later-page");
    // the server has cut a connection that was as silent as the download: a request that waited for it would have ended before
    const cut = await new Promise<boolean>((res) => { const t = setTimeout(() => res(false), 60_000); void Bun.connect({ hostname: "127.0.0.1", port: Number(new URL(s.base).port), socket: { data() {}, close() { clearTimeout(t); res(true); } } }); });
    const still = await says(p, "/^Downloading and checking the new version/", 1000); letGo();
    const done = [await says(p, "/^Version 2099-01-01 abcdef1 is ready\\. Restart to update\\./"), await says(q, "/^Version 2099-01-01 abcdef1 is ready\\. Restart to update\\./")]; await shot(q, "job-done");
    check("a download that takes longer than one request may stay silent: the page that asked and one opened meanwhile both say that it runs, and both show its result", offered && pressed === true && runs && also && cut && still && done.every(Boolean),
      JSON.stringify({ offered, pressed, runs, also, cut, still, done, says: [await p.ev(`${note}.textContent`), await q.ev(`${note}.textContent`)] }));
  } catch (e) { check("the checks of long work ran to the end", false, String((e as Error).stack ?? e).slice(0, 600)); }
  finally { letGo(); for (const p of pages) await p.close().catch(() => {}); if (proc) { (proc as Bun.Subprocess).kill("SIGTERM"); await (proc as Bun.Subprocess).exited; } gh.stop(); }
}

if (import.meta.main) {
  const { launchBrowser } = await import("./ui-shot"), { quietNetSelf } = await import("../server/os"); await quietNetSelf();
  const { mkdtempSync, rmSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { resolve } = await import("node:path");
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-uijobs-"))), i = process.argv.indexOf("--shots"), shots = i > 0 ? resolve(process.argv[i + 1]) : null, b = await launchBrowser(join(tmp, "browser")); let bad = 0;
  try {
    await jobsPageChecks({ b, tmp, check: (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${!ok && d ? " — " + d : ""}`); }, shot: async (p, n) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.shot(join(shots, `${n}.png`)); } } });
  } finally { await b.close(); rmSync(tmp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
