// D123 Problem reports: the page's requests (`/api/reports…`, behind the portal's token like every request).
//  read      GET /api/reports (the list), GET …/preview (the text; no request to GitHub, no ticket),
//            GET …/choices (what a report the user asks for may name)
//  the yes   POST …/ask, …/ticket, …/send, …/mode and …/consent (D123 e, l): what leads to a public post, so the program that asks is looked
//            at first (os.ts peerOf). The token alone proves nothing: every program of this user can read it. One that a
//            session of this server started is refused, and so is one that cannot be looked at. Another device, or another
//            user's program, is judged by its token and the ticket alone.
//            POST …/request {id, act: same|none|close}: the user's word on a session's request (report-requests.ts), guarded as well
//  POST …/hint {session}: closes the line "Report a problem with APAD?" (reportend.ts)
//  POST …/dismiss: the user's "Not this one" and its undo; it never posts anything.
import type { Peer } from "./os";
import type { Requests } from "./report-requests";
import type { Reporter } from "./reports";

/** Why a program may not ask (the answer's `error`), by what is known of it. */
export const NOT_THE_PAGE: Partial<Record<Peer, string>> = {
  session: "Not done: this must be pressed in your own browser. This one was started by one of APAD's sessions. Close it, open it yourself and come back; or post the report on GitHub yourself.",
  unseen: "Not done: this must be pressed in your own browser, and APAD could not see whether it was. Try once more; or post the report on GitHub yourself.",
};
const GUARDED = ["/api/reports/ask", "/api/reports/ticket", "/api/reports/send", "/api/reports/mode", "/api/reports/consent", "/api/reports/request"];
export interface ReportsPage {
  reporter: Reporter; requests: Requests;
  /** an automatic round soon */
  kick: () => void;
  body: (req: Request) => Promise<any>;
  json: (o: unknown, status?: number) => Response;
  /** whose program is behind this request */
  peer: () => Promise<Peer>;
}
export async function reportsApi(req: Request, url: URL, o: ReportsPage): Promise<Response> {
  const { reporter, json } = o, p = url.pathname, post = req.method === "POST";
  if (post && GUARDED.includes(p)) { const who = await o.peer(), no = NOT_THE_PAGE[who]; if (no) return json({ error: no, state: "program", program: who }, 403); }
  const no = (r: { status: number; error: string; state?: string }) => json({ error: r.error, ...(r.state ? { state: r.state } : {}) }, r.status);
  if (p === "/api/reports" && req.method === "GET") { const waiting = o.requests.view(); return json({ ...(await reporter.list()), requests: waiting, hints: o.requests.hints() }); }
  if (p === "/api/reports/preview" && req.method === "GET") { const r = reporter.preview(url.searchParams.get("sig") ?? "", url.searchParams.get("path") ?? undefined); /* S1: the path Send will take */ return r.ok ? json(r.preview) : no(r); }
  if (p === "/api/reports/choices" && req.method === "GET") return json(reporter.choices());
  if (p === "/api/reports/mode" && post) { const b = await o.body(req), r = reporter.setMode(b?.mode, b?.consent); if (r.ok && r.mode !== "off") o.kick(); return r.ok ? json(r) : no({ status: 400, error: r.error }); }
  if (p === "/api/reports/consent" && post) { const b = await o.body(req), r = reporter.agree(b?.text, b?.not); if (r.ok) o.kick(); return r.ok ? json({ ok: true }) : no(r); }
  if (p === "/api/reports/ask" && post) { const b = await o.body(req);
    if (b?.sig !== undefined && ["part", "what", "flow"].some((k) => b[k] !== undefined)) return json({ error: "sig: a problem in the list, or part and what for one that is not there, not both" }, 400);
    const r = b?.sig === undefined && b?.part !== undefined ? reporter.askNew(b.part, b.what, b.flow) : reporter.ask(b?.sig); return r.ok ? json({ sig: r.sig }) : no(r); }
  if (p === "/api/reports/ticket" && post) { const b = await o.body(req), r = await reporter.ticket(b?.sig, b?.path); return r.ok ? json(r.offer) : no(r); }
  if (p === "/api/reports/send" && post) {
    const b = await o.body(req);
    if (b?.sig !== undefined || b?.hash !== undefined || b?.path !== undefined) return json({ error: "ticket: it stands for the whole report, so nothing else may be given with it" }, 400);
    const r = await reporter.sendTicket(b?.ticket); o.requests.view(); // a request this settled is over: the other pages are told now
    return r.ok ? json({ state: r.state, text: r.text, ...(r.open ? { open: r.open } : {}) }) : no(r);
  }
  if (p === "/api/reports/request" && post) { const b = await o.body(req), r = o.requests.answer(b?.id, b?.act); return r.ok ? json(r) : no(r); }
  if (p === "/api/reports/hint" && post) { const b = await o.body(req); return json({ closed: o.requests.closeHint(b?.session) }); }
  if (p === "/api/reports/dismiss" && post) { const b = await o.body(req), r = await reporter.dismiss(b?.sig, b?.scope, b?.undo); o.requests.view(); return r.ok ? json({ state: r.state }) : no(r); }
  return json({ error: "not found" }, 404);
}
