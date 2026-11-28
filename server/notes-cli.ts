// ./apad notes init [--id ID] [--address owner/name]... | sync [--local] | status — D101 private notes (developer
// command: the portal pages are owed, SPEC D101). One plain line per event; exit 1 when something was refused.
import { APAD_DIR } from "./layout";
import { init, status, sync } from "./notes";

const a = process.argv.slice(2), cmd = a[0];
const opt = (k: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
const all = (k: string) => a.flatMap((x, i) => (x === k && a[i + 1] ? [a[i + 1]] : []));
const ctx = { apad: APAD_DIR, out: (s: string) => console.log(s) };
let ok = true;
if (cmd === "init") ok = (await init(ctx, { id: opt("--id"), addresses: all("--address") })).ok;
else if (cmd === "sync") ok = (await sync(ctx, { local: a.includes("--local") })).ok;
else if (cmd === "status") { const r = status(ctx); for (const l of r.lines) console.log(l); ok = r.ok; }
else { console.log("usage: ./apad notes init [--id ID] [--address owner/name]... | sync [--local] | status"); process.exit(2); }
process.exit(ok ? 0 : 1);
