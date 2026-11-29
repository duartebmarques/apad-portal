// A local stand-in for GitHub's release API (D68 tests: tools/release-test.ts, tools/update-test.ts). Two servers,
// as on GitHub: the API (releases/latest, an asset → 302 to the storage host) and the storage host serving the bytes.
// Every request is recorded with its Authorization header, so a test can prove where the token went. Reached through
// APAD_TEST_GITHUB_API=<api url>; never the network. D101 (tools/notes-test.ts): `/user`, `/repos/:o/:r`, `POST
// /user/repos` and the contents of a file, from a table of repositories the test fills (`repo()`), with hooks for a
// created repository and for a file's bytes (the test keeps the git side in local bare repositories).
export type Mode = "ok" | "none" | "401" | "403" | "rate" | "429" | "500" | "422";
export interface StandInRepo { id: number; name: string; owner: { login: string }; private: boolean; description: string; permissions?: { push: boolean } }
export interface StandInPull { number: number; html_url: string; title: string; body: string; head: string; base: string; state: "open" | "closed" }
export interface Seen { host: "api" | "objects"; path: string; auth: string | null }

export function githubStandIn() {
  const seen: Seen[] = [], blobs = new Map<string, Uint8Array>(), chunked = new Set<string>();
  let release: any = null, mode: Mode = "ok"; const all: any[] = []; // every release published since the last reset (D90: the list)
  const repos = new Map<string, StandInRepo>(), bodies: any[] = []; let login = "test-owner", nextId = 5000;
  const pulls: StandInPull[] = []; let onFork: ((from: StandInRepo, to: StandInRepo) => void) | null = null;
  let onCreate: ((r: StandInRepo) => void) | null = null, contents: ((owner: string, name: string, path: string) => Uint8Array | string[] | null) | null = null;
  const objects = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) {
    const u = new URL(req.url); seen.push({ host: "objects", path: u.pathname, auth: req.headers.get("authorization") });
    const n = decodeURIComponent(u.pathname.slice(1)), b = blobs.get(n);
    if (b && chunked.has(n)) return new Response(new ReadableStream({ async start(c) { for (let i = 0; i < b.length; i += 1024) { c.enqueue(b.subarray(i, i + 1024)); await Bun.sleep(0); } c.close(); } })); // no content-length: only counting while reading finds the size
    return b ? new Response(b) : new Response("Not Found", { status: 404 });
  } });
  const api = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const u = new URL(req.url); seen.push({ host: "api", path: u.pathname, auth: req.headers.get("authorization") });
    const j = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...headers } });
    if (mode === "401") return j({ message: "Bad credentials" }, 401);
    if (mode === "403") return j({ message: "Resource not accessible" }, 403, { "x-ratelimit-remaining": "4999" });
    if (mode === "rate") return j({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 1800) });
    if (mode === "429") return j({ message: "Too many requests" }, 429);
    if (mode === "500") return j({ message: "Server Error" }, 500);
    if (u.pathname === "/user" && req.method === "GET") return j({ login, id: 1 });
    if (u.pathname === "/user/repos" && req.method === "POST") {
      let b: any = {}; try { b = await req.json(); } catch {} bodies.push(b);
      const k = `${login}/${b.name}`.toLowerCase(), r: StandInRepo = { id: ++nextId, name: String(b.name), owner: { login }, private: b.private === true, description: String(b.description ?? "") };
      if (mode === "422") { if (!repos.has(k)) { repos.set(k, r); onCreate?.(r); } return j({ message: "Repository creation failed.", errors: [{ message: "name already exists on this account" }] }, 422); }
      if (repos.has(k)) return j({ message: "Repository creation failed." }, 422);
      repos.set(k, r); onCreate?.(r); return j(r, 201);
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
      const k = `${login}/${from.name}`.toLowerCase(); let to = repos.get(k);
      if (!to) { to = { id: ++nextId, name: from.name, owner: { login }, private: false, description: from.description, permissions: { push: true } }; repos.set(k, to); onFork?.(from, to); }
      return j(to, 202);
    }
    rc = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls$/);
    if (rc && req.method === "GET") { const head = u.searchParams.get("head"), st = u.searchParams.get("state") ?? "open"; return j(pulls.filter((p) => (!head || p.head === head) && (st === "all" || p.state === st))); }
    if (rc && req.method === "POST") {
      let b: any = {}; try { b = await req.json(); } catch {} bodies.push(b);
      if (!repos.has(`${rc[1]}/${rc[2]}`.toLowerCase())) return j({ message: "Not Found" }, 404);
      const n = pulls.length + 1, pr: StandInPull = { number: n, html_url: `${url}/${rc[1]}/${rc[2]}/pull/${n}`, title: String(b.title ?? ""), body: String(b.body ?? ""), head: String(b.head ?? ""), base: String(b.base ?? ""), state: "open" };
      pulls.push(pr); return j(pr, 201);
    }
    rc = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/);
    if (rc) { const pr = pulls.find((p) => p.number === Number(rc![3])); if (!pr) return j({ message: "Not Found" }, 404);
      if (req.method === "PATCH") { const b = await req.json().catch(() => ({})) as any; if (typeof b.title === "string") pr.title = b.title; if (typeof b.body === "string") pr.body = b.body; bodies.push(b); }
      return j(pr); }
    rc = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)$/);
    if (rc && req.method === "GET") { const r = repos.get(`${rc[1]}/${rc[2]}`.toLowerCase()); return r ? j(r) : j({ message: "Not Found" }, 404); }
    let m = u.pathname.match(/^\/repos\/[^/]+\/[^/]+\/releases\/latest$/);
    if (m) return release && mode !== "none" ? j(release) : j({ message: "Not Found" }, 404);
    if (/^\/repos\/[^/]+\/[^/]+\/releases$/.test(u.pathname)) return j(mode === "none" ? [] : all); // D90: the list, pre-releases and drafts too
    m = u.pathname.match(/^\/repos\/[^/]+\/[^/]+\/releases\/assets\/(\d+)$/);
    const a = m && all.flatMap((x) => x.assets).find((x: any) => String(x.id) === m![1]);
    if (a) return req.headers.get("accept") === "application/octet-stream" ? new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${objects.port}/${encodeURIComponent(a.name)}` } }) : j(a);
    return j({ message: "Not Found" }, 404);
  } });
  const url = `http://127.0.0.1:${api.port}`;
  return {
    url, seen, repos, bodies, pulls,
    onFork(f: ((from: StandInRepo, to: StandInRepo) => void) | null) { onFork = f; },
    setMode(x: Mode) { mode = x; },
    /** D101: the signed-in account, a repository in the table, the hooks for creation and for a file's bytes */
    setLogin(x: string) { login = x; },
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
