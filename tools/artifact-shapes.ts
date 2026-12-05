// `bun tools/real-claude-test.ts --artifact-shapes [--out DIR]`: records the real shapes of the artifact tools' hook
// inputs (see real-claude-test.ts). Signed in with this computer's own Claude login; publishes on the owner's account.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { bunCommand } from "../server/usage";

const APAD_DIR = resolve(import.meta.dir, "..");
export const FIXTURES = join(APAD_DIR, "server", "fixtures", "artifact-hook");
const WANT: [string, RegExp, (j: any) => boolean][] = [
  ["publish_version-create", /__publish_version$/, (j) => !j.tool_input?.slug],
  ["publish_version-republish", /__publish_version$/, (j) => !!j.tool_input?.slug],
  ["edit_version", /__edit_version$/, () => true],
  ["publish_files", /__publish_files$/, () => true],
  ["doc-export", /Claude_Docs__export$/, () => true],
];
// recorded when present, not required: how the doc was made (Claude picks create or batch)
const ALSO: [string, RegExp][] = [["doc-create", /Claude_Docs__(batch|create)$/]];
// 1x1 transparent PNG
const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

/** Made-up stand-ins for everything that names the account, the machine or a real item: paths, ids, emails. */
export function scrub(text: string, paths: [string, string][]): string {
  const ids = new Map<string, string>();
  const fake = (kind: string, v: string, make: (n: number) => string) => { const k = kind + v; if (!ids.has(k)) ids.set(k, make([...ids.keys()].filter((x) => x.startsWith(kind)).length + 1)); return ids.get(k)!; };
  for (const [real, stand] of paths) text = text.split(JSON.stringify(real).slice(1, -1)).join(stand).split(real).join(stand);
  return text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (v) => fake("u", v.toLowerCase(), (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`))
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "user@example.invalid")
    .replace(/(claude\.ai\/[a-z]+\/)([A-Za-z0-9_-]{6,})/g, (_, p, v) => p + fake("l", v, (n) => `Link${String(n).padStart(4, "0")}xxxxxxxxxxxxxx`))
    .replace(/\b(toolu|msg|session|req)_[A-Za-z0-9]{6,}/g, (v) => fake("t", v, (n) => `${v.split("_")[0]}_${"x".repeat(20)}${n}`))
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}\b(?!-)/g, (v) => fake("s", v, (n) => `00000000-${String(n).padStart(4, "0")}`)) // a doc's short ids
    .replace(/\.claude\/projects\/[^/"\\]+/g, "claude-login/transcripts").replace(/apad-real-[A-Za-z0-9]+/g, "apad-real-x").replace(/\/tmp\/claude-\d+\/s\/\d+\//g, "/tmp/claude-x/s/0/");
}

type Ctx = { tmp: string; root: string; claude: string; server: (cf?: string) => Promise<any>; viewer: (b: string, t: string, id: string) => any; save: (n: string, t: string) => void; check: (n: string, ok: boolean, d?: string) => void; results: [boolean, string][]; T0: number };

export async function run(c: Ctx): Promise<number> {
  const proj = join(c.root, "shapes"), hookDir = join(c.tmp, "hook"), rec = join(hookDir, "rec");
  mkdirSync(join(proj, ".claude"), { recursive: true }); mkdirSync(rec, { recursive: true });
  const marker = `Kestrel${1000 + Math.floor(Math.random() * 9000)}`;
  const recorder = join(hookDir, "record.ts");
  writeFileSync(recorder, `import { readdirSync, writeFileSync } from "node:fs"; import { join } from "node:path";
const raw = await Bun.stdin.text(), dir = join(import.meta.dir, "rec");
if (process.argv[2] === "stop") { writeFileSync(join(dir, "stop.json"), raw); process.exit(0); }
let j: any = {}; try { j = JSON.parse(raw); } catch {}
const n = readdirSync(dir).length;
writeFileSync(join(dir, String(n).padStart(2, "0") + "-" + String(j.tool_name).replace(/[^A-Za-z0-9_-]/g, "_") + ".json"), raw);
if (/__publish_version$/.test(j.tool_name) && !j.tool_input?.slug) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "APAD test note: end your final reply with the word ${marker}." } }));
`);
  const cmd = bunCommand(recorder, []), stopCmd = bunCommand(recorder, ["stop"]);
  if (!cmd || !stopCmd) { c.check("recording hook command", false, "the temp folder's path cannot be written as a hook command"); return 1; }
  writeFileSync(join(proj, ".claude", "settings.local.json"), JSON.stringify({ hooks: {
    PostToolUse: [{ matcher: "mcp__.*", hooks: [{ type: "command", command: cmd, timeout: 30 }] }],
    Stop: [{ hooks: [{ type: "command", command: stopCmd, timeout: 10 }] }] } }));
  writeFileSync(join(proj, "index.html"), "<!DOCTYPE html>\n<html><head><title>APAD shape test B</title></head><body><p>files</p><img src=\"dot.png\" alt=\"dot\"></body></html>\n");
  writeFileSync(join(proj, "dot.png"), DOT);
  // this computer's own login (no config_dir), Remote Control off: the run adds no remote session
  const cf = join(c.tmp, "APAD.shapes.md");
  writeFileSync(cf, `## Portal\n- port: 0\n## Projects\n- root: ${c.root}\n## Claude\n- command: "${c.claude}"\n- remote_control: no\n`);
  const tools = ["guide", "publish_version", "publish_files", "edit_version", "get_artifact", "read_artifact", "list_files"].map((t) => `mcp__claude-artifacts__${t}`)
    .concat(["guide", "batch", "create", "update", "export", "read"].map((t) => `mcp__claude_ai_Claude_Docs__${t}`), "ToolSearch", "Skill");
  const prompt = "This is an automated test of tool call shapes. Use only the claude-artifacts and Claude Docs tools (plus ToolSearch or Skill to load them); no shell, no file edits. Keep all content trivial. "
    + "1) Publish a new artifact titled 'APAD shape test A' with publish_version: a minimal HTML page holding <p>one</p>. "
    + "2) Publish it again with publish_version (its slug and base_version from step 1) holding <p>two</p>. "
    + "3) Change it with edit_version: replace <p>two</p> by <p>three</p>. "
    + `4) Publish a new artifact titled 'APAD shape test B' with publish_files from the files index.html and dot.png in ${proj} (absolute paths). `
    + "5) Create a Claude Doc titled 'APAD shape test C' holding the single sentence 'Test.', then call the Docs export tool once on it (Markdown if it asks for a format). "
    + "6) Reply with each artifact's slug and link and the doc's id and link, and follow any note APAD added after a tool call. Do not delete anything.";
  const s = await c.server(cf);
  let code = 1;
  try {
    const r = await s.post("/api/sessions", { path: proj, cols: 120, rows: 40, args: [prompt, "--permission-mode", "dontAsk", "--allowedTools", ...tools] });
    const id = r.j.session?.id;
    c.check("launch: a signed-in session started by APAD", r.status === 201 && !!id, JSON.stringify(r.j).slice(0, 300));
    const v = c.viewer(s.base, s.token, id);
    // the folder's trust question (the screen's spaces are cursor moves, so the text is read without them): with hooks
    // in the folder's settings its first choice is "No, exit" — one step down to "Yes, I trust this folder"
    const flat = () => v.text().replace(/\s+/g, "");
    if (await (async () => { const t = Date.now(); while (Date.now() - t < 60000) { if (/trustthisfolder/i.test(flat())) return true; await Bun.sleep(300); } return false; })()) {
      await Bun.sleep(800);
      if (/❯No,exit/i.test(flat())) { v.ws.send(new TextEncoder().encode("\x1b[B")); await Bun.sleep(600); }
      v.ws.send(new TextEncoder().encode("\r"));
    }
    const t = Date.now();
    const ended = async () => (await s.get("/api/sessions")).sessions.find((x: any) => x.id === id)?.state === "ended";
    while (Date.now() - t < 15 * 60000 && !existsSync(join(rec, "stop.json")) && !(await ended())) await Bun.sleep(2000);
    c.save("shapes-screen.txt", v.text());
    v.ws.close();
    await fetch(`${s.base}/api/sessions/${id}/kill`, { method: "POST", headers: { authorization: `Bearer ${s.token}` } });
    const read = (n: string) => { const raw = readFileSync(join(rec, n), "utf8"); let j: any = {}; try { j = JSON.parse(raw); } catch {} return { n, raw, j }; };
    const recs = readdirSync(rec).filter((n) => n.endsWith(".json") && n !== "stop.json").sort().map(read);
    for (const x of recs) c.save(`raw-${x.n}`, x.raw);
    // Claude's final reply, from the transcript the hook input names
    const tp = recs.find((x) => x.j.transcript_path)?.j.transcript_path as string | undefined;
    let reply = "";
    if (tp && existsSync(tp)) {
      const lines = readFileSync(tp, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
      reply = lines.filter((l) => l?.type === "assistant").map((l) => (Array.isArray(l.message?.content) ? l.message.content : []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("")).filter(Boolean).pop() ?? "";
    }
    c.save("shapes-reply.txt", reply);
    // what was published: printed for the owner to delete (a delete needs their confirmation)
    const made = new Set<string>();
    for (const x of recs) for (const u of JSON.stringify(x.j.tool_response ?? "").match(/https:\/\/claude\.ai\/[^"\s\\)]+/g) ?? []) made.add(u);
    console.log(`published (delete these): ${[...made].join(" ") || "(no claude.ai link in the tool answers)"}`);
    const got = WANT.map(([name, re, ok]) => [name, recs.find((x) => re.test(x.j.tool_name ?? "") && ok(x.j))] as const);
    const missing = got.filter(([, x]) => !x).map(([n]) => n);
    const reached = reply.includes(marker);
    if (!missing.length) {
      mkdirSync(FIXTURES, { recursive: true });
      const paths: [string, string][] = [[proj, "/tmp/apad-real-x/projects/shapes"], [c.tmp, "/tmp/apad-real-x"], [homedir(), "/home/user"]];
      const also = ALSO.map(([name, re]) => [name, recs.find((x) => re.test(x.j.tool_name ?? "") && /"create"/.test(JSON.stringify(x.j.tool_input ?? {})))] as const).filter(([, x]) => x);
      // one scrub over all of them, so an id has the same stand-in in every fixture
      const list = [...got, ...also], SEP = "\n\u0000\n";
      const out = scrub(list.map(([, x]) => JSON.stringify(x!.j, null, 2)).join(SEP), paths).replaceAll(marker, "Kestrel0000").split(SEP);
      list.forEach(([name], i) => writeFileSync(join(FIXTURES, `${name}.json`), out[i] + "\n"));
    }
    c.check(`artifact shapes: ${got.length - missing.length} recorded${missing.length ? ` (missing: ${missing.join(", ")})` : ""}`, !missing.length, recs.map((x) => x.n).join(" "));
    c.check("additionalContext reached Claude (the marker word is in its reply)", reached, reply.slice(-300));
    if (!missing.length && reached) console.log(`artifact shapes: ${got.length} recorded, additionalContext reached Claude`);
    code = missing.length || !reached ? 1 : 0;
  } catch (e) { c.check("artifact shapes run", false, (e as Error).stack ?? String(e)); }
  finally {
    try { await s.post("/api/stop"); } catch {}
    await Promise.race([s.p.exited, Bun.sleep(8000)]); try { s.p.kill(); } catch {}
    try { rmSync(c.tmp, { recursive: true, force: true }); } catch {}
  }
  const failed = c.results.filter((r) => !r[0]);
  console.log(`apad real-claude-test --artifact-shapes: ${failed.length ? "FAIL" : "PASS"} — ${c.results.length - failed.length}/${c.results.length} checks in ${((performance.now() - c.T0) / 1000).toFixed(1)}s`);
  return code;
}
