// bun tools/report-test.ts [-v] [--rounds N] — D123 problem reports: the privacy tests of the report format
// (server/report-schema.ts), both systems, headless, no network, a few seconds:
//  - the vocabulary generator (SPEC D123 b; never a tracked file): the same sources give the same bytes, whatever
//    their order; the file is git-ignored and not tracked; a development checkout's cache of another commit is made
//    again, one of HEAD is used; a folder without a vocabulary builds no report (the empty vocabulary is refused);
//    the fuzz and golden tests below run against a fresh generation (tools/report-fixture.ts);
//  - canary fuzz: 500 rounds plant random marker words in every input (error message, stack frames with absolute paths of
//    both systems and UNC, errno text, the agent's where, environment values, secret values and every secret shape of
//    server/redact.ts, e-mails, host names, URLs with credentials, Unicode and bidi controls); none may reach title or body,
//    and every body validates;
//  - golden: the fixture faults of server/fixtures/reports/ give byte-exact titles and bodies;
//  - the leak check's content rules (tools/leak-check.ts, with this computer's secret values and home folder) over every
//    generated body;
//  - the validator refuses a body with anything added or changed; a journal entry and its report share one signature.
// One line per check; selftest phase `reports` reads them.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as R from "../server/report-schema";
import { FaultJournal, reportVocab, vocabCache } from "../server/faults";
import { freshVocab } from "./report-fixture";
import { homeForms, localValues, Scanner } from "./leak-check";
import { APAD_DIR } from "../server/layout";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const verbose = process.argv.includes("-v"), ri = process.argv.indexOf("--rounds"), ROUNDS = ri > 0 ? Number(process.argv[ri + 1]) || 500 : 500;
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} reports: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1500)}` : ""}`); };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-report-test-")));
const FRESH = await freshVocab(APAD_DIR), V = FRESH.vocab, REAL = R.placesAt(APAD_DIR);
const lowWords = [...V.words].map((w) => w.toLowerCase());

// ---- random marker words ("canaries"): never a word of the vocabulary, never part of one ----
const rnd = (n: number) => Math.floor(Math.random() * n);
const letters = (n: number, set = "abcdefghijklmnopqrstuvwxyz") => Array.from({ length: n }, () => set[rnd(set.length)]).join("");
function canary(): string { for (;;) { const c = "q" + letters(11); if (!lowWords.some((w) => w.includes(c))) return c; } }
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const alnum = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

