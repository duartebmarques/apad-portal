// D135 test stand-ins: a Penpot (the calls server/penpot.ts makes, its event streams, its file store) and Penpot's library
// (the few functions penpotmake.ts uses, one JSON file for each shape in a ZIP, as the real one writes them). Tests only.
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { unzip } from "../server/penpotread";

/** A ZIP without compression. */
function pack(files: [string, string | Uint8Array][]): Uint8Array {
  const local: Buffer[] = [], central: Buffer[] = []; let off = 0;
  for (const [name, d] of files) {
    const n = Buffer.from(name), data = Buffer.from(d as any), l = Buffer.alloc(30), c = Buffer.alloc(46); l.writeUInt32LE(0x04034b50, 0); l.writeUInt32LE(data.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42); local.push(l, n, data); central.push(c, n); off += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(off, 16); return new Uint8Array(Buffer.concat([...local, dir, end]));
}
const LIBRARY = `const pack = ${pack};
const ROOT = "00000000-0000-0000-0000-000000000000";
export const createBuildContext = () => { const files = [], up = []; let name = "", page = "", n = 0; const id = () => crypto.randomUUID();
  const add = (type, o) => { const s = { ...o, type, parentId: up.at(-1)?.id ?? ROOT, frameId: up.findLast((u) => u.type === "frame")?.id ?? ROOT, selrect: { x: o.x, y: o.y, width: o.width, height: o.height } }; files.push(["files/f/pages/" + page + "/" + s.id + ".json", JSON.stringify(s)]); return s; };
  return { addFile: (o) => { name = o.name; }, addPage: () => { page = id(); }, closePage() {}, closeFile() {}, addRect: (o) => add("rect", o), addText: (o) => add("text", o), addGroup: (o) => up.push(add("group", o)), closeGroup: () => up.pop(), addBoard: (o) => up.push(add("frame", o)), closeBoard: () => up.pop(),
    addFileMedia: (o, blob) => { n++; if (!blob.size) throw new Error("an empty picture"); return n; }, getMediaAsImage: (i) => ({ id: i }), done: () => pack([["manifest.json", JSON.stringify({ name })], ...files]) }; };
export const exportAsBytes = async (c) => c.done();
`;
const tar = (name: string, text: string) => { const h = Buffer.alloc(512), d = Buffer.from(text); h.write(name, 0); h.write(d.length.toString(8).padStart(11, "0"), 124); return gzipSync(Buffer.concat([h, d, Buffer.alloc(1536 - (d.length % 512))])); };

export interface StandInFile { id: string; name: string; project: string; revn: number; bytes: Uint8Array; /** what else the list says of it */ more?: Record<string, unknown> }
export function penpotStandIn(token: string) {
  const lib = tar("package/target/library/penpot.js", LIBRARY), files = new Map<string, StandInFile>(), projects: { id: string; name: string }[] = [{ id: "drafts", name: "Drafts" }], seen: { cmd: string; auth: string | null; body: string }[] = [];
  const talks = new Set<string>(); let before: { cmd: string; run: () => void } | null = null;
  let mode: { cmd: RegExp; how: "broken" | "error" | "500" | "slow" | "html" } | null = null, who = "user-1", n = 0;
  const stream = (kind: string, data: unknown) => new Response(`event: progress\ndata: {"~:section":"~:file"}\n\nevent: ${kind}\ndata: ${JSON.stringify(data)}\n\n`, { headers: { "content-type": "text/event-stream" } });
  const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, async fetch(req) {
    const u = new URL(req.url), cmd = u.pathname.split("/").pop()!; if (cmd === "library.tgz") { seen.push({ cmd, auth: req.headers.get("authorization"), body: "" }); return new Response(lib as any); }
    if (u.pathname === "/store") return new Response(files.get(u.searchParams.get("id")!)!.bytes as any, { headers: { "x-auth": String(seen.push({ cmd: "store", auth: req.headers.get("authorization"), body: "" })) } });
    const auth = req.headers.get("authorization"), form = /multipart/.test(req.headers.get("content-type") ?? "") ? await req.formData() : null, text = form || req.method === "GET" ? "" : await req.text(), b = text ? JSON.parse(text) : {}; seen.push({ cmd, auth, body: text });
    if (auth !== `Token ${token}`) return Response.json({ type: "authentication", code: "authentication-required" }, { status: 401 });
    if (mode?.cmd.test(cmd)) { if (mode.how === "500") return new Response("oops", { status: 500 }); if (mode.how === "html") return new Response("<html>welcome</html>"); if (mode.how === "error") return stream("error", { "~:hint": "bad file" }); if (mode.how === "broken") return new Response('event: progress\ndata: {}\n\nevent: end\ndata: {"~:file-', { headers: { "content-type": "text/event-stream" } }); await Bun.sleep(1500); }
    if (before?.cmd === cmd) { const { run } = before; before = null; run(); } const f = files.get(b.id ?? b.fileId);
    switch (cmd) {
      case "get-profile": return Response.json({ id: who, defaultTeamId: "team-1", email: "sample@example.invalid" });
      case "get-projects": return Response.json(projects); case "create-project": { const p = { id: `project-${++n}`, name: b.name }; projects.push(p); return Response.json(p); }
      case "get-project-files": return Response.json([...files.values()].filter((x) => x.project === b.projectId).map(({ bytes: _, more, project, ...x }) => ({ teamId: "team-1", projectId: project, vern: 0, isShared: false, createdAt: "2026-01-01T00:00:00Z", ...x, ...more })));
      case "import-binfile": { const bytes = new Uint8Array(await (form!.get("file") as Blob).arrayBuffer()), id = `file-${++n}`; files.set(id, { id, project: String(form!.get("project-id")), revn: 1, bytes, name: JSON.parse(unzip(Buffer.from(bytes)).get("manifest.json")!.toString()).name }); return stream("end", { "~:file-ids": [`~u${id}`] }); }
      case "export-binfile": return f ? stream("end", { "~#uri": `${srv.url.origin}/assets/${f.id}` }) : Response.json({ code: "not-found" }, { status: 404 });
      case "get-comment-threads": return Response.json(talks.has(b.fileId) ? [{ id: "thread" }] : []);
      case "rename-file": f!.name = b.name; return Response.json({}); case "delete-file": files.delete(b.id); return new Response(null, { status: 204 });
    }
    if (u.pathname.startsWith("/assets/")) return new Response(null, { status: 307, headers: { location: `http://localhost:${srv.port}/store?id=${cmd}` } }); // its file store is another server
    return new Response("not found", { status: 404 });
  } });
  return { url: srv.url.origin, lib: `${srv.url.origin}/library.tgz#${createHash("sha256").update(lib).digest("hex")}`, files, projects, seen, talks, /** `run` happens as the next `cmd` arrives, before it is answered. */ before: (cmd: string, run: () => void) => { before = { cmd, run }; }, setMode: (cmd: RegExp | null, how: NonNullable<typeof mode>["how"] = "500") => { mode = cmd && { cmd, how }; }, setWho: (w: string) => { who = w; }, stop: () => srv.stop(true),
    calls: (cmd: string) => seen.filter((x) => x.cmd === cmd).length, find: (name: string) => [...files.values()].find((f) => f.name === name),
    /** A person's edit: `change` gets every shape, and gives false for one to take out. */
    edit(id: string, change: (s: any) => boolean | void, more: any[] = []) {
      const f = files.get(id)!, all = [...unzip(Buffer.from(f.bytes))].map(([k, d]) => [k, /\/pages\//.test(k) ? JSON.parse(d.toString()) : d.toString()] as [string, any]).filter(([, s]) => typeof s === "string" || change(s) !== false), at = all.find(([k]) => /\/pages\//.test(k))![0].replace(/[^/]+$/, "");
      f.bytes = pack([...all.map(([k, s]) => [k, typeof s === "string" ? s : JSON.stringify(s)] as [string, string]), ...more.map((s) => [`${at}${s.id}.json`, JSON.stringify(s)] as [string, string])]); f.revn++;
    } };
}
