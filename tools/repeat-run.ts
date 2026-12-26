// bun tools/repeat-run.ts [--only all|<phase>[,<phase>…]] [-n N] [--out DIR] [--cap-mb M] [--iteration-s S] [--deadline-min M]
//                         [--temp-length L] [--load N] [--selftest FILE]
// --load N (0-16, default 0): N programs that each keep a processor core busy run beside the tests, for the checks that
// pass only on a quiet computer.
// --only uicheck = the browser checks (tools/ui-check.ts) in place of the selftest; uicheck-late = the same with every page's
// live connection opening late (APAD_TEST_EVENTS_LATE_MS): a check that acts before a page is connected fails there each time.
// --only all (or no --only) = the whole selftest. --temp-length: each iteration's temp folder has a path of exactly L
// characters (a longer path moves where a terminal wraps a printed path, and nears Windows' path limit).
// The selftest's selection run N times (1-50, default 10) one after the other on this machine, never stopping at the
// first failure: a 1-in-6 failure becomes a number (.github/workflows/repeat.yml runs it on a hosted runner). Each
// iteration runs `bun <selftest> -v [--only …]` in a temp folder of its own that this tool makes, names to the run
// (APAD_SELFTEST_TMP, TMPDIR, TEMP, TMP: the selftest's own wrapper is then skipped) and removes afterwards, with
// APAD_TEST_KEEP_DIR set: on a failure the update test keeps a bounded copy of its folder there, and this tool one of
// the iteration's temp folder (tools/keep-tree.ts: logs and records only). A failing iteration keeps out/iter-NN/ —
// output.log (the whole output), kept/ — a passing one is removed. One budget per iteration (at most 64 MB, shared by
// every kept copy), all iterations together under --cap-mb (default 400). An iteration still running after
// --iteration-s (default 900) is ended with everything it started (killTree, then waitExit), its output read for at
// most 5 s more, and counted as failed ("timed out"); no iteration starts after --deadline-min (default none): the run
// then says how many ran. Prints one line per iteration and `repeat: <failed>/<N> failed`; writes out/summary.txt.
// Exit 0 only when all N ran and passed; 1 otherwise; 2 on a wrong argument or when the selftest refuses the selection.
import "./help";
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { descendants, killTree, waitExit } from "../server/os";
import { duOf, keepTree } from "./keep-tree";

const APAD_DIR = resolve(import.meta.dir, "..");
export type Opts = { only?: string; tempLength?: number; load?: number; n: number; out: string; capMb: number; iterationS: number; deadlineMin?: number; selftest: string; late?: boolean };
/** the options; every unknown argument, an option without its value and a number out of range refused by name (CQ13) */
export function parseArgs(a: string[]): Opts | string {
  const o: Opts = { n: 10, out: join(process.cwd(), "repeat-out"), capMb: 400, iterationS: 900, selftest: join(APAD_DIR, "server", "selftest.ts") };
  const num = (k: string, v: string, lo: number, hi: number) => { const x = Number(v); return /^\d+$/.test(v) && x >= lo && x <= hi ? x : `${k} must be a whole number from ${lo} to ${hi} (got ${JSON.stringify(v)})`; };
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    if (!["--only", "-n", "--out", "--cap-mb", "--iteration-s", "--deadline-min", "--temp-length", "--load", "--selftest"].includes(k)) return `unknown argument ${JSON.stringify(k)} (use --only, -n, --out, --cap-mb, --iteration-s, --deadline-min, --temp-length, --load, --selftest)`;
    const v = a[++i]; if (v === undefined || v.startsWith("-")) return `${k} needs a value`;
    if (k === "--only") { if (!/^[a-z0-9-]+(,[a-z0-9-]+)*$/.test(v)) return `--only takes phase names from \`./apad selftest --list\`, separated by commas (got ${JSON.stringify(v)})`; o.only = v === "all" ? undefined : v; continue; }
    if (k === "--out") { o.out = resolve(v); continue; }
    if (k === "--selftest") { o.selftest = resolve(v); continue; }
    const [lo, hi] = k === "-n" ? [1, 50] : k === "--cap-mb" ? [0, 4000] : k === "--iteration-s" ? [1, 21600] : k === "--temp-length" ? [20, 200] : k === "--load" ? [0, 16] : [1, 360];
    const r = num(k, v, lo, hi); if (typeof r === "string") return r;
    if (k === "-n") o.n = r; else if (k === "--cap-mb") o.capMb = r; else if (k === "--iteration-s") o.iterationS = r; else if (k === "--temp-length") o.tempLength = r; else if (k === "--load") o.load = r; else o.deadlineMin = r;
  }
  if (o.only === "uicheck" || o.only === "uicheck-late") { o.late = o.only === "uicheck-late"; o.selftest = join(APAD_DIR, "tools", "ui-check.ts"); o.only = undefined; }
  return o;
}
const failNames = (out: string) => { const j = out.match(/^apad selftest: failed checks: (\[.*\])\r?$/m); if (j) try { return JSON.parse(j[1]).map(String) as string[]; } catch {} return failNamesOfLines(out); };
const failNamesOfLines = (out: string) => [...new Set(out.split("\n").map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r$/, "")).filter((l) => l.startsWith("FAIL ")).map((l) => l.slice(5).split(" — ")[0].trim()))];
const MB = 1048576, ITER_CAP = 64 * MB;

