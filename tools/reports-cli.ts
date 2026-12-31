// ./apad reports list | show <ref> | label <ref> <state> [--close] [--reason TEXT] | close <ref> --commit <sha>
//                | comment <ref> --text-file <file> [--yes <code>]
// SPEC D123 (g): developer and agent tooling (tools/reports-dev.ts). One plain line per event; exit 1 on a refusal,
// 2 on a usage error. Every argument it does not know is refused before anything is asked of GitHub.
import * as D from "./reports-dev";
import { quietNetSelf } from "../server/os";
await quietNetSelf({ internet: true, anywhere: true }); // D109: started directly, it moves into the private test network itself; an installed APAD gets its own refusal

const USAGE = "usage: ./apad reports list | show <ref> | label <ref> confirmed|cannot-reproduce|not-apad|withdrawn [--close] [--reason TEXT] | close <ref> --commit <sha> | comment <ref> --text-file <file> [--yes <code>]   (ref: 12, apad#12 or playbook#12)";
const a = process.argv.slice(2), cmd = a[0];
const usage = (why: string): never => { console.log(`reports: ${why}\n${USAGE}`); process.exit(2); };
/** positional arguments, and the options each command takes (a value each, or a flag) */
function parse(pos: number, valued: string[], flags: string[]) {
  const p: string[] = [], o: Record<string, string> = {}, f = new Set<string>();
  for (let i = 1; i < a.length; i++) {
    if (valued.includes(a[i])) { if (a[i + 1] === undefined || a[i + 1].startsWith("--")) usage(`${a[i]} needs a value`); o[a[i]] = a[++i]; }
    else if (flags.includes(a[i])) f.add(a[i]);
    else if (a[i].startsWith("-")) usage(`unknown option ${JSON.stringify(a[i].slice(0, 40))}`);
    else p.push(a[i]);
  }
  if (p.length !== pos) usage(`${cmd} takes ${pos} argument${pos === 1 ? "" : "s"}`);
  return { p, o, f };
}
let out: D.Out;
if (cmd === "list") { parse(0, [], []); out = await D.list(); }
else if (cmd === "show") { const x = parse(1, [], []); out = await D.show(x.p[0]); }
else if (cmd === "label") { const x = parse(2, ["--reason"], ["--close"]); out = await D.label(x.p[0], x.p[1], { close: x.f.has("--close"), reason: x.o["--reason"] }); }
else if (cmd === "close") { const x = parse(1, ["--commit"], []); out = await D.close(x.p[0], x.o["--commit"]); }
else if (cmd === "comment") { const x = parse(1, ["--text-file", "--yes"], []); out = await D.comment(x.p[0], x.o["--text-file"], x.o["--yes"]); }
else usage(cmd ? `unknown command ${JSON.stringify(cmd.slice(0, 40))}` : "a command is needed");
for (const l of out!.lines) console.log(l);
process.exit(out!.code);
