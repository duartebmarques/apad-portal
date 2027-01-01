// D101 GitHub for the private notes: who am I, find or create the notes repository, is it (still) private.
// Sign-in: the settings' GitHub token (APAD menu → Sign-in & secrets), else the GitHub CLI's own login (`gh auth token`),
// the lookup of release.ts; the developer notes commands pass no settings token (the GitHub CLI only). The token
// goes only into the Authorization header to the API origin — never into argv, a log, an answer or a session.
// Requests honour APAD_NO_FETCH (no request at all unless a stand-in is named, as in every test run) and, in a test run (APAD_TEST=1), APAD_TEST_GITHUB_API (the stand-in).
import { inTestRun, limit, testSwitch } from "./testswitch";
import { waiting } from "./recorder";
import { apiBase, auth, heard, type Auth } from "./release";

const REAL_REPO = "apad-private-notes", other = testSwitch("APAD_TEST_NOTES_REPO");
/** The one repository. A test run may name another one, only ever `apad-private-notes-…`: the check on the real GitHub. */
export const NOTES_REPO = other && /^apad-private-notes-[a-z0-9]{1,20}$/.test(other) ? other : REAL_REPO;
/** A test run asks only a stand-in, or the real GitHub about a repository named for the test: never the user's own notes. */
const mayAsk = () => !inTestRun() ? !process.env.APAD_NO_FETCH : !!testSwitch("APAD_TEST_GITHUB_API") && (NOTES_REPO !== REAL_REPO || /^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(apiBase()).hostname));
export const NOTES_DESC = "Private notes kept by APAD (apad-private-notes v1). Keep this repository private.";
export const MARKER = "apad-notes.json";
export interface Repo { owner: string; name: string; id: number; private: boolean; description: string }
export type Answer = { ok: true; status: number; json: any } | { ok: false; why: string };

const OFF = "Talking to GitHub is switched off (test run).";
const NO_ANSWER = "GitHub could not be reached (no internet connection?).", LATE = "GitHub did not answer in time.";
/** The settings' GitHub token, else the GitHub CLI's sign-in on this computer, or null (`gh` argv replaceable for
 *  tests; null = no GitHub CLI). */
export function signIn(settingsToken = "", gh?: string[] | null): Auth | null { return gh === undefined ? auth(settingsToken) : auth(settingsToken, gh); }