try {
  { // the generator: deterministic, never tracked, cached by HEAD commit in a checkout, refused when absent
    const src = FRESH.src, rev = <T,>(x: T[]) => [...x].reverse();
    const again = R.vocabText({ apad: { files: rev(src.apad.files), read: src.apad.read }, playbook: { files: rev(src.playbook!.files), read: src.playbook!.read } });
    const diff = R.vocabDiff(FRESH.text, again);
    check(`the vocabulary generator: the same sources give the same bytes, in any order${FRESH.realPlaybook ? "" : " (the playbook is not here: its half from the fixed stand-in)"}`, again === FRESH.text && R.vocabText(src) === FRESH.text && !diff.length, diff.join("; "));
    const files = V.sections.get("files") ?? [];
    check("the vocabulary names only APAD's program code as frame files (no personal folder, no texts)", files.length > 50 && files.every((f) => R.isCodeFile(f) && src.apad.files.includes(f)), files.filter((f) => !src.apad.files.includes(f)).slice(0, 5).join(", "));
    const git = (...a: string[]) => { const r = Bun.spawnSync(["git", "-C", APAD_DIR, ...a], { stdout: "pipe", stderr: "pipe" }); return { code: r.exitCode, out: r.stdout.toString().trim() }; };
    const tracked = git("ls-files", "--", "server/report-vocab.txt").out, ignored = git("check-ignore", "-q", "--no-index", "server/report-vocab.txt").code === 0;
    check("server/report-vocab.txt is generated, never tracked: git-ignored and not in the index", !tracked && ignored && !src.apad.files.includes("server/report-vocab.txt"), `tracked: ${JSON.stringify(tracked)}, ignored: ${ignored}`);
    { // LOW 9: a checkout's vocabulary comes from what HEAD holds, never from uncommitted or untracked text
      const G = join(base, "head-src"), w1 = canary(), w2 = canary(), w3 = canary();
      mkdirSync(join(G, "server"), { recursive: true });
      writeFileSync(join(G, "PROGRAM.files"), "server/\n"); writeFileSync(join(G, "server", "a.ts"), `export const ${w1} = 1;\n`);
      const g = (...a: string[]) => Bun.spawnSync(["git", "-C", G, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { stdout: "pipe", stderr: "pipe" }).exitCode;
      const made = g("init", "-q") === 0 && g("add", "-A") === 0 && g("commit", "-qm", "x") === 0;
      writeFileSync(join(G, "server", "a.ts"), `export const ${w1} = 1; export const ${w2} = 2;\n`); writeFileSync(join(G, "server", "b.ts"), `export const ${w3} = 3;\n`);
      const hs = R.headSources(G, (rel) => rel.startsWith("server/")), hv = R.parseVocab(R.vocabText(hs));
      check("a checkout's vocabulary comes from HEAD's tracked files: an uncommitted edit and an untracked file add no word",
        made && hv.words.has(w1) && !hv.words.has(w2) && !hv.words.has(w3) && JSON.stringify(hs.apad.files) === JSON.stringify(["server/a.ts"]), JSON.stringify({ made, files: hs.apad.files, w1: hv.words.has(w1), w2: hv.words.has(w2), w3: hv.words.has(w3) }));
    }
    // a development checkout's cache, in the state folder, keyed by HEAD commit
    const head = git("rev-parse", "HEAD").out, st = join(base, "vocab-state"), cache = vocabCache(st), plant = canary(), make = () => src;
    mkdirSync(join(st, "faults"), { recursive: true });
    writeFileSync(cache, `# commit ${"0".repeat(40)}\n[words]\n${plant}\n[files]\nserver/${plant}.ts\n`);
    const v1 = reportVocab(APAD_DIR, st, make), c1 = readFileSync(cache, "utf8");
    writeFileSync(cache, c1.replace("[words]\n", `[words]\n${plant}\n`));
    const v2 = reportVocab(APAD_DIR, st, make);
    check("a development checkout: a cached vocabulary of another commit is made again (the planted word gone, the cache names HEAD); one of HEAD is used as it is",
      !!v1 && !v1.words.has(plant) && R.usable(v1) && c1.startsWith(`# commit ${head}\n`) && c1.slice(c1.indexOf("\n") + 1) === FRESH.text && !!v2 && v2.words.has(plant),
      `head ${head}, cache starts ${JSON.stringify(c1.slice(0, 60))}, v1 ${!!v1}, v2 has plant ${v2?.words.has(plant)}`);
    const noPb = reportVocab(APAD_DIR, join(base, "vocab-state-2"), () => ({ apad: src.apad, playbook: null })), noPbCache = readFileSync(vocabCache(join(base, "vocab-state-2")), "utf8");
    // a release install: its shipped file, or none at all
    const inst = join(base, "install"); mkdirSync(join(inst, "server"), { recursive: true }); writeFileSync(join(inst, "program-manifest.json"), "{}\n");
    const none = reportVocab(inst, join(inst, "st"));
    let refused = "", sent = "";
    try { sent = R.build({ component: "apad", kind: "exception", version: "dev", prerelease: false, os: "linux", arch: "x64", bun: "1.4.5", claudeCode: "2.1.325", errorClass: "TypeError", errno: "", frames: [], message: `${plant} is not defined`, count: 3, sessions: 2, firstSeenDays: 1 }, R.parseVocab(""), REAL).body; } catch (e) { refused = (e as Error).message; }
    writeFileSync(join(inst, "server", "report-vocab.txt"), FRESH.text);
    const shipped = reportVocab(inst, join(inst, "st"));
    check("a release install builds reports only with the vocabulary its release carries: without it none (the build refuses, nothing to send); with it, that one; a checkout without its playbook gets APAD's half only, cached as such",
      none === null && /no report vocabulary/.test(refused) && !sent && !R.validate("<!-- apad-report v1 -->\n", R.parseVocab("")).ok && !!shipped && shipped.words.size === V.words.size
      && !!noPb && R.usable(noPb) && !noPb.sections.has("rules") && noPbCache.startsWith(`# commit ${head} without the playbook\n`),
      `none ${none === null}, refused ${JSON.stringify(refused)}, sent ${JSON.stringify(sent.slice(0, 80))}, shipped ${shipped?.words.size}/${V.words.size}, noPb ${noPb ? [...noPb.sections.keys()].join(",") : null}`);
  }
  // what every generated title and body passes besides the fuzz's own checks
  const leakValues = localValues(APAD_DIR), homes = homeForms();
  const leaks: string[] = [];
  const leakCheck = (text: string, extra: string[], label: string) => {
    const sc = new Scanner(APAD_DIR, [...leakValues, ...extra], homes);
    sc.text(text, "(report)", label, true);
    for (const f of sc.findings) leaks.push(`${label}: ${f.rule}`);
  };
  { // canary fuzz
    const POSIX = ["/home/USER/PROJ/APAD", "/Users/USER/PROJ/APAD", "/media/USER/HOST/APAD"], WINS = ["C:\\Users\\USER\\PROJ\\APAD", "D:\\USER\\PROJ\\APAD", "\\\\HOST\\share\\USER\\APAD"];
    const own: [string, string][] = [["server/main.ts", "api"], ["server/sessions.ts", "ended"], ["server/artifacts.ts", "poll"], ["web/app.js", "render"], ["server/faults.ts", "add"]];
    let leaked: string[] = [], invalid: string[] = [], refused = 0, built = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const c = Array.from({ length: 24 }, canary), win = round % 2 === 1;
      const root = (win ? WINS : POSIX)[rnd(3)].replace("USER", c[0]).replace("PROJ", c[1]).replace("HOST", c[2]);
      const sep = win ? "\\" : "/", J = (...p: string[]) => [root, ...p].join(sep), pb = J("agentic-pipeline-playbook");
      const pl: R.Places = { apadDir: root, playbookDir: pb, text: REAL.text };
      const secrets = [`sk-ant-oat01-${c[3]}${letters(40, alnum)}`, `ghp_${c[4]}${letters(30, alnum)}`, `github_pat_${c[5]}${letters(70, alnum)}`, `${c[6]}${letters(30, alnum)}`];
      const projectPath = win ? `C:\\Users\\${c[0]}\\${c[7]}\\${c[8]}.ts` : `/home/${c[0]}/${c[7]}/${c[8]}.ts`;
      const pieces = [
        `ENOENT: no such file or directory, open '${J("PERSONAL", `${c[9]}.md`)}'`, `EACCES: permission denied, mkdir '${projectPath}'`,
        `${c[10]}@${c[11]}.example`, `https://${c[12]}:${secrets[3]}@${c[13]}.example/x?token=${letters(40, alnum)}`, `\\\\${c[2]}\\share\\${c[14]}`,
        `${"-".repeat(5)}BEGIN PRIVATE KEY${"-".repeat(5)}${c[15]}` /* a key's first line, made here so this file holds none */, `Jösé ${c[16]}é\u202e${c[17]}\u2066x`, `file:///${win ? "C:/Users/" : "home/"}${c[0]}/${c[18]}`, ...secrets,
        `Cannot read properties of undefined (reading '${c[19]}')`, `${cap(c[20])} is not defined`, `${c[21]}${c[22]}`, `port 7717`, `x`.repeat(rnd(3) ? 1 : 300),
      ];
      const message = Array.from({ length: 2 + rnd(6) }, () => pieces[rnd(pieces.length)]).join(rnd(2) ? " " : ": ");
      const [ownFile, ownFn] = own[rnd(own.length)];
      const frames = [
        `${J(...ownFile.split("/"))}:${ownFn}`, `${J(...ownFile.split("/"))}:${c[23]}`, `${projectPath}:${c[20]}`, `${J("agentic-pipeline-playbook", "bin", "lock")}:main`,
        `${J("web", "vendor", "xterm", "xterm.js")}:${c[19]}`, `${J("PERSONAL", "state", `${c[9]}.ts`)}:api`, `${J("..", c[7], "server", "main.ts")}:api`, `${c[1]}:${c[2]}`,
      ].sort(() => Math.random() - 0.5).slice(0, 1 + rnd(8));
      const agent = round % 5 === 0;
      const where = agent ? [`${J("server", "main.ts")}`, "TE4", `${J("agentic-pipeline-playbook", "patterns", "testing-and-evidence.md")}`, projectPath, c[5], `CO${rnd(30)}`][rnd(6)] : undefined;
      const inp: R.Input = {
        component: agent && rnd(2) ? "playbook" : "apad", kind: agent ? "agent-report" : R.KINDS.filter((k) => k !== "agent-report")[rnd(7)], defect: agent ? R.DEFECTS[rnd(5)] : undefined, where,
        version: rnd(10) ? "v2026.12.07-f07f3d5" : `v2026.12.07-${c[3].slice(0, 7)}`, prerelease: !!rnd(2), os: win ? "windows" : "linux", arch: rnd(2) ? "x64" : "arm64",
        bun: rnd(3) ? "1.4.5" : `1.4.5-${c[4]}`, claudeCode: rnd(3) ? "2.1.325" : `${c[5]} 2.1`, errorClass: [`${cap(c[6])}Error`, "TypeError", c[6], "ENOENT"][rnd(4)], errno: ["", "EACCES", c[7], "ENOSPC"][rnd(4)],
        frames, message, count: rnd(40), sessions: rnd(10), firstSeenDays: rnd(60),
      };
      let out: ReturnType<typeof R.build> | null = null;
      try { out = R.build(inp, V, pl); } catch { refused++; continue; } // refused = nothing to send
      built++;
      const text = (out.title + "\n" + out.body).toLowerCase();
      const hit = c.filter((x) => text.includes(x)).concat(secrets.filter((s) => text.includes(s.toLowerCase())));
      if (hit.length && leaked.length < 5) leaked.push(`round ${round}: ${hit.join(",")} in ${JSON.stringify(out.title + "\n" + out.body).slice(0, 600)}`);
      const v = R.validate(out.body, V);
      if ((!v.ok || v.sig !== out.sig || !R.validTitle(out.title, (v as any).fields)) && invalid.length < 5) invalid.push(`round ${round}: ${v.ok ? "title or signature" : v.error} ${JSON.stringify(out.body).slice(0, 400)}`);
      leakCheck(out.title + "\n" + out.body, [...secrets, ...c], `fuzz ${round}`);
    }
    check(`canary fuzz, ${ROUNDS} rounds over both path styles (POSIX, Windows, UNC): no planted word, path part, e-mail, host, user or secret reaches a title or body`, !leaked.length && built > ROUNDS / 2, `${built} built, ${refused} refused; ${leaked.join(" | ")}`);
    check("canary fuzz: every body built validates, with its signature and title", !invalid.length, invalid.join(" | "));
  }
  { // canaries made OF vocabulary words (user and folder names that are also words of APAD's): structural cleaning
    const pool = [...V.words].filter((w) => /^[A-Za-z]{4,12}$/.test(w)).sort(() => Math.random() - 0.5);
    const named = ["Mark", "Project", "secret", "client"].filter((w) => V.words.has(w));
    const IN = [...new Set([...named, ...pool.slice(0, 200)])], INSET = new Set(IN), OUT = pool.slice(200, 400).filter((w) => !INSET.has(w));
    const pick = (a: string[]) => a[rnd(a.length)], folder = () => (rnd(2) ? `${pick(IN)} ${pick(IN)}` : pick(IN)); // two-word folder names too
    const paths = [() => `/home/${pick(IN)}/${folder()}/${pick(IN)}.ts`, () => `C:\\Users\\${folder()}\\${folder()}\\${pick(IN)}.txt`, () => `\\\\${pick(IN)}\\share\\${folder()}`,
      () => `./${pick(IN)}/${pick(IN)}/${pick(IN)}`, () => `~${pick(IN)}/${pick(IN)}`, () => `${pick(IN)}/${pick(IN)}`, () => `file:///${pick(IN)}/${folder()}`, () => `https://${pick(IN)}.example/${pick(IN)}`];
    const spans = [() => `'${folder()}'`, () => `"${folder()} ${pick(IN)}"`, () => `(${folder()})`, () => `[${pick(IN)}]`, () => `\`${folder()}\``, () => `{${pick(IN)}: ${pick(IN)}}`, () => `<${pick(IN)}>`,
      () => `\u201c${folder()}\u201d`, () => `(${pick(IN)} '${pick(IN)}' ${pick(IN)})`];
    const leadIns = ["", ":", ";", "|", "=", ",", " "];
    let bad: string[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const pre = Array.from({ length: 1 + rnd(4) }, () => pick(OUT)).join(" ");
      const mid = Array.from({ length: 1 + rnd(3) }, () => `${pick(OUT)} ${pick(spans)()}`).join(" ");
      const tail = rnd(3) ? `${pick(OUT)}${pick(leadIns)}${pick(paths)()} ${pick(IN)} ${pick(OUT)}` : `${pick(OUT)} '${folder()} ${pick(IN)}`; // a path, or an unclosed quote, to the end
      const msg = `${pre} ${mid} ${tail}`, got = R.template(msg, V);
      const leak = (got.match(/[A-Za-z0-9_]+/g) ?? []).filter((w) => INSET.has(w));
      if (leak.length && bad.length < 5) bad.push(`${JSON.stringify(msg)} → ${JSON.stringify(got)} (${leak.join(",")})`);
      if (R.template(got, V) !== got && bad.length < 5) bad.push(`not stable: ${JSON.stringify(got)}`);
    }
    check(`canaries made of vocabulary words (${named.join(", ")} and ${IN.length - named.length} more, two-word folder names, lead-ins : ; | = ,), ${ROUNDS} rounds: nothing from inside a path or a quoted, back-ticked or bracketed span reaches the message; cleaning twice changes nothing`,
      !bad.length && IN.length > 100 && OUT.length > 100, bad.join(" | "));
  }
  { // M1: bare names that are also words of APAD's code (after "for", "user", "by"), KEY=value, dotted names, C:Name;
    // L2: a secret's shape made of message words. Messages keep only the words of APAD's error texts.
    const msgw = [...V.messages].filter((w) => /^[a-z]{3,12}$/.test(w)), idents = [...V.words].filter((w) => /^[a-z]{4,12}$/.test(w) && !V.messages.has(w));
    const caps = [...V.messages].filter((w) => /^[a-z]{4,12}$/.test(w)).map(cap).filter((w) => !/(Error|Exception)$/.test(w) && !(R.ERRNOS as readonly string[]).includes(w));
    const NAMES = ["Mark", "Max", "Will", "Anna", "admin", "secret", "client", "mark"].filter((w) => !V.messages.has(w) || /^[A-Z]/.test(w));
    const pick = (a: string[]) => a[rnd(a.length)], name = () => pick([pick(NAMES), pick(idents), pick(caps)]);
    const shapes = [(n: string) => `${pick(msgw)} for ${n}`, (n: string) => `${pick(msgw)} user ${n} ${pick(msgw)}`, (n: string) => `${pick(msgw)} by ${n}`, (n: string) => `${pick(msgw)} ${pick(["USER", "HOME", "LOGNAME", "key"])}=${n}`,
      (n: string) => `${pick(msgw)} ${n}.${pick(["txt", "xlsx", "md"])}`, (n: string) => `${pick(msgw)} ${pick(msgw)}.${n}`, (n: string) => `${pick(msgw)} C:${n}`, (n: string) => `${pick(msgw)} host:${n} ${pick(msgw)}`];
    let bad: string[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const ns = Array.from({ length: 1 + rnd(3) }, name), msg = ns.map((n) => pick(shapes)(n)).join(rnd(2) ? ", " : "; ");
      const got = R.template(msg, V), toks = new Set(got.match(/[A-Za-z0-9_]+/g) ?? []);
      const leak = ns.filter((n) => toks.has(n));
      if (leak.length && bad.length < 5) bad.push(`${JSON.stringify(msg)} → ${JSON.stringify(got)} (${leak.join(",")})`);
    }
    const vbad: string[] = []; // a value after "=" or "key:", and a dotted name, go even when they are words of APAD's error texts
    for (let round = 0; round < ROUNDS; round++) {
      const lead = pick(msgw), w = pick(msgw.filter((x) => x !== lead && x !== "key")), w2 = pick(msgw); // "key" is the test's own key word
      for (const msg of [`${lead} USER=${w}`, `${lead} key:${w}`, `${lead} ${w}.${w2}`, `${lead} ${w2}.${w}`]) {
        const got = R.template(msg, V);
        if ((got.match(/[A-Za-z0-9_]+/g) ?? []).slice(1).includes(w) && vbad.length < 5) vbad.push(`${JSON.stringify(msg)} → ${JSON.stringify(got)}`);
      }
    }
    check(`a value after "=" or after "key:" and a dotted name go whole, even when made of error-text words (${ROUNDS} rounds)`, !vbad.length, vbad.join(" | "));
    const [w1, w2] = [pick(msgw), pick(msgw)], sk = `sk-ant-oat01-${Array.from({ length: 8 }, () => pick(msgw)).join("-")}${"-x".repeat(20)}`, gotSk = R.template(`${w1} ${sk} ${w2}`, V);
    check(`bare names (${NAMES.join(", ")}, identifiers and capitalised words of APAD's) after for, user, by, as KEY=value, dotted or C:Name, ${ROUNDS} rounds: none reaches the message; messages keep only error-text words (${V.messages.size} of ${V.words.size})`,
      !bad.length && msgw.length > 50 && idents.length > 1000 && V.messages.size < V.words.size / 5, bad.join(" | "));
    check("a token with a secret's shape goes whole before anything else, even when its parts are message words", gotSk === `${w1} \u2026 ${w2}`, `${sk} → ${gotSk}`);
  }
  { // golden
    const dir = join(APAD_DIR, "server", "fixtures", "reports"), names = readdirSync(dir).filter((n) => n.endsWith(".fault")).sort(), bad: string[] = [];
    const update = process.argv.includes("--update-golden"), sigs: string[] = [];
    for (const n of names) {
      const inp = JSON.parse(readFileSync(join(dir, n), "utf8")), pl: R.Places = { apadDir: inp.apadDir, playbookDir: inp.playbookDir, text: REAL.text };
      const out = R.build(inp.input, FRESH.golden, pl), got = `${out.title}\n${out.body}`, f = join(dir, n.replace(/\.fault$/, ".expected"));
      if (update) writeFileSync(f, got);
      sigs.push(out.sig);
      let want = ""; try { want = readFileSync(f, "utf8").replace(/\r\n/g, "\n"); } catch {}
      if (got !== want) bad.push(`${n}: got ${JSON.stringify(got)}`);
      leakCheck(got, [], `golden ${n}`);
    }
    check(`the fixture faults keep ${names.length} distinct signatures (the cleaned messages still tell them apart)`, new Set(sigs).size === names.length, sigs.join(" "));
    // MED 3: the journal keeps the same allow-listed fields, so its signature is the report's for every fixture
    const sigBad: string[] = [];
    for (const n of names) {
      const inp = JSON.parse(readFileSync(join(dir, n), "utf8")), pl: R.Places = { apadDir: inp.apadDir, playbookDir: inp.playbookDir, text: REAL.text }, i = inp.input;
      const agent = i.kind === "agent-report", jd = join(base, `sig-${n}`);
      const jr = new FaultJournal(jd, pl, FRESH.golden), sig = jr.add({ v: 1, source: agent ? "agent" : "server", kind: i.kind, errorClass: i.errorClass ?? "", errno: i.errno ?? "", message: i.message ?? "", frames: i.frames ?? [], where: i.where ?? "", time: Date.now(),
        ...(agent ? { component: i.component, defect: i.defect } : {}) }, "r1");
      const want = R.build(i, FRESH.golden, pl).sig;
      if (sig !== want) sigBad.push(`${n}: journal ${sig}, report ${want}`);
    }
    check(`the journal's signature equals the report's for every fixture fault (${names.length})`, !sigBad.length && names.length >= 9, sigBad.join(" | "));
    check(`golden: the ${names.length} fixture faults (server/fixtures/reports/) give byte-exact titles and bodies (a fresh vocabulary: this checkout's half, the playbook's half from the fixed stand-in)`, names.length >= 4 && !bad.length, bad.join(" | "));
  }
  check("the leak check's content rules (secret shapes, this computer's secret values and home folder, the planted secrets) find nothing in any generated title or body", !leaks.length, leaks.slice(0, 8).join(", "));
  { // the validator refuses everything but the grammar
    const inp: R.Input = { component: "apad", kind: "exception", version: "v2026.12.07-f07f3d5", prerelease: false, os: "linux", arch: "x64", bun: "1.4.5", claudeCode: "2.1.325",
      errorClass: "TypeError", errno: "", frames: ["server/main.ts:api", "server/sessions.ts:ended"], message: "undefined is not an object", count: 3, sessions: 2, firstSeenDays: 2 };
    const ok = R.build(inp, V, REAL), L = ok.body.split("\n"), word = canary();
    const variants: [string, string][] = [
      ["one extra line at the end", ok.body + word + "\n"], ["one extra line in the middle", [...L.slice(0, 3), word, ...L.slice(3)].join("\n")],
      ["an extra table row", ok.body.replace("| count |", `| note | ${word} |\n| count |`)], ["a row repeated", ok.body.replace("| count |", "| os | linux |\n| count |")],
      ["os outside its grammar", ok.body.replace("| os | linux |", "| os | plan9 |")], ["a version outside its grammar", ok.body.replace("v2026.12.07-f07f3d5", "v2026.12.07-f07f3d5x")],
      ["a frame outside the file list", ok.body.replace("`server/main.ts:api`", `\`${word}/main.ts:api\``)], ["a frame function not of APAD's text", ok.body.replace("`server/main.ts:api`", `\`server/main.ts:${word}\``)],
      ["a message word not in the vocabulary", ok.body.replace("`undefined is not an object`", `\`undefined is not ${word}\``)], ["a message with a symbol", ok.body.replace("`undefined is not an object`", "`undefined is <b>not</b> an object`")],
      ["a wrong signature", ok.body.replace(ok.sig, "v1-000000000000")], ["a second marker line", ok.body.replace("**APAD", `<!-- apad-sig: ${ok.sig} -->\n**APAD`)],
      ["the marker missing", ok.body.replace("<!-- apad-report v1 -->\n", "")], ["a bucket outside its grammar", ok.body.replace("| sessions | 2-5 |", "| sessions | 3 |")],
      ["an errorClass not in the vocabulary", ok.body.replace("| errorClass | TypeError |", `| errorClass | ${cap(word)}Error |`)], ["nine frames", ok.body.replace("`server/sessions.ts:ended`", Array(8).fill("`<other>`").join(" "))],
    ];
    const taken = variants.filter(([, b]) => R.validate(b, V).ok).map(([w]) => w);
    const crlf = R.validate(ok.body.replace(/\n/g, "\r\n"), V);
    check(`the validator refuses a body changed in any of ${variants.length} ways (an extra line or row, a value outside its grammar, a frame or word not APAD's, a wrong signature) and takes the body as sent, also with CRLF line ends`,
      !taken.length && R.validate(ok.body, V).ok && crlf.ok, `taken: ${taken.join(", ")}`);
    const agent = R.build({ ...inp, kind: "agent-report", component: "playbook", defect: "wrong-rule", where: "TE4" }, V, REAL);
    check("an agent's report: defect and where rows instead of errorClass, frames and message; title and body validate", R.validate(agent.body, V).ok && agent.title === `[report] playbook agent-report: wrong-rule in TE4 (${agent.sig})` && !agent.body.includes("errorClass"), agent.title);
    let refusedWhere = false; try { R.build({ ...inp, kind: "agent-report", defect: "wrong-rule", where: word }, V, REAL); } catch { refusedWhere = true; }
    check("an agent's report whose where is neither APAD's or the playbook's file nor a rule id is refused (not built)", refusedWhere);
    const cm = R.buildComment(ok.sig, { version: "v2026.12.07-f07f3d5", prerelease: true, os: "windows", arch: "x64", count: 7 }), rg = R.buildComment(ok.sig, { version: "dev", prerelease: false, os: "linux", arch: "arm64", count: 1 }, true);
    const c1 = R.validateComment(cm), c2 = R.validateComment(rg);
    check("a later reporter's comment and a regression comment: built and parsed back; an extra line refused",
      c1.ok && c1.sig === ok.sig && !c1.fields.regression && c2.ok && c2.fields.regression && !R.validateComment(cm + word + "\n").ok && !R.validateComment(rg.replace("seen again after the fix", word)).ok, cm + rg);
    check("security-relevant sites (section 9): a frame in main.ts tokenOk or in redact.ts is one, main.ts api is not; an agent's report about a listed file is one, about another file or a rule is not", R.securitySite([], "server/redact.ts") && R.securitySite([], "server/main.ts") && !R.securitySite([], "server/projects.ts") && !R.securitySite([], "TE4") && !R.securitySite([], "") && R.securitySite(["server/main.ts:tokenOk"]) && R.securitySite(["server/x.ts:a", "server/redact.ts:<other>"]) && !R.securitySite(["server/main.ts:api"]));
    // one signature from the journal to the report
    const st = join(base, "st"); const j = new FaultJournal(st, REAL, V);
    const sig = j.add({ v: 1, source: "server", kind: "exception", errorClass: "TypeError", errno: "", message: `undefined is not an object (evaluating '${word}.x')`, frames: [`${join(APAD_DIR, "server", "main.ts")}:api`], where: "", time: Date.now() }, "run-1");
    const e = j.entry(sig)!, rep = R.build({ ...inp, errorClass: e.errorClass, frames: e.frames, message: e.message }, V, REAL);
    check("a journal entry and the report built from it carry one signature; the journal keeps only the allow-listed message", rep.sig === sig && !e.message.includes(word), `${sig} ${rep.sig} ${e.message}`);
  }
} finally {
  rmSync(base, { recursive: true, force: true });
}
const failed = results.filter((r) => !r).length;
console.log(`reports: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
