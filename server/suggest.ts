// D108 (b)-(d): the playbook's own local changes, when this copy may not push to the playbook's GitHub repository:
// sent as ONE suggestion (a pull request from the user's fork), only after the user has seen what goes and confirmed.
// Who may push is asked of GitHub (the repository's `permissions.push` for the GitHub sign-in on this computer), never
// read from a name. The token goes only into the Authorization header of API calls and into the GIT_CONFIG_* env of
// the one push (integrate.ts gitEnv) — never argv, a log, an answer or a session. The playbook's own hooks run on the
// push (APAD's leak guard, D66). Requests honour APAD_NO_FETCH; tests: APAD_TEST_GITHUB_API + APAD_TEST_GITHUB_BASE.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { api, reason, whoami } from "./github";
import type { Auth } from "./release";
import { gitEnv, parseRepoLink } from "./integrate";
import { redact } from "./redact";
import { limit, testSwitch } from "./testswitch";

/** The branch of the user's fork that carries the suggestion; one open suggestion per copy, updated in place. */
export const SUGGEST_BRANCH = "apad-suggestions";
export interface Upstream { owner: string; repo: string; branch: string }

async function g(pb: string, argv: string[], env?: Record<string, string>, timeout = 15000) {
  const p = Bun.spawn(["git", "-C", pb, ...argv], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: env ?? { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" }, windowsHide: true } as any);
  const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} }, limit(timeout));
  const [out, err, code] = await Promise.all([new Response(p.stdout as ReadableStream).text(), new Response(p.stderr as ReadableStream).text(), p.exited]);
  clearTimeout(t);
  return { code, out, err };
}

/** The GitHub repository and branch the playbook follows (its upstream), or null when that is not on GitHub. */
export async function upstreamOf(pb: string): Promise<Upstream | null> {
  const u = (await g(pb, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])).out.trim(); // origin/master
  const slash = u.indexOf("/"); if (slash < 1) return null;
  const remote = u.slice(0, slash), branch = u.slice(slash + 1);
  const url = (await g(pb, ["remote", "get-url", remote])).out.trim();
  const base = testSwitch("APAD_TEST_GITHUB_BASE");
  if (base && url.startsWith(base)) { const [owner, repo] = relative(base, url).split(sep).join("/").replace(/\.git$/, "").split("/"); return owner && repo ? { owner, repo, branch } : null; }
  const l = parseRepoLink(url);
  return "error" in l ? null : { owner: l.owner, repo: l.repo, branch };
}

export type Right = "yes" | "no" | "unknown";
const rightCache = new Map<string, { at: number; right: Right; why: string }>();
/** May this computer push to the playbook's GitHub repository? With a GitHub sign-in: GitHub's answer for that account.
 *  Without one: whether git's own sign-in is accepted for a push (a dry run, nothing is sent). Kept 10 minutes. */
export async function pushRight(pb: string, a: Auth | null, up: Upstream | null): Promise<{ right: Right; why: string }> {
  if (!up) return { right: "unknown", why: "The playbook's own version is not on GitHub." };
  const k = `${pb}\0${up.owner}/${up.repo}\0${a ? a.from : "-"}`, hit = rightCache.get(k);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit;
  const put = (right: Right, why = "") => { const x = { at: Date.now(), right, why }; if (right !== "unknown") rightCache.set(k, x); return x; };
  if (a) {
    const r = await api("GET", `/repos/${up.owner}/${up.repo}`, a);
    if (r.ok && r.status === 200) return put(r.json?.permissions?.push === true ? "yes" : "no");
    if (r.ok && r.status === 404) return put("no");
    return put("unknown", reason(r, `access to ${up.owner}/${up.repo}`));
  }
  if (process.env.APAD_NO_FETCH && !testSwitch("APAD_TEST_GITHUB_BASE")) return put("unknown", "Talking to GitHub is switched off (test run).");
  const d = await g(pb, ["push", "--dry-run", "--force", "--quiet", "--no-verify", "origin", `HEAD:refs/heads/${up.branch}`], { ...gitEnv(), GIT_ASKPASS: "", SSH_ASKPASS: "" }, 20000);
  return d.code === 0 ? put("yes") : put("no", "No GitHub sign-in on this computer can push to the playbook's repository.");
}

