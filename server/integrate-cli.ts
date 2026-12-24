// R15: the plain steps of an integration as a visible portal task (the server starts it with a fixed argv; the
// request itself is in the record the server wrote — nothing from the user is on this command line).
// bun server/integrate-cli.ts prepare --config F --state D [--backups B] --id <16 hex>
// The GitHub sign-in (the token of the settings file, else the GitHub CLI's login) is read here and reaches only the one
// git process (its environment).
import { readFileSync } from "node:fs";
import { parseConfigText } from "./config";
import { ID_RE, prepare } from "./integrate";
import { playbookDir } from "./playbook";
import { ProjectUpdates } from "./projectupdate";
import { join } from "node:path";
import { where } from "./layout";
import { signIn } from "./github";
import { compared, usable } from "./ghaccount";
import { guardCli } from "./release";
import { inTestRun, testSwitch } from "./testswitch";

const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const [cmd, conf, state, id] = [a[0], opt("--config"), opt("--state"), opt("--id")];
if (cmd !== "prepare" || !conf || !state || !id || !ID_RE.test(id)) { console.error("usage: integrate-cli.ts prepare --config F --state D --id <id>"); process.exit(2); }
let kv = new Map<string, { v: string }[]>(); try { kv = parseConfigText(readFileSync(conf, "utf8")) as any; } catch {}
const val = (k: string) => (kv.get(k) ?? []).map((e) => e.v).filter(Boolean)[0] ?? "";
// D124: a folder already set up gets its rules files updated (safe changes, backup, one commit), never an adoption
const updates = new ProjectUpdates({ state, backups: opt("--backups") ?? join(where().backups, "project-updates"), pb: playbookDir });
const gh = testSwitch("APAD_TEST_GH"), TEST_GH = gh && gh !== "none" ? [gh] : inTestRun() ? null : undefined; // a test never uses this computer's login
guardCli(compared(state)); // only the account the server compared
const r = await prepare(state, id, playbookDir(), { token: signIn(usable(state, val("github.token")), TEST_GH)?.token, ghUser: val("github.user") || undefined, updates });
if (!r) { console.error("This integration is not known any more."); process.exit(2); }
process.exit(r.state === "ready" ? 0 : 1);
