// bun tools/reports-send-test.ts [-v] — D123 problem reports, the sending half (server/reports.ts), the page's API, the
// sessions' fault folders (S8) and the page's own errors (S10); both systems, headless, a local stand-in GitHub only
// (tools/github-standin.ts; APAD_NO_FETCH is set, so nothing reaches the real one). One line per check; selftest phase
// `sending` reads them.
//  privacy: nothing leaves while reporting is off or before the first confirmed send (even in automatic mode); a body
//           that fails the check is never sent; the leak check's content rules hold a body back; the token goes only
//           into the Authorization header; a modified install sends nothing.
//  paths:   create, then a second install's comment; one comment per install (again from a newer version); closed as
//           not APAD's → suppressed; closed and released → a regression comment; a refused sign-in → the link path,
//           and the issue found later by search; an existing issue → its address; security sites → a private report.
//  limits:  3 issues a day (the rest queued, sent the next day), the storm breaker, a rate-limit answer (1 h back-off),
//           offline → the outbox, retried; Stop reporting empties it; Not this one / Never this kind.
import "./help";
import { checker, NO_AGENTS } from "./suite";
import { CAP_MS, until } from "./wait";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { FaultJournal, fromClient, places, reportVocab, type FaultRecord } from "../server/faults";
import { CONSENT_TEXT, installRelease, originRepo, Reporter, textHash, unmodified, type Deps, type Facts } from "../server/reports";
import { canSend, confirms, didFrom, previewOf, relook, roundSends, rowState, sendStep, type Asker, type Known, type Show, type SigFacts } from "../server/report-rules";
import { validate, validateComment, type Vocab } from "../server/report-schema";
import { folderFiles, pack, releaseManifest } from "../server/release";
import { githubStandIn } from "./github-standin";
import { freshVocab } from "./report-fixture";
import { APAD_DIR, MANIFEST_NAME } from "../server/layout";
import { quietNetSelf, readSmallFile } from "../server/os";
import { startTestServer } from "./test-server";
await quietNetSelf(); // D109

const results: boolean[] = [];
const procs: { kill: (s?: any) => void }[] = [];
const WIN = process.platform === "win32";
const check = checker("sending", results);

process.env.APAD_TEST = "1"; process.env.APAD_NO_FETCH = "1";
const gh = githubStandIn(); process.env.APAD_TEST_GITHUB_API = gh.url;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-sending-test-")));
const PL = places(APAD_DIR, join(APAD_DIR, "agentic-pipeline-playbook")), V: Vocab = (await freshVocab(APAD_DIR)).vocab;
const TOKEN = "fake-reports-token-0123456789abcdef", REPO = "test-owner/apad-test", PBREPO = "test-owner/playbook-test";
const H = 3600_000, D = 24 * H, T0 = Date.UTC(2026, 11, 7, 12, 0, 0);
const V_OLD = "v2026.12.01-aaaaaaa", V_NEW = "v2026.12.20-bbbbbbb";
const rec = (o: Partial<FaultRecord> = {}): FaultRecord => ({ v: 1, source: "server", kind: "exception", errorClass: "TypeError", errno: "", message: "x is not a function", frames: [`${join(APAD_DIR, "server", "main.ts")}:api`], where: "", time: T0, ...o });
/** a frame in server/main.ts: each case its own function, so its own signature (no case meets another's issue) */
const fr = (fn: string) => `${join(APAD_DIR, "server", "main.ts")}:${fn}`;
/** a journal where `recs` each repeated 3 times in 2 runs (ready to send) */
function journal(dir: string, recs: FaultRecord[], t = T0): { j: FaultJournal; sigs: string[] } {
  mkdirSync(dir, { recursive: true });
  const j = new FaultJournal(dir, PL, V), sigs = recs.map((r) => { j.add(r, "run-a", t - 3 * H); j.add(r, "run-b", t - 2 * H); return j.add(r, "run-b", t - H); });
  j.flush(); return { j, sigs };
}
/** a small install: PROGRAM.files and one program file, both listed with their hashes in its program manifest; its
 *  release is published on the stand-in (package + SHA256SUMS, as ./apad release makes them) unless `publish` is false */
const COMMIT = "1234567890abcdef1234567890abcdef12345678", COMMITTED = "2026-12-07T10:00:00+00:00", TAG = "v2026.12.07-1234567";
function makeInstall(dir: string, publish = true): string {
  mkdirSync(join(dir, "server"), { recursive: true });
  cpSync(join(APAD_DIR, "PROGRAM.files"), join(dir, "PROGRAM.files"));
  writeFileSync(join(dir, "server", "a.ts"), "export const a = 1;\n");
  const files = ["PROGRAM.files", "server/a.ts"], meta = { version: "2026-12-07 1234567", commit: COMMIT, committed: COMMITTED, repo: REPO };
  const { pkg, manifest } = pack(folderFiles(dir, files), meta);
  writeFileSync(join(dir, MANIFEST_NAME), JSON.stringify(manifest));
  if (publish) gh.publish(TAG, "notes", [{ name: `apad-${TAG}.apadpkg`, data: pkg }, { name: "SHA256SUMS", data: new TextEncoder().encode(`${createHash("sha256").update(pkg).digest("hex")}  apad-${TAG}.apadpkg\n`) }]);
  return dir;
}
/** a fault of its own signature for each call (a function of server/main.ts no other case uses) */
const USED = new Set(["api", "newProject", "githubLogin", "startError", "ensureNewRoot", "serveStatic", "integrationView", "recheck", "runCapture", "scanMachine", "greenProblem", "body", "integrateApi", "openSync", "tokenOk", "originOk", "hostOk", "serveView", "loadToken", "headerToken"]);
const FREE = [...new Set([...readFileSync(join(APAD_DIR, "server", "main.ts"), "utf8").matchAll(/function ([A-Za-z_$][\w$]*)/g)].map((m) => m[1]))].filter((f) => !USED.has(f) && V.words.has(f));
let freeAt = 0;
const CLASSES = ["TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError"];
const uniq = (o: Partial<FaultRecord> = {}) => { const k = freeAt++; if (k >= FREE.length * CLASSES.length) throw new Error("uniq: out of signatures");
  return rec({ frames: [fr(FREE[k % FREE.length])], message: "failed", errorClass: CLASSES[Math.floor(k / FREE.length)], ...o }); };
