// startTestServer(o) — the one way a test, the selftest too, starts APAD's server (server/main.ts) and learns its address. It waits for
// the login address in the state folder's `url` file, and gives it, or throws TestServerError naming why: the server
// ended (its code and last lines), or no address in time. The time limit leaves out the time this process itself was
// stalled (a loaded hosted Windows runner freezes it for tens of seconds): such a stall says nothing about the server.
// So a caller never holds an address that was not there. `mayEnd`: for a server that is meant to end by itself; `up` is
// then false when it ended before giving an address. The selftest's ci-tools phase refuses a test tool that starts
// server/main.ts any other way. It refuses, before anything starts, a server that would take the user's port (7717) and,
// on Android's Linux terminal, inside the private test network any of 1024 and above, outside it every one of a program
// that never asked for the private test network (D109): `portProblem`. The server never outlives this process, however that ends (tools/test-guard.ts).
import { readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadConfig, resolvePath } from "../server/config";
import { testNet, type TestNet } from "../server/os";
import { tie } from "./test-guard";

const APAD_DIR = resolve(import.meta.dir, "..");
let stalled = 0;
{ let last = performance.now(); (setInterval(() => { const n = performance.now(); if (n - last > 300) stalled += n - last - 100; last = n; }, 100) as any).unref?.(); }
/** ms this process has been stalled since it loaded this module (its event loop held up for more than 300 ms at a time) */
export const stalledMs = () => stalled;

export class TestServerError extends Error { constructor(m: string) { super(m); this.name = "TestServerError"; } }
export interface TestServer { proc: Bun.Subprocess; up: boolean; base: string; token: string; url: string; log: () => string }
export interface TestServerOptions {
  config: string; state: string; env: Record<string, string | undefined>; args?: string[];
  /** the APAD folder whose server starts (default: this one) */
  apad?: string; cwd?: string; mayEnd?: boolean;
  /** the file mode mask it starts with (not on Windows) */
  umask?: string;
  /** the limit, stalls left out (default 45 s on Windows, 20 s elsewhere) */
  ms?: number;
  /** told the process as soon as it exists (a caller's clean-up list), and every piece of its output */
  onProc?: (p: Bun.Subprocess) => void; onLog?: (t: string) => void;
}
/** Why a server with these options may not start, or "": the port it would listen on, found as server/main.ts finds it.
 *  Only inside the private test network has a test ports below 1024 to use: there 1024 and above is refused, elsewhere and
 *  where `quietNetSelf` decided to run as it is only 7717, and outside without having asked every start, for port 0 too. */
