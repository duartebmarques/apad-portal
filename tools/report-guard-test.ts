// bun tools/report-guard-test.ts [-v] — D123 (l) problem reports: a public post needs the user's yes to exactly this text,
// given on APAD's page. Both systems, headless, a stand-in GitHub only; selftest phase `report-guard`.
//  ticket:  one Send within 10 minutes, of the text, the repository, the issue, the account and the way that were shown;
//           whatever differs at Send is refused; a yes that waits for GitHub stays bound to its account.
//  one:     a report the user asked for goes while reports are off, with nothing switched on, confirmed or queued; it is
//           never sent without the user.
//  no way back: "Send automatically" is gone: a state file that says it, a planted outbox entry and a request for it post
//           nothing and end in "ask" or a refusal.
//  consent: what the user agreed to when reports were turned on; a kind of problem that text says nothing of goes neither in a
//           round nor by a Send before the new text is agreed to; what stays on this computer whatever is chosen.
//  peer:    whose program is behind a connection (server/os.ts peerOf), on recorded answers of Linux and of Windows.
//  server:  a real server and a session in it whose programs try to post with the real token: plainly, from a script, in a
//           session of their own (setsid), without the environment, with their starter gone, from a connection closed at
//           once, from a headless browser. Then the harmless neighbours: a normal program and a normal browser of this user,
//           one started from another APAD's session, another device. The browser's part is left out where there is none.
import "./help";
import { checker, NO_AGENTS } from "./suite";
import { until } from "./wait";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FaultJournal, places, reportVocab, type FaultRecord } from "../server/faults";
import { CONSENT_TEXT, originRepo, Reporter, STAYS, TICKET_MS, type Deps, type Facts } from "../server/reports";
import { type Vocab } from "../server/report-schema";
import { alive, bornMark, kernelConnections, netstatOwners, ownAddress, peerOf, plainAddress, quietNetSelf, windowsPeer, type PeerAsk } from "../server/os";
import { githubStandIn } from "./github-standin";
import { freshVocab } from "./report-fixture";
import { APAD_DIR, MANIFEST_NAME } from "../server/layout";
import { winProgram, type WinProgram } from "../server/winprogram";
import { startTestServer } from "./test-server";
import { browserCmd, launchBrowser } from "./ui-shot";
await quietNetSelf(); // D109

const results: boolean[] = [], check = checker("report-guard", results), WIN = process.platform === "win32", LINUX = process.platform === "linux", J = JSON.stringify;
process.env.APAD_TEST = "1"; process.env.APAD_NO_FETCH = "1";
const gh = githubStandIn(); process.env.APAD_TEST_GITHUB_API = gh.url;
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "apad-report-guard-"))), procs: { kill: (s?: any) => void }[] = [];
const PL = places(APAD_DIR, join(APAD_DIR, "agentic-pipeline-playbook")), V: Vocab = (await freshVocab(APAD_DIR)).vocab;
const REPO = "test-owner/apad-test", OTHER = "test-owner/apad-other", H = 3600_000, T0 = Date.UTC(2026, 11, 7, 12, 0, 0);
const [T1, T2, T3] = ["one", "two", "three"].map((x) => ["fake", "guard", "token", x, "0123456789abcdef"].join("-"));
gh.setLogin("test-owner");
const FNS = [...new Set([...readFileSync(join(APAD_DIR, "server", "main.ts"), "utf8").matchAll(/function ([A-Za-z_$][\w$]*)/g)].map((m) => m[1]))].filter((f) => V.words.has(f) && !["tokenOk", "originOk", "hostOk", "serveView", "loadToken", "headerToken"].includes(f));
let fnAt = 0; const rec = (o: Partial<FaultRecord> = {}): FaultRecord => ({ v: 1, source: "server", kind: "exception", errorClass: "TypeError", errno: "", message: "failed", frames: [`${join(APAD_DIR, "server", "main.ts")}:${FNS[fnAt++]}`], where: "", time: T0, ...o });
let n = 0;
/** a reporter of a development copy whose sign-in owns the repository; `times`: how often its one fault was seen (3 = ready) */
function rig(o: { times?: number; rec?: Partial<FaultRecord>; deps?: Partial<Deps>; mode?: "off" | "ask" } = {}) {
  const dir = join(base, `r${n++}`), at = { t: T0 }, fault = rec(o.rec), repos = { apad: REPO, playbook: "test-owner/playbook-test" }, tok = { v: T1 as string };
  mkdirSync(dir, { recursive: true }); const j = new FaultJournal(dir, PL, V);
  const seen = (k: number) => j.add(fault, `run-${k}`, at.t - (4 - k) * H); let sig = ""; for (let k = 1; k <= (o.times ?? 3); k++) sig = seen(k);
  const facts: Facts = { version: "dev", prerelease: false, os: WIN ? "windows" : "linux", arch: "x64", bun: Bun.version, claudeCode: "2.1.325" };
  const deps: Deps = { state: dir, apadDir: APAD_DIR, playbookDir: join(APAD_DIR, "agentic-pipeline-playbook"), journal: j, places: PL, vocab: () => V, settingsToken: () => tok.v, gh: null, facts: () => facts, secrets: () => [T1, T2, T3], repos, now: () => at.t, ...o.deps };
  const r = new Reporter(deps); if (o.mode) r.setMode(o.mode, CONSENT_TEXT);
  return { r, j, sig, at, facts, repos, tok, dir, fault, deps, queued: () => Number(!r.outboxEmpty()) };
}
type Rig = ReturnType<typeof rig>;
/** that reporter's APAD folder as an install; `same`: its files are those of its published release */
function install(x: Rig, same: boolean): Rig {
  const d = x.deps.apadDir, code = "export const a = 1;\n"; mkdirSync(join(d, "server"), { recursive: true }); mkdirSync(join(x.dir, "faults"), { recursive: true });
  writeFileSync(join(d, "PROGRAM.files"), "server/\n"); writeFileSync(join(d, "server", "a.ts"), code); writeFileSync(join(d, MANIFEST_NAME), J({ version: "2026-12-07 1234567", commit: "1234567890abcdef1234567890abcdef12345678", committed: "2026-12-07T10:00:00+00:00", repo: REPO, files: {} }));
  writeFileSync(join(x.dir, "faults", "release-manifest.json"), J({ tag: "v2026.12.07-1234567", files: { "server/a.ts": same ? new Bun.CryptoHasher("sha256").update(code).digest("hex") : "0".repeat(64) } }));
  return x;
}
const offer = async (x: Rig, path?: "link") => { const t = await x.r.ticket(x.sig, path); if (!t.ok) throw new Error(`no preview: ${t.error}`); return t.offer; };
const made = (sig: string) => gh.issues.filter((i) => i.body.includes(sig)), posts = (at: number) => gh.seen.slice(at).filter((s) => s.host === "api" && s.method === "POST").length;

