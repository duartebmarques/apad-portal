// Imported first by every tool that starts programs or runs long: `--help` (or `-h`) prints the tool's own usage, the
// comment at the top of its file, and ends before anything else of the tool runs. Phase `orphans` refuses one without it.
import { readFileSync } from "node:fs";
/** The comment a tool's file starts with, without its slashes. */
export const usageOf = (src: string): string => { const l = src.split(/\r?\n/), n = l.findIndex((x) => !x.startsWith("//")); return l.slice(0, n < 0 ? l.length : n).map((x) => x.replace(/^\/\/ ?/, "")).join("\n"); };
if (process.argv.slice(2).some((a) => a === "--help" || a === "-h")) { console.log(usageOf(readFileSync(Bun.main, "utf8"))); process.exit(0); }