export async function api(method: string, path: string, a: Auth | null, body?: unknown): Promise<Answer> {
  if (!mayAsk()) return { ok: false, why: OFF };
  const h: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "APAD-notes", "x-github-api-version": "2022-11-28" };
  if (a) h.authorization = `Bearer ${a.token}`;
  if (body !== undefined) h["content-type"] = "application/json";
  const over = waiting("github-answer", { limit: limit(15000) });
  try {
    const r = await fetch(`${apiBase()}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(limit(15000)) });
    const t = await r.text(); let json: any = null; try { json = t ? JSON.parse(t) : null; } catch {}
    if (a && r.status === 401) heard.refused(a); else if (a && r.status === 200 && path === "/user" && typeof json?.login === "string") heard.login(a, json.login);
    return { ok: true, status: r.status, json };
  } catch (e) { return { ok: false, why: (e as any)?.name === "TimeoutError" ? LATE : NO_ANSWER }; } finally { over(); }
}
/** Do these words of `api` say that GitHub gave no answer at all? */
export const noAnswer = (why: string) => why === NO_ANSWER || why === LATE;
/** One plain sentence for an answer that is not what was asked for. */
export function reason(r: Answer, what: string): string {
  if (!r.ok) return r.why;
  if (r.status === 401) return "GitHub did not accept the GitHub sign-in found on this computer.";
  if (r.status === 403) return `GitHub refused ${what} with the GitHub sign-in found on this computer.`;
  return `GitHub answered ${what} with an error (HTTP ${r.status}).`;
}
/** The HTTP status of an answer that is not what was asked for (undefined = no answer at all). */
const statusOf = (r: Answer) => (r.ok ? r.status : undefined);
const repoOf = (j: any): Repo => ({ owner: String(j?.owner?.login ?? ""), name: String(j?.name ?? ""), id: Number(j?.id) || 0, private: j?.private === true, description: String(j?.description ?? "") });

/** An account's name: an account that a company manages has a `_` in it (`bob_corp`). */
export const LOGIN = "[A-Za-z0-9_-]{1,39}", LOGIN_RE = new RegExp(`^${LOGIN}$`);
export async function whoami(a: Auth): Promise<{ ok: true; login: string; /** the account's number, 0 = not said */ id: number } | { ok: false; why: string; status?: number }> {
  const r = await api("GET", "/user", a);
  if (r.ok && r.status === 200 && typeof r.json?.login === "string" && LOGIN_RE.test(r.json.login)) return { ok: true, login: r.json.login, id: Number.isSafeInteger(r.json.id) && r.json.id > 0 ? r.json.id : 0 };
  return { ok: false, why: reason(r, "the question who is signed in"), status: statusOf(r) };
}
export async function getRepo(a: Auth, owner: string, name: string): Promise<{ ok: true; repo: Repo | null } | { ok: false; why: string; status?: number }> {
  const r = await api("GET", `/repos/${owner}/${name}`, a);
  if (r.ok && r.status === 200) return { ok: true, repo: repoOf(r.json) };
  if (r.ok && r.status === 404) return { ok: true, repo: null };
  return { ok: false, why: reason(r, `access to ${owner}/${name}`), status: statusOf(r) };
}
/** The marker file on the default branch: `{"apad_private_notes":1,"repo_id":N}` → its repo_id; "none" when absent, "empty" when the repository has no commit. */
async function marker(a: Auth, r: Repo): Promise<number | "none" | "empty" | "content" | { why: string }> {
  const m = await api("GET", `/repos/${r.owner}/${r.name}/contents/${MARKER}`, a);
  if (m.ok && m.status === 200) { try { const j = JSON.parse(Buffer.from(String(m.json?.content ?? ""), "base64").toString("utf8")); return j?.apad_private_notes === 1 && Number.isInteger(j?.repo_id) ? j.repo_id : "content"; } catch { return "content"; } }
  if (!(m.ok && m.status === 404)) return { why: reason(m, `reading ${r.owner}/${r.name}`) };
  const root = await api("GET", `/repos/${r.owner}/${r.name}/contents/`, a);
  if (root.ok && root.status === 404) return "empty";
  if (root.ok && root.status === 200) return Array.isArray(root.json) && root.json.length === 0 ? "empty" : "none";
  return { why: reason(root, `reading ${r.owner}/${r.name}`) };
}
export type Found = { state: "ours" | "created" | "adopted"; repo: Repo } | { state: "refused" | "local"; why: string; status?: number };
/** Judge a repository of the notes' name: ours (its marker names it), adoptable (private and empty, or carrying our
 *  description and no other content yet), else refused and left untouched. */
async function judge(a: Auth, r: Repo): Promise<Found> {
  const full = `${r.owner}/${r.name}`;
  if (!r.private) return { state: "refused", why: `${full} is public, so APAD will not keep private notes in it. Nothing was sent.` };
  const m = await marker(a, r);
  if (typeof m === "object") return { state: "local", why: m.why };
  if (typeof m === "number") return m === r.id ? { state: "ours", repo: r } : { state: "refused", why: `${full} carries the notes marker of another repository (a copy?), so APAD left it untouched.` };
  if (m === "empty" || (m === "none" && r.description === NOTES_DESC)) return { state: "adopted", repo: r };
  return { state: "refused", why: `${full} already exists and holds other content, so APAD left it untouched. Rename it, or choose another name.` };
}
/** Find the notes repository of `owner` by name and marker, else create it private (D101). "Name exists" = look again.
 *  create false: one that is not there stays so (404). */
export async function findOrCreate(a: Auth, owner: string, name = NOTES_REPO, create = true): Promise<Found> {
  const g = await getRepo(a, owner, name);
  if (!g.ok) return { state: "local", why: g.why, status: g.status };
  if (g.repo) return judge(a, g.repo);
  if (!create) return { state: "local", why: `GitHub has no repository ${owner}/${name} that this sign-in can open.`, status: 404 };
  const c = await api("POST", "/user/repos", a, { name, description: NOTES_DESC, private: true, auto_init: true, has_issues: false, has_wiki: false, has_projects: false });
  if (c.ok && c.status === 201) return { state: "created", repo: repoOf(c.json) };
  if (c.ok && c.status === 422) { const again = await getRepo(a, owner, name); if (again.ok && again.repo) return judge(a, again.repo); }
  return { state: "local", why: reason(c, `creating ${owner}/${name}`), status: statusOf(c) };
}
/** Is the repository still private? (sync asks before it sends anything) */
export async function stillPrivate(a: Auth, owner: string, name: string): Promise<{ ok: true; private: boolean } | { ok: false; why: string; status?: number }> {
  const g = await getRepo(a, owner, name);
  if (!g.ok) return g;
  if (!g.repo) return { ok: false, why: `GitHub has no repository ${owner}/${name} that this sign-in can open.`, status: 404 };
  return { ok: true, private: g.repo.private };
}
