// bun tools/pty-probe.ts [--tries N] [--only <text>] [--json FILE]
// Counts typed lines that reach a program in a terminal damaged: how many of N numbered lines arrive without their first
// character, or changed in another way, per condition. One condition = a reader (below) × what happens just before the
// line is typed × the path (Bun's terminal directly, or APAD's server with two viewers). Each reader writes the bytes it
// got to a file, so nothing is judged from the screen. On APAD's path a preload writes down every terminal write of the
// server, so a loss is placed before or after it. Conditions run one after the other, the sessions of one in parallel.
// Opens no window. Made for Windows (agent/KNOWN_ISSUES.md, the first key typed after a resize); runs on Linux as a control.
// Exit 0 = measured (whatever the counts), 1 = a reader did not start, 2 = wrong argument.
import "./help";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { MSYS_SPARE_KEY, WIN, killTree, quietNetSelf, runsMsys } from "../server/os";
import { startTestServer } from "./test-server";

const APAD_DIR = resolve(import.meta.dir, "..");
const PAR = 5; // sessions at a time
const fwd = (p: string) => p.replace(/\\/g, "/");

// ---- the parts that run inside the terminal or the server ----
if (process.argv[2] === "--reader") { // native programs: raw | cooked | raw-child (raw, with Git Bash children in the same console)
  const [, , , mode, log, bash] = process.argv, fs = await import("node:fs");
  if (mode !== "cooked") process.stdin.setRawMode(true);
  if (mode === "raw-child") { // as a program that runs its commands through Git Bash does
    (async () => { for (;;) { const c = Bun.spawn([bash, "-c", "sleep 0.3"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" }); await c.exited; } })();
  }
  if (mode === "raw-child-tty") { // the child holds the console itself
    (async () => { for (;;) { const c = Bun.spawn([bash, "-c", "sleep 0.3"], { stdin: "inherit", stdout: "inherit", stderr: "inherit" }); await c.exited; } })();
  }
  process.stdin.on("data", (d: Buffer) => fs.appendFileSync(log, d));
  fs.writeFileSync(log + ".ready", "");
  await new Promise(() => {});
}

const arg = (k: string) => { const i = process.argv.indexOf(k); return i < 0 ? undefined : process.argv[i + 1]; };
const bad = process.argv.slice(2).find((a, i, all) => a.startsWith("--") ? !["--tries", "--only", "--json"].includes(a) : !(all[i - 1] ?? "").startsWith("--"));
const TRIES = Number(arg("--tries") ?? 100);
if (bad || !Number.isInteger(TRIES) || TRIES < 1 || TRIES > 5000) { console.log(`pty-probe: wrong argument ${bad ?? `--tries ${arg("--tries")}`} (use --tries 1-5000, --only <text>, --json <file>)`); process.exit(2); }
await quietNetSelf(); // D109: started directly, it moves into the private test network itself

const tmp = mkdtempSync(join(tmpdir(), "apad-probe-")), self = fwd(import.meta.path);
const bash = WIN ? [join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe")].find(existsSync) : "bash";
if (!bash) { console.log("pty-probe: Git Bash not found"); process.exit(1); }

type Reader = "bash read" | "bash raw" | "native raw" | "native cooked" | "native raw + bash children" | "native raw + bash children on the terminal" | "native raw, started by a bash script";
const READERS: Record<Reader, (log: string) => string[]> = {
  "bash read": (l) => [bash, script(`: > '${l}.ready'\nwhile IFS= read -r l; do printf '%s\\n' "$l" >> '${l}'; done`)],
  "bash raw": (l) => [bash, script(`stty raw -echo\n: > '${l}.ready'\nexec cat -u >> '${l}'`)],
  "native raw": (l) => [process.execPath, self, "--reader", "raw", l],
  "native cooked": (l) => [process.execPath, self, "--reader", "cooked", l],
  "native raw + bash children": (l) => [process.execPath, self, "--reader", "raw-child", l, bash],
  "native raw + bash children on the terminal": (l) => [process.execPath, self, "--reader", "raw-child-tty", l, bash],
  "native raw, started by a bash script": (l) => [bash, script(`'${fwd(process.execPath)}' '${self}' --reader raw '${l}'`)],
};
let n = 0;
const script = (s: string) => { const f = join(tmp, `r${++n}.sh`); writeFileSync(f, s); return fwd(f); };

/** what happens before the line; `spare`: the spare key event written after the resize, or in front of the line */
type Before = { resize?: boolean; waitMs?: number; spare?: "after" | "front" | "both" };
type Cond = { reader: Reader; before: Before; esc?: boolean; apad?: boolean };
const name = (c: Cond) => `${c.apad ? "APAD" : "direct"} | ${c.reader} | ${c.before.resize ? `resize, then ${c.before.waitMs} ms` : "no resize"}${c.before.spare ? `, spare key ${c.before.spare}` : ""}${c.esc ? " | Esc first, line 150 ms later" : ""}`;
const conds: Cond[] = [];
for (const reader of Object.keys(READERS) as Reader[]) {
  conds.push({ reader, before: {} });
  for (const waitMs of [0, 100, 500]) conds.push({ reader, before: { resize: true, waitMs } });
}
conds.push({ reader: "bash raw", before: { resize: true, waitMs: 100 }, esc: true }, { reader: "native raw", before: { resize: true, waitMs: 100 }, esc: true }, { reader: "bash raw", before: {}, esc: true });
if (WIN) for (const reader of ["bash read", "bash raw", "native raw", "native cooked", "native raw, started by a bash script"] as Reader[]) for (const spare of ["after", "front", "both"] as const) for (const waitMs of [0, 20, 100]) conds.push({ reader, before: { resize: true, waitMs, spare } });
for (const reader of ["bash read", "bash raw", "native raw", "native raw, started by a bash script"] as Reader[]) { conds.push({ reader, before: {}, apad: true }); for (const waitMs of [0, 100]) conds.push({ reader, before: { resize: true, waitMs }, apad: true }); }

interface Term { write(s: string): void; resize(c: number, r: number): void; end(): void; wrote?: () => string }
const until = async (f: () => boolean, ms: number) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) return false; await Bun.sleep(5); } return true; };
const read = (f: string) => { try { return readFileSync(f, "latin1"); } catch { return ""; } };

function direct(argv: string[]): Term {
  const p = Bun.spawn(argv, { env: { ...process.env, MSYSTEM: "MINGW64" } as any, terminal: { cols: 100, rows: 30, data(_t: unknown, b: Uint8Array) { if (Buffer.from(b).includes("\x1b[?9001h")) announced = true; else announced ??= false; } } } as any) as any;
  return { write: (s) => p.terminal.write(s), resize: (c, r) => p.terminal.resize(c, r), end: () => { killTree(p.pid, true); } };
}
async function throughApad(argv: string[], id: number): Promise<Term> {
  const d = join(tmp, `apad${id}`), proj = join(d, "root", "proj"), cfg = join(d, "cfg.md"), log = join(d, "wrote.log"), pre = join(d, "pre.ts");
  mkdirSync(proj, { recursive: true });
  writeFileSync(cfg, `## Portal\n- bind: 127.0.0.1\n- port: 0\n- access_token:\n## Projects\n- root: ${join(d, "root")}\n## Claude\n- command: ${argv.map((a) => a.includes(" ") ? `"${fwd(a)}"` : fwd(a)).join(" ")}\n`);
  writeFileSync(pre, `import { appendFileSync } from "node:fs"; const s = Bun.spawn; (Bun as any).spawn = (...a: any[]) => { const p = (s as any)(...a); const t = p.terminal; if (t) { const w = t.write.bind(t); t.write = (x: any) => { appendFileSync(${JSON.stringify(log)}, typeof x === "string" ? x : Buffer.from(x)); return w(x); }; } return p; };`);
  const srv = await startTestServer({ config: cfg, state: join(d, "state"), env: { ...process.env, BUN_OPTIONS: `--preload=${fwd(pre)}`, APAD_NO_FETCH: "1", APAD_PROBE_CAPS: "off", APAD_NO_STATUS_WINDOW: "1", APAD_NATIVE_USAGE: "off" } });
  const H = { authorization: `Bearer ${srv.token}`, "content-type": "application/json" };
  const r = await fetch(`${srv.base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ path: proj, cols: 100, rows: 30 }) });
  const s = (await r.json() as any).session; if (!s) { killTree(srv.proc.pid, true); throw new Error(`session: ${r.status}`); }
  const ws = [0, 1].map(() => new WebSocket(`${srv.base.replace("http", "ws")}/ws/${s.id}?token=${encodeURIComponent(srv.token)}`)); let turn = 0;
  await until(() => ws.every((w) => w.readyState === 1), 5000);
  return { // the two viewers take turns: one resizes, the same one types (as the window that was just opened does)
    write: (x) => ws[turn].send(new TextEncoder().encode(x)), resize: (c, rows) => { turn ^= 1; ws[turn].send(JSON.stringify({ type: "resize", cols: c, rows })); },
    end: () => { killTree(s.pid, true); killTree(srv.proc.pid, true); }, wrote: () => read(log),
  };
}

type Out = { cond: string; tries: number; first: number; other: number; notWritten: number; samples: string[]; ms: number };
let failed = 0, announced: boolean | null = null; // did the console ask for key events (mode 9001)?
async function series(c: Cond, tries: number, id: number, o: Out) {
  const log = fwd(join(tmp, `log${id}-${++n}`)), argv = READERS[c.reader](log);
  let t: Term; try { t = c.apad ? await throughApad(argv, ++n) : direct(argv); } catch (e) { failed++; o.samples.push(String(e)); return; }
  try {
    if (!await until(() => existsSync(log + ".ready"), 30000)) { failed++; o.samples.push("the reader did not start"); return; }
    await Bun.sleep(300);
    let seen = read(log).length;
    for (let i = 0; i < tries; i++) {
      const line = `abcdef${String(id * 1000 + i).padStart(5, "0")}`, end = /[\r\n]/;
      if (c.before.resize) {
        t.resize(90 + (i % 2) * 10, 30 - (i % 3));
        if (c.before.spare === "after" || c.before.spare === "both") t.write(MSYS_SPARE_KEY);
        if (c.before.waitMs) await Bun.sleep(c.before.waitMs);
        if (c.before.spare === "front" || c.before.spare === "both") t.write(MSYS_SPARE_KEY + (c.esc ? "\x1b" : line + "\r")); else t.write(c.esc ? "\x1b" : line + "\r");
      } else t.write(c.esc ? "\x1b" : line + "\r");
      if (c.esc) { await Bun.sleep(150); t.write(line + "\r"); }
      await until(() => end.test(read(log).slice(seen)), 3000);
      await Bun.sleep(20 + (i % 7) * 5);
      const got = read(log).slice(seen).replace(/[\r\n]+$/, ""), want = (c.esc ? "\x1b" : "") + line; seen = read(log).length;
      o.tries++;
      if (got === want) continue;
      if (got === want.slice(1)) o.first++; else o.other++;
      if (t.wrote && !t.wrote().includes(want + "\r")) o.notWritten++;
      if (o.samples.length < 4) o.samples.push(JSON.stringify(got));
    }
  } finally { t.end(); }
}

const outs: Out[] = [], pick = arg("--only");
console.log(`pty-probe: Bun ${Bun.version}, ${process.platform} ${(await import("node:os")).release()}, ${TRIES} tries per condition; MSYS found for Git Bash: ${runsMsys([bash])}`);
if (WIN) console.log(Bun.spawnSync([bash, "-c", "uname -r"]).stdout.toString().trim());
for (const c of conds) {
  if (pick && !name(c).includes(pick)) continue;
  const o: Out = { cond: name(c), tries: 0, first: 0, other: 0, notWritten: 0, samples: [], ms: 0 }, t0 = Date.now();
  await Promise.all(Array.from({ length: PAR }, (_, i) => series(c, Math.ceil(TRIES / PAR), i + 1, o)));
  o.ms = Date.now() - t0; outs.push(o);
  console.log(`${o.cond}: first character lost ${o.first}/${o.tries}, other damage ${o.other}${c.apad ? `, not written by APAD ${o.notWritten}` : ""} (${(o.ms / 1000).toFixed(0)} s)${o.samples.length ? " e.g. " + o.samples.join(" ") : ""}`);
}
console.log(`the console asked for key events (mode 9001): ${announced ?? "not seen (no direct condition ran)"}`);
if (arg("--json")) { mkdirSync(dirname(resolve(arg("--json")!)), { recursive: true }); writeFileSync(arg("--json")!, JSON.stringify(outs, null, 1)); }
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
