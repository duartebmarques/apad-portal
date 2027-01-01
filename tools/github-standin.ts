// A local stand-in for GitHub's release API (D68 tests: tools/release-test.ts, tools/update-test.ts). Two servers,
// as on GitHub: the API (releases/latest, an asset → 302 to the storage host) and the storage host serving the bytes.
// Every request is recorded with its Authorization header, so a test can prove where the token went. Reached through
// APAD_TEST_GITHUB_API=<api url>; never the network. D101 (tools/notes-test.ts): `/user`, `/repos/:o/:r`, `POST
// /user/repos` and the contents of a file, from a table of repositories the test fills (`repo()`), with hooks for a
// created repository and for a file's bytes (the test keeps the git side in local bare repositories).
import { numbered } from "../server/report-schema";
export type Mode = "ok" | "none" | "401" | "403" | "rate" | "429" | "500" | "422";
export interface StandInRepo { id: number; name: string; owner: { login: string }; private: boolean; description: string; permissions?: { push: boolean }; /** D145: a copy of another repository */ fork?: boolean; parent?: { full_name: string } }
export interface StandInPull { number: number; html_url: string; created_at: string; title: string; body: string; head: string; base: string; state: "open" | "closed" }
export interface Seen { host: "api" | "objects"; path: string; auth: string | null; method?: string; search?: string; body?: string }
/** D123: an issue of the stand-in (search, create, comments), and a private vulnerability report */
export interface StandInIssue { repo: string; number: number; title: string; body: string; state: "open" | "closed"; labels: string[]; html_url: string; comments: { body: string; author_association: string; html_url: string; login?: string; type?: string }[]; user?: string; closed_at?: string | null; state_reason?: string }

/** The tag of a release that is newer than an install of `version`, whatever this checkout is called: a date and a commit, or
 *  the number of the tag it stands on. */
export const tagAfter = (version: string | null) => { const v = version ?? ""; return numbered(v) ? `v${Number(v.replace(/^v/, "").split(".")[0]) + 1}.0.0` : "v1.0.0"; };

