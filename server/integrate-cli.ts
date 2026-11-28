// R15: the plain steps of an integration as a visible portal task (the server starts it with a fixed argv; the
// request itself is in the record the server wrote — nothing from the user is on this command line).
// bun server/integrate-cli.ts prepare --config F --state D --id <16 hex>
// The GitHub token is read here from the settings file and reaches only the one git process (its environment).
import { readFileSync } from "node:fs";
import { parseConfigText } from "./config";
import { ID_RE, prepare } from "./integrate";
import { playbookDir } from "./playbook";

const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const [cmd, conf, state, id] = [a[0], opt("--config"), opt("--state"), opt("--id")];
if (cmd !== "prepare" || !conf || !state || !id || !ID_RE.test(id)) { console.error("usage: integrate-cli.ts prepare --config F --state D --id <id>"); process.exit(2); }
let kv = new Map<string, { v: string }[]>(); try { kv = parseConfigText(readFileSync(conf, "utf8")) as any; } catch {}
const val = (k: string) => (kv.get(k) ?? []).map((e) => e.v).filter(Boolean)[0] ?? "";
const r = await prepare(state, id, playbookDir(), { token: val("github.token") || undefined, ghUser: val("github.user") || undefined });
if (!r) { console.error("This integration is not known any more."); process.exit(2); }
process.exit(r.state === "ready" ? 0 : 1);