let n = 0;
function reporter(o: { recs?: FaultRecord[]; facts?: Partial<Facts>; deps?: Partial<Deps>; clock?: { t: number }; dir?: string } = {}) {
  const dir = o.dir ?? join(base, `r${n++}`), clock = o.clock ?? { t: T0 };
  const { j, sigs } = journal(dir, o.recs ?? [rec()], clock.t);
  const facts: Facts = { version: "dev", prerelease: false, os: WIN ? "windows" : "linux", arch: "x64", bun: Bun.version, claudeCode: "2.1.325", ...o.facts };
  gh.setLogin("test-owner");
  const r = new Reporter({ state: dir, apadDir: APAD_DIR, playbookDir: join(APAD_DIR, "agentic-pipeline-playbook"), journal: j, places: PL, vocab: () => V, settingsToken: () => TOKEN, gh: null,
    facts: () => facts, secrets: () => [TOKEN], repos: { apad: REPO, playbook: PBREPO }, now: () => clock.t, ...o.deps });
  return { r, j, sigs, dir, clock, facts };
}
/** a file as committed at HEAD (the vocabulary of a development checkout is HEAD's: a file not committed yet names no frame) */
const headHas = (rel: string) => Bun.spawnSync(["git", "-C", APAD_DIR, "cat-file", "-e", `HEAD:${rel}`], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
/** the user's Send of what the page shows now; when the text changed under it (R5: an issue found at send time) the
 *  page shows the new text and the user sends again */
const usAgain = async (r: Reporter, sig: string) => { const x = await r.send(sig, us(r, sig)); return !x.ok && x.state === "changed" ? r.send(sig, us(r, sig)) : x; };
/** the user's Send: with the hash of the text the preview showed (C3) */
const us = (r: Reporter, sig: string) => { const p = r.preview(sig); return { user: true, ...(p.ok ? { hash: p.preview.hash } : {}) }; };
const reqs = (from: number) => gh.seen.slice(from).filter((s) => s.host === "api");
const posts = (from: number) => reqs(from).filter((s) => s.method === "POST");
const TOKEN2 = "other-reports-token-0123456789abcd"; // L2's second sign-in
const tokenElsewhere = () => gh.seen.some((s) => [TOKEN, TOKEN2].some((t) => (s.path + (s.search ?? "") + (s.body ?? "")).includes(t))) || gh.seen.some((s) => s.auth !== null && s.auth !== `Bearer ${TOKEN}` && s.auth !== `Bearer ${TOKEN2}`);

try {
  { // the rules table (server/report-rules.ts): every combination of the facts, the invariants (pure, about 2 s)
    const V = { mode: ["off", "ask", "auto"], confirmed: [false, true], block: ["none", "suppressed", "dismissed", "privacy", "waiting", "paused"], security: [false, true],
      signin: ["usable", "none", "refused"], backoff: [false, true], eligible: ["yes", "no", "unchecked", "held"], known: ["none", "open", "closed", "closed-released", "withdrawn"], fresh: [false, true],
      did: ["nothing", "issue", "comment", "regression", "private"], own: [false, true], newer: [false, true], pending: ["none", "opened", "queued"], listed: ["no", "ahead", "held", "unknown"], asked: [false, true] } as const;
    const keys = Object.keys(V) as (keyof typeof V)[];
    /** every combination, one at a time (about 4 million: none is kept). Of a report the user asked for those are left out that say nothing new: a fix listed as held or unknown, a withdrawn issue, a queued entry (for every other row the invariants below show that these change nothing, or only the state shown) */
    const each = (visit: (f: SigFacts) => void) => (function rec(i: number, f: any) { if (i === keys.length) { if ((f.did !== "private" || f.security) && (!f.own || f.did !== "nothing") && !(f.asked && (f.listed === "held" || f.listed === "unknown" || f.known === "withdrawn" || f.pending === "queued"))) visit({ ...f }); return; } /* private only for a security fault; own = an issue opened before */ for (const v of (V as any)[keys[i]]) { f[keys[i]] = v; rec(i + 1, f); } })(0, {});
    /** the table blocks the row as fixed: a fix listed ahead of this version, unless suppressed (the user's dismissal
     *  applies only to rows not done and not fixed) */
    const doneRow = (f: SigFacts) => f.security ? f.did === "private" : f.known !== "withdrawn" && ((f.did === "issue" || f.did === "comment" || f.did === "regression") && !f.newer); // (what was done for a withdrawn issue counts as not done)
    const fixedRow = (f: SigFacts) => f.listed === "ahead" && f.block !== "suppressed";
    const ASKERS: Asker[] = ["user", "outbox-user", "auto", "outbox-auto"], PREFS = [null, "link"] as const, TRUTH: Known[] = ["none", "open", "closed", "closed-released"]; // (withdrawn: the invariant below shows it is none)
    const sameAct = (a: any, b: any) => a.do === b.do && a.why === b.why && a.state === b.state && a.kind === b.kind && a.private === b.private && a.lastSeen === b.lastSeen;
    const SOME_ASKERS: Asker[] = ["user", "auto"]; // (an outbox entry differs from its asker only in what it may refuse, not in the facts it reads)
    const kindOf = (a: any) => (a.do === "post" ? (a.kind === "private" ? "report" : a.kind) : a.do === "open-form" ? "report" : a.do === "open-issue" ? "existing" : null);
    /** a Send carried out on the table as reports.ts does: the user's click with the preview's text confirms; a search answers `truth` */
    const run = (f0: SigFacts, asker: Asker, prefer: "link" | null, truth: Known, shown: Show | null) => {
      let f = { ...f0 }, searched = false; const steps: string[] = [];
      if (asker === "user") { if (f.mode === "off" && !f.asked) return { a: { do: "refuse", why: "off" } as any, f, steps }; if (shown !== previewOf(f, prefer).show) return { a: { do: "changed" } as any, f, steps }; }
      for (let step = 0; step < 6; step++) {
        const a: any = sendStep(f, asker, prefer, searched, asker === "user" ? shown : null); steps.push(a.do);
        if (a.do === "verify") { f = { ...f, eligible: "yes" }; continue; }
        if (a.do === "search") { f = { ...f, known: truth, fresh: true, ...(truth === "closed" && f.block === "none" ? {} : {}) }; searched = true; continue; }
        const k = kindOf(a);
        if (shown !== null && (a.do === "post" || a.do === "open-form") && k !== shown) return { a: { do: "changed" } as any, f, steps };
        if (asker === "user" && !f.confirmed && confirms(a, f)) f = { ...f, confirmed: true }; // as reports.ts: the step that hands over what was shown confirms
        return { a, f, steps };
      }
      return { a: { do: "loop" } as any, f, steps };
    };
    const bad: Record<string, string[]> = {}, fail = (inv: string, x: any) => { (bad[inv] ??= []); if (bad[inv].length < 2) bad[inv].push(JSON.stringify(x)); };
    const FINAL = new Set(["sent", "commented", "private", "suppressed", "fixed", "privacy", "waiting"]); // (fixed: until this install updates past the fix) // (dismissed: the user's Undo leaves it)
    let sends = 0, combos = 0; const t0 = performance.now();
    each((f) => { combos++;
      const st = rowState(f);
      // D123 k: the round's re-look costs nothing while the knowledge is fresh, off, unconfirmed or backing off, and
      // never for a private report; a state resting on what an issue said is never final for ever: once the knowledge
      // is a day old, the round looks again, or the row no longer rests on it (a stale closed issue: ready again)
      if (relook(f) && (f.fresh || f.mode === "off" || !f.confirmed || f.backoff || f.security)) fail("a re-look only on day-old knowledge, never while off, unconfirmed, backing off or for a private report", f);
      if (f.mode !== "off" && f.confirmed && !f.backoff && !f.security && f.known !== "none" && f.known !== "withdrawn" && f.pending === "none" && ["none", "suppressed", "dismissed"].includes(f.block) && ["suppressed", "sent", "commented"].includes(st)) {
        const old = { ...f, fresh: false };
        if (!relook(old) && ["suppressed", "sent", "commented"].includes(rowState(old))) fail("a state resting on an issue is never final for ever", { f, st: rowState(old) });
      }
      if (st === "dismissed" && (doneRow(f) || f.listed === "ahead")) fail("a done or fixed row is never shown as dismissed", { f, st });
      if (f.block === "dismissed" && doneRow(f) && st !== rowState({ ...f, block: "none" })) fail("the user's don't-send leaves a done row's state as it was", { f, st });
      // a withdrawn issue (closed by the maintainers as `withdrawn`) never blocks, suppresses or marks fixed: the row,
      // its preview, every step of a Send and the round are those of no issue, with nothing done for it (a private
      // report stays done). That combination is enumerated too, so the other invariants hold for it through this one,
      // and a search answering withdrawn is a search answering none.
      if (f.known === "withdrawn") {
        const g: SigFacts = { ...f, known: "none", ...(f.security ? {} : { did: "nothing" as const, own: false, newer: false }) };
        const same = st === rowState(g) && relook(f) === relook(g) && canSend(f) === canSend(g) && canSend(f, "link") === canSend(g, "link") && roundSends(f) === roundSends(g)
          && PREFS.every((p) => previewOf(f, p).show === previewOf(g, p).show && SOME_ASKERS.every((k) => sameAct(sendStep(f, k, p, false), sendStep(g, k, p, false)) && sameAct(sendStep(f, k, p, true), sendStep(g, k, p, true))));
        if (!same) fail("a withdrawn issue never blocks, suppresses or marks fixed", { f, st, g: rowState(g) });
        return;
      }
      if (f.signin === "refused" && !f.security && roundSends(f)) fail("a refused sign-in is never ready for the round", f);
      if (f.asked && roundSends(f)) fail("a report the user asked for never goes without the user", f);
      if (f.asked && f.block !== "waiting" && (st !== rowState({ ...f, asked: false }) || PREFS.some((p) => previewOf(f, p).show !== previewOf({ ...f, asked: false }, p).show))) fail("asking for a report lifts only the wait for a repeat", { f, st });
      if (roundSends(f) && f.signin !== "usable") fail("the round sends only with a usable sign-in", f);
      if (f.eligible === "no" && canSend(f)) fail("no Send offered where the last check said not eligible", f);
      // D123 h: a fix listed ahead of this version (its first release is newer): no Send on this version, nothing shown,
      // never sent by the round; once this version holds the fix (updated past it, or the fix was first released in a
      // version not newer than this one) the listing changes nothing, and a repeat is the regression comment
      if ((f.listed === "held" || f.listed === "unknown") && (rowState(f) !== rowState({ ...f, listed: "no" }) || canSend(f) !== canSend({ ...f, listed: "no" }) || previewOf(f, null).show !== previewOf({ ...f, listed: "no" }, null).show || roundSends(f) !== roundSends({ ...f, listed: "no" })))
        fail("a fix this version holds, or one of the same day (order not decided), never blocks it", f);
      if (fixedRow(f)) {
        if (rowState(f) !== "fixed" || canSend(f) || canSend(f, "link") || previewOf(f, null).show !== "none" || previewOf(f, "link").show !== "none" || roundSends(f)) fail("a fixed row offers no Send on this version", f);
        if (!f.security && f.mode !== "off" && f.signin === "usable" && f.eligible === "yes" && !f.backoff && f.pending === "none") {
          const up: SigFacts = { ...f, block: "none", listed: "held", known: "closed-released", fresh: true, newer: f.did !== "nothing" };
          const r = run(up, "user", null, "closed-released", previewOf(up, null).show);
          if (!(r.a.do === "post" && r.a.kind === "regression")) fail("after updating past the fix a repeat is the regression path", { f: up, a: r.a });
        }
      }
      // U4: Send is offered only when a user Send would post, open or queue (for some answer of the search), and then it does
      { const cs = canSend(f), reach = TRUTH.some((tr) => { const x = run(f, "user", null, tr, previewOf(f, null).show).a; return ["post", "open-form", "open-issue", "queue"].includes(x.do); });
        if (cs && !reach) fail("Send offered only when it would do something", f); if (!cs && reach && (f.mode !== "off" || f.asked)) fail("Send offered whenever it would do something", f); }
      if (!FINAL.has(st) && f.eligible !== "no") { // a modified install is final until its program is (the page says so once)
        const later: SigFacts = { ...f, block: f.block === "paused" ? "none" : f.block, fresh: false, backoff: false, signin: f.signin === "refused" ? "usable" : f.signin, eligible: f.eligible === "held" ? "unchecked" : f.eligible, pending: "none" };
        let moves = rowState(later) !== st || (f.block === "dismissed" && rowState({ ...f, block: "none" }) !== st); // time, or the user's Undo
        for (const g of [f, later]) { // a user Send now, or after time has passed
          const on = { ...g, mode: g.mode === "off" ? "ask" as const : g.mode };
          for (const tr of TRUTH) { const r = run(on, "user", null, tr, previewOf(on, null).show); if (!["refuse", "loop", "hold", "changed"].includes(r.a.do)) moves = true; }
        }
        if (!moves) fail("no stuck state (time or a user Send leaves every state that is not final)", { f, st });
        // a state that waits (not ready, not final) ends by time alone: no click needed to look again
        if (st !== "ready" && st !== "dismissed" && rowState(later) === st) fail("a waiting state ends by time alone", { f, st });
      }
      for (const prefer of PREFS) {
        const shownNow = previewOf(f, prefer).show;
        for (const asker of ASKERS) for (const truth of TRUTH) {
          sends++;
          const r = run(f, asker, prefer, truth, asker === "user" ? shownNow : null), a: any = r.a;
          if (asker !== "user" && (a.do === "open-form" || a.do === "open-issue")) fail("no link path, form or issue address without the user", { f, asker, prefer, truth });
          if (a.do === "post" && ((f.mode === "off" && !(f.asked && asker === "user")) || (!f.confirmed && asker !== "user") || f.backoff || (f.block !== "none" && !(f.block === "waiting" && f.asked)) || f.listed === "ahead" || f.eligible === "no" || f.eligible === "held"
              || (f.security && (asker === "auto" || asker === "outbox-auto")) || ((asker === "auto" || asker === "outbox-auto") && f.mode !== "auto"))) fail("nothing posts while off, unconfirmed, backing off, blocked, not eligible, or security without the user", { f, asker, prefer, truth });
          // D123 l: a report the user asked for
          if (f.asked && asker !== "user" && asker !== "outbox-user" && !["refuse", "loop"].includes(a.do)) fail("a report the user asked for never goes without the user", { f, asker, prefer, truth, a });
          if (f.mode === "off" && (asker !== "user" || !f.asked) && a.do !== "refuse") fail("while off only the user's own Send of a report they asked for does anything", { f, asker, prefer, truth, a });
          if (f.mode === "off" && (a.do === "queue" || r.f.confirmed !== f.confirmed || r.f.mode !== "off")) fail("the one report while off queues, confirms and switches on nothing", { f, asker, prefer, truth, a });
          if (f.asked && asker === "user" && f.mode !== "off" && f.block !== "waiting") { const g = { ...f, asked: false }, r2 = run(g, asker, prefer, truth, previewOf(g, prefer).show); if (!sameAct(r2.a, a)) fail("asking for a report lifts only the wait for a repeat", { f, prefer, truth, a, was: r2.a }); }
          if (a.do === "loop") fail("every Send ends", { f, asker, prefer, truth });
          if (fixedRow(f) && ["post", "open-form", "open-issue", "queue", "search", "verify"].includes(a.do)) fail("a fixed row offers no Send on this version", { f, asker, prefer, truth, a });
          if (a.do === "post" && a.kind === "comment" && r.f.own) fail("no comment on the issue this install opened", { f, asker, truth });
          if (asker === "user" && f.mode !== "off" && a.do === "refuse" && a.why === "unconfirmed" && shownNow !== "none") fail("a user Send with a text shown is not refused as unconfirmed", { f, prefer, truth });
          // U1: a refused, held or empty-handed Send never confirms; a Send whose preview shows nothing never confirms
          if (!f.confirmed && r.f.confirmed && (a.do === "refuse" || a.do === "hold" || a.do === "nothing" || a.do === "changed" || shownNow === "none")) fail("only a Send that posts, opens or queues what was shown confirms", { f, prefer, truth, a });
          // C4/U1: before the first confirmation nothing is asked of GitHub unless the user clicked something shown
          if (!f.confirmed && !(asker === "user" && shownNow !== "none") && (r.steps.includes("verify") || r.steps.includes("search"))) fail("nothing asked before a confirmation", { f, asker, prefer });
          // U6: a no-user asker without a usable sign-in never verifies or searches
          if ((asker === "auto" || asker === "outbox-auto" || asker === "outbox-user") && f.signin !== "usable" && !f.security && (r.steps.includes("verify") || r.steps.includes("search"))) fail("no work for a Send that cannot go", { f, asker, prefer });
          if (asker === "user" && (a.do === "post" || a.do === "open-form") && kindOf(a) !== previewOf(r.f, prefer).show) fail("what a user Send posts is what the preview shows for the same facts", { f: r.f, prefer, a });
          if (a.do === "changed" && asker === "user") { const r2 = run(r.f, asker, prefer, truth, previewOf(r.f, prefer).show); if (r2.a.do === "changed") fail("a Send answers changed at most once on unchanged facts", { f, prefer, truth }); }
          if (asker === "user" && f.mode !== "off" && f.block === "none" && f.listed !== "ahead") {
            const after: SigFacts | null = a.do === "post" ? { ...r.f, did: a.kind === "report" ? "issue" : a.kind === "private" ? "private" : a.kind, own: r.f.own || a.kind === "report", newer: false, known: a.kind === "private" ? r.f.known : r.f.known === "closed-released" ? "closed-released" : "open", fresh: true, pending: "none" }
              : a.do === "open-form" ? { ...r.f, pending: "opened" } : null;
            const want = a.do === "post" ? (a.kind === "private" ? "private" : a.kind === "report" ? "sent" : "commented") : a.do === "open-form" ? "opened" : null;
            if (after && rowState(after) !== want) fail("the row state after a Send agrees with its answer", { f, a, got: rowState(after), want });
            if (a.do === "nothing" && ["ready", "signin", "held"].includes(rowState(r.f))) fail("a Send that does nothing leaves a row that is not ready", { f: r.f, st: rowState(r.f) });
          }
        }
      }
    });
    const ms = Math.round(performance.now() - t0), names = ["a report the user asked for never goes without the user", "while off only the user's own Send of a report they asked for does anything, and it queues, confirms and switches on nothing", "asking for a report lifts only the wait for a repeat", "a refused sign-in is never ready for the round", "the round sends only with a usable sign-in", "no Send offered where the last check said not eligible", "Send offered exactly when it would do something", "only a Send that posts, opens or queues confirms", "nothing asked before a confirmation", "no work for a Send that cannot go", "no comment on its own issue", "no stuck state", "a waiting state ends by time alone", "no link path without the user", "nothing posts when it must not", "every Send ends", "a user Send is the confirmation", "posted = previewed", "changed at most once", "row state agrees with the answer", "nothing done: not ready", "a fixed row offers no Send on this version", "after updating past the fix a repeat is the regression path", "a fix this version holds, or one of the same day (order not decided), never blocks it", "a withdrawn issue never blocks, suppresses or marks fixed", "a re-look only on day-old knowledge, never while off, unconfirmed, backing off or for a private report", "a state resting on an issue is never final for ever"];
    check(`the rules table: ${combos} combinations of a signature's facts, ${sends} Sends (4 askers, 2 paths, 4 search answers) in ${ms} ms hold ${names.length} invariants (${names.join("; ")})`,
      Object.keys(bad).length === 0 && combos > 4000000, JSON.stringify(bad));
  }
  { // the records this install keeps (server/report-rules.ts didFrom): every list of up to 3, each of every kind,
    // version (older or newer than this one) and withdrawn or not
    // (issue numbers 1 and 2, or none: a private report), against every set of issues known withdrawn now
    const KIND = ["issue", "comment", "regression", "private"] as const, one = KIND.flatMap((what) => ["old", "new"].flatMap((version) => (what === "private" ? [{ what, version }] : [1, 2].map((n) => ({ what, version, n })))));
    const lists: any[][] = [[]]; for (let k = 0; k < 3; k++) for (const l of lists.filter((x) => x.length === k)) for (const e of one) lists.push([...l, e]);
    const newer = (v: string) => v === "old", bad: unknown[] = [], GONE = [[], [1], [2], [1, 2]];
    for (const l of lists) for (const g of GONE) {
      const w = (n: number) => g.includes(n), got = didFrom(l, newer, w), clean = didFrom(l.filter((e) => e.n === undefined || !w(e.n)), newer, () => false);
      if (JSON.stringify(got) !== JSON.stringify(clean) && bad.length < 3) bad.push({ l, g, got, clean });
    }
    check(`a record on an issue known withdrawn never makes a row final, and counts again once it is not: for all ${lists.length} lists of records and 4 sets of withdrawn issues, what was done (did, own, newer) equals that of the list without the records on withdrawn issues`, !bad.length && lists.length > 2900, JSON.stringify(bad));
  }
  { // privacy: off, unconfirmed automatic mode (an unmodified install: eligible whatever the mode, so only these guards hold)
    const { r, sigs } = reporter({ deps: { apadDir: makeInstall(join(base, "install-off")) } }), at = gh.seen.length;
    const pv = r.preview(sigs[0]), s = await r.send(sigs[0], us(r, sigs[0])); await r.tick({ outbox: true });
    const off = !s.ok && s.status === 409 && pv.ok && reqs(at).length === 0;
    r.setMode("auto"); await r.tick({ outbox: true }); await r.tick();
    const auto0 = reqs(at).filter((x) => x.path !== "/user").length === 0 && !r.firstSendConfirmed;
    const outboxAuto = await r.send(sigs[0], { user: false });
    check("nothing leaves while reporting is off (send refused, no request; the preview is made locally), nor in automatic mode before the first confirmed send (rounds and the outbox send nothing)",
      off && auto0 && !outboxAuto.ok && posts(at).length === 0, JSON.stringify({ s, pv: pv.ok, reqs: reqs(at).map((x) => x.path), outboxAuto }));
  }
  let issueSig = "";
  { // the first send: search, create; the preview's text is what GitHub got
    const { r, sigs } = reporter(), at = gh.seen.length; r.setMode("ask");
    const pv = r.preview(sigs[0]), s = await r.send(sigs[0], us(r, sigs[0]));
    const iss = gh.issues.find((i) => i.body.includes(sigs[0]));
    const list: any = await r.list();
    issueSig = sigs[0];
    check("ask mode, Send: one search on the signature, then the issue is created with exactly the previewed title and body (valid by the schema); the row says sent #n and the Sent list has it; the first send is now confirmed",
      s.ok && s.state === "sent" && pv.ok && pv.preview.path === "api" && !!iss && iss.title === pv.preview.title && iss.body === pv.preview.body && validate(iss.body, V).ok
        && reqs(at).some((x) => x.path === "/search/issues" && decodeURIComponent(x.search ?? "").includes(`"apad-sig: ${sigs[0]}"`)) && posts(at).length === 1
        && list.rows[0].state === "sent" && list.rows[0].issue?.n === iss.number && list.sent[0]?.what === "issue" && r.firstSendConfirmed && list.signin.kind === "settings" && list.signin.login === "test-owner",
      JSON.stringify({ s, iss: iss?.number, reqs: reqs(at).map((x) => `${x.method} ${x.path}`), rows: list.rows, sent: list.sent }));
    check("the token went only into the Authorization header (never a path, query or body), and no answer of the page's API holds it", !tokenElsewhere() && !JSON.stringify(list).includes(TOKEN) && !JSON.stringify(pv).includes(TOKEN), "");
    const again = await r.send(sigs[0], us(r, sigs[0]));
    check("the same install does not send the same signature again (nothing done, the row stays sent)", (again.ok ? again.state === "sent" : false) && posts(at).length === 1, JSON.stringify(again));
  }
  { // a second install: the search finds the issue → one comment; again → none; from a newer version → one more
    const clock = { t: T0 }, a = reporter({ clock, facts: { version: V_OLD } }); a.r.setMode("ask");
    const at = gh.seen.length, s1 = await usAgain(a.r, issueSig), s2 = await a.r.send(issueSig, us(a.r, issueSig));
    const iss = gh.issues.find((i) => i.body.includes(issueSig))!, c1 = iss.comments.length;
    a.facts.version = V_NEW; clock.t += D; const s3 = await usAgain(a.r, issueSig); // its issue is looked at again at most once a day
    check("a second install: the search finds the issue → one comment (version, system, count only; valid); no second comment from the same version; one more from a newer version",
      s1.ok && s1.state === "commented" && s2.ok && s2.state === "commented" && c1 === 1 && validateComment(iss.comments[0].body).ok && s3.ok && iss.comments.length === 2 && posts(at).filter((x) => /\/issues$/.test(x.path)).length === 0,
      JSON.stringify({ s1, s2, s3, comments: iss.comments.map((c) => c.body) }));
  }
  { // caps: 3 new issues a day; the 4th queued and sent the next day (outbox)
    const recs = [0, 1, 2, 3].map((i) => rec({ frames: [`${join(APAD_DIR, "server", "sessions.ts")}:ended`], message: `failed ${"x".repeat(i)}`, errorClass: ["TypeError", "RangeError", "SyntaxError", "ReferenceError"][i] }));
    const { r, sigs, clock } = reporter({ recs }); r.setMode("ask");
    const out: any[] = []; for (const s of sigs) out.push(await r.send(s, us(r, s)));
    const q = r.waiting(sigs[3]), rowQ0 = ((await r.list()) as any).rows.find((x: any) => x.sig === sigs[3]), rowQ = rowQ0?.state, textQ = rowQ0?.stateText;
    clock.t += 12 * H + 60_000; const at = gh.seen.length; await r.tick({ outbox: true }); // the next UTC day, the report's text unchanged
    const sentNext = !r.waiting(sigs[3]) && gh.issues.some((i) => i.body.includes(sigs[3])) && posts(at).length === 1;
    check("at most 3 new issues a day: the 4th is queued (row: queued, its text names today's limit and tomorrow, not GitHub being unreachable) and the outbox sends it the next day",
      out.slice(0, 3).every((x) => x.ok) && !out[3].ok && out[3].state === "queued" && q && rowQ === "queued" && /limit of new reports.*tomorrow/.test(textQ) && !/reached$|can be reached/.test(textQ) && sentNext, JSON.stringify({ out, q, rowQ, textQ, sentNext }));
  }
  { // storm breaker
    const CLASSES = ["TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError", "AggregateError", "AbortError", "KeyError", "ValueError", "IndexError", "NameError"];
    const recs = CLASSES.map((c) => rec({ message: "failed", errorClass: c }));
    const { r, sigs } = reporter({ recs }); r.setMode("ask");
    const at = gh.seen.length, s = await r.send(sigs[0], us(r, sigs[0])), l: any = await r.list();
    check("storm breaker: more than 10 new signatures within an hour pause sending (refused with its reason, no request; pausedUntil in the list)", new Set(sigs).size === 12 && !s.ok && /paused/i.test(s.error) && reqs(at).filter((x) => x.path !== "/user").length === 0 && !!l.pausedUntil && l.rows.every((x: any) => !x.canSend), JSON.stringify({ s, p: l.pausedUntil }));
  }
  { // a sign-in GitHub refuses (fine-grained token): the link path; the issue found later by search
    const { r, sigs, clock } = reporter({ recs: [rec({ frames: [fr("newProject")], message: "cannot read", errorClass: "RangeError" })] }); r.setMode("ask");
    gh.fail("POST", /\/repos\/[^/]+\/[^/]+\/issues$/, 403, { message: "Resource not accessible by personal access token" });
    const s1 = await r.send(sigs[0], us(r, sigs[0])), row1 = ((await r.list()) as any).rows[0], pv = r.preview(sigs[0]);
    const s2 = await r.send(sigs[0], us(r, sigs[0]));
    const u = s2.ok && s2.open ? new URL(s2.open) : null;
    const filled = !!u && u.origin === "https://github.com" && u.pathname === `/${REPO}/issues/new` && pv.ok && u.searchParams.get("body") === pv.preview.body && u.searchParams.get("title") === pv.preview.title;
    gh.issue(REPO, pv.ok ? pv.preview.title : "", pv.ok ? pv.preview.body : ""); // the user submits it in the browser
    clock.t += 61_000; const at = gh.seen.length; await r.tick();
    const row2 = ((await r.list()) as any).rows[0], unauth = reqs(at).filter((x) => x.path === "/search/issues").every((x) => x.auth === null);
    check("a sign-in GitHub refuses for the repository → the row says waiting for a GitHub sign-in and offers the link path: GitHub's new-issue form filled with exactly the previewed title and body; the issue is then found by an unauthenticated search and the row says sent",
      !s1.ok && s1.state === "signin" && row1.state === "signin" && pv.ok && pv.preview.path === "link" && s2.ok && s2.state === "opened" && filled && unauth && row2.state === "sent" && !!row2.issue,
      JSON.stringify({ s1, row1: row1.state, s2, row2 }));
  }
  { // no sign-in at all, the issue exists: the link opens it
    const { r, sigs } = reporter({ deps: { settingsToken: () => "", apadDir: makeInstall(join(base, "install-a")) } }); r.setMode("ask");
    const at = gh.seen.length, s = await r.send(sigs[0], us(r, sigs[0])), iss = gh.issues.find((i) => i.body.includes(sigs[0]));
    const l: any = await r.list();
    check("no sign-in, an open issue with the signature exists → Send opens that issue (add a thumbs-up there), nothing is posted; signin kind none",
      s.ok && s.open === iss?.html_url && /thumbs-up/.test(s.text) && l.signin.kind === "none" && posts(at).length === 0 && reqs(at).every((x) => x.auth === null), JSON.stringify({ s, l: l.signin }));
  }
  { // offline → outbox → retried; a rate-limit answer → back-off 1 h
    const { r, sigs, clock } = reporter({ recs: [rec({ frames: [fr("githubLogin")], message: "cannot open", errorClass: "SyntaxError" })] }); r.setMode("ask");
    gh.fail("GET", /^\/search\/issues$/, 500, { message: "Server Error" });
    const s1 = await r.send(sigs[0], us(r, sigs[0])), q1 = r.waiting(sigs[0]);
    await r.tick({ outbox: true });
    const sent = gh.issues.some((i) => i.body.includes(sigs[0])) && !r.waiting(sigs[0]);
    check("GitHub not answering → queued in the outbox (row queued); the outbox round sends it", !s1.ok && s1.state === "queued" && q1 && sent, JSON.stringify({ s1, q1, sent }));
    const b = reporter({ recs: [rec({ frames: [fr("startError")], message: "cannot write", errorClass: "SyntaxError" })], clock }); b.r.setMode("ask");
    gh.fail("POST", /\/issues$/, 403, { message: "You have exceeded a secondary rate limit. Please wait a few minutes before you try again." });
    const s2 = await b.r.send(b.sigs[0], us(b.r, b.sigs[0])), at = gh.seen.length, s3 = await b.r.send(b.sigs[0], us(b.r, b.sigs[0]));
    clock.t += H + 1000; await b.r.tick({ outbox: true });
    check("a rate-limit answer (403 secondary limit) → back off 1 h: queued, nothing asked within the hour, sent by the outbox after it",
      !s2.ok && s2.state === "queued" && !s3.ok && /wait/i.test(s3.error) && reqs(at).length > 0 && gh.issues.some((i) => i.body.includes(b.sigs[0])), JSON.stringify({ s2, s3 }));
  }
  { // closed issues: not APAD's → suppressed; released → a regression comment from a newer version only
    const a = reporter({ recs: [rec({ frames: [fr("ensureNewRoot")], message: "cannot find", errorClass: "RangeError" })] }); a.r.setMode("ask");
    const pv = a.r.preview(a.sigs[0]); if (pv.ok) gh.issue(REPO, pv.preview.title, pv.preview.body, { state: "closed", labels: ["not-apad"] });
    const at = gh.seen.length, s = await a.r.send(a.sigs[0], us(a.r, a.sigs[0])), row = ((await a.r.list()) as any).rows[0];
    check("closed as not APAD's → suppressed here (row: not APAD's, decided by its developer), nothing posted", s.ok && s.state === "suppressed" && /developer/.test(s.text) && row.state === "suppressed" && posts(at).length === 0, JSON.stringify({ s, row: row.state }));
    const b = reporter({ recs: [rec({ frames: [fr("serveStatic")], message: "cannot parse", errorClass: "RangeError" })], facts: { version: V_OLD } }); b.r.setMode("ask");
    const pb = b.r.preview(b.sigs[0]);
    const iss = pb.ok ? gh.issue(REPO, pb.preview.title, pb.preview.body, { state: "closed", labels: ["released"], comments: [{ body: "Released in v2026.12.10-ccccccc.", author_association: "OWNER", html_url: "x" }, { body: "Released in v2026.12.30-ddddddd.", author_association: "NONE", html_url: "y" }] }) : null;
    const old = await b.r.send(b.sigs[0], us(b.r, b.sigs[0]));
    b.facts.version = V_NEW; const nw = await usAgain(b.r, b.sigs[0]), last = iss?.comments[iss.comments.length - 1]?.body ?? "";
    const vc = validateComment(last);
    check("closed and released: from a version older than the release → fix on its way, nothing posted; from a newer one → one regression comment (valid, seen again after the fix); a release comment by a non-member is ignored",
      old.ok && old.state === "fix-coming" && nw.ok && nw.state === "commented" && vc.ok && vc.fields.regression === true && iss?.comments.length === 3, JSON.stringify({ old, nw, last }));
  }
  { // D123 g: an issue closed as withdrawn (a test report taken down) counts as no issue: never suppresses, never a fix
    const rw = () => rec({ frames: [fr("ensureNewRoot")], message: "cannot withdraw", errorClass: "URIError" });
    const clock = { t: T0 }, a = reporter({ recs: [rw()], facts: { version: V_OLD }, clock }); a.r.setMode("ask");
    const s0 = await usAgain(a.r, a.sigs[0]), sig = a.sigs[0], first = gh.issues.find((i) => i.body.includes(sig))!;
    // an install that sees it closed as not APAD's: suppressed here
    first.state = "closed"; first.labels = ["apad-report", "not-apad"];
    const cclock = { t: T0 }, c = reporter({ recs: [rw()], facts: { version: V_OLD }, clock: cclock }), cs = (c.r as any).s; c.r.setMode("ask"); cs.firstSendConfirmed = true;
    await usAgain(c.r, sig); const supC = cs.suppressed.includes(sig);
    // the maintainers withdraw it; it also carries labels that would otherwise suppress it or mark it fixed
    first.labels = ["apad-report", "withdrawn", "not-apad", "released"]; first.comments.push({ body: "Released in v2026.12.10-ccccccc.", author_association: "OWNER", html_url: "x" } as any);
    // the round looks again only once the knowledge is a day old and the fault was seen since; once a day; never while off
    const searchesOf = async (r: Reporter) => { const at = gh.seen.length; await r.tick(); return reqs(at).filter((x) => x.path.startsWith("/search/issues")).length; };
    const n0 = await searchesOf(c.r); cclock.t += D; const n1 = await searchesOf(c.r);
    c.j.add(rw(), "again", cclock.t); c.r.setMode("off"); const nOff = await searchesOf(c.r); c.r.setMode("ask"); cs.firstSendConfirmed = true;
    const n2 = await searchesOf(c.r), n3 = await searchesOf(c.r), rowC = ((await c.r.list()) as any).rows[0];
    // while it is known withdrawn, a release line listing it suppressed adds nothing
    c.r.learnRelease({ state: "available", tag: V_NEW, suppressed: [sig] });
    check("a signature suppressed by an issue seen as not APAD's: the round looks the issue up again once the knowledge is a day old and the fault was seen since (not before, not while off, once); found withdrawn, the suppression is lifted and the row is ready; a release line then listing it suppressed adds nothing",
      supC && n0 === 0 && n1 === 0 && nOff === 0 && n2 === 1 && n3 === 0 && !cs.suppressed.includes(sig) && rowC.state === "ready", JSON.stringify({ supC, n0, n1, nOff, n2, n3, row: rowC.state, sup: cs.suppressed.includes(sig) }));
    const b = reporter({ recs: [rw()] }); b.r.setMode("ask");
    const pb = b.r.preview(sig), at = gh.seen.length, sb = await b.r.send(sig, us(b.r, sig));
    const made = gh.issues.filter((i) => i.body.includes(sig)), second = made.find((i) => i !== first), rowB = ((await b.r.list()) as any).rows[0], postedB = posts(at).length;
    // the install that sent the withdrawn one, from the same version (its row "sent"): the round looks again a day
    // later while the fault keeps occurring, finds it withdrawn, and the record counts as never made: the other
    // install's open issue is commented on (not "sent" with nothing posted)
    const rowA0 = ((await a.r.list()) as any).rows[0].state;
    clock.t += D; a.j.add(rw(), "again", clock.t); const na = await searchesOf(a.r), rowA = ((await a.r.list()) as any).rows[0].state;
    const sa = await usAgain(a.r, sig);
    // the maintainers reinstate it: the next look counts the record again, so nothing goes on this install's own issue
    first.state = "open"; first.labels = ["apad-report"]; const cFirst = first.comments.length;
    clock.t += D; a.j.add(rw(), "third", clock.t); const nb = await searchesOf(a.r), rowA2 = ((await a.r.list()) as any).rows[0];
    const again = await a.r.send(sig, { user: true }), postedOwn = first.comments.length !== cFirst;
    check("the install that sent an issue later withdrawn, from the same version: a day later, with the fault seen again, the round looks again (one search), the row is ready to comment on the other install's open issue; once the maintainers reinstate the withdrawn one, the next look counts it as this install's again and nothing is posted on it",
      rowA0 === "sent" && na === 1 && rowA === "ready" && nb === 1 && rowA2.state === "commented" && rowA2.issue?.n === first.number && !postedOwn, JSON.stringify({ rowA0, na, rowA, nb, rowA2: rowA2.state, n: rowA2.issue?.n, again, postedOwn }));
    check("an issue closed as withdrawn (also labelled not-apad and released) counts as no issue: another install's preview is the full report and its Send opens a new issue (not suppressed, no fix on its way, no comment on the withdrawn one); the row links the new issue; the install that sent the withdrawn one comments on the new issue, from the same version",
      s0.ok && s0.state === "sent" && pb.ok && pb.preview.show === "report" && sb.ok && sb.state === "sent" && made.length === 2 && !!second && second.state === "open" && first.comments.length === 1
        && rowB.state === "sent" && rowB.issue?.n === second.number && !((b.r as any).s.suppressed as string[]).includes(sig) && postedB === 1 && sa.ok && sa.state === "commented" && second.comments.length === 1,
      JSON.stringify({ s0, pb: pb.ok && pb.preview.show, sb, rowB, sa, made: made.map((i) => [i.number, i.state, i.comments.length]) }));
  }
  { // D123 h: the fix reaching the reporter — the update check's release notes list the signature as fixed or suppressed
    const V_FIX = "v2026.12.10-ccccccc", a = reporter({ recs: [uniq(), uniq(), uniq()], facts: { version: V_OLD } }); a.r.setMode("ask"); (a.r as any).s.firstSendConfirmed = true;
    const [fx, sp, hd] = a.sigs, fix = (sig: string, first = V_FIX) => ({ sig, in: first });
    mkdirSync(a.r.outbox, { recursive: true }); writeFileSync(join(a.r.outbox, `${fx}.json`), JSON.stringify({ sig: fx, at: T0, by: "user" }));
    // hd: the newer release V_FIX lists it again, as first released in V_OLD (a pre-release), the version this install runs
    const cur = a.r.learnRelease({ state: "available", tag: V_FIX, fixes: [fix(hd, V_OLD)] }); // a fix this version holds: no Update said
    // the same day as the first release but another commit: order not decided → not blocked, no Update said; the
    // release this install runs (state current, its own tag) lists a fix → held, never "Fixed in <its own tag>"
    const sd = reporter({ recs: [uniq(), uniq()], facts: { version: "v2026.12.10-ddddddd" } }); sd.r.setMode("ask");
    const sdSaid = sd.r.learnRelease({ state: "available", tag: "v2026.12.20-eeeeeee", fixes: [fix(sd.sigs[0], V_FIX)] });
    const own = sd.r.learnRelease({ state: "current", tag: "v2026.12.10-ddddddd", fixes: [fix(sd.sigs[1], "v2026.12.10-ddddddd")] });
    const sdl: any = await sd.r.list(), sd0 = sdl.rows.find((x: any) => x.sig === sd.sigs[0]), sd1 = sdl.rows.find((x: any) => x.sig === sd.sigs[1]);
    check("a fix first released on the same day as this version by another commit (order not decided) neither blocks the row nor says Update; one listed by the release this install runs is held: \"Fixed in\" never names the running version",
      sdSaid === false && own === false && sd0?.state === "ready" && sd0?.canSend === true && !sd0?.fixedIn && sd1?.state === "ready" && sd1?.canSend === true && !sd1?.fixedIn && !sdl.rows.some((x: any) => x.fixedIn === "v2026.12.10-ddddddd"),
      JSON.stringify({ sdSaid, own, sd0, sd1 }));
    { // D136: a fix first released in a version number, seen from a date version, from an older, the same and a newer number
      const seen = await Promise.all(["v2026.12.23-62bf8d0", "v1.9.0", "v1.10.0-pre.1", "v1.10.0", "v1.11.0"].map(async (version) => { const x = reporter({ recs: [uniq()], facts: { version } }); x.r.setMode("ask");
        const said = x.r.learnRelease({ state: "available", tag: "v1.12.0", fixes: [fix(x.sigs[0], "v1.10.0")] }); return `${said}:${((await x.r.list()) as any).rows[0]?.fixedIn ?? ""}`; }));
      check("\"Fixed in\" with version numbers: a date version and every lower number are told to update, the version that brought the fix and later ones are not", seen.join() === "true:v1.12.0,true:v1.12.0,true:v1.12.0,false:,false:", seen.join());
    }
    const said = a.r.learnRelease({ state: "available", tag: V_FIX, fixes: [fix(fx), fix("v1-000000000000"), fix("not a signature"), { sig: fx.replace(/.$/, "0"), in: "later" }], suppressed: [sp] });
    const at = gh.seen.length, l: any = await a.r.list(), row = l.rows.find((x: any) => x.sig === fx), rsp = l.rows.find((x: any) => x.sig === sp);
    const pv = a.r.preview(fx), s = await a.r.send(fx, us(a.r, fx)), undo = await a.r.dismiss(sp, "one", true), auto = await a.r.send(fx, { user: false });
    const d = reporter({ recs: [uniq()], facts: { version: "dev" } }), dev = d.r.learnRelease({ state: "available", tag: V_FIX, fixes: [fix(d.sigs[0])] }), drow = ((await d.r.list()) as any).rows[0];
    const rhd = l.rows.find((x: any) => x.sig === hd);
    check("a newer release's notes list a signature as fixed first in that release: the row says fixed with it (fixedIn), offers no Send, previews nothing, a Send (the user's or not) sends nothing and asks GitHub nothing about the report (only who is signed in), its outbox entry goes; one listed as suppressed is not APAD's and cannot be undone; one listed as first fixed in the version this install runs (a pre-release) is not fixed here and no Update is said for it; a development copy marks nothing fixed",
      cur === false && rhd?.state === "ready" && rhd?.canSend === true && !rhd?.fixedIn && said === true && row?.state === "fixed" && row?.fixedIn === V_FIX && row?.canSend === false && pv.ok && pv.preview.show === "none" && !s.ok && s.state === "fixed" && !auto.ok
        && rsp?.state === "suppressed" && rsp?.canSend === false && !undo.ok && undo.status === 409 && reqs(at).filter((x) => x.path !== "/user").length === 0 && !a.r.waiting(fx) && dev === false && drow?.state === "ready",
      JSON.stringify({ cur, said, row, rhd, rsp: rsp?.state, pv: pv.ok && pv.preview.show, s, undo, dev, drow: drow?.state }));
    // updated past the fix: the fact is gone; the fault again on this newer version finds its issue closed and released → the regression comment
    a.facts.version = V_NEW;
    const pa = a.r.preview(fx), iss = pa.ok ? gh.issue(REPO, pa.preview.title, pa.preview.body, { state: "closed", labels: ["released"], comments: [{ body: `Released in ${V_FIX}`, author_association: "OWNER", html_url: "x" }] }) : null;
    const l2: any = await a.r.list(), row2 = l2.rows.find((x: any) => x.sig === fx), s2 = await usAgain(a.r, fx), vc = validateComment(iss?.comments[iss.comments.length - 1]?.body ?? "");
    check("after updating past the fix the row is no longer fixed (ready), and a Send finds the issue closed and released in an older version: one regression comment",
      row2?.state === "ready" && !row2?.fixedIn && s2.ok && s2.state === "commented" && vc.ok && vc.fields.regression === true && iss?.comments.length === 2, JSON.stringify({ row2, s2 }));
    // hd on the pre-release that first held its fix (the regular release re-lists it): seen again → the regression path,
    // judged by the first release after the newest fix (not by the later regular release's comment)
    a.facts.version = V_OLD;
    const ph = a.r.preview(hd), ih = ph.ok ? gh.issue(REPO, ph.preview.title, ph.preview.body, { state: "closed", labels: ["released"], comments: [
      { body: `<!-- apad-fixed v1 sig=${hd} commit=${"e".repeat(40)} -->\nFixed by ${"e".repeat(40)}.`, author_association: "OWNER", html_url: "f" },
      { body: `Released in ${V_OLD} (pre-release)`, author_association: "OWNER", html_url: "p" }, { body: `Released in ${V_FIX}`, author_association: "OWNER", html_url: "r" }] }) : null;
    const sh = await usAgain(a.r, hd), vh = validateComment(ih?.comments[ih.comments.length - 1]?.body ?? "");
    check("a fix first released in the pre-release this install runs, re-listed by a later regular release: the fault seen again on the pre-release is reported as a regression (one comment), never held back as fixed",
      sh.ok && sh.state === "commented" && vh.ok && vh.fields.regression === true && ih?.comments.length === 4, JSON.stringify({ sh, last: ih?.comments[ih.comments.length - 1]?.body }));
  }
  { // security sites: only a private report, never automatically
    const sec = rec({ frames: [`${join(APAD_DIR, "server", "main.ts")}:tokenOk`], message: "cannot read", errorClass: "TypeError" });
    const { r, sigs, facts } = reporter({ recs: [sec] }); void facts;
    r.setMode("auto"); (r as any).s.firstSendConfirmed = true;
    const at = gh.seen.length; await r.tick(); const auto = posts(at).length;
    const pv = r.preview(sigs[0]), s = await r.send(sigs[0], us(r, sigs[0])), adv = gh.advisories.find((x) => x.description.includes(sigs[0]));
    check("a fault at a security-relevant site: never sent automatically; on Send it goes only as a private vulnerability report with the same checked title and body, never a public issue",
      auto === 0 && pv.ok && pv.preview.private && s.ok && s.state === "private" && !!adv && adv.summary === (pv.ok ? pv.preview.title : "") && !gh.issues.some((i) => i.body.includes(sigs[0])), JSON.stringify({ auto, s, adv: !!adv }));
  }
  { // what the recorder saw (D123 p): ready, but the consent text does not cover it yet
    const seen = rec({ kind: "stall", errorClass: "", message: "", frames: [], seen: { sign: "loop-in-step", flow: "notes-round", steps: [{ flow: "notes-round", step: "sync", times: 1 }], ended: "restarted" } }), plain = uniq();
    const { r, sigs, dir } = reporter({ recs: [seen, plain] }); r.setMode("auto"); (r as any).s.firstSendConfirmed = true;
    const at = gh.seen.length; await r.tick(); const auto = posts(at).length, row = ((await r.list()) as any).rows.find((x: any) => x.sig === sigs[0]), at1 = gh.seen.length, old = await r.send(sigs[0], us(r, sigs[0])), kept = posts(at1).length + gh.issues.filter((i) => i.body.includes(sigs[0])).length; r.agree(CONSENT_TEXT); const s = await r.send(sigs[0], us(r, sigs[0]));
    check("a report without an error is never sent under a consent text that says nothing of it, neither automatically nor by a Send without a ticket, while another fault goes; the user's own Send posts it once they agreed to the present text, and its row says what it is about",
      !old.ok && old.state === "consent" && kept === 0 && row?.state === "ready" && row.about?.sign === "loop-in-step" && row.about.part === "notes" && auto > 0 && gh.issues.some((i) => i.body.includes(sigs[1])) && s.ok && s.state === "sent" && gh.issues.filter((i) => i.body.includes(sigs[0])).length === 1, JSON.stringify({ auto, row, old, kept, s }));
    const p = r.preview(sigs[0]), iss = gh.issues.find((i) => i.body.includes(sigs[0])), l = (await r.list()) as any, later = reporter({ recs: [seen, plain], dir }).r, p2 = later.preview(sigs[0]); for (let i = 0; i < 50; i++) (later as any).record(sigs[1], { what: "issue", n: 9000 + i, url: "https://github.com/x/y/issues/1" }, { title: "t", body: "b" }); const p3 = later.preview(sigs[0]), named = l.sent.find((x: any) => x.sig === sigs[0]), named2 = l.sent.find((x: any) => x.sig === sigs[1]), J = JSON.stringify;
    check("what was sent is kept word for word and shown with where it is, not in the list of every answer, which has the names to call it by; it is still there after a restart, and gone once fifty others were sent", p.ok && !!iss && p.preview.posted?.title === iss.title && p.preview.posted.body === iss.body && p.preview.posted.n === iss.number && l.sent.length === 2 && J([named?.kind, named?.about, named2?.kind, named2?.about]) === J(["stall", { sign: "loop-in-step" }, "exception", undefined]) && /^server\//.test(named2.frame) && l.sent.every((x: any) => x.body === undefined && x.title === undefined) && p2.ok && p2.preview.posted?.body === iss.body && p3.ok && p3.preview.posted === undefined, JSON.stringify({ p, sent: l.sent, p2, p3 }));
    const waits = async (recs: [FaultRecord, string][]) => { const w = reporter({ recs: [] }); let sig = ""; for (const [x, run] of recs) sig = w.j.add(x, run, w.clock.t - H); return ((await w.r.list()) as any).rows.find((x: any) => x.sig === sig); }, u = uniq(), hang = { ...seen, seen: { ...seen.seen, flow: "git-check", steps: [{ flow: "git-check", step: "look", times: 1 }] } } as FaultRecord;
    const w1 = await waits([[u, "a"]]), w3 = await waits([1, 2, 3, 4, 5, 6, 7, 8].map(() => [u, "a"])), w2 = await waits([[hang, "a"]]);
    check("a problem not offered yet says what it waits for: that it happens again, or, seen often in one run, that it also happens after a restart", [w1, w2, w3].every((x) => x.state === "waiting") && w1.stateText === "waits until it happens again" && w2.stateText === w1.stateText && w3.count === 8 && w3.stateText === "waits until it also happens after a restart" && w1.says === "failed", JSON.stringify([w1, w2, w3]));
  }
  { // the same for an agent's report, which names a file (`where`) and has no frames
    const ag = { source: "agent" as const, kind: "agent-report" as const, errorClass: "", message: "", frames: [], component: "apad" as const, defect: "tool-bug" as const, where: "server/redact.ts" };
    const { r, sigs } = reporter({ recs: [rec(ag)] });
    r.setMode("auto"); (r as any).s.firstSendConfirmed = true;
    const at = gh.seen.length; await r.tick(); const auto = posts(at).length, row = ((await r.list()) as any).rows[0];
    const pv = r.preview(sigs[0]), s = await r.send(sigs[0], us(r, sigs[0])), adv = gh.advisories.find((x) => x.description.includes(sigs[0]));
    check("an agent's report about a security-relevant file: never sent automatically; on Send it goes only as a private vulnerability report, never a public issue",
      row?.state === "ready" && row.security === true && auto === 0 && pv.ok && pv.preview.private && s.ok && s.state === "private" && !!adv && !gh.issues.some((i) => i.body.includes(sigs[0])), JSON.stringify({ auto, row, s, adv: !!adv }));
  }
  { // a body that fails the check is never sent; the leak gate holds one back
    const t = reporter({ recs: [rec({ frames: [fr("integrationView")], message: "cannot close", errorClass: "TypeError" })], deps: { tamper: (b) => b + "| extra | /home/someone/secret-project |\n" } }); t.r.setMode("ask");
    const at = gh.seen.length, s = await t.r.send(t.sigs[0], us(t.r, t.sigs[0])), row = ((await t.r.list()) as any).rows[0];
    check("privacy: a body that fails the validator (one extra row) is never sent: no request at all, the row says held by the privacy check", !s.ok && s.state === "privacy" && row.state === "privacy" && reqs(at).filter((x) => x.path !== "/user").length === 0, JSON.stringify({ s, row: row.state }));
    const l = reporter({ recs: [rec({ frames: [fr("recheck")], message: "cannot stat", errorClass: "TypeError" })], deps: { secrets: () => [TOKEN, "server/main.ts:recheck"] } }); l.r.setMode("ask");
    const at2 = gh.seen.length, s2 = await l.r.send(l.sigs[0], us(l.r, l.sigs[0]));
    check("privacy: a body holding one of this computer's secret values (the leak check's content rules) is held, no request", !s2.ok && s2.state === "privacy" && reqs(at2).filter((x) => x.path !== "/user").length === 0, JSON.stringify(s2));
    const nv = reporter({ recs: [rec({ frames: [fr("runCapture")], message: "cannot sync", errorClass: "TypeError" })], deps: { vocab: () => null } }); nv.r.setMode("ask");
    const at3 = gh.seen.length, s3 = await nv.r.send(nv.sigs[0], us(nv.r, nv.sigs[0]));
    check("no vocabulary → no report is built, nothing sent", !s3.ok && /A file of APAD is missing/.test(s3.error) && reqs(at3).filter((x) => x.path !== "/user").length === 0, JSON.stringify(s3));
  }
  { // the user's choices
    const recs = [rec({ frames: [fr("scanMachine")], message: "cannot move", errorClass: "TypeError" }), rec({ frames: [fr("greenProblem")], message: "cannot copy", errorClass: "TypeError" }), rec({ kind: "update", frames: [], message: "cannot swap", errorClass: "Unknown" })];
    const { r, sigs } = reporter({ recs }); r.setMode("ask");
    const d1 = await r.dismiss(sigs[0], "one"), d2 = await r.dismiss(sigs[2], "kind"), bad = [await r.dismiss("v1-zz", "one"), await r.dismiss(sigs[1], "all"), await r.dismiss(sigs[1], "one", "yes"), r.setMode("sometimes")];
    const at = gh.seen.length, s1 = await r.send(sigs[0], us(r, sigs[0])), s2 = await r.send(sigs[2], us(r, sigs[2])), rows = ((await r.list()) as any).rows, asked = reqs(at).filter((x) => x.path !== "/user").length;
    gh.fail("GET", /^\/search\/issues$/, 500); await r.send(sigs[1], us(r, sigs[1])); const q = r.waiting(sigs[1]);
    r.setMode("off"); const emptied = !existsSync(r.outbox);
    check("Not this one and Never this kind: those rows say not sent and Send is refused without a report request (only the sign-in's login is asked, to show it); bad values are refused naming the field; Stop reporting (off) empties the queue",
      d1.ok && d2.ok && bad.every((x) => !x.ok) && !s1.ok && !s2.ok && asked === 0 && rows.filter((x: any) => x.state === "dismissed").length === 2 && q && emptied,
      JSON.stringify({ d1, d2, bad, s1, s2, q, emptied }));
  }
  { // Q7: unmodified installs only, judged against the PUBLISHED release's manifest
    const inst = makeInstall(join(base, "install")), mf = (): Record<string, string> => Object.fromEntries(Object.entries<any>(JSON.parse(readFileSync(join(inst, MANIFEST_NAME), "utf8")).files).map(([f, x]) => [f, x.sha256]));
    const pub = mf(), intact = unmodified(inst, pub);
    writeFileSync(join(inst, "server", "a.ts"), "export const a = 2;\n"); const changed = unmodified(inst, pub);
    writeFileSync(join(inst, "server", "b.ts"), "export const b = 1;\n"); writeFileSync(join(inst, "server", "a.ts"), "export const a = 1;\n"); const extra = unmodified(inst, pub);
    rmSync(join(inst, "server", "b.ts"));
    // an intact install: its first Send fetches the release's manifest (package + checksum), then sends
    const ok1 = reporter({ dir: join(base, "inst-ok"), recs: [rec({ frames: [fr("body")], message: "cannot bind", errorClass: "TypeError" })], deps: { apadDir: inst } }); ok1.r.setMode("ask");
    const l0: any = await ok1.r.list(), s0 = await ok1.r.send(ok1.sigs[0], us(ok1.r, ok1.sigs[0]));
    const fetched = gh.seen.some((x) => x.path.endsWith(`/releases/tags/${TAG}`));
    // the program file AND its own manifest changed together: the published manifest still tells
    writeFileSync(join(inst, "server", "a.ts"), "export const a = 3;\n");
    const m0 = JSON.parse(readFileSync(join(inst, MANIFEST_NAME), "utf8")); m0.files["server/a.ts"].sha256 = createHash("sha256").update(readFileSync(join(inst, "server", "a.ts"))).digest("hex"); writeFileSync(join(inst, MANIFEST_NAME), JSON.stringify(m0));
    const m = reporter({ dir: join(base, "inst-state"), deps: { apadDir: inst } }); m.r.setMode("ask");
    const at = gh.seen.length, s = await m.r.send(m.sigs[0], us(m.r, m.sigs[0])), l: any = await m.r.list();
    check("only unmodified installs report, judged by the published release's manifest: equal → sent after fetching it once; a changed file or an unlisted program file → modified; an install whose file AND own manifest were both changed is refused, no report request",
      l0.eligible === null && s0.ok && fetched && intact === null && changed === "modified" && extra === "modified" && !s.ok && /differ from the release/.test(s.error) && l.eligible === false && l.notEligible?.reason === "modified"
        && reqs(at).filter((x) => x.path !== "/user" && !x.path.includes("/releases/")).length === 0,
      JSON.stringify({ l0: l0.eligible, s0, fetched, intact, changed, extra, s, l: l.notEligible }));
    // the release's manifest cannot be had (not published here): held, reason no-manifest, nothing sent
    const un = makeInstall(join(base, "install-unpub"), false); writeFileSync(join(un, MANIFEST_NAME), readFileSync(join(un, MANIFEST_NAME), "utf8").replace(COMMIT, "abcdef0123456789abcdef0123456789abcdef01"));
    const h = reporter({ dir: join(base, "inst-held"), deps: { apadDir: un } }); h.r.setMode("ask");
    const at2 = gh.seen.length, hs = await h.r.send(h.sigs[0], us(h.r, h.sigs[0])), hl: any = await h.r.list(), row = hl.rows[0];
    const plain = join(base, "plain"); mkdirSync(plain, { recursive: true });
    check("the published manifest cannot be fetched → the report is held (state held, reason no-manifest), nothing is sent; a copy without a program list → no-manifest",
      !hs.ok && hs.state === "held" && row.state === "held" && row.reason === "no-manifest" && posts(at2).length === 0 && installRelease(plain) === null, JSON.stringify({ hs, row }));
    gh.setLogin("someone-else");
    const dv = reporter({ recs: [rec({ frames: [fr("integrateApi")], message: "cannot list", errorClass: "TypeError" })] }); gh.setLogin("someone-else"); dv.r.setMode("ask");
    const s2 = await dv.r.send(dv.sigs[0], us(dv.r, dv.sigs[0]));
    check("a development checkout reports only when its sign-in owns APAD's repository (another login → refused, nothing posted)", !s2.ok && /owns APAD's repository/.test(s2.error), JSON.stringify(s2));
    gh.setLogin("test-owner");
  }
  { // APAD_NO_FETCH without a stand-in: nothing leaves
    const { r, sigs } = reporter({ recs: [rec({ frames: [fr("openSync")], message: "cannot kill", errorClass: "TypeError" })] }); r.setMode("ask");
    (r as any).login = { tok: createHash("sha256").update(TOKEN).digest("hex"), login: "test-owner", at: T0 }; // known before the switch-off
    const keep = process.env.APAD_TEST_GITHUB_API; delete process.env.APAD_TEST_GITHUB_API;
    const at = gh.seen.length, s = await r.send(sigs[0], us(r, sigs[0]));
    process.env.APAD_TEST_GITHUB_API = keep;
    check("APAD_NO_FETCH (a test run without a stand-in): no request is made; the report is queued", !s.ok && s.state === "queued" && gh.seen.length === at, JSON.stringify(s));
  }
  { // C1 + C2: the outbox remembers who chose a send; a mode switch wins over a send under way
    const { r, sigs } = reporter({ recs: [uniq(), uniq()] }); r.setMode("auto");
    (r as any).s.firstSendConfirmed = true;
    gh.fail("GET", /^\/search\/issues$/, 500, { message: "down" }, 2);
    await r.send(sigs[0], { user: false }); await r.send(sigs[1], us(r, sigs[1]));
    const all = () => [readdirSync(r.outbox).join(), ...sigs.map((x) => r.waiting(x))], q0 = all();
    r.setMode("ask"); const q1 = all();
    const at = gh.seen.length; await r.tick({ outbox: true });
    const sentUser = gh.issues.some((i) => i.body.includes(sigs[1])), sentAuto = gh.issues.some((i) => i.body.includes(sigs[0]));
    check("C1: an outbox entry keeps who chose it: switching from auto to ask removes the automatic mode's entry (never posted), the user's own Send stays and is sent by the outbox in ask mode",
      q0.join() === `${sigs[0]}.json,true,true` && q1.join() === ",false,true" && sentUser && !sentAuto && reqs(at).length > 0, JSON.stringify({ q0, q1, sentUser, sentAuto }));
    const inst = makeInstall(join(base, "install-c2"));
    let rr: Reporter | null = null;
    const c2 = reporter({ recs: [uniq()], deps: { apadDir: inst, releaseManifest: async (repo, tag, a) => { rr!.setMode("off"); return releaseManifest(repo, tag, a); } } }); rr = c2.r; c2.r.setMode("ask");
    const at2 = gh.seen.length, s2 = await c2.r.send(c2.sigs[0], us(c2.r, c2.sigs[0]));
    check("C2: Stop reporting while a send waits on GitHub: the send stops there (no search, no issue) and leaves nothing in the outbox",
      !s2.ok && reqs(at2).filter((x) => !x.path.includes("/releases/") && x.path !== "/user").length === 0 && !existsSync(c2.r.outbox) && c2.r.mode === "off", JSON.stringify({ s2, reqs: reqs(at2).map((x) => x.path) }));
  }
  { // C3: the user's Send must name the text it was shown
    const { r, sigs } = reporter({ recs: [uniq()] }); r.setMode("ask");
    const at = gh.seen.length, none = await r.send(sigs[0], { user: true }), wrong = await r.send(sigs[0], { user: true, hash: "0".repeat(64) }), bad = await r.send(sigs[0], { user: true, hash: "x" as any });
    const conf0 = r.firstSendConfirmed, asked = reqs(at).length, ok = await r.send(sigs[0], us(r, sigs[0]));
    check("C3: a Send without the preview's hash, or with another text's hash, is refused (409, state changed), sends nothing and does not count as the first confirmation; a malformed hash is 400; the shown text's hash sends",
      !none.ok && none.state === "changed" && none.status === 409 && !wrong.ok && wrong.state === "changed" && !bad.ok && bad.status === 400 && !conf0 && asked === 0 && ok.ok && r.firstSendConfirmed,
      JSON.stringify({ none, wrong, bad, conf0, asked, ok }));
  }
  { // C4: nothing asked of GitHub before the first confirmation, not even who is signed in
    const { r } = reporter({ recs: [uniq()] }); r.setMode("ask");
    const at = gh.seen.length, l: any = await r.list(); await r.tick({ outbox: true });
    check("C4: before the first confirmed send nothing is asked of GitHub (no GET /user): eligibility shows as not yet checked (null), no login shown", gh.seen.length === at && l.eligible === null && l.signin.login === undefined && l.signin.kind === "settings", JSON.stringify({ n: gh.seen.length - at, e: l.eligible, s: l.signin }));
  }
  { // L1: sends run one after the other; the day's count is taken before the request
    const recs = Array.from({ length: 8 }, () => uniq());
    const { r, sigs } = reporter({ recs }); r.setMode("ask");
    const hs = sigs.map((x) => us(r, x)), before = gh.issues.length;
    const res = await Promise.all(sigs.map((x, i) => r.send(x, hs[i])));
    const made = gh.issues.length - before;
    const t = reporter({ recs: [uniq()] }); t.r.setMode("ask"); const h = us(t.r, t.sigs[0]);
    const two = await Promise.all([t.r.send(t.sigs[0], h), t.r.send(t.sigs[0], h)]), twice = gh.issues.filter((i) => i.body.includes(t.sigs[0])).length;
    check("L1: sends run one after the other: 8 at once give at most 3 issues a day, and one signature sent twice at once makes one issue", made === 3 && res.filter((x) => x.ok).length === 3 && twice === 1 && two.filter((x) => x.ok).length === 1,
      JSON.stringify({ made, twice, states: res.map((x) => x.ok ? x.state : x.state ?? x.error), two }));
  }
  { // L2: only a refused issue creation marks the repository, for this sign-in, for a day
    let tok = TOKEN;
    const { r, sigs, clock } = reporter({ recs: [uniq(), uniq(), uniq(), uniq()], deps: { settingsToken: () => tok, secrets: () => [TOKEN, TOKEN2] } }); r.setMode("ask");
    const p0 = r.preview(sigs[0]); if (p0.ok) gh.issue(REPO, p0.preview.title, p0.preview.body); // someone else's issue
    gh.fail("POST", /\/issues\/\d+\/comments$/, 403, { message: "Issue is locked" });
    const c = await usAgain(r, sigs[0]), afterComment = r.preview(sigs[1]);
    gh.fail("POST", /\/repos\/[^/]+\/[^/]+\/issues$/, 403, { message: "Resource not accessible by personal access token" });
    const s1 = await r.send(sigs[1], us(r, sigs[1])), marked = r.preview(sigs[2]);
    tok = TOKEN2; gh.setLogin("other-login"); (r as any).login = null;
    const other = r.preview(sigs[2]);
    tok = TOKEN; gh.setLogin("test-owner"); (r as any).login = null; await (r as any).loginOf(r.signIn());
    const back = r.preview(sigs[2]); clock.t += D + 1000; const later = r.preview(sigs[2]);
    check("L2: a refused comment marks nothing; a refused issue creation marks the repository for this sign-in only (another sign-in takes the API path again), and the mark is tried again after a day",
      !c.ok && /comment/.test(c.error) && afterComment.ok && afterComment.preview.path === "api" && !s1.ok && s1.state === "signin" && marked.ok && marked.preview.path === "link"
        && other.ok && other.preview.path === "api" && back.ok && back.preview.path === "link" && later.ok && later.preview.path === "api",
      JSON.stringify({ c, a: afterComment.ok && afterComment.preview.path, s1, m: marked.ok && marked.preview.path, o: other.ok && other.preview.path, b: back.ok && back.preview.path, l: later.ok && later.preview.path }));
  }
  { // L3: the install that opened the issue sends the regression comment from a newer version
    const clock = { t: T0 }, a = reporter({ recs: [uniq()], clock, facts: { version: V_OLD } }); a.r.setMode("ask");
    const s1 = await a.r.send(a.sigs[0], us(a.r, a.sigs[0])), iss = gh.issues.find((i) => i.body.includes(a.sigs[0]))!;
    iss.state = "closed"; iss.labels = ["released"]; iss.comments.push({ body: "Released in v2026.12.10-ccccccc.", author_association: "OWNER", html_url: "x" });
    a.facts.version = V_NEW; const st0 = ((await a.r.list()) as any).rows[0].state;
    clock.t += D + 1000; const st1 = ((await a.r.list()) as any).rows[0].state, s2 = await usAgain(a.r, a.sigs[0]);
    const last = iss.comments[iss.comments.length - 1]?.body ?? "";
    check("L3: the install that opened the issue: the fault seen again on a newer version makes the row ready again after a day, and Send finds the issue closed and released → one regression comment",
      s1.ok && st0 === "sent" && st1 === "ready" && s2.ok && validateComment(last).ok && last.includes("seen again after the fix"), JSON.stringify({ s1, st0, st1, s2 }));
  }
  { // L4: 401 → the sign-in refused (no retries); a 403 on search → back off, no requests within the hour
    const { r, sigs, clock } = reporter({ recs: [uniq(), uniq()] }); r.setMode("ask");
    gh.fail("GET", /^\/search\/issues$/, 401, { message: "Bad credentials" });
    const s1 = await r.send(sigs[0], us(r, sigs[0])), row1 = ((await r.list()) as any).rows.find((x: any) => x.sig === sigs[0]), pv = r.preview(sigs[0]);
    const q1 = r.waiting(sigs[0]);
    const b = reporter({ recs: [uniq()], clock }); b.r.setMode("ask");
    gh.fail("GET", /^\/search\/issues$/, 403, { message: "Forbidden" });
    const s2 = await b.r.send(b.sigs[0], us(b.r, b.sigs[0])), at = gh.seen.length;
    clock.t += 15 * 60_000; await b.r.tick({ outbox: true }); const quiet = gh.seen.length === at;
    clock.t += H; await b.r.tick({ outbox: true }); const sent = gh.issues.some((i) => i.body.includes(b.sigs[0]));
    check("L4: a 401 makes the sign-in refused (row waiting for a GitHub sign-in, the link path offered, nothing queued); a 403 on search backs off 1 h (queued; the 15-minute round asks nothing), then sends",
      !s1.ok && s1.state === "signin" && row1.state === "signin" && pv.ok && pv.preview.path === "link" && !q1 && !s2.ok && s2.state === "queued" && quiet && sent, JSON.stringify({ s1, row1: row1.state, q1, s2, quiet, sent }));
  }
  { // L5: a manifest that cannot be had is not asked again for 6 h; a rate limit there backs off
    const un = makeInstall(join(base, "install-l5"), false); writeFileSync(join(un, MANIFEST_NAME), readFileSync(join(un, MANIFEST_NAME), "utf8").replace(COMMIT, "fedcba9876543210fedcba9876543210fedcba98"));
    const { r, sigs, clock } = reporter({ recs: [uniq()], deps: { apadDir: un } }); r.setMode("ask");
    const at = gh.seen.length; await r.send(sigs[0], us(r, sigs[0])); const first = reqs(at).filter((x) => x.path.includes("/releases/")).length;
    const at2 = gh.seen.length; await r.send(sigs[0], us(r, sigs[0])); const again = reqs(at2).filter((x) => x.path.includes("/releases/")).length;
    clock.t += 6 * H + 1000; const at3 = gh.seen.length; await r.send(sigs[0], us(r, sigs[0])); const after6 = reqs(at3).filter((x) => x.path.includes("/releases/")).length;
    const rl = reporter({ recs: [uniq()], deps: { apadDir: un, releaseManifest: async () => ({ ok: false as const, error: "limited", limited: true }) } }); rl.r.setMode("ask");
    await rl.r.send(rl.sigs[0], us(rl.r, rl.sigs[0])); const bo = ((await rl.r.list()) as any).pausedUntil;
    check("L5: a published manifest that cannot be had is asked once, then not again for 6 h (the row stays held); a rate-limit answer there backs off", first >= 1 && again === 0 && after6 >= 1 && !!bo, JSON.stringify({ first, again, after6, bo }));
  }
  { // L6: a private report the user chose, queued while offline, is sent by the outbox
    const sec = rec({ frames: [fr("originOk")], message: "failed", errorClass: "RangeError" });
    const { r, sigs } = reporter({ recs: [sec] }); r.setMode("ask");
    gh.fail("POST", /security-advisories\/reports$/, 500, { message: "down" });
    const s1 = await r.send(sigs[0], us(r, sigs[0])); await r.tick({ outbox: true });
    const adv = gh.advisories.some((x) => x.description.includes(sigs[0]));
    check("L6: a private security report the user chose and that was queued while GitHub was down is sent by the outbox", !s1.ok && s1.state === "queued" && adv, JSON.stringify({ s1, adv }));
  }
  { // L7: the link-path search takes the opened rows in turn
    const recs = Array.from({ length: 7 }, () => uniq());
    const { r, sigs, clock } = reporter({ recs, deps: { settingsToken: () => "", apadDir: makeInstall(join(base, "install-l7")) } }); r.setMode("ask");
    for (const x of sigs) await r.send(x, us(r, x));
    const searched = (from: number) => reqs(from).filter((x) => x.path === "/search/issues").map((x) => decodeURIComponent(x.search ?? "").match(/v1-[0-9a-f]{12}/)?.[0]);
    clock.t += 61_000; const a1 = gh.seen.length; await r.tick(); const first = searched(a1);
    clock.t += 61_000; const a2 = gh.seen.length; await r.tick(); const second = searched(a2);
    check("L7: the search for issues opened on GitHub takes 5 a round, in turn: every opened row is searched within two rounds", new Set(sigs).size === 7 && first.length === 5 && second.length === 5 && sigs.every((x) => first.includes(x) || second.includes(x)), JSON.stringify({ first: first.length, second: second.length, distinct: new Set(sigs).size }));
  }
  { // L8: an issue the receiving workflow closed as invalid-report is not this report
    const { r, sigs } = reporter({ recs: [uniq()] }); r.setMode("ask");
    const pv = r.preview(sigs[0]); if (pv.ok) gh.issue(REPO, "[report] forged", pv.preview.body, { state: "closed", labels: ["invalid-report"] });
    const s = await r.send(sigs[0], us(r, sigs[0]));
    check("L8: an issue carrying the marker but labelled invalid-report is ignored: the report is created, not suppressed", s.ok && s.state === "sent" && !((r as any).s.suppressed as string[]).includes(sigs[0]), JSON.stringify(s));
  }
  { // R1: a Send on the link path under a back-off: opens the form, queues nothing, asks GitHub nothing
    const { r, sigs } = reporter({ recs: [uniq()] }); r.setMode("ask"); await r.send(sigs[0], { user: true }); // (refused: no hash)
    (r as any).s.firstSendConfirmed = true; await (r as any).loginOf(r.signIn()); (r as any).s.backoffUntil = T0 + H;
    const at = gh.seen.length, s1 = await r.send(sigs[0], { ...us(r, sigs[0]), prefer: "link" }); await r.tick({ outbox: true });
    check("R1: under a back-off a Send that takes the link path opens GitHub's form at once, nothing is queued, nothing is asked of GitHub (the outbox never files it through the API)",
      s1.ok && !!s1.open && s1.open.startsWith(`https://github.com/${REPO}/issues/new?`) && !r.waiting(sigs[0]) && gh.seen.length === at, JSON.stringify({ s1, n: gh.seen.length - at }));
  }
  { // R2 + R3: a refused repository: never the link path without the user; the mark survives a restart, needs a known login
    const clock = { t: T0 }, a = reporter({ recs: [uniq()], clock, facts: { version: V_OLD } }); a.r.setMode("auto");
    const s0 = await a.r.send(a.sigs[0], us(a.r, a.sigs[0])); // sent from the older version
    await (a.r as any).loginOf(a.r.signIn());
    a.facts.version = V_NEW; clock.t += D + 1000;
    (a.r as any).s.cannotFile = [{ repo: REPO, who: "settings:test-owner", at: clock.t }]; (a.r as any).save();
    const st = ((await a.r.list()) as any).rows[0].state, at = gh.seen.length; await a.r.tick(); const asked = reqs(at).filter((x) => x.path !== "/user").length;
    // the user's own Send queued earlier (by the API path), retried by the outbox once the repository refuses: no link without the user
    const q = reporter({ recs: [uniq()], clock }); q.r.setMode("ask");
    gh.fail("GET", /^\/search\/issues$/, 500, { message: "down" }); const qs = await q.r.send(q.sigs[0], us(q.r, q.sigs[0]));
    await (q.r as any).loginOf(q.r.signIn()); (q.r as any).s.cannotFile = [{ repo: REPO, who: "settings:test-owner", at: clock.t }];
    const atq = gh.seen.length; const qr = await q.r.send(q.sigs[0], { user: true, outbox: true, hash: (us(q.r, q.sigs[0]) as any).hash });
    check("R2: a signature ready again while the repository refuses this sign-in shows waiting for a GitHub sign-in, and the automatic round neither opens a link nor asks GitHub; a queued Send retried by the outbox does not take the link path either",
      s0.ok && st === "signin" && Object.keys((a.r as any).s.opened).length === 0 && asked === 0
        && !qs.ok && qs.state === "queued" && !qr.ok && qr.state === "signin" && !(q.r as any).s.opened[q.sigs[0]] && gh.seen.length === atq, JSON.stringify({ s0, st, qs, qr, asked }));
    // a restart: the mark is read back and applies once the login is known again (the list asks it after the first confirmation)
    const again = new Reporter({ ...(a.r as any).d });
    const before = again.preview(a.sigs[0]); await again.list(); const after = again.preview(a.sigs[0]);
    // an unknown login (GitHub does not say who is signed in) never stores a mark
    const u = reporter({ recs: [uniq()], deps: { apadDir: makeInstall(join(base, "install-r3")) } }); u.r.setMode("ask");
    gh.fail("GET", /^\/user$/, 500, { message: "down" }, 5); gh.fail("POST", /\/repos\/[^/]+\/[^/]+\/issues$/, 403, { message: "Resource not accessible by personal access token" });
    const us1 = await u.r.send(u.sigs[0], us(u.r, u.sigs[0])), stored = ((u.r as any).s.cannotFile as any[]).length; gh.clearFails();
    check("R3: the cannot-file mark is matched only with a known login: after a restart it applies again once the login is asked (not before), and a refusal while the login is unknown stores no mark",
      before.ok && before.preview.path === "api" && after.ok && after.preview.path === "link" && !us1.ok && us1.state === "signin" && stored === 0, JSON.stringify({ b: before.ok && before.preview.path, a: after.ok && after.preview.path, us1, stored }));
  }
  { // R4: a queued Send whose text changed meanwhile is not sent; the row is ready again for the user to look
    const { r, sigs, clock } = reporter({ recs: [uniq()] }); r.setMode("ask");
    gh.fail("GET", /^\/search\/issues$/, 500, { message: "down" });
    const s1 = await r.send(sigs[0], us(r, sigs[0])), queued = r.waiting(sigs[0]);
    clock.t += 2 * D; const at = gh.seen.length; await r.tick({ outbox: true }); // a day bucket later: another text
    const st = ((await r.list()) as any).rows[0].state;
    check("R4: a Send queued while GitHub was down and whose text then changed is dropped by the outbox without posting; the row is ready again",
      !s1.ok && s1.state === "queued" && queued && posts(at).length === 0 && !r.waiting(sigs[0]) && st === "ready", JSON.stringify({ s1, queued, st }));
  }
  { // R5: an open issue known here: the preview is the comment that will be posted
    const a = reporter({ recs: [uniq()] }); a.r.setMode("ask"); await a.r.send(a.sigs[0], us(a.r, a.sigs[0])); // opens the issue
    const b = reporter({ recs: [uniq()] }); void b;
    const c = reporter({ recs: [rec({ ...a.j.entry(a.sigs[0]) as any, frames: (a.j.entry(a.sigs[0]) as any).frames })] }); c.r.setMode("ask");
    const sig = c.sigs[0], p1 = c.r.preview(sig), at = gh.seen.length, s1 = await c.r.send(sig, us(c.r, sig)), noPost = posts(at).length === 0;
    const p2 = c.r.preview(sig), at2 = gh.seen.length, s2 = await c.r.send(sig, p2.ok ? { user: true, hash: p2.preview.hash } : { user: true });
    const posted = gh.seen.slice(at2).find((x) => x.method === "POST")?.body ?? "";
    check("R5: an issue found only at send time: nothing is posted, 409 changed; the next preview is the comment on #n (its text, its hash), and exactly that text is posted",
      sig === a.sigs[0] && p1.ok && !p1.preview.comment && !s1.ok && s1.state === "changed" && noPost && p2.ok && !!p2.preview.comment && p2.preview.title.startsWith("Comment on #") && s2.ok && s2.state === "commented" && JSON.parse(posted || "{}").body === (p2.ok ? p2.preview.body : "?"),
      JSON.stringify({ s1, s2, p2: p2.ok && p2.preview.title }));
  }
  { // S1: the link path with an open issue known here
    const { r, sigs } = reporter({ recs: [uniq()] }); r.setMode("ask");
    const p0 = r.preview(sigs[0]); const iss = p0.ok ? gh.issue(REPO, p0.preview.title, p0.preview.body) : null; // someone else's issue
    await r.send(sigs[0], us(r, sigs[0])); // found at send time: 409 changed, now known here
    const pa = r.preview(sigs[0]), pl = r.preview(sigs[0], "link"), at = gh.seen.length;
    const s1 = await r.send(sigs[0], { user: true, prefer: "link", ...(pl.ok ? { hash: pl.preview.hash } : {}) }), row = ((await r.list()) as any).rows[0];
    check("S1: with an open issue known here the link path sends nothing: its preview prefills no text (its hash is that of the empty text), Send answers the issue's address once an unauthenticated search confirms it open, nothing is posted or recorded as sent; the API path's preview is the comment",
      !!iss && pa.ok && !!pa.preview.comment && pl.ok && pl.preview.path === "link" && pl.preview.existing?.n === iss.number && pl.preview.hash === textHash("", "") && pl.preview.body === "" && pl.preview.linkUrl === iss.html_url
        && s1.ok && s1.open === iss.html_url && reqs(at).every((x) => x.method === "GET" && x.path === "/search/issues" && x.auth === null) && posts(at).length === 0 && !((r as any).s.done[sigs[0]]) && row.state === "ready", JSON.stringify({ pl: pl.ok && pl.preview, s1, row: row.state }));
  }
  { // S2: the search contradicts the issue known here: the cache is corrected first, the page shows the new text
    const { r, sigs } = reporter({ recs: [uniq()] }); r.setMode("ask");
    const p0 = r.preview(sigs[0]); const iss = p0.ok ? gh.issue(REPO, p0.preview.title, p0.preview.body) : null;
    await r.send(sigs[0], us(r, sigs[0])); // known now: the preview is the comment
    if (iss) gh.issues.splice(gh.issues.indexOf(iss), 1); // the issue is gone (deleted, transferred)
    const pc = r.preview(sigs[0]), s1 = await r.send(sigs[0], us(r, sigs[0])), pr = r.preview(sigs[0]), s2 = await r.send(sigs[0], us(r, sigs[0]));
    check("S2: an issue known here that the search no longer finds: the Send answers changed and the cache is corrected, so the next preview is the report and its Send creates the issue",
      pc.ok && !!pc.preview.comment && !s1.ok && s1.state === "changed" && pr.ok && !pr.preview.comment && s2.ok && s2.state === "sent", JSON.stringify({ s1, pr: pr.ok && pr.preview.title, s2 }));
  }
  { // S3: an unknown login during a back-off: not checked yet, a Send is held
    const { r, sigs } = reporter({ recs: [uniq()] }); r.setMode("ask");
    (r as any).s.firstSendConfirmed = true; (r as any).s.backoffUntil = T0 + H;
    const at = gh.seen.length, l: any = await r.list(), s1 = await r.send(sigs[0], { ...us(r, sigs[0]), prefer: "link" });
    check("S3: during a back-off with no login known yet, a development copy is not checked yet (eligible null, the reason given), and a Send is held, not refused; nothing is asked of GitHub",
      l.eligible === null && l.unchecked?.reason === "backoff" && !s1.ok && s1.state === "held" && !/owns|sign-in that/.test(s1.error) && gh.seen.length === at, JSON.stringify({ e: l.eligible, u: l.unchecked, s1 }));
  }
  { // T1: the link path never trusts a cached issue for ever
    const { r, sigs, clock } = reporter({ recs: [uniq(), uniq()] }); r.setMode("ask");
    const mk = (i: number) => { const p0 = r.preview(sigs[i]); return p0.ok ? gh.issue(REPO, p0.preview.title, p0.preview.body) : null; };
    const i0 = mk(0)!, i1 = mk(1)!;
    await r.send(sigs[0], us(r, sigs[0])); await r.send(sigs[1], us(r, sigs[1])); // both known here as open now
    i0.state = "closed"; gh.issues.splice(gh.issues.indexOf(i1), 1); // one closed, one deleted on GitHub
    const pl0 = r.preview(sigs[0], "link"), s0 = await r.send(sigs[0], { user: true, prefer: "link", ...(pl0.ok ? { hash: pl0.preview.hash } : {}) }), pf0 = r.preview(sigs[0], "link");
    const pl1 = r.preview(sigs[1], "link"), s1 = await r.send(sigs[1], { user: true, prefer: "link", ...(pl1.ok ? { hash: pl1.preview.hash } : {}) }), known1 = !!(r as any).s.issues[sigs[1]], pf1 = r.preview(sigs[1], "link");
    const s1b = await r.send(sigs[1], pf1.ok ? { user: true, prefer: "link", hash: pf1.preview.hash } : { user: true, prefer: "link" });
    check("T1: an issue known here as open that GitHub has closed or deleted: the link Send searches and corrects what is known; closed → nothing is opened, the row says fix on its way (its preview shows nothing); deleted → changed, the next preview is the full report for the form, and its Send opens the form",
      pl0.ok && !!pl0.preview.existing && s0.ok && s0.state === "fix-coming" && !s0.open && pf0.ok && pf0.preview.show === "none" && ((r as any).s.issues[sigs[0]]?.state === "closed")
        && !s1.ok && s1.state === "changed" && !known1 && pf1.ok && pf1.preview.show === "report" && s1b.ok && s1b.state === "opened" && !!s1b.open?.includes("/issues/new?"), JSON.stringify({ s0, s1, s1b, known1 }));
    // during a back-off: the issue as last seen, nothing asked; an entry not confirmed for a day is not shown as existing
    const b = reporter({ recs: [uniq()], clock }); b.r.setMode("ask");
    const pb = b.r.preview(b.sigs[0]); const ib = pb.ok ? gh.issue(REPO, pb.preview.title, pb.preview.body) : null;
    await b.r.send(b.sigs[0], us(b.r, b.sigs[0])); // the search found the issue: known here now (answered changed)
    (b.r as any).s.firstSendConfirmed = true; await (b.r as any).loginOf(b.r.signIn()); (b.r as any).s.backoffUntil = clock.t + H;
    const plb = b.r.preview(b.sigs[0], "link"), at = gh.seen.length, sb = await b.r.send(b.sigs[0], { user: true, prefer: "link", ...(plb.ok ? { hash: plb.preview.hash } : {}) }), quiet = gh.seen.length === at;
    clock.t += D + 1000; (b.r as any).s.backoffUntil = 0; const old = b.r.preview(b.sigs[0], "link");
    check("T1: during a back-off the link Send answers the issue as last seen here (it says so) and asks nothing; an issue not confirmed for a day is not shown as existing in the preview",
      !!ib && sb.ok && sb.open === ib.html_url && /last seen/.test(sb.text) && quiet && old.ok && !old.preview.existing && !!old.preview.hash, JSON.stringify({ sb, quiet, old: old.ok && old.preview.existing }));
  }
  { // a closed issue known here is looked at again after a day (never stuck as "fix on its way")
    const { r, sigs, clock } = reporter({ recs: [uniq()] }); r.setMode("ask");
    const p0 = r.preview(sigs[0]); if (p0.ok) gh.issue(REPO, p0.preview.title, p0.preview.body, { state: "closed" });
    const s0 = await r.send(sigs[0], us(r, sigs[0])), st0 = ((await r.list()) as any).rows[0].state; const no = r.ask(sigs[0]), stands = r.standing(sigs[0]), can = ((await r.list()) as any).rows[0].canSend;
    clock.t += D + 1000; const st1 = ((await r.list()) as any).rows[0].state;
    check("the cache: a closed issue known here shows fix on its way, can neither be sent nor asked for, which says why, and is looked at again after a day (the row is ready again)", !no.ok && no.state === "fix-coming" && /reported and fixed already/.test(no.error) && stands?.state === "fix-coming" && can === false && s0.ok && s0.state === "fix-coming" && st0 === "fix-coming" && st1 === "ready", JSON.stringify({ s0, st0, st1 }));
  }
  { // T2: why eligibility is not checked yet
    const d = reporter({ recs: [uniq()] }); const off: any = await d.r.list(); d.r.setMode("ask"); const unc: any = await d.r.list();
    const inst = reporter({ recs: [uniq()], deps: { apadDir: makeInstall(join(base, "install-t2")) } }); inst.r.setMode("ask"); const man: any = await inst.r.list();
    check("T2: not checked yet says why: off, unconfirmed (checked at the first Send), manifest (the release's program files checked at the first Send)",
      off.eligible === null && off.unchecked?.reason === "off" && unc.unchecked?.reason === "unconfirmed" && !!unc.unchecked?.text && man.eligible === null && man.unchecked?.reason === "manifest", JSON.stringify({ off: off.unchecked, unc: unc.unchecked, man: man.unchecked }));
  }
  { // (a)–(c) as the table decides them, on the real sender
    // (a) the first ever Send on the link path finds an open issue: it opens it, and it was the confirmation
    const a = reporter({ recs: [uniq()], deps: { settingsToken: () => "", apadDir: makeInstall(join(base, "install-abc")) } }); a.r.setMode("ask");
    const pa = a.r.preview(a.sigs[0], "link"); if (pa.ok) gh.issue(REPO, pa.preview.title, pa.preview.body);
    const s1 = await a.r.send(a.sigs[0], { user: true, prefer: "link", ...(pa.ok ? { hash: pa.preview.hash } : {}) }), conf = a.r.firstSendConfirmed;
    const pb = a.r.preview(a.sigs[0], "link"), s2 = await a.r.send(a.sigs[0], { user: true, prefer: "link", ...(pb.ok ? { hash: pb.preview.hash } : {}) });
    check("(a) the first Send on the link path that finds an open issue opens it and counts as the confirmation; the next Send with its preview opens it again (never changed)",
      s1.ok && !!s1.open && !s1.open.includes("/issues/new") && conf && pb.ok && pb.preview.show === "existing" && s2.ok && s2.open === s1.open, JSON.stringify({ s1, conf, s2 }));
    // (c) automatic mode: a closed issue known for more than a day while the sign-in is refused: the round asks nothing
    const c = reporter({ recs: [uniq()] }); c.r.setMode("auto"); (c.r as any).s.firstSendConfirmed = true;
    await (c.r as any).loginOf(c.r.signIn());
    (c.r as any).s.issues[c.sigs[0]] = { repo: REPO, n: 999, url: "https://github.com/x/y/issues/999", state: "closed", labels: [], at: c.clock.t - 2 * D };
    (c.r as any).s.cannotFile = [{ repo: REPO, who: "settings:test-owner", at: c.clock.t }];
    const st = ((await c.r.list()) as any).rows[0].state, at = gh.seen.length; await c.r.tick();
    check("(c) a day-old closed issue with a refused sign-in: the row says waiting for a GitHub sign-in and the automatic round asks GitHub nothing", st === "signin" && reqs(at).filter((x) => x.path !== "/user").length === 0, JSON.stringify({ st }));
  }
  { // U1, U2, U4, U6 on the real sender
    // U1: a Send on a row that cannot go (dismissed: the preview shows nothing) is refused and does not confirm
    const u1 = reporter({ recs: [uniq()] }); u1.r.setMode("auto"); await u1.r.dismiss(u1.sigs[0], "one");
    const p1 = u1.r.preview(u1.sigs[0]), r1 = await u1.r.send(u1.sigs[0], { user: true, ...(p1.ok ? { hash: p1.preview.hash } : {}) });
    check("U1: a Send on a dismissed row (nothing shown) is refused and never counts as the first confirmation", !r1.ok && !u1.r.firstSendConfirmed, JSON.stringify({ r1, c: u1.r.firstSendConfirmed }));
    // U2: the user's queued Send survives a storm pause in the outbox
    const u2 = reporter({ recs: [uniq()] }); u2.r.setMode("ask");
    gh.fail("GET", /^\/search\/issues$/, 500, { message: "down" }); const q = await u2.r.send(u2.sigs[0], us(u2.r, u2.sigs[0]));
    const storm = Array.from({ length: 11 }, () => uniq()); for (const x of storm) u2.j.add(x, "run-z", u2.clock.t);
    await u2.r.tick({ outbox: true }); const kept = u2.r.waiting(u2.sigs[0]);
    check("U2: a user's Send queued in the outbox stays there while the storm pause refuses it", !q.ok && q.state === "queued" && kept, JSON.stringify({ q, kept }));
    // U4: Send is not offered for a row already sent
    const u4 = reporter({ recs: [uniq()] }); u4.r.setMode("ask"); const s4 = await u4.r.send(u4.sigs[0], us(u4.r, u4.sigs[0])), row4 = ((await u4.r.list()) as any).rows[0];
    check("U4: a row already sent offers no Send", s4.ok && row4.state === "sent" && row4.canSend === false, JSON.stringify({ s4, row4: [row4.state, row4.canSend] }));
    // U6: automatic mode without a sign-in: the round does no work (no manifest fetch, no search)
    const u6 = reporter({ recs: [uniq()], deps: { settingsToken: () => "", apadDir: makeInstall(join(base, "install-u6")) } }); u6.r.setMode("auto"); (u6.r as any).s.firstSendConfirmed = true;
    const at = gh.seen.length; await u6.r.tick({ outbox: true });
    check("U6: automatic mode without a usable sign-in: the round asks GitHub nothing (it never takes the link path, so it does no work first)", gh.seen.length === at, String(gh.seen.length - at));
  }
  { // a development copy's eligibility verdict is kept for its sign-in (not offered again on every click)
    let tok = TOKEN;
    const { r, sigs } = reporter({ recs: [uniq()], deps: { settingsToken: () => tok, secrets: () => [TOKEN, TOKEN2] } }); gh.setLogin("someone-else"); r.setMode("ask");
    const s1 = await r.send(sigs[0], us(r, sigs[0])), at = gh.seen.length, l1: any = await r.list();
    const s2 = await r.send(sigs[0], us(r, sigs[0])), quiet = gh.seen.length === at;
    tok = TOKEN2; const l2: any = await r.list(); // another sign-in: its login not known yet, so checked again at the next click
    gh.setLogin("test-owner");
    check("a development copy refused as not the owner: the verdict is kept for that sign-in (no Send offered, the reason shown, a second click refused without asking GitHub); another sign-in is checked again (Send offered)",
      !s1.ok && /owns APAD's repository/.test(s1.error) && l1.rows[0].canSend === false && l1.eligible === false && l1.notEligible?.reason === "dev-not-owner" && !s2.ok && quiet && !r.firstSendConfirmed
        && l2.rows[0].canSend === true && l2.eligible === null, JSON.stringify({ s1, c1: l1.rows[0].canSend, e1: l1.notEligible, s2, quiet, c2: l2.rows[0].canSend, e2: l2.eligible }));
  }
  { // a development copy whose login lookup could not reach GitHub: a hold, not a verdict; the next Send asks again
    const { r, sigs } = reporter({ recs: [uniq()] }); r.setMode("ask");
    const keep = process.env.APAD_TEST_GITHUB_API; process.env.APAD_TEST_GITHUB_API = "http://127.0.0.1:9"; // nothing listens there
    const s1 = await r.send(sigs[0], us(r, sigs[0])), l1: any = await r.list(), kept = (r as any).s.verdict;
    process.env.APAD_TEST_GITHUB_API = keep;
    const at = gh.seen.length, s2 = await r.send(sigs[0], us(r, sigs[0])), asked = reqs(at).some((x) => x.path === "/user");
    check("a development copy whose GitHub could not be reached at Send: held with 'could not be checked' (not 'no sign-in'), nothing remembered; with GitHub back the next Send asks again and sends",
      !s1.ok && /could not be checked: GitHub was not reachable/.test(s1.error) && !/owns APAD/.test(s1.error) && l1.notEligible?.reason !== "dev-no-signin" && kept === undefined && asked && s2.ok,
      JSON.stringify({ s1, e1: l1.notEligible, u1: l1.unchecked, kept, s2, asked }));
    const c = reporter({ recs: [uniq()] }); c.r.setMode("ask"); (c.r as any).s.firstSendConfirmed = true; // after the first confirmation
    process.env.APAD_TEST_GITHUB_API = "http://127.0.0.1:9";
    const c1 = await c.r.send(c.sigs[0], us(c.r, c.sigs[0])), cl: any = await c.r.list();
    process.env.APAD_TEST_GITHUB_API = keep;
    const at2 = gh.seen.length, c2 = await c.r.send(c.sigs[0], us(c.r, c.sigs[0])), asked2 = reqs(at2).some((x) => x.path === "/user");
    check("the same once confirmed: held, the page reads 'could not be checked' (unchecked: unreachable, not no-sign-in); with GitHub back the next Send asks again and sends",
      !c1.ok && c1.state === "held" && /GitHub was not reachable/.test(c1.error) && cl.unchecked?.reason === "unreachable" && cl.eligible === null && asked2 && c2.ok,
      JSON.stringify({ c1, u: cl.unchecked, e: cl.eligible, c2, asked2 }));
  }
  { // the body's firstSeen carries the days since the fault was first seen here (bucketed), not always 0
    const rc = uniq(), { r, j, sigs, clock } = reporter({ recs: [rc] }); r.setMode("ask");
    const b0 = r.preview(sigs[0]); clock.t += 10 * D; for (const run of ["run-c", "run-d", "run-d"]) j.add(rc, run, clock.t - H); // it repeats ten days later
    const b1 = r.preview(sigs[0]);
    const line = (p: any) => p.ok ? (p.preview.body.split("\n").find((l: string) => /firstSeen/.test(l)) ?? "") : "";
    check("the report's firstSeen line is the days since first seen, bucketed: 0 on its first day, 8-30 ten days later", /\b0\b/.test(line(b0)) && /8-30/.test(line(b1)), JSON.stringify([line(b0), line(b1)]));
  }
  { // "Never send this kind" applies to rows not sent yet: a row of that kind already sent keeps its state
    const { r, sigs } = reporter({ recs: [uniq(), uniq()] }); r.setMode("ask");
    const s0 = await r.send(sigs[0], us(r, sigs[0])); const dk = await r.dismiss(sigs[1], "kind");
    const l: any = await r.list(), row = (x: string) => l.rows.find((y: any) => y.sig === x);
    check("never this kind: a row of the kind already sent still reads sent (no dismissedBy); the row not sent yet is dismissed; the answer gives the state the list shows",
      s0.ok && row(sigs[0]).state === "sent" && row(sigs[0]).dismissedBy === undefined && row(sigs[1]).state === "dismissed" && row(sigs[1]).dismissedBy === "kind" && dk.ok && dk.state === "dismissed",
      JSON.stringify({ s0, dk, a: [row(sigs[0])?.state, row(sigs[0])?.dismissedBy], b: [row(sigs[1])?.state, row(sigs[1])?.dismissedBy] }));
    // Dismiss on a row that is not shown as dismissed (sent) answers that row's state, not a fixed "dismissed"
    const ds = await r.dismiss(sigs[0], "one"), l3: any = await r.list(), st3 = l3.rows.find((y: any) => y.sig === sigs[0])?.state;
    check("dismiss answers the state the table gives the row (a sent row is not answered as dismissed)", ds.ok && ds.state === st3 && st3 !== "dismissed", JSON.stringify({ ds, st3 }));
  }
  { // a rate-limit answer to a checkout's login lookup is a hold with a back-off, not a verdict; an outbox entry stays
    const { r, sigs, clock } = reporter({ recs: [uniq()] }); r.setMode("ask"); (r as any).s.firstSendConfirmed = true;
    gh.fail("GET", /^\/user$/, 403, { message: "API rate limit exceeded for user" });
    const s1 = await r.send(sigs[0], us(r, sigs[0])), back = (r as any).s.backoffUntil > clock.t, cached = (r as any).login, kept = (r as any).s.verdict;
    (r as any).queue(sigs[0], "user"); await r.tick({ outbox: true }); const stays = r.waiting(sigs[0]);
    clock.t += 2 * H; const at = gh.seen.length, s2 = await r.send(sigs[0], us(r, sigs[0])), asked = reqs(at).some((x) => x.path === "/user");
    check("a rate-limit 403 at a checkout's login lookup: held (not 'owns APAD'), a back-off, no login or verdict kept, the outbox entry stays; after the back-off the next Send asks again and sends",
      !s1.ok && s1.state === "held" && !/owns APAD/.test(s1.error) && back && !cached && kept === undefined && stays && asked && s2.ok, JSON.stringify({ s1, back, cached, kept, stays, s2, asked }));
  }
  { // a list whose login lookup is answered with a rate limit: the back-off it starts is in that very answer (header and rows)
    const { r, clock } = reporter({ recs: [uniq()], deps: { apadDir: makeInstall(join(base, "install-l1")) } }); r.setMode("ask"); (r as any).s.firstSendConfirmed = true;
    gh.fail("GET", /^\/user$/, 403, { message: "API rate limit exceeded for user" });
    const l: any = await r.list(), bo = (r as any).s.backoffUntil;
    check("L1: a list whose login lookup meets a rate limit carries pausedUntil = the back-off it started, and its rows were judged with that back-off (same snapshot)",
      bo > clock.t && l.pausedUntil === bo && l.rows.length === 1, JSON.stringify({ bo, p: l.pausedUntil, rows: l.rows.map((x: any) => x.state) }));
  }
  { // a sign-in GitHub refused (401) as a whole: GET /api/reports says so; one repository's cannot-file mark does not
    const { r, sigs } = reporter({ recs: [uniq()] }); r.setMode("ask"); (r as any).s.firstSendConfirmed = true;
    const l0: any = await r.list();
    (r as any).refused401.add(createHash("sha256").update(TOKEN).digest("hex"));
    const l1: any = await r.list();
    check("L2: signin.refused only while the sign-in as a whole is refused (401); absent before", l0.signin.refused === undefined && l1.signin.refused === true && sigs.length === 1, JSON.stringify({ s0: l0.signin, s1: l1.signin }));
  }
  { // Undo of "Not this one" / "Never this kind"
    const recs = [uniq(), uniq({ kind: "update", frames: [], message: "cannot swap", errorClass: "Unknown" })];
    const { r, sigs } = reporter({ recs }); r.setMode("ask");
    await r.dismiss(sigs[0], "one"); await r.dismiss(sigs[1], "kind");
    const l1: any = await r.list(), by = (l: any, x: string) => l.rows.find((y: any) => y.sig === x);
    const at = gh.seen.length, u1 = await r.dismiss(sigs[0], "one", true), u2 = await r.dismiss(sigs[1], "kind", true), quiet = gh.seen.length === at;
    const l2: any = await r.list();
    // a suppression decided by the developer is not the user's to undo
    const p0 = r.preview(sigs[0]); if (p0.ok) gh.issue(REPO, p0.preview.title, p0.preview.body, { state: "closed", labels: ["not-apad"] });
    await r.send(sigs[0], us(r, sigs[0])); const u3 = await r.dismiss(sigs[0], "one", true);
    check("Undo: the row says which choice dismissed it (dismissedBy one or kind); undoing it returns the row to what its facts say (ready, Send offered) and sends nothing; a suppression decided by APAD's developer cannot be undone (409, state suppressed)",
      by(l1, sigs[0]).state === "dismissed" && by(l1, sigs[0]).dismissedBy === "one" && by(l1, sigs[1]).dismissedBy === "kind" && u1.ok && u1.state === "ready" && u2.ok && u2.state === "ready" && quiet
        && by(l2, sigs[0]).state === "ready" && by(l2, sigs[0]).canSend === true && by(l2, sigs[0]).dismissedBy === undefined && by(l2, sigs[1]).state === "ready"
        && !u3.ok && u3.status === 409 && (u3 as any).state === "suppressed", JSON.stringify({ l1: [by(l1, sigs[0])?.dismissedBy, by(l1, sigs[1])?.dismissedBy], u1, u2, quiet, u3 }));
  }
  { // R6: the file read is the file looked at
    const d = join(base, "r6"); mkdirSync(d, { recursive: true });
    const f = join(d, "1-1.json"), other = join(d, "other"); writeFileSync(f, "{}"); writeFileSync(other, '{"v":1,"swapped":true}');
    const before = lstatSync(f); renameSync(other, f); // swapped after the look
    const r = readSmallFile(f, 8192, before), same = readSmallFile(f, 8192, lstatSync(f));
    check("R6: a record file swapped between the look (lstat) and the read is not read; the same file is", "not" in r && r.not === "changed" && "text" in same, JSON.stringify({ r, same: "text" in same }));
  }
  { // F1: the fault folder is read safely
    const usage = join(base, "usage-f1"), dir = join(usage, "s1.faults"), elsewhere = join(base, "elsewhere"); mkdirSync(dir, { recursive: true }); mkdirSync(elsewhere, { recursive: true });
    const good = JSON.stringify({ v: 1, source: "hook", kind: "hook", errorClass: "TypeError", errno: "", message: "x", frames: [], where: "", time: Date.now() });
    writeFileSync(join(dir, "1-1.json"), good); writeFileSync(join(dir, "1-2.json"), "x".repeat(9000));
    let fifo = "skipped (Windows)", dev = "skipped (Windows)";
    if (!WIN) {
      Bun.spawnSync(["mkfifo", join(dir, "1-3.json")]); fifo = existsSync(join(dir, "1-3.json")) ? "made" : "not made";
      // a device that ends at once (/dev/null): a collector without the fix reads it harmlessly and deletes the link,
      // which the check sees; never an endless device such as /dev/zero (an unbounded read would eat the memory)
      symlinkSync("/dev/null", join(dir, "1-4.json")); dev = "made";
    }
    // a fault folder replaced by a link to another folder: nothing read or deleted there
    writeFileSync(join(elsewhere, "2-1.json"), good);
    const linked = join(usage, "s2.faults"); try { symlinkSync(elsewhere, linked, "junction"); } catch {}
    // the collector runs in a child with a time limit, so a collector that waits on the FIFO fails this check by the
    // limit instead of hanging the suite
    const child = join(base, "f1-child.ts");
    writeFileSync(child, `import { collectFaultDir } from ${JSON.stringify(join(APAD_DIR, "server", "faults.ts"))};
let kept = 0, bad = 0, kept2 = 0;
collectFaultDir(${JSON.stringify(dir)}, () => kept++, () => bad++);
collectFaultDir(${JSON.stringify(linked)}, () => kept2++, () => {});
console.log(JSON.stringify({ kept, bad, kept2 }));
`);
    const cr = Bun.spawnSync([process.execPath, child], { stdout: "pipe", stderr: "pipe", timeout: CAP_MS, env: { ...process.env, APAD_TEST: "1" } });
    let out: any = {}; try { out = JSON.parse(cr.stdout.toString().trim().split("\n").pop() ?? "{}"); } catch {}
    const kept = out.kept ?? -1, bad = out.bad ?? -1, kept2 = out.kept2 ?? -1, left = readdirSync(dir).sort();
    check(`F1: the collector reads a regular record, drops an oversized one, never waits on a FIFO (${fifo}) nor reads a link to a device (${dev}) and leaves them where they are; a fault folder that is a link is not read, nothing in its target deleted`,
      kept === 1 && !left.includes("1-1.json") && !left.includes("1-2.json") && (WIN || (left.includes("1-3.json") && left.includes("1-4.json") && bad === 3)) && kept2 === 0 && existsSync(join(elsewhere, "2-1.json")),
      JSON.stringify({ kept, bad, left, kept2 }));
  }
  { // S8: the collector reads the playbook's record contract exactly (bin/report-defect, a bin/ tool's crash handler)
    const dir = join(base, "fd"); mkdirSync(dir, { recursive: true });
    const now = Date.now(), w = (name: string, o: unknown) => writeFileSync(join(dir, name), typeof o === "string" ? o : JSON.stringify(o));
    w(`${now}-11.json`, { v: 1, source: "agent", kind: "agent-report", component: "playbook", defect: "wrong-rule", where: "TE4", errorClass: "", errno: "", message: "", frames: [], time: now });
    const ag = (component: string, defect: string, where: string) => ({ v: 1, source: "agent", kind: "agent-report", component, defect, where, errorClass: "", errno: "", message: "", frames: [], time: now });
    w(`${now}-12.json`, ag("host", "host-bug", "server/main.ts"));
    w(`${now}-20.json`, ag("apad", "tool-bug", "server/sessions.ts")); // apad: a file of APAD's own program
    w(`${now}-21.json`, ag("playbook", "contradiction", "patterns/testing-and-evidence.md")); // playbook: a file of the playbook folder
    w(`${now}-22.json`, ag("apad", "tool-bug", "bin/lock")); // apad naming a playbook file: dropped
    w(`${now}-23.json`, ag("host", "host-bug", "CO12")); // host naming a rule: dropped
    w(`${now}-24.json`, ag("playbook", "wrong-rule", "server/main.ts")); // playbook naming an APAD file: dropped
    w(`${now}-25.json`, ag("apad", "tool-bug", "/home/someone/Projects/secret-client/x.ts")); // a path of the user's: dropped
    w(`${now}-26.json`, { v: 1, source: "playbook", kind: "tool-crash", errorClass: "ValueError", errno: "", message: "", frames: ["bin/lock:main"], where: "bin/lock", time: now }); // the contract's empty message
    w(`${now}-13.json`, { v: 1, source: "playbook", kind: "tool-crash", errorClass: "KeyError", errno: "", message: "KeyError: '/home/someone/Projects/secret-client/x' not found", frames: ["bin/lock:main", "bin/lock:<module>"], where: "bin/lock", time: now });
    w(`.${now}-14.json.tmp`, { v: 1, source: "playbook", kind: "tool-crash", errorClass: "", errno: "", message: "", frames: [], where: "", time: now }); // still being written: never read
    w(`${now}-15.json`, { v: 1, source: "playbook", kind: "tool-crash", errorClass: "KeyError", errno: "", message: "x", frames: "bin/lock:main", where: "bin/lock", time: now }); // frames not a list
    w(`${now}-16.json`, { v: 1, source: "agent", kind: "agent-report", component: "apad", defect: "made-up", where: "TE4", errorClass: "", errno: "", message: "", frames: [], time: now }); // unknown defect
    w(`${now}-17.json`, "{" + "x".repeat(9000)); // over 8 KB
    w(`notes.txt`, "left alone");
    const j = new FaultJournal(join(base, "fdj"), PL, V); let bad = 0; const kept: FaultRecord[] = [];
    const { collectFaultDir } = await import("../server/faults");
    const n = collectFaultDir(dir, (r) => { kept.push(r); j.add(r, "ses-1"); }, () => bad++), refusedWhere = j.bad;
    j.flush(); // saved now: a save left for the exit would make base/fdj again after the test removed base
    const left = readdirSync(dir).sort(), rows = j.rows();
    const tool = rows.find((r) => r.kind === "tool-crash"), host = rows.find((r) => r.defect === "host-bug");
    const leaked = JSON.stringify(rows).match(/someone|secret|Projects|client/gi);
    check("S8 collector, the playbook's record contract: an agent report (rule id) and a tool crash (bin/ frames, hostile or empty message) are kept; an agent's where is kept only as a file of APAD's own program for apad and host, a rule id or a playbook file for playbook (4 others refused and counted); a dot-file being written is not read; a wrong shape, an unknown defect and an oversized file are dropped and counted; other names are left alone; the tool crash is the playbook's, frames bin/lock:main, and its message keeps no path or name; component host is Claude Code's (never reportable)",
      n === 10 && bad === 3 && refusedWhere === 4 && rows.length === 6 && rows.some((r) => r.kind === "tool-crash" && r.errorClass === "ValueError" && r.message === "") && rows.some((r) => r.where === "server/sessions.ts" && r.component === "apad") && rows.some((r) => r.where === "patterns/testing-and-evidence.md" && r.component === "playbook") && host?.where === "server/main.ts" && left.join(",") === `.${now}-14.json.tmp,notes.txt` && tool?.who === "playbook" && tool?.topFrame.startsWith("bin/lock:") && !leaked && host?.who === "claude-code" && rows.some((r) => r.where === "TE4" && r.component === "playbook"),
      JSON.stringify({ n, bad, left, rows: rows.map((r) => [r.kind, r.topFrame, r.who, r.message, r.where]) }));
  }
  { // S10: the page's own errors
    const o = "http://127.0.0.1:4321";
    const own = fromClient({ name: "TypeError", message: "x is undefined", stack: `TypeError: x is undefined\n    at showLogin (${o}/app.js:10:5)\n    at ${o}/vendor/xterm/xterm.js:1:2\n    at chrome-extension://abc/inject.js:3:4` }, o, APAD_DIR);
    const ff = fromClient({ message: "boom", stack: `showLogin@${o}/app.js:10:5\n` }, o, APAD_DIR);
    const ext = fromClient({ message: "boom", stack: "x@chrome-extension://abc/inject.js:1:1\n    at f (https://elsewhere.example/a.js:1:1)" }, o, APAD_DIR);
    const j = new FaultJournal(join(base, "client"), PL, V), sig = own ? j.add(own, "run") : "", row = j.rows().find((x) => x.sig === sig);
    check("page errors: frames on the portal's own origin are kept as APAD's web files (Chrome and Firefox stack forms), other origins left out; a stack with none of them gives no record; listed as kind client, APAD's",
      !!own && own.frames.length === 2 && !!ff && ext === null && row?.topFrame === "web/app.js:showLogin" && row?.who === "apad", JSON.stringify({ own: own?.frames, ff: ff?.frames, ext, row }));
  }
  await serverPart();
} catch (e) { check("the test ran to its end", false, String((e as Error)?.stack ?? e)); }
finally { for (const p of procs) try { p.kill("SIGKILL"); } catch {} gh.stop(); try { rmSync(base, { recursive: true, force: true }); } catch {} }
// once more at exit: server/faults.ts saves every journal still unsaved in its own exit handler (registered at
// import, so it runs first), and such a save makes its folder below base again
process.on("exit", () => { try { rmSync(base, { recursive: true, force: true }); } catch {} });

// ---- a real server: the page's API, the session's fault folder (S8), POST /api/faults (S10) ----
async function serverPart() {
  const S = join(base, "srv"), home = join(S, "home"), st = join(S, "state"), root = join(S, "projects"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts"), proj = join(root, "p1");
  for (const d of [home, st, proj]) mkdirSync(d, { recursive: true });
  const repo = originRepo(APAD_DIR, APAD_DIR);
  if (!repo) { check("server: this checkout's origin names its GitHub repository (needed to test a development checkout's sending)", false, "no GitHub origin"); return; }
  // the stand-in Claude Code: runs the Stop hook it was given (as Claude Code runs a hook), and writes a playbook
  // tool's crash record and a record of a source a session may not write into its PLAYBOOK_FAULT_DIR
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2);
if (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }
if (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings"); process.exit(0); }
const fs = require("node:fs"), path = require("node:path"), dir = process.env.PLAYBOOK_FAULT_DIR ?? "";
const rec = (o) => ({ v: 1, errorClass: "KeyError", errno: "", message: "boom", frames: [], where: "", time: Date.now(), ...o });
if (dir) { fs.writeFileSync(path.join(dir, "1-1.json"), JSON.stringify(rec({ source: "playbook", kind: "tool-crash" }))); fs.writeFileSync(path.join(dir, "1-2.json"), JSON.stringify(rec({ source: "server", kind: "crash" }))); }
const s = JSON.parse(a[a.indexOf("--settings") + 1] ?? "{}"), cmd = s.hooks?.Stop?.[0]?.hooks?.[0]?.command;
if (cmd) Bun.spawnSync(process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", cmd] : ["sh", "-c", cmd], { stdin: new TextEncoder().encode("{}") });
console.log("FAULTDIR<" + dir + ">");
setInterval(() => {}, 1000);
`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n## GitHub\n- token: ${TOKEN}\n`);
  // the journal the server finds: one fault ready to send, kept with the vocabulary this checkout's server uses
  const sv = reportVocab(APAD_DIR, st);
  if (!sv) { check("server: this checkout has a report vocabulary", false, "none"); return; }
  const j = new FaultJournal(st, places(), sv), r0 = rec({ message: "cannot reach", errorClass: "TypeError" });
  const sig = j.add(r0, "run-a", Date.now() - 3 * H); j.add(r0, "run-b", Date.now() - 2 * H); j.add(r0, "run-b", Date.now() - H); j.flush();
  gh.setLogin(repo.split("/")[0]);
  const env: Record<string, string> = { ...process.env as any, APAD_TEST: "1", APAD_TEST_FAULT: "hook", APAD_TEST_GH: "none", APAD_FAULT_POLL_MS: "600000" /* only the session end collects here */, APAD_TEST_GITHUB_API: gh.url, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_NO_FETCH: "1",
    APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_TEST_WRITE_TRACE: "" };
  if (!existsSync(join(APAD_DIR, "agentic-pipeline-playbook", "templates", "project"))) env.APAD_PLAYBOOK_DIR = join(APAD_DIR, "server", "fixtures", "playbook");
  delete env.CLAUDE_CONFIG_DIR; delete env.APAD_GUI_LOG; delete env.PLAYBOOK_FAULT_DIR;
  const ts = await startTestServer({ config: cfg, state: st, env, onProc: (p) => procs.push(p) }).catch((e) => e as Error);
  if (ts instanceof Error) { check("server: the test server started", false, ts.message); return; }
  const p = ts.proc, b = ts.base, tok = ts.token, log = ts.log;
  const call = async (method: string, path: string, body?: unknown, h: Record<string, string> = {}) => { const r = await fetch(b + path, { method, headers: { authorization: "Bearer " + tok, "content-type": "application/json", origin: b, ...h }, body: body === undefined ? undefined : JSON.stringify(body) }); let j: any = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
  try {
    const at = gh.seen.length;
    const l0 = await call("GET", "/api/reports"), noTok = await fetch(b + "/api/reports").then((r) => r.status), cross = (await call("POST", "/api/reports/mode", { mode: "ask" }, { origin: "http://evil.example" })).status;
    const off = await call("POST", "/api/reports/send", { ticket: "0".repeat(64) });
    const asked = gh.seen.slice(at).map((x) => `${x.method} ${x.path}`).filter((x) => x !== "GET /user"); // whose the sign-in is: the server asks that at its start, reports on or off
    check("server: GET /api/reports while off: mode off, nothing confirmed, the row ready but not sendable; no request of theirs reached GitHub; the API needs the portal's token and refuses another origin; a Send with a ticket nobody was given is refused",
      l0.status === 200 && l0.j.mode === "off" && l0.j.firstSendConfirmed === false && l0.j.rows.some((x: any) => x.sig === sig && x.state === "ready" && x.canSend === false) && noTok === 401 && cross === 403 && off.status === 409 && off.j.state === "ticket" && !asked.length,
      JSON.stringify({ l0: l0.j, noTok, cross, off, asked }));
    const bad = [await call("POST", "/api/reports/mode", { mode: "loud" }), await call("GET", "/api/reports/preview?sig=nope"), await call("POST", "/api/reports/send", { sig: "x" }), await call("POST", "/api/reports/send", { sig, path: "carrier-pigeon" }), await call("POST", "/api/reports/dismiss", { sig, scope: "all" }), await call("POST", "/api/reports/mode", "x")];
    check("server: malformed input to each reports route is refused with 400 and a message naming the field", bad.every((x) => x.status === 400 && typeof x.j?.error === "string"), JSON.stringify(bad));
    // the report names the Claude Code version once the server's look at Claude Code is done: wait for it, so the
    // text previewed is the text sent (a text that changed in between is refused, C3)
    await until(async () => !(!(await call("GET", "/api/claude")).j?.version));
    const m = await call("POST", "/api/reports/mode", { mode: "ask" }), l1 = await call("GET", "/api/reports"), look = await call("GET", `/api/reports/preview?sig=${sig}`);
    const bare = [await call("POST", "/api/reports/send", { sig, hash: look.j?.hash }), await call("POST", "/api/reports/send", { hash: look.j?.hash }), await call("POST", "/api/reports/send", {})], none = gh.issues.filter((i) => i.body.includes(sig)).length;
    check("server: a Send without a ticket is refused (400), also with the hash of the text shown, and posts nothing", bare.every((x) => x.status === 400) && none === 0, JSON.stringify({ bare, none }));
    const pv = await call("POST", "/api/reports/ticket", { sig });
    const s = await call("POST", "/api/reports/send", { ticket: pv.j?.ticket }), iss = gh.issues.find((i) => i.repo === repo && i.body.includes(sig)), l2 = await call("GET", "/api/reports");
    check("server: opt in (ask): the sign-in is the settings' token, its login and eligibility not asked of GitHub before the first confirmed send; the preview is the exact text, Send creates the issue with it and the row and the Sent list say so; no answer holds the token",
      m.j?.mode === "ask" && l1.j.signin.kind === "settings" && l1.j.signin.login === undefined && l1.j.eligible === null && pv.status === 200 && pv.j.repo === repo && pv.j.path === "api"
        && s.status === 200 && s.j.state === "sent" && iss?.body === pv.j.body && iss?.title === pv.j.title && l2.j.rows.find((x: any) => x.sig === sig)?.issue?.n === iss?.number && l2.j.sent[0]?.n === iss?.number && l2.j.firstSendConfirmed === true && l2.j.signin.login === repo.split("/")[0] && l2.j.eligible === true
        && ![l1, pv, s, l2].some((x) => JSON.stringify(x.j).includes(TOKEN)) && !tokenElsewhere(),
      JSON.stringify({ m: m.j, l1: l1.j?.signin, pv: pv.j, s: s.j }));
    // S8: a session's fault folder
    const ses = (await call("POST", "/api/sessions", { path: proj })).j?.session;
    const fd = join(st, "usage", `${ses?.id}.faults`), had = existsSync(fd);
    const recs = () => { try { return readdirSync(fd).filter((x) => /^\d+-\d+\.json$/.test(x)).length; } catch { return 0; } };
    await until(async () => !(recs() < 3)); // the stand-in wrote its two, the hook its one
    const before = ((await call("GET", "/api/faults")).j?.faults ?? []).filter((r: any) => r.kind === "hook" || r.kind === "tool-crash").length; // not read yet: no fast timer
    if (ses) await call("POST", `/api/sessions/${ses.id}/kill`); // its end collects the folder
    let rows: any[] = []; for (let i = 0; i < 50; i++) { rows = (await call("GET", "/api/faults")).j?.faults ?? []; if (rows.some((r) => r.kind === "hook") && rows.some((r) => r.kind === "tool-crash")) break; await Bun.sleep(100); }
    const dropped = (await call("GET", "/api/faults")).j?.dropped;
    const hook = rows.find((r) => r.kind === "hook"), tool = rows.find((r) => r.kind === "tool-crash");
    if (ses) await call("DELETE", `/api/sessions/${ses.id}`);
    let gone = false; await until(async () => !(!(gone = !existsSync(fd))));
    check("server (S8): a session gets PLAYBOOK_FAULT_DIR = its fault folder; a hook forced to throw writes one record there (kind hook, top frame in APAD's hook code, APAD's) and exits as before; a playbook tool's record is collected; a record of a source a session may not write is dropped and counted; nothing reads the folder on a fast timer, its end collects it; the folder goes with the session",
      had && before === 0 && !!hook && (headHas("server/hookfault.ts") ? hook.topFrame === "server/hookfault.ts:hookTestFault" && hook.who === "apad" : hook.topFrame === "<other>") && !!tool && tool.who === "playbook" && dropped >= 1 && gone,
      JSON.stringify({ had, before, hook, tool, dropped, gone, log: log().slice(-400) }));
    // S10: POST /api/faults
    const st1 = `TypeError: boom\n    at showLogin (${b}/app.js:10:5)`;
    const c1 = await call("POST", "/api/faults", { name: "TypeError", message: "boom", stack: st1 }), c2 = await call("POST", "/api/faults", { message: "boom", stack: "at f (chrome-extension://abc/x.js:1:1)" });
    const cbad = [await call("POST", "/api/faults", { message: 5 }), await call("POST", "/api/faults", { message: "x", stack: 7 }), await call("POST", "/api/faults", { message: "x".repeat(3000) })];
    const noTok2 = await fetch(b + "/api/faults", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }).then((r) => r.status);
    let limited = 0; for (let i = 0; i < 12; i++) if ((await call("POST", "/api/faults", { message: "boom", stack: st1 })).status === 429) limited++;
    const cr = ((await call("GET", "/api/faults")).j?.faults ?? []).find((r: any) => r.kind === "client");
    check("server (S10): POST /api/faults keeps a page error with frames on the portal's own origin (listed as client, web/app.js:showLogin), drops one from an extension, refuses malformed input (400) and a request without the token (401), and takes at most 10 a minute (429 after)",
      c1.status === 202 && c1.j?.kept === true && c2.status === 200 && c2.j?.kept === false && cbad.every((x) => x.status === 400) && noTok2 === 401 && limited >= 2 && cr?.topFrame === "web/app.js:showLogin",
      JSON.stringify({ c1, c2, cbad: cbad.map((x) => x.status), noTok2, limited, cr }));
    const stop = await call("POST", "/api/reports/mode", { mode: "off" }), l3 = await call("GET", "/api/reports");
    check("server: Stop reporting → mode off, every row unsendable", stop.j?.mode === "off" && l3.j.rows.every((x: any) => !x.canSend), JSON.stringify(stop.j));
  } finally {
    await call("POST", "/api/stop").catch(() => null);
    await until(async () => !(p.exitCode === null));
  }
}

const failed = results.filter((r) => !r).length;
console.log(`sending: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
