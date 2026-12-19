// bun tools/repeat-run.ts [--only <phase>[,<phase>…]] [-n N] [--out DIR] [--cap-mb M] [--iteration-min M] [--deadline-min M]
//                         [--selftest FILE]
// The selftest's selection run N times (1-50, default 10) one after the other on this machine, never stopping at the
// first failure: a 1-in-6 failure becomes a number (.github/workflows/repeat.yml runs it on a hosted runner). Each
// iteration runs `bun <selftest> -v [--only …]` with APAD_TEST_KEEP_DIR set: on a failure the selftest keeps a bounded
// copy of its temp folder and the update test one of its own (tools/keep-tree.ts: logs and records first). A failing
// iteration keeps out/iter-NN/ — output.log (the whole output), kept/ — a passing one is removed. All kept copies
// together stay under --cap-mb (default 400). An iteration still running after --iteration-min (default 30) is stopped
// and counts as failed; no iteration starts after --deadline-min (default none): the run then says how many ran.
// Prints one line per iteration and `repeat: <failed>/<N> failed`; writes out/summary.txt. Exit 0 only when all N ran
// and passed; 1 otherwise; 2 on a wrong argument or when the selftest refuses the selection.
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { keepTree } from "./keep-tree";

const APAD_DIR = resolve(import.meta.dir, "..");
export type Opts = { only?: string; n: number; out: string; capMb: number; iterationMin: number; deadlineMin?: number; selftest: string };
/** the options; every unknown argument, an option without its value and a number out of range refused by name (CQ13) */
export function parseArgs(a: string[]): Opts | string {
  const o: Opts = { n: 10, out: join(process.cwd(), "repeat-out"), capMb: 400, iterationMin: 30, selftest: join(APAD_DIR, "server", "selftest.ts") };
  const num = (k: string, v: string, lo: number, hi: number) => { const x = Number(v); return /^\d+$/.test(v) && x >= lo && x <= hi ? x : `${k} must be a whole number from ${lo} to ${hi} (got ${JSON.stringify(v)})`; };
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    if (!["--only", "-n", "--out", "--cap-mb", "--iteration-min", "--deadline-min", "--selftest"].includes(k)) return `unknown argument ${JSON.stringify(k)} (use --only, -n, --out, --cap-mb, --iteration-min, --deadline-min, --selftest)`;
    const v = a[++i]; if (v === undefined || v.startsWith("-")) return `${k} needs a value`;
    if (k === "--only") { if (!/^[a-z0-9-]+(,[a-z0-9-]+)*$/.test(v)) return `--only takes phase names from \`./apad selftest --list\`, separated by commas (got ${JSON.stringify(v)})`; o.only = v; continue; }
    if (k === "--out") { o.out = resolve(v); continue; }
    if (k === "--selftest") { o.selftest = resolve(v); continue; }
    const r = num(k, v, k === "--cap-mb" ? 0 : 1, k === "-n" ? 50 : k === "--cap-mb" ? 4000 : 360); if (typeof r === "string") return r;
    if (k === "-n") o.n = r; else if (k === "--cap-mb") o.capMb = r; else if (k === "--iteration-min") o.iterationMin = r; else o.deadlineMin = r;
  }
  return o;
}
const failNames = (out: string) => [...new Set(out.split("\n").map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r$/, "")).filter((l) => l.startsWith("FAIL ")).map((l) => l.slice(5).split(" — ")[0].trim()))];
const du = (d: string): number => { let n = 0; try { for (const e of require("node:fs").readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? du(join(d, e.name)) : require("node:fs").lstatSync(join(d, e.name)).size; } catch {} return n; };

export async function repeat(o: Opts, say: (s: string) => void = console.log): Promise<number> {
  mkdirSync(o.out, { recursive: true });
  const t0 = Date.now(), summary: string[] = [];
  let failed = 0, ran = 0, used = 0, refused = "";
  for (let i = 1; i <= o.n; i++) {
    if (o.deadlineMin && Date.now() - t0 > o.deadlineMin * 60000) break;
    const dir = join(o.out, `iter-${String(i).padStart(2, "0")}`), log = join(dir, "output.log"), kept = join(dir, "kept");
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
    const left = Math.max(0, o.capMb - used / 1048576);
    const env = { ...process.env, APAD_TEST_KEEP_DIR: kept, APAD_TEST_KEEP_CAP_MB: String(Math.floor(Math.min(64, left))) } as Record<string, string>;
    const argv = [process.execPath, o.selftest, "-v", ...(o.only ? ["--only", o.only] : [])];
    const t = Date.now(), p = Bun.spawn(argv, { cwd: APAD_DIR, env, stdout: "pipe", stderr: "pipe" });
    let out = "", timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { p.kill(); } catch {} }, o.iterationMin * 60000);
    const pump = async (s: ReadableStream<Uint8Array>) => { const d = new TextDecoder(); for await (const c of s) { const x = d.decode(c, { stream: true }); out += x; appendFileSync(log, x); } };
    await Promise.all([pump(p.stdout), pump(p.stderr), p.exited]); clearTimeout(timer);
    const code = p.exitCode, secs = ((Date.now() - t) / 1000).toFixed(0);
    if (code === 2 && !timedOut) { refused = out.trim().split("\n").pop() ?? ""; rmSync(dir, { recursive: true, force: true }); break; }
    ran++;
    if (code === 0 && !timedOut) { rmSync(dir, { recursive: true, force: true }); summary.push(`iteration ${i}: ok (${secs} s)`); say(summary[summary.length - 1]); continue; }
    failed++;
    // a run stopped from outside leaves its temp folder and names it: keep a bounded copy of that too
    const leftTmp = out.match(/its temp folder is left for programs that may still use it: (.+)$/m)?.[1]?.trim();
    if (leftTmp && existsSync(leftTmp)) keepTree(leftTmp, join(kept, "selftest-temp-left"), { cap: Math.min(64, left) * 1048576 });
    used += du(dir);
    const names = failNames(out);
    summary.push(`iteration ${i}: FAIL (${timedOut ? `stopped after ${o.iterationMin} min` : `exit ${code}`}, ${secs} s)${names.length ? ` — ${names.join("; ")}` : ""}`); say(summary[summary.length - 1]);
  }
  if (refused) { say(`repeat: the selftest refused the selection: ${refused}`); writeFileSync(join(o.out, "summary.txt"), `refused: ${refused}\n`); return 2; }
  const line = `repeat: ${failed}/${o.n} failed${ran < o.n ? ` (${ran} of ${o.n} ran: the ${o.deadlineMin}-minute deadline came first)` : ""}${o.only ? ` — --only ${o.only}` : ""}`;
  writeFileSync(join(o.out, "summary.txt"), [...summary, line].join("\n") + "\n");
  say(line);
  return failed || ran < o.n ? 1 : 0;
}

if (import.meta.main) {
  const o = parseArgs(process.argv.slice(2));
  if (typeof o === "string") { console.log(`repeat: ${o}`); process.exit(2); }
  process.exit(await repeat(o));
}