export function githubStandIn() {
  const seen: Seen[] = [], blobs = new Map<string, Uint8Array>(), chunked = new Set<string>();
  let release: any = null, mode: Mode = "ok"; const all: any[] = []; // every release published since the last reset (D90: the list)
  const repos = new Map<string, StandInRepo>(), bodies: any[] = []; let login = "test-owner", nextId = 5000;
  const pulls: StandInPull[] = []; const issues: StandInIssue[] = [], advisories: any[] = [];
  /** D123: answers forced for matching requests (method + path), each used `times` times */
  const fails: { method: string; re: RegExp; status: number; json: any; times: number }[] = [];
  /** D123 g: who the next comments are made as (the developer tools post as a maintainer) */
  let commenter = { login: "someone", assoc: "NONE" };
  let refs: ((owner: string, name: string, branch: string) => string | null) | null = null;
  let onFork: ((from: StandInRepo, to: StandInRepo) => void) | null = null;
  let onCreate: ((r: StandInRepo) => void) | null = null, contents: ((owner: string, name: string, path: string) => Uint8Array | string[] | null) | null = null;
  const tokens = new Map<string, string | null>(); let making: Promise<unknown> | null = null; // a new repository's answer waits for this
  let still: Promise<unknown> | null = null; // GitHub itself is silent: its answers wait for this
  let gate: Promise<unknown> | null = null; // a slow storage host: its answers wait for this
  const objects = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, async fetch(req) {
    const u = new URL(req.url); seen.push({ host: "objects", path: u.pathname, auth: req.headers.get("authorization") });
    await gate; const n = decodeURIComponent(u.pathname.slice(1)), b = blobs.get(n);
    if (b && chunked.has(n)) return new Response(new ReadableStream({ async start(c) { for (let i = 0; i < b.length; i += 1024) { c.enqueue(b.subarray(i, i + 1024)); await Bun.sleep(0); } c.close(); } })); // no content-length: only counting while reading finds the size
    return b ? new Response(b) : new Response("Not Found", { status: 404 });
  } });
  const api = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const u = new URL(req.url), raw = req.method === "GET" || req.method === "HEAD" ? "" : await req.clone().text();
    seen.push({ host: "api", path: u.pathname, auth: req.headers.get("authorization"), method: req.method, search: u.search, body: raw });
    const j = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...headers } });
    const fi = fails.findIndex((f) => f.method === req.method && f.re.test(u.pathname));
    if (fi >= 0) { const f = fails[fi]; if (--f.times <= 0) fails.splice(fi, 1); return j(f.json, f.status); }
    // D123: issue search (the signature marker in the body), issues, their comments, private vulnerability reports
    if (u.pathname === "/search/issues" && req.method === "GET") {
      const q = u.searchParams.get("q") ?? "", repo = q.match(/repo:(\S+)/)?.[1] ?? "", phrase = q.match(/"([^"]+)"/)?.[1] ?? "";
      const items = issues.filter((i) => i.repo.toLowerCase() === repo.toLowerCase() && (!phrase || i.body.includes(phrase))).map((i) => ({ number: i.number, html_url: i.html_url, state: i.state, body: i.body, title: i.title, labels: i.labels.map((name) => ({ name })) }));
      return j({ total_count: items.length, incomplete_results: false, items });
    }
    let ri = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues$/);
    if (ri && req.method === "GET") { // D123 g: the issues of a repository by state, labels (all of them) and since (closed after it, here)
      const repo = `${ri[1]}/${ri[2]}`, st = u.searchParams.get("state") ?? "open", want = (u.searchParams.get("labels") ?? "").split(",").filter(Boolean), since = u.searchParams.get("since") ?? "", page = Number(u.searchParams.get("page") ?? "1"), per = Number(u.searchParams.get("per_page") ?? "30");
      const all = issues.filter((i) => i.repo === repo && (st === "all" || i.state === st) && want.every((l) => i.labels.includes(l)) && (!since || !i.closed_at || i.closed_at >= since));
      return j(all.slice((page - 1) * per, page * per).map(issueJson));
    }
    ri = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)$/);
    if (ri && (req.method === "GET" || req.method === "PATCH")) {
      const i = issues.find((x) => x.repo === `${ri![1]}/${ri![2]}` && x.number === Number(ri![3])); if (!i) return j({ message: "Not Found" }, 404);
      if (req.method === "PATCH") { let b: any = {}; try { b = JSON.parse(raw); } catch {} bodies.push(b); if (b.state === "closed" || b.state === "open") { i.state = b.state; i.closed_at = b.state === "closed" ? new Date().toISOString() : null; i.state_reason = b.state_reason; } }
      return j(issueJson(i));
    }
    ri = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/labels(?:\/([^/]+))?$/);
    if (ri && (req.method === "POST" || req.method === "DELETE")) {
      const i = issues.find((x) => x.repo === `${ri![1]}/${ri![2]}` && x.number === Number(ri![3])); if (!i) return j({ message: "Not Found" }, 404);
      if (req.method === "POST") { let b: any = {}; try { b = JSON.parse(raw); } catch {} bodies.push(b); for (const l of b.labels ?? []) if (!i.labels.includes(String(l))) i.labels.push(String(l)); }
      else { const name = decodeURIComponent(ri[4] ?? ""); if (!i.labels.includes(name)) return j({ message: "Label does not exist" }, 404); i.labels = i.labels.filter((l) => l !== name); }
      return j(i.labels.map((name) => ({ name })));
    }
    ri = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues$/);
    if (ri && req.method === "POST") {
      let b: any = {}; try { b = JSON.parse(raw); } catch {} bodies.push(b);
      const repo = `${ri[1]}/${ri[2]}`, n = issues.filter((i) => i.repo === repo).length + 1;
      const i: StandInIssue = { repo, number: n, title: String(b.title ?? ""), body: String(b.body ?? ""), state: "open", labels: [], html_url: `https://github.com/${repo}/issues/${n}`, comments: [] };
      issues.push(i); return j({ number: n, html_url: i.html_url, state: "open" }, 201);
    }
    ri = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/comments$/);
    if (ri) {
      const i = issues.find((x) => x.repo === `${ri![1]}/${ri![2]}` && x.number === Number(ri![3])); if (!i) return j({ message: "Not Found" }, 404);
      if (req.method === "GET") return j(i.comments.map((c, k) => ({ id: k + 1, body: c.body, author_association: c.author_association, html_url: c.html_url, user: { login: c.login ?? "someone", type: c.type ?? "User" } })));
      let b: any = {}; try { b = JSON.parse(raw); } catch {} bodies.push(b);
      const c = { body: String(b.body ?? ""), author_association: commenter.assoc, login: commenter.login, html_url: `${i.html_url}#issuecomment-${i.comments.length + 1}` };
      i.comments.push(c); return j({ id: i.comments.length, html_url: c.html_url }, 201);
    }
    ri = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/security-advisories\/reports$/);
    if (ri && req.method === "POST") {
      let b: any = {}; try { b = JSON.parse(raw); } catch {} bodies.push(b);
      const id = `GHSA-test-${advisories.length + 1}`, a = { repo: `${ri[1]}/${ri[2]}`, ghsa_id: id, summary: String(b.summary ?? ""), description: String(b.description ?? ""), html_url: `https://github.com/${ri[1]}/${ri[2]}/security/advisories/${id}` };
      advisories.push(a); return j({ ghsa_id: id, html_url: a.html_url, state: "triage" }, 201);
    }
    await still; const who = tokens.get((req.headers.get("authorization") ?? "").replace("Bearer ", ""));
    if (mode === "401" || who === null) return j({ message: "Bad credentials" }, 401);
    if (mode === "403") return j({ message: "Resource not accessible" }, 403, { "x-ratelimit-remaining": "4999" });
    if (mode === "rate") return j({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 1800) });
    if (mode === "429") return j({ message: "Too many requests" }, 429);
    if (mode === "500") return j({ message: "Server Error" }, 500);
    if (u.pathname === "/user" && req.method === "GET") return j({ login: who ?? login, id: 1 });
    if (u.pathname === "/user/repos" && req.method === "POST") {
      let b: any = {}; try { b = await req.json(); } catch {} bodies.push(b);
      const by = who ?? login, k = `${by}/${b.name}`.toLowerCase(), r: StandInRepo = { id: ++nextId, name: String(b.name), owner: { login: by }, private: b.private === true, description: String(b.description ?? "") };
      if (mode === "422") { if (!repos.has(k)) { repos.set(k, r); onCreate?.(r); } return j({ message: "Repository creation failed.", errors: [{ message: "name already exists on this account" }] }, 422); }
      if (repos.has(k)) return j({ message: "Repository creation failed." }, 422);
      repos.set(k, r); onCreate?.(r); await making; return j(r, 201);
    }
    let rc = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/contents\/(.*)$/);
    if (rc && req.method === "GET") {
      if (!repos.has(`${rc[1]}/${rc[2]}`.toLowerCase())) return j({ message: "Not Found" }, 404);
      const c = contents?.(rc[1], rc[2], decodeURIComponent(rc[3])) ?? null;
      if (c === null) return j({ message: rc[3] ? "Not Found" : "This repository is empty." }, 404);
      return j(Array.isArray(c) ? c.map((name) => ({ name, type: "file" })) : { content: Buffer.from(c).toString("base64"), encoding: "base64" });
    }
    // D108: a fork (made at once here; GitHub answers 202 and makes it in the background) and pull requests
    rc = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/forks$/);
    if (rc && req.method === "POST") {
      const from = repos.get(`${rc[1]}/${rc[2]}`.toLowerCase()); if (!from) return j({ message: "Not Found" }, 404);
      let b: any = {}; try { b = await req.json(); } catch {} bodies.push(b);
      const of = `${from.owner.login}/${from.name}`, name = String(b.name ?? from.name); let to = [...repos.values()].find((r) => r.owner.login === login && r.parent?.full_name === of); // one fork an account, whatever its name
      if (!to) { if (repos.has(`${login}/${name}`.toLowerCase())) return j({ message: "Validation Failed" }, 422); to = { id: ++nextId, name, owner: { login }, private: false, description: from.description, permissions: { push: true }, fork: true, parent: { full_name: of } }; repos.set(`${login}/${name}`.toLowerCase(), to); onFork?.(from, to); }
      return j(to, 202);
    }
    rc = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/git\/ref\/heads\/([^/]+)$/); // D145: the end of a branch, from the test's git side
    if (rc && req.method === "GET") { const sha = refs?.(rc[1], rc[2], rc[3]); return sha ? j({ ref: `refs/heads/${rc[3]}`, object: { type: "commit", sha } }) : j({ message: "Not Found" }, 404); }
    rc = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls$/);
    if (rc && req.method === "GET") { const head = u.searchParams.get("head"), st = u.searchParams.get("state") ?? "open"; return j(pulls.filter((p) => (!head || p.head === head) && (st === "all" || p.state === st))); }
    if (rc && req.method === "POST") {
      let b: any = {}; try { b = await req.json(); } catch {} bodies.push(b);
      if (!repos.has(`${rc[1]}/${rc[2]}`.toLowerCase())) return j({ message: "Not Found" }, 404);
      const n = pulls.length + 1, pr: StandInPull = { number: n, created_at: new Date().toISOString(), html_url: `${url}/${rc[1]}/${rc[2]}/pull/${n}`, title: String(b.title ?? ""), body: String(b.body ?? ""), head: String(b.head ?? ""), base: String(b.base ?? ""), state: "open" };
      pulls.push(pr); return j(pr, 201);
    }
    rc = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/);
    if (rc) { const pr = pulls.find((p) => p.number === Number(rc![3])); if (!pr) return j({ message: "Not Found" }, 404);
      if (req.method === "PATCH") { const b = await req.json().catch(() => ({})) as any; if (typeof b.title === "string") pr.title = b.title; if (typeof b.body === "string") pr.body = b.body; bodies.push(b); }
      return j(pr); }
    rc = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)$/);
    if (rc && req.method === "GET") { const r = repos.get(`${rc[1]}/${rc[2]}`.toLowerCase()); return r ? j(r) : j({ message: "Not Found" }, 404); }
    const rt = u.pathname.match(/^\/repos\/[^/]+\/[^/]+\/releases\/tags\/([^/]+)$/); // D123: a release by its tag
    if (rt) { const x = mode === "none" ? null : all.find((r) => r.tag_name === decodeURIComponent(rt[1])); return x ? j(x) : j({ message: "Not Found" }, 404); }
    let m = u.pathname.match(/^\/repos\/[^/]+\/[^/]+\/releases\/latest$/);
    if (m) return release && mode !== "none" ? j(release) : j({ message: "Not Found" }, 404);
    if (/^\/repos\/[^/]+\/[^/]+\/releases$/.test(u.pathname)) return j(mode === "none" ? [] : all); // D90: the list, pre-releases and drafts too
    m = u.pathname.match(/^\/repos\/[^/]+\/[^/]+\/releases\/assets\/(\d+)$/);
    const a = m && all.flatMap((x) => x.assets).find((x: any) => String(x.id) === m![1]);
    if (a) return req.headers.get("accept") === "application/octet-stream" ? new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${objects.port}/${encodeURIComponent(a.name)}` } }) : j(a);
    return j({ message: "Not Found" }, 404);
  } });
  const url = `http://127.0.0.1:${api.port}`;
  function issueJson(i: StandInIssue) { return { number: i.number, title: i.title, body: i.body, state: i.state, html_url: i.html_url, labels: i.labels.map((name) => ({ name })), user: { login: i.user ?? "someone", type: "User" }, closed_at: i.closed_at ?? null, state_reason: i.state_reason ?? null }; }
  return {
    url, seen, repos, bodies, pulls, issues, advisories,
    /** D123: the next `times` requests of `method` to a path matching `re` get this answer */
    fail(method: string, re: RegExp, status: number, json: any = { message: "refused" }, times = 1) { fails.push({ method, re, status, json, times }); },
    /** those forced answers end */
    unfail() { fails.length = 0; },
    /** D123: forget the forced answers not yet used */
    clearFails() { fails.length = 0; },
    /** D123: an issue made by someone else (the link path's user, another reporter); returns it */
    issue(repo: string, title: string, body: string, o: Partial<StandInIssue> = {}): StandInIssue { const n = issues.filter((i) => i.repo === repo).length + 1; const i: StandInIssue = { repo, number: n, title, body, state: "open", labels: [], html_url: `https://github.com/${repo}/issues/${n}`, comments: [], ...o }; issues.push(i); return i; },
    /** D145: what a branch of a repository ends with (`git/ref/heads/…`) */
    onRef(f: typeof refs) { refs = f; },
    onFork(f: ((from: StandInRepo, to: StandInRepo) => void) | null) { onFork = f; },
    setMode(x: Mode) { mode = x; },
    /** GitHub answers only once `p` is done */
    silent(p: Promise<unknown> | null) { still = p; },
    /** the storage host answers only once `p` is done */
    hold(p: Promise<unknown> | null) { gate = p; },
    /** D123 g: the account (and its association with the repository) the next comments are made as */
    setCommenter(login: string, assoc: string) { commenter = { login, assoc }; },
    /** D101: the signed-in account, a repository in the table, the hooks for creation and for a file's bytes */
    setLogin(x: string) { login = x; },
    /** who a token is that `setToken` does not name */
    login: () => login,
    /** a repository is made at once, but the answer to it comes only once `p` is done */
    holdMaking(p: Promise<unknown> | null) { making = p; },
    /** whose a token is; null = GitHub no longer takes it */
    setToken(token: string, who: string | null) { tokens.set(token, who); },
    repo(owner: string, name: string, o: Partial<StandInRepo> = {}) { const r: StandInRepo = { id: ++nextId, name, owner: { login: owner }, private: true, description: "", ...o }; repos.set(`${owner}/${name}`.toLowerCase(), r); return r; },
    onCreate(f: ((r: StandInRepo) => void) | null) { onCreate = f; },
    contents(f: ((owner: string, name: string, path: string) => Uint8Array | string[] | null) | null) { contents = f; },
    /** publish a release: assets as name → bytes; `size` overrides what the API claims for an asset, `chunked` sends it without a length */
    /** D90: `also` keeps the earlier releases beside this one (ids go on); a pre-release or a draft never becomes "latest" */
    publish(tag: string, notes: string, assets: { name: string; data: Uint8Array; size?: number; chunked?: boolean }[], o: { prerelease?: boolean; draft?: boolean; published?: string; also?: boolean } = {}) {
      if (!o.also) { blobs.clear(); chunked.clear(); all.length = 0; release = null; }
      let id = 100 + all.length * 10;
      const rel = { tag_name: tag, name: tag, body: notes, prerelease: !!o.prerelease, draft: !!o.draft, ...(o.published ? { published_at: o.published } : {}), assets: assets.map((x) => { blobs.set(x.name, x.data); if (x.chunked) chunked.add(x.name); const n = ++id; return { id: n, name: x.name, size: x.size ?? x.data.length, url: `${url}/repos/o/r/releases/assets/${n}` }; }) };
      all.unshift(rel); if (!rel.prerelease && !rel.draft) release = rel;
    },
    stop() { api.stop(true); objects.stop(true); },
  };
}
