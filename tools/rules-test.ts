// bun tools/rules-test.ts [-v] — SPEC D126, both systems, headless, ~1 s: the limits of the files every session loads
// (tools/doc-limits.ts) on this checkout and on planted faults, and the text the Explore and Plan helpers get.
// One line per check; selftest phase `rules` reads them.
import "./help";
import { checker } from "./suite";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { docProblems, isDoc, JUDGED, PRIVATE_RULES, PRIVATE_RULES_CAP, RULES, RULES_CAP, SPEC, SPEC_DIR, SPEC_LINE_CAP, TOOL_LINE_CAP, TOOLS } from "./doc-limits";
import { PICTURE_CAP, PICTURE_DIR, pictureFileProblems, PICTURES } from "./pictures";
import { hintHeadings } from "./release-notes";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const APAD_DIR = resolve(import.meta.dir, "..");
const results: boolean[] = [];
const check = checker("rules", results);
const own = (rel: string) => { try { return readFileSync(join(APAD_DIR, rel), "utf8"); } catch { return null; } };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-rules-test-")));
try {
  const real = docProblems(own);
  check("this checkout's documents pass everything the selftest asks of them: rules files, tool list, imports, front page, newest release notes", real.length === 0, real.join(" | "));
  const R = "# RULES — x\n- allowed: a\n- RU1 WHEN a -> b.\n", C = `x @${RULES} y\n@${PRIVATE_RULES} z\n`;
  const pics = Object.keys(PICTURES).map((f) => `<img src="${PICTURE_DIR}/${f}" alt="${"what is seen ".repeat(4)}">\n`).join("") + "They show sample data.\n";
  const F = `# x\n${pics}${hintHeadings().map((h) => `## ${h}\n`).join("")}## For developers\n./apad start\n`, N = "# log\n\n## APAD next\nOne sentence.\n\n### After updating\nNothing to do.\n";
  const probs = (o: Record<string, string | null>) => docProblems((rel) => ({ [RULES]: R, "CLAUDE.md": C, "README.md": F, "CHANGELOG.md": N, ...o } as any)[rel] ?? null);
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
  const p = { front: probs({ "README.md": F.replace("# x", "# x\nopen a terminal") }), heading: probs({ "README.md": `# x\n${pics}` }), notes: probs({ "CHANGELOG.md": N.replace("One sentence.", "One sentence about the selftest.") }), none: probs({ "CHANGELOG.md": "# log\n" }) };
  check("a front page that tells users to open a terminal or lacks a heading the release page names, and release notes with a word of the team's work or no section, are each named",
    /README\.md:2: open a terminal/.test(p.front.join()) && hintHeadings().length > 0 && p.heading.length === hintHeadings().length && /CHANGELOG\.md line 4: "selftest"/.test(p.notes.join()) && /has no section/.test(p.none.join()), JSON.stringify(p));
  { const dir = join(APAD_DIR, PICTURE_DIR), names = (() => { try { return readdirSync(dir); } catch { return []; } })(), now = pictureFileProblems((n) => { try { return readFileSync(join(dir, n)); } catch { return null; } }, names);
    check("the front page's pictures are there, are PNG files and stay under the size limit, and nothing else lies beside them", !now.length, now.join(" | "));
    const png = (n: number) => { const b = Buffer.alloc(n); b.write("\x89PNG\r\n\x1a\n", "latin1"); return b; }, all = Object.keys(PICTURES), f = (get: (n: string) => Uint8Array | null, more: string[] = []) => pictureFileProblems(get, [...all, ...more]);
    const t = { fine: f(() => png(PICTURE_CAP)), big: f(() => png(PICTURE_CAP + 1)), gone: f(() => null), other: f(() => Buffer.from("GIF89a...")), stray: f(() => png(9), ["old.png"]),
      hidden: probs({ "README.md": F.replace(pics, "") }), noAlt: probs({ "README.md": F.replace(/alt="[^"]*"/, 'alt="APAD"') }), noNote: probs({ "README.md": F.replace("sample data", "APAD") }), unlisted: probs({ "README.md": F.replace("They show", '<img src="x.png">\nThey show') }) };
    check("a picture that is missing, too big, no PNG or one too many, not shown on the front page, without alt text, without the line on sample data or not listed is each named",
      !t.fine.length && t.big.length === all.length && /the limit is/.test(t.big[0]) && t.gone.length === all.length && /is missing/.test(t.gone[0]) && /not a PNG/.test(t.other[0]) && t.stray.length === 1 && /old\.png/.test(t.stray[0])
      && t.hidden.length === all.length && /does not show/.test(t.hidden[0]) && t.noAlt.length === 1 && /alt text/.test(t.noAlt[0]) && t.noNote.length === 1 && /sample data/.test(t.noNote[0]) && t.unlisted.length === 1 && /x\.png/.test(t.unlisted[0]), JSON.stringify(t)); }
  { // a document of this checkout read by any code but docProblems would be judged by the selftest and not by the gate
    const reads = (f: string, src: string) => src.split("\n").flatMap((line, i) => {
      const l = line.replace(/\b(writeFileSync|mkdirSync)\([^;]*;/g, ""); // what a test writes into its own folders
      if (/^\s*(\/\/|\*|\/\*)/.test(l) || !/\b(APAD_DIR|import\.meta\.dir)\b/.test(l)) return [];
      const runs = [...l.matchAll(/(["'`])[\w. -]+(?:\/[\w. -]+)*\1(?:\s*,\s*(["'`])[\w. -]+(?:\/[\w. -]+)*\2)*/g)].flatMap((m) => { const a = m[0].split(/\s*,\s*/).map((x) => x.slice(1, -1)); return [{ all: a.join("/"), each: [...a, a.join("/"), a.slice(1).join("/")].filter((x) => !/\.\w+\//.test(x)) }]; }); // `"agent", "x.md"` is one path, `"a.md", "b.md"` two
      const named = runs.flatMap((x) => x.each).filter((x) => isDoc(x) && !JUDGED.some((re) => re.test(x))), folder = runs.some((x) => /^(docs|agent)$/.test(x.all)) && /readdir|Glob|walk|cpSync/i.test(l);
      return [...new Set(named), ...(folder ? ["a documents folder"] : [])].map((x) => `${f}:${i + 1}: ${x}`);
    });
    const found = ["server", "tools"].flatMap((d) => readdirSync(join(APAD_DIR, d)).filter((n) => /\.ts$/.test(n)).flatMap((n) => reads(`${d}/${n}`, readFileSync(join(APAD_DIR, d, n), "utf8"))));
    const planted = [`read(join(APAD_${"DIR"}, "docs", "OTHER.md"))`, `read(join(APAD_${"DIR"}, "agent/KNOWN_ISSUES.md"))`, `for (const n of readdirSync(join(APAD_${"DIR"}, "docs")))`].map((x) => reads("x.ts", x).length);
    check("no program or test file reads a document of this checkout that the commit gate does not judge too (tools/doc-limits.ts JUDGED); a planted read is found", !found.length && planted.every((n) => n > 0), JSON.stringify({ found, planted }));
  }
  { // the spec in files
    const line = "- D7 A title. [spec/D7.md](spec/D7.md)", F = `${SPEC_DIR}/D7.md`, S = (spec: string, file?: string) => probs({ [SPEC]: spec, ...(file === undefined ? {} : { [F]: file }) }).join("\n");
    const good = S(`# S\n${line}\n- D8 Short.\n${"x".repeat(SPEC_LINE_CAP)}\n`, "# D7 A title.\n\nText.\n"), long = S(`- D8 ${"x".repeat(SPEC_LINE_CAP)}\n`), twice = S("- D8 a\n- D8 b\n"), gone = S(line), other = S(line, "# D7 Another title.\n"), wrong = S("- D8 A title. [spec/D7.md](spec/D7.md)", "# D7 A title.\n");
    check("the spec: a line over its cap, a number used twice, a link to no file, to another decision's or to one with another title are named; a good one passes",
      good === "" && /SPEC\.md:1 has \d+ characters/.test(long) && /SPEC\.md:2: D8 is already in line 1/.test(twice) && /names spec\/D7\.md, which does not exist/.test(gone) && /D7\.md:1 is not `# D7 A title\.`/.test(other) && /which is not D8's/.test(wrong), JSON.stringify([good, long, twice, gone, other, wrong]));
    const named = new Set([...(own(SPEC) ?? "").matchAll(/\[spec\/(D\d+\.md)\]/g)].map((m) => m[1])), files = readdirSync(join(APAD_DIR, SPEC_DIR));
    const all = [SPEC, ...files.map((f) => `${SPEC_DIR}/${f}`)].map((f) => own(f) ?? ""), ids = new Set([...all[0].matchAll(/^- (D\d+) /gm)].map((m) => m[1])), lost = [...new Set(all.join("\n").match(/\bD\d{1,3}\b/g))].filter((d) => !ids.has(d) && d !== "D999"); // D999: the made-up number of an example
    check("every file of the spec has its line in docs/SPEC.md, and every decision a paragraph refers to by number exists", files.length > 0 && files.every((f) => named.has(f)) && files.length === named.size && !lost.length, JSON.stringify([files.filter((f) => !named.has(f)), files.length, named.size, lost]));
  }
  { // D142: Claude is named only where it is the fact
    const { docNameProblems, hits, nameStep, withoutComments } = await import("./text-lint");
    const wrong = [["Claude is working", "APAD menu → Rules for Claude", "Ask Claude to fix it", "May Claude run a command?", "Claude's memory is left out."], ["Opens a Claude Code session in this project."], ["What Claude remembers about each project", "Claude stopped because of an error."]].map((l, i) => l.filter((x) => nameStep(x) !== i + 1));
    const fine = ["APAD is working", "Sign in to Claude", "Claude Code does not answer", "Claude pauses until 3:40 PM", "Claude's sign-in is missing", "A Claude Code session that this APAD did not start is working here", "asked Claude Code itself"].filter((x) => nameStep(x));
    const log = "## APAD next\nOne.\n- **Simpler names:** *Claude is working* is now *APAD is working*.\n- Claude does it.\n\n## APAD 1.0.0\n- Claude does it.\n", logged = docNameProblems("CHANGELOG.md", log);
    const code = withoutComments("say(\"Claude waits\"); // Claude\n/* Claude\nClaude */ say(`https://x // Claude`);\n * Claude").join("\n");
    check("no text names Claude where it is not the fact; each of the three steps finds a planted one, what is the fact passes, and comments and released notes are left out", !hits.length && !wrong.flat().length && !fine.length && logged.length === 1 && /^CHANGELOG\.md:4: /.test(logged[0]) && code.match(/Claude/g)?.length === 2, JSON.stringify({ hits: hits.slice(0, 5), wrong, fine, logged, code }));
    // the yes to private notes leaves out what sessions remember where the user left it out: the words are cut from the text itself
    const js = own("web/app.js")!, a = js.indexOf("const REMEMBERED ="), z = js.indexOf("\n", js.indexOf("const safeSay =", a)), at = (out: boolean) => new Function("info", `${js.slice(a, z)}\nreturn SAFE_UI.find((x) => x[0] === "notes").slice(2).map(safeSay)`)({ notesMemoryOut: out }) as string[];
    const whole = at(false), short = at(true);
    check("the question for private notes names what sessions remember, and each of its texts loses exactly these words where the user left it out", whole.length === 3 && whole.every((t, i) => /what sessions remember about them,/.test(t) && !/remember/.test(short[i]) && /projects,? and (the|a) record/.test(short[i])), JSON.stringify({ whole, short }));
  }
  { // no text sends the person to a session to describe there what APAD knows: the wordings of the day this check came, those from before APAD spoke in its own name, and what is fine
    const { SENDERS } = await import("./text-lint"), { SENT, sendProblems, sends } = await import("./text-rules");
    const found = ["they need to be combined — ask a session in this project to combine them.", "Commit them (or ask a session to), then try again.", "A session in this project can bring the two together.", "Ask a session in ${p.name} to look at that", "Switch it to a branch first (a session there can do that), then save your change.", "or ask a session in ${p.name} to do that",
      "Both versions are kept: ask a session of this project to join them into one.", "ask a session in this project to take it off that list.", "a session in this project can say what they are", "APAD does not edit it; a session can repair it if you ask.", "Do the sync yourself instead: open a session in the Playbook", "(a playbook session can finish it)", "Save them first (a playbook session does it), then send.",
      "a playbook session saves ${one ? \"it\" : \"them\"} with you.", "Open the playbook and ask the session to share them.", "a session can make that change for you", "To begin, start a session and say what you would like to have.", "Ask Claude to take it out", "ask a Claude session in this project to combine them", "A Claude session there can do that", "Ask APAD to repair it", "Tell the AI what is wrong", "Let a session look at it", "ask <b>a session</b> to look"].filter((x) => !sends(x));
    const fine = ["A session is in the middle of a turn. Try again when it has finished.", "Both open a session you can watch.", "Open the session", "A session for this is open already.", "May the session run a command?", "The session has a question for you. Open it to read the question.", "GitHub did not let APAD download this", "APAD couldn't ask Claude Code", "Let Claude HUD follow its newest version again", "New session in this project", "Every change that a session saves in the project's history is checked", "Then a session sets it up with APAD's rules, together with you", "only a session that has ended can be retried"].filter((x) => sends(x));
    check("a text that sends the person to a session is found in each wording, also with a tag inside; what only speaks of sessions is not", !found.length && !fine.length, JSON.stringify({ missed: found, wrong: fine }));
    const now = sendProblems(SENDERS), without = SENT.filter((_, i) => { const l = sendProblems(SENDERS, SENT.filter((_, k) => k !== i)); return l.length !== 1 || !l[0].startsWith(`${SENT[i].file}:`); }), planted = sendProblems([...SENDERS, { f: "server/new.ts", lines: ["", 'return "The folder is damaged. Ask a session in this project to mend it.";'] }]);
    const more = sendProblems(SENDERS.map((x) => (x.f === SENT[0].file ? { ...x, lines: [...x.lines, SENT[0].text] } : x))), stale = sendProblems(SENDERS, [...SENT, { file: "server/work.ts", text: "ask a session to do what no text says", why: "x" }, { file: "server/gone.ts", text: "ask a session", why: "x" }, { file: "web/app.js", text: "Open the session", why: "x" }]);
    check("every such text is on the list of today's places: green with it; red, naming the place, without any one entry, with a new text or a listed one said twice, and with an entry that matches nothing, names no file that is read or needs no place there", !now.length && !without.length && planted.length === 1 && /^server\/new\.ts:2: /.test(planted[0]) && more.length === 1 && stale.length === 3, JSON.stringify({ now, without, planted, more, stale }));
  }
  // the helpers without CLAUDE.md: the hook's answer in a copy with and without private rules
  const copy = join(base, "copy"); mkdirSync(join(copy, "agent", "private"), { recursive: true });
  for (const d of ["server", "tools"]) cpSync(join(APAD_DIR, d), join(copy, d), { recursive: true, filter: (f) => !/[\\/]fixtures$/.test(f) });
  const hook = async () => { const p = Bun.spawn([process.execPath, join(copy, "server", "cli.ts"), "__rules"], { stdin: new TextEncoder().encode('{"hook_event_name":"SubagentStart","agent_type":"Explore"}'), stdout: "pipe", stderr: "pipe" }); const o = await new Response(p.stdout).text(); return { code: await p.exited, o }; };
  const none = await hook(); writeFileSync(join(copy, RULES), R); const one = await hook(); writeFileSync(join(copy, PRIVATE_RULES), "# private\n- WHEN here -> this.\n"); const two = await hook();
  const ctx = (o: string) => { try { const h = JSON.parse(o).hookSpecificOutput; return h.hookEventName === "SubagentStart" ? h.additionalContext : ""; } catch { return ""; } };
  check("the helper hook gives both rules files as SubagentStart context, the tracked one alone when there is no private one, and nothing when there is none",
    none.code === 0 && none.o === "" && ctx(one.o) === R.trim() && ctx(two.o) === `${R.trim()}\n\n# private\n- WHEN here -> this.`, JSON.stringify({ none, one, two }));
  let att: any; try { att = JSON.parse(own(".claude/settings.json") ?? "").attribution; } catch {}
  check("the development folder's settings tell Claude Code to ask for no session link in commits and pull requests (the leak guard refuses it)", att?.sessionUrl === false, JSON.stringify(att));
  let h: any; try { h = JSON.parse(own(".claude/settings.json") ?? "").hooks.SubagentStart[0]; } catch {}
  check("the development folder's settings run that hook for Explore and Plan, the two built-in helpers that get no CLAUDE.md", h?.matcher === "Explore|Plan" && /apad" __rules$/.test(h.hooks[0].command), JSON.stringify(h));
} catch (e) { check("ran to the end", false, (e as Error).stack ?? String(e)); }
finally { rmSync(base, { recursive: true, force: true }); }
const bad = results.filter((x) => !x).length;
console.log(`rules-test: ${results.length - bad}/${results.length} ${bad ? "FAIL" : "ok"}`);
process.exit(bad ? 1 : 0);
