// A free TCP port for a test server that must be told its port in advance (a settings file's `port:`).
// Never a port of the system's own range for "any free port" (port 0: Linux from 32768, Windows from 49152):
// one picked that way and released is handed to the next server started with port 0 — under load another
// test's server takes it before ours binds it (EADDRINUSE on Linux; on Windows both bind and requests go
// to the one that later stops: ECONNREFUSED). Below 32768 only a server told that number can take it.
// Several test processes run at once: each port is claimed once per run as a folder in APAD_TEST_PORT_DIR
// (the selftest's scratch, inherited by the tests it starts), so two of them never pick the same one.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BROWSER_REFUSES } from "../server/os";

// D109: in the private test network (Android's Linux terminal) the system's range is 600–1023 and the forwarder
// skips ports below 1024: these then come from below that range
const [LOW, HIGH] = process.env.APAD_QUIET_NET ? [100, 600] : [20000, 32000];
const mine = new Set<number>();

export function testPort(): number {
  const dir = process.env.APAD_TEST_PORT_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 500; i++) {
    const p = LOW + Math.floor(Math.random() * (HIGH - LOW));
    if (mine.has(p) || BROWSER_REFUSES.includes(p)) continue;
    mine.add(p);
    if (dir) { try { mkdirSync(join(dir, String(p))); } catch { continue; } } // claimed by another test process
    try { const l = Bun.listen({ hostname: "127.0.0.1", port: p, socket: { data() {} } }); l.stop(true); return p; }
    catch { /* in use by a program of this computer, or reserved by the system: another one */ }
  }
  throw new Error(`no free port between ${LOW} and ${HIGH} for a test server`);
}
