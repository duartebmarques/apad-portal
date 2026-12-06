// bun tools/cutoff-test.ts [-v] — D121 usage cutoff notes (server/cutoff.ts, server/cutoffhook.ts), both systems,
// headless, no network, ~1 s: the thresholds, once per threshold per window, a new window re-arms it, the weekly window,
// stale numbers, a missing or garbage usage file, two hooks at once give one note, and the hook itself (silent, valid
// hook JSON for each event, exit 0 on every path). One line per check; selftest phase `cutoff` reads them.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cutoffNote, localTime, STALE_MS } from "../server/cutoff";
import { quietNetSelf } from "../server/os";
await quietNetSelf(); // D109: the developer tools all move into the private test network when started directly

const verbose = process.argv.includes("-v");
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail = "") => { results.push(ok); console.log(`${ok ? "ok  " : "FAIL"} cutoff: ${name}${!ok || verbose ? ` — ${detail.replace(/\r?\n/g, "\\n").slice(0, 1500)}` : ""}`); };

const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-cutoff-test-")));
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0), H = 3600_000;
const acct = (fh: number | null, sd: number | null, o: { at?: number; fr?: number | null; sr?: number | null } = {}) => ({
  at: o.at ?? NOW - 60_000, from: "s-1",
  fiveHour: fh === null ? null : { pct: fh, resetsAt: o.fr === undefined ? NOW + 2 * H : o.fr },
  sevenDay: sd === null ? null : { pct: sd, resetsAt: o.sr === undefined ? NOW + 72 * H : o.sr } });
let n = 0;
const fresh = () => { const d = join(base, `u${n++}`, "usage"); mkdirSync(d, { recursive: true }); return d; };

