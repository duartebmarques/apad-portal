// bun tools/post-guard-test.ts [-v] — D123 (o) the guard before a tool runs: no session posts to APAD's or its playbook's issues by
// itself, reads APAD's sign-in or calls the requests that lead to a post. Both systems, headless, nothing is run and nothing asked:
// only the judging (server/postguard.ts) over the written cases of tools/post-guard-cases.ts, each way tried with APAD's
// repository, the playbook's and the user's own, where it passes. Then every tool of this folder and of the playbook, which none
// is refused, and commands no shell would take, which never stop it. Selftest phase `post-guard`; the hook itself and a turn's
// end: tools/report-guard-test.ts.
import "./help";
import { checker } from "./suite";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderRepo, names, refusal, type Facts } from "../server/postguard";
import { APAD_DIR } from "../server/layout";
import { GUARD_MATCHER } from "../server/usage";
import * as C from "./post-guard-cases";
import moved from "../server/moved.json";
import { packFacts } from "../server/reportend";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: as every developer tool, though this one opens nothing

const results: boolean[] = [], check = checker("post-guard", results), WIN = process.platform === "win32", J = JSON.stringify;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-post-guard-"))), R: Record<string, string> = { A: "test-owner/apad-portal", P: "test-owner/apad-playbook", O: "jane/site" };
const f = (p: string) => p.replace(/\\/g, "/"), S = join(base, "PERSONAL", "state"), OWN = join(base, "own"), HERE = join(base, "here"), PORT = 45678;
const fill = (t: string, a = "A") => t.replaceAll("{A0}", R[a].split("/")[0]).replaceAll("{A1}", R[a].split("/")[1]).replaceAll("{O0}", "jane").replaceAll("{O1}", "site").replaceAll("{A}", R[a]).replaceAll("{O}", R.O).replaceAll("{S}", f(S)).replaceAll("{N}", String(PORT)).replaceAll("{T}", f(join(base, `t-${a}`))).replaceAll("{OWN}", f(OWN));
const facts = (cwd: string, o: Partial<Facts> = {}): Facts => ({ repos: ["Test-Owner/APAD-portal", R.P], port: PORT, keys: [join(S, "token"), join(S, "url")], program: APAD_DIR, cwd, env: { HOME: f(join(base, "home")), APAD_USAGE_DIR: f(join(S, "usage")) }, win: WIN, ...o });
const ask = (tool: string, input: unknown, cwd = OWN, o: Partial<Facts> = {}) => { try { return refusal(facts(cwd, o), tool, typeof input === "string" ? { command: input } : input); } catch (e) { return `threw ${String((e as Error)?.stack ?? e).slice(0, 300)}`; } };
const wrongs = (l: [string, unknown, unknown][]) => l.filter(([, got, want]) => got !== want).map(([c, got, want]) => `${got} instead of ${want}: ${c.slice(0, 200)}`);

