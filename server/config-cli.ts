// ./apad config show | set <key> <value…>   (used by the Settings helper; never shows or writes secrets)
// show = the settings (PERSONAL/APAD.config.md, D60) with every secret replaced by "set/not set (ends …abcd)";
// set = one non-secret key in place.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { APAD_DIR, KNOWN, loadConfig, redactedConfig, SECRET_KEYS, setConfigValues } from "./config";
import { ensurePersonal, where } from "./layout";

const argv = process.argv.slice(2), ci = argv.indexOf("--config");
// The Settings helper works only on this folder's own settings — never on a file it names itself
if (ci >= 0 && process.env.APAD_SESSION_KIND === "helper") { console.log("config: refused — the Settings helper works only on this APAD's own settings (no --config)"); process.exit(1); }
const path = ci >= 0 ? resolve(process.cwd(), argv[ci + 1]) : where().config;
const args = ci >= 0 ? argv.filter((_, i) => i !== ci && i !== ci + 1) : argv;
if (args[0] === "show") { console.log(redactedConfig(path)); process.exit(0); }
// the format and the meaning of every key (the helper cannot read files of the APAD folder: it works in PERSONAL/work)
if (args[0] === "example") { process.stdout.write(readFileSync(join(APAD_DIR, "APAD.config.example.md"), "utf8")); process.exit(0); }
if (args[0] === "set" && args[1]) {
  const key = args[1].toLowerCase(), values = args.slice(2);
  if (key in SECRET_KEYS || key === "token" || key === "oauth_token" || key === "api_key" || key === "access_token")
    { console.log(`config set: refused — ${key} is a secret; the user sets it in the portal (APAD menu → Sign-in & secrets)`); process.exit(1); }
  if (key === "penpot_url") { console.log("config set: refused — the Penpot token goes to this address, so only the user sets it (APAD menu → Settings → More settings)"); process.exit(1); }
  if (!Object.values(KNOWN).flat().includes(key)) { console.log(`config set: unknown key "${key}"`); process.exit(1); }
  if (values.length > 1 && key !== "root" && key !== "new_projects_root") { console.log(`config set: ${key} takes one value`); process.exit(1); }
  if (ci < 0) { const e = ensurePersonal(); if (e) { console.log(`config set: FAIL — ${e}`); process.exit(1); } }
  setConfigValues(path, key, values.length ? values : null);
  const c = loadConfig(path);
  console.log(c.errors.length ? `config set: saved, but the config now has errors: ${c.errors.join("; ")}` : `config set: ${key} saved`);
  process.exit(c.errors.length ? 1 : 0);
}
console.log("usage: ./apad config show | example | set <key> <value…>"); process.exit(2);