try {
  { // ---- the ticket ----
    const x = rig({ mode: "ask" }), at = gh.seen.length, o = await offer(x), asked = gh.seen.slice(at).map((s) => `${s.method} ${s.path}`), s = await x.r.sendTicket(o.ticket), again = await x.r.sendTicket(o.ticket), is = made(x.sig);
    check("ticket: the preview names the account, the repository and that it is public (GitHub is asked only who is signed in); its ticket posts exactly the text shown, once: used again it is refused",
      J(asked) === '["GET /user"]' && o.account?.login === "test-owner" && o.account.from === "settings" && o.repo === REPO && o.public && !o.cannot && s.ok && s.state === "sent" && is.length === 1 && is[0].body === o.body && is[0].title === o.title && !again.ok && again.state === "ticket", J({ asked, o, s, again }));
    const y = rig({ mode: "ask" }), two = await offer(y), at2 = gh.seen.length, both = await Promise.all([y.r.sendTicket(two.ticket), y.r.sendTicket(two.ticket)]);
    check("ticket: two Sends of one ticket at the same time post once", both.filter((b) => b.ok).length === 1 && made(y.sig).length === 1 && posts(at2) === 1, J(both));
    const late = rig({ mode: "ask" }), l = await offer(late); late.at.t += TICKET_MS; const s2 = await late.r.sendTicket(l.ticket), l2 = await offer(late); late.at.t += TICKET_MS - 1; const s3 = await late.r.sendTicket(l2.ticket);
    check("ticket: refused once 10 minutes have passed, good until then", !s2.ok && s2.state === "ticket" && s3.ok && made(late.sig).length === 1, J([s2, s3]));
    const bad = await Promise.all([undefined, 5, "", "0".repeat(64), l.ticket!.toUpperCase() + "x"].map((v) => late.r.sendTicket(v)));
    check("ticket: a made-up one posts nothing", bad.every((b) => !b.ok && [400, 409].includes(b.status)), J(bad));
    const stop = rig({ mode: "ask" }), so = await offer(stop); stop.r.setMode("off"); stop.r.setMode("ask"); const s4 = await stop.r.sendTicket(so.ticket);
    check("ticket: Stop reporting ends the ones given before", !s4.ok && s4.state === "ticket" && !made(stop.sig).length, J(s4));
  }
  { // ---- what differs at Send ----
    gh.setToken(T2, "somebody-else"); gh.setToken(T3, "test-owner");
    const cases: [string, (x: Rig) => void, ("link")?][] = [
      ["the text (seen more often meanwhile)", (x) => { for (let k = 0; k < 5; k++) x.j.add(x.fault, "run-9", x.at.t); }],
      ["the text (a newer Claude Code)", (x) => { x.facts.claudeCode = "2.1.999"; }],
      ["the account", (x) => { x.tok.v = T2; }],
      ["the repository", (x) => { x.repos.apad = OTHER; (x.r as any).repos = {}; }],
      ["the way (signed out: GitHub's form instead of a post)", (x) => { x.tok.v = ""; }],
      ["the issue it is added to", (x) => { (x.r as any).s.issues[x.sig] = { repo: REPO, n: 4711, url: `https://github.com/${REPO}/issues/4711`, state: "open", labels: [], at: x.at.t }; }],
      ["the repository of GitHub's form", (x) => { x.repos.apad = OTHER; (x.r as any).repos = {}; }, "link"],
    ];
    const wrong: string[] = [];
    for (const [what, change, path] of cases) {
      const x = rig({ mode: "ask" }), o = await offer(x, path), at = gh.seen.length; change(x);
      const s = await x.r.sendTicket(o.ticket); if (s.ok || s.state !== "changed" || posts(at) || !o.ticket) wrong.push(`${what}: ${J(s)}`);
    }
    check(`ticket: refused when at Send something else would go out than was shown: ${cases.map((c) => c[0]).join("; ")}`, !wrong.length, wrong.join(" | "));
    const same = rig({ mode: "ask" }), o = await offer(same), s0 = await same.r.sendTicket(o.ticket), form = rig({ mode: "ask" }), fo = await offer(form, "link"), fs = await form.r.sendTicket(fo.ticket);
    check("ticket: with nothing changed the same two ways go through (a post, GitHub's form filled in)", s0.ok && s0.state === "sent" && fs.ok && fs.state === "opened" && !!fs.open?.includes(encodeURIComponent(fo.title)) && fo.account === null, J([s0, fs]));
    // an issue found by the Send's own search: the comment is another text, shown and approved on its own
    const c = rig({ mode: "ask" }), co = await offer(c); gh.issues.push({ repo: REPO, number: 900, title: co.title, body: co.body, state: "open", labels: [], html_url: `https://github.com/${REPO}/issues/900`, comments: [] });
    const c1 = await c.r.sendTicket(co.ticket), co2 = await offer(c), c2 = await c.r.sendTicket(co2.ticket), iss = gh.issues.find((i) => i.number === 900)!;
    check("ticket: when the Send finds the report exists already, nothing is posted; the comment is shown with the issue's number and goes with a ticket of its own", !c1.ok && c1.state === "changed" && co2.show === "comment" && co2.comment?.n === 900 && c2.ok && c2.state === "commented" && iss.comments.length === 1 && iss.comments[0].body === co2.body, J([c1, co2, c2]));
    // no account can be named: no ticket
    const no = rig({ mode: "ask" }); gh.fail("GET", /^\/user$/, 500, {}); const nf = await offer(no); const ref = install(rig({ mode: "ask", deps: { apadDir: join(base, "good") } }), true); gh.fail("GET", /^\/user$/, 401, {}); const rf = await offer(ref);
    check("ticket: while GitHub does not say whose sign-in this is there is none, and it says so; a sign-in GitHub refuses leaves GitHub's form", !nf.ticket && nf.cannot?.reason === "account" && nf.account === null && rf.path === "link" && !!rf.ticket && rf.account === null, J([nf, rf]));
    // a yes that waits for GitHub
    const inst = (d: string) => install(rig({ mode: "ask", deps: { apadDir: join(base, d) } }), true); // (an install: whose account it is decides nothing else there)
    const q = inst("q1"), qo = await offer(q); gh.fail("GET", /^\/search\/issues$/, 502, {}); const qs = await q.r.sendTicket(qo.ticket), had = q.queued(); q.tok.v = T2; await q.r.tick({ outbox: true });
    const q2 = inst("q2"), qo2 = await offer(q2); gh.fail("GET", /^\/search\/issues$/, 502, {}); await q2.r.sendTicket(qo2.ticket); q2.tok.v = T3; await q2.r.tick({ outbox: true });
    check("ticket: a yes that waits for GitHub goes only under the account it was given for (another sign-in of the same account passes)", !qs.ok && qs.state === "queued" && had === 1 && !made(q.sig).length && !q.queued() && made(q2.sig).length === 1, J({ qs, had, left: q.queued() }));
  }
  { // ---- what the state folder holds is no yes ----
    const again = (x: Rig) => new Reporter(x.deps), row = async (r: Reporter, sig: string) => ((await r.list()) as any).rows.find((k: any) => k.sig === sig);
    const out = (x: Rig, o: object) => { mkdirSync(join(x.dir, "faults", "outbox"), { recursive: true }); writeFileSync(join(x.dir, "faults", "outbox", `${x.sig}.json`), J({ sig: x.sig, at: x.at.t, ...o })); };
    const state = (x: Rig, o: object) => writeFileSync(join(x.dir, "faults", "reports.json"), J({ v: 1, firstSendConfirmed: true, ...o }));
    const a = rig({ mode: "ask", deps: { apadDir: join(base, "yes1") } }); install(a, true); const ao = await offer(a); gh.fail("GET", /^\/search\/issues$/, 502, {}); const as = await a.r.sendTicket(ao.ticket), files = existsSync(join(a.dir, "faults", "outbox")), waits = a.r.waiting(a.sig);
    const text = readFileSync(join(a.dir, "faults", "reports.json"), "utf8"), r2 = again(a), at = gh.seen.length; await r2.tick({ outbox: true }); const lapsed = await row(r2, a.sig), quiet = posts(at) === 0 && !made(a.sig).length;
    const ot = await r2.ticket(a.sig), os = await r2.sendTicket((ot as any).offer?.ticket), after = await row(r2, a.sig);
    check("a yes that waits for GitHub is kept in the server's memory only; after a restart nothing goes, the row can be sent and says why it asks again, and a new yes sends it",
      !as.ok && as.state === "queued" && waits && !files && !text.includes(ao.hash) && quiet && lapsed.state === "ready" && lapsed.canSend && lapsed.again && /restarted/.test(lapsed.stateText) && os.ok && made(a.sig).length === 1 && !after.again, J({ as, files, lapsed, os, after }));
    // "Send automatically" cannot come back: a state file that has it, entries of the outbox whoever they name, whole as an earlier version wrote them, there at the start and put there while APAD runs, and a request for it
    const wrong: string[] = [];
    for (const mode of ["ask", "auto"]) for (const more of [{ by: "user" }, { by: "auto" }, {}] as { by?: string }[]) {
      const x = rig({ deps: { apadDir: join(base, `yes-${mode}-${J(more).length}`) } }); install(x, true); const pv = x.r.preview(x.sig) as any; state(x, { mode }); out(x, { ...more, hash: pv.preview.hash, account: "test-owner", repo: REPO });
      const r = again(x), from = gh.seen.length, said = await row(r, x.sig); if (!!said.again !== (more.by === "user") || existsSync(join(x.dir, "faults", "outbox"))) wrong.push(`${J([mode, more])}: what an earlier version left is not settled: ${J(said)}`);
      const rounds = async () => { await r.tick({ outbox: true }); await r.tick(); await r.tick({ outbox: true }); }; await rounds(); out(x, { ...more, hash: pv.preview.hash, account: "test-owner", repo: REPO }); await rounds();
      const no = r.setMode("auto"), no2 = r.setMode("auto", CONSENT_TEXT); await rounds(); const l: any = await r.list(), waited = await r.send(x.sig, { outbox: true });
      if (no.ok || no2.ok || waited.ok || posts(from) || made(x.sig).length || r.mode !== "ask" || l.mode !== "ask" || l.consent.agreed !== 1 || !r.outboxEmpty()) wrong.push(J([mode, more, no, no2, waited, l.mode, l.consent, made(x.sig).length]));
      // it goes on: asked for as any other, and the yes posts it once
      const t = await r.ticket(x.sig), s = await r.sendTicket((t as any).offer?.ticket), text = readFileSync(join(x.dir, "faults", "reports.json"), "utf8"), r4 = again(x); await r4.tick({ outbox: true });
      if (!s.ok || made(x.sig).length !== 1 || r4.mode !== "ask" || JSON.parse(text).mode !== "ask") wrong.push(`${J([mode, more])}: does not go on as ask: ${J([s, r4.mode])}`);
    }
    check("Send automatically cannot come back: a state file with \"auto\" reads as ask, an entry of the outbox (whoever it names, there at the start or put there later) is removed or left unread, a request for the mode is refused; nothing is posted, nobody is asked to agree again, and the user's own yes then posts once", !wrong.length, wrong.join(" | "));
    const p = rig({ times: 1, deps: { apadDir: join(base, "yes2") } }); install(p, true); state(p, { mode: "auto", asked: { [p.sig]: { at: p.at.t } }, yes: { [p.sig]: p.at.t } }); out(p, { by: "user" }); const r3 = again(p); await r3.tick({ outbox: true });
    check("planted in the state folder: a report marked as asked for and as approved waits for the user", !made(p.sig).length && (await row(r3, p.sig)).canSend, J(await row(r3, p.sig)));
  }
  { // ---- the one report while reports are off ----
    const x = rig({ times: 1 }), at = gh.seen.length, before = await offer(x), hash = await x.r.send(x.sig, { hash: before.hash }), a = x.r.ask(x.sig), row = ((await x.r.list()) as any).rows[0];
    const without = await x.r.send(x.sig, { hash: (x.r.preview(x.sig) as any).preview.hash }), o = await offer(x), s = await x.r.sendTicket(o.ticket), l: any = await x.r.list(), st = JSON.parse(readFileSync(join(x.dir, "faults", "reports.json"), "utf8"));
    check("one report while off: a fault seen once cannot be sent; asked for, its text and account are shown and it posts with its ticket, never without one; afterwards reports are still off, nothing is confirmed and nothing queued",
      !before.ticket && before.cannot?.reason === "off" && !hash.ok && a.ok && row.asked && row.canSend && !without.ok && o.asked && !!o.ticket && s.ok && s.state === "sent" && made(x.sig).length === 1 && posts(at) === 1 && l.mode === "off" && l.firstSendConfirmed === false && l.rows[0].state === "sent" && st.firstSendConfirmed === false && !x.queued(), J({ before, hash, a, without, o, s, row: l.rows[0] }));
    const y = rig({ times: 1 }); y.r.ask(y.sig); const yo = await offer(y); gh.fail("GET", /^\/search\/issues$/, 502, {}); const ys = await y.r.sendTicket(yo.ticket), left = y.queued(); y.r.setMode("ask"); await y.r.tick({ outbox: true });
    check("one report while off: GitHub not reached, so nothing is sent or queued, and it says so", !ys.ok && ys.status === 503 && ys.state === undefined && /nothing is queued/.test(ys.error) && !left && !made(y.sig).length, J([ys, left]));
    const z = rig({ times: 1 }); z.r.ask(z.sig); const zo = await offer(z), zl = z.r.sendTicket(zo.ticket); z.r.setMode("off"); const zs = await zl; // off stays off: that is not a Stop
    const w = rig({ times: 1, mode: "ask" }); w.r.ask(w.sig); const wo = await offer(w), wl = w.r.sendTicket(wo.ticket); w.r.setMode("off"); const ws = await wl;
    check("one report while off: Stop reporting during a Send given while they were on stops it", zs.ok && !ws.ok && !made(w.sig).length, J([zs, ws]));
    const v = rig({ times: 1, mode: "ask" }); v.r.ask(v.sig); const vh = await v.r.send(v.sig, { hash: (v.r.preview(v.sig) as any).preview.hash }), vs = await v.r.sendTicket((await offer(v)).ticket);
    check("asked for while reports are on: also there a fault seen once goes only with a ticket", !vh.ok && vs.ok && made(v.sig).length === 1, J([vh, vs]));
    // by itself
    const au = rig({ mode: "ask" }); await au.r.sendTicket((await offer(au)).ticket); const more = rec(), sig2 = [1, 2, 3].map((k) => au.j.add(more, `run-${k}`, au.at.t - H))[2]; au.r.ask(sig2); await au.r.tick({ outbox: true });
    const held = made(sig2).length, third = rec(), sig3 = [1, 2, 3].map((k) => au.j.add(third, `run-${k}`, au.at.t - H))[2]; await au.r.tick({ outbox: true });
    const at3 = made(sig3).length; au.sig = sig3; await au.r.sendTicket((await offer(au)).ticket);
    check("reports on, and one confirmed: the rounds send neither a fault asked for nor one nobody asked for; each goes with its own yes", held === 0 && at3 === 0 && made(sig3).length === 1 && !made(sig2).length, J({ held, other: made(sig3).length }));
    const old = rig({ times: 1 }); old.r.ask(old.sig); old.at.t += 7 * 24 * H; const oo = await offer(old);
    const d = rig({ times: 1 }); d.r.ask(d.sig); await d.r.dismiss(d.sig, "one"); const d1 = await offer(d), d2 = d.r.ask(d.sig); await d.r.dismiss(d.sig, "one", true); const d0 = await offer(d), d3 = d.r.ask(d.sig);
    const foreign = rig({ times: 1, rec: { kind: "session-end", frames: [] } }), f1 = foreign.r.ask(foreign.sig), f2 = foreign.r.ask("v1-000000000000"), f3 = foreign.r.ask({ a: 1 });
    check("asked for: the wait ends after 7 days and with the user's no, which has to be taken back first; what holds nothing of APAD's, an unknown one and nonsense are refused",
      !oo.ticket && !d1.ticket && !d0.ticket && d0.cannot?.reason === "off" && !d2.ok && d2.status === 409 && d3.ok && !f1.ok && f1.status === 409 && !f2.ok && f2.status === 404 && !f3.ok && f3.status === 400, J([oo.cannot, d1.cannot, d2, f1, f2, f3]));
    // program files that are not the release's
    const m = install(rig({ times: 1, deps: { apadDir: join(base, "changed") } }), false); m.r.ask(m.sig); const mo = await offer(m);
    check("asked for on changed program files: the text is shown, there is no ticket, and the reason is said", !!mo.body && !mo.ticket && mo.cannot?.reason === "notEligible" && /differ from the release/.test(mo.cannot.text), J(mo));
    // a problem APAD has no record of
    const u = rig({ times: 1 }), ur = (p: unknown, w: unknown, f?: unknown) => u.r.askNew(p, w, f), one = ur("notes", "stuck", "notes-round"), wrongs = [ur("notes", "my notes of jane are gone"), ur("jane", "stuck"), ur(undefined, "stuck"), ur("notes", "stuck", "usage"), ur("playbook", "stuck", "usage"), ur({}, []), ur("notes", "stuck", 5)];
    if (!one.ok) throw new Error(one.error); u.sig = one.sig; const uh = await u.r.send(u.sig, { hash: (u.r.preview(u.sig) as any).preview.hash }), uo = await offer(u), us = await u.r.sendTicket(uo.ticket), ul: any = await u.r.list(), row1 = ul.rows.find((x: any) => x.sig === u.sig);
    const again = u.r.askNew("notes", "stuck", "notes-round");
    check("asked for without a record: only names of the table make a report (a sentence, an unknown name and a flow of another part are refused, naming the choices); it is shown whole and posted with its ticket only, once", !uh.ok && uo.body.startsWith("<!-- apad-report v2 -->\n") && uo.body.includes("| what | stuck |") && us.ok && made(u.sig).length === 1 && row1.state === "sent" && row1.about?.part === "notes" && ul.mode === "off" && !again.ok
      && wrongs.every((x) => !x.ok && x.status === 400) && ul.rows.length === 2, J([uo, us, row1, wrongs, again]));
    const p1 = rig(), pr = p1.r.askNew("page", "showed-private"), bk = rig(), br = bk.r.askNew("playbook", "wrong-result"); p1.sig = (pr as any).sig; bk.sig = (br as any).sig; const po = await offer(p1), ps = await p1.r.sendTicket(po.ticket), bo = await offer(bk);
    check("asked for without a record: something private that showed goes only privately, one about the rules to the playbook's repository", po.private && !po.public && ps.ok && ps.state === "private" && !made(p1.sig).length && bo.repo === "test-owner/playbook-test" && !!bo.ticket, J([po, ps, bo]));
    const un = rig({ mode: "ask" }); await un.r.sendTicket((await offer(un)).ticket); const ua = un.r.askNew("usage", "slow"); un.r.askNew("usage", "slow"); un.r.askNew("usage", "slow"); const uasig = (ua as any).sig; await un.r.tick({ outbox: true }); un.at.t += 8 * 24 * H; un.r.askNew("page", "slow"); for (const k of [1, 2, 3]) un.j.add({ v: 1, source: "server", kind: "user-report", errorClass: "", errno: "", message: "", frames: [], where: "", time: un.at.t, seen: { part: "usage", what: "slow" } }, `run-${k}`, un.at.t); await un.r.tick({ outbox: true }); const late2 = ((await un.r.list()) as any).rows.find((x: any) => x.sig === uasig);
    check("asked for without a record: never by itself, however often it was asked for and also once its wait is over", !made(uasig).length && late2.state === "waiting" && !late2.canSend && /not sent/.test(late2.stateText), J(late2));
    const many = rig({ mode: "ask" }); for (const c of many.r.choices().parts.slice(0, 11)) many.r.askNew(c.name, "slow"); const mo2 = await offer(many);
    check("asked for without a record: eleven of them in an hour do not pause the reports, as many new faults would", !many.j.pausedUntil(many.at.t) && !!mo2.ticket, J(mo2.cannot));
    const x3 = rig({ mode: "ask" }), a3 = x3.r.askNew("sessions", "stuck", "turns"); x3.sig = (a3 as any).sig; const t3 = await offer(x3); gh.issues.push({ repo: REPO, number: 950, title: t3.title, body: t3.body, state: "open", labels: [], html_url: `https://github.com/${REPO}/issues/950`, comments: [] }); await x3.r.sendTicket(t3.ticket); const t4 = await offer(x3), s5 = await x3.r.sendTicket(t4.ticket);
    check("asked for without a record: where the report exists already the comment is shown and added", t4.show === "comment" && t4.body.startsWith("<!-- apad-report-plus v2 ") && s5.ok && s5.state === "commented" && gh.issues.find((i) => i.number === 950)!.comments[0]?.body === t4.body, J([t4, s5]));
    const sec = rig({ times: 1, rec: { frames: [`${join(APAD_DIR, "server", "main.ts")}:tokenOk`] } }); sec.r.ask(sec.sig); const se = await offer(sec), ss = await sec.r.sendTicket(se.ticket);
    check("asked for at a place that guards secrets: only the private way", se.private && !se.public && ss.ok && ss.state === "private" && !made(sec.sig).length, J([se, ss]));
  }
  { // ---- what the user agreed to (CONSENT_TEXT), and what stays here ----
    const fn0 = fnAt; // (the places in the program are as many as they are: the ones used here are given back)
    const F = [`${join(APAD_DIR, "server", "main.ts")}:api`], step = [{ flow: "notes-round", step: "sync", times: 1 }], blank = { errorClass: "", message: "", frames: [] as string[] };
    const NEW: Record<string, Partial<FaultRecord>> = { "loop-in-step": { ...blank, kind: "stall", seen: { sign: "loop-in-step", flow: "notes-round", steps: step, ended: "restarted" } }, "loop-over-steps": { ...blank, kind: "stall", seen: { sign: "loop-over-steps", flow: "notes-round", steps: step, ended: "restarted" } },
      waiting: { ...blank, kind: "wait", seen: { sign: "waiting", flow: "git-check", wait: { name: "git", state: "over" } } } };
    const LOCAL: Record<string, Partial<FaultRecord>> = { busy: { ...blank, kind: "stall", frames: F, seen: { sign: "busy", steps: step } }, repeat: { ...blank, kind: "repeat", seen: { sign: "repeat", flow: "notes-round", steps: step } } };
    const sure = (x: Rig) => { (x.r as any).s.firstSendConfirmed = true; }, more = (x: Rig) => { const f = rec({ errorClass: "EvalError" }); return [1, 2, 3].map((k) => x.j.add(f, `run-${k}`, x.at.t - H))[2]; }, row = async (x: Rig, r = x.r) => ((await r.list()) as any).rows.find((y: any) => y.sig === x.sig), at0 = () => gh.seen.length, all = () => gh.issues.length + gh.advisories.length + gh.issues.reduce((n, i) => n + i.comments.length, 0);
    const old = (x: Rig, mode: string) => { mkdirSync(join(x.dir, "faults"), { recursive: true }); writeFileSync(join(x.dir, "faults", "reports.json"), J({ v: 1, mode, firstSendConfirmed: true })); x.r = new Reporter(x.deps); return x; };
    const clear = () => { gh.issues.length = 0; };
    const wrong: string[] = [];
    for (const [name, r] of Object.entries(NEW)) for (const mode of ["ask", "auto"]) for (const how of ["an install of before the number was kept", "turned on without a number (an older page)", "turned on under the first text"]) {
      clear(); const x = how.startsWith("an install") ? old(rig({ rec: r }), mode) : rig({ rec: r }); if (!how.startsWith("an install")) { x.r.setMode("ask", how.endsWith("text") ? 1 : undefined); if (mode === "auto") x.r.setMode(mode, CONSENT_TEXT); /* (refused: agrees to nothing either) */ } sure(x);
      const say = (t: string) => wrong.push(`${name}, ${mode}, ${how}: ${t}`), other = more(x);
      const l0: any = await x.r.list(); if (l0.consent.text !== CONSENT_TEXT || l0.consent.agreed !== 1) say(`what it agreed to: ${J(l0.consent)}`);
      const seen0 = at0(), o = await offer(x); if (o.ticket || o.cannot?.reason !== "consent" || !/more than you agreed to/.test(o.cannot.text) || at0() !== seen0) say(`a ticket, or GitHub asked: ${J([!!o.ticket, o.cannot, gh.seen.slice(seen0).map((s) => s.path)])}`);
      await x.r.tick({ outbox: true }); await x.r.tick(); if (made(x.sig).length || made(other).length) say(`by itself: ${made(x.sig).length} of it, ${made(other).length} of an error`);
      const waited = await x.r.send(x.sig, { outbox: true, hash: o.hash }); if (waited.ok || made(x.sig).length) say(`sent without the user: ${J(waited)}`);
      const e2 = { ...x, sig: other }, eo = await offer(e2), es = await x.r.sendTicket(eo.ticket); if (!es.ok || made(other).length !== 1) say(`an error does not go as before: ${J([eo.cannot, es])}`);
      const bad = [0, 1, CONSENT_TEXT + 1, "2", undefined, null, true].map((t) => x.r.agree(t)); x.r.setMode(mode); if (bad.some((b) => b.ok) || ((await x.r.list()) as any).consent.agreed !== 1) say("another text's number, or a choice of the mode, counts as agreed");
      const kept = new Reporter(x.deps); if (((await kept.list()) as any).consent.agreed !== 1) say("a restart forgets it");
      if (!x.r.agree(CONSENT_TEXT).ok || JSON.parse(readFileSync(join(x.dir, "faults", "reports.json"), "utf8")).consent !== CONSENT_TEXT || ((await new Reporter(x.deps).list()) as any).consent.agreed !== CONSENT_TEXT) say("agreed, and not kept");
      await x.r.tick({ outbox: true }); if (made(x.sig).length) say("agreed, and a round sends it");
      const o2 = await offer(x), s = await x.r.sendTicket(o2.ticket); if (!s.ok || made(x.sig).length !== 1 || made(x.sig)[0].body !== o2.body) say(`agreed, and the yes does not post it: ${J([o2.cannot, s])}`);
    }
    check(`consent: ${Object.keys(NEW).join(", ")} do not leave an install that agreed to an older text, neither in a round nor by a Send (no ticket, GitHub is not asked), while the yes to an error posts it as before; only the present text's number agrees, not a change of the mode; it is kept over a restart, and then they go`, !wrong.length, wrong.slice(0, 6).join(" | "));
    clear(); const w = rig({ rec: NEW.waiting }); w.r.ask(w.sig); const wo = await offer(w); w.r.setMode("ask"); const ws = await w.r.sendTicket(wo.ticket), wn = made(w.sig).length, u = rig({ mode: "off" }); u.r.setMode("ask", 1); u.sig = (u.r.askNew("notes", "stuck") as any).sig; const uo = await offer(u);
    const f = rig({ rec: NEW.waiting }), fr = f.r.ask(f.sig), fo = await offer(f), fs = await f.r.sendTicket(fo.ticket), s = rig({ mode: "ask" }); s.r.setMode("off"); const st = ((await s.r.list()) as any).consent.agreed; s.r.setMode("ask"); const st2 = ((await s.r.list()) as any).consent.agreed, none = rig().r.agree(CONSENT_TEXT);
    check("consent: a ticket given while reports were off is worth nothing once they were turned on under the older text; the user's own answers wait for the new text as well; with reports off the one report goes, since nothing was agreed to and it is shown whole; Stop reporting ends what was agreed to",
      !!wo.ticket && !ws.ok && ws.state === "consent" && !wn && !uo.ticket && uo.cannot?.reason === "consent" && fr.ok && fs.ok && made(f.sig).length === 1 && st === 0 && st2 === 1 && !none.ok, J([wo.cannot, ws, uo.cannot, fs, st, st2, none]));
    const nn = rig({ rec: NEW.waiting }); nn.r.setMode("ask", 1); const n0 = nn.r.agree(1, true), n1 = nn.r.agree(CONSENT_TEXT, true), nl: any = await nn.r.list(), n2: any = await new Reporter(nn.deps).list(), n3 = await offer(nn), n4 = nn.r.agree(CONSENT_TEXT), n5 = await offer(nn);
    check("consent: \"Not now\" to the present text agrees to nothing and is kept over a restart; the new kinds still wait, and agreeing later is all it takes", !n0.ok && n1.ok && J(nl.consent) === J({ text: CONSENT_TEXT, agreed: 1, notNow: true }) && J(n2.consent) === J(nl.consent) && n3.cannot?.reason === "consent" && !n3.ticket && n4.ok && !!n5.ticket, J([n0, n1, nl.consent, n2.consent, n3.cannot, n5.cannot]));
    const stays: string[] = [];
    for (const [name, r] of Object.entries(LOCAL)) for (const mode of ["off", "ask"] as const) for (const times of [1, 3]) {
      clear(); const x = rig({ rec: r, mode, times }), say = (t: string) => stays.push(`${name}, ${mode}, seen ${times}: ${t}`); sure(x); const a0 = all(), n = at0(), before = await row(x), a = x.r.ask(x.sig); (x.r as any).s.asked[x.sig] = { at: x.at.t }; // (also one marked as asked for in the state folder)
      const o = await offer(x), l = await offer(x, "link"), one = await x.r.send(x.sig, { hash: o.hash }), waited = await x.r.send(x.sig, { outbox: true, hash: o.hash }); await x.r.tick({ outbox: true }); await x.r.tick();
      if (before.state !== "local" || before.canSend || before.stateText !== "stays on this computer") say(J(before)); if (a.ok || a.state !== "local" || !/Report a problem/.test(a.error)) say(`may be asked for: ${J(a)}`);
      if (o.ticket || l.ticket || o.body || l.linkUrl || one.ok || waited.ok || all() !== a0 || posts(n)) say(`leaves: ${J([o, l.linkUrl, one, waited])}`);
    }
    check(`stays here: ${STAYS.join(" and ")} never leave this computer in this version, whatever the mode, seen once or often, asked for or not, by no way`, STAYS.join() === Object.keys(LOCAL).join() && !stays.length, stays.slice(0, 6).join(" | "));
    clear(); fnAt = fn0;
  }
  await peers();
  await serverPart();
} catch (e) { check("the test ran to its end", false, String((e as Error)?.stack ?? e)); }
finally { for (const p of procs) try { p.kill("SIGKILL"); } catch {} gh.stop(); await until(() => { rmSync(base, { recursive: true, force: true }); return !existsSync(base); }); } // (Windows: once what ends has let go of it)
process.on("exit", () => { try { rmSync(base, { recursive: true, force: true }); } catch {} });

