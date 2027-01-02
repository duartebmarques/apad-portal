// D131 What a session is doing: working, waiting for an answer, or finished. Claude Code's own hooks say it, never the
// terminal's text: each writes one small mark, <usage dir>/<id>.turn, and the server reads it (server/sessions.ts).
// Written by cutoffhook.ts (a prompt sent, a tool done), donehook.ts (the turn ended) and turnhook.ts (the rest).
// The mark also holds the words of what is asked. They are private: this file (only the owner may read it) and the signed-in
// pages of this APAD, nowhere else; no message of a hook or the server may carry them, and an ended session's mark has none.
import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { writeAtomic } from "./atomic";

/** work = Claude works · ask = it waits for an answer (what: a permission, a question, a plan) · done = its turn ended by
 *  itself (what: "error" = an error of the service ended it) · idle = the user stopped it, so nobody has to be told */
export type TurnState = "work" | "ask" | "done" | "idle";
export type TurnWhat = "permission" | "question" | "plan" | "error";
/** Why the service ended a turn, in Claude Code's own words (`StopFailure`, field `error`). */
export const TURN_ERRORS = ["rate_limit", "authentication_failed", "oauth_org_not_allowed", "account_on_hold", "billing_error", "invalid_request", "model_not_found", "server_error", "max_output_tokens", "cloud_credential_error", "unknown"] as const;
export type TurnError = (typeof TURN_ERRORS)[number];
export interface Turn {
  s: TurnState; /** when the hook said it last */ at: number; what?: TurnWhat;
  /** the tool asked about, and the agent that asks ("" = the session itself) */ tool?: string; agent?: string;
  /** when it began to ask; when the turn began: its prompt, else the first that was heard of it */ since?: number; from?: number;
  /** what is asked, one text for each question; a finished turn: the question it ended with */ text?: string[];
  /** the answers to pick, for each question */ choices?: string[][]; /** `text` is not all of it */ cut?: true;
  error?: TurnError;
  /** the limit of the plan that Claude Code's own words name: "session", "weekly" or a model; "none" = they say that it is not one */ plan?: string;
  /** the turn itself is over; only teammates are listed as running, and whether an idle one is listed so is not known */ over?: true;
  /** a finished turn: how many programs (a command in the background, a watch) Claude left running beside it; most wake it when they end */ beside?: number;
  /** a finished turn: it was stopped because of what it asked while nobody was here (D146) */ halted?: true;
  /** the session ended: no hook that comes late writes any more */ closed?: true;
  /** an end that another hook may still hold back (endOf): the conversation's file, and its length when this was written */ log?: { file: string; from: number };
}
const STATES = ["work", "ask", "done", "idle"], WHATS = ["permission", "question", "plan", "error"];

/** Claude Code shows a warning that holds the session's start when its settings name a hook event it does not know, so the
 *  hooks are given only from the version on that knows all of them (`Interrupt` is the newest). Below it: no state shown. */
export const TURN_MIN = [2, 1, 335];
export function turnsKnown(version: string | null | undefined, least = TURN_MIN): boolean {
  const v = version?.match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number); if (!v) return false;
  const i = v.findIndex((n, k) => n !== least[k]); return i < 0 || v[i] > least[i];
}
/** The events turnhook.ts is run for (the others have a hook of APAD's already), with their matcher. */
export const TURN_EVENTS: [string, string?][] = [["PermissionRequest", "*"], ["Notification", "permission_prompt|elicitation_dialog|elicitation_url_dialog|elicitation_complete|elicitation_response"], ["PostToolUseFailure", "*"], ["SubagentStop"], ["Interrupt"], ["StopFailure"]];

const WHAT: Record<string, TurnWhat> = { AskUserQuestion: "question", ExitPlanMode: "plan" };
const str = (x: unknown) => (typeof x === "string" ? x.slice(0, 200) : "");