export async function repeat(o: Opts, say: (s: string) => void = console.log): Promise<number> {
  // each ends by itself once this process is gone, however that happened
  const busy = Array.from({ length: o.load ?? 0 }, () => Bun.spawn([process.execPath, "-e", `for (;;) { const t = Date.now(); while (Date.now() - t < 1000); try { process.kill(${process.pid}, 0); } catch { process.exit(0); } }`], { stdin: "ignore", stdout: "ignore", stderr: "ignore" }));
  if (busy.length) { process.env.APAD_TEST_HANG_MS ??= "900000"; process.env.APAD_TEST_LIMIT_X ??= "200"; } // a program can take a hundred times as long to start here
  try { return await rounds(o, say); } finally { for (const b of busy) b.kill("SIGKILL"); await Promise.all(busy.map((b) => b.exited)); }
}
async function rounds(o: Opts, say: (s: string) => void): Promise<number> {
  mkdirSync(o.out, { recursive: true });
  const t0 = Date.now(), summary: string[] = [];
  let failed = 0, ran = 0, used = 0, refused = "";
  for (let i = 1; i <= o.n; i++) {
    if (o.deadlineMin && Date.now() - t0 > o.deadlineMin * 60000) break;
    const dir = join(o.out, `iter-${String(i).padStart(2, "0")}`), log = join(dir, "output.log"), kept = join(dir, "kept");
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
    const budget = Math.max(0, Math.min(ITER_CAP, o.capMb * MB - used)); // this iteration's one budget, all kept copies together
    const stem = join(tmpdir(), "apad-t-"), pad = o.tempLength ? o.tempLength - stem.length - 6 : 0; // mkdtemp adds 6
    if (pad < 0) { say(`repeat: --temp-length ${o.tempLength} is shorter than this system's shortest (${stem.length + 6})`); return 2; }
    const runTmp = mkdtempSync(stem + "x".repeat(pad));
    const env = { ...process.env, APAD_TEST_KEEP_DIR: kept, APAD_TEST_KEEP_CAP_MB: String(budget / MB), APAD_SELFTEST_TMP: runTmp, TMPDIR: runTmp, TEMP: runTmp, TMP: runTmp, ...(o.late && { APAD_TEST_EVENTS_LATE_MS: "3000" }) } as Record<string, string>;
    const argv = [process.execPath, o.selftest, "-v", ...(o.only ? ["--only", o.only] : [])];
    const t = Date.now(), p = Bun.spawn(argv, { cwd: APAD_DIR, env, stdout: "pipe", stderr: "pipe" });
    let out = "", timedOut = false, left: number[] = [];
    const pump = async (s: ReadableStream<Uint8Array>) => { const d = new TextDecoder(); try { for await (const c of s) { const x = d.decode(c, { stream: true }); out += x; appendFileSync(log, x); } } catch {} };
    const pumps = Promise.all([pump(p.stdout), pump(p.stderr)]);
    const ended = await Promise.race([p.exited.then(() => true), Bun.sleep(o.iterationS * 1000).then(() => false)]);
    if (!ended) { // a hung run: end it and everything it started; programs it started may hold the output pipes open
      timedOut = true;
      const tree = [p.pid, ...descendants(p.pid)];
      killTree(p.pid, true);
      for (const q of tree) if (!(await waitExit(q, 10000))) left.push(q);
    }
    await Promise.race([pumps, Bun.sleep(timedOut ? 5000 : 60000)]); // the output, bounded: never wait on a pipe some leftover still holds
    const code = timedOut ? null : p.exitCode, secs = ((Date.now() - t) / 1000).toFixed(0);
    const cleanTmp = async () => { for (let k = 0; k < 10; k++) { try { rmSync(runTmp, { recursive: true, force: true }); return; } catch { await Bun.sleep(500); } } say(`repeat: iteration ${i}: its temp folder could not be removed (still in use?): ${runTmp}`); };
    if (code === 2) { refused = out.trim().split("\n").pop() ?? ""; await cleanTmp(); rmSync(dir, { recursive: true, force: true }); break; }
    ran++;
    if (code === 0) { await cleanTmp(); rmSync(dir, { recursive: true, force: true }); summary.push(`iteration ${i}: ok (${secs} s)`); say(summary[summary.length - 1]); continue; }
    failed++;
    keepTree(runTmp, join(kept, "selftest-temp"), { cap: budget, budgetRoot: kept }); // what exists of it, also after a timeout
    await cleanTmp();
    used += duOf(dir);
    const names = failNames(out);
    summary.push(`iteration ${i}: FAIL (${timedOut ? `timed out after ${o.iterationS} s${left.length ? `; still running after the kill: ${left.join(", ")}` : ""}` : `exit ${code}`}, ${secs} s)${names.length ? ` — ${names.join("; ")}` : ""}`); say(summary[summary.length - 1]);
  }
  if (refused) { say(`repeat: the selftest refused the selection: ${refused}`); writeFileSync(join(o.out, "summary.txt"), `refused: ${refused}\n`); return 2; }
  const line = `repeat: ${failed}/${o.n} failed${ran < o.n ? ` (${ran} of ${o.n} ran: the ${o.deadlineMin}-minute deadline came first)` : ""}${o.only ? ` — --only ${o.only}` : o.selftest.endsWith("ui-check.ts") ? ` — the browser checks${o.late ? ", each page connected late" : ""}` : " — the whole selftest"}${o.tempLength ? `, temp path of ${o.tempLength} characters` : ""}`;
  writeFileSync(join(o.out, "summary.txt"), [...summary, line].join("\n") + "\n");
  say(line);
  return failed || ran < o.n ? 1 : 0;
}

if (import.meta.main) {
  const o = parseArgs(process.argv.slice(2));
  if (typeof o === "string") { console.log(`repeat: ${o}`); process.exit(2); }
  process.exit(await repeat(o));
}