export interface Preview { upstream: Upstream | null; head: string; commits: { hash: string; subject: string }[]; authors: string[]; stat: string; dirty: number; signedIn: boolean; right: Right; why: string; open: string | null }
/** What a suggestion would carry: the commits not on GitHub and their combined change; uncommitted work is never sent. */
export async function preview(pb: string, a: Auth | null, state: string): Promise<Preview> {
  const up = await upstreamOf(pb);
  const rows = up ? (await g(pb, ["log", "--format=%h%x09%an <%ae>%x09%s", "@{u}..HEAD"])).out.split("\n").filter(Boolean).map((l) => l.split("\t")) : [];
  const commits = rows.map(([h, , s]) => ({ hash: h, subject: s ?? "" })), authors = [...new Set(rows.map(([, a]) => a))];
  const stat = up ? (await g(pb, ["diff", "--stat=100", "@{u}...HEAD"])).out.trimEnd() : ""; // three dots: only this computer's side (GitHub's newer versions are not part of it)
  const dirty = (await g(pb, ["status", "--porcelain"])).out.split("\n").filter(Boolean).length;
  const pr = await pushRight(pb, a, up), head = (await g(pb, ["rev-parse", "HEAD"])).out.trim();
  return { upstream: up, head, commits, authors, stat, dirty, signedIn: !!a, right: pr.right, why: pr.why, open: up ? await stillOpen(state, up, a) : null };
}

/** Only a GitHub pull request page is ever shown as a link (a stand-in's in a test run). */
const isPrUrl = (u: unknown): u is string => typeof u === "string" && (/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/pull\/\d+$/.test(u) || (!!testSwitch("APAD_TEST_GITHUB_API") && /^http:\/\/127\.0\.0\.1:\d+\/[^\s]+\/pull\/\d+$/.test(u)));
const sentFile = (state: string) => join(state, "playbook-suggestion.json");
/** The suggestion sent from here, while GitHub still has it open (a merged or closed one is forgotten). */
async function stillOpen(state: string, up: Upstream, a: Auth | null): Promise<string | null> {
  const s = loadSent(state); if (!s) return null;
  const n = /\/pull\/(\d+)$/.exec(s.url)?.[1]; if (!n || !a) return s.url;
  const r = await api("GET", `/repos/${up.owner}/${up.repo}/pulls/${n}`, a);
  if (r.ok && r.status === 200 && r.json?.state && r.json.state !== "open") { forgetSent(state); return null; }
  return s.url; // not known (offline, an error): still shown
}
export function forgetSent(state: string) { try { rmSync(sentFile(state), { force: true }); } catch {} }
export function loadSent(state: string): { url: string; at: number } | null { try { const j = JSON.parse(readFileSync(sentFile(state), "utf8")); return typeof j?.url === "string" ? j : null; } catch { return null; } }
function saveSent(state: string, v: { url: string; at: number }) { mkdirSync(state, { recursive: true }); const t = sentFile(state) + ".tmp"; writeFileSync(t, JSON.stringify(v), { mode: 0o600 }); renameSync(t, sentFile(state)); }