// ---- the words ----
const QUESTION_MAX = 2000, QUESTIONS_MAX = 4, CHOICE_MAX = 200, CHOICES_MAX = 4, WORDS_MAX = 300;
/** At most `max` signs, cut between two words where there is one near: half a key is not recognised as one (server/redact.ts). */
export function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  let i = max - 1; const least = i - Math.min(200, max / 2); while (i > least && !/\s/.test(s[i])) i--;
  return `${s.slice(0, i > least ? i : max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}
const words = (x: unknown) => (typeof x === "string" ? x.trim() : "");
const firstLine = (x: unknown) => cut(words(x).split(/[\r\n]/, 1)[0].trim(), WORDS_MAX);
/** A file as the user knows it: from the session's folder on, whole when it lies elsewhere. */
function fileName(file: unknown, cwd: unknown): string {
  const f = words(file), a = f.replace(/\\/g, "/"), d = words(cwd).replace(/\\/g, "/").replace(/\/+$/, "");
  return firstLine(d && a.startsWith(`${d}/`) ? a.slice(d.length + 1) : f);
}
type Asked = Pick<Turn, "text" | "choices" | "cut">;
/** What a dialog asks, by its tool's input; {} = that input has another shape than Claude Code documents. */
function askedBy(tool: string, input: Record<string, unknown>): Asked {
  const i = (input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {}) as Record<string, unknown>;
  if (tool === "AskUserQuestion") {
    const qs = Array.isArray(i.questions) ? i.questions : [], all = qs.slice(0, QUESTIONS_MAX).map((q) => words(q?.question));
    if (!all.length || all.some((q) => !q)) return {};
    const choices = qs.slice(0, QUESTIONS_MAX).map((q) => (Array.isArray(q.options) ? q.options : []).slice(0, CHOICES_MAX).map((o: any) => cut(words(o?.label), CHOICE_MAX)).filter(Boolean));
    return { text: all.map((q) => cut(q, QUESTION_MAX)), choices, ...(qs.length > QUESTIONS_MAX || all.some((q) => q.length > QUESTION_MAX) ? { cut: true } : {}) };
  }
  if (tool === "ExitPlanMode") { const h = firstLine(/^[ \t]{0,3}#{1,6}[ \t]+(.*)$/m.exec(words(i.plan))?.[1]).replace(/[ \t]*#*$/, "").replace(/[.:]$/, ""); return { text: [h ? `The session has a plan: ${h}. May it start?` : "The session has a plan. May it start?"] }; }
  const command = firstLine(i.description) || firstLine(i.command), file = fileName(i.file_path ?? i.notebook_path, input.cwd), url = firstLine(i.url);
  if (/^(Bash|PowerShell|Monitor)$/.test(tool) && command) return { text: [`May the session run a command? ${command}`] };
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(tool) && file) return { text: [`May the session change ${file}?`] };
  if (tool === "WebFetch" && url) return { text: [`May the session open ${url}?`] };
  return tool ? { text: [`May the session use ${tool}?`] } : {};
}
/** The last paragraph of an answer when it ends in a question mark. Whether the user has to answer it, nobody can tell. */
function lastQuestion(message: unknown): Asked {
  const m = words(message), p = m.slice(m.length - 20_000 < 0 ? 0 : m.length - 20_000).split(/\n[ \t\r]*\n/).pop()!.trim();
  return /[?？؟][\s*_`"'”’»)\]]{0,20}$/.test(p.slice(-40)) ? { text: [cut(p, QUESTION_MAX)], ...(p.length > QUESTION_MAX ? { cut: true } : {}) } : {};
}
/** Helpers that work on after the turn's end wake Claude when they are done: the session goes on working. Of a program beside it nobody can tell whether
 *  Claude waits for it (a long check) or it only runs (a test server): the turn is over, and the page says that something still runs. */
const running = (tasks: unknown, ...types: string[]) => Array.isArray(tasks) && tasks.some((t) => t?.status === "running" && types.includes(t.type));
/** All that still runs, of whatever kind: Claude Code gives the list to tell a session that is done from one that waits for work in the background. */
const programs = (tasks: unknown) => (Array.isArray(tasks) ? tasks.filter((t) => t?.status === "running").length : 0);

