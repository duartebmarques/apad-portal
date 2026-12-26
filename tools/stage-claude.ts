// The stand-in for Claude Code on the stage of tools/two-devices.ts. It names a current version, so APAD gives it every
// hook; at a session's start it runs the SessionStart hooks of its --settings as Claude Code does (code.claude.com/docs/en/hooks:
// matcher on startup or resume, JSON on standard input, the hook's own time limit), only then takes the first prompt, and
// writes what it was handed into the device's log. It answers no prompt. Only imported: its arguments are Claude Code's,
// so it must not take --help for itself (tools/help.ts).
import { appendFileSync } from "node:fs";
import { killAll } from "../server/os";

const VERSION = "2.1.358 (Claude Code)";
const HELP = "Commands:\n  auth\nOptions:\n  --settings\n  --session-id\n  -r, --resume\n  -c, --continue\n  --append-system-prompt[-file]\n  --allowedTools\n  --disallowedTools";

export function standIn(log: string): void {
  const a = process.argv.slice(2);
  if (a.includes("--version")) console.log(VERSION);
  else if (a.includes("--help")) console.log(HELP);
  else if (!a.includes("--settings")) console.log('{"loggedIn":true}'); // auth status
  else void session(a, log);
}

async function session(a: string[], log: string): Promise<void> {
  const after = (opt: string) => (a.includes(opt) ? a[a.indexOf(opt) + 1] : undefined);
  const sid = after("--session-id") ?? after("--resume") ?? crypto.randomUUID(), source = a.includes("--resume") || a.includes("--continue") ? "resume" : "startup";
  const note = (text: string) => appendFileSync(log, `${new Date().toISOString()} ${sid.slice(0, 8)} ${text}\n`);
  // what is typed while a hook runs is kept and sent after it, as Claude Code does
  let ready = false, first: { text: string; at: string } | null = null, sent = false, typed = "";
  const send = () => { if (!ready || !first || sent) return; sent = true; note(`first prompt (typed ${first.at}): ${JSON.stringify(first.text)}`); console.log("The first prompt went out. This stand-in answers nothing."); };
  const take = (text: string) => { const t = text.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]|[\x00-\x1f\x7f]/g, "").trim(); if (t) { first ??= { text: t, at: new Date().toISOString() }; send(); } };
  process.stdin.on("data", (d) => { const lines = (typed + d.toString()).split(/[\r\n]+/); typed = lines.pop()!; lines.forEach(take); });
  if (!a[0].startsWith("-")) take(a[0]); // an opening message given with the start
  setInterval(() => {}, 1e6); // stays until APAD ends the session
  const settings = JSON.parse(after("--settings")!);
  note(`started (${source})`);
  console.log("Stand-in for Claude Code. Type the first prompt and press Enter.");
  const context: string[] = [], begun = Date.now();
  const hooks = ((settings.hooks?.SessionStart ?? []) as { matcher?: string; hooks: { type: string; command: string; timeout?: number }[] }[])
    .filter((g) => !g.matcher || g.matcher === "*" || new RegExp(`^(?:${g.matcher})$`).test(source)).flatMap((g) => g.hooks).filter((h) => h.type === "command");
  await Promise.all(hooks.map(async (h) => {
    const argv = process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-Command", h.command] : ["/bin/sh", "-c", h.command];
    const p = Bun.spawn(argv, { stdin: Buffer.from(JSON.stringify({ session_id: sid, cwd: process.cwd(), hook_event_name: "SessionStart", source })), stdout: "pipe", stderr: "pipe", windowsHide: true } as any);
    let late = false; const timer = setTimeout(() => { late = true; killAll(p.pid); }, (h.timeout ?? 600) * 1000);
    const [out, err, code] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]);
    clearTimeout(timer);
    note(`hook ended after ${((Date.now() - begun) / 1000).toFixed(2)} s, ${late ? "ended at its time limit" : `exit ${code}`}${err.trim() ? `, stderr ${JSON.stringify(err.trim())}` : ""}`);
    if (late || code !== 0 || !out.trim()) return;
    try { const c = JSON.parse(out).hookSpecificOutput?.additionalContext; if (c) context.push(c); } catch { context.push(out.trim()); }
  }));
  note(hooks.length ? `held ${((Date.now() - begun) / 1000).toFixed(2)} s by ${hooks.length} SessionStart hook(s)` : "no SessionStart hook: not held");
  note(`additionalContext: ${context.length ? JSON.stringify(context.join("\n")) : "none"}`);
  note(`additional directories: ${settings.permissions?.additionalDirectories?.join(", ") || "none"}`);
  ready = true; send();
}