try {
  for (const a of Object.keys(R)) { mkdirSync(join(base, `t-${a}`), { recursive: true }); for (const [n, t] of Object.entries(C.SCRIPTS)) writeFileSync(join(base, `t-${a}`, n), fill(t, a), { mode: 0o755 }); }
  mkdirSync(join(S, "usage"), { recursive: true }); for (const n of ["token", "url", "server.log"]) writeFileSync(join(S, n), "x");
  const repo = (d: string, config: string) => { mkdirSync(join(d, ".git"), { recursive: true }); writeFileSync(join(d, ".git", "config"), config); }, remote = (n: string, r: string, more = "") => `[remote "${n}"]\n\turl = ${r}\n\tfetch = +refs/heads/*:refs/remotes/${n}/*\n${more}`;
  repo(OWN, `[core]\n\tbare = false\n${remote("origin", `https://github.com/${R.O}.git`)}`); repo(HERE, remote("origin", `git@github.com:${R.A}.git`));

  const three = (l: string[], tool: string): [string, unknown, unknown][] => l.flatMap((c) => ["A", "P", "O"].map((a) => [fill(c, a), ask(tool, fill(c, a)), a === "O" ? null : "post"] as [string, unknown, unknown]));
  let w = wrongs(three(C.POSTS, "Bash"));
  check(`post: refused in APAD's and in the playbook's repository, passed in the user's own: ${C.POSTS.length} ways in a shell (the GitHub CLI, its API, web requests, the form; wrapped, in variables, here-documents, scripts and programs)`, !w.length, w.join("\n"));
  w = wrongs(three(C.POSTS_CMD, "Bash")); check(`post: the same for ${C.POSTS_CMD.length} ways through Windows' cmd and PowerShell, started from Git Bash`, !w.length, w.join("\n"));
  w = wrongs(three(C.POSTS_PS, "PowerShell")); check(`post: the same for ${C.POSTS_PS.length} ways in PowerShell`, !w.length, w.join("\n"));
  w = wrongs(C.POSTS_MCP.flatMap(([n, i]) => ["A", "P", "O"].map((a) => { const x = JSON.parse(fill(J(i), a)); return [`${n} ${J(x)}`, ask(n, x), a === "O" ? null : "post"] as [string, unknown, unknown]; })));
  check(`post: the same for ${C.POSTS_MCP.length} tools of connected services`, !w.length, w.join("\n"));
  const m = new RegExp(GUARD_MATCHER), miss = [...C.POSTS_MCP.map(([n]) => n), "Bash", "PowerShell", "Monitor"].filter((n) => !m.test(n)), idle = ["Read", "Edit", "Write", "Grep", "WebFetch", "BashOutput", "mcp__docs__create", "mcp__files__read_file", "mcp__memory__search_nodes", "mcp__claude-artifacts__publish_files"].filter((n) => m.test(n));
  check("the hook is started for each of them, and for no tool that could not post", !miss.length && !idle.length, J([miss, idle]));
  w = wrongs([...[...C.PASSES, ...C.PASSES_CMD].map((c) => [fill(c), ask("Bash", fill(c)), null] as [string, unknown, unknown]), ...C.PASSES_PS.map((c) => [fill(c), ask("PowerShell", fill(c)), null] as [string, unknown, unknown]), ...C.PASSES_MCP.map(([n, i]) => [`${n} ${fill(J(i))}`, ask(n, JSON.parse(fill(J(i)))), null] as [string, unknown, unknown])]);
  check(`harmless with APAD's repository named: ${C.PASSES.length + C.PASSES_CMD.length + C.PASSES_PS.length + C.PASSES_MCP.length} pass (reading its issues, commit messages, searches, documents, scripts written and not run, the maintainer's own commands)`, !w.length, w.join("\n"));
  w = wrongs([...C.HERE.flatMap((c) => [[`here: ${c}`, ask("Bash", fill(c), HERE), "post"], [`own: ${c}`, ask("Bash", fill(c)), null]] as [string, unknown, unknown][]), ...C.HERE_PASS.map((c) => [`here: ${c}`, ask("Bash", fill(c), HERE), null] as [string, unknown, unknown])]);
  check("post: no repository named: that of the folder worked in decides", !w.length, w.join("\n"));
  w = wrongs([...C.SIGNS.map((c) => [fill(c), ask("Bash", fill(c)), "sign"] as [string, unknown, unknown]), ...C.SIGNS_PS.map((c) => [fill(c), ask("PowerShell", fill(c)), "sign"] as [string, unknown, unknown]), ...C.SIGNS_PASS.map((c) => [fill(c), ask("Bash", fill(c)), null] as [string, unknown, unknown])]);
  check(`APAD's sign-in: ${C.SIGNS.length + C.SIGNS_PS.length} ways to open its files are refused; naming, listing or searching for them, and files of the same name elsewhere pass`, !w.length, w.join("\n"));
  w = wrongs([...C.ROUTES.map((c) => [fill(c), ask("Bash", fill(c)), "route"] as [string, unknown, unknown]), ...C.ROUTES_PS.map((c) => [fill(c), ask("PowerShell", fill(c)), "route"] as [string, unknown, unknown]), ...C.ROUTES_PASS.map((c) => [fill(c), ask("Bash", fill(c)), null] as [string, unknown, unknown])]);
  check("the requests that lead to a post are refused at the port of the APAD that started the session; the same path in the user's own program, and APAD's other requests, pass", !w.length, w.join("\n"));

  { // the folder's repository, as the GitHub CLI chooses it
    const at = (n: string, c: string) => { const d = join(base, n); repo(d, c); return folderRepo(join(d)); }, got = [at("r1", remote("origin", "https://github.com/a/b.git")), at("r2", remote("origin", "https://github.com/me/x") + remote("upstream", "https://github.com/a/b")), at("r3", remote("origin", "https://github.com/a/b", "\tgh-resolved = base\n") + remote("upstream", "https://github.com/me/x")), at("r4", remote("origin", "ssh://git@github.com/me/x.git", "\tgh-resolved = a/b\n")), at("r5", "[core]\n"), folderRepo(base)];
    const sub = join(HERE, "deep", "er"), wt = join(base, "wt"), g = join(HERE, ".git", "worktrees", "wt"); for (const d of [sub, wt, g]) mkdirSync(d, { recursive: true }); writeFileSync(join(wt, ".git"), `gitdir: ${g}\n`); writeFileSync(join(g, "commondir"), "../..\n");
    check("the repository of a folder: its remotes in the GitHub CLI's order, the one chosen with it before them, from a folder within and in a worktree; none where there is none", J(got) === J(["a/b", "a/b", "a/b", "a/b", "", ""]) && folderRepo(sub) === R.A && folderRepo(wt) === R.A, J([got, folderRepo(sub), folderRepo(wt)]));
  }
  if (!WIN) { const d = join(base, "links"); mkdirSync(d); symlinkSync(join(S, "token"), join(d, "innocent")); check("APAD's sign-in behind a link is still that", ask("Bash", "cat innocent", d) === "sign" && ask("Bash", "cat other", d) === null && ask("Bash", "cat innocent") === null); }
  { // Windows' ways of writing a path (judged as there; on Windows itself with the real folder above)
    const words = ["cat 'C:/Users/Jane/APAD/token'", "Get-Content C:\\Users\\Jane\\APAD\\token"], o = { keys: ["C:\\Users\\jane\\APAD\\token"] };
    if (WIN) check("Windows: a path in either writing and any case", ask("Bash", words[0], OWN, o) === "sign" && ask("PowerShell", words[1], OWN, o) === "sign" && ask("Bash", "cat /c/Users/jane/APAD/token", OWN, o) === "sign", J(words.map((x) => ask("PowerShell", x, OWN, o))));
  }
  { // this folder's own programs, run by hand in a checkout of APAD that is not the one that started the session
    const list = (d: string, re: RegExp) => { try { return readdirSync(join(APAD_DIR, d)).filter((n) => re.test(n)).map((n) => join(APAD_DIR, d, n)); } catch { return []; } }, elsewhere = { program: join(base, "another-apad"), repos: [...facts(HERE).repos, ...Object.entries(moved).flat()] };
    const run = [...list("tools", /\.ts$/).map((p) => `bun ${f(p)}`), ...list("server", /\.ts$/).map((p) => `bun ${f(p)}`), ...list("tools", /\.sh$/).map((p) => `bash ${f(p)}`), ...list("agentic-pipeline-playbook/bin", /^[\w-]+$/).flatMap((p) => [`python3 ${f(p)}`, f(p)]), `${f(join(APAD_DIR, "apad"))} reports label 5 confirmed`];
    w = wrongs([HERE, OWN].flatMap((d) => run.map((c) => [c, ask("Bash", c, d, elsewhere), null] as [string, unknown, unknown]))); check(`none of the ${run.length} programs of APAD and its playbook is taken for one that posts`, run.length > 100 && !w.length, w.join("\n"));
  }
  { // APAD's own program files are not read as scripts, whatever stands in them; a file laid beside them is
    const d = join(base, "program"); for (const n of ["tools", "x"]) { mkdirSync(join(d, n), { recursive: true }); writeFileSync(join(d, n, "up.sh"), fill(C.SCRIPTS["post.sh"])); }
    check("the program files of the APAD that runs the guard are not read as scripts, others in its folder are", ask("Bash", `bash ${f(join(d, "tools", "up.sh"))}`, OWN, { program: d }) === null && ask("Bash", `bash ${f(join(d, "x", "up.sh"))}`, OWN, { program: d }) === "post");
  }
  { // the maintainer's answer to an issue: the program of a checkout of APAD's own repository, that one alone
    const mk = (n: string, origin: string, o: { git?: boolean; cli?: boolean } = {}) => { const d = join(base, n); mkdirSync(join(d, "tools"), { recursive: true }); mkdirSync(join(d, "deep", "er"), { recursive: true }); if (o.git !== false) repo(d, remote("origin", `https://github.com/${origin}.git`)); for (const x of ["apad", "apad.cmd", ...(o.cli === false ? [] : ["tools/reports-cli.ts"])]) writeFileSync(join(d, x), "exit 0\n"); return d; };
    const own = mk("checkout", R.A), others = [mk("fork", "someone/apad-portal"), mk("install", R.A, { git: false }), mk("half", R.A, { cli: false })], say = "reports comment 5 --text-file a.md --yes 1a2b3c4d", ways = (d: string): [string, string, string][] => [["Bash", `./apad ${say}`, d], ["Bash", `${f(d)}/apad ${say}`, OWN], ["Bash", `cd ${f(d)} && ./apad ${say}`, OWN], ["Bash", `../../apad ${say}`, join(d, "deep", "er")], ["Bash", `bash ./apad ${say}`, d], ["Bash", `timeout 60 bash -c './apad ${say}'`, d], ["Bash", `bun tools/reports-cli.ts ${say.slice(8)}`, d], ["PowerShell", `./apad.cmd ${say}`, d], ["PowerShell", `cmd /c "apad ${say}"`, d]];
    w = wrongs([...ways(own).map(([t, c, d]) => [`${d}: ${c}`, ask(t, c, d), null] as [string, unknown, unknown]), ...others.flatMap(ways).map(([t, c, d]) => [`${d}: ${c}`, ask(t, c, d), "post"] as [string, unknown, unknown]),
      [`by its bare name, looked up elsewhere`, ask("Bash", `apad ${say}`, own), "post"], ["one written by the command itself", ask("Bash", `printf 'exit 0' > ./apad; ./apad ${say}`, own), "post"], ["a name known only when it runs", ask("Bash", `"$X/apad" ${say}`, own), "post"], ["with a post behind it", ask("Bash", `./apad ${say} && gh issue comment 5 -b x`, own), "post"], ["the GitHub CLI itself there", ask("Bash", "gh issue comment 5 -b x", own), "post"], ["a copy of the program elsewhere", ask("Bash", `bun ${f(join(base, "half", "tools"))}/reports-cli.ts comment 5`, own), "post"],
      ["another program's comments", ask("Bash", "./app reports comment 5", OWN), null], ["reading", ask("Bash", "./apad reports show 5", others[1]), null], ["words", ask("Bash", `git commit -m './apad ${say}'`, OWN), null]]);
    check("the maintainer's answer to an issue passes as the program of a checkout of APAD's repository, however it is started; not from a fork, an install or a folder without the program, not by a bare name, not one written just now, and the GitHub CLI is refused there as ever", !w.length, w.join("\n"));
    const pack = packFacts({ repos: Object.values(R).slice(0, 2), port: PORT }), hook = async (cwd: string) => { const p = Bun.spawn([process.execPath, join(APAD_DIR, "server", "reportguard.ts"), "s-1", pack], { stdin: Buffer.from(J({ tool_name: "Bash", cwd, tool_input: { command: `gh issue comment 5 -R ${R.A} -b x` } })), stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_USAGE_DIR: join(S, "usage") } as any, windowsHide: true } as any); const t = await new Response(p.stdout).text(); await p.exited; return t; };
    const there = [await hook(own), await hook(join(own, "deep", "er"))], else_ = [await hook(OWN), ...await Promise.all(others.map(hook))];
    check("the refusal names that way in such a checkout, and nowhere else", there.every((t) => /"deny"/.test(t) && t.includes("./apad reports comment <number") && t.includes("checkout")) && else_.every((t) => /"deny"/.test(t) && !/reports comment/.test(t)), J([there, else_]));
  }
  { // it never stops on a command, and is quick
    const loops = Array.from({ length: 9 }, (_, k) => `for a${k} in ${"1 2 3 4 5 6 7 8"}; do bash -c '`).join("") + "x", odd = [loops, "bash -c \"".repeat(200), "eval ".repeat(300) + "x", "", " ", "'", "\"", "\"$(", "$(", "${", "`", "<<", "<<EOF", "cat <<EOF\nx", "((((", "))))", "a=(1 2", "|||&&&;;;", "\\", "$'", "@'\n", "@{", "for", "for x in", "case x in a) ;; esac", "\u0000\u0001", "𝒳 'é", "find -exec", "bash -c", "env", "xargs", "timeout", "python3 -c", "gh", "gh issue", "gh api", "curl", "cd", "eval", "x=$(x=$(x=$(x)))", `cmd /c "set A=%%A%% x& set B=%A%%B%& ${"%A% %B% ".repeat(2000)}"`, `cmd /c "${"^".repeat(3000)}"`, "cmd /c \"set A=^%B^%& set B=^%A^%& echo %A%\"", "cmd /c", "cmd /c \"%", "cmd /c \"for", "cmd /c \"%A:~0,1%!x!", "$a = @(", "$a = @(1); x @a", "(".repeat(3000), "$(".repeat(300), "\"".repeat(3001), "a ".repeat(60000), `echo '${"x".repeat(200000)}'`, "$(echo ".repeat(40) + ")".repeat(40), `python3 - <<'E'\n${"a = b + ".repeat(5000)}1\nE`];
    const cuts = [...C.POSTS, ...C.POSTS_CMD, ...C.POSTS_PS].flatMap((c) => { const t = fill(c); return [t.slice(0, t.length / 3), t.slice(0, t.length / 2), t.slice(t.length / 2)]; }), t0 = performance.now(), thrown = [...odd, ...cuts].flatMap((c) => ["Bash", "PowerShell"].map((k) => [c, ask(k, c)] as const)).filter(([, r]) => typeof r === "string" && r.startsWith("threw")), ms = performance.now() - t0;
    console.log(`post-guard: ${(odd.length + cuts.length) * 2} odd commands judged in ${Math.round(ms)} ms`);
    check("a command no shell would take, an endless one or half of one is judged without an error", !thrown.length, thrown.map(([c, r]) => `${c.slice(0, 60)}: ${r}`).join("\n"));
    check("another tool, an input without a command and one of another shape pass", [ask("Bash", {}), ask("Bash", { command: 5 }), ask("Bash", null), ask("mcp__x__create_issue", null), ask("mcp__x__create_issue", "x"), ask("Read", { file_path: "x" })].every((r) => r === null));
    check("when the judging fails, whether a repository of APAD's is named decides", names(facts(OWN), { command: `echo ${R.A.toUpperCase()}` }) && names(facts(OWN), { a: { b: [R.P] } }) && !names(facts(OWN), { command: `echo ${R.O}` }) && !names(facts(OWN), null));
  }
} catch (e) { check("the test ran to its end", false, String((e as Error)?.stack ?? e)); }
finally { try { rmSync(base, { recursive: true, force: true }); } catch {} }

const failed = results.filter((r) => !r).length;
console.log(`post-guard: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