export function portProblem(o: Pick<TestServerOptions, "config" | "state" | "args" | "cwd">, net: TestNet = testNet()): string {
  if (net === "outside") return "the test server was not started: this program runs outside the private test network, so the phone would be asked about its port, whichever it is. Run it with `./apad testnet <command…>`, or write `await quietNetSelf();` (server/os.ts) at its top";
  const args = o.args ?? [], i = args.indexOf("--port"), given = i >= 0 ? args[i + 1] : undefined, file = resolvePath(o.config, o.cwd ?? process.cwd());
  let port: number, from = "--port";
  if (given !== undefined) { if (!/^\d+$/.test(given) || Number(given) > 65535) return ""; port = Number(given); } // such a server ends by itself
  else {
    const c = loadConfig(file), safe = args.includes("--safe"), wrong = c.errors.some((e) => /port "/.test(e)); from = `the settings file ${file}`;
    if (wrong && !safe) return ""; // this one too; --safe starts it all the same, on the default port
    port = wrong ? loadConfig(null).port : c.port;
    if (safe && c.errors.some((e) => /cannot read/.test(e))) { try { const last = Number(readFileSync(join(o.state, "last-port"), "utf8")); if (last > 0 && last < 65536) { port = last; from = "the last port in its state folder"; } } catch {} }
  }
  if (port !== 7717 && !(net === "inside" && port >= 1024)) return "";
  return `the test server was not started: it would listen on port ${port} (by ${from})${port === 7717 ? ", the port of the user's own APAD and the one of settings that name none" : ", which the phone would be asked about"}. Write \`port: 0\` under [portal] in ${file}, or pass --port 0`;
}
export async function startTestServer(o: TestServerOptions): Promise<TestServer> {
  const no = portProblem(o); if (no) throw new TestServerError(no);
  const file = join(o.state, "url"), ms = o.ms ?? (process.platform === "win32" ? 45000 : 20000);
  rmSync(file, { force: true }); // an earlier server's address is not this one's
  const argv = [process.execPath, join(o.apad ?? APAD_DIR, "server", "main.ts"), "--config", o.config, "--state", o.state, ...(o.args ?? [])];
  tie("server", o.state);
  const proc = Bun.spawn(o.umask ? ["sh", "-c", `umask ${o.umask}; exec "$@"`, "sh", ...argv] : argv,
    { env: o.env, ...(o.cwd ? { cwd: o.cwd } : {}), stdout: "pipe", stderr: "pipe", stdin: "ignore", windowsHide: true } as any);
  o.onProc?.(proc);
  let log = "";
  for (const s of [proc.stdout, proc.stderr]) void (async () => { const d = new TextDecoder(); try { for await (const c of s as any) { const t = d.decode(c, { stream: true }); log = (log + t).slice(-20000); o.onLog?.(t); } } catch {} })();
  const t0 = Date.now(), s0 = stalled, read = () => { try { return readFileSync(file, "utf8").trim().match(/^(http:\/\/[^/]+)\/\?token=(\S+)$/); } catch { return null; } };
  let m = read();
  while (!m && proc.exitCode === null && proc.signalCode === null && Date.now() - t0 - (stalled - s0) < ms) { await Bun.sleep(100); m = read(); }
  const took = `${Date.now() - t0} ms, ${Math.round(stalled - s0)} ms of it this process stalled`;
  if (m) return { proc, up: true, base: m[1], token: decodeURIComponent(m[2]), url: m[0], log: () => log };
  const ended = proc.exitCode !== null || proc.signalCode !== null;
  if (ended) await Bun.sleep(200); // its last lines
  if (ended && o.mayEnd) return { proc, up: false, base: "", token: "", url: "", log: () => log };
  if (!ended) proc.kill("SIGKILL");
  throw new TestServerError(`the test server ${ended ? `ended with code ${proc.exitCode ?? proc.signalCode} before it gave its address` : "gave no address in time"} (${took}; state ${o.state}): ${log.trim().slice(-600) || "it printed nothing"}`);
}

/** An answer's own content; of work the server does apart (202 with a job's id, server/main.ts startJob): asked for until it is done. */
export async function finished(r: Response, headers: Record<string, string>): Promise<{ status: number; j: any }> {
  let status = r.status, j: any = await r.json().catch(() => ({})); const id = status === 202 ? j.job : "";
  while (id && (j.job || j.running)) { await Bun.sleep(100); const q = await fetch(`${new URL(r.url).origin}/api/job?id=${id}`, { headers }); status = q.status; j = await q.json(); }
  return { status, j };
}

/** Not through startTestServer, each with its reason. */
const BY_HAND: Record<string, string> = {
  "launch-test.ts": "another Bun, no pipes, and a server that its stand-in window may stop at once: the window is the subject",
  "window-real-test.ts": "the real status window is the subject: only the process is watched, no address is used",
};
/** Test tools (name → source) that start server/main.ts by hand instead of through startTestServer: `file:line`. */
export function handMadeServerStarts(files: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [name, src] of Object.entries(files)) {
    if (name === "test-server.ts" || name in BY_HAND) continue;
    for (const m of src.matchAll(/\bspawn(?:Sync)?\(\s*\[[^\]]*?["'`](?:server[\\/])?main\.ts["'`]/g)) out.push(`${name}:${src.slice(0, m.index).split("\n").length}`);
  }
  return out;
}