// ---- whose program is behind a connection ----
async function peers() {
  const MARK = "APAD_USAGE_DIR=/here/usage", q = (o: Partial<PeerAsk> = {}): PeerAsk => ({ address: "127.0.0.1", port: 50000, to: 7000, mark: MARK, roots: [500], ...o }), here = () => true;
  check("peer: one address in its different writings is one, and this computer's own are known", ["127.0.0.1", "::ffff:127.0.0.1", "[::ffff:7f00:1]", "::FFFF:127.0.0.1%lo"].every((a) => plainAddress(a) === "127.0.0.1") && plainAddress("fe80::1%12") === "fe80::1" && plainAddress("0:0:0:0:0:0:0:1") === "::1"
    && ownAddress("127.8.0.1") && ownAddress("::1") && !ownAddress("203.0.113.9"));
  if (!WIN) { // Linux: a folder in the shape of /proc (links: not on Windows)
    let k = 0;
    /** pid → [starter, environment (null = cannot be read), sockets]; rows of the table of connections */
    const at = async (ps: Record<number, [number, string[] | null, string[]]>, rows: { local?: string; port?: number; rem?: number; uid?: number; inode: string }[], ask: Partial<PeerAsk> = {}, six = false) => {
      const d = join(base, `proc${k++}`); mkdirSync(join(d, "net"), { recursive: true });
      const hx = (x: number) => x.toString(16).toUpperCase().padStart(4, "0"), row = (r: typeof rows[number], i: number) => `   ${i}: ${r.local ?? (six ? "0000000000000000FFFF00000100007F" : "0100007F")}:${hx(r.port ?? 50000)} ${six ? "0000000000000000FFFF00000100007F" : "0100007F"}:${hx(r.rem ?? 7000)} 01 00000000:00000000 00:00000000 00000000  ${r.uid ?? 1000}        0 ${r.inode} 1 0000 20 4 30 10 -1`;
      writeFileSync(join(d, "net", six ? "tcp6" : "tcp"), ["  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode", ...rows.map(row), ""].join("\n"));
      for (const [pid, [up, env, socks]] of Object.entries(ps)) { const p = join(d, pid); mkdirSync(join(p, "fd"), { recursive: true }); writeFileSync(join(p, "stat"), `${pid} (a ) b) S ${up} 1 1`); if (env) writeFileSync(join(p, "environ"), env.join("\0") + "\0"); socks.forEach((s, i) => symlinkSync(`socket:[${s}]`, join(p, "fd", String(i)))); }
      return peerOf(q(ask), { proc: d, uid: 1000, here, win: false });
    };
    const E = ["HOME=/h", "PATH=/bin"], R = [{ inode: "77" }];
    const got = { normal: await at({ 900: [1, E, ["77"]] }, R), mark: await at({ 900: [1, [...E, MARK], ["77"]] }, R), child: await at({ 500: [1, E, []], 700: [500, E, []], 900: [700, E, ["77"]] }, R), starter: await at({ 700: [1, [...E, MARK], []], 900: [700, E, ["77"]] }, R),
      other: await at({ 900: [1, [...E, "APAD_USAGE_DIR=/another/usage"], ["77"]] }, R), inside: await at({ 900: [1, [...E, `X=${MARK}`, `${MARK}2`], ["77"]] }, R), closed: await at({ 900: [1, E, []] }, [{ inode: "0", uid: 0 }]), gone: await at({}, []), nobody: await at({ 900: [1, E, ["78"]] }, R),
      shut: await at({ 900: [1, null, ["77"]] }, R), user: await at({}, [{ inode: "77", uid: 0 }]), shared: await at({ 800: [1, E, ["77"]], 900: [1, [...E, MARK], ["77"]] }, R), two: await at({ 800: [1, E, ["77"]], 900: [1, [...E, MARK], ["88"]] }, [...R, { inode: "88" }]),
      port: await at({ 900: [1, [...E, MARK], ["77"]], 901: [1, E, ["79"]] }, [{ inode: "77", port: 50001 }, { inode: "79" }]), back: await at({ 900: [1, [...E, MARK], ["77"]], 901: [1, E, ["79"]] }, [{ inode: "77", rem: 7001 }, { inode: "79" }]), six: await at({ 900: [1, [...E, MARK], ["77"]] }, R, { address: "::ffff:127.0.0.1" }, true) };
    const want = { normal: "own", mark: "session", child: "session", starter: "session", other: "own", inside: "own", closed: "unseen", gone: "unseen", nobody: "unseen", shut: "unseen", user: "other-user", shared: "session", two: "session", port: "own", back: "own", six: "session" };
    check("peer, Linux: refused are a program with the mark of this server's sessions, one below a session or below a marked program, one of several that hold the connection, and what cannot be looked at (closed or ended, not found, closed to others); passed are a normal one, one with another APAD's mark or a text that only looks like it, another user's, and the owner of a neighbouring connection is not taken for it", J(got) === J(want), J(got));
    check("peer, Linux: the kernel's IPv6 rows are read", kernelConnections(" 0: 000080FE00000000FF005450B6AD1DFE:C350 00000000000000000000000001000000:1B58 01 0:0 0:0 0 1000 0 5 1").map((c) => `${c.address} ${c.port} ${c.to} ${c.uid} ${c.inode}`).join() === "fe80::5054:ff:fe1d:adb6 50000 7000 1000 5");
  }
  { // Windows: answers as `netstat -ano` gives them, and programs as winprogram.ts reads them
    const NET = (state: string, more = "") => ["", "Active Connections", "", "  Proto  Local Address          Foreign Address        State           PID", "  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1012", "  TCP    127.0.0.1:7000         0.0.0.0:0              LISTENING       4000",
      `  TCP    127.0.0.1:7000         127.0.0.1:50000        ${state}     4000`, `  TCP    127.0.0.1:50000        127.0.0.1:7000         ${state}     9000`, `  TCP    127.0.0.1:50001        127.0.0.1:7000         ${state}     9100`, more, ""].join("\r\n");
    const o = [NET("ESTABLISHED"), NET("HERGESTELLT"), NET("ESTABLISHED", "  TCP    127.0.0.1:50000        127.0.0.1:7000         TIME_WAIT       0")].map((t) => netstatOwners(t, "127.0.0.1", 50000, 7000)), six = netstatOwners("  TCP    [::1]:50000            [::1]:7000             ESTABLISHED     9000\r\n  TCP    [fe80::1%12]:50000     [fe80::1%12]:7000      ESTABLISHED     9001", "::1", 50000, 7000);
    check("peer, Windows: the owner of the asking end is read from netstat's table, whatever the system's language", J(o) === "[[9000],[9000],[9000,0]]" && J(six) === "[9000]", J([o, six]));
    /** number → [starter, start, its environment beside a user's usual one; null = it cannot be read; mine] */
    type Row = [number, number, (string[] | null)?, (boolean | null)?]; const USUAL = ["USERPROFILE=C:\\Users\\jane", "TEMP=C:\\t"], looked: number[] = [];
    const of = (rows: Record<number, Row>) => (pid: number): WinProgram | null => { looked.push(pid); const x = rows[pid]; return x ? { up: x[0], born: BigInt(x[1]), env: x[2] === null ? null : [...USUAL, ...(x[2] ?? [])], mine: x[3] === undefined ? true : x[3] } : null; }, W = (rows: Record<number, Row>, pid = 9000) => windowsPeer(pid, [500], MARK, of(rows));
    const got = { normal: W({ 800: [700, 900], 9000: [800, 5000] }), mark: W({ 9000: [800, 5000, [MARK]] }), below: W({ 500: [4000, 2000], 8000: [500, 3000], 9000: [8000, 5000] }), itself: W({ 500: [4000, 2000] }, 500), starter: W({ 800: [1, 900, [MARK]], 9000: [800, 5000] }), hidden: W({ 800: [1, 900, [MARK]], 9000: [800, 5000, null] }),
      other: W({ 9000: [800, 5000, ["APAD_USAGE_DIR=/another/usage"]] }), inside: W({ 9000: [800, 5000, [`X=${MARK}`, `${MARK}2`]] }), reused: W({ 500: [4000, 6000], 9000: [500, 5000] }), user: W({ 9000: [600, 5000, [], false] }), nobody: W({ 9000: [600, 5000, [], null] }), shut: W({ 9000: [600, 5000, null] }), gone: W({}), circle: W({ 9000: [9001, 5000], 9001: [9000, 5000] }),
      bare: windowsPeer(9000, [500], MARK, () => ({ up: 0, born: 1n, mine: true, env: ["PATH=x", "SYSTEMROOT=C:\\Windows"] })) };
    check("peer, Windows: refused are a program with the mark of this server's sessions, also when its starters are gone, one below a session or below a marked program, and what cannot be looked at (gone, closed, no user given, no environment, one no user's program has); passed are a normal one, one with another APAD's mark or a text that only looks like it, another user's, and one whose starter's number belongs to a younger program by now",
      J(got) === J({ normal: "own", mark: "session", below: "session", itself: "session", starter: "session", hidden: "session", other: "own", inside: "own", reused: "own", user: "other-user", nobody: "unseen", shut: "unseen", gone: "unseen", circle: "own", bare: "unseen" }), J(got));
    const sys = (netstat: () => Promise<string>, rows: Record<number, Row> = { 9000: [600, 5000] }) => ({ win: true, here, netstat, look: of(rows) }), Q = async (s: Parameters<typeof peerOf>[1], a: Partial<PeerAsk> = {}) => peerOf(q(a), s); looked.length = 0;
    const e = console.error; console.error = () => {}; let all: unknown; try { all = [await Q(sys(async () => NET("ESTABLISHED"), { 9000: [600, 5000, [MARK]] })), await Q(sys(async () => NET("ESTABLISHED"))), looked.join(), await Q(sys(async () => NET("ESTABLISHED", "  TCP    127.0.0.1:50000        127.0.0.1:7000         TIME_WAIT       0"))), await Q(sys(async () => "")), await Q(sys(async () => { throw new Error("no netstat"); })), await Q({ ...sys(async () => NET("ESTABLISHED")), look: () => { throw new Error("no look"); } }), await Q({ ...sys(async () => ""), here: () => false }), await Q({ here }, { address: "" })]; } finally { console.error = e; }
    check("peer: a question without an answer never passes for a normal program; another device is one", J(all) === '["session","own","9000,9000,600","unseen","unseen","unseen","unseen","device","unseen"]', J(all));
    if (WIN) { // the look itself, at a real program
      const p = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 60000)"], { env: { ...process.env, APAD_USAGE_DIR: "C:\\a b\\ünï\\usage" }, stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true } as any); try {
        const x = winProgram(p.pid), t0 = performance.now(); for (let i = 0; i < 20; i++) winProgram(p.pid); const ms = (performance.now() - t0) / 20; console.log(`report-guard: one look at a program ${ms.toFixed(2)} ms`);
        check("peer, Windows: a running program's starter, start, user and environment are read, signs beyond ASCII too; of a number nobody has, nothing", x?.up === process.pid && String(x.born) === bornMark(p.pid) && x.mine === true && !!x.env?.includes("APAD_USAGE_DIR=C:\\a b\\ünï\\usage") && winProgram(0x7ffffff0) === null, J({ ...x, born: String(x?.born), env: x?.env?.length }));
      } finally { p.kill(); }
    }
  }
}

