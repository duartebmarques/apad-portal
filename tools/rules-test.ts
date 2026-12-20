// bun tools/rules-test.ts [-v] — SPEC D126, both systems, headless, ~1 s: the limits of the files every session loads
// (tools/doc-limits.ts) on this checkout and on planted faults, and the text the Explore and Plan helpers get.
// One line per check; selftest phase `rules` reads them.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { docProblems, PRIVATE_RULES, PRIVATE_RULES_CAP, RULES, RULES_CAP, TOOL_LINE_CAP, TOOLS } from "./doc-limits";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const APAD_DIR = resolve(import.meta.dir, "..");
const verbose = process.argv.includes("-v");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} rules: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1500)}` : ""}`); };
const own = (rel: string) => { try { return readFileSync(join(APAD_DIR, rel), "utf8"); } catch { return null; } };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-rules-test-")));
try {
  const real = docProblems(own);
  check("this checkout's rules files and tool list are within their limits, and CLAUDE.md imports both rules files", real.length === 0, real.join(" | "));
  const R = "# RULES — x\n- allowed: a\n- RU1 WHEN a -> b.\n", C = `x @${RULES} y\n@${PRIVATE_RULES} z\n`;
  const probs = (o: Record<string, string | null>) => docProblems((rel) => ({ [RULES]: R, "CLAUDE.md": C, ...o } as any)[rel] ?? null);
  const fill = (n: number, t = R) => t + `- WHEN a -> ${"b".repeat(n - Buffer.byteLength(t) - 13)}\n`;
  const at = fill(RULES_CAP), over = fill(RULES_CAP + 1), pat = fill(PRIVATE_RULES_CAP), pover = fill(PRIVATE_RULES_CAP + 1);
  check("exactly 2,000 and 1,000 bytes pass; one byte more is named; CRLF line ends do not count; no private file is fine",
    Buffer.byteLength(at) === 2000 && Buffer.byteLength(pover) === 1001 && !probs({ [RULES]: at, [PRIVATE_RULES]: pat }).length && !probs({ [RULES]: at.replace(/\n/g, "\r\n") }).length && !probs({}).length
    && /agent\/RULES\.md has 2001 bytes, the limit is 2000/.test(probs({ [RULES]: over }).join()) && /agent\/private\/RULES\.md has 1001 bytes, the limit is 1000/.test(probs({ [PRIVATE_RULES]: pover }).join()), JSON.stringify([probs({ [RULES]: at, [PRIVATE_RULES]: pat }), probs({ [RULES]: over }), probs({ [PRIVATE_RULES]: pover })]));
  const faults = { gone: probs({ [RULES]: null }), head: probs({ [RULES]: R.replace("# RULES — x", "# Our rules") }), prose: probs({ [RULES]: R + "Be careful.\n" }), quoted: probs({ "CLAUDE.md": C.replace(`@${RULES}`, `\`@${RULES}\``) }), noPrivate: probs({ "CLAUDE.md": `@${RULES}\n` }) };
  check("a missing file, another first line, a line that is no rule, an import in backticks (Claude Code reads it as text) and a missing import are each named",
    /is missing/.test(faults.gone[0]) && /:1 is not the playbook's first line/.test(faults.head.join()) && /RULES\.md:4 is not/.test(faults.prose.join()) && /does not import @agent\/RULES\.md/.test(faults.quoted.join()) && /does not import @agent\/private\/RULES\.md/.test(faults.noPrivate.join()), JSON.stringify(faults));
  const line = (n: number) => "# TOOLS\n- " + "é".repeat(n - 2) + "\n";
  const t = { at: probs({ [TOOLS]: line(TOOL_LINE_CAP) }), over: probs({ [TOOLS]: line(TOOL_LINE_CAP + 1) }), gone: probs({ [TOOLS]: "- x: `agent/tools/none.md`\n" }), there: probs({ [TOOLS]: "- x: `agent/tools/a.md`\n", "agent/tools/a.md": "detail\n" }) };
  check("the tool list: a line of 400 characters passes, 401 is named with its line; a detail file that does not exist is named",
    !t.at.length && !t.there.length && /agent\/TOOLS\.md:2 has 401 characters, the limit is 400/.test(t.over.join()) && /TOOLS\.md:1 names agent\/tools\/none\.md, which does not exist/.test(t.gone.join()), JSON.stringify(t));
  // the helpers without CLAUDE.md: the hook's answer in a copy with and without private rules
  const copy = join(base, "copy"); mkdirSync(join(copy, "agent", "private"), { recursive: true });
  for (const d of ["server", "tools"]) cpSync(join(APAD_DIR, d), join(copy, d), { recursive: true, filter: (f) => !/[\\/]fixtures$/.test(f) });
  const hook = async () => { const p = Bun.spawn([process.execPath, join(copy, "server", "cli.ts"), "__rules"], { stdin: new TextEncoder().encode('{"hook_event_name":"SubagentStart","agent_type":"Explore"}'), stdout: "pipe", stderr: "pipe" }); const o = await new Response(p.stdout).text(); return { code: await p.exited, o }; };
  const none = await hook(); writeFileSync(join(copy, RULES), R); const one = await hook(); writeFileSync(join(copy, PRIVATE_RULES), "# private\n- WHEN here -> this.\n"); const two = await hook();
  const ctx = (o: string) => { try { const h = JSON.parse(o).hookSpecificOutput; return h.hookEventName === "SubagentStart" ? h.additionalContext : ""; } catch { return ""; } };
  check("the helper hook gives both rules files as SubagentStart context, the tracked one alone when there is no private one, and nothing when there is none",
    none.code === 0 && none.o === "" && ctx(one.o) === R.trim() && ctx(two.o) === `${R.trim()}\n\n# private\n- WHEN here -> this.`, JSON.stringify({ none, one, two }));
  let h: any; try { h = JSON.parse(own(".claude/settings.json") ?? "").hooks.SubagentStart[0]; } catch {}
  check("the development folder's settings run that hook for Explore and Plan, the two built-in helpers that get no CLAUDE.md", h?.matcher === "Explore|Plan" && /apad" __rules$/.test(h.hooks[0].command), JSON.stringify(h));
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally { rmSync(base, { recursive: true, force: true }); }
const bad = results.filter((x) => !x).length;
console.log(`rules-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