/** Fork (once), push the local commits to the fork's suggestion branch, open the pull request or update the open one. */
export async function send(pb: string, a: Auth | null, state: string, text: { title: string; body: string; head?: string }): Promise<{ ok: true; url: string; updated: boolean } | { ok: false; why: string }> {
  if (!a) return { ok: false, why: "Sending a suggestion needs a GitHub sign-in: enter a GitHub token in APAD menu → Sign-in & secrets." };
  const up = await upstreamOf(pb); if (!up) return { ok: false, why: "The playbook's own version is not on GitHub, so there is nowhere to send a suggestion." };
  const title = String(text.title ?? "").trim().slice(0, 200), body = String(text.body ?? "").trim().slice(0, 20000);
  if (!title) return { ok: false, why: "Give the suggestion a title." };
  if ((await g(pb, ["status", "--porcelain"])).out.trim()) return { ok: false, why: "The playbook has unsaved changes. Save them first (a playbook session does it), then send." };
  if (!Number((await g(pb, ["rev-list", "--count", "@{u}..HEAD"])).out.trim())) return { ok: false, why: "There are no changes saved here but not shared yet to suggest." };
  const head = (await g(pb, ["rev-parse", "HEAD"])).out.trim();
  if (text.head !== undefined && text.head !== head) return { ok: false, why: "The playbook's changes changed since this list was shown. Close and open the dialog again to see what would go." }; // only what the user saw
  const me = await whoami(a); if (!me.ok) return { ok: false, why: me.why };
  // the fork: GitHub answers 202 and makes it in the background; an existing fork is returned as it is
  const f = await api("POST", `/repos/${up.owner}/${up.repo}/forks`, a, { default_branch_only: true });
  if (!(f.ok && (f.status === 202 || f.status === 200))) return { ok: false, why: reason(f, `a copy (fork) of ${up.owner}/${up.repo} for your account`) };
  const fork = { owner: String(f.json?.owner?.login ?? me.login), repo: String(f.json?.name ?? up.repo) };
  if (!/^[A-Za-z0-9-]{1,39}$/.test(fork.owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(fork.repo)) return { ok: false, why: "GitHub answered with an unexpected copy name." };
  for (let i = 0; i < 30; i++) { const r = await api("GET", `/repos/${fork.owner}/${fork.repo}`, a); if (r.ok && r.status === 200) break; await Bun.sleep(2000); }
  const base = testSwitch("APAD_TEST_GITHUB_BASE");
  const dest = base ? join(base, fork.owner, `${fork.repo}.git`) : `https://github.com/${fork.owner}/${fork.repo}.git`;
  const proto = base ? ["-c", "protocol.allow=never", "-c", "protocol.file.allow=always"] : ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always"];
  const push = await g(pb, [...proto, "push", "--force", "--quiet", dest, `${head}:refs/heads/${SUGGEST_BRANCH}`], gitEnv(a.token), 120000);
  if (push.code !== 0) {
    const said = redact((push.err || push.out).trim().split("\n").slice(-3).join(" "), [a.token, Buffer.from(`x-access-token:${a.token}`).toString("base64")]).slice(0, 300);
    return { ok: false, why: `Your changes could not be sent to your copy on GitHub: ${said || "git gave no reason"}. Nothing was suggested.` };
  }
  const open = await api("GET", `/repos/${up.owner}/${up.repo}/pulls?state=open&head=${encodeURIComponent(`${fork.owner}:${SUGGEST_BRANCH}`)}`, a);
  const have = open.ok && open.status === 200 && Array.isArray(open.json) ? open.json.find((p: any) => isPrUrl(p?.html_url)) : null;
  if (have) { // the title and text the user gave replace the earlier ones
    const ed = await api("PATCH", `/repos/${up.owner}/${up.repo}/pulls/${have.number}`, a, { title, body });
    saveSent(state, { url: have.html_url, at: Date.now() });
    return ed.ok && ed.status === 200 ? { ok: true, url: have.html_url, updated: true } : { ok: false, why: `Your changes are on your suggestion, but its title and text could not be changed: ${reason(ed, "changing the suggestion")}` };
  }
  const pr = await api("POST", `/repos/${up.owner}/${up.repo}/pulls`, a, { title, body, head: `${fork.owner}:${SUGGEST_BRANCH}`, base: up.branch, maintainer_can_modify: true });
  if (!(pr.ok && pr.status === 201 && isPrUrl(pr.json?.html_url))) return { ok: false, why: `Your changes are on your copy on GitHub, but the suggestion could not be opened: ${reason(pr, "opening the suggestion (pull request)")}` };
  saveSent(state, { url: pr.json.html_url, at: Date.now() });
  return { ok: true, url: pr.json.html_url, updated: false };
}