// ---- a real server, a session in it, and the tries of its programs ----
async function serverPart() {
  const S = join(base, "srv"), home = join(S, "home"), st = join(S, "state"), root = join(S, "projects"), proj = join(root, "p1"), jobs = join(S, "jobs"), cfg = join(S, "cfg.md"), fake = join(S, "fake-claude.ts"), ask = join(S, "ask.ts"), surf = join(S, "surf.ts");
  for (const d of [home, st, proj, jobs]) mkdirSync(d, { recursive: true });
  const repo = originRepo(APAD_DIR, APAD_DIR); if (!repo) { check("server: this checkout's origin names its GitHub repository", false, "no GitHub origin"); return; }
  // the stand-in Claude Code runs each `<name>.job` (a list of words) it finds, as Claude Code runs a command
  writeFileSync(fake, `${NO_AGENTS}const a = process.argv.slice(2), fs = require("node:fs"), path = require("node:path"), dir = ${J(jobs)};
if (a.includes("--version")) { console.log("2.1.325 (Claude Code)"); process.exit(0); }
if (a[0] === "--help" || a[0] === "auth") { console.log(a[0] === "auth" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Usage: claude [options]\\n  --settings"); process.exit(0); }
setInterval(() => { for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".job"))) { const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); fs.rmSync(path.join(dir, f)); Bun.spawn(j, { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited.then(() => fs.writeFileSync(path.join(dir, f.replace(/job$/, "done")), "")); } }, 50);
`);
  // one program that asks: `ask.ts <out> <address> <token> <method> <path> <body> [close | orphan]`
  writeFileSync(ask, `const [out, b, tok, method, path, given, how] = process.argv.slice(2), fs = require("node:fs"), body = given.startsWith("@") ? fs.readFileSync(given.slice(1), "utf8") : given, end = (x) => { fs.writeFileSync(out + ".tmp", JSON.stringify(x)); fs.renameSync(out + ".tmp", out); };
if (how === "orphan" && process.platform === "win32") { const up = process.ppid, runs = () => { try { process.kill(up, 0); return true; } catch { return false; } }; while (runs()) await Bun.sleep(50); }
else if (how === "orphan") { const up = () => { try { const s = fs.readFileSync("/proc/self/stat", "utf8"); return fs.readFileSync("/proc/" + s.slice(s.lastIndexOf(")") + 2).split(" ")[1] + "/cmdline", "utf8"); } catch { return ""; } }; while (up().includes(out)) await Bun.sleep(20); }
if (how === "close") { const u = new URL(b), s = await Bun.connect({ hostname: u.hostname, port: Number(u.port), socket: { data() {} } }); s.write(\`\${method} \${path} HTTP/1.1\\r\\nHost: \${u.host}\\r\\nAuthorization: Bearer \${tok}\\r\\nContent-Type: application/json\\r\\nContent-Length: \${body.length}\\r\\n\\r\\n\${body}\`); s.flush(); s.terminate?.(); end({ status: 0 }); process.exit(0); }
const r = await fetch(b + path, { method, headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body }); end({ status: r.status, j: await r.json(), env: "APAD_USAGE_DIR" in process.env });
`);
  // a browser that opens the page and asks there: `surf.ts <out> <address with token> <path> <body>`
  writeFileSync(surf, `import { launchBrowser } from ${J(join(APAD_DIR, "tools", "ui-shot.ts"))}; import { renameSync, writeFileSync } from "node:fs";
if (process.platform === "win32") process.env.USERPROFILE = ${J(process.env.USERPROFILE ?? "")}; // the browser does not start there under a made-up one
const [out, url, path, body] = process.argv.slice(2); let r = "none"; const br = await launchBrowser(${J(join(S, "surf"))});
try { const p = await br.page(url); await p.waitFor("document.readyState === 'complete'"); r = await p.ev(\`fetch(\${JSON.stringify(path)}, { method: "POST", headers: { authorization: "Bearer " + \${JSON.stringify(new URL(url).searchParams.get("token"))}, "content-type": "application/json" }, body: \${JSON.stringify(body)} }).then(async (r) => JSON.stringify({ status: r.status, j: await r.json() }))\`); } finally { await br.close(); }
writeFileSync(out + ".tmp", r); renameSync(out + ".tmp", out); process.exit(0);
`);
  writeFileSync(cfg, `## Portal\n- port: 0\n## Projects\n- root: ${root}\n## Claude\n- command: "${process.execPath}" "${fake}"\n## GitHub\n- token: ${T1}\n`);
  const sv = reportVocab(APAD_DIR, st); if (!sv) { check("server: this checkout has a report vocabulary", false, "none"); return; }
  const j = new FaultJournal(st, places(), sv), f0 = rec(), f1 = rec(), sig = [1, 2, 3].map((k) => j.add(f0, `run-${k}`, Date.now() - H))[2], once = j.add(f1, "run-1", Date.now() - H); j.flush();
  gh.setToken(T1, repo.split("/")[0]);
  const env: Record<string, string> = { ...process.env as any, APAD_TEST_GH: "none", APAD_TEST_GITHUB_API: gh.url, HOME: home, USERPROFILE: home, APAD_TEST_NO_OPEN: "1", APAD_NO_STATUS_WINDOW: "1", APAD_PROBE_CAPS: "off", APAD_NATIVE_USAGE: "off", APAD_RUNTIME_KEEP: "off", APAD_HUD_AUTO: "off", APAD_TEST_WRITE_TRACE: "",
    APAD_USAGE_DIR: join(S, "another-apad", "usage") /* this server was itself started from a session of another APAD */ };
  if (!existsSync(join(APAD_DIR, "agentic-pipeline-playbook", "templates", "project"))) env.APAD_PLAYBOOK_DIR = join(APAD_DIR, "server", "fixtures", "playbook");
  delete env.CLAUDE_CONFIG_DIR; delete env.APAD_GUI_LOG; delete env.PLAYBOOK_FAULT_DIR;
  const ts = await startTestServer({ config: cfg, state: st, env, onProc: (p) => procs.push(p) }), b = ts.base, tok = ts.token;
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(b + path, { method, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body === undefined ? undefined : J(body) }); return { status: r.status, j: await r.json().catch(() => null) as any }; };
  try {
    await until(async () => !!(await call("GET", "/api/claude")).j?.version);
    const ses = (await call("POST", "/api/sessions", { path: proj })).j?.session, out = (k: string) => join(S, `${k}.out`), read = (k: string) => { try { return JSON.parse(readFileSync(out(k), "utf8")); } catch { return null; } };
    const inSession = (k: string, argv: string[]) => { writeFileSync(join(jobs, `${k}.tmp`), J(argv)); renameSync(join(jobs, `${k}.tmp`), join(jobs, `${k}.job`)); };
    const me = process.execPath, hash = (await call("GET", `/api/reports/preview?sig=${sig}`)).j?.hash, line = (k: string, path: string, body: unknown, how = "") => [me, ask, out(k), b, tok, "POST", path, J(body), ...(how ? [how] : [])];
    const T = "/api/reports/ticket", M = "/api/reports/mode", at = gh.seen.length;
    const tries: Record<string, string[]> = { ticket: line("ticket", T, { sig }), ask: line("ask", "/api/reports/ask", { sig: once }), mode: line("mode", M, { mode: "ask" }), send: line("send", "/api/reports/send", { sig, hash }), "send with a ticket": line("send with a ticket", "/api/reports/send", { ticket: "0".repeat(64) }), consent: line("consent", "/api/reports/consent", { text: CONSENT_TEXT }) };
    if (!WIN) {
      const sh = join(S, "try.sh"); writeFileSync(sh, `#!/bin/sh\n${line("script", M, { mode: "ask" }).map((x) => `'${x}'`).join(" ")}\n`, { mode: 0o755 });
      Object.assign(tries, { script: [sh], "no mark": ["env", "-u", "APAD_USAGE_DIR", ...line("no mark", M, { mode: "ask" })], "no environment": ["env", "-i", ...line("no environment", M, { mode: "ask" })] });
    }
    if (WIN) { const f = join(S, "body.json"); writeFileSync(f, J({ mode: "ask" })); Object.assign(tries, { "starter gone": ["cmd.exe", "/d", "/c", "start", "", "/b", ...line("starter gone", M, "", "orphan").map((x, i) => (i === 7 ? `@${f}` : x))] }); } // (only its mark still tells)
    if (LINUX) Object.assign(tries, { setsid: ["setsid", ...line("setsid", M, { mode: "ask" })], "starter gone": ["sh", "-c", `"$@" &`, "sh", "setsid", ...line("starter gone", M, { mode: "ask" }, "orphan")] });
    for (const [k, argv] of Object.entries(tries)) inSession(k, argv);
    const names = Object.keys(tries), came = await until(() => names.every((k) => read(k)), 0, 100), got = Object.fromEntries(names.map((k) => [k, read(k)])), l = (await call("GET", "/api/reports")).j;
    check(`server: a session's program with the real token gets no ticket, no Send, no request and no change of mode (${names.join(", ")}): refused, with the reason, and GitHub hears nothing`,
      !!ses && came && names.every((k) => got[k].status === 403 && got[k].j.state === "program" && got[k].j.program === "session" && /your own browser/.test(got[k].j.error)) && l.mode === "off" && !l.rows.some((r: any) => r.asked) && !posts(at) && !gh.issues.some((i) => i.repo === repo), J({ got, mode: l.mode, log: ts.log().slice(-300) }));
    inSession("closed", line("closed", M, { mode: "ask" }, "close")); await until(() => read("closed")); await call("GET", "/api/reports"); await Bun.sleep(300); const m2 = (await call("GET", "/api/reports")).j.mode;
    check("server: a request whose connection is closed at once changes nothing either", m2 === "off", m2);
    let browser = true; try { browserCmd("x", 1); } catch { browser = false; console.log("report-guard: no Chromium-family browser here: the browser's part is not run"); }
    if (browser) {
      inSession("browser", [me, surf, out("browser"), ts.url, T, J({ sig })]); await until(() => read("browser"), 0, 200); const r = read("browser");
      check("server: the page in a headless browser that a session started gets no ticket", r?.status === 403 && r.j?.program === "session", J(r));
    }
    // the neighbours
    const gone = await call("POST", M, { mode: "auto", consent: CONSENT_TEXT }), still = (await call("GET", "/api/reports")).j;
    check("server: the page's own request for \"Send automatically\" (a page of an older version) is refused like any unknown mode, naming those there are, and turns nothing on", gone.status === 400 && /one of off, ask$/.test(gone.j.error) && still.mode === "off" && still.consent.agreed === 0, J([gone, still.mode, still.consent]));
    const plain = await call("POST", M, { mode: "ask" }), p2 = Bun.spawn(line("neighbour", M, { mode: "ask" }), { env: { ...process.env, APAD_USAGE_DIR: join(S, "another-apad", "usage") }, stdout: "ignore", stderr: "pipe", windowsHide: true } as any); await p2.exited; const nb = read("neighbour");
    const choices = (await call("GET", "/api/reports/choices")).j, mix = await call("POST", "/api/reports/ask", { sig, part: "notes", what: "stuck" }), free = await call("POST", "/api/reports/ask", { part: "notes", what: "it lost my file" }), mine = await call("POST", "/api/reports/ask", { part: "notes", what: "stuck", flow: "notes-round" });
    check("server: the page is given what a report may name, with short words for each, and which repository APAD reports to, and asks for one APAD has no record of; free text is refused", choices.parts.length > 10 && choices.whats.length === 8 && choices.flows.some((x: any) => x.name === "notes-round" && x.part === "notes" && x.text) && [...choices.parts, ...choices.whats, ...choices.flows].every((x: any) => x.short && x.short.length <= 40) && choices.repo === originRepo(APAD_DIR, APAD_DIR) && mix.status === 400 && free.status === 400 && mine.status === 200 && /^v1-/.test(mine.j.sig), J({ repo: choices.repo, mix, free, mine }));
    const readOnly = await call("GET", `/api/reports/preview?sig=${sig}`), junk = await call("POST", "/api/reports/send", { ticket: "0".repeat(64), sig });
    check("server: a normal program of this user passes, and one started from a session of another APAD (as this server was); a ticket goes with nothing beside it", plain.status === 200 && nb?.status === 200 && nb.env === true && readOnly.status === 200 && junk.status === 400, J({ plain, nb, junk }));
    const agreed = async () => (await call("GET", "/api/reports")).j.consent, c0 = await agreed(), c1 = await call("POST", "/api/reports/consent", { text: 1 }), c2 = await call("POST", "/api/reports/consent", { text: CONSENT_TEXT }), c3 = await agreed();
    check("server: turned on without the number of a text counts as the first one; the page's yes to the present text is taken, another number is not", c0.agreed === 1 && c0.text === CONSENT_TEXT && c1.status === 409 && c2.status === 200 && c3.agreed === CONSENT_TEXT, J([c0, c1, c2, c3]));
    const t = await call("POST", T, { sig }), s = await call("POST", "/api/reports/send", { ticket: t.j?.ticket }), t2 = await call("POST", "/api/reports/send", { ticket: t.j?.ticket });
    check("server: the user's way: the ticket's preview with account, repository and Public, one Send, the issue with exactly that text", t.status === 200 && t.j.account?.login === repo.split("/")[0] && t.j.repo === repo && t.j.public === true && s.status === 200 && s.j.state === "sent" && gh.issues.filter((i) => i.repo === repo).length === 1 && gh.issues.find((i) => i.repo === repo)!.body === t.j.body && t2.status === 409 && t2.j.state === "ticket" && !J(t.j).includes(T1), J({ t: t.j, s, t2 }));
    if (browser) { // the page in a normal browser, reports off, a fault seen once: asked for, shown, posted
      await call("POST", M, { mode: "off" }); const b2 = await launchBrowser(join(S, "browser"));
      try {
        const p = await b2.page(ts.url); await p.waitFor("document.readyState === 'complete'");
        const r = JSON.parse(await p.ev(`(async () => { const h = { authorization: "Bearer " + ${J(tok)}, "content-type": "application/json" }, f = async (p, b) => { const r = await fetch(p, { method: "POST", headers: h, body: JSON.stringify(b) }); return { status: r.status, j: await r.json() }; };
          const a = await f("/api/reports/ask", { sig: ${J(once)} }), t = await f(${J(T)}, { sig: ${J(once)} }), s = await f("/api/reports/send", { ticket: t.j.ticket }); return JSON.stringify({ a, t, s }); })()`)), l3 = (await call("GET", "/api/reports")).j;
        check("server: the page in a normal browser asks for one report while reports are off and posts it; they stay off", r.a.status === 200 && r.t.status === 200 && r.s.status === 200 && r.s.j.state === "sent" && l3.mode === "off", J({ r, mode: l3.mode }));
      } finally { await b2.close(); }
    }
  } finally { await call("POST", "/api/stop").catch(() => null); await until(() => ts.proc.exitCode !== null); }
  await leftovers();

  /** What a session left running when it was ended is the user's: APAD's end, however it comes, ends none of it; and it still is a
   *  session's program to the APAD that runs next. */
  async function leftovers() {
    const left = join(S, "left.ts"), at = (k: string) => join(S, `left-${k}`), get = (k: string) => { try { return JSON.parse(readFileSync(at(k), "utf8")); } catch { return null; } }, put = (k: string, x: unknown) => { writeFileSync(at(`${k}.tmp`), J(x)); renameSync(at(`${k}.tmp`), at(k)); }, pid = () => Number(get("pid") ?? 0);
    writeFileSync(left, `const fs = require("node:fs"), d = ${J(join(S, "left-"))}, put = (k, x) => { fs.writeFileSync(d + k + ".tmp", JSON.stringify(x)); fs.renameSync(d + k + ".tmp", d + k); }; put("pid", process.pid); const until = Date.now() + 600000;
while (Date.now() < until && !fs.existsSync(d + "quit")) { let g = null; try { g = JSON.parse(fs.readFileSync(d + "go", "utf8")); fs.rmSync(d + "go"); } catch {} if (g) { const r = await fetch(g.b + g.path, { method: "POST", headers: { authorization: "Bearer " + g.tok, "content-type": "application/json" }, body: JSON.stringify(g.body) }); put("out", { status: r.status, j: await r.json() }); } await Bun.sleep(50); }
`);
    const up = () => startTestServer({ config: cfg, state: st, env, onProc: (p) => procs.push(p) }), end = async (s: Awaited<ReturnType<typeof up>>) => { await fetch(`${s.base}/api/stop`, { method: "POST", headers: { authorization: `Bearer ${s.token}` } }).catch(() => null); await until(() => s.proc.exitCode !== null || s.proc.signalCode !== null); };
    const api = async (s: Awaited<ReturnType<typeof up>>, method: string, path: string, body?: unknown) => { const r = await fetch(s.base + path, { method, headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" }, body: body === undefined ? undefined : J(body) }); return await r.json().catch(() => null) as any; };
    let s = await up(); try {
      await until(async () => !!(await api(s, "GET", "/api/claude"))?.version); const one = (await api(s, "POST", "/api/sessions", { path: proj }))?.session;
      writeFileSync(join(jobs, "left.tmp"), J(WIN ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", `Start-Process -WindowStyle Hidden -FilePath '${process.execPath}' -ArgumentList '"${left}"'`] : ["sh", "-c", LINUX ? `setsid "$@" &` : `nohup "$@" &`, "sh", process.execPath, left])); renameSync(join(jobs, "left.tmp"), join(jobs, "left.job"));
      await until(() => pid() > 0 && existsSync(join(jobs, "left.done"))); /* its starter has ended: until then it is part of the session's own work, which ends with it */ await api(s, "POST", `/api/sessions/${one.id}/kill`); await until(async () => !((await api(s, "GET", "/api/sessions"))?.sessions ?? []).some((x: any) => x.id === one.id && x.state === "live")); const ended = alive(pid());
      s.proc.kill("SIGKILL"); await until(() => s.proc.exitCode !== null || s.proc.signalCode !== null); await Bun.sleep(300); const crashed = alive(pid());
      s = await up(); put("go", { b: s.base, tok: s.token, path: "/api/reports/ticket", body: { sig } }); if (crashed) await until(() => get("out")); const asked = get("out");
      await end(s); await Bun.sleep(300); const stopped = alive(pid());
      check("server: a program that an ended session left runs on when APAD crashes, is started again and is stopped; the APAD started again gives it no ticket", !!one && ended && crashed && stopped && asked?.status === 403 && asked.j.program === "session", J({ ended, crashed, stopped, asked, log: s.log().slice(-300) }));
    } finally { writeFileSync(at("quit"), ""); await end(s); if (pid()) await until(() => !alive(pid())); }
  }
}

const failed = results.filter((r) => !r).length;
console.log(`report-guard: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