try {
  { // thresholds: under 85 silent, 85 and 95 each one note, with the window, the percentage and the local reset time
    const d = fresh();
    const r = [80, 84.9, 85, 86, 90, 95, 99].map((p) => cutoffNote(acct(p, 10), d, "s-1", NOW));
    const at85 = r[2], at95 = r[5];
    check("under 85 % → silent; 85 % → one note naming the 5-hour window, 85 % and the local reset time; again until 95 % → silent; 95 % → one note",
      r[0] === "" && r[1] === "" && at85.includes("5-hour usage window is at 85 %") && at85.includes(`resets ${localTime(NOW + 2 * H, NOW)} local time`)
        && /resume point now/.test(at85) && /agent\/STATUS\.md/.test(at85) && /commit and push/.test(at85) && /private notes/.test(at85)
        && r[3] === "" && r[4] === "" && at95.includes("at 95 %") && r[6] === "", JSON.stringify(r));
  }
  { // once only, and a first look at 96 % gives one note, not two
    const d = fresh(), a = cutoffNote(acct(96, 0), d, "s-1", NOW), b = cutoffNote(acct(97, 0), d, "s-1", NOW + 1000), c = cutoffNote(acct(86, 0), d, "s-1", NOW + 2000);
    check("first seen at 96 % → one note (95 %); later calls in the same window at 97 % or 86 % → silent", a.includes("at 96 %") && b === "" && c === "", JSON.stringify([a, b, c]));
  }
  { // per session: another session gets its own note
    const d = fresh(), a = cutoffNote(acct(86, 0), d, "s-1", NOW), b = cutoffNote(acct(86, 0), d, "s-2", NOW);
    check("each session gets its own note (helpers too)", !!a && !!b, JSON.stringify([a, b]));
  }
  { // a new window (the marked reset time has passed) re-arms the note
    const d = fresh(), a = cutoffNote(acct(88, 0), d, "s-1", NOW);
    const later = NOW + 3 * H, b = cutoffNote(acct(88, 0, { at: later, fr: later + 4 * H }), d, "s-1", later), c = cutoffNote(acct(89, 0, { at: later, fr: later + 4 * H }), d, "s-1", later + 1);
    // a slightly different reset time for the same window (another source rounds it) does not re-arm it
    const e = fresh(), x = cutoffNote(acct(88, 0), e, "s-1", NOW), y = cutoffNote(acct(88, 0, { fr: NOW + 2 * H + 59_000 }), e, "s-1", NOW + 1000);
    check("a new window (the old one's reset time has passed) → the note again, once; the same window with a reset time a minute off → silent",
      !!a && b.includes("at 88 %") && c === "" && !!x && y === "", JSON.stringify([a, b, c, x, y]));
  }
  { // the weekly window, alone and together with the 5-hour one
    const d = fresh(), w = cutoffNote(acct(10, 90), d, "s-1", NOW), w2 = cutoffNote(acct(10, 91), d, "s-1", NOW + 1);
    const both = cutoffNote(acct(86, 96), fresh(), "s-1", NOW);
    check("weekly window: its own note with its reset day (\"Thu 10 Dec 12:00\" form), once; both windows at once → one note naming both",
      w.includes("weekly usage window is at 90 %") && w.includes(`resets ${localTime(NOW + 72 * H, NOW)} local time`) && /^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \d\d:\d\d$/.test(localTime(NOW + 72 * H, NOW))
        && !w.includes("5-hour") && w2 === "" && both.includes("5-hour usage window is at 86 %") && both.includes("weekly usage window is at 96 %") && both.split("APAD:").length === 2,
      JSON.stringify([w, w2, both]));
  }
  { // stale or future numbers, a window that has already reset, and an unknown reset time
    const d = fresh();
    const stale = cutoffNote(acct(99, 99, { at: NOW - STALE_MS - 1 }), d, "s-1", NOW), future = cutoffNote(acct(99, 99, { at: NOW + STALE_MS + 1 }), d, "s-1", NOW);
    const reset = cutoffNote(acct(99, 10, { fr: NOW - 1 }), d, "s-1", NOW), unknown = cutoffNote(acct(90, 0, { fr: null }), fresh(), "s-1", NOW);
    const after = cutoffNote(acct(99, 10), d, "s-1", NOW); // the stale calls used nothing up
    check("numbers older than 10 minutes (or from the future) → silent and use nothing up; a window whose reset time has passed → silent; no reset time → the note says so",
      stale === "" && future === "" && reset === "" && after.includes("at 99 %") && unknown.includes("its reset time is not known"), JSON.stringify([stale, future, reset, after, unknown]));
  }
  { // garbage in the account file's shape
    const d = fresh();
    const r = [null, 3, "x", [], {}, { at: "now" }, { at: NOW, fiveHour: { pct: "90" } }, { at: NOW, fiveHour: { pct: NaN } }, { at: NOW, fiveHour: 7, sevenDay: [] }]
      .map((a) => { try { return cutoffNote(a, d, "s-1", NOW); } catch (e) { return `THREW ${e}`; } });
    check("an account record of any other shape → silent, never throws", r.every((x) => x === ""), JSON.stringify(r));
  }
  { // hooks at the same moment (parallel tool calls), on a fresh and on a re-armed window: one note per round. A race
    // shows only now and then, so many rounds: six processes, each round started by all of them at the same clock time
    const ROUNDS = 40, GAP = 40, later = NOW + 3 * H, rounds: { d: string; a: unknown; now: number }[] = [];
    for (let k = 0; k < ROUNDS; k++) {
      const d = fresh();
      if (k % 2) { cutoffNote(acct(90, 0), d, "s-1", NOW); rounds.push({ d, a: acct(90, 0, { at: later, fr: later + 4 * H }), now: later }); } // re-arm: the first window's note given
      else rounds.push({ d, a: acct(90, 0), now: NOW });
    }
    const worker = join(base, "race-worker.ts");
    writeFileSync(worker, `const { cutoffNote } = await import(${JSON.stringify(join(import.meta.dir, "..", "server", "cutoff.ts"))});
const [rounds, t0, gap] = JSON.parse(process.argv[2]); let out = "";
for (let k = 0; k < rounds.length; k++) { const at = t0 + k * gap; while (Date.now() < at) {} out += cutoffNote(rounds[k].a, rounds[k].d, "s-1", rounds[k].now) ? "1" : "0"; }
process.stdout.write(out);`);
    const t0 = Date.now() + 1500; // every process loaded before the first round
    const procs = Array.from({ length: 6 }, () => Bun.spawn([process.execPath, worker, JSON.stringify([rounds, t0, GAP])], { stdout: "pipe" }));
    const outs = await Promise.all(procs.map((p) => new Response(p.stdout).text()));
    const per = rounds.map((_, k) => outs.filter((o) => o[k] === "1").length), bad = per.map((c, k) => (c === 1 ? "" : `${k % 2 ? "re-armed" : "fresh"} round ${k}: ${c} notes`)).filter(Boolean);
    check(`six hooks at once, ${ROUNDS} rounds (fresh and re-armed window alternating) → exactly one note in each round`, outs.every((o) => o.length === ROUNDS) && bad.length === 0, `${bad.join("; ")} ${JSON.stringify(outs)}`);
  }
  { // the hook program: what Claude Code runs (its stdin, argv and APAD_USAGE_DIR), exit 0 and valid hook JSON
    const state = join(base, "hookstate"), usage = join(state, "usage"); mkdirSync(usage, { recursive: true });
    const hook = (id: string, ev: string, input = '{"hook_event_name":"x"}') => {
      const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "server", "cutoffhook.ts"), id, ev], { stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", env: { ...process.env, APAD_USAGE_DIR: usage } });
      return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
    };
    const missing = hook("s-1", "PostToolUse");
    writeFileSync(join(state, "usage-account.json"), "{ not json");
    const garbage = hook("s-1", "PostToolUse");
    writeFileSync(join(state, "usage-account.json"), JSON.stringify(acct(80, 10, { at: Date.now(), fr: Date.now() + H, sr: Date.now() + 50 * H })));
    const low = hook("s-1", "UserPromptSubmit");
    writeFileSync(join(state, "usage-account.json"), JSON.stringify(acct(86, 10, { at: Date.now(), fr: Date.now() + H, sr: Date.now() + 50 * H })));
    const badId = hook("../x", "PostToolUse"), prompt = hook("s-1", "UserPromptSubmit"), again = hook("s-1", "PostToolUse"), post = hook("s-2", "PostToolUse", "not json at all");
    const j = (o: string) => { try { return JSON.parse(o).hookSpecificOutput; } catch { return null; } };
    const all = [missing, garbage, low, badId, prompt, again, post];
    check("hook: no usage file, a garbage one, under 85 %, a bad session id → silent; at 86 % → valid hook JSON for its event (UserPromptSubmit, PostToolUse) with the note, once; exit 0 on every path",
      all.every((r) => r.code === 0) && missing.out === "" && garbage.out === "" && low.out === "" && badId.out === "" && again.out === ""
        && j(prompt.out)?.hookEventName === "UserPromptSubmit" && /5-hour usage window is at 86 %/.test(j(prompt.out)?.additionalContext ?? "")
        && j(post.out)?.hookEventName === "PostToolUse" && /at 86 %/.test(j(post.out)?.additionalContext ?? ""), JSON.stringify(all));
  }
} catch (e) {
  check("the test ran to its end", false, String((e as Error)?.stack ?? e));
} finally {
  rmSync(base, { recursive: true, force: true });
}
process.exit(results.length && results.every(Boolean) ? 0 : 1);