/** Which limit an error's message tells of. Documented (code.claude.com/docs/en/errors): "You've hit your session limit · resets 3:45pm", the same
 *  with weekly, Opus, Sonnet; "Server is temporarily limiting requests (not your usage limit)". Only that one word is kept, never the message. */
function planOf(message: unknown): Pick<Turn, "plan"> {
  const m = words(message).slice(0, 2000), hit = /\byou['’]ve hit your ([a-z]{1,20}) limit\b/i.exec(m) ?? /\byour ([a-z]{1,20}) limit resets\b/i.exec(m);
  return hit ? { plan: hit[1].toLowerCase() } : /\bnot your usage limit\b/i.test(m) ? { plan: "none" } : {};
}

/** What the page shows of a turn that was stopped so (D146). */
const HALTED = "It was stopped: you were away, and it asked for the same things again and again. Tell it how to go on.";
const HALTED_MANY = "It was stopped: you were away, and too many of the things it asked for had to be refused. Tell it how to go on.";
const ASKED: Record<string, string> = { permission: "The session needs your permission to go on.", question: "The session has a question for you. Open it to read it.", form: "A connected tool asks you something." };
const FAILED = { away: "Claude could not be reached. Open the session to try again.", sign: "Claude is not signed in any more. Menu, More, Sign-in.", account: "There is a problem with your Claude account. The session says which.", other: "The work stopped because of an error. The session says which.", plan: "Your plan's limit is reached. The session says when it resets." };
const WHY: Record<TurnError, string> = { server_error: FAILED.away, unknown: FAILED.away, rate_limit: FAILED.away, authentication_failed: FAILED.sign, oauth_org_not_allowed: FAILED.sign, cloud_credential_error: FAILED.sign,
  billing_error: FAILED.account, account_on_hold: FAILED.account, max_output_tokens: FAILED.other, invalid_request: FAILED.other, model_not_found: FAILED.other };
/** What a page shows below the session's title; null = nothing to say. */
export function turnText(t: Turn, limit: Limit | null = null): string[] | null {
  if (t.s === "ask") return t.text ?? [t.what === "permission" ? ASKED.permission : ASKED.question];
  if (t.what === "error") return limit?.reset ? ["The limit has reset. Open the session and tell it to go on."] : limit ? null : [t.plan && t.plan !== "none" ? FAILED.plan : WHY[t.error ?? "unknown"]];
  return t.s === "done" ? t.text ?? null : null;
}

/** A turn that ended because a limit of the plan is reached: `until` = when that resets; `reset` = when it had reset and Claude still gave no sign. */
export interface Limit { until: number; reset: number | null }
const NO_SIGN = 5 * 60e3;
/** Can a turn have ended at a limit of the plan? Claude Code's own words tell; without them `rate_limit` may be that or a short refusal by the service. */
export const mayBeLimit = (t: Turn | null): boolean => t?.what === "error" && t.plan !== "none" && (!!t.plan || t.error === "rate_limit");
/** `full` = the reset of the plan's limit that is reached, null = none is known (usage.ts). After the reset the numbers say nothing of it any more, so what was known (`before`) stays. */
export function limitOf(before: Limit | null, t: Turn, full: number | null, now: number): Limit | null {
  if (!mayBeLimit(t) || (full === null && !before)) return null;
  const until = Math.max(full ?? 0, before?.until ?? 0);
  return { until, reset: now >= until + NO_SIGN ? until + NO_SIGN : null };
}

/** A dialog refused elsewhere (Remote Control) has no event. Tools of one step begin together, so one that began this long after the question is of a
 *  later step: who asked goes on. The time also covers a hook that starts slowly. */
const LATER = 10_000;
/** A form of a connected tool: only a notification tells of it, and it names neither the tool nor who asks. */
const isForm = (t: Turn) => t.what === "question" && !t.tool;
/** Does the end of this tool say that what `cur` asks is over? */
function answers(cur: Turn, tool: string, agent: string, ms: unknown, now: number): boolean {
  // a form comes while its tool runs, so one that began after it is not the one. Not so for a sandboxed command's way to the network: that is a
  // permission, and `duration_ms` leaves out the wait for one, so the command that asked may look as if it had begun later
  if (!cur.tool) return isForm(cur) ? tool.startsWith("mcp__") && !(typeof ms === "number" && now - ms > (cur.since ?? cur.at)) : /^(Bash|PowerShell|Monitor)$/.test(tool);
  if ((cur.agent ?? "") !== agent) return false;
  return cur.tool === tool || (typeof ms === "number" && now - ms > (cur.since ?? cur.at) + LATER); // `duration_ms`: without the wait for a permission
}

/** The mark after a hook event, null = the one that is there stays. */
export function nextTurn(cur: Turn | null, event: string, input: Record<string, unknown>, now: number): Turn | null {
  if (cur?.closed) return null;
  const agent = str(input.agent_id), tool = str(input.tool_name), asks = cur?.s === "ask", from = asks || cur?.s === "work" ? cur!.from : now;
  switch (event) {
    case "UserPromptSubmit": return { s: "work", at: now, from: now };
    // a tool that ended answers the question it asked; another one running beside it does not, and an agent in the
    // background says nothing about the session's own turn
    case "PostToolUse": case "PostToolUseFailure": return asks ? answers(cur!, tool, agent, input.duration_ms, now) ? { s: "work", at: now, from } : null : agent || cur?.s === "work" ? null : { s: "work", at: now, from };
    case "SubagentStop": return asks && agent && cur!.agent === agent ? { s: "work", at: now, from } : null; // it asks no more; the session's own turn goes on or is woken
    case "PermissionRequest": return { s: "ask", at: now, what: WHAT[tool] ?? "permission", tool, agent, since: now, from, ...askedBy(tool, input) };
    // comes seconds after the dialog: says again what is asked (the answer to an earlier one may have cleared it), or tells of
    // one that has no event of its own: a connected tool's form, a sandboxed command's way to the network
    case "Notification": {
      const type = str(input.notification_type), form = type.startsWith("elicitation"), wasForm = !!cur && isForm(cur);
      if (type === "elicitation_response" || type === "elicitation_complete") return asks && wasForm ? { s: "work", at: now, from } : null;
      if (asks && form === wasForm) return { ...cur!, at: now };
      return { s: "ask", at: now, what: form ? "question" : "permission", tool: "", agent: "", since: now, from, text: [form ? cut(words(input.message), WORDS_MAX) || ASKED.form : ASKED.permission] };
    }
    case "Stop": {
      const wakes = running(input.background_tasks, "subagent", "workflow"), over = wakes ? {} : { over: true as const };
      if (wakes || running(input.background_tasks, "teammate")) return asks && cur!.agent ? (wakes === !cur!.over ? null : { ...cur!, at: now, over: undefined, ...over }) /* one of them still asks; the time is the end's, by which its sound is told from an earlier one */ : { s: "work", at: now, from, ...over };
      const beside = programs(input.background_tasks); return { s: "done", at: now, from, ...lastQuestion(input.last_assistant_message), ...(beside ? { beside } : {}) };
    }
    case "StopFailure": return { s: "done", at: now, what: "error", from, error: TURN_ERRORS.find((e) => e === input.error) ?? "unknown", ...planOf(input.last_assistant_message) };
    case "Interrupt": return cur?.halted ? null : { s: "idle", at: now };
    // D146, written by turnhook.ts in place of `PermissionRequest`: it was refused, so nobody is waited for; who asks is stopped with it (a helper: only that one)
    case "Refused": return asks || agent || cur?.s === "work" ? null : { s: "work", at: now, from };
    case "Halted": case "HaltedMany": return agent ? null : { s: "done", at: now, from: cur?.from ?? now, text: [event === "Halted" ? HALTED : HALTED_MANY], halted: true };
  }
  return null;
}

/** The hooks of one end run side by side, so the one that writes this mark cannot know whether another one (the playbook's look for servers left running)
 *  holds the end back and Claude goes on. Claude Code writes it into the conversation's file: what each hook answered as it answers, which may be before
 *  this mark, and a summary once all of them have. open = no summary yet. No page of Claude Code's documents these lines, so an end without them counts
 *  as one after `wait`: longer than the playbook's hook takes. */
export const HOOKS_MS = 15_000;
const LOG_MAX = 4 << 20, LOG_BACK = 256 << 10;
type Log = NonNullable<Turn["log"]>;
/** The whole lines of a conversation from `back` bytes before the mark on; `before` = written before it. null = it cannot be read. */
function talk(log: Log, back: number): { text: string; before: boolean }[] | null {
  let fd: number | null = null;
  try {
    fd = openSync(log.file, "r"); const start = Math.max(0, log.from - back), b = Buffer.alloc(Math.min(log.from - start + LOG_MAX, Math.max(0, fstatSync(fd).size - start))), n = readSync(fd, b, 0, b.length, start);
    const out: { text: string; before: boolean }[] = []; // the last one may be half written: left out; the first may be cut: no JSON
    for (let i = 0, e = b.indexOf(10); e >= 0 && e < n; i = e + 1, e = b.indexOf(10, i)) out.push({ text: b.toString("utf8", i, e), before: start + e < log.from });
    return out;
  } catch { return null; } finally { if (fd !== null) closeSync(fd); }
}
const parsed = (text: string): any => { try { return JSON.parse(text); } catch { return null; } };
const isSummary = (j: any) => j?.type === "system" && j.subtype === "stop_hook_summary";
/** A Stop hook held the end back: with `{"decision":"block"}` there are both lines, with exit code 2 only the second. */
const holds = (j: any) => (j?.type === "attachment" && j.attachment?.type === "hook_blocking_error" && j.attachment.hookEvent === "Stop")
  || (j?.type === "user" && j.isMeta === true && typeof j.message?.content === "string" && j.message.content.startsWith("Stop hook feedback:"));
/** Which versions of Claude Code write the summary, as far as this server has seen: `seen` do; `without` = an end of that version waited in vain, and where. */
export interface Summaries { seen: Set<string>; without: Map<string, Log> }
export const noSummaries = (): Summaries => ({ seen: new Set(), without: new Map() });

export function endOf(t: Turn, now: number, wait = HOOKS_MS, known = noSummaries()): "ended" | "held" | "open" {
  if (!t.log) return "ended";
  const lines = talk(t.log, LOG_BACK); if (!lines) return "ended";
  let held = false;
  for (const { text, before } of lines) {
    if (!/hook_blocking_error|stop_hook_summary|Stop hook feedback:|"assistant"/.test(text)) continue;
    const j = parsed(text), sum = isSummary(j);
    if (sum && typeof j.version === "string") known.seen.add(j.version);
    if (holds(j)) held = true;
    else if (before && (sum || j?.type === "assistant")) held = false; // what stands before it was about an earlier end
    else if (sum) return j.preventedContinuation !== true && (held || j.hookAdditionalContext?.length > 0) ? "held" : "ended";
  }
  let version: string | null = null; for (let i = lines.length - 1; i >= 0 && !version; i--) { const v = parsed(lines[i].text)?.version; if (typeof v === "string") version = v; }
  if (version && !known.seen.has(version)) {
    const vain = known.without.get(version), since = vain && talk(vain, 0); // the summary may have come after the wait: a hook that took longer
    if (since?.some((l) => l.text.includes("stop_hook_summary") && isSummary(parsed(l.text)))) known.seen.add(version);
    else if (since && !held) return "ended"; // a line that says it was held: its summary is waited for
  }
  if (Math.abs(now - t.at) <= wait) return "open";
  if (version && !held && !known.seen.has(version)) known.without.set(version, t.log);
  return "ended";
}

export const turnFile = (dir: string, id: string) => join(dir, `${id}.turn`);
const time = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
const texts = (x: unknown, max: number): string[] | undefined => (Array.isArray(x) && x.length <= max && x.every((v) => typeof v === "string") ? x.map((v) => cut(v, QUESTION_MAX)) : undefined);
/** A mark as it lies there; what is not known in it is left out. The words are as the hook had them: keys in them are hidden by who shows them. */
export function readTurn(file: string): Turn | null {
  try {
    const j = JSON.parse(readFileSync(file, "utf8"));
    if (!STATES.includes(j?.s) || !Number.isFinite(j.at)) return null;
    const text = texts(j.text, QUESTIONS_MAX), rows = Array.isArray(j.choices) && j.choices.length <= QUESTIONS_MAX ? j.choices.map((c: unknown) => texts(c, CHOICES_MAX)) : [undefined], t: Turn = { s: j.s, at: j.at, tool: str(j.tool), agent: str(j.agent) };
    if (WHATS.includes(j.what)) t.what = j.what; if (time(j.since) !== undefined) t.since = j.since; if (time(j.from) !== undefined) t.from = j.from; if (TURN_ERRORS.includes(j.error)) t.error = j.error; if (typeof j.plan === "string" && /^[a-z]{1,20}$/.test(j.plan)) t.plan = j.plan;
    if (text?.length) { t.text = text; if (rows.every(Boolean)) t.choices = rows; if (j.cut === true) t.cut = true; } if (j.over === true) t.over = true; if (Number.isInteger(j.beside) && j.beside > 0) t.beside = j.beside; if (j.halted === true) t.halted = true; if (j.closed === true) t.closed = true;
    if (typeof j.log?.file === "string" && Number.isInteger(j.log.from) && j.log.from >= 0) t.log = { file: j.log.file, from: j.log.from };
    return t;
  } catch { return null; }
}
/** A hook's whole part in it; a disk that is full or cannot be written is this computer's matter, never Claude Code's. Gives the time it wrote. */
export function markTurn(dir: string, id: string, event: string, stdin: string): number {
  let input: Record<string, unknown> = {}; try { const j = JSON.parse(stdin); if (j && typeof j === "object") input = j; } catch {}
  const f = turnFile(dir, id), now = Date.now(), seen = readTurn(f), held = seen?.s === "done" && !seen.closed && endOf(seen, now) === "held";
  const cur: Turn | null = held ? { s: "work", at: seen.at, from: seen.from } : seen; // that end was none: the same turn goes on
  const next = nextTurn(cur, event, input, now) ?? (held ? { ...cur!, at: now } : null); if (!next) return now;
  if (event === "Stop") {
    delete next.log;
    // an end that follows one held back counts at once: the playbook's hook lets it pass, and a hook that holds back every end must not hide the last
    if ((next.s === "done" || next.over) && input.stop_hook_active !== true && typeof input.transcript_path === "string") try { next.log = { file: input.transcript_path, from: statSync(input.transcript_path).size }; } catch {}
  }
  try { writeAtomic(f, JSON.stringify(next)); } catch {}
  return next.at;
}
/** The session ended, or did before this start: its mark stays (it says that a message reached Claude), the words in it go, also those of a hook
 *  that was stopped while it wrote. */
export function closeTurn(file: string): void {
  const t = readTurn(file), away = () => { try { rmSync(file, { force: true }); } catch {} };
  if (!t) away(); // nothing that can be read says anything
  else if (!t.closed) try { writeAtomic(file, JSON.stringify({ s: t.s, at: t.at, ...(t.what ? { what: t.what } : {}), closed: true })); } catch { away(); } // a full disk: no mark rather than the words
  try { for (const n of readdirSync(dirname(file))) if (n.startsWith(`${basename(file)}.`)) rmSync(join(dirname(file), n), { force: true }); } catch {}
}
/** The same for every mark in the folder. */
export function closeTurns(dir: string): void {
  let names: string[] = []; try { names = readdirSync(dir); } catch {}
  for (const n of new Set(names.map((x) => /^([A-Za-z0-9-]{1,64}\.turn)(\..*)?$/.exec(x)?.[1]))) if (n) closeTurn(join(dir, n));
}
